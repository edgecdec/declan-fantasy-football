import test from 'node:test';
import assert from 'node:assert/strict';
import type { BracketMatch } from '@/lib/betting/playoffBracket';
import { classifyWeek, earlierLegWeeks, type ClassifyInput } from '@/services/week/playoffStage';
import {
  REGULAR_STAGE, carriedLead, headlineSections, isSpectating, roundView, stageNote, stageSection, stageText, type WeekStage,
} from '@/services/week/weekSections';
import { winProbability } from '@/services/betting/liveOdds';
import { withLead } from '@/services/week/weeklyOutlook';
import {
  groupsHeaded, headlineScope, matchupLead, matchupRound, weekGroups, weekTotals, type WeekMatchup, type WeekOverview,
} from '@/lib/betting/weekOverview';
import { idleText, renderWeekText } from '../bot/src/weekView';

/**
 * The This Week page's sections: which game each league is playing, read from Sleeper's brackets.
 * The fixtures are the shapes of real 2026 brackets, roster ids and all.
 */

const M = (r: number, m: number, t1: number | null, t2: number | null, extra: Partial<BracketMatch> = {}): BracketMatch => ({
  r, m, t1, t2, w: null, l: null, ...extra,
});

/** Six teams, fixed seeds, one-week rounds and a two-week final (round type 1); quarterfinals done. */
const sixWinners: BracketMatch[] = [
  M(1, 1, 5, 3, { w: 5, l: 3 }),
  M(1, 2, 4, 1, { w: 1, l: 4 }),
  M(2, 3, 9, 5, { t2_from: { w: 1 } }),
  M(2, 4, 2, 1, { t2_from: { w: 2 } }),
  M(2, 5, 3, 4, { p: 5, t1_from: { l: 1 }, t2_from: { l: 2 } }),
  M(3, 6, null, null, { p: 1, t1_from: { w: 3 }, t2_from: { w: 4 } }),
  M(3, 7, null, null, { p: 3, t1_from: { l: 3 }, t2_from: { l: 4 } }),
];
/** Its toilet bowl (playoff_type 0): the lower scorer is the `w` that moves on. */
const sixLosers: BracketMatch[] = [
  M(1, 1, 8, 6, { w: 8, l: 6 }),
  M(1, 2, 7, 10, { w: 7, l: 10 }),
  M(2, 3, 8, 7, { p: 1, t1_from: { w: 1 }, t2_from: { w: 2 } }),
  M(2, 4, 6, 10, { p: 3, t1_from: { l: 1 }, t2_from: { l: 2 } }),
];
const sixSettings = { playoff_week_start: 14, playoff_round_type: 1, playoff_type: 0 };
const six = (week: number, rosterId: number, hasGame = true, over: Partial<ClassifyInput> = {}) => classifyWeek({
  settings: sixSettings, week, rosterId, winners: sixWinners, losers: sixLosers, hasGame, ...over,
});

/** The same bracket a round on: semis decided, the final and the 3rd-place game named. */
const sixFinalWeek: BracketMatch[] = sixWinners.map(m => {
  if (m.m === 3) return { ...m, w: 9, l: 5 };
  if (m.m === 4) return { ...m, w: 2, l: 1 };
  if (m.m === 6) return { ...m, t1: 9, t2: 2 };
  if (m.m === 7) return { ...m, t1: 5, t2: 1 };
  return m;
});

/** Re-seeding, two-week rounds (round type 2) from week 12: round two names its teams, no links. */
const twoWeek: BracketMatch[] = [
  M(1, 1, 5, 4, { w: 4, l: 5 }),
  M(1, 2, 6, 10, { w: 6, l: 10 }),
  M(2, 3, 9, 6),
  M(2, 4, 1, 4),
  M(2, 5, 10, 5, { p: 5 }),
  M(3, 6, null, null, { p: 1, t1_from: { w: 3 }, t2_from: { w: 4 } }),
  M(3, 7, null, null, { p: 3, t1_from: { l: 3 }, t2_from: { l: 4 } }),
];
const twoWeekLosers: BracketMatch[] = [M(1, 1, 11, 2, { w: 11, l: 2 }), M(2, 3, 8, 11)];
const twoWeekSettings = { playoff_week_start: 12, playoff_round_type: 2, playoff_type: 1 };

