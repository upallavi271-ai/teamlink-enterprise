// ---------------------------------------------------------------------------
// AtsDataTools — the Import / Export buttons every ATS screen carries next to
// its primary button. SEPARATE BUTTONS, not a dropdown (user, 2026-10-03:
// "import, export buttons, dropdown laaga kaakunda, separate buttons ivvu —
// employees ki easy ga, clear ga ardham avvali").
//
//   <AtsDataTools
//     module="requirements"                 // the export (routes/atsIo.js EXPORTS)
//     body={() => ({ params, view, ids })}  // the screen's state at click time
//     kinds={['requirements']}              // import kinds; [] = Export only
//     onImported={load}
//   />
//
// [⬆ Import]          the 3-step import (Download template is step 1 inside it);
//                      BDE: "Import (needs approval)" — an Admin / Manager approves
// [⬆ Upload resumes]  Candidates
// [⬇ Template]        the sample sheet for this screen's import (headers + example rows, no real data): for EVERYBODY
// [⬇ Export]          two plain questions — which rows, which file — then Download
// [History]           undo an import within 24 h, approvals, big exports
//
// Nothing is decided here. /api/ats-io/access says what this login gets, and
// every request is checked again on the server (role scope, sensitive
// columns, background exports over 10,000 rows).
//
// THE BUTTONS ARE NEVER HIDDEN (founder, 2026-10-23: "import & export buttons in every module, for each and every person, with the
// template download"). A role that may not use one sees it greyed, and pressing it says in plain words why and whom to ask. The rules
// themselves (own data only, no client data for a recruiter, the agreement register, approval of a BDE's import) are unchanged.
// ---------------------------------------------------------------------------
import { useEffect, useState } from 'react';
import api from '../api';
import { t as tr } from '../i18n.jsx'; // Telugu / Hindi when chosen (ATS wave 2 Z, 13.06)
import { useAuth } from '../context/AuthContext.jsx';
import AtsImportDialog from './AtsImportDialog.jsx';
import { Modal } from './proto.jsx';
import AtsIoHistory from './AtsIoHistory.jsx';
import ResumeUploadDialog from './ResumeUploadDialog.jsx';
import DateFixDialog from './DateFixDialog.jsx';
import './AtsDataTools.css';

// One /access call per login per page load.
const accessCache = new Map();
export function useAtsIoAccess() {
  const { user } = useAuth();
  const key = user ? user.id : '';
  const [access, setAccess] = useState(() => accessCache.get(key)?.value || null);
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    let entry = accessCache.get(key);
    if (!entry) {
      entry = { promise: api.get('/ats-io/access').then((r) => { entry.value = r.data; return r.data; }) };
      entry.promise.catch(() => accessCache.delete(key));
      accessCache.set(key, entry);
    }
    entry.promise.then((a) => { if (live) setAccess(a); }).catch(() => { if (live) setAccess({ exports: {}, imports: {}, kinds: {} }); });
    return () => { live = false; };
  }, [key]);
  return access;
}

function saveBlob(res, fallback) {
  const cd = res.headers?.['content-disposition'] || '';
  const m = /filename="?([^";]+)"?/.exec(cd);
  const name = (m && m[1]) || fallback;
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href; a.download = name; document.body.appendChild(a); a.click();
  a.remove(); setTimeout(() => URL.revokeObjectURL(href), 2000);
  return name;
}
async function jsonOfBlob(data) {
  if (data instanceof Blob) { try { return JSON.parse(await data.text()); } catch { return {}; } }
  return data || {};
}

const FORMAT_LABEL = { xlsx: 'Excel', csv: 'CSV', pdf: 'PDF' };

// The export itself: the server's file, or (big exports) a "being prepared" note.
export async function runAtsExport(module, payload, format) {
  const res = await api.post(`/ats-io/export/${module}`, JSON.stringify(payload || {}), {
    params: { format }, responseType: 'blob', headers: { 'Content-Type': 'text/plain' }, validateStatus: (s) => s < 300,
  });
  if (res.status === 202) {
    const info = await jsonOfBlob(res.data);
    return { background: true, text: info.message || 'The export is being prepared in the background.' };
  }
  const name = saveBlob(res, `export.${format}`);
  const rows = res.headers?.['x-export-rows'];
  return { background: false, text: `Downloaded ${name}${rows ? ` — ${Number(rows).toLocaleString('en-IN')} row(s)` : ''}.` };
}

