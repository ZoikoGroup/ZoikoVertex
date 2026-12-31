/**
 * Drawer focus containment (WCAG 2.1.1 / 2.4.3), found in the real-browser
 * accessibility run (scripts/i18nfx-a11y): controls rendered after the drawer
 * opened (results, Copy, Save as draft, history) were skipped when Tab wrapped,
 * and controls inside a collapsed <details> let focus escape the dialog.
 * jsdom has no layout, so every element is given a box here.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { useState } from "react";
import { render, fireEvent, act } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../messages/en-US.json";
import { Drawer } from "@/components/ui/primitives";

const original = Element.prototype.getClientRects;
beforeAll(() => {
  if (!window.matchMedia) {
    Object.defineProperty(window, "matchMedia", { configurable: true, value: (q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }) });
  }
  Element.prototype.getClientRects = function () { return [{ width: 10, height: 10 }] as unknown as DOMRectList; };
});
afterAll(() => { Element.prototype.getClientRects = original; });

function Harness() {
  const [shown, setShown] = useState(false);
  return (
    <Drawer open onClose={() => {}} title="T">
      <button type="button" onClick={() => setShown(true)}>Run</button>
      {shown && <button type="button">Copy</button>}
      {shown && (
        <details>
          <summary>History</summary>
          <button type="button">Restore</button>
        </details>
      )}
    </Drawer>
  );
}

const tab = (shift = false) => fireEvent.keyDown(document, { key: "Tab", shiftKey: shift });
const name = () => (document.activeElement as HTMLElement | null)?.textContent || document.activeElement?.getAttribute("aria-label");

describe("Drawer focus trap", () => {
  it("keeps controls added after opening inside the Tab cycle, and never stops inside a closed <details>", async () => {
    const { getByText } = render(<NextIntlClientProvider locale="en-US" messages={en}><Harness /></NextIntlClientProvider>);
    await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
    act(() => { getByText("Run").click(); });
    // Last stop is the <summary> (Restore is hidden in the collapsed <details>): Tab from it wraps to the first stop.
    (getByText("History") as HTMLElement).focus();
    tab();
    expect(name()).toBe("Close");
    // Shift+Tab from the first stop goes to the real last stop, not to a stale or hidden one.
    tab(true);
    expect(name()).toBe("History");
    // Once the <details> is open, Restore becomes the last stop.
    act(() => { (getByText("History").parentElement as HTMLDetailsElement).open = true; });
    (getByText("Restore") as HTMLElement).focus();
    tab();
    expect(name()).toBe("Close");
  });
});
