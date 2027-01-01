import { describe, expect, it } from 'vitest';
import { createInMemoryCommodityPriceRepository } from '../../database/repositories/commodity-price.repository.js';
import type { CommodityPrice } from '../../database/repositories/commodity-price.repository.js';
import { SellOrStoreService } from './sell-or-store.service.js';

/**
 * Wave AG6 innovation I2 — sell-or-store advisor: verdict logic + the
 * fail-closed posture when price data is thin.
 */

const NOW = new Date('2027-03-15T12:00:00.000Z');

function price(commodity: string, market: string, priceNgn: number, daysAgo: number): CommodityPrice {
  const observed = new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString();
  return {
    id: `p-${commodity}-${market}-${daysAgo}`,
    commodity,
    market,
    state: 'Kaduna',
    priceNgn,
    source: 'test-feed',
    observedAt: observed,
    ingestedAt: observed
  };
}

function build(seed: CommodityPrice[]) {
  return new SellOrStoreService(createInMemoryCommodityPriceRepository(seed));
}

describe('SellOrStoreService (wave AG6 I2)', () => {
  it('fails closed with insufficient data (never invents a trend)', async () => {
    const service = build([price('maize', 'Zaria', 500, 3)]);
    const advice = await service.advise({ crop: 'maize', storageDays: 30 }, NOW);
    expect(advice.available).toBe(false);
    expect(advice.reason).toBe('insufficient_price_data');
    expect(advice.verdict).toBeUndefined();
    expect(advice.provenance).toBe('advisory_only_not_a_price_guarantee');
  });

  it('rising prices + storage window → store, with honest reasoning', async () => {
    const service = build([
      price('maize', 'Zaria', 400, 77),
      price('maize', 'Zaria', 420, 63),
      price('maize', 'Zaria', 460, 42),
      price('maize', 'Zaria', 500, 21),
      price('maize', 'Zaria', 560, 3)
    ]);
    const advice = await service.advise({ crop: 'maize', storageDays: 60 }, NOW);
    expect(advice.available).toBe(true);
    expect(advice.verdict).toBe('store_long');
    expect(advice.trendPctPerWeek).toBeGreaterThan(2);
    expect(advice.explanation).toContain('rose');
  });

  it('falling prices → sell now even with storage available', async () => {
    const service = build([
      price('maize', 'Zaria', 600, 77),
      price('maize', 'Zaria', 550, 63),
      price('maize', 'Zaria', 500, 42),
      price('maize', 'Zaria', 450, 21),
      price('maize', 'Zaria', 400, 3)
    ]);
    const advice = await service.advise({ crop: 'maize', storageDays: 60 }, NOW);
    expect(advice.available).toBe(true);
    expect(advice.verdict).toBe('sell_now');
    expect(advice.explanation).toContain('fell');
  });

  it('flat prices + storage → sell soon (storage gains little)', async () => {
    const service = build([
      price('maize', 'Zaria', 500, 77),
      price('maize', 'Zaria', 505, 63),
      price('maize', 'Zaria', 498, 42),
      price('maize', 'Zaria', 502, 21),
      price('maize', 'Zaria', 500, 3)
    ]);
    const advice = await service.advise({ crop: 'maize', storageDays: 30 }, NOW);
    expect(advice.verdict).toBe('sell_soon');
  });

  it('rising prices but no storage → sell now (spoilage beats waiting)', async () => {
    const service = build([
      price('maize', 'Zaria', 400, 77),
      price('maize', 'Zaria', 450, 42),
      price('maize', 'Zaria', 500, 21),
      price('maize', 'Zaria', 560, 3)
    ]);
    const advice = await service.advise({ crop: 'maize', storageDays: 0 }, NOW);
    expect(advice.verdict).toBe('sell_now');
  });

  it('observations older than the window do not count', async () => {
    const service = build([
      price('maize', 'Zaria', 400, 200),
      price('maize', 'Zaria', 420, 180),
      price('maize', 'Zaria', 440, 150),
      price('maize', 'Zaria', 460, 120)
    ]);
    const advice = await service.advise({ crop: 'maize', storageDays: 30 }, NOW);
    expect(advice.available).toBe(false);
    expect(advice.reason).toBe('insufficient_price_data');
  });

  it('filters by market when one is given', async () => {
    const service = build([
      price('maize', 'Zaria', 400, 70),
      price('maize', 'Zaria', 420, 50),
      price('maize', 'Zaria', 460, 30),
      price('maize', 'Zaria', 500, 5),
      // A different market's collapse must not drag Zaria's verdict down.
      price('maize', 'Lagos', 900, 70),
      price('maize', 'Lagos', 500, 30),
      price('maize', 'Lagos', 300, 5)
    ]);
    const advice = await service.advise({ crop: 'maize', market: 'Zaria', storageDays: 30 }, NOW);
    expect(advice.available).toBe(true);
    expect(advice.trendPctPerWeek).toBeGreaterThan(0);
  });

  it('rejects a negative storage window and blank crop', async () => {
    const service = build([]);
    await expect(service.advise({ crop: 'maize', storageDays: -1 }, NOW)).rejects.toThrow(
      /storageDays/
    );
    await expect(service.advise({ crop: '  ', storageDays: 0 }, NOW)).rejects.toThrow(/crop/);
  });
});
