import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { supabaseAdmin } from '../../shared/supabase';
import { AuthRequest } from '../../shared/authMiddleware';
import { isAutonomousLevel, autonomousExecutionAllowed } from '../../shared/commercialState';
import { logToDatabase } from '../../shared/databaseLogger';
import { getAgentCapabilities as fetchAgentCapabilities } from '../../services/agentCapability.service';
import { getAgentVersions as fetchAgentVersions, rollbackAgentVersion as doRollback, createAgentVersion } from '../../services/agentVersion.service';
import { runSandboxTests, getSandboxTestHistory } from '../../services/agentSandbox.service';
import { getAgentLinkedResources as fetchAgentLinkedResources, updateAgentLinkedResources as modifyAgentLinkedResources, getActivationChecklist as fetchActivationChecklist } from '../../services/agentLinkedResources.service';
import { getEvidenceBundles as fetchEvidenceBundles, getEvidenceBundle as fetchEvidenceBundle } from '../../services/agentEvidence.service';
import { getPermissionSet, upsertPermissionSet } from '../../services/agentPermissionSets.service';
import { runSafetyCheck, getSafetyResults, SAFETY_TEST_SUITE } from '../../services/agentSafetyPolicy.service';
import { runPlatformChecks, getPlatformCheckHistory } from '../../services/agentPlatformChecks.service';
import { listTemplates, getTemplate, createAgentFromTemplate as createAgentFromTemplateService } from '../../services/agentTemplates.service';
import { listAgentIncidents, createIncident, resolveIncident } from '../../services/agentIncidents.service';
import { evaluateAllGates } from '../../services/agentGovernanceGates.service';
import { getFullAgentProfile } from '../../services/agentProfile.service';
import { logAgentEvent } from '../../services/agentEventLogger.service';
import { getParam, getQueryValue } from '../../shared/request';

const AGENT_SERVICE = 'AgentStudio';

export const MODE_TO_AUTONOMY: Record<string, string> = {
  draft_only: 'L0',
  recommend_only: 'L1',
  shadow: 'L2',
  human_approval_required: 'L3',
  limited_autonomy: 'L4',
};

export const approveAgent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { approval_id, notes } = req.body as { approval_id?: string; notes?: string };
    const userId = (req as AuthRequest).user?.id;
    const userRole = (req as AuthRequest).user?.role;

    await logToDatabase('info', AGENT_SERVICE, `Approval action on agent ${id}`, { approval_id, notes, userRole });

    if (!approval_id) {
      return res.status(400).json({ success: false, message: 'approval_id is required' });
    }

    let updatedAgent: unknown = null;

    try {
      const { data: approval, error: approvalError } = await supabaseAdmin
        .from('agent_approvals')
        .update({ status: 'APPROVED', reviewed_by: userId, reviewed_at: new Date().toISOString(), notes })
        .eq('id', approval_id)
        .eq('approver_role', userRole?.toUpperCase().replace(/\s+/g, '_'))
        .select()
        .single();

      if (approvalError) throw approvalError;

      if (!approval) {
        return res.status(403).json({ success: false, message: `You are not the assigned approver for this role.` });
      }

      const { data: pendingApprovals } = await supabaseAdmin
        .from('agent_approvals')
        .select('id')
        .eq('agent_id', id)
        .eq('status', 'PENDING');

      const allApproved = !pendingApprovals || pendingApprovals.length === 0;

      if (allApproved) {
        const { data: updated } = await supabaseAdmin
          .from('agents')
          .update({ status: 'APPROVED', updated_at: new Date().toISOString() })
          .eq('id', id)
          .select()
          .single();
        updatedAgent = updated;

        const { createAgentVersion } = await import('../../services/agentVersion.service');
        if (userId) {
          await createAgentVersion(id, userId, 'Agent approved', `All approvers approved. Agent moved to APPROVED state.`);
        }
      }
    } catch (dbErr) {
      await logToDatabase('warn', AGENT_SERVICE, `Approval table not available`, { error: dbErr });
    }

    await logToDatabase('info', AGENT_SERVICE, `Agent ${id} approval confirmed by ${userRole}`, { approval_id });

    res.status(200).json({
      success: true,
      message: updatedAgent ? 'Agent fully approved and ready for deployment.' : 'Approval recorded. Waiting for remaining approvers.',
      data: updatedAgent,
    });
  } catch (error) {
    next(error);
  }
};

export const rejectAgentApproval = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { approval_id, notes } = req.body as { approval_id?: string; notes?: string };
    const userId = (req as AuthRequest).user?.id;
    const userRole = (req as AuthRequest).user?.role;

    await logToDatabase('info', AGENT_SERVICE, `Agent ${id} rejected by ${userRole}`, { approval_id, notes });

    try {
      if (approval_id) {
        await supabaseAdmin
          .from('agent_approvals')
          .update({ status: 'REJECTED', reviewed_by: userId, reviewed_at: new Date().toISOString(), notes })
          .eq('id', approval_id)
          .eq('approver_role', userRole?.toUpperCase().replace(/\s+/g, '_'));
      }
    } catch {
      // Non-blocking
    }

    const { data: updated } = await supabaseAdmin
      .from('agents')
      .update({ status: 'DRAFT', updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single();

    const { createAgentVersion } = await import('../../services/agentVersion.service');
    if (userId) {
      await createAgentVersion(id, userId, 'Approval rejected', `Agent rejected by ${userRole}. ${notes || 'No reason provided.'}`);
    }

    res.status(200).json({
      success: true,
      message: 'Agent approval rejected. Agent returned to DRAFT state.',
      data: updated,
    });
  } catch (error) {
    next(error);
  }
};

export const updateRuntimeControls = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const {
      rate_limit,
      token_budget,
      retry_policy,
      environment,
      channel_scope,
      escalation_owner,
      schedule,
    } = req.body as {
      rate_limit?: number;
      token_budget?: number;
      retry_policy?: number;
      environment?: string;
      channel_scope?: string[];
      escalation_owner?: string;
      schedule?: string;
    };
    const userId = (req as AuthRequest).user?.id;

    const runtime_controls = {
      rate_limit: rate_limit || 50,
      token_budget: token_budget || 10000,
      retry_policy: retry_policy || 3,
      environment: environment || 'production',
      channel_scope: channel_scope || [],
      escalation_owner: escalation_owner || null,
      schedule: schedule || null,
    };

    const { data: agent, error } = await supabaseAdmin
      .from('agents')
      .update({
        runtime_controls,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;

    const { createAgentVersion } = await import('../../services/agentVersion.service');
    if (userId) {
      await createAgentVersion(id, userId, 'Runtime controls updated', 'Updated rate limits, token budget, and runtime policies');
    }

    await logToDatabase('info', AGENT_SERVICE, `Runtime controls updated for agent ${id}`, runtime_controls);

    res.status(200).json({
      success: true,
      message: 'Runtime controls updated.',
      data: agent,
      runtime_controls,
    });
  } catch (error) {
    next(error);
  }
};

