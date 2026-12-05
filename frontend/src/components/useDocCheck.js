// Do the uploaded Aadhaar / PAN / bank documents agree with the record? (founder 2026-12-05). Read by the profile form (a red note
// under the field) and the documents list (one line per file). Warn only. Asks again while a file is still being read.
import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../api';

export const DOC_CHECK_EVENT = 'tl:doc-check';
export const CHECKED_TYPES = ['Aadhaar', 'PAN', 'Bank Document'];
export const docChanged = () => window.dispatchEvent(new Event(DOC_CHECK_EVENT));

// savedKey changes when the saved details change, so the notes are asked for again after a Save.
export default function useDocCheck(employeeId, savedKey = '') {
  const [data, setData] = useState(null);
  const timer = useRef(null);
  const tries = useRef(0);
  const load = useCallback(() => {
    if (!employeeId) return;
    api.get(`/employees/${employeeId}/doc-check`).then((r) => {
      setData(r.data);
      clearTimeout(timer.current);
      if ((r.data.items || []).some((i) => i.state === 'checking') && tries.current < 40) {
        tries.current += 1;
        timer.current = setTimeout(load, 3000);
      }
    }).catch(() => setData(null)); // not allowed to see this record's documents: no notes
  }, [employeeId]);
  useEffect(() => {
    const again = () => { tries.current = 0; load(); };
    setData(null);
    again();
    window.addEventListener(DOC_CHECK_EVENT, again);
    return () => { window.removeEventListener(DOC_CHECK_EVENT, again); clearTimeout(timer.current); };
  }, [load, savedKey]);
  return data;
}
