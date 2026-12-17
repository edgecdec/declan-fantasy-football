import type { ImageResponse } from 'next/og';
import type { ChopResponse, ChopTeam } from '@/lib/betting/chopTypes';
import {
  chopCell, chopColumns, chopFooter, chopHeadline, isResult, meLine, pointsText, stateLabel,
} from '@/lib/betting/chopText';
import {
  C, CARD_W, FOOTER_H, Footer, HEADER_STRIP_H, HeaderStrip, INNER_W, PAD_X, T, clip, renderCard, type StatusTone,
} from '@/lib/betting/imageKit';

/**
 * /chop as a picture: every roster still in, most likely chop first, with this week's score, its
 * expected final and the players still to play; then the week after's chop and the title.
 *
 * Same card system as /playoffs and /week. The chop chance is tinted red and the title green, so the
 * two directions never read as one scale. The roster on the block and the bubble above it carry a
 * pill, and the caller's own row is outlined.
 */

const W = CARD_W;
const TITLE_H = 54;
const ME_H = 26;
const COLS_H = 34;
const ROW_H = 52;
const CHOPPED_H = 34;
const NAME_W = 250;
const NUM_W = 76;
const LEFT_W = 56;
const AMBER = '#f5b942';

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a.toFixed(3)})`;
};

function tint(key: 'pChop' | 'pChopNext' | 'win', p: number | null): string {
  if (p === null || p < 0.005) return 'transparent';
  return rgba(key === 'win' ? C.good : C.bad, 0.08 + 0.55 * Math.min(1, p));
}

const PILL: Record<NonNullable<ChopTeam['tag']>, { text: string; bg: string }> = {
  block: { text: 'ON THE BLOCK', bg: C.bad },
  bubble: { text: 'BUBBLE', bg: AMBER },
  chopped: { text: 'CHOPPED', bg: C.bad },
};

/** The score columns: this week live, or a past week's final, or a later week's projection alone. */
export function chopScoreColumns(body: ChopResponse): ('banked' | 'projected' | 'left')[] {
  if (isResult(body)) return ['banked'];
  if (body.state === 'upcoming') return ['projected'];
  return ['banked', 'projected', 'left'];
}

const SCORE_LABEL = { banked: 'LIVE', projected: 'PROJ', left: 'LEFT' } as const;

function scoreCell(t: ChopTeam, key: 'banked' | 'projected' | 'left'): string {
  if (key === 'left') return `${t.playersLeft}/${t.playersTotal}`;
  return pointsText(t[key]);
}

export function chopImageHeight(body: ChopResponse): number {
  return 4 + HEADER_STRIP_H + TITLE_H + (meLine(body) ? ME_H : 0) + COLS_H + body.teams.length * ROW_H
    + (body.chopped.length ? CHOPPED_H : 0) + FOOTER_H;
}

function statusTone(body: ChopResponse): StatusTone {
  if (isResult(body) || body.state === 'final') return 'final';
  return body.state === 'live' ? 'live' : 'upcoming';
}

export function renderChopImage(body: ChopResponse): ImageResponse {
  const scores = chopScoreColumns(body);
  const pcts = chopColumns(body);
  const scoreW = (k: 'banked' | 'projected' | 'left') => (k === 'left' ? LEFT_W : NUM_W);
  const used = NAME_W + scores.reduce((s, k) => s + scoreW(k), 0);
  const cw = Math.floor((INNER_W - used) / Math.max(1, pcts.length));
  const me = meLine(body);
  const last = body.chopped[0];

  return renderCard(
    <div style={{ display: 'flex', flexDirection: 'column', width: W }}>
      <div style={{ display: 'flex', flexDirection: 'column', padding: `4px ${PAD_X}px 0` }}>
        <HeaderStrip
          league={body.league.name}
          status={`WEEK ${body.week} · ${stateLabel(body)} · ${body.alive} OF ${body.teamsTotal} ${isResult(body) ? 'PLAYED' : 'LEFT'}`}
          tone={statusTone(body)}
        />
        <div style={{ display: 'flex', alignItems: 'center', height: TITLE_H }}>
          <div style={{ fontSize: T.title, fontWeight: 700, color: C.text }}>Chop watch</div>
          <div style={{ fontSize: T.small, color: C.muted, marginLeft: 12, whiteSpace: 'nowrap' }}>{clip(chopHeadline(body), 60)}</div>
        </div>
        {me ? (
          <div style={{ display: 'flex', alignItems: 'center', height: ME_H, fontSize: T.small, fontWeight: 700, color: body.me?.alive ? C.upcoming : C.muted }}>{me}</div>
        ) : null}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', height: COLS_H, padding: `0 ${PAD_X}px`, fontSize: T.micro, fontWeight: 700, color: C.dim, borderTop: `1px solid ${C.divider}` }}>
        <div style={{ display: 'flex', width: NAME_W, flexShrink: 0, paddingLeft: 24 }}>TEAM</div>
        {scores.map(k => (
          <div key={k} style={{ display: 'flex', width: scoreW(k), flexShrink: 0, justifyContent: 'center' }}>{isResult(body) ? 'SCORE' : SCORE_LABEL[k]}</div>
        ))}
        {pcts.map(c => (
          <div key={c.key} style={{ display: 'flex', width: cw, flexShrink: 0, justifyContent: 'center', whiteSpace: 'nowrap' }}>{c.label}</div>
        ))}
      </div>
      {body.teams.map((t, i) => {
        const mine = body.me?.rosterId === t.rosterId;
        const pill = t.tag ? PILL[t.tag] : null;
        return (
          <div key={t.rosterId} style={{ display: 'flex', alignItems: 'center', height: ROW_H, flexShrink: 0, padding: `0 ${PAD_X - (mine ? 3 : 0)}px`, backgroundColor: mine ? rgba(C.upcoming, 0.14) : i % 2 ? C.rowAlt : C.row, borderLeft: mine ? `3px solid ${C.upcoming}` : 'none', borderBottom: `1px solid ${C.divider}` }}>
            <div style={{ display: 'flex', alignItems: 'center', width: NAME_W, flexShrink: 0 }}>
              <div style={{ width: 24, fontSize: T.micro, fontWeight: 700, color: C.dim }}>{String(i + 1)}</div>
              <div style={{ fontSize: T.body, fontWeight: 700, color: C.text, whiteSpace: 'nowrap' }}>{clip(t.name, pill ? 13 : 21)}</div>
              {pill ? (
                <div style={{ display: 'flex', alignItems: 'center', height: 20, padding: '0 6px', marginLeft: 8, borderRadius: 5, backgroundColor: pill.bg, color: C.bg, fontSize: 11, fontWeight: 700, flexShrink: 0 }}>{pill.text}</div>
              ) : null}
            </div>
            {scores.map(k => (
              <div key={k} style={{ display: 'flex', justifyContent: 'center', width: scoreW(k), flexShrink: 0, fontSize: k === 'left' ? T.small : T.body, fontWeight: k === 'projected' || isResult(body) ? 700 : 400, color: k === 'left' ? C.muted : C.text }}>
                {scoreCell(t, k)}
              </div>
            ))}
            {pcts.map(c => (
              <div key={c.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: cw - 6, height: ROW_H - 14, margin: '0 3px', flexShrink: 0, borderRadius: 6, backgroundColor: tint(c.key, t[c.key]), fontSize: T.body + 1, fontWeight: 700, color: (t[c.key] ?? 0) < 0.005 ? C.dim : C.text }}>
                {chopCell(body, t, c.key)}
              </div>
            ))}
          </div>
        );
      })}
      {last ? (
        <div style={{ display: 'flex', alignItems: 'center', height: CHOPPED_H, padding: `0 ${PAD_X}px`, fontSize: T.micro, color: C.dim }}>
          <div style={{ fontWeight: 700, marginRight: 8 }}>{`CHOPPED SO FAR · ${body.chopped.length}`}</div>
          <div style={{ color: C.muted, whiteSpace: 'nowrap' }}>
            {clip(`last: ${last.name}, week ${last.week}${last.points !== null ? ` with ${pointsText(last.points)}` : ''}`, 60)}
          </div>
        </div>
      ) : null}
      <Footer left={<div>{chopFooter(body)}</div>} note={body.bestBall ? 'best ball' : undefined} />
    </div>,
    chopImageHeight(body),
  );
}
