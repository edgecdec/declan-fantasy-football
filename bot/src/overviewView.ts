import type { APIEmbed } from 'discord.js';
import { pctText } from '@/lib/betting/playoffOdds';
import {
  STAGE_KEYS, type LuckOverview, type PlayoffsOverview, type PlayoffsOverviewLeague, type Stages,
} from '@/lib/betting/userOverviewMath';
import { pad, padLeft } from './format';

/**
 * The cross-league /playoffs and /luck (`all_leagues`) as Discord text.
 *
 * Text rather than a picture: one line per league with a totals block under it reads fine in a code
 * block, and it keeps the whole thing one site call. Pure, so it is testable without a gateway.
 */

const MAX_BODY = 1900;
const COLOR = 0x5865f2;
const NAME = 13;

/** Short column heads for the four rungs. */
const HEAD: Record<keyof Stages, string> = { playoffs: 'PO', semis: 'semi', final: 'fin', title: 'ttl' };

function signed(n: number, digits: number): string {
  const v = n.toFixed(digits);
  return n > 0 && Number(v) !== 0 ? `+${v}` : Number(v) === 0 ? (0).toFixed(digits) : v;
}

/**
 * A league's chance at one rung, in whole percent. A 0 or 100 is printed as one only when it is a
 * fact: a decided bracket, a team already in a bracket under way, or a clinch/elimination proven
 * from wins. Otherwise a simulated extreme stays `<1` / `>99`, as on the single-league card.
 */
export function stageCell(l: PlayoffsOverviewLeague, key: keyof Stages): string {
  const p = l.me[key];
  if (l.phase === 'final' || (l.phase === 'bracket' && (key === 'playoffs' || l.alive === false))) {
    return p >= 1 ? '100' : p <= 0 ? '0' : pctText(p);
  }
  if (l.phase === 'regular' && l.status === 'out') return '0';
  if (l.phase === 'regular' && key === 'playoffs' && (l.status === 'in' || l.status === 'bye')) return '100';
  return pctText(p);
}

/** After a league's name: playoffs under way, finished, or a proven regular-season mark. */
function mark(l: PlayoffsOverviewLeague): string {
  if (l.phase === 'final') return '=';
  if (l.phase === 'bracket') return l.alive ? '*' : 'x';
  return l.status === 'out' ? 'x' : l.status === 'bye' ? '^' : l.status === 'in' ? '+' : '';
}

export function renderPlayoffsOverview(data: PlayoffsOverview): APIEmbed[] {
  const n = data.leagues.length;
  const title = `${data.user.displayName} — playoffs across ${n} league${n === 1 ? '' : 's'}, ${data.season}`;
  if (n === 0) {
    return [{ title, description: skippedText(data.skipped) || 'No leagues with playoff odds yet.', color: COLOR }];
  }

  const head = pad('league', NAME) + STAGE_KEYS.map(k => padLeft(HEAD[k], 5)).join('');
  const lines = [head];
  for (const l of data.leagues) {
    lines.push(pad(l.name, NAME - 1) + (mark(l) || ' ') + STAGE_KEYS.map(k => padLeft(stageCell(l, k), 5)).join(''));
  }

  // Expected number of teams at each rung, against an average manager in the same leagues.
  const { me, avg } = data.totals;
  const sumHead = pad('exp. teams', NAME) + STAGE_KEYS.map(k => padLeft(HEAD[k], 6)).join('');
  const row = (label: string, s: Stages, f: (x: number) => string) => pad(label, NAME) + STAGE_KEYS.map(k => padLeft(f(s[k]), 6)).join('');
  const diff: Stages = { playoffs: me.playoffs - avg.playoffs, semis: me.semis - avg.semis, final: me.final - avg.final, title: me.title - avg.title };
  const ratio = (k: keyof Stages) => (avg[k] > 0 ? `${(me[k] / avg[k]).toFixed(2)}x` : '—');
  const summary = [
    sumHead,
    row('you', me, x => x.toFixed(2)),
    row('average', avg, x => x.toFixed(2)),
    row('vs average', diff, x => signed(x, 2)),
    pad('ratio', NAME) + STAGE_KEYS.map(k => padLeft(ratio(k), 6)).join(''),
  ];

  const embeds: APIEmbed[] = [
    {
      title,
      description: ['```', ...lines, '```'].join('\n').slice(0, MAX_BODY),
      color: COLOR,
    },
    {
      title: 'Expected teams at each stage',
      description: ['```', ...summary, '```'].join('\n'),
      color: COLOR,
      footer: {
        text:
          'Your expected count = the sum of your chances. Average = a typical team in each of the same leagues '
          + '(playoff slots ÷ teams, 1 ÷ teams for the title). PO playoffs · semi final four · fin final · ttl title'
          + ' · + clinched ^ clinched bye x out * playoffs under way = finished',
      },
    },
  ];
  const skipped = skippedText(data.skipped);
  if (skipped) embeds[1].description += `\n${skipped}`;
  return embeds;
}

export function renderLuckOverview(data: LuckOverview): APIEmbed[] {
  const n = data.leagues.length;
  const title = `${data.user.displayName} — luck across ${n} league${n === 1 ? '' : 's'}, ${data.season}`;
  if (n === 0) {
    return [{ title, description: skippedText(data.skipped) || 'No completed weeks to analyse yet.', color: COLOR }];
  }

  const lines = [pad('league', NAME) + padLeft('W', 5) + padLeft('xW', 6) + padLeft('luck', 6) + padLeft('xW#', 7)];
  for (const l of data.leagues) {
    lines.push(
      pad(l.name, NAME) + padLeft(l.actualWins.toFixed(0), 5) + padLeft(l.expectedWins.toFixed(1), 6)
      + padLeft(signed(l.luck, 1), 6) + padLeft(`${l.xwRank}/${l.teamCount}`, 7),
    );
  }

  const t = data.totals;
  const skill = t.expectedWins - t.avgWins;
  const summary = [
    `${pad('wins', 15)}${padLeft(t.actualWins.toFixed(1), 7)}`,
    `${pad('expected wins', 15)}${padLeft(t.expectedWins.toFixed(1), 7)}   luck  ${signed(t.luck, 1)}`,
    `${pad('average team', 15)}${padLeft(t.avgWins.toFixed(1), 7)}   skill ${signed(skill, 1)}`,
    `${pad('vs average', 15)}${padLeft(signed(t.actualWins - t.avgWins, 1), 7)}`,
  ];

  const embeds: APIEmbed[] = [
    { title, description: ['```', ...lines, '```'].join('\n').slice(0, MAX_BODY), color: COLOR },
    {
      title: 'All leagues together',
      description: ['```', ...summary, '```'].join('\n'),
      color: COLOR,
      footer: {
        text:
          'W wins · xW expected wins (your weekly scores against every team that week) · luck = W − xW · '
          + 'skill = xW − an average team’s wins in the same leagues · xW# your rank by expected wins · median games count',
      },
    },
  ];
  const skipped = skippedText(data.skipped);
  if (skipped) embeds[1].description += `\n${skipped}`;
  return embeds;
}

function skippedText(skipped: { name: string; reason: string }[]): string {
  if (skipped.length === 0) return '';
  const text = `Skipped: ${skipped.map(s => `${s.name} (${s.reason})`).join('; ')}`;
  return text.length > 900 ? `${text.slice(0, 897)}…` : text;
}
