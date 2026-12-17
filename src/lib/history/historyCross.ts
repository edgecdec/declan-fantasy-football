import { mergeSeasons, type SeasonHistory } from '@/lib/history/historyGames';
import type {
  CrossLeagueRow, CrossMeta, CrossRivalryView, GameRef, HistoryGame, RivalRow, RivalsView, SharedLeagueStatus,
} from '@/lib/history/historyTypes';
import { games3, isHeadToHead, pct, person, perspective, recordOf, rivalryView, round1 } from '@/lib/history/historyViews';

/**
 * /history across every league: two managers in every league they have both had a team in, or one
 * manager in every league they have ever played. Pure, from season data (historyGames.ts), so every
 * number is testable without Sleeper.
 *
 * Leagues are found from each manager's own league lists, season by season, so a league nobody
 * renewed is still there. Seasons are grouped into one league by `previous_league_id`, followed
 * through any season either manager was in (one of them sitting a year out does not split it). A
 * league re-created without that link is its own league: nothing here guesses at a merge.
 *
 * The same rules as one league: regular season and the championship bracket are head-to-head,
 * consolation and placement games are counted apart, a median game was against nobody, and a
 * guillotine season has no opponents at all.
 */

/** Meetings before a best or worst record means anything. */
export const MIN_RIVAL_MEETINGS = 5;
/** Rows a rivals view carries; the card shows fewer. */
export const MAX_RIVALS = 25;

export type LeagueStub = {
  league_id: string;
  name: string;
  season: string;
  previous_league_id?: string | null;
  status?: string;
};

export type SharedChain<L extends LeagueStub = LeagueStub> = {
  /** The seasons that count, oldest first. */
  leagues: L[];
  status: SharedLeagueStatus;
};

const linked = (id: string | null | undefined): id is string => Boolean(id) && id !== '0';

/**
 * The leagues `mine` shares with `theirs` (all of `mine` when `theirs` is null), each as one chain
 * of seasons. Newest first.
 */
export function sharedChains<L extends LeagueStub>(mine: L[], theirs: L[] | null): SharedChain<L>[] {
  const theirIds = theirs ? new Set(theirs.map(l => l.league_id)) : null;
  const known = new Map<string, L>();
  for (const l of [...mine, ...(theirs ?? [])]) known.set(l.league_id, l);
  const shared = new Map<string, L>();
  for (const l of mine) if (!theirIds || theirIds.has(l.league_id)) shared.set(l.league_id, l);

  // A season's chain is its oldest shared ancestor, walked through every season either knows.
  const rootOf = (l: L): string => {
    let top = l.league_id;
    const seen = new Set([l.league_id]);
    let p = l.previous_league_id;
    while (linked(p) && !seen.has(p) && known.has(p)) {
      seen.add(p);
      if (shared.has(p)) top = p;
      p = known.get(p)!.previous_league_id;
    }
    return top;
  };
  const groups = new Map<string, L[]>();
  for (const l of shared.values()) {
    const r = rootOf(l);
    groups.set(r, [...(groups.get(r) ?? []), l]);
  }

  const newest = [...known.values()].reduce((m, l) => (l.season > m ? l.season : m), '');
  const chains = [...groups.values()].map(leagues => {
    leagues.sort((a, b) => a.season.localeCompare(b.season));
    const last = leagues[leagues.length - 1];
    const ids = new Set(leagues.map(l => l.league_id));
    const continued = [...known.values()].some(k => k.previous_league_id === last.league_id && !ids.has(k.league_id));
    const status: SharedLeagueStatus = last.season === newest ? 'active' : continued ? 'left' : 'ended';
    return { leagues, status };
  });
  return chains.sort((a, b) =>
    b.leagues[b.leagues.length - 1].season.localeCompare(a.leagues[a.leagues.length - 1].season)
    || b.leagues.length - a.leagues.length
    || a.leagues[a.leagues.length - 1].name.localeCompare(b.leagues[b.leagues.length - 1].name));
}

export type ChainSeasons = { chain: SharedChain; seasons: SeasonHistory[] };

const ORPHAN = 'roster:';

