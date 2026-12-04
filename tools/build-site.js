/* Build step for Study Desk.
   node tools/build-site.js
   - Question sources are PRIVATE and live outside this public repo, in ../../site-private-src
     (js/data.js, js/packs, js/past-questions.js, js/explain.js, qb-p/PRE.json). Override with env STUDY_PRIVATE.
   - Writes one lazy file per course, js/c/CODE.js (notes, cards, guide; NO questions).
   - Writes qb/n/PRE.json (titles + topics only) for generated banks.
   - Writes the paid question bank to ../../qbank-private/PRE.json(.gz): { CODE: { mcq, fib } }.
     The server (/qb/bank) serves it; it must never be copied into this repo.
   - Writes js/core.js = small course manifest + src/app.js, minified with terser when available.
   - Cleans the course titles in js/library.js (safe to run again: the result does not change). */
"use strict";
var fs = require("fs"), path = require("path"), vm = require("vm"), cp = require("child_process"), zlib = require("zlib");
var ROOT = path.join(__dirname, "..");
var PRIV = process.env.STUDY_PRIVATE || path.join(ROOT, "..", "site-private-src");
var BANK_OUT = process.env.STUDY_BANK_OUT || path.join(ROOT, "..", "qbank-private");
function p(f){ return path.join(ROOT, f); }
function read(f){ return fs.readFileSync(p(f), "utf8"); }
function readPriv(f){ return fs.readFileSync(path.join(PRIV, f), "utf8"); }
if (!fs.existsSync(path.join(PRIV, "js", "data.js"))) { console.error("Private sources not found in " + PRIV); process.exit(1); }

/* ---------- 1. load every raw course source into one sandbox ---------- */
var box = { console: console };
box.window = box;
vm.createContext(box);
function run(f){ vm.runInContext(read(f), box, { filename: f }); }
function runPriv(f){ vm.runInContext(readPriv(f), box, { filename: f }); }
runPriv("js/data.js");
["js/past-questions.js", "js/explain.js"].forEach(runPriv);
["js/summaries.js", "js/official.js"].forEach(run);
fs.readdirSync(p("js/guides")).sort().forEach(function(f){ run("js/guides/" + f); });
// CIT191 copies IFT191, so IFT191 must load first.
var packs = fs.readdirSync(path.join(PRIV, "js/packs")).sort();
packs.sort(function(a, b){ return (a === "CIT191.js") - (b === "CIT191.js"); });
packs.forEach(function(f){ runPriv("js/packs/" + f); });

var COURSES = box.COURSES, PQ = box.PQ || {}, EXP = box.EXPLAIN || {}, GUIDES = box.GUIDES || {},
    SUMMARY = box.SUMMARY || {}, OFFICIAL = box.OFFICIAL || {};
var BY = {};
COURSES.forEach(function(c){ BY[c.code] = c; });

// Past questions join the course bank, flagged so the app can label them.
Object.keys(PQ).forEach(function(k){
  var c = BY[k], q = PQ[k]; if (!c) return;
  q.mcq.forEach(function(m){ c.mcq.push([m[0], m[1], m[2], m[3], m[4], 1]); });
  q.fib.forEach(function(f){ c.fib.push([f[0], f[1], f[2], f[3], 1]); });
  (q.cards || []).forEach(function(x){ c.cards.push([x[0], x[1] + "  (past question)"]); });
});
// Flashcards whose answer is "All/None of the above" make no sense without the options.
var BAD_CARD = /^(all|none) of the (options|above)/i;
COURSES.forEach(function(c){ c.cards = (c.cards || []).filter(function(x){ return !BAD_CARD.test(String(x[1] || "").trim()); }); });
// "Why" explanations baked in where a question has none.
COURSES.forEach(function(c){
  c.mcq.forEach(function(m){ if (!m[4] && EXP[m[1]]) m[4] = EXP[m[1]]; });
  c.fib.forEach(function(f){ if (!f[3] && EXP[f[1]]) f[3] = EXP[f[1]]; });
});

