// Preview stub for @/lib/api: the preview backend uses a synthetic test user, so no real
// session or token exists. The header value is a placeholder, not a credential.
export async function resolveAuth() {
  return { ok: true as const, headers: { Authorization: "Bearer local-preview" } };
}
