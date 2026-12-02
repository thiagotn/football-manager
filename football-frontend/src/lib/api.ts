const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000/api/v1';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// One-shot gate: prevents multiple simultaneous 401s from firing multiple toasts.
// Reset to false on the next successful request (i.e. after the user logs back in).
let sessionExpiredTriggered = false;

// Shared promise while a token refresh is in progress — concurrent 401s all wait on the same attempt.
let pendingRefresh: Promise<boolean> | null = null;

async function tryRefreshToken(): Promise<boolean> {
  if (pendingRefresh) return pendingRefresh;

  const refreshToken = typeof localStorage !== 'undefined'
    ? localStorage.getItem('refresh_token') : null;
  if (!refreshToken) return false;

  pendingRefresh = (async (): Promise<boolean> => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      if (!res.ok) return false;
      const data: { access_token: string; refresh_token: string } = await res.json();
      localStorage.setItem('token', data.access_token);
      localStorage.setItem('refresh_token', data.refresh_token);
      return true;
    } catch {
      return false;
    } finally {
      pendingRefresh = null;
    }
  })();

  return pendingRefresh;
}

async function request<T>(path: string, options: RequestInit = {}, _retried = false): Promise<T> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  if (!res.ok) {
    // On first 401: silently try to refresh and retry the original request once.
    if (
      res.status === 401 &&
      !_retried &&
      path !== '/auth/refresh' &&
      typeof window !== 'undefined' &&
      localStorage.getItem('player')
    ) {
      const refreshed = await tryRefreshToken();
      if (refreshed) {
        return request<T>(path, options, true);
      }
    }

    if (
      res.status === 401 &&
      !sessionExpiredTriggered &&
      typeof window !== 'undefined' &&
      localStorage.getItem('player')
    ) {
      sessionExpiredTriggered = true;
      const { sessionExpiredStore } = await import('$lib/stores/sessionExpired');
      sessionExpiredStore.set(true);
    }
    const body = await res.json().catch(() => ({}));
    const msg = body?.detail ?? `Erro ${res.status}`;
    throw new ApiError(res.status, Array.isArray(msg) ? msg[0]?.msg ?? String(msg) : String(msg));
  }

  sessionExpiredTriggered = false;
  if (res.status === 204) return undefined as T;
  return res.json();
}

const get = <T>(path: string) => request<T>(path, { method: 'GET' });
const post = <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body: JSON.stringify(body) });
const patch = <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
const del = (path: string) => request<void>(path, { method: 'DELETE' });

// ── Auth ──────────────────────────────────────────────────────
export type AuthTokenResponse = {
  access_token: string;
  refresh_token: string | null;
  player_id: string;
  name: string;
  nickname: string | null;
  role: string;
  must_change_password: boolean;
  avatar_url: string | null;
  chat_enabled?: boolean;
  videos_enabled?: boolean;
};

export const auth = {
  login: (whatsapp: string, password: string) =>
    post<AuthTokenResponse>('/auth/login', { whatsapp, password }),
  sendOtp: (whatsapp: string) =>
    post<{ status: string; expires_in_seconds: number }>('/auth/send-otp', { whatsapp }),
  verifyOtp: (whatsapp: string, otp_code: string) =>
    post<{ otp_token: string }>('/auth/verify-otp', { whatsapp, otp_code }),
  register: (data: { name: string; whatsapp: string; password: string; nickname?: string; otp_token: string }) =>
    post<AuthTokenResponse>('/auth/register', data),
  refresh: (refresh_token: string) =>
    post<{ access_token: string; refresh_token: string }>('/auth/refresh', { refresh_token }),
  me: () => get<Player>('/auth/me'),
  forgotPasswordSendOtp: (whatsapp: string) =>
    post<{ status: string; expires_in_seconds: number }>('/auth/forgot-password/send-otp', { whatsapp }),
  forgotPasswordVerifyOtp: (whatsapp: string, otp_code: string) =>
    post<{ otp_token: string }>('/auth/forgot-password/verify-otp', { whatsapp, otp_code }),
  forgotPasswordReset: (whatsapp: string, otp_token: string, new_password: string) =>
    post<void>('/auth/forgot-password/reset', { whatsapp, otp_token, new_password }),
  sendOtpMe: () =>
    post<{ status: string; expires_in_seconds: number }>('/auth/send-otp/me', {}),
  verifyOtpMe: (otp_code: string) =>
    post<{ otp_token: string }>('/auth/verify-otp/me', { otp_code }),
  changePassword: (new_password: string, opts: { current_password?: string; otp_token?: string }) =>
    post<void>('/auth/change-password', { new_password, ...opts }),
};

