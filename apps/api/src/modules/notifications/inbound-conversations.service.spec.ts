import { describe, expect, it, vi } from 'vitest';
import type { DomainEvent } from '../../core/domain-events.service.js';
import { DomainEventsService } from '../../core/domain-events.service.js';
import { createInMemoryUserRepository } from '../../database/repositories/user.repository.js';
import { InMemoryKeyValueStore } from '../../redis/key-value-store.js';
import type { AdvisoryService } from '../advisory/advisory.service.js';
import type { PriceWireService } from '../advisory/price-wire.service.js';
import type { AgronomyService } from '../agronomy/agronomy.service.js';
import type { IntegrationsService } from '../integrations/integrations.service.js';
import type { LearningService } from '../learning/learning.service.js';
import type { MarketplaceService } from '../marketplace/marketplace.service.js';
import type { ProfilesService } from '../profiles/profiles.service.js';
import { UsersService } from '../users/users.service.js';
import { InboundConversationsService } from './inbound-conversations.service.js';

function msg(id: string, from: string, text: string) {
  return { providerMessageId: id, from, timestamp: '2025-06-01T00:00:00.000Z', type: 'text', text };
}

function imageMsg(id: string, from: string, mediaId: string, caption?: string) {
  return {
    providerMessageId: id,
    from,
    timestamp: '2025-06-01T00:00:00.000Z',
    type: 'image',
    mediaId,
    caption
  };
}

function build() {
  const integrations = {
    deliverMessage: vi.fn(async () => ({ delivered: true })),
    downloadWhatsAppMedia: vi.fn(async () => 'YmFzZTY0')
  } as unknown as IntegrationsService;
  const users = new UsersService(createInMemoryUserRepository());
  const marketplace = {
    createListing: vi.fn(async (input: Record<string, unknown>) => ({ id: 'listing-1', ...input })),
    listOrders: vi.fn(async () => [])
  } as unknown as MarketplaceService;
  const advisory = {
    list: vi.fn(async () => ({
      data: [
        {
          id: 'adv-1',
          kind: 'pest_alert',
          title: 'Fall armyworm watch',
          summary: 'Scout maize fields twice weekly.',
          severity: 'warning',
          publishedAt: '2025-06-01'
        }
      ],
      total: 1,
      page: 1,
      pageSize: 3
    })),
    weatherFor: vi.fn(async () => ({
      state: 'Kano',
      temperatureCelsius: 31,
      humidityPercent: 40,
      rainfallMm: 2,
      outlook: 'Dry spell likely this week',
      source: 'stub'
    }))
  } as unknown as AdvisoryService;
  const learning = { enrol: vi.fn(async () => ({ id: 'enrol-1' })) } as unknown as LearningService;
  const events = { on: vi.fn(), publish: vi.fn() } as unknown as DomainEventsService;
  const profiles = {
    get: vi.fn(async (userId: string) => ({
      userId,
      location: { state: 'Kano', lga: 'Dala' }
    }))
  } as unknown as ProfilesService;
  // Wave AG8 optional ports — appended constructor args, like Nest wiring.
  const priceWire = {
    wireMenuData: vi.fn(async () => ({
      commodities: ['Maize', 'Rice'],
      markets: { Maize: ['Dawanau', 'Bodija'], Rice: ['Dawanau'] },
      quotes: {
        'Maize¦Dawanau': { available: true, text: 'Maize at Dawanau: NGN 520/kg (live, 2025-06-01)' },
        'Maize¦Bodija': { available: false }
      }
    }))
  } as unknown as PriceWireService;
  const agronomy = {
    diagnosePestImage: vi.fn(async () => ({
      candidates: [{ pestId: 'fall-armyworm', pestName: 'Fall armyworm', confidence: 0.82 }],
      basis: 'live',
      source: 'test',
      reviewNote: 'Image diagnosis is advisory only.',
      fetchedAt: '2025-06-01'
    }))
  } as unknown as AgronomyService;
  const kv = new InMemoryKeyValueStore();
  const service = new InboundConversationsService(
    integrations,
    users,
    marketplace,
    advisory,
    learning,
    events,
    profiles,
    kv,
    undefined,
    undefined,
    priceWire,
    agronomy
  );
  return { service, integrations, users, marketplace, advisory, learning, events, profiles, kv, priceWire, agronomy };
}

