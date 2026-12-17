import test from 'node:test';
import assert from 'node:assert/strict';
import {
  finishPlace, finishedPhase, holderOf, leagueTraits, matchesFormat, matchesStatus, sortLeagues, stagePhase,
  standingsPlace, traitsText, type LeagueListRow, type LeaguesResponse,
} from '@/lib/betting/leagueList';
import type { WeekStage } from '@/services/week/weekSections';
import { filterLeagues, messages, renderLeagues, resolvePlayer, searchPlayers } from '../bot/src/leaguesView';

const row = (over: Partial<LeagueListRow>): LeagueListRow => ({
  leagueId: '100', name: 'League', phase: 'regular', phaseText: 'regular season · week 12', record: '9-3', seed: 2,
  traits: { kind: 'redraft', bestBall: false, superflex: false, idp: false, ppr: 1, teams: 12 },
  ...over,
});

test('format traits: kind, best ball, superflex, IDP, PPR value and team count', () => {
  const t = leagueTraits({
    total_rosters: 12,
    settings: { type: 2, best_ball: 1 },
    roster_positions: ['QB', 'RB', 'WR', 'TE', 'FLEX', 'SUPER_FLEX', 'DL', 'LB', 'DB', 'BN'],
    scoring_settings: { rec: 0.5 },
  });
  assert.deepEqual(t, { kind: 'dynasty', bestBall: true, superflex: true, idp: true, ppr: 0.5, teams: 12 });
  assert.equal(traitsText(t), 'dynasty · best ball · superflex · IDP · 0.5 PPR · 12 teams');
  const plain = leagueTraits({ total_rosters: 10, settings: { type: 0 }, roster_positions: ['QB', 'FLEX'], scoring_settings: { rec: 0 } });
  assert.equal(traitsText(plain), 'redraft · standard · 10 teams');
  assert.equal(leagueTraits({ settings: { type: 3 } }).kind, 'guillotine');
  assert.equal(leagueTraits({ settings: { type: 1 }, scoring_settings: { rec: 1 } }).kind, 'keeper');
});

test('phase: the /week stage as a phase, legs spelled out, a bye and a knockout', () => {
  const g = (section: 'final' | 'semi' | 'quarter' | 'regular' | 'consolation', label: string, leg = 1, legs = 1): WeekStage =>
    ({ kind: 'game', section, label, leg, legs });
  assert.deepEqual(stagePhase(g('semi', 'Semifinal', 2, 2)), { phase: 'semi', text: 'Semifinal, leg 2 of 2' });
  assert.deepEqual(stagePhase(g('final', 'Final')), { phase: 'final', text: 'Final' });
  assert.deepEqual(stagePhase(g('consolation', 'Toilet bowl')), { phase: 'consolation', text: 'Toilet bowl' });
  assert.deepEqual(stagePhase(g('regular', 'Regular season')), { phase: 'regular', text: 'regular season' });
  assert.deepEqual(stagePhase({ kind: 'bye', nextWeek: 16, label: 'on bye; next game week 16' }), { phase: 'bye', text: 'on bye; next game week 16' });
  assert.deepEqual(stagePhase({ kind: 'out', label: 'out — lost the quarterfinal' }), { phase: 'eliminated', text: 'out — lost the quarterfinal' });
  assert.equal(stagePhase({ kind: 'out', label: 'season over' }).phase, 'over');
});

test('a finished season: champion, a place from the placement games, or missed the playoffs', () => {
  const bracket = [
    { r: 3, m: 7, w: 4, l: 9, p: 1 },
    { r: 3, m: 8, w: 2, l: 6, p: 3 },
    { r: 3, m: 9, w: 5, l: 1, p: 5 },
    { r: 2, m: 5, w: 4, l: 2 },
  ];
  assert.equal(finishPlace(bracket, 4), 1);
  assert.equal(finishPlace(bracket, 9), 2);
  assert.equal(finishPlace(bracket, 6), 4);
  assert.equal(finishPlace(bracket, 1), 6);
  assert.equal(finishPlace(bracket, 11), null);
  assert.deepEqual(finishedPhase(1, true), { phase: 'champion', text: 'champion' });
  assert.deepEqual(finishedPhase(4, true), { phase: 'over', text: 'season over — 4th' });
  assert.deepEqual(finishedPhase(null, false), { phase: 'over', text: 'season over — missed the playoffs' });
});

