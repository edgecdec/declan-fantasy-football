'use client';

import * as React from 'react';
import {
  Box,
  Button,
  Chip,
  LinearProgress,
  Link as MuiLink,
  Paper,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import SortIcon from '@mui/icons-material/Sort';
import DataTable, { Column } from '@/components/common/DataTable';
import { getPositionColor } from '@/constants/colors';
import { DYNASTY_LOADERS } from '@/context/CustomRankingsContext';
import { recommendedDynastyVariant, describeDynastyVariant } from '@/services/draft/rankingsVariant';
import { leagueUrl } from '@/services/common/leagueLinks';
import type { SleeperLeague } from '@/services/sleeper/sleeperService';
import {
  DynastyValues,
  attachDynastyValues,
  careerManagerStats,
  CareerManagerRow,
} from '@/services/stats/careerTrades';
import { loadCareerTrades, CareerLoadProgress } from '@/services/stats/careerTradesLoader';
import type { CareerAsset, CareerSide, CareerTrade, CareerTradeData } from '@/types/trade';

/**
 * The trades page's Career view, the default for dynasty and keeper leagues: every trade in
 * the league's history, each asset followed from the trade to today across seasons.
 */

const PAGE_SIZE = 15;

/** Owner key -> newest display name, for managers named inside the cards. */
const NamesContext = React.createContext<Record<string, string>>({});

const UNIT = 'points above an average starter at his position that week, summed over the weeks he started (not raw points)';

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function signed(n: number): string {
  return `${n > 0 ? '+' : ''}${n.toFixed(1)}`;
}

/** "14 starts · +0.2/start": the count behind a total, so it cannot be read as per game. */
function startsText(value: number, starts: number): string {
  return starts > 0 ? `${plural(starts, 'start')} · ${signed(value / starts)}/start` : 'no starts';
}

/** A total with its starts and per-start figure underneath. */
function EffStarts({ value, starts }: { value: number; starts: number }) {
  if (starts === 0) return <Eff value={value} dimIfZero />;
  return (
    <Box component="span" sx={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end' }}>
      <Eff value={value} />
      <Typography component="span" variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap', lineHeight: 1.2 }}>
        {startsText(value, starts)}
      </Typography>
    </Box>
  );
}

/** Who ran a side's team after the trade, when that changed: "telekine from 2024". */
function successors(side: CareerSide, seasons: string[], names: Record<string, string>): string[] {
  const out: string[] = [];
  let current = side.ownerId;
  (side.managers ?? []).forEach((m, i) => {
    if (m && m !== current) {
      out.push(`${names[m] ?? 'a new manager'} from ${seasons[i]}`);
      current = m;
    }
  });
  return out;
}

function Eff({ value, dimIfZero }: { value: number; dimIfZero?: boolean }) {
  if (dimIfZero && Math.abs(value) < 0.05) {
    return <Typography component="span" variant="body2" color="text.disabled">—</Typography>;
  }
  const color = value > 0 ? 'success.main' : value < 0 ? 'error.main' : 'text.secondary';
  return (
    <Typography component="span" sx={{ color, fontWeight: 'bold', fontSize: 'inherit' }}>
      {value > 0 ? '+' : ''}{value.toFixed(1)}
    </Typography>
  );
}

function whenLabel(t: Pick<CareerTrade, 'season' | 'week' | 'timing'>): string {
  return t.timing === 'offseason' ? `${t.season} offseason` : `${t.season} Wk ${t.week}`;
}

async function loadDynastyValues(league: SleeperLeague): Promise<DynastyValues | null> {
  const variant = recommendedDynastyVariant(league);
  const loader = DYNASTY_LOADERS[variant];
  if (!loader) return null;
  const [players, picks] = await Promise.all([
    loader(),
    import('../../../data/dynasty/dynasty_picks.json'),
  ]);
  const byId: Record<string, number> = {};
  for (const p of players.default) {
    if (p.player_id && typeof p.custom_value === 'number') byId[p.player_id] = p.custom_value;
  }
  const picksFile = (picks.default ?? picks) as { generated_at?: string; variants?: Record<string, Record<string, number>> };
  const pickValues = picksFile.variants?.[variant.replace(/\|/g, '_')] ?? {};
  const asOf = picksFile.generated_at ? ` as of ${picksFile.generated_at.slice(0, 10)}` : '';
  return { players: byId, picks: pickValues, source: `FantasyCalc dynasty value (${describeDynastyVariant(variant)})${asOf}` };
}

const chipSx = { height: 20, fontSize: '0.68rem', ml: 0.5 };

function AssetStatus({ asset, onJump }: { asset: CareerAsset; onJump: (txId: string) => void }) {
  if (asset.kind === 'faab') return null;
  if (asset.pick?.status === 'pending') {
    return <Chip label={asset.stillHeld ? 'pending' : 'pending, traded on'} size="small" variant="outlined" sx={chipSx}
      onClick={asset.exit?.transactionId ? () => onJump(asset.exit!.transactionId!) : undefined} />;
  }
  if (asset.pick?.status === 'unmatched') {
    return (
      <Tooltip title="The draft for that season ran without a pick in this round and slot (rounds were cut, or the pick was forfeited)." arrow>
        <Chip label="never used" size="small" variant="outlined" sx={chipSx} />
      </Tooltip>
    );
  }
  if (asset.pick?.usedByReceiver === false) {
    return (
      <Tooltip title="Traded on before the draft, so this manager never had the player. Production still shows what the pick became." arrow>
        <Chip label="flipped before draft" size="small" color="info" variant="outlined" sx={chipSx}
          onClick={asset.exit?.transactionId ? () => onJump(asset.exit!.transactionId!) : undefined} />
      </Tooltip>
    );
  }
  if (asset.stillHeld) return <Chip label="still on roster" size="small" color="success" variant="outlined" sx={chipSx} />;
  const exit = asset.exit;
  if (!exit) return null;
  const at = exit.week ? `${exit.season} Wk ${exit.week}` : `after ${exit.season}`;
  if (exit.kind === 'traded' && exit.transactionId) {
    return (
      <Tooltip title="Jump to the trade that moved him on" arrow>
        <Chip label={`traded on · ${at} ↓`} size="small" color="info" variant="outlined" sx={chipSx}
          onClick={() => onJump(exit.transactionId!)} />
      </Tooltip>
    );
  }
  if (exit.kind === 'left') {
    return (
      <Tooltip title="The team itself left the league (it shrank), so its value stops here. Production keeps counting." arrow>
        <Chip label={`team left the league · ${at}`} size="small" variant="outlined" sx={chipSx} />
      </Tooltip>
    );
  }
  return <Chip label={`dropped · ${at}`} size="small" variant="outlined" sx={chipSx} />;
}

function NewManagerChips({ asset }: { asset: CareerAsset }) {
  const names = React.useContext(NamesContext);
  return (
    <>
      {(asset.newManagers ?? []).map((m) => (
        <Tooltip key={m.season} arrow
          title={`${names[m.ownerId] ?? 'A new manager'} took this team over in ${m.season} with him still on it. The trade was with the team, so his results there keep counting for this side.`}>
          <Chip label={`new manager from ${m.season}`} size="small" color="warning" variant="outlined" sx={chipSx} />
        </Tooltip>
      ))}
    </>
  );
}

function assetLabel(a: CareerAsset): React.ReactNode {
  if (a.kind !== 'pick' || !a.pick) return a.name;
  const pick = `${a.pick.season} Rd ${a.pick.round}`;
  if (a.pick.status !== 'resolved') return pick;
  return (
    <>
      {pick}
      <Typography component="span" variant="body2" color="text.secondary"> ({a.pick.pickNo}) → </Typography>
      {a.name}
    </>
  );
}

function SideTable({ side, trade, onJump, valueSource }: {
  side: CareerSide;
  trade: CareerTrade;
  onJump: (txId: string) => void;
  valueSource?: string;
}) {
  const columns = React.useMemo<Column<CareerAsset>[]>(() => {
    const cols: Column<CareerAsset>[] = [
      {
        id: 'name',
        label: 'Asset',
        render: (a) => (
          <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
            <span>{assetLabel(a)}</span>
            <AssetStatus asset={a} onJump={onJump} />
            <NewManagerChips asset={a} />
          </Box>
        ),
      },
      {
        id: 'position',
        label: 'Pos',
        align: 'center',
        render: (a) => {
          const label = a.kind === 'faab' ? 'FAAB' : a.position || (a.kind === 'pick' ? 'PICK' : '—');
          const colored = a.position && a.kind !== 'faab';
          return <Chip label={label} size="small" sx={{ bgcolor: colored ? getPositionColor(a.position!) : 'action.selected', color: colored ? '#fff' : undefined, fontWeight: 'bold', height: 20, fontSize: '0.7rem' }} />;
        },
      },
      ...trade.seasons.map((season, i): Column<CareerAsset> => ({
        id: `season_${season}`,
        label: season,
        numeric: true,
        tooltip: `${season}, pts above avg starter: ${UNIT}, for this team.`,
        sortValue: (a) => a.bySeason[i]?.value ?? 0,
        render: (a) => {
          const line = a.bySeason[i];
          const starts = line?.weeksForReceiver ?? 0;
          const cell = <Eff value={line?.value ?? 0} dimIfZero={starts === 0} />;
          return starts > 0 ? <Tooltip title={startsText(line!.value, starts)} arrow><span>{cell}</span></Tooltip> : cell;
        },
      })),
      {
        id: 'value',
        label: 'Career',
        numeric: true,
        tooltip: `Pts above avg starter, career: ${UNIT}, while this team had him: from the trade until it traded or dropped him.`,
        render: (a) => <EffStarts value={a.value} starts={a.weeksForReceiver} />,
      },
      {
        id: 'production',
        label: 'Production',
        numeric: true,
        tooltip: 'The same measure for whoever started him, from the trade to today. Higher than Career when he kept scoring after leaving.',
        render: (a) => <EffStarts value={a.production} starts={a.weeksStarted} />,
      },
    ];
    if (valueSource) {
      cols.push({
        id: 'dynastyValue',
        label: 'Value today',
        numeric: true,
        tooltip: `${valueSource}, for what ${side.username} still holds. A trade value, not points: never added to Career.`,
        render: (a) => (a.dynastyValue == null
          ? <Typography component="span" variant="body2" color="text.disabled">—</Typography>
          : a.dynastyValue.toLocaleString()),
      });
    }
    return cols;
  }, [trade.seasons, side.username, onJump, valueSource]);
  const names = React.useContext(NamesContext);
  const later = successors(side, trade.seasons, names);
  const starts = side.assets.reduce((n, a) => n + a.weeksForReceiver, 0);

  return (
    <Box sx={{ mb: 1 }}>
      <Typography variant="subtitle2" fontWeight="bold" gutterBottom>
        {side.username} received:
        {later.length > 0 && (
          <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1, fontWeight: 'normal' }}>
            (team run by {later.join(', then ')}; still this side&apos;s trade)
          </Typography>
        )}
      </Typography>
      <DataTable
        data={side.assets}
        columns={columns}
        keyField="key"
        defaultSortBy="value"
        defaultSortOrder="desc"
        minWidth={560}
        noDataMessage="No trade assets"
        renderDetailPanel={(a) => (a.kind === 'faab' ? null : (
          <Box sx={{ pl: 1 }}>
            {a.bySeason.map((l) => (
              <Typography key={l.season} variant="body2" color="text.secondary">
                {l.season}: <Eff value={l.value} /> pts above avg starter for this team ({startsText(l.value, l.weeksForReceiver)})
                {' · '}<Eff value={l.production} /> by anyone ({startsText(l.production, l.weeksStarted)})
              </Typography>
            ))}
          </Box>
        ))}
      />
      <Typography variant="body2" sx={{ textAlign: 'right' }}>
        Career value <Eff value={side.value} /> pts above avg starter{starts > 0 ? ` over ${plural(starts, 'start')}` : ''} · Production <Eff value={side.production} />
        {side.dynastyValue !== undefined && side.dynastyValue > 0 && <> · Still held today: {side.dynastyValue.toLocaleString()}</>}
      </Typography>
    </Box>
  );
}

