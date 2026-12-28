// Administration reference lists, taken verbatim from the reference prototype
// (teamlink-enterprise_69.html): INTEGRATION_CATALOG (line 2189),
// INTEGRATION_GROUPS (line 2257), ORG_STRUCTURE_DEFAULT (line 2260) and the
// companySetup policy list (line 407).

// Every outside channel the platform talks to. `fields` is [label, placeholder]
// in the prototype's order — the Configure modal renders them exactly so.
// REAL (utils/whatsappCloud.js, utils/smsGateway.js). The labels are the keys
// the adapters read — change one here and change it there.
const WA_FIELDS = {
  display: 'Business phone number',
  phoneId: 'Phone number ID',
  wabaId: 'WhatsApp Business ID',
  token: 'Permanent access token',
  namespace: 'Template namespace',
  language: 'Template language code',
  linkTpl: 'Template name — agreement link',
  otpTpl: 'Template name — OTP (Authentication)',
  bulkTpl: 'Template name — bulk / general',
  // Webhook (delivery ticks + replies): Meta posts to /api/webhooks/whatsapp.
  appSecret: 'App secret (checks Meta webhook calls)',
  verifyToken: 'Webhook verify token (any text you choose)',
};
const SMS_FIELDS = {
  provider: 'Provider (MSG91 / Fast2SMS / Twilio)', // the label is the stored key: do not rename; type SMSGW or SMS Push Platform to use web.smsgw.in
  sender: 'Sender ID (6 chars) / Twilio From number',
  key: 'API key / Auth token',
  sid: 'Twilio Account SID',
  linkTpl: 'DLT template ID — agreement link',
  otpTpl: 'DLT template ID — OTP',
  bulkTpl: 'DLT template ID — bulk / general',
  // Delivery reports: the provider calls /api/webhooks/sms/<provider>?key=<this text>.
  dlrSecret: 'Delivery-report webhook secret (any text you choose)',
  // SMS Push Platform (web.smsgw.in) only. The password is a secret by its label; the rest are plain settings.
  pushUrl: 'SMS Push Platform: send address (URL)',
  pushUser: 'SMS Push Platform: API username',
  pushPass: 'SMS Push Platform: API password',
  pushPe: 'SMS Push Platform: DLT Principal Entity ID (PE ID)',
  pushNames: 'SMS Push Platform: request field names (advanced, JSON)',
  pushOk: 'SMS Push Platform: how a message id looks in the answer (advanced, pattern)',
  // 2026-10-27 (founder's SMS Push prompt): SMS Push Platform keeps its OWN sender id and DLT template ids, so switching the provider never
  // sends with another provider's sender / templates. The shared fields above stay for MSG91 / Fast2SMS / Twilio, exactly as before.
  pushSender: 'SMS Push Platform: Sender ID',
  pushBulkTpl: 'SMS Push Platform: DLT Template ID — Bulk / General',
  pushLinkTpl: 'SMS Push Platform: DLT Template ID — Agreement Link (optional)',
  pushOtpTpl: 'SMS Push Platform: DLT Template ID — OTP (optional)',
  // 2026-10-28: the OTP text goes to the provider word for word, so it must be the approved DLT OTP template's text ({code}, {minutes})
  pushOtpText: 'SMS Push Platform: OTP message text (as approved on DLT)',
  // 2026-11-20: the candidate LOGIN SMS (TeamLink Job Portal login credentials): the approved DLT template id and its text word for word; {login_id} and {url} stand where the two variables go
  pushLoginTpl: 'SMS Push Platform: DLT Template ID — Candidate login (login ID + password setup link)',
  pushLoginText: 'SMS Push Platform: Candidate login message text (as approved on DLT)',
  // 2026-12-19: the digital marketing client's MOBILE SIGN-IN CODE (utils/clientPhoneLogin.js): its OWN approved DLT template, never the employee phone code's
  pushClientOtpTpl: 'SMS Push Platform: DLT Template ID — Client sign-in code',
  pushClientOtpText: 'SMS Push Platform: Client sign-in code text (as approved on DLT)',
};

// The SMS form's second column is a HINT for these fields (shown greyed in the empty box), never a value: before 2026-10-27 the form filled an
// empty box with it and Save stored "SMS Push Platform only" as a username / "one var: the message" as a template id. The server also treats a
// stored value equal to its hint as empty (utils/smsGateway.js), so rows saved that way read as "not set".
const SMS_PROVIDER_CHOICES = ['MSG91', 'Fast2SMS', 'Twilio', 'SMS Push Platform'];

// SMS through an Android phone with an SMS-gateway app on it (channels/androidSms.js). Labels are the keys the adapter reads.
const ANDROID_FIELDS = {
  mode: 'Where is the phone? (Local / Cloud / Custom)',
  base: 'Phone address (Base URL)',
  login: 'Login method (Basic or Bearer)',
  user: 'Username',
  pass: 'Password or token',
  sendPath: 'Send endpoint',
  healthPath: 'Health endpoint',
  style: 'Gateway app (SMS Gateway for Android / Generic JSON)',
  sim: 'SIM number (1-3, blank = phone default)',
  bodyTpl: 'Generic JSON body (use {{to}} and {{text}})',
  refPath: 'Generic: name of the message id in the reply',
  hook: 'Webhook signing key or shared word',
};
const QR_FIELDS = { label: 'Name for this number (shown to staff)' };

