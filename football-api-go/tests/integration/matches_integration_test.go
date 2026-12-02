package integration_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMatches_CreateAndGet(t *testing.T) {
	srv := newTestServer(t)
	player := registerAndLogin(t, srv, "Match Player")

	r := apiCall(t, srv, http.MethodPost, "/api/v2/groups", player.Token,
		map[string]any{"name": "Match Test Group " + player.ID})
	require.Equal(t, http.StatusCreated, r.Code)
	groupID, _ := r.Body["id"].(string)
	registerGroupCleanup(t, groupID)

	r = apiCall(t, srv, http.MethodPost,
		"/api/v2/groups/"+groupID+"/matches", player.Token,
		map[string]any{
			"match_date": "2030-01-15",
			"start_time": "20:00",
			"location":   "Quadra da Esquina",
		})
	require.Equal(t, http.StatusCreated, r.Code, "create match: %v", r.Body)
	matchID, _ := r.Body["id"].(string)
	require.NotEmpty(t, matchID)

	r = apiCall(t, srv, http.MethodGet,
		"/api/v2/groups/"+groupID+"/matches/"+matchID, player.Token, nil)
	require.Equal(t, http.StatusOK, r.Code)
	assert.Equal(t, "Quadra da Esquina", r.Body["location"])
}

func TestMatches_PublicMatchByHash(t *testing.T) {
	srv := newTestServer(t)
	player := registerAndLogin(t, srv, "Hash Match Player")

	r := apiCall(t, srv, http.MethodPost, "/api/v2/groups", player.Token,
		map[string]any{"name": "Public Match Group"})
	require.Equal(t, http.StatusCreated, r.Code)
	groupID, _ := r.Body["id"].(string)
	registerGroupCleanup(t, groupID)

	r = apiCall(t, srv, http.MethodPost,
		"/api/v2/groups/"+groupID+"/matches", player.Token,
		map[string]any{"match_date": "2030-02-20", "start_time": "19:00", "location": "Arena Test"})
	require.Equal(t, http.StatusCreated, r.Code)
	hash, _ := r.Body["hash"].(string)
	require.NotEmpty(t, hash)

	// Public route — no auth required
	r = apiCall(t, srv, http.MethodGet, "/api/v2/matches/public/"+hash, "", nil)
	require.Equal(t, http.StatusOK, r.Code)
	assert.Equal(t, "Arena Test", r.Body["location"])
}

func TestMatches_SetAttendance_Confirmed(t *testing.T) {
	srv := newTestServer(t)
	player := registerAndLogin(t, srv, "Attendance Player")

	r := apiCall(t, srv, http.MethodPost, "/api/v2/groups", player.Token,
		map[string]any{"name": "Attendance Group"})
	require.Equal(t, http.StatusCreated, r.Code)
	groupID, _ := r.Body["id"].(string)
	registerGroupCleanup(t, groupID)

	r = apiCall(t, srv, http.MethodPost,
		"/api/v2/groups/"+groupID+"/matches", player.Token,
		map[string]any{"match_date": "2030-03-10", "start_time": "18:00", "location": "Quadra Teste"})
	require.Equal(t, http.StatusCreated, r.Code)
	matchID, _ := r.Body["id"].(string)

	playerUUID, err := uuid.Parse(player.ID)
	require.NoError(t, err)

	r = apiCall(t, srv, http.MethodPost,
		"/api/v2/groups/"+groupID+"/matches/"+matchID+"/attendance", player.Token,
		map[string]any{"player_id": playerUUID.String(), "status": "confirmed"})
	require.Equal(t, http.StatusOK, r.Code)
	assert.Equal(t, "confirmed", r.Body["status"])
}

