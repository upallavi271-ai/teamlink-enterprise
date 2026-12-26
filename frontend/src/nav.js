// ---------------------------------------------------------------------------
// The navigation tree, in one place.
//
// HRMS, Accounts, Reports and Administration keep the prototype's flat
// grouping. ATS is two levels deep — module, then the tabs inside it —
// because the ATS is where the work happens and a flat list of twenty entries
// is not navigable:
//
//   ATS
//     Dashboard
//     Clients & Requirements   -> Clients / Requirements / Agreements /
//                                 Job Portal / Integrations
//     Candidates & Pipeline    -> All Candidates / Pipeline /
//                                 Screening / Follow-ups / Hold /
//                                 Rejected / Selected
//     Recruiter & BDE          -> Recruiters / BDEs / Assignments /
//                                 Workload / Pending Actions
//     Interviews & Joining     -> Interview Calendar / Interview Feedback /
//                                 Offers / Joining / Internal Hiring
//     Reports
//
// Hold, Rejected and Selected are VIEWS of the candidate list, not modules of
// their own, so they are query-string links into it. The separate top-level
// "Clients" and "Jobs / Requirements" entries are gone: they are tabs of
// Clients & Requirements now.
//
// Every entry names the (module, feature, action) it needs and is rendered
// only when the permission engine says the signed-in user may have it. This is
// the same matrix the API enforces (backend/src/utils/permissions.js) — the
// nav is not a second permission system, and hiding an item is never the
// control; the API still refuses the request.
// ---------------------------------------------------------------------------
import BRAND from './brand.js'; // NISH (IT staffing) only tabs
import { can, canModule, productRole } from './permissions';

export const SECTION_LABEL = {
  dashboard: 'Dashboard', hrms: 'HRMS', ats: 'ATS',
  accounts: 'Accounts', admin: 'Administration', reports: 'Reports', omni: 'Omni-Channel', crm: 'CRM',
};

// ---------------------------------------------------------------------------
// EXTERNAL LOGINS NEVER SEE AN INTERNAL PRODUCT NAME.
//
// A Client and a Candidate are outside this company. "HRMS" is our own word
// for our own staff records and it must not appear on any surface they can
// reach — not in the sidebar, not in the topbar, not in a breadcrumb. Neither
// role is granted the hrms module, so in practice these labels never render
// for them; this mapping is what makes that true by construction rather than
// by luck, so a future grant cannot leak the word.
//
// Every place that prints a section label goes through sectionLabel() below.
// ---------------------------------------------------------------------------
export const EXTERNAL_ROLES = ['CLIENT', 'CANDIDATE'];

export function isExternalUser(user) {
  return EXTERNAL_ROLES.includes(user?.role) || EXTERNAL_ROLES.includes(user?.atsRole);
}

// THE "SOCIAL POSTS" CLIENT LOGIN (2026-11-25, the phone app's client login): a CLIENT whose ONLY tick is CREATIVE (Client 360 > Portal access > "Social posts").
// It sees TeamLink's posts for its own company to approve or reject, the approved / posted ones, and its social accounts (read only), and nothing else.
// A client with other ticks keeps My Portal exactly as before.
export function isPostsOnlyClient(user) {
  const caps = user && user.portalCaps;
  return !!user && !!user.clientId && (user.role === 'CLIENT' || user.atsRole === 'CLIENT') && Array.isArray(caps) && caps.length === 1 && caps[0] === 'CREATIVE';
}

const EXTERNAL_SECTION_LABEL = {
  dashboard: 'Dashboard',
  hrms: 'My Workspace',
  ats: 'Recruitment',
  accounts: 'Billing',
  admin: 'Settings',
  reports: 'Reports',
  posts: 'Social posts',
};

export function sectionLabel(section, user) {
  if (isExternalUser(user)) return EXTERNAL_SECTION_LABEL[section] || SECTION_LABEL[section] || 'Dashboard';
  return SECTION_LABEL[section] || 'Dashboard';
}

// ---------------------------------------------------------------------------
// May this login RENDER this URL at all?
//
// The routes in App.jsx are not individually permission-guarded: any signed-in
// user who types a path gets the screen's chrome, and only the data behind it
// is refused by the API. For a member of staff that is harmless. For a Client
// or a Candidate it is not — typing /hrms or /employees printed internal
// vocabulary ("HRMS Dashboard", "HRMS Role") at somebody outside the company.
//
// So this narrows EXTERNAL logins only, and nothing else: an internal login's
// behaviour is unchanged. An external login may render the sections whose
// product they actually hold, plus their own Notifications and Profile.
// ---------------------------------------------------------------------------
const ALWAYS_OPEN_PATHS = ['/admin/notifications', '/admin/profile'];

