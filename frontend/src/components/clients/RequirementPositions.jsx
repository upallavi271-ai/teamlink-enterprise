import { useCallback, useEffect, useState } from 'react';
import api from '../../api';

// ---------------------------------------------------------------------------
// POSITIONS inside one requirement (audit 114): e.g. 2 Assistant Professors + 1 Lab Assistant. Each has a title, a count and a CTC range, and
// tracks the people placed against it and how many joined. The requirement's headcount stays the total. Backend: routes/clientDepth.js.
// ---------------------------------------------------------------------------
const err = (e, f) => e?.response?.data?.error || f;
// WHAT IS TYPED: the salary in rupees, a MONTH or a YEAR, whichever is easier for the one typing (founder 2026-12-12: "monthly or yearly ki
// pettu, yedhi convenient ithey adhi add cheskuntaru"). Monthly is the first choice. It is always stored as the yearly amount in rupees, as
// before, so the positions saved earlier read right
const MONTHS = 12;
const monthly = (v) => String(Math.round(v / MONTHS));
export const positionRow = (p) => ({ ...(p && p.id ? { id: p.id } : {}), title: (p && p.title) || '', count: (p && p.count) || 1, per: 'month', ctcMin: p && p.ctcMin != null ? monthly(p.ctcMin) : '', ctcMax: p && p.ctcMax != null ? monthly(p.ctcMax) : '' });
const rupees = (v, per) => (v === '' || v == null ? null : Math.round(Number(v) * (per === 'year' ? 1 : MONTHS)));
export const positionsToSave = (rows) => rows.map((p) => ({ id: p.id, title: String(p.title || '').trim(), count: Number(p.count), ctcMin: rupees(p.ctcMin, p.per), ctcMax: rupees(p.ctcMax, p.per) }));
// switching a row between a month and a year turns what is typed into the other one
const turn = (v, to) => (v === '' || v == null || !Number.isFinite(Number(v)) ? v : String(Math.round(to === 'year' ? Number(v) * MONTHS : Number(v) / MONTHS)));
export const positionsTotal = (rows) => rows.reduce((a, p) => a + (Number(p.count) || 0), 0);
// '' or what is wrong, in one sentence
export function positionsProblem(rows) {
  for (const [i, p] of rows.entries()) {
    const name = String(p.title || '').trim();
    if (!name) return `Positions: type the name of position ${i + 1}, or remove it.`;
    if (!Number.isInteger(Number(p.count)) || Number(p.count) < 1) return `Positions: how many people for ${name}?`;
    if (p.ctcMin !== '' && p.ctcMax !== '' && Number(p.ctcMin) > Number(p.ctcMax)) return `Positions: the lowest salary of ${name} is above the highest.`;
  }
  return '';
}
// the rows as they are typed: on the requirement page and inside the requirement form (founder 2026-12-11: "ee form lone positions fill chesela pettu")
export function PositionRows({ rows, onChange }) {
  const set = (i, patch) => onChange(rows.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const cell = (label, input, width) => <label className="field" style={{ margin: 0, ...(width ? { width } : { flex: '1 1 220px' }) }}><span>{label}</span>{input}</label>;
  return rows.map((p, i) => (
    <div key={p.id || i} style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
      {cell('Position', <input value={p.title} placeholder="e.g. Mathematics Teacher" onChange={(e) => set(i, { title: e.target.value })} />)}
      {cell('How many', <input type="number" min="1" value={p.count} onChange={(e) => set(i, { count: e.target.value })} />, 90)}
      {cell('Salary', (
        <select value={p.per === 'year' ? 'year' : 'month'} onChange={(e) => set(i, { per: e.target.value, ctcMin: turn(p.ctcMin, e.target.value), ctcMax: turn(p.ctcMax, e.target.value) })}>
          <option value="month">Monthly</option>
          <option value="year">Yearly</option>
        </select>
      ), 110)}
      {cell(`Salary from (₹ a ${p.per === 'year' ? 'year' : 'month'})`, <input type="number" min="0" step={p.per === 'year' ? 10000 : 500} value={p.ctcMin} placeholder={p.per === 'year' ? '300000' : '25000'} onChange={(e) => set(i, { ctcMin: e.target.value })} />, 170)}
      {cell(`Salary to (₹ a ${p.per === 'year' ? 'year' : 'month'})`, <input type="number" min="0" step={p.per === 'year' ? 10000 : 500} value={p.ctcMax} placeholder={p.per === 'year' ? '360000' : '30000'} onChange={(e) => set(i, { ctcMax: e.target.value })} />, 170)}
      <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(rows.filter((_, j) => j !== i))}>Remove</button>
    </div>
  ));
}
const inr = (n) => (n == null ? '' : `₹${Math.round(n / MONTHS).toLocaleString('en-IN')}`); // a month
const inrY = (n) => (n == null ? '' : `₹${Math.round(n).toLocaleString('en-IN')}`); // a year

