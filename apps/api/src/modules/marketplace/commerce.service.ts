import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional
} from '@nestjs/common';
import type { MarketplaceListing, Order, User } from '@agric-platform/shared';
import { newId } from '../../common/async-repository.js';
import { MarketplaceService } from './marketplace.service.js';

/**
 * Cart + coupons service (wave P6) — RECONSTRUCTION. The controller
 * (commerce.controller.ts) references this service but the file was lost
 * in the fix-all push (the single unverified path of the 248-path push):
 * the controller compiled only against the validated tree's copy. This
 * re-implementation restores the exact public contract the controller and
 * module expect. State is in-memory per platform dev doctrine (no
 * DATABASE_URL dependency); a pg-backed cart store is a follow-up wave.
 *
 * Money doctrine: amounts are whole naira (matching MarketplaceListing
 * .priceNaira and the controller DTOs). percentOff is BASIS POINTS
 * (0-10_000) per the DTO's 0..10_000 bound. Coupon discount is computed in
 * pricingFor/validateCoupon; checkout places orders at list price through
 * MarketplaceService.placeOrder (the escrow/payment path applies its own
 * settlement) and redeems the coupon exactly once.
 */

export interface AddItemInput {
  listingId: string;
  quantity: number;
}

export interface ApplyCouponInput {
  code: string;
}

export interface CreateCouponInput {
  code: string;
  /** Basis points off (0-10_000, i.e. 0-100.00%). XOR amountOffNaira. */
  percentOff?: number;
  amountOffNaira?: number;
  minSubtotalNaira?: number;
  maxRedemptions?: number;
  /** ISO date-time; the coupon is invalid after this instant. */
  expiresAt?: string;
}

export interface CartItem {
  id: string;
  listingId: string;
  title: string;
  quantity: number;
  unitPriceNaira: number;
}

export type CartStatus = 'active' | 'abandoned' | 'checked_out';

export interface Cart {
  id: string;
  userId: string;
  items: CartItem[];
  couponCode?: string;
  status: CartStatus;
  createdAt: string;
  updatedAt: string;
  abandonedAt?: string;
}

export interface Coupon {
  code: string;
  percentOffBps?: number;
  amountOffNaira?: number;
  minSubtotalNaira?: number;
  maxRedemptions?: number;
  redeemedCount: number;
  expiresAt?: string;
  active: boolean;
  createdBy: string;
  createdAt: string;
}

export interface CouponValidation {
  valid: boolean;
  reason?: string;
  discountNaira: number;
}

export interface CartPricing {
  cartId: string;
  items: CartItem[];
  subtotalNaira: number;
  couponCode?: string;
  discountNaira: number;
  totalNaira: number;
}

@Injectable()
export class CommerceService {
  private readonly carts = new Map<string, Cart>();
  private readonly coupons = new Map<string, Coupon>();

  constructor(@Optional() private readonly marketplace?: MarketplaceService) {}

  private market(): MarketplaceService {
    if (!this.marketplace) {
      throw new BadRequestException('marketplace service unavailable in this deployment');
    }
    return this.marketplace;
  }

  /** Get-or-create the caller's ACTIVE cart (terminal carts are never reused). */
  async cartFor(userId: string): Promise<Cart> {
    const existing = this.carts.get(userId);
    if (existing && existing.status === 'active') {
      return existing;
    }
    const now = new Date().toISOString();
    const cart: Cart = {
      id: newId('cart'),
      userId,
      items: [],
      status: 'active',
      createdAt: now,
      updatedAt: now
    };
    this.carts.set(userId, cart);
    return cart;
  }

  private async activeCart(userId: string): Promise<Cart> {
    return this.cartFor(userId);
  }

  private touch(cart: Cart): void {
    cart.updatedAt = new Date().toISOString();
  }

  private findItem(cart: Cart, itemId: string): CartItem {
    const item = cart.items.find((i) => i.id === itemId);
    if (!item) {
      throw new NotFoundException(`cart item '${itemId}' not found`);
    }
    return item;
  }

