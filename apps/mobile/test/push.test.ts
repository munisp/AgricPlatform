import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Notifications from 'expo-notifications';
import type { ApiClient } from '../src/api/client';
import {
  configureForegroundNotifications,
  registerForPushNotifications
} from '../src/push';

/**
 * Wave AG6 — push registration honesty: every failure mode resolves to a
 * structured negative result, the API is only called with a real token,
 * and registration never throws into app startup.
 */

const notificationsMock = Notifications as unknown as {
  __setPermission: (granted: boolean) => void;
  __setToken: (token: string | null) => void;
  __failToken: (error: Error | null) => void;
  __getHandler: () => { handleNotification: () => Promise<Record<string, boolean>> } | null;
  __reset: () => void;
};

function clientStub() {
  const apiFetch = vi.fn().mockResolvedValue({ data: { id: 'push-device-1' } });
  return { apiFetch, client: { apiFetch } as unknown as ApiClient };
}

beforeEach(() => {
  notificationsMock.__reset();
});

describe('registerForPushNotifications (wave AG6)', () => {
  it('registers the device with the API when permission and token succeed', async () => {
    const { apiFetch, client } = clientStub();
    const result = await registerForPushNotifications(client, '1.0.0');
    expect(result).toEqual({ registered: true });
    expect(apiFetch).toHaveBeenCalledTimes(1);
    const [path, init] = apiFetch.mock.calls[0] as [string, { method: string; body: unknown }];
    expect(path).toBe('/notifications/push-devices');
    expect(init.method).toBe('POST');
    expect(init.body).toMatchObject({
      platform: 'android',
      pushToken: 'ExponentPushToken[test-device]',
      appVersion: '1.0.0'
    });
  });

  it('permission denied: honest negative, the API is never called', async () => {
    notificationsMock.__setPermission(false);
    const { apiFetch, client } = clientStub();
    const result = await registerForPushNotifications(client);
    expect(result).toEqual({ registered: false, reason: 'permission_denied' });
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('token unavailable (Expo Go / no EAS project): honest negative, no API call', async () => {
    notificationsMock.__failToken(new Error('no project id configured'));
    const { apiFetch, client } = clientStub();
    const result = await registerForPushNotifications(client);
    expect(result).toEqual({ registered: false, reason: 'token_unavailable' });
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('API unreachable: honest negative, never throws', async () => {
    const { apiFetch, client } = clientStub();
    apiFetch.mockRejectedValue(new Error('network down'));
    const result = await registerForPushNotifications(client);
    expect(result).toEqual({ registered: false, reason: 'api_unreachable' });
  });

  it('foreground handler shows banner and list entries without badge math', async () => {
    configureForegroundNotifications();
    const handler = notificationsMock.__getHandler();
    expect(handler).toBeTruthy();
    const behaviour = await handler!.handleNotification();
    expect(behaviour.shouldShowBanner).toBe(true);
    expect(behaviour.shouldShowList).toBe(true);
    expect(behaviour.shouldSetBadge).toBe(false);
  });
});
