/**
 * Agent Studio translation tool: POST /api/v1/agents/:id/tools/translate
 *
 * Governed agent action (docs/AGENTS.md §4, §9–§11). The repo's literal
 * Intent API → Decision Engine → Execution chain is the *publishing* pipeline
 * (publish_intents → decisions(CONTENT_PUBLISH) → ExecutionService posts to
 * social platforms), so a translation must never enter it. Instead this tool
 * applies the same governance controls the platform uses for agents, in order,
 * failing closed at the first one that does not pass:
 *
 *   1. Feature flag, authenticated human principal, permissions
 *      (translation.agent.invoke — the agent-operator roles — plus
 *      translation.request and translation.variant.create).
 *   2. Identity: the agent exists in the caller's workspace (otherwise 404).
 *   3. State: the agent is ACTIVE (DRAFT/PAUSED/SUSPENDED/TERMINATED refused).
 *   4. Kill switch: no active emergency lock for the platform, org or workspace.
 *   5. Capability: the agent opted in to `translate` (permitted_actions).
 *   6. Entitlement: autonomous agents (L4–L6) need a plan that allows them.
 *   6b. Rate limit: the agent's own runtime_controls.rate_limit (actions per
 *      hour), counted from its Operations runs in the database, so it holds
 *      across restarts and instances. No limit configured, or runs that
 *      cannot be counted, means no run.
 *   7. Governance gates: every deployment gate still passes (evaluateAllGates).
 *   8. Policy: the workspace's active safety policies pass the source text.
 *   9. Pipeline: DLP, language-pair policy, monthly quota (plus the AI token
 *      quota and plan rate limit on the route).
 *  10. Audit: an Operations run (agent_runs + run_events) is recorded *before*
 *      any compute starts; if it cannot be recorded, nothing runs.
 *
 * Output: a review-required MACHINE_DRAFT variant attributed to the agent. The
 * run then waits for a human (WAITING_HUMAN_REVIEW). Agents cannot submit,
 * approve or publish: those routes require a human principal, and approval must
 * come from someone other than the draft's creator or submitter. If an operator
 * holds, pauses or stops the run, or a kill switch engages before the model
 * finishes, the result is discarded and no draft is created. Before the draft
 * is saved the agent's state and capability are read again, and the run is
 * claimed with a conditional update (RUNNING → WAITING_HUMAN_REVIEW), so an
 * operator action that lands meanwhile is never overwritten.
 */
import { randomUUID } from 'crypto';
import { ApiError, type ApiErrorCode } from '../../../shared/i18nfx/errors';
import { emitEvidence } from '../../../shared/i18nfx/evidence';
import { requirePermission, type Principal } from '../../../shared/i18nfx/permissions';
import { isAutonomousLevel, autonomousExecutionAllowed } from '../../../shared/commercialState';
import { createTranslation, onJobSettled, type TranslationJob } from './orchestrator';
import { createVariant, listVariants } from './variants';
import { assertToolInput } from '../../../shared/i18nfx/agentToolSchemas';
import { durableLockReader, LOCK_STATE_UNKNOWN } from '../../../shared/emergencyLocks/durableLocks';

export interface AgentRecord {
  id: string;
  workspace_id: string;
  name: string | null;
  type: string | null;
  status: string | null;
  autonomy_level: string | null;
  runtime_controls?: Record<string, unknown> | null;
}

export type PolicyOutcome = { outcome: string; reason: string; rule_id: string | null };

export interface RunStart {
  run_id: string; workspace_id: string; agent: AgentRecord; owner_id: string;
  target_locale: string; content_class: string; environment: string;
  /** Other governed tools (e.g. convert_currency) name their own task; default: translation. */
  task?: { name: string; objective: string; trigger_source: string; severity: 'normal' | 'attention' };
}

