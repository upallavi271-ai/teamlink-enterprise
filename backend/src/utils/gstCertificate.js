// ---------------------------------------------------------------------------
// THE CLIENT'S GST CERTIFICATE -> THE OFFICIAL NAME, FREE (founder 2026-11-30: "GST certificate (REG-06) PDF chadavadam ... account
// avasaram ledhu"). The registration certificate the GST portal issues (Form GST REG-06) names the GSTIN, the Legal Name, the Trade
// Name and the Address of the Principal Place of Business. A PDF from the portal has a text layer; a scan or a photo is read with OCR
// (utils/resumeOcr.js). The fields are read by their printed labels; only when the labels are not found is the AI asked, and the
// GSTIN always comes from the text itself and must pass its checksum (utils/gstin.js). Nothing is saved here: the client form fills
// in what was read and the person saves it.
// ---------------------------------------------------------------------------
const { checkGstin, stateName } = require('./gstin');

const GSTIN_RE = /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g;
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// the text between a label and the next numbered label ("2. Trade Name", "5. Date of Liability" ...)
function between(text, startRe, endRe) {
  const m = startRe.exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const e = endRe.exec(rest);
  const v = flat((e ? rest.slice(0, e.index) : rest.slice(0, 300)).replace(/^[\s:.-]+/, ''));
  return v || null;
}

function parseText(raw) {
  const text = String(raw || '').replace(/\r/g, '');
  const upper = text.toUpperCase();
  const gstins = [...new Set((upper.match(GSTIN_RE) || []))].filter((g) => checkGstin(g).ok);
  const legalName = between(text, /legal\s*name(?:\s*of\s*business)?\s*[:.-]?/i, /\n\s*(?:2\s*[.)]|trade\s*name)|\btrade\s*name\b/i);
  let tradeName = between(text, /trade\s*name\s*(?:,?\s*if\s*any)?\s*[:.-]?/i, /\n\s*(?:3\s*[.)]|constitution)|\bconstitution\s*of\s*business\b/i);
  const constitution = between(text, /constitution\s*of\s*business\s*[:.-]?/i, /\n\s*(?:4\s*[.)]|address)|\baddress\s*of\s*principal\b/i);
  const address = between(text, /address\s*of\s*principal\s*place\s*of\s*business\s*[:.-]?/i, /\n\s*(?:5\s*[.)]|date\s*of\s*liability)|\bdate\s*of\s*liability\b/i);
  const validity = between(text, /date\s*of\s*validity\s*[:.-]?/i, /\n\s*(?:7\s*[.)]|type\s*of\s*registration)|\btype\s*of\s*registration\b/i);
  const type = between(text, /type\s*of\s*registration\s*[:.-]?/i, /\n\s*(?:8\s*[.)]|particulars)|\bparticulars\b/i);
  if (tradeName && /^(n\/?a|nil|-+|not applicable)$/i.test(tradeName)) tradeName = null;
  return {
    gstin: gstins[0] || null, otherGstins: gstins.slice(1), legalName, tradeName, constitution, address, validity, type,
    isReg06: /reg\s*-?\s*0?6|registration\s*certificate/i.test(text),
  };
}

// the AI, only when the printed labels were not found (a re-typed or unusual copy)
async function aiFields(text) {
  try {
    const AI = require('./ai'); // eslint-disable-line global-require
    const out = await AI.chatJson(
      'You read an Indian GST registration certificate (Form GST REG-06). Answer only JSON: {"legalName": string|null, "tradeName": string|null, "address": string|null}. Copy the words exactly as printed; null when not printed.',
      [{ role: 'user', content: String(text).slice(0, 6000) }],
      { maxTokens: 400, meta: { feature: 'gst-certificate' } },
    );
    return { legalName: flat(out && out.legalName) || null, tradeName: flat(out && out.tradeName) || null, address: flat(out && out.address) || null };
  } catch { return null; }
}

// file { data, filename, contentType } -> { ok, gstin, state, pan, legalName, tradeName, address, constitution, validity, type, how } | { ok:false, error }
async function read(file) {
  const name = String(file && file.filename || '').toLowerCase();
  const kind = /\.pdf$/.test(name) || /pdf/.test(file.contentType || '') ? 'pdf'
    : /\.(jpe?g)$/.test(name) || /jpe?g/.test(file.contentType || '') ? 'jpg'
      : /\.png$/.test(name) || /png/.test(file.contentType || '') ? 'png' : null;
  if (!kind) return { ok: false, error: 'Upload the GST certificate as a PDF, JPG or PNG.' };
  const RP = require('./resumeParse'); // eslint-disable-line global-require
  let text = kind === 'pdf' ? await RP.extractText(file.data, 'pdf').then((t) => (typeof t === 'string' ? t : (t && t.text) || '')).catch(() => '') : '';
  let how = 'text';
  if ((text.match(/\p{L}/gu) || []).length < 60) {
    const OCR = require('./resumeOcr'); // eslint-disable-line global-require
    const o = await OCR.ocrBuffer(file.data, kind).catch(() => null);
    if (o && o.text) { text = o.text; how = 'ocr'; } else if (o && o.error && !text) return { ok: false, error: o.notInstalled ? 'This certificate is a scan and the text reader is not installed on the server. Upload the PDF downloaded from the GST portal.' : 'The certificate could not be read. Upload the PDF downloaded from the GST portal.' };
  }
  const f = parseText(text);
  if (!f.legalName) {
    const ai = await aiFields(text);
    if (ai && ai.legalName) { Object.assign(f, { legalName: ai.legalName, tradeName: f.tradeName || ai.tradeName, address: f.address || ai.address }); how = `${how}+ai`; }
  }
  if (!f.gstin && !f.legalName) return { ok: false, error: 'No GSTIN or legal name was found in this file. Is it the GST registration certificate (REG-06)?' };
  return {
    ok: true, ...f, how, state: f.gstin ? stateName(f.gstin.slice(0, 2)) : null, pan: f.gstin ? f.gstin.slice(2, 12) : null,
  };
}

module.exports = { read, parseText };
