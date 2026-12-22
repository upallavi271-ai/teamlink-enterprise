// ---------------------------------------------------------------------------
// PAYSLIP PDF — A4 portrait, one bordered table, serif (Georgia).
//
// Drawn from the SAME payload the on-screen payslip reads (routes/payroll.js
// payslipPayload), so the page and the file can never disagree about a figure.
// Layout follows the user's sample payslip:
//
//   logo (left)                 company name + tagline (right)   - the letterhead of the letters (letterStyle.js)
//                        PAYSLIP, for the month of …
//   [ Employee Code | … | PAN Number     | … ]   8 rows, bold labels
//   [ EARNINGS                 | DEDUCTIONS                    ]
//   [ Basic … | amt            | PF … | amt                    ]
//   [ GROSS SALARY | amt       | TOTAL DEDUCTIONS | amt        ]
//   [                          | NET SALARY (Bank Transfer) | ₹ ]
//   This is a computer generated payslip, needs no signature   (blue)
//   foot of the page: address | phone | email | website          - as on the letters
//
// Georgia carries the ₹ glyph. It is read from the OS fonts folder; where it
// is missing the built-in Times faces are used and amounts print as "Rs.".
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const LS = require('./letterStyle');
const NISH = require('./payslipPdfNish');

const LOGO = path.resolve(__dirname, '../../../frontend/src/assets/teamlink-full-logo.png');

const FONT_CANDIDATES = [
  ['C:/Windows/Fonts/georgia.ttf', 'C:/Windows/Fonts/georgiab.ttf'],
  ['/usr/share/fonts/truetype/msttcorefonts/Georgia.ttf', '/usr/share/fonts/truetype/msttcorefonts/Georgia_Bold.ttf'],
  ['C:/Windows/Fonts/times.ttf', 'C:/Windows/Fonts/timesbd.ttf'],
  ['/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf'],
];

const INK = '#111111';
const LINE = '#222222';
const BLUE = '#1f4fa0';

function pickFonts(doc) {
  const pair = FONT_CANDIDATES.find(([r, b]) => fs.existsSync(r) && fs.existsSync(b));
  if (pair) {
    try {
      doc.registerFont('PS', pair[0]);
      doc.registerFont('PS-Bold', pair[1]);
      return { regular: 'PS', bold: 'PS-Bold', rupee: '₹' };
    } catch { /* fall through to the built-in faces */ }
  }
  return { regular: 'Times-Roman', bold: 'Times-Bold', rupee: 'Rs.' };
}

