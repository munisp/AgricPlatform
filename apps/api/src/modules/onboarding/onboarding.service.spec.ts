import { describe, expect, it } from 'vitest';
import type { Chapter, MarketplaceListing, Profile } from '@agric-platform/shared';
import { createInMemoryChapterRepository } from '../../database/repositories/chapter.repository.js';
import { InMemoryChapterMemberRepository } from '../../database/repositories/chapter-member.repository.js';
import { createInMemoryConsentRepository } from '../../database/repositories/consent.repository.js';
import { createInMemoryFarmPlotRepository } from '../../database/repositories/farms.repository.js';
import { createInMemoryListingRepository } from '../../database/repositories/listing.repository.js';
import { createInMemoryProfileRepository } from '../../database/repositories/profile.repository.js';
import { createInMemoryUserRepository } from '../../database/repositories/user.repository.js';
import type { AgentBankingAgentRepository } from '../../database/repositories/agent-banking.repository.js';
import type { LearningService } from '../learning/learning.service.js';
import { UsersService } from '../users/users.service.js';
import { ESSENTIAL_CONSENT_PURPOSE, OnboardingService } from './onboarding.service.js';

function profileFor(userId: string, completionScore: number): Profile {
  return {
    userId,
    location: { state: 'Kano', lga: 'Nassarawa' },
    farmingInterests: ['maize'],
    valueChains: ['grains'],
    completionScore,
    badges: []
  };
}

function build(
  overrides: {
    agents?: AgentBankingAgentRepository;
    learning?: LearningService;
  } = {}
) {
  const users = new UsersService(createInMemoryUserRepository());
  const profiles = createInMemoryProfileRepository();
  const consents = createInMemoryConsentRepository();
  const farmPlots = createInMemoryFarmPlotRepository();
  const chapters = createInMemoryChapterRepository();
  const chapterMembers = new InMemoryChapterMemberRepository();
  const listings = createInMemoryListingRepository();
  const service = new OnboardingService(
    users,
    profiles,
    consents,
    farmPlots,
    chapters,
    chapterMembers,
    listings,
    overrides.agents,
    overrides.learning
  );
  return { service, users, profiles, consents, farmPlots, chapters, chapterMembers, listings };
}

