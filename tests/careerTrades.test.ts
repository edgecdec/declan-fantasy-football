import test from 'node:test';
import assert from 'node:assert/strict';
import type { SleeperMatchup } from '@/services/sleeper/sleeperService';
import {
  CareerDraftInput,
  CareerInput,
  CareerSeasonInput,
  CareerTradeInput,
  attachDynastyValues,
  careerManagerStats,
  evaluateCareerTrades,
  isCareerLeague,
  tradeTiming,
} from '@/services/stats/careerTrades';
import { loadCareerTrades } from '@/services/stats/careerTradesLoader';
import { evaluateTradeEfficiency } from '@/services/stats/tradeEfficiency';
import { clearLeagueChainMemo } from '@/services/sleeper/leagueChain';

/**
 * Career trade evaluation for dynasty leagues: assets followed past the trade's own season.
 *
 * The arithmetic is kept trivial on purpose. Every week roster 3 starts a filler QB "Q0" for
 * 10 and a filler RB "R0" for 10. A QB we follow scores 30 when started, so the QB average is
 * 20 and he is worth +10 a week; an RB scores 20 against R0's 10, so +5. Any number in an
 * assertion is a count of those weeks.
 */

const POS: Record<string, string> = { X: 'QB', Q0: 'QB', Y: 'RB', Z1: 'RB', Z2: 'RB', R0: 'RB' };
const SCORE: Record<string, number> = { X: 30, Q0: 10, Y: 20, Z1: 20, Z2: 20, R0: 10 };

type RowSpec = { r: number; start?: string[]; bench?: string[] };

function week(rows: RowSpec[]): SleeperMatchup[] {
  const withFiller = [...rows.filter((r) => r.r !== 3), { r: 3, start: ['Q0', 'R0', ...(rows.find((x) => x.r === 3)?.start ?? [])], bench: rows.find((x) => x.r === 3)?.bench }];
  return withFiller.map((row) => {
    const starters = row.start ?? [];
    return {
      roster_id: row.r,
      matchup_id: 1,
      starters,
      starters_points: starters.map((p) => SCORE[p] ?? 0),
      players: [...starters, ...(row.bench ?? [])],
      points: starters.reduce((s, p) => s + (SCORE[p] ?? 0), 0),
      custom_points: null,
    };
  });
}

function season(year: string, weeks: RowSpec[][], rosterToOwner: Record<number, string>, drafts: CareerDraftInput[] = []): CareerSeasonInput {
  return {
    leagueId: `L${year}`,
    season: year,
    lastWeek: weeks.length,
    matchups: new Map(weeks.map((w, i) => [i + 1, week(w)] as const)),
    rosterToOwner,
    drafts,
  };
}

const OWNERS = { 1: 'alice', 2: 'bob', 3: 'carol', 4: 'dave' };

function side(rosterId: number, ownerId: string, got: Partial<{ players: string[]; picks: [string, number, number][] }>) {
  return {
    rosterId,
    ownerId,
    username: ownerId,
    players: got.players ?? [],
    draftPicks: (got.picks ?? []).map(([s, round, rid]) => ({ season: s, round, rosterId: rid })),
    faab: [],
  };
}

function trade(id: string, s: string, wk: number, ts: number, sides: CareerTradeInput['sides']): CareerTradeInput {
  return { transactionId: id, leagueId: `L${s}`, season: s, week: wk, timestamp: ts, sides };
}

