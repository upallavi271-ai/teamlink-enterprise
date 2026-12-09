import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Shell from './components/Shell.jsx';
import './atsI18nZ.js'; // the ATS screens' words in Telugu / Hindi (13.06, ATS wave 2 Z)
import BrowserCallProvider from './components/browsercall/CallProvider.jsx'; // manual browser calling: one softphone for the whole app
import CallBar from './components/browsercall/CallBar.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import OmniEntry, { OmniLegacyRedirect } from './components/outreach/OmniEntry.jsx'; // what the sidebar Omni-Channel opens (Green Start, 2026-10-21)
import AppOmniEmbed from './components/omni/AppOmniEmbed.jsx'; // the Omni-Channel "Templates & campaigns" of one app, bare: the Job Portal's own button shows it (2026-11-19)
import OmniApp from './components/omni/OmniApp.jsx'; // Omni-Channel (the Green Start page tree, 2026-10-17; the five-hub OutreachHome.jsx is kept on disk for its parts)
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';

import Requirements from './pages/Requirements.jsx';
import RequirementDetail from './pages/RequirementDetail.jsx';
import ClientJobPortal from './pages/ats/ClientJobPortal.jsx';
import ClientLeads from './pages/portal/ClientLeads.jsx'; // the same client login: their own enquiries (2026-11-27)
import ClientPosts from './pages/portal/ClientPosts.jsx'; // the "Social posts" client login's screens (2026-11-25)
import ClientAccounts from './pages/portal/ClientAccounts.jsx';
import ClientPlan from './pages/portal/ClientPlan.jsx'; // the same client login: My plan, the free week, paying online (2026-12-08)
import ClientReports from './pages/portal/ClientReports.jsx'; // the same client login: the monthly reports the team shared (2026-12-08)
import ClientBrand from './pages/portal/ClientBrand.jsx'; // the same client login: Brand kit, its logo + colours for every new request (2026-12-08)
import ClientAsk from './pages/portal/ClientAsk.jsx'; // the same client login: Ask for a post, into AI Marketing > Client projects (2026-12-08)
import ClientHome from './pages/portal/ClientHome.jsx'; // the "Social posts" client login's dashboard (2026-11-25)
import Clients from './pages/Clients.jsx';
import ClientDetail from './pages/ClientDetail.jsx';
import AgreementFlowPage, { AgreementFlowList } from './pages/AgreementFlowPage.jsx';
import ClientDuplicates from './pages/ClientDuplicates.jsx';
import ClientLoginsReview from './pages/ClientLoginsReview.jsx';
import Agreements from './pages/Agreements.jsx';
import Candidates from './pages/Candidates.jsx';
import CandidateDetail from './pages/CandidateDetail.jsx';
import CandidateDuplicates from './pages/CandidateDuplicates.jsx';
import CandidateHome from './pages/CandidateHome.jsx';
import AtsDashboard from './pages/ats/AtsDashboard.jsx';
import Team from './pages/ats/Team.jsx';
import RecruiterHandover from './pages/ats/RecruiterHandover.jsx'; // Reports & Team -> Handover (2026-11-10)
import AiCallingPage from './components/aicalling/AiCallingPage.jsx'; // Exotel AI Calling (a tab of Reports & Team)
import { FollowUpsRoute } from './pages/ats/FollowUps.jsx';
import DataQuality from './pages/ats/DataQuality.jsx'; // profile completeness, duplicates, stale profiles (2026-11-17)
import CallLists from './pages/ats/CallLists.jsx'; // a sheet of contacts split among recruiters, who call it from VICIdial (2026-11-17)
import InterviewCalendar from './pages/ats/InterviewCalendar.jsx';
import ScheduledMessages from './pages/ats/ScheduledMessages.jsx';
import CreateSchedule from './pages/ats/CreateSchedule.jsx'; // Scheduled Messages -> Create new schedule (2026-12-07) // Communication -> Scheduled Messages (2026-11-20)
import InterviewFeedback from './pages/ats/InterviewFeedback.jsx';
import Offers from './pages/ats/Offers.jsx';
import Joining from './pages/ats/Joining.jsx';
import AtsWorkflow from './pages/ats/AtsWorkflow.jsx';
import Search from './pages/ats/Search.jsx';
import RecruiterHistory from './components/ats/RecruiterHistory.jsx'; // ATS History pages: recruiter, team lead, candidate
import TlHistory from './components/ats/TlHistory.jsx';
import BdeHistory from './components/ats/BdeHistory.jsx';
import CandidateHistoryPage from './components/ats/CandidateHistory.jsx';
import AccountsDashboard from './pages/AccountsDashboard.jsx';

