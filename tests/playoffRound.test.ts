import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRoundSides, pairRoundProbability, pairsFromRows, roundFor, roundPairs, roundProbability, roundStatus,
  type RoundInput, type RoundSide,
} from '@/lib/betting/playoffRound';
import { chanceDecided, stageNote, stageText } from '@/services/week/weekSections';
import { simulateBracketLive, type BracketMatch } from '@/lib/betting/playoffBracket';
import { TEAM_WEEK_SD } from '@/lib/betting/seasonSim';
import { winProbability } from '@/services/betting/liveOdds';
import type { MarketsResult } from '@/services/betting/matchupMarkets';
import type { CurrentRound } from '@/lib/betting/playoffsData';
import { pctText } from '@/lib/betting/playoffOdds';
import { chanceText } from '@/lib/betting/imageKit';
import {
  headerStatus, matchupSummaryHeight, renderMatchupSummaryImage, summaryStatus, weekSplit, type ImageMatchup,
} from '@/lib/betting/matchupImage';
import { matchupLine } from '@/lib/betting/bracketImage';
import type { BracketTeam } from '@/lib/betting/playoffOdds';
import { renderMatchupSummary } from '../bot/src/matchupView';
import type { MatchupResponse } from '../bot/src/siteApi';

/**
 * A two-week playoff round (Sleeper's playoff_round_type 1 for the final, 2 for every round) is ONE
 * matchup decided on the sum of both weeks. These pin the round model that /playoffs simulates its
 * current round on and /matchup prints, and that the two print the same number.
 *
 * Shaped on Graham's Football Fantasy's 2026 final (weeks 16 and 17), where /matchup showed week 16
 * only (58%) while /playoffs showed the title (59%).
 */

type St = 'pre' | 'in' | 'post';
/** A priced side, with only what the round model reads. */
const side = (rosterId: number, banked: number, mean: number, sd: number, left: number, state: St) => ({
  rosterId,
  distribution: { banked, mean, variance: sd * sd, remaining: mean - banked },
  playersRemaining: left,
  starters: Array.from({ length: Math.max(1, left) }, () => ({ gameState: state })),
  lineup: [{ projectedPoints: mean / 2 }, { projectedPoints: mean / 2 }],
});
type Side = ReturnType<typeof side>;
const week = (wk: number, games: [Side, Side, number][]): MarketsResult => ({
  week: wk,
  markets: games.map(([a, b, minutes], i) => ({
    matchupId: i + 1, a, b, probA: winProbability(a.distribution, b.distribution), remainingMinutes: minutes,
  })),
}) as unknown as MarketsResult;

const ME = 9;
const THEM = 1;
const input = (over: Partial<RoundInput>): RoundInput => ({
  weeks: [16, 17],
  currentWeek: 16,
  settled: new Map(),
  markets: new Map(),
  pairs: [[ME, THEM]],
  seasonMean: () => 130,
  ...over,
});
const sum = (s: RoundSide) => ({ mean: s.mean, variance: s.variance, banked: s.banked, remaining: s.mean - s.banked });

test('week 1 of 2 in progress: the round is the live week plus next week\'s lineups', () => {
  const wk16 = week(16, [[side(ME, 80, 120, 10, 3, 'in'), side(THEM, 90, 115, 9, 4, 'in'), 120]]);
  const wk17 = week(17, [[side(ME, 0, 130, 25, 10, 'pre'), side(THEM, 0, 140, 25, 10, 'pre'), 600]]);
  const sides = buildRoundSides(input({ markets: new Map([[16, wk16], [17, wk17]]) }));
  const me = sides.get(ME)!;
  const them = sides.get(THEM)!;

  assert.deepEqual(me.weeks.map(w => [w.week, w.state, w.source]), [[16, 'live', 'lineup'], [17, 'upcoming', 'lineup']]);
  assert.equal(me.banked, 80);
  assert.equal(me.mean, 250);
  assert.equal(me.variance, 100 + 625);
  assert.equal(me.playersRemaining, 13);
  assert.equal(roundStatus(me, them, wk16), 'live');

  // The round's chance is the matchup model's own on the sums — and NOT the week's.
  const p = roundProbability(me, them);
  assert.equal(p, winProbability(sum(me), sum(them)));
  const weekOnly = wk16.markets[0].probA;
  assert.ok(weekOnly > 0.5 && p < 0.5, `ahead this week (${weekOnly}) but behind over both (${p})`);
});

