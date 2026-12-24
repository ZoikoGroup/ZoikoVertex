 
// ─────────────────────────────────────────────────────────────────────────────
// Publish → Workflow link service.
//
// When a user clicks Publish or Schedule in the Publish Hub, we additively
// create a governed workflow instance under an auto-provisioned "Publishing
// Workflow" template, linking the relevant agent + the post. This makes every
// publish visible on the Workflows page (Live Orchestrations) without touching
// the existing publish/scheduler pipeline. All calls are best-effort: failures
// here MUST NOT block publishing (callers wrap in try/catch).
// ─────────────────────────────────────────────────────────────────────────────
import { supabaseAdmin } from '../shared/supabase';
import { logger } from '../shared/logger';
import { normalizeTimeZone } from '../shared/timezone';
import { moderate } from '../modules/safety/moderationService';
import { PostGovernanceService } from '../modules/prompts/PostGovernanceService';
import { syncAgentRunFromCheck } from './operationsRunRecorder.service';
import { loadDisabledAgentKeys } from '../modules/prompts/validation/agentSwitch';
import { isKbBackedReview, KB_BACKED_RISK_SCORE } from '../modules/safety/riskScoring';
import { kbBackedReason, kbProofTitles } from '../modules/prompts/validation/orchestrator';
import type { SafetyCategory } from '../modules/safety/types';

const PUBLISHING_WORKFLOW_NAME = 'Publishing Workflow';

export interface PublishCheck {
  verdict: 'safe' | 'review' | 'block';
  severity: string;
  risk: number; // 0..100
  flags: { category: string; text: string; severity: string }[];
  // Set when approved Knowledge Base evidence proved a high-risk claim: the
  // proving source titles and the risk before the proof lowered it to `risk`.
  // The post card shows it in place of the raw "unverified claim" flags.
  kb_proof?: { sources: string[]; risk_before: number };
  governance?: {
    possibility_key: string;
    possibility_label: string;
    governed_prompt: string;
    decision: string;
    reason: string;
    kb_checked: boolean;
    kb_matches: number;
    kb_sources: string[];
    agents?: { name: string; result: string }[];
  };
}

/**
 * Run the full prompt governance pipeline on a post. First runs safety
 * moderation, then classifies through the 5 governed prompts and checks
 * the Knowledge Base. Returns a verdict with full governance trace.
 */
