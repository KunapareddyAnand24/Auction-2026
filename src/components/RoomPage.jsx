import React, { Component } from 'react';
import { ref, set, runTransaction, onValue, onDisconnect, get } from 'firebase/database';
import { db } from '../firebase';
import playersData, { PLAYER_SETS } from '../data/playersData';
import { deduplicatePlayers } from '../utils/fantasyScoring';
import {
  DEFAULT_ROOM_CONFIG,
  MIN_COMPULSORY_SQUAD_SIZE,
  PURSE_OPTIONS_CR,
  MAX_SQUAD_OPTIONS,
  buildInviteLink,
  getPresenceSessionId,
  getRoomConfig,
  isRoomCreator,
  makeActivityEntry,
  toArray,
} from '../utils/auctionHelpers';
import RoomConfigPanel from './RoomConfigPanel';

class RoomPage extends Component {
  state = {
    roomCode: '',
    joinCode: '',
    hostTeamName: '',
    joinTeamName: '',
    maxTeams: 4,
    draftConfig: { ...DEFAULT_ROOM_CONFIG },
    lobbyConfig: { ...DEFAULT_ROOM_CONFIG },
    lobbyHostUid: null,
    lobbyStatus: 'waiting',
    savingConfig: false,
    configSavedNotice: '',
    isCreating: true,
    inLobby: false,
    activeRoomCode: '',
    lobbyTeams: [],
    lobbyPresence: [],
    isSpectatorJoin: false,
    copiedField: '',
    error: '',
    busy: false,
  };

  lobbyListener = null;
  lobbyRoomListener = null;
  presenceListener = null;
  connectedListener = null;

  componentDidMount() {
    this.generateRoomCode();
    if (this.props.pendingInviteCode) {
      this.setState({
        isCreating: false,
        joinCode: this.props.pendingInviteCode,
      });
    }
  }

  componentWillUnmount() {
    if (this.lobbyListener) this.lobbyListener();
    if (this.lobbyRoomListener) this.lobbyRoomListener();
    if (this.presenceListener) this.presenceListener();
    if (this.connectedListener) this.connectedListener();
  }