const FORMAT_HINT = { xlsx: 'Best for most work', csv: 'Plain text, for other tools', pdf: 'To print or share' };

// WHICH COLUMNS (founder 2026-12-08: "ey screen lo ayina, naaku kaavalsina fields tho ney export cheskovali"): the columns a person
// unticks are remembered per screen in this browser, so the next export of that screen gives the same fields.
const hideKey = (module) => `atsio-hide:${module}`;
function readHidden(module) {
  try { const v = JSON.parse(localStorage.getItem(hideKey(module)) || '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
}
function saveHidden(module, list) {
  try { if (list.length) localStorage.setItem(hideKey(module), JSON.stringify(list)); else localStorage.removeItem(hideKey(module)); } catch { /* private mode */ }
}

export default function AtsDataTools({
  module, body, params, kinds = [], onImported, formats = ['xlsx', 'csv', 'pdf'],
  // historyInExport: History opens from inside the Export dialog instead of
  // its own header button (keeps a header at 3 small buttons). Ignored when
  // this login cannot export — then the History button stays.
  historyInExport = false,
  // only: draw just some of the buttons ('import' | 'export' | 'template' | 'history'); the dialogs of the others stay available (the page header shows Import and puts the rest under More).
  only = null,
  // label / exportLabel kept for older callers; the buttons say what they do.
  label, exportLabel, // eslint-disable-line no-unused-vars
}) {
  const access = useAtsIoAccess();
  const want = (k) => !only || only.includes(k);
  const [dialog, setDialog] = useState(null); // 'import' | 'request' | 'resumes' | 'export' | 'history' | 'datefix'
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [scope, setScope] = useState('view');
  const [format, setFormat] = useState(formats[0]);
  const [hidden, setHidden] = useState(() => readHidden(module)); // column names left out of the file
  const [cols, setCols] = useState(null); // [{ name, pdf }] once "Choose columns" is opened
  const [colsOpen, setColsOpen] = useState(false);
  const [colsBusy, setColsBusy] = useState(false);

  if (!access) return null;
  const modes = access.importModes || {};
  const roleWords = String((access.viewer && access.viewer.role) || 'login').toLowerCase().replace(/_/g, ' ');
  const mayExport = !!(access.exports || {})[module];
  const allKinds = module === 'candidates' && !kinds.includes('resumes') ? [...kinds, 'resumes'] : kinds;
  const importKinds = allKinds.filter((k) => k !== 'resumes' && (modes[k] || (access.imports || {})[k]));
  const directKinds = importKinds.filter((k) => (modes[k] || 'direct') === 'direct');
  const requestKinds = importKinds.filter((k) => modes[k] === 'request');
  const mayResumes = allKinds.includes('resumes') && modes.resumes === 'direct';
  const labels = Object.fromEntries(Object.entries(access.kinds || {}).map(([k, v]) => [k, v.label]));
  const approver = !!(access.viewer && access.viewer.approver);
  // "Fix came-on dates from a sheet" (Admin / Manager / TL): inside Import on the Candidates screen
  const mayFixDates = module === 'candidates' && !!(access.viewer && access.viewer.fixDates);
  const templateKinds = allKinds.filter((k) => k !== 'resumes');
  const kindWords = allKinds.filter((k) => k !== 'resumes').map((k) => (labels[k] || k).toLowerCase()).join(' / ');
  const whyNoImport = !allKinds.length
    ? 'There is nothing to import on this screen: its numbers are made by TeamLink.'
    : `A ${roleWords} cannot import ${kindWords || 'here'}. Ask an Admin or Manager to import for you: press Template, fill the sheet and hand it over.`;
  const whyNoExport = `A ${roleWords} cannot export this screen (it holds data that is not for this role). Ask an Admin if you need it.`;
  const off = (why) => { setMsg({ ok: false, text: why }); };
  async function downloadTemplate(kind) {
    setBusy(true); setMsg(null);
    try {
      const res = await api.get(`/ats-io/import/${kind}/template`, { responseType: 'blob' });
      const name = saveBlob(res, `teamlink-${kind}-import-template.xlsx`);
      setDialog(null);
      setMsg({ ok: true, text: `Downloaded ${name}. Fill it and press Import.` });
    } catch (err) {
      const info = await jsonOfBlob(err?.response?.data);
      setMsg({ ok: false, text: info.error || 'The template could not be downloaded.' });
    } finally { setBusy(false); }
  }

  async function runExport() {
    setBusy(true); setMsg(null);
    try {
      // `body` may be async (the paged lists ask the server for the ids of the whole filtered list).
      const state = (typeof body === 'function' ? await body() : body) || (params ? { params } : {});
      const hide = cols ? hidden.filter((h) => cols.some((c) => c.name === h)) : hidden;
      const out = await runAtsExport(module, { ...state, scope, ...(hide.length ? { hide } : {}) }, format);
      setDialog(null);
      setMsg({ ok: true, text: out.text, background: out.background });
    } catch (err) {
      const info = await jsonOfBlob(err?.response?.data);
      setMsg({ ok: false, text: info.error || 'The export could not be produced.' });
    } finally { setBusy(false); }
  }

  // "Choose columns": the columns this login may export from this screen (the server's list, the same the file uses).
  async function openColumns() {
    setColsOpen(true);
    if (cols) return;
    setColsBusy(true);
    try {
      const state = (typeof body === 'function' ? await body() : body) || (params ? { params } : {});
      const { ids, ...light } = state; // eslint-disable-line no-unused-vars
      const res = await api.post(`/ats-io/export-columns/${module}`, JSON.stringify({ ...light, scope }), { headers: { 'Content-Type': 'text/plain' } });
      setCols(Array.isArray(res.data?.columns) ? res.data.columns : []);
    } catch {
      setCols([]);
      setMsg({ ok: false, text: 'The list of columns could not be loaded. The file will have every column.' });
    } finally { setColsBusy(false); }
  }
  const setHide = (list) => { setHidden(list); saveHidden(module, list); };
  const toggleCol = (name) => setHide(hidden.includes(name) ? hidden.filter((h) => h !== name) : [...hidden, name]);
  const shownCols = cols ? cols.filter((c) => format !== 'pdf' || c.pdf) : null;
  const pickedN = shownCols ? shownCols.filter((c) => !hidden.includes(c.name)).length : null;
  const noneTicked = shownCols && shownCols.length > 0 && pickedN === 0;
  const colsSummary = shownCols
    ? (pickedN === shownCols.length ? `All ${shownCols.length} columns` : `${pickedN} of ${shownCols.length} columns`)
    : (hidden.length ? `Your last choice (${hidden.length} column${hidden.length === 1 ? '' : 's'} left out)` : 'All columns');

  const importKindsForDialog = dialog === 'request' ? requestKinds : directKinds;
  // Resume files are the first choice INSIDE Import (2026-10-03: the header
  // keeps 3 small buttons). Without resume rights Import opens as before.
  const openImport = (target) => setDialog(mayResumes ? `pick:${target}` : target);
  return (
    <div className="atsio">
      {want('import') && directKinds.length > 0 && (
        <button type="button" className="btn btn-sm" onClick={() => openImport('import')} title={mayResumes ? 'Bulk upload (Excel list) or upload resume files' : 'Add many records at once from an Excel file'}>
          <span aria-hidden="true">⬆</span> {tr('Import')}
        </button>
      )}
      {want('import') && requestKinds.length > 0 && (
        <button type="button" className="btn btn-sm" onClick={() => (directKinds.length ? setDialog('request') : openImport('request'))} title="Upload an Excel file — an Admin or Manager approves it before it is added">
          <span aria-hidden="true">⬆</span> {tr('Import (needs approval)')}
        </button>
      )}
      {want('import') && mayResumes && !directKinds.length && !requestKinds.length && (
        <button type="button" className="btn btn-sm" onClick={() => setDialog('resumes')} title="Upload resume files (PDF / DOCX)">
          <span aria-hidden="true">⬆</span> {tr('Import')}
        </button>
      )}
      {want('import') && !directKinds.length && !requestKinds.length && !mayResumes && (
        <button type="button" className="btn btn-sm atsio-off" aria-disabled="true" onClick={() => off(whyNoImport)} title={whyNoImport}>
          <span aria-hidden="true">⬆</span> {tr('Import')}
        </button>
      )}
      {want('export') && mayExport && (
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => { setMsg(null); setDialog('export'); }} title="Download this list as Excel, CSV or PDF">
          <span aria-hidden="true">⬇</span> {tr(busy ? 'Exporting…' : 'Export')}
        </button>
      )}
      {want('export') && !mayExport && (
        <button type="button" className="btn btn-sm atsio-off" aria-disabled="true" onClick={() => off(whyNoExport)} title={whyNoExport}>
          <span aria-hidden="true">⬇</span> {tr('Export')}
        </button>
      )}
      {!want('template') ? null : templateKinds.length > 0 ? (
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => (templateKinds.length === 1 ? downloadTemplate(templateKinds[0]) : setDialog('template'))} title="Download the sample Excel sheet for this screen's import: column names and example rows">
          <span aria-hidden="true">⬇</span> {tr('Template')}
        </button>
      ) : (
        <button type="button" className="btn btn-sm atsio-off" aria-disabled="true" onClick={() => off('There is no template here: nothing is imported on this screen.')} title="Nothing is imported on this screen, so there is no template.">
          <span aria-hidden="true">⬇</span> {tr('Template')}
        </button>
      )}
      {want('history') && !(historyInExport && mayExport) && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDialog('history')} title="The files you imported: open or download them">
          {tr(approver ? 'Approvals & history' : 'Import history')}
        </button>
      )}
      {msg && dialog !== 'export' && (
        <span className={`atsio-msg ${msg.ok ? 'ok' : 'bad'}`} role="status">
          {msg.text}
          {msg.background && <button type="button" className="atsio-link" onClick={() => { setMsg(null); setDialog('history'); }}>Open</button>}
          <button type="button" className="atsio-x" aria-label="Dismiss" onClick={() => setMsg(null)}>×</button>
        </span>
      )}
      {dialog === 'export' && (
        <Modal
          title="Export"
          onClose={() => setDialog(null)}
          footer={(
            <>
              <button className="btn" onClick={() => setDialog(null)}>Cancel</button>
              <button className="btn btn-primary" disabled={busy || noneTicked} title={noneTicked ? 'Tick at least one column' : undefined} onClick={runExport}>
                {busy ? 'Preparing…' : `⬇ Download ${FORMAT_LABEL[format] || format}`}
              </button>
            </>
          )}
        >
          <div className="atsio-exp">
            <div className="atsio-q">1 · Which rows?</div>
            <div className="atsio-choices">
              <button type="button" className={`atsio-choice ${scope === 'view' ? 'on' : ''}`} aria-pressed={scope === 'view'} onClick={() => setScope('view')}>
                <b>This list</b>
                <span>Exactly what I see now — with my search and filters.</span>
              </button>
              <button type="button" className={`atsio-choice ${scope === 'all' ? 'on' : ''}`} aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
                <b>Everything I can access</b>
                <span>All records I am allowed to see, without filters.</span>
              </button>
            </div>
            <div className="atsio-q">2 · File type</div>
            <div className="atsio-choices">
              {formats.map((f) => (
                <button key={f} type="button" className={`atsio-choice small ${format === f ? 'on' : ''}`} aria-pressed={format === f} onClick={() => setFormat(f)}>
                  <b>{FORMAT_LABEL[f] || f}</b>
                  <span>{FORMAT_HINT[f] || ''}</span>
                </button>
              ))}
            </div>
            <div className="atsio-q">3 · Which columns?</div>
            <div className="atsio-cols-bar">
              <span>{colsSummary}</span>
              {!colsOpen ? (
                <button type="button" className="btn btn-sm" onClick={openColumns}>Choose columns</button>
              ) : (
                <>
                  {shownCols && shownCols.length > 0 && (
                    <>
                      <button type="button" className="atsio-link" onClick={() => setHide(hidden.filter((h) => !shownCols.some((c) => c.name === h)))}>Tick all</button>
                      <button type="button" className="atsio-link" onClick={() => setHide([...new Set([...hidden, ...shownCols.map((c) => c.name)])])}>Untick all</button>
                    </>
                  )}
                  <button type="button" className="atsio-link" onClick={() => setColsOpen(false)}>Close</button>
                </>
              )}
            </div>
            {colsOpen && (
              colsBusy ? <p className="atsio-note">Loading the columns…</p> : shownCols && shownCols.length > 0 && (
                <div className="atsio-cols">
                  {shownCols.map((c) => (
                    <label key={c.name}>
                      <input type="checkbox" checked={!hidden.includes(c.name)} onChange={() => toggleCol(c.name)} />
                      <span>{c.name}</span>
                    </label>
                  ))}
                </div>
              )
            )}
            {noneTicked && <p className="atsio-err">Tick at least one column.</p>}
            <p className="atsio-note">Very big lists (over 10,000 rows) are prepared in the background — the file then appears under History. Your column choice is remembered for this screen.</p>
            {msg && !msg.ok && <p className="atsio-err">{msg.text}</p>}
            {historyInExport && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDialog('history')} title="The files you imported: open or download them">
                {approver ? 'Approvals & history' : 'Import history'}
              </button>
            )}
          </div>
        </Modal>
      )}
      {(dialog === 'import' || dialog === 'request') && (
        <AtsImportDialog
          kinds={importKindsForDialog}
          labels={labels}
          info={access.kinds || {}}
          mode={dialog === 'request' ? 'request' : 'direct'}
          undoHours={access.undoHours || 24}
          onClose={() => setDialog(null)}
          onDone={() => { if (onImported) onImported(); }}
          onFixDates={mayFixDates ? () => setDialog('datefix') : null}
          onHistory={() => setDialog('history')}
        />
      )}
      {dialog === 'datefix' && <DateFixDialog onClose={() => setDialog(null)} onDone={() => { if (onImported) onImported(); }} />}
      {dialog && dialog.startsWith('pick:') && (
        <Modal title="Import" onClose={() => setDialog(null)} footer={<><button className="btn" onClick={() => setDialog('history')}>My imported files</button><button className="btn" onClick={() => setDialog(null)}>Cancel</button></>}>
          <div className="atsio-exp">
            <div className="atsio-q">What do you want to add?</div>
            <div className="atsio-choices">
              <button type="button" className="atsio-choice" onClick={() => setDialog(dialog.slice(5))}>
                <b>Bulk upload — Excel list</b>
                <span>Many people at once from an Excel or CSV file.</span>
              </button>
              <button type="button" className="atsio-choice" onClick={() => setDialog('resumes')}>
                <b>Upload resume — resume files</b>
                <span>PDF or Word resumes — we read the details for you.</span>
              </button>
              {mayFixDates && (
                <button type="button" className="atsio-choice" onClick={() => setDialog('datefix')}>
                  <b>Fix came-on dates from a sheet</b>
                  <span>For people already imported with today's date: a sheet with who they are and the day they really came.</span>
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
      {dialog === 'template' && (
        <Modal title="Download a template" onClose={() => setDialog(null)} footer={<button className="btn" onClick={() => setDialog(null)}>Close</button>}>
          <div className="atsio-exp">
            <div className="atsio-q">Which sheet?</div>
            <div className="atsio-choices">
              {templateKinds.map((k) => (
                <button key={k} type="button" className="atsio-choice" disabled={busy} onClick={() => downloadTemplate(k)}>
                  <b>{labels[k] || k}</b>
                  <span>{(access.kinds && access.kinds[k] && access.kinds[k].note) || 'Sample Excel sheet with the column names and example rows.'}</span>
                </button>
              ))}
            </div>
          </div>
        </Modal>
      )}
      {dialog === 'resumes' && (
        <ResumeUploadDialog onClose={() => setDialog(null)} onDone={() => { if (onImported) onImported(); }} />
      )}
      {dialog === 'history' && (
        <AtsIoHistory approver={approver} onClose={() => setDialog(null)} onChanged={() => { if (onImported) onImported(); }} />
      )}
    </div>
  );
}
