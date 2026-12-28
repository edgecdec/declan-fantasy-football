/**
 * Where each league's game this week sits, in the order it matters.
 *
 * The This Week page and the bot's /week both group leagues into these sections, so a semifinal is
 * never listed below a toilet-bowl game. Import-free, because the bot loads it at runtime.
 */

export type WeekSection = 'final' | 'semi' | 'quarter' | 'regular' | 'consolation';

/** Most important first. Leagues with no game this week (a bye, or out) come after all of them. */
export const WEEK_SECTIONS: WeekSection[] = ['final', 'semi', 'quarter', 'regular', 'consolation'];

export const WEEK_SECTION_TITLE: Record<WeekSection, string> = {
  final: 'Championship',
  semi: 'Semifinals',
  quarter: 'Quarterfinals',
  regular: 'Regular season',
  consolation: 'Consolation & placement',
};

/**
 * One league's week.
 *
 * - `game`: a matchup is being played. `leg` of `legs` says which week of a two-week round it is.
 * - `bye`: in the playoffs with no game this week. `nextWeek` is when the next one is.
 * - `out`: no game this week, and no route back: knocked out, or missed the playoffs.
 */
export type WeekStage =
  | { kind: 'game'; section: WeekSection; label: string; leg: number; legs: number }
  | { kind: 'bye'; nextWeek: number | null; label: string }
  | { kind: 'out'; label: string };

export const REGULAR_STAGE: WeekStage = { kind: 'game', section: 'regular', label: 'Regular season', leg: 1, legs: 1 };

/**
 * Whether a matchup's chance is settled, so it may be shown as a flat 0% or 100%. A week that is
 * over settles a one-week game, but not the first week of a two-week round: the chance shown there
 * is the round's, and the round is still being played. A "playoff-week game" in neither bracket is
 * decided week by week, like a regular-season one.
 */
export function chanceDecided(status: string, stage: WeekStage | null | undefined): boolean {
  if (status !== 'final') return false;
  const roundGoesOn = stage?.kind === 'game' && stage.legs > 1 && stage.leg < stage.legs
    && stage.label !== 'Playoff-week game';
  return !roundGoesOn;
}

export function sectionRank(section: WeekSection): number {
  return WEEK_SECTIONS.indexOf(section);
}

/** Section of a stage. A bye or an out has none: it is not a game this week. */
export function stageSection(stage: WeekStage | undefined): WeekSection | null {
  if (!stage) return 'regular';
  return stage.kind === 'game' ? stage.section : null;
}

/**
 * The stage as one line: "Semifinal", "Final, leg 1 of 2, odds over both weeks",
 * "Semifinal, leg 2 of 2, leading by 23.3".
 *
 * `aggregateLead` is my lead over the whole round so far: earlier legs plus this week's points. It
 * is only said in a later leg; in the first the score beside it is the whole story. `roundPriced`
 * says the win chance is the whole round's (next week's lineups priced in, as /playoffs does). When
 * next week has no projections yet the chance is this week's alone, and the line says so.
 */
export function stageText(stage: WeekStage, aggregateLead: number | null = null, roundPriced = false): string {
  if (stage.kind !== 'game') return stage.label;
  if (stage.legs <= 1) return stage.label;
  const base = `${stage.label}, leg ${stage.leg} of ${stage.legs}`;
  if (stage.leg <= 1) return `${base}, ${roundPriced ? 'odds over both weeks' : 'round odds after week 1'}`;
  if (aggregateLead === null) return base;
  return `${base}, ${leadText(aggregateLead)}`;
}

/** "leading by 23.3" / "trailing by 4.0" / "level". */
export function leadText(lead: number): string {
  if (Math.abs(lead) < 0.05) return 'level';
  return `${lead > 0 ? 'leading' : 'trailing'} by ${Math.abs(lead).toFixed(1)}`;
}

/**
 * The stage in a few characters, for a row that already sits under its section's title: what the
 * title does not say. Null when it says nothing more ("Semifinal" under Semifinals).
 */
export function stageNote(stage: WeekStage | undefined, aggregateLead: number | null = null, roundPriced = false): string | null {
  if (!stage) return null;
  if (stage.kind !== 'game') return stage.label;
  const legs = stage.legs <= 1
    ? null
    : stage.leg <= 1
      ? `leg 1/${stage.legs} · ${roundPriced ? 'odds over both wks' : 'round odds after wk 1'}`
      : `leg ${stage.leg}/${stage.legs}${aggregateLead !== null ? ` · ${shortLead(aggregateLead)}` : ''}`;
  const named = stage.section === 'consolation' || (stage.section === 'regular' && stage.label !== REGULAR_STAGE.label);
  if (named) return legs ? `${stage.label} · ${legs}` : stage.label;
  return legs;
}

