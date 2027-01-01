/**
 * Product catalogue + navigation architecture (Wave UIUX).
 *
 * Single source of truth for:
 *  1. PRODUCT_GROUPS — every platform area (live and planned), rendered as
 *     the /products hub. Planned innovation areas (voice agronomist, geo
 *     credit, insurance, warehouse receipts, agent banking, carbon,
 *     vouchers, livestock passport, mechanization) are listed honestly
 *     with a "Coming soon" badge and no link — the same not-set-up
 *     honesty as the flood-risk card. Each incoming product wave then
 *     only flips `status`/`href` and adds a descKey.
 *  2. PRIMARY_LINKS / MORE_LINKS — the restructured top nav: a curated
 *     primary row plus an overflow menu, so 12+ links stop crowding the
 *     header. Every overflow destination is also on the /products hub.
 *  3. QUICK_ACTIONS — role-aware dashboard shortcuts.
 *
 * All copy resolves through the en dictionary (typed TranslationKey);
 * ha/yo/ig scaffolds stay empty until native-speaker review.
 */
import type { UserRole } from '@agric-platform/shared';
import type { TranslationKey } from '@/lib/i18n';

export type ProductStatus = 'live' | 'beta' | 'planned';

/** Glyph families map to the CSS-only .product-glyph shapes in globals.css. */
export type ProductGlyph = 'leaf' | 'earth' | 'clay' | 'amber';

export interface ProductDef {
  id: string;
  /** Live/beta products link somewhere real; planned products never do. */
  href?: string;
  glyph: ProductGlyph;
  /**
   * Wave AG6: pictogram shown inside the glyph tile. Low-literacy aid —
   * always paired with the text label, never icon-only.
   */
  icon: string;
  titleKey: TranslationKey;
  descKey: TranslationKey;
  status: ProductStatus;
}

export interface ProductGroup {
  id: string;
  titleKey: TranslationKey;
  products: ProductDef[];
}

