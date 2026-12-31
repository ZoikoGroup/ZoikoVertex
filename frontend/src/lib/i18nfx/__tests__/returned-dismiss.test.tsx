import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, waitFor } from "@testing-library/react";
import { screen } from "@testing-library/dom";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../messages/en-US.json";

// Report §37.2: on the "Returned items" page the approval card's button is labelled "Dismiss" and its
// handler (named handleResubmit) posts approvals-v2 action "cancel" (status CANCELLED). The label is
// therefore correct, as on GitHub main; on success the card is removed from the list at once.
const posts: { url: string; body: unknown }[] = [];
const approval = {
  id: "ap-1", title: "Spring launch post", item_type: "post", platform: "linkedin", risk_level: "LOW",
  source_entity_id: null, created_at: "2026-12-20T10:00:00Z", status: "CHANGES_REQUESTED",
};

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/supabase", () => ({ supabase: { from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: null }) }) }) }) } }));
vi.mock("@/lib/api", () => ({
  api: {
    get: vi.fn(async (url: string) => {
      if (url.startsWith("/api/v1/review-queue")) return { success: true, items: [] };
      if (url.startsWith("/api/v1/approvals-v2/items?")) return { success: true, data: [approval] };
      return { success: true, data: [] };
    }),
    post: vi.fn(async (url: string, body: unknown) => {
      posts.push({ url, body });
      return { success: true };
    }),
  },
}));

import ReturnedItemsPage from "@/app/(dashboard)/returned/page";

const wrap = (ui: React.ReactNode) => <NextIntlClientProvider locale="en-US" messages={en}>{ui}</NextIntlClientProvider>;

describe("Returned items: approval card Dismiss", () => {
  beforeEach(() => { posts.length = 0; });

  it("is labelled Dismiss, cancels the approval request and removes the card", async () => {
    render(wrap(<ReturnedItemsPage />));
    fireEvent.click(await screen.findByText(en.returned.tabApprovals, { exact: false }));
    const button = await screen.findByRole("button", { name: en.returned.dismiss });
    fireEvent.click(button);
    await waitFor(() => expect(posts).toHaveLength(1));
    // The action itself is unchanged.
    expect(posts[0]).toEqual({ url: "/api/v1/approvals-v2/items/ap-1/action", body: { action: "cancel" } });
    await waitFor(() => expect(screen.queryByText(approval.title)).toBeNull());
    expect(screen.queryByRole("button", { name: en.returned.dismiss })).toBeNull();
  });
});