/** Eight teams, no byes (Fantasy '26): the 5th–8th-place games carry no `p`, only loser links. */
const eightWinners: BracketMatch[] = [
  M(1, 1, 1, 8, { w: 8, l: 1 }), M(1, 2, 4, 5, { w: 4, l: 5 }), M(1, 3, 3, 6, { w: 3, l: 6 }), M(1, 4, 2, 7, { w: 2, l: 7 }),
  M(2, 5, 8, 4, { t1_from: { w: 1 }, t2_from: { w: 2 } }), M(2, 6, 3, 2, { t1_from: { w: 3 }, t2_from: { w: 4 } }),
  M(2, 7, 1, 5, { t1_from: { l: 1 }, t2_from: { l: 2 } }), M(2, 8, 6, 7, { t1_from: { l: 3 }, t2_from: { l: 4 } }),
  M(3, 9, null, null, { p: 1, t1_from: { w: 5 }, t2_from: { w: 6 } }),
  M(3, 10, null, null, { p: 3, t1_from: { l: 5 }, t2_from: { l: 6 } }),
  M(3, 11, null, null, { p: 5, t1_from: { w: 7 }, t2_from: { w: 8 } }),
  M(3, 12, null, null, { p: 7, t1_from: { l: 7 }, t2_from: { l: 8 } }),
];
const eightSettings = { playoff_week_start: 15, playoff_round_type: 0, playoff_type: 0 };

const game = (stage: WeekStage) => {
  assert.equal(stage.kind, 'game', JSON.stringify(stage));
  return stage as Extract<WeekStage, { kind: 'game' }>;
};

test('regular season: before the playoffs, and in a format with none', () => {
  assert.deepEqual(six(13, 9), REGULAR_STAGE);
  assert.deepEqual(
    classifyWeek({ settings: { playoff_week_start: 0 }, week: 15, rosterId: 1, winners: [], losers: [], hasGame: false }),
    REGULAR_STAGE,
  );
  assert.equal(stageSection(REGULAR_STAGE), 'regular');
});

test('quarterfinal: the first round of a six-team and of an eight-team bracket', () => {
  const qf = game(six(14, 5));
  assert.deepEqual([qf.section, qf.label, qf.leg, qf.legs], ['quarter', 'Quarterfinal', 1, 1]);
  const eight = game(classifyWeek({ settings: eightSettings, week: 15, rosterId: 8, winners: eightWinners, losers: [], hasGame: true }));
  assert.deepEqual([eight.section, eight.label], ['quarter', 'Quarterfinal']);
});

test('semifinal: named in round two, or won round one before Sleeper writes the names', () => {
  const sf = game(six(15, 9));
  assert.deepEqual([sf.section, sf.label, sf.legs], ['semi', 'Semifinal', 1]);
  const unwritten = sixWinners.map(m => (m.m === 3 ? { ...m, t2: null } : m));
  const early = game(six(15, 5, true, { winners: unwritten }));
  assert.deepEqual([early.section, early.label], ['semi', 'Semifinal']);
});

test('final: the championship game, and which week of a two-week final it is', () => {
  const wk1 = game(six(16, 9, true, { winners: sixFinalWeek }));
  assert.deepEqual([wk1.section, wk1.label, wk1.leg, wk1.legs], ['final', 'Final', 1, 2]);
  const wk2 = game(six(17, 2, true, { winners: sixFinalWeek }));
  assert.deepEqual([wk2.section, wk2.leg, wk2.legs], ['final', 2, 2]);
  assert.deepEqual(earlierLegWeeks(wk2, 17), [16]);
  assert.deepEqual(earlierLegWeeks(wk1, 16), []);
  assert.equal(stageText(wk1), 'Final, leg 1 of 2, round odds after week 1');
  assert.equal(stageText(wk2, 23.34), 'Final, leg 2 of 2, leading by 23.3');
  assert.equal(stageText(wk2, -4), 'Final, leg 2 of 2, trailing by 4.0');
});

