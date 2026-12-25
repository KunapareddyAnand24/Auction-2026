/**
 * Shared Fantasy Scoring Utility (Deterministic — uses existing FANTASY_RULES & stored player stats only).
 * Does NOT invent or randomize player performances.
 */

export const STARTING_PURSE_CR = 100;
export const MAX_SQUAD_SIZE = 18;
export const MIN_SQUAD_SIZE = 15;

export const FANTASY_RULES = {
  BATTING: {
    RUN: 1,
    BOUNDARY: 1,
    SIX: 2,
    FIFTY: 8,
    CENTURY: 16,
    SR_BONUS: {
      gt170: 6,
      '150to170': 4,
      '130to150': 2,
      lt50: -6,
      '50to60': -4,
      '60to70': -2,
    },
  },
  BOWLING: {
    WICKET: 20,
    MAIDEN: 12,
    DOT: 1,
    WIDE_NOBALL: -2,
    BONUS: {
      '3w': 4,
      '4w': 8,
      '5w': 16,
    },
    ECONOMY: {
      lt5: 6,
      '5to6': 4,
      '6to7': 2,
      '10to11': -2,
      '11to12': -4,
      gt12: -6,
    },
  },
  FIELDING: {
    CATCH: 8,
    CATCH_3_BONUS: 4,
    STUMPING: 6,
    RUNOUT: 6,
  },
};

export function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

/**
 * Deduplicate an array of players by player id (or trimmed lowercase name fallback).
 */
