// THE CLIENT IS NEVER NAMED ON ANYTHING PUBLIC (founder 2026-12-24: "post them on the website without revealing the client name").
// Job text typed from the client's own message often names them in another form than the client record ("Geethanjali College" for
// "Geethanjali College of Engineering & Technology"), so besides the exact name this hides: the distinctive first words followed by
// "College / University / Hospital / Limited ...", a "College Name: ..." label with its value, and web addresses.
// PURE, except hideRows() which reads the clients of the rows. Nothing is saved; the ATS still shows the real text.
const OUR = 'our client';
const STRONG = 'colleges?|university|schools?|institut(?:e|es|ion|ions)|hospitals?|limited|ltd|industries|industry|laborator(?:y|ies)|labs?|pharmaceuticals?|pharma|technologies|solutions|enterprises|group|society|trust';
const GENERIC = `${STRONG}|medical|nursing|engineering|technology|technological|sciences?|management|pharmacy|education(?:al)?|private|pvt|research|cent(?:re|er)|services|and|of|the|for|women|autonomous`;
const WHOLE_GENERIC = new RegExp(`^(?:${GENERIC}|&|a|an)$`, 'i');
const LABEL = /\b(?:college|company|hospital|institution|institute|organi[sz]ation|client|school|university)(?:'?s)?[ \t]*name[ \t]*[:–-]+[ \t]*[^\n]*?(?=$|\n|\b(?:qualifications?|salary|locations?|experience|requirements?|positions?)\b)/gim;
const URL_RE = /\b(?:https?:\/\/|www\.)(?![\w.-]*teamlinks?\.)[^\s<>")]+/gi;

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (w) => (/^(?:sri|shri|sree|shree)$/i.test(w) ? '(?:sri|shri|sree|shree)' : /^(?:&|and)$/i.test(w) ? '(?:&|and)' : esc(w));
const GAP = "[\\s.,'’-]*";
const phrase = (s) => s.split(/[\s.,'’-]+/).filter(Boolean).map(wordRe).join(GAP);

function patterns(client) {
  const out = [];
  [client && client.name, client && client.legalName].forEach((raw) => {
    const name = String(raw || '').split(/[,(|]/)[0].trim();
    if (name.length < 4) return;
    out.push(new RegExp(`(?<![A-Za-z0-9])${phrase(name)}(?![A-Za-z0-9])(?:[ \\t]*\\([^)\\n]*\\))?`, 'gi'));
    const words = name.split(/[\s.,'’-]+/).filter(Boolean);
    const core = [];
    for (const w of words) { if (WHOLE_GENERIC.test(w)) break; core.push(w); }
    if (!core.length || core.join('').length < 4 || core.length === words.length) return;
    out.push(new RegExp(`(?<![A-Za-z0-9])${core.map(wordRe).join(GAP)}(?:${GAP}(?:${GENERIC}|&)(?![A-Za-z]))*${GAP}(?:${STRONG})(?![A-Za-z])(?:${GAP}(?:${GENERIC}|&)(?![A-Za-z]))*`, 'gi'));
  });
  return out;
}

function hideText(text, client) {
  if (!text || !client) return text;
  let t = String(text).replace(LABEL, '').replace(URL_RE, '');
  patterns(client).forEach((re) => { t = t.replace(re, OUR); });
  return t;
}

const FIELDS = ['title', 'jobDescription', 'description', 'responsibilities', 'qualifications'];
function hideRow(r, client) {
  if (!r || r.internal || !client) return r;
  const out = { ...r };
  FIELDS.forEach((k) => { if (typeof out[k] === 'string') out[k] = hideText(out[k], client); });
  return out;
}

// Rows as read from the database (they carry clientId) -> the same rows with the client hidden.
async function hideRows(prisma, rows) {
  const ids = [...new Set((rows || []).map((r) => r && r.clientId).filter(Boolean))];
  if (!ids.length) return rows;
  const clients = await prisma.client.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, legalName: true } });
  const by = new Map(clients.map((c) => [c.id, c]));
  return rows.map((r) => hideRow(r, r && by.get(r.clientId)));
}
const hideOne = async (prisma, row) => (row ? (await hideRows(prisma, [row]))[0] : row);

module.exports = { hideText, hideRow, hideRows, hideOne };
