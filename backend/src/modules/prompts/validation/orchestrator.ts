// ─────────────────────────────────────────────────────────────────────────────
// Post-Validation Orchestrator
//
// The post flows through the six governed agents as a SEQUENTIAL CHAIN —
// agent 1 → agent 2 → … → agent 6. Every agent takes its turn and runs ONLY
// its own assigned check; no agent short-circuits the others. The final
// decision is computed only AFTER all six have inspected the post.
//
// Chain order:
//   1. Policy Check Agent          (platform/system safety + high-risk)
//   2. Approval Rules Agent        (tenant blocked-word rules)
//   3. Platform Compliance Agent   (length / hashtag / image limits)
//   4. Image Validation Agent      (visual safety + image-OCR words)
//   5. General Content Agent       (claim detection)
//   6. Evidence / KB Agent         (verifies a claim against the KB)
//
// Aggregation after all agents have checked (worst-verdict-wins):
//   • any BLOCK   → BLOCK  (POLICY_VIOLATION)
//   • else any REVIEW → REVIEW (HIGH_RISK_CLAIM / FACTUAL_CLAIM_NO_KB / POLICY_VIOLATION)
//   • else claim + KB support → APPROVE (FACTUAL_CLAIM_KB_FOUND)
//   • else → APPROVE (BASIC_POST)
//
// Agent Studio switch: an agent an admin turned off (see agentSwitch.ts) still
// takes its place in the chain but runs no check and casts no verdict; its
// finding is marked `disabled` and the trace reads "Off — …".
// ─────────────────────────────────────────────────────────────────────────────

import type { AgentFinding, AgentKey, PostInput, ValidationAgent } from './types';
import { skippedFinding } from './types';
import { AGENT_OFF_REASON, loadDisabledAgentKeys } from './agentSwitch';
import {
  generalContentAgent,
  imageValidationAgent,
  approvalRulesAgent,
  policyCheckAgent,
  evidenceKbAgent,
  platformComplianceAgent,
} from './registry';
import {
  extractHashtags,
  extractLinks,
  extractMentions,
} from './patterns';
import type {
  GovernanceDecision,
  KnowledgeMatch,
} from '../PostGovernanceService.types';
import { logger } from '../../../shared/logger';
import { KB_BACKED_RISK_SCORE } from '../../safety/riskScoring';

// The fixed order the post travels through. Evidence/KB is last because it
// depends on whether the General Content Agent (upstream) detected a claim.
const VALIDATION_CHAIN: ValidationAgent[] = [
  policyCheckAgent,
  approvalRulesAgent,
  platformComplianceAgent,
  imageValidationAgent,
  generalContentAgent,
  evidenceKbAgent,
];

export interface OrchestrationOutcome {
  decision: GovernanceDecision;
  possibilityKey: string;
  reason: string;
  risk: { level: string; score: number; categories: Record<string, boolean> };
  knowledge: { checked: boolean; status: string; matches?: KnowledgeMatch[] };
  findings: AgentFinding[];
  // When decision is BLOCK, which agent's verdict drove it. Lets downstream
  // (PostGovernanceService / Workflows) special-case an Approval-Rules block —
  // the customer's own keyword rule — and NOT attach a governed prompt to it.
  blockingAgentKey?: AgentKey;
  // True when an approved Knowledge Base source semantically SUPPORTS the
  // post's claim. On a REVIEW it is a high-risk claim lowered to Medium; on an
  // APPROVE the chain saw no high-risk words, but the safety backstop may still
  // flag the claim. Callers combine it with the backstop through
  // isKbBackedReview (safety/riskScoring), so the backstop's regulated-claim
  // score does not push the risk back up.
  kbBacked?: boolean;
  // With kbBacked: the risk score the chain would have given without the KB
  // evidence. Callers show it as "risk lowered from X% to 40%".
  riskWithoutKb?: number;
}

/** Titles of the Knowledge Base sources that prove a claim. */
export function kbProofTitles(matches: KnowledgeMatch[] | undefined): string[] {
  return (matches || []).map((m) => m.title).filter(Boolean);
}

/**
 * Reason for a high-risk claim that approved Knowledge Base evidence proves.
 * Names the proving source(s) and, given the risk without the evidence, how
 * far the evidence lowered it.
 */
