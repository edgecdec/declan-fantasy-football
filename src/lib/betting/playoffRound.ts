import { TEAM_WEEK_SD } from '@/lib/betting/seasonSim';
import { winProbability } from '@/services/betting/liveOdds';
import { buildMatchupMarkets, type MarketSide, type MarketsResult } from '@/services/betting/matchupMarkets';
import { freshMemo } from '@/services/betting/scoreboard';
import type { NflGamesResponse } from '@/app/api/betting/nfl-games/route';
import type { CurrentRound } from '@/lib/betting/playoffsData';
import type { RoundSideView, RoundStatus, RoundView } from '@/lib/betting/roundTypes';

/**
 * A playoff round as one matchup, however many weeks it spans.
 *
 * Sleeper decides a two-week round (`playoff_round_type` 1 for the final, 2 for every round) on
 * the SUM of both weeks, so the question a manager has in week one of a final is not "who wins
 * this week" but "who wins the title". This is the single model for that, used by /playoffs (the
 * bracket simulation's current round) and by /matchup, so the two cannot print different numbers
 * for the same final:
 *
 *  - a week already played is its points, settled;
 *  - the week being played is the live matchup model (buildMatchupMarkets: points banked plus what
 *    the lineup still to play is expected to add);
 *  - a later week of the round is the same matchup model on that week's lineups and projections,
 *    which Sleeper carries forward from the current lineup — the number the round will be priced on
 *    once that week starts, so it moves smoothly instead of jumping at the week boundary;
 *  - only if a later week cannot be priced (no matchup rows or projections yet) does it fall back to
 *    the season model's per-week mean and spread, as later bracket rounds use.
 *
 * Weeks are independent, so means and variances add, and the round's win probability is the
 * matchup model's own `winProbability` on the sums. In a one-week round that is exactly the
 * matchup's probability, so one-week leagues are unchanged.
 */

export type RoundWeekState = 'final' | 'live' | 'upcoming';

export type RoundWeek = {
  week: number;
  state: RoundWeekState;
  /** Points already scored in the week. */
  banked: number;
  /** The week's expected final. */
  mean: number;
  variance: number;
  /** Starters still to play in the week. */
  playersRemaining: number;
  /** Sleeper's settled score, the lineup model, or the season model's fallback. */
  source: 'sleeper' | 'lineup' | 'season';
};

export type RoundSide = {
  rosterId: number;
  weeks: RoundWeek[];
  banked: number;
  /** Expected final over the whole round. */
  mean: number;
  variance: number;
  playersRemaining: number;
};

export function sumWeeks(rosterId: number, weeks: RoundWeek[]): RoundSide {
  return {
    rosterId,
    weeks,
    banked: weeks.reduce((s, w) => s + w.banked, 0),
    mean: weeks.reduce((s, w) => s + w.mean, 0),
    variance: weeks.reduce((s, w) => s + w.variance, 0),
    playersRemaining: weeks.reduce((s, w) => s + w.playersRemaining, 0),
  };
}

/** Scores closer than this are level: Sleeper scores to the hundredth. */
export const TIE_POINTS = 0.005;

/**
 * P(a wins the round): the matchup model's own normal approximation, on the round's sums.
 *
 * `aWinsTie` is the bracket's rule for a round settled level to the hundredth (the better seed goes
 * through). Without it a settled tie reads 50%, as a regular-season matchup does.
 */
export function roundProbability(a: RoundSide, b: RoundSide, aWinsTie?: boolean): number {
  // Level to the hundredth, Sleeper's precision — not float-equal: two weeks summed in a different
  // order differ in the 14th digit, and that would otherwise decide the title.
  if (a.variance + b.variance <= 0 && Math.abs(a.mean - b.mean) < TIE_POINTS) {
    return aWinsTie === undefined ? 0.5 : aWinsTie ? 1 : 0;
  }
  return winProbability(
    { mean: a.mean, variance: a.variance, banked: a.banked, remaining: a.mean - a.banked },
    { mean: b.mean, variance: b.variance, banked: b.banked, remaining: b.mean - b.banked },
  );
}

/**
 * A later week's lineup with no starter projected above zero: Sleeper has not projected that week
 * yet. Decided from the lineup alone, so every surface that prices a round (/playoffs, /matchup,
 * the This Week page) agrees on when the lineup model is usable.
 */
