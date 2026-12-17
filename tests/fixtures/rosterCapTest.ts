import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The "Roster Cap Test" league, snapshotted from Sleeper's public read API during week 15 of 2026.
 *
 * It has every hard feature at once, which is why it exists: a guillotine (lowest score each week
 * is eliminated, so no roster has an opponent), best ball (Sleeper sets every lineup), twenty of
 * every slot type including WRRB_FLEX, SUPER_FLEX and the IDP slots, 300-player rosters, and IDP
 * scoring on top of the usual keys. Two of its four rosters are already eliminated.
 *
 * User ids and names are synthetic: Manager A (`900000000000000001`, roster 1) and Manager B are the
 * two still alive. Projections and stats are cut to the keys the league scores.
 */
export type RosterCapFixture = {
  myUserId: string;
  league: {
    league_id: string;
    name: string;
    season: string;
    settings: Record<string, number | null>;
    scoring_settings: Record<string, number>;
    roster_positions: string[];
  };
  users: { user_id: string; display_name: string; username: string }[];
  rosters: {
    roster_id: number;
    owner_id: string | null;
    players: string[] | null;
    starters: string[] | null;
    reserve: string[] | null;
    settings: Record<string, number>;
  }[];
  matchups: Record<string, {
    roster_id: number;
    matchup_id: number | null;
    points: number;
    starters: string[];
    starters_points: number[];
    players: string[] | null;
    players_points: Record<string, number> | null;
  }[]>;
  transactions: Record<string, Record<string, unknown>[]>;
  /** p = football position, fp = Sleeper's fantasy positions, t = NFL team. */
  players: Record<string, { p: string | null; fp: string[] | null; t: string | null }>;
  projections: Record<string, Record<string, Record<string, number>>>;
  stats: Record<string, Record<string, Record<string, number>>>;
};

let cached: RosterCapFixture | null = null;

export function rosterCapFixture(): RosterCapFixture {
  cached ??= JSON.parse(
    readFileSync(path.join(process.cwd(), 'tests/fixtures/roster_cap_test_2026w15.json'), 'utf8'),
  ) as RosterCapFixture;
  return cached;
}
