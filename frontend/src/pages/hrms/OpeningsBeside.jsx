// Internal openings beside the Announcements screen (HR gap area 9). The announcements themselves are unchanged.
import { useData } from './Complaints.jsx';
import { Beside } from './RegisterKit.jsx';
import { Openings } from './Mobility.jsx';

export default function AnnouncementSections({ children }) {
  const { data, load } = useData('/mobility/context');
  const show = !!data && (data.enabled || data.hr);
  return <Beside show={show} label="Announcement sections" first="Announcements" secondLabel="Internal openings" sectionKey="openings" tab="announcements" second={data ? <Openings ctx={data} reload={load} /> : null}>{children}</Beside>;
}