  async addItem(userId: string, input: AddItemInput): Promise<Cart> {
    if (!Number.isInteger(input.quantity) || input.quantity < 1) {
      throw new BadRequestException('quantity must be a positive integer');
    }
    const listing: MarketplaceListing = await this.market().getListing(input.listingId);
    if (!listing.isActive) {
      throw new BadRequestException('listing is not active');
    }
    if (listing.sellerId === userId) {
      throw new BadRequestException('sellers cannot add their own listing to a cart');
    }
    const cart = await this.activeCart(userId);
    const existing = cart.items.find((i) => i.listingId === input.listingId);
    const mergedQuantity = (existing?.quantity ?? 0) + input.quantity;
    if (mergedQuantity > listing.quantity) {
      throw new BadRequestException(`only ${listing.quantity} ${listing.unit} available`);
    }
    if (existing) {
      existing.quantity = mergedQuantity;
      existing.unitPriceNaira = listing.priceNaira;
    } else {
      cart.items.push({
        id: newId('citem'),
        listingId: listing.id,
        title: listing.title,
        quantity: input.quantity,
        unitPriceNaira: listing.priceNaira
      });
    }
    this.touch(cart);
    return cart;
  }

  async updateItemQuantity(userId: string, itemId: string, quantity: number): Promise<Cart> {
    if (!Number.isInteger(quantity) || quantity < 0) {
      throw new BadRequestException('quantity must be a non-negative integer');
    }
    const cart = await this.activeCart(userId);
    const item = this.findItem(cart, itemId);
    if (quantity === 0) {
      cart.items = cart.items.filter((i) => i.id !== itemId);
    } else {
      const listing = await this.market().getListing(item.listingId);
      if (quantity > listing.quantity) {
        throw new BadRequestException(`only ${listing.quantity} ${listing.unit} available`);
      }
      item.quantity = quantity;
      item.unitPriceNaira = listing.priceNaira;
    }
    this.touch(cart);
    return cart;
  }

  async removeItem(userId: string, itemId: string): Promise<Cart> {
    const cart = await this.activeCart(userId);
    this.findItem(cart, itemId);
    cart.items = cart.items.filter((i) => i.id !== itemId);
    this.touch(cart);
    return cart;
  }

  async clearCart(userId: string): Promise<Cart> {
    const cart = await this.activeCart(userId);
    cart.items = [];
    cart.couponCode = undefined;
    this.touch(cart);
    return cart;
  }

  private subtotal(cart: Cart): number {
    return cart.items.reduce((sum, i) => sum + i.unitPriceNaira * i.quantity, 0);
  }

  /** Discount for a coupon against a subtotal (0 when the coupon is invalid). */
  private discountFor(coupon: Coupon, subtotalNaira: number): number {
    const raw =
      coupon.percentOffBps !== undefined
        ? Math.floor((subtotalNaira * coupon.percentOffBps) / 10_000)
        : (coupon.amountOffNaira ?? 0);
    return Math.min(Math.max(raw, 0), subtotalNaira);
  }

  /** Pure validation — no mutation; reason strings are stable for clients. */
  async validateCoupon(code: string, subtotalNaira: number): Promise<CouponValidation> {
    const coupon = this.coupons.get(code.trim().toUpperCase());
    if (!coupon || !coupon.active) {
      return { valid: false, reason: 'coupon_not_found', discountNaira: 0 };
    }
    if (coupon.expiresAt && Date.parse(coupon.expiresAt) <= Date.now()) {
      return { valid: false, reason: 'coupon_expired', discountNaira: 0 };
    }
    if (coupon.maxRedemptions !== undefined && coupon.redeemedCount >= coupon.maxRedemptions) {
      return { valid: false, reason: 'coupon_exhausted', discountNaira: 0 };
    }
    if (
      coupon.minSubtotalNaira !== undefined &&
      subtotalNaira < coupon.minSubtotalNaira
    ) {
      return { valid: false, reason: 'below_min_subtotal', discountNaira: 0 };
    }
    return { valid: true, discountNaira: this.discountFor(coupon, subtotalNaira) };
  }

  private async requireValidCoupon(code: string, subtotalNaira: number): Promise<Coupon> {
    const validation = await this.validateCoupon(code, subtotalNaira);
    if (!validation.valid) {
      throw new BadRequestException(`coupon rejected: ${validation.reason}`);
    }
    return this.coupons.get(code.trim().toUpperCase())!;
  }

  async applyCoupon(userId: string, input: ApplyCouponInput): Promise<Cart> {
    const cart = await this.activeCart(userId);
    const code = input.code.trim().toUpperCase();
    await this.requireValidCoupon(code, this.subtotal(cart));
    cart.couponCode = code;
    this.touch(cart);
    return cart;
  }

  async removeCoupon(userId: string): Promise<Cart> {
    const cart = await this.activeCart(userId);
    cart.couponCode = undefined;
    this.touch(cart);
    return cart;
  }

