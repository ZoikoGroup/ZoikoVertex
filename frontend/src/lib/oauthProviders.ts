/**
 * Checks whether an OAuth provider is switched on in the auth server.
 * Lets the sign-in buttons show "coming soon" instead of a raw 400
 * ("Unsupported provider") while the provider is not configured yet —
 * and start working automatically once it is.
 */
export async function isOAuthProviderEnabled(provider: "google"): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return false;
  try {
    const res = await fetch(`${url.replace(/\/$/, "")}/auth/v1/settings`, { headers: { apikey: key } });
    if (!res.ok) return true; // can't tell — let the real sign-in attempt decide
    const json = await res.json();
    return json?.external?.[provider] === true;
  } catch {
    return true;
  }
}
