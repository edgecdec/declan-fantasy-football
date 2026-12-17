import type { APIEmbed } from 'discord.js';
import type {
  CareerView, CrossLeagueRow, CrossMeta, CrossRivalryView, GameRef, HistoryMeta, HistoryView, LeagueView, MatrixView, Record3,
  RivalryView, RivalsView,
} from '@/lib/history/historyTypes';

/**
 * /history in Discord: a card for each view (rendered by the site), with a short text line beside
 * it so the message is searchable and readable without the picture, and a fuller text version for
 * when the picture fails. Pure, so it is testable without a gateway.
 */

const COLOR = 0x5865f2;
const SLEEPER_LEAGUE = 'https://sleeper.com/leagues';
/** The longest list a fallback embed prints before saying how many more. */
const MAX_LINES = 25;

const rec = (r: Record3) => (r.t ? `${r.w}-${r.l}-${r.t}` : `${r.w}-${r.l}`);
const n3 = (r: Record3) => r.w + r.l + r.t;
const pct = (r: Record3) => (n3(r) ? (r.w + r.t / 2) / n3(r) : 0);
const f1 = (n: number) => n.toFixed(1);
const f2 = (n: number) => n.toFixed(2);
const when = (g: { season: string; label: string; league?: string }) => `${g.season} ${g.label}${g.league ? ` (${clean(g.league)})` : ''}`;
const signed = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}`;
const ordinal = (n: number) => {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${s}`;
};