function shortLead(lead: number): string {
  if (Math.abs(lead) < 0.05) return 'level';
  return `${lead > 0 ? 'up' : 'down'} ${Math.abs(lead).toFixed(1)}`;
}

/** One earlier week of a multi-week round: what each side scored in it. */
export type LegScore = { week: number; me: number; them: number };

/** A matchup as the ROUND stands: totals over every leg so far, and the legs one by one. */
export type RoundView = {
  me: number;
  them: number;
  /** Banked over earlier legs plus this week's projected final. */
  projectedMe: number;
  projectedThem: number;
  /** "wk14 185.4–162.1 · wk15 0.0–0.0"; null in a one-week round or a first leg. */
  split: string | null;
};

/**
 * The scoreboard for a round that may span weeks.
 *
 * A two-week round is decided on the sum, so in its second week the score worth showing is the
 * aggregate — the first week's points plus this week's as they come in — and the projection is
 * the aggregate final. With no earlier legs this is just this week's numbers.
 */
export function roundView(
  earlier: LegScore[] | undefined,
  week: number,
  now: { me: number; them: number; projectedMe: number; projectedThem: number },
): RoundView {
  const legs = earlier ?? [];
  if (legs.length === 0) return { ...now, split: null };
  const me = legs.reduce((s, l) => s + l.me, 0);
  const them = legs.reduce((s, l) => s + l.them, 0);
  return {
    me: me + now.me,
    them: them + now.them,
    projectedMe: me + now.projectedMe,
    projectedThem: them + now.projectedThem,
    split: [...legs, { week, me: now.me, them: now.them }]
      .map(l => `wk${l.week} ${l.me.toFixed(1)}–${l.them.toFixed(1)}`)
      .join(' · '),
  };
}

/** Points ahead from earlier legs: what a two-week round's second week starts from. */
export function carriedLead(earlier: LegScore[] | undefined): number {
  return (earlier ?? []).reduce((s, l) => s + l.me - l.them, 0);
}

/** The rounds that decide a title. */
export const PLAYOFF_SECTIONS: readonly WeekSection[] = ['final', 'semi', 'quarter'];

/**
 * Which sections the headline figures — projected record, winning now, the rating strip — count.
 *
 * In a playoff week, the playoff games alone. Two toilet-bowl wins beside a lost semifinal is not
 * a 2–1 week, and a placement game rated "solid" is not one of the games anyone is sweating, so
 * the games that cannot win a title are counted on a line of their own instead. With no playoff
 * game on, the regular season is the headline (consolation set aside, as above), and consolation
 * games count only when they are all there is.
 */
export function headlineSections(present: Iterable<WeekSection>): Set<WeekSection> {
  const all = new Set(present);
  const playoff = PLAYOFF_SECTIONS.filter(s => all.has(s));
  if (playoff.length) return new Set(playoff);
  if (all.has('regular')) return new Set<WeekSection>(['regular']);
  return all;
}

/** A section's games left out of the headline: "consolation 2.1–1.9". */
export type SideRecord = { section: WeekSection; label: string; games: number; expectedWins: number };

const SIDE_LABEL: Record<WeekSection, string> = {
  final: 'final', semi: 'semifinals', quarter: 'quarterfinals', regular: 'regular season', consolation: 'consolation',
};

/** The record of each section the headline leaves out, in page order. */
export function sideRecords(
  games: { section: WeekSection; winProbability: number }[],
  headline: Set<WeekSection>,
): SideRecord[] {
  return WEEK_SECTIONS
    .filter(s => !headline.has(s))
    .map(section => {
      const inSection = games.filter(g => g.section === section);
      return {
        section,
        label: SIDE_LABEL[section],
        games: inSection.length,
        expectedWins: inSection.reduce((sum, g) => sum + g.winProbability, 0),
      };
    })
    .filter(r => r.games > 0);
}

export function sideRecordText(r: SideRecord): string {
  return `${r.label} ${r.expectedWins.toFixed(1)}–${(r.games - r.expectedWins).toFixed(1)}`;
}

/**
 * A guillotine league I have been chopped from. On /week it gets a chop watch in a section of its
 * own rather than a line under "no game this week": nothing of mine is left to price, but the chop
 * line is still worth following.
 */
export function isSpectating(l: { format: string; kind: 'bye' | 'out' }): boolean {
  return l.format === 'chopped' && l.kind === 'out';
}
