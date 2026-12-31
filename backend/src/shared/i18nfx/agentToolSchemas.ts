/**
 * Typed schemas for the governed agent tools (spec §08: narrowly scoped tools
 * with typed input/output; no chaining into publish, send or pay).
 *
 * The schemas are plain JSON Schema (draft 2020-12 subset) so Agent Studio and
 * reviewers can read them from GET /api/v1/agent-tools/schemas. `validateAgainst`
 * enforces the same subset at run time: unknown fields are rejected on input
 * (additionalProperties: false) and stripped tools never return extra fields.
 */
import { ApiError } from './errors';

type Schema = {
  type: 'object' | 'string' | 'integer' | 'boolean' | 'array' | 'null';
  properties?: Record<string, Schema | { anyOf: Schema[] }>;
  required?: string[];
  additionalProperties?: false;
  enum?: readonly string[];
  maxLength?: number;
  minLength?: number;
  pattern?: string;
  items?: Schema;
  maxItems?: number;
  description?: string;
};

const TRANSLATE_LANGS = ['en', 'hi', 'ar', 'fr', 'es', 'de', 'pt', 'ja', 'zh'] as const;

export const AGENT_TOOL_SCHEMAS = {
  translate: {
    name: 'translate',
    version: '1.0.0',
    route: 'POST /api/v1/agents/{agent_id}/tools/translate',
    capability: { action: 'translate', tool: 'translate' },
    permissions: ['translation.agent.invoke', 'translation.request', 'translation.variant.create'],
    side_effects: 'Creates one review-required MACHINE_DRAFT variant. Never submits, approves, publishes or sends.',
    human_approval: 'Required: a human other than the draft creator/submitter must approve before any use.',
    chaining: 'denied',
    input: {
      type: 'object', additionalProperties: false, required: ['source_text', 'target_locale'],
      properties: {
        source_text: { type: 'string', minLength: 1, maxLength: 10_000, description: 'Unicode text; max 10,000 code points / 40 KB UTF-8.' },
        source_locale: { type: 'string', enum: ['auto', ...TRANSLATE_LANGS] },
        target_locale: { type: 'string', enum: TRANSLATE_LANGS },
        content_class: { type: 'string', enum: ['general', 'marketing', 'support', 'financial', 'legal', 'health'] },
      },
    },
    // The response is the translation job (see GET /api/v1/translations/{id}) plus these guaranteed fields.
    output: {
      type: 'object', required: ['job_id', 'status', 'run_id', 'draft_status'],
      properties: {
        job_id: { type: 'string' }, status: { type: 'string' }, run_id: { type: 'string' },
        draft_status: { type: 'string', enum: ['PENDING_COMPLETION'] },
      },
    },
  },
  convert_currency: {
    name: 'convert_currency',
    version: '1.0.0',
    route: 'POST /api/v1/agents/{agent_id}/tools/convert-currency',
    capability: { action: 'convert_currency', tool: 'convert_currency' },
    permissions: ['fx.agent.invoke', 'fx.convert'],
    side_effects: 'None beyond an immutable conversion record and audit evidence. Deterministic decimal arithmetic; no model or LLM involved.',
    human_approval: 'Not required: the result is an indicative calculation and cannot change budgets, invoices, payments or settlements.',
    chaining: 'denied',
    input: {
      type: 'object', additionalProperties: false, required: ['amount', 'from', 'to'],
      properties: {
        amount: { type: 'string', pattern: '^[0-9]{1,16}(\\.[0-9]{1,6})?$', description: 'Canonical non-negative decimal string; numbers are rejected to avoid float input.' },
        from: { type: 'string', pattern: '^[A-Z]{3}$' },
        to: { type: 'string', pattern: '^[A-Z]{3}$' },
        as_of: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        purpose: { type: 'string', enum: ['indicative'], description: 'Agents may only request indicative conversions.' },
      },
    },
    output: {
      type: 'object', additionalProperties: false,
      required: ['conversion_id', 'run_id', 'amount', 'from', 'to', 'rate', 'result', 'method', 'rate_type', 'as_of', 'freshness', 'indicative', 'certified', 'warnings', 'source'],
      properties: {
        conversion_id: { type: 'string' }, run_id: { type: 'string' },
        amount: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' },
        rate: { type: 'string' }, result: { type: 'string' }, method: { type: 'string' },
        rate_type: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        as_of: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        freshness: { type: 'string' },
        indicative: { type: 'boolean' }, certified: { type: 'boolean' },
        warnings: { type: 'array', items: { type: 'string' }, maxItems: 20 },
        source: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        official_rate_id: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      },
    },
  },
} as const;

