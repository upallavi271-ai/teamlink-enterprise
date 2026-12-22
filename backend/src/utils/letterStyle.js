// ---------------------------------------------------------------------------
// THE LOOK OF A TEAMLINK LETTER (founder's formatting brief, 2026-11-25), shared by the offer letter, the relieving letter and the
// service certificate so they carry one identity:
//   Page A4 · header on every page: the official TeamLink logo (left), the company name and "Connect. Hire. Grow." (right), a cyan line ·
//   primary colours: navy blue and cyan (taken from the logo file itself) · font: Arial (Helvetica in the PDF - the same metrics) ·
//   headings: navy blue, bold · footer on every page: company address, phone, email and website · signature: HR / Authorised Signatory.
// ---------------------------------------------------------------------------
const NAVY = '#002060'; // the logo's navy
const CYAN = '#0096FF'; // the logo's cyan-blue
const TEXT = '#000000';
const MUTED = '#555555';
const SIGNATORY_FALLBACK = 'Authorised Signatory';
// The company stamp with the signature across it (utils/letterSignatory.js), drawn above the signature line. A signature picture
// that HR uploads is a thin strip; the built-in stamp is a roundel, so it needs more room above the line.
const SEAL_H = 88; // points: the picture's height on the letter (the stamp itself is about 2.4 cm across)
const SEAL_ROOM = SEAL_H - 28; // the extra room the picture needs above the line, beyond the old 28 pt signature strip

// The header at the top of EVERY page (2026-12-11: the logo was on page 1 only). Call it once, right after the document is made: it
// draws page 1 and keeps the same room free at the top of every later page; drawFooters() then puts the header there.
// -> the y where the letter's body starts
function drawHeader(doc, opts) {
  const top = doc.page.margins.top;
  const bodyY = paintHeader(doc, opts);
  doc.tlHeader = { opts, top };
  doc.on('pageAdded', () => {
    doc.page.margins = { ...doc.page.margins, top: bodyY }; // a copy: pdfkit shares one margins object between pages
    doc.y = bodyY;
  });
  return bodyY;
}

function paintHeader(doc, { L, W, logo, company, t = (v) => v }) {
  const y0 = doc.y;
  if (logo) {
    try { doc.image(logo, L, y0, { height: 40 }); } catch { /* the name below stands in */ }
  } else {
    doc.font('Helvetica-Bold').fontSize(16).fillColor(NAVY).text(t(company.name), L, y0, { width: W / 2 });
  }
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(NAVY).text(t(company.name), L + W / 2, y0 + 5, { width: W / 2, align: 'right' });
  if (company.tagline) doc.font('Helvetica-BoldOblique').fontSize(9).fillColor(CYAN).text(t(company.tagline), L + W / 2, doc.y + 1, { width: W / 2, align: 'right' });
  const ruleY = Math.max(doc.y, y0 + 44) + 6;
  doc.moveTo(L, ruleY).lineTo(L + W, ruleY).lineWidth(1.5).strokeColor(CYAN).stroke();
  doc.y = ruleY + 14;
  doc.x = L;
  return doc.y;
}

// The footer on every page (written below the bottom margin on purpose), with "Page x of y" when the letter has more than one page
// and an optional line of small print above it. Pages after the first also get their header here.
function drawFooters(doc, { L, W, company, smallPrint = '', t = (v) => v, fit = false }) {
  const range = doc.bufferedPageRange();
  const contact = [company.address, company.phone, company.email, company.website].filter(Boolean).join('   |   ');
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    if (doc.tlHeader && i > range.start) { doc.y = doc.tlHeader.top; paintHeader(doc, doc.tlHeader.opts); }
    doc.page.margins.bottom = 0;
    const fy = doc.page.height - 44;
    doc.moveTo(L, fy - 8).lineTo(L + W, fy - 8).lineWidth(0.8).strokeColor(CYAN).stroke();
    if (smallPrint) doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(t(smallPrint), L, fy - 20, { width: W, align: 'center', lineBreak: false });
    if (contact) {
      let size = 8;
      doc.font('Helvetica').fontSize(size);
      while (fit && size > 6.5 && doc.widthOfString(t(contact)) > W - 2) doc.fontSize(size -= 0.25); // a long address stays on one line
      doc.fillColor(MUTED).text(t(contact), L, fy, { width: W, align: 'center', lineBreak: false });
    }
    if (range.count > 1) doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(`Page ${i - range.start + 1} of ${range.count}`, L, fy + 13, { width: W, align: 'right', lineBreak: false });
  }
}

// The employee's accepted name, written like a signature (utils/letterAccept.js). A handwriting font in backend/assets/fonts/Signature.ttf is used
// when it is there; without it the name is set in an italic serif, so the letter is never left without one.
const SIGN_FONT_FILE = require('path').join(__dirname, '..', '..', 'assets', 'fonts', 'Signature.ttf');
function signFont(doc) {
  try {
    if (require('fs').existsSync(SIGN_FONT_FILE)) { doc.registerFont('TL-Signature', SIGN_FONT_FILE); return { face: 'TL-Signature', size: 24 }; }
  } catch { /* the italic serif below */ }
  return { face: 'Times-Italic', size: 19 };
}
const INK = '#1b2a6b'; // a blue pen

module.exports = { NAVY, CYAN, TEXT, MUTED, SIGNATORY_FALLBACK, SEAL_H, SEAL_ROOM, INK, signFont, drawHeader, drawFooters };
