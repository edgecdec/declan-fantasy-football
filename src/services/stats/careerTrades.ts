import type { SleeperMatchup, SleeperDraftPick } from '@/services/sleeper/sleeperService';
import type {
  CareerAsset,
  CareerExit,
  CareerSeasonLine,
  CareerSide,
  CareerTrade,
  CareerVerdict,
} from '@/types/trade';

/**
 * Trade evaluation over the assets' whole remaining career in a league chain.
 *
 * The single-season evaluator (tradeEfficiency.ts) stops at the end of the trade's season.
 * In a dynasty league that misjudges most trades: a rookie bought in October is the point of
 * the deal three seasons later, and a future pick does not even have a player attached until
 * the next league_id's draft. This follows every asset from the trade to the newest scored
 * week of the chain.
 *
 * Two numbers per asset, both in points above the league's positional average for the week
 * (the unit the single-season view already uses):
 *   value      — while the RECEIVING MANAGER started him, from the trade until that manager
 *                traded him on or dropped him. This decides who won.
 *   production — whoever started him, from the trade on. Shows "won it, then sold him".
 *
 * Managers are followed by owner key (owner_id), never roster_id or display name: a roster
 * can change hands between seasons, and names change all the time.
 *
 * Who held a player in a given week is read from that week's matchup rows, which are full
 * roster snapshots (IR and taxi included — verified on a live dynasty league). That catches
 * a trade, a drop and a commissioner move alike without parsing every transaction type.
 *
 * Pure: everything it needs is passed in, so the tests drive it with synthetic seasons.
 */

export type CareerDraftInput = {
  picks: SleeperDraftPick[];
  slotToRosterId: Record<string, number> | null;
  rounds: number;
  startTime?: number | null;
  lastPicked?: number | null;
};

export type CareerSeasonInput = {
  leagueId: string;
  season: string;
  /** Weeks 1..lastWeek are scored and read; anything later is ignored. */
  lastWeek: number;
  matchups: Map<number, SleeperMatchup[]>;
  /** roster_id -> owner key for THIS season. */
  rosterToOwner: Record<number, string>;
  /** The season's completed drafts, its own (rookie) draft first; empty before it has run. */
  drafts: CareerDraftInput[];
};

export type CareerTradeSideInput = {
  rosterId: number;
  ownerId: string;
  username: string;
  players: string[];
  draftPicks: { season: string; round: number; rosterId: number }[];
  faab: number[];
};

export type CareerTradeInput = {
  transactionId: string;
  leagueId: string;
  season: string;
  /** Sleeper's leg. Offseason trades are leg 1 of the new season. */
  week: number;
  timestamp: number;
  sides: CareerTradeSideInput[];
};

export type CareerInput = {
  /** Oldest first. */
  seasons: CareerSeasonInput[];
  trades: CareerTradeInput[];
  /** owner key -> players on that manager's roster right now (the newest league's rosters). */
  currentHoldings: Record<string, string[]>;
  /** Fantasy position for scoring, or null for one we do not score (IDP etc.). */
  positionOf: (playerId: string) => string | null;
  nameOf: (playerId: string) => string;
};

/** Margins under a point are noise, same threshold as the single-season verdict. */
export const TRADE_WIN_THRESHOLD = 1;

type Row = { ownerId: string; started: boolean; points: number };

type Slot = {
  season: string;
  seasonIdx: number;
  week: number;
  rows: Map<string, Row>;
  matchups: SleeperMatchup[];
  /** A week with no rows at all is a failed fetch, not a week where nobody was rostered. */
  empty: boolean;
  avg: Map<string, number>;
};

function buildSlots(seasons: CareerSeasonInput[]): Slot[] {
  const slots: Slot[] = [];
  seasons.forEach((s, seasonIdx) => {
    for (let week = 1; week <= s.lastWeek; week++) {
      const matchups = s.matchups.get(week) ?? [];
      const rows = new Map<string, Row>();
      for (const m of matchups) {
        const ownerId = s.rosterToOwner[m.roster_id] ?? `roster:${m.roster_id}`;
        for (const p of m.players ?? []) rows.set(p, { ownerId, started: false, points: 0 });
        const pts = m.starters_points ?? [];
        (m.starters ?? []).forEach((p, i) => {
          if (p && p !== '0') rows.set(p, { ownerId, started: true, points: pts[i] ?? 0 });
        });
      }
      slots.push({ season: s.season, seasonIdx, week, rows, matchups, empty: matchups.length === 0, avg: new Map() });
    }
  });
  return slots;
}