import Employees from './pages/Employees.jsx';
import EmployeeDetail from './pages/EmployeeDetail.jsx';
import Attendance from './pages/Attendance.jsx';
import EmployeeMonitoring from './pages/monitoring/EmployeeMonitoring.jsx'; // HRMS -> Employee Monitoring (2026-11-04)
import Leave from './pages/Leave.jsx';
import Payroll from './pages/Payroll.jsx';
import HrmsDashboard from './pages/hrms/HrmsDashboard.jsx';
import PerformanceDevelopment from './pages/hrms/PerformanceDevelopment.jsx';
import EmployeeServices from './pages/hrms/EmployeeServices.jsx';
import Timesheet from './pages/hrms/Timesheet.jsx';
import MyProfile from './pages/hrms/MyProfile.jsx';
import OrgStructure from './pages/admin/OrgStructure.jsx';
import OrgChart from './pages/admin/OrgChart.jsx'; // the whole company as a tree, with a way to message anyone on it
import OpenChat from './pages/OpenChat.jsx'; // where a "WhatsApp reply from <employee>" notification leads (picks the screen this login may use)

import Invoices from './pages/Invoices.jsx';
import InvoiceDetail from './pages/InvoiceDetail.jsx';
import Bank from './pages/Bank.jsx';
import CrmPage from './pages/crm/CrmPage.jsx'; // the sales CRM (2026-11-02): Dashboard, Leads, Deals, Accounts & Contacts
import Office from './pages/Office.jsx';
import JournalLedger from './pages/accounts/JournalLedger.jsx';

import AtsReports, { AtsReportsRedirect } from './pages/reports/AtsReports.jsx';
import JobPortalReports from './pages/reports/JobPortalReports.jsx';
import MyResults from './pages/reports/MyResults.jsx';
import AccountsReports from './pages/reports/AccountsReports.jsx';

import CompanySetup from './pages/admin/CompanySetup.jsx';
import Departments from './pages/admin/Departments.jsx';
import Positions from './pages/admin/Positions.jsx';
import Users from './pages/admin/Users.jsx';
import RoleCatalog from './pages/admin/RoleCatalog.jsx';
import Integrations from './pages/admin/Integrations.jsx';
import Notifications from './pages/admin/Notifications.jsx';
import AuditLogs from './pages/admin/AuditLogs.jsx';
import HrAuditChecks from './pages/admin/HrAuditChecks.jsx';
import SystemSafety from './pages/admin/SystemSafety.jsx';
import CredentialsVault from './pages/admin/CredentialsVault.jsx';
import FitSettings from './components/resume/FitSettings.jsx'; // fit_: Admin → Fit settings
import AtsAlertSettings from './pages/admin/AtsAlertSettings.jsx'; // Admin → Step timing (dashboards)
import DataCleanup from './pages/admin/DataCleanup.jsx'; // Admin → Company Setup → Data cleanup (dashboards)
import CandidateFields from './pages/admin/CandidateFields.jsx'; // Admin → Company Setup → Candidate fields (custom fields on the profile)
import PipelineSettings from './pages/admin/PipelineSettings.jsx'; // Admin → Company Setup → Pipeline & checks (stage names, sub-statuses, share checklist)
import AtsPlusSettings from './pages/admin/AtsPlusSettings.jsx'; // Admin → Company Setup → ATS settings (market wave 2026-11-21: branches, forms, onboarding, integrations, privacy)
import BusinessDev from './components/atsPlus/BusinessDev.jsx'; // ATS -> Clients -> Business development (market wave 2026-11-21; not the CRM)
import { SsoCallback } from './components/atsPlus/SsoLogin.jsx'; // single sign-on: the IdP sends the browser back here
import Profile from './pages/admin/Profile.jsx';

