import type { APIEmbed } from 'discord.js';
import type { ChopResponse } from '@/lib/betting/chopTypes';
import { chopCell, chopColumns, chopFooter, chopHeadline, isResult, meLine, pointsText } from '@/lib/betting/chopText';
import { pad, padLeft } from './format';

/** Discord rejects a message over 2000 characters. */
const MAX_BODY = 1900;

const TAG_MARK = { block: '!', bubble: '~', chopped: 'x' } as const;

export function chopTitle(data: ChopResponse): string {
  return isResult(data)
    ? `${data.league.name} — week ${data.week} chop, final`
    : `${data.league.name} — chop watch, week ${data.week}`;
}

export function chopImageEmbed(data: ChopResponse, fileName: string): APIEmbed {
  return { title: chopTitle(data), color: 0xff5c72, image: { url: `attachment://${fileName}` } };
}

/**
 * /chop as text, for when the card cannot be drawn: every roster still in, most likely chop first,
 * with live score, expected final and players left, then the week after's chop and the title.
 */
export function renderChopText(data: ChopResponse): APIEmbed {
  const cols = chopColumns(data);
  const result = isResult(data);
  const upcoming = data.state === 'upcoming';
  const short = (label: string) => label.replace('CHOP WK', 'w').replace('WK', 'w').replace('CHOPPED', 'out').toLowerCase();
  const head = pad('', 2) + pad('team', 14)
    + (result ? padLeft('score', 7) : upcoming ? padLeft('proj', 7) : padLeft('live', 7) + padLeft('proj', 7) + padLeft('left', 6))
    + cols.map(c => padLeft(short(c.label), 5)).join('');
  const lines = [head];
  for (const t of data.teams) {
    const mark = t.tag ? TAG_MARK[t.tag] : data.me?.rosterId === t.rosterId ? '>' : ' ';
    const scores = result
      ? padLeft(pointsText(t.banked), 7)
      : upcoming
        ? padLeft(pointsText(t.projected), 7)
        : padLeft(pointsText(t.banked), 7) + padLeft(pointsText(t.projected), 7) + padLeft(`${t.playersLeft}/${t.playersTotal}`, 6);
    lines.push(pad(mark, 2) + pad(t.name.slice(0, 13), 14) + scores + cols.map(c => padLeft(chopCell(data, t, c.key), 5)).join(''));
  }
  const legend = result ? 'x chopped' : '! on the block (lowest projected) · ~ bubble';
  const me = meLine(data);
  const last = data.chopped[0];
  const description = [
    chopHeadline(data),
    ...(me ? [me] : []),
    '```',
    ...lines,
    '```',
    legend + (last ? ` · chopped so far ${data.chopped.length}, last ${last.name} (wk${last.week})` : ''),
  ].join('\n');
  return {
    title: chopTitle(data),
    description: description.slice(0, MAX_BODY),
    color: 0xff5c72,
    footer: { text: chopFooter(data) + (data.bestBall ? ' · best ball' : '') },
  };
}
