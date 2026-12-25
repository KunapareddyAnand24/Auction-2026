import React, { useMemo, useState } from 'react';
import { deduplicatePlayers } from '../utils/fantasyScoring';
import { formatINR, getPlayerInitials, isPlaceholderImage, toArray } from '../utils/auctionHelpers';

export default function PlayerExplorer({
  playersPool = [],
  teams = [],
  unsoldPlayers = [],
  currentPlayerId = null,
  playerBidHistory = {},
  onNominateUnsold = null,
  canNominate = false,
}) {
  const [search, setSearch] = useState('');
  const [franchiseFilter, setFranchiseFilter] = useState('All');
  const [nationalityFilter, setNationalityFilter] = useState('All');
  const [roleFilter, setRoleFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [sortBy, setSortBy] = useState('name-asc');
  const [historyPlayer, setHistoryPlayer] = useState(null);

  const enrichedPlayers = useMemo(() => {
    const safePool = deduplicatePlayers(toArray(playersPool));
    const soldMap = new Map();
    toArray(teams).forEach((team) => {
      toArray(team.players).forEach((p) => {
        const keyId = p.id !== undefined && p.id !== null ? `id:${p.id}` : null;
        const keyName = `name:${String(p.name || '').trim().toLowerCase()}`;
        const info = {
          soldPrice: Number(p.soldPrice) || 0,
          teamName: team.name,
          ownerName: team.ownerName || team.name,
          auctionStatus: p.auctionStatus || (p.auctionRound === 'unsold' ? 'Re-Auctioned' : 'Sold'),
        };
        if (keyId) soldMap.set(keyId, info);
        soldMap.set(keyName, info);
      });
    });

    const unsoldIds = new Set();
    const unsoldNames = new Set();
    toArray(unsoldPlayers).forEach((p) => {
      if (p.id !== undefined && p.id !== null) unsoldIds.add(String(p.id));
      if (p.name) unsoldNames.add(String(p.name).trim().toLowerCase());
    });

    return safePool.map((p) => {
      const soldInfo =
        soldMap.get(`id:${p.id}`) ||
        soldMap.get(`name:${String(p.name || '').trim().toLowerCase()}`);

      let status = 'Available';
      if (soldInfo) {
        status = soldInfo.auctionStatus;
      } else if (currentPlayerId !== null && String(p.id) === String(currentPlayerId)) {
        status = 'Current';
      } else if (
        unsoldIds.has(String(p.id)) ||
        unsoldNames.has(String(p.name || '').trim().toLowerCase())
      ) {
        status = 'Unsold';
      }

      const historyObj = playerBidHistory ? playerBidHistory[String(p.id)] : null;
      const bids = historyObj ? toArray(historyObj).sort((a, b) => (b.ts || 0) - (a.ts || 0)) : [];

      return {
        ...p,
        auctionStatus: status,
        soldPrice: soldInfo ? soldInfo.soldPrice : 0,
        soldTo: soldInfo ? soldInfo.teamName : null,
        ownerName: soldInfo ? soldInfo.ownerName : null,
        bidHistory: bids,
      };
    });
  }, [playersPool, teams, unsoldPlayers, currentPlayerId, playerBidHistory]);

  const franchises = useMemo(() => {
    const set = new Set();
    enrichedPlayers.forEach((p) => { if (p.iplTeam) set.add(p.iplTeam); });
    return ['All', ...Array.from(set).sort()];
  }, [enrichedPlayers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = enrichedPlayers.filter((p) => {
      if (q) {
        const hit =
          p.name.toLowerCase().includes(q) ||
          (p.iplTeam || '').toLowerCase().includes(q) ||
          (p.country || '').toLowerCase().includes(q) ||
          (p.soldTo || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (franchiseFilter !== 'All' && p.iplTeam !== franchiseFilter) return false;
      if (roleFilter !== 'All' && p.role !== roleFilter) return false;
      const isOS = p.isOverseas || (p.country && p.country !== 'India');
      if (nationalityFilter === 'Indian' && isOS) return false;
      if (nationalityFilter === 'Overseas' && !isOS) return false;
      if (statusFilter !== 'All' && p.auctionStatus !== statusFilter) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'price-desc') return (b.soldPrice || 0) - (a.soldPrice || 0) || a.name.localeCompare(b.name);
      if (sortBy === 'price-asc') return (a.soldPrice || 0) - (b.soldPrice || 0) || a.name.localeCompare(b.name);
      if (sortBy === 'role') return (a.role || '').localeCompare(b.role || '') || a.name.localeCompare(b.name);
      if (sortBy === 'status') return (a.auctionStatus || '').localeCompare(b.auctionStatus || '') || a.name.localeCompare(b.name);
      return a.name.localeCompare(b.name);
    });

    return list;
  }, [enrichedPlayers, search, franchiseFilter, roleFilter, nationalityFilter, statusFilter, sortBy]);

  const clearFilters = () => {
    setSearch('');
    setFranchiseFilter('All');
    setNationalityFilter('All');
    setRoleFilter('All');
    setStatusFilter('All');
    setSortBy('name-asc');
  };

  const pillClass = (status) => {
    if (status === 'Sold') return 't-pill--live';
    if (status === 'Re-Auctioned') return 't-pill--gold';
    if (status === 'Unsold') return 't-pill--danger';
    if (status === 'Current') return 't-pill--gold';
    return 't-pill--neutral';
  };

  const renderThumb = (p) => {
    if (!isPlaceholderImage(p.image)) {
      return <img src={p.image} alt={p.name} className="t-player-thumb" loading="lazy" />;
    }
    return (
      <div className="t-player-thumb flex items-center justify-center text-[11px] font-extrabold text-secondary">
        {getPlayerInitials(p.name)}
      </div>
    );
  };

  return (
    <div className="t-panel-enter">
      {/* Search, Filters & Sort Controls */}
      <div className="t-card mb-4">
        <div className="t-card-header">
          <span className="t-card-title">Master Player Database ({filtered.length} of {enrichedPlayers.length})</span>
          <button type="button" className="t-btn-sm" onClick={clearFilters}>
            Clear Filters
          </button>
        </div>
        <div className="t-card-body">
          <div className="t-search-wrap">
            <svg className="t-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="text"
              className="t-search-input-lg"
              placeholder="Search by player name, IPL franchise, nationality, or winning team..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="t-filter-row">
            <select value={franchiseFilter} onChange={(e) => setFranchiseFilter(e.target.value)}>
              {franchises.map((f) => (
                <option key={f} value={f}>{f === 'All' ? 'All Franchises' : f}</option>
              ))}
            </select>
            <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
              <option value="All">All Playing Roles</option>
              <option value="Batsman">Batsman</option>
              <option value="Wicketkeeper">Wicketkeeper</option>
              <option value="All-rounder">All-rounder</option>
              <option value="Bowler">Bowler</option>
            </select>
            <select value={nationalityFilter} onChange={(e) => setNationalityFilter(e.target.value)}>
              <option value="All">All Nationalities</option>
              <option value="Indian">Indian</option>
              <option value="Overseas">Overseas</option>
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="All">All Statuses</option>
              <option value="Available">Available</option>
              <option value="Sold">Sold</option>
              <option value="Unsold">Unsold</option>
              <option value="Re-Auctioned">Re-Auctioned</option>
            </select>
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
              <option value="name-asc">Sort: Alphabetical (A-Z)</option>
              <option value="price-desc">Sort: Highest Selling Price</option>
              <option value="price-asc">Sort: Lowest Selling Price</option>
              <option value="role">Sort: Player Role</option>
              <option value="status">Sort: Auction Status</option>
            </select>
          </div>
        </div>
      </div>

      {/* Desktop Data Table */}
      <div className="t-card t-table-desktop-only">
        <div className="t-table-wrap">
          {filtered.length === 0 ? (
            <div className="text-center py-10 text-secondary text-sm">
              No players match the selected filters.
            </div>
          ) : (
            <table className="t-table">
              <thead>
                <tr>
                  <th>Player</th>
                  <th>IPL Franchise</th>
                  <th>Playing Role</th>
                  <th>Nationality</th>
                  <th className="text-right">Base Price</th>
                  <th className="text-right">Selling Price</th>
                  <th className="text-center">Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const isOS = p.isOverseas || (p.country && p.country !== 'India');
                  return (
                    <tr key={p.id}>
                      <td>
                        <div className="flex items-center gap-3">
                          {renderThumb(p)}
                          <div>
                            <div className="font-bold text-primary">{p.name}</div>
                            {p.soldTo && (
                              <div className="text-[11px] text-secondary">{p.soldTo}</div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="text-secondary text-xs">{p.iplTeam || '—'}</td>
                      <td className="text-xs">{p.role}</td>
                      <td className="text-xs text-secondary">
                        {p.country || 'India'} {isOS ? '(OS)' : '(IND)'}
                      </td>
                      <td className="text-right text-secondary text-xs">{formatINR(p.basePrice || 0.25)}</td>
                      <td className="text-right font-bold text-accent text-xs">
                        {p.soldPrice > 0 ? formatINR(p.soldPrice) : '—'}
                      </td>
                      <td className="text-center">
                        <span className={`t-pill ${pillClass(p.auctionStatus)}`}>
                          {p.auctionStatus}
                        </span>
                      </td>
                      <td className="text-right">
                        <div className="flex gap-2 justify-end">
                          {p.bidHistory.length > 0 && (
                            <button type="button" className="t-btn-sm" onClick={() => setHistoryPlayer(p)}>
                              Bids ({p.bidHistory.length})
                            </button>
                          )}
                          {onNominateUnsold && p.auctionStatus === 'Unsold' && (
                            <button
                              type="button"
                              className="t-btn-sm t-btn-sm--gold"
                              disabled={!canNominate}
                              onClick={() => onNominateUnsold(p)}
                            >
                              Nominate
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Responsive Mobile Player Cards */}
      <div className="t-mobile-cards">
        {filtered.length === 0 ? (
          <div className="t-card p-6 text-center text-secondary text-sm">
            No players match the selected filters.
          </div>
        ) : (
          filtered.map((p) => {
            const isOS = p.isOverseas || (p.country && p.country !== 'India');
            return (
              <div key={p.id} className="t-mobile-player-card">
                <div className="flex items-center gap-3 mb-2">
                  {renderThumb(p)}
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-sm text-primary truncate">{p.name}</div>
                    <div className="text-xs text-secondary truncate">
                      {p.role} · {p.iplTeam || '—'} · {p.country || 'India'} {isOS ? '(OS)' : ''}
                    </div>
                  </div>
                  <span className={`t-pill ${pillClass(p.auctionStatus)}`}>{p.auctionStatus}</span>
                </div>
                <div className="flex justify-between items-center text-xs pt-2 border-t border-white/10">
                  <span className="text-secondary">Base {formatINR(p.basePrice || 0.25)}</span>
                  <strong className="text-accent">
                    {p.soldPrice > 0 ? `${formatINR(p.soldPrice)} (${p.soldTo})` : 'Unsold / Available'}
                  </strong>
                </div>
                {(p.bidHistory.length > 0 || (onNominateUnsold && p.auctionStatus === 'Unsold')) && (
                  <div className="flex gap-2 mt-2">
                    {p.bidHistory.length > 0 && (
                      <button type="button" className="t-btn-sm flex-1" onClick={() => setHistoryPlayer(p)}>
                        Bid History ({p.bidHistory.length})
                      </button>
                    )}
                    {onNominateUnsold && p.auctionStatus === 'Unsold' && (
                      <button
                        type="button"
                        className="t-btn-sm t-btn-sm--gold flex-1"
                        disabled={!canNominate}
                        onClick={() => onNominateUnsold(p)}
                      >
                        Nominate
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Per-Player Bid History Modal */}
      {historyPlayer && (
        <div className="modal-overlay" onClick={() => setHistoryPlayer(null)}>
          <div className="modal-card max-w-md w-full" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-start mb-4 text-left">
              <div>
                <div className="t-player-kicker">Complete Bid History</div>
                <div className="text-xl font-extrabold text-primary">{historyPlayer.name}</div>
                <div className="text-xs text-secondary">
                  {historyPlayer.role} · {historyPlayer.iplTeam} · {historyPlayer.country}
                </div>
              </div>
              <button type="button" className="t-btn-sm" onClick={() => setHistoryPlayer(null)}>
                Close
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto text-left">
              {historyPlayer.bidHistory.map((b, i) => (
                <div key={i} className="flex justify-between items-center py-2.5 border-b border-white/10 text-xs">
                  <div>
                    <strong className="text-primary">{b.teamName}</strong>
                    {b.ownerName && <span className="text-secondary"> — {b.ownerName}</span>}
                  </div>
                  <div className="text-right">
                    <div className="text-accent font-bold">{formatINR(b.amount)}</div>
                    <div className="text-[10px] text-secondary">{b.time}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