export interface AgentGovernancePort {
  agent(agentId: string): Promise<AgentRecord | null>;
  capabilities(agentId: string): Promise<Array<{ action: string; allowed_tools: string[] }>>;
  /**
   * Emergency locks binding this workspace (or this agent). May be async: with
   * EMERGENCY_LOCK_STORE=durable the shared lock log is read too, and an
   * unreadable log counts as a lock (LOCK_STATE_UNKNOWN).
   */
  activeFreeze(workspaceId: string, agentId?: string): { code: string; lock_id: string; level: string } | null | Promise<{ code: string; lock_id: string; level: string } | null>;
  gates(agentId: string): Promise<{ all_passed: boolean; blockers: string[] }>;
  workspacePlan(workspaceId: string): Promise<{ subscription_status?: string | null; plan_type?: string | null } | null>;
  policyCheck(text: string, workspaceId: string): Promise<PolicyOutcome>;
  /** Operations runs of this agent (any trigger) started at or after `sinceIso`. Throws if unknown. */
  recentRuns(agentId: string, sinceIso: string): Promise<number>;
  runs: {
    /** Must return true only once the run row is durably recorded. */
    start(r: RunStart): Promise<boolean>;
    /**
     * Conditional transition: applied only while the run is in one of `from`
     * (default RUNNING). Returns true if this call changed the run.
     */
    finish(runId: string, status: RunEnd, note: string, extra?: Record<string, unknown>, from?: string[]): Promise<boolean>;
    status(runId: string): Promise<string | null>;
  };
}

export type RunEnd = 'WAITING_HUMAN_REVIEW' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'POLICY_BLOCKED' | 'STOPPED';

const POLICY_PASS = 'pass';
const HOUR_MS = 3_600_000;
const TOOL = 'agent_tool:translate';