describe('OnboardingService.checklistFor', () => {
  it('gives a fresh farmer an all-undone checklist', async () => {
    const { service, users } = build();
    const user = await users.create({
      phone: '+234910',
      fullName: 'Fresh Farmer',
      roles: ['farmer'],
      preferredLanguage: 'en'
    });
    const checklist = await service.checklistFor(user.id);
    expect(checklist.items.map((item) => item.key)).toEqual([
      'verify_phone',
      'essential_consent',
      'complete_profile',
      'add_farm_plot',
      'join_chapter'
    ]);
    expect(checklist.completedCount).toBe(0);
    expect(checklist.totalCount).toBe(5);
    expect(checklist.items.every((item) => !item.done)).toBe(true);
  });

  it('turns items done as the farmer activates', async () => {
    const { service, users, profiles, consents, farmPlots, chapters, chapterMembers } = build();
    const user = await users.create({
      phone: '+234911',
      fullName: 'Active Farmer',
      roles: ['farmer'],
      preferredLanguage: 'en'
    });
    await users.setVerified(user.id, true);
    await consents.create({
      id: 'c-1',
      userId: user.id,
      purpose: ESSENTIAL_CONSENT_PURPOSE,
      granted: true,
      source: 'registration',
      grantedAt: new Date().toISOString()
    });
    await profiles.upsert(profileFor(user.id, 75));
    await farmPlots.create({
      id: 'plot-1',
      ownerUserId: user.id,
      name: 'Home field',
      state: 'Kano',
      lga: 'Nassarawa',
      centroidLat: 11.9,
      centroidLong: 8.5,
      sizeHectares: 1.5,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: 1
    });
    const chapter = (await chapters.find({}))[0];
    await chapterMembers.add({
      chapterId: chapter.id,
      userId: user.id,
      role: 'member',
      joinedAt: new Date().toISOString()
    });
    const checklist = await service.checklistFor(user.id);
    expect(checklist.items.every((item) => item.done)).toBe(true);
    expect(checklist.completedCount).toBe(checklist.totalCount);
  });

  it('treats a revoked essential consent as not done', async () => {
    const { service, users, consents } = build();
    const user = await users.create({
      phone: '+234912',
      fullName: 'Revoking Buyer',
      roles: ['buyer'],
      preferredLanguage: 'en'
    });
    await consents.create({
      id: 'c-2',
      userId: user.id,
      purpose: ESSENTIAL_CONSENT_PURPOSE,
      granted: true,
      source: 'registration',
      grantedAt: new Date().toISOString(),
      revokedAt: new Date().toISOString()
    });
    const checklist = await service.checklistFor(user.id);
    const consent = checklist.items.find((item) => item.key === 'essential_consent');
    expect(consent?.done).toBe(false);
  });

  it('shows the supplier listing item only to suppliers', async () => {
    const { service, users, listings } = build();
    const supplier = await users.create({
      phone: '+234913',
      fullName: 'Input Supplier',
      roles: ['supplier'],
      preferredLanguage: 'en'
    });
    const farmer = await users.create({
      phone: '+234914',
      fullName: 'Plain Farmer',
      roles: ['farmer'],
      preferredLanguage: 'en'
    });
    const before = await service.checklistFor(supplier.id);
    expect(before.items.map((item) => item.key)).toContain('create_first_listing');
    expect(before.items.find((item) => item.key === 'create_first_listing')?.done).toBe(false);
    const farmerChecklist = await service.checklistFor(farmer.id);
    expect(farmerChecklist.items.map((item) => item.key)).not.toContain('create_first_listing');

    await listings.create({
      id: 'listing-mine',
      sellerId: supplier.id,
      kind: 'input',
      title: 'NPK fertiliser 50kg',
      quantity: 100,
      unit: 'bag',
      priceNaira: 45000,
      location: { state: 'Kano', lga: 'Nassarawa' },
      isActive: true
    } as MarketplaceListing);
    const after = await service.checklistFor(supplier.id);
    expect(after.items.find((item) => item.key === 'create_first_listing')?.done).toBe(true);
  });

  it('marks lead_chapter done when the member leads a chapter', async () => {
    const { service, users, chapters } = build();
    const lead = await users.create({
      phone: '+234915',
      fullName: 'Chapter Lead',
      roles: ['chapter_lead'],
      preferredLanguage: 'en'
    });
    const before = await service.checklistFor(lead.id);
    expect(before.items.map((item) => item.key)).toContain('lead_chapter');
    expect(before.items.find((item) => item.key === 'lead_chapter')?.done).toBe(false);

    await chapters.create({
      id: 'chapter-led',
      name: 'Nassarawa Cooperative',
      level: 'ward',
      state: 'Kano',
      lga: 'Nassarawa',
      leadUserId: lead.id,
      memberCount: 1,
      active: true
    } as Chapter);
    const after = await service.checklistFor(lead.id);
    expect(after.items.find((item) => item.key === 'lead_chapter')?.done).toBe(true);
  });

  it('gates agent activation on an ACTIVE agent registry record', async () => {
    const agents = {
      findByUserId: async (userId: string) =>
        userId === 'wired'
          ? undefined
          : {
              id: 'agent-1',
              userId,
              organisation: 'Coop',
              status: 'ACTIVE' as const,
              floatAccountCode: 'agent:agent-1:float',
              commissionAccountCode: 'agent:agent-1:commission_payable',
              dailyLimitKobo: 100_000_00,
              lowFloatThresholdKobo: 10_000_00,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            }
    } as unknown as AgentBankingAgentRepository;
    const { service, users } = build({ agents });
    const agent = await users.create({
      phone: '+234916',
      fullName: 'Rural Agent',
      roles: ['agent'],
      preferredLanguage: 'en'
    });
    const checklist = await service.checklistFor(agent.id);
    expect(checklist.items.map((item) => item.key)).toEqual(
      expect.arrayContaining(['agent_registration', 'upgrade_kyc'])
    );
    expect(checklist.items.find((item) => item.key === 'agent_registration')?.done).toBe(true);
    expect(checklist.items.find((item) => item.key === 'upgrade_kyc')?.done).toBe(false);
  });

  it('omits the agent item gracefully when the registry is unwired', async () => {
    const { service, users } = build();
    const agent = await users.create({
      phone: '+234917',
      fullName: 'Unwired Agent',
      roles: ['agent'],
      preferredLanguage: 'en'
    });
    const checklist = await service.checklistFor(agent.id);
    expect(checklist.items.find((item) => item.key === 'agent_registration')?.done).toBe(false);
  });

  it('adds the student course item from learning enrolments', async () => {
    const learning = {
      enrolmentsForUser: async () => [
        {
          id: 'e-1',
          courseId: 'c-1',
          userId: 'u',
          progressPercent: 10,
          status: 'in_progress',
          enrolledAt: '2025-05-01T00:00:00.000Z'
        }
      ]
    } as unknown as LearningService;
    const { service, users } = build({ learning });
    const student = await users.create({
      phone: '+234918',
      fullName: 'Agri Student',
      roles: ['student'],
      preferredLanguage: 'en'
    });
    const checklist = await service.checklistFor(student.id);
    expect(checklist.items.map((item) => item.key)).toContain('enrol_first_course');
    expect(checklist.items.find((item) => item.key === 'enrol_first_course')?.done).toBe(true);
  });

  it('keeps admins to the shared identity items only', async () => {
    const { service, users } = build();
    const admin = await users.create({
      phone: '+234919',
      fullName: 'Platform Admin',
      roles: ['admin'],
      preferredLanguage: 'en'
    });
    const checklist = await service.checklistFor(admin.id);
    expect(checklist.items.map((item) => item.key)).toEqual(['verify_phone', 'essential_consent']);
  });

  it('throws for an unknown user', async () => {
    const { service } = build();
    await expect(service.checklistFor('missing-user')).rejects.toThrow();
  });
});
