#!/usr/bin/env node
/**
 * Find user-visible English literals in frontend/src that bypass the message catalogues
 * (report §32.3). Read-only. Reports:
 *   - JSX text with letters (e.g. <p>Save changes</p>)
 *   - string literals in user-facing JSX attributes (placeholder, title, aria-label, alt, label…)
 *   - string literals passed to setError, setMessage, any set…Error/set…Message/set…Notice setter, toast(.x), alert and confirm
 * Exclusions are listed in ALLOW below with the reason; anything else is a gap.
 *
 * Usage: node scripts/i18nfx-literals/scan.mjs [--json out.json]   exit 1 when gaps are found
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, "../../src");
const ts = createRequire(import.meta.url)("typescript");

const ATTRS = new Set(["placeholder", "title", "aria-label", "alt", "label", "aria-description", "aria-placeholder", "helperText", "emptyText", "description", "tooltip", "confirmLabel", "cancelLabel"]);
// TranslatorPanel's setError takes an errors.* key suffix, not display text.
const KEY_ARGS = /^[a-z]+(_[a-z]+)+$/;
// Any React state setter for user-visible error/notice text, e.g. setLinkError, setAccountsError, setVerifyError.
const SETTER_RE = /^set[A-Z][A-Za-z]*(Error|Message|Msg|Notice)$/;
const CALLS = new Set(["setError", "setMessage", "setSuccess", "setNotice", "setStatusMsg", "alert", "confirm", "toast", "showToast", "notify"]);

// Text that is not translatable UI prose (brand/product names, symbols, units, code samples).
const ALLOW_TEXT = [
  /^[^A-Za-z]*$/, // punctuation, numbers, symbols, emoji
  /^(Zoiko ?Vertex|ZoikoVertex|Zoiko|Vertex|Custos|Meta|Google|LinkedIn|Pinterest|TikTok|YouTube|X|Instagram|Facebook|Supabase|OpenAI|Claude|GitHub|Slack|API|URL|ID|JSON|CSV|PDF|SSO|SAML|OAuth|MFA|2FA|UTC|ISO|AI)$/,
  /^(px|ms|s|m|h|d|KB|MB|GB|x|vs\.?|etc\.?|N\/A|OK)$/i,
  /^(&[a-z]+;\s*)+$/, // HTML entities only (&quot; &bull; &nbsp;)
  /^(https?:\/\/|act_|\.com$)/, // sample URLs / ids in placeholders
  // Brand/product/platform names and fixed identifiers, reviewed in report §32.3:
  /^(Microsoft|Facebook Messenger|Meta \(Facebook & Instagram\)|Facebook, Instagram, Messenger, Audience Network|VT-TrustSafety-v4\.1|TR-SIG-|Aa|ev:|&lt;\/head&gt;|Vignesh)$/,
  /^SUSPEND$/, // typed confirmation word the kill-switch compares literally
];
// Paths whose literals are out of scope, with reasons (report §32.3).
const ALLOW_PATH = [
  [/__tests__|\.test\.tsx?$|\.stories\.tsx?$/, "tests/stories"],
  [/^app\/(\(public\)\/)?(legal|privacy|terms|cookies)\b|\/legal\//, "legal pages: translated only by Legal-approved text (report §31)"],
  [/^app\/api\//, "server route handlers"],
  [/^lib\/i18nfx\/iso4217\.data\.ts$/, "ISO 4217 reference data"],
];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

const prose = (s) => {
  const t = s.replace(/\s+/g, " ").trim();
  if (!t || !/[A-Za-z]{2,}/.test(t)) return null;
  if (ALLOW_TEXT.some((r) => r.test(t)) || KEY_ARGS.test(t)) return null;
  return t;
};

const gaps = [];
const skipped = {};
for (const file of walk(SRC)) {
  const rel = path.relative(SRC, file);
  const why = ALLOW_PATH.find(([r]) => r.test(rel));
  if (why) {
    skipped[why[1]] = (skipped[why[1]] ?? 0) + 1;
    continue;
  }
  const text = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const rec = (node, kind, value) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    gaps.push({ file: rel, line: line + 1, kind, text: value });
  };
  const visit = (n) => {
    if (ts.isJsxText(n)) {
      const t = prose(n.text);
      if (t) rec(n, "jsx-text", t);
    } else if (ts.isJsxAttribute(n) && n.initializer) {
      const name = n.name.getText(sf);
      if (ATTRS.has(name)) {
        const init = n.initializer;
        const lit = ts.isStringLiteral(init) ? init : ts.isJsxExpression(init) && init.expression && (ts.isStringLiteral(init.expression) || ts.isNoSubstitutionTemplateLiteral(init.expression)) ? init.expression : null;
        const t = lit && prose(lit.text);
        if (t) rec(n, `attr:${name}`, t);
      }
    } else if (ts.isCallExpression(n)) {
      const callee = n.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
      const base = ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) ? callee.expression.text : "";
      if (CALLS.has(name) || SETTER_RE.test(name) || (base === "toast" && /^(success|error|info|warning|message)$/.test(name))) {
        // showToast(type, message): the first argument is a variant name, the message comes second.
        const first = n.arguments[0];
        const isVariant = first && ts.isStringLiteral(first) && /^(success|error|warning|info)$/.test(first.text);
        const a = isVariant ? n.arguments[1] : first;
        if (a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))) {
          const t = prose(a.text);
          if (t) rec(n, `call:${base ? base + "." : ""}${name}`, t);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

const out = process.argv.indexOf("--json");
if (out > 0) fs.writeFileSync(process.argv[out + 1], JSON.stringify({ gaps, skipped }, null, 2) + "\n");
for (const g of gaps) console.log(`${g.file}:${g.line}  [${g.kind}]  ${g.text.slice(0, 100)}`);
console.log(`\n${gaps.length} untranslated UI literal(s); skipped files: ${JSON.stringify(skipped)}`);
process.exit(gaps.length ? 1 : 0);
