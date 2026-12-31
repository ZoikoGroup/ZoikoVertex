
import { Response, NextFunction } from 'express';
import { supabaseAdmin } from '../../shared/supabase';
import { logger } from '../../shared/logger';
import { logToDatabase } from '../../shared/databaseLogger';
import { AuthRequest } from '../../shared/authMiddleware';
import { createAuditEvent } from '../../services/auditTrail.service';
import {
  LiError, liRequest, listOrgPosts, listComments, createComment, deleteComment,
  socialCounts, postStatistics, lookupOrganizations, actorDisplayName, commentUrnOf, parseCommentUrn,
} from './linkedinApi';

// LinkedIn standardized seniority codes (urn:li:seniority:N).
const SENIORITY: Record<string, string> = {
  '1': 'Unpaid', '2': 'Training', '3': 'Entry', '4': 'Senior', '5': 'Manager',
  '6': 'Director', '7': 'VP', '8': 'CXO', '9': 'Partner', '10': 'Owner',
};
function readableLabel(urn: string): string {
  const sen = /^urn:li:seniority:(\d+)$/.exec(urn);
  if (sen) return SENIORITY[sen[1]] || `Seniority ${sen[1]}`;
  const ind = /^urn:li:industry:(\d+)$/.exec(urn);
  if (ind) return `Industry ${ind[1]}`;
  return urn;
}

/** A failed LinkedIn call is reported as a failure — never as success with empty data. */
function sendLiError(res: Response, e: LiError, what: string) {
  const status = e.permission_denied ? 403 : e.status === 429 ? 429 : 502;
  return res.status(status).json({
    success: false,
    error: e.permission_denied
      ? `LinkedIn denied access while loading ${what} (${e.message}). Reconnect the LinkedIn Page and grant all requested permissions.`
      : e.status === 429
        ? `LinkedIn rate limit reached while loading ${what}. Please try again later.`
        : `Could not load ${what} from LinkedIn. ${e.message}`,
    permission_denied: e.permission_denied,
    linkedin_status: e.status,
  });
}

async function getLinkedInAccount(accountId: string, workspaceId: string) {
  const { data } = await supabaseAdmin
    .from('connected_accounts')
    .select('id, account_handle, account_name, access_token')
    .eq('id', accountId)
    .eq('workspace_id', workspaceId)
    .eq('platform', 'linkedin')
    .eq('status', 'active')
    .single();
  const acct = data as { id: string; account_handle: string; account_name: string; access_token: string } | null;
  // Community features are for Company Pages only (personal profiles have no page feed/analytics).
  if (!acct || !String(acct.account_handle || '').startsWith('urn:li:organization:')) return null;
  return acct;
}

function audit(req: AuthRequest, workspaceId: string, eventType: string, title: string, objectId: string, objectName: string, extra: Record<string, unknown> = {}) {
  createAuditEvent({
    workspace_id: workspaceId, tenant_id: workspaceId,
    event_category: 'platform_integration', event_type: eventType,
    event_title: title,
    event_summary: `${req.user?.full_name || 'A user'} — ${title}`,
    actor: { actor_id: req.user?.id, actor_type: 'human_user', actor_name: req.user?.full_name },
    object: { object_type: 'linkedin_comment', object_id: objectId, object_name: objectName },
    risk_level: 'low', status: 'success', evidence_state: 'preserved', retention_class: 'STANDARD',
    ...extra,
  } as any).catch(err => logger.warn({ err }, '[LinkedIn] audit write failed'));
}

// ── GET /api/v1/linkedin/:accountId/feed ─────────────────────────────────────
// Latest Page posts with live counts and (when the token has admin access) lifetime organic stats.

