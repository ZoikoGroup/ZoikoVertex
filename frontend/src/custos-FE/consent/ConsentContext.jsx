import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  CATEGORIES,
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
} from "./consentManager";

const ConsentContext = createContext(null);

function snapshot() {
  return {
    state: getState(),
    purposes: getPurposes(),
    needsChoice: needsChoice(),
    gpc: isGpc(),
    receipt: getReceipt(),
  };
}

export function ConsentProvider({ children }) {
  const [snap, setSnap] = useState(() => snapshot());
  // Second-layer preferences modal visibility (opened from the banner or the
  // persistent "Cookie Settings" control).
  const [prefsOpen, setPrefsOpen] = useState(false);

  // Re-read on any consent change, and on cross-tab storage events so a choice
  // made in one tab propagates (section 5: multi-tab, no consent leakage).
  useEffect(() => {
    const refresh = () => setSnap(snapshot());
    const unsub = subscribe(refresh);
    const onStorage = (e) => {
      if (!e.key || e.key === "custos-consent-v1") refresh();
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

  const savePreferences = useCallback((purposes) => {
    mgrSavePreferences(purposes);
    setPrefsOpen(false);
  }, []);

  const withdraw = useCallback(() => {
    mgrWithdraw();
  }, []);

  const openPreferences = useCallback(() => setPrefsOpen(true), []);
  const closePreferences = useCallback(() => setPrefsOpen(false), []);

  const value = useMemo(
    () => ({
      categories: CATEGORIES,
      state: snap.state,
      purposes: snap.purposes,
      needsChoice: snap.needsChoice,
      gpc: snap.gpc,
      receipt: snap.receipt,
      prefsOpen,
      allows: (id) => mgrAllows(id),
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

  return (
    <ConsentContext.Provider value={value}>{children}</ConsentContext.Provider>
  );
}

export function useConsent() {
  const ctx = useContext(ConsentContext);
  if (!ctx) {
    throw new Error("useConsent must be used within a ConsentProvider");
  }
  return ctx;
}
