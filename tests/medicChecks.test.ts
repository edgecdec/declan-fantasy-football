import test from 'node:test';
import assert from 'node:assert/strict';
import { rosterCapFixture } from './fixtures/rosterCapTest';
import { checkLeague, MAX_LISTED_EMPTY_SLOTS, type MedicLeague, type MedicPlayer, type MedicRoster } from '@/services/medic/rosterChecks';

/**
 * Roster Medic on a league it was not written for: best ball, 280 starting slots, 300-player
 * rosters and two IR slots. It listed 285 issues there, 299 of them critical, almost none of which
 * a manager could act on. Player names are synthetic.
 */

const fx = rosterCapFixture();
const league = fx.league as unknown as MedicLeague;
const myRoster = fx.rosters.find(r => r.owner_id === fx.myUserId)! as unknown as MedicRoster;
const pre = () => 'pre' as const;

/** Synthetic player records for a roster, the first `injured` of them on IR. */
function playersFor(ids: string[], injured: number): Record<string, MedicPlayer> {
  return Object.fromEntries(ids.map((pid, i) => [
    pid,
    { first_name: 'Player', last_name: String(i + 1), injury_status: i < injured ? 'IR' : null },
  ]));
}

test('best ball: no lineup advice, because Sleeper sets the lineup', () => {
  const ids = myRoster.players ?? [];
  // Empty and injured "starters" both: neither is the manager's to fix in best ball.
  const roster = { ...myRoster, starters: ids.slice(0, 10).concat(['0', '0', '0', '0', '0']) };
  const { issues } = checkLeague({ league, roster, players: playersFor(ids, 10), stateOf: pre, anyGameLeft: true });
  assert.equal(issues.filter(i => i.id.startsWith('start-')).length, 0);
});

test('IR: more qualifying players than open slots is one issue, not one per player', () => {
  const ids = myRoster.players ?? [];
  const roster = { ...myRoster, reserve: [] };
  const { issues } = checkLeague({ league, roster, players: playersFor(ids, 12), stateOf: pre, anyGameLeft: true });
  const ir = issues.filter(i => i.id.startsWith('ir-'));
  assert.equal(ir.length, 1);
  assert.match(ir[0].message, /^12 players qualify for IR and you have 2 open IR slots: /);
  assert.match(ir[0].message, /and 7 more\.$/, 'names are capped');
});

test('IR: as many players as open slots are each named', () => {
  const ids = myRoster.players ?? [];
  const roster = { ...myRoster, reserve: [] };
  const { issues } = checkLeague({ league, roster, players: playersFor(ids, 2), stateOf: pre, anyGameLeft: true });
  assert.deepEqual(
    issues.filter(i => i.id.startsWith('ir-')).map(i => i.message),
    ['Move Player 1 (IR) to IR.', 'Move Player 2 (IR) to IR.'],
  );
});

test('IR: no suggestions once every IR slot is full', () => {
  const ids = myRoster.players ?? [];
  const roster = { ...myRoster, players: ids, reserve: ids.slice(-2) };
  const { issues } = checkLeague({ league, roster, players: playersFor(ids, 12), stateOf: pre, anyGameLeft: true });
  assert.equal(issues.filter(i => i.id.startsWith('ir-')).length, 0);
});

const managed = { ...league, settings: { ...league.settings, best_ball: 0 } };

test('many empty starting slots are summarised by slot', () => {
  const ids = myRoster.players ?? [];
  const starters = ids.slice(0, 280);
  for (const i of [0, 1, 2, 3, 4, 20, 21]) starters[i] = '0';
  const { issues } = checkLeague({
    league: managed, roster: { ...myRoster, starters }, players: playersFor(ids, 0), stateOf: pre, anyGameLeft: true,
  });
  const empty = issues.filter(i => i.id.startsWith('start-empty-'));
  assert.equal(empty.length, 1);
  assert.match(empty[0].message, /^7 empty starting slots — QB ×5, RB ×2\.$/);
});

test(`up to ${MAX_LISTED_EMPTY_SLOTS} empty slots are each named, as before`, () => {
  const ids = myRoster.players ?? [];
  const starters = ids.slice(0, 280);
  starters[0] = '0';
  starters[20] = '0';
  const { issues } = checkLeague({
    league: managed, roster: { ...myRoster, starters }, players: playersFor(ids, 0), stateOf: pre, anyGameLeft: true,
  });
  assert.deepEqual(
    issues.filter(i => i.id.startsWith('start-empty-')).map(i => i.message),
    ['Empty QB slot — nothing is set to start there.', 'Empty RB slot — nothing is set to start there.'],
  );
});

test('an injured starter is flagged while his game is still to come, and locked once it starts', () => {
  const ids = myRoster.players ?? [];
  const starters = ids.slice(0, 280);
  const players = playersFor(ids, 1);
  const before = checkLeague({ league: managed, roster: { ...myRoster, starters }, players, stateOf: pre, anyGameLeft: true });
  assert.ok(before.issues.some(i => i.message === 'Starting Player 1 is IR.'));
  const during = checkLeague({ league: managed, roster: { ...myRoster, starters }, players, stateOf: () => 'in', anyGameLeft: true });
  assert.ok(!during.issues.some(i => i.id.startsWith('start-inj-')));
  assert.equal(during.locked, 1);
});

test('a roster chopped from a guillotine has nothing to manage', () => {
  const out = fx.rosters.find(r => r.settings.eliminated)! as unknown as MedicRoster;
  const { issues, locked } = checkLeague({ league: managed, roster: out, players: {}, stateOf: pre, anyGameLeft: true });
  assert.deepEqual(issues, []);
  assert.equal(locked, 0);
});
