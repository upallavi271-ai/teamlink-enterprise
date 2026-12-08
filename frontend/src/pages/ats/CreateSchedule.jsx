import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import { stageLabel } from '../../atsVocab';
import { specPayload, useSchedulePreview, WEEKDAYS, EarliestButton } from '../../components/reminders/AdvancedScheduler.jsx';
import { istDate, addDays, when } from '../../components/reminders/remUtil.js';
import '../../components/reminders/reminders.css';
import './CreateSchedule.css';

// ---------------------------------------------------------------------------
// CREATE NEW SCHEDULE (founder 2026-12-07, the pasted design): one clean page, five numbered sections and a live preview -
//   1 Basic details     name, message type, channel, template + the words (placeholders {name} {recruiter} {company} {requirement} {client})
//   2 Recipients        All / By requirement / By recruiter / By team / Custom, narrowed by step, client, place, day added; the eligible
//                       people AND the excluded ones with the reason (no number / email, do not contact, consent withdrawn, replied STOP,
//                       channel not connected), a clash flag where another message is planned within an hour
//   3 Schedule          start date + time, time zone, repeat Once / Daily / Weekly / Monthly, end (after N or on a date), sending window -
//                       checked by the engine against the Admin's sending hours (the summary is the server's own computation)
//   4 Preview           the message as a sample candidate reads it
//   5 Advanced          internal note; delivery tracking, retry of failed messages and duplicate prevention are always on
// Bottom: Save draft (nothing scheduled), Preview, Send a test (to a number / email typed here - never a staff member's own number),
// Schedule message -> a confirmation with the summary, then each recipient gets a schedule of their own (one batch).
// ---------------------------------------------------------------------------
const MODES = [['all', 'All candidates'], ['requirement', 'By requirement'], ['recruiter', 'By recruiter'], ['team', 'By team'], ['custom', 'Custom segment']];
const REPEATS = [['once', 'Once'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']];
const SAMPLE = { name: 'Ravi', recruiter: 'your name', company: 'TeamLink', requirement: 'the job', client: 'the client' };
const fill = (t, ctx) => String(t || '').replace(/\{([a-z_]+)\}/gi, (m, k) => (ctx[k.toLowerCase()] != null ? ctx[k.toLowerCase()] : m));

export default function CreateSchedule() {
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const [opt, setOpt] = useState(null);
  const [pk, setPk] = useState(null);
  const [loadErr, setLoadErr] = useState('');
  const tomorrow = addDays(istDate(new Date().toISOString()), 1);
  const [f, setF] = useState({
    name: '', messageType: 'Reminder', channel: 'WhatsApp', template: '', subject: '', body: '', note: '',
    mode: 'requirement', requirementIds: [], recruiterIds: [], teamTlId: '', candidateIds: [], stages: [], clientId: '', location: '', addedFrom: '', addedTo: '',
    startDate: tomorrow, startTime: '10:00', timezone: 'Asia/Kolkata', repeat: 'once', weekdays: [1], monthDay: 1, endMode: 'count', totalCount: 3, endDate: addDays(tomorrow, 14),
    windowStart: '07:00', windowEnd: '20:00',
  });
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const [draftId, setDraftId] = useState(sp.get('draft') || '');
  const [who, setWho] = useState(null); // { eligible, excluded, total, over }
  const [whoBusy, setWhoBusy] = useState(false);
  const [showList, setShowList] = useState('');
  const [find, setFind] = useState('');
  const [found, setFound] = useState([]);
  const [picked, setPicked] = useState([]); // custom: [{ id, name }]
  const [testTo, setTestTo] = useState('');
  const [msg, setMsg] = useState(null); // { ok, text }
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const previewRef = useRef(null);
  const idem = useRef(`${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  useEffect(() => {
    api.get('/ats/scheduled-messages/options').then((r) => {
      setOpt(r.data);
      set({ windowStart: r.data.hours.windowStart, windowEnd: r.data.hours.windowEnd });
      const first = r.data.channels.find((c) => c.ready);
      if (first && !r.data.channels.find((c) => c.channel === 'WhatsApp' && c.ready)) set({ channel: first.channel });
    }).catch((e) => setLoadErr(e.response?.data?.error || 'Could not open the scheduler.'));
    api.get('/ats/scheduled-messages/pickers').then((r) => setPk(r.data)).catch(() => setPk({ requirements: [], recruiters: [], teams: [], clients: [], stages: [], messageTypes: ['Reminder', 'Follow-up', 'Notification', 'Marketing', 'Survey'] }));
    // a draft, or Duplicate of an existing schedule (?copy=<scheduleId>)
    const d = sp.get('draft');
    if (d) api.get('/ats/scheduled-messages/drafts').then((r) => { const x = (r.data.drafts || []).find((y) => y.id === d); if (x) { setF((cur) => ({ ...cur, ...x.form })); setPicked(x.form.picked || []); } }).catch(() => {});
    const c = sp.get('copy');
    if (c) {
      api.get(`/ats/scheduled-messages/${c}`).then((r) => {
        const s = r.data.schedule || {};
        set({ name: s.name ? `${s.name} (copy)` : '', channel: s.channel || 'WhatsApp', subject: s.subject || '', body: s.body || '', mode: 'custom' });
        if (s.candidate) setPicked([{ id: s.candidateId, name: s.candidate.name }]);
      }).catch(() => {});
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // custom segment: search candidates by name / mobile
  useEffect(() => {
    if (f.mode !== 'custom' || find.trim().length < 2) { setFound([]); return undefined; }
    const t = setTimeout(() => api.get('/ats/scheduled-messages/find-candidates', { params: { q: find.trim() } }).then((r) => setFound(r.data.rows || [])).catch(() => setFound([])), 300);
    return () => clearTimeout(t);
  }, [find, f.mode]);
  useEffect(() => { set({ candidateIds: picked.map((p) => p.id) }); setWho(null); }, [picked]);
  // a change of who / how clears the found list (it must be found again)
  useEffect(() => { setWho(null); }, [f.mode, f.requirementIds.join(','), f.recruiterIds.join(','), f.teamTlId, f.stages.join(','), f.clientId, f.location, f.addedFrom, f.addedTo, f.channel]); // eslint-disable-line react-hooks/exhaustive-deps

  const rec = {
    kind: f.repeat === 'once' ? 'one-time' : 'recurring', frequency: f.repeat === 'once' ? 'daily' : f.repeat, weekdays: f.weekdays, monthDay: f.monthDay, intervalValue: 2, intervalUnit: 'days',
    startDate: f.startDate, startTime: f.startTime, endMode: f.endMode, totalCount: f.totalCount, endDate: f.endDate, timezone: f.timezone, windowStart: f.windowStart, windowEnd: f.windowEnd,
  };
  const payload = specPayload(rec);
  const pv = useSchedulePreview(payload, !!opt);
  const firstIso = pv.summary && pv.summary.first;

  async function findPeople() {
    setWhoBusy(true); setMsg(null);
    try {
      const r = await api.post('/ats/scheduled-messages/recipients', { ...f, body: f.body || 'Hi {name}', startAt: firstIso || undefined });
      setWho(r.data);
      if (r.data.note) setMsg({ ok: false, text: r.data.note });
    } catch (e) { setMsg({ ok: false, text: e.response?.data?.error || 'Could not find the recipients.' }); } finally { setWhoBusy(false); }
  }
  async function saveDraft() {
    try {
      const r = await api.post('/ats/scheduled-messages/drafts', { id: draftId || undefined, form: { ...f, picked } });
      setDraftId(r.data.id); setMsg({ ok: true, text: r.data.message });
    } catch (e) { setMsg({ ok: false, text: e.response?.data?.error || 'The draft did not save.' }); }
  }
  async function sendTest() {
    try { const r = await api.post('/ats/scheduled-messages/test', { channel: f.channel, to: testTo, subject: f.subject, body: f.body, requirement: sampleCtx.requirement, client: sampleCtx.client }); setMsg({ ok: true, text: r.data.message }); } catch (e) { setMsg({ ok: false, text: e.response?.data?.error || 'The test was not sent.' }); }
  }
  const problems = [
    !f.name.trim() && 'Give the schedule a name.',
    !f.body.trim() && 'Write the message (or pick a template).',
    f.channel === 'Email' && !f.subject.trim() && 'Write the email subject.',
    !who && 'Press "Find recipients" to see who gets it.',
    who && !who.eligible.length && 'Nobody is eligible: change the recipients.',
    pv.error && pv.error,
  ].filter(Boolean);
  async function schedule() {
    setBusy(true); setMsg(null);
    try {
      const ids = who.eligible.map((p) => p.candidateId);
      const appIds = Object.fromEntries(who.eligible.map((p) => [p.candidateId, p.applicationId]));
      const r = await api.post('/ats/scheduled-messages', {
        ...payload, channel: f.channel, body: f.body, ...(f.channel === 'Email' ? { subject: f.subject } : {}), name: f.name, messageType: f.messageType, note: f.note,
        candidateIds: ids, applicationIds: appIds, idempotencyKey: idem.current,
      });
      setResult(r.data); setConfirm(false);
      if (draftId) api.delete(`/ats/scheduled-messages/drafts/${draftId}`).catch(() => {});
    } catch (e) {
      const b = e.response?.data || {};
      if (b.created || b.refused || b.skipped) { setResult(b); setConfirm(false); } else setMsg({ ok: false, text: b.error || 'Could not schedule. Please try again.' });
    } finally { setBusy(false); }
  }

  const sampleCtx = useMemo(() => {
    const p = who && who.eligible[0];
    return { ...SAMPLE, name: p ? String(p.name || '').split(/\s+/)[0] : SAMPLE.name, requirement: p && p.requirement ? p.requirement : SAMPLE.requirement, client: p && p.client ? p.client : SAMPLE.client };
  }, [who]);
  if (loadErr) return <div className="page"><div className="error-text">{loadErr}</div></div>;
  if (!opt || !pk) return <div className="page"><div className="small-muted">Opening the scheduler…</div></div>;
  const types = (pk && pk.messageTypes) || [];
  const multi = (key, value) => { const cur = f[key]; set({ [key]: cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value] }); };
  const over = f.body.length > (opt.maxLength || 1000);

  if (result) {
    return (
      <div className="page csx">
        <div className="csx-head"><div><h1>Scheduled</h1><p className="small-muted">{f.name}</p></div><button type="button" className="btn" onClick={() => navigate('/ats/scheduled-messages')}>Back to the list</button></div>
        <div className={`notice${(result.refused || []).length + (result.skipped || []).length ? ' amber' : ' green'}`}>
          <b>{(result.created || []).length}</b>{` of ${who ? who.eligible.length : 0} recipients scheduled${result.summary ? ` (${result.summary.label}, first ${when(result.summary.first)})` : ''}.`}
        </div>
        {[...(result.refused || []), ...(result.skipped || [])].map((x) => <div key={x.candidateId} className="rem-warn">{`${x.name || 'A candidate'}: ${x.reason}`}</div>)}
      </div>
    );
  }

  return (
    <div className="page csx">
      <div className="csx-head">
        <div><h1>Create new schedule</h1><p className="small-muted">Set up a message to candidates: who gets it, what it says and when it goes.</p></div>
        <button type="button" className="btn" onClick={() => navigate('/ats/scheduled-messages')}>← Back to the list</button>
      </div>
      {msg && <div className={`notice ${msg.ok ? 'green' : 'amber'}`} role="status" style={{ marginBottom: 10 }}>{msg.text}</div>}
      <div className="csx-grid">
        <div className="csx-main">
          {/* 1 BASIC DETAILS */}
          <section className="csx-card">
            <h2><span className="csx-n">1</span>Basic details</h2>
            <div className="csx-row2">
              <label className="csx-f"><span>Schedule name *</span><input value={f.name} maxLength={100} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Interview reminder - Assistant Professor" /><small>{`${f.name.length}/100`}</small></label>
              <label className="csx-f"><span>Message type *</span><select value={f.messageType} onChange={(e) => set({ messageType: e.target.value })}>{types.map((t) => <option key={t}>{t}</option>)}</select></label>
            </div>
            <div className="csx-f"><span>Channel *</span>
              <div className="csx-ways">
                {opt.channels.map((c) => (
                  <button key={c.channel} type="button" className={`csx-way${f.channel === c.channel ? ' on' : ''}`} disabled={!c.ready} onClick={() => set({ channel: c.channel })} title={c.ready ? '' : c.reason}>
                    <b>{c.channel}</b><small>{c.ready ? 'Connected' : `Not connected${c.reason ? `: ${c.reason}` : ''}`}</small>
                  </button>
                ))}
              </div>
            </div>
            <div className="csx-row2">
              <label className="csx-f"><span>Template</span>
                <select value={f.template} onChange={(e) => { const t = opt.templates.find((x) => x.key === e.target.value); set({ template: e.target.value, ...(t ? { body: t.body, subject: t.subject || f.subject } : {}) }); }}>
                  <option value="">Write my own</option>
                  {opt.templates.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                </select>
              </label>
              {f.channel === 'Email' && <label className="csx-f"><span>Email subject *</span><input value={f.subject} maxLength={150} onChange={(e) => set({ subject: e.target.value })} /></label>}
            </div>
            <label className="csx-f"><span>Message *</span><textarea rows={6} value={f.body} onChange={(e) => set({ body: e.target.value })} placeholder="Write the message, or pick a template above and change it." /></label>
            <div className="csx-ph"><span>Insert:</span>{opt.placeholders.map((p) => <button key={p.key} type="button" className="sm-chip btn btn-sm btn-ghost" title={p.label} onClick={() => set({ body: `${f.body}{${p.key}}` })}>{`{${p.key}}`}</button>)}<span className={over ? 'rem-bad' : 'small-muted'} style={{ marginLeft: 'auto' }}>{`${f.body.length} / ${opt.maxLength || 1000}`}</span></div>
          </section>

          {/* 2 RECIPIENTS */}
          <section className="csx-card">
            <h2><span className="csx-n">2</span>Select recipients</h2>
            <div className="csx-tabs" role="tablist">{MODES.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={f.mode === k} className={f.mode === k ? 'on' : ''} onClick={() => set({ mode: k })}>{l}</button>)}</div>
            {f.mode === 'requirement' && (
              <label className="csx-f"><span>Requirements *</span>
                <select multiple size={Math.min(6, Math.max(3, pk.requirements.length))} value={f.requirementIds} onChange={(e) => set({ requirementIds: [...e.target.selectedOptions].map((o) => o.value) })}>
                  {pk.requirements.map((r) => <option key={r.id} value={r.id}>{`${r.code ? `${r.code} · ` : ''}${r.title}${r.client ? ` · ${r.client}` : ''} (${r.people})`}</option>)}
                </select><small>Hold Ctrl to pick more than one.</small>
              </label>
            )}
            {f.mode === 'recruiter' && (
              <label className="csx-f"><span>Recruiters *</span>
                <select multiple size={Math.min(6, Math.max(3, pk.recruiters.length))} value={f.recruiterIds} onChange={(e) => set({ recruiterIds: [...e.target.selectedOptions].map((o) => o.value) })}>
                  {pk.recruiters.map((r) => <option key={r.id} value={r.id}>{`${r.name} (${r.people})`}</option>)}
                </select><small>The candidates assigned to them.</small>
              </label>
            )}
            {f.mode === 'team' && (
              <label className="csx-f"><span>Team *</span>
                <select value={f.teamTlId} onChange={(e) => set({ teamTlId: e.target.value })}><option value="">Pick a team lead</option>{pk.teams.map((t) => <option key={t.id} value={t.id}>{`${t.name}'s team (${t.people})`}</option>)}</select>
              </label>
            )}
            {f.mode === 'custom' && (
              <div className="csx-f"><span>Candidates *</span>
                <div className="rem-quick">{picked.map((p) => <span key={p.id} className="sm-recip">{p.name}<button type="button" className="link-btn" aria-label={`Remove ${p.name}`} onClick={() => setPicked(picked.filter((x) => x.id !== p.id))}>×</button></span>)}</div>
                <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Type a name or mobile to add" />
                {found.length > 0 && <div className="rem-quick" style={{ marginTop: 4 }}>{found.filter((x) => !picked.some((p) => p.id === x.id)).map((x) => <button key={x.id} type="button" className="btn btn-sm btn-ghost" onClick={() => { setPicked([...picked, { id: x.id, name: x.name }]); setFind(''); }}>{`+ ${x.name}`}</button>)}</div>}
              </div>
            )}
            {f.mode === 'all' && <div className="small-muted" style={{ margin: '6px 0' }}>Every candidate in your area who is still in process (narrow it with the filters below).</div>}
            <details className="csx-more"><summary>Filters (optional): step, client, place, day added</summary>
              <div className="csx-f"><span>Candidate step</span><div className="rem-quick">{pk.stages.map((s) => <button key={s.code} type="button" className={`btn btn-sm${f.stages.includes(s.code) ? ' btn-primary' : ' btn-ghost sm-chip'}`} onClick={() => multi('stages', s.code)}>{`${stageLabel(s.code)} (${s.people})`}</button>)}</div><small>None picked = everyone still in process.</small></div>
              <div className="csx-row2">
                <label className="csx-f"><span>Client</span><select value={f.clientId} onChange={(e) => set({ clientId: e.target.value })}><option value="">Any client</option>{pk.clients.map((c) => <option key={c.id} value={c.id}>{`${c.name} (${c.people})`}</option>)}</select></label>
                <label className="csx-f"><span>Job location contains</span><input value={f.location} onChange={(e) => set({ location: e.target.value })} placeholder="e.g. Hyderabad" /></label>
              </div>
              <div className="csx-row2">
                <label className="csx-f"><span>Added from</span><input type="date" value={f.addedFrom} onChange={(e) => set({ addedFrom: e.target.value })} /></label>
                <label className="csx-f"><span>Added to</span><input type="date" value={f.addedTo} onChange={(e) => set({ addedTo: e.target.value })} /></label>
              </div>
            </details>
            <div className="csx-who">
              <button type="button" className="btn btn-primary" disabled={whoBusy} onClick={findPeople}>{whoBusy ? 'Finding…' : 'Find recipients'}</button>
              {who && (
                <div className="csx-est">
                  <button type="button" className="csx-pill ok" onClick={() => setShowList(showList === 'in' ? '' : 'in')}><b>{who.eligible.length}</b> will get it</button>
                  <button type="button" className="csx-pill no" onClick={() => setShowList(showList === 'out' ? '' : 'out')}><b>{who.excluded.length}</b> left out</button>
                  {who.eligible.some((p) => p.clash) && <span className="csx-pill warn"><b>{who.eligible.filter((p) => p.clash).length}</b> clash</span>}
                </div>
              )}
            </div>
            {who && who.over > 0 && <div className="rem-warn">{`${who.over} more match: at most ${who.max} at a time. Narrow the filters or schedule in parts.`}</div>}
            {who && showList && (
              <div className="csx-list">
                <table className="rem-table">
                  <thead><tr><th>Candidate</th><th>{f.channel === 'Email' ? 'Email' : 'Mobile'}</th><th>Requirement</th><th>Step</th><th>{showList === 'in' ? 'Note' : 'Why left out'}</th></tr></thead>
                  <tbody>
                    {(showList === 'in' ? who.eligible : who.excluded).slice(0, 300).map((p) => (
                      <tr key={p.candidateId}><td><b>{p.name}</b></td><td className="small-muted">{f.channel === 'Email' ? p.email || '—' : p.phone || '—'}</td><td className="small-muted">{p.requirement || '—'}</td><td className="small-muted">{stageLabel(p.stage)}</td><td className={showList === 'in' ? 'rem-warn' : 'rem-bad'}>{showList === 'in' ? (p.clash || '') : p.reason}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 3 SCHEDULE SETTINGS */}
          <section className="csx-card">
            <h2><span className="csx-n">3</span>Schedule settings</h2>
            <div className="csx-row3">
              <label className="csx-f"><span>Start date *</span><input type="date" value={f.startDate} min={istDate(new Date().toISOString())} onChange={(e) => set({ startDate: e.target.value })} /></label>
              <label className="csx-f"><span>Time *</span><input type="time" value={f.startTime} onChange={(e) => set({ startTime: e.target.value })} /></label>
              <label className="csx-f"><span>Repeat</span><select value={f.repeat} onChange={(e) => set({ repeat: e.target.value })}>{REPEATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            </div>
            {f.repeat === 'weekly' && <div className="csx-f"><span>On</span><div className="rem-quick">{WEEKDAYS.map(([n, l]) => <button key={n} type="button" className={`btn btn-sm${f.weekdays.includes(n) ? ' btn-primary' : ' btn-ghost sm-chip'}`} onClick={() => multi('weekdays', n)}>{l}</button>)}</div></div>}
            {f.repeat === 'monthly' && <label className="csx-f" style={{ maxWidth: 220 }}><span>Day of the month</span><input type="number" min={1} max={31} value={f.monthDay} onChange={(e) => set({ monthDay: e.target.value })} /></label>}
            {f.repeat !== 'once' && (
              <div className="csx-row3">
                <label className="csx-f"><span>Ends</span><select value={f.endMode} onChange={(e) => set({ endMode: e.target.value })}><option value="count">After a number of messages</option><option value="until">On a date</option></select></label>
                {f.endMode === 'count' ? <label className="csx-f"><span>Messages (max per person)</span><input type="number" min={1} max={30} value={f.totalCount} onChange={(e) => set({ totalCount: e.target.value })} /></label>
                  : <label className="csx-f"><span>End date</span><input type="date" value={f.endDate} min={f.startDate} onChange={(e) => set({ endDate: e.target.value })} /></label>}
              </div>
            )}
            <div className="csx-row3">
              <label className="csx-f"><span>Time zone</span><select value={f.timezone} onChange={(e) => set({ timezone: e.target.value })}>{opt.timezones.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label>
              <label className="csx-f"><span>Sending window from</span><input type="time" value={f.windowStart} onChange={(e) => set({ windowStart: e.target.value })} /></label>
              <label className="csx-f"><span>to</span><input type="time" value={f.windowEnd} onChange={(e) => set({ windowEnd: e.target.value })} /></label>
            </div>
            <small className="small-muted">{`The Admin's sending hours are ${opt.hours.windowStart}-${opt.hours.windowEnd}; a time outside them is refused before anything is saved.`}</small>
            {pv.error && <div className="rem-bad" style={{ marginTop: 6 }}>{pv.error}</div>}
            {pv.error && <EarliestButton earliest={pv.earliest} onUse={(e) => set({ startDate: e.date, startTime: e.time })} />}
          </section>

          {/* 5 ADVANCED */}
          <section className="csx-card">
            <h2><span className="csx-n">5</span>Advanced options</h2>
            <ul className="csx-checks">
              <li>✓ Track delivery status: every message shows sent, delivered or failed with the reason.</li>
              <li>✓ Retry failed messages: a failed or skipped message can be sent again from the list, after reading why.</li>
              <li>✓ Duplicate prevention: the same words to the same person at the same time are refused.</li>
              <li>{`✓ Frequency cap: at most ${opt.limits.maxPlannedPerCandidate} planned messages per candidate.`}</li>
              <li>✓ Opt-out respected: do-not-contact, withdrawn consent and STOP replies are left out.</li>
            </ul>
            <label className="csx-f"><span>Internal note (optional)</span><textarea rows={2} maxLength={500} value={f.note} onChange={(e) => set({ note: e.target.value })} placeholder="Only your team sees this." /></label>
          </section>
        </div>

        {/* 4 PREVIEW + SUMMARY */}
        <aside className="csx-side">
          <section className="csx-card" ref={previewRef}>
            <h2><span className="csx-n">4</span>Preview message</h2>
            <div className={`csx-bubble ${f.channel.toLowerCase()}`}>
              <div className="csx-bubble-h"><b>TeamLink</b><span>{f.channel}</span></div>
              {f.channel === 'Email' && <div className="csx-subj">{fill(f.subject, sampleCtx) || '(subject)'}</div>}
              <div className="csx-text">{fill(f.body, sampleCtx) || 'Your message shows here.'}</div>
            </div>
            <small className="small-muted">{`Placeholders are filled for each person: here with ${who && who.eligible[0] ? who.eligible[0].name : 'a sample candidate'}.`}</small>
            <div className="csx-test">
              <input value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder={f.channel === 'Email' ? 'Email for a test' : 'Mobile for a test'} aria-label="Send a test to" />
              <button type="button" className="btn btn-sm" disabled={!testTo.trim() || !f.body.trim()} onClick={sendTest}>Send test</button>
            </div>
          </section>
          <section className="csx-card">
            <h2>Schedule summary</h2>
            <dl className="csx-sum">
              <dt>Recipients</dt><dd>{who ? `${who.eligible.length} candidates${who.excluded.length ? ` (${who.excluded.length} left out)` : ''}` : 'Not found yet'}</dd>
              <dt>Channel</dt><dd>{f.channel}</dd>
              <dt>First message</dt><dd>{pv.summary ? when(pv.summary.first) : '—'}</dd>
              <dt>Repeat</dt><dd>{pv.summary ? pv.summary.label : REPEATS.find(([k]) => k === f.repeat)[1]}</dd>
              <dt>Per person</dt><dd>{pv.summary && pv.summary.total ? `${pv.summary.total} message(s)` : '—'}</dd>
              <dt>Type</dt><dd>{f.messageType}</dd>
            </dl>
          </section>
        </aside>
      </div>

      <div className="csx-bar">
        {problems.length > 0 && <span className="small-muted csx-why">{problems[0]}</span>}
        <button type="button" className="btn" onClick={saveDraft}>Save draft</button>
        <button type="button" className="btn" onClick={() => previewRef.current && previewRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' })}>Preview</button>
        <button type="button" className="btn btn-primary" disabled={problems.length > 0 || over} onClick={() => setConfirm(true)}>Schedule message</button>
      </div>

      {confirm && (
        <Modal title="Schedule this message?" onClose={() => setConfirm(false)} footer={<><button type="button" className="btn" onClick={() => setConfirm(false)}>Back</button><button type="button" className="btn btn-primary" disabled={busy} onClick={schedule}>{busy ? 'Scheduling…' : `Yes, schedule for ${who.eligible.length}`}</button></>}>
          <dl className="csx-sum">
            <dt>Name</dt><dd>{f.name}</dd>
            <dt>Recipients</dt><dd>{`${who.eligible.length} candidates`}{who.excluded.length ? ` · ${who.excluded.length} left out (no number / email, opted out ...)` : ''}</dd>
            <dt>Channel</dt><dd>{f.channel}</dd>
            <dt>First message</dt><dd>{pv.summary ? when(pv.summary.first) : '—'}</dd>
            <dt>Repeat</dt><dd>{pv.summary ? pv.summary.label : ''}</dd>
          </dl>
          {who.eligible.some((p) => p.clash) && <div className="rem-warn">{`${who.eligible.filter((p) => p.clash).length} of them already have a message planned within an hour of this time.`}</div>}
          <div className="sm-words" style={{ marginTop: 8 }}>{fill(f.body, sampleCtx)}</div>
        </Modal>
      )}
    </div>
  );
}
