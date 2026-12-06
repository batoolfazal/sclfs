import React, { useEffect, useState } from 'react';
import { Routes, Route, Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api, getToken, setToken } from './api.js';
import { AuthCtx, useAuth } from './ui.jsx';
import { Login, Register, Verify, Forgot, Reset } from './pages/Auth.jsx';
import { Browse, ItemDetail, ReportForm } from './pages/Items.jsx';
import { Dashboard, Notifications, Profile, Help } from './pages/Me.jsx';
import { ClaimPage, Chat } from './pages/Claims.jsx';
import Desk from './pages/Desk.jsx';
import Admin from './pages/Admin.jsx';

function Nav() {
  const { user, logout, unread } = useAuth();
  return (
    <nav>
      <Link to="/" className="brand">SCLFS</Link>
      {user ? (
        <>
          <Link to="/">Browse</Link>
          <Link to="/report/lost">Report lost</Link>
          <Link to="/report/found">Report found</Link>
          <Link to="/dashboard">Dashboard</Link>
          <Link to="/notifications">Notifications{unread > 0 && <span className="badge">{unread}</span>}</Link>
          {(user.role === 'DESK_STAFF' || user.role === 'ADMIN') && <Link to="/desk">Desk</Link>}
          {user.role === 'ADMIN' && <Link to="/admin">Admin</Link>}
          <span className="sp" />
          <Link to="/profile">{user.fullName.split(' ')[0]}</Link>
          <a href="#logout" onClick={(e) => { e.preventDefault(); logout(); }}>Log out</a>
        </>
      ) : (
        <>
          <span className="sp" />
          <Link to="/help">How it works</Link>
          <Link to="/login">Log in</Link>
          <Link to="/register">Register</Link>
        </>
      )}
    </nav>
  );
}

// FR-08: the screens are limited by role here; the server enforces it again on every request.
function Guard({ roles, children }) {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <p className="muted">Loading...</p>;
  if (!user) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  if (roles && !roles.includes(user.role)) return <div className="msg err">You are not allowed to open this page.</div>;
  return children;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [unread, setUnread] = useState(0);
  const nav = useNavigate();

  useEffect(() => {
    if (!getToken()) { setReady(true); return; }
    api('/auth/me').then((d) => setUser(d.user)).catch(() => setToken(null)).finally(() => setReady(true));
  }, []);

  // unread badge, refreshed every 30 s while logged in
  useEffect(() => {
    if (!user) return undefined;
    const load = () => api('/notifications').then((d) => setUnread(d.unread)).catch(() => {});
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [user]);

  const ctx = {
    user, ready, unread, setUnread, setUser,
    login: (token, u) => { setToken(token); setUser(u); },
    logout: () => { api('/auth/logout', { method: 'POST' }).catch(() => {}); setToken(null); setUser(null); nav('/login'); },
  };

  return (
    <AuthCtx.Provider value={ctx}>
      <Nav />
      <main>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/verify" element={<Verify />} />
          <Route path="/forgot" element={<Forgot />} />
          <Route path="/reset" element={<Reset />} />
          <Route path="/help" element={<Help />} />
          <Route path="/" element={<Guard><Browse /></Guard>} />
          <Route path="/items/:id" element={<Guard><ItemDetail /></Guard>} />
          <Route path="/report/:type" element={<Guard><ReportForm /></Guard>} />
          <Route path="/dashboard" element={<Guard><Dashboard /></Guard>} />
          <Route path="/notifications" element={<Guard><Notifications /></Guard>} />
          <Route path="/profile" element={<Guard><Profile /></Guard>} />
          <Route path="/claims/:id" element={<Guard><ClaimPage /></Guard>} />
          <Route path="/chat/:claimId" element={<Guard><Chat /></Guard>} />
          <Route path="/desk" element={<Guard roles={['DESK_STAFF', 'ADMIN']}><Desk /></Guard>} />
          <Route path="/admin" element={<Guard roles={['ADMIN']}><Admin /></Guard>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </AuthCtx.Provider>
  );
}
