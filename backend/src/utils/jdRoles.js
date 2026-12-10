// ---------------------------------------------------------------------------
// A CLEAR, DETAILED JOB DESCRIPTION (founder 2026-12-10, note 9: "job description clear ga, in detail ga vundali").
//
// Most requirements have no duties, skills or qualification typed in their own fields: the facts sit in the details ("Qualification: MD", "Experience-
// Fresher Salary- 1 LPM"), and the rest is blank. Two helpers for utils/jdFormat.js:
//
//   factsIn(r)   what the requirement's own details say, for the fields left empty (qualification, experience, salary, location, hours, languages,
//                accommodation, joining, duties written as a list). Nothing is guessed: a line that does not say it plainly is left alone. A value
//                with a phone number or a mail id in it is never used.
//   roleOf(r)    what the work of that ROLE normally is (summary, responsibilities, skills), used only where the requirement has none of its own.
//                It never says a number, a pay, a benefit or a qualification: only the work.
// ---------------------------------------------------------------------------
const W = require('./jobPostWriter');

const clean = (v) => String(v == null ? '' : v).replace(/\r/g, '').trim();
const private_ = (s) => /@|(?:\d[\s-]?){8,}/.test(s); // a phone number or a mail id
const tidy = (s) => clean(s).replace(/^["'\s:–—-]+|["'\s;,.]+$/g, '').replace(/\s+/g, ' ');
const isJd = (t) => /^\s*JOB DESCRIPTION/i.test(String(t || ''));
// notes written as labels, or too short to be a summary
const NOTE_LINE = /^\W*(?:qualification|experience|exp|salary|package|working (?:hours|hrs)|gender|age limit|languages?|location|requirements?)\b[^\n]{0,24}[:\-–]/i;
const isNotes = (t) => {
  const s = clean(t);
  if (s.length < 80 || isJd(s) || private_(s)) return true;
  const all = s.split('\n').filter((l) => l.trim());
  const n = all.filter((l) => NOTE_LINE.test(l)).length;
  return n > 0 && (s.length < 400 || n / all.length >= 0.3);
};
// the client's own details for the team: never a phone number, a mail id, a contact person or the team's follow-up remarks (who sees client
// contacts is the founder's rule, utils/clientContactSeers.js)
const CONTACT = /contact|mail id|e-?mail|phone|mobile|whats/i;
const shareable = (t) => {
  let skip = false; // the lines under "Contact person:" up to the next label or gap
  const kept = clean(t).split('\n').filter((l) => {
    if (CONTACT.test(l)) { skip = true; return false; }
    if (skip && l.trim() && !/:/.test(l)) return false;
    if (l.trim()) skip = false;
    return !private_(l);
  });
  return W.publishable(kept.join('\n')).text.replace(/\n{3,}/g, '\n\n').trim();
};
const defaultDegree = (v) => /^any degree$/i.test(clean(v)); // the form's own default, not the client's word

// several labels written on one line become one line each ("Experience- Fresher Salary- 1 LPM To 1.2LPM")
const LABEL = '(?:Experience|Salary(?: Range)?|Qualification|Working (?:Hours|Hrs|Timings?)|Languages?(?: Required)?|Age Limit|Gender|Location|Interview Mode|Accomm?odation)';
const linesOf = (text) => clean(text).replace(new RegExp(`([^\\n])\\s+(?=${LABEL}\\s*[:\\-–])`, 'gi'), '$1\n').split('\n').map((l) => l.trim());
// the first line that starts with this label, its value
function labelled(lines, re) {
  for (const l of lines) { // eslint-disable-line no-restricted-syntax
    const m = l.match(new RegExp(`^["•*\\s-]*(?:${re})\\s*[:\\-–]+\\s*(.+)$`, 'i'));
    if (m) { const v = tidy(m[1]); if (v.length >= 2 && v.length <= 90 && !private_(v) && !W.isInternalLine(v)) return v; }
  }
  return '';
}

function factsIn(r) {
  const raw = [r.jobDescription, r.description].map(clean).filter((t) => t && !isJd(t)).join('\n');
  const out = { raw, quals: '', experience: '', fresher: '', salary: '', location: '', hours: '', days: '', shift: '', languages: '', accommodation: '', joining: '', duties: [] };
  if (!raw) return out;
  const lines = linesOf(raw);
  const plain = lines.filter((l) => !private_(l)).join('\n');
  const x = W.extractFromText(plain);
  // "Experience - Salary for Masters: 35000" is a pay, not 35 years
  if (x.experience) { const i = plain.replace(/[ \t]+/g, ' ').indexOf(x.experience.phrase); const next = i >= 0 ? plain.replace(/[ \t]+/g, ' ')[i + x.experience.phrase.length] : ''; if (/[\d,]/.test(next || '') || Number(x.experience.value.split('-')[0]) > 25) delete x.experience; }
  const q = labelled(lines, 'qualifications?(?: and experience)?');
  out.quals = q && !/experience|norms/i.test(q) ? q : (x.education ? x.education.value : '');
  out.experience = x.experience ? x.experience.value : '';
  if (lines.some((l) => /fresher/i.test(l) && !/no freshers|not? .{0,12}freshers/i.test(l) && !W.isInternalLine(l))) out.fresher = 'Yes';
  out.salary = x.salary ? x.salary.value : '';
  // two or more posts with their own pay in one requirement ("Assistant 20-25k, Prof 70k"): no single salary is right
  if ((raw.match(/^\W*(?:assistant|associate|asst|assoc|prof(?:essor)?|senior|junior|fresher)\b[^\n]*\d\s*(?:k|l\b|lac|lpm|lpa|000)/gim) || []).length > 1) out.salary = '';
  out.location = x.location ? x.location.value : '';
  out.hours = labelled(lines, 'working (?:hours|hrs|time|timings?)|timings?|job timings?');
  const d = raw.match(/\b([5-7])\s*days?\s*(?:a|per|\/)\s*week\b/i); if (d) out.days = `${d[1]} days a week`;
  if (/rotational\s+shift/i.test(raw)) out.shift = 'Rotational shifts';
  out.languages = labelled(lines, 'languages?(?: required| known)?');
  if (/no (?:specific )?languages?/i.test(out.languages)) out.languages = '';
  const a = raw.match(/accomm?odation[^\n.]{0,40}/i);
  if (a) out.accommodation = /\b(?:not|no)\b/i.test(a[0]) || /no\s+accomm?odation/i.test(raw) ? 'no' : (/provid|available|yes|free/i.test(a[0]) ? 'yes' : '');
  if (/immediate\s+join/i.test(raw)) out.joining = 'Immediate joiners preferred';
  // duties the client wrote as a list, under their own heading
  const at = lines.findIndex((l) => /^["•*\s]*(?:key |essential |main |job )?(?:roles? (?:and|&) )?(?:duties(?: (?:and|&) responsibilities)?|responsibilities)\b[^a-z]*$/i.test(l));
  if (at >= 0) {
    for (let i = at + 1; i < lines.length && out.duties.length < 14; i += 1) {
      const l = tidy(lines[i].replace(/^[•*·\-–\d.)\s]+/, ''));
      if (!l) continue; // eslint-disable-line no-continue
      if (/^(?:from the|requirements?|qualifications?|skills?|salary|package|experience|location|benefits|education|contact|note|remarks?)\b.{0,25}:?$/i.test(l) || /^from the /i.test(l)) break;
      if (l.length > 8 && !private_(l) && !W.isInternalLine(l)) out.duties.push(l);
    }
  }
  return out;
}

// "Assistant Professor — Anatomy" -> "Anatomy"; "Faculty – CSE" -> "CSE"; "Faculty requirement" -> the branch its details name
const BRANCH = /\b(CSE|ECE|EEE|AI\s*&?\s*ML|AIML|Data Science|Information Technology|Mechanical|Civil|Physics|Chemistry|Mathematics|Maths|English|MBA|MCA|Computer Science|Cyber Security)\b/i;
function subjectOf(r) {
  const t = clean(r.title);
  const m = t.match(/\s[—–-]\s*(.+)$/);
  const s = m ? m[1] : '';
  const v = tidy(s.replace(/[-–]\s*\d+\s*$/, '').replace(/\d+\s*(?:positions?|nos?)?$/i, ''));
  if (v && !/requirement/i.test(v)) return v;
  if (clean(r.specialisation)) return clean(r.specialisation).replace(/\s+/g, ' ');
  if (/educat/i.test(r.department || '')) {
    const b = `${t}\n${clean(r.description).split(/\n\s*\n/)[0]}`.match(BRANCH);
    if (b) return b[1];
    if (t && !/faculty|requirement|professor|teacher|lecturer/i.test(t) && t.length <= 30) return t;
  }
  return '';
}

// [test(title, department), (subject, title) => { summary, duties, skills }]
const of = (s) => (s ? ` of ${s}` : '');
const inn = (s) => (s ? ` in ${s}` : '');
const isMed = (d) => /medic|health|hospital/i.test(d);
const isEdu = (d) => /educat/i.test(d);
const ROLES = [
  // ---- medical ----
  [(t, d) => isMed(d) && /professor|tutor|resident|\bhod\b|head of (?:the )?department/i.test(t), (s, t) => ({
    summary: `${t}: teach medical students${inn(s)}, take part in patient care in the teaching hospital, and contribute to the department's research and academic work.`,
    duties: [`Take theory, practical and clinical classes${inn(s)} for undergraduate and postgraduate students`, 'Guide students in the wards, laboratories, seminars and case discussions', 'Attend the outpatient, inpatient and emergency work of the department, where the speciality has it', 'Set, conduct and evaluate internal and university examinations', 'Keep teaching, attendance and department records ready for NMC and university inspections', 'Guide research, publish papers and take part in CMEs and conferences', 'Support the head of the department in academic and administrative work'],
    skills: [`Subject knowledge${of(s)}`, 'Medical teaching and demonstration', 'Clinical skills', 'Examination and evaluation', 'Research and paper writing', 'NMC and university documentation'],
  })],
  [(t) => /nurse|nursing|\bgnm\b|\banm\b/i.test(t), (s, t) => ({
    summary: `${t}: give safe, caring nursing to patients as the doctors advise, watch their condition closely and keep the nursing records complete.`,
    duties: ['Give day-to-day nursing care and watch the patients closely', 'Check and record vital signs, and tell the doctor at once when a patient\'s condition changes', 'Give medicines, injections and IV fluids exactly as prescribed', ...(/icu|critical|nicu|picu|ccu/i.test(t) ? ['Handle ventilators, monitors and infusion pumps in the intensive care unit'] : []), ...(/paed|pedia|nicu|picu/i.test(t) ? ['Care for infants and children and guide their parents'] : []), 'Help the doctors during procedures and prepare the patient and the instruments', 'Follow infection control and patient safety rules', 'Keep nursing notes and hand over properly at every shift', 'Explain care and medicines to the patient and the family'],
    skills: ['Patient care', 'Vital signs monitoring', 'Medication and IV administration', ...(/icu|critical/i.test(t) ? ['Ventilator and monitor handling'] : []), 'Infection control', 'Emergency response (BLS)', 'Nursing documentation'],
  })],
  [(t) => /pharmacist|pharmacy/i.test(t) && !/professor|faculty/i.test(t), (s, t) => ({
    summary: `${t}: give out the right medicines safely, guide patients on how to use them and keep the pharmacy stock and records in order.`,
    duties: ['Check prescriptions and dispense the correct medicine and dose', 'Explain to patients how and when to take each medicine', 'Check for expiry, interactions and allergies', 'Keep stock, purchase and expiry records and place orders in time', 'Keep registers for scheduled drugs as the law requires', 'Handle billing and work with the doctors and nursing team'],
    skills: ['Prescription reading', 'Drug knowledge', 'Stock and expiry management', 'Pharmacy billing software', 'Patient counselling'],
  })],
  [(t) => /technician|technologist|\bdmlt\b|\bbmlt\b|cath ?lab|radiograph|dialysis|perfusion|phlebotom/i.test(t), (s, t) => ({
    summary: `${t}: run the procedures and equipment of the unit safely and accurately, so the doctors get reliable results in time.`,
    duties: ['Prepare the patient, the equipment and the room for each procedure', 'Carry out the tests or assist in the procedures as the doctor advises', 'Check, calibrate and look after the equipment every day', 'Keep reports, registers and labels accurate and in time', 'Follow sterilisation, infection control and safety rules', 'Keep consumables in stock and tell the in-charge before they run out'],
    skills: ['Equipment handling', 'Procedure and test knowledge', 'Infection control and sterilisation', 'Accurate reporting', 'Patient handling'],
  })],
  [(t) => /physio|dietic|nutrition|optom|audiolog|psycholog/i.test(t) && !/professor|faculty/i.test(t), (s, t) => ({
    summary: `${t}: assess patients, plan their care with the doctors and follow their progress.`,
    duties: ['Assess each patient and prepare a care plan with the treating doctor', 'Carry out the sessions and change the plan as the patient improves', 'Guide patients and families on what to follow at home', 'Keep the case notes and progress records', 'Take part in ward rounds and camps'],
    skills: ['Patient assessment', 'Treatment planning', 'Counselling', 'Case documentation'],
  })],
  [(t) => /reception|front (?:office|desk)|\bpro\b|patient care (?:executive|coordinator)|telecall/i.test(t), (s, t) => ({
    summary: `${t}: be the first point of contact, help every visitor and caller quickly and keep the front office running smoothly.`,
    duties: ['Receive visitors and calls and guide them to the right person', 'Register people, book appointments and handle billing queries', 'Keep the front office records and daily reports', 'Follow up on enquiries and complaints until they are closed', 'Coordinate with the other departments'],
    skills: ['Spoken English and local language', 'Customer service', 'Computer and billing software', 'Phone etiquette'],
  })],
  [(t, d) => isMed(d) && !/sales|marketing|\bhr\b|account|admin|executive|manager|coder|engineer/i.test(t) && /consultant|doctor|physician|surgeon|medical officer|\brmo\b|\bcmo\b|\bdmo\b|ologist|specialist|intensiv|anaesth|anesth|pediatr|paediatr|gynae|gynec|ortho|radiolog|medicine|surgery|ent\b/i.test(t), (s, t) => ({
    summary: `${t}: diagnose and treat patients${s ? ` in ${s}` : ''}, take responsibility for their care and work with the hospital's clinical team.`,
    duties: ['See outpatients and inpatients, diagnose and plan the treatment', ...(/surg|gyn|ortho|ent\b|ophthal|anae|anes/i.test(`${t} ${s}`) ? ['Perform or assist in procedures and operations, with care before and after them'] : []), 'Do ward rounds and follow each patient\'s progress', 'Attend emergencies and take part in the duty roster', 'Explain the condition, the options and the care to the patient and family', 'Write complete case sheets, orders and discharge summaries', 'Follow the hospital\'s clinical protocols, safety and medico-legal rules', 'Guide junior doctors, nurses and technicians'],
    skills: [`Clinical knowledge${inn(s)}`, 'Diagnosis and treatment planning', 'Emergency care', 'Patient communication', 'Medical records'],
  })],
  // ---- education ----
  [(t, d) => isEdu(d) && /principal|\bdean\b|director|\bhod\b|head of/i.test(t), (s, t) => ({
    summary: `${t}: lead the academic work of the institution, raise the quality of teaching and keep every statutory requirement in order.`,
    duties: ['Plan the academic year and see that the syllabus is completed in time', 'Guide, review and develop the faculty', 'Keep accreditation and affiliation work (AICTE, NAAC, NBA, university) up to date', 'Look after admissions, examinations, results and placements', 'Handle student discipline, welfare and parent relations', 'Report to the management on performance and budgets'],
    skills: ['Academic leadership', 'Accreditation (NAAC / NBA)', 'Team management', 'Planning and reporting', 'Communication'],
  })],
  [(t, d) => isEdu(d) && /lab (?:assistant|technician|instructor)|programmer|librarian|office|accountant|registrar|placement|admission|counsel|clerk|data entry/i.test(t), (s, t) => ({
    summary: `${t}: support the institution's academic and office work so that classes, students and records run smoothly.`,
    duties: ['Carry out the daily work of the section accurately and on time', 'Help students, parents and faculty with their queries', 'Keep records, registers and reports up to date', 'Coordinate with the departments and the university', 'Support examinations, admissions and events'],
    skills: ['Computer knowledge (MS Office)', 'Record keeping', 'Communication', 'Coordination'],
  })],
  [(t, d) => isEdu(d) || /faculty|lecturer|teacher|\btgt\b|\bpgt\b|professor/i.test(t), (s, t) => ({
    summary: `${/requirement/i.test(t) || /^[A-Z0-9 /&]{1,6}$/i.test(t) ? `Faculty${s ? ` (${s})` : ''}` : t}: teach${s ? ` ${s}` : ''} with clarity, guide students through their course and take part in the department's academic, accreditation and research work.`,
    duties: [`Take theory and practical classes${inn(s)} as per the syllabus and timetable`, 'Prepare the lesson plan, course file and study material before each semester', 'Conduct internal tests, evaluate answer scripts and laboratory work, and enter marks in time', 'Mentor students, follow their attendance and progress, and help slow learners', 'Guide student projects, seminars and technical events', 'Keep the department records for NAAC, NBA, AICTE and university inspections', 'Publish papers and attend faculty development programmes', 'Support admissions, examinations and placement work'],
    skills: [`Subject knowledge${of(s)}`, 'Classroom teaching', 'Lesson planning and course files', 'Student mentoring', 'Examination and evaluation', 'NAAC / NBA documentation', 'Research and paper publication'],
  })],
  // ---- every department ----
  [(t) => /sales|marketing|buss?ines\s*s?\s*development|\bbde\b|\bbdm\b/i.test(t), (s, t) => ({
    summary: `${t}: find new customers, keep the present ones and achieve the sales target of the territory.`,
    duties: ['Find leads, qualify prospects and meet customers regularly', 'Present the product or service and prepare quotations', 'Negotiate, close orders and follow up for payment', 'Keep good relations with the present customers and handle their complaints', 'Study the market and competitors and report to the manager', 'Keep daily visit and sales reports'],
    skills: ['Sales and negotiation', 'Customer relationship', 'Market knowledge', 'Communication and presentation', 'Reporting (MS Office / CRM)'],
  })],
  [(t) => /\bhr\b|human resource|recruit|talent/i.test(t), (s, t) => ({
    summary: `${t}: look after the people side of the organisation, from hiring to joining, records and employee care.`,
    duties: ['Source, screen and interview candidates and close positions in time', 'Handle offers, joining formalities and induction', 'Keep attendance, leave and employee records', 'Support payroll, PF, ESI and statutory work', 'Solve employee queries and keep discipline', 'Prepare HR reports for the management'],
    skills: ['Recruitment and sourcing', 'HR operations', 'Labour law basics (PF / ESI)', 'MS Excel', 'Communication'],
  })],
  [(t) => /account|finance|audit|billing|tax/i.test(t), (s, t) => ({
    summary: `${t}: keep the books correct and up to date and see that every payment, return and report is on time.`,
    duties: ['Record daily sales, purchase, cash and bank entries', 'Prepare invoices, follow up receivables and process payments', 'Do bank, vendor and customer reconciliation', 'Prepare GST, TDS and other statutory returns', 'Help in month-end closing, audit and MIS reports'],
    skills: ['Tally / accounting software', 'GST and TDS', 'Bank reconciliation', 'MS Excel', 'Accuracy'],
  })],
  [(t) => /quality|\bqa\b|\bqc\b/i.test(t) && !/software|test/i.test(t), (s, t) => ({
    summary: `${t}: make sure every product meets the required quality before it leaves the plant.`,
    duties: ['Inspect incoming material, in-process work and finished goods', 'Record readings and reject or hold what does not meet the standard', 'Find the cause of defects and follow the corrective action', 'Keep the calibration, inspection and audit records', 'Support ISO, customer and internal audits'],
    skills: ['Inspection and measuring instruments', 'Quality tools (7 QC, 5S)', 'ISO documentation', 'Root cause analysis', 'Reporting'],
  })],
  [(t) => /maintenance|electric|fitter|mechanic|instrument|welder|technician|iti\b|plc/i.test(t), (s, t) => ({
    summary: `${t}: keep the machines and equipment running safely with the least breakdown.`,
    duties: ['Carry out planned maintenance and daily checks', 'Attend breakdowns quickly and find the root cause', 'Read drawings and replace or repair parts', 'Keep maintenance records and spares', 'Follow lock-out, safety and 5S rules'],
    skills: ['Machine maintenance', 'Electrical / mechanical troubleshooting', 'Drawing reading', 'Safety practices'],
  })],
  [(t, d) => /production|operator|supervisor|shift|plant|machin|cnc|weld|mould|assembly|engineer|trainee|process|safety|store|dispatch|purchase|warehouse|design/i.test(t) && /manufact|mfg/i.test(d), (s, t) => ({
    summary: `${t}: run the assigned work of the plant safely, on time and to the required quality.`,
    duties: ['Plan and carry out the shift\'s work to meet the daily target', 'Run and watch the machines or process and correct problems early', 'Check quality at every stage and reduce wastage', 'Keep production, material and shift records', 'Follow safety, 5S and plant rules and see the team follows them', 'Coordinate with maintenance, quality and stores'],
    skills: ['Production / process knowledge', 'Machine handling', 'Safety and 5S', 'Team coordination', 'Record keeping'],
  })],
  [(t) => /developer|software|programmer|full ?stack|java|python|\.net|react|tester|devops|data (?:analyst|engineer|scien)|cloud|sap\b/i.test(t), (s, t) => ({
    summary: `${t}: design, build, test and support software that meets the client's requirement.`,
    duties: ['Understand the requirement and plan the work with the team', 'Write clean, tested and reusable code', 'Fix defects and improve performance', 'Review code and keep the documentation up to date', 'Work with testers, analysts and the client until release', 'Follow the agile process, version control and security rules'],
    skills: ['Programming and debugging', 'Databases and SQL', 'Version control (Git)', 'Testing', 'Agile working'],
  })],
  [(t) => /manager|head|director|president|\b(?:agm|dgm|gm|rsm|asm|dsm|zsm|vp|tl)\b|in-?charge|lead\b/i.test(t), (s, t) => ({
    summary: `${t}: lead the work and the people of the department and deliver the results the organisation has set.`,
    duties: ['Plan the department\'s work and targets and follow them through', 'Guide, train and review the team', 'Watch cost, quality and time, and correct problems early', 'Work with the other departments and with customers or suppliers', 'Keep to company policy, safety and legal rules', 'Report progress and results to the management'],
    skills: ['Leadership and team management', 'Planning and organising', 'Decision making', 'Reporting (MS Office)', 'Communication'],
  })],
  [() => true, (s, t) => ({
    summary: `${t}: carry out the daily work of the position accurately and on time, and support the team and the department.`,
    duties: ['Do the daily work of the position as planned, on time and without errors', 'Keep records, documents and reports up to date', 'Coordinate with the team, the other departments and customers', 'Follow company policy, quality and safety rules', 'Tell the manager early about any problem or delay'],
    skills: ['Knowledge of the job', 'Computer knowledge (MS Office)', 'Record keeping', 'Communication', 'Team work'],
  })],
];
function roleOf(r) {
  const t = clean(r.title).replace(/\s*[-–]\s*\d+\s*$/, '').replace(/\s+/g, ' ');
  const d = [r.department, r.client && r.client.industry].filter(Boolean).join(' ');
  if (!t || /not written|profiles shared/i.test(t)) return null;
  const hit = ROLES.find(([test]) => test(t, d));
  return hit ? hit[1](subjectOf(r), t) : null;
}

module.exports = { factsIn, roleOf, subjectOf, isJd, isNotes, shareable, defaultDegree };
