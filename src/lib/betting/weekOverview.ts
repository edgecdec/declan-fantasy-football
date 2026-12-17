import { rateWinProbability, type WinRatingKey } from '@/services/week/winRating';
import {
  WEEK_SECTIONS, WEEK_SECTION_TITLE, headlineSections, roundView, sideRecordText, sideRecords,
  type LegScore, type RoundView, type SideRecord, type WeekSection,
} from '@/services/week/weekSections';

/**
 * /week — one manager's week across every league, as the bot shows it: the shape the site sends,
 * and the totals worked out from it.
 *
 * Imports only winRating and weekSections (both import-free), because the bot loads this at runtime.
 */

export type WeekStatus = 'not_started' | 'live' | 'between' | 'final';

export type WeekSide = {
  name: string;
  /** Points so far. */
  banked: number;
  /** Expected final, banked plus what is still to come. */
  projected: number;
  /** Starters who can still score. */
  playersRemaining: number;
};

export type WeekMatchup = {
  leagueId: string;
  leagueName: string;
  me: WeekSide;
  opponent: WeekSide;
  /** Chance I win, from the model the This Week page and the markets use. */
  winProbability: number;
  status: WeekStatus;
  /** Which section the game sits in, final first. Absent means the regular season. */
  section?: WeekSection;
  /** What the section title does not already say: "leg 2/2 · up 23.3", "5th-place game". */
  note?: string | null;
  /** My lead from a two-week round's earlier week; the scores above are this week's only. */
  carried?: number;
  /** A two-week round's earlier weeks, both sides' points. `me`/`opponent` stay this week's. */
  legs?: LegScore[];
};

/** A league that chops its lowest scorer: no opponent, only a chance of going out. */
export type WeekElimination = {
  leagueId: string;
  leagueName: string;
  /** Chance I post the lowest score this week. Zero once out. */
  probability: number;
  activeRosters: number;
  eliminated: boolean;
  banked: number;
  projected: number;
  playersRemaining: number;
  status: WeekStatus;
};

/** A player worth rooting for (or against), netted across every league's lineups. */
export type WeekRootingRow = {
  name: string;
  position: string | null;
  team: string | null;
  gameState: 'pre' | 'in' | 'post' | 'unknown';
  /** Expected wins riding on him across head-to-head leagues; positive means root for him. */
  netSwing: number;
  /** Leagues starting him for me minus against me. */
  netLeagues: number;
  forLeagues: number;
  againstLeagues: number;
  /** Projected points still to come, for me and against me. */
  forPoints: number;
  againstPoints: number;
};

export type WeekTotals = {
  matchups: number;
  /** Summed win probabilities: the projected record is expectedWins – (matchups − expectedWins). */
  expectedWins: number;
  /** Ahead on points right now, in matchups that have started. */
  winningNow: number;
  started: number;
  /** Decided matchups. */
  won: number;
  lost: number;
  live: number;
  pointsFor: number;
  pointsAgainst: number;
  projectedFor: number;
  projectedAgainst: number;
  playersLeft: number;
  opponentPlayersLeft: number;
  /** Summed chances of being chopped: a count of leagues, so 1.0 is one elimination on average. */
  expectedEliminations: number;
  /** Matchups in each band of the page's win rating, most favourable first. */
  ratings: Record<WinRatingKey, number>;
  /**
   * True when the record, winning-now and ratings count playoff games only. The points and
   * players-left figures always count every game: they are this week's lineups, not results.
   */
  playoffOnly?: boolean;
  /** The sections the headline leaves out, each as its own record: "consolation 2.1–1.9". */
  setAside?: SideRecord[];
};

export type WeekOverview = {
  user: { userId: string; displayName: string };
  season: string;
  week: number;
  /** Closest first, as on the page. */
  matchups: WeekMatchup[];
  eliminations: WeekElimination[];
  /** Biggest stake first: the players to cheer, and the ones to hope have a quiet day. */
  rootFor: WeekRootingRow[];
  rootAgainst: WeekRootingRow[];
  totals: WeekTotals;
  skipped: { leagueId: string; name: string; reason: string }[];
  /** Leagues with no game this week: "on bye; next game week 16", "out — lost the quarterfinal". */
  idle?: { leagueId: string; name: string; kind: 'bye' | 'out'; label: string }[];
};

/** My lead in the game, over the whole round when it runs two weeks. */
export function matchupLead(m: Pick<WeekMatchup, 'me' | 'opponent' | 'carried'>): number {
  return (m.carried ?? 0) + m.me.banked - m.opponent.banked;
}

/** The scoreboard for the whole round: aggregate points and projection, and the legs one by one. */
export function matchupRound(m: Pick<WeekMatchup, 'me' | 'opponent' | 'legs'>, week: number): RoundView {
  return roundView(m.legs, week, {
    me: m.me.banked, them: m.opponent.banked, projectedMe: m.me.projected, projectedThem: m.opponent.projected,
  });
}

