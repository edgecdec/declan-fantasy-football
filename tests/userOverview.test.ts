import test from 'node:test';
import assert from 'node:assert/strict';
import { finishedLadder, ladderFromReach, simulateBracketLive, type BracketMatch } from '@/lib/betting/playoffBracket';
import { addStages, emptyStages, leagueAverage, stageCell, type LuckOverview, type PlayoffsOverview } from '@/lib/betting/userOverviewMath';
import { renderLuckOverview, renderPlayoffsOverview } from '../bot/src/overviewView';

/**
 * The all-leagues /playoffs and /luck: the four-rung ladder that lets brackets of different shapes
 * be added together, the league average it is compared against, and the text the bot prints.
 */

// Six of twelve, seeds 1 and 2 on byes; rosters named by seed, 7-12 missed the playoffs.
const decided: BracketMatch[] = [
  { r: 1, m: 1, t1: 4, t2: 5, w: 4, l: 5 },
  { r: 1, m: 2, t1: 6, t2: 3, w: 3, l: 6 },
  { r: 2, m: 3, t1: 1, t2: 4, w: 1, l: 4 },
  { r: 2, m: 4, t1: 2, t2: 3, w: 3, l: 2 },
  { r: 2, m: 5, t1: 5, t2: 6, w: 5, l: 6, p: 5 },
  { r: 3, m: 6, t1: 1, t2: 3, w: 3, l: 1, t1_from: { w: 3 }, t2_from: { w: 4 }, p: 1 },
  { r: 3, m: 7, t1: 4, t2: 2, w: 2, l: 4, t1_from: { l: 3 }, t2_from: { l: 4 }, p: 3 },
];
const twelve = Array.from({ length: 12 }, (_, i) => i + 1);

test('ladderFromReach: semis and final are the last two rounds, whatever the field', () => {
  // Six teams, three rounds: semis = round 2, final = round 3.
  assert.deepEqual(ladderFromReach(1, 0.8, [0.5, 0.6, 0.3], 3, 0.1), { rosterId: 1, playoffs: 0.8, semis: 0.6, final: 0.3, title: 0.1 });
  // Four teams, two rounds: the semis ARE round one.
  assert.deepEqual(ladderFromReach(1, 0.7, [0.7, 0.4], 2, 0.2), { rosterId: 1, playoffs: 0.7, semis: 0.7, final: 0.4, title: 0.2 });
  // Two teams: no semis, so reaching them is reaching the playoffs.
  assert.deepEqual(ladderFromReach(1, 0.5, [0.5], 1, 0.25), { rosterId: 1, playoffs: 0.5, semis: 0.5, final: 0.5, title: 0.25 });
});

test('finishedLadder reads how far everyone got, byes included', () => {
  const ladder = new Map(finishedLadder(decided, twelve).map(r => [r.rosterId, r]));
  // The values; the certainty flags are checked separately below.
  const values = (id: number) => {
    const { rosterId, playoffs, semis, final, title } = ladder.get(id)!;
    return { rosterId, playoffs, semis, final, title };
  };
  assert.deepEqual(values(1), { rosterId: 1, playoffs: 1, semis: 1, final: 1, title: 0 }); // bye, lost the final
  assert.deepEqual(values(3), { rosterId: 3, playoffs: 1, semis: 1, final: 1, title: 1 });
  assert.deepEqual(values(2), { rosterId: 2, playoffs: 1, semis: 1, final: 0, title: 0 }); // the third-place game is not the final
  assert.deepEqual(values(5), { rosterId: 5, playoffs: 1, semis: 0, final: 0, title: 0 }); // fifth-place game is not the semis
  assert.deepEqual(values(9), { rosterId: 9, playoffs: 0, semis: 0, final: 0, title: 0 });
  // A decided bracket is fact: every rung a team reached is certain.
  assert.deepEqual(ladder.get(1)!.sure, { playoffs: true, semis: true, final: true, title: false });
  assert.deepEqual(ladder.get(3)!.sure, { playoffs: true, semis: true, final: true, title: true });
});

test('a league average is slots over teams, so different formats add up', () => {
  const avg = leagueAverage(finishedLadder(decided, twelve));
  assert.deepEqual(avg, { playoffs: 6 / 12, semis: 4 / 12, final: 2 / 12, title: 1 / 12 });
  const ten = leagueAverage(finishedLadder(decided, twelve.slice(0, 10)));
  assert.equal(addStages(addStages(emptyStages(), avg), ten).title, 1 / 12 + 1 / 10);
});

