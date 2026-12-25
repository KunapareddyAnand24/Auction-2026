import React, { useState } from 'react';
import {
  MAX_SQUAD_SIZE,
  STARTING_PURSE_CR,
  calculateRoleDistribution,
  deduplicatePlayers,
  round2,
} from '../utils/fantasyScoring';
import { formatINR, groupSquadByRole, toArray } from '../utils/auctionHelpers';
import { exportTeamExcel } from '../utils/excelExport';

const ROLE_SECTIONS = [
  { key: 'Batsman', label: 'Batsmen', short: 'BAT', color: '#d4af37', icon: '🏏' },
  { key: 'Bowler', label: 'Bowlers', short: 'BOWL', color: '#4fc3f7', icon: '🎯' },
  { key: 'All-rounder', label: 'All-rounders', short: 'AR', color: '#a855f7', icon: '⚡' },
  { key: 'Wicketkeeper', label: 'Wicketkeepers', short: 'WK', color: '#22c55e', icon: '🧤' },
];

export default function TeamOwnerDashboard({
  teams = [],
  myTeamId = null,
  roomCode = null,
  startingPurse = STARTING_PURSE_CR,
  onlinePresence = [],
  customStatsMap = null,
}) {
  const safeTeams = toArray(teams);
  const defaultSelected = myTeamId && safeTeams.some((t) => String(t.id) === String(myTeamId))
    ? myTeamId
    : safeTeams[0]?.id;

  const [selectedTeamId, setSelectedTeamId] = useState(defaultSelected);

  const activeTeam =
    safeTeams.find((t) => String(t.id) === String(selectedTeamId)) ||
    safeTeams.find((t) => String(t.id) === String(myTeamId)) ||
    safeTeams[0];

  if (!activeTeam) {
    return (
      <div className="glass p-8 text-center text-secondary">
        No teams have joined this auction room yet.
      </div>
    );
  }

  const squad = deduplicatePlayers(toArray(activeTeam.players));
  const amountSpent = round2(squad.reduce((sum, p) => sum + (Number(p.soldPrice) || 0), 0));
  const remainingPurse = round2(
    typeof activeTeam.purse === 'number' ? activeTeam.purse : startingPurse - amountSpent
  );
  const totalPurse = round2(startingPurse);
  const spendPct = totalPurse > 0 ? Math.min(100, round2((amountSpent / totalPurse) * 100)) : 0;
  const slotsLeft = Math.max(0, MAX_SQUAD_SIZE - squad.length);
  const roleDist = calculateRoleDistribution(squad);
  const grouped = groupSquadByRole(squad);

  const isTeamOnline = (team) => {
    return onlinePresence.some(
      (p) =>
        (p.teamId && String(p.teamId) === String(team.id)) ||
        (team.ownerUid && p.uid && String(p.uid) === String(team.ownerUid))
    );
  };

  return (
    <div className="owner-dashboard animate-fade-in">
      {/* Team Selector Strip */}
      <div className="owner-team-tabs">
        {safeTeams.map((team) => {
          const isSelected = String(team.id) === String(activeTeam.id);
          const isMine = String(team.id) === String(myTeamId);
          const online = isTeamOnline(team);
          return (
            <button
              key={team.id}
              type="button"
              className={`owner-team-tab ${isSelected ? 'active' : ''}`}
              onClick={() => setSelectedTeamId(team.id)}
            >
              <span className={`presence-dot ${online ? 'online' : ''}`} title={online ? 'Online' : 'Offline'} />
              <span className="font-bold">{team.name}</span>
              {isMine && <span className="mini-tag mini-tag--gold">YOU</span>}
              <span className="text-xs opacity-75">({toArray(team.players).length}/{MAX_SQUAD_SIZE})</span>
            </button>
          );
        })}
      </div>

      {/* Selected Team Summary Header */}
      <div className="glass p-5 mb-5 owner-summary-card">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-2xl font-black text-white">{activeTeam.name}</h3>
              {String(activeTeam.id) === String(myTeamId) && (
                <span className="mini-tag mini-tag--gold">YOUR TEAM</span>
              )}
              {isTeamOnline(activeTeam) && (
                <span className="mini-tag mini-tag--green">● ONLINE</span>
              )}
            </div>
            <div className="text-sm text-secondary mt-1">
              Owner: <strong className="text-white">{activeTeam.ownerName || activeTeam.name}</strong>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary text-xs py-2 px-4"
            onClick={() =>
              exportTeamExcel(safeTeams, activeTeam.id, {
                roomCode,
                startingPurse,
                customStatsMap,
              })
            }
          >
            Download Squad Excel (.xlsx)
          </button>
        </div>

        {/* KPI Cards */}
        <div className="owner-kpi-grid">
          <div className="owner-kpi-box">
            <div className="owner-kpi-label">Total Purse</div>
            <div className="owner-kpi-value text-white">₹{totalPurse.toFixed(2)} Cr</div>
          </div>
          <div className="owner-kpi-box">
            <div className="owner-kpi-label">Amount Spent</div>
            <div className="owner-kpi-value text-danger">₹{amountSpent.toFixed(2)} Cr</div>
          </div>
          <div className="owner-kpi-box owner-kpi-box--highlight">
            <div className="owner-kpi-label">Remaining Purse</div>
            <div className="owner-kpi-value text-accent">₹{remainingPurse.toFixed(2)} Cr</div>
          </div>
          <div className="owner-kpi-box">
            <div className="owner-kpi-label">Squad Size</div>
            <div className="owner-kpi-value text-white">
              {squad.length} <span className="text-xs text-secondary">/ {MAX_SQUAD_SIZE}</span>
            </div>
          </div>
          <div className="owner-kpi-box">
            <div className="owner-kpi-label">Available Slots</div>
            <div className="owner-kpi-value text-success">{slotsLeft}</div>
          </div>
          <div className="owner-kpi-box">
            <div className="owner-kpi-label">Indian / Overseas</div>
            <div className="owner-kpi-value text-white">
              {roleDist.indian} <span className="text-xs text-secondary">IND</span> · {roleDist.overseas} <span className="text-xs text-secondary">OS</span>
            </div>
          </div>
        </div>

        {/* Budget Progress Bar */}
        <div className="mt-4">
          <div className="flex justify-between text-xs text-secondary mb-1">
            <span>Budget Utilization</span>
            <span className="font-bold text-accent">{spendPct.toFixed(1)}% spent</span>
          </div>
          <div className="stat-bar-track">
            <div
              className="stat-bar-fill"
              style={{
                width: `${spendPct}%`,
                background: spendPct > 85 ? 'linear-gradient(90deg,#f97316,#ef4444)' : 'linear-gradient(90deg,#d4af37,#00d084)',
              }}
            />
          </div>
        </div>

        {/* Role Distribution Chips */}
        <div className="flex flex-wrap gap-2 mt-4">
          <span className="role-dist-chip" style={{ borderColor: '#d4af37', color: '#d4af37' }}>
            Batsmen: <strong>{roleDist.batsmen}</strong>
          </span>
          <span className="role-dist-chip" style={{ borderColor: '#4fc3f7', color: '#4fc3f7' }}>
            Bowlers: <strong>{roleDist.bowlers}</strong>
          </span>
          <span className="role-dist-chip" style={{ borderColor: '#a855f7', color: '#a855f7' }}>
            All-rounders: <strong>{roleDist.allRounders}</strong>
          </span>
          <span className="role-dist-chip" style={{ borderColor: '#22c55e', color: '#22c55e' }}>
            Wicketkeepers: <strong>{roleDist.wicketkeepers}</strong>
          </span>
          <span className="role-dist-chip" style={{ borderColor: 'rgba(255,255,255,0.2)', color: '#fff' }}>
            Indian: <strong>{roleDist.indian}</strong>
          </span>
          <span className="role-dist-chip" style={{ borderColor: '#38bdf8', color: '#38bdf8' }}>
            Overseas: <strong>{roleDist.overseas}</strong>
          </span>
        </div>
      </div>

      {/* 4 Separate Squad Visualization Sections */}
      <div className="squad-role-sections-grid">
        {ROLE_SECTIONS.map((sec) => {
          const rolePlayers = grouped[sec.key] || [];
          const roleSpend = round2(rolePlayers.reduce((s, p) => s + (Number(p.soldPrice) || 0), 0));
          return (
            <div
              key={sec.key}
              className="glass squad-role-card"
              style={{ borderTop: `3px solid ${sec.color}` }}
            >
              <div className="squad-role-header">
                <div className="flex items-center gap-2">
                  <span>{sec.icon}</span>
                  <span className="font-black uppercase tracking-wider text-sm" style={{ color: sec.color }}>
                    {sec.label}
                  </span>
                </div>
                <div className="text-xs text-secondary">
                  <strong className="text-white">{rolePlayers.length}</strong> ·{' '}
                  <strong style={{ color: sec.color }}>₹{roleSpend.toFixed(2)} Cr</strong>
                </div>
              </div>

              {rolePlayers.length === 0 ? (
                <div className="text-xs text-secondary italic py-5 text-center">
                  No {sec.label.toLowerCase()} purchased yet
                </div>
              ) : (
                <div className="squad-role-list">
                  {rolePlayers
                    .slice()
                    .sort((a, b) => (Number(b.soldPrice) || 0) - (Number(a.soldPrice) || 0))
                    .map((p) => {
                      const isOS = p.isOverseas || (p.country && p.country !== 'India');
                      return (
                        <div key={p.id || p.name} className="squad-player-item">
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-sm text-white truncate flex items-center gap-1.5">
                              <span>{p.name}</span>
                              {isOS && <span className="mini-tag mini-tag--blue">OS</span>}
                              {p.auctionStatus === 'Re-Auctioned' && (
                                <span className="mini-tag mini-tag--purple">RE</span>
                              )}
                            </div>
                            <div className="text-xs text-secondary truncate">
                              {p.iplTeam || 'IPL'} · {p.country || 'India'}
                            </div>
                          </div>
                          <div className="text-right flex-shrink-0">
                            <div className="font-black text-sm" style={{ color: sec.color }}>
                              {formatINR(p.soldPrice)}
                            </div>
                            <div className="text-[10px] text-secondary">
                              Base {formatINR(p.basePrice || 0.25)}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