export function mayRenderSection(user, pathname) {
  if (!isExternalUser(user)) return true;
  if (ALWAYS_OPEN_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return true;
  const products = user?.products || {};
  switch (sectionOf(pathname, user)) {
    case 'hrms': return !!products.hrms;
    case 'accounts': return !!products.accounts;
    case 'ats': return !!products.ats;
    // Administration proper — Users, Role Catalog, Employee Management and the
    // rest — is never an outsider's screen.
    case 'admin': return false;
    case 'crm': return false; // the CRM is a staff module
    default: return true;
  }
}

// leaf: { icon, to, label, perms: [[module, feature, action], ...], product }
// A leaf with several perms needs all of them.
// `unless` is the mirror of `perms`: an entry carrying it is hidden from a
// login that HAS those permissions. One entry needs it — HRMS -> Employees,
// which exists for the leads who do not reach Administration.
//
// THE ICONS (§19) ARE DECORATION AND NOTHING ELSE.
//
// One emoji per entry, the user's own mapping, rendered by Shell.jsx in a
// fixed-width column so every label still starts on the same vertical line.
// Where this app has an entry their list does not name — Performance &
// Development, Departments & Teams, the three report screens, the public Job
// Portal link — the icon is picked from the same visual family, and a report
// of a product carries that product's own icon.
//
// No icon takes part in a permission decision. `perms` is untouched by the
// icon pass: which entries exist, and who may see them, is unchanged.
const leaf = (icon, to, label, perms, product, unless) => ({
  icon, to, label, perms, product, unless,
});

// The group headings, and the standalone Dashboard entry above them.
export const SECTION_ICON = {
  dashboard: '🏠', hrms: '👥', ats: '🎯',
  accounts: '💰', reports: '📊', admin: '⚙️', crm: '🤝', posts: '📣',
};

// The "Social posts" client login's screens (isPostsOnlyClient, below). No permission list: the server decides what the login may read (routes/portalPosts.js).
export const POSTS_ITEMS = [
  { ...leaf('📊', '/client-home', 'Dashboard', null), when: (u) => isPostsOnlyClient(u) },
  { ...leaf('📝', '/client-posts', 'Posts to approve', null), when: (u) => isPostsOnlyClient(u) },
  { ...leaf('✅', '/client-posts?tab=done', 'Answered', null), when: (u) => isPostsOnlyClient(u) },
  { ...leaf('✏️', '/client-ask', 'Ask for a post', null), when: (u) => isPostsOnlyClient(u) },
  { ...leaf('🎨', '/client-brand', 'Brand kit', null), when: (u) => isPostsOnlyClient(u) }, // the client's logo + colours, used by every new request (2026-12-08) // the client asks for a new post: it lands in AI Marketing > Client projects (2026-12-08)
  { ...leaf('📣', '/client-accounts', 'My social accounts', null), when: (u) => isPostsOnlyClient(u) },
  { ...leaf('📨', '/client-leads', 'My enquiries', null), when: (u) => isPostsOnlyClient(u) },
  { ...leaf('📄', '/client-reports', 'Reports', null), when: (u) => isPostsOnlyClient(u) }, // the monthly reports the team shared (2026-12-08)
  { ...leaf('💳', '/client-plan', 'My plan', null), when: (u) => isPostsOnlyClient(u) }, // plans, the free week, paying online (2026-12-08)
  { ...leaf('🗑️', '/client-delete', 'Delete my account', null), when: (u) => isPostsOnlyClient(u) }, // asks TeamLink to delete this login and its data; Google Play wants it inside the app (2026-12-26)
  { ...leaf('🔒', '/privacy/social-posts', 'Privacy', null), when: (u) => isPostsOnlyClient(u) }, // the app's privacy policy, which Google Play wants inside the app too (2026-12-08)
];

export const HRMS_ITEMS = [
  leaf('📊', '/hrms', 'HRMS Dashboard', [['hrms', 'HRMS Dashboard', 'view']]),
  // THE EMPLOYEE'S OWN RECORD — their complete employee form and documents
  // (pages/hrms/MyProfile.jsx). It was reachable only from banners and the
  // dashboard button, so an employee with nothing pending had no way back to
  // it. Every HRMS login is somebody's employee record, so it needs no
  // permission beyond holding HRMS; the API resolves the record from the
  // login and never from a parameter. Super Admin / Admin logins are service
  // accounts with no employee record behind them, so `unless` keeps a
  // dead-end entry out of their sidebar (Administration -> Profile still
  // links here for the rare admin who does have one).
  leaf('🪪', '/my-profile', 'My Employee Profile', null, 'hrms', [['administration', 'Users', 'view']]),
  // "Employees in assigned department" / "Team employees" (§15). The SAME
  // screen and the SAME scoped endpoint as Administration -> Employee
  // Management; only the entry point differs, and `unless` keeps Super Admin
  // and Admin from seeing it listed twice (they get the Administration one).
  leaf('👤', '/employees', 'Employees', [['hrms', 'Employee Management', 'view']], null,
    [['administration', 'Users', 'view']]),
  // Positions & Seat History moved to Administration -> Positions & Seat History
  // (/admin/positions?tab=history); /hrms/seat-history redirects there.
  leaf('🕐', '/attendance', 'Attendance & Time', [['hrms', 'Attendance & Time', 'view']]),
  leaf('🏖️', '/leave', 'Leave & Holidays', [['hrms', 'Leave & Holidays', 'view']]),
  leaf('💵', '/payroll', 'Payroll & Compensation', [['hrms', 'Payroll & Compensation', 'view']]),
  leaf('📈', '/performance', 'Performance & Development', [['hrms', 'Performance & Development', 'view']]),
  leaf('🛎️', '/employee-services', 'Employee Services', [['hrms', 'Employee Services', 'view']]),
  // EMPLOYEE MONITORING (2026-11-04): office PC use in work hours. HR / Admin see everyone (Overview, Reports, Devices,
  // Settings ...); every employee sees My activity - their own data and the notice they accepted. The server decides.
  leaf('🖥️', '/monitoring', 'Employee Monitoring', [['hrms', 'Attendance & Time', 'view']]),
];

// ATS LAYOUT v3 (user, 2026-10-03) — EXACTLY FIVE ATS ENTRIES:
//
//   Dashboard · Clients & Requirements · Candidates & Pipeline ·
//   Interview Calendar · Reports & Team
//
// Two of them are MODULES WITH TABS (drawn above the page by Shell.jsx,
// components/ModuleTabs.jsx — same pattern as InterviewTabs / SetupTabs):
//   Clients & Requirements  Clients | Requirements       (/clients, /requirements)
//   Reports & Team          Reports | Team | Settings     (/reports/ats or
//                           /reports/my-results, /ats/team, /ats/settings)
// Each tab keeps its own route and its own view permission; the module entry
// is shown when the login may open at least one tab, and it opens the first
// one it may. The entry stays lit on every tab and on the detail pages
// (/clients/:id, /requirements/:id). Every old address still works.
//
// Still no Job Portal / Internal Hiring / Agreements / Offers entries — they
// are tabs, filters or views INSIDE these five (see the history in
// UNLISTED_ATS_VIEWS). Clients is visible to SA / Admin / Manager / BDE / TL /
// Accounts only (Client List view); a recruiter's module shows Requirements
// alone and is called "My Requirements".
export const CLIENTS_REQ_TABS = [
  leaf('🏢', '/clients', 'Clients', [['clients', 'Client List', 'view']]),
  leaf('💼', '/requirements', 'Requirements', [['requirements', 'Requirement List', 'view']]),
  // Agreements list: a tab here, not a second tab strip (ClientsTabs retired 2026-10-03).
  leaf('📝', '/agreements', 'Agreements', [['clients', 'Agreement Lifecycle', 'view']]),
  // CONTRACT STAFF (ATS wave 2 X, 2026-11-25): placed contractors - timesheets, shifts, pay & bill, billing files, VMS (components/staffingX).
  // NISH only (founder 2026-11-25): an IT-staffing copy places contractors; TeamLink places permanent staff and has no such tab.
  ...(BRAND.itStaffing ? [leaf('🧾', '/ats/contract-staff', 'Contract staff', [['requirements', 'Requirement List', 'view']])] : []),
];
export const REPORTS_TEAM_TABS = [
  // ATS Reports; a login without it (a recruiter) gets "My Results" instead.
  leaf('📊', '/reports/ats', 'Reports', [['reports', 'ATS Reports', 'view']], 'ats'),
  leaf('📊', '/reports/my-results', 'My Results', [['reports', 'My Results', 'view']], 'ats', [['reports', 'ATS Reports', 'view']]),
  // DAILY REPORTS (founder 2026-12-10): every team lead's and the BDE team's report of the day on one page for Super Admin logins;
  // a team lead their own team's, a recruiter their own (founder 2026-12-11; the server decides)
  { ...leaf('🗒️', '/ats/daily-reports', 'Daily reports', null, 'ats'), when: (u) => !!u && ((u.role === 'SUPER_ADMIN' && !u.hrSuper) || !!u.dailyReports) },
  // GREEN START RESPONSES (founder 2026-12-10): who wrote back to the WhatsApp promotions, the replies given, who is interested - the Super Admin
  // every department, a team lead their department, a recruiter / BDE their own (the server decides)
  { ...leaf('💬', '/ats/green-start', 'Green Start responses', null, 'ats'), when: (u) => !!u && ((u.role === 'SUPER_ADMIN' && !u.hrSuper) || ['TL', 'ASSISTANT_MANAGER', 'RECRUITER', 'BDE'].includes(u.atsRole || u.role)) },
  leaf('👥', '/ats/team', 'Team', [['recruiterbde', 'Team View', 'view']]),
  // RECRUITER HANDOVER (founder 2026-11-10): hand a leaving / moving recruiter's candidates to another (pages/ats/RecruiterHandover.jsx)
  leaf('🔁', '/ats/handover', 'Handover', [['recruiterbde', 'Team View', 'assign']]),
  // CALL LISTS (founder 2026-11-17): a sheet of contacts split among recruiters, who call their own block from VICIdial (pages/ats/CallLists.jsx). The server decides what each login sees.
  { ...leaf('📞', '/ats/call-lists', 'Call lists', null, 'ats'), when: (u) => !!u && !u.clientId && !u.candidateId },
  // SCHEDULED MESSAGES (founder 2026-11-20): every message schedule to candidates (one-time, recurring, automatic) with its tracking. A tab here,
  // never a sidebar item ("no extra sidebar in ATS"). The server decides what each login sees (BDE: numbers only; client / candidate: nothing).
  // 2026-12-08 (founder's design): named "Schedule Messages" - the central page of every message (list, preview, delivery history)
  leaf('🕒', '/ats/scheduled-messages', 'Schedule Messages', [['candidates', 'Candidate List', 'view']]),
  // DATA QUALITY (2026-11-17, audit AR1): profile completeness, duplicates, stale profiles (pages/ats/DataQuality.jsx). TL and above.
  { ...leaf('🧹', '/ats/data-quality', 'Data quality', null, 'ats'), when: (u) => !!u && [u.role, u.atsRole, u.hrmsRole].some((r) => ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'ASSISTANT_MANAGER', 'STL', 'TL'].includes(r)) },
  // AI Calling is a tab on the candidate profile now (founder 2026-11-04), not a tab here or a sidebar entry.
  // NO Settings tab (user, 2026-10-03: 'settings already Administration lo
  // vunnai, extra em cheyyaku'). Settings stay in Administration only.
];
// The Administration screens the Settings tab links to (never duplicated).
export const ATS_SETTINGS_LINKS = [
  { ...leaf('📋', '/admin/master-lists', 'Master lists', [['administration', 'Company Setup', 'view']]), hint: 'Departments, rejection reasons, sources and the other pick lists', counts: true },
  { ...leaf('⏰', '/admin/step-timing', 'Step timing', null), when: (u) => !!u && ['SUPER_ADMIN', 'ADMIN'].includes(u.role), hint: 'How long each step may take before it shows as Late, and the alerts', counts: true },
  { ...leaf('🎯', '/admin/fit', 'Fit settings', null), when: (u) => !!u && ['SUPER_ADMIN', 'ADMIN'].includes(u.role), hint: 'How the Fit % is worked out', counts: true },
  // market wave B (2026-11-21): AI call log, masking pledge, switches, compliance audit, workflows, client pipelines, posting rules, MCP
  { ...leaf('🛡️', '/admin/ai-governance', 'AI governance & automation', null), when: (u) => !!u && ['SUPER_ADMIN', 'ADMIN'].includes(u.role), hint: 'Every AI call, masking, switches, audits, workflows, client pipelines, posting rules', counts: false },
  { ...leaf('🔐', '/admin/roles', 'Role Catalog', [['administration', 'Role Catalog', 'view']]), hint: 'Roles: Admin, Dept Head, BDE, Recruiter — who may do what', counts: true },
  { ...leaf('🔔', '/admin/notifications', 'Notifications', null), hint: 'Your own notifications', counts: false },
];
export function atsSettingsLinks(user) {
  // eslint-disable-next-line no-use-before-define
  return visibleItems(user, ATS_SETTINGS_LINKS);
}
const firstTo = (user, tabs, fallback) => {
  // eslint-disable-next-line no-use-before-define
  const shown = visibleItems(user, tabs);
  return shown.length ? shown[0].to : fallback;
};
// A module entry: visible when any of its tabs is; `to` is resolved per login
// in atsItemsFor() (the first tab that login may open).
const moduleLeaf = (id, icon, to, label, tabs) => ({
  id, icon, to, label, perms: null, tabs,
  // eslint-disable-next-line no-use-before-define
  when: (u) => visibleItems(u, tabs).length > 0,
});

