import React, { useState } from 'react';
import {
  MIN_COMPULSORY_SQUAD_SIZE,
  MAX_SQUAD_OPTIONS,
  PURSE_OPTIONS_CR,
} from '../utils/auctionHelpers';

export default function RoomConfigPanel({
  config,
  canEdit = false,
  isLocked = false,
  onSave = null,
  onChangeDraft = null,
  saving = false,
  savedNotice = '',
  mode = 'live', // 'create' | 'live'
}) {
  const [draft, setDraft] = useState(null);
  const initialPurse = draft?.initialPurse ?? config?.initialPurse ?? 100;
  const maxSquadSize = draft?.maxSquadSize ?? config?.maxSquadSize ?? 18;

  const editable = Boolean(canEdit && !isLocked);

  const selectPurse = (val) => {
    if (!editable) return;
    const next = { initialPurse: val, maxSquadSize, minSquadSize: MIN_COMPULSORY_SQUAD_SIZE, currency: 'INR' };
    setDraft(next);
    if (onChangeDraft) onChangeDraft(next);
  };

  const selectMaxSquad = (val) => {
    if (!editable) return;
    const next = { initialPurse, maxSquadSize: val, minSquadSize: MIN_COMPULSORY_SQUAD_SIZE, currency: 'INR' };
    setDraft(next);
    if (onChangeDraft) onChangeDraft(next);
  };

  const handleSave = () => {
    if (!editable || !onSave) return;
    onSave({
      initialPurse,
      maxSquadSize,
      minSquadSize: MIN_COMPULSORY_SQUAD_SIZE,
      currency: 'INR',
    });
    setDraft(null);
  };

  const hasChanges =
    Number(initialPurse) !== Number(config?.initialPurse) ||
    Number(maxSquadSize) !== Number(config?.maxSquadSize);

  return (
    <div className="t-card t-panel-enter">
      <div className="t-card-header">
        <div>
          <span className="t-card-title">Auction Room Configuration</span>
          <div className="text-[11px] text-secondary mt-0.5">
            {isLocked
              ? 'Configuration is locked because the main auction has started.'
              : canEdit
                ? 'Super Administrator access — changes apply to every participating team.'
                : 'Read-only view — only the Room Creator can modify settings before launch.'}
          </div>
        </div>
        <span className={`t-pill ${isLocked ? 't-pill--danger' : canEdit ? 't-pill--gold' : 't-pill--neutral'}`}>
          {isLocked ? 'Locked' : canEdit ? 'Editable' : 'View Only'}
        </span>
      </div>

      <div className="t-card-body flex flex-col gap-5">
        {/* SECTION 1: AUCTION BUDGET */}
        <div>
          <div className="t-mini-stat-label mb-2">Section 1 — Auction Budget (Per Team)</div>
          <div className="grid grid-cols-3 gap-2">
            {PURSE_OPTIONS_CR.map((amt) => {
              const active = Number(initialPurse) === amt;
              return (
                <button
                  key={amt}
                  type="button"
                  disabled={!editable}
                  onClick={() => selectPurse(amt)}
                  style={{
                    padding: '14px 10px',
                    borderRadius: '7px',
                    border: `1px solid ${active ? '#D4AF55' : '#293142'}`,
                    background: active ? 'rgba(212, 175, 85, 0.14)' : '#10141D',
                    color: active ? '#D4AF55' : '#F5F5F5',
                    cursor: editable ? 'pointer' : 'not-allowed',
                    opacity: !editable && !active ? 0.5 : 1,
                    transition: 'all 0.15s ease',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontFamily: 'Manrope, sans-serif', fontWeight: 800, fontSize: '1.15rem' }}>
                    ₹{amt} Cr
                  </div>
                  <div style={{ fontSize: '0.62rem', color: '#A3AAB8', textTransform: 'uppercase', letterSpacing: '0.08em', marginTop: '2px' }}>
                    ₹{amt} Crores
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* SECTION 2: SQUAD SIZE */}
        <div>
          <div className="t-mini-stat-label mb-2">Section 2 — Maximum Squad Size (Minimum Compulsory: {MIN_COMPULSORY_SQUAD_SIZE})</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {MAX_SQUAD_OPTIONS.map((size) => {
              const active = Number(maxSquadSize) === size;
              return (
                <button
                  key={size}
                  type="button"
                  disabled={!editable}
                  onClick={() => selectMaxSquad(size)}
                  style={{
                    padding: '12px 10px',
                    borderRadius: '7px',
                    border: `1px solid ${active ? '#D4AF55' : '#293142'}`,
                    background: active ? 'rgba(212, 175, 85, 0.14)' : '#10141D',
                    color: active ? '#D4AF55' : '#F5F5F5',
                    cursor: editable ? 'pointer' : 'not-allowed',
                    opacity: !editable && !active ? 0.5 : 1,
                    transition: 'all 0.15s ease',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontFamily: 'Manrope, sans-serif', fontWeight: 800, fontSize: '1.1rem' }}>
                    {size}
                  </div>
                  <div style={{ fontSize: '0.62rem', color: '#A3AAB8', textTransform: 'uppercase', letterSpacing: '0.08em', marginTop: '2px' }}>
                    Players
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* SECTION 3: RULES SUMMARY */}
        <div
          style={{
            background: '#10141D',
            border: '1px solid #293142',
            borderRadius: '8px',
            padding: '14px',
          }}
        >
          <div className="t-mini-stat-label mb-3">Section 3 — Rules Summary</div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-secondary">Minimum Compulsory Squad</div>
              <div className="font-bold text-primary mt-0.5">{MIN_COMPULSORY_SQUAD_SIZE} players</div>
            </div>
            <div>
              <div className="text-secondary">Maximum Squad Size</div>
              <div className="font-bold text-accent mt-0.5">{maxSquadSize} players</div>
            </div>
            <div>
              <div className="text-secondary">Initial Team Purse</div>
              <div className="font-bold text-accent mt-0.5">₹{initialPurse} Crores</div>
            </div>
            <div>
              <div className="text-secondary">Auction Currency</div>
              <div className="font-bold text-primary mt-0.5">Indian Rupees (INR)</div>
            </div>
          </div>
        </div>

        {savedNotice && (
          <div className="t-pill t-pill--live w-full justify-center" style={{ padding: '8px 12px' }}>
            {savedNotice}
          </div>
        )}

        {mode === 'live' && editable && onSave && (
          <button
            type="button"
            className="btn btn-primary w-full"
            disabled={saving || (!hasChanges && !savedNotice)}
            onClick={handleSave}
          >
            {saving ? 'Saving Configuration...' : 'Save Configuration'}
          </button>
        )}
      </div>
    </div>
  );
}
