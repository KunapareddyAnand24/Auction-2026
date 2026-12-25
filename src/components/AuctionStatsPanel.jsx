import React from 'react';
import { MAX_SQUAD_SIZE, STARTING_PURSE_CR } from '../utils/fantasyScoring';
import { computeAuctionStatistics, MIN_COMPULSORY_SQUAD_SIZE, formatINR, toArray } from '../utils/auctionHelpers';

const ROLE_COLORS = {
  Batsman: '#D4AF55',
  Bowler: '#5A9BD5',
  'All-rounder': '#20B982',
  Wicketkeeper: '#A3AAB8',
};

function DonutChart({ segments, centerValue, centerLabel, size = 148, stroke = 20 }) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  let offset = 0;

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ flexShrink: 0 }}>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="#1B2230"
        strokeWidth={stroke}
      />
      {total > 0 &&
        segments.map((seg, i) => {
          const frac = seg.value / total;
          const dash = frac * circumference;
          const curOffset = offset;
          offset += dash;
          return (
            <circle
              key={i}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={seg.color}
              strokeWidth={stroke}
              strokeDasharray={`${dash} ${circumference - dash}`}
              strokeDashoffset={-curOffset}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            />
          );
        })}
      <text
        x="50%"
        y="48%"
        textAnchor="middle"
        fill="#F5F5F5"
        fontSize="22"
        fontWeight="800"
        fontFamily="Manrope, Inter, sans-serif"
      >
        {centerValue}
      </text>
      <text
        x="50%"
        y="63%"
        textAnchor="middle"
        fill="#A3AAB8"
        fontSize="9"
        fontWeight="700"
        letterSpacing="1.2"
        fontFamily="Inter, sans-serif"
      >
        {centerLabel}
      </text>
    </svg>
  );
}

