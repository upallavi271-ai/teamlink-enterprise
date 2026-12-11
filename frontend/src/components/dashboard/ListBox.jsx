import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import api from '../../api';
import Modal from '../Modal.jsx';
import MultiSelect, { csvToList } from '../ats/MultiSelect.jsx';
import { ListToolbar } from '../ui/ListPageHeader.jsx';
import { useAtsIoAccess } from '../AtsDataTools.jsx';
import './homeDrill.css';

// THE LIST BEHIND A NUMBER OF A REPORT, in the same box as a dashboard number's (HomeDrill.jsx): on the spot, with search, filters, Excel and CSV
// (founder 2026-12-11: "dashboard lo ivi yela display avuthunnayo, reports lo kuda dheni meeda click chesthe ala display avvali", never further down the page).
// details = { head: [...], rows: [{ key, cells: [text | { text, to, small, pill }] }] }
const PAGE = 50;
const FILTERS = ['Client', 'Requirement', 'Recruiter', 'BDE', 'Status'];
const TONE = [[/reject|not interested|did not|dropped|left/i, 'bad'], [/wait|hold|not yet|process/i, 'wait'], [/select|join|interested|signed|replied/i, 'ok']];
const toneOf = (v) => (TONE.find(([re]) => re.test(v || '')) || [])[1] || '';
const fmt = (v) => Number(v || 0).toLocaleString('en-IN');
const textOf = (v) => String((v && typeof v === 'object' ? v.text : v) ?? '');
const fullOf = (v) => (v && typeof v === 'object' && v.small ? `${v.text} (${v.small})` : textOf(v));
export const pill = (v) => (v ? { text: v, pill: true } : '');
const dayOf = (v) => new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
// candidates of a report: iv = their interviews (the day and what came of it), note = the last note too
export const candDetails = (list, { iv = false, note = false } = {}) => ({
  head: ['Candidate', 'Requirement', 'Client', 'Recruiter', 'Status', ...(iv ? ['Interview date'] : []), ...(note ? ['Last note'] : [])],
  rows: list.map((x) => ({ key: x.id, cells: [{ text: x.name, to: `/candidates/${x.candidateId}` }, x.job, x.client, x.by, pill(iv ? x.iv : x.step), ...(iv ? [x.at ? dayOf(x.at) : ''] : []), ...(note ? [x.note] : [])] })),
});

function Cell({ v, onClose }) {
  if (v === null || v === undefined || v === '') return <span className="cell-muted">—</span>;
  if (typeof v !== 'object') return v;
  return (
    <>
      {v.to ? <Link className="hd-name" to={v.to} onClick={onClose}>{v.text}</Link> : v.pill ? <span className={`rp-pill ${toneOf(v.text)}`}>{v.text}</span> : <b className="hd-name">{v.text}</b>}
      {v.small ? <div className="hd-sub">{v.small}</div> : null}
    </>
  );
}

// a box over the page, in the dashboard's own look
export function Popup({ title, note = '', onClose, children }) {
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  });
  return createPortal(<Modal title={title} note={note} size="xwide" onClose={onClose} bodyStyle={{ maxHeight: '74vh', overflow: 'auto', padding: 0 }}>{children}</Modal>, document.body);
}

// Excel / CSV of the rows on the screen; only for a login that may download a dashboard list (the server checks again)
export function ExportButtons({ title, head, rows }) {
  const access = useAtsIoAccess();
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  if (!access || !(access.exports || {}).dashboard) return null;
  const save = async (format) => {
    setBusy(format); setMsg('');
    try {
      const res = await api.post('/dashboard/ats/home/report-file', { format, title, headers: head, rows: rows.map((r) => r.cells.map(fullOf)) }, { responseType: 'blob' });
      const m = /filename="?([^";]+)"?/.exec(res.headers?.['content-disposition'] || '');
      const a = document.createElement('a');
      a.href = window.URL.createObjectURL(res.data); a.download = (m && m[1]) || `report.${format}`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => window.URL.revokeObjectURL(a.href), 2000);
    } catch (e) {
      let text = 'The file could not be made. Try again.';
      try { const j = JSON.parse(await e.response.data.text()); if (j.error) text = j.error; } catch { /* keep the plain message */ }
      setMsg(text);
    } finally { setBusy(''); }
  };
  return (
    <span className="hd-export">
      {msg && <span className="hd-msg bad" role="status">{msg}</span>}
      {[['xlsx', 'Excel'], ['csv', 'CSV']].map(([f, l]) => <button key={f} type="button" className="btn btn-sm" disabled={!!busy || !rows.length} onClick={() => save(f)} title={`Download this list as ${l}`}><span aria-hidden="true">⬇</span> {busy === f ? 'Preparing…' : l}</button>)}
    </span>
  );
}

