// ─────────────────────────────────────────────────────────────────────────────
// Agent 5 — Evidence / KB Agent
//
// Main purpose: substantiate the claims the General Content Agent found. Runs a
// two-stage Knowledge Base check:
//   Stage 1 — cheap word-overlap PRE-FILTER to narrow the field to plausibly
//             related sources (meaning-blind; never the final word).
//   Stage 2 — Groq semantic ENTAILMENT (SUPPORT / CONTRADICT / NEUTRAL). Only
//             SUPPORT counts as evidence.
//
//   • SUPPORT match found → PASS (claim is backed by approved knowledge)
//   • Groq unavailable → word-overlap fallback (candidates returned as matches)
//   • no word-overlap candidates at all → REVIEW (no KB evidence)
//
// This agent only runs when a claim is present, so it is invoked by the
// orchestrator rather than on every post.
// ─────────────────────────────────────────────────────────────────────────────

import type { AgentFinding, PostInput, ValidationAgent } from '../types';
import type { KnowledgeMatch } from '../../PostGovernanceService.types';
import { tokenize } from '../patterns';
import { verifyEvidence } from '../../EvidenceEntailmentService';
import { supabaseAdmin } from '../../../../shared/supabase';
import { logger } from '../../../../shared/logger';

export class EvidenceKBAgent implements ValidationAgent {
  readonly key = 'evidence_kb' as const;
  readonly label = 'Evidence / KB Agent';
  readonly artifact = 'claim';

  // Always "applies", but the orchestrator only invokes it when a claim exists.
  appliesTo(post: PostInput): boolean {
    return Boolean((post.content || post.description || '').trim());
  }

  async run(post: PostInput): Promise<AgentFinding> {
    const claimText = `${post.heading || ''} ${post.description || ''} ${post.content || ''}`.trim();
    const { matches, unapprovedTitles, verified } = await this.lookupKnowledgeBase(claimText, post.workspaceId);

    if (matches.length > 0) {
      return {
        agentKey: this.key,
        label: this.label,
        artifact: this.artifact,
        verdict: 'PASS',
        score: 20,
        reason: `Supporting evidence found in Knowledge Base (${matches.length} source(s)).`,
        categories: { factual_claim: true },
        evidence: matches,
        // kbVerified: the semantic check confirmed SUPPORT (false = keyword
        // fallback while Groq was unavailable).
        details: { kbStatus: 'Evidence found', kbVerified: verified },
      };
    }

    // A source that matches the claim exists but nobody has approved it yet —
    // say so, so the user knows approving it is what lets the KB count.
    const pending = unapprovedTitles.length
      ? `Matching Knowledge Base source not approved yet: ${unapprovedTitles.slice(0, 3).join(', ')}`
      : '';
    return {
      agentKey: this.key,
      label: this.label,
      artifact: this.artifact,
      verdict: 'REVIEW',
      score: 55,
      reason: pending
        ? `${pending}. Approve it to use it as evidence. Manual review required.`
        : 'No approved Knowledge Base source supports this claim. Manual review required.',
      categories: { factual_claim: true },
      evidence: [],
      details: {
        kbStatus: pending || 'No evidence found',
        ...(unapprovedTitles.length ? { unapprovedSources: unapprovedTitles } : {}),
      },
    };
  }

