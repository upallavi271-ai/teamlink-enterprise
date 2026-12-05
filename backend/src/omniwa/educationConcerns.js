// ---------------------------------------------------------------------------
// CERTIFICATE, DATA AND INTERVIEW CONCERNS (founder's "Chatboard_Process" document, 2026-12-05): answered in TeamLink's own words, never the model's.
// A worry is often not a question ("I won't submit my certificates"), so these are read BEFORE the screening takes the message as an answer. [pattern, English, Tenglish]
// ---------------------------------------------------------------------------
const DOC = '(certificates?|originals?|documents?|memos?|marks ?lists?)';
const GIVE = '(submit|giv(e|ing)|hand(ing)? over|deposit|surrender|shar(e|ing)|send(ing)?|provid(e|ing)|collect(ing)?)';
const NO = "(not ready|not willing|do ?n[o']?t want|do not want|can ?not|can'?t|won'?t|will not|not able|not comfortable)";
const re = (s) => new RegExp(s, 'i');

const CONCERNS = [
  [[re(`\\b(illegal|against (the )?(law|rules)|not legal|crime)\\b.*\\b${DOC}\\b`), re(`\\b${DOC}\\b.*\\b(illegal|against (the )?(law|rules)|not legal|crime)\\b`)],
    'We understand your concern.\nTeamLink is not asking you to surrender or deposit your original certificates; they remain with you. If a college needs document verification later, we will tell you the purpose and process beforehand.\nSharing documents is your choice, and we will not pressure you. We want you to feel comfortable throughout the recruitment process.',
    'Mee concern ardham ayindi andi.\nTeamLink mee original certificates ivvamani gaani, deposit cheyyamani gaani adagadu; avi mee daggare untayi. College ki tarvata verification kavalante, enduku, ela anedi mundhe cheptamu.\nDocuments share cheyadam mee ishtam, memu pressure cheyyamu.'],
  [[/\bwhy\b.*\b(share|give|send|submit)\b.*\b(data|details|information|documents?|certificates?|everything)\b/i, /\balready\b.*\b(shared|sent|given|submitted)\b.*\b(cv|resume)\b/i, /\b(cv|resume)\b.*\b(already|enduku)\b.*\b(shar\w*|sent|pamp\w*|details)\b/i],
    "That's a valid question!\nYour CV has your professional details and it is enough for the initial screening. More educational documents may be asked later only if the recruiting college needs them to check eligibility.\nBefore asking anything, we will explain why it is needed, how it will be used and who will receive it. You are always free to ask questions first.",
    'Manchi question andi.\nInitial screening ki mee CV saripothundi. Eligibility check ki college adigithe matrame tarvata documents adugutamu.\nEdaina adige mundu enduku, ela vadataru, evariki velthundi ani cheptamu. Mundu mee doubts adagavachu.'],
  [[re(`\\b${NO}\\b.{0,30}\\b${GIVE}\\b.{0,40}\\b${DOC}\\b`), re(`\\b${DOC}\\b.{0,30}\\b${NO}\\b.{0,15}\\b${GIVE}\\b`), re(`\\b${NO}\\b.{0,20}\\b${GIVE}\\b.{0,15}\\boriginals?\\b`), re(`\\b(do|should|must) (i|we)\\b.{0,20}\\b(submit|deposit|hand over|surrender)\\b.{0,30}\\b(originals?|certificates?)\\b`), re(`\\b${DOC}\\b.{0,25}\\b(ivvanu|ivvalenu|ivvaleenu|ivvala|ivvali ?aa|submit cheyyanu|submit cheyyalenu)\\b`)],
    'We completely understand your concern and respect your decision.\nTeamLink does not require you to deposit or hand over your original certificates; they remain with you. We only coordinate verification with colleges when required, with your permission.\nYour CV is enough for the initial screening and interview scheduling, so no certificates are needed now. There is no registration fee or recruitment charge. We will guide you at every step.',
    'Mee concern ardham ayindi andi, mee decision ni respect chestamu.\nOriginal certificates TeamLink ki deposit cheyyalsina avasaram ledu, avi mee daggare untayi. College ki verification kavalsinappudu mee permission tho matrame coordinate chestamu.\nInitial screening, interview scheduling ki mee CV saripothundi. Registration fee, recruitment charge emi levu.'],
  [[/\bwhen\b.*\binterview\b/i, /\binterview\b.*\b(when|eppudu|date eppudu)\b/i, /\beppudu\b.*\binterview\b/i],
    'Once a suitable college shortlists your profile, our recruitment team will contact you with the interview details.\nThe process:\n1. Profile screening\n2. Shortlisting by the college\n3. Interview schedule confirmation\n4. Interview with the college\n5. Selection and joining formalities\nYou will be told the date, time and location or online link in advance. No certificate deposit is needed to attend the initial interview.',
    'Suitable college mee profile shortlist chesaka maa team interview details tho contact chestundi.\nProcess:\n1. Profile screening\n2. College shortlisting\n3. Interview schedule confirmation\n4. College interview\n5. Selection, joining formalities\nDate, time, location / online link mundhe cheptamu. First interview ki certificate deposit avasaram ledu.'],
];

function concernReply(input, te) {
  const t = String(input || '').replace(/\s+/g, ' ');
  const hit = CONCERNS.find(([patterns]) => patterns.some((p) => p.test(t)));
  return hit ? (te ? hit[2] : hit[1]) : null;
}

module.exports = { concernReply, CONCERNS };
