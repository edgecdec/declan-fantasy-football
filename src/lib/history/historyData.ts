import { resolveManager, type Who } from '@/lib/betting/userOverview';
import { crossRivalryView, rivalsView, sharedChains, type ChainSeasons, type SharedChain } from '@/lib/history/historyCross';
import { bracketRounds, compactSeason, mergeSeasons, seasonWeeks, type SeasonHistory } from '@/lib/history/historyGames';
import { sleeperPace } from '@/lib/history/historyPace';
import { LIVE_SEASON_MS, liveLeft, readStoredSeason, writeSeason } from '@/lib/history/historyStore';
import type { CrossRivalryView, HistoryView, LeagueHistoryData, RivalsView } from '@/lib/history/historyTypes';
import {
  careerView, findManager, leagueView, managerList, matrixView, playedIn, rivalryView,
} from '@/lib/history/historyViews';
import { completedWeekCount, getNflStateOrFallback } from '@/services/common/seasonService';
import { getChainSeason, getLeagueChain, getLeagueLineage, getSeasonMatchups, mapWithLimit } from '@/services/sleeper/leagueChain';
import { SleeperService, type SleeperLeague, type SleeperNflState } from '@/services/sleeper/sleeperService';

/**
 * /history's data. Everything is built a SEASON at a time (historyGames.ts → SeasonHistory, a few
 * tens of KB), memoised here and kept on disk (historyStore.ts), so a league's history, one
 * manager's every league and a pair's shared leagues all reuse the same seasons. The raw Sleeper
 * rows come through the shared league chain (leagueChain.ts) and are not kept here.
 *
 * Every cold season's Sleeper calls go through one pace (historyPace.ts): a cross-league view of a
 * long-time player is ~1,700 calls, which unpaced would trip Sleeper's per-minute limit.
 *
 * Public Sleeper data, so like /luck and /schedules any league id is accepted.
 */

/** Seasons walked back: deeper than any league on Sleeper so far, and a bound on the fan-out. */
const MAX_SEASONS = 20;
/** A league with a season under way changes as weeks finish; a finished one does not. */
const LIVE_MS = 5 * 60_000;
const SETTLED_MS = 6 * 60 * 60_000;
const MAX_LEAGUES = 40;
/** Sleeper's first fantasy season: a manager's league lists are read from here on. */
const FIRST_SEASON = 2017;
const GUILLOTINE = 3;

const memo = new Map<string, { expires: number; data: Promise<LeagueHistoryData | null> }>();

export function clearHistoryMemo(): void {
  memo.clear();
  seasonMemo.clear();
  listMemo.clear();
  opponentsMemo.clear();
}

// ---------------------------------------------------------------- one season

/** A season under way is re-read once its next week is in, and within the week every twelve hours. */
const SEASON_LIVE_MS = LIVE_SEASON_MS;
const SEASON_FINAL_MS = 24 * 60 * 60_000;
/** A read with a hole in it (a failed fetch) is retried soon and never written to disk. */
const SEASON_GAP_MS = 60_000;
/** ~20KB a season: 1,000 is ~20MB, a dozen heavy players' every league. */
const MAX_SEASON_MEMO = 1000;

type SeasonEntry = { key: string; expires: number; data: Promise<SeasonHistory> };
const seasonMemo = new Map<string, SeasonEntry>();

/** 'final' once Sleeper calls the season complete, else the weeks it has finished. */
function seasonState(league: SleeperLeague, state: SleeperNflState): { done: number; key: string } {
  const drafted = !['pre_draft', 'drafting'].includes(league.status ?? '');
  const done = drafted ? completedWeekCount(state, league.season, league.settings?.last_scored_leg) : 0;
  return { done, key: league.status === 'complete' ? 'final' : `wk${done}` };
}

async function fetchSeason(league: SleeperLeague, done: number, key: string): Promise<{ season: SeasonHistory; ttl: number }> {
  // Rosters, users and both brackets, then a call a week.
  await sleeperPace.take(4);
  const cs = await getChainSeason(league, { brackets: true });
  // Sleeper answers `null`, not [], for a league with no bracket (a guillotine, a season pre-playoffs).
  const winners = Array.isArray(cs.winnersBracket) ? cs.winnersBracket : [];
  const losers = Array.isArray(cs.losersBracket) ? cs.losersBracket : [];
  // A guillotine has no opponents, so its matchups would be read for nothing.
  const weeks = league.settings?.type === GUILLOTINE ? [] : seasonWeeks(league, bracketRounds(winners), done);
  let matchups = new Map<number, { roster_id: number; matchup_id: number | null; points?: number | null; custom_points?: number | null }[]>();
  if (weeks.length) {
    await sleeperPace.take(weeks.length);
    matchups = await getSeasonMatchups(league, weeks.length);
  }
  const season = compactSeason({
    league,
    rosters: cs.rosters,
    rosterToOwner: cs.rosterToOwner,
    ownerNames: cs.ownerNames,
    avatars: Object.fromEntries(cs.users.map(u => [u.user_id, u.avatar ?? null])),
    winnersBracket: winners,
    losersBracket: losers,
    matchups,
    throughWeek: done,
  });
  // A played week always has rows, so an empty one is a failed fetch, as are no rosters at all.
  const gap = cs.rosters.length === 0 || weeks.some(w => (matchups.get(w) ?? []).length === 0);
  if (gap) return { season, ttl: SEASON_GAP_MS };
  await writeSeason(league.league_id, key, season);
  return { season, ttl: key === 'final' ? SEASON_FINAL_MS : SEASON_LIVE_MS };
}

