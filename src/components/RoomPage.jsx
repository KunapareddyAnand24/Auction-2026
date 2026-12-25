import React, { Component } from 'react';
import { ref, set, runTransaction, onValue, onDisconnect, get } from 'firebase/database';
import { db } from '../firebase';
import playersData, { PLAYER_SETS } from '../data/playersData';
import { STARTING_PURSE_CR, deduplicatePlayers } from '../utils/fantasyScoring';
import { buildInviteLink, getPresenceSessionId, makeActivityEntry, toArray } from '../utils/auctionHelpers';

class RoomPage extends Component {
  state = {
    roomCode: '',
    joinCode: '',
    hostTeamName: '',
    joinTeamName: '',
    maxTeams: 4,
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

  // Uses ALL unique players from the permanent master player list organized by set (no duplicates, no additions)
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

    if (this.lobbyListener) this.lobbyListener();
    this.lobbyListener = onValue(ref(db, `rooms/${code}/teams`), (snap) => {
      this.setState({ lobbyTeams: toArray(snap.val()) });
    });

    if (this.presenceListener) this.presenceListener();
    this.presenceListener = onValue(ref(db, `rooms/${code}/presence`), (snap) => {
      this.setState({ lobbyPresence: toArray(snap.val()) });
    });
  };

  handleCreateRoom = async () => {
    const { roomCode, hostTeamName, maxTeams } = this.state;

    if (!roomCode) {
      this.setState({ error: 'Please generate a room code first.' });
      return;
    }
    if (!hostTeamName.trim()) {
      this.setState({ error: 'Please enter your team name.' });
      return;
    }

    const ownerName = this.props.userName || hostTeamName.trim();
    const teams = [
      {
        id: 1,
        name: hostTeamName.trim(),
        ownerName,
        ownerUid: this.props.userUid || null,
        ownerEmail: this.props.userEmail || null,
        purse: STARTING_PURSE_CR,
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

      const roomRef = ref(db, `rooms/${roomCode}`);
      await set(roomRef, {
        teams,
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
          init: makeActivityEntry('system', `Room ${roomCode} created by ${ownerName} (${hostTeamName.trim()})`),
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

      const ownerName = this.props.userName || cleanTeamName || 'Spectator';

      if (asSpectator) {
        const existingData = snap.val();
        this.props.setRoomCode(cleanCode);
        this.props.setTeams(existingData.teams || []);
        this.props.setMyTeamId(null);
        this.props.setIsHost(false);
        this.props.setIsSpectator?.(true);
        if (this.props.clearPendingInvite) this.props.clearPendingInvite();

        this.setState({
          inLobby: true,
          activeRoomCode: cleanCode,
          lobbyTeams: toArray(existingData.teams),
          isSpectatorJoin: true,
          busy: false,
        });
        this.attachLobbyPresence(cleanCode, 'Spectator', null, false, true);
        if (existingData.status === 'active') {
          this.props.setView('auction');
        } else if (existingData.status === 'unsoldAuction') {
          this.props.setView('unsoldAuction');
        } else if (existingData.status === 'finished') {
          this.props.setView('results');
        }
        return;
      }

      let joinedTeamId = null;
      let finalTeams = [];
      let rejectReason = '';
      let isReturningHost = false;

      const result = await runTransaction(roomRef, (currentData) => {
        if (!currentData) return currentData;
        if (!currentData.teams) currentData.teams = [];
        const maxAllowed = currentData.maxAllowedTeams || 10;

        // Reconnect by matching ownerUid or case-insensitive team name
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

        joinedTeamId = currentData.teams.length + 1;
        const newTeam = {
          id: joinedTeamId,
          name: cleanTeamName,
          ownerName,
          ownerUid: this.props.userUid || null,
          ownerEmail: this.props.userEmail || null,
          purse: STARTING_PURSE_CR,
          players: [],
        };
        currentData.teams.push(newTeam);
        if (!currentData.activity) currentData.activity = {};
        currentData.activity[`join_${Date.now()}`] = makeActivityEntry(
          'join',
          `${ownerName} joined with ${cleanTeamName}`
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

      const freshStatus = snap.val()?.status;
      if (freshStatus === 'active') {
        this.props.setView('auction');
        return;
      }
      if (freshStatus === 'unsoldAuction') {
        this.props.setView('unsoldAuction');
        return;
      }
      if (freshStatus === 'finished') {
        this.props.setView('results');
        return;
      }

      this.setState({
        inLobby: true,
        activeRoomCode: cleanCode,
        lobbyTeams: finalTeams,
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
    const { activeRoomCode, lobbyTeams, lobbyPresence, isSpectatorJoin, copiedField } = this.state;
    const inviteLink = buildInviteLink(activeRoomCode);
    const spectators = lobbyPresence.filter((p) => p.isSpectator);

    return (
      <div className="container animate-fade-in max-w-2xl mx-auto">
        <div className="glass p-8">
          <div className="text-center mb-6">
            <div className="text-xs font-bold uppercase tracking-widest text-accent mb-2">
              {isSpectatorJoin ? 'Spectator Waiting Lobby' : 'Private Auction Room Ready'}
            </div>
            <h2 className="gradient-text text-3xl md:text-4xl font-black tracking-widest">
              ROOM: {activeRoomCode}
            </h2>
            <p className="text-secondary text-sm mt-2">
              Share this room code or invitation link with team owners to join before starting.
            </p>
          </div>

          {/* Shareable Invite Box */}
          <div className="invite-link-box mb-6">
            <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
              <input
                type="text"
                readOnly
                value={inviteLink}
                className="text-xs font-mono flex-1"
                onFocus={(e) => e.target.select()}
              />
              <button
                type="button"
                className="btn btn-outline text-xs py-2 px-4"
                onClick={() => this.copyText(activeRoomCode, 'code')}
              >
                {copiedField === 'code' ? 'Copied Code!' : 'Copy Code'}
              </button>
              <button
                type="button"
                className="btn btn-primary text-xs py-2 px-4"
                onClick={() => this.copyText(inviteLink, 'link')}
              >
                {copiedField === 'link' ? 'Copied Link!' : 'Copy Invite Link'}
              </button>
            </div>
          </div>

          {/* Joined Teams */}
          <div className="mb-6">
            <div className="flex justify-between items-center mb-3">
              <h3 className="text-sm font-black uppercase tracking-widest text-accent">
                Authorized Teams ({lobbyTeams.length})
              </h3>
              <span className="text-xs text-success font-bold">
                ● {lobbyPresence.length} connected
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {lobbyTeams.map((t) => {
                const online = lobbyPresence.some(
                  (p) => (p.teamId && String(p.teamId) === String(t.id)) || (t.ownerUid && p.uid === t.ownerUid)
                );
                return (
                  <div key={t.id} className="glass-panel p-3 flex justify-between items-center border border-white/10">
                    <div>
                      <div className="font-bold text-white text-sm flex items-center gap-2">
                        <span className={`presence-dot ${online ? 'online' : ''}`} />
                        {t.name}
                      </div>
                      <div className="text-xs text-secondary">Owner: {t.ownerName}</div>
                    </div>
                    <span className="text-xs font-black text-accent">₹{t.purse} Cr</span>
                  </div>
                );
              })}
            </div>
          </div>

          {spectators.length > 0 && (
            <div className="mb-6">
              <div className="text-xs uppercase tracking-widest text-secondary font-bold mb-2">
                Spectators Watching ({spectators.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {spectators.map((s) => (
                  <span key={s.sessionId} className="mini-tag mini-tag--gray">
                    👁 {s.name}
                  </span>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            className="btn btn-primary w-full py-4 text-md font-black"
            onClick={() => this.props.setView('rules')}
          >
            Enter Auction Arena
          </button>
        </div>
      </div>
    );
  }

  render() {
    if (this.state.inLobby) {
      return this.renderLobby();
    }

    const { isCreating, maxTeams, hostTeamName, joinCode, joinTeamName, copiedField, error, busy } = this.state;
    const totalPermanentPlayers = deduplicatePlayers(playersData).length;
    const previewInvite = buildInviteLink(this.state.roomCode);

    return (
      <div className="container animate-fade-in">
        {!db && (
          <div className="alert-warning">
            <strong className="font-bold text-danger">CRITICAL:</strong>{' '}
            <span className="text-danger">Firebase is not configured. Real-time features will not work.</span>
          </div>
        )}
        <div className="glass p-6 md:p-10 max-w-lg mx-auto">
          <div className="flex gap-3 mb-8">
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
            <div className="create-section animate-fade-in">
              <h2 className="text-2xl mb-4 text-center font-bold">Private Auction Room</h2>
              <div className="mb-5 text-center">
                <div className="flex gap-2 justify-center flex-wrap">
                  <button className="btn btn-outline py-2 px-5" onClick={this.generateRoomCode}>
                    CODE: <strong className="text-accent">{this.state.roomCode}</strong> ↻
                  </button>
                  <button
                    className="btn btn-outline py-2 px-4 text-xs"
                    onClick={() => this.copyText(previewInvite, 'preview')}
                  >
                    {copiedField === 'preview' ? 'Copied Link!' : 'Copy Invite Link'}
                  </button>
                </div>
              </div>

              <div className="mb-5">
                <label className="text-accent text-xs font-bold tracking-widest uppercase mb-2 block">
                  Your Team Name
                </label>
                <input
                  type="text"
                  placeholder="Enter your franchise name"
                  value={hostTeamName}
                  onChange={(e) => this.setState({ hostTeamName: e.target.value })}
                />
              </div>

              <div className="mb-5">
                <label className="text-accent text-xs font-bold tracking-widest uppercase mb-2 block">
                  Maximum Teams Allowed
                </label>
                <div className="flex items-center justify-between glass px-4 py-2 mt-2">
                  <button className="btn-outline px-4 py-1" onClick={() => this.handleMaxTeamsChange('decrement')}>
                    -
                  </button>
                  <span className="text-2xl font-black">{maxTeams}</span>
                  <button className="btn-outline px-4 py-1" onClick={() => this.handleMaxTeamsChange('increment')}>
                    +
                  </button>
                </div>
              </div>

              <div className="text-center mb-6">
                <div className="pool-indicator">
                  <span className="pool-indicator-dot"></span>
                  {totalPermanentPlayers} Permanent Master Players · ₹25L Base Price · 15s Timer
                </div>
              </div>

              <button
                className="btn btn-primary w-full mt-2 py-4 text-md"
                onClick={this.handleCreateRoom}
                disabled={busy}
              >
                {busy ? 'Creating Room...' : 'Create Game Room'}
              </button>
            </div>
          ) : (
            <div className="join-section text-center animate-fade-in">
              <h2 className="text-2xl mb-6 font-bold">Join Existing Room</h2>
              <div className="mb-5 text-left">
                <label className="text-accent text-xs font-bold tracking-widest uppercase block mb-2">
                  Enter 6-Digit Room Code
                </label>
                <input
                  type="text"
                  placeholder="e.g. A1B2C3"
                  maxLength={8}
                  value={joinCode}
                  onChange={(e) => this.setState({ joinCode: e.target.value.toUpperCase() })}
                  className="text-center text-3xl tracking-widest py-4 font-black"
                />
              </div>

              <div className="mb-6 text-left">
                <label className="text-accent text-xs font-bold tracking-widest uppercase block mb-2">
                  Your Team Name
                </label>
                <input
                  type="text"
                  placeholder="Enter your franchise name"
                  value={joinTeamName}
                  onChange={(e) => this.setState({ joinTeamName: e.target.value })}
                  className="py-3"
                />
              </div>

              <button
                className="btn btn-primary w-full py-4 text-md mb-3"
                onClick={() => this.handleJoinRoom(false)}
                disabled={busy}
              >
                {busy ? 'Joining...' : 'Join as Team Owner'}
              </button>

              <button
                className="btn btn-outline w-full py-3 text-xs"
                onClick={() => this.handleJoinRoom(true)}
                disabled={busy}
              >
                👁 Watch in Spectator Mode (No Bidding)
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }
}

export default RoomPage;