test('between weeks: week 1 settled, week 2 still to start', () => {
  // Monday night, every week-16 game over (the market says no minutes left), Sleeper still on 16.
  const done16 = week(16, [[side(ME, 147.5, 147.5, 0, 0, 'post'), side(THEM, 120.6, 120.6, 0, 0, 'post'), 0]]);
  const wk17 = week(17, [[side(ME, 0, 143.3, 25, 10, 'pre'), side(THEM, 0, 136.8, 25, 10, 'pre'), 600]]);
  const monday = buildRoundSides(input({ markets: new Map([[16, done16], [17, wk17]]) }));
  assert.deepEqual(monday.get(ME)!.weeks.map(w => w.state), ['final', 'upcoming']);
  assert.equal(roundStatus(monday.get(ME)!, monday.get(THEM)!, done16), 'between');

  // Tuesday: Sleeper has moved to 17, so week 16 is Sleeper's settled score (a commissioner's
  // correction included) rather than the matchup model's.
  const tuesday = buildRoundSides(input({
    currentWeek: 17,
    settled: new Map([[`16:${ME}`, 147.5], [`16:${THEM}`, 120.6]]),
    markets: new Map([[17, wk17]]),
  }));
  const me = tuesday.get(ME)!;
  assert.deepEqual(me.weeks.map(w => [w.state, w.source, w.banked]), [['final', 'sleeper', 147.5], ['upcoming', 'lineup', 0]]);
  assert.equal(me.mean, 147.5 + 143.3);
  assert.equal(roundStatus(me, tuesday.get(THEM)!, wk17), 'between');
  // Same inputs either side of Sleeper's week flip: the same chance.
  assert.ok(Math.abs(roundProbability(me, tuesday.get(THEM)!) - roundProbability(monday.get(ME)!, monday.get(THEM)!)) < 1e-12);
});

test('week 2 of 2: the first week is banked and carried', () => {
  const wk17 = week(17, [[side(ME, 50, 110, 15, 4, 'in'), side(THEM, 70, 120, 15, 3, 'in'), 90]]);
  const sides = buildRoundSides(input({
    currentWeek: 17,
    settled: new Map([[`16:${ME}`, 150], [`16:${THEM}`, 120]]),
    markets: new Map([[17, wk17]]),
  }));
  const me = sides.get(ME)!;
  const them = sides.get(THEM)!;
  assert.equal(me.banked, 200);
  assert.equal(me.mean, 260);
  assert.equal(them.mean, 240);
  assert.equal(me.variance, 225, 'a settled week adds no spread');
  // Behind this week, 20 ahead over both: the round favours me, the week does not.
  assert.ok(wk17.markets[0].probA < 0.5);
  assert.ok(roundProbability(me, them) > 0.8);
});

test('a finished round is certain, and a dead heat goes to the better seed', () => {
  const settled = new Map([[`16:${ME}`, 125], [`16:${THEM}`, 125], [`17:${ME}`, 125], [`17:${THEM}`, 125]]);
  const sides = buildRoundSides(input({ currentWeek: 18, settled }));
  const [me, them] = [sides.get(ME)!, sides.get(THEM)!];
  assert.equal(roundStatus(me, them, null), 'final');
  assert.equal(roundProbability(me, them, true), 1);
  assert.equal(roundProbability(me, them, false), 0);
  assert.equal(roundProbability(me, them), 0.5, 'with no seed rule a tie is a coin flip, as in the regular season');
  // Level to the hundredth but not float-equal (100.1 + 150.2 vs 120.2 + 130.1): still a tie.
  const noisy = buildRoundSides(input({ currentWeek: 18, settled: new Map([[`16:${ME}`, 100.1], [`17:${ME}`, 150.2], [`16:${THEM}`, 120.2], [`17:${THEM}`, 130.1]]) }));
  assert.notEqual(noisy.get(ME)!.mean, noisy.get(THEM)!.mean, 'the sums really do differ in the last digit');
  assert.equal(roundProbability(noisy.get(ME)!, noisy.get(THEM)!, false), 0, 'the seed rule, not the 14th digit');
  assert.equal(roundProbability(noisy.get(ME)!, noisy.get(THEM)!), 0.5);
  settled.set(`17:${ME}`, 125.01);
  const won = buildRoundSides(input({ currentWeek: 18, settled }));
  assert.equal(roundProbability(won.get(ME)!, won.get(THEM)!, false), 1);
});

