/**
 * Agent Studio currency tool: POST /api/v1/agents/:id/tools/convert-currency
 *
 * Spec §02/§08: conversion is a narrowly scoped, deterministic tool. The
 * arithmetic is the same decimal engine as the calculator (fxService.convert):
 * no model and no LLM computes or rounds any amount. The result is indicative
 * and uncertified; the tool cannot change budgets, invoices, payments,
 * settlements or financial records, and its output carries no follow-on action
 * (no chaining into publish, send or pay).
 *
 * Governance, in order, failing closed (shared with the translation tool):
 *   1. permissions fx.agent.invoke (agent operators) + fx.convert
 *   2–7. identity, ACTIVE state, kill switch, `convert_currency` capability,
 *        L4–L6 entitlement, the agent's own hourly rate limit, governance gates
 *   8. typed input (unknown fields refused; purpose limited to `indicative`)
 *   9. an Operations run is recorded before the calculation; none recorded, none run
 *  10. the run ends COMPLETED or FAILED (conditionally, so an operator action wins)
 */
import { randomUUID } from 'crypto';
import { ApiError } from '../../shared/i18nfx/errors';
import { emitEvidence } from '../../shared/i18nfx/evidence';
import { requirePermission, type Principal } from '../../shared/i18nfx/permissions';
import { assertToolInput, assertToolOutput } from '../../shared/i18nfx/agentToolSchemas';
import { enforceAgentGates, defaultPort, type AgentGovernancePort } from '../localization/translation/agentTool';
import { convert } from './fxService';

export const CONVERT_TOOL_TRIGGER = 'agent_tool:convert_currency';

export async function agentConvertCurrency(p: Principal, agentId: string, body: unknown, port?: AgentGovernancePort, opts: { now?: Date } = {}) {
  requirePermission(p, 'fx.agent.invoke');
  requirePermission(p, 'fx.convert');
  if (!/^[0-9a-f-]{8,64}$/i.test(agentId)) throw new ApiError('NOT_FOUND', 'Agent not found');
  const g = port ?? await defaultPort();
  const { agent, block } = await enforceAgentGates(p, agentId, g, {
    action: 'convert_currency', tool: 'convert_currency', blockedEvent: 'agent.fx.blocked', label: 'the currency conversion tool',
  });

  assertToolInput('convert_currency', body);
  const input = body as { amount: string; from: string; to: string; as_of?: string; purpose?: 'indicative' };

  const runId = randomUUID();
  const recorded = await g.runs.start({
    run_id: runId, workspace_id: p.workspaceId, agent, owner_id: p.userId, target_locale: '', content_class: 'general',
    environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
    task: { name: 'Convert currency', objective: `Indicative ${input.from}→${input.to} conversion (deterministic, daily reference or Finance-approved rate)`, trigger_source: CONVERT_TOOL_TRIGGER, severity: 'normal' },
  }).catch(() => false);
  if (!recorded) await block('audit', 'PROVIDER_UNAVAILABLE', 'The agent run could not be recorded, so it was not started', { retryable: true });

  let r;
  try {
    r = await convert(p, { amount: input.amount, from: input.from, to: input.to, as_of: input.as_of, purpose: 'indicative' }, { now: opts.now });
  } catch (err) {
    const code = err instanceof ApiError ? err.code : 'INTERNAL';
    await g.runs.finish(runId, 'FAILED', `Conversion refused: ${code}`).catch(() => false);
    await emitEvidence({
      event_type: 'agent.fx.failed', workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role,
      object_type: 'agent', object_id: agentId, metadata: { run_id: runId, code, from: input.from, to: input.to },
    });
    throw err;
  }

  const out = {
    conversion_id: r.conversion_id, run_id: runId, amount: r.amount, from: r.from, to: r.to, rate: r.rate, result: r.result,
    method: r.method, rate_type: r.rateType, as_of: r.asOf, freshness: r.freshness, indicative: true, certified: false,
    warnings: r.warnings, source: r.provider, official_rate_id: r.officialRate?.id ?? null,
  };
  assertToolOutput('convert_currency', out);

  // An operator stop/hold that landed during the calculation wins: nothing is returned.
  const closed = await g.runs.finish(runId, 'COMPLETED', `Indicative conversion ${r.from}→${r.to} returned to the caller`).catch(() => false);
  if (!closed) {
    const st = await g.runs.status(runId).catch(() => null);
    await emitEvidence({
      event_type: 'agent.fx.failed', workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role,
      object_type: 'agent', object_id: agentId, metadata: { run_id: runId, code: 'RUN_HALTED', run_status: st },
    });
    throw new ApiError('FORBIDDEN', `The agent run was ${st ?? 'halted'} before the result could be returned`, { details: { run_id: runId, run_status: st } });
  }
  await emitEvidence({
    event_type: 'agent.fx.converted', workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role,
    object_type: 'fx_conversion', object_id: r.conversion_id,
    metadata: { agent_id: agentId, run_id: runId, from: r.from, to: r.to, method: r.method, official_rate_id: out.official_rate_id, freshness: r.freshness },
  });
  return out;
}