// ── Types ─────────────────────────────────────────────────────
export type Player = {
  id: string; name: string; nickname: string | null;
  whatsapp: string; role: 'admin' | 'player'; active: boolean;
  must_change_password: boolean;
  avatar_url: string | null;
  chat_enabled: boolean;
  videos_enabled?: boolean;
  created_at: string; updated_at: string;
};
export type PlayerPublic = { id: string; name: string; nickname: string | null; role: string; avatar_url: string | null };
export type PlayerMemberView = PlayerPublic & { whatsapp: string; pending_registration?: boolean };
export type TeamSlot = { color: string | null; name: string | null };
export type Group = { id: string; name: string; description: string | null; slug: string; per_match_amount: number | null; monthly_amount: number | null; recurrence_enabled: boolean; is_public: boolean; voting_enabled: boolean; vote_open_delay_minutes: number; vote_duration_hours: number; timezone: string; team_slots: TeamSlot[] | null; created_at: string; updated_at: string };
export type GroupMember = { id: string; player: PlayerMemberView; role: 'admin' | 'member'; skill_stars: number | null; position: string | null; group_nickname: string | null; created_at: string };
export type GroupDetail = Group & { members: GroupMember[]; total_members: number };
export type WaitlistEntry = { id: string; match_id: string; player_id: string; player_name: string; player_nickname: string | null; intro: string | null; status: 'pending' | 'accepted' | 'rejected'; created_at: string };
export type Match = {
  id: string; number: number; group_id: string; match_date: string; start_time: string; end_time: string | null;
  location: string; address: string | null;
  court_type: 'campo' | 'sintetico' | 'terrao' | 'quadra' | null;
  players_per_team: number | null;
  max_players: number | null;
  notes: string | null; hash: string; status: 'open' | 'in_progress' | 'closed';
  created_at: string; updated_at: string;
  is_current: boolean;
  voting_status: 'not_open' | 'open' | 'closed';
};
export type Attendance = { id: string; player: PlayerPublic; status: 'pending' | 'confirmed' | 'declined'; updated_at: string; position: string | null; nickname: string | null; last_played_at?: string | null };
export type MatchDetail = Match & { attendances: Attendance[]; confirmed_count: number; declined_count: number; pending_count: number; group_name: string; group_per_match_amount: number | null; group_monthly_amount: number | null; group_is_public: boolean; group_voting_enabled: boolean; group_videos_enabled: boolean; group_timezone: string };
export type PlayerMatchItem = Match & { group_name: string; my_attendance: 'confirmed' | 'declined' | 'pending' | null; group_timezone: string };
export type DiscoverMatch = Match & { group_name: string; confirmed_count: number; spots_left: number | null; group_timezone: string };

// ── Players ───────────────────────────────────────────────────
export type MonthlyStatItem = { month: string; matches_confirmed: number; minutes_played: number };
export type RecentMatchItem = { match_date: string; group_name: string; status: 'confirmed' | 'declined' };
export type GroupStatItem = { group_id: string; group_name: string; skill_stars: number; position: string; role: 'admin' | 'member'; matches_confirmed: number };
export type PlayerFullStats = {
  total_matches_confirmed: number;
  total_minutes_played: number;
  total_vote_points: number;
  total_flop_votes: number;
  top1_count: number;
  top5_count: number;
  total_goals: number;
  total_assists: number;
  current_streak: number;
  best_streak: number;
  attendance_rate: number;
  monthly_stats: MonthlyStatItem[];
  recent_matches: RecentMatchItem[];
  groups: GroupStatItem[];
};

export type SignupStats = {
  total: number;
  last_7_days: number;
  last_30_days: number;
  recent: Array<{ id: string; name: string; nickname: string | null; whatsapp: string; active: boolean; created_at: string }>;
};

export interface PlayerPublicStats {
  player_id: string;
  name: string;
  nickname: string | null;
  avatar_url: string | null;
  skill_stars: number;
  total_matches_confirmed: number;
  attendance_rate: number;
  current_streak: number;
  best_streak: number;
  top1_count: number;
  top5_count: number;
  total_vote_points: number;
  total_flop_votes: number;
  total_goals: number;
  total_assists: number;
  groups: GroupStatItem[];
}

