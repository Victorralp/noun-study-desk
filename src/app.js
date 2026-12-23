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
var SITE_URL = "https://victorralp.github.io/noun-study-desk/";
// WhatsApp number that receives question reports, digits only with country code (e.g. "2348012345678").
// Leave empty and reports fall back to a prefilled GitHub issue.
var REPORT_WA = "2349014131763";
var REPORT_REASONS = ["Marked answer is wrong", "Typo or unclear wording", "Options missing or repeated", "Something else"];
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
  if (old) ["attempts", "known", "theme", "mine", "mode", "bank", "fc", "myCards", "fcMode", "skill"].forEach(function(k){ if (old[k] != null) S[k] = old[k]; });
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
    if (!e){ S.bank[k] = { due: now + DAY, n: 0, add: now }; return "add"; }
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
/* ---------- topic scores: how well you know each topic, from every test, drill and review.
   S.skill["CODE|topic"] = { r: right, t: total, n: answers counted, at: last answer, nm: topic name,
     w: wrong, q: wrong and quick, u: "Not sure", mr/mt: multiple choice, fr/ft: fill-in-the-gap }.
   Every new answer shrinks the older ones a little, so recent answers count most and a topic can recover. ---------- */
var SK_KEEP = 0.92, SK_WEAK = 0.6, SK_MAX = 800, SK_QUICK = 6000, SMART_N = 20, SMART_DUE = 12, SMART_TOPICS = 3;
var SK_SUMS = ["r", "t", "w", "q", "u", "mr", "mt", "fr", "ft"];
function skNew(){ return { r: 0, t: 0, n: 0, at: 0, w: 0, q: 0, u: 0, mr: 0, mt: 0, fr: 0, ft: 0 }; }
function skillPct(e){ return e && e.t > 0 ? Math.round(e.r / e.t * 100) : 0; }
function skillWeak(e){ return !!e && e.n >= 2 && e.t > 0 && e.r / e.t < SK_WEAK; }
// Saved data from before topic scores existed: work them out once from past tests.
function skillSeed(){
  S.skill = {};
  S.attempts.slice().sort(function(a, b){ return (a && a.date || 0) - (b && b.date || 0); }).forEach(function(a){
    if (!a || a.kind === "bank") return; // mistake reviews only held questions you had already missed
    for (var m in a.mods || {}){
      var v = a.mods[m]; if (!Array.isArray(v) || !(v[1] > 0)) continue;
      var e = S.skill[m] || (S.skill[m] = skNew()), keep = Math.pow(SK_KEEP, v[1]), add = (1 - keep) / (1 - SK_KEEP);
      e.r = e.r * keep + add * v[0] / v[1]; e.t = e.t * keep + add; e.n += v[1]; e.at = a.date || 0;
    }
  });
}
(function(){
  if (!S.skill || typeof S.skill !== "object" || Array.isArray(S.skill)){ skillSeed(); return; }
  Object.keys(S.skill).forEach(function(k){
    var e = S.skill[k];
    if (!e || typeof e !== "object" || !isFinite(e.r) || !isFinite(e.t) || !isFinite(e.n)){ delete S.skill[k]; return; }
    SK_SUMS.forEach(function(f){ if (typeof e[f] !== "number" || !isFinite(e[f])) e[f] = 0; });
  });
})();
function modName(code, mod){ var c = BY[code], m = c && c.modules ? c.modules[+mod] : null; return m ? m[0] : ""; }
function topicName(k){ var p = k.split("|"); return modName(p[0], p[1]) || (S.skill[k] && S.skill[k].nm) || "Topic " + (+p[1] + 1); }
// Count one answer. Call before bankUpdate: a question already in the mistake bank counts half,
// so missing the same question twice does not sink the whole topic.
function skillUpdate(it, given, ok, unsure, ms, now){
  if (given === null || given === undefined || !String(given).trim()) return; // left blank
  var k = it.code + "|" + it.mod, e = S.skill[k] || (S.skill[k] = skNew());
  var w = S.bank[it.key || qKey(it.code, it.t, it.q)] ? 0.5 : 1, keep = Math.pow(SK_KEEP, w), got = ok ? (unsure ? w / 2 : w) : 0;
  SK_SUMS.forEach(function(f){ e[f] *= keep; });
  e.r += got; e.t += w; e.n++; e.at = now;
  if (it.t === "fib"){ e.fr += got; e.ft += w; } else { e.mr += got; e.mt += w; }
  if (!ok){ e.w += w; if (ms > 0 && ms < SK_QUICK) e.q += w; }
  if (unsure) e.u += w;
  var nm = modName(it.code, it.mod); if (nm) e.nm = nm;
}
function skillTrim(){
  var ks = Object.keys(S.skill); if (ks.length <= SK_MAX) return;
  ks.sort(function(a, b){ return S.skill[a].at - S.skill[b].at; }).slice(0, ks.length - SK_MAX).forEach(function(k){ delete S.skill[k]; });
}
// Topics with a recent score under 60% (at least 2 answers), weakest first. No code = every course.
function weakMods(code){
  return Object.keys(S.skill).filter(function(m){ return (!code || m.indexOf(code + "|") === 0) && skillWeak(S.skill[m]); })
    .sort(function(a, b){ var x = S.skill[a], y = S.skill[b]; return x.r / x.t - y.r / y.t; });
}
// One plain tip per weak topic, from how the marks were lost.
function topicTip(e){
  if (e.w >= 2 && e.q / e.w >= 0.5) return "Most wrong answers here were very quick. Read every option before you pick.";
  if (e.ft >= 2 && e.mt >= 2 && e.mr / e.mt - e.fr / e.ft >= 0.25) return "Fill-in-the-gap is what costs you here. Practise writing the key words from memory.";
  if (e.r / e.t < 0.35) return "Read the notes for this topic first, then practise.";
  if (e.u / e.t >= 0.4) return "You are often not sure here. Read the notes again, then retry.";
  return "Practise it and read the explanation after each question.";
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
  S.attempts.forEach(function(a){ if (a.kind !== "smart" && a.codes.length === 1 && a.codes[0] === code && (b === null || a.pct > b)) b = a.pct; });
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
  return (QBX[p] || (QBX[p] = fetch("qb/p/" + p + ".json").then(function(r){ if (!r.ok) throw new Error(r.status); return r.json(); })
    .catch(function(e){ delete QBX[p]; throw e; }))).then(function(pk){
    var b = pk[code]; if (!b) throw new Error("no bank");
    BY[code] = { code: code, title: b.title || code, units: 0, cat: "", modules: b.modules || [], cards: [], mcq: b.mcq || [], fib: b.fib || [], gen: true };
    return BY[code];
  });
}
function loadCourse(code){ return PACKS[code] ? ensureCourse(code) : loadBank(code); }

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
  if (v.name === "notfound") return v.h || "#/";
  if (v.name === "cgpa") return "#/cgpa";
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
  if (p[0] === "cgpa") return { name: "cgpa" };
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
      var bs = row.querySelectorAll("button"), at = Math.max(0, Array.prototype.indexOf.call(bs, document.activeElement));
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
var TITLES = { mix: "Due flashcards", home: "Home", exam: "Practice test", result: "Your result", library: "All courses", cgpa: "CGPA calculator", notfound: "Page not found" };
function render(push){
  syncHash(push);
  var t = view.name === "course" ? view.code + " · " + PACKS[view.code][0] : view.name === "read" ? view.code + " · Course material" : TITLES[view.name];
  document.title = t + " · Study Desk (unofficial)";
  document.body.classList.toggle("exam-mode", view.name === "exam");
  if (view.name !== "exam") calcShow(false);
  var here = view.name === "library" || view.name === "read" ? "library" : view.name === "home" || view.name === "cgpa" ? view.name : "";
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
  else if (view.name === "cgpa") app.innerHTML = cgHTML();
  else app.innerHTML = notFoundHTML();
  bind();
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
  }).catch(function(){
    starting = false;
    if (btn && document.contains(btn)){ btn.disabled = false; btn.removeAttribute("aria-busy"); btn.innerHTML = label; }
    modal("Test not available", "Could not load the questions for " + esc(code) + ". Check your connection and try again.", [{ label: "OK" }]);
  });
}

