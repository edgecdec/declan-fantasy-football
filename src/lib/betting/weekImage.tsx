import type { ImageResponse } from 'next/og';
import type { ReactNode } from 'react';
import {
  C, CARD_W, FOOTER_H, Footer, HEADER_STRIP_H, HeaderStrip, INNER_W, PAD_X, T, chanceText, clip, renderCard,
  type StatusTone,
} from '@/lib/betting/imageKit';
import {
  groupsHeaded, headlineScope, idleInOrder, matchupLead, matchupRound, projectedRecord, weekGroups,
  type WeekElimination, type WeekMatchup, type WeekOverview, type WeekRootingRow, type WeekStatus,
} from '@/lib/betting/weekOverview';
import type { WinRatingKey } from '@/services/week/winRating';

/**
 * /week as pictures, in the card system every bot card shares: the This Week page's header figures
 * as tiles, its rating strip, then one row per league, closest first; and a second card for the
 * rooting interest.
 *
 * Green and red mean good and bad for YOU — ahead or behind, favoured or not — and nothing else.
 * The side blue and pink are not used: every row is you against someone, so the sides are fixed.
 */

const W = CARD_W;
const TITLE_H = 54;
const COLS_H = 34;
const ROW_H = 60;
const TILE_H = 112;
const TILE_GAP = 12;
const RATING_H = 58;
const SECTION_H = 40;
/** The title strip over each group of the week card: CHAMPIONSHIP, SEMIFINALS, … */
const GROUP_H = 30;
/** One no-game league at the foot of the week card: a name and "on bye; next game week 16". */
const IDLE_ROW_H = 28;

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a.toFixed(3)})`;
};

/** The week as a whole: live if anything is, otherwise where the slate is. */
export function weekState(data: Pick<WeekOverview, 'matchups' | 'eliminations' | 'totals'>): { text: string; tone: StatusTone } {
  const statuses: WeekStatus[] = [...data.matchups.map(m => m.status), ...data.eliminations.map(e => e.status)];
  if (data.totals.live > 0) return { text: `${data.totals.live} LIVE`, tone: 'live' };
  if (statuses.length > 0 && statuses.every(s => s === 'final')) return { text: 'FINAL', tone: 'final' };
  if (statuses.every(s => s === 'not_started')) return { text: 'NOT STARTED', tone: 'upcoming' };
  return { text: 'BETWEEN GAMES', tone: 'neutral' };
}

const STATUS_PILL: Record<WeekStatus, { text: string; bg: string; fg: string } | null> = {
  live: { text: 'LIVE', bg: C.live, fg: C.bg },
  final: { text: 'FINAL', bg: C.divider, fg: C.muted },
  between: null,
  not_started: null,
};

function Pill({ text, bg, fg }: { text: string; bg: string; fg: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: 20, padding: '0 6px', marginLeft: 8, borderRadius: 5, backgroundColor: bg, color: fg, fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
      {text}
    </div>
  );
}

function Header({ data, title, subtitle }: { data: WeekOverview; title: string; subtitle: string }) {
  const n = data.matchups.length + data.eliminations.length;
  const state = weekState(data);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: `4px ${PAD_X}px 0` }}>
      <HeaderStrip league={`${data.user.displayName} · ${n} league${n === 1 ? '' : 's'}`} status={`WEEK ${data.week} · ${state.text}`} tone={state.tone} />
      <div style={{ display: 'flex', alignItems: 'center', height: TITLE_H }}>
        <div style={{ fontSize: T.title, fontWeight: 700, color: C.text }}>{title}</div>
        <div style={{ fontSize: T.small, color: C.muted, marginLeft: 12 }}>{subtitle}</div>
      </div>
    </div>
  );
}

function Tile({ label, value, valueColour = C.text, lines }: { label: string; value: string; valueColour?: string; lines: ReactNode[] }) {
  const w = Math.floor((INNER_W - TILE_GAP * 3) / 4);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: w, height: TILE_H, flexShrink: 0, padding: '11px 14px', borderRadius: 10, backgroundColor: C.row, border: `1px solid ${C.divider}` }}>
      <div style={{ fontSize: T.micro, fontWeight: 700, color: C.dim }}>{label}</div>
      <div style={{ fontSize: T.score, fontWeight: 700, color: valueColour, marginTop: 3, whiteSpace: 'nowrap' }}>{value}</div>
      {lines.map((l, i) => (
        <div key={i} style={{ display: 'flex', fontSize: T.micro, color: C.muted, marginTop: i === 0 ? 3 : 1, whiteSpace: 'nowrap' }}>{l}</div>
      ))}
    </div>
  );
}

const pts = (n: number) => n.toFixed(1);
const big = (n: number) => (n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n.toFixed(1));

/** The page's rating strip: how many matchups sit in each band, you-favoured on the left. */
const RATING_ORDER: { key: WinRatingKey; label: string; tone: string; step: number }[] = [
  { key: 'solid_you', label: 'SOLID', tone: C.good, step: 3 },
  { key: 'likely_you', label: 'LIKELY', tone: C.good, step: 2 },
  { key: 'lean_you', label: 'LEAN', tone: C.good, step: 1 },
  { key: 'tossup', label: 'TOSS-UP', tone: C.muted, step: 0 },
  { key: 'lean_them', label: 'LEAN', tone: C.bad, step: 1 },
  { key: 'likely_them', label: 'LIKELY', tone: C.bad, step: 2 },
  { key: 'solid_them', label: 'SOLID', tone: C.bad, step: 3 },
];

function RatingStrip({ ratings, scope }: { ratings: Record<WinRatingKey, number>; scope: string | null }) {
  const gap = 6;
  const w = Math.floor((INNER_W - gap * 6) / 7);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: `0 ${PAD_X}px`, height: RATING_H }}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        {RATING_ORDER.map(r => {
          const n = ratings[r.key] ?? 0;
          return (
            <div key={r.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: w, height: 34, padding: '0 9px', borderRadius: 7, flexShrink: 0, backgroundColor: n ? rgba(r.tone, 0.12 + 0.14 * r.step) : C.rowAlt, border: `1px solid ${C.divider}` }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: n ? C.text : C.dim }}>{r.label}</div>
              <div style={{ fontSize: T.body, fontWeight: 700, color: n ? C.text : C.dim }}>{String(n)}</div>
            </div>
          );
        })}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 5, fontSize: 12, color: C.dim }}>
        <div>← favours you</div>
        {scope ? <div style={{ color: C.muted }}>{scope}</div> : null}
        <div>favours them →</div>
      </div>
    </div>
  );
}

const COL = { league: 286, score: 150, proj: 128, win: 148 } as const;

/** Win chance as a number and a short bar, coloured by which way it leans. */
function WinCell({ p, label }: { p: number; label?: string }) {
  const colour = Math.abs(p - 0.5) < 0.05 ? C.text : p > 0.5 ? C.good : C.bad;
  const barW = 110;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', width: COL.win, flexShrink: 0 }}>
      <div style={{ display: 'flex', alignItems: 'baseline' }}>
        {label ? <div style={{ fontSize: 12, fontWeight: 700, color: C.dim, marginRight: 6 }}>{label}</div> : null}
        <div style={{ fontSize: T.name, fontWeight: 700, color: colour }}>{chanceText(p)}</div>
      </div>
      <div style={{ display: 'flex', width: barW, height: 6, marginTop: 5, borderRadius: 3, overflow: 'hidden', backgroundColor: C.divider }}>
        <div style={{ width: Math.max(2, Math.round(barW * Math.min(1, Math.max(0, p)))), backgroundColor: colour }} />
      </div>
    </div>
  );
}

function MatchupRow({ m, index, week }: { m: WeekMatchup; index: number; week: number }) {
  const pill = STATUS_PILL[m.status];
  const started = m.status !== 'not_started';
  // Coloured by the round's aggregate, which in a two-week round's second week is what decides it.
  const lead = matchupLead(m);
  const mine = !started || Math.abs(lead) < 0.005 ? C.text : lead > 0 ? C.good : C.bad;
  const left = m.status === 'final' ? 'final' : `${m.me.playersRemaining} left vs ${m.opponent.playersRemaining}`;
  const sub = m.note ? `${clip(m.note, 26)} · vs ${clip(m.opponent.name, 12)}` : `vs ${clip(m.opponent.name, 16)} · ${left}`;
  // A two-week round reads as the round: aggregate score and projection, the legs underneath.
  const round = matchupRound(m, week);
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: ROW_H, flexShrink: 0, padding: `0 ${PAD_X}px`, backgroundColor: index % 2 ? C.rowAlt : C.row, borderBottom: `1px solid ${C.divider}` }}>
      <div style={{ display: 'flex', flexDirection: 'column', width: COL.league, flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div style={{ fontSize: T.body + 1, fontWeight: 700, color: C.text, whiteSpace: 'nowrap' }}>{clip(m.leagueName, pill ? 22 : 27)}</div>
          {pill ? <Pill {...pill} /> : null}
        </div>
        <div style={{ fontSize: T.micro - 1, color: C.dim, marginTop: 3, whiteSpace: 'nowrap' }}>{sub}</div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', width: COL.score + COL.proj, flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', width: COL.score, flexShrink: 0, fontSize: T.body + 2, fontWeight: 700 }}>
            <div style={{ color: mine }}>{pts(round.me)}</div>
            <div style={{ color: C.dim, margin: '0 6px' }}>–</div>
            <div style={{ color: C.muted }}>{pts(round.them)}</div>
          </div>
          <div style={{ display: 'flex', width: COL.proj, flexShrink: 0, fontSize: T.small, color: C.muted }}>
            {m.status === 'final' ? '' : `${pts(round.projectedMe)} – ${pts(round.projectedThem)}`}
          </div>
        </div>
        {round.split ? <div style={{ fontSize: 12, color: C.dim, marginTop: 3, whiteSpace: 'nowrap' }}>{round.split}</div> : null}
      </div>
      <WinCell p={m.winProbability} />
    </div>
  );
}

function EliminationRow({ e, index }: { e: WeekElimination; index: number }) {
  const pill = e.eliminated ? { text: 'OUT', bg: C.bad, fg: C.bg } : STATUS_PILL[e.status] ?? { text: 'CHOPPED', bg: C.divider, fg: C.muted };
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: ROW_H, flexShrink: 0, padding: `0 ${PAD_X}px`, backgroundColor: index % 2 ? C.rowAlt : C.row, borderBottom: `1px solid ${C.divider}` }}>
      <div style={{ display: 'flex', flexDirection: 'column', width: COL.league, flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div style={{ fontSize: T.body + 1, fontWeight: 700, color: e.eliminated ? C.muted : C.text, whiteSpace: 'nowrap' }}>{clip(e.leagueName, 22)}</div>
          <Pill {...pill} />
        </div>
        <div style={{ fontSize: T.micro - 1, color: C.dim, marginTop: 3, whiteSpace: 'nowrap' }}>
          {e.eliminated ? 'eliminated' : `lowest of ${e.activeRosters} goes out · ${e.playersRemaining} left`}
        </div>
      </div>
      <div style={{ display: 'flex', width: COL.score, flexShrink: 0, fontSize: T.body + 2, fontWeight: 700, color: C.text }}>{e.eliminated ? '' : pts(e.banked)}</div>
      <div style={{ display: 'flex', width: COL.proj, flexShrink: 0, fontSize: T.small, color: C.muted }}>{e.eliminated || e.status === 'final' ? '' : pts(e.projected)}</div>
      {e.eliminated
        ? <div style={{ display: 'flex', width: COL.win, justifyContent: 'flex-end', fontSize: T.body, color: C.dim }}>—</div>
        : <WinCell p={1 - e.probability} label="SAFE" />}
    </div>
  );
}

function ColumnHeads({ cols }: { cols: [string, number, 'left' | 'right'][] }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: COLS_H, padding: `0 ${PAD_X}px`, fontSize: T.micro, fontWeight: 700, color: C.dim, borderTop: `1px solid ${C.divider}` }}>
      {cols.map(([label, width, align]) => (
        <div key={label} style={{ display: 'flex', width, flexShrink: 0, justifyContent: align === 'left' ? 'flex-start' : 'flex-end' }}>{label}</div>
      ))}
    </div>
  );
}

function GroupTitle({ title, n }: { title: string; n: number }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', height: GROUP_H, flexShrink: 0, padding: `0 ${PAD_X}px 6px`, fontSize: T.micro, fontWeight: 700, color: C.muted, borderBottom: `1px solid ${C.divider}` }}>
      <div>{title.toUpperCase()}</div>
      <div style={{ color: C.dim, marginLeft: 8, fontWeight: 400 }}>{String(n)}</div>
    </div>
  );
}

/** Leagues with no game this week, one short line each, so a bye is never just missing. */
function IdleRows({ idle }: { idle: NonNullable<WeekOverview['idle']> }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <GroupTitle title="No game this week" n={idle.length} />
      {idleInOrder(idle).map(l => (
        <div key={l.leagueId} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: IDLE_ROW_H, flexShrink: 0, padding: `0 ${PAD_X}px`, fontSize: T.small, borderBottom: `1px solid ${C.divider}` }}>
          <div style={{ color: C.muted, fontWeight: 700, whiteSpace: 'nowrap' }}>{clip(l.name.trim(), 34)}</div>
          <div style={{ color: l.kind === 'bye' ? C.good : C.dim, whiteSpace: 'nowrap' }}>{clip(l.label, 40)}</div>
        </div>
      ))}
    </div>
  );
}

export function weekImageHeight(data: Pick<WeekOverview, 'matchups' | 'eliminations' | 'idle'>): number {
  const rating = data.matchups.length ? RATING_H : 0;
  const groups = weekGroups(data);
  const idle = data.idle?.length ?? 0;
  const titles = groupsHeaded(groups, data.idle) ? groups.length * GROUP_H : 0;
  const idleRows = idle ? GROUP_H + idle * IDLE_ROW_H : 0;
  return 4 + HEADER_STRIP_H + TITLE_H + TILE_H + 16 + rating + COLS_H + titles
    + (data.matchups.length + data.eliminations.length) * ROW_H + idleRows + FOOTER_H;
}

export function renderWeekImage(data: WeekOverview): ImageResponse {
  const t = data.totals;
  const lead = t.pointsFor - t.pointsAgainst;
  const decided = t.won + t.lost;
  const groups = weekGroups(data);
  const headed = groupsHeaded(groups, data.idle);
  let index = 0;
  return renderCard(
    <div style={{ display: 'flex', flexDirection: 'column', width: W }}>
      <Header data={data} title="This week" subtitle={headed ? 'by round · closest first' : 'every matchup · closest first'} />
      <div style={{ display: 'flex', justifyContent: 'space-between', padding: `0 ${PAD_X}px 16px` }}>
        <Tile
          label="PROJ. RECORD"
          value={t.matchups ? projectedRecord(t) : '—'}
          lines={[`${t.playoffOnly ? '' : 'across '}${t.matchups} ${t.playoffOnly ? 'playoff game' : 'matchup'}${t.matchups === 1 ? '' : 's'}`, decided ? `${t.won}–${t.lost} decided` : 'none decided yet']}
        />
        <Tile
          label="WINNING NOW"
          value={t.started ? `${t.winningNow} of ${t.started}` : '—'}
          valueColour={!t.started ? C.text : t.winningNow * 2 > t.started ? C.good : t.winningNow * 2 < t.started ? C.bad : C.text}
          lines={['ahead on points', `${t.live} live now`]}
        />
        <Tile
          label="POINTS"
          value={big(t.pointsFor)}
          valueColour={Math.abs(lead) < 0.05 ? C.text : lead > 0 ? C.good : C.bad}
          lines={[`vs ${big(t.pointsAgainst)} against`, `proj ${big(t.projectedFor)}–${big(t.projectedAgainst)}`]}
        />
        <Tile
          label="PLAYERS LEFT"
          value={String(t.playersLeft)}
          lines={[
            `vs ${t.opponentPlayersLeft} for opponents`,
            data.eliminations.length ? `${t.expectedEliminations.toFixed(2)} exp. chops` : 'still to play',
          ]}
        />
      </div>
      {data.matchups.length ? <RatingStrip ratings={t.ratings} scope={headlineScope(t)} /> : null}
      <ColumnHeads cols={[['LEAGUE', COL.league, 'left'], ['SCORE', COL.score, 'left'], ['PROJECTED', COL.proj, 'left'], ['WIN', COL.win, 'right']]} />
      {groups.map(g => (
        <div key={g.section} style={{ display: 'flex', flexDirection: 'column' }}>
          {headed ? <GroupTitle title={g.title} n={g.matchups.length + g.eliminations.length} /> : null}
          {g.matchups.map(m => <MatchupRow key={m.leagueId} m={m} index={index++} week={data.week} />)}
          {g.eliminations.map(e => <EliminationRow key={e.leagueId} e={e} index={index++} />)}
        </div>
      ))}
      {data.idle?.length ? <IdleRows idle={data.idle} /> : null}
      <Footer
        left={<div>win % from the This Week model · SAFE = not the lowest score</div>}
        note={data.skipped.length ? `${data.skipped.length} skipped` : undefined}
      />
    </div>,
    weekImageHeight(data),
  );
}

// ---------------------------------------------------------------------------------------------
// Rooting interest
// ---------------------------------------------------------------------------------------------

const R_ROW_H = 52;
const R = { name: 300, leagues: 130, points: 140, swing: 142 } as const;

const STATE_TEXT: Record<WeekRootingRow['gameState'], string> = { pre: 'yet to play', in: 'playing now', post: 'done', unknown: '' };

function RootingRow({ r, index, against }: { r: WeekRootingRow; index: number; against: boolean }) {
  const meta = [r.position, r.team, STATE_TEXT[r.gameState]].filter(Boolean).join(' · ');
  const swing = `${r.netSwing > 0 ? '+' : '−'}${Math.abs(r.netSwing).toFixed(2)}`;
  const toCome = against ? r.againstPoints : r.forPoints;
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: R_ROW_H, flexShrink: 0, padding: `0 ${PAD_X}px`, backgroundColor: index % 2 ? C.rowAlt : C.row, borderBottom: `1px solid ${C.divider}` }}>
      <div style={{ display: 'flex', flexDirection: 'column', width: R.name, flexShrink: 0 }}>
        <div style={{ fontSize: T.body + 1, fontWeight: 700, color: C.text, whiteSpace: 'nowrap' }}>{clip(r.name, 26)}</div>
        <div style={{ fontSize: T.micro - 1, color: r.gameState === 'in' ? C.live : C.dim, marginTop: 2, whiteSpace: 'nowrap' }}>{meta}</div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', width: R.leagues, flexShrink: 0 }}>
        <div style={{ fontSize: T.body, fontWeight: 700, color: C.text }}>{`${r.netLeagues > 0 ? '+' : r.netLeagues < 0 ? '−' : ''}${Math.abs(r.netLeagues)} net`}</div>
        <div style={{ fontSize: T.micro - 1, color: C.dim, marginTop: 2 }}>{`${r.forLeagues} for · ${r.againstLeagues} against`}</div>
      </div>
      <div style={{ display: 'flex', width: R.points, flexShrink: 0, fontSize: T.small, color: C.muted }}>{`${pts(toCome)} pts to come`}</div>
      <div style={{ display: 'flex', width: R.swing, flexShrink: 0, justifyContent: 'flex-end', fontSize: T.name, fontWeight: 700, color: against ? C.bad : C.good }}>{swing}</div>
    </div>
  );
}

function Section({ title, colour, rows, against, empty }: { title: string; colour: string; rows: WeekRootingRow[]; against: boolean; empty: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', height: SECTION_H, padding: `0 ${PAD_X}px 8px`, fontSize: T.small, fontWeight: 700, color: colour }}>{title}</div>
      {rows.length
        ? rows.map((r, i) => <RootingRow key={`${r.name}-${i}`} r={r} index={i} against={against} />)
        : <div style={{ display: 'flex', alignItems: 'center', height: R_ROW_H, padding: `0 ${PAD_X}px`, fontSize: T.small, color: C.dim }}>{empty}</div>}
    </div>
  );
}

export function rootingImageHeight(data: Pick<WeekOverview, 'rootFor' | 'rootAgainst'>): number {
  const rows = Math.max(1, data.rootFor.length) + Math.max(1, data.rootAgainst.length);
  return 4 + HEADER_STRIP_H + TITLE_H + COLS_H + 2 * SECTION_H + rows * R_ROW_H + FOOTER_H;
}

export function renderRootingImage(data: WeekOverview): ImageResponse {
  return renderCard(
    <div style={{ display: 'flex', flexDirection: 'column', width: W }}>
      <Header data={data} title="Rooting interest" subtitle="players still to play · biggest stake first" />
      <ColumnHeads cols={[['PLAYER', R.name, 'left'], ['LEAGUES', R.leagues, 'left'], ['STILL TO COME', R.points, 'left'], ['WINS AT STAKE', R.swing, 'right']]} />
      <Section title="ROOT FOR" colour={C.good} rows={data.rootFor} against={false} empty="Nobody left to cheer for this week." />
      <Section title="ROOT AGAINST" colour={C.bad} rows={data.rootAgainst} against empty="Nobody left to root against this week." />
      <Footer left={<div>wins at stake = expected wins riding on him, netted across head-to-head leagues</div>} />
    </div>,
    rootingImageHeight(data),
  );
}