export default function RequirementPositions({ requirementId, onChanged }) {
  const [data, setData] = useState(null);
  const [rows, setRows] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get(`/ats-clients/requirements/${requirementId}/positions`).then((r) => { setData(r.data); setRows(null); }).catch(() => setData(null)), [requirementId]);
  useEffect(() => { load(); }, [load]);
  // the server was restarting while the page opened: the box comes by itself a few seconds later (founder 2026-12-11: "add positions button yedhi?")
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (data || tries >= 6) return undefined;
    const t = setTimeout(() => { setTries((n) => n + 1); load(); }, 8000);
    return () => clearTimeout(t);
  }, [data, tries, load]);
  if (!data) return null;
  if (!data.positions.length && !data.canEdit) return null;
  async function save() {
    setBusy(true); setMsg('');
    const wrong = positionsProblem(rows);
    if (wrong) { setMsg(wrong); setBusy(false); return; }
    try { await api.put(`/ats-clients/requirements/${requirementId}/positions`, { positions: positionsToSave(rows) }); await load(); if (onChanged) onChanged(); setMsg('Saved. The headcount is now the total of the positions.'); } catch (e) { setMsg(err(e, 'Could not save the positions.')); } finally { setBusy(false); }
  }
  const editing = rows !== null;
  const list = editing ? rows : data.positions;
  return (
    <div className="card section">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ fontSize: 13, marginBottom: 8 }}>Positions{data.positions.length ? ` (${data.positions.length}) · headcount ${data.total}` : ''}</h3>
        {data.canEdit && !editing && <button type="button" className="btn btn-sm" onClick={() => setRows(data.positions.length ? data.positions.map(positionRow) : [positionRow()])}>{data.positions.length ? 'Edit positions' : 'Add positions'}</button>}
      </div>
      {!list.length && <div className="small-muted">One position. Add positions when this requirement is for different roles.</div>}
      {editing && <PositionRows rows={rows} onChange={setRows} />}
      {!editing && list.map((p) => (
        <div key={p.id} style={{ display: 'flex', gap: 12, padding: '3px 0', flexWrap: 'wrap' }}>
          <b>{p.title}</b><span>{p.count} needed</span>
          {(p.ctcMin != null || p.ctcMax != null) && <span className="small-muted">{inr(p.ctcMin)} – {inr(p.ctcMax)} a month ({inrY(p.ctcMin)} – {inrY(p.ctcMax)} a year)</span>}
          <span className="small-muted">{p.candidates} in process · {p.selected} selected · {p.joined} joined · {p.open} open</span>
        </div>
      ))}
      {editing && (
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-sm" onClick={() => setRows((r) => [...r, positionRow()])}>+ Add a position</button>
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save positions'}</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRows(null)}>Cancel</button>
        </div>
      )}
      {msg && <div className="small-muted" role="status">{msg}</div>}
    </div>
  );
}
