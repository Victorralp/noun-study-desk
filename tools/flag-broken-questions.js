#!/usr/bin/env node
/* Find broken auto-made questions in the question banks the site serves.

   The app loads qb/index.json and qb/p/PREFIX.json only. qb/CODE.json files are kept in step
   with the bundles, so --apply edits both and rewrites the counts in qb/index.json.

   Usage:
     node tools/flag-broken-questions.js [report.json]          report only, changes nothing
     node tools/flag-broken-questions.js [report.json] --apply  remove the flagged questions

   mcq item: [moduleIdx, stem, [options], answerIdx, explanation, pastQuestionFlag]
   fib item: [moduleIdx, stem with ______, [answers], explanation, pastQuestionFlag]
*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const QB = path.join(ROOT, "qb");
const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const OUT = args.find(a => !a.startsWith("--")) || null;

/* ---- rules shared with tools/clean_qbank.py ---- */
const BOILER = /\bTMAs?\b|tutor[- ]marked|marked assignment|course guide|this (unit|module|course)\b|study unit|self[- ]assessment|in-text question|course material|e-?exam|facilitator|study centre/i;
const BAD_FIRST = new Set(`recall note simplest particularly same difference integration also hence thus therefore however here this these those
that it they we you our your such other another one two three four five many most more some each every any all both very typical existing so
then now further finally firstly secondly again still only just even what which when where why how if as see let lengthier`.split(/\s+/));
const BAD_LAST = new Set(`a an the of really is are was were be to and or for in on with by that this which as at from simply provides provide
can may will also its their his her c r called known such`.split(/\s+/));

function norm(t) {
  t = String(t).toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9 ]/g, " ");
  return t.split(/\s+/).filter(Boolean).map(x => (x.endsWith("s") && x.length > 3 ? x.slice(0, -1) : x));
}
/* A term used as a short answer that is really a broken fragment ("Recall that barter", "Integration really"). */
function fragment(t) {
  t = String(t).trim();
  const w = t.split(/\s+/);
  if (!t) return "empty";
  if (BOILER.test(t)) return "boilerplate";
  if (w.length > 1 && BAD_FIRST.has(w[0].toLowerCase())) return "starts with '" + w[0] + "'";
  if (BAD_LAST.has(w[w.length - 1].toLowerCase().replace(/[.,]/g, ""))) return "ends with '" + w[w.length - 1] + "'";
  if (w.length === 1 && (BAD_FIRST.has(w[0].toLowerCase()) || BAD_LAST.has(w[0].toLowerCase()))) return "filler word";
  if (!/[A-Za-z]{3}/.test(t)) return "no real word";
  return "";
}
function close(a, b) {
  const na = norm(a), nb = norm(b);
  if (!na.length || !nb.length) return true;
  const sa = na.join(" "), sb = nb.join(" ");
  if (sa === sb) return true;
  const A = new Set(na), B = new Set(nb);
  let both = 0;
  A.forEach(x => { if (B.has(x)) both++; });
  /* Definition-style options share many words but mean different things, so only flag
     near-copies: one option inside the other making up most of it, or >=85% shared words. */
  const short = Math.min(sa.length, sb.length), long = Math.max(sa.length, sb.length);
  if (short > 3 && (sa.includes(sb) || sb.includes(sa)) && short / long >= 0.6) return true;
  return Math.min(A.size, B.size) >= 2 && both / Math.max(A.size, B.size) >= 0.9;
}