/**
 * A season ready to pool with other leagues': its games carry the league's name, and its orphan
 * rosters are keyed by league, so one league's "Team 3" is not another's.
 */
function tagged(s: SeasonHistory, league: string): SeasonHistory {
  const key = (id: string) => (id.startsWith(ORPHAN) ? `${ORPHAN}${s.summary.leagueId}:${id.slice(ORPHAN.length)}` : id);
  const keyOrNull = (id: string | null) => (id === null ? null : key(id));
  return {
    summary: {
      ...s.summary,
      champion: keyOrNull(s.summary.champion),
      runnerUp: keyOrNull(s.summary.runnerUp),
      rows: s.summary.rows.map(r => ({ ...r, owner: key(r.owner) })),
    },
    games: s.games.map((g): HistoryGame => ({ ...g, a: key(g.a), b: key(g.b), winner: keyOrNull(g.winner), league })),
    owners: Object.fromEntries(Object.entries(s.owners).map(([id, o]) => [key(id), o])),
  };
}

/** A season that has begun: a pre-draft season has rosters but nothing to count yet. */
function started(s: SeasonHistory): boolean {
  return s.summary.complete || s.games.length > 0 || s.summary.rows.some(r => r.chopped || games3(r.record) > 0);
}

const hasTeam = (s: SeasonHistory, id: string) => s.summary.rows.some(r => r.owner === id);
const between = (g: HistoryGame, x: string, y: string) => (g.a === x && g.b === y) || (g.a === y && g.b === x);
const involves = (g: HistoryGame, id: string) => g.a === id || g.b === id;
const chronological = (x: HistoryGame, y: HistoryGame) =>
  x.season.localeCompare(y.season) || x.week - y.week || (x.league ?? '').localeCompare(y.league ?? '');

/** The seasons of each chain that count, pooled and per league. */
function collect(data: ChainSeasons[], counts: (s: SeasonHistory) => boolean) {
  const leagues: { chain: SharedChain; name: string; seasons: SeasonHistory[] }[] = [];
  for (const { chain, seasons } of data) {
    // The league is called what it is called now (its newest season), in every season of it.
    const name = chain.leagues[chain.leagues.length - 1]?.name ?? '';
    const mine = seasons.filter(s => started(s) && counts(s)).map(s => tagged(s, name));
    if (mine.length) leagues.push({ chain, name, seasons: mine });
  }
  return { leagues, pooled: leagues.flatMap(l => l.seasons) };
}

function row(l: { chain: SharedChain; name: string; seasons: SeasonHistory[] }, refs: GameRef[], who: string, opp: string | null): CrossLeagueRow {
  const s = l.seasons;
  return {
    leagueId: s[s.length - 1].summary.leagueId,
    name: l.name,
    first: s[0].summary.season,
    last: s[s.length - 1].summary.season,
    seasons: s.length,
    status: l.chain.status,
    record: recordOf(refs),
    playoffs: recordOf(refs.filter(g => g.kind === 'playoff')),
    titles: s.filter(x => x.summary.champion === who).length,
    oppTitles: opp ? s.filter(x => x.summary.champion === opp).length : 0,
    headToHead: s.some(x => !x.summary.guillotine),
  };
}

function crossMeta(rows: CrossLeagueRow[], pooled: SeasonHistory[], counted: { kind: string }[]): CrossMeta {
  const seasons = pooled.map(s => s.summary.season).sort();
  return {
    leagues: rows.length,
    seasons: pooled.length,
    first: seasons[0] ?? '',
    last: seasons[seasons.length - 1] ?? '',
    excluded: counted.filter(g => g.kind === 'placement' || g.kind === 'consolation').length,
    forfeits: counted.filter(g => g.kind === 'forfeit').length,
    medianSeasons: pooled.filter(s => s.summary.median && !s.summary.guillotine).length,
    guillotineSeasons: pooled.filter(s => s.summary.guillotine).length,
    ended: rows.filter(r => r.status !== 'active').length,
  };
}

