import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHistory, seasonGames, seasonSummary, seasonWeeks, type MatchupLike, type SeasonInput } from '@/lib/history/historyGames';
import {
  careerView, findManager, games3, leagueView, managerList, matrixView, pct, rivalryView, round1,
} from '@/lib/history/historyViews';
import { parseHistoryRequest } from '@/lib/history/historyRequest';
import {
  careerImageHeight, cellFill, faintBelow, footnote, leagueImageHeight, matrixImageHeight, matrixLayout,
  renderCareerImage, renderLeagueImage, renderMatrixImage, renderRivalryImage, rivalryImageHeight,
} from '@/lib/history/historyImage';
import { CARD_W } from '@/lib/betting/imageKit';
import type { BracketMatch } from '@/lib/betting/playoffBracket';
import type { Record3 } from '@/lib/history/historyTypes';
import {
  footerText, historyCaption, historySummary, historyTitle, leagueChoices, managerChoices, renderHistoryText,
} from '../bot/src/historyView';

/**
 * /history: a league's seasons become one list of games, and every card and text line is read off
 * that list. Synthetic leagues throughout, with the awkward cases Sleeper actually produces.
 */

type Week = [number, number, number, (number | null)?][]; // roster, matchup, points, custom_points

function season(over: {
  year: string;
  owners: Record<number, string>;
  names?: Record<string, string>;
  weeks: Record<number, Week>;
  winners?: BracketMatch[];
  losers?: BracketMatch[];
  records?: Record<number, [number, number, number?]>;
  through?: number;
  settings?: Record<string, unknown>;
  status?: string;
  eliminated?: Record<number, number>;
}): SeasonInput {
  const matchups = new Map<number, MatchupLike[]>();
  for (const [w, rows] of Object.entries(over.weeks)) {
    matchups.set(Number(w), rows.map(([roster_id, matchup_id, points, custom]) => ({ roster_id, matchup_id, points, custom_points: custom ?? null })));
  }
  const ids = Object.keys(over.owners).map(Number);
  return {
    league: {
      league_id: `L${over.year}`, name: 'Test League', season: over.year, status: over.status ?? 'complete',
      settings: { playoff_week_start: 4, playoff_round_type: 0, ...over.settings },
    },
    rosters: ids.map(id => ({
      roster_id: id, owner_id: over.owners[id].startsWith('roster:') ? null : over.owners[id],
      settings: {
        wins: over.records?.[id]?.[0] ?? 0, losses: over.records?.[id]?.[1] ?? 0, ties: over.records?.[id]?.[2] ?? 0,
        fpts: 100 * (5 - id), fpts_decimal: 0, eliminated: over.eliminated?.[id] ?? null,
      },
    })),
    rosterToOwner: over.owners,
    // As the league chain names them: an orphan roster is "Team <id>".
    ownerNames: Object.fromEntries(Object.entries(over.owners).map(([id, o]) => [o, o.startsWith('roster:') ? `Team ${id}` : over.names?.[o] ?? o])),
    winnersBracket: over.winners ?? [],
    losersBracket: over.losers ?? [],
    matchups,
    throughWeek: over.through ?? 99,
  };
}

const OWNERS = { 1: 'ann', 2: 'bob', 3: 'cat', 4: 'dan' };

