import type { APIEmbed } from 'discord.js';
import { meter, pad, padLeft, percent } from './format';
import type { MatchupResponse, MatchupSlot } from './siteApi';
import type { Survival } from '@/services/week/survivalTypes';
import { roundWinner } from '@/lib/betting/roundTypes';

/**
 * /matchup as Discord messages: a scoreboard, and on demand the slot-by-slot comparison the This
 * Week page shows when a matchup row is expanded.
 *
 * Pure, so the layout is testable without a gateway. The data is the site's own matchup model
 * (`/api/bot/matchup` runs buildMatchupMarkets), so nothing here computes a probability — it only
 * lays one out.
 */

export type MatchupView = 'sum' | 'slot' | 'edge';

type HeadToHead = Extract<MatchupResponse, { headToHead: true }>;

/** A guillotine / chopped week: no opponent, so the response carries the distance to the chop. */
export type SurvivalMatchup = Extract<MatchupResponse, { headToHead: false }> & { survival: Survival };

const STATUS_LABEL: Record<HeadToHead['status'], string> = {
  live: '🟢 Live',
  between: '⏸ Between games',
  not_started: 'Not started',
  final: 'Final',
};

const COLOUR = { winning: 0x57f287, losing: 0xed4245, even: 0x5865f2 } as const;

const pts = (n: number) => n.toFixed(1);
const signed = (n: number) => (n > 0 ? '+' : '') + n.toFixed(1);

/** The embed title: the week, or for a multi-week round the round and its weeks. */
export function matchupTitle(m: HeadToHead): string {
  const r = m.round;
  if (!r) return `${m.league.name} — week ${m.week}`;
  return `${m.league.name} — ${r.label.toLowerCase()}, weeks ${r.weeks[0]}–${r.weeks[r.weeks.length - 1]}`;
}

/** The scoreboard: names, score, projection, the win meter, and who has players left. */
export function renderMatchupSummary(m: HeadToHead): APIEmbed {
  if (m.round) return renderRoundSummary(m, m.round);
  const { me, opponent: them } = m;
  const final = m.status === 'final';
  const p = m.winProbability;

  const outcome = final
    ? me.banked > them.banked
      ? `**${me.displayName}** won`
      : me.banked < them.banked
        ? `**${them.displayName}** won`
        : 'Tied'
    : `${percent(p, 1)} – ${percent(1 - p, 1)}`;

  const lines = [
    `**${me.displayName}** vs **${them.displayName}**`,
    `# ${pts(me.banked)} – ${pts(them.banked)}`,
    final ? null : `proj **${pts(me.projected)}** – **${pts(them.projected)}**`,
    // The meter is the site's matchup bar: left share is the first-named side's chance.
    final ? outcome : `\`${meter(p)}\` ${outcome}`,
    final
      ? null
      : `${me.playersRemaining} v ${them.playersRemaining} left to play · ${STATUS_LABEL[m.status]}`,
  ].filter((l): l is string => l !== null);

  return {
    title: matchupTitle(m),
    description: lines.join('\n'),
    color: final
      ? me.banked >= them.banked ? COLOUR.winning : COLOUR.losing
      : p > 0.55 ? COLOUR.winning : p < 0.45 ? COLOUR.losing : COLOUR.even,
  };
}

/** "wk16 147.5 · wk17 proj 143.3" — a side's round, week by week. */
function weekSplit(s: NonNullable<HeadToHead['round']>['me']): string {
  return s.weeks.map(w => (w.state === 'final'
    ? `wk${w.week} ${pts(w.banked)}`
    : w.state === 'live' ? `wk${w.week} ${pts(w.banked)}, ${w.playersRemaining} left` : `wk${w.week} proj ${pts(w.projected)}`)).join(' · ');
}

/**
 * A two-week round as text: the score and projection over both weeks, each side's week-by-week
 * split, and the round's chance — the number /playoffs prints for the same final.
 */
function renderRoundSummary(m: HeadToHead, r: NonNullable<HeadToHead['round']>): APIEmbed {
  const { me, opponent: them } = m;
  const final = r.status === 'final';
  const p = m.winProbability;
  const winner = final ? roundWinner(r, p) : null;
  const outcome = final
    ? winner ? `**${winner === 'me' ? me.displayName : them.displayName}** won` : 'Tied'
    : `${percent(p, 1)} – ${percent(1 - p, 1)} over both weeks`;
  const lines = [
    `**${me.displayName}** vs **${them.displayName}** · week ${r.leg} of ${r.legs}`,
    `# ${pts(r.me.banked)} – ${pts(r.opponent.banked)}`,
    final ? null : `proj **${pts(r.me.projected)}** – **${pts(r.opponent.projected)}** over both weeks`,
    `-# ${me.displayName}: ${weekSplit(r.me)}`,
    `-# ${them.displayName}: ${weekSplit(r.opponent)}`,
    final ? outcome : `\`${meter(p)}\` ${outcome}`,
    final ? null : `${r.me.playersRemaining} v ${r.opponent.playersRemaining} left to play · ${STATUS_LABEL[r.status]}`,
  ].filter((l): l is string => l !== null);
  return {
    title: matchupTitle(m),
    description: lines.join('\n'),
    color: final
      ? winner === 'me' ? COLOUR.winning : winner === 'opponent' ? COLOUR.losing : COLOUR.even
      : p > 0.55 ? COLOUR.winning : p < 0.45 ? COLOUR.losing : COLOUR.even,
  };
}

