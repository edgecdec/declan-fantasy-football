import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compactSeason, type MatchupLike, type SeasonHistory } from '@/lib/history/historyGames';
import { crossRivalryView, MIN_RIVAL_MEETINGS, rivalsView, sharedChains, type ChainSeasons, type LeagueStub } from '@/lib/history/historyCross';
import {
  RIVALS_W, crossFootnote, crossRivalryImageHeight, renderCrossRivalryImage, renderRivalsImage, rivalsImageHeight, statusTag,
} from '@/lib/history/historyCrossImage';
import { makePacer } from '@/lib/history/historyPace';
import { parseHistoryRequest } from '@/lib/history/historyRequest';
import { LIVE_SEASON_MS, liveLeft, readSeason, readStoredSeason, writeSeason } from '@/lib/history/historyStore';
import { games3 } from '@/lib/history/historyViews';
import { CARD_W } from '@/lib/betting/imageKit';
import type { BracketMatch } from '@/lib/betting/playoffBracket';
import {
  BOTH_SCOPES_NOTE, NO_CHANNEL_LEAGUE_NOTE, VIEW_IGNORED_NOTE, crossFooterText, historySummary, historyTitle, opponentChoices,
  planHistory, renderHistoryText,
} from '../bot/src/historyView';

/**
 * /history across every league: which leagues two managers shared (including ones nobody renewed),
 * how seasons group into one league, and the rivalry and career numbers pooled across them. Synthetic
 * leagues and managers throughout.
 */

// ---------------------------------------------------------------- finding shared leagues

const stub = (id: string, season: string, prev: string | null = null, name = `League ${id}`): LeagueStub =>
  ({ league_id: id, name, season, previous_league_id: prev, status: 'complete' });

test('shared leagues: chains by previous_league_id, a stopped league kept and marked', () => {
  const mine = [
    stub('a21', '2021', null, 'Alpha'), stub('a22', '2022', 'a21', 'Alpha'),          // both, then nobody renewed it
    stub('b23', '2023', null, 'Beta'), stub('b24', '2024', 'b23', 'Beta'),            // both, then only me
    stub('b25', '2025', 'b24', 'Beta'), stub('b26', '2026', 'b25', 'Beta'),
    stub('c24', '2024', null, 'Gamma'), stub('c25', '2025', 'c24', 'Gamma'), stub('c26', '2026', 'c25', 'Gamma Renamed'),
    stub('m26', '2026', null, 'Mine only'),
  ];
  const theirs = [
    stub('a21', '2021', null, 'Alpha'), stub('a22', '2022', 'a21', 'Alpha'),
    stub('b23', '2023', null, 'Beta'), stub('b24', '2024', 'b23', 'Beta'),
    stub('c24', '2024', null, 'Gamma'), stub('c26', '2026', 'c25', 'Gamma Renamed'),    // sat 2025 out
  ];
  const chains = sharedChains(mine, theirs);
  const view = chains.map(c => [c.leagues.map(l => l.league_id).join(','), c.status]);
  assert.deepEqual(view, [
    ['c24,c26', 'active'],
    ['b23,b24', 'left'],
    ['a21,a22', 'ended'],
  ], 'a season one of them sat out does not split a league; mine-only leagues are not shared');
  assert.equal(statusTag({ status: 'ended', last: '2022' }), 'ended 2022');
  assert.equal(statusTag({ status: 'left', last: '2024' }), 'until 2024');
  assert.equal(statusTag({ status: 'active', last: '2026' }), null);
});

test('shared leagues: a league re-made without the link is its own league, and "0" is no link', () => {
  const both = [stub('g25', '2025', '0', 'Guillotine'), stub('g26', '2026', null, 'Guillotine')];
  const chains = sharedChains(both, both);
  assert.equal(chains.length, 2, 'no guessing at a merge by name');
  assert.deepEqual(chains.map(c => c.status), ['active', 'ended']);
});