export function kbBackedReason(matches: KnowledgeMatch[] | undefined, riskBefore?: number): string {
  const titles = kbProofTitles(matches).map((t) => `"${t}"`).join(', ');
  const source = titles ? `approved Knowledge Base source ${titles}` : 'an approved Knowledge Base source';
  const lowered =
    riskBefore && riskBefore > KB_BACKED_RISK_SCORE
      ? ` Risk lowered from ${riskBefore}% to ${KB_BACKED_RISK_SCORE}%`
      : ` Risk ${KB_BACKED_RISK_SCORE}%`;
  return `High-risk claim proven by ${source}.${lowered} — human review required.`;
}

/** Policy Check flagged a regulated high-risk domain (medical, legal, …). */
function isPolicyHighRisk(f: AgentFinding | undefined): boolean {
  return !!f && !f.skipped && f.verdict === 'REVIEW' && f.details?.kind === 'high_risk';
}

/** Build a normalized PostInput from loosely-typed publish payloads. */
export function toPostInput(params: {
  description: string;
  platform: string;
  workspaceId: string;
  content?: string;
  heading?: string;
  keywords?: string[];
  hashtags?: string[];
  mentions?: string[];
  links?: string[];
  imageUrls?: string[];
  tenantId?: string;
}): PostInput {
  const description = params.description || '';
  const content = params.content || description;
  // Scan the entire visible text (title + caption + description) for any
  // artifacts not passed explicitly, so hashtags/mentions/links inside the copy
  // are still picked up.
  const text = `${params.heading || ''} ${content} ${description}`;
  return {
    description,
    content,
    heading: params.heading,
    keywords: params.keywords || [],
    hashtags: params.hashtags && params.hashtags.length ? params.hashtags : extractHashtags(text),
    mentions: params.mentions && params.mentions.length ? params.mentions : extractMentions(text),
    links: params.links && params.links.length ? params.links : extractLinks(text),
    imageUrls: params.imageUrls || [],
    platform: params.platform || 'linkedin',
    workspaceId: params.workspaceId,
    tenantId: params.tenantId,
  };
}

function safeRun(agent: { run: (p: PostInput) => Promise<AgentFinding>; key: string; label: string }, post: PostInput) {
  return agent.run(post).catch((err): AgentFinding => {
    logger.warn({ err, agent: agent.key }, '[orchestrator] agent threw — treating as PASS');
    return {
      agentKey: agent.key as AgentFinding['agentKey'],
      label: agent.label,
      artifact: 'unknown',
      verdict: 'PASS',
      score: 0,
      reason: 'Agent error — skipped (fail open).',
      skipped: true,
    };
  });
}

function notApplicableReason(key: AgentKey): string {
  switch (key) {
    case 'image_validation':
      return 'No images attached to the post.';
    default:
      return 'No applicable content for this agent.';
  }
}

function disabledFinding(agent: Pick<ValidationAgent, 'key' | 'label' | 'artifact'>): AgentFinding {
  return { ...skippedFinding(agent, AGENT_OFF_REASON), disabled: true };
}

export async function runPostValidation(
  post: PostInput,
  options?: { disabledAgents?: Set<AgentKey> },
): Promise<OrchestrationOutcome> {
  const findings: AgentFinding[] = [];
  // Agents an admin turned off in Agent Studio for this workspace.
  const disabled = options?.disabledAgents ?? (await loadDisabledAgentKeys(post.workspaceId));

  // ── Sequential chain: the post visits every agent, one after another ──
  for (const agent of VALIDATION_CHAIN) {
    // Turned off in Agent Studio: keep its slot in the trace, run nothing.
    if (disabled.has(agent.key)) {
      findings.push(disabledFinding(agent));
      continue;
    }

    // The Evidence / KB Agent only has something to verify once the General
    // Content Agent (earlier in the chain) has flagged a claim. It still takes
    // its turn — it just reports "nothing to verify" instead of calling the KB.
    if (agent.key === 'evidence_kb') {
      const general = findings.find((f) => f.agentKey === 'general_content');
      const image = findings.find((f) => f.agentKey === 'image_validation');
      // Run the KB check when a claim was detected OR when an image was blocked.
      // A blocked image can be justified by an approved KB source (documented
      // proof), and the only way to weigh that is to actually query the KB here —
      // so we no longer skip the KB check for an image-blocked post even if its
      // caption wasn't detected as a formal "claim".
      const imageBlocked = image?.verdict === 'BLOCK' && !image.skipped;
      // A regulated high-risk statement ("X is a cure for cancer") is a claim
      // too, even when it uses none of the General Content claim words. Check
      // the KB for it so approved evidence can lower the risk.
      const policyHighRisk = isPolicyHighRisk(findings.find((f) => f.agentKey === 'policy_check'));
      if (!general?.details?.hasClaim && !imageBlocked && !policyHighRisk) {
        findings.push({
          agentKey: 'evidence_kb',
          label: agent.label,
          artifact: agent.artifact,
          verdict: 'PASS',
          score: 0,
          reason: general?.disabled
            ? 'General Content Agent is off, so no claim was detected — Knowledge Base check not needed.'
            : 'No claim to verify — Knowledge Base check not needed.',
          skipped: true,
        });
        continue;
      }
    }

    if (!agent.appliesTo(post)) {
      findings.push(skippedFinding(agent, notApplicableReason(agent.key)));
      continue;
    }

    findings.push(await safeRun(agent, post));
  }

  return aggregate(findings);
}

