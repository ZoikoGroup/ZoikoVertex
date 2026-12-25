// Custos (public website) cookie / tracking-technologies consent manager.
//
// Implements the Zoiko "Global Cookie Consent & Tracking Technologies
// Standard" (19 Dec 2026) as it applies to the public-website Custos chatbot,
// scoped to this widget only. The website Custos stores no analytics,
// advertising, personalisation, fingerprinting or server-set cookies — only
// first-party browser storage:
//   • Strictly Necessary — anonymous visitor session token (lets you chat).
//   • Functional & Preferences — remembering your conversation across reloads
//     and caching the assistant's setup, both for this browser tab only.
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
// This module is framework-agnostic so storage callers (client, panel) can
// gate writes through it without importing React.

export const POLICY_VERSION = "2026-12-19";
export const INTERFACE_VERSION = "1.0.0";

// The consent receipt itself is strictly-necessary first-party storage. It is
// kept in localStorage so a visitor's choice is remembered across visits and
// we do not re-prompt every session.
export const CONSENT_KEY = "zv-custos-consent-v1";

// Proposed six-month maximum review/renewal interval (section 4).
export const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 180;

export type CategoryId = "necessary" | "functional";

export type ConsentCategory = {
  id: CategoryId;
  name: string;
  required: boolean;
  summary: string;
  items: string[];
};

export type Purposes = Record<CategoryId, boolean>;

export type ConsentState = "unknown" | "rejected" | "partial" | "accepted";

export type ConsentReceipt = {
  v: 1;
  property: "custos-web";
  purposes: Purposes;
  state: ConsentState;
  gpc: boolean;
  locale: string;
  policyVersion: string;
  interfaceVersion: string;
  timestamp: string;
  expiresAt: string;
};

// Categories that apply to the website Custos. "necessary" is always active
// (documented exempt/essential operations); "functional" is optional and gated.
export const CATEGORIES: ConsentCategory[] = [
  {
    id: "necessary",
    name: "Strictly Necessary",
    required: true,
    summary:
      "Lets you send a message and receive an answer. Always active — these cannot be switched off.",
    items: [
      "Anonymous visitor session (a tenantless token so Custos can reply — no account, no personal data)",
    ],
  },
  {
    id: "functional",
    name: "Functional & Preferences",
    required: false,
    summary:
      "Remembers your conversation and the assistant's setup for this browser tab so a page reload doesn't lose your place. Optional.",
    items: [
      "Your conversation history for this tab (so a reload keeps the chat)",
      "A cached copy of the assistant's welcome setup (so it opens faster)",
    ],
  },
];

// Functional-category storage keys this widget controls, in sessionStorage.
// Cleared on withdrawal/rejection (section 3: clear controllable optional
// storage).
export const FUNCTIONAL_KEYS = ["zv-custos-messages", "zv-custos-context"];

const OPTIONAL_CATEGORY_IDS: CategoryId[] = CATEGORIES.filter(
  (c) => !c.required,
).map((c) => c.id);

function hasLocalStorage(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
  } catch {
    return false;
  }
}

function hasSessionStorage(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.sessionStorage !== "undefined";
  } catch {
    return false;
  }
}

