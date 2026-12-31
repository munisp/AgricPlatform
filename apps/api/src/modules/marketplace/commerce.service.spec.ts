import { describe, expect, it } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { MarketplaceListing, Order } from '@agric-platform/shared';
import type { MarketplaceService } from './marketplace.service.js';
import { CommerceService } from './commerce.service.js';

const listing: MarketplaceListing = {
  id: 'listing-1',
  sellerId: 'seller-1',
  kind: 'produce',
  title: 'Maize 50kg',
  quantity: 10,
  unit: 'bag',
  priceNaira: 40_000,
  location: { state: 'Kaduna', lga: 'Zaria' },
  isActive: true
} as MarketplaceListing;

function marketplaceStub(): MarketplaceService {
  const orders: Order[] = [];
  return {
    async getListing(id: string) {
      if (id !== listing.id) throw new NotFoundException('not found');
      return listing;
    },
    async placeOrder(listingId: string, buyerId: string, quantity: number, key?: string) {
      const order: Order = {
        id: `order-${orders.length + 1}`,
        listingId,
        buyerId,
        sellerId: listing.sellerId,
        quantity,
        totalNaira: listing.priceNaira * quantity,
        status: 'requested',
        escrowRequired: false,
        idempotencyKey: key,
        createdAt: new Date().toISOString()
      };
      orders.push(order);
      return order;
    }
  } as unknown as MarketplaceService;
}

const actor = { id: 'buyer-1' } as never;
const admin = { id: 'admin-1' } as never;

function svc() {
  return new CommerceService(marketplaceStub());
}

describe('CommerceService cart', () => {
  it('creates a cart, merges repeat adds, prices the subtotal', async () => {
    const c = svc();
    await c.addItem('buyer-1', { listingId: 'listing-1', quantity: 1 });
    const cart = await c.addItem('buyer-1', { listingId: 'listing-1', quantity: 2 });
    expect(cart.items).toHaveLength(1);
    expect(cart.items[0].quantity).toBe(3);
    const pricing = await c.pricingFor('buyer-1');
    expect(pricing.subtotalNaira).toBe(120_000);
    expect(pricing.totalNaira).toBe(120_000);
  });

  it('enforces listing stock and seller-self rules', async () => {
    const c = svc();
    await expect(c.addItem('buyer-1', { listingId: 'listing-1', quantity: 11 })).rejects.toThrow(
      /only 10/
    );
    await expect(c.addItem('seller-1', { listingId: 'listing-1', quantity: 1 })).rejects.toThrow(
      /own listing/
    );
  });

  it('updates quantities (0 removes) and clears', async () => {
    const c = svc();
    const cart = await c.addItem('buyer-1', { listingId: 'listing-1', quantity: 2 });
    const itemId = cart.items[0].id;
    await c.updateItemQuantity('buyer-1', itemId, 5);
    expect((await c.cartFor('buyer-1')).items[0].quantity).toBe(5);
    await c.updateItemQuantity('buyer-1', itemId, 0);
    expect((await c.cartFor('buyer-1')).items).toHaveLength(0);
    await expect(c.updateItemQuantity('buyer-1', itemId, 1)).rejects.toThrow(NotFoundException);
  });
});

describe('CommerceService coupons', () => {
  it('creates, applies, prices with a percent (bps) coupon', async () => {
    const c = svc();
    await c.createCoupon({ code: 'HARVEST26', percentOff: 1_000 }, admin); // 10.00%
    await c.addItem('buyer-1', { listingId: 'listing-1', quantity: 2 });
    await c.applyCoupon('buyer-1', { code: 'harvest26' }); // case-insensitive
    const pricing = await c.pricingFor('buyer-1');
    expect(pricing.discountNaira).toBe(8_000);
    expect(pricing.totalNaira).toBe(72_000);
  });

  it('enforces min-subtotal and one-of percent/amount', async () => {
    const c = svc();
    await expect(
      c.createCoupon({ code: 'BAD1', percentOff: 500, amountOffNaira: 100 }, admin)
    ).rejects.toThrow(/exactly one/);
    await c.createCoupon({ code: 'MIN1', amountOffNaira: 1_000, minSubtotalNaira: 100_000 }, admin);
    await c.addItem('buyer-1', { listingId: 'listing-1', quantity: 1 });
    await expect(c.applyCoupon('buyer-1', { code: 'MIN1' })).rejects.toThrow(/below_min_subtotal/);
  });

  it('redeems a coupon exactly once at checkout and closes the cart', async () => {
    const c = svc();
    const coupon = await c.createCoupon({ code: 'ONCE', amountOffNaira: 500, maxRedemptions: 1 }, admin);
    await c.addItem('buyer-1', { listingId: 'listing-1', quantity: 1 });
    await c.applyCoupon('buyer-1', { code: 'ONCE' });
    const result = await c.checkout('buyer-1', actor);
    expect(result.orders).toHaveLength(1);
    expect(result.couponRedeemed).toBe('ONCE');
    expect(coupon.redeemedCount).toBe(1);
    // Cart closed; a fresh active cart is created on next read.
    const next = await c.cartFor('buyer-1');
    expect(next.status).toBe('active');
    expect(next.items).toHaveLength(0);
    // Exhausted coupon can no longer be applied.
    await c.addItem('buyer-1', { listingId: 'listing-1', quantity: 1 });
    await expect(c.applyCoupon('buyer-1', { code: 'ONCE' })).rejects.toThrow(/coupon_exhausted/);
  });

  it('validates without mutation', async () => {
    const c = svc();
    await c.createCoupon({ code: 'VLD1', percentOff: 2_000 }, admin);
    const res = await c.validateCoupon('VLD1', 50_000);
    expect(res).toEqual({ valid: true, discountNaira: 10_000 });
    expect((await c.validateCoupon('NOPE', 50_000)).reason).toBe('coupon_not_found');
  });

  it('deactivates coupons (admin)', async () => {
    const c = svc();
    await c.createCoupon({ code: 'GONE', percentOff: 100 }, admin);
    await c.deactivateCoupon('GONE', admin);
    expect((await c.validateCoupon('GONE', 10_000)).reason).toBe('coupon_not_found');
  });

  it('supports partial checkout by item ids', async () => {
    const c = svc();
    const cart = await c.addItem('buyer-1', { listingId: 'listing-1', quantity: 1 });
    const result = await c.checkout('buyer-1', actor, [cart.items[0].id]);
    expect(result.orders).toHaveLength(1);
    await expect(c.checkout('buyer-1', actor, ['missing'])).rejects.toThrow(BadRequestException);
  });
});