function run(seasons: CareerSeasonInput[], trades: CareerTradeInput[], currentHoldings: Record<string, string[]> = {}) {
  const input: CareerInput = {
    seasons,
    trades,
    currentHoldings,
    positionOf: (id) => POS[id] ?? null,
    nameOf: (id) => `Player ${id}`,
  };
  return evaluateCareerTrades(input);
}

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('a player who keeps producing after the trade season is worth more over his career than in that one season', () => {
  // Alice gets X in 2024 week 1 and starts him every week through 2026.
  const xOnAlice = [{ r: 1, start: ['X'] }, { r: 2 }];
  const seasons = ['2024', '2025', '2026'].map((y) => season(y, [xOnAlice, xOnAlice], OWNERS));
  const [t] = run(seasons, [trade('T1', '2024', 1, 1000, [side(1, 'alice', { players: ['X'] }), side(2, 'bob', {})])], { alice: ['X'] });

  const x = t.sides[0].assets[0];
  assert.deepEqual(t.seasons, ['2024', '2025', '2026']);
  assert.deepEqual(x.bySeason.map((l) => l.value), [20, 20, 20]);
  // The trade season alone is what the single-season view could ever see.
  assert.ok(x.value > x.bySeason[0].value);
  near(x.value, 60);
  near(x.production, 60);
  assert.equal(x.weeksForReceiver, 6);
  assert.equal(x.stillHeld, true);
  assert.equal(x.exit, undefined);
  assert.equal(t.seasonsPlayed, 3);
  assert.equal(t.verdict.winner, 0);
  near(t.verdict.margin, 60);
});

test('when the receiver trades him on, his value to the receiver stops there but his production carries on', () => {
  const alice = [{ r: 1, start: ['X'] }, { r: 4 }];
  const dave = [{ r: 4, start: ['X'] }, { r: 1 }];
  const seasons = [
    season('2024', [alice, alice], OWNERS),
    season('2025', [alice, dave], OWNERS), // traded to dave before 2025 week 2's games
    season('2026', [dave, dave], OWNERS),
  ];
  const trades = [
    trade('T1', '2024', 1, 1000, [side(1, 'alice', { players: ['X'] }), side(2, 'bob', {})]),
    trade('T2', '2025', 2, 5000, [side(4, 'dave', { players: ['X'] }), side(1, 'alice', {})]),
  ];
  const [t1, t2] = run(seasons, trades, { dave: ['X'] });

  const x = t1.sides[0].assets[0];
  assert.deepEqual(x.bySeason.map((l) => l.value), [20, 10, 0]);
  assert.deepEqual(x.bySeason.map((l) => l.production), [20, 20, 20]);
  near(x.value, 30);
  near(x.production, 60);
  assert.equal(x.stillHeld, false);
  // The follow-on trade is linked, so the page can jump to it.
  assert.deepEqual(x.exit, { kind: 'traded', season: '2025', week: 2, transactionId: 'T2' });

  // And dave's side of T2 counts its own trade week, because he started X that week.
  const xForDave = t2.sides[0].assets[0];
  assert.deepEqual(xForDave.bySeason.map((l) => l.value), [10, 20]);
  assert.equal(xForDave.stillHeld, true);
});

test('a dropped player stops counting for the manager who dropped him, even if someone else then starts him', () => {
  const alice = [{ r: 1, start: ['X'] }, { r: 2 }];
  const carol = [{ r: 3, start: ['X'] }, { r: 1 }];
  const seasons = [season('2024', [alice, carol], OWNERS)];
  const [t] = run(seasons, [trade('T1', '2024', 1, 1000, [side(1, 'alice', { players: ['X'] }), side(2, 'bob', {})])]);
  const x = t.sides[0].assets[0];
  near(x.value, 10);
  // Carol starts X and Q0 in week 2: QB average (30 + 10) / 2 = 20, so X is still +10.
  near(x.production, 20);
  assert.deepEqual(x.exit, { kind: 'dropped', season: '2024', week: 2 });
});

test('a manager who leaves the league stops counting there, and the exit says they left rather than dropped him', () => {
  // Alice leaves after 2024; erin takes over roster 1 with X still on it.
  const onRoster1 = [{ r: 1, start: ['X'] }, { r: 2 }];
  const seasons = [
    season('2024', [onRoster1, onRoster1], OWNERS),
    season('2025', [onRoster1, onRoster1], { ...OWNERS, 1: 'erin' }),
  ];
  const [t] = run(seasons, [trade('T1', '2024', 1, 1000, [side(1, 'alice', { players: ['X'] }), side(2, 'bob', {})])], { erin: ['X'] });
  const x = t.sides[0].assets[0];
  assert.deepEqual(x.bySeason.map((l) => l.value), [20, 0]);
  assert.deepEqual(x.bySeason.map((l) => l.production), [20, 20]);
  assert.equal(x.stillHeld, false);
  assert.deepEqual(x.exit, { kind: 'left', season: '2025', week: 1 });
});

