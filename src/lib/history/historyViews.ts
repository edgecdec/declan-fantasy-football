import type {
  CareerView, ChampionRow, GameRef, HistoryGame, HistoryMeta, HistoryPerson, LeagueHistoryData, LeagueRecords,
  LeagueView, MatrixManager, MatrixView, Record3, RivalryView,
} from '@/lib/history/historyTypes';

/**
 * What /history shows, from a league's games (historyGames.ts). Pure, so every number on a card is
 * testable without Sleeper.
 *
 * Head-to-head means the regular season and the championship bracket. Consolation and placement
 * games are real games but not a rivalry's headline, so they are counted apart and the count is
 * reported, and a median league's games against the median were never against anybody.
 */

const HEAD_TO_HEAD = new Set(['regular', 'playoff']);
/** Regular season or the championship bracket: the games every head-to-head number counts. */
export const isHeadToHead = (g: { kind: string }) => HEAD_TO_HEAD.has(g.kind);
/** Meetings before "owns" / "owned by" means anything. */
const MIN_RIVALRY_GAMES = 3;

const zero = (): Record3 => ({ w: 0, l: 0, t: 0 });
const add = (r: Record3, res: GameRef['result']) => {
  if (res === 'W') r.w++;
  else if (res === 'L') r.l++;
  else r.t++;
  return r;
};
export const games3 = (r: Record3) => r.w + r.l + r.t;
/** Win share with a tie as half: the order of every list here. */
export const pct = (r: Record3) => (games3(r) ? (r.w + r.t / 2) / games3(r) : 0);
/**
 * One decimal, rounding a half up. The epsilon is for binary fractions: 1575.6 / 8 is 196.95 on
 * paper but 196.94999… as a double, and a plain Math.round would print 196.9 beside a 197.0.
 */
export const round1 = (n: number) => Math.round(n * 10 + 1e-7) / 10;

export function recordOf(refs: GameRef[]): Record3 {
  return refs.reduce((r, g) => add(r, g.result), zero());
}

export function perspective(g: HistoryGame, who: string): GameRef {
  const mine = g.a === who;
  return {
    season: g.season,
    label: g.label,
    kind: g.kind,
    weeks: g.weeks,
    us: mine ? g.pa : g.pb,
    them: mine ? g.pb : g.pa,
    result: g.winner === null ? 'T' : g.winner === who ? 'W' : 'L',
    opponent: mine ? g.b : g.a,
    ...(g.league ? { league: g.league } : {}),
  };
}

const involves = (g: HistoryGame, id: string) => g.a === id || g.b === id;

/** "W3", "L1", or a dash before any game. */
export function streakOf(refs: GameRef[]): string {
  if (!refs.length) return '—';
  const last = refs[refs.length - 1].result;
  let n = 0;
  for (let i = refs.length - 1; i >= 0 && refs[i].result === last; i--) n++;
  return `${last}${n}`;
}

export function longestRun(refs: GameRef[], result: 'W' | 'L'): number {
  let best = 0, n = 0;
  for (const g of refs) {
    n = g.result === result ? n + 1 : 0;
    best = Math.max(best, n);
  }
  return best;
}

const isSide = (g: { kind: string }) => g.kind === 'placement' || g.kind === 'consolation';
const isForfeit = (g: { kind: string }) => g.kind === 'forfeit';

function meta(d: LeagueHistoryData, games: { kind: string }[]): HistoryMeta {
  return {
    leagueId: d.leagueId,
    leagueName: d.name,
    seasons: d.seasons.length,
    first: d.seasons[0]?.season ?? '',
    last: d.seasons[d.seasons.length - 1]?.season ?? '',
    excluded: games.filter(isSide).length,
    forfeits: games.filter(isForfeit).length,
    medianSeasons: d.seasons.filter(s => s.median && !s.guillotine).map(s => s.season),
    guillotineSeasons: d.seasons.filter(s => s.guillotine).map(s => s.season),
  };
}

export function person(d: LeagueHistoryData, id: string): HistoryPerson {
  return d.people[id] ?? { userId: id, name: id.startsWith('roster:') ? 'orphan team' : 'unknown', avatar: null };
}

/** Did this manager ever have a team in the league? */
export function playedIn(d: LeagueHistoryData, id: string): boolean {
  return d.seasons.some(s => s.rows.some(r => r.owner === id));
}