const INTEGRATION_CATALOG = [
  { id: 'whatsapp', name: 'WhatsApp Business', group: 'Messaging', glyph: '\u{1F4AC}',
    desc: 'WhatsApp Cloud API (Meta): agreement links, signing OTPs, candidate updates and bulk messages — approved templates, plain text only inside a 24-hour customer session.',
    fields: [[WA_FIELDS.display, '+91 '], [WA_FIELDS.phoneId, 'from Meta → WhatsApp → API Setup'], [WA_FIELDS.wabaId, ''],
      [WA_FIELDS.token, ''], [WA_FIELDS.namespace, 'optional (legacy)'], [WA_FIELDS.language, 'en'],
      [WA_FIELDS.linkTpl, 'body {{1}} name, {{2}} agreement no., {{3}} link'],
      [WA_FIELDS.otpTpl, 'authentication template, {{1}} code'],
      [WA_FIELDS.bulkTpl, 'body {{1}} = the message'],
      [WA_FIELDS.appSecret, 'Meta app → Settings → Basic → App secret'],
      [WA_FIELDS.verifyToken, 'type any text; paste the same in Meta → Webhooks']],
    // greyed examples, never saved as a value. Before 2026-11-14 this card had none, so opening it and pressing Save stored the example text as the
    // "template name" and every bulk / agreement-link WhatsApp went out under a template that does not exist (utils/whatsappCloud.js tplName()).
    hints: [WA_FIELDS.phoneId, WA_FIELDS.namespace, WA_FIELDS.linkTpl, WA_FIELDS.otpTpl, WA_FIELDS.bulkTpl] },
  { id: 'whatsapp-qr', name: 'WhatsApp QR-link (prototype)', group: 'Messaging', glyph: '📲',
    desc: 'PROTOTYPE, unofficial: link a spare WhatsApp number by scanning a QR code. Zero cost, but WhatsApp can ban the number. Set up on Integrations > WhatsApp & SMS.',
    fields: [[QR_FIELDS.label, 'e.g. Spare number']] },
  { id: 'sms-android', name: 'SMS via Android phone', group: 'Messaging', glyph: '📟',
    desc: 'Your own SIM sends the SMS: an open-source SMS-gateway app on an Android phone (SMS Gateway for Android, local Wi-Fi or its cloud). Set up on Integrations > WhatsApp & SMS.',
    fields: [[ANDROID_FIELDS.mode, 'Local'], [ANDROID_FIELDS.base, 'http://192.168.1.20:8080'], [ANDROID_FIELDS.login, 'Basic'],
      [ANDROID_FIELDS.user, ''], [ANDROID_FIELDS.pass, ''], [ANDROID_FIELDS.sendPath, '/message'], [ANDROID_FIELDS.healthPath, '/health'],
      [ANDROID_FIELDS.style, 'SMS Gateway for Android'], [ANDROID_FIELDS.sim, ''], [ANDROID_FIELDS.bodyTpl, '{"to":"{{to}}","text":"{{text}}"}'],
      [ANDROID_FIELDS.refPath, 'id'], [ANDROID_FIELDS.hook, 'type any word; the same goes in the phone app']] },
  { id: 'sms', name: 'SMS Gateway', group: 'Messaging', glyph: '\u{1F4F1}',
    desc: 'Transactional SMS (MSG91, Fast2SMS, Twilio or SMS Push Platform / web.smsgw.in) for signing OTPs, agreement links, interview alerts and bulk messages. Send, templates, history and dashboard: Integrations > SMS Push Platform.',
    fields: [[SMS_FIELDS.provider, 'MSG91'], [SMS_FIELDS.sender, 'TMLINK'], [SMS_FIELDS.key, ''],
      [SMS_FIELDS.sid, 'Twilio only (AC…)'],
      [SMS_FIELDS.linkTpl, 'vars: name, agreement no., link'],
      [SMS_FIELDS.otpTpl, 'vars: code, minutes'],
      [SMS_FIELDS.bulkTpl, 'one var: the message'],
      [SMS_FIELDS.dlrSecret, 'type any text; use the same in the delivery-report URL of your SMS provider'],
      [SMS_FIELDS.pushUrl, 'https://web.smsgw.in/smsapi/httpapi.jsp'],
      [SMS_FIELDS.pushUser, 'the API username your provider gave you'],
      [SMS_FIELDS.pushPass, 'the API password, not the portal login password'],
      [SMS_FIELDS.pushSender, 'the DLT-registered header for this account, e.g. 6 letters'],
      [SMS_FIELDS.pushPe, '19 digits, from your DLT registration'],
      [SMS_FIELDS.pushBulkTpl, 'the approved DLT template id (digits) of the campaign message'],
      [SMS_FIELDS.pushLinkTpl, 'only if agreement-link SMS go through this provider'],
      [SMS_FIELDS.pushOtpTpl, 'only if OTP SMS go through this provider'],
      [SMS_FIELDS.pushOtpText, 'the approved OTP text word for word; write {code} and {minutes} where the variables go'],
      [SMS_FIELDS.pushLoginTpl, 'the approved DLT template id (digits) of the candidate login message'],
      [SMS_FIELDS.pushLoginText, 'the approved login text word for word; write {login_id} and {url} where the two variables go'],
      [SMS_FIELDS.pushClientOtpTpl, 'the approved DLT template id (digits) of the client sign-in code message'],
      [SMS_FIELDS.pushClientOtpText, 'the approved text word for word; write {code} and {minutes} where the two variables go'],
      [SMS_FIELDS.pushNames, 'blank = the documented names (username, password, to, from, text, pe_id, template_id)'],
      [SMS_FIELDS.pushOk, 'blank = the documented reply (ackid / msgid)']],
    // hints (greyed text, never saved as a value), the provider dropdown and which fields each provider shows
    hints: [SMS_FIELDS.sid, SMS_FIELDS.linkTpl, SMS_FIELDS.otpTpl, SMS_FIELDS.bulkTpl, SMS_FIELDS.dlrSecret, SMS_FIELDS.pushUser, SMS_FIELDS.pushPass,
      SMS_FIELDS.pushSender, SMS_FIELDS.pushPe, SMS_FIELDS.pushBulkTpl, SMS_FIELDS.pushLinkTpl, SMS_FIELDS.pushOtpTpl, SMS_FIELDS.pushOtpText, SMS_FIELDS.pushLoginTpl, SMS_FIELDS.pushLoginText, SMS_FIELDS.pushClientOtpTpl, SMS_FIELDS.pushClientOtpText, SMS_FIELDS.pushNames, SMS_FIELDS.pushOk],
    choices: { [SMS_FIELDS.provider]: SMS_PROVIDER_CHOICES },
    byProvider: {
      field: SMS_FIELDS.provider,
      shared: [SMS_FIELDS.provider, SMS_FIELDS.dlrSecret],
      groups: {
        MSG91: [SMS_FIELDS.sender, SMS_FIELDS.key, SMS_FIELDS.linkTpl, SMS_FIELDS.otpTpl, SMS_FIELDS.bulkTpl],
        Fast2SMS: [SMS_FIELDS.sender, SMS_FIELDS.key, SMS_FIELDS.linkTpl, SMS_FIELDS.otpTpl, SMS_FIELDS.bulkTpl],
        Twilio: [SMS_FIELDS.sender, SMS_FIELDS.key, SMS_FIELDS.sid],
        'SMS Push Platform': [SMS_FIELDS.pushUrl, SMS_FIELDS.pushUser, SMS_FIELDS.pushPass, SMS_FIELDS.pushSender, SMS_FIELDS.pushPe, SMS_FIELDS.pushBulkTpl,
          SMS_FIELDS.pushLinkTpl, SMS_FIELDS.pushOtpTpl, SMS_FIELDS.pushOtpText, SMS_FIELDS.pushLoginTpl, SMS_FIELDS.pushLoginText, SMS_FIELDS.pushClientOtpTpl, SMS_FIELDS.pushClientOtpText, SMS_FIELDS.pushNames, SMS_FIELDS.pushOk],
      },
    } },
  // REAL. nodemailer talks to this host — see utils/mailer.js. The last two
  // fields were added with the sending worker: "Encryption" chooses SSL vs
  // STARTTLS (587/STARTTLS is the common case, 465/SSL the other), and the
  // from-name is the display name on the envelope sender.
  { id: 'email', name: 'Email (SMTP)', group: 'Email', glyph: '✉️',
    desc: 'Outbound email for candidate messages, offer letters, invoices, payslips and system notifications.',
    fields: [['SMTP host', ''], ['Port', '587'], ['From address', ''], ['Username', ''], ['Password / app key', ''],
      ['Encryption (SSL / STARTTLS / None)', 'STARTTLS'], ['Default from name', '']] },
  { id: 'email-inbox', name: 'Shared Inbox (IMAP)', group: 'Email', glyph: '\u{1F4E5}',
    desc: 'Pull candidate replies and client mail into the requirement timeline.',
    fields: [['IMAP host', ''], ['Port', '993'], ['Mailbox address', ''], ['Password / app key', '']] },
  // CRM wave B (2026-11-24, crm/b/mail.js + crm/b/marketing.js): each salesperson connects their own Gmail / Outlook in CRM > Follow-ups > Inbox > Mailboxes;
  // the mail they send and get from customers is written on the CRM records. Needs the company's own Google Cloud / Microsoft Entra app (OAuth client).
  { id: 'crm-gmail', name: 'Gmail (CRM mail)', group: 'Email', glyph: '📧',
    desc: 'CRM: read the Gmail of each salesperson (read-only) so mail with customers lands on their CRM records. Make an OAuth client (Web application) in Google Cloud Console with the Gmail API on; add the redirect address shown in CRM > Dashboard > Settings (Gmail redirect).',
    fields: [['Client ID', '....apps.googleusercontent.com'], ['Client secret', '']], hints: ['Client ID'] },
  { id: 'crm-outlook', name: 'Outlook / Microsoft 365 (CRM mail)', group: 'Email', glyph: '📨',
    desc: 'CRM: read the Outlook mailbox of each salesperson (Mail.Read) so mail with customers lands on their CRM records. Register an app in Microsoft Entra ID with the redirect address shown in CRM > Dashboard > Settings (Outlook redirect).',
    fields: [['Client ID', ''], ['Client secret', ''], ['Tenant ID (Microsoft only)', 'common or your tenant id']], hints: ['Tenant ID (Microsoft only)'] },
  { id: 'crm-ads', name: 'CRM ad leads (Facebook / Google)', group: 'Email', glyph: '📢',
    desc: 'CRM: Facebook / Instagram lead ads and Google Ads lead forms become CRM leads (switch "Ad leads" in CRM settings). Facebook: subscribe the Page to leadgen with the webhook address in CRM settings and a Page access token (leads_retrieval). Google Ads: lead form > webhook, the same address and the key below.',
    fields: [['Facebook Page access token', ''], ['Facebook App secret', ''], ['Webhook verify token (any text)', 'type any text'], ['Google Ads webhook key (any text)', 'type any text']], hints: ['Webhook verify token (any text)', 'Google Ads webhook key (any text)'] },
  // REAL (utils/callGateway.js): Exotel click-to-call. The agent's own phone rings first, then
  // the person is connected; the result (answered / no answer / duration / recording link)
  // comes back to /api/webhooks/call/exotel and lands in the call log.
  { id: 'telephony', name: 'Cloud Telephony / IVR', group: 'Calling', glyph: '📞',
    desc: 'Click-to-call through Exotel: your phone rings first, then the person is connected, and the result is logged. Needs an Exotel account with KYC and an ExoPhone (a virtual number). Without it, "Call now" uses the dialler of your own phone and you log how it went.',
    fields: [['Provider (Exotel)', 'Exotel'], ['Account SID', 'Exotel → Settings → API Settings'], ['API key', ''], ['API token', ''],
      ['Region (Mumbai or Singapore)', 'Mumbai'], ['Caller ID (your ExoPhone number)', '0XXXXXXXXXX'], ['Record calls (Yes or No)', 'No'],
      ['Call-result webhook secret (any text you choose)', 'type any text']] },
  // REAL (2026-11-24, founder: "ai calling kosam open ai api key connect cheyali"). The brain of AI phone calls (calling/brain.js) answers with OpenAI
  // when a key is saved here (utils/openaiCalling.js). Empty = the calls use the Claude channel (AI group) exactly as before. The key is encrypted at
  // rest, only this server calls OpenAI, and there is no fallback to an OPENAI_API_KEY in .env.
  { id: 'ai-calling-openai', name: 'AI Calling brain (OpenAI)', group: 'Calling', glyph: '\u{1F916}',
    desc: 'Lets AI phone calls think with OpenAI. Paste an OpenAI API key (platform.openai.com > API keys; the account needs credit). With a key saved, each answer a candidate gives is understood by OpenAI and the call replies in a natural way. The call flow, the honesty rules and the fixed script do not change, and if OpenAI is slow or fails the call simply goes on with the script. Leave it empty and AI calls follow the fixed script (the Claude channel in the AI group is kept for the AI Assistant and the AI Agent only). Press Test connection after saving.',
    fields: [['OpenAI API key', 'sk-...'], ['Model', 'gpt-4.1-mini']], hints: ['Model'] },
  { id: 'click-to-call', name: 'Click-to-Call Widget', group: 'Calling', glyph: '\u{1F4F2}',
    desc: 'Dial a candidate or client contact straight from any list or profile page.',
    fields: [['Agent extension prefix', ''], ['Default country code', '+91']] },
  { id: 'video', name: 'Video Interviews', group: 'Calling', glyph: '\u{1F3A5}',
    desc: 'Auto-create meeting links when an interview is scheduled.',
    fields: [['Provider (Meet / Zoom / Teams)', ''], ['Client ID', ''], ['Client secret', '']] },
  { id: 'calendar', name: 'Calendar Sync', group: 'Scheduling', glyph: '\u{1F4C5}',
    // B4 (2026-10-06): REAL for "Create meeting link" on an interview —
    // Google Calendar API (Meet) or Microsoft Graph (Teams). utils/meetingLinks.js
    // has the official doc links and the exact setup steps.
    desc: 'Create real Google Meet / Microsoft Teams links for interviews ("Create meeting link"). Google: Client ID, secret and a refresh token. Microsoft: Tenant ID, Client ID, secret and the organizer mailbox.',
    fields: [['Provider (Google / Outlook)', 'Google or Outlook'], ['Client ID', ''], ['Client secret', ''], ['Default calendar', 'primary'],
      ['Refresh token (Google)', 'Google only'], ['Tenant ID (Microsoft)', 'Microsoft only'], ['Organizer email (Microsoft)', 'Microsoft only, e.g. interviews@yourcompany.com']] },
  // REAL (2026-11-24, CRM wave E). Each salesperson joins THEIR OWN Google / Microsoft calendar from CRM > Follow-ups > Calendar (OAuth 2.0);
  // follow-ups go there and moves come back (crm/calendarSync.js). Off until an Admin turns on "Calendar sync" in CRM settings.
  { id: 'crm-calendar', name: 'CRM calendar sync (Google / Microsoft)', group: 'Scheduling', glyph: '\u{1F5D3}',
    desc: 'Lets each salesperson join their own Google Calendar or Outlook calendar to the CRM: follow-ups appear there, a meeting moved there moves in the CRM, and their other events show as busy in the CRM calendar. Google Cloud Console → APIs & Services → Credentials → OAuth client (Web), Calendar API on; Microsoft Entra → App registrations (Calendars.ReadWrite, User.Read, offline_access). Add the redirect address shown in CRM settings to the app. Nobody is invited and no mail is sent by the provider.',
    fields: [['Google Client ID', '....apps.googleusercontent.com'], ['Google Client secret', ''], ['Microsoft Client ID', 'Application (client) ID'], ['Microsoft Client secret', ''], ['Microsoft tenant (common = any)', 'common']] },
  // REAL (2026-11-24, CRM wave E). A Zoom meeting for a CRM Meeting follow-up (crm/workPlus.js): a Server-to-Server OAuth app in the Zoom App
  // Marketplace (scope meeting:write). Nobody is invited by Zoom; the link goes into the CRM invite.
  { id: 'zoom', name: 'Zoom (meetings from the CRM)', group: 'Calling', glyph: '\u{1F4F9}',
    desc: 'Makes a Zoom meeting for a CRM Meeting follow-up ("Create video meeting"). Zoom App Marketplace → Develop → Server-to-Server OAuth app → copy the Account ID, Client ID and Client secret; give it the meeting:write scope and activate it.',
    fields: [['Account ID', ''], ['Client ID', ''], ['Client secret', ''], ['Host email (empty = the app owner)', 'sales@yourcompany.com']] },
  { id: 'jobportal', name: 'TeamLink Job Portal', group: 'Job Boards', glyph: '\u{1F517}',
    desc: 'The candidate-facing TeamLink Job Portal — syncs candidates, applications, requirements and requirement status.',
    fields: [['Portal URL / origin', 'file:// or https://'], ['Bridge key', 'tl_job_portal_state_v1'], ['Sync frequency', 'On demand']] },
  { id: 'naukri', name: 'Naukri', group: 'Job Boards', glyph: '\u{1F50D}',
    // SAVE & POST (2026-10-05) — REAL connectors (utils/jobConnectors.js,
    // utils/jobBoards/*.js). The fields are exactly what each board's approved
    // route needs; each list lives with the connector that reads it.
    desc: 'Save & Post sends requirements to Naukri through Naukri\'s ATS integration "Amplify" (Zwayam). Naukri has no public API: buy the job-posting plan with Amplify from your Naukri account manager or amplify@zwayam.com; they give the API key, secret key and job endpoint.',
    fields: require('./jobBoards/partner').naukri.FIELDS }, // eslint-disable-line global-require
  { id: 'linkedin', name: 'LinkedIn Recruiter', group: 'Job Boards', glyph: '\u{1F517}',
    desc: 'Save & Post sends requirements through LinkedIn\'s Job Posting API (approved partners only; LinkedIn is not taking new API partners right now). Ask LinkedIn Talent Solutions for partner access, then enter the company page id, app Client ID / secret, poster email and API version.',
    fields: require('./jobBoards/linkedin').FIELDS }, // eslint-disable-line global-require
  { id: 'indeed', name: 'Indeed', group: 'Job Boards', glyph: '\u{1F4CC}',
    desc: 'Save & Post sends requirements through Indeed\'s Job Sync API. Needs an Indeed partner account: sign the Developer Agreement and apply at partners.indeed.com; the Client ID / secret are in the Indeed Partner Console.',
    fields: require('./jobBoards/indeed').FIELDS }, // eslint-disable-line global-require
  { id: 'shine', name: 'Shine', group: 'Job Boards', glyph: '✨',
    desc: 'Save & Post sends requirements to Shine once Shine gives you an ATS job-posting API account (no public API: ask your Shine employer sales / account manager). Enter the API key and job endpoint they give.',
    fields: require('./jobBoards/partner').shine.FIELDS }, // eslint-disable-line global-require
  { id: 'google-jobs', name: 'Google for Jobs', group: 'Job Boards', glyph: '\u{1F50E}',
    desc: 'Requirements are in our Google Jobs (JobPosting) data at once. With a Google Cloud service account (Indexing API on, added as Owner in Search Console) TeamLink tells Google about each requirement and confirms when Google shows it.',
    fields: require('./jobBoards/google').FIELDS }, // eslint-disable-line global-require
  { id: 'website', name: 'TeamLink Website', group: 'Job Boards', glyph: '\u{1F310}',
    desc: 'Publish openings to the careers page on tmlink.in.',
    fields: [['Careers page URL', ''], ['Publish token', '']] },
  { id: 'social', name: 'Social Media', group: 'Job Boards', glyph: '\u{1F4E3}',
    // 2026-10-30 (founder): Facebook is connected HERE once. The same Page is used for job posts (Postings > Facebook page) and is handed to
    // Omni-Channel (Green Start) by utils/greenStartIntegrations.js. Saving checks it with Facebook at once (read-only: nothing is posted).
    desc: 'Connect your Facebook Page once: job posts use it and Omni-Channel gets the same Page. (Job posting stays OFF until an Admin switches it on.)',
    // The easy way: type the Meta App ID + App secret, press "Connect with Facebook" (utils/facebookConnect.js): Facebook asks for the login itself and
    // fills the Page ID and token. The Page ID + token can also be typed by hand. A blank App secret uses the WhatsApp card's.
    fields: [['Facebook Page ID', 'Digits only, from Page > About'], ['Facebook Page access token', ''], ['Meta App ID', 'Meta for Developers > your app > Settings > Basic'], ['Meta App secret', ''],
      // only for an app on Facebook Login for Business (utils/facebookConnect.js CONFIG_LABEL)
      ['Meta login configuration ID', 'Only if Facebook says "Invalid Scopes"'],
      // Threads (2026-10-30): its own token (Threads API), handed to Omni-Channel; the profile name is what Threads said it belongs to
      ['Threads access token', ''], ['Threads profile', 'Filled in by itself']],
    hints: ['Facebook Page ID', 'Meta App ID', 'Meta login configuration ID'] },
  { id: 'storage', name: 'Document Storage', group: 'Storage', glyph: '\u{1F5C2}️',
    desc: 'Where resumes, offer letters and employee documents are stored.',
    fields: [['Provider (S3 / Drive)', ''], ['Bucket / folder', ''], ['Access key', ''], ['Secret key', '']] },
  // AADHAAR eSIGN. Only a licensed ASP/ESP may perform one — eMudhra, NSDL,
  // Digio, SignDesk, Leegality. Until this is filled in, the agreement flow
  // completes on a mobile OTP and SAYS SO on the record rather than claiming an
  // Aadhaar eSign that never happened (utils/agreementSigning.js).
  //
  // The same connection signs both sides of a client agreement and an
  // employee's documents, so the fields are the account's, not one document's.
  // Endpoint carries the sandbox or production URL, because getting those two
  // the wrong way round is the usual way a first eSign goes missing.
  // 2026-10-05: REAL for eMudhra — the emSigner SIGNER GATEWAY (no ASP
  // registration needed), see utils/emudhra.js for the official doc links.
  // The client's 4th signing choice on the agreement link appears only when
  // these are filled; Test checks the setup and never calls eMudhra.
  { id: 'esign', name: 'eMudhra eSign (Aadhaar)', group: 'Compliance', glyph: '\u{1F58A}️',
    desc: 'Aadhaar eSign for client agreements through the eMudhra emSigner Signer Gateway. '
      + 'Needs a Signer Gateway subscription from eMudhra (support@emsigner.com).',
    fields: [
      ['Environment', 'Sandbox'],
      ['Gateway URL', 'https://testgateway.emsigner.com/eMsecure/V3_0/Index'],
      ['Status / download API base URL', 'https://testgateway.emsigner.com/api'],
      ['Auth token', ''],
      ['eMudhra public certificate (PEM)', '-----BEGIN CERTIFICATE----- …'],
      ['POST field names (Parameter 1,2,3)', 'Parameter1,Parameter2,Parameter3'],
    ] },
  { id: 'tally', name: 'Tally / Accounting', group: 'Finance', glyph: '\u{1F4D2}',
    desc: 'Push invoices and payments into the accounting ledger.',
    fields: [['Company name in Tally', ''], ['Connector URL', ''], ['Sync frequency', 'Daily']] },
  // REAL (2026-11-30, utils/gstLookup.js): GSTIN -> the official name on the client form. Cashfree Secure ID > GSTIN verification.
  { id: 'gst-lookup', name: 'GST lookup', group: 'Finance', glyph: '\u{1F9FE}',
    desc: 'Type a client GSTIN and TeamLink fills the official (legal) name, trade name and registered address from GST. Uses Cashfree Secure ID (GSTIN verification): merchant.cashfree.com > Secure ID > Developers > API keys. Each number is looked up once and kept for 30 days.',
    fields: [['Provider', 'Cashfree'], ['Client ID', ''], ['Client secret', ''], ['Environment', 'Production']],
    hints: ['Provider', 'Environment'] },
  { id: 'payments', name: 'Payment Gateway', group: 'Finance', glyph: '\u{1F3E6}',
    desc: 'Collect client invoice payments online and auto-reconcile receipts.',
    fields: [['Provider', ''], ['Key ID', ''], ['Key secret', ''], ['Webhook secret', '']] },
  { id: 'biometric', name: 'Biometric / Attendance Device', group: 'Workforce', glyph: '\u{1F590}️',
    desc: 'eSSL device pushing punches to TeamLink over ADMS / iClock — every punch lands in HRMS attendance.',
    // REAL (routes/iclock.js). Save & Connect stores the device in the
    // BiometricDevice table; the connection status comes from its heartbeats.
    fields: [['Vendor', 'eSSL X2008 (ADMS/iClock)'], ['Serial', 'NFZ8250204996'],
      ['Endpoint', 'http://72.61.233.104:8080/iclock'], ['Status', 'Active']] },
  { id: 'webhooks', name: 'Webhooks', group: 'Developer', glyph: '\u{1FA9D}',
    // REAL (2026-11-18, utils/webhooks.js): signed POSTs with retries; public https addresses only
    desc: 'Tell your own systems when something happens: candidate.created, application.stage_changed, candidate.joined, requirement.status_changed, invoice.created (or * for all). Each POST is signed: X-TeamLink-Signature = sha256 HMAC of the body with the signing secret. Failed deliveries are retried after 1, 5, 15 and 60 minutes. No phone, e-mail or salary is sent.',
    fields: [['Endpoint URL', 'https://your-system.example.com/teamlink'], ['Signing secret', ''], ['Events (comma separated)', 'candidate.joined, application.stage_changed']],
    hints: ['Endpoint URL', 'Events (comma separated)'] },
  // REAL (CRM wave A, 2026-11-24, crm/connect.js): CRM events (deal won, new lead ...) posted to a channel. The URL is the secret (encrypted);
  // which events go is picked in CRM > Dashboard > Automation > Slack & Teams, and nothing is posted until an Admin turns that on.
  { id: 'slack', name: 'Slack', group: 'Messaging', glyph: '\u{1F4AC}',
    desc: 'CRM events (deal won, new lead ...) posted to a Slack channel. Slack: api.slack.com/apps > Create app > Incoming Webhooks > Add to a channel > copy the URL here. Pick the events in CRM > Dashboard > Automation.',
    fields: [['Incoming webhook URL (secret)', 'https://hooks.slack.com/services/...'], ['Channel name (shown only)', '#sales']],
    hints: ['Channel name (shown only)'] },
  { id: 'teams', name: 'Microsoft Teams', group: 'Messaging', glyph: '\u{1F465}',
    desc: 'CRM events posted to a Teams channel. Teams: the channel > Workflows > "Post to a channel when a webhook request is received" (or Connectors > Incoming Webhook) > copy the URL here. Pick the events in CRM > Dashboard > Automation.',
    fields: [['Incoming webhook URL (secret)', 'https://....webhook.office.com/... or a Workflows URL'], ['Channel name (shown only)', 'Sales']],
    hints: ['Channel name (shown only)'] },
  { id: 'api', name: 'REST API Access', group: 'Developer', glyph: '\u{1F511}',
    desc: 'Issue API keys for external systems to read and write platform data.',
    fields: [['Key label', ''], ['Allowed IP range', ''], ['Scope (read / write)', 'read']] },
  // REAL. The Anthropic key for the AI Assistant / Agent when the server runs
  // with AI_PROVIDER=claude (the default provider is the local Ollama model —
  // see utils/ai.js), and for the weekly-idea screener (utils/ideaAi.js). The
  // key stays on the server: it is encrypted at rest and is never included in
  // any response. The Agent never acts without the user pressing Confirm, and
  // then only through the app's own routes.
  // REAL (ATS-100 B9.5). Cloudflare Turnstile on the public careers apply
  // form (utils/botProtection.js). Until a Site key + Secret key are saved
  // the apply keeps its honeypot + rate limit and is never blocked.
  // Setup: dash.cloudflare.com → Turnstile → Add site → copy Site key +
  // Secret key here → Connect. The secret is encrypted at rest.
  { id: 'turnstile', name: 'Bot protection (Cloudflare Turnstile)', group: 'Developer', glyph: '\u{1F6E1}️',
    desc: 'Stops bots on the public careers apply form. Free Cloudflare account: Turnstile → Add site → paste the Site key and Secret key here. Not configured = honeypot + rate limit only, applies never blocked.',
    fields: [['Site key', '0x4AAAAAAA…'], ['Secret key', '']] },
  { id: 'ai-claude', name: 'AI Assistant (Anthropic Claude)', group: 'AI', glyph: '\u{1F916}',
    desc: 'Claude for the AI Assistant (Ask), the AI Agent (Do), the Omni-Channel WhatsApp AI bot and the brain of AI phone calls (Telugu, Hindi and Indian English) — and nothing else — the Assistant and the Agent always inside the asking user’s permissions and scope. The AI meeting, the weekly-idea screener, bill reading and the job portal do not use this key. Whenever Claude cannot answer (no credits left, a weekly token limit used up, an error, too slow), the backup answers instead: the local model (Ollama) for the Assistant and the Agent; for the Omni bot the free fast AI first, then the local model; on a phone call the fixed call script goes on (and OpenAI answers first, if a key is saved in Integrations > AI Calling). How much Claude was used (calls, tokens, estimated cost) is on the "Claude usage" button of this card (AI governance & automation > AI calls), and split by AI calls, the Omni bot and each person in Administration > Integrations > AI Calling > "Claude use". The three weekly token limits count input + output tokens from Monday 00:00 to Sunday night (Indian time) and start again every Monday; 0 = no limit. "AI Calling model" is the model for phone calls (empty = claude-haiku-5-5, the fastest). The bill-reading fields below are not used while Claude is reserved.',
    fields: [['Anthropic API key', 'sk-ant-...'], ['Model', 'claude-opus-5'],
      ['Max answer tokens', '1500'], ['Questions per user per hour', '30'],
      ['Omni bot model', 'claude-sonnet-5-5'], ['AI Calling model', 'claude-haiku-5-5'], ['Weekly token limit (all Claude use)', '0'], ['Weekly token limit (Omni bot)', '0'], ['Weekly token limit (AI Calling)', '0'],
      ['Bill reading model', 'claude-opus-5-5'], ['Bill reads per vendor per day', '30']] },
  // REAL (2026-11-18). FREE, FAST answers for the CRM Agent, the CRM Meeting Agent and the BDE Agent (utils/fastAi.js). Tried in this
  // order: Groq, Gemini, OpenRouter, then the app's own AI (Ollama / Claude). Only one key is needed; the others are backups.
  { id: 'ai-fast', name: 'Fast AI (free · Groq / Gemini / OpenRouter)', group: 'AI', glyph: '⚡',
    desc: 'Quick, free answers for the CRM Agent, the CRM Meeting Agent and the BDE Agent. One free key is enough: Groq is the fastest (console.groq.com → API Keys, no card). Gemini (aistudio.google.com → Get API key) and OpenRouter (openrouter.ai → Keys) are backups used when the first one is busy. Keys are encrypted and only the server uses them. The agents answer only from TeamLink data the asking person may see.',
    fields: [['Groq API key', 'gsk_...'], ['Groq model', 'llama-3.3-70b-versatile'],
      ['Gemini API key', 'AIza...'], ['Gemini model', 'gemini-2.5-flash'],
      ['OpenRouter API key', 'sk-or-...'], ['OpenRouter model', 'meta-llama/llama-3.3-70b-instruct:free']],
    hints: ['Groq model', 'Gemini model', 'OpenRouter model'] },
  // REAL (2026-11-13). Google Gemini for Omni-Channel > AI Marketing > AI Images (marketing/images.js). The key is encrypted at rest and only
  // the server calls Google. Test connection reads the model's details (free); a picture is made only when a person presses Create.
  // Get a key: aistudio.google.com > Get API key. Picture models need billing switched on in Google AI Studio.
  { id: 'ai-gemini', name: 'AI Images (Google Gemini)', group: 'AI', glyph: '\u{1F5BC}️',
    desc: 'Makes marketing pictures for AI Marketing > AI Images in your brand colours, with your logo when the model allows it, and (with the same key) real-motion video clips with Google Veo in AI Video. Every picture and clip needs approval before it is used. Key from aistudio.google.com. Pictures and video need billing on in Google AI Studio; video is billed by the second, so AI clips stay OFF until "Clips per person per day" is set above 0 (free real clips: see the Pexels card).',
    fields: [['Gemini API key', 'AIza...'], ['Image model', 'gemini-2.5-flash-image'], ['Pictures per person per day', '20'],
      ['Video model', 'veo-3.1-fast-generate-preview'], ['Clips per person per day', '0'], ['Video cost per second in US$ (for the estimate)', '0.12']],
    hints: ['Image model', 'Pictures per person per day', 'Video model', 'Clips per person per day', 'Video cost per second in US$ (for the estimate)'] },
  // REAL (2026-11-14). Free real stock footage for AI Marketing > AI Video (marketing/stockclips.js). Free key: pexels.com/api. Test searches one word (free).
  // Pixabay is the one to use (Pexels paused NEW keys in Nov 2026). Free account on pixabay.com; the key is shown on pixabay.com/api/docs once logged in.
  { id: 'stock-pixabay', name: 'Stock video clips (Pixabay · free)', group: 'AI', glyph: '\u{1F39E}️',
    desc: 'Free real-motion video clips (people, offices, hospitals, cities) for AI Marketing > AI Video > "Free stock clips". Make a free account on pixabay.com, open pixabay.com/api/docs while logged in, copy your API key and paste it here. No card needed. Every clip is saved as a draft with its author credited and needs approval before it is used.',
    fields: [['Pixabay API key', ''], ['Clips per person per day', '30']],
    hints: ['Clips per person per day'] },
  // REAL (2026-11-24). Google PageSpeed Insights (it runs Lighthouse, open source) for AI Marketing > SEO & visibility > Website check (marketing/pagespeed.js).
  // The tool also works WITHOUT a key at low volume; Google's shared allowance is often used up, so a free key makes it dependable. Test runs one small public page.
  { id: 'google-pagespeed', name: 'Website speed (Google PageSpeed · free)', group: 'AI', glyph: '\u{23F1}️',
    desc: 'Measures a client\'s website on a phone and on a desktop (speed, accessibility, best practices, SEO) for AI Marketing > SEO & visibility > Website check, with Google\'s free PageSpeed Insights. It works without a key at low volume. If Google says its free allowance is used up, add a free key: Google Cloud Console > APIs & Services > enable "PageSpeed Insights API" > Credentials > Create API key (no card needed), and paste it here.',
    fields: [['PageSpeed API key', '']],
    hints: [] },
  // REAL (2026-11-25). Google Search Console and Google Analytics 4 (read-only, free APIs) for AI Marketing > SEO assistant (marketing/googleAuth.js, seoGoogle.js), with a Google Cloud SERVICE ACCOUNT:
  // the JSON key is pasted here once (encrypted, never shown again); each client adds the service account's EMAIL as a user of its Search Console property and its GA4 property. Test signs in and lists the properties.
  { id: 'google-seo', name: 'Search Console and Analytics (Google · free)', group: 'AI', glyph: '\u{1F4C8}',
    desc: 'Real search numbers for AI Marketing > SEO assistant: the queries people used, clicks, impressions and positions from Google Search Console, and visitors from Google Analytics 4. Read-only and free, no card needed. One-time setup: (1) Google Cloud Console > create a project > APIs & Services > Library > enable "Google Search Console API" and "Google Analytics Data API"; (2) IAM & Admin > Service accounts > Create service account (no roles needed) > Keys > Add key > Create new key > JSON, and paste the whole file below; (3) press Test connection: it shows the email of the service account. For each client: ask them to add that email as a user of their Search Console property (Settings > Users and permissions, Restricted is enough) and of their Analytics property (Admin > Property access management, Viewer). The key is stored encrypted and never shown again.',
    fields: [['Service account credentials (JSON key)', '']],
    hints: [] },
  { id: 'stock-pexels', name: 'Stock video clips (Pexels · free)', group: 'AI', glyph: '\u{1F39E}️',
    desc: 'The same free stock clips from Pexels, for anyone who already has a Pexels key (pexels.com/api). Pexels has paused NEW keys, so use the Pixabay card above if you do not have one, and do NOT paste a Pixabay key here. If both are filled in, Pixabay is used first.',
    fields: [['Pexels API key', ''], ['Clips per person per day', '30']],
    hints: ['Clips per person per day'] },
  // REAL (2026-11-13). Cloudflare Workers AI for AI Marketing > AI Images, on Cloudflare's FREE daily allowance (no card). When both picture
  // cards are set, this one is used (marketing/images.js). Test connection checks the token and the account (free). Get it: dash.cloudflare.com >
  // the account ID is on the right of the account home; My Profile > API Tokens > Create Token > "Workers AI" template.
  { id: 'ai-cloudflare', name: 'AI Images (Cloudflare Workers AI · free)', group: 'AI', glyph: '\u{2601}️',
    desc: 'Free AI pictures for AI Marketing > AI Images from Cloudflare Workers AI (FLUX), inside Cloudflare\'s free daily allowance: no card needed. Used instead of Google Gemini when both are set. Account ID from the Cloudflare dashboard; token from My Profile > API Tokens > "Workers AI" template.',
    fields: [['Cloudflare account ID', '32 letters and numbers'], ['Workers AI API token', ''], ['Image model', '@cf/black-forest-labs/flux-1-schnell'], ['Pictures per person per day', '20']],
    hints: ['Cloudflare account ID', 'Image model', 'Pictures per person per day'] },
  // AI Marketing (Omni-Channel / Green Start). FIELDS ONLY for now: the values are stored here (secrets encrypted at rest, never returned
  // to the browser) so TeamLink is the one place they are typed. Green Start's AI Marketing reads ANTHROPIC_API_KEY / OPENAI_API_KEY from
  // its own server settings today; handing these values over is a separate step (utils/greenStartIntegrations.js), so this card is not
  // in LIVE_CHANNELS and says so.
  { id: 'ai-marketing', name: 'AI Marketing (Omni-Channel)', group: 'AI', glyph: '\u{1F4E3}',
    desc: 'Settings for the AI Marketing module inside Omni-Channel: the AI keys and models, the brand voice and the channels and limits for generated campaigns. Typed once here; keys are encrypted and never shown again. Hand-over to Omni-Channel is not switched on yet.',
    fields: [['Anthropic API key (text)', 'sk-ant-...'], ['Text model', 'claude-opus-5'],
      ['OpenAI API key (images, voice, video)', 'sk-...'], ['Image model', 'gpt-image-2'],
      ['Brand name', 'e.g. TeamLink'], ['Brand tone', 'e.g. professional, friendly'], ['Default language', 'en'],
      ['Default channels (comma separated)', 'whatsapp, email, sms, facebook'],
      ['Approval needed before sending (Yes or No)', 'Yes'], ['Monthly AI generation limit', '500']],
    hints: ['Text model', 'Image model', 'Brand name', 'Brand tone', 'Default language', 'Default channels (comma separated)',
      'Approval needed before sending (Yes or No)', 'Monthly AI generation limit'] },
];

