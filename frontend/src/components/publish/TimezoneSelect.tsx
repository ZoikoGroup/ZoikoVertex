"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Loader2, Search } from "lucide-react";
import {
  POPULAR_ZONES,
  buildZoneOptions,
  canonicalZone,
  filterTimeZones,
  formatOffset,
  zoneCity,
  type ZoneOption,
} from "@/lib/timezone";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { useTranslations } from "next-intl";

// Group headers are stable ids (also React keys); their display text is translated.
const HEADER_KEYS: Record<string, string> = { "Your timezone": "groupYours", Popular: "groupPopular", "All timezones": "groupAll" };

/** Filter the list only after typing pauses this long. */
const SEARCH_DELAY_MS = 350;

type Row =
  | { kind: "header"; label: string }
  | { kind: "zone"; option: ZoneOption; key: string };

function buildRows(options: ZoneOption[], query: string, browserZone: string): Row[] {
  if (query.trim()) {
    return filterTimeZones(options, query).map(option => ({ kind: "zone", option, key: option.id }));
  }
  const byId = new Map(options.map(o => [o.id, o]));
  const rows: Row[] = [];
  const mine = byId.get(browserZone);
  if (mine) {
    rows.push({ kind: "header", label: "Your timezone" });
    rows.push({ kind: "zone", option: mine, key: `mine:${mine.id}` });
  }
  const popular = POPULAR_ZONES.filter(id => id !== browserZone)
    .map(id => byId.get(id))
    .filter((o): o is ZoneOption => Boolean(o));
  if (popular.length) {
    rows.push({ kind: "header", label: "Popular" });
    popular.forEach(o => rows.push({ kind: "zone", option: o, key: `popular:${o.id}` }));
  }
  rows.push({ kind: "header", label: "All timezones" });
  options.forEach(o => rows.push({ kind: "zone", option: o, key: `all:${o.id}` }));
  return rows;
}

const zoneRowsOf = (rows: Row[]) =>
  rows.filter((r): r is Extract<Row, { kind: "zone" }> => r.kind === "zone");

function safeOffset(tz: string): string {
  try {
    return formatOffset(tz);
  } catch {
    return "";
  }
}

