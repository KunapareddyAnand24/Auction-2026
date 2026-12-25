import React, { Component } from 'react';
import { createPortal } from 'react-dom';
import { db } from '../firebase';
import { ref, update, onValue, runTransaction, set, onDisconnect, push } from 'firebase/database';
import { PLAYER_SETS } from '../data/playersData';
import { round2 } from '../utils/fantasyScoring';
import {
  ROUND_TIMER_SEC,
  QUICK_BID_INCREMENTS,
  MIN_COMPULSORY_SQUAD_SIZE,
  PURSE_OPTIONS_CR,
  MAX_SQUAD_OPTIONS,
  formatINR,
  generateBidNonce,
  getPresenceSessionId,
  buildInviteLink,
  getRoomConfig,
  isRoomCreator,
  isAuthorizedTeamBidder,
  makeActivityEntry,
  toArray,
  getPlayerInitials,
  isPlaceholderImage,
} from '../utils/auctionHelpers';
import { exportTeamExcel, exportAllTeamsExcel } from '../utils/excelExport';
import VoiceChat from './VoiceChat';
import LiveChatPanel from './LiveChatPanel';
import TeamOwnerDashboard from './TeamOwnerDashboard';
import AuctionStatsPanel from './AuctionStatsPanel';
import PlayerExplorer from './PlayerExplorer';
import RoomConfigPanel from './RoomConfigPanel';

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
      activityTab: 'bids', // 'bids' | 'sold' | 'unsold'
      soldCelebration: null,
      unsoldCelebration: null,
      setCelebration: null,
      isProcessingSold: false,
      currentPlayerImage: null,
      photoFailed: false,
      showUnsoldConfirm: false,
      showConfigModal: false,
      savingConfig: false,
      configSavedNotice: '',
      chatOpen: false,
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
        setTimeout(() => this.handleSold(false), 600);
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
    this.setState({ currentPlayerImage: null, photoFailed: false });
    try {
      const res = await fetch(
        `https://en.wikipedia.org/w/api.php?action=query&prop=pageimages&format=json&piprop=original&titles=${encodeURIComponent(playerName)}&origin=*`
      );
      const data = await res.json();
      const pages = data?.query?.pages || {};
      const pageId = Object.keys(pages)[0];
      if (pageId && pageId !== '-1' && pages[pageId].original?.source) {
        this.setState({ currentPlayerImage: pages[pageId].original.source, photoFailed: false });
      }
    } catch {
      // gracefully fall back to stored image or clean monochrome badge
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

  handlePause = async () => {
    if (!this.roomRef || this.state.roomData?.paused) return;
    if (!this.props.isHost && this.props.isSpectator) return;
    await update(this.roomRef, {
      paused: true,
      pausedRemaining: this.state.localTimer,
      resumeRequested: false,
    });
    await this.logActivity('pause', `Auction paused by ${this.props.userName || 'Participant'} (${this.state.localTimer}s remaining)`);
  };

  handleRequestResume = async () => {
    if (!this.roomRef || this.props.isSpectator) return;
    await update(this.roomRef, { resumeRequested: true });
    await this.logActivity('system', `${this.props.userName || 'Owner'} requested to resume bidding`);
  };

  handleResume = async () => {
    if (!this.roomRef || !this.state.roomData?.paused || !this.props.isHost) return;
    const { serverTimeOffset, localTimer, roomData } = this.state;
    const now = Date.now() + serverTimeOffset;
    const secondsLeft = Math.max(3, roomData.pausedRemaining ?? localTimer ?? ROUND_TIMER_SEC);
    await update(this.roomRef, {
      paused: false,
      pausedRemaining: null,
      resumeRequested: false,
      endTime: now + secondsLeft * 1000,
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

  getConfig = (data = this.state.roomData) => getRoomConfig(data);

  handleSaveConfig = async (nextConfig) => {
    if (!this.roomRef) return;
    const validPurse = PURSE_OPTIONS_CR.includes(Number(nextConfig.initialPurse)) ? Number(nextConfig.initialPurse) : 100;
    const validMax = MAX_SQUAD_OPTIONS.includes(Number(nextConfig.maxSquadSize)) ? Number(nextConfig.maxSquadSize) : 18;

    this.setState({ savingConfig: true, configSavedNotice: '', bidError: '' });
    try {
      let rejected = '';
      const result = await runTransaction(this.roomRef, (current) => {
        if (!current) return current;
        if (!isRoomCreator(current, this.props.userUid, this.props.isHost)) {
          rejected = 'Only the Room Creator can modify room configuration.';
          return;
        }
        if (current.status !== 'waiting' || current.config?.locked) {
          rejected = 'Configuration is locked after the main auction starts.';
          return;
        }
        current.config = {
          initialPurse: validPurse,
          maxSquadSize: validMax,
          minSquadSize: MIN_COMPULSORY_SQUAD_SIZE,
          currency: 'INR',
          locked: false,
          updatedAt: new Date().toISOString(),
          updatedBy: this.props.userName || 'Room Creator',
        };
        if (Array.isArray(current.teams)) {
          current.teams = current.teams.map((t) => ({
            ...t,
            purse: toArray(t.players).length === 0 ? validPurse : t.purse,
          }));
        }
        return current;
      });
      if (!result.committed && rejected) {
        this.showBidError(rejected);
        this.setState({ savingConfig: false });
        return;
      }
      this.setState({
        savingConfig: false,
        configSavedNotice: `Saved: ₹${validPurse} Cr purse · Squad ${MIN_COMPULSORY_SQUAD_SIZE}–${validMax}`,
      });
      setTimeout(() => this.setState({ configSavedNotice: '' }), 3000);
    } catch (err) {
      this.showBidError(`Failed to save config: ${err.message}`);
      this.setState({ savingConfig: false });
    }
  };

  isTeamInactive = (team, minBidPrice) => {
    const cfg = this.getConfig();
    if (toArray(team.players).length >= cfg.maxSquadSize) return true;
    if (Number(team.purse) < minBidPrice) return true;
    return false;
  };

  handleBid = async (team, incrementCr = 0.25) => {
    if (this.props.isSpectator) {
      this.showBidError('Spectators cannot place bids.');
      return;
    }
    const { roomData, serverTimeOffset, isConnected } = this.state;
    if (!roomData || roomData.status !== 'active' || roomData.paused) return;
    if (!isConnected) {
      this.showBidError('Connection lost. Reconnecting before placing bid.');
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
        if (current.endTime && bidTime > current.endTime + 1500) {
          rejectedReason = 'Countdown expired for this player.';
          return;
        }

        const nonces = current.lastBidNonces || {};
        if (nonces[bidNonce]) return;

        const curTeam = toArray(current.teams).find((t) => String(t.id) === String(team.id));
        if (!curTeam) {
          rejectedReason = 'Team not found.';
          return;
        }
        if (!isAuthorizedTeamBidder(curTeam, this.props.userUid, this.props.isSpectator)) {
          rejectedReason = 'Not authorized to bid for this team.';
          return;
        }
        const curCfg = getRoomConfig(current);
        if (toArray(curTeam.players).length >= curCfg.maxSquadSize) {
          rejectedReason = `Maximum squad size (${curCfg.maxSquadSize}) reached.`;
          return;
        }
        if (String(current.highestBidderId) === String(curTeam.id)) {
          rejectedReason = 'You already hold the highest bid.';
          return;
        }

        const basePrice = round2(current.reAuctionBasePrice || player.basePrice || 0.25);
        const curBid = round2(current.currentBid || basePrice);
        const newBid = current.highestBidderId
          ? round2(curBid + incrementCr)
          : round2(incrementCr <= 0.25 ? basePrice : basePrice + incrementCr - 0.25);

        if (current.highestBidderId && newBid <= curBid) {
          rejectedReason = 'Bid must exceed current highest bid.';
          return;
        }
        if (Number(curTeam.purse) < newBid) {
          rejectedReason = `Insufficient purse (${formatINR(curTeam.purse)} remaining).`;
          return;
        }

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

        if (!current.playerBidHistory) current.playerBidHistory = {};
        const pKey = String(player.id);
        if (!current.playerBidHistory[pKey]) current.playerBidHistory[pKey] = {};
        current.playerBidHistory[pKey][bidKey] = bidRecord;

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
      this.showBidError('Bid failed due to connection error. Please retry.');
    }
  };

  finishAuction = async () => {
    const { roomData } = this.state;
    const cfg = this.getConfig(roomData);
    const teamsWithValidation = toArray(roomData?.teams).map((t) => ({
      ...t,
      qualified: toArray(t.players).length >= cfg.minSquadSize,
    }));
    await update(this.roomRef, {
      status: 'unsoldAuction',
      teams: teamsWithValidation,
      paused: false,
      'config/locked': true,
      mainAuctionEndedAt: new Date().toISOString(),
    });
    await this.logActivity('system', 'Main auction closed. Advancing to Unsold Players Re-Auction.');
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
        await this.logActivity('system', `Completed ${PLAYER_SETS[currentSet]}. Advancing to ${PLAYER_SETS[nextSet]}.`);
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
        'config/locked': true,
        bidHistory: null,
        paused: false,
        pausedRemaining: null,
        resumeRequested: false,
        roundNonce: `r_${player.id}_${now}`,
      });
      await this.logActivity('system', `On the block: ${player.name} (${player.role}, Base ${formatINR(basePrice)})`);
    } catch (error) {
      console.error('Failed to start auction:', error);
      this.showBidError(`Error starting player: ${error.message}`);
    }
  };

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
            (p) =>
              String(p.id) === String(player.id) ||
              String(p.name || '').trim().toLowerCase() === String(player.name || '').trim().toLowerCase()
          )
        );

        const bidderId = forceUnsold ? null : current.highestBidderId;
        const winningPrice = round2(current.currentBid || player.basePrice || 0.25);

        const curCfg = getRoomConfig(current);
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

            const cel = {
              type: 'sold',
              playerName: player.name,
              teamName: buyingTeam.name,
              ownerName: buyingTeam.ownerName || buyingTeam.name,
              price: winningPrice,
              role: player.role,
              rating: player.rating,
              ts: Date.now(),
            };
            current.celebration = cel;
            current.status = 'waiting';
            current.paused = false;
            current.pausedRemaining = null;
            if (!current.activity) current.activity = {};
            current.activity[`sold_${Date.now()}`] = makeActivityEntry(
              'sold',
              `SOLD: ${player.name} to ${buyingTeam.name} (${buyingTeam.ownerName || buyingTeam.name}) for ${formatINR(winningPrice)}`
            );
            finalOutcome = cel;
            return current;
          }
        }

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
          `UNSOLD: ${player.name} (${player.role}) queued for Re-Auction`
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
      prompt('Share invitation link:', link);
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
      activityTab,
      isConnected,
      reconnectedFlash,
      onlinePresence,
      bidError,
      copiedInvite,
      currentPlayerImage,
      photoFailed,
    } = this.state;

    if (!roomData) {
      return (
        <div className="t-live-grid">
          <div className="t-skeleton" style={{ height: '420px' }} />
          <div className="t-skeleton" style={{ height: '420px' }} />
          <div className="t-skeleton" style={{ height: '420px' }} />
        </div>
      );
    }

    const cfg = this.getConfig(roomData);
    const pool = this.getPlayersPool(roomData);
    const player = pool[roomData.currentPlayerIndex];
    if (!player) {
      return (
        <div className="t-card p-8 text-center text-secondary">
          Loading next player lot...
        </div>
      );
    }

    const canEditConfig = isRoomCreator(roomData, this.props.userUid, this.props.isHost);

    const realPhoto = currentPlayerImage || (!isPlaceholderImage(player.image) ? player.image : null);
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
    const isUrgent = roomData.status === 'active' && !isPaused && localTimer <= 5;
    const isLeadingMe = myTeam && String(roomData.highestBidderId) === String(myTeam.id);

    let liveStatusText = 'LIVE';
    let livePillClass = 't-pill--live';
    if (isPaused) {
      liveStatusText = 'PAUSED';
      livePillClass = 't-pill--gold';
    } else if (roomData.status === 'waiting') {
      liveStatusText = soldCelebration ? 'SOLD' : unsoldCelebration ? 'UNSOLD' : 'STANDBY';
      livePillClass = soldCelebration ? 't-pill--live' : unsoldCelebration ? 't-pill--danger' : 't-pill--neutral';
    }

    if (roomData.status === 'finished') {
      return (
        <div className="t-card p-10 text-center max-w-xl mx-auto mt-10">
          <div className="t-player-kicker">Session Complete</div>
          <h2 className="text-3xl font-extrabold text-primary mb-4">Auction Concluded</h2>
          <p className="text-secondary text-sm mb-6">
            All bidding rounds have finished. Review final squads, fantasy scores, and export Excel reports.
          </p>
          <button type="button" className="btn btn-primary" onClick={() => this.props.setView('results')}>
            View Final Standings
          </button>
        </div>
      );
    }

    return (
      <div className="t-panel-enter">
        {/* Connection Recovery Banner */}
        {!isConnected && (
          <div className="connection-banner connection-banner--offline">
            Connection interrupted. Reconnecting automatically and synchronizing authoritative server timer.
          </div>
        )}
        {reconnectedFlash && isConnected && (
          <div className="connection-banner connection-banner--restored">
            Connection restored. Current lot, highest bid, and countdown synchronized.
          </div>
        )}

        {/* Section 7: Compact Broadcast Auction Room Header */}
        <div className="t-room-header">
          <div className="t-room-meta">
            <span className="t-set-label">{currentSetName}</span>
            <span className={`t-pill ${livePillClass}`}>
              <span className={`t-status-dot ${isPaused ? 't-status-dot--warn' : roomData.status === 'active' ? 't-status-dot--live' : unsoldCelebration ? 't-status-dot--danger' : ''}`} />
              {liveStatusText}
            </span>
            <span className={`t-pill ${isConnected ? 't-pill--live' : 't-pill--danger'}`}>
              {isConnected ? 'SYNCED' : 'OFFLINE'}
            </span>
            {this.props.roomCode && (
              <span className="t-pill t-pill--neutral">
                ID: {this.props.roomCode}
              </span>
            )}
            <span className="t-pill t-pill--gold">
              ₹{cfg.initialPurse} Cr · {cfg.minSquadSize}–{cfg.maxSquadSize} Squad
            </span>
            {isSpectator && <span className="t-pill t-pill--neutral">SPECTATOR</span>}
          </div>

          <div className="t-room-actions">
            <button type="button" className="t-btn-sm" onClick={() => this.setState({ showConfigModal: true })}>
              Config
            </button>
            {this.props.roomCode && (
              <button type="button" className="t-btn-sm" onClick={this.handleCopyInvite}>
                {copiedInvite ? 'Copied Link' : 'Invite'}
              </button>
            )}
            {myTeam && (
              <button
                type="button"
                className="t-btn-sm"
                onClick={() =>
                  exportTeamExcel(teams, myTeam.id, {
                    roomCode: this.props.roomCode,
                    startingPurse: cfg.initialPurse,
                    maxSquadSize: cfg.maxSquadSize,
                    minSquadSize: cfg.minSquadSize,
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
                  className="t-btn-sm"
                  onClick={() =>
                    exportAllTeamsExcel(teams, this.props.roomCode, {
                      startingPurse: cfg.initialPurse,
                      maxSquadSize: cfg.maxSquadSize,
                      minSquadSize: cfg.minSquadSize,
                      playersPool: pool,
                      unsoldPlayers,
                    })
                  }
                >
                  All Teams Excel
                </button>
                <button
                  type="button"
                  className="t-btn-sm t-btn-sm--gold"
                  onClick={() => {
                    if (window.confirm('End Main Auction and proceed to Unsold Players Round?')) {
                      this.finishAuction();
                    }
                  }}
                >
                  Unsold Round
                </button>
              </>
            )}
          </div>
        </div>

        {/* Four Main Dashboard Section Tabs */}
        <nav className="t-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'live'}
            className={`t-tab ${activeTab === 'live' ? 't-tab--active' : ''}`}
            onClick={() => this.setState({ activeTab: 'live' })}
          >
            Live Auction
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'squads'}
            className={`t-tab ${activeTab === 'squads' ? 't-tab--active' : ''}`}
            onClick={() => this.setState({ activeTab: 'squads' })}
          >
            Team Dashboards
            <span className="t-tab-count">{teams.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'stats'}
            className={`t-tab ${activeTab === 'stats' ? 't-tab--active' : ''}`}
            onClick={() => this.setState({ activeTab: 'stats' })}
          >
            Auction Stats
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'players'}
            className={`t-tab ${activeTab === 'players' ? 't-tab--active' : ''}`}
            onClick={() => this.setState({ activeTab: 'players' })}
          >
            Search Players
            <span className="t-tab-count">{pool.length}</span>
          </button>
        </nav>

        {/* Broadcast Overlays */}
        {setCelebration && (
          <div className="set-complete-overlay">
            <div className="set-complete-card">
              <div className="t-player-kicker">Set Complete</div>
              <div className="text-2xl font-extrabold text-primary mb-2">{setCelebration}</div>
              <div className="text-secondary text-sm">Preparing next set...</div>
            </div>
          </div>
        )}

        {soldCelebration && (
          <div className="sold-overlay" onClick={() => this.setState({ soldCelebration: null })}>
            <div className="sold-card">
              <div className="sold-title">PLAYER SOLD</div>
              <div className="sold-player-name">{soldCelebration.playerName}</div>
              <div className="sold-team-name">
                {soldCelebration.teamName}
                {soldCelebration.ownerName ? ` — ${soldCelebration.ownerName}` : ''}
              </div>
              <div className="sold-price">{formatINR(soldCelebration.price)}</div>
              <div className="sold-details">
                <span className="sold-detail-chip">{soldCelebration.role}</span>
              </div>
              <button
                type="button"
                className="btn btn-outline mt-2"
                onClick={(e) => {
                  e.stopPropagation();
                  this.setState({ soldCelebration: null });
                }}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {unsoldCelebration && (
          <div className="unsold-overlay" onClick={() => this.setState({ unsoldCelebration: null })}>
            <div className="unsold-card">
              <div className="unsold-title">UNSOLD</div>
              <div className="sold-player-name">{unsoldCelebration.playerName}</div>
              <div className="unsold-subtitle">No qualifying bids received</div>
              <div className="unsold-note">Queued for Unsold Players Re-Auction</div>
            </div>
          </div>
        )}

        {this.state.showUnsoldConfirm && (
          <div className="modal-overlay">
            <div className="modal-card">
              <div className="t-player-kicker text-danger">Confirm Action</div>
              <div className="text-xl font-extrabold text-primary mb-2">Mark Player Unsold</div>
              <div className="text-secondary text-sm mb-6">
                {player.name} will be marked UNSOLD and moved to the Unsold Players Re-Auction queue.
              </div>
              <div className="flex gap-3 justify-center">
                <button type="button" className="btn btn-danger" onClick={this.handleConfirmUnsold}>
                  Confirm Unsold
                </button>
                <button type="button" className="btn btn-outline" onClick={() => this.setState({ showUnsoldConfirm: false })}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {this.state.showConfigModal && (
          <div className="modal-overlay" onClick={() => this.setState({ showConfigModal: false })}>
            <div className="max-w-xl w-full" onClick={(e) => e.stopPropagation()}>
              <RoomConfigPanel
                config={cfg}
                canEdit={canEditConfig}
                isLocked={cfg.locked}
                saving={this.state.savingConfig}
                savedNotice={this.state.configSavedNotice}
                onSave={this.handleSaveConfig}
                mode="live"
              />
              <button
                type="button"
                className="btn btn-outline w-full mt-3"
                onClick={() => this.setState({ showConfigModal: false })}
              >
                Close Configuration
              </button>
            </div>
          </div>
        )}

        {/* TAB 2: TEAM DASHBOARDS */}
        {activeTab === 'squads' && (
          <div className="t-panel-enter">
            <TeamOwnerDashboard
              teams={teams}
              myTeamId={this.props.myTeamId}
              roomCode={this.props.roomCode}
              startingPurse={cfg.initialPurse}
              maxSquadSize={cfg.maxSquadSize}
              minSquadSize={cfg.minSquadSize}
              onlinePresence={onlinePresence}
            />
          </div>
        )}

        {/* TAB 3: AUCTION STATS */}
        {activeTab === 'stats' && (
          <div className="t-panel-enter">
            <AuctionStatsPanel
              teams={teams}
              playersPool={pool}
              unsoldPlayers={unsoldPlayers}
              startingPurse={cfg.initialPurse}
              maxSquadSize={cfg.maxSquadSize}
              minSquadSize={cfg.minSquadSize}
            />
          </div>
        )}

        {/* TAB 4: SEARCH PLAYERS */}
        {activeTab === 'players' && (
          <div className="t-panel-enter">
            <PlayerExplorer
              playersPool={pool}
              teams={teams}
              unsoldPlayers={unsoldPlayers}
              currentPlayerId={roomData.status === 'active' ? player.id : null}
              playerBidHistory={roomData.playerBidHistory || {}}
            />
          </div>
        )}

        {/* TAB 1: LIVE AUCTION — THREE-COLUMN BROADCAST TERMINAL */}
        {activeTab === 'live' && (
          <div className="t-panel-enter">
            {this.props.isHost && roomData.status === 'waiting' && !this.state.isProcessingSold && !soldCelebration && !unsoldCelebration && !setCelebration && (
              <div className="t-ready-bar">
                <div>
                  <div className="t-player-kicker">Auction Control Ready</div>
                  <div className="text-lg font-extrabold text-primary">Call Next Player to the Block</div>
                  <div className="text-xs text-secondary">
                    Server-synchronized 15-second countdown resets automatically on every valid bid.
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => this.startAuctionForPlayer(-1)}
                >
                  Start Next Player
                </button>
              </div>
            )}

            {bidError && (
              <div className="alert-error mb-4 text-center">{bidError}</div>
            )}

            <div className="t-live-grid">
              {/* LEFT COLUMN — AUCTION CONTROL PANEL */}
              <aside className="t-card t-live-left-col">
                <div className="t-card-header">
                  <span className="t-card-title">Auction Control</span>
                  <span className="t-pill t-pill--neutral">{roomData.status === 'active' ? '15s Lot' : liveStatusText}</span>
                </div>
                <div className="t-card-body">
                  {/* Countdown Timer */}
                  <div className={`t-timer-block ${isUrgent ? 't-timer-block--urgent' : ''}`}>
                    <div className="t-timer-label">
                      {roomData.status === 'active'
                        ? (isPaused ? 'Timer Paused' : 'Time Remaining')
                        : 'Lot Status'}
                    </div>
                    {roomData.status === 'active' ? (
                      <>
                        <div className={`t-timer-value ${isUrgent ? 't-timer-value--urgent' : ''}`}>
                          {String(localTimer).padStart(2, '0')}s
                        </div>
                        <div className="t-timer-bar">
                          <div
                            className={`t-timer-bar-fill ${isUrgent ? 't-timer-bar-fill--urgent' : ''}`}
                            style={{ width: `${Math.max(0, Math.min(100, (localTimer / ROUND_TIMER_SEC) * 100))}%` }}
                          />
                        </div>
                      </>
                    ) : (
                      <div className={`t-timer-value t-timer-value--status ${soldCelebration ? 'text-success' : unsoldCelebration ? 'text-danger' : ''}`}>
                        {soldCelebration ? 'SOLD' : unsoldCelebration ? 'UNSOLD' : 'WAITING'}
                      </div>
                    )}
                  </div>

                  {/* Current Bid & Opening Bid */}
                  <div className="t-bid-readout">
                    <div className="t-bid-readout-row">
                      <span className="t-bid-readout-label">Current Highest Bid</span>
                      {roomData.highestBidderName && (
                        <span className="t-pill t-pill--live">Active</span>
                      )}
                    </div>
                    <div className="t-bid-readout-value">{formatINR(currentBidPrice)}</div>
                    <div className="t-bid-opening-row">
                      <span>Opening / Base Price</span>
                      <strong>{formatINR(effectiveBasePrice)}</strong>
                    </div>
                  </div>

                  {/* Quick Bid Buttons (Authorized Team Owner) */}
                  {!isSpectator && myTeam ? (() => {
                    const squadCount = toArray(myTeam.players).length;
                    const isSquadFull = squadCount >= cfg.maxSquadSize;
                    const minNeeded = Math.max(0, cfg.minSquadSize - squadCount);
                    const canBidBase =
                      roomData.status === 'active' &&
                      localTimer > 0 &&
                      !isPaused &&
                      !isSquadFull &&
                      !isLeadingMe &&
                      isConnected;

                    return (
                      <>
                        <div className="t-quick-bids">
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
                                className="t-quick-bid-btn"
                                disabled={disabled}
                                onClick={() => this.handleBid(myTeam, inc.value)}
                              >
                                <span className="t-qb-inc">{inc.label}</span>
                                <span className="t-qb-total">{formatINR(targetBid)}</span>
                              </button>
                            );
                          })}
                        </div>

                        {isLeadingMe && (
                          <div className="t-pill t-pill--gold w-full justify-center mb-3" style={{ padding: '7px 10px' }}>
                            Leading Bid — {myTeam.name}
                          </div>
                        )}
                        {isSquadFull && (
                          <div className="t-pill t-pill--danger w-full justify-center mb-3" style={{ padding: '7px 10px' }}>
                            Squad Full ({cfg.maxSquadSize}/{cfg.maxSquadSize})
                          </div>
                        )}

                        <div className="t-purse-summary">
                          <div className="t-mini-stat">
                            <div className="t-mini-stat-label">Remaining Purse</div>
                            <div className="t-mini-stat-val text-accent">{formatINR(myTeam.purse)}</div>
                          </div>
                          <div className="t-mini-stat">
                            <div className="t-mini-stat-label">Available Slots</div>
                            <div className="t-mini-stat-val">{Math.max(0, cfg.maxSquadSize - squadCount)} / {cfg.maxSquadSize}</div>
                          </div>
                        </div>
                        {minNeeded > 0 && (
                          <div className="t-pill t-pill--neutral w-full justify-center mb-3" style={{ padding: '6px 10px' }}>
                            Need {minNeeded} more to reach min {cfg.minSquadSize}
                          </div>
                        )}

                        {isPaused && !this.props.isHost && (
                          <button
                            type="button"
                            className="t-btn-sm t-btn-sm--success w-full mb-3"
                            style={{ height: '36px' }}
                            disabled={resumeRequested}
                            onClick={this.handleRequestResume}
                          >
                            {resumeRequested ? 'Resume Requested' : 'Request Resume'}
                          </button>
                        )}
                      </>
                    );
                  })() : isSpectator ? (
                    <div className="t-bid-readout text-center text-xs text-secondary">
                      Spectator Mode. Bidding is restricted to authorized team owners.
                    </div>
                  ) : null}

                  {/* Administrator Controls (Pause, Resume, Sell Now, Mark Unsold — NO RESET/REST) */}
                  {this.props.isHost && roomData.status === 'active' && (
                    <div className="t-admin-controls">
                      <div className="t-admin-controls-label">Administrator Controls</div>
                      <div className="t-admin-btn-grid">
                        {!isPaused ? (
                          <button type="button" className="t-btn-sm" onClick={this.handlePause}>
                            Pause
                          </button>
                        ) : (
                          <button type="button" className="t-btn-sm t-btn-sm--gold" onClick={this.handleResume}>
                            {resumeRequested ? 'Resume Now' : 'Resume'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="t-btn-sm t-btn-sm--success"
                          disabled={!roomData.highestBidderId}
                          onClick={this.handleForceSell}
                        >
                          Sell Now
                        </button>
                        <button
                          type="button"
                          className="t-btn-sm t-btn-sm--danger"
                          style={{ gridColumn: '1 / -1' }}
                          onClick={this.handleUnsoldClick}
                        >
                          Mark Unsold
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </aside>

              {/* CENTER COLUMN — PLAYER AUCTION DISPLAY */}
              <section className="t-player-stage t-live-center-col">
                <div className="t-player-hero">
                  <div className="t-player-photo-frame">
                    {realPhoto && !photoFailed ? (
                      <img
                        src={realPhoto}
                        alt={player.name}
                        onError={() => this.setState({ photoFailed: true })}
                      />
                    ) : (
                      <div className="t-player-fallback">
                        {getPlayerInitials(player.name)}
                        <span>No Photo</span>
                      </div>
                    )}
                    {player.rating ? (
                      <div className="t-player-rating-tag">RTG {player.rating}</div>
                    ) : null}
                  </div>

                  <div className="min-w-0 w-full">
                    <div className="t-player-kicker">
                      {currentSetName} · LOT #{roomData.currentPlayerIndex + 1}
                    </div>
                    <h1 className="t-player-name">{player.name}</h1>

                    <div className="t-player-meta-grid">
                      <div className="t-meta-item">
                        <div className="t-meta-label">Playing Role</div>
                        <div className="t-meta-value">{player.role}</div>
                      </div>
                      <div className="t-meta-item">
                        <div className="t-meta-label">Country</div>
                        <div className="t-meta-value">
                          {player.country || 'India'} {isOverseas ? '(OS)' : '(IND)'}
                        </div>
                      </div>
                      <div className="t-meta-item">
                        <div className="t-meta-label">IPL Franchise</div>
                        <div className="t-meta-value">{player.iplTeam || '—'}</div>
                      </div>
                    </div>

                    {/* Separated Base Price & Current Highest Bid Panels */}
                    <div className="t-price-split">
                      <div className="t-price-box">
                        <div className="t-price-box-label">Base Price</div>
                        <div className="t-price-box-value">{formatINR(effectiveBasePrice)}</div>
                        <div className="t-price-box-sub">{effectiveBasePrice.toFixed(2)} Cr</div>
                      </div>
                      <div className="t-price-box t-price-box--highest">
                        <div className="t-price-box-label">Current Highest Bid</div>
                        <div className="t-price-box-value">{formatINR(currentBidPrice)}</div>
                        <div className="t-price-box-sub">{currentBidPrice.toFixed(2)} Cr</div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Leading Team & Status Strip */}
                <div className={`t-leading-strip ${roomData.highestBidderName ? (isLeadingMe ? 't-leading-strip--mine' : 't-leading-strip--active') : ''}`}>
                  <div>
                    <div className="t-meta-label">
                      {roomData.highestBidderName ? 'Leading Bidder' : 'Auction Status'}
                    </div>
                    <div className="font-bold text-sm text-primary mt-0.5">
                      {roomData.highestBidderName
                        ? `${roomData.highestBidderName} — Owner: ${roomData.highestBidderOwner || roomData.highestBidderName}`
                        : 'Awaiting opening bid'}
                    </div>
                  </div>
                  <span className={`t-pill ${livePillClass}`}>{liveStatusText}</span>
                </div>

                {/* Career Statistics Strip */}
                <div className="t-career-stats-strip">
                  <div className="t-career-stat-cell">
                    <div className="t-career-stat-label">Matches</div>
                    <div className="t-career-stat-value">{player.stats?.matches ?? 0}</div>
                  </div>
                  <div className="t-career-stat-cell">
                    <div className="t-career-stat-label">Runs</div>
                    <div className="t-career-stat-value">{player.stats?.runs ?? 0}</div>
                  </div>
                  <div className="t-career-stat-cell">
                    <div className="t-career-stat-label">Strike Rate</div>
                    <div className="t-career-stat-value">{player.stats?.strikeRate ?? 0}</div>
                  </div>
                  <div className="t-career-stat-cell">
                    <div className="t-career-stat-label">Wickets</div>
                    <div className="t-career-stat-value">{player.stats?.wickets ?? 0}</div>
                  </div>
                  <div className="t-career-stat-cell">
                    <div className="t-career-stat-label">Economy</div>
                    <div className="t-career-stat-value">{player.stats?.economy ?? 0}</div>
                  </div>
                </div>
              </section>

              {/* RIGHT COLUMN — TEAM BIDDING STATUS */}
              <aside className="t-card t-live-teams-col">
                <div className="t-card-header">
                  <span className="t-card-title">Team Bidding Status</span>
                  <button
                    type="button"
                    className="t-btn-sm"
                    onClick={() => this.setState({ activeTab: 'squads' })}
                  >
                    Full View
                  </button>
                </div>
                <div className="t-team-status-list">
                  {teams.map((team) => {
                    const isLeading = String(roomData.highestBidderId) === String(team.id);
                    const isMine = String(team.id) === String(this.props.myTeamId);
                    const squad = toArray(team.players);
                    const spent = round2(squad.reduce((s, p) => s + (Number(p.soldPrice) || 0), 0));
                    const slotsLeft = Math.max(0, cfg.maxSquadSize - squad.length);
                    const minNeeded = Math.max(0, cfg.minSquadSize - squad.length);
                    const online = onlinePresence.some(
                      (p) => (p.teamId && String(p.teamId) === String(team.id)) || (team.ownerUid && p.uid === team.ownerUid)
                    );

                    return (
                      <div
                        key={team.id}
                        className={`t-team-status-card ${isLeading ? 't-team-status-card--leading' : isMine ? 't-team-status-card--mine' : ''}`}
                      >
                        <div className="t-ts-top">
                          <div className="min-w-0">
                            <div className="t-ts-name">
                              <span className={`t-status-dot ${online ? 't-status-dot--live' : ''}`} />
                              <span className="truncate">{team.name}</span>
                            </div>
                            <div className="t-ts-owner truncate">{team.ownerName || team.name}</div>
                          </div>
                          <div>
                            <div className="t-ts-purse">{formatINR(team.purse)}</div>
                            <div className="t-ts-spent">Spent {formatINR(spent)}</div>
                          </div>
                        </div>
                        <div className="t-ts-bottom">
                          <span>Squad {squad.length}/{cfg.maxSquadSize}</span>
                          <span>{minNeeded > 0 ? `Min -${minNeeded}` : `Slots ${slotsLeft}`}</span>
                          {isLeading ? (
                            <span className="text-success font-bold">HIGHEST BID</span>
                          ) : isMine ? (
                            <span className="text-accent font-bold">YOUR TEAM</span>
                          ) : (
                            <span>{slotsLeft === 0 ? 'FULL' : 'ACTIVE'}</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </aside>
            </div>

            {/* BOTTOM SECTION — AUCTION ACTIVITY (Recent Bids, Sold History, Unsold History) */}
            <section className="t-activity-section">
              <div className="t-activity-tabs">
                <button
                  type="button"
                  className={`t-activity-tab ${activityTab === 'bids' ? 't-activity-tab--active' : ''}`}
                  onClick={() => this.setState({ activityTab: 'bids' })}
                >
                  Recent Bids ({bidHistory.length})
                </button>
                <button
                  type="button"
                  className={`t-activity-tab ${activityTab === 'sold' ? 't-activity-tab--active' : ''}`}
                  onClick={() => this.setState({ activityTab: 'sold' })}
                >
                  Sold History ({soldTimeline.length})
                </button>
                <button
                  type="button"
                  className={`t-activity-tab ${activityTab === 'unsold' ? 't-activity-tab--active' : ''}`}
                  onClick={() => this.setState({ activityTab: 'unsold' })}
                >
                  Unsold History ({unsoldPlayers.length})
                </button>
              </div>
              <div className="t-activity-body">
                {activityTab === 'bids' && (
                  bidHistory.length === 0 ? (
                    <div className="text-secondary text-xs py-4">No bids placed on {player.name} yet.</div>
                  ) : (
                    bidHistory.map((b, i) => (
                      <div key={i} className="t-activity-row">
                        <div>
                          <strong className="text-primary">{b.teamName}</strong>
                          <span className="text-secondary"> — {b.ownerName || b.teamName}</span>
                          {i === 0 && <span className="t-pill t-pill--live ml-2">Leading</span>}
                        </div>
                        <strong className="text-accent">{formatINR(b.amount)}</strong>
                        <span className="text-xs text-secondary">{b.time}</span>
                      </div>
                    ))
                  )
                )}

                {activityTab === 'sold' && (
                  soldTimeline.length === 0 ? (
                    <div className="text-secondary text-xs py-4">No players sold yet in this session.</div>
                  ) : (
                    soldTimeline.slice(0, 40).map((entry, i) => (
                      <div key={i} className="t-activity-row">
                        <div>
                          <strong className="text-primary">{entry.name}</strong>
                          <span className="text-secondary"> ({entry.role}) — {entry.teamName}</span>
                        </div>
                        <strong className="text-success">{formatINR(entry.soldPrice)}</strong>
                        <span className="text-xs text-secondary">{entry.auctionStatus || 'Sold'}</span>
                      </div>
                    ))
                  )
                )}

                {activityTab === 'unsold' && (
                  unsoldPlayers.length === 0 ? (
                    <div className="text-secondary text-xs py-4">No unsold players recorded yet.</div>
                  ) : (
                    unsoldPlayers.map((p, i) => (
                      <div key={i} className="t-activity-row">
                        <div>
                          <strong className="text-primary">{p.name}</strong>
                          <span className="text-secondary"> ({p.role} · {p.iplTeam || 'IPL'})</span>
                        </div>
                        <span className="text-accent font-semibold">{formatINR(p.basePrice || 0.25)}</span>
                        <span className="t-pill t-pill--danger">Unsold</span>
                      </div>
                    ))
                  )
                )}
              </div>
            </section>
          </div>
        )}

        {/* Smooth Broadcast Bottom Ticker */}
        {soldTimeline.length > 0 && createPortal(
          <div className="sold-ticker-bar">
            <div className="sold-ticker-track">
              {[...soldTimeline, ...soldTimeline].map((entry, i) => (
                <span key={i} className="sold-ticker-item">
                  <strong className="text-primary">{entry.name}</strong> ·{' '}
                  <span className="text-success">{entry.teamName}</span> ·{' '}
                  <strong className="text-accent">{formatINR(entry.soldPrice)}</strong>
                </span>
              ))}
            </div>
          </div>,
          document.body
        )}

        {/* Floating Communications Drawer */}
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
              className="chat-toggle-btn w-full"
              onClick={() => this.setState((s) => ({ chatOpen: !s.chatOpen }))}
            >
              {chatOpen ? 'Close Communications' : `Communications (${onlinePresence.length})`}
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export default AuctionDashboard;
