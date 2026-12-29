import { useEffect, useRef, useState, useCallback } from 'react';
import api from '../../api';
import StatusChip from '../ui/StatusChip.jsx';
import {
  istDate, istTime, fromIst, addDays, when, STATUS_WORD, STATUS_TONE,
} from './remUtil.js';
import AdvancedScheduler, {
  defaultRecurring, specPayload, useSchedulePreview, ScheduleSummary, DatesTimesPicker, defaultDates, datesPayload,
} from './AdvancedScheduler.jsx';
import ScheduleList from './ScheduleList.jsx';
import MessageSide, { DeliveryTiles, fillWords, fillTemplate, T_KEYS, isDelivered, DltBlanks, dltBlanks, dltLeft } from './MessageSide.jsx';
import SmsOwnRequest, { OWN_SMS, OWN_SMS_LABEL, PHONE_SMS, PHONE_SMS_LABEL } from './SmsOwnRequest.jsx';
import './reminders.css';
import './compose.css';

// ---------------------------------------------------------------------------
// "Messages" - a tab of the candidate profile (founder 2026-11-20: "there must be an option to schedule ANY kind of message").
// A recruiter / team lead writes any message to this candidate and schedules it for a later date and time on WhatsApp, SMS or Email.
// LAYOUT (founder 2026-12-08, second design: "keep every feature, reorganise the screen"):
//   Compose           two columns: the form in folding steps on the left (Recipient, Channel, Template, Message, Schedule type,
//                     Schedule settings - only the fields of the chosen type - and Review) as numbered parts of ONE white card in the look of
//                     + Schedule message (2026-12-08: channel cards, "+ Variable", the counter inside the box), the live preview in a phone, schedule summary,
//                     delivery info and checks on the right (sticky; under the form on a narrow screen). Save draft / Preview /
//                     Schedule message at the foot.
//   Scheduled         the person's waiting one-time messages: Edit, Cancel
//   Recurring         the repeating schedules (pause / resume / edit / cancel, each occurrence) and the automatic reminders
//   History           sent, failed and cancelled messages as one table: Send again on a failed one, each message's own history
//   Delivery reports  the counts, and per message the tries, the provider's reference, the failure reason; Download as CSV
// Every rule is the server's, unchanged: the sending hours, the time zone, the end of a repeating schedule, no double schedule
// (idempotency key), pause / resume / cancel, Sent is not Delivered, who may see and do what, the audit history.
// BDE side: reads only (canCreate false); a count-only login sees only the numbers.
// (backend: /api/ats/reminders/messages/*, utils/scheduledMessages.js; /api/ats/scheduled-messages, utils/messageSchedules.js)
// ---------------------------------------------------------------------------
const roundUp5 = (ms) => Math.ceil(ms / 300000) * 300000;
const sectionOf = (m) => (m.status === 'planned' ? 'planned' : ['sent', 'delivered'].includes(m.status) ? 'sent' : ['failed', 'skipped'].includes(m.status) ? 'failed' : 'cancelled');
const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const HOW = { one: 'One-time', rec: 'Recurring', dates: 'Multiple dates' };
const cut = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

// a waiting message (Scheduled tab)
function Row({ m, onEdit, onCancel, busy, readOnly = false, ctx }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="sm-row" data-testid="sm-row-planned">
      <div className="sm-row-top">
        <b>{when(m.sendAt)}</b>
        <span className="smx-chan">{m.channel}</span>
        <StatusChip tone="blue">{m.attempts ? `Waiting · try ${m.attempts + 1}` : 'Waiting'}</StatusChip>
        <span className="small-muted sm-by">{m.createdBy ? `by ${m.createdBy}` : ''}</span>
      </div>
      {m.channel === 'Email' && m.subject && <div className="small-muted" style={{ fontSize: 12.5 }}>{`Subject: ${fillWords(m.subject, ctx)}`}</div>}
      <div className="sm-words">{fillWords(m.body, ctx)}</div>
      {m.reason && <div className="rem-warn">{m.reason}</div>}
      <div className="rem-actions" style={{ marginTop: 6 }}>
        {!readOnly && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onEdit(m)}>Edit</button>}
        {!readOnly && <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => onCancel(m)}>Cancel</button>}
        {m.history && m.history.length > 1 && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(!open)}>{open ? 'Hide history' : 'History'}</button>}
      </div>
      {open && <div className="rem-hist">{m.history.map((h) => `${when(h.at)} · ${h.by}: ${h.text}`).join('\n')}</div>}
    </div>
  );
}

// a folding step of the Compose form (2026-12-08: in the look of + Schedule message - a numbered part of one white card)
function Section({ n, title, summary, open, onToggle, children, testid }) {
  return (
    <section className={`smx-sec csx-sec smx-fold${open ? ' open' : ''}`} data-testid={testid}>
      <button type="button" className="smx-sec-h" aria-expanded={open} onClick={onToggle}>
        <span className="csx-n">{n}</span>
        <span className="smx-sec-t">{title}</span>
        {!open && summary && <span className="smx-sec-s">{summary}</span>}
        <span className="smx-sec-c" aria-hidden="true">{open ? '▾' : '▸'}</span>
      </button>
      {open && <div className="smx-sec-b">{children}</div>}
    </section>
  );
}

