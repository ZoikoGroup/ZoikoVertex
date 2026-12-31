/**
 * Runs the accessibility harness in a real browser (the locally installed
 * Google Chrome via Playwright's "chrome" channel; no browser download).
 *
 *   node scripts/i18nfx-a11y/run.mjs [outDir]
 *
 * Per scenario (view × locale × theme × viewport):
 *  - axe-core with WCAG 2.0/2.1/2.2 A+AA rules, INCLUDING colour contrast and target size;
 *  - keyboard: Tab order through the panel, focus visibility on every stop,
 *    focus containment in the dialog, Escape closes it and focus returns;
 *  - reflow: at 320 CSS px wide, no horizontal scrolling (WCAG 1.4.10);
 *  - text spacing (WCAG 1.4.12) applied: no content clipped;
 *  - the accessibility tree (ARIA snapshot) saved for screen-reader review.
 * Fixture data only (see main.tsx). Writes report.json + aria/*.yml to outDir.
 */
import { createServer } from "vite";
import { chromium } from "playwright";
import { readFileSync, mkdirSync, writeFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(process.argv[2] ?? path.join(here, "out"));
mkdirSync(path.join(outDir, "aria"), { recursive: true });
const axeSource = readFileSync(path.resolve(here, "../../node_modules/axe-core/axe.min.js"), "utf8");

const server = await createServer({ configFile: path.join(here, "vite.config.mts") });
await server.listen();
const base = "http://127.0.0.1:5199/";
const browser = await chromium.launch({ channel: "chrome", headless: true });

const VIEWPORTS = { desktop: { width: 1280, height: 900 }, mobile320: { width: 320, height: 640 } };
const scenarios = [];
for (const view of ["translator", "converter", "prefs"])
  for (const locale of (process.env.A11Y_LOCALES ?? "en-US,ar-SA,hi-IN,de-DE,fr-FR,ja-JP,zh-Hans-CN").split(","))
    for (const theme of ["light", "dark"])
      for (const vp of Object.keys(VIEWPORTS)) scenarios.push({ view, locale, theme, vp });

async function exercise(page, view) {
  // Bring each view into its "result shown" state so result controls are tested too.
  if (view === "translator") {
    await page.getByRole("textbox").first().fill("Hello team, the launch is on Friday.");
    await page.locator('[role="dialog"] button[type="submit"]').first().click();
    await page.waitForTimeout(600);
  } else if (view === "converter") {
    await page.waitForTimeout(300);
    await page.locator('[role="dialog"] button[type="submit"]').first().click();
    await page.waitForTimeout(600);
  } else {
    await page.waitForTimeout(400);
  }
}

const describe = () => {
  const el = document.activeElement;
  if (!el || el === document.body) return { tag: "BODY" };
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const name = el.getAttribute("aria-label") || (el.labels && el.labels[0] && el.labels[0].textContent) || el.textContent || el.getAttribute("placeholder") || "";
  const visibleIndicator = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== "none");
  const inDialog = !!el.closest('[role="dialog"]');
  return { tag: el.tagName, role: el.getAttribute("role"), name: name.trim().replace(/\s+/g, " ").slice(0, 60), visibleIndicator, inDialog, w: Math.round(r.width), h: Math.round(r.height) };
};