  /**
   * Look up the Knowledge Base for sources that genuinely SUPPORT the claim.
   * Word-overlap pre-filter → Groq semantic entailment. Fails safe to [] (no
   * evidence) whenever Groq is unavailable, so the claim is routed to review.
   *
   * Also returns `unapprovedTitles`: sources awaiting approval (ACTIVE /
   * REVIEW_REQUIRED) that share claim words with the post. They are never
   * evidence; they only explain why the KB did not help.
   */
  private async lookupKnowledgeBase(
    content: string,
    workspaceId: string,
  ): Promise<{ matches: KnowledgeMatch[]; unapprovedTitles: string[]; verified: boolean }> {
    const none = { matches: [] as KnowledgeMatch[], unapprovedTitles: [] as string[], verified: false };
    try {
      const { data: allSources } = await supabaseAdmin
        .from('knowledge_sources')
        .select('id, title, content, metadata, status')
        .eq('workspace_id', workspaceId)
        .limit(50);

      const USABLE_STATUSES = ['APPROVED'];
      const AWAITING_APPROVAL = ['ACTIVE', 'REVIEW_REQUIRED'];
      const statusOf = (s: any) => String(s.status || '').toUpperCase();
      const sources = (allSources || []).filter((s: any) => USABLE_STATUSES.includes(statusOf(s)));
      const awaiting = (allSources || []).filter((s: any) => AWAITING_APPROVAL.includes(statusOf(s)));
      if (sources.length === 0 && awaiting.length === 0) return none;

      // Use only true function words as stopwords — NOT business/content words like
      // "best", "company", "world" which are meaningful for KB evidence matching.
      const KB_STOPWORDS = new Set([
        'the', 'and', 'for', 'are', 'with', 'this', 'that', 'from', 'your', 'you', 'our',
        'they', 'them', 'their', 'there', 'here', 'will', 'has', 'have', 'had', 'was', 'were',
        'what', 'when', 'which', 'who', 'into', 'than', 'then', 'about', 'after', 'before',
        'while', 'been', 'being', 'such', 'some', 'any', 'all', 'can', 'could', 'would',
        'should', 'may', 'might', 'must', 'not', 'but', 'yet', 'its', 'also', 'more', 'most',
        'very', 'just', 'only', 'over', 'under', 'each', 'every', 'these', 'those', 'how',
      ]);
      // Include 3-char words (e.g. brand names like "tcs") for matching
      const contentWords = [
        ...new Set(tokenize(content).filter((w) => w.length > 2 && !KB_STOPWORDS.has(w))),
      ];
      const namedEntities = [
        ...new Set(
          (content.match(/\b[A-Z][A-Za-z0-9'&-]{2,}\b/g) || [])
            .map((w) => w.toLowerCase())
            .filter((w) => !KB_STOPWORDS.has(w)),
        ),
      ];

      // Sources awaiting approval that clearly share the claim's words (at
      // least two, or every word of a short claim). Word overlap only — no
      // Groq call, since they cannot count as evidence anyway.
      const minShared = Math.min(2, contentWords.length);
      const unapprovedTitles = minShared === 0 ? [] : awaiting
        .filter((src: any) => {
          const srcText = ((src.content || '') + ' ' + (src.title || '')).toLowerCase();
          return contentWords.filter((w) => srcText.includes(w)).length >= minShared;
        })
        .map((src: any) => String(src.title || 'Untitled'));

      // ── Stage 1: cheap word-overlap PRE-FILTER ───────────────────────
      const candidates: Array<{ src: any; match: KnowledgeMatch }> = [];
      for (const src of sources) {
        const srcText = ((src.content || '') + ' ' + (src.title || '')).toLowerCase();
        const matchCount = contentWords.filter((w) => srcText.includes(w)).length;
        const relevant =
          contentWords.length > 0 && (matchCount >= 1 || namedEntities.length > 0);
        if (relevant) {
          const meta = src.metadata || {};
          const matchAction = meta.match_action || meta.default_match_action || 'review';
          candidates.push({
            src,
            match: {
              id: src.id,
              title: src.title || 'Untitled',
              citation_reference: meta.citation_reference || meta.citation || undefined,
              match_action: matchAction as 'approve' | 'review' | 'block',
            },
          });
        }
      }
      if (candidates.length === 0) return { matches: [], unapprovedTitles, verified: false };

      // ── Stage 2: Groq semantic ENTAILMENT verification ───────────────
      const verdicts = await verifyEvidence(
        content,
        candidates.map((c) => ({
          id: c.src.id,
          title: c.src.title || '',
          content: c.src.content || '',
        })),
      );

      // Groq unavailable — fall back to word-overlap candidates so the feature
      // works even without semantic verification. The post still goes to REVIEW
      // unless every other agent passes, matching approved KB source by keyword.
      if (verdicts === null) {
        logger.warn(
          { candidateCount: candidates.length },
          '[evidence-kb-agent] semantic verification unavailable — using word-overlap fallback',
        );
        // verified: false — keyword overlap is not proof, so it must never lower
        // the risk of a high-risk claim (see the orchestrator's KB-backed rule).
        return { matches: candidates.map((c) => c.match), unapprovedTitles, verified: false };
      }

      return {
        matches: candidates
          .filter((c) => verdicts.get(c.src.id)?.relation === 'SUPPORT')
          .map((c) => c.match),
        unapprovedTitles,
        verified: true,
      };
    } catch (err) {
      logger.warn({ err }, '[evidence-kb-agent] KB lookup failed');
      return none;
    }
  }
}
