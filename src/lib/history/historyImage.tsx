import type { ImageResponse } from 'next/og';
import {
  Avatar, C, CARD_W, FOOTER_H, Footer, HEADER_STRIP_H, HeaderStrip, INNER_W, ManagerName, PAD_X, StatusPill, T, clip, renderCard,
} from '@/lib/betting/imageKit';
import { avatarUrl } from '@/lib/betting/imageAssets';
import { ordinal } from '@/lib/betting/leagueList';
import type {
  CareerView, ChampionRow, GameRef, HistoryMeta, HistoryPerson, LeagueView, MatrixView, Record3, RivalryView,
} from '@/lib/history/historyTypes';
import { games3, pct } from '@/lib/history/historyViews';

/**
 * /history as pictures, in the bot's card system (imageKit.ts): the whole league's head-to-head
 * grid, one rivalry, the champions, one manager's career.
 *
 * Green is the row's (or the caller's) side winning and red losing, as on /luck; the side blue marks
 * "you". Gold is titles and nothing else.
 */

export const GOLD = '#f5c542';
export const TITLE_H = 54;
/** Below this many meetings a grid cell is faded: two games are not a rivalry. */
export const FAINT_MEETINGS = 4;

/** The fade line for a league: four meetings, or fewer in a league too young for anyone to have four. */
export function faintBelow(cells: (Record3 | null)[][]): number {
  const most = Math.max(0, ...cells.flat().map(c => (c ? games3(c) : 0)));
  return Math.min(FAINT_MEETINGS, most);
}

