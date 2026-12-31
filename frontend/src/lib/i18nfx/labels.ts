"use client";

/**
 * Display-only localisation for the English labels that live in data modules
 * (src/lib/roles.ts, src/lib/agentAuthority.ts). The data modules stay untouched —
 * their values are compared, sent to the API and asserted in tests — and these
 * helpers look the same ids up in the message catalogue, falling back to the
 * data module's English value when a key is missing. The en-US catalogue holds
 * the exact same strings, so en-US output is unchanged.
 *
 * Use them ONLY where a label is rendered; never for sorting, comparisons or payloads.
 */
import { useCallback, useMemo } from "react";
import { useTranslations } from "next-intl";

/** (key, fallback) → catalogue message if present, else the fallback. Ids containing "." are never looked up. */
export function useCatalogLabel(namespace: string) {
  const t = useTranslations(namespace);
  return useCallback(
    (key: string, fallback: string): string => {
      if (!key || key.split(".").some((seg) => seg === "")) return fallback;
      return t.has(key) ? t(key) : fallback;
    },
    [t],
  );
}

const safeId = (id: string) => (id.includes(".") ? null : id);

// ─── Roles (src/lib/roles.ts) ────────────────────────────────────────────────

export interface RoleLike {
  id: string;
  name: string;
  category?: string;
  layer?: string;
  description?: string;
  responsibilities?: readonly string[];
}

export function useRoleLabels() {
  const lookup = useCatalogLabel("roleLabels");
  return useMemo(() => {
    const field = (role: RoleLike, f: "name" | "category" | "layer" | "description") => {
      const fallback = role[f] ?? "";
      const id = safeId(role.id);
      return id ? lookup(`${id}.${f}`, fallback) : fallback;
    };
    return {
      name: (role: RoleLike) => field(role, "name"),
      category: (role: RoleLike) => field(role, "category"),
      layer: (role: RoleLike) => field(role, "layer"),
      description: (role: RoleLike) => field(role, "description"),
      responsibility: (role: RoleLike, index: number) => {
        const fallback = role.responsibilities?.[index] ?? "";
        const id = safeId(role.id);
        return id ? lookup(`${id}.responsibilities.${index}`, fallback) : fallback;
      },
    };
  }, [lookup]);
}

/** (role) → localized role name, falling back to role.name. */
export function useRoleLabel() {
  return useRoleLabels().name;
}

/** CONTROL_LAYERS entries, keyed by their object key (BUILD / GOVERNANCE / OUTPUT). */
export function useControlLayerLabels() {
  const lookup = useCatalogLabel("controlLayerLabels");
  return useMemo(
    () => ({
      name: (key: string, layer: { name: string }) => (safeId(key) ? lookup(`${key}.name`, layer.name) : layer.name),
      description: (key: string, layer: { description: string }) =>
        safeId(key) ? lookup(`${key}.description`, layer.description) : layer.description,
    }),
    [lookup],
  );
}

// ─── Agents (src/lib/agentAuthority.ts) ──────────────────────────────────────

/** (stateId, fallback) → localized AGENT_STATES label. */
export function useAgentStateLabel() {
  const lookup = useCatalogLabel("agentStateLabels");
  return useCallback(
    (stateId: string, fallback: string) => (safeId(stateId) ? lookup(stateId, fallback) : fallback),
    [lookup],
  );
}

type IdLabel = { id: string; label: string };
type IdLabelDesc = IdLabel & { description: string };

function useIdLabel(namespace: string) {
  const lookup = useCatalogLabel(namespace);
  return useCallback((item: IdLabel) => (safeId(item.id) ? lookup(item.id, item.label) : item.label), [lookup]);
}

function useIdLabelDesc(namespace: string) {
  const lookup = useCatalogLabel(namespace);
  return useMemo(
    () => ({
      label: (item: IdLabelDesc) => (safeId(item.id) ? lookup(`${item.id}.label`, item.label) : item.label),
      description: (item: IdLabelDesc) =>
        safeId(item.id) ? lookup(`${item.id}.description`, item.description) : item.description,
    }),
    [lookup],
  );
}

/** CHANNELS: brand names (LinkedIn, X (Twitter), …) have no catalogue key and stay as-is. */
export const useAgentChannelLabel = () => useIdLabel("agentChannelLabels");
export const useAgentActionLabel = () => useIdLabel("agentActionLabels");
export const useAgentTypeLabels = () => useIdLabelDesc("agentTypeLabels");
export const useAgentModeLabels = () => useIdLabelDesc("agentModeLabels");
export const useAgentTemplateLabels = () => useIdLabelDesc("agentTemplateLabels");
