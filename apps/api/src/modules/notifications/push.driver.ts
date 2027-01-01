import { isProduction } from '../../common/auth/auth.config.js';
import { ProviderConfigError } from '../integrations/drivers/http.js';

/**
 * Expo push driver (wave AG6) — fail-closed driver port for device push
 * delivery. Default STUB: reports delivered:false honestly (nothing was
 * sent) so notification rows land in the retry pipeline instead of a
 * fabricated 'sent'. EXPO_PUSH_DRIVER=live switches to the real Expo Push
 * API (https://exp.host/--/api/v2/push/send); production boots refuse the
 * live mode without the opt-in access token policy being explicit.
 */
export const EXPO_PUSH_PROVIDER = 'expo-push';
export const EXPO_PUSH_API_URL = 'https://exp.host/--/api/v2/push/send';
export const EXPO_PUSH_TOKEN = Symbol('EXPO_PUSH_TOKEN');

export type ExpoPushDriverMode = 'stub' | 'live';

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

export interface ExpoPushResult {
  delivered: boolean;
  /** Honest reason when not delivered ('stub', HTTP status, provider error). */
  reason?: string;
}

export interface ExpoPushDriver {
  readonly mode: ExpoPushDriverMode;
  send(messages: ExpoPushMessage[]): Promise<ExpoPushResult>;
}

class StubExpoPushDriver implements ExpoPushDriver {
  readonly mode = 'stub' as const;

  async send(): Promise<ExpoPushResult> {
    // Honest stub: nothing was sent anywhere.
    return { delivered: false, reason: 'stub' };
  }
}

class LiveExpoPushDriver implements ExpoPushDriver {
  readonly mode = 'live' as const;

  constructor(private readonly accessToken?: string) {}

  async send(messages: ExpoPushMessage[]): Promise<ExpoPushResult> {
    if (messages.length === 0) {
      return { delivered: false, reason: 'no_messages' };
    }
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json'
    };
    if (this.accessToken) {
      headers.authorization = `Bearer ${this.accessToken}`;
    }
    let response: Response;
    try {
      response = await fetch(EXPO_PUSH_API_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(messages)
      });
    } catch (error) {
      return {
        delivered: false,
        reason: `network:${error instanceof Error ? error.message : String(error)}`
      };
    }
    if (!response.ok) {
      return { delivered: false, reason: `http_${response.status}` };
    }
    // Expo returns one ticket per message; a single 'error' ticket means at
    // least one device was NOT reached, so the batch is not a delivery.
    const body = (await response.json().catch(() => undefined)) as
      | { data?: Array<{ status?: string; message?: string }> }
      | undefined;
    const tickets = body?.data ?? [];
    const failed = tickets.find((ticket) => ticket.status === 'error');
    if (failed) {
      return { delivered: false, reason: `ticket:${failed.message ?? 'error'}` };
    }
    return { delivered: true };
  }
}

/**
 * Driver resolution: anything but an explicit 'live' stays stub. Live mode
 * in production additionally requires EXPO_PUSH_ACCESS_TOKEN — an
 * unauthenticated live driver is treated as a configuration error
 * (ProviderConfigError pattern, fails closed at boot).
 */
export function createExpoPushDriver(env: NodeJS.ProcessEnv = process.env): ExpoPushDriver {
  const flag = (env.EXPO_PUSH_DRIVER ?? 'stub').trim().toLowerCase();
  if (flag !== 'live' && flag !== 'production') {
    return new StubExpoPushDriver();
  }
  const token = env.EXPO_PUSH_ACCESS_TOKEN;
  if (isProduction() && !token) {
    throw new ProviderConfigError(EXPO_PUSH_PROVIDER, ['EXPO_PUSH_ACCESS_TOKEN']);
  }
  return new LiveExpoPushDriver(token);
}
