// The staff sign-in inside another app's frame (frontend/src/utils/frameSignIn.js): a client signing in in another tab no longer takes the framed staff screen's sign-in, a normal
// tab behaves as before, and a staff sign-out signs the frame out too.
//   node backend/test-fixtures/mkFrameSignIn.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'frontend', 'src', 'utils', 'frameSignIn.js');
const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'frame-')), 'frameSignIn.mjs'); // the file is an ES module without a package that says so
fs.copyFileSync(src, copy);
const { install, isStaffToken } = await import(pathToFileURL(copy).href);

const token = (claims) => `h.${Buffer.from(JSON.stringify({ id: 'u1', name: 'శ్రీ', ...claims })).toString('base64url')}.s`;
const STAFF = token({ role: 'SUPER_ADMIN' }); const STAFF2 = token({ id: 'u2', role: 'EMPLOYEE', atsRole: 'RECRUITER' });
const CLIENT = token({ id: 'c1', role: 'CLIENT', atsRole: 'CLIENT' }); const CANDIDATE = token({ id: 'k1', role: 'CANDIDATE' });
assert.deepEqual([STAFF, STAFF2, CLIENT, CANDIDATE, 'rubbish', ''].map(isStaffToken), [true, true, false, false, false, false]);
assert.equal(isStaffToken(token({ role: 'EMPLOYEE', viewAs: { by: 'x' } })), false, 'a View-as token is never kept');
console.log('PASS staff and client / candidate sign-ins are told apart');

// one browser (shared data), several tabs / frames, each with its own Storage prototype as in a real browser
const browser = () => {
  const data = new Map();
  const open = ({ framed = false, pathname = '/', session = new Map() } = {}) => {
    class Storage { constructor(m) { this.m = m; } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }
    const win = { localStorage: new Storage(data), sessionStorage: new Storage(session), location: { pathname } };
    win.self = win; win.top = framed ? {} : win;
    assert.equal(install(win), true);
    const ls = win.localStorage;
    return { get: () => ls.getItem('tl_token'), set: (v) => ls.setItem('tl_token', v), out: () => ls.removeItem('tl_token'), ls, session };
  };
  return { data, open };
};

// 1. the reported case: staff framed in Green Start, then a client signs in in another tab
let b = browser(); let tab = b.open(); tab.set(STAFF);
let frame = b.open({ framed: true, pathname: '/embed/ai-marketing/mkimages' });
const clientTab = b.open(); clientTab.set(CLIENT);
assert.equal(frame.get(), STAFF, 'the frame goes on as staff');
assert.equal(clientTab.get(), CLIENT, 'the client tab is the client'); assert.equal(b.open().get(), CLIENT, 'a new normal tab follows the latest sign-in, as before');
console.log('PASS a client signing in no longer takes the framed staff screen\'s sign-in; normal tabs are unchanged');

// 2. the client signs out: the frame stays; the client tab is signed out
clientTab.out(); assert.equal(clientTab.get(), null); assert.equal(frame.get(), STAFF);
console.log('PASS the client signing out does not touch the staff frame');

// 3. staff sign out in a normal tab: the frame is signed out too
b = browser(); tab = b.open(); tab.set(STAFF); frame = b.open({ framed: true, pathname: '/embed/ai-marketing' }); assert.equal(frame.get(), STAFF);
tab.out(); assert.equal(frame.get(), null); assert.equal(b.data.has('tl_staff_token'), false);
console.log('PASS a staff sign-out signs the frame out too, and nothing is left behind');

// 4. already the client's browser (nothing kept yet): the frame asks for a sign-in, and signing in there leaves the client signed in
b = browser(); b.data.set('tl_token', CLIENT);
frame = b.open({ framed: true, pathname: '/embed/ai-marketing/mkimages' }); assert.equal(frame.get(), null, 'a sign-in box, not "Forbidden"');
const login = b.open({ framed: true, pathname: '/login', session: frame.session }); // the frame moved on to its sign-in page
login.set(STAFF); assert.equal(login.get(), STAFF); assert.equal(b.data.get('tl_token'), CLIENT, 'the client tab keeps its sign-in');
console.log('PASS in a client\'s browser the frame asks for the staff sign-in and the client stays signed in');

// 5. the frame's own sign-out / ended session never signs the client out; a newer staff sign-in wins
login.out(); assert.equal(login.get(), null); assert.equal(b.data.get('tl_token'), CLIENT);
b = browser(); tab = b.open(); tab.set(STAFF); frame = b.open({ framed: true, pathname: '/embed/ai-marketing' }); tab.set(STAFF2); assert.equal(frame.get(), STAFF2);
frame.out(); assert.equal(frame.get(), null); assert.equal(tab.get(), null);
console.log('PASS the frame\'s sign-out leaves a client alone; the newest staff sign-in wins');

// 6. a framed page that is not an /embed/ screen, and every other key, behave as before
b = browser(); b.data.set('tl_staff_token', STAFF); b.data.set('tl_token', CLIENT);
assert.equal(b.open({ framed: true, pathname: '/client-posts' }).get(), CLIENT);
const t = b.open({ framed: true, pathname: '/embed/ai-marketing' }); t.ls.setItem('tl_lang', 'te'); assert.equal(t.ls.getItem('tl_lang'), 'te'); t.ls.removeItem('tl_lang'); assert.equal(t.ls.getItem('tl_lang'), null);
console.log('PASS other framed pages and other stored things are untouched');
console.log('ALL PASSED');