test('one-week round: exactly the matchup\'s own probability (one-week leagues unchanged)', () => {
  const wk16 = week(16, [[side(ME, 80, 120, 10, 3, 'in'), side(THEM, 90, 115, 9, 4, 'in'), 120]]);
  const sides = buildRoundSides(input({ weeks: [16], markets: new Map([[16, wk16]]) }));
  assert.equal(roundProbability(sides.get(ME)!, sides.get(THEM)!), wk16.markets[0].probA);
});

test('an empty slot does not start a week that has not started', () => {
  const wk17 = week(17, [[side(ME, 0, 143.3, 25, 10, 'pre'), side(THEM, 0, 136.8, 25, 10, 'pre'), 600]]);
  (wk17.markets[0].a.starters as { gameState: string }[]).push({ gameState: 'unknown' });
  const sides = buildRoundSides(input({ markets: new Map([[17, wk17]]), weeks: [17], currentWeek: 16 }));
  assert.equal(sides.get(ME)!.weeks[0].state, 'upcoming');
});

test('a later week Sleeper has not projected yet falls back to the season model', () => {
  const wk16 = week(16, [[side(ME, 80, 120, 10, 3, 'in'), side(THEM, 90, 115, 9, 4, 'in'), 120]]);
  // Every starter at zero is "no projections yet", not a lineup that bad.
  const blank17 = week(17, [[side(ME, 0, 5, 1, 10, 'pre'), side(THEM, 0, 140, 25, 10, 'pre'), 600]]);
  (blank17.markets[0].a as unknown as { lineup: { projectedPoints: number }[] }).lineup = [{ projectedPoints: 0 }, { projectedPoints: 0 }];
  const sides = buildRoundSides(input({ markets: new Map([[16, wk16], [17, blank17]]), seasonMean: id => (id === ME ? 131 : 136) }));
  const w17 = sides.get(ME)!.weeks[1];
  assert.deepEqual([w17.source, w17.mean, w17.variance], ['season', 131, TEAM_WEEK_SD * TEAM_WEEK_SD]);
  assert.equal(sides.get(THEM)!.weeks[1].source, 'lineup', 'the other side priced fine and keeps its lineup');
  // No markets at all for the week: the season model for both.
  const none = buildRoundSides(input({ markets: new Map([[16, wk16], [17, null]]) }));
  assert.deepEqual(none.get(THEM)!.weeks.map(w => w.source), ['lineup', 'season']);
});

test('round pairings must hold in every week of the round', () => {
  assert.deepEqual(roundPairs([[[9, 1], [5, 2], [3, 4]], [[1, 9], [2, 5], [3, 6]]]), [[9, 1], [5, 2]]);
  assert.deepEqual(roundPairs([[[9, 1]]]), [[9, 1]]);
  assert.deepEqual(roundPairs([]), []);
  assert.deepEqual(
    pairsFromRows([{ roster_id: 9, matchup_id: 1 }, { roster_id: 1, matchup_id: 1 }, { roster_id: 4, matchup_id: null }, { roster_id: 7, matchup_id: 3 }]),
    [[9, 1]],
    'a roster on a bye, or alone on a matchup id, is not a pairing',
  );
});

// A four-team bracket, rosters named by seed: semis 1v4 and 2v3, then the final.
const fourTeam = (over: Partial<Record<number, Partial<BracketMatch>>> = {}): BracketMatch[] => [
  { r: 1, m: 1, t1: 1, t2: 4, w: null, l: null, ...over[1] },
  { r: 1, m: 2, t1: 2, t2: 3, w: null, l: null, ...over[2] },
  { r: 2, m: 3, t1: null, t2: null, w: null, l: null, t1_from: { w: 1 }, t2_from: { w: 2 }, p: 1, ...over[3] },
];
const sim = (bracket: BracketMatch[], currentWeek: number, roundOdds: (a: number, b: number) => number | null) => simulateBracketLive({
  bracket, seeds: new Map([1, 2, 3, 4].map(s => [s, s])), reseed: false, weeks: [[16], [17, 18]], currentWeek,
  actual: new Map([['16:1', 130], ['16:4', 100], ['16:2', 120], ['16:3', 110]]), live: new Map(),
  means: new Map([1, 2, 3, 4].map(s => [s, 120])), roundOdds, sims: 2000, seed: 7,
});

