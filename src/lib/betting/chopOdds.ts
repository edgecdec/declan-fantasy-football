import { simulateGuillotine } from '@/lib/betting/guillotineSim';
import { choppedWeekOf, guillotineInputs, type GuillotineRaw, type MatchupLite } from '@/lib/betting/guillotineData';
import type { StarterInput } from '@/services/betting/liveOdds';
import { eliminationProbabilities } from '@/services/week/choppedRisk';
import type { ChopBubble, ChopResponse, ChopState, ChopTeam } from '@/lib/betting/chopTypes';

/**
 * Who gets chopped this week, for /chop and the Chop watch block on /week.
 *
 * One week of a guillotine league seen from the chop line, rather than /playoffs' whole-season
 * survival ladder:
 *
 *  - **This week's chance** is the same integral /week has always used (choppedRisk's
 *    eliminationProbabilities) on the same best-available lineups, live scores included, so the two
 *    pages cannot disagree and the number does not jitter between refreshes.
 *  - **The week after, and the title** come from guillotineSim, which plays this week out from the
 *    same distributions and later weeks from each roster's full-week projection.
 *  - **The bubble** is the two lowest expected finals: the one on the block, and the one it has to
 *    pass. Their gap in points is the plainest summary of how close the chop is.
 *
 * Pure: chopData does the fetching, and the tests feed it a snapshot.
 */

export type { ChopBubble, ChopResponse, ChopState, ChopTeam } from '@/lib/betting/chopTypes';

type LeagueInfo = ChopResponse['league'];

const nameOf = (raw: GuillotineRaw, rosterId: number): string => {
  const r = raw.rosters.find(x => x.roster_id === rosterId);
  return raw.users?.find(u => u.user_id === r?.owner_id)?.display_name || `Roster ${rosterId}`;
};

/** Chops before `week`, latest first. */
export function choppedBefore(raw: GuillotineRaw, week: number): ChopResponse['chopped'] {
  return raw.rosters
    .map(r => ({ r, w: choppedWeekOf(r) }))
    .filter((x): x is { r: typeof x.r; w: number } => x.w !== null && x.w < week)
    .sort((a, b) => b.w - a.w)
    .map(({ r, w }) => ({
      week: w,
      rosterId: r.roster_id,
      name: nameOf(raw, r.roster_id),
      points: raw.matchupsByWeek.get(w)?.find(m => m.roster_id === r.roster_id)?.points ?? null,
    }));
}

/** The two lowest expected finals, or null with fewer than two rosters. */
export function chopBubble(teams: Pick<ChopTeam, 'rosterId' | 'name' | 'projected'>[]): ChopBubble | null {
  if (teams.length < 2) return null;
  const [lowest, next] = [...teams].sort((a, b) => a.projected - b.projected || a.rosterId - b.rosterId);
  const pick = (t: typeof lowest) => ({ rosterId: t.rosterId, name: t.name, projected: t.projected });
  return { lowest: pick(lowest), next: pick(next), points: next.projected - lowest.projected };
}

/** A roster under this chance of being chopped is not on the bubble, however low it ranks. */
export const BUBBLE_MIN_P = 0.1;

/**
 * Pills for the two lowest: the one on the block, and the bubble above it. The bubble is a claim
 * about risk, not rank, so it needs a real chance of the chop (BUBBLE_MIN_P); otherwise a two-roster
 * final would call the 99%-safe roster "bubble" just for being second. A past week's result has no
 * chances, so there it is the closest survivor, and only with a field of three or more.
 */
function tagged<T extends Pick<ChopTeam, 'rosterId' | 'tag' | 'pChop'>>(teams: T[], bubble: ChopBubble | null, result: boolean): T[] {
  if (!bubble) return teams;
  const isBubble = (t: T) => t.rosterId === bubble.next.rosterId && (result ? teams.length >= 3 : t.pChop >= BUBBLE_MIN_P);
  return teams.map(t => ({
    ...t,
    tag: t.tag ?? (t.rosterId === bubble.lowest.rosterId ? 'block' : isBubble(t) ? 'bubble' : null),
  }));
}

const byRisk = (a: ChopTeam, b: ChopTeam) => b.pChop - a.pChop || a.projected - b.projected || a.rosterId - b.rosterId;

/** Where the week stands, from its starters' games. */
export function chopState(lineups: StarterInput[][]): Exclude<ChopState, 'upcoming'> {
  const all = lineups.flat();
  if (all.length === 0 || all.every(s => s.gameState === 'pre')) return 'pre';
  if (all.every(s => s.gameState === 'post')) return 'final';
  return 'live';
}

/**
 * The next chop, live: this week's chance for every alive roster, the week after's and the title's
 * from the simulation. `week` may be a later week than `currentWeek`, for a page showing that week:
 * then the chances are the simulation's for that week, and there are no scores yet.
 */
