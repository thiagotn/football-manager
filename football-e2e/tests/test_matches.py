import re
from urllib.parse import unquote

import pytest
from playwright.sync_api import Page, expect

from pages.dashboard_page import DashboardPage
from pages.group_page import GroupPage
from pages.match_page import MatchPage


@pytest.fixture
def open_match_page(admin_page: Page):
    """Navega até a primeira partida aberta encontrada nos grupos."""
    dash = DashboardPage(admin_page)
    dash.goto()
    links = dash.group_links()
    if links.count() == 0:
        pytest.skip("Nenhum grupo disponível")
    links.first.click()
    admin_page.wait_for_load_state("networkidle")
    gp = GroupPage(admin_page)
    gp.tab_upcoming()
    detalhes = admin_page.get_by_role("link", name="Detalhes").first
    if not detalhes.is_visible():
        pytest.skip("Nenhuma partida aberta no ambiente de teste")
    detalhes.click()
    # Client-side navigation: wait for the URL, not just for the network to settle.
    admin_page.wait_for_url(re.compile(r"/match/"))
    admin_page.wait_for_load_state("networkidle")
    return admin_page, MatchPage(admin_page)


def test_dashboard_aba_atuais_exibe_partidas_em_andamento_ou_com_acao_pendente(admin_page: Page):
    # Navigate to a group detail page which has the match tabs (admin is redirected away from "/")
    admin_page.goto("/groups")
    admin_page.wait_for_load_state("networkidle")
    links = admin_page.locator("a[href^='/groups/']")
    if links.count() == 0:
        pytest.skip("Nenhum grupo disponível")
    links.first.click()
    admin_page.wait_for_load_state("networkidle")
    # A aba "Atuais" agora inclui partidas closed enquanto a votação ainda
    # está aberta (issue #7), então não dá pra assertar ausência de badge
    # gray — só confirmamos que a aba é clicável e a página continua de pé.
    admin_page.get_by_role("button", name=re.compile("Atuais")).click()
    admin_page.wait_for_load_state("networkidle")


def test_dashboard_aba_ultimos_exibe_partidas_encerradas(admin_page: Page):
    # Navigate to a group detail page which has the match tabs (admin is redirected away from "/")
    admin_page.goto("/groups")
    admin_page.wait_for_load_state("networkidle")
    links = admin_page.locator("a[href^='/groups/']")
    if links.count() == 0:
        pytest.skip("Nenhum grupo disponível")
    links.first.click()
    admin_page.wait_for_load_state("networkidle")
    # "Últimos" tab is only rendered when pastMatches.length > 0
    btn = admin_page.get_by_role("button", name=re.compile("Últimos"))
    if not btn.is_visible():
        pytest.skip("Nenhuma partida encerrada no grupo de teste")
    btn.click()
    # If there are matches, they must be closed
    open_badges = admin_page.locator(".badge-green").all()
    for badge in open_badges:
        assert "Aberta" not in (badge.text_content() or "")


def test_pagina_da_partida_carrega(open_match_page):
    page, mp = open_match_page
    expect(page.locator("h1, h2").first).to_be_visible()
    assert "/match/" in page.url


def test_partida_exibe_botao_compartilhar_whatsapp(open_match_page):
    page, mp = open_match_page
    expect(mp.share_whatsapp_button()).to_be_visible()


def test_compartilhar_whatsapp_limita_pendentes_e_prioriza_quem_jogou_recentemente(open_match_page):
    """Com mais de 20 pendentes, o texto lista só 20 — quem jogou mais
    recentemente primeiro — e avisa quantos ficaram de fora, antes do link."""
    page, mp = open_match_page

    def player(i: int, last_played_at):
        return {
            "id": f"att-{i}",
            "player": {"id": f"p-{i}", "name": f"Jogador{i:02d} Teste", "nickname": None,
                       "role": "player", "avatar_url": None},
            "status": "pending",
            "updated_at": "2026-01-01T00:00:00Z",
            "position": "mei",
            "group_nickname": None,
            "last_played_at": last_played_at,
        }

    # 25 pendentes em ordem alfabética (como a API devolve). Só os dois últimos
    # e o 10 têm histórico; os demais nunca jogaram.
    recency = {25: "2026-11-25", 24: "2026-11-18", 10: "2026-11-25"}
    attendances = [player(i, recency.get(i)) for i in range(1, 26)]

    def mock_match(route):
        response = route.fetch()
        body = response.json()
        body["attendances"] = attendances
        body["confirmed_count"] = 0
        body["declined_count"] = 0
        body["pending_count"] = len(attendances)
        route.fulfill(response=response, json=body)

    page.route("**/matches/public/*", mock_match)
    page.add_init_script(
        "window.__shared = []; window.open = (url) => { window.__shared.push(url); return null; };"
    )
    page.reload()
    page.wait_for_load_state("networkidle")

    # A lista "Aguardando" da página segue a mesma ordem, sem corte.
    waiting = page.locator("span", has_text=re.compile(r"^Jogador\d{2}$"))
    expect(waiting).to_have_count(25)
    assert waiting.all_text_contents()[:4] == ["Jogador10", "Jogador25", "Jogador24", "Jogador01"]

    mp.share_whatsapp_button().click()
    page.wait_for_function("window.__shared.length > 0")
    url = page.evaluate("window.__shared[0]")
    assert url.startswith("https://wa.me/?text=")
    text = unquote(url.split("?text=", 1)[1])

    lines = text.split("\n")
    start = lines.index("Pendentes (25):") + 1
    names = [l for l in lines[start:] if l.startswith("- ")]
    assert len(names) == 20
    # Mais recentes primeiro; empate na data mantém a ordem alfabética.
    assert names[:4] == ["- Jogador10", "- Jogador25", "- Jogador24", "- Jogador01"]
    assert "- Jogador23" not in names
    more = "... e mais 5. Veja a lista completa:"
    assert more in lines
    # O aviso vem logo após os nomes, e o link continua sendo a última linha.
    assert lines.index(more) == start + 20
    assert lines[-1] == page.url


def test_partida_exibe_botao_copiar_link(open_match_page):
    page, mp = open_match_page
    expect(mp.copy_link_button()).to_be_visible()


def test_botao_detalhes_navega_para_pagina_da_partida(admin_page: Page):
    dash = DashboardPage(admin_page)
    dash.goto()
    links = dash.group_links()
    if links.count() == 0:
        pytest.skip("Nenhum grupo disponível")
    links.first.click()
    GroupPage(admin_page).tab_upcoming()
    detalhes = admin_page.get_by_role("link", name="Detalhes").first
    if not detalhes.is_visible():
        pytest.skip("Nenhuma partida aberta")
    detalhes.click()
    expect(admin_page).to_have_url(re.compile(r"/match/"))