// Practise every saved mistake from every course, due or not.
function startBankTest(btn){
  if (starting) return;
  var keys = bankKeys(); if (!keys.length) return;
  var codes = []; keys.forEach(function(k){ var c = k.split("|")[0]; if (codes.indexOf(c) < 0) codes.push(c); });
  starting = true;
  var label = btn ? btn.innerHTML : "";
  if (btn){ btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.textContent = "Loading questions…"; }
  announce("Loading questions…");
  Promise.all(codes.map(function(c){ return loadCourse(c).then(function(x){ return x; }, function(){ return null; }); })).then(function(cs){
    starting = false;
    var ok = codes.filter(function(c, i){ return !!cs[i]; });
    // Forget saved questions that were removed from a course.
    ok.forEach(function(code){
      var c = BY[code], live = {};
      c.mcq.forEach(function(m){ live[qKey(code, "mcq", m[1])] = 1; });
      c.fib.forEach(function(f){ live[qKey(code, "fib", f[1])] = 1; });
      bankKeys(code).forEach(function(k){ if (!live[k]) delete S.bank[k]; });
    });
    save();
    keys = keys.filter(function(k){ return S.bank[k] && ok.indexOf(k.split("|")[0]) >= 0; });
    if (!keys.length){
      if (btn && document.contains(btn)){ btn.disabled = false; btn.removeAttribute("aria-busy"); btn.innerHTML = label; }
      modal("Nothing to review", ok.length < codes.length ? "Could not load the questions. Check your connection and try again." : "Those questions are no longer on the site, so they were removed from your mistake bank.", [{ label: "OK", cls: "primary" }]);
      if (view.name === "home") refreshBank();
      return;
    }
    var n = Math.min(keys.length, 50);
    startExam(ok.filter(function(c){ return keys.some(function(k){ return k.indexOf(c + "|") === 0; }); }), n, Math.max(5, Math.round(n * 0.75)), "bank", "study", keys);
  });
}
// Smart review: due mistakes first, then new questions from the weakest topics, across all courses.
function startSmart(btn){
  if (starting) return;
  var due = bankDue().sort(function(a, b){ return S.bank[a].due - S.bank[b].due; }).slice(0, 60), weak = weakMods().slice(0, 8);
  var codes = []; due.concat(weak).forEach(function(k){ var c = k.split("|")[0]; if (codes.indexOf(c) < 0) codes.push(c); });
  var none = function(failed){ modal(failed ? "Could not load the questions" : "Nothing to review now", failed ? "Check your connection and try again." : "You have no mistakes due and no weak topics. Take a practice test to find what to work on next.", [{ label: "OK", cls: "primary" }]); };
  if (!codes.length){ none(false); return; }
  starting = true;
  var label = btn ? btn.innerHTML : "";
  if (btn){ btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.textContent = "Loading questions…"; }
  announce("Loading questions…");
  Promise.all(codes.map(function(c){ return loadCourse(c).then(function(x){ return x; }, function(){ return null; }); })).then(function(cs){
    starting = false;
    var ok = codes.filter(function(c, i){ return !!cs[i]; }), topicOf = {}, pool = {};
    ok.forEach(function(code){
      var c = BY[code], add = function(t){ return function(x){
        var k = qKey(code, t, x[1]), m = code + "|" + x[0];
        if (topicOf[k]) return;
        topicOf[k] = m; if (!S.bank[k]) (pool[m] = pool[m] || []).push(k);
      }; };
      c.mcq.forEach(add("mcq")); c.fib.forEach(add("fib"));
      bankKeys(code).forEach(function(k){ if (!topicOf[k]) delete S.bank[k]; }); // removed from the course
      weak.forEach(function(m){ var p = m.split("|"), nm = p[0] === code && modName(code, p[1]); if (nm) S.skill[m].nm = nm; });
    });
    save();
    var score = function(k){ var e = S.skill[topicOf[k]]; return e && e.t > 0 ? e.r / e.t : 1; };
    due = due.filter(function(k){ return topicOf[k] && S.bank[k]; }).sort(function(a, b){ return score(a) - score(b) || S.bank[a].due - S.bank[b].due; });
    var topics = weak.filter(function(m){ return pool[m]; }).slice(0, SMART_TOPICS), fresh = [];
    topics.forEach(function(m){ pool[m] = shuffle(pool[m]); });
    var room = SMART_N - Math.min(due.length, SMART_DUE), went = true;
    while (fresh.length < room && went){ // one from each weak topic in turn
      went = false;
      topics.forEach(function(m){ if (fresh.length < room && pool[m].length){ fresh.push(pool[m].pop()); went = true; } });
    }
    var sel = due.slice(0, SMART_N - fresh.length).concat(fresh);
    if (!sel.length){
      if (btn && document.contains(btn)){ btn.disabled = false; btn.removeAttribute("aria-busy"); btn.innerHTML = label; }
      none(ok.length < codes.length);
      if (view.name === "home") refreshBank();
      return;
    }
    // Two minutes a question: this is for learning, so leave time to read the explanations.
    startExam(ok.filter(function(c){ return sel.some(function(k){ return k.indexOf(c + "|") === 0; }); }), 0, sel.length * 2, "smart", "study", sel);
  });
}
function reviseHref(code){ return PACKS[code] ? "#/course/" + code + "/notes" : "#/read/" + encodeURIComponent(code); }
function skillBar(p){ return '<div class="bar"><i style="width:' + p + '%;background:' + (p < 50 ? "var(--bad)" : "var(--accent)") + '"></i></div>'; }
function bankHTML(){
  var all = bankKeys(), weak = weakMods(); if (!all.length && !weak.length) return "";
  var due = bankDue(), go = due.length || weak.length, h = '<div class="card bank-card smart"><h2 class="h-sm">Your smart review</h2>';
  h += '<p class="bank-n"><b>' + due.length + '</b> ' + (due.length === 1 ? "mistake" : "mistakes") + ' due today · <b>' + weak.length + '</b> weak ' + (weak.length === 1 ? "topic" : "topics") + '</p>';
  h += '<p class="muted small-t">One short round: mistakes that are due, then new questions from your weakest topics. Get a mistake right ' + BANK_OUT + ' times, spread over days, and it leaves the list.</p>';
  if (weak.length){
    h += '<ul class="weak-list">' + weak.slice(0, SMART_TOPICS).map(function(k){
      var e = S.skill[k], code = k.split("|")[0], p = skillPct(e);
      return '<li><div class="wk-top"><span class="wk-n"><span class="mono">' + esc(code) + '</span> · ' + esc(topicName(k)) + '</span><b class="mono" aria-label="Recent score ' + p + '%">' + p + '%</b></div>' + skillBar(p) + '<p class="muted small-t">' + topicTip(e) + ' <a href="' + esc(reviseHref(code)) + '" aria-label="Revise ' + esc(code) + ': ' + esc(topicName(k)) + '">Revise ' + esc(code) + '</a></p></li>';
    }).join("") + '</ul>';
  }
  h += '<div class="row">';
  if (go) h += '<button class="btn primary" id="smartGo">Start smart review</button>';
  if (!due.length && all.length){
    var next = Math.min.apply(null, all.map(function(k){ return S.bank[k].due; }));
    h += '<p class="muted small-t bank-next">No mistakes due today. Next ones: <b>' + fmtDate(next) + '</b>.</p>';
  }
  if (all.length) h += '<button class="btn" id="bankAll">Practise all ' + plural(all.length, "saved mistake", "saved mistakes") + '</button>';
  return h + '</div></div>';
}
function fcDueHTML(){
  var due = fcDue(); if (!due.length) return "";
  var by = {}; due.forEach(function(k){ var c = k.split("|")[0]; by[c] = (by[c] || 0) + 1; });
  return '<div class="card bank-card fc-due"><h2 class="h-sm">Flashcards</h2><p class="bank-n"><b>' + due.length + '</b> ' + (due.length === 1 ? "flashcard" : "flashcards") + ' due today</p><p class="muted small-t">Cards come back just before you would forget them. Study them all mixed together, or one course at a time:</p><div class="row"><a class="btn primary" id="fcMix" href="#/cards">Study all ' + due.length + ' now</a>' + Object.keys(by).sort().map(function(c){ return '<a class="btn" data-fcgo="' + esc(c) + '" href="#/course/' + esc(c) + '/cards">' + esc(c) + ' · ' + by[c] + '</a>'; }).join("") + '</div></div>';
}
// Scores worked out from old tests have no topic names yet: fetch them once, then they are saved.
var namesTried = {};
function fillTopicNames(){
  weakMods().slice(0, SMART_TOPICS).forEach(function(k){
    var code = k.split("|")[0]; if (S.skill[k].nm || namesTried[code]) return;
    namesTried[code] = 1;
    loadCourse(code).then(function(){
      weakMods(code).forEach(function(m){ var nm = modName(code, m.split("|")[1]); if (nm) S.skill[m].nm = nm; });
      save(); if (view.name === "home") refreshBank();
    }, function(){});
  });
}
function refreshBank(){
  var el = $("#bankSec"); if (!el) return;
  fillTopicNames();
  el.innerHTML = bankHTML() + fcDueHTML();
  if ($("#smartGo")) $("#smartGo").onclick = function(){ startSmart(this); };
  if ($("#bankAll")) $("#bankAll").onclick = function(){ startBankTest(this); };
}