test('the trade week counts only when the receiver had him; a week he was still the sender\'s is not the receiver\'s', () => {
  // Traded on the Monday night: bob still started X in week 1.
  const bobWeek = [{ r: 2, start: ['X'] }, { r: 1 }];
  const aliceWeek = [{ r: 1, start: ['X'] }, { r: 2 }];
  const seasons = [season('2024', [bobWeek, aliceWeek], OWNERS)];
  const [t] = run(seasons, [trade('T1', '2024', 1, 1000, [side(1, 'alice', { players: ['X'] }), side(2, 'bob', {})])], { alice: ['X'] });
  const x = t.sides[0].assets[0];
  near(x.value, 10);
  near(x.production, 10); // bob's week-1 start was before the trade
  assert.equal(x.stillHeld, true); // absent from alice's row in the trade week did not end it
});

test('a future pick traded in one season is credited with the player it became in the next season\'s draft', () => {
  // Alice's 2025 1st (roster 1) goes to bob in 2024. In 2025 alice's roster picks from slot 2.
  const draft2025: CareerDraftInput = {
    rounds: 4,
    slotToRosterId: { 1: 2, 2: 1 },
    // Both picks were MADE by roster 2 (bob): matching on roster_id would pick Z1. The pick's
    // identity is the original roster's slot, so it must resolve to Z2.
    picks: [
      { pick_no: 1, round: 1, draft_slot: 1, player_id: 'Z1', picked_by: 'u2', roster_id: 2, is_keeper: null, metadata: { first_name: 'Zed', last_name: 'One', position: 'RB', team: 'NE' } },
      { pick_no: 2, round: 1, draft_slot: 2, player_id: 'Z2', picked_by: 'u2', roster_id: 2, is_keeper: null, metadata: { first_name: 'Zed', last_name: 'Two', position: 'RB', team: 'NE' } },
    ],
  };
  const quiet = [{ r: 1 }, { r: 2 }];
  const z2OnBob = [{ r: 2, start: ['Z2'], bench: ['Z1'] }, { r: 1 }];
  const seasons = [
    season('2024', [quiet, quiet], OWNERS),
    season('2025', [z2OnBob, z2OnBob], OWNERS, [draft2025]),
    season('2026', [z2OnBob, z2OnBob], OWNERS),
  ];
  const [t] = run(seasons, [trade('T1', '2024', 2, 1000, [side(2, 'bob', { picks: [['2025', 1, 1]] }), side(1, 'alice', { players: ['Y'] })])], { bob: ['Z2', 'Z1'] });

  const pick = t.sides[0].assets[0];
  assert.equal(pick.kind, 'pick');
  assert.equal(pick.pick?.status, 'resolved');
  assert.equal(pick.pick?.pickNo, '1.02');
  assert.equal(pick.pick?.usedByReceiver, true);
  assert.equal(pick.playerId, 'Z2');
  assert.equal(pick.name, 'Zed Two');
  assert.deepEqual(pick.bySeason.map((l) => l.value), [0, 10, 10]);
  near(pick.value, 20);
  assert.equal(pick.stillHeld, true);
});