/* ---------- 2. one lazy file per course + manifest ---------- */
var outDir = p("js/c");
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir);
fs.readdirSync(outDir).forEach(function(f){ fs.unlinkSync(path.join(outDir, f)); });
var MANIFEST = {};
var prefixOf = function(code){ return (/^[A-Z]+/.exec(code) || [code])[0]; };
var BANK = {};   // PRE -> { CODE: { mcq, fib } }   (private)
var NAMES = {};  // PRE -> { CODE: { code, title, modules } }   (public)
// Generated banks first; hand-written courses below replace them.
var qbDir = path.join(PRIV, "qb-p");
fs.readdirSync(qbDir).filter(function(f){ return /\.json$/.test(f); }).forEach(function(f){
  var pk = JSON.parse(fs.readFileSync(path.join(qbDir, f), "utf8"));
  Object.keys(pk).forEach(function(code){
    var b = pk[code], pre = prefixOf(code);
    (BANK[pre] = BANK[pre] || {})[code] = { mcq: b.mcq || [], fib: b.fib || [] };
    (NAMES[pre] = NAMES[pre] || {})[code] = { code: code, title: b.title || code, modules: b.modules || [] };
  });
});
COURSES.forEach(function(c){
  var pre = prefixOf(c.code);
  (BANK[pre] = BANK[pre] || {})[c.code] = { mcq: c.mcq, fib: c.fib };
  // [title, units, has study guide, number of questions, category, cards]
  MANIFEST[c.code] = [c.title, c.units, GUIDES[c.code] ? 1 : 0, c.mcq.length + c.fib.length, c.cat || "C", (c.cards || []).length];
  var pub = {}; Object.keys(c).forEach(function(k){ pub[k] = c[k]; });
  pub.mcq = []; pub.fib = [];
  var pack = { course: pub };
  if (GUIDES[c.code]) pack.guide = GUIDES[c.code];
  if (SUMMARY[c.code]) pack.summary = SUMMARY[c.code];
  if (OFFICIAL[c.code]) pack.official = OFFICIAL[c.code];
  fs.writeFileSync(path.join(outDir, c.code + ".js"), "window.STUDY_PACK(" + JSON.stringify(pack) + ");\n");
});
// Public names, private bank.
var nDir = p("qb/n");
if (!fs.existsSync(nDir)) fs.mkdirSync(nDir, { recursive: true });
fs.readdirSync(nDir).forEach(function(f){ fs.unlinkSync(path.join(nDir, f)); });
Object.keys(NAMES).forEach(function(pre){ fs.writeFileSync(path.join(nDir, pre + ".json"), JSON.stringify(NAMES[pre])); });
if (!fs.existsSync(BANK_OUT)) fs.mkdirSync(BANK_OUT, { recursive: true });
fs.readdirSync(BANK_OUT).forEach(function(f){ fs.unlinkSync(path.join(BANK_OUT, f)); });
var bankQ = 0;
Object.keys(BANK).forEach(function(pre){
  var s = JSON.stringify(BANK[pre]);
  Object.keys(BANK[pre]).forEach(function(k){ bankQ += BANK[pre][k].mcq.length + BANK[pre][k].fib.length; });
  fs.writeFileSync(path.join(BANK_OUT, pre + ".json.gz"), zlib.gzipSync(s, { level: 9 }));
});
// Leak guard: no question text may be left in public course files.
fs.readdirSync(outDir).forEach(function(f){
  var s = fs.readFileSync(path.join(outDir, f), "utf8");
  if (!/"mcq":\[\],"fib":\[\]/.test(s)) throw new Error("questions leaked into js/c/" + f);
});

/* ---------- 3. library titles ---------- */
var SMALL = { a:1, an:1, and:1, as:1, at:1, by:1, for:1, "in":1, of:1, on:1, or:1, the:1, to:1, with:1, into:1, from:1, nor:1 };
var ROMAN = { i:1, ii:1, iii:1, iv:1, v:1, vi:1, vii:1, viii:1, ix:1, x:1, xi:1, xii:1 };
var ACRO = ["ICT", "HIV", "AIDS", "PR", "IP", "MIS", "HRM", "ATR", "OT", "IGR", "NGO", "NGOs", "UN", "ECOWAS", "AU", "SIWES",
  "FPY", "IT", "MSc", "PhD", "USA", "UK", "GIS", "SPSS", "DBMS", "HTML", "ICTs", "CPU", "SMEs", "SME", "IFRS", "GST", "NCE",
  "ECD", "TV", "ADR", "OHS", "PHC", "STI", "STIs", "MCH", "EU", "WTO", "IMF", "ODL", "DNA", "RNA", "TEFL", "ESL", "ESP", "II", "III"];
