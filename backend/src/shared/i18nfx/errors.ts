/**
 * Structured error envelope for the i18n / translation / FX APIs (spec §14):
 *   { success:false, error:{ code, message_key, message, request_id, retryable, fields } }
 *
 * `message` is an English developer message; clients localise via `message_key`.
 * Never echo raw user content (source text, amounts) inside errors.
 */
import { randomUUID } from 'crypto';
import type { Request, Response, NextFunction } from 'express';

export type ApiErrorCode =
  | 'MALFORMED_REQUEST'        // 400
  | 'UNAUTHENTICATED'          // 401
  | 'FORBIDDEN'                // 403
  | 'ENTITLEMENT_REQUIRED'     // 403
  | 'FEATURE_DISABLED'         // 404 (feature hidden while flag is off)
  | 'NOT_FOUND'                // 404 (also used for out-of-scope objects)
  | 'VERSION_CONFLICT'         // 409
  | 'IDEMPOTENCY_CONFLICT'     // 409
  | 'STALE'                    // 409
  | 'UNSUPPORTED_LANGUAGE_PAIR'// 422
  | 'UNSUPPORTED_CURRENCY'     // 422
  | 'CONTENT_BLOCKED'          // 422
  | 'PURPOSE_NOT_PERMITTED'    // 422
  | 'VALIDATION_FAILED'        // 422
  | 'QUOTA_EXCEEDED'           // 429
  | 'FX_RATE_UNAVAILABLE'      // 503
  | 'PROVIDER_UNAVAILABLE'     // 503
  | 'INTERNAL';                // 500

const STATUS: Record<ApiErrorCode, number> = {
  MALFORMED_REQUEST: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  ENTITLEMENT_REQUIRED: 403,
  FEATURE_DISABLED: 404,
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  IDEMPOTENCY_CONFLICT: 409,
  STALE: 409,
  UNSUPPORTED_LANGUAGE_PAIR: 422,
  UNSUPPORTED_CURRENCY: 422,
  CONTENT_BLOCKED: 422,
  PURPOSE_NOT_PERMITTED: 422,
  VALIDATION_FAILED: 422,
  QUOTA_EXCEEDED: 429,
  FX_RATE_UNAVAILABLE: 503,
  PROVIDER_UNAVAILABLE: 503,
  INTERNAL: 500,
};

const RETRYABLE: Partial<Record<ApiErrorCode, boolean>> = {
  QUOTA_EXCEEDED: true,
  FX_RATE_UNAVAILABLE: true,
  PROVIDER_UNAVAILABLE: true,
  INTERNAL: true,
};

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly retryable: boolean;
  readonly fields?: Record<string, string>;
  readonly details?: Record<string, unknown>;

  constructor(code: ApiErrorCode, message: string, opts: { fields?: Record<string, string>; details?: Record<string, unknown>; retryable?: boolean } = {}) {
    super(message);
    this.code = code;
    this.status = STATUS[code];
    this.retryable = opts.retryable ?? RETRYABLE[code] ?? false;
    this.fields = opts.fields;
    this.details = opts.details;
  }
}

export function messageKeyFor(code: ApiErrorCode): string {
  return `errors.${code.toLowerCase()}`;
}

/** Attach / reuse a request id. Honour an inbound X-Request-Id only if it looks safe. */
export function requestIdOf(req: Request, res: Response): string {
  const existing = res.getHeader('X-Request-Id');
  if (typeof existing === 'string') return existing;
  const inbound = req.header('x-request-id');
  const id = inbound && /^[A-Za-z0-9._-]{8,64}$/.test(inbound) ? inbound : randomUUID();
  res.setHeader('X-Request-Id', id);
  return id;
}

export function sendApiError(req: Request, res: Response, err: unknown): void {
  const requestId = requestIdOf(req, res);
  if (err instanceof ApiError) {
    if (err.code === 'QUOTA_EXCEEDED' && err.details?.retry_after_seconds) {
      res.setHeader('Retry-After', String(err.details.retry_after_seconds));
    }
    res.status(err.status).json({
      success: false,
      error: {
        code: err.code,
        message_key: messageKeyFor(err.code),
        message: err.message,
        request_id: requestId,
        retryable: err.retryable,
        ...(err.fields ? { fields: err.fields } : {}),
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }
  // Unknown error: never leak internals.
  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL',
      message_key: messageKeyFor('INTERNAL'),
      message: 'Internal error',
      request_id: requestId,
      retryable: true,
    },
  });
}

/** Log text for a thrown value. Supabase/PostgREST errors are plain objects ({code, message,
 *  details, hint}); String() on them gives "[object Object]", which hid real failures. */
export function describeError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object') {
    const o = err as Record<string, unknown>;
    const parts = ['code', 'message', 'details', 'hint'].filter(k => o[k] != null).map(k => `${k}=${String(o[k])}`);
    if (parts.length) return parts.join(' ');
    try { return JSON.stringify(err); } catch { /* fall through */ }
  }
  return String(err);
}

/** Wrap an async handler so thrown ApiErrors become envelopes. */
export function handle(fn: (req: any, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    requestIdOf(req, res);
    fn(req, res, next).catch(err => {
      if (!(err instanceof ApiError)) {
        // eslint-disable-next-line no-console
        console.error('[i18nfx] unhandled error', { request_id: res.getHeader('X-Request-Id'), err: describeError(err) });
      }
      sendApiError(req, res, err);
    });
  };
}