test('shared leagues: none in common is none, and one manager alone gets all of theirs', () => {
  assert.deepEqual(sharedChains([stub('x', '2025')], [stub('y', '2025')]), []);
  const alone = sharedChains([stub('p21', '2021'), stub('p22', '2022', 'p21'), stub('q22', '2022')], null);
  assert.deepEqual(alone.map(c => c.leagues.length), [2, 1]);
});

// ---------------------------------------------------------------- pooled numbers

type Week = [number, number, number][]; // roster, matchup, points

/** One synthetic league-season, through compactSeason as the server builds it. */
function season(o: {
  id: string; name: string; year: string; owners: Record<number, string>; weeks: Record<number, Week>;
  winners?: BracketMatch[]; losers?: BracketMatch[]; settings?: Record<string, unknown>; status?: string;
  records?: Record<number, [number, number]>;
}): SeasonHistory {
  const matchups = new Map<number, MatchupLike[]>();
  for (const [w, rows] of Object.entries(o.weeks)) matchups.set(Number(w), rows.map(([roster_id, matchup_id, points]) => ({ roster_id, matchup_id, points })));
  const ids = Object.keys(o.owners).map(Number);
  return compactSeason({
    league: { league_id: o.id, name: o.name, season: o.year, status: o.status ?? 'complete', settings: { playoff_week_start: 3, playoff_round_type: 0, ...o.settings } },
    rosters: ids.map(id => ({
      roster_id: id, owner_id: o.owners[id].startsWith('roster:') ? null : o.owners[id],
      settings: { wins: o.records?.[id]?.[0] ?? 1, losses: o.records?.[id]?.[1] ?? 1, ties: 0, fpts: 100, fpts_decimal: 0 },
    })),
    rosterToOwner: o.owners,
    ownerNames: Object.fromEntries(Object.entries(o.owners).map(([id, x]) => [x, x.startsWith('roster:') ? `Team ${id}` : x])),
    winnersBracket: o.winners ?? [],
    losersBracket: o.losers ?? [],
    matchups,
    throughWeek: 99,
  });
}

const FOUR = { 1: 'ann', 2: 'bob', 3: 'cat', 4: 'dan' };
/** Semis in week 3, final and 3rd place in week 4. */
const bracket = (final: [number, number], third: [number, number]): BracketMatch[] => [
  { r: 1, m: 1, t1: 1, t2: 4, w: final[0] === 1 || final[1] === 1 ? 1 : 4, l: final[0] === 1 || final[1] === 1 ? 4 : 1 },
  { r: 1, m: 2, t1: 2, t2: 3, w: final[0] === 2 || final[1] === 2 ? 2 : 3, l: final[0] === 2 || final[1] === 2 ? 3 : 2 },
  { r: 2, m: 3, t1: final[0], t2: final[1], w: final[0], l: final[1], p: 1 },
  { r: 2, m: 4, t1: third[0], t2: third[1], w: third[0], l: third[1], p: 3 },
];