const results = [];
for (const s of scenarios) {
  const ctx = await browser.newContext({ viewport: VIEWPORTS[s.vp], reducedMotion: "reduce" });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on("pageerror", (e) => consoleErrors.push(String(e.message).slice(0, 200)));
  await page.goto(`${base}?view=${s.view}&locale=${s.locale}&theme=${s.theme}`);
  await page.waitForTimeout(500);
  await exercise(page, s.view);

  // axe (real layout: contrast and target size are evaluated)
  await page.addScriptTag({ content: axeSource });
  const axe = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations", "incomplete"] });
    const pick = (v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 6).map((n) => ({ target: n.target.join(" "), summary: (n.failureSummary || "").split("\n").slice(0, 3).join(" ").slice(0, 300) })) });
    return { violations: r.violations.map(pick), incomplete: r.incomplete.map(pick) };
  });

  // reflow (only meaningful at 320 px)
  const reflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
    dialogOverflow: [...document.querySelectorAll('[role="dialog"] *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === "visible" && e.clientWidth > 0).length }));

  // keyboard
  // Pass 1, default state (history collapsed): every <summary> is a stop and focus stays in the dialog.
  const collapsed = [];
  if (s.view !== "prefs") {
    await page.evaluate(() => { const d = document.querySelector('[role="dialog"]'); if (d) (d.querySelector("button, input, select, textarea, [href]"))?.focus(); });
    for (let i = 0; i < 30; i++) { collapsed.push(await page.evaluate(describe)); await page.keyboard.press("Tab"); }
  }
  const summaries = s.view === "prefs" ? [] : await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] summary')].map((e) => (e.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60)));
  const collapsedCheck = { escaped: collapsed.some((t) => !t.inDialog), summariesMissed: summaries.filter((n) => !collapsed.some((t) => t.name === n)) };

  const tabStops = [];
  // Pass 2: open every collapsed <details> so the controls inside it count as reachable.
  await page.evaluate(() => document.querySelectorAll('[role="dialog"] details').forEach((d) => { d.open = true; }));
  await page.waitForTimeout(100);
  if (s.view !== "prefs") {
    await page.evaluate(() => { const d = document.querySelector('[role="dialog"]'); if (d) (d.querySelector("button, input, select, textarea, [href]"))?.focus(); });
    for (let i = 0; i < 40; i++) {
      tabStops.push(await page.evaluate(describe));
      await page.keyboard.press("Tab");
    }
  } else {
    await page.evaluate(() => document.body.focus());
    for (let i = 0; i < 25; i++) { await page.keyboard.press("Tab"); tabStops.push(await page.evaluate(describe)); }
  }
  // every focusable, visible control inside the dialog must be reachable by Tab
  const reachability = s.view === "prefs" ? null : await page.evaluate((names) => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return { dialog: false };
    const all = [...d.querySelectorAll("button, [href], input, select, textarea, summary, [tabindex]:not([tabindex='-1'])")]
      .filter((e) => !e.disabled && e.getClientRects().length > 0);
    const label = (el) => (el.getAttribute("aria-label") || (el.labels && el.labels[0] && el.labels[0].textContent) || el.textContent || el.getAttribute("placeholder") || el.tagName).trim().replace(/\s+/g, " ").slice(0, 60);
    const seen = new Set(names);
    return { dialog: true, total: all.length, unreachable: all.map(label).filter((n) => !seen.has(n)) };
  }, tabStops.map((t) => t.name));
  let escape = null;
  if (s.view !== "prefs") {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    escape = await page.evaluate(() => ({ dialogOpen: !!document.querySelector('[role="dialog"]'), focus: document.activeElement?.getAttribute("data-testid") || document.activeElement?.tagName }));
    // Open from the trigger by keyboard, close with Escape: focus must return to the trigger.
    await page.getByTestId("reopen").focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    escape.returnFocus = await page.evaluate(() => document.activeElement?.getAttribute("data-testid") || document.activeElement?.tagName);
    await page.getByTestId("reopen").click();
    await page.waitForTimeout(400);
  }

  // text spacing (1.4.12)
  await page.addStyleTag({ content: "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }" });
  await page.waitForTimeout(150);
  const spacingClipped = await page.evaluate(() => [...document.querySelectorAll("button, label, p, span, h2, h3, summary")]
    // Visually-hidden (sr-only) text is clipped on purpose and is excluded.
    .filter((e) => { const cs = getComputedStyle(e); if (e.closest(".sr-only") || (cs.position === "absolute" && e.clientWidth <= 1)) return false;
      return (cs.overflow === "hidden" || cs.overflowX === "hidden" || cs.textOverflow === "ellipsis") && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1); })
    .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(" ").filter((c) => /truncate|line-clamp|overflow/.test(c)).join(".")} "${(e.textContent || "").trim().slice(0, 40)}"`));

  const aria = await page.locator("body").ariaSnapshot().catch((e) => `ariaSnapshot failed: ${e.message}`);
  const resultShown = s.view === "prefs" ? null : await page.evaluate(() => !!document.querySelector('[role="dialog"] section[aria-label], [role="dialog"] [role="region"]'));
  const key = `${s.view}-${s.locale}-${s.theme}-${s.vp}`;
  writeFileSync(path.join(outDir, "aria", `${key}.yml`), aria);
  await page.screenshot({ path: path.join(outDir, `${key}.png`), fullPage: false }).catch(() => {});
  results.push({ ...s, resultShown, collapsedCheck, axe, reflow, tabStops, reachability, escape, spacingClipped, consoleErrors });
  await ctx.close();
}

await browser.close();
await server.close();
writeFileSync(path.join(outDir, "report.json"), JSON.stringify({ generated_at: new Date().toISOString(), browser: "chrome (installed)", results }, null, 2));

// Summary
const sum = { scenarios: results.length, axeViolations: {}, axeIncomplete: {}, reflowFailures: [], focusEscapedDialog: [], focusNotVisible: new Set(), unreachable: new Set(), escapeFailures: [], spacing: new Set(), pageErrors: new Set(), noResultShown: [] };
for (const r of results) {
  for (const v of r.axe.violations) (sum.axeViolations[v.id] ??= new Set()).add(`${r.view}/${r.locale}/${r.theme}/${r.vp}`);
  for (const v of r.axe.incomplete) (sum.axeIncomplete[v.id] ??= new Set()).add(`${r.view}/${r.locale}/${r.theme}/${r.vp}`);
  if (r.vp === "mobile320" && r.reflow.scrollWidth > r.reflow.clientWidth + 1) sum.reflowFailures.push(`${r.view}/${r.locale}/${r.theme}: ${r.reflow.scrollWidth}>${r.reflow.clientWidth}`);
  // Stop 0 in dialog views was focused programmatically by the harness (no :focus-visible); judge keyboard stops only.
  r.tabStops.forEach((t, i) => { if (!(i === 0 && r.view !== "prefs") && t.tag !== "BODY" && !t.visibleIndicator) sum.focusNotVisible.add(`${r.view}: ${t.tag} "${t.name}"`); });
  if (r.view !== "prefs" && r.tabStops.some((t) => !t.inDialog)) sum.focusEscapedDialog.push(`${r.view}/${r.locale}/${r.theme}/${r.vp}`);
  if (r.reachability?.unreachable?.length) for (const n of r.reachability.unreachable) sum.unreachable.add(`${r.view}/${r.vp}: "${n}"`);
  if (r.escape && (r.escape.dialogOpen || r.escape.returnFocus !== "reopen")) sum.escapeFailures.push(`${r.view}/${r.locale}/${r.vp}: open=${r.escape.dialogOpen} focus→${r.escape.returnFocus}`);
  for (const c of r.spacingClipped) sum.spacing.add(`${r.view}: "${c}"`);
  for (const e of r.consoleErrors) sum.pageErrors.add(e);
  if (r.collapsedCheck?.escaped) sum.focusEscapedDialog.push(`collapsed: ${r.view}/${r.locale}/${r.theme}/${r.vp}`);
  for (const n of r.collapsedCheck?.summariesMissed ?? []) sum.unreachable.add(`collapsed ${r.view}/${r.vp}: "${n}"`);
  if (r.resultShown === false) sum.noResultShown.push(`${r.view}/${r.locale}/${r.theme}/${r.vp}`);
}
const out = Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, v instanceof Set ? [...v] : typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([a, b]) => [a, [...b]])) : v]));
writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
