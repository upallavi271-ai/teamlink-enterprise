// ---------------------------------------------------------------------------
// What HR writes against a flagged item on the HR audit checks, and what has been written (HR gap area 5, 2026-12-03).
// Used by the red-flag lists and by the Attrition and retention section. The server decides who may write (routes/hrAudit.js).
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useState } from 'react';
import api from '../../api';
import { ComposeModal, Field, Row, useSubmit } from '../../components/ComposeForm.jsx';

export const pretty = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');

const REASONS = ['Salary', 'Career growth', 'Manager or team', 'Work timings or workload', 'Distance or moving away', 'Studies', 'Health or family', 'Another offer', 'Performance', 'Other'];

// Which fields each kind asks for. A key starting "data." is kept with the note's extra details.
const FORMS = {
  salaryApproval: { title: 'Record the approval', file: true, fields: [{ key: 'note', label: 'Who approved it and where the approval is', type: 'textarea', required: true }, { key: 'onDate', label: 'Approval date', type: 'date' }] },
  vendorWork: { title: 'Record the work-completion proof', file: true, fields: [{ key: 'note', label: 'What shows the work was done (attendance sheet, completion mail, who checked)', type: 'textarea', required: true }, { key: 'onDate', label: 'Date checked', type: 'date' }] },
  clraReview: { title: 'Record the contract labour review', file: true, fields: [{ key: 'onDate', label: 'Reviewed on', type: 'date', required: true }, { key: 'note', label: 'What was reviewed and decided', type: 'textarea', required: true }] },
  fnfDelay: { title: 'Why the full and final is late', fields: [{ key: 'note', label: 'Reason', type: 'textarea', required: true }, { key: 'dueOn', label: 'Expected settlement date', type: 'date' }] },
  accountsClosed: { title: 'Record that the accounts are closed', file: true, fields: [{ key: 'onDate', label: 'Closed on', type: 'date', required: true }, { key: 'note', label: 'What was closed (company email, other tools, access cards)', type: 'textarea', required: true }] },
  exitInterview: {
    title: 'Exit interview',
    file: true,
    fields: [
      { key: 'onDate', label: 'Interview date', type: 'date', required: true },
      { key: 'data.mainReason', label: 'Main reason for leaving', type: 'select', options: REASONS },
      { key: 'data.wouldReturn', label: 'Would they work here again?', type: 'select', options: ['Yes', 'Maybe', 'No'] },
      { key: 'data.wouldRecommend', label: 'Would they recommend the company?', type: 'select', options: ['Yes', 'Maybe', 'No'] },
      { key: 'data.wentWell', label: 'What was good here', type: 'textarea' },
      { key: 'data.improve', label: 'What should change', type: 'textarea' },
      { key: 'note', label: 'Other notes', type: 'textarea' },
    ],
  },
  retentionAction: {
    title: 'Retention action',
    fields: [
      { key: 'title', label: 'Action', required: true },
      { key: 'data.department', label: 'Department (blank = whole company)' },
      { key: 'data.owner', label: 'Who will do it' },
      { key: 'dueOn', label: 'Due date', type: 'date', required: true },
      { key: 'status', label: 'Status', type: 'select', options: ['Open', 'Done', 'Dropped'], initial: 'Open' },
      { key: 'note', label: 'Why, and what came of it', type: 'textarea' },
    ],
  },
};

const read = (note, key) => (key.startsWith('data.') ? note?.data?.[key.slice(5)] : note?.[key]) || '';

export function NoteForm({ kind, subjectId, employeeId, who, note, onClose, onSaved }) {
  const spec = FORMS[kind];
  const [v, setV] = useState(() => Object.fromEntries(spec.fields.map((f) => [f.key, read(note, f.key) || f.initial || ''])));
  const [file, setFile] = useState(null);
  const [saved, setSaved] = useState(note ? note.id : null);
  const { busy, error, run } = useSubmit();
  async function submit() {
    const ok = await run(async () => {
      const body = { kind, subjectId, employeeId, data: { ...(note?.data || {}) } };
      spec.fields.forEach((f) => { if (f.key.startsWith('data.')) body.data[f.key.slice(5)] = v[f.key]; else body[f.key] = v[f.key]; });
      let id = saved;
      if (id) await api.put(`/hr-audit/notes/${id}`, body);
      else { id = (await api.post('/hr-audit/notes', body)).data.note.id; setSaved(id); }
      if (file) { const form = new FormData(); form.append('file', file); await api.post(`/hr-audit/notes/${id}/file`, form); }
      return true;
    });
    onSaved();
    if (ok) onClose();
  }
  return (
    <ComposeModal title={spec.title} note={who || undefined} onClose={onClose} onSubmit={submit} submitLabel="Save" busy={busy} error={error}>
      {spec.fields.map((f) => (
        <Field key={f.key} label={f.label} required={f.required}>
          {f.type === 'textarea' ? <textarea rows={3} value={v[f.key]} onChange={(e) => setV((x) => ({ ...x, [f.key]: e.target.value }))} />
            : f.type === 'select' ? (
              <select value={v[f.key]} onChange={(e) => setV((x) => ({ ...x, [f.key]: e.target.value }))}>
                {!f.initial && <option value="">Choose</option>}
                {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : <input type={f.type || 'text'} value={v[f.key]} onChange={(e) => setV((x) => ({ ...x, [f.key]: e.target.value }))} />}
        </Field>
      ))}
      {spec.file && (
        <Field label="Attach the paper (PDF or picture, up to 5 MB)" hint={note?.hasFile ? `Now attached: ${note.fileName}. A new file replaces it.` : 'Optional'}>
          <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files[0] || null)} />
        </Field>
      )}
    </ComposeModal>
  );
}

