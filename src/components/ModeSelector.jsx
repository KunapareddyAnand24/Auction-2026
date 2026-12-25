import React, { Component } from 'react';

const FANTASY_RULES = [
  {
    category: 'BATTING',
    color: '#D4AF55',
    rules: [
      { label: 'Run', points: '+1' },
      { label: 'Boundary (4)', points: '+1' },
      { label: 'Six', points: '+2' },
      { label: 'Half-century (50 runs)', points: '+8' },
      { label: 'Century (100 runs)', points: '+16' },
      { label: 'Duck (batsman out for 0)', points: '-2' },
      { label: 'Strike Rate < 70 (min 10 balls)', points: '-6', sub: true },
      { label: 'Strike Rate 70–99.9', points: '-4', sub: true },
      { label: 'Strike Rate 100–129.9', points: '0', sub: true },
      { label: 'Strike Rate 130–149.9', points: '+2', sub: true },
      { label: 'Strike Rate 150–170', points: '+4', sub: true },
      { label: 'Strike Rate > 170', points: '+6', sub: true },
    ]
  },
  {
    category: 'BOWLING',
    color: '#5A9BD5',
    rules: [
      { label: 'Wicket (excl. run-out)', points: '+20' },
      { label: 'Maiden Over', points: '+12' },
      { label: 'Wide', points: '-2' },
      { label: 'No Ball', points: '-2' },
      { label: '3 Wickets Bonus', points: '+4' },
      { label: '4 Wickets Bonus', points: '+8' },
      { label: '5+ Wickets Bonus', points: '+16' },
      { label: 'Economy < 5', points: '+6', sub: true },
      { label: 'Economy 5–5.99', points: '+4', sub: true },
      { label: 'Economy 6–7', points: '+2', sub: true },
      { label: 'Economy 7–10', points: '0', sub: true },
      { label: 'Economy 10–11', points: '-2', sub: true },
      { label: 'Economy 11.01–12', points: '-4', sub: true },
      { label: 'Economy > 12', points: '-6', sub: true },
    ]
  },
  {
    category: 'FIELDING',
    color: '#20B982',
    rules: [
      { label: 'Catch', points: '+8' },
      { label: '3+ Catches Bonus', points: '+4' },
      { label: 'Run Out', points: '+6' },
      { label: 'Stumping', points: '+6' },
    ]
  },
];

const AUCTION_RULES = [
  {
    num: '1',
    color: '#d4af37',
    title: 'Squad & Purse',
    desc: 'Room Creator selects initial purse (₹100 / ₹120 / ₹150 Cr) and max squad (15 / 18 / 20 / 25 players). Minimum compulsory squad is always 15 players.',
  },
  {
    num: '2',
    color: '#4fc3f7',
    title: 'Bidding & 15s Timer',
    desc: 'Each player gets a 15-second server-authoritative countdown. Every valid bid (+₹25L, +₹50L, or +₹1Cr) resets the timer to 15 seconds.',
  },
  {
    num: '3',
    color: '#22c55e',
    title: 'Permanent List & Unsold Re-Auction',
    desc: 'All 205 permanent Marquee players (₹25L base price) are auctioned by set. Once complete, eligible teams enter a separate Unsold Players Re-Auction.',
  },
  {
    num: '4',
    color: '#D4AF55',
    title: 'Squad Confirmation',
    desc: 'Once the main and unsold re-auction rounds finish, the administrator confirms all final squads to lock the session.',
  },
  {
    num: '5',
    color: '#f97316',
    title: 'Automatic Fantasy Scoring',
    desc: 'After the Unsold Players Auction ends, Fantasy Scores are calculated automatically from stored player stats across both Sold and Re-Auctioned players.',
  },
  {
    num: '6',
    color: '#ec4899',
    title: 'Leaderboard & Excel Reports',
    desc: 'Teams are ranked highest to lowest on the Fantasy Leaderboard. Every owner can download their Excel (.xlsx) report, and Admins can export all teams.',
  },
];