test('consolation: placement games, the toilet bowl and a consolation bracket', () => {
  const fifth = game(six(15, 3));
  assert.deepEqual([fifth.section, fifth.label], ['consolation', '5th-place game']);
  const third = game(six(16, 5, true, { winners: sixFinalWeek }));
  assert.deepEqual([third.section, third.label, third.leg, third.legs], ['consolation', '3rd-place game', 1, 2]);
  // Eight teams: the loser-fed 5th–8th games are placement games even with no `p` on them.
  const decided8 = eightWinners;
  const placement = game(classifyWeek({ settings: eightSettings, week: 16, rosterId: 1, winners: decided8, losers: [], hasGame: true }));
  assert.deepEqual([placement.section, placement.label], ['consolation', 'Placement game']);
  const bowlFinal = game(six(15, 8));
  assert.deepEqual([bowlFinal.section, bowlFinal.label], ['consolation', 'Toilet bowl final']);
  assert.equal(game(six(15, 6)).label, 'Toilet bowl');
  const consolation = game(classifyWeek({ settings: twoWeekSettings, week: 14, rosterId: 8, winners: twoWeek, losers: twoWeekLosers, hasGame: true }));
  assert.deepEqual([consolation.section, consolation.label, consolation.leg, consolation.legs], ['consolation', 'Consolation bracket', 1, 2]);
  // Paired by Sleeper but in neither bracket: a game, and the least important kind.
  assert.deepEqual(game(six(15, 11)).section, 'consolation');
});

test('bye: no game now, a named slot later, and the week the next game is', () => {
  const bye = six(14, 9, false);
  assert.deepEqual(bye, { kind: 'bye', nextWeek: 15, label: 'on bye; next game week 15' });
  assert.equal(stageSection(bye), null);
  // Two-week rounds: a round-one bye lasts both weeks, and the next game is round two's first week.
  const both = [12, 13].map(w => classifyWeek({ settings: twoWeekSettings, week: w, rosterId: 1, winners: twoWeek, losers: twoWeekLosers, hasGame: false }));
  for (const s of both) assert.deepEqual(s, { kind: 'bye', nextWeek: 14, label: 'on bye; next game week 14' });
});

test('eliminated: knocked out, missed the playoffs, season over, or no bracket to read', () => {
  assert.deepEqual(six(16, 3, false, { winners: sixFinalWeek }), { kind: 'out', label: 'out — lost the quarterfinal' });
  assert.deepEqual(six(16, 8, false, { winners: sixFinalWeek }), { kind: 'out', label: 'missed the playoffs' });
  assert.deepEqual(six(18, 9, false, { winners: sixFinalWeek }), { kind: 'out', label: 'season over' });
  assert.deepEqual(six(15, 9, false, { winners: [] }), { kind: 'out', label: 'no game this week' });
  const unreadable = game(six(15, 9, true, { winners: [] }));
  assert.deepEqual([unreadable.section, unreadable.label], ['regular', 'Playoffs (bracket unavailable)']);
});

test('two-week rounds: which leg, and the lead the first week carries into the second', () => {
  const at = (week: number, rosterId: number) => classifyWeek({
    settings: twoWeekSettings, week, rosterId, winners: twoWeek, losers: twoWeekLosers, hasGame: true,
  });
  const leg1 = game(at(14, 1));
  const leg2 = game(at(15, 1));
  assert.deepEqual([leg1.section, leg1.leg, leg1.legs], ['semi', 1, 2]);
  assert.deepEqual([leg2.section, leg2.leg, leg2.legs], ['semi', 2, 2]);
  assert.deepEqual(earlierLegWeeks(leg2, 15), [14]);
  assert.equal(stageText(leg2, 23.3), 'Semifinal, leg 2 of 2, leading by 23.3');
  assert.equal(stageNote(leg2, 23.3), 'leg 2/2 · up 23.3');
  assert.equal(stageNote(leg1, 5), 'leg 1/2 · round odds after wk 1', 'leg 1 is priced on this week alone, and says so');
  assert.equal(stageNote(game(six(15, 9))), null, 'a one-week semi says nothing its section title does not');
  assert.equal(stageNote(game(six(15, 3))), '5th-place game');
  // A re-seeding bracket's 5th-place game has a `p` and no links at all.
  assert.equal(game(at(15, 10)).label, '5th-place game');

  // Priced on the sum: 10 behind this week, 23.3 ahead from the first: favoured, not a long shot.
  const me = { mean: 100, variance: 400, banked: 40, remaining: 60 };
  const them = { mean: 110, variance: 400, banked: 45, remaining: 65 };
  assert.ok(winProbability(me, them) < 0.4);
  assert.ok(winProbability(withLead(me, 23.3), them) > 0.65);
  // Decided: no variance left, so the aggregate alone settles it.
  const done = { mean: 100, variance: 0, banked: 100, remaining: 0 };
  assert.equal(winProbability(withLead(done, 23.3), { ...done, mean: 110, banked: 110 }), 1);
});

