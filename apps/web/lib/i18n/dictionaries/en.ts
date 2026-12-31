/**
 * English dictionary — typed source of truth for all translatable UI copy.
 *
 * LOW-LITERACY UX RULES (apply to every string, and to future translations):
 * - Max ~8 words per UI string.
 * - Verbs first on buttons ("Save listing", not "Listing save").
 * - Digits, not words ("Step 2 of 5").
 * - Sentence case, never ALL CAPS.
 * - No idioms, no metaphors, no jokes — CEFR A2 reading level.
 * - Never icon-only buttons; every action keeps a text label.
 * - {placeholders} are interpolated at render time; keep them short.
 *
 * Migration path: these files drop into next-intl (or similar) unchanged
 * when the app moves to routed locales.
 */
export const en = {
  nav: {
    skipToContent: 'Skip to content',
    home: 'AgricPlatform home',
    primaryNav: 'Primary',
    mobileNav: 'Mobile',
    dashboard: 'Dashboard',
    learning: 'Learning',
    community: 'Community',
    opportunities: 'Opportunities',
    chapters: 'Chapters',
    marketplace: 'Marketplace',
    livestock: 'Livestock',
    farms: 'Farms',
    agents: 'Field agents',
    finance: 'Finance',
    credit: 'Credit',
    advisory: 'Advisory',
    agronomy: 'Agronomy',
    partner: 'Partner',
    admin: 'Admin',
    tabHome: 'Home',
    tabLearn: 'Learn',
    tabMarket: 'Market',
    search: 'Search',
    searchLabel: 'Search the platform',
    products: 'All products',
    more: 'More',
    moreMenuLabel: 'More pages',
    rolePreview: 'View as role (development preview)'
  },
  dashboard: {
    kicker: 'Dashboard',
    title: 'Your farm operating system',
    description: 'Switch roles in the header to preview how AgricPlatform adapts to each stakeholder.',
    metricsKicker: 'Indicators',
    metricsTitle: 'Platform metrics',
    queueKicker: 'Offline first',
    queueTitle: 'Sync queue',
    activityKicker: 'Activity',
    activityTitle: 'Recent notifications',
    prefsKicker: 'Communication',
    prefsTitle: 'Notification preferences',
    quickActionsTitle: 'Quick actions',
    quick: {
      moduleStatus: 'Module status',
      featureFlags: 'Feature flags',
      animalHealth: 'Animal health',
      certifiedTrade: 'Certified trade',
      fieldQueue: 'My field queue'
    }
  },
  products: {
    kicker: 'Products',
    title: 'All products',
    description:
      'Every AgricPlatform product in one place. Items marked Coming soon are still being built.',
    statusLive: 'Available',
    statusBeta: 'Beta',
    statusPlanned: 'Coming soon',
    groups: {
      grow: 'Farm and grow',
      trade: 'Trade and services',
      money: 'Money and risk',
      livestock: 'Livestock and traceability',
      community: 'Community and programmes',
      climate: 'Climate and data',
      ops: 'Platform operations'
    },
    items: {
      farms: { title: 'Farms and plots', desc: 'Map plots, plantings and harvests.' },
      advisory: { title: 'Advisory', desc: 'Weather, pests and prices for your state.' },
      agronomy: { title: 'Agronomy advisor', desc: 'Weather, heat stress, spray windows, irrigation and pest risk for your fields.' },
      learning: { title: 'Learning Academy', desc: 'Short courses with verifiable certificates.' },
      knowledge: { title: 'Knowledge library', desc: 'Guides and podcasts that work offline.' },
      marketplace: { title: 'Marketplace', desc: 'Buy and sell with escrow-ready orders.' },
      services: { title: 'Services directory', desc: 'Verified input and equipment suppliers.' },
      mechanization: { title: 'Mechanization', desc: 'Book tractors and equipment hire.' },
      warehouseReceipts: { title: 'Warehouse receipts', desc: 'Stored crops become loan collateral.' },
      finance: { title: 'Finance hub', desc: 'KYC tiers, documents and lender matching.' },
      credit: { title: 'Credit', desc: 'Loans, savings groups and credit scores.' },
      geoCredit: { title: 'Geo credit', desc: 'Plot data unlocks location-based loans.' },
      insurance: { title: 'Crop insurance', desc: 'Weather-indexed cover for your farm.' },
      agentBanking: { title: 'Agent banking', desc: 'Cash in and out near your farm.' },
      vouchers: { title: 'Input vouchers', desc: 'Redeem subsidised seeds and fertiliser.' },
      livestock: { title: 'Livestock registry', desc: 'National IDs for every animal.' },
      traceability: { title: 'Traceability', desc: 'Movement permits and health records.' },
      livestockTrade: { title: 'Certified trade', desc: 'Verified sales, contracts and liens.' },
      livestockPassport: { title: 'Livestock passport', desc: 'One digital identity per animal.' },
      community: { title: 'Community', desc: 'Forums, mentors and peer groups.' },
      chapters: { title: 'Chapters', desc: 'Local chapters, events and attendance.' },
      opportunities: { title: 'Opportunities', desc: 'Grants, jobs and programmes for you.' },
      programmes: { title: 'Programmes', desc: 'Women and youth cohorts with milestones.' },
      pathways: { title: 'Pathways', desc: 'Student and NYSC agribusiness journeys.' },
      agents: { title: 'Field agents', desc: 'Enumerator assignments and field work.' },
      voiceAgronomist: { title: 'Voice agronomist', desc: 'Ask farm questions by voice.' },
      carbon: { title: 'Carbon credits', desc: 'Earn from climate-smart practices.' },
      floodRisk: { title: 'Flood risk', desc: 'Seasonal flood outlook for your state.' },
      partner: { title: 'Partner hub', desc: 'Scoped programmes and impact reports.' },
      admin: { title: 'Admin console', desc: 'Users, reviews, flags and audit.' },
      moduleStatus: { title: 'Module status', desc: 'Database, cache and queue health.' },
      fieldQueue: { title: 'My field queue', desc: 'Your open enumerator assignments.' }
    }
  },
  opportunities: {
    kicker: 'Opportunity marketplace',
    title: 'Funding, programmes and jobs',
    description:
      'Filter by type, state and value chain. Applications are queued offline and submitted with idempotency keys when you reconnect.',
    filterLegend: 'Filter opportunities',
    searchLabel: 'Search',
    searchPlaceholder: 'Search grants, programmes, jobs…',
    typeLabel: 'Type',
    allTypes: 'All types',
    stateLabel: 'State',
    allStates: 'All states',
    chainLabel: 'Value chain',
    allChains: 'All value chains',
    resultsFound: '{count} found',
    clearFilters: 'Clear filters',
    eligibility: 'Eligibility',
    deadline: 'Deadline',
    nationwide: 'Nationwide',
    matchesProfile: 'matches your profile',
    apply: 'Apply',
    applied: 'Applied',
    applying: 'Applying…',
    applyAria: 'Apply for {title}',
    appliedAria: 'Applied to {title}',
    emptyTitle: 'No opportunities match these filters',
    emptyHint: 'Try widening the state or value chain filters.'
  },
  learning: {
    kicker: 'Learning Academy',
    title: 'Skills that pay on the farm',
    description:
      'Short, practical courses you can download and finish offline. Certificates carry verification codes partners can check.',
    progressKicker: 'My learning',
    progressTitle: 'Enrolment progress',
    catalogueKicker: 'Catalogue',
    catalogueTitle: 'Course catalogue',
    catalogueDescription:
      'Mirrored from the Moodle bridge; offline-ready courses download to your device.',
    certsKicker: 'Credentials',
    certsTitle: 'Certificates'
  },
  marketplace: {
    kicker: 'Marketplace',
    title: 'Buy and sell with confidence',
    description:
      'Verified listings, transparent order states and escrow-ready payments built for low connectivity.',
    browseKicker: 'Browse',
    browseTitle: 'Active listings',
    sellKicker: 'Sell',
    sellTitle: 'List produce, inputs or services',
    ordersKicker: 'Orders',
    ordersTitle: 'Order pipeline',
    ordersDescription: 'Every status change is an order event; escrow states are explicit.',
    orderFlowTitle: 'How an order flows',
    formTitle: 'Create a listing',
    formIntro: 'Listings are saved offline first and published when the marketplace service is reachable.',
    kindLabel: 'Listing kind',
    cropLabel: 'Crop (optional)',
    notCropSpecific: 'Not crop-specific',
    titleLabel: 'Title',
    titleHint: 'At least 6 characters.',
    priceLabel: 'Total price (₦)',
    quantityLabel: 'Quantity',
    unitLabel: 'Unit',
    stateLabel: 'State',
    selectState: 'Select state…',
    lgaLabel: 'LGA',
    saveListing: 'Save listing',
    saving: 'Saving…',
    myListingsAria: 'My offline listings',
    myListings: 'My listings on this device'
  },
  livestock: {
    kicker: 'Livestock registry',
    title: 'My animals and lots',
    description:
      'National animal IDs, ownership history and herd groups. Works offline — changes sync when you reconnect.',
    animalsKicker: 'Herd',
    animalsTitle: 'My animals',
    registerKicker: 'Register',
    registerTitle: 'Register an animal',
    lotsKicker: 'Groups',
    lotsTitle: 'Lots',
    profileKicker: 'Pastoralist',
    profileTitle: 'Grazing profile',
    detailKicker: 'Livestock registry',
    detailTitle: 'Animal detail',
    healthKicker: 'Animal health',
    healthTitle: 'Health, movement and surveillance',
    healthDescription:
      'Vet-signed records, movement permits, recalls and disease reporting — the traceability layer of the registry.',
    recordKicker: 'Vet ledger',
    recordTitle: 'Record vaccination or treatment',
    ledgerKicker: 'Ledger',
    ledgerTitle: 'Health records',
    movementKicker: 'Traceability',
    movementTitle: 'Movements and permits',
    recallKicker: 'Recall',
    recallTitle: 'Recall console',
    surveillanceKicker: 'Surveillance',
    surveillanceTitle: 'Disease surveillance board',
    tradeKicker: 'Certified trade',
    tradeTitle: 'Livestock trade and finance',
    tradeDescription:
      'Certified listings with provenance, offtake contracts, export documents, liens, insurance and donor disbursements.',
    listingsKicker: 'Marketplace',
    listingsTitle: 'Certified listings',
    offtakeKicker: 'Contracts',
    offtakeTitle: 'Offtake contracts',
    exportKicker: 'Export',
    exportTitle: 'Export documents',
    liensKicker: 'Collateral',
    liensTitle: 'Liens console',
    insuranceKicker: 'Risk',
    insuranceTitle: 'Insurance and claims',
    disbursementsKicker: 'Programmes',
    disbursementsTitle: 'Donor disbursements',
    aggregationKicker: 'Aggregation',
    aggregationTitle: 'Aggregation points',
    complianceKicker: 'Compliance',
    complianceTitle: 'Regulator export'
  },
  onboarding: {
    kicker: 'Onboarding',
    title: 'Create your NYFN account',
    description:
      'Five short steps. Your progress is saved on this device as you go — nothing is lost if your connection drops.',
    stepsAria: 'Onboarding progress',
    stepAccount: 'Account',
    stepLocation: 'Location',
    stepInterests: 'Interests',
    stepFarm: 'Farm details',
    stepReview: 'Review',
    stepsAriaLabel: 'Onboarding progress'
  },
  commerce: {}
};

export type Dictionary = typeof en;
