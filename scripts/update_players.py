"""
Script to fetch the full player database AND last season's stats from Sleeper
API and save it to a JSON file. This is designed to be run by GitHub Actions
daily.

Season was previously hardcoded to 2025, which meant generate_rankings.py
(which reads the `season` field from this file to know which year's
projections to fetch) kept pulling 2025 projections indefinitely, even once
the 2026 season's real projections were published on Sleeper's API.
"""

import requests
import json
import os
from datetime import datetime

# Configuration
DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'data')
OUTPUT_FILE = os.path.join(DATA_DIR, 'sleeper_players.json')
SLEEPER_PLAYERS_URL = "https://api.sleeper.app/v1/players/nfl"


def compute_seasons():
    """Returns (stats_season, upcoming_season). An NFL season N is played
    Sep(N)-Feb(N+1); treat it as complete once we're past that Feb (month>=3
    of year N+1). `upcoming_season` is the one rankings/projections target."""
    now = datetime.now()
    stats_season = now.year - 1 if now.month >= 3 else now.year - 2
    upcoming_season = now.year
    return stats_season, upcoming_season


STATS_SEASON, UPCOMING_SEASON = compute_seasons()
SLEEPER_STATS_URL = f"https://api.sleeper.app/v1/stats/nfl/regular/{STATS_SEASON}"

def fetch_json(url, description):
    print(f"Fetching {description} from {url}...")
    try:
        response = requests.get(url, timeout=60)
        response.raise_for_status()
        data = response.json()
        print(f"Successfully fetched {len(data)} records for {description}.")
        return data
    except Exception as e:
        print(f"Error fetching {description}: {e}")
        return None

def process_data(players, stats):
    print("Merging stats into player database...")
    
    # Process stats into a lookup dict for faster access
    # Stats structure from Sleeper is usually a list or dict keyed by player_id
    # If it's a list, we convert to dict. If dict, use as is.
    stats_map = {}
    if isinstance(stats, list): # Should not happen for this endpoint usually, but safety first
        for s in stats:
            stats_map[s.get('player_id')] = s
    else:
        stats_map = stats

    count_enriched = 0
    for pid, p_data in players.items():
        # Get stats for this player
        p_stats = stats_map.get(pid)
        
        if p_stats:
            # We only keep key fantasy stats to keep file size reasonable
            # Sleeper stats keys: "pts_half_ppr", "pass_yd", etc.
            p_data['stats'] = {
                'pts_std': p_stats.get('pts_std', 0),
                'pts_half_ppr': p_stats.get('pts_half_ppr', 0),
                'pts_ppr': p_stats.get('pts_ppr', 0),
                'gp': p_stats.get('gp', 0),
                'pass_yd': p_stats.get('pass_yd', 0),
                'pass_td': p_stats.get('pass_td', 0),
                'rush_yd': p_stats.get('rush_yd', 0),
                'rush_td': p_stats.get('rush_td', 0),
                'rec_yd': p_stats.get('rec_yd', 0),
                'rec_td': p_stats.get('rec_td', 0)
            }
            count_enriched += 1
        else:
            p_data['stats'] = None

    print(f"Enriched {count_enriched} players with stats.")

    return {
        "updated_at": datetime.now().isoformat(),
        # The season generate_rankings.py fetches projections for -- the
        # upcoming/current season, not the one `stats` above reflects.
        "season": str(UPCOMING_SEASON),
        "stats_season": str(STATS_SEASON),
        "players": players
    }


# Sleeper's football positions for a defender, as the fantasy group an IDP slot asks for.
# Mirrors FANTASY_POSITION_ALIASES in src/services/stats/lineupSlots.ts.
IDP_ALIASES = {'DE': 'DL', 'DT': 'DL', 'NT': 'DL', 'OLB': 'LB', 'ILB': 'LB', 'MLB': 'LB',
               'CB': 'DB', 'S': 'DB', 'SS': 'DB', 'FS': 'DB'}
