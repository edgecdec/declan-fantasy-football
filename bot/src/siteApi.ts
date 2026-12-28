import type { BotMarket, BotMarketsResponse } from '@/lib/betting/botMarkets';
import type { RoundView } from '@/lib/betting/roundTypes';
import type { Survival } from '@/services/week/survivalTypes';
import type { LuckSort, LuckTeam } from '@/lib/betting/luckSort';
import type { ScheduleSwapResponse } from '@/lib/betting/scheduleSwap';
import type { ChopResponse } from '@/lib/betting/chopTypes';
import type { PlayoffsBody } from '@/lib/betting/playoffOdds';
import type { LuckOverview, PlayoffsOverview } from '@/lib/betting/userOverviewMath';
import type { WeekOverview } from '@/lib/betting/weekOverview';
import type { LeaguesResponse } from '@/lib/betting/leagueList';
import type { HistoryView } from '@/lib/history/historyTypes';

/**
 * The bot's client for `/api/bot/*`.
 *
 * All Declan Dollars reads and writes go over HTTP rather than by opening `data/betting.db`. The
 * design doc proposed readonly SQLite for reads, and this is a deliberate departure: the valuation
 * logic (`valueOpenPositionsForAccounts`) would otherwise have to be re-derived here, and two
 * implementations of "what is this position worth" is exactly how the website and the bot start
 * quoting different balances. Volume is a handful of slash commands a week, so the HTTP hop costs
 * nothing that matters.
 *
 * The bot therefore never holds a handle on the database that records money. Its own SQLite file
 * holds channel bindings and nothing else.
 */

/**
 * Same host, so this is a loopback call — the site and the bot are two pm2 apps on one box.
 * Defaults to the site's port rather than 3000, because that is what it listens on in production.
 */
function baseUrl(): string {
  if (process.env.SITE_BASE_URL) return process.env.SITE_BASE_URL.replace(/\/$/, '');
  return `http://localhost:${process.env.SITE_PORT ?? process.env.PORT ?? 3004}`;
}

function secret(): string {
  const value = process.env.BOT_SERVICE_SECRET;
  if (!value) {
    // Fails loudly at the call site rather than sending an unauthenticated request and reporting a
    // confusing 401 as if the site were broken.
    throw new Error('BOT_SERVICE_SECRET is not set — the bot cannot talk to the site');
  }
  return value;
}

export type SiteResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number };