const INTEGRATION_GROUPS = ['Messaging', 'Email', 'AI', 'Calling', 'Scheduling', 'Job Boards', 'Storage', 'Finance', 'Workforce', 'Developer'];

// Channels this app really talks to. Everything else on the Integrations
// screen is still Demo / Simulated and keeps saying so.
const LIVE_CHANNELS = ['crm-calendar', 'zoom', 'social', 'email', 'email-inbox', 'crm-gmail', 'crm-outlook', 'crm-ads', 'ai-claude', 'ai-fast', 'ai-calling-openai', 'webhooks', 'slack', 'teams','ai-gemini', 'ai-cloudflare', 'stock-pixabay', 'stock-pexels', 'google-pagespeed', 'google-seo', 'biometric', 'jobportal', 'sms', 'whatsapp', 'sms-android', 'whatsapp-qr', 'telephony', 'naukri', 'indeed', 'shine', 'linkedin', 'google-jobs', 'turnstile'];
// CRM wave C (2026-11-24): the CRM's outside keys - lead ads, India portals, company data, DND check (crm/plus/channels.js)
INTEGRATION_CATALOG.push(...require('../crm/plus/channels').CHANNELS); // eslint-disable-line global-require
LIVE_CHANNELS.push(...require('../crm/plus/channels').LIVE); // eslint-disable-line global-require
// ATS wave 2 X (2026-11-25): the VMS connector and the contract-billing accounting push (utils/staffingX/channels.js)
INTEGRATION_CATALOG.push(...require('./staffingX/channels').CHANNELS); // eslint-disable-line global-require
LIVE_CHANNELS.push(...require('./staffingX/channels').LIVE); // eslint-disable-line global-require
// ATS wave 2 builder Y (2026-11-25): meeting bot, Naukri Resdex, foundit, LinkedIn RSC, people & company data (utils/atsY/catalog.js)
INTEGRATION_CATALOG.push(...require('./atsY/catalog').CATALOG); // eslint-disable-line global-require
LIVE_CHANNELS.push(...require('./atsY/catalog').CATALOG.map((c) => c.id)); // eslint-disable-line global-require
// ATS wave 2 Z (2026-11-25): the ATS's outside keys - Google Workspace / Microsoft 365, background-check and assessment vendors (utils/atsPlus/channelsZ.js)
INTEGRATION_CATALOG.push(...require('./atsPlus/channelsZ').CHANNELS); // eslint-disable-line global-require
LIVE_CHANNELS.push(...require('./atsPlus/channelsZ').LIVE); // eslint-disable-line global-require
INTEGRATION_GROUPS.push(...require('./atsPlus/channelsZ').GROUPS.filter((g) => !INTEGRATION_GROUPS.includes(g))); // eslint-disable-line global-require
// The job boards Save & Post really posts to (utils/jobConnectors.js).
const JOB_BOARD_CHANNELS = ['naukri', 'indeed', 'shine', 'linkedin', 'google-jobs'];