/** One league-season: memo, then disk, then Sleeper. */
export function loadSeasonHistory(league: SleeperLeague, state: SleeperNflState): Promise<SeasonHistory> {
  const { done, key } = seasonState(league, state);
  const id = league.league_id;
  const hit = seasonMemo.get(id);
  if (hit && hit.key === key && hit.expires > Date.now()) {
    seasonMemo.delete(id);
    seasonMemo.set(id, hit);
    return hit.data;
  }
  const entry: SeasonEntry = { key, expires: Date.now() + SEASON_GAP_MS, data: Promise.resolve(null as unknown as SeasonHistory) };
  entry.data = (async () => {
    const stored = await readStoredSeason(id, key);
    // From disk, a season under way keeps only the rest of its twelve hours, not twelve more.
    if (stored) return { season: stored.season, ttl: key === 'final' ? SEASON_FINAL_MS : liveLeft(stored.at) };
    return fetchSeason(league, done, key);
  })().then(
    ({ season, ttl }) => {
      entry.expires = Date.now() + ttl;
      return season;
    },
    err => {
      if (seasonMemo.get(id) === entry) seasonMemo.delete(id);
      throw err;
    },
  );
  seasonMemo.delete(id);
  seasonMemo.set(id, entry);
  while (seasonMemo.size > MAX_SEASON_MEMO) seasonMemo.delete(seasonMemo.keys().next().value as string);
  return entry.data;
}

// ---------------------------------------------------------------- one league

async function build(leagueId: string): Promise<LeagueHistoryData | null> {
  const [state, lineage] = await Promise.all([
    getNflStateOrFallback(),
    getLeagueLineage(leagueId, { maxSeasons: MAX_SEASONS }),
  ]);
  if (!lineage.length) return null;
  return mergeSeasons(await mapWithLimit(lineage, 2, l => loadSeasonHistory(l, state)));
}

/** A league's history, newest season's id or any earlier one. Null if Sleeper does not know it. */
export function loadLeagueHistory(leagueId: string): Promise<LeagueHistoryData | null> {
  const hit = memo.get(leagueId);
  if (hit && hit.expires > Date.now()) return hit.data;
  const data = build(leagueId);
  const entry = { expires: Date.now() + LIVE_MS, data };
  memo.set(leagueId, entry);
  data.then(
    d => { entry.expires = Date.now() + (d && d.seasons.every(s => s.complete) ? SETTLED_MS : LIVE_MS); },
    () => memo.delete(leagueId),
  );
  while (memo.size > MAX_LEAGUES) memo.delete(memo.keys().next().value as string);
  return data;
}

export type HistoryViewName = 'matrix' | 'rivalry' | 'league' | 'career';

export type HistoryLoad<T> =
  | { status: 200; body: T }
  | { status: 400 | 404 | 422; body: { ok: false; error: string } };

const fail = (status: 400 | 404 | 422, error: string) => ({ status, body: { ok: false as const, error } });

/**
 * One /history view. `who` is optional for the grid and the champions, which are league-wide (it
 * only marks the caller), and required for a rivalry or a career.
 */
