import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength
} from 'class-validator';
import type { User } from '@agric-platform/shared';
import { CurrentUser } from '../../common/auth/current-user.decorator.js';
import { assertSelfOrAdmin } from '../../common/auth/ownership.js';
import { Authenticated, Roles } from '../../common/auth/roles.decorator.js';
import { RolesGuard } from '../../common/auth/roles.guard.js';
import { CommerceService } from './commerce.service.js';
import type { CartPricing, Coupon, CouponValidation } from './commerce.service.js';

class AddCartItemDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  listingId!: string;

  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity!: number;
}

class UpdateCartItemDto {
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  quantity!: number;
}

class ApplyCouponDto {
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  code!: string;
}

class CreateCouponDto {
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  code!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000)
  percentOff?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  amountOffNaira?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  minSubtotalNaira?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  maxRedemptions?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  listingIds?: string[];

  @IsOptional()
  @IsString()
  expiresAt?: string;
}

/**
 * Commerce layer on top of the marketplace order flow: per-buyer carts,
 * coupons and checkout. Checkout delegates to MarketplaceService.placeOrder
 * per line so pricing, escrow and fulfilment stay single-sourced.
 */
@ApiTags('commerce')
@Controller('commerce')
export class CommerceController {
  constructor(private readonly commerce: CommerceService) {}

  @Get('cart')
  @UseGuards(RolesGuard)
  @Authenticated()
  @ApiOperation({ summary: 'Fetch the caller\'s open cart with computed pricing.' })
  async getCart(@CurrentUser() actor: User | null): Promise<{ data: CartPricing }> {
    const user = this.requireUser(actor);
    return { data: await this.commerce.pricingFor(user.id) };
  }

  @Post('cart/items')
  @UseGuards(RolesGuard)
  @Authenticated()
  @ApiOperation({ summary: 'Add a listing to the caller\'s cart (merges on repeat add).' })
  async addItem(
    @Body() body: AddCartItemDto,
    @CurrentUser() actor: User | null
  ): Promise<{ data: CartPricing }> {
    const user = this.requireUser(actor);
    await this.commerce.addItem(user.id, { listingId: body.listingId, quantity: body.quantity });
    return { data: await this.commerce.pricingFor(user.id) };
  }

  @Patch('cart/items/:listingId')
  @UseGuards(RolesGuard)
  @Authenticated()
  @ApiOperation({ summary: 'Update a cart line quantity (0 removes the line).' })
  async updateItem(
    @Param('listingId') listingId: string,
    @Body() body: UpdateCartItemDto,
    @CurrentUser() actor: User | null
  ): Promise<{ data: CartPricing }> {
    const user = this.requireUser(actor);
    await this.commerce.updateItemQuantity(user.id, listingId, body.quantity);
    return { data: await this.commerce.pricingFor(user.id) };
  }

  @Delete('cart/items/:listingId')
  @UseGuards(RolesGuard)
  @Authenticated()
  @ApiOperation({ summary: 'Remove a single line from the cart.' })
  async removeItem(
    @Param('listingId') listingId: string,
    @CurrentUser() actor: User | null
  ): Promise<{ data: CartPricing }> {
    const user = this.requireUser(actor);
    await this.commerce.removeItem(user.id, listingId);
    return { data: await this.commerce.pricingFor(user.id) };
  }

  @Delete('cart')
  @UseGuards(RolesGuard)
  @Authenticated()
  @ApiOperation({ summary: 'Abandon the caller\'s open cart.' })
  async abandonCart(@CurrentUser() actor: User | null): Promise<{ data: { abandoned: boolean } }> {
    const user = this.requireUser(actor);
    return { data: { abandoned: await this.commerce.abandonCart(user.id) } };
  }

  @Post('cart/coupon')
  @UseGuards(RolesGuard)
  @Authenticated()
  @ApiOperation({ summary: 'Apply a coupon code to the open cart.' })
  async applyCoupon(
    @Body() body: ApplyCouponDto,
    @CurrentUser() actor: User | null
  ): Promise<{ data: CouponValidation }> {
    const user = this.requireUser(actor);
    return { data: await this.commerce.applyCoupon(user.id, body.code) };
  }

  @Delete('cart/coupon')
  @UseGuards(RolesGuard)
  @Authenticated()
  @ApiOperation({ summary: 'Remove the applied coupon from the open cart.' })
  async removeCoupon(@CurrentUser() actor: User | null): Promise<{ data: CartPricing }> {
    const user = this.requireUser(actor);
    await this.commerce.removeCoupon(user.id);
    return { data: await this.commerce.pricingFor(user.id) };
  }

  @Post('cart/checkout')
  @UseGuards(RolesGuard)
  @Authenticated()
  @ApiOperation({
    summary:
      'Place one marketplace order per cart line (idempotent per line), redeem the coupon once, and close the cart.'
  })
  async checkout(@CurrentUser() actor: User | null): Promise<{ data: { orderIds: string[] } }> {
    const user = this.requireUser(actor);
    return { data: { orderIds: await this.commerce.checkout(user.id) } };
  }

  @Get('coupons')
  @UseGuards(RolesGuard)
  @Roles('admin')
  @ApiOperation({ summary: 'List all coupons (admin).' })
  async listCoupons(): Promise<{ data: Coupon[] }> {
    return { data: await this.commerce.listCoupons() };
  }

  @Post('coupons')
  @UseGuards(RolesGuard)
  @Roles('admin')
  @ApiOperation({ summary: 'Create a coupon (admin). Exactly one of percentOff / amountOffNaira.' })
  async createCoupon(@Body() body: CreateCouponDto): Promise<{ data: Coupon }> {
    return {
      data: await this.commerce.createCoupon({
        code: body.code,
        percentOff: body.percentOff,
        amountOffNaira: body.amountOffNaira,
        minSubtotalNaira: body.minSubtotalNaira,
        maxRedemptions: body.maxRedemptions,
        listingIds: body.listingIds,
        expiresAt: body.expiresAt
      })
    };
  }

  @Delete('coupons/:code')
  @UseGuards(RolesGuard)
  @Roles('admin')
  @ApiOperation({ summary: 'Deactivate a coupon (admin).' })
  async deactivateCoupon(@Param('code') code: string): Promise<{ data: { deactivated: boolean } }> {
    return { data: { deactivated: await this.commerce.deactivateCoupon(code) } };
  }

  @Get('coupons/:code/validate')
  @UseGuards(RolesGuard)
  @Authenticated()
  @ApiOperation({ summary: 'Validate a coupon code against the caller\'s open cart.' })
  async validateCoupon(
    @Param('code') code: string,
    @CurrentUser() actor: User | null,
    @Query('subtotalNaira') subtotalNaira?: string
  ): Promise<{ data: CouponValidation }> {
    const user = this.requireUser(actor);
    const override = subtotalNaira != null ? Number.parseInt(subtotalNaira, 10) : undefined;
    if (override != null && (!Number.isFinite(override) || override < 0)) {
      throw new ForbiddenException('subtotalNaira must be a non-negative integer');
    }
    return { data: await this.commerce.validateCoupon(user.id, code, override) };
  }

  private requireUser(actor: User | null): User {
    if (!actor) {
      throw new ForbiddenException('authenticated user required');
    }
    return actor;
  }
}
