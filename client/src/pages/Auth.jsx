import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { Field, Msg, useAuth } from '../ui.jsx';

function useForm(initial) {
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (fn) => {
    setBusy(true); setError(''); setErrors({}); setOk('');
    try { await fn(); } catch (e) { setError(e.message); setErrors(e.fields || {}); } finally { setBusy(false); }
  };
  return { form, setForm, errors, error, ok, setOk, busy, submit };
}

// UC02
export function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const f = useForm({ email: '', password: '' });
  const fieldProps = { form: f.form, setForm: f.setForm, errors: f.errors };
  return (
    <div className="card" style={{ maxWidth: 420, margin: '0 auto' }}>
      <h1>Log in</h1>
      <Msg>{f.error}</Msg>
      <form onSubmit={(e) => { e.preventDefault(); f.submit(async () => { const d = await api('/auth/login', { method: 'POST', body: f.form }); login(d.token, d.user); nav(loc.state?.from || '/'); }); }}>
        <Field label="University email" name="email" type="email" {...fieldProps} />
        <Field label="Password" name="password" type="password" {...fieldProps} />
        <p><button disabled={f.busy}>Log in</button></p>
      </form>
      <p className="muted"><Link to="/forgot">Forgot password?</Link> · <Link to="/register">Create an account</Link></p>
    </div>
  );
}

// UC01
export function Register() {
  const f = useForm({ fullName: '', email: '', universityId: '', affiliation: 'STUDENT', password: '' });
  const fieldProps = { form: f.form, setForm: f.setForm, errors: f.errors };
  return (
    <div className="card" style={{ maxWidth: 480, margin: '0 auto' }}>
      <h1>Create an account</h1>
      <Msg>{f.error}</Msg>
      <Msg kind="ok">{f.ok}</Msg>
      {!f.ok && (
        <form onSubmit={(e) => { e.preventDefault(); f.submit(async () => { const d = await api('/auth/register', { method: 'POST', body: f.form }); f.setOk(d.message); }); }}>
          <Field label="Full name" name="fullName" {...fieldProps} />
          <Field label="University email" name="email" type="email" {...fieldProps} />
          <Field label="University ID" name="universityId" {...fieldProps} />
          <Field label="I am a" name="affiliation" as="select" {...fieldProps}><option value="STUDENT">Student</option><option value="FACULTY">Faculty</option><option value="STAFF">Staff</option></Field>
          <Field label="Password (min 8 characters)" name="password" type="password" {...fieldProps} />
          <p><button disabled={f.busy}>Register</button></p>
        </form>
      )}
      <p className="muted">Already registered? <Link to="/login">Log in</Link></p>
    </div>
  );
}

export function Verify() {
  const [sp] = useSearchParams();
  const [state, setState] = useState({ msg: 'Verifying...', ok: false });
  useEffect(() => {
    api('/auth/verify', { method: 'POST', body: { token: sp.get('token') } }).then((d) => setState({ msg: d.message, ok: true })).catch((e) => setState({ msg: e.message, ok: false }));
  }, []); // eslint-disable-line
  return <div className="card"><Msg kind={state.ok ? 'ok' : 'err'}>{state.msg}</Msg>{state.ok && <Link to="/login">Go to log in</Link>}</div>;
}

// UC03
export function Forgot() {
  const f = useForm({ email: '' });
  const fieldProps = { form: f.form, setForm: f.setForm, errors: f.errors };
  return (
    <div className="card" style={{ maxWidth: 420, margin: '0 auto' }}>
      <h1>Reset password</h1>
      <Msg>{f.error}</Msg><Msg kind="ok">{f.ok}</Msg>
      <form onSubmit={(e) => { e.preventDefault(); f.submit(async () => { const d = await api('/auth/forgot', { method: 'POST', body: f.form }); f.setOk(d.message); }); }}>
        <Field label="Your university email" name="email" type="email" {...fieldProps} />
        <p><button disabled={f.busy}>Send reset link</button></p>
      </form>
    </div>
  );
}

export function Reset() {
  const [sp] = useSearchParams();
  const f = useForm({ password: '' });
  const fieldProps = { form: f.form, setForm: f.setForm, errors: f.errors };
  return (
    <div className="card" style={{ maxWidth: 420, margin: '0 auto' }}>
      <h1>Choose a new password</h1>
      <Msg>{f.error}</Msg><Msg kind="ok">{f.ok}</Msg>
      {f.ok ? <Link to="/login">Go to log in</Link> : (
        <form onSubmit={(e) => { e.preventDefault(); f.submit(async () => { const d = await api('/auth/reset', { method: 'POST', body: { token: sp.get('token'), password: f.form.password } }); f.setOk(d.message); }); }}>
          <Field label="New password (min 8 characters)" name="password" type="password" {...fieldProps} />
          <p><button disabled={f.busy}>Change password</button></p>
        </form>
      )}
    </div>
  );
}
