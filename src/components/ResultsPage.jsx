import React, { Component } from 'react';
import { ref, onValue, update } from 'firebase/database';
import { db, firestore, auth } from '../firebase';
import { collection, addDoc } from 'firebase/firestore';
import { calculateTeamLeaderboard } from '../utils/fantasyScoring';
import { formatINR, getRoomConfig, toArray } from '../utils/auctionHelpers';
import { exportTeamExcel, exportAllTeamsExcel } from '../utils/excelExport';
import TeamOwnerDashboard from './TeamOwnerDashboard';
import AuctionStatsPanel from './AuctionStatsPanel';
import PlayerExplorer from './PlayerExplorer';

class ResultsPage extends Component {
  state = {
    roomData: null,
    activeTab: 'leaderboard', // 'leaderboard' | 'squads' | 'stats' | 'players' | 'sync'
    expandedTeams: {},
    historySaved: false,
    syncMessage: '',
    editingPlayerId: null,
    statForm: {
      matches: 0,
      runs: 0,
      wickets: 0,
      strikeRate: 0,
      economy: 0,
    },
  };

  roomListener = null;

  componentDidMount() {
    if (db && this.props.roomCode) {
      this.listenToRoom();
    } else if (this.props.teams && this.props.teams.length > 0) {
      this.setState(
        {
          roomData: {
            teams: this.props.teams,
            status: 'finished',
          },
        },
        () => this.persistResultsIfNeeded(this.props.teams, null)
      );
    }
  }

  componentWillUnmount() {
    if (this.roomListener) this.roomListener();
  }

  listenToRoom = () => {
    const roomRef = ref(db, `rooms/${this.props.roomCode}`);
    this.roomListener = onValue(roomRef, (snapshot) => {
      const data = snapshot.val();
      if (data) {
        this.setState({ roomData: data }, () => {
          this.persistResultsIfNeeded(data.teams || [], data.customPlayerStats || null);
        });
      }
    });
  };

