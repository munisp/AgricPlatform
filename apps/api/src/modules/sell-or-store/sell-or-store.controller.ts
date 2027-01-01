import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RolesGuard } from '../../common/auth/roles.guard.js';
import { SellOrStoreService } from './sell-or-store.service.js';

/**
 * Wave AG6 innovation I2 — sell-or-store advisor. Read-only decision
 * support; the answer is advisory-only and never a price guarantee.
 */
@ApiTags('sell-or-store')
@Controller('sell-or-store')
@UseGuards(RolesGuard)
export class SellOrStoreController {
  constructor(private readonly sellOrStore: SellOrStoreService) {}

  @Get('advice')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Sell-now vs store verdict for a crop, built from observed market prices. Fails closed when price data is insufficient.'
  })
  async advice(
    @Query('crop') crop: string,
    @Query('storageDays') storageDays: string,
    @Query('state') state?: string,
    @Query('market') market?: string
  ) {
    return {
      data: await this.sellOrStore.advise({
        crop: crop ?? '',
        storageDays: Number(storageDays ?? '0'),
        ...(state ? { state } : {}),
        ...(market ? { market } : {})
      })
    };
  }
}
