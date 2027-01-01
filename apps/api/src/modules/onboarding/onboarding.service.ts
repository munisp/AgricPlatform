import { Inject, Injectable, Optional } from '@nestjs/common';
import { SELF_REGISTRATION_ROLES, type UserRole } from '@agric-platform/shared';
import {
  AGENT_BANKING_AGENT_REPOSITORY,
  CHAPTER_MEMBER_REPOSITORY,
  CHAPTER_REPOSITORY,
  CONSENT_REPOSITORY,
  FARM_PLOT_REPOSITORY,
  LISTING_REPOSITORY,
  PROFILE_REPOSITORY
} from '../../database/persistence.tokens.js';
import type { AgentBankingAgentRepository } from '../../database/repositories/agent-banking.repository.js';
import type { ChapterMemberRepository } from '../../database/repositories/chapter-member.repository.js';
import type { ChapterRepository } from '../../database/repositories/chapter.repository.js';
import type { ConsentRepository } from '../../database/repositories/consent.repository.js';
import type { FarmPlotRepository } from '../../database/repositories/farms.repository.js';
import type { ListingRepository } from '../../database/repositories/listing.repository.js';
import type { ProfileRepository } from '../../database/repositories/profile.repository.js';
import type { LearningService } from '../learning/learning.service.js';
import { UsersService } from '../users/users.service.js';

/**
 * Wave AG11: role-aware onboarding / activation checklist.
 *
 * Every item is computed from REAL platform state at read time — nothing
 * is stored, so the checklist can never drift from the truth (a completed
 * step stays complete even if the read happens months later, and an
 * undone step never shows as done). Roles a member does not hold produce
 * no items, so the checklist always matches the stakeholder's actual
 * journey.
 *
 * Scope notes (honest edges):
 * - The profile target matches the web wizard's "complete" threshold (60).
 * - Chapter membership is resolved by scanning chapters and probing the
 *   membership store — chapter counts are small and this is a
 *   low-frequency endpoint; no per-user membership index exists yet.
 * - Roles without a measurable platform artefact (vet licence, regulator
 *   mandate, supervisor scope) get the shared identity items only; their
 *   credential vetting stays with the admin who granted the role.
 */

/** NDPR essential-service consent purpose recorded at registration. */
export const ESSENTIAL_CONSENT_PURPOSE = 'essential_service';

/** Profile completion score the web wizard treats as "complete". */
export const PROFILE_COMPLETION_TARGET = 60;

const PROFILED_ROLES: readonly UserRole[] = [
  'farmer',
  'student',
  'buyer',
  'supplier',
  'chapter_lead',
  'partner',
  'enumerator',
  'agronomist',
  'vet',
  'agent',
  'lender',
  'insurer',
  'donor'
];

/** Roles whose activation requires at least KYC tier 1. */
const KYC_GATED_ROLES: readonly UserRole[] = ['agent', 'lender', 'insurer', 'partner'];

export interface OnboardingChecklistItem {
  key: string;
  label: string;
  done: boolean;
  /** What to do next when the item is not done. */
  hint?: string;
}

export interface OnboardingChecklist {
  userId: string;
  roles: UserRole[];
  items: OnboardingChecklistItem[];
  completedCount: number;
  totalCount: number;
}

@Injectable()
export class OnboardingService {
  constructor(
    private readonly users: UsersService,
    @Inject(PROFILE_REPOSITORY) private readonly profiles: ProfileRepository,
    @Inject(CONSENT_REPOSITORY) private readonly consents: ConsentRepository,
    @Inject(FARM_PLOT_REPOSITORY) private readonly farmPlots: FarmPlotRepository,
    @Inject(CHAPTER_REPOSITORY) private readonly chapters: ChapterRepository,
    @Inject(CHAPTER_MEMBER_REPOSITORY) private readonly chapterMembers: ChapterMemberRepository,
    @Inject(LISTING_REPOSITORY) private readonly listings: ListingRepository,
    // Optional: agent-banking repositories are wired on the full deployment
    // path; bare constructions (unit tests, partial boots) simply omit the
    // agent item rather than failing.
    @Optional()
    @Inject(AGENT_BANKING_AGENT_REPOSITORY)
    private readonly agentRegistry?: AgentBankingAgentRepository,
    @Optional() private readonly learning?: LearningService
  ) {}

