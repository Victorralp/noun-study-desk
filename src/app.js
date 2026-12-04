(function(){
"use strict";
/* Course packs load on demand: js/c/CODE.js calls window.STUDY_PACK. PACKS (from the build) lists them:
   PACKS[code] = [title, units, hasGuide, nQuestions, cat]. */
var PACKS = window.PACKS || {};
var BY = {}, GUIDES = {}, SUMMARY = {}, OFFICIAL = {};
window.STUDY_PACK = function(p){
  var c = p.course; BY[c.code] = c;
  if (p.guide) GUIDES[c.code] = p.guide;
  if (p.summary) SUMMARY[c.code] = p.summary;
  if (p.official) OFFICIAL[c.code] = p.official;
};
// Courses every student takes: one-tap shortcuts on the home page.
var COMMON = ["GST101", "GST102", "GST104", "GST105", "GST201", "GST202", "GST203", "GST204", "GST301", "GST302"];
var SITE_URL = location.origin + location.pathname.replace(/[^/]*$/, "");
// New course codes whose material is only online under the older code that covers the same topics.
var MATERIAL = {
  COS201: ["CIT215", "Introduction to Programming Language"],
  IFT211: ["CIT344", "Introduction to Computer Design"],
  IFT213: ["CIT463", "Introduction to Multimedia Technology"],
  INS207: ["CIT208", "Information Systems"],
  PHY108: ["PHY192", "Introductory Physics Practical II"],
  COS102: ["CIT108", "Problem-Solving Algorithm"],
  PHY107: ["PHY191", "Introductory Practical Physics I"]
};

/* ---------- storage (this browser only) ---------- */
var KEY = "noun-study-desk-v1-guest";
var S = { attempts: [], known: {}, theme: null, mine: [], mode: "exam", bank: {}, fc: {}, myCards: {} };
(function(){
  var old = null;
  try { old = JSON.parse(localStorage.getItem(KEY) || localStorage.getItem("noun-study-desk-v1") || "null"); } catch(e){}
  if (old) ["attempts", "known", "theme", "mine", "mode", "bank", "fc", "myCards", "fcMode"].forEach(function(k){ if (old[k] != null) S[k] = old[k]; });
  if (!Array.isArray(S.mine)) S.mine = [];
  if (!/^(flip|rev|type|pick)$/.test(S.fcMode)) delete S.fcMode;
  if (!Array.isArray(S.attempts)) S.attempts = [];
  ["bank", "fc", "myCards", "known"].forEach(function(k){ if (!S[k] || typeof S[k] !== "object" || Array.isArray(S[k])) S[k] = {}; });
})();

/* ---------- mistake bank: questions you got wrong or marked "Not sure" come back on a schedule.
   S.bank[key] = { due: time it is next due, n: right answers in a row, add: time first saved }.
   key = CODE|mcq|hash or CODE|fib|hash (hash of the question text, so it survives data reordering). ---------- */
var DAY = 86400000, BANK_OUT = 3, BANK_MAX = 3000;
function qHash(t){ var h = 5381; t = String(t); for (var i = 0; i < t.length; i++) h = (h * 33 + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
function qKey(code, t, q){ return code + "|" + t + "|" + qHash(q); }
function dayEnd(){ var d = new Date(); d.setHours(23, 59, 59, 999); return d.getTime(); }
function bankKeys(code){ return Object.keys(S.bank).filter(function(k){ return !code || k.indexOf(code + "|") === 0; }); }
function bankDue(){ var end = dayEnd(); return bankKeys().filter(function(k){ return S.bank[k].due <= end; }); }
// Returns "add" (new mistake), "again" (wrong again), "up" (right, wait longer), "out" (learnt, removed) or "".
function bankUpdate(it, given, ok, unsure, now){
  if (given === null || given === "" || given === undefined) return ""; // left blank: not a sign of what you know
  var k = it.key || qKey(it.code, it.t, it.q), e = S.bank[k];
  if (!ok || unsure){
    if (!e){ S.bank[k] = { due: ok ? now + DAY : now, n: 0, add: now }; return "add"; }
    e.n = 0; e.due = now + DAY; return "again";
  }
  if (!e || e.due > dayEnd()) return ""; // right, but not due yet: keep the schedule
  e.n++;
  if (e.n >= BANK_OUT){ delete S.bank[k]; return "out"; }
  e.due = now + (e.n === 1 ? 3 : 7) * DAY; return "up";
}
function bankTrim(){
  var ks = bankKeys(); if (ks.length <= BANK_MAX) return;
  ks.sort(function(a, b){ return S.bank[a].add - S.bank[b].add; }).slice(0, ks.length - BANK_MAX).forEach(function(k){ delete S.bank[k]; });
}
// Topics scored under 60% across your past tests of this course (at least 2 questions seen).
function weakMods(code){
  var tot = {};
  S.attempts.forEach(function(a){ if (a.kind === "bank" || a.kind === "weak") return; for (var m in a.mods || {}) if (m.indexOf(code + "|") === 0){ tot[m] = tot[m] || [0, 0]; tot[m][0] += a.mods[m][0]; tot[m][1] += a.mods[m][1]; } });
  return Object.keys(tot).filter(function(m){ return tot[m][1] >= 2 && tot[m][0] / tot[m][1] < 0.6; });
}

/* ---------- flashcards: S.fc[key] = { s: step, due: time it is next due }. key = CODE|card|hash(term).
   Got it moves a card up one step (3, 7, 21, 60 days). Hard brings it back tomorrow. Again shows it again in this round.
   S.myCards[CODE] = cards saved from test mistakes, [front, back]. ---------- */
var FC_STEPS = [3, 7, 21, 60], FC_NEW = 20, MY_MAX = 300;
var FC_STOP = " about after again against along also among because before being between could during each either every from have here into just more most much must only other over same should since some such than that their them then there these they this those through under until very were what when where which while will with within would your ";
function cardKey(code, term){ return code + "|card|" + qHash(term); }
function deckOf(c){ return (c.cards || []).concat(S.myCards[c.code] || []); }
function fcKeys(code){ return Object.keys(S.fc).filter(function(k){ return code ? k.indexOf(code + "|card|") === 0 : k.indexOf("|card|") > 0; }); }
function fcDue(code){ var end = dayEnd(); return fcKeys(code).filter(function(k){ return S.fc[k].due <= end; }); }
// r: 1 = Again, 2 = Hard, 3 = Got it. relearn = the card was rated Again earlier in this round.
function fcRate(key, r, relearn, now){
  var e = S.fc[key] || { s: 0, due: now };
  if (r === 1){ e.s = 0; e.due = now; }
  else if (r === 2) e.due = now + DAY;
  else if (relearn){ e.s = 0; e.due = now + DAY; }
  else { e.s++; e.due = now + FC_STEPS[Math.min(e.s, FC_STEPS.length) - 1] * DAY; }
  S.fc[key] = e;
}
// Old saves kept "known" as card numbers. Turn them into scheduled cards once.
function fcMigrate(c){
  var old = S.known[c.code]; if (!old) return;
  var due = Date.now() + 3 * DAY;
  if (Array.isArray(old)) old.forEach(function(i){ var cd = c.cards && c.cards[i]; if (!cd) return; var k = cardKey(c.code, cd[0]); if (!S.fc[k]) S.fc[k] = { s: 1, due: due }; });
  delete S.known[c.code]; save();
}
// Best-matching module for a card (by words shared with the module's title and key points), or -1.
function cardMod(term, def, tx){
  var t = String(term).toLowerCase().replace(/\(past question\)/g, "").replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
  var tw = t.match(/[a-z]{4,}/g) || [], dw = String(def).toLowerCase().match(/[a-z]{5,}/g) || [];
  var best = 0, idx = -1, tie = false;
  for (var i = 0; i < tx.length; i++){
    var x = tx[i], sc = 0, j;
    if (t && x.indexOf(t) >= 0) sc += 5;
    for (j = 0; j < tw.length; j++) if (x.indexOf(tw[j]) >= 0) sc += 1;
    for (j = 0; j < dw.length; j++) if (FC_STOP.indexOf(" " + dw[j] + " ") < 0 && x.indexOf(dw[j]) >= 0) sc += 0.3;
    if (sc > best){ best = sc; idx = i; tie = false; } else if (sc === best && sc > 0) tie = true;
  }
  return best > 0 && !tie ? idx : -1;
}
function cardMods(c){
  var d = deckOf(c), sig = d.length + "|" + (d.length ? d[d.length - 1][0] : "");
  if (c._cm && c._cmSig === sig) return c._cm;
  var tx = (c.modules || []).map(function(m){ return (m[0] + " " + (m[1] || []).join(" ")).toLowerCase(); });
  c._cm = d.map(function(cd){ return cardMod(cd[0], cd[1], tx); }); c._cmSig = sig;
  return c._cm;
}
function saveMyCard(it){
  if (it.hide) return false;
  var right = it.t === "mcq" ? it.opts[it.ans] : it.acc[0], list = (S.myCards[it.code] || []).slice();
  var c = BY[it.code];
  if (list.some(function(x){ return x[0] === it.q; }) || (c && (c.cards || []).some(function(x){ return x[0] === it.q; }))) return false;
  list.push([it.q, right + (it.exp ? " — " + it.exp : "")]);
  if (list.length > MY_MAX) delete S.fc[cardKey(it.code, list.shift()[0])];
  S.myCards[it.code] = list; S.fc[cardKey(it.code, it.q)] = { s: 0, due: Date.now() }; save();
  if (fc && fc.code === it.code) fc = null; // deck changed: rebuild the round next time the cards tab opens
  return true;
}
/* ---------- study modes: flip, reverse, type the answer, pick 1 of 4 ---------- */
var FC_MODES = [["flip", "Flip"], ["rev", "Reverse"], ["type", "Type it"], ["pick", "Pick 1 of 4"]], FC_SWIPE = 70, MIXC = null;
// Cards in the mixed deck carry their course code (cd[2]) and a "your card" flag (cd[3]).
function fcKey(c, cd){ return cardKey(cd[2] || c.code, cd[0]); }
function fcMine(c, i, cd){ return c.mix ? !!cd[3] : i >= (c.cards || []).length; }
// Short course terms are asked from their definition. Past questions and your own cards are asked as written.
function fcQA(c, d, i){
  var cd = d[i], t = String(cd[0]), pq = /\(past question\)/i.test(cd[1]), termQ = !fcMine(c, i, cd) && !pq && t.length <= 40 && !/[?:]\s*$/.test(t);
  return termQ ? { p: String(cd[1]), a: t, termQ: true } : { p: t, a: String(cd[1]).split(" \u2014 ")[0].replace(/\s*\(past question\)\s*$/i, "").trim(), termQ: false };
}
function fcNorm(s){
  return String(s || "").toLowerCase().replace(/\(past question\)/g, " ").replace(/[^a-z0-9]+/g, " ").replace(/\b(the|a|an|and)\b/g, " ").replace(/\s+/g, " ").trim();
}
function lev(a, b){
  var p = [], i, j;
  for (j = 0; j <= b.length; j++) p[j] = j;
  for (i = 1; i <= a.length; i++){
    var prev = p[0]; p[0] = i;
    for (j = 1; j <= b.length; j++){
      var t = p[j];
      p[j] = Math.min(p[j] + 1, p[j - 1] + 1, prev + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
      prev = t;
    }
  }
  return p[b.length];
}
// Small spelling slips pass: 1 letter in short words, 2 in medium ones, about 15% in long answers. Numbers must be exact.
// "Process control block (PCB)" also accepts "PCB" on its own.
function fcMatch(given, ans){
  var g = fcNorm(given); if (!g) return false;
  var raw = String(ans), base = raw.replace(/\([^)]*\)/g, " "), alts = [raw, base];
  var par = raw.match(/\(([A-Za-z0-9]{2,8})\)/), ini = base.split(/[^A-Za-z0-9]+/).filter(Boolean).map(function(w){ return w.charAt(0); }).join("");
  if (par && (par[1].toLowerCase() === ini.toLowerCase() || /^[A-Z0-9]+$/.test(par[1]) && /[A-Z]/.test(par[1]))) alts.push(par[1]);
  return alts.some(function(a){
    a = fcNorm(a); if (!a) return false;
    if (a === g) return true;
    if (/\d/.test(a)) return false;
    var n = a.length, tol = n <= 4 ? 0 : n <= 6 ? 1 : n <= 12 ? 2 : Math.ceil(n * 0.15);
    return Math.abs(n - g.length) <= tol && lev(a, g) <= tol;
  });
}
// Three wrong answers of the same kind from the same course, plus the right one, shuffled. null if the course has too few.
function fcOpts(c, d, i){
  var me = fcQA(c, d, i), rc = c.mix ? (BY[d[i][2]] || { code: d[i][2], cards: [] }) : c, rd = c.mix ? deckOf(rc) : d;
  var seen = {}, pool = [];
  seen[fcNorm(me.a)] = 1;
  rd.forEach(function(x, j){
    var o = fcQA(rc, rd, j), n = fcNorm(o.a);
    if (o.termQ !== me.termQ || !n || seen[n] || o.a.length > 160) return;
    seen[n] = 1; pool.push(o.a);
  });
  if (pool.length < 3) return null;
  return shuffle(shuffle(pool).slice(0, 3).concat([me.a]));
}
// Every card due today, from every course, in one shuffled deck.
function buildMix(){
  var due = {}, codes = {};
  fcDue().forEach(function(k){ due[k] = 1; codes[k.split("|")[0]] = 1; });
  return Promise.all(Object.keys(codes).sort().map(function(code){
    var none = function(){ return { code: code, cards: [] }; };
    return PACKS[code] ? ensureCourse(code).then(null, none) : Promise.resolve(BY[code] && !BY[code].gen ? BY[code] : none());
  })).then(function(cs){
    var cards = [];
    cs.forEach(function(c){
      var n = (c.cards || []).length;
      deckOf(c).forEach(function(cd, i){ if (due[cardKey(c.code, cd[0])]) cards.push([cd[0], cd[1], c.code, i >= n ? 1 : 0]); });
    });
    return { code: "MIX", title: "All due cards", cards: cards, modules: [], mix: true, miss: Math.max(0, Object.keys(due).length - cards.length) };
  });
}
function save(){ try { localStorage.setItem(KEY, JSON.stringify(S)); } catch(e){} }

/* ---------- helpers ---------- */
function $(s, r){ return (r || document).querySelector(s); }
function $all(s, r){ return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]; }); }
function shuffle(a){ a = a.slice(); for (var i = a.length - 1; i > 0; i--){ var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function norm(s){ return String(s || "").toLowerCase().replace(/\s+/g, " ").trim(); }
function fibCorrect(given, acc){
  var n = norm(given); if (!n) return false;
  var n2 = n.replace(/\.$/, "");
  return acc.some(function(a){ a = norm(a); return a === n || a === n2; });
}
function grade(p){ return p >= 70 ? "A" : p >= 60 ? "B" : p >= 50 ? "C" : p >= 45 ? "D" : p >= 40 ? "E" : "F"; }
function pct(a, b){ return b ? Math.round(a / b * 100) : 0; }
function fmtDate(ts){ return new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); }
function bestScore(code){
  var b = null;
  S.attempts.forEach(function(a){ if (a.codes.length === 1 && a.codes[0] === code && (b === null || a.pct > b)) b = a.pct; });
  return b;
}
function decode(s){ try { return decodeURIComponent(s); } catch(e){ return s; } }
function plural(n, one, many){ return n + " " + (n === 1 ? one : many); }
var live = document.createElement("p");
live.className = "sr-only"; live.setAttribute("aria-live", "polite");
document.body.appendChild(live);
function announce(msg){ live.textContent = ""; setTimeout(function(){ live.textContent = msg; }, 30); }
function loadingHTML(msg){
  return '<div class="skel" role="status"><p class="muted">' + esc(msg) + '</p><div class="sk sk-h"></div><div class="sk"></div><div class="sk"></div><div class="sk sk-s"></div></div>';
}

/* ---------- data loading (each file fetched once) ---------- */
var PACKP = {}, LIBP = null, QBP = null, QBX = {}, QB = null;
function ensureCourse(code){
  if (BY[code] && !BY[code].gen) return Promise.resolve(BY[code]);
  if (!PACKS[code]) return Promise.reject(new Error("no pack"));
  return PACKP[code] || (PACKP[code] = new Promise(function(res, rej){
    var s = document.createElement("script");
    s.src = "js/c/" + code + ".js";
    s.onload = function(){ if (BY[code]) res(BY[code]); else { delete PACKP[code]; rej(new Error("bad pack")); } };
    s.onerror = function(){ delete PACKP[code]; if (s.parentNode) s.parentNode.removeChild(s); rej(new Error("offline")); };
    document.head.appendChild(s);
  }));
}
function loadLib(){
  return LIBP || (LIBP = new Promise(function(res, rej){
    if (window.LIB) return res(prepLib());
    var s = document.createElement("script");
    s.src = "js/library.js";
    s.onload = function(){ res(prepLib()); };
    s.onerror = function(){ LIBP = null; if (s.parentNode) s.parentNode.removeChild(s); rej(new Error("offline")); };
    document.head.appendChild(s);
  }));
}
// One list of every course: the library rows plus any course pack the library lacks.
function prepLib(){
  var L = window.LIB;
  if (L.by) return L;
  L.by = {};
  L.c.forEach(function(r){ L.by[r[0]] = r; });
  Object.keys(PACKS).forEach(function(k){
    var r = L.by[k];
    if (!r){ r = [k, PACKS[k][0], [], []]; L.c.push(r); L.by[k] = r; }
    else if (!r[1]) r[1] = PACKS[k][0];
  });
  L.c.sort(function(a, b){ return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
  return L;
}
function libFind(code){ var L = window.LIB; return L && L.by ? L.by[code] || null : null; }
function loadQB(){
  return QBP || (QBP = fetch("qb/index.json").then(function(r){ if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function(j){ QB = j || {}; return QB; }, function(e){ QBP = null; throw e; }));
}
function loadAll(){ return Promise.all([loadLib(), loadQB()]); }
function loadBank(code){
  if (BY[code]) return Promise.resolve(BY[code]);
  var p = (/^[A-Z]+/.exec(code) || [code])[0];
  return (QBX[p] || (QBX[p] = fetch("qb/n/" + p + ".json").then(function(r){ if (!r.ok) throw new Error(r.status); return r.json(); })
    .catch(function(e){ delete QBX[p]; throw e; }))).then(function(pk){
    var b = pk[code]; if (!b) throw new Error("no bank");
    BY[code] = { code: code, title: b.title || code, units: 0, cat: "", modules: b.modules || [], cards: [], mcq: [], fib: [], gen: true };
    return BY[code];
  });
}
function loadCourse(code){ return (PACKS[code] ? ensureCourse(code) : loadBank(code)).then(loadQuestions); }

/* ---------- practice questions live on the server: sign in, 1 free test per course, then pay ---------- */
var QLOAD = {}, PREM_CODE = "", lastUid = null;
function gateErr(g){ var e = new Error(g); e.gate = g; return e; }
function qReady(c){ return c.qmode === "full" || (c.qmode === "free" && c.freeEnds > Date.now()); }
function fbSettled(){
  if (!fbOn || !PAY_API) return Promise.reject(gateErr("off"));
  loadFirebase();
  return new Promise(function(res, rej){
    var t = setTimeout(function(){ rej(gateErr("offline")); }, 20000);
    function hook(){ window.SDFB.onChange(function(){ if (window.SDFB.settled){ clearTimeout(t); res(window.SDFB); } }); }
    if (window.SDFB) hook(); else window.addEventListener("sdfb-ready", hook, { once: true });
  });
}
function signInFlow(){
  return fbSettled().then(function(fb){
    if (fb.user) return fb.user;
    return fb.signIn().then(function(u){ track("login", { method: "Google" }); return u; }, function(e){
      var c = (e && e.code) || "";
      if (/popup-blocked/.test(c)) toast("Your browser blocked the sign-in window. Allow pop-ups for this site and try again.", 4500);
      else if (!/popup-closed|cancelled-popup/.test(c)) toast("Could not sign in. Check your connection and try again.", 4500);
      throw gateErr("cancel");
    });
  });
}
function loadQuestions(c){
  if (qReady(c)) return Promise.resolve(c);
  var code = c.code;
  return QLOAD[code] || (QLOAD[code] = fbSettled().then(function(fb){
    if (!fb.user) throw gateErr("sign_in");
    return fb.idToken();
  }).then(function(t){
    return payApi("/qb/bank", { code: code, idToken: t, deviceId: deviceId(), takeover: !!c._take }).then(null, function(){ throw gateErr("offline"); });
  }).then(function(d){
    if (d._status === 200 && (d.mode === "full" || d.mode === "free")){
      c.mcq = d.mcq || []; c.fib = d.fib || []; c.qmode = d.mode; c.freeEnds = d.freeEnds || 0; c.qtotal = d.total || c.mcq.length + c.fib.length; c.graded = !!d.graded; c._take = false;
      return c;
    }
    c.mcq = []; c.fib = []; c.qmode = "";
    throw gateErr(d._status === 409 ? "in_use" : d._status === 402 ? "pay" : d._status === 401 ? "sign_in" : d._status === 404 ? "none" : "offline");
  }).then(function(x){ delete QLOAD[code]; return x; }, function(e){ delete QLOAD[code]; if (!e.gate) e.gate = "offline"; throw e; }));
}
// New account or new pass: forget loaded questions so the next test asks the server again.
function resetQuestions(){ Object.keys(BY).forEach(function(k){ var c = BY[k]; if (c && c.qmode){ c.mcq = []; c.fib = []; c.qmode = ""; } }); }
function unlockCourse(code){ PREM_CODE = code || ""; go({ name: "premium" }); }
// One place that explains why a test could not start, and offers the next step.
function showGate(e, code, retry){
  var g = e && e.gate || "offline";
  if (g === "cancel") return;
  if (g === "in_use") return modal("Used on another phone", "<p>Your account was used on another phone in the last few minutes. One phone at a time can take tests.</p><p class=\"muted small-t\">Continue here and the other phone will stop.</p>", [
    { label: "Not now" },
    { label: "Continue here", cls: "primary", fn: function(){ if (BY[code]) BY[code]._take = true; if (retry) retry(); } }
  ]);
  if (g === "pay" && !priceInfo && PAY_API && !e._p){ e._p = 1; var again = function(){ showGate(e, code, retry); }; return payApi("/").then(function(d){ if (d && d.prices && !priceInfo) priceInfo = d; again(); }, again); }
  if (g === "sign_in") return modal("Sign in to practise", "<p>Sign in with Google to take practice tests. Your <b>first test on each course is free</b>.</p><p class=\"muted small-t\">Anything you buy is saved to your Google account, so it works on any phone you sign in on.</p>", [
    { label: "Not now" },
    { label: "Sign in with Google", cls: "primary", fn: function(){ signInFlow().then(function(){ if (retry) retry(); }, function(x){ showGate(x, code, retry); }); } }
  ]);
  if (g === "pay" && payOff()) return modal("Your free " + esc(code) + " test is used", "<p>Full " + esc(code) + " practice costs <b>" + naira(planPrice("course") || 500) + "</b>. <b>Payments open soon.</b> Check back in a few days.</p><p class=\"muted small-t\">Notes, flashcards, past question files and course material stay free.</p>", [{ label: "OK", cls: "primary" }]);
  if (g === "pay") return modal("Your free " + esc(code) + " test is used", "<p>Unlock every " + esc(code) + " practice question for <b>" + naira(planPrice("course") || 500) + "</b> (" + planDaysOf("course") + " days), every course for " + naira(planPrice("semester") || 2500) + " (" + planDaysOf("semester") + " days), or a " + planDaysOf("sprint") + "-day exam sprint for " + naira(planPrice("sprint") || 1000) + ".</p><p class=\"muted small-t\">Notes, flashcards, past question files and course material stay free.</p>", [
    { label: "Not now" },
    { label: "Unlock " + esc(code), cls: "primary", fn: function(){ unlockCourse(code); } }
  ]);
  if (g === "off") return modal("Practice tests are being set up", "Practice tests are coming back soon. Notes, flashcards and course material are free to use now.", [{ label: "OK", cls: "primary" }]);
  if (g === "none") return modal("Test not available", "There are no practice questions for " + esc(code) + " yet.", [{ label: "OK", cls: "primary" }]);
  modal("Test not available", "Could not load the questions for " + esc(code) + ". Check your connection and try again.", [{ label: "OK", cls: "primary" }]);
}

/* ---------- one answer to "does this course have X?" ---------- */
function hasTest(code){ return !!PACKS[code] || !!(QB && QB[code]); }
function testSize(code){ return PACKS[code] ? PACKS[code][3] : QB && QB[code] || 0; }
// Course material: the course's own PDF, or the older course that covers the same topics.
function materialFor(code){
  var r = libFind(code);
  if (r && r[2].length) return { code: code, same: true };
  var m = MATERIAL[code], o = m && libFind(m[0]);
  if (o && o[2].length) return { code: m[0], title: m[1], same: false };
  return null;
}
function pqFiles(code){
  var r = libFind(code), m = materialFor(code);
  if (r && r[3].length) return { code: code, files: r[3] };
  var o = m && !m.same ? libFind(m.code) : null;
  return o && o[3].length ? { code: m.code, files: o[3] } : null;
}
function pqCount(c){ return c.mcq.filter(function(m){ return m[5]; }).length + c.fib.filter(function(f){ return f[4]; }).length; }
function defaultTab(code){ return PACKS[code] && PACKS[code][2] ? "guide" : "notes"; }
function isMine(code){ return S.mine.some(function(m){ return m[0] === code; }); }

/* ---------- view state + routing (#/ , #/course/GST101/cards, #/library/acc, #/read/GST101, #/exam, #/result) ---------- */
var view = { name: "home" }, X = null, timerId = null, fc = null, starting = false;
var TABS = ["guide", "notes", "cards", "practice"];
function go(v, mod){ view = v; if (view.name !== "exam") stopTimer(); render(true); settle(mod); }
function settle(mod){
  var el = mod != null ? document.getElementById("mod-" + mod) : null;
  if (el) el.scrollIntoView({ block: "start" }); else window.scrollTo(0, 0);
}
function hashFor(v){
  if (v.name === "course") return "#/course/" + v.code + "/" + (v.tab || defaultTab(v.code));
  if (v.name === "exam" || v.name === "result") return "#/" + v.name;
  if (v.name === "mix") return "#/cards";
  if (v.name === "library") return "#/library" + (v.q ? "/" + encodeURIComponent(v.q) : "");
  if (v.name === "read") return "#/read/" + v.code + (v.file ? "/" + v.file : "");
  if (v.name === "premium") return "#/premium";
  if (v.name === "account" || v.name === "progress") return "#/" + v.name;
  if (v.name === "info") return "#/" + v.page;
  if (v.name === "paid") return "#/paid/" + (v.ref || "");
  if (v.name === "notfound") return v.h || "#/";
  return "#/";
}
function viewFromHash(h){
  var raw = h == null ? location.hash : h;
  var p = String(raw || "").replace(/^#\/?/, "").split("/"), code = (p[1] || "").toUpperCase();
  if (!p[0]) return { name: "home" };
  if (p[0] === "course" && PACKS[code]){
    var tab = TABS.indexOf(p[2]) >= 0 && (p[2] !== "guide" || PACKS[code][2]) ? p[2] : defaultTab(code);
    return { name: "course", code: code, tab: tab };
  }
  if (p[0] === "library") return { name: "library", q: p[1] ? decode(p[1]) : "" };
  if (p[0] === "cards") return { name: "mix" };
  if (p[0] === "premium") return { name: "premium" };
  if (p[0] === "account" || p[0] === "progress") return { name: p[0] };
  if (/^(faq|terms|privacy|refunds|contact)$/.test(p[0])) return { name: "info", page: p[0] };
  if (p[0] === "paid") return { name: "paid", ref: /^NSD-[A-Z0-9-]{6,60}$/.test(code) ? code : "" };
  if (p[0] === "read" && /^[A-Z]{2,4}\d{3}[A-Z]?$/.test(code)) return { name: "read", code: code, file: +p[2] || 0 };
  // Pages that only make sense mid-test, or no longer exist, reset the address to home.
  if (p[0] === "exam") return X && !X.done ? { name: "exam" } : { name: "notfound", why: "exam", h: "#/" };
  if (p[0] === "result") return X && X.done ? { name: "result", filter: "all" } : { name: "notfound", why: "result", h: "#/" };
  if (p[0] === "timetable") return { name: "notfound", why: "timetable", h: "#/" };
  if (p[0] === "course") return { name: "notfound", why: "course", code: code, h: raw };
  return { name: "notfound", why: "page", h: raw };
}
function syncHash(push){
  var h = hashFor(view);
  if (location.hash === h || (h === "#/" && !location.hash)) return;
  try { history[push ? "pushState" : "replaceState"](null, "", h); } catch(e){ location.hash = h; }
}
window.addEventListener("popstate", function(){
  var v = viewFromHash();
  if (view.name === "exam" && X && !X.done && v.name !== "exam"){ syncHash(true); confirmQuit(); return; }
  if (!(v.name === "course" && view.name === "course" && v.code === view.code)) fc = null;
  view = v; if (view.name !== "exam") stopTimer(); render(); settle();
});

/* ---------- clicks: links navigate, [data-test] starts a test, [data-save] saves a course ---------- */
document.addEventListener("click", function(e){
  if (e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  var t = e.target.closest ? e.target.closest("a[href],[data-test],[data-save]") : null;
  if (!t) return;
  if (t.hasAttribute("data-save")){ e.preventDefault(); toggleSave(t); return; }
  if (t.hasAttribute("data-test")){ e.preventDefault(); quickTest(t); return; }
  var href = t.getAttribute("href") || "";
  if (t.target || href.indexOf("#/") !== 0) return;
  e.preventDefault();
  if (view.name === "exam" && X && !X.done){ confirmQuit(); return; }
  var v = viewFromHash(href);
  if (!(v.name === "course" && view.name === "course" && v.code === view.code)) fc = null;
  go(v, t.getAttribute("data-mod"));
});

/* ---------- theme ---------- */
function applyTheme(){ if (S.theme) document.documentElement.setAttribute("data-theme", S.theme); else document.documentElement.removeAttribute("data-theme"); }
applyTheme();
$("#themeBtn").addEventListener("click", function(){
  var dark = S.theme ? S.theme === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  S.theme = dark ? "light" : "dark"; save(); applyTheme();
  toast(S.theme === "dark" ? "Dark theme on" : "Light theme on");
});

/* ---------- modal + toast ---------- */
var closeModal = null, toastId = null;
function toast(msg, ms){
  var el = $("#toast"); if (!el) return;
  el.textContent = msg; el.classList.add("show");
  clearTimeout(toastId); toastId = setTimeout(function(){ el.classList.remove("show"); }, ms || 2200);
}
// Esc or a click on the backdrop closes without running an action. Tab stays inside the dialog.
function modal(title, body, buttons){
  if (closeModal) closeModal();
  var root = $("#modalRoot"), prev = document.activeElement;
  if (body.charAt(0) !== "<") body = "<p>" + body + "</p>";
  root.innerHTML = '<div class="modal-bg"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle"><h2 id="modalTitle">' + esc(title) + '</h2><div class="modal-body">' + body + '</div><div class="row modal-acts"></div></div></div>';
  var row = $(".modal-acts", root);
  function onKey(e){
    if (e.key === "Escape"){ e.preventDefault(); close(); }
    else if (e.key === "Tab"){
      var bs = $(".modal", root).querySelectorAll("input,textarea,select,button"), at = Math.max(0, Array.prototype.indexOf.call(bs, document.activeElement));
      e.preventDefault(); bs[(at + (e.shiftKey ? -1 : 1) + bs.length) % bs.length].focus();
    }
  }
  function close(fn){
    document.removeEventListener("keydown", onKey, true);
    root.innerHTML = ""; closeModal = null;
    if (fn) fn(); else if (prev && document.contains(prev)) prev.focus();
  }
  closeModal = close;
  document.addEventListener("keydown", onKey, true);
  $(".modal-bg", root).onclick = function(e){ if (e.target === this) close(); };
  buttons.forEach(function(b){
    var el = document.createElement("button");
    el.className = "btn " + (b.cls || ""); el.textContent = b.label;
    el.onclick = function(){ close(b.fn); };
    row.appendChild(el);
  });
  var last = row.lastChild; if (last) last.focus();
}

/* ---------- render ---------- */
var TITLES = { mix: "Due flashcards", home: "Home", exam: "Practice test", result: "Your result", library: "All courses", premium: "Premium", account: "Account", progress: "My progress", paid: "Payment", notfound: "Page not found" };
function render(push){
  syncHash(push);
  var t = view.name === "course" ? view.code + " · " + PACKS[view.code][0] : view.name === "read" ? view.code + " · Course material" : view.name === "info" ? INFO_PAGES[view.page].title : TITLES[view.name];
  document.title = t + " · Study Desk (unofficial)";
  // Page path only: never the hash's extra parts (payment references stay out of Analytics).
  if (render.lastV !== view){ render.lastV = view; track("page_view", { page_title: t, page_path: "/" + (view.page || view.name) + (view.code ? "/" + view.code : ""), page_location: location.origin + location.pathname + "#/" + (view.page || view.name) + (view.code ? "/" + view.code : "") }); }
  document.body.classList.toggle("exam-mode", view.name === "exam");
  if (view.name !== "exam") calcShow(false);
  var here = view.name === "library" || view.name === "read" ? "library" : view.name === "home" ? "home" : view.name === "progress" ? "progress" : "";
  $all("#nav a").forEach(function(a){ if (a.getAttribute("data-nav") === here) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  var app = $("#app");
  if (view.name === "course" && !BY[view.code]){
    var v = view;
    app.innerHTML = loadingHTML("Loading course notes…");
    ensureCourse(v.code).then(function(){ if (view === v) render(); }, function(){
      if (view !== v) return;
      app.innerHTML = '<div class="card nf"><h1>Could not load ' + esc(v.code) + '</h1><p class="muted">Check your connection and try again.</p><div class="row"><button class="btn primary" id="retryLoad">Try again</button><a class="btn" href="#/">Go back home</a></div></div>';
      $("#retryLoad").onclick = function(){ render(); };
    });
    return;
  }
  if (view.name === "mix" && (!fc || fc.code !== "MIX")){
    var mv = view;
    app.innerHTML = loadingHTML("Gathering your due cards…");
    buildMix().then(function(c){ if (view !== mv) return; MIXC = c; initFc(c, "due", "all"); render(); }, function(){
      if (view === mv) app.innerHTML = '<div class="card nf"><h1>Could not load your cards</h1><p class="muted">Check your connection and try again.</p><a class="btn" href="#/">Go back home</a></div>';
    });
    return;
  }
  if (view.name === "home") app.innerHTML = homeHTML();
  else if (view.name === "mix") app.innerHTML = mixHTML();
  else if (view.name === "course") app.innerHTML = courseHTML();
  else if (view.name === "exam") app.innerHTML = examHTML();
  else if (view.name === "result") app.innerHTML = resultHTML();
  else if (view.name === "library") app.innerHTML = libraryHTML();
  else if (view.name === "read") app.innerHTML = readHTML();
  else if (view.name === "premium" || view.name === "paid") app.innerHTML = premiumHTML();
  else if (view.name === "info") app.innerHTML = infoHTML();
  else if (view.name === "account") app.innerHTML = accountHTML();
  else if (view.name === "progress") app.innerHTML = progressHTML();
  else app.innerHTML = notFoundHTML();
  bind();
  bindBuyLinks();
  if (view.name === "premium" || view.name === "paid") bindPremium();
  if (view.name === "account"){ loadFirebase(); bindAccount(); }
  if (view.name === "info" && view.page === "contact"){ bindContact(); }
  updateHeadAcct();
}

/* ===== PREMIUM (Monnify checkout via the paywall Worker; secret keys live only on the Worker) ===== */
// Empty PAY_API hides every premium entry point. Live site uses the production API on Vercel.
var PAY_API = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? "http://localhost:8787" : /\.github\.io$/.test(location.hostname) ? "https://study-desk-api.vercel.app/api" : "";
// Optional Firebase (Google sign-in + Analytics). Paste the web app config from the Firebase console
// (Project settings > Your apps). It is public by design. Empty apiKey = sign-in and Analytics stay off.
var FIREBASE_CONFIG = { apiKey: "AIzaSyDzZPncgSpsPrdRhQ7a9redCCfwsiIMp_A", authDomain: "studybuddy-b0a27.firebaseapp.com", projectId: "studybuddy-b0a27", appId: "1:1067940767706:web:ec8531a5158e93517102e3", measurementId: "G-48Q3NWKDBZ" }; // public web key (not secret)
var fbOn = !!FIREBASE_CONFIG.apiKey;
window.SDFB_QUEUE = [];
function track(name, params){
  if (!fbOn || !FIREBASE_CONFIG.measurementId) return;
  if (window.SDFB) window.SDFB.log(name, params); else if (window.SDFB_QUEUE.length < 50) window.SDFB_QUEUE.push([name, params]);
}
function loadFirebase(){
  if (!fbOn || loadFirebase.done) return;
  loadFirebase.done = true;
  if (PAY_API && !priceInfo) payApi("/").then(function(d){ if (d && d.prices && !priceInfo) priceInfo = d; }, function(){});
  window.SD_FIREBASE_CONFIG = FIREBASE_CONFIG;
  window.addEventListener("sdfb-ready", function(){ window.SDFB.onChange(function(u){ var uid = u ? u.uid : ""; if (lastUid !== null && uid !== lastUid) resetQuestions(); var changed = lastUid !== uid; lastUid = uid; if (changed && view.name === "course" && view.tab === "practice") render(); updateHeadAcct(); if (view.name === "premium") updateAcct(); if (view.name === "account") render(); if (u && acctOn() && !getPass()) accountRestore(); }); });
  var s = document.createElement("script"); s.type = "module"; s.src = "js/fb.js";
  document.head.appendChild(s);
}
// Sign-in only shows when both the site and the Worker have Firebase set up.
function acctOn(){ return fbOn && !!window.SDFB && !!(priceInfo && priceInfo.accounts); }
function withLogin(body){
  if (!acctOn() || !window.SDFB.user) return Promise.resolve(body);
  return window.SDFB.idToken().then(function(t){ if (t) body.idToken = t; return body; }, function(){ return body; });
}
function updateAcct(){
  var box = $("#acctBox");
  if (!box) return;
  if (!acctOn()){ box.hidden = true; return; }
  var u = window.SDFB.user;
  box.hidden = false;
  box.innerHTML = u
    ? '<p class="small-t">Signed in as <b>' + esc(u.email) + '</b>. Premium you buy now follows this Google account to your other phone. <button class="btn small" id="gOut" type="button">Sign out</button></p>'
    : '<p class="small-t"><b>Sign in with Google to buy.</b> Premium is saved to your Google account, so it works on any phone you sign in on.</p><button class="btn" id="gBtn" type="button">Sign in with Google</button>';
  var em = $("#payEmail");
  if (em){ if (u) em.value = u.email; em.closest("label").hidden = !!u; }
  var pb = $("#payBtn"); if (pb && !u) pb.textContent = "Sign in with Google to pay";
  var gb = $("#gBtn");
  if (gb) gb.onclick = function(){
    gb.disabled = true;
    window.SDFB.signIn().then(function(){ track("login", { method: "Google" }); }, function(e){
      gb.disabled = false;
      var c = (e && e.code) || "";
      if (/popup-closed|cancelled-popup/.test(c)) return;
      toast(/popup-blocked/.test(c) ? "Your browser blocked the sign-in window. Allow pop-ups for this site and try again." : "Could not sign in. Check your connection and try again.", 4500);
    });
  };
  var gout = $("#gOut");
  if (gout) gout.onclick = function(){ accountRestore.uid = ""; clearLocalPasses(); window.SDFB.signOut(); };
  if (u && !getPass()) accountRestore();
}
// Signed in on a phone with no pass yet: ask the Worker if this account already owns one.
function accountRestore(){
  var u = window.SDFB.user;
  if (!u || accountRestore.uid === u.uid) return;
  accountRestore.uid = u.uid;
  window.SDFB.idToken().then(function(t){ return payApi("/pass/account", { idToken: t, deviceId: deviceId() }); }).then(function(d){
    if (d._status === 200 && d.passes && d.passes.length){ d.passes.forEach(function(x){ addPass(x, x.ref); }); toast("Premium is active"); if (view.name === "premium") go({ name: "premium" }); }
    else if (d.error === "device_limit") toast(PAY_ERR.device_limit, 5000);
  }, function(){});
}
var PREMIUM_PERKS = ["Every practice question for the course", "Mistake bank and weak-topic tests", "Saved to your Google account"];
// Passes: a list, because a student can buy single courses and/or the whole semester.
var PASSES_KEY = "study-desk-passes", OLD_PASS_KEY = "study-desk-pass", PAYREF_KEY = "study-desk-payref", priceInfo = null, verifyTimer = null;
var CODE_OK = /^[A-Z]{2,4}[0-9]{3}$/;
function deviceId(){
  try {
    var d = localStorage.getItem("study-desk-device");
    if (!d){ d = "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12); localStorage.setItem("study-desk-device", d); }
    return d;
  } catch(e){ return deviceId.tmp || (deviceId.tmp = "t" + Math.random().toString(36).slice(2, 14)); }
}
function getPasses(){
  var list = [];
  try {
    list = JSON.parse(localStorage.getItem(PASSES_KEY) || "[]") || [];
    var old = JSON.parse(localStorage.getItem(OLD_PASS_KEY) || "null");
    if (old && old.token){ old.plan = old.plan || "semester"; list.push(old); localStorage.removeItem(OLD_PASS_KEY); localStorage.setItem(PASSES_KEY, JSON.stringify(list)); }
  } catch(e){}
  return list.filter(function(p){ return p && p.token && p.expires > Date.now(); });
}
// The all-courses pass, if this phone has one.
function getPass(){ return getPasses().filter(function(p){ return p.plan !== "course"; })[0] || null; }
// Token that opens premium content for one course (semester pass or that course's pass).
function passFor(code){ return getPasses().filter(function(p){ return p.plan !== "course" || p.course === code; })[0] || null; }
function addPass(d, ref){
  resetQuestions();
  var p = { token: d.token, expires: d.expires, email: d.email, ref: ref || "", plan: d.plan === "course" || d.plan === "sprint" ? d.plan : "semester", course: d.course || "" };
  var list = getPasses().filter(function(x){ return !(x.ref && x.ref === p.ref); });
  list.push(p);
  try { localStorage.setItem(PASSES_KEY, JSON.stringify(list)); localStorage.removeItem(PAYREF_KEY); } catch(e){}
}
function payApi(path, body, token){
  var o = { method: body ? "POST" : "GET", headers: {} };
  if (body){ o.headers["content-type"] = "application/json"; o.body = JSON.stringify(body); }
  if (token) o.headers.authorization = "Bearer " + token;
  return fetch(PAY_API + path, o).then(function(r){
    return r.json().catch(function(){ return {}; }).then(function(d){ d._status = r.status; return d; });
  });
}
function fmtDate(ms){ try { return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); } catch(e){ return ""; } }
function naira(n){ return "₦" + Number(n).toLocaleString("en-NG"); }
function payOff(){ return !!(priceInfo && priceInfo.payments === false); }
function planPrice(plan){ return priceInfo && priceInfo.prices ? priceInfo.prices[plan] : null; }
function planDaysOf(p){ var d = priceInfo && priceInfo.planDays; return d && d[p] ? d[p] : p === "sprint" ? 14 : (priceInfo && priceInfo.days) || 180; }
function priceText(plan){ var n = planPrice(plan); return n ? naira(n) : "…"; }
function passName(p){ return p.plan === "course" ? p.course : p.plan === "sprint" ? "All courses (exam sprint)" : "All courses (semester)"; }
var PAY_ERR = {
  device_limit: "This Premium pass is already used on 2 phones. Use one of those phones, or contact us.",
  not_found: "We could not find a payment with that email and reference. Check both and try again.",
  bad_input: "Type the email you paid with and the reference that starts with NSD-.",
  bad_email: "That email does not look right. Check it and try again.",
  bad_course: "Type a course code like COS201.",
  bad_plan: "Choose one course, the whole semester or an exam sprint.",
  unknown_reference: "We could not find that payment.",
  payments_off: "Payments open soon. Your free test on each course still works."
};
function courseOptions(){
  var codes = Object.keys(PACKS || {}).filter(function(c){ return CODE_OK.test(c); }).sort();
  return codes.map(function(c){ return '<option value="' + esc(c) + '">'; }).join("");
}
var PI = {
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  bulb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3z"/></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M11 18.5h2"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z"/></svg>'
};
var PREMIUM_FEATS = [
  ["clock", "Every question", "The full question bank for the course, timed like the real CBT."],
  ["bulb", "Learn from mistakes", "Study mode, your mistake bank and weak-topic tests on all of it."],
  ["phone", "On your account", "Saved to your Google account. Sign in on another phone and it is there."]
];
var PREMIUM_FAQ = [
  ["Which plan should I pick?", "If you only struggle with one or two courses, buy those. If you take many courses, the semester pass is simpler and costs the same as 5 single courses. Exam week? The 14-day sprint opens every course."],
  ["I paid but Premium is not on.", "Wait a minute, then tap Check again. Or open Restore Premium below and type your email and the NSD- reference."],
  ["Is this a subscription?", "No. You pay once. Course and semester passes last 180 days, the exam sprint lasts 14 days. Nothing renews by itself."]
];
function premiumHTML(){
  if (!PAY_API) return '<div class="card nf"><h1>Premium is coming soon</h1><p class="muted">Notes, flashcards and course material are free to use now.</p><a class="btn primary" href="#/">Go back home</a></div>';
  if (view.name === "paid"){
    var ref = view.ref || "";
    return '<div class="pm-wrap"><div class="card pm-status"><span class="pm-spin" aria-hidden="true"></span><h1>Checking your payment</h1><p id="payMsg" aria-live="polite">Please wait. This can take up to a minute…</p>' +
      (ref ? '<div class="pm-ref"><span class="muted small-t">Your payment reference</span><b class="mono" id="payRef">' + esc(ref) + '</b><span class="muted small-t">Write it down. You need it to use Premium on another phone.</span></div>' : '') +
      '<div class="row pm-center"><button class="btn primary" id="payRetry" hidden>Check again</button><a class="btn" href="#/premium">Back to Premium</a></div></div></div>';
  }
  var all = getPass(), mine = getPasses(), h = '<div class="pm-wrap">';
  if (all){
    h += '<div class="card pm-active"><span class="pm-badge">' + PI.check + ' Active</span><h1>Premium is on for all courses</h1>' +
      '<p>On this phone until <b>' + esc(fmtDate(all.expires)) + '</b>. Paid with ' + esc(all.email || "") + '.</p>';
    if (all.ref) h += '<div class="pm-ref"><span class="muted small-t">Your payment reference</span><b class="mono">' + esc(all.ref) + '</b><span class="muted small-t">Screenshot it. With your email, it turns on Premium on a second phone.</span></div>';
    h += '<div class="row pm-center"><a class="btn primary" href="#/">Start studying</a><a class="btn" href="#/faq">Help &amp; FAQ</a></div></div></div>';
    return h;
  }
  h += '<section class="pm-hero"><span class="pm-eyebrow">' + PI.star + ' Study Desk Premium</span>' +
    '<h1>Walk into your exam ready</h1>' +
    '<p class="pm-lead">Unlock every practice question for one course or your whole semester. Your first test on each course is free, and notes and flashcards stay free.</p>' +
    '<ul class="pm-trust"><li>' + PI.check + ' One payment</li><li>' + PI.check + ' No subscription</li><li>' + PI.check + ' Transfer, card or USSD</li></ul></section>';
  if (mine.length){
    h += '<div class="card pm-owned"><h2 class="h-sm">Your Premium</h2><ul>' + mine.map(function(p){
      return '<li><span class="pm-badge">' + PI.check + ' ' + esc(passName(p)) + '</span> until ' + esc(fmtDate(p.expires)) + (p.ref ? ' <span class="muted small-t">ref <span class="mono">' + esc(p.ref) + '</span></span>' : '') + '</li>';
    }).join("") + '</ul><p class="muted small-t">Keep each reference. With your email, it turns on Premium on a second phone.</p></div>';
  }
  h += freeProHTML();
  h += '<form id="payForm" novalidate><fieldset class="pm-plans"><legend class="sr-only">Choose a plan</legend>';
  h += '<label class="pm-plan"><input type="radio" name="plan" value="course" checked><span class="pm-plan-in">' +
    '<span class="pm-plan-name">One course</span><span class="pm-price" id="pcCourse">' + esc(priceText("course")) + '</span><span class="pm-per">per course · ' + esc(planDaysOf("course")) + ' days</span>' +
    '<span class="pm-li">' + PI.check + ' Premium for the course you pick</span><span class="pm-li">' + PI.check + ' Add more courses any time</span></span></label>';
  h += '<label class="pm-plan pm-best"><input type="radio" name="plan" value="semester"><span class="pm-plan-in"><span class="pm-ribbon">Best value</span>' +
    '<span class="pm-plan-name">Whole semester</span><span class="pm-price" id="pcSem">' + esc(priceText("semester")) + '</span><span class="pm-per">all courses · ' + esc(planDaysOf("semester")) + ' days</span>' +
    '<span class="pm-li">' + PI.check + ' Every course on Study Desk</span><span class="pm-li">' + PI.check + ' Same price as 5 courses</span></span></label>';
  h += '<label class="pm-plan"><input type="radio" name="plan" value="sprint"><span class="pm-plan-in">' +
    '<span class="pm-plan-name">Exam sprint</span><span class="pm-price" id="pcSprint">' + esc(priceText("sprint")) + '</span><span class="pm-per">all courses · ' + esc(planDaysOf("sprint")) + ' days</span>' +
    '<span class="pm-li">' + PI.check + ' Every course for exam week</span><span class="pm-li">' + PI.check + ' Cheapest way to revise everything</span></span></label>';
  h += '</fieldset>';
  h += '<div class="card pm-pay"><h2 class="h-sm">Pay securely</h2>';
  h += '<p class="notice small-t" id="payOffNote"' + (payOff() ? '' : ' hidden') + '>Payments open soon. We are finishing setup with Monnify. Your first test on each course is free now.</p>';
  h += '<div id="acctBox" class="acct" hidden></div>';
  h += '<label class="f" id="courseBox"><span>Course code</span><input type="text" id="payCourse" list="payCourses" autocapitalize="characters" maxlength="6" placeholder="e.g. COS201"><datalist id="payCourses">' + courseOptions() + '</datalist></label>';
  h += '<div class="pm-grid2"><label class="f"><span>Your email</span><input type="email" id="payEmail" autocomplete="email" required placeholder="you@example.com"></label>';
  h += '<label class="f"><span>Your name (optional)</span><input type="text" id="payName" autocomplete="name" maxlength="80"></label></div>';
  h += '<button class="btn primary pm-cta" id="payBtn" type="submit">Pay with Monnify</button>';
  h += '<p class="pm-secure muted small-t">' + PI.lock + ' You pay on Monnify\'s secure page. We never see your card. We keep only your email and payment reference so you can restore Premium. <a href="#/privacy">Privacy</a> · <a href="#/refunds">Refunds</a></p></div></form>';
  h += '<section class="pm-feats">' + PREMIUM_FEATS.map(function(f){
    return '<div class="pm-feat"><span class="pm-ico">' + PI[f[0]] + '</span><h3>' + esc(f[1]) + '</h3><p class="muted">' + esc(f[2]) + '</p></div>';
  }).join("") + '</section>';
  h += '<section class="card pm-steps"><h2 class="h-sm">How it works</h2><ol>' +
    '<li><b>Pick a plan</b><span class="muted">One course, the whole semester or an exam sprint.</span></li>' +
    '<li><b>Pay on Monnify</b><span class="muted">Bank transfer, card or USSD.</span></li>' +
    '<li><b>Study</b><span class="muted">Premium turns on right away on this phone.</span></li></ol></section>';
  h += '<section class="pm-faq"><h2 class="h-sm">Questions</h2>' + PREMIUM_FAQ.map(function(q){
    return '<details class="faq"><summary>' + esc(q[0]) + '</summary><p>' + esc(q[1]) + '</p></details>';
  }).join("") + '<p><a href="#/faq">More questions and answers →</a></p></section>';
  h += '<details class="card small pm-restore"><summary aria-expanded="false"><h2 class="h-sm">Already paid? Restore Premium</h2></summary>';
  h += '<form id="restoreForm" novalidate><label class="f"><span>Email you paid with</span><input type="email" id="rsEmail" autocomplete="email" required></label>';
  h += '<label class="f"><span>Payment reference (starts with NSD-)</span><input type="text" id="rsRef" autocapitalize="characters" required placeholder="NSD-…"></label>';
  h += '<button class="btn" id="rsBtn" type="submit">Restore</button></form></details></div>';
  return h;
}
function handlePassReply(d, msgEl, ref){
  if (d._status === 200 && d.token){ addPass(d, ref); toast(d.plan === "course" ? "Premium is active for " + d.course : d.plan === "sprint" ? "Exam sprint active: all courses for " + planDaysOf("sprint") + " days" : "Premium is active for all courses"); go({ name: "premium" }); return true; }
  if (d._status === 202){ if (msgEl) msgEl.textContent = "Payment not confirmed yet. If you paid, wait a minute and check again."; return false; }
  var m = PAY_ERR[d.error] || "Something went wrong. Check your connection and try again.";
  if (msgEl) msgEl.textContent = m; else toast(m, 4000);
  return false;
}
function selPlan(){ var r = document.querySelector('input[name="plan"]:checked'); return r ? r.value : "course"; }
function itemFor(plan, code){ return [{ item_id: plan === "course" ? "course-" + code : plan, item_name: plan === "course" ? "Premium " + code : plan === "sprint" ? "Premium exam sprint" : "Premium semester" }]; }
function syncPlan(){
  var plan = selPlan(), cb = $("#courseBox"), btn = $("#payBtn");
  if (cb) cb.hidden = plan !== "course";
  var off = payOff(), note = $("#payOffNote");
  if (note) note.hidden = !off;
  if (btn && off){ btn.disabled = true; btn.textContent = "Payments open soon"; return; }
  if (btn && !btn.disabled) btn.textContent = "Pay " + priceText(plan) + " with Monnify";
}
function bindBuyLinks(){ $all("[data-buy]").forEach(function(a){ a.onclick = function(e){ e.preventDefault(); unlockCourse(a.getAttribute("data-buy")); }; }); }
function bindPremium(){
  clearTimeout(verifyTimer);
  if (!PAY_API) return;
  if (view.name === "paid"){
    var ref = view.ref, saved = null;
    try { saved = JSON.parse(localStorage.getItem(PAYREF_KEY) || "null"); } catch(e){}
    if (!ref && saved && saved.ref){ go({ name: "paid", ref: saved.ref }); return; }
    var msg = $("#payMsg"), retry = $("#payRetry"), tries = 0, v = view;
    if (!ref){ msg.textContent = "No payment reference found. If you paid, use Restore on the Premium page."; return; }
    var check = function(){
      tries++;
      withLogin({ paymentReference: ref, deviceId: deviceId() }).then(function(body){ return payApi("/pay/verify", body); }).then(function(d){
        if (view !== v) return;
        if (d._status === 200 && d.token){
          var amt = saved && saved.ref === ref && saved.amount ? saved.amount : planPrice(d.plan) || 0;
          track("purchase", { currency: "NGN", value: amt, transaction_id: ref, items: itemFor(d.plan, d.course) });
        }
        if (handlePassReply(d, msg, ref)) return;
        if (d._status === 202 && tries < 8){ msg.textContent = "Waiting for Monnify to confirm your payment…"; verifyTimer = setTimeout(check, 4000); }
        else retry.hidden = false;
      }, function(){ if (view === v){ msg.textContent = "Could not reach the server. Check your connection."; retry.hidden = false; } });
    };
    retry.onclick = function(){ retry.hidden = true; tries = 0; check(); };
    check();
    return;
  }
  if (!priceInfo) payApi("/").then(function(d){
    if (d && d.prices){
      priceInfo = d;
      var a = $("#pcCourse"), b = $("#pcSem"), c3 = $("#pcSprint");
    if (c3) c3.textContent = priceText("sprint");
      if (a) a.textContent = priceText("course");
      if (b) b.textContent = priceText("semester");
      syncPlan(); updateAcct();
    }
  }, function(){});
  else updateAcct();
  if (!getPass()) track("view_item_list", { item_list_id: "premium_plans" });
  Array.prototype.forEach.call(document.querySelectorAll('input[name="plan"]'), function(r){ r.onchange = syncPlan; });
  syncPlan();
  if (PREM_CODE && $("#payCourse")){ var cr = document.querySelector('input[name="plan"][value="course"]'); if (cr){ cr.checked = true; syncPlan(); } $("#payCourse").value = PREM_CODE; PREM_CODE = ""; }
  var pf = $("#payForm");
  if (pf) pf.onsubmit = function(e){
    e.preventDefault();
    if (payOff()){ toast(PAY_ERR.payments_off, 4000); return; }
    if (fbOn && (!window.SDFB || !window.SDFB.user)){ signInFlow().then(function(){ pf.requestSubmit ? pf.requestSubmit() : pf.onsubmit({ preventDefault: function(){} }); }, function(x){ showGate(x, "", null); }); return; }
    var su = window.SDFB && window.SDFB.user;
    var email = su && su.email ? su.email : $("#payEmail").value.trim(), btn = $("#payBtn"), plan = selPlan();
    var code = plan === "course" ? $("#payCourse").value.replace(/\s+/g, "").toUpperCase() : "";
    if (plan === "course" && !CODE_OK.test(code)){ toast(PAY_ERR.bad_course, 3500); $("#payCourse").focus(); return; }
    if (plan === "course" && passFor(code)){ toast("You already have Premium for " + code + ".", 3500); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)){ toast(PAY_ERR.bad_email, 3500); $("#payEmail").focus(); return; }
    btn.disabled = true; btn.textContent = "Opening Monnify…";
    var reset = function(){ btn.disabled = false; syncPlan(); };
    var body = { email: email, name: $("#payName").value.trim(), plan: plan };
    if (code) body.course = code;
    withLogin(body).then(function(b){ return payApi("/pay/init", b); }).then(function(d){
      if (d.checkoutUrl && d.paymentReference){
        track("begin_checkout", { currency: "NGN", value: planPrice(plan) || 0, items: itemFor(plan, code) });
        try { localStorage.setItem(PAYREF_KEY, JSON.stringify({ ref: d.paymentReference, email: email, plan: plan, course: code, amount: planPrice(plan), at: Date.now() })); } catch(e){}
        location.href = d.checkoutUrl;
      } else { reset(); toast(PAY_ERR[d.error] || "Could not start payment. Try again.", 4000); }
    }, function(){ reset(); toast("Could not reach the server. Check your connection.", 4000); });
  };
  var rf = $("#restoreForm");
  if (rf) rf.onsubmit = function(e){
    e.preventDefault();
    var btn = $("#rsBtn"), rsRef = $("#rsRef").value.trim().toUpperCase(); btn.disabled = true;
    withLogin({ email: $("#rsEmail").value.trim(), paymentReference: rsRef, deviceId: deviceId() }).then(function(body){ return payApi("/pass/restore", body); }).then(function(d){
      btn.disabled = false; handlePassReply(d, null, rsRef);
      if (d._status === 202) toast("Payment not confirmed yet. Try again in a minute.", 4000);
    }, function(){ btn.disabled = false; toast("Could not reach the server. Check your connection.", 4000); });
  };
}

/* ===== HELP PAGES (FAQ, terms, privacy, refunds, contact) ===== */
var INFO_PAGES = {
  faq: {
    title: 'Questions and answers',
    lead: 'Short answers to the questions students ask most.',
    html: '<details class="faq"><summary>Is Study Desk free?</summary>' +
      '<p>Notes, flashcards, past question files and course material links are free, with no sign-up. Practice tests need a Google sign-in: your first test on each course is free (10 questions: 8 multiple-choice and 2 fill-in, marked once), then you unlock the full question bank for one course or the whole semester.</p></details>' +
      '<details class="faq"><summary>What does Premium add?</summary>' +
      '<p>Premium unlocks every practice question for the course (or all courses), with timed tests, study mode, your mistake bank and weak-topic tests. It is saved to your Google account.</p></details>' +
      '<details class="faq"><summary>Should I buy one course or the whole semester?</summary>' +
      '<p>One course costs ₦500 and covers one course code. The whole semester costs ₦2,500 and covers all courses. Both last 180 days. The exam sprint costs ₦1,000 and covers all courses for 14 days.</p>' +
      '<p>If you need help with only a few courses, one course is cheaper. The semester plan costs the same as 5 single-course passes, so it saves money once you need more than 5. In exam week, the 14-day sprint covers every course for ₦1,000.</p></details>' +
      '<details class="faq"><summary>How do I pay?</summary>' +
      '<p>Payment goes through Monnify (by Moniepoint), on a secure hosted page. You can pay by bank transfer, card or USSD. Study Desk never sees or stores your card details.</p></details>' +
      '<details class="faq"><summary>I paid, but Premium is not showing. What do I do?</summary>' +
      '<p>Wait one minute, then press Check again. If it still does not work, press Restore and enter your email and your NSD- reference.</p></details>' +
      '<details class="faq"><summary>Can I use Premium on another phone?</summary>' +
      '<p>Yes. A pass works on up to 2 phones. On the new phone, enter the email and NSD- reference you used to pay, then press Restore.</p></details>' +
      '<details class="faq"><summary>I lost my NSD- reference. What now?</summary>' +
      '<p>Email {{EMAIL}} with the email address you used to pay. We will help you restore your pass.</p></details>' +
      '<details class="faq"><summary>Is Study Desk the official NOUN site?</summary>' +
      '<p>No. Study Desk is a free, unofficial study site. It is not run by or connected to NOUN. For course questions, contact your study centre.</p></details>' +
      '<details class="faq"><summary>Does it work offline?</summary>' +
      '<p>The free parts work offline after your first visit. Premium needs an internet connection at least once.</p></details>' +
      '<details class="faq"><summary>Can I get a refund?</summary>' +
      '<p>Some payments can be refunded. Read the <a href="#/refunds">refund rules</a> for the full details.</p></details>'
  },
  terms: {
    title: 'Terms of use',
    lead: 'The rules for using Study Desk and buying Premium.',
    html: '<p class="muted small-t">Last updated 3 December 2026.</p>' +
      '<p>Please read these terms before you buy Premium.</p>' +
      '<h2 class="h-sm">What Study Desk is</h2>' +
      '<p>Study Desk is a free, unofficial study site. It is not run by or connected to NOUN.</p>' +
      '<h2 class="h-sm">Study aid only</h2>' +
      '<ul><li>Our content is a study aid only.</li>' +
      '<li>It may contain mistakes.</li>' +
      '<li>Always confirm with official NOUN course material.</li>' +
      '<li>We do not guarantee any exam result.</li></ul>' +
      '<h2 class="h-sm">Premium passes</h2>' +
      '<ul><li>Do not share or resell a Premium pass.</li>' +
      '<li>Do not copy Premium content.</li>' +
      '<li>We can end a pass that is abused, for example if it is shared widely.</li></ul>' +
      '<h2 class="h-sm">Prices and plans</h2>' +
      '<p>One course is ₦500 and the whole semester is ₦2,500; each lasts 180 days. The exam sprint is ₦1,000 for all courses over 14 days.</p>' +
      '<p>Payment is one time. There is no subscription and no auto-renew.</p>' +
      '<p>Prices can change. A price change never applies to a pass you already bought.</p>' +
      '<h2 class="h-sm">Governing law</h2>' +
      '<p>Nigerian law applies to these terms.</p>' +
      '<h2 class="h-sm">Contact</h2>' +
      '<p>Email {{EMAIL}}. You can also read our <a href="#/refunds">refund rules</a> and <a href="#/privacy">privacy page</a>.</p>'
  },
  privacy: {
    title: 'Privacy',
    lead: 'What data we keep, why, and how to ask us to delete it.',
    html: '<p class="muted small-t">Last updated 3 December 2026.</p>' +
      '<h2 class="h-sm">Data we keep</h2>' +
      '<ul><li>Your email.</li>' +
      '<li>Your name, if you give it.</li>' +
      '<li>Your payment reference, plan, course and expiry date.</li>' +
      '<li>A random device ID. We use it to enforce the 2-phone limit.</li>' +
      '<li>Your Google account ID, only if you sign in with Google.</li></ul>' +
      '<h2 class="h-sm">What we never ask for</h2>' +
      '<ul><li>Your NOUN portal password.</li>' +
      '<li>Your matric number.</li>' +
      '<li>Your card details. Payment is handled by Monnify, and Study Desk never sees or stores card details.</li></ul>' +
      '<h2 class="h-sm">Where data is stored</h2>' +
      '<p>Payment records are kept on our payment server (hosted on Cloudflare or Vercel). If you sign in with Google, your pass list is also kept in Firebase on Google Cloud.</p>' +
      '<h2 class="h-sm">Analytics</h2>' +
      '<p>We use Google Analytics through Firebase. It counts anonymous page views and purchases.</p>' +
      '<h2 class="h-sm">Your progress</h2>' +
      '<p>Your progress is saved only in your own browser. It is not sent to our server.</p>' +
      '<h2 class="h-sm">We do not sell data</h2>' +
      '<p>We do not sell your data.</p>' +
      '<h2 class="h-sm">Your rights</h2>' +
      '<p>To ask us to delete your data, email {{EMAIL}}. Under the Nigeria Data Protection Act 2023 (NDPA), you have rights over your personal data.</p>'
  },
  refunds: {
    title: 'Refunds',
    lead: 'When you can get your money back, and how to ask.',
    html: '<p class="muted small-t">Last updated 3 December 2026.</p>' +
      '<h2 class="h-sm">Full refund</h2>' +
      '<p>You get a full refund if you paid, Premium does not work, and we cannot fix it within 7 days.</p>' +
      '<h2 class="h-sm">Wrong course</h2>' +
      '<p>If you bought the wrong course, email us within 48 hours. Do this before you use the pass. We will move it to the right course.</p>' +
      '<h2 class="h-sm">Charged twice</h2>' +
      '<p>If you were charged twice, we refund the duplicate payment.</p>' +
      '<h2 class="h-sm">No refund</h2>' +
      '<p>Otherwise, there are no refunds after you have used Premium content.</p>' +
      '<h2 class="h-sm">How to ask</h2>' +
      '<p>Email {{EMAIL}} with your NSD- reference.</p>' +
      '<h2 class="h-sm">How long it takes</h2>' +
      '<p>Refunds go back to the original payment method through Monnify. This usually takes 5 to 10 working days.</p>'
  },
  contact: {
    title: 'Contact us',
    lead: 'Send us a message and we will reply.',
    html: '{{FORM}}<h2 class="h-sm">Other ways</h2>' +
      '<p>You can also use {{EMAIL}}.</p>' +
      '<ul><li>For payment questions, include your NSD- reference.</li>' +
      '<li>We reply within 2 working days.</li></ul>' +
      '<h2 class="h-sm">Course questions</h2>' +
      '<p><b>We cannot answer course questions for NOUN.</b> Contact your study centre for those.</p>' +
      '<h2 class="h-sm">Not connected to NOUN</h2>' +
      '<p>Study Desk is a free, unofficial study site. It is not run by or connected to NOUN.</p>'
  }
};
// Support email shown on Contact, Refunds, Privacy, Terms. Empty = shows a placeholder until set.
var CONTACT_EMAIL = "";
var INFO_ORDER = [["faq", "FAQ"], ["terms", "Terms"], ["privacy", "Privacy"], ["refunds", "Refunds"], ["contact", "Contact"]];
function infoHTML(){
  var p = INFO_PAGES[view.page], mail = CONTACT_EMAIL ? '<a href="mailto:' + esc(CONTACT_EMAIL) + '">' + esc(CONTACT_EMAIL) + '</a>' : '<a href="#/contact">our contact form</a>';
  var nav = '<nav class="info-nav" aria-label="Help pages">' + INFO_ORDER.map(function(x){
    return '<a href="#/' + x[0] + '"' + (x[0] === view.page ? ' aria-current="page"' : '') + '>' + x[1] + '</a>';
  }).join("") + (PAY_API ? '<a href="#/premium">Premium</a>' : '') + '</nav>';
  return '<div class="info-wrap">' + nav + '<article class="card info"><h1>' + esc(p.title) + '</h1><p class="pm-lead">' + esc(p.lead) + '</p>' + p.html.split("{{EMAIL}}").join(mail).split("{{FORM}}").join(PAY_API ? '<form id="contactForm" class="ct-form"><label class="fld">Your message<textarea id="ctText" rows="5" maxlength="2000" required></textarea></label><label class="fld">Email or WhatsApp number (so we can reply)<input id="ctContact" type="text" maxlength="120" autocomplete="email"></label><button class="btn primary" type="submit">Send message</button></form>' : '') + '</article></div>';
}

/* ===== ACCOUNT (Google sign-in via Firebase; optional, the site works without it) ===== */
function acctSignIn(btn){
  if (btn) btn.disabled = true;
  window.SDFB.signIn().then(function(){ track("login", { method: "Google" }); toast("Signed in"); }, function(e){
    if (btn) btn.disabled = false;
    var c = (e && e.code) || "";
    if (/popup-closed|cancelled-popup/.test(c)) return;
    toast(/popup-blocked/.test(c) ? "Your browser blocked the sign-in window. Allow pop-ups for this site and try again." : "Could not sign in. Check your connection and try again.", 4500);
  });
}
function clearLocalPasses(){ ["study-desk-passes", "study-desk-pass", "study-desk-payref", "study-desk-run"].forEach(function(k){ try { localStorage.removeItem(k); } catch(e){} }); }
function acctSignOut(){ accountRestore.uid = ""; clearLocalPasses(); window.SDFB.signOut().then(function(){ toast("Signed out"); }); }
function initialOf(u){ return ((u && (u.name || u.email)) || "?").trim().charAt(0).toUpperCase() || "?"; }
var GLOGO = '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 7l7.4 5.7c4.3-4 6.9-9.9 6.9-17.2z"/><path fill="#FBBC05" d="M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.1-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>';
function accountHTML(){
  if (!fbOn) return '<div class="card nf"><h1>Sign-in is not available</h1><p class="muted">You can still use every free part of Study Desk without an account.</p><a class="btn primary" href="#/">Go back home</a></div>';
  if (!window.SDFB || !window.SDFB.settled) return loadingHTML("Loading your account…");
  var u = window.SDFB.user, h = '<div class="ac-wrap">';
  if (!u){
    h += '<div class="card ac-card"><span class="ac-avatar ac-ghost" aria-hidden="true">' + PI.lock + '</span><h1>Sign in to Study Desk</h1>' +
      '<p class="muted">Sign in to take practice tests. Your first test on each course is free.</p>' +
      '<button class="btn ac-google" id="acIn" type="button">' + GLOGO + '<span>Sign in with Google</span></button>' +
      '<ul class="ac-perks"><li>' + PI.check + ' One free practice test on every course</li><li>' + PI.check + ' Premium you buy follows your account to another phone</li><li>' + PI.check + ' No payment reference to type when you switch phones</li><li>' + PI.check + ' We never see your Google password</li></ul>' +
      '<p class="muted small-t">By signing in you agree to our <a href="#/terms">Terms</a> and <a href="#/privacy">Privacy</a> rules.</p></div>';
    return h + '</div>';
  }
  var mine = getPasses();
  h += '<div class="card ac-card"><span class="ac-avatar" aria-hidden="true">' + esc(initialOf(u)) + '</span>' +
    '<h1>' + esc(u.name || "Your account") + '</h1><p class="muted">' + esc(u.email) + '</p>' +
    '<span class="pm-badge">' + PI.check + ' Signed in with Google</span></div>';
  h += '<div class="card ac-sec"><h2 class="h-sm">Your Premium</h2>';
  h += mine.length ? '<ul class="ac-list">' + mine.map(function(p){
      return '<li><b>' + esc(passName(p)) + '</b><span class="muted small-t">until ' + esc(fmtDate(p.expires)) + (p.ref ? ' · ref <span class="mono">' + esc(p.ref) + '</span>' : '') + '</span></li>';
    }).join("") + '</ul>'
    : '<p class="muted">No Premium on this phone yet.' + (PAY_API ? ' If you bought it while signed in, it turns on here by itself.' : '') + '</p>';
  if (PAY_API) h += '<a class="btn" href="#/premium">' + (mine.length ? "Manage Premium" : "See Premium") + '</a>';
  h += '</div>';
  if (canInstall()) h += '<div class="card ac-sec"><h2 class="h-sm">Save Study Desk to your phone</h2><p class="muted">Opens like an app and works offline for pages you have opened.</p><button class="btn ac-install" id="acInstall" type="button">Install app</button></div>';
  h += '<div class="ac-links"><a class="card ac-link" href="#/progress"><b>My progress</b><span class="muted small-t">Scores for every course</span></a>' +
    '<a class="card ac-link" href="#/faq"><b>Help &amp; FAQ</b><span class="muted small-t">Questions and answers</span></a></div>';
  h += '<div class="row pm-center"><button class="btn danger" id="acOut" type="button">Sign out</button></div>';
  h += '<p class="muted small-t pm-center">Signing out keeps your scores and Premium on this phone.</p></div>';
  return h;
}
function bindAccount(){
  var b = $("#acIn"); if (b) b.onclick = function(){ acctSignIn(b); };
  var o = $("#acOut"); if (o) o.onclick = acctSignOut;
  var ins = $("#acInstall"); if (ins && ib) ins.onclick = function(){ ib.onclick(); };
}
// Header button: "Sign in" when signed out, the user's initial when signed in.
function updateHeadAcct(){
  var a = $("#acctLink");
  if (!a) return;
  if (!fbOn){ a.hidden = true; return; }
  var u = window.SDFB && window.SDFB.user;
  a.hidden = false;
  a.classList.toggle("on", !!u);
  a.setAttribute("aria-label", u ? "Your account" : "Sign in");
  a.innerHTML = u ? '<span class="ac-mini">' + esc(initialOf(u)) + '</span>' : '<span>Sign in</span>';
  if (view.name === "account") a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
}

/* ===== MY PROGRESS ===== */
function progressHTML(){
  var atts = S.attempts || [], mine = S.mine || [];
  var h = '<div class="pg-wrap"><section class="pg-head"><h1>My progress</h1><p class="pm-lead">Your scores for each course. Saved only on this phone.</p></section>';
  if (!atts.length){
    return h + '<div class="card pg-empty"><h2 class="h-sm">No tests yet</h2><p class="muted">Take a practice test and your scores show up here.</p><a class="btn primary" href="#/">Find a course</a></div></div>';
  }
  var byCode = {}, courseSet = {}, sum = 0;
  atts.forEach(function(a){
    sum += a.pct;
    if (a.codes.length !== 1) return;
    courseSet[a.codes[0]] = true;
    if (a.kind === "bank" || a.kind === "weak") return;
    (byCode[a.codes[0]] = byCode[a.codes[0]] || []).push(a);
  });
  var all = Object.keys(byCode), seen = {}, titleOf = {};
  all.forEach(function(c){ seen[c] = true; });
  mine.forEach(function(m){
    titleOf[m[0]] = m[1];
    if (!seen[m[0]]){ seen[m[0]] = true; all.push(m[0]); }
  });
  all.forEach(function(c){ if (byCode[c]) byCode[c].sort(function(x, y){ return y.date - x.date; }); });
  var idx = {};
  all.forEach(function(c, i){ idx[c] = i; });
  all.sort(function(a, b){
    var la = byCode[a] ? byCode[a][0].date : 0, lb = byCode[b] ? byCode[b][0].date : 0;
    return la !== lb ? lb - la : idx[a] - idx[b];
  });
  h += '<div class="pg-stats">' +
    '<div class="pg-stat"><b>' + atts.length + '</b><span>Tests taken</span></div>' +
    '<div class="pg-stat"><b>' + Object.keys(courseSet).length + '</b><span>Courses practised</span></div>' +
    '<div class="pg-stat"><b>' + Math.round(sum / atts.length) + '%</b><span>Average score</span></div>' +
    '<div class="pg-stat"><b>' + bankDue().length + '</b><span>Mistakes to review today</span></div></div>';
  all.forEach(function(c){
    var arr = byCode[c] || [], best = null, title = PACKS[c] ? PACKS[c][0] : (titleOf[c] || "");
    arr.forEach(function(a){ if (best === null || a.pct > best) best = a.pct; });
    var bar = best === null ? 0 : best, tr = "", meta = arr.length
      ? "Best " + best + "% · Last " + arr[0].pct + "% · " + plural(arr.length, "test", "tests") + " · last on " + fmtDate(arr[0].date)
      : "No tests yet";
    if (arr.length >= 2){
      var d = arr[0].pct - arr[1].pct;
      if (d > 0) tr = '<span class="pg-trend up">▲ ' + d + '</span>';
      else if (d < 0) tr = '<span class="pg-trend down">▼ ' + (-d) + '</span>';
    }
    var wk = weakMods(c).length, bk = bankKeys(c).length;
    if (wk) meta += " · " + plural(wk, "weak topic", "weak topics");
    if (bk) meta += " · " + plural(bk, "mistake saved", "mistakes saved");
    h += '<a class="card pg-course" href="#/course/' + esc(c) + '">' +
      '<div class="pg-top"><span class="mono pg-code">' + esc(c) + '</span><span class="pg-title">' + esc(title) + '</span>' + tr +
      (best === null ? "" : '<span class="pg-grade g-' + grade(best).toLowerCase() + '">' + grade(best) + '</span>') + '</div>' +
      '<div class="pg-bar" role="img" aria-label="Best score ' + bar + '%"><i style="width:' + bar + '%"></i></div>' +
      '<div class="pg-meta small-t muted">' + esc(meta) + '</div></a>';
  });
  return h + '<p class="muted small-t">Your progress never leaves this phone. Clearing your browser data deletes it.</p></div>';
}

/* ===== NOT FOUND (unknown links, old timetable link, a test that already ended) ===== */
var NF = {
  exam: ["No test running", "This test has ended or was closed. Start a new one from the home page."],
  result: ["No result to show", "Results show right after you finish a test. Start a new test from the home page."],
  timetable: ["The timetable page is gone", "Check your exam dates on your student portal. You can still practise every course here."],
  course: ["Course not found", "We don't have notes for this course yet. Search for it on the home page to practise or read its material."],
  page: ["Page not found", "This link doesn't go anywhere on Study Desk."]
};
function notFoundHTML(){
  var m = NF[view.why] || NF.page;
  return '<div class="card nf"><h1>' + esc(m[0]) + '</h1><p class="muted">' + esc(m[1]) + '</p><a class="btn primary" href="#/">Go back home</a></div>';
}

/* ===== shared course card (home + library) ===== */
function saveLabel(code, on){ return (on ? "★ Saved" : "☆ Save") + '<span class="sr-only"> ' + esc(code) + '</span>'; }
function saveBtn(code, title){
  var on = isMine(code);
  return '<button class="btn small ghost save" data-save="' + esc(code) + '" data-title="' + esc(title) + '" aria-pressed="' + on + '">' + saveLabel(code, on) + '</button>';
}
function paperName(p, i){
  var n = decode(p), s = "Past Paper " + (i + 1), y = /(?:^|\D)((?:19|20)\d\d)[_ -]([12])(?!\d)/.exec(n);
  if (y) s += " — " + y[1] + ", Semester " + y[2];
  if (/mcq|fbq|fib|obj/i.test(n)) s += " — Objective & Fill-in";
  return s + " (PDF)";
}
function pqList(files){
  var L = window.LIB;
  return files.map(function(p, i){ return '<li><a href="' + esc(L.pq + p) + '" target="_blank" rel="noopener noreferrer">' + esc(paperName(p, i)) + '</a></li>'; }).join("");
}
function courseCard(code, title, o){
  o = o || {};
  title = title || (PACKS[code] && PACKS[code][0]) || "";
  var t = hasTest(code), mat = materialFor(code), pq = pqFiles(code);
  var h = '<div class="card course"><div class="row cc-top"><span class="code">' + esc(code) + '</span>' + saveBtn(code, title) + '</div>';
  if (title) h += '<h3 class="title">' + esc(title) + '</h3>';
  if (o.mine && t){ var b = bestScore(code); h += '<div class="muted small-t">Best score: ' + (b === null ? "no test yet" : b + "%") + '</div><div class="bar"><i style="width:' + (b || 0) + '%"></i></div>'; }
  var tot = o.mine && PACKS[code] ? (PACKS[code][5] || 0) + (S.myCards[code] || []).length : 0;
  if (tot){
    var ks = fcKeys(code), end = dayEnd(), kn = Math.min(tot, ks.filter(function(k){ return S.fc[k].s >= 1; }).length), du = ks.filter(function(k){ return S.fc[k].due <= end; }).length;
    h += '<div class="cc-fc"><div class="muted small-t">Flashcards: <b>' + kn + '</b> of ' + tot + ' known' + (du ? ' · <a href="#/course/' + esc(code) + '/cards"><b>' + du + '</b> due today</a>' : "") + '</div><div class="bar fc-bar"><i style="width:' + pct(kn, tot) + '%"></i></div></div>';
  }
  h += '<div class="foot">';
  h += t ? '<button class="btn primary" data-test="' + esc(code) + '">Start practice test</button>' : '<span class="tag soon">Practice test coming soon</span>';
  var sec = '';
  if (PACKS[code]) sec += '<a class="btn" href="#/course/' + code + '/' + defaultTab(code) + '" aria-label="Notes and flashcards for ' + esc(code) + '">Notes</a>';
  if (mat) sec += '<a class="btn" href="#/read/' + esc(code) + '" aria-label="Read course material for ' + esc(code) + '">Material</a>';
  if (pq && !o.lib) sec += '<a class="btn" href="#/library/' + esc(code) + '" aria-label="Past questions for ' + esc(code) + '">Past papers</a>';
  if (sec) h += '<div class="sec-row">' + sec + '</div>';
  h += '</div>';
  if (pq && o.lib) h += '<details class="pq"' + (o.open ? " open" : "") + '><summary>Past questions (' + pq.files.length + ')</summary><ul class="pq-files">' + pqList(pq.files) + '</ul></details>';
  return h + '</div>';
}
function toggleSave(b){
  var code = b.getAttribute("data-save"), on = isMine(code);
  if (on) S.mine = S.mine.filter(function(m){ return m[0] !== code; });
  else S.mine.push([code, b.getAttribute("data-title") || ""]);
  save();
  toast(on ? code + " removed from My courses" : code + " saved to My courses");
  $all('[data-save="' + code + '"]').forEach(function(x){ x.innerHTML = saveLabel(code, !on); x.setAttribute("aria-pressed", String(!on)); });
  if (view.name === "home") refreshMine();
}

/* ---------- starting a test: pick a mode, load questions once, no double starts ---------- */
function modeHTML(name){
  var m = S.mode === "study" ? "study" : "exam";
  return '<fieldset class="mode-pick"><legend>How do you want to practise?</legend>' +
    '<label><input type="radio" name="' + name + '" value="exam"' + (m === "exam" ? " checked" : "") + '><span><b>Real exam mode</b><small>Timed test — see your score and answers at the end</small></span></label>' +
    '<label><input type="radio" name="' + name + '" value="study"' + (m === "study" ? " checked" : "") + '><span><b>Study mode</b><small>Show right answer after each question (helps you learn)</small></span></label></fieldset>';
}
function modeVal(name){ var r = document.querySelector('input[name="' + name + '"]:checked'); return r ? r.value : "exam"; }
function quickTest(b){
  if (starting) return;
  var code = b.getAttribute("data-test");
  if (BY[code] && BY[code].qmode === "free"){ startTest(code, { mode: "exam", btn: b }); return; }
  modal("How do you want to practise " + code + "?",
    '<p><b>Real exam mode</b><br>Timed test — see your score and answers at the end.</p><p><b>Study mode</b><br>Show right answer after each question (helps you learn).</p>', [
    { label: "Cancel" },
    { label: "Study mode", fn: function(){ startTest(code, { mode: "study", btn: b }); } },
    { label: "Real exam mode", cls: "primary", fn: function(){ startTest(code, { mode: "exam", btn: b }); } }
  ]);
}
// o: { mode, btn, count (0 = all, missing = up to 50), minutes, kind }
function startTest(code, o){
  if (starting) return;
  starting = true;
  var btn = o.btn, label = btn ? btn.innerHTML : "";
  if (btn){ btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.textContent = "Loading questions…"; }
  announce("Loading questions…");
  loadCourse(code).then(function(c){
    starting = false;
    var total = c.mcq.length + c.fib.length;
    if (!total) throw new Error("empty");
    var n = o.count == null ? Math.min(50, total) : o.count;
    if (o.sel && !o.count) n = 0;
    var mins = o.minutes || Math.max(5, Math.round((n || total) * 0.75));
    startExam([code], n, mins, o.kind || "mix", o.mode, o.sel);
  }).catch(function(e){
    starting = false;
    if (btn && document.contains(btn)){ btn.disabled = false; btn.removeAttribute("aria-busy"); btn.innerHTML = label; }
    showGate(e, code, function(){ startTest(code, o); });
  });
}

// Review saved mistakes from every course: due ones, or all of them.
function startBankTest(btn, all){
  if (starting) return;
  var keys = all ? bankKeys() : bankDue(); if (!keys.length) return;
  var codes = []; keys.forEach(function(k){ var c = k.split("|")[0]; if (codes.indexOf(c) < 0) codes.push(c); });
  starting = true;
  var label = btn ? btn.innerHTML : "";
  if (btn){ btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.textContent = "Loading questions…"; }
  announce("Loading questions…");
  var errs = [];
  Promise.all(codes.map(function(c){ return loadCourse(c).then(function(x){ return x; }, function(e){ errs.push([e, c]); return null; }); })).then(function(cs){
    starting = false;
    var ok = codes.filter(function(c, i){ return !!cs[i]; }), live = {};
    ok.forEach(function(code){
      var c = BY[code];
      c.mcq.forEach(function(m){ live[qKey(code, "mcq", m[1])] = 1; });
      c.fib.forEach(function(f){ live[qKey(code, "fib", f[1])] = 1; });
      // Forget saved questions that were removed from a course (only the full bank can tell).
      if (c.qmode === "full") bankKeys(code).forEach(function(k){ if (!live[k]) delete S.bank[k]; });
    });
    save();
    keys = keys.filter(function(k){ return S.bank[k] && live[k]; });
    if (!keys.length){
      if (btn && document.contains(btn)){ btn.disabled = false; btn.removeAttribute("aria-busy"); btn.innerHTML = label; }
      var ge = errs.filter(function(x){ return x[0] && /sign_in|pay|off/.test(x[0].gate); })[0];
      if (ge) return showGate(ge[0], ge[1], function(){ startBankTest(null, all); });
      var fr = ok.filter(function(c){ return BY[c].qmode === "free"; })[0];
      if (fr) return showGate(gateErr("pay"), fr, null);
      modal("Nothing to review", ok.length < codes.length ? "Could not load the questions. Check your connection and try again." : "Those questions are no longer on the site, so they were removed from your mistake bank.", [{ label: "OK", cls: "primary" }]);
      if (view.name === "home") refreshBank();
      return;
    }
    var n = Math.min(keys.length, 50);
    startExam(ok.filter(function(c){ return keys.some(function(k){ return k.indexOf(c + "|") === 0; }); }), n, Math.max(5, Math.round(n * 0.75)), "bank", "study", keys);
  });
}
function bankHTML(){
  var all = bankKeys(); if (!all.length) return "";
  var due = bankDue(), h = '<div class="card bank-card"><h2 class="h-sm">Mistake bank</h2>';
  h += '<p class="bank-n"><b>' + due.length + '</b> due today · ' + plural(all.length, "question", "questions") + ' saved</p>';
  h += '<p class="muted small-t">Questions you got wrong or marked <b>Not sure</b> come back here. Get one right ' + BANK_OUT + ' times in a row (spread over days) and it leaves the bank.</p><div class="row">';
  if (due.length) h += '<button class="btn primary" id="bankGo">Review ' + plural(Math.min(due.length, 50), "question", "questions") + ' now</button>';
  else {
    var next = Math.min.apply(null, all.map(function(k){ return S.bank[k].due; }));
    h += '<p class="muted small-t bank-next">All done for today. Next review: <b>' + fmtDate(next) + '</b>.</p>';
  }
  if (all.length > due.length) h += '<button class="btn" id="bankAll">Practise all ' + all.length + ' anyway</button>';
  return h + '</div></div>';
}
function fcDueHTML(){
  var due = fcDue(); if (!due.length) return "";
  var by = {}; due.forEach(function(k){ var c = k.split("|")[0]; by[c] = (by[c] || 0) + 1; });
  return '<div class="card bank-card fc-due"><h2 class="h-sm">Flashcards</h2><p class="bank-n"><b>' + due.length + '</b> ' + (due.length === 1 ? "flashcard" : "flashcards") + ' due today</p><p class="muted small-t">Cards come back just before you would forget them. Study them all mixed together, or one course at a time:</p><div class="row"><a class="btn primary" id="fcMix" href="#/cards">Study all ' + due.length + ' now</a>' + Object.keys(by).sort().map(function(c){ return '<a class="btn" data-fcgo="' + esc(c) + '" href="#/course/' + esc(c) + '/cards">' + esc(c) + ' · ' + by[c] + '</a>'; }).join("") + '</div></div>';
}
function refreshBank(){
  var el = $("#bankSec"); if (!el) return;
  el.innerHTML = bankHTML() + fcDueHTML();
  if ($("#bankGo")) $("#bankGo").onclick = function(){ startBankTest(this, false); };
  if ($("#bankAll")) $("#bankAll").onclick = function(){ startBankTest(this, true); };
}

/* ===== HOME ===== */
function homeHTML(){
  // First thing on the page: a free exam. Type a code (or tap a common course) and the timed test starts.
  var h = '<div class="card welcome free-exam"><span class="fx-pill">Free exam</span><h1>Take a free practice exam</h1><p>Timed like the real NOUN CBT, with your score and the right answers at the end. Your first test on every course is free.</p>';
  h += '<form id="fxForm" class="fx-form" novalidate><label class="f big-search"><span>Your course code</span><input type="search" id="gQ" autocomplete="off" autocapitalize="characters" enterkeyhint="go" placeholder="e.g. GST101"></label><button class="btn primary fx-go" id="fxGo" type="submit">Start free exam</button></form>';
  h += '<div class="common"><span class="muted">Or start one every student takes:</span>' + COMMON.map(function(k){ return '<button class="chip-btn" data-fx="' + k + '">' + k + '</button>'; }).join("") + '</div>';
  if (PAY_API && fbOn) h += '<p class="muted small-t fx-note">You sign in with Google (free) before the test, so your free test is kept on your account. Notes and flashcards need no sign-in.</p>';
  h += '</div><p id="gStatus" class="sr-only" aria-live="polite"></p><div id="gOut" class="g-out"></div>';
  h += '<section id="bankSec"></section>';
  h += '<section id="mineSec">' + mineHTML() + '</section>';
  if (S.attempts.length) h += '<section><h2>My recent tests</h2>' + historyHTML(S.attempts.slice(-8).reverse()) + '</section>';
  h += '<section><details class="card small faq"><summary aria-expanded="false"><h2>Questions people ask</h2></summary>';
  h += '<p class="muted"><b>Do I need to log in?</b> ' + (PAY_API && fbOn ? 'Not for notes, flashcards or course material. Practice tests need a free Google sign-in, so your free test and any Premium stay on your account. Your answers and scores are kept on this phone.' : 'No. Your answers and scores are kept on this phone only. Nothing you type leaves your phone.') + '</p>';
  if (fbOn && FIREBASE_CONFIG.measurementId) h += '<p class="muted"><b>Do you track me?</b> We count visits and which pages are used with Google Analytics, so we know what to improve. No ads, and no ad tracking. Your answers and scores are never sent.</p>';
  h += '<p class="muted"><b>What is the difference between the two modes?</b> Real exam mode is timed and shows your score and answers at the end, like the real exam. Study mode shows the right answer after each question so you learn as you go.</p>';
  h += '<p class="muted"><b>Where do the questions come from?</b> From the course material for each course, plus real past questions where we have them. Always check with your own course material.</p>';
  h += '<p class="muted"><b>Can I use it without data?</b> After your first visit, pages you opened also work offline.</p>';
  h += '<p class="muted" style="margin-bottom:0"><b>Is this NOUN\'s website?</b> No. It is a free, unofficial study site made by students.</p></details></section>';
  if (PAY_API) h += '<section>' + proCardHTML() + '</section>';
  h += '<section><div class="card share-site"><h2 class="h-sm">Know someone writing NOUN exams?</h2><p class="muted">Send them the site. It is free for everyone.</p>' + waBtn("Practice tests for every NOUN course, first test free. Type your course code and start: " + SITE_URL, "Share on WhatsApp") + '</div></section>';
  return h;
}
function freeSize(){ var f = priceInfo && priceInfo.free; return f ? (Number(f.mcq) || 0) + (Number(f.fib) || 0) : 10; }
var PAY_WAYS = 'Pay in 30 seconds via Bank Transfer, OPay, PalmPay, USSD, or Card (Monnify).';
function proCardHTML(){
  return '<div class="card pro-card premium-cta"><span class="fx-pill">Pro</span><h2 class="h-sm">Study Desk Pro</h2><ul>' +
    '<li>Every practice question, not just the free sample</li><li>Full answers and explanations after each test</li><li>Study mode with the answer after each question</li></ul>' +
    '<p class="muted">One course ' + esc(priceText("course")) + ', the whole semester ' + esc(priceText("semester")) + ', or a 14-day exam sprint ' + esc(priceText("sprint")) + '. Notes and flashcards stay free.</p>' +
    '<a class="btn primary" href="#/premium">See Pro</a><p class="muted small-t pay-ways">' + esc(PAY_WAYS) + '</p></div>';
}
function freeProHTML(){
  var y = '<span class="y" aria-label="Yes">✓</span>', n = '<span class="n" aria-label="No">–</span>';
  var rows = [['Notes, flashcards, course PDFs', y, y], ['Timed practice test per course', freeSize() + ' questions', 'Full bank'], ['Your score', y, y], ['Right answers + explanations', '3 samples', 'All'], ['Study mode (answer after each question)', n, y], ['Retake as often as you like', n, y]];
  return '<section class="card pm-fvp"><h2 class="h-sm">Free vs Pro</h2><table class="fvp"><thead><tr><th scope="col">What you get</th><th scope="col">Free</th><th scope="col" class="pro">Pro</th></tr></thead><tbody>' +
    rows.map(function(r){ return '<tr><th scope="row">' + esc(r[0]) + '</th><td>' + r[1] + '</td><td>' + r[2] + '</td></tr>'; }).join('') + '</tbody></table></section>';
}
// Home hero: start the timed free exam for a typed or tapped code; otherwise show matching courses.
function freeExam(raw, btn){
  var code = String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  var gq = $("#gQ");
  if (!code){ toast("Type your course code first, for example GST101"); if (gq) gq.focus(); return; }
  if (gq && gq.value !== code) gq.value = code;
  loadAll().then(function(){
    if (view.name !== "home") return;
    if (hasTest(code)) return startTest(code, { mode: "exam", btn: btn });
    guestFill();
    var known = window.LIB && window.LIB.by && window.LIB.by[code];
    toast(known ? "No practice test for " + code + " yet. See what we have below." : "Course " + code + " not found. Check the code and try again.");
    var o = $("#gOut"); if (o) o.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, function(){ toast("Could not load the course list. Check your connection and try again."); });
}
function mineHTML(){
  if (!S.mine.length) return '<p class="muted tip">Tip: tap <b>☆ Save</b> on a course and it stays on this page next time you visit.</p>';
  if (!window.LIB || !window.LIB.by || !QB) return '<h2>My courses</h2>' + loadingHTML("Loading your courses…");
  return '<h2>My courses</h2><div class="grid g-courses">' + S.mine.map(function(m){ return courseCard(m[0], m[1], { mine: true }); }).join("") + '</div>';
}
function refreshMine(){ var el = $("#mineSec"); if (el) el.innerHTML = mineHTML(); }
function waBtn(text, label){ return '<a class="btn wa" href="https://wa.me/?text=' + encodeURIComponent(text) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + '</a>'; }
// Search: exact code first, then codes that start with it, then courses with a test.
function searchCourses(raw, list){
  var q = norm(raw), qc = q.toUpperCase().replace(/\s+/g, "");
  if (!q) return list;
  var hit = list.filter(function(r){ return r[0].indexOf(qc) >= 0 || r[1].toLowerCase().indexOf(q) >= 0; });
  return hit.sort(function(a, b){
    return (b[0] === qc) - (a[0] === qc) || (b[0].indexOf(qc) === 0) - (a[0].indexOf(qc) === 0) || hasTest(b[0]) - hasTest(a[0]);
  });
}
function guestFill(){
  var out = $("#gOut"), inp = $("#gQ"), st = $("#gStatus"); if (!out || !inp) return;
  var raw = inp.value;
  if (!norm(raw)){ out.innerHTML = ""; st.textContent = ""; return; }
  if (!window.LIB || !window.LIB.by || !QB){ out.innerHTML = loadingHTML("Loading the course list…"); return; }
  var list = searchCourses(raw, window.LIB.c);
  if (!list.length){
    st.textContent = "No course found";
    out.innerHTML = '<div class="empty-res"><p>No course matches “' + esc(raw.trim()) + '”. Check the code on your course form, for example GST101.</p><a class="btn" href="#/library">All courses</a></div>';
    return;
  }
  st.textContent = plural(list.length, "course", "courses") + " found";
  var more = list.length - 6;
  out.innerHTML = '<h2 class="sr-only">Search results</h2><div class="grid g-courses">' + list.slice(0, 6).map(function(r){ return courseCard(r[0], r[1]); }).join("") + '</div>' +
    (more > 0 ? '<p class="muted more-res">' + more + ' more course' + (more === 1 ? " matches" : "s match") + '. Type more of the course code or title to narrow it down.</p>' : "");
}
function historyHTML(list){
  if (!list.length) return '<div class="card empty">No tests yet.</div>';
  return '<div class="card scroll-x"><table><thead><tr><th>Date</th><th>Course</th><th>Score</th><th>Grade</th></tr></thead><tbody>' + list.map(function(a){
    var g = grade(a.pct);
    return '<tr><td>' + fmtDate(a.date) + '</td><td class="mono">' + (a.codes.length > 1 ? "Mixed (" + a.codes.length + ")" : esc(a.codes[0])) + '</td><td class="mono">' + a.correct + '/' + a.total + ' · ' + a.pct + '%</td><td class="mono" style="color:' + (g === "F" ? "var(--bad)" : "var(--good)") + '">' + g + '</td></tr>';
  }).join("") + '</tbody></table></div>';
}

/* ===== COURSE ===== */
function courseHTML(){
  var c = BY[view.code], tab = view.tab || defaultTab(c.code);
  if (tab === "guide" && !GUIDES[c.code]) tab = view.tab = "notes";
  var h = '<a class="btn small back-home" href="#/">← Home</a>';
  h += '<div class="page-head"><div class="row"><span class="mono code-l">' + esc(c.code) + '</span>' + (c.units ? '<span class="tag">' + plural(c.units, "unit", "units") + '</span>' : "") + (c.cat === "E" ? '<span class="tag e">Elective</span>' : "") + '</div><h1>' + esc(c.title) + '</h1></div>';
  h += '<div class="tabs" role="tablist" aria-label="' + esc(c.code) + ' sections">';
  [["guide", "Study guide"], ["notes", "Summary"], ["cards", "Flashcards"], ["practice", c.code === "IFT299" ? "Quiz" : "Practice test"]].filter(function(t){ return t[0] !== "guide" || GUIDES[c.code]; }).forEach(function(t){
    h += '<button role="tab" id="tab-' + t[0] + '" aria-controls="panel" aria-selected="' + (tab === t[0]) + '" tabindex="' + (tab === t[0] ? 0 : -1) + '" data-ctab="' + t[0] + '" class="' + (tab === t[0] ? "on" : "") + '">' + t[1] + '</button>';
  });
  h += '</div>';
  if (c.note) h += '<div class="notice">' + esc(c.note) + '</div>';
  h += '<div id="matBar"></div><div id="panel" role="tabpanel" aria-labelledby="tab-' + tab + '">';
  if (tab === "guide") h += guideHTML(c);
  else if (tab === "notes") h += notesHTML(c);
  else if (tab === "cards") h += cardsHTML(c);
  else h += practiceHTML(c);
  return h + '</div>';
}
function fillMat(){
  var el = $("#matBar"); if (!el || view.name !== "course") return;
  var code = view.code, m = materialFor(code), pq = pqFiles(code);
  if (!m){
    el.innerHTML = '<div class="notice">' + (code === "IFT299" ? "SIWES is industrial training, so there is no course material to read." : "No course material for " + esc(code) + " is online yet. Check your student portal.") + '</div>';
    return;
  }
  el.innerHTML = '<div class="card read-bar"><div><b>Course material</b><div class="muted small-t">' +
    (m.same ? "The official material for this course." : "No " + esc(code) + " material is online yet. Read the older course " + esc(m.code) + " · " + esc(m.title) + ", which covers the same topics.") +
    '</div></div><div class="row"><a class="btn small primary" href="#/read/' + esc(code) + '">Read material</a>' +
    (pq ? '<a class="btn small" href="#/library/' + esc(pq.code) + '">Past questions</a>' : "") + '</div></div>';
}

/* ---------- study guide: long-form notes in a small markdown subset ----------
   # / ## / ### headings, - and 1. lists, | tables |, ~~~ code ~~~, > tip, **bold**, *italic* */
function mdInline(t){
  return esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\*(\S(?:.*?\S)?)\*/g, "<i>$1</i>");
}
function md(src){
  var L = src.replace(/\r/g, "").split("\n"), out = [], i = 0, toc = [];
  while (i < L.length){
    var l = L[i], m;
    if (!l.trim()){ i++; continue; }
    if (/^~~~/.test(l)){ var code = []; i++; while (i < L.length && !/^~~~/.test(L[i])) code.push(L[i++]); i++; out.push('<pre class="g-code">' + esc(code.join("\n")) + '</pre>'); continue; }
    if ((m = /^(#{1,3}) (.*)/.exec(l))){
      var lv = m[1].length + 1, id = "g" + out.length;
      if (m[1].length <= 2) toc.push([id, m[2]]);
      out.push('<h' + lv + ' id="' + id + '">' + mdInline(m[2]) + '</h' + lv + '>'); i++; continue;
    }
    if (/^> /.test(l)){ var q = []; while (i < L.length && /^> /.test(L[i])) q.push(L[i++].slice(2)); out.push('<div class="g-tip">' + mdInline(q.join(" ")) + '</div>'); continue; }
    if (/^\|/.test(l)){
      var rows = []; while (i < L.length && /^\|/.test(L[i])) rows.push(L[i++]);
      rows = rows.filter(function(r){ return !/^\|[\s:|-]+\|$/.test(r); }).map(function(r){ return r.replace(/^\||\|$/g, "").split("|").map(function(x){ return mdInline(x.trim()); }); });
      out.push('<div class="scroll-x"><table class="g-table"><thead><tr><th>' + rows[0].join("</th><th>") + '</th></tr></thead><tbody>' + rows.slice(1).map(function(r){ return '<tr><td>' + r.join("</td><td>") + '</td></tr>'; }).join("") + '</tbody></table></div>');
      continue;
    }
    if (/^(- |\d+\. )/.test(l)){
      var ol = /^\d/.test(l), items = [];
      while (i < L.length && /^(- |\d+\. |  )/.test(L[i])){
        if (/^  /.test(L[i]) && items.length) items[items.length - 1] += " " + L[i].trim(); else items.push(L[i].replace(/^(- |\d+\. )/, ""));
        i++;
      }
      out.push((ol ? "<ol>" : "<ul>") + items.map(function(x){ return "<li>" + mdInline(x) + "</li>"; }).join("") + (ol ? "</ol>" : "</ul>")); continue;
    }
    var para = []; while (i < L.length && L[i].trim() && !/^(#|> |\||- |\d+\. |~~~)/.test(L[i])) para.push(L[i++]);
    out.push("<p>" + mdInline(para.join(" ")) + "</p>");
  }
  return { html: out.join(""), toc: toc };
}
function nextBtns(){ return '<div class="row next-btns"><button class="btn" data-ctab="cards">Flashcards</button><button class="btn primary" data-ctab="practice">Start practice test</button></div>'; }
function guideHTML(c){
  var g = md(GUIDES[c.code]);
  return '<div class="guide-wrap"><nav class="g-toc card" aria-label="Contents"><b>Contents</b><ol>' + g.toc.map(function(x){ return '<li><a href="#' + x[0] + '" data-goto="' + x[0] + '">' + mdInline(x[1]) + '</a></li>'; }).join("") + '</ol></nav><article class="guide card">' + g.html + nextBtns() + '</article></div>';
}
function paras(s){
  return s.split("\n").map(function(l){ return l.trim(); }).filter(Boolean).map(function(l){
    return l.charAt(0) === "•" ? '<li>' + esc(l.slice(1).trim()) + '</li>' : '<p>' + esc(l) + '</p>';
  }).join("").replace(/(<li>[\s\S]*?<\/li>)(?!<li>)/g, "$1</ul>").replace(/(^|<\/p>|<\/ul>)<li>/g, "$1<ul><li>");
}
function officialHTML(c){
  var parts = OFFICIAL[c.code];
  if (!parts) return "";
  return parts.map(function(p){
    var exact = p.src.indexOf(c.code) === 0;
    var h = '<div class="card off-src"><div class="qnum">From the course text</div><h3>' + esc(p.src) + '</h3><p class="muted small-t">' +
      (exact ? 'Unit summaries and conclusions copied word for word from the official course material.' :
        'The new ' + esc(c.code) + ' text is not online yet, so this is the older text that covered the same topics. Wording is official; check unit order against your own course outline.') + '</p></div>';
    var n = 0;
    return h + p.units.map(function(u){
      var over = u.t === "Course overview";
      if (!over) n++;
      var b = '<details class="card off-unit"' + (over ? ' open' : '') + '><summary><span class="qnum">' + (over ? "Overview" : "Unit " + n) + '</span> <b>' + esc(over ? "What the course covers" : u.t) + '</b></summary>';
      if (u.s) b += '<h4>Summary</h4>' + paras(u.s);
      if (u.c) b += '<h4>Conclusion</h4>' + paras(u.c);
      if (u.d && u.d.length) b += '<h4>Key definitions</h4><ul class="defs">' + u.d.map(function(d){ return '<li>' + esc(d.replace(/\n•\s*/g, " ")) + '</li>'; }).join("") + '</ul>';
      return b + '</details>';
    }).join("");
  }).join("");
}
function notesHTML(c){
  var off = officialHTML(c), h = "";
  if (off) h += '<div class="row sec-head"><h2>From the course text</h2><button class="btn small" id="offAll">Open all units</button></div><div class="official">' + off + '</div>';
  h += '<h2 class="sec-h">Key points</h2><div class="notes grid">' + (SUMMARY[c.code] || c.modules).map(function(m, i){
    return '<div class="card mod" id="mod-' + i + '"><div class="qnum">Module ' + (i + 1) + '</div><h3>' + esc(m[0]) + '</h3><ul>' + m[1].map(function(p){ return '<li>' + esc(p) + '</li>'; }).join("") + '</ul></div>';
  }).join("") + '</div>' + nextBtns();
  return h;
}
function initFc(c, deck, topic, only){
  if (!c.mix) fcMigrate(c);
  var d = deckOf(c), cm = cardMods(c), end = dayEnd(), due = [], fresh = [], all = [];
  d.forEach(function(cd, i){
    if (only ? only.indexOf(i) < 0 : topic !== "all" && String(cm[i]) !== String(topic)) return;
    var e = S.fc[fcKey(c, cd)];
    all.push(i);
    if (!e) fresh.push(i); else if (e.due <= end) due.push(i);
  });
  var q;
  if (only || deck === "all" || c.mix) q = shuffle(c.mix && !only ? due.concat(fresh) : all);
  else {
    due.sort(function(a, b){ return S.fc[fcKey(c, d[a])].due - S.fc[fcKey(c, d[b])].due; });
    q = due.concat(fresh.slice(0, FC_NEW));
  }
  fc = { code: c.code, deck: only ? "all" : deck, topic: only ? "all" : topic, q: q, flip: false, again: {}, hard: {}, got: {}, hist: [], pool: all.length, ans: null, opts: null };
}
function cardsHTML(c){
  if (!fc || fc.code !== c.code) initFc(c, "due", "all");
  var d = deckOf(c), cm = cardMods(c), mods = c.modules || [], end = dayEnd();
  if (!d.length && c.mix) return '<div class="card empty fc-empty"><h3>All caught up</h3><p>No cards are due right now. Open a course to study more.</p><a class="btn primary" href="#/">Back home</a></div>';
  if (!d.length) return '<div class="card empty fc-empty"><h3>No flashcards yet</h3><p>This course has no flashcards. Wrong answers from your practice tests can be saved as cards from the result page.</p></div>';
  var keys = d.map(function(cd){ return fcKey(c, cd); });
  var known = keys.filter(function(k){ return S.fc[k] && S.fc[k].s >= 1; }).length;
  var dueN = keys.filter(function(k){ return S.fc[k] && S.fc[k].due <= end; }).length;
  var h = '<h2 class="sr-only">Flashcards</h2><div class="fc-head"><p class="fc-stats">Known <b>' + known + '</b> of ' + d.length + ' · <b>' + dueN + '</b> due today</p><div class="row fc-ctl">';
  h += '<label class="f fc-sel">Mode<select id="fcMode">' + FC_MODES.map(function(m){ return '<option value="' + m[0] + '"' + ((S.fcMode || "flip") === m[0] ? " selected" : "") + '>' + m[1] + '</option>'; }).join("") + '</select></label>';
  if (!c.mix) h += '<label class="f fc-sel">Topic<select id="fcTopic"><option value="all">All topics</option>' + mods.map(function(m, i){
    var n = cm.filter(function(x){ return x === i; }).length;
    return n ? '<option value="' + i + '"' + (String(fc.topic) === String(i) ? " selected" : "") + '>' + esc(m[0]) + ' (' + n + ')</option>' : "";
  }).join("") + '</select></label>';
  if (!c.mix) h += '<label class="f fc-sel">Cards<select id="fcDeck"><option value="due">Due and new</option><option value="all"' + (fc.deck === "all" ? " selected" : "") + '>All cards</option></select></label>';
  h += '<div class="row fc-tools"><button class="btn small" id="fcShuffle">Shuffle</button>' + (c.mix ? "" : '<button class="btn small" id="fcReset">Reset progress</button>') + '</div></div></div>';
  var undo = '<button class="btn" id="fcUndo" aria-label="Undo last card"' + (fc.hist.length ? "" : " disabled") + '>Undo</button>';
  if (!fc.q.length){
    var nGot = Object.keys(fc.got).length, nHard = Object.keys(fc.hard).length, nAgain = Object.keys(fc.again).length;
    if (!nGot && !nHard && !nAgain){
      var nx = keys.filter(function(k){ return S.fc[k] && S.fc[k].due > end; }).map(function(k){ return S.fc[k].due; });
      if (c.mix) return h + '<div class="card empty fc-empty"><h3>All caught up</h3><p>No cards are due right now. Open a course to study more.</p><a class="btn primary" href="#/">Back home</a></div>';
      return h + '<div class="card empty fc-empty"><h3>' + (fc.pool ? "All caught up" : "No cards here") + '</h3><p>' + (fc.pool ? "No cards are due right now." + (nx.length ? " Next review: <b>" + fmtDate(Math.min.apply(null, nx)) + "</b>." : "") : "No flashcards match this topic.") + '</p><button class="btn primary" id="fcMore">Study all cards</button></div>';
    }
    var redo = nHard + nAgain;
    h += '<div class="card empty fc-sum"><h3>Round done</h3><p><b>' + nGot + '</b> got it first time · <b>' + nHard + '</b> hard · <b>' + nAgain + '</b> needed again</p>';
    h += '<p class="muted small-t">Hard cards come back tomorrow. Cards you got right come back in a few days.</p><div class="row fc-sum-acts">' + undo;
    if (redo) h += '<button class="btn primary" id="fcRedo">Go over the ' + redo + ' again</button>';
    return h + (c.mix ? '<a class="btn' + (redo ? "" : " primary") + '" href="#/">Back home</a>' : '<button class="btn' + (redo ? "" : " primary") + '" id="fcMore">Study all cards</button>') + '</div></div>';
  }
  var i = fc.q[0], cd = d[i], mi = cm[i], mine = fcMine(c, i, cd), qa = fcQA(c, d, i), want = S.fcMode || "flip", mode = want, why = "";
  if (mode === "type" && qa.a.length > 40){ mode = "rev"; why = "This answer is too long to type, so flip this one."; }
  if (mode === "pick"){ if (!fc.opts) fc.opts = fcOpts(c, d, i) || []; if (fc.opts.length < 4){ mode = "rev"; why = "Not enough similar cards to choose from, so flip this one."; } }
  var tag = c.mix ? '<span class="tag">' + esc(cd[2]) + '</span>' : mi >= 0 && mods[mi] ? '<span class="tag">' + esc(mods[mi][0]) + '</span>' : "";
  h += '<div class="fc-stage"><div class="row fc-meta"><span class="fc-left">' + fc.q.length + ' left</span>' + tag + (mine ? '<span class="tag uns">Your card</span>' : "") + '</div>';
  var R = function(r, cls, label, rec){ return '<button class="btn' + cls + '" id="fcR' + r + '"' + (rec ? " data-rec" : "") + '>' + label + '</button>'; };
  if (mode === "flip" || mode === "rev"){
    var rev = mode === "rev" && qa.termQ, front = rev ? qa.p : cd[0], back = rev ? qa.a : cd[1], long = String(front).length > 70;
    h += '<div class="fc-swipe" id="fcSwipe"><div class="fc ' + (fc.flip ? "flip" : "") + '" id="fcCard" tabindex="0" role="button" aria-label="Flip card"><div class="face"><div class="term' + (rev ? " dq" : long ? " long" : "") + '">' + esc(front) + '</div><div class="hint">Tap to see the answer</div></div><div class="face back"><div class="' + (rev ? "term" : "def") + '">' + esc(back) + '</div>' + (long || rev ? "" : '<div class="hint">' + esc(cd[0]) + '</div>') + '</div></div></div>';
    if (why) h += '<p class="muted small-t fc-why">' + why + '</p>';
    h += '<div class="row fc-actions">' + undo + R(1, " danger", "Again") + R(2, "", "Hard") + R(3, " primary", "Got it") + '</div>';
    h += '<p class="muted small-t fc-explain"><b>Again</b>: see it again in this round · <b>Hard</b>: tomorrow · <b>Got it</b>: in a few days<span class="sw-hint"><br>Swipe to see the answer, then right if you knew it, left to see it again</span></p>';
    h += '<p class="keys-hint"><span class="kbd">Space</span> flip · <span class="kbd">1</span> again · <span class="kbd">2</span> hard · <span class="kbd">3</span> got it · <span class="kbd">U</span> undo</p>';
  } else {
    var A = fc.ans, right = qa.termQ ? qa.a : cd[1];
    h += '<div class="card fc-q"><div class="fc-prompt' + (qa.p.length > 140 ? " long" : "") + '">' + esc(qa.p) + '</div>';
    if (mode === "type"){
      h += '<form class="row fc-type" id="fcForm" autocomplete="off"><input id="fcIn" type="text" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-label="Your answer" placeholder="Type the answer"' + (A ? ' disabled value="' + esc(A.v) + '"' : "") + '><button class="btn primary" id="fcCheck"' + (A ? " disabled" : "") + '>Check</button></form>';
    } else {
      h += '<div class="fc-opts">' + fc.opts.map(function(o, k){
        var cls = A ? (fcNorm(o) === fcNorm(qa.a) ? " right" : k === A.v ? " wrong" : " dim") : "";
        return '<button class="opt' + cls + '" data-fco="' + k + '"' + (A ? ' aria-disabled="true" disabled' : "") + '><span class="k">' + "ABCD".charAt(k) + '</span><span class="o-t">' + esc(o) + '</span></button>';
      }).join("") + '</div>';
    }
    if (A) h += '<div class="fc-res ' + (A.ok ? "ok" : "bad") + '" role="status"><b>' + (A.ok ? "Correct" : A.v === "" || A.v === -1 ? "Answer" : "Not quite") + '</b>' + (A.ok && mode === "pick" ? "" : '<div class="fc-ans">' + esc(right) + '</div>') + '</div>';
    h += '</div>';
    if (A){
      h += '<div class="row fc-actions">' + undo + R(1, " danger", "Again", !A.ok) + R(2, "", "Hard") + R(3, A.ok ? " primary" : "", "Got it", A.ok) + '</div>';
      h += '<p class="muted small-t fc-explain">' + (A.ok ? "Right. Tap <b>Got it</b>, or <b>Hard</b> if you had to think a lot." : "Tap <b>Again</b> to see it later in this round.") + '</p>';
      h += '<p class="keys-hint"><span class="kbd">Enter</span> ' + (A.ok ? "got it" : "again") + ' · <span class="kbd">1</span> again · <span class="kbd">2</span> hard · <span class="kbd">3</span> got it · <span class="kbd">U</span> undo</p>';
    } else {
      h += '<div class="row fc-actions">' + undo + '<button class="btn" id="fcShow">Show answer</button></div>';
      h += '<p class="keys-hint">' + (mode === "type" ? '<span class="kbd">Enter</span> check' : '<span class="kbd">1</span>–<span class="kbd">4</span> or <span class="kbd">A</span>–<span class="kbd">D</span> pick') + ' · <span class="kbd">U</span> undo</p>';
    }
  }
  if (mine && !c.mix) h += '<p class="fc-del"><button class="btn small" id="fcDel">Delete this card</button></p>';
  return h + '</div>';
}
function mixHTML(){
  return '<a class="btn small back-home" href="#/">← Home</a><div class="page-head"><h1>Due flashcards</h1><p class="muted">Cards due today from all your courses, mixed together.</p>' + (MIXC.miss ? '<p class="muted small-t">' + MIXC.miss + ' due card' + (MIXC.miss > 1 ? "s" : "") + ' could not be loaded. Check your connection, or open that course to study them.</p>' : "") + '</div>' + cardsHTML(MIXC);
}
function weakCount(c, mods){
  var w = {}; mods.forEach(function(m){ w[m] = 1; });
  return c.mcq.filter(function(m){ return w[c.code + "|" + m[0]]; }).length + c.fib.filter(function(f){ return w[c.code + "|" + f[0]]; }).length;
}
function kindCount(c, k){
  if (k === "pq") return pqCount(c);
  if (k === "orig") return c.mcq.length + c.fib.length - pqCount(c);
  if (k === "mcq") return c.mcq.length;
  if (k === "fib") return c.fib.length;
  if (k === "bank") return bankKeys(c.code).length;
  if (k === "weak") return weakCount(c, weakMods(c.code));
  return c.mcq.length + c.fib.length;
}
function lockedPracticeHTML(c){
  var n = testSize(c.code), u = window.SDFB && window.SDFB.user;
  var h = '<div class="card q-lock"><span class="pm-badge">' + PI.lock + ' ' + plural(n, "practice question", "practice questions") + '</span><h2>Practise ' + esc(c.code) + ' like the real exam</h2>';
  if (!PAY_API || !fbOn) return h + '<p class="muted">Practice tests are being set up. Notes and flashcards are free to use now.</p></div>';
  h += u
    ? '<p class="muted">Your first ' + esc(c.code) + ' test is free: 10 questions (8 multiple-choice + 2 fill-in), marked once, open for 3 hours. After that, unlock all ' + n + ' questions for ' + naira(planPrice("course") || 500) + '.</p>'
    : '<p class="muted">Sign in with Google to practise. Your <b>first test on each course is free</b>. What you buy stays on your Google account.</p>';
  h += '<div class="row"><button class="btn primary" id="qLoad" type="button">' + (u ? "Load my questions" : GLOGO + " <span>Sign in with Google</span>") + '</button>' +
    '<a class="btn" href="#/premium" data-buy="' + esc(c.code) + '">' + (payOff() ? 'Full bank ' + naira(planPrice("course") || 500) + ' · payments open soon' : 'Unlock all for ' + naira(planPrice("course") || 500)) + '</a></div></div>';
  return h;
}
function practiceHTML(c){
  if (!qReady(c)) return lockedPracticeHTML(c);
  var n = c.mcq.length + c.fib.length, pq = pqCount(c), nb = bankKeys(c.code).length, wm = weakMods(c.code), nw = wm.length ? weakCount(c, wm) : 0;
  var h = '<div class="grid g-2"><div class="card"><h2>Start a practice test</h2><p class="muted small-t">' + plural(c.mcq.length, "multiple-choice", "multiple-choice") + ' and ' + c.fib.length + ' fill-in-the-gap questions' + (pq ? ', including <b>' + pq + ' real past questions</b>' : "") + '.</p>';
  if (c.qmode === "free") h += '<p class="notice small-t">Free test: ' + n + ' of ' + c.qtotal + ' questions, marked once at the end, open until ' + esc(new Date(c.freeEnds).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) + '. <a href="#/premium" data-buy="' + esc(c.code) + '">' + (payOff() ? 'Full ' + c.qtotal + ' soon' : 'Unlock all ' + c.qtotal) + '</a></p>';
  h += modeHTML("pMode");
  h += '<div class="grid g-form">';
  h += '<label class="f">Questions<select id="pCount"><option value="10">10</option><option value="20">20</option>' + (n >= 50 ? '<option value="50" selected>50</option>' : "") + (n >= 100 ? '<option value="100">100</option>' : "") + '<option value="0"' + (n >= 50 ? "" : " selected") + '>All (' + n + ')</option></select></label>';
  h += '<label class="f">Minutes<input type="number" id="pMin" inputmode="numeric" min="1" max="180" value="' + Math.max(5, Math.round((n >= 50 ? 50 : n) * 0.75)) + '"></label>';
  h += '<label class="f span-2">Question type<select id="pKind"><option value="mix">Multiple choice + fill-in-the-gap</option><option value="mcq">Multiple choice only</option><option value="fib">Fill-in-the-gap only</option>' + (pq ? '<option value="pq">Past questions only (' + pq + ')</option><option value="orig">New practice questions only</option>' : "") + (nb ? '<option value="bank">My mistakes (' + nb + ')</option>' : "") + (nw ? '<option value="weak">My weak topics (' + plural(wm.length, "topic", "topics") + ', ' + nw + ' questions)</option>' : "") + '</select></label>';
  h += '</div><button class="btn primary block" id="pStart">Start practice test</button></div>';
  h += '<div class="card"><h2>Tips for the exam</h2><ul class="tips"><li>Answer every question. There is no penalty for a wrong answer.</li><li>Fill-in-the-gap is marked by computer, so spelling must be exact.</li><li>Flag hard questions and come back to them using the number grid.</li><li class="keys-hint">Keys: <span class="kbd">A</span>–<span class="kbd">D</span> pick an option, <span class="kbd">N</span>/<span class="kbd">P</span> or the arrow keys move between questions, <span class="kbd">F</span> flags.</li></ul></div></div>';
  var mine = S.attempts.filter(function(a){ return a.codes.length === 1 && a.codes[0] === c.code; }).slice(-8).reverse();
  h += '<section><h2>Your ' + esc(c.code) + ' tests</h2>' + historyHTML(mine) + '</section>';
  return h;
}

/* ===== EXAM ===== */
// sel: question keys (kind "bank") or "CODE|topic" strings (kind "weak").
function startExam(codes, count, minutes, kind, mode, sel){
  var items = [], want = {};
  (sel || []).forEach(function(k){ want[k] = 1; });
  codes.forEach(function(code){
    var c = BY[code];
    var keep = function(isPq, key, mod){ return kind === "bank" ? !!want[key] : kind === "weak" ? !!want[code + "|" + mod] : kind === "pq" ? isPq : kind === "orig" ? !isPq : true; };
    if (kind !== "fib") c.mcq.forEach(function(m){
      var key = qKey(code, "mcq", m[1]);
      if (!keep(!!m[5], key, m[0])) return;
      var order = shuffle(m[2].map(function(_, i){ return i; }));
      items.push({ t: "mcq", code: code, mod: m[0], q: m[1], opts: order.map(function(i){ return m[2][i]; }), ans: m[3] == null ? -1 : order.indexOf(m[3]), hide: m[3] == null, exp: m[4] || "", pq: !!m[5], key: key });
    });
    if (kind !== "mcq") c.fib.forEach(function(f){ var key = qKey(code, "fib", f[1]); if (keep(!!f[4], key, f[0])) items.push({ t: "fib", code: code, mod: f[0], q: f[1], acc: f[2] || [], hide: f[2] == null, exp: f[3] || "", pq: !!f[4], key: key }); });
  });
  if (!items.length){ modal("No questions", "There are no questions of that type for this course. Pick another question type.", [{ label: "OK" }]); return; }
  items = shuffle(items);
  if (kind === "bank") items.sort(function(a, b){ return (S.bank[a.key] ? S.bank[a.key].due : Infinity) - (S.bank[b.key] ? S.bank[b.key].due : Infinity); }); // most overdue first
  if (count && count < items.length) items = items.slice(0, count);
  items.sort(function(a, b){ return (a.t === "fib") - (b.t === "fib"); });
  minutes = Math.max(1, Math.min(180, +minutes || 30));
  mode = mode === "study" ? "study" : "exam";
  if (mode === "study" && items.some(function(it){ return it.hide; })){ mode = "exam"; toast("Free test runs in exam mode. You see answers at the end.", 3500); }
  S.mode = mode; save();
  var blank = function(v){ return items.map(function(){ return v; }); };
  X = { codes: codes, kind: kind, sel: sel || null, items: items, ans: blank(null), flag: blank(false), unsure: blank(false), locked: blank(false), strike: items.map(function(){ return []; }), time: blank(0), qAt: Date.now(), rid: String(Date.now()) + Math.random(), instant: mode === "study", cur: 0, minutes: minutes, start: Date.now(), endAt: Date.now() + minutes * 60000, done: false };
  // Ask the browser not to clear saved progress when the phone is low on space.
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function(){}); } catch(e){}
  clearRun(); // a new test replaces any unfinished one left in the save slot
  go({ name: "exam" });
  startTimer();
  saveRun();
}

/* ---------- an unfinished test survives a reload, a dead battery or a closed tab ---------- */
var RUN_KEY = "study-desk-run";
function logTime(){
  if (!X || X.done || !X.time) return;
  var now = Date.now(); X.time[X.cur] += Math.max(0, now - (X.qAt || now)); X.qAt = now;
}
function saveRun(){
  if (!X || X.done) return;
  logTime();
  try {
    var old = loadRun();
    if (old && old.x.rid && old.x.rid !== X.rid) return; // another tab's test owns the slot
    var run = { v: 1, at: Date.now(), left: Math.max(0, X.endAt - Date.now()), x: X };
    try { localStorage.setItem(RUN_KEY, JSON.stringify(run)); }
    catch(full){
      // Storage nearly full: try again without the long explanations (the review then shows none).
      run.x = {}; for (var f in X) run.x[f] = X[f];
      run.x.items = X.items.map(function(it){ var c = {}; for (var g in it) if (g !== "exp") c[g] = it[g]; return c; });
      localStorage.setItem(RUN_KEY, JSON.stringify(run));
    }
    X.saveWarned = false;
  } catch(e){
    clearRun(); // never leave an older copy that would resume with lost answers
    if (!X.saveWarned){ X.saveWarned = true; toast("Phone storage is full, so this test cannot be saved. Finish it in one go, or free some space.", 7000); }
  }
}
function clearRun(){ try { localStorage.removeItem(RUN_KEY); } catch(e){} }
function loadRun(){
  try { var r = JSON.parse(localStorage.getItem(RUN_KEY) || "null"); return r && r.v === 1 && r.x && r.x.items && r.x.items.length && !r.x.done ? r : null; } catch(e){ return null; }
}
function offerResume(){
  var r = loadRun(); if (!r) return;
  var x = r.x, n = x.items.length, done = x.ans.filter(function(a){ return a !== null && a !== ""; }).length, s = Math.ceil(r.left / 1000);
  var name = x.codes.length > 1 ? "mixed test (" + x.codes.length + " courses)" : x.codes[0] + " test";
  modal("Continue your unfinished test?", "Your " + esc(name) + " was not finished. You answered <b>" + done + " of " + n + "</b>" + (x.instant ? "." : ", with <b>" + Math.floor(s / 60) + "m " + (s % 60) + "s</b> left. The clock was paused while you were away."), [
    { label: "Discard it", cls: "danger", fn: clearRun },
    { label: "Continue test", cls: "primary", fn: function(){ resumeRun(r); } }
  ]);
}
function resumeRun(r){
  X = r.x;
  var n = X.items.length, fill = function(k, v){ if (!Array.isArray(X[k]) || X[k].length !== n) X[k] = X.items.map(function(){ return typeof v === "function" ? v() : v; }); };
  fill("unsure", false); fill("time", 0); fill("strike", function(){ return []; });
  X.cur = Math.min(Math.max(0, X.cur | 0), n - 1);
  var now = Date.now();
  if (r.at) X.start += Math.max(0, now - r.at); // time away is not "time used"
  if (!X.rid) X.rid = String(now) + Math.random();
  X.endAt = now + (X.instant ? Math.max(r.left, 60000) : r.left); X.qAt = now;
  go({ name: "exam" });
  if (!X.instant && r.left <= 0){ finishExam(true); return; }
  startTimer();
}
function examTitle(){ var c = BY[X.codes[0]]; if (X.kind === "bank") return "Mistake review" + (X.codes.length === 1 ? " · " + X.codes[0] : ""); if (X.kind === "weak") return X.codes[0] + " · Weak topics"; return X.codes.length > 1 ? "Mixed test · " + X.codes.length + " courses" : X.codes[0] + " · " + (c ? c.title : ""); }
function examHTML(){
  var it = X.items[X.cur], i = X.cur, n = X.items.length, answered = X.ans.filter(function(a){ return a !== null && a !== ""; }).length;
  var h = '<h1 class="sr-only">Practice test: ' + esc(examTitle()) + '</h1>';
  h += '<div class="exam-bar"><strong class="eb-title">' + esc(examTitle()) + '</strong><span class="tag eb-mode">' + (X.instant ? "Study mode" : "Real exam mode") + '</span><span class="spacer"></span>';
  h += '<span class="eb-count" aria-label="Answered"><span id="ansCount">' + answered + '</span>/' + n + '<span class="eb-lbl"> answered</span></span>';
  h += '<span class="timer" id="timer" role="timer" aria-label="Time left">--:--</span><button class="btn small" id="calcBtn" aria-expanded="false" aria-controls="calc" aria-label="Calculator"><span class="cb-l">Calculator</span><span class="cb-s" aria-hidden="true">Calc</span></button><button class="btn small primary" id="submitBtn">Finish</button><button class="btn small" id="quitBtn">Quit</button>';
  h += '<div class="bar"><i id="ansBar" style="width:' + pct(answered, n) + '%"></i></div></div>';
  h += '<div class="exam"><div class="card">';
  h += '<div class="row q-head"><h2 class="qnum">Question ' + (i + 1) + ' of ' + n + ' · ' + (it.t === "mcq" ? "Multiple choice" : "Fill in the gap") + (X.codes.length > 1 ? " · " + esc(it.code) : "") + (it.pq ? ' <span class="tag pq">Past question</span>' : "") + '</h2><div class="row q-marks"><button class="btn small" id="unsureBtn" aria-pressed="' + !!X.unsure[i] + '">' + (X.unsure[i] ? "✓ Not sure" : "Not sure") + '</button><button class="btn small" id="flagBtn" aria-pressed="' + X.flag[i] + '">' + (X.flag[i] ? "Unflag" : "Flag for review") + '</button></div></div>';
  h += '<div class="qtext">' + esc(it.q) + '</div>';
  var lock = X.instant && X.locked[i];
  if (it.t === "mcq"){
    h += '<div class="opts" role="group" aria-label="Options">' + it.opts.map(function(o, k){
      var cls = X.ans[i] === k ? "sel" : "", st = !lock && X.strike[i].indexOf(k) >= 0, L = "ABCD"[k];
      if (lock) cls = k === it.ans ? "right" : X.ans[i] === k ? "wrong" : "dim";
      if (st) cls += " struck";
      return '<div class="opt-row"><button class="opt ' + cls + '" data-opt="' + k + '" aria-pressed="' + (X.ans[i] === k) + '"' + (lock ? ' aria-disabled="true"' : "") + '><span class="k">' + L + '</span><span class="o-t">' + esc(o) + (st ? '<span class="sr-only"> (crossed out)</span>' : "") + '</span></button>' +
        (lock ? "" : '<button class="strike" data-strike="' + k + '" aria-pressed="' + st + '" aria-label="' + (st ? "Restore" : "Cross out") + ' option ' + L + '" title="' + (st ? "Restore" : "Cross out") + ' option ' + L + '">' + (st ? "↺" : "✕") + '</button>') + '</div>';
    }).join("") + '</div>';
  } else {
    h += '<div class="fib"><input type="text" id="fibIn" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Type your answer" value="' + esc(X.ans[i] || "") + '" aria-label="Your answer"' + (lock ? " readonly" : "") + '>' + (X.instant && !lock ? '<button class="btn primary" id="fibCheck">Check</button>' : "") + '</div><p class="muted small-t">Type one word or short phrase. Check your spelling.' + (X.instant && !lock ? " Press Enter to check." : "") + '</p>';
  }
  if (lock){
    var ok = it.t === "mcq" ? X.ans[i] === it.ans : fibCorrect(X.ans[i], it.acc);
    var right = it.t === "mcq" ? "ABCD"[it.ans] + ". " + it.opts[it.ans] : it.acc[0];
    h += '<div class="fb ' + (ok ? "ok" : "no") + '" role="status"><b>' + (ok ? "Correct" : "Wrong") + '</b>' + (ok ? "" : ' · Answer: ' + esc(right)) + (it.exp ? '<div class="fb-exp">' + esc(it.exp) + '</div>' : "") + '</div>';
  }
  h += '<div class="q-actions"><button class="btn" id="prevQ" ' + (i ? "" : "disabled") + '>← Previous</button><button class="btn ' + (i === n - 1 ? "primary" : "") + '" id="nextQ">' + (i === n - 1 ? "Finish" : "Next →") + '</button></div>';
  h += '</div><div class="card q-side"><h2 class="h-sm">Questions</h2><div class="nav-grid" id="navGrid">' + navButtons() + '</div>';
  h += '<div class="legend"><span><i style="background:var(--accent-soft);border-color:var(--accent)"></i>Answered</span><span><i></i>Not answered</span><span><i style="background:var(--warn);border-radius:50%;border:0"></i>Flagged</span><span><i class="lg-uns"></i>Not sure</span></div></div></div>';
  h += '<p class="keys-hint"><span class="kbd">A</span>–<span class="kbd">D</span> answer · <span class="kbd">Shift</span>+<span class="kbd">A</span>–<span class="kbd">D</span> cross out · <span class="kbd">N</span> <span class="kbd">P</span> or <span class="kbd">←</span> <span class="kbd">→</span> move · <span class="kbd">R</span> clear answer · <span class="kbd">F</span> flag · <span class="kbd">U</span> not sure · <span class="kbd">S</span> finish</p>';
  return h;
}
function navButtons(){
  return X.items.map(function(_, k){
    var cls = [], a = X.ans[k] !== null && X.ans[k] !== "";
    if (a) cls.push("ans");
    if (k === X.cur) cls.push("cur");
    if (X.flag[k]) cls.push("flg");
    if (X.unsure[k]) cls.push("uns");
    return '<button data-q="' + k + '" class="' + cls.join(" ") + '" aria-label="Question ' + (k + 1) + (a ? ", answered" : "") + (X.flag[k] ? ", flagged" : "") + (X.unsure[k] ? ", not sure" : "") + '"' + (k === X.cur ? ' aria-current="true"' : "") + '>' + (k + 1) + '</button>';
  }).join("");
}
function refreshNav(){
  var g = $("#navGrid"); if (g) g.innerHTML = navButtons();
  var done = X.ans.filter(function(x){ return x !== null && x !== ""; }).length;
  var a = $("#ansCount"); if (a) a.textContent = done;
  var bar = $("#ansBar"); if (bar) bar.style.width = pct(done, X.items.length) + "%";
  $all("#navGrid [data-q]").forEach(function(b){ b.onclick = function(){ jump(+b.getAttribute("data-q")); }; });
  saveRun();
}
function jump(k){ if (k < 0 || k >= X.items.length) return; logTime(); X.cur = k; render(); var f = $("#fibIn"); if (f) f.focus(); }
function startTimer(){ stopTimer(); tick(); timerId = setInterval(tick, 1000); }
function stopTimer(){ if (timerId){ clearInterval(timerId); timerId = null; } }
function tick(){
  if (!X || X.done) return stopTimer();
  var left = Math.max(0, X.endAt - Date.now()), s = Math.ceil(left / 1000);
  var el = $("#timer");
  if (el){ el.textContent = String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); el.classList.toggle("low", s <= 60); el.classList.toggle("soon", s > 60 && s <= 300); }
  if (left <= 0){ finishExam(true); return; }
  if (s % 5 === 0) saveRun();
}
function askSubmit(){
  var un = X.ans.filter(function(a){ return a === null || a === ""; }).length;
  modal("Finish this test?", un ? "You have <b>" + un + "</b> unanswered question" + (un === 1 ? "" : "s") + ". You cannot change answers after you finish." : "All questions answered. You cannot change answers after you finish.", [
    un ? { label: "Go to unanswered", fn: firstGap } : { label: "Keep working" }, { label: "Finish and see score", cls: "primary", fn: function(){ finishExam(false); } }
  ]);
}
function firstGap(){ for (var k = 0; k < X.ans.length; k++) if (X.ans[k] === null || X.ans[k] === "") return jump(k); }
function confirmQuit(){
  modal("Quit this test?", "Your answers will be thrown away and nothing will be saved.", [
    { label: "Stay" }, { label: "Quit", cls: "danger", fn: function(){ X = null; clearRun(); go({ name: "home" }); } }
  ]);
}
function finishExam(timeUp){
  if (!X || X.done) return;
  logTime(); X.done = true; stopTimer(); clearRun(); calcShow(false);
  X.timeUp = timeUp;
  if (X.items.some(function(it){ return it.hide; })) gradeFree(); else scoreExam();
}
// Free test: answers live on the server, which marks the test once.
function gradeFree(){
  var code = X.codes[0], ans = { mcq: {}, fib: {} };
  X.items.forEach(function(it, k){ var a = X.ans[k]; if (it.t === "mcq"){ if (a !== null && a >= 0) ans.mcq[it.q] = it.opts[a]; } else if (a && String(a).trim()) ans.fib[it.q] = String(a); });
  toast("Marking your test…");
  withLogin({ code: code, answers: ans }).then(function(body){ return payApi("/exam/grade", body); }).then(function(d){
    if (d._status === 200 && d.results){
      X.srv = {}; d.results.forEach(function(r){ X.srv[r.q] = !!r.ok; });
      (d.samples || []).forEach(function(sm){ X.items.forEach(function(it){ if (it.q !== sm.q) return; if (it.t === "mcq" && sm.t === "mcq"){ var i = it.opts.indexOf(sm.ans); if (i >= 0){ it.ans = i; it.hide = false; } } else if (it.t === "fib" && sm.t === "fib" && sm.acc){ it.acc = sm.acc; it.hide = false; } if (!it.hide && sm.exp) it.exp = sm.exp; }); });
      scoreExam(); return;
    }
    if (d._status === 401 || d._status === 402 || d._status === 409){ var e = gateErr(d._status === 401 ? "sign_in" : d._status === 409 ? "in_use" : "pay"); X = null; go({ name: "home" }); showGate(e, code); return; }
    throw new Error("grade");
  }).then(null, function(){
    modal("Could not mark your test", "Check your connection and try again. Your answers are still here.", [
      { label: "Quit", fn: function(){ X = null; go({ name: "home" }); } },
      { label: "Try again", cls: "primary", fn: function(){ if (X) gradeFree(); } }
    ]);
  });
}
function scoreExam(){
  var correct = 0, mods = {};
  X.res = X.items.map(function(it, k){
    var a = X.ans[k], ok = X.srv && it.q in X.srv ? X.srv[it.q] : it.t === "mcq" ? a === it.ans : fibCorrect(a, it.acc);
    if (ok) correct++;
    var key = it.code + "|" + it.mod; mods[key] = mods[key] || [0, 0]; mods[key][1]++; if (ok) mods[key][0]++;
    return ok;
  });
  var now = Date.now(), bk = { add: 0, again: 0, up: 0, out: 0 };
  X.items.forEach(function(it, k){ var r = bankUpdate(it, X.ans[k], X.res[k], X.unsure && X.unsure[k], now); if (r) bk[r]++; });
  bankTrim(); X.bank = bk;
  var attempt = { date: Date.now(), codes: X.codes, total: X.items.length, correct: correct, pct: pct(correct, X.items.length), used: Math.round((Math.min(Date.now(), X.endAt) - X.start) / 1000), mods: mods, kind: X.kind };
  X.attempt = attempt;
  S.attempts.push(attempt); if (S.attempts.length > 200) S.attempts = S.attempts.slice(-200);
  save();
  go({ name: "result", filter: "all" });
}

/* ===== RESULT ===== */
function reviseLink(code, label){
  if (PACKS[code]) return '<a class="btn primary" href="#/course/' + code + '/notes">' + esc(label) + '</a>';
  return '<a class="btn primary" href="#/read/' + esc(code) + '">' + esc(label) + '</a>';
}
// Reports go to the API (no GitHub account needed). Values are read on input because the modal clears on close.
function reportQuestion(it, btn){
  if (!PAY_API){ location.hash = "#/contact"; return; }
  var v = { text: "", contact: "" };
  modal("Report a problem", '<p class="muted small-t">' + esc(it.code) + ': ' + esc(it.q.slice(0, 160)) + '</p><label class="fld">What is wrong?<textarea id="repText" rows="4" maxlength="2000" placeholder="e.g. The marked answer should be B"></textarea></label><label class="fld">Email or WhatsApp (optional, so we can reply)<input id="repContact" type="text" maxlength="120" autocomplete="email"></label>', [
    { label: "Cancel" },
    { label: "Send report", cls: "primary", fn: function(){
      if (v.text.trim().length < 3){ toast("Write a few words about the problem."); return; }
      var opts = it.t === "mcq" ? "\n" + it.opts.map(function(o, k){ return "ABCD"[k] + ". " + o; }).join("\n") + "\nMarked: " + (it.ans >= 0 ? "ABCD"[it.ans] : "(locked)") : "\nMarked: " + ((it.acc || []).join(" / ") || "(locked)");
      withLogin({ kind: "question", code: it.code, q: (it.q + opts).slice(0, 600), text: v.text, contact: v.contact, page: location.hash }).then(function(body){ return payApi("/report", body); }).then(function(d){
        if (d && d.ok){ toast("Thanks. We will check this question."); if (btn){ btn.disabled = true; btn.textContent = "Reported"; } }
        else toast(d && d._status === 429 ? "Too many reports. Try again later." : "Could not send. Check your connection.", 3500);
      }, function(){ toast("Could not send. Check your connection.", 3500); });
    } }
  ]);
  var t = $("#repText"), c = $("#repContact");
  if (t){ t.oninput = function(){ v.text = t.value; }; t.focus(); }
  if (c) c.oninput = function(){ v.contact = c.value; };
}
function bindContact(){
  var fm = $("#contactForm"); if (!fm) return;
  fm.onsubmit = function(e){
    e.preventDefault();
    var text = $("#ctText").value.trim(), contact = $("#ctContact").value.trim(), btn = $("button", fm);
    if (text.length < 3){ toast("Write your message first."); return; }
    btn.disabled = true;
    withLogin({ kind: "contact", text: text, contact: contact, page: "#/contact" }).then(function(body){ return payApi("/report", body); }).then(function(d){
      btn.disabled = false;
      if (d && d.ok){ fm.reset(); toast("Message sent. We will reply to the contact you gave.", 3500); }
      else toast(d && d._status === 429 ? "Too many messages. Try again later." : "Could not send. Check your connection.", 3500);
    }, function(){ btn.disabled = false; toast("Could not send. Check your connection.", 3500); });
  };
}
function resultHTML(){
  var a = X.attempt, g = grade(a.pct), one = X.codes.length === 1 ? X.codes[0] : null;
  var h = '<a class="btn small back-home" href="#/">← Home</a><div class="page-head"><h1>Your result' + (one ? " · " + esc(one) : "") + '</h1></div>';
  if (X.timeUp) h += '<div class="notice">Time up. Your test was finished automatically.</div>';
  h += '<div class="card"><div class="score-ring"><div class="grade ' + (g === "F" ? "f" : "") + '">' + g + '</div><div><div class="big">' + a.pct + '%</div><div class="muted">' + a.correct + ' of ' + a.total + ' correct · ' + Math.floor(a.used / 60) + 'm ' + (a.used % 60) + 's used · ' + (X.instant ? "Study mode" : "Real exam mode") + '</div></div><span class="spacer"></span><div class="row"><button class="btn" id="retry">Retake</button>' + (one ? reviseLink(one, "Revise " + one) : "") + '</div></div></div>';
  var bk = X.bank;
  if (bk && (bk.add || bk.again || bk.up || bk.out)){
    var bits = [];
    if (bk.add) bits.push("<b>" + bk.add + "</b> new");
    if (bk.again) bits.push("<b>" + bk.again + "</b> missed again");
    if (bk.up) bits.push("<b>" + bk.up + "</b> right (they come back later)");
    if (bk.out) bits.push("<b>" + bk.out + "</b> learnt and removed");
    h += '<div class="card bank-res"><h2 class="h-sm">Mistake bank</h2><p>' + bits.join(" · ") + '.</p><p class="muted small-t">' + plural(bankKeys().length, "question", "questions") + ' saved, <b>' + bankDue().length + '</b> due today. Review them from the home page.</p></div>';
  }
  h += '<div class="card share-site"><h2 class="h-sm">Share your score</h2><p class="muted">Help your coursemates practise too.</p>' + waBtn("I scored " + a.pct + "% on " + (one || "a mixed") + " practice test on Study Desk. Practise free here: " + SITE_URL, "Share on WhatsApp") + '</div>';
  h += '<section><h2>By topic</h2><div class="card scroll-x"><table><thead><tr><th>Topic</th><th>Score</th><th style="width:30%"><span class="sr-only">Bar</span></th></tr></thead><tbody>';
  Object.keys(a.mods).sort(function(p, q){ return pct(a.mods[p][0], a.mods[p][1]) - pct(a.mods[q][0], a.mods[q][1]); }).forEach(function(k){
    var v = a.mods[k], p = k.split("|"), c = BY[p[0]], m = c && c.modules ? c.modules[+p[1]] : null, pc = pct(v[0], v[1]);
    h += '<tr><td><span class="mono">' + esc(p[0]) + '</span> · ' + esc(m ? m[0] : "Topic " + (+p[1] + 1)) + '</td><td class="mono">' + v[0] + '/' + v[1] + '</td><td><div class="bar"><i style="width:' + pc + '%;background:' + (pc < 50 ? "var(--bad)" : "var(--accent)") + '"></i></div></td></tr>';
  });
  h += '</tbody></table></div></section>';
  var f = view.filter || "all", uns = X.unsure || [], flg = X.flag || [], tm = X.time || [];
  var nUns = uns.filter(Boolean).length, nFlg = flg.filter(Boolean).length;
  var avg = tm.length ? tm.reduce(function(p, q){ return p + q; }, 0) / tm.length : 0, slow = Math.max(60000, 2 * avg);
  var fb = function(key, label){ return '<button class="btn small ' + (f === key ? "primary" : "") + '" data-filter="' + key + '" aria-pressed="' + (f === key) + '">' + label + '</button>'; };
  h += '<section><div class="row sec-head"><h2>Review answers</h2><div class="row">' + fb("all", "All") + fb("wrong", "Wrong only (" + (a.total - a.correct) + ")") + (nUns ? fb("unsure", "Not sure (" + nUns + ")") : "") + (nFlg ? fb("flag", "Flagged (" + nFlg + ")") : "") + '</div></div>';
  if (nUns){ var uRight = X.res.filter(function(ok, k){ return ok && uns[k]; }).length; h += '<p class="muted small-t">You marked ' + nUns + ' question' + (nUns === 1 ? "" : "s") + ' as not sure and got ' + uRight + ' of them right.</p>'; }
  X.items.forEach(function(it, k){
    var ok = X.res[k];
    if (f === "wrong" && ok || f === "unsure" && !uns[k] || f === "flag" && !flg[k]) return;
    var given = X.ans[k], yours, right;
    if (it.t === "mcq"){ yours = given === null ? "No answer" : "ABCD"[given] + ". " + it.opts[given]; right = it.hide ? "" : "ABCD"[it.ans] + ". " + it.opts[it.ans]; }
    else { yours = given ? given : "No answer"; right = it.hide ? "" : it.acc[0]; }
    var t = Math.round((tm[k] || 0) / 1000);
    h += '<div class="rv ' + (ok ? "" : "wrong") + '"><div class="qnum">Q' + (k + 1) + ' · ' + esc(it.code) + ' · ' + (ok ? "Correct" : "Wrong") + (tm.length ? ' · <span class="rv-time">' + (t >= 60 ? Math.floor(t / 60) + "m " + (t % 60) + "s" : t + "s") + '</span>' : "") + (tm[k] > slow ? ' <span class="tag slow">Slow</span>' : "") + (uns[k] ? ' <span class="tag uns">Not sure</span>' : "") + (it.pq ? ' <span class="tag pq">Past question</span>' : "") + '</div><div class="rv-q">' + esc(it.q) + '</div>';
    if (!ok) h += '<div class="small-t">Your answer: <span class="yours">' + esc(yours) + '</span></div>';
    if (it.hide) h += '<div class="small-t">Answer: <span class="muted">Locked. <a href="#/premium">Unlock Premium</a> to see every answer.</span></div>';
    else h += '<div class="small-t">Answer: <span class="right">' + esc(right) + '</span>' + (it.t === "fib" && it.acc.length > 1 ? ' <span class="muted">(also accepted: ' + esc(it.acc.slice(1).join(", ")) + ')</span>' : "") + '</div>';
    if (it.exp) h += '<div class="muted small-t">' + esc(it.exp) + '</div>';
    if (!ok && !it.hide){ var sv = (S.myCards[it.code] || []).some(function(x){ return x[0] === it.q; }); h += '<button class="btn small rv-card" data-mk="' + k + '"' + (sv ? ' disabled>Saved as flashcard' : '>Save as flashcard') + '</button>'; }
    h += '<button class="btn small rv-report" data-rep="' + k + '" aria-label="Report a problem with question ' + (k + 1) + '">Report a problem</button>';
    h += '</div>';
  });
  return h + '</section>';
}

/* ===== ALL COURSES (library) ===== */
var libShown = 50;
function libPrefix(code){ var m = /^[A-Z]+/.exec(code); return m ? m[0] : code; }
function libraryHTML(){
  var h = '<a class="btn small back-home" href="#/">← Home</a>';
  h += '<div class="page-head"><h1>All courses</h1><p class="muted">Course material and past question papers for every course code. PDFs are hosted by <a href="https://puredu.net/noun-e-courseware" target="_blank" rel="noopener noreferrer">puredu.net</a>.</p></div>';
  h += '<div class="card lib-search"><label class="f lib-q">Search course code or title<input type="search" id="libQ" autocomplete="off" enterkeyhint="search" placeholder="e.g. GST101" value="' + esc(view.q || "") + '"></label>';
  h += '<label class="f">Prefix<select id="libPre"><option value="">All prefixes</option></select></label>';
  h += '<label class="f">Show<select id="libHas"><option value="">All courses</option><option value="test">Has practice test</option><option value="cw">With course material</option><option value="pq">With past questions</option></select></label></div>';
  h += '<p id="libCount" class="muted small-t" aria-live="polite"></p><div id="libOut">' + loadingHTML("Loading course list…") + '</div>';
  return h;
}
function libFill(reset){
  var out = $("#libOut"); if (!out || !window.LIB || !window.LIB.by) return;
  if (reset) libShown = 50;
  var raw = $("#libQ").value, pre = $("#libPre").value, has = $("#libHas").value;
  view.q = raw.trim();
  var list = searchCourses(raw, window.LIB.c.filter(function(r){
    if (pre && libPrefix(r[0]) !== pre) return false;
    if (has === "test" && !hasTest(r[0])) return false;
    if (has === "cw" && !materialFor(r[0])) return false;
    if (has === "pq" && !pqFiles(r[0])) return false;
    return true;
  }));
  var cnt = $("#libCount");
  if (!list.length){
    cnt.textContent = "No course found";
    out.innerHTML = '<div class="card empty"><p>No course matches' + (view.q ? " “" + esc(view.q) + "”" : " these filters") + '.</p><a class="btn" href="#/library" id="libAll">All courses</a></div>';
    var la = $("#libAll"); if (la) la.onclick = function(e){ e.preventDefault(); e.stopPropagation(); $("#libQ").value = ""; $("#libPre").value = ""; $("#libHas").value = ""; libFill(true); syncHash(false); };
    return;
  }
  cnt.textContent = plural(list.length, "course", "courses") + (list.length > libShown ? ", showing " + libShown : "");
  var h = '<div class="grid g-lib">' + list.slice(0, libShown).map(function(r){ return courseCard(r[0], r[1], { lib: true, open: list.length === 1 }); }).join("") + '</div>';
  if (list.length > libShown) h += '<div class="row center"><button class="btn" id="libMore">Show more</button></div>';
  out.innerHTML = h;
  var more = $("#libMore"); if (more) more.onclick = function(){ libShown += 100; libFill(); };
}

/* ===== READER: course material PDF in the page, plus a test on it ===== */
var touchy = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
function readHTML(){
  return '<a class="btn small" href="#/library/' + esc(view.code) + '">← All courses</a><div id="readOut">' + loadingHTML("Loading course material…") + '</div>';
}
function fillRead(){
  var v = view;
  loadAll().then(function(){
    var out = $("#readOut"); if (!out || view !== v) return;
    var code = v.code, L = window.LIB, m = materialFor(code), own = libFind(code);
    var title = own && own[1] || (PACKS[code] && PACKS[code][0]) || "";
    var tc = hasTest(code) ? code : m && hasTest(m.code) ? m.code : null;
    var testBar = "";
    if (tc){
      var n = testSize(tc);
      testBar = '<div class="card read-bar"><div><b>Test yourself on this course</b><div class="muted small-t">' + n + ' questions' + (tc !== code ? " for " + esc(tc) : "") + '. You see the right answer to every one.</div></div>';
      testBar += modeHTML("rdMode") + '<div class="row"><label class="f">Questions<select id="rdCount">' + [10, 20, 40, 60].filter(function(k, j){ return j === 0 || k <= n; }).map(function(k){ return '<option' + (k === 20 ? " selected" : "") + '>' + k + '</option>'; }).join("") + '</select></label><button class="btn primary" id="rdTest" data-code="' + tc + '">Start practice test</button></div></div>';
    }
    if (!m){
      out.innerHTML = '<div class="card nf"><h1>No course material for ' + esc(code) + ' yet</h1><p class="muted">' + (title ? esc(title) + ". " : "") + 'The PDF for this course is not online. Check your student portal.</p><div class="row"><a class="btn primary" href="#/">Go back home</a><a class="btn" href="#/library/' + esc(code) + '">All courses</a></div></div>' + testBar;
      bindReadTest();
      return;
    }
    var r = libFind(m.code), i = Math.min(v.file || 0, r[2].length - 1), url = L.cw + r[2][i];
    var gview = "https://docs.google.com/viewer?embedded=true&url=" + encodeURIComponent(url);
    var h = '<div class="page-head"><h1><span class="mono">' + esc(code) + '</span> · ' + esc(title || m.title || "Course material") + '</h1></div>';
    if (!m.same) h += '<div class="notice">No ' + esc(code) + ' material is online yet. This is the older course <b>' + esc(m.code) + ' · ' + esc(m.title) + '</b>, which covers the same topics.</div>';
    h += testBar;
    h += '<div class="notice rd-tip">Tap <b>Open PDF</b> if the preview doesn\'t load on your phone.</div>';
    h += '<div class="row rd-tools">';
    if (r[2].length > 1) r[2].forEach(function(p, j){ h += '<button class="btn small ' + (j === i ? "primary" : "") + '" data-file="' + j + '" aria-pressed="' + (j === i) + '">Part ' + (j + 1) + '</button>'; });
    h += '<span class="spacer"></span><button class="btn small" id="rdAlt">' + (touchy ? "Use built-in viewer" : "Use Google viewer") + '</button><a class="btn small primary" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">Open PDF</a></div>';
    h += '<div class="reader"><div class="rd-load" id="rdLoad" role="status"><span class="spin" aria-hidden="true"></span>Loading the PDF… large files can take a minute on slow data.</div><iframe id="rdFrame" title="' + esc(code) + ' course material" src="' + esc(touchy ? gview : url) + '"></iframe></div>';
    var pq = pqFiles(code);
    if (pq) h += '<section><h2>Past question papers (' + pq.files.length + ')</h2><div class="card"><ul class="pq-files">' + pqList(pq.files) + '</ul></div></section>';
    out.innerHTML = h;
    var google = touchy, fr = $("#rdFrame"), ld = $("#rdLoad");
    fr.onload = function(){ ld.hidden = true; };
    $("#rdAlt").onclick = function(){ google = !google; ld.hidden = false; fr.src = google ? gview : url; this.textContent = google ? "Use built-in viewer" : "Use Google viewer"; };
    $all("[data-file]").forEach(function(b){ b.onclick = function(){ view.file = +b.getAttribute("data-file"); syncHash(false); fillRead(); }; });
    bindReadTest();
  }, function(){
    var out = $("#readOut"); if (!out || view !== v) return;
    out.innerHTML = '<div class="card nf"><h1>Could not load the course list</h1><p class="muted">Check your connection and try again.</p><div class="row"><button class="btn primary" id="retryRead">Try again</button><a class="btn" href="#/">Go back home</a></div></div>';
    $("#retryRead").onclick = fillRead;
  });
}
function bindReadTest(){
  var b = $("#rdTest");
  if (b) b.onclick = function(){ startTest(b.getAttribute("data-code"), { mode: modeVal("rdMode"), btn: b, count: +$("#rdCount").value }); };
}

/* ---------- events per view ---------- */
function bind(){
  $all("details.faq").forEach(function(d){
    var s = $("summary", d);
    d.addEventListener("toggle", function(){ s.setAttribute("aria-expanded", String(d.open)); });
  });

  if (view.name === "home"){
    refreshBank();
    var gq = $("#gQ"), gt = null;
    $all("[data-fx]").forEach(function(b){ b.onclick = function(){ freeExam(b.getAttribute("data-fx"), b); }; });
    $("#fxForm").onsubmit = function(e){ e.preventDefault(); freeExam(gq.value, $("#fxGo")); };
    gq.oninput = function(){ clearTimeout(gt); gt = setTimeout(guestFill, 120); };
    loadAll().then(function(){ if (view.name !== "home") return; refreshMine(); guestFill(); }, function(){
      var o = $("#gOut"); if (o && gq.value) o.innerHTML = '<p class="muted">Could not load the course list. Check your connection and reload.</p>';
    });
  }

  if (view.name === "library"){
    var lt = null;
    $("#libQ").oninput = function(){ clearTimeout(lt); lt = setTimeout(function(){ libFill(true); syncHash(false); }, 150); };
    $("#libPre").onchange = $("#libHas").onchange = function(){ libFill(true); };
    loadAll().then(function(){
      if (view.name !== "library") return;
      var counts = {};
      window.LIB.c.forEach(function(r){ var p = libPrefix(r[0]); counts[p] = (counts[p] || 0) + 1; });
      $("#libPre").innerHTML = '<option value="">All prefixes</option>' + Object.keys(counts).sort().map(function(p){ return '<option value="' + p + '">' + p + ' (' + counts[p] + ')</option>'; }).join("");
      libFill(true);
    }, function(){ var o = $("#libOut"); if (o) o.innerHTML = '<div class="card empty">Could not load the course list. Check your connection and reload.</div>'; });
  }

  if (view.name === "read") fillRead();
  if (view.name === "mix" && MIXC) bindCards(MIXC);

  if (view.name === "course"){
    var c = BY[view.code];
    loadLib().then(fillMat, function(){});
    $all("[data-ctab]").forEach(function(b){ b.onclick = function(){ view.tab = b.getAttribute("data-ctab"); render(); window.scrollTo(0, 0); var t = $("#tab-" + view.tab); if (t) t.focus(); }; });
    // Arrow keys move between tabs.
    $all('[role="tab"]').forEach(function(b, k, all){ b.onkeydown = function(e){
      var d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (!d) return;
      e.preventDefault(); all[(k + d + all.length) % all.length].click();
    }; });
    $all("[data-goto]").forEach(function(a){ a.onclick = function(e){ e.preventDefault(); var el = document.getElementById(a.getAttribute("data-goto")); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }; });
    if ($("#offAll")) $("#offAll").onclick = function(){
      var d = $all(".off-unit"), open = d.some(function(x){ return !x.open; });
      d.forEach(function(x){ x.open = open; }); this.textContent = open ? "Close all units" : "Open all units";
    };
    if (view.tab === "cards") bindCards(c);
    if (view.tab === "practice" && $("#qLoad")){
      $("#qLoad").onclick = function(){
        var b = this, v = view; b.disabled = true;
        var run = function(){ return loadQuestions(c).then(function(){ if (view === v) render(); }); };
        (window.SDFB && window.SDFB.user ? run() : signInFlow().then(run)).then(null, function(e){ if (document.contains(b)) b.disabled = false; showGate(e, c.code, function(){ if (view === v) render(); }); });
      };
    }
    if (view.tab === "practice" && $("#pStart")){
      $("#pCount").onchange = $("#pKind").onchange = function(){ var k = $("#pKind").value, all = kindCount(c, k), n = Math.min(+$("#pCount").value || all, all); $("#pMin").value = Math.max(5, Math.round(n * 0.75)); };
      $("#pStart").onclick = function(){
        var k = $("#pKind").value, sel = k === "bank" ? bankKeys(c.code) : k === "weak" ? weakMods(c.code) : null;
        startTest(c.code, { mode: modeVal("pMode"), btn: this, count: +$("#pCount").value, minutes: +$("#pMin").value, kind: k, sel: sel });
      };
    }
  }

  if (view.name === "exam"){
    $all("[data-opt]").forEach(function(b){ b.onclick = function(){
      if (X.instant && X.locked[X.cur]) return;
      var v = +b.getAttribute("data-opt"), st = X.strike[X.cur], si = st.indexOf(v);
      X.ans[X.cur] = v;
      if (si >= 0) st.splice(si, 1);
      if (X.instant) X.locked[X.cur] = true;
      if (si >= 0 || X.instant){ render(); return; }
      $all("[data-opt]").forEach(function(o){ o.classList.toggle("sel", o === b); o.setAttribute("aria-pressed", String(o === b)); }); refreshNav();
    }; });
    $all("[data-strike]").forEach(function(b){ b.onclick = function(){ toggleStrike(+b.getAttribute("data-strike")); }; });
    $("#unsureBtn").onclick = function(){ X.unsure[X.cur] = !X.unsure[X.cur]; this.textContent = X.unsure[X.cur] ? "✓ Not sure" : "Not sure"; this.setAttribute("aria-pressed", String(X.unsure[X.cur])); refreshNav(); };
    $("#calcBtn").onclick = function(){ calcShow(!calcOpen()); };
    $("#calcBtn").setAttribute("aria-expanded", String(calcOpen()));
    var fi = $("#fibIn");
    var checkFib = function(){
      if (!X.instant || X.locked[X.cur] || !String(X.ans[X.cur] || "").trim()) return false;
      X.locked[X.cur] = true; render(); return true;
    };
    if (fi){
      fi.oninput = function(){ X.ans[X.cur] = fi.value; refreshNav(); };
      fi.onkeydown = function(e){ if (e.key === "Enter"){ e.preventDefault(); if (!checkFib()) next(); } };
    }
    if ($("#fibCheck")) $("#fibCheck").onclick = function(){ if (!checkFib()) fi.focus(); };
    $("#prevQ").onclick = function(){ jump(X.cur - 1); };
    $("#nextQ").onclick = next;
    $("#flagBtn").onclick = function(){ X.flag[X.cur] = !X.flag[X.cur]; this.textContent = X.flag[X.cur] ? "Unflag" : "Flag for review"; this.setAttribute("aria-pressed", String(X.flag[X.cur])); refreshNav(); };
    $("#submitBtn").onclick = askSubmit;
    $("#quitBtn").onclick = confirmQuit;
    refreshNav(); tick();
  }

  if (view.name === "result"){
    $all("[data-filter]").forEach(function(b){ b.onclick = function(){ view.filter = b.getAttribute("data-filter"); render(); }; });
    $all(".rv-report").forEach(function(b){ b.onclick = function(){ reportQuestion(X.items[+b.getAttribute("data-rep")], b); }; });
    $all(".rv-card").forEach(function(b){ b.onclick = function(){ var it = X.items[+b.getAttribute("data-mk")]; if (saveMyCard(it)) toast("Saved. It is due today in your " + it.code + " flashcards."); b.disabled = true; b.textContent = "Saved as flashcard"; }; });
    $("#retry").onclick = function(){
      var x = X, btn = this; btn.disabled = true; btn.textContent = "Loading…";
      // After a resumed test the course packs may not be loaded yet.
      Promise.all(x.codes.map(function(c){ return loadCourse(c); })).then(function(){ startExam(x.codes, x.items.length, x.minutes, x.kind || "mix", x.instant ? "study" : "exam", x.sel); }, function(e){ btn.disabled = false; btn.textContent = "Retake"; showGate(e, x.codes[0], function(){ $("#retry") && $("#retry").click(); }); });
    };
  }
}
function next(){ if (X.cur === X.items.length - 1) askSubmit(); else jump(X.cur + 1); }
function toggleStrike(k){
  if (X.locked[X.cur]) return;
  var st = X.strike[X.cur], i = st.indexOf(k);
  if (i >= 0) st.splice(i, 1); else { st.push(k); if (X.ans[X.cur] === k) X.ans[X.cur] = null; }
  render();
  var b = document.querySelector('[data-strike="' + k + '"]'); if (b) b.focus();
}

/* ---------- on-screen calculator (like the one on the CBT screen) ---------- */
var CALC = { cur: "0", acc: null, op: null, fresh: true };
function calcFmt(n){ return isFinite(n) ? String(parseFloat(n.toPrecision(12))) : "Error"; }
function calcRun(a, op, b){ return op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : op === "/" ? a / b : b; }
function calcOpen(){ var c = document.getElementById("calc"); return !!(c && !c.hidden); }
function calcPanel(){
  var c = document.getElementById("calc"); if (c) return c;
  c = document.createElement("div"); c.id = "calc"; c.className = "calc"; c.hidden = true;
  c.setAttribute("role", "dialog"); c.setAttribute("aria-label", "Calculator");
  var keys = [["C", "c"], ["⌫", "back"], ["√", "sqrt"], ["÷", "/"], ["7"], ["8"], ["9"], ["×", "*"], ["4"], ["5"], ["6"], ["−", "-"], ["1"], ["2"], ["3"], ["+", "+"], ["±", "neg"], ["0"], ["."], ["=", "="]];
  var names = { c: "Clear", back: "Delete last digit", sqrt: "Square root", "/": "Divide", "*": "Multiply", "-": "Minus", "+": "Plus", neg: "Change sign", "=": "Equals" };
  c.innerHTML = '<div class="calc-top"><span class="calc-t">Calculator</span><button type="button" class="calc-x" aria-label="Close calculator">✕</button></div><output class="calc-d" id="calcD" aria-live="polite">0</output><div class="calc-k">' +
    keys.map(function(k){ var v = k[1] || k[0]; return '<button type="button" data-ck="' + v + '"' + (names[v] ? ' aria-label="' + names[v] + '"' : "") + ' class="' + ("+-*/=".indexOf(v) >= 0 && v.length === 1 ? "op" : "") + '">' + k[0] + '</button>'; }).join("") + '</div>';
  document.body.appendChild(c);
  c.querySelector(".calc-x").onclick = function(){ calcShow(false); var b = $("#calcBtn"); if (b) b.focus(); };
  $all("[data-ck]", c).forEach(function(b){ b.onclick = function(){ calcKey(b.getAttribute("data-ck")); }; });
  return c;
}
function calcShow(on){
  var c = on ? calcPanel() : document.getElementById("calc");
  if (c) c.hidden = !on;
  // keep Previous/Next and the question grid clear of the panel
  document.body.classList.toggle("calc-open", !!on && !!c);
  if (on && c) document.body.style.setProperty("--calc-h", c.offsetHeight + "px");
  var b = $("#calcBtn"); if (b) b.setAttribute("aria-expanded", String(!!on));
}
function calcKey(k){
  var C = CALC;
  if (C.cur === "Error" && k !== "c" && !/^[0-9.]$/.test(k)) return;
  if (/^[0-9]$/.test(k)){ C.cur = C.fresh || C.cur === "0" ? k : C.cur === "-0" ? "-" + k : (C.cur.length < 16 ? C.cur + k : C.cur); C.fresh = false; }
  else if (k === "."){ if (C.fresh){ C.cur = "0."; C.fresh = false; } else if (C.cur.indexOf(".") < 0) C.cur += "."; }
  else if (k === "c"){ C.cur = "0"; C.acc = null; C.op = null; C.fresh = true; }
  else if (k === "back"){ if (!C.fresh){ C.cur = C.cur.length > 1 ? C.cur.slice(0, -1) : "0"; if (C.cur === "-") C.cur = "0"; } }
  else if (k === "neg"){ if (C.fresh && C.op){ C.cur = "-0"; C.fresh = false; } else if (C.cur !== "0") C.cur = C.cur.charAt(0) === "-" ? C.cur.slice(1) : "-" + C.cur; }
  else if (k === "sqrt"){ C.cur = calcFmt(Math.sqrt(parseFloat(C.cur))); C.fresh = true; }
  else if ("+-*/=".indexOf(k) >= 0){
    var n = parseFloat(C.cur);
    if (C.op && C.acc !== null && (!C.fresh || k === "=")){ n = calcRun(C.acc, C.op, n); C.cur = calcFmt(n); }
    C.acc = C.cur === "Error" ? null : parseFloat(C.cur);
    C.op = k === "=" || C.cur === "Error" ? null : k; C.fresh = true; // after Error the next digit starts a new sum
  }
  if (C.cur === "NaN") C.cur = "Error";
  var d = document.getElementById("calcD"); if (d) d.textContent = C.cur;
}


/* ---------- flashcards tab (and the mixed deck) ---------- */
function bindCards(c){
  var card = $("#fcCard"), sw = $("#fcSwipe"), swiped = false;
  var clear = function(){ fc.flip = false; fc.ans = null; fc.opts = null; };
  var flip = function(){ fc.flip = !fc.flip; card.classList.toggle("flip", fc.flip); };
  if (card){
    card.onclick = function(){ if (swiped){ swiped = false; return; } flip(); };
    card.onkeydown = function(e){ if (e.key === "Enter"){ e.preventDefault(); flip(); } };
  }
  var rate = function(r){
    var d = deckOf(c), i = fc.q[0]; if (i === undefined) return;
    var k = fcKey(c, d[i]), e = S.fc[k];
    fc.hist.push({ q: fc.q.slice(), k: k, e: e ? { s: e.s, due: e.due } : null, i: i, a: fc.again[i], h: fc.hard[i], g: fc.got[i] });
    if (fc.hist.length > 50) fc.hist.shift();
    fcRate(k, r, !!fc.again[i], Date.now());
    fc.q.shift();
    if (r === 1){ fc.again[i] = 1; fc.q.splice(Math.min(fc.q.length, 3 + Math.floor(Math.random() * 3)), 0, i); }
    else if (r === 2){ if (!fc.again[i]) fc.hard[i] = 1; }
    else if (!fc.again[i]) fc.got[i] = 1;
    save(); clear(); fc.touched = true; render();
  };
  // Swipe the card: right = Got it, left = Again.
  if (sw){
    var x0 = null, y0 = 0, dx = 0, horiz = false;
    sw.addEventListener("touchstart", function(e){ if (e.touches.length !== 1) return; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; horiz = false; sw.style.transition = "none"; }, { passive: true });
    sw.addEventListener("touchmove", function(e){
      if (x0 === null) return;
      dx = e.touches[0].clientX - x0;
      if (!horiz){ if (Math.abs(e.touches[0].clientY - y0) > Math.abs(dx) + 4){ x0 = null; sw.style.transition = ""; return; } if (Math.abs(dx) < 10) return; horiz = true; }
      sw.style.transform = "translateX(" + dx + "px) rotate(" + (dx / 25) + "deg)";
      sw.classList.toggle("go-l", dx < -FC_SWIPE); sw.classList.toggle("go-r", dx > FC_SWIPE);
    }, { passive: true });
    var end = function(){
      if (x0 === null) return;
      x0 = null; sw.style.transition = "";
      if (horiz && Math.abs(dx) > FC_SWIPE && !fc.flip){
        swiped = true; sw.style.transform = ""; sw.classList.remove("go-l", "go-r"); flip(); setTimeout(function(){ swiped = false; }, 350);
      } else if (horiz && Math.abs(dx) > FC_SWIPE){
        swiped = true; var r = dx > 0 ? 3 : 1, at = fc.q[0], cur = fc;
        sw.style.transform = "translateX(" + (r === 3 ? 130 : -130) + "%) rotate(" + (r === 3 ? 12 : -12) + "deg)"; sw.style.opacity = "0";
        setTimeout(function(){ if (fc === cur && fc.q[0] === at) rate(r); }, 180);
      } else { if (horiz) swiped = true; sw.style.transform = ""; sw.classList.remove("go-l", "go-r"); setTimeout(function(){ swiped = false; }, 350); }
    };
    sw.addEventListener("touchend", end); sw.addEventListener("touchcancel", end);
  }
  var answer = function(ok, v){ fc.ans = { ok: ok, v: v }; fc.touched = true; render(); };
  if ($("#fcForm")) $("#fcForm").onsubmit = function(e){
    e.preventDefault();
    var v = $("#fcIn").value; if (!v.trim()){ $("#fcIn").focus(); return; }
    answer(fcMatch(v, fcQA(c, deckOf(c), fc.q[0]).a), v);
  };
  $all("[data-fco]").forEach(function(b){ b.onclick = function(){
    if (fc.ans) return;
    var k = +b.getAttribute("data-fco");
    answer(fcNorm(fc.opts[k]) === fcNorm(fcQA(c, deckOf(c), fc.q[0]).a), k);
  }; });
  if ($("#fcShow")) $("#fcShow").onclick = function(){ answer(false, $("#fcIn") ? "" : -1); };
  if ($("#fcMode")) $("#fcMode").onchange = function(){ S.fcMode = this.value; save(); clear(); render(); };
  if ($("#fcR1")) $("#fcR1").onclick = function(){ rate(1); };
  if ($("#fcR2")) $("#fcR2").onclick = function(){ rate(2); };
  if ($("#fcR3")) $("#fcR3").onclick = function(){ rate(3); };
  if ($("#fcUndo")) $("#fcUndo").onclick = function(){
    var u = fc.hist.pop(); if (!u) return;
    fc.q = u.q; if (u.e) S.fc[u.k] = u.e; else delete S.fc[u.k];
    [["again", "a"], ["hard", "h"], ["got", "g"]].forEach(function(p){ if (u[p[1]]) fc[p[0]][u.i] = 1; else delete fc[p[0]][u.i]; });
    save(); clear(); render();
  };
  if ($("#fcTopic")) $("#fcTopic").onchange = function(){ initFc(c, fc.deck, this.value); render(); };
  if ($("#fcDeck")) $("#fcDeck").onchange = function(){ initFc(c, this.value, fc.topic); render(); };
  if ($("#fcShuffle")) $("#fcShuffle").onclick = function(){ fc.q = shuffle(fc.q); clear(); render(); toast("Cards shuffled"); };
  if ($("#fcReset")) $("#fcReset").onclick = function(){ modal("Reset flashcard progress?", "All " + c.code + " cards go back to new. Cards you saved from tests stay.", [{ label: "Cancel" }, { label: "Reset", cls: "danger", fn: function(){ fcKeys(c.code).forEach(function(k){ delete S.fc[k]; }); save(); initFc(c, "due", fc.topic); render(); } }]); };
  if ($("#fcRedo")) $("#fcRedo").onclick = function(){ var o = Object.keys(fc.again).concat(Object.keys(fc.hard)).map(Number); initFc(c, "all", "all", o); render(); };
  if ($("#fcMore")) $("#fcMore").onclick = function(){ initFc(c, "all", fc.pool ? fc.topic : "all"); render(); };
  if ($("#fcDel")) $("#fcDel").onclick = function(){
    var i = fc.q[0], n = (c.cards || []).length, list = (S.myCards[c.code] || []).slice(), cd = list[i - n];
    if (!cd) return;
    modal("Delete this card?", "It will be removed from your " + c.code + " flashcards.", [{ label: "Cancel" }, { label: "Delete", cls: "danger", fn: function(){ list.splice(i - n, 1); S.myCards[c.code] = list; delete S.fc[cardKey(c.code, cd[0])]; save(); initFc(c, fc.deck, fc.topic); render(); toast("Card deleted"); } }]);
  };
  // Keep the keyboard where the next answer goes.
  var rec = $("[data-rec]"), inp = $("#fcIn");
  try {
    if (fc.ans && rec) rec.focus({ preventScroll: true });
    else if (fc.touched && inp && !inp.disabled) inp.focus({ preventScroll: true });
    else if (fc.touched && $("[data-fco]")) $("[data-fco]").focus({ preventScroll: true });
  } catch(e){}
}

document.addEventListener("keydown", function(e){
  if ($("#modalRoot").firstChild || e.ctrlKey || e.metaKey || e.altKey) return;
  var tag = e.target && e.target.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
  var k = e.key.toLowerCase();
  if ((view.name === "course" && view.tab === "cards") || view.name === "mix"){
    if (e.repeat){ if (/^([1-4a-du ]|enter)$/.test(k)) e.preventDefault(); return; }
    var pk = $("[data-fco]:not([disabled])") ? Math.max("1234".indexOf(k), "abcd".indexOf(k)) : -1;
    var hit = pk >= 0 && k.length === 1 ? '[data-fco="' + pk + '"]' : k === "enter" && tag !== "BUTTON" ? "[data-rec]" : k === " " && tag !== "BUTTON" ? "#fcCard" : k === "1" ? "#fcR1" : k === "2" ? "#fcR2" : k === "3" ? "#fcR3" : k === "u" ? "#fcUndo" : null;
    var el = hit && $(hit);
    if (el && !el.disabled){ e.preventDefault(); el.click(); }
    return;
  }
  if (view.name !== "exam" || !X || X.done) return;
  if (e.target && e.target.getAttribute && e.target.getAttribute("role") === "tab") return;
  if (calcOpen()){
    var ck = /^[0-9.+\-*\/=]$/.test(e.key) ? e.key : e.key === "Enter" && tag !== "BUTTON" ? "=" : e.key === "Backspace" ? "back" : e.key === "Escape" ? "esc" : null;
    if (ck){ e.preventDefault(); if (ck === "esc"){ calcShow(false); var cb = $("#calcBtn"); if (cb) cb.focus(); } else calcKey(ck); return; }
  }
  var it = X.items[X.cur];
  if (it.t === "mcq" && k.length === 1 && "abcd".indexOf(k) >= 0){
    var idx = "abcd".indexOf(k);
    if (idx < it.opts.length){
      if (e.shiftKey){ e.preventDefault(); toggleStrike(idx); return; }
      var b = document.querySelector('[data-opt="' + idx + '"]'); if (b) b.click();
    }
  } else if (k === "n" || k === "arrowright"){ next(); }
  else if (k === "p" || k === "arrowleft"){ jump(X.cur - 1); }
  else if (k === "f"){ $("#flagBtn").click(); }
  else if (k === "u"){ $("#unsureBtn").click(); }
  else if (k === "s"){ e.preventDefault(); askSubmit(); }
  else if (k === "r"){
    if (X.locked[X.cur] || X.ans[X.cur] === null) return;
    X.ans[X.cur] = null; render();
  }
});
window.addEventListener("pagehide", saveRun);
document.addEventListener("visibilitychange", function(){
  if (document.visibilityState === "hidden") saveRun();
  else if (X && !X.done) X.qAt = Date.now();
});

/* ---------- install: real prompt where the browser offers one, steps on iPhone, nothing elsewhere ---------- */
var installEvt = null, ib = $("#installBtn");
function canInstall(){ return !!ib && !standalone && (!!installEvt || isIOS); }
var ua = navigator.userAgent || "";
var isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
var standalone = navigator.standalone === true || !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
if (ib){
  if (isIOS && !standalone) ib.hidden = false;
  window.addEventListener("beforeinstallprompt", function(e){ e.preventDefault(); installEvt = e; ib.hidden = false; if (view.name === "account") render(); });
  window.addEventListener("appinstalled", function(){ installEvt = null; ib.hidden = true; });
  ib.onclick = function(){
    if (installEvt){
      var ev = installEvt; installEvt = null;
      ev.prompt();
      (ev.userChoice || Promise.resolve()).then(function(){ ib.hidden = true; }, function(){ ib.hidden = true; });
      return;
    }
    if (isIOS){
      modal("Save to your phone screen", '<ol class="steps"><li>Tap the <b>Share</b> button (the square with an arrow) at the bottom of Safari.</li><li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol><p class="muted small-t">Study Desk then opens like an app, and works offline for pages you have opened.</p>', [{ label: "Got it", cls: "primary" }]);
      return;
    }
    ib.hidden = true;
  };
}
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)){
  window.addEventListener("load", function(){ navigator.serviceWorker.register("sw.js").catch(function(){}); });
}

view = viewFromHash();
render();
offerResume();
setTimeout(loadFirebase, view.name === "premium" || view.name === "account" ? 0 : 1500);
})();