const DASH = '—';
function money(n) {
  const v = Number(n) || 0;
  return v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function show(v) {
  return v === null || v === undefined || v === '' ? DASH : String(v);
}

// Which layout: the NISH copy of the app (COMPANY_KEY=nish) prints NISH Technologies' own payslip (utils/payslipPdfNish.js, founder
// 2026-12-22); everything else - TeamLink itself - keeps the layout below. opts.style ('nish' | 'teamlink') forces one, for tests.
function styleFor(opts) {
  return (opts && opts.style) || (String(process.env.COMPANY_KEY || '').toLowerCase() === 'nish' ? 'nish' : 'teamlink');
}

// Writes the PDF for one payslip payload to `out` (an HTTP response or a file stream).
function renderPayslip(p, out, opts = {}) {
  if (styleFor(opts) === 'nish') return NISH.renderPayslipNish(p, out, opts);
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    bufferPages: true, // the footer is written after the body
    info: {
      Title: `${p.periodTitle || 'Payslip'} — ${p.employee.name}`,
      Author: p.company.name,
      Subject: `${p.periodTitle || `Payslip for ${p.period}`}${p.periodRange ? ` (${p.periodRange})` : ''}`,
    },
  });
  doc.pipe(out);
  const F = pickFonts(doc);
  const R = F.rupee === '₹' ? '₹' : 'Rs.';

  const X = 36;
  const W = doc.page.width - 2 * X; // 523.28
  const company = p.company.letterhead || { name: p.company.name, address: p.company.address };
  let y = 40;

  const hline = (x1, x2, yy, w = 0.8) => doc.lineWidth(w).strokeColor(LINE).moveTo(x1, yy).lineTo(x2, yy).stroke();
  const vline = (xx, y1, y2, w = 0.8) => doc.lineWidth(w).strokeColor(LINE).moveTo(xx, y1).lineTo(xx, y2).stroke();
  // One line of text, vertically centred in a cell.
  const cell = (text, x, yy, w, h, { bold = false, size = 10, align = 'left', color = INK } = {}) => {
    // Shrink, never wrap: a long value (a big amount, a long designation)
    // steps the font down until it fits its cell.
    let fsz = size;
    doc.font(bold ? F.bold : F.regular).fontSize(fsz);
    while (fsz > 6.5 && doc.widthOfString(String(text)) > w - 14) { fsz -= 0.5; doc.fontSize(fsz); }
    doc.fillColor(color);
    const th = doc.currentLineHeight();
    doc.text(text, x + 7, yy + (h - th) / 2 + 0.5, { width: w - 14, align, lineBreak: false, ellipsis: true });
  };

  // --- Letterhead and title ------------------------------------------------
  doc.x = X;
  doc.y = 36;
  y = LS.drawHeader(doc, { L: X, W, logo: fs.existsSync(LOGO) ? LOGO : null, company });
  const monthName = /^\d{4}-\d{2}$/.test(String(p.month || ''))
    ? new Date(`${p.month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : String(p.periodLabel || p.period || '');
  doc.font('Helvetica-Bold').fontSize(14).fillColor(LS.NAVY).text('PAYSLIP', X, y, { width: W, align: 'center', characterSpacing: 2, lineBreak: false });
  doc.font('Helvetica').fontSize(9.5).fillColor(LS.MUTED).text(`For the month of ${monthName}`, X, y + 19, { width: W, align: 'center', lineBreak: false });
  y += 40;

  const top = y;

  // Calculated but not approved yet (2026-11-24): said at the very top, above the letterhead, so nobody takes the figures for final.
  if (p.provisional) {
    doc.font(F.bold).fontSize(9).fillColor('#b45309')
      .text('PROVISIONAL PAYSLIP - calculated, not yet approved. The figures can still change until payroll is approved.', X, 20, { width: W, align: 'center', lineBreak: false, ellipsis: true });
  }

  // --- Employee grid: 8 rows x 4 columns ----------------------------------
  const cw = [0.22 * W, 0.201 * W, 0.22 * W];
  cw.push(W - cw[0] - cw[1] - cw[2]);
  const cx = [X, X + cw[0], X + cw[0] + cw[1], X + cw[0] + cw[1] + cw[2]];
  const e = p.employee;
  const grid = [
    ['Employee Code', e.employeeCode, 'PAN Number', e.panNumber],
    ['Employee Name', e.name, 'UAN Number', e.uanNumber],
    ['ESI Number', e.esiNumber, 'PF Number', e.pfNumber],
    ['Days Worked', p.daysWorked, 'Unpaid Days', p.lopDays],
    ['DOJ', e.dateOfJoining, 'Salary month', p.periodLabel || p.period],
    ...(p.periodRange ? [['Pay period', p.periodRange, 'Days in period', p.periodDays]] : []),
    ...(p.join ? [['Salary from', p.join.joinedText, `Days from ${p.join.word}`, p.join.daysFromJoining]] : []),
    ['Department', e.department, 'Designation', e.designation],
    ['Location', e.location, 'Bank A/C Number', e.bankAccountNumber],
    ['Monthly Gross', `${R}${money(p.monthlyGross)}`, 'Bank Name', e.bankName],
  ];
  const rowH = 20;
  const gridTop = y;
  // A value too long for its cell (a full name, a long designation) WRAPS and
  // the row grows, as the sample's address does — it is never shrunk.
  const wrapCell = (text, x, yy, w, h, bold) => {
    doc.font(bold ? F.bold : F.regular).fontSize(10).fillColor(INK);
    const th = doc.heightOfString(text, { width: w - 14, lineGap: 1 });
    doc.text(text, x + 7, yy + (h - th) / 2 + 0.5, { width: w - 14, lineGap: 1 });
  };
  const needH = (text, w, bold) => {
    doc.font(bold ? F.bold : F.regular).fontSize(10);
    return doc.heightOfString(text, { width: w - 14, lineGap: 1 }) + 9;
  };
  grid.forEach((r, i) => {
    const cells = [[r[0], true], [show(r[1]), false], [r[2], true], [show(r[3]), false]];
    const h = Math.max(rowH, ...cells.map(([t, b], k) => needH(t, cw[k], b)));
    cells.forEach(([t, b], k) => wrapCell(t, cx[k], y, cw[k], h, b));
    y += h;
    if (i < grid.length - 1) hline(X, X + W, y);
  });
  [cx[1], cx[2], cx[3]].forEach((xx) => vline(xx, gridTop, y));
  hline(X, X + W, y, 1.4);

  // --- Earnings | Deductions ------------------------------------------------
  const half = 0.44 * W; // left half (earnings) is narrower, as in the sample
  const midX = X + half;
  const eLabelW = 0.27 * W;
  const dLabelW = 0.38 * W;
  const eAmtX = X + eLabelW;
  const dAmtX = midX + dLabelW;
  const secTop = y;
  cell('EARNINGS', X, y, half, rowH, { bold: true, align: 'center' });
  cell('DEDUCTIONS', midX, y, W - half, rowH, { bold: true, align: 'center' });
  y += rowH;
  hline(X, X + W, y);

  const n = Math.max(p.earnings.length, p.deductions.length);
  const itemsTop = y;
  if (n === 0) {
    y += 9; // the sample's empty spacer row
  } else {
    for (let i = 0; i < n; i += 1) {
      const er = p.earnings[i];
      const dr = p.deductions[i];
      if (er) { cell(er.label, X, y, eLabelW, rowH); cell(money(er.amount), eAmtX, y, half - eLabelW, rowH); }
      if (dr) { cell(dr.label, midX, y, dLabelW, rowH); cell(money(dr.amount), dAmtX, y, W - half - dLabelW, rowH); }
      y += rowH;
      if (i < n - 1) hline(X, X + W, y, 0.4);
    }
  }
  vline(eAmtX, itemsTop, y);
  vline(dAmtX, itemsTop, y);
  hline(X, X + W, y);

  // Totals
  const totH = 24;
  cell('GROSS SALARY', X, y, eLabelW, totH, { bold: true, size: 10.5 });
  cell(money(p.gross), eAmtX, y, half - eLabelW, totH, { bold: true, size: 10.5 });
  cell('TOTAL DEDUCTIONS', midX, y, dLabelW, totH, { bold: true, size: 10.5 });
  cell(money(p.totalDeductions), dAmtX, y, W - half - dLabelW, totH, { bold: true, size: 10.5 });
  vline(eAmtX, y, y + totH);
  vline(dAmtX, y, y + totH);
  y += totH;
  hline(X, X + W, y, 1.1);

  // Net salary — right half only
  const netH = 32;
  doc.font(F.bold).fontSize(10.5).fillColor(INK).text('NET SALARY', midX + 7, y + 6, { width: dLabelW - 14, lineBreak: false });
  doc.font(F.regular).fontSize(8.5).fillColor(INK).text('(Bank Transfer)', midX + 7, y + 19, { width: dLabelW - 14, lineBreak: false });
  doc.font(F.bold).fontSize(10.5).fillColor(INK).text(`${R} ${money(p.netPay)}`, dAmtX + 7, y + 6, { width: W - half - dLabelW - 14, lineBreak: false });
  vline(dAmtX, y, y + netH);
  y += netH;

  vline(midX, secTop, y);
  // Outer frame
  doc.lineWidth(1.4).strokeColor(LINE).rect(X, top, W, y - top).stroke();

  // Absent without leave (2026-10-12): plain words under the table, the rupees are inside the unpaid days line.
  if (p.absentNoLeave) {
    const a = p.absentNoLeave;
    const dates = [...(a.dates || []), ...(a.halfDates || [])].join(', ');
    doc.font(F.regular).fontSize(9).fillColor(INK)
      .text(`${a.text} — ${R}${money(a.amount)} (inside the unpaid days amount).${dates ? ` Dates: ${dates}.` : ''}`, X, y + 8, { width: W, align: 'left' });
    y += doc.heightOfString(a.text, { width: W }) + 8;
  }
  // Footer
  doc.font(F.regular).fontSize(10.5).fillColor(BLUE)
    .text(p.provisional
      ? 'Provisional: this becomes your payslip once payroll is approved. Check with HR if anything looks wrong.'
      : 'This is a computer generated payslip, needs no signature', X, y + 14, { width: W, align: 'center' });

  LS.drawFooters(doc, { L: X, W, company, fit: true });

  doc.end();
  return doc;
}

module.exports = { renderPayslip, styleFor };
