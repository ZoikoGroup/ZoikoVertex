import { Response, NextFunction } from 'express';
import { AuthRequest } from '../../shared/authMiddleware';
import { supabaseAdmin } from '../../shared/supabase';

const VALID_PLANS = ['FREE', 'STARTER', 'GROWTH', 'SCALE', 'ENTERPRISE'];

export const changePlan = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const workspaceId = req.user?.workspace_id;
    if (!workspaceId) return res.status(403).json({ error: 'No workspace context' });

    const { plan_type } = req.body;
    if (!plan_type || !VALID_PLANS.includes((plan_type as string).toUpperCase())) {
      return res.status(400).json({
        error: `Invalid plan. Must be one of: ${VALID_PLANS.join(', ')}`,
      });
    }

    const plan = (plan_type as string).toUpperCase();

    // Paid plans are granted ONLY by a confirmed Stripe payment (/billing/subscribe)
    // or by a superadmin. Workspace owners may only move down to a free tier.
    if (req.user?.role !== 'SUPERADMIN') {
      if (!['FREE', 'STARTER'].includes(plan)) {
        return res.status(402).json({
          success: false,
          error: 'Paid plans require payment. Use Upgrade to complete checkout.',
          payment_required: true,
        });
      }
      const { data: cur } = await supabaseAdmin
        .from('workspaces').select('billing_classification, subscription_status').eq('id', workspaceId).single();
      if (cur?.billing_classification === 'COMMERCIAL' && ['ACTIVE', 'PAST_DUE'].includes(cur.subscription_status as string)) {
        return res.status(409).json({
          success: false,
          error: 'You have an active paid subscription. Cancel it first — you keep paid features until the period ends.',
        });
      }
    }
    const isFreeTier = ['FREE', 'STARTER'].includes(plan);

    // Update workspaces.plan_type (read by auth middleware for every request)
    const { error: wsErr } = await supabaseAdmin
      .from('workspaces')
      .update({
        plan_type: plan,
        // Moving to a free tier ends any evaluation trial (trial_starts_at is kept so it cannot be reused).
        ...(isFreeTier && req.user?.role !== 'SUPERADMIN'
          ? { billing_classification: 'FREE_STARTER', subscription_status: 'FREE_ACTIVE', trial_ends_at: null }
          : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('id', workspaceId);

    if (wsErr) throw wsErr;

    // Also mirror to organizations.plan_type (read by user context endpoint)
    const { data: ws } = await supabaseAdmin
      .from('workspaces')
      .select('org_id')
      .eq('id', workspaceId)
      .single();

    if (ws?.org_id) {
      await supabaseAdmin
        .from('organizations')
        .update({ plan_type: plan, updated_at: new Date().toISOString() })
        .eq('id', ws.org_id);
    }

    res.json({
      success: true,
      data: { plan_type: plan },
      message: `Plan updated to ${plan}`,
    });
  } catch (err) { next(err); }
};
