import React, { Component } from 'react';
import './App.css';
import playersData from './data/playersData';
import RoomPage from './components/RoomPage';
import AuctionDashboard from './components/AuctionDashboard';
import ResultsPage from './components/ResultsPage';
import ModeSelector from './components/ModeSelector';
import ComputerAuction from './components/ComputerAuction';
import UnsoldAuction from './components/UnsoldAuction';
import UserProfile from './components/UserProfile';
import GameRules from './components/GameRules';
import AdminDashboard from './components/AdminDashboard';
import { ref, onValue, get } from 'firebase/database';
import { db, auth, firestore } from './firebase';
import emailjs from '@emailjs/browser';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut,
  signInWithPopup,
  GoogleAuthProvider,
} from 'firebase/auth';
import { doc, setDoc, getDoc } from 'firebase/firestore';

class LandingPage extends Component {
  render() {
    return (
      <div className="container h-80vh flex flex-col justify-center items-center text-center">
        <div className="animate-slide-up">
          <h1 className="gradient-text text-6xl mb-4 font-black tracking-tight">APL AUCTION 2026</h1>
        </div>
        <div className="animate-slide-up stagger-2">
          <p className="text-secondary mb-12 max-w-lg text-lg" style={{ lineHeight: '1.7' }}>
            Step into the shoes of a franchise owner. Join the same lobby with friends across different devices and build your dream team.
          </p>
        </div>
        <div className="animate-pop-in stagger-4">
          <button className="btn btn-primary px-10 py-4 text-lg hover-lift animate-glow" onClick={() => this.props.setView('login')}>Enter Arena</button>
        </div>
      </div>
    );
  }
}

class LoginPage extends Component {
  state = {
    isLogin: true,
    email: '',
    password: '',
    username: '',
    error: '',
    loading: false,
    signupSuccess: false,
    otpSent: false,
    userOtpInput: '',
    generatedOtp: '',
    resendTimer: 30,
    canResend: false,
  };

  resendInterval = null;

  componentWillUnmount() {
    if (this.resendInterval) clearInterval(this.resendInterval);
  }

  startResendTimer = () => {
    if (this.resendInterval) clearInterval(this.resendInterval);
    this.setState({ resendTimer: 30, canResend: false });
    this.resendInterval = setInterval(() => {
      this.setState(prevState => {
        if (prevState.resendTimer <= 1) {
          clearInterval(this.resendInterval);
          return { resendTimer: 0, canResend: true };
        }
        return { resendTimer: prevState.resendTimer - 1 };
      });
    }, 1000);
  };

  handleResendOTP = async () => {
    const { email, username } = this.state;
    this.setState({ loading: true, error: '' });

    const newOtp = email === 'admin@aplauction.com' ? '123456' : Math.floor(100000 + Math.random() * 900000).toString();
    this.setState({ generatedOtp: newOtp });

    // Bypass actual email sending for admin
    if (email === 'admin@aplauction.com') {
      this.setState({ loading: false });
      this.startResendTimer();
      return;
    }

    const SERVICE_ID = "Auction";
    const TEMPLATE_ID = "template_jbushsq";
    const PUBLIC_KEY = "dZkHbznBmubYoRBoy";

    const templateParams = {
      to_email: email,
      passcode: newOtp,
      time: new Date().toLocaleTimeString(),
      to_name: username,
    };

    try {
      console.log("Resending OTP...", templateParams);
      const response = await emailjs.send(SERVICE_ID, TEMPLATE_ID, templateParams, PUBLIC_KEY);
      console.log("EmailJS Resend Success:", response.status, response.text);
      this.startResendTimer();
    } catch (emailErr) {
      console.error("EmailJS Resend Error:", emailErr);
      this.setState({ error: `Resend Error: ${emailErr?.text || emailErr?.message}` });
    } finally {
      this.setState({ loading: false });
    }
  };