export type WeekGroup = {
  section: WeekSection;
  title: string;
  matchups: WeekMatchup[];
  eliminations: WeekElimination[];
};

/**
 * The leagues in sections, as the This Week page lists them: final, semis, quarters, regular
 * season (elimination leagues included), then consolation games. Order within a section is kept.
 */
export function weekGroups(data: Pick<WeekOverview, 'matchups' | 'eliminations'>): WeekGroup[] {
  return WEEK_SECTIONS
    .map(section => ({
      section,
      title: WEEK_SECTION_TITLE[section],
      matchups: data.matchups.filter(m => (m.section ?? 'regular') === section),
      eliminations: section === 'regular' ? data.eliminations : [],
    }))
    .filter(g => g.matchups.length + g.eliminations.length > 0);
}

/** Section titles are worth their space only when the week is not one plain regular-season list. */
export function groupsHeaded(groups: WeekGroup[], idle: WeekOverview['idle'] = []): boolean {
  return (idle?.length ?? 0) > 0 || groups.length > 1 || groups.some(g => g.section !== 'regular');
}

/** No-game leagues in reading order: byes first (they still matter), then the ones that are out. */
export function idleInOrder(idle: WeekOverview['idle'] = []): NonNullable<WeekOverview['idle']> {
  return [...(idle ?? [])].sort((a, b) =>
    (a.kind === b.kind ? 0 : a.kind === 'bye' ? -1 : 1) || a.name.localeCompare(b.name));
}

const RATING_KEYS: WinRatingKey[] = ['solid_you', 'likely_you', 'lean_you', 'tossup', 'lean_them', 'likely_them', 'solid_them'];

export function weekTotals(matchups: WeekMatchup[], eliminations: WeekElimination[]): WeekTotals {
  const sum = (f: (m: WeekMatchup) => number) => matchups.reduce((s, m) => s + f(m), 0);
  // The record, winning-now and the ratings count the headline games: the playoffs, in a playoff week.
  const sectionOf = (m: WeekMatchup) => m.section ?? 'regular';
  const headline = headlineSections(matchups.map(sectionOf));
  const counted = matchups.filter(m => headline.has(sectionOf(m)));
  const started = counted.filter(m => m.status !== 'not_started');
  const decided = counted.filter(m => m.status === 'final');
  const ratings = Object.fromEntries(RATING_KEYS.map(k => [k, 0])) as Record<WinRatingKey, number>;
  for (const m of counted) ratings[rateWinProbability(m.winProbability).key]++;
  return {
    matchups: counted.length,
    expectedWins: counted.reduce((s, m) => s + m.winProbability, 0),
    // On the round's aggregate: in a two-week round's second week that is what decides it.
    winningNow: started.filter(m => matchupLead(m) > 0).length,
    started: started.length,
    won: decided.filter(m => matchupLead(m) > 0).length,
    lost: decided.filter(m => matchupLead(m) < 0).length,
    live: matchups.filter(m => m.status === 'live').length + eliminations.filter(e => e.status === 'live').length,
    pointsFor: sum(m => m.me.banked),
    pointsAgainst: sum(m => m.opponent.banked),
    projectedFor: sum(m => m.me.projected),
    projectedAgainst: sum(m => m.opponent.projected),
    playersLeft: sum(m => m.me.playersRemaining),
    opponentPlayersLeft: sum(m => m.opponent.playersRemaining),
    expectedEliminations: eliminations.reduce((s, e) => s + e.probability, 0),
    ratings,
    playoffOnly: [...headline].some(s => s !== 'regular' && s !== 'consolation'),
    setAside: sideRecords(matchups.map(m => ({ section: sectionOf(m), winProbability: m.winProbability })), headline),
  };
}

/** Under the rating strip: "playoff games only · consolation 2.1–1.9", or nothing when all count. */
export function headlineScope(t: Pick<WeekTotals, 'playoffOnly' | 'setAside'>): string | null {
  const aside = (t.setAside ?? []).map(sideRecordText);
  if (aside.length === 0) return null;
  return [t.playoffOnly ? 'playoff games only' : null, aside.join(' · ')].filter(Boolean).join(' · ');
}

/** "8.6–5.4": the projected record, as the page prints it. */
export function projectedRecord(t: Pick<WeekTotals, 'expectedWins' | 'matchups'>): string {
  return `${t.expectedWins.toFixed(1)}–${(t.matchups - t.expectedWins).toFixed(1)}`;
}

/** A `week` query parameter, when it is a real week; null means the current one. */
export function parseWeek(raw: string | null): number | null {
  const n = Number(raw);
  return raw !== null && raw !== '' && Number.isInteger(n) && n >= 1 && n <= 18 ? n : null;
}

/** A chance in whole percent that never claims certainty: "<1%" and ">99%" at the ends. */
export function chanceTextPlain(p: number): string {
  if (p < 0.005) return '<1%';
  if (p > 0.995) return '>99%';
  return `${Math.round(p * 100)}%`;
}
