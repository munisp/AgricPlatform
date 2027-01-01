import { Module } from '@nestjs/common';
import { SellOrStoreController } from './sell-or-store.controller.js';
import { SellOrStoreService } from './sell-or-store.service.js';

/**
 * Wave AG6 innovation I2 — sell-or-store advisor. Stateless: reads the
 * ingested commodity price feed (COMMODITY_PRICE_REPOSITORY, global
 * DatabaseModule) and never persists advice.
 */
@Module({
  controllers: [SellOrStoreController],
  providers: [SellOrStoreService],
  exports: [SellOrStoreService]
})
export class SellOrStoreModule {}
