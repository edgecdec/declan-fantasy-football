import test from 'node:test';
import assert from 'node:assert/strict';
import { GET as nflGames, clearScoreboardCache, type NflGame, type NflGamesResponse } from '@/app/api/betting/nfl-games/route';
import { MAX_GAME_SPAN_MS, freshMemo, reconcileGames, type SleeperScheduleGame } from '@/services/betting/scoreboard';
import { sideDistribution, type StarterInput } from '@/services/betting/liveOdds';

/**
 * The scoreboard must never be older than the points it is read against.
 *
 * On 2026-12-27 Graham's title odds read 75% at 9:08 PM and 59% the next morning with no game in
 * between: the proxy served a copy of the scoreboard from the middle of Sunday night's game, so two
 * Dallas starters were counted at their final points plus half their projection again.
 */

const KICKOFF = Date.parse('2026-12-28T01:20:00Z'); // Sunday night, JAX @ DAL
const NIGHT = KICKOFF + (3 * 60 + 48) * 60_000; // 9:08 PM PT, when the bad number was drawn

const snf = (over: Partial<NflGame> = {}): NflGame => ({
  id: '401', name: 'JAX @ DAL', state: 'in', detail: 'Halftime', period: 2, clock: '0:00',
  remainingMinutes: 30, teams: ['JAX', 'DAL'], startsAt: '2026-12-28T01:20Z', home: 'DAL', ...over,
});

const schedule = (status: string, week = 16): SleeperScheduleGame[] => [{ week, home: 'DAL', away: 'JAX', status }];

test('freshMemo: reused inside its time, fetched again and awaited after it, never stale', async () => {
  let clock = 0;
  let calls = 0;
  const memo = freshMemo<number>(30_000, 4, () => clock);
  const load = () => Promise.resolve(++calls);
  assert.equal(await memo.get('k', load), 1);
  clock = 29_999;
  assert.equal(await memo.get('k', load), 1, 'inside 30s: the same copy');
  clock = 30_000;
  assert.equal(await memo.get('k', load), 2, 'expired: the caller gets the NEW value, not the old one');
  clock = 10 * 60 * 60_000;
  assert.equal(await memo.get('k', load), 3, 'after a quiet spell of hours, still fresh');
});

test('freshMemo: concurrent callers share one fetch, and a failure is not remembered', async () => {
  let calls = 0;
  const memo = freshMemo<number>(30_000, 4, () => 0);
  let release!: (n: number) => void;
  const slow = () => { calls++; return new Promise<number>(r => { release = r; }); };
  const both = Promise.all([memo.get('k', slow), memo.get('k', slow)]);
  release(7);
  assert.deepEqual(await both, [7, 7]);
  assert.equal(calls, 1);

  await assert.rejects(memo.get('bad', () => Promise.reject(new Error('down'))));
  assert.equal(await memo.get('bad', () => Promise.resolve(1)), 1, 'retried at once, not cached as a failure');
});

test('reconcileGames: a game Sleeper has scored complete is final, whatever the scoreboard says', () => {
  const [g] = reconcileGames([snf()], schedule('complete'), 16, KICKOFF + 60 * 60_000);
  assert.equal(g.state, 'post');
  assert.equal(g.remainingMinutes, 0);
  assert.equal(g.settledBy, 'sleeper');

  const [live] = reconcileGames([snf()], schedule('in_game'), 16, KICKOFF + 60 * 60_000);
  assert.equal(live.state, 'in', 'still on by both: left alone');
  assert.equal(live.remainingMinutes, 30);

  const [otherWeek] = reconcileGames([snf()], schedule('complete', 6), 16, KICKOFF + 60 * 60_000);
  assert.equal(otherWeek.state, 'in', "the teams' game in another week says nothing about this one");

  const [noWeek] = reconcileGames([snf()], schedule('complete'), null, KICKOFF + 60 * 60_000);
  assert.equal(noWeek.state, 'in', 'without a week the schedule cannot be matched, so it is unused');

  const was = reconcileGames(
    [snf({ teams: ['WSH', 'MIN'], name: 'WSH @ MIN' })],
    [{ week: 16, home: 'MIN', away: 'WAS', status: 'complete' }],
    16,
    KICKOFF,
  );
  assert.equal(was[0].state, 'post', "Sleeper's WAS is ESPN's WSH");
});