/** 2024: three regular weeks, a four-team bracket (semis wk4, final + 3rd place wk5), a toilet bowl. */
const s2024 = season({
  year: '2024',
  owners: OWNERS,
  names: { ann: 'Ann Old', bob: 'bob', cat: 'cat', dan: 'dan' },
  weeks: {
    1: [[1, 1, 120], [2, 1, 100], [3, 2, 90], [4, 2, 95]],
    2: [[1, 1, 110], [3, 1, 111], [2, 2, 80, 130], [4, 2, 120]], // bob's 80 corrected to 130
    3: [[1, 1, 100], [4, 1, 100], [2, 2, 140], [3, 2, 60]], // ann and dan tie
    4: [[1, 1, 150], [4, 1, 90], [2, 2, 101], [3, 2, 99]],
    5: [[1, 1, 130], [2, 1, 131], [4, 2, 70], [3, 2, 71]],
  },
  winners: [
    { r: 1, m: 1, t1: 1, t2: 4, w: 1, l: 4 },
    { r: 1, m: 2, t1: 2, t2: 3, w: 2, l: 3 },
    { r: 2, m: 3, t1: 1, t2: 2, w: 2, l: 1, t1_from: { w: 1 }, t2_from: { w: 2 }, p: 1 },
    { r: 2, m: 4, t1: 4, t2: 3, w: 3, l: 4, t1_from: { l: 1 }, t2_from: { l: 2 }, p: 3 },
  ],
  records: { 1: [2, 0, 1], 2: [2, 1], 3: [1, 2], 4: [0, 2, 1] },
});

/**
 * 2025, in progress through week 2, with the median on: ann renamed, cat's roster now an orphan, a
 * playoff round that has not finished (no winner), so it must not count.
 */
const s2025 = season({
  year: '2025',
  owners: { 1: 'ann', 2: 'bob', 3: 'roster:3', 4: 'dan' },
  names: { ann: 'Ann New', bob: 'bob', dan: 'dan' },
  weeks: {
    1: [[1, 1, 100], [2, 1, 90], [3, 2, 80], [4, 2, 85]],
    2: [[1, 1, 90], [4, 1, 120], [2, 2, 100], [3, 2, 0]],
    3: [[1, 1, 0], [3, 1, 0], [2, 2, 0], [4, 2, 0]],
  },
  winners: [{ r: 1, m: 1, t1: 1, t2: 4, w: null, l: null }],
  records: { 1: [2, 2], 2: [3, 1], 3: [0, 4], 4: [3, 1] },
  through: 2,
  status: 'in_season',
  settings: { league_average_match: 1 },
});

const data = buildHistory([s2025, s2024]);

test('regular season: pairs by matchup_id, commissioner corrections win, a tie is a tie', () => {
  const g = seasonGames(s2024).filter(x => x.kind === 'regular');
  assert.equal(g.length, 6);
  const corrected = g.find(x => x.week === 2 && (x.a === 'bob' || x.b === 'bob'))!;
  assert.equal(corrected.a === 'bob' ? corrected.pa : corrected.pb, 130);
  assert.equal(corrected.winner, 'bob');
  const tie = g.find(x => x.week === 3 && x.a === 'ann')!;
  assert.equal(tie.winner, null);
});

test('a side that scored 0 forfeited: kept as a game, never as head-to-head', () => {
  // 2025 week 2: the orphaned roster scored nothing against bob.
  const forfeit = seasonGames(s2025).find(x => x.kind === 'forfeit')!;
  assert.deepEqual([forfeit.label, forfeit.a, forfeit.b, forfeit.pa, forfeit.pb], ['wk2', 'bob', 'roster:3', 100, 0]);
  const v = matrixView(data, null);
  assert.equal(v.meta.forfeits, 1);
  const bob = v.managers.find(m => m.userId === 'bob')!;
  assert.equal(games3(bob.record), 6, 'three 2024 weeks, two 2024 playoff games, one 2025 week; the forfeit is not a seventh');
  // A commissioner's forced result is the same thing: 999 against an empty roster.
  const forced = seasonGames(season({ year: '2026', owners: OWNERS, weeks: { 1: [[1, 1, 70, 999], [2, 1, 0], [3, 2, 90], [4, 2, 80]] }, settings: { playoff_week_start: 0 } }));
  assert.deepEqual(forced.map(g => g.kind), ['forfeit', 'regular']);
  assert.match(footnote(v.meta), /1 forfeit \(a side scored 0\) left out/);
});