// Alpha, 2024: ann beats bob in week 1, loses to him in week 2, then beats him in the final.
const alpha24 = season({
  id: 'a24', name: 'Alpha', year: '2024', owners: FOUR,
  weeks: {
    1: [[1, 1, 120], [2, 1, 100], [3, 2, 90], [4, 2, 95]],
    2: [[1, 1, 90], [2, 1, 110], [3, 2, 100], [4, 2, 0]],    // dan forfeits to cat
    3: [[1, 1, 130], [4, 1, 100], [2, 2, 120], [3, 2, 110]],
    4: [[1, 1, 140], [2, 1, 135], [3, 2, 80], [4, 2, 90]],
  },
  winners: bracket([1, 2], [4, 3]),
});
// Alpha, 2025, median on: bob beats ann in week 1; dan wins the title over cat (a tie: the bracket
// decides); ann beats bob in the 3rd-place game.
const alpha25 = season({
  id: 'a25', name: 'Alpha', year: '2025', owners: FOUR, settings: { league_average_match: 1 },
  weeks: {
    1: [[1, 1, 100], [2, 1, 150], [3, 2, 90], [4, 2, 95]],
    2: [[1, 1, 100], [3, 1, 90], [2, 2, 100], [4, 2, 90]],
    3: [[1, 1, 100], [4, 1, 110], [2, 2, 120], [3, 2, 130]],
    4: [[2, 1, 140], [3, 1, 100], [1, 2, 145], [4, 2, 100]],
  },
  winners: [
    { r: 1, m: 1, t1: 1, t2: 4, w: 4, l: 1 },
    { r: 1, m: 2, t1: 2, t2: 3, w: 3, l: 2 },
    { r: 2, m: 3, t1: 4, t2: 3, w: 4, l: 3, p: 1 },
    { r: 2, m: 4, t1: 1, t2: 2, w: 1, l: 2, p: 3 },
  ],
});
// Beta, 2022 only (nobody renewed it): ann and bob meet once, and an orphan "Team 3" plays.
const beta22 = season({
  id: 'b22', name: 'Beta', year: '2022', owners: { 1: 'ann', 2: 'bob', 3: 'roster:3', 4: 'eve' }, settings: { playoff_week_start: 0 },
  weeks: { 1: [[1, 1, 200], [2, 1, 50], [3, 2, 90], [4, 2, 95]], 2: [[1, 1, 100], [3, 1, 90], [2, 2, 100], [4, 2, 90]] },
});
// Gamma, 2025: a guillotine, no opponents at all.
const gamma25 = season({ id: 'g25', name: 'Gamma', year: '2025', owners: FOUR, settings: { type: 3 }, weeks: {} });
// Delta, this season, pre-draft: rosters and nothing else, so it counts for nothing.
const delta26 = season({ id: 'd26', name: 'Delta', year: '2026', owners: FOUR, status: 'pre_draft', weeks: {}, records: { 1: [0, 0], 2: [0, 0], 3: [0, 0], 4: [0, 0] } });
// Epsilon: a league of ann's with an orphan of the same roster id as Beta's.
const eps25 = season({
  id: 'e25', name: 'Epsilon', year: '2025', owners: { 1: 'ann', 3: 'roster:3' }, settings: { playoff_week_start: 0 },
  weeks: { 1: [[1, 1, 100], [3, 1, 90]] },
});

const chain = (seasons: SeasonHistory[], status: 'active' | 'ended' | 'left' = 'active'): ChainSeasons => ({
  chain: { leagues: seasons.map(s => stub(s.summary.leagueId, s.summary.season, null, s.summary.name)), status },
  seasons,
});
const DATA = [chain([alpha24, alpha25]), chain([beta22], 'ended'), chain([gamma25]), chain([delta26]), chain([eps25])];

