import { useEffect, useRef, useState } from 'react';
import { useNav } from './inPlace.jsx';
import { useLocation } from 'react-router-dom';
import api from '../../api';
import './dashboard.css';

// "Today's tasks" in the top bar (user spec 2026-09-29, common for everyone):
// my follow-ups due today (overdue ones in red), my interviews today, my
// pending actions falling due today, and — for the Accounts desk — invoices
// whose payment falls due today. Each line opens the item.
// GET /api/dashboard/today; read on open and every few minutes.
const REFRESH_MS = 3 * 60 * 1000;
const timeOf = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
};

// Inside the CRM the top bar's Today is the CRM's own: follow-ups due today plus overdue ones (the recruitment list below is candidates, interviews
// and ATS tasks - on a CRM page it made "Today 5" with nothing in Follow-ups; founder 2026-11-14). Clicking it opens the CRM Follow-ups.
function CrmToday() {
  const [c, setC] = useState(null);
  const navigate = useNav(); // opens over the dashboard (inPlace.jsx)
  const { pathname } = useLocation();
  const load = () => api.get('/crm/tasks/counts').then((r) => setC(r.data.counts)).catch(() => setC(null));
  useEffect(() => { load(); }, [pathname]);
  useEffect(() => { const t = setInterval(load, REFRESH_MS); return () => clearInterval(t); }, []);
  if (!c) return null;
  const total = c.today + c.overdue;
  return (
    <div className="tt">
      <button type="button" className="tt-btn" onClick={() => navigate('/crm/followups')} title={`CRM follow-ups: ${c.overdue} overdue and ${c.today} due today. Click to open them.`}>
        <span aria-hidden="true">🗓️</span> Today{total ? <> <b className={c.overdue ? 't-red' : 't-amber'}>{total}</b></> : null}
      </button>
    </div>
  );
}

export default function TodayTasks() {
  const { pathname } = useLocation();
  return pathname.startsWith('/crm') ? <CrmToday /> : <RecruitmentToday />;
}

function RecruitmentToday() {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState({}); // phone SMS whose messages app was opened: only then can it be marked Sent
  const ref = useRef(null);
  const navigate = useNav(); // opens over the dashboard (inPlace.jsx)
  const { pathname } = useLocation();

  const load = () => api.get('/dashboard/today').then((r) => setData(r.data)).catch(() => setData(null));
  useEffect(() => {
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { if (open) load(); }, [open]);
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  if (!data) return null;
  const c = data.counts || {};
  const tone = c.followUpsOverdue || c.failed ? 'red' : data.total ? 'amber' : '';
  const phoneSms = data.phoneSms || [];
  const sentSms = (id) => api.post(`/ats/scheduled-messages/occurrence/${id}/sent-from-phone`).then(load).catch((e) => window.alert(e.response?.data?.error || 'Could not save. Try again.'));
  const go = (to) => { setOpen(false); navigate(to); };
  const failed = data.failed || [];
  // Done = dealt with (rang them): it leaves this list
  const done = (id) => api.post(`/ats/scheduled-messages/occurrence/${id}/done`).then(load).catch((e) => window.alert(e.response?.data?.error || 'Could not save. Try again.'));
  const Section = ({ title, items, render, none }) => (
    <>
      <div className="tt-sec">{title}{items.length ? ` · ${items.length}` : ''}</div>
      {items.length === 0 ? <div className="tt-none">{none}</div> : items.map((x) => (
        <button key={x.id} type="button" className="tt-item" onClick={() => go(x.to)}>
          <span className={`st-chip st-${x.tone}`} style={{ minWidth: 54, justifyContent: 'center' }}>{render.badge(x)}</span>
          <span className="tt-main"><div><b>{render.title(x)}</b></div><div className="tt-s">{render.sub(x)}</div></span>
        </button>
      ))}
    </>
  );
  return (
    <div className="tt" ref={ref}>
      <button type="button" className="tt-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open} title="Today's tasks">
        <span aria-hidden="true">🗓️</span> Today{data.total ? <> <b className={tone ? `t-${tone}` : ''}>{data.total}</b></> : null}
      </button>
      {open && (
        <div className="tt-pop" role="dialog" aria-label="Today's tasks">
          <div className="tt-h"><span>Today&apos;s tasks</span><span className="tt-s">{new Date().toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })}</span></div>
          {phoneSms.length > 0 && (
            <>
              <div className="tt-sec">SMS to send from your phone · {phoneSms.length}</div>
              {phoneSms.map((x) => (
                <div key={x.id} className="tt-fail">
                  <button type="button" className="tt-item" onClick={() => go(x.to)}>
                    <span className="st-chip st-amber" style={{ minWidth: 54, justifyContent: 'center' }}>{timeOf(x.at)}</span>
                    <span className="tt-main"><div><b>{x.candidate}</b></div><div className="tt-s">{`${x.phone} · ${x.text.length > 50 ? `${x.text.slice(0, 50)}…` : x.text}`}</div></span>
                  </button>
                  {opened[x.id]
                    ? <button type="button" className="btn btn-sm btn-primary" onClick={() => sentSms(x.id)}>Sent</button>
                    : <a className="btn btn-sm" href={`sms:${x.smsTo}?body=${encodeURIComponent(x.text)}`} onClick={() => setOpened((o) => ({ ...o, [x.id]: true }))}>Open SMS</a>}
                </div>
              ))}
            </>
          )}
          {failed.length > 0 && (
            <>
              <div className="tt-sec">Messages failed · {failed.length}</div>
              {failed.map((x) => (
                <div key={x.id} className="tt-fail">
                  <button type="button" className="tt-item" onClick={() => go(x.to)}>
                    <span className={`st-chip st-${x.tone}`} style={{ minWidth: 54, justifyContent: 'center' }}>{x.late ? 'Call' : 'Failed'}</span>
                    <span className="tt-main"><div><b>{x.candidate}</b></div><div className="tt-s">{[x.phone, x.what, x.channel].filter(Boolean).join(' · ')}</div></span>
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => done(x.id)}>Done</button>
                </div>
              ))}
            </>
          )}
          <Section
            title="My follow-ups due"
            items={data.followUps || []}
            none="No follow-up due today."
            render={{ badge: (x) => (x.tone === 'red' ? 'Late' :(x.time || 'Today')), title: (x) => x.candidate, sub: (x) => `${x.what}${x.requirement ? ` · ${x.requirement}` : ''}` }}
          />
          <Section
            title="My interviews today"
            items={data.interviews || []}
            none="No interview today."
            render={{ badge: (x) => timeOf(x.at), title: (x) => x.candidate, sub: (x) => `${x.requirement || ''}${x.round ? ` · round ${x.round}` : ''}` }}
          />
          <Section
            title="My tasks due today"
            items={data.actions || []}
            none="No task due today."
            render={{ badge: () => 'Today', title: (x) => x.candidate, sub: (x) => `${x.what} · ${x.stage}` }}
          />
          {(data.invoices || []).length > 0 && (
            <Section
              title="Payments due today"
              items={data.invoices}
              none=""
              render={{ badge: () => 'Due', title: (x) => `${x.invoiceNumber || 'Invoice'} · ${x.client}`, sub: (x) => `₹${Math.round(x.outstanding).toLocaleString('en-IN')} outstanding` }}
            />
          )}
        </div>
      )}
    </div>
  );
}
