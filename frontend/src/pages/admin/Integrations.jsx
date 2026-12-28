import { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import { useJobPortalUrl } from '../JobPortalRedirect.jsx';
import BiometricPanel from './BiometricPanel.jsx';
import JobPortalSyncPanel from '../ats/JobPortalSyncPanel.jsx';
import PortalImportsPanel from './PortalImportsPanel.jsx'; // Job Portal: who imported how much (2026-11-20)
// Health tab (change list 2026-10-03 §16): Job Portal / Email / eSSL / AI in plain words.
import IntegrationHealthPanel from './IntegrationHealth.jsx';
// Save & Post (2026-10-05): a job board's own details panel on its card.
import JobBoardIntegration from '../../components/jobs/JobBoardIntegration.jsx';
// Naukri: every method, what works, what needs Naukri's account, what Naukri does not offer.
import NaukriMethods from '../../components/jobs/NaukriMethods.jsx';
import ListFilterBar, { useListFilters, ListEmpty } from '../../components/ui/ListFilters.jsx';
import Pager, { usePaged, PAGE_SIZES } from '../../components/Pager.jsx';
// WhatsApp & SMS: send straight from TeamLink (providers, QR-link prototype, Android phone, Communication log).
import CommCenter from '../../components/comm/CommCenter.jsx';
// SMS Push Platform (web.smsgw.in): status, send, templates, history, dashboard (Admin / Super Admin).
import SmsPlatform from '../../components/comm/SmsPlatform.jsx';
import RcsAdmin from '../../components/rcs/RcsAdmin.jsx';
// Exotel AI Calling settings (its own tab; the secrets are encrypted on the server and never come back).
import AiCallingAdmin from '../../components/aicalling/AiCallingAdmin.jsx';
// Job portals (Naukri / Foundit / Shine logins, switches, words) for the job publishing engine: Super Admin and Admin only.
import JobPortalsAdmin from '../../components/jobpublish/JobPortalsAdmin.jsx';
// Job Portal settings (the portal admin's Integrations module, run from here: job sites, Naukri & Shine mailboxes,
// Email/SMS/WhatsApp, AI screening): Super Admin and Admin only.
import JobPortalSettings from '../../components/jobpublish/JobPortalSettings.jsx';
// Omni-Channel (2026-10-30): the same Email / SMS / WhatsApp as TeamLink, and what Omni-Channel connected itself.
import OmniChannelIntegrations from './OmniChannelIntegrations.jsx';
// Facebook (2026-10-30): the whole connection as numbered steps.
import FacebookSetup from './FacebookSetup.jsx'; // eslint-disable-line no-unused-vars
// Social Media (2026-10-30): Facebook / Instagram / Threads tabs, many accounts each.
import SocialMedia from './SocialMedia.jsx';
import AiMarketingPlatform from './AiMarketingPlatform.jsx';
// ViciDial (office dialer) click to dial (2026-11-24): server, API user, encrypted password, On/Off, each person's agent ID. Admin only (the card hides itself otherwise).
import VicidialCard from '../../components/browsercall/VicidialCard.jsx';
import { useAuth } from '../../context/AuthContext';
import Combo from '../../components/Combo.jsx';

// Integrations — the prototype's integrationsView() (line 10367).
//
// Two separate screens on their own tabs: the connection catalogue for every
// outside channel (adminIntegrationsCatalog, line 10314) and the Job Portal
// synchronisation (integJobPortalView, line 10394), which has its own status,
// controls and sync log.
//
// WHAT IS REAL. Two channels really talk to the outside world and are badged
// "Live": Email (SMTP), which nodemailer uses to send candidate messages, and
// the AI Assistant (Anthropic), which answers free-text questions. Everything
// else is still Demo / Simulated and keeps saying so. The Job Portal is real
// but its synchronisation is not; see the SYNC SEAM note below.
//
// SECRETS ARE NEVER ON THIS PAGE. The server sends non-secret fields and, for
// each credential field, a masked hint ("••••••a91f") in `secretHints` — never
// the value. A blank credential box therefore means "leave the stored one
// alone", which is what the placeholder says; typing "-" clears it.

function stateClass(state) {
  if (state === 'Connected') return 'active';
  if (state === 'Expired' || state === 'Reconnect Required' || state === 'Offline' || state === 'Inactive') return 'rejected';
  return 'pending';
}

// SMS GATEWAY FORM HELPERS (2026-10-27): the provider dropdown's value from whatever was stored ("SMSGW", "sms push platform" ...), and the
// fields one provider uses (the others stay saved, only hidden). Mirrors utils/smsGateway.js providerOf.
function providerChoice(raw, choices) {
  const p = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const hit = p.startsWith('MSG91') ? 'MSG91' : (p.startsWith('FAST2') ? 'Fast2SMS' : (p.startsWith('TWILIO') ? 'Twilio'
    : (p.startsWith('SMSGW') || p.startsWith('SMSPUSH') || p.startsWith('PUSH') ? 'SMS Push Platform' : '')));
  return (choices || []).includes(hit) ? hit : '';
}
function visibleFields(channel, values) {
  const bp = channel.byProvider;
  if (!bp) return channel.fields;
  const choice = providerChoice(values[bp.field], (channel.choices || {})[bp.field]);
  const show = new Set([...(bp.shared || []), ...((bp.groups || {})[choice] || [])]);
  return channel.fields.filter(([label]) => show.has(label));
}

// Test SMS on the SMS Gateway form: a real send through the saved settings to the admin's own number; the answer says what the provider did.
function SmsTestBox() {
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  async function send() {
    if (busy) return;
    setMsg(null);
    if (!to.trim()) { setMsg({ ok: false, text: 'Enter your own mobile number for the test.' }); return; }
    setBusy(true);
    try {
      const r = await api.post('/admin/integrations/sms/test-message', { to: to.trim(), text: text.trim() });
      setMsg({ ok: true, text: `${r.data.status || 'Accepted by Provider'}${r.data.providerRef ? ` · reference ${r.data.providerRef}` : ''}. Delivered shows only after the provider's delivery report (SMS Push Platform > History).` });
    } catch (e) {
      const d = (e.response && e.response.data) || {};
      // the provider's own answer, word for word (login details blanked by the server), under the plain-words reason
      setMsg({ ok: false, text: `${d.status || d.outcome || 'Failed'}: ${d.error || e.message}${d.providerResponse ? ` - Provider answer: ${d.providerResponse}` : ''}` });
    } finally { setBusy(false); }
  }
  return (
    <div className="field" style={{ borderTop: '1px solid var(--line, #e5e7eb)', paddingTop: 10, marginTop: 6 }}>
      <label>Test SMS (save first; this sends one real SMS)</label>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 6 }}>
        <input type="tel" placeholder="Your own mobile number, e.g. 98XXXXXXXX" value={to} onChange={(e) => setTo(e.target.value)} />
        <textarea rows={2} placeholder="The message. For SMS Push Platform / MSG91 type the exact text of the approved Bulk / General DLT template." value={text} onChange={(e) => setText(e.target.value)} />
        <div><button type="button" className="btn btn-sm" disabled={busy} onClick={send}>{busy ? 'Sending…' : 'Send test SMS'}</button></div>
      </div>
      {msg && <div className={`notice ${msg.ok ? 'green' : 'red'}`} style={{ marginTop: 6 }}><span>{msg.text}</span></div>}
    </div>
  );
}

