import React, { useState } from 'react';
import {
  MAX_SQUAD_SIZE,
  STARTING_PURSE_CR,
} from '../utils/fantasyScoring';
import {
  computeTeamAnalytics,
  MIN_COMPULSORY_SQUAD_SIZE,
  formatINR,
  getPlayerInitials,
  groupSquadByRole,
  isPlaceholderImage,
  toArray,
} from '../utils/auctionHelpers';
import { exportTeamExcel } from '../utils/excelExport';

const ROLE_GROUPS = [
  { key: 'Batsman', label: 'Batsmen', color: '#D4AF55' },
  { key: 'Bowler', label: 'Bowlers', color: '#5A9BD5' },
  { key: 'All-rounder', label: 'All-rounders', color: '#20B982' },
  { key: 'Wicketkeeper', label: 'Wicketkeepers', color: '#A3AAB8' },
];

export default function TeamOwnerDashboard({
  teams = [],
  myTeamId = null,
  roomCode = null,
  startingPurse = STARTING_PURSE_CR,
  maxSquadSize = MAX_SQUAD_SIZE,
  minSquadSize = MIN_COMPULSORY_SQUAD_SIZE,
  onlinePresence = [],
  customStatsMap = null,
}) {
  const safeTeams = toArray(teams);
  const defaultTeamId =
    myTeamId && safeTeams.some((t) => String(t.id) === String(myTeamId))
      ? myTeamId
      : safeTeams[0]?.id;

  const [selectedTeamId, setSelectedTeamId] = useState(defaultTeamId);
  const [subView, setSubView] = useState('team'); // 'team' | 'compare'

  const activeTeam =
    safeTeams.find((t) => String(t.id) === String(selectedTeamId)) ||
    safeTeams.find((t) => String(t.id) === String(myTeamId)) ||
    safeTeams[0];

  if (!activeTeam) {
    return (
      <div className="t-card p-10 text-center text-secondary">
        No franchises have joined this auction room yet.
      </div>
    );
  }

  const isTeamOnline = (team) =>
    onlinePresence.some(
      (p) =>
        (p.teamId && String(p.teamId) === String(team.id)) ||
        (team.ownerUid && p.uid && String(p.uid) === String(team.ownerUid))
    );

  const analyticsByTeam = safeTeams.map((team) => ({
    team,
    online: isTeamOnline(team),
    analytics: computeTeamAnalytics(team, startingPurse, maxSquadSize, minSquadSize),
  }));

  const selectedAnalytics = computeTeamAnalytics(activeTeam, startingPurse, maxSquadSize, minSquadSize);
  const grouped = groupSquadByRole(selectedAnalytics.squad);

  return (
    <div className="t-panel-enter">
      {/* Sub-view Toggle */}
      <div className="flex justify-between items-center flex-wrap gap-3 mb-4">
        <div className="t-sub-tabs" style={{ marginBottom: 0 }}>
          <button
            type="button"
            className={`t-sub-tab ${subView === 'team' ? 't-sub-tab--active' : ''}`}
            onClick={() => setSubView('team')}
          >
            Team Detail
          </button>
          <button
            type="button"
            className={`t-sub-tab ${subView === 'compare' ? 't-sub-tab--active' : ''}`}
            onClick={() => setSubView('compare')}
          >
            Team Comparison ({safeTeams.length})
          </button>
        </div>

        <button
          type="button"
          className="t-btn-sm t-btn-sm--gold"
          onClick={() =>
            exportTeamExcel(safeTeams, activeTeam.id, {
              roomCode,
              startingPurse,
              maxSquadSize,
              minSquadSize,
              customStatsMap,
            })
          }
        >
          Export {activeTeam.name} Excel
        </button>
      </div>

      {/* Team Overview Cards Grid */}
      <div className="t-team-overview-grid">
        {analyticsByTeam.map(({ team, online, analytics }) => {
          const isSelected = String(team.id) === String(activeTeam.id);
          const isMine = String(team.id) === String(myTeamId);
          return (
            <div
              key={team.id}
              role="button"
              tabIndex={0}
              className={`t-team-overview-card ${isSelected && subView === 'team' ? 't-team-overview-card--selected' : ''}`}
              onClick={() => {
                setSelectedTeamId(team.id);
                setSubView('team');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setSelectedTeamId(team.id);
                  setSubView('team');
                }
              }}
            >
              <div className="flex justify-between items-start gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-primary text-sm flex items-center gap-2">
                    <span className={`t-status-dot ${online ? 't-status-dot--live' : ''}`} />
                    <span className="truncate">{team.name}</span>
                  </div>
                  <div className="text-xs text-secondary truncate mt-0.5">
                    Owner: {team.ownerName || team.name}
                  </div>
                </div>
                {isMine && <span className="t-pill t-pill--gold">YOU</span>}
              </div>

              <div className="t-to-metrics">
                <div>
                  <div className="t-to-metric-label">Purse Left</div>
                  <div className="t-to-metric-val text-accent">{formatINR(analytics.purse.remaining)}</div>
                </div>
                <div>
                  <div className="t-to-metric-label">Spent</div>
                  <div className="t-to-metric-val">{formatINR(analytics.purse.spent)}</div>
                </div>
                <div>
                  <div className="t-to-metric-label">Squad</div>
                  <div className="t-to-metric-val">{analytics.counts.total}/{maxSquadSize}</div>
                </div>
                <div>
                  <div className="t-to-metric-label">Total Purse</div>
                  <div className="t-to-metric-val">{formatINR(analytics.purse.total)}</div>
                </div>
                <div>
                  <div className="t-to-metric-label">Slots Open</div>
                  <div className="t-to-metric-val text-success">{analytics.counts.slotsLeft}</div>
                </div>
                <div>
                  <div className="t-to-metric-label">Overseas</div>
                  <div className="t-to-metric-val">{analytics.counts.overseas}</div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* SUBVIEW 1: SELECTED TEAM DEDICATED DASHBOARD */}
      {subView === 'team' && (
        <div className="t-panel-enter">
          {/* Selected Team Header & Analytics */}
          <div className="t-card mb-5">
            <div className="t-card-header">
              <div>
                <div className="t-card-title">Franchise Analytics — {activeTeam.name}</div>
                <div className="text-xs text-secondary mt-0.5">
                  Owner: {activeTeam.ownerName || activeTeam.name} · Total Purse {formatINR(selectedAnalytics.purse.total)} · Spent {formatINR(selectedAnalytics.purse.spent)} · Remaining {formatINR(selectedAnalytics.purse.remaining)}
                </div>
              </div>
              <span className="t-pill t-pill--neutral">
                {selectedAnalytics.counts.indian} IND · {selectedAnalytics.counts.overseas} OS
              </span>
            </div>
            <div className="t-card-body">
              <div className="t-analytics-grid">
                {[
                  { label: 'Batting Strength', value: selectedAnalytics.metrics.battingStrength, note: `${selectedAnalytics.avgRunsPerMatch} combined runs/match`, color: '#D4AF55' },
                  { label: 'Bowling Strength', value: selectedAnalytics.metrics.bowlingStrength, note: `${selectedAnalytics.avgWicketsPerMatch} combined wkts/match`, color: '#20B982' },
                  { label: 'All-Rounder Strength', value: selectedAnalytics.metrics.allRounderStrength, note: `${selectedAnalytics.counts.allRounders} all-rounders`, color: '#5A9BD5' },
                  { label: 'Wicketkeeping Coverage', value: selectedAnalytics.metrics.wicketkeepingCoverage, note: `${selectedAnalytics.counts.wicketkeepers} wicketkeepers`, color: '#A3AAB8' },
                  { label: 'Overseas Distribution', value: Math.round(selectedAnalytics.metrics.overseasPercent), note: `${selectedAnalytics.counts.overseas} of ${selectedAnalytics.counts.total} players`, color: '#E05252' },
                  { label: 'Squad Composition', value: selectedAnalytics.metrics.squadCompletion, note: `${selectedAnalytics.counts.total}/${maxSquadSize} slots filled${selectedAnalytics.counts.minRequired > 0 ? ` · ${selectedAnalytics.counts.minRequired} needed for min ${minSquadSize}` : ` · min ${minSquadSize} met`}`, color: '#D4AF55' },
                ].map((item) => (
                  <div key={item.label} className="t-mini-stat" style={{ padding: '12px' }}>
                    <div className="flex justify-between items-baseline mb-2">
                      <span className="t-mini-stat-label">{item.label}</span>
                      <strong className="text-sm font-extrabold text-primary">{item.value}%</strong>
                    </div>
                    <div className="t-progress-track">
                      <div
                        className="t-progress-fill"
                        style={{ width: `${item.value}%`, background: item.color }}
                      />
                    </div>
                    <div className="text-[11px] text-secondary mt-1.5">{item.note}</div>
                  </div>
                ))}
              </div>

              {/* Budget Utilization Bar */}
              <div className="pt-3 border-t border-white/10">
                <div className="flex justify-between text-xs text-secondary mb-1.5">
                  <span>Budget Utilization</span>
                  <strong className="text-accent">{selectedAnalytics.purse.spendPercent.toFixed(1)}% spent ({formatINR(selectedAnalytics.purse.spent)} of {formatINR(selectedAnalytics.purse.total)})</strong>
                </div>
                <div className="t-progress-track" style={{ height: '8px' }}>
                  <div
                    className="t-progress-fill"
                    style={{
                      width: `${selectedAnalytics.purse.spendPercent}%`,
                      background: selectedAnalytics.purse.spendPercent > 85 ? '#E05252' : '#D4AF55',
                    }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 4 Separate Squad Sections */}
          <div className="t-squad-grid">
            {ROLE_GROUPS.map((group) => {
              const rolePlayers = grouped[group.key] || [];
              return (
                <div key={group.key} className="t-card" style={{ borderTop: `2px solid ${group.color}` }}>
                  <div className="t-card-header">
                    <span className="t-card-title" style={{ color: group.color }}>{group.label}</span>
                    <span className="text-xs text-secondary font-bold">{rolePlayers.length}</span>
                  </div>
                  <div className="t-card-body flex flex-col gap-2" style={{ maxHeight: '340px', overflowY: 'auto' }}>
                    {rolePlayers.length === 0 ? (
                      <div className="text-xs text-secondary py-6 text-center">
                        No {group.label.toLowerCase()} acquired yet.
                      </div>
                    ) : (
                      rolePlayers
                        .slice()
                        .sort((a, b) => (Number(b.soldPrice) || 0) - (Number(a.soldPrice) || 0))
                        .map((p) => {
                          const hasRealImg = !isPlaceholderImage(p.image);
                          const isOS = p.isOverseas || (p.country && p.country !== 'India');
                          return (
                            <div key={p.id || p.name} className="t-squad-player-card">
                              {hasRealImg ? (
                                <img src={p.image} alt={p.name} className="t-player-thumb" />
                              ) : (
                                <div className="t-player-thumb flex items-center justify-center text-xs font-extrabold text-secondary">
                                  {getPlayerInitials(p.name)}
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="font-bold text-sm text-primary truncate">{p.name}</div>
                                <div className="text-[11px] text-secondary truncate">
                                  {p.role} · {p.country || 'India'} {isOS ? '(OS)' : '(IND)'}
                                </div>
                              </div>
                              <div className="text-right flex-shrink-0">
                                <div className="font-extrabold text-sm text-accent">{formatINR(p.soldPrice)}</div>
                                <div className="text-[10px] text-secondary">
                                  {p.auctionStatus === 'Re-Auctioned' ? 'Re-Auction' : 'Sold'}
                                </div>
                              </div>
                            </div>
                          );
                        })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUBVIEW 2: TEAM COMPARISON TABLE */}
      {subView === 'compare' && (
        <div className="t-card t-panel-enter">
          <div className="t-card-header">
            <span className="t-card-title">Franchise Comparison Matrix</span>
            <span className="text-xs text-secondary">Live values from auction database</span>
          </div>
          <div className="t-table-wrap">
            <table className="t-table">
              <thead>
                <tr>
                  <th>Team</th>
                  <th>Owner</th>
                  <th className="text-center">Squad Size</th>
                  <th className="text-right">Total Spending</th>
                  <th className="text-right">Remaining Purse</th>
                  <th className="text-center">Batting Strength</th>
                  <th className="text-center">Bowling Strength</th>
                  <th className="text-center">Squad Balance</th>
                  <th className="text-center">IND / OS</th>
                </tr>
              </thead>
              <tbody>
                {analyticsByTeam
                  .slice()
                  .sort((a, b) => b.analytics.metrics.squadBalance - a.analytics.metrics.squadBalance)
                  .map(({ team, analytics }) => (
                    <tr key={team.id}>
                      <td className="font-bold">{team.name}</td>
                      <td className="text-secondary text-xs">{team.ownerName || team.name}</td>
                      <td className="text-center">{analytics.counts.total}/{maxSquadSize}</td>
                      <td className="text-right text-primary font-semibold">{formatINR(analytics.purse.spent)}</td>
                      <td className="text-right text-accent font-bold">{formatINR(analytics.purse.remaining)}</td>
                      <td className="text-center">
                        <div className="flex items-center justify-center gap-2">
                          <div className="t-progress-track" style={{ width: '64px' }}>
                            <div className="t-progress-fill" style={{ width: `${analytics.metrics.battingStrength}%`, background: '#D4AF55' }} />
                          </div>
                          <span className="text-xs">{analytics.metrics.battingStrength}%</span>
                        </div>
                      </td>
                      <td className="text-center">
                        <div className="flex items-center justify-center gap-2">
                          <div className="t-progress-track" style={{ width: '64px' }}>
                            <div className="t-progress-fill" style={{ width: `${analytics.metrics.bowlingStrength}%`, background: '#20B982' }} />
                          </div>
                          <span className="text-xs">{analytics.metrics.bowlingStrength}%</span>
                        </div>
                      </td>
                      <td className="text-center">
                        <span className="t-pill t-pill--gold">{analytics.metrics.squadBalance}%</span>
                      </td>
                      <td className="text-center text-xs text-secondary">
                        {analytics.counts.indian} / {analytics.counts.overseas}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
