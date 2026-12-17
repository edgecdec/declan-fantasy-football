/**
 * The /chop response (see chopOdds.ts). Its own file with no imports, so the bot and the browser
 * can use the shape without pulling in the server's lineup and Sleeper code.
 */

export type ChopState =
  /** No starter has kicked off. */
  | 'pre'
  | 'live'
  /** Every starter's game is over: the chop is decided, whether or not Sleeper has posted it. */
  | 'final'
  /** A later week than the next chop: chances from the simulation, no scores yet. */
  | 'upcoming';

export type ChopTeam = {
  rosterId: number;
  name: string;
  /** P(chopped in this body's week). For a past week, 1 for the roster that was and 0 for the rest. */
  pChop: number;
  /** Points on the board this week. */
  banked: number;
  /** Expected final score this week: banked plus what is still to come. */
  projected: number;
  sd: number;
  /** Starters whose games have not finished, of all starters. */
  playersLeft: number;
  playersTotal: number;
  /** block: the lowest expected final. bubble: the next lowest. chopped: a past week's result. */
  tag: 'block' | 'bubble' | 'chopped' | null;
  /** P(chopped the week after this one), from now. Null when this is the final chop. */
  pChopNext: number | null;
  /** P(last one standing), from now. Null for a past week. */
  win: number | null;
};

export type ChopBubble = {
  lowest: { rosterId: number; name: string; projected: number };
  next: { rosterId: number; name: string; projected: number };
  /** next.projected − lowest.projected: how far the roster on the block is from safety. */
  points: number;
};

export type ChopResponse = {
  ok: true;
  phase: 'chop';
  league: { leagueId: string; name: string; season: string };
  /** The week these chances are for. */
  week: number;
  /** The week whose chop is next, whatever week was asked for. */
  currentWeek: number;
  /** The week after `week`, while there is a chop in it. */
  nextWeek: number | null;
  /** The week of the final chop. */
  lastWeek: number;
  state: ChopState;
  /** Rosters still in it at `week`. */
  alive: number;
  teamsTotal: number;
  bestBall: boolean;
  /** Simulations behind pChopNext and win; 0 for a past week. */
  sims: number;
  /** The rosters still in it at `week`, most likely chop first. */
  teams: ChopTeam[];
  bubble: ChopBubble | null;
  /** Every chop before `week`, latest first. */
  chopped: { week: number; rosterId: number; name: string; points: number | null }[];
  /** The caller's roster, when the request said whose it is. */
  me?: { rosterId: number; alive: boolean; choppedWeek: number | null } | null;
};