test('the bracket decides the current round at the round model\'s probability, and reports it exactly', () => {
  const semis = sim(fourTeam(), 16, (a, b) => (a === 1 && b === 4 ? 0.7 : a === 2 && b === 3 ? 0.45 : null));
  const t = (id: number) => semis.teams.find(x => x.rosterId === id)!;
  assert.deepEqual([t(1).reach[1], t(4).reach[1], t(2).reach[1], t(3).reach[1]], [0.7, 1 - 0.7, 0.45, 1 - 0.45]);
  assert.ok(Math.abs(semis.teams.reduce((s, x) => s + x.title, 0) - 1) < 1e-9);

  const final = sim(fourTeam({ 1: { w: 1, l: 4 }, 2: { w: 3, l: 2 }, 3: { t1: 1, t2: 3 } }), 17, (a, b) => (a === 1 && b === 3 ? 0.593 : null));
  assert.equal(final.teams.find(x => x.rosterId === 1)!.title, 0.593);
  assert.equal(final.teams.find(x => x.rosterId === 3)!.title, 1 - 0.593);
});

test('parity: /matchup\'s chance in a two-week final is /playoffs\' title chance, to the digit', () => {
  // The final, priced the way computeBracket prices it, handed to both consumers.
  const wk16 = week(16, [[side(ME, 147.54, 147.54, 0, 0, 'post'), side(THEM, 120.62, 145.33, 11.08, 2, 'pre'), 120]]);
  const wk17 = week(17, [[side(ME, 0, 143.32, 25.4, 10, 'pre'), side(THEM, 0, 136.8, 24.7, 10, 'pre'), 600]]);
  const markets = new Map([[16, wk16], [17, wk17]]);
  const pairs: [number, number][] = [[ME, THEM]];
  const sides = buildRoundSides(input({ markets, pairs }));
  const seeds = new Map([[ME, 1], [THEM, 3]]);
  const odds = (a: number, b: number) => (sides.has(a) && sides.has(b) ? roundProbability(sides.get(a)!, sides.get(b)!, seeds.get(a)! < seeds.get(b)!) : null);
  const round: CurrentRound = { round: 2, rounds: 2, weeks: [16, 17], currentWeek: 16, sides, pairs, markets, odds };

  const playoffs = simulateBracketLive({
    bracket: [{ r: 1, m: 1, t1: ME, t2: 5, w: ME, l: 5 }, { r: 1, m: 2, t1: THEM, t2: 2, w: THEM, l: 2 }, { r: 2, m: 3, t1: ME, t2: THEM, w: null, l: null, p: 1 }],
    seeds: new Map([[ME, 1], [2, 2], [THEM, 3], [5, 4]]), reseed: false, weeks: [[15], [16, 17]], currentWeek: 16, actual: new Map(), live: new Map(),
    means: new Map([[ME, 136], [THEM, 131], [5, 120], [2, 120]]), roundOdds: odds, sims: 5000, seed: 1,
  });
  const title = playoffs.teams.find(t => t.rosterId === ME)!.title;

  for (const [who, other] of [[ME, THEM], [THEM, ME]]) {
    const matchup = roundFor(round, who, 16, 'Final')!;
    assert.equal(matchup.opponentId, other);
    const t = playoffs.teams.find(x => x.rosterId === who)!.title;
    assert.ok(Math.abs(matchup.p - t) < 1e-12, `${who}: /matchup ${matchup.p} vs /playoffs ${t}`);
    // And what each card prints.
    assert.equal(chanceText(matchup.p).replace('%', ''), pctText(t));
  }
  // The This Week page and the bot's /week price the same pairing with pairRoundProbability, from the
  // same weeks and markets: a fourth surface, the same number.
  const page = pairRoundProbability({ weeks: [16, 17], currentWeek: 16, settled: new Map(), markets, a: ME, b: THEM });
  assert.equal(page, round.odds(ME, THEM));
  assert.equal(page, title);
  const pageOther = pairRoundProbability({ weeks: [16, 17], currentWeek: 16, settled: new Map(), markets, a: THEM, b: ME });
  assert.ok(Math.abs(pageOther! - playoffs.teams.find(x => x.rosterId === THEM)!.title) < 1e-12);
  // In the second week too, with the first settled (Sleeper's points) — Tuesday onward.
  const tuesday = new Map([[`16:${ME}`, 147.54], [`16:${THEM}`, 145.33]]);
  const legTwo = { weeks: [16, 17], currentWeek: 17, settled: tuesday, markets: new Map([[17, wk17]]) };
  const legTwoSides = buildRoundSides({ ...legTwo, pairs, seasonMean: () => null });
  assert.equal(
    pairRoundProbability({ ...legTwo, a: ME, b: THEM }),
    roundProbability(legTwoSides.get(ME)!, legTwoSides.get(THEM)!, true),
  );
  // The week-only number /matchup used to show is a different number.
  assert.notEqual(chanceText(wk16.markets[0].probA), chanceText(title));
  // Any week of the round shows the round's chance; a week outside it is not a round.
  assert.equal(roundFor(round, ME, 17, 'Final')!.p, roundFor(round, ME, 16, 'Final')!.p);
  assert.equal(roundFor(round, ME, 17, 'Final')!.view.leg, 2);
  assert.equal(roundFor(round, ME, 15, 'Final'), null);
  assert.equal(roundFor({ ...round, weeks: [16] }, ME, 16, 'Final'), null, 'a one-week round keeps the week view');
});

