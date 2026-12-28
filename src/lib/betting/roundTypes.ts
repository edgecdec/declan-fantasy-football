/**
 * A playoff round over more than one week, as /matchup returns it (matchupData.ts) and the card and
 * the bot print it. Types only, so the bot can share them without pulling in the server code.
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
