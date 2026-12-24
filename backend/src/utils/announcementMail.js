// ---------------------------------------------------------------------------
// AN ANNOUNCEMENT'S PICTURE GOES IN ITS EMAIL (founder 2026-12-23: "when sended the email with photo its not showing the photo").
// The email used to be words only, with "This notice has a picture. Open Announcements to see it." The picture is now shown inside
// the email and attached to it. A video is too big for mail and keeps its line. Anything that goes wrong here leaves the plain email.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const attachments = require('./attachments');

const PREFIX = 'Announcement: ';
const LINE = 'This notice has a picture. Open Announcements to see it.'; // written by routes/announcements.js
const CID = 'announcement-picture';
const DAY = 24 * 60 * 60 * 1000;

const esc = (t) => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const linked = (t) => esc(t).replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}">${url}</a>`);

// title / text / madeAt: those of the Notification row being mailed. -> { html, attachments }, or {} (the email goes as before).
async function pictureMail({ title, text, madeAt }) {
  try {
    if (!String(title || '').startsWith(PREFIX) || !String(text || '').includes(LINE)) return {};
    const at = new Date(madeAt || Date.now()).getTime(); // the notice is saved just before its bells and emails are written
    const notice = await prisma.announcement.findFirst({
      where: { title: String(title).slice(PREFIX.length), createdAt: { gte: new Date(at - 3 * DAY), lte: new Date(at + 60000) } },
      orderBy: { createdAt: 'desc' },
      select: { delivery: true },
    });
    const media = notice && notice.delivery ? JSON.parse(notice.delivery).media : null;
    if (!media || !String(media.mime).startsWith('image/')) return {};
    const full = attachments.resolveStored(media.file);
    if (!full) return {};
    const words = String(text).replace(LINE, '').replace(/\n{3,}/g, '\n\n').trim();
    const html = '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">'
      + `<div style="white-space:pre-wrap">${linked(words)}</div>`
      + `<p><img src="cid:${CID}" alt="${esc(media.name)}" style="max-width:100%;height:auto"></p></div>`;
    return { html, attachments: [{ filename: attachments.safeDisplayName(media.name), path: full, contentType: media.mime, cid: CID }] };
  } catch {
    return {};
  }
}

module.exports = { pictureMail };