export async function defaultPort(): Promise<AgentGovernancePort> {
  const { supabaseAdmin } = await import('../../../shared/supabase');
  const { getAgentCapabilities } = await import('../../../services/agentCapability.service');
  const { evaluateAllGates } = await import('../../../services/agentGovernanceGates.service');
  const { evaluatePayloadAgainstPolicies } = await import('../../governance/policyController');
  const { detectActiveFreeze } = await import('../../../modules/prompts/GovernedPromptResolver');
  const { internalEventBus } = await import('../../../shared/internalEventBus');

  const event = async (runId: string, type: string, prev: string | null, next: string, reason: string) => {
    // Supabase returns errors rather than throwing; surface them.
    const { error } = await supabaseAdmin.from('run_events').insert({
      id: randomUUID(), run_id: runId, event_type: type, actor_type: 'system', actor_id: null,
      actor_name: 'Translation tool', previous_state: prev, new_state: next, reason,
    });
    if (error) console.error('[agent-translate] run_events insert failed', { run_id: runId, type, code: error.code });
  };

  return {
    async agent(agentId) {
      const { data } = await supabaseAdmin.from('agents')
        .select('id, workspace_id, name, type, status, autonomy_level, runtime_controls').eq('id', agentId).maybeSingle();
      return (data as AgentRecord | null) ?? null;
    },
    async capabilities(agentId) { return (await getAgentCapabilities(agentId)).capabilities; },
    async activeFreeze(workspaceId, agentId) {
      const local = detectActiveFreeze(workspaceId);
      if (local) return local;
      const durable = await durableLockReader();
      return durable ? durable.check(workspaceId, agentId ?? null) : null;
    },
    async gates(agentId) { const g = await evaluateAllGates(agentId); return { all_passed: g.all_passed, blockers: g.blockers }; },
    async workspacePlan(workspaceId) {
      const { data } = await supabaseAdmin.from('workspaces').select('subscription_status, plan_type').eq('id', workspaceId).maybeSingle();
      return (data as { subscription_status?: string; plan_type?: string } | null) ?? null;
    },
    async policyCheck(text, workspaceId) {
      const r = await evaluatePayloadAgainstPolicies({ content: text }, workspaceId);
      return { outcome: String(r.outcome ?? ''), reason: String(r.reason ?? ''), rule_id: (r.rule_id as string | null) ?? null };
    },
    async recentRuns(agentId, sinceIso) {
      const { count, error } = await supabaseAdmin.from('agent_runs')
        .select('id', { count: 'exact', head: true }).eq('agent_id', agentId).gte('started_at', sinceIso);
      if (error || typeof count !== 'number') throw new Error('agent_runs count unavailable');
      return count;
    },
    runs: {
      async start(r) {
        const now = new Date().toISOString();
        const { error } = await supabaseAdmin.from('agent_runs').insert({
          id: r.run_id, workspace_id: r.workspace_id, tenant_id: r.workspace_id, agent_id: r.agent.id,
          environment: r.environment, task_id: r.run_id,
          task_name: r.task?.name ?? 'Translate draft',
          task_objective: r.task?.objective ?? `Machine-translate text to ${r.target_locale} as a review-required draft`,
          agent_name: r.agent.name ?? 'Agent', agent_type: r.agent.type ?? 'agent',
          // severity uses the existing severity_level values (operationsRunRecorder.service.ts)
          status: 'RUNNING',
          severity: r.task?.severity ?? (r.content_class === 'general' || r.content_class === 'marketing' || r.content_class === 'support' ? 'normal' : 'attention'),
          owner_id: r.owner_id, priority: 3, policy_result: 'pass', evidence_status: 'capturing',
          retry_count: 0, max_retries: 0, trigger_source: r.task?.trigger_source ?? TOOL, started_at: now, last_event_at: now,
          output_status: 'pending',
        });
        if (error) return false;
        await event(r.run_id, 'run.started', null, 'RUNNING', r.task ? `${r.task.name} run started` : 'Agent translation tool run started');
        internalEventBus.emit('operations.event', { type: 'run.started', run_id: r.run_id, workspace_id: r.workspace_id, new_state: 'RUNNING', created_at: now });
        return true;
      },
      async finish(runId, status, note, extra = {}, from = ['RUNNING']) {
        const { data: run } = await supabaseAdmin.from('agent_runs').select('status, workspace_id').eq('id', runId).maybeSingle();
        const prev = (run as { status?: string } | null)?.status ?? null;
        if (!prev || !from.includes(prev)) return false;
        const now = new Date().toISOString();
        const update: Record<string, unknown> = {
          status, previous_status: prev, last_event_at: now, updated_at: now, next_action: note.slice(0, 280),
          output_status: status === 'WAITING_HUMAN_REVIEW' ? 'draft_pending_review' : status === 'COMPLETED' ? 'returned_to_caller' : 'none',
          evidence_status: 'captured', ...extra,
        };
        if (status === 'POLICY_BLOCKED') update.policy_result = 'blocked';
        if (status === 'FAILED' || status === 'CANCELLED' || status === 'COMPLETED') update.completed_at = now;
        // Conditional on the state just read: an operator action in between wins.
        const { data: changed, error } = await supabaseAdmin.from('agent_runs').update(update)
          .eq('id', runId).eq('status', prev).select('id');
        if (error) throw new Error(`agent_runs update failed: ${error.code ?? 'unknown'}`);
        if (!changed || (changed as unknown[]).length === 0) return false;
        await event(runId, `state.${status.toLowerCase()}`, prev, status, note);
        internalEventBus.emit('operations.event', {
          type: `run.${status.toLowerCase()}`, run_id: runId,
          workspace_id: (run as { workspace_id?: string } | null)?.workspace_id, previous_state: prev, new_state: status, created_at: now,
        });
        return true;
      },
      async status(runId) {
        const { data } = await supabaseAdmin.from('agent_runs').select('status').eq('id', runId).maybeSingle();
        return (data as { status?: string } | null)?.status ?? null;
      },
    },
  };
}

export interface GateSpec {
  /** Capability action and tool the agent must have opted in to. */
  action: string; tool: string;
  /** Evidence event recorded when a gate refuses. */
  blockedEvent: 'agent.translation.blocked' | 'agent.fx.blocked';
  label: string;
}
type Block = (gate: string, code: ApiErrorCode, message: string, details?: Record<string, unknown>) => Promise<never>;

/**
 * Gates 2–7 shared by every governed agent tool (identity, state, kill switch,
 * capability, entitlement, the agent's own rate limit, governance gates), in
 * order, failing closed. Returns the agent and the refusal helper.
 */
