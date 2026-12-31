/**
 * LOCAL DEVELOPMENT ONLY — see src/lib/i18nfx/localReference.ts.
 * GET ?to=XXX → { data: DisplayRates }   GET (no `to`) → { data: { currencies, effective_date, provider } }
 * 404 unless NEXT_PUBLIC_FX_LOCAL_REFERENCE=true in a non-production build. Reads one fixed
 * public URL; takes no user data; writes nothing.
 */
import { NextResponse } from "next/server";
import {
  LOCAL_FX_PROVIDER, LOCAL_FX_UPSTREAM, buildLocalDisplayRates, localFxReferenceEnabled, parseEcbReference, type EcbReference,
} from "@/lib/i18nfx/localReference";
import { DISPLAY_CATALOG_VERSION } from "@/lib/i18nfx/iso4217";

export const dynamic = "force-dynamic";

const CACHE_MS = 60 * 60 * 1000;
let cache: { at: number; retrievedAt: string; ref: EcbReference } | null = null;

async function reference(): Promise<{ retrievedAt: string; ref: EcbReference }> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 10_000);
  try {
    const res = await fetch(LOCAL_FX_UPSTREAM, { signal: ac.signal, headers: { Accept: "application/json" }, cache: "no-store" });
    if (!res.ok) throw new Error(`upstream ${res.status}`);
    const ref = parseEcbReference(await res.text());
    cache = { at: Date.now(), retrievedAt: new Date().toISOString(), ref };
    return cache;
  } finally {
    clearTimeout(timer);
  }
}

const unavailable = (status: number, code: string) =>
  NextResponse.json({ error: { code, message: "Display rates are unavailable." } }, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(req: Request) {
  if (!localFxReferenceEnabled()) return new NextResponse(null, { status: 404 });
  const to = new URL(req.url).searchParams.get("to");
  if (to !== null && !/^[A-Z]{3}$/.test(to)) return unavailable(422, "VALIDATION_FAILED");
  let r: { retrievedAt: string; ref: EcbReference };
  try {
    r = await reference();
  } catch {
    return unavailable(503, "FX_RATE_UNAVAILABLE");
  }
  if (to === null) {
    return NextResponse.json(
      { data: { currencies: Object.keys(r.ref.quotes).sort(), effective_date: r.ref.date, provider: LOCAL_FX_PROVIDER, iso_catalog: DISPLAY_CATALOG_VERSION } },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  const data = buildLocalDisplayRates(r.ref, to, r.retrievedAt);
  if (!data) return unavailable(404, "FX_RATE_UNAVAILABLE");
  return NextResponse.json({ data }, { headers: { "Cache-Control": "no-store" } });
}