type Paired = { index: number; slot: string; mine?: MatchupSlot; theirs?: MatchupSlot; edge: number };

/**
 * Pairs the two lineups slot by slot.
 *
 * Meaningful because both sides share the league's roster_positions, so row 3 really is my RB2
 * against their RB2 — the same pairing the site's expanded row makes.
 *
 * The edge is on EXPECTED points (projection before kickoff, banked plus the unplayed share of the
 * projection during, points once final), not on points so far. On points alone every slot reads
 * 0.0 until kickoff and sorting by edge would do nothing; on expected points the same sort says
 * where the matchup is being won before a snap, and it lands on the actual result at the whistle.
 */
export function pairSlots(m: HeadToHead): Paired[] {
  const n = Math.max(m.me.lineup.length, m.opponent.lineup.length);
  return Array.from({ length: n }, (_, index) => {
    const mine = m.me.lineup[index];
    const theirs = m.opponent.lineup[index];
    return {
      index,
      slot: mine?.slot ?? theirs?.slot ?? '—',
      mine,
      theirs,
      edge: (mine?.expectedPoints ?? 0) - (theirs?.expectedPoints ?? 0),
    };
  });
}

const STATE_MARK: Record<MatchupSlot['gameState'], string> = { pre: '', in: ' ●', post: ' ✓', unknown: '' };

function playerLine(s: MatchupSlot | undefined): string {
  if (!s?.name) return '  — empty —';
  const label = s.position && s.position !== s.slot ? `${s.name} ${s.position}` : s.name;
  return (
    '  '
    + pad(label, 20)
    + padLeft(pts(s.points), 5)
    + ' / '
    + padLeft(pts(s.projectedPoints), 4)
    + STATE_MARK[s.gameState]
  );
}

/**
 * The side-by-side breakdown.
 *
 * A `diff` block, because Discord colours a `+` line green and a `-` line red: each slot's header
 * line is marked by who is winning it, so the colour alone shows where the matchup is being won and
 * lost — the job the site's "Slot edge" column does. Three short lines per slot rather than one wide
 * row, which fits a phone without wrapping.
 *
 * `edge` sorts biggest advantage first and biggest deficit last, the site's sort on that column.
 */
export function renderMatchupDetail(m: HeadToHead, view: 'slot' | 'edge'): APIEmbed {
  const paired = pairSlots(m);
  if (view === 'edge') paired.sort((x, y) => y.edge - x.edge || x.index - y.index);

  const rows: string[] = [];
  for (const p of paired) {
    const mark = p.edge >= 0.05 ? '+' : p.edge <= -0.05 ? '-' : ' ';
    rows.push(`${mark} ${pad(p.slot, 6)}${padLeft(signed(p.edge), 6)}`);
    rows.push(playerLine(p.mine));
    rows.push(playerLine(p.theirs));
  }

  const notes = matchupNotes(m);

  return {
    title: `${m.me.displayName} vs ${m.opponent.displayName} — by ${view === 'edge' ? 'edge' : 'slot'}`,
    description: [
      `Each slot: **${m.me.displayName}** first, **${m.opponent.displayName}** second.`,
      '```diff',
      ...rows,
      '```',
      ...notes.map(n => `-# ${n}`),
    ]
      .join('\n')
      .slice(0, 4000),
    color: COLOUR.even,
    footer: {
      text: 'edge = projected final difference in the slot · pts / proj · ● playing  ✓ final',
    },
  };
}

/**
 * The frame for a /matchup picture — summary card or breakdown — which carries its own header and
 * legend. The title and colour are the text scoreboard's, so the embed's colour bar still says who
 * is winning at a glance; the model's assumptions ride along beneath, as they do on the text view.
 */
export function matchupImageEmbed(m: HeadToHead, fileName: string): APIEmbed {
  const summary = renderMatchupSummary(m);
  const notes = matchupNotes(m);
  return {
    title: summary.title,
    color: summary.color,
    image: { url: `attachment://${fileName}` },
    ...(notes.length ? { description: notes.map(n => `-# ${n}`).join('\n') } : {}),
  };
}

/** What the projection assumes beyond the lineup as set, so a number that disagrees with Sleeper's can be explained. */
export function matchupNotes(m: HeadToHead): string[] {
  const notes: string[] = [];
  for (const side of [m.me, m.opponent]) {
    const assumed = [
      ...side.assumedPromotions.map(n => `${n} starting`),
      ...side.assumedStreams.map(slot => `a ${slot} off waivers`),
    ];
    if (assumed.length) notes.push(`${side.displayName}: projection assumes ${assumed.join(', ')}`);
  }
  return notes;
}