async function runAgentChecks(
  content: string,
  postId: string | undefined,
  workspaceId: string,
  platform?: string,
  imageUrls?: string[],
): Promise<PublishCheck | null> {
  // Run even with empty caption when media is attached — an image-only post
  // (e.g. a drug photo with no text) must still be scanned, not short-circuited.
  if ((!content || !content.trim()) && !(imageUrls && imageUrls.length)) return null;
  try {
    // Agents an admin turned off in Agent Studio. The safety moderation below
    // belongs to the Policy Check Agent, so it is skipped while that agent is off.
    const disabledAgents = await loadDisabledAgentKeys(workspaceId);

    // 1. Safety moderation (existing)
    const m: {
      verdict: PublishCheck['verdict'];
      overallRisk?: number;
      severity: string;
      matches?: any[];
      categoryScores?: Partial<Record<SafetyCategory, number>>;
    } =
      disabledAgents.has('policy_check')
        ? { verdict: 'safe', overallRisk: 0, severity: 'none', matches: [], categoryScores: {} }
        : await moderate({ content, subjectId: postId, workspaceId, platform });
    const seen = new Set<string>();
    const flags = (m.matches || [])
      .map((x: any) => ({ category: x.category, text: x.matchedText || x.pattern, severity: x.severity }))
      .filter((f: any) => {
        const k = `${f.category}|${f.text}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 8);

    // 2. Run full governance classification pipeline
    let governanceResult = null;
    try {
      governanceResult = await PostGovernanceService.classify(content, platform || 'linkedin', workspaceId, { imageUrls: imageUrls || [], disabledAgents });
    } catch (govErr) {
      logger.warn({ err: govErr instanceof Error ? govErr.message : String(govErr) }, '[publish-link] governance classification failed (non-blocking)');
    }

    // 3. Determine final verdict: safety check takes priority for blocks,
    //    otherwise use governance decision
    let verdict = m.verdict;
    let risk = Math.round((m.overallRisk || 0) * 100);
    let severity = m.severity;

    // A high-risk claim backed by an approved Knowledge Base source — flagged by
    // Policy Check's words or by the backstop's own regulated-claim score. The
    // evidence answers the claim, so the post goes to human review at Medium
    // risk instead of being blocked on the raw claim score.
    const kbReview = !!governanceResult && isKbBackedReview(
      { decision: governanceResult.decision, kbBacked: governanceResult.kb_backed },
      m,
    );

    let kbProof: PublishCheck['kb_proof'];

    if (governanceResult) {
      if (kbReview) {
        // The risk without the proof: the backstop's score or the chain's, whichever is worse.
        kbProof = {
          sources: kbProofTitles(governanceResult.knowledge.matches),
          risk_before: Math.max(risk, governanceResult.risk_without_kb ?? 0),
        };
        verdict = 'review';
        severity = 'medium';
        risk = KB_BACKED_RISK_SCORE;
      } else if (governanceResult.decision === 'BLOCK' && m.verdict !== 'block') {
        verdict = 'block';
        severity = 'high';
        risk = Math.max(risk, 90);
      } else if (governanceResult.decision === 'REVIEW' && m.verdict === 'safe') {
        verdict = 'review';
        severity = 'medium';
        risk = Math.max(risk, 55);
      }

      if (!flags.length && governanceResult.risk.categories) {
        for (const [cat, active] of Object.entries(governanceResult.risk.categories)) {
          if (active) {
            flags.push({ category: cat, text: cat.replace(/_/g, ' '), severity: severity });
          }
        }
      }
    }

    // Approval-Rules block: the customer's own banned word(s) blocked the post.
    // Show the actual blocked word(s) on the post card as the block reason and
    // drop any other flags — this is a clean "blocked due to Approval Rules", not
    // a governed-prompt / policy classification.
    const isApprovalBlock = governanceResult?.blocking_agent_key === 'approval_rules';
    if (isApprovalBlock) {
      const kws = governanceResult?.approval_block?.keywords || [];
      flags.length = 0;
      for (const kw of kws.length ? kws : ['Approval Rules']) {
        flags.push({ category: 'approval_rules', text: kw, severity: 'high' });
      }
    }

    return {
      verdict,
      severity,
      risk,
      flags: flags.slice(0, 8),
      ...(kbProof ? { kb_proof: kbProof } : {}),
      governance: governanceResult ? {
        possibility_key: governanceResult.possibility.key,
        // An Approval-Rules block is the customer's keyword rule, not a governed
        // possibility — label it as such so the run reads "Approval Rules".
        possibility_label: isApprovalBlock ? 'Approval Rules' : governanceResult.possibility.label,
        // No governed prompt is connected to an Approval-Rules block (classify
        // already clears governed_prompt) — the Live Workflow Runs PROMPT column
        // renders "—".
        governed_prompt: governanceResult.governed_prompt.label,
        // A KB-backed claim the backstop flagged is a review, even when the
        // chain itself approved it.
        decision: kbReview ? 'REVIEW' : governanceResult.decision,
        // Human-readable reason ("Post contains prohibited content: …") so the
        // Workflows run detail can explain WHY a run was blocked / flagged.
        reason: kbProof ? kbBackedReason(governanceResult.knowledge.matches, kbProof.risk_before) : governanceResult.reason,
        kb_checked: governanceResult.knowledge.checked,
        kb_matches: governanceResult.knowledge.matches?.length || 0,
        // Actual matched KB source titles so the Live Workflow Runs table can
        // show the real Knowledge Base Source the run consulted (not just a count).
        kb_sources: (governanceResult.knowledge.matches || [])
          .map((m) => m.title)
          .filter(Boolean),
        // Every validation agent the post passed through, in order, with its
        // verdict — so the Workflows run detail can list the full chain
        // (Policy → Approval Rules → Platform → Image → General → Evidence)
        // instead of a single connected agent.
        agents: (governanceResult.steps || []).map((s) => ({
          name: s.name,
          result: s.result,
        })),
      } : undefined,
    };
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, '[publish-link] agent checks failed (non-blocking)');
    return null;
  }
}

// Step blueprint for the governed publishing flow (agent → policy → approval → publish).
const PUBLISH_STEPS: { step_type: string; name: string }[] = [
  { step_type: 'trigger',          name: 'Publish Triggered' },
  { step_type: 'agent_action',     name: 'Agent Action' },
  { step_type: 'policy_check',     name: 'Policy Check' },
  { step_type: 'approval_gate',    name: 'Approval Gate' },
  { step_type: 'publish',          name: 'Publish' },
  { step_type: 'evidence_capture', name: 'Evidence Capture' },
  { step_type: 'end',              name: 'End' },
];

interface PublishingWorkflow {
  workflowId: string;
  versionId: string;
  publishStepId: string | null;
}

/**
 * Find or auto-create the default "Publishing Workflow" template + active
 * version + governed steps for a workspace. Idempotent: returns the existing
 * one if present.
 */
async function ensurePublishingWorkflow(
  workspaceId: string,
  userId?: string,
): Promise<PublishingWorkflow | null> {
  // 1. Existing template?
  const { data: existing } = await supabaseAdmin
    .from('workflow_templates')
    .select('id, current_version_id')
    .eq('workspace_id', workspaceId)
    .eq('name', PUBLISHING_WORKFLOW_NAME)
    .limit(1)
    .maybeSingle();

  if (existing?.id && existing.current_version_id) {
    const publishStepId = await getPublishStepId(existing.current_version_id);
    return { workflowId: existing.id, versionId: existing.current_version_id, publishStepId };
  }

  // 2. Create template.
  const { data: tpl, error: tplErr } = await supabaseAdmin
    .from('workflow_templates')
    .insert({
      tenant_id: workspaceId,
      workspace_id: workspaceId,
      name: PUBLISHING_WORKFLOW_NAME,
      description: 'Auto-generated governed flow for posts published from the Publish Hub.',
      type: 'publishing',
      status: 'active',
      risk_level: 'medium',
      owner_name: 'System',
      created_by: userId || null,
      owner_id: userId || null,
    })
    .select('id')
    .single();
  if (tplErr || !tpl) {
    logger.warn(
      { err: tplErr?.message, code: (tplErr as any)?.code, details: (tplErr as any)?.details, hint: (tplErr as any)?.hint },
      '[publish-link] failed to create Publishing Workflow template',
    );
    return null;
  }

  // 3. Create an active version.
  const { data: ver, error: verErr } = await supabaseAdmin
    .from('workflow_versions')
    .insert({
      workflow_id: tpl.id,
      version_number: 1,
      state: 'active',
      change_summary: 'Initial auto-provisioned publishing workflow',
      created_by: userId || null,
      activated_by: userId || null,
      activated_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (verErr || !ver) {
    logger.warn(
      { err: verErr?.message, code: (verErr as any)?.code, details: (verErr as any)?.details, hint: (verErr as any)?.hint },
      '[publish-link] failed to create publishing workflow version',
    );
    return null;
  }

  // 4. Point the template at its current version.
  await supabaseAdmin
    .from('workflow_templates')
    .update({ current_version_id: ver.id, active_from: new Date().toISOString() })
    .eq('id', tpl.id);

  // 5. Create the governed steps.
  let publishStepId: string | null = null;
  const stepRows = PUBLISH_STEPS.map((s, i) => ({
    version_id: ver.id,
    step_type: s.step_type,
    name: s.name,
    sequence: i,
    required_evidence: s.step_type === 'publish' || s.step_type === 'evidence_capture',
  }));
  const { data: steps, error: stepErr } = await supabaseAdmin
    .from('workflow_steps')
    .insert(stepRows)
    .select('id, step_type');
  if (stepErr) {
    logger.warn({ err: stepErr }, '[publish-link] failed to create publishing workflow steps');
  } else {
    publishStepId = (steps || []).find((s: any) => s.step_type === 'publish')?.id ?? null;
  }

  logger.info({ workspaceId, workflowId: tpl.id }, '[publish-link] provisioned Publishing Workflow');
  return { workflowId: tpl.id, versionId: ver.id, publishStepId };
}

async function getPublishStepId(versionId: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from('workflow_steps')
    .select('id, step_type')
    .eq('version_id', versionId)
    .eq('step_type', 'publish')
    .limit(1)
    .maybeSingle();
  return data?.id ?? null;
}

/**
 * Pick the agent most relevant to a post: an active agent in the workspace
 * whose platforms/linked_channels include the target platform, preferring
 * content-type agents. Falls back to any active agent, else null.
 */
async function pickRelevantAgent(
  workspaceId: string,
  platform?: string,
): Promise<{ id: string; name: string } | null> {
  // Consider ALL agents in the workspace (not just active ones) so a post
  // always connects to an agent when any exist; ranking prefers an active,
  // platform-matched, content agent.
  const { data: agents, error } = await supabaseAdmin
    .from('agents')
    .select('id, name, type, status, platforms, linked_channels')
    .eq('workspace_id', workspaceId)
    .limit(50);
  if (error || !agents || agents.length === 0) return null;

  const p = (platform || '').toLowerCase();
  const isActive = (a: any) =>
    ['ACTIVE', 'APPROVED', 'DEPLOYED'].includes(String(a.status || '').toUpperCase());
  const includesPlatform = (a: any) =>
    p &&
    ([...(a.platforms || []), ...(a.linked_channels || [])] as string[])
      .some((c) => String(c).toLowerCase() === p);
  const isContent = (a: any) => String(a.type || '').toLowerCase().includes('content');

  const ranked = [...agents].sort((a, b) => {
    const score = (x: any) =>
      (isActive(x) ? 4 : 0) + (includesPlatform(x) ? 2 : 0) + (isContent(x) ? 1 : 0);
    return score(b) - score(a);
  });
  const chosen = ranked[0];
  return chosen ? { id: chosen.id, name: chosen.name || 'Agent' } : null;
}

export interface LinkPublishParams {
  workspaceId: string;
  startedBy?: string;
  platform?: string;
  content?: string;
  postId?: string;
  scheduled?: boolean;
  scheduledTime?: string;
  // IANA zone the post was scheduled in, already checked by the caller.
  timezone?: string;
  // Media (image/clip) URLs attached to the post. Passed to the Image Validation
  // Agent so it actually scans the attached media instead of reporting "no images
  // attached" and skipping — every attached image is rated for unsafe content.
  imageUrls?: string[];
}

/**
 * Create a workflow instance representing a publish/schedule action, linked to
 * the relevant agent + post. Best-effort — returns the instance id or null.
 * The agent + post linkage is stored in trigger_source as JSON and expanded by
 * the workflows "active" endpoint for display (no schema change required).
 */
export async function linkPublishToWorkflow(params: LinkPublishParams): Promise<string | null> {
  const { workspaceId, startedBy, platform, content, postId, scheduled, scheduledTime, timezone, imageUrls } = params;
  if (!workspaceId) return null;

  try {
    const wf = await ensurePublishingWorkflow(workspaceId, startedBy);
    if (!wf) return null;

    const agent = await pickRelevantAgent(workspaceId, platform);
    const excerpt = (content || '').replace(/\s+/g, ' ').trim().slice(0, 140);

    // Agent runs content safety + policy checks on the post (incl. image scan).
    const check = await runAgentChecks(content || '', postId, workspaceId, platform, imageUrls);

    const stepDesc = check
      ? check.governance
        ? `Governance: ${check.governance.governed_prompt} → ${check.governance.decision}`
        : `Agent Check: ${check.verdict === 'block' ? 'Blocked' : check.verdict === 'review' ? 'Needs Review' : 'Safe'}`
      : scheduled ? 'Scheduled Publish' : 'Publish';

    const triggerSource = JSON.stringify({
      src: 'publish_hub',
      agent_id: agent?.id || null,
      agent_name: agent?.name || null,
      post_id: postId || null,
      platform: platform || null,
      excerpt,
      step: stepDesc,
      scheduled: !!scheduled,
      timezone: timezone || null,
      check,
      governance: check?.governance || null,
    });

    // Status reflects the agent's verdict so it reads correctly in Live Orchestrations.
    const status = check?.verdict === 'block'
      ? 'blocked'
      : check?.verdict === 'review'
        ? 'waiting_review'
        : scheduled ? 'pending' : 'completed';

    const now = new Date().toISOString();
    const { data: instance, error } = await supabaseAdmin
      .from('workflow_instances')
      .insert({
        workflow_id: wf.workflowId,
        version_id: wf.versionId,
        workspace_id: workspaceId,
        status,
        trigger_type: scheduled ? 'schedule' : 'platform_event',
        trigger_source: triggerSource,
        started_by: startedBy || null,
        current_step_id: wf.publishStepId,
        priority: 5,
        risk_score: check ? check.risk : null,
        started_at: now,
        due_at: scheduled && scheduledTime ? scheduledTime : null,
      })
      .select('id')
      .single();
    if (error) {
      logger.warn(
        { err: error.message, code: (error as any).code, details: (error as any).details, hint: (error as any).hint },
        '[publish-link] failed to create workflow instance',
      );
      return null;
    }
    logger.info(
      { workspaceId, instanceId: instance?.id, platform, agentId: agent?.id, agentName: agent?.name, postId },
      '[publish-link] linked post to Publishing Workflow',
    );

    // Store the workflow instance ID on the linked agent_run so that the
    // Operations page can display the same short ID as the Workflows page.
    if (postId && instance?.id) {
      try {
        const { data: existingRun } = await supabaseAdmin
          .from('agent_runs')
          .select('id, metadata')
          .eq('task_id', postId)
          .maybeSingle();
        if (existingRun?.id) {
          await supabaseAdmin
            .from('agent_runs')
            .update({ metadata: { ...(existingRun.metadata || {}), workflow_instance_id: instance.id } })
            .eq('id', existingRun.id);
        }
      } catch (metaErr) {
        logger.warn({ err: metaErr }, '[publish-link] failed to store workflow_instance_id on agent_run (non-blocking)');
      }
    }

    // Mirror the agent check verdict onto the post's Operations run so a post
    // the workflow shows as Blocked / Needs-Review reads the same in Agent
    // Operations (status + the violation reason in the Evidence column).
    if (postId && check && (check.verdict === 'block' || check.verdict === 'review')) {
      await syncAgentRunFromCheck(postId, {
        verdict: check.verdict,
        risk: check.risk,
        reason: buildGovernanceReason({ check, governance: check.governance }),
      });
    }

    return instance?.id ?? null;
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      '[publish-link] linkPublishToWorkflow failed (non-blocking)',
    );
    return null;
  }
}

const FINAL_INSTANCE_STATUSES = new Set(['completed', 'failed', 'cancelled']);

/**
 * Move the workflow run(s) linked to a Publish Hub post (trigger_source.post_id)
 * to `status`, stamping completed_at for a final state. Used by the scheduler
 * so a scheduled post's run in Active Workflows follows the post. Never throws.
 */
export async function syncPublishWorkflowStatus(postId: string, status: string): Promise<void> {
  try {
    const { data } = await supabaseAdmin
      .from('workflow_instances')
      .select('id, trigger_source')
      .like('trigger_source', `%"post_id":"${postId}"%`);
    const ids = (data || [])
      .filter((r: any) => {
        try { return JSON.parse(r.trigger_source)?.post_id === postId; } catch { return false; }
      })
      .map((r: any) => r.id);
    if (ids.length === 0) return;
    const now = new Date().toISOString();
    const update: Record<string, unknown> = { status, updated_at: now };
    if (FINAL_INSTANCE_STATUSES.has(status)) update.completed_at = now;
    await supabaseAdmin.from('workflow_instances').update(update).in('id', ids);
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err), postId }, '[publish-link] workflow status sync failed (non-blocking)');
  }
}

export interface PublishedContentItem {
  id: string;
  source: 'publish' | 'schedule';
  platform: string | null;
  content: string;
  mediaUrl: string | null;
  status: string | null;
  createdAt: string | null;
  scheduledTime: string | null;
  /** IANA zone the post was scheduled in; null when none was stored. */
  timezone: string | null;
  agentName: string | null;
  check: PublishCheck | null;
}

/**
 * Recent content published/scheduled from the Publish Hub for a workspace,
 * unified from publish_intents + scheduled_posts and tagged with the relevant
 * agent. Read directly from the post tables so the Workflows page always
 * reflects what was posted (independent of workflow-instance creation).
 */
export async function getRecentPublishedContent(
  workspaceId: string,
  limit = 24,
): Promise<PublishedContentItem[]> {
  if (!workspaceId) return [];

  // Fetch agents once so we can tag each post without N queries.
  const { data: agents } = await supabaseAdmin
    .from('agents')
    .select('id, name, type, status, platforms, linked_channels')
    .eq('workspace_id', workspaceId)
    .limit(50);
  const agentList = agents || [];
  const agentFor = (platform?: string | null): string | null => {
    if (agentList.length === 0) return null;
    const p = (platform || '').toLowerCase();
    const isActive = (a: any) => ['ACTIVE', 'APPROVED', 'DEPLOYED'].includes(String(a.status || '').toUpperCase());
    const match = (a: any) => p && ([...(a.platforms || []), ...(a.linked_channels || [])] as string[]).some((c) => String(c).toLowerCase() === p);
    const isContent = (a: any) => String(a.type || '').toLowerCase().includes('content');
    const ranked = [...agentList].sort((a, b) => {
      const s = (x: any) => (isActive(x) ? 4 : 0) + (match(x) ? 2 : 0) + (isContent(x) ? 1 : 0);
      return s(b) - s(a);
    });
    return ranked[0]?.name || null;
  };

  // Surface the most RECENT published content. We mirror the Publish Hub's
  // governance getIntents behavior (order by created_at desc, no hard
  // workspace_id filter) because submitIntent can store a fallback workspace_id
  // (e.g. the superadmin zero-UUID), which would otherwise hide the user's most
  // recent posts. Scoping is handled by the read:agents route guard.
  const [intentsRes, scheduledRes, instancesRes] = await Promise.all([
    supabaseAdmin
      .from('publish_intents')
      .select('id, content, media_url, platform, status, created_at, workspace_id')
      .order('created_at', { ascending: false })
      .limit(limit),
    supabaseAdmin
      .from('scheduled_posts')
      .select('id, content, media_url, platform, status, scheduled_time, created_at, workspace_id')
      .order('created_at', { ascending: false })
      .limit(limit),
    // Publish-hub workflow instances carry the agent's check verdict in trigger_source.
    supabaseAdmin
      .from('workflow_instances')
      .select('trigger_source, created_at')
      .order('created_at', { ascending: false })
      .limit(200),
  ]);

  if (intentsRes.error) logger.warn({ err: intentsRes.error.message }, '[published-content] publish_intents query error');
  if (scheduledRes.error) logger.warn({ err: scheduledRes.error.message }, '[published-content] scheduled_posts query error');

  // post_id -> { check, agentName } from the agent's run on that post.
  const linkedByPost = new Map<string, { check: PublishCheck | null; agentName: string | null; timezone: string | null }>();
  for (const inst of instancesRes.data || []) {
    if (typeof inst.trigger_source !== 'string') continue;
    try {
      const meta = JSON.parse(inst.trigger_source);
      if (meta?.src === 'publish_hub' && meta.post_id && !linkedByPost.has(meta.post_id)) {
        linkedByPost.set(meta.post_id, {
          check: meta.check || null,
          agentName: meta.agent_name || null,
          timezone: normalizeTimeZone(meta.timezone),
        });
      }
    } catch { /* not our JSON */ }
  }

  const items: PublishedContentItem[] = [];

  for (const r of intentsRes.data || []) {
    const linked = linkedByPost.get(r.id);
    items.push({
      id: r.id,
      source: 'publish',
      platform: r.platform ?? null,
      content: r.content || '',
      mediaUrl: r.media_url ?? null,
      status: r.status ?? null,
      createdAt: r.created_at ?? null,
      scheduledTime: null,
      timezone: linked?.timezone ?? null,
      agentName: linked?.agentName || agentFor(r.platform),
      check: linked?.check ?? null,
    });
  }
  for (const r of scheduledRes.data || []) {
    const linked = linkedByPost.get(r.id);
    items.push({
      id: r.id,
      source: 'schedule',
      platform: r.platform ?? null,
      content: r.content || '',
      mediaUrl: r.media_url ?? null,
      status: r.status ?? null,
      createdAt: r.created_at ?? null,
      scheduledTime: r.scheduled_time ?? null,
      timezone: linked?.timezone ?? null,
      agentName: linked?.agentName || agentFor(r.platform),
      check: linked?.check ?? null,
    });
  }

  // Newest first; rows with a missing created_at are treated as newest (a
  // freshly inserted row whose timestamp didn't populate should not be dropped).
  items.sort((a, b) => {
    const av = a.createdAt || a.scheduledTime || "";
    const bv = b.createdAt || b.scheduledTime || "";
    if (!av && bv) return -1;
    if (av && !bv) return 1;
    return bv.localeCompare(av);
  });
  return items.slice(0, limit);
}

/**
 * Delete a published-content post and its whole workflow footprint — the
 * Workflows-page delete is a REAL DB delete, not UI-only. Removes:
 *   • the post row (publish_intents or scheduled_posts)
 *   • any publish-hub workflow_instances linked to it (trigger_source.post_id)
 *   • the Operations agent_run mirror (agent_runs.task_id), best-effort
 * Scoped to the workspace. Returns whether a post row was deleted.
 */
export async function deletePublishedContent(
  workspaceId: string,
  id: string,
  source: 'publish' | 'schedule',
): Promise<{ deleted: boolean }> {
  if (!workspaceId || !id) return { deleted: false };

  const table = source === 'schedule' ? 'scheduled_posts' : 'publish_intents';
  const { error, count } = await supabaseAdmin
    .from(table)
    .delete({ count: 'exact' })
    .eq('id', id)
    .eq('workspace_id', workspaceId);
  if (error) throw error;

  // Remove linked publish-hub workflow instances. trigger_source is JSON TEXT,
  // so match the embedded post_id with a LIKE on the serialized blob.
  try {
    await supabaseAdmin
      .from('workflow_instances')
      .delete()
      .eq('workspace_id', workspaceId)
      .like('trigger_source', `%"post_id":"${id}"%`);
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, '[publish-link] failed to delete linked workflow_instances');
  }

  // Remove the Operations run mirror (agent_runs.task_id === post id). Best-effort.
  try {
    await supabaseAdmin.from('agent_runs').delete().eq('task_id', id);
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, '[publish-link] failed to delete linked agent_runs');
  }

  return { deleted: (count ?? 0) > 0 };
}

/**
 * Expand a workflow_instances.trigger_source JSON blob (written by
 * linkPublishToWorkflow) into display fields the frontend's Live Orchestrations
 * panel reads. Returns the instance unchanged if trigger_source isn't ours.
 */
/**
 * Build a human-readable "why was this blocked / flagged" reason from a stored
 * publish-hub check. Prefers the governance engine's own reason; falls back to
 * the flagged terms (present on older runs that pre-date the stored reason), then
 * to the governed prompt / possibility label.
 */
function buildGovernanceReason(meta: any): string | undefined {
  const check = meta?.check;
  const gov = meta?.governance || check?.governance;
  if (gov?.reason && typeof gov.reason === 'string') return gov.reason;

  const flags = Array.isArray(check?.flags) ? check.flags : [];
  const terms = Array.from(
    new Set(flags.map((f: any) => f?.text || f?.category).filter(Boolean)),
  ).slice(0, 6) as string[];
  const blocked = gov?.decision === 'BLOCK' || check?.verdict === 'block';
  if (terms.length > 0) {
    return `${blocked ? 'Blocked' : 'Flagged'} — ${blocked ? 'prohibited' : 'sensitive'} content detected: ${terms.join(', ')}`;
  }
  if (gov?.possibility_label) return `${blocked ? 'Blocked' : 'Flagged'} by governance: ${gov.possibility_label}`;
  if (gov?.governed_prompt) return `${blocked ? 'Blocked' : 'Flagged'} by ${gov.governed_prompt}`;
  return undefined;
}

export function enrichPublishInstance(instance: any): any {
  // Extract post_id from trigger_source JSON up-front so it is available on
  // ALL early-return paths, not just the publish_hub success path.
  let triggerPostId: string | null = null;
  if (typeof instance?.trigger_source === 'string') {
    try { triggerPostId = JSON.parse(instance.trigger_source)?.post_id ?? null; } catch {}
  }
  const resolvedPostId: string | null = instance?.post_id || triggerPostId || null;

  if (!instance || typeof instance.trigger_source !== 'string') {
    return { ...instance, post_id: resolvedPostId };
  }
  let meta: any;
  try {
    meta = JSON.parse(instance.trigger_source);
  } catch {
    return { ...instance, post_id: resolvedPostId };
  }
  if (!meta || meta.src !== 'publish_hub') {
    return { ...instance, post_id: resolvedPostId };
  }

  // A publish-hub instance's real state is the agent's verdict, recorded in
  // meta.check at link time. Derive the display status from it so flagged
  // (blocked / waiting_review) and queued posts always surface correctly in
  // Live Orchestrations — even if a global pause (e.g. the Kill Switch) left
  // the stored status as 'paused'. Falls back to the stored status otherwise.
  const verdict: string | undefined = meta.check?.verdict;
  let displayStatus = instance.status;
  // Once a review decision has moved the run into a decided state, the stored
  // status is the source of truth — do NOT override it with the verdict frozen
  // at creation (that's what left approved runs stuck on "Waiting"). Only derive
  // the display status from the verdict while the run is still unresolved.
  // A run with an end time has really finished (e.g. a scheduled post the
  // scheduler failed): keep that status too.
  const decided = ['completed', 'cancelled', 'blocked', 'running'].includes(
    String(instance.status),
  ) || !!instance.completed_at;
  if (!decided) {
    if (verdict === 'block') displayStatus = 'blocked';
    else if (verdict === 'review') displayStatus = 'waiting_review';
    else if (verdict === 'safe') {
      // Safe content that got swept into failed/paused — restore to its correct
      // completed (or pending if scheduled) display state.
      displayStatus = meta.scheduled ? 'pending' : 'completed';
    }
  }

  // Governance prompt + KB source that actually governed this run, so the Live
  // Workflow Runs table shows the real prompt → KB-source chain instead of "—".
  const gov = meta.governance;
  const kbSources: string[] = Array.isArray(gov?.kb_sources) ? gov.kb_sources : [];
  const knowledgeBaseSource =
    kbSources.length > 0
      ? kbSources.join(', ')
      : gov?.kb_checked
        ? (gov?.kb_matches ? `${gov.kb_matches} source(s)` : 'No KB evidence')
        : undefined;

  return {
    ...instance,
    post_id: resolvedPostId,
    status: displayStatus,
    assigned_agent_name: meta.agent_name || instance.assigned_agent_name,
    // Full validation chain (all agents the post went through) for the run detail.
    validationAgents: Array.isArray(gov?.agents) ? gov.agents : instance.validationAgents,
    current_step_name: meta.step || instance.current_step_name,
    prompt: gov?.governed_prompt || instance.prompt,
    knowledgeBaseSource: knowledgeBaseSource ?? instance.knowledgeBaseSource,
    risk_score:
      typeof instance.risk_score === 'number'
        ? instance.risk_score
        : typeof meta.check?.risk === 'number'
          ? meta.check.risk
          : instance.risk_score,
    post: { id: meta.post_id, platform: meta.platform, excerpt: meta.excerpt },
    // Scheduled from the Publish Hub ("Schedule for Later"): due_at is when it
    // publishes, read in `timezone` (the zone it was scheduled in; null if none).
    scheduled: !!meta.scheduled,
    timezone: normalizeTimeZone(meta.timezone),
    // Explain a blocked/flagged run so the Failure tab shows a real reason
    // instead of "Not available". Only set when the verdict is non-safe so safe
    // runs keep any pre-existing blocker untouched.
    blocker:
      verdict === 'block' || verdict === 'review' || displayStatus === 'blocked'
        ? buildGovernanceReason(meta) ?? instance.blocker
        : instance.blocker,
    // Titles of the KB sources this run consulted — used by enrichInstancesWithReview
    // to resolve which KB collection the source(s) live in.
    kbSourceTitles: kbSources,
  };
}

/**
 * Second-pass async enrichment for the Live Workflow Runs panel. For each
 * publish-hub instance it resolves, from the linked publish_intent and the
 * Knowledge Base:
 *   • the human review decision + comment + reviewer (username & role), captured
 *     by the Approval Console (approve / reject / return to creator), and
 *   • the KB collection the consulted source(s) belong to.
 * All lookups are best-effort and batched; on any failure the instances are
 * returned unchanged so the panel never breaks.
 */
export async function enrichInstancesWithReview(
  instances: any[],
  workspaceId: string,
): Promise<any[]> {
  const enriched = (instances || []).map(enrichPublishInstance);
  if (enriched.length === 0) return enriched;

  // ── 1. Review data from the linked publish_intents ──
  const postIds = Array.from(
    new Set(enriched.map((i) => i?.post?.id).filter(Boolean)),
  );
  const intentById = new Map<string, any>();
  if (postIds.length > 0) {
    // Always-present columns first (status + feedback hold the comment).
    try {
      const { data: intents } = await supabaseAdmin
        .from('publish_intents')
        .select('id, status, feedback')
        .in('id', postIds as string[]);
      for (const it of intents || []) intentById.set(it.id, it);
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.message : String(err) }, '[publish-link] review enrichment: intents lookup failed');
    }
    // reviewer_id always exists — resolves who decided.
    try {
      const { data: rev } = await supabaseAdmin
        .from('publish_intents')
        .select('id, reviewer_id')
        .in('id', postIds as string[]);
      for (const r of rev || []) {
        const existing = intentById.get(r.id) || { id: r.id };
        intentById.set(r.id, { ...existing, ...r });
      }
    } catch {
      // ignore
    }
    // reviewer_feedback / reviewed_at come from a later migration — best-effort so
    // a missing column doesn't drop the comment/status/reviewer resolved above.
    try {
      const { data: rev2 } = await supabaseAdmin
        .from('publish_intents')
        .select('id, reviewer_feedback, reviewed_at')
        .in('id', postIds as string[]);
      for (const r of rev2 || []) {
        const existing = intentById.get(r.id) || { id: r.id };
        intentById.set(r.id, { ...existing, ...r });
      }
    } catch {
      // columns not present — timestamp falls back to run start; comment uses `feedback`
    }
  }

  // ── 2. Reviewer username + role ──
  const reviewerIds = Array.from(
    new Set(Array.from(intentById.values()).map((it) => it.reviewer_id).filter(Boolean)),
  );
  const userById = new Map<string, { name: string; role?: string }>();
  if (reviewerIds.length > 0) {
    try {
      const [usersRes, membersRes] = await Promise.all([
        supabaseAdmin.from('users').select('id, full_name, email').in('id', reviewerIds as string[]),
        supabaseAdmin.from('workspace_members').select('user_id, role').eq('workspace_id', workspaceId).in('user_id', reviewerIds as string[]),
      ]);
      const roleByUser = new Map<string, string>();
      for (const m of membersRes.data || []) roleByUser.set(m.user_id, m.role);
      for (const u of usersRes.data || []) {
        userById.set(u.id, { name: u.full_name || u.email || u.id, role: roleByUser.get(u.id) });
      }
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.message : String(err) }, '[publish-link] review enrichment: reviewer lookup failed');
    }
  }

  // ── 3. KB collection name(s) for the consulted source titles ──
  const allTitles = Array.from(
    new Set(enriched.flatMap((i) => (Array.isArray(i?.kbSourceTitles) ? i.kbSourceTitles : [])).filter(Boolean)),
  );
  const collectionByTitle = new Map<string, string>();
  if (allTitles.length > 0) {
    try {
      const { data: srcs } = await supabaseAdmin
        .from('knowledge_sources')
        .select('title, collection_id')
        .eq('workspace_id', workspaceId)
        .in('title', allTitles as string[]);
      const collectionIds = Array.from(new Set((srcs || []).map((s) => s.collection_id).filter(Boolean)));
      const nameById = new Map<string, string>();
      if (collectionIds.length > 0) {
        const { data: cols } = await supabaseAdmin
          .from('knowledge_collections')
          .select('id, name')
          .in('id', collectionIds as string[]);
        for (const c of cols || []) nameById.set(c.id, c.name);
      }
      for (const s of srcs || []) {
        const name = s.collection_id ? nameById.get(s.collection_id) : undefined;
        if (name) collectionByTitle.set(s.title, name);
      }
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.message : String(err) }, '[publish-link] review enrichment: KB collection lookup failed');
    }
  }

  const DECISION_LABEL: Record<string, string> = {
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
    GOVERNANCE_BLOCKED: 'Rejected',
    RETURNED: 'Returned to creator',
  };

  // APPROVED/GOVERNANCE_BLOCKED can be reached either by a human review action
  // (which stamps reviewer_id + reviewed_at/reviewer_feedback via recordReviewer
  // in governanceController.ts) or by the governance agent deciding on its own
  // at submit time / async re-evaluation. In the latter case reviewer_id still
  // holds whoever was round-robin pre-assigned at intake (see submitPost) even
  // though they never reviewed anything, so it must not be shown as the reviewer.
  const AUTO_DECIDABLE_STATUSES = new Set(['APPROVED', 'GOVERNANCE_BLOCKED']);

  return enriched.map((inst) => {
    const intent = inst?.post?.id ? intentById.get(inst.post.id) : undefined;
    const hasHumanReview = !!(intent?.reviewed_at || intent?.reviewer_feedback);
    const isAgentDecision = !!intent && AUTO_DECIDABLE_STATUSES.has(intent.status) && !hasHumanReview;
    const reviewer = !isAgentDecision && intent?.reviewer_id ? userById.get(intent.reviewer_id) : undefined;
    const titles: string[] = Array.isArray(inst?.kbSourceTitles) ? inst.kbSourceTitles : [];
    const collections = Array.from(
      new Set(titles.map((t) => collectionByTitle.get(t)).filter(Boolean)),
    ) as string[];
    // kbSourceTitles is intentionally omitted from the returned object (folded
    // into kbCollection below); the binding is unused by design.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { kbSourceTitles, ...rest } = inst;
    return {
      ...rest,
      kbCollection: collections.length > 0 ? collections.join(', ') : undefined,
      reviewerName: isAgentDecision ? 'Agent' : reviewer?.name,
      reviewerRole: isAgentDecision ? 'AI Agent' : reviewer?.role,
      reviewDecision: intent?.status ? DECISION_LABEL[intent.status] : undefined,
      reviewComment: intent?.feedback || intent?.reviewer_feedback || undefined,
      reviewedAt: intent?.reviewed_at || undefined,
    };
  });
}
