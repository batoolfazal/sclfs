import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Msg, Pill, Loading, useLoad, useAction, fmt } from '../ui.jsx';

// Desk Portal: UC15 inventory, UC16 receive, UC12 review, UC17 handover (own desk only, BR-08)
export default function Desk() {
  const inv = useLoad('/desk/inventory');
  const claims = useLoad('/desk/claims');
  const [q, setQ] = useState('');
  const [incoming, setIncoming] = useState(null);
  const [shelf, setShelf] = useState({});
  const [code, setCode] = useState({});
  const [idOk, setIdOk] = useState({});
  const act = useAction();

  const refresh = () => { inv.reload(); claims.reload(); };
  const search = () => act.run(async () => setIncoming((await api('/desk/incoming?q=' + encodeURIComponent(q))).items));

  if (inv.loading) return <Loading loading />;
  if (inv.error) return <Msg>{inv.error}</Msg>;

  return (
    <>
      <h1>Desk Portal</h1>
      <Msg>{act.error}</Msg><Msg kind="ok">{act.ok}</Msg>

      <h2>Receive an item from a finder</h2>
      <div className="row"><input className="grow" placeholder="Search found items by title or ID" value={q} onChange={(e) => setQ(e.target.value)} /><button onClick={search}>Search</button></div>
      {incoming?.map((i) => (
        <div key={i.id} className="card row">
          <div className="grow"><strong>{i.title}</strong><div className="muted">{i.category.name} · ID {i.id.slice(0, 8)}</div></div>
          <input placeholder="Shelf label" style={{ width: 130 }} value={shelf[i.id] || ''} onChange={(e) => setShelf({ ...shelf, [i.id]: e.target.value })} />
          <button onClick={() => act.run(async () => { await api(`/desk/items/${i.id}/receive`, { method: 'POST', body: { shelfLabel: shelf[i.id] } }); setIncoming(incoming.filter((x) => x.id !== i.id)); refresh(); }, 'Item logged at the desk.')}>Receive</button>
        </div>
      ))}
      {incoming && incoming.length === 0 && <p className="muted">No matching items with a finder.</p>}

      <h2>Claims at this desk</h2>
      <Loading loading={claims.loading} error={claims.error}>
        {claims.data?.claims.length === 0 && <p className="muted">No open claims.</p>}
        {claims.data?.claims.map((c) => (
          <div key={c.id} className="card">
            <div className="row"><strong className="grow">{c.foundItem.title} (shelf {c.foundItem.shelfLabel})</strong><Pill v={c.status} /></div>
            <p>Claimant: <strong>{c.claimant.fullName}</strong> · ID {c.claimant.universityId}</p>
            {c.status === 'SUBMITTED' ? <Link className="btn" to={`/claims/${c.id}`}>Review answers</Link> : (
              <>
                <p className="muted">Check the ID card against the name and ID above, ask for the 6-digit code, then confirm.</p>
                <div className="row">
                  <label style={{ margin: 0 }}><input type="checkbox" checked={!!idOk[c.id]} onChange={(e) => setIdOk({ ...idOk, [c.id]: e.target.checked })} /> ID card checked</label>
                  <input className="grow" inputMode="numeric" maxLength={6} placeholder="6-digit code" value={code[c.id] || ''} onChange={(e) => setCode({ ...code, [c.id]: e.target.value.replace(/\D/g, '') })} />
                  <button disabled={!idOk[c.id] || (code[c.id] || '').length !== 6 || act.busy} onClick={() => act.run(async () => { await api(`/desk/claims/${c.id}/complete`, { method: 'POST', body: { code: code[c.id], idChecked: true } }); refresh(); }, 'Handover complete.')}>Complete handover</button>
                  <Link className="btn sec" to={`/claims/${c.id}`}>Reject...</Link>
                </div>
              </>
            )}
          </div>
        ))}
      </Loading>

      <h2>Inventory ({inv.data.items.length})</h2>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Item</th><th>Shelf</th><th>Since</th><th>Status</th></tr></thead>
          <tbody>{inv.data.items.map((i) => <tr key={i.id}><td><Link to={`/items/${i.id}`}>{i.title}</Link></td><td>{i.shelfLabel}</td><td>{fmt(i.deskReceivedAt)}</td><td><Pill v={i.status} /></td></tr>)}</tbody>
        </table>
      </div>
    </>
  );
}
