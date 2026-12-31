/**
 * Display-only label helpers for roles.ts / agentAuthority.ts, and the CSV builder.
 * en-US must render exactly the data modules' English; a missing catalogue key must
 * fall back to the data value; CSV English output must be byte-identical to the
 * previous hand-rolled export.
 */
import type { ReactNode } from "react";
import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../messages/en-US.json";
import { ROLE_ARCHITECTURE, CONTROL_LAYERS } from "@/lib/roles";
import { AGENT_STATES, CHANNELS, AGENT_ACTIONS, AGENT_TYPES, AGENT_MODES, AGENT_TEMPLATES } from "@/lib/agentAuthority";
import {
  useRoleLabels,
  useRoleLabel,
  useControlLayerLabels,
  useAgentStateLabel,
  useAgentChannelLabel,
  useAgentActionLabel,
  useAgentTypeLabels,
  useAgentModeLabels,
  useAgentTemplateLabels,
} from "@/lib/i18nfx/labels";
import { toCsv, escapeCsvField, withBomIfNonAscii, UTF8_BOM } from "@/lib/i18nfx/csv";

type Msgs = Record<string, unknown>;
const NAMESPACES = [
  "roleLabels", "controlLayerLabels", "agentStateLabels", "agentChannelLabels", "agentActionLabels",
  "agentTypeLabels", "agentModeLabels", "agentTemplateLabels",
];
const withoutLabelNamespaces = Object.fromEntries(
  Object.entries(en as Msgs).filter(([ns]) => !NAMESPACES.includes(ns)),
);

const wrapperFor = (messages: Msgs, locale = "en-US") =>
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <NextIntlClientProvider locale={locale} messages={messages as never} onError={() => {}}>
        {children}
      </NextIntlClientProvider>
    );
  };

const useAll = () => ({
  role: useRoleLabels(),
  roleName: useRoleLabel(),
  layer: useControlLayerLabels(),
  state: useAgentStateLabel(),
  channel: useAgentChannelLabel(),
  action: useAgentActionLabel(),
  type: useAgentTypeLabels(),
  mode: useAgentModeLabels(),
  template: useAgentTemplateLabels(),
});

function expectIdenticalToData(h: ReturnType<typeof useAll>) {
  for (const r of ROLE_ARCHITECTURE) {
    expect(h.roleName(r)).toBe(r.name);
    expect(h.role.name(r)).toBe(r.name);
    expect(h.role.category(r)).toBe(r.category);
    expect(h.role.layer(r)).toBe(r.layer);
    expect(h.role.description(r)).toBe(r.description);
    r.responsibilities.forEach((resp, i) => expect(h.role.responsibility(r, i)).toBe(resp));
  }
  for (const [key, layer] of Object.entries(CONTROL_LAYERS)) {
    expect(h.layer.name(key, layer)).toBe(layer.name);
    expect(h.layer.description(key, layer)).toBe(layer.description);
  }
  for (const [id, s] of Object.entries(AGENT_STATES)) expect(h.state(id, s.label)).toBe(s.label);
  for (const c of CHANNELS) expect(h.channel(c)).toBe(c.label);
  for (const a of AGENT_ACTIONS) expect(h.action(a)).toBe(a.label);
  for (const [helper, items] of [[h.type, AGENT_TYPES], [h.mode, AGENT_MODES], [h.template, AGENT_TEMPLATES]] as const) {
    for (const item of items) {
      expect(helper.label(item)).toBe(item.label);
      expect(helper.description(item)).toBe(item.description);
    }
  }
}

describe("label helpers", () => {
  it("en-US renders exactly the data modules' English for every role, layer, state, channel, action, type, mode and template", () => {
    const { result } = renderHook(useAll, { wrapper: wrapperFor(en as Msgs) });
    expectIdenticalToData(result.current);
  });

  it("en-US catalogue really carries the strings (not just the fallback)", () => {
    const m = en as unknown as Record<string, Record<string, Record<string, unknown>>>;
    for (const r of ROLE_ARCHITECTURE) expect(m.roleLabels[r.id].name).toBe(r.name);
    for (const [id, s] of Object.entries(AGENT_STATES)) expect(m.agentStateLabels[id]).toBe(s.label);
    // Brand / platform names are deliberately not in the catalogue.
    expect(Object.keys(m.agentChannelLabels).sort()).toEqual(["blog_cms", "internal"]);
  });

  it("falls back to the data value when the namespace is missing", () => {
    const { result } = renderHook(useAll, { wrapper: wrapperFor(withoutLabelNamespaces) });
    expectIdenticalToData(result.current);
  });

  it("uses a translated catalogue value when present and falls back per missing key", () => {
    const messages = {
      ...withoutLabelNamespaces,
      roleLabels: { ADMIN: { name: "Administrateur" } },
      agentStateLabels: { PAUSED: "En pause" },
    };
    const { result } = renderHook(useAll, { wrapper: wrapperFor(messages, "fr-FR") });
    const admin = ROLE_ARCHITECTURE.find((r) => r.id === "ADMIN")!;
    expect(result.current.roleName(admin)).toBe("Administrateur");
    expect(result.current.role.description(admin)).toBe(admin.description); // key missing → English
    expect(result.current.state("PAUSED", AGENT_STATES.PAUSED.label)).toBe("En pause");
    expect(result.current.state("ACTIVE", AGENT_STATES.ACTIVE.label)).toBe("Active");
  });

  it("never looks up ids containing a dot", () => {
    const { result } = renderHook(useAll, { wrapper: wrapperFor(en as Msgs) });
    expect(result.current.roleName({ id: "ADMIN.name", name: "Literal" })).toBe("Literal");
    expect(result.current.state("a.b", "Raw")).toBe("Raw");
  });
});