/** A typed opponent: a user id, or any name they have gone by in the league. */
export function findManager(d: LeagueHistoryData, typed: string): string | null {
  const q = typed.trim().toLowerCase();
  if (!q) return null;
  if (d.people[typed.trim()]) return typed.trim();
  const exact = Object.entries(d.aliases).find(([, names]) => names.includes(q));
  if (exact) return exact[0];
  const partial = Object.entries(d.aliases).filter(([, names]) => names.some(n => n.includes(q)));
  return partial.length === 1 ? partial[0][0] : null;
}

/** Managers for an autocomplete: everyone who had a team, most seasons first. */
export function managerList(d: LeagueHistoryData): { userId: string; name: string; seasons: number }[] {
  const seasons = new Map<string, number>();
  for (const s of d.seasons) for (const r of s.rows) {
    if (r.owner.startsWith('roster:')) continue;
    seasons.set(r.owner, (seasons.get(r.owner) ?? 0) + 1);
  }
  return [...seasons.entries()]
    .map(([userId, n]) => ({ userId, name: person(d, userId).name, seasons: n }))
    .sort((a, b) => b.seasons - a.seasons || a.name.localeCompare(b.name));
}

function titlesOf(d: LeagueHistoryData): Map<string, { titles: number; finals: number }> {
  const out = new Map<string, { titles: number; finals: number }>();
  const bump = (id: string | null, title: boolean) => {
    if (!id) return;
    const t = out.get(id) ?? { titles: 0, finals: 0 };
    if (title) t.titles++;
    t.finals++;
    out.set(id, t);
  };
  for (const s of d.seasons) {
    bump(s.champion, true);
    bump(s.runnerUp, false);
  }
  return out;
}

/** The whole league, every manager against every other, best head-to-head record first. */
export function matrixView(d: LeagueHistoryData, who: string | null): MatrixView {
  const h2h = d.games.filter(g => HEAD_TO_HEAD.has(g.kind));
  const ids = [...new Set(d.seasons.flatMap(s => s.rows.map(r => r.owner)))];
  const titles = titlesOf(d);
  const seasonsOf = (id: string) => d.seasons.filter(s => s.rows.some(r => r.owner === id)).length;
  const managers: MatrixManager[] = ids.map(id => {
    const record = recordOf(h2h.filter(g => involves(g, id)).map(g => perspective(g, id)));
    return { ...person(d, id), titles: titles.get(id)?.titles ?? 0, record, pct: pct(record), seasons: seasonsOf(id) };
  })
    // Nobody who never played a head-to-head game: a guillotine-only manager has no row to show.
    .filter(m => games3(m.record) > 0)
    .sort((a, b) => b.pct - a.pct || b.titles - a.titles || games3(b.record) - games3(a.record) || a.name.localeCompare(b.name));
  const index = new Map(managers.map((m, i) => [m.userId, i]));
  const cells: (Record3 | null)[][] = managers.map(() => managers.map(() => null));
  for (const g of h2h) {
    const i = index.get(g.a), j = index.get(g.b);
    if (i === undefined || j === undefined) continue;
    const ab = (cells[i][j] ??= zero()), ba = (cells[j][i] ??= zero());
    add(ab, perspective(g, g.a).result);
    add(ba, perspective(g, g.b).result);
  }
  return {
    view: 'matrix',
    meta: meta(d, d.games),
    who: who && index.has(who) ? person(d, who) : null,
    managers,
    cells,
  };
}

