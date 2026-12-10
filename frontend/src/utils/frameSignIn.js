// THE STAFF SIGN-IN INSIDE ANOTHER APP'S FRAME (2026-12-10).
// A browser keeps ONE sign-in (localStorage 'tl_token'), and a TeamLink screen framed in Green Start shares it with every TeamLink tab: signing in as a client in another tab made the
// framed staff screen answer "Forbidden. This login can open only its own portal". So a framed /embed/ screen keeps the last STAFF sign-in this browser had ('tl_staff_token') and goes on
// with it while the shared one belongs to a client or candidate (or the client has signed out). Signing in inside the frame then leaves the client signed in in their tab.
// A normal tab behaves exactly as before: it only notes the staff sign-in, and drops that note when staff sign out. Staff sign-ins still end by themselves as before (idle, 8 hours,
// "signed-in devices"). Done here, once, because the sign-in is read in some twenty places. Must stay the FIRST import of main.jsx.
const SHARED = 'tl_token';
const STAFF = 'tl_staff_token';
const FRAME = 'tl_staff_frame'; // this frame started on an /embed/ screen: its later pages (the sign-in page) stay a staff frame

const OUTSIDE = ['CLIENT', 'CANDIDATE'];
// reads the token's own claims (no check of the signature: the server does that on every request)
export function isStaffToken(token) {
  try {
    const p = JSON.parse(atob(String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return !!p.id && !OUTSIDE.includes(p.role) && !OUTSIDE.includes(p.atsRole) && !p.viewAs && !p.actAs;
  } catch { return false; }
}

export function install(win) {
  let store; let inFrame = false;
  try {
    store = win.localStorage;
    let framed; try { framed = win.self !== win.top; } catch { framed = true; }
    if (framed && /^\/embed\//.test(win.location.pathname)) win.sessionStorage.setItem(FRAME, '1');
    inFrame = framed && win.sessionStorage.getItem(FRAME) === '1';
  } catch { return false; } // storage blocked: nothing to keep
  const proto = Object.getPrototypeOf(store);
  const { getItem, setItem, removeItem } = proto;
  const read = (k) => getItem.call(store, k);

  proto.getItem = function get(key) {
    if (!inFrame || this !== store || key !== SHARED) return getItem.call(this, key);
    const shared = read(SHARED);
    if (shared && isStaffToken(shared)) { setItem.call(store, STAFF, shared); return shared; } // the newest staff sign-in wins
    return read(STAFF);
  };
  proto.setItem = function set(key, value) {
    if (this !== store || key !== SHARED) return setItem.call(this, key, value);
    if (isStaffToken(value)) {
      setItem.call(store, STAFF, value);
      const shared = read(SHARED);
      if (inFrame && shared && !isStaffToken(shared)) return undefined; // the client stays signed in in their tab
    }
    return setItem.call(this, key, value);
  };
  proto.removeItem = function remove(key) {
    if (this !== store || key !== SHARED) return removeItem.call(this, key);
    const shared = read(SHARED);
    if (inFrame) { // this frame's own sign-out / ended session: never signs a client out
      removeItem.call(store, STAFF);
      return shared && !isStaffToken(shared) ? undefined : removeItem.call(this, key);
    }
    if (shared && isStaffToken(shared)) removeItem.call(store, STAFF); // staff signed out in a tab: the frame is signed out too
    return removeItem.call(this, key);
  };
  // staff already signed in before this was added
  try { const now = read(SHARED); if (now && isStaffToken(now)) setItem.call(store, STAFF, now); } catch { /* storage blocked */ }
  return true;
}

if (typeof window !== 'undefined') {
  try { install(window); } catch { /* a browser that refuses: the app starts anyway, with one sign-in per browser as before */ }
}
