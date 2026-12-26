import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import './screenStyles.js'; // first on purpose: the screens' style files in their old order (see the file)
import Shell from './components/Shell.jsx';
import './atsI18nZ.js'; // the ATS screens' words in Telugu / Hindi (13.06, ATS wave 2 Z)
import './pages/crm/crmPlusC.jsx'; // loaded at start on purpose: it adds the CRM's Telugu / Hindi words to the dictionary, and the menu uses some
import BrowserCallProvider from './components/browsercall/CallProvider.jsx'; // manual browser calling: one softphone for the whole app
import CallBar from './components/browsercall/CallBar.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import Login from './pages/Login.jsx';

import ClientLeads from './pages/portal/ClientLeads.jsx'; // the same client login: their own enquiries (2026-11-27)
import ClientPosts from './pages/portal/ClientPosts.jsx'; // the "Social posts" client login's screens (2026-11-25)
import ClientAccounts from './pages/portal/ClientAccounts.jsx';
import ClientPlan from './pages/portal/ClientPlan.jsx'; // the same client login: My plan, the free week, paying online (2026-12-08)
import ClientReports from './pages/portal/ClientReports.jsx'; // the same client login: the monthly reports the team shared (2026-12-08)
import ClientDelete from './pages/portal/ClientDelete.jsx'; // the same client login: Delete my account = a request to TeamLink (Google Play's account-deletion rule, 2026-12-26)
import ClientBrand from './pages/portal/ClientBrand.jsx'; // the same client login: Brand kit, its logo + colours for every new request (2026-12-08)
import ClientAsk from './pages/portal/ClientAsk.jsx'; // the same client login: Ask for a post, into AI Marketing > Client projects (2026-12-08)
import ClientHome from './pages/portal/ClientHome.jsx'; // the "Social posts" client login's dashboard (2026-11-25)





// THE JOB PORTAL (2026-10-05): the customer's own portal, embedded at /jobs
// (backend utils/jobPortalEmbed.js). The morning's built-in /careers pages
// (pages/careers/) are no longer routed: /careers* forwards to /jobs.
import BRAND from './brand.js'; // NISH (IT staffing) only screens
import ForgotPassword from './pages/ForgotPassword.jsx';
import ClientPhoneLogin from './pages/ClientPhoneLogin.jsx';
import NewPassword from './pages/NewPassword.jsx';
// Super Admin "View as" (read-only): the picker and the banner on every page.
import { ViewAsBanner } from './components/ViewAs.jsx';
import ListMastersLoader from './components/ListMastersLoader.jsx'; // spec D / §18: Admin master lists -> dropdowns
// VENDOR PORTAL (P3): its own sign-in and its only page, outside the staff Shell.
import { useVendorRedirect } from './pages/vendor/vendorGate.js';
// PARTNER PORTAL (B7): agencies / freelancers — own sign-in, one page, outside the staff Shell.
import { usePartnerRedirect } from './pages/partner/partnerGate.js';
import { useAuth } from './context/AuthContext.jsx';
import ClientOnly from './pages/portal/ClientOnly.jsx'; // the client screens: a staff login goes to its own home (2026-12-08)