test('a pick flipped before its draft is worth nothing to the manager who flipped it, and links to the flip', () => {
  const draft2025: CareerDraftInput = {
    rounds: 4,
    slotToRosterId: { 1: 1 },
    picks: [{ pick_no: 1, round: 1, draft_slot: 1, player_id: 'Z1', picked_by: 'u3', roster_id: 3, is_keeper: null, metadata: { first_name: 'Zed', last_name: 'One', position: 'RB', team: 'NE' } }],
  };
  const z1OnCarol = [{ r: 3, start: ['Z1'] }, { r: 2 }];
  const seasons = [season('2024', [[{ r: 1 }]], OWNERS), season('2025', [z1OnCarol], OWNERS, [draft2025])];
  const trades = [
    trade('T1', '2024', 1, 1000, [side(2, 'bob', { picks: [['2025', 1, 1]] }), side(1, 'alice', {})]),
    trade('T2', '2025', 1, 2000, [side(3, 'carol', { picks: [['2025', 1, 1]] }), side(2, 'bob', {})]),
  ];
  const [t1] = run(seasons, trades);
  const pick = t1.sides[0].assets[0];
  assert.equal(pick.pick?.usedByReceiver, false);
  near(pick.value, 0);
  // Z1 20 vs R0 10 on carol's roster: +5. Production follows the asset, not the manager.
  near(pick.production, 5);
  assert.equal(pick.exit?.transactionId, 'T2');
  assert.equal(pick.stillHeld, false);
});

test('a pick whose draft has not happened yet is pending, valued separately from points when a value exists', () => {
  const seasons = [season('2026', [[{ r: 1 }, { r: 2 }]], OWNERS)];
  const trades = [trade('T1', '2026', 1, 1000, [
    side(1, 'alice', { picks: [['2027', 2, 2], ['2029', 4, 2]] }),
    side(2, 'bob', { players: ['X'] }),
  ])];
  const [t] = run(seasons, trades, { alice: [], bob: ['X'] });
  const [p2027, p2029] = t.sides[0].assets;
  assert.equal(p2027.pick?.status, 'pending');
  assert.equal(p2027.name, '2027 Round 2');
  assert.equal(p2027.stillHeld, true);
  assert.equal(p2029.pick?.status, 'pending');

  const [valued] = attachDynastyValues([t], { players: { X: 4000 }, picks: { '2027 2nd': 1500 }, source: 'test' });
  const alice = valued.sides[0];
  assert.equal(alice.assets[0].dynastyValue, 1500);
  // No listed value for a 2029 4th: unvalued, not worthless.
  assert.equal(alice.assets[1].dynastyValue, null);
  assert.equal(alice.dynastyValue, 1500);
  // A trade value is never blended into the points.
  near(alice.value, 0);
  near(alice.production, 0);
  assert.equal(valued.sides[1].dynastyValue, 4000);
});

test('managers are followed by owner_id: a roster id that changes hands between seasons does not move the credit', () => {
  // 2025: alice now has roster 2 and a new manager, erin, has roster 1.
  const s2024 = season('2024', [[{ r: 1, start: ['X'] }, { r: 2 }]], { 1: 'alice', 2: 'bob', 3: 'carol' });
  const s2025 = season('2025', [[{ r: 2, start: ['X'] }, { r: 1 }]], { 1: 'erin', 2: 'alice', 3: 'carol' });
  const s2026 = season('2026', [[{ r: 1, start: ['X'] }, { r: 2 }]], { 1: 'erin', 2: 'alice', 3: 'carol' });
  const [t] = run([s2024, s2025, s2026], [trade('T1', '2024', 1, 1000, [side(1, 'alice', { players: ['X'] }), side(2, 'bob', {})])], { erin: ['X'] });
  const x = t.sides[0].assets[0];
  // 2025 counts (alice's new roster id); 2026 does not (X is on erin's roster 1, alice's OLD id).
  assert.deepEqual(x.bySeason.map((l) => l.value), [10, 10, 0]);
  assert.deepEqual(x.exit, { kind: 'dropped', season: '2026', week: 1 });
});

