import { roundWeeks, winnersPath, type BracketMatch } from '@/lib/betting/playoffBracket';
import { REGULAR_STAGE, type WeekSection, type WeekStage } from '@/services/week/weekSections';

/**
 * What a league's game is this week, read from Sleeper's winners and losers brackets.
 *
 * Measured on real brackets (probe scripts kept outside the repo):
 *  - Round r's weeks come from `playoff_week_start` and `playoff_round_type` (`roundWeeks`): a
 *    two-week round's score is the sum of both weeks, so its second week has a lead carried in.
 *  - The championship path is the final and everything feeding it by winner links (`winnersPath`).
 *    Winners-bracket games off that path are placement games: a `p` of 3 or 5, or (8-team) fed
 *    losers with no `p` at all.
 *  - A playoff bye is a named slot in a LATER round with no game in this one; Sleeper gives that
 *    roster a null `matchup_id`.
 *  - `playoff_type` 0 is a toilet bowl (the losers bracket's `w` is the LOWER scorer, losers move
 *    on), 1 is a consolation bracket (`w` is the higher scorer).
 */

export type StageSettings = {
  playoff_week_start?: number | null;
  playoff_round_type?: number | null;
  playoff_type?: number | null;
};

export type ClassifyInput = {
  settings: StageSettings | undefined;
  week: number;
  rosterId: number | null;
  winners: BracketMatch[] | null;
  losers: BracketMatch[] | null;
  /** Sleeper paired me with an opponent this week. */
  hasGame: boolean;
};

const ORDINAL = (n: number) => {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${s}`;
};

function roundSection(r: number, rounds: number): WeekSection {
  const fromEnd = rounds - r;
  if (fromEnd === 0) return 'final';
  if (fromEnd === 1) return 'semi';
  return 'quarter';
}

function roundLabel(r: number, rounds: number): string {
  const fromEnd = rounds - r;
  if (fromEnd === 0) return 'Final';
  if (fromEnd === 1) return 'Semifinal';
  if (fromEnd === 2) return 'Quarterfinal';
  return `Round ${r}`;
}

export function classifyWeek(input: ClassifyInput): WeekStage {
  const { settings, week, rosterId, winners, losers, hasGame } = input;
  const start = settings?.playoff_week_start ?? 0;
  if (!start || week < start) return REGULAR_STAGE;

  const path = winners?.length ? winnersPath(winners) : [];
  if (path.length === 0 || rosterId === null) {
    // A playoff week with no readable bracket: say so rather than guess a round.
    return hasGame
      ? { kind: 'game', section: 'regular', label: 'Playoffs (bracket unavailable)', leg: 1, legs: 1 }
      : { kind: 'out', label: 'no game this week' };
  }

  const rounds = Math.max(...path.map(m => m.r));
  const weeks = roundWeeks(start, settings?.playoff_round_type ?? 0, rounds);
  const ri = weeks.findIndex(ws => ws.includes(week));
  if (ri < 0) return { kind: 'out', label: 'season over' };
  const r = ri + 1;
  const leg = weeks[ri].indexOf(week) + 1;
  const legs = weeks[ri].length;
  const game = (section: WeekSection, label: string): WeekStage => ({ kind: 'game', section, label, leg, legs });

  const named = (m: BracketMatch) => m.t1 === rosterId || m.t2 === rosterId;
  const onPath = new Set(path.map(m => m.m));

  const mine = (winners ?? []).find(m => m.r === r && named(m));
  if (mine && onPath.has(mine.m)) return game(roundSection(r, rounds), roundLabel(r, rounds));
  if (mine) return game('consolation', mine.p ? `${ORDINAL(mine.p)}-place game` : 'Placement game');

  // Won last round, but Sleeper has not written this round's names yet.
  if (hasGame && r > 1 && path.some(m => m.r === r - 1 && m.w === rosterId)) {
    return game(roundSection(r, rounds), roundLabel(r, rounds));
  }

  const consolation = (losers ?? []).find(m => m.r === r && named(m));
  if (consolation) {
    const base = settings?.playoff_type === 0 ? 'Toilet bowl' : 'Consolation bracket';
    return game('consolation', consolation.p === 1 ? `${base} final` : base);
  }

  const next = path.filter(m => m.r > r && named(m)).sort((a, b) => a.r - b.r)[0];
  if (next) {
    const nextWeek = weeks[next.r - 1]?.[0] ?? null;
    return { kind: 'bye', nextWeek, label: nextWeek ? `on bye; next game week ${nextWeek}` : 'on bye' };
  }

  // Paired, but in neither bracket: a playoff-week game that decides nothing.
  if (hasGame) return game('consolation', 'Playoff-week game');

  const knockedOut = path.find(m => named(m) && m.w !== null && m.w !== rosterId);
  if (knockedOut) {
    const fromEnd = rounds - knockedOut.r;
    const what = fromEnd === 0 ? 'the final' : fromEnd === 1 ? 'the semifinal' : fromEnd === 2 ? 'the quarterfinal' : `round ${knockedOut.r}`;
    return { kind: 'out', label: `out — lost ${what}` };
  }
  const inPlayoffs = (winners ?? []).some(named);
  return { kind: 'out', label: inPlayoffs ? 'out of the playoffs' : 'missed the playoffs' };
}

/**
 * The round's EARLIER weeks, whose points carry into this one: a two-week round is decided on the
 * sum. Empty in a one-week round, or in the first week of two.
 */
export function earlierLegWeeks(stage: WeekStage, week: number): number[] {
  if (stage.kind !== 'game' || stage.leg <= 1) return [];
  return Array.from({ length: stage.leg - 1 }, (_, i) => week - stage.leg + 1 + i);
}
