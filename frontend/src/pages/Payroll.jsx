import { useEffect, useRef, useState } from 'react';
import { BenefitsFold, BudgetFold, CutoffFold } from './hrms/PayBenefits.jsx';
import api from '../api';
import { useAuth } from '../context/AuthContext.jsx';
import TabsPage from '../components/TabsPage.jsx';
import { inr } from '../utils/csv.js';
import { Panel, PanelPad, PanelHead, StatRow, AssignRow, EmptyMini, SectionLabel, ScopeNote, TwoCol, Modal } from '../components/proto.jsx';
import { canRunPayroll, isAdmin as hasAdminAccess, can } from '../permissions';
import Combo from '../components/Combo.jsx';
import SalaryStructureCard from '../components/payroll/SalaryStructureCard.jsx';
import SalaryStructures from '../components/payroll/SalaryStructures.jsx'; // extra salary structures: + Add structure (2026-11-28)
import PayslipView, { downloadPayslipPdf } from '../components/payroll/PayslipView.jsx';
import LopBreakdown, { LopLink } from '../components/payroll/LopBreakdown.jsx'; // LOP number -> the dates behind it (2026-11-19)
import PayslipPhoneList from '../components/payroll/PayslipPhoneList.jsx'; // my payslips as cards on a phone (2026-11-19)
import { useMediaQuery, PHONE_MQ } from '../components/useMobileDrawer.js';
import ExportMenu from '../components/ExportMenu.jsx';
import DataIoBar from '../components/dataio/DataIoBar.jsx';
import InsightsPanel from '../components/charts/InsightsPanel.jsx';
// SPEC B: per-employee payroll records (approval, Accounts sync, mark paid).
import PayrollRunBoard from '../components/payroll/PayrollRunBoard.jsx';
import { STATUS_LABEL as RUN_STATUS } from '../components/payroll/payrollUi';
import CompliancePanel from '../components/payroll/CompliancePanel.jsx';
import { ReconciliationPanel } from './accounts/JournalLedger.jsx';
import ListFilterBar, { useListFilters, ListEmpty } from '../components/ui/ListFilters.jsx';
import useClientFilters from '../components/ats/useClientFilters.jsx';
import Pager, { usePaged } from '../components/Pager.jsx';
import EmployeeStatusTag from '../components/EmployeeStatusTag.jsx';
import { employeeStatusField } from '../hrStatus';
// Payroll cycle (2026-10-12): a payroll month is shown with its NAME and its DATES.
import PayrollCycleCard from '../components/payroll/PayrollCycleCard.jsx';
import { PayrollMonthSelect, useSuggestedMonth, monthHeading, usePayrollCycle } from '../components/payroll/payrollCycleUi.jsx';

const thisMonth = () => new Date().toISOString().slice(0, 7);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function monthLabel(m) {
  if (!m) return '—';
  const [y, mm] = String(m).split('-');
  return `${MONTHS[Number(mm) - 1] || m} ${y}`;
}

const REFERENCE_SUBTITLE = "Standard Package reference structure — an illustrative example, not tied to any specific employee's actual pay";

// Live preview of the Standard Package rules (backend utils/salaryRules.js) for
// a monthly CTC. The server does the arithmetic so there is one copy of the
// rules; the call is debounced while the user types.
function useStructurePreview(monthlyCtc, bonus, esi) {
  const [b, setB] = useState(null);
  const seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current;
    const t = setTimeout(() => {
      const q = new URLSearchParams({ monthlyCtc: String(Number(monthlyCtc) || 0) });
      if (bonus !== '' && bonus != null) q.set('bonus', String(Number(bonus) || 0));
      if (esi === 'yes' || esi === 'no') q.set('esi', esi); // the person's own ESI choice: the company ESI sits inside the CTC only when ESI applies
      api.get(`/payroll/reference-structure?${q}`)
        .then((res) => { if (n === seq.current) setB(res.data); })
        .catch(() => { if (n === seq.current) setB(null); });
    }, 220);
    return () => clearTimeout(t);
  }, [monthlyCtc, bonus, esi]);
  return b;
}

// ① The reference card: the user's Standard Package, recalculated live.
function ReferenceStructure({ defaultBonus }) {
  const [ctc, setCtc] = useState('25000');
  const [bonus, setBonus] = useState('');
  useEffect(() => { if (defaultBonus != null && bonus === '') setBonus(String(defaultBonus)); }, [defaultBonus]); // eslint-disable-line react-hooks/exhaustive-deps
  const b = useStructurePreview(ctc, bonus);
  return (
    <SalaryStructureCard
      b={b}
      subtitle={REFERENCE_SUBTITLE}
      controls={(
        <>
          <div className="field">
            <label>Monthly CTC (₹)</label>
            <input type="number" min="0" step="500" value={ctc} onChange={(e) => setCtc(e.target.value)} />
          </div>
          <div className="field">
            <label>Bonus (₹ / month)</label>
            <input type="number" min="0" step="100" value={bonus} onChange={(e) => setBonus(e.target.value)} />
          </div>
        </>
      )}
      footer={b ? <>Annual CTC {inr(b.annualCtc)}. Basic 40% of CTC · HRA 40% of Basic · PF 12% of Basic · Gratuity 4.81% of Basic · PT on the Telangana slab · ESI when the gross is within the ESI limit · Special Allowance takes the rest.</> : null}
    />
  );
}

// The signed-in employee's OWN structure, in the same card.
function MyStructure() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.get('/payroll/my-structure').then((res) => setData(res.data)).catch((err) => setError(err.response?.data?.error || 'Could not load your salary structure.'));
  }, []);
  if (error) return <div className="error-text">{error}</div>;
  if (!data) return <div className="small-muted">Loading…</div>;
  const s = data.structure;
  const isStipend = s?.payMode === 'Stipend';
  return (
    <SalaryStructureCard
      title="My Salary Structure"
      subtitle={data.employee ? `${data.employee.name}${data.employee.employeeCode ? ` · ${data.employee.employeeCode}` : ''} — your monthly pay as HR has set it` : 'No employee record is linked to this login.'}
      b={isStipend ? null : data.breakup}
      stipend={isStipend ? Number(s.stipend || 0) : undefined}
      stipendCuts={data.stipendCuts || undefined}
      empty="HR has not set your salary structure yet."
      footer={s ? `Net pay is for a full month; unpaid days reduce it. Last updated ${new Date(s.updatedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}.${!isStipend && s.ctc ? ` Annual CTC ${inr(s.ctc)}.` : ''}` : null}
    />
  );
}

// ---- One employee's structure: HR enters a CTC, components auto-fill --------

const COMPONENTS = [
  ['basic', 'Basic', 'basic'],
  ['hra', 'HRA', 'hra'],
  ['bonus', 'Bonus', 'bonus'],
  ['specialAllowance', 'Special Allowance', 'special'],
  ['employeePf', 'PF (employee)', 'employeePf'],
  ['professionalTax', 'PT', 'professionalTax'],
  ['employerPf', 'Employer PF', 'employerPf'],
  ['gratuity', 'Gratuity', 'gratuity'],
];

