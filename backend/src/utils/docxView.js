// ---------------------------------------------------------------------------
// A WORD FILE, READABLE IN THE BROWSER (founder 2026-11-30: "documents lo view option vundhi ... resume meedha click chesthey, blank ga
// vuntundhi"). A browser cannot show a .docx: "View" opened an empty tab. ?format=html on the resume and document file routes now answers a
// plain page made from the Word file (mammoth: headings, paragraphs, lists, tables - no scripts, no styles from the file); Download still
// gives the original. A file that cannot be read answers its extracted text instead, if there is one.
// ---------------------------------------------------------------------------
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const isDocx = (mime, name) => /officedocument\.wordprocessingml/.test(String(mime || '')) || /\.docx$/i.test(String(name || ''));

function page(title, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${esc(title)}</title><style>
body{font:15px/1.6 -apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#1d2330;background:#eef1f5;margin:0;padding:24px 12px}
main{max-width:820px;margin:0 auto;background:#fff;border-radius:8px;box-shadow:0 1px 4px rgba(0,0,0,.12);padding:36px 44px}
h1,h2,h3{line-height:1.3} table{border-collapse:collapse;width:100%;margin:8px 0} td,th{border:1px solid #cfd6df;padding:4px 8px;vertical-align:top}
img{max-width:100%} .note{color:#667;font-size:12px;margin:0 0 16px} pre{white-space:pre-wrap;font:inherit}
</style></head><body><main><p class="note">${esc(title)} - a readable copy of the Word file. Download it for the original.</p>${body}</main></body></html>`;
}

// full path of the stored .docx -> HTML page (fallbackText when it cannot be read)
async function htmlOf(fullPath, title, fallbackText = '') {
  try {
    const mammoth = require('mammoth'); // eslint-disable-line global-require
    const out = await mammoth.convertToHtml({ path: fullPath });
    const html = String(out.value || '').replace(/<script[\s\S]*?<\/script>/gi, '');
    if (html.trim()) return page(title, html);
  } catch { /* the text below */ }
  return page(title, `<pre>${esc(fallbackText || 'This file could not be read. Download it to open it in Word.')}</pre>`);
}
function send(res, html) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.send(html);
}

module.exports = { isDocx, htmlOf, send };
