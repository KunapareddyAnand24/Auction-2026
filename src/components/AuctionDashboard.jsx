import React, { Component } from 'react';
import { createPortal } from 'react-dom';
import { db } from '../firebase';
import { ref, update, onValue, runTransaction, set, onDisconnect, push } from 'firebase/database';
import { PLAYER_SETS } from '../data/playersData';
import { MAX_SQUAD_SIZE, STARTING_PURSE_CR, round2 } from '../utils/fantasyScoring';
import {
  ROUND_TIMER_SEC,
  QUICK_BID_INCREMENTS,
  formatINR,
  generateBidNonce,
  getPresenceSessionId,
  buildInviteLink,
  isAuthorizedTeamBidder,
  makeActivityEntry,
  toArray,
} from '../utils/auctionHelpers';
import { exportTeamExcel, exportAllTeamsExcel } from '../utils/excelExport';
import VoiceChat from './VoiceChat';
import LiveChatPanel from './LiveChatPanel';
import TeamOwnerDashboard from './TeamOwnerDashboard';
import AuctionStatsPanel from './AuctionStatsPanel';
import PlayerExplorer from './PlayerExplorer';

class AuctionDashboard extends Component {
  constructor(props) {
    super(props);
    this.state = {
      roomData: null,
      localTimer: ROUND_TIMER_SEC,
      bidHistory: [],
      serverTimeOffset: 0,
      isConnected: true,
      reconnectedFlash: false,
      onlinePresence: [],
      activeTab: 'live', // 'live' | 'squads' | 'stats' | 'players'
      soldCelebration: null,
      unsoldCelebration: null,
      setCelebration: null,
      isProcessingSold: false,
      currentPlayerImage: null,
      showUnsoldConfirm: false,
      chatOpen: typeof window !== 'undefined' ? window.innerWidth >= 1100 : true,
      bidError: '',
      copiedInvite: false,
      soldTimeline: [],
    };
    this.timerInterval = null;
    this.celebrationTimeout = null;
    this.reconnectFlashTimeout = null;
    this.bidErrorTimeout = null;
    this.offsetListener = null;
    this.connListener = null;
    this.roomListener = null;
    this.presenceListener = null;
    this.wasDisconnected = false;
    this.roomRef = db && this.props.roomCode ? ref(db, `rooms/${this.props.roomCode}`) : null;
  }

  componentDidMount() {
    if (db && this.roomRef) {
      this.listenToRoom();
      this.listenToServerOffset();
      this.listenToConnection();
    }
    this.startLocalTimer();
  }

  componentDidUpdate(prevProps, prevState) {
    if (
      this.props.isHost &&
      prevState.localTimer > 0 &&
      this.state.localTimer === 0 &&
      this.state.roomData &&
      this.state.roomData.status === 'active' &&
      !this.state.roomData.paused &&
      !this.state.isProcessingSold
    ) {
      this.setState({ isProcessingSold: true }, () => {
        setTimeout(() => this.handleSold(), 600);
      });
    }
  }

  componentWillUnmount() {
    clearInterval(this.timerInterval);
    clearTimeout(this.celebrationTimeout);
    clearTimeout(this.reconnectFlashTimeout);
    clearTimeout(this.bidErrorTimeout);
    if (this.roomListener) this.roomListener();
    if (this.offsetListener) this.offsetListener();
    if (this.connListener) this.connListener();
    if (this.presenceListener) this.presenceListener();
  }

  listenToServerOffset = () => {
    const offsetRef = ref(db, '.info/serverTimeOffset');
    this.offsetListener = onValue(offsetRef, (snap) => {
      this.setState({ serverTimeOffset: snap.val() || 0 });
    });
  };

  listenToConnection = () => {
    if (!db || !this.props.roomCode) return;
    const connectedRef = ref(db, '.info/connected');
    this.connListener = onValue(connectedRef, (snap) => {
      const connected = snap.val() === true;
      if (connected) {
        this.registerPresence();
        if (this.wasDisconnected) {
          this.wasDisconnected = false;
          this.setState({ isConnected: true, reconnectedFlash: true });
          clearTimeout(this.reconnectFlashTimeout);
          this.reconnectFlashTimeout = setTimeout(() => {
            this.setState({ reconnectedFlash: false });
          }, 3500);
        } else {
          this.setState({ isConnected: true });
        }
      } else {
        this.wasDisconnected = true;
        this.setState({ isConnected: false });
      }
    });
  };

  registerPresence = () => {
    if (!db || !this.props.roomCode) return;
    const sessionId = getPresenceSessionId();
    const myTeam = (this.state.roomData?.teams || this.props.teams || []).find(
      (t) => String(t.id) === String(this.props.myTeamId)
    );
    const pRef = ref(db, `rooms/${this.props.roomCode}/presence/${sessionId}`);
    onDisconnect(pRef).remove();
    set(pRef, {
      sessionId,
      uid: this.props.userUid || null,
      name: this.props.userName || myTeam?.ownerName || 'Viewer',
      teamId: this.props.isSpectator ? null : (this.props.myTeamId || null),
      teamName: this.props.isSpectator ? 'Spectator' : (myTeam?.name || 'Host'),
      isHost: !!this.props.isHost,
      isSpectator: !!this.props.isSpectator,
      onlineAt: Date.now(),
    });
  };

  listenToRoom = () => {
    if (!db || !this.roomRef) return;
    this.roomListener = onValue(this.roomRef, (snapshot) => {
      const data = snapshot.val();
      if (!data) return;

      const prevIndex = this.state.roomData ? this.state.roomData.currentPlayerIndex : -1;
      const prevCelTs = this.state.roomData?.celebration?.ts || null;
      this.setState({ roomData: data });

      const currentPool = this.getPlayersPool(data);
      if (data.currentPlayerIndex !== prevIndex && currentPool[data.currentPlayerIndex]) {
        this.fetchPlayerImage(currentPool[data.currentPlayerIndex].name);
      }

      const history = data.bidHistory
        ? toArray(data.bidHistory).sort((a, b) => (b.ts || 0) - (a.ts || 0))
        : [];
      this.setState({ bidHistory: history });

      // Broadcast celebrations once per unique ts
      const cel = data.celebration;
      if (cel && cel.ts && cel.ts !== prevCelTs) {
        if (cel.type === 'sold') {
          this.setState({ soldCelebration: cel, unsoldCelebration: null });
          clearTimeout(this.celebrationTimeout);
          this.celebrationTimeout = setTimeout(() => {
            this.setState({ soldCelebration: null });
          }, 3200);
        } else if (cel.type === 'unsold') {
          this.setState({ unsoldCelebration: cel, soldCelebration: null });
          clearTimeout(this.celebrationTimeout);
          this.celebrationTimeout = setTimeout(() => {
            this.setState({ unsoldCelebration: null });
          }, 2800);
        }
      }

      // Build sold timeline from teams
      if (data.teams) {
        const timeline = [];
        toArray(data.teams).forEach((t) => {
          toArray(t.players).forEach((p) => {
            timeline.push({ ...p, teamName: t.name, ownerName: t.ownerName, teamId: t.id });
          });
        });
        timeline.sort((a, b) => (b.soldAt || 0) - (a.soldAt || 0));
        this.setState({ soldTimeline: timeline });
      }
    });

    const presenceRef = ref(db, `rooms/${this.props.roomCode}/presence`);
    this.presenceListener = onValue(presenceRef, (snap) => {
      this.setState({ onlinePresence: toArray(snap.val()) });
    });
  };

