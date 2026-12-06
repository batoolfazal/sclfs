import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, uploadImage } from '../api.js';
import { Field, Msg, Pill, Loading, ItemCard, useLoad, useAction, day } from '../ui.jsx';

// UC08 / FR-21, FR-22
export function Browse() {
  const meta = useLoad('/meta');
  const [f, setF] = useState({ q: '', type: '', categoryId: '', locationId: '', from: '', to: '' });
  const [res, setRes] = useState({ items: [], total: 0, page: 1 });
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);

  const search = (p = 1) => {
    const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), page: p });
    api('/items?' + qs).then((d) => { setRes(d); setPage(p); setError(''); }).catch((e) => setError(e.message));
  };
  useEffect(() => { search(1); }, []); // eslint-disable-line

  return (
    <>
      <h1>Lost &amp; found items</h1>
      <form className="card" onSubmit={(e) => { e.preventDefault(); search(1); }}>
        <div className="row">
          <input className="grow" placeholder="Search (e.g. black wallet)" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          <button>Search</button>
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <select className="grow" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="">Lost and found</option><option value="LOST">Lost</option><option value="FOUND">Found</option></select>
          <select className="grow" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}><option value="">All categories</option>{meta.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select className="grow" value={f.locationId} onChange={(e) => setF({ ...f, locationId: e.target.value })}><option value="">All locations</option>{meta.data?.locations.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <input className="grow" type="date" title="From" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          <input className="grow" type="date" title="To" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
        </div>
      </form>
      <Msg>{error}</Msg>
      <p className="muted">{res.total} listing(s)</p>
      <div className="grid">{res.items.map((i) => <ItemCard key={i.id} item={i} />)}</div>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="sec" disabled={page <= 1} onClick={() => search(page - 1)}>Previous</button>
        <button className="sec" disabled={page * 20 >= res.total} onClick={() => search(page + 1)}>Next</button>
      </div>
    </>
  );
}

