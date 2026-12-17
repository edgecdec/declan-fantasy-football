'use client';

import * as React from 'react';
import {
  Container,
  Typography,
  Box,
  Paper,
  Button,
  LinearProgress,
  List,
  ListItem,
  ListItemText,
  ListItemIcon,
  Chip,
  Card,
  Avatar,
  Link as MuiLink,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Alert,
  Autocomplete,
  TextField
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import WarningIcon from '@mui/icons-material/Warning';
import ErrorIcon from '@mui/icons-material/Error';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';

import { useUser } from '@/context/UserContext';
import { SleeperService, SleeperLeague } from '@/services/sleeper/sleeperService';
import playerData from '../../../data/sleeper_players.json';
import PageHeader from '@/components/common/PageHeader';
import UserSearchInput from '@/components/common/UserSearchInput';
import { checkLeague, type MedicIssue, type MedicRoster } from '@/services/medic/rosterChecks';
import { leagueTeamUrl } from '@/services/common/leagueLinks';
import { espnTeamCode, type NflGamesResponse } from '@/app/api/betting/nfl-games/route';
import useSeason from '@/hooks/useSeason';
import { safeLocalSet } from '@/services/common/cacheService';

// --- Types ---
type LeagueHealth = {
  league: SleeperLeague;
  issues: MedicIssue[];
  /**
   * Problems that are real but can no longer be fixed, because the player's game has started.
   *
   * Counted rather than silently dropped. A to-do list should only list things you can do — an
   * inactive starter whose game kicked off two hours ago is a fact, not a task — but hiding them
   * without trace would leave someone wondering whether the scan had run.
   */
  lockedCount: number;
};

export default function RosterMedicPage() {
  const [username, setUsername] = React.useState('');
  // Medic is a "check my current rosters" tool with no year picker by design, so
  // it just tracks whichever season the user's rosters live in.
  const { season, loading: seasonLoading } = useSeason('roster');

  const [loading, setLoading] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const [results, setResults] = React.useState<LeagueHealth[]>([]);
  const [scanned, setScanned] = React.useState(false);
  /** Problems whose games have started, so they can no longer be acted on. */
  const [lockedTotal, setLockedTotal] = React.useState(0);
  
  const { fetchUser } = useUser(); 

  // Initialize username logic matches others (via UserSearchInput internal + parent state)
  // We rely on UserSearchInput for the dropdown, but we need to load initial state here if we want auto-fill
  React.useEffect(() => {
    const saved = localStorage.getItem('sleeper_usernames');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.length > 0) setUsername(parsed[0]);
      } catch (e) { console.error(e); }
    }
  }, []);

  // Auto-run scan when username is available
  React.useEffect(() => {
    // Wait for the season, or the scan would request leagues for an empty year.
    if (seasonLoading || !season) return;
    if (username && !loading && !scanned) {
      const t = setTimeout(() => startScan(), 500);
      return () => clearTimeout(t);
    }
  }, [username, seasonLoading, season]);

  const saveUsername = (name: string) => {
    if (!name) return;
    const saved = localStorage.getItem('sleeper_usernames');
    let list = saved ? JSON.parse(saved) : [];
    list = [name, ...list.filter((u: string) => u !== name)].slice(0, 5);
    safeLocalSet('sleeper_usernames', JSON.stringify(list));
  };

  const startScan = async () => {
    if (!username) return;
    setLoading(true);
    setProgress(0);
    setResults([]);
    setLockedTotal(0);
    setScanned(false);

    try {
      const user = await SleeperService.getUser(username);
      if (!user) throw new Error("User not found");
      saveUsername(username);

      const leagues = await SleeperService.getLeagues(user.user_id, season);
      if (leagues.length === 0) {
        setLoading(false);
        return;
      }

      const rosterMap = await SleeperService.fetchAllRosters(
        leagues,
        user.user_id,
        (c, t) => setProgress((c / t) * 100)
      );

      const healthReports: LeagueHealth[] = [];
      // Locked problems in leagues that ended up with nothing actionable at all.
      let lockedElsewhere = 0;
      const allPlayers = (playerData as any).players;

      /*
       * NFL game state, so the scan only reports what can still be acted on.
       *
       * Fetched once for every league rather than per league: the scoreboard is identical for all
       * of them. A failed fetch leaves `games` null and every issue is reported as before —
       * degrading to noisy is right, degrading to silent would hide a real inactive starter.
       */
      const games = await fetch('/api/betting/nfl-games')
        .then(r => (r.ok ? (r.json() as Promise<NflGamesResponse>) : null))
        .catch(() => null);

      const stateOf = (playerId: string): 'pre' | 'in' | 'post' | 'unknown' => {
        if (!games) return 'unknown';
        const team = allPlayers[playerId]?.team;
        if (!team) return 'unknown';
        const gameId = games.teamToGame[espnTeamCode(team)];
        const game = gameId ? games.games.find(g => g.id === gameId) : undefined;
        return game ? game.state : 'unknown';
      };

      // An empty slot can be filled by anyone whose game has not kicked off. Once the whole week is
      // final there is nobody left to add, so reporting the hole is pure noise.
      const anyGameLeft = games ? games.games.some(g => g.state === 'pre') : true;

      leagues.forEach(league => {
        const roster = rosterMap.get(league.league_id);
        if (!roster) return;
        if (SleeperService.isZeroPointRoster(roster)) return;

        const { issues, locked } = checkLeague({
          league,
          roster: roster as MedicRoster,
          players: allPlayers,
          stateOf,
          anyGameLeft,
        });

        // A league with nothing left to fix gets no card — its locked count rolls into the one
        // line at the bottom, so a scan does not open a section you cannot act on.
        if (issues.length > 0) {
          healthReports.push({ league, issues, lockedCount: locked });
        } else if (locked > 0) {
          lockedElsewhere += locked;
        }
      });

      healthReports.sort((a, b) => {
        const score = (i: MedicIssue) => i.type === 'critical' ? 3 : i.type === 'warning' ? 2 : 1;
        const scoreA = a.issues.reduce((sum, i) => sum + score(i), 0);
        const scoreB = b.issues.reduce((sum, i) => sum + score(i), 0);
        return scoreB - scoreA;
      });

      setResults(healthReports);
      setLockedTotal(
        healthReports.reduce((sum, r) => sum + r.lockedCount, 0) + lockedElsewhere,
      );
      setScanned(true);

    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const totalIssues = results.reduce((sum, r) => sum + r.issues.length, 0);
  const criticalCount = results.reduce((sum, r) => sum + r.issues.filter(i => i.type === 'critical').length, 0);

  return (
    <Container maxWidth="lg" sx={{ mt: 4, mb: 4 }}>
      <PageHeader 
        title="Roster Medic" 
        subtitle="Scan all your leagues for inactive starters, empty roster spots, and missed IR opportunities." 
      />

      <Alert severity="info" sx={{ mb: 4 }}>
        <strong>Note:</strong> Roster Medic is designed for <strong>in-season use</strong>. During the offseason, many status checks (like injury status or empty starters) may show incorrect or irrelevant warnings.
      </Alert>

      {/* Input Section */}
      <Paper sx={{ p: 3, mb: 4 }}>
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
          <UserSearchInput 
            username={username} 
            setUsername={setUsername} 
            disabled={loading} 
          />
          
          <Button 
            variant="contained" 
            size="large" 
            onClick={startScan}
            disabled={loading || !username}
            sx={{ height: 56, px: 4 }}
          >
            {loading ? 'Scanning...' : 'Scan My Rosters'}
          </Button>
        </Box>
        {loading && <LinearProgress variant="determinate" value={progress} color="primary" sx={{ mt: 3 }} />}
      </Paper>

      {scanned && totalIssues === 0 && (
        <Alert severity="success" variant="filled" sx={{ mb: lockedTotal > 0 ? 1 : 4 }}>
          <Typography variant="h6">
            {lockedTotal > 0 ? 'Nothing left to fix.' : 'All clear! No roster issues found.'}
          </Typography>
        </Alert>
      )}


      {scanned && totalIssues > 0 && (
        <>
          <Alert severity="error" variant="outlined" sx={{ mb: 4, justifyContent: 'center' }}>
            <Typography variant="h6" fontWeight="bold">
              {totalIssues} Issues Found ({criticalCount} Critical)
            </Typography>
          </Alert>

          {results.map((report) => (
            <Card key={report.league.league_id} sx={{ mb: 2, borderLeft: '6px solid', borderColor: report.issues.some(i => i.type === 'critical') ? 'error.main' : 'warning.main' }}>
              <Accordion defaultExpanded disableGutters elevation={0}>
                <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                  <Box sx={{ display: 'flex', alignItems: 'center', width: '100%', pr: 2 }}>
                    <Avatar src={`https://sleepercdn.com/avatars/${report.league.avatar}`} sx={{ mr: 2 }} />
                    <Typography fontWeight="bold" sx={{ flexGrow: 1 }}>{report.league.name}</Typography>
                    <Chip 
                      label={`${report.issues.length} Issues`} 
                      color={report.issues.some(i => i.type === 'critical') ? 'error' : 'warning'} 
                      size="small" 
                    />
                  </Box>
                </AccordionSummary>
                <AccordionDetails sx={{ pt: 0 }}>
                  <List dense>
                    {report.issues.map((issue) => (
                      <ListItem key={issue.id}>
                        <ListItemIcon sx={{ minWidth: 40 }}>
                          {issue.type === 'critical' ? <ErrorIcon color="error" /> : 
                           issue.type === 'warning' ? <WarningIcon color="warning" /> : 
                           <CheckCircleIcon color="info" />}
                        </ListItemIcon>
                        <ListItemText 
                          primary={issue.message} 
                          primaryTypographyProps={{ 
                            fontWeight: issue.type === 'critical' ? 'bold' : 'medium',
                            color: issue.type === 'critical' ? 'error.main' : 'text.primary'
                          }}
                        />
                        <Button 
                          component={MuiLink}
                          href={leagueTeamUrl(issue.leagueId)}
                          target="_blank"
                          size="small"
                          endIcon={<ArrowForwardIcon />}
                        >
                          Fix
                        </Button>
                      </ListItem>
                    ))}
                  </List>
                </AccordionDetails>
              </Accordion>
            </Card>
          ))}
        </>
      )}

      {/*
        * Said once, quietly, and AFTER the results — a caveat printed above the headline count read
        * as though it were the headline.
        *
        * These are real problems (an inactive starter, an unfilled slot) whose games have kicked
        * off, so there is nothing to do about them. Listing them as tasks buried the leagues where
        * a swap is still possible; dropping them silently would leave you wondering whether the
        * scan had worked.
        */}
      {scanned && lockedTotal > 0 && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
          {lockedTotal} other problem{lockedTotal === 1 ? '' : 's'} can no longer be fixed — those
          games have already kicked off.
        </Typography>
      )}
    </Container>
  );
}
