/**
 * Shared real-time auction helpers: currency formatting, authoritative validation,
 * bid nonce generation, statistics computation, and presence helpers.
 * Strictly deterministic — never invents player stats or prices.
 */
import { MAX_SQUAD_SIZE, STARTING_PURSE_CR, deduplicatePlayers, round2 } from './fantasyScoring.js';

export const PURSE_OPTIONS_CR = [100, 120, 150];
export const MAX_SQUAD_OPTIONS = [15, 18, 20, 25];
export const MIN_COMPULSORY_SQUAD_SIZE = 15;

export const DEFAULT_ROOM_CONFIG = {
  initialPurse: STARTING_PURSE_CR,
  maxSquadSize: MAX_SQUAD_SIZE,
  minSquadSize: MIN_COMPULSORY_SQUAD_SIZE,
  currency: 'INR',
  locked: false,
};

/**
 * Safely normalize a room's persisted configuration from Firebase.
 * Always enforces compulsory minimum squad size of 15 players.
 */
export function getRoomConfig(roomData = null) {
  const raw = roomData?.config || {};
  const parsedPurse = Number(raw.initialPurse ?? roomData?.initialPurse);
  const initialPurse = PURSE_OPTIONS_CR.includes(parsedPurse) ? parsedPurse : DEFAULT_ROOM_CONFIG.initialPurse;

  const parsedMax = Number(raw.maxSquadSize ?? roomData?.maxSquadSize);
  const maxSquadSize = MAX_SQUAD_OPTIONS.includes(parsedMax) ? parsedMax : DEFAULT_ROOM_CONFIG.maxSquadSize;

  const statusLocked = !!(roomData?.status && roomData.status !== 'waiting');

  return {
    initialPurse,
    maxSquadSize,
    minSquadSize: MIN_COMPULSORY_SQUAD_SIZE,
    currency: 'INR',
    locked: Boolean(raw.locked) || statusLocked,
    updatedAt: raw.updatedAt || null,
    updatedBy: raw.updatedBy || null,
  };
}

/**
 * Check whether a user is the Room Creator / Super Administrator allowed to edit room config.
 */
export function isRoomCreator(roomData, currentUserUid, isHostFlag = false) {
  if (roomData?.hostUid && currentUserUid) {
    return String(roomData.hostUid) === String(currentUserUid);
  }
  return Boolean(isHostFlag);
}

/**
 * Validate whether all teams have met the compulsory minimum squad size (15 players).
 */
export function getIncompleteTeams(teams = [], minSquadSize = MIN_COMPULSORY_SQUAD_SIZE) {
  return toArray(teams)
    .map((team) => {
      const count = toArray(team.players).length;
      const needed = Math.max(0, minSquadSize - count);
      return {
        teamId: team.id,
        teamName: team.name || `Team ${team.id}`,
        ownerName: team.ownerName || team.name || 'Owner',
        squadCount: count,
        minSquadSize,
        needed,
      };
    })
    .filter((t) => t.needed > 0);
}

export const ROUND_TIMER_SEC = 15;
export const QUICK_BID_INCREMENTS = [
  { label: '+₹25L', value: 0.25 },
  { label: '+₹50L', value: 0.5 },
  { label: '+₹1Cr', value: 1.0 },
];

/**
 * Format a price in Crores nicely (e.g., 0.25 -> "₹25L", 0.75 -> "₹75L", 1.5 -> "₹1.50 Cr").
 */
export function formatINR(amountCr) {
  const val = round2(amountCr);
  if (val > 0 && val < 1) {
    const lakhs = Math.round(val * 100);
    return `₹${lakhs}L`;
  }
  return `₹${val.toFixed(2)} Cr`;
}

/**
 * Format a price always in Cr notation with currency symbol.
 */
export function formatCr(amountCr) {
  return `₹${round2(amountCr).toFixed(2)} Cr`;
}

/**
 * Generate a unique client-side bid nonce to prevent duplicate bids on reconnect retries.
 */
export function generateBidNonce(teamId) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `n_${teamId || 'x'}_${Date.now()}_${rand}`;
}

/**
 * Generate or read a stable per-tab client presence ID.
 */