/** Names go inside bold, so the characters that would restyle the line are dropped. */
export function clean(name: string): string {
  return name.replace(/[`*_~|\\]/g, '').replace(/\s+/g, ' ').trim() || '(unnamed)';
}

function span(m: { first: string; last: string }): string {
  return m.first === m.last ? m.first : `${m.first}–${m.last}`;
}

/** What the head-to-head numbers leave out, as the card's footer says it. */
export function footerText(m: HistoryMeta): string {
  const seasons = `${m.seasons} season${m.seasons === 1 ? '' : 's'}, ${span(m)}`;
  if (m.guillotineSeasons.length === m.seasons) return `${seasons} · a guillotine: no head-to-head games`;
  const parts = [seasons, 'regular season + playoffs'];
  if (m.guillotineSeasons.length) parts.push('guillotine seasons have no head-to-head');
  if (m.excluded) parts.push(`${m.excluded} consolation/placement game${m.excluded === 1 ? '' : 's'} left out`);
  if (m.forfeits) parts.push(`${m.forfeits} forfeit${m.forfeits === 1 ? '' : 's'} (a side scored 0) left out`);
  if (m.medianSeasons.length) parts.push('median games not counted');
  return parts.join(' · ');
}

/** The cross-league footer: what the numbers leave out, across every league. */
export function crossFooterText(m: CrossMeta): string {
  const head = `${m.leagues} league${m.leagues === 1 ? '' : 's'}, ${m.seasons} season${m.seasons === 1 ? '' : 's'}, ${span(m)}`;
  if (m.guillotineSeasons === m.seasons) return `${head} · guillotine only: no head-to-head games`;
  const parts = [head, 'regular season + playoffs'];
  if (m.guillotineSeasons) parts.push(`${m.guillotineSeasons} guillotine season${m.guillotineSeasons === 1 ? '' : 's'}: no head-to-head`);
  if (m.excluded) parts.push(`${m.excluded} consolation/placement game${m.excluded === 1 ? '' : 's'} left out`);
  if (m.forfeits) parts.push(`${m.forfeits} forfeit${m.forfeits === 1 ? '' : 's'} (a side scored 0) left out`);
  if (m.medianSeasons) parts.push('median games not counted');
  return parts.join(' · ');
}

/** "ended 2023" for a league nobody renewed, "until 2023" for one that went on without one of them. */
const tag = (r: CrossLeagueRow) => (r.status === 'ended' ? ` · ended ${r.last}` : r.status === 'left' ? ` · until ${r.last}` : '');

export function historyTitle(v: HistoryView): string {
  if (v.view === 'xrivalry') return `${clean(v.who.name)} vs ${clean(v.opponent.name)} — every league`;
  if (v.view === 'rivals') return `${clean(v.who.name)} — every league`;
  const league = clean(v.meta.leagueName);
  switch (v.view) {
    case 'matrix': return `${league} — head-to-head, all time`;
    case 'rivalry': return `${clean(v.who.name)} vs ${clean(v.opponent.name)} — ${league}`;
    case 'league': return `${league} — champions and records`;
    case 'career': return `${clean(v.who.name)} in ${league}`;
  }
}

/** The caller's best and worst rival in the grid: most-played among the extremes. */
function extremes(v: MatrixView, row: number): { best: string | null; worst: string | null } {
  const rivals = v.cells[row]
    .map((c, j) => ({ c, j }))
    .filter((x): x is { c: Record3; j: number } => x.c !== null && x.j !== row && n3(x.c) >= 3);
  const pick = (better: (a: number, b: number) => boolean) => rivals.reduce<{ c: Record3; j: number } | null>(
    (best, x) => (best === null || better(pct(x.c), pct(best.c)) || (pct(x.c) === pct(best.c) && n3(x.c) > n3(best.c)) ? x : best), null);
  const fmt = (x: { c: Record3; j: number } | null) => (x ? `**${clean(v.managers[x.j].name)}** ${rec(x.c)}` : null);
  const best = pick((a, b) => a > b), worst = pick((a, b) => a < b);
  return { best: best && pct(best.c) > 0.5 ? fmt(best) : null, worst: worst && pct(worst.c) < 0.5 ? fmt(worst) : null };
}

/** The line beside a card, and the start of the text version. */
export function historySummary(v: HistoryView): string {
  switch (v.view) {
    case 'xrivalry': {
      const leagues = `${v.meta.leagues} league${v.meta.leagues === 1 ? '' : 's'}`;
      const g = v.games[v.games.length - 1];
      if (!g) return `**${clean(v.who.name)}** and **${clean(v.opponent.name)}** shared ${leagues} but never met head-to-head.`;
      return `**${rec(v.all)}** across ${leagues} (regular ${rec(v.regular)}, playoffs ${rec(v.playoffs)}) · streak ${v.streak} · last met ${when(g)}, ${g.result} ${f2(g.us)}–${f2(g.them)}`;
    }
    case 'rivals': {
      const titles = v.titles ? `${v.titles} title${v.titles === 1 ? '' : 's'}` : 'no titles';
      const top = v.rivals[0];
      const most = top ? ` · most met **${clean(top.person.name)}** ${top.meetings}× (${rec(top.record)})` : '';
      return `**${rec(v.all)}** across ${v.meta.leagues} league${v.meta.leagues === 1 ? '' : 's'} and ${v.meta.seasons} season${v.meta.seasons === 1 ? '' : 's'} (playoffs ${rec(v.playoffs)}) · ${titles}${most}`;
    }
    case 'matrix': {
      const i = v.who ? v.managers.findIndex(m => m.userId === v.who!.userId) : -1;
      const top = v.managers[0];
      const lead = top ? `Best all-time record: **${clean(top.name)}** ${rec(top.record)}.` : '';
      if (i < 0) return `${v.managers.length} managers. ${lead}`;
      const me = v.managers[i];
      const { best, worst } = extremes(v, i);
      const parts = [`**${clean(me.name)}** ${rec(me.record)}, ${ordinal(i + 1)} of ${v.managers.length} by win %.`];
      if (best) parts.push(`Best against ${best}.`);
      if (worst) parts.push(`Worst against ${worst}.`);
      return parts.join(' ');
    }
    case 'rivalry': {
      const g = v.games[v.games.length - 1];
      if (!g) return `**${clean(v.who.name)}** and **${clean(v.opponent.name)}** have never met.`;
      return `**${rec(v.all)}** all-time (regular ${rec(v.regular)}, playoffs ${rec(v.playoffs)}) · streak ${v.streak} · last met ${when(g)}, ${g.result} ${f2(g.us)}–${f2(g.them)}`;
    }
    case 'league': {
      const won = v.champions.filter(c => c.champion).slice(0, 6).map(c => `${c.season} **${clean(c.champion!.name)}**`);
      return won.length ? `Champions: ${won.join(' · ')}` : 'No champion yet.';
    }
    case 'career': {
      const titles = v.titles ? `${v.titles} title${v.titles === 1 ? '' : 's'}` : 'no titles';
      return `**${rec(v.all)}** all-time (regular ${rec(v.regular)}, playoffs ${rec(v.playoffs)}) · ${titles} · playoffs ${v.playoffsMade} of ${v.playoffSeasons}`;
    }
  }
}

/** One league's link; the cross-league views are about no league in particular, so they have none. */
const link = (v: HistoryView) => ('leagueId' in v.meta ? { url: `${SLEEPER_LEAGUE}/${v.meta.leagueId}/matchup` } : {});

/**
 * The text above a card sent as a plain attachment: any note, the title (linked to the league when
 * there is one) and the one-line summary. A plain attachment is drawn in a box of about 550×350,
 * where an embed's image gets 400×300, so the dense cards go this way. `<…>` inside the link keeps
 * Discord from adding a preview of the league page under the card.
 */
export function historyCaption(v: HistoryView, note = ''): string {
  const title = historyTitle(v).replace(/[[\]]/g, '');
  const url = 'leagueId' in v.meta ? `${SLEEPER_LEAGUE}/${v.meta.leagueId}/matchup` : null;
  return [note, url ? `**[${title}](<${url}>)**` : `**${title}**`, historySummary(v)].filter(Boolean).join('\n');
}

const capped = (lines: string[]) =>
  lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `…and ${lines.length - MAX_LINES} more`] : lines;

function matrixText(v: MatrixView): string[] {
  const i = v.who ? v.managers.findIndex(m => m.userId === v.who!.userId) : -1;
  if (i < 0) {
    return capped(v.managers.map((m, k) => `${k + 1}. **${clean(m.name)}** ${rec(m.record)}${m.titles ? ` · ${m.titles} title${m.titles === 1 ? '' : 's'}` : ''}`));
  }
  // From the caller's side: their record against each manager, best first.
  const rows = v.cells[i]
    .map((c, j) => ({ c, m: v.managers[j], j }))
    .filter((x): x is { c: Record3; m: MatrixView['managers'][number]; j: number } => x.c !== null && x.j !== i)
    .sort((a, b) => pct(b.c) - pct(a.c) || n3(b.c) - n3(a.c));
  return capped(rows.map(x => `**${clean(x.m.name)}** ${rec(x.c)}`));
}

function moment(label: string, g: GameRef | null): string | null {
  return g ? `**${label}** ${f2(g.us)}–${f2(g.them)}, ${when(g)}` : null;
}

function rivalryText(v: Omit<RivalryView, 'view' | 'meta'>): string[] {
  return [
    `Points **${f1(v.pf)}–${f1(v.pa)}** · per meeting ${f1(v.perGameFor)}–${f1(v.perGameAgainst)}`,
    `Longest runs: won ${v.longestWin} in a row, lost ${v.longestLoss}`,
    moment('Biggest win', v.biggestWin),
    moment('Worst loss', v.worstLoss),
    moment('Closest game', v.closest),
    ...v.playoffGames.map(g => `**Playoffs** ${g.result} ${f2(g.us)}–${f2(g.them)}, ${when(g)}${g.weeks > 1 ? ' (two weeks)' : ''}`),
    v.bySeason.length ? `By season: ${v.bySeason.map(s => `${s.season} ${rec(s.record)}`).join(' · ')}` : null,
  ].filter((x): x is string => x !== null);
}

function leagueText(v: LeagueView): string[] {
  const r = v.records;
  return [
    ...capped(v.champions.map(c => {
      if (!c.champion) return `${c.season} — ${c.complete ? 'no champion recorded' : 'in progress'}`;
      return `${c.season} **${clean(c.champion.name)}**${c.runnerUp ? ` def. ${clean(c.runnerUp.name)}` : ''}`;
    })),
    '',
    r.highScore ? `**Highest score** ${f2(r.highScore.points)}, ${clean(r.highScore.person.name)} vs ${clean(r.highScore.opponent.name)}, ${when(r.highScore)}` : null,
    r.blowout ? `**Biggest blowout** ${clean(r.blowout.winner.name)} ${f2(r.blowout.won)}–${f2(r.blowout.lost)} ${clean(r.blowout.loser.name)}, ${when(r.blowout)}` : null,
    r.closest ? `**Closest game** ${clean(r.closest.winner.name)} ${f2(r.closest.won)}–${f2(r.closest.lost)} ${clean(r.closest.loser.name)}, ${when(r.closest)}` : null,
    r.winStreak ? `**Longest win streak** ${clean(r.winStreak.person.name)}, ${r.winStreak.n} straight` : null,
  ].filter((x): x is string => x !== null);
}

function careerText(v: CareerView): string[] {
  return capped(v.seasons.map(s => {
    if (s.guillotine) return `${s.season} guillotine${s.chopped ? `, chopped week ${s.chopped}` : ''}`;
    const finish = s.finish === 1 ? ' · champion' : s.finish === 2 ? ' · runner-up' : s.finish ? ` · ${ordinal(s.finish)}` : '';
    return `${s.season} ${rec(s.record)} · ${ordinal(s.place)} of ${s.teams}${finish}`;
  })).concat(
    v.owns ? [`Owns **${clean(v.owns.person.name)}** ${rec(v.owns.record)}`] : [],
    v.ownedBy ? [`Owned by **${clean(v.ownedBy.person.name)}** ${rec(v.ownedBy.record)}`] : [],
  );
}

function leagueLine(r: CrossLeagueRow, pair: boolean): string {
  const met = r.headToHead ? (r.record.w + r.record.l + r.record.t ? rec(r.record) : 'never met') : 'guillotine';
  const playoffs = n3(r.playoffs) ? ` · playoffs ${rec(r.playoffs)}` : '';
  const titles = pair ? (r.titles || r.oppTitles ? ` · titles ${r.titles}–${r.oppTitles}` : '') : r.titles ? ` · ${r.titles} title${r.titles === 1 ? '' : 's'}` : '';
  return `**${clean(r.name)}** ${span(r)} · ${met}${playoffs}${titles}${tag(r)}`;
}

function crossRivalryText(v: CrossRivalryView): string[] {
  return [
    ...capped(v.leagues.map(r => leagueLine(r, true))),
    '',
    ...rivalryText(v),
  ];
}

function rivalsText(v: RivalsView): string[] {
  const most = v.rivals.slice(0, 15).map((r, i) =>
    `${i + 1}. **${clean(r.person.name)}** ${r.meetings} met · ${rec(r.record)} (${Math.round(r.pct * 100)}%) · ${signed(r.margin)} a game · ${r.leagues} league${r.leagues === 1 ? '' : 's'}`);
  const extremes = [
    v.best ? `Best against **${clean(v.best.person.name)}** ${rec(v.best.record)}` : null,
    v.worst ? `Worst against **${clean(v.worst.person.name)}** ${rec(v.worst.record)}` : null,
  ].filter((x): x is string => x !== null);
  const leagues = v.leagues.slice(0, 10).map(r => leagueLine(r, false));
  return [
    `Most met (sorted by meetings, then win %; ${v.opponents} opponents in all):`,
    ...most,
    ...(extremes.length ? ['', extremes.join(' · ')] : []),
    '',
    ...leagues,
    ...(v.leagues.length > 10 ? [`…and ${v.leagues.length - 10} more leagues`] : []),
    ...(v.titleSeasons.length ? ['', `Titles: ${v.titleSeasons.map(t => `${t.season} ${clean(t.league)}`).join(' · ')}`] : []),
  ];
}

function bodyOf(v: HistoryView): string[] {
  switch (v.view) {
    case 'matrix': return matrixText(v);
    case 'rivalry': return rivalryText(v);
    case 'league': return leagueText(v);
    case 'career': return careerText(v);
    case 'xrivalry': return crossRivalryText(v);
    case 'rivals': return rivalsText(v);
  }
}

/** The whole view as text, for when the picture fails. */
export function renderHistoryText(v: HistoryView): APIEmbed {
  return {
    title: historyTitle(v),
    ...link(v),
    color: COLOR,
    description: [historySummary(v), '', ...bodyOf(v)].join('\n').slice(0, 4000),
    footer: { text: 'leagueId' in v.meta ? footerText(v.meta) : crossFooterText(v.meta) },
  };
}

/** Autocomplete labels: Discord allows 100 characters and 25 choices. */
export function leagueChoices(leagues: { leagueId: string; name: string; seasons: number; first: string }[], typed: string) {
  const q = typed.trim().toLowerCase();
  return leagues
    .filter(l => !q || l.name.toLowerCase().includes(q) || l.leagueId.startsWith(q))
    .slice(0, 25)
    .map(l => ({ name: `${l.name} · ${l.seasons} season${l.seasons === 1 ? '' : 's'}${l.seasons > 1 ? ` since ${l.first}` : ''}`.slice(0, 100), value: l.leagueId }));
}

/** Opponents across leagues: everyone in the caller's recent leagues, most shared first. */
export function opponentChoices(opponents: { userId: string; name: string; leagues: number }[], typed: string, exclude: string | null = null) {
  const q = typed.trim().toLowerCase();
  return opponents
    .filter(o => o.userId !== exclude && (!q || o.name.toLowerCase().includes(q)))
    .slice(0, 25)
    .map(o => ({ name: `${o.name} · in ${o.leagues} of your leagues lately`.slice(0, 100), value: o.userId }));
}

export function managerChoices(managers: { userId: string; name: string; seasons: number }[], typed: string, exclude: string | null = null) {
  const q = typed.trim().toLowerCase();
  return managers
    .filter(m => m.userId !== exclude && (!q || m.name.toLowerCase().includes(q)))
    .slice(0, 25)
    .map(m => ({ name: `${m.name} · ${m.seasons} season${m.seasons === 1 ? '' : 's'}`.slice(0, 100), value: m.userId }));
}

export type HistoryPick = 'matrix' | 'league' | 'career';

/** Which league /history reads, and which view: decided from the options alone, so it can be tested. */
export type HistoryPlan =
  | { scope: 'every'; view: 'rivals' | 'xrivalry'; notes: string[] }
  | { scope: 'typed' | 'channel'; view: 'matrix' | 'rivalry' | 'league' | 'career'; notes: string[] };

export const NO_CHANNEL_LEAGUE_NOTE = 'No league for this channel, showing every league; pass `league:` or `all_leagues:true`.';
export const BOTH_SCOPES_NOTE = 'You passed both `league:` and `all_leagues:true`; showing that league.';
export const VIEW_IGNORED_NOTE = '`view:` is for one league, so every league is shown as one card.';

/**
 * In order: a `league:` always wins; then `all_leagues:true` is every league; then the channel's
 * league; and only with neither, every league with a note saying why. Every league is the rivals
 * card, or with an opponent the two of them across every league they shared. A career across every
 * league is that rivals card, so `view:career` there needs no note.
 */
export function planHistory(o: {
  league: boolean; allLeagues: boolean; opponent: boolean; view: HistoryPick | null; channelLeague: boolean;
}): HistoryPlan {
  const one = o.opponent ? 'rivalry' as const : (o.view ?? 'matrix');
  if (o.league) return { scope: 'typed', view: one, notes: o.allLeagues ? [BOTH_SCOPES_NOTE] : [] };
  if (!o.allLeagues && o.channelLeague) return { scope: 'channel', view: one, notes: [] };
  const notes = o.allLeagues ? [] : [NO_CHANNEL_LEAGUE_NOTE];
  if (o.view && o.view !== 'career') notes.push(VIEW_IGNORED_NOTE);
  return { scope: 'every', view: o.opponent ? 'xrivalry' : 'rivals', notes };
}