export const players = {
  list: () => get<Player[]>('/players'),
  get: (id: string) => get<Player>(`/players/${id}`),
  create: (data: { name: string; nickname?: string; whatsapp: string; password: string; role?: string }) =>
    post<Player>('/players', data),
  update: (id: string, data: Partial<{ name: string; nickname: string; whatsapp: string; password: string; role: string; active: boolean }>) =>
    patch<Player>(`/players/${id}`, data),
  delete: (id: string) => del(`/players/${id}`),
  resetPassword: (id: string) => post<{ temp_password: string }>(`/players/${id}/reset-password`),
  myStats: () => get<{ minutes_played: number; platform_minutes_played?: number; platform_total_matches?: number }>('/players/me/stats'),
  myFullStats: () => get<PlayerFullStats>('/players/me/stats/full'),
  myMatches: () => get<PlayerMatchItem[]>('/players/me/matches'),
  signupStats: (limit = 30) => get<SignupStats>(`/players/signups/stats?limit=${limit}`),
  uploadAvatar: (file: File): Promise<Player> => {
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
    const form = new FormData();
    form.append('file', file);
    return fetch(`${API_BASE}/players/me/avatar`, {
      method: 'PUT',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    }).then(async res => {
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new ApiError(res.status, body?.detail ?? `Erro ${res.status}`);
      }
      return res.json();
    });
  },
  removeAvatar: () => request<Player>('/players/me/avatar', { method: 'DELETE' }),
  getPublicStats: (id: string): Promise<PlayerPublicStats> => get(`/players/${id}/public-stats`),
};

// ── Groups ────────────────────────────────────────────────────
export type PlayerStatItem = {
  player_id: string;
  display_name: string;
  vote_points: number;
  flop_votes: number;
  minutes_played: number;
};
export type GroupStatsResponse = { players: PlayerStatItem[]; period_label: string };

export type LookupPlayerInfo = {
  id: string;
  name: string;
  nickname: string | null;
  avatar_url: string | null;
};
export type LookupMemberResponse = {
  status: 'found' | 'not_found' | 'already_member';
  player?: LookupPlayerInfo;
};
export type AddMemberByPhoneRequest = {
  whatsapp: string;
  name?: string;
  nickname?: string;
  skill_stars?: number;
  position?: string;
};
export type AddMemberByPhoneResponse = {
  member: GroupMember;
  is_new: boolean;
};

export const groups = {
  list: () => get<Group[]>('/groups'),
  get: (id: string) => get<GroupDetail>(`/groups/${id}`),
  create: (data: { name: string; description?: string; slug?: string; is_public?: boolean; vote_open_delay_minutes?: number; vote_duration_hours?: number; timezone?: string }) => post<Group>('/groups', data),
  update: (id: string, data: { name?: string; description?: string; per_match_amount?: number | null; monthly_amount?: number | null; recurrence_enabled?: boolean; is_public?: boolean; voting_enabled?: boolean; vote_open_delay_minutes?: number; vote_duration_hours?: number; timezone?: string; team_slots?: TeamSlot[] | null }) => patch<Group>(`/groups/${id}`, data),
  delete: (id: string) => del(`/groups/${id}`),
  addMember: (groupId: string, playerId: string, role = 'member') =>
    post<GroupMember>(`/groups/${groupId}/members`, { player_id: playerId, role }),
  removeMember: (groupId: string, playerId: string) => del(`/groups/${groupId}/members/${playerId}`),
  updateMemberRole: (groupId: string, playerId: string, role: string) =>
    patch<GroupMember>(`/groups/${groupId}/members/${playerId}`, { role }),
  updateMemberSkill: (groupId: string, playerId: string, data: { skill_stars?: number; position?: string | null; nickname?: string | null; name?: string }) =>
    patch<GroupMember>(`/groups/${groupId}/members/${playerId}`, data),
  updateMyPosition: (groupId: string, position: string) =>
    patch<GroupMember>(`/groups/${groupId}/members/me`, { position }),
  getStats: (id: string, params?: { period?: string; month?: string }) => {
    const q = new URLSearchParams();
    if (params?.period) q.set('period', params.period);
    if (params?.month)  q.set('month',  params.month);
    const qs = q.toString();
    return get<GroupStatsResponse>(`/groups/${id}/stats${qs ? '?' + qs : ''}`);
  },
  joinWaitlist: (groupId: string, data: { agreed: boolean; intro?: string }) =>
    post<WaitlistEntry>(`/groups/${groupId}/waitlist`, data),
  getWaitlist: (groupId: string) => get<WaitlistEntry[]>(`/groups/${groupId}/waitlist`),
  getMyWaitlistEntry: (groupId: string) => get<WaitlistEntry | null>(`/groups/${groupId}/waitlist/me`),
  reviewWaitlist: (groupId: string, entryId: string, action: 'accept' | 'reject') =>
    patch<WaitlistEntry>(`/groups/${groupId}/waitlist/${entryId}`, { action }),
  lookupMember: (groupId: string, whatsapp: string) => {
    const q = new URLSearchParams({ whatsapp });
    return get<LookupMemberResponse>(`/groups/${groupId}/members/lookup?${q}`);
  },
  addMemberByPhone: (groupId: string, data: AddMemberByPhoneRequest) =>
    post<AddMemberByPhoneResponse>(`/groups/${groupId}/members/by-phone`, data),
  createClaimInvite: (groupId: string, playerId: string) =>
    post<{ id: string; token: string; expires_at: string }>(
      `/groups/${groupId}/members/${playerId}/claim-invite`, {}
    ),
};