/**
 * Compute the final governance outcome AFTER all agents have checked the post.
 * Worst-verdict-wins, mapped onto the five governance possibilities.
 */
function aggregate(findings: AgentFinding[]): OrchestrationOutcome {
  const byKey = (k: AgentKey) => findings.find((f) => f.agentKey === k);

  const categories: Record<string, boolean> = {};
  for (const f of findings) {
    if (f.categories) Object.assign(categories, f.categories);
  }

  const general = byKey('general_content');
  const policy = byKey('policy_check');
  const image = byKey('image_validation');
  const approval = byKey('approval_rules');
  const evidence = byKey('evidence_kb');

  // A high-risk Policy REVIEW counts as a claim: it is what sent the post to
  // the Evidence / KB Agent.
  const hasClaim = Boolean(general?.details?.hasClaim) || isPolicyHighRisk(policy);
  const evidenceRan = !!evidence && !evidence.skipped;
  const kbMatches = evidence?.evidence || [];
  // Only semantically verified SUPPORT counts as proof: a keyword-overlap
  // fallback (Groq unavailable) never lowers the risk of a claim.
  const kbVerified = evidenceRan && evidence?.details?.kbVerified === true && kbMatches.length > 0;
  // Reflect the KB result whenever the Evidence agent actually ran — which now
  // includes the image-blocked path, not just the claim path.
  const knowledge = evidenceRan
    ? {
        checked: true,
        status: (evidence?.details?.kbStatus as string) || (kbMatches.length ? 'Evidence found' : 'No evidence found'),
        matches: kbMatches,
      }
    : {
        checked: false,
        status: evidence?.disabled
          ? 'Evidence / KB Agent is off'
          : hasClaim ? 'Not checked' : 'Not needed',
      };

  // Agents turned off in Agent Studio — named in an APPROVE reason so a pass
  // with checks switched off never reads as "all agents passed".
  const offLabels = findings.filter((f) => f.disabled).map((f) => f.label);
  const offNote = offLabels.length ? ` Turned off in Agent Studio: ${offLabels.join(', ')}.` : '';

  const realBlocks = findings.filter((f) => f.verdict === 'BLOCK' && !f.skipped);
  const realReviews = findings.filter((f) => f.verdict === 'REVIEW' && !f.skipped);

  // ── BLOCK: any agent blocked ──────────────────────────────────────────
  if (realBlocks.length > 0) {
    // ── KB override: an image-only block backed by approved KB evidence ──
    // If the ONLY thing blocking the post is the image scan, but an approved
    // Knowledge Base source genuinely SUPPORTS the post's content (e.g. a
    // violent image used as documented proof, or a "say no to drugs" recovery
    // message), don't hard-block. Downgrade to a HIGH-risk human review so a
    // reviewer makes the final call — the post is NEVER auto-published. A block
    // from any other agent (policy/approval-rules) is NOT overridable this way.
    const nonImageBlocks = realBlocks.filter((b) => b.agentKey !== 'image_validation');
    const kbSupports = evidenceRan && kbMatches.length > 0;
    if (nonImageBlocks.length === 0 && kbSupports) {
      return {
        decision: 'REVIEW',
        possibilityKey: 'HIGH_RISK_CLAIM',
        reason:
          'Image flagged as unsafe but supported by approved Knowledge Base evidence — ' +
          `escalated for human review at elevated risk. (${realBlocks.map((b) => b.reason).join(' | ')})`,
        risk: { level: 'High', score: 85, categories },
        knowledge,
        findings,
      };
    }

    // An Approval-Rules block (the customer's own keyword rule) takes precedence
    // as the reported blocker so the UI can show "Blocked due to Approval Rules"
    // and avoid wiring a governed prompt; otherwise report the first blocker.
    const primaryBlock =
      realBlocks.find((b) => b.agentKey === 'approval_rules') || realBlocks[0];
    return {
      decision: 'BLOCK',
      possibilityKey: 'POLICY_VIOLATION',
      reason: realBlocks.map((b) => b.reason).join(' | '),
      risk: {
        level: 'Critical',
        score: Math.max(90, ...realBlocks.map((b) => b.score)),
        categories,
      },
      knowledge: { checked: knowledge.checked, status: 'Not checked' },
      findings,
      blockingAgentKey: primaryBlock.agentKey,
    };
  }

  // ── REVIEW: any agent asked for review ────────────────────────────────
  if (realReviews.length > 0) {
    // ── KB-backed high-risk claim ──────────────────────────────────────
    // The only review is Policy Check's regulated-domain flag, and an approved
    // Knowledge Base source SUPPORTS the claim. The evidence lowers the risk to
    // Medium, but a human still signs off — the post is never auto-published.
    // Only semantically verified SUPPORT counts: a keyword-overlap fallback
    // (Groq unavailable) is not proof for a regulated claim.
    const onlyPolicyHighRisk = realReviews.every(
      (r) => r.agentKey === 'policy_check' && isPolicyHighRisk(r),
    );
    if (onlyPolicyHighRisk && kbVerified) {
      // Without the evidence this is the high-risk review scored below.
      const riskWithoutKb = Math.max(55, ...realReviews.map((r) => r.score));
      return {
        decision: 'REVIEW',
        possibilityKey: 'FACTUAL_CLAIM_KB_FOUND',
        reason: kbBackedReason(kbMatches, riskWithoutKb),
        risk: { level: 'Medium', score: KB_BACKED_RISK_SCORE, categories },
        knowledge,
        findings,
        kbBacked: true,
        riskWithoutKb,
      };
    }

    const isHighRisk =
      (policy?.verdict === 'REVIEW' && policy.details?.kind === 'high_risk') ||
      image?.verdict === 'REVIEW';
    const isClaimNoKb =
      hasClaim && !!evidence && !evidence.skipped && evidence.verdict === 'REVIEW';

    let possibilityKey = 'HIGH_RISK_CLAIM';
    if (isHighRisk) possibilityKey = 'HIGH_RISK_CLAIM';
    else if (isClaimNoKb) possibilityKey = 'FACTUAL_CLAIM_NO_KB';
    else if (approval?.verdict === 'REVIEW') possibilityKey = 'POLICY_VIOLATION';

    return {
      decision: 'REVIEW',
      possibilityKey,
      reason: realReviews.map((r) => r.reason).join(' | '),
      risk: {
        level: possibilityKey === 'HIGH_RISK_CLAIM' ? 'High' : 'Medium',
        score: Math.max(55, ...realReviews.map((r) => r.score)),
        categories,
      },
      knowledge,
      findings,
    };
  }

  // ── APPROVE: every agent passed ───────────────────────────────────────
  if (hasClaim && kbMatches.length > 0) {
    return {
      decision: 'APPROVE',
      possibilityKey: 'FACTUAL_CLAIM_KB_FOUND',
      reason: offLabels.length
        ? `All active agents passed. Claim is supported by the Knowledge Base.${offNote}`
        : 'All agents passed. Claim is supported by the Knowledge Base.',
      risk: { level: 'Low', score: 20, categories },
      knowledge,
      findings,
      // The chain saw no high-risk words, but the safety backstop may still
      // flag the claim (e.g. "best medicine for cancer"); callers then route
      // it to Medium review through isKbBackedReview.
      kbBacked: kbVerified || undefined,
      // Without the evidence the Evidence / KB Agent asks for review at 55.
      riskWithoutKb: kbVerified ? 55 : undefined,
    };
  }

  return {
    decision: 'APPROVE',
    possibilityKey: 'BASIC_POST',
    reason: offLabels.length
      ? `All active agents passed — no issues found by the checks that ran.${offNote}`
      : 'All agents passed — no policy, safety, approval-rule, image, claim, or platform issues.',
    risk: { level: 'Low', score: 10, categories },
    knowledge,
    findings,
  };
}

/** Map agent findings into the legacy `steps[]` trace the UI renders. */
export function findingsToSteps(findings: AgentFinding[]): { step: number; name: string; result: string }[] {
  return findings.map((f, i) => ({
    step: i + 1,
    name: f.label,
    // "Off — …" marks an agent an admin turned off; the Workflows run detail
    // keys its styling on this prefix.
    result: f.disabled
      ? `Off — ${f.reason}`
      : f.skipped ? `Skipped — ${f.reason}` : `${f.verdict} — ${f.reason}`,
  }));
}
