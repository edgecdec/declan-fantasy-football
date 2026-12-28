import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
  type APIEmbed,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type TextBasedChannel,
} from 'discord.js';
import type { LuckSort } from '@/lib/betting/luckSort';
import { adminRefusalReason, canAdminGuild } from './permissions';
import {
  DEFAULT_EVENT_TYPES,
  SUGGESTED_PING_TYPES,
  TRANSACTION_TYPES,
  setEventTypes,
  setPingRole,
  subscriptionsForChannel,
  setIncludeFailed,
  setMinFaab,
  subscription,
  subscriptionsForGuild,
  unwatchLeague,
  watchLeague,
  type TransactionType,
} from './subscriptions';
import {
  adminLink,
  adminWhois,
  fetchHistory,
  fetchLeaderboard,
  fetchLuck,
  fetchMarkets,
  fetchMatchup,
  fetchLuckImage,
  fetchMarketsImage,
  fetchMatchupImage,
  fetchLuckOverview,
  fetchLuckOverviewImage,
  fetchChop,
  fetchChopImage,
  fetchChopLeagues,
  fetchPlayoffs,
  fetchPlayoffsImage,
  fetchPlayoffsOverview,
  fetchPlayoffsOverviewImage,
  fetchLeagues,
  fetchLeagueHistory,
  fetchLeagueHistoryImage,
  fetchHistoryLeagues,
  fetchHistoryManagers,
  fetchHistoryOpponents,
  type HistoryLeague,
  type HistoryManager,
  type HistoryOpponent,
  fetchWeek,
  fetchWeekImage,
  type OverviewWho,
  fetchScheduleImage,
  fetchScheduleSwap,
  fetchMe,
  type MatchupResponse,
  placeBet,
  type LeaderboardStanding,
  type LuckResponse,
} from './siteApi';
import { americanOdds, money, pad, padLeft, percent } from './format';
import { luckButtons, luckImageEmbed, parseLuckButtonId, renderLuckText } from './luckView';
import { marketsImageEmbed, marketsImageName, renderMarketsEmbed } from './marketsView';
import { playoffsImageEmbed, renderPlayoffsText } from './playoffsView';
import { chopImageEmbed, renderChopText } from './chopView';
import { overviewImageEmbed, renderLuckOverview, renderPlayoffsOverview } from './overviewView';
import { renderWeekText, weekImageEmbeds } from './weekView';
import { messages, renderLeagues, resolvePlayer, searchPlayers, type IndexPlayer } from './leaguesView';
import {
  historyCaption, leagueChoices, managerChoices, opponentChoices, planHistory, renderHistoryText, type HistoryPick,
} from './historyView';
import type { FormatFilter, StatusFilter } from '@/lib/betting/leagueList';
import playerIndex from '../../data/player_index.json';
import { renderSchedulePercentileText, renderScheduleText, scheduleImageEmbed } from './scheduleView';
import {
  matchupButtonId,
  parseMatchupButtonId,
  renderMatchupDetail,
  matchupImageEmbed,
  renderMatchupSummary,
  renderSurvival,
  type SurvivalMatchup,
  type MatchupView,
} from './matchupView';

/**
 * Slash commands.
 *
 * Two rules run through all of them:
 *
 *  1. **The guild's bindings are the scope.** A command answers about leagues this server watches,
 *     never about every league the bot knows. That is the bot's equivalent of the site gating
 *     balances on league membership, and it is what stops one league's money showing up in another
 *     server's channel.
 *  2. **Personal figures need a linked account.** Standings are public within a league — the whole
 *     point of play money is the bragging rights — but "your" balance requires proving who you are.
 */

/** Discord rejects a message over 2000 characters, and a 17-team league gets close. */
const MAX_BODY = 1900;

export const commandDefinitions = [
  new SlashCommandBuilder()
    .setName('balances')
    .setDescription('Declan Dollars standings for a league this server watches')
    .addStringOption(o =>
      o.setName('league').setDescription('League id, if this server watches more than one'),
    ),
  new SlashCommandBuilder()
    .setName('balance')
    .setDescription('Your own bankroll and open exposure'),
  new SlashCommandBuilder()
    .setName('slips')
    .setDescription('Your open wagers, valued at the current line'),
  new SlashCommandBuilder()
    .setName('markets')
    .setDescription('Priced betting board for the league this channel watches')
    .addIntegerOption(o => o.setName('week').setDescription('Defaults to the current week'))
    .addStringOption(o =>
      o.setName('league').setDescription('League id, if this channel watches more than one'),
    ),
  new SlashCommandBuilder()
    .setName('bet')
    .setDescription('Back one side of a matchup with Declan Dollars')
    .addStringOption(o =>
      o
        .setName('pick')
        .setDescription('Who you are backing')
        .setRequired(true)
        .setAutocomplete(true),
    )
    .addNumberOption(o =>
      o
        .setName('amount')
        .setDescription('Dollars to stake, e.g. 25 or 12.50')
        .setRequired(true)
        .setMinValue(1),
    ),
  new SlashCommandBuilder()
    .setName('standings')
    .setDescription('Fantasy win-loss standings for a league this server watches')
    .addStringOption(o =>
      o.setName('league').setDescription('League id, if this server watches more than one'),
    ),
  new SlashCommandBuilder()
    .setName('openbets')
    .setDescription('Open bets, biggest stake first')
    .addUserOption(o => o.setName('user').setDescription('Only this person’s bets'))
    .addIntegerOption(o =>
      o.setName('page').setDescription('Page number, 10 per page').setMinValue(1),
    )
    .addStringOption(o =>
      o.setName('league').setDescription('League id, if this channel watches more than one'),
    ),
  new SlashCommandBuilder()
    .setName('bethistory')
    .setDescription('Settled bets, most recent first')
    .addStringOption(o =>
      o
        .setName('sort')
        .setDescription('Default is most recent')
        .addChoices(
          { name: 'time (most recent first)', value: 'time' },
          { name: 'user (then amount)', value: 'user' },
          { name: 'amount (biggest stake first)', value: 'amount' },
        ),
    )
    .addUserOption(o => o.setName('user').setDescription('Only this person’s bets'))
    .addIntegerOption(o =>
      o.setName('page').setDescription('Page number, 10 per page').setMinValue(1),
    )
    .addStringOption(o =>
      o.setName('league').setDescription('League id, if this channel watches more than one'),
    ),
  new SlashCommandBuilder()
    .setName('luck')
    .setDescription('Expected wins vs actual wins — who has been lucky')
    .addStringOption(o =>
      o.setName('league').setDescription('Any Sleeper league id; defaults to this channel’s'),
    )
    .addBooleanOption(o =>
      o.setName('all_leagues').setDescription('Every league of one manager, totalled — you, unless player or user is set'),
    )
    .addStringOption(o =>
      o.setName('player').setDescription('With all_leagues: a Sleeper username'),
    )
    .addUserOption(o => o.setName('user').setDescription('With all_leagues: a linked Discord user')),
  new SlashCommandBuilder()
    .setName('playoffs')
    .setDescription('Playoff odds — every team’s chance of the playoffs, a bye, the semis, the final, the title')
    .addStringOption(o =>
      o.setName('league').setDescription('Any Sleeper league id; defaults to this channel’s'),
    )
    .addBooleanOption(o =>
      o.setName('all_leagues').setDescription('Every league of one manager, totalled — you, unless player or user is set'),
    )
    .addStringOption(o =>
      o.setName('player').setDescription('With all_leagues: a Sleeper username'),
    )
    .addUserOption(o => o.setName('user').setDescription('With all_leagues: a linked Discord user')),
  new SlashCommandBuilder()
    .setName('chop')
    .setDescription('Guillotine leagues: who gets chopped this week, live — works after you are chopped too')
    .addStringOption(o =>
      o.setName('league').setDescription('One of your guillotine leagues, or any Sleeper league id').setAutocomplete(true),
    )
    .addIntegerOption(o =>
      o.setName('week').setDescription('A past week for its result. Defaults to the next chop.').setMinValue(1).setMaxValue(18),
    ),
  new SlashCommandBuilder()
    .setName('week')
    .setDescription('This week across all your leagues — every matchup, the totals, who to root for')
    .addStringOption(o => o.setName('player').setDescription('A Sleeper username. Defaults to you.'))
    .addUserOption(o => o.setName('user').setDescription('Or a linked Discord user'))
    .addIntegerOption(o =>
      o.setName('week').setDescription('Defaults to the current week').setMinValue(1).setMaxValue(18),
    ),
  new SlashCommandBuilder()
    .setName('leagues')
    .setDescription('A Sleeper user’s leagues with their ids — and, with player, who has him in each')
    .addStringOption(o => o.setName('user').setDescription('A Sleeper username. Defaults to you.'))
    .addStringOption(o =>
      o.setName('player').setDescription('An NFL player: who has him in each league').setAutocomplete(true),
    )
    .addIntegerOption(o =>
      o.setName('season').setDescription('Defaults to this season').setMinValue(2017).setMaxValue(2100),
    )
    .addStringOption(o =>
      o.setName('status').setDescription('Defaults to all').addChoices(
        { name: 'all', value: 'all' },
        { name: 'active (still playing for the title)', value: 'active' },
        { name: 'eliminated (out, chopped, consolation)', value: 'eliminated' },
      ),
    )
    .addStringOption(o =>
      o.setName('format').setDescription('Only one kind of league').addChoices(
        { name: 'redraft', value: 'redraft' },
        { name: 'dynasty', value: 'dynasty' },
        { name: 'keeper', value: 'keeper' },
        { name: 'guillotine', value: 'guillotine' },
        { name: 'best ball', value: 'bestball' },
        { name: 'superflex', value: 'superflex' },
        { name: 'IDP', value: 'idp' },
      ),
    ),
  new SlashCommandBuilder()
    .setName('history')
    .setDescription('All-time head-to-head: this channel’s league, or with all_leagues, every league you’ve played')
    .addStringOption(o =>
      o.setName('league').setDescription('One of your leagues, or any league id; defaults to this channel’s').setAutocomplete(true),
    )
    .addBooleanOption(o =>
      o.setName('all_leagues').setDescription('Every league you’ve played, ended ones too: who you’ve met most, or with opponent, that rivalry'),
    )
    .addStringOption(o =>
      o.setName('opponent').setDescription('One manager: your rivalry with them, in that league or, with all_leagues, across every league').setAutocomplete(true),
    )
    .addStringOption(o =>
      o.setName('view').setDescription('For one league: the head-to-head grid (the default), champions or a career').addChoices(
        { name: 'head-to-head grid', value: 'matrix' },
        { name: 'champions and records', value: 'league' },
        { name: 'career', value: 'career' },
      ),
    )
    .addStringOption(o => o.setName('user').setDescription('A Sleeper username. Defaults to you.')),
  new SlashCommandBuilder()
    .setName('schedules')
    .setDescription('Schedule swap — everyone’s record with everyone else’s schedule')
    .addStringOption(o =>
      o.setName('league').setDescription('Any Sleeper league id; defaults to this channel’s'),
    )
    .addIntegerOption(o =>
      o.setName('season').setDescription('A past season of the league, e.g. 2025. Defaults to this one.')
        .setMinValue(2017).setMaxValue(2100),
    ),
  new SlashCommandBuilder()
    .setName('matchup')
    .setDescription('A manager’s matchup this week, with a slot-by-slot breakdown')
    .addStringOption(o =>
      o
        .setName('player')
        .setDescription('Sleeper name or username. Defaults to you.')
        .setAutocomplete(true),
    )
    .addUserOption(o => o.setName('user').setDescription('Or a Discord user, if they are linked'))
    .addStringOption(o =>
      o.setName('league').setDescription('Any Sleeper league id; defaults to this channel’s'),
    )
    .addIntegerOption(o =>
      o.setName('week').setDescription('Defaults to the current week').setMinValue(1).setMaxValue(18),
    ),
  new SlashCommandBuilder()
    .setName('website')
    .setDescription('Link to the Declan Dollars betting page for this channel’s league'),
  new SlashCommandBuilder()
    .setName('watching')
    .setDescription('Which leagues this server is watching'),
  new SlashCommandBuilder()
    .setName('admin')
    .setDescription('Configure the bot (needs Manage Server)')
    .addSubcommand(s =>
      s
        .setName('watch')
        .setDescription('Post a league’s activity to a channel')
        .addStringOption(o => o.setName('league').setDescription('Sleeper league id').setRequired(true))
        .addChannelOption(o => o.setName('channel').setDescription('Defaults to here')),
    )
    .addSubcommand(s =>
      s
        .setName('unwatch')
        .setDescription('Stop posting a league')
        .addStringOption(o => o.setName('league').setDescription('Sleeper league id').setRequired(true)),
    )
    .addSubcommand(s =>
      s
        .setName('events')
        .setDescription('Which transaction types to post')
        .addStringOption(o => o.setName('league').setDescription('Sleeper league id').setRequired(true))
        .addStringOption(o =>
          o
            .setName('types')
            .setDescription('Comma-separated, or "all"')
            .setRequired(true),
        ),
    )
    .addSubcommand(s =>
      s
        .setName('failed')
        .setDescription('Post failed waiver claims too (a third of all transactions)')
        .addStringOption(o => o.setName('league').setDescription('Sleeper league id').setRequired(true))
        .addBooleanOption(o => o.setName('include').setDescription('On or off').setRequired(true)),
    )
    .addSubcommand(s =>
      s
        .setName('minfaab')
        .setDescription('Hide waiver claims under this FAAB amount')
        .addStringOption(o => o.setName('league').setDescription('Sleeper league id').setRequired(true))
        .addIntegerOption(o => o.setName('amount').setDescription('0 posts everything').setRequired(true)),
    )
    .addSubcommand(s =>
      s
        .setName('pingrole')
        .setDescription('Mention one of your existing roles when an event happens')
        .addStringOption(o => o.setName('league').setDescription('Sleeper league id').setRequired(true))
        .addStringOption(o =>
          o
            .setName('type')
            .setDescription('Which event pings this role')
            .setRequired(true)
            .addChoices(
              { name: 'trade', value: 'trade' },
              { name: 'waiver', value: 'waiver' },
              { name: 'free_agent (add/drop)', value: 'free_agent' },
              { name: 'commissioner', value: 'commissioner' },
              { name: 'chopped (elimination)', value: 'chopped' },
            ),
        )
        .addRoleOption(o =>
          o.setName('role').setDescription('An existing role — leave empty to stop pinging'),
        ),
    )
    .addSubcommand(s =>
      s
        .setName('pings')
        .setDescription('Show which roles get pinged for what')
        .addStringOption(o => o.setName('league').setDescription('Sleeper league id').setRequired(true)),
    )
    .addSubcommand(s =>
      s
        .setName('link')
        .setDescription('Link a Discord user to a Declan Dollars account')
        .addUserOption(o => o.setName('user').setDescription('Discord user').setRequired(true))
        .addStringOption(o =>
          o.setName('username').setDescription('Sleeper username').setRequired(true),
        ),
    )
    .addSubcommand(s =>
      s
        .setName('unlink')
        .setDescription('Remove a Discord link')
        .addUserOption(o => o.setName('user').setDescription('Discord user').setRequired(true)),
    )
    .addSubcommand(s =>
      s
        .setName('whois')
        .setDescription('Which account is a Discord user linked to?')
        .addUserOption(o => o.setName('user').setDescription('Discord user').setRequired(true)),
    ),
].map(c => c.toJSON());