export const PRODUCT_GROUPS: ProductGroup[] = [
  {
    id: 'grow',
    titleKey: 'products.groups.grow',
    products: [
      { id: 'farms', href: '/farms', glyph: 'leaf', icon: '🌱', titleKey: 'products.items.farms.title', descKey: 'products.items.farms.desc', status: 'live' },
      { id: 'advisory', href: '/advisory', glyph: 'amber', icon: '💬', titleKey: 'products.items.advisory.title', descKey: 'products.items.advisory.desc', status: 'live' },
      { id: 'agronomy', href: '/agronomy', glyph: 'leaf', icon: '🌿', titleKey: 'products.items.agronomy.title', descKey: 'products.items.agronomy.desc', status: 'live' },
      { id: 'learning', href: '/learning', glyph: 'leaf', icon: '📚', titleKey: 'products.items.learning.title', descKey: 'products.items.learning.desc', status: 'live' },
      { id: 'knowledge', href: '/knowledge', glyph: 'leaf', icon: '📖', titleKey: 'products.items.knowledge.title', descKey: 'products.items.knowledge.desc', status: 'live' }
    ]
  },
  {
    id: 'trade',
    titleKey: 'products.groups.trade',
    products: [
      { id: 'marketplace', href: '/marketplace', glyph: 'earth', icon: '🧺', titleKey: 'products.items.marketplace.title', descKey: 'products.items.marketplace.desc', status: 'live' },
      { id: 'services', href: '/services', glyph: 'clay', icon: '🛠️', titleKey: 'products.items.services.title', descKey: 'products.items.services.desc', status: 'live' },
      { id: 'mechanization', href: '/mechanization', glyph: 'clay', icon: '🚜', titleKey: 'products.items.mechanization.title', descKey: 'products.items.mechanization.desc', status: 'live' },
      { id: 'warehouseReceipts', href: '/warehouse', glyph: 'clay', icon: '📦', titleKey: 'products.items.warehouseReceipts.title', descKey: 'products.items.warehouseReceipts.desc', status: 'live' }
    ]
  },
  {
    id: 'money',
    titleKey: 'products.groups.money',
    products: [
      { id: 'finance', href: '/finance', glyph: 'earth', icon: '💰', titleKey: 'products.items.finance.title', descKey: 'products.items.finance.desc', status: 'live' },
      { id: 'credit', href: '/credit', glyph: 'earth', icon: '💳', titleKey: 'products.items.credit.title', descKey: 'products.items.credit.desc', status: 'live' },
      { id: 'geoCredit', href: '/credit', glyph: 'earth', icon: '📍', titleKey: 'products.items.geoCredit.title', descKey: 'products.items.geoCredit.desc', status: 'beta' },
      { id: 'insurance', href: '/insurance', glyph: 'amber', icon: '🛡️', titleKey: 'products.items.insurance.title', descKey: 'products.items.insurance.desc', status: 'beta' },
      { id: 'agentBanking', href: '/agent-banking', glyph: 'earth', icon: '🏦', titleKey: 'products.items.agentBanking.title', descKey: 'products.items.agentBanking.desc', status: 'beta' },
      { id: 'vouchers', href: '/input-vouchers', glyph: 'earth', icon: '🎟️', titleKey: 'products.items.vouchers.title', descKey: 'products.items.vouchers.desc', status: 'beta' }
    ]
  },
  {
    id: 'livestock',
    titleKey: 'products.groups.livestock',
    products: [
      { id: 'livestock', href: '/livestock', glyph: 'leaf', icon: '🐄', titleKey: 'products.items.livestock.title', descKey: 'products.items.livestock.desc', status: 'live' },
      { id: 'traceability', href: '/traceability', glyph: 'amber', icon: '🔍', titleKey: 'products.items.traceability.title', descKey: 'products.items.traceability.desc', status: 'live' },
      { id: 'livestockTrade', href: '/livestock/trade', glyph: 'earth', icon: '🐐', titleKey: 'products.items.livestockTrade.title', descKey: 'products.items.livestockTrade.desc', status: 'live' },
      { id: 'livestockPassport', href: '/livestock/passport', glyph: 'amber', icon: '📋', titleKey: 'products.items.livestockPassport.title', descKey: 'products.items.livestockPassport.desc', status: 'beta' }
    ]
  },
  {
    id: 'community',
    titleKey: 'products.groups.community',
    products: [
      { id: 'community', href: '/community', glyph: 'leaf', icon: '👥', titleKey: 'products.items.community.title', descKey: 'products.items.community.desc', status: 'live' },
      { id: 'chapters', href: '/chapters', glyph: 'leaf', icon: '🏘️', titleKey: 'products.items.chapters.title', descKey: 'products.items.chapters.desc', status: 'live' },
      { id: 'opportunities', href: '/opportunities', glyph: 'amber', icon: '💼', titleKey: 'products.items.opportunities.title', descKey: 'products.items.opportunities.desc', status: 'live' },
      { id: 'programmes', href: '/programmes', glyph: 'leaf', icon: '🎯', titleKey: 'products.items.programmes.title', descKey: 'products.items.programmes.desc', status: 'live' },
      { id: 'pathways', href: '/pathways', glyph: 'leaf', icon: '🪜', titleKey: 'products.items.pathways.title', descKey: 'products.items.pathways.desc', status: 'live' },
      { id: 'agents', href: '/agents', glyph: 'clay', icon: '🙋', titleKey: 'products.items.agents.title', descKey: 'products.items.agents.desc', status: 'live' }
    ]
  },
  {
    id: 'climate',
    titleKey: 'products.groups.climate',
    products: [
      { id: 'floodRisk', href: '/advisory', glyph: 'amber', icon: '🌊', titleKey: 'products.items.floodRisk.title', descKey: 'products.items.floodRisk.desc', status: 'beta' },
      { id: 'voiceAgronomist', href: '/agent-assist', glyph: 'amber', icon: '🎙️', titleKey: 'products.items.voiceAgronomist.title', descKey: 'products.items.voiceAgronomist.desc', status: 'beta' },
      { id: 'carbon', href: '/vsla-carbon', glyph: 'leaf', icon: '🌍', titleKey: 'products.items.carbon.title', descKey: 'products.items.carbon.desc', status: 'beta' }
    ]
  },
  {
    id: 'ops',
    titleKey: 'products.groups.ops',
    products: [
      { id: 'partner', href: '/partner', glyph: 'clay', icon: '🤝', titleKey: 'products.items.partner.title', descKey: 'products.items.partner.desc', status: 'live' },
      { id: 'admin', href: '/admin', glyph: 'clay', icon: '⚙️', titleKey: 'products.items.admin.title', descKey: 'products.items.admin.desc', status: 'live' },
      { id: 'moduleStatus', href: '/admin/status', glyph: 'clay', icon: '📊', titleKey: 'products.items.moduleStatus.title', descKey: 'products.items.moduleStatus.desc', status: 'live' },
      { id: 'fieldQueue', href: '/agents/my-queue', glyph: 'clay', icon: '🗂️', titleKey: 'products.items.fieldQueue.title', descKey: 'products.items.fieldQueue.desc', status: 'live' }
    ]
  }
];

/** Flat lookup used by tests and the hub renderer. */
export const ALL_PRODUCTS: ProductDef[] = PRODUCT_GROUPS.flatMap((group) => group.products);

export interface NavLink {
  href: string;
  labelKey: TranslationKey;
  /** Wave AG6: pictogram before the label (never icon-only). */
  icon: string;
}

/**
 * Primary top-nav row: the everyday destinations. Everything else moves to
 * the overflow menu + the /products hub.
 */
export const PRIMARY_LINKS: NavLink[] = [
  { href: '/dashboard', labelKey: 'nav.dashboard', icon: '📊' },
  { href: '/learning', labelKey: 'nav.learning', icon: '📚' },
  { href: '/opportunities', labelKey: 'nav.opportunities', icon: '💼' },
  { href: '/marketplace', labelKey: 'nav.marketplace', icon: '🧺' },
  { href: '/livestock', labelKey: 'nav.livestock', icon: '🐄' },
  { href: '/farms', labelKey: 'nav.farms', icon: '🌱' },
  { href: '/advisory', labelKey: 'nav.advisory', icon: '💬' },
  { href: '/agronomy', labelKey: 'nav.agronomy', icon: '🌿' }
];

