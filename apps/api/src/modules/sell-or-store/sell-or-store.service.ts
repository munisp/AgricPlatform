import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { COMMODITY_PRICE_REPOSITORY } from '../../database/persistence.tokens.js';
import type {
  CommodityPrice,
  CommodityPriceRepository
} from '../../database/repositories/commodity-price.repository.js';

/**
 * Wave AG6 innovation I2 — sell-or-store advisor.
 * Answers the farmer's hardest post-harvest question: sell now or store?
 * The verdict is built ONLY from observed market prices (the same
 * ingested commodity feed that powers price-wire) plus the farmer's
 * storage window. Fail-closed doctrine: fewer than MIN_OBSERVATIONS
 * observations in the window → available:false, never a guessed trend.
 * Every answer carries the advisory_only provenance — this is decision
 * support, not a price guarantee.
 */

export const SELL_OR_STORE_WINDOW_DAYS = 84; // ~12 weeks of observations
export const SELL_OR_STORE_MIN_OBSERVATIONS = 4;
/** Verdict thresholds: weekly trend steeper than ±2% breaks the tie. */
export const SELL_OR_STORE_TREND_THRESHOLD_PCT = 2;

export type SellOrStoreVerdict = 'sell_now' | 'sell_soon' | 'store_short' | 'store_long';

export interface SellOrStoreAdvice {
  available: boolean;
  reason?: 'insufficient_price_data';
  verdict?: SellOrStoreVerdict;
  trendPctPerWeek?: number;
  observationCount?: number;
  windowDays?: number;
  storageDays?: number;
  /** Plain-language reasoning (en; USSD/IVR render their own locales). */
  explanation?: string;
  provenance: 'advisory_only_not_a_price_guarantee';
}

export interface SellOrStoreInput {
  crop: string;
  state?: string;
  market?: string;
  /** Days the farmer can realistically store the crop (0 = cannot store). */
  storageDays: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

@Injectable()
export class SellOrStoreService {
  constructor(
    @Inject(COMMODITY_PRICE_REPOSITORY)
    private readonly prices: CommodityPriceRepository
  ) {}

  async advise(input: SellOrStoreInput, now: Date = new Date()): Promise<SellOrStoreAdvice> {
    const crop = input.crop.trim().toLowerCase();
    if (!crop) {
      throw new BadRequestException('crop is required');
    }
    if (!Number.isFinite(input.storageDays) || input.storageDays < 0) {
      throw new BadRequestException('storageDays must be a non-negative number');
    }
    const windowStartIso = new Date(
      now.getTime() - SELL_OR_STORE_WINDOW_DAYS * 86_400_000
    ).toISOString();
    const observations = (
      await this.prices.find({
        commodity: crop,
        ...(input.state ? { state: input.state } : {}),
        ...(input.market ? { market: input.market } : {})
      })
    )
      .filter((price) => price.observedAt >= windowStartIso)
      .sort((a, b) => a.observedAt.localeCompare(b.observedAt));

    if (observations.length < SELL_OR_STORE_MIN_OBSERVATIONS) {
      // Fail closed: no trend claim without data.
      return {
        available: false,
        reason: 'insufficient_price_data',
        provenance: 'advisory_only_not_a_price_guarantee'
      };
    }

    const trendPctPerWeek = this.weeklyTrendPct(observations);
    const canStore = input.storageDays >= 14;
    const canStoreLong = input.storageDays >= 42;
    const latest = observations[observations.length - 1];

    let verdict: SellOrStoreVerdict;
    let explanation: string;
    if (trendPctPerWeek >= SELL_OR_STORE_TREND_THRESHOLD_PCT && canStore) {
      verdict = canStoreLong ? 'store_long' : 'store_short';
      explanation =
        `Prices for ${crop} at ${latest.market} rose about ${trendPctPerWeek.toFixed(1)}% per week ` +
        `over the last ${SELL_OR_STORE_WINDOW_DAYS} days. If your crop stores safely for ` +
        `${input.storageDays} days, waiting is likely worth it — watch for the trend turning.`;
    } else if (trendPctPerWeek <= -SELL_OR_STORE_TREND_THRESHOLD_PCT) {
      verdict = 'sell_now';
      explanation =
        `Prices for ${crop} at ${latest.market} fell about ${Math.abs(trendPctPerWeek).toFixed(1)}% ` +
        `per week over the last ${SELL_OR_STORE_WINDOW_DAYS} days. Selling now beats waiting.`;
    } else if (canStore) {
      verdict = 'sell_soon';
      explanation =
        `Prices for ${crop} at ${latest.market} are roughly flat (${trendPctPerWeek.toFixed(1)}% ` +
        `per week). Storage gains little — sell soon and avoid storage losses.`;
    } else {
      verdict = 'sell_now';
      explanation =
        `Prices for ${crop} at ${latest.market} are roughly flat and your crop stores less than ` +
        `14 days — sell now rather than risk spoilage.`;
    }

    return {
      available: true,
      verdict,
      trendPctPerWeek: Math.round(trendPctPerWeek * 10) / 10,
      observationCount: observations.length,
      windowDays: SELL_OR_STORE_WINDOW_DAYS,
      storageDays: input.storageDays,
      explanation,
      provenance: 'advisory_only_not_a_price_guarantee'
    };
  }

  /**
   * Weekly trend: weekly median prices, then first-half vs second-half
   * average converted to a per-week percentage. Medians blunt one-off
   * market-day spikes.
   */
  private weeklyTrendPct(observations: CommodityPrice[]): number {
    const firstMs = Date.parse(observations[0].observedAt);
    const weeks = new Map<number, number[]>();
    for (const obs of observations) {
      const weekIndex = Math.floor((Date.parse(obs.observedAt) - firstMs) / (7 * 86_400_000));
      const bucket = weeks.get(weekIndex) ?? [];
      bucket.push(obs.priceNgn);
      weeks.set(weekIndex, bucket);
    }
    const weeklyMedians = [...weeks.keys()]
      .sort((a, b) => a - b)
      .map((week) => ({ week, median: median(weeks.get(week)!) }));
    if (weeklyMedians.length < 2) {
      return 0;
    }
    const half = Math.floor(weeklyMedians.length / 2);
    const firstHalf = weeklyMedians.slice(0, Math.max(1, half));
    const secondHalf = weeklyMedians.slice(Math.max(1, half));
    const avg = (rows: { median: number }[]) =>
      rows.reduce((sum, row) => sum + row.median, 0) / rows.length;
    const firstAvg = avg(firstHalf);
    const secondAvg = avg(secondHalf);
    const weeksSpan = Math.max(1, weeklyMedians[weeklyMedians.length - 1].week - weeklyMedians[0].week);
    if (firstAvg <= 0) {
      return 0;
    }
    return ((secondAvg - firstAvg) / firstAvg / weeksSpan) * 100;
  }
}