test('playoffs: the championship path, placement apart, a toilet bowl won on points; unfinished rounds left out', () => {
  // A toilet bowl advances the LOWER score, so its `w` (dan) is not who won the game (cat, 99-90).
  const g = seasonGames({ ...s2024, losersBracket: [{ r: 1, m: 5, t1: 3, t2: 4, w: 4, l: 3 }] });
  const final = g.find(x => x.label === 'final')!;
  assert.equal(final.kind, 'playoff');
  assert.equal(final.winner, 'bob');
  assert.equal(g.filter(x => x.label === 'semifinal').length, 2);
  const third = g.find(x => x.kind === 'placement')!;
  assert.equal(third.label, '3rd-place game');
  assert.equal(third.winner, 'cat');
  const bowl = g.find(x => x.kind === 'consolation')!;
  assert.equal(bowl.winner, 'cat');
  assert.equal(seasonGames(s2025).filter(x => x.kind === 'playoff' || x.kind === 'placement').length, 0, 'no winner yet, so not a game');
  assert.equal(seasonGames(s2025).filter(x => x.week === 3).length, 0, 'week 3 is not over');
});

test('a two-week round is one game, on aggregate, and its weeks are fetched', () => {
  const twoWeek = season({
    year: '2023', owners: OWNERS, settings: { playoff_week_start: 4, playoff_round_type: 2 },
    weeks: { 4: [[1, 1, 100], [2, 1, 120]], 5: [[1, 1, 130], [2, 1, 90]] },
    winners: [{ r: 1, m: 1, t1: 1, t2: 2, w: 1, l: 2, p: 1 }],
  });
  const [g] = seasonGames(twoWeek);
  assert.equal(g.weeks, 2);
  assert.equal(g.pa, 230);
  assert.equal(g.pb, 210);
  assert.equal(g.label, 'final');
  assert.deepEqual(seasonWeeks(twoWeek.league, 1, 99), [1, 2, 3, 4, 5]);
  assert.deepEqual(seasonWeeks(twoWeek.league, 1, 4), [1, 2, 3, 4], 'bounded by the last finished week');
  assert.deepEqual(seasonWeeks({ ...twoWeek.league, settings: { playoff_week_start: 15, playoff_round_type: 2 } }, 3, 99).at(-1), 20);
});

test('a guillotine season has no games; its champion is the last roster standing', () => {
  const g = season({
    year: '2022', owners: OWNERS, settings: { type: 3 }, weeks: { 1: [[1, 1, 100], [2, 2, 90], [3, 3, 80], [4, 4, 70]] },
    eliminated: { 4: 1, 3: 2, 2: 3 },
  });
  assert.deepEqual(seasonGames(g), []);
  const s = seasonSummary(g);
  assert.equal(s.champion, 'ann');
  assert.equal(s.runnerUp, 'bob');
  assert.equal(s.guillotine, true);
});

test('managers are followed by user id: the latest name shows, an old one still finds them, an orphan is its own', () => {
  assert.equal(data.people.ann.name, 'Ann New');
  assert.equal(findManager(data, 'ann old'), 'ann');
  assert.equal(findManager(data, 'Ann New'), 'ann');
  assert.equal(findManager(data, 'nobody'), null);
  assert.equal(findManager(data, 'an'), null, 'ambiguous: ann and dan');
  assert.equal(data.people['roster:3'].name, 'Team 3');
  assert.deepEqual(managerList(data).map(m => m.userId), ['ann', 'bob', 'dan', 'cat']);
});

