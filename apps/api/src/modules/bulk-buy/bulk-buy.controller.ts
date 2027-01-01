import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  UseGuards
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsIn, IsISO8601, IsNumber, IsPositive, IsString, MaxLength } from 'class-validator';
import type { User } from '@agric-platform/shared';
import { CurrentUser } from '../../common/auth/current-user.decorator.js';
import { Authenticated } from '../../common/auth/roles.decorator.js';
import { RolesGuard } from '../../common/auth/roles.guard.js';
import { BulkBuyService } from './bulk-buy.service.js';

class CreatePoolDto {
  @IsString()
  @MaxLength(80)
  groupId!: string;

  @IsString()
  @MaxLength(60)
  commodity!: string;

  @IsIn(['kg', 'bag50', 'litre', 'unit'])
  unit!: 'kg' | 'bag50' | 'litre' | 'unit';

  @IsNumber()
  @IsPositive()
  @Type(() => Number)
  targetQuantity!: number;

  @IsISO8601()
  deadlineAt!: string;
}

class PledgeDto {
  @IsNumber()
  @IsPositive()
  @Type(() => Number)
  quantity!: number;
}

/**
 * Wave AG6 innovation I4 — group bulk-buy pools. All endpoints are
 * authenticated; membership in the pool's buyer group is enforced by the
 * service. Pledges are commitments only — no money moves here.
 */
@ApiTags('bulk-buy')
@Controller('bulk-buy')
@UseGuards(RolesGuard)
export class BulkBuyController {
  constructor(private readonly bulkBuy: BulkBuyService) {}

  @Post('pools')
  @Authenticated()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Create a bulk-buy pool for a buyer group (members only).' })
  async createPool(@Body() dto: CreatePoolDto, @CurrentUser() actor: User | null) {
    if (!actor) {
      throw new ForbiddenException('Sign-in required');
    }
    return { data: await this.bulkBuy.createPool(actor, dto) };
  }

  @Get('pools')
  @Authenticated()
  @ApiOperation({ summary: 'List pools for a buyer group (members only).' })
  async listPools(@Query('groupId') groupId: string, @CurrentUser() actor: User | null) {
    if (!actor) {
      throw new ForbiddenException('Sign-in required');
    }
    return { data: await this.bulkBuy.listForGroup(actor, groupId ?? '') };
  }

  @Get('pools/:id')
  @Authenticated()
  @ApiOperation({ summary: 'Pool detail with pledge totals and progress.' })
  async getPool(@Param('id') id: string, @CurrentUser() actor: User | null) {
    if (!actor) {
      throw new ForbiddenException('Sign-in required');
    }
    return { data: await this.bulkBuy.getPool(id) };
  }

  @Post('pools/:id/pledges')
  @Authenticated()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Pledge a quantity to an open pool (upsert per member). Reaching the target flips the pool and fires one on-target event.'
  })
  async pledge(@Param('id') id: string, @Body() dto: PledgeDto, @CurrentUser() actor: User | null) {
    if (!actor) {
      throw new ForbiddenException('Sign-in required');
    }
    return { data: await this.bulkBuy.pledge(actor, id, dto.quantity) };
  }

  @Delete('pools/:id/pledges')
  @Authenticated()
  @ApiOperation({ summary: 'Withdraw your pledge from an open pool.' })
  async withdraw(@Param('id') id: string, @CurrentUser() actor: User | null) {
    if (!actor) {
      throw new ForbiddenException('Sign-in required');
    }
    return { data: await this.bulkBuy.withdraw(actor, id) };
  }

  @Post('pools/:id/close')
  @Authenticated()
  @ApiOperation({ summary: 'Close a pool (creator or admin).' })
  async close(@Param('id') id: string, @CurrentUser() actor: User | null) {
    if (!actor) {
      throw new ForbiddenException('Sign-in required');
    }
    return { data: await this.bulkBuy.close(actor, id) };
  }
}