export default function TimezoneSelect({
  value,
  onChange,
  browserZone,
  id,
}: {
  value: string;
  onChange: (tz: string) => void;
  /** The viewer's own zone, pinned at the top of the list. */
  browserZone?: string;
  id?: string;
}) {
  const ownZone = canonicalZone(browserZone || "UTC");
  const t = useTranslations("timezoneSelect");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<ZoneOption[]>([]);
  const [highlight, setHighlight] = useState(0);
  const [debouncedQuery, flushQuery] = useDebouncedValue(query, SEARCH_DELAY_MS, {
    immediate: q => q.trim() === "",
  });

  const wrapRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  const rows = useMemo(() => buildRows(options, debouncedQuery, ownZone), [options, debouncedQuery, ownZone]);
  const zoneRows = useMemo(() => zoneRowsOf(rows), [rows]);
  const pending = query !== debouncedQuery;

  // New results: start again from the top match.
  useEffect(() => {
    setHighlight(0);
  }, [debouncedQuery]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) close();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector(`[data-index="${highlight}"]`) as HTMLElement | null;
    el?.scrollIntoView?.({ block: "nearest" });
  }, [highlight, open, rows]);

  function openList() {
    if (open) return;
    // Offsets and long names change with daylight saving: rebuild on each open.
    const fresh = buildZoneOptions(new Date());
    setOptions(fresh);
    setQuery("");
    // Start on the current zone. The query is always empty while closed, so the
    // reset-to-top effect does not fire on open and override this.
    const startRows = zoneRowsOf(buildRows(fresh, "", ownZone));
    setHighlight(Math.max(0, startRows.findIndex(r => r.option.id === canonicalZone(value))));
    setOpen(true);
  }

  function close() {
    setOpen(false);
    setQuery("");
  }

  function select(tz: string) {
    onChange(tz);
    close();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (!open) openList();
        else setHighlight(h => Math.min(h + 1, zoneRows.length - 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setHighlight(h => Math.max(h - 1, 0));
        break;
      case "Enter": {
        e.preventDefault();
        if (!open) {
          openList();
          break;
        }
        // Enter before the typing pause ends: search the latest text now.
        const latest = flushQuery();
        if (latest !== debouncedQuery) {
          const top = zoneRowsOf(buildRows(options, latest, ownZone))[0];
          if (top) select(top.option.id);
          break;
        }
        const row = zoneRows[highlight];
        if (row) select(row.option.id);
        break;
      }
      case "Escape":
        if (open) {
          e.preventDefault();
          close();
        }
        break;
      case "Tab":
        if (open) close();
        break;
    }
  }

  const current = canonicalZone(value);
  const closedLabel = `${zoneCity(current)} · ${safeOffset(current)}`;
  const activeId = open && zoneRows[highlight] ? `${listId}-opt-${highlight}` : undefined;
  let zoneIndex = -1;

  return (
    <div ref={wrapRef} className="relative">
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[var(--foreground-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoComplete="off"
          spellCheck={false}
          value={open ? query : closedLabel}
          placeholder={t("searchPlaceholder")}
          onFocus={openList}
          onClick={openList}
          onChange={e => {
            if (!open) openList();
            setQuery(e.target.value);
          }}
          onKeyDown={onKeyDown}
          className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg pl-8 pr-12 py-2 text-[var(--foreground)] text-xs outline-none focus:border-info-border/60 transition-colors placeholder:text-[var(--foreground-muted)]"
        />
        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1 pointer-events-none">
          {pending && (
            <Loader2
              data-testid="tz-search-pending"
              aria-label={t("searching")}
              className="w-3.5 h-3.5 text-info-text animate-spin"
            />
          )}
          <ChevronDown className={`w-3.5 h-3.5 text-[var(--foreground-muted)] transition-transform ${open ? "rotate-180" : ""}`} />
        </div>
      </div>

      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={t("listLabel")}
          className="absolute top-full left-0 right-0 mt-1 z-50 bg-[var(--card)] border border-[var(--border)] rounded-xl shadow-2xl overflow-y-auto py-1"
          style={{ maxHeight: "240px" }}
        >
          {zoneRows.length === 0 && (
            <li role="presentation" className="text-[11px] text-[var(--foreground-muted)] text-center py-5 px-3">
              {t("noMatches", { query: debouncedQuery.trim() })}
            </li>
          )}
          {debouncedQuery.trim() && zoneRows.length > 0 && (
            <li role="presentation" className="px-3 pt-1.5 pb-1 text-[9px] font-bold uppercase tracking-wider text-[var(--foreground-muted)]">
              {t("matchCount", { count: zoneRows.length })}
            </li>
          )}
          {rows.map(row => {
            if (row.kind === "header") {
              return (
                <li
                  key={`h:${row.label}`}
                  role="presentation"
                  className="px-3 pt-2 pb-1 text-[9px] font-bold uppercase tracking-wider text-[var(--foreground-muted)]"
                >
                  {HEADER_KEYS[row.label] ? t(HEADER_KEYS[row.label]) : row.label}
                </li>
              );
            }
            zoneIndex += 1;
            const index = zoneIndex;
            const o = row.option;
            const selected = o.id === current;
            const active = index === highlight;
            return (
              <li
                key={row.key}
                id={`${listId}-opt-${index}`}
                role="option"
                aria-selected={selected}
                data-index={index}
                onMouseDown={e => e.preventDefault()}
                onMouseEnter={() => setHighlight(index)}
                onClick={() => select(o.id)}
                className={`flex items-center gap-2 px-3 py-1.5 cursor-pointer transition-colors ${
                  active ? "bg-[var(--surface-hover)]" : ""
                } ${selected ? "text-info-text" : ""}`}
              >
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-[var(--foreground)] truncate">
                    {o.city}
                    <span className="font-normal text-[var(--foreground-muted)]"> · {o.id}</span>
                  </p>
                  {o.longName && (
                    <p className="text-[10px] text-[var(--foreground-muted)] truncate">{o.longName}</p>
                  )}
                </div>
                <span className="text-[10px] font-mono tabular-nums text-[var(--foreground-muted)] shrink-0">
                  {o.offset}
                </span>
                {selected ? (
                  <Check className="w-3.5 h-3.5 text-info-text shrink-0" />
                ) : (
                  <span className="w-3.5 shrink-0" />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