export async function loadHistoryView(
  leagueId: string,
  view: HistoryViewName,
  who: Who,
  opponent?: string | null,
): Promise<HistoryLoad<HistoryView>> {
  const data = await loadLeagueHistory(leagueId);
  if (!data) return fail(404, 'Sleeper does not know that league.');

  const wanted = Boolean(who.username || who.discordUserId);
  const manager = wanted ? await resolveManager(who) : null;
  if (manager && !manager.ok && (view === 'rivalry' || view === 'career' || manager.error !== 'not_linked')) {
    return fail(manager.status, manager.error);
  }
  const me = manager?.ok ? manager.userId : null;
  const name = manager?.ok ? manager.displayName : null;
  const h2hGames = data.games.some(g => g.kind === 'regular' || g.kind === 'playoff');

  if (view === 'matrix') {
    if (!h2hGames) return fail(422, 'No head-to-head games in this league yet — a guillotine league has none.');
    return { status: 200, body: matrixView(data, me) };
  }
  if (view === 'league') return { status: 200, body: leagueView(data, me) };

  if (!me) return fail(400, 'Who? Pass a Sleeper username, or link your account.');
  if (!playedIn(data, me)) return fail(404, `${name} never had a team in ${data.name}.`);
  if (view === 'career') return { status: 200, body: careerView(data, me) };

  if (!opponent?.trim()) return fail(400, 'Pick an opponent.');
  const opp = findManager(data, opponent);
  if (!opp) return fail(404, `Nobody called “${opponent.trim()}” has had a team in ${data.name}.`);
  if (opp === me) return fail(400, 'That is the same manager twice.');
  if (!h2hGames) return fail(422, 'No head-to-head games in this league — a guillotine league has none.');
  return { status: 200, body: rivalryView(data, me, opp) };
}

/** Everyone who has had a team in the league, for the opponent autocomplete: no matchups loaded. */
export async function loadHistoryManagers(leagueId: string): Promise<{ userId: string; name: string; seasons: number }[]> {
  const cached = memo.get(leagueId);
  if (cached && cached.expires > Date.now()) {
    const d = await cached.data;
    if (d) return managerList(d);
  }
  const chain = await getLeagueChain(leagueId, { maxSeasons: MAX_SEASONS, brackets: true });
  const seasons = new Map<string, { name: string; n: number }>();
  for (const cs of chain) {
    for (const id of Object.values(cs.rosterToOwner)) {
      if (id.startsWith('roster:')) continue;
      seasons.set(id, { name: cs.ownerNames[id] ?? id, n: (seasons.get(id)?.n ?? 0) + 1 });
    }
  }
  return [...seasons.entries()]
    .map(([userId, s]) => ({ userId, name: s.name, seasons: s.n }))
    .sort((a, b) => b.seasons - a.seasons || a.name.localeCompare(b.name));
}

/** A manager's leagues this season and how far back each goes, for the league autocomplete. */
export async function loadHistoryLeagues(who: Who): Promise<HistoryLoad<{ leagues: { leagueId: string; name: string; seasons: number; first: string }[] }>> {
  const manager = await resolveManager(who);
  if (!manager.ok) return fail(manager.status, manager.error);
  const state = await getNflStateOrFallback();
  const leagues = await SleeperService.getLeagues(manager.userId, state.season);
  const rows = await mapWithLimit(leagues, 6, async l => {
    const lineage = await getLeagueLineage(l.league_id, { maxSeasons: MAX_SEASONS }).catch(() => [l]);
    return { leagueId: l.league_id, name: l.name, seasons: lineage.length, first: lineage[0]?.season ?? l.season };
  });
  rows.sort((a, b) => b.seasons - a.seasons || a.name.localeCompare(b.name));
  return { status: 200, body: { leagues: rows } };
}

// ---------------------------------------------------------------- across every league

/** A past season's league list does not change; this season's gains leagues as they are made. */
const LIST_PAST_MS = 12 * 60 * 60_000;
const LIST_LIVE_MS = 30 * 60_000;
/** SleeperService answers a failed read with [], so an empty list is believed only briefly. */
const LIST_EMPTY_MS = 10 * 60_000;
const MAX_LISTS = 400;

const listMemo = new Map<string, { expires: number; data: Promise<SleeperLeague[]> }>();

function seasonLeagues(userId: string, season: string, live: boolean): Promise<SleeperLeague[]> {
  const key = `${userId}:${season}`;
  const hit = listMemo.get(key);
  if (hit && hit.expires > Date.now()) return hit.data;
  const entry = { expires: Date.now() + LIST_EMPTY_MS, data: SleeperService.getLeagues(userId, season) };
  entry.data.then(
    list => { entry.expires = Date.now() + (!Array.isArray(list) || list.length === 0 ? LIST_EMPTY_MS : live ? LIST_LIVE_MS : LIST_PAST_MS); },
    () => listMemo.delete(key),
  );
  listMemo.set(key, entry);
  while (listMemo.size > MAX_LISTS) listMemo.delete(listMemo.keys().next().value as string);
  return entry.data;
}

/** The newest season a league can be in: Sleeper's league season runs ahead of the NFL's in the offseason. */
function latestSeason(state: SleeperNflState): number {
  return Math.max(Number(state.season) || 0, Number(state.league_season) || 0);
}

