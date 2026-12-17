import { pctText } from '@/lib/betting/playoffOdds';
import type { ChopResponse, ChopTeam } from '@/lib/betting/chopTypes';

/**
 * The words around the chop odds, shared by the card, the bot's text table and the /week block so
 * all three say the same thing the same way.
 */

/** A score: to the tenth for a normal league, to the point once it reaches four digits. */
export function pointsText(p: number): string {
  return Math.abs(p) >= 1000 ? p.toFixed(0) : p.toFixed(1);
}

/** Whether a body is a past week's results rather than odds. */
export function isResult(body: Pick<ChopResponse, 'sims' | 'state'>): boolean {
  return body.sims === 0 && body.state === 'final';
}

/** The percentage columns after the scores: this week's chop, the week after's, then the title. */
export function chopColumns(body: ChopResponse): { key: 'pChop' | 'pChopNext' | 'win'; label: string }[] {
  if (isResult(body)) return [{ key: 'pChop', label: 'CHOPPED' }];
  const cols: { key: 'pChop' | 'pChopNext' | 'win'; label: string }[] = [{ key: 'pChop', label: `CHOP WK${body.week}` }];
  if (body.nextWeek !== null && body.teams.some(t => t.pChopNext !== null)) cols.push({ key: 'pChopNext', label: `WK${body.nextWeek}` });
  cols.push({ key: 'win', label: 'WIN' });
  return cols;
}

/** A percentage cell: a decided chop or a past week's result prints as a fact. */
export function chopCell(body: ChopResponse, t: ChopTeam, key: 'pChop' | 'pChopNext' | 'win'): string {
  const p = t[key];
  if (p === null) return '';
  if (isResult(body)) return p >= 1 ? 'OUT' : '';
  if (body.alive === 1 && key === 'win') return pctText(1, 'yes');
  return pctText(p);
}

export function stateLabel(body: Pick<ChopResponse, 'state' | 'sims'>): string {
  if (isResult(body)) return 'FINAL';
  return { pre: 'NOT STARTED', live: 'LIVE', final: 'ALL GAMES DONE', upcoming: 'UPCOMING' }[body.state];
}

/** One line on where the chop stands: the bubble's gap, or who went. */
export function chopHeadline(body: ChopResponse): string {
  if (isResult(body)) {
    const out = body.teams.find(t => t.tag === 'chopped');
    if (!out) return `week ${body.week} final`;
    const b = body.bubble;
    const gap = b && b.lowest.rosterId === out.rosterId ? `, ${pointsText(b.points)} pts behind ${b.next.name}` : '';
    return `${out.name} chopped with ${pointsText(out.projected)}${gap}`;
  }
  if (body.state === 'upcoming') return `chances for week ${body.week}, before anyone has played it`;
  const b = body.bubble;
  if (!b) return 'lowest score is chopped';
  const verb = body.state === 'final' ? 'finished' : 'projected';
  return `${b.lowest.name} ${verb} ${pointsText(b.points)} pts behind ${b.next.name}`;
}

/** The caller's line: their chance this week, or that they are watching from the outside. */
export function meLine(body: ChopResponse): string | null {
  const me = body.me;
  if (!me) return null;
  if (!me.alive) return me.choppedWeek ? `You were chopped in week ${me.choppedWeek} · spectating` : 'You are out · spectating';
  const i = body.teams.findIndex(t => t.rosterId === me.rosterId);
  if (i < 0) return null;
  const t = body.teams[i];
  if (isResult(body)) return t.tag === 'chopped' ? 'You were chopped this week' : `You survived with ${pointsText(t.projected)}`;
  const rank = body.teams.length >= 3 ? ` · ${ordinal(i + 1)} most likely of ${body.teams.length}` : '';
  return `You: ${pctText(t.pChop)}% to be chopped${rank}`;
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${s}`;
}

/** The note under the table: where each number comes from. */
export function chopFooter(body: ChopResponse): string {
  if (isResult(body)) return `week ${body.week} final scores · ${body.alive} played, lowest chopped`;
  const now = body.state === 'upcoming' ? 'simulated' : 'live scores plus what is still to play';
  return `this week: ${now} · later chops: ${body.sims.toLocaleString('en-US')} sims`;
}

/**
 * A league's chop line in two short lines, for a collapsed row: the two most likely chops with
 * their chances (or, for a past week, who went), then how many are left.
 */
export function chopSummary(body: ChopResponse): { line: string; sub: string } {
  if (isResult(body)) {
    const out = body.teams.find(t => t.tag === 'chopped');
    return {
      line: out ? `${out.name} chopped · ${pointsText(out.projected)}` : `week ${body.week} final`,
      sub: `${body.alive} played · lowest was out`,
    };
  }
  const [a, b] = body.teams;
  const part = (t: ChopTeam | undefined) => (t ? `${t.name} ${pctText(t.pChop)}%` : null);
  return {
    line: [part(a), part(b)].filter(Boolean).join(' · '),
    sub: `${body.alive} of ${body.teamsTotal} left · lowest is out`,
  };
}
