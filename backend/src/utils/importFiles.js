// ---------------------------------------------------------------------------
// THE FILES A PERSON IMPORTED (user, 2027-01-02: "evaru aithe import cheystharo valla login lo history lo em em files import chyesaru ani
// vallaki kanipinchali ... file name and download or open option undali, so that taruvatha eppudaina chudachu").
//
// Until now an import kept only the file's NAME. From this day the file itself is kept too, for every ATS import: the lists (candidates, clients,
// requirements, interviews ...), a sheet of came-on dates, follow-up sheets, call sheets, and the names of the CVs of a resume upload.
//
//   keep()       called after an import has been written. Never throws: the import is done, whatever happens here.
//   stage() / keepStaged()   for the imports whose preview and confirm are two requests: the file waits under the preview's token, and is kept
//                only when the person confirms. A preview nobody confirmed is gone after a day.
//   history()    what the login imported, newest first. An Admin / Super Admin sees everybody's, as the History window always did.
//   fileFor()    one file, for the person who imported it, the one who approved it, or an Admin / Super Admin. Anybody else: not found.
//   view()       its first rows as plain text, for "Open".
//
// An import from before this day has no file: what it wrote is made into a sheet again (utils/importRebuild.js), and is marked so.
//
// WHERE. No schema change: one AuditLog row per file (entity 'ImportFile', entityId = the file's id, field = the import batch it made), the bytes in
// utils/atsIoStore.js imports/<id>.bin - a private folder, in the nightly backup, never served as a static file.
// ---------------------------------------------------------------------------
const XLSX = require('xlsx');
const prisma = require('../db');
const store = require('./atsIoStore');
const { logAudit } = require('./audit');
const rebuild = require('./importRebuild');

