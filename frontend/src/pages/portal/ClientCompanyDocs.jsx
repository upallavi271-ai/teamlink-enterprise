// OUR COMPANY'S PAPERS SHARED WITH THIS CLIENT (founder 2026-12-04: GST certificate, PAN, MSME ... "evarikaina share cheyyalai anukuntey"):
// the client opens or downloads them here. GET /portal/client/company-documents (routes/companyDocuments.js).
import { useEffect, useState } from 'react';
import api from '../../api';
import { fmtDate, openFile } from './portalUi.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';

const sizeOf = (n) => (n ? (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`) : '');

async function download(id, name) {
  const r = await api.get(`/portal/client/company-documents/${id}/file?download=1`, { responseType: 'blob' });
  const href = URL.createObjectURL(r.data);
  const a = document.createElement('a');
  a.href = href; a.download = name || 'document';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}

export default function ClientCompanyDocs({ onCount }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.get('/portal/client/company-documents')
      .then((r) => { const list = (r.data && r.data.rows) || []; setRows(list); if (onCount) onCount(list.length); })
      .catch((e) => setErr((e.response && e.response.data && e.response.data.error) || 'Could not load the documents.'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <div className="notice red"><span>{err}</span></div>;
  if (!rows) return <div className="small-muted">Loading…</div>;
  if (!rows.length) return <EmptyState icon="📄" title="No company documents shared yet" hint="When we share our GST certificate, PAN or other company papers with you, they show here." />;
  const open = (id) => openFile(`/portal/client/company-documents/${id}/file`).catch(() => setErr('Could not open that document.'));
  return (
    <div>
      <div className="small-muted" style={{ marginBottom: 8 }}>Our company papers, shared with you. Open or download any of them.</div>
      {rows.map((d) => (
        <div className="tlp-item" key={d.id} style={{ marginBottom: 8 }}>
          <div className="tlp-item-top">
            <div>
              <div className="tlp-item-title">{d.title}</div>
              <div className="tlp-meta">{[d.docType, d.expiryDate ? `valid till ${fmtDate(d.expiryDate)}` : null, `shared ${fmtDate(d.sharedAt)}`, d.fileSize ? sizeOf(d.fileSize) : null].filter(Boolean).join(' · ')}</div>
            </div>
            <div className="tlp-actions">
              <button type="button" className="btn btn-sm" onClick={() => open(d.id)}>Open</button>
              <button type="button" className="btn btn-sm" onClick={() => download(d.id, d.fileName).catch(() => setErr('Could not download that document.'))}>Download</button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