export const rec = (r: Record3) => (r.t ? `${r.w}-${r.l}-${r.t}` : `${r.w}-${r.l}`);
export const pctText = (r: Record3) => `${Math.round(pct(r) * 100)}%`;
export const f1 = (n: number) => n.toFixed(1);
export const f2 = (n: number) => n.toFixed(2);
export const signed = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}`;
/** When a game was, and in which league when games from several are pooled. */
export const when = (g: { season: string; label: string; league?: string }) => `${g.season} ${g.label}${g.league ? ` · ${clip(g.league, 24)}` : ''}`;
export const resultColour = (r: 'W' | 'L' | 'T') => (r === 'W' ? C.good : r === 'L' ? C.bad : C.muted);

function span(m: HistoryMeta): string {
  const years = m.first === m.last ? m.first : `${m.first}–${m.last}`;
  return `${years} · ${m.seasons} SEASON${m.seasons === 1 ? '' : 'S'}`;
}

const s = (n: number) => (n === 1 ? '' : 's');

/** About what fits beside the footer's name at the footer's size, measured on rendered cards. */
const NOTE_CHARS = 86;

/**
 * What the head-to-head numbers leave out, packed into up to three lines: on one, a deep league's
 * note runs into the footer's name.
 */
export function footnoteLines(m: { seasons: number; excluded: number; forfeits: number; medianSeasons: number; guillotineSeasons: number }): string[] {
  if (m.guillotineSeasons === m.seasons) return ['a guillotine: no head-to-head games, only who outlasted whom'];
  const items = ['regular season + playoffs'];
  if (m.medianSeasons) items.push('median games not counted');
  if (m.excluded) items.push(`${m.excluded} consolation/placement game${s(m.excluded)} left out`);
  if (m.forfeits) items.push(`${m.forfeits} forfeit${s(m.forfeits)} (a side scored 0) left out`);
  if (m.guillotineSeasons) items.push(`${m.guillotineSeasons} guillotine season${s(m.guillotineSeasons)}: no head-to-head`);
  const lines: string[] = [];
  for (const item of items) {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + 3 + item.length <= NOTE_CHARS) lines[lines.length - 1] = `${last} · ${item}`;
    else lines.push(item);
  }
  return lines;
}

/** One league's footnote as a line, for a test or a caption. */
export function footnote(m: HistoryMeta): string {
  return footnoteLines({ ...m, medianSeasons: m.medianSeasons.length, guillotineSeasons: m.guillotineSeasons.length }).join(' · ');
}

/** The footer of every /history card: the footnote, beside the site's name. */
export function NoteFooter({ lines }: { lines: string[] }) {
  return (
    <Footer left={
      <div style={{ display: 'flex', flexDirection: 'column', width: 580, lineHeight: 1.2 }}>
        {lines.map((l, i) => <div key={i} style={{ display: 'flex', whiteSpace: 'nowrap' }}>{l}</div>)}
      </div>
    } />
  );
}

const leagueNote = (m: HistoryMeta) =>
  <NoteFooter lines={footnoteLines({ ...m, medianSeasons: m.medianSeasons.length, guillotineSeasons: m.guillotineSeasons.length })} />;

function Title({ text, sub }: { text: string; sub?: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: TITLE_H, flexShrink: 0 }}>
      <div style={{ fontSize: T.title, fontWeight: 700, color: C.text, whiteSpace: 'nowrap' }}>{text}</div>
      {sub ? <div style={{ fontSize: T.small, color: C.muted, marginLeft: 12, whiteSpace: 'nowrap' }}>{sub}</div> : null}
    </div>
  );
}

/** A drawn cup: emoji and ★ are not in the card font. With a count beside it when more than one. */
export function Trophies({ n, size = 14 }: { n: number; size?: number }) {
  if (!n) return null;
  const cupW = Math.round(size * 0.8);
  return (
    <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: cupW, height: size }}>
        <div style={{ width: cupW, height: Math.round(size * 0.5), backgroundColor: GOLD, borderRadius: `2px 2px ${cupW / 2}px ${cupW / 2}px` }} />
        <div style={{ width: Math.max(2, Math.round(size * 0.14)), height: Math.round(size * 0.22), backgroundColor: GOLD }} />
        <div style={{ width: Math.round(cupW * 0.75), height: Math.max(2, Math.round(size * 0.16)), backgroundColor: GOLD, borderRadius: 1 }} />
      </div>
      {n > 1 ? <div style={{ fontSize: Math.max(T.micro, size), fontWeight: 700, color: GOLD, marginLeft: 3 }}>{`×${n}`}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------- the grid

/**
 * Discord fits a message's picture into a box of about 550×350 (an embed's into 400×300), so a tall
 * card is shrunk to the box's height and its text with it. The grid is therefore drawn near the
 * box's shape: rows sized by how many managers there are, and the card as wide as that height
 * wants, within limits, so a big league gets wide cells rather than tiny ones.
 */
const MATRIX_ASPECT = 1.5;
const MATRIX_MAX_W = 1240;
const MIN_CELL_W = 54, MAX_CELL_W = 96;
const NAME_W = 196, TITLES_W = 40, REC_W = 76;
const MATRIX_TOP_H = 64;
const GRID_HEAD_H = 50;
const LEGEND_H = 44;

export type MatrixLayout = {
  /** The whole card. */
  width: number;
  /** One manager's row, and the height of a cell. */
  row: number;
  cellW: number;
  /** Everything left of the cells: avatar, name, titles, record. */
  left: number;
  font: number;
  avatar: number;
  headAvatar: number;
};

export function matrixImageHeight(n: number): number {
  return 4 + MATRIX_TOP_H + GRID_HEAD_H + n * matrixRow(n) + LEGEND_H + FOOTER_H + 8;
}

const matrixRow = (n: number) => (n <= 6 ? 56 : n <= 9 ? 50 : n <= 12 ? 46 : 42);

export function matrixLayout(n: number): MatrixLayout {
  const row = matrixRow(n);
  const avatar = row - 16;
  const left = 3 + avatar + 12 + NAME_W + TITLES_W + REC_W;
  const cols = Math.max(1, n);
  const aimed = Math.min(MATRIX_MAX_W, Math.max(CARD_W, Math.round(MATRIX_ASPECT * matrixImageHeight(n))));
  const room = Math.max(aimed, PAD_X * 2 + left + cols * MIN_CELL_W) - PAD_X * 2 - left;
  const cellW = Math.min(MAX_CELL_W, Math.floor(room / cols));
  return {
    width: Math.max(CARD_W, PAD_X * 2 + left + cols * cellW), row, cellW, left,
    // As big as the row allows, but "10-10" (about 2.9 em) must still fit the cell.
    font: Math.min(row >= 50 ? 21 : row >= 46 ? 20 : 19, Math.floor((cellW - 8) / 2.9)),
    avatar, headAvatar: Math.min(36, cellW - 14),
  };
}

/** Diverging fill: green when the row wins more, red when it loses more, stronger the further from even. */
export function cellFill(r: Record3, faint: boolean): string {
  const p = pct(r);
  const strength = Math.min(1, Math.abs(p - 0.5) * 2);
  const alpha = (faint ? 0.1 : 0.18) + strength * (faint ? 0.2 : 0.62);
  const rgb = p > 0.5 ? '59,227,126' : p < 0.5 ? '255,92,114' : '135,146,171';
  return `rgba(${rgb},${alpha.toFixed(2)})`;
}

export function matrixAssetUrls(v: MatrixView): Record<string, string | null> {
  return Object.fromEntries(v.managers.map(m => [`avatar:${m.userId}`, avatarUrl(m.avatar)]));
}

export function renderMatrixImage(v: MatrixView, assets: Record<string, string | null> = {}): ImageResponse {
  const n = v.managers.length;
  const { width, row, cellW, left, font, avatar, headAvatar } = matrixLayout(n);
  const me = v.who ? v.managers.findIndex(m => m.userId === v.who!.userId) : -1;
  const faintLine = faintBelow(v.cells);
  const pic = (m: { userId: string }) => assets[`avatar:${m.userId}`] ?? null;

  const top = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: MATRIX_TOP_H, flexShrink: 0 }}>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <div style={{ fontSize: T.title, fontWeight: 700, color: C.text, whiteSpace: 'nowrap' }}>{clip(v.meta.leagueName, 30)}</div>
        <div style={{ fontSize: T.small, color: C.muted, marginTop: 2, whiteSpace: 'nowrap' }}>head-to-head, all time · each row&apos;s record against each column</div>
      </div>
      <StatusPill text={span(v.meta)} tone="neutral" />
    </div>
  );

  const head = (
    <div style={{ display: 'flex', height: GRID_HEAD_H, alignItems: 'flex-end', paddingBottom: 6 }}>
      <div style={{ display: 'flex', width: left, flexShrink: 0, fontSize: T.micro, fontWeight: 700, color: C.dim }}>
        <div style={{ display: 'flex', width: left - REC_W }}>MANAGER</div>
        <div style={{ display: 'flex', width: REC_W, justifyContent: 'flex-end', paddingRight: 10 }}>W-L</div>
      </div>
      {v.managers.map((m, j) => (
        <div key={m.userId} style={{ display: 'flex', width: cellW, justifyContent: 'center', flexShrink: 0 }}>
          <Avatar src={pic(m)} label={m.name} size={headAvatar} ring={j === me ? C.sideA : undefined} />
        </div>
      ))}
    </div>
  );

  const rows = v.managers.map((m, i) => {
    const mine = i === me;
    return (
      <div key={m.userId} style={{ display: 'flex', height: row, alignItems: 'center', flexShrink: 0, backgroundColor: mine ? 'rgba(88,101,242,0.16)' : i % 2 ? C.rowAlt : 'transparent' }}>
        <div style={{ display: 'flex', alignItems: 'center', width: left, height: row, flexShrink: 0, borderLeft: `3px solid ${mine ? C.sideA : 'transparent'}` }}>
          <div style={{ display: 'flex', width: avatar + 12, paddingLeft: 4 }}>
            <Avatar src={pic(m)} label={m.name} size={avatar} ring={mine ? C.sideA : undefined} />
          </div>
          <div style={{ display: 'flex', width: NAME_W, fontSize: 19, fontWeight: 700, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden' }}>{clip(m.name, 17)}</div>
          <div style={{ display: 'flex', width: TITLES_W }}><Trophies n={m.titles} size={14} /></div>
          <div style={{ display: 'flex', width: REC_W, justifyContent: 'flex-end', paddingRight: 10, fontSize: T.body, fontWeight: 700, color: C.text }}>{rec(m.record)}</div>
        </div>
        {v.cells[i].map((c, j) => {
          const diag = i === j;
          const faint = c ? games3(c) < faintLine : false;
          const ring = (i === me || j === me) && !diag;
          return (
            <div key={j} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: cellW - 4, height: row - 4, margin: 2, borderRadius: 5, flexShrink: 0,
              backgroundColor: diag ? C.bg : c ? cellFill(c, faint) : 'transparent',
              border: ring ? `1px solid rgba(88,101,242,0.75)` : '1px solid transparent',
              fontSize: font, fontWeight: 700, color: !c ? C.dim : faint ? C.muted : C.text, whiteSpace: 'nowrap' }}>
              {diag ? '' : c ? rec(c) : '·'}
            </div>
          );
        })}
      </div>
    );
  });

  const legendBar = (
    <div style={{ display: 'flex', width: 120, height: 10, borderRadius: 5, backgroundImage: 'linear-gradient(90deg, rgba(255,92,114,0.85), rgba(135,146,171,0.25), rgba(59,227,126,0.85))', margin: '0 8px' }} />
  );
  return renderCard(
    <div style={{ display: 'flex', flexDirection: 'column', width }}>
      <div style={{ display: 'flex', flexDirection: 'column', padding: `4px ${PAD_X}px 0` }}>
        {top}
        {head}
        {rows}
        <div style={{ display: 'flex', alignItems: 'center', height: LEGEND_H, fontSize: T.micro, color: C.muted }}>
          <div>row loses more</div>{legendBar}<div>row wins more</div>
          <div style={{ marginLeft: 16 }}>{faintLine > 1 ? `faded: under ${faintLine} meetings · sorted by win %` : 'sorted by win %'}</div>
          {v.managers.some(m => m.titles) ? <div style={{ display: 'flex', alignItems: 'center', marginLeft: 12 }}><Trophies n={1} size={12} /><div style={{ marginLeft: 5 }}>title</div></div> : null}
        </div>
      </div>
      {leagueNote(v.meta)}
    </div>,
    matrixImageHeight(n),
    width,
  );
}

// ---------------------------------------------------------------- one rivalry

export const DUEL_H = 150;
export const TILES_H = 86;
export const CHART_H = 150;
export const MOMENT_H = 40;
export const PLAYOFF_ROW_H = 32;
export const STRIP_H = 64;

export function rivalryAssetUrls(v: RivalryView): Record<string, string | null> {
  return { 'avatar:who': avatarUrl(v.who.avatar), 'avatar:opponent': avatarUrl(v.opponent.avatar) };
}

const moments = (v: RivalryView) => [v.biggestWin, v.worstLoss, v.closest].filter(Boolean).length;

export function rivalryImageHeight(v: RivalryView): number {
  const playoff = v.playoffGames.length ? 34 + v.playoffGames.length * PLAYOFF_ROW_H : 0;
  return 4 + HEADER_STRIP_H + DUEL_H + TILES_H + (v.games.length ? 34 + CHART_H + 10 : 0) + 34 + moments(v) * MOMENT_H + playoff + STRIP_H + FOOTER_H + 12;
}

export function Tile({ label, value, sub, colour = C.text, width }: { label: string; value: string; sub?: string; colour?: string; width: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', width, height: TILES_H - 12, padding: '10px 12px', borderRadius: 8, backgroundColor: C.row, flexShrink: 0 }}>
      <div style={{ fontSize: T.micro, fontWeight: 700, color: C.dim }}>{label}</div>
      <div style={{ fontSize: T.name, fontWeight: 700, color: colour, marginTop: 4, whiteSpace: 'nowrap' }}>{value}</div>
      {sub ? <div style={{ fontSize: T.micro, color: C.muted, marginTop: 2, whiteSpace: 'nowrap' }}>{sub}</div> : null}
    </div>
  );
}

export function SectionLabel({ text, right }: { text: string; right?: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', height: 34, paddingBottom: 6, fontSize: T.micro, fontWeight: 700, color: C.dim, flexShrink: 0 }}>
      <div>{text}</div>
      {right ? <div style={{ fontWeight: 400, color: C.muted }}>{right}</div> : null}
    </div>
  );
}

/** A meeting's margin per week, so a two-week round is on the same scale as a single game. */
export const weeklyMargin = (g: GameRef) => (g.us - g.them) / Math.max(1, g.weeks);

/** One bar per meeting, oldest first: up is a win by that much, down a loss. Playoff games ringed in gold. */
export function MarginChart({ games }: { games: GameRef[] }) {
  const h = CHART_H - 26;
  const mid = h / 2;
  const scale = Math.max(20, ...games.map(g => Math.abs(weeklyMargin(g))));
  const gap = games.length > 100 ? 1 : games.length > 40 ? 2 : 5;
  const bar = Math.max(2, Math.min(64, Math.floor((INNER_W - gap * games.length) / Math.max(1, games.length))));
  const seasons: { season: string; from: number; n: number }[] = [];
  games.forEach((g, i) => {
    const last = seasons[seasons.length - 1];
    if (last && last.season === g.season) last.n++;
    else seasons.push({ season: g.season, from: i, n: 1 });
  });
  const width = games.length * (bar + gap);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: INNER_W, height: CHART_H, flexShrink: 0 }}>
      <div style={{ display: 'flex', position: 'relative', width: INNER_W, height: h }}>
        <div style={{ position: 'absolute', left: 0, top: mid, width, height: 1, backgroundColor: C.divider }} />
        {games.map((g, i) => {
          const m = weeklyMargin(g);
          const len = Math.max(2, Math.round((Math.abs(m) / scale) * (mid - 4)));
          return (
            <div key={i} style={{ display: 'flex', position: 'absolute', left: i * (bar + gap), top: 0, width: bar, height: h }}>
              <div style={{ position: 'absolute', left: 0, top: m >= 0 ? mid - len : mid + 1, width: bar, height: len, borderRadius: 3, backgroundColor: m >= 0 ? C.good : C.bad }} />
              {g.kind === 'playoff' ? (
                // On the far side of the zero line from the bar, so it reads however short the bar is.
                <div style={{ position: 'absolute', left: bar / 2 - 5, top: m >= 0 ? mid + 6 : mid - 16, width: 10, height: 10, borderRadius: 5, backgroundColor: GOLD }} />
              ) : null}
            </div>
          );
        })}
      </div>
      <div style={{ display: 'flex', position: 'relative', width: INNER_W, height: 26 }}>
        {seasons.map(s => (
          <div key={s.season} style={{ position: 'absolute', left: s.from * (bar + gap), width: Math.max(s.n * (bar + gap) - gap, 30), top: 4, display: 'flex', justifyContent: 'center', fontSize: T.micro, color: C.muted, borderTop: `1px solid ${C.divider}`, paddingTop: 3 }}>
            {s.n * (bar + gap) >= 34 ? s.season : `’${s.season.slice(2)}`}
          </div>
        ))}
      </div>
    </div>
  );
}

export function Moment({ label, g }: { label: string; g: GameRef }) {
  const m = g.us - g.them;
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: MOMENT_H, borderBottom: `1px solid ${C.divider}`, flexShrink: 0 }}>
      <div style={{ display: 'flex', width: 150, fontSize: T.micro, fontWeight: 700, color: C.dim }}>{label}</div>
      <div style={{ display: 'flex', width: 220, fontSize: T.body, fontWeight: 700, color: C.text }}>{`${f2(g.us)} – ${f2(g.them)}`}</div>
      <div style={{ display: 'flex', width: 110, fontSize: T.body, fontWeight: 700, color: resultColour(g.result) }}>{Math.abs(m) < 10 ? `${m >= 0 ? '+' : '−'}${f2(Math.abs(m))}` : signed(m)}</div>
      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, alignItems: 'flex-end' }}>
        <div style={{ display: 'flex', fontSize: T.small, color: C.muted, whiteSpace: 'nowrap' }}>{`${g.season} ${g.label}${g.weeks > 1 ? ' (two weeks)' : ''}`}</div>
        {g.league ? <div style={{ display: 'flex', fontSize: T.micro, color: C.dim, whiteSpace: 'nowrap' }}>{clip(g.league, 30)}</div> : null}
      </div>
    </div>
  );
}

export function Dot({ r, size = 22 }: { r: 'W' | 'L' | 'T'; size?: number }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: size, height: size, borderRadius: size / 2, backgroundColor: resultColour(r), color: C.bg, fontSize: 12, fontWeight: 700, marginLeft: 5, flexShrink: 0 }}>{r}</div>
  );
}

export function renderRivalryImage(v: RivalryView, assets: Record<string, string | null> = {}): ImageResponse {
  const n = games3(v.all);
  const tileW = (INNER_W - 3 * 10) / 4;
  const split = [`regular ${rec(v.regular)}`, `playoffs ${rec(v.playoffs)}`];
  if (games3(v.side)) split.push(`+${games3(v.side)} consolation (${rec(v.side)})`);
  const leading = v.all.w > v.all.l ? C.good : v.all.w < v.all.l ? C.bad : C.text;
  const side = (p: HistoryPerson, key: string, colour: string, align: 'left' | 'right') => (
    <div style={{ display: 'flex', flexDirection: align === 'left' ? 'row' : 'row-reverse', alignItems: 'center', width: 230, flexShrink: 0 }}>
      <Avatar src={assets[key]} label={p.name} size={64} ring={colour} />
      <div style={{ display: 'flex', width: 12 }} />
      <ManagerName name={p.name} colour={colour} align={align} max={14} />
    </div>
  );
  const last5 = v.games.slice(-5);
  return renderCard(
    <div style={{ display: 'flex', flexDirection: 'column', width: CARD_W }}>
      <div style={{ display: 'flex', flexDirection: 'column', padding: `4px ${PAD_X}px 0` }}>
        <HeaderStrip league={v.meta.leagueName} status={`${span(v.meta)} · ${n} MEETING${n === 1 ? '' : 'S'}`} tone="neutral" />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: DUEL_H, flexShrink: 0 }}>
          {side(v.who, 'avatar:who', C.sideA, 'left')}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: 250 }}>
            <div style={{ fontSize: T.hero, fontWeight: 700, color: leading, lineHeight: 1 }}>{rec(v.all).replace('-', '–')}</div>
            <div style={{ fontSize: T.body, fontWeight: 700, color: C.muted, marginTop: 6 }}>{n ? `${pctText(v.all)} · streak ${v.streak}` : 'never met'}</div>
            <div style={{ fontSize: T.micro, color: C.muted, marginTop: 6, whiteSpace: 'nowrap' }}>{split.join(' · ')}</div>
          </div>
          {side(v.opponent, 'avatar:opponent', C.sideB, 'right')}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', height: TILES_H, flexShrink: 0 }}>
          <Tile width={tileW} label="POINTS" value={`${f1(v.pf)}–${f1(v.pa)}`} sub={`${signed(v.pf - v.pa)} all time`} />
          <Tile width={tileW} label="PER MEETING" value={`${f1(v.perGameFor)}–${f1(v.perGameAgainst)}`} sub={`${signed(v.perGameFor - v.perGameAgainst)} a game`} />
          <Tile width={tileW} label="STREAK" value={v.streak} colour={resultColour(v.streak[0] as 'W' | 'L' | 'T')} sub={last5.length ? `last met ${when(last5[last5.length - 1])}` : undefined} />
          <Tile width={tileW} label="LONGEST RUNS" value={`W${v.longestWin} · L${v.longestLoss}`} sub="in a row" />
        </div>
        {v.games.length ? (
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: 10 }}>
            <SectionLabel text="MARGIN, EVERY MEETING" right="up = win · gold dot = playoffs · two-week rounds averaged per week" />
            <MarginChart games={v.games} />
          </div>
        ) : null}
        <SectionLabel text="BIG GAMES" />
        {v.biggestWin ? <Moment label="BIGGEST WIN" g={v.biggestWin} /> : null}
        {v.worstLoss ? <Moment label="WORST LOSS" g={v.worstLoss} /> : null}
        {v.closest ? <Moment label="CLOSEST GAME" g={v.closest} /> : null}
        {v.playoffGames.length ? <SectionLabel text="PLAYOFF MEETINGS" /> : null}
        {v.playoffGames.map((g, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', height: PLAYOFF_ROW_H, fontSize: T.body, flexShrink: 0 }}>
            <Dot r={g.result} />
            <div style={{ display: 'flex', width: 220, marginLeft: 12, fontWeight: 700, color: C.text }}>{`${f2(g.us)} – ${f2(g.them)}`}</div>
            <div style={{ display: 'flex', color: C.muted, fontSize: T.small }}>{when(g)}{g.weeks > 1 ? ' · two-week round' : ''}</div>
          </div>
        ))}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: STRIP_H, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center' }}>
            {v.bySeason.map(s => {
              return (
                <div key={s.season} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '5px 9px', marginRight: 6, borderRadius: 6, backgroundColor: cellFill(s.record, false) }}>
                  <div style={{ fontSize: 12, color: 'rgba(242,245,250,0.8)', fontWeight: 700 }}>{s.season}</div>
                  <div style={{ fontSize: T.small, fontWeight: 700, color: C.text }}>{rec(s.record)}</div>
                </div>
              );
            })}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', fontSize: T.micro, fontWeight: 700, color: C.dim }}>
            <div style={{ marginRight: 4 }}>{`LAST ${last5.length}`}</div>
            {last5.map((g, i) => <Dot key={i} r={g.result} />)}
          </div>
        </div>
      </div>
      {leagueNote(v.meta)}
    </div>,
    rivalryImageHeight(v),
  );
}

// ---------------------------------------------------------------- champions and records

const CHAMP_ROW_H = 48;
const RECORD_TILE_H = 70;

export function leagueAssetUrls(v: LeagueView): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const c of v.champions) if (c.champion) out[`avatar:${c.champion.userId}`] = avatarUrl(c.champion.avatar);
  return out;
}

const recordTiles = (v: LeagueView) => {
  const r = v.records;
  const tiles: { label: string; value: string; who: string; when: string }[] = [];
  if (r.highScore) tiles.push({ label: 'HIGHEST SCORE', value: f2(r.highScore.points), who: `${r.highScore.person.name} vs ${r.highScore.opponent.name}`, when: when(r.highScore) });
  if (r.lowScore) tiles.push({ label: 'LOWEST SCORE', value: f2(r.lowScore.points), who: `${r.lowScore.person.name} vs ${r.lowScore.opponent.name}`, when: when(r.lowScore) });
  if (r.blowout) tiles.push({ label: 'BIGGEST BLOWOUT', value: `by ${f1(r.blowout.won - r.blowout.lost)}`, who: `${r.blowout.winner.name} over ${r.blowout.loser.name}`, when: `${when(r.blowout)} · ${f2(r.blowout.won)}–${f2(r.blowout.lost)}` });
  if (r.closest) tiles.push({ label: 'CLOSEST GAME', value: `by ${f2(r.closest.won - r.closest.lost)}`, who: `${r.closest.winner.name} over ${r.closest.loser.name}`, when: `${when(r.closest)} · ${f2(r.closest.won)}–${f2(r.closest.lost)}` });
  if (r.winStreak) tiles.push({ label: 'LONGEST WIN STREAK', value: `${r.winStreak.n} straight`, who: r.winStreak.person.name, when: `${r.winStreak.from} → ${r.winStreak.to}` });
  if (r.bestSeason) tiles.push({ label: 'BEST RECORD', value: rec(r.bestSeason.record), who: r.bestSeason.person.name, when: `${r.bestSeason.season}${r.bestSeason.median ? ' · incl. median games' : ''}` });
  if (r.bestScoring) tiles.push({ label: 'BEST SCORING SEASON', value: `${f1(r.bestScoring.perGame)} a game`, who: r.bestScoring.person.name, when: `${r.bestScoring.season} regular season` });
  return tiles;
};

export function leagueImageHeight(v: LeagueView): number {
  const tiles = recordTiles(v).length;
  return 4 + HEADER_STRIP_H + TITLE_H + v.champions.length * CHAMP_ROW_H + (v.titles.length ? 44 : 0) + (tiles ? 34 : 0) + Math.ceil(tiles / 2) * (RECORD_TILE_H + 8) + FOOTER_H + 10;
}

function finishText(f: ChampionRow['you'], c: Pick<ChampionRow, 'complete' | 'guillotine'>, mine: boolean): string {
  if (!f) return '';
  // A guillotine has no standings worth the name: everyone is 0-0. Chopped, or not.
  if (c.guillotine) return f.chopped ? `you: chopped wk${f.chopped}` : mine ? 'you: last standing' : c.complete ? '' : 'you: still alive';
  const complete = c.complete;
  if (f.finish === 1) return 'you: champion';
  if (f.finish) return `you: ${ordinal(f.finish)}`;
  return complete ? `you: ${ordinal(f.place)} in standings` : `you: ${ordinal(f.place)} so far`;
}

export function renderLeagueImage(v: LeagueView, assets: Record<string, string | null> = {}): ImageResponse {
  const me = v.who?.userId;
  const tiles = recordTiles(v);
  const tileW = (INNER_W - 10) / 2;
  return renderCard(
    <div style={{ display: 'flex', flexDirection: 'column', width: CARD_W }}>
      <div style={{ display: 'flex', flexDirection: 'column', padding: `4px ${PAD_X}px 0` }}>
        <HeaderStrip league={v.meta.leagueName} status={span(v.meta)} tone="neutral" />
        <Title text="Champions" sub="newest first" />
        {v.champions.map((c, i) => {
          const mine = c.champion && c.champion.userId === me;
          return (
            <div key={c.season} style={{ display: 'flex', alignItems: 'center', height: CHAMP_ROW_H, flexShrink: 0, padding: '0 10px', backgroundColor: mine ? 'rgba(88,101,242,0.16)' : i % 2 ? C.rowAlt : C.row, borderBottom: `1px solid ${C.divider}` }}>
              <div style={{ display: 'flex', width: 64, fontSize: T.name, fontWeight: 700, color: c.complete ? GOLD : C.muted }}>{c.season}</div>
              {c.champion ? (
                <div style={{ display: 'flex', alignItems: 'center', width: 300 }}>
                  <Avatar src={assets[`avatar:${c.champion.userId}`]} label={c.champion.name} size={32} ring={GOLD} />
                  <div style={{ display: 'flex', flexDirection: 'column', marginLeft: 10 }}>
                    <div style={{ fontSize: T.body, fontWeight: 700, color: C.text, whiteSpace: 'nowrap' }}>{clip(c.champion.name, 18)}</div>
                    <div style={{ fontSize: T.micro, color: C.muted, whiteSpace: 'nowrap' }}>{c.guillotine ? `last standing${c.runnerUp ? ` · ${clip(c.runnerUp.name, 16)} last out` : ''}` : c.runnerUp ? `def. ${clip(c.runnerUp.name, 18)}` : ''}</div>
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', width: 300, fontSize: T.body, color: C.muted }}>{c.complete ? 'no champion recorded' : 'in progress'}</div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', flex: 1, alignItems: 'flex-end' }}>
                <div style={{ fontSize: T.micro, color: C.muted, whiteSpace: 'nowrap' }}>{c.topSeed ? `top seed ${clip(c.topSeed.name, 16)} ${rec(c.topSeed.record)}` : ''}</div>
                <div style={{ fontSize: T.micro, fontWeight: 700, color: C.sideA, whiteSpace: 'nowrap' }}>{finishText(c.you, c, Boolean(mine))}</div>
              </div>
            </div>
          );
        })}
        {v.titles.length ? (
          <div style={{ display: 'flex', alignItems: 'center', height: 44, flexShrink: 0, fontSize: T.small, color: C.muted }}>
            <div style={{ fontWeight: 700, color: C.dim, marginRight: 10, fontSize: T.micro }}>TITLES</div>
            {v.titles.slice(0, 6).map(t => (
              <div key={t.person.userId} style={{ display: 'flex', alignItems: 'center', marginRight: 14 }}>
                <Trophies n={t.titles} size={14} />
                <div style={{ marginLeft: 6, color: t.person.userId === me ? C.text : C.muted, fontWeight: t.person.userId === me ? 700 : 400 }}>{clip(t.person.name, 14)}</div>
              </div>
            ))}
          </div>
        ) : null}
        {tiles.length ? <SectionLabel text="LEAGUE RECORDS" right="scores and margins from single-week games" /> : null}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between' }}>
          {tiles.map(t => (
            <div key={t.label} style={{ display: 'flex', flexDirection: 'column', width: tileW, height: RECORD_TILE_H, marginBottom: 8, padding: '8px 12px', borderRadius: 8, backgroundColor: C.row }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <div style={{ fontSize: T.micro, fontWeight: 700, color: C.dim }}>{t.label}</div>
                <div style={{ fontSize: T.body, fontWeight: 700, color: C.text }}>{t.value}</div>
              </div>
              <div style={{ fontSize: T.small, fontWeight: 700, color: C.text, marginTop: 4, whiteSpace: 'nowrap' }}>{clip(t.who, 36)}</div>
              <div style={{ fontSize: T.micro, color: C.muted, marginTop: 1, whiteSpace: 'nowrap' }}>{clip(t.when, 44)}</div>
            </div>
          ))}
        </div>
      </div>
      {leagueNote(v.meta)}
    </div>,
    leagueImageHeight(v),
  );
}

// ---------------------------------------------------------------- one career

const SEASON_ROW_H = 44;

export function careerAssetUrls(v: CareerView): Record<string, string | null> {
  return { 'avatar:who': avatarUrl(v.who.avatar) };
}

export function careerImageHeight(v: CareerView): number {
  return 4 + HEADER_STRIP_H + 110 + TILES_H + 34 + v.seasons.length * SEASON_ROW_H + ((v.owns || v.ownedBy) ? 56 : 0) + FOOTER_H + 10;
}

export function renderCareerImage(v: CareerView, assets: Record<string, string | null> = {}): ImageResponse {
  const tileW = (INNER_W - 3 * 10) / 4;
  const median = v.meta.medianSeasons.length > 0;
  const best = v.seasons.length ? Math.min(...v.seasons.filter(s => !s.guillotine).map(s => s.place)) : null;
  return renderCard(
    <div style={{ display: 'flex', flexDirection: 'column', width: CARD_W }}>
      <div style={{ display: 'flex', flexDirection: 'column', padding: `4px ${PAD_X}px 0` }}>
        <HeaderStrip league={v.meta.leagueName} status={span(v.meta)} tone="neutral" />
        <div style={{ display: 'flex', alignItems: 'center', height: 110, flexShrink: 0 }}>
          <Avatar src={assets['avatar:who']} label={v.who.name} size={72} ring={C.sideA} />
          <div style={{ display: 'flex', flexDirection: 'column', marginLeft: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <div style={{ fontSize: T.score, fontWeight: 700, color: C.text }}>{clip(v.who.name, 22)}</div>
              <div style={{ display: 'flex', marginLeft: 12 }}><Trophies n={v.titles} size={18} /></div>
            </div>
            <div style={{ fontSize: T.body, color: C.muted, marginTop: 4 }}>
              {`${rec(v.all)} all-time · ${rec(v.regular)} regular · ${rec(v.playoffs)} playoffs${median ? ` · ${rec(v.sleeperRecord)} with median` : ''}`}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', height: TILES_H, flexShrink: 0 }}>
          <Tile width={tileW} label="TITLES" value={String(v.titles)} colour={v.titles ? GOLD : C.text} sub={`${v.finals} final${v.finals === 1 ? '' : 's'}`} />
          <Tile width={tileW} label="PLAYOFFS" value={`${v.playoffsMade} of ${v.playoffSeasons}`} sub={`${rec(v.playoffs)} in them`} />
          <Tile width={tileW} label="REGULAR SEASON" value={rec(v.regular)} sub={pctText(v.regular)} />
          <Tile width={tileW} label="POINTS A GAME" value={f1(v.pointsPerGame)} sub={best ? `best standing ${ordinal(best)}` : undefined} />
        </div>
        <SectionLabel text="SEASON BY SEASON" right="Sleeper's record and standing" />
        {v.seasons.map((s, i) => {
          const result = s.finish === 1 ? 'champion' : s.finish === 2 ? 'runner-up' : s.finish ? `${ordinal(s.finish)} place` : s.guillotine ? (s.chopped ? `chopped wk${s.chopped}` : s.complete ? 'last standing' : 'alive') : s.playoffs === true ? (s.complete ? 'playoffs' : 'in the playoffs') : s.playoffs === false ? 'missed playoffs' : s.complete ? '' : 'in progress';
          const colour = s.finish === 1 ? GOLD : s.finish === 2 ? C.text : s.playoffs === false ? C.muted : C.text;
          return (
            <div key={s.season} style={{ display: 'flex', alignItems: 'center', height: SEASON_ROW_H, flexShrink: 0, padding: '0 10px', backgroundColor: i % 2 ? C.rowAlt : C.row, borderBottom: `1px solid ${C.divider}` }}>
              <div style={{ display: 'flex', width: 70, fontSize: T.body, fontWeight: 700, color: C.text }}>{s.season}</div>
              <div style={{ display: 'flex', width: 110, fontSize: T.body, fontWeight: 700, color: C.text }}>{s.guillotine ? '—' : rec(s.record)}</div>
              <div style={{ display: 'flex', width: 120, fontSize: T.small, color: C.muted }}>{s.guillotine ? 'guillotine' : `${ordinal(s.place)} of ${s.teams}`}</div>
              <div style={{ display: 'flex', width: 140, fontSize: T.small, color: C.muted }}>{`${f1(s.pf)} PF`}</div>
              <div style={{ display: 'flex', flex: 1, justifyContent: 'flex-end', alignItems: 'center', fontSize: T.small, fontWeight: 700, color: colour }}>
                {s.finish === 1 ? <div style={{ display: 'flex', marginRight: 6 }}><Trophies n={1} size={13} /></div> : null}
                {result}
              </div>
            </div>
          );
        })}
        {v.owns || v.ownedBy ? (
          <div style={{ display: 'flex', alignItems: 'center', height: 56, flexShrink: 0, fontSize: T.body }}>
            {v.owns ? <div style={{ display: 'flex', marginRight: 28 }}><div style={{ color: C.dim, fontWeight: 700, fontSize: T.micro, marginRight: 8, marginTop: 3 }}>OWNS</div><div style={{ color: C.good, fontWeight: 700 }}>{`${clip(v.owns.person.name, 16)} ${rec(v.owns.record)}`}</div></div> : null}
            {v.ownedBy ? <div style={{ display: 'flex' }}><div style={{ color: C.dim, fontWeight: 700, fontSize: T.micro, marginRight: 8, marginTop: 3 }}>OWNED BY</div><div style={{ color: C.bad, fontWeight: 700 }}>{`${clip(v.ownedBy.person.name, 16)} ${rec(v.ownedBy.record)}`}</div></div> : null}
          </div>
        ) : null}
      </div>
      {leagueNote(v.meta)}
    </div>,
    careerImageHeight(v),
  );
}