// History tab: one line per sent / failed / cancelled message
function HistoryTable({ rows, ctx, busy, readOnly, onAgain }) {
  const [show, setShow] = useState('all');
  const [open, setOpen] = useState(null);
  const pick = rows.filter((m) => show === 'all' || sectionOf(m) === show);
  const n = (k) => rows.filter((m) => sectionOf(m) === k).length;
  return (
    <div>
      <div className="smx-chips" role="group" aria-label="Show">
        {[['all', `All (${rows.length})`], ['sent', `Sent (${n('sent')})`], ['failed', `Failed or not sent (${n('failed')})`], ['cancelled', `Cancelled (${n('cancelled')})`]].map(([k, label]) => (
          <button key={k} type="button" className={`smx-chip${show === k ? ' on' : ''}`} aria-pressed={show === k} onClick={() => setShow(k)}>{label}</button>
        ))}
      </div>
      {!pick.length ? <div className="small-muted smx-empty">Nothing here yet.</div> : (
        <div className="smx-tablewrap">
          <table className="smd-table smx-table" data-testid="sm-history-table">
            <thead><tr><th>When</th><th>Channel</th><th>Message</th><th>Status</th><th>By</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {pick.map((m) => {
                const s = sectionOf(m);
                const words = (s === 'sent' && m.text) || fillWords(m.body, ctx);
                return [
                  <tr key={m.id}>
                    <td className="smd-time">{when(m.sentAt || m.sendAt)}</td>
                    <td><span className="smx-chan">{m.channel}</span></td>
                    <td className="smx-msgcell">
                      {m.channel === 'Email' && m.subject && <div className="small-muted smd-sub">{`Subject: ${fillWords(m.subject, ctx)}`}</div>}
                      {cut(words, 110)}
                      {m.reason && s !== 'sent' && <div className={s === 'failed' ? 'rem-bad' : 'rem-hist'}>{m.reason}</div>}
                    </td>
                    <td>
                      <StatusChip tone={s === 'sent' ? (isDelivered(m) ? 'green' : 'blue') : (STATUS_TONE[m.status] || 'grey')}>{s === 'sent' ? (isDelivered(m) ? 'Delivered' : 'Sent') : (STATUS_WORD[m.status] || m.status)}</StatusChip>
                    </td>
                    <td className="small-muted">{m.createdBy || ''}</td>
                    <td className="smd-acts">
                      {!readOnly && s === 'failed' && <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => onAgain(m)}>Send again</button>}
                      <button type="button" className="smd-link" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>{open === m.id ? 'Close' : 'Details'}</button>
                    </td>
                  </tr>,
                  open === m.id && (
                    <tr key={`${m.id}-d`} className="smx-detail"><td colSpan={6}>
                      <div className="smx-pre smx-detail-words">{words}</div>
                      {m.history && m.history.length > 0 && <ol className="smx-hist">{m.history.map((h, i) => <li key={`${h.at}-${i}`}><b>{when(h.at)}</b>{` · ${h.by}: ${h.text}`}</li>)}</ol>}
                    </td></tr>
                  ),
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// Delivery reports tab: the counts and, per message, what the provider said
function Reports({ d }) {
  const rows = [...(d.messages || [])].sort((a, b) => String(b.sendAt).localeCompare(String(a.sendAt)));
  const word = (m) => { const s = sectionOf(m); return s === 'planned' ? 'Waiting' : s === 'sent' ? (isDelivered(m) ? 'Delivered' : 'Sent') : (STATUS_WORD[m.status] || m.status); };
  const download = () => {
    const head = ['Due', 'Sent at', 'Channel', 'Status', 'Delivery report', 'Tries', 'Provider reference', 'Failure reason', 'Scheduled by', 'Message'];
    const lines = rows.map((m) => [when(m.sendAt), m.sentAt ? when(m.sentAt) : '', m.channel, word(m), m.deliveryStatus || '', m.attempts || 0, m.providerRef || '', ['failed', 'skipped'].includes(m.status) ? (m.reason || '') : '', m.createdBy || '', m.text || fillWords(m.body, d.context)]);
    const csv = [head, ...lines].map((r) => r.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `messages-${(d.candidate.name || 'candidate').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${istDate(new Date().toISOString())}.csv`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="smx-reports">
      <DeliveryTiles d={d} />
      <div className="smx-rep-bar">
        <span className="small-muted">“Sent” means the provider took the message; “Delivered” only when the provider reports it. Some SMS providers send no delivery report, so those stay “Sent”.</span>
        <button type="button" className="btn btn-sm" disabled={!rows.length} onClick={download} data-testid="sm-report-csv">Download CSV</button>
      </div>
      {!rows.length ? <div className="small-muted smx-empty">No message to this person yet.</div> : (
        <div className="smx-tablewrap">
          <table className="smd-table smx-table" data-testid="sm-report-table">
            <thead><tr><th>Due</th><th>Channel</th><th>Status</th><th>Delivery report</th><th>Tries</th><th>Provider reference</th><th>Failure reason</th></tr></thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <td className="smd-time">{when(m.sendAt)}{m.sentAt && <div className="small-muted smd-sub">{`sent ${when(m.sentAt)}`}</div>}</td>
                  <td><span className="smx-chan">{m.channel}</span></td>
                  <td>{word(m)}</td>
                  <td>{m.deliveryStatus || <span className="small-muted">—</span>}</td>
                  <td>{m.attempts || 0}{m.nextAttemptAt && m.status === 'planned' && <div className="small-muted smd-sub">{`next ${when(m.nextAttemptAt)}`}</div>}</td>
                  <td className="smx-ref">{m.providerRef || <span className="small-muted">—</span>}</td>
                  <td>{['failed', 'skipped'].includes(m.status) || (m.status === 'planned' && m.attempts) ? <span className="rem-bad">{m.reason || 'No reason given'}</span> : <span className="small-muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(d.schedules || []).length > 0 && <div className="small-muted" style={{ fontSize: 12.5, marginTop: 8 }}>The messages of a repeating schedule are in the Recurring tab: open a schedule to see each one.</div>}
    </div>
  );
}

export default function ScheduleMessageTab({ candidateId, applicationId = null }) {
  const [d, setD] = useState(null);
  const [loadErr, setLoadErr] = useState('');
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const [view, setView] = useState(null); // compose | scheduled | recurring | history | reports (2026-12-08)
  const [channel, setChannel] = useState('WhatsApp');
  const [pick, setPick] = useState('tomorrow'); // in1h | today5 | tomorrow | custom
  const [date, setDate] = useState('');
  const [time, setTime] = useState('10:00');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState(null); // the message being edited
  const [err, setErr] = useState('');
  const [suggest, setSuggest] = useState(null);
  const [note, setNote] = useState('');
  const [warn, setWarn] = useState('');
  const [busy, setBusy] = useState(false);
  // ADVANCED SCHEDULING (2026-11-20): one-time or recurring, more recipients, the live summary
  const [howOften, setHowOften] = useState('one'); // one | rec | dates (multiple dates x multiple times, 2026-12-05)
  const [rec, setRec] = useState(() => defaultRecurring());
  const [multi, setMulti] = useState(() => defaultDates());
  const [others, setOthers] = useState([]); // more candidates: [{ id, name }]
  const [find, setFind] = useState('');
  const [found, setFound] = useState([]);
  const [editSched, setEditSched] = useState(null); // a repeating schedule being changed
  const [result, setResult] = useState(null); // { created, skipped, refused } of a many-candidates schedule
  const idem = useRef(newKey());
  const area = useRef(null);
  const formRef = useRef(null);
  const previewRef = useRef(null);
  const [tplKey, setTplKey] = useState(''); // the ready message picked in Template (2026-12-08)
  const [ownSms, setOwnSms] = useState(false); // an SMS: "Write my own (needs DLT approval)" picked in Template (2026-12-21)
  const [phoneSms, setPhoneSms] = useState(false); // an SMS that goes from the recruiter's own phone (2026-12-29)
  const [folded, setFolded] = useState({}); // the Compose steps folded shut by the person
  const [flash, setFlash] = useState(false);
  const [drafts, setDrafts] = useState([]); // this login's saved drafts for this candidate
  const [draftId, setDraftId] = useState(null);
  const [varOpen, setVarOpen] = useState(false); // the "+ Variable" list (2026-12-08)

  useEffect(() => {
    if (!candidateId) return undefined;
    let live = true;
    api.get(`/ats/reminders/messages/candidate/${candidateId}`, { params: applicationId ? { applicationId } : {} })
      .then((r) => { if (live) { setD(r.data); setLoadErr(''); } })
      .catch((e) => { if (live) { setD(null); setLoadErr(e.response?.data?.error || 'Could not load the scheduled messages.'); } });
    return () => { live = false; };
  }, [candidateId, applicationId, tick]);
  // the first tab: Compose for one who may write, Scheduled for one who only reads
  useEffect(() => { if (d && !view) setView(d.canCreate === false ? 'scheduled' : 'compose'); }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  // the drafts this login saved for this candidate (Save draft keeps the form as it is; nothing is scheduled)
  const loadDrafts = useCallback(() => {
    api.get('/ats/scheduled-messages/drafts')
      .then((r) => setDrafts((r.data.drafts || []).filter((x) => x.form && x.form.source === 'profile' && x.form.candidateId === candidateId)))
      .catch(() => setDrafts([]));
  }, [candidateId]);
  useEffect(() => { if (d && d.access === 'full' && d.canCreate !== false) loadDrafts(); }, [d && d.access, d && d.canCreate, loadDrafts]); // eslint-disable-line react-hooks/exhaustive-deps

  // the quick buttons set the date and time (India time); "Pick date and time" lets the person type them
  const choose = (kind) => {
    setPick(kind); setErr(''); setSuggest(null);
    const now = Date.now();
    if (kind === 'in1h') { const t = new Date(roundUp5(now + 3600000)).toISOString(); setDate(istDate(t)); setTime(istTime(t)); }
    else if (kind === 'today5') { setDate(istDate(new Date(now).toISOString())); setTime('17:00'); }
    else if (kind === 'tomorrow') { setDate(addDays(istDate(new Date(now).toISOString()), 1)); setTime('10:00'); }
  };
  useEffect(() => { if (!date) choose('tomorrow'); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  // when the chosen way cannot be used for this person, move to one that can
  useEffect(() => {
    if (!d || !d.channels) return;
    const cur = d.channels.find((c) => c.channel === channel);
    if (cur && !cur.offered) { const first = d.channels.find((c) => c.offered); if (first) setChannel(first.channel); }
  }, [d]); // eslint-disable-line react-hooks/exhaustive-deps

  const sendAtIso = fromIst(date, time);

  const resetForm = () => {
    setEditing(null); setEditSched(null); setBody(''); setSubject(''); setErr(''); setSuggest(null); setTplKey(''); setOwnSms(false); setPhoneSms(false); choose('tomorrow');
    setOthers([]); setFind(''); setFound([]); setDraftId(null); idem.current = newKey();
  };
  // the window of the company (07:00-20:00) as the default of a new recurring schedule
  useEffect(() => { if (d && d.advanced && !editSched) setRec((r) => ({ ...r, windowStart: d.advanced.window.start, windowEnd: d.advanced.window.end })); }, [d && d.advanced]); // eslint-disable-line react-hooks/exhaustive-deps
  // more recipients: the candidate search of the app (only candidates this login may see are offered; the server checks again)
  useEffect(() => {
    if (!find.trim()) { setFound([]); return undefined; }
    const t = setTimeout(() => { api.get('/candidates/picker', { params: { q: find.trim() } }).then((r) => setFound((r.data.rows || []).filter((c) => c.id !== candidateId && !others.some((o) => o.id === c.id)).slice(0, 8))).catch(() => setFound([])); }, 250);
    return () => clearTimeout(t);
  }, [find]); // eslint-disable-line react-hooks/exhaustive-deps
  const timing = () => (howOften === 'dates' ? datesPayload(multi) : specPayload(rec));
  const advancedPayload = howOften === 'rec' || howOften === 'dates' ? timing() : (sendAtIso ? { kind: 'one-time', startAt: sendAtIso } : null);
  const preview2 = useSchedulePreview(advancedPayload, !!d && d.access === 'full' && !editing);
  const insert = (text) => {
    const el = area.current;
    if (!el) { setBody((b) => `${b}${text}`); return; }
    const s = el.selectionStart == null ? body.length : el.selectionStart;
    const e = el.selectionEnd == null ? body.length : el.selectionEnd;
    const next = body.slice(0, s) + text + body.slice(e);
    setBody(next);
    setTimeout(() => { try { el.focus(); el.setSelectionRange(s + text.length, s + text.length); } catch { /* none */ } }, 0);
  };
  const applyTemplate = (t) => {
    setBody(t.body); if (channel === 'Email') setSubject(t.subject);
    setTimeout(() => { try { area.current && area.current.focus(); } catch { /* none */ } }, 0);
  };
  // Template: an approved template of Administration > Message templates ("mt:<id>") or a ready wording; an SMS has only the first
  const pickTemplate = (key) => {
    const old = d.templates.find((x) => x.key === tplKey);
    const t = d.templates.find((x) => x.key === key);
    setTplKey(key); setErr('');
    if (t) applyTemplate(t); else if (channel === 'SMS' || (old && old.locked)) setBody('');
  };
  // a way change: a template of another way does not fit; an SMS starts empty (only a DLT-approved template can go)
  const pickChannel = (ch) => {
    if (ch === channel) return;
    const cur = d.templates.find((t) => t.key === tplKey);
    const fits = !!cur && (cur.channel ? cur.channel === ch : ch !== 'SMS');
    if (!fits) { setTplKey(''); if (ch === 'SMS' || (cur && cur.locked)) setBody(''); }
    setOwnSms(false); setPhoneSms(false); setChannel(ch); setErr('');
  };
  // edits and "Send again" open Compose with the form filled
  const toForm = () => { setView('compose'); setFolded({}); setTimeout(() => { try { formRef.current && formRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* none */ } }, 0); };
  const showPreview = () => {
    try { previewRef.current && previewRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch { /* none */ }
    setFlash(true); setTimeout(() => setFlash(false), 1200);
  };
  const dropDraft = (id) => api.delete(`/ats/scheduled-messages/drafts/${id}`).catch(() => null);

  const submit = async () => {
    setErr(''); setSuggest(null); setNote(''); setWarn(''); setResult(null);
    const byPhone = channel === 'SMS' && phoneSms;
    const templateKey = !byPhone && String(tplKey || '').startsWith('mt:') ? tplKey : null;
    if (channel === 'SMS' && !byPhone && !templateKey) { setErr('Pick an approved SMS template in Template: an SMS goes only on a DLT-approved template.'); return; }
    const smsTpl = channel === 'SMS' && !byPhone ? d.templates.find((t) => t.key === templateKey) : null;
    if (smsTpl && dltLeft(smsTpl.body, body)) { setErr('Fill every blank of the SMS template first (under the message).'); return; }
    if (!body.trim()) { setErr('Write the message first.'); return; }
    if (howOften === 'one' && !sendAtIso) { setErr('Pick the date and time when the message should go.'); return; }
    // a recurring message, a repeating schedule being changed, or more than one candidate: the schedule engine (/api/ats/scheduled-messages)
    if (howOften === 'dates' && !(multi.dates.length && multi.times.length)) { setErr('Add at least one date and one time.'); return; }
    const usedDraft = draftId;
    // from the phone always through the schedule engine, which marks it so the SMS company never gets it
    if (howOften === 'rec' || howOften === 'dates' || editSched || others.length || (byPhone && !editing)) {
      setBusy(true);
      try {
        const words = { channel, body, templateKey, ...(channel === 'Email' ? { subject } : {}), ...(byPhone ? { viaPhone: true } : {}) };
        if (editSched) {
          const r = await api.patch(`/ats/scheduled-messages/${editSched.id}`, { ...words, ...timing() });
          setNote(`Changes saved: ${r.data.schedule.frequencyLabel}. The messages already sent stay as they are.`);
        } else {
          const ids = [candidateId, ...others.map((o) => o.id)];
          const r = await api.post('/ats/scheduled-messages', {
            ...words, candidateIds: ids, ...(applicationId ? { applicationIds: { [candidateId]: applicationId } } : {}), idempotencyKey: idem.current,
            ...(howOften === 'rec' || howOften === 'dates' ? timing() : { kind: 'one-time', startAt: sendAtIso }),
          });
          const s = r.data.summary;
          setNote(`Scheduled: ${s.label}${s.first ? `, first ${when(s.first)}` : ''}${ids.length > 1 ? ` - ${r.data.message}` : ''}.${byPhone ? " It shows in Today's tasks then, for you to send." : ''}`);
          if (ids.length > 1) setResult(r.data);
        }
        if (usedDraft) { await dropDraft(usedDraft); loadDrafts(); }
        resetForm(); reload();
      } catch (e) {
        const b = e.response?.data || {};
        setErr(b.error || 'Could not schedule the message. Please try again.');
        if (b.created || b.refused || b.skipped) setResult(b);
      } finally { setBusy(false); }
      return;
    }
    setBusy(true);
    try {
      const payload = { channel, sendAt: sendAtIso, body, templateKey, ...(channel === 'Email' ? { subject } : {}), ...(applicationId ? { applicationId } : {}) };
      const r = editing ? await api.patch(`/ats/reminders/messages/${editing.id}`, payload) : await api.post(`/ats/reminders/messages/candidate/${candidateId}`, payload);
      setNote(`${editing ? 'Changes saved.' : 'Scheduled.'} It goes ${when(r.data.message.sendAt)} by ${r.data.message.channel}.`);
      setWarn(r.data.warning || '');
      if (usedDraft) { await dropDraft(usedDraft); loadDrafts(); }
      resetForm(); reload();
    } catch (e) {
      setErr(e.response?.data?.error || 'Could not schedule the message. Please try again.');
      setSuggest(e.response?.data?.suggestion || null);
    } finally { setBusy(false); }
  };
  // Save draft: the form as it is, for this login only; nothing is scheduled (the server's drafts, the same as ATS -> Schedule Messages)
  const saveDraft = async () => {
    setErr(''); setNote(''); setWarn('');
    if (!body.trim()) { setErr('Write something first: an empty draft is not kept.'); return; }
    setBusy(true);
    try {
      const form = {
        source: 'profile', candidateId, applicationId, phoneSms: channel === 'SMS' && phoneSms, name: `${d.candidate.name} · ${channel} · ${cut(body, 40)}`,
        channel, subject, body, tplKey, howOften, rec, multi, pick, date, time,
      };
      const r = await api.post('/ats/scheduled-messages/drafts', { ...(draftId ? { id: draftId } : {}), form });
      setDraftId(r.data.id); setNote(r.data.message || 'Draft saved. Nothing is scheduled until you press Schedule message.'); loadDrafts();
    } catch (e) { setErr(e.response?.data?.error || 'Could not save the draft.'); } finally { setBusy(false); }
  };
  const openDraft = (x) => {
    const f = x.form || {};
    setEditing(null); setEditSched(null); setOthers([]);
    setChannel(f.channel || 'WhatsApp'); setSubject(f.subject || ''); setBody(f.body || ''); setTplKey(f.tplKey || ''); setPhoneSms(!!f.phoneSms); setOwnSms(false);
    setHowOften(['one', 'rec', 'dates'].includes(f.howOften) ? f.howOften : 'one');
    if (f.rec) setRec(f.rec); if (f.multi) setMulti(f.multi);
    if (f.pick === 'custom' && f.date && f.time) { setPick('custom'); setDate(f.date); setTime(f.time); } else choose(f.pick || 'tomorrow');
    setDraftId(x.id); setErr(''); setNote(`Draft opened (saved ${when(x.at)}).`); idem.current = newKey();
    toForm();
  };
  const deleteDraft = async (x) => {
    if (!window.confirm('Delete this draft? Nothing was scheduled from it.')) return;
    await dropDraft(x.id); if (draftId === x.id) setDraftId(null); loadDrafts();
  };
  // a repeating schedule: its words and its timing come back into the form
  const editSchedule = (s) => {
    setEditing(null); setEditSched(s); setHowOften(s.kind === 'dates' ? 'dates' : 'rec'); setChannel(s.channel);
    if (s.kind === 'dates') setMulti({ ...defaultDates(), dates: s.dates || [], times: s.times || [], timezone: s.timezone || 'Asia/Kolkata' }); setBody(s.body || ''); setSubject(s.subject || ''); setTplKey(s.templateKey || ''); setPhoneSms(!!s.viaPhone); setOwnSms(false); setErr(''); setNote(''); setResult(null);
    const start = s.nextAt || s.startAt;
    setRec({
      kind: 'recurring', frequency: s.frequency || 'daily', weekdays: s.weekdays && s.weekdays.length ? s.weekdays : [1], monthDay: s.monthDay || 1, intervalValue: s.intervalValue || 2, intervalUnit: s.intervalUnit || 'days',
      startDate: istDate(start), startTime: istTime(start), endMode: s.endMode || 'count', totalCount: s.totalCount || 5, endDate: s.endDate || addDays(istDate(start), 6),
      timezone: s.timezone || 'Asia/Kolkata', windowStart: s.windowStart || '07:00', windowEnd: s.windowEnd || '20:00',
    });
    toForm();
  };
  const edit = (m) => {
    setEditSched(null); setHowOften('one');
    setEditing(m); setChannel(m.channel); setBody(m.body || ''); setSubject(m.subject || ''); setTplKey(m.templateKey || ''); setPhoneSms(!!m.viaPhone); setOwnSms(false); setDate(istDate(m.sendAt)); setTime(istTime(m.sendAt)); setPick('custom'); setErr(''); setSuggest(null); setNote('');
    toForm();
  };
  const cancel = async (m) => {
    if (!window.confirm('Cancel this message? It will not be sent.')) return;
    setBusy(true); setErr(''); setNote('');
    try { await api.delete(`/ats/reminders/messages/${m.id}`); setNote('Cancelled.'); reload(); } catch (e) { setErr(e.response?.data?.error || 'Could not cancel it.'); } finally { setBusy(false); }
  };
  const again = (m) => {
    setEditing(null); setEditSched(null); setHowOften('one'); setChannel(m.channel); setBody(m.body || ''); setSubject(m.subject || ''); setTplKey(m.templateKey || ''); setPhoneSms(!!m.viaPhone); setOwnSms(false); setErr(''); setSuggest(null);
    choose('tomorrow'); setNote('The words are ready below. Pick a new time and press Schedule message.');
    toForm();
  };

  if (!d) return <div className="card section"><b>Messages</b><div className="small-muted" style={{ marginTop: 6 }}>{loadErr || 'Loading...'}</div></div>;

  if (d.access === 'count') {
    return (
      <div className="card section sm-wrap">
        <b>Scheduled messages</b>
        <div className="small-muted" style={{ margin: '6px 0' }}>{d.note}</div>
        <div className="rem-card-nums">
          <span><b>{d.counts.planned}</b> waiting</span>
          <span><b>{d.counts.sent}</b> sent</span>
          <span><b>{d.counts.failed}</b> failed</span>
          <span><b>{d.automaticCount}</b> automatic reminders</span>
        </div>
      </div>
    );
  }

  const readOnly = d.canCreate === false;
  const groups = { planned: [], sent: [], failed: [], cancelled: [] };
  d.messages.forEach((m) => groups[sectionOf(m)].push(m));
  groups.planned.sort((a, b) => a.sendAt.localeCompare(b.sendAt));
  const past = [...groups.sent, ...groups.failed, ...groups.cancelled].sort((a, b) => String(b.sentAt || b.sendAt).localeCompare(String(a.sentAt || a.sendAt)));
  const over = body.length > d.maxLength;
  const offered = d.channels.filter((c) => c.offered).length;
  const curCh = d.channels.find((c) => c.channel === channel) || {};
  const tpl = d.templates.find((t) => t.key === tplKey);
  const isMt = !!tpl && String(tpl.key).startsWith('mt:');
  const byPhone = channel === 'SMS' && phoneSms;
  const locked = channel === 'SMS' && !byPhone; // an SMS: the words are the DLT-approved template's, word for word (not from the phone)
  const fillFor = isMt ? fillTemplate : fillWords;
  const smsBlanks = locked && tpl ? dltBlanks(tpl.body).length : 0; // the DLT blanks the person fills
  const blanksLeft = smsBlanks ? dltLeft(tpl.body, body) : 0;
  const approvedHere = d.templates.filter((t) => t.channel === channel);
  const readyHere = channel === 'SMS' ? [] : d.templates.filter((t) => !t.channel);
  const tplOpt = (t) => <option key={t.key} value={t.key} disabled={t.usable === false} title={t.why || ''}>{`${t.label}${t.waApproved ? ' · Meta approved' : ''}${t.usable === false ? ' (cannot be used here)' : ''}`}</option>;
  const tplNote = byPhone
    ? 'Your own words. At that time it shows in Today\'s tasks and you send it.'
    : channel === 'SMS'
    ? (tpl ? `DLT-approved template${tpl.dlt ? ` ${tpl.dlt}` : ''}: the words go exactly as approved, with the blanks filled for each candidate.` : 'An SMS reaches the phone only when it is word for word a DLT-approved template, so only those are listed.')
    : channel === 'WhatsApp' && isMt
      ? (tpl.waApproved ? 'Approved by Meta: when the candidate has not written in the last 24 hours, this template goes. Inside the 24 hours the words below go.' : `Not approved by Meta (${tpl.waStatus || 'None'}): when the candidate has not written in the last 24 hours, the general approved template goes instead of these words.`)
      : 'A ready message fills the words below; change them as you like.';
  // the line beside the button: what is still missing, else "Ready to schedule" (2026-12-08)
  const readyWhy = d.blocked ? 'This candidate cannot be messaged.'
    : (channel === 'SMS' && !byPhone && !isMt) ? 'Pick an approved SMS template.'
    : blanksLeft ? `Fill the ${blanksLeft} blank${blanksLeft > 1 ? 's' : ''} of the SMS template.`
    : !body.trim() ? 'Write the message, or pick a template.'
      : over ? 'The message is too long.'
        : (channel === 'Email' && !subject.trim()) ? 'Add a subject for the email (or it goes as "A message from TeamLink").'
          : (!editing && preview2.error) ? 'Fix the date and time (see the Schedule summary).' : '';
  const unknown = [...new Set([...`${body} ${channel === 'Email' ? subject : ''}`.matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1].toLowerCase()))].filter((k) => !d.placeholders.some((p) => p.key === k) && !(isMt && (T_KEYS[k] || k === 'today')));
  const whenWords = howOften === 'one'
    ? (sendAtIso ? `${when(sendAtIso)} (India time)` : 'Pick a date and time')
    : (preview2.summary && preview2.summary.lines && preview2.summary.lines.length ? preview2.summary.lines.map(([k, v]) => `${k}: ${v}`).slice(0, 2).join(' · ') : (preview2.busy ? 'Working it out…' : 'Pick the start, how often and how many times'));
  const checks = [
    { ok: !d.blocked, text: d.blocked ? d.blocked : 'The candidate can be messaged' },
    { ok: byPhone || curCh.offered !== false, text: !byPhone && curCh.offered === false ? `${channel} cannot be used: ${curCh.reason || 'not available'}` : `${channel} is available` },
    { ok: !!body.trim() && !over, text: !body.trim() ? 'Message is empty' : over ? `Message is too long (${body.length} / ${d.maxLength})` : `Message written (${body.length} / ${d.maxLength})` },
    ...(channel === 'SMS' ? [byPhone ? { ok: true, text: 'You send it from your phone' } : { ok: isMt, text: isMt ? `Approved DLT template: ${tpl.label}` : 'No approved SMS template picked' }] : []),
    ...(smsBlanks ? [{ ok: !blanksLeft, text: blanksLeft ? `${blanksLeft} of ${smsBlanks} blank${smsBlanks > 1 ? 's' : ''} still empty` : `All ${smsBlanks} blank${smsBlanks > 1 ? 's' : ''} filled` }] : []),
    ...(channel === 'WhatsApp' ? [{ ok: true, soft: !(tpl && tpl.waApproved), text: tpl && tpl.waApproved ? 'Meta-approved template: it goes even outside 24 hours' : 'Outside 24 hours of the candidate\'s last message, the general approved template goes' }] : []),
    ...(unknown.length ? [{ ok: false, text: `Unknown placeholder${unknown.length > 1 ? 's' : ''}: ${unknown.map((k) => `{${k}}`).join(', ')}` }] : []),
    ...(channel === 'Email' ? [{ ok: !!subject.trim(), soft: true, text: subject.trim() ? 'Email subject added' : 'No subject: it goes as "A message from TeamLink"' }] : []),
    { ok: editing ? !!sendAtIso : !preview2.error && !!(howOften === 'one' ? sendAtIso : preview2.summary), soft: !editing && !preview2.error && !preview2.summary, text: (!editing && preview2.error) ? `Date and time: ${preview2.error}` : `Goes: ${whenWords}` },
  ];
  const quickBtn = (id, label, extra = {}) => (
    <button type="button" key={id} className={`btn btn-sm${pick === id ? ' btn-primary' : ''}`} onClick={() => choose(id)} {...extra}>{label}</button>
  );
  const nowIst = istTime(new Date().toISOString());
  const todayPast = nowIst >= '17:00';
  const isOpen = (k) => !folded[k];
  const toggle = (k) => setFolded((f) => ({ ...f, [k]: !f[k] }));
  const hint = channel === 'Email' ? (d.candidate.emailHint ? ` · ${d.candidate.emailHint}` : '') : (d.candidate.phoneHint ? ` · +91 ${d.candidate.phoneHint}` : '');
  const who = `${d.candidate.name}${hint}${others.length ? ` + ${others.length} more` : ''}`;
  const autoCount = (d.automatic || []).length;
  const schedCount = (d.schedules || []).length;
  const tabs = [
    ...(readOnly ? [] : [['compose', editing || editSched ? 'Compose (editing)' : 'Compose', null]]),
    ['scheduled', 'Scheduled', groups.planned.length],
    ['recurring', 'Recurring', schedCount + autoCount],
    ['history', 'History', past.length],
    ['reports', 'Delivery Reports', null],
  ];
  const summaryCard = editing ? (
    <div className="sm-summary" data-testid="sm-summary">
      <div className="sm-label" style={{ marginTop: 0 }}>Schedule summary</div>
      <div className="sm-sum-line"><span className="small-muted">Goes</span><b>{sendAtIso ? when(sendAtIso) : 'Pick a date and time'}</b></div>
      <div className="small-muted" style={{ fontSize: 12.5, marginTop: 4 }}>Changing a waiting message: only its words, way and time change.</div>
    </div>
  ) : (
    <ScheduleSummary
      summary={preview2.summary} error={preview2.error} busy={preview2.busy} earliest={preview2.earliest}
      onUseEarliest={(e) => {
        setErr('');
        if (howOften === 'rec') setRec((r) => ({ ...r, startDate: e.date, startTime: e.time }));
        else if (howOften === 'one') { setPick('custom'); setDate(e.date); setTime(e.time); }
      }}
    />
  );

  return (
    <div className="sm-wrap smx-v2">
      <div className="smx-title">
        <div>
          <b>Messages – Candidate Communication</b>
          <span className="small-muted">{`Write to ${d.candidate.name} on WhatsApp, SMS or Email, see how it will look, and follow every message sent.`}</span>
        </div>
        <div className="smx-avail" aria-label="Ways available">
          {d.channels.map((c) => <span key={c.channel} className={`smx-pill ${c.offered ? 'on' : 'off'}`} title={c.offered ? `${c.channel} can be used` : c.reason}>{c.offered ? '✓' : '✕'} {c.channel}</span>)}
        </div>
      </div>

      <div className="smx-maintabs" role="tablist" aria-label="Messages">
        {tabs.map(([k, label, n]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} className={`smx-maintab${view === k ? ' on' : ''}`} data-testid={`sm-tab-${k}`} onClick={() => { if (k !== view) { setNote(''); setErr(''); setWarn(''); } setView(k); }}>
            {label}{n != null && <span className="smx-count">{n}</span>}
          </button>
        ))}
      </div>

      {/* the outcome of the last action, seen on every tab */}
      {view !== 'compose' && err && <div className="rem-bad" role="alert">{err}</div>}
      {view !== 'compose' && note && <div className="smx-note" role="status">{note}</div>}

      {view === 'compose' && !readOnly && (
        <div className="smx-grid">
          <div className="csx-card smx-form" ref={formRef}>
            <div className="smx-form-h csx-cardhead">
              <div>
                <h2>{editing ? 'Change a waiting message' : editSched ? 'Change a repeating schedule' : 'Schedule configuration'}</h2>
                <p>{`Fill in the details below. The preview on the right changes as you type.`}</p>
              </div>
              {draftId && !editing && !editSched && <span className="smx-tag">Draft</span>}
              {(editing || editSched) && <button type="button" className="btn btn-sm btn-ghost" onClick={resetForm}>Stop editing</button>}
            </div>
            {d.blocked && <div className="rem-bad" style={{ margin: '6px 0' }}>{d.blocked}</div>}
            {!d.blocked && offered === 0 && <div className="rem-warn" style={{ margin: '6px 0' }}>No way is available for this candidate right now. See the reasons under Channel.</div>}
            {drafts.length > 0 && !editing && !editSched && (
              <details className="smx-drafts" data-testid="sm-drafts">
                <summary>{`Your saved drafts for this candidate (${drafts.length})`}</summary>
                {drafts.map((x) => (
                  <div key={x.id} className="smx-draft">
                    <span><b>{x.form.channel}</b>{` · ${cut(x.form.body, 60)}`}<span className="small-muted">{` · saved ${when(x.at)}`}</span></span>
                    <span className="rem-actions">
                      <button type="button" className="btn btn-sm" onClick={() => openDraft(x)}>Open</button>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => deleteDraft(x)}>Delete</button>
                    </span>
                  </div>
                ))}
              </details>
            )}

            <Section n={1} title="Recipient" summary={who} open={isOpen('recip')} onToggle={() => toggle('recip')} testid="sm-sec-recipient">
              <div className="smx-recip">
                <b>{d.candidate.name}</b>
                {hint && <span className="small-muted">{hint}</span>}
              </div>
              {!editing && !editSched && (
                <>
                  {others.length > 0 && <div className="small-muted" style={{ fontSize: 12.5, marginTop: 6 }}>Also to:</div>}
                  <div className="rem-quick" aria-label="Recipients">
                    {others.map((o) => <span key={o.id} className="sm-recip">{o.name}<button type="button" className="link-btn" aria-label={`Remove ${o.name}`} onClick={() => setOthers(others.filter((x) => x.id !== o.id))}>×</button></span>)}
                  </div>
                  <div className="csx-f" style={{ marginTop: 10, marginBottom: 0 }}>
                    <span className="csx-lab"><span>Add more candidates (optional)</span></span>
                    <input type="search" aria-label="Add more candidates" placeholder="Type a name or mobile" value={find} onChange={(e) => setFind(e.target.value)} />
                  </div>
                  {found.length > 0 && (
                    <div className="sm-found">
                      {found.map((c) => <button type="button" key={c.id} className="btn btn-sm btn-ghost" onClick={() => { setOthers([...others, { id: c.id, name: c.name }]); setFind(''); setFound([]); }}>{`+ ${c.name}`}</button>)}
                    </div>
                  )}
                  {others.length > 0 && <div className="smx-help">Each candidate gets a schedule of their own (their own progress and stop rules). A candidate outside your area, or one who asked not to be contacted, is left out with the reason.</div>}
                </>
              )}
            </Section>

            <Section n={2} title="Channel" summary={channel} open={isOpen('channel')} onToggle={() => toggle('channel')} testid="sm-sec-channel">
              <div className="csx-ways" role="group" aria-label="Way">
                {d.channels.map((c) => (
                  <button key={c.channel} type="button" className={`csx-way ${c.channel.toLowerCase()}${channel === c.channel ? ' on' : ''}`} disabled={!c.offered} aria-pressed={channel === c.channel} title={c.offered ? '' : (c.reason || '')} onClick={() => pickChannel(c.channel)}>
                    <span className="csx-way-ic" aria-hidden="true">{c.channel === 'WhatsApp' ? 'W' : c.channel === 'Email' ? '@' : 'S'}</span>
                    <span><b>{c.channel}</b><small className={c.offered ? 'csx-ok' : 'rem-need'}>{c.offered ? 'Can be used' : (c.reason || 'Cannot be used')}</small></span>
                  </button>
                ))}
              </div>
            </Section>

            <Section n={3} title="Template" summary={byPhone ? 'From my phone (no DLT)' : tpl ? tpl.label : channel === 'SMS' ? (ownSms ? 'My own words (needs DLT approval)' : 'Pick an approved SMS template') : 'My own message'} open={isOpen('tpl')} onToggle={() => toggle('tpl')} testid="sm-sec-template">
              <label className="csx-f">
                <select aria-label="Template" value={byPhone ? PHONE_SMS : channel === 'SMS' && ownSms ? OWN_SMS : (tpl ? tplKey : '')} onChange={(e) => {
                  const v = e.target.value; setErr('');
                  if (v === PHONE_SMS) { setOwnSms(false); setPhoneSms(true); if (tplKey) setBody(''); setTplKey(''); return; }
                  if (v === OWN_SMS) { setPhoneSms(false); setOwnSms(true); setTplKey(''); setBody(''); return; }
                  setOwnSms(false); if (phoneSms) { setPhoneSms(false); setBody(''); } pickTemplate(v);
                }}>
                  <option value="">{channel === 'SMS' ? 'Pick an approved SMS template' : 'Write my own message'}</option>
                  {channel === 'SMS' && <option value={PHONE_SMS}>{PHONE_SMS_LABEL}</option>}
                  {channel === 'SMS' && <option value={OWN_SMS}>{OWN_SMS_LABEL}</option>}
                  {approvedHere.length > 0 && <optgroup label={channel === 'SMS' ? 'Approved SMS templates (DLT)' : 'Approved templates (Administration > Message templates)'}>{approvedHere.map(tplOpt)}</optgroup>}
                  {readyHere.length > 0 && <optgroup label="Ready wordings">{readyHere.map(tplOpt)}</optgroup>}
                </select>
                <small className={channel === 'WhatsApp' && isMt && !tpl.waApproved ? 'csx-warn' : ''}>{tplNote}</small>
              </label>
              {channel === 'SMS' && !byPhone && !approvedHere.length && <div className="rem-warn" data-testid="sm-no-sms-tpl">No approved SMS template with a DLT id yet. Add one in Administration &gt; Message templates; until then SMS cannot be scheduled.</div>}
              {channel === 'SMS' && ownSms && <SmsOwnRequest />}
            </Section>

            <Section n={4} title="Message" summary={body.trim() ? `${cut(body, 50)} (${body.length})` : 'Not written yet'} open={isOpen('msg')} onToggle={() => toggle('msg')} testid="sm-sec-message">
              {channel === 'Email' && (
                <div className="csx-f">
                  <div className="csx-lab"><span>Email subject</span><small className="csx-count">{`${subject.length}/150`}</small></div>
                  <input type="text" aria-label="Subject" maxLength={150} placeholder="A message from TeamLink" value={subject} onChange={(e) => setSubject(e.target.value)} />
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
                        {d.placeholders.map((p) => (
                          <button key={p.key} type="button" role="menuitem" onClick={() => { insert(`{${p.key}}`); setVarOpen(false); }}><code>{`{${p.key}}`}</code><small>{p.label}</small></button>
                        ))}
                      </span>
                    )}
                  </span>}
                </div>
                <div className={`csx-area${over ? ' bad' : ''}${locked ? ' locked' : ''}`}>
                  <textarea ref={area} aria-label="Message" rows={7} value={body} readOnly={locked} placeholder={locked ? 'Pick an approved SMS template in Template: its words come here.' : 'Hi {name}, this is {recruiter} from {company}...'} onChange={(e) => { if (!locked) setBody(e.target.value); }} />
                  <span className={`csx-areacount${over ? ' bad' : ''}`}>{`${body.length} / ${d.maxLength}`}</span>
                </div>
                {locked && smsBlanks ? <DltBlanks tplBody={tpl.body} words={body} onChange={(w) => { setBody(w); setErr(''); }} many={others.length > 0} />
                  : locked ? <small>These are the DLT-approved words: they cannot be changed here. The blanks are filled for each candidate when it goes.</small>
                  : over ? <small className="csx-err">{`Too long: at most ${d.maxLength} characters. Remove ${body.length - d.maxLength}.`}</small>
                  : <small>Variables are filled when the message goes: <code>{'{name}'}</code> the candidate&apos;s first name, <code>{'{recruiter}'}</code> your name, <code>{'{requirement}'}</code> the job, <code>{'{client}'}</code> the client, <code>{'{company}'}</code> TeamLink. The live preview shows them filled in for this candidate.</small>}
              </div>
            </Section>

            <Section n={5} title="Schedule type" summary={editing ? 'One-time (a waiting message)' : HOW[howOften]} open={isOpen('type')} onToggle={() => toggle('type')} testid="sm-sec-type">
              {editing ? <div className="smx-help" style={{ marginTop: 0 }}>A waiting one-time message stays one-time; change its date and time below.</div> : (
                <div className="smx-types" role="group" aria-label="One-time or recurring">
                  {[['one', 'One-time', 'Send once, at one date and time'], ['rec', 'Recurring', 'Daily, weekly, monthly or every few days, until an end'], ['dates', 'Multiple dates', 'Pick several dates, and one or more times on each']].map(([k, label, sub]) => (
                    <button key={k} type="button" className={`smx-type${howOften === k ? ' on' : ''}`} aria-pressed={howOften === k} disabled={k === 'one' && !!editSched} onClick={() => setHowOften(k)}>
                      <b>{label}</b><span>{sub}</span>
                    </button>
                  ))}
                </div>
              )}
            </Section>

            <Section n={6} title="Schedule settings" summary={whenWords} open={isOpen('when')} onToggle={() => toggle('when')} testid="sm-sec-settings">
              {howOften === 'dates' && <DatesTimesPicker value={multi} onChange={setMulti} timezones={(d.advanced && d.advanced.timezones) || []} hours={d.advanced ? d.advanced.window : undefined} />}
              {howOften === 'rec' && <AdvancedScheduler value={rec} onChange={setRec} timezones={(d.advanced && d.advanced.timezones) || []} hours={d.advanced ? d.advanced.window : undefined} />}
              {howOften === 'one' && (
                <>
                  <div className="rem-quick">
                    {quickBtn('in1h', 'In 1 hour')}
                    {quickBtn('today5', 'Today 5 PM', todayPast ? { disabled: true, title: 'It is already past 5 PM today' } : {})}
                    {quickBtn('tomorrow', 'Tomorrow 10 AM')}
                    {quickBtn('custom', 'Pick date and time')}
                  </div>
                  {pick === 'custom' && (
                    <div className="csx-row2" style={{ marginTop: 12 }}>
                      <label className="csx-f"><span className="csx-lab"><span>Date <i>*</i></span></span><input type="date" aria-label="Date" value={date} min={istDate(new Date().toISOString())} onChange={(e) => setDate(e.target.value)} /></label>
                      <label className="csx-f"><span className="csx-lab"><span>Time <i>*</i></span></span><input type="time" aria-label="Time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
                    </div>
                  )}
                  <div className="smx-help">
                    {sendAtIso ? `It goes ${when(sendAtIso)} (India time).` : 'Pick a date and time.'}
                    {` Messages go between ${String(d.hours.earliest).padStart(2, '0')}:00 and ${String(d.hours.latest).padStart(2, '0')}:00, at least ${d.minAheadMinutes} minutes from now.`}
                  </div>
                </>
              )}
            </Section>

            <Section n={7} title="Review" summary={readyWhy || 'Ready to schedule'} open={isOpen('review')} onToggle={() => toggle('review')} testid="sm-sec-review">
              <dl className="smx-dl smx-review">
                <dt>To</dt><dd>{who}</dd>
                <dt>Channel</dt><dd>{channel}</dd>
                {channel === 'Email' && <><dt>Subject</dt><dd>{fillFor(subject || 'A message from TeamLink', d.context)}</dd></>}
                <dt>Message</dt><dd>{body.trim() ? cut(fillFor(body, d.context), 160) : <span className="small-muted">Not written yet</span>}</dd>
                <dt>When</dt><dd>{`${editing ? 'One-time' : HOW[howOften]} · ${whenWords}`}</dd>
              </dl>
            </Section>

            {/* the same words as the Schedule summary on the right are not said twice */}
            {err && !(err === preview2.error && !editing) && <div className="rem-bad" role="alert" style={{ marginTop: 8 }}>{err}</div>}
            {suggest && <div style={{ marginTop: 4 }}><button type="button" className="btn btn-sm" onClick={() => { setPick('custom'); setDate(istDate(suggest.sendAt)); setTime(istTime(suggest.sendAt)); setErr(''); setSuggest(null); }}>{`Use ${suggest.words}`}</button></div>}
            {note && <div className="smx-note" role="status" style={{ marginTop: 8 }}>{note}{/^(Scheduled|Changes saved)/.test(note) && <button type="button" className="smd-link" onClick={() => setView(howOften === 'one' && !others.length ? 'scheduled' : 'recurring')}>See it</button>}</div>}
            {warn && <div className="rem-warn" style={{ marginTop: 4 }}>{warn}</div>}
            {result && (result.skipped?.length > 0 || result.refused?.length > 0) && (
              <div className="rem-warn" style={{ marginTop: 4 }} data-testid="sm-left-out">
                {[...(result.skipped || []), ...(result.refused || [])].map((x) => <div key={x.candidateId}>{`${x.name || 'A candidate'}: ${x.reason}`}</div>)}
              </div>
            )}
            <div className="smx-foot">
              <span className={`smx-ready ${readyWhy ? 'no' : 'yes'}`} data-testid="sm-ready">{readyWhy || 'Ready to schedule'}</span>
              {!editing && !editSched && <button type="button" className="btn btn-ghost" disabled={busy} onClick={saveDraft} data-testid="sm-save-draft">Save draft</button>}
              <button type="button" className="btn" onClick={showPreview} data-testid="sm-preview-btn">Preview</button>
              <button type="button" className="btn btn-primary" disabled={busy || over || !!d.blocked || offered === 0} onClick={submit}>{busy ? 'Saving...' : (editing || editSched ? 'Save changes' : 'Schedule message')}</button>
            </div>
            <div className="smx-help">{d.note}</div>
          </div>
          <MessageSide d={d} channel={channel} body={body} subject={subject} summary={summaryCard} checks={checks} who={who} previewRef={previewRef} flash={flash} tpl={tpl}
            time={howOften === 'rec' && !editing ? rec.startTime : howOften === 'dates' && !editing ? (multi.times[0] || '') : time} />
        </div>
      )}

      {view === 'scheduled' && (
        <div className="card section" data-testid="sm-lists">
          <div className="rem-head"><b>Scheduled</b><span className="small-muted">{`${groups.planned.length} waiting one-time message${groups.planned.length === 1 ? '' : 's'}`}</span></div>
          {readOnly && <div className="small-muted" style={{ marginBottom: 6 }}>Your team reads these messages. The recruiter or the team lead schedules, edits and cancels them.</div>}
          {!groups.planned.length && <div className="small-muted smx-empty">{`Nothing waiting for this candidate.${schedCount ? ' Repeating schedules are in the Recurring tab.' : ''}`}</div>}
          {groups.planned.map((m) => <Row key={m.id} m={m} busy={busy} onEdit={edit} onCancel={cancel} readOnly={readOnly} ctx={d.context} />)}
        </div>
      )}

      {view === 'recurring' && (
        <>
          <div className="card section" data-testid="sm-schedules">
            <div className="rem-head"><b>Repeating schedules</b><span className="small-muted">Each line is one schedule: open it to see every message (scheduled, sent, delivered, failed). Pause, resume, change or cancel it here.</span></div>
            {schedCount ? <ScheduleList rows={d.schedules} onChanged={reload} onEdit={editSchedule} compact readOnly={readOnly} />
              : <div className="small-muted smx-empty">{readOnly ? 'No repeating schedule for this candidate.' : 'No repeating schedule for this candidate. Make one in Compose: Schedule type → Recurring or Multiple dates.'}</div>}
          </div>
          {autoCount > 0 && (
            <div className="card section" data-testid="sm-auto">
              <div className="rem-head"><b>Automatic reminders</b><span className="small-muted">Interview and joining reminders the system sends by itself. Change them on the interview or joining screen.</span></div>
              {!d.autoSwitchOn && <div className="rem-warn" style={{ margin: '4px 0' }}>The automatic reminders are switched off for now (an Admin turns them on). Your own messages are not affected.</div>}
              <div className="smx-tablewrap">
                <table className="smd-table smx-table">
                  <thead><tr><th>Goes</th><th>What</th><th>Channel</th><th>Status</th></tr></thead>
                  <tbody>
                    {d.automatic.map((a) => (
                      <tr key={a.id}>
                        <td className="smd-time"><b>{when(a.sendAt)}</b></td>
                        <td>{a.label}{a.role && <div className="small-muted smd-sub">{a.role}</div>}</td>
                        <td><span className="smx-chan">{a.channel}</span></td>
                        <td><StatusChip tone={STATUS_TONE[a.status] || 'grey'}>{STATUS_WORD[a.status] || a.status}</StatusChip>{a.reason && ['failed', 'skipped'].includes(a.status) && <div className="rem-hist">{a.reason}</div>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {view === 'history' && (
        <div className="card section" data-testid="sm-history">
          <div className="rem-head"><b>History</b><span className="small-muted">Every one-time message that went, failed or was cancelled, newest first. Details shows the words that went and each change.</span></div>
          <HistoryTable rows={past} ctx={d.context} busy={busy} readOnly={readOnly} onAgain={again} />
        </div>
      )}

      {view === 'reports' && (
        <div className="card section" data-testid="sm-reports">
          <div className="rem-head"><b>Delivery reports</b><span className="small-muted">What happened to each message: the tries, the provider&apos;s reference and the reason when it failed.</span></div>
          <Reports d={d} />
        </div>
      )}
    </div>
  );
}
