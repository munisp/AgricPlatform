import { describe, expect, it } from 'vitest';
import type { ConsentRecord, LanguageCode, UserRole } from '@agric-platform/shared';
import { createInMemoryUserRepository } from '../../database/repositories/user.repository.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { PrivacyService } from '../privacy/privacy.service.js';
import { UsersService } from '../users/users.service.js';
import { OnboardingListener } from './onboarding.listener.js';
import { ESSENTIAL_CONSENT_PURPOSE } from './onboarding.service.js';

interface SentMessage {
  userId: string;
  channel: string;
  title: string;
  body: string;
}

function build(overrides: { inAppEnabled?: boolean } = {}) {
  const users = new UsersService(createInMemoryUserRepository());
  const sent: SentMessage[] = [];
  const consents: ConsentRecord[] = [];
  const notifications = {
    preferencesFor: async () =>
      overrides.inAppEnabled === false
        ? [{ userId: 'u', channel: 'in_app', enabled: false }]
        : [],
    send: async (input: SentMessage) => {
      sent.push(input);
      return { id: `n-${sent.length}`, ...input };
    }
  } as unknown as NotificationsService;
  const privacy = {
    consentsFor: async (userId: string) => consents.filter((c) => c.userId === userId),
    grantConsent: async (input: {
      userId: string;
      purpose: string;
      granted: boolean;
      source: string;
    }) => {
      const record: ConsentRecord = {
        id: `consent-${consents.length + 1}`,
        ...input,
        grantedAt: new Date().toISOString()
      };
      consents.push(record);
      return record;
    }
  } as unknown as PrivacyService;
  // The events/dedup collaborators are unused by the direct method calls
  // under test; the wiring path is covered by the module boot smoke test.
  const listener = new OnboardingListener(
    undefined as never,
    notifications,
    privacy,
    users,
    undefined as never
  );
  return { listener, users, sent, consents };
}

async function makeUser(
  users: UsersService,
  phone: string,
  roles: UserRole[],
  preferredLanguage: LanguageCode = 'en'
) {
  return users.create({ phone, fullName: 'Amina Bello', roles, preferredLanguage });
}

describe('OnboardingListener.welcome', () => {
  it('records the essential consent and sends a welcome in English', async () => {
    const { listener, users, sent, consents } = build();
    const user = await makeUser(users, '+234920', ['farmer']);
    await listener.welcome(user.id);
    expect(consents).toHaveLength(1);
    expect(consents[0].purpose).toBe(ESSENTIAL_CONSENT_PURPOSE);
    expect(consents[0].source).toBe('registration');
    expect(sent).toHaveLength(1);
    expect(sent[0].title).toBe('Welcome to AgricPlatform');
    expect(sent[0].body).toContain('Welcome, Amina');
    expect(sent[0].body).toContain('farmer account');
    expect(sent[0].channel).toBe('in_app');
  });

  it('welcomes in the member preferred language (Hausa)', async () => {
    const { listener, users, sent } = build();
    const user = await makeUser(users, '+234921', ['farmer'], 'ha');
    await listener.welcome(user.id);
    expect(sent[0].title).toBe('Barka da zuwa AgricPlatform');
    expect(sent[0].body).toContain('Barka da zuwa, Amina');
  });

  it('welcomes in Nigerian Pidgin', async () => {
    const { listener, users, sent } = build();
    const user = await makeUser(users, '+234922', ['buyer'], 'pcm');
    await listener.welcome(user.id);
    expect(sent[0].body).toContain('account don ready');
  });

  it('never duplicates the essential consent on a repeat welcome', async () => {
    const { listener, users, consents } = build();
    const user = await makeUser(users, '+234923', ['farmer']);
    await listener.welcome(user.id);
    await listener.welcome(user.id);
    expect(consents).toHaveLength(1);
  });

  it('still records consent when the member disabled in_app notifications', async () => {
    const { listener, users, sent, consents } = build({ inAppEnabled: false });
    const user = await makeUser(users, '+234924', ['farmer']);
    await listener.welcome(user.id);
    expect(sent).toHaveLength(0);
    expect(consents).toHaveLength(1);
  });

  it('skips a vanished user without throwing (fail-closed)', async () => {
    const { listener, sent, consents } = build();
    await expect(listener.welcome('ghost-user')).resolves.toBeUndefined();
    expect(sent).toHaveLength(0);
    expect(consents).toHaveLength(0);
  });
});

describe('OnboardingListener.notifyRoleGrants', () => {
  it('notifies newly granted privileged roles', async () => {
    const { listener, users, sent } = build();
    const user = await makeUser(users, '+234925', ['farmer']);
    await listener.notifyRoleGrants(user.id, ['farmer', 'agent']);
    expect(sent).toHaveLength(1);
    expect(sent[0].title).toBe('New role on AgricPlatform');
    expect(sent[0].body).toContain('agent role');
  });

  it('stays silent when only self-registration roles were added', async () => {
    const { listener, users, sent } = build();
    const user = await makeUser(users, '+234926', ['farmer']);
    await listener.notifyRoleGrants(user.id, ['buyer']);
    expect(sent).toHaveLength(0);
  });

  it('honours disabled in_app preferences', async () => {
    const { listener, users, sent } = build({ inAppEnabled: false });
    const user = await makeUser(users, '+234927', ['farmer']);
    await listener.notifyRoleGrants(user.id, ['lender']);
    expect(sent).toHaveLength(0);
  });

  it('skips a vanished user without throwing', async () => {
    const { listener, sent } = build();
    await expect(listener.notifyRoleGrants('ghost-user', ['admin'])).resolves.toBeUndefined();
    expect(sent).toHaveLength(0);
  });
});
