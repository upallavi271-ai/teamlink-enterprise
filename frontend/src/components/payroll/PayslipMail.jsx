// EMAIL PAYSLIPS (founder 2027-01-02): each ticked person gets their own approved payslip as a PDF on the email address
// of their profile (utils/payslipMail.js). The list shows where each one goes before anything is sent.
import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../api';
import { Modal, EmptyMini } from '../proto.jsx';

const errText = (err, fallback) => err.response?.data?.error || fallback;
const when = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const toSend = (p) => !!p.email && (!p.sentAt || p.changed);

// preselect: the rows ticked on the board (if any); otherwise everybody who has not been sent theirs yet.
export default function PayslipMail({ month, monthText, preselect = [], onClose }) {
  const [data, setData] = useState(null);
  const [pick, setPick] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const first = useRef(true);
  const preselectRef = useRef(preselect);

  const load = useCallback(() => api.get(`/payroll/runs/${month}/payslip-mail`).then((r) => {
    setData(r.data);
    if (!first.current) return;
    first.current = false;
    const only = new Set(preselectRef.current);
    const ticked = r.data.people.filter((p) => p.email && only.has(p.employeeId));
    const list = ticked.length ? ticked : r.data.people.filter(toSend);
    setPick(Object.fromEntries(list.map((p) => [p.employeeId, true])));
  }).catch((err) => setError(errText(err, 'Could not load the list.'))), [month]);

  useEffect(() => { load(); }, [load]);
  const job = data?.job || null;
  const running = !!job?.running;
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [running, load]);

  const people = data?.people || [];
  const pending = new Set(running ? job.pending : []);
  const chosen = people.filter((p) => p.email && pick[p.employeeId]);
  const withEmail = people.filter((p) => p.email);
  const allOn = withEmail.length > 0 && withEmail.every((p) => pick[p.employeeId]);

  async function send() {
    const again = chosen.filter((p) => p.sentAt && !p.changed).length;
    const ask = `Email ${chosen.length} payslip${chosen.length === 1 ? '' : 's'} for ${monthText} now? Each one goes to the address shown next to the name.${again ? ` ${again} of them were already sent once.` : ''}`;
    if (!window.confirm(ask)) return;
    setBusy(true); setError('');
    try {
      await api.post(`/payroll/runs/${month}/payslip-mail`, { employeeIds: chosen.map((p) => p.employeeId) });
      setPick({});
      await load();
    } catch (err) { setError(errText(err, 'Could not send.')); } finally { setBusy(false); }
  }

  function status(p) {
    if (pending.has(p.employeeId)) return <span className="status pending">Sending…</span>;
    // the reason is written out: a phone has no mouse to hold over it
    if (p.error) return <><span className="status rejected">Not sent</span><div className="prb-note" style={{ whiteSpace: 'normal', maxWidth: 300 }}>{p.error}</div></>;
    if (p.sentAt && p.changed) return <span className="status pending" title={`Sent ${when(p.sentAt)} to ${p.sentTo}. The payslip was changed after that.`}>Changed since sent</span>;
    if (p.sentAt) return <span className="status approved" title={`Sent to ${p.sentTo}`}>Sent {when(p.sentAt)}</span>;
    if (!p.email) return <span className="status rejected">No email on profile</span>;
    return <span className="prb-note">Not sent yet</span>;
  }

  return (
    <Modal
      title={`Email payslips · ${monthText}`}
      onClose={onClose}
      wide
      footer={(
        <>
          <button className="btn btn-sm" onClick={onClose}>Close</button>
          <button className="btn btn-sm btn-primary" disabled={busy || running || !chosen.length || !data?.mail?.ready} onClick={send}>
            {running ? 'Sending…' : chosen.length ? `Send ${chosen.length} payslip${chosen.length === 1 ? '' : 's'}` : 'Send payslips'}
          </button>
        </>
      )}
    >
      <p className="prb-note" style={{ marginTop: 0 }}>
        Each person gets only their own payslip, as a PDF attached to the email. They can open or download it from there.
        Only approved salaries are listed{data?.notApproved ? ` (${data.notApproved} not approved yet)` : ''}. Check the addresses before sending.
      </p>
      {error && <div className="prb-msg">{error}</div>}
      {data && !data.mail.ready && <div className="prb-msg">Email is not set up: {data.mail.reason}</div>}
      {job && (
        <div className="prb-msg" role="status">
          {running
            ? `Sending: ${job.sent + job.failed} of ${job.total} done. You can close this window, it keeps sending.`
            : `Last send: ${job.sent} sent${job.failed ? `, ${job.failed} not sent (the reason is next to the name)` : ''}.`}
        </div>
      )}
      {!data ? <EmptyMini>Loading…</EmptyMini> : !people.length ? <EmptyMini>No approved payslips for {monthText} yet.</EmptyMini> : (
        <div className="tbl-wrap" style={{ maxHeight: '52vh', overflow: 'auto' }}>
          <table className="prb-table">
            <thead>
              <tr>
                <th><input type="checkbox" aria-label="Tick everybody" checked={allOn} disabled={running} onChange={() => setPick(allOn ? {} : Object.fromEntries(withEmail.map((p) => [p.employeeId, true])))} /></th>
                <th>Name</th><th>Email</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.employeeId}>
                  <td><input type="checkbox" aria-label={`Send to ${p.name}`} disabled={!p.email || running} checked={!!pick[p.employeeId]} onChange={(e) => setPick({ ...pick, [p.employeeId]: e.target.checked })} /></td>
                  <td>{p.name}{p.employeeCode ? <span className="prb-note"> {p.employeeCode}</span> : null}</td>
                  <td>{p.email || '—'}</td>
                  <td>{status(p)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
