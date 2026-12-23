import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Msg, Pill, Loading, useLoad, useAction, fmt } from '../ui.jsx';

const TABS = ['Statistics', 'Disputes', 'Flags', 'Desks', 'Categories', 'Locations', 'Users', 'Audit log'];

export default function Admin() {
  const [tab, setTab] = useState('Statistics');
  return (
    <>
      <h1>Admin Console</h1>
      <div className="tabs">{TABS.map((t) => <button key={t} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === 'Statistics' && <Stats />}
      {tab === 'Disputes' && <Disputes />}
      {tab === 'Flags' && <Flags />}
      {tab === 'Desks' && <Desks />}
      {tab === 'Categories' && <NameList path="categories" label="Category" />}
      {tab === 'Locations' && <NameList path="locations" label="Location" />}
      {tab === 'Users' && <Users />}
      {tab === 'Audit log' && <Audit />}
    </>
  );
}

// UC26 / FR-61
function Stats() {
  const { data, error, loading } = useLoad('/admin/stats');
  if (loading || error) return <Loading loading={loading} error={error} />;
  const Box = ({ title, obj }) => <div className="card"><strong>{title}</strong>{Object.entries(obj).map(([k, v]) => <div key={k}>{k}: {v}</div>)}</div>;
  return <div className="grid"><div className="card"><strong>Users</strong><div>{data.users}</div></div><Box title="Items by type" obj={data.itemsByType} /><Box title="Items by status" obj={data.itemsByStatus} /><Box title="Claims by status" obj={data.claimsByStatus} /></div>;
}

// UC21 / FR-56
function Disputes() {
  const { data, error, loading, reload } = useLoad('/admin/disputes');
  const act = useAction();
  const [notes, setNotes] = useState({});
  if (loading || error) return <Loading loading={loading} error={error} />;
  const resolve = (id, action) => act.run(async () => { await api(`/admin/disputes/${id}/resolve`, { method: 'POST', body: { action, note: notes[id] || '' } }); reload(); });
  return (
    <>
      <Msg>{act.error}</Msg>
      {data.disputes.length === 0 && <p className="muted">No open disputes.</p>}
      {data.disputes.map((d) => (
        <div key={d.id} className="card">
          <strong>{d.claim.foundItem.title}</strong> <Pill v={d.claim.foundItem.status} />
          <p className="muted">Rejected because: {d.claim.rejectionReason}</p>
          <p>Claimant says: {d.reason}</p>
          <input placeholder="Resolution note (required)" value={notes[d.id] || ''} onChange={(e) => setNotes({ ...notes, [d.id]: e.target.value })} />
          <p className="row"><button className="ok" onClick={() => resolve(d.id, 'UPHOLD')}>Uphold (re-accept claim)</button><button className="danger" onClick={() => resolve(d.id, 'DISMISS')}>Dismiss</button><Link to={`/claims/${d.claim.id}`}>See answers</Link></p>
        </div>
      ))}
    </>
  );
}

// UC22 / FR-57
function Flags() {
  const { data, error, loading, reload } = useLoad('/admin/flags');
  const act = useAction();
  if (loading || error) return <Loading loading={loading} error={error} />;
  const resolve = (id, action) => act.run(async () => { await api(`/admin/flags/${id}/resolve`, { method: 'POST', body: { action } }); reload(); });
  return (
    <>
      <Msg>{act.error}</Msg>
      {data.flags.length === 0 && <p className="muted">No open flags.</p>}
      {data.flags.map((f) => (
        <div key={f.id} className="card">
          <Link to={`/items/${f.item.id}`}>{f.item.title}</Link> <Pill v={f.item.status} />
          <p>{f.reason.replace(/_/g, ' ')} {f.details && `- ${f.details}`}<span className="muted"> (by {f.flaggedBy.fullName}, {fmt(f.createdAt)})</span></p>
          <p className="row"><button className="danger" onClick={() => resolve(f.id, 'ACT')}>Remove listing</button><button className="sec" onClick={() => resolve(f.id, 'DISMISS')}>Dismiss flag</button></p>
        </div>
      ))}
    </>
  );
}

// UC23 / FR-58
function Desks() {
  const desks = useLoad('/admin/desks');
  const act = useAction();
  const [name, setName] = useState('');
  const [hours, setHours] = useState('');
  const [editing, setEditing] = useState(null);
  if (desks.loading || desks.error) return <Loading loading={desks.loading} error={desks.error} />;
  const save = (id) => act.run(async () => {
    await api(`/admin/desks/${id}`, { method: 'PATCH', body: { name: editing.name, openingHours: editing.openingHours } });
    setEditing(null);
    desks.reload();
  });
  return (
    <>
      <Msg>{act.error}</Msg>
      <div className="card row">
        <input className="grow" placeholder="New desk name" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="grow" placeholder="Opening hours" value={hours} onChange={(e) => setHours(e.target.value)} />
        <button onClick={() => act.run(async () => { await api('/admin/desks', { method: 'POST', body: { name, openingHours: hours } }); setName(''); setHours(''); desks.reload(); })}>Add desk</button>
      </div>
      {desks.data.desks.map((d) => (
        <div key={d.id} className="card">
          {editing?.id === d.id ? (
            <>
              <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Desk name" />
              <input value={editing.openingHours} onChange={(e) => setEditing({ ...editing, openingHours: e.target.value })} placeholder="Opening hours" />
              <p className="row"><button disabled={act.busy} onClick={() => save(d.id)}>Save</button><button className="sec" onClick={() => setEditing(null)}>Cancel</button></p>
            </>
          ) : (
            <div className="row"><strong className="grow">{d.name}</strong><span className="muted">{d.openingHours}</span><Pill v={d.isActive ? 'OPEN' : 'REMOVED'} />
              <button className="sec" onClick={() => setEditing({ id: d.id, name: d.name, openingHours: d.openingHours })}>Edit</button>
              <button className="sec" onClick={() => act.run(async () => { await api(`/admin/desks/${d.id}`, { method: 'PATCH', body: { isActive: !d.isActive } }); desks.reload(); })}>{d.isActive ? 'Deactivate' : 'Activate'}</button></div>
          )}
          <div className="muted">Staff: {d.staff.length ? d.staff.map((s) => s.fullName).join(', ') : 'none (assign in Users)'}</div>
        </div>
      ))}
    </>
  );
}

// UC24 / FR-59 (categories and locations)
function NameList({ path, label }) {
  const { data, error, loading, reload } = useLoad(`/admin/${path}`);
  const act = useAction();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState(null);
  if (loading || error) return <Loading loading={loading} error={error} />;
  const save = (id) => act.run(async () => {
    await api(`/admin/${path}/${id}`, { method: 'PATCH', body: { name: editing.name } });
    setEditing(null);
    reload();
  });
  return (
    <>
      <Msg>{act.error}</Msg>
      <div className="card row"><input className="grow" placeholder={`New ${label.toLowerCase()}`} value={name} onChange={(e) => setName(e.target.value)} />
        <button onClick={() => act.run(async () => { await api(`/admin/${path}`, { method: 'POST', body: { name } }); setName(''); reload(); })}>Add</button></div>
      {data.list.map((x) => (
        <div key={x.id} className="card row">
          {editing?.id === x.id ? (
            <><input className="grow" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder={`${label} name`} /><button disabled={act.busy} onClick={() => save(x.id)}>Save</button><button className="sec" onClick={() => setEditing(null)}>Cancel</button></>
          ) : (
            <><span className="grow">{x.name}</span><Pill v={x.isActive ? 'OPEN' : 'REMOVED'} /><button className="sec" onClick={() => setEditing({ id: x.id, name: x.name })}>Edit</button><button className="sec" onClick={() => act.run(async () => { await api(`/admin/${path}/${x.id}`, { method: 'PATCH', body: { isActive: !x.isActive } }); reload(); })}>{x.isActive ? 'Hide' : 'Show'}</button></>
          )}
        </div>
      ))}
    </>
  );
}

// UC25 / FR-60
function Users() {
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useLoad(`/admin/users?q=${encodeURIComponent(q)}`);
  const desks = useLoad('/admin/desks');
  const act = useAction();
  const [search, setSearch] = useState('');
  const patch = (id, body) => act.run(async () => { await api(`/admin/users/${id}`, { method: 'PATCH', body }); reload(); });
  return (
    <>
      <div className="row"><input className="grow" placeholder="Search name, email or ID" value={search} onChange={(e) => setSearch(e.target.value)} /><button onClick={() => setQ(search)}>Search</button></div>
      <Msg>{act.error}</Msg>
      <Loading loading={loading} error={error}>
        {data?.users.map((u) => (
          <div key={u.id} className="card">
            <div className="row"><strong className="grow">{u.fullName}</strong><span className="muted">{u.email} | {u.universityId}</span><Pill v={u.accountStatus === 'ACTIVE' ? 'OPEN' : 'REMOVED'} /></div>
            <div className="row" style={{ marginTop: 8 }}>
              <select value={u.role} onChange={(e) => patch(u.id, { role: e.target.value })}><option value="USER">User</option><option value="DESK_STAFF">Desk Personnel</option><option value="ADMIN">Administrator</option></select>
              <select value={u.deskId || ''} onChange={(e) => patch(u.id, { deskId: e.target.value })}><option value="">No desk</option>{desks.data?.desks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
              {u.accountStatus === 'SUSPENDED' ? <button className="ok" onClick={() => patch(u.id, { accountStatus: 'ACTIVE' })}>Reactivate</button> : <button className="danger" onClick={() => window.confirm('Suspend this account?') && patch(u.id, { accountStatus: 'SUSPENDED' })}>Suspend</button>}
            </div>
          </div>
        ))}
      </Loading>
    </>
  );
}

// UC26 / NFR-SEC-04
function Audit() {
  const [page, setPage] = useState(1);
  const { data, error, loading } = useLoad(`/admin/audit?page=${page}`);
  if (loading || error) return <Loading loading={loading} error={error} />;
  return (
    <>
      <div className="table-wrap">
        <table>
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Entity</th></tr></thead>
          <tbody>{data.logs.map((l) => <tr key={l.id}><td>{fmt(l.createdAt)}</td><td>{l.actor?.fullName || 'System'}</td><td>{l.action}</td><td>{l.entityType} {l.entityId.slice(0, 8)}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="row"><button className="sec" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button className="sec" disabled={data.logs.length < 50} onClick={() => setPage(page + 1)}>Next</button></p>
    </>
  );
}
