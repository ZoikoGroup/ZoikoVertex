/**
 * linkedinApi.ts — one place for LinkedIn Community Management (versioned REST) calls.
 *
 * Endpoints follow Microsoft Learn "Community Management" docs:
 *   Posts by author   GET    /rest/posts?author={urn}&q=author            (X-RestLi-Method: FINDER)
 *   Comments          GET    /rest/socialActions/{postUrn}/comments
 *   Create comment    POST   /rest/socialActions/{postUrn|commentUrn}/comments  { actor, object, message, parentComment? }
 *   Delete comment    DELETE /rest/socialActions/{postUrn}/comments/{commentId}?actor={orgUrn}
 *   Counts            GET    /rest/socialActions/{postUrn}
 *   Per-post stats    GET    /rest/organizationalEntityShareStatistics?q=organizationalEntity&...&shares=List(..)&ugcPosts=List(..)
 *   Org names         GET    /rest/organizationsLookup?ids=List(..)
 *
 * LinkedIn retires each monthly API version after ~1 year, so the version is
 * configurable (LINKEDIN_API_VERSION, YYYYMM).
 */

import { logger } from '../../shared/logger';

export const LI_REST = 'https://api.linkedin.com/rest';
export const LI_V2 = 'https://api.linkedin.com/v2';
export const LI_VERSION = /^\d{6}$/.test(process.env.LINKEDIN_API_VERSION || '')
  ? (process.env.LINKEDIN_API_VERSION as string)
  : '202611';

export interface LiError { status: number; message: string; permission_denied: boolean }
export type LiResult<T = any> = { ok: true; data: T; headers: Headers } | { ok: false; error: LiError };

export function liHeaders(token: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'LinkedIn-Version': LI_VERSION,
    'X-Restli-Protocol-Version': '2.0.0',
    'Content-Type': 'application/json',
    ...extra,
  };
}

/** Human-readable message from a LinkedIn error body (JSON or text). */
function errorMessage(status: number, body: string): string {
  try {
    const j = JSON.parse(body);
    if (j?.message) return `LinkedIn ${status}: ${j.message}`;
  } catch { /* not JSON */ }
  return `LinkedIn ${status}${body ? `: ${body.slice(0, 300)}` : ''}`;
}