  handleAuthAction = async () => {
    const { isLogin, email, password, username } = this.state;
    this.setState({ error: '', loading: true });

    try {
      if (isLogin) {
        if (!email.trim() || !password.trim()) {
          throw new Error("Email and password cannot be empty.");
        }
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        if (!email.trim() || !password.trim() || !username.trim()) {
          throw new Error("All fields are required.");
        }

        // Step 1: Generate and send OTP for SIGNUP
        const otp = email === 'admin@aplauction.com' ? '123456' : Math.floor(100000 + Math.random() * 900000).toString();
        this.setState({ generatedOtp: otp, loading: true });
        console.log("Current email:", email, "Is Admin:", email === 'admin@aplauction.com');

        // Bypass actual email sending for the admin demo account
        if (email === 'admin@aplauction.com') {
          console.log("Admin bypass triggered. Code is 123456");
          this.setState({ otpSent: true, loading: false });
          return;
        }

        // EmailJS Configuration
        const SERVICE_ID = "Auction"; 
        const TEMPLATE_ID = "template_jbushsq";
        const PUBLIC_KEY = "dZkHbznBmubYoRBoy";

        const templateParams = {
          to_email: email,
          passcode: otp,    // Matching user's template variable
          time: new Date().toLocaleTimeString(), // For the {{time}} variable
          to_name: username,
        };

        try {
          console.log("Sending Initial OTP...", templateParams);
          const response = await emailjs.send(SERVICE_ID, TEMPLATE_ID, templateParams, PUBLIC_KEY);
          console.log("EmailJS Initial Success:", response.status, response.text);
          this.setState({ otpSent: true });
          this.startResendTimer();
        } catch (emailErr) {
          console.error("EmailJS Error:", emailErr);
          const errorMsg = emailErr?.text || emailErr?.message || "Check your EmailJS credentials";
          this.setState({ error: `Email Error: ${errorMsg}` });
        }
      }
    } catch (err) {
      this.setState({ error: err.message });
    } finally {
      this.setState({ loading: false });
    }
  };

  handleVerifyOTP = async () => {
    const { userOtpInput, generatedOtp, email, password, username } = this.state;
    if (userOtpInput === generatedOtp) {
      this.setState({ loading: true, error: '' });
      try {
        // Finalize Signup
        const userCredential = await createUserWithEmailAndPassword(auth, email, password);
        await updateProfile(userCredential.user, { displayName: username });
        await signOut(auth);
        this.setState({ 
          signupSuccess: true, 
          otpSent: false, 
          isLogin: true, 
          password: '',
          generatedOtp: '',
          userOtpInput: ''
        });
      } catch (err) {
        this.setState({ error: err.message, otpSent: false });
      } finally {
        this.setState({ loading: false });
      }
    } else {
      this.setState({ error: "Invalid OTP code. Please try again." });
    }
  };

