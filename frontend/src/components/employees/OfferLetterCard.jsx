import { useEffect, useState } from 'react';
import api from '../../api';

// The employee's offer letter on their record, for HR: view or download. The server decides who may (others see nothing).
const FROM = {
  SIGNED: 'Signed copy (Aadhaar eSign)',
  UPLOADED: 'Copy uploaded on the record',
  RECORD: 'Made from the record as it stands now',
};
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB') : '');

// `row` = one line inside the Employee Management view window; without it, a card on the full profile.
export default function OfferLetterCard({ employeeId, refreshKey, row = false }) {
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setInfo(null); setError('');
    api.get(`/employees/${employeeId}/offer-letter`)
      .then((r) => { if (live) setInfo(r.data); })
      .catch(() => { if (live) setInfo(null); });
    return () => { live = false; };
  }, [employeeId, refreshKey]);

  if (!info) return null;

  async function open(disposition) {
    setError(''); setBusy(disposition);
    // opened inside the click, so a popup blocker lets it through
    const tab = disposition === 'inline' ? window.open('', '_blank') : null;
    try {
      const res = await api.get(`/employees/${employeeId}/offer-letter/pdf`, { params: { disposition }, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      if (tab) {
        tab.location.href = url;
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = info.fileName || 'Offer-letter.pdf';
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      if (tab) tab.close();
      setError('Could not open the offer letter.');
    } finally { setBusy(''); }
  }

  const has = info.source !== 'NONE';
  const body = (
    <>
      {has ? (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => open('inline')}>{busy === 'inline' ? 'Opening…' : 'View'}</button>
          <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => open('attachment')}>{busy === 'attachment' ? 'Preparing…' : 'Download'}</button>
          <span className="small-muted">{FROM[info.source]}{info.date ? ` · ${day(info.date)}` : ''}</span>
        </div>
      ) : <span className="small-muted">{info.why}</span>}
      <div className="small-muted" style={{ marginTop: 4 }}>
        {info.employeeCanDownload ? 'The employee can download it from My Profile.' : `Employee cannot download it yet. They see: “${info.employeeWhy}”`}
      </div>
      {error && <div className="error-text" style={{ marginTop: 4 }}>{error}</div>}
    </>
  );

  if (row) return <div className="kv"><span className="k">Offer letter</span><span>{body}</span></div>;
  return (
    <div className="card section">
      <h3>Offer Letter</h3>
      {body}
    </div>
  );
}