function Verdict({ trade }: { trade: CareerTrade }) {
  const names = React.useContext(NamesContext);
  const who = (side: CareerSide) => (successors(side, trade.seasons, names).length > 0 ? `${side.username}'s team` : side.username);
  const seasons = `${trade.seasonsPlayed} season${trade.seasonsPlayed === 1 ? '' : 's'}`;
  if (trade.seasonsPlayed === 0) {
    return <Typography variant="body2" color="text.secondary" align="center">No weeks scored since this trade yet.</Typography>;
  }
  const v = trade.verdict;
  const p = trade.productionVerdict;
  return (
    <Box sx={{ textAlign: 'center', mt: 1 }}>
      {v.winner !== null ? (
        <Typography variant="body2" sx={{ color: 'success.main', fontWeight: 'bold' }}>
          🏆 {who(trade.sides[v.winner])} won this trade by <Eff value={v.margin} /> pts above avg starter over {seasons}
        </Typography>
      ) : (
        <Typography variant="body2" color="text.secondary">Even trade over {seasons}</Typography>
      )}
      {(p.winner !== v.winner) && (
        <Typography variant="caption" color="text.secondary" component="div">
          By production, whoever started them: {p.winner !== null ? <>{who(trade.sides[p.winner])}&apos;s side by <Eff value={p.margin} /></> : 'even'}
        </Typography>
      )}
    </Box>
  );
}