const INTEGRATION_STATES = ['Not Connected', 'Connected', 'Expired', 'Reconnect Required'];

// Which entities a channel reports on a Sync Now run.
const SYNC_ENTITIES = {
  jobportal: ['Candidates', 'Applications', 'Requirements', 'Requirement Status'],
};

// The approval & escalation chain the Organization Structure screen seeds with.
const ORG_STRUCTURE_DEFAULT = [
  { name: 'Super Admin', description: 'Company-wide (all branches, all departments)', system: true, paused: false, approveDays: null },
  { name: 'HR Admin', description: 'Company-wide (all branches, all departments)', system: false, paused: false, approveDays: null },
  { name: 'Manager', description: 'All departments, company-wide', system: false, paused: false, approveDays: null },
  { name: 'Assistant Manager', description: 'All departments, company-wide (supporting role)', system: false, paused: false, approveDays: null },
  { name: 'Senior Team Lead (STL)', description: 'Team-A & Team-B (Educational), plus Medical & Manufacturing', system: false, paused: false, approveDays: null },
  { name: 'Team Lead (TL)', description: 'Single team (direct reports only)', system: false, paused: false, approveDays: 2 },
  { name: 'Employee (Self-Service)', description: 'Own record only', system: false, paused: false, approveDays: null },
  { name: 'Accountant', description: 'Payrolls and expenses only', system: false, paused: false, approveDays: null },
];

