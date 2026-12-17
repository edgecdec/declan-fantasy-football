import {
  SleeperService,
  SleeperLeague,
  SleeperRoster,
  SleeperLeagueUser,
  SleeperMatchup,
  SleeperTransaction,
  SleeperBracketMatch,
  SleeperDraft,
  SleeperDraftPick,
  SleeperNflState,
} from '@/services/sleeper/sleeperService';
import { completedWeekCount } from '@/services/common/seasonService';
import { roundWeeks } from '@/lib/betting/playoffBracket';

/**
 * A league's whole history as one chain of seasons, and the per-season data that multi-season
 * features need (trade careers on the trades page, head-to-head records for the bot's /history).
 *
 * Sleeper gives every season its own league_id and links each one back to the previous season
 * through `previous_league_id`. Rosters keep their roster_id across a renewal, but a roster can
 * change hands, so anything that follows a MANAGER across seasons must key on owner_id. That is
 * why every season carries `rosterToOwner`.
 *
 * Runs on both sides. The trades page calls it in the browser, where SleeperService's
 * sessionStorage cache also applies; the bot's API routes call it on the server, where
 * CacheService is a no-op. That is why there is an in-process memo below. It follows
 * defenceHistory.ts: a promise per key, so concurrent callers share one request.
 */

/** Sleeper's own leg ceiling: 18 regular-season weeks. Post-season trades sit in the last legs. */
export const MAX_LEG = 18;
const DEFAULT_PLAYOFF_ROUNDS = 3;
const DEFAULT_REGULAR_SEASON_WEEKS = 14;
const DEFAULT_MAX_SEASONS = 10;
const DEFAULT_CONCURRENCY = 6;

/** A finished season never changes; the current one can change any minute of a slate. */
const LIVE_TTL_MS = 10 * 60 * 1000;
/** A season with a gap in it (a failed fetch) is retried soon rather than kept forever. */
const INCOMPLETE_TTL_MS = 60 * 1000;
/**
 * Bound on the memo. One entry is one season of one kind (matchups, transactions, …); a
 * season of raw matchups is ~200KB. 240 entries is ~40 six-season leagues fully loaded, a
 * few tens of MB at worst on the VPS.
 */
const MAX_MEMO_ENTRIES = 240;

type MemoEntry = { expires: number; promise: Promise<unknown> };
const memo = new Map<string, MemoEntry>();

function remember<T>(key: string, load: () => Promise<{ value: T; ttlMs: number }>): Promise<T> {
  const now = Date.now();
  const hit = memo.get(key);
  if (hit && hit.expires > now) {
    // Re-insert so the Map's insertion order doubles as least-recently-used order.
    memo.delete(key);
    memo.set(key, hit);
    return hit.promise as Promise<T>;
  }
  const entry: MemoEntry = { expires: now + LIVE_TTL_MS, promise: Promise.resolve() };
  entry.promise = load().then(
    ({ value, ttlMs }) => {
      entry.expires = Date.now() + ttlMs;
      return value;
    },
    (err) => {
      memo.delete(key);
      throw err;
    },
  );
  memo.set(key, entry);
  while (memo.size > MAX_MEMO_ENTRIES) {
    const oldest = memo.keys().next().value as string;
    memo.delete(oldest);
  }
  return entry.promise as Promise<T>;
}

/** Test hook: forget everything memoised. */
export function clearLeagueChainMemo(): void {
  memo.clear();
}

