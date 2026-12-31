import { useEffect, useState } from 'react';
import api from '../../api';
import Modal from '../Modal.jsx';
import Combo from '../Combo.jsx';
import { PURPOSES, PORTAL_PURPOSES, purposeLabel, errorOf, statusWord } from './aiCallingShared.js';

// The confirm window for AI calls. NOTHING is called until the person presses the big button here.
//
//   applicationIds   one candidate (shows the exact script) or several (a campaign)
//   purpose          Screening | Shortlist Notification | Interview Notification | Interview Reminder
//   offerId          when it comes from an "Offer" (after a Shortlisted move or an interview booking)
//   byStage          start on the purpose that fits the candidate's step: an interview is booked -> tell the interview time
//
// The lines shown are the lines the assistant says: verified facts from the database only. The person may change the few
// permitted parts (leave out salary / duties, add a short note) - never the facts.
export default function AiCallDialog({
  applicationIds, purpose: purposeIn, offerId, byStage, onClose, onDone,
}) {
  const ids = applicationIds || [];
  const many = ids.length > 1;
  const [purpose, setPurpose] = useState(purposeIn || 'Screening');
  const [language, setLanguage] = useState('');
  const [toFit, setToFit] = useState(!!byStage && !purposeIn);
  const [fields, setFields] = useState({
    includeSalary: true, includeResponsibilities: true, instructions: '', extraNote: '',
  });
  const [pv, setPv] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);
  const [linkRes, setLinkRes] = useState(null); // the free AI link (calling/webTalk.js)
  const [copied, setCopied] = useState(false);
  const [campaign, setCampaign] = useState('');
  const [phoneAi, setPhoneAi] = useState(null); // our own SIP line + free voices (calling/voice/sipCall.js)
  const [when, setWhen] = useState(''); // schedule the phone call for this date and time
  const fieldKey = JSON.stringify(fields);

  useEffect(() => {
    let live = true;
    api.get('/ai-calling/status').then((r) => { if (live) setPhoneAi(r.data.phoneAi || null); }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;
    setErr('');
    const t = setTimeout(() => {
      api.post('/ai-calling/preview', { applicationId: ids[0], purpose, language: language || undefined, fields })
        .then((r) => {
          if (!live) return;
          if (toFit) {
            setToFit(false);
            if (r.data.candidate && r.data.candidate.stage === 'INTERVIEW_SCHEDULED') { setPurpose('Interview Notification'); return; }
          }
          setPv(r.data); if (!language) setLanguage(r.data.language);
        })
        .catch((e) => { if (live) { setPv(null); setErr(errorOf(e, 'The preview could not be made.')); } });
    }, 250);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids[0], purpose, language, fieldKey]);

  async function confirm() {
    setBusy(true); setErr('');
    try {
      let res;
      if (offerId) {
        res = await api.post(`/ai-calling/offers/${offerId}/accept`, { confirm: true, language, fields });
        setSent({ one: true, status: res.data.callStatus, note: null });
      } else {
        res = await api.post('/ai-calling/calls', {
          applicationIds: ids, purpose, language, fields, confirm: true, campaignName: many ? campaign : undefined,
        });
        const r = res.data.results || [];
        setSent({ many, results: r, status: r[0] && r[0].status, note: r[0] && r[0].note });
      }
      if (onDone) onDone();
    } catch (e) {
      setErr(errorOf(e, 'The call could not be placed.'));
    } finally { setBusy(false); }
  }

  // AI PHONE CALL through our own SIP line, free voices: only the SIP minutes cost.
  // BULK through the same line (2026-11-02): every ticked candidate, queued on the server, a few at a time
  const [batch, setBatch] = useState(null); // { batchId, total, parallel, placed, refused, waiting, done }
  useEffect(() => {
    if (!batch || batch.done) return undefined;
    const t = setTimeout(() => {
      api.get(`/ai-calling/phone-calls/${batch.batchId}`).then((r) => setBatch((b) => ({ ...b, ...r.data }))).catch(() => {});
    }, 4000);
    return () => clearTimeout(t);
  }, [batch]);
  async function phoneCalls() {
    setBusy(true); setErr('');
    try {
      const r = await api.post('/ai-calling/phone-calls', { applicationIds: ids, purpose, language, fields, confirm: true });
      setBatch({ ...r.data, placed: 0, refused: [], waiting: r.data.total, done: false });
      if (onDone) onDone();
    } catch (e) {
      setErr(errorOf(e, 'The calls could not be queued.'));
    } finally { setBusy(false); }
  }

  async function phoneCall() {
    setBusy(true); setErr('');
    try {
      // the language shown above: Telugu / Hindi stays for the whole call, English follows the candidate's first answer
      await api.post('/ai-calling/phone-call', { applicationId: ids[0], purpose, language, fields, confirm: true });
      setSent({ one: true, status: 'calling', note: 'own SIP line, free AI voice', phone: true });
      if (onDone) onDone();
    } catch (e) {
      setErr(errorOf(e, 'The call could not be placed.'));
    } finally { setBusy(false); }
  }

  async function scheduleCall() {
    setBusy(true); setErr('');
    try {
      const at = new Date(when);
      await api.post('/ai-calling/phone-call/schedule', { applicationId: ids[0], purpose, language, fields, at: at.toISOString(), confirm: true });
      setSent({ one: true, status: 'queued', scheduledAt: at });
      if (onDone) onDone();
    } catch (e) {
      setErr(errorOf(e, 'The call could not be scheduled.'));
    } finally { setBusy(false); }
  }

  // FREE AI LINK: the same assistant on a web page; the recruiter sends the link from their own WhatsApp (₹0, no Exotel).
  async function makeLink() {
    setBusy(true); setErr('');
    try {
      const r = await api.post('/ai-calling/web-link', { applicationId: ids[0], purpose, language });
      setLinkRes(r.data);
      if (onDone) onDone();
    } catch (e) {
      setErr(errorOf(e, 'The AI link could not be made.'));
    } finally { setBusy(false); }
  }
  async function copyLink() {
    try { await navigator.clipboard.writeText(linkRes.whatsapp.text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  }

  const allowed = pv && pv.allowed && !pv.fieldError;
  // the phone-call switches (Off / Test numbers / DND) do not stop a link: no call is placed
  const linkAllowed = !many && pv && !pv.fieldError && (pv.verdict.ok || ['off', 'test_number', 'dnd'].includes(pv.verdict.code));
  // the Exotel switches (Off / not set up) do not stop our own line; the server checks its own switch and every rule again
  const phoneAllowed = !many && phoneAi && phoneAi.ready && pv && !pv.fieldError && (pv.verdict.ok || ['off', 'test_number'].includes(pv.verdict.code));
  // our own line is ready: what is missing for Exotel is not this person's problem, and its button would stay grey
  const ownLineOnly = !many && !!(phoneAi && phoneAi.ready) && !!(pv && (pv.notReady || pv.mode === 'Off'));
  const title = many ? `Call ${ids.length} candidates with the AI assistant` : 'Call with the AI assistant';
  return (
    <Modal
      title={title}
      size="wide"
      onClose={onClose}
      foot={sent || linkRes || batch ? <button className="btn btn-primary" onClick={onClose}>Close</button> : (
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          {!many && (
            <button className="btn" disabled={busy || !linkAllowed} onClick={makeLink} title="Free: the candidate talks to the AI assistant on a web page. You send the link from your WhatsApp.">
              {busy ? 'Please wait…' : 'Send free AI link (WhatsApp)'}
            </button>
          )}
          {many && phoneAi && phoneAi.ready && (
            <button className="btn btn-primary" disabled={busy || !pv || !!pv.fieldError} onClick={phoneCalls} title="Real phone calls from our own line, a few at a time. Each one is in the language picked above; an English call follows the language the candidate speaks. The AI voice is free; only the call minutes cost.">
              {busy ? 'Please wait…' : `Call ${ids.length} candidates with AI (phone)${phoneAi.mode === 'Test' ? ' - test' : ''}`}
            </button>
          )}
          {!many && phoneAi && phoneAi.ready && (
            <button className="btn btn-primary" disabled={busy || !phoneAllowed} onClick={phoneCall} title="A real phone call from our own line. It is in the language picked above; an English call follows the language the candidate speaks. The AI voice is free; only the call minutes cost.">
              {busy ? 'Please wait…' : `Call with AI (phone)${phoneAi.mode === 'Test' ? ' - test' : ''}`}
            </button>
          )}
          {!ownLineOnly && (
            <button className="btn btn-primary" disabled={busy || (!many && !allowed)} onClick={confirm}>
              {busy ? 'Please wait…' : many ? `Yes, call ${ids.length} candidates` : 'Yes, call now'}
            </button>
          )}
        </>
      )}
    >
      {batch ? (
        <div>
          <div className="notice" style={{ marginBottom: 10 }}>
            {batch.done
              ? `All done: ${batch.placed} call(s) placed${batch.refused.length ? `, ${batch.refused.length} not placed` : ''}.`
              : `Calling ${batch.total} candidates from our own line, ${batch.parallel} at a time: ${batch.placed} placed, ${batch.waiting} waiting${batch.refused.length ? `, ${batch.refused.length} not placed` : ''}.`}
          </div>
          {batch.refused.map((r) => <div key={r.applicationId} className="small-muted">Not placed{r.name ? ` (${r.name})` : ''}: {r.reason}</div>)}
          <div className="small-muted" style={{ marginTop: 6 }}>You can close this window: the calls go on. Each result appears on the candidate&apos;s history and on the AI Calling page.</div>
        </div>
      ) : linkRes ? (
        <div>
          <div className="notice" style={{ marginBottom: 10 }}>The free AI link is ready. Send it to the candidate from your WhatsApp. It works for 7 days, once.</div>
          <div style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px 12px', background: 'var(--paper)', whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.5, marginBottom: 10 }}>{linkRes.whatsapp.text}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {linkRes.whatsapp.phone && (
              <a className="btn btn-primary" href={`https://wa.me/${linkRes.whatsapp.phone}?text=${encodeURIComponent(linkRes.whatsapp.text)}`} target="_blank" rel="noopener noreferrer">Open WhatsApp</a>
            )}
            <button className="btn" onClick={copyLink}>{copied ? 'Copied ✓' : 'Copy message'}</button>
            <a className="btn" href={linkRes.link} target="_blank" rel="noopener noreferrer">Open the link (test)</a>
          </div>
          <div className="small-muted" style={{ marginTop: 10 }}>When the candidate finishes, the answers appear on the candidate&apos;s history and on the AI Calling page, like an AI call. No phone call is made and nothing is charged.</div>
        </div>
      ) : sent ? (
        <div>
          <div className="notice" style={{ marginBottom: 10 }}>
            {sent.scheduledAt
              ? `The call is scheduled for ${sent.scheduledAt.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}. You can cancel it on the AI Calling page.`
              : sent.many
              ? `${sent.results.filter((r) => r.ok).length} call(s) started or waiting. ${sent.results.filter((r) => !r.ok).length ? `${sent.results.filter((r) => !r.ok).length} could not be placed.` : ''}`
              : `The call is ${sent.status === 'calling' ? 'being placed now' : 'waiting for its turn'}${sent.note ? ` (${sent.note})` : ''}.`}
          </div>
          {sent.many && sent.results.filter((r) => !r.ok).map((r) => <div key={r.applicationId} className="small-muted">Not placed: {r.error}</div>)}
          <div className="small-muted">The result will appear on the candidate&apos;s history and on the AI Calling page. {sent.phone ? 'It says Done when the conversation ends.' : <>It says <b>Done</b> only after Exotel confirms the call ended.</>}</div>
        </div>
      ) : (
        <div>
          {pv && pv.mode === 'Test' && <div className="notice amber">Test mode is on: only the test phone numbers saved by the Admin can be called.</div>}
          {pv && pv.mode === 'Off' && !ownLineOnly && <div className="notice red">AI calling is switched off. An Admin turns it on in Administration &gt; Integrations &gt; AI Calling.</div>}
          {err && <div className="error-text" style={{ marginBottom: 8 }}>{err}</div>}
          {pv && pv.candidate && !many && (
            <div style={{ marginBottom: 10 }}>
              <b>{pv.candidate.name}</b>
              <span className="small-muted">{` · ${pv.candidate.phoneMask || 'no phone'}`}</span>
              {/* which requirement this call is about (2026-10-30: one person, several applications with the same title) */}
              <div className="small-muted" style={{ marginTop: 2 }}>
                {'About: '}
                <b>{[pv.requirement && pv.requirement.code, pv.candidate.job, pv.requirement && pv.requirement.client].filter(Boolean).join(' · ')}</b>
              </div>
            </div>
          )}
          {many && <div className="small-muted" style={{ marginBottom: 8 }}>The first candidate&apos;s script is shown. Each candidate gets the same words with their own name and details.</div>}
          <div className="grid-2">
            <div className="field">
              <label>What is the call for</label>
              <Combo value={purpose} onChange={(e) => setPurpose(e.target.value)} disabled={!!offerId}>
                {(PORTAL_PURPOSES.some((p) => p.key === purposeIn) ? PORTAL_PURPOSES : PURPOSES).map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
              </Combo>
            </div>
            <div className="field">
              <label>Language</label>
              <Combo value={language || (pv && pv.language) || 'English'} onChange={(e) => setLanguage(e.target.value)}>
                {((pv && pv.languages) || ['English']).map((l) => <option key={l}>{l}</option>)}
              </Combo>
            </div>
          </div>
          {pv && !pv.verdict.ok && pv.verdict.code !== 'off' && <div className="notice red">{pv.verdict.reason}</div>}
          {pv && pv.notReady && !ownLineOnly && <div className="notice red">AI phone calls are not ready: {pv.notReady[0]}</div>}
          {!many && !ownLineOnly && (pv && (pv.notReady || pv.mode === 'Off')) && <div className="notice"><span>Phone calls are off, but you can still use the <b>free AI link</b>: the candidate talks to the same assistant on a web page, and you send the link from your WhatsApp. Press <b>Send free AI link (WhatsApp)</b> at the bottom of this window.</span></div>}
          {pv && pv.duplicate && <div className="notice amber">This candidate already has a {statusWord(pv.duplicate.status).toLowerCase()} call for this requirement and purpose.</div>}
          {pv && pv.window && !pv.window.open && <div className="notice amber">{pv.window.refuse ? 'It is outside the calling hours, so the call will be refused.' : 'It is outside the calling hours. The call will wait and be placed at the next opening.'}</div>}
          {pv && pv.fieldError && <div className="notice red">{pv.fieldError}</div>}
          <div className="section-label" style={{ margin: '12px 0 6px' }}>What the assistant will say ({purposeLabel(purpose)})</div>
          <div style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px 12px', background: 'var(--paper)', maxHeight: 220, overflow: 'auto' }}>
            {pv ? pv.lines.map((l, i) => <p key={`${l.key}-${i}`} style={{ margin: '4px 0', fontSize: 13, lineHeight: 1.5 }}>{l.text}</p>) : <span className="small-muted">Loading…</span>}
          </div>
          <div className="small-muted" style={{ marginTop: 6 }}>These are facts from our records. The assistant says it is an AI, never says selected, hired or offered, and never promises anything.</div>
          <div className="section-label" style={{ margin: '12px 0 6px' }}>You may change</div>
          {(purpose === 'Screening' || purpose === 'Job Match') && (
            <>
              <label className="small-muted" style={{ display: 'block', marginBottom: 4 }}>
                <input type="checkbox" checked={fields.includeSalary} onChange={(e) => setFields({ ...fields, includeSalary: e.target.checked })} /> Tell the salary range (only if it is saved on the requirement)
              </label>
              <label className="small-muted" style={{ display: 'block', marginBottom: 6 }}>
                <input type="checkbox" checked={fields.includeResponsibilities} onChange={(e) => setFields({ ...fields, includeResponsibilities: e.target.checked })} /> Tell the main duties
              </label>
            </>
          )}
          {purpose.startsWith('Interview') && (
            <div className="field">
              <label>Instructions for the candidate (short, optional)</label>
              <input value={fields.instructions} maxLength={200} onChange={(e) => setFields({ ...fields, instructions: e.target.value })} placeholder="Example: bring a photo ID" />
            </div>
          )}
          <div className="field">
            <label>A short note the assistant adds (optional)</label>
            <input value={fields.extraNote} maxLength={200} onChange={(e) => setFields({ ...fields, extraNote: e.target.value })} placeholder="No web links or phone numbers" />
          </div>
          {many && (
            <div className="field">
              <label>Name of this campaign</label>
              <input value={campaign} maxLength={80} onChange={(e) => setCampaign(e.target.value)} placeholder="Example: Staff nurse screening, October" />
            </div>
          )}
          {!many && phoneAi && phoneAi.ready && (
            <div className="field">
              <label>Or schedule the call for later</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} style={{ maxWidth: 240 }} />
                <button type="button" className="btn" disabled={busy || !when || !phoneAllowed} onClick={scheduleCall}>Schedule call</button>
              </div>
            </div>
          )}
          <div className="small-muted">Press the button only if you want the AI assistant to phone {many ? 'these candidates' : 'this candidate'} now. A call is never placed without it.</div>
        </div>
      )}
    </Modal>
  );
}