  async pricingFor(userId: string): Promise<CartPricing> {
    const cart = await this.activeCart(userId);
    const subtotalNaira = this.subtotal(cart);
    let discountNaira = 0;
    if (cart.couponCode) {
      const validation = await this.validateCoupon(cart.couponCode, subtotalNaira);
      // An invalidated coupon (expired/exhausted since application) is
      // reported, not silently charged through: discount 0 + full total.
      discountNaira = validation.valid ? validation.discountNaira : 0;
    }
    return {
      cartId: cart.id,
      items: cart.items,
      subtotalNaira,
      couponCode: cart.couponCode,
      discountNaira,
      totalNaira: subtotalNaira - discountNaira
    };
  }

  /**
   * Convert cart items into marketplace orders (idempotent per cart+item),
   * redeem the applied coupon exactly once, and close the cart.
   */
  async checkout(
    userId: string,
    actor: User,
    itemIds?: string[]
  ): Promise<{ orders: Order[]; pricing: CartPricing; couponRedeemed?: string }> {
    const cart = await this.activeCart(userId);
    const selected = itemIds?.length
      ? cart.items.filter((i) => itemIds.includes(i.id))
      : cart.items;
    if (selected.length === 0) {
      throw new BadRequestException('cart is empty');
    }
    const missing = (itemIds ?? []).filter((id) => !cart.items.some((i) => i.id === id));
    if (missing.length > 0) {
      throw new NotFoundException(`cart items not found: ${missing.join(', ')}`);
    }
    const pricing = await this.pricingFor(userId);
    const orders: Order[] = [];
    for (const item of selected) {
      orders.push(
        await this.market().placeOrder(
          item.listingId,
          actor.id,
          item.quantity,
          `${cart.id}:${item.id}`
        )
      );
    }
    let couponRedeemed: string | undefined;
    if (cart.couponCode) {
      const coupon = this.coupons.get(cart.couponCode);
      if (coupon) {
        coupon.redeemedCount += 1;
        couponRedeemed = coupon.code;
      }
    }
    cart.items = cart.items.filter((i) => !selected.some((s) => s.id === i.id));
    cart.couponCode = undefined;
    if (cart.items.length === 0) {
      cart.status = 'checked_out';
    }
    this.touch(cart);
    return { orders, pricing, couponRedeemed };
  }

  async abandonCart(userId: string): Promise<Cart> {
    const cart = await this.activeCart(userId);
    cart.status = 'abandoned';
    cart.abandonedAt = new Date().toISOString();
    this.touch(cart);
    return cart;
  }

  async listCoupons(): Promise<Coupon[]> {
    return [...this.coupons.values()].sort((a, b) => a.code.localeCompare(b.code));
  }

  async createCoupon(input: CreateCouponInput, actor: User): Promise<Coupon> {
    const code = input.code.trim().toUpperCase();
    if (code.length < 3) {
      throw new BadRequestException('coupon code must be at least 3 characters');
    }
    const hasPercent = input.percentOff !== undefined && input.percentOff > 0;
    const hasAmount = input.amountOffNaira !== undefined && input.amountOffNaira > 0;
    if (hasPercent === hasAmount) {
      throw new BadRequestException('provide exactly one of percentOff or amountOffNaira');
    }
    if (input.expiresAt !== undefined && !Number.isFinite(Date.parse(input.expiresAt))) {
      throw new BadRequestException('expiresAt must be an ISO date-time');
    }
    if (this.coupons.has(code)) {
      throw new BadRequestException(`coupon '${code}' already exists`);
    }
    const coupon: Coupon = {
      code,
      percentOffBps: hasPercent ? input.percentOff : undefined,
      amountOffNaira: hasAmount ? input.amountOffNaira : undefined,
      minSubtotalNaira: input.minSubtotalNaira,
      maxRedemptions: input.maxRedemptions,
      redeemedCount: 0,
      expiresAt: input.expiresAt,
      active: true,
      createdBy: actor.id,
      createdAt: new Date().toISOString()
    };
    this.coupons.set(code, coupon);
    return coupon;
  }

  async deactivateCoupon(code: string, _actor: User): Promise<Coupon> {
    const coupon = this.coupons.get(code.trim().toUpperCase());
    if (!coupon) {
      throw new NotFoundException(`coupon '${code}' not found`);
    }
    coupon.active = false;
    return coupon;
  }
}
