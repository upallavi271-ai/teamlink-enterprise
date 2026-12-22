// ---------------------------------------------------------------------------
// The pieces of a longer letter, drawn inside utils/exitLetters.js renderPdf: numbered headings, bullet points, boxed tables,
// the two signature columns and the annexure pages. A letter that uses none of them is drawn exactly as before.
// A block is one object in model.paras: { heading } · { title, sub, newPage } · { bullets } · { grid, widths, ... } ·
// { room } (start a new page unless this much is left) · { signs } · { annexure } (draws model.annexure here).
// ---------------------------------------------------------------------------
const LSTYLE = require('./letterStyle');

const HEAD_FILL = '#DDEBF7';
const BAND_FILL = '#F2F2F2';
const LINE = '#7F9DC4';
const RULE = '#8b93a3';

const room = (doc, height) => { if (doc.y + height > doc.page.height - doc.page.margins.bottom) doc.addPage(); };

function title(doc, b, { L, W, t }) {
  if (b.newPage) doc.addPage();
  doc.font('Helvetica-Bold').fontSize(13).fillColor(LSTYLE.NAVY).text(t(b.title), L, doc.y, { width: W, align: 'center', characterSpacing: 0.4 });
  if (b.sub) { doc.moveDown(0.3); doc.font('Helvetica').fontSize(9.5).fillColor('#222').text(t(b.sub), L, doc.y, { width: W, align: 'center' }); }
  doc.moveDown(0.9);
}

// The first row is the heading row; `strong` rows are totals, `bands` rows are one label across the whole table.
function grid(doc, b, { L, W, t }) {
  const rows = b.grid || b.table;
  const widths = (b.widths || rows[0].map(() => 1 / rows[0].length)).map((x) => x * W);
  const size = b.size || 10;
  const pad = b.pad || 4.5;
  rows.forEach((row, ri) => {
    const head = ri === 0;
    const strong = (b.strong || []).includes(ri);
    const band = (b.bands || []).includes(ri);
    const cells = band ? [[row[0], W]] : row.map((c, ci) => [c, widths[ci]]);
    const face = head || strong || band ? 'Helvetica-Bold' : 'Helvetica';
    doc.font(face).fontSize(size);
    const height = Math.max(...cells.map(([c, w]) => doc.heightOfString(t(c), { width: w - 12 }))) + pad * 2;
    room(doc, height);
    const top = doc.y;
    let x = L;
    cells.forEach(([c, w], ci) => {
      if (head || strong || band) doc.rect(x, top, w, height).fill(head ? HEAD_FILL : BAND_FILL);
      doc.rect(x, top, w, height).lineWidth(0.7).strokeColor(LINE).stroke();
      doc.font(face).fontSize(size).fillColor('#222').text(t(c), x + 6, top + pad + 0.5, { width: w - 12, align: !band && (b.right || []).includes(ci) ? 'right' : 'left' });
      x += w;
    });
    doc.y = top + height; doc.x = L;
  });
}

function bullets(doc, list, { L, W, t }) {
  list.forEach((line) => {
    doc.font('Helvetica').fontSize(10.2);
    room(doc, doc.heightOfString(t(line), { width: W - 18, lineGap: 2 }));
    const y = doc.y;
    doc.fillColor('#222').text('•', L + 5, y, { width: 10, lineBreak: false });
    doc.text(t(line), L + 18, y, { width: W - 18, lineGap: 2 });
    doc.moveDown(0.2);
  });
  doc.moveDown(0.3); doc.x = L;
}

// company on the left, the employee on the right; kept together on one page
function signatures(doc, { L, W, t, model }) {
  const s = model.sign;
  const more = s.png ? LSTYLE.SEAL_ROOM : 0; // the stamp and signature need room above the line
  room(doc, (model.accepted ? 135 : 108) + more);
  doc.moveDown(0.15);
  const colW = W / 2 - 12;
  const R = L + W / 2 + 12;
  const top = doc.y;
  doc.font('Helvetica-Bold').fontSize(10.2).fillColor('#111').text(t(`For ${s.company}`), L, top, { width: colW });
  const leftEnd = doc.y;
  doc.text('Employee', R, top, { width: colW });
  const sy = Math.max(leftEnd, doc.y) + 30 + more;
  if (s.png) { try { doc.image(s.png, L, sy - LSTYLE.SEAL_H - 1, { height: LSTYLE.SEAL_H }); } catch { /* the line stands alone */ } }
  [L, R].forEach((x) => doc.moveTo(x, sy).lineTo(x + 190, sy).lineWidth(0.8).strokeColor(RULE).stroke());
  doc.font('Helvetica-Bold').fontSize(10.2).fillColor('#111').text(t(s.name || LSTYLE.SIGNATORY_FALLBACK), L, sy + 5, { width: colW });
  if (s.title) doc.font('Helvetica').fontSize(9.8).fillColor('#333').text(t(s.title), L, doc.y, { width: colW });
  const leftBottom = doc.y;
  doc.font('Helvetica-Bold').fontSize(10.2).fillColor('#111').text('Received and accepted', R, sy + 5, { width: colW });
  doc.font('Helvetica').fontSize(10.2).fillColor('#222').text(t(`Name: ${model.accept}`), R, doc.y, { width: colW });
  if (model.accepted) { // accepted with a one-time code (utils/letterAccept.js): the name as a signature above the line, the proof in small print below
    const sf = LSTYLE.signFont(doc);
    const below = doc.y; // the small print goes under the line, after the name
    doc.font(sf.face).fontSize(sf.size).fillColor(LSTYLE.INK).text(t(model.accepted.name), R + 4, sy - sf.size - 6, { width: colW - 4, lineBreak: false });
    doc.y = below;
    doc.font('Helvetica').fontSize(8.2).fillColor('#555');
    model.accepted.lines.forEach((line) => doc.text(t(line), R, doc.y + 1.5, { width: colW }));
  } else doc.text('Date: ______________', R, doc.y + 2, { width: colW });
  doc.y = Math.max(leftBottom, doc.y); doc.x = L;
}

function annexure(doc, a, ctx) {
  title(doc, { title: a.title, sub: a.sub, newPage: true }, ctx);
  grid(doc, a, ctx);
  if (a.note) { doc.moveDown(0.8); doc.font('Helvetica').fontSize(9).fillColor('#333').text(ctx.t(a.note), ctx.L, doc.y, { width: ctx.W, lineGap: 2 }); }
}

// ctx = { L, W, t, model }
function drawBlock(doc, b, ctx) {
  const { L, W, t, model } = ctx;
  if (b.title) title(doc, b, ctx);
  else if (b.heading) {
    room(doc, 52); // never a heading alone at the foot of a page
    doc.moveDown(0.05);
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(LSTYLE.NAVY).text(t(b.heading), L, doc.y, { width: W });
    doc.moveDown(0.15);
  } else if (b.bullets) bullets(doc, b.bullets, ctx);
  else if (b.grid) { grid(doc, b, ctx); doc.moveDown(0.6); }
  else if (b.room) room(doc, b.room);
  else if (b.signs) signatures(doc, ctx);
  else if (b.annexure && model.annexure) annexure(doc, model.annexure, ctx);
}

module.exports = { drawBlock };
