import './payroll.css';

// ---------------------------------------------------------------------------
// SALARY STRUCTURE CARD — the user's reference layout, used for both
//   - the Standard Package reference on Payroll → Dashboard / Salary Structure
//     (an illustrative example, recalculated live from a CTC input), and
//   - an employee's OWN structure (Payroll & Compensation, employee side),
//     with their real, stored figures.
//
// `b` is the backend's breakup shape (backend utils/salaryRules.js):
//   { basic, hra, bonus, special, gross, employeePf, professionalTax,
//     deductions, net, employerPf, gratuity, ctcCheck, valid }
// A salary on an extra structure also has `lines` = { earnings, deductions }
// ([{ label, amount }]): the card lists those names instead of the standard ones.
// A stipend has no components: pass `stipend` instead and the card shows the
// flat amount as both earnings and net pay.
// ---------------------------------------------------------------------------

export const rupees = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const minus = (n) => `−${rupees(n)}`;

function Row({ label, value, total, ded }) {
  return (
    <div className={`ss-row${total ? ' total' : ''}${ded ? ' ded' : ''}`}>
      <span>{label}</span>
      <span className="ss-amt">{value}</span>
    </div>
  );
}

// ESI, TDS and other deductions: only for figures the server worked out with every cut (`takeHome`), and only when there is one.
function OwnCuts({ x }) {
  return (
    <>
      {x.esi > 0 && <Row label="ESI (Employee State Insurance)" value={minus(x.esi)} ded />}
      {x.tds > 0 && <Row label="TDS (Income Tax)" value={minus(x.tds)} ded />}
      {x.otherExtra > 0 && <Row label="Other Deductions" value={minus(x.otherExtra)} ded />}
    </>
  );
}

export default function SalaryStructureCard({
  b, stipend, stipendCuts, title = 'Salary Structure', subtitle, controls, footer, empty,
}) {
  const isStipend = stipend != null;
  // The company's ESI is listed when it is one of the pieces of the CTC total under it (older records keep it outside the CTC).
  const esiInCtc = !!b && !isStipend && b.esiEmployer > 0
    && Math.abs(b.gross + (b.employerPf || 0) + (b.gratuity || 0) + b.esiEmployer - b.ctcCheck) <= 1;
  return (
    <div className="ss-card">
      <div className="ss-card-head">
        <h3>{title}</h3>
        {subtitle && <div className="ss-card-sub">{subtitle}</div>}
      </div>
      {controls && <div className="ss-controls">{controls}</div>}
      <div className="ss-body">
        {!b && !isStipend && <div className="small-muted" style={{ padding: '12px 0' }}>{empty || 'No salary structure has been set yet.'}</div>}

        {isStipend && (
          <>
            <div className="ss-sec earn">Earnings</div>
            <Row label="Stipend (fixed monthly)" value={rupees(stipend)} />
            <Row label="Gross" value={rupees(stipend)} total />
            <div className="ss-sec ded">Deductions</div>
            {stipendCuts ? (
              <>
                <OwnCuts x={stipendCuts} />
                <Row label="Total Deductions" value={minus(stipendCuts.deductions)} total ded />
              </>
            ) : <Row label="None — a stipend carries no PF or PT" value={rupees(0)} />}
            <div className="ss-net"><span>Net Pay</span><span className="ss-amt">{rupees(stipendCuts ? stipendCuts.net : stipend)}</span></div>
          </>
        )}

        {b && !isStipend && b.lines && (
          <>
            <div className="ss-sec earn">Earnings</div>
            {b.lines.earnings.map((x) => <Row key={x.label} label={x.label} value={rupees(x.amount)} />)}
            <Row label="Gross" value={rupees(b.gross)} total />

            <div className="ss-sec ded">Deductions</div>
            {b.employeePf > 0 && <Row label="PF (Provident Fund)" value={minus(b.employeePf)} ded />}
            {b.professionalTax > 0 && <Row label="PT (Professional Tax)" value={minus(b.professionalTax)} ded />}
            {b.takeHome && <OwnCuts x={{ ...b, otherExtra: 0 }} />}
            {b.lines.deductions.map((x) => <Row key={x.label} label={x.label} value={minus(x.amount)} ded />)}
            {b.takeHome && b.otherExtra > 0 && <Row label="Other Deductions" value={minus(b.otherExtra)} ded />}
            <Row label="Total Deductions" value={minus(b.deductions)} total ded />

            <div className="ss-net"><span>Net Pay</span><span className="ss-amt">{rupees(b.net)}</span></div>

            <div className="ss-sec emp">Employer Cost <span className="ss-sec-note">(not part of your take-home)</span></div>
            {b.employerPf > 0 && <Row label="Employer PF" value={rupees(b.employerPf)} />}
            {esiInCtc && <Row label="Employer ESI" value={rupees(b.esiEmployer)} />}
            {b.gratuity > 0 && <Row label="Gratuity" value={rupees(b.gratuity)} />}
            <Row label="CTC" value={rupees(b.ctcCheck)} total />
          </>
        )}

        {b && !isStipend && !b.lines && (
          <>
            <div className="ss-sec earn">Earnings</div>
            <Row label="Basic" value={rupees(b.basic)} />
            <Row label="HRA" value={rupees(b.hra)} />
            <Row label="Bonus" value={rupees(b.bonus)} />
            <Row label="Special Allowance" value={rupees(b.special)} />
            {b.takeHome && b.conveyance > 0 && <Row label="Conveyance" value={rupees(b.conveyance)} />}
            <Row label="Gross" value={rupees(b.gross)} total />

            <div className="ss-sec ded">Deductions</div>
            <Row label="PF (Provident Fund)" value={minus(b.employeePf)} ded />
            <Row label="PT (Professional Tax)" value={minus(b.professionalTax)} ded />
            {b.takeHome && <OwnCuts x={b} />}
            <Row label="Total Deductions" value={minus(b.deductions)} total ded />

            <div className="ss-net"><span>Net Pay</span><span className="ss-amt">{rupees(b.net)}</span></div>

            <div className="ss-sec emp">Employer Cost <span className="ss-sec-note">(not part of your take-home)</span></div>
            <Row label="Employer PF" value={rupees(b.employerPf)} />
            {esiInCtc && <Row label="Employer ESI" value={rupees(b.esiEmployer)} />}
            <Row label="Gratuity" value={rupees(b.gratuity)} />
            <Row label="CTC" value={rupees(b.ctcCheck)} total />
            {b.valid === false && (
              <div className="ss-warn">This CTC is too small to carry Basic, HRA, Bonus, PF and Gratuity — Special Allowance is negative.</div>
            )}
          </>
        )}
      </div>
      {footer && <div className="ss-foot">{footer}</div>}
    </div>
  );
}