describe("toCsv", () => {
  // The operations run-log export before localization (agents/operations/page.tsx).
  const COLS = [
    ["id", "Run ID"], ["agent_name", "Agent"], ["agent_type", "Type"], ["workflow_name", "Workflow"],
    ["status", "Status"], ["severity", "Severity"], ["policy_result", "Policy"], ["evidence_status", "Evidence"],
    ["owner_name", "Owner"], ["brand_name", "Brand"], ["channel", "Channel"], ["environment", "Environment"],
    ["created_at", "Created"], ["due_at", "Due"], ["last_event_at", "Last Event"],
  ] as const;
  const PREVIOUS_HEADER =
    '"Run ID","Agent","Type","Workflow","Status","Severity","Policy","Evidence","Owner","Brand","Channel","Environment","Created","Due","Last Event"';
  const runs: Record<string, unknown>[] = [
    { id: "r1", agent_name: 'Acme "Pro", v2', agent_type: "content", status: "RUNNING", created_at: "2026-01-02T03:04:05.000Z", due_at: null, severity: 3 },
    { id: "r2", agent_name: "Multi\nline", channel: "linkedin", last_event_at: undefined },
  ];
  const previousExport = (rows: Record<string, unknown>[]) => {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header = COLS.map(([, label]) => esc(label)).join(",");
    const body = rows.map((r) => COLS.map(([k]) => esc(r[k])).join(","));
    return [header, ...body].join("\r\n");
  };

  it("English output is byte-identical to the previous export", () => {
    const headers = COLS.map(([k]) => (en as unknown as { agentOps: { runsCsvHeaders: Record<string, string> } }).agentOps.runsCsvHeaders[k]);
    const out = toCsv(runs.map((r) => COLS.map(([k]) => r[k])), headers, { quoting: "all" });
    expect(out.split("\r\n")[0]).toBe(PREVIOUS_HEADER);
    expect(out).toBe(previousExport(runs));
    expect(out.charCodeAt(0)).not.toBe(0xfeff);
  });

  it("escapes commas, quotes and newlines (minimal quoting) and doubles inner quotes", () => {
    expect(escapeCsvField("plain")).toBe("plain");
    expect(escapeCsvField("a,b")).toBe('"a,b"');
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvField("x\ny")).toBe('"x\ny"');
    expect(escapeCsvField("x\ry")).toBe('"x\ry"');
    expect(escapeCsvField(null)).toBe("");
    expect(escapeCsvField(42)).toBe("42");
    expect(toCsv([["1", "a,b"]], ["Id", 'Na"me'])).toBe('Id,"Na""me"\r\n1,"a,b"');
  });

  it("adds a UTF-8 BOM only when content has non-ASCII characters", () => {
    expect(withBomIfNonAscii("abc")).toBe("abc");
    expect(toCsv([["2026-01-02T03:04:05.000Z", 12.5]], ["Erstellt", "Betrag"])).toBe("Erstellt,Betrag\r\n2026-01-02T03:04:05.000Z,12.5");
    const localized = toCsv([["r1"]], ["Идентификатор, запуска"]);
    expect(localized.startsWith(UTF8_BOM)).toBe(true);
    expect(localized.slice(1)).toBe('"Идентификатор, запуска"\r\nr1');
    expect(toCsv([["Café"]], ["Name"]).startsWith(UTF8_BOM)).toBe(true);
  });

  it("keeps data cells raw (no locale formatting)", () => {
    expect(toCsv([[1234567.89, "2026-01-02T03:04:05.000Z", "IN_REVIEW"]], ["a", "b", "c"], { quoting: "all" }))
      .toBe('"a","b","c"\r\n"1234567.89","2026-01-02T03:04:05.000Z","IN_REVIEW"');
  });
});