export async function enforceAgentGates(p: Principal, agentId: string, g: AgentGovernancePort, spec: GateSpec): Promise<{ agent: AgentRecord; block: Block }> {

  // 2. identity (no existence leak across workspaces)
  const agent = await g.agent(agentId);
  if (!agent || agent.workspace_id !== p.workspaceId) throw new ApiError('NOT_FOUND', 'Agent not found');

  const block = async (gate: string, code: ApiErrorCode, message: string, details: Record<string, unknown> = {}): Promise<never> => {
    await emitEvidence({
      event_type: spec.blockedEvent, workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role,
      object_type: 'agent', object_id: agentId, metadata: { gate, code, ...details },
    });
    throw new ApiError(code, message, { details: { gate, ...details } });
  };

  // 3. lifecycle state
  if (String(agent.status ?? '').toUpperCase() !== 'ACTIVE') {
    await block('agent_state', 'FORBIDDEN', `Agent is ${agent.status ?? 'in an unknown state'}; only ACTIVE agents may run tools`, { status: agent.status });
  }
  // 4. kill switch
  const freeze = await Promise.resolve(g.activeFreeze(p.workspaceId, agentId)).catch(() => LOCK_STATE_UNKNOWN);
  if (freeze) await block('emergency_lock', 'FORBIDDEN', 'An emergency lock is active; agent actions are halted', { lock: freeze.code, lock_id: freeze.lock_id });
  // 5. capability
  const cap = (await g.capabilities(agentId).catch(() => [])).find(c => c.action === spec.action);
  if (!cap || !cap.allowed_tools.includes(spec.tool)) {
    await block('capability', 'PURPOSE_NOT_PERMITTED', `This agent is not permitted to use ${spec.label}`);
  }
  // 6. entitlement
  if (isAutonomousLevel(agent.autonomy_level)) {
    const plan = await g.workspacePlan(p.workspaceId).catch(() => null);
    if (!plan || !autonomousExecutionAllowed(plan)) {
      await block('entitlement', 'ENTITLEMENT_REQUIRED', 'Autonomous agents (L4–L6) require a plan that allows autonomous execution', { autonomy_level: agent.autonomy_level });
    }
  }
  // 6b. the agent's own rate limit (actions per hour), counted in the database
  const limit = Number(agent.runtime_controls?.rate_limit);
  if (!Number.isFinite(limit) || limit <= 0) {
    await block('rate_limit', 'FORBIDDEN', 'The agent has no rate limit configured', {});
  }
  const used = await g.recentRuns(agentId, new Date(Date.now() - HOUR_MS).toISOString()).catch(() => null);
  if (used === null) await block('rate_limit', 'PROVIDER_UNAVAILABLE', 'The agent rate limit could not be checked', { retryable: true });
  if ((used as number) >= limit) {
    await block('rate_limit', 'QUOTA_EXCEEDED', `The agent reached its limit of ${limit} actions per hour`, { limit, used, retry_after_seconds: 3600 });
  }

  // 7. governance gates (fail closed on evaluation errors too)
  const gates = await g.gates(agentId).catch(() => ({ all_passed: false, blockers: ['Governance gates could not be evaluated'] }));
  if (!gates.all_passed) await block('governance_gates', 'FORBIDDEN', 'Agent governance gates are not all passing', { blockers: gates.blockers.slice(0, 8) });
  return { agent, block };
}