test('a live bracket\'s ladder sums to the slots too', () => {
  const sim = simulateBracketLive({
    bracket: decided.map(m => (m.r === 1 ? m : { ...m, w: null, l: null, ...(m.r === 2 && m.p !== 5 ? { t2: null } : {}) })),
    seeds: new Map(twelve.map(s => [s, s])),
    reseed: false,
    weeks: [[15], [16], [17]],
    currentWeek: 16,
    actual: new Map(),
    live: new Map(),
    means: new Map(twelve.map(s => [s, 120 - s])),
    sims: 2000,
    seed: 7,
  });
  const ladder = twelve.map(id => {
    const s = sim.teams.find(t => t.rosterId === id);
    return s ? ladderFromReach(id, 1, s.reach, sim.rounds, s.title) : { rosterId: id, playoffs: 0, semis: 0, final: 0, title: 0 };
  });
  const sum = ladder.reduce(addStages, emptyStages());
  assert.equal(sum.playoffs, 6);
  assert.ok(Math.abs(sum.semis - 4) < 1e-9);
  assert.ok(Math.abs(sum.final - 2) < 1e-9);
  assert.ok(Math.abs(sum.title - 1) < 1e-9);
  // Round one is over: the losers are out, the byes are in the semis for certain.
  assert.equal(ladder[4].semis, 0);
  assert.equal(ladder[0].semis, 1);
});

const playoffs: PlayoffsOverview = {
  user: { userId: 'u', displayName: 'edgecdec' },
  season: '2026',
  leagues: [
    { leagueId: 'a', name: 'Graham’s Football Fantasy', rosterId: 9, teamCount: 10, playoffTeams: 6, phase: 'bracket', alive: true,
      me: { playoffs: 1, semis: 1, final: 0.55, title: 0.3 }, avg: { playoffs: 0.6, semis: 0.4, final: 0.2, title: 0.1 } },
    { leagueId: 'b', name: 'Amazon Superflex Redraft', rosterId: 4, teamCount: 12, playoffTeams: 6, phase: 'regular', record: '18-8', status: 'in',
      me: { playoffs: 1, semis: 0.6, final: 0.3, title: 0.15 }, avg: { playoffs: 0.5, semis: 0.333, final: 0.167, title: 0.083 } },
    { leagueId: 'c', name: 'BBB Dynasty', rosterId: 11, teamCount: 12, playoffTeams: 6, phase: 'regular', record: '10-16', status: 'out',
      me: { playoffs: 0, semis: 0, final: 0, title: 0 }, avg: { playoffs: 0.5, semis: 0.333, final: 0.167, title: 0.083 } },
  ],
  skipped: [{ leagueId: 'g', name: 'Guillotine League', reason: 'no head-to-head schedule' }],
  totals: {
    me: { playoffs: 2, semis: 1.6, final: 0.85, title: 0.45 },
    avg: { playoffs: 1.6, semis: 1.067, final: 0.533, title: 0.267 },
  },
};

test('stageCell prints 0 and 100 only when they are facts', () => {
  const [bracket, regularIn, out] = playoffs.leagues;
  assert.equal(stageCell(bracket, 'playoffs'), '100');
  assert.equal(stageCell(bracket, 'semis'), '>99'); // a live bracket's 1.0 for a later round is still simulated
  assert.equal(stageCell(regularIn, 'playoffs'), '100');
  assert.equal(stageCell(regularIn, 'title'), '15');
  assert.equal(stageCell(out, 'title'), '0');
});

test('the playoffs overview: one line a league, then you against an average manager', () => {
  const [table, summary] = renderPlayoffsOverview(playoffs);
  assert.match(table.title!, /edgecdec — playoffs across 3 leagues, 2026/);
  assert.match(table.description!, /Graham’s Fo \*  100  >99   55   30/);
  assert.match(table.description!, /BBB Dynasty x    0    0    0    0/);
  assert.match(summary.description!, /you\s+2\.00\s+1\.60\s+0\.85\s+0\.45/);
  assert.match(summary.description!, /vs average\s+\+0\.40\s+\+0\.53\s+\+0\.32\s+\+0\.18/);
  assert.match(summary.description!, /ratio\s+1\.25x/);
  assert.match(summary.description!, /Skipped: Guillotine League/);
  for (const line of table.description!.split('\n')) assert.ok(line.length <= 40, line);
});