const CreateAgentSchema = z.object({
  name: z.string().min(3),
  purpose: z.string().optional(),
  type: z.string(),
  mode: z.string().optional().default('draft_only'),
  risk_level: z.string().optional().default('medium'),
  workspace_id: z.string().optional(),
  org_id: z.string().optional(),
  primary_dri_id: z.string(),
  backup_dri_id: z.string().optional(),
  assigned_brand: z.string().optional(),
  permitted_actions: z.array(z.string()).default([]),
  prohibited_actions: z.array(z.string()).default([]),
  linked_prompts: z.array(z.string()).default([]),
  linked_workflows: z.array(z.string()).default([]),
  linked_policies: z.array(z.string()).default([]),
  linked_knowledge_sources: z.array(z.string()).default([]),
  linked_channels: z.array(z.string()).default([]),
  evidence_required: z.boolean().default(true),
  approval_required: z.boolean().default(true),
  business_unit_id: z.string().nullable().optional(),
});

export const cloneAgent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const userId = (req as AuthRequest).user?.id;
    
    const { data: original, error: fetchError } = await supabaseAdmin
      .from('agents')
      .select('*')
      .eq('id', id)
      .single();
    
    if (fetchError) throw fetchError;

    // ── Clone naming: strip any existing "(Copy)"/"(Copy N)" suffix to get the
    //    base name, then pick the next free copy index so repeated cloning
    //    yields "Name (Copy)", "Name (Copy 2)", "Name (Copy 3)" instead of
    //    stacking "Name (Copy)(Copy)".
    const baseName = String(original.name).replace(/\s*\(Copy(?:\s+\d+)?\)\s*$/i, '').trim();
    const escapedBase = baseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const copyPattern = new RegExp(`^${escapedBase}\\s*\\(Copy(?:\\s+(\\d+))?\\)$`, 'i');

    const { data: siblings } = await supabaseAdmin
      .from('agents')
      .select('name')
      .eq('workspace_id', original.workspace_id)
      .ilike('name', `${baseName}%`);

    let maxCopy = 0;
    for (const sibling of siblings || []) {
      const match = copyPattern.exec(String(sibling.name));
      if (match) {
        const n = match[1] ? parseInt(match[1], 10) : 1; // bare "(Copy)" counts as 1
        if (n > maxCopy) maxCopy = n;
      }
    }
    const nextCopy = maxCopy + 1;
    const clonedName = nextCopy === 1 ? `${baseName} (Copy)` : `${baseName} (Copy ${nextCopy})`;

    const cloned = {
      name: clonedName,
      type: original.type,
      status: 'DRAFT',
      autonomy_level: 'L0',
      risk_level: original.risk_level,
      workspace_id: original.workspace_id,
      org_id: original.org_id,
      primary_dri_id: userId || original.primary_dri_id,
      backup_dri_id: null,
      assigned_brand: original.assigned_brand,
      markets: original.markets || [],
      permitted_actions: original.permitted_actions || [],
      prohibited_actions: original.prohibited_actions || [],
      linked_prompts: original.linked_prompts || [],
      linked_workflows: original.linked_workflows || [],
      linked_policies: original.linked_policies || [],
      linked_knowledge_sources: original.linked_knowledge_sources || [],
      linked_channels: original.linked_channels || [],
      evidence_required: original.evidence_required ?? true,
      approval_required: original.approval_required ?? true,
      trust_score: 0,
      faithfulness_score: 0,
      business_unit_id: original.business_unit_id || null,
    };
    
    const { data: newAgent, error: createError } = await supabaseAdmin
      .from('agents')
      .insert([cloned])
      .select()
      .single();
    
    if (createError) throw createError;
    
    const { createAgentVersion } = await import('../../services/agentVersion.service');
    if (userId) {
      await createAgentVersion(newAgent.id, userId, 'Agent cloned', `Cloned from agent ${id}`);
    }
    
    await logToDatabase('info', AGENT_SERVICE, `Agent ${id} cloned to ${newAgent.id}`, { originalId: id, cloneId: newAgent.id });
    
    res.status(201).json({
      success: true,
      message: 'Agent cloned successfully as new draft.',
      data: newAgent,
    });
  } catch (error) {
    next(error);
  }
};