test('reconcileGames: a game further past kickoff than any game runs is final', () => {
  const [early] = reconcileGames([snf()], null, 16, KICKOFF + MAX_GAME_SPAN_MS - 60_000);
  assert.equal(early.state, 'in', 'a long game with overtime is still a game');
  const [late] = reconcileGames([snf()], null, 16, KICKOFF + MAX_GAME_SPAN_MS + 60_000);
  assert.equal(late.state, 'post');
  assert.equal(late.settledBy, 'overdue');
  const [pre] = reconcileGames([snf({ state: 'pre', remainingMinutes: 60 })], null, 16, KICKOFF + MAX_GAME_SPAN_MS + 60_000);
  assert.equal(pre.state, 'post', 'a pre-game copy of a game long finished is just as wrong');
  const [done] = reconcileGames([snf({ state: 'post', remainingMinutes: 0, detail: 'Final/OT' })], schedule('complete'), 16, NIGHT);
  assert.equal(done.detail, 'Final/OT', 'a game already final is untouched');
  assert.equal(done.settledBy, undefined);
});

test('a stale "in" scoreboard against final points adds nothing on top of them', () => {
  // George Pickens' night: 28.3 final on Sleeper, projected 12.6, scoreboard frozen at halftime.
  const starter = (game: NflGame): StarterInput => ({
    playerId: '9999', position: 'WR', actualPoints: 28.3, projectedPoints: 12.6,
    gameState: game.state, remainingMinutes: game.remainingMinutes,
  });
  const stale = sideDistribution([starter(snf())]);
  assert.ok(stale.mean > 28.3 + 5, 'unguarded: the unplayed half is counted again');

  for (const [why, sched] of [['Sleeper complete', schedule('complete')], ['overdue', null]] as const) {
    const now = why === 'overdue' ? KICKOFF + MAX_GAME_SPAN_MS + 1 : NIGHT;
    const [g] = reconcileGames([snf()], sched, 16, now);
    const d = sideDistribution([starter(g)]);
    assert.equal(d.mean, 28.3, `${why}: final points and nothing more`);
    assert.equal(d.variance, 0, `${why}: no spread left`);
  }
});

test('the proxy: never answers with an expired copy, and reports a Sleeper-complete game final', async () => {
  const realFetch = globalThis.fetch;
  const espnCalls: RequestInit[] = [];
  let espnState = 'in';
  // Kicked off an hour ago by the real clock, which the proxy reads, so it is not overdue.
  const kickoff = new Date(Date.now() - 60 * 60_000).toISOString();
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('espn.com')) {
      espnCalls.push(init ?? {});
      return Response.json({
        events: [{
          id: '401', shortName: 'JAX @ DAL', date: kickoff,
          competitions: [{
            status: { type: { state: espnState, detail: 'Halftime' }, period: 2, displayClock: '0:00' },
            competitors: [
              { homeAway: 'home', score: '20', team: { id: '6', abbreviation: 'DAL' } },
              { homeAway: 'away', score: '17', team: { id: '30', abbreviation: 'JAX' } },
            ],
          }],
        }],
      });
    }
    if (url.includes('api.sleeper.com/schedule')) return Response.json(schedule(espnState === 'in' ? 'in_game' : 'complete'));
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  try {
    clearScoreboardCache();
    const ask = async () =>
      (await (await nflGames(new Request('http://local/api/betting/nfl-games?season=2026&week=16'))).json()) as NflGamesResponse;
    const first = await ask();
    assert.equal(first.games[0].state, 'in');
    assert.equal(espnCalls.length, 1);
    assert.equal(espnCalls[0].cache, 'no-store', "never through Next's data cache, which serves stale");
    assert.equal((espnCalls[0] as { next?: unknown }).next, undefined);
    await ask();
    assert.equal(espnCalls.length, 1, 'reused inside 30s');

    // ESPN still frozen at halftime, Sleeper has the game complete: the proxy says final.
    clearScoreboardCache();
    espnState = 'in';
    globalThis.fetch = ((orig => async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes('api.sleeper.com/schedule') ? Response.json(schedule('complete')) : orig(input, init)
    )(globalThis.fetch)) as typeof fetch;
    const frozen = await ask();
    assert.equal(frozen.games[0].state, 'post');
    assert.equal(frozen.games[0].remainingMinutes, 0);
  } finally {
    globalThis.fetch = realFetch;
    clearScoreboardCache();
  }
});
