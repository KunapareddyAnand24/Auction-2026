/**
 * Pure, deterministic Auction State Machine & Concurrency-Safe Transition Logic.
 * Shared between AuctionDashboard (Firebase RTDB transactions) and automated tests.
 *
 * States:
 *   WAITING      -> Ready to start next lot
 *   ACTIVE       -> Accepting valid bids until authoritative server endTime
 *   FINALIZING   -> Deadline passed; locking bids and settling lot atomically
 *   SOLD         -> Winning bid finalized; purse deducted once; waiting for nextTransitionAt
 *   UNSOLD       -> No valid bid; queued for re-auction; waiting for nextTransitionAt
 *   NEXT_PLAYER  -> Advancing queue to next eligible lot
 *   COMPLETED    -> No eligible players left in current round
 */
import { round2 } from './fantasyScoring.js';
import { getRoomConfig, makeActivityEntry, toArray } from './auctionHelpers.js';

export const AUCTION_PHASES = {
  WAITING: 'WAITING',
  ACTIVE: 'ACTIVE',
  FINALIZING: 'FINALIZING',
  SOLD: 'SOLD',
  UNSOLD: 'UNSOLD',
  NEXT_PLAYER: 'NEXT_PLAYER',
  COMPLETED: 'COMPLETED',
};

export const ROUND_DURATION_MS = 15000;
export const SOLD_DISPLAY_MS = 2800;
export const UNSOLD_DISPLAY_MS = 2200;

export function getAuctionPhase(roomData) {
  if (!roomData) return AUCTION_PHASES.WAITING;
  if (roomData.auctionPhase && Object.values(AUCTION_PHASES).includes(roomData.auctionPhase)) {
    return roomData.auctionPhase;
  }
  if (roomData.status === 'active') return AUCTION_PHASES.ACTIVE;
  if (roomData.status === 'finalizing') return AUCTION_PHASES.FINALIZING;
  if (roomData.status === 'unsoldAuction' || roomData.status === 'finished') return AUCTION_PHASES.COMPLETED;
  return AUCTION_PHASES.WAITING;
}

export function isPlayerAlreadySold(teams, player) {
  if (!player) return false;
  const targetId = player.id !== undefined && player.id !== null ? String(player.id) : null;
  const targetName = String(player.name || '').trim().toLowerCase();
  return toArray(teams).some((t) =>
    toArray(t.players).some((p) => {
      if (targetId && p.id !== undefined && p.id !== null && String(p.id) === targetId) return true;
      if (targetName && String(p.name || '').trim().toLowerCase() === targetName) return true;
      return false;
    })
  );
}

/**
 * Compute eligible remaining players for a given set, strictly deduplicated against
 * sold players and unsold players.
 */
export function getAvailablePlayersInSet(pool, teams, unsoldPlayers, setNumber) {
  const soldIds = new Set();
  const soldNames = new Set();
  toArray(teams).forEach((t) => {
    toArray(t.players).forEach((p) => {
      if (p.id !== undefined && p.id !== null) soldIds.add(String(p.id));
      soldNames.add(String(p.name || '').trim().toLowerCase());
    });
  });

  const unsoldIds = new Set();
  const unsoldNames = new Set();
  toArray(unsoldPlayers).forEach((p) => {
    if (p.id !== undefined && p.id !== null) unsoldIds.add(String(p.id));
    unsoldNames.add(String(p.name || '').trim().toLowerCase());
  });

  const seen = new Set();
  return toArray(pool)
    .map((p, i) => ({ ...p, originalIndex: i }))
    .filter((p) => {
      if ((p.set || 1) !== setNumber) return false;
      const idKey = p.id !== undefined && p.id !== null ? String(p.id) : null;
      const nameKey = String(p.name || '').trim().toLowerCase();
      if ((idKey && soldIds.has(idKey)) || soldNames.has(nameKey)) return false;
      if ((idKey && unsoldIds.has(idKey)) || unsoldNames.has(nameKey)) return false;
      if (seen.has(idKey || nameKey)) return false;
      seen.add(idKey || nameKey);
      return true;
    });
}