  handleGoogleSignIn = async () => {
    this.setState({ error: '', loading: true });
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
    } catch (err) {
      console.error("Google Auth Error:", err);
      if (err.code === 'auth/popup-blocked' || err.code === 'auth/popup-closed-by-user') {
        this.setState({ error: 'Popup blocked or closed. Please allow popups or try again.' });
      } else {
        this.setState({ error: err.message });
      }
    } finally {
      this.setState({ loading: false });
    }
  };


  render() {
    const { isLogin, email, password, username, error, loading, signupSuccess, otpSent, userOtpInput, resendTimer, canResend } = this.state;

    if (otpSent) {
      return (
        <div className="container flex justify-center items-center h-80vh">
          <div className="glass p-12 w-full max-w-md text-center animate-slide-up hover-lift">
            <h2 className="gradient-text text-3xl font-black mb-4">VERIFY EMAIL</h2>
            <p className="text-secondary mb-8 text-sm">
              We've sent a 6-digit verification code to <br/>
              <strong className="text-white">{email}</strong>
            </p>
            
            {error && <div className="alert-error animate-pop-in">{error}</div>}

            <div className="mb-8">
              <input
                type="text"
                maxLength="6"
                placeholder="0 0 0 0 0 0"
                className="otp-input"
                value={userOtpInput}
                onChange={(e) => this.setState({ userOtpInput: e.target.value.replace(/\D/g, '') })}
              />
            </div>

            <div className="resend-container mb-8">
              {canResend ? (
                <button 
                  className="btn-resend hover-lift" 
                  onClick={this.handleResendOTP}
                  disabled={loading}
                >
                  Resend Code
                </button>
              ) : (
                <span className="timer-text">
                  Resend code in <strong className="text-accent">{resendTimer}s</strong>
                </span>
              )}
            </div>

            <button 
              className="btn btn-primary w-full py-4 text-lg mb-4 hover-lift"
              onClick={this.handleVerifyOTP}
              disabled={userOtpInput.length !== 6 || loading}
            >
              Verify OTP
            </button>
            <button className="btn-guest hover-lift" onClick={() => {
              if (this.resendInterval) clearInterval(this.resendInterval);
              this.setState({ otpSent: false });
            }}>
              Back to Sign Up
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="container flex justify-center items-center h-80vh">
        <div className="glass p-12 w-full max-w-md animate-slide-up hover-lift">
          {/* Signup Success */}
          {signupSuccess && (
            <div className="signup-success">
              ✅ Account created successfully! Please login with your credentials.
            </div>
          )}
          {/* Auth Tabs */}
          <div className="auth-tabs">
            <button
              className={`auth-tab ${isLogin ? 'auth-tab--active' : ''}`}
              onClick={() => this.setState({ isLogin: true, error: '' })}
              disabled={loading}
            >
              Login
            </button>
            <button
              className={`auth-tab ${!isLogin ? 'auth-tab--active' : ''}`}
              onClick={() => this.setState({ isLogin: false, error: '' })}
              disabled={loading}
            >
              Sign Up
            </button>
          </div>

          {error && <div className="alert-error">{error}</div>}

          {!isLogin && (
            <div className="mb-4 text-left">
              <label className="text-sm text-secondary mb-1 block">Manager Name</label>
              <input
                type="text"
                placeholder="e.g. Akash Ambani"
                value={username}
                onChange={(e) => this.setState({ username: e.target.value })}
                disabled={loading}
              />
            </div>
          )}

          <div className="mb-4 text-left">
            <label className="text-sm text-secondary mb-1 block">Email</label>
            <input
              type="email"
              placeholder="manager@franchise.com"
              value={email}
              onChange={(e) => this.setState({ email: e.target.value })}
              disabled={loading}
            />
          </div>

          <div className="mb-6 text-left">
            <label className="text-sm text-secondary mb-1 block">Password</label>
            <input
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => this.setState({ password: e.target.value })}
              disabled={loading}
            />
          </div>

          <button
            className="btn btn-primary w-full py-4 text-md font-bold mb-4"
            onClick={this.handleAuthAction}
            disabled={loading}
            style={{ opacity: loading ? 0.5 : 1 }}
          >
            {loading ? 'Processing...' : (isLogin ? 'Login to Franchise' : 'Create Account')}
          </button>

          <div className="auth-divider">or continue with</div>

          {/* Google Sign-In */}
          <button className="btn-google mb-3" onClick={this.handleGoogleSignIn} disabled={loading}>
            <svg viewBox="0 0 24 24">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
            </svg>
            Sign in with Google
          </button>


        </div>
      </div>
    );
  }
}

class App extends Component {
  constructor(props) {
    super(props);
    this.state = {
      view: 'landing',
      user: null,
      userUid: null,
      email: null,
      authLoading: true,
      roomCode: null,
      players: playersData,
      teams: [],
      myTeamId: null,
      isHost: false,
      isSpectator: false,
      pendingInviteCode: '',
      gameMode: null, // 'computer', 'multiplayer', 'quick'
      history: ['landing'],
      historyIndex: 0,
    };
    this.roomListener = null;
    this.authListener = null;

    // Session persistence key
    this.SESSION_KEY = 'apl_session';
    this.INVITE_KEY = 'apl_pending_invite';
  }

