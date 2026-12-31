/**
 * Captures the isolated local preview (scripts/i18nfx-preview) with the installed Google Chrome.
 * Needs the three preview processes running (translation service :8088, preview backend :5106,
 * Vite :5198). Usage: node scripts/i18nfx-preview/screenshots.mjs <outDir>
 * Every result shown comes from the running local services; nothing is mocked here.
 */
import { chromium } from "playwright";
import { mkdirSync } from "fs";

const out = process.argv[2];
if (!out) { console.error("usage: screenshots.mjs <outDir>"); process.exit(2); }
mkdirSync(out, { recursive: true });
const URL = process.env.PREVIEW_URL ?? "http://127.0.0.1:5198/";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on("response", (r) => { if (r.status() >= 400 && r.url().includes("/api/")) console.log("HTTP", r.status(), r.url()); });
const shot = async (name, opts = {}) => { await page.screenshot({ path: `${out}/${name}.png`, ...opts }); console.log("wrote", name); };
const open = async (hash, locale = "en-US") => {
  await ctx.addCookies([{ name: "zv_ui_locale", value: locale, url: URL }]);
  // A hash-only goto does not reload: load a blank page first so the cookie and state apply.
  await page.goto("about:blank"); await page.goto(`${URL}#${hash}`); await page.waitForLoadState("networkidle"); await page.waitForTimeout(800);
};
const tools = async (item) => {
  const btn = page.locator("[data-testid=header-actions] button").last();
  // Click once and wait for the state, not for visibility: the popover fades in, so an early
  // visibility check followed by a second click would close it again.
  await btn.click();
  await page.waitForFunction((el) => el.getAttribute("aria-expanded") === "true", await btn.elementHandle(), { timeout: 5000 });
  await page.waitForTimeout(500);
  if (item) await page.getByRole("menuitem").nth(item === "translator" ? 0 : 1).click(); await page.waitForTimeout(600); };
const waitDone = async () => {
  // Done when a result card or an error is shown (role=alert), whichever comes first.
  await page.waitForFunction(() => { const d = document.querySelector("[role=dialog]"); return !!d && (/Machine-generated|Review before use/.test(d.textContent ?? "") || !!d.querySelector("[role=alert]")); }, null, { timeout: 240000 });
  await page.waitForTimeout(800);
};

// 1 Header: language selector (native select; its options are logged below) + Tools button.
await open("overview");
console.log("language options:", await page.$$eval("[data-testid=header-actions] select option", (o) => o.map((x) => x.textContent)));
await shot("01-header-and-overview");
// 2 Tools menu open.
await tools(); await shot("02-tools-menu"); await page.keyboard.press("Escape");

// 3 Translator en→fr with a real result.
await open("overview"); await tools("translator");
const dlg = page.getByRole("dialog");
console.log("translator targets:", await dlg.locator("select").nth(1).locator("option").evaluateAll((o) => o.map((x) => x.value)));
console.log("translator sources:", await dlg.locator("select").nth(0).locator("option").evaluateAll((o) => o.map((x) => x.value)));
await dlg.locator("select").nth(0).selectOption("en");
await dlg.locator("select").nth(1).selectOption("fr");
await dlg.locator("textarea").fill("Your campaign is scheduled for tomorrow morning. Please review the budget before 5 pm.");
await dlg.getByRole("button", { name: /^Translate$/ }).click(); await waitDone(); await shot("03-translator-en-fr");
// Save the result as a draft (in-memory store), so the Translation Drafts page has a real entry.
await dlg.getByRole("button", { name: /^Save as draft$/ }).click(); await page.waitForTimeout(1500); await shot("03b-translator-saved-draft");
// 4 Translator en→ar (RTL output).
await dlg.locator("select").nth(1).selectOption("ar");
await dlg.getByRole("button", { name: /^Translate$/ }).click(); await waitDone(); await shot("04-translator-en-ar");
await page.keyboard.press("Escape");

// 5/6 Currency converter with Frankfurter daily reference rates (indicative).
await open("overview"); await tools("converter");
const cd = page.getByRole("dialog");
await cd.locator("input").first().fill("100.00");
await cd.locator("select").nth(0).selectOption("USD"); await cd.locator("select").nth(1).selectOption("EUR");
await cd.getByRole("button", { name: /^Convert$/ }).click(); await page.waitForTimeout(2000); await shot("05-converter-usd-eur");
await cd.locator("input").first().fill("2500");
await cd.locator("select").nth(0).selectOption("EUR"); await cd.locator("select").nth(1).selectOption("INR");
await cd.getByRole("button", { name: /^Convert$/ }).click(); await page.waitForTimeout(2000); await shot("06-converter-eur-inr");
await cd.locator("input").nth(1).fill("dirham"); await page.waitForTimeout(500); await shot("06b-converter-search");
await page.keyboard.press("Escape");

// 7 Inbox Translate, 8 Publish Translate.
for (const [hash, name] of [["inbox", "07-inbox-translate"], ["publish", "08-publish-translate"]]) {
  await open(hash); await shot(`${name}-button`);
  await page.locator("main button").first().click(); await page.waitForTimeout(800);
  const d = page.getByRole("dialog");
  if (await d.count()) {
    const sel = d.locator("select").nth(1);
    if (await sel.count()) await sel.selectOption(hash === "inbox" ? "de" : "es");
    const go = d.getByRole("button", { name: /^Translate$/ });
    if (await go.count()) { await go.click(); await waitDone(); }
  } else { await page.waitForTimeout(15000); }
  await shot(name);
  await page.keyboard.press("Escape");
}

// 9 Profile preferences, 10 Translation Drafts.
await open("profile"); await shot("09-profile-preferences", { fullPage: true });
await open("translations"); await page.waitForTimeout(1500); await shot("10-translation-drafts", { fullPage: true });
// "Send for review" needs the Review Queue (Supabase), which this preview cannot reach by design.
const send = page.getByRole("button", { name: /Send for review|Submit for review/ }).first();
if (await send.count()) { await send.click(); await page.waitForTimeout(2500); await shot("10b-translation-drafts-send-for-review", { fullPage: true }); }

// 11/12 The interface in French and German (machine-drafted catalogue, Preview / Not verified).
await open("overview", "fr-FR"); await tools(); await shot("11-ui-fr-FR-tools-menu"); await page.keyboard.press("Escape");
await open("overview", "de-DE"); await tools("converter");
{ const c = page.getByRole("dialog"); await c.locator("input").first().fill("100.00"); await c.getByRole("button").filter({ hasText: /Umrechnen/ }).click(); await page.waitForTimeout(2000); }
await shot("12-ui-de-DE-converter"); await page.keyboard.press("Escape");
await open("profile", "fr-FR"); await shot("13-ui-fr-FR-profile", { fullPage: true });
await ctx.addCookies([{ name: "zv_ui_locale", value: "en-US", url: URL }]);
await browser.close();