export const getLinkedInPageFeed = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const workspaceId = req.user?.workspace_id;
    if (!workspaceId) return res.status(403).json({ success: false, error: 'No workspace' });

    const account = await getLinkedInAccount(String(req.params.accountId), workspaceId);
    if (!account) return res.status(404).json({ success: false, error: 'LinkedIn Page not found, disconnected or expired' });

    const { account_handle: orgUrn, access_token: token } = account;

    const postsRes = await listOrgPosts(orgUrn, token, 20);
    if (!postsRes.ok) return sendLiError(res, postsRes.error, 'Page posts');
    const elements: any[] = postsRes.data.elements || [];

    const [stats, counts] = await Promise.all([
      postStatistics(orgUrn, elements.map(e => String(e.id)), token),
      Promise.all(elements.map(e => socialCounts(String(e.id), token))),
    ]);

    const posts = elements.map((el: any, i: number) => {
      const postUrn = String(el.id);
      const s = stats?.get(postUrn) ?? null;
      const c = counts[i];
      let text = el.commentary || '';
      if (!text && el.content?.article?.description) text = el.content.article.description;
      return {
        urn: postUrn,
        text: text.slice(0, 500),
        published_at: el.publishedAt ? new Date(el.publishedAt).toISOString() : (el.createdAt ? new Date(el.createdAt).toISOString() : null),
        // Live counts (socialActions) are the most current; fall back to statistics; null = not available.
        likes: c?.likes ?? s?.likes ?? null,
        comments: c?.comments ?? s?.comments ?? null,
        shares: s?.shares ?? null,
        impressions: s?.impressions ?? null,
        unique_impressions: s?.uniqueImpressions ?? null,
        // LinkedIn's own engagement figure (organizationalEntityShareStatistics) — not calculated by us.
        engagement_rate: s?.engagement ?? null,
        clicks: s?.clicks ?? null,
        lifecycle: el.lifecycleState || 'PUBLISHED',
        visibility: el.visibility || 'PUBLIC',
        post_url: `https://www.linkedin.com/feed/update/${postUrn}/`,
      };
    });

    return res.json({
      success: true,
      data: {
        posts, org_urn: orgUrn, account_name: account.account_name, statistics_available: stats !== null,
        // Reporting context shown in the UI: every figure is lifetime-to-date, fetched live from LinkedIn now.
        period: 'lifetime', retrieved_at: new Date().toISOString(), source: 'LinkedIn Marketing API (socialActions, organizationalEntityShareStatistics)',
      },
    });
  } catch (err) { next(err); }
};

// ── GET /api/v1/linkedin/:accountId/analytics ────────────────────────────────
// Page-level analytics: followers, lifetime organic share statistics, follower demographics.

export const getLinkedInPageAnalytics = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const workspaceId = req.user?.workspace_id;
    if (!workspaceId) return res.status(403).json({ success: false, error: 'No workspace' });

    const account = await getLinkedInAccount(String(req.params.accountId), workspaceId);
    if (!account) return res.status(404).json({ success: false, error: 'LinkedIn Page not found, disconnected or expired' });

    const { account_handle: orgUrn, access_token: token } = account;
    const encodedOrg = encodeURIComponent(orgUrn);

    const [sizeRes, followerRes, shareRes] = await Promise.all([
      liRequest('GET', `https://api.linkedin.com/rest/networkSizes/${encodedOrg}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`, token),
      liRequest('GET', `https://api.linkedin.com/rest/organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=${encodedOrg}`, token),
      liRequest('GET', `https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodedOrg}`, token),
    ]);

    // If every source failed, this is a failure — not an empty dashboard.
    if (!sizeRes.ok && !followerRes.ok && !shareRes.ok) return sendLiError(res, shareRes.error, 'Page analytics');

    const totalFollowers: number | null = sizeRes.ok ? (sizeRes.data.firstDegreeSize ?? null) : null;

    const followerElements: any[] = followerRes.ok ? (followerRes.data.elements || []) : [];
    // Gains exist only in time-bound responses; the lifetime query has none — report null, not 0.
    const hasGains = followerElements.some((e: any) => e?.followerGains);
    const sumGain = (k: string) => hasGains ? followerElements.reduce((s: number, e: any) => s + (e.followerGains?.[k] ?? 0), 0) : null;

    const share = shareRes.ok ? ((shareRes.data.elements || [])[0]?.totalShareStatistics || {}) : null;
    const pick = (k: string) => (share && typeof share[k] === 'number' ? share[k] : null);

    // Lifetime follower demographics: each element carries arrays like
    // followerCountsBySeniority: [{ seniority, followerCounts: { organicFollowerCount, paidFollowerCount } }]
    const demo = (field: string, key: string) => {
      const totals = new Map<string, number>();
      for (const el of followerElements) {
        const arr = el?.[field];
        if (!Array.isArray(arr)) continue;
        for (const row of arr) {
          const label = readableLabel(String(row?.[key] ?? ''));
          if (!label) continue;
          const n = (row?.followerCounts?.organicFollowerCount ?? 0) + (row?.followerCounts?.paidFollowerCount ?? 0);
          totals.set(label, (totals.get(label) ?? 0) + n);
        }
      }
      return [...totals.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count).slice(0, 8);
    };

    return res.json({
      success: true,
      data: {
        followers: {
          total: totalFollowers,
          organic_gain: sumGain('organicFollowerGain'),
          paid_gain: sumGain('paidFollowerGain'),
          by_seniority: demo('followerCountsBySeniority', 'seniority'),
          by_industry: demo('followerCountsByIndustry', 'industry'),
        },
        content: {
          impressions: pick('impressionCount'),
          unique_impressions: pick('uniqueImpressionsCount'),
          clicks: pick('clickCount'),
          likes: pick('likeCount'),
          comments: pick('commentCount'),
          shares: pick('shareCount'),
          engagement_rate: pick('engagement'),
        },
        period: 'lifetime',
        retrieved_at: new Date().toISOString(),
        source: 'LinkedIn Marketing API (networkSizes, organizationalEntityFollowerStatistics, organizationalEntityShareStatistics)',
        unavailable: [
          ...(sizeRes.ok ? [] : ['followers']),
          ...(followerRes.ok ? [] : ['follower_statistics']),
          ...(shareRes.ok ? [] : ['share_statistics']),
        ],
      },
    });
  } catch (err) { next(err); }
};