// The SMS templates (DLT id) the saved sender can send, on the SMS Gateway form too (founder 2026-11-03: the templates must show
// wherever SMS is). Same list as Integrations > SMS > Templates, which also holds the ones made in Omni-Channel (utils/smsOmniSync.js).
function SmsTemplatesMini() {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    api.get('/messaging/templates', { params: { channel: 'SMS' } })
      .then((r) => setRows((r.data.templates || []).filter((t) => t.dltTemplateId && t.active)))
      .catch(() => setRows([]));
  }, []);
  return (
    <div className="field" style={{ borderTop: '1px solid var(--line, #e5e7eb)', paddingTop: 10, marginTop: 6 }}>
      <label>SMS templates this sender can send ({rows ? rows.length : '…'})</label>
      {!rows ? <div className="muted">Loading…</div> : !rows.length ? (
        <div className="muted">No SMS template with a DLT Template ID yet. Add one on the SMS tab (Templates) or in Omni-Channel &gt; Templates &gt; SMS.</div>
      ) : (
        <div style={{ maxHeight: 180, overflowY: 'auto' }}>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th>Name</th><th>DLT Template ID</th><th>Sender</th><th>From</th></tr></thead>
            <tbody>{rows.map((t) => (
              <tr key={t.id} title={t.body}><td>{t.name}</td><td>{t.dltTemplateId}</td><td>{t.senderId || 'the Sender ID above'}</td><td>{t.purpose === 'CUSTOM_FROM_OMNI_CHANNEL' ? 'Omni-Channel' : 'TeamLink'}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function Integrations() {
  // Administration → Integrations → Job Portal is ?tab=jobportal (the admin
  // dashboard's job-source status links there); /ats/job-portal opens on it.
  const [searchParams] = useSearchParams();
  const { pathname } = useLocation();
  // Health opens first: what is broken and how to fix it (?tab=health|connections|jobportal).
  const [tab, setTab] = useState(() => (
    searchParams.get('tab') === 'jobportal' || pathname.startsWith('/ats/job-portal') ? 'jobportal'
      : searchParams.get('tab') === 'connections' ? 'connections' : searchParams.get('tab') === 'messaging' ? 'messaging' : ['jobportals', 'portal', 'mailboxes'].includes(searchParams.get('tab')) ? 'jobportals' : searchParams.get('tab') === 'aicalling' ? 'aicalling' : searchParams.get('tab') === 'sms' ? 'sms' : searchParams.get('tab') === 'rcs' ? 'rcs' : searchParams.get('tab') === 'omni' ? 'omni' : searchParams.get('tab') === 'aimarketing' ? 'aimarketing' : (['facebook', 'social'].includes(searchParams.get('tab')) || searchParams.get('facebook')) ? 'facebook' : 'health'));
  const { user: me } = useAuth();
  const mayJobPortals = !!me && (['SUPER_ADMIN', 'ADMIN'].includes(me.role) || ['SUPER_ADMIN', 'ADMIN'].includes(me.atsRole));
  const [data, setData] = useState(null);
  const [jp, setJp] = useState(null);
  const [configuring, setConfiguring] = useState(null); // { channel, values }
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [mail, setMail] = useState(null); // GET /admin/integrations/email/status
  const [testTo, setTestTo] = useState('');
  const [sending, setSending] = useState(false);
  // "Connect with Facebook" (Social Media card): the address to register in the Meta app, and the Pages to pick after Facebook's login
  const [fbUri, setFbUri] = useState(null);
  const [fbPick, setFbPick] = useState(null); // { k, pages }
  const [fbTick, setFbTick] = useState({}); // Page id -> ticked (many Pages at once)
  const [socialKey, setSocialKey] = useState(0);

  function load() {
    api.get('/admin/integrations').then((res) => setData(res.data)).catch(() => setError('Could not load the integration catalogue.'));
    api.get('/admin/integrations/job-portal').then((res) => setJp(res.data)).catch(() => setJp(null));
    api.get('/admin/integrations/email/status').then((res) => setMail(res.data)).catch(() => setMail(null));
  }
  useEffect(load, []);

  // Facebook sends the browser back here (?facebook=pick&k=... | denied | nopages | failed&why=...): say what happened, then clean the address
  useEffect(() => {
    const fb = searchParams.get('facebook');
    if (!fb) return;
    const k = searchParams.get('k');
    const why = searchParams.get('why');
    try { window.history.replaceState({}, '', window.location.pathname); } catch { /* address bar only */ }
    if (fb === 'pick' && k) {
      api.get('/admin/integrations/social/facebook/pending', { params: { k } })
        .then((r) => setFbPick({ k, pages: r.data.pages || [] }))
        .catch((err) => setError(err.response?.data?.error || 'Could not read the Pages from Facebook.'));
    } else if (fb === 'denied') setError('Facebook sign-in was cancelled. Nothing was connected.');
    else if (fb === 'nopages') setError('Facebook did not list any Page for this login. Sign in with the Facebook account that manages the Page, and tick the Page when Facebook asks.');
    else setError(`Facebook did not connect: ${why || 'the sign-in did not finish.'}`);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connectFacebook() {
    setError(''); setNotice('');
    try {
      const v = configuring ? configuring.values : {};
      const r = await api.post('/admin/integrations/social/facebook/start', { values: { 'Meta App ID': v['Meta App ID'], 'Meta App secret': v['Meta App secret'] } });
      window.location.href = r.data.url; // Facebook's own login page
    } catch (err) { setError(err.response?.data?.error || 'Could not start the Facebook sign-in.'); }
  }
  async function pickFacebookPage(page) {
    const k = fbPick.k;
    const ids = page ? [page.id] : fbPick.pages.filter((p) => fbTick[p.id]).map((p) => p.id);
    if (!ids.length) { setError('Tick at least one Page.'); return; }
    setFbPick(null); setFbTick({});
    await run(() => api.post('/admin/social-accounts/facebook/select', { k, pageIds: ids }), (r) => (r.data && r.data.message) || 'Facebook Pages connected.');
    setSocialKey((n) => n + 1);
  }

  // Send test email — the proof that the SMTP configuration works. On failure
  // it shows the PROVIDER's own error, not a generic one.
  async function sendTestEmail() {
    setError(''); setNotice(''); setSending(true);
    try {
      const res = await api.post('/admin/integrations/email/test-message', { to: testTo.trim() });
      setNotice(`Test email accepted by the provider for ${res.data.to}${res.data.providerRef ? ` (ref ${res.data.providerRef})` : ''}.`);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'The test email could not be sent.');
      load();
    } finally { setSending(false); }
  }

  async function run(fn, message) {
    setError(''); setNotice('');
    try { const r = await fn(); if (message) setNotice(typeof message === 'function' ? message(r) : message); load(); return r; } catch (err) {
      setError(err.response?.data?.error || 'That action could not be completed.');
      return null;
    }
  }

  async function openHistory(channel) {
    setError('');
    try {
      const res = await api.get(`/admin/integrations/${channel.id}/history`, { params: { limit: 200 } });
      setHistory(res.data);
    } catch (err) { setError('Could not load the sync history.'); }
  }

  // ?tab=connections&channel=<id> (the ATS app catalogue's "Set up" links, ATS wave 2 Z): open that card's Configure window once
  const [askedChannel, setAskedChannel] = useState(() => searchParams.get('channel') || '');
  useEffect(() => {
    if (!askedChannel || !data || !data.channels) return;
    const c = data.channels.find((x) => x.id === askedChannel);
    setAskedChannel('');
    if (c) { setTab('connections'); openConfigure(c); }
  }, [askedChannel, data]); // eslint-disable-line react-hooks/exhaustive-deps

  // A secret field opens EMPTY — the server never sends the value, only a
  // masked hint, and blank means "keep what is stored".
  function openConfigure(c) {
    setError(''); setNotice(''); // a message from an earlier action must not greet the person inside this box
    if (c.id === 'social') api.get('/admin/integrations/social/facebook/redirect-uri').then((r) => setFbUri(r.data)).catch(() => setFbUri(null));
    setConfiguring({
      channel: c,
      // a HINT (c.hints) is only greyed text, never a value; a stored value equal to its hint was a mistake of the old form and opens empty
      values: Object.fromEntries(c.fields.map(([label, ph]) => {
        const stored = c.values[label] || '';
        if ((c.secretFields || []).includes(label)) return [label, ''];
        if ((c.hints || []).includes(label)) return [label, stored && stored.trim() === String(ph || '').trim() ? '' : stored];
        return [label, stored || ph || ''];
      })),
    });
  }

  async function saveConfigure() {
    const bio = configuring.channel.id === 'biometric';
    const ok = await run(
      () => api.put(`/admin/integrations/${configuring.channel.id}/configure`, { values: configuring.values }),
      bio
        ? (r) => `Biometric device ${r.data.device?.serialNumber} saved — ${r.data.state}.`
        : configuring.channel.id === 'sms'
          ? 'SMS settings checked on the server and switched on. Send a test SMS to your own number to prove the login, sender ID and DLT details.'
          : configuring.channel.id === 'whatsapp'
          ? (r) => (r.data && r.data.waCheck && r.data.waCheck.summary) || 'WhatsApp saved.'
          : `${configuring.channel.name} connected (configuration saved — no live call made).`,
    );
    if (ok) setConfiguring(null);
  }

  // THE FILTER STANDARD for the channel catalogue: Search · Group · Status ·
  // Mode (Live / Demo). Filtered here — the catalogue is loaded whole.
  const lf = useListFilters(data ? data.channels : [], [
    { key: 'q', type: 'search', placeholder: 'Search channel…', get: (c) => `${c.name} ${c.desc || ''} ${c.group || ''}` },
    { key: 'group', label: 'Group', allLabel: 'All groups', primary: true, get: (c) => c.group, options: data ? data.groups : [] },
    { key: 'state', label: 'Status', allLabel: 'All statuses', primary: true, get: (c) => c.state },
    { key: 'mode', label: 'Mode', allLabel: 'Live or demo', primary: true,
      options: [{ value: 'live', label: 'Live' }, { value: 'demo', label: 'Demo' }],
      match: (c, v) => (v === 'live') === !!c.live },
  ]);

  if (!data) return <div className="page-head"><h1>Integrations</h1></div>;

  const jpStats = data.jobPortal;
  const bioChannel = data.channels.find((c) => c.id === 'biometric');
  // `failed` = records still failing; `portalError` = the last run could not
  // reach the portal at all (shown as that, not as a pile of "failed" items).
  const jpBadge = jpStats.failed
    ? { cls: 'rejected', txt: `${jpStats.failed} failed` }
    : jpStats.portalError
      ? { cls: 'rejected', txt: 'Last sync failed' }
      : { cls: jp && jp.status === 'Connected' ? 'active' : 'pending', txt: jp ? jp.status : 'Not Connected' };

  return (
    <div>
      <div className="page-head">
        <div><h1>Integrations</h1>
          <div className="page-sub">{tab === 'health' ? 'Is every connection working? What to fix.' : tab === 'rcs' ? 'RCS (rich messages) through rcssms.in: test send, templates, the message log and who may send.' : tab === 'omni' ? 'Omni-Channel uses the same Email, SMS and WhatsApp as TeamLink. Connect them once, here.' : tab === 'aimarketing' ? 'The outside AI platform that makes the pictures and videos of Omni-Channel > AI Marketing. Connect it once, here.' : tab === 'facebook' ? 'Facebook Pages, Instagram, Threads and LinkedIn: connect as many accounts as you have; the default one is used for job posts (and Omni-Channel for the first three).' : tab === 'jobportals' ? 'Naukri and Shine: the response mailboxes and their recruiters, job sites, email, SMS and WhatsApp of the Job Portal, and AI screening.' : tab === 'messaging' ? 'Send WhatsApp and SMS straight from TeamLink, and see every message in the Communication log.' : tab === 'connections'
            ? 'Every outside channel the platform talks to — messaging, email, calling, scheduling, job boards, storage, finance and developer access.'
            : 'Synchronisation between the TeamLink Job Portal and this ATS — status, controls and the record of every sync.'}</div></div>
      </div>

      <div className="tabs" style={{ marginBottom: 16 }}>
        <div className={`tab${tab === 'health' ? ' active' : ''}`} onClick={() => setTab('health')}>
          Health
        </div>
        <div className={`tab${tab === 'connections' ? ' active' : ''}`} onClick={() => setTab('connections')}>
          Connections — all channels <span className="status active">{data.connected} of {data.total}</span>
        </div>
        <div className={`tab${tab === 'messaging' ? ' active' : ''}`} onClick={() => setTab('messaging')}>
          WhatsApp &amp; SMS
        </div>
        {mayJobPortals && (
          <div className={`tab${tab === 'sms' ? ' active' : ''}`} onClick={() => setTab('sms')}>
            SMS Push Platform
          </div>
        )}
        {mayJobPortals && (
          <div className={`tab${tab === 'rcs' ? ' active' : ''}`} onClick={() => setTab('rcs')}>
            RCS
          </div>
        )}
        <div className={`tab${tab === 'aicalling' ? ' active' : ''}`} onClick={() => setTab('aicalling')}>
          AI Calling
        </div>
        {mayJobPortals && (
          <div className={`tab${tab === 'jobportals' ? ' active' : ''}`} onClick={() => setTab('jobportals')}>
            Job portals
          </div>
        )}
        {mayJobPortals && (
          <div className={`tab${tab === 'facebook' ? ' active' : ''}`} onClick={() => setTab('facebook')}>
            Social Media
          </div>
        )}
        {mayJobPortals && (
          <div className={`tab${tab === 'omni' ? ' active' : ''}`} onClick={() => setTab('omni')}>
            Omni-Channel
          </div>
        )}
        {mayJobPortals && (
          <div className={`tab${tab === 'aimarketing' ? ' active' : ''}`} onClick={() => setTab('aimarketing')}>
            AI Marketing
          </div>
        )}
        <div className={`tab${tab === 'jobportal' ? ' active' : ''}`} onClick={() => setTab('jobportal')}>
          Job Portal <span className={`status ${jpBadge.cls}`}>{jpBadge.txt}</span>
        </div>
      </div>

      {tab === 'messaging' && <CommCenter />}
      {tab === 'sms' && mayJobPortals && <SmsPlatform onOpenSettings={() => setTab('connections')} />}
      {tab === 'rcs' && mayJobPortals && <RcsAdmin />}
      {tab === 'aicalling' && <AiCallingAdmin />}
      {tab === 'omni' && mayJobPortals && <OmniChannelIntegrations canConfigure={mayJobPortals} />}
      {tab === 'aimarketing' && mayJobPortals && <AiMarketingPlatform />}
      {tab === 'facebook' && mayJobPortals && <SocialMedia initialSub={searchParams.get('sub') || 'facebook'} reloadKey={`${socialKey}-${data ? data.connected : 0}`} />}
      {tab === 'jobportals' && mayJobPortals && <JobPortalSettings initial={searchParams.get('tab') === 'mailboxes' ? 'mailboxes' : searchParams.get('sub') || 'mailboxes'} legacy={<JobPortalsAdmin />} />}

      {tab !== 'health' && tab !== 'messaging' && tab !== 'jobportals' && tab !== 'aicalling' && tab !== 'sms' && tab !== 'rcs' && tab !== 'omni' && tab !== 'facebook' && <div className="small-muted" style={{ fontSize: 12.5, lineHeight: 1.6, margin: '-4px 0 14px' }}>
        {tab === 'jobportal'
          ? "Job Portal sync status, errors and logs — whether the portal answers, requirements that did not reach it (with Retry), what has come across and the log of every record. Publishing is done per requirement; the applications themselves are screened in Candidates & Pipeline → Job Portal Candidates. The portal's own connection and credentials sit on the Connections tab, under Job Boards."
          : 'The connection side of every channel — switch one on, add its credentials, test it or disconnect it. What actually syncs from the TeamLink Job Portal is on the Job Portal tab.'}
      </div>}

      {/* 2026-11-24: the result of Save / Test / Connect used to appear here, at the very top of a page about 19,000 px tall, while the card is far below: "nothing happened".
          The message now sticks to the top of the screen while it is shown (and has a close button); an error of Save & Connect is also shown inside the box (below). */}
      {(error || notice) && (
        <div role="status" style={{ position: 'sticky', top: 64, zIndex: 25, marginBottom: 12 }}>
          {error && (
            <div className="notice red" style={{ boxShadow: '0 2px 10px rgba(0,0,0,.15)', background: '#fdecea' }}>
              <span style={{ flex: 1 }}>{error}</span>
              <button type="button" className="btn btn-sm btn-ghost" aria-label="Close this message" onClick={() => { setError(''); setNotice(''); }}>✕</button>
            </div>
          )}
          {notice && (
            <div className="notice" style={{ boxShadow: '0 2px 10px rgba(0,0,0,.15)', background: '#eef4ff', marginTop: error ? 6 : 0 }}>
              <span style={{ flex: 1 }}>{notice}</span>
              <button type="button" className="btn btn-sm btn-ghost" aria-label="Close this message" onClick={() => { setError(''); setNotice(''); }}>✕</button>
            </div>
          )}
        </div>
      )}

      {tab === 'connections' && mail && <EmailPanel
        mail={mail}
        testTo={testTo}
        setTestTo={setTestTo}
        sending={sending}
        onSend={sendTestEmail}
        onRunWorker={() => run(
          () => api.post('/admin/integrations/email/worker/run'),
          (r) => `Worker: ${r.data.sent} sent, ${r.data.retried} retrying, ${r.data.failed} failed, ${r.data.held} held with no provider.`,
        )}
      />}

      {tab === 'connections' && <VicidialCard />}

      {tab === 'connections' && bioChannel && (
        <BiometricPanel onConfigure={() => openConfigure(bioChannel)} onChanged={load} />
      )}

      {tab === 'messaging' || tab === 'jobportals' || tab === 'aicalling' || tab === 'sms' || tab === 'rcs' || tab === 'omni' || tab === 'facebook' ? null : tab === 'health' ? <IntegrationHealthPanel /> : tab === 'connections' ? (
        <div className="panel panel-pad">
          <h3 style={{ fontSize: 14, marginBottom: 2 }}>Integrations</h3>
          <div className="cell-muted" style={{ fontSize: 12.5, marginBottom: 10 }}>
            {data.connected} of {data.total} channels connected. Enable a channel and add its credentials to switch it on for every product.
          </div>
          <ListFilterBar lf={lf} storageKey="admin-integrations" noun="channels" />
          {lf.rows.length === 0 && <ListEmpty lf={lf} noun="channels" />}
          {data.groups.map((g) => {
            const items = lf.rows.filter((c) => c.group === g);
            if (!items.length) return null;
            return (
              <div key={g}>
                <div className="section-label" style={{ margin: '16px 0 4px' }}>{g}</div>
                {items.map((c) => (
                  <div key={c.id}>
                    <div className="assign-row">
                      <span style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flex: 1, minWidth: 260 }}>
                        <span style={{ fontSize: 17, lineHeight: 1.2 }}>{c.glyph}</span>
                        <span><b>{c.name}</b><br />
                          <span className="cell-muted" style={{ fontSize: 11.5 }}>{c.desc}</span></span>
                      </span>
                      <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <span className={`status ${stateClass(c.state)}`}>{c.state}</span>
                        {c.live
                          ? <span className="status active" title="This channel really contacts the provider.">Live</span>
                          : <span className="status pending">Demo</span>}
                        {c.lastTestResult && (
                          <span
                            className="cell-muted"
                            title={`Last test ${c.lastTest} — ${c.lastTestResult}`}
                            style={{ fontSize: 11, maxWidth: 210, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                          >
                            Last test {c.lastTestResult}
                          </span>
                        )}
                        {c.lastSync && (
                          <span className="cell-muted" style={{ fontSize: 11 }}>
                            Last sync {c.lastSync} · {c.recordsSynced} ok / {c.recordsFailed} failed
                          </span>
                        )}
                        {c.id === 'biometric' ? (
                          <button className="btn btn-sm" onClick={() => run(() => api.post(`/admin/integrations/${c.id}/test`), (r) => `${c.name}: ${r.data.result}`)}>Test</button>
                        ) : c.state === 'Connected' ? (
                          <>
                            {!c.live && (
                              <button className="btn btn-sm" onClick={() => run(() => api.post(`/admin/integrations/${c.id}/sync`), (r) => `${c.name}: ${r.data.synced} synced, ${r.data.failed} failed (Demo).`)}>Sync Now</button>
                            )}
                            <button className="btn btn-sm" onClick={() => run(() => api.post(`/admin/integrations/${c.id}/test`), (r) => `${c.name}: ${r.data.result}`)}>Test</button>
                            {c.id === 'ai-claude' && (
                              <button className="btn btn-sm" onClick={() => run(() => api.post('/admin/integrations/ai-claude/test-message'), (r) => `Claude replied: “${r.data.reply}” (${r.data.model}).`)}>Ask the model</button>
                            )}
                            <button className="btn btn-sm btn-ghost" onClick={() => run(() => api.post(`/admin/integrations/${c.id}/disconnect`), `${c.name} disconnected.`)}>Disconnect</button>
                          </>
                        ) : c.jobBoard ? null : (
                          <button className="btn btn-sm btn-primary" onClick={() => run(() => api.post(`/admin/integrations/${c.id}/connect`), `${c.name} connected — Demo / Simulated, no live API call was made.`)}>
                            {c.state === 'Not Connected' ? 'Connect' : 'Reconnect'}
                          </button>
                        )}
                        {/* where the usage is shown (founder 2026-12-19): the existing AI governance screen, AI calls tab */}
                        {c.id === 'ai-claude' && <Link className="btn btn-sm" to="/admin/ai-governance?tab=calls" title="How many times Claude answered, the tokens it used and about what that cost this month">Claude usage →</Link>}
                        <button className="btn btn-sm" onClick={() => openHistory(c)}>History</button>
                        <button className="btn btn-sm" onClick={() => openConfigure(c)}>Configure →</button>
                      </span>
                    </div>
                    {c.error && !c.jobBoard && <div className="cell-muted" style={{ padding: '0 18px 10px', fontSize: 11.5, color: 'var(--red)' }}>{c.error}</div>}
                    {c.jobBoard && <JobBoardIntegration channel={c} run={run} onConfigure={openConfigure} reloadKey={`${c.state}|${c.lastTest || ''}|${c.lastSync || ''}`} />}
                    {c.mailboxes && (
                      <div className="cell-muted" style={{ padding: '0 18px 10px', fontSize: 12 }}>
                        {c.mailboxes.connected
                          ? `Connected through ${c.mailboxes.connected} response mailbox${c.mailboxes.connected === 1 ? '' : 'es'} (the Job Portal reads the ${c.name} response mails${c.mailboxes.lastRead ? `, last read ${new Date(c.mailboxes.lastRead).toLocaleString('en-IN')}` : ''}).`
                          : `No ${c.name} response mailbox is connected yet - connect one in Naukri & Shine mailboxes to bring ${c.name} responses in.`}
                        {c.mailboxes.failing > 0 && <div style={{ color: 'var(--red)' }}>{`${c.mailboxes.failing} mailbox${c.mailboxes.failing === 1 ? '' : 'es'} failing: `}{c.mailboxes.failingList.map((m) => `${m.address}${m.recruiter ? ` (${m.recruiter})` : ''} - ${m.error}`).join('; ')}</div>}
                      </div>
                    )}
                    {c.id === 'naukri' && <NaukriMethods />}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <JobPortalTab jp={jp} stats={jpStats} run={run} />
      )}

      {configuring && (
        <Modal
          title={`${configuring.channel.glyph} ${configuring.channel.name}`}
          onClose={() => setConfiguring(null)}
          foot={<>
            <button className="btn" onClick={() => setConfiguring(null)}>Cancel</button>
            <button className="btn btn-primary" onClick={saveConfigure}>Save &amp; Connect</button>
          </>}
        >
          {error && <div className="notice red" role="alert" style={{ marginBottom: 10, background: '#fdecea' }}>{error}</div>}
          <div className="cell-muted" style={{ fontSize: 12, marginBottom: 10 }}>{configuring.channel.desc}</div>
          {configuring.channel.id === 'social' && (
            <div style={{ border: '1px solid #cfe0ff', background: '#f5f9ff', borderRadius: 8, padding: 12, marginBottom: 12 }}>
              <b>Easy way: Connect with Facebook</b>
              <div className="small-muted" style={{ margin: '4px 0 8px' }}>
                Type the Meta App ID and App secret below (Meta for Developers, your app, Settings, Basic; a blank App secret uses the WhatsApp card&apos;s), press the button,
                sign in on Facebook&apos;s own page and tick your Page. TeamLink never sees your Facebook password. The Page ID and token boxes fill themselves.
              </div>
              <button type="button" className="btn btn-primary" onClick={connectFacebook}>Connect with Facebook</button>
              {fbUri && (
                <div className="small-muted" style={{ marginTop: 8, fontSize: 11.5 }}>
                  One-time step in your Meta app: Facebook Login, Settings, &quot;Valid OAuth Redirect URIs&quot;, add exactly:<br />
                  <code style={{ userSelect: 'all', wordBreak: 'break-all' }}>{fbUri.redirectUri}</code>
                </div>
              )}
              <div className="small-muted" style={{ marginTop: 6, fontSize: 11.5 }}>Or type the Page ID and Page access token by hand (the two boxes below) and press Save &amp; Connect.</div>
            </div>
          )}
          {visibleFields(configuring.channel, configuring.values).map(([label, placeholder]) => {
            const secret = (configuring.channel.secretFields || []).includes(label);
            const opts = (configuring.channel.choices || {})[label];
            if (opts) {
              const cur = providerChoice(configuring.values[label], opts);
              return (
                <div className="field" key={label}>
                  <label>Provider</label>
                  <Combo value={cur} onChange={(e) => setConfiguring((c) => ({ ...c, values: { ...c.values, [label]: e.target.value } }))}>
                    {!cur && <option value="">Choose the provider…</option>}
                    {opts.map((o) => <option key={o} value={o}>{o}</option>)}
                  </Combo>
                </div>
              );
            }
            const hint = (configuring.channel.secretHints || {})[label];
            // A posting-method choice, e.g. "Posting method (Amplify API / XML feed)".
            const choice = /^Posting method \((.+)\)$/.exec(label);
            if (choice) {
              const opts = choice[1].split(' / ');
              return (
                <div className="field" key={label}>
                  <label>Posting method</label>
                  <Combo value={configuring.values[label] || opts[0]} onChange={(e) => setConfiguring((c) => ({ ...c, values: { ...c.values, [label]: e.target.value } }))}>
                    {opts.map((o) => <option key={o}>{o}</option>)}
                  </Combo>
                </div>
              );
            }
            if (configuring.channel.id === 'biometric' && label === 'Status') {
              return (
                <div className="field" key={label}>
                  <label>{label}</label>
                  <Combo value={configuring.values[label] || 'Active'} onChange={(e) => setConfiguring((c) => ({ ...c, values: { ...c.values, [label]: e.target.value } }))}>
                    <option>Active</option>
                    <option>Inactive</option>
                  </Combo>
                </div>
              );
            }
            return (
              <div className="field" key={label}>
                <label>{label}{secret && <span className="small-muted"> · stored encrypted, never shown</span>}</label>
                <input
                  type={secret ? 'password' : 'text'}
                  autoComplete={secret ? 'new-password' : 'off'}
                  placeholder={secret ? (hint ? `${hint} — leave blank to keep, “-” to clear` : placeholder || '') : (placeholder || '')}
                  value={configuring.values[label] || ''}
                  onChange={(e) => setConfiguring((c) => ({ ...c, values: { ...c.values, [label]: e.target.value } }))}
                />
              </div>
            );
          })}
          {configuring.channel.id === 'sms' && <SmsTestBox />}
          {configuring.channel.id === 'sms' && <SmsTemplatesMini />}
          <div className="cell-muted" style={{ fontSize: 11.5, fontStyle: 'italic' }}>
            {configuring.channel.id === 'biometric'
              ? 'Saved in the TeamLink database. The device pushes its heartbeat and punches to this endpoint; the status shows Connected once a heartbeat arrives, and Last Seen updates automatically.'
              : configuring.channel.live
              ? 'Credentials are encrypted on the server before they are stored and are never sent back to this page. This channel really contacts the provider once it is connected.'
              : 'Configuration only — this channel is Demo / Simulated and never contacts the provider.'}
          </div>
        </Modal>
      )}

      {fbPick && (
        <Modal title="Which Facebook Pages?" onClose={() => { setFbPick(null); setFbTick({}); }}
          foot={<><button className="btn" onClick={() => { setFbPick(null); setFbTick({}); }}>Cancel</button><button className="btn btn-primary" onClick={() => pickFacebookPage(null)} disabled={!fbPick.pages.some((p) => fbTick[p.id])}>Connect {fbPick.pages.filter((p) => fbTick[p.id]).length || ''} selected</button></>}>
          <div className="cell-muted" style={{ fontSize: 12, marginBottom: 10 }}>Facebook signed you in. Tick every Page to connect (their Instagram accounts come with them). The first one becomes the default if there is none yet.</div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0', borderBottom: '1px solid #eee', fontWeight: 600 }}>
            <input type="checkbox" checked={fbPick.pages.length > 0 && fbPick.pages.every((p) => fbTick[p.id])} onChange={(e) => setFbTick(Object.fromEntries(fbPick.pages.map((p) => [p.id, e.target.checked])))} /> All Pages ({fbPick.pages.length})
          </label>
          {fbPick.pages.map((p) => (
            <label key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '8px 0', borderBottom: '1px solid #eee', cursor: 'pointer' }}>
              <input type="checkbox" checked={!!fbTick[p.id]} onChange={(e) => setFbTick((t) => ({ ...t, [p.id]: e.target.checked }))} />
              <span><b>{p.name}</b> <span className="small-muted">· {p.id}</span></span>
            </label>
          ))}
        </Modal>
      )}

      {history && (
        <Modal
          title={`Sync History — ${history.channel}`}
          size="wide"
          onClose={() => setHistory(null)}
          foot={<button className="btn btn-primary" onClick={() => setHistory(null)}>Close</button>}
        >
          {!history.live && (
            <div className="notice amber">
              Demo / Simulated — these runs were produced locally. No external API was contacted.
            </div>
          )}
          {history.history.length ? <HistoryTable rows={history.history} /> : <div className="empty-mini">No sync runs yet.</div>}
        </Modal>
      )}
    </div>
  );
}

// One channel's History (the latest 200 runs), with the filter standard:
// Search · Action · Outcome, paged.
const failedRun = (h) => /Fail|error/.test(String(h.result));
function HistoryTable({ rows }) {
  const lf = useListFilters(rows, [
    { key: 'q', type: 'search', placeholder: 'Search result, person or entities…', get: (h) => `${h.result} ${h.by || ''} ${h.entities || ''}` },
    { key: 'action', label: 'Action', allLabel: 'All actions', primary: true, get: (h) => h.action },
    { key: 'outcome', label: 'Outcome', allLabel: 'All outcomes', primary: true,
      options: [{ value: 'ok', label: 'Succeeded' }, { value: 'failed', label: 'Failed' }],
      match: (h, v) => (v === 'failed') === failedRun(h) },
    { key: 'by', label: 'By', allLabel: 'Anyone', get: (h) => h.by },
  ]);
  const page = usePaged(lf.rows);
  return (
    <>
      <ListFilterBar lf={lf} storageKey="admin-integration-history" noun="runs" />
      <div className="tbl-wrap"><table>
        <thead><tr><th>When</th><th>Action</th><th>By</th><th>Result</th><th>Synced</th><th>Failed</th><th>Entities</th></tr></thead>
        <tbody>
          {page.slice.map((h, i) => (
            <tr key={`${h.at}-${i}`}>
              <td className="cell-muted">{h.at}</td>
              <td>{h.action}</td>
              <td className="cell-muted">{h.by || '—'}</td>
              <td><span className={`status ${failedRun(h) ? 'rejected' : 'active'}`}>{h.result}</span></td>
              <td className="cell-muted">{h.synced || 0}</td>
              <td className="cell-muted">{h.failed || 0}</td>
              <td className="cell-muted">{h.entities || '—'}</td>
            </tr>
          ))}
          {lf.rows.length === 0 && <tr><td colSpan="7"><ListEmpty lf={lf} noun="runs" /></td></tr>}
        </tbody>
      </table></div>
      <Pager page={page} noun="runs" />
    </>
  );
}

// The Job Portal Sync Logs, paged and filtered on the server
// (GET /admin/integrations/job-portal/logs): Search · Status · Entity · Date range.
function SyncLogs({ run, reloadKey }) {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [opts, setOpts] = useState({ entities: [], statuses: [] });
  const [loaded, setLoaded] = useState(false);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(PAGE_SIZES[0]);
  const lf = useListFilters(rows, [
    { key: 'q', type: 'search', placeholder: 'Search reason or record…' },
    { key: 'status', label: 'Status', allLabel: 'All statuses', primary: true, options: opts.statuses },
    { key: 'entity', label: 'Entity', allLabel: 'All entities', primary: true, options: opts.entities },
    { key: 'date', type: 'daterange', label: 'Date range', primary: true },
  ], { server: true });
  useEffect(() => { setPage(1); }, [lf.paramsKey, size]);
  useEffect(() => {
    let alive = true;
    const { dateFrom, dateTo, ...rest } = lf.params;
    const params = { ...rest, page, pageSize: size };
    if (dateFrom) params.from = dateFrom;
    if (dateTo) params.to = dateTo;
    api.get('/admin/integrations/job-portal/logs', { params })
      .then((res) => {
        if (!alive) return;
        setRows(res.data.rows || []);
        setTotal(res.data.total || 0);
        setOpts({ entities: res.data.entities || [], statuses: res.data.statuses || [] });
        setLoaded(true);
      })
      .catch(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [lf.paramsKey, page, size, reloadKey]);
  const pages = Math.max(1, Math.ceil(total / size));
  const pager = {
    total, pages, size, setSize, page: Math.min(page, pages), setPage,
    from: total === 0 ? 0 : (page - 1) * size + 1,
    to: Math.min(page * size, total),
  };
  return (
    <div className="card">
      <h3 style={{ fontSize: 14, marginBottom: 10 }}>Sync Logs</h3>
      <ListFilterBar lf={lf} storageKey="admin-jp-synclogs" />
      <div className="tbl-wrap"><table>
        <thead><tr><th>Date</th><th>Entity</th><th>Status</th><th>Reason</th><th /></tr></thead>
        <tbody>
          {rows.map((l) => (
            <tr key={l.id}>
              <td>{l.date}</td>
              <td>{l.entity}</td>
              <td><span className={`status ${l.status === 'Success' ? 'active' : 'rejected'}`}>{l.status}</span></td>
              <td>{l.reason || '—'}</td>
              <td>{l.status === 'Failed' && (
                <button className="btn btn-sm" onClick={() => run(() => api.post(`/admin/integrations/job-portal/log/${l.id}/retry`), 'Retried.')}>Retry</button>
              )}</td>
            </tr>
          ))}
          {loaded && rows.length === 0 && (
            <tr><td colSpan="5"><ListEmpty lf={lf} noun="sync log entries" title="No sync has run yet." /></td></tr>
          )}
        </tbody>
      </table></div>
      <Pager page={pager} noun="sync log entries" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Email (SMTP) — the live channel's own card.
//
// It says three things a catalogue row cannot: whether email is actually
// switched on right now, what the sending queue looks like, and — the whole
// point — a Send test email box that proves the configuration end to end and
// reports the provider's real error when it does not.
// ---------------------------------------------------------------------------
function EmailPanel({ mail, testTo, setTestTo, sending, onSend, onRunWorker }) {
  const q = mail.queue || {};
  return (
    <div className="card section" style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 14 }}>
        <div style={{ flex: 1, minWidth: 300 }}>
          <h3 style={{ fontSize: 14, marginBottom: 8 }}>
            Email sending{' '}
            <span className={`status ${mail.configured ? 'active' : 'pending'}`}>
              {mail.configured ? 'Live' : 'Not configured'}
            </span>
          </h3>
          {mail.configured ? (
            <>
              <div className="kv"><span className="k">SMTP</span><span>{mail.host}:{mail.port} · {mail.secure ? 'SSL/TLS' : 'STARTTLS or plain'}</span></div>
              <div className="kv"><span className="k">Authenticated as</span><span>{mail.username || 'no credentials — open relay'}</span></div>
              <div className="kv"><span className="k">Envelope sender</span><span>{mail.fromName ? `${mail.fromName} <${mail.fromAddress}>` : mail.fromAddress}</span></div>
              <div className="kv"><span className="k">Header From</span><span>the sending employee&rsquo;s own address, with Reply-To to match</span></div>
            </>
          ) : (
            <div className="cell-muted" style={{ fontSize: 12.5 }}>{mail.reason}</div>
          )}
          <div className="kv"><span className="k">Credential encryption</span>
            <span>{mail.secretKeyConfigured
              ? <>On — AES-256-GCM, key from <code>{mail.secretKeyEnvVar}</code></>
              : <span style={{ color: 'var(--red)' }}>Off — set <code>{mail.secretKeyEnvVar}</code> in the backend environment before saving a password</span>}
            </span>
          </div>
        </div>

        <div style={{ minWidth: 260, flex: '0 1 300px' }}>
          <div className="field">
            <label>Send test email to</label>
            <input type="email" placeholder="you@example.com" value={testTo} onChange={(e) => setTestTo(e.target.value)} />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-primary btn-sm" disabled={sending || !testTo.trim()} onClick={onSend}>
              {sending ? 'Sending…' : 'Send test email'}
            </button>
            <button className="btn btn-sm" onClick={onRunWorker}>Run sending worker</button>
          </div>
        </div>
      </div>

      <div className="statbar" style={{ marginTop: 14 }}>
        <div className="statitem"><div className="n">{q.queued || 0}</div><div className="l">Queued</div></div>
        <div className="statitem"><div className="n">{q.retrying || 0}</div><div className="l">Retrying</div></div>
        <div className="statitem"><div className="n">{q.sent || 0}</div><div className="l">Sent</div></div>
        <div className="statitem"><div className="n">{q.failed || 0}</div><div className="l">Failed</div></div>
        <div className="statitem"><div className="n">{q.notSentNoProvider || 0}</div><div className="l">Held — no provider</div></div>
      </div>

      {/* .notice is display:flex, so its content goes in ONE child element or
          every <strong> becomes its own column. */}
      <div className="notice amber" style={{ marginTop: 14 }}>
        <span>
          A candidate message is marked <strong>Sent</strong> only when the SMTP provider accepted it, and the row
          keeps the provider&rsquo;s own message reference. Delivery to the inbox is <strong>not</strong> confirmed —
          there is no bounce or delivery webhook yet. Messages go out with the sending employee&rsquo;s address in
          the <code>From</code> header over an authenticated envelope sender, which needs SPF, DKIM and DMARC on
          that employee&rsquo;s domain or the mail will be spam-foldered. Use Message templates → Channels → &ldquo;Check my email domain&rdquo; to see whether those three records exist.
        </span>
      </div>
    </div>
  );
}

// The Job Portal Synchronisation tab — five KPIs, the connection card with its
// controls, and the Date / Entity / Status / Reason sync log.
function JobPortalTab({ jp, stats, run }) {
  const [showConfig, setShowConfig] = useState(false);
  const portalUrl = useJobPortalUrl();
  if (!jp) return <div className="empty-mini">Job Portal synchronisation is not available.</div>;
  const connected = jp.status === 'Connected';
  return (
    <>
      {/* Sync status / errors (moved here from the old Job Portal workspace):
          portal reachability, last sync, published requirements that did not
          reach the portal with Retry, and recent sync problems. */}
      <JobPortalSyncPanel refreshKey={jp} />
      <PortalImportsPanel />

      <div className="statbar">
        <div className="statitem"><div className="n">{stats.candidates}</div><div className="l">Candidates synced</div></div>
        <div className="statitem"><div className="n">{stats.applications}</div><div className="l">Applications synced</div></div>
        <div className="statitem"><div className="n">{stats.requirements}</div><div className="l">Requirements synced</div></div>
        <div className="statitem"><div className="n">{stats.needsMapping}</div><div className="l">Needing mapping</div></div>
        <div className="statitem"><div className="n">{stats.failed}</div><div className="l">Failed records</div></div>
      </div>

      <div className="card section" style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 14 }}>
          <div style={{ flex: 1, minWidth: 280 }}>
            <div className="kv"><span className="k">Connection</span>
              <span><span className={`conn-dot ${connected ? 'ok' : 'fail'}`} />{jp.status}</span></div>
            <div className="kv"><span className="k">Last Sync</span><span>{jp.lastSync}</span></div>
            <div className="kv"><span className="k">Sync Status</span>
              <span><span className={`status ${connected ? 'active' : 'pending'}`}>{jp.lastSyncResult}</span></span></div>
            <div className="kv"><span className="k">Mode</span>
              <span>Your Job Portal, opened from this site at <code>{portalUrl}/</code>. It keeps its own database and starts with TeamLink.</span></div>
            <div className="kv"><span className="k">Real-time channel</span>
              <span><span className="conn-dot ok" />Within seconds — an application on the portal lands in Candidates → New from job portal, with its resume</span></div>
            <div className="kv"><span className="k">Sync direction</span><span>Both ways — a requirement published in ATS is on the portal within seconds; closing it takes it off</span></div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 190 }}>
            <button className="btn btn-primary btn-sm" onClick={() => run(() => api.post('/admin/integrations/job-portal/sync'), (r) => (r.data.running ? r.data.message : r.data.portal && !r.data.portal.ok
              ? `Job Portal check failed: ${r.data.portal.error}`
              : `Synced.${r.data.portal ? ` ${r.data.portal.jobs} requirement(s) on the portal now, ${r.data.portal.created || 0} new application(s) brought in.` : ''}`))}>Sync now</button>
            <a className="btn btn-sm" href={`${portalUrl}/`} target="_blank" rel="noreferrer">Open Job Portal ↗</a>
            <button className="btn btn-sm" onClick={() => run(() => api.post('/admin/integrations/jobportal/test'), (r) => `TeamLink Job Portal: ${r.data.result}`)}>Test Connection</button>
            <button className="btn btn-sm" onClick={() => setShowConfig(true)}>Configure</button>
            {stats.needsMapping > 0 && (
              <Link className="btn btn-sm" to="/candidates">Mapping queue ({stats.needsMapping}) →</Link>
            )}
            {/* This screen is company-wide and Administration-only. The
                day-to-day work is elsewhere, scoped to each person: publishing
                on each requirement ("Posted on"), and screening / Send to ATS
                in Candidates & Pipeline → Job Portal Candidates. */}
            <Link className="btn btn-sm" to="/candidates?view=job-portal">Job Portal Candidates →</Link>
          </div>
        </div>
        {/* Sync and Open Job Portal are two different actions and must stay
            that way. Neither one does the other's job. */}
        <div className="notice amber" style={{ marginTop: 14 }}>
          <strong>Open Job Portal</strong> opens the TeamLink Job Portal (<code>{portalUrl}</code>) in a new tab. It never
          triggers a sync.
          <br />
          <strong>How it works.</strong> The Job Portal is your own portal, unchanged, opened from this site at /jobs.
          It keeps its own database. A requirement published here is on the portal within seconds; an application (with its
          resume) is in Candidates within seconds, with the duplicate check (by email, then phone).
          <strong> Sync now</strong> sends every published requirement again and brings in any application that was missed.
        </div>
      </div>

      {/* Re-read whenever the parent reloads (after Sync / Retry). */}
      <SyncLogs run={run} reloadKey={jp} />

      {showConfig && (
        <Modal
          title="Integration Configuration"
          onClose={() => setShowConfig(false)}
          foot={<button className="btn btn-primary" onClick={() => setShowConfig(false)}>Close</button>}
        >
          <div className="notice amber">
            The Job Portal starts with TeamLink and opens at {portalUrl}/. Its settings are in backend/.env
            (names only: JOB_PORTAL_EMBED, JOB_PORTAL_SYNC_TOKEN, JOB_PORTAL_PUSH_SECRET).
          </div>
          <div className="kv"><span className="k">Connection type</span><span>Embedded — {portalUrl}/</span></div>
          <div className="kv"><span className="k">Portal data store</span><span>The Job Portal&apos;s own database (job-portal-app)</span></div>
          <div className="kv"><span className="k">Sync direction</span><span>Both ways</span></div>
          <div className="kv"><span className="k">Sync frequency</span><span>Within seconds, plus a full check every hour</span></div>
          {/* ---- SYNC SEAM ------------------------------------------------
              A real Enterprise ↔ Portal sync attaches here. It needs, in this
              order: (1) the portal reading its job list from GET /api/public/jobs
              instead of its built-in DATA.jobs, so new/updated/closed
              requirements flow out; (2) the portal POSTing applications and
              candidate profiles (with resume upload) to this API instead of
              writing tl_job_portal_state_v1; (3) stage/status changes flowing
              back out so the candidate dashboard shows real progress. Until
              those exist, this screen must keep saying so rather than
              implying a live channel. -------------------------------------- */}
        </Modal>
      )}
    </>
  );
}