/* ===== HOME ===== */
function homeHTML(){
  var h = '<div class="card welcome hero-split"><div class="hero-text"><h1>Practise for your <em>exam</em>.</h1><p>Free. No sign-up. Works for every NOUN course.</p>';
  h += '<ol class="steps"><li><b>Type your course code</b> below, for example <span class="mono">GST101</span>.</li><li>Tap <b>Start practice test</b>, then pick <b>Real exam mode</b> (timed) or <b>Study mode</b>.</li><li>See your score and the <b>right answer</b> to every question.</li></ol>';
  h += '<label class="f big-search"><span>Your course code or title</span><input type="search" id="gQ" autocomplete="off" autocapitalize="characters" enterkeyhint="search" placeholder="e.g. GST101"></label>';
  h += '<div class="common"><span class="muted">Courses every student takes:</span>' + COMMON.map(function(k){ return '<button class="chip-btn" data-pick="' + k + '">' + k + '</button>'; }).join("") + '</div>';
  h += '</div><div class="hero-art" aria-hidden="true"><div class="book3d"><div class="book"><b class="bk-shadow"></b><b class="bk-cv bk-cl"></b><b class="bk-cv bk-cr"></b><b class="bk-pg bk-l"><b class="bk-o"><i class="t"></i><i></i><i></i><i></i><i class="g"></i><i></i><i></i><i></i><b class="bk-rib"></b></b></b><b class="bk-pg bk-r"><b class="bk-o"><i class="t"></i><i class="op"></i><i class="op ok"></i><i class="op"></i><i class="op"></i></b></b><b class="bk-flip"><b class="bk-fi"></b><b class="bk-fi bk-back"></b><b class="bk-fo"><b class="bk-face"><i class="t"></i><i class="op"></i><i class="op ok"></i><i class="op"></i><i class="op"></i></b><b class="bk-face bk-back"><i class="t"></i><i></i><i></i><i></i><i class="g"></i><i></i><i></i><i></i></b></b></b></div></div></div></div><p id="gStatus" class="sr-only" aria-live="polite"></p><div id="gOut" class="g-out"></div>';
  h += statsHTML();
  h += '<div class="bento"><section id="bankSec" class="b-full"></section>';
  h += '<section id="mineSec" class="b-main">' + mineHTML() + '</section>';
  var shareMsg = "Free practice tests for every NOUN course. Type your course code and start: " + SITE_URL;
  h += '<section class="b-side"><div class="card share-site share-home"><p class="share-kicker">Study with friends</p><h2 class="h-sm">Know someone writing NOUN exams?</h2><p class="share-sub">Send them the site. It is free for everyone.</p><div class="share-bubble" aria-hidden="true">' + esc(shareMsg) + '</div>' + waBtn(shareMsg, "Share on WhatsApp") + '</div></section>';
  h += '<section class="b-full"><a class="card cg-promo" href="#/cgpa"><span class="cg-promo-ic" aria-hidden="true">5.0</span><span class="cg-promo-t"><b>CGPA calculator</b><span>Work out your GPA and new CGPA on the 5-point scale. Saved on this phone.</span></span><span class="cg-promo-go" aria-hidden="true">Open →</span></a></section>';
  if (S.attempts.length) h += '<section class="b-full"><h2>My recent tests</h2>' + historyHTML(S.attempts.slice(-8).reverse()) + '</section>';
  h += '<section class="b-full"><details class="card small faq"><summary aria-expanded="false"><h2>Questions people ask</h2></summary>';
  h += '<p class="muted"><b>Do I need to log in?</b> No. Your answers and scores are kept on this phone only.</p>';
  h += '<p class="muted"><b>Do you collect my data?</b> No. We do not count visits or track you, and your answers and scores stay on your phone. We only see a problem report or message if you choose to send it on WhatsApp. (See the Privacy note at the bottom of the page.)</p>';
  h += '<p class="muted"><b>What is the difference between the two modes?</b> Real exam mode is timed and shows your score and answers at the end, like the real exam. Study mode shows the right answer after each question so you learn as you go.</p>';
  h += '<p class="muted"><b>Where do the questions come from?</b> From the course material for each course, plus real past questions where we have them. Always check with your own course material.</p>';
  h += '<p class="muted"><b>Can I use it without data?</b> After your first visit, pages you opened also work offline.</p>';
  h += '<p class="muted" style="margin-bottom:0"><b>Is this NOUN\'s website?</b> No. It is a free, unofficial study site made by students.</p></details></section></div>';
  return h;
}
/* ---------- real numbers for the home page, counted from the loaded data ---------- */
var STAT_LABELS = [["courses listed", "c"], ["courses with a practice test", "t"], ["practice questions", "q"], ["past-question papers linked", "p"]];
function statsHTML(){
  return '<ul class="stats" id="homeStats" aria-label="What Study Desk has">' + STAT_LABELS.map(function(x){ return '<li><b data-stat="' + x[1] + '">…</b><span>' + x[0] + '</span></li>'; }).join("") + '</ul>';
}
// Rounds down so the figure is never more than the real count: 3,168 shows as 3,100+.
function statNum(n){ if (n < 1000) return String(n); return String(Math.floor(n / 100) * 100).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "+"; }
function statsFill(){
  var box = $("#homeStats"), L = window.LIB; if (!box || !L || !QB) return;
  prepLib();
  var tests = 0, qs = 0, pq = 0, seen = {};
  L.c.forEach(function(r){ pq += r[3].length; seen[r[0]] = 1; if (hasTest(r[0])){ tests++; qs += testSize(r[0]); } });
  Object.keys(QB).forEach(function(k){ if (!seen[k]){ tests++; qs += testSize(k); } });
  var v = { c: L.c.length, t: tests, q: qs, p: pq };
  $all("[data-stat]", box).forEach(function(el){ el.textContent = statNum(v[el.getAttribute("data-stat")]); });
  box.classList.add("on");
}
function mineHTML(){
  if (!S.mine.length) return '<div class="card mine-empty"><span class="me-star" aria-hidden="true">☆</span><div class="me-body"><h2 class="h-sm">My courses</h2><p>Tap <b>☆ Save</b> on any course and it will wait for you here every time you come back.</p><p class="muted small-t">Saved courses stay on this phone only.</p><a class="btn" href="#/library">Browse all courses</a></div></div>';
  if (!window.LIB || !window.LIB.by || !QB) return '<h2>My courses</h2>' + loadingHTML("Loading your courses…");
  return '<h2>My courses</h2><div class="grid g-courses">' + S.mine.map(function(m){ return courseCard(m[0], m[1], { mine: true }); }).join("") + '</div>';
}
function refreshMine(){ var el = $("#mineSec"); if (el) el.innerHTML = mineHTML(); }
function waBtn(text, label){ return '<a class="btn wa" href="https://wa.me/?text=' + encodeURIComponent(text) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + '</a>'; }