test('the luck overview totals luck and skill separately', () => {
  const luck: LuckOverview = {
    user: { userId: 'u', displayName: 'edgecdec' },
    season: '2026',
    leagues: [
      { leagueId: 'a', name: 'Graham’s Football Fantasy', rosterId: 9, teamCount: 10, weeksCounted: 13, actualWins: 9, expectedWins: 7.4, avgWins: 6.5, luck: 1.6, xwRank: 2 },
      { leagueId: 'b', name: 'BBB Dynasty', rosterId: 11, teamCount: 12, weeksCounted: 13, actualWins: 10, expectedWins: 11.2, avgWins: 13, luck: -1.2, xwRank: 9 },
    ],
    skipped: [],
    totals: { actualWins: 19, expectedWins: 18.6, avgWins: 19.5, luck: 0.4 },
  };
  const [table, summary] = renderLuckOverview(luck);
  assert.match(table.description!, /Graham’s Foo\s+9\s+7\.4\s+\+1\.6\s+2\/10/);
  assert.match(table.description!, /BBB Dynasty\s+10\s+11\.2\s+-1\.2\s+9\/12/);
  assert.match(summary.description!, /luck\s+\+0\.4/);
  assert.match(summary.description!, /skill -0\.9/);
  assert.match(summary.description!, /vs average\s+-0\.5/);
});

/** Width and height from a PNG's IHDR chunk, after asserting it is a PNG at all. */
async function png(res: Response, file: string): Promise<{ w: number; h: number; bytes: number }> {
  assert.equal(res.headers.get('content-type'), 'image/png');
  const buf = Buffer.from(await res.arrayBuffer());
  assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'PNG signature');
  // Set OVERVIEW_PNG_DIR to look at the cards.
  if (process.env.OVERVIEW_PNG_DIR) (await import('node:fs')).writeFileSync(`${process.env.OVERVIEW_PNG_DIR}/${file}`, buf);
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), bytes: buf.length };
}

const many: PlayoffsOverview = {
  ...playoffs,
  leagues: [
    ...playoffs.leagues,
    { leagueId: 'd', name: 'Forever League', rosterId: 1, teamCount: 12, playoffTeams: 6, phase: 'bracket', alive: false,
      me: { playoffs: 1, semis: 1, final: 0, title: 0 }, avg: { playoffs: 0.5, semis: 0.333, final: 0.167, title: 0.083 } },
    { leagueId: 'e', name: 'LAST SECOND AMZN', rosterId: 3, teamCount: 10, playoffTeams: 6, phase: 'regular', record: '7-6', status: null,
      me: { playoffs: 0.94, semis: 0.41, final: 0.19, title: 0.09 }, avg: { playoffs: 0.6, semis: 0.4, final: 0.2, title: 0.1 } },
    { leagueId: 'f', name: 'Last Year Champs League', rosterId: 3, teamCount: 10, playoffTeams: 4, phase: 'final',
      me: { playoffs: 1, semis: 1, final: 1, title: 1 }, avg: { playoffs: 0.4, semis: 0.4, final: 0.2, title: 0.1 } },
  ],
};

test('the overview cards render: a PNG as tall as the layout says', async () => {
  const { renderPlayoffsOverviewImage, playoffsOverviewImageHeight, renderLuckOverviewImage, luckOverviewImageHeight } =
    await import('@/lib/betting/overviewImage');
  const p = await png(renderPlayoffsOverviewImage(many), 'playoffs-all.png');
  assert.equal(p.w, 760);
  assert.equal(p.h, playoffsOverviewImageHeight(many.leagues.length));
  assert.ok(p.bytes > 20_000, `a ${p.bytes}-byte PNG is too small to have drawn the rows`);

  const luck: LuckOverview = {
    user: { userId: 'u', displayName: 'edgecdec' },
    season: '2026',
    leagues: [
      { leagueId: 'a', name: 'Graham’s Football Fantasy', rosterId: 9, teamCount: 10, weeksCounted: 13, actualWins: 9, expectedWins: 7.42, avgWins: 6.5, luck: 1.58, xwRank: 2 },
      { leagueId: 'c', name: 'Amazon Superflex Redraft', rosterId: 4, teamCount: 12, weeksCounted: 13, actualWins: 18, expectedWins: 17.6, avgWins: 13, luck: 0.4, xwRank: 1 },
      { leagueId: 'b', name: 'BBB Dynasty: 12 Team | $350 .5PPR', rosterId: 11, teamCount: 12, weeksCounted: 13, actualWins: 10, expectedWins: 12.3, avgWins: 13, luck: -2.3, xwRank: 9 },
    ],
    skipped: [{ leagueId: 'g', name: 'Guillotine League', reason: 'no head-to-head wins' }],
    totals: { actualWins: 37, expectedWins: 37.32, avgWins: 32.5, luck: -0.32 },
  };
  const l = await png(renderLuckOverviewImage(luck), 'luck-all.png');
  assert.equal(l.w, 760);
  assert.equal(l.h, luckOverviewImageHeight(3));
  assert.ok(l.bytes > 20_000);
});
