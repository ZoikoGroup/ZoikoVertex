// Custos cookie / tracking-technologies consent manager.
//
// Implements the Zoiko "Global Cookie Consent & Tracking Technologies
// Standard" (19 Dec 2026) as it applies to the Custos chatbot, scoped to
// this widget only. Custos stores no analytics, advertising, personalisation,
// fingerprinting or server-set cookies — only:
//   • Strictly Necessary — auth token + authenticated chat session.
//   • Functional & Preferences — theme/language, message/onboarding drafts,
//     and the "mailSent" UI flag.
//
// Core rules honoured here:
//   • Deny-by-default: optional storage stays OFF until explicit consent.
//   • Fail closed: on any read/parse/signal error, treat as denied.
//   • No consent inferred from scroll, navigation, timeout or dismiss.
//   • Equal prominence of accept/reject is enforced in the UI layer.
//   • Pseudonymous consent receipt (no IP, no email) with policy/interface
//     version, locale, GPC signal, and a 6-month expiry.
//   • Global Privacy Control (navigator.globalPrivacyControl / Sec-GPC) is
//     detected and recorded; optional categories default OFF when present.
//
// This module is framework-agnostic so storage services can gate writes
// through it without importing React.

export const POLICY_VERSION = "2026-12-19";
export const INTERFACE_VERSION = "1.0.0";
export const CONSENT_KEY = "custos-consent-v1";

// Proposed six-month maximum review/renewal interval (section 4).
export const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 180;

// Categories that apply to Custos. "necessary" is always active (documented
// exempt/essential operations); "functional" is optional and gated.
export const CATEGORIES = [
  {
    id: "necessary",
    name: "Strictly Necessary",
    required: true,
    summary:
      "Keeps you signed in and your conversation working. Always active — these cannot be switched off.",
    items: [
      "Authentication token (keeps your Custos session valid)",
      "Chat session (remembers your active conversation across reloads)",
    ],
  },
  {
    id: "functional",
    name: "Functional & Preferences",
    required: false,
    summary:
      "Remembers your preferences and in-progress input to improve the experience. Optional.",
    items: [
      "Theme and language preference",
      "Unsent message / contact-form drafts",
      "Remembering that you have sent the contact form",
    ],
  },
];

// Functional-category storage keys this widget controls. Cleared on
// withdrawal/rejection (section 3: clear controllable optional storage).
export const FUNCTIONAL_KEYS = [
  "zt-chatbot-prefs",
  "zt-chatbot-draft",
  "mailSent",
];

const OPTIONAL_CATEGORY_IDS = CATEGORIES.filter((c) => !c.required).map(
  (c) => c.id,
);

function isBrowser() {
  return typeof window !== "undefined" && typeof localStorage !== "undefined";
}

// Global Privacy Control — a legally recognised opt-out signal (section 4).
export function isGpc() {
  try {
    return Boolean(
      typeof navigator !== "undefined" && navigator.globalPrivacyControl,
    );
  } catch {
    return false;
  }
}

function localeTag() {
  try {
    return (typeof navigator !== "undefined" && navigator.language) || "en";
  } catch {
    return "en";
  }
}

// ─── Receipt storage (fail closed) ──────────────────────────────────────────

function readReceiptRaw() {
  if (!isBrowser()) return null;
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    if (!raw) return null;
    const receipt = JSON.parse(raw);
    if (!receipt || typeof receipt !== "object") return null;
    return receipt;
  } catch {
    return null; // fail closed on parse error
  }
}

function isExpired(receipt) {
  if (!receipt?.expiresAt) return true;
  const t = new Date(receipt.expiresAt).getTime();
  return Number.isNaN(t) || t <= Date.now();
}

// A receipt is only honoured when it is well-formed, current-version and
// unexpired. Anything else ⇒ UNKNOWN (deny pending a fresh choice).
function validReceipt() {
  const receipt = readReceiptRaw();
  if (!receipt) return null;
  if (receipt.v !== 1) return null;
  if (receipt.policyVersion !== POLICY_VERSION) return null; // reprompt on new policy
  if (isExpired(receipt)) return null;
  if (!receipt.purposes || typeof receipt.purposes !== "object") return null;
  return receipt;
}

