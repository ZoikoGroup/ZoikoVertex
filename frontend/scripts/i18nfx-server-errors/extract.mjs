#!/usr/bin/env node
/**
 * Extract user-visible backend error/message strings into the frontend `serverErrors` catalogue
 * namespace (report §32.2). Read-only over backend/src: the backend keeps sending English; the
 * frontend maps a known English message to its catalogue key and shows the locale's string, or the
 * original English when the locale has no reviewed/accepted translation.
 *
 * Collected (string literals and template literals only; computed messages are left alone):
 *   - `.json({ error: "..." })`, `.json({ message: "..." })`, `.json({ error: { message: "..." } })`
 *   - `.send("...")` is ignored (not shown by the UI through lib/api).
 *   - `throw new XxxError("...")` / `new ApiError(CODE, "...")` / `createError(status, "...")`
 * Template literals become ICU messages: `${foo.bar}` -> `{bar}`, matched by a regex on the client.
 *
 * Usage: node scripts/i18nfx-server-errors/extract.mjs [--check]
 *   writes  src/lib/i18nfx/serverErrors.data.json  (key -> { en, re? })
 *   merges  messages/en-US.json  namespace serverErrors (other namespaces untouched)
 *   --check exits 1 when either file would change (CI drift guard).
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND = path.resolve(here, "../..");
const BACKEND_SRC = path.resolve(FRONTEND, "../backend/src");
const DATA_OUT = path.join(FRONTEND, "src/lib/i18nfx/serverErrors.data.json");
const EN_US = path.join(FRONTEND, "messages/en-US.json");
const ts = createRequire(import.meta.url)("typescript");
const check = process.argv.includes("--check");

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name === "test" || e.name === "__tests__" || e.name === "scripts") continue;
      walk(p, out);
    } else if (/\.ts$/.test(e.name) && !/\.(test|spec|d)\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Placeholder name for `${expr}`: last identifier of a property chain, else p<i>. */
function phName(expr, i, used) {
  let n = ts.isIdentifier(expr) ? expr.text : ts.isPropertyAccessExpression(expr) ? expr.name.text : `p${i}`;
  n = n.replace(/[^A-Za-z0-9_]/g, "") || `p${i}`;
  let k = n, j = 2;
  while (used.has(k)) k = `${n}${j++}`;
  used.add(k);
  return k;
}

// ICU: an apostrophe directly before a placeholder brace would start a quoted literal; double it.
const icu = (s) => s.replace(/'$/, "''");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** -> { en, re? } or null when not a user-facing sentence we can map safely. */
function messageOf(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    const en = node.text;
    return usable(en) ? { en, text: en } : null;
  }
  if (ts.isTemplateExpression(node)) {
    const used = new Set();
    const ph = [];
    const money = {};
    let en = icu(node.head.text), re = esc(node.head.text), lit = node.head.text;
    node.templateSpans.forEach((sp, i) => {
      const name = phName(sp.expression, i, used);
      ph.push(name);
      // `$${amount}`: a hard-coded US dollar sign before an amount. The pattern still requires the "$",
      // but the catalogue gets a bare {amount} that the frontend formats as USD for the locale (§37).
      if (en.endsWith("$")) { en = en.slice(0, -1); money[name] = "USD"; }
      en += `{${name}}` + icu(sp.literal.text);
      re += "(.*?)" + esc(sp.literal.text);
      lit += sp.literal.text;
    });
    // Needs enough fixed wording to be recognisable and to translate as a sentence.
    if (!usable(lit) || lit.replace(/[^A-Za-z]/g, "").length < 12) return null;
    return Object.keys(money).length ? { en, re: `^${re}$`, ph, money } : { en, re: `^${re}$`, ph };
  }
  return null;
}

function usable(s) {
  const t = s.trim();
  if (t.length < 4 || t.length > 300) return false;
  if (!/[A-Za-z]{3,}/.test(t) || !/\s/.test(t)) return false; // single tokens/codes: not prose
  if (/[{}]/.test(t)) return false; // would need ICU escaping; none are user prose
  if (/^[A-Z0-9_]+$/.test(t)) return false;
  if (/^(SELECT|INSERT|UPDATE|DELETE)\s/i.test(t)) return false;
  return true;
}