export default function AuctionStatsPanel({
  teams = [],
  playersPool = [],
  unsoldPlayers = [],
  startingPurse = STARTING_PURSE_CR,
  maxSquadSize = MAX_SQUAD_SIZE,
  minSquadSize = MIN_COMPULSORY_SQUAD_SIZE,
}) {
  const safeTeams = toArray(teams);
  const stats = computeAuctionStatistics(safeTeams, playersPool, unsoldPlayers, startingPurse, maxSquadSize, minSquadSize);
  const maxTeamSpend = Math.max(1, ...stats.teamSpending.map((t) => t.amountSpent));
  const maxRoleCount = Math.max(1, ...stats.categorySpending.map((c) => c.count));

  // Chart E: Player Price Distribution buckets (real sold prices only)
  const priceBuckets = [
    { label: '₹25L - ₹1Cr', min: 0, max: 1, count: 0 },
    { label: '₹1Cr - ₹3Cr', min: 1, max: 3, count: 0 },
    { label: '₹3Cr - ₹6Cr', min: 3, max: 6, count: 0 },
    { label: '₹6Cr - ₹10Cr', min: 6, max: 10, count: 0 },
    { label: 'Over ₹10Cr', min: 10, max: Infinity, count: 0 },
  ];
  stats.allSoldPlayers.forEach((p) => {
    const price = Number(p.soldPrice) || 0;
    const bucket = priceBuckets.find((b) =>
      b.max === Infinity ? price > b.min : (b.min === 0 ? price >= 0 && price <= b.max : price > b.min && price <= b.max)
    );
    if (bucket) bucket.count++;
  });
  const maxBucketCount = Math.max(1, ...priceBuckets.map((b) => b.count));

  // Chart D: Team Squad Composition
  const teamCompositions = safeTeams.map((team) => {
    const sq = toArray(team.players);
    return {
      id: team.id,
      name: team.name,
      total: sq.length,
      bat: sq.filter((p) => p.role === 'Batsman').length,
      bowl: sq.filter((p) => p.role === 'Bowler').length,
      ar: sq.filter((p) => p.role === 'All-rounder').length,
      wk: sq.filter((p) => p.role === 'Wicketkeeper').length,
    };
  });

  // Top-selling players table with Price Increase %
  const topSellers = stats.allSoldPlayers
    .slice()
    .sort((a, b) => (Number(b.soldPrice) || 0) - (Number(a.soldPrice) || 0))
    .slice(0, 15);

  const progressPct =
    stats.totalPoolPlayers > 0
      ? Math.round(((stats.totalSold + stats.totalUnsold) / stats.totalPoolPlayers) * 100)
      : 0;

  return (
    <div className="t-panel-enter">
      {/* 6 Summary KPI Cards */}
      <div className="t-stats-kpi-grid">
        <div className="t-kpi-card">
          <div className="t-kpi-label">Total Registered Players</div>
          <div className="t-kpi-value">{stats.totalPoolPlayers}</div>
          <div className="t-kpi-sub">{stats.remainingAvailable} remaining in pool</div>
        </div>
        <div className="t-kpi-card">
          <div className="t-kpi-label">Players Sold</div>
          <div className="t-kpi-value text-success">{stats.totalSold}</div>
          <div className="t-kpi-sub">{stats.totalMainSold} main · {stats.totalReAuctionSold} re-auction</div>
        </div>
        <div className="t-kpi-card">
          <div className="t-kpi-label">Players Unsold</div>
          <div className="t-kpi-value text-danger">{stats.totalUnsold}</div>
          <div className="t-kpi-sub">Queued or skipped</div>
        </div>
        <div className="t-kpi-card">
          <div className="t-kpi-label">Total Auction Spending</div>
          <div className="t-kpi-value text-accent">{formatINR(stats.totalSpending)}</div>
          <div className="t-kpi-sub">Across {stats.teamSpending.length} teams</div>
        </div>
        <div className="t-kpi-card">
          <div className="t-kpi-label">Average Selling Price</div>
          <div className="t-kpi-value">{stats.totalSold > 0 ? formatINR(stats.averagePrice) : '—'}</div>
          <div className="t-kpi-sub">{stats.indianSold} IND · {stats.overseasSold} OS</div>
        </div>
        <div className="t-kpi-card">
          <div className="t-kpi-label">Highest Selling Price</div>
          <div className="t-kpi-value text-accent">
            {stats.mostExpensivePlayer ? formatINR(stats.mostExpensivePlayer.soldPrice) : '—'}
          </div>
          <div className="t-kpi-sub truncate">
            {stats.mostExpensivePlayer ? `${stats.mostExpensivePlayer.name} (${stats.mostExpensivePlayer.teamName})` : 'No sales yet'}
          </div>
        </div>
      </div>

      {/* 6 Charts Grid */}
      <div className="t-charts-grid">
        {/* CHART A: Team Spending Comparison */}
        <div className="t-card">
          <div className="t-card-header">
            <span className="t-card-title">A. Team Spending Comparison</span>
            <span className="text-xs text-secondary">Total Spent vs Purse</span>
          </div>
          <div className="t-card-body flex flex-col gap-3">
            {stats.teamSpending.length === 0 ? (
              <div className="text-xs text-secondary py-6 text-center">No team data available.</div>
            ) : (
              stats.teamSpending.map((t) => (
                <div key={t.teamId}>
                  <div className="flex justify-between text-xs mb-1 gap-2">
                    <span className="font-semibold text-primary truncate">{t.teamName}</span>
                    <span className="text-accent font-bold flex-shrink-0">
                      {formatINR(t.amountSpent)} <span className="text-secondary font-normal">/ {formatINR(t.totalPurse)}</span>
                    </span>
                  </div>
                  <div className="t-progress-track">
                    <div
                      className="t-progress-fill"
                      style={{
                        width: `${stats.totalSpending > 0 ? Math.max(2, (t.amountSpent / maxTeamSpend) * 100) : 0}%`,
                        background: '#D4AF55',
                      }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* CHART B: Players Sold by Role */}
        <div className="t-card">
          <div className="t-card-header">
            <span className="t-card-title">B. Players Sold by Role</span>
            <span className="text-xs text-secondary">{stats.totalSold} total sold</span>
          </div>
          <div className="t-card-body flex flex-col gap-3">
            {stats.categorySpending.map((c) => (
              <div key={c.role}>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-semibold text-primary">{c.role}</span>
                  <span className="text-secondary">
                    <strong className="text-primary">{c.count}</strong> sold · <strong className="text-accent">{formatINR(c.totalSpent)}</strong>
                  </span>
                </div>
                <div className="t-progress-track">
                  <div
                    className="t-progress-fill"
                    style={{
                      width: `${c.count > 0 ? Math.max(4, (c.count / maxRoleCount) * 100) : 0}%`,
                      background: ROLE_COLORS[c.role] || '#D4AF55',
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* CHART C: Indian vs Overseas Players */}
        <div className="t-card">
          <div className="t-card-header">
            <span className="t-card-title">C. Indian vs Overseas Players</span>
            <span className="text-xs text-secondary">Purchased split</span>
          </div>
          <div className="t-card-body">
            <div className="t-donut-wrap">
              <DonutChart
                segments={[
                  { value: stats.indianSold, color: '#20B982' },
                  { value: stats.overseasSold, color: '#D4AF55' },
                ]}
                centerValue={stats.totalSold}
                centerLabel="SOLD"
              />
              <div className="t-legend-list">
                <div className="t-legend-item">
                  <span><span className="t-legend-swatch" style={{ background: '#20B982' }} />Indian Players</span>
                  <strong className="text-primary">
                    {stats.indianSold} ({stats.totalSold > 0 ? Math.round((stats.indianSold / stats.totalSold) * 100) : 0}%)
                  </strong>
                </div>
                <div className="t-legend-item">
                  <span><span className="t-legend-swatch" style={{ background: '#D4AF55' }} />Overseas Players</span>
                  <strong className="text-primary">
                    {stats.overseasSold} ({stats.totalSold > 0 ? Math.round((stats.overseasSold / stats.totalSold) * 100) : 0}%)
                  </strong>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* CHART F: Auction Progress */}
        <div className="t-card">
          <div className="t-card-header">
            <span className="t-card-title">F. Auction Progress</span>
            <span className="text-xs text-secondary">{progressPct}% processed</span>
          </div>
          <div className="t-card-body">
            <div className="t-donut-wrap">
              <DonutChart
                segments={[
                  { value: stats.totalSold, color: '#20B982' },
                  { value: stats.totalUnsold, color: '#E05252' },
                  { value: stats.remainingAvailable, color: '#293142' },
                ]}
                centerValue={`${progressPct}%`}
                centerLabel="COMPLETE"
              />
              <div className="t-legend-list">
                <div className="t-legend-item">
                  <span><span className="t-legend-swatch" style={{ background: '#20B982' }} />Sold</span>
                  <strong className="text-primary">{stats.totalSold}</strong>
                </div>
                <div className="t-legend-item">
                  <span><span className="t-legend-swatch" style={{ background: '#E05252' }} />Unsold</span>
                  <strong className="text-primary">{stats.totalUnsold}</strong>
                </div>
                <div className="t-legend-item">
                  <span><span className="t-legend-swatch" style={{ background: '#293142' }} />Remaining</span>
                  <strong className="text-primary">{stats.remainingAvailable}</strong>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* CHART D: Team Squad Composition */}
        <div className="t-card">
          <div className="t-card-header">
            <span className="t-card-title">D. Team Squad Composition</span>
            <div className="flex gap-3 text-[10px] text-secondary uppercase">
              <span><span className="t-legend-swatch" style={{ background: '#D4AF55', width: '7px', height: '7px', marginRight: '4px' }} />BAT</span>
              <span><span className="t-legend-swatch" style={{ background: '#5A9BD5', width: '7px', height: '7px', marginRight: '4px' }} />BOWL</span>
              <span><span className="t-legend-swatch" style={{ background: '#20B982', width: '7px', height: '7px', marginRight: '4px' }} />AR</span>
              <span><span className="t-legend-swatch" style={{ background: '#A3AAB8', width: '7px', height: '7px', marginRight: '4px' }} />WK</span>
            </div>
          </div>
          <div className="t-card-body flex flex-col gap-3">
            {teamCompositions.length === 0 ? (
              <div className="text-xs text-secondary py-6 text-center">No squads formed yet.</div>
            ) : (
              teamCompositions.map((tc) => {
                const denom = Math.max(maxSquadSize, tc.total || 1);
                return (
                  <div key={tc.id}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="font-semibold text-primary">{tc.name}</span>
                      <span className="text-secondary">{tc.total}/{maxSquadSize}</span>
                    </div>
                    <div className="t-stacked-bar">
                      <div style={{ width: `${(tc.bat / denom) * 100}%`, background: '#D4AF55' }} title={`Batsmen: ${tc.bat}`} />
                      <div style={{ width: `${(tc.bowl / denom) * 100}%`, background: '#5A9BD5' }} title={`Bowlers: ${tc.bowl}`} />
                      <div style={{ width: `${(tc.ar / denom) * 100}%`, background: '#20B982' }} title={`All-rounders: ${tc.ar}`} />
                      <div style={{ width: `${(tc.wk / denom) * 100}%`, background: '#A3AAB8' }} title={`Wicketkeepers: ${tc.wk}`} />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* CHART E: Player Price Distribution */}
        <div className="t-card">
          <div className="t-card-header">
            <span className="t-card-title">E. Player Price Distribution</span>
            <span className="text-xs text-secondary">Purchase tiers</span>
          </div>
          <div className="t-card-body flex flex-col gap-3">
            {priceBuckets.map((b) => (
              <div key={b.label}>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-secondary font-medium">{b.label}</span>
                  <strong className="text-primary">{b.count} players</strong>
                </div>
                <div className="t-progress-track">
                  <div
                    className="t-progress-fill"
                    style={{
                      width: `${b.count > 0 ? Math.max(4, (b.count / maxBucketCount) * 100) : 0}%`,
                      background: '#D4AF55',
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Top-Selling Players Table */}
      <div className="t-card">
        <div className="t-card-header">
          <span className="t-card-title">Top-Selling Players</span>
          <span className="text-xs text-secondary">Sorted by final bid</span>
        </div>
        <div className="t-table-wrap">
          {topSellers.length === 0 ? (
            <div className="text-center py-8 text-xs text-secondary">
              No players have been sold yet. Rankings will appear automatically after the first sale.
            </div>
          ) : (
            <table className="t-table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Player Name</th>
                  <th>Role</th>
                  <th>Winning Team</th>
                  <th className="text-right">Base Price</th>
                  <th className="text-right">Final Bid</th>
                  <th className="text-right">Price Increase</th>
                </tr>
              </thead>
              <tbody>
                {topSellers.map((p, idx) => {
                  const base = Number(p.basePrice) || 0.25;
                  const finalBid = Number(p.soldPrice) || 0;
                  const increasePct = base > 0 ? Math.round(((finalBid - base) / base) * 100) : 0;
                  return (
                    <tr key={`${p.id}_${idx}`}>
                      <td className="text-secondary font-bold">#{idx + 1}</td>
                      <td className="font-bold text-primary">{p.name}</td>
                      <td className="text-secondary text-xs">{p.role}</td>
                      <td>{p.teamName}</td>
                      <td className="text-right text-secondary">{formatINR(base)}</td>
                      <td className="text-right font-extrabold text-accent">{formatINR(finalBid)}</td>
                      <td className="text-right">
                        <span className={`t-pill ${increasePct > 0 ? 't-pill--live' : 't-pill--neutral'}`}>
                          {increasePct > 0 ? `+${increasePct}%` : '0%'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
