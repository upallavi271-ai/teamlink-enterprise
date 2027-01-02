// ---------------------------------------------------------------------------
// LETTERS A PERSON CAN GET FOR THEMSELVES AFTER RESIGNING (2027-01-02, owner: "whoever resigns or exits must see their relieving,
// experience / service, appointment and appraisal letters in their own login").
//
// A copy HR filed on the person's Documents always comes first. With none filed, these are made from the record:
//   Appointment letter                     the same letter the employee had while working (utils/hrLetters.js ownAppointment)
//   Resignation acceptance, relieving,     only once the resignation is accepted and the exit letter's own rules are met
//   service certificate                    (utils/exitLetters.js blockerOf: relieving and service wait for the last working day)
// An exit letter made this way is filed on their Documents (so its date stays and HR sees the same copy), audited, and ticks the
// exit checklist, exactly as when HR presses "Generate and save".
// Appraisal and internship letters are never made here: the person sees the ones HR made.
// Always the signed-in person's own employee record: the callers pass that, never an id from the URL.
// ---------------------------------------------------------------------------
const fs = require('fs');
const prisma = require('../db');
const attachments = require('./attachments');
const exitLetters = require('./exitLetters');

const EXIT_KEYS = ['acceptance', 'relieving', 'service'];
const APPOINTMENT_TYPES = ['Appointment Letter', 'TL Appointment Letter'];
const typesOf = (key) => (key === 'appointment' ? APPOINTMENT_TYPES : [exitLetters.KINDS[key].docType]);

const exitRecordOf = (employeeId) => prisma.employeeRecord.findFirst({
  where: { employeeId, type: 'RESIGNATION', status: { notIn: ['Rejected', 'Withdrawn'] } }, orderBy: { createdAt: 'desc' }, include: { employee: true },
});

async function exitKeysReady(record) {
  if (!record) return [];
  const f = await exitLetters.factsFor(record);
  if (!f.accepted) return [];
  return EXIT_KEYS.filter((k) => !exitLetters.blockerOf(k, f));
}

async function appointmentFacts(employee) {
  if (employee.employeeType === 'Intern') return null;
  const own = await require('./hrLetters').ownAppointment(employee.id, { evenIfLeft: true }); // eslint-disable-line global-require
  return own.facts || null;
}

const asItem = (key) => ({ key, id: `auto-${key}`, docType: key === 'appointment' ? 'Appointment Letter' : exitLetters.KINDS[key].docType });

// The exit letters that can be made now and have no filed copy. filedTypes = the docTypes already on file.
async function readyExit(employee, filedTypes) {
  const keys = await exitKeysReady(await exitRecordOf(employee.id));
  return keys.filter((k) => !typesOf(k).some((t) => filedTypes.includes(t))).map(asItem);
}

// Everything that can be made for someone who has left: the appointment letter and the exit letters.
async function readyFor(employee, filedTypes) {
  const out = [];
  if (!APPOINTMENT_TYPES.some((t) => filedTypes.includes(t)) && await appointmentFacts(employee)) out.push(asItem('appointment'));
  return out.concat(await readyExit(employee, filedTypes));
}

const readFiled = (doc) => {
  const full = doc && attachments.resolveStored(doc.file);
  return full ? { pdf: fs.readFileSync(full), fileName: doc.fileName, mime: doc.mime, docType: doc.docType } : null;
};

// -> { pdf, fileName, mime, docType } | { error, status }
async function make(employee, key, user) {
  if (key !== 'appointment' && !EXIT_KEYS.includes(key)) return { error: 'Letter not found', status: 404 };
  // filed since the screen was loaded: that copy, never a second one
  const filed = readFiled(await prisma.employeeDocument.findFirst({ where: { employeeId: employee.id, docType: { in: typesOf(key) } }, orderBy: { uploadedAt: 'desc' } }));
  if (filed) return filed;
  const notReady = { error: 'This letter is not ready yet. Please ask HR.', status: 409 };
  if (key === 'appointment') {
    const facts = await appointmentFacts(employee);
    if (!facts) return notReady;
    const made = await require('./hrLetters').pdfFor(employee.id, 'appointment', {}, facts); // eslint-disable-line global-require
    return made.error ? { error: made.error, status: made.status || 409 } : { pdf: made.pdf, fileName: made.fileName, mime: 'application/pdf', docType: 'Appointment Letter' };
  }
  const record = await exitRecordOf(employee.id);
  if (!(await exitKeysReady(record)).includes(key)) return notReady;
  const issued = await exitLetters.issue(record, key, user);
  if (issued.error) return { error: issued.error, status: issued.status || 409 };
  return readFiled(await prisma.employeeDocument.findUnique({ where: { id: issued.documentId } })) || notReady;
}

module.exports = { EXIT_KEYS, readyExit, readyFor, make };
