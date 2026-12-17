import type { ImageResponse } from 'next/og';
import {
  Avatar, C, CARD_W, FOOTER_H, HEADER_STRIP_H, HeaderStrip, INNER_W, ManagerName, PAD_X, T, clip, renderCard,
} from '@/lib/betting/imageKit';
import { avatarUrl } from '@/lib/betting/imageAssets';
import {
  CHART_H, DUEL_H, Dot, GOLD, MOMENT_H, MarginChart, Moment, NoteFooter, PLAYOFF_ROW_H, STRIP_H, SectionLabel, TILES_H, Tile,
  Trophies, cellFill, f1, f2, footnoteLines, pctText, rec, resultColour, signed, when,
} from '@/lib/history/historyImage';
import type { CrossLeagueRow, CrossMeta, CrossRivalryView, HistoryPerson, RivalRow, RivalsView } from '@/lib/history/historyTypes';
import { games3 } from '@/lib/history/historyViews';

/**
 * The cross-league /history cards, in the same system as one league's (historyImage.tsx): two
 * managers across every league they shared, and one manager across every league they have played.
 */

const LEAGUE_ROW_H = 42;
const RIVAL_ROW_H = 36;
const RIVAL_HEAD_H = 24;
/** Rows of the most-met table the card shows; the text version and the view carry more. */
export const CARD_RIVALS = 15;
/** Leagues the one-manager card lists; the rest are counted. */
export const CARD_LEAGUES = 10;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 'S'}`;

function span(m: CrossMeta): string {
  return m.first === m.last ? m.first : `${m.first}–${m.last}`;
}

/** What the head-to-head numbers leave out, across leagues: the same rules as one league's card. */
export const crossFootnote = (m: CrossMeta): string[] => footnoteLines(m);

/** "ended 2023" for a league nobody renewed, "until 2023" for one that went on without one of them. */
export function statusTag(r: Pick<CrossLeagueRow, 'status' | 'last'>): string | null {
  return r.status === 'ended' ? `ended ${r.last}` : r.status === 'left' ? `until ${r.last}` : null;
}

function Tag({ text }: { text: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: 20, padding: '0 7px', marginLeft: 8, borderRadius: 10, border: `1px solid ${C.divider}`, fontSize: 12, fontWeight: 700, color: C.muted, flexShrink: 0 }}>
      {text}
    </div>
  );
}

const leadColour = (r: { w: number; l: number }) => (r.w > r.l ? C.good : r.w < r.l ? C.bad : C.text);
const years = (r: { first: string; last: string; seasons: number }) =>
  `${r.first === r.last ? r.first : `${r.first}–${r.last}`} · ${r.seasons} season${r.seasons === 1 ? '' : 's'}`;

/** One league in a cross-league card: name and years on the left, the record and titles on the right. */
function LeagueLine({ r, i, pair }: { r: CrossLeagueRow; i: number; pair: boolean }) {
  const tag = statusTag(r);
  const met = games3(r.record);
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: LEAGUE_ROW_H, flexShrink: 0, padding: '0 10px', backgroundColor: i % 2 ? C.rowAlt : C.row, borderBottom: `1px solid ${C.divider}` }}>
      <div style={{ display: 'flex', flexDirection: 'column', width: 360 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div style={{ display: 'flex', fontSize: T.small, fontWeight: 700, color: C.text, whiteSpace: 'nowrap' }}>{clip(r.name, tag ? 27 : 34)}</div>
          {tag ? <Tag text={tag} /> : null}
        </div>
        <div style={{ display: 'flex', fontSize: 12, color: C.muted, marginTop: 1 }}>{years(r)}</div>
      </div>
      <div style={{ display: 'flex', width: 100, fontSize: T.body, fontWeight: 700, color: r.headToHead ? leadColour(r.record) : C.muted }}>
        {r.headToHead ? (met ? rec(r.record) : 'never met') : 'guillotine'}
      </div>
      <div style={{ display: 'flex', width: 120, fontSize: T.micro, color: C.muted }}>{games3(r.playoffs) ? `playoffs ${rec(r.playoffs)}` : ''}</div>
      <div style={{ display: 'flex', flex: 1, justifyContent: 'flex-end', alignItems: 'center', fontSize: T.micro, fontWeight: 700, color: GOLD }}>
        {pair
          ? (r.titles || r.oppTitles ? <div style={{ display: 'flex', alignItems: 'center' }}><Trophies n={1} size={13} /><div style={{ marginLeft: 6 }}>{`${r.titles}–${r.oppTitles}`}</div></div> : null)
          : <Trophies n={r.titles} size={14} />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- two managers, every league

export function crossRivalryAssetUrls(v: CrossRivalryView): Record<string, string | null> {
  return { 'avatar:who': avatarUrl(v.who.avatar), 'avatar:opponent': avatarUrl(v.opponent.avatar) };
}

const moments = (v: CrossRivalryView) => [v.biggestWin, v.worstLoss, v.closest].filter(Boolean).length;

export function crossRivalryImageHeight(v: CrossRivalryView): number {
  const playoff = v.playoffGames.length ? 34 + v.playoffGames.length * PLAYOFF_ROW_H : 0;
  const chart = v.games.length ? 34 + CHART_H + 10 : 0;
  const big = moments(v) ? 34 + moments(v) * MOMENT_H : 0;
  return 4 + HEADER_STRIP_H + DUEL_H + TILES_H + chart + 34 + v.leagues.length * LEAGUE_ROW_H + big + playoff + STRIP_H + FOOTER_H + 12;
}

export function renderCrossRivalryImage(v: CrossRivalryView, assets: Record<string, string | null> = {}): ImageResponse {
  const n = games3(v.all);
  const tileW = (INNER_W - 3 * 10) / 4;
  const split = [`regular ${rec(v.regular)}`, `playoffs ${rec(v.playoffs)}`];
  if (games3(v.side)) split.push(`+${games3(v.side)} consolation (${rec(v.side)})`);
  const side = (p: HistoryPerson, key: string, colour: string, align: 'left' | 'right') => (
    <div style={{ display: 'flex', flexDirection: align === 'left' ? 'row' : 'row-reverse', alignItems: 'center', width: 230, flexShrink: 0 }}>
      <Avatar src={assets[key]} label={p.name} size={64} ring={colour} />
      <div style={{ display: 'flex', width: 12 }} />
      <ManagerName name={p.name} colour={colour} align={align} max={14} />
    </div>
  );
  const last5 = v.games.slice(-5);
  const leagues = plural(v.meta.leagues, 'LEAGUE');
  return renderCard(
    <div style={{ display: 'flex', flexDirection: 'column', width: CARD_W }}>
      <div style={{ display: 'flex', flexDirection: 'column', padding: `4px ${PAD_X}px 0` }}>
        <HeaderStrip league="Every league together" status={`${span(v.meta)} · ${leagues} · ${plural(n, 'MEETING')}`} tone="neutral" />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: DUEL_H, flexShrink: 0 }}>
          {side(v.who, 'avatar:who', C.sideA, 'left')}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: 250 }}>
            <div style={{ fontSize: T.hero, fontWeight: 700, color: leadColour(v.all), lineHeight: 1 }}>{n ? rec(v.all).replace('-', '–') : '0–0'}</div>
            <div style={{ fontSize: T.body, fontWeight: 700, color: C.muted, marginTop: 6 }}>{n ? `${pctText(v.all)} · streak ${v.streak}` : 'never met head-to-head'}</div>
            <div style={{ fontSize: T.micro, color: C.muted, marginTop: 6, whiteSpace: 'nowrap' }}>{split.join(' · ')}</div>
          </div>
          {side(v.opponent, 'avatar:opponent', C.sideB, 'right')}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', height: TILES_H, flexShrink: 0 }}>
          <Tile width={tileW} label="POINTS" value={`${f1(v.pf)}–${f1(v.pa)}`} sub={`${signed(v.pf - v.pa)} all time`} />
          <Tile width={tileW} label="PER MEETING" value={`${f1(v.perGameFor)}–${f1(v.perGameAgainst)}`} sub={`${signed(v.perGameFor - v.perGameAgainst)} a game`} />
          <Tile width={tileW} label="STREAK" value={v.streak} colour={resultColour(v.streak[0] as 'W' | 'L' | 'T')} sub={last5.length ? `last met ${last5[last5.length - 1].season} ${last5[last5.length - 1].label}` : undefined} />
          <Tile width={tileW} label="LONGEST RUNS" value={`W${v.longestWin} · L${v.longestLoss}`} sub="in a row, any league" />
        </div>
        {v.games.length ? (
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: 10 }}>
            <SectionLabel text="MARGIN, EVERY MEETING" right="up = win · gold dot = playoffs · two-week rounds averaged per week" />
            <MarginChart games={v.games} />
          </div>
        ) : null}
        <SectionLabel text="LEAGUE BY LEAGUE" right="most meetings first · titles you–them" />
        {v.leagues.map((r, i) => <LeagueLine key={r.leagueId} r={r} i={i} pair />)}
        {moments(v) ? <SectionLabel text="BIG GAMES" /> : null}
        {v.biggestWin ? <Moment label="BIGGEST WIN" g={v.biggestWin} /> : null}
        {v.worstLoss ? <Moment label="WORST LOSS" g={v.worstLoss} /> : null}
        {v.closest ? <Moment label="CLOSEST GAME" g={v.closest} /> : null}
        {v.playoffGames.length ? <SectionLabel text="PLAYOFF MEETINGS" /> : null}
        {v.playoffGames.map((g, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', height: PLAYOFF_ROW_H, fontSize: T.body, flexShrink: 0 }}>
            <Dot r={g.result} />
            <div style={{ display: 'flex', width: 200, marginLeft: 12, fontWeight: 700, color: C.text }}>{`${f2(g.us)} – ${f2(g.them)}`}</div>
            <div style={{ display: 'flex', color: C.muted, fontSize: T.small, whiteSpace: 'nowrap' }}>{when(g)}{g.weeks > 1 ? ' · two weeks' : ''}</div>
          </div>
        ))}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: STRIP_H, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center' }}>
            {v.bySeason.map(s => (
              <div key={s.season} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '5px 9px', marginRight: 6, borderRadius: 6, backgroundColor: cellFill(s.record, false) }}>
                <div style={{ fontSize: 12, color: 'rgba(242,245,250,0.8)', fontWeight: 700 }}>{s.season}</div>
                <div style={{ fontSize: T.small, fontWeight: 700, color: C.text }}>{rec(s.record)}</div>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', fontSize: T.micro, fontWeight: 700, color: C.dim }}>
            <div style={{ marginRight: 4 }}>{`LAST ${last5.length}`}</div>
            {last5.map((g, i) => <Dot key={i} r={g.result} />)}
          </div>
        </div>
      </div>
      <NoteFooter lines={crossFootnote(v.meta)} />
    </div>,
    crossRivalryImageHeight(v),
  );
}

// ---------------------------------------------------------------- one manager, every league

export function rivalsAssetUrls(v: RivalsView): Record<string, string | null> {
  const out: Record<string, string | null> = { 'avatar:who': avatarUrl(v.who.avatar) };
  for (const r of v.rivals.slice(0, CARD_RIVALS)) out[`avatar:${r.person.userId}`] = avatarUrl(r.person.avatar);
  return out;
}

const HERO_H = 110;
const EXTREMES_H = 48;
const TITLES_H = 44;

/**
 * Landscape, two columns: Discord fits a picture into about 550×350, so the old one-column card
 * (760 by 1,500) showed at a quarter of its size. Side by side it is about 3:2 and fills the box.
 */
export const RIVALS_W = 1400;
const RIVALS_GAP = 28;
const COLS = { rank: 30, avatar: 34, name: 206, met: 58, record: 92, pct: 110, margin: 82, leagues: 68 } as const;
const RIVALS_LEFT_W = Object.values(COLS).reduce((a, b) => a + b, 0);
const RIVALS_RIGHT_W = RIVALS_W - PAD_X * 2 - RIVALS_LEFT_W - RIVALS_GAP;

export function rivalsImageHeight(v: RivalsView): number {
  const rivals = Math.min(CARD_RIVALS, v.rivals.length);
  const leagues = Math.min(CARD_LEAGUES, v.leagues.length);
  const left = (rivals ? 34 + RIVAL_HEAD_H + rivals * RIVAL_ROW_H : 0) + (v.best || v.worst ? EXTREMES_H : 0);
  const right = 34 + leagues * LEAGUE_ROW_H + (v.leagues.length > leagues ? 30 : 0) + (v.titleSeasons.length ? TITLES_H : 0);
  return 4 + HEADER_STRIP_H + Math.max(HERO_H, TILES_H) + 8 + Math.max(left, right) + FOOTER_H + 10;
}

function RivalLine({ r, i, assets }: { r: RivalRow; i: number; assets: Record<string, string | null> }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: RIVAL_ROW_H, flexShrink: 0, backgroundColor: i % 2 ? C.rowAlt : C.row, borderBottom: `1px solid ${C.divider}` }}>
      <div style={{ display: 'flex', width: COLS.rank, justifyContent: 'flex-end', paddingRight: 8, fontSize: T.micro, fontWeight: 700, color: C.dim }}>{String(i + 1)}</div>
      <div style={{ display: 'flex', width: COLS.avatar }}><Avatar src={assets[`avatar:${r.person.userId}`]} label={r.person.name} size={24} /></div>
      <div style={{ display: 'flex', width: COLS.name, fontSize: T.small, fontWeight: 700, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden' }}>{clip(r.person.name, 22)}</div>
      <div style={{ display: 'flex', width: COLS.met, justifyContent: 'flex-end', paddingRight: 10, fontSize: T.small, color: C.text }}>{String(r.meetings)}</div>
      <div style={{ display: 'flex', width: COLS.record, justifyContent: 'flex-end', paddingRight: 10, fontSize: T.small, fontWeight: 700, color: leadColour(r.record) }}>{rec(r.record)}</div>
      <div style={{ display: 'flex', width: COLS.pct, justifyContent: 'center' }}>
        <div style={{ display: 'flex', justifyContent: 'center', width: 64, padding: '2px 0', borderRadius: 5, backgroundColor: cellFill(r.record, r.meetings < 4), fontSize: T.micro, fontWeight: 700, color: C.text }}>{pctText(r.record)}</div>
      </div>
      <div style={{ display: 'flex', width: COLS.margin, justifyContent: 'flex-end', paddingRight: 10, fontSize: T.small, fontWeight: 700, color: r.margin > 0 ? C.good : r.margin < 0 ? C.bad : C.muted }}>{signed(r.margin)}</div>
      <div style={{ display: 'flex', width: COLS.leagues, justifyContent: 'flex-end', paddingRight: 10, fontSize: T.small, color: C.muted }}>{String(r.leagues)}</div>
    </div>
  );
}

export function renderRivalsImage(v: RivalsView, assets: Record<string, string | null> = {}): ImageResponse {
  const tileW = 196;
  const rivals = v.rivals.slice(0, CARD_RIVALS);
  const leagues = v.leagues.slice(0, CARD_LEAGUES);
  const head = (label: string, w: number, align: 'flex-start' | 'flex-end' | 'center' = 'flex-end') => (
    <div style={{ display: 'flex', width: w, justifyContent: align, paddingRight: align === 'flex-end' ? 10 : 0 }}>{label}</div>
  );
  const extreme = (label: string, r: RivalRow, colour: string) => (
    <div style={{ display: 'flex', alignItems: 'center', marginRight: 28 }}>
      <div style={{ display: 'flex', color: C.dim, fontWeight: 700, fontSize: T.micro, marginRight: 8 }}>{label}</div>
      <div style={{ display: 'flex', color: colour, fontWeight: 700, fontSize: T.body, whiteSpace: 'nowrap' }}>{`${clip(r.person.name, 16)} ${rec(r.record)}`}</div>
    </div>
  );
  return renderCard(
    <div style={{ display: 'flex', flexDirection: 'column', width: RIVALS_W }}>
      <div style={{ display: 'flex', flexDirection: 'column', padding: `4px ${PAD_X}px 0` }}>
        <HeaderStrip league="Every league" status={`${span(v.meta)} · ${plural(v.meta.leagues, 'LEAGUE')} · ${plural(v.meta.seasons, 'SEASON')}`} tone="neutral" />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: Math.max(HERO_H, TILES_H), flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <Avatar src={assets['avatar:who']} label={v.who.name} size={72} ring={C.sideA} />
            <div style={{ display: 'flex', flexDirection: 'column', marginLeft: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center' }}>
                <div style={{ fontSize: T.score, fontWeight: 700, color: C.text }}>{clip(v.who.name, 22)}</div>
                <div style={{ display: 'flex', marginLeft: 12 }}><Trophies n={v.titles} size={18} /></div>
              </div>
              <div style={{ fontSize: T.body, color: C.muted, marginTop: 4 }}>
                {`${rec(v.all)} all-time · ${rec(v.regular)} regular · ${rec(v.playoffs)} playoffs`}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', height: TILES_H, paddingTop: 12 }}>
            <Tile width={tileW} label="TITLES" value={String(v.titles)} colour={v.titles ? GOLD : C.text} sub={`${v.finals} final${v.finals === 1 ? '' : 's'}`} />
            <div style={{ width: 10 }} />
            <Tile width={tileW} label="PLAYOFFS" value={`${v.playoffsMade} of ${v.playoffSeasons}`} sub={`${rec(v.playoffs)} in them`} />
            <div style={{ width: 10 }} />
            <Tile width={tileW} label="LEAGUES" value={String(v.meta.leagues)} sub={`${v.meta.ended} ended · ${v.meta.seasons} seasons`} />
            <div style={{ width: 10 }} />
            <Tile width={tileW} label="POINTS A GAME" value={f1(v.pointsPerGame)} sub="regular season" />
          </div>
        </div>
        <div style={{ display: 'flex', marginTop: 8 }}>
          <div style={{ display: 'flex', flexDirection: 'column', width: RIVALS_LEFT_W, flexShrink: 0 }}>
            {rivals.length ? (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <SectionLabel text="MOST MET" right={`by meetings, then win % · margin per meeting · ${v.opponents} opponents`} />
                <div style={{ display: 'flex', alignItems: 'flex-end', height: RIVAL_HEAD_H, paddingBottom: 4, fontSize: 12, fontWeight: 700, color: C.dim, flexShrink: 0 }}>
                  {head('#', COLS.rank)}
                  {head('', COLS.avatar, 'flex-start')}
                  {head('MANAGER', COLS.name, 'flex-start')}
                  {head('MET', COLS.met)}
                  {head('W-L', COLS.record)}
                  {head('WIN %', COLS.pct, 'center')}
                  {head('MARGIN', COLS.margin)}
                  {head('LEAGUES', COLS.leagues)}
                </div>
                {rivals.map((r, i) => <RivalLine key={r.person.userId} r={r} i={i} assets={assets} />)}
              </div>
            ) : null}
            {v.best || v.worst ? (
              <div style={{ display: 'flex', alignItems: 'center', height: EXTREMES_H, flexShrink: 0 }}>
                {v.best ? extreme('BEST AGAINST', v.best, C.good) : null}
                {v.worst ? extreme('WORST AGAINST', v.worst, C.bad) : null}
                <div style={{ display: 'flex', flex: 1, justifyContent: 'flex-end', fontSize: 12, color: C.dim }}>5+ meetings</div>
              </div>
            ) : null}
          </div>
          <div style={{ width: RIVALS_GAP, flexShrink: 0 }} />
          <div style={{ display: 'flex', flexDirection: 'column', width: RIVALS_RIGHT_W, flexShrink: 0 }}>
            <SectionLabel text="LEAGUES" right="most seasons first · head-to-head record" />
            {leagues.map((r, i) => <LeagueLine key={r.leagueId} r={r} i={i} pair={false} />)}
            {v.leagues.length > leagues.length ? (
              <div style={{ display: 'flex', alignItems: 'center', height: 30, fontSize: T.micro, color: C.muted, flexShrink: 0 }}>
                {`+ ${v.leagues.length - leagues.length} more league${v.leagues.length - leagues.length === 1 ? '' : 's'}`}
              </div>
            ) : null}
            {v.titleSeasons.length ? (
              <div style={{ display: 'flex', alignItems: 'center', height: TITLES_H, flexShrink: 0, fontSize: T.small, color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden' }}>
                <div style={{ display: 'flex', fontWeight: 700, color: C.dim, marginRight: 10, fontSize: T.micro, flexShrink: 0 }}>TITLES</div>
                {v.titleSeasons.slice(0, 2).map((t, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', marginRight: 14, flexShrink: 0 }}>
                    <Trophies n={1} size={13} />
                    <div style={{ marginLeft: 6 }}>{`${t.season} ${clip(t.league, 20)}`}</div>
                  </div>
                ))}
                {v.titleSeasons.length > 2 ? <div style={{ display: 'flex', flexShrink: 0 }}>{`+${v.titleSeasons.length - 2} more`}</div> : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
      <NoteFooter lines={crossFootnote(v.meta)} />
    </div>,
    rivalsImageHeight(v),
    RIVALS_W,
  );
}
