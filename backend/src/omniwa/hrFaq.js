// ---------------------------------------------------------------------------
// "TeamLink Candidate Queries & Standard HR Responses" (the founder's document, 2026-12-11). The answers are the document's own words: never re-worded, never added to.
// [how candidates ask it (English and Telugu written in English letters), the document's question, the document's answer]. The ORDER matters: the narrower question comes first.
// ---------------------------------------------------------------------------
const ADDRESS = '606, 6th Floor, ARV Work Spaces LLP, Manjeera Trinity Corporate, KPHB, Kukatpally, Hyderabad, Telangana - 500072';
const MAP = 'https://maps.google.com/?q=Teamlink+Consultants+OPC+Pvt+Ltd+Hyderabad';
const SITE = 'https://tmlink.in';
const HR_PHONE = '9032321414';

const FAQ = [
  // 1. interview and rescheduling
  [/re-?schedul|schedul(e|ed|ing)\b.{0,30}(mon|tue|wed|thu|fri|sat|tmr|tomorrow|day|date|time)|(won'?t|will not|not|cannot|can'?t) (be )?(available|free)|postpone|another (day|date|time)|change (the |my )?interview|can'?t (attend|come)|cannot (attend|come)|raale(nu|ka)|ralenu/, 'Can I reschedule my interview?', 'Sure. May I know your availability? We can reschedule it for the next day or after two days, based on your availability.'],
  [/after 3|3 ?pm (tarvata|taruvata|after)|(come|attend|raava).{0,20}\b(4|5|6) ?(pm|o)/, 'Can I come after 3 PM?', 'Our interview timings are 9 AM to 3 PM. Kindly plan your visit within these timings.'],
  [/next week|vache vaaram|next monday/, 'Can I attend next week?', 'Please let us know your preferred date so we can check and confirm.'],
  [/(attend|come|visit|ravacha|ravachaa|vasta).{0,15}(tomorrow|repu)|(tomorrow|repu).{0,15}(attend|come|visit|ravacha|rava)|interview tim|timings? (of|for) (the )?interview/, 'Can I attend tomorrow?', 'Yes, you can attend tomorrow between 9 AM and 3 PM.'],
  [/rounds?\b/, 'How many interview rounds are there?', 'The interview process will be explained during your interview.'],
  [/documents?|certificates? (required|needed|kavali)|what.{0,20}(documents|submit)/, 'What documents are required?', 'Kindly bring your updated resume for the interview. Other documents will be informed during onboarding.'],
  [/what (should|do) i (bring|carry)|bring.{0,10}resume|em (tevali|teesuk)/, 'What should I bring?', 'Kindly bring your updated resume.'],
  [/(training).{0,20}online|online training/, 'Will training be online?', 'Training details will be explained during the selection process.'],
  [/(interview).{0,25}(online|offline|virtual|video|phone|google meet|zoom)|(online|virtual).{0,15}interview/, 'Is the interview online?', 'No, the interview is offline, face-to-face at our office.'],
  // 3. work mode
  [/work.?from.?home|\bwfh\b|remote|inti nunchi/, 'Is this a work-from-home job?', 'No, this is an office-based role.'],
  [/hybrid/, 'Is hybrid work available?', 'No, this position requires working from the office.'],
  [/laptop|own system/, 'Do I need to bring my laptop?', 'Work-related system requirements will be explained during onboarding.'],
  [/client.?(site|side|location)/, 'Is this a client-site job?', 'The work location for this position is our Hyderabad office.'],
  // 7. PF, ESI, deductions (before salary)
  [/\bpf\b|provident/, 'Is PF available?', 'PF applicability and deductions will be explained during the salary discussion.'],
  [/\besic?\b/, 'Is ESI available?', 'ESI applicability will be clarified based on the salary structure and company policy.'],
  [/late.{0,20}(deduct|cut)|(deduct|cut).{0,20}late/, 'Are there salary deductions for late coming?', 'Attendance and leave policies will be explained during the joining process.'],
  [/deduction|cuttings?\b/, 'What are the salary deductions?', 'Applicable statutory deductions will be explained during the salary discussion.'],
  [/pay ?slips?/, 'Will I receive payslips?', 'Payslip details will be clarified during the onboarding process.'],
  [/gratuity/, 'Is gratuity provided?', 'Eligibility and applicability will be explained as per company policy.'],
  // 4. salary
  [/in.?hand|take.?home|monthly salary|break.?up/, 'What is the monthly in-hand salary?', 'The salary breakup and in-hand amount will be explained during the interview.'],
  [/negotia|expected (salary|ctc)|salary expectation/, 'Is the salary negotiable?', 'Salary expectations can be discussed based on your experience and skills.'],
  [/incentive|bonus|commission/, 'Are incentives provided?', 'Incentive details will be explained during the interview.'],
  [/salary.{0,20}(credit|date)|(when|eppudu).{0,20}salary|pay.?day/, 'When will salary be credited?', 'Payroll details will be shared during the selection or onboarding process.'],
  [/salary|\bctc\b|package|jeetham|jeetam|stipend/, 'What is the salary package?', 'CTC details will be discussed during the interview process.'],
  // 9. fee, bond, joining (before timings / leave)
  [/\bfees?\b|registration (charge|amount)|any charges?|money.{0,15}pay|pay.{0,15}money|dabbu/, 'Is there any registration fee?', 'No registration or recruitment fee is charged to candidates.'],
  [/\bbond\b|agreement/, 'Is there any bond?', 'Bond and agreement details will be clarified during the selection process.'],
  [/original/, 'Do I need to submit original certificates?', 'Document requirements will be explained during onboarding.'],
  [/immediate/, 'Are immediate joiners preferred?', 'Immediate joiners are preferred, but candidates with a notice period can also discuss their availability.'],
  [/notice/, 'What is the notice period?', 'Notice-period details will be discussed during the selection process.'],
  [/degree|qualification|b\.?tech|graduat|eligib/, 'Is any degree required?', 'Qualification requirements depend on the job role.'],
  // 10. after the interview
  [/offer letter/, 'When will I receive the offer letter?', 'Offer-letter details will be communicated after selection.'],
  [/when.{0,20}join|joining date|eppudu.{0,10}join/, 'When can I join?', 'Your joining date will be communicated after selection.'],
  [/feedback|result|selected|shortlist/, 'When will I get interview feedback?', 'Our HR team will update you after the interview process.'],
  [/contact (the )?hr|hr (number|contact)|updates?\b/, 'Can I contact HR for updates?', `Yes, you can contact our HR team for interview updates on ${HR_PHONE}.`],
  // 8. leave and benefits
  [/leave.{0,20}training|training.{0,20}leave/, 'Can I take leave during training?', 'Leave approval depends on company policy.'],
  [/emergency leave/, 'Can I take emergency leave?', 'Please inform HR in advance. Approval will be based on company policy.'],
  [/public holiday|festival|holiday (list|calendar)/, 'Are public holidays provided?', 'The holiday calendar will be shared by HR.'],
  [/sunday/, 'Is Sunday a holiday?', 'Yes, Sunday is the weekly off.'],
  [/insurance|medical benefit|benefits/, 'Is medical insurance provided?', 'Benefit details will be clarified by HR.'],
  [/\bleaves?\b|selavu/, 'How many leaves are available?', 'Leave policies will be explained during the joining process.'],
  // 2. timings
  [/\bbreaks?\b|lunch/, 'Are there any breaks?', 'Break timings will be explained by the HR team.'],
  [/flexib/, 'Is the timing flexible?', 'Our regular working hours are 9 AM to 6 PM.'],
  [/(day|night|rotational) shift|\bshift\b/, 'Is it a day shift?', 'Yes, it is a day shift.'],
  [/how many days|working days|saturday|days (a|per) week|week ?off/, 'How many days do we work?', 'Monday to Saturday.'],
  [/timings?\b|working hours|office hours|time enti/, 'What are the office timings?', 'Our working hours are 9 AM to 6 PM.'],
  // 6. the work itself
  // from "HR Recruiter Role, Interview Scheduling & Update Flow" (the founder's second document, 2026-12-11)
  [/recruiter.{0,25}(role|respons|duties|work|job desc|jd\b)|(role|respons|duties|job desc\w*|\bjd\b).{0,25}recruiter/, 'What is the HR Recruiter role?', 'HR Recruiter - Job Description & Responsibilities\n1. Source and shortlist candidates through job portals.\n2. Screen resumes and conduct initial interviews.\n3. Schedule interviews and follow up with candidates.\n4. Handle candidate queries and joining formalities.\n5. Achieve monthly recruitment targets.\n6. Guide and support team members.\n7. Maintain daily recruitment reports.'],
  [/team lead.{0,20}(respons|role|work|duties)|(respons|role|duties).{0,20}team lead/, 'What are the Team Lead responsibilities?', 'Guiding recruiters, assigning tasks and monitoring team performance.'],
  [/(become|promot).{0,20}team lead/, 'Can I become a Team Lead?', 'Growth into leadership roles depends on your performance and experience.'],
  [/handle.{0,15}team|team handling/, 'Will I handle a team?', 'Team-handling responsibilities apply to the Team Lead position.'],
  [/portals?\b|naukri/, 'What job portals do you use?', 'We use recruitment portals such as Naukri and other sourcing platforms.'],
  [/targets?\b/, 'Are there monthly targets?', 'Yes, recruitment targets will be explained during the interview.'],
  [/report(ing)? to|reporting manager/, 'Who will I report to?', 'Reporting details will be explained during the interview.'],
  [/training/, 'Will training be provided?', 'Training details will be discussed during the selection process.'],
  [/responsibilit|job role|daily (work|tasks)|duties|work enti|what.{0,15}(the )?work/, 'What are the daily responsibilities?', 'Sourcing candidates, screening resumes, scheduling interviews and following up with candidates.'],
  // 11. growth
  [/promotions?\b/, 'Are promotions available?', 'Promotions are based on performance and company requirements.'],
  [/growth|career/, 'Are there growth opportunities?', 'Yes, career growth opportunities depend on performance and experience.'],
  [/new skills|learn/, 'Will I learn new skills?', 'You will get opportunities to improve your recruitment and team-management skills.'],
  // 5. the company
  [/consultancy or|direct (company|hiring|payroll)|is (this|it) a consultancy/, 'Is this a consultancy or a direct company?', 'We are a recruitment and staffing consultancy.'],
  [/company name|name of (the |your )?company/, 'What is the company name?', 'Our company name is TeamLink Consultants (OPC) Pvt. Ltd.'],
  [/which industr|industries|sectors?\b/, 'Which industries do you work with?', 'IT, Healthcare, Education, Manufacturing and Non-IT sectors.'],
  [/what.{0,20}(company|you).{0,10}do|about (the |your )?company/, 'What does your company do?', 'We provide recruitment and staffing services for different industries.'],
  [/web ?site/, 'Do you have a company website?', `Yes. You can visit ${SITE}`],
  [/google ?map|share.{0,10}location|location (link|pampandi|share)|map link/, 'Can you share the location?', `Sure. Here is our Google Maps location: ${MAP}`],
  [/(office|company|you).{0,25}(located|location|address|ekkada)|\baddress\b|where.{0,20}office|office ekkada/, 'Where is your company located?', `Our office is located at ${ADDRESS}. Map: ${MAP}`],
].map(([re, q, a]) => ({ re, q, a }));

module.exports = { FAQ, ADDRESS, MAP, SITE, HR_PHONE };