// ── Matches ───────────────────────────────────────────────────
export const matches = {
  list: (groupId: string) => get<Match[]>(`/groups/${groupId}/matches`),
  get: (groupId: string, matchId: string) => get<MatchDetail>(`/groups/${groupId}/matches/${matchId}`),
  getByHash: (hash: string) => get<MatchDetail>(`/matches/public/${hash}`),
  create: (groupId: string, data: { match_date: string; start_time: string; location: string; end_time?: string | null; address?: string | null; court_type?: string | null; players_per_team?: number | null; max_players?: number | null; notes?: string | null }) =>
    post<Match>(`/groups/${groupId}/matches`, data),
  update: (groupId: string, matchId: string, data: Partial<{ match_date: string; start_time: string; end_time: string | null; location: string; address: string | null; court_type: string | null; players_per_team: number | null; max_players: number | null; notes: string | null; status: string }>) =>
    patch<Match>(`/groups/${groupId}/matches/${matchId}`, data),
  delete: (groupId: string, matchId: string) => del(`/groups/${groupId}/matches/${matchId}`),
  setAttendance: (groupId: string, matchId: string, playerId: string, status: string) =>
    post<Attendance>(`/groups/${groupId}/matches/${matchId}/attendance`, { player_id: playerId, status }),
  discover: (params?: { date_from?: string; date_to?: string; court_type?: string[]; weekday?: number[]; limit?: number; offset?: number }) => {
    const q = new URLSearchParams();
    if (params?.date_from) q.set('date_from', params.date_from);
    if (params?.date_to)   q.set('date_to',   params.date_to);
    params?.court_type?.forEach(ct => q.append('court_type', ct));
    params?.weekday?.forEach(d => q.append('weekday', String(d)));
    if (params?.limit  != null) q.set('limit',  String(params.limit));
    if (params?.offset != null) q.set('offset', String(params.offset));
    const qs = q.toString();
    return get<DiscoverMatch[]>(`/matches/discover${qs ? '?' + qs : ''}`);
  },
};

// ── Push notifications ────────────────────────────────────────
export const push = {
  getVapidPublicKey: () => get<{ public_key: string }>('/push/vapid-public-key'),
  subscribe: (subscription: PushSubscriptionJSON, userAgent?: string) =>
    post<{ status: string }>('/push/subscribe', {
      endpoint: subscription.endpoint,
      keys: subscription.keys,
      user_agent: userAgent,
    }),
  unsubscribe: () => del('/push/subscribe'),
};

// ── Subscriptions ─────────────────────────────────────────────
export type SubscriptionInfo = {
  plan: string;
  status: string;
  groups_limit: number | null;
  groups_used: number;
  members_limit: number | null;
  gateway_customer_id: string | null;
  gateway_sub_id: string | null;
  current_period_end: string | null;
  grace_period_end: string | null;
};

export const subscriptions = {
  me: () => get<SubscriptionInfo>('/subscriptions/me'),
  createCheckout: (plan: string, billing_cycle: 'monthly' | 'yearly') =>
    post<{ checkout_url: string }>('/subscriptions', { plan, billing_cycle }),
};

// ── Votes ─────────────────────────────────────────────────────
export type VoteStatusResponse = {
  status: 'not_open' | 'open' | 'closed';
  opens_at: string;
  closes_at: string;
  voter_count: number;
  eligible_count: number;
  current_player_voted: boolean;
  time_label: string;
  voted_player_ids: string[];
  vote_open_delay_minutes: number;
};

export type VoteTop5ResultItem = { position: number; player_id: string; name: string; nickname: string | null; avatar_url: string | null; points: number };
export type VoteFlopResultItem = { player_id: string; name: string; nickname: string | null; avatar_url: string | null; votes: number };
export type VoteResultsResponse = {
  top5: VoteTop5ResultItem[];
  flop: VoteFlopResultItem[];
  total_voters: number;
  eligible_voters: number;
};

