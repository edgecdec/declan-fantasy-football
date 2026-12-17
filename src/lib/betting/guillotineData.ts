import type { NflGamesResponse } from '@/app/api/betting/nfl-games/route';
import { buildGuillotineBody, guillotineLadderRow, GUILLOTINE_SIMS, type GuillotineRosterInput } from '@/lib/betting/guillotineSim';
import type { GuillotineResponse, LadderRow } from '@/lib/betting/playoffOdds';
import { bestLineupsByRoster } from '@/services/betting/matchupMarkets';
import { sideDistribution, type StarterInput } from '@/services/betting/liveOdds';

/**
 * Loads a guillotine / chopped league (settings.type 3) and runs guillotineSim on it, for /playoffs.
 *
 * Read-only, like the rest of /playoffs: this week's lineups come from bestLineupsByRoster, the same
 * best-available lineups the This Week page prices chop odds from, so the two cannot disagree about
 * who is in danger this week.
 */

const SLEEPER_BASE = 'https://api.sleeper.app/v1';
export const SEED = 20260904;

export type LeagueLite = {
  league_id: string;
  name?: string;
  season: string;
  status?: string;
  settings: Record<string, number | null | undefined>;
};
export type RosterLite = { roster_id: number; owner_id: string | null; players: string[] | null; settings: { eliminated?: number | null } };
export type UserLite = { user_id: string; display_name?: string };
export type MatchupLite = { roster_id: number; points: number | null };

export type GuillotineLoad =
  | { status: 200; body: GuillotineResponse }
  | { status: 409 | 422 | 502; body: { ok: false; error: string; finished?: { league: GuillotineResponse['league']; ladder: LadderRow[] } } };

async function j<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url, { cache: 'no-store' });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Whether /playoffs should treat a league as a guillotine. */
export function isGuillotineLeague(league: { settings?: Record<string, unknown> } | null | undefined): boolean {
  return league?.settings?.type === 3;
}

/**
 * The week whose chop is next. Taken from the rosters as well as the league, because the two are
 * cached separately: right after a chop posts, a roster can already carry its `eliminated` week while
 * the league's `last_chopped_leg` still shows the week before.
 */
export function nextChopWeek(league: LeagueLite, rosters: RosterLite[]): number {
  const start = Number(league.settings.start_week ?? 1) || 1;
  const lastChopped = Number(league.settings.last_chopped_leg ?? 0) || 0;
  const lastEliminated = Math.max(0, ...rosters.map(r => Number(r.settings?.eliminated ?? 0) || 0));
  return Math.max(start, lastChopped + 1, lastEliminated + 1);
}

/** A full week for these starters, as if before kickoff: the base the simulation shrinks for later weeks. */
export function fullWeek(starters: StarterInput[]): { mean: number; sd: number } {
  const d = sideDistribution(starters.map(s => ({
    ...s,
    actualPoints: 0,
    gameState: 'pre' as const,
    remainingMinutes: 60,
    // Both are corrections to a game in progress (a defence's live points-allowed bracket).
    meanAdjustment: undefined,
    extraVariance: undefined,
  })));
  return { mean: d.mean, sd: Math.sqrt(d.variance) };
}

/** The refusal once one roster is left, with the ladder of how far everybody got. */
export function guillotineOverMessage(winner: string | null): string {
  return winner ? `The guillotine is done — ${winner} is the last one standing.` : 'The guillotine is done.';
}

/** What Sleeper returns for a guillotine league, as far as the odds need it. */
export type GuillotineRaw = {
  league: LeagueLite;
  rosters: RosterLite[];
  users: UserLite[] | null;
  /** Matchups for every week a roster was chopped, for the score that did it. */
  matchupsByWeek: Map<number, MatchupLite[]>;
};

/** The week a roster was chopped, or null while it is alive. */
export function choppedWeekOf(r: RosterLite): number | null {
  const w = Number(r.settings?.eliminated ?? 0) || 0;
  return w > 0 ? w : null;
}