test('two managers across leagues: one record, league by league, consolation, median and forfeits apart', () => {
  const v = crossRivalryView(DATA, 'ann', 'bob')!;
  // Alpha 2024: W wk1, L wk2, W final. Alpha 2025: L wk1, and the 3rd-place game is placement. Beta: W.
  assert.deepEqual(v.all, { w: 3, l: 2, t: 0 });
  assert.deepEqual(v.regular, { w: 2, l: 2, t: 0 });
  assert.deepEqual(v.playoffs, { w: 1, l: 0, t: 0 });
  assert.deepEqual(v.side, { w: 1, l: 0, t: 0 }, 'the 3rd-place game is a meeting, not head-to-head');
  assert.equal(v.meta.excluded, 1);
  assert.equal(v.meta.forfeits, 0, 'dan forfeited to cat, not to either of these two');
  assert.equal(v.meta.medianSeasons, 1);
  assert.equal(v.meta.guillotineSeasons, 1);
  assert.equal(v.meta.seasons, 4, 'Delta has not started, so it is not a season yet');
  assert.equal(v.meta.ended, 1);
  assert.deepEqual(v.leagues.map(r => [r.name, rec(r.record), r.seasons, r.titles, r.oppTitles, r.status, r.headToHead]), [
    ['Alpha', '2-2', 2, 1, 0, 'active', true],
    ['Beta', '1-0', 1, 0, 0, 'ended', true],
    ['Gamma', '0-0', 1, 0, 0, 'active', false],
  ]);
  assert.equal(v.biggestWin?.league, 'Beta', 'a pooled game says which league it was in');
  assert.deepEqual([v.biggestWin?.us, v.biggestWin?.them], [200, 50]);
  assert.deepEqual(v.playoffGames.map(g => [g.season, g.label, g.league]), [['2024', 'final', 'Alpha']]);
  assert.deepEqual(v.bySeason.map(s => [s.season, rec(s.record)]), [['2022', '1-0'], ['2024', '2-1'], ['2025', '0-1']]);
  assert.equal(v.streak, 'L1');
  assert.deepEqual(crossFootnote(v.meta), [
    'regular season + playoffs · median games not counted',
    '1 consolation/placement game left out · 1 guillotine season: no head-to-head',
  ]);
});

test('two managers who never both had a team: nothing to show', () => {
  assert.equal(crossRivalryView(DATA, 'eve', 'cat'), null);
  assert.equal(crossRivalryView([chain([delta26])], 'ann', 'bob'), null, 'a season not yet started is not shared history');
});

test('one manager across every league: totals, titles, and rivals by meetings', () => {
  const v = rivalsView(DATA, 'ann')!;
  // Alpha 24: W bob, L bob, W dan (semi), W bob (final). Alpha 25: L bob, W cat, L dan (semi); the
  // 3rd-place game is placement. Beta: W bob, W its Team 3. Epsilon: W its Team 3.
  assert.equal(games3(v.all), 10);
  assert.equal(v.titles, 1);
  assert.equal(v.finals, 1);
  assert.deepEqual(v.titleSeasons, [{ season: '2024', league: 'Alpha' }]);
  assert.equal(v.meta.leagues, 4, 'Alpha, Beta, Gamma and Epsilon; Delta has not started');
  assert.deepEqual(v.rivals.map(r => [r.person.name, r.meetings, rec(r.record), r.leagues]), [
    ['bob', 5, '3-2', 2],
    ['dan', 2, '1-1', 1],
    ['cat', 1, '1-0', 1],
  ], 'orphan rosters are no one\'s rival');
  assert.equal(v.opponents, 3);
  assert.equal(v.best?.person.name, 'bob', `the only one with ${MIN_RIVAL_MEETINGS} meetings, and a winning record`);
  assert.equal(v.worst, null, 'nobody qualifies with a losing one');
  assert.equal(v.rivals[0].margin, 21, '(150 + 20 - 20 + 5 - 50) / 5');
  assert.deepEqual(v.leagues.map(r => r.name), ['Alpha', 'Epsilon', 'Gamma', 'Beta'], 'most seasons, then the latest, then most games');
  assert.equal(rivalsView(DATA, 'nobody'), null);
});

test('orphan rosters in two leagues stay two teams', () => {
  const v = rivalsView(DATA, 'ann')!;
  // Both leagues' roster 3 were beaten; neither is a rival, and they were not merged into one 2-0 "Team 3".
  assert.ok(v.rivals.every(r => !r.person.userId.startsWith('roster:')));
  assert.equal(games3(v.all) - v.rivals.reduce((t, r) => t + r.meetings, 0), 2);
});

const rec = (r: { w: number; l: number; t: number }) => (r.t ? `${r.w}-${r.l}-${r.t}` : `${r.w}-${r.l}`);

// ---------------------------------------------------------------- cards and text

