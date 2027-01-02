// ---------------------------------------------------------------------------
// The History button (spec 2026-10-03 §B; "Approvals & history" for approvers):
//   Imports   every file this person imported, newest first, with no end date: Open (its rows, here) and Download
//             (user, 2027-01-02); "Undo" within 24 h (refused by the server when a record changed since)
//   Requests  import requests (BDE → Admin / Manager approves); approvers
//             approve or reject here, requesters see where theirs stand
//   Exports   big exports prepared in the background — download here
// ---------------------------------------------------------------------------
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api';
import { Modal } from './proto.jsx';

const when = (v) => (v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const whenYear = (v) => (v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const resultOf = (b) => [[b.created, 'new'], [b.updated, 'updated'], [b.duplicates, 'duplicate'], [b.errors, 'error']]
  .filter(([n], i) => (i === 0 ? n !== null && n !== undefined : Number(n) > 0)).map(([n, l]) => `${Number(n).toLocaleString('en-IN')} ${l}`).join(' · ');
const ACTION = { create: 'Added', update: 'Updated', duplicate: 'Duplicate', skip: 'Left out', error: 'Error' };

// One imported file, opened here: its rows as they were in the sheet (a resume upload: its files).
function FileView({ row, onBack, onDownload, busy }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  function open(sheet) {
    setErr('');
    api.get(`/ats-io/import/files/${row.fileId}/view`, { params: sheet ? { sheet } : {} })
      .then((r) => setD(r.data)).catch((e) => setErr(e.response?.data?.error || 'The file could not be opened.'));
  }
  useEffect(() => { open(); }, [row.fileId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [head, ...rows] = (d && d.rows) || [];
  return (
    <div>
      <div className="atsio-filebar">
        <button type="button" className="btn btn-sm" onClick={onBack}>‹ Back</button>
        <b>{row.file}</b>
        <span className="small-muted">{`${row.label} · ${whenYear(row.at)}`}</span>
        {!row.list && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onDownload(row)}>Download</button>}
      </div>
      {err && <div className="notice red"><span>{err}</span></div>}
      {!d && !err && <div className="small-muted">Opening…</div>}
      {d && d.sheets && d.sheets.length > 1 && (
        <div className="atsio-sheets">
          {d.sheets.map((n) => <button key={n} type="button" className={`atsio-fmt${n === d.sheet ? ' on' : ''}`} aria-pressed={n === d.sheet} onClick={() => open(n)}>{n}</button>)}
        </div>
      )}
      {d && d.rebuilt && (
        <div className="small-muted" style={{ marginBottom: 6 }}>
          {['Original file was not saved. These are its records, as they are today.', d.hidden > 0 && `${d.hidden} not in your area now.`, d.gone > 0 && `${d.gone} deleted.`].filter(Boolean).join(' ')}
        </div>
      )}
      {d && d.rows && (rows.length === 0 && !head ? <div className="small-muted">This sheet is empty.</div> : (
        <div className="atsio-sheet"><table>
          <thead><tr>{(head || []).map((h, i) => <th key={i}>{h}</th>)}</tr></thead>{/* eslint-disable-line react/no-array-index-key */}
          <tbody>{rows.map((r, n) => <tr key={n}>{r.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody>{/* eslint-disable-line react/no-array-index-key */}
        </table></div>
      ))}
      {d && d.more && <div className="small-muted" style={{ marginTop: 6 }}>{`First ${rows.length} rows. Download for all.`}</div>}
      {d && d.files && (
        <div className="atsio-sheet"><table>
          <thead><tr><th>File</th><th>Result</th><th /></tr></thead>
          <tbody>{d.files.map((f, i) => (
            <tr key={`${f.file}-${i}`}>{/* eslint-disable-line react/no-array-index-key */}
              <td>{f.file}</td><td>{ACTION[f.action] || f.action}</td>
              <td>{f.candidateId && <Link className="atsio-file" to={`/candidates/${f.candidateId}`}>Profile</Link>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

function saveBlob(res, fallback) {
  const cd = res.headers?.['content-disposition'] || '';
  const m = /filename="?([^";]+)"?/.exec(cd);
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href; a.download = (m && m[1]) || fallback; document.body.appendChild(a); a.click();
  a.remove(); setTimeout(() => URL.revokeObjectURL(href), 2000);
}

export default function AtsIoHistory({ approver = false, onClose, onChanged }) {
  const [tab, setTab] = useState('imports');
  const [data, setData] = useState({ history: null, requests: null, exports: null });
  const [limit, setLimit] = useState(200);
  const [find, setFind] = useState('');
  const [openRow, setOpenRow] = useState(null); // the imported file shown in this window
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState('');

  function load() {
    Promise.all([
      api.get('/ats-io/import/history', { params: { limit } }).then((r) => r.data).catch(() => ({ imports: [] })),
      api.get('/ats-io/import/requests').then((r) => r.data.requests).catch(() => []),
      api.get('/ats-io/export-files').then((r) => r.data.exports).catch(() => []),
    ]).then(([history, requests, exports]) => setData({ history, requests, exports }));
  }
  useEffect(load, [limit]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(key, fn, okText) {
    setBusy(key); setMsg(null);
    try { const r = await fn(); setMsg({ ok: true, text: okText(r) }); load(); if (onChanged) onChanged(); } catch (e) {
      let d = e.response?.data || {};
      if (d instanceof Blob) { try { d = JSON.parse(await d.text()); } catch { d = {}; } } // a download that was refused
      setMsg({ ok: false, text: `${d.error || 'That did not work.'}${d.changed ? ` (${d.changed.slice(0, 3).map((c) => `${c.name || c.model}: ${c.why}`).join('; ')})` : ''}` });
    } finally { setBusy(''); }
  }
  const undo = (b) => {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Undo the import "${b.file || b.label}" (${b.records} record(s))? Created records are removed and updated ones go back to how they were.`)) return;
    act(`u-${b.batchId}`, () => api.post(`/ats-io/import/batches/${b.batchId}/undo`), (r) => r.data.message);
  };
  const getFile = (b) => act(`f-${b.fileId}`, async () => {
    const res = await api.get(`/ats-io/import/files/${b.fileId}`, { responseType: 'blob' });
    const name = b.rebuilt ? `${b.file.replace(/\.(xlsx|xlsm|xls|csv|ods)$/i, '')} - records.xlsx` : b.file; // the name as the person wrote it
    saveBlob({ data: res.data }, name);
  }, () => `Downloaded ${b.file}.`);
  const approve = (q) => act(`a-${q.id}`, () => api.post(`/ats-io/import/requests/${q.id}/approve`, {}), (r) => `Approved — ${r.data.totals.create} created, ${r.data.totals.update} updated.`);
  const reject = (q) => {
    // eslint-disable-next-line no-alert
    const reason = window.prompt('Why is this import rejected? (the requester is told)');
    if (!reason) return;
    act(`r-${q.id}`, () => api.post(`/ats-io/import/requests/${q.id}/reject`, { reason }), () => 'Rejected — the requester is told.');
  };
  const download = (x) => act(`x-${x.id}`, async () => saveBlob(await api.get(`/ats-io/export-files/${x.id}`, { responseType: 'blob' }), x.filename), () => `Downloaded ${x.filename}.`);

  const pending = (data.requests || []).filter((q) => q.status === 'Pending').length;
  const imports = data.history ? data.history.imports : null;
  const words = find.trim().toLowerCase();
  const shown = (imports || []).filter((b) => !words || `${b.file} ${b.label} ${data.history.all ? b.by : ''}`.toLowerCase().includes(words));
  const TABS = [['imports', 'Imports'], ['requests', `Requests${pending ? ` (${pending})` : ''}`], ['exports', 'Big exports']];

  return (
    <Modal wide title={approver ? 'Imports, approvals & exports' : 'My imports & exports'} onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      <div className="atsio-dlg atsio-hist">
        <div className="tabs" role="tablist" style={{ marginBottom: 10 }}>
          {TABS.map(([k, l]) => <div key={k} role="tab" tabIndex={0} aria-selected={tab === k} className={`tab${tab === k ? ' active' : ''}`} onClick={() => { setTab(k); setOpenRow(null); }} onKeyDown={(e) => { if (e.key === 'Enter') setTab(k); }}>{l}</div>)}
        </div>
        {msg && <div className={`notice ${msg.ok ? '' : 'red'}`} style={{ marginBottom: 8 }}><span>{msg.text}</span></div>}

        {tab === 'imports' && openRow && <FileView row={openRow} busy={!!busy} onBack={() => setOpenRow(null)} onDownload={getFile} />}
        {tab === 'imports' && !openRow && (imports === null ? <div className="small-muted">Loading…</div> : imports.length === 0
          ? <div className="small-muted">No imports yet.</div> : (
            <>
              {(imports.length > 8 || find) && <input className="atsio-find" type="search" value={find} placeholder="Search file name" aria-label="Search file name" onChange={(e) => setFind(e.target.value)} />}
              <div className="tbl-wrap atsio-mine"><table>
                <thead><tr><th>When</th><th>File</th>{data.history.all && <th>By</th>}<th>Result</th><th /></tr></thead>
                <tbody>
                  {shown.map((b) => (
                    <tr key={b.key}>
                      <td style={{ whiteSpace: 'nowrap' }}>{whenYear(b.at)}</td>
                      <td>
                        {b.fileId ? <button type="button" className="atsio-file" onClick={() => setOpenRow(b)}>{b.file}</button> : b.file}
                        <div className="small-muted" style={{ fontSize: 11 }}>{b.rebuilt ? `${b.label} · from records` : b.label}</div>
                      </td>
                      {data.history.all && <td>{b.by}</td>}
                      <td>{b.undone ? <span className="small-muted">Undone</span> : resultOf(b)}</td>
                      <td>
                        <span className="atsio-acts">
                          {b.fileId && <button type="button" className="btn btn-sm" onClick={() => setOpenRow(b)}>Open</button>}
                          {b.fileId && !b.list && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => getFile(b)}>Download</button>}
                          {!b.fileId && !b.undone && <span className="small-muted">{b.removed ? 'Records removed' : 'File not kept'}</span>}
                          {b.canUndo && !b.undone && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => undo(b)}>Undo</button>}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              {shown.length === 0 && <div className="small-muted">No file with that name.</div>}
              {data.history.more && <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => setLimit(limit + 300)}>Show older</button>}
            </>
          ))}

        {tab === 'requests' && (data.requests === null ? <div className="small-muted">Loading…</div> : data.requests.length === 0
          ? <div className="small-muted">{approver ? 'No import requests.' : 'You have not sent any import for approval.'}</div> : (
            <div className="tbl-wrap"><table>
              <thead><tr><th>When</th><th>What</th><th>From</th><th>Rows</th><th>Status</th><th /></tr></thead>
              <tbody>
                {data.requests.map((q) => (
                  <tr key={q.id}>
                    <td>{when(q.requestedAt)}</td>
                    <td>{q.label}<div className="small-muted" style={{ fontSize: 11 }}>{q.file}</div></td>
                    <td>{q.requestedBy}</td>
                    <td>{q.totals ? `${q.totals.valid} valid · ${q.totals.duplicate || 0} duplicates` : ''}</td>
                    <td>{q.status}{q.decidedBy ? <div className="small-muted" style={{ fontSize: 11 }}>{`${q.decidedBy}${q.note && q.status === 'Rejected' ? ` — ${q.note}` : ''}`}</div> : null}</td>
                    <td>
                      {approver && q.status === 'Pending' && (
                        <span style={{ display: 'inline-flex', gap: 6 }}>
                          <button type="button" className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => approve(q)}>Approve</button>
                          <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => reject(q)}>Reject</button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          ))}

        {tab === 'exports' && (data.exports === null ? <div className="small-muted">Loading…</div> : data.exports.length === 0
          ? <div className="small-muted">Exports over 10,000 rows are prepared in the background and appear here (kept 7 days).</div> : (
            <div className="tbl-wrap"><table>
              <thead><tr><th>When</th><th>Export</th><th>Rows</th><th>Status</th><th /></tr></thead>
              <tbody>
                {data.exports.map((x) => (
                  <tr key={x.id}>
                    <td>{when(x.at)}</td>
                    <td>{x.title}<div className="small-muted" style={{ fontSize: 11 }}>{x.filename}</div></td>
                    <td>{Number(x.rows || 0).toLocaleString('en-IN')}</td>
                    <td>{x.status === 'ready' ? 'Ready' : x.status === 'failed' ? 'Failed' : 'Preparing…'}</td>
                    <td>{x.status === 'ready' && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => download(x)}>Download</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          ))}
      </div>
    </Modal>
  );
}
