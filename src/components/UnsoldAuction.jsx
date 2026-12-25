import React, { Component } from 'react';
import { ref, onValue, update, runTransaction, set, onDisconnect, push, get, query, limitToLast } from 'firebase/database';
import { db } from '../firebase';
import playersData from '../data/playersData';
import { deduplicatePlayers, round2 } from '../utils/fantasyScoring';
import {
  ROUND_TIMER_SEC,
  QUICK_BID_INCREMENTS,
  formatINR,
  generateBidNonce,
  getPresenceSessionId,
  getRoomConfig,
  getIncompleteTeams,
  isRoomCreator,
  isAuthorizedTeamBidder,
  makeActivityEntry,
  toArray,
} from '../utils/auctionHelpers';
import { exportTeamExcel, exportAllTeamsExcel } from '../utils/excelExport';
import TeamOwnerDashboard from './TeamOwnerDashboard';
import AuctionStatsPanel from './AuctionStatsPanel';
import PlayerExplorer from './PlayerExplorer';
import LiveChatPanel from './LiveChatPanel';

class UnsoldAuction extends Component {
  constructor(props) {
    super(props);
    this.state = {
      roomData: null,
      localTeams: props.teams || [],
      localUnsoldState: {
        activePlayerId: null,
        currentBid: 0,
        highestBidderId: null,
        highestBidderName: null,
        highestBidderOwner: null,
        status: 'waiting', // 'waiting' | 'active' | 'paused'
        endTime: null,
        bidHistory: [],
        skippedIds: [],
      },
      localTimer: ROUND_TIMER_SEC,
      serverTimeOffset: 0,
      isConnected: true,
      onlinePresence: [],
      activeTab: 'reauction', // 'reauction' | 'squads' | 'stats' | 'players'
      chatOpen: false,
      roleFilter: 'All',
      franchiseFilter: 'All',
      countryFilter: 'All',
      searchQuery: '',
      statusMessage: null,
      isProcessingResult: false,
      showConfirmFinal: false,
      acknowledgeIncomplete: false,
    };
    this.timerInterval = null;
    this.roomListener = null;
    this.offsetListener = null;
    this.connListener = null;
    this.presenceListener = null;
    this.resultTimeout = null;
    this.subListeners = [];
    this.playersPoolCache = null;
    this.liveSnapshot = {};
    this.roomRef = db && props.roomCode ? ref(db, `rooms/${props.roomCode}`) : null;
  }

  componentDidMount() {
    if (this.roomRef) {
      this.listenToRoom();
      this.listenToServerOffset();
      this.listenToConnection();
    }
    this.startLocalTimer();
  }

  componentWillUnmount() {
    clearInterval(this.timerInterval);
    clearTimeout(this.resultTimeout);
    clearTimeout(this.flushTimer);
    if (this.roomListener) this.roomListener();
    if (this.offsetListener) this.offsetListener();
    if (this.connListener) this.connListener();
    if (this.presenceListener) this.presenceListener();
    this.subListeners.forEach((unsub) => { if (typeof unsub === 'function') unsub(); });
    this.subListeners = [];
  }

  listenToServerOffset = () => {
    if (!db) return;
    this.offsetListener = onValue(ref(db, '.info/serverTimeOffset'), (snap) => {
      this.setState({ serverTimeOffset: snap.val() || 0 });
    });
  };

  listenToConnection = () => {
    if (!db || !this.props.roomCode) return;
    this.connListener = onValue(ref(db, '.info/connected'), (snap) => {
      const connected = snap.val() === true;
      this.setState({ isConnected: connected });
      if (connected) {
        const sessionId = getPresenceSessionId();
        const myTeam = this.getTeams().find((t) => String(t.id) === String(this.props.myTeamId));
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
      }
    });
  };