// EVERY OTHER SCREEN IS FETCHED THE FIRST TIME IT IS OPENED (2026-12-10). Before this, every login, a client included, downloaded the code
// of every staff page before its first screen. A new screen: add it here with lazy(), not with import. Kept as plain imports above: the
// frame (Shell), sign-in, the client screens and whatever is drawn outside <Routes>. After a deploy a tab that was already open asks for a
// file that is gone: ErrorBoundary.jsx reloads it once.
const OmniEntry = lazy(() => import('./components/outreach/OmniEntry.jsx')); // what the sidebar Omni-Channel opens (Green Start, 2026-10-21)
const OmniLegacyRedirect = lazy(() => import('./components/outreach/OmniEntry.jsx').then((m) => ({ default: m.OmniLegacyRedirect })));
const AppOmniEmbed = lazy(() => import('./components/omni/AppOmniEmbed.jsx')); // the Omni-Channel "Templates & campaigns" of one app, bare: the Job Portal's own button shows it (2026-11-19)
const OmniApp = lazy(() => import('./components/omni/OmniApp.jsx')); // Omni-Channel (the Green Start page tree, 2026-10-17; the five-hub OutreachHome.jsx is kept on disk for its parts)
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Requirements = lazy(() => import('./pages/Requirements.jsx'));
const RequirementDetail = lazy(() => import('./pages/RequirementDetail.jsx'));
const ClientJobPortal = lazy(() => import('./pages/ats/ClientJobPortal.jsx'));
const Clients = lazy(() => import('./pages/Clients.jsx'));
const ClientDetail = lazy(() => import('./pages/ClientDetail.jsx'));
const AgreementFlowPage = lazy(() => import('./pages/AgreementFlowPage.jsx'));
const AgreementFlowList = lazy(() => import('./pages/AgreementFlowPage.jsx').then((m) => ({ default: m.AgreementFlowList })));
const ClientDuplicates = lazy(() => import('./pages/ClientDuplicates.jsx'));
const ClientLoginsReview = lazy(() => import('./pages/ClientLoginsReview.jsx'));
const Agreements = lazy(() => import('./pages/Agreements.jsx'));
const Candidates = lazy(() => import('./pages/Candidates.jsx'));
const CandidateDetail = lazy(() => import('./pages/CandidateDetail.jsx'));
const CandidateDuplicates = lazy(() => import('./pages/CandidateDuplicates.jsx'));
const CandidateHome = lazy(() => import('./pages/CandidateHome.jsx'));
const AtsDashboard = lazy(() => import('./pages/ats/AtsDashboard.jsx'));
const Team = lazy(() => import('./pages/ats/Team.jsx'));
const GreenStartResponses = lazy(() => import('./pages/ats/GreenStartResponses.jsx')); // Reports & Team -> Green Start responses (2026-12-10)
const DailyReports = lazy(() => import('./pages/ats/DailyReports.jsx')); // Reports & Team -> Daily reports: every team's report of the day (2026-12-10)
const RecruiterHandover = lazy(() => import('./pages/ats/RecruiterHandover.jsx')); // Reports & Team -> Handover (2026-11-10)
const AiCallingPage = lazy(() => import('./components/aicalling/AiCallingPage.jsx')); // Exotel AI Calling (a tab of Reports & Team)
const FollowUpsRoute = lazy(() => import('./pages/ats/FollowUps.jsx').then((m) => ({ default: m.FollowUpsRoute })));
const DataQuality = lazy(() => import('./pages/ats/DataQuality.jsx')); // profile completeness, duplicates, stale profiles (2026-11-17)
const CallLists = lazy(() => import('./pages/ats/CallLists.jsx')); // a sheet of contacts split among recruiters, who call it from VICIdial (2026-11-17)
const InterviewCalendar = lazy(() => import('./pages/ats/InterviewCalendar.jsx'));
const ScheduledMessages = lazy(() => import('./pages/ats/ScheduledMessages.jsx'));
const CreateSchedule = lazy(() => import('./pages/ats/CreateSchedule.jsx')); // Scheduled Messages -> Create new schedule (2026-12-07) // Communication -> Scheduled Messages (2026-11-20)
const InterviewFeedback = lazy(() => import('./pages/ats/InterviewFeedback.jsx'));
const Offers = lazy(() => import('./pages/ats/Offers.jsx'));
const Joining = lazy(() => import('./pages/ats/Joining.jsx'));
const AtsWorkflow = lazy(() => import('./pages/ats/AtsWorkflow.jsx'));
const Search = lazy(() => import('./pages/ats/Search.jsx'));
const RecruiterHistory = lazy(() => import('./components/ats/RecruiterHistory.jsx')); // ATS History pages: recruiter, team lead, candidate
const TlHistory = lazy(() => import('./components/ats/TlHistory.jsx'));
const BdeHistory = lazy(() => import('./components/ats/BdeHistory.jsx'));
const CandidateHistoryPage = lazy(() => import('./components/ats/CandidateHistory.jsx'));
const AccountsDashboard = lazy(() => import('./pages/AccountsDashboard.jsx'));
const Employees = lazy(() => import('./pages/Employees.jsx'));
const EmployeeDetail = lazy(() => import('./pages/EmployeeDetail.jsx'));
const Attendance = lazy(() => import('./pages/Attendance.jsx'));
const EmployeeMonitoring = lazy(() => import('./pages/monitoring/EmployeeMonitoring.jsx')); // HRMS -> Employee Monitoring (2026-11-04)
const Leave = lazy(() => import('./pages/Leave.jsx'));
const Payroll = lazy(() => import('./pages/Payroll.jsx'));
const HrmsDashboard = lazy(() => import('./pages/hrms/HrmsDashboard.jsx'));
const PerformanceDevelopment = lazy(() => import('./pages/hrms/PerformanceDevelopment.jsx'));
const EmployeeServices = lazy(() => import('./pages/hrms/EmployeeServices.jsx'));
const Timesheet = lazy(() => import('./pages/hrms/Timesheet.jsx'));
const MyProfile = lazy(() => import('./pages/hrms/MyProfile.jsx'));
const OrgStructure = lazy(() => import('./pages/admin/OrgStructure.jsx'));
const OrgChart = lazy(() => import('./pages/admin/OrgChart.jsx')); // the whole company as a tree, with a way to message anyone on it
const OpenChat = lazy(() => import('./pages/OpenChat.jsx')); // where a "WhatsApp reply from <employee>" notification leads (picks the screen this login may use)
const Invoices = lazy(() => import('./pages/Invoices.jsx'));
const InvoiceDetail = lazy(() => import('./pages/InvoiceDetail.jsx'));
const Bank = lazy(() => import('./pages/Bank.jsx'));
const CrmPage = lazy(() => import('./pages/crm/CrmPage.jsx')); // the sales CRM (2026-11-02): Dashboard, Leads, Deals, Accounts & Contacts
const Office = lazy(() => import('./pages/Office.jsx'));
const JournalLedger = lazy(() => import('./pages/accounts/JournalLedger.jsx'));
const SmartPay = lazy(() => import('./pages/accounts/smartpay/SmartPay.jsx')); // Accounts > Smart Scan & Pay
const AtsReports = lazy(() => import('./pages/reports/AtsReports.jsx'));
const AtsReportsRedirect = lazy(() => import('./pages/reports/AtsReports.jsx').then((m) => ({ default: m.AtsReportsRedirect })));
const JobPortalReports = lazy(() => import('./pages/reports/JobPortalReports.jsx'));
const MyResults = lazy(() => import('./pages/reports/MyResults.jsx'));
const AccountsReports = lazy(() => import('./pages/reports/AccountsReports.jsx'));
const CompanySetup = lazy(() => import('./pages/admin/CompanySetup.jsx'));
const Departments = lazy(() => import('./pages/admin/Departments.jsx'));
const Positions = lazy(() => import('./pages/admin/Positions.jsx'));
const Users = lazy(() => import('./pages/admin/Users.jsx'));
const RoleCatalog = lazy(() => import('./pages/admin/RoleCatalog.jsx'));
const Integrations = lazy(() => import('./pages/admin/Integrations.jsx'));
const Notifications = lazy(() => import('./pages/admin/Notifications.jsx'));
const AuditLogs = lazy(() => import('./pages/admin/AuditLogs.jsx'));
const HrAuditChecks = lazy(() => import('./pages/admin/HrAuditChecks.jsx'));
const SystemSafety = lazy(() => import('./pages/admin/SystemSafety.jsx'));
const CredentialsVault = lazy(() => import('./pages/admin/CredentialsVault.jsx'));
const FitSettings = lazy(() => import('./components/resume/FitSettings.jsx')); // fit_: Admin → Fit settings
const AtsAlertSettings = lazy(() => import('./pages/admin/AtsAlertSettings.jsx')); // Admin → Step timing (dashboards)
const DataCleanup = lazy(() => import('./pages/admin/DataCleanup.jsx')); // Admin → Company Setup → Data cleanup (dashboards)
const CandidateFields = lazy(() => import('./pages/admin/CandidateFields.jsx')); // Admin → Company Setup → Candidate fields (custom fields on the profile)
const PipelineSettings = lazy(() => import('./pages/admin/PipelineSettings.jsx')); // Admin → Company Setup → Pipeline & checks (stage names, sub-statuses, share checklist)
const AtsPlusSettings = lazy(() => import('./pages/admin/AtsPlusSettings.jsx')); // Admin → Company Setup → ATS settings (market wave 2026-11-21: branches, forms, onboarding, integrations, privacy)
const BusinessDev = lazy(() => import('./components/atsPlus/BusinessDev.jsx')); // ATS -> Clients -> Business development (market wave 2026-11-21; not the CRM)
const SsoCallback = lazy(() => import('./components/atsPlus/SsoLogin.jsx').then((m) => ({ default: m.SsoCallback }))); // single sign-on: the IdP sends the browser back here
const Profile = lazy(() => import('./pages/admin/Profile.jsx'));
const JobPortalRedirect = lazy(() => import('./pages/JobPortalRedirect.jsx'));
const CallStart = lazy(() => import('./pages/CallStart.jsx')); // /call-start: one manual browser call from the Job Portal app (bare page)
const JobPortalLaunch = lazy(() => import('./pages/JobPortalLaunch.jsx')); // /sso/job-portal: the Job Portal already signed in with this login (2026-10-29)
const AgreementSigning = lazy(() => import('./pages/AgreementSigning.jsx'));
const AgreementStamp = lazy(() => import('./pages/AgreementStamp.jsx'));
const OfferSigning = lazy(() => import('./pages/OfferSigning.jsx')); // B3: the candidate's offer link (public)
const TalkLink = lazy(() => import('./pages/TalkLink.jsx')); // 2026-10-28: the candidate's free AI link (public)
const UpdateProfile = lazy(() => import('./pages/UpdateProfile.jsx')); // market wave B 03.17: the candidate's own profile-update link (public)
const ContractStaffX = lazy(() => import('./components/staffingX/ContractStaffX.jsx')); // ATS wave 2 X: Clients & Requirements > Contract staff
const AiGovernance = lazy(() => import('./components/mktb/AiGovernance.jsx')); // market wave B: Administration > ATS settings > AI governance & automation
const WalkinForm = lazy(() => import('./pages/WalkinForm.jsx')); // the walk-in candidate's QR form (public, 2026-12-05)
const JoiningLink = lazy(() => import('./pages/JoiningLink.jsx')); // client hiring: the candidate's joining-letter link (public)
const SelfBookPage = lazy(() => import('./pages/MktPublic.jsx').then((m) => ({ default: m.SelfBookPage }))); // market wave 2026-11-21: self-booking, tests, the careers site (public)
const TakeTestPage = lazy(() => import('./pages/MktPublic.jsx').then((m) => ({ default: m.TakeTestPage })));
const CareersSitePage = lazy(() => import('./pages/MktPublic.jsx').then((m) => ({ default: m.CareersSitePage })));
const SiteJobPage = lazy(() => import('./pages/MktPublic.jsx').then((m) => ({ default: m.SiteJobPage })));
const PreboardingPage = lazy(() => import('./pages/public/PublicPages.jsx').then((m) => ({ default: m.PreboardingPage }))); // market wave public pages (no login)
const StatusPage = lazy(() => import('./pages/public/PublicPages.jsx').then((m) => ({ default: m.StatusPage })));
const TrustPage = lazy(() => import('./pages/public/PublicPages.jsx').then((m) => ({ default: m.TrustPage })));
const SlaPage = lazy(() => import('./pages/public/PublicPages.jsx').then((m) => ({ default: m.SlaPage })));
const PrivacyNoticePage = lazy(() => import('./pages/public/PublicPages.jsx').then((m) => ({ default: m.PrivacyNoticePage })));
const VerifyPage = lazy(() => import('./pages/public/PublicPages.jsx').then((m) => ({ default: m.VerifyPage })));
const ClientPrivacy = lazy(() => import('./pages/public/ClientPrivacy.jsx')); // the client app's privacy policy, public (Google Play, 2026-12-08)
const InterviewPrepPage = lazy(() => import('./pages/InterviewPrepPage.jsx')); // the candidate's How-to-prepare page (public, signed link)
const PublicForm = lazy(() => import('./components/omni/crm/PublicForm.jsx')); // Omni-Channel Web Forms: the public capture form (no login)
const ClientReviewPage = lazy(() => import('./components/omni/marketing/ClientReviewPage.jsx')); // AI Marketing: the client's approval page (private link, no login)
const OurWorkPage = lazy(() => import('./components/omni/marketing/OurWorkPage.jsx')); // AI Marketing: the public "Our work" page (track record and portfolio, no login)
const CrmPortal = lazy(() => import('./pages/CrmPortal.jsx')); // CRM wave B: the customer / partner portal, its own login (routes/crmPortal.js)
const PlansMeetingPage = lazy(() => import('./components/omni/marketing/PlansMeetingPage.jsx')); // AI Marketing: the automated, spoken plans meeting a client opens from a WhatsApp link (private link or none, no login)
const ClientProjectPage = lazy(() => import('./components/omni/marketing/ClientProjectPage.jsx')); // AI Marketing: the client's project page: request form, progress, options to choose from (private link, no login)
const AgreementView = lazy(() => import('./pages/AgreementView.jsx'));
const SetPassword = lazy(() => import('./pages/SetPassword.jsx'));
const CompanyBridge = lazy(() => import('./pages/CompanyBridge.jsx')); // a separate company's address /bridge: TeamLink's Super Admin arrives from the Companies menu (2026-11-17)
const PortalInvite = lazy(() => import('./pages/PortalInvite.jsx'));
const HomeRoute = lazy(() => import('./pages/home/HomeRoute.jsx'));
const ViewAsPicker = lazy(() => import('./pages/admin/ViewAsPicker.jsx'));
const MasterLists = lazy(() => import('./pages/admin/MasterLists.jsx')); // spec D / §18: Admin → Master lists
const VendorLogin = lazy(() => import('./pages/vendor/VendorLogin.jsx'));
const VendorInvoices = lazy(() => import('./pages/vendor/VendorInvoices.jsx'));
const VendorPayments = lazy(() => import('./pages/vendor/VendorPayments.jsx'));
const VendorServices = lazy(() => import('./pages/vendor/VendorServices.jsx'));
const VendorDashboard = lazy(() => import('./pages/vendor/VendorDashboard.jsx'));
const AssetPortalDashboard = lazy(() => import('./pages/vendor/AssetPortalDashboard.jsx'));
const AssetPortalAssets = lazy(() => import('./pages/vendor/AssetPortalAssets.jsx'));
const AssetPortalRepairs = lazy(() => import('./pages/vendor/AssetPortalRepairs.jsx'));
const AssetPortalInvoices = lazy(() => import('./pages/vendor/AssetPortalInvoices.jsx'));
const AssetPortalBills = lazy(() => import('./pages/vendor/AssetPortalBills.jsx')); // My Bills: its own menu under Assets (28 Oct 2026)
const IdCardDashboard = lazy(() => import('./pages/vendor/IdCardDashboard.jsx'));
const IdCardRequests = lazy(() => import('./pages/vendor/IdCardRequests.jsx'));
const AirtelBills = lazy(() => import('./pages/vendor/AirtelBills.jsx'));
const AirtelHistory = lazy(() => import('./pages/vendor/AirtelHistory.jsx'));
const AirtelSims = lazy(() => import('./pages/vendor/AirtelSims.jsx'));
const VendorLogins = lazy(() => import('./pages/admin/VendorLogins.jsx')); // Admin → Company Setup → Vendor logins
const PartnerLogin = lazy(() => import('./pages/partner/PartnerLogin.jsx'));
const PartnerJobs = lazy(() => import('./pages/partner/PartnerJobs.jsx'));
const Partners = lazy(() => import('./pages/admin/Partners.jsx')); // Admin → Company Setup → Partners
const MessageTemplates = lazy(() => import('./pages/admin/MessageTemplates.jsx')); // Admin → Company Setup → Message templates
const FormerShell = lazy(() => import('./pages/FormerShell.jsx'));
// SOMEONE WHO HAS LEFT (Exited / Relieved): one limited page, nothing else (founder 2026-11-14) - their own attendance, leave records, offer and joining letter.

