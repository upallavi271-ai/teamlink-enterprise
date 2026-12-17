// HAND LOANS on the Accounts Dashboard (founder 2026-12-17: "dashboard loo hand loan kuda ravali, correct gaa, expenses table kindha").
// The same table, filters and calculation as the Hand loans window on Bank (PersonInOut), so the figures are the same on both.
import { useEffect, useState } from 'react';
import api from '../../../api';
import PersonInOut from '../../bank/PersonInOut.jsx';
import '../../bank/bank.css';
import '../../bank/bank-s6.css';

export default function HandLoanSection() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false); // founder 2026-12-17: shown only after View is clicked
  useEffect(() => {
    let live = true;
    api.get('/bank/hand-loans')
      .then((r) => { if (live) setData(r.data); })
      .catch((e) => { if (live) setErr(e.response?.status === 403 ? '' : 'The hand loans could not be loaded - reload the page.'); });
    return () => { live = false; };
  }, []);
  if (err) return <div className="acd-sec small-muted">{err}</div>;
  if (!data) return null;
  return (
    <section className="acd-sec" id="hand-loans" data-testid="acd-handloans">
      <h2>Hand loans</h2>
      <p className="acd-q">Who gave us money by hand, how much we have paid back, and how much is still to give.</p>
      <button type="button" className="btn btn-sm" aria-expanded={open} data-testid="acd-handloans-view" style={{ marginBottom: open ? 10 : 0 }} onClick={() => setOpen((o) => !o)}>{open ? 'Hide' : 'View'}</button>
      {open && <PersonInOut ledger={data.ledger || []} />}
    </section>
  );
}