async function png(res: Response): Promise<{ w: number; h: number }> {
  assert.equal(res.headers.get('content-type'), 'image/png');
  const buf = Buffer.from(await res.arrayBuffer());
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

test('cross-league cards render at their computed heights', async () => {
  const x = crossRivalryView(DATA, 'ann', 'bob')!;
  const a = await png(renderCrossRivalryImage(x));
  assert.deepEqual([a.w, a.h], [CARD_W, crossRivalryImageHeight(x)]);
  const r = rivalsView(DATA, 'ann')!;
  const b = await png(renderRivalsImage(r));
  assert.deepEqual([b.w, b.h], [RIVALS_W, rivalsImageHeight(r)]);
});

test('bot: titles, the line beside the card, and a text version inside one embed', () => {
  const x = crossRivalryView(DATA, 'ann', 'bob')!;
  assert.equal(historyTitle(x), 'ann vs bob — every league');
  assert.match(historySummary(x), /^\*\*3-2\*\* across 3 leagues \(regular 2-2, playoffs 1-0\) · streak L1/);
  const text = renderHistoryText(x);
  assert.equal(text.url, undefined, 'no single league to link');
  assert.match(text.description!, /\*\*Beta\*\* 2022 · 1-0 · ended 2022/);
  assert.match(crossFooterText(x.meta), /1 consolation\/placement game left out/);

  const r = rivalsView(DATA, 'ann')!;
  assert.match(historySummary(r), /^\*\*\d+-\d+\*\* across 4 leagues and 5 seasons/);
  assert.match(renderHistoryText(r).description!, /1\. \*\*bob\*\* 5 met · 3-2/);
  assert.ok(renderHistoryText(r).description!.length <= 4096);

  const many = Array.from({ length: 40 }, (_, i) => ({ userId: String(i), name: `Manager ${'y'.repeat(120)} ${i}`, leagues: 3 }));
  const choices = opponentChoices(many, '');
  assert.equal(choices.length, 25);
  assert.ok(choices.every(c => c.name.length <= 100));
});

test('which league /history reads: league:, then all_leagues, then the channel, then every league with a note', () => {
  const plan = (o: Partial<Parameters<typeof planHistory>[0]>) =>
    planHistory({ league: false, allLeagues: false, opponent: false, view: null, channelLeague: false, ...o });

  // 1. A typed league wins, over all_leagues too, and the reply says so.
  assert.deepEqual(plan({ league: true, channelLeague: true }), { scope: 'typed', view: 'matrix', notes: [] });
  assert.deepEqual(plan({ league: true, opponent: true }), { scope: 'typed', view: 'rivalry', notes: [] });
  assert.deepEqual(plan({ league: true, view: 'league' }), { scope: 'typed', view: 'league', notes: [] });
  assert.deepEqual(plan({ league: true, allLeagues: true, opponent: true }), { scope: 'typed', view: 'rivalry', notes: [BOTH_SCOPES_NOTE] });

  // 2. all_leagues: every league, even in a channel that watches one.
  assert.deepEqual(plan({ allLeagues: true, channelLeague: true }), { scope: 'every', view: 'rivals', notes: [] });
  assert.deepEqual(plan({ allLeagues: true, opponent: true, channelLeague: true }), { scope: 'every', view: 'xrivalry', notes: [] });
  assert.deepEqual(plan({ allLeagues: true, view: 'career' }), { scope: 'every', view: 'rivals', notes: [] });
  assert.deepEqual(plan({ allLeagues: true, view: 'matrix' }), { scope: 'every', view: 'rivals', notes: [VIEW_IGNORED_NOTE] });

  // 3. Otherwise the channel's league, as before: the grid, a rivalry, or the view asked for.
  assert.deepEqual(plan({ channelLeague: true }), { scope: 'channel', view: 'matrix', notes: [] });
  assert.deepEqual(plan({ channelLeague: true, opponent: true }), { scope: 'channel', view: 'rivalry', notes: [] });
  assert.deepEqual(plan({ channelLeague: true, view: 'career' }), { scope: 'channel', view: 'career', notes: [] });

  // 4. No league anywhere (a DM, an unwatched server): every league, saying why.
  assert.deepEqual(plan({}), { scope: 'every', view: 'rivals', notes: [NO_CHANNEL_LEAGUE_NOTE] });
  assert.deepEqual(plan({ opponent: true }), { scope: 'every', view: 'xrivalry', notes: [NO_CHANNEL_LEAGUE_NOTE] });
  assert.deepEqual(plan({ view: 'league' }), { scope: 'every', view: 'rivals', notes: [NO_CHANNEL_LEAGUE_NOTE, VIEW_IGNORED_NOTE] });
  assert.match(NO_CHANNEL_LEAGUE_NOTE, /`league:` or `all_leagues:true`/);
});

test('the request: the cross-league views and their autocomplete need no league', () => {
  const p = (q: string) => parseHistoryRequest(new URLSearchParams(q));
  for (const view of ['rivals', 'xrivalry', 'opponents']) {
    const r = p(`view=${view}&username=someone&opponent=other`);
    assert.ok(r.ok && r.view === view && r.leagueId === '', view);
  }
  assert.equal(p('view=matrix').ok, false, 'a league view still needs its league');
});

// ---------------------------------------------------------------- pace and the season cache

test('the pace: a burst goes at once, then the average holds, in order', async () => {
  let now = 0;
  const pacer = makePacer(10, 20, { now: () => now, sleep: async ms => { now += ms; } });
  const order: number[] = [];
  await Promise.all(Array.from({ length: 5 }, (_, i) => pacer.take(4).then(() => order.push(i))));
  assert.equal(now, 0, 'twenty calls fit the burst');
  await pacer.take(100);
  assert.ok(now >= 2000 && now <= 2100, `a take bigger than the bucket waits for a full one: ${now}`);
  await pacer.take(10);
  assert.ok(now >= 2000 + 9000, `then its debt is paid before the next: ${now}`);
  assert.deepEqual(order, [0, 1, 2, 3, 4]);
});

test('the season cache: a finished season kept for good, a running one only for its week and a while', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-cache-'));
  const before = process.env.HISTORY_CACHE_DIR;
  process.env.HISTORY_CACHE_DIR = dir;
  try {
    await writeSeason('1234567', 'final', alpha24, 0);
    assert.deepEqual(await readSeason('1234567', 'final', 365 * 86_400_000), alpha24);
    await writeSeason('7654321', 'wk5', alpha25, 0);
    assert.deepEqual(await readSeason('7654321', 'wk5', 60_000), alpha25);
    assert.equal(await readSeason('7654321', 'wk6', 60_000), null, 'another week finished: read it again');
    assert.deepEqual(await readSeason('7654321', 'wk5', 11 * 3_600_000), alpha25, 'twelve hours within a week: the key changes each week anyway');
    assert.equal(await readSeason('7654321', 'wk5', 13 * 3_600_000), null, 'but not for ever, for stat corrections');
    // Read back from disk, a season keeps only the rest of its twelve hours in memory, never less than a minute.
    assert.equal((await readStoredSeason('7654321', 'wk5', 3_600_000))?.at, 0);
    assert.equal(liveLeft(0, 3 * 3_600_000), LIVE_SEASON_MS - 3 * 3_600_000);
    assert.equal(liveLeft(0, LIVE_SEASON_MS + 5_000), 60_000);
    await writeSeason('../escape', 'final', alpha24);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['1234567.json', '7654321.json'], 'only numeric ids become files');
    fs.writeFileSync(path.join(dir, '1111111.json'), '{"v":0,"key":"final","at":0,"season":{}}');
    assert.equal(await readSeason('1111111', 'final'), null, 'an old format is never read');
  } finally {
    if (before === undefined) delete process.env.HISTORY_CACHE_DIR;
    else process.env.HISTORY_CACHE_DIR = before;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
