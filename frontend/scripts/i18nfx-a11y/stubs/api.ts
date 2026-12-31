// Harness stub for @/lib/api: no real auth, no network.
export async function resolveAuth() {
  return { ok: true as const, headers: { Authorization: "Bearer harness" } };
}