var ACRO_BY = {}; ACRO.forEach(function(a){ ACRO_BY[a.toUpperCase()] = a; });
var TYPO = [[/\bTheoy\b/gi, "Theory"], [/\bBookKeeping\b/g, "Bookkeeping"], [/\bMethos\b/gi, "Methods"], [/\bJustive\b/gi, "Justice"],
  [/\bExtention\b/gi, "Extension"], [/\bAdvanved\b/gi, "Advanced"], [/\bMicro Biology\b/gi, "Microbiology"],
  [/\bIndependencepoetry\b/gi, "Independence Poetry"]];
// Titles that lost letters or punctuation when they were crawled, fixed by hand.
var FIX = {
  AGE421: "Teaching Vocational Agriculture in Schools", ARA229: "Arabic Rhetoric I (Bayan)", ARA284: "Translation (Arabic–English)",
  ARA422: "Arabic Rhetoric III (Albadee)", BUS809: "Human Resources Management (HRM)", CHS314: "Primary Ear, Nose and Throat Care",
  CIT351: "C Programming", CLL801: "Corporate Law, Management and Finance", CLL802: "Corporate Law and Management",
  CLL805: "Law of Secured Credit Transactions I", CRP308: "Agricultural and Bio-Resource Management", CRS111: "Old Testament (OT) Survey",
  CRS792: "Theology of African Traditional Religion (ATR)", CRS812: "Theology of the Pentateuch (OT)",
  CRS872: "Religion, Power and Politics in Contemporary Nigerian Society", CSS461: "Criminology I (for Law Students Only)",
  CSS462: "Criminology II (for Law Students Only)", DAM364: "Management Information Systems (MIS)", DES220: "Poverty, Inequality and Development",
  DES415: "International Organizations and Development I", EDA842: "Application of Management Information Systems in Education",
  EDT811: "Theories of Communication: Philosophical Basis of Instructional Media", EDT821: "Instructional Task Analysis: Psychological Basis of Instruction",
  EDT922: "Contemporary Issues in Educational Technology", EDU250: "Subject Methods I (Biology)", EDU256: "Subject Methods II (Physics)",
  EDU815: "Instructional Techniques and Methods in School Mathematics Curriculum", EGC806: "Organisation and Administration in Guidance Services",
  FRE241: "Introduction to French Literary Genre I (Prose)", FRE282: "Introduction to French Literature (Prose, Poetry, Drama)",
  FRE472: "Francophone Literature: Pre- and Post-Independence Poetry",
  HAU102: "Gabatar da Tarihin Hausawa — Introduction to the History of the Hausa People", HAU106: "General Studies of Hausa Centres",
  HAU107: "Gabatarwa kan Nazarin Al'adun Hausawa — Introduction to Hausa Cultural Studies", HAU110: "Ka'idojin Rubutun Hausa II",
  HAU112: "Ilimin Kimiyyar Harshe II — Tsarin Sautin Hausa", HAU114: "Dabi'un Hausawa", HAU109: "Gabatar da Qa'idojin Rubutun Hausa", HAU108: "", HAU210: "", AGR314: "", POL431: "",
  AGR400: "SIWES Course Components (Faculty of Agriculture)", CTH107: "Early Church History", LIS310: "Records Management and Archives Administration",
  NSC505: "Maternal and Child Health Nursing III", ODL722: "Material Development and TEL",
  IGB113: "Akuko Ala Ndi Igbo (History of the Igbo People)", IGB122: "Introduction to Grammatical Patterns in Igbo",
  IGB124: "Advanced Composition and Comprehension (Igbo)", IGB212: "Folktales (Ifo)", IGB213: "Use of the Igbo Language",
  ISL172: "As-Sirah: The Biography of the Prophet Muhammad", ISL412: "Tafsir: Exegesis of Selected Passages of the Qur'an on Current Issues",
  ISL439: "Al-Hudud: Penal System of the Shari'ah", ISL451: "Major Sufi Orders in Africa", ISL840: "Mu'tazilism and Ash'arism: Reason and Revelation",
  ISL858: "Tasawwuf: Mystical Dimension in Islam", ISL874: "A Reader in Muslim Historiography: The Muqaddimah",
  KHE204: "Skills Development and Techniques in Sports and Games IV (Long Jump, Hockey, Basketball)",
  KHE313: "Sports and Games V (High Jump, Hurdles, Badminton)", KHE331: "Swimming", LIS201: "Knowledge Organization and Classification I",
  LIS302: "Knowledge Organisation and Classification II", MAC427: "Economics and Social Issues in Advertising and PR",
  NSC215: "Human Anatomy I (General and Musculoskeletal Anatomy)", PAD812: "Intergovernmental Relations (IGR)", PAD890: "Project (MSc Dissertation)",
  PCR419: "International Politics of the Cold War, 1945–1991", PED234: "Man, Energy and Resources", PED421: "Developmental Guidance in Primary Education",
  PPL811: "IP and Competition Law I", PPL812: "International Copyright, Patent and Competition Law II", PSM815: "Industrial Relations in Nigeria",
  TPM103: "Man, Location and Resources", YOR111: "Introduction to Yoruba People and Language (Ifaara si Iran ati Ede Yoruba)",
  YOR226: "Yoruba Traditional Foods and Dietary Practices"
};
function caseWord(w, first){
  if (/\d/.test(w)) return w.toUpperCase() === w ? w : w;
  var bare = w.replace(/[^A-Za-z]/g, ""), up = bare.toUpperCase(), low = bare.toLowerCase();
  if (!bare) return w;
  if (ROMAN[low]) return w.replace(bare, up);
  // Acronyms: always fixed, except short ones that are also ordinary words (It, Un, Au, Ot), which stay only when already in capitals.
  if (ACRO_BY[up] && (w === w.toUpperCase() || !/^(it|un|au|ot|esp)$/.test(low))) return w.replace(bare, ACRO_BY[up]);
  if (!first && SMALL[low]) return w.toLowerCase();
  // Keep words written in deliberate mixed case (e-Business, McDonald) as they are.
  if (w !== w.toUpperCase() && w !== w.toLowerCase() && /[a-z][A-Z]/.test(w)) return w;
  return w.split("-").map(function(s, i){ return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s; }).join("-");
}
function cleanTitle(code, t){
  if (code in FIX) return FIX[code];
  t = String(t || "").replace(new RegExp("^" + code + "\\s+"), "").replace(/\s+(pdf|a)$/, "").trim();
  TYPO.forEach(function(x){ t = t.replace(x[0], x[1]); });
  // A double space marks a stripped "&" or comma: "A  B  C and D" -> "A, B, C and D"; "A  B" -> "A and B".
  var parts = t.split(/\s{2,}/);
  // Hausa, Yoruba and Igbo titles often give the name in both languages: "Hausa title  English title".
  if (/^(HAU|YOR|IGB)/.test(code)) { t = parts.join(" — "); parts = [t]; }
  if (parts.length > 1){
    var out = parts[0];
    for (var i = 1; i < parts.length; i++){
      var later = i < parts.length - 1 || /\band\b/i.test(parts[i]);
      out += (later ? ", " : " and ") + parts[i];
    }
    t = out;
  }
  var words = t.split(" "), afterBreak = true;
  return words.map(function(w, i){
    var r = caseWord(w, afterBreak);
    afterBreak = /[:—(]$/.test(w) || w === "—";
    return r;
  }).join(" ").replace(/\(([a-z])/g, function(m, c){ return "(" + c.toUpperCase(); });
}
var libSrc = read("js/library.js");
var head = libSrc.slice(0, libSrc.indexOf("window.LIB"));
var lb = {}; vm.createContext(lb); lb.window = lb; vm.runInContext(libSrc, lb);
var LIB = lb.LIB, changed = 0, filled = 0;
LIB.c.forEach(function(r){
  var before = r[1];
  if (!r[1] && BY[r[0]]) { r[1] = BY[r[0]].title; filled++; }
  if (r[1]) r[1] = cleanTitle(r[0], r[1]);
  // A title that is only the code again is no title.
  if (r[1] && r[1].replace(/W/g, "").toUpperCase() === r[0]) r[1] = "";
  if (r[1] !== before) changed++;
});
fs.writeFileSync(p("js/library.js"), head + "window.LIB = " + JSON.stringify(LIB) + ";\n");

/* ---------- 4. core.js ---------- */
var core = "window.PACKS=" + JSON.stringify(MANIFEST) + ";\n" + read("src/app.js");
fs.writeFileSync(p("js/core.js"), core);
var minified = false;
try {
  cp.execSync("npx --yes terser js/core.js -c -m -o js/core.js", { cwd: ROOT, stdio: "pipe" });
  minified = true;
} catch (e) { console.warn("terser not available, core.js left unminified"); }

console.log("bank:", bankQ, "questions in", Object.keys(BANK).length, "private files ->", BANK_OUT);
console.log("packs:", COURSES.length, "| library titles changed:", changed, "filled:", filled,
  "| core.js:", fs.statSync(p("js/core.js")).size, "bytes", minified ? "(minified)" : "");