export type VotePendingItem = {
  match_id: string;
  match_hash: string;
  match_number: number;
  group_name: string;
  time_label: string;
  voter_count: number;
  eligible_count: number;
};

export type BallotTop5Item = { position: number; player_id: string; name: string; nickname: string | null };
export type BallotFlopItem = { player_id: string; name: string; nickname: string | null };
export type VoterBallotItem = {
  voter_id: string;
  voter_name: string;
  voter_nickname: string | null;
  voter_avatar_url: string | null;
  top5: BallotTop5Item[];
  flop: BallotFlopItem | null;
};
export type VoteBallotsResponse = { ballots: VoterBallotItem[]; total_voters: number };

export type PlayerStatItem2 = { player_id: string; player_name: string; avatar_url: string | null; goals: number; assists: number };
export type MatchPlayerStatsResponse = { match_hash: string; registered: boolean; stats: PlayerStatItem2[] };

export const matchStats = {
  getPublic: (hash: string) => get<MatchPlayerStatsResponse>(`/matches/public/${hash}/player-stats`),
  put: (hash: string, stats: { player_id: string; goals: number; assists: number }[]) =>
    put<MatchPlayerStatsResponse>(`/matches/${hash}/player-stats`, { stats }),
};

export const votes = {
  getStatus:  (matchId: string) => get<VoteStatusResponse>(`/matches/${matchId}/votes/status`),
  getResults: (matchId: string) => get<VoteResultsResponse>(`/matches/${matchId}/votes/results`),
  getPublicResults: (hash: string) => get<VoteResultsResponse>(`/matches/public/${hash}/votes/results`),
  getPublicBallots: (hash: string) => get<VoteBallotsResponse>(`/matches/public/${hash}/votes/ballots`),
  submit: (matchId: string, top5: { player_id: string; position: number }[], flop_player_id?: string | null) =>
    post<{ message: string }>(`/matches/${matchId}/votes`, { top5, flop_player_id }),
  getPending: () => get<{ items: VotePendingItem[] }>('/votes/pending'),
  closeEarly: (matchId: string) => post<{ message: string }>(`/matches/${matchId}/votes/close`, {}),
};

// ── Reviews ───────────────────────────────────────────────────
export type ReviewResponse = {
  id: string;
  rating: number;
  comment: string | null;
  created_at: string;
  updated_at: string;
};

export type ReviewSummaryResponse = {
  average: number;
  total: number;
  distribution: Record<string, { count: number; percent: number }>;
};

export type ReviewAdminItem = {
  id: string;
  player_id: string;
  player_name: string;
  rating: number;
  comment: string | null;
  created_at: string;
  updated_at: string;
};

export type ReviewListResponse = {
  items: ReviewAdminItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
};

const put = <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body: JSON.stringify(body) });

export const reviews = {
  getMe: () => get<ReviewResponse>('/reviews/me'),
  upsert: (rating: number, comment?: string | null) =>
    put<ReviewResponse>('/reviews/me', { rating, comment }),
  summary: () => get<ReviewSummaryResponse>('/reviews/summary'),
  list: (params?: { rating?: string; order_by?: string; page?: number; page_size?: number }) => {
    const q = new URLSearchParams();
    if (params?.rating)    q.set('rating', params.rating);
    if (params?.order_by)  q.set('order_by', params.order_by);
    if (params?.page)      q.set('page', String(params.page));
    if (params?.page_size) q.set('page_size', String(params.page_size));
    const qs = q.toString();
    return get<ReviewListResponse>(`/reviews${qs ? '?' + qs : ''}`);
  },
};

// ── Admin ─────────────────────────────────────────────────────
export type AdminStatsResponse = {
  total_matches: number;
  total_groups: number;
  total_players: number;
  platform_minutes_played: number;
  signups_total: number;
  signups_last_7_days: number;
  signups_last_30_days: number;
  total_reviews: number;
};

export type AdminMatchItem = {
  id: string;
  hash: string;
  number: number;
  group_id: string;
  group_name: string;
  match_date: string;
  start_time: string;
  end_time: string | null;
  location: string;
  status: 'open' | 'in_progress' | 'closed';
};

export type AdminMatchListResponse = { total: number; items: AdminMatchItem[] };

export type AdminGroupItem = {
  id: string;
  name: string;
  description: string | null;
  slug: string;
  total_members: number;
  total_matches: number;
  created_at: string;
};

