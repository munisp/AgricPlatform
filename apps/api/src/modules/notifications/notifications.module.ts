import { Module } from '@nestjs/common';
import { AdvisoryModule } from '../advisory/advisory.module.js';
import { AgronomyModule } from '../agronomy/agronomy.module.js';
import { CreditModule } from '../credit/credit.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { InputVouchersModule } from '../input-vouchers/input-vouchers.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { LearningModule } from '../learning/learning.module.js';
import { MarketplaceModule } from '../marketplace/marketplace.module.js';
import { ProfilesModule } from '../profiles/profiles.module.js';
import { SyncModule } from '../sync/sync.module.js';
import { DeliveryRetryService } from './delivery-retry.service.js';
import { InboundConversationsService } from './inbound-conversations.service.js';
import { NotificationsStreamController } from './notifications-stream.controller.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { OrderStatusNotificationsListener } from './order-status-notifications.listener.js';
import { createExpoPushDriver, EXPO_PUSH_TOKEN } from './push.driver.js';

@Module({
  imports: [
    IntegrationsModule,
    AdvisoryModule,
    // Wave AG8: pest photo check over WhatsApp rides the agronomy
    // pest-diagnosis port (AgronomyModule imports only FarmsModule — no cycle).
    AgronomyModule,
    // Wave AG9: read-only My-money view over WhatsApp (SMS-code gated).
    // Same sources as the USSD money node; none of these modules imports
    // the notifications channel (workflows.module depends on us, not the
    // reverse), so there is no cycle.
    FinanceModule,
    CreditModule,
    InputVouchersModule,
    LearningModule,
    MarketplaceModule,
    // Wave P6b: listing location state comes from the member profile.
    ProfilesModule,
    // Wave SYNCSRV: SyncModule provides the (optional) version-bump hook
    // for message writes. SyncModule imports no feature modules, no cycle.
    SyncModule
  ],
  controllers: [NotificationsController, NotificationsStreamController],
  providers: [
    NotificationsService,
    InboundConversationsService,
    DeliveryRetryService,
    // Wave AG6: Expo push driver port (stub default — fail-closed; live
    // env-gated on EXPO_PUSH_DRIVER=live + EXPO_PUSH_ACCESS_TOKEN).
    { provide: EXPO_PUSH_TOKEN, useFactory: () => createExpoPushDriver(process.env) },
    // GAP-H05: first real end-to-end consumer on the default event path —
    // notifies the buyer on delivery-critical order transitions.
    OrderStatusNotificationsListener
  ],
  exports: [NotificationsService, InboundConversationsService, DeliveryRetryService]
})
export class NotificationsModule {}
