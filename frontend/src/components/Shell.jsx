import { Suspense, useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import ClientTabBar, { CLIENT_NAV_ICON } from './ClientTabBar.jsx'; // the client phone app's bottom buttons and its menu's line icons (2026-12-08)
import { useAuth } from '../context/AuthContext.jsx';
import { KeepScroll } from '../utils/keepPlace.jsx'; // Back / Forward return to where the page was scrolled (2026-12-03)
import { workRoleLabel } from '../permissions';
import {
  sectionLabel, mayRenderSection, groupsForUser, phoneGroupsFor, flattenGroups, sectionOf, scoreMatch,
  SECTION_ICON, SETUP_TABS, INTERVIEW_TABS, moduleTabLabel, isExternalUser, isPostsOnlyClient,
} from '../nav';
import ModuleTabs from './ModuleTabs.jsx';
import Logo, { TeamLinkMark } from './Logo.jsx';
import { BRAND } from '../brand.js'; // a separate company's copy shows its own name (frontend/src/brand.js); TeamLink's build is unchanged
import AiAssistant, { AiStatusDot } from './AiAssistant.jsx';
import BdeAgent from './BdeAgent.jsx';
import WhatsNew from './WhatsNew.jsx';
import CompanySwitcher from './CompanySwitcher.jsx'; // Super Admin: "Companies" menu on TeamLink; nothing inside a company (2026-11-17)
import ProfileStatusBanner from './ProfileStatusBanner.jsx';
import SetupTabs from './SetupTabs.jsx';
import InterviewTabs from './InterviewTabs.jsx';
import NotificationBell from './NotificationBell.jsx';
import UiVersionToggle from './UiVersionToggle.jsx'; // the Version 1 | Version 2 switch (founder, 29 Dec 2026)
import NudgePopup from './NudgePopup.jsx';
import AnnouncementPopup from './AnnouncementPopup.jsx'; // a new notice comes up on screen for everyone it reaches (2026-11-06)
import TaskPopup from './dashboard/TaskPopup.jsx';
import JobRequestPopup from './JobRequestPopup.jsx';
import CrmReminderToast from './crm/CrmReminderToast.jsx'; // a CRM follow-up that has come due, on screen on any page (2026-11-06)
import SelectionMailPopup from './SelectionMailPopup.jsx';
import UnsignedAgreementPopup from './UnsignedAgreementPopup.jsx'; // a requirement on an unsigned agreement: the question, and the BDE TL's approval (2026-11-05)
import FollowUpReminderPopup from './FollowUpReminderPopup.jsx'; // a follow-up's call-back day, on screen (2026-11-04) // the TL sends the Selected confirmation mail (2026-11-04)
import InterviewPopup from './InterviewPopup.jsx'; // every-hour interview reminders on screen (2026-11-04)
import UpdatesPopupStack from './UpdatesPopupStack.jsx'; // client updates + Your interviews today, top right on every page (2026-11-23)
import HealthDot from './dashboard/HealthDot.jsx';
import TodayTasks from './dashboard/TodayTasks.jsx';
import GlobalSearch from './GlobalSearch.jsx';
import StayHere from './search/StayHere.jsx'; // a name pressed on an ATS page opens over that page (founder 2026-12-11)
import HistoryDrawerHost from './search/HistoryDrawer.jsx'; // the side drawer a History opens in, over whatever page is open
import { loadClientAliases, forgetClientAliases } from './clientAliases.js';
import { loadStageLabels, forgetStageLabels } from '../utils/stageLabels'; // Admin-renamed stage names + sub-statuses (Company Setup -> Pipeline & checks)
import { hasAtsWork } from '../utils/useAtsAlerts';
import { usePhoneMenu } from '../pwa/appMenu.js'; // the short menu on a phone and in the phone app (2026-11-18)
import { syncPush, setAppIdentity } from '../pwa/pwa.js'; // phone alerts: keep this phone known to the server after a sign-in (2026-11-17)
import { useJobPortalUrl } from '../pages/JobPortalRedirect.jsx';
import { canOpenJobPortalStaff } from '../pages/JobPortalLaunch.jsx';
import { useOmniEntry } from './outreach/useOmniChildren.js';
import OmniTopChips from './omni/OmniTopChips.jsx';
import './ShellPhone.css';
import api from '../api';
import { t, useLang } from '../i18n.jsx';
import AiCallOfferHost from './aicalling/AiCallOfferHost.jsx'; // "Tell them with the AI assistant?" after a Shortlisted move / an interview booking
import './MobileNav.css';
import FestiveWelcome from './FestiveWelcome.jsx'; // balloons and a greeting when staff open the app, on the celebration days in utils/festive.js (Christmas off 26 Dec; New Year 31 Dec 2026)

// The sidebar Omni-Channel opens TeamLink's own /green-start page in a NEW TAB (2026-10-29): Green Start over the whole window, already signed in.
// That page asks TeamLink for the door pass (POST /api/omni-gs/session) and the sign-in ticket by itself (components/outreach/GreenStart.jsx).
import useMobileDrawer, { useMediaQuery, PHONE_MQ } from './useMobileDrawer.js';

// The sidebar renders the tree in ../nav.js. Which groups, which sections and
// which tabs appear is decided entirely by the permission engine — see that
// file's header.
//
// Each entry also carries an icon (nav.js, §19). It is rendered in its own
// fixed-width column, aria-hidden, so the labels still line up and a screen
// reader reads the label alone.

function Ico({ char, to }) {
  // the "Social posts" client login's menu: line icons like its bottom buttons (2026-12-08); every other menu keeps its emoji
  const svg = to && CLIENT_NAV_ICON[to];
  if (svg) return <span className="sb-ico" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block' }}>{svg}</svg></span>;
  return <span className="sb-ico" aria-hidden="true">{char || ''}</span>;
}

// A sidebar row is a <div> with a click handler; this makes it work from the
// keyboard too (Tab to it, Enter or Space to press it) and tells a screen
// reader what it is.
function press(fn, role = 'button') {
  return {
    role,
    tabIndex: 0,
    onClick: fn,
    onKeyDown: (e) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); }
    },
  };
}

