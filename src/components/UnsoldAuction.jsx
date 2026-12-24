import React, { Component } from 'react';
import { ref, onValue, update, runTransaction } from 'firebase/database';
import { db } from '../firebase';
import playersData from '../data/playersData';
import {
  MAX_SQUAD_SIZE,
  STARTING_PURSE_CR,
  deduplicatePlayers,
  round2,
} from '../utils/fantasyScoring';
import { exportTeamExcel, exportAllTeamsExcel } from '../utils/excelExport';

const BID_INCREMENT = 0.25;
const ROUND_TIMER_SEC = 20;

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
        status: 'waiting', // 'waiting' | 'active' | 'paused'
        endTime: null,
        bidHistory: [],
        skippedIds: [],
      },
      localTimer: ROUND_TIMER_SEC,
      serverTimeOffset: 0,
      roleFilter: 'All',
      searchQuery: '',
      statusMessage: null,
      isProcessingResult: false,
    };
    this.timerInterval = null;
    this.roomListener = null;
    this.offsetListener = null;
    this.resultTimeout = null;
    this.roomRef = db && props.roomCode ? ref(db, `rooms/${props.roomCode}`) : null;
  }

  componentDidMount() {
    if (this.roomRef) {
      this.listenToRoom();
      this.listenToServerOffset();
    }
    this.startLocalTimer();
  }

  componentWillUnmount() {
    clearInterval(this.timerInterval);
    clearTimeout(this.resultTimeout);
    if (this.roomListener) this.roomListener();
    if (this.offsetListener) this.offsetListener();
  }

  listenToServerOffset = () => {
    if (!db) return;
    const offsetRef = ref(db, '.info/serverTimeOffset');
    this.offsetListener = onValue(offsetRef, (snap) => {
      this.setState({ serverTimeOffset: snap.val() || 0 });
    });
  };

  listenToRoom = () => {
    if (!this.roomRef) return;
    this.roomListener = onValue(this.roomRef, (snapshot) => {
      const data = snapshot.val();
      if (data) {
        this.setState({ roomData: data });
      }
    });
  };

  getMasterPool = () => {
    const pool = this.state.roomData?.playersPool;
    return deduplicatePlayers(pool && pool.length > 0 ? pool : playersData);
  };

  getTeams = () => {
    if (this.props.roomCode && this.state.roomData) {
      return this.state.roomData.teams || [];
    }
    return this.state.localTeams || this.props.teams || [];
  };

  getUnsoldState = () => {
    if (this.props.roomCode && this.state.roomData) {
      const ua = this.state.roomData.unsoldAuction || {};
      return {
        activePlayerId: ua.activePlayerId || null,
        currentBid: Number(ua.currentBid) || 0,
        highestBidderId: ua.highestBidderId || null,
        highestBidderName: ua.highestBidderName || null,
        status: ua.status || 'waiting',
        endTime: ua.endTime || null,
        bidHistory: ua.bidHistory ? Object.values(ua.bidHistory).sort((a, b) => b.ts - a.ts) : [],
        skippedIds: Array.isArray(ua.skippedIds) ? ua.skippedIds : (ua.skippedIds ? Object.values(ua.skippedIds) : []),
      };
    }
    return this.state.localUnsoldState;
  };

  getSoldPlayerIds = (teams) => {
    const ids = new Set();
    const names = new Set();
    for (const t of teams) {
      for (const p of (t.players || [])) {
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

  isTeamEligible = (team, minPrice = 0.25) => {
    const squadSize = (team.players || []).length;
    const purse = Number(team.purse) || 0;
    return squadSize < MAX_SQUAD_SIZE && purse >= minPrice;
  };

  startLocalTimer = () => {
    this.timerInterval = setInterval(() => {
      const ua = this.getUnsoldState();
      if (ua.status === 'active' && ua.endTime) {
        const now = Date.now() + this.state.serverTimeOffset;
        const remaining = Math.max(0, Math.round((ua.endTime - now) / 1000));
        this.setState({ localTimer: remaining });

        const canFinalize = !this.props.roomCode || this.props.isHost;
        if (remaining === 0 && canFinalize && !this.state.isProcessingResult) {
          this.setState({ isProcessingResult: true }, () => {
            this.resultTimeout = setTimeout(() => this.finalizeCurrentPlayer(), 800);
          });
        }
      } else if (ua.status !== 'active') {
        if (this.state.localTimer !== ROUND_TIMER_SEC && ua.status === 'waiting') {
          this.setState({ localTimer: ROUND_TIMER_SEC });
        }
      }
    }, 500);
  };

  showToast = (text, type = 'info') => {
    this.setState({ statusMessage: { text, type } });
    setTimeout(() => {
      if (this.state.statusMessage?.text === text) {
        this.setState({ statusMessage: null });
      }
    }, 3500);
  };

  handleSelectPlayer = async (player) => {
    const teams = this.getTeams();
    const myTeam = teams.find((t) => String(t.id) === String(this.props.myTeamId));
    const canNominate = this.props.isHost || !this.props.roomCode || (myTeam && this.isTeamEligible(myTeam, player.basePrice || 0.25));
    if (!canNominate) {
      this.showToast('Only eligible teams or the host can select an unsold player.', 'error');
      return;
    }

    const { ids, names } = this.getSoldPlayerIds(teams);
    if (ids.has(String(player.id)) || names.has(String(player.name).trim().toLowerCase())) {
      this.showToast(`${player.name} has already been sold and cannot be re-auctioned.`, 'error');
      return;
    }

    const ua = this.getUnsoldState();
    if (ua.status === 'active') {
      this.showToast('Finish the current player bidding round first.', 'error');
      return;
    }

    const basePrice = round2(player.basePrice || 0.25);
    const now = Date.now() + this.state.serverTimeOffset;
    const endTime = now + ROUND_TIMER_SEC * 1000;

    if (this.roomRef) {
      await runTransaction(this.roomRef, (current) => {
        if (!current) return current;
        const currentTeams = current.teams || [];
        const alreadySold = currentTeams.some((t) =>
          (t.players || []).some(
            (p) => String(p.id) === String(player.id) || String(p.name).trim().toLowerCase() === player.name.trim().toLowerCase()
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
          status: 'active',
          endTime,
          bidHistory: null,
        };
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
          status: 'active',
          endTime,
          bidHistory: [],
        },
        localTimer: ROUND_TIMER_SEC,
        isProcessingResult: false,
      });
    }

    this.showToast(`${player.name} entered Unsold Re-Auction at ₹${basePrice.toFixed(2)} Cr!`, 'success');
  };

  handleBid = async (team) => {
    const ua = this.getUnsoldState();
    if (ua.status !== 'active' || !ua.activePlayerId) return;

    const masterPool = this.getMasterPool();
    const player = masterPool.find((p) => String(p.id) === String(ua.activePlayerId));
    if (!player) return;

    const basePrice = round2(player.basePrice || 0.25);
    const nextBid = ua.highestBidderId ? round2(ua.currentBid + BID_INCREMENT) : round2(ua.currentBid || basePrice);

    if (String(ua.highestBidderId) === String(team.id)) return;
    if (!this.isTeamEligible(team, nextBid)) {
      this.showToast('Your team is ineligible (squad full or insufficient purse).', 'error');
      return;
    }

    const bidTime = Date.now() + this.state.serverTimeOffset;

    if (this.roomRef) {
      let rejectedReason = null;
      const result = await runTransaction(this.roomRef, (current) => {
        if (!current || !current.unsoldAuction) return current;
        const curUa = current.unsoldAuction;
        if (curUa.status !== 'active' || String(curUa.activePlayerId) !== String(player.id)) {
          rejectedReason = 'Bidding round is no longer active.';
          return;
        }
        const curTeam = (current.teams || []).find((t) => String(t.id) === String(team.id));
        if (!curTeam) {
          rejectedReason = 'Team not found.';
          return;
        }
        if ((curTeam.players || []).length >= MAX_SQUAD_SIZE) {
          rejectedReason = 'Maximum squad size reached.';
          return;
        }
        const serverNextBid = curUa.highestBidderId
          ? round2(Number(curUa.currentBid) + BID_INCREMENT)
          : round2(Number(curUa.currentBid) || basePrice);
        if (Number(curTeam.purse) < serverNextBid) {
          rejectedReason = 'Insufficient remaining purse.';
          return;
        }
        if (String(curUa.highestBidderId) === String(team.id)) {
          rejectedReason = 'You already hold the highest bid.';
          return;
        }

        const remSec = Math.max(0, Math.floor(((curUa.endTime || bidTime) - bidTime) / 1000));
        const newEndTime = remSec <= 5 ? bidTime + (remSec + 5) * 1000 : curUa.endTime;

        curUa.currentBid = serverNextBid;
        curUa.highestBidderId = team.id;
        curUa.highestBidderName = team.name;
        curUa.endTime = newEndTime;
        if (!curUa.bidHistory) curUa.bidHistory = {};
        curUa.bidHistory[`bid_${bidTime}`] = {
          teamId: team.id,
          teamName: team.name,
          amount: serverNextBid,
          ts: bidTime,
          time: new Date().toLocaleTimeString(),
        };
        current.unsoldAuction = curUa;
        return current;
      });

      if (!result.committed && rejectedReason) {
        this.showToast(rejectedReason, 'error');
      }
    } else {
      const remSec = Math.max(0, Math.floor(((ua.endTime || bidTime) - bidTime) / 1000));
      const newEndTime = remSec <= 5 ? bidTime + (remSec + 5) * 1000 : ua.endTime;
      const entry = {
        teamId: team.id,
        teamName: team.name,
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
          endTime: newEndTime,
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
    } else {
      this.setState((prev) => ({
        localUnsoldState: { ...prev.localUnsoldState, status: 'paused' },
      }));
    }
  };

  handleResume = async () => {
    const ua = this.getUnsoldState();
    if (ua.status !== 'paused') return;
    const now = Date.now() + this.state.serverTimeOffset;
    const remaining = Math.max(5, this.state.localTimer || 10);
    const newEndTime = now + remaining * 1000;

    if (this.roomRef) {
      await update(this.roomRef, {
        'unsoldAuction/status': 'active',
        'unsoldAuction/endTime': newEndTime,
      });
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

        const teams = current.teams || [];
        const alreadySold = teams.some((t) =>
          (t.players || []).some((p) => String(p.id) === String(player.id))
        );

        const winnerId = forceUnsold ? null : curUa.highestBidderId;
        const winningPrice = round2(curUa.currentBid || player.basePrice || 0.25);

        if (winnerId && !alreadySold) {
          const updatedTeams = teams.map((t) => {
            if (String(t.id) === String(winnerId)) {
              const existing = t.players || [];
              if (existing.length >= MAX_SQUAD_SIZE || Number(t.purse) < winningPrice) {
                return t;
              }
              messageText = `${player.name} RE-AUCTIONED to ${t.name} for ₹${winningPrice.toFixed(2)} Cr!`;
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
                    status: 'Re-Auctioned',
                    auctionStatus: 'Re-Auctioned',
                    auctionRound: 'unsold',
                  },
                ],
              };
            }
            return t;
          });
          current.teams = updatedTeams;
          // Remove from legacy unsoldPlayers list if present
          if (Array.isArray(current.unsoldPlayers)) {
            current.unsoldPlayers = current.unsoldPlayers.filter(
              (p) => String(p.id) !== String(player.id) && p.name !== player.name
            );
          }
        } else {
          const skipped = Array.isArray(curUa.skippedIds)
            ? [...curUa.skippedIds]
            : (curUa.skippedIds ? Object.values(curUa.skippedIds) : []);
          if (!skipped.includes(player.id)) skipped.push(player.id);
          curUa.skippedIds = skipped;
          messageText = `${player.name} remained UNSOLD in the final round.`;
          messageType = 'info';
        }

        curUa.activePlayerId = null;
        curUa.activePlayerName = null;
        curUa.currentBid = 0;
        curUa.highestBidderId = null;
        curUa.highestBidderName = null;
        curUa.status = 'waiting';
        curUa.endTime = null;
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
      let skippedIds = [...ua.skippedIds];

      if (winnerId) {
        updatedTeams = updatedTeams.map((t) => {
          if (String(t.id) === String(winnerId)) {
            const existing = t.players || [];
            if (existing.length < MAX_SQUAD_SIZE && Number(t.purse) >= winningPrice) {
              this.showToast(`${player.name} RE-AUCTIONED to ${t.name} for ₹${winningPrice.toFixed(2)} Cr!`, 'success');
              return {
                ...t,
                purse: round2(Number(t.purse) - winningPrice),
                players: [
                  ...existing,
                  {
                    ...player,
                    soldPrice: winningPrice,
                    soldTo: t.name,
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

  handleEndUnsoldRound = async () => {
    const confirmEnd = window.confirm(
      'End the Unsold Players Auction now and calculate final Fantasy Scores & Leaderboard?'
    );
    if (!confirmEnd) return;

    const teams = this.getTeams();
    if (this.roomRef) {
      await update(this.roomRef, {
        status: 'finished',
        'unsoldAuction/status': 'ended',
        'unsoldAuction/endedAt': new Date().toISOString(),
        teams,
      });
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

    const { roleFilter, searchQuery, localTimer, statusMessage } = this.state;
    const filteredUnsold = unsoldPlayers.filter((p) => {
      const matchesRole = roleFilter === 'All' || p.role === roleFilter;
      const q = searchQuery.trim().toLowerCase();
      const matchesQuery = !q ||
        p.name.toLowerCase().includes(q) ||
        (p.iplTeam || '').toLowerCase().includes(q) ||
        (p.country || '').toLowerCase().includes(q);
      return matchesRole && matchesQuery;
    });

    const eligibleTeams = teams.filter((t) => this.isTeamEligible(t, 0.25));
    const isMyTeamEligible = myTeam ? this.isTeamEligible(myTeam, activePlayer ? (ua.highestBidderId ? round2(ua.currentBid + BID_INCREMENT) : round2(ua.currentBid || activePlayer.basePrice || 0.25)) : 0.25) : false;
    const isMyTeamLeading = myTeam && String(ua.highestBidderId) === String(myTeam.id);
    const nextBidAmount = activePlayer
      ? (ua.highestBidderId ? round2(ua.currentBid + BID_INCREMENT) : round2(ua.currentBid || activePlayer.basePrice || 0.25))
      : 0;

    return (
      <div className="container animate-fade-in" style={{ maxWidth: '1320px', paddingBottom: '4rem' }}>
        {/* Toast notification */}
        {statusMessage && (
          <div
            className="glass p-4 mb-4 text-center font-bold"
            style={{
              borderColor: statusMessage.type === 'error' ? '#ff4d4d' : statusMessage.type === 'success' ? '#00d084' : '#d4af37',
              color: statusMessage.type === 'error' ? '#ff4d4d' : statusMessage.type === 'success' ? '#00d084' : '#d4af37',
            }}
          >
            {statusMessage.text}
          </div>
        )}

        {/* Header */}
        <div className="glass p-6 mb-6 flex flex-col md:flex-row justify-between items-center gap-4" style={{ borderTop: '3px solid #d4af37' }}>
          <div>
            <div className="text-xs font-bold tracking-widest uppercase text-accent mb-1">
              FINAL AUCTION ROUND
            </div>
            <h1 className="gradient-text text-3xl md:text-4xl font-black tracking-tight">
              UNSOLD PLAYERS AUCTION
            </h1>
            <p className="text-secondary text-sm mt-1">
              {unsoldPlayers.length} unsold player{unsoldPlayers.length !== 1 ? 's' : ''} remaining · {eligibleTeams.length} of {teams.length} team{teams.length !== 1 ? 's' : ''} eligible to bid
            </p>
          </div>
          <div className="flex flex-wrap gap-3 justify-center">
            {myTeam && (
              <button
                className="btn btn-outline text-xs py-2 px-4"
                onClick={() => exportTeamExcel(teams, myTeam.id, { roomCode: this.props.roomCode, startingPurse: STARTING_PURSE_CR })}
              >
                Download My Excel
              </button>
            )}
            {(this.props.isHost || !this.props.roomCode) && (
              <>
                <button
                  className="btn btn-outline text-xs py-2 px-4"
                  onClick={() => exportAllTeamsExcel(teams, this.props.roomCode || 'SOLO', { startingPurse: STARTING_PURSE_CR })}
                >
                  Download All Teams Excel
                </button>
                <button
                  className="btn btn-primary text-xs py-2 px-5 font-black"
                  onClick={this.handleEndUnsoldRound}
                >
                  End Unsold Round &amp; View Leaderboard
                </button>
              </>
            )}
          </div>
        </div>

        {/* Team Eligibility Grid */}
        <div className="mb-8">
          <h2 className="text-lg font-black text-accent uppercase tracking-widest mb-4">
            Team Eligibility &amp; Purse Status
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
            {teams.map((team) => {
              const squadSize = (team.players || []).length;
              const purse = round2(team.purse);
              const slotsLeft = Math.max(0, MAX_SQUAD_SIZE - squadSize);
              const eligible = this.isTeamEligible(team, 0.25);
              const isMine = String(team.id) === String(this.props.myTeamId);

              return (
                <div
                  key={team.id}
                  className="glass p-4"
                  style={{
                    borderLeft: `4px solid ${eligible ? '#00d084' : '#ff4d4d'}`,
                    borderColor: isMine ? '#d4af37' : undefined,
                  }}
                >
                  <div className="flex justify-between items-start gap-2 mb-2">
                    <div>
                      <div className="font-black text-md text-white">
                        {team.name} {isMine && <span className="text-xs text-accent">(YOU)</span>}
                      </div>
                      <div className="text-xs text-secondary">
                        Owner: <span className="text-white">{team.ownerName || team.name}</span>
                      </div>
                    </div>
                    <span
                      className="text-xs font-bold px-2 py-1 rounded uppercase"
                      style={{
                        background: eligible ? 'rgba(0,208,132,0.15)' : 'rgba(255,77,77,0.15)',
                        color: eligible ? '#00d084' : '#ff4d4d',
                      }}
                    >
                      {eligible ? 'Eligible' : squadSize >= MAX_SQUAD_SIZE ? 'Full' : 'Low Purse'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs mt-3 pt-2" style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                    <div>
                      <div className="text-secondary">Squad Size</div>
                      <div className="font-bold text-white">{squadSize} / {MAX_SQUAD_SIZE}</div>
                    </div>
                    <div>
                      <div className="text-secondary">Available Slots</div>
                      <div className="font-bold text-white">{slotsLeft}</div>
                    </div>
                    <div className="col-span-2">
                      <div className="text-secondary">Remaining Purse</div>
                      <div className="font-black text-lg text-accent">₹{purse.toFixed(2)} Cr</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Live Bidding Round Panel (shown when a player is active) */}
        {activePlayer && (
          <div className="glass p-6 mb-8" style={{ border: '2px solid #d4af37', background: 'rgba(10,15,28,0.9)' }}>
            <div className="flex flex-col md:flex-row gap-6 items-center">
              <div style={{ width: '140px', height: '140px', borderRadius: '14px', overflow: 'hidden', flexShrink: 0, border: '2px solid #d4af37' }}>
                <img src={activePlayer.image} alt={activePlayer.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              </div>

              <div className="flex-1 text-center md:text-left">
                <div className="flex flex-wrap items-center gap-2 justify-center md:justify-start mb-2">
                  <span className="text-xs font-black px-3 py-1 rounded-full uppercase" style={{ background: 'rgba(212,175,55,0.2)', color: '#d4af37' }}>
                    {ua.status === 'paused' ? 'Paused' : 'Live Re-Auction'}
                  </span>
                  <span className="text-xs font-bold px-3 py-1 rounded-full" style={{ background: 'rgba(255,255,255,0.08)', color: '#fff' }}>
                    {activePlayer.role}
                  </span>
                  <span className="text-xs font-bold px-3 py-1 rounded-full" style={{ background: 'rgba(255,255,255,0.08)', color: '#a0aaba' }}>
                    {activePlayer.iplTeam} · {activePlayer.country}
                  </span>
                </div>
                <h2 className="text-3xl font-black text-white">{activePlayer.name}</h2>
                <div className="text-secondary text-sm mt-1">
                  Base Price: <strong className="text-accent">₹{(activePlayer.basePrice || 0.25).toFixed(2)} Cr ({activePlayer.basePriceLabel || '₹25L'})</strong>
                </div>
              </div>

              <div className="text-center" style={{ minWidth: '200px' }}>
                <div className="text-xs text-secondary uppercase font-bold tracking-widest">Timer</div>
                <div className={`text-5xl font-black ${localTimer <= 5 ? 'text-danger animate-pulse' : 'text-accent'}`}>
                  {ua.status === 'paused' ? 'PAUSED' : `${localTimer}s`}
                </div>
                <div className="text-xs text-secondary uppercase font-bold tracking-widest mt-3">Current Bid</div>
                <div className="text-3xl font-black text-white">₹{round2(ua.currentBid).toFixed(2)} Cr</div>
                {ua.highestBidderName && (
                  <div className="text-xs font-bold mt-1" style={{ color: '#00d084' }}>
                    Highest Bidder: {ua.highestBidderName}
                  </div>
                )}
              </div>
            </div>

            {/* Bidding & Host Controls */}
            <div className="flex flex-wrap gap-3 justify-center items-center mt-6 pt-5" style={{ borderTop: '1px solid rgba(255,255,255,0.1)' }}>
              {myTeam && (
                <button
                  className="btn btn-primary px-8 py-4 text-md font-black"
                  onClick={() => this.handleBid(myTeam)}
                  disabled={ua.status !== 'active' || !isMyTeamEligible || isMyTeamLeading || localTimer === 0}
                >
                  {isMyTeamLeading
                    ? `Leading: ${myTeam.name}`
                    : !isMyTeamEligible
                      ? 'Team Ineligible'
                      : `Bid ₹${nextBidAmount.toFixed(2)} Cr`}
                </button>
              )}

              {(this.props.isHost || !this.props.roomCode) && (
                <>
                  {ua.status === 'active' ? (
                    <button className="btn btn-outline py-3 px-5 text-xs" onClick={this.handlePause}>
                      Pause
                    </button>
                  ) : (
                    <button className="btn btn-outline py-3 px-5 text-xs" onClick={this.handleResume}>
                      Resume
                    </button>
                  )}
                  <button
                    className="btn btn-primary py-3 px-5 text-xs"
                    style={{ background: '#00d084', color: '#050508' }}
                    onClick={() => this.finalizeCurrentPlayer(false)}
                    disabled={!ua.highestBidderId}
                  >
                    Sell Now
                  </button>
                  <button
                    className="btn btn-danger py-3 px-5 text-xs"
                    onClick={() => this.finalizeCurrentPlayer(true)}
                  >
                    Mark Unsold
                  </button>
                </>
              )}
            </div>

            {/* Bid History */}
            {ua.bidHistory.length > 0 && (
              <div className="mt-4 pt-3" style={{ borderTop: '1px solid rgba(255,255,255,0.08)', maxHeight: '130px', overflowY: 'auto' }}>
                <div className="text-xs font-bold uppercase tracking-widest text-accent mb-2">Bid History</div>
                {ua.bidHistory.slice(0, 8).map((b, i) => (
                  <div key={i} className="flex justify-between text-xs py-1">
                    <span><strong className="text-white">{b.teamName}</strong> bid <strong className="text-accent">₹{Number(b.amount).toFixed(2)} Cr</strong></span>
                    <span className="text-secondary">{b.time}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Unsold Players Selection List */}
        <div className="glass p-6">
          <div className="flex flex-col md:flex-row justify-between items-center gap-4 mb-6">
            <h2 className="text-xl font-black text-accent uppercase tracking-widest">
              Select Unsold Player ({filteredUnsold.length})
            </h2>
            <div className="flex flex-wrap gap-2 items-center">
              {['All', 'Batsman', 'Wicketkeeper', 'All-rounder', 'Bowler'].map((role) => (
                <button
                  key={role}
                  className={`btn text-xs py-2 px-3 ${roleFilter === role ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => this.setState({ roleFilter: role })}
                >
                  {role}
                </button>
              ))}
              <input
                type="text"
                placeholder="Search player or team..."
                value={searchQuery}
                onChange={(e) => this.setState({ searchQuery: e.target.value })}
                style={{ maxWidth: '220px', padding: '8px 14px', fontSize: '0.85rem' }}
              />
            </div>
          </div>

          {filteredUnsold.length === 0 ? (
            <div className="text-center py-12">
              <div className="text-xl font-bold text-white mb-2">
                {unsoldPlayers.length === 0 ? 'All unsold players have been processed!' : 'No players match your search.'}
              </div>
              {unsoldPlayers.length === 0 && (this.props.isHost || !this.props.roomCode) && (
                <button className="btn btn-primary mt-4 px-8 py-3" onClick={this.handleEndUnsoldRound}>
                  Calculate Fantasy Scores &amp; View Leaderboard
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
              {filteredUnsold.map((p) => {
                const canStart = ua.status !== 'active' && (this.props.isHost || !this.props.roomCode || (myTeam && this.isTeamEligible(myTeam, p.basePrice || 0.25)));
                return (
                  <div key={p.id} className="glass-panel p-4 flex flex-col justify-between gap-3" style={{ border: '1px solid rgba(255,255,255,0.08)' }}>
                    <div className="flex items-center gap-3">
                      <img
                        src={p.image}
                        alt={p.name}
                        style={{ width: '48px', height: '48px', borderRadius: '10px', objectFit: 'cover', flexShrink: 0, border: '1px solid rgba(212,175,55,0.4)' }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-white text-sm truncate">{p.name}</div>
                        <div className="text-xs text-secondary truncate">{p.role} · {p.iplTeam}</div>
                        <div className="flex gap-2 items-center mt-1">
                          <span className="text-xs text-accent font-bold">₹{(p.basePrice || 0.25).toFixed(2)} Cr</span>
                          <span className="text-xs px-2 py-0.5 rounded" style={{ background: 'rgba(255,77,77,0.15)', color: '#ff8a8a' }}>
                            Unsold
                          </span>
                          {p.isOverseas && (
                            <span className="text-xs px-2 py-0.5 rounded" style={{ background: 'rgba(0,82,155,0.35)', color: '#8cc6ff' }}>
                              OS
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <button
                      className="btn btn-primary w-full py-2 text-xs font-bold"
                      onClick={() => this.handleSelectPlayer(p)}
                      disabled={!canStart}
                    >
                      {ua.status === 'active' ? 'Round in Progress' : 'Select for Re-Auction'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }
}

export default UnsoldAuction;