  componentDidMount() {
    // Capture shareable invite link ?room=CODE
    try {
      const params = new URLSearchParams(window.location.search);
      const inviteCode = (params.get('room') || '').trim().toUpperCase();
      if (inviteCode) {
        sessionStorage.setItem(this.INVITE_KEY, inviteCode);
        this.setState({ pendingInviteCode: inviteCode });
      } else {
        const storedInvite = sessionStorage.getItem(this.INVITE_KEY);
        if (storedInvite) {
          this.setState({ pendingInviteCode: storedInvite });
        }
      }
    } catch {
      // ignore URL parsing failure
    }

    if (auth) {
      this.authListener = onAuthStateChanged(auth, async (user) => {
        if (user) {
          this.setState({
            user: user.displayName || user.email || 'Guest Manager',
            userUid: user.uid || null,
            email: user.email,
            authLoading: false
          });

          // Sync user to Firestore so Admin can see them
          if (user.uid && user.email) {
            const userRef = doc(firestore, "users", user.uid);
            getDoc(userRef).then(docSnap => {
              if (!docSnap.exists()) {
                setDoc(userRef, {
                  uid: user.uid,
                  email: user.email,
                  username: user.displayName || 'Manager',
                  createdAt: new Date().toISOString(),
                }).catch(err => console.error("Error creating user doc", err));
              }
            }).catch(err => console.error("Error fetching user doc", err));
          }

          // If user arrived via invite link, open Join Room directly
          let inviteCode = '';
          try {
            inviteCode = sessionStorage.getItem(this.INVITE_KEY) || '';
          } catch {
            inviteCode = '';
          }
          if (inviteCode) {
            this.setState({ pendingInviteCode: inviteCode, view: 'room', gameMode: 'multiplayer' });
            return;
          }

          // Try to restore session from localStorage
          const restored = await this.tryRestoreSession();

          // Auto route to mode select if they were on landing or login and no session restored
          if (!restored && (this.state.view === 'landing' || this.state.view === 'login')) {
            this.setState({ view: 'modeSelect' });
          }
        } else {
          this.setState({
            user: null,
            userUid: null,
            email: null,
            authLoading: false
          });

          if (this.state.view !== 'landing' && this.state.view !== 'login') {
            this.setState({ view: 'landing' });
          }
        }
      });
    } else {
      this.setState({ authLoading: false });
    }
  }

  componentDidUpdate(prevProps, prevState) {
    if (this.state.roomCode && this.state.roomCode !== prevState.roomCode) {
      this.listenToRoom(this.state.roomCode);
      // Save session when room code is set
      setTimeout(() => this.saveSession(), 100);
    }
  }

  componentWillUnmount() {
    if (this.roomListener) this.roomListener();
    if (this.authListener) this.authListener();
  }

  listenToRoom = (code) => {
    if (!db) return;
    if (this.roomListener) this.roomListener();
    const roomRef = ref(db, `rooms/${code}`);
    this.roomListener = onValue(roomRef, (snapshot) => {
      const data = snapshot.val();
      if (data) {
        this.setState({ teams: data.teams || [] });
        
        // Use playersPool from room data if it exists (randomized at room creation)
        if (data.playersPool) {
          this.setState({ players: data.playersPool });
        } else if (data.maxPlayers) {
          // Fallback for legacy rooms
          this.setState({ players: playersData.slice(0, data.maxPlayers) });
        }

        // Auto-navigate based on room status (only advance when auction starts)
        if (data.status === 'active') {
          if (this.state.view === 'room' || this.state.view === 'rules') {
            this.setState({ view: 'auction' });
          }
        } else if (data.status === 'unsoldAuction') {
          if (this.state.view === 'auction' || this.state.view === 'room') {
            this.setState({ view: 'unsoldAuction' });
          }
        } else if (data.status === 'selection' || data.status === 'finished') {
          if (this.state.view === 'unsoldAuction' || this.state.view === 'auction' || this.state.view === 'selection') {
            this.setState({ view: 'results' });
            this.clearSession();
          }
        }
      }
    });
  };

