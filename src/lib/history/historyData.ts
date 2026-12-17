import { resolveManager, type Who } from '@/lib/betting/userOverview';
import { bracketRounds, buildHistory, seasonWeeks, type SeasonInput } from '@/lib/history/historyGames';
import type { HistoryView, LeagueHistoryData } from '@/lib/history/historyTypes';
import {
  careerView, findManager, leagueView, managerList, matrixView, playedIn, rivalryView,
} from '@/lib/history/historyViews';
import { completedWeekCount, getNflStateOrFallback } from '@/services/common/seasonService';
import { getLeagueChain, getLeagueLineage, getSeasonMatchups, mapWithLimit } from '@/services/sleeper/leagueChain';
import { SleeperService } from '@/services/sleeper/sleeperService';

/**
 * /history's data: a league's seasons through the shared league chain (memoised there, raw), then
 * the game list built from them (memoised here, small: ~80KB for six seasons of twelve teams).
 *
 * Public Sleeper data, so like /luck and /schedules any league id is accepted.
 */

/** Seasons walked back: deeper than any league on Sleeper so far, and a bound on the fan-out. */
const MAX_SEASONS = 20;
/** A league with a season under way changes as weeks finish; a finished one does not. */
const LIVE_MS = 5 * 60_000;
const SETTLED_MS = 6 * 60 * 60_000;
const MAX_LEAGUES = 40;

const memo = new Map<string, { expires: number; data: Promise<LeagueHistoryData | null> }>();

export function clearHistoryMemo(): void {
  memo.clear();
}

async function build(leagueId: string): Promise<LeagueHistoryData | null> {
  const [state, chain] = await Promise.all([
    getNflStateOrFallback(),
    getLeagueChain(leagueId, { maxSeasons: MAX_SEASONS, brackets: true }),
  ]);
  if (!chain.length) return null;
  const inputs = await mapWithLimit(chain, 2, async (cs): Promise<SeasonInput> => {
    // Sleeper answers `null`, not [], for a league with no bracket (a guillotine, a season pre-playoffs).
    const winners = Array.isArray(cs.winnersBracket) ? cs.winnersBracket : [];
    const losers = Array.isArray(cs.losersBracket) ? cs.losersBracket : [];
    const drafted = !['pre_draft', 'drafting'].includes(cs.league.status ?? '');
    const done = drafted ? completedWeekCount(state, cs.season, cs.league.settings?.last_scored_leg) : 0;
    const weeks = seasonWeeks(cs.league, bracketRounds(winners), done);
    const matchups = weeks.length ? await getSeasonMatchups(cs.league, weeks.length) : new Map();
    return {
      league: cs.league,
      rosters: cs.rosters,
      rosterToOwner: cs.rosterToOwner,
      ownerNames: cs.ownerNames,
      avatars: Object.fromEntries(cs.users.map(u => [u.user_id, u.avatar ?? null])),
      winnersBracket: winners,
      losersBracket: losers,
      matchups,
      throughWeek: done,
    };
  });
  return buildHistory(inputs);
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