async function call<T>(path: string, init?: RequestInit): Promise<SiteResult<T>> {
  try {
    const res = await fetch(`${baseUrl()}${path}`, {
      ...init,
      headers: {
        'x-bot-secret': secret(),
        'content-type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || body.ok === false) {
      return {
        ok: false,
        status: res.status,
        error: typeof body.error === 'string' ? body.error : `HTTP ${res.status}`,
      };
    }
    return { ok: true, data: body as T };
  } catch (err) {
    /*
     * A dead site must not take the bot down with it. The gateway connection is the expensive thing
     * to lose — reconnecting drops any in-flight interaction — so a failed read becomes an error
     * message in the channel instead of an unhandled rejection.
     */
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'site unreachable',
    };
  }
}

export type LeaderboardStanding = {
  accountId: string;
  displayName: string;
  isMe: boolean;
  claimed: boolean;
  balanceCents: number;
  equityCents: number;
  liveValueCents: number;
  unrealisedPnlCents: number;
  openStakeCents: number;
  openCount: number;
  won: number;
  lost: number;
  voided: number;
  /** Settled profit: what resolved bets actually returned, minus what they staked. */
  bettingNetCents: number;
  settledCount: number;
  totalStakedCents: number;
  roi: number | null;
};

export type LeaderboardResponse = {
  league: { leagueId: string; season: string; label: string };
  startBalanceCents: number;
  standings: LeaderboardStanding[];
  openPositions: {
    bettor: string;
    pick: string;
    stakeCents: number;
    price: number;
    toWinCents: number;
    week: number;
    winProbability: number | null;
    valueCents: number | null;
  }[];
};

export function fetchLeaderboard(
  leagueId: string,
  discordUserId?: string,
): Promise<SiteResult<LeaderboardResponse>> {
  const params = new URLSearchParams({ leagueId });
  if (discordUserId) params.set('discordUserId', discordUserId);
  return call<LeaderboardResponse>(`/api/bot/leaderboard?${params}`);
}

/*
 * The site's own type, not a copy: a field renamed in the API becomes a compile error here rather
 * than an `undefined` in an embed. Type-only, so nothing from the site is loaded at runtime.
 */
export type MarketRow = BotMarket;
export type MarketsResponse = BotMarketsResponse;

export function fetchMarkets(leagueId: string, week?: number): Promise<SiteResult<MarketsResponse>> {
  const params = new URLSearchParams({ leagueId });
  if (week) params.set('week', String(week));
  return call<MarketsResponse>(`/api/bot/markets?${params}`);
}

export type MeResponse = {
  user: { username: string; displayName: string; isAdmin: boolean; discordUserId: string | null };
  leagues: {
    leagueId: string;
    season: string;
    balanceCents: number;
    openStakeCents: number;
    liveValueCents: number;
    equityCents: number;
    unrealisedPnlCents: number;
    openExposureCents: number;
    positions: {
      wagerId: string;
      pick?: string;
      stakeCents: number;
      toWinCents: number;
      winProbability: number;
      valueCents: number;
    }[];
  }[];
  negativeExposureCapCents: number;
};

export function fetchMe(discordUserId: string): Promise<SiteResult<MeResponse>> {
  return call<MeResponse>(`/api/bot/me?discordUserId=${encodeURIComponent(discordUserId)}`);
}

export type BetEvent = {
  id: number;
  type: string;
  leagueId: string;
  season: number;
  week: number;
  refId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
  /** Resolved server-side, since the bot has no access to the accounts table. */
  bettorName: string | null;
};

export function fetchBetEvents(
  after: number,
): Promise<SiteResult<{ events: BetEvent[]; latest: number }>> {
  return call<{ events: BetEvent[]; latest: number }>(`/api/bot/events?after=${after}`);
}

/** The starting cursor: "where are we now", so a fresh bot never replays history. */
export function fetchLatestEventId(): Promise<SiteResult<{ latest: number }>> {
  return call<{ latest: number }>('/api/bot/events');
}

export type HistoryBet = {
  wagerId: string;
  bettor: string;
  pick: string;
  opponent: string | null;
  stakeCents: number;
  price: number;
  toWinCents: number;
  status: string;
  settledAt: string | null;
  week: number;
  netCents: number;
};

export function fetchHistory(
  leagueId: string,
  limit = 100,
): Promise<SiteResult<{ league: { leagueId: string; label: string }; bets: HistoryBet[] }>> {
  return call(`/api/bot/history?leagueId=${encodeURIComponent(leagueId)}&limit=${limit}`);
}

// The site's own types, not copies — see MarketRow above.
export type { LuckTeam };

export type LuckResponse = {
  league: { leagueId: string; name: string; season: string };
  weeksCounted: number;
  teams: LuckTeam[];
};

export function fetchLuck(leagueId: string): Promise<SiteResult<LuckResponse>> {
  return call(`/api/bot/luck?leagueId=${encodeURIComponent(leagueId)}`);
}

function scheduleParams(leagueId: string, season?: string | null): URLSearchParams {
  const params = new URLSearchParams({ leagueId });
  if (season) params.set('season', season);
  return params;
}

/** The schedule-swap matrix (the site's type — see scheduleSwap.ts). */
export function fetchScheduleSwap(leagueId: string, season?: string | null): Promise<SiteResult<ScheduleSwapResponse>> {
  return call<ScheduleSwapResponse>(`/api/bot/schedules?${scheduleParams(leagueId, season)}`);
}

export function placeBet(args: {
  discordUserId: string;
  marketId: string;
  side: 'a' | 'b';
  stakeCents: number;
}): Promise<SiteResult<{
  wagerId: string;
  balanceCents: number;
  toWinCents: number;
  account: { username: string; displayName: string };
}>> {
  return call('/api/bot/wager', { method: 'POST', body: JSON.stringify(args) });
}

export function adminLink(args: {
  discordUserId: string;
  username?: string;
  unlink?: boolean;
}): Promise<SiteResult<{ linked?: { username: string; displayName: string }; unlinked?: string }>> {
  return call('/api/bot/admin/link', { method: 'POST', body: JSON.stringify(args) });
}

export function adminWhois(
  discordUserId: string,
): Promise<SiteResult<{ linked: { username: string; displayName: string } | null }>> {
  return call(`/api/bot/admin/link?discordUserId=${encodeURIComponent(discordUserId)}`);
}

export type MatchupSlot = {
  slot: string;
  name: string | null;
  position: string | null;
  team: string | null;
  points: number;
  projectedPoints: number;
  expectedPoints: number;
  gameState: 'pre' | 'in' | 'post' | 'unknown';
};

export type MatchupSide = {
  rosterId: number;
  displayName: string;
  teamName: string | null;
  banked: number;
  projected: number;
  playersRemaining: number;
  lineup: MatchupSlot[];
  assumedPromotions: string[];
  assumedStreams: string[];
};

export type MatchupResponse = {
  league: { leagueId: string; name: string; season: string };
  week: number;
  rosterId: number;
  displayName: string;
} & (
  | {
      headToHead: false;
      /** Guillotine / chopped: the distance to the chop instead of an opponent. */
      survival?: Survival;
    }
  | {
      headToHead: true;
      winProbability: number;
      remainingMinutes: number;
      /** The shown week's state; a multi-week round's own is `round.status`. */
      status: 'not_started' | 'live' | 'between' | 'final';
      me: MatchupSide;
      opponent: MatchupSide;
      /**
       * A playoff round over two weeks, decided on the sum. When present, `winProbability` is the
       * round's (the number /playoffs prints) and `me` / `opponent` are the shown week's lineups.
       */
      round?: RoundView;
    }
);

/** Exactly one of rosterId, discordUserId or player identifies whose matchup it is. */
export function fetchMatchup(args: {
  leagueId: string;
  week?: number;
  rosterId?: number;
  discordUserId?: string;
  player?: string;
}): Promise<SiteResult<MatchupResponse>> {
  const params = new URLSearchParams({ leagueId: args.leagueId });
  if (args.week) params.set('week', String(args.week));
  if (args.rosterId) params.set('rosterId', String(args.rosterId));
  if (args.discordUserId) params.set('discordUserId', args.discordUserId);
  if (args.player) params.set('player', args.player);
  return call<MatchupResponse>(`/api/bot/matchup?${params}`);
}

/**
 * A picture from one of the `/api/bot/.../image` routes, as PNG bytes. Not through `call`, which
 * expects JSON — an error still comes back as JSON, so that path is read for its message, and every
 * caller falls back to its text rendering on failure.
 */
async function fetchPng(path: string, params: URLSearchParams): Promise<SiteResult<Buffer>> {
  try {
    const res = await fetch(`${baseUrl()}${path}?${params}`, {
      headers: { 'x-bot-secret': secret() },
    });
    if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, status: res.status, error: body.error ?? `HTTP ${res.status}` };
    }
    return { ok: true, data: Buffer.from(await res.arrayBuffer()) };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'site unreachable' };
  }
}