  persistResultsIfNeeded = async (teams, customStatsMap) => {
    if (this.state.historySaved || !teams || teams.length === 0) return;

    const cfg = getRoomConfig(this.state.roomData);
    const leaderboard = calculateTeamLeaderboard(teams, cfg.initialPurse, customStatsMap, cfg.maxSquadSize, cfg.minSquadSize);
    if (leaderboard.length === 0) return;

    this.setState({ historySaved: true });

    if (db && this.props.roomCode && this.props.isHost) {
      try {
        const roomRef = ref(db, `rooms/${this.props.roomCode}`);
        await update(roomRef, {
          finalLeaderboard: leaderboard.map((entry) => ({
            rank: entry.rank,
            teamId: entry.teamId,
            teamName: entry.teamName,
            ownerName: entry.ownerName,
            totalPlayers: entry.totalPlayers,
            totalPurse: entry.totalPurse,
            amountSpent: entry.amountSpent,
            remainingPurse: entry.remainingPurse,
            totalFantasyScore: entry.totalFantasyScore,
            roleDistribution: entry.roleDistribution,
          })),
          fantasyCalculatedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.error('Failed to persist leaderboard to RTDB:', err);
      }
    }

    if (auth?.currentUser && firestore) {
      const myEntry = leaderboard.find((e) => String(e.teamId) === String(this.props.myTeamId));
      const opponentEntry = leaderboard.find((e) => String(e.teamId) !== String(this.props.myTeamId));
      if (!myEntry) return;

      const guardKey = `apl_history_saved_${this.props.roomCode || 'solo'}_${myEntry.teamId}`;
      try {
        if (this.props.roomCode && localStorage.getItem(guardKey)) return;
        await addDoc(collection(firestore, 'matchHistory'), {
          userId: auth.currentUser.uid,
          roomCode: this.props.roomCode || 'SOLO',
          timestamp: Date.now(),
          teamId: myEntry.teamId,
          teamName: myEntry.teamName,
          ownerName: myEntry.ownerName,
          opponentName: opponentEntry ? opponentEntry.teamName : 'None',
          isWinner: myEntry.rank === 1,
          rank: myEntry.rank,
          totalFantasyScore: myEntry.totalFantasyScore,
          totalPlayers: myEntry.totalPlayers,
          xi: myEntry.players.map((p) => p.name),
          verdict:
            myEntry.rank === 1
              ? `Ranked #1 with ${myEntry.totalFantasyScore} fantasy points.`
              : `Finished #${myEntry.rank} with ${myEntry.totalFantasyScore} fantasy points.`,
        });
        if (this.props.roomCode) localStorage.setItem(guardKey, '1');
      } catch (error) {
        console.error('Error saving match history:', error);
      }
    }
  };

  toggleExpand = (teamId) => {
    this.setState((prev) => ({
      expandedTeams: {
        ...prev.expandedTeams,
        [teamId]: !prev.expandedTeams[teamId],
      },
    }));
  };

  handleOpenStatEditor = (player) => {
    const stats = player.stats || {};
    this.setState({
      editingPlayerId: player.id,
      statForm: {
        matches: Number(stats.matches) || 0,
        runs: Number(stats.runs) || 0,
        wickets: Number(stats.wickets) || 0,
        strikeRate: Number(stats.strikeRate) || 0,
        economy: Number(stats.economy) || 0,
      },
    });
  };

  handleSavePlayerStats = async (player) => {
    const { statForm } = this.state;
    const cleanStats = {
      matches: Math.max(0, Number(statForm.matches) || 0),
      runs: Math.max(0, Number(statForm.runs) || 0),
      wickets: Math.max(0, Number(statForm.wickets) || 0),
      strikeRate: Math.max(0, Number(statForm.strikeRate) || 0),
      economy: Math.max(0, Number(statForm.economy) || 0),
      updatedAt: new Date().toISOString(),
    };

    if (db && this.props.roomCode) {
      try {
        await update(ref(db, `rooms/${this.props.roomCode}/customPlayerStats`), {
          [String(player.id)]: cleanStats,
        });
        this.setState({
          editingPlayerId: null,
          syncMessage: `Updated real stats for ${player.name}. Click "Recalculate & Sync Leaderboard" to publish.`,
        });
      } catch (err) {
        this.setState({ syncMessage: `Failed to save stats: ${err.message}` });
      }
    } else {
      this.setState((prev) => ({
        editingPlayerId: null,
        roomData: {
          ...(prev.roomData || {}),
          customPlayerStats: {
            ...(prev.roomData?.customPlayerStats || {}),
            [String(player.id)]: cleanStats,
          },
        },
        syncMessage: `Updated stats for ${player.name}.`,
      }));
    }
  };

  handleSyncLeaderboard = async () => {
    const cfg = getRoomConfig(this.state.roomData);
    const teams = this.state.roomData?.teams || this.props.teams || [];
    const customStatsMap = this.state.roomData?.customPlayerStats || null;
    const leaderboard = calculateTeamLeaderboard(teams, cfg.initialPurse, customStatsMap, cfg.maxSquadSize, cfg.minSquadSize);

    if (db && this.props.roomCode) {
      try {
        await update(ref(db, `rooms/${this.props.roomCode}`), {
          finalLeaderboard: leaderboard.map((entry) => ({
            rank: entry.rank,
            teamId: entry.teamId,
            teamName: entry.teamName,
            ownerName: entry.ownerName,
            totalPlayers: entry.totalPlayers,
            totalPurse: entry.totalPurse,
            amountSpent: entry.amountSpent,
            remainingPurse: entry.remainingPurse,
            totalFantasyScore: entry.totalFantasyScore,
            roleDistribution: entry.roleDistribution,
          })),
          fantasyCalculatedAt: new Date().toISOString(),
        });
        this.setState({ syncMessage: 'Fantasy Leaderboard recalculated and synchronized to all participants.' });
      } catch (err) {
        this.setState({ syncMessage: `Sync failed: ${err.message}` });
      }
    } else {
      this.setState({ syncMessage: 'Local Fantasy Leaderboard recalculated.' });
    }
  };

  render() {
    const cfg = getRoomConfig(this.state.roomData);
    const teams = toArray(this.state.roomData?.teams || this.props.teams);
    const customStatsMap = this.state.roomData?.customPlayerStats || null;
    const pool = toArray(this.state.roomData?.playersPool);
    const unsoldPlayers = toArray(this.state.roomData?.unsoldPlayers);
    const leaderboard = calculateTeamLeaderboard(teams, cfg.initialPurse, customStatsMap, cfg.maxSquadSize, cfg.minSquadSize);
    const { expandedTeams, activeTab, syncMessage, editingPlayerId, statForm } = this.state;

    if (leaderboard.length === 0) {
      return (
        <div className="container text-center py-20 animate-fade-in">
          <h2 className="gradient-text text-3xl font-black mb-4">No Auction Data Found</h2>
          <p className="text-secondary mb-8">Start an auction to see the final fantasy leaderboard.</p>
          <button className="btn btn-primary px-8 py-3" onClick={() => this.props.setView('modeSelect')}>
            Back to Menu
          </button>
        </div>
      );
    }

    const champion = leaderboard[0];
    const allPlayers = leaderboard.flatMap((entry) =>
      entry.players.map((p) => ({ ...p, teamName: entry.teamName }))
    );
    const topPlayer = allPlayers.length > 0
      ? allPlayers.reduce((best, p) => (p.fantasyScore > best.fantasyScore ? p : best), allPlayers[0])
      : null;
    const highestPaid = allPlayers.length > 0
      ? allPlayers.reduce((best, p) => ((Number(p.soldPrice) || 0) > (Number(best.soldPrice) || 0) ? p : best), allPlayers[0])
      : null;

    const myEntry = leaderboard.find((e) => String(e.teamId) === String(this.props.myTeamId));
    const canSync = this.props.isHost || !this.props.roomCode || this.props.userEmail === 'admin@aplauction.com';

    return (
      <div className="container animate-fade-in" style={{ maxWidth: '1280px', paddingBottom: '4rem' }}>
        {/* Header */}
        <div className="text-center mb-6">
          <div className="text-xs font-bold tracking-widest uppercase text-accent mb-2">
            FINAL RESULTS &amp; FANTASY LEADERBOARD
          </div>
          <h1 className="gradient-text text-4xl md:text-5xl font-black tracking-tight mb-2">
            AUCTION COMPLETE
          </h1>
          <p className="text-secondary text-xs md:text-sm max-w-2xl mx-auto">
            Deterministic fantasy points calculated strictly from available real player statistics across Main Auction and Unsold Re-Auction purchases.
            {this.state.roomData?.fantasyCalculatedAt && (
              <span className="block text-accent mt-1">
                Last synced: {new Date(this.state.roomData.fantasyCalculatedAt).toLocaleString()}
              </span>
            )}
          </p>
        </div>

        {/* Excel Download Bar */}
        <div className="glass p-4 mb-6 flex flex-wrap justify-center items-center gap-3">
          {myEntry && (
            <button
              className="btn btn-primary px-5 py-2.5 text-xs font-black"
              onClick={() =>
                exportTeamExcel(myEntry, null, {
                  totalTeams: leaderboard.length,
                  roomCode: this.props.roomCode,
                  startingPurse: cfg.initialPurse,
                  maxSquadSize: cfg.maxSquadSize,
                  minSquadSize: cfg.minSquadSize,
                  customStatsMap,
                })
              }
            >
              Download My Team Excel ({myEntry.teamName})
            </button>
          )}
          <button
            className="btn btn-outline px-5 py-2.5 text-xs font-black"
            onClick={() =>
              exportAllTeamsExcel(teams, this.props.roomCode || 'SOLO', {
                startingPurse: cfg.initialPurse,
                maxSquadSize: cfg.maxSquadSize,
                minSquadSize: cfg.minSquadSize,
                customStatsMap,
                playersPool: pool,
                unsoldPlayers,
              })
            }
          >
            Download Complete Admin Workbook (.xlsx)
          </button>
        </div>

        {/* Tabs */}
        <div className="t-tabs mb-6">
          <button
            type="button"
            className={`t-tab ${activeTab === 'leaderboard' ? 't-tab--active' : ''}`}
            onClick={() => this.setState({ activeTab: 'leaderboard' })}
          >
            Fantasy Leaderboard
          </button>
          <button
            type="button"
            className={`t-tab ${activeTab === 'squads' ? 't-tab--active' : ''}`}
            onClick={() => this.setState({ activeTab: 'squads' })}
          >
            Final Squads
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
          {canSync && (
            <button
              type="button"
              className={`t-tab ${activeTab === 'sync' ? 't-tab--active' : ''}`}
              onClick={() => this.setState({ activeTab: 'sync' })}
            >
              Admin Score Sync
            </button>
          )}
        </div>

        {syncMessage && (
          <div className="glass p-3 mb-5 text-center text-xs font-bold text-success border-success">
            {syncMessage}
          </div>
        )}

        {/* TAB: SQUADS */}
        {activeTab === 'squads' && (
          <TeamOwnerDashboard
            teams={teams}
            myTeamId={this.props.myTeamId}
            roomCode={this.props.roomCode}
            startingPurse={cfg.initialPurse}
            maxSquadSize={cfg.maxSquadSize}
            minSquadSize={cfg.minSquadSize}
            customStatsMap={customStatsMap}
          />
        )}

        {/* TAB: STATS */}
        {activeTab === 'stats' && (
          <AuctionStatsPanel
            teams={teams}
            playersPool={pool}
            unsoldPlayers={unsoldPlayers}
            startingPurse={cfg.initialPurse}
            maxSquadSize={cfg.maxSquadSize}
            minSquadSize={cfg.minSquadSize}
          />
        )}

        {/* TAB: SEARCH PLAYERS */}
        {activeTab === 'players' && (
          <PlayerExplorer
            playersPool={pool.length > 0 ? pool : allPlayers}
            teams={teams}
            unsoldPlayers={unsoldPlayers}
            playerBidHistory={this.state.roomData?.playerBidHistory || {}}
          />
        )}

        {/* TAB: ADMIN SCORE SYNC */}
        {activeTab === 'sync' && canSync && (
          <div className="glass p-6 animate-fade-in">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-5">
              <div>
                <h2 className="text-xl font-black text-accent uppercase tracking-widest">
                  Admin Fantasy Scoring Sync
                </h2>
                <p className="text-xs text-secondary mt-1">
                  Enter verified actual match statistics for purchased players (no invented data). Save edits and click sync to update all team owners.
                </p>
              </div>
              <button
                type="button"
                className="t-btn-sm t-btn-sm--gold"
                onClick={this.handleSyncLeaderboard}
              >
                Recalculate &amp; Sync Leaderboard
              </button>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="explorer-table">
                <thead>
                  <tr>
                    <th>Player</th>
                    <th>Team</th>
                    <th className="text-center">Matches</th>
                    <th className="text-center">Runs</th>
                    <th className="text-center">SR</th>
                    <th className="text-center">Wkts</th>
                    <th className="text-center">Eco</th>
                    <th className="text-right">Pts</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {allPlayers
                    .slice()
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((p) => {
                      const isEditing = editingPlayerId === p.id;
                      const b = p.fantasyBreakdown || {};
                      return (
                        <tr key={`${p.teamName}_${p.id}`}>
                          <td className="font-bold text-white text-xs">{p.name}</td>
                          <td className="text-xs text-secondary">{p.teamName}</td>
                          <td className="text-center text-xs">
                            {isEditing ? (
                              <input type="number" min="0" className="stat-mini-input" value={statForm.matches} onChange={(e) => this.setState({ statForm: { ...statForm, matches: e.target.value } })} />
                            ) : (b.matches || 0)}
                          </td>
                          <td className="text-center text-xs">
                            {isEditing ? (
                              <input type="number" min="0" className="stat-mini-input" value={statForm.runs} onChange={(e) => this.setState({ statForm: { ...statForm, runs: e.target.value } })} />
                            ) : (p.stats?.runs || 0)}
                          </td>
                          <td className="text-center text-xs">
                            {isEditing ? (
                              <input type="number" min="0" step="0.1" className="stat-mini-input" value={statForm.strikeRate} onChange={(e) => this.setState({ statForm: { ...statForm, strikeRate: e.target.value } })} />
                            ) : (p.stats?.strikeRate || 0)}
                          </td>
                          <td className="text-center text-xs">
                            {isEditing ? (
                              <input type="number" min="0" className="stat-mini-input" value={statForm.wickets} onChange={(e) => this.setState({ statForm: { ...statForm, wickets: e.target.value } })} />
                            ) : (p.stats?.wickets || 0)}
                          </td>
                          <td className="text-center text-xs">
                            {isEditing ? (
                              <input type="number" min="0" step="0.1" className="stat-mini-input" value={statForm.economy} onChange={(e) => this.setState({ statForm: { ...statForm, economy: e.target.value } })} />
                            ) : (p.stats?.economy || 0)}
                          </td>
                          <td className="text-right font-black text-success text-xs">{p.fantasyScore.toFixed(2)}</td>
                          <td className="text-right">
                            {isEditing ? (
                              <div className="flex gap-1 justify-end">
                                <button type="button" className="btn-xs-primary" onClick={() => this.handleSavePlayerStats(p)}>Save</button>
                                <button type="button" className="btn-xs-outline" onClick={() => this.setState({ editingPlayerId: null })}>Cancel</button>
                              </div>
                            ) : (
                              <button type="button" className="btn-xs-outline" onClick={() => this.handleOpenStatEditor(p)}>Edit Stats</button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB: LEADERBOARD */}
        {activeTab === 'leaderboard' && (
          <>
            {/* Highlights */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mb-8">
              <div className="glass p-5 text-center" style={{ borderTop: '3px solid #d4af37' }}>
                <div className="text-[10px] font-bold uppercase tracking-widest text-accent mb-1">Champion (Rank #1)</div>
                <div className="text-2xl font-black text-white">{champion.teamName}</div>
                <div className="text-xs text-secondary mb-2">Owner: {champion.ownerName}</div>
                <div className="text-3xl font-black text-success">
                  {champion.totalFantasyScore.toFixed(2)} <span className="text-xs text-secondary">PTS</span>
                </div>
              </div>

              <div className="glass p-5 text-center" style={{ borderTop: '3px solid #00d084' }}>
                <div className="text-[10px] font-bold uppercase tracking-widest text-success mb-1">Top Fantasy Player</div>
                {topPlayer ? (
                  <>
                    <div className="text-2xl font-black text-white">{topPlayer.name}</div>
                    <div className="text-xs text-secondary mb-2">{topPlayer.role} · {topPlayer.teamName}</div>
                    <div className="text-3xl font-black text-success">
                      {topPlayer.fantasyScore.toFixed(2)} <span className="text-xs text-secondary">PTS</span>
                    </div>
                  </>
                ) : (
                  <div className="text-secondary text-sm">No players sold</div>
                )}
              </div>

              <div className="glass p-5 text-center" style={{ borderTop: '3px solid #00529b' }}>
                <div className="text-[10px] font-bold uppercase tracking-widest text-secondary mb-1">Most Expensive Player</div>
                {highestPaid ? (
                  <>
                    <div className="text-2xl font-black text-white">{highestPaid.name}</div>
                    <div className="text-xs text-secondary mb-2">{highestPaid.role} · {highestPaid.teamName}</div>
                    <div className="text-3xl font-black text-accent">{formatINR(highestPaid.soldPrice)}</div>
                  </>
                ) : (
                  <div className="text-secondary text-sm">No players sold</div>
                )}
              </div>
            </div>

            {/* Compact Leaderboard Standings Table */}
            <div className="glass p-5 mb-6" style={{ overflowX: 'auto' }}>
              <h2 className="text-sm font-black text-accent uppercase tracking-widest mb-3">
                Team Standings (Highest to Lowest)
              </h2>
              <table className="explorer-table">
                <thead>
                  <tr>
                    <th className="text-center">Rank</th>
                    <th>Team</th>
                    <th>Owner</th>
                    <th className="text-center">Squad</th>
                    <th className="text-right">Spent</th>
                    <th className="text-right">Remaining</th>
                    <th className="text-right">Total Points</th>
                  </tr>
                </thead>
                <tbody>
                  {leaderboard.map((entry) => (
                    <tr key={entry.teamId}>
                      <td className="text-center font-black text-accent">#{entry.rank}</td>
                      <td className="font-bold text-white">
                        {entry.teamName}{' '}
                        {String(entry.teamId) === String(this.props.myTeamId) && (
                          <span className="mini-tag mini-tag--gold">YOU</span>
                        )}
                      </td>
                      <td className="text-secondary text-xs">{entry.ownerName}</td>
                      <td className="text-center text-xs">{entry.totalPlayers}</td>
                      <td className="text-right text-xs text-danger">{formatINR(entry.amountSpent)}</td>
                      <td className="text-right text-xs text-accent">{formatINR(entry.remainingPurse)}</td>
                      <td className="text-right font-black text-success text-base">{entry.totalFantasyScore.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Detailed Team Cards */}
            <div className="flex flex-col gap-5">
              {leaderboard.map((entry) => {
                const isMine = String(entry.teamId) === String(this.props.myTeamId);
                const isExpanded = expandedTeams[entry.teamId] !== undefined ? expandedTeams[entry.teamId] : isMine || entry.rank === 1;
                const rd = entry.roleDistribution;

                return (
                  <div
                    key={entry.teamId}
                    className="glass p-5"
                    style={{
                      borderLeft: `4px solid ${entry.rank === 1 ? '#d4af37' : entry.rank === 2 ? '#c0c0c0' : '#00529b'}`,
                    }}
                  >
                    <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                      <div>
                        <h3 className="text-2xl font-black text-white flex items-center gap-2 flex-wrap">
                          <span className="text-accent">#{entry.rank}</span> {entry.teamName}
                          {isMine && <span className="mini-tag mini-tag--gold">YOUR TEAM</span>}
                        </h3>
                        <div className="text-xs text-secondary mt-1">
                          Owner: <strong className="text-white">{entry.ownerName}</strong> · {entry.totalPlayers} players ({entry.mainAuctionCount} Sold, {entry.reAuctionCount} Re-Auctioned) · BAT {rd.batsmen} / WK {rd.wicketkeepers} / AR {rd.allRounders} / BOWL {rd.bowlers} · IND {rd.indian} / OS {rd.overseas}
                        </div>
                      </div>
                      <div className="flex items-center gap-5">
                        <div className="text-right">
                          <div className="text-[10px] text-secondary uppercase font-bold">Spent / Left</div>
                          <div className="text-xs font-bold text-white">
                            {formatINR(entry.amountSpent)} / <span className="text-accent">{formatINR(entry.remainingPurse)}</span>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-secondary uppercase font-bold">Total Points</div>
                          <div className="text-3xl font-black text-success">{entry.totalFantasyScore.toFixed(2)}</div>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 mt-4 pt-3 border-t border-white/10">
                      <button type="button" className="btn-xs-outline" onClick={() => this.toggleExpand(entry.teamId)}>
                        {isExpanded ? 'Hide Player Breakdown' : `Show Player Breakdown (${entry.totalPlayers})`}
                      </button>
                      <button
                        type="button"
                        className="btn-xs-primary"
                        onClick={() =>
                          exportTeamExcel(entry, null, {
                            totalTeams: leaderboard.length,
                            roomCode: this.props.roomCode,
                            startingPurse: cfg.initialPurse,
                            maxSquadSize: cfg.maxSquadSize,
                            minSquadSize: cfg.minSquadSize,
                            customStatsMap,
                          })
                        }
                      >
                        Download {entry.teamName} Excel
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="mt-4" style={{ overflowX: 'auto' }}>
                        <table className="explorer-table">
                          <thead>
                            <tr>
                              <th>Player</th>
                              <th>Role</th>
                              <th>Franchise / Country</th>
                              <th className="text-right">Paid</th>
                              <th className="text-center">Status</th>
                              <th className="text-right">Bat Pts</th>
                              <th className="text-right">Bowl Pts</th>
                              <th className="text-right">Total Pts</th>
                            </tr>
                          </thead>
                          <tbody>
                            {entry.players
                              .slice()
                              .sort((a, b) => b.fantasyScore - a.fantasyScore)
                              .map((p) => {
                                const b = p.fantasyBreakdown || {};
                                return (
                                  <tr key={p.id}>
                                    <td className="font-bold text-white text-xs">{p.name}</td>
                                    <td className="text-xs text-secondary">{p.role}</td>
                                    <td className="text-xs text-secondary">{p.iplTeam || '-'} · {p.country || 'India'}</td>
                                    <td className="text-right text-xs text-accent font-bold">{formatINR(p.soldPrice)}</td>
                                    <td className="text-center">
                                      <span className={`mini-tag ${p.auctionStatus === 'Re-Auctioned' ? 'mini-tag--purple' : 'mini-tag--green'}`}>
                                        {p.auctionStatus}
                                      </span>
                                    </td>
                                    <td className="text-right text-xs text-secondary">{(b.battingPoints || 0).toFixed(2)}</td>
                                    <td className="text-right text-xs text-secondary">{(b.bowlingPoints || 0).toFixed(2)}</td>
                                    <td className="text-right font-black text-success text-xs">
                                      {p.fantasyScore.toFixed(2)}
                                      {!b.hasStats && <span className="text-[10px] text-secondary ml-1">(no stats)</span>}
                                      {p.hasCustomStats && <span className="text-[10px] text-accent ml-1">SYNC</span>}
                                    </td>
                                  </tr>
                                );
                              })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        <div className="text-center mt-10">
          <button className="btn btn-outline px-10 py-3 text-sm" onClick={() => this.props.setView('modeSelect')}>
            Start New Auction
          </button>
        </div>
      </div>
    );
  }
}

export default ResultsPage;