function TradeCard({ trade, onJump, valueSource, highlighted }: {
  trade: CareerTrade;
  onJump: (txId: string) => void;
  valueSource?: string;
  highlighted: boolean;
}) {
  return (
    <Paper id={`trade-${trade.transactionId}`} sx={{ p: 2, mb: 2, scrollMarginTop: 80, outline: highlighted ? '2px solid' : 'none', outlineColor: 'info.main' }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
        <Typography variant="subtitle1" fontWeight="bold">{whenLabel(trade)}</Typography>
        <Typography variant="caption" color="text.secondary">{new Date(trade.timestamp).toLocaleDateString()}</Typography>
      </Box>
      {trade.sides.map((side) => (
        <SideTable key={side.rosterId} side={side} trade={trade} onJump={onJump} valueSource={valueSource} />
      ))}
      <Verdict trade={trade} />
    </Paper>
  );
}

const LEADER_COLUMNS: Column<CareerManagerRow>[] = [
  { id: 'username', label: 'Manager' },
  { id: 'trades', label: 'Trades', numeric: true },
  { id: 'won', label: 'Won', numeric: true },
  { id: 'lost', label: 'Lost', numeric: true },
  {
    id: 'netValue', label: 'Net career value', numeric: true,
    tooltip: 'Over every trade: what the manager got out of it minus what the best other side got, in points above an average starter. A manager who took a team over answers for the seasons they ran it.',
    render: (r) => <Eff value={r.netValue} />,
  },
  {
    id: 'netProduction', label: 'Net production', numeric: true,
    tooltip: 'The same, counting the assets whoever started them: who traded for the better players, whatever they did with them after.',
    render: (r) => <Eff value={r.netProduction} />,
  },
];

export default function CareerTradeView({ league }: { league: SleeperLeague }) {
  const [data, setData] = React.useState<CareerTradeData | null>(null);
  const [values, setValues] = React.useState<DynastyValues | null>(null);
  const [progress, setProgress] = React.useState<CareerLoadProgress | null>(null);
  const [error, setError] = React.useState('');
  const [seasonFilter, setSeasonFilter] = React.useState('all');
  const [sortMode, setSortMode] = React.useState<'impact' | 'chronological'>('impact');
  const [visible, setVisible] = React.useState(PAGE_SIZE);
  const [jumpTo, setJumpTo] = React.useState<string | null>(null);
  const [highlight, setHighlight] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    loadCareerTrades(league.league_id, { onProgress: (p) => { if (!cancelled) setProgress(p); } })
      .then((d) => { if (!cancelled) setData(d); })
      .catch((e) => { if (!cancelled) setError(String(e)); });
    // Values are a nice-to-have: the view works without them.
    loadDynastyValues(league).then((v) => { if (!cancelled) setValues(v); }).catch(() => {});
    return () => { cancelled = true; };
  }, [league]);

  const trades = React.useMemo(() => (data && values ? attachDynastyValues(data.trades, values) : data?.trades ?? []), [data, values]);

  const sorted = React.useMemo(() => {
    const list = seasonFilter === 'all' ? [...trades] : trades.filter((t) => t.season === seasonFilter);
    if (sortMode === 'impact') list.sort((a, b) => Math.abs(b.verdict.margin) - Math.abs(a.verdict.margin));
    else list.sort((a, b) => b.timestamp - a.timestamp);
    return list;
  }, [trades, seasonFilter, sortMode]);

  const leaders = React.useMemo(() => (data ? careerManagerStats(trades, data.ownerNames) : []), [trades, data]);

  const onJump = React.useCallback((txId: string) => {
    setSeasonFilter('all');
    setJumpTo(txId);
  }, []);

  // A follow-on trade may be filtered out or below the fold: widen the list, then scroll.
  React.useEffect(() => {
    if (!jumpTo) return;
    const idx = sorted.findIndex((t) => t.transactionId === jumpTo);
    if (idx === -1) return;
    if (idx >= visible) { setVisible(idx + 1); return; }
    const el = document.getElementById(`trade-${jumpTo}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setHighlight(jumpTo);
      setJumpTo(null);
      const timer = setTimeout(() => setHighlight(null), 2500);
      return () => clearTimeout(timer);
    }
  }, [jumpTo, sorted, visible]);

  if (error) {
    return <Paper sx={{ p: 3, mb: 2 }}><Typography color="error">{error}</Typography></Paper>;
  }
  if (!data) {
    const pct = progress && progress.seasonsTotal > 0 ? (100 * progress.seasonsLoaded) / progress.seasonsTotal : 0;
    return (
      <Paper sx={{ p: 3, mb: 2 }}>
        <Typography align="center" gutterBottom>
          Following every trade across the league&apos;s seasons
          {progress ? ` (${progress.seasonsLoaded}/${progress.seasonsTotal} seasons loaded)` : '...'}
        </Typography>
        <LinearProgress variant={progress ? 'determinate' : 'indeterminate'} value={pct} />
      </Paper>
    );
  }

  const ownerNames = data.ownerNames;
  const span = data.seasons.length > 1 ? `${data.seasons[0]}–${data.seasons[data.seasons.length - 1]}` : data.seasons[0];
  return (
    <NamesContext.Provider value={ownerNames}>
      <Paper sx={{ p: 2, mb: 2 }}>
        <Typography variant="body2">
          <MuiLink href={leagueUrl(league.league_id)} target="_blank" rel="noopener noreferrer">{data.leagueName}</MuiLink>
          {`: ${data.trades.length} trade${data.trades.length === 1 ? '' : 's'} over ${data.seasons.length} season${data.seasons.length === 1 ? '' : 's'} (${span}), every asset followed`}
          {data.through ? ` through ${data.through.season} Week ${data.through.week}.` : '.'}
        </Typography>
        <Typography variant="caption" color="text.secondary" component="div">
          Every number is <b>points above an average starter</b> at his position that week, summed over the weeks he started: not raw
          points, and not per game (+2.3 over 14 starts is +0.2 a start). <b>Career</b> counts the weeks the receiving team started him,
          until it traded or dropped him; trades are between teams, so a team that changed managers keeps its trades.
          <b> Production</b> counts whoever started him. A future pick counts as the player drafted with it.
          {values ? <> <b>Value today</b> is {values.source}: a trade value, shown apart and never added to points.</> : null}
        </Typography>
      </Paper>

      {leaders.length > 0 && (
        <Box sx={{ mb: 2 }}>
          <Typography variant="h6" gutterBottom>Career trade record</Typography>
          <DataTable data={leaders} columns={LEADER_COLUMNS} keyField="ownerId" defaultSortBy="netValue" defaultSortOrder="desc" minWidth={560} />
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
            A team that changed managers splits its trades by ownership: each manager is credited with the seasons they ran the roster,
            against the other side over the same seasons. The manager who made a trade always has it on their record.
          </Typography>
        </Box>
      )}

      <Box sx={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 2 }}>
        <ToggleButtonGroup value={seasonFilter} exclusive size="small" onChange={(_, v) => { if (v) { setSeasonFilter(v); setVisible(PAGE_SIZE); } }}>
          <ToggleButton value="all">All</ToggleButton>
          {data.seasons.map((s) => <ToggleButton key={s} value={s}>{s}</ToggleButton>)}
        </ToggleButtonGroup>
        <ToggleButtonGroup value={sortMode} exclusive size="small" onChange={(_, v) => { if (v) setSortMode(v); }}>
          <ToggleButton value="impact"><TrendingUpIcon sx={{ mr: 0.5, fontSize: 18 }} /> Most Impactful</ToggleButton>
          <ToggleButton value="chronological"><SortIcon sx={{ mr: 0.5, fontSize: 18 }} /> Chronological</ToggleButton>
        </ToggleButtonGroup>
      </Box>

      {sorted.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography align="center" color="text.secondary">No trades in this season.</Typography></Paper>
      )}
      {sorted.slice(0, visible).map((t) => (
        <TradeCard key={t.transactionId} trade={t} onJump={onJump} valueSource={values?.source} highlighted={highlight === t.transactionId} />
      ))}
      {sorted.length > visible && (
        <Box sx={{ textAlign: 'center', mb: 2 }}>
          <Button variant="outlined" onClick={() => setVisible((v) => v + PAGE_SIZE)}>
            Show more trades ({sorted.length - visible} left)
          </Button>
        </Box>
      )}
    </NamesContext.Provider>
  );
}