/** A /matchup picture: the compact summary card (`sum`) or the per-slot breakdown (`slot` / `edge`). */
export function fetchMatchupImage(args: {
  leagueId: string;
  rosterId: number;
  week: number;
  view: 'sum' | 'slot' | 'edge';
}): Promise<SiteResult<Buffer>> {
  const params = new URLSearchParams({ leagueId: args.leagueId, rosterId: String(args.rosterId), week: String(args.week) });
  if (args.view === 'sum') params.set('view', 'sum');
  else params.set('sort', args.view);
  return fetchPng('/api/bot/matchup/image', params);
}

/** The /markets board for one league week. Pass the week the JSON answered with, so the two agree. */
export function fetchMarketsImage(leagueId: string, week: number): Promise<SiteResult<Buffer>> {
  return fetchPng('/api/bot/markets/image', new URLSearchParams({ leagueId, week: String(week) }));
}

/** The /luck chart for a league, in the given order. */
export function fetchLuckImage(leagueId: string, sort: LuckSort): Promise<SiteResult<Buffer>> {
  return fetchPng('/api/bot/luck/image', new URLSearchParams({ leagueId, sort }));
}

/** The schedule-swap matrix as a picture. */
export function fetchScheduleImage(leagueId: string, season?: string | null): Promise<SiteResult<Buffer>> {
  return fetchPng('/api/bot/schedules/image', scheduleParams(leagueId, season));
}

