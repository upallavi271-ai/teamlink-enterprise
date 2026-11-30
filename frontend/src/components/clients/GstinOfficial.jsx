import { useEffect, useRef, useState } from 'react';
import api from '../../api';

// ---------------------------------------------------------------------------
// Under the GSTIN box on the client form (founder 2026-11-30: "gstin numbers enter cheyyaganey, vaalla official names raavali"): once
// 15 characters are typed, the server asks GST (utils/gstLookup.js) for the official (legal) name, trade name, address and status.
// An empty "Legal company name" (and State) is filled by itself; a different one already typed is never overwritten - "Use this
// name" swaps it. Without the GST lookup service connected, the state still comes from the number.
// ---------------------------------------------------------------------------
export default function GstinOfficial({ gst, legalName, state, billingSameAsAddress, billingAddress, onFill, disabled = false }) {
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef('');
  const g = String(gst || '').toUpperCase().replace(/\s+/g, '');

  useEffect(() => {
    if (g.length !== 15 || disabled) { setRes(null); return undefined; }
    if (asked.current === g) return undefined;
    let live = true;
    const t = setTimeout(() => {
      asked.current = g;
      setBusy(true);
      api.get('/clients/gstin-lookup', { params: { gstin: g } })
        .then((r) => {
          if (!live) return;
          const d = r.data || {};
          setRes(d);
          const patch = {};
          if (d.ok && d.legalName && !String(legalName || '').trim()) patch.legalName = d.legalName;
          if (d.state && !String(state || '').trim()) patch.state = d.state;
          if (Object.keys(patch).length) onFill(patch);
        })
        .catch(() => { if (live) setRes({ ok: false, error: 'Could not check this GSTIN just now.' }); })
        .finally(() => { if (live) setBusy(false); });
    }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [g, disabled]); // eslint-disable-line react-hooks/exhaustive-deps

  if (g.length !== 15) return null;
  if (busy) return <div className="small-muted" style={{ fontSize: 12, marginTop: 4 }}>Checking with GST…</div>;
  if (!res || res.invalid) return null;
  const box = { fontSize: 12, marginTop: 4, lineHeight: 1.5 };
  if (!res.ok) {
    return (
      <div className="small-muted" style={box}>
        {res.state ? `State: ${res.state} · PAN ${res.pan}. ` : ''}
        {res.error}
      </div>
    );
  }
  const same = String(legalName || '').trim().toLowerCase() === res.legalName.toLowerCase();
  const inactive = res.status && !/^active/i.test(res.status);
  return (
    <div style={box}>
      <div>
        {'Official name (GST): '}
        <b>{res.legalName}</b>
        {res.tradeName && res.tradeName.toLowerCase() !== res.legalName.toLowerCase() ? <span className="small-muted">{` · trade name ${res.tradeName}`}</span> : null}
        {res.status ? <span style={{ color: inactive ? 'var(--danger, #c0392b)' : 'var(--success, #1e8e3e)' }}>{` · ${res.status}`}</span> : null}
        {!same && !disabled && <>{' '}<button type="button" className="link-btn" onClick={() => onFill({ legalName: res.legalName })}>Use this name</button></>}
      </div>
      {res.address && (
        <div className="small-muted">
          {`Registered address: ${res.address}`}
          {!disabled && !billingSameAsAddress && String(billingAddress || '').trim() !== res.address && (
            <>{' '}<button type="button" className="link-btn" onClick={() => onFill({ billingAddress: res.address })}>Use as billing address</button></>
          )}
        </div>
      )}
      {inactive && <div style={{ color: 'var(--danger, #c0392b)' }}>This GSTIN is not active with GST. Check with the client before raising invoices.</div>}
    </div>
  );
}