test('a pick traded during a startup draft resolves in that draft, not the rookie draft', () => {
  const rookie: CareerDraftInput = {
    rounds: 2, startTime: 5000, lastPicked: 6000, slotToRosterId: { 1: 1 },
    picks: [{ pick_no: 1, round: 1, draft_slot: 1, player_id: 'Z1', picked_by: 'u1', roster_id: 1, is_keeper: null, metadata: { first_name: 'Rook', last_name: 'Ie', position: 'RB', team: 'NE' } }],
  };
  const startup: CareerDraftInput = {
    rounds: 30, startTime: 1000, lastPicked: 4000, slotToRosterId: { 1: 1 },
    picks: [{ pick_no: 1, round: 1, draft_slot: 1, player_id: 'Z2', picked_by: 'u2', roster_id: 2, is_keeper: null, metadata: { first_name: 'Start', last_name: 'Up', position: 'RB', team: 'NE' } }],
  };
  const seasons = [season('2021', [[{ r: 2, start: ['Z2'] }, { r: 1, start: ['Z1'] }]], OWNERS, [rookie, startup])];
  const during = trade('T1', '2021', 1, 2000, [side(2, 'bob', { picks: [['2021', 1, 1]] }), side(1, 'alice', {})]);
  const after = trade('T2', '2021', 1, 4500, [side(2, 'bob', { picks: [['2021', 1, 1]] }), side(1, 'alice', {})]);
  const [t1, t2] = run(seasons, [during, after]);
  assert.equal(t1.sides[0].assets[0].name, 'Start Up');
  assert.equal(t2.sides[0].assets[0].name, 'Rook Ie');
});

test('only dynasty and keeper leagues get the career view; redraft and guillotine keep the single season', () => {
  assert.equal(isCareerLeague({ settings: { type: 2 } }), true);
  assert.equal(isCareerLeague({ settings: { type: 1 } }), true);
  assert.equal(isCareerLeague({ settings: { type: 0 } }), false);
  assert.equal(isCareerLeague({ settings: { type: 3 } }), false);
  assert.equal(isCareerLeague({ settings: {} }), false);
  assert.equal(isCareerLeague(null), false);
});

test('an offseason trade, filed by Sleeper under week 1, is labelled offseason', () => {
  assert.equal(tradeTiming('2025', 1, Date.UTC(2025, 4, 29)), 'offseason');
  assert.equal(tradeTiming('2025', 1, Date.UTC(2025, 8, 7)), 'season');
  assert.equal(tradeTiming('2025', 4, Date.UTC(2025, 8, 25)), 'season');
});

test('the career leaderboard nets each manager against the best other side, by owner', () => {
  const alice = [{ r: 1, start: ['X'] }, { r: 2, start: ['Y'] }];
  const seasons = [season('2024', [alice, alice], OWNERS)];
  const trades = [
    trade('T1', '2024', 1, 1000, [side(1, 'alice', { players: ['X'] }), side(2, 'bob', { players: ['Y'] })]),
  ];
  const rows = careerManagerStats(run(seasons, trades), { alice: 'Alice', bob: 'Bob' });
  // X +10 x2 = 20 for alice; Y +5 x2 = 10 for bob.
  assert.deepEqual(rows.map((r) => [r.username, r.trades, r.won, r.lost, r.netValue]), [
    ['Alice', 1, 1, 0, 10],
    ['Bob', 1, 0, 1, -10],
  ]);
});

// --- Against a fake Sleeper: the loader, and the single-season evaluator left as it was ---

type Routes = Record<string, unknown>;

async function withSleeper<T>(routes: Routes, run: (calls: string[]) => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input).replace('https://api.sleeper.app/v1', '');
    calls.push(url);
    const body = url in routes ? routes[url] : url.includes('/transactions/') || url.includes('/matchups/') ? [] : undefined;
    return body === undefined ? new Response('not found', { status: 404 }) : new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = real;
    clearLeagueChainMemo();
  }
}

const MAHOMES = '4046'; // QB in data/player_index.json and sleeper_players.json
const LAMAR = '4881';   // QB
const BIJAN = '9509';   // RB
const CMC = '4034';     // RB

function realWeek(rows: { r: number; start: [string, number][] }[]): SleeperMatchup[] {
  return rows.map(({ r, start }) => ({
    roster_id: r, matchup_id: 1, custom_points: null,
    starters: start.map(([p]) => p), starters_points: start.map(([, pts]) => pts),
    players: start.map(([p]) => p), points: start.reduce((s, [, pts]) => s + pts, 0),
  }));
}