/** Playoff odds for any Sleeper league (the site's type — see playoffOdds.ts). */
export function fetchPlayoffs(leagueId: string): Promise<SiteResult<PlayoffsBody>> {
  return call<PlayoffsBody>(`/api/bot/playoffs?leagueId=${encodeURIComponent(leagueId)}`);
}

/** Whose leagues, for the all-leagues /playoffs and /luck: a Sleeper username or a linked Discord user. */
export type OverviewWho = { username: string } | { discordUserId: string };

function overviewParams(who: OverviewWho): string {
  return 'username' in who
    ? `username=${encodeURIComponent(who.username)}`
    : `discordUserId=${encodeURIComponent(who.discordUserId)}`;
}

/** One manager's playoff odds summed across every league they are in. */
export function fetchPlayoffsOverview(who: OverviewWho): Promise<SiteResult<PlayoffsOverview>> {
  return call<PlayoffsOverview>(`/api/bot/playoffs/user?${overviewParams(who)}`);
}

/** One manager's luck summed across every league they are in. */
export function fetchLuckOverview(who: OverviewWho): Promise<SiteResult<LuckOverview>> {
  return call<LuckOverview>(`/api/bot/luck/user?${overviewParams(who)}`);
}

/** The all-leagues /playoffs card. Same computation as the JSON, cached briefly on the site. */
export function fetchPlayoffsOverviewImage(who: OverviewWho): Promise<SiteResult<Buffer>> {
  return fetchPng('/api/bot/playoffs/user/image', new URLSearchParams(overviewParams(who)));
}

/** The all-leagues /luck card. */
export function fetchLuckOverviewImage(who: OverviewWho): Promise<SiteResult<Buffer>> {
  return fetchPng('/api/bot/luck/user/image', new URLSearchParams(overviewParams(who)));
}

function weekParams(who: OverviewWho, week: number | null): URLSearchParams {
  const params = new URLSearchParams(overviewParams(who));
  if (week) params.set('week', String(week));
  return params;
}

/** One manager's week across every league, from the This Week page's model. */
export function fetchWeek(who: OverviewWho, week: number | null): Promise<SiteResult<WeekOverview>> {
  return call<WeekOverview>(`/api/bot/week?${weekParams(who, week)}`);
}

/** The /week cards: the matchups, or the rooting interest. */
export function fetchWeekImage(who: OverviewWho, week: number | null, view: 'week' | 'rooting'): Promise<SiteResult<Buffer>> {
  const params = weekParams(who, week);
  params.set('view', view);
  return fetchPng('/api/bot/week/image', params);
}

/** The playoff odds card. */
export function fetchPlayoffsImage(leagueId: string): Promise<SiteResult<Buffer>> {
  return fetchPng('/api/bot/playoffs/image', new URLSearchParams({ leagueId }));
}

/** Who gets chopped this week in a guillotine league; `discordUserId` marks the caller's roster. */
export function fetchChop(leagueId: string, discordUserId: string, week?: number | null): Promise<SiteResult<ChopResponse>> {
  return call<ChopResponse>(`/api/bot/chop?${chopParams(leagueId, discordUserId, week)}`);
}

