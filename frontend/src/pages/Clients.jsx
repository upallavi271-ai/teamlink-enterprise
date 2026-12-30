import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useKeptState } from '../utils/keepPlace.jsx'; // Back from a client: the open card, search, filters and sort as you left them (2026-12-03)
import { ListFilterStrip, useListXf } from '../components/ats/ListFilters.jsx';
import api from '../api';
import Pager, { usePaged } from '../components/Pager.jsx';
import ScopeLine from '../components/ScopeLine.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { agreementBlind } from '../utils/agreementPrivacy.js';
import { can } from '../permissions';
import AtsDataTools from '../components/AtsDataTools.jsx';
import {
  ListToolbar, ListFooter, FacetSelect, useLocalFacets, valueIn,
} from '../components/ui/ListPageHeader.jsx';
import { csvToList } from '../components/ats/MultiSelect.jsx'; // tick boxes: several values in one filter (founder 2026-12-04)
import BranchSwitchZ, { useWorkingBranch } from '../components/atsPlus/BranchSwitchZ.jsx'; // 05.11 the working branch (ATS wave 2 Z)
import { t as trZ } from '../i18n.jsx'; // the header buttons in Telugu / Hindi (ATS wave 2 Z, 13.06)
import Combo from '../components/Combo.jsx';
import '../components/jobs/jobs.css';
import ClientDuplicatesButton from '../components/ClientDuplicatesButton.jsx';
import CompanyDocsButton from '../components/clients/CompanyDocsButton.jsx'; // our GST / PAN / MSME papers shared with any client or by link (founder 2026-12-04)
import ColumnChooser, { useColumns } from '../components/jobs/ColumnChooser.jsx';
import { RelNum, lastActivityText } from '../components/clients/relationship.jsx';
import { inr } from '../utils/csv';
import '../components/clients/clients.css';
import '../components/clients/clientsrole.css';
import StatusChip from '../components/ui/StatusChip.jsx';
import WorkStatusPicker from '../components/clients/WorkStatusPicker.jsx'; // set the work status from the row (2026-12-01)
import EmptyState from '../components/ui/EmptyState.jsx';
import ScrollTable from '../components/ScrollTable.jsx';
import ClientEditModal from '../components/clients/ClientEditModal.jsx';
import { FollowUpImportButton } from '../components/clients/FollowUpImport.jsx';
import AddClientWizard from '../components/clients/AddClientWizard.jsx';
import RecruiterCandidates from '../components/clients/RecruiterCandidates.jsx';
import ClientRowActions, { ClientReqsModal, NoteModal } from '../components/clients/ClientRowActions.jsx';
import Modal from '../components/Modal.jsx';
import FollowUpLog from '../components/clients/FollowUpLog.jsx';
import { useClientsMeta, HEALTH_HINT } from '../components/clients/clientsMeta.js';
import { LifecycleChip, RequestsPanel } from '../components/clients/ClientLifecycle.jsx';
import { FollowUpsPanel } from '../components/clients/ClientBusiness.jsx';
// Spec 6 — the agreement step badge (Draft → Sent → Viewed → Signed → Active → Expired).
import { agreementStepLabel, agreementStepOf } from '../components/clients/AgreementStep.jsx';
import { StageChip } from '../components/agreements/AgreementFlow.jsx';
import { AddSignedClientButton } from '../components/agreements/SignedAgreementFiles.jsx';
// Clients & Requirements v4 (2026-10-08) — the reference layout on the ATS kit:
// KPI icon tiles, by department, needs attention, agreement steps, top
// clients, the dense list. Every number is counted from the loaded GET /clients.
import { KpiRow, KpiTile } from '../components/atskit/AtsKit.jsx';
import {
  Panel, AttentionRows, ShareBars, RankList,
} from '../components/clientsreq-v4/JobsOverview.jsx';
import { CrqHead, MiniPager, FilterCard } from '../components/clientsreq-v4/ListBits.jsx';
import { agreementIsSigned, deptLabel } from '../atsVocab';
// The Manufacturing (Non IT) desk reaches some Medical clients only through its "Non IT Medical" jobs: in that desk's
// view those clients sit under "Non IT Medical" (2026-10-29). Everyone else sees the client's own department.
const CONTACT_CHECK_LABEL = { both: 'Phone & e-mail', phone: 'Phone only (no e-mail)', email: 'E-mail only (no phone)', none: 'No phone, no e-mail' };
const CONTACT_CHECK_ORDER = ['both', 'phone', 'email', 'none'];
const deptOfClient = (c, mine) => (c.ownerDepartment === 'Medical' && mine && mine.includes('Non IT Medical') && !mine.includes('Medical') ? 'Non IT Medical' : c.ownerDepartment);
import '../components/clients/ccr.css';
import { rowClickProps } from '../utils/rowClick.js';
import PageFilterBar, { usePageFilters, rangeDates } from '../components/ui/PageFilterBar.jsx';
import { istDayOf } from '../utils/dateRanges.js';
import { Help } from '../components/ui/Guide.jsx';
import { WORK_STATUS_HELP, WORK_STATUS_RULES } from '../components/clients/workStatusHelp.js';
import { CandidatePick } from '../components/dashboard/DashGlance.jsx'; // one candidate -> their clients (founder 2026-12-10)
import useClientLabel from '../components/clients/useClientLabel.js'; // "Name - Location" for same-name clients (2026-10-22)
import { matchesText } from '../components/searchMatch.js';
import { MoreNames } from '../components/ui/More.jsx';
import { shortPlace } from '../utils/clientLocation.js';
import SendManyDialog from '../components/messaging/SendMessage.jsx'; // message the ticked clients' contact people
import useMayMessage from '../components/messaging/useMayMessage.js'; // the server says who may message clients

// One-line ? tips on the headings a new person may not know (2026-10-05).
const COL_TIPS = {
  activeReqs: 'Requirements we are still finding people for',
  submitted: 'People we sent to this client',
  pending: 'People sent and waiting for the client to answer',
  agreement: 'Our contract with the client: Made → Sent → Signed → Active',
  health: 'Green = busy and fine, yellow = quiet for a while, red = nothing for a long time',
  bde: 'Client manager (BDE) = our person who looks after this client',
  guarantee: 'Days we must replace a person who leaves early',
  outstanding: 'Invoiced but not paid yet',
};

// ---------------------------------------------------------------------------
// ATS → CLIENTS — the one place clients live (clients role spec 2026-09-29).
//
// WHAT a login sees is the server's: GET /clients returns exactly the
// caller's scope (utils/scope.js clientWhere — Admin / Management all, a BDE
// their own, a TL their team's, Accounts the billing clients), every row cut
// to the caller's field level and carrying only the numbers that role may
// have (no amounts for a BDE, no pipeline for Accounts, no commercial terms
// for a TL). GET /clients/meta says which columns, filters, views and
// buttons to draw for that role (§1–§4, §7, §8), so hiding here matches what
// the API would honour. A Recruiter never reaches this screen (the API
// answers 403 and the page says so).
// ---------------------------------------------------------------------------

// Every column the list can draw; /clients/meta decides which a role gets.
const COL_LABELS = {
  code: 'Client ID', industry: 'Industry', location: 'Location', legal: 'Legal name', tax: 'GSTIN / PAN',
  contact: 'Contact', bde: 'Client manager (BDE)', recruiters: 'Recruiters', activeReqs: 'Open requirements', candidates: 'Candidates',
  submitted: 'People sent', interviews: 'Interviews', selected: 'Selected', joined: 'Joined',
  pending: 'Waiting for client', agreement: 'Agreement', desk: 'Work status', status: 'Status', health: 'Health', department: 'Department / Team lead',
  fee: 'Fee %', terms: 'Payment terms', guarantee: 'Guarantee', invoiced: 'Invoiced', received: 'Received',
  outstanding: 'Outstanding', overdueDays: 'Days late', revenue: 'Revenue', invoiceStatus: 'Invoice status',
  lastActivity: 'Last update', owner: 'Account manager', next: 'Next step',
};
const labelFor = (key, role) => {
  if (key === 'submitted') return role === 'tl' ? 'People sent (team)' : 'People sent';
  return COL_LABELS[key] || key;
};
const NUM_COLS = ['activeReqs', 'candidates', 'submitted', 'interviews', 'selected', 'joined', 'pending'];
const MONEY_COLS = ['invoiced', 'received', 'outstanding', 'revenue', 'overdueDays'];

// Status (spec 2026-10-03 §A): Active / Paused / Archived — the server's
// lifecycle (Suspended reads as Paused; legacy Inactive stays Inactive).
// "Prospect" (§4) — an Active client on file with no requirement yet and no
// Active agreement (or stored as one).
function statusOf(c) {
  const s = String(c.status || '').trim();
  const lc = c.lifecycle || (['Paused', 'Suspended'].includes(s) ? 'Paused' : s === 'Archived' ? 'Archived' : s === 'Inactive' ? 'Inactive' : 'Active');
  if (lc !== 'Active') return lc;
  if (s === 'Prospect') return 'Prospect';
  // jobsEver = every job of the client whoever holds it; a TL / BDE only open their own, so counting those
  // made the same client "new" for one login and "active" for another (2026-10-12).
  if (!((c.jobsEver ?? c.totalRequirements) > 0) && c.agreementStatus !== 'ACTIVE') return 'Prospect';
  return 'Active';
}

// On screen a Prospect is called "New" (a client we have, with no job and no signed agreement yet).
const statusWord = (st) => (st === 'Prospect' ? 'New' : st);
const NEW_HELP = 'This client has never had a requirement in TeamLink and has no signed agreement yet (not necessarily a new client). BDE: send the agreement or ask for the first requirement.';
const STALE_DAYS = 14;
// How long the client has been on file (since it came on board, else since it was added).
function onFileDays(c) {
  const t = new Date(c.activeDate || c.createdAt || '').getTime();
  return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 86400000)) : null;
}
const daysWords = (d) => (d === 0 ? 'today' : d === 1 ? '1 day' : `${d} days`);

// §1 — views per role; the first is the role's default.
const VIEWS = {
  admin: [['active', 'All Active'], ['all', 'All Clients']],
  mgmt: [['active', 'All Active'], ['all', 'All Clients']],
  bde: [['mine', 'Clients in my area'], ['active', 'Active only']],
  tl: [['team', "My Team's Clients"]],
  accounts: [['billing', 'Billing / Outstanding'], ['outstanding', 'Outstanding only']],
  client: [['all', 'My Company']],
};

const SORTS = {
  name: ['Name (A–Z)', (a, b) => a.name.localeCompare(b.name)],
  activeReqs: ['Open requirements', (a, b) => (b.activeRequirements || 0) - (a.activeRequirements || 0)],
  submitted: ['People sent', (a, b) => (b.candidatesSubmitted || 0) - (a.candidatesSubmitted || 0)],
  joined: ['Joined', (a, b) => (b.joinedCount || 0) - (a.joinedCount || 0)],
  lastActivity: ['Last update', (a, b) => String(b.lastActivityAt || '').localeCompare(String(a.lastActivityAt || ''))],
  outstanding: ['Outstanding', (a, b) => (b.invoiceSummary?.outstanding || 0) - (a.invoiceSummary?.outstanding || 0)],
  overdue: ['Days late', (a, b) => (b.invoiceSummary?.overdueDays || 0) - (a.invoiceSummary?.overdueDays || 0)],
  // ATS layout v3 — the table's own columns sort too (click the heading).
  department: ['Department', (a, b) => String(a.ownerDepartment || '~').localeCompare(String(b.ownerDepartment || '~'))],
  bde: ['Client manager (BDE)', (a, b) => String(a.bdeOwner || a.bdeName || '~').localeCompare(String(b.bdeOwner || b.bdeName || '~'))],
  onFile: ['Longest on file first', (a, b) => (onFileDays(b) ?? -1) - (onFileDays(a) ?? -1)],
  agreement: ['Agreement (signed first)', (a, b) => Number(agreementIsSigned(b.agreementStatus)) - Number(agreementIsSigned(a.agreementStatus))],
};
// Column → sort key, for the clickable table headings.
const COL_SORT = {
  activeReqs: 'activeReqs', joined: 'joined', submitted: 'submitted', department: 'department', bde: 'bde',
  agreement: 'agreement', lastActivity: 'lastActivity', outstanding: 'outstanding', overdueDays: 'overdue',
};
// Signed / Unsigned — read off the agreement step (Signed or Active = signed).
const SIGNED_LABEL = { yes: 'Signed', no: 'Unsigned' };
const NO_DEPT = '__none__';
const EMPTY_FILTERS = {
  search: '', industry: '', status: '', owner: '', expiring: '', unassigned: '', department: '', location: '', state: '', district: '',
  agreement: '', hasOpen: '', outstanding: '', overdue: '', signed: '', signedYear: '', renewMonth: '', reqId: '', waiting: '', desk: '', contactCheck: '', area: '', gstPct: '', gstNo: '', tdsPct: '', feeTerm: '', replTerm: '', payTerm: '',
  reqSpec: '', reqQual: '', reqTitle: '', // what the client's requirements ask for (2026-11-17)
  bdeSeat: '', // the BDE of the client, by name (2026-12-10; BDE EDU 1 / BDE EDU 2 before)
};
// BDE SEAT (founder 2026-12-03: "iddhari BDEs ki anni clients kanipinchali, kaani oka filter pettu, bde edu1 & edu2 ani, appudu valla clients matramey
// kanipinchelaaga"): an Education client's seat(s) from the Edu-1 / Edu-2 sheets (server: utils/bdeSplit.js desksOfClients)
const isEduClient = (c) => /educ/i.test(String(c.ownerDepartment || c.department || ''));
// BY NAME (founder 2026-12-10: "just clients daggara names drop down pedithey, evaridhi vallaki kanipinchali anthey"): the client's own BDE, each client
// under one name. A login that does not get the BDE's name keeps the seat.
const bdeSeatOf = (c) => c.bdeOwner || c.bdeName || (c.bdeDesks && c.bdeDesks.length ? c.bdeDesks.map((v) => `BDE EDU ${v}`) : (isEduClient(c) ? 'No BDE yet' : null));
// the work status of a client, from its Follow-ups or the BDE sheets
const DESK_WORDS = ['Running', 'On hold', 'Stopped', 'No requirement'];
const DESK_NONE = '__notset';
const DESK_TONE = { Running: 'green', 'On hold': 'amber', Stopped: 'red', 'No requirement': 'grey' };
const ymd = (d) => d.toISOString().slice(0, 10);
// AGREEMENT SIGNED IN WHICH YEAR, AND WHEN IT RENEWS (founder 2026-12-04: "ahh agreement ey year lo ayyindhi, renewal yeppudu - agreement time
// yeppudu ipothundhi; year drop down pettina kuda ahh year lo ayina agreements raavali"): the signing day (Signed on), and the end of the
// current term - the written end date, else the start (or the signing day) + 12, 24 ... months, the first one today or later
// (the same rule as utils/agreementLifecycle.js endOf on the server).
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const istYmd = (v) => { if (!v) return null; const t = new Date(v).getTime(); return Number.isFinite(t) ? new Date(t + 330 * 60000).toISOString().slice(0, 10) : null; };
const plusMonths = (day, n) => { const d = new Date(`${day}T00:00:00Z`); const dd = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(dd, last)); return ymd(d); };
function agreementDates(c, today) {
  const signedYes = !!c.agreementSignedAt || ['SIGNED', 'ACTIVE', 'EXPIRED'].includes(String(c.agreementStatus || '').toUpperCase());
  if (!signedYes) return null;
  const signed = istYmd(c.agreementSignedAt || c.agreementActivatedAt);
  const explicit = YMD_RE.test(String(c.agreementEnd || '')) ? c.agreementEnd : null;
  const base = YMD_RE.test(String(c.agreementStart || '')) ? c.agreementStart : signed;
  let renews = explicit;
  if (!renews && base) { let k = 1; renews = plusMonths(base, 12); while (renews < today && k < 200) { k += 1; renews = plusMonths(base, 12 * k); } }
  return { signed, renews, explicit: !!explicit };
}
const monthWords = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
const dayWords = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