// UC05 / UC06 / FR-11..FR-16, FR-20
export function ReportForm() {
  const { type: t } = useParams();
  const type = t === 'found' ? 'FOUND' : 'LOST';
  const nav = useNavigate();
  const meta = useLoad('/meta');
  const [form, setForm] = useState({ title: '', description: '', categoryId: '', locationId: '', locationDetail: '', eventDate: new Date().toISOString().slice(0, 10) });
  const [questions, setQuestions] = useState([{ questionText: '', expectedAnswer: '' }]);
  const [files, setFiles] = useState([]);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const imageError = (selected) => {
    if (selected.length > 3) return 'You can add at most 3 images';
    if (selected.some((f) => !['image/jpeg', 'image/png', 'image/webp'].includes(f.type))) return 'Only JPG, PNG or WebP';
    if (selected.some((f) => f.size > 5 * 1024 * 1024)) return 'Each image must be 5 MB or smaller';
    return undefined;
  };

  const pick = (e) => {
    const chosen = [...e.target.files];
    setFiles(chosen);
    setErrors((x) => ({ ...x, images: imageError(chosen) }));
  };

  const submit = async (e) => {
    e.preventDefault();
    const invalidImages = imageError(files);
    if (invalidImages) {
      setErrors((x) => ({ ...x, images: invalidImages }));
      return;
    }
    setBusy(true); setError(''); setErrors({});
    try {
      const images = [];
      for (const f of files) images.push(await uploadImage(f));
      const body = { ...form, type, images, ...(type === 'FOUND' ? { questions } : {}) };
      const d = await api('/items', { method: 'POST', body });
      nav(`/items/${d.id}`);
    } catch (err) { setError(err.message); setErrors(err.fields || {}); } finally { setBusy(false); }
  };

  return (
    <form className="card" onSubmit={submit}>
      <h1>Report a {type === 'LOST' ? 'lost' : 'found'} item</h1>
      <Msg>{error}</Msg>
      <Field label="Title (5 to 100 characters)" name="title" form={form} setForm={setForm} errors={errors} maxLength={100} />
      <Field label="Description (max 1000 characters)" name="description" as="textarea" form={form} setForm={setForm} errors={errors} maxLength={1000} />
      <Field label="Category" name="categoryId" as="select" form={form} setForm={setForm} errors={errors}><option value="">Choose...</option>{meta.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Field>
      <Field label="Campus location" name="locationId" as="select" form={form} setForm={setForm} errors={errors}><option value="">Choose...</option>{meta.data?.locations.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Field>
      <Field label="Location details (optional)" name="locationDetail" form={form} setForm={setForm} errors={errors} maxLength={200} />
      <Field label={`Date ${type === 'LOST' ? 'lost' : 'found'}`} name="eventDate" type="date" form={form} setForm={setForm} errors={errors} max={new Date().toISOString().slice(0, 10)} />
      <label>Photos (up to 3, JPG/PNG/WebP, 5 MB each)</label>
      <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={pick} />
      {errors.images && <div className="err">{errors.images}</div>}

      {type === 'FOUND' && (
        <>
          <h2>Verification questions</h2>
          <p className="muted">Ask 1 to 3 things only the real owner would know (for example "What is the phone wallpaper?"). Do not show these answers anywhere in the photos or description.</p>
          {questions.map((q, i) => (
            <div key={i} className="row">
              <input className="grow" placeholder={`Question ${i + 1}`} value={q.questionText} maxLength={200} onChange={(e) => setQuestions(questions.map((x, n) => (n === i ? { ...x, questionText: e.target.value } : x)))} />
              <input className="grow" placeholder="Expected answer" value={q.expectedAnswer} maxLength={200} onChange={(e) => setQuestions(questions.map((x, n) => (n === i ? { ...x, expectedAnswer: e.target.value } : x)))} />
              {questions.length > 1 && <button type="button" className="sec" onClick={() => setQuestions(questions.filter((_, n) => n !== i))}>Remove</button>}
            </div>
          ))}
          {errors.questions && <div className="err">{errors.questions}</div>}
          {questions.length < 3 && <p><button type="button" className="sec" onClick={() => setQuestions([...questions, { questionText: '', expectedAnswer: '' }])}>Add question</button></p>}
        </>
      )}
      <p><button disabled={busy}>{busy ? 'Saving...' : 'Submit report'}</button></p>
    </form>
  );
}

const FLAG_REASONS = [['PROHIBITED_ITEM', 'Prohibited item'], ['SPAM_OR_FAKE', 'Spam or fake'], ['PERSONAL_INFO_EXPOSED', 'Personal info exposed'], ['OTHER', 'Other']];

// FR-23, FR-38, UC07, UC10, UC19
export function ItemDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data, error, loading, reload } = useLoad(`/items/${id}`);
  const act = useAction();
  const [answers, setAnswers] = useState({});
  const [lostItemId, setLostItemId] = useState('');
  const [edit, setEdit] = useState(null);
  const [flag, setFlag] = useState(null);
  const meta = useLoad('/meta');
  const [errs, setErrs] = useState({});

  if (loading || error) return <Loading loading={loading} error={error} />;
  const { item, isMine, myClaim, myLostItems, canReview } = data;

  const claim = () => act.run(async () => {
    try {
      const d = await api(`/items/${id}/claims`, { method: 'POST', body: { answers: item.questions.map((q) => ({ questionId: q.id, answerText: answers[q.id] || '' })), lostItemId: lostItemId || undefined } });
      nav('/dashboard');
      return d;
    } catch (e) { setErrs(e.fields || {}); throw e; }
  });
  const post = (path, okText) => act.run(async () => { await api(path, { method: 'POST' }); reload(); }, okText);
  const saveEdit = () => act.run(async () => {
    try { await api(`/items/${id}`, { method: 'PATCH', body: edit }); setEdit(null); reload(); } catch (e) { setErrs(e.fields || {}); throw e; }
  });

  return (
    <div className="card">
      <div><Pill v={item.type} /><Pill v={item.status} />{item.custody && <span className="pill">{item.custody === 'AT_DESK' ? 'At desk' : 'With finder'}</span>}</div>
      <h1>{item.title}</h1>
      <div className="gallery">{item.images.map((im) => <img key={im.url} src={im.url} alt="" />)}</div>
      <p>{item.description}</p>
      <p className="muted">{item.category.name} · {item.location.name}{item.locationDetail ? ` (${item.locationDetail})` : ''} · {day(item.eventDate)}</p>
      {item.custody === 'AT_DESK' && item.desk && <Msg kind="info">This item is at <strong>{item.desk.name}</strong>{item.desk.openingHours ? ` (${item.desk.openingHours})` : ''}. Bring your ID card and your handover code.</Msg>}
      <Msg>{act.error}</Msg><Msg kind="ok">{act.ok}</Msg>

      {isMine && item.status === 'OPEN' && !edit && (
        <div className="row">
          <button className="sec" onClick={() => { setErrs({}); setEdit({ title: item.title, description: item.description, categoryId: item.categoryId, locationId: item.locationId, locationDetail: item.locationDetail, eventDate: item.eventDate.slice(0, 10) }); }}>Edit</button>
          {item.type === 'LOST' && <button className="ok" onClick={() => post(`/items/${id}/recover`, 'Marked as recovered')}>I found it</button>}
          {(item.type === 'LOST' || item.custody === 'WITH_FINDER') && <button className="danger" onClick={() => window.confirm('Cancel this listing?') && post(`/items/${id}/cancel`, 'Listing cancelled')}>Cancel listing</button>}
        </div>
      )}
      {edit && (
        <div>
          <Field label="Title" name="title" form={edit} setForm={setEdit} errors={errs} />
          <Field label="Description" name="description" as="textarea" form={edit} setForm={setEdit} errors={errs} />
          <Field label="Category" name="categoryId" as="select" form={edit} setForm={setEdit} errors={errs}>{meta.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Field>
          <Field label="Location" name="locationId" as="select" form={edit} setForm={setEdit} errors={errs}>{meta.data?.locations.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Field>
          <Field label="Date" name="eventDate" type="date" form={edit} setForm={setEdit} errors={errs} />
          <p className="row"><button onClick={saveEdit} disabled={act.busy}>Save</button><button className="sec" onClick={() => setEdit(null)}>Close</button></p>
        </div>
      )}

      {isMine && item.type === 'FOUND' && <p><Link to="/dashboard">See claims on your dashboard</Link></p>}
      {canReview && !isMine && <p><Link to="/desk">Open the Desk Portal to review claims</Link></p>}

      {!isMine && item.type === 'FOUND' && item.status === 'OPEN' && !myClaim && (
        <div>
          <h2>This is mine</h2>
          <p className="muted">Answer the finder's questions. Only the right answers will convince them.</p>
          {item.questions.map((q) => (
            <div key={q.id}>
              <label>{q.questionText}</label>
              <input maxLength={200} value={answers[q.id] || ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />
              {errs[q.id] && <div className="err">{errs[q.id]}</div>}
            </div>
          ))}
          {myLostItems.length > 0 && (
            <><label>Link one of your lost listings (optional)</label>
              <select value={lostItemId} onChange={(e) => setLostItemId(e.target.value)}><option value="">None</option>{myLostItems.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select></>
          )}
          <p><button onClick={claim} disabled={act.busy}>Submit claim</button></p>
        </div>
      )}
      {myClaim && <Msg kind="info">You have a claim on this item (<Pill v={myClaim.status} />). <Link to={`/claims/${myClaim.id}`}>Open</Link></Msg>}

      {!isMine && (
        <div style={{ marginTop: 16 }}>
          {!flag ? <button className="sec" onClick={() => setFlag({ reason: 'SPAM_OR_FAKE', details: '' })}>Flag this listing</button> : (
            <div className="card">
              <Field label="Reason" name="reason" as="select" form={flag} setForm={setFlag}>{FLAG_REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Field>
              <Field label="Details (optional)" name="details" form={flag} setForm={setFlag} maxLength={300} />
              <p className="row"><button className="danger" onClick={() => act.run(async () => { await api(`/items/${id}/flags`, { method: 'POST', body: flag }); setFlag(null); }, 'Thanks, the administrators were told.')}>Send flag</button><button className="sec" onClick={() => setFlag(null)}>Close</button></p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