// Old /mobile (and /mobile?source=app) addresses land on the home screen; the query string is kept.
function MobileRedirect() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: '/', search }} replace />;
}

export default function App() {
  // A vendor signed in on this browser is kept inside the Vendor Portal: any
  // other address lands on /vendor/assets (the server refuses the APIs anyway).
  const vendorRedirect = useVendorRedirect();
  const partnerRedirect = usePartnerRedirect();
  const { user: signedIn } = useAuth();
  if (vendorRedirect) return <Navigate to={vendorRedirect} replace />;
  if (partnerRedirect) return <Navigate to={partnerRedirect} replace />;
  // before anything else loads: the staff screens would only be refused by the server
  if (signedIn && signedIn.role === 'FORMER_EMPLOYEE') return <Suspense fallback={<div className="loading-screen">Loading…</div>}><FormerShell /></Suspense>;
  return (
    <>
    <ViewAsBanner />
    <ListMastersLoader />
    {/* a screen outside the frame, while its file arrives; the screens inside the frame wait inside Shell.jsx, so the menu stays */}
    <Suspense fallback={<div className="loading-screen">Loading…</div>}>
    <Routes>
      <Route path="/login" element={<Login />} />
      {/* Forgot password (2026-10-12). /new-password, NOT /reset-password: that path is the Job Portal's. */}
      <Route path="/forgot-password" element={<ForgotPassword />} />
      {/* Mobile number + code, for the digital marketing client (2026-12-19) */}
      <Route path="/phone-login" element={<ClientPhoneLogin />} />
      <Route path="/new-password" element={<NewPassword />} />
      <Route path="/bridge" element={<CompanyBridge />} />
      {/* Vendor Portal — separate login, own top bar, no sidebar. */}
      {/* Partner Portal (B7) — separate login, own top bar, no sidebar. */}
      <Route path="/partner-login" element={<PartnerLogin />} />
      <Route path="/partner/jobs" element={<PartnerJobs />} />
      <Route path="/partner/*" element={<Navigate to="/partner/jobs" replace />} />
      <Route path="/partner" element={<Navigate to="/partner/jobs" replace />} />
      <Route path="/vendor-login" element={<VendorLogin />} />
      <Route path="/vendor/dashboard" element={<VendorDashboard />} />
      <Route path="/vendor/invoices" element={<VendorInvoices />} />
      <Route path="/vendor/payments" element={<VendorPayments />} />
      <Route path="/vendor/services" element={<VendorServices />} />
      {/* the fourth module used to be called Purchase Orders (before 2026-10-23): an old bookmark lands on its new page */}
      <Route path="/vendor/purchase-orders" element={<Navigate to="/vendor/services" replace />} />
      {/* The Assets Vendor Portal (2026-10-19): the four pages an ASSET vendor sees instead of the four above (the shell sends a vendor to its own portal). */}
      <Route path="/vendor/asset-portal/dashboard" element={<AssetPortalDashboard />} />
      <Route path="/vendor/asset-portal/assets" element={<AssetPortalAssets />} />
      <Route path="/vendor/asset-portal/orders" element={<Navigate to="/vendor/asset-portal/invoices?tab=orders" replace />} />
      <Route path="/vendor/asset-portal/repairs" element={<AssetPortalRepairs />} />
      <Route path="/vendor/asset-portal/history" element={<Navigate to="/vendor/asset-portal/repairs?tab=history" replace />} />
      <Route path="/vendor/asset-portal/invoices" element={<AssetPortalInvoices />} />
      <Route path="/vendor/asset-portal/bills" element={<AssetPortalBills />} />
      {/* The ID Card Vendor Portal (2026-10-19): the Dashboard + the four modules (one screen, four views) in the vendor sidebar. */}
      <Route path="/vendor/idcard-portal/dashboard" element={<IdCardDashboard />} />
      <Route path="/vendor/idcard-portal/requests" element={<IdCardRequests />} />
      <Route path="/vendor/idcard-portal/pending" element={<IdCardRequests />} />
      <Route path="/vendor/idcard-portal/completed" element={<IdCardRequests />} />
      <Route path="/vendor/idcard-portal/delivered" element={<IdCardRequests />} />
      {/* The Airtel Bills Portal (2026-10-19): the three pages of a telecom vendor (Bills, Monthly History, SIMs) in the same vendor sidebar. */}
      <Route path="/vendor/airtel-portal/bills" element={<AirtelBills />} />
      <Route path="/vendor/airtel-portal/history" element={<AirtelHistory />} />
      <Route path="/vendor/airtel-portal/sims" element={<AirtelSims />} />
      {/* The vendor portal has exactly four modules (2026-10-19). The old addresses (assets, documents, profile, /m/...) lead to the Dashboard. */}
      <Route path="/vendor/*" element={<Navigate to="/vendor/dashboard" replace />} />
      <Route path="/vendor" element={<Navigate to="/vendor/dashboard" replace />} />

      {/* Public home page. A logged-out "/" shows it too (ProtectedRoute). */}
      <Route path="/home" element={<HomeRoute />} />

      {/* Public Job Portal — no login required.
          /job-portal/ is the stable route for the real TeamLink Job Portal (the
          self-contained app served from frontend/public/job-portal/index.html).
          This React route only catches the no-trailing-slash form; see
          JobPortalRedirect.jsx. /careers is kept as an alias of it so that
          existing "Job Portal (public)" links land on the real portal, while the
          database-backed careers list still lives at /careers/classic and its
          deep links (/careers/:id, /careers/my-applications) are untouched. */}
      {/* BUILT IN (2026-10-05): /careers IS the TeamLink Job Portal now — on this
          site, on this database (pages/careers/, backend routes/careersPublic.js).
          /job-portal and /careers/classic are old links and land on it. */}
      {/* EMBEDDED (2026-10-05): the job portal is /jobs (the customer's own
          portal, served by the backend). Every old link forwards there. */}
      <Route path="/job-portal" element={<JobPortalRedirect />} />
      <Route path="/careers" element={<JobPortalRedirect />} />
      <Route path="/careers/classic" element={<JobPortalRedirect />} />
      <Route path="/careers/:id" element={<JobPortalRedirect />} />

      {/* Client-facing agreement signing link — no login, token is the key */}
      <Route path="/agreement/:token/stamp" element={<AgreementStamp />} />
      <Route path="/agreement/:token" element={<AgreementSigning />} />
      <Route path="/offer/:token" element={<OfferSigning />} />
      <Route path="/preboarding/:token" element={<PreboardingPage />} />
      <Route path="/sso/callback" element={<SsoCallback />} />
      <Route path="/verify/:token" element={<VerifyPage />} />
      <Route path="/status" element={<StatusPage />} />
      <Route path="/trust" element={<TrustPage />} />
      <Route path="/sla" element={<SlaPage />} />
      <Route path="/privacy-notice" element={<PrivacyNoticePage />} />
      <Route path="/privacy/social-posts" element={<ClientPrivacy />} />
      <Route path="/talk/:token" element={<TalkLink />} />
      <Route path="/joining/:token" element={<JoiningLink />} />
      <Route path="/walkin/:code" element={<WalkinForm />} />
      <Route path="/update-profile/:token" element={<UpdateProfile />} />
      <Route path="/prep/:token" element={<InterviewPrepPage />} />
      {/* market wave 2026-11-21 (routes/mktPublic.js): the candidate picks an interview time, takes a test; the agency careers site and its job / apply page */}
      <Route path="/book/:token" element={<SelfBookPage />} />
      <Route path="/test/:token" element={<TakeTestPage />} />
      <Route path="/site" element={<CareersSitePage />} />
      <Route path="/site/job/:id" element={<SiteJobPage />} />
      <Route path="/forms-public/:token" element={<PublicForm />} />
      {/* AI Marketing client approval: the client opens a private link, no login (marketing/clientReview.js) */}
      <Route path="/client-review/:token" element={<ClientReviewPage />} />
      <Route path="/client-project/:token" element={<ClientProjectPage />} />
      <Route path="/our-work" element={<OurWorkPage />} />
      <Route path="/crm-portal" element={<CrmPortal />} />
      <Route path="/plans-meeting" element={<PlansMeetingPage />} />
      <Route path="/plans-meeting/:token" element={<PlansMeetingPage />} />
      <Route path="/m/:shortId" element={<PlansMeetingPage />} />

      {/* New employee sign-in link — single-use, expiring, no login required */}
      <Route path="/set-password/:token" element={<SetPassword />} />
      {/* Candidate "Invite to portal" link — email confirmed by a code first (spec B2) */}
      <Route path="/portal-invite/:token" element={<PortalInvite />} />

      {/* Omni-Channel full page (founder 2026-10-29: "full page open avali ... logins adakunda"): the sidebar Omni-Channel opens this in its own tab -
          Green Start alone over the whole window with its own sidebar, already signed in (no TeamLink sidebar / header around it). */}
      <Route path="/green-start" element={<ProtectedRoute><OmniEntry full /></ProtectedRoute>} />
      {/* AI Marketing, bare (2026-11-16): the screens Green Start shows inside its own "AI Marketing" page (an iframe: no TeamLink sidebar, no tab bar). Same sign-in as the rest of TeamLink. */}
      <Route path="/embed/app-omni/:app" element={<ProtectedRoute><AppOmniEmbed /></ProtectedRoute>} />
      <Route path="/embed/ai-marketing" element={<ProtectedRoute><OmniApp embedded /></ProtectedRoute>} />
      <Route path="/embed/ai-marketing/:view" element={<ProtectedRoute><OmniApp embedded /></ProtectedRoute>} />
      {/* The Job Portal already signed in with the TeamLink login (founder 2026-10-29: recruiters get no separate login). */}
      <Route path="/sso/job-portal" element={<ProtectedRoute><JobPortalLaunch /></ProtectedRoute>} />
      {/* One manual browser call started from the Job Portal app: /call-start?candidateId=..&applicationId=..&name=.. (bare page, own softphone, same checks) */}
      <Route path="/call-start" element={<ProtectedRoute><CallStart /></ProtectedRoute>} />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <BrowserCallProvider><Shell /><CallBar /></BrowserCallProvider>
          </ProtectedRoute>
        }
      >
        <Route index element={<Dashboard />} />
        {/* /mobile was the Mobile Home screen (removed 2026-11-18). The Android app and apps installed before then still open it: they go to the normal home screen. */}
        <Route path="mobile" element={<MobileRedirect />} />

        {/* HRMS — matches the prototype's 6-item sidebar; the long tail of
            sub-features lives as tabs inside Performance & Development and
            Employee Services (see those two pages). */}
        {/* The "Monthly summary" tab was removed here (founder 2026-12-05). Its screen (pages/hrms/HrSummary.jsx) and /api/hr-summary are kept. */}
        <Route path="hrms" element={<HrmsDashboard />} />
        {/* Moved to Administration -> Positions & Seat History (Seat History tab). */}
        <Route path="hrms/seat-history" element={<Navigate to="/admin/positions?tab=history" replace />} />
        <Route path="employees" element={<Employees />} />
        <Route path="employees/:id" element={<EmployeeDetail />} />
        <Route path="attendance" element={<Attendance />} />
        <Route path="monitoring" element={<EmployeeMonitoring />} />
        <Route path="leave" element={<Leave />} />
        <Route path="payroll" element={<Payroll />} />
        <Route path="performance" element={<PerformanceDevelopment />} />
        <Route path="employee-services" element={<EmployeeServices />} />
        <Route path="doc-register" element={<Navigate to="/employee-services?tab=documents" replace />} />
        {/* Timesheet is a tab of Employee Services AND a screen of its own, so
            it stays bookmarkable — the same convention Agreements, Offers and
            Joining follow. It is not listed in the sidebar, which keeps the
            prototype's six HRMS entries. */}
        <Route path="timesheet" element={<Timesheet standalone />} />
        <Route path="my-profile" element={<MyProfile />} />

        {/* ATS */}
        <Route path="requirements" element={<Requirements />} />
        {/* OMNI-CHANNEL outreach (2026-10-14): one sidebar entry, its areas are tabs inside the page. */}
        {/* 2026-10-21: clicking Omni-Channel opens the founder's Green Start product (components/outreach/OmniEntry.jsx -> GreenStart.jsx) for the logins that may
            open it; the others, and anybody who types /omni-channel-native/..., get the native Omni-Channel pages (nothing was deleted). */}
        <Route path="omni" element={<OmniEntry />} />
        <Route path="omni-channel" element={<OmniEntry />} />
        <Route path="omni-channel/:hub" element={<OmniLegacyRedirect />} />
        <Route path="omni-channel/:hub/:view" element={<OmniLegacyRedirect />} />
        <Route path="omni-channel-native" element={<OmniApp />} />
        <Route path="omni-channel-native/:hub" element={<OmniApp />} />
        <Route path="omni-channel-native/:hub/:view" element={<OmniApp />} />
        {/* The Job Portal is candidate INTAKE (2026-09-29): its applications /
            screening / Send to ATS view is Candidates & Pipeline → Job Portal
            Candidates. The old workspace URL redirects there. A static
            segment, so it is matched ahead of requirements/:id. */}
        <Route path="requirements/job-portal" element={<Navigate to="/candidates?view=job-portal" replace />} />
        <Route path="requirements/:id" element={<RequirementDetail />} />
        {/* The CLIENT-facing view is a DIFFERENT screen on a different route
            with a different permission (requirements/Client Job Portal), so a
            client can never land on the internal workspace above. */}
        <Route path="client-portal" element={<ClientJobPortal />} />
        {/* The "Social posts" client login (the phone app's client login, 2026-11-25): posts to approve / approved and posted / their social accounts. */}
        <Route path="client-home" element={<ClientOnly><ClientHome /></ClientOnly>} />
        <Route path="client-posts" element={<ClientOnly><ClientPosts /></ClientOnly>} />
        <Route path="client-accounts" element={<ClientOnly><ClientAccounts /></ClientOnly>} />
        <Route path="client-leads" element={<ClientOnly><ClientLeads /></ClientOnly>} />
        <Route path="client-plan" element={<ClientOnly><ClientPlan /></ClientOnly>} />
        <Route path="client-reports" element={<ClientOnly><ClientReports /></ClientOnly>} />
        <Route path="client-ask" element={<ClientOnly><ClientAsk /></ClientOnly>} />
        <Route path="client-brand" element={<ClientOnly><ClientBrand /></ClientOnly>} />
        <Route path="client-delete" element={<ClientOnly><ClientDelete /></ClientOnly>} />
        {/* Clients · Requirements · Agreements · Job Portal are one module;
            each tab keeps its own route so it stays bookmarkable. Job Portal
            is another agent's screen — see components/ClientModuleTabs.jsx. */}
        <Route path="clients" element={<Clients />} />
        <Route path="clients/duplicates" element={<ClientDuplicates />} />
        <Route path="clients/bd" element={<BusinessDev />} />
        {/* Client portal logins: quarterly review + Admin queue (spec B1/B2) */}
        <Route path="clients/portal-logins" element={<ClientLoginsReview />} />
        <Route path="clients/:id" element={<ClientDetail />} />
        {/* Agreement steps (2026-10-13): Purna Sir's page + "waiting for you" - opened from the bell and the dashboard, no sidebar entry. */}
        <Route path="tax-billing" element={<AgreementFlowList />} />
        <Route path="tax-billing/:id" element={<AgreementFlowPage />} />
        <Route path="agreements" element={<Agreements />} />
        {/* NISH only (founder 2026-11-25): TeamLink has no contract staff, the old address opens Clients */}
        <Route path="ats/contract-staff" element={BRAND.itStaffing ? <ContractStaffX /> : <Navigate to="/clients" replace />} />
        {/* One agreement: client login, its BDE, Accounts, Admin (routes/agreementSeal.js decides). */}
        <Route path="agreements/:clientId" element={<AgreementView />} />
        <Route path="candidates" element={<Candidates />} />
        <Route path="candidates/duplicates" element={<CandidateDuplicates />} />
        <Route path="candidates/:id" element={<CandidateDetail />} />
        {/* Where a signed-in candidate lands (identity.js WORKSPACE_HOME).
            The route did not exist, so logging in as one hit a dead page. */}
        <Route path="my-applications" element={<CandidateHome />} />
        <Route path="ats/team" element={<Team />} />
        <Route path="ats/daily-reports" element={<DailyReports />} />
        <Route path="ats/green-start" element={<GreenStartResponses />} />
        <Route path="ats/handover" element={<RecruiterHandover />} />
        <Route path="ats/ai-calling" element={<AiCallingPage />} />
        {/* ATS → Reports & Team → Settings: links to Administration only (layout v3). */}
        <Route path="ats/settings" element={<Navigate to="/admin/company" replace />} />
        {/* NOT a seventh sidebar module (§1) — Follow-ups is reached from the
            ATS Dashboard and from Recruiter & BDE, which is where §31/§32 put
            it. Routed so those links have somewhere to go. */}
        <Route path="ats/followups" element={<FollowUpsRoute />} />
        <Route path="ats/call-lists" element={<CallLists />} />
        <Route path="ats/data-quality" element={<DataQuality />} />
        <Route path="ats/calendar" element={<InterviewCalendar />} />
        <Route path="ats/scheduled-messages/new" element={<CreateSchedule />} />
        {/* the Interview Dashboard is off the menu (founder 2026-12-09: "remove this"); an old link opens the Interview Calendar */}
        <Route path="ats/interview-dashboard" element={<Navigate to="/ats/calendar" replace />} />
        <Route path="ats/scheduled-messages" element={<ScheduledMessages />} />
        {/* Interviews & Joining: Interview Calendar (above) - Interview Feedback
            - Offers - Joining - Internal Hiring */}
        <Route path="ats/interview-feedback" element={<InterviewFeedback />} />
        <Route path="ats/offers" element={<Offers />} />
        <Route path="ats/joining" element={<Joining />} />
        {/* Internal Hiring is NOT a separate module (the user's rule, 2026-09-29):
            it runs inside Jobs / Requirements and Candidates. Old links land on
            the internal requirements. */}
        <Route path="ats/internal-hiring" element={<Navigate to="/requirements?type=internal" replace />} />
        {/* The actual workflow with live counts per box (ATS Dashboard "See workflow"). */}
        <Route path="ats/workflow" element={<AtsWorkflow />} />
        <Route path="ats/search" element={<Search />} />
        <Route path="ats/history/recruiter/:id" element={<RecruiterHistory />} />
        <Route path="ats/history/tl/:id" element={<TlHistory />} />
        <Route path="ats/history/bde/:id" element={<BdeHistory />} />
        <Route path="ats/history/candidate/:id" element={<CandidateHistoryPage />} />
        <Route path="ats/dashboard" element={<AtsDashboard />} />
        {/* An ATS-side address for the reports, kept working: it lands on
            Reports -> ATS Reports with its ?tab= intact. */}
        <Route path="ats/reports" element={<AtsReportsRedirect />} />

        {/* These three tabs have real screens now: Agreements ships with the
            Clients & Requirements module, Job Portal / Integrations is the
            Integrations screen, and Internal Hiring is routed above. */}
        <Route path="ats/agreements" element={<Agreements />} />
        <Route path="ats/job-portal" element={<Integrations />} />

        {/* CRM (2026-11-02) */}
        <Route path="crm" element={<Navigate to="/crm/dashboard" replace />} />
        <Route path="crm/:page" element={<CrmPage />} />
        <Route path="crm/staffing/:spage" element={<CrmPage />} /> {/* the Client (staffing) CRM, 2026-12-01 */}
        <Route path="crm/staffing" element={<Navigate to="/crm/staffing/overview" replace />} />

        {/* Accounts */}
        <Route path="invoices" element={<Invoices />} />
        <Route path="invoices/:id" element={<InvoiceDetail />} />
        <Route path="bank" element={<Bank />} />
        <Route path="office" element={<Office />} />
        <Route path="accounts/dashboard" element={<AccountsDashboard />} />
        <Route path="accounts/journal" element={<JournalLedger />} />
        <Route path="accounts/smart-pay" element={<SmartPay />} />
        {/* Signed client agreements for the accounts desk (read-only). */}
        <Route path="accounts/agreements" element={<Agreements />} />

        {/* Reports */}
        {/* ATS Reports: every ATS report is a tab inside this one page. */}
        <Route path="reports/ats" element={<AtsReports />} />
        <Route path="reports/job-portal" element={<JobPortalReports />} />
        <Route path="reports/my-results" element={<MyResults />} />
        <Route path="reports/accounts" element={<AccountsReports />} />

        {/* Administration */}
        <Route path="admin/company" element={<CompanySetup />} />
        <Route path="admin/departments" element={<Departments />} />
        <Route path="admin/positions" element={<Positions />} />
        <Route path="admin/users" element={<Users />} />
        <Route path="admin/view-as" element={<ViewAsPicker />} />
        <Route path="admin/roles" element={<RoleCatalog />} />
        <Route path="admin/integrations" element={<Integrations />} />
        {/* The prototype files Organization Structure under Administration; it
            also stays a tab inside Performance & Development. */}
        <Route path="admin/org-structure" element={<OrgStructure />} />
        <Route path="admin/org-chart" element={<OrgChart />} />
        <Route path="open/chat/:kind/:id" element={<OpenChat />} />
        <Route path="admin/notifications" element={<Notifications />} />
        <Route path="admin/audit" element={<AuditLogs />} />
        <Route path="admin/hr-audit" element={<HrAuditChecks />} />
        <Route path="admin/system" element={<SystemSafety />} />
        <Route path="admin/fit" element={<FitSettings />} />
        <Route path="admin/master-lists" element={<MasterLists />} />
        <Route path="admin/step-timing" element={<AtsAlertSettings />} />
        <Route path="admin/data-cleanup" element={<DataCleanup />} />
        <Route path="admin/candidate-fields" element={<CandidateFields />} />
        <Route path="admin/pipeline" element={<PipelineSettings />} />
        <Route path="admin/ai-governance" element={<AiGovernance />} />
        <Route path="admin/ats-settings" element={<AtsPlusSettings />} />
        <Route path="admin/vendor-logins" element={<VendorLogins />} />
        <Route path="admin/credentials" element={<CredentialsVault />} />
        <Route path="admin/partners" element={<Partners />} />
        <Route path="admin/message-templates" element={<MessageTemplates />} />
        <Route path="admin/alerts" element={<Navigate to="/admin/step-timing" replace />} />
        <Route path="admin/profile" element={<Profile />} />
        {/* A section's bare address opens its dashboard, and an address that
            matches nothing goes home instead of drawing an empty page. */}
        <Route path="ats" element={<Navigate to="/ats/dashboard" replace />} />
        <Route path="accounts" element={<Navigate to="/accounts/dashboard" replace />} />
        <Route path="reports" element={<Navigate to="/reports/ats" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
    </Suspense>
    </>
  );
}
