import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../../api';
import { useAuth } from '../../context/AuthContext.jsx';
import './clientPosts.css';
import ClientLoading from './ClientLoading.jsx';
import ClientProjectPage from '../../components/omni/marketing/ClientProjectPage.jsx';

// THE CLIENT LOGIN'S "ASK FOR A POST" (2026-12-08). The "Social posts" client asks TeamLink for a new post from the app: what it is for, what it should say, picture / video,
// where, and by when. It goes into the team's AI Marketing > Client projects as a "Client portal" request (the team's bell rings), the same request the private request link makes,
// so nothing new on the server: POST /api/portal/client/creative starts it (routes/portalCreative.js, a started-and-not-sent one is reused), then the request is sent on its token
// (POST /api/public/mk-project/:token/request, marketing/projects.js publicSubmitRequest). "My requests" lists the company's projects; opening one shows the project page
// (progress, then the options to choose from: the choice is the approval).
//   ?new=1   the form        ?r=<token>   one request
const errOf = (e, d) => (e && e.response && e.response.data && e.response.data.error) || d;
const day = (iso) => { try { return iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }) : ''; } catch { return ''; } };
const dueWords = (s) => { try { return new Date(`${s}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }); } catch { return s; } };
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const KINDS = [['image', 'Picture'], ['video', 'Video'], ['both', 'Both']];
const WHERE = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['linkedin', 'LinkedIn'], ['x', 'X'], ['whatsapp', 'WhatsApp status']];
const STAGE = { invited: ['Not sent', 'amber'], request: ['Sent', 'blue'], working: ['In progress', 'blue'], awaiting_client: ['Choose one', 'amber'], approved: ['Approved', 'green'], posted: ['Posted', 'green'], declined: ['Not taken up', 'red'] };
const EMPTY = { occasion: '', brief: '', deliverable: 'image', platforms: ['instagram', 'facebook'], dueDate: '' };
const EMAIL = /^\S+@\S+\.\S+$/;

export default function ClientAsk() {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState('');
  const [kit, setKit] = useState(null); // the company's brand kit, shown on the form (2026-12-08)
  const open = sp.get('r') || '';
  const form = sp.get('new') === '1';
  const load = useCallback(() => api.get('/portal/client/creative').then((r) => { setD(r.data); setErr(''); }).catch((e) => setErr(errOf(e, 'Your requests could not be opened just now. Please try again.'))), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { window.scrollTo(0, 0); }, [open, form]);
  useEffect(() => { if (form) api.get('/portal/client/posts/brand').then((r) => setKit(r.data || null)).catch(() => setKit(null)); }, [form]);
  const go = (q) => { setErr(''); setSp(q); };
  const toggle = (k) => setF((x) => ({ ...x, platforms: x.platforms.includes(k) ? x.platforms.filter((p) => p !== k) : [...x.platforms, k] }));

  const send = async () => {
    setErr(''); setSent('');
    const occasion = f.occasion.trim(); const brief = f.brief.trim();
    if (occasion.length < 2) { setErr('Say what the post is for.'); return; }
    if (brief.length < 10) { setErr('Write what the post should say, in a sentence or two.'); return; }
    if (!f.platforms.length) { setErr('Pick where it will be posted.'); return; }
    setBusy(true);
    try {
      const s = await api.post('/portal/client/creative');
      const name = String((user && user.name) || '').trim();
      const email = String((user && user.email) || '').trim();
      await api.post(`/public/mk-project/${encodeURIComponent(s.data.token)}/request`, {
        occasion, brief, deliverable: f.deliverable, platforms: f.platforms, dueDate: f.dueDate,
        contactName: name.length >= 2 ? name : ((d && d.company) || 'Client'), contactEmail: EMAIL.test(email) ? email : '',
      });
      setF(EMPTY); setSent('Request sent. TeamLink will make it and send it to you to approve.'); go({}); load();
    } catch (e) { setErr(errOf(e, 'Your request could not be sent. Please try again.')); } finally { setBusy(false); }
  };

  if (err && !d) return <div className="cpx"><div className="cpx-msg err">{err} <button type="button" className="cpx-back" onClick={load}>Try again</button></div></div>;
  if (!d) return <ClientLoading label="Loading your requests…" />;

  if (open) {
    return (
      <div className="cpx">
        <button type="button" className="cpx-back" onClick={() => { go({}); load(); }}>← My requests</button>
        <ClientProjectPage token={open} embedded defaultName={(user && user.name) || ''} onChanged={load} />
      </div>
    );
  }

  if (form) {
    return (
      <div className="cpx">
        <button type="button" className="cpx-back" onClick={() => go({})}>← My requests</button>
        <h1>Ask for a post</h1>
        <div className="cpx-sub">{d.company}</div>
        <div className="cpx-card"><div className="cpx-body">
          <label className="cpx-label" htmlFor="ca-occ" style={{ marginTop: 0 }}>What is it for?</label>
          <input id="ca-occ" className="cpx-in" value={f.occasion} maxLength={120} onChange={(e) => setF({ ...f, occasion: e.target.value })} />
          <label className="cpx-label" htmlFor="ca-brief">What should it say?</label>
          <textarea id="ca-brief" value={f.brief} maxLength={3000} onChange={(e) => setF({ ...f, brief: e.target.value })} />
          <div className="cpx-label" id="ca-kind">Type</div>
          <div className="cpx-pills" role="group" aria-labelledby="ca-kind" style={{ marginTop: 6 }}>
            {KINDS.map(([k, l]) => <button type="button" key={k} className={`cpx-pill${f.deliverable === k ? ' on' : ''}`} aria-pressed={f.deliverable === k} onClick={() => setF({ ...f, deliverable: k })}>{l}</button>)}
          </div>
          <div className="cpx-label" id="ca-where">Where</div>
          <div className="cpx-pills" role="group" aria-labelledby="ca-where" style={{ marginTop: 6 }}>
            {WHERE.map(([k, l]) => <button type="button" key={k} className={`cpx-pill${f.platforms.includes(k) ? ' on' : ''}`} aria-pressed={f.platforms.includes(k)} onClick={() => toggle(k)}>{l}</button>)}
          </div>
          <label className="cpx-label" htmlFor="ca-due">Needed by (optional)</label>
          <input id="ca-due" className="cpx-in" type="date" min={todayIst()} value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />
          {kit ? (() => { const kc = kit.colors || {}; const has = !!(kit.logo || kc.primary || kc.secondary); return (
            <Link className="cpx-kit" to="/client-brand">
              {kit.logo ? <img src={kit.logo} alt="" /> : null}
              {['primary', 'secondary'].map((k) => (kc[k] ? <span key={k} className="cpx-dot" style={{ background: kc[k] }} /> : null))}
              <span className="cpx-kit-main">{has ? 'Your brand kit is used' : 'Add your logo and colours'}</span>
              <span className="cpx-row-go" aria-hidden="true">›</span>
            </Link>
          ); })() : null}
          {err ? <div className="cpx-msg err" role="alert">{err}</div> : null}
          <button type="button" className="cpx-btn ok" disabled={busy} onClick={send}>{busy ? 'Sending…' : 'Send request'}</button>
        </div></div>
      </div>
    );
  }

  const list = d.projects || [];
  const waiting = list.filter((p) => p.needsYou).length;
  return (
    <div className="cpx">
      <h1>Ask for a post</h1>
      <div className="cpx-sub">{d.company}</div>
      {sent ? <div className="cpx-msg ok" role="status">{sent}</div> : null}
      {err ? <div className="cpx-msg err">{err}</div> : null}
      <button type="button" className="cpx-btn" onClick={() => { setSent(''); go({ new: '1' }); }}>+ Ask for a post</button>
      <h2 className="cpx-h" style={{ marginTop: 22 }}>My requests{waiting ? <span className="cpx-chip amber" style={{ marginLeft: 8 }}>{waiting} need{waiting === 1 ? 's' : ''} you</span> : null}</h2>
      {!list.length ? (
        <div className="cpx-card"><div className="cpx-body" style={{ textAlign: 'center', padding: '28px 14px' }}>
          <h3 className="cpx-title">No requests yet</h3>
          <div className="cpx-meta">Your requests and where each one stands show here.</div>
        </div></div>
      ) : (
        <div className="cpx-rows">{list.map((p) => {
          const [word, tone] = STAGE[p.status] || [p.words, 'grey'];
          return (
            <button type="button" className="cpx-row" key={p.id} onClick={() => go({ r: p.token })} style={{ width: '100%', textAlign: 'left', font: 'inherit', cursor: 'pointer', ...(p.needsYou ? { borderColor: '#f59e0b', background: '#fffbeb' } : null) }}>
              <span className="cpx-row-thumb" aria-hidden="true">{p.status === 'posted' || p.status === 'approved' ? '✓' : '✎'}</span>
              <span className="cpx-row-main">
                <b className="cpx-row-title">{p.title}</b>
                <span className="cpx-meta">{[p.dueDate ? `Needed by ${dueWords(p.dueDate)}` : '', p.updatedAt ? `Updated ${day(p.updatedAt)}` : ''].filter(Boolean).join(' · ')}</span>
                <span className="cpx-row-tags"><span className={`cpx-chip ${tone}`}>{word}</span></span>
              </span>
              <span className="cpx-row-go" aria-hidden="true">›</span>
            </button>
          );
        })}</div>
      )}
    </div>
  );
}