export const ATS_ITEMS = [
  { ...leaf('📊', '/ats/dashboard', 'Dashboard', [['dashboard', 'Pending Approvals', 'view']], 'ats'), id: 'dashboard' },
  moduleLeaf('clients-req', '💼', '/clients', 'Clients & Requirements', CLIENTS_REQ_TABS),
  { ...leaf('👥', '/candidates', 'Candidates & Pipeline', [['candidates', 'Candidate List', 'view']]), id: 'candidates' },
  { ...leaf('📅', '/ats/calendar', 'Interview Calendar', [['interviews', 'Calendar View', 'view']]), id: 'calendar' },
  // AI CALLING is not a sidebar entry (founder 2026-11-04: "ai calling side bar lo vundakudadhu"): it is a tab on the candidate
  // profile (Candidate360Tabs.jsx), and that tab links to /ats/ai-calling for the company-wide lists (the route stays).
  moduleLeaf('reports-team', '🎯', '/reports/ats', 'Reports & Team', REPORTS_TEAM_TABS),
];

// Which module a URL belongs to, so its entry stays lit on every tab and on
// the detail pages.
export const MODULE_PATHS = {
  'clients-req': /^\/(clients|requirements|agreements|ats\/contract-staff)(\/|$)/,
  'reports-team': /^\/(reports\/(ats|my-results|job-portal)|ats\/(team|settings|followups|daily-reports|green-start))(\/|$)/,
};
export function moduleOfPath(pathname) {
  return Object.keys(MODULE_PATHS).find((k) => MODULE_PATHS[k].test(pathname)) || null;
}
// A tab's own label, for the breadcrumb.
export function moduleTabLabel(pathname) {
  const t = [...CLIENTS_REQ_TABS, ...REPORTS_TEAM_TABS].find((x) => x.to === pathname);
  return t ? t.label : null;
}