// Filter option labels (spec 2026-10-03 §B — Clients filters).
const EXPIRY_LABEL = {
  expired: 'Expired', 30: 'Ends in 30 days', later: 'Ends later', none: 'No end date',
};
const HAS_OPEN_LABEL = { yes: 'Yes', no: 'No' };
const OVERDUE_STEPS = ['30', '60', '90'];
// The agreement-expiry bucket of a client, from its agreement end date (and
// the server's own "expiring in 30 days" list, so "Show them" matches the alert).
function expiryOf(c, expiringIds, today, in30) {
  if (expiringIds.has(c.id)) return '30';
  if (c.agreementStatus === 'EXPIRED' || (c.agreementEnd && c.agreementEnd < today)) return 'expired';
  if (!c.agreementEnd) return 'none';
  return c.agreementEnd <= in30 ? '30' : 'later';
}
const hitField = (f, c, v) => {
  const got = f.get(c);
  return (Array.isArray(got) ? got : [got]).some((x) => valueIn(v, x)); // one value or several ticked ones (founder 2026-12-04: tick boxes)
};
const inView = (c, v) => !(v === 'active' && statusOf(c) === 'Inactive')
  && !(v === 'outstanding' && !(c.invoiceSummary?.outstanding > 0.5));

// "New" = added in the last 7 days (a date typed wrongly in the future does not count).
const isNewClient = (c) => { const t = new Date(c && c.createdAt).getTime(); return Number.isFinite(t) && t >= Date.now() - 7 * 86400000 && t <= Date.now() + 86400000; };