export async function agentTranslate(p: Principal, agentId: string, body: Record<string, unknown>, port?: AgentGovernancePort) {
  // 1. permissions
  requirePermission(p, 'translation.agent.invoke');
  requirePermission(p, 'translation.request');
  requirePermission(p, 'translation.variant.create');
  if (!/^[0-9a-f-]{8,64}$/i.test(agentId)) throw new ApiError('NOT_FOUND', 'Agent not found');
  const g = port ?? await defaultPort();
  const { agent, block } = await enforceAgentGates(p, agentId, g, { action: 'translate', tool: 'translate', blockedEvent: 'agent.translation.blocked', label: 'the translation tool' });

  // Typed input (unknown fields refused); the pipeline then applies DLP, pair and size rules.
  assertToolInput('translate', body);
  if (typeof body.source_text !== 'string' || !body.source_text.trim()) {
    throw new ApiError('VALIDATION_FAILED', 'source_text is required', { fields: { source_text: 'required' } });
  }
  const contentClass = typeof body.content_class === 'string' ? body.content_class : 'general';
  const target = typeof body.target_locale === 'string' ? body.target_locale : '';

  // 8. workspace safety policies — only an explicit pass proceeds
  const policy = await g.policyCheck(body.source_text, p.workspaceId)
    .catch((): PolicyOutcome => ({ outcome: 'hold_for_review', reason: 'Policy engine unavailable', rule_id: null }));
  if (policy.outcome !== POLICY_PASS) {
    await block('policy', 'CONTENT_BLOCKED', 'The text did not pass workspace safety policies', { outcome: policy.outcome, rule_id: policy.rule_id, reason: policy.reason });
  }

  // 10. audit first: no recorded run, no compute
  const runId = randomUUID();
  const recorded = await g.runs.start({
    run_id: runId, workspace_id: p.workspaceId, agent, owner_id: p.userId, target_locale: target,
    content_class: contentClass, environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
  }).catch(() => false);
  if (!recorded) await block('audit', 'PROVIDER_UNAVAILABLE', 'The agent run could not be recorded, so it was not started', { retryable: true });

  // 9. pipeline: DLP, pair policy, quota, protection
  let out: { status: 200 | 202; job: TranslationJob };
  try {
    out = await createTranslation(p, {
      source_text: body.source_text, source_locale: body.source_locale ?? 'auto', target_locale: body.target_locale,
      content_class: body.content_class, purpose: 'draft_assist', source_ref: { type: 'agent', id: agentId },
    });
  } catch (err) {
    const code = err instanceof ApiError ? err.code : 'INTERNAL';
    await g.runs.finish(runId, code === 'CONTENT_BLOCKED' ? 'POLICY_BLOCKED' : 'FAILED', `Translation request refused: ${code}`).catch(() => undefined);
    await emitEvidence({
      event_type: 'agent.translation.blocked', workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role,
      object_type: 'agent', object_id: agentId, metadata: { gate: 'pipeline', code, run_id: runId },
    });
    throw err;
  }

  await emitEvidence({
    event_type: 'agent.translation.requested', workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role,
    object_type: 'translation_job', object_id: out.job.job_id,
    metadata: { agent_id: agentId, run_id: runId, target_locale: out.job.target_locale, risk_class: out.job.risk_class },
  });

  onJobSettled(out.job.job_id, job => settle(p, agentId, runId, job, g));
  return { ...out, run_id: runId, draft_status: 'PENDING_COMPLETION' as const };
}