/**
 * Which leagues a read command covers, scoped to THIS CHANNEL first.
 *
 * A guild may bind Graham's to #graham and Silverback to #silverback; running a command in #graham
 * plainly means Graham's, and asking "which did you mean" there would be obtuse. Only when the
 * current channel has no binding does it fall back to everything the guild watches.
 *
 * Returns a LIST rather than one league, so a command can render each in its own pane instead of
 * refusing when there are several. An explicit option must still be something this guild watches —
 * otherwise passing an arbitrary id would read any league from any server, which is exactly the leak
 * the binding model exists to prevent.
 */
function resolveLeagues(
  guildId: string,
  channelId: string | null,
  explicit: string | null,
): { leagueId: string; leagueName: string | null }[] | { error: string } {
  const guildSubs = subscriptionsForGuild(guildId);
  if (guildSubs.length === 0) {
    return { error: 'This server is not watching any leagues yet. An admin can run `/admin watch`.' };
  }

  if (explicit) {
    const match = guildSubs.find(s => s.leagueId === explicit);
    if (!match) return { error: 'This server is not watching that league.' };
    return [{ leagueId: match.leagueId, leagueName: match.leagueName }];
  }

  const here = channelId ? subscriptionsForChannel(guildId, channelId) : [];
  const chosen = here.length > 0 ? here : guildSubs;
  return chosen.map(s => ({ leagueId: s.leagueId, leagueName: s.leagueName }));
}

function parseTypes(raw: string): TransactionType[] | null {
  if (raw.trim().toLowerCase() === 'all') return [...DEFAULT_EVENT_TYPES];
  const wanted = raw
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
  const valid = wanted.filter((t): t is TransactionType =>
    (TRANSACTION_TYPES as readonly string[]).includes(t),
  );
  // All-or-nothing: silently dropping a typo would leave someone believing a type is enabled.
  return valid.length === wanted.length && valid.length > 0 ? valid : null;
}

async function handleBalances(i: ChatInputCommandInteraction): Promise<void> {
  const resolved = resolveLeagues(i.guildId!, i.channelId, i.options.getString('league'));
  if ('error' in resolved) {
    await i.editReply(resolved.error);
    return;
  }

  const embeds: APIEmbed[] = [];
  const problems: string[] = [];
  for (const league of resolved) {
    const res = await fetchLeaderboard(league.leagueId, i.user.id);
    if (!res.ok) {
      // A watched league with no betting enabled is the common case, and is worth naming rather
      // than failing the whole command.
      problems.push(
        `**${league.leagueName ?? league.leagueId}** — `
        + (res.status === 404 ? 'no Declan Dollars' : res.error),
      );
      continue;
    }
    const { standings, league: meta } = res.data;
    /*
     * Column widths are the constraint, not the available data. An embed code block is far narrower
     * than a terminal and narrower still on a phone, so the dollar signs and thousands separators
     * are dropped inside the table and the units stated in the footer — that alone buys two columns.
     *
     * `open` carries count AND stake in one cell ("3/250") because they are read together: three
     * open bets means something different at $10 than at $250.
     */
    const bare = (cents: number) => (cents / 100).toFixed(2);
    const lines = [
      `${pad('manager', 12)}${padLeft('worth', 9)}${padLeft('open', 9)}${padLeft('net', 8)}  W-L`,
    ];
    for (const s of standings as LeaderboardStanding[]) {
      lines.push(
        pad(s.isMe ? `${s.displayName}*` : s.displayName, 12)
        + padLeft(bare(s.equityCents), 9)
        + padLeft(s.openCount ? `${s.openCount}/${Math.round(s.openStakeCents / 100)}` : '—', 9)
        + padLeft((s.bettingNetCents >= 0 ? '+' : '') + bare(s.bettingNetCents), 8)
        + '  ' + `${s.won}-${s.lost}`,
      );
    }
    const totalOpen = standings.reduce((n, s) => n + s.openStakeCents, 0);
    embeds.push({
      title: `${meta.label} — live worth`,
      description: ['```', ...lines, '```'].join('\n').slice(0, MAX_BODY),
      color: 0x57f287,
      footer: {
        text:
          'Declan Dollars · worth = balance + open bets at the current line · net = settled profit'
          + ` · ${money(totalOpen)} at risk league-wide`,
      },
    });
  }

  if (embeds.length === 0) {
    await i.editReply(problems.join('\n') || 'Nothing to show.');
    return;
  }
  await i.editReply({
    content: problems.length ? problems.join('\n') : undefined,
    embeds: embeds.slice(0, 10),
  });
}

/**
 * The priced board, one picture per league (marketsImage.tsx on the site), with the text board from
 * marketsView.ts standing in for any league whose picture cannot be produced.
 */
async function handleMarkets(i: ChatInputCommandInteraction): Promise<void> {
  const resolved = resolveLeagues(i.guildId!, i.channelId, i.options.getString('league'));
  if ('error' in resolved) {
    await i.editReply(resolved.error);
    return;
  }
  const week = i.options.getInteger('week');

  const embeds: APIEmbed[] = [];
  const files: AttachmentBuilder[] = [];
  const problems: string[] = [];
  for (const league of resolved) {
    const res = await fetchMarkets(league.leagueId, week ?? undefined);
    if (!res.ok) {
      problems.push(
        `**${league.leagueName ?? league.leagueId}** — `
        + (res.status === 404 ? 'no Declan Dollars' : res.error),
      );
      continue;
    }
    const { markets, league: meta, week: shown } = res.data;
    if (markets.length === 0) {
      problems.push(`**${meta.label}** — nothing priced for week ${shown} yet.`);
      continue;
    }

    // The week the JSON answered with, not the option: with no week given, both must show the same one.
    const image = await fetchMarketsImage(meta.leagueId, shown);
    if (image.ok) {
      const name = marketsImageName(res.data);
      files.push(new AttachmentBuilder(image.data, { name }));
      embeds.push(marketsImageEmbed(res.data, name));
    } else {
      console.error('[bot] markets image failed:', image.error);
      embeds.push(renderMarketsEmbed(res.data));
    }
  }

  if (embeds.length === 0) {
    await i.editReply(problems.join('\n') || 'Nothing to show.');
    return;
  }
  await i.editReply({
    content: problems.length ? problems.join('\n') : undefined,
    embeds: embeds.slice(0, 10),
    files: files.slice(0, 10),
  });
}

