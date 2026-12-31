/**
 * Tenant-scoped, versioned glossary / protected terminology (spec §07, §15).
 *
 * Lifecycle: a brand steward PROPOSES an entry; a DIFFERENT authorised user
 * APPROVES it (no self-approval). Only APPROVED entries affect translation.
 * Entries are never edited in place — a change is a new version that
 * supersedes the previous one.
 *
 *  - do_not_translate: the term is protected and passed through verbatim.
 *  - target_term:      the term is protected, then replaced by the approved
 *                      target-language term after translation.
 */
import { randomUUID } from 'crypto';
import { ApiError } from '../../../shared/i18nfx/errors';
import type { Principal } from '../../../shared/i18nfx/permissions';

export interface GlossaryEntry {
  entry_id: string;
  workspace_id: string;
  source_lang: string;            // '*' = all languages
  target_lang: string;            // '*' = all languages
  source_term: string;
  target_term: string | null;     // null with do_not_translate
  do_not_translate: boolean;
  context: string | null;
  version: number;
  status: 'PROPOSED' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED';
  proposed_by: string;
  approved_by: string | null;
  supersedes_id: string | null;
  created_at: string;
}

const entries: GlossaryEntry[] = [];

const STEWARDS = ['WORKSPACE_OWNER', 'ADMIN', 'BRAND_REVIEWER', 'GOVERNANCE_ADMIN'];
function isSteward(p: Principal) { return p.isSuperadmin || STEWARDS.includes(p.role); }

export function listGlossary(p: Principal): GlossaryEntry[] {
  return entries.filter(e => e.workspace_id === p.workspaceId && e.status !== 'SUPERSEDED').map(e => ({ ...e }));
}

export function proposeEntry(p: Principal, body: Record<string, unknown>): GlossaryEntry {
  if (!isSteward(p)) throw new ApiError('FORBIDDEN', 'Only brand stewards may propose glossary entries');
  const fields: Record<string, string> = {};
  const source_term = typeof body.source_term === 'string' ? body.source_term.trim() : '';
  if (!source_term || source_term.length > 120) fields.source_term = 'required_max_120';
  const dnt = body.do_not_translate === true;
  const target_term = typeof body.target_term === 'string' ? body.target_term.trim() : null;
  if (!dnt && (!target_term || target_term.length > 120)) fields.target_term = 'required_unless_do_not_translate';
  const source_lang = typeof body.source_lang === 'string' ? body.source_lang : '*';
  const target_lang = typeof body.target_lang === 'string' ? body.target_lang : '*';
  if (!/^(\*|[a-z]{2})$/.test(source_lang)) fields.source_lang = 'iso_639_1_or_*';
  if (!/^(\*|[a-z]{2})$/.test(target_lang)) fields.target_lang = 'iso_639_1_or_*';
  if (Object.keys(fields).length) throw new ApiError('VALIDATION_FAILED', 'Invalid glossary entry', { fields });

  const prior = entries.find(e => e.workspace_id === p.workspaceId && e.source_term === source_term
    && e.source_lang === source_lang && e.target_lang === target_lang && e.status === 'APPROVED');
  const entry: GlossaryEntry = {
    entry_id: randomUUID(), workspace_id: p.workspaceId, source_lang, target_lang, source_term,
    target_term: dnt ? null : target_term, do_not_translate: dnt,
    context: typeof body.context === 'string' ? body.context.slice(0, 500) : null,
    version: (prior?.version ?? 0) + 1, status: 'PROPOSED', proposed_by: p.userId, approved_by: null,
    supersedes_id: prior?.entry_id ?? null, created_at: new Date().toISOString(),
  };
  entries.push(entry);
  return { ...entry };
}

export function decideEntry(p: Principal, entryId: string, decision: 'APPROVED' | 'REJECTED'): GlossaryEntry {
  if (!isSteward(p)) throw new ApiError('FORBIDDEN', 'Only brand stewards may approve glossary entries');
  const e = entries.find(x => x.entry_id === entryId && x.workspace_id === p.workspaceId);
  if (!e) throw new ApiError('NOT_FOUND', 'Glossary entry not found');
  if (e.status !== 'PROPOSED') throw new ApiError('STALE', 'Entry is no longer pending');
  if (e.proposed_by === p.userId) throw new ApiError('FORBIDDEN', 'The proposer cannot approve their own glossary entry');
  e.status = decision;
  e.approved_by = p.userId;
  if (decision === 'APPROVED' && e.supersedes_id) {
    const old = entries.find(x => x.entry_id === e.supersedes_id);
    if (old) old.status = 'SUPERSEDED';
  }
  return { ...e };
}

/** Approved entries applicable to a pair, plus a stable version stamp for evidence/dedup. */
export function activeGlossary(workspaceId: string, source: string, target: string) {
  const list = entries.filter(e => e.workspace_id === workspaceId && e.status === 'APPROVED'
    && (e.source_lang === '*' || e.source_lang === source) && (e.target_lang === '*' || e.target_lang === target));
  const version = list.length ? list.map(e => `${e.entry_id.slice(0, 8)}v${e.version}`).sort().join(',') : 'none';
  return { entries: list, version };
}

export function __resetGlossaryForTests() { entries.length = 0; }
