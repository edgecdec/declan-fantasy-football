import type { ImageResponse } from 'next/og';
import type { ReactNode } from 'react';
import {
  C, CARD_W, FOOTER_H, Footer, HEADER_STRIP_H, HeaderStrip, INNER_W, PAD_X, T, clip, renderCard,
} from '@/lib/betting/imageKit';
import { LuckBar, signedLuck } from '@/lib/betting/luckImage';
import { pctText } from '@/lib/betting/playoffOdds';
import {
  STAGE_KEYS, stageCell, stageProven, type LuckOverview, type LuckOverviewLeague, type PlayoffsOverview,
  type PlayoffsOverviewLeague, type Stages,
} from '@/lib/betting/userOverviewMath';

/**
 * The all-leagues /playoffs and /luck as pictures, in the same card system as the single-league
 * cards: header strip, one row per league, then a strip of summary tiles that put the manager's
 * totals beside an average team's in the same leagues.
 *
 * The playoff rows reuse /playoffs' tinted cells (green deepening with the chance, empty when it is
 * negligible) and the luck rows reuse /luck's diverging bar, so a reader who knows those cards reads
 * these without a legend.
 */

const W = CARD_W;
const TITLE_H = 54;
const COLS_H = 34;
const ROW_H = 56;
const SECTION_H = 44;
const TILE_H = 122;
const TILE_GAP = 12;
const TILES_PAD = 18;

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a.toFixed(3)})`;
};

/** As on /playoffs: below half a percent a chance is printed "<1" and not coloured. */
const NEGLIGIBLE = 0.005;
function cellTint(p: number): string {
  if (p < NEGLIGIBLE) return 'transparent';
  return rgba(C.good, 0.08 + 0.55 * Math.min(1, p));
}

/** A signed difference with a true minus, coloured by which way it points. */
function signedText(n: number, digits: number): { text: string; colour: string } {
  const zero = Math.abs(n) < 0.5 * 10 ** -digits;
  return {
    text: zero ? (0).toFixed(digits) : `${n > 0 ? '+' : '−'}${Math.abs(n).toFixed(digits)}`,
    colour: zero ? C.muted : n > 0 ? C.good : C.bad,
  };
}

function Pill({ text, bg, fg = C.bg }: { text: string; bg: string; fg?: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: 20, padding: '0 6px', marginLeft: 8, borderRadius: 5, backgroundColor: bg, color: fg, fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
      {text}
    </div>
  );
}

function Header({ who, season, count, title, subtitle }: { who: string; season: string; count: number; title: string; subtitle: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: `4px ${PAD_X}px 0` }}>
      <HeaderStrip league={`${who} · ${count} league${count === 1 ? '' : 's'}`} status={`${season} SEASON`} tone="neutral" />
      <div style={{ display: 'flex', alignItems: 'center', height: TITLE_H }}>
        <div style={{ fontSize: T.title, fontWeight: 700, color: C.text }}>{title}</div>
        <div style={{ fontSize: T.small, color: C.muted, marginLeft: 12 }}>{subtitle}</div>
      </div>
    </div>
  );
}

/** One summary tile: what it is, the big number, then how it compares. */
function Tile({ label, value, valueColour = C.text, lines }: { label: string; value: string; valueColour?: string; lines: ReactNode[] }) {
  const w = Math.floor((INNER_W - TILE_GAP * 3) / 4);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: w, height: TILE_H, flexShrink: 0, padding: '12px 14px', borderRadius: 10, backgroundColor: C.row, border: `1px solid ${C.divider}` }}>
      <div style={{ fontSize: T.micro, fontWeight: 700, color: C.dim }}>{label}</div>
      <div style={{ fontSize: T.score, fontWeight: 700, color: valueColour, marginTop: 4 }}>{value}</div>
      {lines.map((l, i) => (
        <div key={i} style={{ display: 'flex', fontSize: T.micro, color: C.muted, marginTop: i === 0 ? 4 : 2, whiteSpace: 'nowrap' }}>{l}</div>
      ))}
    </div>
  );
}

function Tiles({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: `0 ${PAD_X}px ${TILES_PAD}px` }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', height: SECTION_H, paddingBottom: 10, fontSize: T.small, fontWeight: 700, color: C.muted }}>{heading}</div>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>{children}</div>
    </div>
  );
}

const tilesHeight = SECTION_H + TILE_H + TILES_PAD;

// ---------------------------------------------------------------------------------------------
// Playoffs
// ---------------------------------------------------------------------------------------------

const P_NAME_W = 280;
const STAGE_LABEL: Record<keyof Stages, string> = { playoffs: 'PLAYOFFS', semis: 'SEMIS', final: 'FINAL', title: 'TITLE' };

/** Where a league stands, as a pill beside its name. Only facts: a proven mark or the bracket itself. */
export function leaguePill(l: PlayoffsOverviewLeague): { text: string; bg: string; fg?: string } | null {
  if (l.phase === 'final') return l.me.title >= 1 ? { text: 'CHAMP', bg: C.good } : { text: 'DONE', bg: C.divider, fg: C.muted };
  if (l.phase === 'bracket') return l.alive ? { text: 'ALIVE', bg: C.live } : { text: 'OUT', bg: C.bad };
  if (l.phase === 'guillotine') return l.alive ? { text: 'ALIVE', bg: C.live } : { text: l.choppedWeek ? `CHOPPED WK${l.choppedWeek}` : 'CHOPPED', bg: C.bad };
  if (l.status === 'bye') return { text: 'BYE', bg: C.good };
  if (l.status === 'in') return { text: 'IN', bg: C.good };
  if (l.status === 'out') return { text: 'OUT', bg: C.bad };
  return null;
}

/** The muted line under a league's name. */
export function leagueSubline(l: PlayoffsOverviewLeague): string {
  if (l.phase === 'guillotine') return guillotineSubline(l);
  const field = `${l.playoffTeams} of ${l.teamCount} make it`;
  if (l.phase === 'final') return `season over · ${field}`;
  if (l.phase === 'bracket') return `playoffs under way · ${field}`;
  return l.record ? `${l.record} · ${field}` : field;
}

/**
 * A guillotine league's line: how many are left and, while this manager is alive, the chance of
 * surviving the next chops and of winning. Two weeks at most, so the line fits under the name.
 */
export function guillotineSubline(l: PlayoffsOverviewLeague): string {
  const left = `${l.left ?? l.playoffTeams} of ${l.teamCount} left`;
  if (!l.alive) return `guillotine · ${left}`;
  const rungs = l.survival ?? [];
  const shown = rungs.length > 3 ? [...rungs.slice(0, 2), rungs[rungs.length - 1]] : rungs;
  return [left, ...shown.map(r => `${r.label} ${pctText(r.p)}`)].join(' · ');
}

function PlayoffRow({ l, index, cw }: { l: PlayoffsOverviewLeague; index: number; cw: number }) {
  const pill = leaguePill(l);
  const dead = (l.phase === 'regular' && l.status === 'out') || ((l.phase === 'bracket' || l.phase === 'guillotine') && !l.alive) || (l.phase === 'final' && l.me.title < 1);
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: ROW_H, flexShrink: 0, padding: `0 ${PAD_X}px`, backgroundColor: index % 2 ? C.rowAlt : C.row, borderBottom: `1px solid ${C.divider}` }}>
      <div style={{ display: 'flex', flexDirection: 'column', width: P_NAME_W, flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div style={{ fontSize: T.body + 1, fontWeight: 700, color: dead ? C.muted : C.text, whiteSpace: 'nowrap' }}>{clip(l.name, pill ? (pill.text.length > 6 ? 15 : 22) : 27)}</div>
          {pill ? <Pill {...pill} /> : null}
        </div>
        <div style={{ fontSize: T.micro - 1, color: C.dim, marginTop: 3, whiteSpace: 'nowrap' }}>{leagueSubline(l)}</div>
      </div>
      {STAGE_KEYS.map(k => {
        const p = l.me[k];
        const proven = stageProven(l, k);
        return (
          <div key={k} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: cw - 6, height: ROW_H - 16, margin: '0 3px', flexShrink: 0, borderRadius: 6, backgroundColor: proven === 'no' ? 'transparent' : cellTint(proven === 'yes' ? 1 : p), fontSize: T.body + 1, fontWeight: 700, color: proven === 'no' || (proven !== 'yes' && p < NEGLIGIBLE) ? C.dim : C.text }}>
            {stageCell(l, k)}
          </div>
        );
      })}
    </div>
  );
}

export function playoffsOverviewImageHeight(leagues: number): number {
  return 4 + HEADER_STRIP_H + TITLE_H + COLS_H + leagues * ROW_H + tilesHeight + FOOTER_H;
}

export function renderPlayoffsOverviewImage(data: PlayoffsOverview): ImageResponse {
  const cw = Math.floor((INNER_W - P_NAME_W) / STAGE_KEYS.length);
  const { me, avg } = data.totals;
  const skipped = data.skipped.length;
  return renderCard(
    <div style={{ display: 'flex', flexDirection: 'column', width: W }}>
      <Header who={data.user.displayName} season={data.season} count={data.leagues.length} title="Playoff odds" subtitle="every league · best title chance first" />
      <div style={{ display: 'flex', alignItems: 'center', height: COLS_H, padding: `0 ${PAD_X}px`, fontSize: T.micro, fontWeight: 700, color: C.dim, borderTop: `1px solid ${C.divider}` }}>
        <div style={{ display: 'flex', width: P_NAME_W, flexShrink: 0 }}>LEAGUE</div>
        {STAGE_KEYS.map(k => (
          <div key={k} style={{ display: 'flex', width: cw, flexShrink: 0, justifyContent: 'center' }}>{STAGE_LABEL[k]}</div>
        ))}
      </div>
      {data.leagues.map((l, i) => <PlayoffRow key={l.leagueId} l={l} index={i} cw={cw} />)}
      <Tiles heading="Expected teams at each stage — you vs an average manager in the same leagues">
        {STAGE_KEYS.map(k => {
          const d = signedText(me[k] - avg[k], 2);
          const ratio = avg[k] > 0 ? `${(me[k] / avg[k]).toFixed(2)}×` : '—';
          return (
            <Tile
              key={k}
              label={STAGE_LABEL[k]}
              value={me[k].toFixed(2)}
              lines={[
                <div key="a">{`average ${avg[k].toFixed(2)}`}</div>,
                <div key="d" style={{ display: 'flex' }}>
                  <div style={{ color: d.colour, fontWeight: 700 }}>{d.text}</div>
                  <div style={{ marginLeft: 8 }}>{ratio}</div>
                </div>,
              ]}
            />
          );
        })}
      </Tiles>
      <Footer
        left={<div>average = playoff slots ÷ teams in each league · 1 ÷ teams for the title</div>}
        note={skipped ? `${skipped} skipped` : undefined}
      />
    </div>,
    playoffsOverviewImageHeight(data.leagues.length),
  );
}

// ---------------------------------------------------------------------------------------------
// Luck
// ---------------------------------------------------------------------------------------------

/** Column widths, left to right; they sum to the inner width. The bar is /luck's own, 180 wide. */
const L = { rank: 32, name: 280, w: 60, xw: 74, bar: 180, luck: 86 } as const;

const wins = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** As /luck: the biggest gap fills its half, but never less than one win. */
export function overviewLuckScale(leagues: LuckOverviewLeague[]): number {
  return Math.max(1, ...leagues.map(l => Math.abs(l.luck)));
}

function LuckRow({ l, index, scale }: { l: LuckOverviewLeague; index: number; scale: number }) {
  const num = (text: string, width: number, colour: string = C.text, size: number = T.name) => (
    <div style={{ display: 'flex', width, flexShrink: 0, justifyContent: 'flex-end', fontSize: size, fontWeight: 700, color: colour }}>{text}</div>
  );
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: ROW_H, flexShrink: 0, padding: `0 ${PAD_X}px`, backgroundColor: index % 2 ? C.rowAlt : C.row, borderBottom: `1px solid ${C.divider}` }}>
      <div style={{ display: 'flex', width: L.rank, flexShrink: 0, fontSize: T.small, fontWeight: 700, color: C.dim }}>{String(index + 1)}</div>
      <div style={{ display: 'flex', flexDirection: 'column', width: L.name, flexShrink: 0 }}>
        <div style={{ fontSize: T.body + 1, fontWeight: 700, color: C.text, whiteSpace: 'nowrap' }}>{clip(l.name, 27)}</div>
        <div style={{ fontSize: T.micro - 1, color: C.dim, marginTop: 3, whiteSpace: 'nowrap' }}>
          {`#${l.xwRank} of ${l.teamCount} by xW · ${l.weeksCounted} wk${l.weeksCounted === 1 ? '' : 's'}`}
        </div>
      </div>
      {num(wins(l.actualWins), L.w)}
      {num(l.expectedWins.toFixed(2), L.xw, C.muted, T.body)}
      <LuckBar luck={l.luck} scale={scale} />
      {num(signedLuck(l.luck), L.luck, Math.abs(l.luck) < 0.005 ? C.muted : l.luck > 0 ? C.good : C.bad)}
    </div>
  );
}