async function handleBalance(i: ChatInputCommandInteraction): Promise<void> {
  const res = await fetchMe(i.user.id);
  if (!res.ok) {
    await i.editReply(
      res.status === 404
        ? 'You have not linked a Declan Dollars account yet — ask an admin to run `/admin link`.'
        : `Could not read your balance: ${res.error}`,
    );
    return;
  }
  const { user, leagues } = res.data;
  if (leagues.length === 0) {
    await i.editReply(`**${user.displayName}** — no league bankrolls yet.`);
    return;
  }
  const lines = leagues.map(l =>
    `\`${l.leagueId}\` balance ${money(l.balanceCents)} · worth ${money(l.equityCents)}`
    + (l.openStakeCents ? ` · ${money(l.openStakeCents)} at risk` : ''),
  );
  await i.editReply(`**${user.displayName}**\n${lines.join('\n').slice(0, MAX_BODY)}`);
}

async function handleSlips(i: ChatInputCommandInteraction): Promise<void> {
  const res = await fetchMe(i.user.id);
  if (!res.ok) {
    await i.editReply(
      res.status === 404
        ? 'You have not linked a Declan Dollars account yet — ask an admin to run `/admin link`.'
        : `Could not read your wagers: ${res.error}`,
    );
    return;
  }
  const open = res.data.leagues.flatMap(l => l.positions.map(p => ({ ...p, leagueId: l.leagueId })));
  if (open.length === 0) {
    await i.editReply('No open wagers.');
    return;
  }
  const lines = open.map(p =>
    `${p.pick ?? 'pick'} · ${money(p.stakeCents)} to win ${money(p.toWinCents)}`
    + ` · ${percent(p.winProbability)} · worth ${money(p.valueCents)}`,
  );
  await i.editReply(`**Your open wagers**\n${lines.join('\n').slice(0, MAX_BODY)}`);
}

/**
 * Fantasy win-loss, straight from Sleeper.
 *
 * Not proxied through the site, which has no such endpoint — the website computes this client-side
 * from `rosters[].settings.wins`. A route for it would be a pointless hop.
 */
async function handleStandings(i: ChatInputCommandInteraction): Promise<void> {
  const leagues = resolveLeagues(i.guildId!, i.channelId, i.options.getString('league'));
  if ('error' in leagues) {
    await i.editReply(leagues.error);
    return;
  }
  // One league per reply keeps the Sleeper calls bounded; the first is the channel's own binding.
  const resolved = leagues[0];

  try {
    const [rosters, users] = await Promise.all([
      fetch(`https://api.sleeper.app/v1/league/${resolved.leagueId}/rosters`).then(r => r.json()),
      fetch(`https://api.sleeper.app/v1/league/${resolved.leagueId}/users`).then(r => r.json()),
    ]);
    type Roster = {
      owner_id: string | null;
      settings?: { wins?: number; losses?: number; ties?: number; fpts?: number; fpts_decimal?: number };
    };
    type User = { user_id: string; display_name: string };
    const nameOf = new Map((users as User[]).map(u => [u.user_id, u.display_name]));

    const table = (rosters as Roster[])
      .map(r => ({
        name: (r.owner_id && nameOf.get(r.owner_id)) || 'unknown',
        wins: r.settings?.wins ?? 0,
        losses: r.settings?.losses ?? 0,
        ties: r.settings?.ties ?? 0,
        // Sleeper splits points into whole and decimal parts.
        points: (r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100,
      }))
      .sort((a, b) => b.wins - a.wins || b.points - a.points);

    const lines = [`${pad('manager', 18)}${padLeft('W-L', 7)}${padLeft('points', 10)}`];
    for (const t of table) {
      const record = t.ties ? `${t.wins}-${t.losses}-${t.ties}` : `${t.wins}-${t.losses}`;
      lines.push(pad(t.name, 18) + padLeft(record, 7) + padLeft(t.points.toFixed(2), 10));
    }
    const title = resolved.leagueName ?? resolved.leagueId;
    await i.editReply(`**${title}**\n${['```', ...lines, '```'].join('\n').slice(0, MAX_BODY)}`);
  } catch (err) {
    await i.editReply(`Could not read Sleeper: ${err instanceof Error ? err.message : 'unknown'}`);
  }
}

/**
 * The site's betting page, deep-linked to this channel's league.
 *
 * Public rather than ephemeral: the point is a link anyone in the channel can use, and an ephemeral
 * reply would have to be posted again by every person who wanted it.
 *
 * Deep-links to /betting/<leagueId> when the channel is bound to exactly one league, because that is
 * the page with the standings and the markets in it; bare /betting is a dashboard that then asks
 * which league you meant. With several leagues bound, all of them are listed rather than one being
 * picked arbitrarily.
 */
/** Ten rows a page: a code block much longer than this scrolls badly on mobile. */
const OPEN_BETS_PAGE_SIZE = 10;

/**
 * Paging buttons.
 *
 * The whole state needed to re-render lives in the customId, because a button click arrives as a
 * fresh interaction with no memory of the one that produced the message. Keeping it in a Map keyed by
 * message id would look tidier and break on every restart — the message stays in the channel long
 * after the process that posted it is gone.
 *
 * Discord caps a customId at 100 characters. `ob:<19-digit league>:<page>:<sort>:<19-digit user>` is
 * around 50, so there is room, but nothing verbose can go in here.
 */
type PageKind = 'ob' | 'bh';

function pageRow(
  kind: PageKind,
  leagueId: string,
  page: number,
  pages: number,
  sort: string,
  userId: string | null,
): ActionRowBuilder<ButtonBuilder> {
  const id = (p: number) => [kind, leagueId, String(p), sort, userId ?? ''].join(':');
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(id(page - 1))
      .setLabel('Prev')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page <= 1),
    new ButtonBuilder()
      .setCustomId('noop')
      .setLabel(`${page}/${pages}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(id(page + 1))
      .setLabel('Next')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(page >= pages),
  );
}

type Rendered = { embeds: APIEmbed[]; components: ActionRowBuilder<ButtonBuilder>[] };

/**
 * Resolves a Discord user to the display name the betting data uses.
 *
 * Through the same whois the admin command uses, so there is one definition of "who is this" — the
 * positions carry a Declan Dollars display name, and a Discord nickname is not it.
 */
async function bettorNameFor(discordUserId: string): Promise<string | null> {
  const link = await adminWhois(discordUserId);
  return link.ok && link.data.linked ? link.data.linked.displayName : null;
}

/**
 * Open bets for a league, biggest STAKE first.
 *
 * Sorted on stake rather than potential return because the interesting question is who has the most
 * riding on this week; ordering by to-win would put one longshot above someone with ten times the
 * money at risk.
 */
async function renderOpenBets(args: {
  leagueId: string;
  page: number;
  userId: string | null;
}): Promise<Rendered | { error: string }> {
  const res = await fetchLeaderboard(args.leagueId, undefined);
  if (!res.ok) {
    return {
      error:
        res.status === 404
          ? 'That league does not have Declan Dollars enabled.'
          : `Could not read open bets: ${res.error}`,
    };
  }

  let all = [...res.data.openPositions].sort((a, b) => b.stakeCents - a.stakeCents);

  if (args.userId) {
    const name = await bettorNameFor(args.userId);
    if (!name) return { error: `<@${args.userId}> has not linked a Declan Dollars account.` };
    all = all.filter(p => p.bettor === name);
    if (all.length === 0) {
      return { error: `**${name}** has no open bets in ${res.data.league.label}.` };
    }
  }

  if (all.length === 0) return { error: `**${res.data.league.label}** — no open bets right now.` };

  const pages = Math.max(1, Math.ceil(all.length / OPEN_BETS_PAGE_SIZE));
  const page = Math.min(Math.max(1, args.page), pages);
  const rows = all.slice((page - 1) * OPEN_BETS_PAGE_SIZE, page * OPEN_BETS_PAGE_SIZE);

  /*
   * Narrow columns on purpose. A wide aligned table is what wrapped and broke the first markets
   * board — an embed code block is far narrower than a terminal, and narrower still on a phone. The
   * dollar signs come out and the units go in the footer, which is what pays for the value column.
   */
  const bare = (cents: number) => (cents / 100).toFixed(2);
  const lines = [
    `${pad('bettor', 12)}${pad('pick', 12)}${padLeft('stake', 8)}${padLeft('win', 8)}${padLeft('now', 8)}`,
  ];
  for (const r of rows) {
    lines.push(
      pad(r.bettor, 12)
      + pad(r.pick, 12)
      + padLeft(bare(r.stakeCents), 8)
      + padLeft(bare(r.toWinCents), 8)
      /*
       * Mark-to-market value at the CURRENT line, the only column here that moves during a slate —
       * stake and win were both fixed at placement. Null shows as a dash rather than the stake, which
       * would read as "no movement" when the truth is "not known".
       */
      + padLeft(r.valueCents == null ? '—' : bare(r.valueCents), 8),
    );
  }

  const atRisk = all.reduce((n, r) => n + r.stakeCents, 0);
  const nowWorth = all.reduce((n, r) => n + (r.valueCents ?? r.stakeCents), 0);

  return {
    embeds: [{
      title: `${res.data.league.label} — open bets`,
      description: ['```', ...lines, '```'].join('\n').slice(0, MAX_BODY),
      color: 0xfee75c,
      footer: {
        text:
          `${all.length} open · ${money(atRisk)} staked · now worth ${money(nowWorth)}`
          + ' · Declan Dollars · now = value at the current line',
      },
    }],
    components: [pageRow('ob', args.leagueId, page, pages, 'stake', args.userId)],
  };
}

/**
 * Settled bets.
 *
 * A separate view from open bets rather than a flag on it, because the two want different columns: an
 * open bet has a potential return, a settled one has a result.
 */
async function renderBetHistory(args: {
  leagueId: string;
  page: number;
  sort: string;
  userId: string | null;
}): Promise<Rendered | { error: string }> {
  const res = await fetchHistory(args.leagueId, 200);
  if (!res.ok) {
    return {
      error:
        res.status === 404
          ? 'That league does not have Declan Dollars enabled.'
          : `Could not read history: ${res.error}`,
    };
  }

  let bets = [...res.data.bets];
  let whoName: string | null = null;
  if (args.userId) {
    whoName = await bettorNameFor(args.userId);
    if (!whoName) return { error: `<@${args.userId}> has not linked a Declan Dollars account.` };
    bets = bets.filter(b => b.bettor === whoName);
  }

  if (bets.length === 0) {
    return {
      error: whoName
        ? `No settled bets for **${whoName}** in ${res.data.league.label}.`
        : `**${res.data.league.label}** — nothing has settled yet.`,
    };
  }

  /*
   * 'time' does no sort at all — the SQL already returns newest-first and breaks ties on id, which is
   * more reliable than re-sorting a nullable settled_at.
   */
  if (args.sort === 'amount') {
    bets.sort((a, b) => b.stakeCents - a.stakeCents);
  } else if (args.sort === 'user') {
    // Grouped by person, biggest first within each, so one manager's week reads as a block.
    bets.sort((a, b) => a.bettor.localeCompare(b.bettor) || b.stakeCents - a.stakeCents);
  }

  const pages = Math.max(1, Math.ceil(bets.length / OPEN_BETS_PAGE_SIZE));
  const page = Math.min(Math.max(1, args.page), pages);
  const rows = bets.slice((page - 1) * OPEN_BETS_PAGE_SIZE, page * OPEN_BETS_PAGE_SIZE);

  const mark = (status: string) =>
    status === 'won' ? 'W' : status === 'lost' ? 'L' : status === 'void' ? '—' : '?';
  const bare = (cents: number) => (cents / 100).toFixed(2);

  const lines = [`${pad('bettor', 12)}${pad('pick', 12)}${padLeft('stake', 8)}${padLeft('net', 8)} `];
  for (const b of rows) {
    lines.push(
      pad(b.bettor, 12)
      + pad(b.pick, 12)
      + padLeft(bare(b.stakeCents), 8)
      + padLeft((b.netCents > 0 ? '+' : '') + bare(b.netCents), 8)
      + ' ' + mark(b.status),
    );
  }

  const net = bets.reduce((n, b) => n + b.netCents, 0);
  const won = bets.filter(b => b.status === 'won').length;
  const lost = bets.filter(b => b.status === 'lost').length;

  return {
    embeds: [{
      title: `${res.data.league.label} — bet history` + (whoName ? ` · ${whoName}` : ''),
      description: ['```', ...lines, '```'].join('\n').slice(0, MAX_BODY),
      color: 0x99aab5,
      footer: {
        text: `sorted by ${args.sort} · ${won}-${lost} · net ${money(net)} · Declan Dollars`,
      },
    }],
    components: [pageRow('bh', args.leagueId, page, pages, args.sort, args.userId)],
  };
}

async function handleOpenBets(i: ChatInputCommandInteraction): Promise<void> {
  const resolved = resolveLeagues(i.guildId!, i.channelId, i.options.getString('league'));
  if ('error' in resolved) {
    await i.editReply(resolved.error);
    return;
  }
  // One league per reply: paging across several at once has no sensible page numbering.
  const out = await renderOpenBets({
    leagueId: resolved[0].leagueId,
    page: Math.max(1, i.options.getInteger('page') ?? 1),
    userId: i.options.getUser('user')?.id ?? null,
  });
  if ('error' in out) {
    await i.editReply(out.error);
    return;
  }
  await i.editReply(out);
}

async function handleBetHistory(i: ChatInputCommandInteraction): Promise<void> {
  const resolved = resolveLeagues(i.guildId!, i.channelId, i.options.getString('league'));
  if ('error' in resolved) {
    await i.editReply(resolved.error);
    return;
  }
  const out = await renderBetHistory({
    leagueId: resolved[0].leagueId,
    page: Math.max(1, i.options.getInteger('page') ?? 1),
    sort: i.options.getString('sort') ?? 'time',
    userId: i.options.getUser('user')?.id ?? null,
  });
  if ('error' in out) {
    await i.editReply(out.error);
    return;
  }
  await i.editReply(out);
}

/**
 * A paging button was clicked.
 *
 * Updates the existing message rather than posting a new one, so a channel does not fill with pages.
 * Anyone may click: these are public league boards, and restricting them to whoever ran the command
 * would be more surprising than sharing them.
 */
export async function handlePageButton(i: ButtonInteraction): Promise<void> {
  if (i.customId === 'noop') {
    await i.deferUpdate();
    return;
  }
  if (i.customId.startsWith('mu:')) {
    await handleMatchupButton(i);
    return;
  }
  if (i.customId.startsWith('lk:')) {
    await handleLuckButton(i);
    return;
  }
  const [kind, leagueId, rawPage, sort, rawUser] = i.customId.split(':');
  if (kind !== 'ob' && kind !== 'bh') return;

  await i.deferUpdate();

  const page = Number(rawPage);
  const userId = rawUser || null;
  const out =
    kind === 'ob'
      ? await renderOpenBets({ leagueId, page, userId })
      : await renderBetHistory({ leagueId, page, sort: sort || 'time', userId });

  if ('error' in out) {
    // Ephemeral, so a transient failure does not overwrite a board other people are reading.
    await i.followUp({ content: out.error, ephemeral: true }).catch(() => undefined);
    return;
  }
  await i.editReply(out).catch(err => console.error('[bot] page update failed', err));
}

/**
 * Expected wins against actual wins.
 *
 * The `league` option accepts ANY Sleeper league id, not only one this guild watches — unlike
 * /balances or /openbets, which are gated on the bindings because they expose money. This is public
 * schedule-and-scores arithmetic, so there is nothing to protect and real use for pointing it at a
 * league the bot knows nothing about.
 */
/**
 * Whose leagues for `all_leagues`, or null when the option is off. `player` or `user` alone also
 * turns it on, since neither means anything to the single-league view.
 */
function overviewWho(i: ChatInputCommandInteraction): { who: OverviewWho; label: string } | null {
  const player = i.options.getString('player')?.trim() || null;
  const user = i.options.getUser('user');
  const all = i.options.getBoolean('all_leagues') ?? false;
  if (player) return { who: { username: player }, label: `**${player}**` };
  if (user) return { who: { discordUserId: user.id }, label: `<@${user.id}>` };
  if (all) return { who: { discordUserId: i.user.id }, label: 'You' };
  return null;
}

/** The site's 404 for an unlinked Discord user, as something the person can act on. */
function overviewError(error: string, label: string, command: string): string {
  if (error === 'not_linked') {
    return label === 'You'
      ? `You are not linked to a Sleeper account, so pass one: \`/${command} all_leagues:true player:<sleeper name>\``
      : `${label} is not linked to a Sleeper account — try their Sleeper name with \`player:\`.`;
  }
  return `Could not total those leagues: ${error}`;
}

