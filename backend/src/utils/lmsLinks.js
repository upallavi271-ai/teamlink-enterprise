// ---------------------------------------------------------------------------
// LMS VIDEO LINKS — a YouTube or Google Drive video given as a link plays
// inside the course screen; nothing is uploaded to or stored on the server.
//
// Only an exact video / file address is recognised. Anything else (a channel, a
// playlist, a Drive folder, another website) stays an ordinary link.
//
//   youtube  the player reports the position, so watching is tracked like an
//            uploaded video and the link may be of kind 'Video'.
//   drive    Drive's preview player reports nothing, so it is counted the way
//            a link is (open for the minimum time).
// ---------------------------------------------------------------------------

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const DRIVE_ID = /^[A-Za-z0-9_-]{20,}$/;
const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);

function videoLink(url) {
  let u;
  try { u = new URL(String(url || '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be') return YT_ID.test(parts[0] || '') ? { provider: 'youtube', id: parts[0] } : null;
  if (YT_HOSTS.has(host)) {
    const id = parts[0] === 'watch' ? u.searchParams.get('v')
      : ['embed', 'shorts', 'live'].includes(parts[0]) ? parts[1] : null;
    return YT_ID.test(id || '') ? { provider: 'youtube', id } : null;
  }
  if (host === 'drive.google.com') {
    // /file/d/<id>/view  ·  /open?id=<id>  ·  /uc?id=<id>
    const at = parts.indexOf('d');
    const id = parts[0] === 'file' && at > 0 ? parts[at + 1]
      : (parts[0] === 'open' || parts[0] === 'uc') ? u.searchParams.get('id') : null;
    return DRIVE_ID.test(id || '') ? { provider: 'drive', id } : null;
  }
  return null;
}

// Only a YouTube link can be tracked, so only it may be a 'Video'.
const isTrackableVideo = (url) => videoLink(url)?.provider === 'youtube';

module.exports = { videoLink, isTrackableVideo };