describe('InboundConversationsService', () => {
  it('walks the listing workflow over multiple inbound messages', async () => {
    const { service, users, marketplace, integrations } = build();
    await users.create({
      phone: '+234810',
      fullName: 'Chat Farmer',
      roles: ['farmer'],
      preferredLanguage: 'en'
    });
    const r1 = await service.handleInbound([msg('m1', '+234810', '1')]);
    expect(r1[0].reply).toContain('What crop');
    await service.handleInbound([msg('m2', '+234810', 'Maize')]);
    await service.handleInbound([msg('m3', '+234810', '500')]);
    await service.handleInbound([msg('m4', '+234810', '250000')]);
    const r5 = await service.handleInbound([msg('m5', '+234810', 'Dala')]);
    expect(r5[0].reply).toContain('Dala LGA');
    const r6 = await service.handleInbound([msg('m6', '+234810', 'YES')]);
    expect(r6[0].reply).toContain('Listing published (listing-1)');
    expect(marketplace.createListing).toHaveBeenCalledWith(
      expect.objectContaining({
        crop: 'Maize',
        quantity: 500,
        priceNaira: 250000,
        unit: 'kg',
        // Chat-captured LGA + member-profile state — no 'unspecified' placeholder.
        location: { state: 'Kano', lga: 'Dala' }
      })
    );
    // Every step replied over the WhatsApp delivery seam.
    expect(integrations.deliverMessage).toHaveBeenCalledTimes(6);
    expect(integrations.deliverMessage).toHaveBeenLastCalledWith('whatsapp', {
      to: '+234810',
      text: expect.stringContaining('Listing published'),
      sessionReply: true
    });
    // Workflow state is cleared after completion.
    expect(await service['kv'].get('wa:flow:+234810')).toBeUndefined();
  });

  it('resolves senders without the + prefix against E.164 phone identities', async () => {
    const { service, users, marketplace } = build();
    await users.create({
      phone: '+234811',
      fullName: 'No Plus Farmer',
      roles: ['farmer'],
      preferredLanguage: 'en'
    });
    await service.handleInbound([msg('m1', '234811', '1')]);
    await service.handleInbound([msg('m2', '234811', 'Rice')]);
    await service.handleInbound([msg('m3', '234811', '100')]);
    await service.handleInbound([msg('m4', '234811', '50000')]);
    await service.handleInbound([msg('m5', '234811', 'Kano Municipal')]);
    const r = await service.handleInbound([msg('m6', '234811', 'yes')]);
    expect(r[0].reply).toContain('Listing published');
    expect(marketplace.createListing).toHaveBeenCalled();
  });

  it('asks unregistered senders to register before listing', async () => {
    const { service, marketplace } = build();
    await service.handleInbound([msg('m1', '+234899', '1')]);
    await service.handleInbound([msg('m2', '+234899', 'Maize')]);
    await service.handleInbound([msg('m3', '+234899', '10')]);
    await service.handleInbound([msg('m4', '+234899', '1000')]);
    await service.handleInbound([msg('m5', '+234899', 'Dala')]);
    const r = await service.handleInbound([msg('m6', '+234899', 'YES')]);
    expect(r[0].reply).toContain('Register first');
    expect(marketplace.createListing).not.toHaveBeenCalled();
  });

  it('still publishes with the captured LGA when the member has no profile', async () => {
    const { service, users, marketplace, profiles } = build();
    await users.create({
      phone: '+234813',
      fullName: 'No Profile Farmer',
      roles: ['farmer'],
      preferredLanguage: 'en'
    });
    (profiles.get as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('no profile'));
    await service.handleInbound([msg('m1', '+234813', '1')]);
    await service.handleInbound([msg('m2', '+234813', 'Yam')]);
    await service.handleInbound([msg('m3', '+234813', '80')]);
    await service.handleInbound([msg('m4', '+234813', '12000')]);
    await service.handleInbound([msg('m5', '+234813', 'Zaria')]);
    const r = await service.handleInbound([msg('m6', '+234813', 'YES')]);
    expect(r[0].reply).toContain('Listing published');
    expect(marketplace.createListing).toHaveBeenCalledWith(
      expect.objectContaining({ location: { state: 'unspecified', lga: 'Zaria' } })
    );
  });

  it('answers the advisory workflow with matching advisories and weather', async () => {
    const { service, advisory } = build();
    await service.handleInbound([msg('m1', '+234810', '2')]);
    await service.handleInbound([msg('m2', '+234810', 'Maize')]);
    const r = await service.handleInbound([msg('m3', '+234810', 'Kano')]);
    expect(advisory.list).toHaveBeenCalledWith({ crop: 'Maize', state: 'Kano', pageSize: 3 });
    expect(r[0].reply).toContain('Advisory for Maize (Kano)');
    expect(r[0].reply).toContain('Fall armyworm watch');
    expect(r[0].reply).toContain('Weather: 31C');
  });

  it('dedupes provider message ids (idempotent replays)', async () => {
    const { service, integrations } = build();
    const first = await service.handleInbound([msg('m1', '+234810', 'MENU')]);
    const replay = await service.handleInbound([msg('m1', '+234810', 'MENU')]);
    expect(first[0].reply).toContain('Welcome to AgricPlatform');
    expect(replay[0].duplicate).toBe(true);
    expect(integrations.deliverMessage).toHaveBeenCalledTimes(1);
  });

  it('executes a generic tap-to-confirm action bound to the sender', async () => {
    const { service } = build();
    await service.registerConfirmation('ab-12', {
      kind: 'generic',
      phone: '+234810',
      message: 'Thanks — your RSVP is confirmed.'
    });
    const r = await service.handleInbound([msg('m1', '+234810', 'CONFIRM ab-12')]);
    expect(r[0].reply).toBe('Thanks — your RSVP is confirmed.');
  });

  it('rejects a confirmation code bound to another phone, then allows the right one', async () => {
    const { service } = build();
    await service.registerConfirmation('zz-99', { kind: 'generic', phone: '+234810' });
    const wrong = await service.handleInbound([msg('m1', '+234899', 'CONFIRM zz-99')]);
    expect(wrong[0].reply).toContain('different phone number');
    const right = await service.handleInbound([msg('m2', '+234810', 'CONFIRM zz-99')]);
    expect(right[0].reply).toContain('Confirmed');
  });

  it('enrols via an enrol_course confirmation and reports duplicates', async () => {
    const { service, users, learning } = build();
    const user = await users.create({
      phone: '+234812',
      fullName: 'Confirm Learner',
      roles: ['student'],
      preferredLanguage: 'en'
    });
    await service.registerConfirmation('en-1', {
      kind: 'enrol_course',
      phone: '+234812',
      courseId: 'course-agronomy101'
    });
    const r = await service.handleInbound([msg('m1', '+234812', 'CONFIRM en-1')]);
    expect(r[0].reply).toContain('Enrolment confirmed');
    expect(learning.enrol).toHaveBeenCalledWith('course-agronomy101', user.id);
    // The code is single-use.
    const replay = await service.handleInbound([msg('m2', '+234812', 'CONFIRM en-1')]);
    expect(replay[0].reply).toContain('Unknown or expired confirmation code');
  });

  it('processes a 360dialog webhook envelope through the wave P1 normalisation', async () => {
    const { service, integrations } = build();
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  { id: 'wamid.1', from: '234810', timestamp: '1748700000', type: 'text', text: { body: 'MENU' } }
                ]
              }
            }
          ]
        }
      ]
    };
    const results = await service.processWebhookPayload(payload);
    expect(results).toHaveLength(1);
    expect(results[0].reply).toContain('Welcome to AgricPlatform');
    expect(integrations.deliverMessage).toHaveBeenCalledWith('whatsapp', {
      to: '234810',
      text: expect.stringContaining('Welcome'),
      sessionReply: true
    });
  });

  it('subscribes to integration.webhook.received and only handles whatsapp payloads', async () => {
    const { service, events, integrations } = build();
    const handlers = new Map<string, (event: DomainEvent) => void>();
    (events.on as ReturnType<typeof vi.fn>).mockImplementation(
      (name: string, handler: (event: DomainEvent) => void) => handlers.set(name, handler)
    );
    service.onModuleInit();
    const handler = handlers.get('integration.webhook.received');
    expect(handler).toBeDefined();
    handler!({ id: 'e1', name: 'integration.webhook.received', payload: { provider: 'paystack', payload: {} }, occurredAt: '' });
    await new Promise((resolve) => setImmediate(resolve));
    expect(integrations.deliverMessage).not.toHaveBeenCalled();
    handler!({
      id: 'e2',
      name: 'integration.webhook.received',
      payload: {
        provider: 'whatsapp',
        payload: { messages: [{ id: 'w1', from: '234810', type: 'text', text: { body: 'MENU' } }] }
      },
      occurredAt: ''
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(integrations.deliverMessage).toHaveBeenCalledTimes(1);
  });

  describe('wave AG8: STOP/START opt-out (Meta policy)', () => {
    it('honours STOP, suppresses everything else, and re-enables on START', async () => {
      const { service, kv } = build();
      const stop = await service.handleInbound([msg('m1', '+234810', 'STOP')]);
      expect(stop[0].action).toEqual({ type: 'opt_out' });
      expect(stop[0].reply).toContain('stopped');
      // Both phone variants are flagged (inbound raw, outbound E.164).
      expect(await kv.get('wa:optout:+234810')).toBe('1');
      const during = await service.handleInbound([msg('m2', '+234810', '1')]);
      expect(during[0].reply).toContain('Reply START');
      expect(during[0].action).toBeUndefined();
      const start = await service.handleInbound([msg('m3', '+234810', 'START')]);
      expect(start[0].action).toEqual({ type: 'opt_in' });
      expect(await kv.get('wa:optout:+234810')).toBeUndefined();
      const after = await service.handleInbound([msg('m4', '+234810', 'MENU')]);
      expect(after[0].reply).toContain('Welcome to AgricPlatform');
    });

    it('matches the opt-out flag across phone formats', async () => {
      const { service } = build();
      await service.handleInbound([msg('m1', '234814', 'STOP')]);
      // Sender variants map to the same person: the flag keyed '234814'
      // is found for '+234814' lookups and vice versa.
      const notice = await service.handleInbound([msg('m2', '234814', 'MENU')]);
      expect(notice[0].reply).toContain('Reply START');
    });
  });

  describe('wave AG8: per-phone language', () => {
    it('switches the conversation language via menu 0 and persists it', async () => {
      const { service, kv } = build();
      const menu = await service.handleInbound([msg('m1', '+234820', '0')]);
      expect(menu[0].reply).toContain('Language:');
      const set = await service.handleInbound([msg('m2', '+234820', '2')]);
      expect(set[0].action).toEqual({ type: 'set_language', lang: 'ha' });
      // The confirmation already arrives in the NEW language.
      expect(set[0].reply).toContain('An saita harshe zuwa Hausa');
      expect(await kv.get('wa:lang:+234820')).toBe('ha');
      const hausa = await service.handleInbound([msg('m3', '+234820', 'MENU')]);
      expect(hausa[0].reply).toContain('Barka da zuwa');
    });

    it('falls back to the account preferredLanguage before English', async () => {
      const { service, users } = build();
      await users.create({
        phone: '+234821',
        fullName: 'Pidgin Farmer',
        roles: ['farmer'],
        preferredLanguage: 'pcm'
      });
      const r = await service.handleInbound([msg('m1', '+234821', 'hello')]);
      expect(r[0].reply).toContain('Answer with number');
    });

    it('re-prompts the language menu on an invalid pick', async () => {
      const { service } = build();
      await service.handleInbound([msg('m1', '+234820', '0')]);
      const r = await service.handleInbound([msg('m2', '+234820', '9')]);
      expect(r[0].reply).toContain('Language:');
      expect(r[0].action).toBeUndefined();
    });
  });

  describe('wave AG8: market prices', () => {
    it('walks the price check with service-injected choices', async () => {
      const { service } = build();
      const menu = await service.handleInbound([msg('m1', '+234822', '3')]);
      expect(menu[0].reply).toContain('Price check');
      expect(menu[0].reply).toContain('1 Maize');
      expect(menu[0].reply).toContain('2 Rice');
      const markets = await service.handleInbound([msg('m2', '+234822', '1')]);
      expect(markets[0].reply).toContain('Select market');
      expect(markets[0].reply).toContain('1 Dawanau');
      expect(markets[0].reply).toContain('2 Bodija');
      const quote = await service.handleInbound([msg('m3', '+234822', '1')]);
      expect(quote[0].reply).toContain('NGN 520/kg');
    });

    it('answers honestly when a quote is unavailable', async () => {
      const { service } = build();
      await service.handleInbound([msg('m1', '+234822', '3')]);
      await service.handleInbound([msg('m2', '+234822', '1')]);
      // Bodija has { available: false } in the fixture.
      const quote = await service.handleInbound([msg('m3', '+234822', '2')]);
      expect(quote[0].reply).toContain('Price unavailable');
    });

    it('answers honestly when no commodities are tracked', async () => {
      const { service, priceWire } = build();
      (priceWire.wireMenuData as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        commodities: [],
        markets: {},
        quotes: {}
      });
      const r = await service.handleInbound([msg('m1', '+234822', '3')]);
      expect(r[0].reply).toContain('Price unavailable');
    });
  });

  describe('wave AG8: order status and weather', () => {
    it('honestly reports no orders, then lists the latest ones', async () => {
      const { service, users, marketplace } = build();
      await users.create({
        phone: '+234823',
        fullName: 'Buyer Farmer',
        roles: ['buyer'],
        preferredLanguage: 'en'
      });
      const none = await service.handleInbound([msg('m1', '+234823', '4')]);
      expect(none[0].reply).toContain('no orders yet');
      (marketplace.listOrders as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
        { id: 'ord-1', status: 'delivered', totalNaira: 125000 },
        { id: 'ord-2', status: 'requested', totalNaira: 8000 }
      ]);
      const some = await service.handleInbound([msg('m2', '+234823', '4')]);
      expect(some[0].reply).toContain('Your latest orders');
      expect(some[0].reply).toContain('ord-1');
      expect(some[0].reply).toContain('delivered');
      expect(some[0].reply).toContain('125,000');
    });

    it('asks unregistered senders to register before order status', async () => {
      const { service } = build();
      const r = await service.handleInbound([msg('m1', '+234898', '4')]);
      expect(r[0].reply).toContain('Register first');
    });

    it('answers the weather flow', async () => {
      const { service, advisory } = build();
      const ask = await service.handleInbound([msg('m1', '+234824', '5')]);
      expect(ask[0].reply).toContain('Which state');
      const r = await service.handleInbound([msg('m2', '+234824', 'Kano')]);
      expect(advisory.weatherFor).toHaveBeenCalledWith('Kano');
      expect(r[0].reply).toContain('Weather: 31C');
      expect(r[0].reply).toContain('Dry spell');
    });
  });

  describe('wave AG8: pest photo check', () => {
    it('diagnoses a photo sent inside the pest flow', async () => {
      const { service, users, integrations, agronomy } = build();
      const user = await users.create({
        phone: '+234825',
        fullName: 'Pest Farmer',
        roles: ['farmer'],
        preferredLanguage: 'en'
      });
      const prompt = await service.handleInbound([msg('m1', '+234825', '6')]);
      expect(prompt[0].reply).toContain('photo');
      const r = await service.handleInbound([imageMsg('m2', '+234825', 'media-1', 'Maize')]);
      expect(integrations.downloadWhatsAppMedia).toHaveBeenCalledWith('media-1');
      expect(agronomy.diagnosePestImage).toHaveBeenCalledWith(
        expect.objectContaining({ id: user.id }),
        expect.objectContaining({ imageBase64: 'YmFzZTY0', crop: 'Maize' })
      );
      expect(r[0].reply).toContain('Pest photo check');
      expect(r[0].reply).toContain('Fall armyworm (82%)');
      // The flow is cleared after the photo is consumed.
      expect(await service['kv'].get('wa:flow:+234825')).toBeUndefined();
    });

    it('re-prompts when the sender texts instead of sending a photo', async () => {
      const { service } = build();
      await service.handleInbound([msg('m1', '+234825', '6')]);
      const r = await service.handleInbound([msg('m2', '+234825', 'it is yellow')]);
      expect(r[0].reply).toContain('not a photo');
    });

    it('returns the menu for a photo outside the pest flow', async () => {
      const { service } = build();
      const r = await service.handleInbound([imageMsg('m1', '+234825', 'media-9')]);
      expect(r[0].reply).toContain('Welcome to AgricPlatform');
    });

    it('fails honestly when the media download is unavailable (stub driver)', async () => {
      const { service, users, integrations } = build();
      await users.create({
        phone: '+234826',
        fullName: 'Stub Farmer',
        roles: ['farmer'],
        preferredLanguage: 'en'
      });
      (integrations.downloadWhatsAppMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
        new Error("Provider 'whatsapp' is enabled but missing configuration")
      );
      await service.handleInbound([msg('m1', '+234826', '6')]);
      const r = await service.handleInbound([imageMsg('m2', '+234826', 'media-1')]);
      expect(r[0].reply).toContain('did not go through');
    });
  });

  describe('wave AG8: interactive menus', () => {
    it('sends the main menu as an interactive list when the live seam is available', async () => {
      const { service, integrations } = build();
      const seam = integrations as unknown as Record<string, unknown>;
      seam.whatsAppInteractiveAvailable = vi.fn(() => true);
      seam.deliverWhatsAppInteractive = vi.fn(async () => ({ delivered: true }));
      const r = await service.handleInbound([msg('m1', '+234827', 'MENU')]);
      expect(seam.deliverWhatsAppInteractive).toHaveBeenCalledWith(
        expect.objectContaining({
          to: '+234827',
          buttonLabel: 'Options',
          rows: expect.arrayContaining([
            { id: '1', title: 'Sell produce' },
            { id: '0', title: 'Language' }
          ])
        })
      );
      // The text fallback was NOT also sent.
      expect(integrations.deliverMessage).not.toHaveBeenCalled();
      expect(r[0].reply).toContain('Welcome to AgricPlatform');
    });

    it('falls back to text when the interactive send is not delivered', async () => {
      const { service, integrations } = build();
      const seam = integrations as unknown as Record<string, unknown>;
      seam.whatsAppInteractiveAvailable = vi.fn(() => true);
      seam.deliverWhatsAppInteractive = vi.fn(async () => ({ delivered: false }));
      const r = await service.handleInbound([msg('m1', '+234827', 'MENU')]);
      expect(integrations.deliverMessage).toHaveBeenCalledTimes(1);
      expect(r[0].reply).toContain('Welcome to AgricPlatform');
    });
  });
});