async function handleLuckOverview(i: ChatInputCommandInteraction, target: { who: OverviewWho; label: string }): Promise<void> {
  const res = await fetchLuckOverview(target.who);
  if (!res.ok) {
    await i.editReply({ content: overviewError(res.error, target.label, 'luck'), allowedMentions: { parse: [] } });
    return;
  }
  // The card first, like the single-league /luck; the same numbers as text if it cannot be drawn.
  const image = res.data.leagues.length ? await fetchLuckOverviewImage(target.who) : null;
  if (image?.ok) {
    await i.editReply({
      embeds: [overviewImageEmbed(res.data, 'luck', 'luck-all.png')],
      files: [new AttachmentBuilder(image.data, { name: 'luck-all.png' })],
      allowedMentions: { parse: [] },
    });
    return;
  }
  if (image) console.error('[bot] luck overview image failed:', image.error);
  await i.editReply({ embeds: renderLuckOverview(res.data), allowedMentions: { parse: [] } });
}

async function handlePlayoffsOverview(i: ChatInputCommandInteraction, target: { who: OverviewWho; label: string }): Promise<void> {
  const res = await fetchPlayoffsOverview(target.who);
  if (!res.ok) {
    await i.editReply({ content: overviewError(res.error, target.label, 'playoffs'), allowedMentions: { parse: [] } });
    return;
  }
  const image = res.data.leagues.length ? await fetchPlayoffsOverviewImage(target.who) : null;
  if (image?.ok) {
    await i.editReply({
      embeds: [overviewImageEmbed(res.data, 'playoffs', 'playoffs-all.png')],
      files: [new AttachmentBuilder(image.data, { name: 'playoffs-all.png' })],
      allowedMentions: { parse: [] },
    });
    return;
  }
  if (image) console.error('[bot] playoffs overview image failed:', image.error);
  await i.editReply({ embeds: renderPlayoffsOverview(res.data), allowedMentions: { parse: [] } });
}

/**
 * /week — the This Week page in Discord: every matchup a manager has across their leagues, the
 * page's header figures as totals, and who to root for. Two cards, or the same numbers as text if
 * either cannot be drawn. Defaults to the person who ran it, through their linked account.
 */
async function handleWeek(i: ChatInputCommandInteraction): Promise<void> {
  const player = i.options.getString('player')?.trim() || null;
  const user = i.options.getUser('user');
  const week = i.options.getInteger('week');
  const target: { who: OverviewWho; label: string } = player
    ? { who: { username: player }, label: `**${player}**` }
    : user
      ? { who: { discordUserId: user.id }, label: `<@${user.id}>` }
      : { who: { discordUserId: i.user.id }, label: 'You' };

  const res = await fetchWeek(target.who, week);
  if (!res.ok) {
    await i.editReply({ content: overviewError(res.error, target.label, 'week').replace('all_leagues:true ', ''), allowedMentions: { parse: [] } });
    return;
  }
  if (res.data.matchups.length + res.data.eliminations.length === 0) {
    await i.editReply({ content: `No matchups in week ${res.data.week}.`, allowedMentions: { parse: [] } });
    return;
  }

  const [card, rooting] = await Promise.all([
    fetchWeekImage(target.who, week, 'week'),
    fetchWeekImage(target.who, week, 'rooting'),
  ]);
  if (card.ok && rooting.ok) {
    const files = { week: 'week.png', rooting: 'rooting.png' };
    await i.editReply({
      embeds: weekImageEmbeds(res.data, files),
      files: [new AttachmentBuilder(card.data, { name: files.week }), new AttachmentBuilder(rooting.data, { name: files.rooting })],
      allowedMentions: { parse: [] },
    });
    return;
  }
  console.error('[bot] week image failed:', card.ok ? '' : card.error, rooting.ok ? '' : rooting.error);
  await i.editReply({ embeds: renderWeekText(res.data), allowedMentions: { parse: [] } });
}

const PLAYERS = playerIndex as Record<string, IndexPlayer>;

/**
 * /leagues — every league a Sleeper user has this season, each with its id in a code span and the
 * ids again as one copyable block. With `player`, who has him in each. Defaults to the caller,
 * through their linked account, as /week does.
 */
