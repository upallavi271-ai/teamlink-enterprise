import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import { stageLabel } from '../../atsVocab';
import { specPayload, useSchedulePreview, WEEKDAYS, EarliestButton } from '../../components/reminders/AdvancedScheduler.jsx';
import { istDate, addDays, when } from '../../components/reminders/remUtil.js';
import '../../components/reminders/reminders.css';
import '../../components/reminders/compose.css';
import PhonePreview from '../../components/reminders/PhonePreview.jsx';
import SmsOwnRequest, { OWN_SMS, OWN_SMS_LABEL, PHONE_SMS, PHONE_SMS_LABEL } from '../../components/reminders/SmsOwnRequest.jsx';
import { fillTemplate, DltBlanks, dltLeft } from '../../components/reminders/MessageSide.jsx';
import './CreateSchedule.css';

// ---------------------------------------------------------------------------
// CREATE NEW SCHEDULE (founder 2026-12-07, the pasted design; restyled 2026-12-08 like a WhatsApp template page): a back arrow,
// ONE configuration card with four parts, and a phone-style Live preview on the right -
//   1 Message details   name, message type, template, channel + the words ("+ Variable" puts {name} {recruiter} {company} {requirement} {client})
//   2 Recipients        All / By requirement / By recruiter / By team / Custom, narrowed by step, client, place, day added; the eligible
//                       people AND the excluded ones with the reason (no number / email, do not contact, consent withdrawn, replied STOP,
//                       channel not connected), a clash flag where another message is planned within an hour
//   3 Schedule          start date + time, time zone, repeat Once / Daily / Weekly / Monthly, end (after N or on a date), sending window -
//                       checked by the engine against the Admin's sending hours (the summary is the server's own computation)
//   4 Advanced          internal note; delivery tracking, retry of failed messages and duplicate prevention are always on
// Right: Live preview - the message inside a phone (WhatsApp chat / SMS thread / email) as a sample candidate reads it.
// Bottom: Save draft (nothing scheduled), Preview, Send a test (to a number / email typed here - never a staff member's own number),
// Schedule message -> a confirmation with the summary, then each recipient gets a schedule of their own (one batch).
// ---------------------------------------------------------------------------
const MODES = [['all', 'All candidates'], ['requirement', 'By requirement'], ['recruiter', 'By recruiter'], ['team', 'By team'], ['custom', 'Custom segment']];
const REPEATS = [['once', 'Once'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']];
const SAMPLE = { name: 'Ravi', recruiter: 'your name', company: 'TeamLink', requirement: 'the job', client: 'the client' };
const tplKeyOf = (k) => (String(k || '').startsWith('mt:') ? k : null);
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
  const [ownSms, setOwnSms] = useState(false); // an SMS: "Write my own (needs DLT approval)" picked in Template (2026-12-21)
  const [draftId, setDraftId] = useState(sp.get('draft') || '');
  const [who, setWho] = useState(null); // { eligible, excluded, total, over }
  const [whoBusy, setWhoBusy] = useState(false);
  const [showList, setShowList] = useState('');
  const [find, setFind] = useState('');
  const [found, setFound] = useState([]);
  const [picked, setPicked] = useState([]); // custom: [{ id, name }]
  const [testTo, setTestTo] = useState('');
  const [testBusy, setTestBusy] = useState(false);
  const [typedName, setTypedName] = useState(''); // "Type a number": one name and mobile, sent at the set time
  const [typedTo, setTypedTo] = useState('');
  const [typedRows, setTypedRows] = useState([]);
  const [msg, setMsg] = useState(null); // { ok, text }
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const previewRef = useRef(null);
  const bodyRef = useRef(null);
  const [varOpen, setVarOpen] = useState(false); // the "+ Variable" list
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
        set({ name: s.name ? `${s.name} (copy)` : '', channel: s.channel || 'WhatsApp', template: s.templateKey || '', subject: s.subject || '', body: s.body || '', mode: 'custom', viaPhone: !!s.viaPhone });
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
      const r = await api.post('/ats/scheduled-messages/recipients', { ...f, templateKey: tplKeyOf(f.template), body: f.body || 'Hi {name}', startAt: firstIso || undefined });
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
  const typed = f.mode === 'typed';
  const loadTyped = () => api.get('/ats/scheduled-messages/typed').then((r) => setTypedRows(r.data.rows || [])).catch(() => {});
  useEffect(() => {
    if (!typed) return undefined;
    loadTyped();
    const t = setInterval(loadTyped, 10000);
    return () => clearInterval(t);
  }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps
  function pickTyped() { // today, 2 minutes from now: a test is meant to be seen soon
    const soon = new Date(Date.now() + (5.5 * 60 + 2) * 60000).toISOString();
    set({ mode: 'typed', repeat: 'once', startDate: soon.slice(0, 10), startTime: soon.slice(11, 16) });
  }
  async function scheduleTyped() {
    setBusy(true); setMsg(null);
    try {
      const r = await api.post('/ats/scheduled-messages/typed', { name: typedName, to: typedTo, templateKey: tplKeyOf(f.template), body: f.body, date: f.startDate, time: f.startTime });
      setMsg({ ok: true, text: r.data.message }); loadTyped();
    } catch (e) { setMsg({ ok: false, text: e.response?.data?.error || 'Could not schedule. Please try again.' }); } finally { setBusy(false); }
  }
  async function cancelTyped(id) {
    try { await api.post(`/ats/scheduled-messages/typed/${id}/cancel`); } catch (e) { setMsg({ ok: false, text: e.response?.data?.error || 'Could not cancel.' }); }
    loadTyped();
  }
  async function sendTest() {
    if (testBusy) return;
    setTestBusy(true);
    try { const r = await api.post('/ats/scheduled-messages/test', { channel: f.channel, templateKey: tplKeyOf(f.template), to: testTo, subject: f.subject, body: f.body, requirement: sampleCtx.requirement, client: sampleCtx.client }); setMsg({ ok: true, text: r.data.message }); } catch (e) { setMsg({ ok: false, text: e.response?.data?.error || 'The test was not sent.' }); } finally { setTestBusy(false); }
  }
  const tplApproved = !!(opt && opt.templates.find((x) => x.key === f.template && x.waApproved));
  const problems = (typed ? [
    f.channel !== 'WhatsApp' && 'A typed number works for WhatsApp only.',
    !typedName.trim() && 'Type the name.',
    typedTo.replace(/\D/g, '').length < 10 && 'Type the 10 digit mobile number.',
    tplKeyOf(f.template) && !tplApproved && 'Pick a template marked "Meta approved".',
    !tplKeyOf(f.template) && !f.body.trim() && 'Type the message.',
    !tplKeyOf(f.template) && f.body.trim().length > 900 && 'Keep the message under 900 characters.',
    // no "at least 5 minutes ahead" here (that rule is for candidate schedules): the server refuses a past time or one outside the sending hours
  ] : [
    !f.name.trim() && 'Give the schedule a name.',
    f.channel === 'SMS' && !f.viaPhone && !tplKeyOf(f.template) && 'Pick an approved SMS template: an SMS goes only on a DLT-approved template.',
    f.channel === 'SMS' && f.viaPhone && who && who.eligible.length > 1 && 'From your phone: pick one candidate only.',
    f.channel === 'SMS' && !f.viaPhone && opt && (() => { const t = opt.templates.find((x) => x.key === f.template); const n = t ? dltLeft(t.body, f.body) : 0; return n ? `Fill the ${n} blank${n > 1 ? 's' : ''} of the SMS template.` : false; })(),
    !f.body.trim() && 'Write the message (or pick a template).',
    f.channel === 'Email' && !f.subject.trim() && 'Write the email subject.',
    !who && 'Press "Find recipients" to see who gets it.',
    who && !who.eligible.length && 'Nobody is eligible: change the recipients.',
    pv.error && pv.error,
  ]).filter(Boolean);
  async function schedule() {
    setBusy(true); setMsg(null);
    try {
      const ids = who.eligible.map((p) => p.candidateId);
      const appIds = Object.fromEntries(who.eligible.map((p) => [p.candidateId, p.applicationId]));
      const r = await api.post('/ats/scheduled-messages', {
        ...payload, channel: f.channel, body: f.body, templateKey: tplKeyOf(f.template), ...(f.channel === 'Email' ? { subject: f.subject } : {}), ...(f.channel === 'SMS' && f.viaPhone ? { viaPhone: true } : {}), name: f.name, messageType: f.messageType, note: f.note,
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
    return { ...SAMPLE, fullName: p ? String(p.name || '') : 'Ravi Kumar', name: p ? String(p.name || '').split(/\s+/)[0] : SAMPLE.name, requirement: p && p.requirement ? p.requirement : SAMPLE.requirement, client: p && p.client ? p.client : SAMPLE.client };
  }, [who]);
  const shownCtx = typed && typedName.trim() ? { ...sampleCtx, fullName: typedName.trim(), name: typedName.trim().split(/\s+/)[0] } : sampleCtx;
  if (loadErr) return <div className="page"><div className="error-text">{loadErr}</div></div>;
  if (!opt || !pk) return <div className="page"><div className="small-muted">Opening the scheduler…</div></div>;
  const types = (pk && pk.messageTypes) || [];
  const multi = (key, value) => { const cur = f[key]; set({ [key]: cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value] }); };
  const over = f.body.length > (opt.maxLength || 1000);
  const insertVar = (key) => {
    const el = bodyRef.current;
    const tag = `{${key}}`;
    const at = el && typeof el.selectionStart === 'number' ? el.selectionStart : f.body.length;
    const end = el && typeof el.selectionEnd === 'number' ? el.selectionEnd : at;
    set({ body: `${f.body.slice(0, at)}${tag}${f.body.slice(end)}` });
    setVarOpen(false);
    setTimeout(() => { if (el) { el.focus(); el.setSelectionRange(at + tag.length, at + tag.length); } }, 0);
  };
  const back = () => navigate('/ats/scheduled-messages');
  const tpl = opt.templates.find((t) => t.key === f.template);
  const isMt = !!tpl && String(tpl.key).startsWith('mt:');
  const fits = (t, ch) => (t.channel ? t.channel === ch : ch !== 'SMS');
  const byPhone = f.channel === 'SMS' && !!f.viaPhone;
  const locked = f.channel === 'SMS' && !byPhone; // an SMS: the words are the DLT-approved template's, word for word (not from the phone)
  const approvedHere = opt.templates.filter((t) => t.channel === f.channel);
  const readyHere = f.channel === 'SMS' ? [] : opt.templates.filter((t) => !t.channel);
  const tplOpt = (t) => <option key={t.key} value={t.key} disabled={t.usable === false} title={t.why || ''}>{`${t.label}${t.waApproved ? ' · Meta approved' : ''}${t.usable === false ? ' (cannot be used here)' : ''}`}</option>;
  const pickTemplate = (key) => {
    const t = opt.templates.find((x) => x.key === key);
    if (t) set({ template: key, body: t.body, subject: t.subject || f.subject });
    else set({ template: '', ...(locked || (tpl && tpl.locked) ? { body: '' } : {}) });
  };
  // a way change: a template of another way does not fit; an SMS starts empty (only a DLT-approved template can go)
  const pickChannel = (ch) => {
    if (ch === f.channel) return;
    setOwnSms(false); set({ viaPhone: false });
    if (tpl && fits(tpl, ch)) set({ channel: ch });
    else set({ channel: ch, template: '', ...(ch === 'SMS' || (tpl && tpl.locked) ? { body: '' } : {}) });
  };
  const tplNote = byPhone
    ? 'Your own words. At that time it shows in Today\'s tasks and you send it.'
    : f.channel === 'SMS'
    ? (tpl ? `DLT-approved template${tpl.dlt ? ` ${tpl.dlt}` : ''}: the words go exactly as approved, with the blanks filled for each person.` : 'An SMS reaches the phone only when it is word for word a DLT-approved template, so only those are listed.')
    : f.channel === 'WhatsApp' && isMt
      ? (tpl.waApproved ? 'Approved by Meta: to a candidate who has not written in the last 24 hours, this template goes. Inside the 24 hours the words below go.' : `Not approved by Meta (${tpl.waStatus || 'None'}): to a candidate who has not written in the last 24 hours, the general approved template goes instead.`)
      : '';
  const fillFor = isMt ? fillTemplate : fill;
  const filled = fillFor(f.body, shownCtx);
  const max = opt.maxLength || 1000;

  if (result) {
    return (
      <div className="page csx">
        <div className="csx-top">
          <button type="button" className="csx-back" aria-label="Back to the list" onClick={back}>←</button>
          <div><h1>Scheduled</h1><p>{f.name}</p></div>
        </div>
        <div className={`notice${(result.refused || []).length + (result.skipped || []).length ? ' amber' : ' green'}`}>
          <b>{(result.created || []).length}</b>{` of ${who ? who.eligible.length : 0} recipients scheduled${result.summary ? ` (${result.summary.label}, first ${when(result.summary.first)})` : ''}.`}
        </div>
        {[...(result.refused || []), ...(result.skipped || [])].map((x) => <div key={x.candidateId} className="rem-warn">{`${x.name || 'A candidate'}: ${x.reason}`}</div>)}
        <button type="button" className="btn" style={{ marginTop: 12 }} onClick={back}>Back to the list</button>
      </div>
    );
  }

  return (
    <div className="page csx">
      <div className="csx-top">
        <button type="button" className="csx-back" aria-label="Back to the list" title="Back to the list" onClick={back}>←</button>
        <div>
          <h1>Create schedule message</h1>
          <p>Set up a message to candidates: what it says, who gets it and when it goes.</p>
        </div>
      </div>
      {msg && <div className={`notice ${msg.ok ? 'green' : 'amber'}`} role="status" style={{ marginBottom: 12 }}>{msg.text}</div>}

      <div className="csx-grid">
        <div className="csx-card csx-config">
          <div className="csx-cardhead">
            <h2>Schedule configuration</h2>
            <p>Fill in the details below. The preview on the right changes as you type.</p>
          </div>

          {/* 1 MESSAGE */}
          <section className="csx-sec">
            <h3><span className="csx-n">1</span>Message details</h3>
            <div className="csx-f">
              <div className="csx-lab"><span>Schedule name <i>*</i></span><small className="csx-count">{`${f.name.length}/100`}</small></div>
              <input value={f.name} maxLength={100} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Interview reminder - Assistant Professor" />
              <small>Only your team sees the name. It helps you find the schedule in the list.</small>
            </div>
            <div className="csx-row2">
              <label className="csx-f"><span className="csx-lab"><span>Message type <i>*</i></span></span>
                <select value={f.messageType} onChange={(e) => set({ messageType: e.target.value })}>{types.map((t) => <option key={t}>{t}</option>)}</select>
              </label>
              <label className="csx-f"><span className="csx-lab"><span>Template</span></span>
                <select value={byPhone ? PHONE_SMS : f.channel === 'SMS' && ownSms ? OWN_SMS : (tpl ? f.template : '')} onChange={(e) => {
                  const v = e.target.value;
                  if (v === PHONE_SMS) { setOwnSms(false); set({ viaPhone: true, template: '', ...(tpl ? { body: '' } : {}) }); return; }
                  if (v === OWN_SMS) { setOwnSms(true); set({ viaPhone: false, template: '', body: '' }); return; }
                  setOwnSms(false);
                  if (byPhone) { const t = opt.templates.find((x) => x.key === v); set({ viaPhone: false, template: t ? v : '', body: t ? t.body : '' }); return; }
                  pickTemplate(v);
                }} aria-label="Template">
                  <option value="">{f.channel === 'SMS' ? 'Pick an approved SMS template' : 'Write my own'}</option>
                  {f.channel === 'SMS' && <option value={PHONE_SMS}>{PHONE_SMS_LABEL}</option>}
                  {f.channel === 'SMS' && <option value={OWN_SMS}>{OWN_SMS_LABEL}</option>}
                  {approvedHere.length > 0 && <optgroup label={f.channel === 'SMS' ? 'Approved SMS templates (DLT)' : 'Approved templates'}>{approvedHere.map(tplOpt)}</optgroup>}
                  {readyHere.length > 0 && <optgroup label="Ready wordings">{readyHere.map(tplOpt)}</optgroup>}
                </select>
                {tplNote && <small className={f.channel === 'WhatsApp' && isMt && !tpl.waApproved ? 'csx-warn' : ''}>{tplNote}</small>}
                {f.channel === 'SMS' && !byPhone && !approvedHere.length && <small className="csx-err" data-testid="cs-no-sms-tpl">No approved SMS template with a DLT id yet: add one in Administration &gt; Message templates.</small>}
              </label>
            </div>
            {f.channel === 'SMS' && ownSms && <SmsOwnRequest />}
            <div className="csx-f"><span className="csx-lab"><span>Channel <i>*</i></span></span>
              <div className="csx-ways">
                {opt.channels.map((c) => (
                  <button key={c.channel} type="button" className={`csx-way ${c.channel.toLowerCase()}${f.channel === c.channel ? ' on' : ''}`} disabled={!c.ready} onClick={() => pickChannel(c.channel)} title={c.ready ? '' : c.reason}>
                    <span className="csx-way-ic" aria-hidden="true">{c.channel === 'WhatsApp' ? 'W' : c.channel === 'Email' ? '@' : 'S'}</span>
                    <span><b>{c.channel}</b><small className={c.ready ? 'csx-ok' : ''}>{c.ready ? 'Connected' : `Not connected${c.reason ? `: ${c.reason}` : ''}`}</small></span>
                  </button>
                ))}
              </div>
            </div>
            {f.channel === 'Email' && (
              <div className="csx-f">
                <div className="csx-lab"><span>Email subject <i>*</i></span><small className="csx-count">{`${f.subject.length}/150`}</small></div>
                <input value={f.subject} maxLength={150} onChange={(e) => set({ subject: e.target.value })} placeholder="e.g. Your interview tomorrow" />
              </div>
            )}
            <div className="csx-f">
              <div className="csx-lab">
                <span>Message body <i>*</i></span>
                {!locked && <span className="csx-varwrap">
                  <button type="button" className="csx-var" aria-expanded={varOpen} onClick={() => setVarOpen(!varOpen)}>+ Variable</button>
                  {varOpen && <span className="csx-varback" onClick={() => setVarOpen(false)} aria-hidden="true" />}
                  {varOpen && (
                    <span className="csx-varmenu" role="menu">
                      {opt.placeholders.map((p) => (
                        <button key={p.key} type="button" role="menuitem" onClick={() => insertVar(p.key)}><code>{`{${p.key}}`}</code><small>{p.label}</small></button>
                      ))}
                    </span>
                  )}
                </span>}
              </div>
              <div className={`csx-area${over ? ' bad' : ''}${locked ? ' locked' : ''}`}>
                <textarea ref={bodyRef} rows={7} value={f.body} readOnly={locked} onChange={(e) => { if (!locked) set({ body: e.target.value }); }} placeholder={locked ? 'Pick an approved SMS template above: its words come here.' : 'Hi {name}, this is {recruiter} from {company}...'} />
                <span className={`csx-areacount${over ? ' bad' : ''}`}>{`${f.body.length} / ${max}`}</span>
              </div>
              {locked && tpl && tpl.blanks ? <DltBlanks tplBody={tpl.body} words={f.body} onChange={(w) => set({ body: w })} many />
                : locked ? <small>These are the DLT-approved words: they cannot be changed here. The blanks are filled for each person when it goes.</small>
                : over ? <small className="csx-err">{`Too long: at most ${max} characters. Remove ${f.body.length - max}.`}</small>
                : <small>Variables like <code>{'{name}'}</code> are filled in for each person. Pick a template above to start from ready words.</small>}
            </div>
          </section>

          {/* 2 RECIPIENTS */}
          <section className="csx-sec">
            <h3><span className="csx-n">2</span>Recipients</h3>
            <div className="csx-seg" role="tablist">{MODES.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={f.mode === k} className={f.mode === k ? 'on' : ''} onClick={() => set({ mode: k })}>{l}</button>)}{f.channel === 'WhatsApp' && <button type="button" role="tab" aria-selected={typed} className={typed ? 'on' : ''} onClick={pickTyped}>Type a number</button>}</div>
            {f.mode === 'requirement' && (
              <label className="csx-f"><span className="csx-lab"><span>Requirements <i>*</i></span></span>
                <select multiple size={Math.min(6, Math.max(3, pk.requirements.length))} value={f.requirementIds} onChange={(e) => set({ requirementIds: [...e.target.selectedOptions].map((o) => o.value) })}>
                  {pk.requirements.map((r) => <option key={r.id} value={r.id}>{`${r.code ? `${r.code} · ` : ''}${r.title}${r.client ? ` · ${r.client}` : ''} (${r.people})`}</option>)}
                </select><small>Hold Ctrl to pick more than one.</small>
              </label>
            )}
            {f.mode === 'recruiter' && (
              <label className="csx-f"><span className="csx-lab"><span>Recruiters <i>*</i></span></span>
                <select multiple size={Math.min(6, Math.max(3, pk.recruiters.length))} value={f.recruiterIds} onChange={(e) => set({ recruiterIds: [...e.target.selectedOptions].map((o) => o.value) })}>
                  {pk.recruiters.map((r) => <option key={r.id} value={r.id}>{`${r.name} (${r.people})`}</option>)}
                </select><small>The candidates assigned to them. Hold Ctrl to pick more than one.</small>
              </label>
            )}
            {f.mode === 'team' && (
              <label className="csx-f"><span className="csx-lab"><span>Team <i>*</i></span></span>
                <select value={f.teamTlId} onChange={(e) => set({ teamTlId: e.target.value })}><option value="">Pick a team lead</option>{pk.teams.map((t) => <option key={t.id} value={t.id}>{`${t.name}'s team (${t.people})`}</option>)}</select>
              </label>
            )}
            {f.mode === 'custom' && (
              <div className="csx-f"><span className="csx-lab"><span>Candidates <i>*</i></span></span>
                {picked.length > 0 && <div className="rem-quick">{picked.map((p) => <span key={p.id} className="sm-recip">{p.name}<button type="button" className="link-btn" aria-label={`Remove ${p.name}`} onClick={() => setPicked(picked.filter((x) => x.id !== p.id))}>×</button></span>)}</div>}
                <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Type a name or mobile to add" />
                {found.length > 0 && <div className="rem-quick" style={{ marginTop: 4 }}>{found.filter((x) => !picked.some((p) => p.id === x.id)).map((x) => <button key={x.id} type="button" className="btn btn-sm btn-ghost" onClick={() => { setPicked([...picked, { id: x.id, name: x.name }]); setFind(''); }}>{`+ ${x.name}`}</button>)}</div>}
              </div>
            )}
            {f.mode === 'all' && <p className="csx-help">Every candidate in your area who is still in process (narrow it with the filters below).</p>}
            {typed && (
              <>
                <div className="csx-row2">
                  <label className="csx-f"><span className="csx-lab"><span>Name <i>*</i></span></span><input value={typedName} maxLength={60} onChange={(e) => setTypedName(e.target.value)} /></label>
                  <label className="csx-f"><span className="csx-lab"><span>Mobile number <i>*</i></span></span><input type="tel" inputMode="tel" value={typedTo} maxLength={16} onChange={(e) => setTypedTo(e.target.value)} /></label>
                </div>
                {typedRows.length > 0 && (
                  <div className="csx-list">
                    <table className="rem-table">
                      <thead><tr><th>Name</th><th>Mobile</th><th>Time</th><th>Status</th><th /></tr></thead>
                      <tbody>{typedRows.map((r) => (
                        <tr key={r.id}><td><b>{r.name}</b></td><td className="small-muted">{r.phone}</td><td className="small-muted">{when(r.sendAt)}</td>
                          <td>{r.status === 'planned' ? 'Waiting' : r.status === 'sending' ? 'Sending' : r.status === 'sent' ? 'Sent' : r.status === 'cancelled' ? 'Cancelled' : 'Failed'}{r.status === 'failed' && r.detail ? <div className="csx-err">{r.detail}</div> : null}</td>
                          <td>{r.status === 'planned' && <button type="button" className="link-btn" onClick={() => cancelTyped(r.id)}>Cancel</button>}</td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
              </>
            )}
            {!typed && (<>
            <details className="csx-more"><summary>Filters (optional): step, client, place, day added</summary>
              <div className="csx-f"><span className="csx-lab"><span>Candidate step</span></span><div className="rem-quick">{pk.stages.map((s) => <button key={s.code} type="button" className={`btn btn-sm${f.stages.includes(s.code) ? ' btn-primary' : ' btn-ghost sm-chip'}`} onClick={() => multi('stages', s.code)}>{`${stageLabel(s.code)} (${s.people})`}</button>)}</div><small>None picked = everyone still in process.</small></div>
              <div className="csx-row2">
                <label className="csx-f"><span className="csx-lab"><span>Client</span></span><select value={f.clientId} onChange={(e) => set({ clientId: e.target.value })}><option value="">Any client</option>{pk.clients.map((c) => <option key={c.id} value={c.id}>{`${c.name} (${c.people})`}</option>)}</select></label>
                <label className="csx-f"><span className="csx-lab"><span>Job location contains</span></span><input value={f.location} onChange={(e) => set({ location: e.target.value })} placeholder="e.g. Hyderabad" /></label>
              </div>
              <div className="csx-row2">
                <label className="csx-f"><span className="csx-lab"><span>Added from</span></span><input type="date" value={f.addedFrom} onChange={(e) => set({ addedFrom: e.target.value })} /></label>
                <label className="csx-f"><span className="csx-lab"><span>Added to</span></span><input type="date" value={f.addedTo} onChange={(e) => set({ addedTo: e.target.value })} /></label>
              </div>
            </details>
            <div className="csx-who">
              <button type="button" className="btn btn-primary" disabled={whoBusy} onClick={findPeople}>{whoBusy ? 'Finding…' : 'Find recipients'}</button>
              {who ? (
                <div className="csx-est">
                  <button type="button" className={`csx-pill ok${showList === 'in' ? ' sel' : ''}`} onClick={() => setShowList(showList === 'in' ? '' : 'in')}><b>{who.eligible.length}</b> will get it</button>
                  <button type="button" className={`csx-pill no${showList === 'out' ? ' sel' : ''}`} onClick={() => setShowList(showList === 'out' ? '' : 'out')}><b>{who.excluded.length}</b> left out</button>
                  {who.eligible.some((p) => p.clash) && <span className="csx-pill warn"><b>{who.eligible.filter((p) => p.clash).length}</b> clash</span>}
                </div>
              ) : <small className="csx-help">Press it to see who gets the message and who is left out (and why).</small>}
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
            </>)}
          </section>

          {/* 3 SCHEDULE */}
          <section className="csx-sec">
            <h3><span className="csx-n">3</span>When to send</h3>
            <div className="csx-row3">
              <label className="csx-f"><span className="csx-lab"><span>Start date <i>*</i></span></span><input type="date" value={f.startDate} min={istDate(new Date().toISOString())} onChange={(e) => set({ startDate: e.target.value })} /></label>
              <label className="csx-f"><span className="csx-lab"><span>Time <i>*</i></span></span><input type="time" value={f.startTime} onChange={(e) => set({ startTime: e.target.value })} /></label>
              <label className="csx-f"><span className="csx-lab"><span>Repeat</span></span><select value={f.repeat} onChange={(e) => set({ repeat: e.target.value })}>{REPEATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            </div>
            {f.repeat === 'weekly' && <div className="csx-f"><span className="csx-lab"><span>On</span></span><div className="rem-quick">{WEEKDAYS.map(([n, l]) => <button key={n} type="button" className={`btn btn-sm${f.weekdays.includes(n) ? ' btn-primary' : ' btn-ghost sm-chip'}`} onClick={() => multi('weekdays', n)}>{l}</button>)}</div></div>}
            {f.repeat === 'monthly' && <label className="csx-f" style={{ maxWidth: 220 }}><span className="csx-lab"><span>Day of the month</span></span><input type="number" min={1} max={31} value={f.monthDay} onChange={(e) => set({ monthDay: e.target.value })} /></label>}
            {f.repeat !== 'once' && (
              <div className="csx-row2">
                <label className="csx-f"><span className="csx-lab"><span>Ends</span></span><select value={f.endMode} onChange={(e) => set({ endMode: e.target.value })}><option value="count">After a number of messages</option><option value="until">On a date</option></select></label>
                {f.endMode === 'count' ? <label className="csx-f"><span className="csx-lab"><span>Messages (max per person)</span></span><input type="number" min={1} max={30} value={f.totalCount} onChange={(e) => set({ totalCount: e.target.value })} /></label>
                  : <label className="csx-f"><span className="csx-lab"><span>End date</span></span><input type="date" value={f.endDate} min={f.startDate} onChange={(e) => set({ endDate: e.target.value })} /></label>}
              </div>
            )}
            <div className="csx-row3">
              <label className="csx-f"><span className="csx-lab"><span>Time zone</span></span><select value={f.timezone} onChange={(e) => set({ timezone: e.target.value })}>{opt.timezones.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label>
              <label className="csx-f"><span className="csx-lab"><span>Sending window from</span></span><input type="time" value={f.windowStart} onChange={(e) => set({ windowStart: e.target.value })} /></label>
              <label className="csx-f"><span className="csx-lab"><span>to</span></span><input type="time" value={f.windowEnd} onChange={(e) => set({ windowEnd: e.target.value })} /></label>
            </div>
            <p className="csx-help">{`The Admin's sending hours are ${opt.hours.windowStart}-${opt.hours.windowEnd}; a time outside them is refused before anything is saved.`}</p>
            {!typed && pv.error && <div className="csx-err" style={{ marginTop: 6 }}>{pv.error}</div>}
            {!typed && pv.error && <EarliestButton earliest={pv.earliest} onUse={(e) => set({ startDate: e.date, startTime: e.time })} />}
          </section>

          {/* 4 ADVANCED */}
          <section className="csx-sec">
            <h3><span className="csx-n">4</span>Advanced options</h3>
            <ul className="csx-checks">
              <li>Track delivery status: every message shows sent, delivered or failed with the reason.</li>
              <li>Retry failed messages: a failed or skipped message can be sent again from the list, after reading why.</li>
              <li>Duplicate prevention: the same words to the same person at the same time are refused.</li>
              <li>{`Frequency cap: at most ${opt.limits.maxPlannedPerCandidate} planned messages per candidate.`}</li>
              <li>Opt-out respected: do-not-contact, withdrawn consent and STOP replies are left out.</li>
            </ul>
            <label className="csx-f"><span className="csx-lab"><span>Internal note (optional)</span><small className="csx-count">{`${f.note.length}/500`}</small></span><textarea rows={2} maxLength={500} value={f.note} onChange={(e) => set({ note: e.target.value })} placeholder="Only your team sees this." /></label>
          </section>
        </div>

        {/* LIVE PREVIEW + SUMMARY */}
        <aside className="csx-side">
          <section className="csx-card" ref={previewRef}>
            <div className="csx-cardhead"><h2>Live preview</h2><p>{`As ${who && who.eligible[0] ? who.eligible[0].name : 'a sample candidate'} reads it on ${f.channel}.`}</p></div>
            <PhonePreview channel={f.channel} words={filled} subject={fillFor(f.subject, shownCtx)} time={f.startTime} to={shownCtx.name} />
            {f.channel === 'WhatsApp' && !tplKeyOf(f.template) && !!f.body.trim() && (
              <p className="csx-help">If they have not messaged us today, it starts with “Hello from TeamLink Consultants.” and ends with “Reply STOP to stop these messages.”</p>
            )}
            {!byPhone && (
            <div className="csx-test">
              <input value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder={f.channel === 'Email' ? 'Email for a test' : 'Mobile for a test'} aria-label="Send a test to" />
              <button type="button" className="btn btn-sm" disabled={testBusy || !testTo.trim() || !f.body.trim()} onClick={sendTest}>{testBusy ? 'Sending…' : 'Send test'}</button>
            </div>
            )}
          </section>
          <section className="csx-card">
            <div className="csx-cardhead"><h2>Schedule summary</h2></div>
            <dl className="csx-sum">
              <dt>Recipients</dt><dd>{typed ? (typedName.trim() || 'Not typed yet') : who ? `${who.eligible.length} candidates${who.excluded.length ? ` (${who.excluded.length} left out)` : ''}` : 'Not found yet'}</dd>
              <dt>Channel</dt><dd>{f.channel}</dd>
              <dt>First message</dt><dd>{typed && f.startDate && f.startTime ? when(`${f.startDate}T${f.startTime}:00+05:30`) : pv.summary ? when(pv.summary.first) : '—'}</dd>
              <dt>Repeat</dt><dd>{pv.summary ? pv.summary.label : REPEATS.find(([k]) => k === f.repeat)[1]}</dd>
              <dt>Per person</dt><dd>{pv.summary && pv.summary.total ? `${pv.summary.total} message(s)` : '—'}</dd>
              <dt>Type</dt><dd>{f.messageType}</dd>
            </dl>
          </section>
        </aside>
      </div>

      <div className="csx-bar">
        {problems.length > 0 && <span className="csx-why">{problems[0]}</span>}
        <button type="button" className="btn" onClick={back}>Cancel</button>
        <button type="button" className="btn" onClick={saveDraft}>Save draft</button>
        <button type="button" className="btn" onClick={() => previewRef.current && previewRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' })}>Preview</button>
        <button type="button" className="btn btn-primary" disabled={busy || problems.length > 0 || over} onClick={() => (typed ? scheduleTyped() : setConfirm(true))}>Schedule message</button>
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
          <div className="sm-words" style={{ marginTop: 8 }}>{filled}</div>
        </Modal>
      )}
    </div>
  );
}
