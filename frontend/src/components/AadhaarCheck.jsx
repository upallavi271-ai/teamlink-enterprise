// ---------------------------------------------------------------------------
// IS THE AADHAAR ON FILE CHECKED? As HR and the Super Admin see it (founder 2026-12-07: "super admin ki and hr ki kanipinchadamledhu
// ... verified kadha ani teliyadam ledhu"). The record view and the HR edit form show it beside the number.
// Data: GET /employees/:id answers aadhaarCheck { state: verified | checked | unchecked | none, at, waiting }
// (utils/employeeVerification.js aadhaarCheckOf). The employee's own box says the same in its words (AadhaarVerify.jsx).
// ---------------------------------------------------------------------------
const day = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');

export function aadhaarCheckWords(check) {
  if (!check) return null;
  const on = check.at ? ` on ${day(check.at)}` : '';
  switch (check.state) {
    case 'verified':
      return { cls: 'approved', chip: '✓ Marked verified', line: `Marked verified${on} by an older version of TeamLink. No Aadhaar (UIDAI) verification is connected, so treat it like "Checked only".` };
    case 'checked':
      return { cls: 'hold', chip: 'Checked only', line: `The employee typed all 12 digits and confirmed an OTP sent to their phone${on}. This is not a UIDAI (Aadhaar) verification.` };
    case 'unchecked':
      return { cls: 'pending', chip: 'Not checked', line: 'On file, but the employee has not done the OTP check for this number. They do it beside the Aadhaar box in My Profile.' };
    default:
      return { cls: 'priority-high', chip: 'Not given', line: 'The employee adds it in My Profile, with the OTP beside the Aadhaar box.' };
  }
}

// inline: only the chip (the explanation on hover); otherwise the chip and the explanation under it
export default function AadhaarCheck({ check, inline = false }) {
  const w = aadhaarCheckWords(check);
  if (!w) return null;
  const chip = <span className={`status ${w.cls}`} title={w.line} data-testid="aadhaar-check" style={inline ? { marginLeft: 8 } : undefined}>{w.chip}</span>;
  if (inline) return chip;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
      <div>{chip}{check.waiting && <span className="small-muted" style={{ marginLeft: 8 }}>The employee has an OTP open right now.</span>}</div>
      <small className="cell-muted">{w.line}</small>
    </div>
  );
}