// Review #3 §1 — nothing below is a menu entry, anywhere: they are tabs,
// stages, filters or action views INSIDE the seven pages above, still routed
// (a bookmark or a link from a page keeps working) but never listed.
export const UNLISTED_ATS_VIEWS = [
  'Screening', 'Follow-ups', 'Offers', 'Rejected', 'Joining', 'Applications', 'Sourcing',
  'Candidate Review', 'Client Review',
];

export const ACCOUNTS_ITEMS = [
  leaf('📊', '/accounts/dashboard', 'Dashboard', [['accounts', 'Accounts Dashboard', 'view']], 'accounts'),
  leaf('🏢', '/office', 'Office / Business', [['accounts', 'Office & Expenses', 'view']]),
  leaf('🧾', '/invoices', 'Invoices', [['accounts', 'Invoices', 'view']]),
  leaf('🏦', '/bank', 'Bank & Reconciliation', [['accounts', 'Bank & Reconciliation', 'view']]),
  // Smart Scan & Pay (2026-12-19): scan a UPI QR, confirm, pay, verify - same access as Office & Expenses (routes/smartPay.js).
  leaf('📲', '/accounts/smart-pay', 'Smart Scan & Pay', [['accounts', 'Office & Expenses', 'view']]),
  // SPEC B: the payroll journal, the ledger and the payroll reconciliation.
  leaf('📒', '/accounts/journal', 'Journal & Ledger', [['accounts', 'Journal & Ledger', 'view']]),
  // Signed client agreements, read-only for the accounts desk (routes/agreementSeal.js).
  leaf('📝', '/accounts/agreements', 'Client Agreements', [['accounts', 'Invoices', 'view']], 'accounts'),
  // Accounts Reports lives here now: the separate Reports group was removed
  // (user, 2026-10-03: "remove this module").
  leaf('💰', '/reports/accounts', 'Reports', [['reports', 'Accounts Reports', 'view']], 'accounts'),
];

// ADMINISTRATION — §15, exactly.
//
//   Super Admin / Admin      the whole group
//   Manager / Asst Manager   Profile, Notifications, and — IF CONFIGURED in
//                            Role Catalog — read-only Organization Structure
//                            and Audit Logs
//   everyone else            Profile and Notifications, nothing more
//
// Two things changed to make that true.
//
//   * Profile and Notifications are EVERYONE'S (§15), so they carry no perms.
//     They were gated on `administration / Users / view`, i.e. Super Admin and
//     Admin, which meant every other login had no Profile entry at all.
//     External logins still reach only these two — nav.js mayRenderSection()
//     lists both in ALWAYS_OPEN_PATHS and refuses the rest of /admin — and the
//     group is labelled "Settings" for them, never "Administration".
//
//   * Employee Management now names an ADMINISTRATION permission. It used to
//     name the HRMS one so a TL could still reach their department's people,
//     which — once the screen moved under Administration — gave a TL an
//     "Administration" group containing that single entry. §15 says that is
//     wrong. The TL's access did not go away: it moved to where the matrix
//     puts it, HRMS -> Employees, pointing at the same scoped screen.
// CRM (founder 2026-11-02: "side bar lo crm ani oka module raavali"; then a real sales CRM in "3 to 4 modules" that cover it
// all) - a TeamLink module of its own: Dashboard, Leads, Deals, Accounts & Contacts (pages/crm/CrmPage.jsx). Calls, meetings,
// notes and follow-ups live inside every record and on the Dashboard. Open to Super Admin / Admin, the BDE team (BDE, BDE TL)
// and the Managers (read only); the server decides what each one sees (backend/src/crm/service.js).
const crmOpen = (u) => {
  if (!u || isExternalUser(u)) return false;
  // the server says who is on the sales team (crmRole on /auth/me, 2026-11-02: people an Admin adds in CRM settings too)
  // the CRM stands alone (founder 2026-11-11): its own sales team list decides (crmRole on /auth/me), never the ATS role
  if (u.crmRole !== undefined) return !!u.crmRole;
  return ['SUPER_ADMIN', 'ADMIN'].includes(u.role);
};
const crmLeaf = (icon, to, label) => ({ ...leaf(icon, to, label, null), when: crmOpen });
// SIX MODULES PER CRM (founder 2026-12-07: "going to 6 ... these only should be the names of crm"). The Product CRM's six; the Client CRM's
// six (pages/crm/ClientCrm.jsx STAFF_TABS) take their places in the sidebar on the client side (components/Shell.jsx). Never a seventh:
// new screens go inside these as tabs (Leads & Sales = Leads · Deals · Follow-ups · Customers).
export const CRM_ITEMS = [
  crmLeaf('📊', '/crm/dashboard', 'Dashboard'),
  crmLeaf('📦', '/crm/products', 'Products & Plans'),
  crmLeaf('🎯', '/crm/leads', 'Leads & Sales'),
  crmLeaf('🔁', '/crm/subscriptions', 'Subscriptions & Renewals'),
  crmLeaf('🎧', '/crm/support', 'Support & Lifecycle'),
  crmLeaf('📈', '/crm/analytics', 'Analytics & Settings'),
];
export const CRM_SALES_PATHS = ['/crm/leads', '/crm/deals', '/crm/followups', '/crm/accounts'];