  listenToRoom = () => {
    if (!this.roomRef) return;
    const code = this.props.roomCode;

    // Fetch static playersPool once instead of downloading 110KB on every bid/chat event
    get(ref(db, `rooms/${code}/playersPool`))
      .then((snap) => {
        if (snap.exists()) {
          this.playersPoolCache = snap.val();
          this.flushSnapshot({});
        }
      })
      .catch(() => {});

    this.flushTimer = null;
    this.flushSnapshot = (patch) => {
      Object.assign(this.liveSnapshot, patch);
      if (this.flushTimer) return;
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.setState({
          roomData: {
            ...this.liveSnapshot,
            playersPool: this.playersPoolCache || playersData,
          },
        });
      }, 40);
    };

    ['teams', 'unsoldPlayers', 'unsoldAuction', 'config', 'hostUid'].forEach((field) => {
      this.subListeners.push(
        onValue(ref(db, `rooms/${code}/${field}`), (snap) => {
          this.flushSnapshot({ [field]: snap.val() });
        })
      );
    });
    this.subListeners.push(
      onValue(query(ref(db, `rooms/${code}/activity`), limitToLast(30)), (snap) => {
        this.flushSnapshot({ activity: snap.val() || {} });
      })
    );

    this.presenceListener = onValue(ref(db, `rooms/${code}/presence`), (snap) => {
      this.setState({ onlinePresence: toArray(snap.val()) });
    });
  };

  getMasterPool = () => {
    const pool = this.playersPoolCache || this.state.roomData?.playersPool;
    return deduplicatePlayers(pool && pool.length > 0 ? pool : playersData);
  };

  getTeams = () => {
    if (this.props.roomCode && this.state.roomData) {
      return toArray(this.state.roomData.teams);
    }
    return toArray(this.state.localTeams || this.props.teams);
  };

  getUnsoldState = () => {
    if (this.props.roomCode && this.state.roomData) {
      const ua = this.state.roomData.unsoldAuction || {};
      return {
        activePlayerId: ua.activePlayerId || null,
        currentBid: Number(ua.currentBid) || 0,
        highestBidderId: ua.highestBidderId || null,
        highestBidderName: ua.highestBidderName || null,
        highestBidderOwner: ua.highestBidderOwner || null,
        status: ua.status || 'waiting',
        endTime: ua.endTime || null,
        pausedRemaining: ua.pausedRemaining,
        bidHistory: ua.bidHistory ? toArray(ua.bidHistory).sort((a, b) => (b.ts || 0) - (a.ts || 0)) : [],
        skippedIds: toArray(ua.skippedIds),
      };
    }
    return this.state.localUnsoldState;
  };

  getSoldPlayerIds = (teams) => {
    const ids = new Set();
    const names = new Set();
    for (const t of teams) {
      for (const p of toArray(t.players)) {
        if (p.id !== undefined && p.id !== null) ids.add(String(p.id));
        if (p.name) names.add(String(p.name).trim().toLowerCase());
      }
    }
    return { ids, names };
  };

  getRemainingUnsoldPlayers = () => {
    const teams = this.getTeams();
    const masterPool = this.getMasterPool();
    const { ids, names } = this.getSoldPlayerIds(teams);
    const { skippedIds } = this.getUnsoldState();
    const skippedSet = new Set(skippedIds.map(String));

    return masterPool.filter((p) => {
      const isSold = ids.has(String(p.id)) || names.has(String(p.name).trim().toLowerCase());
      return !isSold && !skippedSet.has(String(p.id));
    });
  };

  getConfig = () => getRoomConfig(this.state.roomData);

  isTeamEligible = (team, minPrice = 0.25) => {
    const cfg = this.getConfig();
    const squadSize = toArray(team.players).length;
    const purse = Number(team.purse) || 0;
    return squadSize < cfg.maxSquadSize && purse >= minPrice;
  };

  startLocalTimer = () => {
    this.lastFinalizeRetryAt = 0;
    this.finalizeInFlight = false;
    this.timerInterval = setInterval(() => {
      const ua = this.getUnsoldState();
      if (ua.status === 'active' && ua.endTime) {
        const now = Date.now() + (this.state.serverTimeOffset || 0);
        const remaining = Math.max(0, Math.ceil((ua.endTime - now) / 1000));
        if (remaining !== this.state.localTimer) {
          this.setState({ localTimer: Math.min(ROUND_TIMER_SEC, remaining) });
        }

        const canFinalize = !this.props.roomCode || isRoomCreator(this.state.roomData, this.props.userUid, this.props.isHost);
        if (now >= ua.endTime && canFinalize && this.state.isConnected && !this.finalizeInFlight) {
          if (now - this.lastFinalizeRetryAt >= 1000) {
            this.lastFinalizeRetryAt = now;
            this.finalizeInFlight = true;
            this.setState({ isProcessingResult: true }, async () => {
              try {
                await this.finalizeCurrentPlayer(false);
              } finally {
                this.finalizeInFlight = false;
              }
            });
          }
        }
      } else if (ua.status === 'paused' && typeof ua.pausedRemaining === 'number') {
        if (this.state.localTimer !== ua.pausedRemaining) {
          this.setState({ localTimer: ua.pausedRemaining });
        }
      } else if (ua.status !== 'active') {
        if (this.state.localTimer !== ROUND_TIMER_SEC && ua.status === 'waiting') {
          this.setState({ localTimer: ROUND_TIMER_SEC });
        }
      }
    }, 250);
  };

  showToast = (text, type = 'info') => {
    this.setState({ statusMessage: { text, type } });
    setTimeout(() => {
      if (this.state.statusMessage?.text === text) {
        this.setState({ statusMessage: null });
      }
    }, 3500);
  };

  logActivity = async (type, message) => {
    if (!db || !this.props.roomCode) return;
    try {
      await push(ref(db, `rooms/${this.props.roomCode}/activity`), makeActivityEntry(type, message));
    } catch {
      // ignore
    }
  };

  handleSelectPlayer = async (player) => {
    if (this.props.isSpectator) {
      this.showToast('Spectators cannot nominate players.', 'error');
      return;
    }
    const teams = this.getTeams();
    const myTeam = teams.find((t) => String(t.id) === String(this.props.myTeamId));
    const canNominate =
      this.props.isHost ||
      !this.props.roomCode ||
      (myTeam && this.isTeamEligible(myTeam, player.basePrice || 0.25));
    if (!canNominate) {
      this.showToast('Only eligible teams with available slots and purse can nominate.', 'error');
      return;
    }

    const { ids, names } = this.getSoldPlayerIds(teams);
    if (ids.has(String(player.id)) || names.has(String(player.name).trim().toLowerCase())) {
      this.showToast(`${player.name} is already sold and cannot be nominated again.`, 'error');
      return;
    }

    const ua = this.getUnsoldState();
    if (ua.status === 'active') {
      this.showToast('Complete the current bidding round first.', 'error');
      return;
    }

    const basePrice = round2(player.basePrice || 0.25);
    const now = Date.now() + this.state.serverTimeOffset;
    const endTime = now + ROUND_TIMER_SEC * 1000;

    if (this.roomRef) {
      await runTransaction(this.roomRef, (current) => {
        if (!current) return current;
        const alreadySold = toArray(current.teams).some((t) =>
          toArray(t.players).some(
            (p) =>
              String(p.id) === String(player.id) ||
              String(p.name || '').trim().toLowerCase() === player.name.trim().toLowerCase()
          )
        );
        if (alreadySold) return;
        if (current.unsoldAuction?.status === 'active') return;

        current.unsoldAuction = {
          ...(current.unsoldAuction || {}),
          activePlayerId: player.id,
          activePlayerName: player.name,
          currentBid: basePrice,
          highestBidderId: null,
          highestBidderName: null,
          highestBidderOwner: null,
          status: 'active',
          endTime,
          pausedRemaining: null,
          bidHistory: null,
        };
        if (!current.activity) current.activity = {};
        current.activity[`nom_${now}`] = makeActivityEntry(
          'system',
          `${player.name} nominated for Unsold Re-Auction by ${myTeam?.name || this.props.userName || 'Admin'} at ${formatINR(basePrice)}`
        );
        return current;
      });
    } else {
      this.setState({
        localUnsoldState: {
          ...this.state.localUnsoldState,
          activePlayerId: player.id,
          currentBid: basePrice,
          highestBidderId: null,
          highestBidderName: null,
          highestBidderOwner: null,
          status: 'active',
          endTime,
          bidHistory: [],
        },
        localTimer: ROUND_TIMER_SEC,
        isProcessingResult: false,
      });
    }

    this.setState({ activeTab: 'reauction' });
    this.showToast(`${player.name} entered Unsold Re-Auction at ${formatINR(basePrice)}!`, 'success');
  };

  handleBid = async (team, incrementCr = 0.25) => {
    if (this.props.isSpectator) {
      this.showToast('Spectators cannot bid.', 'error');
      return;
    }
    const ua = this.getUnsoldState();
    if (ua.status !== 'active' || !ua.activePlayerId) return;

    const masterPool = this.getMasterPool();
    const player = masterPool.find((p) => String(p.id) === String(ua.activePlayerId));
    if (!player) return;

    const basePrice = round2(player.basePrice || 0.25);
    const nextBid = ua.highestBidderId
      ? round2(ua.currentBid + incrementCr)
      : round2(incrementCr <= 0.25 ? basePrice : basePrice + incrementCr - 0.25);

    if (String(ua.highestBidderId) === String(team.id)) return;
    if (!this.isTeamEligible(team, nextBid)) {
      this.showToast('Ineligible to bid (squad full or insufficient purse).', 'error');
      return;
    }

    const bidTime = Date.now() + this.state.serverTimeOffset;
    const bidNonce = generateBidNonce(team.id);

    if (this.roomRef) {
      let rejectedReason = null;
      const result = await runTransaction(this.roomRef, (current) => {
        if (!current || !current.unsoldAuction) return current;
        const curUa = current.unsoldAuction;
        if (curUa.status !== 'active' || String(curUa.activePlayerId) !== String(player.id)) {
          rejectedReason = 'Bidding round is no longer active.';
          return;
        }
        if (curUa.endTime && bidTime >= curUa.endTime) {
          rejectedReason = 'Countdown has expired for this player.';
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
          rejectedReason = 'Unauthorized bidder for this team.';
          return;
        }
        const curCfg = getRoomConfig(current);
        if (toArray(curTeam.players).length >= curCfg.maxSquadSize) {
          rejectedReason = `Maximum squad size (${curCfg.maxSquadSize}) reached.`;
          return;
        }
        const serverNextBid = curUa.highestBidderId
          ? round2(Number(curUa.currentBid) + incrementCr)
          : round2(incrementCr <= 0.25 ? basePrice : basePrice + incrementCr - 0.25);

        if (Number(curTeam.purse) < serverNextBid) {
          rejectedReason = 'Insufficient remaining purse.';
          return;
        }
        if (String(curUa.highestBidderId) === String(team.id)) {
          rejectedReason = 'You already hold the highest bid.';
          return;
        }

        // Reset 15-second countdown on every valid bid
        const newEndTime = bidTime + ROUND_TIMER_SEC * 1000;
        const bidKey = `rbid_${bidTime}_${curTeam.id}`;
        const bidRecord = {
          teamId: curTeam.id,
          teamName: curTeam.name,
          ownerName: curTeam.ownerName || curTeam.name,
          amount: serverNextBid,
          increment: incrementCr,
          ts: bidTime,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
          round: 'unsold',
          nonce: bidNonce,
        };

        curUa.currentBid = serverNextBid;
        curUa.highestBidderId = curTeam.id;
        curUa.highestBidderName = curTeam.name;
        curUa.highestBidderOwner = curTeam.ownerName || curTeam.name;
        curUa.endTime = newEndTime;
        if (!curUa.bidHistory) curUa.bidHistory = {};
        curUa.bidHistory[bidKey] = bidRecord;
        current.unsoldAuction = curUa;

        if (!current.playerBidHistory) current.playerBidHistory = {};
        const pKey = String(player.id);
        if (!current.playerBidHistory[pKey]) current.playerBidHistory[pKey] = {};
        current.playerBidHistory[pKey][bidKey] = bidRecord;

        const trimmed = {};
        Object.keys(nonces).slice(-25).forEach((k) => { trimmed[k] = true; });
        trimmed[bidNonce] = true;
        current.lastBidNonces = trimmed;

        if (!current.activity) current.activity = {};
        current.activity[bidKey] = makeActivityEntry(
          'bid',
          `[Re-Auction] ${curTeam.name} bid ${formatINR(serverNextBid)} on ${player.name}`
        );
        return current;
      });

      if (!result.committed && rejectedReason) {
        this.showToast(rejectedReason, 'error');
      }
    } else {
      const entry = {
        teamId: team.id,
        teamName: team.name,
        ownerName: team.ownerName || team.name,
        amount: nextBid,
        ts: bidTime,
        time: new Date().toLocaleTimeString(),
      };
      this.setState((prev) => ({
        localUnsoldState: {
          ...prev.localUnsoldState,
          currentBid: nextBid,
          highestBidderId: team.id,
          highestBidderName: team.name,
          highestBidderOwner: team.ownerName || team.name,
          endTime: bidTime + ROUND_TIMER_SEC * 1000,
          bidHistory: [entry, ...prev.localUnsoldState.bidHistory],
        },
      }));
    }
  };

  handlePause = async () => {
    const ua = this.getUnsoldState();
    if (ua.status !== 'active') return;
    if (this.roomRef) {
      await update(this.roomRef, {
        'unsoldAuction/status': 'paused',
        'unsoldAuction/pausedRemaining': this.state.localTimer,
      });
      await this.logActivity('pause', 'Re-Auction paused by Admin');
    } else {
      this.setState((prev) => ({
        localUnsoldState: { ...prev.localUnsoldState, status: 'paused', pausedRemaining: prev.localTimer },
      }));
    }
  };

  handleResume = async () => {
    const ua = this.getUnsoldState();
    if (ua.status !== 'paused') return;
    const now = Date.now() + this.state.serverTimeOffset;
    const remaining = Math.max(3, ua.pausedRemaining ?? this.state.localTimer ?? ROUND_TIMER_SEC);
    const newEndTime = now + remaining * 1000;

    if (this.roomRef) {
      await update(this.roomRef, {
        'unsoldAuction/status': 'active',
        'unsoldAuction/endTime': newEndTime,
        'unsoldAuction/pausedRemaining': null,
      });
      await this.logActivity('resume', `Re-Auction resumed (${remaining}s left)`);
    } else {
      this.setState((prev) => ({
        localUnsoldState: { ...prev.localUnsoldState, status: 'active', endTime: newEndTime },
      }));
    }
  };

  finalizeCurrentPlayer = async (forceUnsold = false) => {
    const ua = this.getUnsoldState();
    if (!ua.activePlayerId) {
      this.setState({ isProcessingResult: false });
      return;
    }

    const masterPool = this.getMasterPool();
    const player = masterPool.find((p) => String(p.id) === String(ua.activePlayerId));
    if (!player) {
      this.setState({ isProcessingResult: false });
      return;
    }

    if (this.roomRef) {
      let messageText = '';
      let messageType = 'info';

      await runTransaction(this.roomRef, (current) => {
        if (!current || !current.unsoldAuction) return current;
        const curUa = current.unsoldAuction;
        if (String(curUa.activePlayerId) !== String(player.id)) return current;

        const teams = toArray(current.teams);
        const alreadySold = teams.some((t) =>
          toArray(t.players).some(
            (p) =>
              String(p.id) === String(player.id) ||
              String(p.name || '').trim().toLowerCase() === String(player.name || '').trim().toLowerCase()
          )
        );

        const winnerId = forceUnsold ? null : curUa.highestBidderId;
        const winningPrice = round2(curUa.currentBid || player.basePrice || 0.25);

        const curCfg = getRoomConfig(current);
        if (winnerId && !alreadySold) {
          current.teams = teams.map((t) => {
            if (String(t.id) === String(winnerId)) {
              const existing = toArray(t.players);
              if (existing.length >= curCfg.maxSquadSize || Number(t.purse) < winningPrice) return t;
              messageText = `${player.name} RE-AUCTIONED to ${t.name} for ${formatINR(winningPrice)}!`;
              messageType = 'success';
              return {
                ...t,
                purse: round2(Number(t.purse) - winningPrice),
                players: [
                  ...existing,
                  {
                    ...player,
                    soldPrice: winningPrice,
                    soldTo: t.name,
                    soldAt: Date.now(),
                    status: 'Re-Auctioned',
                    auctionStatus: 'Re-Auctioned',
                    auctionRound: 'unsold',
                  },
                ],
              };
            }
            return t;
          });
          if (current.unsoldPlayers) {
            current.unsoldPlayers = toArray(current.unsoldPlayers).filter(
              (p) => String(p.id) !== String(player.id) && p.name !== player.name
            );
          }
          if (!current.activity) current.activity = {};
          current.activity[`rsold_${Date.now()}`] = makeActivityEntry('sold', messageText || `${player.name} re-auctioned`);
        } else {
          const skipped = toArray(curUa.skippedIds);
          if (!skipped.includes(player.id)) skipped.push(player.id);
          curUa.skippedIds = skipped;
          messageText = `${player.name} remained UNSOLD in the final round.`;
          messageType = 'info';
          if (!current.activity) current.activity = {};
          current.activity[`run_${Date.now()}`] = makeActivityEntry('unsold', messageText);
        }

        curUa.activePlayerId = null;
        curUa.activePlayerName = null;
        curUa.currentBid = 0;
        curUa.highestBidderId = null;
        curUa.highestBidderName = null;
        curUa.highestBidderOwner = null;
        curUa.status = 'waiting';
        curUa.endTime = null;
        curUa.pausedRemaining = null;
        curUa.bidHistory = null;
        current.unsoldAuction = curUa;
        return current;
      });

      this.setState({ isProcessingResult: false, localTimer: ROUND_TIMER_SEC });
      if (messageText) this.showToast(messageText, messageType);
    } else {
      const winnerId = forceUnsold ? null : ua.highestBidderId;
      const winningPrice = round2(ua.currentBid || player.basePrice || 0.25);
      let updatedTeams = [...this.getTeams()];
      const skippedIds = [...ua.skippedIds];

      const localCfg = this.getConfig();
      if (winnerId) {
        updatedTeams = updatedTeams.map((t) => {
          if (String(t.id) === String(winnerId)) {
            const existing = toArray(t.players);
            if (existing.length < localCfg.maxSquadSize && Number(t.purse) >= winningPrice) {
              this.showToast(`${player.name} RE-AUCTIONED to ${t.name} for ${formatINR(winningPrice)}!`, 'success');
              return {
                ...t,
                purse: round2(Number(t.purse) - winningPrice),
                players: [
                  ...existing,
                  {
                    ...player,
                    soldPrice: winningPrice,
                    soldTo: t.name,
                    soldAt: Date.now(),
                    status: 'Re-Auctioned',
                    auctionStatus: 'Re-Auctioned',
                    auctionRound: 'unsold',
                  },
                ],
              };
            }
          }
          return t;
        });
        if (this.props.setTeams) this.props.setTeams(updatedTeams);
      } else {
        if (!skippedIds.includes(player.id)) skippedIds.push(player.id);
        this.showToast(`${player.name} remained UNSOLD.`, 'info');
      }

      this.setState({
        localTeams: updatedTeams,
        localUnsoldState: {
          activePlayerId: null,
          currentBid: 0,
          highestBidderId: null,
          highestBidderName: null,
          highestBidderOwner: null,
          status: 'waiting',
          endTime: null,
          bidHistory: [],
          skippedIds,
        },
        localTimer: ROUND_TIMER_SEC,
        isProcessingResult: false,
      });
    }
  };

  handleConfirmFinalSquads = async () => {
    const teams = this.getTeams();
    const cfg = this.getConfig();
    const incomplete = getIncompleteTeams(teams, cfg.minSquadSize);
    if (incomplete.length > 0 && !this.state.acknowledgeIncomplete) {
      return;
    }
    this.setState({ showConfirmFinal: false, acknowledgeIncomplete: false });
    if (this.roomRef) {
      await update(this.roomRef, {
        status: 'finished',
        closedWithIncompleteSquads: incomplete.length > 0,
        squadsConfirmedAt: new Date().toISOString(),
        'unsoldAuction/status': 'ended',
        'unsoldAuction/endedAt': new Date().toISOString(),
        teams,
      });
      await this.logActivity(
        'system',
        incomplete.length > 0
          ? `Final squads confirmed by Admin with warning (${incomplete.length} team(s) below minimum ${cfg.minSquadSize} players).`
          : 'Final squads confirmed. Calculating Fantasy Scores and Leaderboard.'
      );
    } else if (this.props.setTeams) {
      this.props.setTeams(teams);
    }
    this.props.setView('results');
  };

  render() {
    const teams = this.getTeams();
    const ua = this.getUnsoldState();
    const masterPool = this.getMasterPool();
    const unsoldPlayers = this.getRemainingUnsoldPlayers();
    const myTeam = teams.find((t) => String(t.id) === String(this.props.myTeamId));
    const activePlayer = ua.activePlayerId
      ? masterPool.find((p) => String(p.id) === String(ua.activePlayerId))
      : null;

    const {
      roleFilter,
      franchiseFilter,
      countryFilter,
      searchQuery,
      localTimer,
      statusMessage,
      activeTab,
      isConnected,
      onlinePresence,
      chatOpen,
      showConfirmFinal,
    } = this.state;

    const franchises = ['All', ...Array.from(new Set(unsoldPlayers.map((p) => p.iplTeam).filter(Boolean))).sort()];
    const countries = ['All', 'Indian', 'Overseas', ...Array.from(new Set(unsoldPlayers.map((p) => p.country).filter(Boolean))).sort()];

    const filteredUnsold = unsoldPlayers.filter((p) => {
      if (roleFilter !== 'All' && p.role !== roleFilter) return false;
      if (franchiseFilter !== 'All' && p.iplTeam !== franchiseFilter) return false;
      if (countryFilter === 'Indian' && (p.isOverseas || p.country !== 'India')) return false;
      if (countryFilter === 'Overseas' && !p.isOverseas && p.country === 'India') return false;
      if (countryFilter !== 'All' && countryFilter !== 'Indian' && countryFilter !== 'Overseas' && p.country !== countryFilter) return false;
      const q = searchQuery.trim().toLowerCase();
      if (q) {
        return (
          p.name.toLowerCase().includes(q) ||
          (p.iplTeam || '').toLowerCase().includes(q) ||
          (p.country || '').toLowerCase().includes(q)
        );
      }
      return true;
    });

    const cfg = this.getConfig();
    const incompleteTeams = getIncompleteTeams(teams, cfg.minSquadSize);
    const eligibleTeams = teams.filter((t) => this.isTeamEligible(t, 0.25));
    const isMyTeamLeading = myTeam && String(ua.highestBidderId) === String(myTeam.id);
    const isHostOrSolo = this.props.isHost || !this.props.roomCode;
    const isSpectator = !!this.props.isSpectator;
    const currentBidVal = round2(ua.currentBid || activePlayer?.basePrice || 0.25);

    return (
      <div className="container animate-fade-in" style={{ maxWidth: '1320px', paddingBottom: '4rem' }}>
        {!isConnected && (
          <div className="connection-banner connection-banner--offline">
            Connection interrupted. Reconnecting and restoring unsold auction state.
          </div>
        )}

        {statusMessage && (
          <div
            className="glass p-3 mb-4 text-center font-bold text-sm"
            style={{
              borderColor: statusMessage.type === 'error' ? '#ff4d4d' : statusMessage.type === 'success' ? '#00d084' : '#d4af37',
              color: statusMessage.type === 'error' ? '#ff4d4d' : statusMessage.type === 'success' ? '#00d084' : '#d4af37',
            }}
          >
            {statusMessage.text}
          </div>
        )}

        {/* Header */}
        <div className="glass p-6 mb-5 flex flex-col md:flex-row justify-between items-center gap-4" style={{ borderTop: '3px solid #d4af37' }}>
          <div>
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <span className="text-xs font-bold tracking-widest uppercase text-accent">
                FINAL AUCTION ROUND · 15s TIMER
              </span>
              <span className="t-pill t-pill--gold">
                ₹{cfg.initialPurse} Cr · {cfg.minSquadSize}–{cfg.maxSquadSize} Squad
              </span>
              <span className={`t-pill ${isConnected ? 't-pill--live' : 't-pill--danger'}`}>
                <span className={`t-status-dot ${isConnected ? 't-status-dot--live' : 't-status-dot--danger'}`} />
                {isConnected ? 'SYNCED' : 'OFFLINE'}
              </span>
            </div>
            <h1 className="gradient-text text-3xl md:text-4xl font-black tracking-tight">
              UNSOLD PLAYERS RE-AUCTION
            </h1>
            <p className="text-secondary text-sm mt-1">
              {unsoldPlayers.length} unsold player{unsoldPlayers.length !== 1 ? 's' : ''} remaining · {eligibleTeams.length} of {teams.length} team{teams.length !== 1 ? 's' : ''} eligible
              {incompleteTeams.length > 0 && ` · ${incompleteTeams.length} below min ${cfg.minSquadSize}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 justify-center">
            {myTeam && (
              <button
                type="button"
                className="btn btn-outline text-xs py-2 px-4"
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
            {isHostOrSolo && (
              <>
                <button
                  type="button"
                  className="btn btn-outline text-xs py-2 px-4"
                  onClick={() =>
                    exportAllTeamsExcel(teams, this.props.roomCode || 'SOLO', {
                      startingPurse: cfg.initialPurse,
                      maxSquadSize: cfg.maxSquadSize,
                      minSquadSize: cfg.minSquadSize,
                      playersPool: masterPool,
                      unsoldPlayers,
                    })
                  }
                >
                  All Teams Excel
                </button>
                <button
                  type="button"
                  className="btn btn-primary text-xs py-2 px-5 font-black"
                  onClick={() => this.setState({ showConfirmFinal: true, acknowledgeIncomplete: false })}
                >
                  Confirm Final Squads
                </button>
              </>
            )}
          </div>
        </div>

        {/* Workspace Tabs */}
        <div className="t-tabs mb-5">
          <button
            type="button"
            className={`t-tab ${activeTab === 'reauction' ? 't-tab--active' : ''}`}
            onClick={() => this.setState({ activeTab: 'reauction' })}
          >
            Unsold Re-Auction
            <span className="t-tab-count">{unsoldPlayers.length}</span>
          </button>
          <button
            type="button"
            className={`t-tab ${activeTab === 'squads' ? 't-tab--active' : ''}`}
            onClick={() => this.setState({ activeTab: 'squads' })}
          >
            Team Dashboards
          </button>
          <button
            type="button"
            className={`t-tab ${activeTab === 'stats' ? 't-tab--active' : ''}`}
            onClick={() => this.setState({ activeTab: 'stats' })}
          >
            Auction Stats
          </button>
          <button
            type="button"
            className={`t-tab ${activeTab === 'players' ? 't-tab--active' : ''}`}
            onClick={() => this.setState({ activeTab: 'players' })}
          >
            Search Players
          </button>
        </div>

        {/* Confirm Final Squads Modal with Min-15 Validation */}
        {showConfirmFinal && (
          <div className="modal-overlay" onClick={() => this.setState({ showConfirmFinal: false })}>
            <div className="modal-card max-w-lg w-full text-left" onClick={(e) => e.stopPropagation()}>
              <div className="t-player-kicker">Final Squad Validation</div>
              <h3 className="text-2xl font-extrabold text-primary mb-2">Confirm All Final Squads</h3>
              <p className="text-xs text-secondary mb-4">
                Configured rules: ₹{cfg.initialPurse} Cr purse · Minimum compulsory {cfg.minSquadSize} players · Maximum {cfg.maxSquadSize} players.
              </p>

              {incompleteTeams.length > 0 && (
                <div className="alert-error mb-4 text-xs">
                  <div className="font-bold mb-1">
                    WARNING: {incompleteTeams.length} team{incompleteTeams.length > 1 ? 's have' : ' has'} fewer than {cfg.minSquadSize} players.
                  </div>
                  {incompleteTeams.map((inc) => (
                    <div key={inc.teamId}>
                      {inc.teamName} ({inc.ownerName}): {inc.squadCount}/{cfg.minSquadSize} — requires {inc.needed} more player{inc.needed > 1 ? 's' : ''}.
                    </div>
                  ))}
                  <label className="flex items-start gap-2 mt-3 cursor-pointer text-primary">
                    <input
                      type="checkbox"
                      checked={this.state.acknowledgeIncomplete}
                      onChange={(e) => this.setState({ acknowledgeIncomplete: e.target.checked })}
                      style={{ marginTop: '2px' }}
                    />
                    <span>Close the auction explicitly despite incomplete minimum squad{incompleteTeams.length > 1 ? 's' : ''}.</span>
                  </label>
                </div>
              )}

              <div className="max-h-56 overflow-y-auto mb-5">
                {teams.map((t) => {
                  const count = toArray(t.players).length;
                  const need = Math.max(0, cfg.minSquadSize - count);
                  return (
                    <div key={t.id} className="flex justify-between items-center py-2 border-b border-white/10 text-xs">
                      <div>
                        <strong className="text-primary">{t.name}</strong>{' '}
                        <span className="text-secondary">({t.ownerName || t.name})</span>
                      </div>
                      <div className="text-right">
                        <span className={`font-bold ${need > 0 ? 'text-danger' : 'text-success'}`}>
                          {count}/{cfg.maxSquadSize} {need > 0 ? `(need ${need} for min ${cfg.minSquadSize})` : '(Valid)'}
                        </span>{' '}
                        · <span className="text-accent font-bold">{formatINR(t.purse)} left</span>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex gap-3 justify-end">
                <button type="button" className="btn btn-outline" onClick={() => this.setState({ showConfirmFinal: false })}>
                  Back to Re-Auction
                </button>
                <button
                  type="button"
                  className={incompleteTeams.length > 0 ? 'btn btn-danger' : 'btn btn-primary'}
                  disabled={incompleteTeams.length > 0 && !this.state.acknowledgeIncomplete}
                  onClick={this.handleConfirmFinalSquads}
                >
                  {incompleteTeams.length > 0 ? 'Close Auction with Warning' : 'Confirm & Calculate Fantasy Scores'}
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'squads' && (
          <TeamOwnerDashboard
            teams={teams}
            myTeamId={this.props.myTeamId}
            roomCode={this.props.roomCode}
            startingPurse={cfg.initialPurse}
            maxSquadSize={cfg.maxSquadSize}
            minSquadSize={cfg.minSquadSize}
            onlinePresence={onlinePresence}
          />
        )}

        {activeTab === 'stats' && (
          <AuctionStatsPanel
            teams={teams}
            playersPool={masterPool}
            unsoldPlayers={unsoldPlayers}
            startingPurse={cfg.initialPurse}
            maxSquadSize={cfg.maxSquadSize}
            minSquadSize={cfg.minSquadSize}
          />
        )}

        {activeTab === 'players' && (
          <PlayerExplorer
            playersPool={masterPool}
            teams={teams}
            unsoldPlayers={unsoldPlayers}
            currentPlayerId={activePlayer?.id || null}
            playerBidHistory={this.state.roomData?.playerBidHistory || {}}
            onNominateUnsold={this.handleSelectPlayer}
            canNominate={!isSpectator && ua.status !== 'active' && (isHostOrSolo || (myTeam && this.isTeamEligible(myTeam, 0.25)))}
          />
        )}

        {activeTab === 'reauction' && (
          <>
            {/* Eligibility Grid */}
            <div className="mb-6">
              <h2 className="text-sm font-black text-accent uppercase tracking-widest mb-3">
                Team Eligibility &amp; Purse Status
              </h2>
              <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
                {teams.map((team) => {
                  const squadSize = toArray(team.players).length;
                  const purse = round2(team.purse);
                  const slotsLeft = Math.max(0, cfg.maxSquadSize - squadSize);
                  const minNeeded = Math.max(0, cfg.minSquadSize - squadSize);
                  const eligible = this.isTeamEligible(team, 0.25);
                  const isMine = String(team.id) === String(this.props.myTeamId);

                  return (
                    <div
                      key={team.id}
                      className="glass p-3.5"
                      style={{
                        borderLeft: `4px solid ${eligible ? '#20B982' : '#E05252'}`,
                        borderColor: isMine ? '#D4AF55' : undefined,
                      }}
                    >
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <div className="font-black text-sm text-primary">
                            {team.name} {isMine && <span className="t-pill t-pill--gold">YOU</span>}
                          </div>
                          <div className="text-[11px] text-secondary">Owner: {team.ownerName || team.name}</div>
                        </div>
                        <span className={`t-pill ${eligible ? 't-pill--live' : 't-pill--danger'}`}>
                          {eligible ? 'ELIGIBLE' : squadSize >= cfg.maxSquadSize ? 'FULL' : 'LOW PURSE'}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs mt-2 pt-2 border-t border-white/10">
                        <span className="text-secondary">Squad: <strong className="text-primary">{squadSize}/{cfg.maxSquadSize}</strong> ({slotsLeft} open)</span>
                        <strong className="text-accent">{formatINR(purse)}</strong>
                      </div>
                      <div className={`text-[11px] mt-1 font-semibold ${minNeeded > 0 ? 'text-danger' : 'text-success'}`}>
                        {minNeeded > 0 ? `Needs ${minNeeded} more for min ${cfg.minSquadSize}` : `Minimum ${cfg.minSquadSize} met`}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Active Re-Auction Stage */}
            {activePlayer && (
              <div className="glass p-6 mb-6" style={{ border: '2px solid #d4af37', background: 'rgba(10,15,28,0.92)' }}>
                <div className="flex flex-col md:flex-row gap-6 items-center">
                  <div style={{ width: '130px', height: '130px', borderRadius: '14px', overflow: 'hidden', flexShrink: 0, border: '2px solid #d4af37' }}>
                    <img src={activePlayer.image} alt={activePlayer.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  </div>

                  <div className="flex-1 text-center md:text-left">
                    <div className="flex flex-wrap items-center gap-2 justify-center md:justify-start mb-2">
                      <span className="mini-tag mini-tag--gold">{ua.status === 'paused' ? 'PAUSED' : 'LIVE RE-AUCTION'}</span>
                      <span className="mini-tag mini-tag--gray">{activePlayer.role}</span>
                      <span className="mini-tag mini-tag--blue">{activePlayer.iplTeam} · {activePlayer.country}</span>
                    </div>
                    <h2 className="text-3xl font-black text-white">{activePlayer.name}</h2>
                    <div className="text-secondary text-xs mt-1">
                      Base Price: <strong className="text-accent">{formatINR(activePlayer.basePrice || 0.25)}</strong>
                    </div>
                  </div>

                  <div className="text-center" style={{ minWidth: '200px' }}>
                    <div className="text-[10px] text-secondary uppercase font-bold tracking-widest">15s Timer</div>
                    <div className={`text-5xl font-black ${localTimer <= 5 ? 'text-danger animate-pulse' : 'text-accent'}`}>
                      {ua.status === 'paused' ? 'PAUSED' : `${localTimer}s`}
                    </div>
                    <div className="text-[10px] text-secondary uppercase font-bold tracking-widest mt-2">Highest Bid</div>
                    <div className="text-3xl font-black text-white">{formatINR(currentBidVal)}</div>
                    {ua.highestBidderName && (
                      <div className="text-xs font-bold mt-1 text-success">
                        {ua.highestBidderName} ({ua.highestBidderOwner || ua.highestBidderName})
                      </div>
                    )}
                  </div>
                </div>

                {/* Quick Bid Buttons */}
                {!isSpectator && myTeam && (
                  <div className="mt-5 pt-4 border-t border-white/10">
                    <div className="quick-bid-grid max-w-xl mx-auto">
                      {QUICK_BID_INCREMENTS.map((inc) => {
                        const base = round2(activePlayer.basePrice || 0.25);
                        const targetBid = ua.highestBidderId
                          ? round2(ua.currentBid + inc.value)
                          : round2(inc.value <= 0.25 ? base : base + inc.value - 0.25);
                        const disabled =
                          ua.status !== 'active' ||
                          localTimer === 0 ||
                          isMyTeamLeading ||
                          !this.isTeamEligible(myTeam, targetBid);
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
                    {isMyTeamLeading && (
                      <div className="text-center text-xs text-success font-bold mt-2">
                        Leading bid: {myTeam.name}
                      </div>
                    )}
                  </div>
                )}

                {isHostOrSolo && (
                  <div className="flex flex-wrap gap-2 justify-center mt-4 pt-3 border-t border-white/10">
                    {ua.status === 'active' ? (
                      <button type="button" className="t-btn-sm" onClick={this.handlePause}>Pause</button>
                    ) : (
                      <button type="button" className="t-btn-sm t-btn-sm--gold" onClick={this.handleResume}>Resume</button>
                    )}
                    <button
                      type="button"
                      className="t-btn-sm t-btn-sm--success"
                      onClick={() => this.finalizeCurrentPlayer(false)}
                      disabled={!ua.highestBidderId}
                    >
                      Sell Now
                    </button>
                    <button type="button" className="t-btn-sm t-btn-sm--danger" onClick={() => this.finalizeCurrentPlayer(true)}>
                      Keep Unsold
                    </button>
                  </div>
                )}

                {ua.bidHistory.length > 0 && (
                  <div className="mt-4 pt-3 border-t border-white/10 max-h-36 overflow-y-auto">
                    <div className="text-[10px] font-bold uppercase tracking-widest text-accent mb-1">Bid History</div>
                    {ua.bidHistory.slice(0, 10).map((b, i) => (
                      <div key={i} className="flex justify-between text-xs py-1">
                        <span>
                          <strong className="text-white">{b.teamName}</strong>{' '}
                          <span className="text-secondary">({b.ownerName || b.teamName})</span> →{' '}
                          <strong className="text-accent">{formatINR(b.amount)}</strong>
                        </span>
                        <span className="text-secondary">{b.time}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Unsold Player Nomination Pool with Search & Filters */}
            <div className="glass p-5">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
                <h2 className="text-lg font-black text-accent uppercase tracking-widest">
                  Nominate Unsold Player ({filteredUnsold.length})
                </h2>
                <div className="explorer-filter-grid" style={{ maxWidth: '720px' }}>
                  <input
                    type="text"
                    className="explorer-input"
                    placeholder="Search player, franchise, country..."
                    value={searchQuery}
                    onChange={(e) => this.setState({ searchQuery: e.target.value })}
                  />
                  <select className="explorer-select" value={roleFilter} onChange={(e) => this.setState({ roleFilter: e.target.value })}>
                    <option value="All">All Roles</option>
                    <option value="Batsman">Batsman</option>
                    <option value="Wicketkeeper">Wicketkeeper</option>
                    <option value="All-rounder">All-rounder</option>
                    <option value="Bowler">Bowler</option>
                  </select>
                  <select className="explorer-select" value={franchiseFilter} onChange={(e) => this.setState({ franchiseFilter: e.target.value })}>
                    {franchises.map((f) => <option key={f} value={f}>{f === 'All' ? 'All Franchises' : f}</option>)}
                  </select>
                  <select className="explorer-select" value={countryFilter} onChange={(e) => this.setState({ countryFilter: e.target.value })}>
                    {countries.map((c) => <option key={c} value={c}>{c === 'All' ? 'All Countries' : c}</option>)}
                  </select>
                </div>
              </div>

              {filteredUnsold.length === 0 ? (
                <div className="text-center py-10">
                  <div className="text-lg font-bold text-white mb-2">
                    {unsoldPlayers.length === 0 ? 'All unsold players have been processed!' : 'No unsold players match your filters.'}
                  </div>
                  {unsoldPlayers.length === 0 && isHostOrSolo && (
                    <button type="button" className="btn btn-primary mt-3 px-8 py-3" onClick={() => this.setState({ showConfirmFinal: true })}>
                      Confirm Final Squads &amp; View Leaderboard
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))' }}>
                  {filteredUnsold.map((p) => {
                    const canStart =
                      !isSpectator &&
                      ua.status !== 'active' &&
                      (isHostOrSolo || (myTeam && this.isTeamEligible(myTeam, p.basePrice || 0.25)));
                    return (
                      <div key={p.id} className="glass-panel p-3.5 flex flex-col justify-between gap-3 border border-white/10">
                        <div className="flex items-center gap-3">
                          <img src={p.image} alt={p.name} className="explorer-avatar" style={{ width: '44px', height: '44px' }} />
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-white text-sm truncate">{p.name}</div>
                            <div className="text-xs text-secondary truncate">{p.role} · {p.iplTeam}</div>
                            <div className="flex gap-1.5 items-center mt-1 flex-wrap">
                              <span className="text-xs text-accent font-bold">{formatINR(p.basePrice || 0.25)}</span>
                              <span className="mini-tag mini-tag--red">UNSOLD</span>
                              {(p.isOverseas || p.country !== 'India') && <span className="mini-tag mini-tag--blue">OS</span>}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary w-full py-2 text-xs font-bold"
                          onClick={() => this.handleSelectPlayer(p)}
                          disabled={!canStart}
                        >
                          {ua.status === 'active' ? 'Round in Progress' : 'Nominate for Re-Auction'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {/* Floating Chat Panel */}
        {this.props.roomCode && (
          <div className="floating-sidebar">
            {chatOpen && (
              <LiveChatPanel
                roomCode={this.props.roomCode}
                senderName={this.props.userName || myTeam?.ownerName || 'Viewer'}
                currentUserUid={this.props.userUid}
                isHost={this.props.isHost}
                isSpectator={isSpectator}
                participants={onlinePresence}
                activityLog={toArray(this.state.roomData?.activity)}
              />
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
        )}
      </div>
    );
  }
}

export default UnsoldAuction;