// A group admin can still confirm attendance on a past-dated match while voting is in
// progress (e.g. reopened to add who forgot to confirm).
func TestMatches_SetAttendance_PastMatch_VotingOpen(t *testing.T) {
	srv := newTestServer(t)
	player := registerAndLogin(t, srv, "Voting Open Player")

	r := apiCall(t, srv, http.MethodPost, "/api/v2/groups", player.Token,
		map[string]any{"name": "Voting Open Group"})
	require.Equal(t, http.StatusCreated, r.Code)
	groupID, _ := r.Body["id"].(string)
	registerGroupCleanup(t, groupID)

	// Match was yesterday, ending late, so the voting window is open right now.
	yesterday := time.Now().AddDate(0, 0, -1).Format("2006-01-02")
	r = apiCall(t, srv, http.MethodPost,
		"/api/v2/groups/"+groupID+"/matches", player.Token,
		map[string]any{"match_date": yesterday, "start_time": "20:00", "end_time": "23:59", "location": "Quadra Tardia"})
	require.Equal(t, http.StatusCreated, r.Code)
	matchID, _ := r.Body["id"].(string)

	r = apiCall(t, srv, http.MethodPost,
		"/api/v2/groups/"+groupID+"/matches/"+matchID+"/attendance", player.Token,
		map[string]any{"player_id": player.ID, "status": "confirmed"})
	require.Equal(t, http.StatusOK, r.Code, "should accept attendance during voting: %v", r.Body)
	assert.Equal(t, "confirmed", r.Body["status"])
}

// Once voting has ended on a past match, attendance is blocked again.
func TestMatches_SetAttendance_PastMatch_VotingClosed(t *testing.T) {
	srv := newTestServer(t)
	player := registerAndLogin(t, srv, "Voting Closed Player")

	r := apiCall(t, srv, http.MethodPost, "/api/v2/groups", player.Token,
		map[string]any{"name": "Voting Closed Group"})
	require.Equal(t, http.StatusCreated, r.Code)
	groupID, _ := r.Body["id"].(string)
	registerGroupCleanup(t, groupID)

	// Match was several days ago — the voting window is long closed.
	longAgo := time.Now().AddDate(0, 0, -5).Format("2006-01-02")
	r = apiCall(t, srv, http.MethodPost,
		"/api/v2/groups/"+groupID+"/matches", player.Token,
		map[string]any{"match_date": longAgo, "start_time": "20:00", "end_time": "22:00", "location": "Quadra Antiga"})
	require.Equal(t, http.StatusCreated, r.Code)
	matchID, _ := r.Body["id"].(string)

	r = apiCall(t, srv, http.MethodPost,
		"/api/v2/groups/"+groupID+"/matches/"+matchID+"/attendance", player.Token,
		map[string]any{"player_id": player.ID, "status": "confirmed"})
	require.Equal(t, http.StatusForbidden, r.Code)
	assert.Contains(t, r.Body["detail"], "match is closed")
}

func TestMatches_ListGroupMatches(t *testing.T) {
	srv := newTestServer(t)
	player := registerAndLogin(t, srv, "List Matches Player")

	r := apiCall(t, srv, http.MethodPost, "/api/v2/groups", player.Token,
		map[string]any{"name": "List Matches Group"})
	require.Equal(t, http.StatusCreated, r.Code)
	groupID, _ := r.Body["id"].(string)
	registerGroupCleanup(t, groupID)

	for _, loc := range []string{"Quadra A", "Quadra B"} {
		r = apiCall(t, srv, http.MethodPost,
			"/api/v2/groups/"+groupID+"/matches", player.Token,
			map[string]any{"match_date": "2030-04-01", "start_time": "20:00", "location": loc})
		require.Equal(t, http.StatusCreated, r.Code)
	}

	r = apiCall(t, srv, http.MethodGet,
		"/api/v2/groups/"+groupID+"/matches", player.Token, nil)
	require.Equal(t, http.StatusOK, r.Code)
	assert.Len(t, r.List, 2)
}

func TestMatches_Discover_Public(t *testing.T) {
	srv := newTestServer(t)
	r := apiCall(t, srv, http.MethodGet, "/api/v2/matches/discover", "", nil)
	assert.Equal(t, http.StatusOK, r.Code)
}

func TestMatches_PublicStats_EmptyWhenNoStats(t *testing.T) {
	srv := newTestServer(t)
	player := registerAndLogin(t, srv, "Stats Player 2")

	r := apiCall(t, srv, http.MethodPost, "/api/v2/groups", player.Token,
		map[string]any{"name": "Stats Group 2"})
	require.Equal(t, http.StatusCreated, r.Code)
	groupID, _ := r.Body["id"].(string)
	registerGroupCleanup(t, groupID)

	r = apiCall(t, srv, http.MethodPost,
		"/api/v2/groups/"+groupID+"/matches", player.Token,
		map[string]any{"match_date": "2030-05-01", "start_time": "20:00", "location": "Quadra Stats"})
	require.Equal(t, http.StatusCreated, r.Code)
	hash, _ := r.Body["hash"].(string)

	r = apiCall(t, srv, http.MethodGet, "/api/v2/matches/public/"+hash+"/player-stats", "", nil)
	require.Equal(t, http.StatusOK, r.Code)
	registered, _ := r.Body["registered"].(bool)
	assert.False(t, registered)
}