/** Mean starter score at `position` that week, across every roster: the replacement bar. */
function positionalAvg(slot: Slot, position: string, positionOf: CareerInput['positionOf']): number {
  const hit = slot.avg.get(position);
  if (hit !== undefined) return hit;
  let total = 0;
  let count = 0;
  for (const m of slot.matchups) {
    const pts = m.starters_points;
    if (!m.starters?.length || !pts) continue;
    m.starters.forEach((p, i) => {
      if (positionOf(p) === position) {
        total += pts[i] || 0;
        count++;
      }
    });
  }
  const avg = count > 0 ? total / count : 0;
  slot.avg.set(position, avg);
  return avg;
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** FantasyCalc's generic pick name, e.g. "2027 1st". */
export function pickValueKey(season: string, round: number): string {
  return `${season} ${ordinal(round)}`;
}

/**
 * Which of a season's drafts a traded pick belongs to. Normally the season's own (rookie)
 * draft. A pick traded WHILE another draft was running (a startup draft: Forever League's
 * 2021 trades of rounds 9-29 happened between its first and last pick) belongs to that one,
 * and so does a round only that draft has.
 */
function draftFor(drafts: CareerDraftInput[], round: number, tradedAt: number): CareerDraftInput | null {
  const withRound = drafts.filter((d) => d.rounds >= round);
  const running = withRound.find((d) => d.startTime != null && d.lastPicked != null
    && d.startTime <= tradedAt && tradedAt <= d.lastPicked);
  return running ?? withRound[0] ?? drafts[0] ?? null;
}

function pickKey(season: string, round: number, rosterId: number): string {
  return `${season}_${round}_${rosterId}`;
}

function emptyLines(seasons: string[]): CareerSeasonLine[] {
  return seasons.map((season) => ({ season, value: 0, production: 0, weeksForReceiver: 0, weeksStarted: 0 }));
}

function addLines(into: CareerSeasonLine[], from: CareerSeasonLine[]): void {
  from.forEach((l, i) => {
    into[i].value += l.value;
    into[i].production += l.production;
    into[i].weeksForReceiver += l.weeksForReceiver;
    into[i].weeksStarted += l.weeksStarted;
  });
}

function verdictOn(sides: CareerSide[], metric: 'value' | 'production'): CareerVerdict {
  if (sides.length < 2) return { winner: null, margin: 0 };
  const order = sides.map((s, i) => i).sort((a, b) => sides[b][metric] - sides[a][metric]);
  const margin = sides[order[0]][metric] - sides[order[1]][metric];
  return margin >= TRADE_WIN_THRESHOLD ? { winner: order[0], margin } : { winner: null, margin };
}

type FollowResult = {
  lines: CareerSeasonLine[];
  value: number;
  production: number;
  weeksForReceiver: number;
  weeksStarted: number;
  /** Slot index of the first week he was no longer the receiver's, if that happened. */
  exitIdx: number | null;
};

export function evaluateCareerTrades(input: CareerInput): CareerTrade[] {
  const { seasons, positionOf, nameOf } = input;
  const slots = buildSlots(seasons);
  const seasonNames = seasons.map((s) => s.season);
  const seasonIdxOf = new Map(seasonNames.map((s, i) => [s, i] as const));
  const seasonByName = new Map(seasons.map((s) => [s.season, s] as const));

  /** First slot at or after (season, week); slots.length when there is none yet. */
  function slotAtOrAfter(season: string, week: number): number {
    const sIdx = seasonIdxOf.get(season) ?? -1;
    const i = slots.findIndex((sl) => sl.seasonIdx > sIdx || (sl.seasonIdx === sIdx && sl.week >= week));
    return i === -1 ? slots.length : i;
  }

  const trades = [...input.trades].sort((a, b) => a.timestamp - b.timestamp);
  const tradeSlot = new Map(trades.map((t) => [t.transactionId, slotAtOrAfter(t.season, t.week)] as const));

  /**
   * The trade in which `owner` sent `playerId` away, after `afterTs` (and, when given, no later
   * than the week he was gone): the link to the follow-on trade.
   */
  function followOnPlayerTrade(playerId: string, owner: string, afterTs: number, byIdx: number | null) {
    return trades.find((t) =>
      t.timestamp > afterTs
      && (byIdx === null || (tradeSlot.get(t.transactionId) ?? Infinity) <= byIdx)
      && t.sides.some((s) => s.ownerId === owner)
      && t.sides.some((s) => s.ownerId !== owner && s.players.includes(playerId)));
  }

  function followOnPickTrade(key: string, owner: string, afterTs: number) {
    return trades.find((t) =>
      t.timestamp > afterTs
      && t.sides.some((s) => s.ownerId === owner)
      && t.sides.some((s) => s.ownerId !== owner && s.draftPicks.some((d) => pickKey(d.season, d.round, d.rosterId) === key)));
  }

  /** Whether `owner` (an owner_id, or `roster:<id>` for an orphan) has a roster in that season. */
  function inLeague(season: CareerSeasonInput, owner: string): boolean {
    return Object.values(season.rosterToOwner).includes(owner);
  }

  /**
   * The follow-on trade when there was one. Otherwise he left the roster at the first week he
   * was gone: because the manager left the league (someone else took the roster over, player
   * and all) when they hold no roster that season, else a drop.
   */
  function exitFrom(slotIdx: number | null, trade: CareerTradeInput | undefined, fallbackSeason: string, owner?: string): CareerExit {
    if (trade) {
      return { kind: 'traded', season: trade.season, week: trade.week, transactionId: trade.transactionId };
    }
    const at = slotIdx !== null ? slots[slotIdx] : null;
    const season = at ? seasons[at.seasonIdx] : seasonByName.get(fallbackSeason);
    const kind = owner && season && !inLeague(season, owner) ? 'left' : 'dropped';
    return at ? { kind, season: at.season, week: at.week } : { kind, season: fallbackSeason };
  }

  /**
   * Walks one player forward from slot `start`. `owner` is null when the receiver never had
   * him (a pick he flipped before the draft): production only.
   *
   * `graceIdx` is the trade's own week. Sleeper files a trade under the week it was made in,
   * so the player's row that week may still be the SENDER's (traded after his game) or
   * already the receiver's (traded before it — the common case; the receiver started him in
   * all four in-season trades checked). So that week counts only when the receiver had him,
   * and his absence that week does not end the holding.
   */
  function follow(playerId: string, position: string | null, owner: string | null, start: number,
    graceIdx: number | null, senders: Set<string>, lineSeasons: string[]): FollowResult {
    const lines = emptyLines(lineSeasons);
    const lineIdx = new Map(lineSeasons.map((s, i) => [s, i] as const));
    const r: FollowResult = { lines, value: 0, production: 0, weeksForReceiver: 0, weeksStarted: 0, exitIdx: null };
    let held = owner !== null;
    for (let t = start; t < slots.length; t++) {
      const slot = slots[t];
      if (slot.empty) continue;
      const row = slot.rows.get(playerId);
      const grace = t === graceIdx;
      const line = lines[lineIdx.get(slot.season) ?? -1];
      const eff = row?.started && position ? row.points - positionalAvg(slot, position, positionOf) : 0;
      if (row?.started && position && !(grace && senders.has(row.ownerId)) && line) {
        r.production += eff;
        line.production += eff;
        r.weeksStarted++;
        line.weeksStarted++;
      }
      if (!held) continue;
      if (row && row.ownerId === owner) {
        if (row.started && position && line) {
          r.value += eff;
          line.value += eff;
          r.weeksForReceiver++;
          line.weeksForReceiver++;
        }
      } else if (!grace) {
        held = false;
        r.exitIdx = t;
      }
    }
    return r;
  }

  const newestSeason = seasonNames[seasonNames.length - 1] ?? '';

  return trades.map((trade): CareerTrade => {
    const t0 = tradeSlot.get(trade.transactionId) ?? slots.length;
    const exact = slots[t0] && slots[t0].season === trade.season && slots[t0].week === trade.week;
    const graceIdx = exact ? t0 : null;
    const tIdx = seasonIdxOf.get(trade.season) ?? 0;
    const lineSeasons = seasonNames.slice(tIdx);

    const sides: CareerSide[] = trade.sides.map((side) => {
      const owner = side.ownerId;
      const senders = new Set(trade.sides.filter((s) => s.ownerId !== owner).map((s) => s.ownerId));
      const held = new Set(input.currentHoldings[owner] ?? []);
      const assets: CareerAsset[] = [];

      for (const playerId of side.players) {
        const position = positionOf(playerId);
        const f = follow(playerId, position, owner, t0, graceIdx, senders, lineSeasons);
        const stillHeld = f.exitIdx === null && held.has(playerId);
        let exit: CareerExit | undefined;
        if (f.exitIdx !== null) {
          exit = exitFrom(f.exitIdx, followOnPlayerTrade(playerId, owner, trade.timestamp, f.exitIdx), newestSeason, owner);
        } else if (!stillHeld) {
          // Gone since the last scored week (an offseason trade or cut).
          exit = exitFrom(null, followOnPlayerTrade(playerId, owner, trade.timestamp, null), newestSeason, owner);
        }
        assets.push({
          kind: 'player', key: `p:${playerId}`, playerId, name: nameOf(playerId), position,
          bySeason: f.lines, value: f.value, production: f.production,
          weeksForReceiver: f.weeksForReceiver, weeksStarted: f.weeksStarted,
          stillHeld, ...(exit ? { exit } : {}),
        });
      }

      for (const dp of side.draftPicks) {
        const key = pickKey(dp.season, dp.round, dp.rosterId);
        const flip = followOnPickTrade(key, owner, trade.timestamp);
        const draftSeason = seasonByName.get(dp.season);
        const draft = draftSeason ? draftFor(draftSeason.drafts, dp.round, trade.timestamp) : null;
        const base = { season: dp.season, round: dp.round, originalRosterId: dp.rosterId };
        const pickLabel = `${dp.season} Round ${dp.round}`;

        if (!draftSeason || !draft) {
          assets.push({
            kind: 'pick', key: `d:${key}`, name: pickLabel, position: null,
            pick: { ...base, status: 'pending' },
            bySeason: emptyLines(lineSeasons), value: 0, production: 0, weeksForReceiver: 0, weeksStarted: 0,
            stillHeld: !flip,
            ...(flip ? { exit: exitFrom(null, flip, newestSeason) } : {}),
          });
          continue;
        }

        // Sleeper's draft rows name the roster that MADE the pick; the pick's identity is the
        // ORIGINAL roster's slot, so match on draft_slot.
        const slot = draft.slotToRosterId
          ? Number(Object.entries(draft.slotToRosterId).find(([, rid]) => rid === dp.rosterId)?.[0])
          : NaN;
        const match = Number.isFinite(slot)
          ? draft.picks.find((p) => p.round === dp.round && p.draft_slot === slot)
          : draft.picks.find((p) => p.round === dp.round && p.roster_id === dp.rosterId);
        if (!match) {
          assets.push({
            kind: 'pick', key: `d:${key}`, name: pickLabel, position: null,
            pick: { ...base, status: 'unmatched' },
            bySeason: emptyLines(lineSeasons), value: 0, production: 0, weeksForReceiver: 0, weeksStarted: 0,
            stillHeld: false,
            ...(flip ? { exit: exitFrom(null, flip, newestSeason) } : {}),
          });
          continue;
        }

        const drafted = match.player_id;
        const usedByReceiver = draftSeason.rosterToOwner[match.roster_id] === owner;
        const position = positionOf(drafted);
        const start = slotAtOrAfter(dp.season, 1);
        const f = follow(drafted, position, usedByReceiver ? owner : null, start, null, senders, lineSeasons);
        const stillHeld = usedByReceiver && f.exitIdx === null && held.has(drafted);
        let exit: CareerExit | undefined;
        if (!usedByReceiver) {
          if (flip) exit = exitFrom(null, flip, newestSeason);
        } else if (f.exitIdx !== null) {
          exit = exitFrom(f.exitIdx, followOnPlayerTrade(drafted, owner, trade.timestamp, f.exitIdx), newestSeason, owner);
        } else if (!stillHeld) {
          exit = exitFrom(null, followOnPlayerTrade(drafted, owner, trade.timestamp, null), newestSeason, owner);
        }
        const name = match.metadata?.first_name
          ? `${match.metadata.first_name} ${match.metadata.last_name}`.trim()
          : nameOf(drafted);
        assets.push({
          kind: 'pick', key: `d:${key}`, playerId: drafted, name, position,
          pick: { ...base, status: 'resolved', pickNo: `${match.round}.${String(match.draft_slot).padStart(2, '0')}`, usedByReceiver },
          bySeason: f.lines, value: f.value, production: f.production,
          weeksForReceiver: f.weeksForReceiver, weeksStarted: f.weeksStarted,
          stillHeld, ...(exit ? { exit } : {}),
        });
      }

      side.faab.forEach((amount, i) => {
        assets.push({
          kind: 'faab', key: `f:${i}`, name: `$${amount} FAAB`, faab: amount,
          bySeason: emptyLines(lineSeasons), value: 0, production: 0, weeksForReceiver: 0, weeksStarted: 0,
          stillHeld: false,
        });
      });

      const bySeason = emptyLines(lineSeasons);
      for (const a of assets) addLines(bySeason, a.bySeason);
      return {
        rosterId: side.rosterId,
        ownerId: owner,
        username: side.username,
        assets,
        value: assets.reduce((s, a) => s + a.value, 0),
        production: assets.reduce((s, a) => s + a.production, 0),
        bySeason,
      };
    });

    const played = new Set<string>();
    for (let t = t0; t < slots.length; t++) if (!slots[t].empty) played.add(slots[t].season);

    return {
      transactionId: trade.transactionId,
      leagueId: trade.leagueId,
      season: trade.season,
      week: trade.week,
      timestamp: trade.timestamp,
      timing: tradeTiming(trade.season, trade.week, trade.timestamp),
      sides,
      seasons: lineSeasons,
      seasonsPlayed: played.size,
      verdict: verdictOn(sides, 'value'),
      productionVerdict: verdictOn(sides, 'production'),
    };
  });
}

/**
 * Sleeper files every trade made between seasons under leg 1 of the new league, so "Week 1"
 * would describe a May trade. Anything in leg 1 before September is the offseason.
 */
export function tradeTiming(season: string, week: number, timestamp: number): 'offseason' | 'season' {
  const year = Number(season);
  if (week <= 1 && Number.isFinite(year) && timestamp < Date.UTC(year, 8, 1)) return 'offseason';
  return 'season';
}

export type CareerManagerRow = {
  ownerId: string;
  username: string;
  trades: number;
  won: number;
  lost: number;
  /** Sum over his trades of his value minus the best other side's. */
  netValue: number;
  netProduction: number;
};

/** Each manager's trade record over the chain, judged on career value. */
export function careerManagerStats(trades: CareerTrade[], ownerNames: Record<string, string>): CareerManagerRow[] {
  const rows = new Map<string, CareerManagerRow>();
  for (const t of trades) {
    t.sides.forEach((side, i) => {
      const others = t.sides.filter((_, j) => j !== i);
      if (others.length === 0) return;
      const vs = Math.max(...others.map((o) => o.value));
      const vsProd = Math.max(...others.map((o) => o.production));
      const row = rows.get(side.ownerId) ?? {
        ownerId: side.ownerId, username: ownerNames[side.ownerId] ?? side.username,
        trades: 0, won: 0, lost: 0, netValue: 0, netProduction: 0,
      };
      const margin = side.value - vs;
      row.trades++;
      row.netValue += margin;
      row.netProduction += side.production - vsProd;
      if (margin >= TRADE_WIN_THRESHOLD) row.won++;
      else if (margin <= -TRADE_WIN_THRESHOLD) row.lost++;
      rows.set(side.ownerId, row);
    });
  }
  return [...rows.values()].sort((a, b) => b.netValue - a.netValue);
}

/** Today's dynasty values: FantasyCalc via data/dynasty, keyed by Sleeper player id / pick name. */
export type DynastyValues = {
  players: Record<string, number>;
  /** "2027 1st" -> value. */
  picks: Record<string, number>;
  source: string;
};

/**
 * Adds today's dynasty value to every asset the receiver STILL holds: a player on his roster,
 * a drafted player he kept, a pending pick he has not traded on. It is a trade value, not
 * points, so it goes in its own field and is never added to value or production.
 *
 * A player FantasyCalc does not list is worth 0 to it (it lists the top ~480); a pending pick
 * with no listed value for its year stays null — unvalued, not worthless.
 */
export function attachDynastyValues(trades: CareerTrade[], values: DynastyValues): CareerTrade[] {
  return trades.map((t) => ({
    ...t,
    sides: t.sides.map((side) => {
      let total = 0;
      const assets = side.assets.map((a) => {
        if (!a.stillHeld) return a;
        let dynastyValue: number | null = null;
        if (a.kind === 'pick' && a.pick?.status === 'pending') {
          dynastyValue = values.picks[pickValueKey(a.pick.season, a.pick.round)] ?? null;
        } else if (a.playerId) {
          dynastyValue = values.players[a.playerId] ?? 0;
        }
        if (dynastyValue !== null) total += dynastyValue;
        return { ...a, dynastyValue };
      });
      return { ...side, assets, dynastyValue: total };
    }),
  }));
}

/** Sleeper settings.type: 0 redraft, 1 keeper, 2 dynasty, 3 guillotine. */
const KEEPER_TYPE = 1;
const DYNASTY_TYPE = 2;

/**
 * Whether a league's players carry over between seasons, so a trade can be judged past its
 * own season. Redraft leagues keep the single-season view and nothing else.
 */
export function isCareerLeague(league: { settings?: { type?: number } } | null | undefined): boolean {
  const type = Number(league?.settings?.type ?? 0);
  return type === DYNASTY_TYPE || type === KEEPER_TYPE;
}