// State machine: UNKNOWN | REJECTED | PARTIAL | ACCEPTED (section 3).
// EXPIRED/INVALID collapse into UNKNOWN by returning no valid receipt.
export function getState() {
  const receipt = validReceipt();
  if (!receipt) return "unknown";
  return receipt.state || "unknown";
}

// Deny-by-default gate used everywhere optional storage is written.
export function allows(categoryId) {
  if (categoryId === "necessary") return true; // always active
  const receipt = validReceipt();
  if (!receipt) return false; // UNKNOWN/EXPIRED/INVALID ⇒ denied
  return receipt.purposes[categoryId] === true;
}

// Current purposes map for the UI (optional categories reflect GPC when no
// valid receipt exists: GPC ⇒ default OFF).
export function getPurposes() {
  const receipt = validReceipt();
  if (receipt) {
    const out = { necessary: true };
    for (const id of OPTIONAL_CATEGORY_IDS) {
      out[id] = receipt.purposes[id] === true;
    }
    return out;
  }
  const out = { necessary: true };
  for (const id of OPTIONAL_CATEGORY_IDS) out[id] = false; // deny-by-default
  return out;
}

export function needsChoice() {
  return getState() === "unknown";
}

// ─── Subscriptions (so React + storage layers react to changes) ─────────────

const listeners = new Set();
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* a bad listener must not break consent propagation */
    }
  }
}

// ─── Clearing controllable optional storage ─────────────────────────────────

function purgeFunctional() {
  if (!isBrowser()) return;
  for (const key of FUNCTIONAL_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}

// ─── Persisting a decision ──────────────────────────────────────────────────

function deriveState(purposes) {
  const optOn = OPTIONAL_CATEGORY_IDS.filter((id) => purposes[id] === true);
  if (optOn.length === 0) return "rejected";
  if (optOn.length === OPTIONAL_CATEGORY_IDS.length) return "accepted";
  return "partial";
}

// Writes a minimal, pseudonymous consent receipt (section 3). No IP, no
// email, no identifiers beyond the choice itself.
function save(purposesInput) {
  const purposes = { necessary: true };
  for (const id of OPTIONAL_CATEGORY_IDS) {
    purposes[id] = purposesInput[id] === true;
  }

  const state = deriveState(purposes);
  const now = new Date();
  const receipt = {
    v: 1,
    property: "custos",
    purposes,
    state,
    gpc: isGpc(),
    locale: localeTag(),
    policyVersion: POLICY_VERSION,
    interfaceVersion: INTERFACE_VERSION,
    timestamp: now.toISOString(),
    expiresAt: new Date(now.getTime() + MAX_AGE_MS).toISOString(),
  };

  if (isBrowser()) {
    try {
      localStorage.setItem(CONSENT_KEY, JSON.stringify(receipt));
    } catch {
      /* storage may be unavailable; fail closed — allows() stays false */
    }
  }

  // On any newly-denied optional category, immediately clear its storage.
  for (const id of OPTIONAL_CATEGORY_IDS) {
    if (!purposes[id] && id === "functional") purgeFunctional();
  }

  emit();
  return receipt;
}

export function acceptAll() {
  const purposes = { necessary: true };
  for (const id of OPTIONAL_CATEGORY_IDS) purposes[id] = true;
  return save(purposes);
}

export function rejectAll() {
  const purposes = { necessary: true };
  for (const id of OPTIONAL_CATEGORY_IDS) purposes[id] = false;
  return save(purposes);
}

export function savePreferences(purposes) {
  return save(purposes || {});
}

// Withdrawal is equivalent to rejecting optional categories and stopping
// collection immediately (section 3).
export function withdraw() {
  return rejectAll();
}

export function getReceipt() {
  return validReceipt();
}