const side = (name: string, banked: number, projected: number, left: number) => ({ name, banked, projected, playersRemaining: left });
const row = (over: Partial<WeekMatchup>): WeekMatchup => ({
  leagueId: 'l', leagueName: 'League', me: side('edgecdec', 0, 120, 9), opponent: side('them', 0, 115, 9),
  winProbability: 0.6, status: 'not_started', ...over,
});

test('bot /week: the same sections, final first, consolation last, regular-season leagues between', () => {
  const data: Pick<WeekOverview, 'matchups' | 'eliminations'> = {
    matchups: [
      row({ leagueId: 'c', leagueName: 'Toilet', section: 'consolation', note: 'Toilet bowl' }),
      row({ leagueId: 'q', leagueName: 'Quarters', section: 'quarter' }),
      row({ leagueId: 's', leagueName: 'Semis', section: 'semi', note: 'leg 2/2 · up 23.3', carried: 23.3 }),
      row({ leagueId: 'r', leagueName: 'Regular' }),
    ],
    eliminations: [{ leagueId: 'g', leagueName: 'Guillotine', probability: 0.1, activeRosters: 9, eliminated: false, banked: 0, projected: 90, playersRemaining: 9, status: 'not_started' }],
  };
  const groups = weekGroups(data);
  assert.deepEqual(groups.map(g => g.section), ['semi', 'quarter', 'regular', 'consolation']);
  assert.deepEqual(groups.find(g => g.section === 'regular')!.eliminations.map(e => e.leagueId), ['g']);
  assert.equal(groupsHeaded(groups), true);
  assert.equal(groupsHeaded(weekGroups({ matchups: [row({})], eliminations: [] })), false, 'a plain regular week has no titles');

  // A two-week round is won and lost on the aggregate, not on this week's points alone.
  const behindThisWeek = row({ status: 'final', me: side('me', 90, 90, 0), opponent: side('them', 100, 100, 0), carried: 23.3, winProbability: 1 });
  const t = weekTotals([behindThisWeek], []);
  assert.deepEqual([t.won, t.lost, t.winningNow], [1, 0, 1]);

  const full: WeekOverview = {
    user: { userId: 'u', displayName: 'edgecdec' }, season: '2026', week: 15,
    matchups: data.matchups, eliminations: data.eliminations, rootFor: [], rootAgainst: [],
    totals: weekTotals(data.matchups, data.eliminations), skipped: [],
    idle: [
      { leagueId: 'o', name: 'Knocked Out', kind: 'out', label: 'out — lost the quarterfinal' },
      { leagueId: 'b', name: 'Superflex ', kind: 'bye', label: 'on bye; next game week 16' },
    ],
  };
  const text = renderWeekText(full).map(e => e.description ?? '').join('\n');
  const order = ['— semifinals —', 'leg 2/2 · up 23.3', '— quarterfinals —', '— regular season —', 'Guillotine', '— consolation & placement —', 'Toilet bowl'];
  let at = -1;
  for (const needle of order) {
    const i = text.indexOf(needle);
    assert.ok(i > at, `${needle} out of order in:\n${text}`);
    at = i;
  }
  assert.equal(idleText(full), 'No game this week: Superflex (on bye; next game week 16); Knocked Out (out — lost the quarterfinal)');
  assert.ok(text.includes('No game this week: Superflex'));
});

test('bot /week card: a title strip per section, and the layout height counts them', async () => {
  const { renderWeekImage, weekImageHeight } = await import('@/lib/betting/weekImage');
  const matchups = [row({ leagueId: 's', section: 'semi', note: 'leg 2/2 · up 23.3', carried: 23.3 }), row({ leagueId: 'c', section: 'consolation', note: '5th-place game' })];
  const data: WeekOverview = {
    user: { userId: 'u', displayName: 'edgecdec' }, season: '2026', week: 15, matchups, eliminations: [],
    rootFor: [], rootAgainst: [], totals: weekTotals(matchups, []), skipped: [],
    idle: [{ leagueId: 'b', name: 'Superflex', kind: 'bye', label: 'on bye; next game week 16' }],
  };
  const plain = weekImageHeight({ matchups: [row({}), row({ leagueId: 'x' })], eliminations: [] });
  assert.equal(weekImageHeight(data) - plain, 2 * 30 + 30 + 28, 'two section titles, and a no-game strip of one row');
  const png = Buffer.from(await (await renderWeekImage(data)).arrayBuffer());
  assert.equal(png.readUInt32BE(20), weekImageHeight(data));
});