export type AdminGroupListResponse = { total: number; items: AdminGroupItem[] };

export type AdminPlayerItem = {
  id: string;
  name: string;
  nickname: string | null;
  whatsapp: string;
  role: string;
  active: boolean;
  created_at: string;
  plan: string;
  total_groups: number;
  avatar_url: string | null;
  pending_registration?: boolean;
};

export type AdminPlayerListResponse = {
  total: number;
  page: number;
  page_size: number;
  items: AdminPlayerItem[];
};

export const admin = {
  getStats: () => get<AdminStatsResponse>('/admin/stats'),
  getPlayers: (params?: { search?: string; page?: number; page_size?: number }) => {
    const q = new URLSearchParams();
    if (params?.search)    q.set('search',    params.search);
    if (params?.page)      q.set('page',      String(params.page));
    if (params?.page_size) q.set('page_size', String(params.page_size));
    const qs = q.toString();
    return get<AdminPlayerListResponse>(`/admin/players${qs ? '?' + qs : ''}`);
  },
  getMatches: (params?: { status?: string; limit?: number; offset?: number }) => {
    const q = new URLSearchParams();
    if (params?.status) q.set('status', params.status);
    if (params?.limit)  q.set('limit',  String(params.limit));
    if (params?.offset) q.set('offset', String(params.offset));
    const qs = q.toString();
    return get<AdminMatchListResponse>(`/admin/matches${qs ? '?' + qs : ''}`);
  },
  getGroups: (params?: { limit?: number; offset?: number }) => {
    const q = new URLSearchParams();
    if (params?.limit)  q.set('limit',  String(params.limit));
    if (params?.offset) q.set('offset', String(params.offset));
    const qs = q.toString();
    return get<AdminGroupListResponse>(`/admin/groups${qs ? '?' + qs : ''}`);
  },
  getSubscriptionSummary: () => get<AdminSubscriptionSummary>('/admin/subscriptions/summary'),
  getSubscriptions: (params?: { status?: string; plan?: string; page?: number; page_size?: number }) => {
    const q = new URLSearchParams();
    if (params?.status)    q.set('status',    params.status);
    if (params?.plan)      q.set('plan',      params.plan);
    if (params?.page)      q.set('page',      String(params.page));
    if (params?.page_size) q.set('page_size', String(params.page_size));
    const qs = q.toString();
    return get<AdminSubscriptionListResponse>(`/admin/subscriptions${qs ? '?' + qs : ''}`);
  },
  updateSubscription: (playerId: string, data: { plan: string; status: string; billing_cycle: string; reason: string }) =>
    patch<{ status: string; plan: string }>(`/admin/subscriptions/${playerId}`, data),
  cancelSubscription: (playerId: string) =>
    post<{ status: string }>(`/admin/subscriptions/${playerId}/cancel`, {}),
  removePlayerAvatar: (playerId: string) =>
    del(`/admin/players/${playerId}/avatar`),
};

export type AdminSubscriptionBreakdownItem = { plan: string; billing_cycle: string; count: number };

export type AdminSubscriptionSummary = {
  total_players: number;
  active: number;
  free: number;
  past_due: number;
  canceled: number;
  mrr_cents: number;
  breakdown: AdminSubscriptionBreakdownItem[];
};

export type AdminSubscriptionItem = {
  player_id: string;
  player_name: string;
  plan: string;
  billing_cycle: string;
  status: string;
  current_period_end: string | null;
  grace_period_end: string | null;
  gateway_customer_id: string | null;
  gateway_sub_id: string | null;
  created_at: string;
};

export type AdminSubscriptionListResponse = {
  total: number;
  page: number;
  page_size: number;
  items: AdminSubscriptionItem[];
};

// ── Teams ─────────────────────────────────────────────────────
export type TeamPlayerItem = {
  player_id: string;
  name: string;
  nickname: string | null;
  skill_stars: number;
  position: string;
};

export type TeamItem = {
  id: string;
  name: string;
  color: string | null;
  position: number;
  skill_total: number;
  players: TeamPlayerItem[];
};

export type DrawStrategy = 'balanced' | 'simple';

export type TeamsResponse = {
  teams: TeamItem[];
  reserves: TeamPlayerItem[];
  /** Estratégia usada no sorteio; o modo 'simple' esconde as posições na tela de times. */
  strategy: DrawStrategy;
};


export const teams = {
  generate: (matchId: string, strategy: DrawStrategy = 'balanced') =>
    post<TeamsResponse>(`/matches/${matchId}/teams`, { strategy }),
  get: (matchId: string) =>
    get<TeamsResponse>(`/matches/${matchId}/teams`),
};