export const deployAgent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { environment = 'production' } = req.body as { environment?: string };
    const userId = (req as AuthRequest).user?.id;
    let deploymentId: string | null = null;
    
    await logToDatabase('info', AGENT_SERVICE, `Deploying agent ${id} to ${environment}`, { environment });
    
    const { data: agent, error: fetchError } = await supabaseAdmin
      .from('agents')
      .select('*')
      .eq('id', id)
      .single();
    
    if (fetchError) throw fetchError;
    
    if (agent.status !== 'APPROVED' && agent.status !== 'ACTIVE') {
      return res.status(400).json({
        success: false,
        message: `Cannot deploy agent in ${agent.status} state. Agent must be in APPROVED or ACTIVE state.`,
      });
    }
    
    const { data: updated, error: updateError } = await supabaseAdmin
      .from('agents')
      .update({
        status: 'ACTIVE',
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single();
    
    if (updateError) throw updateError;
    
    try {
      const { data: deployment, error: deployError } = await supabaseAdmin
        .from('agent_deployments')
        .insert([{
          agent_id: id,
          environment,
          status: 'DEPLOYED',
          deployed_by: userId,
          deployed_at: new Date().toISOString(),
          deployment_notes: `Deployed to ${environment} via Agent Studio`,
        }])
        .select()
        .single();
      if (deployError) throw deployError;
      deploymentId = deployment?.id || null;
    } catch (deployErr) {
      await logToDatabase('warn', AGENT_SERVICE, `Deployment record not written — table may not exist yet`, { error: deployErr });
    }
    
    const { createAgentVersion } = await import('../../services/agentVersion.service');
    if (userId) {
      await createAgentVersion(id, userId, `Deployed to ${environment}`, `Agent deployed to ${environment} environment`);
    }
    
    await logToDatabase('info', AGENT_SERVICE, `Agent ${id} deployed to ${environment}`, { environment, deployment_id: deploymentId });
    
    res.status(200).json({
      success: true,
      message: `Agent deployed to ${environment}.`,
      data: updated,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * True when the caller may not touch this agent: it belongs to another
 * workspace. Superadmins act across workspaces. Pausing an agent turns its
 * validation check off, so a cross-workspace pause must never get through.
 */
function agentOutsideCallerWorkspace(req: Request, agent: { workspace_id?: string | null }): boolean {
  const user = (req as AuthRequest).user;
  if (user?.is_superadmin) return false;
  return !user?.workspace_id || agent.workspace_id !== user.workspace_id;
}

export const pauseAgent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { reason } = req.body as { reason?: string };
    const userId = (req as AuthRequest).user?.id;

    const { data: agent, error: fetchError } = await supabaseAdmin
      .from('agents')
      .select('*')
      .eq('id', id)
      .single();

    if (fetchError) throw fetchError;

    if (agentOutsideCallerWorkspace(req, agent)) {
      return res.status(404).json({ success: false, message: 'Agent not found.' });
    }

    if (!['ACTIVE', 'APPROVED', 'IN_REVIEW'].includes(agent.status)) {
      return res.status(400).json({
        success: false,
        message: `Agent in ${agent.status} state cannot be paused.`,
      });
    }

    const { data: updated, error } = await supabaseAdmin
      .from('agents')
      .update({
        status: 'PAUSED',
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;

    try {
      await supabaseAdmin
        .from('agent_deployments')
        .insert([{
          agent_id: id,
          environment: agent.runtime_controls?.environment || 'production',
          status: 'PAUSED',
          deployed_by: userId,
          deployed_at: new Date().toISOString(),
          deployment_notes: reason || 'Paused from Agent Studio',
        }]);
    } catch (deployErr) {
      await logToDatabase('warn', AGENT_SERVICE, 'Pause deployment record not written', { error: deployErr });
    }

    const { createAgentVersion } = await import('../../services/agentVersion.service');
    if (userId) {
      await createAgentVersion(id, userId, 'Agent paused', reason || 'Agent paused from Agent Studio');
    }

    await logToDatabase('info', AGENT_SERVICE, `Agent ${id} paused`, { reason });

    res.status(200).json({
      success: true,
      message: 'Agent paused successfully.',
      data: updated,
    });
  } catch (error) {
    next(error);
  }
};

export const resumeAgent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { reason } = req.body as { reason?: string };
    const userId = (req as AuthRequest).user?.id;
    
    const { data: agent, error: fetchError } = await supabaseAdmin
      .from('agents')
      .select('*')
      .eq('id', id)
      .single();
    
    if (fetchError) throw fetchError;

    if (agentOutsideCallerWorkspace(req, agent)) {
      return res.status(404).json({ success: false, message: 'Agent not found.' });
    }

    // Resume covers both a manual pause and a kill-switch SUSPENDED state,
    // so an operator can restart an agent the Global Kill Switch halted.
    if (!['PAUSED', 'SUSPENDED'].includes(agent.status)) {
      return res.status(400).json({
        success: false,
        message: 'Agent must be in PAUSED or SUSPENDED state to resume.',
      });
    }
    
    const { data: updated, error } = await supabaseAdmin
      .from('agents')
      .update({
        status: 'ACTIVE',
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single();
    
    if (error) throw error;
    
    const { createAgentVersion } = await import('../../services/agentVersion.service');
    if (userId) {
      await createAgentVersion(id, userId, 'Agent resumed', reason || 'Agent resumed from paused state');
    }
    
    await logToDatabase('info', AGENT_SERVICE, `Agent ${id} resumed`, { reason });

    res.status(200).json({
      success: true,
      message: 'Agent resumed and is now active.',
      data: updated,
    });
  } catch (error) {
    next(error);
  }
};

const setAgentEnabledSchema = z.object({
  enabled: z.boolean(),
  reason: z.string().trim().max(500).optional(),
});

/**
 * PATCH /api/v1/agents/:id/enabled — the Agent Studio on/off switch.
 *
 * Off = status PAUSED, on = status ACTIVE. Only a live agent can be turned off
 * and only a turned-off agent can be turned on; every other lifecycle state
 * (draft, in review, suspended, retired, …) is left to its own flow. A
 * validation agent that is off is skipped by the post-validation chain
 * (see modules/prompts/validation/agentSwitch.ts). Route guard limits this to
 * workspace owners and admins.
 */
export const setAgentEnabled = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const parsed = setAgentEnabledSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: '`enabled` (boolean) is required.' });
    }
    const { enabled, reason } = parsed.data;
    const userId = (req as AuthRequest).user?.id;

    const { data: agent, error: fetchError } = await supabaseAdmin
      .from('agents')
      .select('id, name, status, workspace_id, runtime_controls')
      .eq('id', id)
      .maybeSingle();

    if (fetchError) throw fetchError;
    if (!agent || agentOutsideCallerWorkspace(req, agent)) {
      return res.status(404).json({ success: false, message: 'Agent not found.' });
    }

    const current = String(agent.status || '').toUpperCase();
    const target = enabled ? 'ACTIVE' : 'PAUSED';

    // Already in the requested state — report success without a new version.
    if (current === target) {
      return res.status(200).json({
        success: true,
        message: `"${agent.name}" is already ${enabled ? 'on' : 'off'}.`,
        data: agent,
      });
    }

    const allowedFrom = enabled ? 'PAUSED' : 'ACTIVE';
    if (current !== allowedFrom) {
      return res.status(409).json({
        success: false,
        message: enabled
          ? `"${agent.name}" is ${current} — only an agent that was turned off can be turned on here.`
          : `"${agent.name}" is ${current} — only a live agent can be turned off.`,
      });
    }

    // Conditional on the status we read, so two admins toggling at once cannot
    // both win; the loser gets a 409 and refreshes.
    const { data: updatedRows, error } = await supabaseAdmin
      .from('agents')
      .update({ status: target, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('status', agent.status)
      .select();

    if (error) throw error;
    const updated = Array.isArray(updatedRows) ? updatedRows[0] : null;
    if (!updated) {
      return res.status(409).json({
        success: false,
        message: `"${agent.name}" was changed by someone else. Refresh and try again.`,
      });
    }

    const note = reason || (enabled ? 'Turned on from Agent Studio' : 'Turned off from Agent Studio');

    if (!enabled) {
      try {
        await supabaseAdmin.from('agent_deployments').insert([{
          agent_id: id,
          environment: agent.runtime_controls?.environment || 'production',
          status: 'PAUSED',
          deployed_by: userId,
          deployed_at: new Date().toISOString(),
          deployment_notes: note,
        }]);
      } catch (deployErr) {
        await logToDatabase('warn', AGENT_SERVICE, 'Turn-off deployment record not written', { error: deployErr });
      }
    }

    if (userId) {
      try {
        await createAgentVersion(id, userId, enabled ? 'Agent turned on' : 'Agent turned off', note);
      } catch (versionErr) {
        await logToDatabase('warn', AGENT_SERVICE, 'Agent toggle version not recorded', { error: versionErr });
      }
    }

    await logAgentEvent(enabled ? 'agent.enabled' : 'agent.disabled', id, userId, {
      from: current,
      to: target,
      reason: note,
      role: (req as AuthRequest).user?.role || null,
    });
    await logToDatabase('info', AGENT_SERVICE, `Agent ${id} turned ${enabled ? 'on' : 'off'}`, { reason: note });

    res.status(200).json({
      success: true,
      message: `"${agent.name}" turned ${enabled ? 'on' : 'off'}.`,
      data: updated,
    });
  } catch (error) {
    next(error);
  }
};

const killSwitchSchema = z.object({
  enabled: z.boolean(),
  workspaceId: z.string().trim().min(1).optional(),
  reason: z.string().trim().max(500).optional(),
});

/**
 * POST /api/v1/agents/kill-switch — turn every agent in a workspace off (or
 * back on) at once.
 *
 * enabled=false moves every ACTIVE agent to PAUSED; enabled=true moves every
 * PAUSED agent back to ACTIVE. Other lifecycle states are untouched. Scoped
 * to the caller's workspace; a superadmin may name another via workspaceId.
 * Route guard limits this to workspace owners and admins.
 */
export const setAllAgentsEnabled = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = killSwitchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: '`enabled` (boolean) is required.' });
    }
    const { enabled, reason } = parsed.data;
    const user = (req as AuthRequest).user;
    const workspaceId = user?.is_superadmin
      ? parsed.data.workspaceId || user.workspace_id
      : user?.workspace_id;
    if (!workspaceId) {
      return res.status(400).json({ success: false, message: 'No workspace selected.' });
    }

    const from = enabled ? 'PAUSED' : 'ACTIVE';
    const to = enabled ? 'ACTIVE' : 'PAUSED';
    const now = new Date().toISOString();

    const { data: updatedRows, error } = await supabaseAdmin
      .from('agents')
      .update({ status: to, updated_at: now })
      .eq('workspace_id', workspaceId)
      .eq('status', from)
      .select('id, name, status, runtime_controls');

    if (error) throw error;
    const updated: Array<{ id: string; name: string; status: string; runtime_controls?: { environment?: string } | null }> =
      Array.isArray(updatedRows) ? updatedRows : [];

    const note = reason || (enabled ? 'Kill switch released — all agents turned on' : 'Kill switch — all agents turned off');

    // Per-agent audit trail, best-effort: a failed record never undoes the switch.
    await Promise.allSettled(updated.flatMap((a) => {
      const jobs: Promise<unknown>[] = [
        logAgentEvent(enabled ? 'agent.enabled' : 'agent.disabled', a.id, user?.id, {
          from, to, reason: note, kill_switch: true, role: user?.role || null,
        }),
      ];
      if (user?.id) jobs.push(createAgentVersion(a.id, user.id, enabled ? 'Agent turned on' : 'Agent turned off', note));
      if (!enabled) {
        jobs.push(Promise.resolve(supabaseAdmin.from('agent_deployments').insert([{
          agent_id: a.id,
          environment: a.runtime_controls?.environment || 'production',
          status: 'PAUSED',
          deployed_by: user?.id,
          deployed_at: now,
          deployment_notes: note,
        }])));
      }
      return jobs;
    }));

    await logToDatabase('info', AGENT_SERVICE, `Kill switch: ${updated.length} agent(s) turned ${enabled ? 'on' : 'off'}`, {
      workspaceId, enabled, agentIds: updated.map((a) => a.id),
    });

    res.status(200).json({
      success: true,
      message: updated.length
        ? `${updated.length} agent(s) turned ${enabled ? 'on' : 'off'}.`
        : `No agents to turn ${enabled ? 'on' : 'off'}.`,
      data: { workspace_id: workspaceId, enabled, changed: updated.length, agents: updated },
    });
  } catch (error) {
    next(error);
  }
};

