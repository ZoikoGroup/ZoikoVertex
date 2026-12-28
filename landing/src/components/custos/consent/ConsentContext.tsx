"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  CATEGORIES,
  CONSENT_KEY,
  acceptAll as mgrAcceptAll,
  allows as mgrAllows,
  getPurposes,
  getReceipt,
  getState,
  isGpc,
  needsChoice,
  rejectAll as mgrRejectAll,
  savePreferences as mgrSavePreferences,
  subscribe,
  withdraw as mgrWithdraw,
  type CategoryId,
  type ConsentCategory,
  type ConsentReceipt,
  type ConsentState,
  type Purposes,
} from "./consentManager";

type ConsentValue = {
  categories: ConsentCategory[];
  state: ConsentState;
  purposes: Purposes;
  needsChoice: boolean;
  gpc: boolean;
  receipt: ConsentReceipt | null;
  prefsOpen: boolean;
  allows: (id: CategoryId) => boolean;
  acceptAll: () => void;
  rejectAll: () => void;
  savePreferences: (purposes: Partial<Purposes>) => void;
  withdraw: () => void;
  openPreferences: () => void;
  closePreferences: () => void;
};

const ConsentContext = createContext<ConsentValue | null>(null);

type Snapshot = {
  state: ConsentState;
  purposes: Purposes;
  needsChoice: boolean;
  gpc: boolean;
  receipt: ConsentReceipt | null;
};

function snapshot(): Snapshot {
  return {
    state: getState(),
    purposes: getPurposes(),
    needsChoice: needsChoice(),
    gpc: isGpc(),
    receipt: getReceipt(),
  };
}

export function ConsentProvider({ children }: { children: ReactNode }) {
  const [snap, setSnap] = useState<Snapshot>(() => snapshot());
  // Second-layer preferences modal visibility (opened from the banner or the
  // persistent "Cookie Settings" control in the panel menu).
  const [prefsOpen, setPrefsOpen] = useState(false);

  // Re-read on any consent change, and on cross-tab storage events so a choice
  // made in one tab propagates (section 5: multi-tab, no consent leakage).
  useEffect(() => {
    const refresh = () => setSnap(snapshot());
    const unsub = subscribe(refresh);
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === CONSENT_KEY) refresh();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      unsub();
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const acceptAll = useCallback(() => {
    mgrAcceptAll();
    setPrefsOpen(false);
  }, []);

  const rejectAll = useCallback(() => {
    mgrRejectAll();
    setPrefsOpen(false);
  }, []);

  const savePreferences = useCallback((purposes: Partial<Purposes>) => {
    mgrSavePreferences(purposes);
    setPrefsOpen(false);
  }, []);

  const withdraw = useCallback(() => {
    mgrWithdraw();
  }, []);

  const openPreferences = useCallback(() => setPrefsOpen(true), []);
  const closePreferences = useCallback(() => setPrefsOpen(false), []);

  const value = useMemo<ConsentValue>(
    () => ({
      categories: CATEGORIES,
      state: snap.state,
      purposes: snap.purposes,
      needsChoice: snap.needsChoice,
      gpc: snap.gpc,
      receipt: snap.receipt,
      prefsOpen,
      allows: (id: CategoryId) => mgrAllows(id),
      acceptAll,
      rejectAll,
      savePreferences,
      withdraw,
      openPreferences,
      closePreferences,
    }),
    [
      snap,
      prefsOpen,
      acceptAll,
      rejectAll,
      savePreferences,
      withdraw,
      openPreferences,
      closePreferences,
    ],
  );

  return <ConsentContext.Provider value={value}>{children}</ConsentContext.Provider>;
}

export function useConsent(): ConsentValue {
  const ctx = useContext(ConsentContext);
  if (!ctx) {
    throw new Error("useConsent must be used within a ConsentProvider");
  }
  return ctx;
}