async function handleLeagues(i: ChatInputCommandInteraction): Promise<void> {
  const username = i.options.getString('user')?.trim() || null;
  const rawPlayer = i.options.getString('player')?.trim() || null;
  const season = i.options.getInteger('season');
  const status = (i.options.getString('status') ?? 'all') as StatusFilter;
  const format = (i.options.getString('format') ?? null) as FormatFilter | null;

  const playerId = rawPlayer ? resolvePlayer(PLAYERS, rawPlayer) : null;
  if (rawPlayer && !playerId) {
    await i.editReply({ content: `No player called “${rawPlayer}” — pick one from the list as you type.`, allowedMentions: { parse: [] } });
    return;
  }
  const who: OverviewWho = username ? { username } : { discordUserId: i.user.id };
  const res = await fetchLeagues(who, { season, playerId });
  if (!res.ok) {
    await i.editReply({
      content: res.error === 'not_linked'
        ? 'You are not linked to a Sleeper account, so pass one: `/leagues user:<sleeper name>`'
        : `Could not list those leagues: ${res.error}`,
      allowedMentions: { parse: [] },
    });
    return;
  }
  const [first, ...rest] = messages(renderLeagues(res.data, { status, format }));
  await i.editReply({ embeds: first, allowedMentions: { parse: [] } });
  for (const embeds of rest) await i.followUp({ embeds, allowedMentions: { parse: [] } });
}

/**
 * Autocomplete data for /history, briefly cached: autocomplete must answer within three seconds and
 * fires on every keystroke, and neither a manager's leagues nor a league's managers move in minutes.
 */
const historyLeagueCache = new Map<string, { at: number; leagues: HistoryLeague[] }>();
const historyManagerCache = new Map<string, { at: number; managers: HistoryManager[] }>();
const historyOpponentCache = new Map<string, { at: number; opponents: HistoryOpponent[] }>();
const HISTORY_CACHE_MS = 10 * 60_000;

function remembered<T>(cache: Map<string, { at: number } & T>, key: string, value: T): void {
  cache.set(key, { at: Date.now(), ...value });
  while (cache.size > 200) cache.delete(cache.keys().next().value as string);
}

async function historyLeaguesFor(who: OverviewWho): Promise<HistoryLeague[] | null> {
  const key = 'username' in who ? `u:${who.username.toLowerCase()}` : `d:${who.discordUserId}`;
  const hit = historyLeagueCache.get(key);
  if (hit && Date.now() - hit.at < HISTORY_CACHE_MS) return hit.leagues;
  const res = await fetchHistoryLeagues(who);
  if (!res.ok) return res.status === 404 ? null : hit?.leagues ?? [];
  remembered(historyLeagueCache, key, { leagues: res.data.leagues });
  return res.data.leagues;
}

async function historyManagersFor(leagueId: string): Promise<HistoryManager[]> {
  const hit = historyManagerCache.get(leagueId);
  if (hit && Date.now() - hit.at < HISTORY_CACHE_MS) return hit.managers;
  const res = await fetchHistoryManagers(leagueId);
  if (!res.ok) return hit?.managers ?? [];
  remembered(historyManagerCache, leagueId, { managers: res.data.managers });
  return res.data.managers;
}

async function historyOpponentsFor(who: OverviewWho): Promise<HistoryOpponent[]> {
  const key = 'username' in who ? `u:${who.username.toLowerCase()}` : `d:${who.discordUserId}`;
  const hit = historyOpponentCache.get(key);
  if (hit && Date.now() - hit.at < HISTORY_CACHE_MS) return hit.opponents;
  const res = await fetchHistoryOpponents(who);
  if (!res.ok) return hit?.opponents ?? [];
  remembered(historyOpponentCache, key, { opponents: res.data.opponents });
  return res.data.opponents;
}

const historyWho = (username: string | null, discordUserId: string): OverviewWho =>
  username ? { username } : { discordUserId };

/** A typed `league:` for /history: an id, or one of the caller's leagues by name. */
async function historyLeague(typed: string, who: OverviewWho): Promise<{ leagueId: string } | { error: string }> {
  if (/^\d{6,25}$/.test(typed)) return { leagueId: typed };
  const mine = (await historyLeaguesFor(who)) ?? [];
  const q = typed.toLowerCase();
  const exact = mine.filter(l => l.name.toLowerCase() === q);
  const matches = exact.length ? exact : mine.filter(l => l.name.toLowerCase().includes(q));
  if (matches.length === 1) return { leagueId: matches[0].leagueId };
  return {
    error: matches.length === 0
      ? `None of your leagues is called “${typed}”. Pick one from the list as you type, or pass a league id.`
      : `Pick one with \`league:\` — ${matches.slice(0, 8).map(l => l.name).join(', ')}`,
  };
}

/** The league this channel watches (or, as for /luck, the server's first), or null in a DM or an unwatched server. */
function historyChannelLeague(guildId: string | null, channelId: string | null): string | null {
  if (!guildId) return null;
  const resolved = resolveLeagues(guildId, channelId, null);
  return 'error' in resolved ? null : resolved[0].leagueId;
}

async function autocompleteHistory(i: AutocompleteInteraction): Promise<void> {
  const focused = i.options.getFocused(true);
  const who = historyWho(i.options.getString('user')?.trim() || null, i.user.id);
  if (focused.name === 'league') {
    const leagues = (await historyLeaguesFor(who).catch(() => null)) ?? [];
    await i.respond(leagueChoices(leagues, String(focused.value)));
    return;
  }
  if (focused.name === 'opponent') {
    // The same order as the command itself, so the list offered is the league the answer will be about.
    const typedLeague = i.options.getString('league')?.trim() || null;
    const channelLeague = historyChannelLeague(i.guildId, i.channelId);
    const plan = planHistory({
      league: !!typedLeague, allLeagues: i.options.getBoolean('all_leagues') ?? false, opponent: true, view: null, channelLeague: !!channelLeague,
    });
    if (plan.scope === 'every') {
      // Across every league, so offer the caller's recent league-mates.
      const opponents = await historyOpponentsFor(who).catch(() => []);
      await i.respond(opponentChoices(opponents, String(focused.value)));
      return;
    }
    const league = typedLeague ? await historyLeague(typedLeague, who).catch(() => null) : { leagueId: channelLeague! };
    const managers = league && 'leagueId' in league ? await historyManagersFor(league.leagueId).catch(() => []) : [];
    await i.respond(managerChoices(managers, String(focused.value)));
    return;
  }
  await i.respond([]);
}

/** A cold cross-league view reads every season of every league: say so if it is taking a while. */
const HISTORY_SLOW_MS = 4000;

/**
 * /history — all time, as a card. Which league, in order (planHistory):
 *
 * 1. `league:` — that league, even with `all_leagues:true` (the reply says so).
 * 2. `all_leagues:true` — every league. Alone, the caller's whole Sleeper career and who they have
 *    met most; with an opponent, the two of them in every league they both had a team in.
 * 3. The channel's league: its head-to-head grid, one rivalry, the champions or a career (`view:`).
 * 4. Neither, as in a DM: every league, with a line saying why and how to pick one.
 *
 * Any league id works, as for /luck: it is public Sleeper data. The caller defaults to their linked
 * account, as /week does; `user` makes it anyone, so two other people's rivalry works too.
 */
async function handleHistory(i: ChatInputCommandInteraction): Promise<void> {
  const username = i.options.getString('user')?.trim() || null;
  const opponent = i.options.getString('opponent')?.trim() || null;
  const typedLeague = i.options.getString('league')?.trim() || null;
  const picked = i.options.getString('view') as HistoryPick | null;
  const who = historyWho(username, i.user.id);
  const channelLeague = historyChannelLeague(i.guildId, i.channelId);
  const plan = planHistory({
    league: !!typedLeague, allLeagues: i.options.getBoolean('all_leagues') ?? false, opponent: !!opponent, view: picked, channelLeague: !!channelLeague,
  });
  const { view } = plan;
  const everyLeague = plan.scope === 'every';
  const note = plan.notes.join('\n');

  let leagueId = '';
  if (plan.scope === 'typed') {
    const league = await historyLeague(typedLeague!, who);
    if ('error' in league) {
      await i.editReply({ content: league.error, allowedMentions: { parse: [] } });
      return;
    }
    leagueId = league.leagueId;
  } else if (plan.scope === 'channel') {
    leagueId = channelLeague!;
  }

  let interim: Promise<unknown> | null = null;
  const slow = everyLeague
    ? setTimeout(() => {
      const reading = 'Reading every season of every league — the first time takes a minute or two…';
      interim = i.editReply({ content: note ? `${note}\n${reading}` : reading, allowedMentions: { parse: [] } }).catch(() => null);
    }, HISTORY_SLOW_MS)
    : null;
  const res = await fetchLeagueHistory(leagueId, view, who, opponent);
  if (slow) clearTimeout(slow);
  // The interim message must land before the answer, or it would overwrite it.
  if (interim) await interim;
  if (!res.ok) {
    await i.editReply({
      content: res.error === 'not_linked'
        ? 'You are not linked to a Sleeper account, so pass one: `/history user:<sleeper name>`'
        : [note, `No history for that: ${res.error}`].filter(Boolean).join('\n'),
      allowedMentions: { parse: [] },
    });
    return;
  }
  const name = `history-${view}.png`;
  const image = await fetchLeagueHistoryImage(leagueId, view, who, opponent);
  if (image.ok) {
    // A plain attachment, not an embed's image: Discord draws it at up to about 550×350 rather
    // than 400×300, and these cards are dense. The title and summary go above it as text.
    await i.editReply({ content: historyCaption(res.data, note), embeds: [], files: [new AttachmentBuilder(image.data, { name })], allowedMentions: { parse: [] } });
    return;
  }
  console.error('[bot] history image failed:', image.error);
  await i.editReply({ content: note, embeds: [renderHistoryText(res.data)], allowedMentions: { parse: [] } });
}

async function handleLuck(i: ChatInputCommandInteraction): Promise<void> {
  const overview = overviewWho(i);
  if (overview) return handleLuckOverview(i, overview);
  const explicit = i.options.getString('league')?.trim();
  let leagueId = explicit ?? null;

  if (!leagueId) {
    const resolved = resolveLeagues(i.guildId!, i.channelId, null);
    if ('error' in resolved) {
      await i.editReply(`${resolved.error}\nOr pass a league id: \`/luck league:<id>\``);
      return;
    }
    leagueId = resolved[0].leagueId;
  }

  const res = await fetchLuck(leagueId);
  if (!res.ok) {
    // 422 is the site saying the question does not apply (a guillotine has no wins), not a failure.
    await i.editReply(res.status === 422 ? res.error : `Could not analyse that league: ${res.error}`);
    return;
  }
  const { teams, weeksCounted, league } = res.data;
  if (teams.length === 0 || weeksCounted === 0) {
    await i.editReply(`**${league.name}** — no completed weeks to analyse yet.`);
    return;
  }

  // Expected wins first; the buttons on the reply switch to luckiest-first and back.
  await i.editReply(await luckMessage(res.data, 'xw'));
}

type LuckMessage = {
  embeds: APIEmbed[];
  components: ActionRowBuilder<ButtonBuilder>[];
  files: AttachmentBuilder[];
  /** Always set, so a sort click replaces the previous picture rather than stacking another. */
  attachments: [];
  allowedMentions: { parse: [] };
};

/**
 * The chart (luckImage.tsx on the site) in the given order, with the sort buttons. If the chart
 * cannot be drawn, the text table stands in, in the same order, and the buttons still work.
 */