// ── Finance ───────────────────────────────────────────────────
export type FinancePayment = {
  id: string;
  player_id: string;
  player_name: string;
  payment_type: 'monthly' | 'per_match' | null;
  amount_due: number | null;
  status: 'pending' | 'paid' | 'excluded';
  paid_at: string | null;
};

export type FinanceSummary = {
  received_cents: number;
  pending_count: number;
  paid_count: number;
  total_members: number;
  compliance_pct: number;
};

export type FinancePeriod = {
  period_id: string;
  year: number;
  month: number;
  summary: FinanceSummary;
  payments: FinancePayment[];
};

export type FinancePeriodItem = { id: string; year: number; month: number };

export const finance = {
  getPeriod: (groupId: string, year: number, month: number) =>
    get<FinancePeriod>(`/groups/${groupId}/finance/periods/${year}/${month}`),
  listPeriods: (groupId: string) =>
    get<FinancePeriodItem[]>(`/groups/${groupId}/finance/periods`),
  markPayment: (paymentId: string, data: { status: 'paid' | 'pending'; payment_type?: 'monthly' | 'per_match' }) =>
    patch<FinancePayment>(`/finance/payments/${paymentId}`, data),
};

// ── Ranking ───────────────────────────────────────────────────
export type RankingTopItem = {
  position: number;
  player_id: string;
  name: string;
  nickname: string | null;
  avatar_url: string | null;
  total_points: number;
};

export type RankingFlopItem = {
  position: number;
  player_id: string;
  name: string;
  nickname: string | null;
  avatar_url: string | null;
  total_flop_votes: number;
};

export type RankingResponse = {
  year: number | null;
  month: number | null;
  type: 'top' | 'flop';
  items: RankingTopItem[] | RankingFlopItem[];
};

export const ranking = {
  get: (year: number | null, month: number | null, type: 'top' | 'flop'): Promise<RankingResponse> => {
    const params = new URLSearchParams({ type });
    if (year !== null) params.set('year', String(year));
    if (month !== null) params.set('month', String(month));
    return get<RankingResponse>(`/ranking?${params}`);
  },
};

// ── Invites ───────────────────────────────────────────────────
export const invites = {
  create: (groupId: string) => post<{ id: string; token: string; expires_at: string }>('/invites', { group_id: groupId }),
  getInfo: (token: string) => get<{ valid: boolean; group_name: string; expires_at: string }>(`/invites/${token}`),
  checkWhatsapp: (token: string, whatsapp: string) =>
    get<{ exists: boolean; first_name: string | null }>(`/invites/${token}/check?whatsapp=${encodeURIComponent(whatsapp)}`),
  accept: (token: string, data: { name?: string; nickname?: string; whatsapp: string; password: string }) =>
    post<{ access_token: string; player_id: string; name: string; role: string }>(`/invites/${token}/accept`, data),
};

// ── Claims (cadastro pendente) ────────────────────────────────
export const claims = {
  getInfo: (token: string) =>
    get<{ valid: boolean; player_first_name: string; group_name: string; expires_at: string }>(`/claims/${token}`),
  sendOtp: (token: string, whatsapp: string) =>
    post<{ status: string }>(`/claims/${token}/send-otp`, { whatsapp }),
  verifyOtp: (token: string, whatsapp: string, otp_code: string) =>
    post<{ otp_token: string }>(`/claims/${token}/verify-otp`, { whatsapp, otp_code }),
  complete: (token: string, data: { whatsapp: string; otp_token: string; password: string }) =>
    post<AuthTokenResponse>(`/claims/${token}/complete`, data),
};

// ── Android Beta ───────────────────────────────────────────────
export type AndroidBetaSignupItem = {
  id: string;
  google_email: string;
  player_id: string | null;
  player_name: string | null;
  created_at: string;
};

export type AndroidBetaSignupListResponse = {
  total: number;
  page: number;
  page_size: number;
  items: AndroidBetaSignupItem[];
};

// ── MCP Tokens ───────────────────────────────────────────────────────────────

export type MCPTokenCreate = {
  name: string;
  expires_in: '24h' | '7d' | null;
};

export type MCPTokenCreated = {
  id: string;
  name: string;
  token: string;
  token_prefix: string;
  expires_at: string | null;
  created_at: string;
};

export type MCPTokenResponse = {
  id: string;
  name: string;
  token_prefix: string;
  expires_at: string | null;
  created_at: string;
  last_used_at: string | null;
  is_expired: boolean;
};

