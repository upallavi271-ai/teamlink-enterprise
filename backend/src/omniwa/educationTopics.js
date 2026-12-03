// ---------------------------------------------------------------------------
// The common candidate questions the model kept answering with "our recruiter will confirm it" (simulated 2026-12-03), answered here word for word from the founder's
// Education scripts (1 and 3 December). Nothing is promised and no college, date or amount is named. [pattern, English, Tenglish]
// ---------------------------------------------------------------------------
const TOPICS = [
  [/\b(m\.?\s?tech|m\.?e\b|pg|post\s?grad\w*)\b[^.]*\b(pursuing|studying|doing|chestunna\w*|chesthunna\w*|not (yet )?completed|final year)\b|\bpursuing\b[^.]*\bm\.?\s?tech\b/i,
    'Faculty openings need a completed M.Tech, so we cannot consider a pursuing M.Tech for them. Please tell us once you complete it.',
    'Faculty openings ki M.Tech complete ayi undali andi, pursuing ayite consider cheyyalemu. Complete ayyaka maaku cheppandi.'],
  [/\b(only|just)\b[^.]*\b(b\.?\s?tech|b\.?e\b|degree)\b|\b(b\.?\s?tech|b\.?e)\b[^.]*\b(only|matrame|maatrame|eligible)\b/i,
    'The current faculty openings need a postgraduate qualification (M.Tech / ME). With B.Tech only we cannot proceed for them now.',
    'Ippudunna faculty openings ki PG (M.Tech / ME) kavali andi. B.Tech matrame ayite ippudu proceed cheyyalemu.'],
  [/\bfreshers?\b/i,
    'Yes, some faculty openings consider freshers who have completed the relevant postgraduate qualification. It depends on the college.',
    'Avunu andi, relevant PG complete chesina freshers ni konni colleges consider chesthayi. College batti untundi.'],
  [/\b(guarantee\w*|confirm job|sure job|pakka job)\b/i,
    'We cannot guarantee a job: the college selects after the interview. We help you with the process and never charge you.',
    'Job guarantee ivvalemu andi: interview tarvata college select chesthundi. Process lo memu help chesthamu, meeku ye charge undadu.'],
  [/\b(documents?|certificates? (needed|required|kavali|teesuk\w*))\b/i,
    'Keep these ready: 10th and Intermediate memos, B.Tech and M.Tech marks memos, PC, CMM and OD, PhD certificate if any, and experience / relieving letters.',
    'Ivi ready ga pettukondi: 10th, Inter memos, B.Tech, M.Tech marks memos, PC, CMM, OD, PhD certificate (unte), experience / relieving letters.'],
  [/\b(call me|please call|call cheyandi|call cheyyandi|call chey\w*|can you call|phone cheyandi)\b/i,
    'Sure. Our recruiter will call you. Which time is convenient for you?',
    'Sare andi, maa recruiter meeku call chestharu. Ee time lo call cheyyamantaru?'],
  [/\b(interview (process|ela|how|details|procedure)|interview process|selection process|next (step|enti)|what next|taruvata enti|tarvata enti)\b/i,
    'First we check your profile, then your resume is shared for shortlisting, then the college takes the interview and gives the final decision.',
    'Mundu mee profile chustamu, tarvata resume shortlisting ki pampistamu, tarvata college interview teesukoni final decision cheptundi.'],
  [/\b(which|what|ee|ye)\s+college\b|\bcollege (name|peru|edi|ekkada)\b/i,
    'The college is shared once your qualification and specialization match its requirement.',
    'Mee qualification, specialization requirement ki match ayyaka college peru cheptamu andi.'],
];
const DETAILS = /\b(job details|send (me )?(the )?details|full details|details (pampandi|pampu|send))\b/i;

function topicReply(input, te) {
  const hit = TOPICS.find(([re]) => re.test(String(input || '')));
  return hit ? (te ? hit[2] : hit[1]) : null;
}
module.exports = { topicReply, DETAILS };
