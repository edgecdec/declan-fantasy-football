import type { APIEmbed } from 'discord.js';
import {
  chanceTextPlain, groupsHeaded, headlineScope, idleInOrder, matchupRound, projectedRecord, weekGroups, type WeekOverview,
} from '@/lib/betting/weekOverview';
import { pad, padLeft } from './format';

/**
 * /week as Discord messages: the frames for the two cards (weekImage.tsx on the site), and the text
 * that stands in when a card cannot be drawn. Pure, so it is testable without a gateway.
 */

const MAX_BODY = 1900;
const COLOR = 0x5865f2;

export function weekTitle(data: WeekOverview): string {
  return `${data.user.displayName} — week ${data.week}, ${data.season}`;
}

export function weekImageEmbeds(data: WeekOverview, files: { week: string; rooting: string }): APIEmbed[] {
  const embeds: APIEmbed[] = [
    { title: weekTitle(data), color: COLOR, image: { url: `attachment://${files.week}` } },
    { color: COLOR, image: { url: `attachment://${files.rooting}` } },
  ];
  // The no-game leagues are on the card itself; only what it cannot show goes in the text.
  const skipped = skippedText(data);
  if (skipped) embeds[0].description = skipped;
  return embeds;
}

/** The text fallback: the header figures, one line per league, then who to root for. */
export function renderWeekText(data: WeekOverview): APIEmbed[] {
  const t = data.totals;
  const head = [
    `projected ${t.matchups ? projectedRecord(t) : '—'}   winning ${t.winningNow}/${t.started}   live ${t.live}`,
    ...(headlineScope(t) ? [headlineScope(t)!] : []),
    `points ${t.pointsFor.toFixed(1)} – ${t.pointsAgainst.toFixed(1)}   players left ${t.playersLeft} vs ${t.opponentPlayersLeft}`,
    ...(data.eliminations.length ? [`expected chops ${t.expectedEliminations.toFixed(2)}`] : []),
  ];
  const lines = [`${pad('league', 14)}${padLeft('me', 7)}${padLeft('them', 7)}${padLeft('win', 6)}`];
  // In sections, as the This Week page lists them: final first, consolation games last.
  const groups = weekGroups(data);
  const headed = groupsHeaded(groups);
  for (const g of groups) {
    if (headed) lines.push(`— ${g.title.toLowerCase()} —`);
    for (const m of g.matchups) {
      const mark = m.status === 'live' ? '*' : m.status === 'final' ? '=' : ' ';
      // A two-week round shows the round's aggregate, and its legs on the line under the note.
      const round = matchupRound(m, data.week);
      lines.push(pad(m.leagueName, 13) + mark + padLeft(round.me.toFixed(1), 7) + padLeft(round.them.toFixed(1), 7) + padLeft(chanceTextPlain(m.winProbability), 6));
      if (m.note) lines.push(`  ${m.note}`);
      if (round.split) lines.push(`  ${round.split}`);
    }
    for (const e of g.eliminations) {
      lines.push(pad(e.leagueName, 13) + 'c' + padLeft(e.eliminated ? '—' : e.banked.toFixed(1), 7) + padLeft('', 7) + padLeft(e.eliminated ? 'out' : chanceTextPlain(1 - e.probability), 6));
    }
  }
  const root = (label: string, rows: WeekOverview['rootFor']) => rows.length
    ? [label, ...rows.map(r => `${pad(r.name, 22)}${padLeft(`${r.netSwing > 0 ? '+' : ''}${r.netSwing.toFixed(2)}`, 7)}`)]
    : [];
  const rooting = [...root('root for', data.rootFor), ...root('root against', data.rootAgainst)];
  const embeds: APIEmbed[] = [{
    title: weekTitle(data),
    description: ['```', ...head, '', ...lines, '```'].join('\n').slice(0, MAX_BODY),
    color: COLOR,
    footer: { text: '* live · = final · c chopped league (win = chance of surviving) · win % from the This Week model' },
  }];
  if (rooting.length) {
    embeds.push({ title: 'Rooting interest', description: ['```', ...rooting, '```'].join('\n').slice(0, MAX_BODY), color: COLOR, footer: { text: 'expected wins riding on each player, netted across head-to-head leagues' } });
  }
  const notes = [idleText(data), skippedText(data)].filter(Boolean).join('\n');
  if (notes) embeds[embeds.length - 1].description += `\n${notes}`;
  return embeds;
}

/** Leagues with no game this week, byes first: "No game: Superflex (on bye; next game week 16)". */
export function idleText(data: Pick<WeekOverview, 'idle'>): string {
  const idle = idleInOrder(data.idle);
  if (idle.length === 0) return '';
  const text = `No game this week: ${idle.map(l => `${l.name.trim()} (${l.label})`).join('; ')}`;
  return text.length > 900 ? `${text.slice(0, 897)}…` : text;
}

function skippedText(data: WeekOverview): string {
  if (data.skipped.length === 0) return '';
  const text = `Not shown: ${data.skipped.map(s => `${s.name} (${s.reason})`).join('; ')}`;
  return text.length > 900 ? `${text.slice(0, 897)}…` : text;
}
