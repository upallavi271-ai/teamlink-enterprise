import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import './clientPosts.css';
import ClientLoading from './ClientLoading.jsx'; // grey loading cards (2026-12-08)
import useReloadOnReturn from './useReloadOnReturn.js'; // read again when the app comes back after a while (2026-12-09)

// THE "SOCIAL POSTS" CLIENT LOGIN > MY SOCIAL ACCOUNTS (2026-11-25): the Facebook Pages / Instagram / X accounts TeamLink manages for the signed-in company, whether each is connected,
// and how many posts wait for approval / are about to go out / went out on it. Server: GET /api/portal/client/posts/accounts (marketing/clientPhone.js accounts()).
// + CONNECT YOUR ACCOUNTS (2026-12-08, marketing/clientSocial.js, /api/portal/client/social): the client signs in on Facebook's / Google's / LinkedIn's own page (never a password here),
// comes back to /client-accounts?facebook=pick&k=.. (ticks its Pages) or ?youtube=connected, and can remove the accounts it connected itself. X is not offered (paid per post).
const errOf = (e, d) => (e && e.response && e.response.data && e.response.data.error) || d;
const when = (iso) => { try { return iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : ''; } catch { return ''; } };
const ICON = { facebook: 'f', instagram: '◎', x: '𝕏', threads: '@', linkedin: 'in', youtube: '▶' };
// YouTube is not offered to clients until Google verifies TeamLink's app (8 Dec 2026): until then Google's sign-in says "Google hasn't verified this app"
// and "you shouldn't use it", which no client should see. Put ['youtube', 'YouTube'] back here after the verification (Google Cloud > OAuth consent screen).
const CONNECT = [['facebook', 'Facebook + Instagram'], ['linkedin', 'LinkedIn']];
const WORD = { facebook: 'Facebook', youtube: 'YouTube', linkedin: 'LinkedIn' };
const listOf = (a) => a.join(', ');

// what the sign-in page sent back in the address (?facebook=pick&k=.., ?youtube=connected, ?linkedin=failed&why=..)
function backFrom(search) {
  const q = new URLSearchParams(search || '');
  const p = CONNECT.map(([k]) => k).find((k) => q.get(k)); if (!p) return null;
  const s = q.get(p); const why = q.get('why') || '';
  if (p === 'facebook' && s === 'pick' && /^[a-f0-9]{24}$/.test(q.get('k') || '')) return { pick: q.get('k') };
  if (s === 'connected') return { tone: 'ok', text: `${WORD[p]} is connected.` };
  if (s === 'denied') return { tone: 'info', text: `You cancelled the ${WORD[p]} sign-in. Nothing was connected.` };
  if (s === 'nopages') return { tone: 'err', text: 'Facebook showed no Page. Sign in with the Facebook account that manages your Page.' };
  return { tone: 'err', text: `${WORD[p]} was not connected${why ? `: ${why}` : '.'}` };
}