async function luckMessage(data: LuckResponse, sort: LuckSort): Promise<LuckMessage> {
  const leagueId = data.league.leagueId;
  const components = [luckButtons(leagueId, sort)];
  const image = await fetchLuckImage(leagueId, sort);
  if (image.ok) {
    return {
      embeds: [luckImageEmbed(data, 'luck.png')],
      files: [new AttachmentBuilder(image.data, { name: 'luck.png' })],
      components, attachments: [], allowedMentions: { parse: [] },
    };
  }
  console.error('[bot] luck image failed:', image.error);
  return {
    embeds: [renderLuckText(data, sort)],
    files: [],
    components, attachments: [], allowedMentions: { parse: [] },
  };
}

/**
 * A /luck sort button. Re-fetches rather than reordering what is on screen, so a click after a week
 * completes shows the new standings — every click doubles as a refresh, as with /matchup.
 */
async function handleLuckButton(i: ButtonInteraction): Promise<void> {
  const parsed = parseLuckButtonId(i.customId);
  if (!parsed) return;
  await i.deferUpdate();
  const res = await fetchLuck(parsed.leagueId);
  if (!res.ok || res.data.teams.length === 0 || res.data.weeksCounted === 0) {
    await i
      .followUp({ content: `Could not refresh that table${res.ok ? '' : `: ${res.error}`}`, ephemeral: true })
      .catch(() => undefined);
    return;
  }
  await i.editReply(await luckMessage(res.data, parsed.sort)).catch(err => console.error('[bot] luck update failed', err));
}

/**
 * The schedule-swap matrix: what each manager's record would be with every other manager's
 * schedule. Like /luck, `league` accepts any Sleeper league id — public schedule-and-scores data.
 * The matrix is a picture (scheduleImage.tsx on the site); if it cannot be drawn, the kindness
 * ranking and each manager's best and worst schedule stand in as text.
 */
async function handleSchedules(i: ChatInputCommandInteraction): Promise<void> {
  let leagueId = i.options.getString('league')?.trim() || null;
  const season = i.options.getInteger('season');
  if (!leagueId) {
    const resolved = resolveLeagues(i.guildId!, i.channelId, null);
    if ('error' in resolved) {
      await i.editReply(`${resolved.error}\nOr pass a league id: \`/schedules league:<id>\``);
      return;
    }
    leagueId = resolved[0].leagueId;
  }

  const seasonText = season ? String(season) : null;
  const res = await fetchScheduleSwap(leagueId, seasonText);
  if (!res.ok) {
    // 422: the question does not apply (a guillotine has no schedule), which is an answer, not a failure.
    await i.editReply(res.status === 422 ? res.error : `Could not build the schedule swap: ${res.error}`);
    return;
  }
  // The league id the site resolved, which for a past season is that season's own league.
  const image = await fetchScheduleImage(res.data.league.leagueId);
  if (image.ok) {
    await i.editReply({
      embeds: [scheduleImageEmbed(res.data, 'schedules.png')],
      files: [new AttachmentBuilder(image.data, { name: 'schedules.png' })],
      allowedMentions: { parse: [] },
    });
    return;
  }
  console.error('[bot] schedules image failed:', image.error);
  await i.editReply({
    embeds: [renderScheduleText(res.data), renderSchedulePercentileText(res.data)],
    allowedMentions: { parse: [] },
  });
}

/**
 * Playoff odds: the chance of reaching every round, best chance first. Like /luck, `league`
 * accepts any Sleeper league id. The card is playoffsImage.tsx on the site; if it cannot be drawn,
 * the same numbers stand in as a text table.
 */
async function handlePlayoffs(i: ChatInputCommandInteraction): Promise<void> {
  const overview = overviewWho(i);
  if (overview) return handlePlayoffsOverview(i, overview);
  let leagueId = i.options.getString('league')?.trim() || null;
  if (!leagueId) {
    const resolved = resolveLeagues(i.guildId!, i.channelId, null);
    if ('error' in resolved) {
      await i.editReply(`${resolved.error}\nOr pass a league id: \`/playoffs league:<id>\``);
      return;
    }
    leagueId = resolved[0].leagueId;
  }

  const res = await fetchPlayoffs(leagueId);
  if (!res.ok) {
    await i.editReply(`No playoff odds for that league: ${res.error}`);
    return;
  }
  const image = await fetchPlayoffsImage(leagueId);
  if (image.ok) {
    await i.editReply({
      embeds: [playoffsImageEmbed(res.data, 'playoffs.png')],
      files: [new AttachmentBuilder(image.data, { name: 'playoffs.png' })],
      allowedMentions: { parse: [] },
    });
    return;
  }
  console.error('[bot] playoffs image failed:', image.error);
  await i.editReply({ embeds: [renderPlayoffsText(res.data)], allowedMentions: { parse: [] } });
}

/**
 * The caller's guillotine leagues, chopped or not, briefly cached: autocomplete must answer within
 * three seconds and fires on every keystroke, and a season's league list barely changes.
 */
const chopLeagueCache = new Map<string, { at: number; leagues: { leagueId: string; name: string }[] }>();

