// ─── Public website chat (PUBLIC_WEB mode) ───────────────────────────────────
// ZV-WEBCHAT-REQ-001: the public website reuses the existing Custos engine
// through this controlled surface. Every request here is:
//   • anonymous and tenantless (visitor token only — no email, workspace, role)
//   • forced to surface "public" server-side, whatever the client sends
//   • answered only from data/publicKnowledge.json, after the shared guardrails
//   • never persisted to the platform conversation tables, and its text is
//     never written to logs or the unknown-prompt tracker
const { randomUUID } = require("crypto");
const knowledgeDocument = require("../data/knowledge.json");
const publicKnowledge = require("../data/publicKnowledge.json");
const { signVisitorToken, PUBLIC_MODE } = require("../middlewares/auth");
const { generateHybridReply } = require("../services/chatService");

const MAX_MESSAGE_LENGTH = 1000;
const MAX_SUGGESTIONS = 4;
const PUBLIC_SITE_URL = (process.env.PUBLIC_SITE_URL || "https://zoikovertex.com").replace(/\/$/, "");
const PRIVACY_URL = `${PUBLIC_SITE_URL}/privacy`;
const PLATFORM_LOGIN_URL = process.env.PLATFORM_LOGIN_URL || "https://getzoikovertex.com/login";

const pageLabels = new Map(
  (knowledgeDocument.page_registry || []).map((page) => [page.path, page.label]),
);

const presentation = publicKnowledge.presentation || {};
const PUBLIC_QUICK_ACTIONS = (presentation.quick_actions || []).map(
  ({ label, prompt, icon, description }) => ({ label, prompt, icon, description }),
);
const PUBLIC_MODE_BADGE = presentation.public_mode || null;
const GREETING = presentation.greeting || null;
const SAFETY_NOTE = presentation.safety_note || "";
const SPECIALISTS = presentation.specialists || null;
// Optional per-answer action buttons, keyed by intent id (or by FAQ question via
// highlight_aliases). Content-owner-curated; empty until authored.
const ANSWER_ACTIONS = presentation.answer_actions || {};
const HIGHLIGHTS = presentation.highlights || {};
const HIGHLIGHT_ALIASES = presentation.highlight_aliases || {};

// Build a {label,url} list from an array of {label,route}, keeping only safe,
// same-site relative routes.
function buildRouteLinks(options) {
  return (options || [])
    .filter((o) => o && typeof o.route === "string" && /^\/[\w\-/]*$/.test(o.route))
    .map((o) => ({ label: o.label, url: `${PUBLIC_SITE_URL}${o.route}` }));
}

const SPECIALIST_CARD = SPECIALISTS
  ? {
      title: SPECIALISTS.title || "Need a specialist?",
      subtitle: SPECIALISTS.subtitle || "Get expert help from our team.",
      options: buildRouteLinks(SPECIALISTS.options),
    }
  : null;

// Feature-card rows for an answer, keyed by intent id (or by FAQ question via
// highlight_aliases). Only title/description/icon reach the browser.
function buildHighlights(reply) {
  const key = HIGHLIGHTS[reply.intent] ? reply.intent : HIGHLIGHT_ALIASES[reply.matchedQuestion];
  return (HIGHLIGHTS[key] || []).map(({ icon, title, description }) => ({ icon, title, description }));
}

function buildLinks(route) {
  if (!route || typeof route !== "string" || route === "/") return [];
  if (!/^\/[\w\-/]*$/.test(route)) return [];
  return [{ label: pageLabels.get(route) || "Learn more", url: `${PUBLIC_SITE_URL}${route}` }];
}

// The primary citation for an answer — the page the reply was grounded in.
// Rendered as "View source: <label> →".
function buildSource(route) {
  if (!route || typeof route !== "string" || route === "/" || !/^\/[\w\-/]*$/.test(route)) return null;
  return { label: pageLabels.get(route) || "Learn more", url: `${PUBLIC_SITE_URL}${route}` };
}

// Optional curated action buttons for an answer (e.g. "See approval controls",
// "Open Trust Center"), keyed by intent or matched FAQ question.
function buildActions(reply) {
  const key = ANSWER_ACTIONS[reply.intent] ? reply.intent : ANSWER_ACTIONS[reply.matchedQuestion];
  return buildRouteLinks(ANSWER_ACTIONS[key]);
}