class ModeSelector extends Component {
  render() {
    const { setView, setGameMode, onContinueGame, hasActiveSession } = this.props;

    const modes = [
      {
        key: 'computer',
        title: 'VS Computer',
        desc: 'Challenge the AI opponent in a solo auction and assemble a balanced franchise squad.',
        badge: 'Solo Mode',
        badgeClass: 'mode-card-badge--solo',
      },
      {
        key: 'multiplayer',
        title: 'Multiplayer Room',
        desc: 'Create or join a private auction room across devices with live bidding, stats, and spectator mode.',
        badge: 'Real-Time',
        badgeClass: 'mode-card-badge--multi',
      },
      {
        key: 'quick',
        title: 'Quick Auction',
        desc: 'Start an instant two-team simulation with default settings and no room configuration.',
        badge: 'Instant',
        badgeClass: 'mode-card-badge--quick',
      },
    ];

    const handleSelect = (key) => {
      if (setGameMode) setGameMode(key);
      if (key === 'computer') {
        setView('computerAuction');
      } else if (key === 'multiplayer') {
        setView('room');
      } else if (key === 'quick') {
        setView('quickAuction');
      }
    };

    return (
      <div className="animate-fade-in" style={{ paddingBottom: '4rem' }}>
        {/* ── Mode Selection ── */}
        <div className="container flex flex-col justify-center items-center pt-8 md:pt-16 min-h-[60vh] md:min-h-[80vh]">
          {/* Top Scroll hint as requested */}
          <div style={{ marginBottom: '2rem', textAlign: 'center', opacity: 0.7 }} className="animate-fade-in">
            <div style={{ fontSize: '0.75rem', letterSpacing: '0.2em', textTransform: 'uppercase', color: '#d4af37', fontWeight: 'bold', marginBottom: '8px' }}>Essential Info</div>
            <div style={{ fontSize: '0.85rem', letterSpacing: '0.1em', textTransform: 'uppercase', color: '#888', display: 'flex', alignItems: 'center', gap: '8px', justifyContent: 'center' }}>
              SCROLL FOR RULES & POINTS <span style={{ animation: 'bounce 1.5s infinite' }}>↓</span>
            </div>
          </div>

          <h1 className="gradient-text text-5xl mb-4 font-black tracking-tight text-center">
            CHOOSE YOUR MODE
          </h1>
          <p className="text-secondary mb-12 text-lg text-center" style={{ maxWidth: '500px' }}>
            Pick how you want to play the APL Auction 2026
          </p>

          <div className="mode-grid">
            {modes.map((mode) => (
              <div
                key={mode.key}
                className="mode-card"
                onClick={() => handleSelect(mode.key)}
              >
                <div className="mode-card-title">{mode.title}</div>
                <div className="mode-card-desc">{mode.desc}</div>
                <span className={`mode-card-badge ${mode.badgeClass}`}>
                  {mode.badge}
                </span>
              </div>
            ))}

            {/* Continue Game Card */}
            <div
              className={`mode-card continue-game-card ${hasActiveSession ? '' : 'continue-game-card--disabled'}`}
              onClick={() => {
                if (hasActiveSession && onContinueGame) {
                  onContinueGame();
                } else if (!hasActiveSession) {
                  alert('No active game session found. Start a new game first.');
                }
              }}
            >
              <div className="mode-card-title">Continue Session</div>
              <div className="mode-card-desc">
                {hasActiveSession
                  ? 'Rejoin your ongoing auction room and resume with live server synchronization.'
                  : 'No active session detected. Start a new auction to enable resume.'}
              </div>
              <span className={`mode-card-badge mode-card-badge--continue ${hasActiveSession ? '' : 'mode-card-badge--inactive'}`}>
                {hasActiveSession ? 'Session Active' : 'No Session'}
              </span>
            </div>
          </div>

        </div>

        {/* ── Rules & Instructions Section ── */}
        <div className="border-t border-glass-border py-8 px-4 md:py-16 md:px-0 bg-dark/30">
          <div className="container" style={{ maxWidth: '900px' }}>

            {/* Auction Rules */}
            <div style={{ marginBottom: '4rem' }}>
              <h2 className="text-2xl font-extrabold text-center mb-8 uppercase tracking-wider text-primary">
                Auction Rules
              </h2>
              <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
                {AUCTION_RULES.map(rule => (
                  <div key={rule.num} className="glass p-5" style={{ borderLeft: `3px solid ${rule.color}`, borderRadius: '12px' }}>
                    <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
                      <div style={{
                        width: '36px', height: '36px', borderRadius: '50%', display: 'flex', alignItems: 'center',
                        justifyContent: 'center', fontWeight: 900, fontSize: '1rem', flexShrink: 0,
                        background: rule.color + '22', color: rule.color, border: `2px solid ${rule.color}44`
                      }}>
                        {rule.num}
                      </div>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '1rem', color: '#fff', marginBottom: '4px' }}>{rule.title}</div>
                        <div style={{ fontSize: '0.82rem', color: '#aaa', lineHeight: 1.5 }}>{rule.desc}</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Fantasy Points Tables */}
            <div>
              <h2 className="text-2xl font-extrabold text-center mb-2 uppercase tracking-wider text-primary">
                Fantasy Scoring System
              </h2>
              <p style={{ textAlign: 'center', color: '#888', fontSize: '0.85rem', marginBottom: '2rem' }}>
                After the auction, select your Playing XI &amp; 1 Impact Player. Points are calculated from career stats to determine the winner.
              </p>

              <div style={{ display: 'grid', gap: '1.5rem', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
                {FANTASY_RULES.map(cat => (
                  <div key={cat.category} className="glass p-5" style={{ borderTop: `3px solid ${cat.color}`, borderRadius: '12px' }}>
                    <div className="flex items-center gap-2 mb-4">
                      <span className="font-extrabold text-sm tracking-widest uppercase" style={{ color: cat.color }}>{cat.category}</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {cat.rules.map((r, i) => (
                        <div key={i} style={{
                          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                          padding: r.sub ? '3px 0 3px 16px' : '4px 0',
                          borderBottom: '1px solid rgba(255,255,255,0.05)',
                          opacity: r.sub ? 0.85 : 1,
                        }}>
                          <span style={{ fontSize: '0.8rem', color: r.sub ? '#999' : '#ccc' }}>
                            {r.sub ? '↳ ' : ''}{r.label}
                          </span>
                          <span style={{
                            fontWeight: 700, fontSize: '0.85rem',
                            color: r.points.startsWith('+') ? '#22c55e' : r.points.startsWith('-') ? '#ef4444' : '#888'
                          }}>
                            {r.points}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Bottom CTA */}
            <div style={{ textAlign: 'center', marginTop: '3rem' }}>
              <button
                className="btn btn-primary px-10 py-4 text-lg"
                onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              >
                ↑ Back to Top — Choose Your Mode
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}

export default ModeSelector;
