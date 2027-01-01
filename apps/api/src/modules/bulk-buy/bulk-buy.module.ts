import { Module } from '@nestjs/common';
import { BulkBuyController } from './bulk-buy.controller.js';
import { BulkBuyService } from './bulk-buy.service.js';

/**
 * Wave AG6 innovation I4 — group bulk-buy pools. Buyer-group and
 * membership repositories come from the global DatabaseModule; the
 * commerce module that owns them imports nothing from here (no cycle).
 */
@Module({
  controllers: [BulkBuyController],
  providers: [BulkBuyService],
  exports: [BulkBuyService]
})
export class BulkBuyModule {}