export const ADMIN_ITEMS = [
  leaf('🏢', '/admin/company', 'Company Setup', [['administration', 'Company Setup', 'view']]),
  leaf('🗂️', '/admin/departments', 'Departments & Teams', [['administration', 'Departments & Teams', 'view']]),
  leaf('💺', '/admin/positions', 'Positions & Seat History', [['administration', 'Departments & Teams', 'view']]),
  leaf('👥', '/employees', 'Employee Management', [['administration', 'Users', 'view']]),
  leaf('👤', '/admin/users', 'Users', [['administration', 'Users', 'view']]),
  // Super Admin only, and not while already viewing as (components/ViewAs.jsx).
  { ...leaf('👁', '/admin/view-as', 'View as', null), when: (u) => !!u && u.role === 'SUPER_ADMIN' && !u.hrSuper && !u.viewAs },
  leaf('🔐', '/admin/roles', 'Role Catalog', [['administration', 'Role Catalog', 'view']]),
  leaf('🔌', '/admin/integrations', 'Integrations', [['administration', 'Integrations', 'view']]),
  leaf('🏗️', '/admin/org-structure', 'Organization Structure', [['administration', 'Organization Structure', 'view']]),
  // ORGANIZATION CHART (founder 2026-11-17): the whole company as a tree, Super Admin down to every employee, with a Message button on each person (pages/admin/OrgChart.jsx)
  leaf('🌳', '/admin/org-chart', 'Organization Chart', [['administration', 'Organization Structure', 'view']]),
  leaf('📜', '/admin/audit', 'Audit Logs', [['administration', 'Audit Logs', 'view']]),
  // HR AUDIT CHECKS (founder 2026-11-24): read-only lists of what looks wrong (duplicates, left-but-active logins, pay after exit ...) and the headline HR
  // numbers. HR / Admin / Super Admin only; the server (routes/hrAudit.js) still decides by company-wide scope.
  { ...leaf('🧐', '/admin/hr-audit', 'HR audit checks', null), when: (u) => !!u && !u.viewAs && [u.role, u.hrmsRole].some((r) => ['SUPER_ADMIN', 'ADMIN', 'HR'].includes(r)) },
  // The credentials vault is a Company Setup tab. A person granted the vault who does NOT reach Company Setup (no Company Setup view)
  // gets this one entry inside Administration instead, so the grant is reachable; the Super Admin never sees it here.
  { ...leaf('🔒', '/admin/credentials', 'Credentials vault', null), when: (u) => !!u && !!(u.credentialsVault && u.credentialsVault.open) && !can(u, null, 'administration', 'Company Setup', 'view') },
  leaf('🔔', '/admin/notifications', 'Notifications', null),
  leaf('👤', '/admin/profile', 'Profile', null),
];

