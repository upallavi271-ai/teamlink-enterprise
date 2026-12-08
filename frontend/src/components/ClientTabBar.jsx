import { Link, useLocation } from 'react-router-dom';
import './clientTabBar.css';

// THE CLIENT PHONE APP'S TAB BAR (2026-12-08). The "Social posts" client login (nav.js isPostsOnlyClient) gets five big buttons at the bottom of a PHONE screen, like an app:
// Home, Approve, Enquiries, Reports, My plan. The menu (☰) keeps every screen (Answered, My social accounts...). On a computer the bar is not shown (clientTabBar.css).
// Mounted by components/Shell.jsx for that login only.
const ICON = {
  home: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
  approve: <path d="M20 6L9 17l-5-5" />,
  leads: <path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.6A8.4 8.4 0 1 1 21 11.5z" />,
  plan: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h4" /></>,
  reports: <><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" /><path d="M14 3v5h5M9 17v-3M12 17v-6M15 17v-2" /></>,
};
const TABS = [
  { to: '/client-home', label: 'Home', icon: 'home' },
  { to: '/client-posts', label: 'Approve', icon: 'approve', on: (p, s) => p === '/client-posts' && !/tab=done/.test(s) },
  { to: '/client-leads', label: 'Enquiries', icon: 'leads' },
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
            <Link key={t.to} to={t.to} className={`ctb-item${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICON[t.icon]}</svg>
              <span>{t.label}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