// ── GET /api/v1/linkedin/:accountId/comments?postUrn=... ─────────────────────

export const getLinkedInPostComments = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const workspaceId = req.user?.workspace_id;
    if (!workspaceId) return res.status(403).json({ success: false, error: 'No workspace' });

    const postUrn = String(req.query.postUrn || '');
    if (!/^urn:li:(share|ugcPost|activity):\d+$/.test(postUrn)) return res.status(400).json({ success: false, error: 'A valid LinkedIn post reference (postUrn) is required' });

    const account = await getLinkedInAccount(String(req.params.accountId), workspaceId);
    if (!account) return res.status(404).json({ success: false, error: 'LinkedIn Page not found, disconnected or expired' });

    // With parentCommentUrn, list the replies under that comment instead of the post's top-level comments.
    const parentCommentUrn = req.query.parentCommentUrn ? String(req.query.parentCommentUrn) : '';
    if (parentCommentUrn && !parseCommentUrn(parentCommentUrn)) return res.status(400).json({ success: false, error: 'Invalid comment reference' });
    if (parentCommentUrn) logToDatabase('info', 'LinkedIn', 'replies requested', {}).catch(() => {});
    const t0 = Date.now();
    const r = await listComments(parentCommentUrn || postUrn, account.access_token, 50);
    if (parentCommentUrn) {
      // Diagnostics (no tokens / member data): outcome of loading replies under a comment.
      logToDatabase(r.ok ? 'info' : 'warn', 'LinkedIn', r.ok ? 'replies loaded' : 'replies failed', { ms: Date.now() - t0, linkedin_status: r.ok ? 200 : r.error.status, error: r.ok ? undefined : r.error.message, count: r.ok ? r.data.elements.length : undefined }).catch(() => {});
    }
    if (!r.ok) return sendLiError(res, r.error, 'comments');

    const orgNames = await lookupOrganizations(r.data.elements.map((c: any) => String(c.actor || '')), account.access_token);

    const comments = r.data.elements.map((c: any) => {
      const actorUrn = String(c.actor || '');
      return {
        urn: commentUrnOf(c, parentCommentUrn ? (parseCommentUrn(parentCommentUrn)?.parent || postUrn) : postUrn),
        actor_urn: actorUrn,
        actor_name: actorDisplayName(actorUrn, orgNames, c),
        is_page: actorUrn === account.account_handle,
        text: c.message?.text || '',
        created_at: c.created?.time ? new Date(c.created.time).toISOString() : null,
        likes: c.likesSummary?.totalLikes ?? 0,
        reply_count: c.commentsSummary?.totalFirstLevelComments ?? 0,
      };
    });

    return res.json({ success: true, data: { comments } });
  } catch (err) { next(err); }
};

// ── POST /api/v1/linkedin/:accountId/reply ───────────────────────────────────
// Comments on a post as the Page; with parentCommentUrn it replies to that comment.

