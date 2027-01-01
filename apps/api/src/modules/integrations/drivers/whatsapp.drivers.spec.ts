import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderConfigError, ProviderHttpError } from './http.js';
import { createWhatsAppDriver, Dialog360WhatsAppDriver } from './whatsapp.drivers.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Dialog360WhatsAppDriver', () => {
  it('sends a template message with the D360-API-KEY header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ messages: [{ id: 'wamid.1' }] }));
    vi.stubGlobal('fetch', fetchMock);
    const driver = new Dialog360WhatsAppDriver('d360-key', 'ns');
    const result = await driver.sendTemplate({
      to: '2348000000001',
      template: 'opportunity_alert',
      bodyParams: ['Ada', 'Rice']
    });
    expect(result).toMatchObject({ delivered: true, providerRef: 'wamid.1' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://waba.360dialog.io/v1/messages');
    expect((init.headers as Record<string, string>)['D360-API-KEY']).toBe('d360-key');
    const body = JSON.parse(init.body as string);
    expect(body.template.name).toBe('opportunity_alert');
    expect(body.template.components[0].parameters).toHaveLength(2);
  });

  it('sends a free-form text message', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ messages: [{ id: 'wamid.2' }] }));
    vi.stubGlobal('fetch', fetchMock);
    const driver = new Dialog360WhatsAppDriver('d360-key', undefined);
    const result = await driver.sendText({ to: '2348000000001', message: 'Hello' });
    expect(result.providerRef).toBe('wamid.2');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string).text.body).toBe('Hello');
  });

  it('maps provider rejections to ProviderHttpError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('unauthorized', { status: 403 })));
    const driver = new Dialog360WhatsAppDriver('bad', undefined);
    await expect(driver.sendTemplate({ to: '1', template: 'x' })).rejects.toThrow(ProviderHttpError);
  });
});

describe('inbound webhook normalisation', () => {
  const driver = new Dialog360WhatsAppDriver('k', undefined);

  it('extracts messages from the Cloud-API entry/changes envelope', () => {
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: 'wamid.in1',
                    from: '2348000000001',
                    timestamp: '1735000000',
                    type: 'text',
                    text: { body: 'STOP' }
                  }
                ]
              }
            }
          ]
        }
      ]
    };
    expect(driver.normalizeInboundWebhook(payload)).toEqual([
      {
        providerMessageId: 'wamid.in1',
        from: '2348000000001',
        timestamp: '1735000000',
        type: 'text',
        text: 'STOP'
      }
    ]);
  });

  it('accepts flat sandbox payloads without the envelope', () => {
    const payload = { messages: [{ id: 'm1', from: '234', type: 'text', text: { body: 'hi' } }] };
    const [message] = driver.normalizeInboundWebhook(payload);
    expect(message.providerMessageId).toBe('m1');
    expect(message.text).toBe('hi');
  });

  it('returns an empty list for status-only or malformed payloads', () => {
    expect(driver.normalizeInboundWebhook({ entry: [{ changes: [{ value: { statuses: [] } }] }] })).toEqual([]);
    expect(driver.normalizeInboundWebhook(undefined)).toEqual([]);
    expect(driver.normalizeInboundWebhook({ messages: [{ from: 'x' }] })).toEqual([]);
  });
});

describe('wave AG8: interactive lists, media download and richer inbound', () => {
  it('sends an interactive list message', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ messages: [{ id: 'wamid.3' }] }));
    vi.stubGlobal('fetch', fetchMock);
    const driver = new Dialog360WhatsAppDriver('d360-key', undefined);
    const result = await driver.sendInteractiveList({
      to: '2348000000001',
      bodyText: 'Menu',
      buttonLabel: 'Options',
      sectionTitle: 'Main menu',
      rows: [{ id: '1', title: 'Sell produce' }]
    });
    expect(result.providerRef).toBe('wamid.3');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.type).toBe('interactive');
    expect(body.interactive.type).toBe('list');
    expect(body.interactive.action.sections[0].rows).toEqual([{ id: '1', title: 'Sell produce' }]);
  });

  it('flattens interactive list taps to the row id (routes like typing the number)', () => {
    const driver = new Dialog360WhatsAppDriver('k', undefined);
    const [message] = driver.normalizeInboundWebhook({
      messages: [
        {
          id: 'm1',
          from: '234',
          type: 'interactive',
          interactive: { type: 'list_reply', list_reply: { id: '3', title: 'Market prices' } }
        }
      ]
    });
    expect(message.text).toBe('3');
  });

  it('flattens interactive button taps to the button id', () => {
    const driver = new Dialog360WhatsAppDriver('k', undefined);
    const [message] = driver.normalizeInboundWebhook({
      messages: [
        {
          id: 'm2',
          from: '234',
          type: 'interactive',
          interactive: { type: 'button_reply', button_reply: { id: 'YES', title: 'Yes' } }
        }
      ]
    });
    expect(message.text).toBe('YES');
  });

  it('surfaces the media id and caption for image messages', () => {
    const driver = new Dialog360WhatsAppDriver('k', undefined);
    const [message] = driver.normalizeInboundWebhook({
      messages: [
        {
          id: 'm3',
          from: '234',
          type: 'image',
          image: { id: 'media-1', mime_type: 'image/jpeg', caption: 'Maize leaf' }
        }
      ]
    });
    expect(message.mediaId).toBe('media-1');
    expect(message.caption).toBe('Maize leaf');
    expect(message.text).toBeUndefined();
  });

  it('downloads media as base64 via the media endpoint with the API key', async () => {
    const bytes = new TextEncoder().encode('jpeg-bytes');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ url: 'https://lookaside.fbsbx.com/whatsapp/media-1' }))
      .mockResolvedValueOnce(new Response(bytes, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const driver = new Dialog360WhatsAppDriver('d360-key', undefined);
    const base64 = await driver.downloadMedia('media-1');
    expect(Buffer.from(base64, 'base64').toString()).toBe('jpeg-bytes');
    const [metaUrl] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(metaUrl).toBe('https://waba.360dialog.io/v1/media/media-1');
    const [, downloadInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect((downloadInit.headers as Record<string, string>)['D360-API-KEY']).toBe('d360-key');
  });

  it('maps media download http failures to ProviderHttpError', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ url: 'https://lookaside.fbsbx.com/whatsapp/media-9' }))
      .mockResolvedValueOnce(new Response('gone', { status: 410 }));
    vi.stubGlobal('fetch', fetchMock);
    const driver = new Dialog360WhatsAppDriver('d360-key', undefined);
    await expect(driver.downloadMedia('media-9')).rejects.toThrow(ProviderHttpError);
  });

  it('throws ProviderHttpError when the media endpoint returns no url', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({})));
    const driver = new Dialog360WhatsAppDriver('d360-key', undefined);
    await expect(driver.downloadMedia('media-x')).rejects.toThrow(ProviderHttpError);
  });
});

describe('createWhatsAppDriver factory (fail closed)', () => {
  it('throws without the API key', () => {
    expect(() => createWhatsAppDriver({})).toThrow(ProviderConfigError);
  });

  it('builds the driver with key and optional namespace', () => {
    const driver = createWhatsAppDriver({
      WHATSAPP_360DIALOG_API_KEY: 'k',
      WHATSAPP_360DIALOG_NAMESPACE: 'ns'
    });
    expect(driver).toBeInstanceOf(Dialog360WhatsAppDriver);
    expect(driver.namespace).toBe('ns');
  });
});
