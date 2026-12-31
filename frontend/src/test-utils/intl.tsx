import React from "react";
import { render, type RenderOptions } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "../../messages/en-US.json";

/** Renders `ui` inside the next-intl provider with the en-US catalogue (the app's default language). */
export function IntlWrapper({ children }: { children: React.ReactNode }) {
  return <NextIntlClientProvider locale="en-US" messages={en}>{children}</NextIntlClientProvider>;
}

/** `render` from Testing Library, wrapped in {@link IntlWrapper}; rerender keeps the wrapper. */
export function renderWithIntl(ui: React.ReactElement, options?: Omit<RenderOptions, "wrapper">) {
  return render(ui, { wrapper: IntlWrapper, ...options });
}