const found = new Map(); // en -> { re, files:Set }
function add(m, file) {
  if (!m) return;
  const cur = found.get(m.en) ?? { re: m.re, ph: m.ph, money: m.money, files: new Set() };
  cur.files.add(path.relative(BACKEND_SRC, file));
  found.set(m.en, cur);
}

function propsOf(obj) {
  const r = {};
  for (const p of obj.properties) {
    if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) r[p.name.text] = p.initializer;
  }
  return r;
}

for (const file of walk(BACKEND_SRC)) {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "json") {
      const a = n.arguments[0];
      if (a && ts.isObjectLiteralExpression(a)) {
        const p = propsOf(a);
        for (const k of ["error", "message"]) {
          const v = p[k];
          if (!v) continue;
          if (ts.isObjectLiteralExpression(v)) add(propsOf(v).message && messageOf(propsOf(v).message), file);
          else add(messageOf(v), file);
        }
      }
    }
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && /Error$/.test(n.expression.text) && n.arguments?.length) {
      const args = n.arguments;
      const isApi = n.expression.text === "ApiError";
      const msg = isApi ? args[1] : args[0];
      // Only errors that reach the client through a throw (not `new Error()` stored for logging).
      if (msg && ts.isThrowStatement(n.parent)) add(messageOf(msg), file);
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "createError" && n.arguments[1]) {
      add(messageOf(n.arguments[1]), file);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

// Messages lib/api.ts itself produces (session/network), shown through the same path.
for (const en of [
  "Your session has expired. Please log in again.",
  "You are signed out. Please log in to continue.",
  "Connection to backend failed. Please ensure the backend server is running and accessible.",
]) add({ en }, path.join(FRONTEND, "src/lib/api.ts"));

// Stable keys: slug of the English text; collisions get a numeric suffix in sorted order.
function slug(en) {
  const words = en.replace(/\{[^}]+\}/g, " x ").toLowerCase().match(/[a-z0-9]+/g) ?? ["message"];
  let s = "";
  for (const w of words) {
    if ((s + "_" + w).length > 48) break;
    s = s ? `${s}_${w}` : w;
  }
  return /^[a-z]/.test(s) ? s : `m_${s}`;
}

const entries = [...found.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
const data = {};
const ns = {};
const usedKeys = new Map();
for (const [en, v] of entries) {
  const base = slug(en);
  const n = (usedKeys.get(base) ?? 0) + 1;
  usedKeys.set(base, n);
  const key = n === 1 ? base : `${base}_${n}`;
  data[key] = v.re ? { en, re: v.re, ph: v.ph, ...(v.money ? { money: v.money } : {}) } : { en };
  ns[key] = en;
}

const dataText = JSON.stringify({ _generated: "scripts/i18nfx-server-errors/extract.mjs — do not edit", count: entries.length, messages: data }, null, 2) + "\n";
const enRaw = fs.readFileSync(EN_US, "utf8");
const enJson = JSON.parse(enRaw);
enJson.serverErrors = ns;
const enText = JSON.stringify(enJson, null, 2) + "\n";

const dataChanged = !fs.existsSync(DATA_OUT) || fs.readFileSync(DATA_OUT, "utf8") !== dataText;
const enChanged = enRaw !== enText;
if (check) {
  if (dataChanged || enChanged) {
    console.error(`serverErrors out of date (data:${dataChanged} en-US:${enChanged}); run extract.mjs`);
    process.exit(1);
  }
  console.log(`serverErrors up to date: ${entries.length} messages`);
} else {
  if (dataChanged) fs.writeFileSync(DATA_OUT, dataText);
  if (enChanged) fs.writeFileSync(EN_US, enText);
  const tpl = entries.filter(([, v]) => v.re).length;
  console.log(`serverErrors: ${entries.length} messages (${tpl} templated) from backend/src`);
}