/**
 * Button ids. All state lives in the id, as with the paging buttons, so a click works on a message
 * the current process never posted. `mu:<19-digit league>:<roster>:<week>:<view>` is about 35
 * characters, well under Discord's 100.
 */
export function matchupButtonId(leagueId: string, rosterId: number, week: number, view: MatchupView): string {
  return ['mu', leagueId, String(rosterId), String(week), view].join(':');
}

export function parseMatchupButtonId(
  id: string,
): { leagueId: string; rosterId: number; week: number; view: MatchupView } | null {
  const [kind, leagueId, roster, week, view] = id.split(':');
  if (kind !== 'mu' || !leagueId) return null;
  if (view !== 'sum' && view !== 'slot' && view !== 'edge') return null;
  const rosterId = Number(roster);
  const w = Number(week);
  if (!Number.isInteger(rosterId) || !Number.isInteger(w)) return null;
  return { leagueId, rosterId, week: w, view };
}

/**
 * A chance shown to a whole percent, except at the ends, where "0%" and "100%" would claim a
 * certainty the model does not have.
 */
function risk(p: number): string {
  if (p > 0 && p < 0.005) return '<1%';
  if (p < 1 && p > 0.995) return '>99%';
  return percent(p);
}

/**
 * /matchup in a guillotine or chopped league, where there is no opponent.
 *
 * The question a manager there has is "am I the lowest score this week?", so the headline is the
 * SAFE MARGIN: my projected final against the lowest projected final among everyone else. Then the
 * chance of being chopped, and the whole live field so the margin can be read in context. Every
 * live roster is listed, not a top few: the roster most likely to go is the one the reader is
 * watching, and a Sleeper league tops out at 32 rows, which fits an embed with room to spare.
 */
/** Within half a hundredth: shown as the same score, so it must not read as a win or a loss. */
const tied = (margin: number) => Math.abs(margin) < 0.005;

export function renderSurvival(m: SurvivalMatchup): APIEmbed {
  const s = m.survival;
  const me = s.me;
  const lines: string[] = [];

  if (!me) {
    lines.push(
      s.eliminatedWeek
        ? `**${m.displayName}** was chopped in week ${s.eliminatedWeek}.`
        : `**${m.displayName}** is not alive in this league.`,
      `${s.alive} roster${s.alive === 1 ? '' : 's'} still alive · lowest score is out`,
    );
  } else {
    const cut = s.cutLine;
    lines.push(`**${m.displayName}** · lowest score is out · ${s.alive} alive`);
    lines.push(`# ${pts(me.banked)}`);
    if (!s.final) lines.push(`proj **${pts(me.projected)}** · ${me.playersRemaining} left to play`);
    if (cut && s.final && s.bankedMargin != null) {
      lines.push(
        tied(s.bankedMargin)
          // Level to the hundredth: who goes is Sleeper's tiebreak, not anything on this page.
          ? `Level with ${cut.name} on ${pts(cut.banked)} — the league's tiebreak decides`
          : s.bankedMargin > 0
            ? `Survived — **${signed(s.bankedMargin)}** clear of ${cut.name} (${pts(cut.banked)})`
            : `Chopped — **${pts(-s.bankedMargin)}** short of ${cut.name} (${pts(cut.banked)})`,
      );
    } else if (cut && s.safeMargin != null) {
      lines.push(
        s.safeMargin >= 0
          ? `Safe by **${signed(s.safeMargin)}** over the cut line: ${cut.name}, proj ${pts(cut.projected)}`
          : `Below the cut line by **${pts(-s.safeMargin)}**: ${cut.name}, proj ${pts(cut.projected)}`,
      );
    }
    if (!s.final) lines.push(`\`${meter(1 - me.outProbability)}\` ${risk(me.outProbability)} chance of the chop`);
  }

  const header = `${pad('', 4)}${pad('Team', 16)}${padLeft('Pts', 8)}${padLeft('Proj', 8)}${padLeft('Out', 6)}`;
  const rows = s.field.map(
    (r, i) =>
      `${pad(`${i + 1}.`, 4)}${pad((r.isMe ? '▶ ' : '') + r.name, 16)}${padLeft(pts(r.banked), 8)}`
      + `${padLeft(pts(r.projected), 8)}${padLeft(risk(r.outProbability), 6)}`,
  );
  lines.push('```', header, ...rows, '```');
  lines.push('-# The whole chop, week by week to the title: /chop');

  const colour = !me
    ? COLOUR.losing
    : s.final
      ? tied(s.bankedMargin ?? 0) ? COLOUR.even : (s.bankedMargin ?? 0) > 0 ? COLOUR.winning : COLOUR.losing
      : me.outProbability >= 0.5 ? COLOUR.losing : me.outProbability <= 1 / Math.max(2, s.alive) / 2 ? COLOUR.winning : COLOUR.even;

  return {
    title: `${m.league.name} — week ${m.week}`,
    description: lines.join('\n'),
    color: colour,
  };
}