async function chopLeaguesFor(discordUserId: string): Promise<{ leagueId: string; name: string }[] | null> {
  const hit = chopLeagueCache.get(discordUserId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.leagues;
  const res = await fetchChopLeagues(discordUserId);
  if (!res.ok) return res.status === 404 ? null : hit?.leagues ?? [];
  chopLeagueCache.set(discordUserId, { at: Date.now(), leagues: res.data.leagues });
  while (chopLeagueCache.size > 200) chopLeagueCache.delete(chopLeagueCache.keys().next().value as string);
  return res.data.leagues;
}

async function autocompleteChopLeagues(i: AutocompleteInteraction): Promise<void> {
  const typed = i.options.getFocused().toLowerCase();
  const leagues = (await chopLeaguesFor(i.user.id).catch(() => null)) ?? [];
  await i.respond(leagues
    .filter(l => !typed || l.name.toLowerCase().includes(typed))
    .slice(0, 25)
    .map(l => ({ name: l.name.slice(0, 100), value: l.leagueId })));
}

/**
 * /chop — one guillotine league's chop line: every roster still in, most likely chop first, live.
 * League-level, so it answers the same whether the caller is alive, chopped, or not in it at all;
 * the caller's row is marked when they are linked. Without `league`, their only guillotine league.
 */
async function handleChop(i: ChatInputCommandInteraction): Promise<void> {
  const typed = i.options.getString('league')?.trim() || null;
  const week = i.options.getInteger('week');
  let leagueId = typed && /^\d{6,25}$/.test(typed) ? typed : null;
  if (!leagueId) {
    const mine = await chopLeaguesFor(i.user.id);
    if (mine === null) {
      await i.editReply('You are not linked to a Sleeper account, so pass a league id: `/chop league:<id>`');
      return;
    }
    const matches = typed ? mine.filter(l => l.name.toLowerCase().includes(typed.toLowerCase())) : mine;
    if (matches.length !== 1) {
      await i.editReply(matches.length === 0
        ? (typed ? `None of your guillotine leagues is called “${typed}”.` : 'You are not in a guillotine league this season.')
        : `Pick one with \`league:\` — ${matches.map(l => l.name).join(', ')}`);
      return;
    }
    leagueId = matches[0].leagueId;
  }

  const res = await fetchChop(leagueId, i.user.id, week);
  if (!res.ok) {
    await i.editReply(`No chop odds for that league: ${res.error}`);
    return;
  }
  const image = await fetchChopImage(leagueId, i.user.id, week);
  if (image.ok) {
    await i.editReply({
      embeds: [chopImageEmbed(res.data, 'chop.png')],
      files: [new AttachmentBuilder(image.data, { name: 'chop.png' })],
      allowedMentions: { parse: [] },
    });
    return;
  }
  console.error('[bot] chop image failed:', image.error);
  await i.editReply({ embeds: [renderChopText(res.data)], allowedMentions: { parse: [] } });
}

async function handleWebsite(i: ChatInputCommandInteraction): Promise<void> {
  const base = (process.env.SITE_URL ?? 'https://fantasyfootball.edgecdec.com').replace(/\/$/, '');
  const resolved = resolveLeagues(i.guildId!, i.channelId, null);

  if ('error' in resolved) {
    // No bindings at all: the bare page is still useful, so link it rather than refusing.
    await i.editReply(`**Declan Dollars** — ${base}/betting`);
    return;
  }

  if (resolved.length === 1) {
    const league = resolved[0];
    await i.editReply(
      `**${league.leagueName ?? 'Declan Dollars'}** — ${base}/betting/${league.leagueId}`,
    );
    return;
  }

  const lines = resolved.map(
    l => `**${l.leagueName ?? l.leagueId}** — ${base}/betting/${l.leagueId}`,
  );
  await i.editReply(lines.join('\n').slice(0, MAX_BODY));
}

async function handleWatching(i: ChatInputCommandInteraction): Promise<void> {
  const subs = subscriptionsForGuild(i.guildId!);
  if (subs.length === 0) {
    await i.editReply('Not watching any leagues. An admin can run `/admin watch`.');
    return;
  }
  const lines = subs.map(s => {
    const pings = Object.entries(s.pingRoles);
    return `<#${s.channelId}> ← \`${s.leagueId}\`${s.leagueName ? ` (${s.leagueName})` : ''}`
      + `\n   types: ${s.eventTypes.join(', ')}`
      + `${s.includeFailed ? ' · incl. failed' : ''}${s.minFaab ? ` · min $${s.minFaab}` : ''}`
      // Shown here as well as in /admin pings, because "why did nobody get pinged" is answered by
      // seeing at a glance that nothing is configured.
      + (pings.length
        ? `\n   pings: ${pings.map(([t, r]) => `${t} → <@&${r}>`).join(', ')}`
        : '\n   pings: none');
  });
  await i.editReply(lines.join('\n').slice(0, MAX_BODY));
}

/** Best-effort league name, so a binding reads as a league rather than an 19-digit id. */
async function leagueNameOf(leagueId: string): Promise<string | null> {
  try {
    const res = await fetch(`https://api.sleeper.app/v1/league/${leagueId}`);
    if (!res.ok) return null;
    const body = (await res.json()) as { name?: string } | null;
    return body?.name ?? null;
  } catch {
    return null;
  }
}

async function handleAdmin(i: ChatInputCommandInteraction): Promise<void> {
  const member = i.member;
  const perms =
    member && typeof member.permissions !== 'string' ? member.permissions.bitfield : null;
  if (!canAdminGuild(i.user.id, perms)) {
    await i.editReply(adminRefusalReason());
    return;
  }

  const sub = i.options.getSubcommand();
  const guildId = i.guildId!;

  if (sub === 'watch') {
    const leagueId = i.options.getString('league', true).trim();
    const channel = (i.options.getChannel('channel') ?? i.channel) as TextBasedChannel | null;
    if (!channel || !('id' in channel)) {
      await i.editReply('Pick a text channel.');
      return;
    }
    const name = await leagueNameOf(leagueId);
    if (!name) {
      // A typo'd league id would otherwise bind silently and simply never post anything.
      await i.editReply(`Sleeper does not know league \`${leagueId}\`. Check the id.`);
      return;
    }
    /*
     * Verify the bot can actually POST there before claiming success.
     *
     * A channel-level permission override denying View Channel or Send Messages produces a binding
     * that looks fine and silently never posts. That happened: a league was bound to a channel the
     * bot could not see, and the only symptom was "it printed in one server but not another".
     * Checking here turns a mystery into a sentence.
     */
    const me = i.guild?.members.me;
    // permissionsFor only exists on a GUILD channel; a DM has no overrides to consult.
    const perms =
      me && 'permissionsFor' in channel ? channel.permissionsFor(me) : null;
    const canPost = perms?.has('ViewChannel') && perms?.has('SendMessages');
    const canEmbed = perms?.has('EmbedLinks');

    const created = watchLeague({ guildId, channelId: channel.id, leagueId, leagueName: name });
    await i.editReply(
      `Watching **${name}** in <#${created.channelId}>.\nTypes: ${created.eventTypes.join(', ')}`
      + `\nFailed waiver claims are hidden — \`/admin failed\` to change that.`
      + (canPost
        ? canEmbed
          ? ''
          : `\n\n⚠️ I can post there but lack **Embed Links**, so messages will be plain text.`
        : `\n\n⚠️ **I cannot post in <#${created.channelId}>.** The binding is saved, but nothing will`
          + ` appear until I have **View Channel** and **Send Messages** there — check the channel's`
          + ` permission overrides, not just the server-wide role.`),
    );
    return;
  }

  if (sub === 'unwatch') {
    const leagueId = i.options.getString('league', true).trim();
    await i.editReply(
      unwatchLeague(guildId, leagueId)
        ? `Stopped watching \`${leagueId}\`.`
        : `This server was not watching \`${leagueId}\`.`,
    );
    return;
  }

  if (sub === 'events') {
    const leagueId = i.options.getString('league', true).trim();
    const types = parseTypes(i.options.getString('types', true));
    if (!types) {
      await i.editReply(`Unknown type. Valid: ${TRANSACTION_TYPES.join(', ')} — or \`all\`.`);
      return;
    }
    await i.editReply(
      setEventTypes(guildId, leagueId, types)
        ? `\`${leagueId}\` now posts: ${types.join(', ')}`
        : `This server is not watching \`${leagueId}\`.`,
    );
    return;
  }

  if (sub === 'failed') {
    const leagueId = i.options.getString('league', true).trim();
    const include = i.options.getBoolean('include', true);
    await i.editReply(
      setIncludeFailed(guildId, leagueId, include)
        ? `Failed waiver claims are now ${include ? 'shown' : 'hidden'} for \`${leagueId}\`.`
        : `This server is not watching \`${leagueId}\`.`,
    );
    return;
  }

  if (sub === 'minfaab') {
    const leagueId = i.options.getString('league', true).trim();
    const amount = i.options.getInteger('amount', true);
    await i.editReply(
      setMinFaab(guildId, leagueId, amount)
        ? `Hiding waiver claims under $${Math.max(0, amount)} for \`${leagueId}\`.`
        : `This server is not watching \`${leagueId}\`.`,
    );
    return;
  }

  if (sub === 'pingrole') {
    const leagueId = i.options.getString('league', true).trim();
    const type = i.options.getString('type', true) as TransactionType;
    // A role OPTION, so Discord shows a picker of roles that already exist in the server. The bot
    // never creates or manages roles — it only mentions the one it is pointed at.
    const role = i.options.getRole('role');

    if (!setPingRole(guildId, leagueId, type, role?.id ?? null)) {
      await i.editReply(`This server is not watching \`${leagueId}\`.`);
      return;
    }
    if (!role) {
      await i.editReply(`No longer pinging anyone for **${type}**.`);
      return;
    }

    /*
     * Warn when the ping would post but not notify. Discord only delivers a role mention from a bot
     * if the role is mentionable or the bot holds Mention Everyone, and our invite deliberately does
     * not include that permission. A ping that silently fails to notify is worse than no ping,
     * because nobody finds out until they miss a trade.
     */
    const mentionable = 'mentionable' in role ? Boolean(role.mentionable) : false;
    const botCanMentionAll = i.guild?.members.me?.permissions.has('MentionEveryone') ?? false;
    const willNotify = mentionable || botCanMentionAll;

    await i.editReply(
      `Pinging <@&${role.id}> for **${type}** in \`${leagueId}\`.`
      + (willNotify
        ? ''
        : `\n\n⚠️ That role is **not mentionable**, so the mention will appear but nobody will be`
          + ` notified. Either tick *Allow anyone to @mention this role* in the role settings, or`
          + ` give me the *Mention @everyone, @here and All Roles* permission.`)
      + (type === 'free_agent' || type === 'waiver'
        ? `\n\nNote: that type fired ~34 times per league-week in real data. Expect a lot of pings.`
        : ''),
    );
    return;
  }

  if (sub === 'pings') {
    const leagueId = i.options.getString('league', true).trim();
    const existing = subscription(guildId, leagueId);
    if (!existing) {
      await i.editReply(`This server is not watching \`${leagueId}\`.`);
      return;
    }
    const entries = Object.entries(existing.pingRoles);
    await i.editReply(
      entries.length === 0
        ? `No roles are pinged for \`${leagueId}\`. Suggested: ${SUGGESTED_PING_TYPES.join(', ')}.`
        : `**Pings for \`${leagueId}\`**\n`
          + entries.map(([t, r]) => `${t} → <@&${r}>`).join('\n'),
    );
    return;
  }

  if (sub === 'link') {
    const user = i.options.getUser('user', true);
    const username = i.options.getString('username', true);
    const res = await adminLink({ discordUserId: user.id, username });
    await i.editReply(
      res.ok
        ? `Linked <@${user.id}> to **${res.data.linked?.displayName ?? username}**.`
        : `Could not link: ${res.error}`,
    );
    return;
  }

  if (sub === 'unlink') {
    const user = i.options.getUser('user', true);
    const res = await adminLink({ discordUserId: user.id, unlink: true });
    await i.editReply(res.ok ? `Unlinked <@${user.id}>.` : `Could not unlink: ${res.error}`);
    return;
  }

  if (sub === 'whois') {
    const user = i.options.getUser('user', true);
    const res = await adminWhois(user.id);
    if (!res.ok) {
      await i.editReply(`Could not look up: ${res.error}`);
      return;
    }
    await i.editReply(
      res.data.linked
        ? `<@${user.id}> is **${res.data.linked.displayName}** (\`${res.data.linked.username}\`).`
        : `<@${user.id}> is not linked.`,
    );
    return;
  }

  await i.editReply('Unknown subcommand.');
}

/**
 * Autocomplete for /bet, offering one entry per SIDE of each open market.
 *
 * Five matchups become ten choices — "edgecdec (-138) vs bingocss" — with the market id and side
 * encoded in the value. That is the whole reason this is an autocomplete rather than two options: a
 * side option would have to say "a" or "b", which means nothing to anybody, and a separate market
 * option would let someone pick a market and a side that do not go together.
 *
 * Only OPEN markets are offered. A closed one would be refused by placeWager anyway, but offering it
 * invites the refusal rather than preventing it.
 */
export async function handleAutocomplete(i: AutocompleteInteraction): Promise<void> {
  if (i.commandName === 'chop') {
    await autocompleteChopLeagues(i);
    return;
  }
  if (i.commandName === 'leagues') {
    // Answered from the player index the bot already holds: no site call inside the 3s window.
    await i.respond(searchPlayers(PLAYERS, i.options.getFocused()).map(p => ({ name: p.label, value: p.id })));
    return;
  }
  if (i.commandName === 'matchup' && i.guildId) {
    await autocompleteManagers(i);
    return;
  }
  if (i.commandName === 'history') {
    await autocompleteHistory(i);
    return;
  }
  if (i.commandName !== 'bet' || !i.guildId) {
    await i.respond([]);
    return;
  }

  const leagues = resolveLeagues(i.guildId, i.channelId, null);
  if ('error' in leagues) {
    await i.respond([]);
    return;
  }

  const typed = i.options.getFocused().toLowerCase();
  const choices: { name: string; value: string }[] = [];

  for (const league of leagues) {
    const res = await fetchMarkets(league.leagueId);
    if (!res.ok) continue;
    for (const m of res.data.markets) {
      if (m.status !== 'open') continue;
      const a = m.nameA ?? 'A';
      const b = m.nameB ?? 'B';
      for (const [side, mine, theirs, price] of [
        ['a', a, b, m.priceA],
        ['b', b, a, m.priceB],
      ] as const) {
        const label = `${mine} (${americanOdds(price)}) vs ${theirs}`;
        if (typed && !label.toLowerCase().includes(typed)) continue;
        // Discord caps a choice name at 100 characters and allows 25 choices.
        choices.push({ name: label.slice(0, 100), value: `${m.marketId}:${side}` });
      }
    }
  }

  await i.respond(choices.slice(0, 25));
}

async function handleBet(i: ChatInputCommandInteraction): Promise<void> {
  const pick = i.options.getString('pick', true);
  const dollars = i.options.getNumber('amount', true);

  const [marketId, side] = pick.split(':');
  if (!marketId || (side !== 'a' && side !== 'b')) {
    // Someone typed free text instead of choosing from the list.
    await i.editReply('Pick one of the suggested options rather than typing your own.');
    return;
  }

  /*
   * Rounded to whole cents HERE, before it leaves the bot. Discord hands back a float, and
   * 12.50 * 100 is 1250.0000000000002 in binary floating point — passing that on would either be
   * rejected by the route's integer check or, worse, silently become a fractional cent in a ledger
   * where everything else is an integer.
   */
  const stakeCents = Math.round(dollars * 100);

  const res = await placeBet({ discordUserId: i.user.id, marketId, side, stakeCents });
  if (!res.ok) {
    await i.editReply(
      res.status === 404 && res.error === 'not_linked'
        ? 'You have not linked a Declan Dollars account yet — ask an admin to run `/admin link`.'
        : `❌ ${res.error}`,
    );
    return;
  }

  const { toWinCents, balanceCents } = res.data;
  await i.editReply(
    `✅ **${money(stakeCents)}** on your pick to win **${money(toWinCents)}**.`
    + `\nBankroll now ${money(balanceCents)}.`,
  );
}

export async function handleInteraction(i: ChatInputCommandInteraction): Promise<void> {
  if (!i.guildId) {
    await i.reply({ content: 'Use these commands in a server, not a DM.', ephemeral: true });
    return;
  }

  /*
   * Deferred immediately. Discord kills an interaction that is not answered within three seconds,
   * and several of these make two network calls (site plus Sleeper). Ephemeral for personal money
   * so a channel does not fill with other people's balances.
   */
  /*
   * A placed bet replies privately. The public announcement is the outbox's job, so posting here as
   * well would double up — and a REFUSAL ("stake exceeds your balance") should never be public.
   */
  const personal =
    i.commandName === 'balance' || i.commandName === 'slips' || i.commandName === 'bet';
  await i.deferReply({ ephemeral: personal || i.commandName === 'admin' });

  try {
    switch (i.commandName) {
      case 'balances': return await handleBalances(i);
      case 'balance': return await handleBalance(i);
      case 'slips': return await handleSlips(i);
      case 'markets': return await handleMarkets(i);
      case 'bet': return await handleBet(i);
      case 'standings': return await handleStandings(i);
      case 'website': return await handleWebsite(i);
      case 'luck': return await handleLuck(i);
      case 'schedules': return await handleSchedules(i);
      case 'playoffs': return await handlePlayoffs(i);
      case 'chop': return await handleChop(i);
      case 'week': return await handleWeek(i);
      case 'leagues': return await handleLeagues(i);
      case 'history': return await handleHistory(i);
      case 'matchup': return await handleMatchup(i);
      case 'openbets': return await handleOpenBets(i);
      case 'bethistory': return await handleBetHistory(i);
      case 'watching': return await handleWatching(i);
      case 'admin': return await handleAdmin(i);
      default:
        await i.editReply('Unknown command.');
    }
  } catch (err) {
    // An unhandled rejection here would leave the user staring at "thinking…" forever.
    console.error('[bot] command failed', i.commandName, err);
    await i
      .editReply(`Something broke running that: ${err instanceof Error ? err.message : 'unknown'}`)
      .catch(() => undefined);
  }
}

/**
 * /matchup — one manager's matchup, scoreboard first, breakdown behind a button.
 *
 * Like /luck, `league` accepts ANY Sleeper league id: a matchup is public Sleeper data with no money
 * in it. Without one, every league this channel watches is tried and each league the player is in
 * gets its own message, so someone in two watched leagues sees both rather than whichever was first.
 *
 * Who it is about, in order: an @mention (resolved through the Declan Dollars link), a Sleeper name,
 * or — with no player given — the person who ran it, if they are linked.
 */
const MAX_MATCHUP_LEAGUES = 4;

async function handleMatchup(i: ChatInputCommandInteraction): Promise<void> {
  const raw = i.options.getString('player')?.trim() || null;
  const explicitLeague = i.options.getString('league')?.trim() || null;
  const week = i.options.getInteger('week') ?? undefined;

  // The user option first; a string that is a raw `<@123>` mention takes the same linked path.
  const mention = i.options.getUser('user')?.id ?? raw?.match(/^<@!?(\d+)>$/)?.[1] ?? null;
  const who = mention
    ? { discordUserId: mention }
    : raw
      ? { player: raw }
      : { discordUserId: i.user.id };

  let leagueIds: string[];
  if (explicitLeague) {
    leagueIds = [explicitLeague];
  } else {
    const resolved = resolveLeagues(i.guildId!, i.channelId, null);
    if ('error' in resolved) {
      await i.editReply(`${resolved.error}\nOr pass a league id: \`/matchup league:<id>\``);
      return;
    }
    leagueIds = resolved.map(l => l.leagueId);
  }

  const found: (Extract<MatchupResponse, { headToHead: true }> | SurvivalMatchup)[] = [];
  const noOpponent: string[] = [];
  let lastError: string | null = null;
  for (const leagueId of leagueIds) {
    if (found.length >= MAX_MATCHUP_LEAGUES) break;
    const res = await fetchMatchup({ leagueId, week, ...who });
    if (!res.ok) {
      // Not in this league is the expected miss when trying every league in the channel.
      if (res.error !== 'not_in_league') lastError = res.error;
      continue;
    }
    if (res.data.headToHead) found.push(res.data);
    // Guillotine / chopped: no opponent, so the distance to the chop stands in for the matchup.
    else if (res.data.survival) found.push({ ...res.data, survival: res.data.survival });
    else noOpponent.push(res.data.league.name);
  }

  if (found.length === 0) {
    const subject = mention ? `<@${mention}>` : raw ? `**${raw}**` : 'You';
    const message = noOpponent.length
      ? `${subject} ${raw || mention ? 'has' : 'have'} no head-to-head opponent this week in ${noOpponent.join(', ')} — that format has no matchups.`
      : lastError
        ? `Could not load that matchup: ${lastError}`
        : !raw && !mention
          ? 'You are not linked to a Sleeper account, so pass a player: `/matchup player:<name>`.'
          : `${subject} is not in ${explicitLeague ? 'that league' : 'any league this channel watches'}.`
            + (mention ? ' (An @mention only works for linked accounts — try their Sleeper name.)' : '');
    await i.editReply({ content: message, allowedMentions: { parse: [] } });
    return;
  }

  const message = (m: (typeof found)[number]) =>
    m.headToHead ? matchupMessage(m, 'sum') : Promise.resolve(survivalMessage(m));
  const [first, ...rest] = found;
  await i.editReply(await message(first));
  for (const m of rest) {
    await i.followUp(await message(m)).catch(err => console.error('[bot] matchup followUp failed', err));
  }
}

/**
 * A guillotine week as a text embed. No buttons: the per-slot views compare two lineups, and here
 * there is only one.
 */
function survivalMessage(m: SurvivalMatchup): MatchupMessage {
  return { embeds: [renderSurvival(m)], components: [], files: [], attachments: [], allowedMentions: { parse: [] } };
}

type MatchupMessage = {
  embeds: APIEmbed[];
  components: ActionRowBuilder<ButtonBuilder>[];
  files: AttachmentBuilder[];
  /** Always set, so switching views replaces the previous picture rather than stacking another. */
  attachments: [];
  allowedMentions: { parse: [] };
};

/**
 * The matchup as a picture: the compact summary card by default, the per-slot breakdown on "By slot"
 * / "By edge" (both matchupImage.tsx on the site). Pictures because the two-sided, colour-per-player
 * layout cannot be expressed in Discord text. If a picture cannot be produced the text version of
 * the same view stands in, so a button never does nothing.
 */
async function matchupMessage(
  m: Extract<MatchupResponse, { headToHead: true }>,
  view: MatchupView,
): Promise<MatchupMessage> {
  const embeds: APIEmbed[] = [];
  const files: AttachmentBuilder[] = [];

  const image = await fetchMatchupImage({
    leagueId: m.league.leagueId, rosterId: m.rosterId, week: m.week, view,
  });
  if (image.ok) {
    files.push(new AttachmentBuilder(image.data, { name: 'matchup.png' }));
    embeds.push(matchupImageEmbed(m, 'matchup.png'));
  } else {
    console.error(`[bot] matchup ${view} image failed:`, image.error);
    const summary = renderMatchupSummary(m);
    embeds.push(...(view === 'sum' ? [summary] : [summary, renderMatchupDetail(m, view)]));
  }

  const id = (v: MatchupView) => matchupButtonId(m.league.leagueId, m.rosterId, m.week, v);
  const row = new ActionRowBuilder<ButtonBuilder>();
  if (view === 'sum') {
    row.addComponents(
      new ButtonBuilder().setCustomId(id('slot')).setLabel('By slot').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(id('edge')).setLabel('By edge').setStyle(ButtonStyle.Secondary),
    );
  } else {
    // The active sort is shown disabled, so the buttons double as a label for the current view.
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(id('slot')).setLabel('By slot').setStyle(ButtonStyle.Secondary).setDisabled(view === 'slot'),
      new ButtonBuilder()
        .setCustomId(id('edge')).setLabel('By edge').setStyle(ButtonStyle.Secondary).setDisabled(view === 'edge'),
      new ButtonBuilder().setCustomId(id('sum')).setLabel('Hide details').setStyle(ButtonStyle.Secondary),
    );
  }
  // A two-week round: the other week's lineups, same view. The round's numbers do not change.
  const other = m.round?.weeks.find(w => w !== m.week);
  if (other !== undefined) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(matchupButtonId(m.league.leagueId, m.rosterId, other, view))
        .setLabel(`Week ${other} lineups`)
        .setStyle(ButtonStyle.Secondary),
    );
  }
  return { embeds, components: [row], files, attachments: [], allowedMentions: { parse: [] } };
}