test('seed: record first, a tie as half a win, then points for', () => {
  const r = (roster_id: number, wins: number, losses: number, ties: number, fpts: number) =>
    ({ roster_id, settings: { wins, losses, ties, fpts, fpts_decimal: 0 } });
  const rosters = [r(1, 9, 5, 0, 1500), r(2, 9, 4, 1, 1400), r(3, 9, 5, 0, 1600), r(4, 10, 4, 0, 1300)];
  assert.deepEqual([4, 2, 3, 1].map(id => standingsPlace(rosters, id)), [1, 2, 3, 4]);
});

test('order and filters: playoffs, then regular season, then the rest; active and eliminated', () => {
  const rows = [
    row({ leagueId: 'c', name: 'Toilet', phase: 'consolation' }),
    row({ leagueId: 'p', name: 'Pre', phase: 'predraft', record: null, seed: null }),
    row({ leagueId: 'b', name: 'Bye', phase: 'bye' }),
    row({ leagueId: 's', name: 'Semi', phase: 'semi' }),
    row({ leagueId: 'r', name: 'Reg', phase: 'regular' }),
    row({ leagueId: 'x', name: 'Out', phase: 'eliminated' }),
    row({ leagueId: 'w', name: 'Won', phase: 'champion' }),
    row({ leagueId: 'g', name: 'Chop', phase: 'eliminated', traits: { kind: 'guillotine', bestBall: true, superflex: false, idp: false, ppr: 1, teams: 18 } }),
  ];
  assert.deepEqual(sortLeagues(rows).map(r => r.leagueId), ['s', 'b', 'r', 'p', 'w', 'c', 'g', 'x']);
  assert.deepEqual(rows.filter(r => matchesStatus(r, 'active')).map(r => r.leagueId).sort(), ['b', 'p', 'r', 's']);
  assert.deepEqual(rows.filter(r => matchesStatus(r, 'eliminated')).map(r => r.leagueId).sort(), ['c', 'g', 'x']);
  assert.deepEqual(rows.filter(r => matchesFormat(r, 'guillotine')).map(r => r.leagueId), ['g']);
  assert.deepEqual(rows.filter(r => matchesFormat(r, 'bestball')).map(r => r.leagueId), ['g']);
  assert.equal(filterLeagues(rows, { status: 'eliminated', format: 'guillotine' }).length, 1);
});

test('who has the player: you, a manager, on waivers inside the window, a free agent, not drafted', () => {
  const rosters = [
    { roster_id: 1, owner_id: 'me', players: ['4984', '17'] },
    { roster_id: 2, owner_id: 'u2', players: ['6794'] },
  ];
  const base = {
    rosters, myRosterId: 1, drafted: true, droppedAt: null, waiverMs: 2 * 86_400_000, now: 1_000_000_000_000,
    nameOf: (owner: string | null) => (owner === 'u2' ? 'cemisme' : '?'),
  };
  assert.equal(holderOf({ ...base, playerId: '4984' }), 'you');
  assert.equal(holderOf({ ...base, playerId: '6794' }), 'cemisme');
  assert.equal(holderOf({ ...base, playerId: '999', droppedAt: base.now - 86_400_000 }), 'on waivers');
  assert.equal(holderOf({ ...base, playerId: '999', droppedAt: base.now - 3 * 86_400_000 }), 'FA', 'past the waiver window');
  assert.equal(holderOf({ ...base, playerId: '999' }), 'FA');
  assert.equal(holderOf({ ...base, playerId: '4984', drafted: false }), 'not drafted');
});

