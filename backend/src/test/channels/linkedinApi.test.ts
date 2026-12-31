import { describe, it, expect, vi } from 'vitest';

vi.mock('../../shared/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import {
  LI_VERSION, parseCommentUrn, commentUrnOf, listOrgPosts, listComments, createComment, deleteComment,
  postStatistics, lookupOrganizations, actorDisplayName,
} from '../../domains/channels/linkedinApi';

const ORG = 'urn:li:organization:12345';
const POST = 'urn:li:share:7100000000000000001';

function res(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  const payload = status === 204 ? null : typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(payload, { status, headers });
}
const lastCall = (f: any) => ({ url: String(f.mock.calls.at(-1)[0]), init: f.mock.calls.at(-1)[1] });

describe('LinkedIn API helpers', () => {
  it('uses a current YYYYMM version (not the retired 202406)', () => {
    expect(LI_VERSION).toMatch(/^\d{6}$/);
    expect(Number(LI_VERSION)).toBeGreaterThan(202501);
  });

  it('parses and builds comment URNs', () => {
    expect(parseCommentUrn('urn:li:comment:(urn:li:activity:111,222)')).toEqual({ parent: 'urn:li:activity:111', id: '222' });
    expect(parseCommentUrn('urn:li:comment:(urn:li:ugcPost:9,8)')).toEqual({ parent: 'urn:li:ugcPost:9', id: '8' });
    expect(parseCommentUrn('222')).toBeNull();
    expect(parseCommentUrn('urn:li:comment:(bad)')).toBeNull();
    expect(commentUrnOf({ id: '555' }, POST)).toBe(`urn:li:comment:(${POST},555)`);
    expect(commentUrnOf({ id: '555', $URN: 'urn:li:comment:(urn:li:activity:1,555)' }, POST)).toBe('urn:li:comment:(urn:li:activity:1,555)');
  });

  it('lists org posts with the author finder (q=author, FINDER header, versioned)', async () => {
    const f = vi.fn().mockResolvedValue(res(200, { elements: [{ id: POST }] }));
    const r = await listOrgPosts(ORG, 'tok', 20, f);
    expect(r.ok).toBe(true);
    const { url, init } = lastCall(f);
    expect(url).toContain('/rest/posts?author=urn%3Ali%3Aorganization%3A12345&q=author&count=20');
    expect(init.headers['X-RestLi-Method']).toBe('FINDER');
    expect(init.headers['LinkedIn-Version']).toBe(LI_VERSION);
    expect(init.headers['X-Restli-Protocol-Version']).toBe('2.0.0');
    expect(init.headers.Authorization).toBe('Bearer tok');
  });

  it('reads comments from socialActions/{post}/comments and treats 404 as no comments', async () => {
    const f = vi.fn().mockResolvedValue(res(200, { elements: [{ id: '1', actor: 'urn:li:person:a', message: { text: 'hi' } }] }));
    const r = await listComments(POST, 'tok', 50, f);
    expect(lastCall(f).url).toBe(`https://api.linkedin.com/rest/socialActions/${encodeURIComponent(POST)}/comments?count=50`);
    expect(r.ok && r.data.elements).toHaveLength(1);

    const f404 = vi.fn().mockResolvedValue(res(404, { message: 'Not Found' }));
    const r404 = await listComments(POST, 'tok', 50, f404);
    expect(r404).toMatchObject({ ok: true, data: { elements: [] } });
  });

  it('reports permission and server errors as failures (never success)', async () => {
    const f403 = vi.fn().mockResolvedValue(res(403, { message: 'Not enough permissions' }));
    const r = await listComments(POST, 'tok', 50, f403);
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.error.permission_denied).toBe(true); expect(r.error.message).toContain('Not enough permissions'); }

    const f500 = vi.fn().mockResolvedValue(res(500, 'boom'));
    const r2 = await listOrgPosts(ORG, 'tok', 20, f500);
    expect(r2.ok).toBe(false);

    const fNet = vi.fn().mockRejectedValue(new Error('ECONNRESET'));
    const r3 = await listOrgPosts(ORG, 'tok', 20, fNet);
    expect(r3).toMatchObject({ ok: false, error: { status: 0 } });
  });

  it('creates a top-level comment as the Page', async () => {
    const f = vi.fn().mockResolvedValue(res(201, '', { 'x-restli-id': '777' }));
    const r = await createComment({ orgUrn: ORG, postUrn: POST, text: 'Thanks!' }, 'tok', f);
    const { url, init } = lastCall(f);
    expect(init.method).toBe('POST');
    expect(url).toBe(`https://api.linkedin.com/rest/socialActions/${encodeURIComponent(POST)}/comments`);
    expect(JSON.parse(init.body)).toEqual({ actor: ORG, object: POST, message: { text: 'Thanks!' } });
    expect(r).toMatchObject({ ok: true, data: { commentUrn: `urn:li:comment:(${POST},777)` } });
  });

  it('creates a nested reply under a comment', async () => {
    const parent = 'urn:li:comment:(urn:li:activity:111,222)';
    const f = vi.fn().mockResolvedValue(res(201, '', { 'x-restli-id': 'urn:li:comment:(urn:li:activity:111,333)' }));
    const r = await createComment({ orgUrn: ORG, postUrn: POST, text: 'Reply', parentCommentUrn: parent }, 'tok', f);
    const { url, init } = lastCall(f);
    expect(url).toBe(`https://api.linkedin.com/rest/socialActions/${encodeURIComponent(parent)}/comments`);
    expect(JSON.parse(init.body)).toEqual({ actor: ORG, object: 'urn:li:activity:111', message: { text: 'Reply' }, parentComment: parent });
    expect(r).toMatchObject({ ok: true, data: { commentUrn: 'urn:li:comment:(urn:li:activity:111,333)' } });
  });

  it('deletes a comment via socialActions/{parent}/comments/{id}?actor=org', async () => {
    const f = vi.fn().mockResolvedValue(res(204, ''));
    const r = await deleteComment('urn:li:comment:(urn:li:activity:111,222)', ORG, 'tok', f);
    const { url, init } = lastCall(f);
    expect(init.method).toBe('DELETE');
    expect(url).toBe(`https://api.linkedin.com/rest/socialActions/${encodeURIComponent('urn:li:activity:111')}/comments/222?actor=${encodeURIComponent(ORG)}`);
    expect(r.ok).toBe(true);

    const bad = await deleteComment('222', ORG, 'tok', f);
    expect(bad.ok).toBe(false);
  });

  it('per-post statistics: real values, zero for posts LinkedIn omits, null when unavailable', async () => {
    const ugc = 'urn:li:ugcPost:42';
    const f = vi.fn().mockResolvedValue(res(200, { elements: [
      { share: POST, totalShareStatistics: { impressionCount: 900, clickCount: 12, likeCount: 30, commentCount: 4, shareCount: 2, engagement: 0.05, uniqueImpressionsCount: 700 } },
    ] }));
    const m = await postStatistics(ORG, [POST, ugc], 'tok', f);
    const url = lastCall(f).url;
    expect(url).toContain('q=organizationalEntity&organizationalEntity=urn%3Ali%3Aorganization%3A12345');
    expect(url).toContain(`shares=List(${encodeURIComponent(POST)})`);
    expect(url).toContain(`ugcPosts=List(${encodeURIComponent(ugc)})`);
    expect(m?.get(POST)).toMatchObject({ impressions: 900, clicks: 12, likes: 30, comments: 4, shares: 2 });
    expect(m?.get(ugc)).toMatchObject({ impressions: 0 });

    const denied = await postStatistics(ORG, [POST], 'tok', vi.fn().mockResolvedValue(res(403, { message: 'no admin' })));
    expect(denied).toBeNull();
  });

  it('names organizations; members stay generic (no restricted profile data)', async () => {
    const f = vi.fn().mockResolvedValue(res(200, { results: { '999': { localizedName: 'Acme Corp' } } }));
    const names = await lookupOrganizations(['urn:li:organization:999', 'urn:li:person:abc'], 'tok', f);
    expect(lastCall(f).url).toBe('https://api.linkedin.com/rest/organizationsLookup?ids=List(999)');
    expect(actorDisplayName('urn:li:organization:999', names)).toBe('Acme Corp');
    expect(actorDisplayName('urn:li:person:abc', names)).toBe('LinkedIn Member');
    expect(actorDisplayName('urn:li:organization:1', names)).toBe('LinkedIn Page');
  });
});