/**
 * Sleeper's data plus this week's lineups, as the simulation's inputs. Pure: computeGuillotine does
 * the fetching, and the tests feed it a snapshot.
 */
export function guillotineInputs(raw: GuillotineRaw, lineupFor: (rosterId: number) => StarterInput[] | undefined): GuillotineRosterInput[] {
  const { rosters, users, matchupsByWeek } = raw;
  const nameOf = (r: RosterLite) => users?.find(u => u.user_id === r.owner_id)?.display_name || `Roster ${r.roster_id}`;
  return rosters.map(r => {
    const choppedWeek = choppedWeekOf(r);
    const base: GuillotineRosterInput = {
      rosterId: r.roster_id,
      name: nameOf(r),
      choppedWeek,
      choppedPoints: choppedWeek === null ? null : matchupsByWeek.get(choppedWeek)?.find(m => m.roster_id === r.roster_id)?.points ?? null,
    };
    if (choppedWeek !== null) return base;
    const starters = lineupFor(r.roster_id);
    // An alive roster with no lineup at all scores nothing: a near-certain chop, not a missing row.
    if (!starters || starters.length === 0) return { ...base, now: { mean: 0, sd: 1, banked: 0 }, full: { mean: 0, sd: 1 } };
    const d = sideDistribution(starters);
    return { ...base, now: { mean: d.mean, sd: Math.sqrt(d.variance), banked: d.banked }, full: fullWeek(starters) };
  });
}

/** The week of the final chop, a two-roster final: one chop a week from the start week until one is left. */
export function finalChopWeek(league: LeagueLite, rosters: RosterLite[]): number {
  const start = Number(league.settings.start_week ?? 1) || 1;
  return start + rosters.length - 2;
}

/**
 * Settles a final Sleeper has scored but not marked: with the season past its final chop and more
 * than one roster still unmarked, the top score among them that week is the winner and the rest are
 * chopped there. Returns the rosters unchanged otherwise.
 */
export function settleFinal(raw: GuillotineRaw, finalWeekMatchups: MatchupLite[] | null): RosterLite[] {
  const alive = raw.rosters.filter(r => choppedWeekOf(r) === null);
  const final = finalChopWeek(raw.league, raw.rosters);
  const past = raw.league.status === 'complete' || nextChopWeek(raw.league, raw.rosters) > final;
  if (alive.length <= 1 || !past || !finalWeekMatchups?.length) return raw.rosters;
  const points = (id: number) => finalWeekMatchups.find(m => m.roster_id === id)?.points ?? -Infinity;
  // Not scored yet (Sleeper lists the week with zeros): no winner to name.
  if (!alive.some(r => points(r.roster_id) > 0)) return raw.rosters;
  const top = alive.reduce((best, r) => (points(r.roster_id) > points(best.roster_id) ? r : best));
  return raw.rosters.map(r =>
    choppedWeekOf(r) === null && r.roster_id !== top.roster_id ? { ...r, settings: { ...r.settings, eliminated: final } } : r);
}

/** The finished guillotine: who is left, and everybody's ladder as results. */
export function guillotineFinished(raw: GuillotineRaw): { winner: string | null; ladder: LadderRow[] } {
  const alive = raw.rosters.filter(r => choppedWeekOf(r) === null);
  const winner = alive.length === 1
    ? raw.users?.find(u => u.user_id === alive[0].owner_id)?.display_name || `Roster ${alive[0].roster_id}`
    : null;
  // A final with no score to settle it leaves every finalist an even share of the title, not a 100 each.
  const ladder = raw.rosters.map(r =>
    guillotineLadderRow(r.roster_id, alive.length, { alive: choppedWeekOf(r) === null, survive: [], win: 1 / Math.max(1, alive.length) }));
  return { winner, ladder };
}

/**
 * Sleeper's league, rosters and users, the score that chopped each roster, and a final Sleeper has
 * scored but not marked already settled. Shared by /playoffs and /chop, so the two always agree on
 * who is alive and which week is next.
 */