  getPlayersPool = (data = this.state.roomData) => {
    if (data?.playersPool && data.playersPool.length > 0) return data.playersPool;
    return this.props.players || [];
  };

  fetchPlayerImage = async (playerName) => {
    this.setState({ currentPlayerImage: null });
    try {
      const res = await fetch(
        `https://en.wikipedia.org/w/api.php?action=query&prop=pageimages&format=json&piprop=original&titles=${encodeURIComponent(playerName)}&origin=*`
      );
      const data = await res.json();
      const pages = data?.query?.pages || {};
      const pageId = Object.keys(pages)[0];
      if (pageId && pageId !== '-1' && pages[pageId].original?.source) {
        this.setState({ currentPlayerImage: pages[pageId].original.source });
      }
    } catch {
      // Fallback to stored avatar URL gracefully
    }
  };

  startLocalTimer = () => {
    this.timerInterval = setInterval(() => {
      const { roomData, serverTimeOffset } = this.state;
      if (roomData && roomData.endTime && roomData.status === 'active' && !roomData.paused) {
        const now = Date.now() + serverTimeOffset;
        const remaining = Math.max(0, Math.ceil((roomData.endTime - now) / 1000));
        this.setState({ localTimer: Math.min(ROUND_TIMER_SEC, remaining) });
      } else if (roomData && roomData.paused && typeof roomData.pausedRemaining === 'number') {
        this.setState({ localTimer: roomData.pausedRemaining });
      } else if (roomData && roomData.status !== 'active') {
        this.setState({ localTimer: ROUND_TIMER_SEC });
      }
    }, 250);
  };

  showBidError = (msg) => {
    this.setState({ bidError: msg });
    clearTimeout(this.bidErrorTimeout);
    this.bidErrorTimeout = setTimeout(() => this.setState({ bidError: '' }), 3000);
  };

  logActivity = async (type, message) => {
    if (!db || !this.props.roomCode) return;
    try {
      await push(ref(db, `rooms/${this.props.roomCode}/activity`), makeActivityEntry(type, message));
    } catch {
      // non-critical
    }
  };

  handleWait = async () => {
    if (!this.roomRef || this.state.roomData?.paused) return;
    if (!this.props.isHost && this.props.isSpectator) return;
    await update(this.roomRef, {
      paused: true,
      pausedRemaining: this.state.localTimer,
      resumeRequested: false,
    });
    await this.logActivity('pause', `Auction paused by ${this.props.userName || 'Participant'} (${this.state.localTimer}s left)`);
  };

  handleRequestResume = async () => {
    if (!this.roomRef || this.props.isSpectator) return;
    await update(this.roomRef, { resumeRequested: true });
    await this.logActivity('system', `${this.props.userName || 'Owner'} requested to resume the auction`);
  };

  handleResume = async () => {
    if (!this.roomRef || !this.state.roomData?.paused || !this.props.isHost) return;
    const { serverTimeOffset, localTimer, roomData } = this.state;
    const now = Date.now() + serverTimeOffset;
    const secondsLeft = Math.max(3, roomData.pausedRemaining ?? localTimer ?? ROUND_TIMER_SEC);
    const newEndTime = now + secondsLeft * 1000;
    await update(this.roomRef, {
      paused: false,
      pausedRemaining: null,
      resumeRequested: false,
      endTime: newEndTime,
    });
    await this.logActivity('resume', `Auction resumed by Admin (${secondsLeft}s remaining)`);
  };

  handleUnsoldClick = () => {
    if (!this.props.isHost) return;
    this.setState({ showUnsoldConfirm: true });
  };

  handleConfirmUnsold = async () => {
    this.setState({ showUnsoldConfirm: false });
    if (!this.roomRef || !this.props.isHost) return;
    this.setState({ isProcessingSold: true }, () => this.handleSold(true));
  };

  handleForceSell = async () => {
    if (!this.props.isHost || !this.state.roomData?.highestBidderId) return;
    this.setState({ isProcessingSold: true }, () => this.handleSold(false));
  };

  isTeamInactive = (team, minBidPrice) => {
    const { roomData } = this.state;
    const restedTeams = toArray(roomData?.restedTeams);
    if (restedTeams.includes(team.id)) return true;
    if (toArray(team.players).length >= MAX_SQUAD_SIZE) return true;
    if (Number(team.purse) < minBidPrice) return true;
    return false;
  };

  isTeamRested = (teamId) => {
    return toArray(this.state.roomData?.restedTeams).includes(teamId);
  };

  handleRest = async (team) => {
    if (!this.roomRef || this.props.isSpectator) return;
    if (!isAuthorizedTeamBidder(team, this.props.userUid, this.props.isSpectator)) {
      this.showBidError('Only the team owner can rest this team.');
      return;
    }
    const playerCount = toArray(team.players).length;
    if (playerCount < 11) {
      this.showBidError(`Need at least 11 players to REST (currently ${playerCount}).`);
      return;
    }
    const restedTeams = toArray(this.state.roomData?.restedTeams);
    if (restedTeams.includes(team.id)) return;
    const updatedRested = [...restedTeams, team.id];
    await update(this.roomRef, { restedTeams: updatedRested });
    await this.logActivity('system', `${team.name} opted to REST (${playerCount}/${MAX_SQUAD_SIZE} players)`);
    await this.checkAllTeamsDone(updatedRested);
  };

  checkAllTeamsDone = async (restedTeams) => {
    const { roomData } = this.state;
    if (!roomData) return;
    const allDone = toArray(roomData.teams).every((t) => {
      if (toArray(restedTeams).includes(t.id)) return true;
      if (toArray(t.players).length >= MAX_SQUAD_SIZE) return true;
      if (Number(t.purse) < 0.25) return true;
      return false;
    });
    if (allDone) {
      await this.finishAuction();
    }
  };

