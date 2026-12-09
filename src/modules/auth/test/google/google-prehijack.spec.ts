import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../services/auth.service.js';
import { GoogleOAuthErrorCodes } from '../../google/google-oauth.errors.js';
import type { AuthRepository } from '../../auth.repository.js';
import type { AuthProviderIdentityRepository } from '../../google/auth-provider-identity.repository.js';
import type { PasswordService } from '../../credentials/password.service.js';
import type { TokenService } from '../../session/token.service.js';
import type { EmailService } from '../../../email/email.service.js';
import type { AuthLimiter } from '../../http/auth-security.guard.js';
import type { Environment } from '../../../../config/environment.js';

describe('Google account pre-hijacking prevention', () => {
  it('never silently attaches Google to an existing password account with the same email', async () => {
    const repo = {
      findUser: vi.fn(async () => ({ id: '11111111-1111-4111-8111-111111111111',
        email: 'person@example.test', passwordHash: 'attacker-chosen-hash' })),
      createUser: vi.fn(),
      withUser: vi.fn(),
    } as unknown as AuthRepository;
    const identities = {
      findByProviderSubject: vi.fn(async () => undefined),
      upsertByProviderSubject: vi.fn(),
      create: vi.fn(),
    } as unknown as AuthProviderIdentityRepository;
    const service = new AuthService(
      repo,
      identities,
      {} as PasswordService,
      {} as TokenService,
      {} as EmailService,
      new ConfigService<Environment, true>({} as Environment),
      {} as AuthLimiter,
    );
    await expect(service.signInWithGoogle({
      subject: 'verified-google-user',
      email: 'person@example.test',
    })).rejects.toMatchObject({ code: GoogleOAuthErrorCodes.OAUTH_ACCOUNT_CONFLICT });
    expect(identities.upsertByProviderSubject).not.toHaveBeenCalled();
    expect(identities.create).not.toHaveBeenCalled();
    expect(repo.withUser).not.toHaveBeenCalled();
  });
});