// Forever, week 15: the second leg of a two-week semifinal, 185.4–162.1 after week 14.
const FOREVER_WK14 = [{ week: 14, me: 185.4, them: 162.1 }];
const one = (n: number) => n.toFixed(1);

test('two-week round, leg 2 before kickoff: the score is the aggregate, the projection the aggregate final', () => {
  const r = roundView(FOREVER_WK14, 15, { me: 0, them: 0, projectedMe: 168.8, projectedThem: 172.1 });
  assert.deepEqual([one(r.me), one(r.them)], ['185.4', '162.1']);
  assert.deepEqual([one(r.projectedMe), one(r.projectedThem)], ['354.2', '334.2'], 'not this week\'s 168.8–172.1');
  assert.equal(r.split, 'wk14 185.4–162.1 · wk15 0.0–0.0');
  assert.equal(one(carriedLead(FOREVER_WK14)), '23.3');

  // The bot reads the same numbers off a WeekMatchup whose own scores stay this week's.
  const m = row({ section: 'semi', carried: 23.3, legs: FOREVER_WK14, me: side('me', 0, 168.8, 9), opponent: side('them', 0, 172.1, 9) });
  assert.deepEqual(matchupRound(m, 15), r);
  assert.equal(one(matchupLead(m)), '23.3');
});

test('two-week round, leg 2 live: this week\'s points land on top of the first leg', () => {
  const r = roundView(FOREVER_WK14, 15, { me: 40.2, them: 61, projectedMe: 160, projectedThem: 170 });
  assert.deepEqual([one(r.me), one(r.them)], ['225.6', '223.1']);
  assert.deepEqual([one(r.projectedMe), one(r.projectedThem)], ['345.4', '332.1']);
  assert.equal(r.split, 'wk14 185.4–162.1 · wk15 40.2–61.0');
  // Behind by 20.8 this week, still 2.5 up on the round: the margin the page and the note show.
  const m = row({ status: 'live', section: 'semi', carried: 23.3, legs: FOREVER_WK14, me: side('me', 40.2, 160, 5), opponent: side('them', 61, 170, 4) });
  assert.equal(one(matchupLead(m)), '2.5');
  const leg2: WeekStage = { kind: 'game', section: 'semi', label: 'Semifinal', leg: 2, legs: 2 };
  assert.equal(stageText(leg2, matchupLead(m)), 'Semifinal, leg 2 of 2, leading by 2.5');
  assert.equal(stageNote(leg2, matchupLead(m)), 'leg 2/2 · up 2.5');

  // Bot text: the round on the row, the legs under it; the points tile stays on this week's.
  const full: WeekOverview = {
    user: { userId: 'u', displayName: 'edgecdec' }, season: '2026', week: 15,
    matchups: [{ ...m, leagueName: 'Forever', note: stageNote(leg2, matchupLead(m)) }], eliminations: [],
    rootFor: [], rootAgainst: [], totals: weekTotals([m], []), skipped: [],
  };
  assert.deepEqual([one(full.totals.pointsFor), one(full.totals.pointsAgainst)], ['40.2', '61.0'], 'no double-counted first leg');
  assert.equal(full.totals.winningNow, 1, 'ahead on the round, though behind this week');
  const text = renderWeekText(full).map(e => e.description ?? '').join('\n');
  assert.match(text, /Forever\s+\*\s+225\.6\s+223\.1/);
  assert.ok(text.indexOf('leg 2/2 · up 2.5') < text.indexOf('wk14 185.4–162.1 · wk15 40.2–61.0'), text);
});

test('two-week round, leg 1: this week\'s score only, and a note that the odds are this week\'s', () => {
  const now = { me: 52.5, them: 48, projectedMe: 168.8, projectedThem: 172.1 };
  assert.deepEqual(roundView([], 14, now), { ...now, split: null });
  assert.deepEqual(roundView(undefined, 14, now), { ...now, split: null });
  const leg1: WeekStage = { kind: 'game', section: 'semi', label: 'Semifinal', leg: 1, legs: 2 };
  assert.equal(stageText(leg1, 4.5), 'Semifinal, leg 1 of 2, round odds after week 1');
  const m = row({ status: 'live', section: 'semi', me: side('me', 52.5, 168.8, 6), opponent: side('them', 48, 172.1, 6) });
  assert.deepEqual(matchupRound(m, 14), roundView(undefined, 14, now));
  assert.equal(matchupLead(m), 4.5);
});