function StructureEditor({ row, defaultBonus, onClose, onSaved }) {
  const s = row.structure;
  const [mode, setMode] = useState(s?.payMode || 'Package');
  const [ctc, setCtc] = useState(s?.ctc ? String(Math.round(s.ctc / 12)) : '');
  const [bonus, setBonus] = useState(s?.bonus != null && s?.ctc && !row.breakup?.lines ? String(s.bonus) : String(defaultBonus ?? 1000));
  const [stipend, setStipend] = useState(s?.stipend ? String(s.stipend) : '');
  // Current component values, and which ones HR typed over.
  const [vals, setVals] = useState(() => {
    const v = {};
    COMPONENTS.forEach(([f]) => { v[f] = s && s.ctc ? String(s[f] ?? '') : ''; });
    return v;
  });
  const [overridden, setOverridden] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // SPEC B — versioning and the statutory / other deductions of this version.
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [esi, setEsi] = useState(s?.esiApplicable === true ? 'yes' : s?.esiApplicable === false ? 'no' : 'auto');
  const [tds, setTds] = useState(s?.tds != null ? String(s.tds) : '');
  const [other, setOther] = useState(s?.otherDeductions ? String(s.otherDeductions) : '');
  const [history, setHistory] = useState(null);
  // Which structure: 'standard' or an extra one. null until the saved salary is read (the server then keeps it as it is).
  const [structureId, setStructureId] = useState(null);
  const [structures, setStructures] = useState([]);
  useEffect(() => { api.get('/payroll/structures').then((res) => setStructures(res.data.structures || [])).catch(() => setStructures([])); }, []);
  useEffect(() => {
    api.get(`/payroll/structure/${row.employeeId}`).then((res) => {
      setHistory(res.data);
      const on = res.data.custom;
      setStructureId(on ? on.structureId : 'standard');
      if (on) setOther(on.extraOther ? String(on.extraOther) : '');
      const latest = res.data.versions?.[0];
      const next = (m) => { const [y, mm] = m.split('-').map(Number); return mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`; };
      const locked = res.data.lockedThrough;
      if (latest) {
        const lm = latest.effectiveFrom.slice(0, 7);
        setEffectiveFrom(locked && lm <= locked ? next(locked) : lm);
      } else if (locked) setEffectiveFrom(next(locked));
    }).catch(() => setHistory({ versions: [] }));
  }, [row.employeeId]);
  const touched = useRef(false); // becomes true once HR changes CTC or bonus
  const preview = useStructurePreview(ctc, bonus, esi);

  // A new CTC (or bonus) refills every component from the rules; HR's edits
  // are cleared, because they were edits of the old figures.
  useEffect(() => {
    if (!preview || !touched.current) return;
    const v = {};
    COMPONENTS.forEach(([f, , key]) => { v[f] = String(preview[key]); });
    setVals(v);
    setOverridden({});
  }, [preview]);
  // First open of an employee with no structure yet: fill from the preview.
  useEffect(() => {
    if (preview && !(s && s.ctc) && !Object.values(vals).some((x) => x !== '')) {
      const v = {};
      COMPONENTS.forEach(([f, , key]) => { v[f] = String(preview[key]); });
      setVals(v);
    }
  }, [preview]); // eslint-disable-line react-hooks/exhaustive-deps

  const num = (f) => Number(vals[f]) || 0;
  const live = {
    basic: num('basic'), hra: num('hra'), bonus: num('bonus'), special: num('specialAllowance'),
    employeePf: num('employeePf'), professionalTax: num('professionalTax'), employerPf: num('employerPf'), gratuity: num('gratuity'),
  };
  live.gross = live.basic + live.hra + live.bonus + live.special;
  live.deductions = live.employeePf + live.professionalTax;
  live.net = live.gross - live.deductions;
  live.ctcCheck = live.gross + live.employerPf + live.gratuity;
  live.valid = live.special >= 0;
  const monthly = Math.round(Number(ctc) || 0);
  const isCustom = mode === 'Package' && !!structureId && structureId !== 'standard';
  const saved = history?.custom || null;
  const deleted = saved && !structures.some((t) => t.id === saved.structureId) ? saved : null;
  const esiChoice = esi === 'yes' ? true : esi === 'no' ? false : null;
  // What payroll will actually take off the typed figures (ESI, TDS, other, the PT slab), worked out by the server for the preview.
  const [takeHome, setTakeHome] = useState(null);
  const takeSeq = useRef(0);
  const takeBody = JSON.stringify({
    basic: live.basic, hra: live.hra, bonus: live.bonus, specialAllowance: live.special, conveyance: (!saved && Number(s?.conveyance)) || 0,
    employeePf: live.employeePf, employerPf: live.employerPf, professionalTax: live.professionalTax, gratuity: live.gratuity,
    esiApplicable: esiChoice, tds, otherDeductions: other, effectiveFrom, monthlyCtc: monthly,
  });
  useEffect(() => {
    const n = ++takeSeq.current;
    if (mode !== 'Package' || isCustom) { setTakeHome(null); return undefined; }
    const t = setTimeout(() => {
      api.post('/payroll/take-home-preview', JSON.parse(takeBody))
        .then((res) => { if (n === takeSeq.current) setTakeHome(res.data); })
        .catch(() => { if (n === takeSeq.current) setTakeHome(null); });
    }, 250);
    return () => clearTimeout(t);
  }, [takeBody, mode, isCustom]);
  // The figures of the chosen extra structure for the typed CTC, worked out by the server.
  // What the typed pieces add up to as a monthly CTC: the server's figure, which counts the company ESI when it is inside the CTC (from 2026-12-15).
  const sumNow = takeHome && takeHome.ctcCheck != null ? takeHome.ctcCheck : live.ctcCheck;
  const mismatch = !isCustom && mode === 'Package' && monthly > 0 && sumNow !== monthly;
  const [customPreview, setCustomPreview] = useState(null);
  const previewSeq = useRef(0);
  useEffect(() => {
    const n = ++previewSeq.current;
    if (!isCustom) { setCustomPreview(null); return undefined; }
    const t = setTimeout(() => {
      const body = { monthlyCtc: monthly, structureId, esiApplicable: esiChoice, tds, otherOnTop: other, effectiveFrom };
      if (saved && saved.structureId === structureId) body.definition = saved.definition; // used only if it was deleted
      api.post('/payroll/structures/preview', body)
        .then((res) => { if (n === previewSeq.current) setCustomPreview(res.data); })
        .catch((err) => { if (n === previewSeq.current) setCustomPreview({ error: err.response?.data?.error || 'Could not work out the preview.', breakup: null }); });
    }, 250);
    return () => clearTimeout(t);
  }, [isCustom, structureId, monthly, history, esi, tds, other, effectiveFrom]); // eslint-disable-line react-hooks/exhaustive-deps

  function chooseStructure(id) {
    setStructureId(id);
    if (id !== 'standard') return;
    // back on the Standard Package: fill its parts again for the typed CTC
    touched.current = true;
    setBonus(String(defaultBonus ?? 1000));
    if (preview) {
      const v = {};
      COMPONENTS.forEach(([f, , key]) => { v[f] = String(preview[key]); });
      setVals(v);
    }
    setOverridden({});
  }

  async function save() {
    setError(''); setBusy(true);
    try {
      const body = { payMode: mode };
      if (mode === 'Package') {
        if (!(monthly > 0)) throw new Error('Enter the monthly CTC.');
        body.monthlyCtc = monthly;
        if (structureId) body.structureId = structureId;
        if (!isCustom) {
          body.bonus = Number(bonus) || 0;
          const components = {};
          Object.keys(overridden).forEach((f) => { if (overridden[f]) components[f] = Number(vals[f]) || 0; });
          body.components = components;
        }
      } else {
        if (!(Number(stipend) >= 0) || stipend === '') throw new Error('Enter the monthly stipend.');
        body.stipend = Number(stipend);
      }
      if (effectiveFrom) body.effectiveFrom = effectiveFrom;
      body.esiApplicable = esi === 'yes' ? true : esi === 'no' ? false : null;
      body.tds = tds === '' ? null : Number(tds);
      body.otherDeductions = Number(other) || 0;
      const res = await api.put(`/payroll/structure/${row.employeeId}`, body);
      if (res.data.staleDrafts?.length) window.alert(`Saved. Recalculate the payroll for ${res.data.staleDrafts.join(', ')} before submitting it — it was calculated from the previous figures.`);
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not save the structure.');
    } finally { setBusy(false); }
  }

  return (
    <Modal
      title={`Salary structure — ${row.name}${row.employeeCode ? ` (${row.employeeCode})` : ''}`}
      onClose={onClose}
      wide
      footer={(
        <>
          <button className="btn btn-sm" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary btn-sm" disabled={busy || !history} onClick={save}>{busy ? 'Saving…' : 'Save structure'}</button>
        </>
      )}
    >
      <div className="grid-2" style={{ marginBottom: 12 }}>
        <div className="field">
          <label>Pay type</label>
          <Combo value={mode} onChange={(e) => setMode(e.target.value)}>
            <option>Package</option><option>Stipend</option>
          </Combo>
        </div>
        {mode === 'Package' ? (
          <div className="field">
            <label>Monthly CTC (₹) {monthly > 0 && <span className="cell-muted" style={{ fontWeight: 400 }}>· {inr(monthly * 12)} a year</span>}</label>
            <input type="number" min="0" step="500" value={ctc} autoFocus onChange={(e) => { touched.current = true; setCtc(e.target.value); }} />
          </div>
        ) : (
          <div className="field">
            <label>Monthly stipend (₹)</label>
            <input type="number" min="0" step="500" value={stipend} autoFocus onChange={(e) => setStipend(e.target.value)} />
          </div>
        )}
      </div>

      {mode === 'Package' && (structures.length > 0 || saved) && (
        <div className="field" style={{ marginBottom: 12 }}>
          <label>Salary structure</label>
          <Combo value={structureId || 'standard'} onChange={(e) => chooseStructure(e.target.value)} aria-label="Salary structure">
            <option value="standard">Standard Package</option>
            {structures.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            {deleted && <option value={deleted.structureId}>{`${deleted.structureName} (deleted)`}</option>}
          </Combo>
        </div>
      )}

      {isCustom ? (
        <>
          <div className="small-muted" style={{ marginBottom: 8 }}>
            The parts come from this structure as it is now. To change them, use Edit under Extra salary structures.
          </div>
          {customPreview?.error && <div className="notice amber"><span>{customPreview.error}</span></div>}
          {customPreview?.breakup && monthly > 0 && <SalaryStructureCard b={customPreview.breakup} title="Preview" subtitle="What this employee will see on their side." />}
        </>
      ) : mode === 'Package' ? (
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div style={{ flex: '1 1 300px', minWidth: 0 }}>
            <div className="field" style={{ marginBottom: 10 }}>
              <label>Bonus (₹ / month)</label>
              <input type="number" min="0" step="100" value={bonus} onChange={(e) => { touched.current = true; setBonus(e.target.value); }} />
            </div>
            <SectionLabel style={{ margin: '4px 0 6px' }}>Components — filled from the CTC, edit any to override</SectionLabel>
            <div className="ss-edit-grid">
              {COMPONENTS.map(([f, label]) => (
                <div className="field" key={f}>
                  <label>{label} {overridden[f] && <span className="ss-overridden">edited</span>}</label>
                  <input
                    type="number"
                    value={vals[f]}
                    onChange={(e) => { const v = e.target.value; setVals((x) => ({ ...x, [f]: v })); setOverridden((o) => ({ ...o, [f]: true })); }}
                  />
                </div>
              ))}
            </div>
            {mismatch && (
              <div className="notice amber" style={{ marginTop: 10 }}>
                <span>The components add up to {inr(sumNow)} a month, not the {inr(monthly)} CTC entered. Adjust Special Allowance, or re-enter the CTC to refill everything.</span>
              </div>
            )}
          </div>
          <div style={{ flex: '1 1 280px', minWidth: 0 }}>
            <SalaryStructureCard b={takeHome || live} title="Preview" subtitle="What this employee will see on their side." />
          </div>
        </div>
      ) : (
        <div className="small-muted">A stipend is a flat monthly amount — no Basic/HRA split, and no PF or PT is deducted.</div>
      )}

      {/* SPEC B — version dates and the other deduction components */}
      <SectionLabel style={{ margin: '14px 0 6px' }}>Version &amp; other deductions</SectionLabel>
      <div className="prb-grid4">
        <div className="field">
          <label>Effective from</label>
          <input type="month" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
        </div>
        <div className="field">
          <label>ESI</label>
          <Combo value={esi} onChange={(e) => setEsi(e.target.value)}>
            <option value="auto">Automatic (gross ≤ ceiling)</option>
            <option value="yes">Always deduct</option>
            <option value="no">Never deduct</option>
          </Combo>
        </div>
        <div className="field">
          <label>TDS (₹ / month)</label>
          <input type="number" min="0" step="100" value={tds} placeholder="policy %" onChange={(e) => setTds(e.target.value)} />
        </div>
        <div className="field">
          <label>{isCustom ? 'Other deductions on top (₹ / month)' : 'Other deductions (₹ / month)'}</label>
          <input type="number" min="0" step="100" value={other} onChange={(e) => setOther(e.target.value)} />
        </div>
      </div>
      <div className="cell-muted" style={{ fontSize: 11.5, marginTop: 6, lineHeight: 1.5 }}>
        Payroll for a month uses the version in effect that month. The same month as an existing version edits it; a later month creates a new version and closes the previous one the day before.
        {history?.lockedThrough ? ` Payroll is approved up to ${monthLabel(history.lockedThrough)}, so a change can only take effect after that.` : ''}
        {!effectiveFrom && ' Left blank, a first structure takes effect from the joining month (or this month).'}
      </div>
      {history?.versions?.length > 0 && (
        <div className="tbl-wrap" style={{ marginTop: 8 }}>
          <table>
            <thead><tr><th>From</th><th>To</th><th>Pay</th><th>Gross</th><th>ESI</th><th>TDS</th><th>Other</th><th>Used by</th></tr></thead>
            <tbody>
              {history.versions.map((v) => (
                <tr key={v.id}>
                  <td>{monthLabel(v.effectiveFrom.slice(0, 7))}</td>
                  <td className="cell-muted">{v.effectiveTo || 'current'}</td>
                  <td className="cell-muted">{v.payMode === 'Stipend' ? `Stipend ${inr(v.stipend)}` : `CTC ${inr(Math.round(v.ctc / 12))}`}</td>
                  <td className="cell-muted">{v.breakup ? inr(v.breakup.gross) : inr(v.stipend)}</td>
                  <td className="cell-muted">{v.esiEmployee ? `${inr(v.esiEmployee)} / ${inr(v.esiEmployer)}` : '—'}</td>
                  <td className="cell-muted">{v.tds == null ? 'policy' : inr(v.tds)}</td>
                  <td className="cell-muted">{inr(v.otherDeductions)}</td>
                  <td className="cell-muted">{v.runs.length ? v.runs.map((r) => `${r.month} (${RUN_STATUS[r.status] || r.status})`).join(', ') : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
    </Modal>
  );
}

// ---- Salary structures table (Salary Structure tab) ----

// The pay type as the filter reads it: a row with no structure is "Not set".
const payTypeOf = (r) => (r.structure ? (r.structure.payMode || 'Package') : 'Not set');
const STRUCTURE_FIELDS = [
  { key: 'q', type: 'search', placeholder: 'Search employee name or ID…', get: (r) => `${r.employeeCode || ''} ${r.name || ''}` },
  { key: 'department', label: 'Department', get: (r) => r.department, primary: true },
  { key: 'payType', label: 'Pay type', allLabel: 'All pay types', options: ['Package', 'Stipend', 'Not set'], get: payTypeOf, primary: true },
  // ACTIVE EMPLOYEES FIRST (founder 2026-11-14): the list opens with the people who are still here; a leaver's structure is one choice away.
  employeeStatusField({ key: 'empStatus', get: (r) => r.employmentStatus }),
];
const STRUCTURE_SORTS = [
  { key: 'name', label: 'Name A–Z', cmp: (a, b) => String(a.name || '').localeCompare(String(b.name || '')) },
  { key: 'code', label: 'Employee ID', cmp: (a, b) => String(a.employeeCode || '').localeCompare(String(b.employeeCode || ''), undefined, { numeric: true }) },
  { key: 'net', label: 'Net (high to low)', cmp: (a, b) => (Number(b.breakup?.net ?? b.stipendCuts?.net ?? b.structure?.stipend) || 0) - (Number(a.breakup?.net ?? a.stipendCuts?.net ?? a.structure?.stipend) || 0) },
];

function SalaryStructuresTable({ canEdit, defaultBonus }) {
  const [rows, setRows] = useState([]);
  const [editing, setEditing] = useState(null);

  function load() { api.get('/payroll/structure').then((res) => setRows(res.data)); }
  useEffect(load, []);

  const lf = useListFilters(rows, STRUCTURE_FIELDS, { sorts: STRUCTURE_SORTS, opening: { empStatus: 'Active' } });
  // CTC and net per month, location: the shared bar over the rows (components/ats/useClientFilters.jsx)
  const cf = useClientFilters('paystructures', lf.rows, {
    ctc: (r) => (r.breakup ? r.breakup.ctcCheck : (r.structure ? r.structure.stipend : null)),
    net: (r) => (r.breakup ? r.breakup.net : (r.stipendCuts ? r.stipendCuts.net : r.structure ? r.structure.stipend : null)),
    location: (r) => r.location,
  }, null, { noun: 'employees' });
  const filtered = cf.rows;
  const page = usePaged(filtered);
  // TDS / other deductions get a column only when somebody has one; ESI always has its own
  const anyOther = rows.some((r) => r.breakup && (r.breakup.tds > 0 || r.breakup.otherDeductions > 0));
  const parts = anyOther ? 12 : 11; // the columns from Basic to Gratuity

  return (
    <Panel style={{ marginTop: 16 }}>
      <PanelHead title="Salary structures">
        {/* Export every version on the register / one employee's, and
            Import with the compulsory sample — each row saved as a salary
            VERSION, never over a submitted / paid month (src/io/payroll-salary.js). */}
        <DataIoBar ioKey="payroll-salary" onImported={load} />
      </PanelHead>
      <div style={{ padding: '12px 18px' }}>
        <ListFilterBar lf={lf} storageKey="payroll-structures" noun="employees" />
        {cf.bar}
        <div className="cell-muted" style={{ fontSize: 11.5, marginTop: 6 }}>
          All figures are monthly. Set a CTC and every component fills itself from the Standard Package rules; nothing changes for an employee until you save their row.
        </div>
      </div>
      <div className="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>Code</th><th>Name</th><th>Pay Type</th>
              <th>Basic</th><th>HRA</th><th>Bonus</th><th>Special Allowance</th><th>Gross</th><th>PF</th><th>PT</th><th>ESI</th>{anyOther && <th>TDS / other</th>}
              <th>Net</th><th>Employer PF</th><th>Gratuity</th><th>CTC / month</th><th></th>
            </tr>
          </thead>
          <tbody>
            {page.slice.map((r) => {
              const s = r.structure;
              const b = r.breakup;
              const isStipend = s?.payMode === 'Stipend';
              return (
                <tr key={r.employeeId}>
                  <td><b>{r.employeeCode}</b></td>
                  <td>{r.name}<EmployeeStatusTag employmentStatus={r.employmentStatus} /></td>
                  <td className="cell-muted">{s ? (s.payMode || 'Package') : '—'}{b?.structureName && <div style={{ fontSize: 11 }}>{b.structureName}</div>}</td>
                  {isStipend ? (
                    <td colSpan={parts} className="cell-muted" style={{ textAlign: 'center', fontStyle: 'italic' }}>Fixed stipend {inr(s?.stipend)} — no components, no PF/PT{r.stipendCuts ? ` · deductions ${inr(r.stipendCuts.deductions)} · net ${inr(r.stipendCuts.net)}` : ''}</td>
                  ) : b ? (
                    <>
                      <td className="cell-muted">{inr(b.basic)}</td>
                      <td className="cell-muted">{inr(b.hra)}</td>
                      <td className="cell-muted">{inr(b.bonus)}</td>
                      <td className="cell-muted" title={b.lines ? b.lines.earnings.map((x) => `${x.label} ${inr(x.amount)}`).join(', ') : b.conveyance ? `Includes conveyance ${inr(b.conveyance)}` : undefined}>{inr(b.special + (b.conveyance || 0))}</td>
                      <td className="cell-muted">{inr(b.gross)}</td>
                      <td className="cell-muted">{inr(b.employeePf)}</td>
                      <td className="cell-muted">{inr(b.professionalTax)}</td>
                      <td className="cell-muted">{inr(b.esi)}</td>
                      {anyOther && <td className="cell-muted">{inr((b.tds || 0) + (b.otherDeductions || 0))}</td>}
                      <td><b>{inr(b.net)}</b></td>
                      <td className="cell-muted">{inr(b.employerPf)}</td>
                      <td className="cell-muted">{inr(b.gratuity)}</td>
                    </>
                  ) : (
                    <td colSpan={parts} className="cell-muted" style={{ textAlign: 'center', fontStyle: 'italic' }}>Not set</td>
                  )}
                  <td className="cell-muted">{isStipend ? '—' : b ? inr(b.ctcCheck) : '—'}</td>
                  <td>
                    <button className="btn btn-sm" disabled={!canEdit} onClick={() => setEditing(r)}>{s ? 'Edit' : 'Set CTC'}</button>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && <tr><td colSpan={parts + 5}><ListEmpty lf={lf} noun="employees" title="No employees in your scope." /></td></tr>}
          </tbody>
        </table>
      </div>
      {page.total > 0 && <Pager page={page} noun="employees" />}
      {editing && (
        <StructureEditor
          row={editing}
          defaultBonus={defaultBonus}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
        />
      )}
    </Panel>
  );
}

// ---- Tab 1: Dashboard -------------------------------------------------------

function DashboardOverview({ canRun, isAdmin, goTab }) {
  const [fnf, setFnf] = useState([]);
  const [fnfStatus, setFnfStatus] = useState('');
  const [fnfOpen, setFnfOpen] = useState(''); // the list opened from the F&F card: '' | All | Pending | Processed
  const [wfh, setWfh] = useState(null); // work from home, as the dashboard's answer gives it for the chosen range
  const [wfhOpen, setWfhOpen] = useState(false);
  const [policy, setPolicy] = useState(null);
  const [runMonth, setRunMonth] = useSuggestedMonth();
  const [message, setMessage] = useState('');

  function load() {
    if (!canRun) return;
    api.get('/payroll/fnf').then((res) => setFnf(res.data));
    api.get('/payroll/policy').then((res) => setPolicy(res.data));
  }
  useEffect(load, [canRun]);

  async function savePolicy(patch) {
    const updated = { ...policy, ...patch };
    setPolicy(updated);
    await api.put('/payroll/policy', patch);
  }

  async function runPayroll() {
    setMessage('');
    try {
      const res = await api.post('/payroll/run', { month: runMonth });
      const skipped = res.data.skipped?.length ? ` ${res.data.skipped.length} skipped (no salary structure).` : '';
      const locked = res.data.locked?.length ? ` ${res.data.locked.length} already submitted.` : '';
      setMessage(`Payroll calculated for ${res.data.period} — ${res.data.count} employee(s), net ${inr(res.data.totals?.net)}.${skipped}${locked} Submit them for approval on Process Payroll.`);
      goTab('process');
    } catch (err) {
      setMessage(err.response?.data?.error || 'Could not process the run');
    }
  }

  // An employee (and a view-only Manager / Assistant Manager) sees their OWN
  // salary structure here; their payslips are on the Payslips tab.
  if (!canRun) {
    return (
      <div style={{ marginTop: 16, maxWidth: 560 }}>
        <MyStructure />
        <div className="small-muted" style={{ marginTop: 10 }}>
          Your payslips are on the <a href="#" onClick={(e) => { e.preventDefault(); goTab('payslips'); }}>Payslips</a> tab.
        </div>
      </div>
    );
  }

  const fnfOf = (status) => fnf.filter((f) => !status || status === 'All' || (status === 'Pending' ? f.status === 'Pending' : f.status !== 'Pending'));
  const fnfRow = (f) => (
    <AssignRow key={f.id}>
      <span>{f.employee?.name} <span className="cell-muted" style={{ fontSize: 11.5 }}>— last working day {f.lastWorkingDate}{f.payrollHeading ? ` · paid in the ${f.payrollHeading} (${f.daysWorkedInCycle} of ${f.cycleDays} days worked)` : ''}</span></span>
      <span>
        {f.status === 'Pending'
          ? <><span className="status pending" style={{ marginRight: 8 }}>Pending</span><button className="btn btn-sm" onClick={async () => { const a = prompt('Settlement amount (₹)'); if (a === null) return; await api.patch(`/payroll/fnf/${f.id}/process`, { settlementAmount: Number(a) || 0 }); load(); }}>Process</button></>
          : <span className="status active">Completed {f.settlementAmount ? `· ${inr(f.settlementAmount)}` : ''}</span>}
      </span>
    </AssignRow>
  );
  const toggleFnf = (which) => setFnfOpen((now) => (now === which ? '' : which));
  const fnfChip = (which, words) => (
    <button type="button" className={`btn btn-sm${fnfOpen === which ? ' btn-primary' : ''}`} style={{ marginRight: 6, marginTop: 4 }} onClick={(e) => { e.stopPropagation(); toggleFnf(which); }}>{words} {fnfOf(which).length}</button>
  );

  const payMonthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const wfhCard = wfh ? [{
    value: wfh.people, label: 'Work from home', open: wfhOpen, onClick: () => setWfhOpen((o) => !o),
    hint: !wfh.people ? 'Nobody in these pay months' : wfh.calculated ? `Gross ${inr(wfh.gross)} · Net ${inr(wfh.net)}` : 'Salary not calculated yet',
  }] : [];

  const cb = (key, label) => (
    <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, padding: '5px 0' }} key={key}>
      <input type="checkbox" style={{ width: 'auto' }} disabled={!isAdmin} checked={!!policy[key]} onChange={(e) => savePolicy({ [key]: e.target.checked })} /> {label}
    </label>
  );
  const numIn = (key, label, type) => (
    <div className="field" style={{ marginBottom: 8 }} key={key}>
      <label>{label}</label>
      <input type={type || 'number'} disabled={!isAdmin} defaultValue={policy[key]} onBlur={(e) => savePolicy({ [key]: type === 'time' ? e.target.value : Number(e.target.value) })} />
    </div>
  );

  return (
    <div>
      {/* hrms-24 §1 / §9 — payslips for the months in the range: gross,
          deductions, net, net pay by department and the month-by-month trend,
          plus the payslip register export. */}
      {/* ONE KPI row: the range's payslips, employees paid, gross,
          deductions and net, plus the F&F request count (not dated, so not
          range-driven). The old cycle picker's "Employees Processed" is the
          range's Employees Paid. */}
      <div style={{ marginTop: 14 }}>
        <InsightsPanel
          module="payroll"
          storageKey="tl_range_payroll"
          multiDepartment
          onData={(d) => setWfh((d && d.wfh) || null)}
          extraTiles={[{
            value: fnf.length, label: 'F&F Requests (all)', open: !!fnfOpen, onClick: () => toggleFnf('All'),
            hint: <>{fnfChip('Pending', 'Pending')}{fnfChip('Processed', 'Completed')}</>,
          }, ...wfhCard]}
          belowTiles={(<>
          {wfhOpen && wfh && (
            <Panel style={{ marginTop: 10 }}>
              <PanelHead title={`Work from home (${wfh.people})`}>
                <button type="button" className="btn btn-sm" onClick={() => setWfhOpen(false)}>Close</button>
              </PanelHead>
              {wfh.all && wfh.rows.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 28, margin: '2px 0 12px' }} data-testid="wfh-split">
                  {[['All employees', wfh.all.people, wfh.all.gross, wfh.all.net], ['Work from home', wfh.people, wfh.gross, wfh.net], ['Everyone else', wfh.all.restPeople, wfh.all.restGross, wfh.all.restNet]].map(([label, n, gross, net]) => (
                    <div key={label}>
                      <div className="small-muted">{label} ({n})</div>
                      <div>Gross <b>{inr(gross)}</b> · Net <b>{inr(net)}</b></div>
                    </div>
                  ))}
                </div>
              )}
              {wfh.rows.length === 0 ? <EmptyMini>Nobody was on work from home in these pay months.</EmptyMini> : (
                <div className="tbl-wrap">
                  <table>
                    <thead><tr><th>Employee</th><th>Department</th><th>From home since</th><th>Pay month</th><th>Days from home</th><th>LOP days</th><th>Gross</th><th>Net pay</th><th>Salary</th></tr></thead>
                    <tbody>
                      {wfh.rows.map((r) => (
                        <tr key={`${r.employeeId} ${r.month}`}>
                          <td><b>{r.name}</b><div className="small-muted">{r.code}</div></td>
                          <td className="cell-muted">{r.department || '—'}</td>
                          <td className="cell-muted">{r.since ? r.since.split('-').reverse().join('-') : '—'}</td>
                          <td className="cell-muted">{payMonthName(r.month)}</td>
                          <td>{r.daysFromHome}</td>
                          <td>{r.lopDays === null ? '—' : r.lopDays}</td>
                          <td>{r.gross === null ? '—' : inr(r.gross)}</td>
                          <td><b>{r.net === null ? '—' : inr(r.net)}</b></td>
                          <td className="cell-muted">{r.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {wfh.rows.length > 0 && <div className="small-muted" style={{ marginTop: 8 }}>The people on the work-from-home list show in every pay month that holds their pay, also before their first day. Days from home count only from that day. These people are still inside the other boxes above. Gross and Net here are from the payslip, or from the calculated salary where no payslip is out yet.</div>}
            </Panel>
          )}
          {fnfOpen && (
            <Panel style={{ marginTop: 10 }}>
              <PanelHead title={`Full & Final — ${fnfOpen === 'Pending' ? 'Pending' : fnfOpen === 'Processed' ? 'Completed' : 'All'} (${fnfOf(fnfOpen).length})`}>
                <button type="button" className="btn btn-sm" onClick={() => setFnfOpen('')}>Close</button>
              </PanelHead>
              {fnfOf(fnfOpen).length === 0 ? <EmptyMini>Nothing here.</EmptyMini> : fnfOf(fnfOpen).map(fnfRow)}
            </Panel>
          )}
          </>)}
        />
      </div>

      <TwoCol style={{ marginTop: 14 }}>
        {/* ① Reference salary structure — the Standard Package, live */}
        <ReferenceStructure defaultBonus={policy?.bonusFixedMonthly} />

        {/* ② Quick actions + attendance policy */}
        <Panel>
          <PanelHead title="② Quick Actions" />
          <div style={{ padding: '12px 18px 16px' }}>
            <div className="filter-row" style={{ marginBottom: 10 }}>
              <PayrollMonthSelect style={{ flex: 1 }} value={runMonth} onChange={setRunMonth} />
              <button className="btn btn-sm" onClick={() => goTab('process')}>Preview</button>
              <button className="btn btn-primary btn-sm" onClick={runPayroll}>Run Payroll</button>
            </div>
            {message && <div className="small-muted" style={{ marginBottom: 8 }}>{message}</div>}
            <div className="cell-muted" style={{ fontSize: 12, lineHeight: 1.6 }}>
              Pay follows attendance: days marked Present or on approved Leave are paid, days marked Absent are deducted as Loss of Pay
              (monthly gross ÷ working days × LOP days), and each check-in later than the grace period beyond the free monthly allowance
              costs half a day's pay (from the payroll month where a Late coming rule is switched on in Payroll policy, every N late arrivals count as LOP days instead).
              Employees with no salary structure are skipped, never paid a default.
            </div>
            {policy && (
              <>
                <SectionLabel style={{ color: 'var(--blue)', margin: '12px 0 4px' }}>How attendance affects pay</SectionLabel>
                {cb('unmarkedDaysUnpaid', 'Unmarked working days are unpaid')}
                {cb('weekendsPaid', 'Week-off days are paid (pay basis = every calendar day; off: Monday to Saturday)')}
                {cb('payByHours', 'Pay by hours worked')}
                {cb('halfDayBySession', 'Half day is measured by session')}
                <div className="grid-2" style={{ marginTop: 10 }}>
                  {numIn('sessionSplit', 'Session split time', 'time')}
                  {numIn('fullDayHours', 'Minimum hours for a full day')}
                  {numIn('halfDayHours', 'Minimum hours for a half day')}
                  {numIn('paidLeaveDaysPerMonth', 'Paid leave days per month')}
                </div>
                <div className="cell-muted" style={{ fontSize: 12, lineHeight: 1.6, marginTop: 8 }}>
                  A working day with no attendance record counts as Loss of Pay. {policy.paidLeaveDaysPerMonth} approved leave day(s)
                  a month are paid. Further approved leave that month is deducted.
                </div>
              </>
            )}
          </div>
        </Panel>
      </TwoCol>

      {/* Payroll cycle (16th to 15th, named after the month it ends in) + absent without leave. */}
      <PayrollCycleCard isAdmin={isAdmin} />

      {/* Full & Final settlements — kept from main; the prototype only counts them. */}
      <Panel>
        <PanelHead title="Full & Final Settlements">
          {fnf.length > 0 && (
            <Combo value={fnfStatus} onChange={(e) => setFnfStatus(e.target.value)} style={{ width: 'auto' }} aria-label="Status" title="Status">
              <option value="">All statuses</option>
              <option value="Pending">Pending</option>
              <option value="Processed">Completed</option>
            </Combo>
          )}
        </PanelHead>
        {fnf.length === 0 ? <EmptyMini>No F&F requests yet.</EmptyMini> : fnfOf(fnfStatus).length === 0 ? (
          <EmptyMini>No F&F requests match this status. <button type="button" className="btn btn-sm" onClick={() => setFnfStatus('')}>Clear filters</button></EmptyMini>
        ) : fnfOf(fnfStatus).map(fnfRow)}
      </Panel>

      {/* The employees' salary structures (package / stipend) are on the Salary Structure tab only (founder 2026-12-11: they showed twice). */}
    </div>
  );
}

// THE DASHBOARD HAS TWO TABS (founder 2026-12-02: "payroll module lo report ane tab separate ga em vodhu, dashboard lo report ane tab ani
// pettu"): Overview - what the Dashboard always was - and Report - what used to be the page's own Reports tab. A login that only sees its
// own salary structure keeps the one screen it had.
function DashboardTab({ canRun, isAdmin, goTab, canViewLedger, startOn = 'overview' }) {
  const [inner, setInner] = useState(startOn);
  if (!canRun) return <><DashboardOverview canRun={canRun} isAdmin={isAdmin} goTab={goTab} /><BenefitsFold /><BudgetFold /></>;
  return (
    <TabsPage
      embedded
      value={inner}
      onChange={setInner}
      tabs={[
        { key: 'overview', label: 'Overview', element: <DashboardOverview canRun={canRun} isAdmin={isAdmin} goTab={goTab} /> },
        { key: 'report', label: 'Report', element: <><ReportsTab canRun={canRun} canViewLedger={canViewLedger} /><BudgetFold /></> },
      ]}
    />
  );
}

// ---- The Report tab of the Dashboard (it was the page's Reports tab until 2026-12-02) ----------------------

function ReportsTab({ canRun, canViewLedger }) {
  usePayrollCycle();
  const [data, setData] = useState(null);

  useEffect(() => { if (canRun) api.get('/payroll/reports').then((res) => setData(res.data)); }, [canRun]);

  if (!canRun) return <div className="small-muted">Payroll reports aren't included in your role's permissions.</div>;
  if (!data) return <div className="small-muted">Loading…</div>;

  const c = data.comparison;
  const direction = c ? (c.delta > 0 ? `${inr(Math.abs(c.delta))} more than` : c.delta < 0 ? `${inr(Math.abs(c.delta))} less than` : 'exactly the same as') : '';

  return (
    <div>
      <Panel style={{ marginTop: 16 }}>
        <PanelHead title="AI Monthly Comparison" />
        {c ? (
          <div style={{ padding: '12px 18px' }}>
            <div style={{ fontSize: 13, lineHeight: 1.7 }}>
              <b>{c.current.period}</b> paid out <b>{inr(c.current.net)}</b>, {direction} <b>{c.previous.period}</b>
              {c.pct ? ` (${c.pct > 0 ? '+' : ''}${c.pct}%)` : ''}.{' '}
              {c.headcountDelta === 0
                ? `Headcount was unchanged at ${c.current.employees}.`
                : `Headcount ${c.headcountDelta > 0 ? 'rose' : 'fell'} by ${Math.abs(c.headcountDelta)} to ${c.current.employees}.`}
            </div>
          </div>
        ) : <EmptyMini>Need at least two months of payroll runs to compare.</EmptyMini>}
      </Panel>

      <Panel style={{ marginTop: 16 }}>
        <PanelHead title="Payroll by Period" />
        {data.byPeriod.length === 0 ? <EmptyMini>No payroll runs yet.</EmptyMini> : (
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>Period</th><th>Employees</th><th>Gross</th><th>Deductions</th><th>Late Cuts</th><th>Net Payout</th></tr></thead>
              <tbody>
                {data.byPeriod.map((r) => (
                  <tr key={r.id}>
                    <td><b>{monthHeading(r.month)}</b></td>
                    <td className="cell-muted">{r.employees}</td>
                    <td className="cell-muted">{inr(r.gross)}</td>
                    <td className="cell-muted">{inr(r.deductions)}</td>
                    <td className="cell-muted">{inr(r.lateCuts)}</td>
                    <td><b>{inr(r.net)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel style={{ marginTop: 16 }}>
        <PanelHead title="Monthly Payout by Department" />
        {data.byDepartment.length === 0 ? <EmptyMini>No employees.</EmptyMini> : data.byDepartment.map((d) => (
          <AssignRow key={d.department}>
            <span>{d.department} <span className="cell-muted" style={{ fontSize: 11.5 }}>— {d.employees} employee(s)</span></span>
            <b>{inr(d.net)}</b>
          </AssignRow>
        ))}
      </Panel>

      {/* SPEC B §8 — statutory compliance, and (for Accounts / SA / Admin) the
          HRMS-vs-ledger reconciliation that also lives under Accounts. */}
      <CompliancePanel />
      {canViewLedger && <ReconciliationPanel />}
    </div>
  );
}

// ---- Tab 3: Salary Structure (reference card, CTC split config, per-employee structures) ----

const SPLIT_FIELDS = [
  ['basicPctOfCtc', 'Basic % of CTC', '%'],
  ['hraPctOfBasic', 'HRA % of Basic', '%'],
  ['bonusFixedMonthly', 'Bonus (fixed, ₹ per month)', ''],
  ['employeePfPctOfBasic', 'Employee PF % of Basic', '%'],
  ['employerPfPctOfBasic', 'Employer PF % of Basic', '%'],
  ['employeePfMonthlyCap', 'Employee PF monthly cap (₹, 0 = no cap)', ''],
  ['employerPfMonthlyCap', 'Employer PF monthly cap (₹, 0 = no cap)', ''],
  ['gratuityPctOfBasic', 'Gratuity % of Basic', '%'],
  // SPEC B statutory settings (ESI applies only while gross ≤ the ceiling; 0 turns ESI off).
  ['esiEmployeePct', 'ESI employee % of gross', '%'],
  ['esiEmployerPct', 'ESI employer % of gross', '%'],
  ['esiGrossCeiling', 'ESI applies up to a monthly gross of (₹)', ''],
  ['tdsDefaultPctOfGross', 'Default TDS % of gross (when a structure has no TDS figure)', '%'],
];

function ptSlabText(slab) {
  if (!Array.isArray(slab)) return '';
  const rows = [...slab].sort((a, b) => a.above - b.above);
  return rows.map((r, i) => {
    const next = rows[i + 1];
    const range = next ? `${inr(r.above + (r.above ? 1 : 0))} – ${inr(next.above)}` : `above ${inr(r.above)}`;
    return `${range}: ${inr(r.tax)}`;
  }).join(' · ');
}

function StructureTab({ canRun, isAdmin }) {
  const [policy, setPolicy] = useState(null);
  const [key, setKey] = useState(0);

  useEffect(() => { if (canRun) api.get('/payroll/policy').then((res) => setPolicy(res.data)); }, [canRun, key]);

  async function editSplit(field, label) {
    const v = prompt(`New value for ${label}`, policy[field]);
    if (v === null) return;
    await api.put('/payroll/ctc-settings', { [field]: Number(v) || 0 });
    setKey((k) => k + 1);
  }

  if (!canRun) return <div className="small-muted">Salary structures aren't included in your role's permissions.</div>;

  return (
    <div>
      <TwoCol>
        <ReferenceStructure key={`ref-${key}`} defaultBonus={policy?.bonusFixedMonthly} />
        <Panel>
          <PanelHead title="CTC Split Configuration" />
          <div style={{ padding: '10px 18px 0', fontSize: 12 }} className="cell-muted">
            These rules fill every salary structure when HR sets a CTC. Special Allowance always takes whatever is left, so the pieces add up to the CTC exactly. Saved structures keep their figures until HR edits that employee.
          </div>
          {policy && SPLIT_FIELDS.map(([field, label, suffix]) => (
            <AssignRow key={field}>
              <span>{label}</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <b>{policy[field]}{suffix}</b>
                {isAdmin && <button className="btn btn-sm" onClick={() => editSplit(field, label)}>Edit</button>}
              </span>
            </AssignRow>
          ))}
          {policy?.ptSlab && (
            <AssignRow>
              <span>Professional Tax ({policy.ptState} slab, on monthly gross)</span>
              <span className="cell-muted" style={{ fontSize: 12, textAlign: 'right' }}>{ptSlabText(policy.ptSlab)}</span>
            </AssignRow>
          )}
        </Panel>
      </TwoCol>
      <SalaryStructures isAdmin={isAdmin} onChanged={() => setKey((k) => k + 1)} />
      <SalaryStructuresTable key={key} canEdit={canRun} defaultBonus={policy?.bonusFixedMonthly} />
    </div>
  );
}

// ---- Tab 4: Process Payroll (preview, then confirm) -------------------------

const runStatusOf = (r) => (r.perEmployee ? r.status : (r.status === 'Paid' ? 'Paid' : 'Processed'));
const RUN_FIELDS = [
  { key: 'year', label: 'Year', get: (r) => String(r.month || '').slice(0, 4), primary: true },
  { key: 'status', label: 'Status', get: runStatusOf, primary: true },
];

// ONE VIEW (founder 2026-10-28: "run payroll, payroll records ani kakunda clear ga okka tab"): pick the month,
// press Calculate, and the month's salaries are in ONE table (PayrollRunBoard) with Edit / Details / History on
// every row and the submit / approve / post / paid / export buttons above it.
function ProcessTab({ canRun, canSeeRuns }) {
  const [month, setMonth] = useSuggestedMonth();
  const [runs, setRuns] = useState([]);
  const [error, setError] = useState('');
  const [boardKey, setBoardKey] = useState(0);

  function loadRuns() { if (canRun) api.get('/payroll/runs').then((res) => setRuns(res.data)).catch(() => setRuns([])); }
  useEffect(() => { if (canRun) loadRuns(); }, [canRun]); // eslint-disable-line react-hooks/exhaustive-deps

  async function markPaid(id) {
    setError('');
    try { await api.patch(`/payroll/runs/${id}/paid`); } catch (err) { setError(err.response?.data?.error || 'Could not mark the run paid'); }
    loadRuns();
  }

  const runsLf = useListFilters(runs, RUN_FIELDS);
  const runsCf = useClientFilters('payruns', runsLf.rows, { month: (r) => `${String(r.month || '').slice(0, 7)}-01`, net: (r) => r.totalNet }, null, { noun: 'runs' });
  const runsPage = usePaged(runsCf.rows);

  if (!canRun && !canSeeRuns) return <div className="small-muted">Payroll processing isn't included in your role's permissions.</div>;

  return (
    <div>
      <PanelPad style={{ marginTop: 16 }}>
        <div className="field" style={{ maxWidth: 320, marginBottom: 0 }}>
          <label>Payroll month</label>
          <PayrollMonthSelect value={month} onChange={(m) => { setMonth(m); setBoardKey((k) => k + 1); }} />
        </div>
        {error && <div className="error-text">{error}</div>}
      </PanelPad>

      <PayrollRunBoard month={month} reloadKey={boardKey} onChanged={loadRuns} />

      {canRun && (
      <Panel style={{ marginTop: 16 }}>
        <PanelHead title="Payroll history" />
        {runs.length > 0 && <div style={{ padding: '12px 18px 0' }}><ListFilterBar lf={runsLf} storageKey="payroll-history" noun="runs" />{runsCf.bar}</div>}
        {runs.length === 0 ? <EmptyMini>No payroll has been processed yet.</EmptyMini> : runsCf.rows.length === 0 ? <ListEmpty lf={runsLf} noun="runs" /> : (
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>Month</th><th>Employees</th><th>Total Gross</th><th>Total Net</th><th>Status</th><th>Accounts</th><th>Processed On</th></tr></thead>
              <tbody>
                {runsPage.slice.map((r) => (
                  <tr key={r.id}>
                    <td>{monthHeading(r.month)}</td>
                    <td className="cell-muted">{r.employees}</td>
                    <td className="cell-muted">{inr(r.totalGross)}</td>
                    <td className="cell-muted">{inr(r.totalNet)}</td>
                    <td>
                      {r.perEmployee ? (
                        <>
                          <span className={`status ${r.status === 'Paid' ? 'active' : 'pending'}`}>{r.status}</span>
                          {' '}<button className="btn btn-sm" onClick={() => { setMonth(r.month); setBoardKey((k) => k + 1); }}>Open</button>
                        </>
                      ) : (
                        <>
                          <span className={`status ${r.status === 'Paid' ? 'active' : 'pending'}`}>{r.status === 'Paid' ? 'Paid' : 'Processed'}</span>
                          {r.status !== 'Paid' && <> <button className="btn btn-sm" onClick={() => markPaid(r.id)}>Mark paid</button></>}
                        </>
                      )}
                    </td>
                    <td>{r.accountsPosted == null ? <span className="cell-muted">—</span> : r.accountsPosted ? <span className="lb-badge green">Posted to Accounts</span> : <span className="lb-badge grey">Not posted</span>}</td>
                    <td className="cell-muted">{r.processedAt ? new Date(r.processedAt).toISOString().slice(0, 10) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {runsPage.total > 0 && <Pager page={runsPage} noun="runs" />}
      </Panel>
      )}
    </div>
  );
}

// ---- Tab 5: Payslips --------------------------------------------------------

function PayslipsTab({ seesOthers }) {
  usePayrollCycle(); // so "Sep 2026 payroll · 16 Aug – 15 Sep" shows as soon as the dates are known
  const [payslips, setPayslips] = useState([]);
  const [viewing, setViewing] = useState(null);
  const [lopSlip, setLopSlip] = useState(null); // payslip whose LOP dates are open
  const [error, setError] = useState('');
  // A person's OWN payslips on a phone-width screen are cards with a big Download PDF button; the table stays everywhere else.
  const phoneOwn = useMediaQuery(PHONE_MQ) && !seesOthers;

  useEffect(() => { api.get('/payroll').then((res) => setPayslips(res.data)); }, []);

  // Search · Department · Month | More: Pay type — the employee filters only
  // for a login that sees other people's payslips.
  const months = [...new Set(payslips.map((p) => p.month).filter(Boolean))].sort().reverse();
  const lf = useListFilters(payslips, [
    { key: 'q', type: 'search', placeholder: 'Search employee name or ID…', get: (p) => `${p.employee?.employeeCode || ''} ${p.employee?.name || ''}`, show: seesOthers },
    { key: 'department', label: 'Department', get: (p) => p.employee?.department, primary: true, show: seesOthers },
    { key: 'month', label: 'Month', options: months.map((m) => ({ value: m, label: monthHeading(m) })), get: (p) => p.month, primary: true },
    { key: 'payMode', label: 'Pay type', allLabel: 'All pay types', get: (p) => p.payMode || 'Package' },
    // Employee status: on offer, but the register keeps opening on everybody - a payslip belongs to a month the person worked, and the
    // payroll desk looks months up by the month (founder 2026-11-14: payroll of a month in which someone left is left as it was).
    { ...employeeStatusField({ key: 'empStatus', get: (p) => p.employee?.employmentStatus }), show: seesOthers },
  ], {
    sorts: [
      { key: 'month', label: 'Newest month first', cmp: (a, b) => String(b.month || '').localeCompare(String(a.month || '')) || String(a.employee?.name || '').localeCompare(String(b.employee?.name || '')) },
      ...(seesOthers ? [{ key: 'name', label: 'Employee A–Z', cmp: (a, b) => String(a.employee?.name || '').localeCompare(String(b.employee?.name || '')) }] : []),
      { key: 'net', label: 'Net (high to low)', cmp: (a, b) => (Number(b.netPay) || 0) - (Number(a.netPay) || 0) },
    ],
  });
  const filtered = lf.rows;
  const page = usePaged(filtered);
  const totalDed = (p) => (p.deductions || 0) + (p.lopDeduction || 0) + (p.lateCut || 0);

  return (
    <Panel style={{ marginTop: 16 }}>
      <PanelHead title={seesOthers ? 'Payslips' : 'My Payslips'} />
      {payslips.length > 0 && !phoneOwn && (
        <div style={{ padding: '12px 18px 0' }}>
          <ListFilterBar
            lf={lf} storageKey="payroll-payslips" noun="payslips"
            // The export takes the same filters (routes/insights.js payslips()).
            // Export all (these filters) · Export one employee; Import is
            // shown disabled with the reason — payslips come from the run.
            extra={seesOthers
              ? <DataIoBar ioKey="payslips" exportUrl="/insights/payroll/export" params={lf.params} showImport={false} />
              // An employee exports their own payslip register (the server
              // pins it to their own record). Each payslip also has its PDF.
              : <ExportMenu url="/insights/payroll/export" params={{ mine: '1' }} label="Export my payslips" />}
          />
        </div>
      )}
      {error && <div className="error-text" style={{ padding: '0 18px' }}>{error}</div>}
      {payslips.length === 0 ? <EmptyMini>{seesOthers ? 'No payslips generated yet — run payroll from the Process Payroll tab.' : 'No payslips yet — they appear here once payroll is run for a month.'}</EmptyMini> : phoneOwn ? (
        <PayslipPhoneList
          payslips={payslips}
          monthHeading={monthHeading}
          inr={inr}
          totalDed={totalDed}
          onView={setViewing}
          onDownload={(p) => downloadPayslipPdf({ id: p.id, month: p.month, employee: p.employee, provisional: p.provisional })}
        />
      ) : filtered.length === 0 ? <ListEmpty lf={lf} noun="payslips" /> : (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>Period</th><th>Code</th><th>Employee</th><th>Pay Type</th><th>Gross</th><th>Deductions</th><th>LOP Days</th><th>Net</th><th></th></tr></thead>
            <tbody>
              {page.slice.map((p) => (
                <tr key={p.id}>
                  <td>{monthHeading(p.month)}{p.provisional && <> <span className="ps-prov" data-testid="payslip-provisional" title="Calculated, not yet approved. The figures can still change.">Provisional</span></>}</td>
                  <td><b>{p.employee?.employeeCode || '—'}</b></td>
                  <td>{p.employee?.name}<EmployeeStatusTag employee={p.employee} /></td>
                  <td className="cell-muted">{p.payMode || 'Package'}</td>
                  <td className="cell-muted">{inr(p.gross)}</td>
                  <td className="cell-muted">{inr(totalDed(p))}</td>
                  <td className="cell-muted"><LopLink value={p.lopDays} onOpen={() => setLopSlip(p.id)} /></td>
                  <td><b>{inr(p.netPay)}</b></td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn btn-sm" onClick={() => setViewing(p.id)}>View</button>{' '}
                    <button
                      className="btn btn-sm"
                      onClick={() => { setError(''); downloadPayslipPdf({ id: p.id, month: p.month, employee: p.employee, provisional: p.provisional }).catch(() => setError('Could not download the payslip.')); }}
                    >
                      PDF
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page.total > 0 && !phoneOwn && <Pager page={page} noun="payslips" />}
      {viewing && <PayslipView payslipId={viewing} onClose={() => setViewing(null)} />}
      {lopSlip && <LopBreakdown payslipId={lopSlip} onClose={() => setLopSlip(null)} />}
    </Panel>
  );
}

export default function Payroll() {
  const { user } = useAuth();
  const canRun = canRunPayroll(user);
  const isAdmin = hasAdminAccess(user);
  // `export` without `create` is the view-only oversight (Manager / Assistant
  // Manager): payslips inside their scope, nothing to run or edit.
  const viewOnly = !canRun && can(user, 'hrms', 'hrms', 'Payroll & Compensation', 'export');
  // SPEC B: who sees the month's payroll records without running payroll —
  // approvers (incl. an Accounts role with approve), Accounts (sync / mark
  // paid) and the view-only oversight roles.
  const canSeeRuns = canRun || viewOnly
    || can(user, 'hrms', 'hrms', 'Payroll & Compensation', 'approve')
    || can(user, 'accounts', 'accounts', 'Journal & Ledger', 'view');
  const [tab, setTab] = useState(() => { try { return new URLSearchParams(window.location.search).get('tab') === 'payslips' ? 'payslips' : 'dashboard'; } catch { return 'dashboard'; } });
  // an old /payroll?tab=reports link still lands on the report: it is the Dashboard's Report tab now
  const dashboardStart = (() => { try { return new URLSearchParams(window.location.search).get('tab') === 'reports' ? 'report' : 'overview'; } catch { return 'overview'; } })();

  const banner = isAdmin
    ? <ScopeNote amber>Full, unrestricted access — configures pay structures, processes/approves any run, organization-wide.</ScopeNote>
    : canRun
      ? <ScopeNote>Sets salary structures and runs payroll for the employees inside your scope.</ScopeNote>
      : viewOnly
        ? <ScopeNote>View only — payslips inside your scope. Salary structures and payroll runs are managed by HR / Accounts.</ScopeNote>
        : <ScopeNote>You are seeing your own salary structure and payslips only. Pay structures are set by HR.</ScopeNote>;

  return (
    <TabsPage
      title="Payroll Management"
      subtitle={<>Signed in as: <b>{user?.name}</b></>}
      banner={banner}
      value={tab}
      onChange={setTab}
      tabs={[
        { key: 'dashboard', label: canRun ? 'Dashboard' : 'My Salary Structure', element: <DashboardTab canRun={canRun} isAdmin={isAdmin} goTab={setTab} canViewLedger={can(user, 'accounts', 'accounts', 'Journal & Ledger', 'view')} startOn={dashboardStart} /> },
        ...(canRun ? [
          { key: 'structure', label: 'Salary Structure', element: <><StructureTab canRun={canRun} isAdmin={isAdmin} /><BenefitsFold /></> },
          { key: 'process', label: 'Process Payroll', element: <><ProcessTab canRun={canRun} canSeeRuns={canSeeRuns} /><CutoffFold /></> },
        ] : []),
        ...(!canRun && canSeeRuns ? [
          { key: 'process', label: viewOnly ? 'Payroll Runs' : 'Approve & Pay', element: <ProcessTab canRun={false} canSeeRuns /> },
          { key: 'compliance', label: 'Compliance', element: <CompliancePanel /> },
        ] : []),
        { key: 'payslips', label: canRun || viewOnly ? 'Payslips' : 'My Payslips', element: <PayslipsTab seesOthers={canRun || viewOnly} /> },
      ]}
    />
  );
}