  setView = (view) => {
    this.setState((prevState) => {
      if (prevState.view === view) return null;
      
      const newHistory = prevState.history.slice(0, prevState.historyIndex + 1);
      newHistory.push(view);
      return { 
        view, 
        history: newHistory,
        historyIndex: newHistory.length - 1
      };
    });
  };

  goBack = () => {
    if (this.state.historyIndex > 0) {
      const idx = this.state.historyIndex - 1;
      this.setState({ historyIndex: idx, view: this.state.history[idx] });
    }
  }

  goForward = () => {
    if (this.state.historyIndex < this.state.history.length - 1) {
      const idx = this.state.historyIndex + 1;
      this.setState({ historyIndex: idx, view: this.state.history[idx] });
    }
  }

  goHome = () => {
    this.setView(this.state.user ? 'modeSelect' : 'landing');
  }
  setUser = (user) => this.setState({ user });
  setRoomCode = (code) => this.setState({ roomCode: code });
  setTeams = (teams) => this.setState({ teams });
  setMyTeamId = (teamId) => this.setState({ myTeamId: teamId });
  setIsHost = (val) => this.setState({ isHost: val });
  setIsSpectator = (val) => this.setState({ isSpectator: !!val });
  setGameMode = (mode) => this.setState({ gameMode: mode });
  clearPendingInvite = () => {
    try {
      sessionStorage.removeItem(this.INVITE_KEY);
      if (window.location.search.includes('room=')) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    } catch {
      // ignore
    }
    this.setState({ pendingInviteCode: '' });
  };

  // --- Session Persistence ---
  saveSession = () => {
    const { roomCode, myTeamId, isHost, isSpectator, gameMode } = this.state;
    if (roomCode) {
      const session = { roomCode, myTeamId, isHost, isSpectator: !!isSpectator, gameMode, savedAt: Date.now() };
      try {
        localStorage.setItem(this.SESSION_KEY, JSON.stringify(session));
      } catch (e) {
        console.error('Failed to save session:', e);
      }
    }
  };

  clearSession = () => {
    try {
      localStorage.removeItem(this.SESSION_KEY);
      console.log('Session cleared');
    } catch (e) {
      console.error('Failed to clear session:', e);
    }
  };

  tryRestoreSession = async () => {
    try {
      const raw = localStorage.getItem(this.SESSION_KEY);
      if (!raw) return false;

      const session = JSON.parse(raw);
      if (!session.roomCode) return false;

      // Session expires after 6 hours
      if (Date.now() - session.savedAt > 6 * 60 * 60 * 1000) {
        this.clearSession();
        return false;
      }

      // Validate room still exists in Firebase
      if (!db) return false;
      const roomRef = ref(db, `rooms/${session.roomCode}`);
      const snapshot = await get(roomRef);
      if (!snapshot.exists()) {
        console.log('Room no longer exists, clearing session');
        this.clearSession();
        return false;
      }

      const roomData = snapshot.val();

      // Check if the room is already finished
      if (roomData.status === 'finished') {
        this.clearSession();
        return false;
      }

      // Validate user's team still exists (skip team check for spectators)
      const isSpectator = !!session.isSpectator;
      if (!isSpectator) {
        const teamExists = roomData.teams && roomData.teams.some(t => String(t.id) === String(session.myTeamId));
        if (!teamExists) {
          this.clearSession();
          return false;
        }
      }

      // Restore state
      this.setState({
        roomCode: session.roomCode,
        myTeamId: isSpectator ? null : session.myTeamId,
        isHost: !!session.isHost && !isSpectator,
        isSpectator,
        gameMode: session.gameMode || 'multiplayer',
        teams: roomData.teams || [],
      });

      // Navigate to appropriate view based on room status
      const status = roomData.status;
      if (status === 'active' || status === 'waiting') {
        this.setState({ view: 'auction' });
      } else if (status === 'unsoldAuction') {
        this.setState({ view: 'unsoldAuction' });
      } else if (status === 'selection' || status === 'finished') {
        this.setState({ view: 'results' });
      } else {
        this.setState({ view: 'auction' });
      }

      console.log('Session restored successfully');
      return true;
    } catch (e) {
      console.error('Failed to restore session:', e);
      this.clearSession();
      return false;
    }
  };