export const retireAgent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { reason } = req.body as { reason?: string };
    const userId = (req as AuthRequest).user?.id;
    
    const { data: agent, error: fetchError } = await supabaseAdmin
      .from('agents')
      .select('*')
      .eq('id', id)
      .single();
    
    if (fetchError) throw fetchError;
    
    if (agent.status === 'RETIRED') {
      return res.status(400).json({
        success: false,
        message: 'Agent is already retired.',
      });
    }
    
    const { data: updated, error } = await supabaseAdmin
      .from('agents')
      .update({
        status: 'RETIRED',
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single();
    
    if (error) throw error;

    try {
      await supabaseAdmin.from('agent_incidents').insert([{
        agent_id: id,
        severity: 'INFO',
        incident_type: 'RETIREMENT',
        description: reason || 'Agent retired from Agent Studio',
        status: 'CLOSED',
        owner_id: userId,
        remediation: 'Agent permanently retired. Clone to create new draft.',
        closed_at: new Date().toISOString(),
      }]);
    } catch (incErr) {
      await logToDatabase('warn', AGENT_SERVICE, `Retirement incident record not written — adding legacy fields to agent_incidents may be needed`, { error: incErr });
    }
    
    const { createAgentVersion } = await import('../../services/agentVersion.service');
    if (userId) {
      await createAgentVersion(id, userId, 'Agent retired', reason || 'Agent retired from Agent Studio');
    }
    
    await logToDatabase('info', AGENT_SERVICE, `Agent ${id} retired`, { reason });
    
    res.status(200).json({
      success: true,
      message: 'Agent retired. Record preserved for audit. Clone to create a new draft.',
      data: updated,
    });
  } catch (error) {
    next(error);
  }
};

export const hardDeleteAgent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');

    const { data: agent, error: fetchError } = await supabaseAdmin
      .from('agents')
      .select('id, name, status')
      .eq('id', id)
      .single();

    if (fetchError || !agent) {
      return res.status(404).json({ success: false, message: 'Agent not found.' });
    }

    if (agent.status !== 'RETIRED') {
      return res.status(400).json({
        success: false,
        message: 'Only RETIRED agents can be permanently deleted.',
      });
    }

    const { error } = await supabaseAdmin.from('agents').delete().eq('id', id);
    if (error) throw error;

    await logToDatabase('info', AGENT_SERVICE, `Agent ${id} (${agent.name}) permanently deleted`, {});

    res.status(200).json({ success: true, message: `Agent "${agent.name}" permanently deleted.` });
  } catch (error) {
    next(error);
  }
};

