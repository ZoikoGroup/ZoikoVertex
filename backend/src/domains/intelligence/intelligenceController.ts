 
import { Response, NextFunction } from 'express';
import { logger } from '../../shared/logger';
import { AuthRequest } from '../../shared/authMiddleware';
import { logToDatabase } from '../../shared/databaseLogger';
import { validateAgentCanAct } from './agentRegistry';
import { GovernedModelGate } from '../../modules/prompts/GovernedModelGate';
import { logAgentRun } from './agentRunLogger';
import { KnowledgeController } from '../../modules/knowledge/knowledgeController';
import { supabaseAdmin } from '../../shared/supabase';
import { evaluatePayloadAgainstPolicies } from '../governance/policyController';
import { trackUsage } from '../monitoring/usageController';
import { extractJsonObject, AiJsonError } from './groqJson';
import { rulesPromptLines, CaptionItem } from './platformRules';
import { applyCaptionRules, RepairFn } from './captionCompliance';
import { aiChat, aiCandidates, visionMessage, primaryModel, AiUnavailableError } from '../../shared/ai/aiRouter';

const STYLE_RULES: Record<string, string> = {
  "MrBeast": "High-energy hooks and curiosity-driven viral pacing.",
  "Alex Hormozi": "Authority tone, aggressive hooks, short sentences.",
  "Apple": "Minimal premium storytelling.",
  "Nike": "Bold motivational emotional tone.",
  "Startup Founder": "Authentic build-in-public style.",
  "Minimal Creator": "Clean concise creator captions."
};

export const analyzeImage = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { imageBase64 } = req.body;
    const userId = req.user?.id;

    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    const agentCheck = validateAgentCanAct('agent-content-gen-v1', 'content_generation');
    if (!agentCheck.allowed) {
      return res.status(403).json({ error: 'Agent not authorized', reason: agentCheck.reason });
    }

    if (!imageBase64) {
      return res.status(400).json({ success: false, message: 'Missing image' });
    }
    if (aiCandidates('vision').length === 0) {
      return res.status(503).json({ success: false, error: 'Image AI is not configured (GROQ_API_KEY / GEMINI_API_KEY).' });
    }

    const INLINE_VISION_PROMPT = "Extract text and summarize this image for a social media story. Focus on key themes and mood. Keep it concise.";
    let analyzeImageTokens = 0;
    let analyzeModel = primaryModel('vision');

    // The AI router picks a live vision model (Gemini / Groq) and falls back automatically.
    const callVision = async (textPrompt: string): Promise<string> => {
      try {
        const r = await aiChat({ role: 'vision', label: 'image_summary', messages: [visionMessage(textPrompt, imageBase64)], temperature: 0, maxTokens: 1024 });
        analyzeImageTokens += r.tokens;
        analyzeModel = `${r.provider}:${r.model}`;
        return r.content;
      } catch (err) {
        logger.warn({ err: (err as Error).message }, '[Intelligence] Vision analysis failed on every model');
        return '';
      }
    };

    // Phase 4.E — prefer the governed 'vision_image_summary' prompt; on governance
    // block, audited fallback (fail-closed in production when PROMPT_GOVERNANCE_ENFORCED).
    let analysis: string;
    const governedVision = await GovernedModelGate.execute({
      useCaseKey: 'vision_image_summary',
      workspaceId: (req.user?.workspace_id as string) || '',
      variables: {},
      modelProvider: 'groq',
      actorId: userId,
      invoke: callVision,
    });
    if (governedVision.ok) {
      analysis = governedVision.output || '';
    } else {
      await GovernedModelGate.legacyInlineFallback('vision_image_summary', req.user?.workspace_id as string | undefined, `governed prompt unavailable: ${governedVision.code}`);
      analysis = await callVision(INLINE_VISION_PROMPT);
    }
    if (!analysis) {
      return res.status(200).json({ success: false, error: 'Vision analysis is currently unavailable. The image AI service is not responding.' });
    }
    await logToDatabase('info', 'AI', `Vision analysis completed for user ${userId}`, { userId, agent_id: 'agent-content-gen-v1', agent_contract_version: 'v1' });

    const analyzeWorkspaceId = req.user?.workspace_id as string | undefined;
    if (analyzeWorkspaceId) {
      const qty = analyzeImageTokens > 0 ? analyzeImageTokens : 512;
      trackUsage({ workspaceId: analyzeWorkspaceId, resourceType: 'AI_TOKENS', quantity: qty, costUsd: qty * 0.0000001, unit: 'tokens', referenceType: 'image_analysis', metadata: { model: analyzeModel, estimated: analyzeImageTokens === 0 } });
    }

    // Tier-0 Safety Layer: evaluate analysis output against active policies
    if (analyzeWorkspaceId) {
      const safetyCheck = await evaluatePayloadAgainstPolicies({ analysis }, analyzeWorkspaceId);
      if (['block', 'quarantine', 'hold_for_review'].includes(safetyCheck.outcome)) {
        logger.warn({ outcome: safetyCheck.outcome, rule: safetyCheck.rule_id }, '[Safety Layer] Image analysis output blocked by active policy.');
        return res.status(403).json({
          success: false,
          error: 'Safety Layer Interception: Analysis output violated active policies.',
          reason: safetyCheck.reason,
          outcome: safetyCheck.outcome,
          rule_id: safetyCheck.rule_id,
        });
      }
    }

    res.status(200).json({ success: true, analysis });
  } catch (err) {
    next(err);
  }
};