export function fetchChopImage(leagueId: string, discordUserId: string, week?: number | null): Promise<SiteResult<Buffer>> {
  return fetchPng('/api/bot/chop/image', chopParams(leagueId, discordUserId, week));
}

function chopParams(leagueId: string, discordUserId: string, week?: number | null): URLSearchParams {
  const params = new URLSearchParams({ leagueId, discordUserId });
  if (week) params.set('week', String(week));
  return params;
}

/** A linked user's guillotine leagues this season, chopped or not, for /chop's autocomplete. */
export function fetchChopLeagues(discordUserId: string): Promise<SiteResult<{ leagues: { leagueId: string; name: string }[] }>> {
  return call<{ leagues: { leagueId: string; name: string }[] }>(`/api/bot/chop/leagues?discordUserId=${encodeURIComponent(discordUserId)}`);
}

/** A manager's leagues in a season, with ids; with `playerId`, who has that player in each. */
export function fetchLeagues(who: OverviewWho, opts: { season?: number | null; playerId?: string | null } = {}): Promise<SiteResult<LeaguesResponse>> {
  const params = new URLSearchParams(overviewParams(who));
  if (opts.season) params.set('season', String(opts.season));
  if (opts.playerId) params.set('player', opts.playerId);
  return call<LeaguesResponse>(`/api/bot/leagues?${params}`);
}

/**
 * Which /history view: in one league, the grid, one rivalry, the champions or one career; across
 * every league (no league id), one manager (`rivals`) or two (`xrivalry`).
 */
export type HistoryViewName = 'matrix' | 'rivalry' | 'league' | 'career' | 'rivals' | 'xrivalry';

function historyParams(leagueId: string, view: HistoryViewName, who: OverviewWho | null, opponent?: string | null): URLSearchParams {
  const params = new URLSearchParams(who ? overviewParams(who) : '');
  if (leagueId) params.set('leagueId', leagueId);
  params.set('view', view);
  if (opponent) params.set('opponent', opponent);
  return params;
}

/** A league's all-time history (not betting history: that is fetchHistory). */
export function fetchLeagueHistory(leagueId: string, view: HistoryViewName, who: OverviewWho | null, opponent?: string | null): Promise<SiteResult<HistoryView>> {
  return call<HistoryView>(`/api/bot/league-history?${historyParams(leagueId, view, who, opponent)}`);
}

export function fetchLeagueHistoryImage(leagueId: string, view: HistoryViewName, who: OverviewWho | null, opponent?: string | null): Promise<SiteResult<Buffer>> {
  return fetchPng('/api/bot/league-history/image', historyParams(leagueId, view, who, opponent));
}

export type HistoryManager = { userId: string; name: string; seasons: number };
export type HistoryLeague = { leagueId: string; name: string; seasons: number; first: string };

/** Everyone who has had a team in the league, for the opponent autocomplete. */
export function fetchHistoryManagers(leagueId: string): Promise<SiteResult<{ managers: HistoryManager[] }>> {
  return call<{ managers: HistoryManager[] }>(`/api/bot/league-history?${new URLSearchParams({ leagueId, view: 'managers' })}`);
}

export type HistoryOpponent = { userId: string; name: string; leagues: number };

/** Everyone in the manager's recent leagues, for the opponent autocomplete when no league is picked. */
export function fetchHistoryOpponents(who: OverviewWho): Promise<SiteResult<{ opponents: HistoryOpponent[] }>> {
  return call<{ opponents: HistoryOpponent[] }>(`/api/bot/league-history?view=opponents&${overviewParams(who)}`);
}

/** A manager's leagues this season, deepest history first, for the league autocomplete. */
export function fetchHistoryLeagues(who: OverviewWho): Promise<SiteResult<{ leagues: HistoryLeague[] }>> {
  return call<{ leagues: HistoryLeague[] }>(`/api/bot/league-history?view=leagues&${overviewParams(who)}`);
}