  handleContinueGame = async () => {
    const restored = await this.tryRestoreSession();
    if (!restored) {
      alert('No active game session found. The game may have ended or the room was closed.');
    }
  };

  renderView() {
    const { view, roomCode, players, teams, user } = this.state;

    // Automatic redirection bulletproof guard
    if (user && (view === 'landing' || view === 'login')) {
       return <ModeSelector setView={this.setView} setGameMode={this.setGameMode} />;
    }

    switch (view) {
      case 'landing':
        return <LandingPage setView={this.setView} />;
      case 'login':
        return <LoginPage setView={this.setView} setUser={this.setUser} />;
      case 'modeSelect':
        return <ModeSelector setView={this.setView} setGameMode={this.setGameMode} onContinueGame={this.handleContinueGame} hasActiveSession={!!localStorage.getItem(this.SESSION_KEY)} />;
      case 'room':
        return (
          <RoomPage
            userName={this.state.user}
            userUid={this.state.userUid}
            userEmail={this.state.email}
            pendingInviteCode={this.state.pendingInviteCode}
            clearPendingInvite={this.clearPendingInvite}
            roomCode={this.state.roomCode}
            setView={this.setView}
            setRoomCode={this.setRoomCode}
            setTeams={this.setTeams}
            setMyTeamId={this.setMyTeamId}
            setIsHost={this.setIsHost}
            setIsSpectator={this.setIsSpectator}
            teams={teams}
          />
        );
      case 'computerAuction':
        return (
          <ComputerAuction
            userName={this.state.user}
            setView={this.setView}
            setTeams={this.setTeams}
            setMyTeamId={this.setMyTeamId}
          />
        );
      case 'quickAuction':
        return (
          <ComputerAuction
            userName={this.state.user}
            setView={this.setView}
            setTeams={this.setTeams}
            setMyTeamId={this.setMyTeamId}
          />
        );
      case 'profile':
        return <UserProfile setView={this.setView} />;
      case 'auction':
        return (
          <AuctionDashboard
            players={players}
            teams={teams}
            roomCode={roomCode}
            myTeamId={this.state.myTeamId}
            isHost={this.state.isHost}
            isSpectator={this.state.isSpectator}
            userName={this.state.user}
            userUid={this.state.userUid}
            userEmail={this.state.email}
            setView={this.setView}
          />
        );
      case 'unsoldAuction':
        return (
          <UnsoldAuction
            roomCode={roomCode}
            teams={teams}
            myTeamId={this.state.myTeamId}
            isHost={this.state.isHost}
            isSpectator={this.state.isSpectator}
            userName={this.state.user}
            userUid={this.state.userUid}
            userEmail={this.state.email}
            setTeams={this.setTeams}
            setView={this.setView}
          />
        );
      case 'selection':
      case 'results':
        return (
          <ResultsPage
            roomCode={roomCode}
            teams={teams}
            myTeamId={this.state.myTeamId}
            isHost={this.state.isHost}
            isSpectator={this.state.isSpectator}
            userName={this.state.user}
            userUid={this.state.userUid}
            userEmail={this.state.email}
            setView={this.setView}
          />
        );
      case 'rules':
        return <GameRules setView={this.setView} />;
      case 'admin':
        return <AdminDashboard setView={this.setView} />;
      default:
        return <LandingPage setView={this.setView} />;
    }
  }

  handleLogout = async () => {
    try {
      this.clearSession();
      if (this.state.roomCode) {
        this.setRoomCode(null);
      }
      await signOut(auth);
    } catch (error) {
      console.error("Logout error", error);
    }
  }

