// ---------------------------------------------------------------------------
// A small kit for the register sections added for HR (budget, internal openings, contract workers, remote work): a form built from a
// field list, a plain table, tiles and the section switch beside an existing screen.
// ---------------------------------------------------------------------------
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../api';
import { useAct, Tabs } from './Complaints.jsx';
import './DocRegister.css';

export const fmt = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');
export const rs = (n) => (n === null || n === undefined || n === '' ? '—' : `Rs ${Math.round(Number(n)).toLocaleString('en-IN')}`);

// fields: [{ key, label, type: text|long|date|month|number|checkbox|select, options: [value] or [[value,label]], wide }]
export function FieldsForm({ title, fields, initial, onSubmit, onDone, onCancel, submit = 'Save' }) {
  const blank = () => Object.fromEntries(fields.map((f) => [f.key, initial?.[f.key] ?? (f.type === 'checkbox' ? false : '')]));
  const [v, setV] = useState(blank);
  const { busy, act, notes } = useAct();
  const set = (f) => (e) => setV((x) => ({ ...x, [f.key]: f.type === 'checkbox' ? e.target.checked : e.target.value }));
  async function go(e) {
    e.preventDefault();
    if (await act(() => onSubmit(v), 'Saved.')) { if (!initial) setV(blank()); if (onDone) onDone(); }
  }
  return (
    <form className="drg-form" onSubmit={go}>
      {title && <h3>{title}</h3>}
      {fields.map((f) => (f.type === 'checkbox' ? (
        <label key={f.key} className="drg-check drg-wide"><input type="checkbox" checked={!!v[f.key]} onChange={set(f)} /> {f.label}</label>
      ) : (
        <label key={f.key} className={f.type === 'long' || f.wide ? 'drg-wide' : ''}>{f.label}
          {f.type === 'long' ? <textarea rows="3" value={v[f.key]} onChange={set(f)} />
            : f.type === 'select' ? <select value={v[f.key]} onChange={set(f)}><option value="">Choose</option>{f.options.map((o) => { const [val, text] = Array.isArray(o) ? o : [o, o]; return <option key={val} value={val}>{text}</option>; })}</select>
              : <input type={f.type || 'text'} step={f.type === 'number' ? 'any' : undefined} value={v[f.key]} onChange={set(f)} />}
        </label>
      )))}
      <div className="drg-wide">{notes}</div>
      <div className="drg-wide drg-actions"><button type="submit" className="btn btn-sm btn-primary" disabled={busy}>{submit}</button>{onCancel && <button type="button" className="btn btn-sm" onClick={onCancel}>Close</button>}</div>
    </form>
  );
}

export function Table({ head, rows, empty = 'Nothing here.' }) {
  if (!rows.length) return <div className="small-muted drg-empty">{empty}</div>;
  return <div className="tbl-wrap"><table><thead><tr>{head.map((h, i) => <th key={`${h}${i}`}>{h}</th>)}</tr></thead><tbody>{rows}</tbody></table></div>;
}
export const Kpis = ({ items }) => <div className="drg-kpis">{items.map(([value, label, late]) => <div key={label} className="drg-kpi"><b className={late ? 'drg-late' : ''}>{value}</b><span>{label}</span></div>)}</div>;
export const Heading = ({ children }) => <h3 className="drg-h3">{children}</h3>;

// A register: the list, "Add", "Change" and "Remove", all against one address.
export function Register({ url, fields, rows, head, cells, canWrite, onChanged, addWords = 'Add', removable = true, empty, defaults }) {
  const [form, setForm] = useState(null);
  const { act, notes } = useAct();
  return (
    <>
      {notes}
      {canWrite && !form && <div className="drg-filters"><span className="drg-grow" /><button type="button" className="btn btn-sm btn-primary" onClick={() => setForm({})}>{addWords}</button></div>}
      {form && <FieldsForm key={form.id || 'new'} title={form.id ? 'Change' : addWords} fields={fields} initial={form.id ? form : defaults} onCancel={() => setForm(null)}
        onSubmit={(v) => (form.id ? api.put(`${url}/${form.id}`, v) : api.post(url, v))} onDone={() => { setForm(null); onChanged(); }} />}
      <Table empty={empty} head={[...head, ...(canWrite ? [''] : [])]} rows={rows.map((r) => (
        <tr key={r.id}>
          {cells(r).map((c, i) => <td key={i}>{c}</td>)}
          {canWrite && <td className="drg-row-actions">
            <button type="button" className="btn btn-sm" onClick={() => setForm(Object.fromEntries(Object.entries(r).map(([k, x]) => [k, x === null ? '' : x])))}>Change</button>
            {removable && <button type="button" className="btn btn-sm" onClick={async () => { if (window.confirm('Remove this line?') && await act(() => api.delete(`${url}/${r.id}`), 'Removed.')) onChanged(); }}>Remove</button>}
          </td>}
        </tr>
      ))} />
    </>
  );
}

// The existing screen as before, with several sections beside it. sections: [{ key, label, element }]; none = just the screen.
export function Besides({ label, first, sections, tab, children }) {
  const [params, setParams] = useSearchParams();
  const wanted = params.get('section') || '';
  const [on, setOn] = useState(wanted);
  useEffect(() => { if (wanted) setOn(wanted); }, [wanted]);
  const pick = (k) => {
    setOn(k);
    const next = new URLSearchParams(params);
    if (tab) next.set('tab', tab);
    if (k) next.set('section', k); else next.delete('section');
    setParams(next, { replace: true });
  };
  const at = sections.find((x) => x.key === on);
  // The shape stays the same with or without the chips, so the screen underneath is not rebuilt (and reloaded) when they appear.
  return (
    <>
      {sections.length ? <div className="drg"><Tabs label={label} tabs={[['', first], ...sections.map((x) => [x.key, x.label])]} value={at ? at.key : ''} onChange={pick} /></div> : null}
      {at ? <div className="drg">{at.element}</div> : children}
    </>
  );
}

// The existing screen as before, with a second section beside it when `show` is true. The choice is kept in ?section=.
export function Beside({ show, label, first, secondLabel, sectionKey, tab, second, children }) {
  const [params, setParams] = useSearchParams();
  const wanted = params.get('section') === sectionKey;
  const [on, setOn] = useState(wanted);
  useEffect(() => { if (wanted) setOn(true); }, [wanted]);
  const pick = (k) => {
    setOn(k === 'second');
    const next = new URLSearchParams(params);
    if (tab) next.set('tab', tab);
    if (k === 'second') next.set('section', sectionKey); else next.delete('section');
    setParams(next, { replace: true });
  };
  // The shape stays the same with or without the chips, so the screen underneath is not rebuilt (and reloaded) when they appear.
  return (
    <>
      {show ? <div className="drg"><Tabs label={label} tabs={[['first', first], ['second', secondLabel]]} value={on ? 'second' : 'first'} onChange={pick} /></div> : null}
      {show && on ? <div className="drg">{second}</div> : children}
    </>
  );
}
