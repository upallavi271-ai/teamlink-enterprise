import { useRef, useState } from 'react';
import api from '../../api';

// ---------------------------------------------------------------------------
// "Read from GST certificate" under the GSTIN box (founder 2026-11-30: free, no account). Upload the client's GST registration
// certificate (REG-06, PDF from the GST portal, or a scan / photo): the server reads the GSTIN, legal name, trade name and address
// (utils/gstCertificate.js). Empty boxes are filled; a box that already holds something different is never overwritten, a "Use"
// button swaps it. Nothing is saved until the form is saved.
// ---------------------------------------------------------------------------
export default function GstCertificateReader({ form, onFill, disabled = false }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  if (disabled) return null;

  async function pick(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setErr(''); setRes(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await api.post('/clients/gst-certificate', fd);
      const d = r.data || {};
      setRes(d);
      const patch = {};
      const empty = (k) => !String(form[k] || '').trim();
      if (d.gstin && empty('gst')) patch.gst = d.gstin;
      if (d.legalName && empty('legalName')) patch.legalName = d.legalName;
      if (d.state && empty('state')) patch.state = d.state;
      if (d.pan && empty('pan')) patch.pan = d.pan;
      if (Object.keys(patch).length) onFill(patch);
    } catch (ex) {
      setErr((ex.response && ex.response.data && ex.response.data.error) || 'The certificate could not be read.');
    }
    setBusy(false);
  }

  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const swap = (k, v, label) => (!same(form[k], v) ? <>{' '}<button type="button" className="link-btn" onClick={() => onFill({ [k]: v })}>{label}</button></> : null);
  return (
    <div style={{ fontSize: 12, marginTop: 6 }}>
      <input ref={input} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" style={{ display: 'none' }} onChange={pick} />
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => input.current && input.current.click()} title="Upload the client's GST registration certificate (REG-06). The GSTIN and the official name are read from it. Free, no account needed.">
        {busy ? 'Reading the certificate…' : 'Read from GST certificate'}
      </button>
      {err && <div className="error-text" style={{ marginTop: 4 }}>{err}</div>}
      {res && res.ok && (
        <div style={{ marginTop: 6, lineHeight: 1.55 }}>
          <div className="small-muted">{`From the certificate${res.how && res.how.includes('ocr') ? ' (scanned copy, check the spelling)' : ''}:`}</div>
          {res.gstin && <div>{'GSTIN: '}<b>{res.gstin}</b>{swap('gst', res.gstin, 'Use')}</div>}
          {res.legalName && <div>{'Legal name: '}<b>{res.legalName}</b>{swap('legalName', res.legalName, 'Use this name')}</div>}
          {res.tradeName && <div className="small-muted">{`Trade name: ${res.tradeName}`}</div>}
          {res.constitution && <div className="small-muted">{`Constitution: ${res.constitution}`}</div>}
          {res.address && <div className="small-muted">{`Principal place of business: ${res.address}`}{!form.billingSameAsAddress ? swap('billingAddress', res.address, 'Use as billing address') : null}</div>}
          {res.otherGstins && res.otherGstins.length > 0 && <div className="small-muted">{`Other GSTINs in the file: ${res.otherGstins.join(', ')}`}</div>}
        </div>
      )}
    </div>
  );
}