  async checklistFor(userId: string): Promise<OnboardingChecklist> {
    const user = await this.users.getById(userId);
    const roles = user.roles;
    const has = (role: UserRole) => roles.includes(role);
    const items: OnboardingChecklistItem[] = [];

    items.push({
      key: 'verify_phone',
      label: 'Verify your phone number',
      done: user.isVerified,
      hint: 'Request an OTP code (POST /auth/otp/request) and confirm it.'
    });

    const consents = await this.consents.find({ userId });
    const hasEssentialConsent = consents.some(
      (consent) =>
        consent.purpose === ESSENTIAL_CONSENT_PURPOSE && consent.granted && !consent.revokedAt
    );
    items.push({
      key: 'essential_consent',
      label: 'Essential-service consent recorded (NDPR)',
      done: hasEssentialConsent,
      hint: 'Recorded automatically at registration; manage consents on the privacy page.'
    });

    const needsProfile = roles.some((role) => PROFILED_ROLES.includes(role));
    const profile = needsProfile ? await this.profiles.findByUserId(userId) : undefined;
    if (needsProfile) {
      items.push({
        key: 'complete_profile',
        label: `Complete your profile (${PROFILE_COMPLETION_TARGET}%+)`,
        done: (profile?.completionScore ?? 0) >= PROFILE_COMPLETION_TARGET,
        hint: 'Add your location, interests and experience to unlock matching.'
      });
    }

    // Chapters are scanned once and shared by the membership/leadership
    // probes below.
    const allChapters =
      has('farmer') || has('student') || has('chapter_lead') ? await this.chapters.find({}) : [];

    if (has('farmer')) {
      const plots = await this.farmPlots.find({ ownerUserId: userId });
      items.push({
        key: 'add_farm_plot',
        label: 'Add your first farm plot',
        done: plots.length > 0,
        hint: 'Register a plot to get agronomy advice, weather and credit scoring.'
      });
    }

    if (has('farmer') || has('student')) {
      let joined = false;
      for (const chapter of allChapters) {
        if (await this.chapterMembers.find(chapter.id, userId)) {
          joined = true;
          break;
        }
      }
      items.push({
        key: 'join_chapter',
        label: 'Join a cooperative chapter',
        done: joined,
        hint: 'Chapters give you bulk-buy power, training and local support.'
      });
    }

    if (has('student') && this.learning) {
      const enrolments = await this.learning.enrolmentsForUser(userId);
      items.push({
        key: 'enrol_first_course',
        label: 'Enrol in your first course',
        done: enrolments.length > 0,
        hint: 'Free agronomy and business courses are in the learning hub.'
      });
    }

    if (has('supplier')) {
      const mine = (await this.listings.find({})).filter((listing) => listing.sellerId === userId);
      items.push({
        key: 'create_first_listing',
        label: 'Create your first marketplace listing',
        done: mine.length > 0,
        hint: 'List produce or inputs so buyers can find and order from you.'
      });
    }

    if (has('chapter_lead')) {
      const leads = allChapters.some((chapter) => chapter.leadUserId === userId);
      items.push({
        key: 'lead_chapter',
        label: 'Take leadership of a chapter',
        done: leads,
        hint: 'An admin links you as lead of your cooperative chapter.'
      });
    }

    if (has('agent')) {
      const agent = this.agentRegistry ? await this.agentRegistry.findByUserId(userId) : undefined;
      items.push({
        key: 'agent_registration',
        label: 'Complete agent registration (float account)',
        done: agent !== undefined && agent.status === 'ACTIVE',
        hint: 'An admin provisions your agent float and daily limits.'
      });
    }

    if (roles.some((role) => KYC_GATED_ROLES.includes(role))) {
      items.push({
        key: 'upgrade_kyc',
        label: 'Upgrade to KYC tier 1',
        done: user.kycTier !== 'tier_0',
        hint: 'Financial and partner roles need identity documents verified.'
      });
    }

    const completedCount = items.filter((item) => item.done).length;
    return {
      userId,
      roles,
      items,
      completedCount,
      totalCount: items.length
    };
  }
}

/** Re-export so checklist consumers can reason about self-service roles. */
export { SELF_REGISTRATION_ROLES };
