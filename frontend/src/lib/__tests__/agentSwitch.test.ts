import { describe, it, expect } from "vitest";
import { canToggleAgents, isKbAgentOff, isOffResult, validationAgentStates } from "../agentSwitch";

describe("validationAgentStates", () => {
  it("reports each seeded validation agent on/off in chain order", () => {
    const states = validationAgentStates([
      { name: "Evidence / KB Agent", status: "PAUSED" },
      { name: "Policy Check Agent", status: "ACTIVE" },
      { name: "Some Custom Agent", status: "PAUSED" },
    ]);
    expect(states).toEqual([
      { name: "Policy Check Agent", on: true },
      { name: "Evidence / KB Agent", on: false },
    ]);
  });

  it("keeps an agent on when an ACTIVE duplicate exists, and treats SUSPENDED as on", () => {
    expect(
      validationAgentStates([
        { name: "Policy Check Agent", status: "PAUSED" },
        { name: "Policy Check Agent", status: "ACTIVE" },
        { name: "Image Validation Agent", status: "SUSPENDED" },
      ]),
    ).toEqual([
      { name: "Policy Check Agent", on: true },
      { name: "Image Validation Agent", on: true },
    ]);
  });
});

describe("canToggleAgents", () => {
  it("allows only admins, workspace owners and superadmins", () => {
    expect(canToggleAgents("ADMIN", false)).toBe(true);
    expect(canToggleAgents("workspace_owner", false)).toBe(true);
    expect(canToggleAgents("AGENT_OPERATOR", false)).toBe(false);
    expect(canToggleAgents("AGENT_ARCHITECT", false)).toBe(false);
    expect(canToggleAgents("MEMBER", false)).toBe(false);
    expect(canToggleAgents(null, false)).toBe(false);
    expect(canToggleAgents(null, true)).toBe(true);
  });
});

describe("run-trace helpers", () => {
  it("recognises an Off step and nothing else", () => {
    expect(isOffResult("Off — Turned off in Agent Studio; this check did not run.")).toBe(true);
    expect(isOffResult("PASS — fine")).toBe(false);
    expect(isOffResult("Skipped — No images attached to the post.")).toBe(false);
    expect(isOffResult(undefined)).toBe(false);
  });

  it("detects the Evidence / KB Agent being off", () => {
    expect(
      isKbAgentOff([
        { name: "Policy Check Agent", result: "PASS — ok" },
        { name: "Evidence / KB Agent", result: "Off — Turned off in Agent Studio; this check did not run." },
      ]),
    ).toBe(true);
    expect(isKbAgentOff([{ name: "Evidence / KB Agent", result: "Skipped — No claim to verify" }])).toBe(false);
    expect(isKbAgentOff([{ name: "Policy Check Agent", result: "Off — x" }])).toBe(false);
    expect(isKbAgentOff(undefined)).toBe(false);
  });
});
