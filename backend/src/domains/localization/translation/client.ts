/**
 * HTTP client for the internal translation inference service
 * (translation-service/, Python FastAPI). Service-to-service only: the shared
 * token never reaches the browser.
 *
 * Reliability: per-request timeout, bounded retry with jitter on 429/503
 * (honouring Retry-After), and a simple circuit breaker so a dead service
 * fails fast instead of piling up requests.
 */
export interface ServiceModel {
  model_id: string;
  family: string;
  revision: string;
  license: string;
  pairs: Array<[string, string]>;
  enabled: boolean;
  loaded: boolean;
  device?: string;
}

export interface ServiceTranslateResponse {
  model_id: string;
  revision: string;
  translations: string[];
  device: string;
  latency_ms: number;
}

export interface ServiceDetectResponse {
  language: string | null;
  confidence: number | null;
  candidates: Array<{ language: string; confidence: number }>;
  method: string;
}

export class TranslationServiceError extends Error {
  constructor(message: string, readonly kind: 'UNAVAILABLE' | 'TIMEOUT' | 'REJECTED' | 'UNSUPPORTED', readonly status?: number) {
    super(message);
  }
}

const breaker = { failures: 0, openUntil: 0 };
const BREAKER_THRESHOLD = 5;
const BREAKER_OPEN_MS = 30_000;

function baseUrl(): string {
  const u = process.env.TRANSLATION_SERVICE_URL || 'http://127.0.0.1:8088';
  return u.replace(/\/+$/, '');
}

function token(): string {
  const t = process.env.TRANSLATION_SERVICE_TOKEN;
  if (!t || t.length < 24) throw new TranslationServiceError('TRANSLATION_SERVICE_TOKEN is not configured', 'UNAVAILABLE');
  return t;
}

async function call<T>(path: string, init: { method: 'GET' | 'POST'; body?: unknown; timeoutMs: number; signal?: AbortSignal }, retries = 1): Promise<T> {
  if (Date.now() < breaker.openUntil) throw new TranslationServiceError('Translation service circuit open', 'UNAVAILABLE');
  let attempt = 0;
  for (;;) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), init.timeoutMs);
    const onAbort = () => ctrl.abort();
    init.signal?.addEventListener('abort', onAbort);
    try {
      const res = await fetch(`${baseUrl()}${path}`, {
        method: init.method,
        headers: { 'Content-Type': 'application/json', 'X-Internal-Token': token() },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: ctrl.signal,
      });
      if (res.status === 429 || res.status === 503) {
        const ra = Number(res.headers.get('retry-after'));
        if (attempt < retries) {
          attempt += 1;
          await new Promise(r => setTimeout(r, Math.max(Number.isFinite(ra) ? ra * 1000 : 0, 300 + Math.random() * 500)));
          continue;
        }
        throw new TranslationServiceError(`Translation service busy (${res.status})`, 'UNAVAILABLE', res.status);
      }
      if (res.status === 422) {
        const j: any = await res.json().catch(() => ({}));
        const code = String(j?.detail?.code ?? '');
        // Only an unsupported pair is "unsupported" (no fallback, UNSUPPORTED_LANGUAGE_PAIR).
        // Anything else (model not loaded, too many segments) is a rejected request: the next
        // candidate may serve it, and it does not count against the circuit breaker.
        const kind = code === 'UNSUPPORTED_PAIR' || code === '' ? 'UNSUPPORTED' : 'REJECTED';
        throw new TranslationServiceError(String(j?.detail?.message ?? j?.detail ?? 'Unsupported request'), kind, 422);
      }
      if (!res.ok) throw new TranslationServiceError(`Translation service HTTP ${res.status}`, res.status >= 500 ? 'UNAVAILABLE' : 'REJECTED', res.status);
      breaker.failures = 0;
      return (await res.json()) as T;
    } catch (err: any) {
      if (err instanceof TranslationServiceError) {
        if (err.kind === 'UNAVAILABLE') bump();
        throw err;
      }
      if (init.signal?.aborted) throw new TranslationServiceError('Canceled', 'REJECTED');
      bump();
      throw new TranslationServiceError(err?.name === 'AbortError' ? 'Translation service timed out' : 'Translation service unreachable', err?.name === 'AbortError' ? 'TIMEOUT' : 'UNAVAILABLE');
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', onAbort);
    }
  }
}

function bump() {
  breaker.failures += 1;
  if (breaker.failures >= BREAKER_THRESHOLD) { breaker.openUntil = Date.now() + BREAKER_OPEN_MS; breaker.failures = 0; }
}

export const translationService = {
  capabilities: () => call<{ models: ServiceModel[] }>('/v1/capabilities', { method: 'GET', timeoutMs: 3000 }),
  detect: (text: string) => call<ServiceDetectResponse>('/v1/detect', { method: 'POST', body: { text }, timeoutMs: 5000 }),
  translate: (body: { source_lang: string; target_lang: string; segments: string[]; model_id: string }, signal?: AbortSignal) =>
    call<ServiceTranslateResponse>('/v1/translate', { method: 'POST', body, timeoutMs: Number(process.env.TRANSLATION_TIMEOUT_MS) || 60_000, signal }, 1),
};

export function __resetBreakerForTests() { breaker.failures = 0; breaker.openUntil = 0; }