/** Overflow ("More") menu destinations — each is also a /products card. */
export const MORE_LINKS: NavLink[] = [
  { href: '/community', labelKey: 'nav.community', icon: '👥' },
  { href: '/chapters', labelKey: 'nav.chapters', icon: '🏘️' },
  { href: '/agents', labelKey: 'nav.agents', icon: '🙋' },
  { href: '/finance', labelKey: 'nav.finance', icon: '💰' },
  { href: '/credit', labelKey: 'nav.credit', icon: '💳' },
  { href: '/partner', labelKey: 'nav.partner', icon: '🤝' },
  { href: '/admin', labelKey: 'nav.admin', icon: '⚙️' }
];

export interface QuickAction {
  href: string;
  labelKey: TranslationKey;
  /** Wave AG6: pictogram before the label (never icon-only). */
  icon: string;
}

/**
 * Role-aware dashboard quick actions (2–3 per role, most frequent tasks
 * first). Labels reuse existing dictionary keys wherever possible.
 */
export const QUICK_ACTIONS: Record<UserRole, QuickAction[]> = {
  farmer: [
    { href: '/farms', labelKey: 'nav.farms', icon: '🌱' },
    { href: '/advisory', labelKey: 'nav.advisory', icon: '💬' },
    { href: '/credit', labelKey: 'nav.credit', icon: '💳' }
  ],
  student: [
    { href: '/learning', labelKey: 'nav.learning', icon: '📚' },
    { href: '/pathways', labelKey: 'footer.pathways', icon: '🪜' },
    { href: '/opportunities', labelKey: 'nav.opportunities', icon: '💼' }
  ],
  buyer: [
    { href: '/marketplace', labelKey: 'nav.marketplace', icon: '🧺' },
    { href: '/services', labelKey: 'footer.services', icon: '🛠️' }
  ],
  supplier: [
    { href: '/marketplace', labelKey: 'nav.marketplace', icon: '🧺' },
    { href: '/services', labelKey: 'footer.services', icon: '🛠️' }
  ],
  chapter_lead: [
    { href: '/chapters', labelKey: 'nav.chapters', icon: '🏘️' },
    { href: '/community', labelKey: 'nav.community', icon: '👥' },
    { href: '/agents', labelKey: 'nav.agents', icon: '🙋' }
  ],
  partner: [
    { href: '/partner', labelKey: 'nav.partner', icon: '🤝' },
    { href: '/programmes', labelKey: 'footer.programmes', icon: '🎯' }
  ],
  admin: [
    { href: '/admin', labelKey: 'nav.admin', icon: '⚙️' },
    { href: '/admin/status', labelKey: 'dashboard.quick.moduleStatus', icon: '📊' },
    { href: '/admin/feature-flags', labelKey: 'dashboard.quick.featureFlags', icon: '🚩' }
  ],
  vet: [
    { href: '/livestock/health', labelKey: 'dashboard.quick.animalHealth', icon: '🩺' },
    { href: '/livestock', labelKey: 'nav.livestock', icon: '🐄' }
  ],
  lender: [
    { href: '/livestock/trade', labelKey: 'dashboard.quick.certifiedTrade', icon: '📜' },
    { href: '/finance', labelKey: 'nav.finance', icon: '💰' }
  ],
  insurer: [
    { href: '/livestock/trade', labelKey: 'dashboard.quick.certifiedTrade', icon: '📜' },
    { href: '/finance', labelKey: 'nav.finance', icon: '💰' }
  ],
  regulator: [
    { href: '/livestock/health', labelKey: 'dashboard.quick.animalHealth', icon: '🩺' },
    { href: '/livestock/trade', labelKey: 'dashboard.quick.certifiedTrade', icon: '📜' }
  ],
  donor: [
    { href: '/livestock/trade', labelKey: 'dashboard.quick.certifiedTrade', icon: '📜' },
    { href: '/programmes', labelKey: 'footer.programmes', icon: '🎯' }
  ],
  enumerator: [
    { href: '/agents/my-queue', labelKey: 'dashboard.quick.fieldQueue', icon: '🗂️' },
    { href: '/agents', labelKey: 'nav.agents', icon: '🙋' }
  ],
  agronomist: [{ href: '/agent-assist', labelKey: 'products.items.voiceAgronomist.title', icon: '🎙️' }],
  agent: [{ href: '/agent-banking', labelKey: 'products.items.agentBanking.title', icon: '🏦' }],
  // Stage 27 innovation #19 (appended): supervisors work the same console queue.
  supervisor: [{ href: '/agent-assist', labelKey: 'products.items.voiceAgronomist.title', icon: '🎙️' }]
};
