import React from 'react';
import { STARTING_PURSE_CR } from '../utils/fantasyScoring';
import { computeAuctionStatistics, formatINR } from '../utils/auctionHelpers';

const ROLE_COLORS = {
  Batsman: '#d4af37',
  Bowler: '#4fc3f7',
  'All-rounder': '#a855f7',
  Wicketkeeper: '#22c55e',
};

export default function AuctionStatsPanel({
  teams = [],
  playersPool = [],
  unsoldPlayers = [],
  startingPurse = STARTING_PURSE_CR,
}) {
  const stats = computeAuctionStatistics(teams, playersPool, unsoldPlayers, startingPurse);
  const maxTeamSpend = Math.max(
    1,
    ...stats.teamSpending.map((t) => t.amountSpent)
  );
  const maxCatSpend = Math.max(
    1,
    ...stats.categorySpending.map((c) => c.totalSpent)
  );

  return (
    <div className="stats-dashboard animate-fade-in">
      {/* Top KPI Cards */}
      <div className="stats-kpi-grid mb-6">
        <div className="glass p-4 stats-kpi-card" style={{ borderTop: '3px solid #d4af37' }}>
          <div className="stats-kpi-label">Most Expensive Player</div>
          {stats.mostExpensivePlayer ? (
            <>
              <div className="stats-kpi-main text-accent">{formatINR(stats.mostExpensivePlayer.soldPrice)}</div>
              <div className="text-sm font-bold text-white truncate">{stats.mostExpensivePlayer.name}</div>
              <div className="text-xs text-secondary truncate">
                {stats.mostExpensivePlayer.role} · {stats.mostExpensivePlayer.teamName}
              </div>
            </>
          ) : (
            <div className="text-sm text-secondary italic mt-2">No sales yet</div>
          )}
        </div>

        <div className="glass p-4 stats-kpi-card" style={{ borderTop: '3px solid #22c55e' }}>
          <div className="stats-kpi-label">Highest-Spending Team</div>
          {stats.highestSpendingTeam ? (
            <>
              <div className="stats-kpi-main text-success">₹{stats.highestSpendingTeam.amountSpent.toFixed(2)} Cr</div>
              <div className="text-sm font-bold text-white truncate">{stats.highestSpendingTeam.teamName}</div>
              <div className="text-xs text-secondary truncate">
                Owner: {stats.highestSpendingTeam.ownerName} ({stats.highestSpendingTeam.playersCount} players)
              </div>
            </>
          ) : (
            <div className="text-sm text-secondary italic mt-2">No spending yet</div>
          )}
        </div>

        <div className="glass p-4 stats-kpi-card" style={{ borderTop: '3px solid #4fc3f7' }}>
          <div className="stats-kpi-label">Cheapest Purchase</div>
          {stats.cheapestPlayer ? (
            <>
              <div className="stats-kpi-main" style={{ color: '#4fc3f7' }}>{formatINR(stats.cheapestPlayer.soldPrice)}</div>
              <div className="text-sm font-bold text-white truncate">{stats.cheapestPlayer.name}</div>
              <div className="text-xs text-secondary truncate">
                {stats.cheapestPlayer.role} · {stats.cheapestPlayer.teamName}
              </div>
            </>
          ) : (
            <div className="text-sm text-secondary italic mt-2">No sales yet</div>
          )}
        </div>

        <div className="glass p-4 stats-kpi-card" style={{ borderTop: '3px solid #a855f7' }}>
          <div className="stats-kpi-label">Average Purchase Price</div>
          <div className="stats-kpi-main" style={{ color: '#c084fc' }}>
            {stats.totalSold > 0 ? formatINR(stats.averagePrice) : '₹0.00 Cr'}
          </div>
          <div className="text-xs text-secondary mt-1">
            {stats.indianSold} Indian · {stats.overseasSold} Overseas
          </div>
        </div>
      </div>

      {/* Secondary Counts Row */}
      <div className="stats-counts-row mb-6">
        <div className="glass p-4 text-center">
          <div className="text-2xl font-black text-success">{stats.totalSold}</div>
          <div className="text-[11px] uppercase tracking-wider text-secondary font-bold">Total Players Sold</div>
          <div className="text-[10px] text-secondary mt-1">
            {stats.totalMainSold} Main · {stats.totalReAuctionSold} Re-Auction
          </div>
        </div>
        <div className="glass p-4 text-center">
          <div className="text-2xl font-black text-danger">{stats.totalUnsold}</div>
          <div className="text-[11px] uppercase tracking-wider text-secondary font-bold">Total Unsold Players</div>
          <div className="text-[10px] text-secondary mt-1">
            {stats.remainingAvailable} remaining in pool
          </div>
        </div>
        <div className="glass p-4 text-center">
          <div className="text-2xl font-black text-accent">₹{stats.totalSpending.toFixed(2)} Cr</div>
          <div className="text-[11px] uppercase tracking-wider text-secondary font-bold">Total Auction Spending</div>
          <div className="text-[10px] text-secondary mt-1">
            Across {stats.teamSpending.length} teams
          </div>
        </div>
        <div className="glass p-4 text-center">
          <div className="text-2xl font-black text-white">{stats.totalPoolPlayers}</div>
          <div className="text-[11px] uppercase tracking-wider text-secondary font-bold">Master Pool Size</div>
          <div className="text-[10px] text-secondary mt-1">Permanent IPL player DB</div>
        </div>
      </div>

      {/* Team-wise & Category-wise Spending */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Team-wise Spending Comparison */}
        <div className="glass p-5">
          <h3 className="text-md font-black text-accent uppercase tracking-widest mb-4">
            Team-wise Spending Comparison
          </h3>
          {stats.teamSpending.length === 0 ? (
            <div className="text-secondary text-sm italic">No teams registered yet.</div>
          ) : (
            <div className="flex flex-col gap-4">
              {stats.teamSpending.map((t) => {
                const widthPct = stats.totalSpending > 0 ? Math.max(2, (t.amountSpent / maxTeamSpend) * 100) : 0;
                return (
                  <div key={t.teamId}>
                    <div className="flex justify-between items-baseline text-sm mb-1 gap-2">
                      <div className="truncate">
                        <strong className="text-white">{t.teamName}</strong>{' '}
                        <span className="text-xs text-secondary">({t.ownerName})</span>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <strong className="text-accent">₹{t.amountSpent.toFixed(2)} Cr</strong>
                        <span className="text-xs text-secondary ml-2">
                          Left: ₹{t.remainingPurse.toFixed(2)} Cr
                        </span>
                      </div>
                    </div>
                    <div className="stat-bar-track">
                      <div
                        className="stat-bar-fill"
                        style={{
                          width: `${widthPct}%`,
                          background: 'linear-gradient(90deg, #00529b, #d4af37)',
                        }}
                      />
                    </div>
                    <div className="flex justify-between text-[10px] text-secondary mt-1">
                      <span>{t.playersCount} players ({t.availableSlots} slots open)</span>
                      <span>{t.spendPercent.toFixed(1)}% of ₹{t.totalPurse} Cr purse</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Category-wise Spending */}
        <div className="glass p-5">
          <h3 className="text-md font-black text-accent uppercase tracking-widest mb-4">
            Player Category-wise Spending
          </h3>
          <div className="flex flex-col gap-4">
            {stats.categorySpending.map((cat) => {
              const color = ROLE_COLORS[cat.role] || '#d4af37';
              const widthPct = cat.totalSpent > 0 ? Math.max(3, (cat.totalSpent / maxCatSpend) * 100) : 0;
              return (
                <div key={cat.role}>
                  <div className="flex justify-between items-baseline text-sm mb-1 gap-2">
                    <div>
                      <strong style={{ color }}>{cat.role}</strong>{' '}
                      <span className="text-xs text-secondary">({cat.count} sold)</span>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <strong className="text-white">₹{cat.totalSpent.toFixed(2)} Cr</strong>
                      <span className="text-xs text-secondary ml-2">({cat.sharePercent.toFixed(1)}%)</span>
                    </div>
                  </div>
                  <div className="stat-bar-track">
                    <div
                      className="stat-bar-fill"
                      style={{
                        width: `${widthPct}%`,
                        background: color,
                      }}
                    />
                  </div>
                  <div className="flex justify-between text-[10px] text-secondary mt-1">
                    <span>Avg: {cat.count > 0 ? formatINR(cat.averagePrice) : '-'}</span>
                    <span>
                      {cat.highestPlayer ? `Top: ${cat.highestPlayer} (${formatINR(cat.highestPrice)})` : 'No sales yet'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