/** Every league a manager has been in, every season since Sleeper began. */
export async function loadUserLeagues(userId: string, state: SleeperNflState): Promise<SleeperLeague[]> {
  const last = latestSeason(state);
  const seasons = Array.from({ length: Math.max(0, last - FIRST_SEASON + 1) }, (_, i) => String(FIRST_SEASON + i));
  const lists = await mapWithLimit(seasons, 4, s => seasonLeagues(userId, s, Number(s) >= last - 1));
  return lists.flatMap(l => (Array.isArray(l) ? l : [])).filter(l => l && l.league_id);
}

async function chainSeasons(chains: SharedChain<SleeperLeague>[], state: SleeperNflState): Promise<ChainSeasons[]> {
  const flat = chains.flatMap(c => c.leagues);
  const loaded = await mapWithLimit(flat, 3, l => loadSeasonHistory(l, state));
  const byId = new Map(flat.map((l, i) => [l.league_id, loaded[i]]));
  return chains.map(chain => ({ chain, seasons: chain.leagues.map(l => byId.get(l.league_id)!) }));
}

export type CrossViewName = 'xrivalry' | 'rivals';

/**
 * Across every league: without an opponent, the manager in all of theirs (`rivals`); with one, the
 * two of them in every league both had a team in (`xrivalry`). The opponent is a Sleeper user id
 * or username, as the autocomplete supplies.
 */
export async function loadCrossView(
  view: CrossViewName,
  who: Who,
  opponent?: string | null,
): Promise<HistoryLoad<CrossRivalryView | RivalsView>> {
  const manager = await resolveManager(who);
  if (!manager.ok) return fail(manager.status, manager.error);
  const state = await getNflStateOrFallback();
  const mine = await loadUserLeagues(manager.userId, state);

  if (view === 'rivals') {
    const v = rivalsView(await chainSeasons(sharedChains(mine, null), state), manager.userId);
    if (!v) return fail(404, `${manager.displayName} has not played a season on Sleeper yet.`);
    return { status: 200, body: v };
  }

  const typed = opponent?.trim();
  if (!typed) return fail(400, 'Pick an opponent.');
  const other = await SleeperService.getUser(typed).catch(() => null);
  if (!other) return fail(404, `Sleeper has no user called “${typed}”.`);
  const otherName = other.display_name || other.username;
  if (other.user_id === manager.userId) return fail(400, 'That is the same manager twice.');
  const chains = sharedChains(mine, await loadUserLeagues(other.user_id, state));
  if (!chains.length) return fail(404, `${manager.displayName} and ${otherName} have never been in a league together.`);
  const v = crossRivalryView(await chainSeasons(chains, state), manager.userId, other.user_id);
  if (!v) return fail(404, `${manager.displayName} and ${otherName} have been in a league together, but never both with a team.`);
  return { status: 200, body: v };
}

const OPPONENTS_MS = 30 * 60_000;
const opponentsMemo = new Map<string, { expires: number; data: Promise<{ userId: string; name: string; leagues: number }[]> }>();

/**
 * Opponents for the autocomplete when no league is picked: everyone in the manager's leagues this
 * season and last, most shared leagues first. Must answer inside Discord's three seconds, so it reads
 * two seasons' users rather than every league ever; any other Sleeper username can still be typed.
 */
export async function loadHistoryOpponents(who: Who): Promise<HistoryLoad<{ opponents: { userId: string; name: string; leagues: number }[] }>> {
  const manager = await resolveManager(who);
  if (!manager.ok) return fail(manager.status, manager.error);
  const hit = opponentsMemo.get(manager.userId);
  if (hit && hit.expires > Date.now()) return { status: 200, body: { opponents: await hit.data } };
  const data = (async () => {
    const state = await getNflStateOrFallback();
    const last = latestSeason(state);
    const leagues = (await Promise.all([String(last), String(last - 1)].map(s => seasonLeagues(manager.userId, s, true)))).flat();
    const users = await mapWithLimit(leagues, 8, l => SleeperService.getLeagueUsers(l.league_id));
    const seen = new Map<string, { name: string; leagues: Set<string> }>();
    users.forEach((list, i) => {
      for (const u of Array.isArray(list) ? list : []) {
        if (u.user_id === manager.userId) continue;
        const e = seen.get(u.user_id) ?? { name: u.display_name || u.username, leagues: new Set<string>() };
        e.leagues.add(leagues[i].name);
        seen.set(u.user_id, e);
      }
    });
    return [...seen.entries()]
      .map(([userId, e]) => ({ userId, name: e.name, leagues: e.leagues.size }))
      .sort((a, b) => b.leagues - a.leagues || a.name.localeCompare(b.name));
  })();
  opponentsMemo.set(manager.userId, { expires: Date.now() + OPPONENTS_MS, data });
  data.catch(() => opponentsMemo.delete(manager.userId));
  while (opponentsMemo.size > 200) opponentsMemo.delete(opponentsMemo.keys().next().value as string);
  return { status: 200, body: { opponents: await data } };
}