export function rivalryView(d: LeagueHistoryData, who: string, opp: string): RivalryView {
  const meetings = d.games.filter(g => involves(g, who) && involves(g, opp)).map(g => perspective(g, who));
  const games = meetings.filter(g => HEAD_TO_HEAD.has(g.kind));
  const side = meetings.filter(isSide);
  const margin = (g: GameRef) => g.us - g.them;
  const pick = (list: GameRef[], better: (x: GameRef, y: GameRef) => boolean) =>
    list.reduce<GameRef | null>((best, g) => (best === null || better(g, best) ? g : best), null);
  const wins = games.filter(g => g.result === 'W'), losses = games.filter(g => g.result === 'L');
  const seasons = [...new Set(games.map(g => g.season))];
  return {
    view: 'rivalry',
    meta: meta(d, meetings),
    who: person(d, who),
    opponent: person(d, opp),
    all: recordOf(games),
    regular: recordOf(games.filter(g => g.kind === 'regular')),
    playoffs: recordOf(games.filter(g => g.kind === 'playoff')),
    side: recordOf(side),
    pf: round1(games.reduce((t, g) => t + g.us, 0)),
    pa: round1(games.reduce((t, g) => t + g.them, 0)),
    perGameFor: games.length ? round1(games.reduce((t, g) => t + g.us, 0) / games.length) : 0,
    perGameAgainst: games.length ? round1(games.reduce((t, g) => t + g.them, 0) / games.length) : 0,
    streak: streakOf(games),
    longestWin: longestRun(games, 'W'),
    longestLoss: longestRun(games, 'L'),
    // The earliest wins a tie: a record stands until it is beaten.
    biggestWin: pick(wins, (x, y) => margin(x) > margin(y)),
    worstLoss: pick(losses, (x, y) => margin(x) < margin(y)),
    closest: pick(games.filter(g => g.result !== 'T'), (x, y) => Math.abs(margin(x)) < Math.abs(margin(y))),
    playoffGames: games.filter(g => g.kind === 'playoff'),
    bySeason: seasons.map(season => ({ season, record: recordOf(games.filter(g => g.season === season)) })),
    games,
  };
}

function records(d: LeagueHistoryData): LeagueRecords {
  // Scores and margins from single-week games only: a two-week round's aggregate is no week's score.
  const single = d.games.filter(g => HEAD_TO_HEAD.has(g.kind) && g.weeks === 1);
  const sides = single.flatMap(g => [
    { id: g.a, points: g.pa, opp: g.b, g },
    { id: g.b, points: g.pb, opp: g.a, g },
  ]);
  const scoreRecord = (s: (typeof sides)[number] | undefined) =>
    s ? { person: person(d, s.id), points: s.points, opponent: person(d, s.opp), season: s.g.season, label: s.g.label } : null;
  const first = <T,>(list: T[], better: (x: T, y: T) => boolean) =>
    list.reduce<T | undefined>((best, x) => (best === undefined || better(x, best) ? x : best), undefined);
  const gameRecord = (g: HistoryGame | undefined) => {
    if (!g) return null;
    const aWon = g.winner === g.a;
    return {
      winner: person(d, aWon ? g.a : g.b), loser: person(d, aWon ? g.b : g.a),
      won: aWon ? g.pa : g.pb, lost: aWon ? g.pb : g.pa, season: g.season, label: g.label,
    };
  };
  const gap = (g: HistoryGame) => Math.abs(g.pa - g.pb);

  let streak: LeagueRecords['winStreak'] = null;
  for (const id of Object.keys(d.people)) {
    const refs = d.games.filter(g => HEAD_TO_HEAD.has(g.kind) && involves(g, id)).map(g => perspective(g, id));
    let n = 0, from = 0;
    refs.forEach((g, i) => {
      if (g.result !== 'W') { n = 0; return; }
      if (n === 0) from = i;
      n++;
      if (!streak || n > streak.n) {
        streak = { person: person(d, id), n, from: `${refs[from].season} ${refs[from].label}`, to: `${g.season} ${g.label}` };
      }
    });
  }

  const rows = d.seasons.filter(s => !s.guillotine).flatMap(s => s.rows.map(r => ({ ...r, season: s.season, median: s.median })))
    .filter(r => games3(r.record) > 0);
  const best = first(rows, (x, y) => pct(x.record) > pct(y.record) || (pct(x.record) === pct(y.record) && x.pf > y.pf));
  const scoring = d.seasons.flatMap(s => {
    const regular = d.games.filter(g => g.season === s.season && g.kind === 'regular');
    return s.rows.map(r => {
      const mine = regular.filter(g => involves(g, r.owner)).map(g => perspective(g, r.owner));
      return { id: r.owner, season: s.season, perGame: mine.length ? mine.reduce((t, g) => t + g.us, 0) / mine.length : 0, n: mine.length };
    });
  }).filter(x => x.n > 0);
  const top = first(scoring, (x, y) => x.perGame > y.perGame);

  return {
    highScore: scoreRecord(first(sides, (x, y) => x.points > y.points)),
    lowScore: scoreRecord(first(sides.filter(s => s.points > 0), (x, y) => x.points < y.points)),
    blowout: gameRecord(first(single.filter(g => g.winner), (x, y) => gap(x) > gap(y))),
    closest: gameRecord(first(single.filter(g => g.winner), (x, y) => gap(x) < gap(y))),
    winStreak: streak,
    bestSeason: best ? { person: person(d, best.owner), season: best.season, record: best.record, median: best.median } : null,
    bestScoring: top ? { person: person(d, top.id), season: top.season, perGame: round1(top.perGame) } : null,
  };
}