func TestMatches_GetPublicMatch_NotFound(t *testing.T) {
	srv := newTestServer(t)
	r := apiCall(t, srv, http.MethodGet, "/api/v2/matches/public/nonexistent-hash", "", nil)
	assert.Equal(t, http.StatusNotFound, r.Code)
}

// last_played_at is the date of the player's most recent earlier confirmed match
// in the same group: confirmations in other groups and non-confirmed statuses
// don't count, and it is null when the player has no earlier match there.
func TestMatches_GetPublicMatch_LastPlayedAt(t *testing.T) {
	srv := newTestServer(t)
	player := registerAndLogin(t, srv, "Last Played Player")
	// The free plan allows one group per owner, so the second group belongs
	// to someone else and the player joins it as a member.
	otherOwner := registerAndLogin(t, srv, "Last Played Other Owner")

	newGroup := func(owner testPlayer, name string) string {
		r := apiCall(t, srv, http.MethodPost, "/api/v2/groups", owner.Token,
			map[string]any{"name": name})
		require.Equal(t, http.StatusCreated, r.Code)
		id, _ := r.Body["id"].(string)
		registerGroupCleanup(t, id)
		return id
	}
	// newMatch creates a match and optionally sets the player's attendance,
	// returning the match hash.
	newMatch := func(owner testPlayer, groupID, date, status string) string {
		r := apiCall(t, srv, http.MethodPost,
			"/api/v2/groups/"+groupID+"/matches", owner.Token,
			map[string]any{"match_date": date, "start_time": "20:00", "location": "Quadra Recente"})
		require.Equal(t, http.StatusCreated, r.Code)
		matchID, _ := r.Body["id"].(string)
		hash, _ := r.Body["hash"].(string)
		if status != "" {
			a := apiCall(t, srv, http.MethodPost,
				"/api/v2/groups/"+groupID+"/matches/"+matchID+"/attendance", owner.Token,
				map[string]any{"player_id": player.ID, "status": status})
			require.Equal(t, http.StatusOK, a.Code, "set attendance: %v", a.Body)
		}
		return hash
	}
	lastPlayedAt := func(hash string) any {
		r := apiCall(t, srv, http.MethodGet, "/api/v2/matches/public/"+hash, "", nil)
		require.Equal(t, http.StatusOK, r.Code)
		atts, _ := r.Body["attendances"].([]any)
		for _, raw := range atts {
			att, _ := raw.(map[string]any)
			p, _ := att["player"].(map[string]any)
			if p["id"] == player.ID {
				v, present := att["last_played_at"]
				require.True(t, present, "last_played_at key missing: %v", att)
				return v
			}
		}
		t.Fatalf("player attendance not found in match %s: %v", hash, r.Body)
		return nil
	}

	groupID := newGroup(player, "Last Played Group")
	otherGroupID := newGroup(otherOwner, "Last Played Other Group")
	r := apiCall(t, srv, http.MethodPost, "/api/v2/groups/"+otherGroupID+"/members", otherOwner.Token,
		map[string]any{"player_id": player.ID})
	require.Contains(t, []int{http.StatusOK, http.StatusCreated}, r.Code, "add member: %v", r.Body)

	first := newMatch(player, groupID, "2031-06-01", "confirmed")
	newMatch(player, groupID, "2031-06-08", "confirmed")
	newMatch(player, groupID, "2031-06-15", "declined")           // declined: doesn't count
	newMatch(otherOwner, otherGroupID, "2031-06-20", "confirmed") // other group: doesn't count
	current := newMatch(player, groupID, "2031-06-22", "")
	newMatch(player, groupID, "2031-06-29", "confirmed") // later than current: doesn't count

	assert.Nil(t, lastPlayedAt(first), "no earlier match in the group")
	assert.Equal(t, "2031-06-08", lastPlayedAt(current))
}
