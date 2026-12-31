"use client";

import { useEffect, useState } from "react";
import { i18nUiEnabled } from "@/i18n/locales";
import { i18nFxApi, type Capabilities } from "./client";

let cached: Promise<Capabilities | null> | null = null;
let lastUserId: string | null = null;

/** Clear the cached capabilities on sign-out or account change so another user never inherits them. */
export function clearCapabilitiesCache(): void {
  cached = null;
  lastUserId = null;
}

function load(): Promise<Capabilities | null> {
  if (!cached) {
    cached = i18nFxApi
      .capabilities()
      .then((r) => r.data)
      .catch(() => {
        cached = null; // allow a later retry
        return null;
      });
  }
  return cached;
}

/**
 * Server-reported capabilities for the current user. Returns null while
 * loading, when the UI flag is off (no request is made) or when unavailable —
 * callers render nothing in that case so existing screens are unchanged.
 */
export function useI18nFxCapabilities(): Capabilities | null {
  return useI18nFxCapabilitiesState().caps;
}

/**
 * Same as useI18nFxCapabilities, plus `settled`: true once the request has finished
 * (caps null + settled = the server does not offer i18n/FX). Never settles when the flag is off.
 */
export function useI18nFxCapabilitiesState(): { caps: Capabilities | null; settled: boolean } {
  const [state, setState] = useState<{ caps: Capabilities | null; settled: boolean }>({ caps: null, settled: false });
  useEffect(() => {
    if (!i18nUiEnabled()) return;
    let alive = true;
    // Subscribe to auth state transitions (best effort; unit tests may mock supabase).
    let unsub: (() => void) | undefined;
    import("@/lib/supabase").then(({ supabase }) => {
      if (!alive || !supabase?.auth?.onAuthStateChange) return;
      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        const uid = session?.user?.id ?? null;
        if (event === "SIGNED_OUT" || (lastUserId && uid !== lastUserId)) {
          clearCapabilitiesCache();
          if (alive) setState({ caps: null, settled: false });
        }
        lastUserId = uid;
      });
      unsub = () => data?.subscription?.unsubscribe();
    }).catch(() => {});
    load().then((c) => { if (alive) setState({ caps: c, settled: true }); });
    return () => { alive = false; unsub?.(); };
  }, []);
  return state;
}

export function __resetCapabilitiesCacheForTests() { clearCapabilitiesCache(); }