/** The card and the bot's text for a round, from the shape /matchup returns. */
const roundMatchup = (): ImageMatchup & MatchupResponse => {
  const slot = (name: string, points: number, state: 'pre' | 'post') => ({
    slot: 'WR', playerId: name, name, position: 'WR', team: 'DAL', points, projectedPoints: 12, expectedPoints: state === 'post' ? points : 12, gameState: state,
  });
  const s = (rosterId: number, displayName: string, banked: number, projected: number, left: number) => ({
    rosterId, displayName, teamName: null, avatar: null, banked, projected, playersRemaining: left,
    lineup: [slot(`${displayName} WR1`, banked, left ? 'pre' : 'post')], bestBench: null, assumedPromotions: [], assumedStreams: [],
  });
  return {
    league: { leagueId: 'L', name: "Graham's Football Fantasy", season: '2026' }, week: 16, rosterId: ME, displayName: 'edgecdec',
    headToHead: true, winProbability: 0.593, remainingMinutes: 120, status: 'between',
    me: s(ME, 'edgecdec', 147.5, 147.5, 0), opponent: s(THEM, 'AggressiveIyAvg', 120.6, 145.3, 2),
    round: {
      label: 'Final', weeks: [16, 17], leg: 1, legs: 2, currentWeek: 16, status: 'between',
      me: { banked: 147.5, projected: 290.9, sd: 25.4, playersRemaining: 10, weeks: [
        { week: 16, state: 'final', banked: 147.5, projected: 147.5, playersRemaining: 0, source: 'lineup' },
        { week: 17, state: 'upcoming', banked: 0, projected: 143.3, playersRemaining: 10, source: 'lineup' }] },
      opponent: { banked: 120.6, projected: 282.1, sd: 27, playersRemaining: 12, weeks: [
        { week: 16, state: 'live', banked: 120.6, projected: 145.3, playersRemaining: 2, source: 'lineup' },
        { week: 17, state: 'upcoming', banked: 0, projected: 136.8, playersRemaining: 10, source: 'lineup' }] },
    },
  } as unknown as ImageMatchup & MatchupResponse;
};

test('the card speaks in round terms: both weeks banked, projected, split, and the round\'s chance', async () => {
  const m = roundMatchup();
  assert.equal(headerStatus(m), 'FINAL · WEEK 1 OF 2 · BETWEEN GAMES');
  assert.equal(weekSplit(m.round!.me), 'wk16 147.5 · wk17 proj 143.3');
  assert.equal(weekSplit(m.round!.opponent), 'wk16 120.6, 2 left · wk17 proj 136.8');
  assert.deepEqual(summaryStatus(m), {
    text: 'edgecdec leads by 26.9 · 2 to play this week + 20 next',
    side: 'me',
    sub: 'edgecdec projected to win by 8.8 over both weeks',
  });
  const over = { ...m, round: { ...m.round!, status: 'final' as const, me: { ...m.round!.me, banked: 290 }, opponent: { ...m.round!.opponent, banked: 280 } } };
  assert.equal(summaryStatus(over).text, 'edgecdec won by 10.0 over both weeks');

  const buf = Buffer.from(await renderMatchupSummaryImage(m).arrayBuffer());
  assert.equal(buf.readUInt32BE(20), matchupSummaryHeight(m), 'drawn to the height it reserves');
  const plain = { ...m, round: undefined };
  assert.ok(matchupSummaryHeight(m) > matchupSummaryHeight(plain), 'the round adds its split and projection lines');
  assert.equal(headerStatus(plain), 'WEEK 16 · BETWEEN GAMES', 'a one-week matchup keeps its header');
});