// COMPANY SETUP TABS (user, 2026-10-03: no extra sidebar modules — new
// settings pages live as tabs inside the existing Company Setup entry).
// Rendered above the page by Shell.jsx (components/SetupTabs.jsx).
export const SETUP_TABS = [
  leaf('🏢', '/admin/company', 'Company', [['administration', 'Company Setup', 'view']]),
  leaf('📋', '/admin/master-lists', 'Master lists', [['administration', 'Company Setup', 'view']]),
  { ...leaf('⏰', '/admin/step-timing', 'Step timing', null), when: (u) => !!u && ['SUPER_ADMIN', 'ADMIN'].includes(u.role) },
  { ...leaf('🧹', '/admin/data-cleanup', 'Data cleanup', null), when: (u) => !!u && ['SUPER_ADMIN', 'ADMIN'].includes(u.role) },
  // Custom fields on the candidate profile (founder audit 2026-11-17) - Super Admin / Admin define them.
  { ...leaf('🧾', '/admin/candidate-fields', 'Candidate fields', null), when: (u) => !!u && ['SUPER_ADMIN', 'ADMIN'].includes(u.role) },
  { ...leaf('🎯', '/admin/fit', 'Fit settings', null), when: (u) => !!u && ['SUPER_ADMIN', 'ADMIN'].includes(u.role) },
  // Pipeline & checks (founder ATS audit 2026-11-17): rename stages, sub-statuses under a stage, the checklist before a profile goes to the client.
  { ...leaf('🧭', '/admin/pipeline', 'Pipeline & checks', null), when: (u) => !!u && ['SUPER_ADMIN', 'ADMIN'].includes(u.role) },
  // ATS settings (market wave 2026-11-21): branches, seats, currencies, languages, forms, workflows, onboarding, integrations, privacy - Super Admin / Admin.
  { ...leaf('🛠️', '/admin/ats-settings', 'ATS settings', null), when: (u) => !!u && ['SUPER_ADMIN', 'ADMIN'].includes(u.role) },
  // Vendor portal (P3): vendor logins — Admin, or an Accounts desk login (the server allows only Accounts approvers).
  // Vendor portal (P3 / v2 §3): Super Admin / Admin, or a login that already manages users or holds the Vendor Logins grant.
  { ...leaf('🔑', '/admin/vendor-logins', 'Vendor logins', null), when: (u) => !!u && !u.viewAs && (['SUPER_ADMIN', 'ADMIN'].includes(u.role) || can(u, null, 'administration', 'Vendor Logins', 'view') || can(u, null, 'administration', 'Users', 'edit')) },
  // B7 agency / freelancer partners: the master, their logins, the Partner emails switch — Super Admin / Admin, or an Accounts desk login (the server allows only Accounts approvers).
  { ...leaf('🤝', '/admin/partners', 'Partners', null), when: (u) => !!u && !u.viewAs && (['SUPER_ADMIN', 'ADMIN'].includes(u.role) || ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'].includes(u.accountsRole)) },
  // Message templates (2026-10-09): the words of every Email / SMS / WhatsApp message, the channels' honest status, sent messages, limits. Admin, HR, TL edit; managers look (server-enforced).
  { ...leaf('✉️', '/admin/message-templates', 'Message templates', null), when: (u) => !!u && !u.viewAs && ([u.role, u.hrmsRole, u.atsRole].some((r) => ['SUPER_ADMIN', 'ADMIN', 'HR', 'TL', 'MANAGER', 'ASSISTANT_MANAGER', 'STL'].includes(r)) || u.accountsRole === 'ACCOUNTANT') },
  { ...leaf('💾', '/admin/system', 'Backups & safety', null), when: (u) => !!u && u.role === 'SUPER_ADMIN' && !u.hrSuper && !u.viewAs },
  // CREDENTIALS VAULT (founder 2026-11-21): every company login (Naukri, Hostinger, Gmail ...) in one place, encrypted. Super Admin only
  // unless granted (Role Catalog "Credentials Vault" or the vault's Access tab); the server decides (credentialsVault on /auth/me).
  { ...leaf('🔒', '/admin/credentials', 'Credentials vault', null), when: (u) => !!u && !!(u.credentialsVault && u.credentialsVault.open) },
];
export const SETUP_PATHS = SETUP_TABS.map((t) => t.to);

// INTERVIEW CALENDAR TABS (user, 2026-10-03: no extra modules). Feedback,
// Offers and Joining are tabs of the existing Interview Calendar entry, drawn
// above the page by Shell.jsx (components/InterviewTabs.jsx). Same routes and
// the same view permission each page's API asks for.
export const INTERVIEW_TABS = [
  leaf('📅', '/ats/calendar', 'Interviews', [['interviews', 'Calendar View', 'view']]),
  leaf('📝', '/ats/interview-feedback', 'Feedback', [['interviews', 'Interview Feedback', 'view']]),
  leaf('📨', '/ats/offers', 'Offers', [['interviews', 'Offers', 'view']]),
  leaf('🤝', '/ats/joining', 'Joining', [['interviews', 'Joining', 'view']]),
];
export const INTERVIEW_PATHS = INTERVIEW_TABS.map((t) => t.to);

export const REPORTS_ITEMS = [
  // ONE entry for all of ATS Reports: the eleven reports (Recruitment,
  // Requirements, … SLA & Aging) are tabs inside the page, never sidebar
  // entries of their own.
  // ATS Reports lives HERE and only here (2026-09-29 — moved out of the ATS
  // menu into the overall Reports module).
  // Product-gated (user, 2026-09-29): an R&D employee or anyone without ATS
  // must not see ATS / Job Portal reports, whatever their HRMS role grants.
  leaf('🎯', '/reports/ats', 'ATS Reports', [['reports', 'ATS Reports', 'view']], 'ats'),
  // Job Portal Reports is a TAB of ATS Reports now (?tab=jobportal, simplicity
  // lead 2026-10-03); its old address /reports/job-portal still opens the page.
  // A recruiter's own numbers (per-role spec 2026-10-03) — NOT a new sidebar
  // entry (user, 2026-10-03: "side bar lo extra modules add cheyyodhu"): a
  // login without ATS Reports gets the same "ATS Reports" entry, opening
  // their own results.
  leaf('🎯', '/reports/my-results', 'ATS Reports', [['reports', 'My Results', 'view']], 'ats', [['reports', 'ATS Reports', 'view']]),
  leaf('💰', '/reports/accounts', 'Accounts Reports', [['reports', 'Accounts Reports', 'view']], 'accounts'),
];
// ATS LAYOUT v3: ATS Reports / My Results moved INTO ATS → Reports & Team (a
// tab). REPORTS_ITEMS still lists every report screen (the home dashboard's
// report links read it); the sidebar's Reports group shows the rest
// (Accounts Reports).
export const ATS_REPORT_PATHS = ['/reports/ats', '/reports/my-results', '/reports/job-portal'];
export const REPORTS_SIDEBAR_ITEMS = REPORTS_ITEMS.filter((i) => !ATS_REPORT_PATHS.includes(i.to));

function leafVisible(user, item) {
  if (item.product && !(user?.products || {})[item.product]) return false;
  const held = ([m, f, a]) => (f ? can(user, null, m, f, a) : canModule(user, m));
  if (item.unless && item.unless.every(held)) return false;
  if (item.when && !item.when(user)) return false;
  if (!item.perms) return true;                       // Notifications, Profile
  return item.perms.every(held);
}

// Filter a group's items, dropping any section left with no visible tab.
export function visibleItems(user, items) {
  return items
    .map((item) => {
      if (!item.children) return leafVisible(user, item) ? item : null;
      const kids = item.children.filter((c) => leafVisible(user, c));
      return kids.length ? { ...item, children: kids } : null;
    })
    .filter(Boolean);
}

// Review #2 §13 — a Recruiter (and a BDE — both see only their own row) does
// NOT get the Recruiter & BDE management page: the same entry reads "My Work"
// and the route shows their own work summary (pages/ats/Team.jsx). The
// server scopes /ats/team to them either way.
// The ATS role whose SCOPE this login has (a custom role borrows a system
// role's scope — identity.js scopeRoles), falling back to the product role.
export function atsRoleOf(user) {
  return (user && user.scopeRoles && user.scopeRoles.ats) || productRole(user, 'ats');
}

// Review #3 §15 / §28 — "My Work everywhere", on the five v3 entries. SAME
// routes, SAME permissions; only the words change (keyed by entry id):
//   Recruiter  My Work · My Requirements · My Candidates · My Interviews · My Results
//   BDE        My Work · Clients & Requirements · Candidates & Pipeline ·
//              Interview Calendar · My Results
//   TL         My Team (dashboard) · … · Reports & Team
// Manager / Asst Manager / STL / Super Admin keep the module names.
const ROLE_LABELS = {
  RECRUITER: {
    dashboard: 'My Work', 'clients-req': 'My Requirements', candidates: 'My Candidates',
    calendar: 'My Interviews', 'reports-team': 'My Reports',
  },
  BDE: { dashboard: 'My Work', 'clients-req': 'Clients & Requirements', 'reports-team': 'My Reports' },
  TL: { dashboard: 'My Team' },
  // THE HR DESK (user, 2026-10-13): TeamLink's own openings only, never clients. Same slot, same routes.
  HR: { 'clients-req': 'Internal Hiring', 'reports-team': 'Reports' },
};
const ROLE_ICONS = { 'reports-team': { RECRUITER: '🗂️', BDE: '🗂️' } };
// The tabs inside a module, in a recruiter's / BDE's own words.
const ROLE_TAB_LABELS = {
  // one name for one screen (2026-11-04): the sidebar entry, its Reports tab and the page all say "My reports"
  RECRUITER: { '/requirements': 'My Requirements', '/reports/ats': 'My reports', '/ats/team': 'My Workload' },
  BDE: { '/clients': 'My Clients', '/requirements': 'Requirements', '/reports/ats': 'My reports', '/ats/team': 'My Workload' },
  HR: { '/requirements': 'Internal requirements' },
};
export function moduleTabsFor(user, tabs) {
  const labels = ROLE_TAB_LABELS[atsRoleOf(user)] || {};
  return visibleItems(user, tabs).map((t) => (labels[t.to] ? { ...t, label: labels[t.to] } : t));
}
// User notes #4 — a Client or a Candidate login gets ONE entry: its own
// portal (pages/portal/*). The internal ATS screens stay reachable only by
// typing their address, and the API still scopes every one of them.
const PORTAL_ITEMS = {
  CLIENT: [leaf('🏢', '/client-portal', 'My Portal', [['requirements', 'Client Job Portal', 'view']])],
  CANDIDATE: [leaf('🗂️', '/my-applications', 'My Applications', [['candidates', 'Candidate List', 'view']])],
};
// ACCOUNTS IN ATS is a billing view and nothing else (role specs 2026-09-29):
// Clients & Requirements only (the billing view of clients and the
// requirements with joined candidates). No ATS dashboard, candidates, team or
// calendar entry.
const ACCOUNTS_ATS_IDS = ['clients-req'];
export function atsItemsFor(user) {
  const role = atsRoleOf(user);
  if (PORTAL_ITEMS[role]) return PORTAL_ITEMS[role];
  // A module entry opens the first tab this login may open.
  const items = ATS_ITEMS.map((i) => (i.tabs ? { ...i, to: firstTo(user, i.tabs, i.to) } : i));
  if (role === 'ACCOUNTANT') return items.filter((i) => ACCOUNTS_ATS_IDS.includes(i.id));
  const labels = ROLE_LABELS[role];
  if (!labels) return items;
  return items.map((i) => (labels[i.id]
    ? { ...i, label: labels[i.id], ...((ROLE_ICONS[i.id] || {})[role] ? { icon: ROLE_ICONS[i.id][role] } : {}) }
    : i));
}

// Group render order is the prototype's: HRMS, ATS, Accounts, Reports,
// Administration. Which groups and which items appear is decided entirely by
// the permission matrix.
export function groupsForUser(user) {
  const groups = [];
  const add = (id, label, items) => {
    const shown = visibleItems(user, items);
    if (shown.length) groups.push([id, label, shown, SECTION_ICON[id]]);
  };
  // Labels come from sectionLabel(), so an external login can never be shown
  // an internal product name in the sidebar.
  // A CLIENT or a CANDIDATE (founder, 2026-10-23: "the client should see only what is theirs") gets their OWN portal and nothing else: the Billing,
  // HRMS and Administration entries of the staff menu answered "Forbidden. This login can open only its own portal". Their invoices, agreement,
  // requirements and candidates are tabs INSIDE My Portal; the only other entries are their own Notifications and Profile.
  if (isExternalUser(user)) {
    // 2026-11-25: the "Social posts" client login (only the CREATIVE tick) gets the three social screens and nothing else (the phone app's client login)
    if (isPostsOnlyClient(user)) { add('posts', 'Social posts', POSTS_ITEMS); return groups; }
    add('ats', sectionLabel('ats', user), atsItemsFor(user));
    const ownOnly = ADMIN_ITEMS.filter((i) => ALWAYS_OPEN_PATHS.some((p) => i.to === p || String(i.to || '').startsWith(`${p}/`)));
    add('admin', sectionLabel('admin', user), ownOnly);
    return groups;
  }
  add('hrms', sectionLabel('hrms', user), HRMS_ITEMS);
  add('ats', sectionLabel('ats', user), atsItemsFor(user));
  // the BDE TL: Invoices only (founder 2026-12-17; the server decides - auth.js bdeTlInvoices)
  add('accounts', sectionLabel('accounts', user), user?.bdeTlInvoices ? [leaf('🧾', '/invoices', 'Invoices', null)] : ACCOUNTS_ITEMS);
  add('crm', sectionLabel('crm', user), CRM_ITEMS);
  // No separate Reports group (user, 2026-10-03): ATS reports are in ATS →
  // Reports & Team, Accounts reports in Accounts → Reports.
  add('admin', sectionLabel('admin', user), ADMIN_ITEMS);
  return groups;
}

// Every leaf of every group, flattened, carrying its section and its parent.
export function flattenGroups(groups) {
  const out = [];
  groups.forEach(([s, , items]) => items.forEach((item) => {
    if (item.children) item.children.forEach((c) => out.push({ ...c, section: s, parent: item }));
    else out.push({ ...item, section: s, parent: null });
  }));
  return out;
}

// ---------------------------------------------------------------------------
// THE PHONE MENU (founder 2026-11-18: "yes, trim it").
//
// On a phone-width screen and inside the installed / Android app the menu shows only the essentials; the computer menu is not touched.
// It is a VIEW, never a lock: no permission changes, every screen still opens by its address, and a small "Full menu" link at the
// bottom of the phone menu shows the whole menu again.
//
// Every entry is one of today's real screens, filtered by the SAME permission test as the full menu (visibleItems / leafVisible), so a
// person only ever sees what their own role may open: a plain employee has no approvals entry, a recruiter's follow-ups need the
// candidate-list permission, and so on.
//
//   everyone          Check in / out · Leave (apply, balance, status) · Regularization (ask for a correction) · Late coming (tell why) ·
//                     Payslips · My tasks · Notifications (the phone-alerts switch is on that page) · My Employee Profile · Profile
//   approvers         Approve leave · Approve regularization · Approve late coming   (whoever holds the approve permission: TL, HR,
//                     Assistant Manager, Manager, Super Admin). Regularization and Late coming are one screen each: an employee sees
//                     their own requests there, an approver also the requests waiting on them.
//   Recruiter / BDE   Follow-ups (call or WhatsApp from the row) · their candidates · their interviews
//
// Returns [[id, label, items, icon], ...] like groupsForUser, or null for a client / candidate login (their menu is their own portal).
// ---------------------------------------------------------------------------
export function phoneGroupsFor(user) {
  if (isPostsOnlyClient(user)) return [['phone-posts', 'Social posts', visibleItems(user, POSTS_ITEMS), SECTION_ICON.posts]]; // the client login of the phone app: three entries (Sign out is the button under the menu)
  if (!user || isExternalUser(user)) return null;
  const find = (items, to) => items.find((i) => i.to === to);
  const as = (item, patch) => (item ? { ...item, ...patch } : null);
  const ats = atsItemsFor(user);
  const atsRole = atsRoleOf(user);
  const groups = [];
  const add = (id, label, items, icon) => {
    const shown = visibleItems(user, items.filter(Boolean));
    if (shown.length) groups.push([id, label, shown, icon]);
  };
  add('phone-work', 'My work', [
    // a person without the web tab "mine" (everyone who is not HR) lands on the same self-service screen from this address
    as(find(HRMS_ITEMS, '/attendance'), { to: '/attendance?tab=mine', label: 'Check in / out', icon: '📍' }),
    as(find(HRMS_ITEMS, '/leave'), { label: 'Leave' }),
    // the same Attendance & Time permission as Check in / out: every employee may ask for a correction or tell why they were late
    as(find(HRMS_ITEMS, '/attendance'), { to: '/attendance?tab=regularization', label: 'Regularization', icon: '🛠️' }),
    as(find(HRMS_ITEMS, '/attendance'), { to: '/attendance?tab=late', label: 'Late coming', icon: '⏰' }),
    as(find(HRMS_ITEMS, '/payroll'), { to: '/payroll?tab=payslips', label: 'Payslips' }),
    as(find(HRMS_ITEMS, '/employee-services'), { to: '/timesheet', label: 'My tasks', icon: '✅' }),
  ], '🕐');
  add('phone-approvals', 'Approvals', [
    leaf('🏖️', '/leave?tab=requests', 'Approve leave', [['hrms', 'Leave & Holidays', 'approve']]),
    leaf('✔️', '/attendance?tab=regularization', 'Approve regularization', [['hrms', 'Attendance & Time', 'approve']]),
    leaf('✔️', '/attendance?tab=late', 'Approve late coming', [['hrms', 'Attendance & Time', 'approve']]),
  ], '✅');
  if (['RECRUITER', 'BDE'].includes(atsRole)) {
    add('phone-ats', 'Candidates', [
      leaf('📞', '/ats/followups', 'Follow-ups', [['candidates', 'Candidate List', 'view']]),
      ats.find((i) => i.id === 'candidates'),
      ats.find((i) => i.id === 'calendar'),
    ], '🎯');
  }
  if (user.bdeTlInvoices) add('phone-accounts', 'Accounts', [leaf('🧾', '/invoices', 'Invoices', null)], '🧾'); // founder 2026-12-17: BDE TL
  add('phone-me', 'Me', [
    find(ADMIN_ITEMS, '/admin/notifications'),
    find(HRMS_ITEMS, '/my-profile'),
    find(ADMIN_ITEMS, '/admin/profile'),
  ], '👤');
  return groups;
}

// Which sidebar section a URL belongs to, so the group opens and the topbar
// title / breadcrumb name the right section.
const SECTION_OF_PATH = [
  [/^\/crm(\/|$)/, 'crm'],
  [/^\/omni(-channel(-native)?)?(\/|$)/, 'omni'], // Omni-Channel (Green Start at /omni-channel, the native pages at /omni-channel-native); /omni is the old address
  // /employees is the employee list. It is an HRMS screen for the leads who
  // reach it from HRMS -> Employees, and the same screen for an admin who
  // reaches it from Administration -> Employee Management; putting it in the
  // HRMS section keeps a TL's sidebar from opening an Administration group
  // they hold nothing else in.
  [/^\/(hrms|attendance|leave|payroll|performance|employee-services|my-profile|employees|monitoring)/, 'hrms'],
  [/^\/(ats|requirements|clients|candidates|client-portal|agreements)/, 'ats'],
  // ATS Reports / My Results are a tab of ATS → Reports & Team (layout v3).
  [/^\/reports\/(ats|my-results|job-portal)(\/|$)/, 'ats'],
  // ATS Reports is in the Reports group (2026-09-29) — /reports/* below.
  [/^\/(accounts|invoices|bank|office)/, 'accounts'],
  [/^\/reports\/accounts(\/|$)/, 'accounts'],
  [/^\/reports/, 'reports'],
  [/^\/admin/, 'admin'],
  [/^\/client-(home|posts|accounts|plan|leads|reports|ask|brand)(\/|$)/, 'posts'], // the "Social posts" client login's own screens (2026-11-25; leads + reports 2026-12-08, they read "Dashboard" at the top)
];
// THE EMPLOYEE LIST BELONGS TO WHICHEVER ENTRY THE USER ACTUALLY HAS.
//
// Both HRMS -> Employees and Administration -> Employee Management point at
// /employees, and the two are never both visible: the HRMS leaf carries
// `unless: administration/Users/view`, so anyone holding that permission sees
// only the Administration entry. That permission is therefore exactly the
// test for which section the screen is being opened from. Without it the
// table above sent every visitor to HRMS, so an admin clicking Employee
// Management watched the sidebar jump to HRMS and the Administration group
// collapse under them.
//
// `user` is optional: with no user the table answers, which is the old
// behaviour, so every existing caller keeps working.
const isEmployeePath = (p) => p === '/employees' || p.startsWith('/employees/');

export function sectionOf(pathname, user) {
  if (user && isEmployeePath(pathname)) {
    return can(user, null, 'administration', 'Users', 'view') ? 'admin' : 'hrms';
  }
  const hit = SECTION_OF_PATH.find(([re]) => re.test(pathname));
  return hit ? hit[1] : 'dashboard';
}

// Several tabs now point at the same screen with different query strings
// (Hold, Rejected and Selected are all the candidate list), so "which nav
// entry am I on" has to compare the query too, not just the path.
export function scoreMatch(to, pathname, search) {
  const [toPath, toQuery] = to.split('?');
  // The Company Setup entry stays lit on every one of its tabs.
  if (toPath === '/admin/company' && SETUP_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return 950;
  // The Interview Calendar entry stays lit on its Feedback / Offers / Joining tabs.
  if (toPath === '/ats/calendar' && INTERVIEW_PATHS.some((p) => pathname === p)) return 950;
  // A v3 module entry (Clients & Requirements, Reports & Team) stays lit on
  // every one of its tabs and on their detail pages.
  // Leads & Sales stays lit on its Deals / Follow-ups / Customers tabs
  if (toPath === '/crm/leads' && CRM_SALES_PATHS.includes(pathname)) return 950;
  const mod = moduleOfPath(pathname);
  if (mod && moduleOfPath(toPath) === mod) return 950;
  if (toQuery) {
    if (pathname !== toPath) return 0;
    const here = new URLSearchParams(search);
    const want = new URLSearchParams(toQuery);
    let ok = true;
    want.forEach((v, k) => { if (here.get(k) !== v) ok = false; });
    if (!ok) return 0;
    return 1000 + toQuery.length + (here.toString() === want.toString() ? 500 : 0);
  }
  if (pathname === toPath) return search ? 100 : 900 + toPath.length;
  if (pathname.startsWith(`${toPath}/`)) return 200 + toPath.length;
  return 0;
}
