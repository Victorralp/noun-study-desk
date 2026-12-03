// Optional Firebase layer (Google sign-in + Analytics). Loaded by core.js only when
// FIREBASE_CONFIG is filled in. Exposes window.SDFB for the ES5 app code.
// The web config is public by design; nothing secret lives here.
const V = "13.4.0";
const CDN = "https://www.gstatic.com/firebasejs/" + V + "/";
const cfg = window.SD_FIREBASE_CONFIG;
const q = window.SDFB_QUEUE || [];

const [{ initializeApp }, A, G] = await Promise.all([
  import(CDN + "firebase-app.js"),
  import(CDN + "firebase-auth.js"),
  cfg.measurementId ? import(CDN + "firebase-analytics.js").catch(() => null) : Promise.resolve(null),
]);

const app = initializeApp(cfg);
const auth = A.getAuth(app);
let analytics = null;
if (G) {
  try {
    if (await G.isSupported()) {
      analytics = G.initializeAnalytics(app, {
        config: { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false },
      });
    }
  } catch (e) { analytics = null; }
}

const listeners = [];
let user = null, settled = false;
A.onAuthStateChanged(auth, (u) => {
  user = u ? { uid: u.uid, email: u.email || "", name: u.displayName || "" } : null;
  settled = true;
  listeners.forEach((fn) => { try { fn(user); } catch (e) {} });
});

const SDFB = {
  get user() { return user; },
  get settled() { return settled; },
  onChange(fn) { listeners.push(fn); if (settled) fn(user); },
  signIn() {
    const p = new A.GoogleAuthProvider();
    p.setCustomParameters({ prompt: "select_account" });
    return A.signInWithPopup(auth, p).then(() => user);
  },
  signOut() { return A.signOut(auth); },
  idToken() { return auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve(""); },
  log(name, params) { if (analytics) try { G.logEvent(analytics, name, params || {}); } catch (e) {} },
};
window.SDFB = SDFB;
// Events logged before this file finished loading.
q.forEach((e) => SDFB.log(e[0], e[1]));
q.length = 0;
window.dispatchEvent(new Event("sdfb-ready"));
