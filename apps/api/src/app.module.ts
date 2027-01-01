import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { RolesGuard } from './common/auth/roles.guard.js';
import { TenantGuard } from './common/auth/tenant.guard.js';
import { IdempotencyInterceptor } from './common/interceptors/idempotency.interceptor.js';
import { LoggingModule } from './common/logging/logging.module.js';
import { MetricsModule } from './common/metrics/metrics.module.js';
import { MetricsService } from './common/metrics/metrics.service.js';
import { TelemetryModule } from './common/telemetry/telemetry.module.js';
import { CoreModule } from './core/core.module.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { AdvisoryModule } from './modules/advisory/advisory.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ChaptersModule } from './modules/chapters/chapters.module.js';
import { CommunityModule } from './modules/community/community.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { FinanceModule } from './modules/finance/finance.module.js';
import { IntegrationsModule } from './modules/integrations/integrations.module.js';
import { LearningModule } from './modules/learning/learning.module.js';
import { MarketplaceModule } from './modules/marketplace/marketplace.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OnboardingModule } from './modules/onboarding/onboarding.module.js';
import { OpportunitiesModule } from './modules/opportunities/opportunities.module.js';
import { PartnerModule } from './modules/partner/partner.module.js';
import { PrivacyModule } from './modules/privacy/privacy.module.js';
import { SuccessionModule } from './modules/succession/succession.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { ProfilesModule } from './modules/profiles/profiles.module.js';
import { SearchModule } from './modules/search/search.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { KnowledgeModule } from './modules/knowledge/knowledge.module.js';
import { PathwaysModule } from './modules/pathways/pathways.module.js';
import { ProgrammesModule } from './modules/programmes/programmes.module.js';
import { ServicesMarketplaceModule } from './modules/services-marketplace/services-marketplace.module.js';
import { UssdModule } from './modules/ussd/ussd.module.js';
import { RedisModule } from './redis/redis.module.js';
// Wave P5d (additive).
import { EmbedModule } from './modules/embed/embed.module.js';
import { PartnerApiModule } from './modules/partner-api/partner-api.module.js';
// Wave P6a (additive).
import { IvrModule } from './modules/ivr/ivr.module.js';
// Wave L1a (additive): ALTP livestock core.
import { LivestockModule } from './modules/livestock/livestock.module.js';
// Wave L1b (additive): ALTP livestock health/traceability.
import { LivestockHealthModule } from './modules/livestock-health/livestock-health.module.js';
// Wave L1c (additive): ALTP trade/finance/compliance.
import { LivestockTradeModule } from './modules/livestock-trade/livestock-trade.module.js';
// Wave P (additive): DB-backed feature flags.
import { FeatureFlagsModule } from './common/feature-flags/feature-flags.module.js';
// Wave P (additive): Redis-backed rate-limit store.
import { RedisThrottlerStorage } from './common/rate-limit/redis-throttler.storage.js';
import { REDIS_CLIENT } from './database/persistence.tokens.js';
import { CommerceModule } from './modules/commerce/commerce.module.js';
// Wave COMP (additive): NDPA 2023 compliance tooling.
import { ComplianceModule } from './modules/compliance/compliance.module.js';
// Wave SYNCSRV (additive): record-level offline sync protocol v1.
import { SyncModule } from './modules/sync/sync.module.js';
// Wave FARMS (additive): farms & crop-production.
import { FarmsModule } from './modules/farms/farms.module.js';
// Wave AGENTS (additive): field-agent (enumerator) assignments + capture.
import { FieldAgentsModule } from './modules/field-agents/field-agents.module.js';
import { FraudModule } from './modules/fraud/fraud.module.js';
// Wave GEO (additive): geospatial pack — H3 indexing, boundaries, contains.
import { GeoModule } from './modules/geo/geo.module.js';
// Wave ML (additive): geo-intel flood-risk (optional flood-ml sidecar).
import { GeoIntelModule } from './modules/geo-intel/geo-intel.module.js';
import { AgronomyModule } from './modules/agronomy/agronomy.module.js';
import { VoiceModule } from './modules/voice/voice.module.js';
import { VoiceTellerModule } from './modules/voice/voice-teller.module.js';
// Wave CREDIT (additive): microfinance suite (loans, scoring, VSLA, savings).
import { CreditModule } from './modules/credit/credit.module.js';
import { TraceabilityModule } from './modules/traceability/traceability.module.js';
import { WorkflowsModule } from './modules/finance/workflows/workflows.module.js';
// Wave AGENTBANK (additive): agent banking.
import { AgentBankingModule } from './modules/agent-banking/agent-banking.module.js';
import { MechanizationModule } from './modules/mechanization/mechanization.module.js';
// Wave-INSURANCE (additive): parametric insurance rail.
import { InsuranceModule } from './modules/insurance/insurance.module.js';
// Wave VSLACARBON (additive): VSLA groups + carbon MRV.
import { VslaCarbonModule } from './modules/vsla-carbon/vsla-carbon.module.js';
// Wave LIVESTOCK-PASSPORT (additive): digital livestock passport.
import { LivestockPassportModule } from './modules/livestock-passport/livestock-passport.module.js';
// Wave NINVOUCHER (additive): NIN-linked input subsidy e-vouchers.
import { InputVouchersModule } from './modules/input-vouchers/input-vouchers.module.js';
// Wave-WAREHOUSE (additive): electronic warehouse receipts (e-WHR).
import { WarehouseModule } from './modules/warehouse/warehouse.module.js';
// Stage 27 INNOVATION 7 Credit Passport — appended to minimise merge conflicts.
import { CreditPassportModule } from './modules/credit-passport/credit-passport.module.js';
// Wave AG6 innovations I1–I5 (additive): farmer-experience innovations.
import { PestMeshModule } from './modules/pest-mesh/pest-mesh.module.js';
import { SellOrStoreModule } from './modules/sell-or-store/sell-or-store.module.js';
import { BenchmarksModule } from './modules/benchmarks/benchmarks.module.js';
import { BulkBuyModule } from './modules/bulk-buy/bulk-buy.module.js';
import { HarvestPlannerModule } from './modules/harvest-planner/harvest-planner.module.js';