/**
 * A matchup button. Re-fetches rather than re-rendering stale numbers, so opening the details
 * mid-game shows the score as it is now — every click doubles as a refresh, as fresh as the site's
 * reuse windows allow (30 seconds for a week, a minute for a two-week round /playoffs priced).
 */
async function handleMatchupButton(i: ButtonInteraction): Promise<void> {
  const parsed = parseMatchupButtonId(i.customId);
  if (!parsed) return;
  await i.deferUpdate();
  const res = await fetchMatchup({ leagueId: parsed.leagueId, rosterId: parsed.rosterId, week: parsed.week });
  if (!res.ok || !res.data.headToHead) {
    await i
      .followUp({ content: `Could not refresh that matchup${res.ok ? '' : `: ${res.error}`}`, ephemeral: true })
      .catch(() => undefined);
    return;
  }
  await i.editReply(await matchupMessage(res.data, parsed.view)).catch(err => console.error('[bot] matchup update failed', err));
}

/**
 * Managers in the channel's leagues, for the `player` option. Straight from Sleeper and cached
 * briefly: autocomplete must answer within three seconds and fires on every keystroke.
 */
const managerListCache = new Map<string, { at: number; names: string[] }>();

async function leagueManagerNames(leagueId: string): Promise<string[]> {
  const hit = managerListCache.get(leagueId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.names;
  try {
    const users = (await fetch(`https://api.sleeper.app/v1/league/${leagueId}/users`).then(r => r.json())) as {
      display_name?: string;
    }[];
    const names = users.map(u => u.display_name).filter((n): n is string => Boolean(n));
    managerListCache.set(leagueId, { at: Date.now(), names });
    return names;
  } catch {
    return hit?.names ?? [];
  }
}

async function autocompleteManagers(i: AutocompleteInteraction): Promise<void> {
  const explicit = i.options.getString('league')?.trim();
  const leagues = explicit
    ? [{ leagueId: explicit }]
    : (() => {
        const r = resolveLeagues(i.guildId!, i.channelId, null);
        return 'error' in r ? [] : r;
      })();
  const typed = i.options.getFocused().toLowerCase();
  const all = new Set<string>();
  for (const { leagueId } of leagues) for (const n of await leagueManagerNames(leagueId)) all.add(n);
  const choices = [...all]
    .filter(n => !typed || n.toLowerCase().includes(typed))
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 25)
    .map(n => ({ name: n.slice(0, 100), value: n.slice(0, 100) }));
  await i.respond(choices);
}