// The clients behind a card, listed right under the cards (founder 2026-12-01).
const CARD_TITLES = {
  renew: 'Agreements renewing within 30 days',
  total: 'All clients, active and inactive', running: 'Running clients', stopped: 'Stopped clients', prospect: 'No requirement in TeamLink yet',
  waiting: 'Agreements waiting for you', unsigned: 'Unsigned agreement', noOpen: 'No open requirement', openReqs: 'Clients with open requirements',
};
// A CARD'S CLIENTS POP UP OVER THE PAGE (founder 2026-12-01: "total clients meedha click chesthey, kindha bad ga display avuthundhi" -
// "yedaina card meedha click chesthey, akkade popup avvali"): the same list, in a window; Close or Esc brings the page back.
// THE PLACE AS ONE NAME (founder 2026-12-03: "ey client ekkado locations kuda dropdowns lo raavali, filter pedithey"): the town before the first
// comma, spaces tidied, capitals on each word when it was typed all small or all capitals, "Hyd" = Hyderabad - so "hyderabad", "HYDERABAD" and
// "Hyderabad, Telangana" are one option. Mixed case stays as typed (KPHB, HSR Layout).
function placeName(v) {
  // a trailing dash and a leading "near" are not part of the name ("Warangal –", "Near Chennai")
  const t = String(v || '').split(',')[0].replace(/\s+/g, ' ').trim().replace(/[\s\-–.]+$/, '').replace(/^near\s+/i, '');
  if (!t || !/[a-z]/i.test(t)) return '';
  if (/^hyd\.?$/i.test(t)) return 'Hyderabad';
  if (t !== t.toLowerCase() && t !== t.toUpperCase()) return t;
  if (t.length <= 4 && t === t.toUpperCase()) return t;
  return t.toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
}
// THE AGREEMENT'S ADDRESS TOO (founder 2026-12-03: "agreement lo vunna locations kuda theesko"): the client's address (written from the signed
// agreement) gives its town - the last part once the state, pincode and India are taken out: "Medchal, Hyderabad. Telangana 501401" -> Hyderabad,
// "Asansol- 713339 (West Bengal)" -> Asansol, "Solapur-Maharashtra" -> Solapur
const STATE_WORDS = /\b(telangana|andhra pradesh|karnataka|tamil ?nadu|maharashtra|kerala|odisha|orissa|gujarat|rajasthan|uttar pradesh|madhya pradesh|punjab|haryana|delhi|west bengal|bihar|jharkhand|chhattisgarh|goa|uttarakhand|assam|india)\b/gi;
function townOfText(text, fallback = '') {
  const parts = String(text || '').replace(/^address\s*:\s*/i, '').split(/[,\n()]+|\.\s+/)
    .map((x) => x.replace(/\b\d{3}\s?\d{3}\b/g, '').replace(STATE_WORDS, '').replace(/^[\s\-–.]+|[\s\-–.]+$/g, '').trim())
    .filter((x) => x && !/^\d+[\w/#&-]*$/.test(x) && !/^(dist|district|mandal|post|po|pin)\b/i.test(x) && !/\bdist(rict)?\.?$/i.test(x));
  return placeName(parts[parts.length - 1] || fallback || '');
}
const townOfAddress = (c) => townOfText(c.street, c.area);
// THE STREET / AREA (founder 2026-12-07: "street address kuda ikkada kanipinchali, agreements lo vunnadhi"): the address part just before its
// town ("4-202, Pragathi Colony, Balapur, Meerpet, Telangana" -> Balapur), else the Area field
function areaOfAddress(c) {
  const parts = String(c.street || '').replace(/^address\s*:\s*/i, '').split(/[,\n()]+/)
    .map((x) => x.replace(/\b\d{3}\s?\d{3}\b/g, '').replace(STATE_WORDS, '').replace(/^[\s\-–.]+|[\s\-–.]+$/g, '').trim())
    .filter((x) => x && !/^\d+[\w/#&-]*$/.test(x) && !/^(dist|district|mandal|post|po|pin)\b/i.test(x) && !/\bdist(rict)?\.?$/i.test(x));
  // the nearest part before the town that reads as a place: 3+ letters, not a lone initial / street word ("V", "T.S", "Road", "Opp")
  const placey = (x) => (x.match(/[a-z]/gi) || []).length >= 3 && !/^(road|rd|street|st|lane|near|opp|opposite|beside|behind|main|cross|colony|nagar|post|village|mandal|dist|district|h\.?\s?no|plot|flat)\.?$/i.test(x.trim());
  // one spelling per area: leading "/" or "-" gone, each word capitalised ("Banjara hills" = "Banjara Hills")
  const tidy = (x) => String(placeName(x) || '').replace(/^[\s/\\-–.]+/, '').replace(/\b([a-z])([a-z]*)/g, (m, a, b) => a.toUpperCase() + b).trim() || null;
  for (let i = parts.length - 2; i >= 0; i -= 1) if (placey(parts[i])) return tidy(parts[i]);
  return c.area && placey(String(c.area)) ? tidy(c.area) : null;
}
// A LOCATION TYPED AS A WHOLE ADDRESS (founder 2026-12-03, a client's Locations box: "3rd Cross, Yellur Rd, ..., Belagavi, Karnataka"): its town
// is read like the address (the last part, state and pincode out) - the first part ("3rd Cross") is a street, not a place. 20 of 250 clients.
const placeOfLocation = (v) => (String(v || '').split(',').length >= 3 ? townOfText(v) : placeName(v));
// a state typed in the city box ("Tamilnadu") is not a town; no town anywhere: the one the server knows
const isState = (v) => /^(telangana|andhra ?pradesh|karnataka|tamil ?nadu|maharashtra|kerala|gujarat|west ?bengal|madhya ?pradesh)$/i.test(String(v || '').trim());
const placesOf = (c) => { const l = [...new Set([c.location, ...(c.locations || [])].map(placeOfLocation).concat(townOfAddress(c)).filter((x) => x && !isState(x)))]; return l.length || !c.placeCity ? l : [c.placeCity]; };
// STATE and DISTRICT too (founder 2026-12-03: "state, district, city anni raavali drop downs lo" - from the agreement): the client's State
// field, else a state named in its address / location; the district only where the address names one ("Wayanad Dist", "Kolhapur District",
// "Medchal-Malkajgiri (Dist.)", "Dist Buldana")
const STATE_NAMES = ['Telangana', 'Andhra Pradesh', 'Karnataka', 'Tamil Nadu', 'Maharashtra', 'Kerala', 'Odisha', 'Gujarat', 'Rajasthan', 'Uttar Pradesh', 'Madhya Pradesh', 'Punjab', 'Haryana', 'Delhi', 'West Bengal', 'Bihar', 'Jharkhand', 'Chhattisgarh', 'Goa', 'Uttarakhand', 'Assam'];
function stateOf(c) {
  if (c.placeState) return c.placeState; // the server's reading (utils/clientPlaces.js): the record, its agreement's address, the table of towns
  const own = String(c.state || '').trim();
  const hay = `${own} ${c.street || ''} ${c.location || ''} ${(c.locations || []).join(' ')}`.toLowerCase().replace(/tamilnadu/g, 'tamil nadu').replace(/\borissa\b/g, 'odisha');
  const hit = STATE_NAMES.find((n) => hay.includes(n.toLowerCase()));
  if (hit) return hit;
  if (/\b(ap|a\.p\.)\b/i.test(`${own} ${c.street || ''}`)) return 'Andhra Pradesh';
  if (/\b(ts|t\.s\.)\b/i.test(`${own} ${c.street || ''}`)) return 'Telangana';
  return own ? placeName(own) : '';
}
function districtOf(c) {
  if (c.placeDistrict) return c.placeDistrict; // the server's reading, as the state
  // the address, then the Locations box (a whole address there often names the district: "Bhongir, Yadadri Bhuvanagiri (Dist)")
  const t = `${c.street || ''}, ${c.location || ''}, ${(c.locations || []).join(', ')}`.replace(/\n/g, ', ');
  const m = /([A-Za-z][A-Za-z .-]{1,40}?)\s*\(?\s*dist(?:rict)?\.?\s*\)?(?=[\s,.-]|$)/i.exec(t) || /\bdist(?:rict)?\.?\s*[:-]?\s*([A-Za-z][A-Za-z .-]{1,40})/i.exec(t);
  if (!m) return '';
  const name = m[1].split(',').pop().replace(/[-.\s]+$/g, '').replace(/^\s*[-.]+/, '').trim();
  return name.length >= 3 ? placeName(name) : '';
}

// AGREEMENT DATES ON THE LIST (founder 2026-12-07: "agreement ipoina dates kuda visible avvali kadha?"): signed on, and the day the current
// 12-month term ends (the written end date, else 12 months from the start, rolling on) - shown on every card list for a login that sees agreements
function CardClientList({ title, rows: all, deptOf, seeAgreement, onOpen, extra, onClose }) {
  const todayYmd = istYmd(new Date().toISOString());
  // FILTERS IN EVERY CARD (founder 2026-12-01: "keep the filters in every card as i mentioned earlier"): a search and a drop-down for
  // Department, BDE, Work status and Agreement - each option counts what the other drop-downs leave - and a total line at the bottom.
  // kept for this browser tab, per card (utils/keepPlace.js): back from a client, the card's search and drop-downs are as you left them
  const [q, setQ] = useKeptState(`card.${title}.q`, '');
  const [ff, setFf] = useKeptState(`card.${title}.ff`, {});
  const facets = [
    ['dept', 'Department', (c) => deptOf(c) || '—'],
    ['bde', 'BDE', (c) => c.accountManager || c.bdeLabel || 'No BDE yet'],
    ['desk', 'Work status', (c) => c.deskStatus || 'Not set'],
    ['state', 'State', (c) => stateOf(c) || 'Not given'],
    ['dist', 'District', (c) => districtOf(c) || 'Not given'],
    ['loc', 'City / town', (c) => (isState(c.location) ? '' : placeName(c.location)) || placesOf(c)[0] || 'Not given'],
    ...(seeAgreement ? [
      ['agr', 'Agreement', (c) => (agreementIsSigned(c.agreementStatus) ? 'Signed' : 'Unsigned')],
      // the "Renews / ends" column: an end date written on the agreement = Ends, else it renews; a client answers to both
      // the word (Renews) and its month (Renews Jan 2027), so either can be picked
      ['term', 'Renews / ends', (c) => { const d = agreementDates(c, todayYmd); if (!d || !d.renews) return 'No date'; const w = d.explicit ? 'Ends' : 'Renews'; return [w, `${w} ${monthWords(d.renews.slice(0, 7))}`]; }],
    ] : []),
  ];
  const needle = q.trim().toLowerCase();
  const passes = (c, skip) => facets.every(([k, , get]) => k === skip || !ff[k] || [].concat(get(c)).includes(ff[k]))
    && (!needle || `${c.name} ${c.displayCode || ''} ${c.accountManager || c.bdeLabel || ''} ${deptOf(c) || ''} ${c.location || ''} ${(c.locations || []).join(' ')}`.toLowerCase().includes(needle));
  const rows = all.filter((c) => passes(c));
  const [reqsOf, setReqsOf] = useState(null); // the client whose requirements are open over this box (founder 2026-12-11: the count opens them)
  const anyFilter = !!needle || Object.values(ff).some(Boolean);
  return (
    <>
    <Modal title={`${title} (${all.length} ${all.length === 1 ? 'client' : 'clients'})`} size="xwide" onClose={onClose} bodyStyle={{ padding: 0 }}
      footer={<>{extra ? <button type="button" className="btn" onClick={extra.onClick}>{extra.label}</button> : null}<button type="button" className="btn btn-primary" onClick={onClose}>Close</button></>}>
    <div className="ccr-cardlist ccr-cardlist-pop" role="region" aria-label={title}>
      {all.length > 1 && (
        <div className="ccr-cardlist-filters">
          <input className="input" style={{ maxWidth: 260 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search these clients" aria-label="Search these clients" />
          {facets.map(([k, label, get]) => {
            const m = new Map();
            const pool = all.filter((c) => passes(c, k));
            pool.forEach((c) => [].concat(get(c)).forEach((v) => m.set(v, (m.get(v) || 0) + 1)));
            if (k === 'term') ['Renews', 'Ends'].forEach((v) => { if (!m.has(v)) m.set(v, 0); }); // both always offered, even at 0
            // Renews / ends: the two words first, then their months in date order; the other drop-downs: biggest first
            const rank = (v) => { if (v === 'Renews') return '0'; if (v === 'Ends') return '1'; if (v === 'No date') return '9'; const [w, mon, yr] = v.split(' '); return `2 ${yr} ${String(new Date(`${mon.slice(0, 3)} 1, 2000`).getMonth()).padStart(2, '0')} ${w}`; };
            const opts = [...m.entries()].sort(k === 'term' ? (a, b) => rank(a[0]).localeCompare(rank(b[0])) : (a, b) => b[1] - a[1]);
            return (
              <select key={k} className="input" style={{ width: 'auto', minWidth: 140 }} aria-label={label} value={ff[k] || ''} onChange={(e) => setFf((x) => ({ ...x, [k]: e.target.value }))}>
                <option value="">{`${label}: all (${pool.length})`}</option>
                {opts.map(([v, c]) => <option key={v} value={v}>{`${v} (${c})`}</option>)}
              </select>
            );
          })}
          {anyFilter && <button type="button" className="btn btn-sm" onClick={() => { setQ(''); setFf({}); }}>Clear</button>}
          <span className="small-muted">{`${rows.length} of ${all.length}`}</span>
        </div>
      )}
      {rows.length ? (
        <div className="ccr-cardlist-body">
          <table className="table">
            <thead><tr><th>Client</th><th>Location</th><th>Department</th><th>Client manager (BDE)</th><th>Work status</th><th style={{ textAlign: 'right' }}>Open requirements</th>{seeAgreement ? <><th>Agreement</th><th>Signed on</th><th>Renews / ends</th></> : null}<th /></tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.name}</b>{c.displayCode ? <span className="clrel-sub">{c.displayCode}</span> : null}</td>
                  <td className="cell-muted">{placesOf(c).join(', ') || '—'}</td>
                  <td className="cell-muted">{deptOf(c)}</td>
                  <td className="cell-muted">{c.accountManager || c.bdeLabel || '—'}</td>
                  <td>{c.deskStatus ? <StatusChip status={c.deskStatus} tone={DESK_TONE[c.deskStatus]} /> : <span className="cell-muted">Not set</span>}</td>
                  <td style={{ textAlign: 'right' }}>{Number(c.activeRequirements) ? (c.reqPairs ? <button type="button" className="link-btn" title="Show these requirements" onClick={() => setReqsOf(c)}>{Number(c.activeRequirements)}</button> : Number(c.activeRequirements)) : '—'}</td>
                  {seeAgreement ? (() => {
                    const ad = agreementDates(c, todayYmd);
                    return (
                      <>
                        <td className="cell-muted">{agreementIsSigned(c.agreementStatus) ? 'Signed' : 'Unsigned'}</td>
                        <td className="cell-muted">{ad && ad.signed ? dayWords(ad.signed) : '—'}</td>
                        <td className="cell-muted" title={ad && ad.renews && !ad.explicit ? '12 months from the start (no end date written on the agreement)' : undefined}>{ad && ad.renews ? <>{dayWords(ad.renews)}{!ad.explicit && <span className="clrel-sub">from the start date</span>}</> : '—'}</td>
                      </>
                    );
                  })() : null}
                  <td><button type="button" className="btn btn-sm" onClick={() => onOpen(c)}>Open</button></td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="ccr-cardlist-total"><td colSpan={5}>{`Total - ${rows.length} ${rows.length === 1 ? 'client' : 'clients'}`}</td><td style={{ textAlign: 'right' }}>{rows.reduce((n, c) => n + (Number(c.activeRequirements) || 0), 0)}</td>{seeAgreement ? <><td className="cell-muted">{`${rows.filter((c) => agreementIsSigned(c.agreementStatus)).length} signed`}</td><td /><td /></> : null}<td /></tr></tfoot>
          </table>
        </div>
      ) : <div className="small-muted" style={{ padding: 12 }}>{anyFilter ? 'No client matches these filters.' : 'No clients here.'}</div>}
    </div>
    </Modal>
    {reqsOf && <ClientReqsModal c={reqsOf} live onClose={() => setReqsOf(null)} />}
    </>
  );
}

export default function Clients() {
  const { user } = useAuth();
  const clientLabel = useClientLabel();
  const blind = agreementBlind(user); // TL / STL / Recruiter / HR: not one word about agreements (2026-10-12)
  const newHelp = blind ? 'This client has never had a requirement in TeamLink. Ask the client manager (BDE) for the first requirement.' : NEW_HELP;
  const navigate = useNavigate();
  const allowed = can(user, 'ats', 'clients', 'Client List', 'view');
  const myDepts = (user && user.scope && user.scope.departments) || null;
  // a recruiting TL sees client NAMES only (2026-10-29): the row does not open a client page
  const openClient = can(user, 'ats', 'clients', 'Client Detail', 'view');
  const { meta, error: metaError } = useClientsMeta(user, allowed);
  const role = meta?.role || null;
  const [clients, setClients] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [flash, setFlash] = useState('');
  const [adding, setAdding] = useState(false);
  // Links from the BDE workspace: /clients?add=1 opens Add client, ?panel=requests / followups opens that panel.
  const [urlParams, setUrlParams] = useSearchParams();
  const xf = useListXf('clients', user); // priority, agreement status, requirement count, has joinings, industry (components/ats/ListFilters.jsx)
  const urlPanel = urlParams.get('panel') || '';
  // From a Won CRM deal ("Add as client", 2026-11-02): /clients?add=1&crmDeal=<id>&name=...&contactName=... opens Add client
  // filled in; once saved, the deal and its CRM account are linked to the new client and the deal opens again.
  const [fromCrm, setFromCrm] = useState(null); // { dealId, initial }
  useEffect(() => {
    if (urlParams.get('add') === '1') {
      const dealId = urlParams.get('crmDeal');
      if (dealId) {
        const initial = {};
        ['name', 'industry', 'location', 'website', 'contactName', 'contactDesignation', 'contactPhone', 'contactEmail'].forEach((k) => { const v = urlParams.get(k); if (v) initial[k] = v; });
        if (initial.contactPhone) initial.contactWhatsApp = initial.contactPhone;
        setFromCrm({ dealId, initial });
      }
      setAdding(true); setUrlParams({}, { replace: true });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [editing, setEditing] = useState(null);
  const [noteFor, setNoteFor] = useState(null);
  // the card whose clients are open right under the cards - kept for this tab, so Back from a client opens the same card (2026-12-03)
  const [cardOpen, setCardOpen] = useKeptState('cardOpen', null);
  const [followFor, setFollowFor] = useState(null); // the client whose follow-ups are open in the pop-up
  // Tick clients -> "Message these N" (only for logins the server lets message clients).
  const mayMessage = useMayMessage('clients', true);
  const [ticked, setTicked] = useState([]);
  const [msgMany, setMsgMany] = useState(false);

  // Archived clients come too (?archived=1) — hidden below unless the
  // Status filter asks for them.
  const [workBranch] = useWorkingBranch(); // 05.11: only this branch's clients (empty = all branches)
  function load() {
    api.get('/clients', { params: { archived: 1, ...xf.params, ...(workBranch ? { branch: workBranch } : {}) } })
      .then((res) => { setClients(res.data); setLoadError(''); })
      .catch((err) => setLoadError(err.response?.data?.error || 'Could not load clients. Please try again.'))
      .finally(() => setLoaded(true));
  }
  useEffect(() => { if (allowed) load(); }, [allowed, xf.key, workBranch]); // eslint-disable-line react-hooks/exhaustive-deps

  // Columns: only what this role may see (§4); defaults are the spec's list.
  const allowedCols = meta?.columns || [];
  // Max 8 columns on screen by default (user, 2026-10-05; Work status added 2026-11-05): Client + 6 + Actions.
  // The rest stay one tick away under ⚙ Columns.
  const defaultCols = (meta?.defaultColumns || []).slice(0, 6);
  // v4 key: ATS layout v3 defaults (Department · BDE · Open jobs · Joined · Agreement).
  // team leads read a fresh column choice once (2026-12-07): the Recruiters column is new in their defaults and a saved choice would hide it
  const [cols, setCols] = useColumns(`tl.clientcols${role === 'tl' ? 5 : 4}.${user?.id || 'anon'}.${role || 'x'}`, allowedCols, defaultCols);
  const visibleCols = allowedCols.filter((k) => cols.includes(k));

  const views = VIEWS[role] || [['all', 'All Clients']];
  const [view, setView] = useKeptState('view', '');
  const currentView = view || meta?.defaultView || views[0][0];
  const [sortBy, setSortByState] = useKeptState('sortBy', '');
  const [sortRev, setSortRev] = useKeptState('sortRev', false);
  const setSortBy = (k) => { setSortByState(k); setSortRev(false); };
  const [onlyNew, setOnlyNew] = useKeptState('onlyNew', false);
  const currentSort = sortBy || (role === 'accounts' ? 'outstanding' : 'name');
  // A table heading: the first click sorts by it, the next reverses it.
  const sortByCol = (k) => { if (!k) return; if (k === currentSort) setSortRev((r) => !r); else setSortBy(k); };
  const [filters, setFilters] = useKeptState('filters', EMPTY_FILTERS);
  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch }));
  // ATS layout v3 — the page filter bar on top (Department · Date range ·
  // Client · Client manager), kept in the URL; counted here in the browser,
  // cascading with every other filter.
  const [pf, setPf] = usePageFilters();
  const clearFilters = () => { setFilters(EMPTY_FILTERS); setPf({}); setOnCand(null); };
  const pfDates = rangeDates(pf.range, pf.from, pf.to);
  // MORE FILTERS (founder 2026-12-09): Location (the client's city, or one of its requirements is there), Employment type, Positions, Freshers /
  // Experienced, Immediate joiners (a requirement with such a person on it) - the server says which clients match
  const moreKey = [pf.city, pf.positions, pf.exp, pf.immediate, pf.jobType, pf.expYears, pf.expFrom, pf.expTo, pf.locCur, pf.locPref].join('|');
  const [moreIds, setMoreIds] = useState(null);
  // ONE CANDIDATE (founder 2026-12-10, note 10): only the clients this person is or was worked for
  const [onCand, setOnCand] = useKeptState('onCand', null);
  const [candIds, setCandIds] = useState(null);
  useEffect(() => {
    if (!onCand) { setCandIds(null); return undefined; }
    let live = true;
    api.get('/ats-io/more-filters/ids', { params: { kind: 'client', onCandidate: onCand.id } })
      .then((r) => { if (live) setCandIds(new Set(r.data.ids)); })
      .catch(() => { if (live) setCandIds(null); });
    return () => { live = false; };
  }, [onCand && onCand.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!pf.city && !pf.positions && !pf.exp && !pf.immediate && !pf.jobType && !pf.expYears && !pf.expFrom && !pf.expTo && !pf.locCur && !pf.locPref) { setMoreIds(null); return undefined; }
    let live = true;
    api.get('/ats-io/more-filters/ids', { params: { kind: 'client', city: pf.city || undefined, positions: pf.positions || undefined, exp: pf.exp || undefined, immediate: pf.immediate || undefined, jobType: pf.jobType || undefined, expYears: pf.expYears || undefined, expFrom: pf.expFrom || undefined, expTo: pf.expTo || undefined, locCur: pf.locCur || undefined, locPref: pf.locPref || undefined } })
      .then((r) => { if (live) setMoreIds(r.data && !r.data.all ? new Set(r.data.ids) : null); })
      .catch(() => { if (live) setMoreIds(null); });
    return () => { live = false; };
  }, [moreKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // The effective filter set: the panel's + the bar's.
  const ef = useMemo(() => ({
    ...filters, department: pf.department || '', owner: pf.bdeId || '', recruiter: pf.recruiterId || '', clientId: pf.clientId || '',
  }), [filters, pf.department, pf.bdeId, pf.recruiterId, pf.clientId]);
  const has = (k) => (meta?.filters || []).includes(k);
  // a picked recruiter keeps only the requirements they are on (founder 2026-12-03): their specializations, qualifications, designations
  const recruiterOk = (x) => !ef.recruiter || !Array.isArray(x.r) || x.r.includes(ef.recruiter);
  const pairsOf = (c, skip) => (c.reqPairs || []).filter((x) => recruiterOk(x) && (skip === 'reqId' || !ef.reqId || String(ef.reqId).split(',').includes(x.id)) && (skip === 'reqSpec' || !ef.reqSpec || valueIn(ef.reqSpec, x.s))
    && (skip === 'reqQual' || !ef.reqQual || valueIn(ef.reqQual, x.q)) && (skip === 'reqTitle' || !ef.reqTitle || valueIn(ef.reqTitle, x.t)));
  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  const panelFilterCount = Object.entries(filters).filter(([k, v]) => k !== 'search' && v).length;

  const expiringIds = useMemo(() => new Set(meta?.expiring?.ids || []), [meta]);
  const today = ymd(new Date());
  // "REQ-0137 · Sales Manager · Client" for the Requirement filter (2026-12-04)
  const reqLabelOf = useMemo(() => {
    const m = new Map();
    clients.forEach((c) => (c.reqPairs || []).forEach((x) => { if (x.id && !m.has(x.id)) m.set(x.id, [x.c, x.t || 'Requirement', c.name].filter(Boolean).join(' · ') + (x.st && /CLOSED|FILLED|CANCEL/i.test(x.st) ? ' (closed)' : '')); }));
    return m;
  }, [clients]);

  // Spec 2026-10-03 §B — every filter is counted here in the browser (the
  // page holds the whole scoped list): each option carries its count over the
  // rows matching every OTHER filter (cascading), and 0-count options are
  // never offered (FacetSelect).
  const fields = useMemo(() => {
    const in30 = ymd(new Date(Date.now() + 30 * 86400000));
    return [
      { key: 'industry', get: (c) => c.industry },
      { key: 'recruiter', get: (c) => c.recruiters || [] },
      // GST % / TDS % (founder 2026-12-02: "ey percent gst evarevariki vunnadhi, tds ey percent evarevariki vunnadhi ani kuda filter"):
      // only for a login that sees the commercial terms (the server leaves the numbers out for everyone else)
      { key: 'gstPct', get: (c) => (c.gstPercent === undefined ? null : c.gstPercent === null ? 'Not set' : String(Number(c.gstPercent))), label: (v) => (v === 'Not set' ? 'GST not set' : `${v}% GST`) },
      // GST NUMBER (founder 2026-12-08: "ikkada gst number drop down kuda vundali"): each GSTIN with its client, and "No GST number"; only for a
      // login that sees the commercial terms (the server leaves gst out for everyone else). EVERY client is in both GST filters, so they never go
      // away (founder 2026-12-11: "inthaku mundu vachai kadha ... GST numbers, percentage, TDS undali, edi miss cheyyodhu"; it was only the
      // clients with a GST number for one day)
      { key: 'gstNo', get: (c) => (c.gst === undefined ? null : (String(c.gst || '').trim().toUpperCase() || 'none')), label: (v, c) => (v === 'none' ? 'No GST number' : `${v}${c && c.name ? ` · ${c.name}` : ''}`) },
      // COMMISSION, REPLACEMENT, PAYMENT DUE (founder 2026-12-02: "8.33% of annual CTC ivi kuda telyali, entha mandhiki ey kinda of vundho adhi
      // kuda filters vundali"): the client's agreed terms, as the client page shows them
      { key: 'feeTerm', get: (c) => { if (c.agreementFeePercent === undefined && c.feeType === undefined) return null; if (c.feeType === 'FIXED' || c.feeType === 'PER_CANDIDATE') return `₹${Math.round(Number(c.feeAmount) || 0).toLocaleString('en-IN')} ${c.feeType === 'FIXED' ? 'fixed' : 'per person'}`; if (c.feeType === 'SLAB') return 'Fee slabs'; return c.agreementFeePercent == null ? 'Not set' : `${Number(c.agreementFeePercent)}% of annual CTC`; } },
      { key: 'replTerm', get: (c) => (c.guaranteePeriod === undefined ? null : (String(c.guaranteePeriod || '').trim() || 'Not set')) },
      { key: 'payTerm', get: (c) => (c.paymentDue === undefined ? null : (String(c.paymentDue || '').trim() || 'Not set')) },
      { key: 'tdsPct', get: (c) => (c.tdsPercent === undefined ? null : c.tdsPercent === null ? 'Not set' : String(Number(c.tdsPercent))), label: (v) => (v === 'Not set' ? 'TDS not set' : `${v}% TDS`) }, // the recruiters named on the client's requirements (founder 2026-12-02)
      { key: 'owner', get: (c) => c.bdeOwner || c.bdeName, label: (v) => (v ? (clients.find((c) => (c.bdeOwner || c.bdeName) === v)?.bdeLabel || v) : v) },
      { key: 'unassigned', get: (c) => (String(c.bdeOwner || '').trim() ? null : '1') },
      // phone and e-mail on the client (GET /clients contactCheck; founder 2026-12-07: "entha mandhiki contact details & mail ids proper ga vunnai")
      { key: 'contactCheck', get: (c) => c.contactCheck || null, label: (v) => CONTACT_CHECK_LABEL[v] || v },
      { key: 'department', get: (c) => deptOfClient(c, myDepts) || NO_DEPT, label: (v) => (v === NO_DEPT ? 'No department' : deptLabel(v)) },
      { key: 'clientId', get: (c) => c.id, label: (v, c) => clientLabel(c) },
      { key: 'signed', get: (c) => (agreementIsSigned(c.agreementStatus) ? 'yes' : 'no'), label: (v) => SIGNED_LABEL[v] || v },
      { key: 'signedYear', get: (c) => { const d = agreementDates(c, today); return d && d.signed ? d.signed.slice(0, 4) : (d ? 'No date' : null); }, label: (v) => (v === 'No date' ? 'Signed, no date saved' : `Signed in ${v}`) },
      { key: 'renewMonth', get: (c) => { const d = agreementDates(c, today); return d && d.renews ? d.renews.slice(0, 7) : null; }, label: (v) => (`${v}` < today.slice(0, 7) ? `Ended ${monthWords(v)}` : `Renews ${monthWords(v)}`) },
      // the client's own place AND the places of its requirements (c.locations, from GET /clients): a company with requirements in many places lists them all
      { key: 'location', get: (c) => placesOf(c) },
      { key: 'state', get: (c) => stateOf(c) || 'Not given' },
      { key: 'district', get: (c) => districtOf(c) || 'Not given' },
      { key: 'area', get: (c) => areaOfAddress(c) || 'Not given' },
      { key: 'bdeSeat', get: bdeSeatOf, label: (v, c) => (c && c.bdeLabel) || v },
      // Agreement steps (2026-10-13): the clients whose agreement waits for THIS login (BDE: sent back; Purna Sir; BDE TL).
      { key: 'waiting', get: (c) => (c.agreementWaiting ? '1' : null), label: () => 'Waiting for me' },
      { key: 'agreement', get: (c) => agreementStepOf(c.agreementStatus), label: (v) => agreementStepLabel(v) },
      { key: 'expiring', get: (c) => expiryOf(c, expiringIds, today, in30), label: (v) => EXPIRY_LABEL[v] || v },
      { key: 'hasOpen', get: (c) => (c.openRequirements > 0 ? 'yes' : 'no'), label: (v) => HAS_OPEN_LABEL[v] || v },
      { key: 'status', get: (c) => statusOf(c), label: (v) => (v === 'Prospect' ? 'No requirement in TeamLink yet' : v) },
      { key: 'desk', get: (c) => c.deskStatus || DESK_NONE, label: (v) => (v === DESK_NONE ? 'Not set' : v) },
      { key: 'outstanding', get: (c) => (c.invoiceSummary?.outstanding > 0.5 ? '1' : null), label: () => 'Has unpaid invoices' },
      { key: 'overdue', get: (c) => OVERDUE_STEPS.filter((d) => (c.invoiceSummary?.overdueDays || 0) >= Number(d)), label: (v) => `Late ${v}+ days` },
      // what the client's requirements ask for (2026-11-17): a client is counted under each of its specializations / qualifications / designations
      // LINKED (founder 2026-12-03: "bio chemistry click cheyyaganey, dhaani related dhey designation lo display avvali"): read off each
      // requirement's own specialization + qualification + designation together (reqPairs), so picking Biochemistry leaves only the
      // Biochemistry designations - not every designation of a client that has one Biochemistry requirement
      // THE REQUIREMENT ITSELF (founder 2026-12-04: "reqs filter kuda raavali"): the requirements of the clients shown, narrowed by the recruiter and
      // the specialization / qualification / designation picked
      { key: 'reqId', get: (c) => (c.reqPairs ? [...new Set(pairsOf(c, 'reqId').map((x) => x.id).filter(Boolean))] : []), label: (v) => reqLabelOf.get(v) || v },
      { key: 'reqSpec', get: (c) => (c.reqPairs ? [...new Set(pairsOf(c, 'reqSpec').map((x) => x.s).filter(Boolean))] : c.reqSpecs || []) },
      { key: 'reqQual', get: (c) => (c.reqPairs ? [...new Set(pairsOf(c, 'reqQual').map((x) => x.q).filter(Boolean))] : c.reqQuals || []) },
      { key: 'reqTitle', get: (c) => (c.reqPairs ? [...new Set(pairsOf(c, 'reqTitle').map((x) => x.t).filter(Boolean))] : c.reqTitles || []) },
    ];
  }, [expiringIds, today, ef.reqSpec, ef.reqQual, ef.reqTitle, ef.recruiter, ef.reqId, reqLabelOf]);
  const matchAll = (c) => fields.every((f) => !ef[f.key] || hitField(f, c, ef[f.key]));

  // search → (view) → archived rule. ARCHIVED — hidden from every view
  // unless Status = Archived is chosen; the Status options still count them.
  // The bar's Date range = when the client came on board (its Since date).
  const searched = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    const inRange = (c) => {
      if (!pfDates.from && !pfDates.to) return true;
      const d = istDayOf(c.activeDate || c.createdAt); // the IST day, not the UTC day
      return !!d && (!pfDates.from || d >= pfDates.from) && (!pfDates.to || d <= pfDates.to);
    };
    return clients.filter((c) => inRange(c) && (!moreIds || moreIds.has(c.id)) && (!candIds || candIds.has(c.id))
      // c.aliases = the client's OLD names (matching only: the row below still shows c.name, the official name)
      // every typed word must appear: "palnadu narasaraopet" finds Palnadu Hospital at Narasaraopet (name + location)
      && (!q || matchesText(`${c.name || ''} ${c.location || ''} ${(c.locations || []).join(' ')} ${c.legalName || ''} ${c.clientCode || ''} ${c.displayCode || ''} ${c.contactName || ''} ${c.gst || ''} ${c.street || ''} ${c.area || ''} ${c.pincode || ''} ${(c.aliases || []).join(' ')}`, q))); // the street address too (founder 2026-12-07)
  }, [clients, filters.search, pfDates.from, pfDates.to, moreIds, candIds]);
  // The view (§1) — the scope itself is already the server's.
  // Picking a Status (Inactive, say) reaches past the view: the All Active
  // view must not swallow the very clients the filter asks for.
  const viewRows = useMemo(
    () => (filters.status || filters.desk ? searched : searched.filter((c) => inView(c, currentView))), // a work status too: its card counts every client
    [searched, currentView, filters.status, filters.desk],
  );
  const listRows = useMemo(
    () => (filters.status === 'Archived' ? viewRows : viewRows.filter((c) => statusOf(c) !== 'Archived')),
    [viewRows, filters.status],
  );
  const facets = useLocalFacets(listRows, fields, ef);
  // State / District / City: every login that has places to pick from - team leads too (founder 2026-12-03)
  const showPlaces = has('location') || ['state', 'district', 'location'].some((k) => (facets[k] || []).some((o) => o.value !== 'Not given'));
  // Every status is offered — Inactive and Archived included — whatever the view.
  const statusFacets = useLocalFacets(searched, fields, ef);

  const filtered = useMemo(() => {
    const sortFn = (SORTS[currentSort] || SORTS.name)[1];
    // Unsigned = working clients only (founder 2026-12-07: the card says 41, the list must say 41 too - not the 3 Inactive ones)
    let out = listRows.filter(matchAll).filter((c) => !(filters.signed === 'no' && !filters.status && statusOf(c) === 'Inactive')).sort(sortFn);
    if (sortRev) out = out.reverse();
    // NEW CLIENTS (added in the last 7 days) come first, newest first, whatever the sort; the New button shows only them.
    const fresh = out.filter(isNewClient).sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt));
    if (onlyNew) return fresh;
    return fresh.length ? [...fresh, ...out.filter((c) => !isNewClient(c))] : out;
  }, [listRows, ef, fields, currentSort, sortRev, onlyNew]); // eslint-disable-line react-hooks/exhaustive-deps
  const newCount = useMemo(() => listRows.filter(isNewClient).length, [listRows]);
  // The work status cards count what the other filters leave (founder 2026-11-05: "filter pettinappudu, running avi kuda vaati related ey raavali"):
  // the same rule as the filter counts, so pressing Running does not empty the other cards.
  // THE SAME CLIENTS AS TOTAL (founder 2026-12-07: "count tally avvatledhu" - the view hid the 5 Inactive clients, so Running + On hold +
  // Stopped + No requirement + Not set was 245 against Total 250): every client but the archived, whatever the view or Status picked
  const deskRows = useMemo(
    () => searched.filter((c) => statusOf(c) !== 'Archived' && (!onlyNew || isNewClient(c)) && fields.every((f) => f.key === 'desk' || f.key === 'status' || !ef[f.key] || hitField(f, c, ef[f.key]))),
    [searched, ef, fields, onlyNew], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const deskN = (w) => deskRows.filter((c) => (c.deskStatus || DESK_NONE) === w).length;
  const paged = usePaged(filtered);

  // The bar's options — the same counted facets (names only).
  const barOptions = useMemo(() => ({
    department: facets.department || [],
    clientId: facets.clientId || [],
    people: [
      ...(facets.owner || []).map((o) => ({ ...o, value: `bde:${o.value}`, group: 'Client managers (BDE)' })),
      ...(facets.recruiter || []).map((o) => ({ ...o, value: `rec:${o.value}`, group: 'Recruiters' })), // clients each recruiter works on
    ],
  }), [facets]);


  if (!allowed) {
    return (
      <div className="notice clrole-denied">
        Clients is not part of your role. You see client names on your requirements.
      </div>
    );
  }

  const chips = [
    { key: 'onCand', label: 'Candidate', value: onCand ? onCand.name : '', onRemove: () => setOnCand(null) },
    { key: 'search', label: 'Search', value: filters.search, onRemove: () => setFilter({ search: '' }) },
    { key: 'industry', label: 'Industry', value: filters.industry, onRemove: () => setFilter({ industry: '' }) },
    { key: 'status', label: 'Status', value: filters.status === 'Prospect' ? 'No requirement in TeamLink yet' : filters.status, onRemove: () => setFilter({ status: '' }) },
    { key: 'desk', label: 'Work status', value: filters.desk === DESK_NONE ? 'Not set' : filters.desk, onRemove: () => setFilter({ desk: '' }) },
    { key: 'unassigned', label: 'Client manager', value: filters.unassigned ? 'Nobody yet' : '', onRemove: () => setFilter({ unassigned: '' }) },
    { key: 'expiring', label: 'Agreement ends', value: filters.expiring ? (EXPIRY_LABEL[filters.expiring] || filters.expiring) : '', onRemove: () => setFilter({ expiring: '' }) },
    { key: 'signed', label: 'Agreement', value: SIGNED_LABEL[filters.signed] || '', onRemove: () => setFilter({ signed: '' }) },
    { key: 'contactCheck', label: 'Contact details', value: CONTACT_CHECK_LABEL[filters.contactCheck] || '', onRemove: () => setFilter({ contactCheck: '' }) },
    { key: 'reqId', label: 'Requirement', value: filters.reqId ? String(filters.reqId).split(',').map((v) => reqLabelOf.get(v) || v).join(', ') : '', onRemove: () => setFilter({ reqId: '' }) },
    { key: 'signedYear', label: 'Signed in', value: filters.signedYear || '', onRemove: () => setFilter({ signedYear: '' }) },
    { key: 'renewMonth', label: 'Renews', value: filters.renewMonth ? String(filters.renewMonth).split(',').map(monthWords).join(', ') : '', onRemove: () => setFilter({ renewMonth: '' }) },
    { key: 'feeTerm', label: 'Commission', value: filters.feeTerm ? csvToList(filters.feeTerm).join(', ') : '', onRemove: () => setFilter({ feeTerm: '' }) },
    { key: 'replTerm', label: 'Replacement', value: filters.replTerm ? csvToList(filters.replTerm).join(', ') : '', onRemove: () => setFilter({ replTerm: '' }) },
    { key: 'payTerm', label: 'Payment due', value: filters.payTerm ? csvToList(filters.payTerm).join(', ') : '', onRemove: () => setFilter({ payTerm: '' }) },
    { key: 'gstPct', label: 'GST', value: filters.gstPct ? csvToList(filters.gstPct).map((g) => `${g}${g === 'Not set' ? '' : '%'}`).join(', ') : '', onRemove: () => setFilter({ gstPct: '' }) },
    { key: 'gstNo', label: 'GST number', value: filters.gstNo ? csvToList(filters.gstNo).map((g) => (g === 'none' ? 'No GST number' : g)).join(', ') : '', onRemove: () => setFilter({ gstNo: '' }) },
    { key: 'tdsPct', label: 'TDS', value: filters.tdsPct ? csvToList(filters.tdsPct).map((g) => `${g}${g === 'Not set' ? '' : '%'}`).join(', ') : '', onRemove: () => setFilter({ tdsPct: '' }) },
    { key: 'waiting', label: 'Agreements', value: filters.waiting ? 'Waiting for me' : '', onRemove: () => setFilter({ waiting: '' }) },
    { key: 'location', label: 'City / town', value: filters.location ? csvToList(filters.location).join(', ') : '', onRemove: () => setFilter({ location: '' }) },
    { key: 'state', label: 'State', value: filters.state ? csvToList(filters.state).join(', ') : '', onRemove: () => setFilter({ state: '' }) },
    { key: 'district', label: 'District', value: filters.district ? csvToList(filters.district).join(', ') : '', onRemove: () => setFilter({ district: '' }) },
    { key: 'bdeSeat', label: 'BDE', value: filters.bdeSeat ? csvToList(filters.bdeSeat).join(', ') : '', onRemove: () => setFilter({ bdeSeat: '' }) },
    { key: 'agreement', label: 'Agreement', value: filters.agreement ? agreementStepLabel(filters.agreement) : '', onRemove: () => setFilter({ agreement: '' }) },
    { key: 'hasOpen', label: 'Has open requirements', value: HAS_OPEN_LABEL[filters.hasOpen] || '', onRemove: () => setFilter({ hasOpen: '' }) },
    { key: 'outstanding', label: 'Has unpaid invoices', value: filters.outstanding ? 'Yes' : '', onRemove: () => setFilter({ outstanding: '' }) },
    { key: 'reqSpec', label: 'Specialization', value: filters.reqSpec ? csvToList(filters.reqSpec).join(', ') : '', onRemove: () => setFilter({ reqSpec: '' }) },
    { key: 'reqQual', label: 'Qualification', value: filters.reqQual ? csvToList(filters.reqQual).join(', ') : '', onRemove: () => setFilter({ reqQual: '' }) },
    { key: 'reqTitle', label: 'Designation', value: filters.reqTitle ? csvToList(filters.reqTitle).join(', ') : '', onRemove: () => setFilter({ reqTitle: '' }) },
    { key: 'overdue', label: 'Late', value: filters.overdue ? `${filters.overdue}+ days` : '', onRemove: () => setFilter({ overdue: '' }) },
  ];

  const a = meta?.actions || {};
  // The mini numbers only when the columns themselves are hidden (fewer elements).
  const showMini = role && role !== 'accounts' && !visibleCols.includes('activeReqs');
  const money = (v, bad = false) => (v == null ? '—' : <span className={`clrole-money${bad && v > 0 ? ' bad' : ''}`}>{inr(v)}</span>);

  const cell = (key, c) => {
    const to = (t) => `/clients/${c.id}?tab=${t}`;
    const inv = c.invoiceSummary;
    switch (key) {
      case 'code': return <td key={key}><span className="clrel-code">{c.displayCode || '—'}</span></td>;
      case 'industry': return <td key={key} className="cell-muted">{c.industry || '—'}</td>;
      // THE ADDRESS'S TOWN WHEN NO LOCATION IS TYPED (founder 2026-12-07: "159 have a street address, these also should display"): the same
      // town the City filter reads from the street address (townOfAddress); the full address on hover
      case 'location': { const place = c.location || townOfAddress(c); const sub = [areaOfAddress(c), c.state && c.state !== place ? c.state : null].filter((x) => x && x !== place).join(' · '); return <td key={key} className="cell-muted clrel-wrap" title={c.street || undefined}>{place || '—'}{sub ? <span className="clrel-sub">{sub}</span> : null}</td>; }
      case 'legal': return <td key={key} className="cell-muted">{c.legalName || '—'}</td>;
      case 'department': return <td key={key} className="cell-muted clrel-wrap cl-dept">{deptLabel(deptOfClient(c, myDepts)) || '—'}{(c.teamLeads || []).length > 0 && <span className="clrel-sub cl-tl">{`TL ${c.teamLeads.join(', ')}`}</span>}</td>;
      case 'tax': return <td key={key} className="cell-muted">{c.gst || '—'}<span className="clrel-sub">{c.pan ? `PAN ${c.pan}` : ''}</span></td>;
      case 'contact':
        return (
          <td key={key} className="cell-muted clrel-wrap">
            {c.contactName || '—'}
            <span className="clrel-sub">{[c.contactPhone, c.contactEmail].filter(Boolean).join(' · ')}</span>
          </td>
        );
      case 'bde':
        return (
          <td key={key} className="cell-muted">
            {/* "Name · Position", e.g. Vasavi V · BDE MED (user, 2026-10-09). */}
            {c.bdeOwner
              ? <span title={c.bdeLabel || c.bdeOwner}>{c.bdeLabel || c.bdeOwner}</span>
              : (c.bdeName ? <span title="From its requirements. No client manager is set on the client.">{c.bdeLabel || c.bdeName}</span> : null)}
            {!String(c.bdeOwner || '').trim() && (role === 'admin' || role === 'mgmt' || role === 'bde')
              ? <span className="clrel-sub"><span className="clrel-pill warn">Nobody yet</span></span> : null}
            {!c.bdeOwner && !c.bdeName && !(role === 'admin' || role === 'mgmt' || role === 'bde') ? '—' : null}
          </td>
        );
      case 'activeReqs': return <td key={key} className="clrel-num"><RelNum value={c.activeRequirements} to={to('requirements')} title={`${c.totalRequirements || 0} requirements in total`} /></td>;
      case 'candidates': return <td key={key} className="clrel-num"><RelNum value={c.candidatesTotal} to={to('candidates')} /></td>;
      case 'submitted': return <td key={key} className="clrel-num"><RelNum value={c.candidatesSubmitted} to={to('candidates')} /></td>;
      case 'interviews': return <td key={key} className="clrel-num"><RelNum value={c.clientInterviews} to={to('interviews')} /></td>;
      case 'selected': return <td key={key} className="clrel-num"><RelNum value={c.selectedCount} to={to('selected')} /></td>;
      case 'joined': return <td key={key} className="clrel-num"><RelNum value={c.joinedCount} to={role === 'accounts' ? to('invoices') : to('selected')} /></td>;
      case 'pending': return <td key={key} className="clrel-num"><RelNum value={c.pendingDecisions} to={to('candidates')} /></td>;
      case 'agreement': {
        // ATS layout v3 — Signed / Unsigned, read off the agreement step.
        const signed = agreementIsSigned(c.agreementStatus);
        return (
          <td key={key}>
            <StatusChip status={signed ? 'Signed' : 'Unsigned'} tone={signed ? 'green' : 'amber'} title={`Step: ${agreementStepLabel(c.agreementStatus)}`} />
            {c.agreementStageLabel && <> <StageChip label={c.agreementStageLabel} colour={c.agreementStageColour} /></>}
            <span className="clrel-sub">
              {`Step: ${agreementStepLabel(c.agreementStatus)}`}
              {(() => { const d = agreementDates(c, today); if (!d) return ''; return `${d.signed ? ` · signed ${dayWords(d.signed)}` : ''}${d.renews ? ` · ${d.renews < today ? 'ended' : (d.explicit ? 'ends' : 'renews')} ${dayWords(d.renews)}${expiringIds.has(c.id) ? ' (soon)' : ''}` : ''}`; })()}
            </span>
          </td>
        );
      }
      // WHO WORKS ON THE CLIENT (founder 2026-12-07: "ey recruiters ki assign ayyi vundho adhi kuda display avvali"): the recruiters on its
      // requirements and those whose candidates are on it - a team lead sees only her own team (GET /clients recruiters)
      case 'recruiters': { const rs = c.recruiters || []; return <td key={key} className="cell-muted clrel-wrap" title={rs.join(', ')}>{rs.length ? <MoreNames names={rs} max={3} /> : '—'}</td>; }
      case 'desk': return <td key={key}>{c.deskStatus ? <StatusChip status={c.deskStatus} tone={DESK_TONE[c.deskStatus]} /> : <span className="cell-muted">Not set</span>}</td>;
      case 'status': return <td key={key}><StatusChip status={statusWord(statusOf(c))} tone={statusOf(c) === 'Active' ? 'green' : statusOf(c) === 'Prospect' ? 'blue' : 'amber'} title={statusOf(c) === 'Prospect' ? NEW_HELP : (c.workStatus || c.status || '')} /></td>;
      case 'health':
        return (
          <td key={key}>
            {c.health ? <span className={`clrole-health ${c.health}`} title={`${HEALTH_HINT[c.health] || ''}${c.healthDays != null ? `. Last update ${c.healthDays} days ago.` : ''}`}>{c.healthLabel}</span> : '—'}
          </td>
        );
      case 'fee': return <td key={key} className="clrel-num">{c.agreementFeePercent != null ? `${c.agreementFeePercent}%` : '—'}</td>;
      case 'terms': return <td key={key} className="cell-muted clrel-wrap">{c.paymentTerms || '—'}</td>;
      case 'guarantee':
        return (
          <td key={key} className="cell-muted clrel-wrap">
            {c.guaranteePeriod || '—'}
            {c.inGuarantee ? <span className="clrel-sub"><span className="clrel-pill warn">{`${c.inGuarantee} in guarantee`}</span></span> : null}
          </td>
        );
      case 'invoiced': return <td key={key}>{inv ? money(inv.invoiced) : '—'}</td>;
      case 'received': return <td key={key}>{inv ? money(inv.received) : '—'}</td>;
      case 'revenue': return <td key={key}>{c.revenue != null ? money(c.revenue) : '—'}</td>;
      case 'outstanding':
        return (
          <td key={key}>
            {inv ? money(inv.outstanding, true) : '—'}
            {inv && inv.overdue ? <span className="clrel-sub" style={{ textAlign: 'right' }}>{`${inv.overdue} late`}</span> : null}
          </td>
        );
      case 'overdueDays':
        return <td key={key} className={`clrole-money${inv && inv.overdueDays ? ' bad' : ''}`}>{inv && inv.overdueDays ? `${inv.overdueDays} days late` : '—'}</td>;
      case 'invoiceStatus':
        return (
          <td key={key}>
            {inv && inv.status
              ? <StatusChip status={inv.status === 'Overdue' ? 'Late' : inv.status} tone={inv.status === 'Paid' ? 'green' : inv.status === 'Overdue' ? 'red' : 'amber'} title={`${inv.count} invoice(s) · ${inv.paid} paid · ${inv.pending} pending`} />
              : <span className="cell-muted">—</span>}
          </td>
        );
      case 'lastActivity':
        return (
          <td key={key} className="cell-muted clrel-wrap" title={c.lastActivityWhat || ''}>
            {lastActivityText(c) || '—'}
            {c.lastActivityWhat ? <span className="clrel-sub">{c.lastActivityWhat}</span> : null}
          </td>
        );
      case 'owner': return <td key={key} className="cell-muted clrel-wrap">{c.accountManager || '—'}<span className="clrel-sub">{deptLabel(deptOfClient(c, myDepts)) || ''}</span></td>;
      case 'next':
        return (
          <td key={key} className="clrel-next">
            <span className="cell-muted" style={{ fontSize: 12 }}>
              {c.nextAction || c.workStatus || '—'}
              {c.nextActionOwner ? ` · ${c.nextActionOwner}` : ''}
              {c.nextActionDue ? ` · due ${c.nextActionDue}` : ''}
            </span>
          </td>
        );
      default: return <td key={key} />;
    }
  };

  // Counts leave the archived clients out unless Status = Archived is chosen.
  const listedCount = filters.status === 'Archived' ? clients.length : clients.filter((c) => statusOf(c) !== 'Archived').length;
  const narrowed = filtered.length !== listedCount;
  const tickedNow = ticked.filter((id) => filtered.some((c) => c.id === id)); // ticks that are still in the list

  // v4 overview — counted over the rows the list shows (filtered), as the cards were.
  const seeAgreement = allowedCols.includes('agreement');
  // INACTIVE (founder 2026-11-04, for the BDE / BDE TL logins: "active, inactive, no req ... add cheyu"): counted past the
  // All Active view, which hides them; pressing the card lists them (Status = Inactive).
  // ...and it follows the other filters (founder 2026-12-01: "inactive tab lo 5 chupisthundhi, kindhaki scroll chesthey 4 ey"):
  // with Department = Education it counts only Education's inactive clients, the same ones the list shows when pressed.
  // TOTAL = EVERY CLIENT, active and inactive together (founder 2026-12-01: "total lo active inactive kalipi vundali kadha"): all but the
  // archived, with the other filters on, whatever the view or the Status picked.
  const totalRows = searched.filter((c) => statusOf(c) !== 'Archived' && fields.every((f) => f.key === 'status' || !ef[f.key] || hitField(f, c, ef[f.key])));
  // TOTAL AND ACTIVE, CLEARLY DIFFERENT (founder 2026-12-10: "total clients, active clients, differentiation clear ga vundali"): both counted over
  // the same clients as Total (whatever Status card is pressed), so Total = Active + No requirement yet + Inactive always tallies
  const prospectN = totalRows.filter((c) => statusOf(c) === 'Prospect').length;
  const waitingN = clients.filter((c) => c.agreementWaiting).length;
  // THE SAME CLIENTS AS TOTAL, IN EVERY LOGIN (founder 2026-12-07: "developer login lo 41 unsigned, BDE logins lo 44"): the admin view
  // "All Active" hid the 3 Inactive clients that a BDE's "Clients in my area" shows, so the cards are counted over every client but the
  // archived, with the other filters on (totalRows), and pressing one shows them all
  // ...the clients we work with only (founder 2026-12-07: 44 had the 3 Inactive clients in it - nobody chases their signature): 41 everywhere
  const workingRows = totalRows.filter((c) => statusOf(c) !== 'Inactive');
  const unsignedN = workingRows.filter((c) => !agreementIsSigned(c.agreementStatus)).length;
  const noOpenN = workingRows.filter((c) => !(c.openRequirements > 0)).length;
  const openJobsN = role === 'accounts' ? null : filtered.reduce((n, c) => n + (Number(c.activeRequirements) || 0), 0);
  // RENEWALS IN 30 DAYS (founder 2026-12-01: "keep this in ats also" - the Client CRM card): the agreement term ends within 30 days (or a
  // written end date has passed); GET /clients/renewals, the same rule as the CRM. Only for a login that sees agreements.
  const [renewOf, setRenewOf] = useState(null);
  useEffect(() => {
    if (!seeAgreement) return;
    api.get('/clients/renewals').then((r) => setRenewOf(new Map(((r.data && r.data.rows) || []).map((x) => [x.id, x])))).catch(() => setRenewOf(new Map()));
  }, [seeAgreement]);
  const renewRows = renewOf ? filtered.filter((c) => c.status !== 'Inactive' && renewOf.has(c.id) && ['Expired', 'Renews in 30 days'].includes(renewOf.get(c.id).state))
    .sort((a, b) => (renewOf.get(a.id).days ?? 0) - (renewOf.get(b.id).days ?? 0)) : [];
  const toTable = () => document.getElementById('ccr-client-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // A CARD OPENS ITS LIST (founder 2026-11-30: "ee cards meedha click chesthey em open avvatledhu"): the card filters the list below
  // AND brings it into view, so the click visibly does something.
  // THE LIST OPENS RIGHT THERE (founder 2026-12-01: "ee card meedha click chesthey list mottham akkadey open avvali"): the card
  // still filters the big list, and its clients open in a panel just under the cards; pressing the card again closes it.
  const pickCard = (patch, key) => {
    setFilter(patch); setCardOpen(Object.values(patch).some(Boolean) ? key : null);
    // a card counted over every client (Unsigned, No open requirement): the list shows every client too, not only the active ones
    // (the cards count the active clients: the admin's "All Active" list shows the same rows; a BDE's "my area" list also shows the inactive ones)
  };
  const toggleCard = (key) => setCardOpen((k) => (k === key ? null : key));
  // CLIENTS BY DEPARTMENT COUNTS EVERY CLIENT, active and inactive (founder 2026-12-01: "ikkada kuda, clients yokka total count raavali
  // kadha" - it read 119 + 96 + 30 = 245, the All Active view): every client but the archived, with the other filters on, the same set
  // as the Total card; the panel says the total.
  const deptCount = new Map(); const deptActive = new Map(); // total and active, with the department's team leads (founder 2026-12-10)
  searched.filter((c) => statusOf(c) !== 'Archived' && fields.every((f) => f.key === 'status' || f.key === 'department' || !ef[f.key] || hitField(f, c, ef[f.key])))
    .forEach((c) => { const k = deptOfClient(c, myDepts) || NO_DEPT; deptCount.set(k, (deptCount.get(k) || 0) + 1); if (statusOf(c) === 'Active') deptActive.set(k, (deptActive.get(k) || 0) + 1); });
  const deptTotal = [...deptCount.values()].reduce((n, v) => n + v, 0);
  const deptRows = [...deptCount.entries()].map(([value, count]) => ({
    key: value, label: value === NO_DEPT ? 'No department' : deptLabel(value), value: count, active: pf.department === value,
    sub: [`${deptActive.get(value) || 0} active`, ((meta?.teamLeads || {})[value] || []).length ? `TL ${meta.teamLeads[value].join(', ')}` : ''].filter(Boolean).join(' · '),
    onClick: () => setPf({ ...pf, department: pf.department === value ? '' : value }),
  })).sort((x, y) => y.value - x.value);
  const agrRows = (facets.agreement || []).map((o) => ({
    key: o.value, label: o.label, value: o.count, active: filters.agreement === o.value,
    onClick: has('agreement') ? () => setFilter({ agreement: filters.agreement === o.value ? '' : o.value }) : undefined,
  })).sort((x, y) => y.value - x.value);
  const topClients = role === 'accounts' ? [] : [...filtered]
    .filter((c) => Number(c.activeRequirements) > 0)
    .sort((x, y) => (Number(y.activeRequirements) || 0) - (Number(x.activeRequirements) || 0))
    .slice(0, 5)
    .map((c) => ({ key: c.id, name: c.name, value: Number(c.activeRequirements), to: `/clients/${c.id}` }));
  const unassignedN = (facets.unassigned || [])[0]?.count;
  const attention = [
    seeAgreement && {
      key: 'unsigned', count: unsignedN, tone: 'red', label: 'Unsigned agreement', sub: 'Requirements wait for the client to sign', active: filters.signed === 'no',
      onClick: () => setFilter({ signed: filters.signed === 'no' ? '' : 'no' }),
    },
    meta?.expiring?.count > 0 && {
      key: 'expiring', count: meta.expiring.count, tone: 'red', label: 'Agreement ending soon', sub: `Ends or renews in ${meta.expiring.days} days`, active: filters.expiring === '30',
      onClick: () => setFilter({ expiring: filters.expiring === '30' ? '' : '30' }),
    },
    has('unassigned') && unassignedN > 0 && {
      key: 'nobde', count: unassignedN, tone: 'red', label: 'No client manager', sub: 'Nobody looks after these clients', active: !!filters.unassigned,
      onClick: () => setFilter({ unassigned: filters.unassigned ? '' : '1' }),
    },
    {
      key: 'noopen', count: noOpenN, tone: 'red', label: 'No open requirement', sub: 'Nothing to hire for right now', active: filters.hasOpen === 'no',
      onClick: () => setFilter({ hasOpen: filters.hasOpen === 'no' ? '' : 'no' }),
    },
  ].filter(Boolean);

  return (
    <div className="crq4 crq4-clients">
      {/* Spec 2026-10-03 §B — title, question, Import / Export / History, ONE
          primary button (v4: the module header; the Shell's strip sits under it).
          §3 — Import (Admin) · Export (Admin, Management, BDE own, Accounts):
          /ats-io/access decides, the ats-io routes enforce. The "current view"
          export sends the ids of the rows shown when narrowed; the server keeps
          only those of its own scoped GET /clients. */}
      <CrqHead
        sub="Every company we find people for, and how their requirements are going."
          scope={loaded ? <ScopeLine user={user} count={listedCount} noun="client" inline label={meta?.areaLabel} /> : 'Loading…'}
        tools={(
          <>
            {a.merge ? <span className="crq4-extra"><ClientDuplicatesButton /></span> : null}
            {/* founder 2026-12-04: company papers to any client or anyone (shows only for Super Admin / Admin / HR - the server decides) */}
            <CompanyDocsButton />
            {meta ? (
              <AtsDataTools
                module="clients"
                kinds={['clients']}
                onImported={load}
                body={() => ({ ids: narrowed ? filtered.map((c) => c.id) : null })}
              />
            ) : null}
            {newCount > 0 || onlyNew ? (
              <button type="button" className={`btn${onlyNew ? ' btn-primary' : ''}`} title="Clients added in the last 7 days, newest first. Click again to see everyone." onClick={() => setOnlyNew((v) => !v)}>{`🆕 New (${newCount})`}</button>
            ) : null}
            {/* founder 2026-10-29: a client who signed outside the ATS (the BDE team and Admin; the server checks) */}
            {a.add && ['bde', 'admin'].includes(role) ? <AddSignedClientButton onAdded={load} /> : null}
            {/* 2026-11-03: the BDE desk's Excel follow-up sheets, line by line into each client's Follow-ups (the server checks) */}
            {['bde', 'admin'].includes(role) ? <FollowUpImportButton onDone={(m) => setFlash(m)} /> : null}
            {a.add ? (
              <button type="button" className="btn btn-primary" onClick={() => { setFlash(''); setAdding(true); }}>{trZ('+ Add client')}</button>
            ) : null}
          </>
        )}
      />

      {/* ONE filter card: Department · Date range · Client · Client manager (the
          page filter bar, kept in the URL) + Status · Signed? · Location + Search. */}
      <FilterCard
        search={{
          value: filters.search,
          onChange: (v) => setFilter({ search: v }),
          placeholder: role === 'tl' || role === 'accounts' ? 'Search clients…' : 'Search name, code, contact or GST…',
        }}
      >
        <PageFilterBar stacked value={pf} onChange={setPf} options={barOptions} show={{ department: true, dateRange: true, client: true, people: role !== 'accounts' }} /> {/* team leads too (founder 2026-12-03: "recruiter/bde dropdown tls logins lo kuda kanipinchali") */}
        {role !== 'accounts' && <div className="lph-facet"><span className="lph-facet-lbl">Candidate</span><CandidatePick value={onCand} onPick={setOnCand} /></div>}
        {allowedCols.includes('desk') && <FacetSelect label="Work status" value={filters.desk} onChange={(v) => setFilter({ desk: v })} options={facets.desk} allLabel="Any work status" />}
        {has('status') && <FacetSelect label="Active / Inactive" value={filters.status} onChange={(v) => setFilter({ status: v })} options={statusFacets.status} allLabel="Active and inactive" />}
        {(facets.contactCheck || []).length > 0 && <FacetSelect label="Contact details" value={filters.contactCheck || ''} onChange={(v) => setFilter({ contactCheck: v })} options={[...facets.contactCheck].sort((x, y) => CONTACT_CHECK_ORDER.indexOf(x.value) - CONTACT_CHECK_ORDER.indexOf(y.value))} allLabel="Any contact details" title="Does the client have a working phone number and a proper e-mail id (primary, secondary, billing, recruitment or a person on its Contacts)? Pick a Department too for that department's count." />}
        {(has('agreement') || seeAgreement) && <FacetSelect label="Signed?" value={filters.signed} onChange={(v) => setFilter({ signed: v })} options={facets.signed} allLabel="Signed or not" />}
        {(has('agreement') || seeAgreement) && (facets.signedYear || []).length > 0 && <FacetSelect multi stacked label="Agreement signed in" value={filters.signedYear} onChange={(v) => setFilter({ signedYear: v })} options={[...(facets.signedYear || [])].sort((a, b) => String(b.value).localeCompare(String(a.value)))} allLabel="Any year" title="The year the client signed the agreement" />}
        {(has('agreement') || seeAgreement) && (facets.renewMonth || []).length > 0 && <FacetSelect multi stacked label="Renews / ends" value={filters.renewMonth} onChange={(v) => setFilter({ renewMonth: v })} options={[...(facets.renewMonth || [])].sort((a, b) => String(a.value).localeCompare(String(b.value)))} allLabel="Any month" title="When the agreement's current term ends: the written end date, else 12 months from its start" />}
        {(facets.feeTerm || []).length > 0 && <FacetSelect multi stacked label="Commission" value={filters.feeTerm} onChange={(v) => setFilter({ feeTerm: v })} options={facets.feeTerm} allLabel="Any commission" title="The agreed fee: % of annual CTC, fixed amount or slabs" />}
        {(facets.replTerm || []).length > 0 && <FacetSelect multi stacked label="Replacement" value={filters.replTerm} onChange={(v) => setFilter({ replTerm: v })} options={facets.replTerm} allLabel="Any replacement period" title="The agreed replacement / guarantee period" />}
        {(facets.payTerm || []).length > 0 && <FacetSelect multi stacked label="Payment due" value={filters.payTerm} onChange={(v) => setFilter({ payTerm: v })} options={facets.payTerm} allLabel="Any payment terms" title="When the invoice must be paid" />}
        {(facets.gstPct || []).length > 0 && <FacetSelect multi stacked label="GST %" value={filters.gstPct} onChange={(v) => setFilter({ gstPct: v })} options={facets.gstPct} allLabel="Any GST %" title="Which GST % each client is billed at" />}
        {(facets.gstNo || []).length > 0 && <FacetSelect multi stacked label="GST number" value={filters.gstNo} onChange={(v) => setFilter({ gstNo: v })} options={facets.gstNo} allLabel="Any GST number" title="The client's GST number, or clients with no GST number saved" />}
        {(facets.tdsPct || []).length > 0 && <FacetSelect multi stacked label="TDS %" value={filters.tdsPct} onChange={(v) => setFilter({ tdsPct: v })} options={facets.tdsPct} allLabel="Any TDS %" title="Which TDS % each client deducts" />}
        {(facets.bdeSeat || []).length > 0 && <FacetSelect multi stacked label="BDE" value={filters.bdeSeat || ''} onChange={(v) => setFilter({ bdeSeat: v })} options={facets.bdeSeat} allLabel="All BDEs" title="Pick a name to see only that BDE's clients" />}
        <FacetSelect multi stacked label="Specialization" value={filters.reqSpec || ''} onChange={(v) => setFilter({ reqSpec: v })} options={facets.reqSpec} allLabel="All specializations" title="Clients whose requirements ask for this specialization" />
        <FacetSelect multi stacked label="Qualification" value={filters.reqQual || ''} onChange={(v) => setFilter({ reqQual: v })} options={facets.reqQual} allLabel="All qualifications" title="Clients whose requirements ask for this qualification" />
        <FacetSelect multi stacked label="Designation" value={filters.reqTitle || ''} onChange={(v) => setFilter({ reqTitle: v })} options={facets.reqTitle} allLabel="All designations" title="Clients with a requirement for this role" />
        {/* OPEN AND CLOSED COUNTED (founder 2026-12-07: "open req & closed req count teliyali"): open ones first, the split on top and on the button */}
        {(facets.reqId || []).length > 0 && (() => {
          const isClosed = (o) => String(o.label || '').endsWith(' (closed)');
          const opts = [...facets.reqId].sort((a, b) => Number(isClosed(a)) - Number(isClosed(b)));
          const closedN = opts.filter(isClosed).length;
          const openN = opts.length - closedN;
          return <FacetSelect multi stacked label={`Requirement (${openN} open · ${closedN} closed)`} value={filters.reqId || ''} onChange={(v) => setFilter({ reqId: v })} options={opts} allLabel="All requirements" parts={[[`${opts.length} requirements`], [`${openN} open`, (o) => !isClosed(o)], [`${closedN} closed`, isClosed]]} title="The requirements of the clients shown - pick a recruiter to see only theirs" />;
        })()}
        {showPlaces && <FacetSelect multi stacked label="State" value={filters.state} onChange={(v) => setFilter({ state: v })} options={facets.state} allLabel="All states" />}
        {showPlaces && <FacetSelect multi stacked label="District" value={filters.district} onChange={(v) => setFilter({ district: v })} options={facets.district} allLabel="All districts" title="Where the agreement's address names the district" />}
        {showPlaces && <FacetSelect multi stacked label="City / town" value={filters.location} onChange={(v) => setFilter({ location: v })} options={facets.location} allLabel="All cities / towns" />}
        {showPlaces && (facets.area || []).some((o) => o.value !== 'Not given') && <FacetSelect multi stacked label="Street / area" value={filters.area || ''} onChange={(v) => setFilter({ area: v })} options={facets.area} allLabel="All streets / areas" title="The area in the client's address (from the agreement), the part just before the town" />}
      </FilterCard>

      {/* THE RECRUITER'S REQUIREMENTS (founder 2026-12-04: "open & closed & ahh reqs akkada kanipinchali, clients yela kanipistharo alaaga reqs kuda
          kanipinchali, evariki assign chesi vunnavi vallaki"): with a recruiter picked, their requirements at the clients shown - open and closed */}
      {loaded && ef.recruiter && <RecruiterReqs who={ef.recruiter} clients={filtered} pairsOf={pairsOf} onOpen={(id) => navigate(`/requirements/${id}`)} />}
      {loaded && ef.recruiter && (() => {
        // the page's other filters (client, department, requirement…) narrow these candidates too
        const known = new Set(clients.map((c) => c.id)); const here = new Set(filtered.map((c) => c.id));
        const reqs = ef.reqId ? new Set(String(ef.reqId).split(',')) : null;
        return <RecruiterCandidates who={ef.recruiter} keep={(r) => (!known.has(r.clientId) || here.has(r.clientId)) && (!reqs || reqs.has(r.reqId))} />;
      })()}

      {loaded && clients.length > 0 && (
        <>
          {/* Running, On hold, Stopped, No requirement at a glance; press one to list those clients */}
          {allowedCols.includes('desk') && (
            <>
            <div className="clients-desk-head small-muted">Work status <Help text={WORK_STATUS_RULES} /></div>
            <div className="clients-desk" role="group" aria-label="Clients by work status">
              {[...DESK_WORDS, DESK_NONE].map((w) => {
                const n = deskN(w);
                return (
                  <button key={w} type="button" title={WORK_STATUS_HELP[w === DESK_NONE ? 'Not set' : w]} className={`clients-desk-btn tone-${DESK_TONE[w] || 'none'}${filters.desk === w ? ' on' : ''}`} onClick={() => setFilter({ desk: filters.desk === w ? '' : w })}>
                    <span>{w === DESK_NONE ? 'Not set' : w} <Help text={WORK_STATUS_HELP[w === DESK_NONE ? 'Not set' : w]} focusable={false} /></span><b>{n}</b>
                  </button>
                );
              })}
            </div>
            </>
          )}
          <KpiRow className="crq4-kpis">
            <KpiTile icon="building" tone="blue" label="Total Clients" value={totalRows.length} sub="Every client, all together" active={cardOpen === 'total'} onClick={() => toggleCard('total')} title="Show every client here, active and inactive" />
            {/* Running / Stopped in the place of Active / Inactive, which are a filter on top (founder 2026-12-11) */}
            {allowedCols.includes('desk') && <KpiTile icon="check" tone="green" label="Running" value={deskN('Running')} sub="Work is going on with them" title={WORK_STATUS_HELP.Running} active={filters.desk === 'Running'} onClick={() => pickCard({ desk: filters.desk === 'Running' ? '' : 'Running' }, 'running')} />}
            {allowedCols.includes('desk') && <KpiTile icon="x" tone="red" label="Stopped" value={deskN('Stopped')} sub="Not working with them now" title={WORK_STATUS_HELP.Stopped} active={filters.desk === 'Stopped'} onClick={() => pickCard({ desk: filters.desk === 'Stopped' ? '' : 'Stopped' }, 'stopped')} />}
            <KpiTile icon="star" tone="violet" label={<>No requirement in TeamLink yet <Help text={newHelp} focusable={false} /></>} value={prospectN} sub={blind ? 'Waiting for the first requirement' : 'Send the agreement or ask for the first requirement'} title={newHelp} active={filters.status === 'Prospect'} onClick={has('status') ? () => { const on = filters.status === 'Prospect'; pickCard({ status: on ? '' : 'Prospect' }, 'prospect'); setSortBy(on ? 'name' : 'onFile'); } : () => toggleCard('total')} />
            {(waitingN > 0 || filters.waiting) && <KpiTile icon="file" tone="blue" label="Agreements waiting for you" value={waitingN} sub="Your turn: press one to see them" active={!!filters.waiting} onClick={() => pickCard({ waiting: filters.waiting ? '' : '1' }, 'waiting')} />}
            {seeAgreement && <KpiTile icon="file" tone="amber" label="Unsigned Agreement" value={unsignedN} sub="Requirements wait for it" active={filters.signed === 'no'} onClick={() => pickCard({ signed: filters.signed === 'no' ? '' : 'no' }, 'unsigned')} />}
            <KpiTile icon="pause" tone="slate" label="No Open Requirement" value={noOpenN} sub="Nothing to hire" active={filters.hasOpen === 'no'} onClick={() => pickCard({ hasOpen: filters.hasOpen === 'no' ? '' : 'no' }, 'noOpen')} />
            {seeAgreement && renewOf && <KpiTile icon="clock" tone="violet" label="Renewals in 30 days" value={renewRows.length} sub="Agreement term ends - review the fee" active={cardOpen === 'renew'} title="Agreements whose 12-month term ends within 30 days (they renew by themselves unless notice is given)" onClick={() => toggleCard('renew')} />}
            {openJobsN !== null && <KpiTile icon="briefcase" tone="teal" label="Open Requirements" value={openJobsN} sub="Across these clients" active={cardOpen === 'openReqs'} title="Show the clients with open requirements here" onClick={() => toggleCard('openReqs')} />}
          </KpiRow>
          {cardOpen && (
            <CardClientList key={cardOpen}
              title={CARD_TITLES[cardOpen] || 'Clients'}
              rows={cardOpen === 'renew' ? renewRows : cardOpen === 'openReqs' ? filtered.filter((c) => Number(c.activeRequirements) > 0).sort((x, y) => (Number(y.activeRequirements) || 0) - (Number(x.activeRequirements) || 0)) : cardOpen === 'total' ? totalRows : filtered}
              deptOf={(c) => deptLabel(deptOfClient(c, myDepts)) || '—'}
              seeAgreement={seeAgreement}
              onOpen={(c) => navigate(`/clients/${c.id}`)}
              extra={cardOpen === 'openReqs' ? { label: `Open all ${openJobsN} requirements`, onClick: () => navigate('/requirements?status=LIVE') } : null}
              onClose={() => setCardOpen(null)}
            />
          )}

          <div className={`crq4-row4${seeAgreement ? '' : ' crq4-three'}`}>
            <Panel title="Clients by Department" sub={`${deptTotal} clients in all · press a department to see its clients`}>
              <ShareBars rows={deptRows} max={5} />
            </Panel>
            <Panel title="Needs Attention" icon="alert" iconTone="red">
              <AttentionRows items={attention} />
            </Panel>
            {seeAgreement ? (
              <Panel title="Agreement Steps" sub={has('agreement') ? 'Made → Sent → Signed → Active · click one' : 'Made → Sent → Signed → Active'}>
                <ShareBars rows={agrRows} max={5} />
              </Panel>
            ) : null}
            <Panel title="Top Clients by Open Requirements" action={role === 'accounts' ? undefined : { label: 'Sort list', onClick: () => { setSortBy('activeReqs'); toTable(); } }}>
              <RankList rows={topClients} max={5} empty={role === 'accounts' ? 'Not part of your role' : 'No open requirements'} />
            </Panel>
          </div>
        </>
      )}

      {metaError && <div className="notice red">{metaError}</div>}
      {loadError && <div className="notice red">{loadError}</div>}
      {flash && <div className="notice">{flash}</div>}
      {filters.status === 'Prospect' && (
        <div className="notice clrel-newbanner" role="note">
          <b>No requirement in TeamLink yet.</b> {blind ? 'These clients have never had a requirement in TeamLink.' : 'These clients have never had a requirement in TeamLink (most are older clients brought in by the October import) and no signed agreement yet. Client manager (BDE): send the agreement or ask for the first requirement.'}
          {' '}The ones on file longest are first. <b>Orange</b> means more than {STALE_DAYS} days.
        </div>
      )}

      <Panel className="crq4-list" title="Clients List" extra={<MiniPager page={paged} />}>
        <div className="crq4-list-tools">
          {/* Simplicity checklist #5 — ONE row of daily chips:
              "Ending soon (N)" — agreements ending or renewing in 30 days
              (Admin, BDE; §8.3 / spec 6), and "Pause requests (N)" — Admins / the
              department Manager approve or reject; a BDE sees the ones they sent
              (spec 2026-10-03 §A). The panel opens under the chips. */}
          {(meta?.expiring?.count > 0 || meta?.actions?.pauseRequests || meta?.actions?.requestsPanel) && (
            <div className="clrole-daily">
              {meta?.expiring?.count > 0 && (
                <button
                  type="button"
                  className={`btn btn-sm clrole-daychip${filters.expiring === '30' ? ' on' : ''}`}
                  aria-pressed={filters.expiring === '30'}
                  title={`Agreements that end or renew in ${meta.expiring.days} days`}
                  onClick={() => setFilter({ expiring: filters.expiring === '30' ? '' : '30' })}
                >
                  {`Ending soon (${meta.expiring.count})`}
                </button>
              )}
              <RequestsPanel enabled={!!(meta?.actions?.pauseRequests || meta?.actions?.requestsPanel)} defaultOpen={urlPanel === 'requests'} reloadKey={clients} onChanged={(msg) => { setFlash(msg); load(); }} />
              <FollowUpsPanel enabled={!!meta?.actions?.businessActivities && role === 'bde'} defaultOpen={urlPanel === 'followups'} reloadKey={clients} />
            </div>
          )}

          {/* [ Filters (n) ] [ Sort ] [ Columns ] — the other filters (only those
              /clients/meta gives this role) sit in ONE panel; chips + Clear all.
              Search, Status, Signed? and Location are on the filter card above. */}
          <ListFilterStrip list="clients" xf={xf} user={user} noun="clients" />
          <BranchSwitchZ what="clients" />
          <ListToolbar
            filterCount={Object.entries(filters).filter(([k, v]) => !['search', 'status', 'signed', 'location'].includes(k) && v).length}
            panel={(meta?.filters || []).some((k) => ['industry', 'agreement', 'expiring', 'hasOpen', 'outstanding', 'overdue', 'unassigned'].includes(k)) ? (
              <>
                {has('industry') && <FacetSelect label="Industry" value={filters.industry} onChange={(v) => setFilter({ industry: v })} options={facets.industry} allLabel="All industries" />}
                {has('agreement') && <FacetSelect label="Agreement" value={filters.agreement} onChange={(v) => setFilter({ agreement: v })} options={facets.agreement} allLabel="Any agreement step" />}
                {has('expiring') && <FacetSelect label="Agreement ends" value={filters.expiring} onChange={(v) => setFilter({ expiring: v })} options={facets.expiring} allLabel="Any end date" />}
                {has('hasOpen') && <FacetSelect label="Has open requirements" value={filters.hasOpen} onChange={(v) => setFilter({ hasOpen: v })} options={facets.hasOpen} />}
                {has('outstanding') && <FacetSelect label="Unpaid invoices" value={filters.outstanding} onChange={(v) => setFilter({ outstanding: v })} options={facets.outstanding} />}
                {has('overdue') && <FacetSelect label="Late" value={filters.overdue} onChange={(v) => setFilter({ overdue: v })} options={facets.overdue} />}
                {has('unassigned') && (filters.unassigned || (facets.unassigned || []).length > 0) && (
                  <label className="clrole-check">
                    <input type="checkbox" checked={!!filters.unassigned} onChange={(e) => setFilter({ unassigned: e.target.checked ? '1' : '' })} style={{ width: 'auto' }} />
                    {`No client manager${(facets.unassigned || [])[0] ? ` (${facets.unassigned[0].count})` : ''}`}
                  </label>
                )}
              </>
            ) : null}
            sort={currentSort}
            sortOptions={Object.entries(SORTS)
              .filter(([k]) => (!['outstanding', 'overdue'].includes(k) || meta?.invoiceMode === 'amounts')
                && (k !== 'submitted' || allowedCols.includes('submitted'))
                && (k !== 'agreement' || !blind))
              .map(([k, [label]]) => [k, label])}
            onSort={setSortBy}
            savedViews={allowedCols.includes('desk') ? (
              <label className="lph-sort" title="Show only clients with this work status">
                <span>Work status</span>
                <Combo value={filters.desk} onChange={(e) => setFilter({ desk: e.target.value })}>
                  <option value="">Any work status</option>
                  {DESK_WORDS.map((w) => <option key={w} value={w}>{w}</option>)}
                  <option value={DESK_NONE}>Not set</option>
                </Combo>
              </label>
            ) : null}
            right={allowedCols.length > 0 ? (
              <ColumnChooser
                columns={allowedCols.map((k) => ({ key: k, label: labelFor(k, role) }))}
                value={cols}
                onChange={setCols}
                defaults={defaultCols}
              />
            ) : null}
            chips={chips}
            onClearAll={activeFilterCount ? clearFilters : undefined}
          />
        </div>

      {mayMessage && tickedNow.length > 0 && (
        <div className="notice" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>{`${tickedNow.length} ${tickedNow.length === 1 ? 'client' : 'clients'} ticked`}</span>
          <button type="button" className="btn btn-sm btn-primary" title="Send an Email, SMS or WhatsApp to the contact person of each ticked client" onClick={() => setMsgMany(true)}>{`Message these ${tickedNow.length}`}</button>
          <button type="button" className="btn btn-sm" onClick={() => setTicked([])}>Clear ticks</button>
        </div>
      )}
      <div id="ccr-client-table" className="ccr-section" />
      <ScrollTable maxHeight={null} bodyClassName="tbl-fit" reserve>
        <table className="clrel-table">
          <thead>
            <tr>
              {mayMessage && (
                <th style={{ width: 28 }}>
                  <input
                    type="checkbox" style={{ width: 'auto' }} aria-label="Tick every client on this page" title="Tick every client on this page"
                    checked={paged.slice.length > 0 && paged.slice.every((c) => ticked.includes(c.id))}
                    onChange={(e) => setTicked((t) => (e.target.checked ? [...new Set([...t, ...paged.slice.map((c) => c.id)])] : t.filter((id) => !paged.slice.some((c) => c.id === id))))}
                  />
                </th>
              )}
              {/* Click a heading to sort; click again to reverse. */}
              <th className="clrel-sticky jobsws-sort" onClick={() => sortByCol('name')} title="Sort by name">
                Client
                {currentSort === 'name' && <span className="arrow">{sortRev ? '▼' : '▲'}</span>}
              </th>
              {visibleCols.map((k) => {
                const sk = COL_SORT[k];
                const cls = [NUM_COLS.includes(k) ? 'clrel-num' : MONEY_COLS.includes(k) ? 'clrole-money' : '', sk ? 'jobsws-sort' : ''].filter(Boolean).join(' ') || undefined;
                return (
                  <th key={k} className={cls} onClick={sk ? () => sortByCol(sk) : undefined} title={sk ? `Sort by ${labelFor(k, role)}` : undefined}>
                    {trZ(labelFor(k, role))}
                    {COL_TIPS[k] && <Help text={COL_TIPS[k]} />}
                    {sk && currentSort === sk && <span className="arrow">{sortRev ? '▲' : '▼'}</span>}
                  </th>
                );
              })}
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {paged.slice.map((c) => (
              <tr key={c.id} {...(openClient ? rowClickProps(() => navigate(`/clients/${c.id}`), { href: `/clients/${c.id}` }) : {})}>
                {mayMessage && (
                  <td onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox" style={{ width: 'auto' }} aria-label={`Tick ${c.name}`}
                      checked={ticked.includes(c.id)}
                      onChange={(e) => setTicked((t) => (e.target.checked ? [...t, c.id] : t.filter((id) => id !== c.id)))}
                    />
                  </td>
                )}
                <td className="clrel-sticky">
                  <b>{c.name}</b>
                  {isNewClient(c) ? <span className="clrel-sub" style={{ color: 'var(--green, #1fa855)', fontWeight: 700 }} title={`Added ${new Date(c.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}`}>New</span> : null}
                  {c.placeLabel && c.location ? <span className="clrel-sub clrel-place" title="Another client has this name too: the Location tells them apart">{shortPlace(c.location, 60)}</span> : null}
                  {statusOf(c) === 'Paused' || statusOf(c) === 'Archived' ? <> <LifecycleChip lifecycle={statusOf(c)} /></> : null}
                  {!visibleCols.includes('code') && <span className="clrel-sub clrel-code">{c.displayCode}</span>}
                  {statusOf(c) === 'Prospect' && (
                    <span className={`clrel-sub clrel-new${(onFileDays(c) ?? 0) > STALE_DAYS ? ' stale' : ''}`} title={NEW_HELP}>
                      {onFileDays(c) !== null ? `On file ${daysWords(onFileDays(c))}` : 'New'}
                      {' · '}
                      {c.bdeOwner || c.bdeName ? `Client manager: ${c.bdeLabel || c.bdeOwner || c.bdeName}` : 'No client manager yet'}
                    </span>
                  )}
                  {/* §8.2 — mini stats: Open jobs · People sent · Selected · Joined.
                      A zero is not drawn (never a bare zero). */}
                  {showMini && (c.activeRequirements > 0 || c.candidatesSubmitted > 0 || c.selectedCount > 0 || c.joinedCount > 0) && (
                    <span className="clrole-mini" title="Open requirements · People sent · Selected · Joined (in your area)">
                      {c.activeRequirements > 0 && <span><b>{c.activeRequirements}</b> open</span>}
                      {c.candidatesSubmitted > 0 && <span><b>{c.candidatesSubmitted}</b> sent</span>}
                      {c.selectedCount > 0 && <span><b>{c.selectedCount}</b> selected</span>}
                      {c.joinedCount > 0 && <span><b>{c.joinedCount}</b> joined</span>}
                    </span>
                  )}
                </td>
                {visibleCols.map((k) => cell(k, c))}
                <td className="clrole-act" onClick={(e) => e.stopPropagation()}>
                  {statusOf(c) === 'Prospect' && a.note && (
                    <button type="button" className="btn btn-sm btn-primary" title="Write what you did or what happens next. It is saved on the client with your name and the time." onClick={() => setNoteFor(c)}>Follow up</button>
                  )}
                  <ClientRowActions
                    c={c}
                    meta={meta}
                    onEdit={(row) => setEditing(row)}
                    onNote={(row) => setNoteFor(row)}
                    onFollowUps={(row) => setFollowFor(row)}
                  />
                  {['bde', 'admin'].includes(role) && <div><WorkStatusPicker c={c} onSaved={(m, st) => { setFlash(m); setClients((list) => list.map((x) => (x.id === c.id ? { ...x, deskStatus: st } : x))); load(); }} onError={(m) => setFlash(m)} /></div>}
                </td>
              </tr>
            ))}
            {!loaded && !loadError && (
              <tr>
                <td colSpan={visibleCols.length + 2 + (mayMessage ? 1 : 0)} className="small-muted" style={{ padding: 16 }}>Loading clients…</td>
              </tr>
            )}
            {loaded && filtered.length === 0 && (
              <tr>
                <td colSpan={visibleCols.length + 2 + (mayMessage ? 1 : 0)}>
                  {clients.length
                    ? <EmptyState compact title="No clients match these filters." hint="Remove a filter, or press Show all." action={<button type="button" className="btn btn-sm" onClick={() => { clearFilters(); setView(views[views.length > 1 ? 1 : 0][0]); }}>Show all</button>} />
                    : <EmptyState compact title="No clients yet." hint={role === 'tl' ? 'Clients show here when your team works on their requirements.' : role === 'accounts' ? 'Clients show here once they have a joining or an invoice.' : a.add ? 'Press + Add client to add your first client.' : 'Clients you look after show here.'} />}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </ScrollTable>
      <ListFooter from={paged.from} to={paged.to} total={paged.total} noun="clients">
        <Pager page={paged} noun="clients" />
      </ListFooter>
      </Panel>

      {msgMany && (
        <SendManyDialog
          audience="clients"
          ids={tickedNow}
          note="The message goes to each client's contact person. You see who is left out, and why, before anything is sent."
          onClose={() => setMsgMany(false)}
        />
      )}
      {adding && (
        <AddClientWizard
          user={user}
          meta={meta}
          initial={fromCrm ? fromCrm.initial : undefined}
          onClose={() => { setAdding(false); setFromCrm(null); }}
          onSaved={(created, warning) => {
            setAdding(false);
            setFlash(warning || `${created.name} added.`);
            load();
            if (fromCrm && created && created.id) {
              const dealId = fromCrm.dealId;
              setFromCrm(null);
              api.post(`/crm/deals/${dealId}/client`, { clientId: created.id })
                .then(() => navigate(`/crm/deals?open=deal:${dealId}`))
                .catch(() => setFlash(`${created.name} added. Linking it to the CRM deal did not work - open the deal and try again.`));
            }
          }}
        />
      )}
      {editing && (
        <ClientEditModal
          client={editing}
          canCommercial={!!a.commercial && !!editing.permissions?.commercialTerms}
          canReassign={!!a.reassign}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); setFlash('Client saved.'); load(); }}
        />
      )}
      {followFor && (
        <Modal title={`Follow-ups - ${followFor.name}`} onClose={() => { setFollowFor(null); load(); }} size="wide">
          <FollowUpLog key={followFor.id} clientId={followFor.id} />
        </Modal>
      )}
      {noteFor && (
        <NoteModal client={noteFor} onClose={() => setNoteFor(null)} onSaved={() => { setNoteFor(null); setFlash(`Note added to ${noteFor.name}.`); load(); }} />
      )}
    </div>
  );
}

// The recruiter's requirements on the Clients page (2026-12-04): Open / Closed / All, one row per requirement, the client beside it; "Assigned"
// when the requirement names them, "Their candidates" when they only have candidates on it. A row opens the requirement.
const REQ_CLOSED = /CLOSED|FILLED|CANCEL|COMPLETED|LOST|STOPPED/i;
function RecruiterReqs({ who, clients, pairsOf, onOpen }) {
  const [tab, setTab] = useState('open');
  const names = String(who || '').split(',').filter(Boolean);
  const seen = new Set();
  const rows = [];
  clients.forEach((c) => pairsOf(c, null).forEach((x) => {
    if (!x.id || seen.has(x.id)) return;
    seen.add(x.id);
    const assigned = (x.nm || []).some((n) => names.includes(n));
    rows.push({ id: x.id, code: x.c, title: x.t || 'Requirement', client: c.name, status: x.st || '', closed: REQ_CLOSED.test(x.st || ''), how: assigned ? 'Assigned' : 'Their candidates' });
  }));
  rows.sort((a, b) => String(b.code || '').localeCompare(String(a.code || ''), 'en', { numeric: true }));
  const open = rows.filter((r) => !r.closed);
  const closed = rows.filter((r) => r.closed);
  const list = tab === 'open' ? open : tab === 'closed' ? closed : rows;
  const word = (st) => String(st || '').toLowerCase().replace(/_/g, ' ').replace(/^./, (m) => m.toUpperCase());
  return (
    <div className="card section" style={{ margin: '0 0 12px' }} aria-label="Requirements of the recruiter picked">
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>{`Requirements of ${names.join(', ')}`}</h3>
        <span className="small-muted">{`${rows.length} at the ${clients.length} client${clients.length === 1 ? '' : 's'} shown · ${rows.filter((r) => r.how === 'Assigned').length} assigned to them`}</span>
        <span style={{ flex: 1 }} />
        <div className="iv4-seg" role="tablist" aria-label="Which requirements">
          {[['open', `Open (${open.length})`], ['closed', `Closed (${closed.length})`], ['all', `All (${rows.length})`]].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'is-on' : ''} onClick={() => setTab(k)}>{l}</button>)}
        </div>
      </div>
      {!list.length ? <div className="small-muted">{tab === 'open' ? 'No open requirement.' : tab === 'closed' ? 'No closed requirement.' : 'No requirement.'}</div> : (
        <div className="tbl-wrap" style={{ maxHeight: 360, overflow: 'auto' }}>
          <table>
            <thead><tr><th>Req ID</th><th>Requirement</th><th>Client</th><th>Status</th><th>How</th></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => onOpen(r.id)} title="Open this requirement">
                  <td><b>{r.code || '—'}</b></td>
                  <td>{r.title}</td>
                  <td>{r.client}</td>
                  <td><span className={`chip${r.closed ? '' : ' green'}`}>{word(r.status)}</span></td>
                  <td className={r.how === 'Assigned' ? '' : 'cell-muted'}>{r.how}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