export const generateContent = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const startedAt = Date.now();
  try {
    const { topic, contentType, platforms, length, tone, useEmojis, styleMode, imageBase64 } = req.body;
    const userId = req.user?.id;

    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    const agentCheck = validateAgentCanAct('agent-content-gen-v1', 'content_generation');
    if (!agentCheck.allowed) {
      return res.status(403).json({ error: 'Agent not authorized', reason: agentCheck.reason });
    }

    let imageAnalysis = "";
    
    // Phase 0: Vision Analysis if image provided
    if (imageBase64 && aiCandidates('vision').length > 0) {
      try {
        const INLINE_STORY_PROMPT = "Analyze this image for storytelling context. Extract meaningful text if present, otherwise describe the mood, scene, and emotional depth. Be concise and story-ready.";
        let storyVisionTokens = 0;
        let storyModel = primaryModel('vision');
        const callVision = async (textPrompt: string): Promise<string> => {
          try {
            const r = await aiChat({ role: 'vision', label: 'story_context', messages: [visionMessage(textPrompt, imageBase64)], temperature: 0, maxTokens: 1024 });
            storyVisionTokens += r.tokens;
            storyModel = `${r.provider}:${r.model}`;
            logger.info(`[Intelligence] Image analysis completed with ${storyModel}`);
            return r.content;
          } catch (err) {
            logger.warn({ err: (err as Error).message }, '[Intelligence] Vision unavailable — continuing without image context');
            return '';
          }
        };
        const governedStory = await GovernedModelGate.execute({
          useCaseKey: 'vision_story_context',
          workspaceId: (req.user?.workspace_id as string) || '',
          variables: {},
          modelProvider: 'groq',
          actorId: userId,
          invoke: callVision,
        });
        if (governedStory.ok) {
          imageAnalysis = governedStory.output || '';
        } else {
          await GovernedModelGate.legacyInlineFallback('vision_story_context', req.user?.workspace_id as string | undefined, `governed prompt unavailable: ${governedStory.code}`);
          imageAnalysis = await callVision(INLINE_STORY_PROMPT);
        }
        const storyWsId = req.user?.workspace_id as string | undefined;
        if (storyWsId) {
          const qty = storyVisionTokens > 0 ? storyVisionTokens : 512;
          trackUsage({ workspaceId: storyWsId, resourceType: 'AI_TOKENS', quantity: qty, costUsd: qty * 0.0000001, unit: 'tokens', referenceType: 'story_vision', metadata: { model: storyModel, estimated: storyVisionTokens === 0 } });
        }
      } catch (err) {
        logger.warn({ err }, '[Intelligence] Vision analysis failed — continuing without image context');
      }
    }

    if (aiCandidates('text').length === 0) {
      logger.error('[Intelligence] No AI provider key configured');
      return res.status(503).json({ success: false, error: 'AI service unavailable — no AI provider key configured' });
    }
    
    const selectedStyleRules = styleMode ? STYLE_RULES[styleMode] : "";

    // ─── Fetch Org Knowledge Context ─────────────────────────────────────────
    let knowledgeContextBlock = "";
    try {
      const { data: member } = await supabaseAdmin
        .from('workspace_members')
        .select('workspaces(org_id)')
        .eq('user_id', userId)
        .maybeSingle();
      const orgId = (member?.workspaces as any)?.org_id;
      if (orgId) {
        const ctx = await KnowledgeController.buildAIContextForOrg(orgId);
        const blocks: string[] = [];

        if (ctx.brand_voice && ctx.brand_voice.length > 0) {
          const voiceText = ctx.brand_voice.map((v: any) => `- [${v.title}]: ${v.guideline}`).join('\n');
          blocks.push(`BRAND VOICE & TONE GUIDELINES (MUST FOLLOW):\n${voiceText}`);
        }

        if (ctx.brand_visual) {
          const v = ctx.brand_visual;
          const visualLines = [
            v.primary_color ? `  Primary Color: ${v.primary_color}` : null,
            v.secondary_color ? `  Secondary Color: ${v.secondary_color}` : null,
            v.font_family ? `  Brand Fonts: ${v.font_family}` : null,
            v.visual_style ? `  Visual Style: ${v.visual_style}` : null,
          ].filter(Boolean);
          if (visualLines.length > 0) {
            blocks.push(`BRAND VISUAL IDENTITY (for reference in image prompts and style):\n${visualLines.join('\n')}`);
          }
        }

        if (ctx.sop_rules && ctx.sop_rules.length > 0) {
          const sopText = ctx.sop_rules.map((s: any) => `- [${s.title}]: ${s.rule}`).join('\n');
          blocks.push(`OPERATIONAL RULES & SOPs (MUST COMPLY):\n${sopText}`);
        }

        if (ctx.ai_library && ctx.ai_library.length > 0) {
          const libText = ctx.ai_library.map((l: any) => `- [${l.title}]: ${l.content}`).join('\n');
          blocks.push(`KNOWLEDGE LIBRARY (use for factual accuracy):\n${libText}`);
        }

        if (blocks.length > 0) {
          knowledgeContextBlock = `
\n\n═══════════════════════════════════════════════
ORGANIZATION KNOWLEDGE BASE CONTEXT
The following rules and guidelines are MANDATORY and must override any generic defaults.
═══════════════════════════════════════════════
${blocks.join('\n\n')}
═══════════════════════════════════════════════`;
          logger.info({ orgId, blocks: blocks.length }, '[Intelligence] Knowledge context injected into prompt');
        }
      }
    } catch (kbErr) {
      // Non-fatal: if KB fetch fails, proceed without knowledge context
      logger.warn({ kbErr }, '[Intelligence] Could not fetch knowledge context, proceeding without it');
    }

    logger.info({ topic, length, tone, styleMode }, '[Intelligence] Generating content via Groq');
    await logToDatabase('info', 'AI', `Generating post via Groq for topic: ${topic}`, { topic, platforms, tone, styleMode, userId, agent_id: 'agent-content-gen-v1', agent_contract_version: 'v1' });

    // ─── BUILD SEPARATE SYSTEM & USER PROMPTS ────────────────────────────────
    // System instructions + knowledge context go in the system role message.
    // Only user-supplied values go in the user role message.
    // This prevents prompt injection from exfiltrating workspace knowledge.
    const systemPrompt = [
      'Act as a World-Class Social Media Strategist and Copywriter.',
      'Your goal is to generate UNIQUE, high-converting content for each platform.',
      knowledgeContextBlock,
      '',
      'PLATFORM GOVERNANCE & CONSTRAINTS (2026 STANDARDS):',
      // Generated from the same table the server enforces (platformRules.ts).
      ...rulesPromptLines(),
      '',
      'WRITING RULES:',
      '1. MANDATORY: Every platform in TARGETED_PLATFORMS MUST have a unique caption. NO REPEATS.',
      '2. MANDATORY: You MUST provide the specific number of hashtags defined in the GOVERNANCE section. NEVER leave the \'hashtags\' array empty unless specified (e.g. Threads).',
      '3. STRICT LENGTH LIMITS: You MUST strictly count characters for every platform. Ensure the caption length falls exactly within the specified character ranges (e.g., Facebook 40-120 chars). Do not exceed the maximum character limits under any circumstances.',
      '4. NO INLINE HASHTAGS: DO NOT include ANY hashtags inside the "caption" string itself. Place all hashtags EXCLUSIVELY in the "hashtags" array. The system will append them automatically.',
      '5. Hook Strength: Start with a viral-style hook (< 10 words).',
      '6. Formatting: Use line breaks for readability. Ensure CTAs are platform-appropriate.',
      '',
      'RESPONSE FORMAT (STRICT JSON):',
      '{',
      '  "analysis": { "target_audience": "string", "strategic_hook": "string" },',
      '  "universal": { "caption": "string", "hashtags": ["string"] },',
      '  "platforms": {',
      '    "Instagram": { "caption": "string", "hashtags": ["string"] },',
      '    "Facebook": { "caption": "string", "hashtags": ["string"] },',
      '    "X": { "caption": "string", "hashtags": ["string"] },',
      '    "LinkedIn": { "caption": "string", "hashtags": ["string"] },',
      '    "Threads": { "caption": "string", "hashtags": ["string"] },',
      '    "Pinterest": { "caption": "string", "hashtags": ["string"] }',
      '  },',
      '  "metrics": { "viral_score": number, "sentiment_score": number },',
      '  "scheduling": { "suggested_times": [ { "hour": number, "minute": number, "label": "string" } ] }',
      '}',
    ].filter(Boolean).join('\n');

    // User role message contains ONLY user-supplied values
    const userPrompt = [
      `TOPIC: "${topic}"`,
      imageAnalysis ? `IMAGE_CONTEXT: "${imageAnalysis}"` : null,
      `CONTENT_CATEGORY: "${contentType}"`,
      `TARGETED_PLATFORMS: ${platforms.join(', ')}`,
      `TONE: "${tone}"`,
      selectedStyleRules ? `STYLE: "${selectedStyleRules}"` : null,
      `EMOJIS: ${useEmojis ? 'Enabled' : 'Disabled'}`,
    ].filter(Boolean).join('\n');

    const captionWsId = req.user?.workspace_id as string | undefined;
    const captionCap: { tokens: number; model: string } = { tokens: 0, model: primaryModel('text') };
    // Single-arg variant used by GovernedModelGate (governed prompt already
    // contains full context). The governed prompt is sent as a user message.
    // completeJson retries / salvages when the model returns invalid JSON (Groq 400
    // json_validate_failed), so one bad sample no longer fails the request.
    // The AI router picks a live model and falls back across providers; JSON is
    // validated, salvaged and retried (see shared/ai/aiRouter + groqJson).
    const callCaptionModel = async (governedPrompt: string): Promise<string> => {
      const r = await aiChat({ role: 'text', label: 'caption', json: true, temperature: 0.8,
        messages: [{ role: "user", content: governedPrompt }] });
      captionCap.tokens = r.tokens;
      captionCap.model = `${r.provider}:${r.model}`;
      return r.content;
    };

    // Phase 4.E — prefer the governed 'social_caption_generation' prompt (its
    // knowledge_context + image_context + style are passed as variables so the
    // 6-platform JSON contract is preserved). On governance block, audited
    // fallback (fail-closed in production when PROMPT_GOVERNANCE_ENFORCED) to the
    // inline prompt. Model is not called unless the resolver succeeds first.
    let text: string;
    const governedCaption = await GovernedModelGate.execute({
      useCaseKey: 'social_caption_generation',
      workspaceId: captionWsId || '',
      variables: {
        topic,
        content_category: contentType,
        tone,
        length,
        audience: (req.body.audience as string) || '',
        style: selectedStyleRules,
        emojis: useEmojis ? 'Enabled' : 'Disabled',
        platforms: Array.isArray(platforms) ? platforms.join(', ') : String(platforms ?? ''),
        knowledge_context: knowledgeContextBlock,
        image_context: imageAnalysis || 'None',
      },
      modelProvider: 'groq',
      actorId: userId,
      invoke: callCaptionModel,
    });
    if (governedCaption.ok) {
      text = governedCaption.output || '';
    } else {
      await GovernedModelGate.legacyInlineFallback('social_caption_generation', captionWsId, `governed prompt unavailable: ${governedCaption.code}`);
      // Fallback: send system instructions + KB context as system role, user input
      // as user role. This separates workspace knowledge from user-controlled
      // input, preventing prompt injection from exfiltrating the KB.
      const fallback = await aiChat({ role: 'text', label: 'caption', json: true, temperature: 0.8,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ] });
      captionCap.tokens = fallback.tokens;
      captionCap.model = `${fallback.provider}:${fallback.model}`;
      text = fallback.content;
    }
    if (!text) throw new Error('AI response was empty');

    // Governed output is normally clean JSON already; extract defensively either way.
    const parsed = extractJsonObject(text) as Record<string, any> | null;
    if (!parsed) throw new AiJsonError();

    // ─── Tier-0 Safety Layer: Guardrail Interception ────────────────────────
    const workspaceId = req.user?.workspace_id || '00000000-0000-0000-0000-000000000000';
    const safetyCheck = await evaluatePayloadAgainstPolicies(parsed, workspaceId);

    if (['block', 'quarantine', 'hold_for_review'].includes(safetyCheck.outcome)) {
      logger.warn({ outcome: safetyCheck.outcome, rule: safetyCheck.rule_id }, '[Safety Layer] Payload intercepted and blocked by active policy.');
      return res.status(403).json({
        success: false,
        error: 'Safety Layer Interception: Content violated active policies.',
        reason: safetyCheck.reason,
        outcome: safetyCheck.outcome,
        rule_id: safetyCheck.rule_id
      });
    }
    // ────────────────────────────────────────────────────────────────────────

    // ─── Platform rules: enforced in code for every model ────────────────────
    // Automatic fixes → one AI rewrite of only the failing platforms (if time
    // allows) → guaranteed final step. Nothing outside the limits is returned.
    const targetPlatforms: string[] = Array.isArray(platforms) ? platforms.map(String) : [];
    const repair: RepairFn = async (failing) => {
      // Requests sit behind Cloudflare (100 s): only rewrite if there is time left.
      const remaining = 80_000 - (Date.now() - startedAt);
      if (remaining < 8_000) return null;
      const lines = failing.map(f =>
        `- ${f.rule.name}: caption ${f.rule.minChars}-${f.rule.maxChars} characters (hashtags not counted), ${f.rule.minTags}-${f.rule.maxTags} hashtags. Problem: ${f.problems.join("; ")}. Current caption: ${JSON.stringify(f.current.caption)}`);
      const r = await aiChat({
        role: 'text', label: 'caption_repair', json: true, temperature: 0.4,
        budgetMs: Math.min(25_000, remaining),
        messages: [
          { role: 'system', content: [
            'You fix social media captions so they meet exact platform rules.',
            'Rewrite ONLY the platforms listed. Keep the meaning, tone and language of the current caption.',
            'Count characters carefully. Never put hashtags inside the caption; list them in "hashtags".',
            'Respond as JSON: {"platforms": {"<Platform>": {"caption": "string", "hashtags": ["string"]}}}',
          ].join('\n') },
          { role: 'user', content: [`TOPIC: ${JSON.stringify(String(topic ?? ''))}`, `TONE: ${JSON.stringify(String(tone ?? ''))}`, `EMOJIS: ${useEmojis ? 'Enabled' : 'Disabled'}`, 'PLATFORMS TO FIX:', ...lines].join('\n') },
        ],
      });
      const fixed = (r.json ?? extractJsonObject(r.content)) as { platforms?: Record<string, Partial<CaptionItem>> } | null;
      return fixed?.platforms ?? null;
    };
    const compliant = await applyCaptionRules(
      { universal: parsed.universal, platforms: parsed.platforms },
      { platforms: targetPlatforms, topic: String(topic ?? ''), category: contentType ? String(contentType) : undefined, emojis: !!useEmojis, repair },
    );
    if (Object.keys(compliant.report.fixed).length || compliant.report.rewritten.length || compliant.report.finalized.length) {
      logger.info({ report: compliant.report, model: captionCap.model }, '[Captions] Platform rules applied');
    }

    const universalCaption = compliant.universal.caption;
    const universalHashtags = compliant.universal.hashtags.join(' ');

    res.status(200).json({
      success: true,
      description: universalCaption + '\n\n' + universalHashtags,
      platform_content: compliant.platforms,
      suggestedTimes: formatTimes(parsed.scheduling?.suggested_times || []),
      metadata: {
        target_audience: parsed.analysis?.target_audience || "General",
        sentiment_score: parsed.metrics?.sentiment_score || 0.5,
        viral_score: parsed.metrics?.viral_score || 50
      }
    });

    await logAgentRun('agent-content-gen-v1', 'content_generation', userId, 'SUCCESS', { topic, platforms });

    // Track AI token usage (non-blocking)
    const tokens = captionCap.tokens;
    if (tokens > 0 && workspaceId && workspaceId !== '00000000-0000-0000-0000-000000000000') {
      trackUsage({
        workspaceId,
        resourceType: 'AI_TOKENS',
        quantity: tokens,
        costUsd: tokens * 0.0000001, // ~$0.0001 per 1k tokens (Groq llama-3.3-70b)
        unit: 'tokens',
        referenceType: 'content_generation',
        metadata: { model: captionCap.model, topic },
      });
    }
  } catch (error) {
    const userId = (req as AuthRequest).user?.id ?? 'unknown';
    await logAgentRun('agent-content-gen-v1', 'content_generation', userId, 'FAILURE', { error: String(error) });
    if (error instanceof AiJsonError || error instanceof AiUnavailableError) {
      return res.status(error.status).json({ success: false, error: error.message });
    }
    next(error);
  }
};