export function getPresenceSessionId() {
  const key = 'apl_presence_sid';
  try {
    let sid = sessionStorage.getItem(key);
    if (!sid) {
      sid = `p_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem(key, sid);
    }
    return sid;
  } catch {
    return `p_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
}

/**
 * Build a shareable invitation URL for a private auction room.
 */
export function buildInviteLink(roomCode) {
  if (!roomCode) return '';
  if (typeof window === 'undefined') return `?room=${roomCode}`;
  return `${window.location.origin}/?room=${encodeURIComponent(roomCode)}`;
}

/**
 * Normalize an array or Firebase object map to a flat array.
 */
export function toArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter(Boolean);
  return Object.values(val).filter(Boolean);
}

/**
 * Validate whether a user is authorized to bid for a given team.
 */
export function isAuthorizedTeamBidder(team, currentUserUid, isSpectator = false) {
  if (isSpectator) return false;
  if (!team) return false;
  // Legacy teams without ownerUid allow the matched team holder in-session
  if (!team.ownerUid || !currentUserUid) return true;
  return String(team.ownerUid) === String(currentUserUid);
}

/**
 * Compute comprehensive, real auction statistics strictly from actual room data.
 */
export function computeAuctionStatistics(
  teams = [],
  playersPool = [],
  unsoldPlayers = [],
  startingPurse = STARTING_PURSE_CR,
  maxSquadSize = MAX_SQUAD_SIZE,
  minSquadSize = MIN_COMPULSORY_SQUAD_SIZE
) {
  const safeTeams = toArray(teams);
  const masterPool = deduplicatePlayers(toArray(playersPool));

  const allSold = [];
  const soldIdSet = new Set();
  const soldNameSet = new Set();

  const teamSpending = safeTeams.map((team) => {
    const squad = deduplicatePlayers(toArray(team.players));
    let spent = 0;
    let mainCount = 0;
    let reAuctionCount = 0;
    squad.forEach((p) => {
      const price = round2(p.soldPrice);
      spent += price;
      const status = p.auctionStatus || (p.auctionRound === 'unsold' ? 'Re-Auctioned' : 'Sold');
      if (status === 'Re-Auctioned') reAuctionCount++;
      else mainCount++;
      soldIdSet.add(String(p.id));
      soldNameSet.add(String(p.name || '').trim().toLowerCase());
      allSold.push({
        ...p,
        soldPrice: price,
        teamId: team.id,
        teamName: team.name || `Team ${team.id}`,
        ownerName: team.ownerName || team.name || 'Owner',
        auctionStatus: status,
      });
    });

    const totalSpent = round2(spent);
    const remainingPurse = round2(typeof team.purse === 'number' ? team.purse : startingPurse - totalSpent);
    return {
      teamId: team.id,
      teamName: team.name || `Team ${team.id}`,
      ownerName: team.ownerName || team.name || 'Owner',
      playersCount: squad.length,
      maxSquadSize,
      minSquadSize,
      availableSlots: Math.max(0, maxSquadSize - squad.length),
      minRequired: Math.max(0, minSquadSize - squad.length),
      mainCount,
      reAuctionCount,
      totalPurse: round2(startingPurse),
      amountSpent: totalSpent,
      remainingPurse,
      spendPercent: startingPurse > 0 ? round2(Math.min(100, (totalSpent / startingPurse) * 100)) : 0,
    };
  });

  // Sort team spending highest to lowest
  const teamSpendingSorted = [...teamSpending].sort((a, b) => b.amountSpent - a.amountSpent);

  // Deduplicated unsold count: combine explicitly marked unsold + any skipped/unpurchased from pool
  const explicitUnsoldIds = new Set();
  const explicitUnsold = toArray(unsoldPlayers).filter((p) => {
    const idKey = p.id !== undefined && p.id !== null ? String(p.id) : null;
    const nameKey = String(p.name || '').trim().toLowerCase();
    if ((idKey && soldIdSet.has(idKey)) || soldNameSet.has(nameKey)) return false;
    if (idKey && explicitUnsoldIds.has(idKey)) return false;
    if (idKey) explicitUnsoldIds.add(idKey);
    return true;
  });

  const totalSold = allSold.length;
  const totalMainSold = allSold.filter((p) => p.auctionStatus !== 'Re-Auctioned').length;
  const totalReAuctionSold = allSold.filter((p) => p.auctionStatus === 'Re-Auctioned').length;
  const totalUnsold = explicitUnsold.length;
  const totalSpending = round2(allSold.reduce((sum, p) => sum + p.soldPrice, 0));
  const averagePrice = totalSold > 0 ? round2(totalSpending / totalSold) : 0;

  let mostExpensivePlayer = null;
  let cheapestPlayer = null;
  allSold.forEach((p) => {
    if (!mostExpensivePlayer || p.soldPrice > mostExpensivePlayer.soldPrice) {
      mostExpensivePlayer = p;
    }
    if (!cheapestPlayer || p.soldPrice < cheapestPlayer.soldPrice) {
      cheapestPlayer = p;
    }
  });

  const highestSpendingTeam = teamSpendingSorted.length > 0 && teamSpendingSorted[0].amountSpent > 0
    ? teamSpendingSorted[0]
    : null;

  const categories = ['Batsman', 'Bowler', 'All-rounder', 'Wicketkeeper'];
  const categorySpending = categories.map((role) => {
    const inRole = allSold.filter((p) => p.role === role);
    const spend = round2(inRole.reduce((s, p) => s + p.soldPrice, 0));
    const avg = inRole.length > 0 ? round2(spend / inRole.length) : 0;
    const highest = inRole.length > 0
      ? inRole.reduce((best, p) => (p.soldPrice > best.soldPrice ? p : best), inRole[0])
      : null;
    return {
      role,
      count: inRole.length,
      totalSpent: spend,
      averagePrice: avg,
      sharePercent: totalSpending > 0 ? round2((spend / totalSpending) * 100) : 0,
      highestPlayer: highest ? highest.name : null,
      highestPrice: highest ? highest.soldPrice : 0,
    };
  });

  const overseasSold = allSold.filter((p) => p.isOverseas || (p.country && p.country !== 'India')).length;
  const indianSold = totalSold - overseasSold;

  return {
    totalPoolPlayers: masterPool.length,
    totalSold,
    totalMainSold,
    totalReAuctionSold,
    totalUnsold,
    remainingAvailable: Math.max(0, masterPool.length - totalSold - totalUnsold),
    totalSpending,
    averagePrice,
    mostExpensivePlayer,
    cheapestPlayer,
    highestSpendingTeam,
    teamSpending: teamSpendingSorted,
    categorySpending,
    overseasSold,
    indianSold,
    allSoldPlayers: allSold,
  };
}

/**
 * Append a live activity log item inside a Firebase room transaction or standalone push.
 */
export function makeActivityEntry(type, message, meta = {}) {
  return {
    type,
    message,
    ts: Date.now(),
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    ...meta,
  };
}

/**
 * Merge optional admin-entered custom player stats (strictly real stats entered by admin).
 */
export function applyCustomStats(players = [], customStatsMap = null) {
  if (!customStatsMap || typeof customStatsMap !== 'object') return players;
  return players.map((p) => {
    const custom = customStatsMap[String(p.id)];
    if (!custom) return p;
    return {
      ...p,
      stats: {
        ...(p.stats || {}),
        matches: Number(custom.matches) || 0,
        runs: Number(custom.runs) || 0,
        wickets: Number(custom.wickets) || 0,
        strikeRate: Number(custom.strikeRate) || 0,
        economy: Number(custom.economy) || 0,
      },
      hasCustomStats: true,
      customStatsUpdatedAt: custom.updatedAt || null,
    };
  });
}

/**
 * Return clean 2-letter uppercase initials for a player fallback badge.
 */
export function getPlayerInitials(name = '') {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Check whether an image URL is a generated placeholder avatar.
 */
export function isPlaceholderImage(url = '') {
  if (!url) return true;
  return String(url).includes('ui-avatars.com');
}

/**
 * Compute real team analytics strictly from squad players and their stored stats.
 * Returns normalized 0-100 strength scores based on actual recorded performance data.
 */
export function computeTeamAnalytics(
  team,
  startingPurse = STARTING_PURSE_CR,
  maxSquadSize = MAX_SQUAD_SIZE,
  minSquadSize = MIN_COMPULSORY_SQUAD_SIZE
) {
  const squad = deduplicatePlayers(toArray(team?.players));
  const batsmen = squad.filter((p) => p.role === 'Batsman');
  const bowlers = squad.filter((p) => p.role === 'Bowler');
  const allRounders = squad.filter((p) => p.role === 'All-rounder');
  const wicketkeepers = squad.filter((p) => p.role === 'Wicketkeeper');
  const overseas = squad.filter((p) => p.isOverseas || (p.country && p.country !== 'India'));
  const indian = squad.length - overseas.length;

  const spent = round2(squad.reduce((s, p) => s + (Number(p.soldPrice) || 0), 0));
  const remaining = round2(typeof team?.purse === 'number' ? team.purse : startingPurse - spent);

  // Real data-driven strength indicators (0-100) from actual career stats & squad counts
  const batStatSum = [...batsmen, ...wicketkeepers, ...allRounders].reduce((sum, p) => {
    const m = Number(p.stats?.matches) || 0;
    const r = Number(p.stats?.runs) || 0;
    return sum + (m > 0 ? r / m : 0);
  }, 0);
  const bowlStatSum = [...bowlers, ...allRounders].reduce((sum, p) => {
    const m = Number(p.stats?.matches) || 0;
    const w = Number(p.stats?.wickets) || 0;
    return sum + (m > 0 ? w / m : 0);
  }, 0);

  // Scale realistically against full squad benchmarks (e.g. ~160 avg runs/match across lineup, ~8 avg wkts/match across attack)
  const battingStrength = Math.min(100, Math.round((batStatSum / 160) * 100));
  const bowlingStrength = Math.min(100, Math.round((bowlStatSum / 8) * 100));
  const allRounderStrength = Math.min(100, Math.round((allRounders.length / 4) * 100));
  const wicketkeepingCoverage = Math.min(100, Math.round((wicketkeepers.length / 2) * 100));
  const squadCompletion = Math.min(100, Math.round((squad.length / maxSquadSize) * 100));

  // Balance combines coverage across all 4 roles
  const rolesCovered = [batsmen.length > 0, bowlers.length > 0, allRounders.length > 0, wicketkeepers.length > 0].filter(Boolean).length;
  const squadBalance = Math.round(((rolesCovered / 4) * 60) + ((squadCompletion / 100) * 40));

  return {
    squad,
    counts: {
      total: squad.length,
      maxSquadSize,
      minSquadSize,
      slotsLeft: Math.max(0, maxSquadSize - squad.length),
      minRequired: Math.max(0, minSquadSize - squad.length),
      meetsMinimum: squad.length >= minSquadSize,
      batsmen: batsmen.length,
      bowlers: bowlers.length,
      allRounders: allRounders.length,
      wicketkeepers: wicketkeepers.length,
      overseas: overseas.length,
      indian,
    },
    purse: {
      total: round2(startingPurse),
      spent,
      remaining,
      spendPercent: startingPurse > 0 ? round2(Math.min(100, (spent / startingPurse) * 100)) : 0,
    },
    metrics: {
      battingStrength,
      bowlingStrength,
      allRounderStrength,
      wicketkeepingCoverage,
      squadCompletion,
      squadBalance,
      overseasPercent: squad.length > 0 ? round2((overseas.length / squad.length) * 100) : 0,
    },
    avgRunsPerMatch: round2(batStatSum),
    avgWicketsPerMatch: round2(bowlStatSum),
  };
}

/**
 * Group a squad strictly into 4 role buckets: Batsmen, Bowlers, All-rounders, Wicketkeepers.
 */
export function groupSquadByRole(players = []) {
  const unique = deduplicatePlayers(toArray(players));
  return {
    Batsman: unique.filter((p) => p.role === 'Batsman'),
    Bowler: unique.filter((p) => p.role === 'Bowler'),
    'All-rounder': unique.filter((p) => p.role === 'All-rounder'),
    Wicketkeeper: unique.filter((p) => p.role === 'Wicketkeeper'),
  };
}
