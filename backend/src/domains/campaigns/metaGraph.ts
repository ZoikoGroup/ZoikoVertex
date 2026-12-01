/**
 * metaGraph.ts
 *
 * Low-level Meta Graph API helpers shared by the campaign publisher and the
 * published-campaign updater.
 *
 * metaPost / metaGet never throw on a Meta error — they resolve to the parsed
 * body, which carries an `error` object when Meta rejected the call. Callers
 * MUST inspect the body; a `.catch()` alone does not detect a Meta failure.
 */

import { createHmac } from 'crypto';
import { logger }     from '../../shared/logger';
import { env }        from '../../config/env';

export const META_GRAPH = 'https://graph.facebook.com/v21.0';

// appsecret_proof — required by Meta for server-side Marketing API calls.
// HMAC-SHA256(access_token, app_secret). Without it Meta can reject calls or
// revoke tokens if "Require App Secret" is enabled on the Meta App.
export function appSecretProof(token: string): string {
  const secret = env.META_APP_SECRET;
  if (!secret) return '';
  return createHmac('sha256', secret).update(token).digest('hex');
}

// Rate-limit error codes from Meta: 32 = app limit, 17 = user limit, 4 = app daily limit, 80004 = ads limit
const RATE_LIMIT_CODES = new Set([4, 17, 32, 80004]);

export async function metaPost(path: string, token: string, body: Record<string, unknown>, _attempt = 0): Promise<any> {
  const proof = appSecretProof(token);
  const r = await fetch(`${META_GRAPH}${path}`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({
      ...body,
      access_token:    token,
      ...(proof ? { appsecret_proof: proof } : {}),
    }),
  });
  const result = await r.json() as any;
  if (result?.error?.code && RATE_LIMIT_CODES.has(result.error.code) && _attempt < 3) {
    const delay = Math.pow(2, _attempt) * 1500; // 1.5s, 3s, 6s
    logger.warn({ code: result.error.code, path, attempt: _attempt + 1, delay }, '[Meta] Rate limit — retrying');
    await new Promise(res => setTimeout(res, delay));
    return metaPost(path, token, body, _attempt + 1);
  }
  return result;
}

export async function metaGet(path: string, token: string, _attempt = 0): Promise<any> {
  const sep   = path.includes('?') ? '&' : '?';
  const proof = appSecretProof(token);
  const proofParam = proof ? `&appsecret_proof=${proof}` : '';
  const r = await fetch(`${META_GRAPH}${path}${sep}access_token=${token}${proofParam}`);
  const result = await r.json() as any;
  if (result?.error?.code && RATE_LIMIT_CODES.has(result.error.code) && _attempt < 3) {
    const delay = Math.pow(2, _attempt) * 1500;
    logger.warn({ code: result.error.code, path, attempt: _attempt + 1, delay }, '[Meta] Rate limit — retrying');
    await new Promise(res => setTimeout(res, delay));
    return metaGet(path, token, _attempt + 1);
  }
  return result;
}

/** Human-readable message from a Meta error object. */
export function metaErrorMessage(err: any): string {
  return err?.error_user_msg || err?.message || 'Unknown Meta API error';
}

/**
 * Deletes a Meta object, checking the response. Campaigns, ad sets and ads can
 * also be removed by setting status=DELETED, which is tried when DELETE fails.
 */
export async function deleteMetaObject(
  objectId: string,
  token: string,
  allowStatusFallback: boolean,
): Promise<{ ok: boolean; error?: string }> {
  let lastError = '';
  try {
    const proof = appSecretProof(token);
    const r = await fetch(
      `${META_GRAPH}/${objectId}?access_token=${encodeURIComponent(token)}${proof ? `&appsecret_proof=${proof}` : ''}`,
      { method: 'DELETE' },
    );
    const body = await r.json() as any;
    if (body?.success === true) return { ok: true };
    lastError = body?.error ? metaErrorMessage(body.error) : `Unexpected response: ${JSON.stringify(body)}`;
  } catch (e: any) {
    lastError = e?.message || String(e);
  }

  if (allowStatusFallback) {
    try {
      const body = await metaPost(`/${objectId}`, token, { status: 'DELETED' });
      if (body?.success === true) return { ok: true };
      lastError = body?.error ? metaErrorMessage(body.error) : lastError;
    } catch (e: any) {
      lastError = e?.message || lastError;
    }
  }
  return { ok: false, error: lastError };
}

/**
 * Creates an ad creative. Meta code 1 "unknown error" is commonly thrown when
 * page_welcome_message needs the pages_messaging permission the token lacks —
 * in that case the creative is retried without the welcome message.
 */
export async function createAdCreative(
  adAccountId: string,
  token: string,
  payload: Record<string, any>,
): Promise<{ result: any; retriedWithoutWelcome: boolean; sentPayload: Record<string, any> }> {
  let result = await metaPost(`/${adAccountId}/adcreatives`, token, payload);
  if (result?.error?.code === 1 && payload.object_story_spec?.page_id && payload.object_story_spec?.link_data?.page_welcome_message) {
    logger.warn({ name: payload.name }, '[Meta] Creative failed with code 1 — retrying without page_welcome_message');
    const fallback = JSON.parse(JSON.stringify(payload));
    delete fallback.object_story_spec.link_data.page_welcome_message;
    result = await metaPost(`/${adAccountId}/adcreatives`, token, fallback);
    return { result, retriedWithoutWelcome: true, sentPayload: fallback };
  }
  return { result, retriedWithoutWelcome: false, sentPayload: payload };
}
