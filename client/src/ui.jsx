import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api.js';

export const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

// Loads data from the API. Returns { data, error, loading, reload }.
export function useLoad(path, deps = []) {
  const [state, setState] = useState({ data: null, error: '', loading: true });
  const reload = useCallback(() => {
    api(path).then((data) => setState({ data, error: '', loading: false })).catch((e) => setState({ data: null, error: e.message, loading: false }));
  }, [path]); // eslint-disable-line
  useEffect(() => { reload(); }, [reload, ...deps]); // eslint-disable-line
  return { ...state, reload };
}

export const Msg = ({ kind = 'err', children }) => (children ? <div className={`msg ${kind}`}>{children}</div> : null);
export const Pill = ({ v }) => <span className={`pill ${v}`}>{String(v).replace('_', ' ')}</span>;
export const Loading = ({ loading, error, children }) => (loading ? <p className="muted">Loading...</p> : error ? <Msg>{error}</Msg> : children);

// A labelled input that shows its own error (FR-12).
export function Field({ label, name, form, setForm, errors = {}, type = 'text', as, children, ...rest }) {
  const props = { id: name, value: form[name] ?? '', onChange: (e) => setForm({ ...form, [name]: e.target.value }), ...rest };
  return (
    <div>
      <label htmlFor={name}>{label}</label>
      {as === 'select' ? <select {...props}>{children}</select> : as === 'textarea' ? <textarea {...props} /> : <input type={type} {...props} />}
      {errors[name] && <div className="err">{errors[name]}</div>}
    </div>
  );
}

// Runs an action, then shows a message / error. Used by most buttons.
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const run = async (fn, okText = '') => {
    setBusy(true); setError(''); setOk('');
    try { const r = await fn(); if (okText) setOk(okText); return r; }
    catch (e) { setError(e.message || 'Something went wrong'); return null; }
    finally { setBusy(false); }
  };
  return { busy, error, ok, run, setError };
}

export const fmt = (d) => new Date(d).toLocaleString();
export const day = (d) => new Date(d).toLocaleDateString();

export function ItemCard({ item }) {
  return (
    <Link to={`/items/${item.id}`} className="card item" style={{ color: 'inherit', textDecoration: 'none' }}>
      {item.images?.[0] ? <img src={item.images[0].url} alt="" /> : <div className="thumb" />}
      <div><Pill v={item.type} /><Pill v={item.status} />{item.custody === 'AT_DESK' && <span className="pill">At desk</span>}</div>
      <strong>{item.title}</strong>
      <div className="muted">{item.category?.name} · {item.location?.name} · {day(item.eventDate)}</div>
    </Link>
  );
}