function initials(name) {
  if (!name) return '?';
  return name.replace(/\(.*\)/, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

export default function Shell() {
  const { user, logout } = useAuth();
  // THE "SOCIAL POSTS" CLIENT LOGIN (2026-12-08): its screens are in English only, so it gets no language switch and stays in English (a Telugu menu over
  // English screens looked broken), and the frame does not ask the server for staff things it may not open (language, client names, stage names,
  // today's tasks, the AI assistant): each of those was refused by the client wall on every page.
  const postsClient = isPostsOnlyClient(user);
  const [lang, setLangTo] = useLang();
  // no language drop-down any more (founder, 11 Dec 2026): anyone who had picked Telugu or Hindi goes back to English
  useEffect(() => { if (lang !== 'en') setLangTo('en', { save: false }); }, [lang]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setAppIdentity(postsClient); return () => setAppIdentity(false); }, [postsClient]); // the client installs "TeamLink Social Posts" (pwa.js)
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  // The TeamLink Job Portal is its own application; its URL is JOB_PORTAL_URL
  // on the server (GET /api/public/job-portal/config).
  const jobPortalUrl = useJobPortalUrl();
  // The phone menu: a slide-in drawer under 900px (./useMobileDrawer.js).
  const drawer = useMobileDrawer(pathname + search);
  const open = drawer.open;
  const isPhone = useMediaQuery(PHONE_MQ);
  // THE PHONE MENU: on a phone-width screen and inside the phone app the menu is the short, per-role one (nav.js phoneGroupsFor); "Full menu" at
  // its bottom shows everything. Nothing else changes: same permissions, same addresses, and the computer menu is untouched.
  const phoneMenu = usePhoneMenu(drawer.isMobile);
  const phoneGroups = useMemo(() => (phoneMenu.short ? phoneGroupsFor(user) : null), [user, phoneMenu.short]);
  const phoneShort = !!phoneGroups;
  // A person who switched phone alerts on stays switched on across sign-ins: tell the server this phone is theirs again.
  useEffect(() => { if (user && user.id) syncPush(user.id); }, [user && user.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Old client names (ClientAlias) for every type-to-search box: loaded once per sign-in, refreshed when the tab comes back.
  // They are for matching only; boxes keep showing the official name.
  useEffect(() => {
    if (!user || postsClient) { forgetClientAliases(); return undefined; }
    loadClientAliases({ force: true });
    const again = () => { if (document.visibilityState === 'visible') loadClientAliases(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [user && user.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // THE STAGE NAMES an Admin set (GET /api/ats/stage-labels): written into atsVocab's STAGE_LABELS, then the page redraws once.
  const [, setStageWords] = useState(0);
  useEffect(() => {
    if (!user || postsClient) { forgetStageLabels(); return; }
    loadStageLabels({ fresh: true }).then(() => setStageWords((n) => n + 1));
  }, [user && user.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [manual, setManual] = useState({});          // prototype's sidebarManualToggle
  const [manualSub, setManualSub] = useState({});    // the ATS sub-sections

  const baseGroups = useMemo(() => groupsForUser(user), [user]);
  // OMNI-CHANNEL (founder, 2026-10-17): opens like ATS: a group whose children are the hubs this login may open (from /api/outreach/me).
  // The same group row, arrow, icons and active highlight as every other group; the page itself then shows only the sub-tabs of the open hub.
  // 2026-10-21: for the logins that may open the founder's Green Start product, Omni-Channel is ONE sidebar entry that opens it (below Administration,
  // above Job Portal (public)). The other logins (BDE, BDE TL, Recruiter, Marketing, Finance) keep the group with the native pages.
  const { kids: omniKids, greenStart: omniGreenStart, aiMarketing: omniAiMarketing } = useOmniEntry(user);
  const groupsAll = useMemo(() => (omniKids && omniKids.length && !omniGreenStart ? [...baseGroups, ['omni', 'Omni-Channel', omniKids, '📣']] : baseGroups), [baseGroups, omniKids, omniGreenStart]);
  // THE CRM SIDEBAR FOLLOWS THE PRODUCT / CLIENT SWITCH (founder 2026-12-01: "appudu crm side bar kuda staffing related dhey open avvali kadha"):
  // in the Client CRM (pages/crm/ClientCrm.jsx) the same five entries read Overview, Prospects, Follow-ups, Pipeline, Clients and keep ?side=client.
  // on a CRM page the address says which side; elsewhere the side last chosen (pages/crm/ClientCrm.jsx CrmSideSwitch)
  const crmSide = useMemo(() => {
    if (pathname.startsWith('/crm/staffing')) return 'client';
    if (pathname.startsWith('/crm/')) return 'product';
    try { return window.localStorage.getItem('tl.crm.side') === 'client' ? 'client' : 'product'; } catch { return 'product'; }
  }, [pathname]);
  const groups = useMemo(() => {
    if (crmSide !== 'client') return groupsAll;
    // the Client CRM's six, in the same six places (founder 2026-12-07: six modules per CRM, these names only)
    const CLIENT = {
      '/crm/dashboard': ['/crm/staffing/overview', 'Dashboard'], '/crm/products': ['/crm/staffing/prospects', 'Leads & Prospects'],
      '/crm/leads': ['/crm/staffing/clients', 'Clients & Contacts'], '/crm/subscriptions': ['/crm/staffing/pipeline', 'Sales & Requirements'],
      '/crm/support': ['/crm/staffing/followups', 'Communication & Support'], '/crm/analytics': ['/crm/staffing/analytics', 'Analytics & Settings'],
    };
    const ICON = { '/crm/products': '🎯', '/crm/leads': '🏢', '/crm/subscriptions': '💼', '/crm/support': '💬' };
    return groupsAll.map((g) => (g[0] !== 'crm' ? g : [g[0], g[1], g[2].map((it) => (CLIENT[it.to] ? { ...it, to: CLIENT[it.to][0], label: CLIENT[it.to][1], icon: ICON[it.to] || it.icon } : it)), g[3]]));
  }, [groupsAll, crmSide]);
  const section = sectionOf(pathname, user);
  // The 🔔 count and its dropdown live in ./NotificationBell.jsx (§33).

  // The nav entry the current URL belongs to — the highest-scoring match.
  const allLeaves = useMemo(() => flattenGroups(groups), [groups]);
  const phoneCurrentTo = useMemo(() => {
    if (!phoneGroups) return null;
    let best = null;
    let bestScore = 0;
    flattenGroups(phoneGroups).forEach((item) => {
      const sc = scoreMatch(item.to, pathname, search);
      if (sc > bestScore) { bestScore = sc; best = item.to; }
    });
    return best;
  }, [phoneGroups, pathname, search]);
  const current = useMemo(() => {
    let best = null;
    let bestScore = 0;
    allLeaves.forEach((item) => {
      const sc = scoreMatch(item.to, pathname, search);
      if (sc > bestScore) { bestScore = sc; best = item; }
    });
    return best;
  }, [allLeaves, pathname, search]);

  // isGroupOpen (prototype line 2067): the current section's group is open
  // unless the user has toggled it by hand. The ATS sub-sections behave the
  // same way one level down.
  const isGroupOpen = (s) => (s in manual ? manual[s] : section === s);
  const isSubOpen = (id) => (id in manualSub
    ? manualSub[id]
    : !!(current && current.parent && current.parent.id === id));

  function firstPathOf(items) {
    const head = items[0];
    return head.children ? head.children[0].to : head.to;
  }

  function toggleGroup(s, items) {
    if (section === s) {
      setManual({ ...manual, [s]: !isGroupOpen(s) });
    } else {
      setManual({});
      setManualSub({});
      closeSidebar();
      navigate(firstPathOf(items));
    }
  }
  function toggleSub(id) { setManualSub({ ...manualSub, [id]: !isSubOpen(id) }); }
  function navTo(path) { closeSidebar(); navigate(path); }
  function closeSidebar() { drawer.close(); }

  const isActive = (to) => !!(current && current.to === to);
  const currentPath = current ? current.to.split('?')[0] : null;

  // THE TAB'S TITLE NAMES THE PAGE (founder 2026-11-10: Employee Monitoring showed only "TeamLink.Enterprise" for 1.6 h of work -
  // "topics kuda display avvali"). The window title is what the monitoring agent sees, so it now says which page:
  // "Candidates & Pipeline · ATS · TeamLink.Enterprise". "TeamLink.Enterprise" stays in it, so the website's rule still applies.
  useEffect(() => {
    const tab = (SETUP_TABS.find((t) => t.to === pathname) || INTERVIEW_TABS.find((t) => t.to === pathname) || {}).label || moduleTabLabel(pathname);
    const detail = current && pathname !== currentPath && pathname.startsWith(`${currentPath}/`) && !tab ? 'Details' : null;
    const parts = [detail, tab && (!current || tab !== current.label) ? tab : null, current ? current.label : null, section === 'dashboard' ? 'Dashboard' : sectionLabel(section, user)]
      .filter((x, i, all) => x && all.indexOf(x) === i);
    document.title = `${parts.join(' · ')}${parts.length ? ' · ' : ''}${BRAND.separate ? `${BRAND.name} · ${BRAND.product}` : BRAND.product}`;
  }, [pathname, current, currentPath, section, user]);

  // BARE (2026-11-20): the Job Portal shows the Omni-Channel WhatsApp inbox inside its own window (job-portal-app/embed/omni-panel-addon.js): only the page, no TeamLink sidebar / top bar.
  // Only inside a frame, and only for the Omni-Channel pages, and only when asked (?bare=1).
  let bare = false;
  try { bare = window.self !== window.top && /(^|[?&])bare=1(&|$)/.test(search) && pathname.startsWith('/omni-channel-native') && mayRenderSection(user, pathname); } catch { bare = false; }
  // A page opened over the ATS dashboard (components/dashboard/inPlace.jsx, founder 2026-12-07): its inner frame is named "tl-bare" - the page alone,
  // for every page this login may open, and it stays bare as the person moves inside the window.
  try { if (!bare && window.self !== window.top && window.name === 'tl-bare' && mayRenderSection(user, pathname)) bare = true; } catch { /* not framed */ }
  if (bare) return <div className="app-shell" style={{ display: 'block' }}><main style={{ padding: 8 }}><Suspense fallback={<div className="card panel">Loading…</div>}><Outlet /></Suspense></main></div>;

  return (
    // client-app: the client phone app's own top bar (clientTabBar.css, 2026-12-08): the logo, the bell, no Menu word, language or Sign out (they are in the menu)
    <div className={`app-shell${isPostsOnlyClient(user) ? ' client-app' : ''}`}>
      <aside
        className={'sidebar' + (open ? ' open' : '')}
        id="sidebar"
        ref={drawer.drawerRef}
        {...(drawer.isMobile ? {
          role: 'dialog',
          'aria-label': 'Main menu',
          'aria-modal': open ? 'true' : undefined,
          'aria-hidden': open ? undefined : 'true',
          inert: open ? undefined : '',
        } : {})}
        {...drawer.touch}
      >
        <div className="sidebar-brand">
          <Link to="/" onClick={closeSidebar} aria-label={`${BRAND.name} — home`}>
            {postsClient ? <TeamLinkMark width={150} /> : <Logo />}
          </Link>
          <button type="button" className="sidebar-close" ref={drawer.closeRef} onClick={closeSidebar} aria-label="Close menu">✕</button>
        </div>
        {/* Search moves in here on a phone, where the top bar has no room for it. */}
        {isPhone && hasAtsWork(user) && !isPostsOnlyClient(user) && <div className="sidebar-search"><GlobalSearch /></div>}
        {!postsClient && <UiVersionToggle where="side" />}
        <nav className="sidebar-nav" aria-label="Sections">
          {phoneShort && (
            <>
              {!isPostsOnlyClient(user) && (
              <div
                className={'sb-item' + (pathname === '/' ? ' top-active' : '')}
                {...press(() => navTo('/'), 'link')}
                aria-current={pathname === '/' ? 'page' : undefined}
              >
                <Ico char="🏠" />Home
              </div>
              )}
              {phoneGroups.map(([gid, glabel, gitems, gicon]) => (
                <div className="sb-group open" key={gid}>
                  <div className="sb-group-head" style={{ cursor: 'default' }}>
                    <span className="sb-group-label"><Ico char={gicon} to={postsClient ? `group:${gid}` : undefined} />{t(glabel)}</span>
                  </div>
                  <div className="sb-sub">
                    {gitems.map((item) => (
                      <div
                        key={item.to}
                        className={'sb-sub-item' + (phoneCurrentTo === item.to ? ' active' : '')}
                        {...press(() => navTo(item.to), 'link')}
                        aria-current={phoneCurrentTo === item.to ? 'page' : undefined}
                      >
                        <Ico char={item.icon} to={postsClient ? item.to : undefined} />{t(item.label)}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </>
          )}
          {/* not for the "Social posts" client login (2026-12-08): its Dashboard is the first entry under Social posts, so this was a second "Dashboard" */}
          {!phoneShort && !isPostsOnlyClient(user) && (
          <div
            className={'sb-item' + (section === 'dashboard' ? ' top-active' : '')}
            {...press(() => navTo('/'), 'link')}
            aria-current={section === 'dashboard' ? 'page' : undefined}
          >
            <Ico char={SECTION_ICON.dashboard} />{t('Dashboard')}
          </div>
          )}
          {(phoneShort ? [] : groups).map(([s, label, items, icon]) => (
            <div className={'sb-group' + (isGroupOpen(s) ? ' open' : '')} key={s}>
              <div className="sb-group-head" {...press(() => toggleGroup(s, items))} aria-expanded={isGroupOpen(s)}>
                <span className="sb-group-label"><Ico char={icon} to={postsClient ? `group:${s}` : undefined} />{t(label)}</span>
                <span className="chev" aria-hidden="true">▸</span>
              </div>
              <div className="sb-sub">
                {items.map((item) => (item.children ? (
                  <div className={'sb-sub-group' + (isSubOpen(item.id) ? ' open' : '')} key={item.id}>
                    <div className="sb-sub-head" {...press(() => toggleSub(item.id))} aria-expanded={isSubOpen(item.id)}>
                      <span className="sb-group-label"><Ico char={item.icon} />{t(item.label)}</span>
                      <span className="chev" aria-hidden="true">▸</span>
                    </div>
                    <div className="sb-leaf-list">
                      {item.children.map((c) => (
                        <div
                          key={c.to}
                          className={'sb-leaf' + (isActive(c.to) ? ' active' : '')}
                          {...press(() => navTo(c.to), 'link')}
                          aria-current={isActive(c.to) ? 'page' : undefined}
                        >
                          <Ico char={c.icon} />{t(c.label)}{c.badge ? <span className="count" style={{ marginLeft: 'auto', background: '#1d9b5a', color: '#fff', borderRadius: 999, fontSize: 10, padding: '1px 7px' }}>{c.badge}</span> : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div
                    key={item.to}
                    className={'sb-sub-item' + (isActive(item.to) ? ' active' : '')}
                    {...press(() => navTo(item.to), 'link')}
                    aria-current={isActive(item.to) ? 'page' : undefined}
                  >
                    <Ico char={item.icon} to={postsClient ? item.to : undefined} />{t(item.label)}{item.badge ? <span className="count" style={{ marginLeft: 'auto', background: '#1d9b5a', color: '#fff', borderRadius: 999, fontSize: 10, padding: '1px 7px' }}>{item.badge}</span> : null}
                  </div>
                )))}
              </div>
            </div>
          ))}
          {omniKids && omniKids.length > 0 && omniGreenStart && !phoneShort && (
            <div className="sb-group">
              {/* Founder, 2026-10-21: Omni-Channel opens the Green Start product in a separate tab. */}
              {/* 2026-10-29 (founder: "full page open avali pakkana side bar full page open avali logins adakunda"): live AND on the PC it opens
                  /green-start in a new tab - Green Start alone over the whole window, with its own sidebar, already signed in. The TeamLink page with
                  Manage / Help (start, stop, backup, logs) is still at /omni-channel. */}
              <a className="sb-item" href="/green-start" target="_blank" rel="noopener noreferrer" title="Opens Green Start full page in a new tab, already signed in">
                <Ico char="📣" />Omni-Channel ↗
              </a>
            </div>
          )}
          {/* 2026-11-11: AI Marketing (the AI Marketing OS, Omni-Channel native pages). The logins sent to Green Start have no native Omni-Channel group, so they get their own entry;
              Marketing, BDE, BDE TL and the others already find it inside their Omni-Channel group. */}
          {omniGreenStart && omniAiMarketing && !phoneShort && (
            <div className="sb-group">
              <div
                className={'sb-item' + (pathname.startsWith('/omni-channel-native/aimarketing') ? ' top-active' : '')}
                {...press(() => navTo('/omni-channel-native/aimarketing'), 'link')}
                aria-current={pathname.startsWith('/omni-channel-native/aimarketing') ? 'page' : undefined}
              >
                <Ico char="✧" />AI Marketing
              </div>
            </div>
          )}
          {/* Only for logins with ATS (user, 2026-09-29: R&D / non-ATS staff have
              nothing to do with the job portal). */}
          {/* (a separate company's copy shows the Job Portal only when it was built with its OWN one: VITE_BRAND_JOB_PORTAL, docs/second-company.md section 11) */}
          {BRAND.jobPortal && user?.products?.ats && !isExternalUser(user) && !phoneShort && (
            <div className="sb-group">
              {/* 2026-10-29: Admins, Recruiters and TLs open the Job Portal already signed in with this login (no second login);
                  everyone else gets the public portal. */}
              {canOpenJobPortalStaff(user) ? (
                <a className="sb-item" href="/sso/job-portal" target="_blank" rel="noreferrer" title="Opens the Job Portal in a new tab, already signed in">
                  <Ico char="🌐" />Job Portal ↗
                </a>
              ) : (
                <a className="sb-item" href={`${jobPortalUrl}/`} target="_blank" rel="noreferrer">
                  <Ico char="🌐" />Job Portal (public) ↗
                </a>
              )}
            </div>
          )}
          {/* The phone menu's way out: everything the login may open, and back to the short menu */}
          {phoneMenu.phone && !isExternalUser(user) && (
            <div className="sb-group">
              <div className="sb-item" {...press(() => { phoneMenu.setFull(!phoneMenu.full); })}>
                <Ico char={phoneMenu.full ? '↩' : '☰'} />{phoneMenu.full ? 'Short menu' : 'Full menu'}
              </div>
            </div>
          )}
        </nav>
        {/* Who is signed in, and Sign out — on a phone the top bar has no room for the button. */}
        <div className="sidebar-user">
          <div className="avatar" aria-hidden="true">{initials(user?.name)}</div>
          <div className="su-who">
            <b>{user?.name}</b>
            <span>{workRoleLabel(user, ['hrms', 'ats', 'accounts'].includes(section) ? section : undefined)}</span>
          </div>
          <button type="button" className="btn btn-sm" onClick={logout}>{t('Sign out')}</button>
        </div>
      </aside>
      <div className={'sidebar-overlay' + (open ? ' show' : '')} onClick={closeSidebar} aria-hidden="true" />

      <div className="content-col">
        <div className="topbar">
          <button
            type="button"
            className="hamburger"
            ref={drawer.toggleRef}
            onClick={drawer.openDrawer}
            aria-label="Open menu"
            aria-expanded={open}
            aria-controls="sidebar"
          >
            <span className="hb-ico" aria-hidden="true">☰</span>
            <span className="hb-label">Menu</span>
          </button>
          {isPostsOnlyClient(user) && <Link to="/client-home" className="ctb-brand" aria-label="Home"><TeamLinkMark width={120} /></Link>}
          <div className="topbar-title">{sectionLabel(section, user)}</div>
          {/* The top bar no longer carries a search box (founder 2026-11-20): the ATS dashboard has its own search bar. */}
          <div className="topbar-right">
            {/* No workspace switcher: the sidebar already reaches every
                product, so the chip simply shows this login's role in the
                product whose page is open. */}
            {!postsClient && <UiVersionToggle where="top" />}
            <span className="rolechip tb-role">{workRoleLabel(user, ['hrms', 'ats', 'accounts'].includes(section) ? section : undefined)}</span>
            <CompanySwitcher />
            {/* Always-on AI status: green = model ready, amber = model not
                pulled, grey = offline. Opens the AI panel. */}
            {!postsClient && <AiStatusDot />}
            {/* The BDE Agent: only while ATS is open (not in HRMS / CRM / Accounts ...), and only for BDE, BDE TL, Super Admin and Developer logins (it renders nothing for anyone else; the server checks again). */}
            {section === 'ats' && <BdeAgent />}
            {/* Today's tasks (dashboard spec 2026-09-29): follow-ups, interviews and actions due today. */}
            {!postsClient && <TodayTasks />}
            {section === 'omni' && pathname.startsWith('/omni-channel-native') && <OmniTopChips />}
            <NotificationBell />
            {/* The login popup: 'You have 6 tasks, 2 are late' (spec §14). */}
            {hasAtsWork(user) && <TaskPopup />}
            {/* A client's new job request: the client's BDE and the BDE TL see it on screen at once (2026-10-09). */}
            {hasAtsWork(user) && <JobRequestPopup />}
            {user && user.crmRole && <CrmReminderToast />}
            {/* A candidate is Selected: the confirmation mail waits for the TL's Send (2026-11-04). */}
            {hasAtsWork(user) && <SelectionMailPopup />}
            {hasAtsWork(user) && <UnsignedAgreementPopup />}
            {/* A follow-up said "call on 7th november": on that day the recruiter sees it on screen (2026-11-04). */}
            {hasAtsWork(user) && <FollowUpReminderPopup />}
            {/* From the day before an interview, every hour: the recruiter, TL and BDE see it on screen (2026-11-04). */}
            {hasAtsWork(user) && <InterviewPopup />}
            {/* What a client did (feedback, a comment, a requirement, an offer ...) pops up for everyone concerned; today's interviews once a day (2026-11-23). */}
            {/* Staff only, and fresh for each login (founder 2026-12-04, the client portal showed a staff login's notices after a sign-in in the
                same tab): never for a client / candidate login, and key = the login, so nothing of the person before stays on screen. */}
            {hasAtsWork(user) && !['CLIENT', 'CANDIDATE'].includes(user.role) && !['CLIENT', 'CANDIDATE'].includes(user.atsRole) && !user.clientId && <UpdatesPopupStack key={user.id} />}
            {/* Admin health dot: system problems only (dashboard review #2). */}
            {hasAtsWork(user) && <HealthDot />}
            <div className="avatar">{initials(user?.name)}</div>
            <button className="btn btn-ghost btn-sm tb-signout" onClick={logout}>{t('Sign out')}</button>
          </div>
        </div>

        <div className="breadcrumb">
          {section === 'dashboard' ? (
            <span className="bc-current">Dashboard</span>
          ) : (
            <>
              <span className="bc-current">{sectionLabel(section, user)}</span>
              {current && current.parent && (
                <>
                  <span className="bc-sep">/</span>
                  <span className="bc-current">{t(current.parent.label)}</span>
                </>
              )}
              {current && (
                <>
                  <span className="bc-sep">/</span>
                  {pathname === currentPath
                    ? <span className="bc-current">{t(current.label)}</span>
                    : <Link className="bc-link" to={current.to}>{t(current.label)}</Link>}
                </>
              )}
              {current && pathname !== currentPath && moduleTabLabel(pathname) !== current.label && (
                <>
                  <span className="bc-sep">/</span>
                  <span className="bc-current">
                    {/* A Company Setup tab names itself (Master lists, Step timing …), not a URL piece. */}
                    {(SETUP_TABS.find((t) => t.to === pathname) || INTERVIEW_TABS.find((t) => t.to === pathname) || {}).label
                      || moduleTabLabel(pathname)
                      // A v3 module tab's detail page (/requirements/:id under
                      // Clients & Requirements): its own tab name, not a URL piece.
                      || (pathname.startsWith(`${currentPath}/`)
                        ? decodeURIComponent(pathname.slice(currentPath.length + 1))
                        : moduleTabLabel(`/${pathname.split('/')[1]}`) || 'Details')}
                  </span>
                </>
              )}
            </>
          )}
          {/* Review #3 §27 — whose data this is, on every ATS screen:
              "Scope: Education → Team A → My Team" / "Scope: All Company"
              (utils/scope.js scopeLabel, ATS reading, via /auth/me). */}
          {section === 'ats' && user && user.scope && (user.scope.atsLabel || user.scope.label) && (
            <span className="shell-scope" title="The records you can see on ATS screens">
              Your area: {user.scope.atsLabel || user.scope.label}
            </span>
          )}
        </div>

        <main>
          {/* FIRST LOGIN. Whatever workspace this person lands in, if their
              employee profile still needs them, they are told here. It
              renders nothing once the profile is with HR or approved, and
              nothing on the profile form itself — that page says it in
              place, and saying it twice on one screen reads as a bug. */}
          {/* HRMS pages only (user, 2026-10-03): opening ATS or Accounts must not
              greet the person with an HR form reminder. */}
          {section === 'hrms' && pathname !== '/my-profile' && <ProfileStatusBanner variant="shell" />}
          {/* An external login that types the URL of an internal screen gets a
              plain refusal rather than the screen's chrome — see
              mayRenderSection() in ../nav.js for why. */}
          <SetupTabs pathname={pathname} />
          <InterviewTabs pathname={pathname} />
          <ModuleTabs pathname={pathname} />
          <AiCallOfferHost />
          {hasAtsWork(user) && <HistoryDrawerHost />}
          <KeepScroll />
          {mayRenderSection(user, pathname) ? <StayHere on={section === 'ats' && hasAtsWork(user)}><Suspense fallback={<div className="card panel">Loading…</div>}><Outlet /></Suspense></StayHere> : (
            <div className="card">
              <h1>Not available</h1>
              <div className="page-sub">This area is not part of your access.</div>
            </div>
          )}
          {/* after the page (2026-12-08): its spacer keeps the last line clear of the bottom buttons; above the page it left a gap at the top */}
          {isPostsOnlyClient(user) && <ClientTabBar />}
        </main>

        {/* Review #2 §27 — small and unobtrusive: one faint line, no rule. */}
        <footer style={{ padding: '6px 22px 8px', fontSize: 10.5, borderTop: 0, opacity: 0.6 }}>
          {/* No product names: this footer renders for clients and candidates too. */}
          {BRAND.separate ? `${BRAND.name} · ${BRAND.product}` : 'TeamLink.Enterprise · connected to the TeamLink Job Portal'}
          {/* the version and the release notes: staff only (the notes name internal features) */}
          {user && !BRAND.separate && !['CLIENT', 'CANDIDATE'].includes(user.role) && <> · <WhatsNew /></>}
        </footer>
      </div>

      {/* Floating, role-aware assistant (bottom right). */}
      {!postsClient && <AiAssistant />}
      {/* morning / afternoon / evening reminders and "complete this course" (staff only; utils/dayNudges.js) */}
      {user && !['CLIENT', 'CANDIDATE'].includes(user.role) && <NudgePopup />}
      {user && !['CLIENT', 'CANDIDATE'].includes(user.role) && <AnnouncementPopup />}
      {user && !['CLIENT', 'CANDIDATE', 'VENDOR'].includes(user.role) && !user.clientId && <FestiveWelcome key={user.id} user={user} />}
    </div>
  );
}
