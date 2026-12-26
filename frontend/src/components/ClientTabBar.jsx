import { Link, useLocation } from 'react-router-dom';
import './clientTabBar.css';

// THE CLIENT PHONE APP'S TAB BAR (2026-12-08). The "Social posts" client login (nav.js isPostsOnlyClient) gets five big buttons at the bottom of a PHONE screen, like an app:
// Home, Enquiries, Approve (the big round one in the middle), Reports, My plan. The menu (☰) keeps every screen (Answered, My social accounts...). On a computer the bar is not shown (clientTabBar.css).
// Mounted by components/Shell.jsx for that login only.
const ICON = {
  home: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
  approve: <path d="M20 6L9 17l-5-5" />,
  leads: <path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.6A8.4 8.4 0 1 1 21 11.5z" />,
  plan: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h4" /></>,
  posts: <><path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z" /><path d="M15.5 9a4 4 0 0 1 0 6M18.5 6a8 8 0 0 1 0 12" /></>,
  reports: <><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" /><path d="M14 3v5h5M9 17v-3M12 17v-6M15 17v-2" /></>,
};
// The same line icons in the client's side menu (components/Shell.jsx Ico), keyed by the menu entry's address; 'group:posts' (computer) and 'group:phone-posts' (phone) are the "Social posts" heading.
export const CLIENT_NAV_ICON = {
  'group:posts': ICON.posts,
  'group:phone-posts': ICON.posts,
  '/client-home': ICON.home,
  '/client-posts': ICON.approve,
  '/client-posts?tab=done': <><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.7 2.7L16 9.8" /></>,
  '/client-accounts': <><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" /></>,
  '/client-leads': ICON.leads,
  '/client-reports': ICON.reports,
  '/client-plan': ICON.plan,
  '/client-brand': <><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.9 1.2-1.8l-.4-.9c-.5-1 .3-2.3 1.4-2.3H17a4 4 0 0 0 4-4c0-5-4-9-9-9z" /><circle cx="7.5" cy="11" r="1" /><circle cx="10" cy="7.5" r="1" /><circle cx="14.5" cy="7.5" r="1" /></>,
  '/client-ask': <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M12 8v8M8 12h8" /></>,
  '/client-delete': <><path d="M4 7h16M10 11v6M14 11v6" /><path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M9 7V4h6v3" /></>,
  '/privacy/social-posts': <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
};
const TABS = [
  { to: '/client-home', label: 'Home', icon: 'home' },
  { to: '/client-leads', label: 'Enquiries', icon: 'leads' },
  { to: '/client-posts', label: 'Approve', icon: 'approve', mid: true, on: (p, s) => p === '/client-posts' && !/tab=done/.test(s) },
  { to: '/client-reports', label: 'Reports', icon: 'reports' },
  { to: '/client-plan', label: 'My plan', icon: 'plan' },
];

export default function ClientTabBar() {
  const { pathname, search } = useLocation();
  return (
    <>
      <div className="ctb-space" aria-hidden="true" />
      <nav className="ctb" aria-label="App">
        {TABS.map((t) => {
          const on = t.on ? t.on(pathname, search) : pathname === t.to;
          return (
            <Link key={t.to} to={t.to} className={`ctb-item${on ? ' on' : ''}${t.mid ? ' mid' : ''}`} aria-current={on ? 'page' : undefined}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICON[t.icon]}</svg>
              <span>{t.label}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