export function hasProjections(side: Pick<MarketSide, 'lineup'>): boolean {
  return side.lineup.some(l => l.projectedPoints > 0);
}

export type RoundInput = {
  /** The round's weeks, e.g. [16, 17]. */
  weeks: number[];
  /** Sleeper's current week. Earlier weeks of the round are settled, later ones are to come. */
  currentWeek: number;
  /** Settled points by `${week}:${rosterId}`, for weeks before the current one. */
  settled: Map<string, number>;
  /** The matchup model for the current week and each later week of the round, where it priced. */
  markets: Map<number, MarketsResult | null>;
  /** Pairings to build, each the same two rosters in every week of the round. */
  pairs: [number, number][];
  /** The season model's per-week mean, for a week the lineup model could not price. */
  seasonMean: (rosterId: number) => number | null;
};

/** Every paired roster's round, week by week. */
export function buildRoundSides(input: RoundInput): Map<number, RoundSide> {
  const sides = new Map<number, RoundSide>();
  const marketSide = (wk: number, id: number) => {
    for (const m of input.markets.get(wk)?.markets ?? []) {
      if (m.a.rosterId === id) return { side: m.a, minutes: m.remainingMinutes };
      if (m.b.rosterId === id) return { side: m.b, minutes: m.remainingMinutes };
    }
    return null;
  };
  for (const id of input.pairs.flat()) {
    const weeks = input.weeks.map((wk): RoundWeek => {
      if (wk < input.currentWeek) {
        const pts = input.settled.get(`${wk}:${id}`) ?? 0;
        return { week: wk, state: 'final', banked: pts, mean: pts, variance: 0, playersRemaining: 0, source: 'sleeper' };
      }
      const found = marketSide(wk, id);
      const season = input.seasonMean(id);
      const d = found?.side.distribution;
      const unpriced = !d || (wk > input.currentWeek && !hasProjections(found!.side));
      if (unpriced) {
        const mean = season ?? d?.mean ?? 0;
        return { week: wk, state: 'upcoming', banked: 0, mean, variance: TEAM_WEEK_SD * TEAM_WEEK_SD, playersRemaining: found?.side.playersRemaining ?? 0, source: 'season' };
      }
      const remaining = found!.side.playersRemaining;
      const state: RoundWeekState = remaining === 0 || found!.minutes === 0
        ? 'final'
        // 'unknown' (an empty slot, a free agent) says nothing about whether the week has begun.
        : d.banked > 0 || found!.side.starters.some(s => s.gameState === 'in' || s.gameState === 'post') ? 'live' : 'upcoming';
      return { week: wk, state, banked: d.banked, mean: d.mean, variance: d.variance, playersRemaining: remaining, source: 'lineup' };
    });
    sides.set(id, sumWeeks(id, weeks));
  }
  return sides;
}

/**
 * One pairing's round chance from the lineup model alone, or null where that is not possible: the
 * two are not paired in every week to come, or a week to come has no projections yet (which
 * /playoffs fills from the season model, a model only it holds).
 *
 * The This Week page and the bot's /week use this. Given the same weeks, points and markets it is
 * exactly what /playoffs and /matchup compute, since it is the same buildRoundSides and
 * roundProbability — so all four print one number.
 */
export function pairRoundProbability(input: {
  weeks: number[];
  currentWeek: number;
  settled: Map<string, number>;
  markets: Map<number, MarketsResult | null>;
  a: number;
  b: number;
  aWinsTie?: boolean;
}): number | null {
  const { a, b } = input;
  const paired = (wk: number) => (input.markets.get(wk)?.markets ?? [])
    .some(m => (m.a.rosterId === a && m.b.rosterId === b) || (m.a.rosterId === b && m.b.rosterId === a));
  if (!input.weeks.filter(w => w >= input.currentWeek).every(paired)) return null;
  const sides = buildRoundSides({ ...input, pairs: [[a, b]], seasonMean: () => null });
  const x = sides.get(a);
  const y = sides.get(b);
  if (!x || !y || [...x.weeks, ...y.weeks].some(w => w.source === 'season')) return null;
  return roundProbability(x, y, input.aWinsTie);
}