  /**
   * Authoritative, race-condition-free bid transaction.
   * Supports quick increments: +₹25L (0.25), +₹50L (0.50), +₹1Cr (1.00).
   * Resets server countdown to 15 seconds on every valid new bid.
   */
  handleBid = async (team, incrementCr = 0.25) => {
    if (this.props.isSpectator) {
      this.showBidError('Spectators cannot place bids.');
      return;
    }
    const { roomData, serverTimeOffset, isConnected } = this.state;
    if (!roomData || roomData.status !== 'active' || roomData.paused) return;
    if (!isConnected) {
      this.showBidError('Connection lost — waiting to reconnect before bidding.');
      return;
    }

    const pool = this.getPlayersPool(roomData);
    const player = pool[roomData.currentPlayerIndex];
    if (!player) return;

    const bidNonce = generateBidNonce(team.id);
    const bidTime = Date.now() + (serverTimeOffset || 0);
    let rejectedReason = null;

    try {
      const result = await runTransaction(this.roomRef, (current) => {
        if (!current) return current;
        if (current.status !== 'active' || current.paused) {
          rejectedReason = 'Bidding is paused or inactive.';
          return;
        }
        // Check server-authoritative deadline
        if (current.endTime && bidTime > current.endTime + 1500) {
          rejectedReason = 'Timer has already expired for this player.';
          return;
        }

        // Prevent duplicate bid retries after reconnection
        const nonces = current.lastBidNonces || {};
        if (nonces[bidNonce]) {
          return;
        }

        const curTeam = toArray(current.teams).find((t) => String(t.id) === String(team.id));
        if (!curTeam) {
          rejectedReason = 'Team not found.';
          return;
        }
        if (!isAuthorizedTeamBidder(curTeam, this.props.userUid, this.props.isSpectator)) {
          rejectedReason = 'You are not authorized to bid for this team.';
          return;
        }
        if (toArray(curTeam.players).length >= MAX_SQUAD_SIZE) {
          rejectedReason = 'Maximum squad size (18) reached.';
          return;
        }
        if (toArray(current.restedTeams).includes(curTeam.id)) {
          rejectedReason = 'Your team is resting.';
          return;
        }
        if (String(current.highestBidderId) === String(curTeam.id)) {
          rejectedReason = 'You already hold the highest bid.';
          return;
        }

        const basePrice = round2(current.reAuctionBasePrice || player.basePrice || 0.25);
        const curBid = round2(current.currentBid || basePrice);
        // On opening bid with no bidder yet, +0.25 opens at basePrice, higher quick buttons jump immediately
        const newBid = current.highestBidderId
          ? round2(curBid + incrementCr)
          : round2(incrementCr <= 0.25 ? basePrice : basePrice + incrementCr - 0.25);

        if (current.highestBidderId && newBid <= curBid) {
          rejectedReason = 'Bid must be higher than current bid.';
          return;
        }
        if (Number(curTeam.purse) < newBid) {
          rejectedReason = `Insufficient purse (${formatINR(curTeam.purse)} remaining).`;
          return;
        }

        // Always reset countdown to 15 seconds on valid new bid
        const newEndTime = bidTime + ROUND_TIMER_SEC * 1000;
        const bidKey = `bid_${bidTime}_${curTeam.id}`;
        const bidRecord = {
          teamId: curTeam.id,
          teamName: curTeam.name,
          ownerName: curTeam.ownerName || curTeam.name,
          amount: newBid,
          increment: incrementCr,
          ts: bidTime,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
          round: 'main',
          nonce: bidNonce,
        };

        current.currentBid = newBid;
        current.highestBidderId = curTeam.id;
        current.highestBidderName = curTeam.name;
        current.highestBidderOwner = curTeam.ownerName || curTeam.name;
        current.endTime = newEndTime;

        if (!current.bidHistory) current.bidHistory = {};
        current.bidHistory[bidKey] = bidRecord;

        // Persist complete bid history per player
        if (!current.playerBidHistory) current.playerBidHistory = {};
        const pKey = String(player.id);
        if (!current.playerBidHistory[pKey]) current.playerBidHistory[pKey] = {};
        current.playerBidHistory[pKey][bidKey] = bidRecord;

        // Track nonce (keep small)
        const nonceKeys = Object.keys(nonces);
        const trimmedNonces = {};
        nonceKeys.slice(-25).forEach((k) => { trimmedNonces[k] = true; });
        trimmedNonces[bidNonce] = true;
        current.lastBidNonces = trimmedNonces;

        if (!current.activity) current.activity = {};
        current.activity[bidKey] = makeActivityEntry(
          'bid',
          `${curTeam.name} (${curTeam.ownerName || curTeam.name}) bid ${formatINR(newBid)} on ${player.name}`
        );
        return current;
      });

      if (!result.committed && rejectedReason) {
        this.showBidError(rejectedReason);
      }
    } catch (error) {
      console.error('Bid transaction failed:', error);
      this.showBidError('Bid failed due to connection issue. Please try again.');
    }
  };

  finishAuction = async () => {
    const { roomData } = this.state;
    const teamsWithValidation = toArray(roomData?.teams).map((t) => ({
      ...t,
      qualified: toArray(t.players).length >= 11,
    }));
    await update(this.roomRef, {
      status: 'unsoldAuction',
      teams: teamsWithValidation,
      paused: false,
      mainAuctionEndedAt: new Date().toISOString(),
    });
    await this.logActivity('system', 'Main Auction ended — moving to Unsold Players Re-Auction');
  };

