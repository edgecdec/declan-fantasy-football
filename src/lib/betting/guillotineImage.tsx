import type { ImageResponse } from 'next/og';
import { pctText, type GuillotineResponse, type GuillotineTeam } from '@/lib/betting/playoffOdds';
import {
  C, CARD_W, FOOTER_H, Footer, HEADER_STRIP_H, HeaderStrip, INNER_W, PAD_X, T, clip, renderCard,
} from '@/lib/betting/imageKit';

/**
 * /playoffs for a guillotine league as a picture: each alive roster's chance of surviving each
 * remaining chop and of being the last one left, then the rosters already chopped, at zero.
 *
 * Same card system and tinted cells as the playoff-odds card, so it reads without a legend. Fixed at
 * the card's width: a long season's early weeks would need more columns than fit, so the card shows
 * the next few chops and WIN, never a squeezed or scrolling row.
 */

const W = CARD_W;
const TITLE_H = 54;
const COLS_H = 34;
const ROW_H = 54;
const CHOPPED_ROW_H = 38;
const SECTION_H = 30;
const NAME_W = 250;
const PROJ_W = 96;
/** Week columns shown before WIN. */
const MAX_WEEK_COLS = 5;

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a.toFixed(3)})`;
};

const NEGLIGIBLE = 0.005;

function cellTint(p: number): string {
  if (p < NEGLIGIBLE) return 'transparent';
  return rgba(C.good, 0.08 + 0.55 * Math.min(1, p));
}

/** The columns the card has room for: the next chops, then WIN. Indexes are into `survive`. */
export function guillotineCardColumns(data: Pick<GuillotineResponse, 'columns'>): { index: number; label: string }[] {
  const cols = data.columns.map((c, index) => ({ index, label: c.label }));
  if (cols.length <= MAX_WEEK_COLS + 1) return cols;
  return [...cols.slice(0, MAX_WEEK_COLS), cols[cols.length - 1]];
}

/** A cell's text: a chopped roster is a proven zero, a decided rung a proven 100. */
export function guillotineCell(t: GuillotineTeam, index: number): string {
  return pctText(t.survive[index] ?? 0, !t.alive ? 'no' : t.sure[index] ? 'yes' : null);
}

/** Expected score this week, to the point for a normal league and to the whole point for a huge one. */
export function projectedText(p: number | null): string {
  if (p === null) return '';
  return p >= 1000 ? p.toFixed(0) : p.toFixed(1);
}

function AliveRow({ t, index, cols, cw }: { t: GuillotineTeam; index: number; cols: { index: number; label: string }[]; cw: number }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: ROW_H, flexShrink: 0, padding: `0 ${PAD_X}px`, backgroundColor: index % 2 ? C.rowAlt : C.row, borderBottom: `1px solid ${C.divider}` }}>
      <div style={{ display: 'flex', alignItems: 'center', width: NAME_W, flexShrink: 0 }}>
        <div style={{ width: 24, fontSize: T.micro, fontWeight: 700, color: C.dim }}>{String(index + 1)}</div>
        <div style={{ fontSize: T.body + 1, fontWeight: 700, color: C.text, whiteSpace: 'nowrap' }}>{clip(t.name, 19)}</div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: PROJ_W, flexShrink: 0 }}>
        <div style={{ fontSize: T.body, fontWeight: 700, color: C.text }}>{projectedText(t.projected)}</div>
        {t.banked ? <div style={{ fontSize: T.micro - 2, color: C.dim, marginTop: 2 }}>{`${projectedText(t.banked)} in`}</div> : null}
      </div>
      {cols.map(c => {
        const p = t.survive[c.index] ?? 0;
        const sure = t.sure[c.index] === true;
        return (
          <div key={c.index} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: cw - 6, height: ROW_H - 14, margin: '0 3px', flexShrink: 0, borderRadius: 6, backgroundColor: cellTint(sure ? 1 : p), fontSize: T.body + 1, fontWeight: 700, color: !sure && p < NEGLIGIBLE ? C.dim : C.text }}>
            {guillotineCell(t, c.index)}
          </div>
        );
      })}
    </div>
  );
}

function ChoppedRow({ t, cols, cw }: { t: GuillotineTeam; cols: { index: number; label: string }[]; cw: number }) {
  const detail = `WK${t.choppedWeek}${t.choppedPoints !== null ? ` · ${projectedText(t.choppedPoints)}` : ''}`;
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: CHOPPED_ROW_H, flexShrink: 0, padding: `0 ${PAD_X}px`, borderBottom: `1px solid ${C.divider}` }}>
      <div style={{ display: 'flex', alignItems: 'center', width: NAME_W, flexShrink: 0, paddingLeft: 24 }}>
        <div style={{ fontSize: T.small, fontWeight: 700, color: C.muted, whiteSpace: 'nowrap' }}>{clip(t.name, 20)}</div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'center', width: PROJ_W, flexShrink: 0, fontSize: T.micro - 1, color: C.bad, fontWeight: 700, whiteSpace: 'nowrap' }}>{detail}</div>
      {cols.map(c => (
        <div key={c.index} style={{ display: 'flex', justifyContent: 'center', width: cw, flexShrink: 0, fontSize: T.small, fontWeight: 700, color: C.dim }}>
          {guillotineCell(t, c.index)}
        </div>
      ))}
    </div>
  );
}

export function guillotineImageHeight(data: Pick<GuillotineResponse, 'teams'>): number {
  const alive = data.teams.filter(t => t.alive).length;
  const chopped = data.teams.length - alive;
  return 4 + HEADER_STRIP_H + TITLE_H + COLS_H + alive * ROW_H + (chopped ? SECTION_H + chopped * CHOPPED_ROW_H : 0) + FOOTER_H;
}

export function renderGuillotineImage(data: GuillotineResponse): ImageResponse {
  const cols = guillotineCardColumns(data);
  const cw = Math.floor((INNER_W - NAME_W - PROJ_W) / Math.max(1, cols.length));
  const alive = data.teams.filter(t => t.alive);
  const chopped = data.teams.filter(t => !t.alive);
  const hidden = data.columns.length - cols.length;
  const chops = data.columns.length;

  return renderCard(
    <div style={{ display: 'flex', flexDirection: 'column', width: W }}>
      <div style={{ display: 'flex', flexDirection: 'column', padding: `4px ${PAD_X}px 0` }}>
        <HeaderStrip league={data.league.name} status={`WEEK ${data.currentWeek} · ${data.alive} OF ${data.teamsTotal} LEFT`} tone="neutral" />
        <div style={{ display: 'flex', alignItems: 'center', height: TITLE_H }}>
          <div style={{ fontSize: T.title, fontWeight: 700, color: C.text }}>Survival odds</div>
          <div style={{ fontSize: T.small, color: C.muted, marginLeft: 12 }}>
            {`lowest score is chopped · ${chops} chop${chops === 1 ? '' : 's'} left · final week ${data.lastWeek}`}
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', height: COLS_H, padding: `0 ${PAD_X}px`, fontSize: T.micro, fontWeight: 700, color: C.dim, borderTop: `1px solid ${C.divider}` }}>
        <div style={{ display: 'flex', width: NAME_W, flexShrink: 0, paddingLeft: 24 }}>TEAM</div>
        <div style={{ display: 'flex', width: PROJ_W, flexShrink: 0, justifyContent: 'center' }}>{`WK${data.currentWeek} PROJ`}</div>
        {cols.map(c => (
          <div key={c.index} style={{ display: 'flex', width: cw, flexShrink: 0, justifyContent: 'center' }}>{c.label}</div>
        ))}
      </div>
      {alive.map((t, i) => <AliveRow key={t.rosterId} t={t} index={i} cols={cols} cw={cw} />)}
      {chopped.length ? (
        <div style={{ display: 'flex', alignItems: 'flex-end', height: SECTION_H, padding: `0 ${PAD_X}px 6px`, fontSize: T.micro, fontWeight: 700, color: C.dim }}>
          {`CHOPPED · ${chopped.length}`}
        </div>
      ) : null}
      {chopped.map(t => <ChoppedRow key={t.rosterId} t={t} cols={cols} cw={cw} />)}
      <Footer
        left={<div>{`${data.sims.toLocaleString('en-US')} sims · survive each chop, then WIN${hidden > 0 ? ` · ${hidden} later week${hidden === 1 ? '' : 's'} not shown` : ''}`}</div>}
        note={data.bestBall ? 'best ball' : undefined}
      />
    </div>,
    guillotineImageHeight(data),
  );
}
