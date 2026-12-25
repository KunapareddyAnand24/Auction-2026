import React, { useEffect, useRef, useState } from 'react';
import { ref, onValue, push, remove, update, serverTimestamp, query, limitToLast } from 'firebase/database';
import { db } from '../firebase';
import { toArray } from '../utils/auctionHelpers';

const REACTION_LABELS = ['Agree', 'High', 'Bold', 'Note'];

export default function LiveChatPanel({
  roomCode,
  senderName,
  currentUserUid,
  isHost = false,
  isSpectator = false,
  participants = [],
  activityLog = [],
}) {
  const [activeTab, setActiveTab] = useState('chat');
  const [messages, setMessages] = useState([]);
  const [mutedUsers, setMutedUsers] = useState({});
  const [reports, setReports] = useState([]);
  const [blockedUids, setBlockedUids] = useState(() => {
    try {
      const saved = localStorage.getItem('apl_blocked_users');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  const messagesEndRef = useRef(null);

  const myKey = currentUserUid || senderName || 'guest';

  useEffect(() => {
    if (!db || !roomCode) return;
    const chatRef = query(ref(db, `rooms/${roomCode}/chat`), limitToLast(60));
    const mutedRef = ref(db, `rooms/${roomCode}/mutedUsers`);
    const reportsRef = ref(db, `rooms/${roomCode}/chatReports`);

    const unsubChat = onValue(chatRef, (snap) => {
      const val = snap.val();
      const list = val
        ? Object.entries(val)
            .map(([id, m]) => ({ id, ...m }))
            .sort((a, b) => (a.ts || 0) - (b.ts || 0))
        : [];
      setMessages(list);
    });

    const unsubMuted = onValue(mutedRef, (snap) => setMutedUsers(snap.val() || {}));

    const unsubReports = onValue(reportsRef, (snap) => {
      const val = snap.val();
      const list = val
        ? Object.entries(val)
            .map(([id, r]) => ({ id, ...r }))
            .sort((a, b) => (b.ts || 0) - (a.ts || 0))
        : [];
      setReports(list);
    });

    return () => {
      unsubChat();
      unsubMuted();
      unsubReports();
    };
  }, [roomCode]);

  useEffect(() => {
    if (activeTab === 'chat' && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, activeTab]);

  const showNotice = (txt) => {
    setNotice(txt);
    setTimeout(() => setNotice(''), 2500);
  };

  const isMuted = !!mutedUsers[myKey];

  const handleSend = async () => {
    if (!message.trim() || !db || !roomCode) return;
    if (isMuted && !isHost) {
      showNotice('You have been muted by the administrator.');
      return;
    }
    try {
      await push(ref(db, `rooms/${roomCode}/chat`), {
        sender: senderName || 'Viewer',
        senderKey: myKey,
        senderUid: currentUserUid || null,
        role: isHost ? 'ADMIN' : isSpectator ? 'SPECTATOR' : 'OWNER',
        text: message.trim(),
        ts: serverTimestamp(),
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        reactions: {},
      });
      setMessage('');
    } catch (err) {
      console.error('Send message failed:', err);
      showNotice('Message could not be sent.');
    }
  };

  const handleToggleReaction = async (msg, label) => {
    if (!db || !roomCode) return;
    const reactorKey = myKey.replace(/[.#$/[\]]/g, '_');
    const existing = msg.reactions?.[label]?.[reactorKey];
    const reactionRef = ref(db, `rooms/${roomCode}/chat/${msg.id}/reactions/${label}/${reactorKey}`);
    try {
      if (existing) {
        await remove(reactionRef);
      } else {
        await update(ref(db, `rooms/${roomCode}/chat/${msg.id}/reactions/${label}`), {
          [reactorKey]: senderName || 'User',
        });
      }
    } catch (err) {
      console.error('Reaction error:', err);
    }
  };

  const handleDeleteMessage = async (msgId) => {
    if (!isHost || !db || !roomCode) return;
    await remove(ref(db, `rooms/${roomCode}/chat/${msgId}`));
    showNotice('Message removed.');
  };

  const handleToggleMute = async (targetKey, targetName) => {
    if (!isHost || !db || !roomCode || !targetKey) return;
    const safeKey = String(targetKey).replace(/[.#$/[\]]/g, '_');
    if (mutedUsers[safeKey]) {
      await remove(ref(db, `rooms/${roomCode}/mutedUsers/${safeKey}`));
      showNotice(`Unmuted ${targetName}`);
    } else {
      await update(ref(db, `rooms/${roomCode}/mutedUsers`), {
        [safeKey]: { name: targetName, mutedAt: serverTimestamp() },
      });
      showNotice(`Muted ${targetName}`);
    }
  };

  const handleReportMessage = async (msg) => {
    if (!db || !roomCode) return;
    await push(ref(db, `rooms/${roomCode}/chatReports`), {
      messageId: msg.id,
      text: msg.text,
      reportedUser: msg.sender,
      reportedKey: msg.senderKey || msg.sender,
      reportedBy: senderName || 'User',
      ts: serverTimestamp(),
    });
    showNotice('Message reported.');
  };

  const handleToggleBlock = (targetKey, targetName) => {
    if (!targetKey || targetKey === myKey) return;
    setBlockedUids((prev) => {
      const exists = prev.includes(targetKey);
      const next = exists ? prev.filter((k) => k !== targetKey) : [...prev, targetKey];
      try {
        localStorage.setItem('apl_blocked_users', JSON.stringify(next));
      } catch {
        // ignore
      }
      showNotice(exists ? `Unblocked ${targetName}` : `Blocked ${targetName}`);
      return next;
    });
  };

  const handleDismissReport = async (reportId) => {
    if (!isHost || !db || !roomCode) return;
    await remove(ref(db, `rooms/${roomCode}/chatReports/${reportId}`));
  };

  const sortedActivity = toArray(activityLog).sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 40);
  const visibleMessages = messages.filter((m) => !blockedUids.includes(m.senderKey || m.sender));

  const activityColor = (type) => {
    if (type === 'sold') return '#20B982';
    if (type === 'unsold') return '#E05252';
    if (type === 'bid') return '#D4AF55';
    return '#A3AAB8';
  };

  return (
    <div className="chat-panel live-chat-upgraded">
      <div className="chat-tabs-bar">
        <button type="button" className={`chat-tab-btn ${activeTab === 'chat' ? 'active' : ''}`} onClick={() => setActiveTab('chat')}>
          Chat
        </button>
        <button type="button" className={`chat-tab-btn ${activeTab === 'activity' ? 'active' : ''}`} onClick={() => setActiveTab('activity')}>
          Activity
        </button>
        <button type="button" className={`chat-tab-btn ${activeTab === 'online' ? 'active' : ''}`} onClick={() => setActiveTab('online')}>
          Online ({participants.length})
        </button>
      </div>

      {notice && <div className="chat-notice-toast">{notice}</div>}

      {activeTab === 'chat' && (
        <>
          <div className="chat-messages">
            {visibleMessages.length === 0 && (
              <div className="chat-empty">No messages yet.</div>
            )}
            {visibleMessages.map((m) => {
              const isMe = (m.senderKey || m.sender) === myKey;
              const safeSenderKey = String(m.senderKey || m.sender).replace(/[.#$/[\]]/g, '_');
              const senderIsMuted = !!mutedUsers[safeSenderKey];

              return (
                <div key={m.id} className={`chat-bubble ${isMe ? 'chat-bubble--me' : 'chat-bubble--other'}`}>
                  <div className="flex justify-between items-center gap-2 mb-0.5">
                    <div className="chat-sender flex items-center gap-1.5">
                      <span>{m.sender}</span>
                      {m.role === 'ADMIN' && <span className="t-pill t-pill--gold" style={{ padding: '1px 5px', fontSize: '0.55rem' }}>Host</span>}
                      {m.role === 'SPECTATOR' && <span className="t-pill t-pill--neutral" style={{ padding: '1px 5px', fontSize: '0.55rem' }}>Spec</span>}
                      {senderIsMuted && <span className="t-pill t-pill--danger" style={{ padding: '1px 5px', fontSize: '0.55rem' }}>Muted</span>}
                    </div>
                    <span className="chat-time">{m.time}</span>
                  </div>
                  <div className="chat-text">{m.text}</div>

                  <div className="chat-reactions-row">
                    {REACTION_LABELS.map((lbl) => {
                      const count = m.reactions?.[lbl] ? Object.keys(m.reactions[lbl]).length : 0;
                      const myReactor = myKey.replace(/[.#$/[\]]/g, '_');
                      const reacted = !!m.reactions?.[lbl]?.[myReactor];
                      return (
                        <button
                          key={lbl}
                          type="button"
                          className={`reaction-pill ${reacted ? 'active' : ''}`}
                          onClick={() => handleToggleReaction(m, lbl)}
                        >
                          {lbl}{count > 0 ? ` ${count}` : ''}
                        </button>
                      );
                    })}
                  </div>

                  {!isMe && (
                    <div className="chat-msg-actions">
                      <button type="button" className="chat-micro-btn" onClick={() => handleReportMessage(m)}>Report</button>
                      <button type="button" className="chat-micro-btn" onClick={() => handleToggleBlock(m.senderKey || m.sender, m.sender)}>Block</button>
                      {isHost && (
                        <>
                          <button type="button" className="chat-micro-btn text-accent" onClick={() => handleToggleMute(m.senderKey || m.sender, m.sender)}>
                            {senderIsMuted ? 'Unmute' : 'Mute'}
                          </button>
                          <button type="button" className="chat-micro-btn text-danger" onClick={() => handleDeleteMessage(m.id)}>Delete</button>
                        </>
                      )}
                    </div>
                  )}
                  {isMe && isHost && (
                    <div className="chat-msg-actions">
                      <button type="button" className="chat-micro-btn text-danger" onClick={() => handleDeleteMessage(m.id)}>Delete</button>
                    </div>
                  )}
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          <div className="chat-input-row">
            <input
              className="chat-input"
              placeholder={isMuted && !isHost ? 'Muted by admin' : 'Enter message...'}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              maxLength={220}
              disabled={isMuted && !isHost}
            />
            <button type="button" className="chat-send-btn" onClick={handleSend} disabled={!message.trim() || (isMuted && !isHost)} style={{ width: 'auto', padding: '0 12px', fontSize: '0.68rem', letterSpacing: '0.06em' }}>
              SEND
            </button>
          </div>
        </>
      )}

      {activeTab === 'activity' && (
        <div className="chat-messages">
          {sortedActivity.length === 0 ? (
            <div className="chat-empty">No activity recorded yet.</div>
          ) : (
            sortedActivity.map((act, i) => (
              <div key={i} className="activity-feed-item" style={{ borderLeftColor: activityColor(act.type) }}>
                <div className="text-xs text-primary">{act.message}</div>
                <div className="text-[10px] text-secondary mt-0.5">{act.time}</div>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === 'online' && (
        <div className="chat-messages">
          {participants.length === 0 ? (
            <div className="chat-empty">No active connections.</div>
          ) : (
            participants.map((p) => {
              const safeKey = String(p.uid || p.name || '').replace(/[.#$/[\]]/g, '_');
              const pMuted = !!mutedUsers[safeKey];
              return (
                <div key={p.sessionId || p.name} className="online-user-row">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="t-status-dot t-status-dot--live" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-primary truncate">{p.teamName || p.name}</div>
                      <div className="text-[10px] text-secondary truncate">
                        {p.name} · {p.isHost ? 'Admin' : p.isSpectator ? 'Spectator' : 'Owner'}
                      </div>
                    </div>
                  </div>
                  {isHost && !p.isHost && (
                    <button type="button" className="chat-micro-btn text-accent" onClick={() => handleToggleMute(p.uid || p.name, p.name)}>
                      {pMuted ? 'Unmute' : 'Mute'}
                    </button>
                  )}
                </div>
              );
            })
          )}

          {blockedUids.length > 0 && (
            <div className="mt-3 pt-2 border-t border-white/10">
              <button
                type="button"
                className="chat-micro-btn text-accent"
                onClick={() => {
                  setBlockedUids([]);
                  try { localStorage.removeItem('apl_blocked_users'); } catch { /* ignore */ }
                }}
              >
                Unblock All ({blockedUids.length})
              </button>
            </div>
          )}

          {isHost && reports.length > 0 && (
            <div className="mt-4 pt-2 border-t border-white/10">
              <div className="text-[10px] uppercase tracking-widest text-danger font-bold mb-2">
                Reports ({reports.length})
              </div>
              {reports.map((r) => (
                <div key={r.id} className="report-card">
                  <div className="text-[11px] font-bold text-primary">{r.reportedUser}</div>
                  <div className="text-[11px] text-secondary">"{r.text}"</div>
                  <div className="flex justify-between items-center mt-1">
                    <span className="text-[9px] text-secondary">by {r.reportedBy}</span>
                    <button type="button" className="chat-micro-btn text-danger" onClick={() => handleDismissReport(r.id)}>
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