export async function liRequest<T = any>(
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  token: string,
  opts: { body?: unknown; headers?: Record<string, string>; fetchImpl?: typeof fetch } = {},
): Promise<LiResult<T>> {
  const doFetch = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(url, {
      method,
      headers: liHeaders(token, opts.headers),
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    return { ok: false, error: { status: 0, message: `LinkedIn request failed: ${(err as Error).message}`, permission_denied: false } };
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    logger.warn({ status: res.status, method, url: url.split('?')[0], body: body.slice(0, 500) }, '[LinkedIn] request failed');
    return { ok: false, error: { status: res.status, message: errorMessage(res.status, body), permission_denied: res.status === 401 || res.status === 403 } };
  }
  const text = await res.text().catch(() => '');
  let data: any = {};
  if (text) { try { data = JSON.parse(text); } catch { data = {}; } }
  return { ok: true, data, headers: res.headers };
}

// ── URNs ─────────────────────────────────────────────────────────────────────

/** urn:li:comment:(urn:li:activity:123,456) → { parent: 'urn:li:activity:123', id: '456' } */
export function parseCommentUrn(urn: string): { parent: string; id: string } | null {
  const m = /^urn:li:comment:\((urn:li:[a-zA-Z]+:[^,()]+),(\d+)\)$/.exec(urn || '');
  return m ? { parent: m[1], id: m[2] } : null;
}

/** Full comment URN for a comment element (REST returns `$URN` / `commentUrn`; else build it). */
export function commentUrnOf(c: any, postUrn: string): string {
  if (typeof c?.$URN === 'string' && c.$URN.startsWith('urn:li:comment:')) return c.$URN;
  if (typeof c?.commentUrn === 'string' && c.commentUrn.startsWith('urn:li:comment:')) return c.commentUrn;
  if (typeof c?.id === 'string' && c.id.startsWith('urn:li:comment:')) return c.id;
  return `urn:li:comment:(${postUrn},${c?.id})`;
}

// ── Posts ────────────────────────────────────────────────────────────────────

export async function listOrgPosts(orgUrn: string, token: string, count = 20, fetchImpl?: typeof fetch) {
  return liRequest<{ elements?: any[] }>(
    'GET',
    `${LI_REST}/posts?author=${encodeURIComponent(orgUrn)}&q=author&count=${count}&sortBy=LAST_MODIFIED`,
    token,
    { headers: { 'X-RestLi-Method': 'FINDER' }, fetchImpl },
  );
}

// ── Comments ─────────────────────────────────────────────────────────────────

export async function listComments(postUrn: string, token: string, count = 50, fetchImpl?: typeof fetch): Promise<LiResult<{ elements: any[] }>> {
  const r = await liRequest<{ elements?: any[] }>('GET', `${LI_REST}/socialActions/${encodeURIComponent(postUrn)}/comments?count=${count}`, token, { fetchImpl });
  // LinkedIn documents 404 for "no comments on this share" — that is an empty list, not a failure.
  if (!r.ok && r.error.status === 404) return { ok: true, data: { elements: [] }, headers: new Headers() };
  if (!r.ok) return r;
  return { ok: true, data: { elements: r.data.elements || [] }, headers: r.headers };
}

/** Comment as the organization. `parentCommentUrn` makes it a nested reply. Returns the new comment URN. */
export async function createComment(
  args: { orgUrn: string; postUrn: string; text: string; parentCommentUrn?: string },
  token: string,
  fetchImpl?: typeof fetch,
): Promise<LiResult<{ commentUrn: string }>> {
  const target = args.parentCommentUrn || args.postUrn;
  // A nested reply must reference the post the comment belongs to, exactly as the comment URN
  // names it (often urn:li:activity:…, which differs from the share/ugcPost URN of the post).
  const parentPost = args.parentCommentUrn ? parseCommentUrn(args.parentCommentUrn)?.parent : undefined;
  const body: Record<string, unknown> = { actor: args.orgUrn, object: parentPost || args.postUrn, message: { text: args.text } };
  if (args.parentCommentUrn) body.parentComment = args.parentCommentUrn;
  const r = await liRequest('POST', `${LI_REST}/socialActions/${encodeURIComponent(target)}/comments`, token, { body, fetchImpl });
  if (!r.ok) return r;
  const id = r.headers.get('x-restli-id') || r.data?.id || '';
  const commentUrn = typeof r.data?.$URN === 'string' ? r.data.$URN
    : String(id).startsWith('urn:li:comment:') ? String(id)
    : id ? `urn:li:comment:(${args.postUrn},${id})` : '';
  return { ok: true, data: { commentUrn }, headers: r.headers };
}

export async function deleteComment(commentUrn: string, orgUrn: string, token: string, fetchImpl?: typeof fetch): Promise<LiResult<null>> {
  const parsed = parseCommentUrn(commentUrn);
  if (!parsed) return { ok: false, error: { status: 400, message: 'Invalid LinkedIn comment reference.', permission_denied: false } };
  const r = await liRequest(
    'DELETE',
    `${LI_REST}/socialActions/${encodeURIComponent(parsed.parent)}/comments/${parsed.id}?actor=${encodeURIComponent(orgUrn)}`,
    token,
    { fetchImpl },
  );
  if (!r.ok) return r;
  return { ok: true, data: null, headers: r.headers };
}

// ── Counts & statistics ──────────────────────────────────────────────────────

export async function socialCounts(postUrn: string, token: string, fetchImpl?: typeof fetch) {
  const r = await liRequest('GET', `${LI_REST}/socialActions/${encodeURIComponent(postUrn)}`, token, { fetchImpl });
  if (!r.ok) return null;
  return {
    likes: r.data?.likesSummary?.totalLikes ?? 0,
    comments: r.data?.commentsSummary?.totalFirstLevelComments ?? 0,
  };
}

export interface PostStats { impressions: number; uniqueImpressions: number | null; clicks: number; likes: number; comments: number; shares: number; engagement: number | null }

/**
 * Lifetime organic stats per post (needs rw_organization_admin, page ADMINISTRATOR).
 * Posts absent from a successful response had no activity (LinkedIn: treat as zero).
 * Returns null when the call fails — callers must show "not available", never 0.
 */
export async function postStatistics(orgUrn: string, postUrns: string[], token: string, fetchImpl?: typeof fetch): Promise<Map<string, PostStats> | null> {
  if (!postUrns.length) return new Map();
  const shares = postUrns.filter(u => u.startsWith('urn:li:share:'));
  const ugc = postUrns.filter(u => u.startsWith('urn:li:ugcPost:'));
  const list = (urns: string[]) => `List(${urns.map(encodeURIComponent).join(',')})`;
  let url = `${LI_REST}/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(orgUrn)}`;
  if (shares.length) url += `&shares=${list(shares)}`;
  if (ugc.length) url += `&ugcPosts=${list(ugc)}`;
  const r = await liRequest<{ elements?: any[] }>('GET', url, token, { fetchImpl });
  if (!r.ok) return null;
  const out = new Map<string, PostStats>();
  for (const urn of [...shares, ...ugc]) {
    out.set(urn, { impressions: 0, uniqueImpressions: 0, clicks: 0, likes: 0, comments: 0, shares: 0, engagement: 0 });
  }
  for (const el of r.data.elements || []) {
    const key = el.share || el.ugcPost;
    const s = el.totalShareStatistics || {};
    if (!key) continue;
    out.set(key, {
      impressions: s.impressionCount ?? 0,
      uniqueImpressions: s.uniqueImpressionsCount ?? null,
      clicks: s.clickCount ?? 0,
      likes: s.likeCount ?? 0,
      comments: s.commentCount ?? 0,
      shares: s.shareCount ?? 0,
      engagement: s.engagement ?? null,
    });
  }
  return out;
}

/** Names/logos for organization URNs (no admin access needed). Person names are not available. */
export async function lookupOrganizations(orgUrns: string[], token: string, fetchImpl?: typeof fetch): Promise<Map<string, { name: string }>> {
  const ids = [...new Set(orgUrns.map(u => /^urn:li:organization:(\d+)$/.exec(u)?.[1]).filter(Boolean) as string[])];
  const out = new Map<string, { name: string }>();
  if (!ids.length) return out;
  const r = await liRequest<{ results?: Record<string, any> }>('GET', `${LI_REST}/organizationsLookup?ids=List(${ids.join(',')})`, token, { fetchImpl });
  if (!r.ok) return out;
  for (const [id, org] of Object.entries(r.data.results || {})) {
    const name = org?.localizedName || org?.name?.localized?.en_US;
    if (name) out.set(`urn:li:organization:${id}`, { name });
  }
  return out;
}

/** Display name for a comment author: organization name when known; members are shown generically
 *  because member profile data is not available to this app (LinkedIn Profile API is restricted). */
export function actorDisplayName(actorUrn: string, orgNames: Map<string, { name: string }>, c?: any): string {
  const decorated = c?.$actor || c?.['actor~'];
  if (decorated?.localizedFirstName) return `${decorated.localizedFirstName} ${decorated.localizedLastName || ''}`.trim();
  const org = orgNames.get(actorUrn);
  if (org) return org.name;
  return actorUrn.startsWith('urn:li:organization:') ? 'LinkedIn Page' : 'LinkedIn Member';
}
