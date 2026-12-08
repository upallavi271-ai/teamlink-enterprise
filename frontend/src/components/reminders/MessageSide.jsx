import { useEffect, useState } from 'react';
import { STATUS_WORD } from './remUtil.js';
import PhonePreview from './PhonePreview.jsx';

// ---------------------------------------------------------------------------
// THE RIGHT-HAND PANEL OF THE MESSAGES TAB (founder 2026-12-08, second design: "two columns, the preview sticky on the right"):
//   Live preview       the message as the candidate reads it inside a phone (PhonePreview: WhatsApp chat, SMS thread, email), with
//                      this person's own values filled in, and a list of what each placeholder became
//   Schedule summary   passed in by the tab (the same ScheduleSummary the schedule engine answers)
//   Delivery info      who it goes to, the way, the sending hours, and "Sent is not Delivered"
//   Checks             what is ready and what is still missing before Schedule message
// The delivery counts (DeliveryTiles) are shown in the Delivery Reports tab. ChannelPreview is also the preview of ATS -> Schedule Messages.
// ---------------------------------------------------------------------------
export const FILL_KEYS = ['name', 'recruiter', 'company', 'requirement', 'client'];
export const fillWords = (text, ctx) => String(text || '').replace(/\{([a-z_]+)\}/gi, (m, n) => (ctx && ctx[n.toLowerCase()] != null && FILL_KEYS.includes(n.toLowerCase()) ? ctx[n.toLowerCase()] : m));
// an approved template of Administration > Message templates (utils/schedTemplates.js): its own blanks {{name}} {{role}} ... the way the
// server fills them ({name} there is the full name), then the scheduler's own {recruiter} / {requirement}
export const T_KEYS = { name: 'fullName', candidatename: 'fullName', fullname: 'fullName', firstname: 'name', role: 'requirement', jobtitle: 'requirement', job: 'requirement', client: 'client', clientname: 'client', company: 'company', recruitername: 'recruiter', sender: 'recruiter' };
export const fillTemplate = (text, ctx) => fillWords(String(text || '').replace(/\{\{\s*([A-Za-z_]\w*)\s*\}\}|\{([A-Za-z_]\w*)\}/g, (m, a, b) => {
  const k = String(a || b).toLowerCase();
  if (k === 'today') return new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  const src = T_KEYS[k];
  if (!src || !ctx) return m;
  const v = ctx[src] != null ? ctx[src] : (src === 'fullName' ? ctx.name : null);
  return v == null || v === '' ? '-' : String(v);
}), ctx);
const ICON = { WhatsApp: '🟢', SMS: '💬', Email: '✉️' };
// THE DLT BLANKS of an SMS template ({#var#} ...; founder 2026-12-08): the fixed words stay as DLT approved them, the person types a value
// (at most 30 characters) for each blank. The words in the box are the template with the values in place; the server checks the same.
const DLT_G = /\{#[^{}#\n]{0,30}#\}/g;
const DLT_ONE = /^\{#[^{}#\n]{0,30}#\}$/;
const dltClean = (s) => String(s || '').replace(/\r/g, '').trim();
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const dltBlanks = (tplBody) => dltClean(tplBody).match(DLT_G) || [];
// the values now in the blanks ('' for one still empty), read back from the words in the box
export function dltValues(tplBody, words) {
  const parts = dltClean(tplBody).split(DLT_G);
  if (parts.length < 2) return [];
  const m = new RegExp(`^${parts.map(reEsc).join('([^\\n]{1,40}?)')}$`).exec(dltClean(words));
  if (!m) return parts.slice(1).map(() => '');
  return m.slice(1).map((v) => (DLT_ONE.test(v) ? '' : v));
}
// the template with the values in place (an empty value keeps its blank)
export function dltFill(tplBody, vals) {
  let i = 0;
  return dltClean(tplBody).replace(DLT_G, (b) => { const v = String(vals[i++] || ''); return v.trim() ? v : b; });
}
// a short label for each blank: the last words before it ("Your Login ID is")
export const dltLabels = (tplBody) => dltClean(tplBody).split(DLT_G).slice(0, -1).map((p) => p.split(/\s+/).filter(Boolean).slice(-4).join(' '));
export const dltLeft = (tplBody, words) => dltValues(tplBody, words).filter((v) => !String(v).trim()).length;
// the boxes under the message, one per blank
export function DltBlanks({ tplBody, words, onChange, many = false }) {
  const blanks = dltBlanks(tplBody);
  if (!blanks.length) return null;
  const vals = dltValues(tplBody, words);
  const labels = dltLabels(tplBody);
  const set = (i, v) => { const next = [...vals]; next[i] = v; onChange(dltFill(tplBody, next)); };
  return (
    <div className="csx-blanks" data-testid="dlt-blanks">
      <div className="csx-lab"><span>Fill the blanks <i>*</i></span><small>{`${blanks.length} blank${blanks.length > 1 ? 's' : ''} · at most 30 characters each`}</small></div>
      {blanks.map((b, i) => (
        <label key={`${b}-${i}`} className="csx-blank">
          <span>{labels[i] ? `…${labels[i]}` : `Blank ${i + 1}`}</span>
          <input type="text" maxLength={30} value={vals[i] || ''} placeholder={`Blank ${i + 1}`} aria-label={`Blank ${i + 1}${labels[i] ? `: ${labels[i]}` : ''}`}
            onChange={(e) => set(i, e.target.value.replace(/[{}#\n]/g, ''))} />
        </label>
      ))}
      <small>{`What you type goes in place of ${blanks[0]}; the other words stay exactly as DLT approved them.${many ? ' The same values go to every candidate.' : ''}`}</small>
    </div>
  );
}

export const isDelivered = (m) => m.status === 'delivered' || /deliver|read/i.test(String(m.deliveryStatus || ''));
export const tone = (m) => (m.status === 'planned' || m.status === 'sending' ? 'wait' : ['failed', 'skipped'].includes(m.status) ? 'bad' : m.status === 'cancelled' ? 'off' : 'ok');
export const toneWord = (m) => {
  const t = tone(m);
  if (t === 'wait') return 'Waiting';
  if (t === 'ok') return isDelivered(m) ? 'Delivered' : 'Sent';
  return STATUS_WORD[m.status] || m.status;
};
// the general words the server puts in when this person has no value of their own (utils/scheduledMessages.js contextFor)
const FALLBACK = { name: 'there', requirement: 'the role', client: 'our client' };

// The message in the look of each way (a WhatsApp chat, an SMS bubble, an email) - also the Message preview of ATS -> Schedule Messages.
// words / foot: the filled message and the stop line of each way ({ WhatsApp, SMS, Email }); goes: the way it really goes.
export function ChannelPreview({ words, foot = {}, subject, goes, empty = 'Nothing to show yet.', big = false }) {
  const [ch, setCh] = useState(goes || 'WhatsApp');
  useEffect(() => { if (goes) setCh(goes); }, [goes]);
  const f = foot[ch] || '';
  const nowHm = new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  return (
    <div className={big ? 'smx-prev-big' : ''}>
      <div className="smx-subtabs" role="tablist" aria-label="Preview as">
        {['WhatsApp', 'SMS', 'Email'].map((c) => (
          <button key={c} type="button" role="tab" aria-selected={ch === c} className={`smx-subtab${ch === c ? ' on' : ''}`} onClick={() => setCh(c)}>{`${ICON[c]} ${c}`}</button>
        ))}
      </div>
      {!words && <div className="small-muted smx-empty">{empty}</div>}
      {words && ch === 'WhatsApp' && (
        <div className="smx-wa" data-testid="sm-prev-wa">
          <div className="smx-wa-top"><span className="smx-wa-dp">T</span><div><b>TeamLink</b><div className="smx-wa-on">online</div></div></div>
          <div className="smx-wa-body">
            <div className="smx-wa-bubble">
              <div className="smx-pre">{[words, f].filter(Boolean).join('\n\n')}</div>
              <div className="smx-wa-time">{`${nowHm} ✓✓`}</div>
            </div>
          </div>
        </div>
      )}
      {words && ch === 'SMS' && (
        <div className="smx-sms" data-testid="sm-prev-sms">
          <div className="smx-sms-from">TeamLink · Text message</div>
          <div className="smx-sms-bubble smx-pre">{[words, f].filter(Boolean).join('\n')}</div>
          <div className="small-muted" style={{ fontSize: 12 }}>{`${[words, f].filter(Boolean).join('\n').length} characters`}</div>
        </div>
      )}
      {words && ch === 'Email' && (
        <div className="smx-mail" data-testid="sm-prev-mail">
          <div className="smx-mail-brand">TeamLink</div>
          <div className="smx-mail-subj"><span className="small-muted">Subject</span><b>{subject || 'A message from TeamLink'}</b></div>
          <div className="smx-mail-body smx-pre">{[words, f].filter(Boolean).join('\n\n')}</div>
        </div>
      )}
      {words && goes && ch !== goes && <div className="small-muted" style={{ fontSize: 12, marginTop: 6 }}>{`Only a look: this message goes by ${goes}.`}</div>}
    </div>
  );
}

// what each placeholder used in the words becomes for this person; a general word (no value of their own) is marked
function FilledValues({ d, body, subject }) {
  const used = [...new Set([...`${body || ''} ${subject || ''}`.matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1].toLowerCase()))];
  if (!used.length) return null;
  return (
    <div className="smx-filled" data-testid="sm-filled">
      <div className="smx-side-k">Filled in for this candidate</div>
      {used.map((k) => {
        const known = FILL_KEYS.includes(k);
        const v = known && d.context ? d.context[k] : null;
        const general = known && FALLBACK[k] && v === FALLBACK[k];
        return (
          <div key={k} className="smx-filled-row">
            <code>{`{${k}}`}</code>
            {known ? <b>{v}</b> : <span className="rem-bad">not a known placeholder: it will be refused</span>}
            {general && <span className="rem-warn">{k === 'requirement' ? 'no job on record: a general word goes' : 'a general word goes'}</span>}
          </div>
        );
      })}
    </div>
  );
}

// the delivery counts of this person's one-time messages (the same records as ATS -> Schedule Messages - one record per message)
export function DeliveryTiles({ d }) {
  const all = d.messages || [];
  const n = {
    total: all.length,
    waiting: all.filter((m) => tone(m) === 'wait').length,
    delivered: all.filter((m) => tone(m) === 'ok' && isDelivered(m)).length,
    sent: all.filter((m) => tone(m) === 'ok' && !isDelivered(m)).length,
    failed: all.filter((m) => tone(m) === 'bad').length,
    cancelled: all.filter((m) => tone(m) === 'off').length,
  };
  const tiles = [['total', 'Total messages', ''], ['waiting', 'Waiting', 'wait'], ['delivered', 'Delivered', 'ok'], ['sent', 'Sent (no delivery report)', 'ok'], ['failed', 'Failed or not sent', 'bad'], ['cancelled', 'Cancelled', 'off']];
  return (
    <div className="smx-tiles smx-tiles-6" data-testid="sm-tiles">
      {tiles.map(([k, label, t]) => <div key={k} className={`smx-tile ${t}`}><span>{label}</span><b>{n[k]}</b></div>)}
    </div>
  );
}

// the right column of Compose: sticky on a wide screen, under the form on a narrow one
export default function MessageSide({ d, channel, body, subject, summary, checks = [], who, previewRef, flash = false, time = '', tpl = null }) {
  const fillFn = tpl && tpl.key && String(tpl.key).startsWith('mt:') ? fillTemplate : fillWords;
  const words = fillFn(body, d.context).trim();
  const ch = (d.channels || []).find((c) => c.channel === channel) || {};
  const hours = d.hours ? `${String(d.hours.earliest).padStart(2, '0')}:00 – ${String(d.hours.latest).padStart(2, '0')}:00` : '';
  // the phone shows the way it goes; the buttons above it show the same words in another way's look (2026-12-08)
  const [look, setLook] = useState(channel);
  useEffect(() => { setLook(channel); }, [channel]);
  // an SMS on a DLT template goes word for word: no STOP line is added to it
  const foot = tpl && tpl.locked && look === 'SMS' ? '' : ((d.footer || {})[look] || '');
  const first = d.candidate.firstName || d.candidate.name;
  return (
    <aside className="smx-side" aria-label="Live preview and schedule summary" data-testid="sm-side">
      <div className={`card section smx-side-card${flash ? ' smx-flash' : ''}`} ref={previewRef} data-testid="sm-preview">
        <div className="smx-side-h"><b>Live preview</b><span className="small-muted">{`as ${first} reads it`}</span></div>
        <div className="smx-subtabs" role="tablist" aria-label="Preview as">
          {['WhatsApp', 'SMS', 'Email'].map((c) => (
            <button key={c} type="button" role="tab" aria-selected={look === c} className={`smx-subtab${look === c ? ' on' : ''}`} onClick={() => setLook(c)}>{`${ICON[c]} ${c}`}</button>
          ))}
        </div>
        <PhonePreview
          channel={look}
          words={words ? [words, foot].filter(Boolean).join(look === 'SMS' ? '\n' : '\n\n') : ''}
          subject={fillFn(subject || 'A message from TeamLink', d.context)}
          time={time}
          to={first}
          empty={`Write the message, or pick a template, to see how ${d.candidate.firstName || 'the candidate'} will read it.`}
        />
        {words && look !== channel && <div className="small-muted" style={{ fontSize: 12, marginTop: 8, textAlign: 'center' }}>{`Only a look: this message goes by ${channel}.`}</div>}
        {words && look === 'SMS' && <div className="small-muted" style={{ fontSize: 12, marginTop: 6, textAlign: 'center' }}>{`${[words, foot].filter(Boolean).join('\n').length} characters`}</div>}
        <FilledValues d={d} body={body} subject={channel === 'Email' ? subject : ''} />
      </div>

      {summary && <div className="card section smx-side-card">{summary}</div>}

      <div className="card section smx-side-card" data-testid="sm-delivery-info">
        <div className="smx-side-h"><b>Delivery info</b></div>
        <dl className="smx-dl">
          <dt>To</dt><dd>{who}</dd>
          <dt>Way</dt><dd>{ch.offered === false ? <span className="rem-bad">{`${channel}: ${ch.reason || 'not available'}`}</span> : channel}</dd>
          {hours && <><dt>Sending hours</dt><dd>{`${hours} India time, at least ${d.minAheadMinutes} minutes from now`}</dd></>}
          <dt>Tries</dt><dd>A failed send is tried again by itself (up to 3 tries) before it shows as failed.</dd>
        </dl>
        {channel === 'WhatsApp' && <div className="small-muted smx-side-note">WhatsApp: if the candidate has not written to us in the last 24 hours, the message goes through the company&apos;s approved general template.</div>}
        {channel === 'SMS' && <div className="small-muted smx-side-note">SMS: only words that match an approved (DLT) template reach the phone; the stop line is added at the end.</div>}
        <div className="small-muted smx-side-note">“Sent” means the provider took the message; it becomes “Delivered” only when the provider reports it.</div>
      </div>

      {checks.length > 0 && (
        <div className="card section smx-side-card" data-testid="sm-checks">
          <div className="smx-side-h"><b>Checks</b></div>
          <ul className="smx-checks">
            {checks.map((c) => <li key={c.text} className={c.ok ? 'ok' : (c.soft ? 'soft' : 'no')}>{c.text}</li>)}
          </ul>
        </div>
      )}
    </aside>
  );
}