/**
 * Pairings that hold for the whole round: the same two rosters share a `matchup_id` in every week.
 *
 * That is what makes a round one matchup. A consolation game Sleeper schedules for one week only,
 * or a regular-season rematch, is left out and stays a one-week game.
 */
export function roundPairs(byWeek: [number, number][][]): [number, number][] {
  if (byWeek.length === 0) return [];
  const key = ([a, b]: [number, number]) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  const later = byWeek.slice(1).map(ps => new Set(ps.map(key)));
  return byWeek[0].filter(p => later.every(s => s.has(key(p))));
}

/** Pairings from a week's Sleeper matchup rows: rosters sharing a matchup_id. */
export function pairsFromRows(rows: { roster_id: number; matchup_id: number | null }[]): [number, number][] {
  const by = new Map<number, number[]>();
  for (const r of rows) if (r.matchup_id != null) by.set(r.matchup_id, [...(by.get(r.matchup_id) ?? []), r.roster_id]);
  return [...by.values()].filter(v => v.length === 2).map(v => [v[0], v[1]] as [number, number]);
}

/**
 * The matchup model for a league week, reused for 30 seconds.
 *
 * /matchup and /playoffs both read it — and the bot asks each for its JSON and then its picture —
 * so within the window every one of them works from the SAME lineups and points. The key is the
 * league and the week; everything else the markets depend on (Sleeper's points, ESPN's game state)
 * changes with time, which the window bounds, the same 30 seconds the scoreboard itself is reused.
 */
const WEEK_MARKETS_MS = 30_000;
const weekMarketsMemo = freshMemo<MarketsResult | null>(WEEK_MARKETS_MS, 24);

export function weekMarkets(leagueId: string, week: number, games: NflGamesResponse): Promise<MarketsResult | null> {
  return weekMarketsMemo.get(`${leagueId}:${week}`, () => buildMatchupMarkets(leagueId, week, games));
}

/** For tests. */
export function clearWeekMarkets(): void {
  weekMarketsMemo.clear();
}

/* ------------------------------------------------------------------------------------------------
 * One roster's round, as /matchup prints it.
 * ---------------------------------------------------------------------------------------------- */

function roundSideView(s: RoundSide): RoundSideView {
  return {
    banked: s.banked,
    projected: s.mean,
    sd: Math.sqrt(s.variance),
    playersRemaining: s.playersRemaining,
    weeks: s.weeks.map(w => ({
      week: w.week, state: w.state, banked: w.banked, projected: w.mean, playersRemaining: w.playersRemaining, source: w.source,
    })),
  };
}

/**
 * The round's state, over all of its weeks: final only once every week is; live while a game in the
 * week being played has one of these starters on the field; not started before anyone has scored.
 */
export function roundStatus(me: RoundSide, them: RoundSide, current: MarketsResult | null | undefined): RoundStatus {
  const weeks = [...me.weeks, ...them.weeks];
  if (weeks.every(w => w.state === 'final')) return 'final';
  const ids = new Set([me.rosterId, them.rosterId]);
  const playing = (current?.markets ?? [])
    .flatMap(m => [m.a, m.b])
    .some(sd => ids.has(sd.rosterId) && sd.starters.some(st => st.gameState === 'in'));
  if (playing) return 'live';
  return me.banked > 0 || them.banked > 0 ? 'between' : 'not_started';
}

/** Pick one roster's round out of the bracket's priced current round. */
export function roundFor(
  round: CurrentRound,
  rosterId: number,
  week: number,
  label: string,
): { opponentId: number; p: number; view: RoundView } | null {
  if (round.weeks.length < 2 || !round.weeks.includes(week)) return null;
  const pair = round.pairs.find(([a, b]) => a === rosterId || b === rosterId);
  if (!pair) return null;
  const opponentId = pair[0] === rosterId ? pair[1] : pair[0];
  const me = round.sides.get(rosterId);
  const them = round.sides.get(opponentId);
  const p = round.odds(rosterId, opponentId);
  if (!me || !them || p === null) return null;
  return {
    opponentId,
    p,
    view: {
      label,
      weeks: round.weeks,
      leg: round.weeks.indexOf(week) + 1,
      legs: round.weeks.length,
      currentWeek: round.currentWeek,
      status: roundStatus(me, them, round.markets.get(round.currentWeek)),
      me: roundSideView(me),
      opponent: roundSideView(them),
    },
  };
}