// WP-G12 (additive): money-state sweepers (escrow expiry, stuck vouchers) +
// the env-gated in-process scheduler.
import { SweepersModule } from './modules/sweepers/sweepers.module.js';

// Stage 27 Innovation 13 (additive): hash-chained dispute evidence locker.
import { EvidenceModule } from './modules/evidence/evidence.module.js';

// Stage 27 innovation #20 (additive): Lender Lens — standardized lender portfolio scorecards.
import { LenderLensModule } from './modules/analytics/lender-lens.module.js';

// Wave HARVEST-FORWARD (additive): milestone-tracked offtake agreements (Stage 27 Inn 18).
import { OfftakeModule } from './modules/marketplace/offtake.module.js';

@Module({
  imports: [
    // Logging first: every module/service log line flows through pino.
    LoggingModule,
    MetricsModule,
    // Global OTel wiring: tenant-attribution interceptor + TelemetryService.
    // The SDK itself was already started by main.ts (telemetry.boot import).
    TelemetryModule,
    // Rate limiting (docs/security-compliance.md §7 "SSRF / rate abuse").
    // Wave P: the store is pluggable — Redis when REDIS_URL is configured
    // (limits hold across replicas; ioredis was already a dependency), the
    // built-in in-memory store otherwise (single-instance only).
    ThrottlerModule.forRootAsync({
      inject: [{ token: REDIS_CLIENT, optional: true }, MetricsService],
      useFactory: (redis: import('ioredis').Redis | null, metrics: MetricsService) => ({
        throttlers: [{ ttl: 60_000, limit: 300 }],
        // V-77/GAP-M06: on Redis errors the storage circuits to a per-replica
        // in-process fixed-window fallback (cache tier — never takes the API
        // down, but never serves unthrottled either) with
        // agric_throttle_redis_errors_total incremented per failure.
        ...(redis ? { storage: new RedisThrottlerStorage(redis, metrics) } : {})
      })
    }),
    DatabaseModule,
    RedisModule,
    CoreModule,
    UsersModule,
    AuthModule,
    ProfilesModule,
    DashboardModule,
    LearningModule,
    CommunityModule,
    OpportunitiesModule,
    ChaptersModule,
    AdvisoryModule,
    MarketplaceModule,
    FinanceModule,
    NotificationsModule,
    // Wave AG11: stakeholder onboarding (welcome/consent listener +
    // role-aware activation checklist). After NotificationsModule and
    // PrivacyModule which it imports.
    OnboardingModule,
    AdminModule,
    PartnerModule,
    AnalyticsModule,
    PrivacyModule,
    SuccessionModule,
    IdentityModule,
    SearchModule,
    IntegrationsModule,
    HealthModule,
    // Engagement wave (P2b) modules — appended to minimise merge conflicts.
    ServicesMarketplaceModule,
    ProgrammesModule,
    PathwaysModule,
    KnowledgeModule,
    // USSD channel + lightweight-channel depth wave (P5b) — appended.
    UssdModule,
    // Wave P5d modules — appended to minimise merge conflicts.
    PartnerApiModule,
    EmbedModule,
    // Wave P6a IVR voice channel — appended to minimise merge conflicts.
    IvrModule,
    // Wave L1a ALTP livestock core — appended to minimise merge conflicts.
    LivestockModule,
    // Wave L1b ALTP livestock health/traceability — appended to minimise merge conflicts.
    LivestockHealthModule,
    // Wave L1c ALTP trade/finance/compliance — appended to minimise merge conflicts.
    LivestockTradeModule,
    // Wave M marketplace commerce depth — appended to minimise merge conflicts.
    CommerceModule,
    // Wave P platform foundation — appended to minimise merge conflicts.
    FeatureFlagsModule,
    // Wave COMP NDPA 2023 compliance tooling — appended to minimise merge conflicts.
    ComplianceModule,
    // Wave SYNCSRV record-level offline sync protocol v1 — appended to minimise merge conflicts.
    SyncModule,
    // Wave FARMS farms & crop-production — appended to minimise merge conflicts.
    FarmsModule,
    // Wave AGENTS field-agent (enumerator) capability — appended to minimise merge conflicts.
    FieldAgentsModule,
    // Wave GEO geospatial pack — appended to minimise merge conflicts.
    GeoModule,
    // Wave ML geo-intel flood-risk — appended to minimise merge conflicts.
    GeoIntelModule,
    // Wave AG1 agronomy layer (OpenAgri capabilities, native re-implementation) — appended to minimise merge conflicts.
    AgronomyModule,
    // Wave CREDIT microfinance suite — appended to minimise merge conflicts.
    CreditModule,
    // Wave FABRIC workflow registrations (loan disbursement port proof) — appended to minimise merge conflicts.
    WorkflowsModule,
    // Wave EUDR traceability passport — appended to minimise merge conflicts.
    TraceabilityModule,
    // Wave VOICE voice agronomist (IVR/USSD RAG advisory + agent escalation) — appended to minimise merge conflicts.
    VoiceModule,
    // Wave AGENTBANK agent banking (float, cash-in/out, signed vouchers) — appended to minimise merge conflicts.
    AgentBankingModule,
    // Wave MECHANIZATION equipment hire marketplace — appended to minimise merge conflicts.
    MechanizationModule,
    // Wave-INSURANCE parametric insurance rail — appended to minimise merge conflicts.
    InsuranceModule,
    // Wave VSLACARBON VSLA groups + carbon MRV — appended to minimise merge conflicts.
    VslaCarbonModule,
    // Wave LIVESTOCK-PASSPORT digital livestock passport — appended to minimise merge conflicts.
    LivestockPassportModule,
    // Wave NINVOUCHER input subsidy e-vouchers (NIN-verified, ledger-backed) — appended to minimise merge conflicts.
    InputVouchersModule,
    // Wave-WAREHOUSE electronic warehouse receipts (e-WHR) — appended to minimise merge conflicts.
    WarehouseModule,
    // Stage 27 Float Sentinel fraud/liquidity anomaly engine (detective-only) — appended to minimise merge conflicts.
    FraudModule,
    // Stage 27 INNOVATION 7 Credit Passport (verifiable farmer credential) — appended to minimise merge conflicts.
    CreditPassportModule,

    // Stage 27 Voice Teller transactional voice intents (flag `voice-teller`, default OFF) — appended to minimise merge conflicts.
    VoiceTellerModule,

    // WP-G12 money-state sweepers — appended to minimise merge conflicts.
    SweepersModule,

    // Stage 27 Innovation 13 evidence locker (flag `evidence-locker`, default OFF) — appended to minimise merge conflicts.
    EvidenceModule,

    // Stage 27 innovation #20 Lender Lens — standardized lender portfolio scorecards — appended to minimise merge conflicts.
    LenderLensModule,

    // Wave HARVEST-FORWARD milestone-tracked offtake agreements — appended to minimise merge conflicts.
    OfftakeModule,

    // Wave AG6 farmer-experience innovations I1–I5 — appended to minimise merge conflicts.
    PestMeshModule,
    SellOrStoreModule,
    BenchmarksModule,
    BulkBuyModule,
    HarvestPlannerModule
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // GAP-M05: global default-deny platform auth. Every route requires a
    // valid platform identity unless it carries explicit @Public() metadata
    // (reserved for self-authenticating routes — partner/webhook/internal/
    // metrics guards — and intentionally anonymous content). Runs after the
    // throttler so abusive anonymous traffic is rate-limited first.
    // UsersModule and CoreModule are @Global, so UsersService/OidcService
    // resolve here.
    { provide: APP_GUARD, useClass: RolesGuard },
    // GAP-M08: pipeline tenant enforcement for :partnerId-parameterised
    // routes (the existing partner_members binding — not a new tenancy
    // model). Runs after RolesGuard so request.user is already resolved;
    // PARTNER_MEMBER_REPOSITORY comes from the @Global DatabaseModule.
    { provide: APP_GUARD, useClass: TenantGuard },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor }
  ]
})
export class AppModule {}