const ENTITY = 'ImportFile';
const VIEW_ROWS = 500;
const VIEW_COLS = 80;
const DAY = 86400000;
const isAdminLike = (u) => !!u && ['SUPER_ADMIN', 'ADMIN'].some((r) => [u.role, u.atsRole].includes(r));
const json = (v) => { try { return JSON.parse(v || '{}') || {}; } catch { return {}; } };
// A file upload hands its name over byte by byte, so a Telugu or Hindi name arrives as "à°®..." and a quote as %22: both are put back.
function readName(n) {
  const s = String(n || '').replace(/%22|%0D|%0A/gi, ' ');
  if (!/[\u0080-\u00ff]/.test(s) || /[^\u0000-\u00ff]/.test(s)) return s;
  const back = Buffer.from(s, 'latin1').toString('utf8');
  return back.includes('\ufffd') ? s : back;
}
// a name that is safe in a list and in a download header; the words stay as the person wrote them
const cleanName = (n) => readName(n).replace(/[\u0000-\u001f\u007f"<>|]/g, ' ').replace(/[\\/]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 180) || 'sheet';
const COUNTS = ['rows', 'create', 'update', 'duplicate', 'skip', 'error'];

async function keep({
  user, data = null, files = null, filename, kind, label, batchId = null, counts = null, approvedBy = null,
}) {
  try {
    const id = store.newId('f-');
    if (data && data.length) store.writeBin('imports', `${id}.bin`, data);
    else if (Array.isArray(files) && files.length) store.writeJson('imports', id, { files });
    else return null;
    const n = {};
    COUNTS.forEach((k) => { if (counts && Number.isFinite(Number(counts[k]))) n[k] = Number(counts[k]); });
    await logAudit({
      userId: user.id, actorName: user.name || user.email, action: `Imported file kept — ${label}`, entity: ENTITY, entityId: id, field: batchId || null,
      fromValue: cleanName(filename), toValue: JSON.stringify({ kind, label, counts: n, size: data ? data.length : 0, list: !data, approvedBy }),
    });
    return id;
  } catch (e) {
    console.error('[import files] not kept:', e.message); // eslint-disable-line no-console
    return null;
  }
}

// ---- preview first, confirm later ----------------------------------------------
const stageName = (token) => `${String(token)}.bin`;
function stage(token, data, name) {
  try {
    store.sweep('import-staging', DAY);
    if (token && data && data.length) {
      store.writeBin('import-staging', stageName(token), data);
      store.writeJson('import-staging', String(token), { name: cleanName(name) });
    }
  } catch (e) { console.error('[import files] preview not held:', e.message); } // eslint-disable-line no-console
}
async function keepStaged(token, meta) {
  let data = null;
  try { data = token ? store.readBin('import-staging', stageName(token)) : null; } catch { data = null; }
  if (!data) return null;
  const id = await keep({ filename: (store.readJson('import-staging', String(token)) || {}).name, ...meta, data });
  if (id) { store.remove('import-staging', stageName(token)); store.remove('import-staging', `${token}.json`); }
  return id;
}

// ---- the history -----------------------------------------------------------------
// The rows an import left in the audit log. The ones from before this day have the file's name, not the file.
const SOURCES = [ENTITY, 'ImportBatch', 'AtsImport', 'CandidateDateFix', 'FollowUpImport'];
const OLD_LABEL = { CandidateDateFix: 'Came-on dates', FollowUpImport: 'Follow-ups' };

async function history(user, { limit = 200 } = {}) {
  const batches = require('./importBatch'); // eslint-disable-line global-require
  const take = Math.min(Math.max(Number(limit) || 200, 1), 2000);
  const all = isAdminLike(user);
  const rows = await prisma.auditLog.findMany({
    where: { entity: { in: SOURCES }, ...(all ? {} : { userId: user.id }) },
    orderBy: { createdAt: 'desc' },
    take: take * 3 + 50, // one import can leave up to three rows
  });
  const batchRow = new Map();
  const undone = new Set();
  rows.forEach((r) => {
    if (r.entity === 'ImportBatch' && json(r.toValue).kind) batchRow.set(r.entityId, r);
    if (/undone/i.test(r.action) && r.entityId) undone.add(r.entityId);
  });
  // a file somebody else sent and this login approved: the batch is theirs, the file row is the sender's
  const files = rows.filter((r) => r.entity === ENTITY);
  const have = new Set(files.map((r) => r.field).filter(Boolean));
  const lonely = [...batchRow.keys()].filter((id) => !have.has(id));
  if (!all && lonely.length) files.push(...await prisma.auditLog.findMany({ where: { entity: ENTITY, field: { in: lonely.slice(0, 500) } } }));
  // ...and a file this login sent, whose batch was made by the one who approved it
  const missing = files.map((r) => r.field).filter((id) => id && !batchRow.has(id));
  if (!all && missing.length) {
    (await prisma.auditLog.findMany({ where: { entity: 'ImportBatch', entityId: { in: missing.slice(0, 500) } } }))
      .forEach((r) => { if (json(r.toValue).kind) batchRow.set(r.entityId, r); else undone.add(r.entityId); });
  }

  const out = [];
  const seen = new Set(); // batch ids and file ids already shown
  const add = (r, { label, file, counts, batchId, fileId: id = null, size = 0, list = false }) => {
    const b = batchId ? batchRow.get(batchId) : null;
    const v = b ? batches.view(b) : null;
    const gone = !!(v && v.undone); // undone: what it added was deleted again
    const fileId = id || (batchId && !gone && rebuild.kept(batchId) ? batchId : null);
    const mayUndo = !!v && v.canUndo && (isAdminLike(user) || v.byId === user.id);
    out.push({
      key: fileId || batchId || r.id, at: r.createdAt, label, file: cleanName(file), by: r.actorName, mine: r.userId === user.id, fileId, rebuilt: !!fileId && !id, size, list,
      created: counts ? counts.create : v && v.created, updated: counts ? counts.update : v && v.updated, duplicates: counts ? counts.duplicate : null,
      errors: counts ? counts.error : null, batchId: v ? v.id : null, records: v ? v.records : 0, canUndo: mayUndo,
      undone: !!(v && v.undone) || (!!batchId && undone.has(batchId)),
    });
    if (batchId) seen.add(batchId);
    if (fileId) seen.add(fileId);
  };
  files.forEach((r) => { const i = json(r.toValue); add(r, { label: i.label, file: r.fromValue, counts: i.counts, batchId: r.field, fileId: r.entityId, size: i.size, list: i.list }); });
  rows.forEach((r) => {
    if (r.entity === ENTITY || /undone/i.test(r.action)) return;
    const i = json(r.toValue);
    if (r.entity === 'AtsImport') {
      if ((i.batchId && seen.has(i.batchId)) || (i.fileId && seen.has(i.fileId)) || !(i.file || r.entityId === 'resumes')) return;
      const b = i.batchId && batchRow.get(i.batchId);
      add(r, { label: String(r.action).replace(/^ATS import — /, '').split(':')[0], file: i.file || (b && b.fromValue) || 'Resume files', counts: i, batchId: i.batchId });
    } else if (r.entity !== 'ImportBatch') {
      if (seen.has(r.entityId) || !i.file) return;
      add(r, { label: OLD_LABEL[r.entity], file: i.file, counts: { create: i.created || 0, update: i.changed || 0 }, batchId: r.entityId });
    }
  });
  // a batch with no import row of its own (a row somebody corrected by hand)
  batchRow.forEach((r, id) => { if (!seen.has(id) && (all || r.userId === user.id)) add(r, { label: json(r.toValue).label, file: r.fromValue, counts: null, batchId: id }); });
  // call sheets and follow-up lines from before this day left no row of their own in the log
  const same = new Set(files.map((r) => `${r.userId}|${r.fromValue}`));
  (await rebuild.others(user, all)).forEach((o) => {
    if (have.has(o.id) || (/^(fl-|cl_)/.test(o.id) && same.has(`${o.userId}|${cleanName(o.file)}`) && files.some((r) => r.fromValue === cleanName(o.file) && Math.abs(r.createdAt - o.at) < 10 * 60000))) return;
    out.push({
      key: o.id, at: o.at, label: o.label, file: cleanName(o.file), by: o.by, mine: o.userId === user.id, fileId: o.removed ? null : o.id, rebuilt: !o.removed, removed: !!o.removed, size: 0, list: false,
      created: o.created, updated: 0, duplicates: null, errors: null, batchId: null, records: 0, canUndo: false, undone: false,
    });
  });
  out.sort((a, b) => new Date(b.at) - new Date(a.at));
  return { all, imports: out.slice(0, take), more: out.length > take };
}

// ---- one file ---------------------------------------------------------------------
async function fileFor(user, id) {
  const row = id ? await prisma.auditLog.findFirst({ where: { entity: ENTITY, entityId: String(id) } }) : null;
  if (!row) return rebuild.open(user, id);
  let may = row.userId === user.id || isAdminLike(user);
  if (!may && row.field) may = !!(await prisma.auditLog.findFirst({ where: { entity: 'ImportBatch', entityId: row.field, userId: user.id }, select: { id: true } }));
  if (!may) return null;
  const info = json(row.toValue);
  return {
    id: row.entityId, name: row.fromValue || 'sheet', label: info.label, at: row.createdAt, ownerId: row.userId,
    list: info.list ? (store.readJson('imports', row.entityId) || {}).files || [] : null,
    data: info.list ? null : store.readBin('imports', `${row.entityId}.bin`),
  };
}

// The first rows as text. Only what is shown is read, so a big sheet does not hold the server.
function view(file, asked) {
  if (file.list) return { name: file.name, files: file.list };
  if (file.table) {
    const t = file.table;
    return {
      name: file.name, rebuilt: true, hidden: t.hidden || 0, gone: t.gone || 0, sheets: [t.name], sheet: t.name, more: t.rows.length > VIEW_ROWS,
      rows: [t.head, ...t.rows.slice(0, VIEW_ROWS)].map((r) => r.map((v) => String(v).slice(0, 300))),
    };
  }
  const buf = file.data;
  const binary = buf.slice(0, 2).toString('latin1') === 'PK' || buf.slice(0, 4).toString('hex') === 'd0cf11e0';
  const opts = { sheetRows: VIEW_ROWS + 2, cellDates: false };
  const wb = binary ? XLSX.read(buf, { type: 'buffer', ...opts }) : XLSX.read(buf.toString('utf8').replace(/^\uFEFF/, ''), { type: 'string', raw: true, ...opts });
  const sheets = wb.SheetNames || [];
  const sheet = sheets.includes(asked) ? asked : sheets.find((n) => wb.Sheets[n] && wb.Sheets[n]['!ref']) || sheets[0];
  const ws = wb.Sheets[sheet] || {};
  const rows = ws['!ref'] ? XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: false }) : [];
  const more = !!ws['!ref'] && XLSX.utils.decode_range(ws['!ref']).e.r > VIEW_ROWS; // the heading row and the rows shown, and one more was there
  const width = Math.min(VIEW_COLS, rows.reduce((m, r) => Math.max(m, r.length), 0));
  return {
    name: file.name, sheets, sheet, more,
    rows: rows.slice(0, VIEW_ROWS + 1).map((r) => Array.from({ length: width }, (_, i) => String(r[i] ?? '').slice(0, 300))),
  };
}

// What Download gives: the file as it was, or the sheet made again from the records.
function download(file) {
  if (file.data) return { name: file.name, data: file.data };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([file.table.head, ...file.table.rows]), file.table.name);
  return { name: `${cleanName(file.name).replace(/\.(xlsx|xlsm|xls|csv|ods)$/i, '')} - records.xlsx`, data: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) };
}

module.exports = { ENTITY, download, keep, stage, keepStaged, history, fileFor, view, cleanName };
