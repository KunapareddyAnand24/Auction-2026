import React, { Component } from 'react';
import { ref, set, runTransaction } from 'firebase/database';
import { db } from '../firebase';
import playersData, { PLAYER_SETS } from '../data/playersData';
import { STARTING_PURSE_CR, deduplicatePlayers } from '../utils/fantasyScoring';

class RoomPage extends Component {
  state = {
    roomCode: '',
    joinCode: '',
    hostTeamName: '',
    joinTeamName: '',
    maxTeams: 2,
    isCreating: true,
  };

  componentDidMount() {
    this.generateRoomCode();
  }

  generateRoomCode = () => {
    const code = Math.random().toString(36).substring(2, 8).toUpperCase();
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

  // Uses ALL unique players from the permanent master player list organized by set (no duplicates, no omissions)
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

  handleCreateRoom = async () => {
    const { roomCode, hostTeamName, maxTeams } = this.state;

    if (!roomCode) {
      alert('Please generate a room code first.');
      return;
    }
    if (!hostTeamName.trim()) {
      alert('Please enter your team name.');
      return;
    }

    const ownerName = this.props.userName || hostTeamName.trim();
    const teams = [
      { id: 1, name: hostTeamName.trim(), ownerName, purse: STARTING_PURSE_CR, players: [] },
    ];

    if (!db) {
      alert('Firebase is not configured correctly. Please check console for details.');
      return;
    }

    try {
      const orderedPool = this.buildPermanentPool();

      const roomRef = ref(db, `rooms/${this.state.roomCode}`);
      await set(roomRef, {
        teams,
        maxAllowedTeams: maxTeams,
        currentPlayerIndex: 0,
        currentBid: 0,
        highestBidderId: null,
        status: 'waiting',
        maxPlayers: orderedPool.length,
        playersPool: orderedPool,
        currentSet: 1,
        currentSetName: PLAYER_SETS[1],
        auctionRound: 'main',
        createdAt: new Date().toISOString(),
      });

      this.props.setMyTeamId(teams[0].id);
      this.props.setIsHost(true);
      this.props.setRoomCode(roomCode);
      this.props.setTeams(teams);
      this.props.setView('rules');
    } catch (error) {
      console.error('Error creating room:', error);
      alert(`Failed to create room: ${error.message}`);
    }
  };

  handleJoinRoom = async () => {
    const { joinCode, joinTeamName } = this.state;
    if (!joinCode || !joinTeamName.trim()) {
      alert('Please enter a room code and your team name.');
      return;
    }

    try {
      if (!db) {
        alert('Firebase is not configured. Please check firebase.js');
        return;
      }
      const roomRef = ref(db, `rooms/${joinCode}`);
      const ownerName = this.props.userName || joinTeamName.trim();

      let joinedTeamId = null;
      let finalTeams = [];
      const result = await runTransaction(roomRef, (currentData) => {
        if (currentData) {
          if (!currentData.teams) currentData.teams = [];
          const maxAllowed = currentData.maxAllowedTeams || 10;

          const existingTeam = currentData.teams.find(
            (t) => t.name.toLowerCase() === joinTeamName.trim().toLowerCase()
          );
          if (existingTeam) {
            if (!existingTeam.ownerName) existingTeam.ownerName = ownerName;
            joinedTeamId = existingTeam.id;
            finalTeams = currentData.teams;
            return currentData;
          }

          if (currentData.teams.length >= maxAllowed) return;

          joinedTeamId = currentData.teams.length + 1;
          const newTeam = {
            id: joinedTeamId,
            name: joinTeamName.trim(),
            ownerName,
            purse: STARTING_PURSE_CR,
            players: [],
          };
          currentData.teams.push(newTeam);
          finalTeams = currentData.teams;
        }
        return currentData;
      });

      if (!result.committed && !joinedTeamId) {
        alert("Room is full or doesn't exist.");
        return;
      }

      this.props.setRoomCode(joinCode);
      this.props.setTeams(finalTeams);
      this.props.setMyTeamId(joinedTeamId);
      this.props.setIsHost(false);
      this.props.setView('rules');
    } catch (error) {
      console.error('Error joining room:', error);
      alert('Failed to join room. Check your connection.');
    }
  };

  render() {
    const { isCreating, maxTeams, hostTeamName, joinCode, joinTeamName } = this.state;
    const totalPermanentPlayers = deduplicatePlayers(playersData).length;

    return (
      <div className="container animate-fade-in">
        {!db && (
          <div className="alert-warning">
            <strong className="font-bold text-danger">CRITICAL:</strong>{' '}
            <span className="text-danger">Firebase is not configured. Real-time features will not work.</span>
          </div>
        )}
        <div className="glass p-10 max-w-lg mx-auto">
          <div className="flex gap-4 mb-8">
            <button
              className={`btn flex-1 ${isCreating ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => this.setState({ isCreating: true })}
            >
              Create Room
            </button>
            <button
              className={`btn flex-1 ${!isCreating ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => this.setState({ isCreating: false })}
            >
              Join Room
            </button>
          </div>

          {isCreating ? (
            <div className="create-section animate-fade-in">
              <h2 className="text-2xl mb-6 text-center font-bold">Host Selection</h2>
              <div className="mb-8 text-center">
                <button className="btn btn-outline py-3 px-6" onClick={this.generateRoomCode}>
                  {this.state.roomCode ? `CODE: ${this.state.roomCode}` : 'Generate Room Code'}
                </button>
              </div>

              <div className="mb-6">
                <label className="text-accent text-sm font-bold tracking-widest uppercase mb-2 block">
                  Your Team Name
                </label>
                <input
                  type="text"
                  placeholder="Enter your franchise name"
                  value={hostTeamName}
                  onChange={(e) => this.setState({ hostTeamName: e.target.value })}
                />
              </div>

              <div className="mb-6">
                <label className="text-accent text-sm font-bold tracking-widest uppercase mb-2 block">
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
                  {totalPermanentPlayers} Permanent Master Players · All Marquee · ₹25L Base Price
                </div>
              </div>

              <button className="btn btn-primary w-full mt-2 py-4 text-md" onClick={this.handleCreateRoom}>
                Create Game Room
              </button>
            </div>
          ) : (
            <div className="join-section text-center animate-fade-in">
              <h2 className="text-2xl mb-6 font-bold">Join Existing Room</h2>
              <div className="mb-6 text-left">
                <label className="text-accent text-sm font-bold tracking-widest uppercase block mb-2">
                  ENTER 6-DIGIT CODE
                </label>
                <input
                  type="text"
                  placeholder="e.g. A1B2C3"
                  value={joinCode}
                  onChange={(e) => this.setState({ joinCode: e.target.value.toUpperCase() })}
                  className="text-center text-3xl tracking-widest py-4 font-black mb-4"
                />
              </div>

              <div className="mb-8 text-left">
                <label className="text-accent text-sm font-bold tracking-widest uppercase block mb-2">
                  YOUR TEAM NAME
                </label>
                <input
                  type="text"
                  placeholder="Enter your franchise name"
                  value={joinTeamName}
                  onChange={(e) => this.setState({ joinTeamName: e.target.value })}
                  className="py-3"
                />
              </div>

              <button className="btn btn-primary w-full py-4 text-md" onClick={this.handleJoinRoom}>
                Join Room
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }
}

export default RoomPage;
