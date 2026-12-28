/**
 * A playoff round over more than one week, as /matchup returns it (matchupData.ts) and the card and
 * the bot print it. Types and one pure rule, so the bot can share them without the server code.
 */

export type RoundStatus = 'not_started' | 'live' | 'between' | 'final';

export type RoundWeekView = {
  week: number;
  state: 'final' | 'live' | 'upcoming';
  banked: number;
  /** The week's expected final. */
  projected: number;
  playersRemaining: number;
  /** Sleeper's settled score, the lineup model, or the season model's fallback. */
  source: 'sleeper' | 'lineup' | 'season';
};

/** One side of the round. */
export type RoundSideView = {
  banked: number;
  /** Expected round total. */
  projected: number;
  sd: number;
  playersRemaining: number;
  weeks: RoundWeekView[];
};

export type RoundView = {
  /** "Final", "3rd-place game", "Semifinal", … — the This Week page's own wording. */
  label: string;
  weeks: number[];
  /** Which of the round's weeks is the one shown, 1-based. */
  leg: number;
  legs: number;
  /** Sleeper's current week. */
  currentWeek: number;
  status: RoundStatus;
  me: RoundSideView;
  opponent: RoundSideView;
};

/**
 * Who won a finished round: on points, level meaning within Sleeper's hundredth (a float compare
 * would let the 14th digit of a two-week sum decide it), and a level round by the bracket's
 * tiebreak, which the round's settled chance (`p`, 1 or 0) already carries. Null for a true tie.
 */
export function roundWinner(r: Pick<RoundView, 'me' | 'opponent'>, p: number): 'me' | 'opponent' | null {
  const d = r.me.banked - r.opponent.banked;
  if (d >= 0.005) return 'me';
  if (d <= -0.005) return 'opponent';
  return p > 0.5 ? 'me' : p < 0.5 ? 'opponent' : null;
}