export async function loadGuillotineRaw(leagueId: string): Promise<
  | { ok: true; raw: GuillotineRaw; over: boolean }
  | { ok: false; status: 422 | 502; error: string }
> {
  const [league, rosters, users] = await Promise.all([
    j<LeagueLite>(`${SLEEPER_BASE}/league/${leagueId}`),
    j<RosterLite[]>(`${SLEEPER_BASE}/league/${leagueId}/rosters`),
    j<UserLite[]>(`${SLEEPER_BASE}/league/${leagueId}/users`),
  ]);
  if (!league || !rosters) return { ok: false, status: 502, error: 'Could not load the league from Sleeper.' };
  if (!isGuillotineLeague(league)) return { ok: false, status: 422, error: 'This is not a guillotine (chopped) league.' };
  if (league.settings.disable_elimination) {
    return { ok: false, status: 422, error: 'This league has elimination turned off, so nobody is chopped.' };
  }

  // The score that chopped each eliminated roster: one matchups call per chop week.
  const chopWeeks = [...new Set(rosters.map(choppedWeekOf).filter((w): w is number => w !== null))];
  const matchupsByWeek = new Map<number, MatchupLite[]>(await Promise.all(chopWeeks.map(async w =>
    [w, (await j<MatchupLite[]>(`${SLEEPER_BASE}/league/${leagueId}/matchups/${w}`)) ?? []] as [number, MatchupLite[]])));
  let raw: GuillotineRaw = { league, rosters, users, matchupsByWeek };

  // Past the final chop with the final not yet marked on the rosters: settle it from the scores. If
  // even that fails it is still over: report it done rather than price a week that has no chop.
  const final = finalChopWeek(league, rosters);
  const over = league.status === 'complete' || nextChopWeek(league, rosters) > final;
  if (over) {
    const finalWeek = matchupsByWeek.get(final) ?? (await j<MatchupLite[]>(`${SLEEPER_BASE}/league/${leagueId}/matchups/${final}`));
    const settled = settleFinal(raw, finalWeek);
    if (settled !== rosters) {
      raw = { ...raw, rosters: settled, matchupsByWeek: new Map([...matchupsByWeek, [final, finalWeek ?? []]]) };
    }
  }
  return { ok: true, raw, over: over || raw.rosters.filter(r => choppedWeekOf(r) === null).length <= 1 };
}

/** One week's matchups straight from Sleeper, for a past week's final scores. */
export function loadMatchups(leagueId: string, week: number): Promise<MatchupLite[] | null> {
  return j<MatchupLite[]>(`${SLEEPER_BASE}/league/${leagueId}/matchups/${week}`);
}

export async function computeGuillotine(
  leagueId: string,
  loadGames: (season: string, week: number) => Promise<NflGamesResponse | null>,
): Promise<GuillotineLoad> {
  const loaded = await loadGuillotineRaw(leagueId);
  if (!loaded.ok) return { status: loaded.status, body: { ok: false, error: loaded.error } };
  const { raw, over } = loaded;
  const { league } = raw;
  const info = { leagueId, name: league.name ?? 'League', season: league.season };

  if (over) {
    const { winner, ladder } = guillotineFinished(raw);
    return { status: 409, body: { ok: false, error: guillotineOverMessage(winner), finished: { league: info, ladder } } };
  }

  const week = nextChopWeek(league, raw.rosters);
  const games = await loadGames(league.season, week).catch(() => null);
  const best = games?.ok ? await bestLineupsByRoster(leagueId, week, games).catch(() => null) : null;
  if (!best) return { status: 502, body: { ok: false, error: `Could not price week ${week}'s lineups.` } };

  return {
    status: 200,
    body: buildGuillotineBody({
      league: info,
      currentWeek: week,
      bestBall: Number(league.settings.best_ball ?? 0) === 1,
      rosters: guillotineInputs(raw, id => best.get(id)),
      sims: GUILLOTINE_SIMS,
      seed: SEED,
    }),
  };
}
