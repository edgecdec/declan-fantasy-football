'use client';

import * as React from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Container,
  Box,
  Typography,
  LinearProgress,
  Grid,
  Button,
  ToggleButton,
  ToggleButtonGroup,
  Paper,
  Alert,
  Avatar,
  Tooltip,
  Modal,
  IconButton
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CloseIcon from '@mui/icons-material/Close';
import { useUser } from '@/context/UserContext';
import { SleeperService, SleeperLeague } from '@/services/sleeper/sleeperService';
import { analyzePositionalBenchmarks, LeagueBenchmarkResult, OFFENCE_POSITIONS, PositionStats } from '@/services/stats/positionalBenchmarks';
import DataTable, { type Column } from '@/components/common/DataTable';
import { ALL_ROWS } from '@/components/common/tableSort';
import PageHeader from '@/components/common/PageHeader';
import SkillProfileChart, { AggregatePositionStats } from '@/components/performance/SkillProfileChart';
import PlayerImpactList, { PlayerImpact } from '@/components/performance/PlayerImpactList';
import SmartTable, { SmartColumn } from '@/components/common/SmartTable';
import { getPositionColor } from '@/constants/colors';
import StartsTooltip from '@/components/performance/StartsTooltip';

/** Every season's positions in display order: the offence, then any IDP groups a season scored. */
function positionsOf(results: LeagueBenchmarkResult[]): string[] {
  return Array.from(new Set(results.flatMap(r => r.positions ?? OFFENCE_POSITIONS)));
}

type LeagueHeatmapData = {
  userId: string;
  displayName: string;
  avatar: string;
  stats: Record<string, { diffTotal: number, diffEff: number }>; // Pos -> Diffs
};

type SeasonPlayerImpact = PlayerImpact & { season: string };

