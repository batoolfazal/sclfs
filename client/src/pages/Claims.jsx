import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Msg, Pill, Loading, useLoad, useAction, fmt } from '../ui.jsx';

// UC12 review, UC14 peer handover, UC11 withdraw, UC20 dispute. Desk staff use the Desk Portal for the code step.
export function ClaimPage() {
  const { id } = useParams();
  const { data, error, loading, reload } = useLoad(`/claims/${id}`);
  const act = useAction();
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [dispute, setDispute] = useState('');
  if (loading || error) return <Loading loading={loading} error={error} />;
  const { claim, item, qa, isHolder, isClaimant } = data;
  const call = (path, body, okText) => act.run(async () => { await api(`/claims/${id}/${path}`, { method: 'POST', body }); reload(); }, okText);
  const atDesk = item.custody === 'AT_DESK';

  return (
    <div className="card">
      <h1>Claim on "{item.title}"</h1>
      <p><Pill v={claim.status} /> <Link to={`/items/${item.id}`}>View listing</Link></p>
      <Msg>{act.error}</Msg><Msg kind="ok">{act.ok}</Msg>
      {claim.claimant && <p>Claimant: <strong>{claim.claimant.fullName}</strong> (ID {claim.claimant.universityId}). Compare with the ID card.</p>}

      <div className="table-wrap">
        <table>
          <thead><tr><th>Question</th><th>Claimant's answer</th>{isHolder && <th>Expected answer</th>}</tr></thead>
          <tbody>{qa.map((r, i) => <tr key={i}><td>{r.question}</td><td>{r.answer}</td>{isHolder && <td>{r.expected}</td>}</tr>)}</tbody>
        </table>
      </div>

      {claim.status === 'REJECTED' && <p className="muted">Rejected: {claim.rejectionReason}</p>}

      {isHolder && claim.status === 'SUBMITTED' && (
        <div className="row" style={{ marginTop: 12 }}>
          <button className="ok" disabled={act.busy} onClick={() => call('accept', {}, 'Claim accepted. The claimant has a handover code.')}>Accept</button>
        </div>
      )}
      {isHolder && ['SUBMITTED', 'ACCEPTED'].includes(claim.status) && (
        <div style={{ marginTop: 12 }}>
          <label>Reject with a reason (10 to 300 characters)</label>
          <textarea value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          <p><button className="danger" disabled={act.busy} onClick={() => call('reject', { reason }, 'Claim rejected.')}>Reject</button></p>
        </div>
      )}
      {isHolder && claim.status === 'ACCEPTED' && !atDesk && (
        <div className="card">
          <h2>Complete the handover</h2>
          <p className="muted">Ask the owner for the 6-digit code from their dashboard, hand over the item, then enter the code.</p>
          <div className="row">
            <input className="grow" inputMode="numeric" maxLength={6} placeholder="6-digit code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            <button disabled={act.busy || code.length !== 6} onClick={() => call('complete', { code }, 'Handover complete. Thank you!')}>Confirm handover</button>
            {claim.threadId && <Link className="btn sec" to={`/chat/${id}`}>Chat</Link>}
          </div>
        </div>
      )}
      {isHolder && claim.status === 'ACCEPTED' && atDesk && <Msg kind="info">This item is at the desk. Use the Desk Portal to complete the handover.</Msg>}

      {isClaimant && claim.status === 'ACCEPTED' && (
        <div className="card">
          <p>Your handover code:</p><p><span className="code">{claim.handoverCode}</span></p>
          {atDesk ? <p className="muted">Take it with your ID card to {item.deskName} (shelf {item.shelfLabel}).</p> : claim.threadId && <Link className="btn" to={`/chat/${id}`}>Open chat</Link>}
        </div>
      )}
      {isClaimant && ['SUBMITTED', 'ACCEPTED'].includes(claim.status) && (
        <p><button className="sec" disabled={act.busy} onClick={() => window.confirm('Withdraw this claim?') && call('withdraw', {}, 'Claim withdrawn.')}>Withdraw claim</button></p>
      )}
      {isClaimant && claim.status === 'REJECTED' && (
        claim.dispute ? <p>Dispute: <Pill v={claim.dispute.status} /> {claim.dispute.resolutionNote}</p> : (
          <div>
            <h2>Dispute this decision</h2>
            <p className="muted">You have 72 hours after the rejection. An administrator will decide.</p>
            <textarea value={dispute} maxLength={500} placeholder="Why was the rejection wrong?" onChange={(e) => setDispute(e.target.value)} />
            <p><button disabled={act.busy} onClick={() => call('dispute', { reason: dispute }, 'Dispute sent to the administrators.')}>Open dispute</button></p>
          </div>
        )
      )}
    </div>
  );
}

// UC13 / FR-39..FR-42. Polls every 5 seconds while open (FR-41).
export function Chat() {
  const { claimId } = useParams();
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const box = useRef(null);

  const load = () => api(`/chat/${claimId}`).then((d) => { setState(d); setError(''); }).catch((e) => setError(e.message));
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, [claimId]); // eslint-disable-line
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [state?.messages?.length]);

  const send = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    try { await api(`/chat/${claimId}`, { method: 'POST', body: { body: text } }); setText(''); load(); } catch (err) { setError(err.message); }
  };

  if (!state) return <Loading loading={!error} error={error} />;
  return (
    <div className="card">
      <h1>Private chat</h1>
      <p className="muted">You are the {state.youAre}. Phone numbers and emails are hidden automatically. Agree where and when to meet.</p>
      <Msg>{error}</Msg>
      <div className="chat" ref={box}>
        {state.messages.length === 0 && <p className="muted">No messages yet.</p>}
        {state.messages.map((m) => <div key={m.id} className={`bubble ${m.mine ? 'mine' : ''}`}>{m.body}<div className="muted" style={{ fontSize: 11 }}>{fmt(m.sentAt)}</div></div>)}
      </div>
      {state.isReadOnly ? <Msg kind="info">This chat is read-only because the claim is finished.</Msg> : (
        <form className="row" onSubmit={send}>
          <input className="grow" maxLength={500} placeholder="Write a message" value={text} onChange={(e) => setText(e.target.value)} />
          <button>Send</button>
        </form>
      )}
    </div>
  );
}