/** Exported for tests. Turns a finished job into a draft, unless the run was halted meanwhile. */
export async function settle(p: Principal, agentId: string, runId: string, job: TranslationJob, g: AgentGovernancePort): Promise<void> {
  const evidence = (event_type: 'agent.translation.draft_created' | 'agent.translation.draft_reused' | 'agent.translation.discarded' | 'agent.translation.failed', metadata: Record<string, unknown>) =>
    emitEvidence({ event_type, workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role, object_type: 'translation_job', object_id: job.job_id, metadata: { agent_id: agentId, run_id: runId, ...metadata } });
  const finish = (status: RunEnd, note: string, extra?: Record<string, unknown>, from?: string[]) =>
    g.runs.finish(runId, status, note, extra, from).catch(() => false);

  if (job.status !== 'COMPLETED') {
    await finish(job.status === 'CANCELED' ? 'CANCELLED' : 'FAILED', `Translation ${job.status.toLowerCase()}: ${job.error?.code ?? 'no output'}`);
    await evidence('agent.translation.failed', { status: job.status, code: job.error?.code ?? null });
    return;
  }

  // Kill switches, agent state and capability are read again: any of them may
  // have changed while the model ran. Unreadable means halted.
  let halt: string | null = null;
  const freeze = await Promise.resolve(g.activeFreeze(p.workspaceId, agentId)).catch(() => LOCK_STATE_UNKNOWN);
  if (freeze) halt = `emergency lock ${freeze.code}`;
  if (!halt) {
    const a = await g.agent(agentId).catch(() => null);
    if (!a || a.workspace_id !== p.workspaceId) halt = 'agent unavailable';
    else if (String(a.status ?? '').toUpperCase() !== 'ACTIVE') halt = `agent is ${a.status ?? 'in an unknown state'}`;
  }
  if (!halt) {
    const caps = await g.capabilities(agentId).catch(() => null);
    const cap = caps?.find(c => c.action === 'translate');
    if (!cap || !cap.allowed_tools.includes('translate')) halt = 'translate capability withdrawn or unreadable';
  }
  if (halt) {
    const stopped = await finish('STOPPED', `Draft discarded: ${halt}`);
    await evidence('agent.translation.discarded', { reason: halt, run_stopped: stopped });
    return;
  }

  // Claim the run before saving anything. If an operator paused, held or
  // stopped it meanwhile, the conditional update fails and nothing is saved.
  const claimed = await finish('WAITING_HUMAN_REVIEW', 'Machine draft created; a human must review it before any use', { output_status: 'draft_pending_review' });
  if (!claimed) {
    const st = await g.runs.status(runId).catch(() => null);
    await evidence('agent.translation.discarded', { reason: `run is ${st ?? 'unknown'}` });
    return;
  }

  // A repeated identical request returns the same finished job: reuse its draft.
  const existing = (await listVariants(p).catch(() => [])).find(v => v.translation_job_id === job.job_id && v.created_by_agent === agentId);
  if (existing) {
    await evidence('agent.translation.draft_reused', { variant_id: existing.variant_id, content_hash: existing.content_hash });
    return;
  }

  let v;
  try {
    v = await createVariant(p, job.job_id, {}, { agentId });
  } catch (err) {
    await finish('FAILED', `Draft could not be saved: ${err instanceof ApiError ? err.code : 'INTERNAL'}`, {}, ['WAITING_HUMAN_REVIEW']);
    await evidence('agent.translation.failed', { stage: 'create_variant' }).catch(() => undefined);
    return;
  }
  // The draft exists and is review-required whatever happens next; a failed
  // evidence write must not mark the run FAILED while a draft is pending.
  await evidence('agent.translation.draft_created', { variant_id: v.variant_id, content_hash: v.content_hash })
    .catch(() => console.error('[agent-translate] draft saved but evidence write failed', { run_id: runId, variant_id: v.variant_id }));
}

/**
 * Close agent translation runs orphaned by a restart. Model jobs and their
 * settle listeners live in process memory (spec §11: no durable copy of the
 * text), so a run still RUNNING long after any job could have finished will
 * never settle. It is marked FAILED (conditionally, so an operator's change
 * wins) and no draft is created. Returns how many runs were closed.
 */
export async function reapOrphanedTranslateRuns(olderThanMinutes = 30, port?: AgentGovernancePort & { orphanedRuns?: (cutoffIso: string) => Promise<string[]> }): Promise<number> {
  const g = port ?? await defaultPort();
  const cutoff = new Date(Date.now() - olderThanMinutes * 60_000).toISOString();
  let ids: string[];
  if (port?.orphanedRuns) ids = await port.orphanedRuns(cutoff);
  else {
    const { supabaseAdmin } = await import('../../../shared/supabase');
    const { data, error } = await supabaseAdmin.from('agent_runs').select('id')
      .in('trigger_source', [TOOL, 'agent_tool:convert_currency']).eq('status', 'RUNNING').lt('started_at', cutoff).limit(200);
    if (error) throw new Error(`agent_runs orphan scan failed: ${error.code ?? 'unknown'}`);
    ids = ((data ?? []) as Array<{ id: string }>).map(r => r.id);
  }
  let closed = 0;
  for (const id of ids) {
    if (await g.runs.finish(id, 'FAILED', 'Tool result lost (service restarted before it finished); no draft or result was produced').catch(() => false)) closed++;
  }
  return closed;
}