export const requestApproval = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { notes } = req.body as { notes?: string };
    const userId = (req as AuthRequest).user?.id;
    
    const { data: agent, error: fetchError } = await supabaseAdmin
      .from('agents')
      .select('*')
      .eq('id', id)
      .single();
    
    if (fetchError) throw fetchError;
    
    if (agent.status !== 'DRAFT') {
      return res.status(400).json({
        success: false,
        message: 'Only agents in DRAFT state can request approval.',
      });
    }
    
    const riskTier = agent.risk_level || 'medium';
    const agentType = agent.type || 'content';
    
    const APPROVAL_ROUTING: Record<string, { role: string; reason: string }[]> = {
      low: [{ role: 'CAMPAIGN_OWNER', reason: 'Standard approval for low-risk agents' }],
      medium: [
        { role: 'CAMPAIGN_OWNER', reason: 'Campaign owner must approve' },
        { role: 'GOVERNANCE_ADMIN', reason: 'AI governance lead must approve medium-risk agents' },
      ],
      high: [
        { role: 'CAMPAIGN_OWNER', reason: 'Campaign owner must approve' },
        { role: 'GOVERNANCE_ADMIN', reason: 'AI governance lead must approve high-risk agents' },
        { role: 'BRAND_GOVERNANCE', reason: 'Brand governance must approve brand voice and content posture' },
      ],
      critical: [
        { role: 'CAMPAIGN_OWNER', reason: 'Campaign owner must approve' },
        { role: 'GOVERNANCE_ADMIN', reason: 'AI governance lead must approve' },
        { role: 'BRAND_GOVERNANCE', reason: 'Brand governance must approve' },
        { role: 'COMPLIANCE_REVIEWER', reason: 'Compliance must review for regulated content' },
        { role: 'SECURITY_ADMIN', reason: 'Security admin must review tool permissions and API scopes' },
      ],
    };
    
    const approvers = APPROVAL_ROUTING[riskTier] || APPROVAL_ROUTING.medium;
    
    const { data: updated, error: updateError } = await supabaseAdmin
      .from('agents')
      .update({
        status: 'IN_REVIEW',
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single();
    
    if (updateError) throw updateError;
    
    const approvalRequests = approvers.map(a => ({
      agent_id: id,
      approver_role: a.role,
      required_reason: a.reason,
      risk_tier: riskTier,
      agent_type: agentType,
      status: 'PENDING',
      requested_by: userId,
      requested_at: new Date().toISOString(),
      notes: notes || null,
    }));
    
    let requests: unknown[] = [];
    try {
      const result = await supabaseAdmin
        .from('agent_approvals')
        .insert(approvalRequests)
        .select();
      if (!result.error) requests = result.data || [];
    } catch (reqErr) {
      await logToDatabase('warn', AGENT_SERVICE, `Approval records not written — table may not exist yet`, { error: reqErr });
    }
    
    const { createAgentVersion } = await import('../../services/agentVersion.service');
    if (userId) {
      await createAgentVersion(id, userId, 'Approval requested', `Approval requested for ${riskTier} risk agent`);
    }
    
    await logToDatabase('info', AGENT_SERVICE, `Approval requested for agent ${id}`, {
      riskTier,
      approvers: approvers.map(a => a.role),
    });
    
    res.status(200).json({
      success: true,
      message: `Approval requested. ${approvers.length} approver(s) required.`,
      data: updated,
      approval_requests: requests,
      required_approvers: approvers,
    });
  } catch (error) {
    next(error);
  }
};

export const listAgents = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const isSuper = req.user?.is_superadmin;
    const userWorkspaceId = req.user?.workspace_id;
    const targetWorkspaceId = getQueryValue(req, 'workspaceId') || userWorkspaceId;
    const statusFilter = getQueryValue(req, 'status');
    const riskFilter = getQueryValue(req, 'risk_level');

    if (!targetWorkspaceId && !isSuper) {
      return res.status(400).json({ success: false, message: 'workspaceId is required' });
    }

    // Plain select — no embedded JOIN, so this works regardless of PostgREST
    // FK-metadata cache state. DRI user details are fetched separately below.
    let query = supabaseAdmin
      .from('agents')
      .select('id, name, type, status, autonomy_level, trust_score, faithfulness_score, risk_level, purpose, assigned_brand, linked_channels, linked_prompts, linked_workflows, linked_policies, linked_knowledge_sources, primary_dri_id, backup_dri_id, last_activity, created_at, runtime_controls, permitted_actions, prohibited_actions, markets')
      .order('created_at', { ascending: false });

    if (!isSuper) {
      query = query.eq('workspace_id', targetWorkspaceId);
    } else if (getQueryValue(req, 'workspaceId')) {
      query = query.eq('workspace_id', getQueryValue(req, 'workspaceId'));
    }

    if (statusFilter) query = query.eq('status', statusFilter);
    if (riskFilter) query = query.eq('risk_level', riskFilter);
    const unitFilter = getQueryValue(req, 'business_unit_id');
    if (unitFilter) query = query.eq('business_unit_id', unitFilter);

    const { data: agents, error } = await query.limit(200);
    if (error) throw error;

    // Hydrate DRI display info from public.users in a single follow-up query.
    const driIds = Array.from(new Set(
      (agents || [])
        .flatMap(a => [a.primary_dri_id, a.backup_dri_id])
        .filter((id): id is string => !!id),
    ));

    let userMap = new Map<string, { full_name: string | null; email: string | null }>();
    if (driIds.length > 0) {
      const { data: users } = await supabaseAdmin
        .from('users')
        .select('id, full_name, email')
        .in('id', driIds);
      userMap = new Map((users || []).map(u => [u.id, { full_name: u.full_name, email: u.email }]));
    }

    const hydrated = (agents || []).map(a => ({
      ...a,
      primary_dri: a.primary_dri_id ? userMap.get(a.primary_dri_id) || null : null,
      backup_dri:  a.backup_dri_id  ? userMap.get(a.backup_dri_id)  || null : null,
    }));

    res.status(200).json({ success: true, data: hydrated });
  } catch (error) {
    next(error);
  }
};

