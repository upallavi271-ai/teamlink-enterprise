import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../api';

// ---------------------------------------------------------------------------
// A YouTube or Google Drive video given as a LINK, played inside the course
// screen. Nothing is uploaded or stored on the server.
//
//   YouTube  reports the position, so the stretches actually played are sent to
//            the same progress endpoint as an uploaded video (no credit for
//            skipping ahead).
//   Drive    its preview player reports nothing; the screen around it counts
//            the time it is open, the way it does for a link.
//
// The frames have no "allow-popups", so neither player can open a new tab.
// ---------------------------------------------------------------------------

const SANDBOX = 'allow-scripts allow-same-origin allow-presentation';
const REPORT_MS = 10000;
const SAMPLE_MS = 500;
const PLAYING = 1;
const PAUSED = 2;
const ENDED = 0;
const BUFFERING = 3;

function makeFrame(src, title) {
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', SANDBOX);
  f.setAttribute('allow', 'autoplay; encrypted-media; fullscreen');
  f.setAttribute('allowfullscreen', '');
  f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  f.title = title || 'Course video';
  f.style.cssText = 'display:block;width:100%;aspect-ratio:16/9;border:0;border-radius:8px;background:#000';
  f.src = src;
  return f;
}

let youTubeReady = null;
function loadYouTube() {
  if (!youTubeReady) {
    youTubeReady = new Promise((resolve, reject) => {
      if (window.YT && window.YT.Player) { resolve(window.YT); return; }
      const before = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { if (before) before(); resolve(window.YT); };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => { youTubeReady = null; s.remove(); reject(new Error('YouTube could not be loaded')); };
      document.head.appendChild(s);
    });
  }
  return youTubeReady;
}

function YouTubeVideo({ material, startAt = 0, track = false, onProgress }) {
  const host = useRef(null);
  const player = useRef(null);
  const segs = useRef([]);   // closed stretches not yet reported
  const cur = useRef(null);  // the stretch playing now: { from, last }
  const resumeAt = useRef(startAt);
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const [error, setError] = useState('');
  const [reportError, setReportError] = useState('');

  const close = useCallback(() => {
    const c = cur.current;
    if (c && c.last > c.from) segs.current.push([c.from, c.last]);
    cur.current = null;
  }, []);

  const flush = useCallback((force = false) => {
    if (!track) return;
    const p = player.current;
    const segments = segs.current.splice(0);
    if (!segments.length && !force) return;
    api.post(`/lms/materials/${material.id}/progress`, {
      segments,
      position: p && p.getCurrentTime ? Math.floor(p.getCurrentTime() || 0) : undefined,
      duration: p && p.getDuration ? Math.floor(p.getDuration() || 0) || undefined : undefined,
    })
      .then((res) => { setReportError(''); if (onProgressRef.current) onProgressRef.current(res.data); })
      .catch(() => {
        segs.current.unshift(...segments);
        setReportError('Progress could not be saved just now — it will be retried.');
      });
  }, [track, material.id]);

  useEffect(() => {
    let cancelled = false;
    let sampler = null;
    let reporter = null;
    const el = host.current;

    // Where the player is now, added to the stretch being played. A jump is a
    // seek, not playback: the stretch is cut there.
    const take = (t) => {
      const c = cur.current;
      if (!c) return;
      const d = t - c.last;
      if (d >= 0 && d <= 2) c.last = t;
      else { close(); cur.current = { from: t, last: t }; }
    };

    const start = resumeAt.current > 0 && !material.progress?.completed ? `&start=${Math.floor(resumeAt.current)}` : '';
    const frame = makeFrame(
      `https://www.youtube-nocookie.com/embed/${material.embed.id}?enablejsapi=1&rel=0&playsinline=1&origin=${encodeURIComponent(window.location.origin)}${start}`,
      material.title,
    );
    el.appendChild(frame);

    loadYouTube().then((YT) => {
      if (cancelled) return;
      player.current = new YT.Player(frame, {
        events: {
          onStateChange: (e) => {
            const p = e.target;
            if (e.data === PLAYING) {
              const first = !cur.current;
              if (first) cur.current = { from: p.getCurrentTime(), last: p.getCurrentTime() };
              if (first) flush(true);
            } else if (e.data === PAUSED || e.data === ENDED) {
              take(e.data === ENDED ? p.getDuration() : p.getCurrentTime());
              close();
              flush(true);
            } else if (e.data === BUFFERING) {
              close();
            }
          },
          onPlaybackRateChange: (e) => { if (e.data !== 1) e.target.setPlaybackRate(1); },
          onError: () => setError('This YouTube video cannot play here. It must be Public or Unlisted, with embedding allowed.'),
        },
      });
      sampler = setInterval(() => {
        const p = player.current;
        if (p && p.getPlayerState && p.getPlayerState() === PLAYING) take(p.getCurrentTime());
      }, SAMPLE_MS);
      reporter = setInterval(() => {
        const c = cur.current;
        if (c && c.last > c.from) {
          close();
          cur.current = { from: c.last, last: c.last };
        }
        flush();
      }, REPORT_MS);
    }).catch(() => { if (!cancelled) setError('YouTube could not be loaded. Check the internet connection and open it again.'); });

    return () => {
      cancelled = true;
      clearInterval(sampler);
      clearInterval(reporter);
      close();
      flush();
      if (player.current && player.current.destroy) player.current.destroy();
      player.current = null;
      el.innerHTML = '';
    };
    // One player per material: progress updates must not rebuild it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [material.id, material.embed.id, close, flush]);

  return (
    <div>
      <div ref={host} />
      {error && <div className="error-text" role="alert" style={{ marginTop: 6 }}>{error}</div>}
      {reportError && <div className="small-muted" style={{ marginTop: 6 }}>{reportError}</div>}
    </div>
  );
}

function DriveVideo({ material }) {
  const host = useRef(null);
  useEffect(() => {
    const el = host.current;
    el.appendChild(makeFrame(`https://drive.google.com/file/d/${material.embed.id}/preview`, material.title));
    return () => { el.innerHTML = ''; };
  }, [material.embed.id, material.title]);
  return <div ref={host} />;
}

export default function LinkedVideo(props) {
  const Player = props.material.embed.provider === 'youtube' ? YouTubeVideo : DriveVideo;
  return <Player key={props.material.id} {...props} />;
}
