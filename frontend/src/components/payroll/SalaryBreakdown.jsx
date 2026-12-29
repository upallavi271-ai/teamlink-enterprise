// THE SALARY BREAKUP IN THE DETAILS WINDOW (founder 2026-11-27: "give me the clear salary break down on the process payroll in detail
// button"): the big figures first, then the days, what was earned part by part, what was cut, the take-home, and what the company pays
// on top. Every figure comes from the server (backend utils/payrollSalaryLines.js), from the stored record: nothing is worked out here.
import { LopLink } from './LopBreakdown.jsx';

// rupees; paise only when there are any (pay-register months)
const rs = (n) => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return `${v < 0 ? '−' : ''}₹${Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
};
const dayCount = (n) => `${Math.round((Number(n) || 0) * 100) / 100}`;
const shortDay = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');

function Tile({ label, value, note, strong }) {
  return (
    <div className={`psb-tile${strong ? ' strong' : ''}`}>
      <span>{label}</span>
      <b>{value}</b>
      {note && <small>{note}</small>}
    </div>
  );
}

export default function SalaryBreakdown({ entry: e, lines: l, onLop, ctcNote }) {
  const join = e.join;
  const lopDays = join ? join.lopDays : l.days.unpaidDays;
  const cutAnything = l.totals.cut !== 0;
  // Older salary records split the CTC into salary + company PF + gratuity only, so the company ESI was paid on top of the CTC; from
  // 2026-12-15 the company ESI is inside the CTC (founder). Same figures the Details window already shows.
  const ctc = Number(e.monthlyCtc) || 0;
  const esiCo = Number((l.employer.find((x) => x.key === 'esiEmployer') || {}).amount) || 0;
  const ctcPlusEsi = Math.round((ctc + esiCo) * 100) / 100;
  const matchesOld = Math.abs(ctcPlusEsi - Number(l.costThisMonth)) <= 1; // a record from before the ESI went inside the CTC (2026-12-15)
  const matchesNew = !matchesOld && Math.abs(ctc - Number(l.costThisMonth)) <= 1; // the company ESI is inside the CTC
  // A month with unpaid days: walk from the full-month cost (= the Monthly CTC) down to this month's cost, so the two can be compared.
  const fm = l.fullMonth;
  const short = fm ? Math.round((fm.cutSalary + fm.notDueCompany) * 100) / 100 : 0;
  const walkInside = !!fm && ctc > 0 && Math.abs(fm.cost - ctc) <= 1;
  const walkOnTop = !!fm && ctc > 0 && fm.esi > 0 && !walkInside && Math.abs(fm.cost - (ctc + fm.esi)) <= 1;
  const walk = (walkInside || walkOnTop) && short > 0.5 && Math.abs(fm.cost - short - Number(l.costThisMonth)) <= 1;
  return (
    <div className="psb" data-testid="salary-breakdown">
      <div className="psb-tiles">
        <Tile label="Monthly CTC" value={e.monthlyCtc ? rs(e.monthlyCtc) : '—'} note={ctcNote} />
        <Tile label="Full-month salary (gross)" value={rs(l.totals.full)} />
        <Tile label="Earned this month" value={rs(l.totals.earned)} note={cutAnything ? `${rs(l.totals.cut)} cut for unpaid days` : 'Nothing cut for days'} />
        <Tile label="Deductions" value={rs(l.deductionsTotal)} />
        <Tile label="Take-home (net pay)" value={rs(l.netPay)} strong />
      </div>

      <h4>Days</h4>
      <div className="psb-days" data-testid="psb-days">
        {join
          ? <span><b>{dayCount(join.daysFromJoining)}</b> {join.leftOn ? <>days up to the last working day ({shortDay(join.leftOn)})</> : <>days from {join.word} ({shortDay(join.joinedOn)})</>}</span>
          : <span><b>{dayCount(l.days.workingDays)}</b> days in the pay period</span>}
        <i>−</i>
        <span><b>{onLop ? <LopLink value={lopDays} onOpen={onLop} title="See which dates were counted as loss of pay, and why" /> : dayCount(lopDays)}</b> loss of pay (LOP)</span>
        <i>=</i>
        <span className="psb-paid"><b>{dayCount(l.days.paidDays)}</b> paid days</span>
      </div>
      <div className="psb-note">{l.imported ? 'Days from the pay register.' : e.attendanceSource === 'OVERRIDE' ? 'Days typed or imported by HR.' : 'Days from the attendance module.'}{onLop && lopDays > 0 ? ' Click the LOP number to see the dates.' : ''}</div>

      <h4>Earnings</h4>
      <div className="psb-scroll">
        <table className="psb-table" data-testid="psb-earnings">
          <thead><tr><th>Salary part</th><th>Full month</th><th>Cut for unpaid days</th><th>Earned</th></tr></thead>
          <tbody>
            {l.earnings.map((x) => (
              <tr key={x.key}><td>{x.label}</td><td>{x.full ? rs(x.full) : '—'}</td><td className={x.cut ? 'psb-cut' : 'psb-zero'}>{x.cut ? `− ${rs(x.cut)}` : '—'}</td><td>{rs(x.earned)}</td></tr>
            ))}
          </tbody>
          <tfoot><tr><td>Total</td><td>{rs(l.totals.full)}</td><td className={l.totals.cut ? 'psb-cut' : 'psb-zero'}>{l.totals.cut ? `− ${rs(l.totals.cut)}` : '—'}</td><td>{rs(l.totals.earned)}</td></tr></tfoot>
        </table>
      </div>
      {join && <div className="psb-note">The cut is {rs(join.amounts.beforeJoining)} for {join.leftOn ? (join.joinedBefore ? 'the days before joining and after leaving' : 'the days after leaving') : `the days before ${join.word}`} and {rs(join.amounts.lop)} for loss of pay.</div>}
      {Number(e.incentive) > 0 && <div className="psb-note">Incentive: recruiter joinings, given by Super Admin.</div>}

      <h4>Deductions (cut from the salary)</h4>
      <div className="psb-scroll">
        <table className="psb-table psb-ded" data-testid="psb-deductions">
          <thead><tr><th>Deduction</th><th>How it is worked out</th><th>Amount</th></tr></thead>
          <tbody>
            {l.deductions.map((x) => (
              <tr key={x.key}><td>{x.label}</td><td className="psb-how">{x.how}</td><td className={x.amount ? undefined : 'psb-zero'}>{rs(x.amount)}</td></tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan="2">Total deductions</td><td>{rs(l.deductionsTotal)}</td></tr></tfoot>
        </table>
      </div>

      <div className="psb-net" data-testid="psb-net">
        <span>Earned {rs(l.totals.earned)} − deductions {rs(l.deductionsTotal)}</span>
        <b>Take-home {rs(l.netPay)}</b>
      </div>
      {!l.addsUp && (
        <div className="error-text" data-testid="psb-gap">
          {l.imported
            ? `These are the pay register's own figures: its net pay is ${rs(Math.abs(l.gap))} ${l.gap > 0 ? 'more' : 'less'} than earned minus deductions.`
            : `The stored figures differ by ${rs(Math.abs(l.gap))} from the net pay. Open Edit and check this record.`}
        </div>
      )}

      <h4>Paid by the company on top (not cut from the salary)</h4>
      <div className="psb-scroll">
        <table className="psb-table psb-two" data-testid="psb-employer">
          <tbody>
            {l.employer.map((x) => (
              <tr key={x.key}><td>{x.label}</td><td className={x.amount ? undefined : 'psb-zero'}>{rs(x.amount)}</td></tr>
            ))}
          </tbody>
          <tfoot><tr><td>Cost to the company this month (earned + company share)</td><td>{rs(l.costThisMonth)}</td></tr></tfoot>
        </table>
      </div>
      {walk && (
        <div className="psb-ctcsum" data-testid="psb-ctc-walk">
          <table className="psb-table psb-two">
            <tbody>
              <tr>
                <td>Cost of a full month: salary {rs(fm.salary)} + company PF {rs(fm.pf)}{fm.esi > 0 ? ` + company ESI ${rs(fm.esi)}` : ''}{fm.gratuity > 0 ? ` + gratuity ${rs(fm.gratuity)}` : ''}</td>
                <td>{rs(fm.cost)}</td>
              </tr>
              {fm.cutSalary > 0 && <tr><td>{join ? 'Salary not paid (days before joining / after leaving, and loss of pay)' : `Salary not paid for ${dayCount(lopDays)} unpaid day${Number(lopDays) === 1 ? '' : 's'}`}</td><td className="psb-cut">− {rs(fm.cutSalary)}</td></tr>}
              {fm.notDueCompany > 0 && <tr><td>Company PF{fm.esi > 0 ? ' and ESI' : ''} not due on those days</td><td className="psb-cut">− {rs(fm.notDueCompany)}</td></tr>}
            </tbody>
            <tfoot><tr><td>Cost to the company this month</td><td>{rs(l.costThisMonth)}</td></tr></tfoot>
          </table>
          <div className="psb-note">
            {walkInside
              ? `The cost of a full month is the Monthly CTC (${rs(ctc)}): the company PF${fm.esi > 0 ? ', the company ESI' : ''}${fm.gratuity > 0 ? ' and the gratuity' : ''} are inside it. This month is less because of the unpaid days.`
              : `The cost of a full month is the Monthly CTC (${rs(ctc)}) + the company ESI (${rs(fm.esi)}) paid on top: this salary record was made before the company ESI was put inside the CTC. This month is less because of the unpaid days.`}
          </div>
        </div>
      )}
      {!walk && ctc > 0 && esiCo > 0 && (
        <div className="psb-ctcsum" data-testid="psb-ctc-esi">
          {matchesOld && (
            <>
              <div className="psb-ctcsum-eq"><span>Monthly CTC {rs(ctc)} + company ESI {rs(esiCo)}</span><b>= {rs(ctcPlusEsi)}</b></div>
              <div className="psb-note">This salary record was made before the company ESI was put inside the CTC: the CTC covers the salary, the company PF and the gratuity, and the company ESI is paid on top.</div>
            </>
          )}
          {matchesNew && (
            <>
              <div className="psb-ctcsum-eq"><span>Cost to the company = Monthly CTC</span><b>{rs(ctc)}</b></div>
              <div className="psb-note">The company PF, the company ESI ({rs(esiCo)}) and the gratuity are all inside the Monthly CTC.</div>
            </>
          )}
          {!matchesOld && !matchesNew && (
            <div className="psb-note">This month the earned salary is not the full month, so the cost above is not exactly the Monthly CTC ({rs(ctc)}).</div>
          )}
        </div>
      )}
    </div>
  );
}
