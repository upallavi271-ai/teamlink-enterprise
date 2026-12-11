// PROFIT / LOSS - ONE RULE, FIXED BY THE FOUNDER (2026-12-11, "idi fix, eppudu change cheyaku"):
//   the invoice amount generated for the period (net receivable: after GST, less the TDS clients cut)
//   minus what was really spent in that period (every expense paid in it).
// No screen filter changes it, on Office & Expenses or on Invoices. Do not change this rule unless the founder asks.
import { useEffect, useState } from 'react';
import api from '../../api';

export default function usePnl(from, to) {
  const key = `tl_pnl_rule_${from || 'all'}_${to || ''}`;
  const [state, setState] = useState({ p: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    // Working it out takes long on the live server: the last figure seen for this period shows at once while it is worked again.
    let last = null;
    try { last = JSON.parse(localStorage.getItem(key)); } catch { /* none kept */ }
    setState({ p: last, old: !!last });
    const params = from ? { period: `C:${from}:${to}`, from, to, dateBy: 'paid' } : { period: 'all' };
    api.get('/office-expenses/overview', { params })
      .then((r) => {
        if (!alive) return;
        const o = r.data.recon.outward;
        const got = (o.value || 0) - (o.clientTds || 0);
        const next = { got, costs: r.data.kpi.paid, result: got - r.data.kpi.paid };
        setState({ p: next });
        try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* not kept */ }
      })
      .catch((e) => { if (alive) setState({ p: last, failed: e.response?.status !== 403, old: !!last, hide: e.response?.status === 403 }); });
    return () => { alive = false; };
  }, [from, to, key, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