/** Runs `task` over `items` with at most `limit` in flight, preserving order in the result. */
export async function mapWithLimit<I, O>(items: I[], limit: number, task: (item: I, index: number) => Promise<O>): Promise<O[]> {
  const out = new Array<O>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await task(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

function isFinished(league: SleeperLeague): boolean {
  return league.status === 'complete';
}

/**
 * The key a manager is followed by across seasons. An orphaned roster has no owner_id, and
 * dropping it would lose its side of every trade, so it is keyed by its roster instead.
 */
export function ownerKey(roster: Pick<SleeperRoster, 'owner_id' | 'roster_id'>): string {
  return roster.owner_id ? String(roster.owner_id) : `roster:${roster.roster_id}`;
}

export type ChainSeason = {
  league: SleeperLeague;
  season: string;
  rosters: SleeperRoster[];
  users: SleeperLeagueUser[];
  /** roster_id -> owner key (owner_id, or `roster:<id>` for an orphan). */
  rosterToOwner: Record<number, string>;
  /** owner key -> display name in THIS season. */
  ownerNames: Record<string, string>;
  winnersBracket: SleeperBracketMatch[];
  /** Only fetched when asked for (`brackets: true`). */
  losersBracket?: SleeperBracketMatch[];
};

function ownerMaps(rosters: SleeperRoster[], users: SleeperLeagueUser[]) {
  const nameByUser: Record<string, string> = {};
  for (const u of users) nameByUser[u.user_id] = u.display_name || u.username;
  const rosterToOwner: Record<number, string> = {};
  const ownerNames: Record<string, string> = {};
  for (const r of rosters) {
    const key = ownerKey(r);
    rosterToOwner[r.roster_id] = key;
    ownerNames[key] = (r.owner_id && nameByUser[r.owner_id]) || `Team ${r.roster_id}`;
  }
  return { rosterToOwner, ownerNames };
}

/** Walks previous_league_id back from `leagueId`. Newest first, as Sleeper links them. */
async function walkChain(leagueId: string, maxSeasons: number): Promise<SleeperLeague[]> {
  const leagues: SleeperLeague[] = [];
  let id: string | null | undefined = leagueId;
  // Sleeper ends a chain with null, or with the string '0' (and /league/0 is a 404).
  while (id && id !== '0' && leagues.length < maxSeasons) {
    const league = await SleeperService.getLeague(id);
    if (!league) break;
    leagues.push(league);
    id = league.previous_league_id;
  }
  return leagues;
}

async function loadSeason(league: SleeperLeague, brackets: boolean): Promise<ChainSeason> {
  return remember(`season:${league.league_id}:${brackets ? 'b' : ''}`, async () => {
    const [rosters, users, winnersBracket, losersBracket] = await Promise.all([
      SleeperService.getRosters(league.league_id),
      SleeperService.getLeagueUsers(league.league_id),
      SleeperService.getWinnersBracket(league.league_id),
      brackets ? SleeperService.getLosersBracket(league.league_id) : Promise.resolve(undefined),
    ]);
    // Sleeper answers JSON null, not [], for a guillotine league's brackets.
    const asList = <T,>(x: T[] | null | undefined): T[] => (Array.isArray(x) ? x : []);
    const value: ChainSeason = {
      league,
      season: league.season,
      rosters: asList(rosters),
      users: asList(users),
      ...ownerMaps(asList(rosters), asList(users)),
      winnersBracket: asList(winnersBracket),
      ...(brackets ? { losersBracket: asList(losersBracket) } : {}),
    };
    const ttlMs = !isFinished(league) ? LIVE_TTL_MS : value.rosters.length === 0 ? INCOMPLETE_TTL_MS : Infinity;
    return { value, ttlMs };
  });
}

/**
 * One season, for a caller that already holds the league object (a manager's league list carries
 * every season's), so no chain walk is needed. Same memo as the chain's own seasons.
 */
export function getChainSeason(league: SleeperLeague, opts: { brackets?: boolean } = {}): Promise<ChainSeason> {
  return loadSeason(league, opts.brackets === true);
}

/**
 * Every season of the league, OLDEST first, `leagueId`'s own season last.
 *
 * `maxSeasons` bounds the walk (default 10): each season costs a handful of calls before any
 * matchups are loaded, so an unbounded walk is an unbounded fan-out.
 */
export async function getLeagueChain(
  leagueId: string,
  opts: { maxSeasons?: number; brackets?: boolean } = {},
): Promise<ChainSeason[]> {
  const leagues = await getLeagueLineage(leagueId, opts);
  return mapWithLimit(leagues, 3, (l) => loadSeason(l, opts.brackets === true));
}

/**
 * Just the league objects of the chain, OLDEST first: one /league call per season. For a
 * caller that needs "6 seasons" and the names but none of the per-season data.
 */
export async function getLeagueLineage(
  leagueId: string,
  opts: { maxSeasons?: number } = {},
): Promise<SleeperLeague[]> {
  const maxSeasons = opts.maxSeasons ?? DEFAULT_MAX_SEASONS;
  // The newest league's status moves (in_season -> complete), so the walk itself is live.
  const newestFirst = await remember(`chain:${leagueId}:${maxSeasons}`, async () => ({
    value: await walkChain(leagueId, maxSeasons),
    ttlMs: LIVE_TTL_MS,
  }));
  return [...newestFirst].reverse();
}

/**
 * The last week of this season worth reading: the end of the playoffs, or the last completed
 * week if the season is still going. Sleeper serves unplayed weeks as 0-point rows, which
 * would read as every player scoring nothing, so they are never included.
 */
export function lastScoredWeek(season: Pick<ChainSeason, 'league' | 'winnersBracket'>, nflState: SleeperNflState): number {
  const league = season.league;
  const playoffStart = league.settings?.playoff_week_start || DEFAULT_REGULAR_SEASON_WEEKS + 1;
  const bracket = Array.isArray(season.winnersBracket) ? season.winnersBracket : [];
  const rounds = bracket.length > 0
    ? Math.max(...bracket.map((m) => m.r))
    : DEFAULT_PLAYOFF_ROUNDS;
  // Rounds can be two weeks each (playoff_round_type 2; Forever League's run weeks 12-17) or
  // have a two-week final (1), so the last playoff week is not start + rounds - 1.
  const lastPlayoffWeek = Math.max(...roundWeeks(playoffStart, Number(league.settings?.playoff_round_type ?? 0), rounds).flat());
  return Math.max(0, Math.min(lastPlayoffWeek, completedWeekCount(nflState, league.season, league.settings?.last_scored_leg)));
}

/** Matchups for weeks 1..throughWeek of one season, keyed by week. */
export async function getSeasonMatchups(
  league: SleeperLeague,
  throughWeek: number,
  opts: { concurrency?: number } = {},
): Promise<Map<number, SleeperMatchup[]>> {
  if (throughWeek <= 0) return new Map();
  return remember(`matchups:${league.league_id}:${throughWeek}`, async () => {
    const weeks = Array.from({ length: throughWeek }, (_, i) => i + 1);
    const rows = await mapWithLimit(weeks, opts.concurrency ?? DEFAULT_CONCURRENCY, (w) =>
      SleeperService.getMatchups(league.league_id, w),
    );
    const byWeek = new Map<number, SleeperMatchup[]>();
    rows.forEach((r, i) => byWeek.set(i + 1, r));
    // SleeperService answers a failed fetch with [], which is indistinguishable from "no
    // rows". A played week always has rows, so an empty one means the fetch failed.
    const gap = rows.some((r) => r.length === 0);
    const ttlMs = !isFinished(league) ? LIVE_TTL_MS : gap ? INCOMPLETE_TTL_MS : Infinity;
    return { value: byWeek, ttlMs };
  });
}

/**
 * Every transaction of one season, all legs. Offseason trades are filed under leg 1 of the
 * NEW season's league (verified on a 6-season dynasty league: 13 of 2025's 17 trades sat in
 * leg 1, dated May to August), and post-season ones under the last legs of the old one.
 */
export async function getSeasonTransactions(
  league: SleeperLeague,
  opts: { concurrency?: number } = {},
): Promise<SleeperTransaction[]> {
  return remember(`transactions:${league.league_id}`, async () => {
    const legs = Array.from({ length: MAX_LEG }, (_, i) => i + 1);
    const perLeg = await mapWithLimit(legs, opts.concurrency ?? DEFAULT_CONCURRENCY, (leg) =>
      SleeperService.getTransactions(league.league_id, leg),
    );
    return { value: perLeg.flat(), ttlMs: isFinished(league) ? Infinity : LIVE_TTL_MS };
  });
}

export type SeasonDraft = {
  draft: SleeperDraft;
  picks: SleeperDraftPick[];
  slotToRosterId: Record<string, number> | null;
  rounds: number;
  /** When it ran, epoch ms; null when Sleeper did not say. */
  startTime: number | null;
  lastPicked: number | null;
};

/**
 * The season's own draft: the rookie draft in a dynasty league. A dynasty's first season
 * has two drafts (the 35-round startup and the rookie draft); `league.draft_id` names the
 * rookie one, and `settings.draft_rounds` agrees with it.
 */
export function pickSeasonDraft(league: SleeperLeague, drafts: SleeperDraft[]): SleeperDraft | null {
  const own = drafts.filter((d) => d.season === league.season);
  const draftId = (league as SleeperLeague & { draft_id?: string }).draft_id;
  return own.find((d) => d.draft_id === draftId)
    ?? own.find((d) => d.settings?.rounds === league.settings?.draft_rounds)
    ?? own[0]
    ?? null;
}

/**
 * Every completed draft of the season, the season's own (rookie) draft first. Usually one;
 * a dynasty's first season also has its startup draft, whose picks were traded during it.
 */
export async function getSeasonDrafts(league: SleeperLeague): Promise<SeasonDraft[]> {
  return remember(`drafts:${league.league_id}`, async () => {
    const all = await SleeperService.getLeagueDrafts(league.league_id);
    const primary = pickSeasonDraft(league, all);
    const ordered = [
      ...(primary ? [primary] : []),
      ...all.filter((d) => d !== primary && d.season === league.season),
    ].filter((d) => d.status === 'complete');
    const value = await Promise.all(ordered.map(async (d): Promise<SeasonDraft> => {
      const [full, picks] = await Promise.all([
        SleeperService.getDraft(d.draft_id),
        SleeperService.getDraftPicks(d.draft_id),
      ]);
      const detail = (full ?? d) as SleeperDraft & { last_picked?: number | null };
      return {
        draft: d,
        picks,
        slotToRosterId: full?.slot_to_roster_id ?? d.slot_to_roster_id ?? null,
        rounds: d.settings?.rounds ?? 0,
        startTime: detail.start_time ?? null,
        lastPicked: detail.last_picked ?? null,
      };
    }));
    const settled = value.length > 0 && value.every((v) => v.picks.length > 0);
    return { value, ttlMs: settled ? Infinity : primary?.status === 'complete' ? INCOMPLETE_TTL_MS : LIVE_TTL_MS };
  });
}
