import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import TabsPage from '../../components/TabsPage.jsx';
import Targets from './Targets.jsx';
import Recognition from './Recognition.jsx';
import KT from './KT.jsx';
import Disciplinary from './Disciplinary.jsx';
import DisciplinarySections from './FairProcess.jsx';
import Lms from './Lms.jsx';
import Performance from './Performance.jsx';
import Projects from './Projects.jsx';
// Recruiter joinings vs target + Super Admin's incentive / raise (2026-10-05).
import RecruiterJoinings from './RecruiterJoinings.jsx';
// Goals, reviews, one-to-ones and improvement plans: extra sections inside Monthly Targets and Reports (founder 2026-12-01: no new tab).
import GoalSections from './Goals.jsx';
// Training needs, mandatory training, sessions, skill matrix, development plans and costs: extra sections inside the LMS tab (founder 2026-12-02: no new tab).
import TrainingSections from './Training.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { isHR as hasHrmsAdmin, isSuperAdmin } from '../../permissions';
import './performance-merged.css';
import { PromotionsFold } from './EverydayControls.jsx';

// Who the Recruiter joinings tab is for: Super Admin, the HR / Admin desk,
// TLs (their team) and recruiters (their own). The server scopes the rows.
function seesJoinings(user) {
  if (!user) return false;
  const ats = (user.scopeRoles && user.scopeRoles.ats) || user.atsRole || user.role;
  return isSuperAdmin(user) || hasHrmsAdmin(user) || ['TL', 'STL', 'RECRUITER'].includes(ats);
}
// The "Recruitment performance by role" section was retired (founder 2026-11-11): it showed a second joining number that
// disagreed with Recruiter joinings; its one unique figure, Candidates generated, is now a column of Recruiter joinings.

export default function PerformanceDevelopment() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const joinings = seesJoinings(user);
  // ONE tab (user, 2026-10-09): Monthly Targets, with the recruiter joinings on the
  // same screen as their own section. Both show the ATS joinings and drop-outs of each month; who joined and
  // who dropped (with the reason) opens per person for a login that holds the ATS (founder 2026-11-11).
  // The plain "Monthly targets" list (Set Target / Export all / Import, empty on the live data) is taken off the screen of everybody who
  // sees Recruiter joinings (founder 2026-11-14: "remove the above image part"); the Medical category targets and every recruiter's
  // target now live in Recruiter joinings. Nothing is deleted: a login that does not see Recruiter joinings still gets the list (so its
  // tab is not empty), and the page and its data are untouched.
  const tabs = [
    {
      key: 'targets',
      label: 'Monthly Targets',
      // The Goals and KPI list sections are hidden (founder 2026-12-07: targets and tasks already do this job; none was ever set).
      // Their data and server routes stay, so they can come back by passing keys={['goals', 'kpis']} through GoalSections again.
      element: (
        <div className="pd-merged">
          {!joinings && (
            <section className="pd-section" id="pd-targets">
              <h2 className="pd-h2">Monthly targets</h2>
              <Targets />
            </section>
          )}
          {joinings && (
            <section className="pd-section" id="pd-joinings">
              <h2 className="pd-h2">Recruiter joinings</h2>
              <RecruiterJoinings />
            </section>
          )}
        </div>
      ),
    },
    // Reward & Recognition and Projects have their own tabs again (founder 2026-12-07); from 5 Dec they sat folded inside Monthly Targets.
    { key: 'recognition', label: 'Reward & Recognition', element: <Recognition /> },
    { key: 'kt', label: 'IdeaHub', element: <KT /> }, // was "Knowledge Transfer" (founder 2026-12-07); the ?tab=kt address is unchanged
    { key: 'disciplinary', label: 'Disciplinary Actions', element: <DisciplinarySections><Disciplinary /></DisciplinarySections> },
    {
      key: 'lms',
      label: 'LMS',
      element: (
        <TrainingSections tab="lms" firstLabel="Courses and learning">
          <Lms />
        </TrainingSections>
      ),
    },
    { key: 'projects', label: 'Projects', element: <Projects /> },
    {
      key: 'reports',
      label: 'Reports',
      element: (
        <GoalSections tab="reports" firstLabel="Review scores" keys={['cycles', 'objections', 'talks', 'plans', 'lists']}>
          <>
            <Performance />
            <PromotionsFold />
          </>
        </GoalSections>
      ),
    },
  ];
  // The old ?tab=joinings address (the HRMS popup's "Open full screen", "See my
  // joinings") opens the merged tab and scrolls to the joinings section.
  const raw = params.get('tab');
  const want = raw === 'joinings' ? 'targets' : raw;
  const [active, setActive] = useState(tabs.some((t) => t.key === want) ? want : tabs[0].key);
  // a bell notice clicked while this page is already open goes to its tab
  const section = params.get('section');
  useEffect(() => { if (section && tabs.some((t) => t.key === want)) setActive(want); }, [want, section]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (raw !== 'joinings') return undefined;
    const t = setTimeout(() => { const el = document.getElementById('pd-joinings'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 600);
    return () => clearTimeout(t);
  }, [raw]);
  return (
    <TabsPage
      title="Performance & Development"
      subtitle="Targets, recognition, IdeaHub, discipline, learning and projects"
      value={active}
      onChange={setActive}
      tabs={tabs}
    />
  );
}