test('the bot\'s text names the round and prints its totals', () => {
  const e = renderMatchupSummary(roundMatchup() as Extract<MatchupResponse, { headToHead: true }>);
  assert.equal(e.title, "Graham's Football Fantasy — final, weeks 16–17");
  assert.match(e.description!, /# 147\.5 – 120\.6/);
  assert.match(e.description!, /proj \*\*290\.9\*\* – \*\*282\.1\*\* over both weeks/);
  assert.match(e.description!, /59\.3% – 40\.7% over both weeks/);
  assert.match(e.description!, /wk16 120\.6, 2 left · wk17 proj 136\.8/);
});

test('/playoffs row: the score is never cut, and a two-week round shows its projected totals', () => {
  const t = { opponent: 'AggressivelyAverageButLonger', roundPoints: 147.54, opponentPoints: 120.62, roundProjected: 290.86, opponentProjected: 282.13 } as BracketTeam;
  const line = matchupLine(t, 'Final', 60, true);
  assert.ok(line.endsWith('· 147.5–120.6 · proj 290.9–282.1'), line);
  assert.ok(line.length <= 60 && line.includes('vs Aggressively'), line);
  assert.equal(matchupLine(t, 'Final', 80, false), 'final vs AggressivelyAverageButLonger · 147.5–120.6', 'one-week: no projection');
  // Too narrow for the projection (a quarterfinal's column): it goes, the score stays, nothing overflows.
  for (const max of [30, 36, 40, 48]) {
    const narrow = matchupLine(t, 'Quarters', max, true);
    assert.ok(narrow.length <= max, `${max}: ${narrow}`);
    if (max >= 36) assert.ok(narrow.endsWith('· 147.5–120.6'), `${max}: ${narrow}`);
  }
});

test('the page prices a round only where the lineup model can: paired in every week, projections out', () => {
  const wk16 = week(16, [[side(ME, 80, 120, 10, 3, 'in'), side(THEM, 90, 115, 9, 4, 'in'), 120]]);
  const wk17 = week(17, [[side(ME, 0, 130, 25, 10, 'pre'), side(THEM, 0, 140, 25, 10, 'pre'), 600]]);
  const base = { weeks: [16, 17], currentWeek: 16, settled: new Map<string, number>(), a: ME, b: THEM };
  assert.ok(pairRoundProbability({ ...base, markets: new Map([[16, wk16], [17, wk17]]) })! < 0.5);
  assert.equal(pairRoundProbability({ ...base, markets: new Map([[16, wk16]]) }), null, 'next week not loaded');
  const repaired = week(17, [[side(ME, 0, 130, 25, 10, 'pre'), side(7, 0, 140, 25, 10, 'pre'), 600]]);
  assert.equal(pairRoundProbability({ ...base, markets: new Map([[16, wk16], [17, repaired]]) }), null, 'not the same pairing next week');
  const blank = week(17, [[side(ME, 0, 0, 0, 10, 'pre'), side(THEM, 0, 140, 25, 10, 'pre'), 600]]);
  (blank.markets[0].a as unknown as { lineup: { projectedPoints: number }[] }).lineup = [{ projectedPoints: 0 }];
  assert.equal(pairRoundProbability({ ...base, markets: new Map([[16, wk16], [17, blank]]) }), null, 'next week not projected yet');
});

test('the page says whose odds it shows in the first week of two', () => {
  const stage = { kind: 'game' as const, section: 'final' as const, label: 'Final', leg: 1, legs: 2 };
  assert.equal(stageText(stage, 26.9, true), 'Final, leg 1 of 2, odds over both weeks');
  assert.equal(stageText(stage, 26.9), 'Final, leg 1 of 2, round odds after week 1', 'unpriced: still this week alone');
  assert.equal(stageNote(stage, 26.9, true), 'leg 1/2 · odds over both wks');
});

test('a finished first week does not show the round as 0% or 100%', () => {
  // Down 58 after week 1 of 2 is about 3%, not lost: the page must not round it to a result.
  const leg = (leg: number, legs: number, label = 'Final') => ({ kind: 'game' as const, section: 'final' as const, label, leg, legs });
  assert.equal(chanceDecided('final', leg(1, 2)), false, 'week 1 of 2 over, round is not');
  assert.equal(chanceDecided('final', leg(2, 2)), true, 'last week over decides the round');
  assert.equal(chanceDecided('final', leg(1, 1)), true, 'one-week round');
  assert.equal(chanceDecided('final', undefined), true, 'regular season');
  assert.equal(chanceDecided('final', leg(1, 2, 'Playoff-week game')), true, 'in neither bracket: decided week by week');
  assert.equal(chanceDecided('live', leg(2, 2)), false);
  assert.equal(chanceDecided('between', leg(1, 1)), false);
});