  generateRoomCode = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    this.setState({ roomCode: code });
  };

  shuffleArray = (array) => {
    const newArr = [...array];
    for (let i = newArr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [newArr[i], newArr[j]] = [newArr[j], newArr[i]];
    }
    return newArr;
  };

  handleMaxTeamsChange = (action) => {
    let { maxTeams } = this.state;
    if (action === 'increment' && maxTeams < 10) maxTeams++;
    if (action === 'decrement' && maxTeams > 2) maxTeams--;
    this.setState({ maxTeams });
  };

  buildPermanentPool = () => {
    const uniquePlayers = deduplicatePlayers(playersData);
    const setNums = [1, 2, 3, 4];
    let orderedPool = [];
    setNums.forEach((s) => {
      const playersInSet = uniquePlayers.filter((p) => p.set === s);
      orderedPool = orderedPool.concat(this.shuffleArray(playersInSet));
    });
    return orderedPool;
  };

  copyText = async (text, field) => {
    try {
      await navigator.clipboard.writeText(text);
      this.setState({ copiedField: field });
      setTimeout(() => this.setState({ copiedField: '' }), 2000);
    } catch {
      prompt(`Copy ${field}:`, text);
    }
  };

  attachLobbyPresence = (code, teamName, teamId, isHost, isSpectator) => {
    if (!db || !code) return;
    const sessionId = getPresenceSessionId();
    const presenceRef = ref(db, `rooms/${code}/presence/${sessionId}`);
    const connectedRef = ref(db, '.info/connected');

    if (this.connectedListener) this.connectedListener();
    this.connectedListener = onValue(connectedRef, (snap) => {
      if (snap.val() === true) {
        onDisconnect(presenceRef).remove();
        set(presenceRef, {
          sessionId,
          uid: this.props.userUid || null,
          name: this.props.userName || 'Manager',
          teamId: isSpectator ? null : teamId,
          teamName: isSpectator ? 'Spectator' : teamName,
          isHost: !!isHost,
          isSpectator: !!isSpectator,
          onlineAt: Date.now(),
        });
      }
    });

    if (this.lobbyRoomListener) this.lobbyRoomListener();
    this.lobbyRoomListener = onValue(ref(db, `rooms/${code}`), (snap) => {
      const data = snap.val();
      if (!data) return;
      const cfg = getRoomConfig(data);
      this.setState({
        lobbyTeams: toArray(data.teams),
        lobbyConfig: cfg,
        lobbyHostUid: data.hostUid || null,
        lobbyStatus: data.status || 'waiting',
      });
    });

    if (this.presenceListener) this.presenceListener();
    this.presenceListener = onValue(ref(db, `rooms/${code}/presence`), (snap) => {
      this.setState({ lobbyPresence: toArray(snap.val()) });
    });
  };

  handleSaveLobbyConfig = async (nextConfig) => {
    const { activeRoomCode } = this.state;
    if (!db || !activeRoomCode) return;

    const validPurse = PURSE_OPTIONS_CR.includes(Number(nextConfig.initialPurse)) ? Number(nextConfig.initialPurse) : DEFAULT_ROOM_CONFIG.initialPurse;
    const validMax = MAX_SQUAD_OPTIONS.includes(Number(nextConfig.maxSquadSize)) ? Number(nextConfig.maxSquadSize) : DEFAULT_ROOM_CONFIG.maxSquadSize;

    this.setState({ savingConfig: true, configSavedNotice: '', error: '' });
    try {
      const roomRef = ref(db, `rooms/${activeRoomCode}`);
      let rejected = '';
      const result = await runTransaction(roomRef, (current) => {
        if (!current) return current;
        if (!isRoomCreator(current, this.props.userUid, !this.state.isSpectatorJoin && this.props.isHost)) {
          rejected = 'Only the Room Creator can modify room configuration.';
          return;
        }
        if (current.status !== 'waiting' || current.config?.locked) {
          rejected = 'Configuration is locked because the main auction has already begun.';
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

        // Re-allocate purse to every participating team before auction starts
        if (Array.isArray(current.teams)) {
          current.teams = current.teams.map((t) => ({
            ...t,
            purse: toArray(t.players).length === 0 ? validPurse : t.purse,
          }));
        }

        if (!current.activity) current.activity = {};
        current.activity[`cfg_${Date.now()}`] = makeActivityEntry(
          'system',
          `Room configuration updated: ₹${validPurse} Cr purse, squad ${MIN_COMPULSORY_SQUAD_SIZE}–${validMax} players`
        );
        return current;
      });

      if (!result.committed && rejected) {
        this.setState({ error: rejected, savingConfig: false });
        return;
      }

      this.setState({
        savingConfig: false,
        configSavedNotice: `Saved: ₹${validPurse} Cr purse allocated to all teams · Squad ${MIN_COMPULSORY_SQUAD_SIZE}–${validMax} players`,
      });
      setTimeout(() => this.setState({ configSavedNotice: '' }), 3500);
    } catch (err) {
      console.error('Save config error:', err);
      this.setState({ error: `Failed to save configuration: ${err.message}`, savingConfig: false });
    }
  };

  handleCreateRoom = async () => {
    const { roomCode, hostTeamName, maxTeams, draftConfig } = this.state;

    if (!roomCode) {
      this.setState({ error: 'Please generate a room code first.' });
      return;
    }
    if (!hostTeamName.trim()) {
      this.setState({ error: 'Please enter your team name.' });
      return;
    }

    const initialPurse = PURSE_OPTIONS_CR.includes(Number(draftConfig.initialPurse))
      ? Number(draftConfig.initialPurse)
      : DEFAULT_ROOM_CONFIG.initialPurse;
    const maxSquadSize = MAX_SQUAD_OPTIONS.includes(Number(draftConfig.maxSquadSize))
      ? Number(draftConfig.maxSquadSize)
      : DEFAULT_ROOM_CONFIG.maxSquadSize;

    const ownerName = this.props.userName || hostTeamName.trim();
    const roomConfig = {
      initialPurse,
      maxSquadSize,
      minSquadSize: MIN_COMPULSORY_SQUAD_SIZE,
      currency: 'INR',
      locked: false,
      updatedAt: new Date().toISOString(),
      updatedBy: ownerName,
    };

    const teams = [
      {
        id: 1,
        name: hostTeamName.trim(),
        ownerName,
        ownerUid: this.props.userUid || null,
        ownerEmail: this.props.userEmail || null,
        purse: initialPurse,
        players: [],
      },
    ];

    if (!db) {
      this.setState({ error: 'Firebase is not configured correctly.' });
      return;
    }

    this.setState({ busy: true, error: '' });
    try {
      const orderedPool = this.buildPermanentPool();
      const inviteLink = buildInviteLink(roomCode);

      await set(ref(db, `rooms/${roomCode}`), {
        teams,
        config: roomConfig,
        maxAllowedTeams: maxTeams,
        hostUid: this.props.userUid || null,
        hostName: ownerName,
        inviteLink,
        currentPlayerIndex: 0,
        currentBid: 0,
        highestBidderId: null,
        highestBidderName: null,
        highestBidderOwner: null,
        status: 'waiting',
        maxPlayers: orderedPool.length,
        playersPool: orderedPool,
        currentSet: 1,
        currentSetName: PLAYER_SETS[1],
        auctionRound: 'main',
        createdAt: new Date().toISOString(),
        activity: {
          init: makeActivityEntry(
            'system',
            `Room ${roomCode} created by ${ownerName} (₹${initialPurse} Cr purse, ${MIN_COMPULSORY_SQUAD_SIZE}–${maxSquadSize} squad)`
          ),
        },
      });

      this.props.setMyTeamId(teams[0].id);
      this.props.setIsHost(true);
      this.props.setIsSpectator?.(false);
      this.props.setRoomCode(roomCode);
      this.props.setTeams(teams);
      if (this.props.clearPendingInvite) this.props.clearPendingInvite();

      this.setState({
        inLobby: true,
        activeRoomCode: roomCode,
        lobbyTeams: teams,
        lobbyConfig: roomConfig,
        lobbyHostUid: this.props.userUid || null,
        isSpectatorJoin: false,
        busy: false,
      });
      this.attachLobbyPresence(roomCode, teams[0].name, teams[0].id, true, false);
    } catch (error) {
      console.error('Error creating room:', error);
      this.setState({ error: `Failed to create room: ${error.message}`, busy: false });
    }
  };

  handleJoinRoom = async (asSpectator = false) => {
    const cleanCode = (this.state.joinCode || '').trim().toUpperCase();
    const cleanTeamName = (this.state.joinTeamName || '').trim();

    if (!cleanCode) {
      this.setState({ error: 'Please enter a room code.' });
      return;
    }
    if (!asSpectator && !cleanTeamName) {
      this.setState({ error: 'Please enter your team name or join as a Spectator.' });
      return;
    }
    if (!db) {
      this.setState({ error: 'Firebase is not configured.' });
      return;
    }

    this.setState({ busy: true, error: '' });
    try {
      const roomRef = ref(db, `rooms/${cleanCode}`);
      const snap = await get(roomRef);
      if (!snap.exists()) {
        this.setState({ error: `Room "${cleanCode}" was not found.`, busy: false });
        return;
      }

      const existingSnap = snap.val();
      const ownerName = this.props.userName || cleanTeamName || 'Spectator';

      if (asSpectator) {
        this.props.setRoomCode(cleanCode);
        this.props.setTeams(existingSnap.teams || []);
        this.props.setMyTeamId(null);
        this.props.setIsHost(false);
        this.props.setIsSpectator?.(true);
        if (this.props.clearPendingInvite) this.props.clearPendingInvite();

        this.setState({
          inLobby: true,
          activeRoomCode: cleanCode,
          lobbyTeams: toArray(existingSnap.teams),
          lobbyConfig: getRoomConfig(existingSnap),
          lobbyHostUid: existingSnap.hostUid || null,
          isSpectatorJoin: true,
          busy: false,
        });
        this.attachLobbyPresence(cleanCode, 'Spectator', null, false, true);
        if (existingSnap.status === 'active') this.props.setView('auction');
        else if (existingSnap.status === 'unsoldAuction') this.props.setView('unsoldAuction');
        else if (existingSnap.status === 'finished') this.props.setView('results');
        return;
      }

      let joinedTeamId = null;
      let finalTeams = [];
      let finalConfig = getRoomConfig(existingSnap);
      let rejectReason = '';
      let isReturningHost = false;

      const result = await runTransaction(roomRef, (currentData) => {
        if (!currentData) return currentData;
        if (!currentData.teams) currentData.teams = [];
        const maxAllowed = currentData.maxAllowedTeams || 10;
        const roomCfg = getRoomConfig(currentData);
        finalConfig = roomCfg;

        const existingTeam = currentData.teams.find(
          (t) =>
            (this.props.userUid && t.ownerUid && String(t.ownerUid) === String(this.props.userUid)) ||
            t.name.toLowerCase() === cleanTeamName.toLowerCase()
        );
        if (existingTeam) {
          if (
            existingTeam.ownerUid &&
            this.props.userUid &&
            String(existingTeam.ownerUid) !== String(this.props.userUid)
          ) {
            rejectReason = `Team "${existingTeam.name}" is already claimed by another owner.`;
            return;
          }
          if (!existingTeam.ownerName) existingTeam.ownerName = ownerName;
          if (!existingTeam.ownerUid && this.props.userUid) existingTeam.ownerUid = this.props.userUid;
          joinedTeamId = existingTeam.id;
          isReturningHost =
            currentData.hostUid && this.props.userUid
              ? String(currentData.hostUid) === String(this.props.userUid)
              : existingTeam.id === 1;
          finalTeams = currentData.teams;
          return currentData;
        }

        if (currentData.teams.length >= maxAllowed) {
          rejectReason = `Room is full (${currentData.teams.length}/${maxAllowed} teams). You can watch as a Spectator.`;
          return;
        }

        // Allocate the room's configured initial purse automatically
        joinedTeamId = currentData.teams.length + 1;
        const newTeam = {
          id: joinedTeamId,
          name: cleanTeamName,
          ownerName,
          ownerUid: this.props.userUid || null,
          ownerEmail: this.props.userEmail || null,
          purse: roomCfg.initialPurse,
          players: [],
        };
        currentData.teams.push(newTeam);
        if (!currentData.activity) currentData.activity = {};
        currentData.activity[`join_${Date.now()}`] = makeActivityEntry(
          'join',
          `${ownerName} joined with ${cleanTeamName} (₹${roomCfg.initialPurse} Cr purse)`
        );
        finalTeams = currentData.teams;
        return currentData;
      });

      if (!result.committed && !joinedTeamId) {
        this.setState({ error: rejectReason || 'Could not join room.', busy: false });
        return;
      }

      this.props.setRoomCode(cleanCode);
      this.props.setTeams(finalTeams);
      this.props.setMyTeamId(joinedTeamId);
      this.props.setIsHost(isReturningHost);
      this.props.setIsSpectator?.(false);
      if (this.props.clearPendingInvite) this.props.clearPendingInvite();

      const freshStatus = existingSnap?.status;
      if (freshStatus === 'active') { this.props.setView('auction'); return; }
      if (freshStatus === 'unsoldAuction') { this.props.setView('unsoldAuction'); return; }
      if (freshStatus === 'finished') { this.props.setView('results'); return; }

      this.setState({
        inLobby: true,
        activeRoomCode: cleanCode,
        lobbyTeams: finalTeams,
        lobbyConfig: finalConfig,
        lobbyHostUid: existingSnap.hostUid || null,
        isSpectatorJoin: false,
        busy: false,
      });
      this.attachLobbyPresence(cleanCode, cleanTeamName, joinedTeamId, isReturningHost, false);
    } catch (error) {
      console.error('Error joining room:', error);
      this.setState({ error: 'Failed to join room. Check your connection.', busy: false });
    }
  };

  renderLobby() {
    const {
      activeRoomCode,
      lobbyTeams,
      lobbyPresence,
      isSpectatorJoin,
      copiedField,
      lobbyConfig,
      lobbyHostUid,
      lobbyStatus,
      savingConfig,
      configSavedNotice,
      error,
    } = this.state;
    const inviteLink = buildInviteLink(activeRoomCode);
    const spectators = lobbyPresence.filter((p) => p.isSpectator);
    const canEditConfig =
      !isSpectatorJoin &&
      isRoomCreator({ hostUid: lobbyHostUid }, this.props.userUid, lobbyTeams[0]?.ownerUid === this.props.userUid || !lobbyHostUid);
    const isLocked = lobbyConfig.locked || lobbyStatus !== 'waiting';

    return (
      <div className="container animate-fade-in max-w-3xl mx-auto">
        <div className="flex flex-col gap-5">
          <div className="t-card">
            <div className="t-card-header">
              <div>
                <div className="t-player-kicker">
                  {isSpectatorJoin ? 'Spectator Waiting Lobby' : 'Private Auction Room Ready'}
                </div>
                <h2 className="text-2xl font-extrabold text-primary tracking-wider">
                  ROOM: {activeRoomCode}
                </h2>
              </div>
              <span className="t-pill t-pill--live">
                <span className="t-status-dot t-status-dot--live" />
                {lobbyPresence.length} connected
              </span>
            </div>

            <div className="t-card-body">
              {error && <div className="alert-error mb-4">{error}</div>}

              <div className="invite-link-box mb-5">
                <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                  <input
                    type="text"
                    readOnly
                    value={inviteLink}
                    className="text-xs font-mono flex-1"
                    onFocus={(e) => e.target.select()}
                  />
                  <button type="button" className="t-btn-sm" onClick={() => this.copyText(activeRoomCode, 'code')}>
                    {copiedField === 'code' ? 'Copied Code' : 'Copy Code'}
                  </button>
                  <button type="button" className="t-btn-sm t-btn-sm--gold" onClick={() => this.copyText(inviteLink, 'link')}>
                    {copiedField === 'link' ? 'Copied Link' : 'Copy Invite Link'}
                  </button>
                </div>
              </div>

              <div className="mb-4">
                <div className="t-mini-stat-label mb-2">
                  Authorized Teams ({lobbyTeams.length}) — Purse ₹{lobbyConfig.initialPurse} Cr Each
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {lobbyTeams.map((t) => {
                    const online = lobbyPresence.some(
                      (p) => (p.teamId && String(p.teamId) === String(t.id)) || (t.ownerUid && p.uid === t.ownerUid)
                    );
                    return (
                      <div key={t.id} className="glass-panel p-3 flex justify-between items-center">
                        <div>
                          <div className="font-bold text-primary text-sm flex items-center gap-2">
                            <span className={`t-status-dot ${online ? 't-status-dot--live' : ''}`} />
                            {t.name}
                          </div>
                          <div className="text-xs text-secondary">Owner: {t.ownerName}</div>
                        </div>
                        <span className="text-xs font-extrabold text-accent">₹{t.purse} Cr</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {spectators.length > 0 && (
                <div className="mb-4">
                  <div className="t-mini-stat-label mb-2">Spectators ({spectators.length})</div>
                  <div className="flex flex-wrap gap-2">
                    {spectators.map((s) => (
                      <span key={s.sessionId} className="t-pill t-pill--neutral">{s.name}</span>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                className="btn btn-primary w-full py-3 mt-2"
                onClick={() => this.props.setView('rules')}
              >
                Enter Auction Arena
              </button>
            </div>
          </div>

          {/* Room Configuration Panel (Editable by Room Creator until Auction Starts) */}
          <RoomConfigPanel
            config={lobbyConfig}
            canEdit={canEditConfig}
            isLocked={isLocked}
            saving={savingConfig}
            savedNotice={configSavedNotice}
            onSave={this.handleSaveLobbyConfig}
            mode="live"
          />
        </div>
      </div>
    );
  }

  render() {
    if (this.state.inLobby) {
      return this.renderLobby();
    }

    const { isCreating, maxTeams, hostTeamName, joinCode, joinTeamName, copiedField, error, busy, draftConfig } = this.state;
    const totalPermanentPlayers = deduplicatePlayers(playersData).length;
    const previewInvite = buildInviteLink(this.state.roomCode);

    return (
      <div className="container animate-fade-in max-w-2xl mx-auto">
        {!db && (
          <div className="alert-warning">
            <strong className="font-bold text-danger">CRITICAL:</strong>{' '}
            <span className="text-danger">Firebase is not configured. Real-time features will not work.</span>
          </div>
        )}
        <div className="t-card p-6 md:p-8">
          <div className="flex gap-3 mb-6">
            <button
              className={`btn flex-1 ${isCreating ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => this.setState({ isCreating: true, error: '' })}
            >
              Create Room
            </button>
            <button
              className={`btn flex-1 ${!isCreating ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => this.setState({ isCreating: false, error: '' })}
            >
              Join Room
            </button>
          </div>

          {error && <div className="alert-error mb-4">{error}</div>}

          {isCreating ? (
            <div className="flex flex-col gap-5 t-panel-enter">
              <div className="flex justify-between items-center flex-wrap gap-2">
                <div>
                  <h2 className="text-xl font-extrabold text-primary">Private Auction Room</h2>
                  <div className="text-xs text-secondary">{totalPermanentPlayers} permanent players · ₹25L base · 15s countdown</div>
                </div>
                <div className="flex gap-2">
                  <button type="button" className="t-btn-sm" onClick={this.generateRoomCode}>
                    CODE: <strong className="text-accent">{this.state.roomCode}</strong>
                  </button>
                  <button type="button" className="t-btn-sm" onClick={() => this.copyText(previewInvite, 'preview')}>
                    {copiedField === 'preview' ? 'Copied' : 'Copy Link'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="t-mini-stat-label block mb-2">Your Team Name</label>
                  <input
                    type="text"
                    placeholder="Enter franchise name"
                    value={hostTeamName}
                    onChange={(e) => this.setState({ hostTeamName: e.target.value })}
                  />
                </div>
                <div>
                  <label className="t-mini-stat-label block mb-2">Maximum Teams Allowed</label>
                  <div className="flex items-center justify-between glass-panel px-3 py-1">
                    <button type="button" className="t-btn-sm" onClick={() => this.handleMaxTeamsChange('decrement')}>-</button>
                    <span className="text-lg font-extrabold text-primary">{maxTeams}</span>
                    <button type="button" className="t-btn-sm" onClick={() => this.handleMaxTeamsChange('increment')}>+</button>
                  </div>
                </div>
              </div>

              {/* Room Creator Configuration */}
              <RoomConfigPanel
                config={draftConfig}
                canEdit={true}
                isLocked={false}
                onChangeDraft={(cfg) => this.setState({ draftConfig: cfg })}
                mode="create"
              />

              <button
                className="btn btn-primary w-full py-3"
                onClick={this.handleCreateRoom}
                disabled={busy}
              >
                {busy ? 'Creating Room...' : `Create Room (₹${draftConfig.initialPurse} Cr · Max ${draftConfig.maxSquadSize})`}
              </button>
            </div>
          ) : (
            <div className="t-panel-enter">
              <h2 className="text-xl font-extrabold text-primary mb-5">Join Existing Room</h2>
              <div className="mb-4">
                <label className="t-mini-stat-label block mb-2">6-Digit Room Code</label>
                <input
                  type="text"
                  placeholder="e.g. A1B2C3"
                  maxLength={8}
                  value={joinCode}
                  onChange={(e) => this.setState({ joinCode: e.target.value.toUpperCase() })}
                  className="text-center text-2xl tracking-widest py-3 font-extrabold"
                />
              </div>

              <div className="mb-6">
                <label className="t-mini-stat-label block mb-2">Your Team Name</label>
                <input
                  type="text"
                  placeholder="Enter franchise name"
                  value={joinTeamName}
                  onChange={(e) => this.setState({ joinTeamName: e.target.value })}
                />
              </div>

              <button
                className="btn btn-primary w-full py-3 mb-3"
                onClick={() => this.handleJoinRoom(false)}
                disabled={busy}
              >
                {busy ? 'Joining...' : 'Join as Team Owner'}
              </button>

              <button
                className="btn btn-outline w-full py-3"
                onClick={() => this.handleJoinRoom(true)}
                disabled={busy}
              >
                Watch in Spectator Mode (No Bidding)
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }
}

export default RoomPage;
