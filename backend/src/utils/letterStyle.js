// ---------------------------------------------------------------------------
// THE LOOK OF A TEAMLINK LETTER (founder's formatting brief, 2026-11-25), shared by the offer letter, the relieving letter and the
// service certificate so they carry one identity:
//   Page A4 · header on every page: the official TeamLink logo (left), the company name and "Connect. Hire. Grow." (right), a cyan line ·
//   primary colours: navy blue and cyan (taken from the logo file itself) · font: Arial's metrics (Liberation Sans, carried inside
//   the PDF - useLetterFonts below) ·
//   headings: navy blue, bold · footer on every page: company address, phone, email and website · signature: HR / Authorised Signatory.
// ---------------------------------------------------------------------------
const path = require('path');

// THE LETTER'S FONT travels inside the PDF (2027-01-02: "letters stick together, lines are too close"). The built-in Helvetica is
// not embedded, so a phone or viewer drew it with whatever it had; and its kerning closed the space in "For TeamLink" and "Date:".
// Liberation Sans has Arial's widths, so lines break where they did. The names the letters already use now mean these files.
const fontFile = (name) => path.join(__dirname, '..', '..', 'assets', 'fonts', `LiberationSans-${name}.ttf`);
const LETTER_FONT = fontFile('Regular'); // pass as new PDFDocument({ font }), so pdfkit never loads its own Helvetica first
const FACES = { Helvetica: 'Regular', 'Helvetica-Oblique': 'Regular', 'Helvetica-Bold': 'Bold', 'Helvetica-BoldOblique': 'Bold' };
function useLetterFonts(doc) {
  for (const [name, face] of Object.entries(FACES)) {
    doc.registerFont(name, fontFile(face));
    doc.font(name);
    const font = doc._font.font; // the fontkit font: every layout of it goes without kerning or ligatures
    if (!font.tlPlain) {
      const layout = font.layout.bind(font);
      font.layout = (text, features, ...rest) => layout(text, { kern: false, liga: false }, ...rest);
      font.tlPlain = true;
    }
  }
  doc.font('Helvetica');
  doc.tlOwnFonts = true;
}

const NAVY = '#002060'; // the logo's navy
const CYAN = '#0096FF'; // the logo's cyan-blue
const TEXT = '#000000';
const MUTED = '#444444';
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
  if (company.tagline) doc.font('Helvetica-BoldOblique').fontSize(9).fillColor(CYAN).text(t(company.tagline), L + W / 2, doc.y + 1, { width: W / 2, align: 'right', oblique: !!doc.tlOwnFonts });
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

module.exports = { NAVY, CYAN, TEXT, MUTED, SIGNATORY_FALLBACK, SEAL_H, SEAL_ROOM, LETTER_FONT, useLetterFonts, drawHeader, drawFooters };