test('the grid: each row sums to that manager\'s record, and every cell mirrors its opposite', () => {
  const v = matrixView(data, 'ann');
  for (let i = 0; i < v.managers.length; i++) {
    const sum = v.cells[i].reduce<Record3>((t, c) => (c ? { w: t.w + c.w, l: t.l + c.l, t: t.t + c.t } : t), { w: 0, l: 0, t: 0 });
    assert.deepEqual(sum, v.managers[i].record, v.managers[i].name);
    for (let j = 0; j < v.managers.length; j++) {
      const a = v.cells[i][j], b = v.cells[j][i];
      assert.deepEqual(a && { w: a.w, l: a.l, t: a.t }, b && { w: b.l, l: b.w, t: b.t });
    }
  }
  for (let i = 1; i < v.managers.length; i++) assert.ok(v.managers[i - 1].pct >= v.managers[i].pct, 'sorted by win %');
  assert.equal(v.who?.userId, 'ann');
  assert.equal(matrixView(data, 'stranger').who, null);
  assert.equal(v.meta.excluded, 1, 'the 3rd-place game');
  assert.deepEqual(v.meta.medianSeasons, ['2025']);
});

test('a rivalry: headline is regular + playoffs, the rest counted apart; runs, moments and per-meeting points', () => {
  const v = rivalryView(data, 'ann', 'bob');
  assert.deepEqual(v.regular, { w: 2, l: 0, t: 0 });
  assert.deepEqual(v.playoffs, { w: 0, l: 1, t: 0 });
  assert.deepEqual(v.all, { w: 2, l: 1, t: 0 });
  assert.equal(v.streak, 'W1', 'won, lost the final, won');
  assert.equal(v.longestWin, 1);
  assert.equal(v.longestLoss, 1);
  assert.equal(v.biggestWin!.us - v.biggestWin!.them, 20);
  assert.equal(v.worstLoss!.label, 'final');
  assert.equal(v.closest!.label, 'final');
  assert.equal(v.perGameFor, round1((120 + 130 + 100) / 3));
  assert.deepEqual(v.bySeason.map(s => s.season), ['2024', '2025']);
  const withBowl = buildHistory([{ ...s2024, losersBracket: [{ r: 1, m: 5, t1: 3, t2: 4, w: 3, l: 4 }] }]);
  const side = rivalryView(withBowl, 'cat', 'dan');
  assert.equal(games3(side.side), 2, 'the 3rd-place game and the toilet bowl');
  assert.equal(side.meta.excluded, 2);
});

test('one rounding for card and text: 1575.6 over 8 is 197.0, not 196.9', () => {
  assert.equal(round1(1575.6 / 8), 197);
  assert.equal(round1(196.94), 196.9);
  assert.equal(round1(-0.05), -0);
});

test('champions newest first, titles, and records from single-week games only', () => {
  const twoWeekFinal = season({
    year: '2023', owners: OWNERS, settings: { playoff_week_start: 2, playoff_round_type: 2 },
    weeks: { 1: [[1, 1, 50], [2, 1, 40]], 2: [[1, 1, 300], [2, 1, 10]], 3: [[1, 1, 300], [2, 1, 10]] },
    winners: [{ r: 1, m: 1, t1: 1, t2: 2, w: 1, l: 2, p: 1 }],
  });
  const d = buildHistory([s2024, twoWeekFinal, s2025]);
  const v = leagueView(d, 'ann');
  assert.deepEqual(v.champions.map(c => c.season), ['2025', '2024', '2023']);
  assert.equal(v.champions[0].champion, null);
  assert.equal(v.champions[1].champion?.userId, 'bob');
  assert.deepEqual(v.titles.map(t => [t.person.userId, t.titles, t.finals]), [['ann', 1, 2], ['bob', 1, 2]]);
  assert.equal(v.records.highScore!.points, 150, 'the 600-point two-week final is no week\'s score');
  assert.notEqual(v.records.blowout!.season, '2023');
  assert.equal(v.records.lowScore!.points, 40);
  assert.equal(v.records.closest!.won - v.records.closest!.lost, 1);
});

test('a career: all-time is the grid row, Sleeper\'s record keeps the median, owns needs three meetings', () => {
  const v = careerView(data, 'ann');
  const grid = matrixView(data, 'ann');
  assert.deepEqual(v.all, grid.managers.find(m => m.userId === 'ann')!.record);
  assert.deepEqual(v.sleeperRecord, { w: 4, l: 2, t: 1 });
  assert.equal(v.finals, 1);
  assert.equal(v.playoffsMade, 2);
  assert.equal(v.playoffSeasons, 2);
  assert.equal(v.owns?.person.userId, 'bob');
  assert.deepEqual(v.seasons.map(s => s.season), ['2025', '2024']);
});