export function deduplicatePlayers(players = []) {
  const seen = new Set();
  const result = [];
  for (const p of players) {
    if (!p) continue;
    const key = p.id !== undefined && p.id !== null
      ? `id:${p.id}`
      : `name:${String(p.name || '').trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(p);
  }
  return result;
}

/**
 * Calculate deterministic fantasy score for a single player using existing FANTASY_RULES
 * and stored career stats (per-match normalized so batsmen and bowlers are scored fairly).
 * Returns 0 when no match statistics exist.
 */
export function calculatePlayerFantasyBreakdown(player) {
  const stats = player?.stats;
  if (!stats || !stats.matches || stats.matches <= 0) {
    return {
      totalPoints: 0,
      battingPoints: 0,
      bowlingPoints: 0,
      srBonus: 0,
      ecoBonus: 0,
      hasStats: false,
      matches: 0,
      runsPerMatch: 0,
      wicketsPerMatch: 0,
    };
  }

  const matches = Number(stats.matches) || 0;
  const runs = Number(stats.runs) || 0;
  const wickets = Number(stats.wickets) || 0;
  const sr = Number(stats.strikeRate) || 0;
  const eco = Number(stats.economy) || 0;

  const runsPerMatch = runs / matches;
  const wicketsPerMatch = wickets / matches;

  // Batting points from average runs per match + existing strike-rate bonus table
  let battingPoints = runsPerMatch * FANTASY_RULES.BATTING.RUN;
  let srBonus = 0;
  if (runs > 0 && sr > 0) {
    if (sr > 170) srBonus = FANTASY_RULES.BATTING.SR_BONUS.gt170;
    else if (sr > 150) srBonus = FANTASY_RULES.BATTING.SR_BONUS['150to170'];
    else if (sr > 130) srBonus = FANTASY_RULES.BATTING.SR_BONUS['130to150'];
    else if (sr < 50) srBonus = FANTASY_RULES.BATTING.SR_BONUS.lt50;
    else if (sr < 60) srBonus = FANTASY_RULES.BATTING.SR_BONUS['50to60'];
    else if (sr < 70) srBonus = FANTASY_RULES.BATTING.SR_BONUS['60to70'];
  }
  battingPoints += srBonus;

  // Bowling points from average wickets per match + existing economy bonus table
  let bowlingPoints = wicketsPerMatch * FANTASY_RULES.BOWLING.WICKET;
  let ecoBonus = 0;
  if (wickets > 0 && eco > 0) {
    if (eco < 5) ecoBonus = FANTASY_RULES.BOWLING.ECONOMY.lt5;
    else if (eco < 6) ecoBonus = FANTASY_RULES.BOWLING.ECONOMY['5to6'];
    else if (eco < 7) ecoBonus = FANTASY_RULES.BOWLING.ECONOMY['6to7'];
    else if (eco > 12) ecoBonus = FANTASY_RULES.BOWLING.ECONOMY.gt12;
    else if (eco > 11) ecoBonus = FANTASY_RULES.BOWLING.ECONOMY['11to12'];
    else if (eco > 10) ecoBonus = FANTASY_RULES.BOWLING.ECONOMY['10to11'];
  }
  bowlingPoints += ecoBonus;

  const totalPoints = round2(Math.max(0, battingPoints + bowlingPoints));

  return {
    totalPoints,
    battingPoints: round2(battingPoints),
    bowlingPoints: round2(bowlingPoints),
    srBonus,
    ecoBonus,
    hasStats: true,
    matches,
    runsPerMatch: round2(runsPerMatch),
    wicketsPerMatch: round2(wicketsPerMatch),
  };
}

export function calculatePlayerFantasyScore(player) {
  return calculatePlayerFantasyBreakdown(player).totalPoints;
}

/**
 * Compute role distribution counts for a deduplicated squad.
 */
export function calculateRoleDistribution(players = []) {
  const uniquePlayers = deduplicatePlayers(players);
  const dist = {
    batsmen: 0,
    bowlers: 0,
    allRounders: 0,
    wicketkeepers: 0,
    overseas: 0,
    indian: 0,
  };

  for (const p of uniquePlayers) {
    if (p.role === 'Batsman') dist.batsmen++;
    else if (p.role === 'Bowler') dist.bowlers++;
    else if (p.role === 'All-rounder') dist.allRounders++;
    else if (p.role === 'Wicketkeeper') dist.wicketkeepers++;

    if (p.isOverseas || (p.country && p.country !== 'India')) {
      dist.overseas++;
    } else {
      dist.indian++;
    }
  }
  return dist;
}

/**
 * Build complete ranked fantasy leaderboard for all teams.
 * Includes players purchased in both Main Auction ('Sold') and Unsold Players Auction ('Re-Auctioned').
 * Guarantees no duplicate players are counted.
 */
export function calculateTeamLeaderboard(
  teams = [],
  startingPurse = STARTING_PURSE_CR,
  customStatsMap = null,
  maxSquadSize = MAX_SQUAD_SIZE,
  minSquadSize = MIN_SQUAD_SIZE
) {
  const entries = (teams || []).map((team) => {
    const uniquePlayers = deduplicatePlayers(team.players || []);
    const scoredPlayers = uniquePlayers.map((rawPlayer) => {
      const custom = customStatsMap && customStatsMap[String(rawPlayer.id)];
      const p = custom
        ? {
            ...rawPlayer,
            stats: {
              ...(rawPlayer.stats || {}),
              matches: Number(custom.matches) || 0,
              runs: Number(custom.runs) || 0,
              wickets: Number(custom.wickets) || 0,
              strikeRate: Number(custom.strikeRate) || 0,
              economy: Number(custom.economy) || 0,
            },
            hasCustomStats: true,
          }
        : rawPlayer;
      const breakdown = calculatePlayerFantasyBreakdown(p);
      return {
        ...p,
        fantasyScore: breakdown.totalPoints,
        fantasyBreakdown: breakdown,
        auctionStatus: p.auctionStatus || (p.auctionRound === 'unsold' ? 'Re-Auctioned' : 'Sold'),
      };
    });

    const totalFantasyScore = round2(
      scoredPlayers.reduce((sum, p) => sum + p.fantasyScore, 0)
    );
    const amountSpent = round2(
      scoredPlayers.reduce((sum, p) => sum + (Number(p.soldPrice) || 0), 0)
    );
    const remainingPurse = round2(
      typeof team.purse === 'number' ? team.purse : startingPurse - amountSpent
    );
    const totalPurse = round2(startingPurse);
    const roleDistribution = calculateRoleDistribution(uniquePlayers);

    return {
      teamId: team.id,
      teamName: team.name || `Team ${team.id}`,
      ownerName: team.ownerName || team.owner || team.name || 'Owner',
      totalPlayers: uniquePlayers.length,
      maxSquadSize,
      minSquadSize,
      availableSlots: Math.max(0, maxSquadSize - uniquePlayers.length),
      minRequired: Math.max(0, minSquadSize - uniquePlayers.length),
      meetsMinimum: uniquePlayers.length >= minSquadSize,
      totalPurse,
      amountSpent,
      remainingPurse,
      totalFantasyScore,
      roleDistribution,
      players: scoredPlayers,
      mainAuctionCount: scoredPlayers.filter((p) => p.auctionStatus !== 'Re-Auctioned').length,
      reAuctionCount: scoredPlayers.filter((p) => p.auctionStatus === 'Re-Auctioned').length,
      rank: 0,
    };
  });

  // Sort highest fantasy score first (tie-break: more players, then higher remaining purse)
  entries.sort((a, b) => {
    if (b.totalFantasyScore !== a.totalFantasyScore) {
      return b.totalFantasyScore - a.totalFantasyScore;
    }
    if (b.totalPlayers !== a.totalPlayers) {
      return b.totalPlayers - a.totalPlayers;
    }
    return b.remainingPurse - a.remainingPurse;
  });

  // Assign rankings (equal scores share rank)
  for (let i = 0; i < entries.length; i++) {
    if (i > 0 && entries[i].totalFantasyScore === entries[i - 1].totalFantasyScore) {
      entries[i].rank = entries[i - 1].rank;
    } else {
      entries[i].rank = i + 1;
    }
  }

  return entries;
}