/**
 * Apply an atomic bid transition to a room snapshot.
 * Returns { committed: boolean, reason?: string, data?: object }.
 */
export function applyBidTransition(current, { teamId, incrementCr, bidTime, bidNonce, authorized }) {
  if (!current) return { committed: false, reason: 'Room not loaded.' };
  const phase = getAuctionPhase(current);
  if (current.status !== 'active' || phase !== AUCTION_PHASES.ACTIVE || current.paused) {
    return { committed: false, reason: 'Bidding is closed or paused.' };
  }
  if (current.endTime && bidTime >= current.endTime) {
    return { committed: false, reason: 'Countdown has expired for this player.' };
  }
  if (!authorized) {
    return { committed: false, reason: 'Not authorized to bid for this team.' };
  }

  const nonces = current.lastBidNonces || {};
  if (bidNonce && nonces[bidNonce]) {
    return { committed: false, reason: 'Duplicate bid ignored.' };
  }

  const curPool = toArray(current.playersPool);
  const player = curPool[current.currentPlayerIndex];
  if (!player) return { committed: false, reason: 'Active player not found.' };

  const curCfg = getRoomConfig(current);
  const teams = toArray(current.teams);
  const curTeam = teams.find((t) => String(t.id) === String(teamId));
  if (!curTeam) return { committed: false, reason: 'Team not found.' };
  if (toArray(curTeam.players).length >= curCfg.maxSquadSize) {
    return { committed: false, reason: `Maximum squad size (${curCfg.maxSquadSize}) reached.` };
  }
  if (String(current.highestBidderId) === String(curTeam.id)) {
    return { committed: false, reason: 'You already hold the highest bid.' };
  }

  const basePrice = round2(current.reAuctionBasePrice || player.basePrice || 0.25);
  const curBid = round2(current.currentBid || basePrice);
  const inc = round2(incrementCr || 0.25);
  const newBid = current.highestBidderId
    ? round2(curBid + inc)
    : round2(inc <= 0.25 ? basePrice : basePrice + inc - 0.25);

  if (current.highestBidderId && newBid <= curBid) {
    return { committed: false, reason: 'Bid must exceed current highest bid.' };
  }
  if (Number(curTeam.purse) < newBid) {
    return { committed: false, reason: 'Insufficient remaining purse.' };
  }

  // Always reset deadline to exactly 15 seconds from authoritative bid time
  const newEndTime = bidTime + ROUND_DURATION_MS;
  const bidKey = `bid_${bidTime}_${curTeam.id}`;
  const bidRecord = {
    teamId: curTeam.id,
    teamName: curTeam.name,
    ownerName: curTeam.ownerName || curTeam.name,
    amount: newBid,
    increment: inc,
    ts: bidTime,
    time: new Date(bidTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    round: 'main',
    nonce: bidNonce || null,
  };

  current.currentBid = newBid;
  current.highestBidderId = curTeam.id;
  current.highestBidderName = curTeam.name;
  current.highestBidderOwner = curTeam.ownerName || curTeam.name;
  current.endTime = newEndTime;

  if (!current.bidHistory) current.bidHistory = {};
  current.bidHistory[bidKey] = bidRecord;

  if (!current.playerBidHistory) current.playerBidHistory = {};
  const pKey = String(player.id);
  if (!current.playerBidHistory[pKey]) current.playerBidHistory[pKey] = {};
  current.playerBidHistory[pKey][bidKey] = bidRecord;

  const trimmedNonces = {};
  Object.keys(nonces).slice(-25).forEach((k) => { trimmedNonces[k] = true; });
  if (bidNonce) trimmedNonces[bidNonce] = true;
  current.lastBidNonces = trimmedNonces;

  if (!current.activity) current.activity = {};
  current.activity[bidKey] = makeActivityEntry(
    'bid',
    `${curTeam.name} (${curTeam.ownerName || curTeam.name}) bid ${newBid} Cr on ${player.name}`
  );

  return { committed: true, data: current, bidRecord };
}

/**
 * Apply an atomic, idempotent finalization (SOLD / UNSOLD) for the active lot.
 * Guarantees a player is finalized at most once and purse is deducted at most once.
 */
export function applyFinalizeLotTransition(current, {
  now,
  forceUnsold = false,
  expectedRoundNonce = null,
  fallbackPool = [],
  bypassDeadlineCheck = false,
}) {
  if (!current) return { committed: false, reason: 'Room not loaded.' };
  const phase = getAuctionPhase(current);

  if (current.status !== 'active' && phase !== AUCTION_PHASES.ACTIVE && phase !== AUCTION_PHASES.FINALIZING) {
    return { committed: false, reason: 'No active lot to finalize.' };
  }

  // If timer was somehow paused and not forced, refuse to finalize
  if (current.paused && !forceUnsold) {
    return { committed: false, reason: 'Auction is paused.' };
  }

  // Server deadline guard — never finalize early unless forced by admin
  if (!forceUnsold && !bypassDeadlineCheck && current.endTime && now < current.endTime) {
    return { committed: false, reason: 'Countdown has not expired yet.' };
  }

  const curPool = current.playersPool && current.playersPool.length > 0 ? current.playersPool : fallbackPool;
  const player = curPool[current.currentPlayerIndex];
  if (!player) return { committed: false, reason: 'Current player not found.' };

  const roundNonce = current.roundNonce || `lot_${current.currentPlayerIndex}_${player.id}`;
  if (expectedRoundNonce && current.roundNonce && current.roundNonce !== expectedRoundNonce) {
    return { committed: false, reason: 'Stale round transition ignored.' };
  }

  // Idempotency check: prevent duplicate finalization of the same round
  if (!current.finalizedRounds) current.finalizedRounds = {};
  if (current.finalizedRounds[roundNonce]) {
    return { committed: false, reason: 'Lot already finalized.', alreadyFinalized: true };
  }

  // Lock bidding phase explicitly
  current.auctionPhase = AUCTION_PHASES.FINALIZING;
  const teams = toArray(current.teams);
  const alreadySold = isPlayerAlreadySold(teams, player);
  const curCfg = getRoomConfig(current);
  const bidderId = forceUnsold ? null : current.highestBidderId;
  const winningPrice = round2(current.currentBid || player.basePrice || 0.25);

  if (bidderId && !alreadySold) {
    const buyingTeam = teams.find((t) => String(t.id) === String(bidderId));
    if (buyingTeam && Number(buyingTeam.purse) >= winningPrice && toArray(buyingTeam.players).length < curCfg.maxSquadSize) {
      current.teams = teams.map((t) => {
        if (String(t.id) === String(bidderId)) {
          return {
            ...t,
            purse: round2(Number(t.purse) - winningPrice),
            players: [
              ...toArray(t.players),
              {
                ...player,
                soldPrice: winningPrice,
                soldTo: t.name,
                soldAt: now,
                status: 'Sold',
                auctionStatus: 'Sold',
                auctionRound: 'main',
              },
            ],
          };
        }
        return t;
      });

      const cel = {
        type: 'sold',
        playerName: player.name,
        playerId: player.id,
        teamId: buyingTeam.id,
        teamName: buyingTeam.name,
        ownerName: buyingTeam.ownerName || buyingTeam.name,
        price: winningPrice,
        role: player.role,
        rating: player.rating || null,
        ts: now,
      };
      current.celebration = cel;
      current.status = 'waiting';
      current.auctionPhase = AUCTION_PHASES.SOLD;
      current.paused = false;
      current.pausedRemaining = null;
      current.nextTransitionAt = now + SOLD_DISPLAY_MS;
      current.finalizedRounds[roundNonce] = {
        outcome: 'SOLD',
        playerId: player.id,
        playerName: player.name,
        teamId: buyingTeam.id,
        teamName: buyingTeam.name,
        price: winningPrice,
        ts: now,
      };
      if (!current.activity) current.activity = {};
      current.activity[`sold_${now}`] = makeActivityEntry(
        'sold',
        `SOLD: ${player.name} to ${buyingTeam.name} (${buyingTeam.ownerName || buyingTeam.name}) for ${winningPrice} Cr`
      );
      return { committed: true, outcome: 'SOLD', data: current, celebration: cel };
    }
  }

  // UNSOLD flow (no valid bid, or duplicate sale blocked, or team invalid)
  const unsoldList = toArray(current.unsoldPlayers);
  const alreadyUnsold = unsoldList.some(
    (p) =>
      String(p.id) === String(player.id) ||
      String(p.name || '').trim().toLowerCase() === String(player.name || '').trim().toLowerCase()
  );
  if (!alreadyUnsold && !alreadySold) {
    unsoldList.push({
      id: player.id,
      name: player.name,
      basePrice: player.basePrice || 0.25,
      role: player.role,
      iplTeam: player.iplTeam || '',
      country: player.country || 'India',
      rating: player.rating || null,
    });
    current.unsoldPlayers = unsoldList;
  }

  const cel = {
    type: 'unsold',
    playerName: player.name,
    playerId: player.id,
    role: player.role,
    rating: player.rating || null,
    ts: now,
  };
  current.celebration = cel;
  current.status = 'waiting';
  current.auctionPhase = AUCTION_PHASES.UNSOLD;
  current.paused = false;
  current.pausedRemaining = null;
  current.nextTransitionAt = now + UNSOLD_DISPLAY_MS;
  current.finalizedRounds[roundNonce] = {
    outcome: 'UNSOLD',
    playerId: player.id,
    playerName: player.name,
    ts: now,
  };
  if (!current.activity) current.activity = {};
  current.activity[`unsold_${now}`] = makeActivityEntry(
    'unsold',
    `UNSOLD: ${player.name} (${player.role}) queued for Re-Auction`
  );
  return { committed: true, outcome: 'UNSOLD', data: current, celebration: cel };
}

/**
 * Determine the next player or completed round state cleanly from authoritative room state.
 */
export function selectNextAuctionLot(current, { fallbackPool = [], explicitIndex = -1, now = Date.now() }) {
  const pool = current.playersPool && current.playersPool.length > 0 ? current.playersPool : fallbackPool;
  const teams = toArray(current.teams);
  const unsoldPlayers = toArray(current.unsoldPlayers);
  const cfg = getRoomConfig(current);

  if (explicitIndex >= 0 && pool[explicitIndex]) {
    const p = pool[explicitIndex];
    return {
      action: 'START_PLAYER',
      playerIndex: explicitIndex,
      player: p,
      setNumber: p.set || current.currentSet || 1,
      roundNonce: `r_${p.id}_${now}`,
    };
  }

  const minBasePrice = Math.min(...pool.map((p) => Number(p.basePrice) || 0.25));
  const allTeamsInactive = teams.length > 0 && teams.every((t) =>
    toArray(t.players).length >= cfg.maxSquadSize || Number(t.purse) < (minBasePrice || 0.25)
  );
  if (allTeamsInactive) {
    return { action: 'COMPLETE_ROUND', reason: 'ALL_TEAMS_INACTIVE' };
  }

  // Walk from currentSet through Set 4 to find the next available eligible player
  const startSet = Math.max(1, Number(current.currentSet) || 1);
  for (let s = startSet; s <= 4; s++) {
    const available = getAvailablePlayersInSet(pool, teams, unsoldPlayers, s);
    if (available.length > 0) {
      const picked = available[0]; // deterministic ordering from pre-shuffled room pool
      return {
        action: s !== startSet ? 'ADVANCE_SET_AND_START' : 'START_PLAYER',
        playerIndex: picked.originalIndex,
        player: picked,
        previousSet: startSet,
        setNumber: s,
        roundNonce: `r_${picked.id}_${now}`,
      };
    }
  }

  return { action: 'COMPLETE_ROUND', reason: 'QUEUE_EXHAUSTED' };
}