export default function LeaguePositionalPage() {
  const params = useParams();
  const router = useRouter();
  const { user } = useUser();
  
  const leagueId = params.leagueId as string;
  
  const [league, setLeague] = React.useState<SleeperLeague | null>(null);
  const [mode, setMode] = React.useState<'current' | 'history'>('current');
  const [loading, setLoading] = React.useState(false);
  const [status, setStatus] = React.useState('');
  const [progress, setProgress] = React.useState(0);
  
  const [aggData, setAggData] = React.useState<AggregatePositionStats[]>([]);
  const [impacts, setImpacts] = React.useState<PlayerImpact[]>([]);
  const [heatmapData, setHeatmapData] = React.useState<LeagueHeatmapData[]>([]);
  const [positions, setPositions] = React.useState<string[]>(OFFENCE_POSITIONS);
  const [allHistoryImpacts, setAllHistoryImpacts] = React.useState<SeasonPlayerImpact[]>([]);
  const [metric, setMetric] = React.useState<'total' | 'efficiency'>('efficiency');
  const [showImpactModal, setShowImpactModal] = React.useState(false);

  React.useEffect(() => {
    if (leagueId) fetchLeagueInfo();
  }, [leagueId]);

  React.useEffect(() => {
    if (league && user) {
      runAnalysis();
    }
  }, [league, mode, user]);

  const fetchLeagueInfo = async () => {
    try {
      const res = await fetch(`https://api.sleeper.app/v1/league/${leagueId}`);
      if (res.ok) {
        const data = await res.json();
        setLeague(data);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const runAnalysis = async () => {
    if (!league || !user) return;
    setLoading(true);
    setProgress(0);
    setStatus('Initializing...');

    try {
      let leaguesToAnalyze: SleeperLeague[] = [];

      if (mode === 'current') {
        leaguesToAnalyze = [league];
      } else {
        setStatus('Tracing league history...');
        leaguesToAnalyze = await SleeperService.getLeagueHistory(league.league_id);
      }

      const results: LeagueBenchmarkResult[] = [];
      const historyImpacts: SeasonPlayerImpact[] = [];
      const total = leaguesToAnalyze.length;

      for (let i = 0; i < total; i++) {
        const l = leaguesToAnalyze[i];
        setStatus(`Analyzing ${l.season}...`);
        try {
          const res = await analyzePositionalBenchmarks(l, user.user_id, true);
          if (!res) continue; // Skip zero-point leagues
          results.push(res);
          res.playerImpacts.forEach(p => historyImpacts.push({ ...p, season: l.season }));
        } catch (e) {
          console.log(`Skipping ${l.season}`, e);
        }
        setProgress(((i + 1) / total) * 100);
      }

      setAllHistoryImpacts(historyImpacts);
      aggregateResults(results);

    } catch (e) {
      console.error(e);
      setStatus('Error occurred');
    } finally {
      setLoading(false);
    }
  };

  const aggregateResults = (results: LeagueBenchmarkResult[]) => {
    if (results.length === 0) {
      setAggData([]);
      setImpacts([]);
      setHeatmapData([]);
      return;
    }

    const VALID_POSITIONS = positionsOf(results);
    setPositions(VALID_POSITIONS);

    // 1. Aggregate Skill Profile (Current User)
    const sums = {
      user: {} as Record<string, PositionStats>,
      league: {} as Record<string, PositionStats>
    };

    VALID_POSITIONS.forEach(pos => {
      sums.user[pos] = { position: pos, totalPoints: 0, starterCount: 0, gamesPlayed: 0, avgPointsPerWeek: 0, avgPointsPerStarter: 0 };
      sums.league[pos] = { position: pos, totalPoints: 0, starterCount: 0, gamesPlayed: 0, avgPointsPerWeek: 0, avgPointsPerStarter: 0 };
    });

    results.forEach(res => {
      VALID_POSITIONS.forEach(pos => {
        const u = res.userStats[pos];
        const l = res.leagueAverageStats[pos];

        if (u && l) {
          sums.user[pos].totalPoints += u.totalPoints;
          sums.user[pos].starterCount += u.starterCount;
          sums.user[pos].gamesPlayed += u.gamesPlayed;

          sums.league[pos].totalPoints += l.totalPoints;
          sums.league[pos].starterCount += l.starterCount;
          sums.league[pos].gamesPlayed += l.gamesPlayed;
        }
      });
    });

    const chartData: AggregatePositionStats[] = VALID_POSITIONS.map(pos => {
      const u = sums.user[pos];
      const l = sums.league[pos];

      const avgUserPoints = u.gamesPlayed > 0 ? u.totalPoints / u.gamesPlayed : 0;
      const avgLeaguePoints = l.gamesPlayed > 0 ? l.totalPoints / l.gamesPlayed : 0;
      
      const avgUserEff = u.starterCount > 0 ? u.totalPoints / u.starterCount : 0;
      const avgLeagueEff = l.starterCount > 0 ? l.totalPoints / l.starterCount : 0;

      const diffPoints = avgUserPoints - avgLeaguePoints;
      const diffPct = avgLeaguePoints > 0 ? (diffPoints / avgLeaguePoints) * 100 : 0;

      const diffEff = avgUserEff - avgLeagueEff;
      const diffEffPct = avgLeagueEff > 0 ? (diffEff / avgLeagueEff) * 100 : 0;

      return {
        position: pos,
        avgUserPoints, avgLeaguePoints, diffPoints, diffPct,
        avgUserEff, avgLeagueEff, diffEff, diffEffPct
      };
    });

    setAggData(chartData);

    // 2. Aggregate Player Impacts
    const impactMap = new Map<string, { totalPOLA: number, weeks: number, name: string, pos: string, ownerName: string, startedWeeks: Record<string, number[]> }>();
    
    results.forEach(res => {
      res.playerImpacts.forEach(p => {
        const key = `${p.ownerId}_${p.playerId}`;
        
        let curr = impactMap.get(key);
        if (!curr) {
            curr = { 
                totalPOLA: 0, 
                weeks: 0, 
                name: p.name, 
                pos: p.position,
                ownerName: p.ownerName,
                startedWeeks: {}
            };
            impactMap.set(key, curr);
        }
        
        curr.totalPOLA += p.totalPOLA;
        curr.weeks += (p.weeksStarted || 0);
        
        if (p.startedWeeks) {
          Object.entries(p.startedWeeks).forEach(([year, weeks]) => {
            if (!curr!.startedWeeks) curr!.startedWeeks = {};
            if (!curr!.startedWeeks[year]) {
              curr!.startedWeeks[year] = [];
            }
            const existing = curr!.startedWeeks[year];
            const incoming = weeks || [];
            curr!.startedWeeks[year] = Array.from(new Set([...existing, ...incoming]));
          });
        }
        
        // Force update map
        impactMap.set(key, curr);
      });
    });

    const impactList: PlayerImpact[] = Array.from(impactMap.entries()).map(([key, val]) => ({
      playerId: key.split('_')[1],
      name: val.name,
      position: val.pos,
      totalPOLA: val.totalPOLA,
      weeks: val.weeks,
      avgPOLA: val.totalPOLA / (val.weeks || 1),
      ownerName: val.ownerName,
      startedWeeks: val.startedWeeks
    })).sort((a, b) => b.totalPOLA - a.totalPOLA);

    setImpacts(impactList);

    // 3. Aggregate Heatmap Data (All Users)
    const userAggr = new Map<string, {
      seasons: number,
      meta: { displayName: string, avatar: string },
      posSums: Record<string, { sumDiffTotal: number, sumDiffEff: number }>
    }>();

    results.forEach(res => {
      const lStats = res.leagueAverageStats;
      const allRosters = res.allRosterStats || {}; // Safety check if older API logic cached
      const meta = res.rosterMeta || {};

      Object.keys(allRosters).forEach(uid => {
        if (!userAggr.has(uid)) {
          userAggr.set(uid, {
            seasons: 0,
            meta: meta[uid] || { displayName: 'Unknown', avatar: '' },
            posSums: {}
          });
          VALID_POSITIONS.forEach(p => {
            userAggr.get(uid)!.posSums[p] = { sumDiffTotal: 0, sumDiffEff: 0 };
          });
        }

        const ua = userAggr.get(uid)!;
        // Update meta if more recent season (results usually pushed newest to oldest? No, loop pushed oldest to newest if history fetched that way. 
        // Let's assume we want latest. We can update meta every time.)
        if (meta[uid]) ua.meta = meta[uid];
        ua.seasons++;

        const uStats = allRosters[uid];
        VALID_POSITIONS.forEach(pos => {
          const u = uStats[pos];
          const l = lStats[pos];
          if (u && l) {
             const diffTotal = u.avgPointsPerWeek - l.avgPointsPerWeek;
             const diffEff = u.avgPointsPerStarter - l.avgPointsPerStarter;
             ua.posSums[pos].sumDiffTotal += diffTotal;
             ua.posSums[pos].sumDiffEff += diffEff;
          }
        });
      });
    });

    const heatmap: LeagueHeatmapData[] = Array.from(userAggr.entries()).map(([uid, val]) => {
      const stats: Record<string, { diffTotal: number, diffEff: number }> = {};
      VALID_POSITIONS.forEach(pos => {
        const s = val.posSums[pos];
        stats[pos] = {
          diffTotal: s.sumDiffTotal / val.seasons,
          diffEff: s.sumDiffEff / val.seasons
        };
      });
      return {
        userId: uid,
        displayName: val.meta.displayName,
        avatar: val.meta.avatar,
        stats
      };
    });

    // Sort by "Sum of Efficiency Diffs" to put best drafters at top?
    // Or alphabetical?
    // Let's sort by Total Efficiency Diff across all positions
    heatmap.sort((a, b) => {
       const sumA = VALID_POSITIONS.reduce((acc, p) => acc + a.stats[p].diffEff, 0);
       const sumB = VALID_POSITIONS.reduce((acc, p) => acc + b.stats[p].diffEff, 0);
       return sumB - sumA;
    });

    setHeatmapData(heatmap);
  };

  const heatmapColumns = React.useMemo<Column<LeagueHeatmapData>[]>(() => {
    const valueOf = (m: LeagueHeatmapData, p: string) =>
      metric === 'total' ? m.stats[p]?.diffTotal ?? 0 : m.stats[p]?.diffEff ?? 0;
    const range = metric === 'total' ? 10 : 3;
    return [
      {
        id: 'displayName',
        label: 'Manager',
        render: m => (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Avatar src={`https://sleepercdn.com/avatars/${m.avatar}`} sx={{ width: 24, height: 24 }} />
            <Typography variant="body2" noWrap sx={{ maxWidth: 150 }}>{m.displayName}</Typography>
          </Box>
        ),
      },
      ...positions.map<Column<LeagueHeatmapData>>(p => ({
        id: `stats.${p}`,
        label: p,
        align: 'center',
        sortValue: m => valueOf(m, p),
        render: m => {
          const val = valueOf(m, p);
          const intensity = Math.min(Math.abs(val) / range, 1);
          const bg = val > 0 ? `rgba(76, 175, 80, ${intensity * 0.4})` : `rgba(244, 67, 54, ${intensity * 0.4})`;
          return (
            <Box sx={{ bgcolor: bg, borderRadius: 0.5, px: 1, py: 0.25 }}>
              {val > 0 ? '+' : ''}{val.toFixed(1)}
            </Box>
          );
        },
      })),
      {
        id: 'total',
        label: 'Total',
        numeric: true,
        tooltip: 'The sum across positions; the default order.',
        sortValue: m => positions.reduce((acc, p) => acc + valueOf(m, p), 0),
        render: m => {
          const total = positions.reduce((acc, p) => acc + valueOf(m, p), 0);
          return `${total > 0 ? '+' : ''}${total.toFixed(1)}`;
        },
      },
    ];
  }, [positions, metric]);

  if (!league) return <LinearProgress />;

  return (
    <Container maxWidth="xl" sx={{ mt: 4, mb: 4 }}>
      <Button startIcon={<ArrowBackIcon />} onClick={() => router.back()} sx={{ mb: 2 }}>
        Back to Dashboard
      </Button>

      <PageHeader 
        title={league.name}
        subtitle={`Positional Analysis • ${mode === 'current' ? league.season : 'All-Time History'}`}
        action={
          <ToggleButtonGroup
            value={mode}
            exclusive
            onChange={(_, v) => v && setMode(v)}
            size="small"
            color="primary"
          >
            <ToggleButton value="current">{league.season} Only</ToggleButton>
            <ToggleButton value="history">All-Time History</ToggleButton>
          </ToggleButtonGroup>
        }
      />

      {loading && (
        <Box sx={{ mb: 4 }}>
          <Typography variant="body2" gutterBottom>{status} ({Math.round(progress)}%)</Typography>
          <LinearProgress variant="determinate" value={progress} />
        </Box>
      )}

      {!loading && aggData.length === 0 && (
        <Alert severity="info">No data found for this configuration.</Alert>
      )}

      {!loading && aggData.length > 0 && (
        <Grid container spacing={4}>
          {/* Top Row: Heatmap */}
          <Grid size={{ xs: 12 }}>
            <Paper sx={{ p: 3, overflow: 'hidden', height: '100%' }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2 }}>
                <Typography variant="h6">League Skill Heatmap</Typography>
              </Box>
              <Typography variant="caption" color="text.secondary" sx={{ mb: 2, display: 'block' }}>
                Values represent the average **Fantasy Points Per Game (FPPG)** surplus or deficit for each manager compared to the league average at that position. 
                {metric === 'efficiency' ? ' (Points per player start)' : ' (Total weekly output)'}
              </Typography>
              
              <DataTable
                data={heatmapData}
                columns={heatmapColumns}
                keyField="userId"
                defaultSortBy="total"
                defaultSortOrder="desc"
                defaultRowsPerPage={ALL_ROWS}
                minWidth={positions.length > 6 ? 900 : 600}
              />
            </Paper>
          </Grid>

            {/* Bottom Row: Legends & Busts */}
            <Grid size={{ xs: 12, md: 6 }}>
              <PlayerImpactList 
                impacts={impacts} 
                maxItems={10}
                mode="carriers"
                title={mode === 'current' ? "League MVPs (Season)" : "All-Time League Legends"}
                onViewAll={() => setShowImpactModal(true)}
              />
            </Grid>
            <Grid size={{ xs: 12, md: 6 }}>
              <PlayerImpactList 
                impacts={impacts} 
                maxItems={10}
                mode="anchors"
                title={mode === 'current' ? "League LVPs (Season)" : "All-Time League Anchors"}
                onViewAll={() => setShowImpactModal(true)}
              />
            </Grid>

          {/* Searchable History Table */}
          <Grid size={{ xs: 12 }}>
            <Paper sx={{ p: 3 }}>
              <Typography variant="h6" gutterBottom>Player Impact Search</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ mb: 2, display: 'block' }}>
                Search and filter every player instance in the league history.
              </Typography>
              
              <SmartTable
                data={allHistoryImpacts}
                keyField={(row) => `${row.season}-${row.ownerId}-${row.playerId}`}
                defaultSortBy="totalPOLA"
                defaultSortOrder="desc"
                rowsPerPageOptions={[10, 25, 50, 100, 250, 500, 1000]}
                columns={[
                  { id: 'name', label: 'Player', numeric: false, sortable: true, filterVariant: 'text' },
                  { 
                    id: 'position', 
                    label: 'Pos', 
                    numeric: false, 
                    sortable: true, 
                    filterVariant: 'multi-select', 
                    width: 80,
                    render: (row) => (
                      <Box component="span" sx={{ color: getPositionColor(row.position), fontWeight: 'bold' }}>
                        {row.position}
                      </Box>
                    )
                  },
                  { id: 'ownerName', label: 'Manager', numeric: false, sortable: true, filterVariant: 'multi-select' },
                  { id: 'season', label: 'Season', numeric: false, sortable: true, filterVariant: 'multi-select', width: 100 },
                  { 
                    id: 'weeksStarted', 
                    label: 'Starts', 
                    numeric: true, 
                    sortable: true,
                    render: (row) => (
                      <StartsTooltip weeksStarted={row.weeksStarted || row.weeks} startedWeeks={row.startedWeeks} />
                    )
                  },
                  { 
                    id: 'totalPOLA', 
                    label: 'Total Impact', 
                    numeric: true, 
                    sortable: true,
                    render: (row) => (
                      <Box sx={{ color: row.totalPOLA > 0 ? 'success.main' : 'error.main', fontWeight: 'bold' }}>
                        {row.totalPOLA > 0 ? '+' : ''}{row.totalPOLA.toFixed(1)}
                      </Box>
                    )
                  },
                  { 
                    id: 'avgPOLA', 
                    label: 'Avg Impact/Wk', 
                    numeric: true, 
                    sortable: true,
                    render: (row) => (
                      <Box sx={{ color: 'text.secondary' }}>
                        {row.avgPOLA > 0 ? '+' : ''}{row.avgPOLA.toFixed(1)}
                      </Box>
                    )
                  }
                ]}
              />
            </Paper>
          </Grid>
        </Grid>
      )}

      {/* All Players Modal */}
      <Modal
        open={showImpactModal}
        onClose={() => setShowImpactModal(false)}
        aria-labelledby="all-impacts-modal"
      >
        <Paper sx={{
          position: 'absolute',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          width: '90%',
          maxWidth: 900,
          bgcolor: 'background.paper',
          boxShadow: 24,
          p: 4,
          maxHeight: '90vh',
          overflowY: 'auto'
        }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
            <Typography variant="h5" component="h2">
              All Player Impacts (League Wide)
            </Typography>
            <IconButton onClick={() => setShowImpactModal(false)}>
              <CloseIcon />
            </IconButton>
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Cumulative Points Over League Average (POLA).
          </Typography>
          
          <SmartTable
            data={impacts}
            keyField={(row) => `${row.playerId}-${row.ownerName}`}
            defaultSortBy="totalPOLA"
            defaultSortOrder="desc"
            rowsPerPageOptions={[10, 25, 50, 100, 250, 500, 1000]}
            columns={[
              { id: 'name', label: 'Player', numeric: false, sortable: true, filterVariant: 'text' },
              { id: 'ownerName', label: 'Manager', numeric: false, sortable: true, filterVariant: 'multi-select' },
              { 
                id: 'position', 
                label: 'Pos', 
                numeric: false, 
                sortable: true, 
                filterVariant: 'multi-select', 
                width: 80,
                render: (row) => (
                  <Box component="span" sx={{ color: getPositionColor(row.position), fontWeight: 'bold' }}>
                    {row.position}
                  </Box>
                )
              },
              { 
                id: 'weeksStarted', 
                label: 'Starts', 
                numeric: true, 
                sortable: true,
                render: (row) => (
                  <StartsTooltip weeksStarted={row.weeksStarted || row.weeks} startedWeeks={row.startedWeeks} />
                )
              },
              { 
                id: 'totalPOLA', 
                label: 'Total Impact', 
                numeric: true, 
                sortable: true,
                render: (row) => (
                  <Box sx={{ color: row.totalPOLA > 0 ? 'success.main' : 'error.main', fontWeight: 'bold' }}>
                    {row.totalPOLA > 0 ? '+' : ''}{row.totalPOLA.toFixed(1)}
                  </Box>
                )
              },
              { 
                id: 'avgPOLA', 
                label: 'Avg Impact/Wk', 
                numeric: true, 
                sortable: true,
                render: (row) => (
                  <Box sx={{ color: 'text.secondary' }}>
                    {row.avgPOLA > 0 ? '+' : ''}{row.avgPOLA.toFixed(1)}
                  </Box>
                )
              }
            ]}
          />
        </Paper>
      </Modal>
    </Container>
  );
}