const response = (n: number, player: LeaguesResponse['player'] = null): LeaguesResponse => ({
  user: { userId: 'u', displayName: 'edgecdec' },
  season: '2026',
  player,
  leagues: sortLeagues(Array.from({ length: n }, (_, i) => row({
    leagueId: `11000000000000000${String(i).padStart(2, '0')}`,
    name: `League *${i}* with a long-ish name`,
    phase: (['semi', 'quarter', 'regular', 'consolation', 'bye'] as const)[i % 5],
    phaseText: 'Semifinal, leg 2 of 2',
    holder: player ? (i % 3 ? 'FA' : 'you') : undefined,
  }))),
});

test('bot text: grouped rows with each id in a code span, then a code block of name · id', () => {
  const data = response(4, { id: '4984', name: 'Josh Allen', position: 'QB', team: 'BUF' });
  const embeds = renderLeagues(data, { status: 'all', format: null });
  const text = embeds.map(e => e.description ?? '').join('\n');
  assert.match(embeds[0].title!, /^edgecdec — 4 leagues, 2026$/);
  assert.ok(text.indexOf('__Playoffs__') < text.indexOf('__Regular season__'));
  assert.ok(text.includes(`**League 0 with a long-ish name** \`${data.leagues[0].leagueId}\``), 'markdown in a name is dropped, not rendered');
  assert.ok(text.includes('Josh Allen: **you**'));
  const ids = embeds.find(e => e.title === 'League ids')!.description!;
  assert.ok(ids.startsWith('```\n') && ids.endsWith('\n```'));
  assert.equal(ids.split('\n').filter(l => / · \d+$/.test(l)).length, 4);
  assert.match(embeds[0].footer!.text, /Josh Allen \(QB, BUF\)/);
});

test('bot text: 40 leagues stay inside Discord\'s limits, split across messages', () => {
  const embeds = renderLeagues(response(40), { status: 'all', format: null });
  for (const e of embeds) assert.ok((e.description ?? '').length <= 4096);
  const batches = messages(embeds);
  assert.ok(batches.length >= 2);
  for (const b of batches) {
    assert.ok(b.length <= 10);
    assert.ok(b.reduce((s, e) => s + (e.title?.length ?? 0) + (e.description?.length ?? 0) + (e.footer?.text.length ?? 0), 0) <= 6000);
  }
  // Every league is in the ids block exactly once.
  const ids = embeds.filter(e => e.description?.startsWith('```')).map(e => e.description!).join('\n');
  assert.equal(ids.split('\n').filter(l => / · \d+$/.test(l)).length, 40);
  assert.equal(renderLeagues(response(3), { status: 'eliminated', format: 'idp' })[0].description, 'None match those filters.');
});

test('player autocomplete: names starting with what was typed, rostered players first', () => {
  const index = {
    '4984': { n: 'Josh Allen', p: 'QB', t: 'BUF' },
    '1': { n: 'Joshua Allenby', p: 'WR', t: null },
    '2': { n: 'Keenan Allen', p: 'WR', t: 'CHI' },
    '3': { n: 'Josh Allen', p: 'LB', t: null },
    '4': { n: 'Marcus Allenson', p: 'RB', t: 'NYJ' },
  };
  const hits = searchPlayers(index, 'josh allen');
  assert.deepEqual(hits[0], { id: '4984', label: 'Josh Allen (QB, BUF)' });
  assert.deepEqual(searchPlayers(index, 'allen').map(h => h.id), ['4984', '2', '4', '3', '1']);
  assert.deepEqual(searchPlayers(index, 'a'), [], 'one letter is too little to search on');
  assert.equal(resolvePlayer(index, '4984'), '4984', 'a picked suggestion is its id');
  assert.equal(resolvePlayer(index, 'josh allen'), '4984', 'typed in full: the namesake on a team');
  assert.equal(resolvePlayer(index, 'nobody'), null);
});