test('headline figures: playoff games only in a playoff week, the rest on a line of their own', () => {
  assert.deepEqual([...headlineSections(['semi', 'quarter', 'regular', 'consolation'])].sort(), ['quarter', 'semi']);
  assert.deepEqual([...headlineSections(['regular', 'consolation'])], ['regular']);
  assert.deepEqual([...headlineSections(['consolation'])], ['consolation'], 'consolation counts when it is all there is');
  assert.deepEqual([...headlineSections([])], []);

  const matchups = [
    row({ leagueId: 's', section: 'semi', winProbability: 0.7, status: 'live', me: side('me', 50, 150, 5), opponent: side('them', 40, 140, 5) }),
    row({ leagueId: 'q', section: 'quarter', winProbability: 0.5, status: 'live', me: side('me', 30, 130, 5), opponent: side('them', 45, 135, 5) }),
    row({ leagueId: 'c1', section: 'consolation', winProbability: 0.99, status: 'live', me: side('me', 80, 160, 2), opponent: side('them', 10, 90, 2) }),
    row({ leagueId: 'c2', section: 'consolation', winProbability: 0.11, me: side('me', 0, 100, 9), opponent: side('them', 0, 120, 9) }),
  ];
  const chop = { leagueId: 'g', leagueName: 'Roster Cap Test', probability: 0.001, activeRosters: 3, eliminated: false, banked: 0, projected: 130, playersRemaining: 9, status: 'not_started' as const };
  const t = weekTotals(matchups, [chop]);
  assert.equal(t.matchups, 2);
  assert.equal(one(t.expectedWins), '1.2');
  assert.deepEqual([t.winningNow, t.started], [1, 2], 'the consolation blowout is not "winning"');
  assert.equal(Object.values(t.ratings).reduce((a, b) => a + b, 0), 2);
  assert.equal(t.playoffOnly, true);
  assert.equal(headlineScope(t), 'playoff games only · consolation 1.1–0.9');
  // This week's lineups, every game: points and players left are not results to filter.
  assert.deepEqual([t.pointsFor, t.playersLeft, t.live], [160, 21, 3]);
  assert.equal(t.expectedEliminations, 0.001, 'the elimination league keeps its own figure');

  const regular = weekTotals([row({}), row({ leagueId: 'x', winProbability: 0.2 })], []);
  assert.deepEqual([regular.matchups, regular.playoffOnly, headlineScope(regular)], [2, false, null], 'a regular week is unchanged');
});

test('bot /week card: a two-week round and a set-aside line render at the planned height', async () => {
  const { renderWeekImage, weekImageHeight } = await import('@/lib/betting/weekImage');
  const matchups = [
    row({ leagueId: 's', leagueName: 'Forever', section: 'semi', note: 'leg 2/2 · up 2.5', carried: 23.3, legs: FOREVER_WK14, status: 'live', me: side('me', 40.2, 160, 5), opponent: side('them', 61, 170, 4) }),
    row({ leagueId: 'c', section: 'consolation', note: 'Toilet bowl' }),
  ];
  const data: WeekOverview = {
    user: { userId: 'u', displayName: 'edgecdec' }, season: '2026', week: 15, matchups, eliminations: [],
    rootFor: [], rootAgainst: [], totals: weekTotals(matchups, []), skipped: [],
  };
  const png = Buffer.from(await (await renderWeekImage(data)).arrayBuffer());
  assert.equal(png.readUInt32BE(20), weekImageHeight(data));
});

test('chop watch: a guillotine league I was chopped from is spectated, not listed as "no game"', () => {
  assert.equal(isSpectating({ format: 'chopped', kind: 'out' }), true);
  assert.equal(isSpectating({ format: 'chopped', kind: 'bye' }), false);
  assert.equal(isSpectating({ format: 'redraft', kind: 'out' }), false, 'knocked out of a bracket is still "no game"');
  assert.equal(isSpectating({ format: 'dynasty', kind: 'bye' }), false);
});