test('the request: a league id, a known view, a bounded opponent', () => {
  const p = (q: string) => parseHistoryRequest(new URLSearchParams(q));
  assert.deepEqual(p('leagueId=1356169593978097664'), { ok: true, leagueId: '1356169593978097664', view: 'matrix', who: { username: null, discordUserId: null }, opponent: null });
  assert.equal(p('leagueId=abc').ok, false);
  assert.equal(p('leagueId=1356169593978097664&view=bets').ok, false);
  assert.equal(p('view=leagues&username=x').ok, true);
  const long = p(`leagueId=1356169593978097664&view=rivalry&opponent=${'x'.repeat(200)}`);
  assert.ok(long.ok && long.opponent!.length === 60);
});

/** Width and height from a PNG's IHDR chunk, after asserting it is a PNG at all. */
async function png(res: Response): Promise<{ w: number; h: number }> {
  assert.equal(res.headers.get('content-type'), 'image/png');
  const buf = Buffer.from(await res.arrayBuffer());
  assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

/** A league of `n` managers over `seasons` seasons: a round robin, one bye a week when n is odd. */
function bigLeague(n: number, seasons: number) {
  const out: SeasonInput[] = [];
  for (let s = 0; s < seasons; s++) {
    const owners: Record<number, string> = {};
    for (let i = 1; i <= n; i++) owners[i] = `manager-with-a-long-name-${i}`;
    const slots = n % 2 ? [...Array(n).keys()].map(i => i + 1).concat(0) : [...Array(n).keys()].map(i => i + 1);
    const weeks: Record<number, Week> = {};
    for (let w = 1; w <= Math.min(18, slots.length - 1); w++) {
      const rows: Week = [];
      for (let k = 0; k < slots.length / 2; k++) {
        const [x, y] = [slots[k], slots[slots.length - 1 - k]];
        if (x) rows.push([x, y ? k + 1 : 100 + k, 100 + ((x * 7 + w * 3 + s) % 40)]);
        if (y) rows.push([y, x ? k + 1 : 100 + k, 100 + ((y * 5 + w * 11 + s) % 40)]);
      }
      weeks[w] = rows;
      slots.splice(1, 0, slots.pop()!); // rotate everyone but the first
    }
    out.push(season({ year: String(2006 + s), owners, weeks, settings: { playoff_week_start: 0 } }));
  }
  return buildHistory(out);
}

test('the grid card: a PNG as tall as its rows, for four managers and for fifteen', async () => {
  for (const d of [data, bigLeague(15, 3)]) {
    const v = matrixView(d, d.seasons[0].rows[0].owner);
    const { w, h } = await png(renderMatrixImage(v));
    assert.equal(w, matrixLayout(v.managers.length).width);
    assert.equal(h, matrixImageHeight(v.managers.length));
  }
  // Drawn near Discord's 550×350 box: wide enough for a big league, never narrower than the other cards.
  for (const n of [4, 8, 11, 15, 20]) {
    const l = matrixLayout(n);
    assert.ok(l.width >= CARD_W && l.width <= Math.max(1240, 2 * 24 + l.left + n * 54), `width for ${n}`);
    assert.ok(l.cellW >= 54, `"10-10" fits for ${n}`);
    assert.ok(l.headAvatar >= 28 && l.headAvatar <= l.cellW - 14, `header avatars do not touch for ${n}`);
    assert.ok(l.width === CARD_W || l.width / matrixImageHeight(n) <= 1.6, `drawn wider only as far as the box for ${n}`);
  }
  assert.ok(matrixLayout(11).width > CARD_W, 'a big league is drawn wider');
  assert.equal(matrixLayout(4).width >= CARD_W, true);
  assert.equal(faintBelow([[null, { w: 1, l: 1, t: 0 }]]), 2, 'a young league fades only below its most-played pair');
  assert.equal(faintBelow([[{ w: 5, l: 4, t: 0 }]]), 4);
  assert.match(cellFill({ w: 3, l: 1, t: 0 }, false), /^rgba\(59,227,126,/);
  assert.match(cellFill({ w: 1, l: 3, t: 0 }, false), /^rgba\(255,92,114,/);
});

test('rivalry, champions and career cards render at their computed heights', async () => {
  const r = rivalryView(data, 'ann', 'bob');
  assert.equal((await png(renderRivalryImage(r))).h, rivalryImageHeight(r));
  const l = leagueView(data, 'ann');
  assert.equal((await png(renderLeagueImage(l))).h, leagueImageHeight(l));
  const c = careerView(data, 'ann');
  assert.equal((await png(renderCareerImage(c))).h, careerImageHeight(c));
  assert.equal(footnote(r.meta), 'regular season + playoffs · median games not counted');
});

test('bot: a short line beside each card, and a text version that fits one embed even for a deep league', () => {
  const v = matrixView(data, 'ann');
  assert.match(historySummary(v), /^\*\*Ann New\*\* \d+-\d+/);
  // Sent as a plain attachment, so the title and summary are the message text above it.
  const caption = historyCaption(v, 'a note').split('\n');
  assert.equal(caption[0], 'a note');
  assert.equal(caption[1], `**[${historyTitle(v)}](<https://sleeper.com/leagues/L2025/matchup>)**`);
  assert.equal(caption[2], historySummary(v));
  assert.equal(historyCaption(v).split('\n').length, 2, 'no note, no blank line');
  assert.ok(!historyCaption({ ...v, meta: { ...v.meta, leagueName: 'A [b] league' } }).includes('[b]'), 'brackets would break the link');
  assert.match(historySummary(rivalryView(data, 'ann', 'bob')), /^\*\*2-1\*\* all-time \(regular 2-0, playoffs 0-1\) · streak W1/);

  const deep = bigLeague(25, 20);
  for (const view of [matrixView(deep, null), matrixView(deep, 'manager-with-a-long-name-1'), leagueView(deep, null), careerView(deep, 'manager-with-a-long-name-1')]) {
    const text = renderHistoryText(view);
    assert.ok(text.description!.length <= 4096, `${view.view}: ${text.description!.length}`);
  }
  const withBowl = buildHistory([{ ...s2024, losersBracket: [{ r: 1, m: 5, t1: 3, t2: 4, w: 3, l: 4 }] }]);
  assert.match(footerText(matrixView(withBowl, null).meta), /2 consolation\/placement games left out/);
});

test('bot: autocomplete choices stay inside Discord\'s 25 and 100-character limits', () => {
  const leagues = Array.from({ length: 40 }, (_, i) => ({ leagueId: String(1e15 + i), name: `League ${'x'.repeat(120)} ${i}`, seasons: 6, first: '2021' }));
  const lc = leagueChoices(leagues, '');
  assert.equal(lc.length, 25);
  assert.ok(lc.every(c => c.name.length <= 100));
  assert.equal(leagueChoices([{ leagueId: '1', name: 'Forever League', seasons: 6, first: '2021' }], 'for')[0].name, 'Forever League · 6 seasons since 2021');
  const mc = managerChoices([{ userId: 'a', name: 'Rival Manager', seasons: 6 }, { userId: 'b', name: 'someone', seasons: 6 }], 'rival');
  assert.deepEqual(mc, [{ name: 'Rival Manager · 6 seasons', value: 'a' }]);
});

test('win share counts a tie as half', () => {
  assert.equal(pct({ w: 1, l: 1, t: 2 }), 0.5);
  assert.equal(pct({ w: 0, l: 0, t: 0 }), 0);
});
