import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWeek, projectedRecord, weekTotals, type WeekMatchup, type WeekOverview } from '@/lib/betting/weekOverview';
import { rootingSides } from '@/lib/betting/weekData';
import type { RootingRow } from '@/services/week/weeklyOutlook';
import { renderWeekText, weekImageEmbeds } from '../bot/src/weekView';

/**
 * /week in the bot: the This Week page's header figures, worked out from the same matchups, and
 * the cards and text built on them.
 */

const side = (name: string, banked: number, projected: number, left: number) => ({ name, banked, projected, playersRemaining: left });
const matchup = (over: Partial<WeekMatchup>): WeekMatchup => ({
  leagueId: 'l', leagueName: 'League', me: side('edgecdec', 0, 120, 9), opponent: side('them', 0, 115, 9),
  winProbability: 0.6, status: 'not_started', ...over,
});

const matchups: WeekMatchup[] = [
  matchup({ leagueId: 'a', leagueName: 'Final win', status: 'final', me: side('edgecdec', 130, 130, 0), opponent: side('x', 101, 101, 0), winProbability: 1 }),
  matchup({ leagueId: 'b', leagueName: 'Final loss', status: 'final', me: side('edgecdec', 88, 88, 0), opponent: side('y', 120, 120, 0), winProbability: 0 }),
  matchup({ leagueId: 'c', leagueName: 'Live and ahead', status: 'live', me: side('edgecdec', 70, 110, 3), opponent: side('z', 60, 105, 4), winProbability: 0.58 }),
  matchup({ leagueId: 'd', leagueName: 'Not started', winProbability: 0.42 }),
];

test('weekTotals: the page header, from the matchups', () => {
  const t = weekTotals(matchups, [{ leagueId: 'g', leagueName: 'Chopped', probability: 0.07, activeRosters: 14, eliminated: false, banked: 50, projected: 96, playersRemaining: 4, status: 'live' }]);
  assert.equal(t.matchups, 4);
  assert.ok(Math.abs(t.expectedWins - 2.0) < 1e-9);
  assert.equal(projectedRecord(t), '2.0–2.0');
  assert.equal(t.started, 3, 'a matchup that has not kicked off is not winning or losing');
  assert.equal(t.winningNow, 2);
  assert.deepEqual([t.won, t.lost], [1, 1]);
  assert.equal(t.live, 2, 'live counts the chopped league too, as the page does');
  assert.equal(t.pointsFor, 288);
  assert.equal(t.playersLeft, 12);
  assert.ok(Math.abs(t.expectedEliminations - 0.07) < 1e-9);
  assert.equal(t.ratings.solid_you, 1);
  assert.equal(t.ratings.solid_them, 1);
  assert.equal(Object.values(t.ratings).reduce((a, b) => a + b, 0), 4);
});

test('parseWeek takes a real week or nothing', () => {
  assert.equal(parseWeek('14'), 14);
  assert.equal(parseWeek(null), null);
  assert.equal(parseWeek(''), null);
  assert.equal(parseWeek('0'), null);
  assert.equal(parseWeek('19'), null);
  assert.equal(parseWeek('3.5'), null);
});

const row = (name: string, netSwing: number, gameState: RootingRow['gameState'], forPoints = 5, againstPoints = 0): RootingRow => ({
  playerId: name, name, position: 'WR', team: 'BUF', gameState, forPoints, againstPoints, netSwing,
  forLeagues: [], againstLeagues: [], swingLeagues: 1, netLeagues: Math.sign(netSwing),
});

test('rootingSides: still to play, biggest stake first, each side capped', () => {
  const rows = [
    row('done', 0.9, 'post'), row('small', 0.05, 'pre'), row('big', 0.4, 'in'), row('nothing left', 0.3, 'pre', 0, 0),
    row('foe', -0.5, 'pre', 0, 8), row('minor foe', -0.1, 'in', 0, 3),
  ];
  const { rootFor, rootAgainst } = rootingSides(rows, 6);
  assert.deepEqual(rootFor.map(r => r.name), ['big', 'small']);
  assert.deepEqual(rootAgainst.map(r => r.name), ['foe', 'minor foe']);
  assert.equal(rootingSides(Array.from({ length: 9 }, (_, i) => row(`p${i}`, 0.1 + i / 100, 'pre')), 6).rootFor.length, 6);
});

const chopped = { leagueId: 'g', leagueName: 'Chopped', probability: 0.07, activeRosters: 14, eliminated: false, banked: 50, projected: 96, playersRemaining: 4, status: 'live' as const };
const data: WeekOverview = {
  user: { userId: 'u', displayName: 'edgecdec' },
  season: '2026',
  week: 14,
  matchups,
  eliminations: [chopped],
  rootFor: [{ name: 'Josh Allen', position: 'QB', team: 'BUF', gameState: 'in', netSwing: 0.42, netLeagues: 3, forLeagues: 3, againstLeagues: 0, forPoints: 12, againstPoints: 0 }],
  rootAgainst: [],
  totals: weekTotals(matchups, [chopped]),
  skipped: [{ leagueId: 'p', name: 'The Boys', reason: "hasn't drafted yet" }],
};

test('the text fallback: totals, a line a league, rooting, and what was left out', () => {
  const [main, rooting] = renderWeekText(data);
  assert.match(main.title!, /edgecdec — week 14, 2026/);
  assert.match(main.description!, /projected 2\.0–2\.0\s+winning 2\/3\s+live 2/);
  assert.match(main.description!, /expected chops 0\.07/);
  assert.match(main.description!, /Live and ahe \*\s+70\.0\s+60\.0\s+58%/);
  assert.match(main.description!, /Final win\s+=\s+130\.0\s+101\.0\s+>99%/);
  assert.match(main.description!, /Chopped\s+c\s+50\.0\s+93%/);
  assert.match(rooting.description!, /Josh Allen\s+\+0\.42/);
  assert.match(rooting.description!, /Not shown: The Boys \(hasn't drafted yet\)/);
});

test('the card frames: the week card titled, the rooting card under it', () => {
  const embeds = weekImageEmbeds(data, { week: 'week.png', rooting: 'rooting.png' });
  assert.equal(embeds.length, 2);
  assert.equal(embeds[0].image!.url, 'attachment://week.png');
  assert.equal(embeds[1].image!.url, 'attachment://rooting.png');
  assert.match(embeds[0].description!, /The Boys/);
});

test('the week cards render: PNGs as tall as the layout says', async () => {
  const { renderWeekImage, weekImageHeight, renderRootingImage, rootingImageHeight, weekState } = await import('@/lib/betting/weekImage');
  for (const [res, h] of [[renderWeekImage(data), weekImageHeight(data)], [renderRootingImage(data), rootingImageHeight(data)]] as const) {
    assert.equal(res.headers.get('content-type'), 'image/png');
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.readUInt32BE(16), 760);
    assert.equal(buf.readUInt32BE(20), h);
    assert.ok(buf.length > 15_000, `a ${buf.length}-byte PNG is too small to have drawn the rows`);
  }
  assert.deepEqual(weekState(data), { text: '2 LIVE', tone: 'live' });
  assert.equal(weekState({ ...data, eliminations: [], matchups: matchups.slice(0, 2), totals: weekTotals(matchups.slice(0, 2), []) }).text, 'FINAL');
});
