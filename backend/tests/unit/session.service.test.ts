import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSessionService } from '../../src/modules/auth/session.service.js';
import { deriveKey, hashToken, sign, unsign } from '../../src/utils/crypto.js';
import { createMemoryAuthRepository, TEST_SESSION_SECRET } from '../helpers.js';

const HOUR = 3_600_000;
const context = {
  provider: 'github' as const,
  userAgent: 'Mozilla/5.0 test-browser',
  ip: '203.0.113.9',
};

function setup() {
  let time = new Date('2026-12-01T10:00:00Z').getTime();
  const repository = createMemoryAuthRepository();
  const service = createSessionService({
    repository,
    secret: TEST_SESSION_SECRET,
    ttlHours: 24,
    idleHours: 6,
    now: () => new Date(time),
  });
  const advance = (ms: number) => {
    time += ms;
  };
  return { repository, service, advance };
}

async function newUser(repository: ReturnType<typeof createMemoryAuthRepository>) {
  return repository.upsertUserFromProfile({
    provider: 'github',
    providerUserId: '42',
    email: 'ada@example.com',
    emailVerified: true,
    name: 'Ada',
    avatarUrl: null,
  });
}

describe('session service', () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });

  it('issues a signed random id and stores only its hash and encrypted context', async () => {
    const user = await newUser(ctx.repository);
    const cookie = await ctx.service.create(user.id, context);

    const id = unsign(cookie, deriveKey(TEST_SESSION_SECRET, 'session-signing'));
    expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const [stored] = ctx.repository.sessions;
    expect(stored!.idHash).toBe(hashToken(id!));
    expect(stored!.idHash).not.toContain(id!);
    expect(stored!.context).not.toContain('test-browser');
    expect(stored!.context).not.toContain('203.0.113.9');
    expect(stored!.expiresAt.getTime() - stored!.createdAt.getTime()).toBe(24 * HOUR);
  });

  it('verifies a valid cookie and decrypts the session context', async () => {
    const user = await newUser(ctx.repository);
    const cookie = await ctx.service.create(user.id, context);
    const result = await ctx.service.verify(cookie);
    expect(result!.user).toMatchObject({ id: user.id, email: 'ada@example.com' });
    expect(result!.session.context).toEqual(context);
  });

  it('rejects tampered, foreign-signed, unknown and missing cookies without touching the database', async () => {
    const user = await newUser(ctx.repository);
    const cookie = await ctx.service.create(user.id, context);
    const findSession = vi.spyOn(ctx.repository, 'findSession');

    expect(await ctx.service.verify(undefined)).toBeNull();
    expect(await ctx.service.verify(`x${cookie}`)).toBeNull();
    expect(
      await ctx.service.verify(
        sign('forged-id', deriveKey('attacker-secret-attacker-secret!!', 'session-signing')),
      ),
    ).toBeNull();
    expect(findSession).not.toHaveBeenCalled(); // bad signatures are rejected before any lookup

    const unknown = sign('a'.repeat(43), deriveKey(TEST_SESSION_SECRET, 'session-signing'));
    expect(await ctx.service.verify(unknown)).toBeNull();
    expect(findSession).toHaveBeenCalledTimes(1);
  });

  it('expires sessions after their absolute lifetime even if active', async () => {
    const user = await newUser(ctx.repository);
    const cookie = await ctx.service.create(user.id, context);
    for (let i = 0; i < 4; i += 1) {
      ctx.advance(5 * HOUR); // 5h, 10h, 15h, 20h: each within the 6h idle window
      expect(await ctx.service.verify(cookie)).not.toBeNull(); // activity keeps it alive...
    }
    ctx.advance(5 * HOUR); // ...but not beyond 24 hours (now 25h)
    expect(await ctx.service.verify(cookie)).toBeNull();
    expect(ctx.repository.sessions).toHaveLength(0);
  });

  it('expires idle sessions', async () => {
    const user = await newUser(ctx.repository);
    const cookie = await ctx.service.create(user.id, context);
    ctx.advance(6 * HOUR + 1000);
    expect(await ctx.service.verify(cookie)).toBeNull();
    expect(ctx.repository.sessions).toHaveLength(0);
  });

  it('records activity at most every 5 minutes', async () => {
    const user = await newUser(ctx.repository);
    const cookie = await ctx.service.create(user.id, context);
    const touch = vi.spyOn(ctx.repository, 'touchSession');
    ctx.advance(60_000);
    await ctx.service.verify(cookie);
    expect(touch).not.toHaveBeenCalled();
    ctx.advance(5 * 60_000);
    await ctx.service.verify(cookie);
    expect(touch).toHaveBeenCalledTimes(1);
  });

  it('revokes sessions and ignores invalid values', async () => {
    const user = await newUser(ctx.repository);
    const cookie = await ctx.service.create(user.id, context);
    await ctx.service.revoke('garbage');
    await ctx.service.revoke(undefined);
    expect(ctx.repository.sessions).toHaveLength(1);
    await ctx.service.revoke(cookie);
    expect(ctx.repository.sessions).toHaveLength(0);
    expect(await ctx.service.verify(cookie)).toBeNull();
  });

  it('drops sessions whose user no longer exists', async () => {
    const user = await newUser(ctx.repository);
    const cookie = await ctx.service.create(user.id, context);
    ctx.repository.users.splice(0, 1);
    expect(await ctx.service.verify(cookie)).toBeNull();
    expect(ctx.repository.sessions).toHaveLength(0);
  });

  it('returns a null context if the stored ciphertext was tampered with', async () => {
    const user = await newUser(ctx.repository);
    const cookie = await ctx.service.create(user.id, context);
    ctx.repository.sessions[0]!.context = ctx.repository.sessions[0]!.context.slice(0, -4) + 'AAAA';
    expect((await ctx.service.verify(cookie))!.session.context).toBeNull();
  });

  it('cleans up expired sessions when creating new ones', async () => {
    const user = await newUser(ctx.repository);
    await ctx.service.create(user.id, context);
    ctx.advance(25 * HOUR);
    await ctx.service.create(user.id, context);
    expect(ctx.repository.sessions).toHaveLength(1);
  });
});