export default function ClientAccounts() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [social, setSocial] = useState(null); // { ready: { facebook, youtube, linkedin } }
  const [note, setNote] = useState(null); // { tone, text }
  const [pick, setPick] = useState(null); // { k, pages: [{ id, name }], on: Set }
  const [busy, setBusy] = useState('');
  const [liPage, setLiPage] = useState('');
  const load = useCallback(() => api.get('/portal/client/posts/accounts').then((r) => { setD(r.data); setErr(''); }).catch((e) => setErr(errOf(e, 'Your accounts could not be opened just now. Please try again.'))), []);
  useEffect(() => { load(); }, [load]);
  useReloadOnReturn(load);
  useEffect(() => { api.get('/portal/client/social').then((r) => setSocial(r.data)).catch(() => setSocial(null)); }, []);
  useEffect(() => { // back from a sign-in page: read the address once, then clean it
    const b = backFrom(window.location.search); if (!b) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (!b.pick) { setNote(b); return; }
    api.get('/portal/client/social/facebook/pages', { params: { k: b.pick } })
      .then((r) => setPick({ k: b.pick, pages: r.data.pages || [], on: new Set((r.data.pages || []).map((p) => p.id)) }))
      .catch((e) => setNote({ tone: 'err', text: errOf(e, 'The list of your Pages could not be opened. Press Connect again.') }));
  }, []);
  const connect = async (platform) => {
    setBusy(platform); setNote(null);
    try { const r = await api.post('/portal/client/social/connect', { platform, pageId: platform === 'linkedin' && liPage.trim() ? liPage.trim() : undefined }); window.location.assign(r.data.url); } catch (e) { setNote({ tone: 'err', text: errOf(e, 'It could not be started just now. Please try again.') }); setBusy(''); }
  };
  const savePages = async () => {
    setBusy('pages');
    try {
      const r = await api.post('/portal/client/social/facebook/pages', { k: pick.k, ids: [...pick.on] });
      const x = r.data; const parts = [`Connected: ${listOf(x.added.map((a) => a.name))}.`];
      if (x.noInstagram.length) parts.push(`No Instagram account is linked to ${listOf(x.noInstagram)}.`);
      if (x.refused.length) parts.push(`Already connected for another company: ${listOf(x.refused)}.`);
      setNote({ tone: x.added.length ? 'ok' : 'err', text: parts.join(' ') }); setPick(null); await load();
    } catch (e) { setNote({ tone: 'err', text: errOf(e, 'Your Pages could not be connected. Press Connect again.') }); }
    setBusy('');
  };
  const remove = async (a) => {
    if (!window.confirm(`Remove ${a.name}? Posts will not go out on it any more.`)) return;
    setBusy(a.id);
    try { await api.delete(`/portal/client/social/${a.id}`); setNote({ tone: 'ok', text: `${a.name} is removed.` }); await load(); } catch (e) { setNote({ tone: 'err', text: errOf(e, 'It could not be removed just now.') }); }
    setBusy('');
  };
  const togglePage = (id) => setPick((p) => { const on = new Set(p.on); if (on.has(id)) on.delete(id); else on.add(id); return { ...p, on }; });
  if (err && !d) return <div className="cpx"><div className="cpx-msg err">{err} <button type="button" className="cpx-back" onClick={load}>Try again</button></div></div>;
  if (!d) return <ClientLoading label="Loading your accounts…" />;
  return (
    <div className="cpx">
      <h1>My social accounts</h1>
      <div className="cpx-sub">The accounts TeamLink posts on for {d.company}.</div>
      {note ? <div className={`cpx-msg ${note.tone}`} role="status" style={{ marginBottom: 12 }}>{note.text}</div> : null}
      {pick ? (
        <div className="cpx-card" aria-label="Pick your Pages"><div className="cpx-body">
          <h3 className="cpx-title">Pick your Pages</h3>
          {!pick.pages.length ? <div className="cpx-meta">Facebook showed no Page.</div> : pick.pages.map((p) => (
            <label key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', fontSize: 15 }}>
              <input type="checkbox" checked={pick.on.has(p.id)} onChange={() => togglePage(p.id)} /> {p.name}
            </label>
          ))}
          <button type="button" className="cpx-btn ok" disabled={busy === 'pages' || !pick.on.size} onClick={savePages}>{busy === 'pages' ? 'Connecting…' : `Connect ${pick.on.size} Page${pick.on.size === 1 ? '' : 's'}`}</button>
          <button type="button" className="cpx-btn plain" style={{ marginTop: 8 }} onClick={() => setPick(null)}>Cancel</button>
        </div></div>
      ) : null}
      <div className="cpx-stats">
        <div className="cpx-stat"><b>{d.counts.waiting}</b><span>Waiting for you</span></div>
        <div className="cpx-stat"><b>{d.counts.approved}</b><span>Approved</span></div>
        <div className="cpx-stat"><b>{d.counts.posted}</b><span>Posted</span></div>
      </div>
      {d.counts.waiting > 0 ? <Link className="cpx-btn" style={{ textDecoration: 'none', marginTop: 0, marginBottom: 14 }} to="/client-posts">Look at the {d.counts.waiting} post{d.counts.waiting === 1 ? '' : 's'} waiting for you</Link> : null}
      {d.accounts.length === 0 ? (
        <div className="cpx-card"><div className="cpx-body" style={{ textAlign: 'center', padding: '24px 14px' }}>
          <div className="cpx-empty-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" /></svg></div>
          <h3 className="cpx-title">No account is connected yet</h3>
          <div className="cpx-meta">Connect yours below, or ask your TeamLink contact.</div>
        </div></div>
      ) : (
        <div className="cpx-list">
          {d.accounts.map((a, i) => (
            <div className="cpx-card" key={`${a.platform}-${a.name}-${i}`}><div className="cpx-body">
              <div className="cpx-acct">
                <div className="cpx-ico" aria-hidden="true">{ICON[a.platform] || '●'}</div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <h3 className="cpx-title" style={{ marginBottom: 2 }}>{a.name}</h3>
                  <div className="cpx-meta">{a.platformWord}{a.username ? ` · @${a.username.replace(/^@/, '')}` : ''}{a.pageName && a.platform === 'instagram' ? ` · on the page ${a.pageName}` : ''}</div>
                </div>
                <span className={`cpx-chip ${a.connected ? 'green' : 'amber'}`}>{a.connected ? 'Connected' : 'Needs attention'}</span>
              </div>
              {!a.connected ? <div className="cpx-msg info">{a.statusWords}.</div> : null}
              <div className="cpx-kv">
                <span>Waiting for your approval</span><span>{a.waiting}</span>
                <span>Going out soon</span><span>{a.soon}</span>
                <span>Posted so far</span><span>{a.posted}</span>
                <span>Last post</span><span>{a.lastPostedAt ? (a.lastPostUrl ? <a href={a.lastPostUrl} target="_blank" rel="noopener noreferrer">{when(a.lastPostedAt)}</a> : when(a.lastPostedAt)) : '—'}</span>
              </div>
              {a.mine && a.id ? <button type="button" className="cpx-btn no" style={{ marginTop: 10, padding: '10px 14px', fontSize: 14 }} disabled={busy === a.id} onClick={() => remove(a)}>{busy === a.id ? 'Removing…' : 'Remove'}</button> : null}
            </div></div>
          ))}
        </div>
      )}
      {social && social.ready && CONNECT.some(([k]) => social.ready[k]) ? ( // only what can be connected now (2026-12-08)
        <>
          <h2>Connect your accounts</h2>
          <div className="cpx-card" aria-label="Connect your accounts"><div className="cpx-body">
            {CONNECT.filter(([k]) => social.ready[k]).map(([k, label]) => (
              <div key={k} style={{ padding: '8px 0', borderBottom: '1px solid #eef2f6' }}>
                <div className="cpx-acct">
                  <div className="cpx-ico" aria-hidden="true">{ICON[k]}</div>
                  <div style={{ minWidth: 0, flex: 1 }}><b>{label}</b></div>
                  {social.ready[k]
                    ? <button type="button" className="cpx-btn" style={{ width: 'auto', padding: '9px 16px', fontSize: 14, marginTop: 0 }} disabled={!!busy} onClick={() => connect(k)}>{busy === k ? 'Opening…' : 'Connect'}</button>
                    : <span className="cpx-chip">Not switched on yet</span>}
                </div>
                {k === 'linkedin' && social.ready.linkedin ? (
                  <label className="cpx-meta" style={{ display: 'block', marginTop: 6 }}>Company page number (optional)
                    <input value={liPage} inputMode="numeric" maxLength={15} onChange={(e) => setLiPage(e.target.value.replace(/\D/g, ''))} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', font: 'inherit' }} />
                  </label>
                ) : null}
              </div>
            ))}
            <div className="cpx-meta" style={{ marginTop: 10 }}>You sign in on the platform itself. TeamLink never sees your password.</div>
            <div className="cpx-meta">Instagram: a Business or Creator account linked to your Facebook Page.</div>
          </div></div>
        </>
      ) : null}
      {d.told.length > 0 ? (
        <>
          <h2>Pages you told us about</h2>
          <div className="cpx-card"><div className="cpx-body">{d.told.map((l) => <div key={l} className="cpx-preview" style={{ margin: '2px 0' }}>{l}</div>)}</div></div>
        </>
      ) : null}
      {d.recent.length > 0 ? (
        <>
          <h2>Recently posted</h2>
          <div className="cpx-list">{d.recent.map((r, i) => (
            <div className="cpx-card" key={`${r.title}-${i}`}><div className="cpx-body"><b>{r.title}</b><div className="cpx-meta">{r.at ? `${when(r.at)} · ` : ''}{r.on.join(', ')}</div></div></div>
          ))}</div>
        </>
      ) : null}
      {!d.postingOn ? <div className="cpx-msg info" style={{ marginTop: 14 }}>Posting by TeamLink is switched off at the moment. Approved posts are posted by our team by hand.</div> : null}
    </div>
  );
}