export const mcpTokens = {
  list: () => get<MCPTokenResponse[]>('/mcp-tokens'),
  create: (body: MCPTokenCreate) => post<MCPTokenCreated>('/mcp-tokens', body),
  revoke: (id: string) => del(`/mcp-tokens/${id}`),
};

export const androidBeta = {
  submit: (google_email: string) =>
    post<{ status: string }>('/beta/android-signup', { google_email }),
  list: (params?: { page?: number; page_size?: number }) => {
    const q = new URLSearchParams();
    if (params?.page)      q.set('page',      String(params.page));
    if (params?.page_size) q.set('page_size', String(params.page_size));
    const qs = q.toString();
    return get<AndroidBetaSignupListResponse>(`/admin/beta-signups${qs ? '?' + qs : ''}`);
  },
};

// ── Chat ──────────────────────────────────────────────────────
export type ChatUserItem = {
  id: string; name: string; whatsapp: string; chat_enabled: boolean; created_at: string;
};
export type ChatUsersResponse = { users: ChatUserItem[]; total_enabled: number };

export const chat = {
  adminListUsers: () => get<ChatUsersResponse>('/admin/chat-users'),
  adminUpdateAccess: (userId: string, chat_enabled: boolean) =>
    patch<ChatUserItem>(`/admin/chat-users/${userId}`, { chat_enabled }),
};

// ── Videos ────────────────────────────────────────────────────
export type MatchVideoStatus = 'pending' | 'uploaded' | 'processing' | 'ready' | 'failed';
export type MatchMediaType = 'video' | 'image';
export type MatchVideoItem = {
  id: string;
  match_id: string;
  status: MatchVideoStatus;
  media_type: MatchMediaType;
  video_url: string | null;
  poster_url: string | null;
  duration_seconds: number | null;
  created_at: string;
  view_count: number;
  like_count: number;
  liked_by_me: boolean;
  uploader?: { id: string; name: string; nickname: string | null; avatar_url: string | null };
};
export type VideoLiker = {
  id: string; name: string; nickname: string | null; avatar_url: string | null; created_at: string;
};
export type VideoLikesResponse = { likers: VideoLiker[]; count: number };
export type VideoLikeResult = { like_count: number; liked_by_me: boolean };
export type MatchVideosResponse = {
  videos: MatchVideoItem[];
  count: number;
  max_videos: number;
  can_upload: boolean;
  videos_enabled: boolean;
};
export type VideoUploadTicket = {
  video_id: string;
  media_type: MatchMediaType;
  upload_url: string;
  expires_at: string;
  max_size_bytes: number;
};
export type VideoUserItem = {
  id: string; name: string; whatsapp: string; videos_enabled: boolean; created_at: string;
};
export type VideoUsersResponse = { users: VideoUserItem[]; total_enabled: number };

export const matchVideos = {
  listPublic: (hash: string) => get<MatchVideosResponse>(`/matches/public/${hash}/videos`),
  createUpload: (matchId: string, data: { size_bytes: number; content_type: string }) =>
    post<VideoUploadTicket>(`/matches/${matchId}/videos`, data),
  confirm: (matchId: string, videoId: string) =>
    post<MatchVideoItem>(`/matches/${matchId}/videos/${videoId}/confirm`, {}),
  delete: (videoId: string) => del(`/videos/${videoId}`),
  registerView: (videoId: string) => post<void>(`/videos/${videoId}/view`, {}),
  like: (videoId: string) => post<VideoLikeResult>(`/videos/${videoId}/like`, {}),
  unlike: (videoId: string) => request<VideoLikeResult>(`/videos/${videoId}/like`, { method: 'DELETE' }),
  listLikes: (videoId: string) => get<VideoLikesResponse>(`/videos/${videoId}/likes`),
  adminListUsers: () => get<VideoUsersResponse>('/admin/video-users'),
  adminUpdateAccess: (userId: string, videos_enabled: boolean) =>
    patch<VideoUserItem>(`/admin/video-users/${userId}`, { videos_enabled }),
  // PUT direto no R2 via presigned URL — XHR para ter progresso de upload.
  // Não enviar Authorization: a assinatura da URL é a autenticação.
  uploadToR2: (uploadUrl: string, file: File, onProgress: (pct: number) => void) =>
    new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', uploadUrl);
      xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () =>
        xhr.status >= 200 && xhr.status < 300
          ? resolve()
          : reject(new ApiError(xhr.status, `upload failed: ${xhr.status}`));
      xhr.onerror = () => reject(new ApiError(0, 'upload network error'));
      xhr.send(file);
    }),
};