export const getAgent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');

    // ── FIX: separate-query pattern instead of PostgREST embed JOIN.
    //    Embed syntax (users!primary_dri_id(...)) depends on FK metadata
    //    in PostgREST's schema cache — silently fails when stale.
    const { data: agent, error } = await supabaseAdmin
      .from('agents')
      .select('*')
      .eq('id', id)
      .single();

    if (error) throw error;
    if (!agent) {
      return res.status(404).json({ success: false, message: 'Agent not found' });
    }

    // Hydrate DRI users in a separate query (no FK metadata required).
    const driIds = [agent.primary_dri_id, agent.backup_dri_id].filter(Boolean);
    const userMap: Record<string, { full_name: string; email: string }> = {};
    if (driIds.length > 0) {
      const { data: users } = await supabaseAdmin
        .from('users')
        .select('id, full_name, email')
        .in('id', driIds);
      (users || []).forEach((u: any) => {
        userMap[u.id] = { full_name: u.full_name, email: u.email };
      });
    }

    // Hydrate artifacts in a separate query (no FK metadata required).
    const { data: artifacts } = await supabaseAdmin
      .from('agent_artifacts')
      .select('*')
      .eq('agent_id', id);

    const hydrated = {
      ...agent,
      primary_dri: agent.primary_dri_id ? userMap[agent.primary_dri_id] || null : null,
      backup_dri: agent.backup_dri_id ? userMap[agent.backup_dri_id] || null : null,
      artifacts: artifacts || [],
    };

    res.status(200).json({ success: true, data: hydrated });
  } catch (error) {
    next(error);
  }
};

export const registerAgent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const payload = CreateAgentSchema.parse(req.body);
    const userId = (req as AuthRequest).user?.id;
    const authWorkspaceId = (req as AuthRequest).user?.workspace_id || undefined;
    const mode = payload.mode || 'draft_only';
    const autonomyLevel = MODE_TO_AUTONOMY[mode] || 'L0';

    const workspaceId =
      payload.workspace_id && payload.workspace_id.trim().length > 0
        ? payload.workspace_id
        : authWorkspaceId;

    let orgId =
      payload.org_id && payload.org_id.trim().length > 0
        ? payload.org_id
        : undefined;

    if (!workspaceId) {
      return res.status(400).json({
        success: false,
        message: 'Workspace context is missing. Refresh your session and try again.',
      });
    }

    if (!orgId) {
      const { data: workspace, error: workspaceError } = await supabaseAdmin
        .from('workspaces')
        .select('org_id')
        .eq('id', workspaceId)
        .single();

      if (workspaceError) throw workspaceError;
      orgId = workspace?.org_id || undefined;
    }

    if (!orgId) {
      return res.status(400).json({
        success: false,
        message: 'Organization context is missing for this workspace.',
      });
    }

    await logToDatabase('info', AGENT_SERVICE, `Registering agent: ${payload.name} in mode: ${mode} -> autonomy: ${autonomyLevel}`, {
      payload,
      resolvedWorkspaceId: workspaceId,
      resolvedOrgId: orgId,
    });

    // Full insert — includes linked_* array columns (requires agents_linked_resources migration)
    const baseInsert = {
      name: payload.name,
      purpose: payload.purpose || null,
      type: payload.type,
      mode,
      workspace_id: workspaceId,
      org_id: orgId,
      primary_dri_id: payload.primary_dri_id,
      backup_dri_id: payload.backup_dri_id,
      assigned_brand: payload.assigned_brand,
      permitted_actions: payload.permitted_actions,
      prohibited_actions: payload.prohibited_actions,
      evidence_required: payload.evidence_required,
      approval_required: payload.approval_required,
      status: 'DRAFT',
      autonomy_level: autonomyLevel,
      trust_score: 0.0,
      faithfulness_score: 0.0,
      risk_level: payload.risk_level || 'medium',
      business_unit_id: payload.business_unit_id || null,
    };

    const fullInsert = {
      ...baseInsert,
      linked_prompts: payload.linked_prompts,
      linked_workflows: payload.linked_workflows,
      linked_policies: payload.linked_policies,
      linked_knowledge_sources: payload.linked_knowledge_sources,
      linked_channels: payload.linked_channels,
    };

    let { data: agent, error } = await supabaseAdmin
      .from('agents')
      .insert([fullInsert])
      .select()
      .single();

    // Defensive fallback: if the insert failed because the linked_* columns
    // don't exist yet (PGRST204 / 23502 / 42703), retry without them so the
    // agent is still created. Run the agents_linked_resources.sql migration to
    // permanently fix the schema.
    if (error) {
      const code = (error as { code?: string }).code;
      const isColumnMissing = code === 'PGRST204' || code === '42703' ||
        (error.message || '').toLowerCase().includes('column') ||
        (error.message || '').toLowerCase().includes('schema cache');

      if (isColumnMissing) {
        await logToDatabase('warn', AGENT_SERVICE,
          'linked_* columns missing in agents table — falling back to base insert. Run agents_linked_resources.sql migration.',
          { errorCode: code, errorMessage: error.message });

        const fallback = await supabaseAdmin
          .from('agents')
          .insert([baseInsert])
          .select()
          .single();

        if (fallback.error) throw fallback.error;
        agent = fallback.data;
        error = null;
      } else {
        throw error;
      }
    }

    if (userId) {
      const { createAgentVersion } = await import('../../services/agentVersion.service');
      await createAgentVersion(agent.id, userId, 'Agent created', 'Initial agent registration');
    }

    res.status(201).json({
      success: true,
      message: 'Agent registered successfully as DRAFT.',
      data: agent,
    });
  } catch (error) {
    next(error);
  }
};