OFFENCE_POSITIONS = {'QB', 'RB', 'WR', 'TE', 'K', 'DEF'}
IDP_POSITIONS = {'DL', 'LB', 'DB'}


def _display_name(p):
    # Team defences carry no full_name, hence the first/last fallback.
    return p.get('full_name') or ' '.join(
        x for x in (p.get('first_name'), p.get('last_name')) if x
    ) or None


def slim_index(players):
    """Position, team and name for every player who can occupy a starting slot.

    The full file is ~22MB, which is fine in a client bundle that already ships it but not
    something to parse in the Next server process on a 1.9GB box, so pricing reads this.

    Offence (QB/RB/WR/TE/K/DEF) is kept whole, team or not: free-agent discovery needs the
    whole K/DEF universe rather than a snapshot. Defenders are kept only with an NFL team -- a
    teamless one cannot score, and there are thousands of them. Without defenders at all an IDP
    league priced every DL/LB/DB slot as empty.

    'p' is the FANTASY position (DB for a cornerback), which is what a slot accepts. 'fp' is
    present only for a player eligible at more than one (an edge rusher listed DL/LB).
    'n' (display name) is here because the live play feed has to say WHO scored, and a play
    carries only Sleeper's player_id.
    """
    index = {}
    for pid, p in players.items():
        raw = p.get('position')
        fantasy = [IDP_ALIASES.get(x, x) for x in (p.get('fantasy_positions') or [])]
        primary = IDP_ALIASES.get(raw, raw)
        if primary in OFFENCE_POSITIONS:
            pass
        elif (primary in IDP_POSITIONS or IDP_POSITIONS & set(fantasy)) and p.get('team'):
            pass
        else:
            continue
        eligible = list(dict.fromkeys(x for x in fantasy if x in OFFENCE_POSITIONS | IDP_POSITIONS))
        # A long snapper Sleeper also lists at LB plays LB in fantasy, not LS.
        if primary not in OFFENCE_POSITIONS | IDP_POSITIONS:
            primary = eligible[0]
        row = {'p': primary, 't': p.get('team'), 'n': _display_name(p)}
        if len(eligible) > 1:
            row['fp'] = eligible
        index[pid] = row
    return index


def write_slim_index(final_data):
    # Read back out of final_data rather than from a separate variable, so the index provably
    # describes the same players that were just written. (An earlier version said
    # `players.items()`, which is only a parameter name inside process_data -- it raised
    # NameError on every run and broke the daily job for three days.)
    index = slim_index(final_data['players'])
    index_file = os.path.join(DATA_DIR, 'player_index.json')
    print(f"Saving slim index ({len(index)} players) to {index_file}...")
    with open(index_file, 'w') as f:
        json.dump(index, f, sort_keys=True, separators=(',', ':'))


if __name__ == "__main__":
    import sys
    if not os.path.exists(DATA_DIR):
        os.makedirs(DATA_DIR)

    # Rebuild only the slim index from the database already on disk, without refetching.
    if '--index-only' in sys.argv:
        with open(OUTPUT_FILE) as f:
            write_slim_index(json.load(f))
        sys.exit(0)

    raw_players = fetch_json(SLEEPER_PLAYERS_URL, "Players")
    raw_stats = fetch_json(SLEEPER_STATS_URL, f"{STATS_SEASON} Stats")
    
    if raw_players and raw_stats:
        final_data = process_data(raw_players, raw_stats)
        
        print(f"Saving to {OUTPUT_FILE}...")
        # sort_keys is load-bearing, not cosmetic: Sleeper's /players/nfl doesn't
        # serialize object keys in a stable order, so without it every player's
        # ~70 fields reshuffle between runs and the daily auto-commit rewrites
        # ~68% of this 825k-line file even when no player data actually changed.
        with open(OUTPUT_FILE, 'w') as f:
            json.dump(final_data, f, indent=2, sort_keys=True)
        
        write_slim_index(final_data)

        print("Done!")
    else:
        print("Failed to update database (missing players or stats).")
        exit(1)