/** Champions by season, who has the most, and the league's records. */
export function leagueView(d: LeagueHistoryData, who: string | null): LeagueView {
  const champions: ChampionRow[] = [...d.seasons].reverse().map(s => {
    const seed = s.rows.find(r => r.place === 1);
    const mine = who ? s.rows.find(r => r.owner === who) : undefined;
    return {
      season: s.season,
      guillotine: s.guillotine,
      complete: s.complete,
      champion: s.champion ? person(d, s.champion) : null,
      runnerUp: s.runnerUp ? person(d, s.runnerUp) : null,
      topSeed: seed && !s.guillotine ? { ...person(d, seed.owner), record: seed.record } : null,
      you: mine ? { place: mine.place, record: mine.record, finish: mine.finish, chopped: mine.chopped } : null,
    };
  });
  const titles = [...titlesOf(d).entries()]
    .filter(([, t]) => t.titles > 0)
    .map(([id, t]) => ({ person: person(d, id), ...t }))
    .sort((a, b) => b.titles - a.titles || b.finals - a.finals || a.person.name.localeCompare(b.person.name));
  return {
    view: 'league',
    meta: meta(d, d.games),
    who: who && playedIn(d, who) ? person(d, who) : null,
    champions,
    titles,
    records: records(d),
  };
}

/** One manager's seasons in the league. */
export function careerView(d: LeagueHistoryData, who: string): CareerView {
  const mine = d.games.filter(g => involves(g, who)).map(g => perspective(g, who));
  const h2h = mine.filter(g => HEAD_TO_HEAD.has(g.kind));
  const regular = h2h.filter(g => g.kind === 'regular');
  const seasons = [...d.seasons].reverse().flatMap(s => {
    const r = s.rows.find(x => x.owner === who);
    return r ? [{
      season: s.season, record: r.record, place: r.place, teams: s.rows.length, pf: r.pf, finish: r.finish,
      playoffs: r.playoffs, complete: s.complete, guillotine: s.guillotine, chopped: r.chopped,
    }] : [];
  });
  const sleeperRecord = seasons.filter(s => !s.guillotine).reduce((t, s) => ({ w: t.w + s.record.w, l: t.l + s.record.l, t: t.t + s.record.t }), zero());

  const byOpp = new Map<string, GameRef[]>();
  for (const g of h2h) byOpp.set(g.opponent, [...(byOpp.get(g.opponent) ?? []), g]);
  const rivals = [...byOpp.entries()]
    .filter(([, gs]) => gs.length >= MIN_RIVALRY_GAMES)
    .map(([id, gs]) => ({ person: person(d, id), record: recordOf(gs) }));
  const owns = rivals.filter(r => pct(r.record) > 0.5)
    .sort((a, b) => pct(b.record) - pct(a.record) || games3(b.record) - games3(a.record))[0] ?? null;
  const ownedBy = rivals.filter(r => pct(r.record) < 0.5)
    .sort((a, b) => pct(a.record) - pct(b.record) || games3(b.record) - games3(a.record))[0] ?? null;

  const titles = d.seasons.filter(s => s.champion === who).length;
  return {
    view: 'career',
    meta: meta(d, mine),
    who: person(d, who),
    all: recordOf(h2h),
    regular: recordOf(regular),
    playoffs: recordOf(h2h.filter(g => g.kind === 'playoff')),
    sleeperRecord,
    titles,
    finals: titles + d.seasons.filter(s => s.runnerUp === who).length,
    playoffsMade: seasons.filter(s => s.playoffs === true).length,
    playoffSeasons: seasons.filter(s => s.playoffs !== null).length,
    pointsPerGame: regular.length ? round1(regular.reduce((t, g) => t + g.us, 0) / regular.length) : 0,
    seasons,
    owns,
    ownedBy,
  };
}