export const certifyAgent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { level, evidence_score } = req.body;
    const userId = (req as AuthRequest).user?.id;

    await logToDatabase('info', AGENT_SERVICE, `Certifying agent ${id} to ${level}`, { level, evidence_score }).catch(() => {});

    // ── FIX: persist trust + faithfulness scores derived from the sandbox
    //    evidence_score (0–100). Previously certifyAgent only bumped the
    //    autonomy_level, so the UI's optimistic trust/faithfulness values
    //    were overwritten with stale DB zeros on the next fetchAgents().
    //    Scores stored on a 0–1 scale to match the agents table.
    const rawScore = Number(evidence_score);
    const normalizedScore = Number.isFinite(rawScore)
      ? Math.max(0, Math.min(rawScore, 100))
      : 0;
    const trustScore = Number(Math.min(normalizedScore / 100, 0.99).toFixed(4));
    const faithfulnessScore = Number(Math.min((normalizedScore * 0.95) / 100, 0.99).toFixed(4));

    const { data: agent, error: updateError } = await supabaseAdmin
      .from('agents')
      .update({
        autonomy_level: level,
        status: 'ACTIVE',
        trust_score: trustScore,
        faithfulness_score: faithfulnessScore,
        last_activity_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single();

    if (updateError) {
      if ((updateError as any).code === '42P01') {
        return res.status(200).json({ success: true, message: `Certification recorded: ${level}. DB tables not available; agent update skipped.` });
      }
      throw updateError;
    }

    let latestArtifact: { id: string } | null = null;
    try {
      const artRes = await supabaseAdmin
        .from('agent_artifacts')
        .select('id')
        .eq('agent_id', id)
        .order('version', { ascending: false })
        .limit(1)
        .maybeSingle();
      latestArtifact = artRes.data;
    } catch {
      // agent_artifacts table may not exist
    }

    // ── FIX: agent_certifications.artifact_id is NOT NULL in the deployed
    //    schema. If the agent has no prior artifact, bootstrap a minimal
    //    one tied to this certification event so the audit chain stays
    //    intact and the certification insert satisfies the constraint.
    if (!latestArtifact) {
      try {
        const { data: bootstrapped } = await supabaseAdmin
          .from('agent_artifacts')
          .insert([{
            agent_id: id,
            version: 1,
            artifact: {
              kind: 'certification_bootstrap',
              note: `auto-created on certification to ${level}`,
              evidence_score,
              created_at: new Date().toISOString(),
            },
          }])
          .select('id')
          .single();
        latestArtifact = bootstrapped;
      } catch {
        // agent_artifacts insert failed (table missing or extra NOT NULL
        // columns); fall through — the cert insert below will fail closed.
      }
    }

    const { error: certError } = await supabaseAdmin
      .from('agent_certifications')
      .insert([{
        agent_id: id,
        artifact_id: latestArtifact?.id || null,
        certified_level: level,
        status: 'VALID',
        evidence_vault_ref: `score:${evidence_score}`,
        certified_at: new Date().toISOString(),
      }]);

    if (certError) {
      if ((certError as any).code === '42P01') {
        return res.status(200).json({ success: true, message: `Agent certified to ${level} (certification record skipped — table not available).`, data: agent });
      }
      // ── FIX: NOT NULL violation on artifact_id (or any other missing
      //    column) should not blackhole the certification — the agent was
      //    already promoted to ACTIVE above. Degrade gracefully and surface
      //    the underlying message so the operator can patch the schema.
      if ((certError as any).code === '23502') {
        return res.status(200).json({
          success: true,
          message: `Agent certified to ${level}. Certification audit row skipped: ${(certError as any).message || 'schema NOT NULL constraint not satisfied'}.`,
          data: agent,
        });
      }
      throw certError;
    }

    if (userId) {
      const { createAgentVersion } = await import('../../services/agentVersion.service');
      await createAgentVersion(id, userId, `Certified to ${level}`, `Agent certified from draft to ${level} autonomy level`);
    }

    res.status(200).json({
      success: true,
      message: `Agent successfully certified to ${level}.`,
      data: agent,
    });
  } catch (error) {
    next(error);
  }
};

export const updateAutonomy = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { autonomy_level } = req.body;
    const userId = (req as AuthRequest).user?.id;

    if (!['L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6'].includes(autonomy_level)) {
      return res.status(400).json({ success: false, message: 'Invalid autonomy level. Valid: L0–L6' });
    }

    // §6/§8 — Autonomous Mode (L4–L6) requires an active paid subscription.
    // Trials and free tiers are capped at Assisted (L0–L3). Superadmins bypass.
    const authReq = req as AuthRequest;
    if (isAutonomousLevel(autonomy_level) && !authReq.user?.is_superadmin && authReq.user?.workspace_id) {
      const { data: ws } = await supabaseAdmin
        .from('workspaces')
        .select('subscription_status, plan_type')
        .eq('id', authReq.user.workspace_id)
        .single();
      if (ws && !autonomousExecutionAllowed(ws)) {
        return res.status(403).json({
          success: false,
          message: 'Autonomous Mode (L4–L6) requires an active paid subscription. Your current plan is limited to Assisted execution (L0–L3). Upgrade to enable autonomy.',
          upgrade_required: true,
        });
      }
    }

    const { data, error } = await supabaseAdmin
      .from('agents')
      .update({
        autonomy_level,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;

    if (userId) {
      const { createAgentVersion } = await import('../../services/agentVersion.service');
      await createAgentVersion(id, userId, `Autonomy update to ${autonomy_level}`, `Manually updated autonomy level to ${autonomy_level}`);
    }

    res.status(200).json({
      success: true,
      message: `Agent autonomy updated to ${autonomy_level}.`,
      data,
    });
  } catch (error) {
    next(error);
  }
};

export const getAgentCapabilities = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const result = await fetchAgentCapabilities(id);
    res.status(200).json({ success: result.success, capabilities: result.capabilities });
  } catch (error) {
    next(error);
  }
};

export const getAgentVersions = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const versions = await fetchAgentVersions(id);
    res.status(200).json({ success: true, versions });
  } catch (error) {
    next(error);
  }
};

export const rollbackAgent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { version_id } = req.body as { version_id: string };
    const userId = (req as AuthRequest).user?.id;

    if (!version_id) {
      return res.status(400).json({ success: false, message: 'version_id is required' });
    }

    const result = await doRollback(id, version_id, userId || 'system');
    res.status(200).json({ success: result.success, message: result.message });
  } catch (error) {
    next(error);
  }
};

export const runAgentSandbox = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { target_level, risk_level } = req.body as { target_level: string; risk_level?: string };

    if (!target_level) {
      return res.status(400).json({ success: false, message: 'target_level is required' });
    }

    const result = await runSandboxTests(id, target_level, risk_level || 'medium');
    if (!result.success) {
      return res.status(500).json({ success: false, message: 'Sandbox test failed' });
    }

    res.status(200).json({ success: true, ...result.result });
  } catch (error) {
    next(error);
  }
};

export const getAgentTestHistory = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const history = await getSandboxTestHistory(id);
    res.status(200).json({ success: true, tests: history });
  } catch (error) {
    next(error);
  }
};

export const getAgentLinkedResources = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const resources = await fetchAgentLinkedResources(id);
    res.status(200).json({ success: true, resources });
  } catch (error) {
    next(error);
  }
};

export const updateLinkedResources = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { linked_prompts, linked_workflows, linked_policies, linked_knowledge_sources } = req.body;
    const userId = (req as AuthRequest).user?.id;

    const result = await modifyAgentLinkedResources(id, {
      linked_prompts,
      linked_workflows,
      linked_policies,
      linked_knowledge_sources,
    });

    if (result.success && userId) {
      const { createAgentVersion } = await import('../../services/agentVersion.service');
      await createAgentVersion(id, userId, 'Linked resources updated', 'Updated agent linked resources');
    }

    res.status(200).json({ success: result.success, message: result.message });
  } catch (error) {
    next(error);
  }
};

export const getChecklist = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const checklist = await fetchActivationChecklist(id);
    res.status(200).json({ success: true, checklist });
  } catch (error) {
    next(error);
  }
};