  render() {
    if (this.state.authLoading) {
      return (
        <div className="App flex flex-col min-h-screen justify-center items-center relative z-0 bg-dark">
          <video autoPlay loop muted playsInline style={{ position: 'fixed', top: 0, left: 0, width: '100%', height: '100%', objectFit: 'cover', zIndex: 0, opacity: 0.5, pointerEvents: 'none' }}>
            <source src="/bg-video.mp4" type="video/mp4" />
          </video>
          <div className="text-2xl text-accent animate-pulse font-black tracking-widest relative z-10">CONNECTING TO LOBBY...</div>
        </div>
      );
    }

    return (
      <div className="App flex flex-col min-h-screen relative z-0 bg-dark">
        {!this.state.user ? (
          <video autoPlay loop muted playsInline style={{ position: 'fixed', top: 0, left: 0, width: '100%', height: '100%', objectFit: 'cover', zIndex: 0, opacity: 0.5, pointerEvents: 'none' }}>
            <source src="/bg-video.mp4" type="video/mp4" />
          </video>
        ) : (
          <div style={{ position: 'fixed', top: 0, left: 0, width: '100%', height: '100%', zIndex: 0, opacity: 0.2, pointerEvents: 'none', backgroundImage: 'url(/ipl.png)', backgroundSize: 'cover', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' }}></div>
        )}
        <nav className="navbar relative z-10 glass-nav">
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-3 cursor-pointer" onClick={this.goHome}>
              <div className="logo-box">APL</div>
              <div className="font-black text-2xl text-accent tracking-wide hidden md:block">AUCTION</div>
            </div>
            <div className="flex gap-2">
              <button 
                onClick={this.goBack} 
                disabled={this.state.historyIndex === 0}
                className="btn btn-outline px-3 py-2 disabled:opacity-30 border-0"
                title="Go Back"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6"/></svg>
              </button>
              <button 
                onClick={this.goForward} 
                disabled={this.state.historyIndex >= this.state.history.length - 1}
                className="btn btn-outline px-3 py-2 disabled:opacity-30 border-0"
                title="Go Forward"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6"/></svg>
              </button>
              <button 
                onClick={this.goHome} 
                className="btn btn-outline px-3 py-2 border-0"
                title="Home"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
              </button>
            </div>
          </div>
          {this.state.user && (
            <div className="flex items-center gap-6">
              {this.state.email === 'admin@aplauction.com' && (
                <button
                  className="btn btn-primary px-4 py-2 text-xs font-bold"
                  onClick={() => this.setView('admin')}
                >
                  DASHBOARD
                </button>
              )}
              <button
                className="btn btn-outline px-4 py-2 text-xs font-bold"
                onClick={() => this.setView('profile')}
              >
                PROFILE
              </button>
              <div className="text-secondary text-sm hidden md:block">
                Manager: <span className="text-accent font-bold">{this.state.user}</span>
              </div>
              <button
                className="btn btn-danger px-4 py-2 text-xs font-bold"
                onClick={this.handleLogout}
              >
                Sign Out
              </button>
            </div>
          )}
        </nav>
        <div className="p-8 flex-1 flex flex-col relative z-10">
          {this.renderView()}
        </div>
        <footer className="w-full py-8 mt-auto text-center border-t border-white border-opacity-5 relative z-20">
          <div className="text-[10px] tracking-[0.4em] text-secondary uppercase font-black opacity-30 hover:opacity-100 transition-all duration-700 flex items-center justify-center gap-4 group cursor-default">
            <span className="w-12 h-[1px] bg-gradient-to-r from-transparent to-white/20 group-hover:to-accent/50 transition-all duration-700"></span>
            MADE BY <span className="group-hover:text-accent transition-colors duration-700">KUNAPAREDDY SRI SAI PURNANAND</span>
            <span className="w-12 h-[1px] bg-gradient-to-l from-transparent to-white/20 group-hover:to-accent/50 transition-all duration-700"></span>
          </div>
        </footer>
      </div>
    );
  }
}

export default App;