// Page context is advisory only (WEB-UX-002): it is validated and logged as a
// path, and never influences knowledge scope, policy, or authority.
function readPagePath(pageContext) {
  const pagePath = pageContext?.path;
  return typeof pagePath === "string" && pagePath.length <= 200 && /^\/[\w\-/]*$/.test(pagePath)
    ? pagePath
    : null;
}

function logPublicEvent(fields) {
  // Structured, content-free log line so public traffic is distinguishable from
  // platform traffic (section 8 observability). Never includes message text.
  console.log(JSON.stringify({ event: "custos_public_chat", mode: PUBLIC_MODE, ...fields }));
}

function createVisitorSession(_req, res) {
  const { token, expiresIn } = signVisitorToken();
  return res.json({ success: true, token, expiresIn, mode: PUBLIC_MODE });
}

function getPublicContext(_req, res) {
  return res.json({
    success: true,
    context: {
      assistantName: "Custos",
      productName: "ZoikoVertex",
      welcomeTitle: presentation.welcome?.title || "Welcome to ZoikoVertex",
      welcomeMessage:
        presentation.welcome?.message ||
        "I'm Custos, the ZoikoVertex assistant. I can help you explore the platform, governance features, pricing, and demos.",
      publicMode: PUBLIC_MODE_BADGE,
      greeting: GREETING,
      safetyNote: SAFETY_NOTE,
      specialists: SPECIALIST_CARD,
      quickActions: PUBLIC_QUICK_ACTIONS,
      privacyNotice:
        "Custos is an automated assistant that answers from approved ZoikoVertex public information. Please don't share passwords, payment details, or other sensitive information.",
      privacyUrl: PRIVACY_URL,
      contactSalesUrl: `${PUBLIC_SITE_URL}/contact-sales`,
      supportUrl: `${PUBLIC_SITE_URL}/support`,
      loginUrl: PLATFORM_LOGIN_URL,
      maxMessageLength: MAX_MESSAGE_LENGTH,
    },
  });
}

async function sendPublicMessage(req, res) {
  const startedAt = Date.now();
  const { message, pageContext } = req.body || {};

  if (typeof message !== "string" || !message.trim()) {
    return res.status(400).json({ success: false, message: "Please type a question." });
  }

  if (message.length > MAX_MESSAGE_LENGTH) {
    return res.status(400).json({
      success: false,
      message: `Please keep your question under ${MAX_MESSAGE_LENGTH} characters.`,
    });
  }

  try {
    const reply = await generateHybridReply(
      message.trim(),
      "en",
      [],
      `public:${req.visitor.visitorId}`,
      null,
      { surface: "public" },
    );

    logPublicEvent({
      intent: reply.intent,
      outcome: /^(guardrail_|out_of_scope|account_specific)/.test(reply.intent)
        ? "declined"
        : reply.intent === "fallback"
          ? "unresolved"
          : "answered",
      page: readPagePath(pageContext),
      latencyMs: Date.now() - startedAt,
    });

    // Return only what the widget needs — no confidence scores, matched
    // questions, or other engine internals.
    return res.json({
      success: true,
      message: {
        id: randomUUID(),
        answer: reply.answer,
        suggestions: (reply.suggestions || []).slice(0, MAX_SUGGESTIONS),
        links: buildLinks(reply.route),
        source: buildSource(reply.route),
        actions: buildActions(reply),
        highlights: buildHighlights(reply),
        intent: reply.intent,
      },
    });
  } catch (error) {
    logPublicEvent({ intent: "error", outcome: "error", latencyMs: Date.now() - startedAt });
    console.error("[PublicChat] Reply failed:", error.message);
    return res.status(500).json({
      success: false,
      message: "Custos is unavailable right now. You can still reach us at info@zoikovertex.com.",
    });
  }
}

// Thumbs up/down on an answer. Content-free: we record only the opaque message
// id and the vote — never the question or answer text — and it is not persisted
// to the platform conversation tables.
function submitPublicFeedback(req, res) {
  const { messageId, vote } = req.body || {};

  if (typeof messageId !== "string" || !messageId.trim() || messageId.length > 100) {
    return res.status(400).json({ success: false, message: "Missing message reference." });
  }
  if (vote !== "up" && vote !== "down") {
    return res.status(400).json({ success: false, message: "Invalid vote." });
  }

  console.log(
    JSON.stringify({ event: "custos_public_feedback", mode: PUBLIC_MODE, messageId, vote }),
  );
  return res.json({ success: true });
}

module.exports = { createVisitorSession, getPublicContext, sendPublicMessage, submitPublicFeedback };