/* Text that came out of the PDF/OCR step damaged. */
function garbled(t) {
  t = String(t);
  if (/Ã.|â€|Â |�|[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(t)) return "mojibake";
  /* only a trailing "…" means the text was cut; "X1, X2 … Xn" and "1, 2, ..." are maths */
  if (/(…|\.\.\.)\s*$/.test(t)) return "cut off (…)";
  /* lowercase only and case-sensitive: "Agama agama", "Olumba Olumba", "AND and" are fine */
  const m = t.match(/\b([a-z]{2,})\s+\1\b/);
  if (m && !/^(that|had|is|bye|very|far|so|no|yes|pay|tom|ha)$/i.test(m[1])) return "repeated word '" + m[1] + "'";
  /* "b e a r i n g": a run of single lowercase letters ("A, B, C and D" or "2 x" are fine) */
  if (/(^|\s)[a-z] [a-z] [a-z] [a-z](\s|$)/.test(t)) return "split letters";
  /* words glued together ("excel.Youcanequally") show a lower->Upper join; plain long
     lowercase words (chemical names) only count when absurdly long */
  const run = (t.match(/[A-Za-z]{25,}/g) || []).find(w => /[a-z][A-Z]/.test(w) || w.length >= 35);
  if (run && !/https?:|www\./.test(t)) return "run-together words";
  /* "word ,word ,word" (".txt", ".dotted", ":=" are fine) */
  if (/\s[,;][A-Za-z].*\s[,;][A-Za-z]/.test(t)) return "broken punctuation";
  return "";
}

/* PDF extraction turned some hyphens and bullets into U+0001 ("self\u0001administered",
   "\u0001 Hyperglycemic"). Those questions are fine once repaired, so fix them instead of
   removing them: between two letters it was a hyphen, anywhere else a space. */
function repairText(t) {
  if (typeof t !== "string" || t.indexOf("\u0001") < 0) return t;
  return t.replace(/([A-Za-z])\u0001(?=[A-Za-z])/g, "$1-").replace(/\u0001/g, " ").replace(/ {2,}/g, " ").trim();
}
/* Repairs one item in place; returns true if anything changed. */
function repair(q, kind) {
  const before = JSON.stringify(q);
  q[1] = repairText(q[1]);
  if (Array.isArray(q[2])) q[2] = q[2].map(repairText);
  const ex = kind === "mcq" ? 4 : 3;
  q[ex] = repairText(q[ex]);
  return JSON.stringify(q) !== before;
}

const BLANK = /_{3,}/;
function stemBody(s) { return String(s).replace(/^fill in the blank:\s*/i, "").trim(); }

/* Returns [rule, detail] for the first problem found, or null. Order = most serious first. */
function checkMcq(q) {
  const [mod, stem, opts, ans] = q;
  if (!Array.isArray(opts) || opts.length !== 4) return ["option count", "has " + (Array.isArray(opts) ? opts.length : 0) + " options"];
  if (!Number.isInteger(ans) || ans < 0 || ans >= opts.length) return ["answer index out of range", "answer " + ans];
  if (typeof stem !== "string" || !stem.trim()) return ["empty stem", ""];
  if (opts.some(o => typeof o !== "string" || !o.trim())) return ["blank option", ""];
  const low = opts.map(o => o.trim().toLowerCase());
  if (new Set(low).size < 4) return ["duplicate options", opts.join(" | ")];
  const g = garbled(stem) || opts.map(garbled).find(Boolean);
  if (g) return ["garbled text", g];
  if (/^fill in the blank/i.test(stem) && !BLANK.test(stem)) return ["fill-in-the-blank with no blank", ""];
  const body = stemBody(stem);
  if (body.replace(BLANK, "").trim().split(/\s+/).length < 4 || body.length < 20) return ["stem too short", body];
  if (BOILER.test(stem) || BOILER.test(opts[ans])) return ["course boilerplate", (stem.match(BOILER) || opts[ans].match(BOILER))[0]];
  const a = opts[ans].trim();
  if (a.length >= 4 && new RegExp("\\b" + a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(body.replace(BLANK, " "))) return ["answer given away in stem", a];
  if (BLANK.test(stem)) {
    const f = fragment(a);
    if (f) return ["answer is a broken fragment", a + " (" + f + ")"];
  }
  for (let i = 0; i < 4; i++) if (i !== ans && close(opts[i], a)) return ["two options mean the same", a + " ~ " + opts[i]];
  return null;
}
function checkFib(q) {
  const [mod, stem, answers] = q;
  if (typeof stem !== "string" || !stem.trim()) return ["empty stem", ""];
  if (!BLANK.test(stem)) return ["fill-in-the-blank with no blank", ""];
  if (!Array.isArray(answers) || !answers.length || answers.some(x => typeof x !== "string" || !x.trim())) return ["missing answer", ""];
  const g = garbled(stem) || answers.map(garbled).find(Boolean);
  if (g) return ["garbled text", g];
  const body = stemBody(stem);
  if (body.replace(BLANK, "").trim().split(/\s+/).length < 4 || body.length < 20) return ["stem too short", body];
  if (BOILER.test(stem) || BOILER.test(answers[0])) return ["course boilerplate", (stem.match(BOILER) || answers[0].match(BOILER))[0]];
  const a = answers[0].trim();
  if (a.length >= 4 && new RegExp("\\b" + a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(body.replace(BLANK, " "))) return ["answer given away in stem", a];
  const f = fragment(a);
  if (f) return ["answer is a broken fragment", a + " (" + f + ")"];
  return null;
}

/* ---- scan ---- */
const bundles = fs.readdirSync(path.join(QB, "p")).filter(f => f.endsWith(".json")).sort();
const byRule = {}, byCourse = {}, samples = {};
let total = 0, flagged = 0, repaired = 0, mismatched = [];
const loaded = {}; // bundle file -> parsed (and repaired) bundle, written back by --apply
const keep = {}; // code -> {mcq:[bool], fib:[bool]}

for (const f of bundles) {
  const bundle = loaded[f] = JSON.parse(fs.readFileSync(path.join(QB, "p", f), "utf8"));
  for (const code of Object.keys(bundle)) {
    const c = bundle[code];
    const single = path.join(QB, code + ".json");
    /* compare with qb/CODE.json before repairing, so only real drift is reported */
    if (fs.existsSync(single) && JSON.stringify(JSON.parse(fs.readFileSync(single, "utf8"))) !== JSON.stringify(c)) mismatched.push(code);
    keep[code] = { mcq: [], fib: [] };
    for (const [kind, list, check] of [["mcq", c.mcq || [], checkMcq], ["fib", c.fib || [], checkFib]]) {
      list.forEach((q, i) => {
        total++;
        if (repair(q, kind)) repaired++;
        const r = check(q);
        keep[code][kind].push(!r);
        if (!r) return;
        flagged++;
        byRule[r[0]] = (byRule[r[0]] || 0) + 1;
        byCourse[code] = (byCourse[code] || 0) + 1;
        (samples[r[0]] = samples[r[0]] || []).push({ code, kind, i, detail: r[1], stem: q[1], options: kind === "mcq" ? q[2] : q[2], answer: kind === "mcq" ? q[2][q[3]] : q[2][0] });
      });
    }
  }
}

const index = JSON.parse(fs.readFileSync(path.join(QB, "index.json"), "utf8"));
const after = {};
for (const code of Object.keys(keep)) after[code] = keep[code].mcq.filter(Boolean).length + keep[code].fib.filter(Boolean).length;
const MIN = 10;
const tooFew = Object.keys(after).filter(c => after[c] < MIN && (index[c] || 0) >= MIN).sort();

console.log("Questions checked:", total, " flagged:", flagged, "(" + (100 * flagged / total).toFixed(1) + "%)", " repaired (U+0001):", repaired);
console.log("\nBy rule:");
Object.entries(byRule).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log("  " + String(v).padStart(6) + "  " + k));
console.log("\nCourses with most flagged:");
Object.entries(byCourse).sort((a, b) => b[1] - a[1]).slice(0, 15).forEach(([k, v]) => console.log("  " + k.padEnd(8) + String(v).padStart(4) + " of " + index[k]));
console.log("\nCourses that would fall below " + MIN + " questions:", tooFew.length, tooFew.map(c => c + " " + index[c] + "->" + after[c]).join(", "));
console.log("qb/CODE.json files that differ from their bundle:", mismatched.length, mismatched.slice(0, 10).join(" "));

if (OUT) {
  const sampled = {};
  for (const k of Object.keys(samples)) {
    const s = samples[k];
    const step = Math.max(1, Math.floor(s.length / 40));
    sampled[k] = { count: s.length, examples: s.filter((_, i) => i % step === 0).slice(0, 40) };
  }
  fs.writeFileSync(OUT, JSON.stringify({ total, flagged, repaired, byRule, byCourse, tooFew, mismatched, samples: sampled }, null, 1));
  console.log("\nReport written to", OUT);
}

if (APPLY) {
  let files = 0;
  for (const f of bundles) {
    const p = path.join(QB, "p", f);
    const bundle = loaded[f];
    for (const code of Object.keys(bundle)) {
      const c = bundle[code];
      c.mcq = (c.mcq || []).filter((_, i) => keep[code].mcq[i]);
      c.fib = (c.fib || []).filter((_, i) => keep[code].fib[i]);
      index[code] = c.mcq.length + c.fib.length;
      const single = path.join(QB, code + ".json");
      if (fs.existsSync(single)) { fs.writeFileSync(single, JSON.stringify(c)); files++; }
    }
    fs.writeFileSync(p, JSON.stringify(bundle));
  }
  fs.writeFileSync(path.join(QB, "index.json"), JSON.stringify(index));
  console.log("\nApplied: rewrote", bundles.length, "bundles,", files, "course files and qb/index.json");
}