export function buildChopBody(args: {
  league: LeagueInfo;
  raw: GuillotineRaw;
  currentWeek: number;
  week?: number;
  lastWeek: number;
  bestBall: boolean;
  lineups: Map<number, StarterInput[]>;
  sims: number;
  seed: number;
}): ChopResponse {
  const { raw, currentWeek, lastWeek, lineups } = args;
  const week = args.week ?? currentWeek;
  const k = week - currentWeek;
  const alive = guillotineInputs(raw, id => lineups.get(id)).filter(r => r.choppedWeek === null && r.now && r.full);
  const sim = simulateGuillotine({
    teams: alive.map(r => ({ rosterId: r.rosterId, now: { mean: r.now!.mean, sd: r.now!.sd }, full: r.full! })),
    sims: args.sims,
    seed: args.seed,
  });
  const survive = (id: number, i: number) => (i < 0 ? 1 : sim.find(s => s.rosterId === id)?.survive[i] ?? 0);
  const chops = Math.max(0, alive.length - 1);
  const nowOdds = eliminationProbabilities(alive.map(r => ({ rosterId: r.rosterId, banked: r.now!.banked, mean: r.now!.mean, sd: r.now!.sd })));

  const teams: ChopTeam[] = alive.map(r => {
    const starters = lineups.get(r.rosterId) ?? [];
    const pChop = k === 0 ? nowOdds.get(r.rosterId) ?? 0 : survive(r.rosterId, k - 1) - survive(r.rosterId, k);
    return {
      rosterId: r.rosterId,
      name: r.name,
      pChop: Math.max(0, pChop),
      banked: k === 0 ? r.now!.banked : 0,
      projected: k === 0 ? r.now!.mean : r.full!.mean,
      sd: k === 0 ? r.now!.sd : r.full!.sd,
      playersLeft: k === 0 ? starters.filter(s => s.gameState !== 'post').length : starters.length,
      playersTotal: starters.length,
      tag: null,
      pChopNext: k + 1 < chops ? Math.max(0, survive(r.rosterId, k) - survive(r.rosterId, k + 1)) : null,
      win: sim.find(s => s.rosterId === r.rosterId)?.win ?? (alive.length === 1 ? 1 : 0),
    };
  });
  const bubble = k === 0 ? chopBubble(teams) : null;

  return {
    ok: true,
    phase: 'chop',
    league: args.league,
    week,
    currentWeek,
    nextWeek: week < lastWeek ? week + 1 : null,
    lastWeek,
    state: k === 0 ? chopState(alive.map(r => lineups.get(r.rosterId) ?? [])) : 'upcoming',
    alive: alive.length,
    teamsTotal: raw.rosters.length,
    bestBall: args.bestBall,
    sims: args.sims,
    teams: tagged(teams, bubble, false).sort(byRisk),
    bubble,
    chopped: choppedBefore(raw, currentWeek),
  };
}

/**
 * A week whose chop has already happened: everyone who was still in it, their final score, and the
 * roster it took. No simulation; these are results.
 */
export function buildPastChopBody(args: {
  league: LeagueInfo;
  raw: GuillotineRaw;
  currentWeek: number;
  week: number;
  lastWeek: number;
  bestBall: boolean;
  matchups: MatchupLite[];
}): ChopResponse {
  const { raw, week, matchups } = args;
  const inThen = raw.rosters.filter(r => {
    const w = choppedWeekOf(r);
    return w === null || w >= week;
  });
  const teams: ChopTeam[] = inThen.map(r => {
    const points = matchups.find(m => m.roster_id === r.roster_id)?.points ?? 0;
    const out = choppedWeekOf(r) === week;
    return {
      rosterId: r.roster_id,
      name: nameOf(raw, r.roster_id),
      pChop: out ? 1 : 0,
      banked: points,
      projected: points,
      sd: 0,
      playersLeft: 0,
      playersTotal: 0,
      tag: out ? 'chopped' : null,
      pChopNext: null,
      win: null,
    };
  });
  const bubble = chopBubble(teams);
  return {
    ok: true,
    phase: 'chop',
    league: args.league,
    week,
    currentWeek: args.currentWeek,
    nextWeek: null,
    lastWeek: args.lastWeek,
    state: 'final',
    alive: inThen.length,
    teamsTotal: raw.rosters.length,
    bestBall: args.bestBall,
    sims: 0,
    teams: tagged(teams, bubble, true).sort(byRisk),
    bubble,
    chopped: choppedBefore(raw, week),
  };
}

/** The caller's place in it, from their roster id. */
export function withMe(body: ChopResponse, raw: GuillotineRaw, rosterId: number | null | undefined): ChopResponse {
  if (rosterId === null || rosterId === undefined) return body;
  const r = raw.rosters.find(x => x.roster_id === rosterId);
  if (!r) return body;
  const choppedWeek = choppedWeekOf(r);
  return { ...body, me: { rosterId, alive: choppedWeek === null || choppedWeek >= body.week, choppedWeek } };
}