export const replyToLinkedInPost = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const workspaceId = req.user?.workspace_id;
    if (!workspaceId) return res.status(403).json({ success: false, error: 'No workspace' });

    const { postUrn, text, parentCommentUrn } = req.body as { postUrn: string; text: string; parentCommentUrn?: string };
    const clean = String(text || '').trim();
    if (!/^urn:li:(share|ugcPost|activity):\d+$/.test(String(postUrn || ''))) return res.status(400).json({ success: false, error: 'A valid LinkedIn post reference (postUrn) is required' });
    if (!clean) return res.status(400).json({ success: false, error: 'Reply text is required' });
    if (clean.length > 1250) return res.status(400).json({ success: false, error: 'LinkedIn comments are limited to 1250 characters' });
    if (parentCommentUrn && !parseCommentUrn(parentCommentUrn)) return res.status(400).json({ success: false, error: 'Invalid comment reference' });

    const account = await getLinkedInAccount(String(req.params.accountId), workspaceId);
    if (!account) return res.status(404).json({ success: false, error: 'LinkedIn Page not found, disconnected or expired' });

    logger.info({ accountId: account.id, nested: Boolean(parentCommentUrn) }, '[LinkedIn] reply requested');
    logToDatabase('info', 'LinkedIn', 'reply requested', { nested: Boolean(parentCommentUrn) }).catch(() => {});
    const t0 = Date.now();
    const r = await createComment({ orgUrn: account.account_handle, postUrn, text: clean, parentCommentUrn }, account.access_token);
    if (!r.ok) {
      logger.warn({ status: r.error.status, msg: r.error.message, nested: Boolean(parentCommentUrn) }, '[LinkedIn] reply rejected');
      logToDatabase('warn', 'LinkedIn', 'reply failed', { ms: Date.now() - t0, nested: Boolean(parentCommentUrn), linkedin_status: r.error.status, error: r.error.message }).catch(() => {});
      return sendLiError(res, r.error, 'the reply');
    }

    logToDatabase('info', 'LinkedIn', 'reply posted', { ms: Date.now() - t0, nested: Boolean(parentCommentUrn) }).catch(() => {});
    audit(req, workspaceId, 'linkedin.comment.created', 'Replied on LinkedIn as the Page', r.data.commentUrn || postUrn, clean.slice(0, 120),
      { change: { field_changed: 'comment', previous_value: null, new_value: clean, change_reason: `post=${postUrn}${parentCommentUrn ? ` parent=${parentCommentUrn}` : ''}` } });
    return res.json({ success: true, data: { comment_urn: r.data.commentUrn } });
  } catch (err) { next(err); }
};

// ── DELETE /api/v1/linkedin/:accountId/comment?commentUrn=... ────────────────

export const deleteLinkedInComment = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const workspaceId = req.user?.workspace_id;
    if (!workspaceId) return res.status(403).json({ success: false, error: 'No workspace' });

    const commentUrn = String((req.query.commentUrn as string) || (req.body as any)?.commentUrn || '');
    if (!parseCommentUrn(commentUrn)) return res.status(400).json({ success: false, error: 'A valid commentUrn is required' });

    const account = await getLinkedInAccount(String(req.params.accountId), workspaceId);
    if (!account) return res.status(404).json({ success: false, error: 'LinkedIn Page not found, disconnected or expired' });

    const r = await deleteComment(commentUrn, account.account_handle, account.access_token);
    if (!r.ok) {
      if (r.error.permission_denied) {
        return res.status(403).json({ success: false, permission_denied: true, error: 'LinkedIn did not allow deleting this comment. A Page can delete its own comments and comments on its own posts only.' });
      }
      return sendLiError(res, r.error, 'the comment deletion');
    }

    // Keep the inbox consistent with LinkedIn.
    await supabaseAdmin.from('inbox_messages').delete()
      .eq('workspace_id', workspaceId).eq('platform', 'LINKEDIN').eq('platform_message_id', commentUrn);

    audit(req, workspaceId, 'linkedin.comment.deleted', 'Deleted a LinkedIn comment', commentUrn, commentUrn, { risk_level: 'medium' });
    return res.json({ success: true });
  } catch (err) { next(err); }
};

// In-memory throttle: prevent hammering LinkedIn's rate-limited comments endpoint.
// Keyed by `${workspaceId}:${accountId}`, value is the timestamp of the last sync.
const _liSyncThrottle = new Map<string, number>();
// 30 min auto-throttle. With 10 posts × max 48 syncs/day = 480... but frontend
// fires every 15 min so real max = 96 calls/day. Well within ~100 limit.
const LI_SYNC_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes between auto comment syncs