// THE JOB PORTAL (2026-10-05): the customer's own portal, embedded at /jobs
// (backend utils/jobPortalEmbed.js). The morning's built-in /careers pages
// (pages/careers/) are no longer routed: /careers* forwards to /jobs.
import JobPortalRedirect from './pages/JobPortalRedirect.jsx';
import CallStart from './pages/CallStart.jsx'; // /call-start: one manual browser call from the Job Portal app (bare page)
import JobPortalLaunch from './pages/JobPortalLaunch.jsx'; // /sso/job-portal: the Job Portal already signed in with this login (2026-10-29)
import AgreementSigning from './pages/AgreementSigning.jsx';
import AgreementStamp from './pages/AgreementStamp.jsx';
import OfferSigning from './pages/OfferSigning.jsx'; // B3: the candidate's offer link (public)
import TalkLink from './pages/TalkLink.jsx'; // 2026-10-28: the candidate's free AI link (public)
import UpdateProfile from './pages/UpdateProfile.jsx'; // market wave B 03.17: the candidate's own profile-update link (public)
import BRAND from './brand.js'; // NISH (IT staffing) only screens
import ContractStaffX from './components/staffingX/ContractStaffX.jsx'; // ATS wave 2 X: Clients & Requirements > Contract staff
import AiGovernance from './components/mktb/AiGovernance.jsx'; // market wave B: Administration > ATS settings > AI governance & automation
import WalkinForm from './pages/WalkinForm.jsx'; // the walk-in candidate's QR form (public, 2026-12-05)
import JoiningLink from './pages/JoiningLink.jsx'; // client hiring: the candidate's joining-letter link (public)
import { SelfBookPage, TakeTestPage, CareersSitePage, SiteJobPage } from './pages/MktPublic.jsx'; // market wave 2026-11-21: self-booking, tests, the careers site (public)
import { PreboardingPage, StatusPage, TrustPage, SlaPage, PrivacyNoticePage, VerifyPage } from './pages/public/PublicPages.jsx'; // market wave public pages (no login)
import ClientPrivacy from './pages/public/ClientPrivacy.jsx'; // the client app's privacy policy, public (Google Play, 2026-12-08)
import InterviewPrepPage from './pages/InterviewPrepPage.jsx'; // the candidate's How-to-prepare page (public, signed link)
import PublicForm from './components/omni/crm/PublicForm.jsx'; // Omni-Channel Web Forms: the public capture form (no login)
import ClientReviewPage from './components/omni/marketing/ClientReviewPage.jsx'; // AI Marketing: the client's approval page (private link, no login)
import OurWorkPage from './components/omni/marketing/OurWorkPage.jsx'; // AI Marketing: the public "Our work" page (track record and portfolio, no login)
import CrmPortal from './pages/CrmPortal.jsx'; // CRM wave B: the customer / partner portal, its own login (routes/crmPortal.js)
import PlansMeetingPage from './components/omni/marketing/PlansMeetingPage.jsx'; // AI Marketing: the automated, spoken plans meeting a client opens from a WhatsApp link (private link or none, no login)
import ClientProjectPage from './components/omni/marketing/ClientProjectPage.jsx'; // AI Marketing: the client's project page: request form, progress, options to choose from (private link, no login)
import AgreementView from './pages/AgreementView.jsx';
import SetPassword from './pages/SetPassword.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import NewPassword from './pages/NewPassword.jsx';
import CompanyBridge from './pages/CompanyBridge.jsx'; // a separate company's address /bridge: TeamLink's Super Admin arrives from the Companies menu (2026-11-17)
import PortalInvite from './pages/PortalInvite.jsx';
import HomeRoute from './pages/home/HomeRoute.jsx';
// Super Admin "View as" (read-only): the picker and the banner on every page.
import ViewAsPicker from './pages/admin/ViewAsPicker.jsx';
import { ViewAsBanner } from './components/ViewAs.jsx';
import ListMastersLoader from './components/ListMastersLoader.jsx'; // spec D / §18: Admin master lists -> dropdowns
import MasterLists from './pages/admin/MasterLists.jsx'; // spec D / §18: Admin → Master lists
// VENDOR PORTAL (P3): its own sign-in and its only page, outside the staff Shell.
import VendorLogin from './pages/vendor/VendorLogin.jsx';
import VendorInvoices from './pages/vendor/VendorInvoices.jsx';
import VendorPayments from './pages/vendor/VendorPayments.jsx';
import VendorServices from './pages/vendor/VendorServices.jsx';
import VendorDashboard from './pages/vendor/VendorDashboard.jsx';
import AssetPortalDashboard from './pages/vendor/AssetPortalDashboard.jsx';
import AssetPortalAssets from './pages/vendor/AssetPortalAssets.jsx';
import AssetPortalRepairs from './pages/vendor/AssetPortalRepairs.jsx';
import AssetPortalInvoices from './pages/vendor/AssetPortalInvoices.jsx';
import AssetPortalBills from './pages/vendor/AssetPortalBills.jsx'; // My Bills: its own menu under Assets (28 Oct 2026)
import IdCardDashboard from './pages/vendor/IdCardDashboard.jsx';
import IdCardRequests from './pages/vendor/IdCardRequests.jsx';
import AirtelBills from './pages/vendor/AirtelBills.jsx';
import AirtelHistory from './pages/vendor/AirtelHistory.jsx';
import AirtelSims from './pages/vendor/AirtelSims.jsx';
import VendorLogins from './pages/admin/VendorLogins.jsx'; // Admin → Company Setup → Vendor logins
import { useVendorRedirect } from './pages/vendor/vendorGate.js';
// PARTNER PORTAL (B7): agencies / freelancers — own sign-in, one page, outside the staff Shell.
import PartnerLogin from './pages/partner/PartnerLogin.jsx';
import PartnerJobs from './pages/partner/PartnerJobs.jsx';
import Partners from './pages/admin/Partners.jsx'; // Admin → Company Setup → Partners
import MessageTemplates from './pages/admin/MessageTemplates.jsx'; // Admin → Company Setup → Message templates
import { usePartnerRedirect } from './pages/partner/partnerGate.js';
import { useAuth } from './context/AuthContext.jsx';
import ClientOnly from './pages/portal/ClientOnly.jsx'; // the client screens: a staff login goes to its own home (2026-12-08)
// SOMEONE WHO HAS LEFT (Exited / Relieved): one limited page, nothing else (founder 2026-11-14) - their own attendance, leave records, offer and joining letter.
import FormerShell from './pages/FormerShell.jsx';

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
  if (signedIn && signedIn.role === 'FORMER_EMPLOYEE') return <FormerShell />;
  return (
    <>
    <ViewAsBanner />
    <ListMastersLoader />
    <Routes>
      <Route path="/login" element={<Login />} />
      {/* Forgot password (2026-10-12). /new-password, NOT /reset-password: that path is the Job Portal's. */}
      <Route path="/forgot-password" element={<ForgotPassword />} />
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
    </>
  );
}
