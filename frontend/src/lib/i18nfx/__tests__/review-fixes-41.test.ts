import { describe, expect, it } from "vitest";
import { matchServerError } from "../serverErrors";

describe("Section 41 frontend security review fixes", () => {
  it("guards matchServerError regex matching against oversized inputs (>512 chars)", () => {
    const huge = "Role " + "a".repeat(600) + " cannot escalate";
    expect(matchServerError(huge)).toBeNull();
  });
});
