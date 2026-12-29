import { useEffect, useState } from 'react';
import { getUiVersion, setUiVersion } from '../utils/uiVersion.js';
import './UiVersionToggle.css';

// The "Version 1 | Version 2" switch at the top of every screen (founder, 29 Dec 2026). Pressing Version 2 shows the new look at once,
// pressing Version 1 brings the usual look back. `where` = "top" (top bar, computers) or "side" (menu drawer, phones).
export default function UiVersionToggle({ where = 'top' }) {
  const [v, setV] = useState(getUiVersion());
  useEffect(() => {
    const sync = () => setV(getUiVersion());
    window.addEventListener('tl-ui-change', sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('tl-ui-change', sync); window.removeEventListener('storage', sync); };
  }, []);
  return (
    <div className={`ui-switch ui-switch-${where}`} role="group" aria-label="Look of the screens">
      <button type="button" className={`ui-switch-opt ui-switch-v1${v === 'v1' ? ' on' : ''}`} aria-pressed={v === 'v1'} onClick={() => setUiVersion('v1')} title="The look you know">
        Version 1
      </button>
      <button type="button" className={`ui-switch-opt ui-switch-v2${v === 'v2' ? ' on' : ''}`} aria-pressed={v === 'v2'} onClick={() => setUiVersion('v2')} title="The new, colourful look">
        <span className="ui-switch-spark" aria-hidden="true">✦</span> Version 2
      </button>
    </div>
  );
}
