import { interviewModeLabel } from '../atsVocab';
import { useEffect, useState } from 'react';
import api from '../api';
import { Modal } from './proto.jsx';
import './interviews/Interviews.css';
// B4 (2026-10-06): a PANEL of interviewers, and "Create meeting link".
import PanelPicker from './interviews/PanelPicker.jsx';
// 2026-10-14: Google Meet link field (Create a Meet link / paste / standing link); the booking e-mail goes with a calendar invite.
import { linkCheck } from './interviews/MeetStart.jsx';
import MeetingProviderField, { providerCheck } from './interviews/MeetingProviderField.jsx'; // Google Meet / Zoom / Teams / Other (audit 235)
// 2026-10-10: the "Booked - now tell them" window: Call / WhatsApp / SMS / Mail to the candidate, and the team.
import { InterviewTellWithPrep as InterviewTell } from './interviews/InterviewPrep.jsx'; // the booking window + the preparation-questions line
// 2026-11-20: "Reminders to the candidate" - scheduled messages 2 days / 1 day / 2 hours before, decided here by the recruiter / TL; the venue details they need.
import RemindersPlanEditor from './reminders/RemindersPlanEditor.jsx';
import ReminderDetailsFields from './reminders/ReminderDetailsFields.jsx';

// ---------------------------------------------------------------------------
// BOOK AN INTERVIEW — "like booking a cab" (change list §11, 2026-10-03).
//
//   Who → When (date, time) → How (Online / In person + link or address)
//   → Interviewer → [Book interview]
//
// One main button. The server (POST /ats/interviews/:id/book) does the
// pipeline move to Interview Scheduled (permission, history, follow-up) and
// tells the candidate, the recruiter / TL / client manager and the client.
// `preset` = { id, candidate: { name }, job, client, round? } books that person
// straight away (the "Book" button on a shortlisted row, "Next round").
//
// LAYOUT v3 (2026-10-03): Who (candidate + job) → ROUND → When → Online /
// Offline + link or address → Interviewer. After saving, the "Booked — now tell
// them" window (components/interviews/InterviewTell.jsx, 2026-10-10): the
// candidate gets Call · WhatsApp · SMS · Mail (each through the messaging module,
// or opened in the person's own app when a channel is not connected), "Send on
// all available channels", and the recruiter / TL / client manager (BDE) /
// interviewer can be told with one button. onBooked() fires on save (reload the
// list); onScheduled(msg) on Done.
//
// SEVERAL PEOPLE AT ONCE (founder 2026-11-28: "tick boxes, at a time multiple candidates okey client ki interview schedule"):
// tick people of ONE client in the list, Continue, fill When / How / panel once. Each person is booked through the same
// POST /book (same checks, history, notices); one time for all or spaced out; each keeps their own next round unless a
// round is picked for all. Then a short list of who was booked, with "Tell them" per person.
// ANY NUMBER, ANY CLIENT (founder 2026-11-30: "entha mandhiki kaavali antey antha mandhiki select chesoni, interview conduct cheskuney
// laaga kaavali"): ticking is no longer held to one client; "Tick all shown" ticks the whole list at once.
// ---------------------------------------------------------------------------
const initials = (n) => String(n || '?').replace(/^ZZTEST\S*\s*/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
// RECORD A PAST INTERVIEW (founder 2026-12-21): the oldest day the date box offers (the server refuses more than a year back) and the time now
const yearAgoIst = () => new Date(Date.now() + 330 * 60000 - 365 * 86400000).toISOString().slice(0, 10);
const nowHmIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(11, 16);
// a booking for a day or time that is already over (the server refuses it, 5 minutes of grace): the dialog offers "record it as done" instead
const slotPassed = (date, time) => !!date && new Date(`${date}T${time || '23:59'}:00+05:30`).getTime() < Date.now() - 5 * 60000;

function Who({ row, onChange }) {
  return (
    <div className="ivx-who">
      <span className="ivx-av" aria-hidden="true">{initials(row.candidate.name)}</span>
      <span className="ivx-who-t">
        <b>{row.candidate.name}</b>
        <div>{row.job ? `Requirement: ${row.job}` : ''}{row.client ? ` · ${row.client}` : ''}</div>
      </span>
      {onChange && <button type="button" className="btn btn-sm btn-ghost" onClick={onChange}>Change</button>}
    </div>
  );
}

const roundOf = (row) => Math.max(1, Number(row && (row.round || row.suggestedRound)) || 1);
// "10:00" + 30 minutes x 2 -> "11:00"
const addMinutes = (hhmm, mins) => {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  const t = (h * 60 + m + mins) % (24 * 60);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

function Many({ rows, onChange, onRemove }) {
  return (
    <div className="ivx-many">
      <div className="ivx-many-h">
        <b>{`${rows.length} people${new Set(rows.map((r) => r.client || '')).size === 1 && rows[0].client ? ` · ${rows[0].client}` : ''}`}</b>
        {onChange && <button type="button" className="btn btn-sm btn-ghost" onClick={onChange}>Change</button>}
      </div>
      {rows.map((r) => (
        <div key={r.id} className="ivx-many-row">
          <span className="ivx-av" style={{ width: 24, height: 24, fontSize: 10 }} aria-hidden="true">{initials(r.candidate.name)}</span>
          <span className="ivx-who-t"><b>{r.candidate.name}</b><div>{[r.job, r.client, `Round ${roundOf({ round: r.suggestedRound })}`].filter(Boolean).join(' · ')}</div></span>
          {onRemove && rows.length > 1 && <button type="button" className="link-btn" aria-label={`Remove ${r.candidate.name}`} onClick={() => onRemove(r.id)}>Remove</button>}
        </div>
      ))}
    </div>
  );
}

export default function ScheduleInterview({
  onClose, onScheduled, onBooked = null, preset: onePreset = null, presetMany = null,
}) {
  // presetMany: the people ticked on the candidates list, booked together in one go (2026-12-01)
  const preset = onePreset || (presetMany && presetMany.length ? presetMany[0] : null);
  const [chosen, setChosen] = useState(preset);
  const [round, setRound] = useState(() => (preset ? roundOf(preset) : 1));
  const [done, setDone] = useState(null); // the server's reply after booking
  // several people of one client: the ticked rows; `more` = everyone after the first once Continue is pressed
  const [ticked, setTicked] = useState([]);
  const [more, setMore] = useState(() => (!onePreset && presetMany ? presetMany.slice(1) : []));
  const [roundAll, setRoundAll] = useState(false); // false = each person's own next round
  const [gap, setGap] = useState(0); // minutes between people (0 = the same time)
  const [results, setResults] = useState(null); // [{ row, ok, time, round, message, error }]
  const [tellFor, setTellFor] = useState(null);
  const many = chosen ? [chosen, ...more] : [];
  const pick = (row) => { setChosen(row); setMore([]); setTicked([]); setRoundAll(false); setRound(row ? roundOf({ round: row.suggestedRound }) : 1); };
  const tickAll = (rows) => setTicked((list) => [...list, ...rows.filter((r) => !list.some((x) => x.id === r.id))]);
  const toggle = (row) => setTicked((list) => (list.some((x) => x.id === row.id) ? list.filter((x) => x.id !== row.id) : [...list, row]));
  const goMany = () => { const [first, ...rest] = ticked; setChosen(first); setMore(rest); setTicked([]); setRoundAll(false); setRound(roundOf({ round: first.suggestedRound })); };
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [form, setForm] = useState({ date: '', time: '', mode: 'Online', meetingLink: '', location: '', interviewer: '', provider: 'Google Meet', roundType: '' });
  const [panel, setPanel] = useState([]);
  // "This interview already happened": it is recorded as done on its real day; nothing is sent to anybody (POST .../record-past)
  const [past, setPast] = useState(false);
  const [nightOk, setNightOk] = useState(false); // "Yes, this time is right" for a night time (before 7 AM, from 9 PM)
  useEffect(() => { setNightOk(false); }, [form.time, past]);
  const [venue, setVenue] = useState({}); // venue name, map link, contact person / phone, what to carry (optional, "needed for offline reminders")
  const [rem, setRem] = useState({ steps: [], ready: false }); // the reminder plan chosen below
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [listErr, setListErr] = useState('');
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  // TEAM AVAILABILITY (ATS audit 2026-11-17): once a person, a date and the panel are picked, ask the server what the panel (and the
  // candidate) already have that day; a clash within the hour is shown as a warning and the button says "Book anyway".
  const [slot, setSlot] = useState(null);
  const panelKey = panel.map((p) => p.userId || p.name).join('|');
  useEffect(() => {
    if (!chosen || !form.date || !panel.length || past) { setSlot(null); return undefined; }
    let live = true;
    const t = setTimeout(() => {
      api.post('/ats/team-tools/slot-check', {
        applicationId: chosen.id, date: form.date, time: form.time || '',
        panel: panel.map((p) => (p.userId ? { userId: p.userId } : { name: p.name })),
      }).then((r) => { if (live) setSlot(r.data); }).catch(() => { if (live) setSlot(null); });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [chosen && chosen.id, form.date, form.time, panelKey, past]); // eslint-disable-line react-hooks/exhaustive-deps
  const clashes = (!past && slot && form.time && slot.clashes) || [];

  // Shortlisted people first; typing finds anyone else in your area.
  useEffect(() => {
    if (chosen) return undefined;
    const t = setTimeout(() => {
      api.get('/ats/interviews/bookable', { params: q.trim() ? { q: q.trim() } : {} })
        .then((r) => { setListErr(''); setList(r.data.rows || []); })
        .catch(() => { setListErr('Could not load people. Please try again.'); setList([]); });
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, chosen]);

  const linkState = form.provider === 'Google Meet' ? linkCheck(form.meetingLink).state : providerCheck(form.provider, form.meetingLink).state;
  // an online interview needs its meeting link (founder 2026-12-04, "Paste link at booking": no more Jitsi rooms that wait for a host)
  const needLink = !past && form.mode === 'Online' && !form.meetingLink.trim();
  // a past interview: the day is today or earlier, and today's time is not later than now (the server checks the same)
  const pastOk = !past || (form.date && form.time && (form.date < todayIst() || (form.date === todayIst() && form.time <= nowHmIst())));
  const nightHh = past && /^\d{2}:/.test(form.time || '') ? Number(form.time.slice(0, 2)) : null;
  const nightPast = nightHh !== null && (nightHh >= 21 || nightHh < 7); // a past interview at night is asked about first (the 3:30 AM slip, 22 Dec 2026)
  const h12Of = (hm) => (/^\d{2}:\d{2}$/.test(hm || '') ? `${((Number(hm.slice(0, 2)) + 11) % 12) + 1}:${hm.slice(3)} ${Number(hm.slice(0, 2)) < 12 ? 'AM' : 'PM'}` : '');
  // Book mode with a day that is already over: not sent to the server (it would refuse); "Record it as done" is offered instead (Sailaja, 2026-12-22)
  const needPast = !past && slotPassed(form.date, form.time);
  const ready = chosen && form.date && form.time && panel.length > 0 && (past || !(form.mode === 'Online' && linkState === 'bad')) && !needLink && pastOk && !(nightPast && !nightOk) && !needPast;
  const togglePast = (on) => {
    setPast(on);
    setError('');
    // a date the other way round is let go: a past interview cannot be in the future, a booking cannot be in the past
    if (form.date && ((on && form.date > todayIst()) || (!on && form.date < todayIst()))) set({ date: '', time: '' });
  };

  const body = (row, i) => (past ? {
    round: many.length > 1 && !roundAll ? roundOf({ round: row.suggestedRound }) : round,
    date: form.date,
    time: form.time,
    mode: form.mode,
    roundType: form.roundType || undefined,
    nightOk: nightPast ? nightOk : undefined,
    panel: panel.map((p) => (p.userId ? { userId: p.userId } : { name: p.name, email: p.email || null })),
  } : {
    round: many.length > 1 && !roundAll ? roundOf({ round: row.suggestedRound }) : round,
    viaPopup: true, // the "now tell them" window tells the candidate, so no automatic step message is sent too
    date: form.date,
    time: many.length > 1 ? addMinutes(form.time, gap * i) : form.time,
    mode: form.mode,
    meetingLink: form.mode === 'Online' ? form.meetingLink.trim() : '',
    linkProvider: form.mode === 'Online' && form.meetingLink.trim() ? form.provider : undefined,
    roundType: form.roundType || undefined,
    location: form.mode === 'In Person' ? form.location.trim() : '',
    details: { ...venue, address: form.mode === 'In Person' ? form.location.trim() : '' },
    ...(rem.ready ? { reminders: { steps: rem.steps } } : {}),
    panel: panel.map((p) => (p.userId ? { userId: p.userId } : { name: p.name, email: p.email || null })),
  });
  // several people: one booking each, in order; a refusal for one does not stop the others
  async function submitMany() {
    setError(''); setBusy(true);
    const out = [];
    for (let i = 0; i < many.length; i += 1) {
      const row = many[i];
      const b = body(row, i);
      try {
        // eslint-disable-next-line no-await-in-loop
        const r = await api.post(`/ats/interviews/${row.id}/${past ? 'record-past' : 'book'}`, b);
        out.push({ row, ok: true, time: b.time, round: (r.data && r.data.round) || b.round, message: r.data && r.data.message });
      } catch (err) {
        out.push({ row, ok: false, time: b.time, round: b.round, error: err.response?.data?.error || (past ? 'Could not save.' : 'Could not book.') });
      }
    }
    setBusy(false);
    setResults(out);
    if (onBooked && out.some((x) => x.ok)) onBooked({ many: out });
  }

  async function submit() {
    if (many.length > 1) { await submitMany(); return; }
    setError(''); setBusy(true);
    if (past) {
      // already happened: saved as done, nothing to tell anybody, so the "now tell them" window is skipped
      try {
        const r = await api.post(`/ats/interviews/${chosen.id}/record-past`, body(chosen, 0));
        if (onBooked) onBooked(r.data);
        onScheduled(r.data.message || 'Saved. The past interview is recorded.');
      } catch (err) {
        setError(err.response?.data?.error || 'Could not save the interview. Please try again.');
      } finally { setBusy(false); }
      return;
    }
    try {
      const r = await api.post(`/ats/interviews/${chosen.id}/book`, {
        round,
        viaPopup: true, // the "now tell them" window tells the candidate, so no automatic step message is sent too
        date: form.date,
        time: form.time,
        mode: form.mode,
        meetingLink: form.mode === 'Online' ? form.meetingLink.trim() : '',
        linkProvider: form.mode === 'Online' && form.meetingLink.trim() ? form.provider : undefined,
        roundType: form.roundType || undefined,
        location: form.mode === 'In Person' ? form.location.trim() : '',
        details: { ...venue, address: form.mode === 'In Person' ? form.location.trim() : '' },
        ...(rem.ready ? { reminders: { steps: rem.steps } } : {}),
        panel: panel.map((p) => (p.userId ? { userId: p.userId } : { name: p.name, email: p.email || null })),
      });
      setDone(r.data);
      if (onBooked) onBooked(r.data);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not book the interview. Please try again.');
    } finally { setBusy(false); }
  }

  if (tellFor) {
    return (
      <InterviewTell
        applicationId={tellFor.row.id}
        kind="scheduled"
        saved={`Saved. ${tellFor.row.candidate.name} · Round ${tellFor.round}`}
        note={tellFor.message}
        canMakeLink
        onClose={() => setTellFor(null)}
      />
    );
  }
  if (results) {
    const okN = results.filter((x) => x.ok).length;
    const finish = () => onScheduled(past ? `${okN} of ${results.length} past interviews recorded as done.` : `${okN} of ${results.length} interviews booked.`);
    return (
      <Modal title={`${past ? 'Recorded' : 'Booked'} ${okN} of ${results.length}`} onClose={finish} footer={<button type="button" className="btn btn-primary" onClick={finish}>Done</button>}>
        <div className="ivx-book">
          <div className="ivx-hint">{past
            ? `${form.date.split('-').reverse().join('/')} · ${form.mode === 'In Person' ? 'Offline (in person)' : interviewModeLabel(form.mode)}. Saved as done. Nothing was sent to anybody. Add the feedback in Interview Calendar > "Interview done, no feedback".`
            : `${form.date.split('-').reverse().join('/')} · ${form.mode === 'In Person' ? 'Offline (in person)' : interviewModeLabel(form.mode)}. Tell each person by Call, WhatsApp, SMS or Mail with "Tell them".`}</div>
          <div className="ivx-many">
            {results.map((x) => (
              <div key={x.row.id} className="ivx-many-row">
                <span className="ivx-who-t">
                  <b>{x.row.candidate.name}</b>
                  <div>{x.ok ? `${x.time} · Round ${x.round}` : <span className="error-text">{x.error}</span>}</div>
                </span>
                {x.ok ? (past ? <span className="ivx-pill green">Recorded</span> : <button type="button" className="btn btn-sm" onClick={() => setTellFor(x)}>Tell them</button>) : <span className="ivx-pill">{past ? 'Not saved' : 'Not booked'}</span>}
              </div>
            ))}
          </div>
        </div>
      </Modal>
    );
  }

  if (done) {
    const finish = () => onScheduled(done.message || 'Interview booked.');
    return (
      <InterviewTell
        applicationId={chosen.id}
        kind="scheduled"
        saved={`Saved. ${chosen.candidate.name} · Round ${done.round || round}`}
        note={done.message}
        canMakeLink
        onClose={finish}
      />
    );
  }

  return (
    <Modal
      title={past ? 'Record a past interview' : 'Book an interview'}
      onClose={onClose}
      footer={(
        <button type="button" className="btn btn-primary" disabled={busy || !ready} onClick={submit}>
          {past
            ? (busy ? 'Saving…' : many.length > 1 ? `Save ${many.length} as done` : 'Save as done')
            : (busy ? 'Booking…' : many.length > 1 ? `Book ${many.length} interviews` : clashes.length ? 'Book anyway' : 'Book interview')}
        </button>
      )}
    >
      <div className="ivx-book">
        <div className="ivx-sec">
          <b>Who</b>
          {chosen && more.length ? (
            <Many rows={many} onChange={preset ? null : () => pick(null)} onRemove={(id) => { if (id === chosen.id) { const [f, ...rest] = more; setChosen(f); setMore(rest); } else setMore((m) => m.filter((x) => x.id !== id)); }} />
          ) : chosen ? (
            <Who row={chosen} onChange={preset ? null : () => pick(null)} />
          ) : (
            <>
              <input
                type="search"
                autoFocus
                placeholder="Search name, phone or requirement…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                style={{ width: '100%' }}
              />
              <div className="ivx-pick">
                {list === null && <div className="ivx-hint">Loading…</div>}
                {listErr && <div className="error-text">{listErr}</div>}
                {list && list.length === 0 && !listErr && (
                  <div className="ivx-hint">{q ? 'Nobody found. Try another name or requirement.' : 'Nobody is waiting for an interview right now. Search to find a person.'}</div>
                )}
                {(list || []).map((r) => {
                  const on = ticked.some((x) => x.id === r.id);
                  return (
                    <div key={r.id} className={`ivx-pick-row${on ? ' is-on' : ''}`}>
                      <input
                        type="checkbox"
                        checked={on}
                        aria-label={`Tick ${r.candidate.name}`}
                        title="Tick to book several people together"
                        onChange={() => toggle(r)}
                      />
                      <button type="button" onClick={() => (ticked.length ? toggle(r) : pick(r))}>
                        <span className="ivx-av" style={{ width: 28, height: 28, fontSize: 11 }} aria-hidden="true">{initials(r.candidate.name)}</span>
                        <span className="ivx-who-t">
                          <b>{r.candidate.name}</b>
                          <div>{[r.job, r.client, r.round ? `Round ${r.round} done` : null].filter(Boolean).join(' · ')}</div>
                        </span>
                        {r.shortlisted ? <span className="ivx-pill green">Shortlisted</span> : r.nextRound ? <span className="ivx-pill blue">Next round</span> : r.stageLabel ? <span className="ivx-pill">{r.stageLabel}</span> : null}
                      </button>
                    </div>
                  );
                })}
              </div>
              {ticked.length > 0 ? (
                <div className="ivx-tickbar">
                  <span>{`${ticked.length} ticked`}</span>
                  {(list || []).some((r) => !ticked.some((x) => x.id === r.id)) && <button type="button" className="link-btn" onClick={() => tickAll(list || [])}>{`Tick all shown (${(list || []).length})`}</button>}
                  <button type="button" className="link-btn" onClick={() => setTicked([])}>Clear</button>
                  <button type="button" className="btn btn-sm btn-primary" onClick={ticked.length === 1 ? () => pick(ticked[0]) : goMany}>{ticked.length === 1 ? 'Continue' : `Continue with ${ticked.length} people`}</button>
                </div>
              ) : (
                <div className="ivx-hint">
                  {'Tick as many people as you need, of any client, to book them together. Type a college name to find all its people. '}
                  {(list || []).length > 1 && <button type="button" className="link-btn" onClick={() => tickAll(list || [])}>{`Tick all shown (${(list || []).length})`}</button>}
                </div>
              )}
            </>
          )}
        </div>

        <div className="ivx-sec">
          <b>Round</b>
          {many.length > 1 && (
            <div className="ivx-hint" style={{ marginBottom: 6 }}>
              {roundAll ? `Round ${round} for all ${many.length}. ` : 'Each person gets their own next round (shown above). '}
              <button type="button" className="link-btn" onClick={() => setRoundAll(!roundAll)}>{roundAll ? "Use each person's own round" : 'Pick one round for all'}</button>
            </div>
          )}
          {(many.length <= 1 || roundAll) && (
          <div className="ivv3-rounds" role="radiogroup" aria-label="Interview round">
            {[...new Set([1, 2, 3, 4, round])].sort((a, b) => a - b).map((n) => (
              <button key={n} type="button" role="radio" aria-checked={round === n} className={round === n ? 'is-on' : ''} onClick={() => setRound(n)}>{n}</button>
            ))}
            <button type="button" aria-label="One more round" onClick={() => setRound(Math.min(20, round + 1))}>+</button>
          </div>
          )}
          <select aria-label="Round type" value={form.roundType} onChange={(e) => set({ roundType: e.target.value })} style={{ marginTop: 6 }}>
            <option value="">Round type (optional)</option>
            {['Technical', 'HR', 'Management', 'Client', 'Other'].map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>

        <div className="ivx-sec">
          <b>When</b>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '4px 0 8px', cursor: 'pointer' }}>
            <input type="checkbox" checked={past} onChange={(e) => togglePast(e.target.checked)} />
            <span>This interview already happened (record it)</span>
          </label>
          {past && <div className="ivx-hint" style={{ marginBottom: 6 }}>Pick the day and time it really was. It is saved as done. Nothing is sent to the candidate or the team.</div>}
          <div className="ivx-two">
            <input type="date" aria-label="Date" {...(past ? { min: yearAgoIst(), max: todayIst() } : { min: yearAgoIst() })} value={form.date} onChange={(e) => set({ date: e.target.value })} />
            <input type="time" aria-label="Time" value={form.time} onChange={(e) => set({ time: e.target.value })} />
          </div>
          {needPast && (
            <div className="ivx-hint" style={{ marginTop: 6, color: 'var(--warn, #b45309)' }}>
              That day or time has already passed. If this interview already happened, record it as done. Nothing is sent to the candidate or the team.{' '}
              <button type="button" className="btn btn-sm" onClick={() => togglePast(true)}>Record it as done</button>
            </div>
          )}
          {past && form.date && form.time && !pastOk && <div className="small-muted" style={{ marginTop: 4, color: 'var(--warn, #b45309)' }}>That time has not come yet. Pick a time that has passed.</div>}
          {nightPast && <label className="small-muted" style={{ display: 'block', color: 'var(--danger, #b91c1c)', margin: '6px 0' }}><input type="checkbox" checked={nightOk} onChange={(e) => setNightOk(e.target.checked)} /> {`${h12Of(form.time)} is at night - tick if that is right, or change AM / PM`}</label>}
          {many.length > 1 && !past && (
            <div style={{ marginTop: 8 }}>
              <select aria-label="Time for each person" value={gap} onChange={(e) => setGap(Number(e.target.value))}>
                <option value={0}>Everyone at the same time</option>
                {[15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{`One after another, every ${m} minutes`}</option>)}
              </select>
              {form.time && gap > 0 && <div className="ivx-hint">{many.map((r, i) => `${r.candidate.name.split(' ')[0]} ${addMinutes(form.time, gap * i)}`).join(' · ')}</div>}
            </div>
          )}
        </div>

        <div className="ivx-sec">
          <b>How</b>
          <div className="ivx-modes" role="radiogroup" aria-label="Online, in person or conference call">
            {[['Online', '💻 Online (video call)'], ['In Person', '🏢 Offline — in person'], ['Telephonic', '📞 Conference call']].map(([v, label]) => (
              <button key={v} type="button" role="radio" aria-checked={form.mode === v} className={`ivx-mode${form.mode === v ? ' is-on' : ''}`} onClick={() => set({ mode: v })}>{label}</button>
            ))}
          </div>
          {!past && form.mode !== 'Telephonic' && (
          <div style={{ marginTop: 8 }}>
            {form.mode === 'Online' ? (
              <>
                <MeetingProviderField provider={form.provider} onProvider={(p) => set({ provider: p })} value={form.meetingLink} onChange={(v) => set({ meetingLink: v })} />
                {needLink && <div className="small-muted" style={{ marginTop: 4, color: 'var(--warn, #b45309)' }}>Paste the meeting link (Google Meet, Zoom or Teams) - it is needed to book an online interview.</div>}
              </>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                <div className="rem-grid" style={{ gridTemplateColumns: '1fr' }}>
                  <label>
                    <span>Full address<span className="rem-need"> · needed for offline reminders</span></span>
                    <input aria-label="Address" placeholder="Address, e.g. 12 MG Road, Hyderabad 500001" value={form.location} onChange={(e) => set({ location: e.target.value })} />
                  </label>
                </div>
                <ReminderDetailsFields kind="interview" value={venue} onChange={setVenue} hideAddress />
              </div>
            )}
          </div>
          )}
        </div>

        {!past && (
        <div className="ivx-sec">
          <RemindersPlanEditor
            applicationId={chosen ? chosen.id : null}
            kind="interview"
            eventAt={form.date && form.time ? new Date(`${form.date}T${form.time}:00+05:30`).toISOString() : null}
            mode={form.mode}
            details={{ ...venue, address: form.mode === 'In Person' ? form.location.trim() : '' }}
            onChange={setRem}
          />
        </div>
        )}

        <div className="ivx-sec">
          <b>Interviewers (panel)</b>
          <PanelPicker value={panel} onChange={setPanel} />
          <div className="ivx-hint">One or more people. Each gives their own feedback; the final decision is still one.</div>
        </div>

        {slot && (
          <div className="ivx-sec" aria-live="polite">
            <b>{`The panel's day (${form.date.split('-').reverse().join('/')})`}</b>
            {clashes.length > 0 && (
              <div className="error-text" style={{ margin: '4px 0 6px' }}>
                {clashes.map((c, i) => (
                  // eslint-disable-next-line react/no-array-index-key
                  <div key={i}>{c.kind === 'candidate' ? `Clash: ${c.who} already has an interview at ${c.time}${c.job ? ` (${c.job})` : ''}.` : `Clash: ${c.who} already has an interview at ${c.time}${c.candidate && c.candidate !== 'Another interview' ? ` with ${c.candidate}` : ''}.`}</div>
                ))}
              </div>
            )}
            {slot.booked.length ? (
              <div className="small-muted" style={{ display: 'grid', gap: 2, fontSize: 12 }}>
                {slot.booked.map((b, i) => (
                  // eslint-disable-next-line react/no-array-index-key
                  <div key={i} style={b.clash && form.time ? { color: 'var(--red, #b91c1c)' } : undefined}>{`${b.time} · ${b.interviewers.join(', ')} · ${b.candidate || 'Interview'}${b.job ? ` (${b.job})` : ''}`}</div>
                ))}
              </div>
            ) : <div className="small-muted" style={{ fontSize: 12 }}>Nothing booked for the panel that day.</div>}
            {slot.freeTimes && slot.freeTimes.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6, alignItems: 'center' }}>
                <span className="small-muted" style={{ fontSize: 12 }}>Free:</span>
                {slot.freeTimes.slice(0, 12).map((t) => (
                  <button key={t} type="button" className={`btn btn-sm${form.time === t ? ' btn-primary' : ''}`} onClick={() => set({ time: t })}>{t}</button>
                ))}
              </div>
            )}
            <div className="ivx-hint">{`An interview is taken as ${slot.windowMinutes || 60} minutes. A clash is a warning only; you can still book.`}</div>
          </div>
        )}

        {/* The button is greyed until these are filled — say why. */}
        {!ready && !busy && <div className="ivx-hint">{past ? 'Pick a person, the day and time it happened and at least one interviewer first.' : needPast ? 'That day has already passed: press "Record it as done" above, or pick a day that is still to come.' : 'Pick a person, date, time and at least one interviewer first.'}</div>}
        {past ? (
          <div className="ivx-hint">The interview is saved as done on the day you picked. No invite, reminder, message or notice is sent to anybody. It shows in Interview Calendar under "Interview done, no feedback", where the feedback is added.</div>
        ) : (
        <div className="ivx-hint">After saving you tell the candidate by Call, WhatsApp, SMS or Mail, and the recruiter, TL and client manager (BDE) by one button. The panel and the team also get an app notice, a list of today's interviews at 8:30 am and a bell 1 hour before. An e-mail with a calendar invite goes to the candidate and the interviewers when you book. For an online interview, press "Create a Meet link" and paste it, or add it later.</div>
        )}
        {error && <div className="error-text" style={{ marginTop: 8 }}>{error}</div>}
      </div>
    </Modal>
  );
}
