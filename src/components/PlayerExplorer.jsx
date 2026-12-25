import React, { useMemo, useState } from 'react';
import { deduplicatePlayers } from '../utils/fantasyScoring';
import { formatINR, toArray } from '../utils/auctionHelpers';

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
  const [countryFilter, setCountryFilter] = useState('All');
  const [roleFilter, setRoleFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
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
        status = soldInfo.auctionStatus; // 'Sold' | 'Re-Auctioned'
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
    enrichedPlayers.forEach((p) => {
      if (p.iplTeam) set.add(p.iplTeam);
    });
    return ['All', ...Array.from(set).sort()];
  }, [enrichedPlayers]);

  const countries = useMemo(() => {
    const set = new Set();
    enrichedPlayers.forEach((p) => {
      if (p.country) set.add(p.country);
    });
    return ['All', 'Indian Only', 'Overseas Only', ...Array.from(set).sort()];
  }, [enrichedPlayers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedPlayers.filter((p) => {
      if (q) {
        const match =
          p.name.toLowerCase().includes(q) ||
          (p.iplTeam || '').toLowerCase().includes(q) ||
          (p.country || '').toLowerCase().includes(q) ||
          (p.soldTo || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      if (franchiseFilter !== 'All' && p.iplTeam !== franchiseFilter) return false;
      if (countryFilter === 'Indian Only' && (p.isOverseas || p.country !== 'India')) return false;
      if (countryFilter === 'Overseas Only' && !p.isOverseas && p.country === 'India') return false;
      if (
        countryFilter !== 'All' &&
        countryFilter !== 'Indian Only' &&
        countryFilter !== 'Overseas Only' &&
        p.country !== countryFilter
      ) {
        return false;
      }
      if (roleFilter !== 'All' && p.role !== roleFilter) return false;
      if (statusFilter === 'All Sold') {
        if (p.auctionStatus !== 'Sold' && p.auctionStatus !== 'Re-Auctioned') return false;
      } else if (statusFilter !== 'All' && p.auctionStatus !== statusFilter) {
        return false;
      }
      return true;
    });
  }, [enrichedPlayers, search, franchiseFilter, countryFilter, roleFilter, statusFilter]);

  const counts = useMemo(() => {
    const c = { all: enrichedPlayers.length, sold: 0, unsold: 0, available: 0 };
    enrichedPlayers.forEach((p) => {
      if (p.auctionStatus === 'Sold' || p.auctionStatus === 'Re-Auctioned') c.sold++;
      else if (p.auctionStatus === 'Unsold') c.unsold++;
      else if (p.auctionStatus === 'Available') c.available++;
    });
    return c;
  }, [enrichedPlayers]);

  const resetFilters = () => {
    setSearch('');
    setFranchiseFilter('All');
    setCountryFilter('All');
    setRoleFilter('All');
    setStatusFilter('All');
  };

  const statusStyle = (status) => {
    if (status === 'Sold') return { bg: 'rgba(0,208,132,0.18)', color: '#00d084' };
    if (status === 'Re-Auctioned') return { bg: 'rgba(168,85,247,0.2)', color: '#c084fc' };
    if (status === 'Unsold') return { bg: 'rgba(255,77,77,0.18)', color: '#ff8a8a' };
    if (status === 'Current') return { bg: 'rgba(212,175,55,0.25)', color: '#d4af37' };
    return { bg: 'rgba(255,255,255,0.08)', color: '#a0aaba' };
  };

  return (
    <div className="player-explorer animate-fade-in">
      {/* Filter Controls */}
      <div className="glass p-4 mb-5">
        <div className="flex flex-wrap justify-between items-center gap-3 mb-3">
          <div className="text-sm font-black text-accent uppercase tracking-widest">
            Player Search &amp; Filters ({filtered.length} / {counts.all})
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="mini-tag mini-tag--green">Sold: {counts.sold}</span>
            <span className="mini-tag mini-tag--red">Unsold: {counts.unsold}</span>
            <span className="mini-tag mini-tag--gray">Available: {counts.available}</span>
            <button type="button" className="btn-link-reset" onClick={resetFilters}>
              Reset
            </button>
          </div>
        </div>

        <div className="explorer-filter-grid">
          <input
            type="text"
            className="explorer-input"
            placeholder="Search player name, team, country..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select className="explorer-select" value={franchiseFilter} onChange={(e) => setFranchiseFilter(e.target.value)}>
            {franchises.map((f) => (
              <option key={f} value={f}>{f === 'All' ? 'All IPL Franchises' : f}</option>
            ))}
          </select>
          <select className="explorer-select" value={countryFilter} onChange={(e) => setCountryFilter(e.target.value)}>
            {countries.map((c) => (
              <option key={c} value={c}>{c === 'All' ? 'All Countries' : c}</option>
            ))}
          </select>
          <select className="explorer-select" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="All">All Roles</option>
            <option value="Batsman">Batsman</option>
            <option value="Wicketkeeper">Wicketkeeper</option>
            <option value="All-rounder">All-rounder</option>
            <option value="Bowler">Bowler</option>
          </select>
          <select className="explorer-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="All">All Statuses</option>
            <option value="Available">Available</option>
            <option value="Current">Live / Current</option>
            <option value="All Sold">All Sold</option>
            <option value="Sold">Sold (Main)</option>
            <option value="Re-Auctioned">Re-Auctioned</option>
            <option value="Unsold">Unsold</option>
          </select>
        </div>
      </div>

      {/* Results Table */}
      <div className="glass p-4" style={{ overflowX: 'auto' }}>
        {filtered.length === 0 ? (
          <div className="text-center py-10 text-secondary italic">
            No players match your current filters.
          </div>
        ) : (
          <table className="explorer-table">
            <thead>
              <tr>
                <th>Player</th>
                <th>Role</th>
                <th>IPL Franchise</th>
                <th>Country</th>
                <th className="text-right">Base</th>
                <th className="text-center">Status</th>
                <th>Winning Team / Price</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => {
                const st = statusStyle(p.auctionStatus);
                return (
                  <tr key={p.id}>
                    <td>
                      <div className="flex items-center gap-2.5">
                        <img
                          src={p.image}
                          alt={p.name}
                          className="explorer-avatar"
                          loading="lazy"
                        />
                        <div>
                          <div className="font-bold text-white text-sm">{p.name}</div>
                          {p.rating ? (
                            <div className="text-[10px] text-secondary">Rating: {p.rating}</div>
                          ) : null}
                        </div>
                      </div>
                    </td>
                    <td className="text-xs text-secondary">{p.role}</td>
                    <td className="text-xs text-white font-semibold">{p.iplTeam || '-'}</td>
                    <td className="text-xs text-secondary">
                      {p.country || 'India'}
                      {(p.isOverseas || (p.country && p.country !== 'India')) && (
                        <span className="mini-tag mini-tag--blue ml-1">OS</span>
                      )}
                    </td>
                    <td className="text-right text-xs text-accent font-semibold">
                      {formatINR(p.basePrice || 0.25)}
                    </td>
                    <td className="text-center">
                      <span
                        className="status-pill"
                        style={{ background: st.bg, color: st.color }}
                      >
                        {p.auctionStatus}
                      </span>
                    </td>
                    <td className="text-xs">
                      {p.soldTo ? (
                        <div>
                          <span className="font-bold text-white">{p.soldTo}</span>{' '}
                          <span className="text-accent font-black">({formatINR(p.soldPrice)})</span>
                        </div>
                      ) : (
                        <span className="text-secondary">—</span>
                      )}
                    </td>
                    <td className="text-right">
                      <div className="flex gap-2 justify-end">
                        {p.bidHistory.length > 0 && (
                          <button
                            type="button"
                            className="btn-xs-outline"
                            onClick={() => setHistoryPlayer(p)}
                          >
                            Bids ({p.bidHistory.length})
                          </button>
                        )}
                        {onNominateUnsold && p.auctionStatus === 'Unsold' && (
                          <button
                            type="button"
                            className="btn-xs-primary"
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

      {/* Per-Player Bid History Modal */}
      {historyPlayer && (
        <div className="modal-overlay" onClick={() => setHistoryPlayer(null)}>
          <div className="modal-card max-w-md w-full" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-4">
              <div className="text-left">
                <div className="text-xs text-accent font-bold uppercase tracking-widest">Complete Bid History</div>
                <div className="text-xl font-black text-white">{historyPlayer.name}</div>
                <div className="text-xs text-secondary">
                  {historyPlayer.role} · {historyPlayer.iplTeam} · {historyPlayer.country}
                </div>
              </div>
              <button
                type="button"
                className="squad-modal-close"
                onClick={() => setHistoryPlayer(null)}
              >
                ✕
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto text-left">
              {historyPlayer.bidHistory.map((b, i) => (
                <div key={i} className="flex justify-between items-center py-2 px-2 border-b border-white/10 text-xs">
                  <div>
                    <strong className="text-white">{b.teamName}</strong>
                    {b.ownerName && <span className="text-secondary"> ({b.ownerName})</span>}
                    {b.round === 'unsold' && <span className="mini-tag mini-tag--purple ml-1">RE</span>}
                  </div>
                  <div className="text-right">
                    <span className="text-accent font-black">{formatINR(b.amount)}</span>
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