/** Two managers across every league both had a team in. Null when there is no such season. */
export function crossRivalryView(data: ChainSeasons[], who: string, opp: string): CrossRivalryView | null {
  const { leagues, pooled } = collect(data, s => hasTeam(s, who) && hasTeam(s, opp));
  if (!pooled.length) return null;
  const rows = leagues.map(l => {
    const refs = l.seasons.flatMap(s => s.games).filter(g => isHeadToHead(g) && between(g, who, opp))
      .sort(chronological).map(g => perspective(g, who));
    return row(l, refs, who, opp);
  }).sort((a, b) => games3(b.record) - games3(a.record) || b.seasons - a.seasons || b.last.localeCompare(a.last) || a.name.localeCompare(b.name));
  const merged = mergeSeasons(pooled);
  const rivalry = rivalryView(merged, who, opp);
  const meetings = merged.games.filter(g => between(g, who, opp));
  return { ...rivalry, view: 'xrivalry', meta: crossMeta(rows, pooled, meetings), leagues: rows };
}

/** One manager across every league they have had a team in. Null when they have none. */
export function rivalsView(data: ChainSeasons[], who: string): RivalsView | null {
  const { leagues, pooled } = collect(data, s => hasTeam(s, who));
  if (!pooled.length) return null;
  const merged = mergeSeasons(pooled);
  const mine = merged.games.filter(g => involves(g, who));
  const h2h = mine.filter(isHeadToHead).map(g => perspective(g, who));
  const regular = h2h.filter(g => g.kind === 'regular');

  const byOpp = new Map<string, GameRef[]>();
  for (const g of h2h) if (!g.opponent.startsWith(ORPHAN)) byOpp.set(g.opponent, [...(byOpp.get(g.opponent) ?? []), g]);
  const rivals: RivalRow[] = [...byOpp.entries()].map(([id, refs]) => {
    const record = recordOf(refs);
    return {
      person: person(merged, id),
      meetings: refs.length,
      record,
      pct: pct(record),
      margin: round1(refs.reduce((t, g) => t + g.us - g.them, 0) / refs.length),
      leagues: new Set(refs.map(g => g.league)).size,
    };
  }).sort((a, b) => b.meetings - a.meetings || b.pct - a.pct || a.person.name.localeCompare(b.person.name));
  const qualified = rivals.filter(r => r.meetings >= MIN_RIVAL_MEETINGS);
  const best = [...qualified].sort((a, b) => b.pct - a.pct || b.meetings - a.meetings)[0];
  const worst = [...qualified].sort((a, b) => a.pct - b.pct || b.meetings - a.meetings)[0];

  const rows = leagues.map(l => {
    const refs = l.seasons.flatMap(s => s.games).filter(g => isHeadToHead(g) && involves(g, who))
      .sort(chronological).map(g => perspective(g, who));
    return row(l, refs, who, null);
  }).sort((a, b) => b.seasons - a.seasons || b.last.localeCompare(a.last) || games3(b.record) - games3(a.record) || a.name.localeCompare(b.name));

  const myRows = pooled.flatMap(s => s.summary.rows.filter(r => r.owner === who));
  const titleSeasons = leagues.flatMap(l => l.seasons.filter(s => s.summary.champion === who).map(s => ({ season: s.summary.season, league: l.name })))
    .sort((a, b) => b.season.localeCompare(a.season) || a.league.localeCompare(b.league));
  return {
    view: 'rivals',
    meta: crossMeta(rows, pooled, mine),
    who: person(merged, who),
    all: recordOf(h2h),
    regular: recordOf(regular),
    playoffs: recordOf(h2h.filter(g => g.kind === 'playoff')),
    titles: titleSeasons.length,
    finals: titleSeasons.length + pooled.filter(s => s.summary.runnerUp === who).length,
    playoffsMade: myRows.filter(r => r.playoffs === true).length,
    playoffSeasons: myRows.filter(r => r.playoffs !== null).length,
    pointsPerGame: regular.length ? round1(regular.reduce((t, g) => t + g.us, 0) / regular.length) : 0,
    rivals: rivals.slice(0, MAX_RIVALS),
    opponents: rivals.length,
    best: best && best.pct > 0.5 ? best : null,
    worst: worst && worst.pct < 0.5 ? worst : null,
    leagues: rows,
    titleSeasons,
  };
}
