import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Field, Msg, Pill, Loading, ItemCard, useLoad, useAction, useAuth, fmt } from '../ui.jsx';

// FR-24, FR-25
export function Dashboard() {
  const { data, error, loading, reload } = useLoad('/items/dashboard/me');
  const act = useAction();
  const [code, setCode] = useState({});
  if (loading || error) return <Loading loading={loading} error={error} />;

  return (
    <>
      <h1>My dashboard</h1>
      <Msg>{act.error}</Msg><Msg kind="ok">{act.ok}</Msg>

      {data.toReview.length > 0 && (
        <>
          <h2>Claims waiting for your review</h2>
          {data.toReview.map((c) => (
            <div key={c.id} className="card row">
              <div className="grow"><strong>{c.foundItem.title}</strong> <Pill v={c.status} /></div>
              <Link className="btn" to={`/claims/${c.id}`}>{c.status === 'ACCEPTED' ? 'Open (enter code)' : 'Review'}</Link>
            </div>
          ))}
        </>
      )}

      <h2>My claims</h2>
      {data.claims.length === 0 && <p className="muted">No claims yet.</p>}
      {data.claims.map((c) => (
        <div key={c.id} className="card">
          <div className="row"><strong className="grow">{c.foundItem.title}</strong><Pill v={c.status} /></div>
          {c.status === 'ACCEPTED' && (
            <>
              <p>Your handover code (show it only to the person handing over the item):</p>
              <p><span className="code">{c.handoverCode}</span></p>
              {c.foundItem.custody === 'AT_DESK'
                ? <p className="muted">Go to <strong>{c.foundItem.desk?.name}</strong> {c.foundItem.desk?.openingHours && `(${c.foundItem.desk.openingHours})`} with your ID card.</p>
                : c.threadId && <p><Link className="btn" to={`/chat/${c.id}`}>Open chat with the finder</Link></p>}
            </>
          )}
          {c.status === 'REJECTED' && (
            <>
              <p className="muted">Reason: {c.rejectionReason}</p>
              {c.disputeStatus ? <p>Dispute: <Pill v={c.disputeStatus} /></p> : <Link to={`/claims/${c.id}`}>Open to dispute (within 72 hours)</Link>}
            </>
          )}
          {['SUBMITTED', 'ACCEPTED'].includes(c.status) && (
            <p className="row"><Link to={`/claims/${c.id}`}>Details</Link><button className="sec" onClick={() => window.confirm('Withdraw this claim?') && act.run(async () => { await api(`/claims/${c.id}/withdraw`, { method: 'POST' }); reload(); })}>Withdraw</button></p>
          )}
        </div>
      ))}

      <div className="row"><h2 className="grow">Suggested matches</h2><button className="sec" onClick={reload}>Refresh</button></div>
      {data.matches.length === 0 && <p className="muted">No suggested matches yet. We will notify you when one appears.</p>}
      {data.matches.map((m) => (
        <div key={m.id} className="card">
          <p className="muted">Match score {m.score}/100 for your item "{m.mine.title}"</p>
          <div className="grid"><ItemCard item={m.other} /></div>
        </div>
      ))}

      <h2>My listings</h2>
      <div className="grid">{data.items.map((i) => <ItemCard key={i.id} item={i} />)}</div>
      {data.items.length === 0 && <p className="muted">You have not reported anything yet.</p>}
    </>
  );
}

// UC18 / FR-53
export function Notifications() {
  const { data, error, loading, reload } = useLoad('/notifications');
  const { setUnread } = useAuth();
  const nav = useNavigate();
  if (loading || error) return <Loading loading={loading} error={error} />;
  const open = async (n) => {
    if (!n.isRead) { await api(`/notifications/${n.id}/read`, { method: 'POST' }); setUnread((u) => Math.max(0, u - 1)); }
    if (n.linkPath) nav(n.linkPath); else reload();
  };
  return (
    <>
      <div className="row"><h1 className="grow">Notifications</h1><button className="sec" onClick={async () => { await api('/notifications/read-all', { method: 'POST' }); setUnread(0); reload(); }}>Mark all as read</button></div>
      {data.notifications.length === 0 && <p className="muted">Nothing yet.</p>}
      {data.notifications.map((n) => (
        <div key={n.id} className={`card ${n.isRead ? '' : 'unread'}`} style={{ cursor: 'pointer' }} onClick={() => open(n)}>
          <div>{n.message}</div><div className="muted">{fmt(n.createdAt)}</div>
        </div>
      ))}
    </>
  );
}

// UC04 / FR-07
export function Profile() {
  const { user, setUser } = useAuth();
  const [form, setForm] = useState({ fullName: user.fullName, affiliation: user.affiliation, password: '' });
  const [errors, setErrors] = useState({});
  const act = useAction();
  const save = () => act.run(async () => {
    setErrors({});
    try {
      const body = { fullName: form.fullName, affiliation: form.affiliation, ...(form.password ? { password: form.password } : {}) };
      const d = await api('/auth/me', { method: 'PATCH', body });
      setUser(d.user); setForm({ ...form, password: '' });
    } catch (e) { setErrors(e.fields || {}); throw e; }
  }, 'Saved');
  return (
    <div className="card" style={{ maxWidth: 480 }}>
      <h1>My profile</h1>
      <Msg>{act.error}</Msg><Msg kind="ok">{act.ok}</Msg>
      <label>University email (cannot be changed)</label><input value={user.email} disabled />
      <label>University ID</label><input value={user.universityId} disabled />
      <Field label="Full name" name="fullName" form={form} setForm={setForm} errors={errors} />
      <Field label="I am a" name="affiliation" as="select" form={form} setForm={setForm} errors={errors}><option value="STUDENT">Student</option><option value="FACULTY">Faculty</option><option value="STAFF">Staff</option></Field>
      <Field label="New password (leave empty to keep)" name="password" type="password" form={form} setForm={setForm} errors={errors} />
      <p><button onClick={save} disabled={act.busy}>Save</button></p>
    </div>
  );
}

// Section 2.6: help text instead of a manual
export function Help() {
  return (
    <div className="card">
      <h1>How it works</h1>
      <ol>
        <li><strong>Report.</strong> Lost something? Report it with a photo, place and date. Found something? Report it and add 1 to 3 questions only the owner can answer.</li>
        <li><strong>Match.</strong> We compare lost and found reports and notify both people when they probably match.</li>
        <li><strong>Prove ownership.</strong> The owner answers the finder's questions. The finder (or the desk) accepts or rejects the claim.</li>
        <li><strong>Chat privately.</strong> After a claim is accepted you can arrange the handover in a chat. Phone numbers and emails are hidden automatically.</li>
        <li><strong>Hand over.</strong> The owner gets a 6-digit code on the dashboard. The finder (or desk staff, who also check your ID card) enters it to finish.</li>
      </ol>
      <p className="muted">Items left at a desk for more than 90 days are disposed of. If a claim is rejected unfairly you can open a dispute within 72 hours.</p>
      <Link to="/register">Create an account</Link>
    </div>
  );
}