// ── Sync helper called from inboxController.syncPlatformMessages ──────────────
// Pulls comments from recent LinkedIn page posts into inbox_messages.
// Rate limit note: LinkedIn's v2 socialActions/comments has ~100 calls/day per token.
// With up to 10 posts × 1 call each = 10 calls/sync, 30-min throttle = max 48 syncs/day.

export async function syncLinkedInComments(
  workspaceId: string,
  account: { id: string; account_handle: string; account_name: string; access_token: string },
  insertFn: (wsId: string, payload: Record<string, unknown>, opts?: Record<string, unknown>) => Promise<string>,
  syncOpts: Record<string, unknown>,
): Promise<{ synced: number; error?: string; debug: string[] }> {
  const { account_handle: orgUrn, access_token: token } = account;
  const debug: string[] = [];

  // Throttle: skip if last sync was within LI_SYNC_INTERVAL_MS
  const throttleKey = `${workspaceId}:${account.id}`;
  const lastSync = _liSyncThrottle.get(throttleKey) ?? 0;
  const msSince = Date.now() - lastSync;
  if (msSince < LI_SYNC_INTERVAL_MS) {
    const minutesLeft = Math.ceil((LI_SYNC_INTERVAL_MS - msSince) / 60_000);
    debug.push(`throttled — next sync in ~${minutesLeft} min (rate-limit protection)`);
    return { synced: 0, debug };
  }
  _liSyncThrottle.set(throttleKey, Date.now());

  const postsRes = await listOrgPosts(orgUrn, token, 10);
  if (!postsRes.ok) {
    return { synced: 0, error: `LinkedIn posts fetch failed: ${postsRes.error.message}`, debug };
  }
  const postsData = postsRes.data;
  const posts: any[] = postsData.elements || [];
  debug.push(`found ${posts.length} post(s) on page`);
  let synced = 0;
  let rateLimited = false;

  for (const post of posts) {
    if (rateLimited) break; // stop early — all remaining requests will also 429

    const postUrn = post.id as string;

    const commentsRes = await listComments(postUrn, token, 50);
    if (!commentsRes.ok) {
      if (commentsRes.error.status === 429) {
        rateLimited = true;
        debug.push('rate limited (429) — will retry on the next sync');
        _liSyncThrottle.delete(throttleKey);
      } else {
        debug.push(`comments failed for ${postUrn}: ${commentsRes.error.message}`);
      }
      continue;
    }
    const commentsData = commentsRes.data;
    const allComments = (commentsData.elements || []) as any[];
    // Filter out comments made by the org itself
    const external = allComments.filter((c: any) => c.actor !== orgUrn);
    debug.push(`post ${postUrn}: ${allComments.length} comment(s), ${external.length} external`);

    const orgNames = await lookupOrganizations(external.map((c: any) => String(c.actor || '')), token);
    for (const c of external) {
      const actorUrn = (c.actor as string) || '';
      const actorName = actorDisplayName(actorUrn, orgNames, c);
      const text = c.message?.text || '';
      if (!text) {
        debug.push(`  skipping comment ${c.id} — empty text`);
        continue;
      }

      // Older syncs stored the bare numeric comment id — upgrade those rows to the full URN
      // so the same comment is not inserted twice.
      const fullUrn = commentUrnOf(c, postUrn);
      if (c.id && String(c.id) !== fullUrn) {
        await supabaseAdmin.from('inbox_messages').update({ platform_message_id: fullUrn })
          .eq('workspace_id', workspaceId).eq('platform', 'LINKEDIN').eq('platform_message_id', String(c.id));
      }

      // c.id from REST API is already a full URN: urn:li:comment:(postUrn,commentId)
      // This is the correct format for the reply endpoint in inboxController
      const result = await insertFn(
        workspaceId,
        {
          platform:            'LINKEDIN',
          platform_message_id: fullUrn,
          sender_name:         actorName,
          sender_handle:       actorUrn,
          message_type:        'COMMENT',
          message_body:        text,
          original_post_id:    postUrn,
          status:              'UNREAD',
          risk_level:          'LOW',
          sentiment:           'NEUTRAL',
          received_at:         c.created?.time ? new Date(c.created.time).toISOString() : new Date().toISOString(),
        },
        syncOpts,
      );
      debug.push(`  comment ${c.id}: ${result}`);
      if (result === 'new') synced++;
    }
  }

  return { synced, debug };
}
