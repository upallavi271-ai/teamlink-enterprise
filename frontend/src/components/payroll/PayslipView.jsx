import { useEffect, useState } from 'react';
import api from '../../api';
import { Modal } from '../proto.jsx';
import logo from '../../assets/teamlink-full-logo.png';
import nishLogo from '../../assets/nish-logo.png'; // NISH Technologies' own payslip (the NISH copy of the app only, see PayslipSheetNish)
import { useMediaQuery, PHONE_MQ } from '../useMobileDrawer.js';
import './payslipPhoneList.css';
import LopBreakdown, { LopLink } from './LopBreakdown.jsx'; // the LOP number opens the dates behind it (2026-11-19)

// ---------------------------------------------------------------------------
// PAYSLIP — on screen, laid out exactly like the user's sample payslip and like
// the PDF the server draws (backend utils/payslipPdf.js). Both read ONE payload,
// GET /payroll/payslips/:id, so the screen and the file cannot disagree.
//
// Who can open one is decided by the server: your own always; HR / Accounts /
// Admin inside their scope; a Manager / Assistant Manager may view inside
// theirs. Download PDF is GET /payroll/payslips/:id/pdf.
// ---------------------------------------------------------------------------

const DASH = '—';
const show = (v) => (v === null || v === undefined || v === '' ? DASH : (typeof v === 'object' ? v : String(v))); // (a React element - the LOP link - passes through)
const money = (n) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Inline so the print window (which has none of the app's CSS) gets it too.
const SHEET_CSS = `
.ps-sheet{font-family:Georgia,"Times New Roman",serif;color:#111;background:#fff}
.ps-table{width:100%;border-collapse:collapse;border:2px solid #222;table-layout:fixed}
.ps-table td{border:1px solid #222;padding:7px 9px;font-size:13.5px;vertical-align:middle;overflow-wrap:anywhere}
.ps-table .ps-l{font-weight:700}
.ps-lh{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-bottom:10px;border-bottom:2px solid #0096FF;font-family:Arial,Helvetica,sans-serif}
.ps-lh img{width:200px;max-width:55%;height:auto}
.ps-lh-co{text-align:right}
.ps-lh-name{font-weight:700;color:#002060;font-size:14px}
.ps-lh-tag{font-weight:700;font-style:italic;color:#0096FF;font-size:12px;margin-top:2px}
.ps-title{text-align:center;margin:14px 0 12px;font-family:Arial,Helvetica,sans-serif;color:#002060;font-weight:700;font-size:18px;letter-spacing:2px}
.ps-title span{display:block;margin-top:3px;font-weight:400;font-size:12.5px;letter-spacing:0;color:#555}
.ps-contact{margin-top:22px;padding-top:8px;border-top:1px solid #0096FF;text-align:center;font:11.5px Arial,Helvetica,sans-serif;color:#555}
.ps-table tr.ps-thick td{border-top:2px solid #222}
.ps-table tr.ps-sec td{font-weight:700;text-align:center}
.ps-table tr.ps-spacer td{padding:4px}
.ps-table tr.ps-tot td{font-weight:700;font-size:14px}
.ps-table .ps-net-sub{font-weight:400;font-size:11.5px;display:block}
.ps-table .ps-amt{white-space:nowrap}
.ps-sheet .lop-link{background:none;border:0;padding:0;font:inherit;color:inherit;text-decoration:none;cursor:pointer}
.ps-awl{font-size:12.5px;margin-top:10px;color:#7c2d12;font-family:Arial,Helvetica,sans-serif}
.ps-foot{text-align:center;color:#1f4fa0;font-size:14px;margin-top:14px;font-family:Georgia,"Times New Roman",serif}
`;

// NISH TECHNOLOGIES' OWN PAYSLIP on screen (founder 2026-12-22: "only TeamLink payslip is visible, NISH payslip is not"). The NISH copy of the
// app (server COMPANY_KEY=nish) sends `nishView` with the payslip: every row, name, amount in words and note, worked out by the same server code
// that draws the NISH PDF (utils/payslipPdfNish.js), so screen, print and PDF read alike. TeamLink's payload has nishView = null: its sheet is
// the one below, untouched.
const NISH_CSS = `
.pn-sheet{font-family:Helvetica,Arial,sans-serif;color:#333;background:#fff;font-size:12.5px;padding:4px 2px}
.pn-top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:14px;border-bottom:1.5px solid #111}
.pn-title{font-weight:700;font-size:22px;color:#111;line-height:1.1}
.pn-co{margin-top:10px;line-height:1.45}
.pn-co b{display:block;color:#111}
.pn-logo{position:relative;width:190px;height:71px;overflow:hidden;flex:none}
.pn-logo img{position:absolute;left:-22px;top:-25.6px;width:227px;max-width:none;height:auto}
.pn-name{font-weight:700;font-size:14px;color:#111;margin:12px 0 8px}
.pn-grid{display:grid;margin-bottom:4px;border-top:1px solid #ccc;border-left:1px solid #ccc}
.pn-grid>div{border-right:1px solid #ccc;border-bottom:1px solid #ccc;padding:5px 7px;font-size:11.5px;overflow-wrap:anywhere}
.pn-grid .pn-h{background:#f2f2f2;color:#111;font-weight:700}
.pn-grid .pn-v{color:#555}
.pn-sec{font-weight:700;color:#111;font-size:13px;margin-top:16px;padding-bottom:4px;border-bottom:1.5px solid #111}
.pn-units{margin:8px 0 12px;color:#111}
.pn-sheet .lop-link{background:none;border:0;padding:0;font:inherit;color:inherit;text-decoration:underline dotted;cursor:pointer}
.pn-money{width:100%;border-collapse:collapse;table-layout:fixed}
.pn-sheet .pn-money tr,.pn-sheet .pn-money td{background:transparent;border:0}
.pn-money td{padding:3px 4px;vertical-align:top;overflow-wrap:anywhere}
.pn-money .pn-hd{font-weight:700;color:#111;font-size:13px;padding-bottom:6px}
.pn-money .pn-a{text-align:right;white-space:nowrap}
.pn-money tr.pn-tot td{font-weight:700;color:#111;padding-top:8px}
.pn-net{background:#f4f4f4;padding:14px 13px;margin-top:16px;color:#111}
.pn-net>div{display:flex;justify-content:space-between;gap:12px}
.pn-net>div+div{margin-top:12px}
.pn-net .pn-nw{font-weight:700;text-align:right}
.pn-notes{margin-top:14px;color:#111;font-size:12px}
.pn-notes p{margin:0 0 6px;font-style:italic}
.pn-notes b{font-style:normal}
.pn-awl{font-size:12px;margin-top:8px;color:#111}
`;
const NISH_GRID1 = '30.6% 21% 20.5% 27.9%'; // the PDF's column widths
const NISH_GRID2 = '22% 21% 37.5% 19.5%';

function NishGrid({ cols, widths }) {
  return (
    <div className="pn-grid" style={{ gridTemplateColumns: widths }}>
      {cols.map(([h]) => <div className="pn-h" key={`h-${h}`}>{h}</div>)}
      {cols.map(([h, v]) => <div className="pn-v" key={`v-${h}`}>{v}</div>)}
    </div>
  );
}

export function PayslipSheetNish({ p, onLop = null }) {
  const v = p.nishView;
  const rows = Math.max(v.earnings.length, v.deductions.length);
  return (
    <div className="pn-sheet" data-testid="payslip-nish-sheet">
      <style>{NISH_CSS}</style>
      <div className="pn-top">
        <div>
          <div className="pn-title">{v.title}</div>
          <div className="pn-co">
            <b>{v.companyName}</b>
            {v.companyAddress.map((l) => <div key={l}>{l}</div>)}
          </div>
        </div>
        <div className="pn-logo"><img src={nishLogo} alt="NISH Technologies" /></div>
      </div>
      <div className="pn-name">{v.employeeName}</div>
      <NishGrid cols={v.grid1} widths={NISH_GRID1} />
      <NishGrid cols={v.grid2} widths={NISH_GRID2} />
      <div className="pn-sec">SALARY DETAILS</div>
      {v.unitsText && (
        <div className="pn-units">
          {v.unitsText}
          {onLop && Number(p.lopDays) > 0 && <> · Unpaid days: <LopLink value={p.lopDays} onOpen={onLop} title="Click to see the unpaid dates, and why" /></>}
        </div>
      )}
      <table className="pn-money">
        <colgroup><col style={{ width: '33%' }} /><col style={{ width: '16%' }} /><col style={{ width: '2%' }} /><col style={{ width: '32%' }} /><col style={{ width: '17%' }} /></colgroup>
        <tbody>
          <tr><td colSpan={2} className="pn-hd">EARNINGS</td><td /><td colSpan={2} className="pn-hd">TAXES &amp; DEDUCTIONS</td></tr>
          {Array.from({ length: rows }, (_, i) => {
            const er = v.earnings[i]; const dr = v.deductions[i];
            return (
              // eslint-disable-next-line react/no-array-index-key
              <tr key={i}>
                <td>{er ? er.label : ''}</td><td className="pn-a">{er ? money(er.amount) : ''}</td><td />
                <td>{dr ? dr.label : ''}</td><td className="pn-a">{dr ? money(dr.amount) : ''}</td>
              </tr>
            );
          })}
          <tr className="pn-tot">
            <td>Total Earnings (A)</td><td className="pn-a">{money(v.totalEarnings)}</td><td />
            <td>Total Taxes &amp; Deductions (B)</td><td className="pn-a">{money(v.totalDeductions)}</td>
          </tr>
        </tbody>
      </table>
      <div className="pn-net">
        <div><span>Net Salary Payable ( A - B )</span><b>{money(v.netPay)}</b></div>
        <div><span>Net Salary in words</span><span className="pn-nw">{v.netInWords}</span></div>
      </div>
      <div className="pn-notes">
        <p><b>Note:</b> {v.notes[0]}</p>
        <p>{v.notes[1]}</p>
      </div>
      {p.absentNoLeave && (
        <div className="pn-awl" data-testid="payslip-awl">
          <b>{p.absentNoLeave.text}</b> — ₹{money(p.absentNoLeave.amount)} (inside the unpaid days amount).
          {(p.absentNoLeave.dates.length + p.absentNoLeave.halfDates.length) > 0 && <> Dates: {[...p.absentNoLeave.dates, ...p.absentNoLeave.halfDates].join(', ')}.</>}
        </div>
      )}
    </div>
  );
}

export async function downloadPayslipPdf(slip) {
  const res = await api.get(`/payroll/payslips/${slip.id}/pdf`, { responseType: 'blob' });
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Payslip-${(slip.employee?.employeeCode || slip.employee?.name || 'employee').replace(/[^A-Za-z0-9_-]+/g, '-')}-${slip.month}${slip.provisional ? '-provisional' : ''}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// The sheet itself — an 8-column grid so the three bands (header, 4-column
// details, earnings | deductions) can each keep the sample's proportions.
export function PayslipSheet({ p, onLop = null }) {
  if (p.nishView) return <PayslipSheetNish p={p} onLop={onLop} />; // the NISH copy of the app: NISH Technologies' own layout
  const e = p.employee;
  const grid = [
    ['Employee Code', e.employeeCode, 'PAN Number', e.panNumber],
    ['Employee Name', e.name, 'UAN Number', e.uanNumber],
    ['ESI Number', e.esiNumber, 'PF Number', e.pfNumber],
    ['Days Worked', p.daysWorked, 'Unpaid Days', onLop ? <LopLink value={p.lopDays} onOpen={onLop} title="Click to see the unpaid dates, and why" /> : p.lopDays],
    ['DOJ', e.dateOfJoining, 'Salary month', p.periodLabel || p.period],
    ...(p.periodRange ? [['Pay period', p.periodRange, 'Days in period', p.periodDays]] : []),
    ...(p.join ? [p.join.leftOn ? ['Last working day', p.join.leftText, 'Days employed', p.join.daysFromJoining] : ['Salary from', p.join.joinedText, `Days from ${p.join.word}`, p.join.daysFromJoining]] : []),
    ['Department', e.department, 'Designation', e.designation],
    ['Location', e.location, 'Bank A/C Number', e.bankAccountNumber],
    ['Monthly Gross', `₹${money(p.monthlyGross)}`, 'Bank Name', e.bankName],
  ];
  const n = Math.max(p.earnings.length, p.deductions.length);
  const items = Array.from({ length: n }, (_, i) => [p.earnings[i], p.deductions[i]]);
  // Column plan, in 1/100ths of the width (matches the PDF):
  //   details  : 22 | 20 | 22 | 36
  //   money    : earn label 27 | earn amt 17 | ded label 38 | ded amt 18
  // Union of those boundaries: 0 22 27 33 42 44 64 82 100.
  const cols = [22, 5, 6, 9, 2, 20, 18, 18];
  const co = p.company.letterhead || { name: p.company.name, address: p.company.address };
  const contact = [co.address, co.phone, co.email, co.website].filter(Boolean).join('   |   ');
  const monthName = /^\d{4}-\d{2}$/.test(String(p.month || ''))
    ? new Date(`${p.month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : (p.periodLabel || p.period);
  return (
    <div className="ps-sheet">
      <style>{SHEET_CSS}</style>
      <div className="ps-lh">
        <img src={logo} alt="TeamLink Consultants" />
        <div className="ps-lh-co">
          <div className="ps-lh-name">{co.name}</div>
          {co.tagline && <div className="ps-lh-tag">{co.tagline}</div>}
        </div>
      </div>
      <div className="ps-title">PAYSLIP<span>For the month of {monthName}</span></div>
      <table className="ps-table">
        <colgroup>{cols.map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
        <tbody>
          {grid.map((r) => (
            <tr key={r[0]}>
              <td className="ps-l">{r[0]}</td>
              <td colSpan={3}>{show(r[1])}</td>
              <td colSpan={2} className="ps-l">{r[2]}</td>
              <td colSpan={2}>{show(r[3])}</td>
            </tr>
          ))}
          <tr className="ps-thick ps-sec">
            <td colSpan={5}>EARNINGS</td>
            <td colSpan={3}>DEDUCTIONS</td>
          </tr>
          {n === 0 && (
            <tr className="ps-spacer"><td colSpan={2} /><td colSpan={3} /><td colSpan={2} /><td /></tr>
          )}
          {items.map(([er, dr], i) => (
            // eslint-disable-next-line react/no-array-index-key
            <tr key={i}>
              <td colSpan={2}>{er ? er.label : ''}</td>
              <td colSpan={3} className="ps-amt">{er ? money(er.amount) : ''}</td>
              <td colSpan={2}>{dr ? dr.label : ''}</td>
              <td className="ps-amt">{dr ? money(dr.amount) : ''}</td>
            </tr>
          ))}
          <tr className="ps-tot">
            <td colSpan={2}>GROSS SALARY</td>
            <td colSpan={3} className="ps-amt">{money(p.gross)}</td>
            <td colSpan={2}>TOTAL DEDUCTIONS</td>
            <td className="ps-amt">{money(p.totalDeductions)}</td>
          </tr>
          <tr className="ps-tot">
            <td colSpan={5} />
            <td colSpan={2}>NET SALARY<span className="ps-net-sub">(Bank Transfer)</span></td>
            <td className="ps-amt">₹ {money(p.netPay)}</td>
          </tr>
        </tbody>
      </table>
      {p.absentNoLeave && (
        <div className="ps-awl" data-testid="payslip-awl">
          <b>{p.absentNoLeave.text}</b> — ₹{money(p.absentNoLeave.amount)} (inside the unpaid days amount).
          {(p.absentNoLeave.dates.length + p.absentNoLeave.halfDates.length) > 0 && <> Dates: {[...p.absentNoLeave.dates, ...p.absentNoLeave.halfDates].join(', ')}.</>}
        </div>
      )}
      <div className="ps-foot">This is a computer generated payslip, needs no signature</div>
      {contact && <div className="ps-contact">{contact}</div>}
    </div>
  );
}

// THE SAME PAYSLIP, STACKED, for a phone-width screen (founder 2026-11-19): the printed-style sheet above is an 8-column grid that does not fit a
// phone, so on a phone the View window shows the very same payload (GET /payroll/payslips/:id) as short lists: net pay first, then earnings,
// deductions, and the employee / statutory / bank lines. The PDF is unchanged.
export function PayslipPhoneSheet({ p, onLop = null }) {
  const e = p.employee;
  const rows = (list) => list.map(([k, v]) => (
    <div className="pssheet-row" key={k}><span>{k}</span><b>{show(v)}</b></div>
  ));
  const lines = (list) => list.map((x, i) => (
    // eslint-disable-next-line react/no-array-index-key
    <div className="pssheet-row" key={i}><span>{x.label}</span><b>{money(x.amount)}</b></div>
  ));
  return (
    <div className="pssheet">
      <div className="pssheet-net">
        <span>Net salary (bank transfer)</span>
        <b>₹ {money(p.netPay)}</b>
        <small>{p.periodLabel || p.period}{p.periodRange ? ` · ${p.periodRange}` : ''}</small>
      </div>
      <h4>Earnings</h4>
      {lines(p.nishView ? p.nishView.earnings : p.earnings)}
      <div className="pssheet-row pssheet-tot"><span>{p.nishView ? 'Total earnings (A)' : 'Gross salary'}</span><b>{money(p.gross)}</b></div>
      <h4>{p.nishView ? 'Taxes & deductions' : 'Deductions'}</h4>
      {(p.nishView ? p.nishView.deductions : p.deductions).length ? lines(p.nishView ? p.nishView.deductions : p.deductions) : <div className="pssheet-row"><span>None</span><b>{DASH}</b></div>}
      <div className="pssheet-row pssheet-tot"><span>{p.nishView ? 'Total taxes & deductions (B)' : 'Total deductions'}</span><b>{money(p.totalDeductions)}</b></div>
      <h4>Days</h4>
      {rows([['Days worked', p.daysWorked], ['Unpaid days', onLop ? <LopLink value={p.lopDays} onOpen={onLop} title="Click to see the unpaid dates, and why" /> : p.lopDays], ...(p.periodRange ? [['Days in period', p.periodDays]] : []), ...(p.join ? [['Salary from', p.join.joinedText], [`Days from ${p.join.word}`, p.join.daysFromJoining]] : []), ['Monthly gross', `₹${money(p.monthlyGross)}`]])}
      {p.absentNoLeave && (
        <div className="pssheet-note">
          <b>{p.absentNoLeave.text}</b> — ₹{money(p.absentNoLeave.amount)} (inside the unpaid days amount).
          {(p.absentNoLeave.dates.length + p.absentNoLeave.halfDates.length) > 0 && <> Dates: {[...p.absentNoLeave.dates, ...p.absentNoLeave.halfDates].join(', ')}.</>}
        </div>
      )}
      <h4>Employee</h4>
      {rows([['Employee code', e.employeeCode], ['Name', e.name], ['Department', e.department], ['Designation', e.designation], ['Location', e.location], ['Date of joining', e.dateOfJoining]])}
      <details className="pssheet-more">
        <summary>Statutory and bank details</summary>
        {rows([['PAN', e.panNumber], ['UAN', e.uanNumber], ['ESI number', e.esiNumber], ['PF number', e.pfNumber], ['Bank', e.bankName], ['Bank A/C', e.bankAccountNumber]])}
      </details>
      <div className="pssheet-foot">This is a computer generated payslip, needs no signature</div>
    </div>
  );
}

export default function PayslipView({ payslipId, onClose }) {
  const [slip, setSlip] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [lopOpen, setLopOpen] = useState(false); // the LOP dates drawer
  const phone = useMediaQuery(PHONE_MQ); // a phone gets the stacked payslip and no Print button (a print window is not a phone thing)

  useEffect(() => {
    api.get(`/payroll/payslips/${payslipId}`)
      .then((res) => setSlip(res.data))
      .catch((err) => setError(err.response?.data?.error || 'Could not open this payslip.'));
  }, [payslipId]);

  async function download() {
    setBusy(true); setError('');
    try { await downloadPayslipPdf(slip); } catch { setError('Could not download the payslip.'); } finally { setBusy(false); }
  }

  function print() {
    const node = document.getElementById('payslip-sheet');
    if (!node) return;
    const w = window.open('', '_blank', 'width=900,height=1000');
    if (!w) { setError('Allow pop-ups for this site to print.'); return; }
    const note = slip.provisional ? '<p style="font:bold 13px Arial,sans-serif;color:#8a5a00;margin:0 0 8px">PROVISIONAL PAYSLIP - calculated, not yet approved. The figures can still change until payroll is approved.</p>' : '';
    const html = note + node.innerHTML.replace(/src="([^"]+)"/g, (m, src) => `src="${new URL(src, window.location.href).href}"`);
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${slip.periodTitle || 'Payslip'} — ${slip.employee.name}</title>
<style>@page{size:A4 portrait;margin:12mm}body{margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}</style>
</head><body>${html}<script>window.onload=function(){window.focus();window.print();}</script></body></html>`);
    w.document.close();
  }

  return (
    <Modal
      title={slip ? `${slip.periodTitle || 'Payslip'} — ${slip.employee.name}` : 'Payslip'}
      onClose={onClose}
      wide
      footer={slip && (
        <>
          <button className="btn btn-sm" onClick={onClose}>Close</button>
          {!phone && <button className="btn btn-sm" onClick={print}>Print</button>}
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={download}>{busy ? 'Preparing…' : 'Download PDF'}</button>
        </>
      )}
    >
      {error && <div className="error-text">{error}</div>}
      {!slip && !error && <div className="small-muted">Loading payslip…</div>}
      {slip && slip.provisional && (
        <div className="ps-prov-note" data-testid="payslip-provisional-note">
          <b>Provisional.</b> This month is calculated but not approved yet, so the figures can still change. It becomes your payslip once payroll is approved.
        </div>
      )}
      {slip && slip.editInfo && (
        <div className="small-muted" style={{ marginBottom: 8 }} data-testid="payslip-edit-info">
          <span style={{ background: '#fff4d6', color: '#8a5a00', borderRadius: 8, padding: '1px 8px', fontWeight: 700, fontSize: 11 }}>Edited</span>{' '}
          Changed by {slip.editInfo.lastBy || 'payroll'}{slip.editInfo.lastReason ? ` (${slip.editInfo.lastReason})` : ''}. Only payroll staff see this note.
          {(slip.editInfo.superseded || []).map((s, i) => (
            <div key={i}><span style={{ background: '#fdecec', color: '#8f1d17', borderRadius: 8, padding: '1px 8px', fontWeight: 700, fontSize: 11 }}>Superseded</span>{' '}
              Older payslip issued {new Date(s.generatedAt).toLocaleDateString('en-GB')}: gross ₹{money(s.gross)}, net ₹{money(s.netPay)}.</div>
          ))}
        </div>
      )}
      {slip && phone && <div id="payslip-sheet"><PayslipPhoneSheet p={slip} onLop={() => setLopOpen(true)} /></div>}
      {slip && !phone && <div id="payslip-sheet" style={{ overflowX: 'auto' }}><div style={{ minWidth: 620 }}><PayslipSheet p={slip} onLop={() => setLopOpen(true)} /></div></div>}
      {slip && lopOpen && <LopBreakdown payslipId={slip.id} onClose={() => setLopOpen(false)} />}
    </Modal>
  );
}