// Company Setup -> Employment Policies, each rendered with an Active chip.
const COMPANY_POLICIES = [
  'Leave Policy', 'WFH / Hybrid Policy', 'Recruiter Incentive Policy',
  'Client Agreement Template', 'Data Privacy Policy',
];

const COMPANY_DEFAULTS = {
  name: 'TeamLink Consultants OPC Pvt. Ltd.',
  email: 'info@tmlink.in',
  phone: '+91 90000 00000',
  hq: 'Hyderabad, Telangana',
  address: 'TeamLink Consultants, Hyderabad, Telangana, India',
};

// Add Employee modal option lists (prototype lines 2847-2852).
const EMP_TYPES = ['Full Time', 'Part Time', 'Contract', 'Intern', 'Consultant'];
const EMP_STATUSES = ['Active', 'Probation', 'Notice Period', 'Inactive', 'Suspended'];
const EMP_GENDERS = ['—', 'Female', 'Male', 'Other', 'Prefer not to say'];
// The Employee Management status filter (prototype line 9778) — a shorter list
// than the create form's, exactly as in the prototype.
const EMP_MGMT_STATUS_FILTER = ['Active', 'Notice Period', 'Relieved', 'Inactive'];

// EXOTEL AI CALLING (2026-10-22): a HIDDEN channel. It is not in the catalogue list above (the generic Connections list must not
// show a second Exotel card); it has its own Administration > Integrations > "AI Calling" tab (routes/aiCalling.js, calling/*).
// It exists here only so utils/integrationStore.js can store its secrets encrypted, like every other channel.
const AI_CALLING_CHANNEL = {
  id: 'exotel-ai', name: 'Exotel AI Calling', group: 'Calling', glyph: '\u{1F916}', hidden: true,
  desc: 'AI recruitment assistant calls through Exotel (screening, shortlist notices, interview notices and reminders).',
  fields: require('../calling/exotelConfig').FIELD_LIST, // eslint-disable-line global-require
};

function integrationById(id) {
  if (id === AI_CALLING_CHANNEL.id) return AI_CALLING_CHANNEL;
  return INTEGRATION_CATALOG.find((c) => c.id === id) || null;
}

module.exports = {
  INTEGRATION_CATALOG,
  INTEGRATION_GROUPS,
  LIVE_CHANNELS,
  JOB_BOARD_CHANNELS,
  INTEGRATION_STATES,
  SYNC_ENTITIES,
  ORG_STRUCTURE_DEFAULT,
  COMPANY_POLICIES,
  COMPANY_DEFAULTS,
  EMP_TYPES,
  EMP_STATUSES,
  EMP_GENDERS,
  EMP_MGMT_STATUS_FILTER,
  integrationById,
  WA_FIELDS,
  SMS_FIELDS,
  SMS_PROVIDER_CHOICES,
  ANDROID_FIELDS,
  QR_FIELDS,
};