export function luckOverviewImageHeight(leagues: number): number {
  return 4 + HEADER_STRIP_H + TITLE_H + COLS_H + leagues * ROW_H + tilesHeight + FOOTER_H;
}

export function renderLuckOverviewImage(data: LuckOverview): ImageResponse {
  const scale = overviewLuckScale(data.leagues);
  const t = data.totals;
  const luck = signedText(t.luck, 1);
  const skill = signedText(t.expectedWins - t.avgWins, 1);
  const edge = signedText(t.actualWins - t.avgWins, 1);
  const head = (label: string, width: number, align: 'left' | 'right' | 'center' = 'right') => (
    <div style={{ display: 'flex', width, flexShrink: 0, justifyContent: align === 'left' ? 'flex-start' : align === 'center' ? 'center' : 'flex-end' }}>{label}</div>
  );
  const skipped = data.skipped.length;
  return renderCard(
    <div style={{ display: 'flex', flexDirection: 'column', width: W }}>
      <Header who={data.user.displayName} season={data.season} count={data.leagues.length} title="Luck" subtitle="every league · luckiest first" />
      <div style={{ display: 'flex', alignItems: 'center', height: COLS_H, padding: `0 ${PAD_X}px`, fontSize: T.micro, fontWeight: 700, color: C.dim, borderTop: `1px solid ${C.divider}` }}>
        {head('#', L.rank, 'left')}
        {head('LEAGUE', L.name, 'left')}
        {head('W', L.w)}
        {head('xW', L.xw)}
        {head('', L.bar, 'center')}
        {head('LUCK', L.luck)}
      </div>
      {data.leagues.map((l, i) => <LuckRow key={l.leagueId} l={l} index={i} scale={scale} />)}
      <Tiles heading="All leagues together — you vs an average manager in the same leagues">
        <Tile label="WINS" value={wins(Math.round(t.actualWins * 10) / 10)} lines={[`expected ${t.expectedWins.toFixed(1)}`, `average ${t.avgWins.toFixed(1)}`]} />
        <Tile label="LUCK" value={luck.text} valueColour={luck.colour} lines={['wins − xW', 'from the schedule']} />
        <Tile label="SKILL" value={skill.text} valueColour={skill.colour} lines={['xW − average', 'from your scores']} />
        <Tile label="VS AVERAGE" value={edge.text} valueColour={edge.colour} lines={['wins − average', '= luck + skill']} />
      </Tiles>
      <Footer
        left={<div>xW = expected wins vs a random opponent each week · median games count</div>}
        note={skipped ? `${skipped} skipped` : undefined}
      />
    </div>,
    luckOverviewImageHeight(data.leagues.length),
  );
}