test('the loader walks the chain to its \'0\' end, credits a future pick with the player the next league drafted, and labels managers by their newest name', async () => {
  const L25 = '2500';
  const L26 = '2600';
  const league = (id: string, s: string, prev: string, status: string) => ({
    league_id: id, name: 'Test Dynasty', season: s, status, previous_league_id: prev, draft_id: `D${s}`, total_rosters: 2, sport: 'nfl',
    settings: { type: 2, playoff_week_start: 2, last_scored_leg: 1, draft_rounds: 1 },
  });
  const rosters = (aPlayers: string[], bPlayers: string[]) => [
    { roster_id: 1, owner_id: 'ua', players: aPlayers, starters: [], settings: {} },
    { roster_id: 2, owner_id: 'ub', players: bPlayers, starters: [], settings: {} },
  ];
  const routes: Routes = {
    '/state/nfl': { season: '2026', season_type: 'regular', week: 2, previous_season: '2025', league_season: '2026', leg: 2 },
    [`/league/${L26}`]: league(L26, '2026', L25, 'in_season'),
    [`/league/${L25}`]: league(L25, '2025', '0', 'complete'),
    [`/league/${L26}/rosters`]: rosters([MAHOMES, BIJAN], [LAMAR, CMC]),
    [`/league/${L25}/rosters`]: rosters([MAHOMES], [LAMAR, CMC]),
    [`/league/${L26}/users`]: [{ user_id: 'ua', display_name: 'Alice New' }, { user_id: 'ub', display_name: 'Bob' }],
    [`/league/${L25}/users`]: [{ user_id: 'ua', display_name: 'Alice Old' }, { user_id: 'ub', display_name: 'Bob' }],
    [`/league/${L26}/winners_bracket`]: [],
    [`/league/${L25}/winners_bracket`]: [],
    [`/league/${L25}/drafts`]: [],
    [`/league/${L26}/drafts`]: [{ draft_id: 'D2026', season: '2026', status: 'complete', settings: { rounds: 1 } }],
    // Bob's roster (2) has slot 1; the pick in that slot was made by Alice's roster (1).
    '/draft/D2026': { draft_id: 'D2026', season: '2026', status: 'complete', settings: { rounds: 1 }, slot_to_roster_id: { 1: 2, 2: 1 } },
    '/draft/D2026/picks': [
      { pick_no: 1, round: 1, draft_slot: 1, roster_id: 1, player_id: BIJAN, picked_by: 'ua', metadata: { first_name: 'Bijan', last_name: 'Robinson' } },
    ],
    // 2025, offseason (leg 1): Alice sends Lamar to Bob for Bob's 2026 1st.
    [`/league/${L25}/transactions/1`]: [{
      transaction_id: 'TX1', type: 'trade', status: 'complete', leg: 1, created: 1000, roster_ids: [1, 2],
      adds: { [LAMAR]: 2 }, drops: { [LAMAR]: 1 },
      draft_picks: [{ season: '2026', round: 1, roster_id: 2, previous_owner_id: 2, owner_id: 1 }],
      waiver_budget: [],
    }],
    [`/league/${L25}/matchups/1`]: realWeek([{ r: 1, start: [[MAHOMES, 20]] }, { r: 2, start: [[LAMAR, 30], [CMC, 15]] }]),
    [`/league/${L26}/matchups/1`]: realWeek([{ r: 1, start: [[MAHOMES, 20], [BIJAN, 25]] }, { r: 2, start: [[LAMAR, 30], [CMC, 15]] }]),
  };

  const data = await withSleeper(routes, async (calls) => {
    const d = await loadCareerTrades(L26);
    assert.ok(!calls.includes('/league/0'), 'stopped at the \'0\' terminator');
    return d;
  });
  assert.deepEqual(data.seasons, ['2025', '2026']);
  assert.deepEqual(data.through, { season: '2026', week: 1 });
  assert.equal(data.trades.length, 1);
  const [t] = data.trades;
  const alice = t.sides.find((s) => s.ownerId === 'ua')!;
  const bob = t.sides.find((s) => s.ownerId === 'ub')!;
  assert.equal(alice.username, 'Alice New');

  // Lamar 30 against Mahomes 20: QB average 25, so +5 in each season, and Bob still has him.
  const lamar = bob.assets[0];
  assert.equal(lamar.name, 'Lamar Jackson');
  assert.deepEqual(lamar.bySeason.map((l) => l.value), [5, 5]);
  assert.equal(lamar.stillHeld, true);

  // The 2026 1st lives in the NEXT league's draft. Bijan 25 against CMC 15: RB average 20, +5.
  const pick = alice.assets[0];
  assert.equal(pick.pick?.status, 'resolved');
  assert.equal(pick.name, 'Bijan Robinson');
  assert.equal(pick.pick?.usedByReceiver, true);
  assert.deepEqual(pick.bySeason.map((l) => l.value), [0, 5]);
  assert.equal(pick.stillHeld, true);
  // Bob +10 over two seasons against Alice's +5.
  assert.equal(t.sides[t.verdict.winner!].ownerId, 'ub');
  near(t.verdict.margin, 5);
});