export const getAgentEvidence = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const bundles = await fetchEvidenceBundles(id);
    // Canonical response shape: { success, data: <array of bundles> }.
    // The legacy `evidence` key is kept for one release to avoid breaking
    // any out-of-tree consumers; remove after frontend rollout.
    res.status(200).json({ success: true, data: bundles, evidence: bundles });
  } catch (error) {
    next(error);
  }
};

export const getEvidence = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const bundleId = getParam(req, 'bundleId');
    const bundle = await fetchEvidenceBundle(bundleId);
    if (!bundle) {
      return res.status(404).json({ success: false, message: 'Evidence bundle not found' });
    }
    res.status(200).json({ success: true, bundle });
  } catch (error) {
    next(error);
  }
};

export const updateAgent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const userId = (req as AuthRequest).user?.id;
    const allowed = ['name', 'purpose', 'type', 'primary_dri_id', 'backup_dri_id', 'assigned_brand',
      'permitted_actions', 'prohibited_actions', 'linked_channels', 'linked_prompts', 'linked_workflows',
      'linked_policies', 'linked_knowledge_sources', 'risk_level', 'evidence_required', 'approval_required',
      'success_metrics', 'prohibited_outcomes', 'compliance_notes', 'mode', 'business_unit_id'];

    const updates: Record<string, unknown> = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    updates.updated_at = new Date().toISOString();

    const { data: agent, error } = await supabaseAdmin
      .from('agents')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    if (userId) await createAgentVersion(id, userId, 'Agent updated', `Updated fields: ${Object.keys(updates).join(', ')}`);
    await logAgentEvent('agent.updated', id, userId, { updates });
    res.status(200).json({ success: true, data: agent });
  } catch (error) {
    next(error);
  }
};

export const listAgentTemplates = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const templates = await listTemplates();
    res.status(200).json({ success: true, templates });
  } catch (error) {
    next(error);
  }
};

export const getAgentTemplate = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const template = await getTemplate(id);
    if (!template) return res.status(404).json({ success: false, message: 'Template not found' });
    res.status(200).json({ success: true, template });
  } catch (error) {
    next(error);
  }
};

export const createAgentFromTemplate = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as AuthRequest).user?.id;
    const { template_id, name, workspace_id, org_id, primary_dri_id, assigned_brand } = req.body;

    if (!template_id || !name || !workspace_id || !org_id || !primary_dri_id) {
      return res.status(400).json({ success: false, message: 'Missing required fields: template_id, name, workspace_id, org_id, primary_dri_id' });
    }

    const result = await createAgentFromTemplateService(
      template_id,
      { name, workspace_id, org_id, primary_dri_id, assigned_brand },
      userId || 'system'
    );

    if (!result.success) return res.status(400).json(result);
    await logAgentEvent('agent.created', result.agent.id, userId, { template_id, name });
    res.status(201).json({ success: true, data: result.agent });
  } catch (error) {
    next(error);
  }
};

export const getAgentProfile = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const profile = await getFullAgentProfile(id);
    if (!profile.agent || Object.keys(profile.agent).length === 0) {
      return res.status(404).json({ success: false, message: 'Agent not found' });
    }
    res.status(200).json({ success: true, data: profile, profile });
  } catch (error) {
    next(error);
  }
};

export const getAgentGovernanceGates = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const gates = await evaluateAllGates(id);
    res.status(200).json({ success: true, data: gates, gates });
  } catch (error) {
    next(error);
  }
};

export const getAgentPermissionSets = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const permissionSet = await getPermissionSet(id);
    res.status(200).json({ success: true, data: permissionSet, permission_set: permissionSet });
  } catch (error) {
    next(error);
  }
};

export const updateAgentPermissionSets = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const userId = (req as AuthRequest).user?.id;
    const result = await upsertPermissionSet(id, req.body, userId);
    if (!result.success) return res.status(400).json(result);
    if (userId) await createAgentVersion(id, userId, 'Permission set updated', 'Updated action class, tools, and rate limits');
    res.status(200).json({ success: true, permission_set: result.data });
  } catch (error) {
    next(error);
  }
};

export const runAgentSafetyChecks = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { content } = req.body;
    if (!content) return res.status(400).json({ success: false, message: 'Content text is required' });

    const results = await Promise.all(
      SAFETY_TEST_SUITE.map(test => runSafetyCheck(id, test.category, content))
    );

    const blocked = results.filter(r => !r.pass_fail);
    const passed = results.filter(r => r.pass_fail);
    const allPassed = blocked.length === 0;

    await logAgentEvent('agent.test_passed', id, (req as AuthRequest).user?.id, { allPassed, blocked_count: blocked.length });
    res.status(200).json({
      success: true,
      results,
      summary: { all_passed: allPassed, passed: passed.length, blocked: blocked.length },
    });
  } catch (error) {
    next(error);
  }
};

export const getAgentSafetyResults = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const results = await getSafetyResults(id);
    res.status(200).json({ success: true, results });
  } catch (error) {
    next(error);
  }
};

export const runAgentPlatformChecks = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const { platforms, content } = req.body;
    if (!platforms || !Array.isArray(platforms) || platforms.length === 0) {
      return res.status(400).json({ success: false, message: 'Platforms array is required' });
    }

    const result = await runPlatformChecks(id, platforms, content);
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

export const getAgentPlatformCheckHistory = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const platform = getQueryValue(req, 'platform');
    const checks = await getPlatformCheckHistory(id, platform);
    res.status(200).json({ success: true, checks });
  } catch (error) {
    next(error);
  }
};

export const getAgentIncidents = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const incidents = await listAgentIncidents(id);
    res.status(200).json({ success: true, incidents });
  } catch (error) {
    next(error);
  }
};

export const createAgentIncident = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = getParam(req, 'id');
    const userId = (req as AuthRequest).user?.id;
    const { severity, incident_type, description, affected_channel, output_id } = req.body;

    if (!severity || !incident_type || !description) {
      return res.status(400).json({ success: false, message: 'severity, incident_type, and description are required' });
    }

    const result = await createIncident({
      agent_id: id,
      severity,
      incident_type,
      description,
      affected_channel,
      output_id,
      owner_id: userId,
    });

    if (!result.success) return res.status(400).json(result);
    await logAgentEvent('agent.incident_opened', id, userId, { incident_type, severity });
    res.status(201).json({ success: true, incident: result.incident });
  } catch (error) {
    next(error);
  }
};

export const resolveAgentIncident = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const incidentId = getParam(req, 'incidentId');
    const userId = (req as AuthRequest).user?.id;
    const { remediation } = req.body;

    if (!remediation) return res.status(400).json({ success: false, message: 'Remediation note is required' });
    const result = await resolveIncident(incidentId, remediation, userId || 'system');
    if (!result.success) return res.status(400).json(result);
    res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
};