  startAuctionForPlayer = async (index) => {
    if (!this.props.isHost) return;
    let playerIndex = index;
    const pool = this.getPlayersPool();

    if (index === -1) {
      const { roomData } = this.state;
      if (!roomData) return;
      const unsoldPlayers = toArray(roomData.unsoldPlayers);

      const minBasePrice = Math.min(...pool.map((p) => Number(p.basePrice) || 0.25));
      const allTeamsInactive = toArray(roomData.teams).every((t) =>
        this.isTeamInactive(t, minBasePrice || 0.25)
      );
      if (allTeamsInactive) {
        await this.finishAuction();
        return;
      }

      const currentSet = roomData.currentSet || 1;
      const soldIds = new Set();
      const soldNames = new Set();
      toArray(roomData.teams).forEach((t) => {
        toArray(t.players).forEach((p) => {
          if (p.id !== undefined) soldIds.add(String(p.id));
          soldNames.add(String(p.name || '').trim().toLowerCase());
        });
      });
      const unsoldIds = new Set(unsoldPlayers.map((p) => String(p.id)));
      const unsoldNames = new Set(unsoldPlayers.map((p) => String(p.name || '').trim().toLowerCase()));

      const availableInSet = pool
        .map((p, i) => ({ ...p, originalIndex: i }))
        .filter(
          (p) =>
            p.set === currentSet &&
            !soldIds.has(String(p.id)) &&
            !soldNames.has(String(p.name || '').trim().toLowerCase()) &&
            !unsoldIds.has(String(p.id)) &&
            !unsoldNames.has(String(p.name || '').trim().toLowerCase())
        );

      if (availableInSet.length === 0) {
        const nextSet = currentSet + 1;
        if (nextSet > 4 || !PLAYER_SETS[nextSet]) {
          await this.finishAuction();
          return;
        }
        this.setState({ setCelebration: PLAYER_SETS[currentSet], isProcessingSold: false });
        await update(this.roomRef, {
          currentSet: nextSet,
          currentSetName: PLAYER_SETS[nextSet],
        });
        await this.logActivity('system', `Completed ${PLAYER_SETS[currentSet]} — advancing to ${PLAYER_SETS[nextSet]}`);
        setTimeout(() => {
          this.setState({ setCelebration: null });
          this.startAuctionForPlayer(-1);
        }, 2200);
        return;
      }

      playerIndex = availableInSet[Math.floor(Math.random() * availableInSet.length)].originalIndex;
    }

    const player = pool[playerIndex];
    if (!player) return;
    const now = Date.now() + this.state.serverTimeOffset;
    const basePrice = round2(player.basePrice || 0.25);
    this.setState({ isProcessingSold: false });

    try {
      await update(this.roomRef, {
        currentPlayerIndex: playerIndex,
        currentPlayerId: player.id,
        currentBid: basePrice,
        reAuctionBasePrice: null,
        highestBidderId: null,
        highestBidderName: null,
        highestBidderOwner: null,
        endTime: now + ROUND_TIMER_SEC * 1000,
        status: 'active',
        bidHistory: null,
        paused: false,
        pausedRemaining: null,
        resumeRequested: false,
        roundNonce: `r_${player.id}_${now}`,
      });
      await this.logActivity('system', `Now on the block: ${player.name} (${player.role} · Base ${formatINR(basePrice)})`);
    } catch (error) {
      console.error('Failed to start auction:', error);
      this.showBidError(`Error starting player: ${error.message}`);
    }
  };

  /**
   * Authoritative, atomic SOLD / UNSOLD finalization via Firebase transaction.
   * Prevents duplicate purchases, double purse deduction, and stale timer overwrites.
   */
  handleSold = async (forceUnsold = false) => {
    if (!this.roomRef || !this.props.isHost) {
      this.setState({ isProcessingSold: false });
      return;
    }

    const expectedRoundNonce = this.state.roomData?.roundNonce;
    const pool = this.getPlayersPool();
    let finalOutcome = null;

    try {
      await runTransaction(this.roomRef, (current) => {
        if (!current) return current;
        if (current.status !== 'active') return;
        if (expectedRoundNonce && current.roundNonce && current.roundNonce !== expectedRoundNonce) {
          return;
        }

        const curPool = current.playersPool && current.playersPool.length > 0 ? current.playersPool : pool;
        const player = curPool[current.currentPlayerIndex];
        if (!player) return current;

        const teams = toArray(current.teams);
        const alreadySold = teams.some((t) =>
          toArray(t.players).some(
            (p) => String(p.id) === String(player.id) || String(p.name || '').trim().toLowerCase() === String(player.name || '').trim().toLowerCase()
          )
        );

        const bidderId = forceUnsold ? null : current.highestBidderId;
        const winningPrice = round2(current.currentBid || player.basePrice || 0.25);

        if (bidderId && !alreadySold) {
          const buyingTeam = teams.find((t) => String(t.id) === String(bidderId));
          if (buyingTeam && Number(buyingTeam.purse) >= winningPrice && toArray(buyingTeam.players).length < MAX_SQUAD_SIZE) {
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
                      soldAt: Date.now(),
                      status: 'Sold',
                      auctionStatus: 'Sold',
                      auctionRound: 'main',
                    },
                  ],
                };
              }
              return t;
            });