// Global Privacy Control — a legally recognised opt-out signal (section 4).
export function isGpc(): boolean {
  try {
    return Boolean(
      typeof navigator !== "undefined" &&
        (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl,
    );
  } catch {
    return false;
  }
}

function localeTag(): string {
  try {
    return (typeof navigator !== "undefined" && navigator.language) || "en";
  } catch {
    return "en";
  }
}

// ─── Receipt storage (fail closed) ──────────────────────────────────────────

function readReceiptRaw(): Partial<ConsentReceipt> | null {
  if (!hasLocalStorage()) return null;
  try {
    const raw = window.localStorage.getItem(CONSENT_KEY);
    if (!raw) return null;
    const receipt = JSON.parse(raw);
    if (!receipt || typeof receipt !== "object") return null;
    return receipt as Partial<ConsentReceipt>;
  } catch {
    return null; // fail closed on parse error
  }
}

function isExpired(receipt: Partial<ConsentReceipt>): boolean {
  if (!receipt?.expiresAt) return true;
  const t = new Date(receipt.expiresAt).getTime();
  return Number.isNaN(t) || t <= Date.now();
}

// A receipt is only honoured when it is well-formed, current-version and
// unexpired. Anything else ⇒ UNKNOWN (deny pending a fresh choice).
function validReceipt(): ConsentReceipt | null {
  const receipt = readReceiptRaw();
  if (!receipt) return null;
  if (receipt.v !== 1) return null;
  if (receipt.policyVersion !== POLICY_VERSION) return null; // reprompt on new policy
  if (isExpired(receipt)) return null;
  if (!receipt.purposes || typeof receipt.purposes !== "object") return null;
  return receipt as ConsentReceipt;
}

// State machine: UNKNOWN | REJECTED | PARTIAL | ACCEPTED (section 3).
// EXPIRED/INVALID collapse into UNKNOWN by returning no valid receipt.
export function getState(): ConsentState {
  const receipt = validReceipt();
  if (!receipt) return "unknown";
  return receipt.state || "unknown";
}

// Deny-by-default gate used everywhere optional storage is written.
export function allows(categoryId: CategoryId): boolean {
  if (categoryId === "necessary") return true; // always active
  const receipt = validReceipt();
  if (!receipt) return false; // UNKNOWN/EXPIRED/INVALID ⇒ denied
  return receipt.purposes[categoryId] === true;
}

// Current purposes map for the UI (optional categories default OFF when no
// valid receipt exists — deny-by-default, including under GPC).
export function getPurposes(): Purposes {
  const receipt = validReceipt();
  const out = { necessary: true } as Purposes;
  for (const id of OPTIONAL_CATEGORY_IDS) {
    out[id] = receipt ? receipt.purposes[id] === true : false;
  }
  return out;
}

export function needsChoice(): boolean {
  return getState() === "unknown";
}

// ─── Subscriptions (so React + storage callers react to changes) ────────────

type Listener = () => void;
const listeners = new Set<Listener>();

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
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
  if (!hasSessionStorage()) return;
  for (const key of FUNCTIONAL_KEYS) {
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}

// ─── Persisting a decision ──────────────────────────────────────────────────

function deriveState(purposes: Purposes): ConsentState {
  const optOn = OPTIONAL_CATEGORY_IDS.filter((id) => purposes[id] === true);
  if (optOn.length === 0) return "rejected";
  if (optOn.length === OPTIONAL_CATEGORY_IDS.length) return "accepted";
  return "partial";
}

// Writes a minimal, pseudonymous consent receipt (section 3). No IP, no
// email, no identifiers beyond the choice itself.
function save(purposesInput: Partial<Purposes>): ConsentReceipt {
  const purposes = { necessary: true } as Purposes;
  for (const id of OPTIONAL_CATEGORY_IDS) {
    purposes[id] = purposesInput[id] === true;
  }

  const state = deriveState(purposes);
  const now = new Date();
  const receipt: ConsentReceipt = {
    v: 1,
    property: "custos-web",
    purposes,
    state,
    gpc: isGpc(),
    locale: localeTag(),
    policyVersion: POLICY_VERSION,
    interfaceVersion: INTERFACE_VERSION,
    timestamp: now.toISOString(),
    expiresAt: new Date(now.getTime() + MAX_AGE_MS).toISOString(),
  };

  if (hasLocalStorage()) {
    try {
      window.localStorage.setItem(CONSENT_KEY, JSON.stringify(receipt));
    } catch {
      /* storage may be unavailable; fail closed — allows() stays false */
    }
  }

  // On any newly-denied optional category, immediately clear its storage.
  if (!purposes.functional) purgeFunctional();

  emit();
  return receipt;
}

export function acceptAll(): ConsentReceipt {
  const purposes = { necessary: true } as Purposes;
  for (const id of OPTIONAL_CATEGORY_IDS) purposes[id] = true;
  return save(purposes);
}

export function rejectAll(): ConsentReceipt {
  const purposes = { necessary: true } as Purposes;
  for (const id of OPTIONAL_CATEGORY_IDS) purposes[id] = false;
  return save(purposes);
}

export function savePreferences(purposes: Partial<Purposes>): ConsentReceipt {
  return save(purposes || {});
}

// Withdrawal is equivalent to rejecting optional categories and stopping
// collection immediately (section 3).
export function withdraw(): ConsentReceipt {
  return rejectAll();
}

export function getReceipt(): ConsentReceipt | null {
  return validReceipt();
}
