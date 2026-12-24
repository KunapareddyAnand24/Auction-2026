import React, { Component } from 'react';
import { ref, onValue, update } from 'firebase/database';
import { db, firestore, auth } from '../firebase';
import { collection, addDoc } from 'firebase/firestore';
import {
  STARTING_PURSE_CR,
  calculateTeamLeaderboard,
} from '../utils/fantasyScoring';
import { exportTeamExcel, exportAllTeamsExcel } from '../utils/excelExport';

class ResultsPage extends Component {
  state = {
    roomData: null,
    expandedTeams: {},
    historySaved: false,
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
        () => this.persistResultsIfNeeded(this.props.teams)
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
          this.persistResultsIfNeeded(data.teams || []);
        });
      }
    });
  };

  persistResultsIfNeeded = async (teams) => {
    if (this.state.historySaved || !teams || teams.length === 0) return;

    const leaderboard = calculateTeamLeaderboard(teams, STARTING_PURSE_CR);
    if (leaderboard.length === 0) return;

    this.setState({ historySaved: true });

    // Persist computed final leaderboard in Firebase RTDB (host only to prevent redundant writes)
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

    // Save personal match history in Firestore if signed in
    if (auth?.currentUser && firestore) {
      const myEntry = leaderboard.find((e) => String(e.teamId) === String(this.props.myTeamId));
      const opponentEntry = leaderboard.find((e) => String(e.teamId) !== String(this.props.myTeamId));
      if (!myEntry) return;

      // Guard against duplicate Firestore writes per room/session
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

  render() {
    const teams = this.state.roomData?.teams || this.props.teams || [];
    const leaderboard = calculateTeamLeaderboard(teams, STARTING_PURSE_CR);
    const { expandedTeams } = this.state;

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

    return (
      <div className="container animate-fade-in" style={{ maxWidth: '1240px', paddingBottom: '4rem' }}>
        {/* Header */}
        <div className="text-center mb-8">
          <div className="text-xs font-bold tracking-widest uppercase text-accent mb-2">
            FINAL RESULTS &amp; DETERMINISTIC FANTASY SCORING
          </div>
          <h1 className="gradient-text text-4xl md:text-5xl font-black tracking-tight mb-3">
            FANTASY LEADERBOARD
          </h1>
          <p className="text-secondary text-sm md:text-md">
            Scores calculated automatically from stored player statistics across both Main Auction (Sold) and Unsold Players Re-Auction (Re-Auctioned) purchases — no duplicates counted.
          </p>
        </div>

        {/* Download Actions Bar */}
        <div className="glass p-5 mb-8 flex flex-wrap justify-center items-center gap-4">
          {myEntry && (
            <button
              className="btn btn-primary px-6 py-3 text-xs font-black"
              onClick={() => exportTeamExcel(myEntry, null, { totalTeams: leaderboard.length, roomCode: this.props.roomCode })}
            >
              Download My Team Excel ({myEntry.teamName})
            </button>
          )}
          <button
            className="btn btn-outline px-6 py-3 text-xs font-black"
            onClick={() => exportAllTeamsExcel(teams, this.props.roomCode || 'SOLO', { startingPurse: STARTING_PURSE_CR })}
          >
            Download All Teams Excel Workbook
          </button>
        </div>

        {/* Champion & Auction Highlights */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">
          <div className="glass p-6 text-center" style={{ borderTop: '3px solid #d4af37' }}>
            <div className="text-xs font-bold uppercase tracking-widest text-accent mb-2">Champion (Rank #1)</div>
            <div className="text-2xl font-black text-white">{champion.teamName}</div>
            <div className="text-xs text-secondary mb-2">Owner: {champion.ownerName}</div>
            <div className="text-3xl font-black text-success">{champion.totalFantasyScore.toFixed(2)} <span className="text-xs text-secondary">PTS</span></div>
          </div>

          <div className="glass p-6 text-center" style={{ borderTop: '3px solid #00d084' }}>
            <div className="text-xs font-bold uppercase tracking-widest text-success mb-2">Top Fantasy Player</div>
            {topPlayer ? (
              <>
                <div className="text-2xl font-black text-white">{topPlayer.name}</div>
                <div className="text-xs text-secondary mb-2">{topPlayer.role} · {topPlayer.teamName}</div>
                <div className="text-3xl font-black text-success">{topPlayer.fantasyScore.toFixed(2)} <span className="text-xs text-secondary">PTS</span></div>
              </>
            ) : (
              <div className="text-secondary text-sm">No players sold</div>
            )}
          </div>

          <div className="glass p-6 text-center" style={{ borderTop: '3px solid #00529b' }}>
            <div className="text-xs font-bold uppercase tracking-widest text-secondary mb-2">Highest Paid Player</div>
            {highestPaid ? (
              <>
                <div className="text-2xl font-black text-white">{highestPaid.name}</div>
                <div className="text-xs text-secondary mb-2">{highestPaid.role} · {highestPaid.teamName}</div>
                <div className="text-3xl font-black text-accent">₹{Number(highestPaid.soldPrice || 0).toFixed(2)} <span className="text-xs text-secondary">Cr</span></div>
              </>
            ) : (
              <div className="text-secondary text-sm">No players sold</div>
            )}
          </div>
        </div>

        {/* Ranked Leaderboard Cards */}
        <div className="flex flex-col gap-6">
          {leaderboard.map((entry) => {
            const isMine = String(entry.teamId) === String(this.props.myTeamId);
            const isExpanded = expandedTeams[entry.teamId] !== undefined ? expandedTeams[entry.teamId] : isMine || entry.rank === 1;
            const rd = entry.roleDistribution;

            return (
              <div
                key={entry.teamId}
                className="glass p-6"
                style={{
                  borderLeft: `4px solid ${entry.rank === 1 ? '#d4af37' : entry.rank === 2 ? '#c0c0c0' : '#00529b'}`,
                  borderColor: isMine ? '#d4af37' : undefined,
                }}
              >
                {/* Team Summary Row */}
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                  <div className="flex items-center gap-4">
                    <div
                      className="flex items-center justify-center font-black text-2xl rounded-full"
                      style={{
                        width: '54px',
                        height: '54px',
                        flexShrink: 0,
                        background: entry.rank === 1 ? 'rgba(212,175,55,0.2)' : 'rgba(255,255,255,0.06)',
                        color: entry.rank === 1 ? '#d4af37' : '#ffffff',
                        border: `2px solid ${entry.rank === 1 ? '#d4af37' : 'rgba(255,255,255,0.15)'}`,
                      }}
                    >
                      #{entry.rank}
                    </div>
                    <div>
                      <h2 className="text-2xl font-black text-white flex items-center gap-2 flex-wrap">
                        {entry.teamName}
                        {isMine && (
                          <span className="text-xs px-2 py-0.5 rounded font-bold" style={{ background: '#d4af37', color: '#050508' }}>
                            YOUR TEAM
                          </span>
                        )}
                      </h2>
                      <div className="text-xs text-secondary mt-1">
                        Owner: <strong className="text-white">{entry.ownerName}</strong> · Squad: <strong className="text-white">{entry.totalPlayers}</strong> players ({entry.mainAuctionCount} Sold, {entry.reAuctionCount} Re-Auctioned)
                      </div>
                      <div className="flex flex-wrap gap-2 mt-2 text-xs text-secondary">
                        <span>BAT: <strong className="text-white">{rd.batsmen}</strong></span>
                        <span>WK: <strong className="text-white">{rd.wicketkeepers}</strong></span>
                        <span>AR: <strong className="text-white">{rd.allRounders}</strong></span>
                        <span>BOWL: <strong className="text-white">{rd.bowlers}</strong></span>
                        <span>·</span>
                        <span>IND: <strong className="text-white">{rd.indian}</strong></span>
                        <span>OS: <strong className="text-white">{rd.overseas}</strong></span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-6">
                    <div className="text-right">
                      <div className="text-xs text-secondary uppercase font-bold">Spent / Left</div>
                      <div className="text-sm font-bold text-white">
                        ₹{entry.amountSpent.toFixed(2)} Cr / <span className="text-accent">₹{entry.remainingPurse.toFixed(2)} Cr</span>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs text-secondary uppercase font-bold">Total Fantasy Score</div>
                      <div className="text-3xl font-black text-success">{entry.totalFantasyScore.toFixed(2)}</div>
                    </div>
                  </div>
                </div>

                {/* Action buttons row */}
                <div className="flex flex-wrap gap-3 mt-4 pt-4" style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                  <button
                    className="btn btn-outline text-xs py-2 px-4"
                    onClick={() => this.toggleExpand(entry.teamId)}
                  >
                    {isExpanded ? 'Hide Player Breakdown' : `Show Player Breakdown (${entry.totalPlayers})`}
                  </button>
                  <button
                    className="btn btn-primary text-xs py-2 px-4"
                    onClick={() => exportTeamExcel(entry, null, { totalTeams: leaderboard.length, roomCode: this.props.roomCode })}
                  >
                    Download Excel ({entry.teamName})
                  </button>
                </div>

                {/* Individual Player Fantasy Scores Table */}
                {isExpanded && (
                  <div className="mt-4" style={{ overflowX: 'auto' }}>
                    {entry.players.length === 0 ? (
                      <div className="text-secondary text-sm italic py-4 text-center">No players purchased by this team.</div>
                    ) : (
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid rgba(212,175,55,0.35)', textAlign: 'left', color: '#d4af37' }}>
                            <th style={{ padding: '10px 8px' }}>Player</th>
                            <th style={{ padding: '10px 8px' }}>Role</th>
                            <th style={{ padding: '10px 8px' }}>IPL Team / Country</th>
                            <th style={{ padding: '10px 8px', textAlign: 'right' }}>Base</th>
                            <th style={{ padding: '10px 8px', textAlign: 'right' }}>Paid</th>
                            <th style={{ padding: '10px 8px', textAlign: 'center' }}>Status</th>
                            <th style={{ padding: '10px 8px', textAlign: 'right' }}>Fantasy Pts</th>
                          </tr>
                        </thead>
                        <tbody>
                          {entry.players
                            .slice()
                            .sort((a, b) => b.fantasyScore - a.fantasyScore)
                            .map((p) => (
                              <tr key={p.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                                <td style={{ padding: '9px 8px', fontWeight: 700, color: '#fff' }}>{p.name}</td>
                                <td style={{ padding: '9px 8px', color: '#a0aaba' }}>{p.role}</td>
                                <td style={{ padding: '9px 8px', color: '#a0aaba' }}>
                                  {p.iplTeam || '-'} · {p.country || 'India'}
                                </td>
                                <td style={{ padding: '9px 8px', textAlign: 'right', color: '#a0aaba' }}>
                                  ₹{Number(p.basePrice || 0.25).toFixed(2)} Cr
                                </td>
                                <td style={{ padding: '9px 8px', textAlign: 'right', color: '#d4af37', fontWeight: 700 }}>
                                  ₹{Number(p.soldPrice || 0).toFixed(2)} Cr
                                </td>
                                <td style={{ padding: '9px 8px', textAlign: 'center' }}>
                                  <span
                                    style={{
                                      fontSize: '0.7rem',
                                      fontWeight: 700,
                                      padding: '3px 8px',
                                      borderRadius: '999px',
                                      background: p.auctionStatus === 'Re-Auctioned' ? 'rgba(0,82,155,0.35)' : 'rgba(0,208,132,0.18)',
                                      color: p.auctionStatus === 'Re-Auctioned' ? '#8cc6ff' : '#00d084',
                                    }}
                                  >
                                    {p.auctionStatus}
                                  </span>
                                </td>
                                <td style={{ padding: '9px 8px', textAlign: 'right', fontWeight: 900, color: p.fantasyScore > 0 ? '#00d084' : '#a0aaba' }}>
                                  {p.fantasyScore.toFixed(2)}
                                  {!p.fantasyBreakdown?.hasStats && (
                                    <span className="text-xs text-secondary font-medium ml-1" title="No stored match stats for this player">
                                      (no stats)
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Bottom CTA */}
        <div className="text-center mt-12">
          <button className="btn btn-outline px-10 py-4 text-md" onClick={() => this.props.setView('modeSelect')}>
            Start New Auction
          </button>
        </div>
      </div>
    );
  }
}

export default ResultsPage;