            const isSteal = (player.rating || 0) >= 80 && winningPrice <= (player.basePrice || 0.25) * 1.25;
            const cel = {
              type: 'sold',
              playerName: player.name,
              teamName: buyingTeam.name,
              ownerName: buyingTeam.ownerName || buyingTeam.name,
              price: winningPrice,
              role: player.role,
              rating: player.rating,
              isSteal: !!isSteal,
              ts: Date.now(),
            };
            current.celebration = cel;
            current.status = 'waiting';
            current.paused = false;
            current.pausedRemaining = null;
            if (!current.activity) current.activity = {};
            current.activity[`sold_${Date.now()}`] = makeActivityEntry(
              'sold',
              `SOLD! ${player.name} → ${buyingTeam.name} (${buyingTeam.ownerName || buyingTeam.name}) for ${formatINR(winningPrice)}`
            );
            finalOutcome = cel;
            return current;
          }
        }

        // Unsold flow
        const unsoldList = toArray(current.unsoldPlayers);
        const alreadyUnsold = unsoldList.some(
          (p) => String(p.id) === String(player.id) || String(p.name || '').trim().toLowerCase() === String(player.name || '').trim().toLowerCase()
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
          role: player.role,
          rating: player.rating,
          ts: Date.now(),
        };
        current.celebration = cel;
        current.status = 'waiting';
        current.paused = false;
        current.pausedRemaining = null;
        if (!current.activity) current.activity = {};
        current.activity[`unsold_${Date.now()}`] = makeActivityEntry(
          'unsold',
          `UNSOLD: ${player.name} (${player.role}) — added to Re-Auction queue`
        );
        finalOutcome = cel;
        return current;
      });
    } catch (err) {
      console.error('handleSold transaction error:', err);
      this.setState({ isProcessingSold: false });
      return;
    }

    if (finalOutcome) {
      const delayMs = finalOutcome.type === 'sold' ? 3200 : 2800;
      setTimeout(async () => {
        try {
          await update(this.roomRef, { celebration: null });
          this.startAuctionForPlayer(-1);
        } catch {
          this.setState({ isProcessingSold: false });
        }
      }, delayMs);
    } else {
      this.setState({ isProcessingSold: false });
    }
  };

  handleCopyInvite = async () => {
    const link = buildInviteLink(this.props.roomCode);
    try {
      await navigator.clipboard.writeText(link);
      this.setState({ copiedInvite: true });
      setTimeout(() => this.setState({ copiedInvite: false }), 2000);
    } catch {
      prompt('Share this invite link:', link);
    }
  };

  render() {
    const {
      roomData,
      localTimer,
      bidHistory,
      soldCelebration,
      unsoldCelebration,
      setCelebration,
      chatOpen,
      soldTimeline,
      activeTab,
      isConnected,
      reconnectedFlash,
      onlinePresence,
      bidError,
      copiedInvite,
    } = this.state;

    if (!roomData) {
      return (
        <div className="container text-center py-20 text-secondary">
          <div className="text-xl font-bold text-accent animate-pulse">Connecting to Live Auction Room...</div>
        </div>
      );
    }

    const pool = this.getPlayersPool(roomData);
    const player = pool[roomData.currentPlayerIndex];
    if (!player) {
      return <div className="container text-center text-secondary py-20">Loading next player...</div>;
    }

    const displayImage = this.state.currentPlayerImage || player.image;
    const teams = toArray(roomData.teams);
    const unsoldPlayers = toArray(roomData.unsoldPlayers);
    const effectiveBasePrice = round2(roomData.reAuctionBasePrice || player.basePrice || 0.25);
    const currentBidPrice = round2(roomData.currentBid || effectiveBasePrice);
    const isPaused = !!roomData.paused;
    const resumeRequested = !!roomData.resumeRequested;
    const currentSetName = roomData.currentSetName || PLAYER_SETS[roomData.currentSet || 1] || 'SET 1 — BATSMEN';
    const isOverseas = player.isOverseas || (player.country && player.country !== 'India');
    const myTeam = teams.find((t) => String(t.id) === String(this.props.myTeamId));
    const isSpectator = !!this.props.isSpectator;
    const activityList = toArray(roomData.activity);

    let statusLabel = '🔴 LIVE';
    let statusClass = 'status-badge-live';
    if (isPaused) {
      statusLabel = '⏸ PAUSED';
      statusClass = 'status-badge-paused';
    } else if (roomData.status === 'waiting') {
      statusLabel = '⏳ WAITING';
      statusClass = 'status-badge-waiting';
    }

    if (roomData.status === 'finished') {
      return (
        <div className="container text-center pt-20">
          <h2 className="gradient-text text-5xl mb-8">Auction Concluded!</h2>
          <button className="btn btn-primary px-8 py-4 text-lg" onClick={() => this.props.setView('results')}>
            View Final Squads &amp; Leaderboard
          </button>
        </div>
      );
    }

    return (
      <div className="auction-layout-wrapper">
        {/* Connection Recovery Banner */}
        {!isConnected && (
          <div className="connection-banner connection-banner--offline">
            ⟳ Connection lost — reconnecting automatically and syncing server timer...
          </div>
        )}
        {reconnectedFlash && isConnected && (
          <div className="connection-banner connection-banner--restored">
            ✓ Reconnected! Current player, highest bid, and 15s server timer synchronized.
          </div>
        )}

        {/* Top Control & Navigation Bar */}
        <div className="auction-topbar glass mb-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="set-banner-inline">
              🏏 {currentSetName}
            </span>
            <span className={`status-badge ${statusClass}`}>{statusLabel}</span>
            <span className={`conn-pill ${isConnected ? 'online' : 'offline'}`}>
              {isConnected ? '● SYNCED' : '○ OFFLINE'}
            </span>
            {isSpectator && <span className="mini-tag mini-tag--gray">👁 SPECTATOR</span>}
            {this.props.roomCode && (
              <button type="button" className="btn-xs-outline" onClick={this.handleCopyInvite}>
                {copiedInvite ? '✓ Link Copied' : `Room: ${this.props.roomCode} · Invite`}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {myTeam && (
              <button
                type="button"
                className="btn-xs-outline"
                onClick={() =>
                  exportTeamExcel(teams, myTeam.id, {
                    roomCode: this.props.roomCode,
                    startingPurse: STARTING_PURSE_CR,
                  })
                }
              >
                My Excel
              </button>
            )}
            {this.props.isHost && (
              <>
                <button
                  type="button"
                  className="btn-xs-outline"
                  onClick={() =>
                    exportAllTeamsExcel(teams, this.props.roomCode, {
                      startingPurse: STARTING_PURSE_CR,
                      playersPool: pool,
                      unsoldPlayers,
                    })
                  }
                >
                  All Teams Excel
                </button>
                <button
                  type="button"
                  className="btn-xs-primary"
                  onClick={() => {
                    if (window.confirm('End Main Auction now and proceed to Unsold Players Re-Auction?')) {
                      this.finishAuction();
                    }
                  }}
                >
                  Go to Unsold Round →
                </button>
              </>
            )}
          </div>
        </div>

        {/* Workspace Section Tabs */}
        <div className="workspace-tabs mb-5">
          <button
            type="button"
            className={`workspace-tab ${activeTab === 'live' ? 'active' : ''}`}
            onClick={() => this.setState({ activeTab: 'live' })}
          >
            🔥 Live Auction
          </button>
          <button
            type="button"
            className={`workspace-tab ${activeTab === 'squads' ? 'active' : ''}`}
            onClick={() => this.setState({ activeTab: 'squads' })}
          >
            🛡️ Team Dashboards
          </button>
          <button
            type="button"
            className={`workspace-tab ${activeTab === 'stats' ? 'active' : ''}`}
            onClick={() => this.setState({ activeTab: 'stats' })}
          >
            📊 Auction Stats
          </button>
          <button
            type="button"
            className={`workspace-tab ${activeTab === 'players' ? 'active' : ''}`}
            onClick={() => this.setState({ activeTab: 'players' })}
          >
            🔍 Search Players ({pool.length})
          </button>
        </div>

        {/* Overlays */}
        {setCelebration && (
          <div className="set-complete-overlay">
            <div className="set-complete-card">
              <div className="text-5xl mb-3">✅</div>
              <div className="text-3xl font-black text-accent mb-2">{setCelebration}</div>
              <div className="text-secondary text-lg">SET COMPLETE!</div>
              <div className="text-sm text-secondary mt-2 animate-pulse">Moving to next set...</div>
            </div>
          </div>
        )}

        {soldCelebration && (
          <div className="sold-overlay" onClick={() => this.setState({ soldCelebration: null })}>
            <div className="sold-card">
              <div className="sold-title">{soldCelebration.isSteal ? 'STEAL OF THE AUCTION!' : 'PLAYER SOLD!'}</div>
              <div className="sold-player-name">{soldCelebration.playerName}</div>
              <div className="sold-team-name">
                Sold to {soldCelebration.teamName}
                {soldCelebration.ownerName ? ` (${soldCelebration.ownerName})` : ''}
              </div>
              <div className="sold-price">{formatINR(soldCelebration.price)}</div>
              <div className="sold-details">
                <span className="sold-detail-chip">{soldCelebration.role}</span>
                {soldCelebration.rating ? <span className="sold-detail-chip">⭐ {soldCelebration.rating}</span> : null}
              </div>
              <button
                type="button"
                className="btn btn-outline px-8 py-2"
                onClick={(e) => {
                  e.stopPropagation();
                  this.setState({ soldCelebration: null });
                }}
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {unsoldCelebration && (
          <div className="unsold-overlay" onClick={() => this.setState({ unsoldCelebration: null })}>
            <div className="unsold-card">
              <div className="unsold-title">UNSOLD</div>
              <div className="sold-player-name">{unsoldCelebration.playerName}</div>
              <div className="unsold-subtitle">No valid bids received</div>
              <div className="sold-details">
                <span className="sold-detail-chip">{unsoldCelebration.role}</span>
              </div>
              <div className="unsold-note">Queued for Unsold Players Re-Auction</div>
            </div>
          </div>
        )}

        {this.state.showUnsoldConfirm && (
          <div className="modal-overlay">
            <div className="modal-card">
              <div className="text-3xl mb-3">⚠️</div>
              <div className="text-xl font-black text-danger mb-2">Mark as UNSOLD?</div>
              <div className="text-secondary text-sm mb-6">
                <strong>{player.name}</strong> will be immediately marked UNSOLD and sent to the Re-Auction list.
              </div>
              <div className="flex gap-3 justify-center">
                <button type="button" className="btn btn-danger px-6 py-2 font-bold" onClick={this.handleConfirmUnsold}>
                  Yes, Mark Unsold
                </button>
                <button type="button" className="btn btn-outline px-6 py-2" onClick={() => this.setState({ showUnsoldConfirm: false })}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB: TEAM OWNER DASHBOARDS */}
        {activeTab === 'squads' && (
          <TeamOwnerDashboard
            teams={teams}
            myTeamId={this.props.myTeamId}
            roomCode={this.props.roomCode}
            startingPurse={STARTING_PURSE_CR}
            onlinePresence={onlinePresence}
          />
        )}

        {/* TAB: ADVANCED STATISTICS */}
        {activeTab === 'stats' && (
          <AuctionStatsPanel
            teams={teams}
            playersPool={pool}
            unsoldPlayers={unsoldPlayers}
            startingPurse={STARTING_PURSE_CR}
          />
        )}

        {/* TAB: SEARCH & FILTER PLAYERS */}
        {activeTab === 'players' && (
          <PlayerExplorer
            playersPool={pool}
            teams={teams}
            unsoldPlayers={unsoldPlayers}
            currentPlayerId={roomData.status === 'active' ? player.id : null}
            playerBidHistory={roomData.playerBidHistory || {}}
          />
        )}

        {/* TAB: LIVE AUCTION */}
        {activeTab === 'live' && (
          <div className="relative">
            {this.props.isHost && roomData.status === 'waiting' && !this.state.isProcessingSold && !soldCelebration && !setCelebration && (
              <div className="glass p-6 mb-6 text-center border-accent animate-fade-in">
                <h2 className="text-2xl font-black text-accent mb-2 uppercase tracking-widest">
                  Ready to Start Next Player?
                </h2>
                <p className="text-secondary text-sm mb-4">
                  Each player gets a 15-second countdown that resets whenever a valid new bid is placed.
                </p>
                <button
                  type="button"
                  className="btn btn-primary px-10 py-4 text-lg font-black"
                  onClick={() => this.startAuctionForPlayer(-1)}
                >
                  ▶ START NEXT PLAYER
                </button>
              </div>
            )}

            {bidError && <div className="alert-error mb-4 text-center">{bidError}</div>}

            <div className="auction-grid animate-fade-in">
              {/* LEFT: Current Player Card */}
              <div className="glass p-5 flex flex-col gap-3 mobile-order-2">
                <div className="player-image-container">
                  <img src={displayImage} alt={player.name} />
                  {player.rating ? <div className="player-rating-badge">{player.rating}</div> : null}
                </div>

                <div>
                  <h2 className="text-2xl text-accent font-black leading-tight">{player.name}</h2>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    <span className="mini-tag mini-tag--gold">{player.role}</span>
                    <span className="mini-tag mini-tag--gray">{player.iplTeam || 'IPL'}</span>
                    <span className={`mini-tag ${isOverseas ? 'mini-tag--blue' : 'mini-tag--green'}`}>
                      {player.country || 'India'} {isOverseas ? '(OS)' : '(IND)'}
                    </span>
                  </div>
                </div>

                <div className="base-price-banner">
                  <span className="text-xs text-secondary uppercase font-bold tracking-wider">Base Price</span>
                  <span className="text-xl font-black text-white">
                    {formatINR(effectiveBasePrice)}{' '}
                    <span className="text-xs text-secondary font-semibold">({effectiveBasePrice.toFixed(2)} Cr)</span>
                  </span>
                </div>

                {player.stats && (
                  <div className="stat-box">
                    <div className="text-xs text-accent font-bold mb-2 tracking-widest">CAREER STATS</div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>MTS: <span className="font-bold text-white">{player.stats.matches}</span></div>
                      {player.role !== 'Bowler' && <div>RUNS: <span className="font-bold text-white">{player.stats.runs}</span></div>}
                      {player.role !== 'Bowler' && <div>SR: <span className="font-bold text-white">{player.stats.strikeRate}</span></div>}
                      {(player.role === 'Bowler' || player.role === 'All-rounder') && <div>WKTS: <span className="font-bold text-white">{player.stats.wickets}</span></div>}
                      {(player.role === 'Bowler' || player.role === 'All-rounder') && <div>ECO: <span className="font-bold text-white">{player.stats.economy}</span></div>}
                    </div>
                  </div>
                )}

                {unsoldPlayers.length > 0 && (
                  <div className="unsold-badge-panel">
                    <span>⚡ {unsoldPlayers.length} player{unsoldPlayers.length > 1 ? 's' : ''} queued for Re-Auction</span>
                  </div>
                )}
              </div>

              {/* CENTER: 15s Timer + Highest Bid + Quick Bid Buttons + History */}
              <div className="flex flex-col gap-4 mobile-order-1">
                {/* Authoritative 15-Second Countdown */}
                <div className={`glass text-center p-5 relative ${roomData.status === 'active' && !isPaused ? 'border-accent' : ''}`}>
                  <div className="text-xs text-secondary font-bold tracking-widest uppercase mb-1">
                    {roomData.status === 'active' ? '15s Server Countdown (Resets on Bid)' : 'Auction Status'}
                  </div>
                  <div className={`text-6xl font-black ${localTimer <= 5 && roomData.status === 'active' && !isPaused ? 'text-danger animate-pulse' : 'text-accent'}`}>
                    {roomData.status === 'active' && !isPaused
                      ? `${localTimer}s`
                      : isPaused
                        ? `${localTimer}s`
                        : roomData.status.toUpperCase()}
                  </div>
                  {roomData.status === 'active' && (
                    <div className="timer-progress-track mt-3">
                      <div
                        className="timer-progress-fill"
                        style={{
                          width: `${Math.max(0, Math.min(100, (localTimer / ROUND_TIMER_SEC) * 100))}%`,
                          background: localTimer <= 5 ? '#ff4d4d' : '#d4af37',
                        }}
                      />
                    </div>
                  )}

                  {isPaused && (
                    <div className="paused-overlay animate-fade-in">
                      <div className="text-warning text-xl font-black tracking-widest mb-2">⏸ AUCTION PAUSED</div>
                      {resumeRequested && !this.props.isHost && (
                        <div className="text-success text-xs mb-2 animate-pulse">Resume requested — waiting for Admin...</div>
                      )}
                      {this.props.isHost ? (
                        <button type="button" className="btn btn-primary px-6 py-2 text-xs font-bold" onClick={this.handleResume}>
                          {resumeRequested ? '🔔 RESUME NOW' : '▶ RESUME AUCTION'}
                        </button>
                      ) : !isSpectator ? (
                        <button
                          type="button"
                          className="btn btn-outline border-success text-success px-5 py-2 text-xs font-bold"
                          onClick={this.handleRequestResume}
                          disabled={resumeRequested}
                        >
                          {resumeRequested ? '✓ Resume Requested' : 'Request Resume'}
                        </button>
                      ) : null}
                    </div>
                  )}
                </div>

                {/* Current Highest Bid & Quick Bids */}
                <div className="glass text-center p-6 flex-1 flex flex-col justify-center relative">
                  <div className="text-xs text-secondary mb-2 font-bold tracking-widest uppercase">
                    Current Highest Bid
                  </div>
                  <div className="text-5xl md:text-6xl font-black text-white">
                    {formatINR(currentBidPrice)}
                  </div>
                  <div className="text-xs text-secondary mt-1">{currentBidPrice.toFixed(2)} Cr</div>

                  {roomData.highestBidderName ? (() => {
                    const isMe = myTeam && String(roomData.highestBidderId) === String(myTeam.id);
                    return (
                      <div className={`leading-bidder-banner ${isMe ? 'mine' : 'other'}`}>
                        <div className="font-black text-sm md:text-base">
                          {isMe ? '🏆 YOU LEAD: ' : 'LEADING: '}
                          {roomData.highestBidderName.toUpperCase()}
                        </div>
                        <div className="text-xs opacity-90">
                          Owner: {roomData.highestBidderOwner || roomData.highestBidderName}
                        </div>
                      </div>
                    );
                  })() : (
                    <div className="text-xs text-secondary italic mt-3">
                      Opening bid starts at {formatINR(effectiveBasePrice)}
                    </div>
                  )}

                  {/* Quick Bid Buttons for Authorized Team Owner */}
                  {!isSpectator && myTeam && (
                    <div className="mt-5 w-full">
                      {(() => {
                        const isSquadFull = toArray(myTeam.players).length >= MAX_SQUAD_SIZE;
                        const isRested = this.isTeamRested(myTeam.id);
                        const isLeading = String(roomData.highestBidderId) === String(myTeam.id);
                        const canBidBase =
                          roomData.status === 'active' &&
                          localTimer > 0 &&
                          !isPaused &&
                          !isSquadFull &&
                          !isRested &&
                          !isLeading &&
                          isConnected;

                        return (
                          <>
                            <div className="quick-bid-grid">
                              {QUICK_BID_INCREMENTS.map((inc) => {
                                const targetBid = roomData.highestBidderId
                                  ? round2(currentBidPrice + inc.value)
                                  : round2(inc.value <= 0.25 ? effectiveBasePrice : effectiveBasePrice + inc.value - 0.25);
                                const affordable = Number(myTeam.purse) >= targetBid;
                                const disabled = !canBidBase || !affordable;
                                return (
                                  <button
                                    key={inc.label}
                                    type="button"
                                    className="quick-bid-btn"
                                    disabled={disabled}
                                    onClick={() => this.handleBid(myTeam, inc.value)}
                                  >
                                    <span className="quick-bid-inc">{inc.label}</span>
                                    <span className="quick-bid-total">→ {formatINR(targetBid)}</span>
                                  </button>
                                );
                              })}
                            </div>

                            {isLeading && (
                              <div className="text-xs text-success font-bold mt-2">
                                ✓ You hold the highest bid ({myTeam.name})
                              </div>
                            )}
                            {isSquadFull && (
                              <div className="text-xs text-danger font-bold mt-2">
                                Squad full ({MAX_SQUAD_SIZE}/{MAX_SQUAD_SIZE})
                              </div>
                            )}
                            <div className="text-xs text-secondary mt-2">
                              Your Remaining Purse: <strong className="text-accent">{formatINR(myTeam.purse)}</strong> · Slots Open:{' '}
                              <strong className="text-white">{Math.max(0, MAX_SQUAD_SIZE - toArray(myTeam.players).length)}</strong>
                            </div>

                            {/* Secondary Controls */}
                            <div className="flex flex-wrap gap-2 justify-center mt-4">
                              {roomData.status === 'active' && !isPaused && (
                                <button type="button" className="btn btn-outline border-warning text-warning py-2 px-4 text-xs" onClick={this.handleWait}>
                                  ⏸ Pause
                                </button>
                              )}
                              {(() => {
                                const count = toArray(myTeam.players).length;
                                const canRest = count >= 11;
                                return (
                                  <button
                                    type="button"
                                    className={`btn rest-btn py-2 px-4 text-xs ${isRested ? 'rest-btn--done' : ''}`}
                                    onClick={() => this.handleRest(myTeam)}
                                    disabled={isRested || isSquadFull}
                                    title={canRest ? 'Stop bidding safely' : `Need ${11 - count} more player(s)`}
                                  >
                                    {isRested ? '✅ RESTED' : canRest ? `REST (${count}/18)` : `REST (need ${11 - count})`}
                                  </button>
                                );
                              })()}
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  )}

                  {isSpectator && (
                    <div className="mt-4 p-3 rounded-lg bg-white/5 text-xs text-secondary">
                      👁 Watching in Spectator Mode — bidding controls are restricted to authorized team owners.
                    </div>
                  )}

                  {/* Admin / Host Auction Controls */}
                  {this.props.isHost && roomData.status === 'active' && (
                    <div className="host-control-strip mt-4">
                      <span className="text-[10px] uppercase font-black tracking-widest text-accent">Admin Controls</span>
                      <div className="flex flex-wrap gap-2 justify-center mt-2">
                        {!isPaused ? (
                          <button type="button" className="btn-xs-outline" onClick={this.handleWait}>
                            ⏸ Pause
                          </button>
                        ) : (
                          <button type="button" className="btn-xs-primary" onClick={this.handleResume}>
                            ▶ Resume
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-xs-primary"
                          style={{ background: '#00d084', color: '#050508' }}
                          disabled={!roomData.highestBidderId}
                          onClick={this.handleForceSell}
                        >
                          ✓ Sell Now
                        </button>
                        <button type="button" className="btn-xs-danger" onClick={this.handleUnsoldClick}>
                          ✕ Mark Unsold
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Live Bid History for Current Player */}
                <div className="glass p-4 max-h-[200px] overflow-y-auto">
                  <div className="flex justify-between items-center mb-2 pb-2 border-b border-white/10">
                    <h4 className="text-xs tracking-widest text-accent font-black uppercase">
                      Live Bid History — {player.name}
                    </h4>
                    <span className="text-[10px] text-secondary">{bidHistory.length} bid{bidHistory.length !== 1 ? 's' : ''}</span>
                  </div>
                  {bidHistory.length === 0 ? (
                    <div className="text-secondary text-center py-4 italic text-xs">Awaiting first bid...</div>
                  ) : (
                    bidHistory.map((bid, i) => {
                      const isMe = myTeam && String(bid.teamId) === String(myTeam.id);
                      return (
                        <div key={i} className="flex justify-between py-1.5 text-xs border-b border-white/5 last:border-0 px-1">
                          <span>
                            <strong style={{ color: isMe ? '#d4af37' : '#22c55e' }}>{bid.teamName}</strong>
                            {bid.ownerName && <span className="text-secondary"> ({bid.ownerName})</span>}{' '}
                            bid <strong className="text-white">{formatINR(bid.amount)}</strong>
                          </span>
                          <span className="text-secondary">{bid.time}</span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* RIGHT: Live Teams & Purse Summary */}
              <div className="glass p-5 mobile-order-3 flex flex-col gap-3 overflow-y-auto" style={{ maxHeight: '84vh' }}>
                <div className="flex justify-between items-center border-b border-white/10 pb-2">
                  <h3 className="text-accent tracking-widest font-black text-sm uppercase">
                    Teams ({teams.length})
                  </h3>
                  <button
                    type="button"
                    className="btn-xs-outline"
                    onClick={() => this.setState({ activeTab: 'squads' })}
                  >
                    Full View
                  </button>
                </div>

                <div className="flex flex-col gap-3">
                  {teams.map((team) => {
                    const inactive = this.isTeamInactive(team, 0.25);
                    const isLeading = String(roomData.highestBidderId) === String(team.id);
                    const squad = toArray(team.players);
                    const spent = round2(squad.reduce((s, p) => s + (Number(p.soldPrice) || 0), 0));
                    const online = onlinePresence.some(
                      (p) => (p.teamId && String(p.teamId) === String(team.id)) || (team.ownerUid && p.uid === team.ownerUid)
                    );
                    return (
                      <div
                        key={team.id}
                        className={`bg-panel p-3.5 rounded-lg border transition-all ${
                          isLeading
                            ? 'border-success'
                            : String(team.id) === String(this.props.myTeamId)
                              ? 'border-accent'
                              : 'border-white/10'
                        } ${inactive ? 'opacity-65' : ''}`}
                      >
                        <div className="flex justify-between items-start gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-sm text-white flex items-center gap-1.5 flex-wrap">
                              <span className={`presence-dot ${online ? 'online' : ''}`} />
                              <span>{team.name}</span>
                              {isLeading && <span className="mini-tag mini-tag--green">HIGHEST</span>}
                              {inactive && <span className="mini-tag mini-tag--red">REST</span>}
                            </div>
                            <div className="text-[10px] text-secondary mt-0.5">
                              Owner: {team.ownerName || team.name}
                            </div>
                          </div>
                          <div className="text-right flex-shrink-0">
                            <div className="text-accent font-black text-base">{formatINR(team.purse)}</div>
                            <div className="text-[10px] text-secondary">Spent: {formatINR(spent)}</div>
                          </div>
                        </div>
                        <div className="flex justify-between text-[10px] text-secondary mt-2 pt-2 border-t border-white/5">
                          <span>Squad: <strong className="text-white">{squad.length} / {MAX_SQUAD_SIZE}</strong></span>
                          <span>Slots: <strong className="text-success">{Math.max(0, MAX_SQUAD_SIZE - squad.length)}</strong></span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Smooth CSS Bottom Ticker (replaces deprecated <marquee>) */}
        {soldTimeline.length > 0 && createPortal(
          <div className="sold-ticker-bar">
            <div className="sold-ticker-track">
              {[...soldTimeline, ...soldTimeline].map((entry, i) => (
                <span key={i} className="sold-ticker-item">
                  <strong className="text-white">{entry.name}</strong> →{' '}
                  <span className="text-success">{entry.teamName}</span>{' '}
                  <strong className="text-accent">{formatINR(entry.soldPrice)}</strong>
                </span>
              ))}
            </div>
          </div>,
          document.body
        )}

        {/* Floating Live Chat, Activity, Online Participants & Voice */}
        <div className="floating-sidebar">
          {chatOpen && (
            <>
              <VoiceChat
                roomCode={this.props.roomCode}
                myName={myTeam?.name || this.props.userName || 'Viewer'}
              />
              <LiveChatPanel
                roomCode={this.props.roomCode}
                senderName={this.props.userName || myTeam?.ownerName || 'Viewer'}
                currentUserUid={this.props.userUid}
                isHost={this.props.isHost}
                isSpectator={isSpectator}
                participants={onlinePresence}
                activityLog={activityList}
              />
            </>
          )}
          <div className="chat-toggle-bar !mt-0">
            <button
              type="button"
              className="chat-toggle-btn w-full shadow-lg border border-accent border-opacity-30"
              onClick={() => this.setState((s) => ({ chatOpen: !s.chatOpen }))}
            >
              {chatOpen ? '▼ Hide Chat & Activity' : `▲ Chat · Activity · Online (${onlinePresence.length})`}
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export default AuctionDashboard;