/* ===== CGPA CALCULATOR (5-point scale; kept on this phone only) ===== */
var CG_KEY = "sd-cgpa";
var CG_GRADES = [["A", 5, "70–100"], ["B", 4, "60–69"], ["C", 3, "50–59"], ["D", 2, "45–49"], ["E", 1, "40–44"], ["F", 0, "0–39"]];
var CG_CLASSES = [[4.5, "First Class", "4.50–5.00"], [3.5, "Second Class Upper", "3.50–4.49"], [2.4, "Second Class Lower", "2.40–3.49"], [1.5, "Third Class", "1.50–2.39"], [1, "Pass", "1.00–1.49"]];
var CG = null;
function cgLoad(){
  if (CG) return CG;
  var d = null;
  try { d = JSON.parse(localStorage.getItem(CG_KEY) || "null"); } catch (e){ d = null; }
  var rows = d && Array.isArray(d.rows) ? d.rows.filter(function(r){ return r && typeof r === "object"; }).slice(0, 40).map(function(r){
    var u = +r.u; return { c: String(r.c || "").slice(0, 10), u: u >= 1 && u <= 6 ? Math.round(u) : 3, g: cgPoint(r.g) == null ? "" : r.g };
  }) : [];
  if (!rows.length) rows = [{ c: "", u: 3, g: "" }, { c: "", u: 3, g: "" }, { c: "", u: 2, g: "" }];
  CG = { rows: rows, pc: d && d.pc != null ? String(d.pc).slice(0, 6) : "", pu: d && d.pu != null ? String(d.pu).slice(0, 4) : "" };
  return CG;
}
function cgSave(){ try { localStorage.setItem(CG_KEY, JSON.stringify(CG)); } catch (e){} }
function cgPoint(g){ for (var i = 0; i < CG_GRADES.length; i++) if (CG_GRADES[i][0] === g) return CG_GRADES[i][1]; return null; }
function cgClass(v){ for (var i = 0; i < CG_CLASSES.length; i++) if (v >= CG_CLASSES[i][0]) return CG_CLASSES[i][1]; return "Below pass"; }
function cg2(v){ return Math.round(v * 100) / 100; }
// Works out this semester's GPA and, when earlier results are given, the new CGPA.
function cgCalc(){
  var pts = 0, units = 0, n = 0;
  CG.rows.forEach(function(r){ var p = cgPoint(r.g); if (p == null) return; pts += p * r.u; units += r.u; n++; });
  var pc = parseFloat(CG.pc), pu = parseInt(CG.pu, 10);
  var prev = pc >= 0 && pc <= 5 && pu > 0 && pu <= 400;
  var out = { n: n, units: units, gpa: units ? cg2(pts / units) : null, prev: prev, totalUnits: units + (prev ? pu : 0) };
  out.cgpa = prev ? cg2((pts + pc * pu) / (units + pu)) : out.gpa;
  if (CG.pc !== "" && !(pc >= 0 && pc <= 5)) out.bad = "Your CGPA so far must be between 0.00 and 5.00.";
  else if (CG.pc !== "" && CG.pu === "") out.bad = "Add your total units so far, so your old CGPA can be counted.";
  else if (CG.pu !== "" && !(pu > 0 && pu <= 400)) out.bad = "Units so far must be a whole number between 1 and 400.";
  return out;
}
function cgRowHTML(r, i){
  var uOpts = [1, 2, 3, 4, 5, 6].map(function(u){ return '<option value="' + u + '"' + (r.u === u ? " selected" : "") + '>' + u + '</option>'; }).join("");
  var gOpts = '<option value=""' + (r.g ? "" : " selected") + '>Pick</option>' + CG_GRADES.map(function(g){ return '<option value="' + g[0] + '"' + (r.g === g[0] ? " selected" : "") + '>' + g[0] + ' (' + g[1] + ')</option>'; }).join("");
  return '<li class="cg-row" data-i="' + i + '"><label class="cg-f cg-code"><span>Course' + (i ? "" : " (optional)") + '</span><input data-k="c" value="' + esc(r.c) + '" maxlength="10" autocomplete="off" autocapitalize="characters" placeholder="e.g. GST101"></label>'
    + '<label class="cg-f"><span>Units</span><select data-k="u">' + uOpts + '</select></label>'
    + '<label class="cg-f"><span>Grade</span><select data-k="g">' + gOpts + '</select></label>'
    + '<button type="button" class="cg-del" data-del="' + i + '" aria-label="Remove course ' + (i + 1) + '"' + (CG.rows.length < 2 ? " disabled" : "") + '>×</button></li>';
}
function cgHTML(){
  cgLoad();
  var h = '<div class="cgpa"><div class="card cg-head"><p class="share-kicker">Free tool</p><h1>CGPA calculator</h1><p class="muted">Pick the units and grade for each course you took this semester. Add your CGPA so far to see your new CGPA. It works on the 5-point scale and is saved on this phone only.</p></div>';
  h += '<div class="cg-grid"><div class="card cg-in"><h2 class="h-sm">This semester</h2><ol class="cg-rows" id="cgRows">' + CG.rows.map(cgRowHTML).join("") + '</ol>';
  h += '<div class="row"><button type="button" class="btn" id="cgAdd">+ Add course</button><button type="button" class="btn ghost" id="cgClear">Start over</button></div>';
  h += '<details class="cg-prev"' + (CG.pc || CG.pu ? " open" : "") + '><summary>Add my results from past semesters</summary><div class="cg-prev-f"><label class="cg-f"><span>CGPA so far</span><input id="cgPc" inputmode="decimal" maxlength="5" placeholder="e.g. 3.62" value="' + esc(CG.pc) + '"></label><label class="cg-f"><span>Total units so far</span><input id="cgPu" inputmode="numeric" maxlength="3" placeholder="e.g. 48" value="' + esc(CG.pu) + '"></label></div><p class="muted small-t">Both numbers are on your result slip or student portal.</p></details></div>';
  h += '<div class="card cg-out" id="cgOut" aria-live="polite"></div></div>';
  h += '<div class="card cg-ref"><h2 class="h-sm">How it is worked out</h2><p class="muted">Each course gives grade points × units. Add them up and divide by the total units. Your CGPA does the same across every semester.</p><div class="cg-tables"><table class="cg-t"><caption>Grade points</caption><thead><tr><th>Score</th><th>Grade</th><th>Points</th></tr></thead><tbody>' + CG_GRADES.map(function(g){ return '<tr><td>' + g[2] + '</td><td>' + g[0] + '</td><td>' + g[1] + '</td></tr>'; }).join("") + '</tbody></table>';
  h += '<table class="cg-t"><caption>Class of degree</caption><thead><tr><th>CGPA</th><th>Class</th></tr></thead><tbody>' + CG_CLASSES.map(function(c){ return '<tr><td>' + c[2] + '</td><td>' + c[1] + '</td></tr>'; }).join("") + '</tbody></table></div>';
  h += '<p class="cg-warn"><b>Unofficial.</b> This uses the usual Nigerian 5-point scale. The NUC has announced changes (pass mark at 45 and no Pass degree), and schools are moving to it at different times, so the E grade and the Pass class may no longer apply to you. Always check your own student handbook or portal result.</p></div></div>';
  return h;
}
function cgOutFill(){
  var el = $("#cgOut"); if (!el) return;
  var r = cgCalc(), h = "";
  if (!r.n){ el.innerHTML = '<h2 class="h-sm">Your result</h2><p class="cg-empty">Pick a grade for at least one course to see your GPA.</p>'; return; }
  var main = r.cgpa, label = r.prev ? "New CGPA" : "GPA this semester";
  h += '<h2 class="h-sm">Your result</h2><p class="cg-big"><b>' + main.toFixed(2) + '</b><span>' + label + ' · out of 5.00</span></p><p class="cg-class">' + esc(cgClass(main)) + '</p>';
  h += '<dl class="cg-dl"><div><dt>GPA this semester</dt><dd>' + r.gpa.toFixed(2) + '</dd></div><div><dt>Units this semester</dt><dd>' + r.units + '</dd></div>' + (r.prev ? '<div><dt>Total units</dt><dd>' + r.totalUnits + '</dd></div>' : "") + '</dl>';
  if (r.bad) h += '<p class="cg-bad">' + esc(r.bad) + '</p>';
  var msg = "My " + (r.prev ? "CGPA" : "GPA") + " is " + main.toFixed(2) + " (" + cgClass(main) + "). Work out yours free on Study Desk: " + SITE_URL + "#/cgpa";
  h += waBtn(msg, "Share on WhatsApp");
  el.innerHTML = h;
}
function cgBind(){
  cgLoad();
  var list = $("#cgRows");
  function redraw(){ list.innerHTML = CG.rows.map(cgRowHTML).join(""); cgOutFill(); }
  function edit(e){
    var t = e.target, k = t.getAttribute("data-k"), li = t.closest(".cg-row"); if (!k || !li) return;
    var r = CG.rows[+li.getAttribute("data-i")]; if (!r) return;
    if (k === "u") r.u = +t.value; else if (k === "g") r.g = t.value; else r.c = t.value.slice(0, 10);
    cgSave(); if (k !== "c") cgOutFill();
  }
  list.addEventListener("input", edit); list.addEventListener("change", edit);
  list.addEventListener("click", function(e){
    var b = e.target.closest("[data-del]"); if (!b || CG.rows.length < 2) return;
    CG.rows.splice(+b.getAttribute("data-del"), 1); cgSave(); redraw();
    var f = $all(".cg-del", list); if (f.length) f[Math.min(+b.getAttribute("data-del"), f.length - 1)].focus();
  });
  $("#cgAdd").onclick = function(){
    if (CG.rows.length >= 40){ toast("That is the most courses for one semester."); return; }
    CG.rows.push({ c: "", u: 3, g: "" }); cgSave(); redraw();
    var ins = $all(".cg-row input", list); ins[ins.length - 1].focus();
  };
  $("#cgClear").onclick = function(){
    if (!confirm("Clear every course and your past results on this calculator?")) return;
    CG = { rows: [{ c: "", u: 3, g: "" }, { c: "", u: 3, g: "" }, { c: "", u: 2, g: "" }], pc: "", pu: "" }; cgSave();
    $("#cgPc").value = ""; $("#cgPu").value = ""; redraw();
  };
  $("#cgPc").oninput = function(){ CG.pc = this.value.trim(); cgSave(); cgOutFill(); };
  $("#cgPu").oninput = function(){ CG.pu = this.value.trim(); cgSave(); cgOutFill(); };
  cgOutFill();
}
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
    return '<tr><td>' + fmtDate(a.date) + '</td><td class="mono">' + (a.kind === "smart" ? "Smart review" : a.codes.length > 1 ? "Mixed (" + a.codes.length + ")" : esc(a.codes[0])) + '</td><td class="mono">' + a.correct + '/' + a.total + ' · ' + a.pct + '%</td><td class="mono" style="color:' + (g === "F" ? "var(--bad)" : "var(--good)") + '">' + g + '</td></tr>';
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
function practiceHTML(c){
  var n = c.mcq.length + c.fib.length, pq = pqCount(c), nb = bankKeys(c.code).length, wm = weakMods(c.code), nw = wm.length ? weakCount(c, wm) : 0;
  var h = '<div class="grid g-2"><div class="card"><h2>Start a practice test</h2><p class="muted small-t">' + plural(c.mcq.length, "multiple-choice", "multiple-choice") + ' and ' + c.fib.length + ' fill-in-the-gap questions' + (pq ? ', including <b>' + pq + ' real past questions</b>' : "") + '.</p>';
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
// sel: question keys (kinds "bank" and "smart") or "CODE|topic" strings (kind "weak").
function startExam(codes, count, minutes, kind, mode, sel){
  var items = [], want = {};
  (sel || []).forEach(function(k){ want[k] = 1; });
  codes.forEach(function(code){
    var c = BY[code];
    var keep = function(isPq, key, mod){ return kind === "smart" ? !!want[key] && !(want[key] = 0) : kind === "bank" ? !!want[key] : kind === "weak" ? !!want[code + "|" + mod] : kind === "pq" ? isPq : kind === "orig" ? !isPq : true; };
    if (kind !== "fib") c.mcq.forEach(function(m){
      var key = qKey(code, "mcq", m[1]);
      if (!keep(!!m[5], key, m[0])) return;
      var order = shuffle(m[2].map(function(_, i){ return i; }));
      items.push({ t: "mcq", code: code, mod: m[0], q: m[1], opts: order.map(function(i){ return m[2][i]; }), ans: order.indexOf(m[3]), exp: m[4] || "", pq: !!m[5], key: key });
    });
    if (kind !== "mcq") c.fib.forEach(function(f){ var key = qKey(code, "fib", f[1]); if (keep(!!f[4], key, f[0])) items.push({ t: "fib", code: code, mod: f[0], q: f[1], acc: f[2], exp: f[3] || "", pq: !!f[4], key: key }); });
  });
  if (!items.length){ modal("No questions", "There are no questions of that type for this course. Pick another question type.", [{ label: "OK" }]); return; }
  items = shuffle(items);
  if (kind === "bank") items.sort(function(a, b){ return (S.bank[a.key] ? S.bank[a.key].due : Infinity) - (S.bank[b.key] ? S.bank[b.key].due : Infinity); }); // most overdue first
  if (count && count < items.length) items = items.slice(0, count);
  if (kind === "smart"){ // due mistakes first, each question says why it is here
    items.forEach(function(it){ it.why = S.bank[it.key] ? "due" : "weak"; });
    items.sort(function(a, b){ return (a.why === "weak") - (b.why === "weak"); });
  } else items.sort(function(a, b){ return (a.t === "fib") - (b.t === "fib"); });
  minutes = Math.max(1, Math.min(180, +minutes || 30));
  mode = mode === "study" ? "study" : "exam";
  if (kind !== "smart"){ S.mode = mode; save(); } // a review does not change the mode you chose for tests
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
// Study mode: note how long the answer took, before the time spent reading the explanation.
function lockQ(){ logTime(); X.took = X.took || {}; X.took[X.cur] = X.time[X.cur]; X.locked[X.cur] = true; }
function clearRun(){ try { localStorage.removeItem(RUN_KEY); } catch(e){} }
function loadRun(){
  try { var r = JSON.parse(localStorage.getItem(RUN_KEY) || "null"); return r && r.v === 1 && r.x && r.x.items && r.x.items.length && !r.x.done ? r : null; } catch(e){ return null; }
}
function offerResume(){
  var r = loadRun(); if (!r) return;
  var x = r.x, n = x.items.length, done = x.ans.filter(function(a){ return a !== null && a !== ""; }).length, s = Math.ceil(r.left / 1000);
  var name = x.kind === "smart" ? "smart review" : x.codes.length > 1 ? "mixed test (" + x.codes.length + " courses)" : x.codes[0] + " test";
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
function examTitle(){ var c = BY[X.codes[0]]; if (X.kind === "smart") return "Smart review"; if (X.kind === "bank") return "Mistake review" + (X.codes.length === 1 ? " · " + X.codes[0] : ""); if (X.kind === "weak") return X.codes[0] + " · Weak topics"; return X.codes.length > 1 ? "Mixed test · " + X.codes.length + " courses" : X.codes[0] + " · " + (c ? c.title : ""); }
function examHTML(){
  var it = X.items[X.cur], i = X.cur, n = X.items.length, answered = X.ans.filter(function(a){ return a !== null && a !== ""; }).length;
  var h = '<h1 class="sr-only">Practice test: ' + esc(examTitle()) + '</h1>';
  h += '<div class="exam-bar"><strong class="eb-title">' + esc(examTitle()) + '</strong><span class="tag eb-mode">' + (X.instant ? "Study mode" : "Real exam mode") + '</span><span class="spacer"></span>';
  h += '<span class="eb-count" aria-label="Answered"><span id="ansCount">' + answered + '</span>/' + n + '<span class="eb-lbl"> answered</span></span>';
  h += '<span class="timer" id="timer" role="timer" aria-label="Time left">--:--</span><button class="btn small" id="calcBtn" aria-expanded="false" aria-controls="calc" aria-label="Calculator"><span class="cb-l">Calculator</span><span class="cb-s" aria-hidden="true">Calc</span></button><button class="btn small primary" id="submitBtn">Finish</button><button class="btn small" id="quitBtn">Quit</button>';
  h += '<div class="bar"><i id="ansBar" style="width:' + pct(answered, n) + '%"></i></div></div>';
  h += '<div class="exam"><div class="card">';
  h += '<div class="row q-head"><h2 class="qnum">Question ' + (i + 1) + ' of ' + n + ' · ' + (it.t === "mcq" ? "Multiple choice" : "Fill in the gap") + (X.codes.length > 1 ? " · " + esc(it.code) : "") + (it.pq ? ' <span class="tag pq">Past question</span>' : "") + (it.why ? ' <span class="tag why-' + it.why + '">' + (it.why === "due" ? "You missed this before" : "Weak topic") + '</span>' : "") + '</h2><div class="row q-marks"><button class="btn small" id="unsureBtn" aria-pressed="' + !!X.unsure[i] + '">' + (X.unsure[i] ? "✓ Not sure" : "Not sure") + '</button><button class="btn small" id="flagBtn" aria-pressed="' + X.flag[i] + '">' + (X.flag[i] ? "Unflag" : "Flag for review") + '</button></div></div>';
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
  var correct = 0, mods = {};
  X.res = X.items.map(function(it, k){
    var a = X.ans[k], ok = it.t === "mcq" ? a === it.ans : fibCorrect(a, it.acc);
    if (ok) correct++;
    var key = it.code + "|" + it.mod; mods[key] = mods[key] || [0, 0]; mods[key][1]++; if (ok) mods[key][0]++;
    return ok;
  });
  var now = Date.now(), bk = { add: 0, again: 0, up: 0, out: 0 }, back = {}, was = {};
  Object.keys(mods).forEach(function(k){ var e = S.skill[k]; was[k] = e && e.n >= 2 ? { p: skillPct(e), w: skillWeak(e) } : null; });
  // Topic scores first: they need to know which questions were already in the bank.
  X.items.forEach(function(it, k){ skillUpdate(it, X.ans[k], X.res[k], X.unsure && X.unsure[k], X.took && X.took[k] || X.time && X.time[k], now); });
  skillTrim();
  X.items.forEach(function(it, k){ var r = bankUpdate(it, X.ans[k], X.res[k], X.unsure && X.unsure[k], now); if (r) bk[r]++; if (r && r !== "out"){ var d = Math.round((S.bank[it.key].due - now) / DAY); back[d] = (back[d] || 0) + 1; } });
  bankTrim(); X.bank = bk; X.back = back;
  // Show topics that were weak or are weak now, weakest first.
  X.move = Object.keys(mods).map(function(k){ var e = S.skill[k]; return e && e.n >= 2 && (skillWeak(e) || was[k] && was[k].w) ? { k: k, b: was[k] ? was[k].p : null, a: skillPct(e), w: skillWeak(e) } : null; }).filter(Boolean).sort(function(a, b){ return a.a - b.a; }).slice(0, 6);
  var attempt = { date: Date.now(), codes: X.codes, total: X.items.length, correct: correct, pct: pct(correct, X.items.length), used: Math.round((Math.min(Date.now(), X.endAt) - X.start) / 1000), mods: mods, kind: X.kind };
  X.attempt = attempt;
  S.attempts.push(attempt); if (S.attempts.length > 200) S.attempts = S.attempts.slice(-200);
  save();
  X.timeUp = timeUp;
  go({ name: "result", filter: "all" });
}

/* ===== RESULT ===== */
function reviseLink(code, label){
  if (PACKS[code]) return '<a class="btn primary" href="#/course/' + code + '/notes">' + esc(label) + '</a>';
  return '<a class="btn primary" href="#/read/' + esc(code) + '">' + esc(label) + '</a>';
}
function reportText(it, reason){
  var m = BY[it.code] && BY[it.code].modules ? BY[it.code].modules[it.mod] : null;
  var cut = function(t, n){ var a = Array.from(t); return a.length > n ? a.slice(0, n).join("") + "…" : t; };
  var t = "Study Desk question report\nProblem: " + reason + "\nCourse: " + it.code + " · " + (m ? m[0] : "Topic " + (it.mod + 1)) + "\n\nQ: " + cut(it.q, 400) + "\n";
  if (it.t === "mcq") t += it.opts.map(function(o, k){ return "ABCD"[k] + ". " + cut(o, 150); }).join("\n") + "\nMarked answer: " + "ABCD"[it.ans];
  else t += "Marked answer: " + it.acc.join(" / ");
  return t + "\n\nDetails (optional): ";
}
function reportHref(it, reason){
  if (REPORT_WA) return "https://wa.me/" + REPORT_WA + "?text=" + encodeURIComponent(reportText(it, reason));
  return reportURL(it, reason);
}
function reportURL(it, reason){
  var m = BY[it.code] && BY[it.code].modules ? BY[it.code].modules[it.mod] : null;
  var body = "Course: " + it.code + "\nTopic: " + (m ? m[0] : "Topic " + (it.mod + 1)) + "\n\nQuestion: " + it.q + "\n";
  if (it.t === "mcq") body += it.opts.map(function(o, k){ return "ABCD"[k] + ". " + o; }).join("\n") + "\n\nMarked answer: " + "ABCD"[it.ans];
  else body += "\nMarked answer: " + it.acc.join(" / ");
  var cut = function(t, n){ var a = Array.from(t); return a.length > n ? a.slice(0, n).join("") + "…" : t; };
  body = cut(body, 1500);
  // keep the encoded link short enough for GitHub (non-Latin text grows a lot when encoded)
  while (encodeURIComponent(body).length > 6000) body = cut(body, Math.floor(Array.from(body).length * 0.8));
  body += "\n\nWhat is wrong:\n";
  if (reason) body = "Problem: " + reason + "\n" + body;
  return "https://github.com/Victorralp/noun-study-desk/issues/new?title=" + encodeURIComponent((reason || "Wrong question") + ": " + it.code + " – " + cut(it.q, 60)) + "&body=" + encodeURIComponent(body);
}
// What this test changed: topic scores before and after, and when the mistakes come back.
function planHTML(){
  var bk = X.bank || {}, back = X.back || {}, mv = X.move || [], h = "", bits = [];
  if (bk.add) bits.push("<b>" + bk.add + "</b> new");
  if (bk.again) bits.push("<b>" + bk.again + "</b> missed again");
  if (bk.up) bits.push("<b>" + bk.up + "</b> right, one step closer");
  if (bk.out) bits.push("<b>" + bk.out + "</b> learnt and removed");
  if (!bits.length && !mv.length) return "";
  h += '<div class="card bank-res"><h2 class="h-sm">Your review plan</h2>';
  if (bits.length) h += '<p>Mistakes: ' + bits.join(" · ") + '.</p>';
  var when = [[1, "tomorrow"], [3, "in 3 days"], [7, "in 7 days"]].filter(function(x){ return back[x[0]]; }).map(function(x){ return "<b>" + back[x[0]] + "</b> " + x[1]; });
  if (when.length) h += '<p>Coming back: ' + when.join(" · ") + '.</p>';
  if (mv.length){
    h += '<h3 class="h-sm">Your topics</h3><ul class="weak-list">' + mv.map(function(m){
      var d = m.b === null ? "New: " + m.a + "%" : m.b + "% → " + m.a + "%", cls = m.b === null || m.a === m.b ? "" : m.a > m.b ? " up" : " down", code = m.k.split("|")[0];
      return '<li><div class="wk-top"><span class="wk-n"><span class="mono">' + esc(code) + '</span> · ' + esc(topicName(m.k)) + '</span><b class="mono' + cls + '">' + d + '</b></div>' + skillBar(m.a) + (m.w ? '<p class="muted small-t">' + topicTip(S.skill[m.k] || skNew()) + ' <a href="' + esc(reviseHref(code)) + '">Revise ' + esc(code) + '</a></p>' : m.b !== null && m.b < SK_WEAK * 100 ? '<p class="muted small-t">No longer a weak topic. Well done.</p>' : "") + '</li>';
    }).join("") + '</ul><p class="muted small-t">This score follows your latest answers most, so it moves as you practise.</p>';
  }
  return h + '<p class="muted small-t">Your next smart review is on the home page.</p></div>';
}
function resultHTML(){
  var a = X.attempt, g = grade(a.pct), one = X.codes.length === 1 ? X.codes[0] : null;
  var h = '<a class="btn small back-home" href="#/">← Home</a><div class="page-head"><h1>Your result' + (one ? " · " + esc(one) : "") + '</h1></div>';
  if (X.timeUp) h += '<div class="notice">Time up. Your test was finished automatically.</div>';
  h += '<div class="card"><div class="score-ring"><div class="grade ' + (g === "F" ? "f" : "") + '">' + g + '</div><div><div class="big">' + a.pct + '%</div><div class="muted">' + a.correct + ' of ' + a.total + ' correct · ' + Math.floor(a.used / 60) + 'm ' + (a.used % 60) + 's used · ' + (X.instant ? "Study mode" : "Real exam mode") + '</div></div><span class="spacer"></span><div class="row"><button class="btn" id="retry">' + (X.kind === "smart" ? "Another round" : "Retake") + '</button>' + (one ? reviseLink(one, "Revise " + one) : "") + '</div></div></div>';
  h += planHTML();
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
    if (it.t === "mcq"){ yours = given === null ? "No answer" : "ABCD"[given] + ". " + it.opts[given]; right = "ABCD"[it.ans] + ". " + it.opts[it.ans]; }
    else { yours = given ? given : "No answer"; right = it.acc[0]; }
    var t = Math.round((tm[k] || 0) / 1000);
    h += '<div class="rv ' + (ok ? "" : "wrong") + '"><div class="qnum">Q' + (k + 1) + ' · ' + esc(it.code) + ' · ' + (ok ? "Correct" : "Wrong") + (tm.length ? ' · <span class="rv-time">' + (t >= 60 ? Math.floor(t / 60) + "m " + (t % 60) + "s" : t + "s") + '</span>' : "") + (tm[k] > slow ? ' <span class="tag slow">Slow</span>' : "") + (uns[k] ? ' <span class="tag uns">Not sure</span>' : "") + (it.pq ? ' <span class="tag pq">Past question</span>' : "") + '</div><div class="rv-q">' + esc(it.q) + '</div>';
    if (!ok) h += '<div class="small-t">Your answer: <span class="yours">' + esc(yours) + '</span></div>';
    h += '<div class="small-t">Answer: <span class="right">' + esc(right) + '</span>' + (it.t === "fib" && it.acc.length > 1 ? ' <span class="muted">(also accepted: ' + esc(it.acc.slice(1).join(", ")) + ')</span>' : "") + '</div>';
    if (it.exp) h += '<div class="muted small-t">' + esc(it.exp) + '</div>';
    if (!ok){ var sv = (S.myCards[it.code] || []).some(function(x){ return x[0] === it.q; }); h += '<button class="btn small rv-card" data-mk="' + k + '"' + (sv ? ' disabled>Saved as flashcard' : '>Save as flashcard') + '</button>'; }
    h += '<button type="button" class="rv-report" data-rp="' + k + '" aria-expanded="false" aria-controls="rp' + k + '">⚑ Report a problem with this question</button><div class="rp-panel" id="rp' + k + '" hidden></div>';
    h += '</div>';
  });
  return h + '</section>';
}

/* ===== ALL COURSES (library) ===== */
var libShown = 50;
function libPrefix(code){ var m = /^[A-Z]+/.exec(code); return m ? m[0] : code; }
function libraryHTML(){
  var h = '<a class="btn small back-home" href="#/">← Home</a>';
  h += '<div class="page-head"><h1>All courses</h1><p class="muted">Course material and past question papers for every course code. The PDF files open on <a href="https://puredu.net/noun-e-courseware" target="_blank" rel="noopener noreferrer">puredu.net</a>.</p></div>';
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
  if (view.name === "cgpa") cgBind();

  if (view.name === "home"){
    refreshBank();
    var gq = $("#gQ"), gt = null;
    $all("[data-pick]").forEach(function(b){ b.onclick = function(){ gq.value = b.getAttribute("data-pick"); guestFill(); var o = $("#gOut"); if (o) o.scrollIntoView({ block: "nearest", behavior: "smooth" }); }; });
    gq.oninput = function(){ clearTimeout(gt); gt = setTimeout(guestFill, 120); };
    loadAll().then(function(){ if (view.name !== "home") return; refreshMine(); guestFill(); statsFill(); }, function(){
      var sb = $("#homeStats"); if (sb) sb.remove();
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
    if (view.tab === "practice"){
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
      if (X.instant) lockQ();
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
      lockQ(); render(); return true;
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
    $all(".rv-report").forEach(function(b){ b.onclick = function(){
      var k = +b.getAttribute("data-rp"), it = X.items[k], pn = $("#rp" + k), open = pn.hidden;
      pn.hidden = !open; b.setAttribute("aria-expanded", open ? "true" : "false");
      if (!open || pn.innerHTML) return;
      var via = REPORT_WA ? "WhatsApp" : "GitHub";
      pn.innerHTML = '<p class="rp-h">What is wrong with Q' + (k + 1) + '?</p><div class="rp-chips" role="radiogroup" aria-label="Problem type">' + REPORT_REASONS.map(function(r, i){ return '<button type="button" class="rp-chip" role="radio" aria-checked="' + (i ? "false" : "true") + '" data-r="' + i + '">' + esc(r) + '</button>'; }).join("") + '</div><div class="rp-actions"><a class="btn small rp-send' + (REPORT_WA ? " wa" : "") + '" target="_blank" rel="noopener noreferrer">Send report on ' + via + '</a><button type="button" class="btn small ghost rp-copy">Copy report</button></div><p class="muted small-t rp-note">' + (REPORT_WA ? "Opens WhatsApp with the question already typed in. Just tap send." : "Opens a prefilled report on GitHub (free account needed). Or copy it and send it any way you like.") + '</p>';
      var reason = REPORT_REASONS[0], send = pn.querySelector(".rp-send");
      var sync = function(){ send.href = reportHref(it, reason); };
      sync();
      $all(".rp-chip", pn).forEach(function(c){ c.onclick = function(){ reason = REPORT_REASONS[+c.getAttribute("data-r")]; $all(".rp-chip", pn).forEach(function(o){ o.setAttribute("aria-checked", o === c ? "true" : "false"); }); sync(); }; });
      send.addEventListener("click", function(){ toast("Thanks. Reports help fix the question bank."); });
      pn.querySelector(".rp-copy").onclick = function(){
        var txt = reportText(it, reason);
        var done = function(){ toast("Report copied. Paste it into any chat."); };
        var legacy = function(){
          var ta = document.createElement("textarea");
          ta.value = txt; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
          document.body.appendChild(ta); ta.select();
          var ok = false; try { ok = document.execCommand("copy"); } catch (e) {}
          document.body.removeChild(ta);
          toast(ok ? "Report copied. Paste it into any chat." : "Could not copy on this browser.");
        };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, legacy);
        else legacy();
      };
    }; });
    $all(".rv-card").forEach(function(b){ b.onclick = function(){ var it = X.items[+b.getAttribute("data-mk")]; if (saveMyCard(it)) toast("Saved. It is due today in your " + it.code + " flashcards."); b.disabled = true; b.textContent = "Saved as flashcard"; }; });
    $("#retry").onclick = function(){
      if (X.kind === "smart"){ startSmart(this); return; }
      var x = X, btn = this; btn.disabled = true; btn.textContent = "Loading…";
      // After a resumed test the course packs may not be loaded yet.
      Promise.all(x.codes.map(function(c){ return BY[c] ? BY[c] : loadCourse(c); })).then(function(){ startExam(x.codes, x.items.length, x.minutes, x.kind || "mix", x.instant ? "study" : "exam", x.sel); }, function(){ btn.disabled = false; btn.textContent = "Retake"; modal("Could not load the course", "Check your connection and try again.", [{ label: "OK", cls: "primary" }]); });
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
var ua = navigator.userAgent || "";
var isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
var standalone = navigator.standalone === true || !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
if (ib){
  if (isIOS && !standalone) ib.hidden = false;
  window.addEventListener("beforeinstallprompt", function(e){ e.preventDefault(); installEvt = e; ib.hidden = false; });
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
})();