// lines = what the team lead typed, when there are no names; children = anything more under the list
export default function ListBox({ title, details, lines = [], none = 'Nothing in these days.', onClose, children = null }) {
  const { head, rows } = details;
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState({});
  const [page, setPage] = useState(1);
  const words = q.trim().toLowerCase();
  const fits = (r, skip) => Object.entries(picked).every(([h, csv]) => h === skip || !csv || csvToList(csv).includes(textOf(r.cells[head.indexOf(h)])))
    && (!words || r.cells.some((v) => fullOf(v).toLowerCase().includes(words)));
  const shown = rows.filter((r) => fits(r));
  const facets = FILTERS.filter((h) => head.includes(h) && new Set(rows.map((r) => textOf(r.cells[head.indexOf(h)])).filter(Boolean)).size > 1);
  const optionsOf = (h) => {
    const m = new Map();
    rows.filter((r) => fits(r, h)).forEach((r) => { const t = textOf(r.cells[head.indexOf(h)]); if (t) m.set(t, (m.get(t) || 0) + 1); });
    return [...m].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, label: value, count }));
  };
  const pick = (h, v) => { setPicked((p) => ({ ...p, [h]: v })); setPage(1); };
  const chips = Object.entries(picked).filter(([, v]) => v).map(([h, v]) => ({ key: h, label: h, value: csvToList(v).join(', '), onRemove: () => pick(h, '') }));
  const clear = () => { setPicked({}); setQ(''); setPage(1); };
  const narrowed = !!words || chips.length > 0;
  const at = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE)));
  const onPage = shown.slice((at - 1) * PAGE, at * PAGE);
  return (
    <Popup title={title} note={rows.length ? (narrowed ? `${fmt(shown.length)} of ${fmt(rows.length)}` : `${fmt(rows.length)} in total`) : ''} onClose={onClose}>
      <div className="hd rp-list">
        {rows.length > 0 && (
          <div className="hd-bar">
            <ListToolbar
              search={q}
              onSearch={(v) => { setQ(v); setPage(1); }}
              placeholder={head.includes('Candidate') ? 'Search name, requirement, client…' : 'Search…'}
              searchWidth={220}
              filterCount={chips.length}
              panel={facets.length ? <>{facets.map((h) => <MultiSelect key={h} label={h} value={picked[h] || ''} onChange={(v) => pick(h, v)} options={optionsOf(h)} allLabel="All" />)}</> : null}
              chips={chips}
              onClearAll={narrowed ? clear : undefined}
              right={<ExportButtons title={title} head={head} rows={shown} />}
            />
          </div>
        )}
        {!rows.length && !lines.length && !children && <div className="hd-empty">{none}</div>}
        {!rows.length && lines.length > 0 && <ul className="rp-lines">{lines.map(([t, c], i) => <li key={i}><span>{t}</span>{c ? <b>{c}</b> : null}</li>)}</ul>}
        {rows.length > 0 && !shown.length && <div className="hd-empty">Nothing matches your search or filters. <button type="button" className="link-btn" onClick={clear}>Clear all</button></div>}
        {onPage.length > 0 && (
          <div className="hd-wrap">
            <table className="hd-tbl">
              <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>{onPage.map((r, i) => <tr key={`${r.key || ''}-${i}`}>{r.cells.map((v, y) => <td key={y}><Cell v={v} onClose={onClose} /></td>)}</tr>)}</tbody>
            </table>
          </div>
        )}
        {children && <div className="dr rp-more">{children}</div>}
        {shown.length > 0 && (
          <div className="hd-foot">
            <span>Showing {fmt((at - 1) * PAGE + 1)}–{fmt(Math.min(shown.length, at * PAGE))} of {fmt(shown.length)}</span>
            {shown.length > PAGE && (
              <span className="hd-pager">
                <button type="button" className="btn btn-sm" disabled={at <= 1} onClick={() => setPage(at - 1)}>‹ Back</button>
                <button type="button" className="btn btn-sm" disabled={at * PAGE >= shown.length} onClick={() => setPage(at + 1)}>Next ›</button>
              </span>
            )}
          </div>
        )}
      </div>
    </Popup>
  );
}