export type AgentToolName = keyof typeof AGENT_TOOL_SCHEMAS;

function typeOf(v: unknown): Schema['type'] | 'number' | 'other' {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'string') return 'string';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  if (typeof v === 'object') return 'object';
  return 'other';
}

function check(schema: Schema | { anyOf: Schema[] }, v: unknown, path: string, errors: Record<string, string>) {
  if ('anyOf' in schema) {
    if (!schema.anyOf.some(s => { const e: Record<string, string> = {}; check(s, v, path, e); return !Object.keys(e).length; })) errors[path] = 'invalid_type';
    return;
  }
  if (typeOf(v) !== schema.type) { errors[path] = `must_be_${schema.type}`; return; }
  if (schema.type === 'string') {
    const s = v as string;
    const len = [...s].length;
    if (schema.minLength !== undefined && !s.trim()) errors[path] = 'required';
    else if (schema.maxLength !== undefined && len > schema.maxLength) errors[path] = `max_${schema.maxLength}`;
    else if (schema.enum && !schema.enum.includes(s)) errors[path] = 'unsupported';
    else if (schema.pattern && !new RegExp(schema.pattern).test(s)) errors[path] = 'invalid_format';
  }
  if (schema.type === 'array') {
    const a = v as unknown[];
    if (schema.maxItems !== undefined && a.length > schema.maxItems) errors[path] = `max_${schema.maxItems}_items`;
    if (schema.items) a.forEach((x, i) => check(schema.items!, x, `${path}[${i}]`, errors));
  }
  if (schema.type === 'object') {
    const o = v as Record<string, unknown>;
    for (const k of schema.required ?? []) if (o[k] === undefined) errors[path ? `${path}.${k}` : k] = 'required';
    for (const [k, val] of Object.entries(o)) {
      const sub = schema.properties?.[k];
      const p = path ? `${path}.${k}` : k;
      if (!sub) { if (schema.additionalProperties === false) errors[p] = 'unknown_field'; continue; }
      if (val === undefined) continue;
      check(sub, val, p, errors);
    }
  }
}

/** Returns field errors (empty when valid). */
export function validateAgainst(schema: Schema, value: unknown): Record<string, string> {
  const errors: Record<string, string> = {};
  check(schema, value, '', errors);
  return errors;
}

/** Throws VALIDATION_FAILED with per-field reasons if the tool input does not match its schema. */
export function assertToolInput(tool: AgentToolName, body: unknown) {
  const errors = validateAgainst(AGENT_TOOL_SCHEMAS[tool].input as unknown as Schema, body);
  if (Object.keys(errors).length) throw new ApiError('VALIDATION_FAILED', `Invalid ${tool} tool input`, { fields: errors });
}

/** A tool's result must match its output schema exactly; anything else is an internal error, never returned. */
export function assertToolOutput(tool: AgentToolName, out: unknown) {
  const errors = validateAgainst(AGENT_TOOL_SCHEMAS[tool].output as unknown as Schema, out);
  if (Object.keys(errors).length) {
    console.error(`[agent-tool] ${tool} output failed its schema`, { fields: Object.keys(errors).slice(0, 10) });
    throw new ApiError('INTERNAL', 'The tool produced an invalid result');
  }
}