test('the single-season evaluator is unchanged for a redraft league: weeks after the trade week, trade season only', async () => {
  const L = '9100';
  const routes: Routes = {
    '/state/nfl': { season: '2026', season_type: 'regular', week: 4, previous_season: '2025', league_season: '2026', leg: 4 },
    [`/league/${L}`]: { league_id: L, name: 'Redraft', season: '2026', status: 'in_season', total_rosters: 2, sport: 'nfl', settings: { type: 0, playoff_week_start: 15 } },
    [`/league/${L}/users`]: [{ user_id: 'ua', display_name: 'Alice' }, { user_id: 'ub', display_name: 'Bob' }],
    [`/league/${L}/rosters`]: [
      { roster_id: 1, owner_id: 'ua', players: [MAHOMES], settings: {} },
      { roster_id: 2, owner_id: 'ub', players: [LAMAR], settings: {} },
    ],
    [`/league/${L}/winners_bracket`]: [],
    [`/league/${L}/drafts`]: [],
    [`/league/${L}/transactions/1`]: [{
      transaction_id: 'R1', type: 'trade', status: 'complete', leg: 1, created: 1000, roster_ids: [1, 2],
      adds: { [MAHOMES]: 1, [LAMAR]: 2 }, drops: { [MAHOMES]: 2, [LAMAR]: 1 }, draft_picks: [], waiver_budget: [],
    }],
    [`/league/${L}/matchups/1`]: realWeek([{ r: 1, start: [[MAHOMES, 99]] }, { r: 2, start: [[LAMAR, 0]] }]),
    [`/league/${L}/matchups/2`]: realWeek([{ r: 1, start: [[MAHOMES, 30]] }, { r: 2, start: [[LAMAR, 20]] }]),
    [`/league/${L}/matchups/3`]: realWeek([{ r: 1, start: [[MAHOMES, 30]] }, { r: 2, start: [[LAMAR, 20]] }]),
  };
  const result = await withSleeper(routes, () => evaluateTradeEfficiency(L, '2026'));
  assert.equal(result.trades.length, 1);
  const [a, b] = result.trades[0].sides;
  // Week 1 (the trade week) is excluded, as it always has been; weeks 2-3, QB avg 25.
  assert.equal(a.username, 'Alice');
  assert.deepEqual(a.players.map((p) => [p.name, p.weeksStarted, p.totalEfficiency, p.totalSeasonEfficiency]), [['Patrick Mahomes', 2, 10, 10]]);
  assert.deepEqual(b.players.map((p) => [p.name, p.weeksStarted, p.totalEfficiency]), [['Lamar Jackson', 2, -10]]);
  assert.equal(a.totalEfficiency, 10);
  assert.equal(b.totalEfficiency, -10);
});
