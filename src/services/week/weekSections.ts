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

export function sectionRank(section: WeekSection): number {
  return WEEK_SECTIONS.indexOf(section);
}

/** Section of a stage. A bye or an out has none: it is not a game this week. */
export function stageSection(stage: WeekStage | undefined): WeekSection | null {
  if (!stage) return 'regular';
  return stage.kind === 'game' ? stage.section : null;
}

/**
 * The stage as one line: "Semifinal", "Final, week 1 of 2", "Semifinal, week 2 of 2, leading by 23.3".
 *
 * `aggregateLead` is my lead over the whole round so far: earlier legs plus this week's points. It
 * is only said in a later leg, because in the first leg it is the score on the scoreboard beside it.
 */
export function stageText(stage: WeekStage, aggregateLead: number | null = null): string {
  if (stage.kind !== 'game') return stage.label;
  if (stage.legs <= 1) return stage.label;
  const base = `${stage.label}, week ${stage.leg} of ${stage.legs}`;
  if (stage.leg <= 1 || aggregateLead === null) return base;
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
export function stageNote(stage: WeekStage | undefined, aggregateLead: number | null = null): string | null {
  if (!stage) return null;
  if (stage.kind !== 'game') return stage.label;
  const legs = stage.legs > 1
    ? `wk ${stage.leg}/${stage.legs}${stage.leg > 1 && aggregateLead !== null ? ` · ${shortLead(aggregateLead)}` : ''}`
    : null;
  const named = stage.section === 'consolation' || (stage.section === 'regular' && stage.label !== REGULAR_STAGE.label);
  if (named) return legs ? `${stage.label} · ${legs}` : stage.label;
  return legs;
}

function shortLead(lead: number): string {
  if (Math.abs(lead) < 0.05) return 'level';
  return `${lead > 0 ? 'up' : 'down'} ${Math.abs(lead).toFixed(1)}`;
}
