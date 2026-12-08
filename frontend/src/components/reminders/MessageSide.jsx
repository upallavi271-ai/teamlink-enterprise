import { useEffect, useState } from 'react';
import { when, STATUS_WORD } from './remUtil.js';

// ---------------------------------------------------------------------------
// THE SIDE PANEL OF THE MESSAGES TAB (founder 2026-12-08, the pasted design: "Preview · Delivery status · History"), beside the form:
//   Preview          the message as the candidate reads it, in the look of the way it goes: a WhatsApp chat, an SMS bubble or an email
//                    (placeholders filled with this person's own values; the stop line of each way under it, as it really goes)
//   Delivery status  Total / Waiting / Delivered / Sent / Failed / Cancelled of this person's messages (the same records as
//                    ATS -> Schedule Messages - one record per message, never a copy)
//   History          the latest messages in date order, the failure reason under a failed one; "See every message" opens the list below
// ---------------------------------------------------------------------------
const FILL_KEYS = ['name', 'recruiter', 'company', 'requirement', 'client'];
const fillWords = (text, ctx) => String(text || '').replace(/\{([a-z_]+)\}/gi, (m, n) => (ctx && ctx[n.toLowerCase()] != null && FILL_KEYS.includes(n.toLowerCase()) ? ctx[n.toLowerCase()] : m));
const ICON = { WhatsApp: '🟢', SMS: '💬', Email: '✉️' };
const isDelivered = (m) => m.status === 'delivered' || /deliver|read/i.test(String(m.deliveryStatus || ''));
const tone = (m) => (m.status === 'planned' || m.status === 'sending' ? 'wait' : ['failed', 'skipped'].includes(m.status) ? 'bad' : m.status === 'cancelled' ? 'off' : 'ok');
const toneWord = (m) => {
  const t = tone(m);
  if (t === 'wait') return 'Waiting';
  if (t === 'ok') return isDelivered(m) ? 'Delivered' : 'Sent';
  return STATUS_WORD[m.status] || m.status;
};

// The message in the look of each way (a WhatsApp chat, an SMS bubble, an email) - also the Message preview of ATS -> Schedule Messages.
// words / foot: the filled message and the stop line of each way ({ WhatsApp, SMS, Email }); goes: the way it really goes.
export function ChannelPreview({ words, foot = {}, subject, goes, empty = 'Nothing to show yet.' }) {
  const [ch, setCh] = useState(goes || 'WhatsApp');
  useEffect(() => { if (goes) setCh(goes); }, [goes]);
  const f = foot[ch] || '';
  const nowHm = new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  return (
    <div>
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
          <div className="small-muted" style={{ fontSize: 11 }}>{`${[words, f].filter(Boolean).join('\n').length} characters`}</div>
        </div>
      )}
      {words && ch === 'Email' && (
        <div className="smx-mail" data-testid="sm-prev-mail">
          <div className="smx-mail-brand">TeamLink</div>
          <div className="smx-mail-subj"><span className="small-muted">Subject</span><b>{subject || 'A message from TeamLink'}</b></div>
          <div className="smx-mail-body smx-pre">{[words, f].filter(Boolean).join('\n\n')}</div>
        </div>
      )}
      {words && goes && ch !== goes && <div className="small-muted" style={{ fontSize: 11.5, marginTop: 6 }}>{`Only a look: this message goes by ${goes}.`}</div>}
    </div>
  );
}

function Preview({ d, channel, body, subject }) {
  return (
    <ChannelPreview
      words={fillWords(body, d.context).trim()}
      foot={d.footer || {}}
      subject={fillWords(subject || 'A message from TeamLink', d.context)}
      goes={channel}
      empty={`Write the message, or pick a template, to see how ${d.candidate.firstName || 'the candidate'} will read it.`}
    />
  );
}

function Status({ d }) {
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
  const sched = (d.schedules || []).filter((s) => !s.automatic);
  return (
    <div>
      <div className="smx-tiles">
        {tiles.map(([k, label, t]) => <div key={k} className={`smx-tile ${t}`}><span>{label}</span><b>{n[k]}</b></div>)}
      </div>
      {sched.length > 0 && <div className="small-muted" style={{ fontSize: 12, marginTop: 8 }}>{`${sched.length} repeating schedule${sched.length === 1 ? '' : 's'} of this person: see "Repeating and automatic schedules" below.`}</div>}
      {(d.automatic || []).length > 0 && <div className="small-muted" style={{ fontSize: 12, marginTop: 4 }}>{`${d.automatic.length} automatic interview / joining reminder${d.automatic.length === 1 ? '' : 's'}${d.autoSwitchOn ? '' : ' (switched off for now)'}.`}</div>}
      <div className="small-muted" style={{ fontSize: 11.5, marginTop: 8 }}>Some SMS providers send no delivery report: those messages stay "Sent".</div>
    </div>
  );
}

function History({ d, onSeeAll }) {
  const rows = [...(d.messages || []), ...(d.automatic || []).map((a) => ({ ...a, body: a.label }))]
    .filter((m) => m.sendAt)
    .sort((a, b) => String(b.sendAt).localeCompare(String(a.sendAt)))
    .slice(0, 8);
  if (!rows.length) return <div className="small-muted smx-empty">No message to this person yet.</div>;
  return (
    <div>
      <ol className="smx-tl">
        {rows.map((m) => (
          <li key={`${m.automatic ? 'a' : 'm'}-${m.id}`} className={`smx-tl-i ${tone(m)}`}>
            <div className="smx-tl-h"><b>{when(m.sendAt)}</b>{` – ${m.channel} ${toneWord(m)}`}</div>
            <div className="small-muted smx-tl-w">{m.automatic ? m.body : fillWords(m.text || m.body || '', d.context).slice(0, 90)}</div>
            {tone(m) === 'bad' && m.reason && <div className="rem-bad" style={{ fontSize: 12 }}>{m.reason}</div>}
          </li>
        ))}
      </ol>
      <button type="button" className="btn btn-sm" onClick={onSeeAll}>See every message</button>
    </div>
  );
}

export default function MessageSide({ d, channel, body, subject, onSeeAll }) {
  const [tab, setTab] = useState('preview');
  return (
    <aside className="card section smx-side" aria-label="Preview, delivery status and history" data-testid="sm-side">
      <div className="smx-tabs" role="tablist">
        {[['preview', 'Preview'], ['status', 'Delivery status'], ['history', 'History']].map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`smx-tab${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
      {tab === 'preview' && <Preview d={d} channel={channel} body={body} subject={subject} />}
      {tab === 'status' && <Status d={d} />}
      {tab === 'history' && <History d={d} onSeeAll={onSeeAll} />}
    </aside>
  );
}
