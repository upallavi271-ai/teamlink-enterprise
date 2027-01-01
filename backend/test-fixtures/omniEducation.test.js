// Omni-Channel WhatsApp AI on the Education numbers (omniwa/education.js): fixed trust answers, short vs detailed, job questions from the JD only.
//   node backend/test-fixtures/omniEducation.test.js
const assert = require('node:assert/strict');
const E = require('../src/omniwa/education');
// the portal footer (founder 2026-12-12) is cut off for the checks of what was SAID; it has its own test at the end
const withFooter = E.reply;
E.reply = async (...a) => { const o = await withFooter(...a); return o && o.reply ? { ...o, reply: o.reply.split(/\n\n(?=Please register on our TeamLink Job Portal\. When|Maa TeamLink Job Portal lo register avvandi\. Mee profile)/)[0] } : o; };

(async () => {
  assert.equal(E.trustReply('Do you charge any money?'), 'No. We do not charge candidates any money.');
  assert.match(E.trustReply('meeru emaina money charge chestara'), /^Ledu andi/);
  const real = E.trustReply('Is your company true?');
  assert.match(real, /genuine/); assert.match(real, /606, 6th Floor, Manjeera Trinity Corporate, KPHB/); assert.match(real, /https:\/\/tmlink\.in/);
  assert.match(E.trustReply('where is your office?'), /KPHB/);
  assert.equal(E.trustReply('What salary will the college give?'), null);
  assert.equal(E.trustReply('Does the college provide free food?'), null);
  assert.equal(E.trustReply('Where is the college located?'), null);
  assert.match(E.ackReply('Yes'), /confirming your interest/);
  assert.match(E.ackReply('avunu'), /note chesamu/);
  assert.equal(E.ackReply('yes, what is the salary?'), null);
  assert.ok(E.faqSearch('Will I get PF and ESI?').some((r) => /PF/.test(r.q)));

  let seen = '';
  const model = async (system) => { seen = system; return { reply: 'ok' }; };
  const job = { available: true, title: 'Assistant Professor CSE', salary: '30,000 per month', location: 'Guntur' };
  const fixed = await E.reply({}, 'any fees?', { model, history: [], job, openJobs: async () => null });
  assert.equal(fixed.written, true); assert.equal(seen, '', 'a trust question never reaches the model');
  await E.reply({}, 'what is the salary?', { model, history: [], job, openJobs: async () => null });
  assert.match(seen, /one to three short lines/); assert.match(seen, /Salary: 30,000 per month/); assert.match(seen, /about the job/);
  await E.reply({}, 'explain the job in detail', { model, history: [], job, openJobs: async () => null });
  assert.match(seen, /Up to eight short points/);
  await E.reply({}, 'what are the timings?', { model, history: [], job: { available: false }, openJobs: async () => null });
  assert.match(seen, /No job description is linked/);
  // the modules document: greeting + name, one question at a time, conditional questions, consent, registration link
  const F = require('../src/omniwa/educationFlow');
  // founder 2026-12-17
  {
    const at = (key, answers, more) => ({ campaignId: 'c1', key, answers, ...more });
    let x = F.turn('30000 per month', at('salary', { name: 'A', location: 'Guntur', teaching: '2 years' }), 'c1');
    assert.equal(x.state.key, 'expected'); assert.match(x.reply, /expecting/);
    x = F.turn('2 years', at('salary', { name: 'A', location: 'Guntur' }), 'c1');
    assert.equal(x.state.answers.teaching, '2 years'); assert.equal(x.state.answers.salary, undefined); assert.match(x.reply, /current salary/);
    x = F.turn('19,000', at('qualification', { name: 'A' }), 'c1');
    assert.match(x.reply, /current salary or the salary you expect/);
    x = F.turn('expected', x.state, 'c1'); assert.equal(x.state.answers.expected, '19,000'); assert.equal(x.state.key, 'location');
    x = F.turn('I am expecting 40k per month', at('salary', { name: 'A', location: 'G', teaching: '2 years' }), 'c1');
    assert.equal(x.state.key, 'salary'); assert.ok(x.state.answers.expected); assert.match(x.reply, /current salary/);
    // 15+ years: qualification, the two salaries, ratification, notice, resume
    const asked = [];
    let s = at('teaching', { name: 'A', location: 'Guntur' });
    for (const a of ['18 years', 'Ph.D completed in CSE', '90000 per month', '110000 per month', '2015', '1 month', 'later']) { x = F.turn(a, s, 'c1'); s = x.state; asked.push(s.key); if (s.resumeAsk) break; }
    assert.deepEqual(asked.slice(0, 6), ['qualification', 'salary', 'expected', 'ratification', 'notice', 'resume']);
    x = F.turn('I will not relocate', at('preferred', { name: 'A' }), 'c1');
    assert.match(x.reply, /notification/); assert.equal(x.link, F.REGISTER_LINK); assert.equal(x.state.registerAsk, true);
    assert.match(require('../src/omniwa/silentRemind').message(1, 3, { edu: { registerAsk: true, answers: {} } }), /not registered on our Job Portal yet[\s\S]*more good jobs/);
    // founder 2026-12-21: also those sent the link at the end of the screening; the registered ones are thanked and told to apply
    assert.match(require('../src/omniwa/silentRemind').message(1, 3, { edu: { portalSent: true, answers: {} } }), /not registered on our Job Portal yet/);
    assert.match(require('../src/omniwa/silentRemind').registeredMessage(false), /registered on our TeamLink Job Portal[\s\S]*apply/);
    assert.match(require('../src/omniwa/silentRemind').message(1, 3, {}), /are you busy/);
    assert.equal(require('../src/omniwa/silentRemind').DEFAULTS.everyHours, 1);
    const J2 = require('../src/omniwa/educationJobs');
    assert.equal(J2.placeOf('Ap lo kavali').name, 'Andhra Pradesh'); assert.equal(J2.placeOf('Near kkd').name, 'Kakinada');
    const y = F.turn('Yes', at('interview', {}, { askedWhen: true }), 'c1'); assert.match(y.reply, /interested/); assert.doesNotMatch(y.reply, /interview date/); assert.ok(!y.state.answers.interview);
    const seenAt = { model: async () => ({ reply: 'MODEL' }), history: [], job: { available: false }, save: async () => {}, openJobs: async (t, x, p) => (!p ? null : p.name === 'Andhra Pradesh' ? { list: '1. Assistant professor - Chittoor', places: ['Chittoor'] } : null) };
    const ap = await E.reply({ campaignId: 'c1' }, 'Ap lo kavali', { ...seenAt, state: at('interview', { name: 'A' }) });
    assert.match(ap.reply, /Andhra Pradesh[\s\S]*Chittoor/);
    const kkd = await E.reply({ campaignId: 'c1' }, 'Near kkd', { ...seenAt, state: at('interview', { name: 'A' }) });
    assert.match(kkd.reply, /Kakinada/); assert.doesNotMatch(kkd.reply, /its number/);
    const nos = await E.reply({}, 'no sir', { ...seenAt, state: { key: null, answers: {} }, history: [{ role: 'assistant', content: 'We currently have only positions in India; we can help you with those.' }] });
    assert.equal(nos.reply, 'Okay, thank you.');
    const J = require('../src/omniwa/educationJobs');
    const rows = [{ department: 'Education', experience: '0-2 yrs', client: { name: 'G.Pullaiah College' } }, { department: 'Education', client: { name: 'Geethanjali College' } }, { department: 'Education', experience: '2-6 yrs', client: { name: 'Other' } }];
    assert.equal(J.narrow(rows, { qualification: 'PhD', teaching: '10 years' }).length, 1);
    assert.equal(J.narrow(rows, { qualification: 'PhD', teaching: 'fresher' }).length, 2);
    assert.equal(J.narrow(rows, { qualification: 'PhD pursuing', teaching: '10 years' }).length, 3);
    const { junk } = require('../src/omniwa/spam');
    assert.equal(junk('You have won a lottery, click here http://bit.ly/abc'), 'fraud');
    assert.equal(junk('my profile https://linkedin.com/in/x'), null);
    // founder 2026-12-19: a YouTube link alone gets one line; the next link, and a bait link, get nothing
    assert.equal(junk('https://youtube.com/shorts/abc'), 'fraud'); assert.equal(junk('https://youtube.com/shorts/abc', ['https://youtu.be/x']), 'fraud'); assert.equal(junk('प्रधान मंत्री फ्री रिचार्ज योजना से आप अपने किसी भी नंबर को तीन महीने का फ्री रिचार्ज कर सकते है नीचे लिंक पर क्लिक करके https://x.co/ab'), 'fraud'); assert.equal(junk('My profile https://scholar.google.com/citations?user=abc please check'), null); assert.equal(junk('https://bit.ly/abc'), 'fraud');
    // founder 2026-12-18: only emoji gets no reply; a thumbs-up still does
    assert.equal(junk('😂😂😂'), null); assert.equal(junk('😂😂😂', ['😂']), 'noise'); assert.equal(junk('👍'), null); assert.equal(junk('yes'), null);
    const fwd = 'Thank you for contacting us. We will get back to you soon.';
    assert.equal(junk(fwd, [fwd]), 'repeat'); assert.equal(junk('yes', ['yes']), null);
    // founder 2026-12-18: a bare unknown link, and a message sent over and over, get no reply; a resume link and a place name repeated stay answered
    assert.equal(junk('http://sketchy.example/xyz'), 'fraud'); assert.equal(junk('https://drive.google.com/file/d/1/view my resume'), null);
    assert.equal(junk('Hello sir good morning', ['Hello sir good morning']), 'repeat'); assert.equal(junk('Hyderabad', ['Hyderabad']), null); assert.equal(junk('30000', ['30000']), null);
  }

  let r = F.turn('Interested', undefined, 'c1');
  assert.match(r.reply, /full name/); assert.equal(r.state.key, 'name');
  r = F.turn('Ravi Kumar', r.state, 'c1');
  assert.match(r.reply, /Thank you, Ravi Kumar\..*city/);
  // location, experience and salary are asked of everybody, right after the name
  r = F.turn('Guntur', r.state, 'c1'); assert.match(r.reply, /teaching experience/);
  // founder 2026-12-18: a fresher has no current salary, so it is not asked
  assert.match(F.turn('fresher', r.state, 'c1').reply, /expecting/);
  r = F.turn('2 years', r.state, 'c1'); assert.match(r.reply, /current salary/);
  assert.match(r.reply, /monthly or yearly/);
  const bare = F.turn('30, 40', r.state, 'c1'); assert.equal(bare.state.key, 'salary'); assert.match(bare.reply, /per month or per year\?/);
  const unit = F.turn('monthly', bare.state, 'c1'); assert.equal(unit.state.answers.salary, '30, 40 monthly'); assert.match(unit.reply, /qualification/);
  r = F.turn('3 lpa', r.state, 'c1'); assert.match(r.reply, /expecting/);
  r = F.turn('4 lpa', r.state, 'c1'); assert.match(r.reply, /qualification/);
  assert.equal(F.turn('what is the salary?', r.state, 'c1'), null);
  assert.match(F.again(r.state), /qualification/);
  r = F.turn('M.Sc Maths', r.state, 'c1');
  assert.match(r.reply, /NET \/ SET/);
  r = F.turn('NET 2019', r.state, 'c1');
  assert.match(r.reply, /Which year/);
  assert.match(F.turn('salary is low', r.state, 'c1').reply, /final salary/i);
  let s = { ...r.state, answers: { ...r.state.answers, teaching: 'fresher' } }; const keys = [];
  while (s.key !== 'consent') { keys.push(s.key); s = F.turn(s.key === 'teaching' ? 'fresher' : 'answer', s, 'c1').state; }
  assert.ok(keys.includes('industry') && keys.includes('docspg') && !keys.includes('phd') && !keys.includes('docsexp'), keys.join(','));
  const end = F.turn('yes', s, 'c1');
  assert.ok(end.reply.includes(F.REGISTER_LINK) && end.handoff && end.state.done);
  assert.equal(F.turn('yes', end.state, 'c1'), null, 'finished: not asked again');
  // a "yes" to a new promotion is a fresh application for that job (founder 2026-12-08): asked again from the name
  const re2 = F.turn('yes', end.state, 'c2');
  assert.ok(re2.state.key === 'name' && /full name/.test(re2.reply) && !Object.keys(re2.state.answers).length, 'a new promotion starts afresh');
  for (const w of ['YES IAM INTERESTED', "i'm intrested sir", 'I am looking for associate professor position']) assert.equal(F.turn(w, undefined, 'c4').state.key, 'name', w);
  assert.equal(F.turn('are you looking for me?', undefined, 'c4'), null);
  const ap = F.turn('HOW TO APLLY FOR THIS POSITION', undefined, 'c5');
  assert.ok(ap.reply.includes(F.REGISTER_LINK) && ap.state.key === 'name');
  let n = F.turn('not interested', undefined, 'c3');
  assert.match(n.reply, /why you are not interested/); assert.equal(F.turn('nonit', n.state, 'c3').search, 'nonit');
  const mid = F.turn('Ravi', F.turn('Interested', undefined, 'p1').state, 'p1').state;
  const atQual = ['Guntur', 'fresher', '3 lpa', '4 lpa'].reduce((x, w) => F.turn(w, x, 'p1').state, mid);
  const moved = F.turn('M.Tech IT', atQual, 'p2'); // a new promotion in the middle keeps the place
  assert.equal(moved.state.answers.qualification, 'M.Tech IT'); assert.equal(moved.state.key, 'passing'); assert.ok(!moved.state.itTalked);
  for (const w of ['I am interested in teaching and IT both', 'naaku IT lo interest undi', 'I prefer software field', 'IT loo interested', 'it lo interest undi']) { const x = F.turn(w, mid, 'p1'); assert.ok(x.showOpen, w); assert.match(x.reply, /qualification/); assert.equal(x.state.itStep, 'qual'); }
  const J = require('../src/omniwa/educationJobs');
  assert.deepEqual(J.departmentOf('nonit'), ['Manufacturing']); assert.deepEqual(J.departmentOf('assistant professor cse'), ['Education']); assert.deepEqual(J.departmentOf('java developer'), ['IT']);
  assert.equal(J.rank([{ title: '2D ECHO Technicians' }, { title: 'Faculty - CSE', location: 'Hyderabad' }], J.wordsOf('M.Tech CSE')).rows[0].title, 'Faculty - CSE');
  // all that is available is listed: the fresher openings first, then the experienced ones, the match first within each (founder 2026-12-08)
  assert.deepEqual(J.rank([{ title: 'Faculty - ECE', experience: '2-6 yrs' }, { title: 'Faculty - CSE', experience: '2-6 yrs' }, { title: 'Lab Assistant', experience: '0-1 yrs' }], ['cse']).rows.map((x) => x.title), ['Lab Assistant', 'Faculty - CSE', 'Faculty - ECE']);
  assert.deepEqual(J.rank([{ title: 'Faculty – CSE', experience: '2-6 yrs' }, { title: 'Assistant professor', experience: '0-2 yrs (freshers can apply)' }, { title: 'Professor', experience: '6-8 yrs' }, { title: 'Associate and assistant professors', experience: 'freshers' }], ['cse']).rows.map((x) => x.title), ['Assistant professor', 'Associate and assistant professors', 'Faculty – CSE', 'Professor']);
  const full = Array.from({ length: 8 }, (x, i) => ({ title: `CSE Faculty ${i}`, experience: '2-6 yrs' })).concat({ title: 'Teacher' }, { title: 'Assistant professor', experience: '0-2 yrs' });
  const six = J.rank(full, ['cse']).rows.map((x) => x.title);
  assert.equal(six.length, 6); assert.ok(six.includes('Assistant professor'), six.join(','));
  // the details form: mandatory fields, and the link in the greeting and when asked
  const FF = require('../src/omniwa/candidateFormFields');
  const empty = FF.clean({});
  assert.deepEqual(FF.missing(empty, false), ['full name', 'contact number (10 digits)', 'email ID', 'qualification', 'current salary (0 if none)', 'expected salary', 'salary per month or per year', 'documents available', 'resume']);
  const full1 = FF.clean({ name: 'Ravi', contact: '+91 98765 43210', email: 'r@x.com', qualifications: ['M.Tech / M.E', 'B.Tech / B.E'], mtechBranches: ['CSE'], btechBranches: ['ECE'], currentSalary: '30000', expectedSalary: '40000', salaryPer: 'month', documents: ['10th memo'], teachingYears: '2' });
  assert.deepEqual(FF.missing(full1, true), []);
  assert.equal(FF.toCandidate(full1).education, 'M.Tech (CSE), B.Tech (ECE)'); assert.equal(FF.toCandidate(full1).phone, '9876543210'); assert.equal(FF.toAnswers(full1).salary, '30000 per month, expected 40000 per month');
  const html = require('../src/omniwa/candidateFormPage').form({ data: { name: '"><script>x</script>' }, jobPlaces: ['Hyderabad'] });
  assert.ok(!html.includes('<script>x') && /Yes, continue with my profile/.test(html) && /Edit \/ add more details/.test(html));
  new Function(html.split('<script>')[1].split('</script>')[0]);
  const { PLACES } = require('../src/omniwa/candidateFormPlaces');
  assert.deepEqual(FF.STATES.map((x) => PLACES[x].length), [28, 33, 38, 31, 14, 36, 23]);
  assert.ok(html.includes('id="state"') && html.includes('id="district"') && !html.includes('<details>'));
  const url = 'https://teamlink.teamlinks.in/api/public/candidate-form/abc';
  const hello = await E.reply({ campaignId: 'f' }, 'Interested', { model, history: [], job, openJobs: async () => null, save: async () => {}, formLink: async () => url });
  assert.ok(hello.reply.includes(url) && /full name/.test(hello.reply) && hello.trusted.includes(url));
  const askf = await E.reply({}, 'form pampandi', { model, history: [], job, openJobs: async () => null, state: { key: 'name', answers: {} }, formLink: async () => url });
  assert.ok(askf.reply.includes(url));
  // who is this: the promotion sender's name; a bot is admitted when asked
  const me = await E.reply({ ownerName: 'Sneha' }, 'who is this may i know your name', { model, history: [], job, openJobs: async () => null, state: { key: 'name', answers: {} } });
  assert.match(me.reply, /virtual assistant of Sneha's team/); assert.match(me.reply, /full name/);
  const botQ = (await E.reply({ ownerName: 'Sravanthi' }, 'are you a bot or human?', { model, history: [], job, openJobs: async () => null })).reply;
  assert.match(botQ, /virtual assistant of Sravanthi's team/); assert.ok(!/\b(i am|i'm) (a )?(human|person|real)/i.test(botQ), botQ);
  { const T = require('../src/omniwa/tools'); const l = T.sameJobsText([{ number: 1, title: 'Hardware Engineer', location: 'Hyderabad' }], 1); assert.match(l, /only jobs open right now/); assert.match(l, /1\. Hardware Engineer - Hyderabad/); assert.ok(T.asksWfh('there is any possible for work from home') && !T.asksWfh('what is the salary'));
    assert.match(T.wfhAnswer({ location: 'Hyderabad (Onsite)' }).text, /^No, work from home is not available/); assert.match(T.wfhAnswer({ workMode: 'Remote' }).text, /^Yes/); assert.ok(T.wfhAnswer({ location: 'Pune' }).missing); }
  assert.match(E.identityReply('may i know your name', 'Sravanthi'), /virtual assistant of Sravanthi's team/); assert.match(E.identityReply('name', 'Sravanthi'), /Sravanthi/);
  assert.equal(E.identityReply('may i know your name', ''), null); assert.equal(E.identityReply('what is the salary', 'Sravanthi'), null);
  assert.match((await E.reply({}, 'are you a bot?', { model, history: [], job, openJobs: async () => null })).reply, /virtual assistant/);
  assert.match((await E.reply({ ownerName: 'Edu 1' }, 'mee peru enti', { model, history: [], job, openJobs: async () => null })).reply, /virtual assistant ni andi, Edu 1 team/);
  const iv = { campaignId: 'i', key: 'interview', answers: {} };
  const pct = F.turn('80%', iv, 'i'); assert.equal(pct.state.key, 'interview'); assert.ok(!pct.handoff && /which day and time/.test(pct.reply));
  for (const w of ['1, tomorrow 11 am', '2', 'repu 11 ki', 'Monday morning']) assert.ok(F.turn(w, iv, 'i').handoff, w);
  const many = await E.reply({}, 'any openings?', { model: async () => ({ reply: '' }), history: [], job: {}, openJobs: async () => ({ list: Array.from({ length: 20 }, (x, i) => `${i + 1}. Assistant Professor Computer Science - Hyderabad - 2-6 yrs`).join('\n') }), save: async () => {} });
  assert.ok(many.reply.length <= 700 && /full name/.test(many.reply));
  const openJobs = async () => ({ list: '1. Faculty - CSE - Hyderabad' });
  const a = await E.reply({}, 'any openings?', { model, history: [], job, openJobs });
  assert.match(a.reply, /Faculty - CSE/); assert.match(a.reply, /full name/);
  const b = await E.reply({}, 'tell me about the campus', { model: async () => ({ reply: 'Our recruiter will confirm it.' }), history: [], job, openJobs });
  assert.doesNotMatch(b.reply, /recruiter will confirm/);
  assert.match(E.topicReply('M.Tech pursuing, can I apply?'), /completed M\.Tech/);
  assert.match(E.topicReply('I have only B.Tech, eligible aa?'), /PG|postgraduate/);
  assert.match(E.topicReply('I am a fresher, can I apply?'), /freshers/);
  assert.match(E.topicReply('do you give job guarantee?'), /share your profile/);
  assert.match(E.topicReply('what documents are needed?'), /CMM/);
  assert.match(E.topicReply('call me'), /call/);
  assert.equal(E.topicReply('what is the salary?'), null);
  assert.equal((await E.reply({}, 'send me the job details', { model, history: [], job, sent: ['OUR PROMO'] })).reply, 'OUR PROMO');
  // a place they name is answered for that place, honestly, and not asked again
  assert.equal(J.placeOf('Interested in Uttar Pradesh').name, 'Uttar Pradesh'); assert.equal(J.placeOf('M.Tech CSE'), null);
  assert.ok(J.inPlace('Pune', J.placeOf('openings in Maharashtra?'))); assert.ok(!J.inPlace('Pune', J.placeOf('Mumbai jobs')));
  let kept;
  const elsewhere = async (t, x, place) => (place ? null : { list: '1. Faculty - CSE - Pune' });
  const up = await E.reply({}, 'Interested in Uttar Pradesh', { model, history: [], job, openJobs: elsewhere, save: async (st) => { kept = st; } });
  assert.match(up.reply, /no openings in Uttar Pradesh/); assert.match(up.reply, /Pune/); assert.match(up.reply, /full name/);
  assert.equal(kept.answers.preferred, 'Uttar Pradesh'); assert.equal(F.nextKey({ ...kept.answers, name: 'a', qualification: 'M.Tech', passing: '1', ug: '1', teaching: '2', location: 'x' }), 'salary');
  const there = await E.reply({}, 'Pune lo openings unnaya', { model, history: [], job, openJobs });
  assert.match(there.reply, /Pune lo ippudu unna openings/);
  // after consent the open roles are shown and an interview is asked for; a "no" gets one honest reason
  let st2;
  const fin = await E.reply({ campaignId: 'c1' }, 'yes', { model, history: [], job, openJobs, state: { campaignId: 'c1', key: 'consent', answers: { name: 'Ravi', qualification: 'M.Tech CSE', preferred: 'Hyderabad' } }, save: async (x) => { st2 = x; } });
  assert.ok(fin.reply.includes(F.REGISTER_LINK) && fin.ctx.handoff); assert.match(fin.reply, /Faculty - CSE/); assert.match(fin.reply, /attend an interview/); assert.equal(st2.key, 'interview');
  const no1 = F.turn('no', st2, 'c1');
  assert.match(no1.reply, /holding you back/); assert.equal(no1.state.key, 'interview');
  const yes1 = F.turn('1, Monday 11 am', st2, 'c1');
  assert.match(yes1.handoff, /Arrange an interview: 1, Monday/); assert.ok(yes1.state.done);
  // one reminder, only mid-questions, only to a test number, inside the window
  for (const hi of ['Hello\nYes', 'Hello sir', 'YES']) assert.equal(require('../src/omniwa/educationFlow').turn(hi, undefined, 'c1').state.key, 'name', hi);
  const el = await require('../src/omniwa/education').reply({ campaignId: 'c1' }, 'As I am having more than 10 yrs am I eligible for any of the position mentioned here', { formLink: async () => 'https://x/f', history: [], sent: [] });
  assert.ok(/whether you are eligible/.test(el.reply) && el.reply.split('https://x/f').length === 2 && /full name/.test(el.reply), el.reply);
  for (const w of ['Okay', 'YES', 'I am interested']) {
    const o = await require('../src/omniwa/education').reply({ campaignId: 'c1' }, w, { state: { campaignId: 'c1', key: null, done: true, answers: { consent: 'yes', confirm: 'checked' } }, history: [], sent: [] });
    assert.ok(/update you here/.test(o.reply) && !/another industry/.test(o.reply), w + ': ' + o.reply);
  }
  const Ed = require('../src/omniwa/education');
  const hrq = 'I am looking for HR recruiter position, is there any openings';
  const hrYes = await Ed.reply({ campaignId: 'c1' }, hrq, { hrJobs: async () => ({ list: '1. HR Recruiter - Hyderabad' }), history: [], sent: [] });
  assert.ok(/HR Recruiter - Hyderabad/.test(hrYes.reply), hrYes.reply);
  const hrNo = await Ed.reply({ campaignId: 'c1' }, hrq, { hrJobs: async () => null, history: [], sent: [] });
  assert.ok(/no HR openings/.test(hrNo.reply), hrNo.reply);
  let savedChat = { key: null, done: true, formDone: true, answers: { name: 'Kota Maneesha', location: 'Kolkata', qualification: 'M.Tech (CSE)', consent: 'yes' } };
  const say2 = (t) => Ed.reply({ campaignId: 'c1' }, t, { state: savedChat, save: async (x) => { savedChat = x; }, formLink: async () => 'https://x/f', history: [], sent: [] });
  for (const t of ['what details I have already filled the form above', 'What should I do now']) {
    const r = await say2(t);
    assert.ok(/Kolkata/.test(r.reply) && /Send the correct/.test(r.reply) && !r.reply.includes('https://x/f'), r.reply);
  }
  assert.ok(/noted your change/.test((await say2('Location: Guntur')).reply) && savedChat.answers.location === 'Guntur');
  assert.ok(/no changes/.test((await say2('no')).reply));
  const J2 = require('../src/omniwa/educationJobs');
  for (const t of ['I am medical graduate in MD/MS OBGY', 'which specialization cause i am from obgy']) {
    assert.equal(J2.specialityOf(t).name, 'OBG / Gynaecology');
    const r = await Ed.reply({ campaignId: 'c1' }, t, { specJobs: async () => ({ list: '1. Professor — OBG' }), history: [], sent: [] });
    assert.ok(/open now for OBG/.test(r.reply) && /Professor — OBG/.test(r.reply), r.reply);
  }
  assert.equal(J2.specialityOf('I am interested, send me the details'), null);
  const block = 'Kota Maneesha\nmteamlink@gmail.com\n9959283444\nM.Tech CSE\n8 YEARS\nhydrabad';
  const got = await Ed.reply({ campaignId: 'c1' }, block, { history: [], sent: [] });
  assert.ok(/received your details/.test(got.reply) && !/full name/.test(got.reply), got.reply);
  const Fl = require('../src/omniwa/educationFlow');
  const fr = Fl.turn("it's not for me and i am asking all details for my friend", { campaignId: 'c1', key: 'notice', answers: {} }, 'c1');
  assert.ok(/their qualification/.test(fr.reply) && fr.state.key === null, fr.reply);
  const n1 = Fl.turn('I am not looking for job', { campaignId: 'c1', key: 'notice', answers: {} }, 'c1');
  assert.ok(/why you are not interested/.test(n1.reply), n1.reply);
  const n2 = Fl.turn('not interested', n1.state, 'c1');
  assert.ok(/why you are not interested/.test(n2.reply), n2.reply);
  const nd = await Ed.reply({ campaignId: 'c1' }, 'no', { state: { key: null, done: true, answers: { name: 'Ravi' } }, history: [{ role: 'assistant', content: 'Okay. Do you have any other doubts? Please ask us here.' }], sent: [] });
  assert.ok(nd.reply.includes('once your interview is scheduled'), nd.reply);
  let talk = { campaignId: 'c1', key: null, done: true, answers: { name: 'Ravi', consent: 'yes', confirm: 'checked' } };
  const tell = () => Ed.reply({ campaignId: 'c1' }, 'okay', { state: talk, save: async (x) => { talk = x; }, history: [], sent: [] });
  assert.ok((await tell()).reply.includes('update you here'));
  const twice = (await tell()).reply;
  assert.ok(twice && !twice.includes('?'), twice);
  const Fq = require('../src/omniwa/educationFlow');
  assert.equal(Fq.turn('First let me know what job opportunities you have', { campaignId: 'c1', key: 'name', answers: {} }, 'c1'), null);
  assert.equal(Fq.turn('for what position is this M.Tech - CSE - Hyderabad - 2-6 yrs', { campaignId: 'c1', key: 'teaching', answers: {} }, 'c1'), null);
  assert.notEqual(Fq.turn('Kukatpally, Hyderabad', { campaignId: 'c1', key: 'location', answers: { name: 'R' } }, 'c1'), null);
  const Jq = require('../src/omniwa/educationJobs');
  assert.equal(Jq.roleAsked('I am looking for Data Analyst position .Do you have any vacancy?'), 'Data Analyst');
  assert.equal(Jq.roleAsked('Can i know if we have vaccacy for school'), null);
  assert.equal(Jq.roleAsked('Is there any vacancies for btech?'), 'btech');
  assert.ok(Jq.covers('4. Teacher', 'school') && !Jq.covers('1. Professor - Hyderabad', 'Data Analyst'));
  const da = await Ed.reply({ campaignId: 'c1' }, 'I am looking for Data Analyst position .Do you have any vacancy?', { openJobs: async () => ({ list: '1. Professor - Hyderabad' }), history: [], sent: [] });
  assert.ok(/also hire for IT \/ Software/.test(da.reply), da.reply);
  const at = await Ed.reply({ campaignId: 'c1' }, 'I Will attend the interview', { state: { key: null, done: true, answers: { name: 'R' } }, history: [], sent: [] });
  assert.ok(/once the college schedules/.test(at.reply), at.reply);
  const qf = await Ed.reply({ campaignId: 'c1' }, 'M.Tech CSE', { state: { campaignId: 'c1', key: 'qualification', answers: { name: 'R', location: 'Guntur', teaching: '2 years', salary: '30000 per month, expected 40000 per month' } }, save: async () => {}, openJobs: async () => ({ list: '1. Faculty – CSE - Hyderabad\n2. B\n3. C\n4. D', matched: true }), history: [], sent: [] });
  assert.ok(/match your profile/.test(qf.reply) && /Faculty – CSE/.test(qf.reply) && !/4\. D/.test(qf.reply) && /\?/.test(qf.reply), qf.reply);
  const gf = await Ed.reply({ campaignId: 'c1' }, 'will they pay 40k for guest faculty', { history: [], sent: [] });
  assert.ok(/30,000 - ₹35,000/.test(gf.reply) && /no guest faculty opening at present/.test(gf.reply) && !/interviewer/.test(gf.reply), gf.reply);
  const gp = await Ed.reply({ campaignId: 'c1' }, 'guest faculty openings?', { state: { key: null, done: true, answers: { qualification: 'Ph.D CSE' } }, history: [], sent: [] });
  assert.ok(/fits these openings/.test(gp.reply), gp.reply);
  const R = require('../src/omniwa/educationRemind');
  const H = 3600000; const t0 = 100 * H;
  const c = { e164: '911', mode: 'ai', state: 'active', lastInboundAt: t0, lastAiAt: t0 + 1000, collected: JSON.stringify({ edu: { key: 'salary', answers: {} } }) };
  assert.ok(R.due(c, t0 + 4 * H, ['911']));
  assert.ok(R.due(c, t0 + H / 3, ['911']) && !R.due(c, t0 + H / 4, ['911']) && !R.due(c, t0 + 25 * H, ['911']) && R.due(c, t0 + 4 * H, []) && !R.due(c, t0 + 4 * H, ['922']));
  assert.ok(!R.due({ ...c, collected: JSON.stringify({ edu: { key: 'salary', reminded: true } }) }, t0 + 4 * H, ['911']));
  assert.ok(!R.due({ ...c, mode: 'paused' }, t0 + 4 * H, ['911']) && !R.due({ ...c, state: 'needs_human' }, t0 + 4 * H, ['911']));
  assert.ok(R.due({ ...c, state: 'needs_human', collected: JSON.stringify({ edu: { key: 'interview' } }) }, t0 + 4 * H, ['911']));
  assert.match(R.message({ key: 'salary' }), /busy[\s\S]*what time/);
  let kept2;
  const waitSt = { key: 'salary', answers: {}, reminded: true, awaitTime: true };
  const b1 = await E.reply({}, 'I am busy now', { model, history: [], job, openJobs: async () => null, state: waitSt, save: async (x) => { kept2 = x; } });
  assert.match(b1.reply, /What time/); assert.ok(kept2.awaitTime);
  // founder 2026-12-05: the chat itself messages at their time; no recruiter is brought in or mentioned
  const noon = Date.UTC(2026, 11, 5, 5, 53); // 11:23 am IST
  const T = require('../src/omniwa/educationTime');
  assert.equal(T.wantedAt('11:30 ki free ga vuntanu apudu msg chey naku', noon), Date.UTC(2026, 11, 5, 6, 0));
  assert.equal(T.say(T.wantedAt('tomorrow 5 pm', noon), noon), '5:00 pm tomorrow');
  assert.equal(T.wantedAt('after 2 hours', noon), noon + 2 * 3600000);
  assert.equal(T.wantedAt('I have 5 years experience', noon), null);
  const b2 = await E.reply({}, '11:30 ki free ga vuntanu apudu msg chey naku', { now: noon, model, history: [], job, openJobs: async () => null, state: kept2, save: async (x) => { kept2 = x; } });
  // founder 2026-12-29: nothing is planned until they confirm, and a CGPA is never a time
  assert.equal(b2.reply, 'Meeku 11:30 am ki ivala message cheyyamantara? YES ani reply ivvandi.');
  assert.ok(kept2.confirmAt && !kept2.callAt);
  assert.equal(T.wantedAt('2020 8.35 cgpa', noon), null);
  const yes = await E.reply({}, 'yes', { now: noon, model, history: [], job, openJobs: async () => null, state: kept2, save: async (x) => { kept2 = x; } });
  assert.equal(yes.reply, 'Sare andi. 11:30 am ki ivala meeku message chesthanu.');
  let st9 = { key: 'salary', answers: {}, confirmAt: noon + 3600000 };
  const no = await E.reply({}, 'no', { now: noon, model, history: [], job, openJobs: async () => null, state: st9, save: async (x) => { st9 = x; } });
  assert.match(no.reply, /time/); assert.ok(st9.awaitTime && !st9.confirmAt && !st9.callAt);
  assert.ok(!b2.ctx.handoff && kept2.callAt && !kept2.awaitTime && !kept2.answers.salary);
  const b3 = await E.reply({}, 'apudu msg chey naku', { now: noon, model, history: [], job, openJobs: async () => null, state: kept2, save: async (x) => { kept2 = x; } });
  assert.equal(b3.reply, 'Sare andi.'); assert.ok(!kept2.answers.salary);
  const due = { e164: '911', mode: 'ai', state: 'active', lastInboundAt: noon, lastAiAt: noon, collected: JSON.stringify({ edu: kept2 }) };
  assert.equal(R.due(due, kept2.callAt - 60000, ['911']), false);
  assert.equal(R.due(due, kept2.callAt, ['911']), true);
  assert.match(R.message(kept2), /cheppina time[\s\S]*salary/);
  // an interest message while a question is owed is not stored as its answer
  const wait = F.turn('Interested', undefined, 'q1').state;
  for (const w of ['yes iam interested', 'Yes', 'hi']) { const x = F.turn(w, wait, 'q1'); assert.equal(x.state.key, 'name', w); assert.equal(x.state.answers.name, undefined, w); assert.match(x.reply, /full name/, w); }
  assert.equal(F.turn('Sravanthi', wait, 'q1').state.answers.name, 'Sravanthi');
  // a salary question is answered with the salary, not with the fresher topic
  const promoPay = 'Hello\n**Salary:**\n• **Freshers:** 3.5 LPA - 5.0 LPA\n• **Experienced:** Based on experience\n\nReply YES';
  const p = await E.reply({}, 'how mach they pay for fresher', { model, history: [], job: { available: false }, openJobs, sent: [promoPay] });
  assert.match(p.reply, /Freshers: 3\.5 LPA/); assert.match(p.reply, /Experienced/); assert.doesNotMatch(p.reply, /consider freshers|Reply YES/);
  // spelling mistakes are understood; names and other words stay as typed
  const { fixSpelling } = require('../src/omniwa/educationSpell');
  assert.equal(fixSpelling('iam intrsted , sallary entha? lcoation and experiecn'), 'iam interested , salary entha? location and experience');
  assert.equal(fixSpelling('Sai Sirisha, Kukatpally, I have interest'), 'Sai Sirisha, Kukatpally, I have interest');
  const sp = await E.reply({}, 'wat is the sallary', { model, history: [], job: { available: false }, openJobs, sent: [promoPay] });
  assert.match(sp.reply, /3\.5 LPA/);
  // not interested: a reason is asked, one more honest try with a question, then it is accepted
  const first = F.turn('not interested', undefined, 'z1');
  const second = F.turn('not interested', first.state, 'z1');
  assert.ok(second.reply.includes('never charge') && second.reply.includes('why you are not interested')); assert.ok(second.state.field && !second.notInterested);
  const third = F.turn('not interested', second.state, 'z1');
  assert.ok(third.notInterested && third.state.done);
  // nothing is asked twice: not after answering a query, not on a new promotion, not what they volunteered
  const q = 'May I know your full name, please?';
  const was = [{ role: 'assistant', content: `Greetings
${q}` }];
  const rq = await E.reply({}, 'any fees?', { model, history: was, job, openJobs, state: { key: 'name', answers: {} } });
  assert.match(rq.reply, /do not charge/); assert.ok(!rq.reply.includes(q));
  // a new promotion's "Interested" is a fresh application (founder 2026-12-08, was: nothing asked again)
  const again2 = F.turn('Interested', { campaignId: 'a', key: null, done: true, answers: { name: 'Ravi', location: 'Guntur' } }, 'b');
  assert.equal(again2.state.key, 'name');
  const vol = F.turn('Ravi, M.Tech CSE, fresher, expecting 4 LPA', F.turn('Interested', undefined, 'v').state, 'v').state;
  assert.equal(vol.key, 'location'); assert.ok(vol.answers.salary && vol.answers.teaching && vol.answers.qualification);
  // the founder's certificate / data / interview answers; each fits one WhatsApp reply
  const C = require('../src/omniwa/educationConcerns');
  for (const [w, want] of [['I am not ready to submit my certificates', /remain with you/], ['it is illegal to collect certificates', /surrender/], ['why should I share all my data? I already shared my CV', /valid question/], ['when will the interview and process happen?', /shortlists your profile/], ['certificates ivvanu', /deposit cheyyalsina/]]) {
    const x = await E.reply({}, w, { model, history: [], job, openJobs, state: { key: 'docs10', answers: {} }, save: async (st) => { assert.ok((st.askedQ || st.key !== 'docs10') && !Object.values(st.answers).includes(w), 'stored as an answer'); } });
    assert.match(x.reply, want, w);
  }
  for (const w of ['Yes I have all certificates', "I don't have my OD yet", 'I will submit my documents', 'M.Tech CSE']) assert.equal(C.concernReply(w), null, w);
  for (const c of C.CONCERNS) assert.ok(c[1].length <= 640 && c[2].length <= 640, c[1].slice(0, 30));
  // the knowledge base reaches the model with the closest lines; unconfirmed practice is left out
  const Kb = require('../src/omniwa/educationKb');
  assert.match(Kb.search('Is NET required for engineering faculty?'), /SET applies to science/);
  // NPTEL comes in only as the founder's 7 Dec documents put it: it never makes anyone eligible
  for (const line of Kb.SECTIONS.flatMap((x) => x.lines).filter((l) => /NPTEL/.test(l) && !/\?$/.test(l))) assert.match(line, /not|never|no rule/, line);
  await E.reply({}, 'can I become associate professor without phd', { model, history: [], job, openJobs: async () => null });
  assert.match(seen, /KNOWLEDGE BASE:\s*\[/);
  // what they already gave is not asked again
  const told = { netset: 'no', name: 'A', location: 'Hyd', teaching: 'fresher', salary: '3', expected: '4', qualification: 'btech ece, mtech cse' };
  const ug = F.turn('btech 2019,mtech -2022 - 58%,605', { campaignId: 'u', key: 'passing', answers: told }, 'u');
  assert.equal(ug.state.key, 'industry', ug.state.key); assert.doesNotMatch(ug.reply, /thank/i);
  assert.equal(F.nextKey({ ...told, qualification: 'mtech cse', passing: '2022' }), 'ug');
  const al = F.turn('yes i already told you', ug.state, 'u');
  assert.match(al.reply, /Sorry about that/); assert.equal(al.state.key, 'preferred');
  // an ongoing Ph.D. (founder 2026-12-22): when it completes, when the documents come, ready to join meanwhile; publications are not asked
  const doing = { campaignId: 'u', key: 'phd', answers: { name: 'A', location: 'Hyd', teaching: '5 years', salary: '5', expected: '8', qualification: 'M.Tech, Ph.D (pursuing)' } };
  const p1 = F.turn('Ongoing', doing, 'u');
  assert.equal(p1.state.key, 'phdwhen'); assert.match(p1.reply, /which year will your Ph\.D\. be completed[\s\S]*documents/i); assert.doesNotMatch(p1.reply, /publications|scholars/i);
  const p2 = F.turn('2027, documents by Dec 2027', p1.state, 'u');
  assert.equal(p2.state.key, 'phdjoin'); assert.match(p2.reply, /ready to join while your Ph\.D\. is still ongoing/i);
  const p3 = F.turn('yes ready', p2.state, 'u');
  assert.ok(!['research', 'phdwhen', 'phdjoin'].includes(p3.state.key), p3.state.key);
  const done = F.turn('Completed from JNTU 2020', { ...doing, answers: { ...doing.answers, qualification: 'M.Tech, Ph.D' } }, 'u');
  assert.equal(done.state.key, 'research'); // a completed Ph.D. is asked about publications as before
  // nothing in their place: the open ones nearby are named
  assert.deepEqual(J.nearbyOf(J.placeOf('Vijayawada')).slice(0, 2).map((x) => x.name), ['Andhra Pradesh', 'Telangana']);
  const byPlace = async (t, x, place) => (!place ? { list: '1. Faculty - Delhi' } : place.name === 'Telangana' ? { list: '1. Faculty - CSE - Hyderabad', places: ['Hyderabad'] } : null);
  let held;
  const nb = await E.reply({}, 'any jobs in Vizag?', { model, history: [], job, openJobs: byPlace, save: async (x) => { held = x; } });
  assert.match(nb.reply, /no vacancies in Vizag[\s\S]*nearby locations: Hyderabad\.\nShall I share/); assert.doesNotMatch(nb.reply, /Faculty|Delhi/);
  const ys = await E.reply({}, 'yes tell me', { model, history: [], job, openJobs: byPlace, state: held, save: async (x) => { held = x; } });
  assert.match(ys.reply, /Faculty - CSE - Hyderabad[\s\S]*full name/); assert.ok(!held.nearOffer);
  // the nearby places were offered and the candidate names one of them instead of saying yes (founder 2026-12-22 screenshot: "Hyderabad" got "Sorry, I did not get that")
  let held2;
  await E.reply({}, 'any jobs in Vijayawada?', { model, history: [], job, openJobs: byPlace, save: async (x) => { held2 = x; } });
  const named = await E.reply({}, 'Hyderabad', { model, history: [], job, openJobs: async (t, x, place) => (place && place.name === 'Hyderabad' ? { list: '1. Faculty - CSE - Hyderabad', places: ['Hyderabad'] } : place && place.name === 'Vijayawada' ? null : null), state: held2, save: async (x) => { held2 = x; } });
  assert.doesNotMatch(named.reply, /did not get that/i); assert.match(named.reply, /Faculty - CSE - Hyderabad/);
  const pr = await E.reply({}, 'Vijayawada', { model, history: [], job, openJobs: byPlace, state: { campaignId: null, key: 'preferred', answers: { name: 'A' } }, save: async () => {} });
  assert.match(pr.reply, /nearby locations: Hyderabad/);
  assert.ok(J.inPlace('Visakhapatnam', J.placeOf('vizag')));
  // IT interest: the ATS is looked at; real IT openings are shown, none means we say none
  const itJobs = async (w) => (/it software/.test(w) ? { list: '1. Java Developer - Hyderabad' } : { list: '1. Faculty - CSE' });
  const has = await E.reply({}, 'IT loo interested', { model, history: [], job, openJobs: itJobs, save: async () => {} });
  assert.match(has.reply, /Java Developer/); assert.doesNotMatch(has.reply, /no IT opening/);
  const none = await E.reply({}, 'IT loo interested', { model, history: [], job, openJobs: async (w) => (/it software/.test(w) ? null : { list: '1. Faculty - CSE' }), save: async () => {} });
  assert.match(none.reply, /IT \/ Software industry/); assert.match(none.reply, /qualification/); // "no IT openings" comes after qualification and experience (founder 2026-12-12)
  // founder 2026-12-05: after the questions they check what we hold, imported details included, and correct it
  {
    const C = require('../src/omniwa/educationConfirm');
    const record = { name: 'Old Name', email: 'ravi@example.com', location: 'Nellore' };
    const answers = { name: 'Ravi', location: 'Guntur', teaching: '2 years', salary: '30k, 40k', qualification: 'Ph.D CSE', phd: 'done', research: '3', netset: 'no', passing: '2020', ug: 'B.Tech CSE 2015', preferred: 'Hyderabad', working: 'not working', joining: 'now', docs10: 'yes', docsug: 'yes', docspg: 'yes', resume: 'later' };
    let st = { campaignId: 'k', key: 'docsexp', answers };
    let o = F.turn('yes', st, 'k', record);
    assert.equal(o.state.key, 'confirm');
    const { email, ...noEmail } = { ...answers };
    const noMail = F.turn('yes', { campaignId: 'k', key: 'docsexp', answers: noEmail }, 'k');
    assert.equal(noMail.state.key, 'email'); assert.match(noMail.reply, /email ID/);
    const bad = F.turn('ravi gmail', noMail.state, 'k'); assert.equal(bad.state.key, 'email'); assert.match(bad.reply, /name@gmail\.com/);
    const good = F.turn('ravi@gmail.com', bad.state, 'k'); assert.equal(good.state.key, 'confirm'); assert.match(good.reply, /Email: ravi@gmail\.com/);
    const old = F.turn('Interested', { campaignId: 'k', key: null, done: true, answers: { ...noEmail, docsexp: 'yes', consent: 'yes' } }, 'k');
    assert.equal(old.state.key, 'email');
    const old2 = F.turn('yes', F.turn('ravi@gmail.com', old.state, 'k').state, 'k'); assert.ok(old2.state.done && old2.handoff);
    assert.match(o.reply, /Name: Ravi\nEmail: ravi@example.com/); assert.match(o.reply, /Current location: Guntur/); assert.match(o.reply, /correct\?/);
    assert.match(F.turn('no', o.state, 'k').reply, /Which detail is wrong/);
    const fix = F.turn('Location: Vijayawada, salary is 45k', o.state, 'k');
    assert.equal(fix.state.answers.location, 'Vijayawada'); assert.equal(fix.state.answers.salary, '45k'); assert.match(fix.reply, /Current location: Vijayawada/);
    let saved;
    const via = await E.reply({ campaignId: 'k' }, 'preferred location: Vizag', { history: [{ role: 'assistant', content: o.reply }], state: o.state, save: async (x) => { saved = x; }, openJobs: async () => null });
    assert.equal(saved.answers.preferred, 'Vizag'); assert.match(via.reply, /Preferred location: Vizag[\s\S]*correct\?/);
    const ok = F.turn('yes', fix.state, 'k');
    assert.equal(ok.state.key, 'consent');
    assert.match(F.turn('yes', ok.state, 'k').handoff, /Corrected: location: Vijayawada/);
    assert.equal(F.nextKey({ name: 'a', location: 'a', teaching: 'a', salary: 'a', expected: 'a', qualification: 'Ph.D', phd: 'a' }), 'research');
    assert.deepEqual(C.corrections('my name is Ravi Teja').changes, { name: 'Ravi Teja' });
  }
  // founder 2026-12-05: only a real answer to that question is kept; the chat in the screenshot saved every line as a detail
  {
    const A = require('../src/omniwa/educationAnswers');
    const C = require('../src/omniwa/educationConfirm');
    const junk = { name: 'already we had a conversation right', email: 'no', preferred: 'already i have gave all the details again you...', location: 'yes', qualification: 'M.tech -cse', passing: 'i am resently pass out', teaching: 'ok', salary: 'update me', joining: 'i am not working', netset: 'no' };
    assert.equal(C.summary(junk, null), 'Qualification: M.tech -cse\nNET / SET / GATE: no');
    assert.equal(C.summary(junk, { name: 'Pujitha' }).split('\n')[0], 'Name: Pujitha');
    for (const [key, v] of Object.entries(junk)) if (!['qualification', 'netset'].includes(key)) assert.equal(A.check(key, v), null, key);
    for (const key of ['name', 'location', 'preferred', 'qualification', 'passing', 'teaching', 'salary', 'joining', 'email']) for (const v of ['ok', 'yes', 'ok sir', 'update me', 'I already told you', '👍']) assert.equal(A.check(key, v), null, `${key}: ${v}`);
    const good = { name: ['Pujitha', 'K. Ravi Teja', 'Sai Sirisha', 'శ్రావణి'], location: ['Guntur', 'Kukatpally, Hyderabad'], preferred: ['any', 'Vizag'], qualification: ['M.tech -cse', 'B.E Mechanical', 'MBA', 'MSc Maths, B.Ed'], passing: ['2024', '72%', '8.1 CGPA'], teaching: ['fresher', 'no', '2 years'], salary: ['30000', '4 LPA', 'negotiable'], joining: ['immediately', '15 days'], netset: ['no', 'GATE 2022'], working: ['i am not working', 'yes'] };
    for (const [key, list] of Object.entries(good)) for (const v of list) assert.ok(A.check(key, v), `${key}: ${v}`);
    assert.equal(A.check('name', 'my name is Pujitha'), 'Pujitha');
    assert.equal(A.check('location', 'I am from Guntur'), 'Guntur');
    // asked once more, in other words, then left blank
    const start = F.turn('Interested', undefined, 'j').state;
    const one = F.turn('ok', start, 'j'); assert.equal(one.state.key, 'name'); assert.match(one.reply, /only your full name/);
    const two = F.turn('update me', one.state, 'j'); assert.equal(two.state.key, 'location'); assert.equal(two.state.answers.name, '');
    assert.equal(F.turn('Pujitha', one.state, 'j').state.answers.name, 'Pujitha');
    const moan = F.turn('already we had a conversation right', start, 'j'); assert.match(moan.reply, /Sorry/); assert.equal(moan.state.answers.name, 'told earlier');
    // through the whole reply: the second asking is not removed as a repeated question
    const via = await E.reply({}, 'ok', { model, history: [{ role: 'assistant', content: 'May I know your full name, please?' }], job, openJobs: async () => null, state: start, save: async () => {} });
    assert.match(via.reply, /only your full name/);
    // nobody can be kept going round: any junk reaches the end
    let st = start; let turns = 0;
    while (st.key && turns < 60) { st = F.turn('hmm', st, 'j').state; turns += 1; }
    assert.ok(st.done && !st.key && turns < 45, `${st.key} ${turns}`);
    assert.ok(Object.entries(st.answers).every(([k, v]) => v === '' || k === 'confirm'), JSON.stringify(st.answers));
    // saving needs a clear yes
    const cons = { campaignId: 'j', key: 'consent', answers: {} };
    const unsure = F.turn('update me', cons, 'j'); assert.equal(unsure.state.key, 'consent'); assert.match(unsure.reply, /Yes or No/);
    const still = F.turn('hmm', unsure.state, 'j'); assert.ok(still.state.done && !still.link);
    assert.ok(F.turn('yes', unsure.state, 'j').link);
    // at the check: no complaint or "ok sir" is a correction, and a labelled junk value changes nothing
    const conf = { campaignId: 'j', key: 'confirm', answers: { name: 'Pujitha' } };
    const upd = F.turn('update me', conf, 'j'); assert.notEqual(upd.state.key, 'confirm'); assert.equal(upd.state.answers.confirm, 'checked'); assert.ok(!upd.state.corrected);
    assert.equal(F.turn('Name: ok', conf, 'j').state.answers.name, 'Pujitha');
  }
  // founder 2026-12-05: NET / SET for Humanities & Sciences only; a lab post; "company akkada vundi"
  {
    const base = { name: 'a', location: 'a', teaching: 'a', salary: 'a', expected: 'a' };
    for (const q of ['M.Sc Maths', 'MA English', 'M.Com', 'M.Sc Chemistry, Ph.D']) assert.equal(F.nextKey({ ...base, qualification: q, phd: 'a', research: 'a' }), 'netset', q);
    for (const q of ['M.Tech CSE', 'MBA', 'MCA', 'M.Pharm', 'B.Tech ECE']) assert.notEqual(F.nextKey({ ...base, qualification: q }), 'netset', q);
    const lab = await E.reply({}, 'I want as lab assistant', { model, history: [], job, openJobs: async () => null });
    assert.match(lab.reply, /attend the interview first/);
    assert.match((await E.reply({}, 'company akkada vundi', { model, history: [], job, openJobs: async () => null })).reply, /Manjeera Trinity/);
  }
  // founder 2026-12-05: every way of asking where we are gets the address and the website
  for (const q of ['company akkada vundi', 'where is your company location', "i'm asking about you consultancy location", 'office address please', 'where is your consultancy']) {
    const o = await E.reply({}, q, { model, history: [], job, openJobs: async () => null });
    assert.ok(o.reply.includes(E.ADDRESS) && o.reply.includes(E.WEBSITE) && o.trusted.includes(E.WEBSITE), q);
  }
  assert.ok(!(await E.reply({}, 'what is the job location', { model, history: [], job, openJobs: async () => null })).reply.includes(E.ADDRESS));
  // founder 2026-12-08: "MCA only, can I apply?" first asks about an M.Tech; never a 2-year rule or a yes
  for (const q of ['I completed MCA only, can I apply for assistant professor', 'I did M.Sc Physics, am I eligible?', 'MCA chesanu, apply cheyyocha?', 'I have MCA, can you help me?']) {
    const o = await E.reply({}, q, { model, history: [], job, openJobs: async () => null });
    assert.match(o.reply, /M\.Tech kuda|also complete an M\.Tech/, q);
    assert.doesNotMatch(o.reply, /2 years|you are eligible|meeru eligible/i, q);
  }
  for (const q of ['I did MCA and M.Tech CSE, can I apply?', 'B.Tech, M.E CSE and MCA, eligible?']) assert.doesNotMatch((await E.reply({}, q, { model, history: [], job, openJobs: async () => null })).reply, /also complete an M\.Tech/, q);
  // founder 2026-12-08: "YES" to a NEW promotion got "Sorry for repeating" and nothing was asked. It is a fresh application for THIS job: every detail is asked
  // again, once, even when the old chat asked them all; a second "yes" goes on with the questions
  {
    const held = { campaignId: 'old', key: null, answers: { name: 'Kota Maneesha', location: 'Kolkata', teaching: '8 years', salary: '1 lpm', expected: '', email: 'a@b.com', qualification: 'M.Tech (CSE)', preferred: 'Hyderabad', notice: '15 days', confirm: 'checked', consent: 'yes' }, done: true };
    const history = [...F.STEPS.slice(0, 5).map((st) => ({ role: 'assistant', content: st[2] })), { role: 'assistant', content: 'Okay, we have your details.\nDo you have any other doubts? Please ask us here.' }];
    let state = held;
    const say = async (q) => { const o = await E.reply({ campaignId: 'new' }, q, { model, history: [...history], job, openJobs: async () => null, state, save: async (s) => { state = s; }, sent: [] }); history.push({ role: 'user', content: q }, { role: 'assistant', content: o.reply }); return o.reply; }; // eslint-disable-line no-await-in-loop
    let said = await say('YES');
    assert.doesNotMatch(said, /Sorry for repeating|other doubts|have your details/);
    assert.match(said, /full name/);
    said = await say('yes');
    assert.match(said, /full name/);
    assert.doesNotMatch(said, /Sorry for repeating|doubts/);
    assert.match(await say('Kota Maneesha'), /Which city/);
    assert.match(await say('Hyderabad, Kukatpally'), /teaching experience/);
    assert.match(await say('8 years'), /current salary/);
    assert.match(await say('6 LPA'), /expecting/);
    assert.match(await say('8 LPA'), /qualification/);
    // the same promotion: "YES" after "any doubts?" is not "Sorry for repeating"
    const o3 = await E.reply({ campaignId: 'old' }, 'YES', { model, history: [{ role: 'assistant', content: 'Okay, we have your details.\nDo you have any other doubts? Please ask us here.' }], job, openJobs: async () => null, state: held, save: async () => {}, sent: [] });
    assert.doesNotMatch(o3.reply, /Sorry for repeating/);
    assert.match(o3.reply, /update you here/);
  }
  // founder 2026-12-08: "naa details mii database lo em undhi" was taken as their city; it is answered with what we hold, then the owed question
  {
    const st = { campaignId: 'c', key: 'location', answers: { name: 'Sai' }, retried: 'location' };
    const r = F.turn('naa details mii database lo em undhi', st, 'c');
    assert.match(r.reply, /Name: Sai/);
    assert.match(r.reply, /city/);
    assert.equal(r.state.key, 'location');
    assert.equal(r.state.answers.location, undefined);
    assert.match(F.turn('what details do you have about me', { campaignId: 'c', key: 'name', answers: {} }, 'c').reply, /do not have any of your details/);
    assert.equal(F.turn('enduku salary adugutunnaru', { campaignId: 'c', key: 'salary', answers: { name: 'Sai' } }, 'c'), null, 'a Telugu question is answered, not taken as the salary');
    assert.ok(F.turn('experience em ledu', { campaignId: 'c', key: 'teaching', answers: { name: 'Sai', location: 'Guntur' } }, 'c').state.answers.teaching, '"em ledu" is an answer');
  }
  // founder 2026-12-08: "IT sector - software developer role" as the other role got only "Nothing is open"; then "Ragini" got "Okay. Please ask us here."
  {
    let state;
    const history = [{ role: 'assistant', content: 'Greetings from TeamLink Consultants OPC Pvt Ltd!\nMay I know your full name, please?' }, { role: 'assistant', content: 'Which city are you in now, and which area?' }];
    const say = async (q) => { const o = await E.reply({ campaignId: 'c' }, q, { model, history: [...history], job, openJobs: async (t) => (/it software/.test(t) ? null : { list: '1. Assistant Professor - Hyderabad', matched: true }), state, save: async (s) => { state = s; }, sent: ['promo'] }); history.push({ role: 'user', content: q }, { role: 'assistant', content: o.reply }); return o.reply; };
    await say('Currently I am not interested in Teaching');
    await say('Okay');
    const it = await say('IT sector - software developer role');
    assert.match(it, /IT \/ Software industry/); assert.match(it, /qualification/);
    assert.match(await say('M.Tech CSE'), /experience do you have in the IT/);
    const pitch = await say('2 years');
    assert.match(pitch, /also hire for IT \/ Software[\s\S]*none at present/); assert.match(pitch, /register/i); assert.match(pitch, /careers\?ref=/); assert.match(pitch, /steadier career/);
    assert.match(pitch, /Ph\.D\.\? Are you looking for Visiting Faculty or a full-time/); assert.ok(pitch.length <= 700);
    assert.match(await say('No, full time'), /full name/);
    assert.doesNotMatch(it, /guarantee|Nothing is open/i);
    const next = await say('Ragini');
    assert.match(next, /which city/i);
    assert.doesNotMatch(next, /ask us here/);
  }
  // founder 2026-12-08: "I have not pursued M.Tech" and Faculty / Professor / M.Tech openings were listed; those need an M.Tech under AICTE and are left out
  {
    const LIST = '1. Faculty – CSE\n2. Assistant professor - Khammam\n3. Professor - Hyderabad - 6-8 yrs\n4. Teacher\n5. M.Tech - CSE - Hyderabad\n6. Lab Assistant - Hyderabad';
    const ask = (q, answers, list = LIST) => E.reply({ campaignId: 'c' }, q, { model, history: [], job, openJobs: async () => ({ list }), state: { campaignId: 'c', key: 'passing', answers }, save: async () => {}, sent: [] });
    let o = await ask('I have not pursued M.Tech (CSE). Could you please let me know if there are any suitable openings?', { qualification: 'B.Tech CSE' });
    // only the B.Tech openings, nothing about other qualifications (founder 2026-12-08)
    assert.match(o.reply, /open now for B\.Tech:\n1\. Teacher\n2\. Lab Assistant/);
    assert.doesNotMatch(o.reply, /AICTE|M\.E\b|Faculty –|Assistant professor -|Professor -|M\.Tech - CSE/);
    // and asked to tell us when they finish an M.Tech (founder 2026-12-08)
    assert.match(o.reply, /If you complete an M\.Tech in the future, please let us know here/);
    o = await ask('any openings?', { qualification: 'B.Tech' }, '1. Faculty – CSE\n2. Professor - Hyderabad');
    assert.match(o.reply, /no opening for B\.Tech/); assert.match(o.reply, /complete an M\.Tech in the future/); assert.doesNotMatch(o.reply, /AICTE/); assert.ok(o.ctx.handoff);
    assert.doesNotMatch((await ask('any openings?', { qualification: 'M.Tech CSE' })).reply, /in the future/);
    o = await ask('nenu btech matrame chesanu, openings unnaya?', {});
    assert.match(o.reply, /B\.Tech ki ippudu unna openings/);
    o = await ask('any openings?', { qualification: 'M.Tech CSE' });
    assert.match(o.reply, /Faculty – CSE/);
    // founder 2026-12-08: "candidate em chepithey qualification dhaani batti chupinchali": their degree and branch decide the list
    const ALL = '1. Assistant professor - Khammam - 0-2 yrs (freshers can apply)\n2. Faculty – CSE\n3. Faculty - ECE - Hyderabad\n4. MBA Faculty - Guntur\n5. Lab Assistant - Hyderabad\n6. Professor - Hyderabad - 6-8 yrs';
    o = await ask('any openings?', { qualification: 'M.Tech (ECE)' }, ALL);
    assert.match(o.reply, /open now for M\.Tech ECE:\n1\. Assistant professor - Khammam.*\n2\. Faculty - ECE/);
    assert.doesNotMatch(o.reply, /CSE|MBA|Professor - Hyderabad/);
    o = await ask('any openings?', { qualification: 'MBA HR' }, ALL);
    assert.match(o.reply, /open now for MBA:/); assert.match(o.reply, /MBA Faculty/); assert.doesNotMatch(o.reply, /CSE|ECE/);
    o = await ask('any openings?', { qualification: 'Ph.D CSE' }, ALL);
    assert.match(o.reply, /Professor - Hyderabad/); assert.doesNotMatch(o.reply, /ECE|MBA/);
    o = await ask('any openings?', { qualification: 'M.Tech Civil' }, '1. Faculty – CSE\n2. Professor - Hyderabad');
    assert.match(o.reply, /no opening for M\.Tech Civil/); assert.ok(o.ctx.handoff);
    assert.match((await ask('any openings?', {}, ALL)).reply, /These are open now:[\s\S]*MBA Faculty[\s\S]*Faculty - ECE|These are open now:[\s\S]*Faculty - ECE[\s\S]*MBA Faculty/, 'no qualification yet: everything');
  }
  // founder 2026-12-08: the promotion's buttons each start their own talk; the answer is searched in the ATS and the screening follows
  {
    const btnJobs = async (t) => (/ece|school/i.test(t) ? { list: `1. Opening for ${t}`, matched: true } : null);
    const run = async (seq) => {
      let state; const out = [];
      for (const q of seq) {
        const o = await E.reply({ campaignId: 'c1' }, q, { model, history: [], job, openJobs: btnJobs, state, save: async (s) => { state = s; }, sent: [] }); // eslint-disable-line no-await-in-loop
        out.push(o);
      }
      return { out, state };
    };
    let r = await run(['Interested in other dep', 'ECE']);
    assert.match(r.out[0].reply, /Which department/);
    assert.match(r.out[1].reply, /Opening for ECE/);
    assert.match(r.out[1].reply, /full name/);
    assert.equal(r.state.key, 'name');
    assert.ok(!r.state.declined, 'a button is not a no');
    r = await run(['Interested in other job', 'School teaching']);
    assert.match(r.out[0].reply, /Which job role/);
    assert.match(r.out[1].reply, /Opening for School teaching/);
    r = await run(['interested in other dep', 'Mechanical']);
    assert.match(r.out[1].reply, /Nothing is open/);
    r = await run(['Call me', 'tomorrow 11 am']);
    assert.match(r.out[0].reply, /call you on this number/);
    assert.ok(r.out[0].ctx.handoff && r.out[1].ctx.handoff.includes('tomorrow 11 am'));
    assert.match((await run(['Interested'])).out[0].reply, /full name/);
    assert.match((await run(['Not interested'])).out[0].reply, /why you are not interested/);
  }
  for (const q of ['for which college', 'college name?', 'which is the college', 'ee college andi']) assert.match((await E.reply({}, q, { model, history: [], job, openJobs: async () => null })).reply, /different colleges|vere vere colleges/, q);
  // founder 2026-12-07: a question the AI cannot answer waits in Q&A; the team's answers reach the AI
  {
    const noted = [];
    let sys = '';
    const asked = { search: async () => 'Q: Can I get my certificates back?\nA: TEAM-ANSWER-1', note: (q) => noted.push(q) };
    const o = await E.reply({}, 'Is there a hostel for staff?', { model: async (s) => { sys = s; return { reply: 'We will check and tell you.', handoff: true }; }, history: [], job: {}, openJobs: async () => null, asked });
    assert.ok(sys.includes('ANSWERS FROM OUR TEAM') && sys.includes('TEAM-ANSWER-1'));
    assert.deepEqual(noted, ['Is there a hostel for staff?']);
    assert.ok(o.ctx.handoff);
    noted.length = 0;
    await E.reply({}, 'Is there a hostel for staff?', { model: async () => ({ reply: 'Yes, staff quarters are there.' }), history: [], job: {}, openJobs: async () => null, asked });
    assert.equal(noted.length, 0, 'answered: nothing waits');
    // a worry about documents in the middle of our questions is answered, not kept as their answer
    let saved = null;
    const state = { campaignId: null, key: 'teaching', answers: { name: 'Ravi', location: 'Hyderabad' } };
    const w = await E.reply({}, 'Future lo IT job vaste certificates tirigi istara', { model: async () => ({ reply: 'College official procedure follow ayi certificates adagochu andi.' }), history: [], job: {}, openJobs: async () => null, asked, state, save: async (s) => { saved = s; } });
    assert.match(w.reply, /official procedure/);
    assert.ok(!saved || !(saved.answers || {}).teaching, 'not kept as the teaching answer');
    const Ask = require('../src/omniwa/educationAsk');
    assert.ok(Ask.close('What if I get an IT job after joining the college?', 'if i get it job after joining college what happens') >= 0.85);
    const { DOC_WORDS, DOC_FAQ } = require('../src/omniwa/educationDocFaq');
    assert.equal(DOC_FAQ.length, 35);
    assert.ok(DOC_WORDS.test('Receipt istara documents submit chesinappudu') && !DOC_WORDS.test('what is the salary'));
  }
  // founder 2026-12-07: "salary for HR recruiter?" got the HR list three times; the salary is answered (from the ATS, or honestly not known)
  {
    const st = { campaignId: 'c1', key: 'email', answers: { name: 'Ravi' } };
    let kept = null;
    const save = async (s) => { kept = s; };
    const withPay = await E.reply({ campaignId: 'c1' }, 'May I know the salary for HR recruiter?', { hrJobs: async () => ({ list: '1. HR Recruiter - Hyderabad', pay: 'HR Recruiter - Hyderabad: Rs 2.4L (Annual CTC)' }), history: [], sent: [], state: st, save });
    assert.match(withPay.reply, /Rs 2\.4L/); assert.ok(!/we have this opening/.test(withPay.reply)); assert.ok(kept.hrShown);
    const noted = [];
    const noPay = await E.reply({ campaignId: 'c1' }, 'I want to know the salary for the HR recruiter position?', { hrJobs: async () => ({ list: '1. HR Recruiter - Hyderabad', pay: '' }), history: [], sent: [], state: st, save, asked: { note: (q) => noted.push(q), search: async () => '' } });
    assert.match(noPay.reply, /decided at the interview/); assert.ok(!/we have this opening/.test(noPay.reply)); assert.equal(noted.length, 1);
    // seen once: a further question about it goes to the model with that opening, not the list again
    let sys = '';
    const more = await E.reply({ campaignId: 'c1' }, 'what are the working hours for the HR recruiter job', { hrJobs: async () => ({ list: '1. HR Recruiter - Hyderabad', pay: '' }), history: [], sent: [], state: { ...st, hrShown: true }, save, model: async (s) => { sys = s; return { reply: 'We will check the timings.' }; } });
    assert.ok(sys.includes('1. HR Recruiter - Hyderabad') && !/we have this opening/.test(more.reply));
    // "share me ..." at the email question is their question, not their email
    const F2 = require('../src/omniwa/educationFlow');
    for (const t of ['share me the position and college details of professor in hyderabad', 'first share this']) assert.equal(F2.isQuestion(t), true, t);
    assert.equal(F2.turn('share me the position and college details of professor in hyderabad', { campaignId: 'c1', key: 'email', answers: { name: 'Ravi' }, mailAsked: true }, 'c1'), null);
    // founder's 360 agent documents (7 Dec): the AI's own promises are stopped; the knowledge reaches it
    {
      const noted2 = [];
      let sys2 = '';
      const asked2 = { note: (q) => noted2.push(q), search: async () => '' };
      const bad = await E.reply({}, 'tell me about growth in this college', { model: async (s) => { sys2 = s; return { reply: 'You will surely get selected and the salary is guaranteed.' }; }, history: [], job: {}, openJobs: async () => null, asked: asked2 });
      assert.match(bad.reply, /different colleges/); assert.doesNotMatch(bad.reply, /guarantee|honest/i); assert.ok(bad.ctx.handoff); assert.equal(noted2.length, 1);
      assert.ok(sys2.includes('Industry experience is never counted as teaching experience') && sys2.includes('never tell a candidate "you are eligible"'));
      const okay = await E.reply({}, 'tell me about growth in this college', { model: async () => ({ reply: 'We cannot guarantee selection; the college decides after the interview.' }), history: [], job: {}, openJobs: async () => null, asked: asked2 });
      assert.match(okay.reply, /college decides/);
      const tel = await E.reply({}, 'growth ela untundi', { model: async () => ({ reply: 'Meeku pakka job vastundi andi.' }), history: [], job: {}, openJobs: async () => null, asked: asked2 });
      assert.match(tel.reply, /vere vere colleges/);
      const Kb = require('../src/omniwa/educationKb');
      assert.match(Kb.search('I did B.Tech CSE and M.Tech ECE. Am I eligible for CSE Assistant Professor?'), /verification|verify/i);
      assert.match(Kb.search('I have 5 NPTEL certificates, will they make me eligible'), /do not replace/);
      assert.match(Kb.search('first confirm my salary then only I will attend the interview'), /fixes the package/);
      assert.match(Kb.search('Do you have Lab Faculty vacancies?'), /no confirmed Lab Faculty opening/);
      // 2026-12-08 dry run: a condition is not a yes, and "can qualify you for" is a promise
      const cond = await E.reply({}, 'Sir first confirm my salary, then only I will attend the interview', { model: async () => ({ reply: 'We cannot guarantee a salary before the interview; the college fixes it.' }), history: [], job: {}, sent: [], state: { done: true, answers: {} }, save: async () => {} });
      assert.ok(!/schedules your interview/.test(cond.reply) && /depends on your interview/.test(cond.reply), cond.reply);
      const yes = await E.reply({}, 'I will attend the interview', { model: async () => ({ reply: 'x' }), history: [], job: {}, sent: [], state: { done: true, answers: {} }, save: async () => {} });
      assert.match(yes.reply, /schedules your interview/);
      const qual = await E.reply({}, 'Nenu IT lo 3 years Java developer, teaching ki ravacha?', { model: async () => ({ reply: 'Yes, 3 years Java experience can qualify you for Associate Professor roles.' }), history: [], job: {}, sent: [], state: { done: true, answers: {} }, save: async () => {}, asked: asked2 });
      assert.match(qual.reply, /different colleges/);
      // 2026-12-08 dry run: a place nobody gave it is never sent; Tenglish loses its accent marks
      const stray = await E.reply({}, 'I want only Hyderabad', { model: async () => ({ reply: 'We will check Hyderabad. If none, we can share other Maharashtra locations.' }), history: [], job: {}, sent: [], state: { done: true, answers: {} }, save: async () => {}, openJobs: async () => null });
      assert.ok(!/Maharashtra/.test(stray.reply) && /noted your location/.test(stray.reply), stray.reply);
      const here = await E.reply({}, 'what about the work timings', { model: async () => ({ reply: 'We will check the timings for the Hyderabad opening.' }), history: [{ role: 'assistant', content: 'Assistant Professor - Hyderabad' }, { role: 'user', content: 'what about the work timings' }], job: {}, sent: [], state: { done: true, answers: {} }, save: async () => {}, openJobs: async () => null });
      assert.match(here.reply, /Hyderabad opening/);
      const marks = await E.reply({}, 'nenu teaching ki ravacha', { model: async () => ({ reply: 'Mī degree details cheppandi, college prakāram check chestundi.' }), history: [], job: {}, sent: [], state: { done: true, answers: {} }, save: async () => {}, openJobs: async () => null });
      assert.equal(marks.reply, 'Mi degree details cheppandi, college prakaram check chestundi.');
      const guest = await E.reply({}, 'any guest faculty openings?', { model: async () => ({ reply: 'x' }), history: [], job: {}, openJobs: async () => null });
      assert.match(guest.reply, /Kurnool/);
    }
    // typing: nothing shown, nothing waited for
    const T = require('../src/omniwa/typing');
    const t0 = Date.now();
    await T.show({ id: 'cv1' }, { enabled: false, testNumbers: [] }, 'wamid.x');
    await T.hold('cv1');
    assert.ok(Date.now() - t0 < 500);
  }
  {
    // founder 2026-12-11: after the talk is closed one closing line, then "okay" gets nothing and nothing is asked again
    const Ex = require('../src/omniwa/education');
    const st = { campaignId: 'c1', key: null, done: true, answers: { name: 'Ravi', consent: 'yes' } };
    const go = (t, last) => Ex.reply({ campaignId: 'c1' }, t, { state: st, save: async () => {}, history: last ? [{ role: 'assistant', content: last }] : [], sent: [] });
    const first = await go('okay', 'The interview date is final only after the college confirms it.');
    assert.match(first.reply, /update you here/); assert.doesNotMatch(first.reply, /another industry|\?/);
    const second = await go('okay', first.reply);
    assert.ok(second.silent && !second.reply);
    // a cut question never leaves 'Please ask us here' alone
    const cut = await Ex.reply({ campaignId: 'c1' }, 'No changes needed', { state: { campaignId: 'c1', key: null, done: true, reviewing: true, answers: { name: 'Ravi' }, askedQ: ['do you have any other doubts?'] }, save: async () => {}, history: [], sent: [] });
    assert.ok(!/^Okay[.,]? (no changes. )?Please ask us here/.test(cut.reply) && !/^Please ask us here/.test(cut.reply), cut.reply);
    // 'thank you': the openings, for their friends; the second time only a short line
    let ts = { campaignId: 'c1', key: null, done: true, answers: { name: 'Ravi' } };
    const ty = (t) => Ex.reply({ campaignId: 'c1' }, t, { state: ts, save: async (x) => { ts = x; }, openJobs: async () => ({ list: '1. Assistant Professor - CSE - Hyderabad' }), history: [], sent: [] });
    const t1 = await ty('Okay thank you');
    assert.ok(/friends/.test(t1.reply) && /Assistant Professor/.test(t1.reply), t1.reply);
    assert.ok(!/friends/.test((await ty('thanks')).reply));
    // 'any recruitment in healthcare?': the ATS is read, never 'we will check and update you soon'
    const hc = await Ex.reply({ campaignId: 'c1' }, 'Do you have any recruitment in healthcare', { state: { campaignId: 'c1', key: null, done: true, answers: { name: 'R', qualification: 'M.Tech CSE' } }, save: async () => {}, openJobs: async (t) => (/health/.test(t) ? { list: '1. Staff Nurse - Guntur' } : { list: '1. Assistant Professor - CSE' }), history: [], sent: [] });
    assert.ok(/healthcare/.test(hc.reply) && /Staff Nurse/.test(hc.reply) && !/Assistant Professor/.test(hc.reply), hc.reply);
    const hn = await Ex.reply({ campaignId: 'c1' }, 'Do you have any recruitment in healthcare', { state: { campaignId: 'c1', key: null, done: true, answers: { name: 'R' } }, save: async () => {}, openJobs: async () => null, history: [], sent: [] });
    assert.ok(/no healthcare . medical opening right now/.test(hn.reply) && hn.ctx.handoff, hn.reply);
  }
  {
    // founder 2026-12-08: the resume is asked for after the email ID; a file is taken, 'later' is fine, a photo is asked once as a file
    const Fr = require('../src/omniwa/educationFlow');
    const a = { name: 'R', location: 'x', teaching: '1', salary: '1 lpa', expected: '', qualification: 'M.Tech CSE', passing: '2020', ug: 'B.Tech', preferred: 'x', working: 'no', joining: 'now', docs10: 'yes', docsug: 'yes', docspg: 'yes', docsexp: 'yes' };
    const m = Fr.turn('ravi@gmail.com', { campaignId: 'k', key: 'email', answers: a }, 'k');
    assert.equal(m.state.key, 'resume'); assert.match(m.reply, /send your resume here as a PDF or Word file/);
    const f1 = Fr.turn('[Document: Ravi_CV.pdf]', m.state, 'k');
    assert.equal(f1.state.key, 'confirm'); assert.match(f1.reply, /Received your resume/); assert.match(f1.handoff, /Ravi_CV.pdf/); assert.match(f1.state.answers.resume, /^sent:/);
    const p1 = Fr.turn('[Photo]', m.state, 'k'); assert.equal(p1.state.key, 'resume'); assert.match(p1.reply, /not a photo/);
    const l1 = Fr.turn('later', m.state, 'k'); assert.ok(!l1.state.key && l1.state.resumeAsk); assert.match(l1.reply, /what time[\s\S]*register[\s\S]*careers\?ref=/i); assert.equal(l1.state.answers.resume, 'later'); const l2 = Fr.turn('tomorrow 10 am', l1.state, 'k'); assert.equal(l2.state.key, 'confirm'); assert.match(l2.handoff, /tomorrow 10 am/); const l3 = Fr.turn('I already register', l1.state, 'k'); assert.equal(l3.state.key, 'confirm'); assert.match(l3.reply, /Thank you for registering/);
    const late = Fr.turn('[Document: cv.docx]', { campaignId: 'k', key: null, done: true, answers: { ...a, resume: 'later' } }, 'k');
    assert.match(late.reply, /received your resume/); assert.ok(late.handoff); assert.equal(late.state.answers.resume.slice(0, 5), 'sent:');
  }
  {
    // founder 2026-12-08: a resume file in the Education chat goes into the app: candidate + Resume tab + Job Portal application (source TeamLink Job Portal)
    const R = require('../src/omniwa/educationResume');
    const made = []; const notes = []; let saved = null; let fetched = null;
    const prisma = {
      requirement: { findUnique: async () => ({ id: 'req1', title: 'Assistant Professor CSE', recruiterId: 'u1', tlId: 'u2' }) },
      application: { findUnique: async () => null, create: async ({ data }) => { made.push(data); return { id: 'app1' }; } },
      candidateNote: { create: async ({ data }) => { notes.push(data); return data; } },
    };
    const deps = { prisma, isEducation: async () => true, saveCandidate: async (x) => { saved = x; return { candidate: { id: 'c9', name: x.fields.name }, created: true }; }, fetchResume: async (...a) => { fetched = a; return { ok: true }; }, notify: async () => true, store: { run: async () => 1 }, noSend: true };
    const conv = { id: 'w1', e164: '919876543210', numberId: 'n1', requirementId: 'req1', campaignName: 'CSE drive', collected: JSON.stringify({ edu: { answers: { name: 'Ravi Kumar', email: 'ravi@gmail.com', location: 'Guntur', qualification: 'M.Tech CSE' } } }) };
    const r = await R.onFile(conv, { id: 'm1', type: 'document', mime: 'application/pdf', filename: 'Ravi_CV.pdf' }, deps);
    assert.ok(r.saved && r.applicationId === 'app1' && r.resume === 'saved', JSON.stringify(r));
    assert.deepEqual(saved.fields, { name: 'Ravi Kumar', phone: '9876543210', email: 'ravi@gmail.com', location: 'Guntur', education: 'M.Tech CSE' }); assert.equal(saved.mode, 'fill');
    assert.equal(made[0].source, 'TeamLink Job Portal'); assert.equal(made[0].stage, 'NEW'); assert.equal(made[0].requirementId, 'req1');
    assert.equal(fetched[0], 'c9'); assert.equal(fetched[1].id, 'm1'); assert.match(notes[0].body, /Saved on the Resume tab/);
    assert.equal((await R.onFile(conv, { id: 'm2', type: 'image', mime: 'image/jpeg' }, deps)).saved, false);
    assert.equal((await R.onFile(conv, { id: 'm3', type: 'document', mime: 'application/pdf' }, { ...deps, isEducation: async () => false })).saved, false);
    const noJob = await R.onFile({ ...conv, requirementId: null }, { id: 'm4', type: 'document', mime: 'application/pdf', filename: 'cv.pdf' }, deps);
    assert.ok(noJob.saved && !noJob.applicationId);
  }
  {
    // founder 2026-12-08: "not looking for engineering college" is not a search for engineering: we ask which other role / industry, and engineering stays out of the list
    const Ez = require('../src/omniwa/education');
    let st = { campaignId: 'c1', key: null, declined: true, field: true, answers: {} };
    const open = async () => ({ list: '1. Software Engineering\n2. Computers\n3. Teacher' });
    const go = (t) => Ez.reply({ campaignId: 'c1' }, t, { state: st, save: async (x) => { st = x; }, openJobs: open, history: [], sent: [] });
    const r1 = await go('No , actually i am not looking for engineering college');
    assert.ok(/not engineering college/.test(r1.reply) && /Which job role or industry/.test(r1.reply) && !/Software Engineering/.test(r1.reply), r1.reply);
    const r2 = await go('School teaching');
    assert.ok(/1\. Computers/.test(r2.reply) && /2\. Teacher/.test(r2.reply) && !/Engineering/.test(r2.reply), r2.reply);
  }
  {
    // founder 2026-12-08: the resume is read and matched with EVERY open ATS job (not only teaching); asked "suitable jobs for my resume" gets the same
    const Rz = require('../src/omniwa/educationResume');
    const reqs = [{ title: 'HR Recruiter', location: 'Hyderabad', experience: '0-2 years' }, { title: 'Assistant Professor CSE', location: 'Guntur' }, { title: 'Payroll Executive', location: 'Hyderabad' }, { title: 'HR Recruiter', location: 'Hyderabad' }];
    const fits = { 'HR Recruiter': 70, 'Assistant Professor CSE': 40, 'Payroll Executive': 85 };
    const prisma = { candidate: { findUnique: async () => ({ id: 'c1', name: 'K' }) }, candidateResume: { findFirst: async () => ({ text: 'MBA HR, recruitment, payroll', parsed: null }) }, requirement: { findMany: async () => reqs } };
    const j = await Rz.suitableJobs('c1', { prisma, match: (c, q) => ({ overall: fits[q.title] }) });
    assert.equal(j.list, '1. Payroll Executive - Hyderabad\n2. HR Recruiter - Hyderabad - 0-2 years');
    assert.match(Rz.jobsText(j, false), /We have read your resume\. These open jobs match your profile:\n1\. Payroll Executive/);
    assert.match(Rz.jobsText({ rows: [], list: '' }, false), /no opening that matches your profile/);
    assert.equal(await Rz.suitableJobs('c1', { prisma: { ...prisma, candidateResume: { findFirst: async () => null } } }), null);
    const Ey = require('../src/omniwa/education');
    const ask = (jobs) => Ey.reply({ campaignId: 'c1', candidateId: 'c1' }, 'Okay check my resume and give me the job\'s suitable for my profile', { state: { campaignId: 'c1', key: null, done: true, answers: { name: 'K' } }, save: async () => {}, resumeJobs: async () => jobs, history: [], sent: [] });
    const a1 = await ask(j);
    assert.ok(/Payroll Executive/.test(a1.reply) && /HR Recruiter/.test(a1.reply) && !/Teacher/.test(a1.reply), a1.reply);
    assert.match((await ask(null)).reply, /send your resume here as a PDF or Word file/);
  }
  {
    // founder 2026-12-08: a CSE / HR resume was offered "Machine Operator" and medical posts: the job's own subject must be in the resume, a teaching post needs a PG
    const { relevant } = require('../src/omniwa/educationFit');
    const cases = [
      ['Machine Operator', 'B.Tech CSE, machine learning projects', false], ['Faculty – CSE', 'B.Tech CSE, MS Office, scrum master', false], ['Faculty – CSE', 'M.Tech CSE 2020', true],
      ['Assistant Professor — Anatomy', 'MD Anatomy', true], ['Assistant Professor — General Medicine', 'MBA HR, recruitment', false], ['HR Recruiter', 'MBA Human Resources, recruitment', true],
      ['Business Development / Marketing Executive', 'software development, java', false], ['Professor — General Surgery', 'MBBS, MS (General Surgery)', true],
    ];
    for (const [title, text, want] of cases) assert.equal(relevant({ title }, text, null), want, `${title} | ${text}`);
    assert.equal(relevant({ title: 'Faculty requirement' }, 'M.Tech ECE', { reasons: ['Has the subject the job asks for: ECE'] }), true);
    assert.equal(relevant({ title: 'Faculty requirement' }, 'M.Tech ECE', { reasons: [] }), false);
  }
  {
    // founder 2026-12-08: the name given earlier in the chat is never asked again
    const F2 = require('../src/omniwa/educationFlow');
    const known = { campaignId: 'k1', key: null, field: true, answers: { name: 'Keerthana', location: 'Guntur' }, te: false };
    const step = F2.turn('No, actually I am not looking for engineering college', known, 'k1');
    assert.ok(step && step.state.key !== 'name', 'the other-field path keeps the place, not the name question');
    const list = { list: ['1. Software Engineering', '2. Teacher'].join('\n') };
    const said = await E.reply({ campaignId: 'k1' }, 'No, actually I am not looking for engineering college', { model: async () => ({ reply: 'ok' }), history: [], job, openJobs: async () => list, state: known, save: async () => {} });
    assert.ok(!/full name/i.test(said.reply), said.reply);
    // a reply that starts our questions again keeps the answers already given
    let kept = null;
    const again = await E.reply({ campaignId: 'k1' }, 'Am I eligible for this job?', { model: async () => ({ reply: 'ok' }), history: [], job, openJobs: async () => null, state: { campaignId: 'k1', key: null, answers: { name: 'Keerthana' }, te: false }, save: async (st) => { kept = st; } });
    assert.ok(!/full name/i.test(again.reply), again.reply);
    if (kept) assert.equal(kept.answers.name, 'Keerthana');
  }
  
// spec 360 AI Recruitment Agent (2026-12-09), section 19: a role picked from a list continues with its own screening; "no teaching" is final; the portal on no vacancy
{
  const Ex = require('../src/omniwa/education');
  let st = { campaignId: 'c1', key: null, done: true, answers: { name: 'Ravi', qualification: 'MBBS' } };
  const go = (t, extra = {}) => Ex.reply({ campaignId: 'c1' }, t, { state: st, save: async (x) => { st = x; }, history: [], sent: [], ...extra });
  const meds = { openJobs: async (t) => (/doctor|medical|health/.test(t) ? { list: '1. Staff Nurse - Hyderabad\n2. Consultant Doctor - Dermatologist - Hyderabad' } : null) };
  const shown = await go('only doctor jobs, no teaching', meds);
  assert.match(shown.reply, /Consultant Doctor/); assert.match(shown.reply, /option number or the role name/);
  assert.equal(st.teachPref, 'NOT_INTERESTED');
  const picked = await go('2', meds);
  assert.match(picked.reply, /Consultant Doctor/); assert.doesNotMatch(picked.reply, /Sorry for repeating|Staff Nurse/);
  assert.equal(st.answers.dept, 'Medical'); assert.match(st.answers.role, /Consultant Doctor/);
  const Flow = require('../src/omniwa/educationFlow');
  assert.equal(Flow.nextKey({ name: 'a', location: 'b', qualification: 'c', passing: 'd', dept: 'Medical' }), 'registration');
  assert.equal(Flow.nextKey({ name: 'a', location: 'b', qualification: 'c', passing: 'd', dept: 'Medical', registration: 'Yes', dexp: '3' }), 'salary');
  // nothing open: honest, with the portal as an optional extra
  st = { campaignId: 'c1', key: null, done: true, answers: { name: 'Ravi' } };
  const none = await go('any recruitment in healthcare?', { openJobs: async () => null });
  assert.match(none.reply, /Job Portal|teamlink.teamlinks.in/);
}
// founder 2026-12-10: "Good Morning" got "I will message you at 10:00 am today"
{
  const Ex = require('../src/omniwa/education'), T = require('../src/omniwa/educationTime');
  assert.equal(T.wantedAt('Good Morning'), null); assert.ok(T.wantedAt('tomorrow morning'));
  let st = { campaignId: 'c1', key: 'location', answers: { name: 'Ravi' }, awaitTime: true };
  const o = await Ex.reply({ campaignId: 'c1' }, 'Good Morning', { state: st, save: async (v) => { st = v; }, history: [], sent: [] });
  assert.match(o.reply, /^Good morning!/); assert.match(o.reply, /city/); assert.doesNotMatch(o.reply, /message you at/);
  assert.ok(!st.awaitTime && !st.answers.location);
}
// founder 2026-12-10: k / thousands are monthly, lakhs are yearly - not asked again
{
  const F = require('../src/omniwa/educationFlow');
  const give = (v) => F.turn(v, { campaignId: 'c1', key: 'salary', answers: { name: 'Ravi', location: 'Guntur', teaching: 'fresher' } }, 'c1');
  for (const [v, p] of [['Current salary 18k and expected salary 35k', 'per month'], ['current 30000, expected 40,000', 'per month'], ['20 thousand', 'per month'], ['3 lakhs current, 5 lakhs expected', 'per year'], ['360000', 'per year']]) {
    const r = give(v); assert.doesNotMatch(r.reply, /per month or per year\?/, v); assert.ok(r.state.answers.salary.endsWith('(' + p + ')'), v + ' -> ' + r.state.answers.salary);
  }
  assert.match(give('18 and 35').reply, /per month or per year\?/);
}
// founder 2026-12-10: "Can I submit the documents to you" -> yes, submit them
{
  const Tp = require('../src/omniwa/educationTopics'), R = require('../src/omniwa/educationResume');
  assert.match(Tp.topicReply('Can I Submit The Documents To You', false), /^Yes, please submit them/);
  assert.match(Tp.topicReply('documents ikkada pampala', true), /submit cheyyandi/);
  assert.match(Tp.topicReply('What documents should I submit?', false), /Keep these ready/);
  const doc = (filename) => R.isResume({ type: 'document', id: '1', mime: 'application/pdf', filename });
  assert.ok(doc('Ravi_Resume.pdf') && doc('ravi kumar.pdf')); assert.ok(!doc('10th_memo.pdf') && !doc('degree certificate.pdf'));
}
// founder 2026-12-11: the name was answered with only "Okay, noted..." because the city question had been asked in an earlier round of the same chat
{
  const Ex = require('../src/omniwa/education');
  let st = { campaignId: 'c1', key: 'name', answers: {}, askedQ: ['which city are you in now, and which area?'] };
  const o = await Ex.reply({ campaignId: 'c1' }, 'Sneha Bharghavi', { state: st, save: async (v) => { st = v; }, history: [{ role: 'assistant', content: 'May I know your full name, please?' }], sent: [] });
  assert.match(o.reply, /Which city/); assert.doesNotMatch(o.reply, /Okay, noted/);
}
// founder 2026-12-11: a quoted line of our list is answered with that job, never "no openings in Khammam"
{
  const Ex = require('../src/omniwa/education');
  const history = [{ role: 'assistant', content: 'Good news, these openings match your profile now:\n1. Assistant professor - Khammam - 0-2 yrs (freshers can apply)\n2. Teacher - Hyderabad' }];
  const row = { title: 'Assistant professor', location: 'Khammam', experience: '0-2 yrs', education: 'M.Tech', qualifications: '*Some College, Khammam* M.Tech - CSE' };
  const o = await Ex.reply({ campaignId: 'c1' }, '1. Assistant professor - Khammam - 0-2 yrs (freshers can apply)\nmay i know more details regarding this job', { state: { campaignId: 'c1', key: 'passing', answers: { name: 'K', qualification: 'B.Tech Cse' } }, save: async () => {}, history, sent: [], jobOf: async () => row });
  assert.match(o.reply, /Location: Khammam/); assert.match(o.reply, /needs M\.Tech/); assert.doesNotMatch(o.reply, /no openings|Some College/);
}
// founder 2026-12-11: "not interested" after an old "no" got only "No problem." - the reason is asked
{
  const Ex = require('../src/omniwa/education');
  const old = { campaignId: 'c1', key: null, done: true, declined: true, askedAgain: true, field: true, answers: { name: 'R' } };
  const o = await Ex.reply({ campaignId: 'c1' }, 'not interested', { state: old, save: async () => {}, history: [{ role: 'assistant', content: 'Openings for you. Reply YES.' }], sent: [], openJobs: async () => null });
  assert.match(o.reply, /why you are not interested/i, o.reply);
}
// founder 2026-12-11: a screening question asked in an earlier round was cut: "I'm Fresher" got only "Please mention if it is per month or per year."
{
  const Ex = require('../src/omniwa/education');
  const askedQ = ['how many years of teaching experience do you have?', 'may i know your current and expected salary?'];
  const turn = async (text, key, history) => (await Ex.reply({ campaignId: 'c1' }, text, { state: { campaignId: 'c1', key, answers: key === 'teaching' ? { name: 'siri', location: 'kukatpally' } : { name: 'siri' }, askedQ }, save: async () => {}, history, sent: [], openJobs: async () => null })).reply;
  assert.match(await turn("I'm Fresher", 'teaching', []), /salary are you expecting/); // a fresher has no current salary (founder 2026-12-18)
  const asked = [{ role: 'assistant', content: 'How many years of teaching experience do you have? (Fresher is also fine)' }, { role: 'assistant', content: 'Please send just the city and area (for example: Guntur, Brodipet).' }];
  const r = await turn('kukatpally', 'location', asked);
  assert.match(r, /teaching experience/i, r); assert.doesNotMatch(r, /Okay, noted/);
}
// founder 2026-12-11: after "immediate" the joining date was asked, and "immeditely will join" was asked again
{
  const F = require('../src/omniwa/educationFlow'), A = require('../src/omniwa/educationAnswers');
  assert.ok(A.check('joining', 'immeditely will join')); assert.ok(A.check('notice', 'imediate'));
  const base = { name: 'siri', location: 'kukatpally', teaching: 'fresher', salary: '3 lpa', expected: '', qualification: 'B.Tech CSE', passing: '2024 70%', industry: 'no', preferred: 'Hyderabad' };
  let r = F.turn('Available to join', { campaignId: 'c1', key: 'working', answers: { ...base } }, 'c1');
  assert.ok(!['notice', 'joining'].includes(r.state.key), r.state.key);
  r = F.turn('immediate', { campaignId: 'c1', key: 'notice', answers: { ...base, working: 'yes working' } }, 'c1');
  assert.notEqual(r.state.key, 'joining'); assert.doesNotMatch(r.reply, /how soon can you join/);
}
// founder 2026-12-11: long messages are answered as a whole - no teaching list, no "Sorry for repeating", no client name, no "you selected"
{
  const L = require('../src/omniwa/educationLong'), Ex = require('../src/omniwa/education');
  const rows = async () => [{ title: 'Crusher Shift Incharge', department: 'Manufacturing', location: 'Bachupally', experience: '4-5 yrs', client: 'Secret Ltd' }, { title: 'Assistant professor', department: 'Education', location: 'Khammam' }];
  let st = { campaignId: 'c1', key: 'location', answers: {} };
  const ask = async (m) => (await Ex.reply({ campaignId: 'c1' }, m, { rows, state: st, save: async (v) => { st = v; }, history: [], sent: [] })).reply;
  const a = await ask('I am looking for a Crusher Incharge position. Could you please share the detailed Job Description, including the job location, salary and experience required?');
  assert.match(a, /Crusher Shift Incharge\nLocation: Bachupally/); assert.doesNotMatch(a, /professor|Secret|repeating|You selected/i);
  assert.equal(st.answers.dept, 'Manufacturing'); assert.equal(st.teachPref, 'NOT_INTERESTED');
  const b = await ask('Without collecting my details or resume and conducting an interview, how can you say I am selected? This is confusing and unprofessional.');
  assert.match(b, /not selected yet/);
  const c = await L.longReply('I have already clearly mentioned that I am looking for a Quarry Blaster position, please share only relevant job opportunities with me.', { state: {}, rows });
  assert.match(c.reply, /no Quarry Blaster opening/);
  assert.equal(await L.longReply('ok sir', { state: {}, rows }), null);
}
// founder 2026-12-11: talking about the HR Recruiter post, "salary?" must not give the college salary
{
  const Ex = require('../src/omniwa/education');
  const sent = ['Faculty openings. Salary: Freshers: 3.5 LPA - 5.0 LPA'];
  const history = [{ role: 'user', content: 'I am asking the exact location of HR recruiter' }, { role: 'assistant', content: 'Yes, we have this opening:\n1. HR Recruiter - Hyderabad' }];
  const ask = async (m, extra) => (await Ex.reply({ campaignId: 'c1' }, m, { state: { campaignId: 'c1', key: null, done: true, answers: { name: 'R' }, hrShown: true }, save: async () => {}, history, sent, hrJobs: async () => ({ list: '1. HR Recruiter - Hyderabad', pay: 'HR Recruiter - Hyderabad: 15000-20000 (Monthly)' }), ...extra })).reply;
  const a = await ask('can I know the salary?');
  assert.match(a, /HR Recruiter - Hyderabad: 15000/); assert.doesNotMatch(a, /college|LPA/);
  const b = await ask('salary?', { history: [], state: { campaignId: 'c1', key: null, done: true, answers: { name: 'R', dept: 'Manufacturing', role: 'Crusher Shift Incharge' } } });
  assert.match(b, /Crusher Shift Incharge/); assert.doesNotMatch(b, /college|LPA/);
}
// founder 2026-12-11: a chat about the HR Recruiter post asks HR questions, never industry / teaching ones
{
  const Ex = require('../src/omniwa/education');
  const hrJobs = async () => ({ list: '1. HR Recruiter - Hyderabad', pay: '' });
  let st = { campaignId: 'c1', key: 'industry', answers: { name: 'R', location: 'Hyderabad', teaching: 'fresher', qualification: 'MBA', passing: '2023' } };
  const history = [];
  const ask = async (m) => { const r = (await Ex.reply({ campaignId: 'c1' }, m, { state: st, save: async (v) => { st = v; }, history: [...history], sent: [], hrJobs })).reply; history.push({ role: 'user', content: m }, { role: 'assistant', content: r }); return r; };
  const a = await ask('is there any HR recruiter openings');
  assert.match(a, /HR Recruiter - Hyderabad/); assert.match(a, /relevant experience/); assert.doesNotMatch(a, /industry|teaching|college/i);
  assert.equal(st.answers.role, 'HR Recruiter');
  const b = await ask('In Hyderabad, can I know the exact location?');
  assert.match(b, /HR Recruiter opening is in Hyderabad/); assert.doesNotMatch(b, /professor/i);
  const c = await ask('is this position is based on target based position');
  assert.match(c, /HR Recruiter/); assert.doesNotMatch(c, /college/i);
}
// founder 2026-12-11: the talk follows the candidate - another field is talked about as that field, and a teacher is brought back to teaching
{
  const Ex = require('../src/omniwa/education'), Ln = require('../src/omniwa/educationLane');
  const rows = async () => [{ title: 'Crusher Shift Incharge', department: 'Manufacturing', location: 'Bachupally' }, { title: 'Nurse — Nurses-ICU Experience', department: 'Medical' }, { title: 'Assistant professor', department: 'Education', location: 'Khammam' }];
  let st = { campaignId: 'c1', key: null, done: true, answers: { name: 'B' } };
  const ask = async (m) => (await Ex.reply({ campaignId: 'c1' }, m, { rows, state: st, save: async (v) => { st = v; }, history: [], sent: [], job: {}, openJobs: async () => null, model: async () => ({ reply: 'We will confirm.' }) })).reply;
  await ask('any banking jobs');
  assert.equal(st.answers.role, 'Banking');
  assert.match(await ask('what is the salary?'), /Banking is decided by the company/);
  st = { campaignId: 'c1', key: 'plant', answers: { name: 'B', dept: 'Manufacturing', role: 'Crusher Shift Incharge' }, teachPref: 'NOT_INTERESTED' };
  const t = await ask('Why are you asking about industry and plant experience when I am looking for Assistant Professor positions in the education sector? It is irrelevant.');
  assert.match(t, /teaching/i); assert.doesNotMatch(t, /Nurse|Crusher|shift|machines/i);
  assert.ok(!st.answers.dept && !st.teachPref);
  assert.ok(Ln.saysTeaching('I have 10 years of teaching experience')); assert.ok(!Ln.saysTeaching('Why are you sharing only teaching vacancies?'));
}
// founder 2026-12-11: the job being talked about is answered from its ATS row, whatever message was sent; no client name
{
  const Ex = require('../src/omniwa/education'), R = require('../src/omniwa/educationRole');
  const rows = async () => [{ title: 'HR Recruiter', internal: true, education: 'Any Degree', skills: 'Communication, Calling', location: 'Hyderabad' }, { title: 'Crusher Shift Incharge', department: 'Manufacturing', location: 'Bachupally', experience: '4-5 yrs', salary: '₹35L - ₹40L', jobDescription: 'Salary / Package - 35- 40 k \nCompany: Acme Stones', client: { name: 'Acme Stones' } }];
  let st = { campaignId: 'c1', key: 'location', answers: { name: 'R' } };
  const history = [];
  const ask = async (m) => { const r = (await Ex.reply({ campaignId: 'c1' }, m, { rows, state: st, save: async (v) => { st = v; }, history: [...history], sent: ['Faculty openings'] })).reply; history.push({ role: 'user', content: m }, { role: 'assistant', content: r }); return r; };
  const a = await ask('I am not interested in teaching, I am interested in HR recruitment');
  assert.match(a, /HR Recruiter\nLocation: Hyderabad\nQualification: Any Degree/); assert.match(a, /city/i);
  const b = await ask('can I know the salary?');
  assert.match(b, /HR Recruiter\nSalary: we will confirm/); assert.doesNotMatch(b, /city|college/i);
  assert.match(await ask('you are giving response related to teaching, you are combining both'), /only about the HR Recruiter role/);
  st = { campaignId: 'c1', key: null, done: true, answers: { name: 'B' } };
  const c = await ask('is there any Crusher Incharge opening, share the details');
  assert.match(c, /Salary: 35- 40 k per month/); assert.doesNotMatch(c, /Acme|35L/);
  assert.match(await ask('which company?'), /once your profile is shortlisted/);
  assert.equal(R.payOf({ salary: '₹30000L - ₹40000L', salaryType: 'Monthly' }), '₹30000 - ₹40000 per month');
}
// founder 2026-12-18: an "Ok" to a screening question that is still open does not stop the reminders
{
  const R = require('../src/omniwa/silentRemind');
  for (const ok of ['Ok', 'okay', 'Ok 👍', '👍', 'sare']) assert.ok(R.JUST_OK.test(ok), ok);
  for (const no of ['Thanks', 'ok thank you', 'Tamilnadu', 'no', 'Tomorrow']) assert.ok(!R.JUST_OK.test(no), no);
}

// founder 2026-12-18: a LATE answer goes to the earlier question that was left blank
{
  const F = require('../src/omniwa/educationFlow');
  const base = { name: 'A B', location: 'Guntur', teaching: '3 years', salary: '30000 per month' };
  let r = F.turn('45000', { campaignId: 'c1', key: 'qualification', answers: { ...base, expected: '' } }, 'c1');
  assert.strictEqual(r.state.answers.expected, '45000 (per month)');
  assert.match(r.reply, /expected salary/);
  assert.strictEqual(r.state.key, 'qualification');
  assert.match(r.reply, /qualif|degree/i);
  r = F.turn('45k expected', { campaignId: 'c1', key: 'qualification', answers: { ...base, expected: '', salary: '' } }, 'c1');
  assert.strictEqual(r.state.answers.expected, '45k expected (per month)');
  // both blank: still asked which one
  r = F.turn('45000', { campaignId: 'c1', key: 'qualification', answers: { ...base, expected: '', salary: '' } }, 'c1');
  assert.match(r.reply, /current salary or the salary you expect/);
  // a place sent late goes to the location that was left blank, not to the open teaching question
  r = F.turn('Vijayawada', { campaignId: 'c1', key: 'teaching', answers: { name: 'A B', location: '' } }, 'c1');
  assert.strictEqual(r.state.answers.location, 'Vijayawada');
  assert.strictEqual(r.state.key, 'teaching');
  // an answer that fits the open question stays that answer
  r = F.turn('M.Tech CSE', { campaignId: 'c1', key: 'qualification', answers: { ...base, expected: '' } }, 'c1');
  assert.strictEqual(r.state.answers.qualification, 'M.Tech CSE');
}

// founder 2026-12-18: "this month" as the notice period names the month and asks the date
{
  const F = require('../src/omniwa/educationFlow');
  const month = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][new Date(Date.now() + 19800000).getUTCMonth()];
  const base = { name: 'A B', location: 'Guntur', teaching: '3 years', qualification: 'M.Tech', passing: '2023', preferred: 'AP', salary: '40000', expected: '45000', working: 'yes' };
  let r = F.turn('This month', { campaignId: 'c1', key: 'notice', answers: { ...base } }, 'c1');
  assert.match(r.reply, new RegExp('Which date in ' + month));
  assert.strictEqual(r.state.key, 'notice');
  r = F.turn('25th', r.state, 'c1');
  assert.match(r.state.answers.notice, new RegExp('This month \\(' + month + '\\), date: 25 ' + month));
  assert.notStrictEqual(r.state.key, 'notice');
  // a real duration is not asked again
  r = F.turn('30 days', { campaignId: 'c1', key: 'notice', answers: { ...base } }, 'c1');
  assert.ok(!/Which date/.test(r.reply));
}

// founder's SOP 2026-12-11: a missing certificate is followed up (never rejected, never promised), a long notice period is asked once for an early release
{
  const Ex = require('../src/omniwa/education'), Sop = require('../src/omniwa/educationSop');
  const base = { name: 'A', location: 'Hyderabad', teaching: '5 years', salary: '30k per month', expected: '', qualification: 'M.Tech CSE', passing: '2018', ug: 'B.Tech CSE 2016', preferred: 'Hyderabad', working: 'working' };
  let st = { campaignId: 'c1', key: 'docsug', answers: { ...base, notice: '15 days', joining: '15 days', docs10: 'yes' } };
  const ask = async (m) => (await Ex.reply({ campaignId: 'c1' }, m, { rows: async () => [], state: st, save: async (v) => { st = v; }, history: [], sent: [], job: {}, openJobs: async () => null, model: async () => ({ reply: 'ok' }) })).reply;
  assert.match(await ask('yes I Dont have OD'), /does not stop us.*applied for your OD/s);
  assert.match(await ask('Yes, I applied last week.'), /acknowledgement receipt/);
  assert.match(await ask('Yes.'), /By when do you expect/);
  const end = await ask('Within two months');
  assert.match(end, /confirm with the concerned college/); assert.match(end, /M\.Tech \/ PG/); assert.equal(st.sub, null);
  st = { campaignId: 'c1', key: 'notice', answers: { ...base } };
  assert.match(await ask("I'm working 3 months of Notice period"), /1 month, 45 days or 2 months/);
  assert.match(await ask('Three months is mandatory'), /we respect your commitment/);
  assert.match(await ask('30 January'), /keep your notice period as 3 months/);
  assert.equal(st.key, 'docs10');
  assert.equal(Sop.monthsIn('15 days'), 0); assert.equal(Sop.docName('only soft copies'), 'soft');
}
// long replies are points, short ones and questions stay (founder 2026-12-12)
{
  const { points } = require('../src/omniwa/educationPoints');
  assert.equal(points('Okay, noted. Please mention your city?'), 'Okay, noted. Please mention your city?');
  const p = points('I understand. Before you decide: we do not charge candidates, and there is no harm in attending one interview and comparing the offer.\nMay I know why you are not interested? Is there any issue with this job role, such as salary, location or timing?');
  assert.match(p, /^I understand\.\n• Before you decide/); assert.match(p, /\nMay I know why you are not interested\? Is there/);
}
console.log('omniEducation: all passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

// every candidate gets the portal link, once in a chat, only after the details
(async () => {
  let state; const history = [];
  const say = async (q) => { const o = await withFooter({ campaignId: 'p' }, q, { model: async () => ({ reply: 'ok' }), history: [...history], job: {}, openJobs: async () => null, state, save: async (x) => { state = x; } }); history.push({ role: 'user', content: q }, { role: 'assistant', content: o.reply }); return o; };
  const first = await say('Interested');
  assert.match(first.reply, /full name/); assert.doesNotMatch(first.reply, /careers/);
  for (const w of ['Ravi', 'Guntur', 'fresher', '3 lpa']) assert.doesNotMatch((await say(w)).reply, /careers/, w);
  assert.doesNotMatch((await say('M.Tech CSE')).reply, /careers/, 'not in the middle');
  assert.doesNotMatch((await say('2021, 75%')).reply, /careers/);
  state = { campaignId: 'p', key: null, done: true, answers: { name: 'Ravi' } };
  const after = await say('ok sir');
  assert.match(after.reply, /careers\?ref=/); assert.ok(after.trusted.some((u) => /careers\?ref=/.test(u)));
  console.log('omniEducation portal link: passed');
(async () => { // other fields are named only when they ask (founder 2026-12-16)
  const E = require('../src/omniwa/education');
  const r = await E.reply({}, 'any other fields?', { state: null, history: [] });
  require('assert').match(r.reply, /Medical and IT/);
})().catch((e) => { console.error(e); process.exit(1); });
{ // a city in a job title never picks that job (founder 2026-12-16: a teaching candidate asking for Banglore was given a nurse job)
  const { pickRole } = require('../src/omniwa/educationLong');
  const J = require('../src/omniwa/educationJobs');
  const rows = [{ title: 'Nurse — Hospital management - Banglore' }, { title: 'Civil Engineer - Hyderabad' }];
  require('assert').ok(!pickRole('I want in banglore location', rows));
  require('assert').ok(!pickRole('i want a job in hyderabad', rows));
  require('assert').ok(pickRole('I want the nurse hospital job in Banglore', rows));
  require('assert').strictEqual(J.placeOf('I want in banglore location').name, 'Banglore');
}
})().catch((e) => { console.error(e); process.exit(1); });
{ // "Currently working in other sector" answers "are you working?"; a bare "Medical" is an answer there too, never "Sorry" (founder 2026-12-18)
  const F = require('../src/omniwa/educationFlow');
  const st = { campaignId: 'c1', key: 'working', answers: { name: 'A', location: 'Guntur', qualification: 'M.Sc', salary: '25000', expected: '30000', preferred: 'Guntur' } };
  for (const t of ['Currently working in other sector', 'Medical', 'Hospital']) {
    const x = F.turn(t, st, 'c1');
    require('assert').doesNotMatch(String(x.reply), /did not get that/, t);
    require('assert').notEqual(x.state.key, 'working', t);
  }
  require('assert').match(String(F.turn('blah blah', st, 'c1').reply), /did not get that/);
  // founder 2026-12-21: a doctor's question about the Anatomy, Hyderabad opening is answered from the CEO's document, never guessed
{
  const M = require('../src/omniwa/educationMedical');
  const st = { state: { answers: { dept: 'Medical' } }, history: [] };
  assert.match(M.medicalReply('Is accommodation or transport provided?', st).reply, /not been confirmed/);
  assert.match(M.medicalReply('What are the working hours?', st).reply, /six days a week, from 9:00 AM to 4:00 PM/);
  assert.match(M.medicalReply('How many vacancies are there?', st).reply, /not able to share vacancy numbers/);
  assert.match(M.medicalReply('What is the salary for Associate Professor?', st).reply, /1\.6 to 2 lakh[\s\S]*not confirmed/);
  assert.match(M.medicalReply('Is that monthly?', st).reply, /not been confirmed/);
  assert.match(M.medicalReply('Which college is it?', st).reply, /name is shared only when/);
  assert.equal(M.medicalReply('Is accommodation provided?', { state: { answers: { dept: 'Engineering' } }, history: [] }), null);
}
// founder 2026-12-21: the HR chat answers from the job description, the interview is tomorrow, a thank you is answered once
(async () => {
  const H = require('../src/omniwa/hrChat');
  const now = Date.UTC(2026, 11, 21, 9, 0);
  const jd = { title: 'HR Recruiter', location: 'Hyderabad', salary: '2.4L', closingDate: '2026-12-24', description: 'Walk-in interviews every day.', skills: 'Calling' };
  let st = {}; const save = async (s) => { st = JSON.parse(JSON.stringify(s)); };
  const ask = async (q) => H.reply({}, q, { state: st, save, jd, now });
  assert.match((await ask('CTC details?')).reply, /first 3 months[\s\S]*12,500[\s\S]*3 LPA/);
  assert.match((await ask('what is the salary?')).reply, /12,500/);
  assert.match((await ask('what is the job role?')).reply, /HR Recruiter at TeamLink/);
  assert.match((await ask('YES')).reply, /Are you available to attend the interview/);
  assert.match((await ask('Can I reschedule my interview?')).reply, /within 2 days, by Wednesday 23 Dec[\s\S]*last date[\s\S]*24 Dec/);
  assert.match((await ask('Sure thank you')).reply, /Thank you for your response/);
  assert.equal((await ask('ok')).silent, true);
  // an answer in between does not bring the thanks back; a lone dot and 'oh ok' are not questions
  assert.match((await ask('Work from home available aa')).reply, /office-based/);
  assert.equal((await ask('Oh ok')).silent, true);
  assert.equal((await ask('.')).silent, true);
  assert.equal((await ask('Ok')).silent, true);
  assert.match((await H.reply({}, 'yes', { state: {}, save, jd: { closingDate: '2026-12-21' }, now })).reply, /dates for this opening are over/);
  // not interested: a later thank you or reaction is answered 'Thank you for your response.', once
  let st2 = {}; const save2 = async (x) => { st2 = JSON.parse(JSON.stringify(x)); };
  const ask2 = async (q) => H.reply({}, q, { state: st2, save: save2, jd, now });
  await ask2('No I am not interested because my salary is 4.5');
  await ask2('5.5 or 6');
  assert.equal((await ask2('[reaction]')).reply, 'Thank you for your response.');
  assert.equal((await ask2('ok thanks')).silent, true);
})().catch((e) => { console.error(e); process.exit(1); });
console.log('omniEducation working-in-other-sector: passed');
}
