// ---------------------------------------------------------------------------
// READ AND SIGN (founder 2026-12-11): a document is accepted at the end of reading it, with a tick on "I agree" and the person's full
// name typed as the signature. The name must be the one on their employee record (capitals, spaces and dots do not matter). This is an
// acceptance record, NOT an Aadhaar or other legal e-signature.
// ---------------------------------------------------------------------------
const prisma = require('../db');

const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 120);
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-zऀ-ൿ]+/g, '');

/** body: { agreed: true, signedName } -> { signedName } | { error, status } */
function readSignature(body, onRecord) {
  const b = body || {};
  if (b.agreed !== true) return { error: 'Tick "I agree" before you submit.', status: 400 };
  const typed = clean(b.signedName);
  if (!typed) return { error: 'Type your full name to sign.', status: 400 };
  if (norm(typed) !== norm(onRecord)) return { error: `Type your full name as it is on record: ${onRecord}`, status: 400 };
  return { signedName: typed };
}

/** The same check for the person who is logged in. */
async function signatureOf(user, body) {
  const own = await prisma.employee.findUnique({ where: { userId: user.id }, select: { name: true } });
  if (!own) return { error: 'No employee record is linked to this login.', status: 404 };
  return readSignature(body, own.name);
}

// The declaration is for the company's POLICIES only (founder 2026-12-11): marked Mandatory, and filed as Policy / Compliance / Handbook.
// Letters (offer, resignation and the like) and every other document are only read.
function needsSignature(doc) {
  const kind = String((doc && doc.category) || '').trim().toLowerCase();
  return !!(doc && doc.mandatory) && (!kind || /polic|compliance|handbook/.test(kind)) && !/letter/.test(kind);
}

module.exports = { readSignature, signatureOf, needsSignature };