interface SuggestedHour {
  hour: number;
  minute: number;
  label: string;
}

const formatTimes = (hours: SuggestedHour[]) => {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const dateStr = tomorrow.toISOString().split('T')[0];
  
  return (hours || []).map(sh => ({
    time: `${dateStr} ${sh.hour.toString().padStart(2, '0')}:${sh.minute.toString().padStart(2, '0')}:00`,
    label: sh.label
  }));
};


export const generateAdCopy = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { prompt, lengthInstructions } = req.body;
    const userId = req.user?.id;

    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    if (aiCandidates('text').length === 0) {
      return res.status(503).json({ success: false, error: 'AI service unavailable — no AI provider key configured' });
    }

    const systemPrompt = `You are a World-Class Copywriter for marketing campaigns.
The user will provide a product idea or description.
Your goal is to generate compelling, high-converting ad copy for this product.
${lengthInstructions ? `IMPORTANT: Follow these length instructions strictly: ${lengthInstructions}` : ''}
Do not include conversational filler like "Here is your copy". Just output the copy directly.`;

    const { content: copy } = await aiChat({ role: 'text', label: 'ad_copy', temperature: 0.7,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: prompt }
      ] });

    res.status(200).json({
      success: true,
      copy
    });
  } catch (error) {
    logger.error({ error }, '[Intelligence] generateAdCopy failed');
    if (error instanceof AiUnavailableError) {
      return res.status(error.status).json({ success: false, error: error.message });
    }
    next(error);
  }
};