export async function openNoteFile(note) {
  const res = await api.get(`/hr-audit/notes/${note.id}/file`, { responseType: 'blob' });
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url; a.download = note.fileName || 'file'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// The notes already written for one list, newest first, with the attached paper and (HR) a remove button.
export function NotesOnRecord({ kind, canWrite, version, onChanged }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    api.get('/hr-audit/notes', { params: { kind } }).then((r) => setRows(r.data.notes)).catch((e) => setError(e.response?.data?.error || 'The notes could not be loaded.'));
  }, [kind]);
  useEffect(() => { load(); }, [load, version]);
  if (error) return <div className="error-text">{error}</div>;
  if (!rows) return <div className="small-muted">Loading…</div>;
  if (!rows.length) return <div className="small-muted">Nothing has been recorded yet.</div>;
  async function remove(n) {
    if (!window.confirm('Remove this note? The item will show on the list again.')) return;
    try { await api.delete(`/hr-audit/notes/${n.id}`); load(); onChanged(); } catch (e) { setError(e.response?.data?.error || 'It could not be removed.'); }
  }
  return (
    <div className="tbl-wrap tbl-fit">
      <table>
        <thead><tr><th>Recorded</th><th>Note</th><th>Date</th><th>Paper</th>{canWrite && <th />}</tr></thead>
        <tbody>
          {rows.map((n) => (
            <tr key={n.id}>
              <td>{pretty(n.createdAt)}<span className="cp-sub">{n.createdByName}</span></td>
              <td className="cp-wide">{n.note || n.title || '—'}</td>
              <td>{pretty(n.onDate || n.dueOn) || '—'}</td>
              <td>{n.hasFile ? <button type="button" className="cp-link" onClick={() => openNoteFile(n).catch(() => setError('The file could not be opened.'))}>{n.fileName}</button> : '—'}</td>
              {canWrite && <td><button type="button" className="btn btn-sm" onClick={() => remove(n)}>Remove</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The numbers the lists compare against.
export function LimitsForm({ context, onClose, onSaved }) {
  const [v, setV] = useState(() => ({ ...context.limits }));
  // The minimum wage that one check compares salaries with. It is kept with the compliance settings and typed here (2026-12-04),
  // because the screen it used to be typed on is no longer on the page. null = not read yet, and then it is not saved.
  const [wage, setWage] = useState(null);
  const [wageWas, setWageWas] = useState(null);
  useEffect(() => {
    api.get('/compliance/settings').then((r) => { const w = String(r.data.settings.minWageMonthly || ''); setWage(w); setWageWas(w); }).catch(() => {});
  }, []);
  const { busy, error, run } = useSubmit();
  async function submit() {
    const ok = await run(async () => {
      await api.put('/hr-audit/limits', v);
      if (wage !== wageWas) await api.put('/compliance/settings', { minWageMonthly: wage });
      return true;
    });
    if (ok) { onSaved(); onClose(); }
  }
  const keys = Object.keys(context.defaults);
  return (
    <ComposeModal title="Limits the lists use" note="Changing a number only changes which people the lists show." onClose={onClose} onSubmit={submit} submitLabel="Save" busy={busy} error={error}>
      {keys.map((k, i) => (i % 2 ? null : (
        <Row key={k}>
          {[k, keys[i + 1]].filter(Boolean).map((key) => (
            <Field key={key} label={context.bounds[key][2]} hint={`Normal: ${context.defaults[key]}`}>
              <input type="number" min={context.bounds[key][0]} max={context.bounds[key][1]} value={v[key]} onChange={(e) => setV((x) => ({ ...x, [key]: e.target.value }))} />
            </Field>
          ))}
        </Row>
      )))}
      {wage !== null && (
        <Field label="Minimum monthly wage, in rupees" hint="For the check that lists salaried people paid below it. Leave blank for none.">
          <input type="number" min="0" value={wage} onChange={(e) => setWage(e.target.value)} />
        </Field>
      )}
    </ComposeModal>
  );
}
