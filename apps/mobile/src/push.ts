import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { ApiClient } from './api/client';
import { registerPushDevice } from './api/endpoints';

/**
 * Wave AG6 — push notification registration (fail-closed, honest).
 *
 * Flow: ask permission → fetch the Expo push token → register it with the
 * API (POST /notifications/push-devices). Every failure mode resolves to a
 * structured negative result instead of throwing, so the app never crashes
 * on startup because of push:
 *  - permission denied          → { registered: false, reason: 'permission_denied' }
 *  - no EAS project id / Expo Go / device without push services
 *                               → { registered: false, reason: 'token_unavailable' }
 *  - API unreachable            → { registered: false, reason: 'api_unreachable' }
 *
 * The API row is an upsert on (user, token), so calling this on every
 * sign-in is idempotent and cheap. Registration is deliberately NOT retried
 * in a loop — the next app start or sign-in tries again.
 */
export interface PushRegistrationResult {
  registered: boolean;
  reason?: 'permission_denied' | 'token_unavailable' | 'api_unreachable';
}

/** Foreground presentation: show the banner + sound, no badge math. */
export function configureForegroundNotifications(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true
    })
  });
}

export async function registerForPushNotifications(
  client: ApiClient,
  appVersion?: string
): Promise<PushRegistrationResult> {
  try {
    const current = await Notifications.getPermissionsAsync();
    const granted =
      current.granted === true
        ? current
        : await Notifications.requestPermissionsAsync();
    if (!granted.granted) {
      return { registered: false, reason: 'permission_denied' };
    }
  } catch {
    return { registered: false, reason: 'permission_denied' };
  }

  let token: string;
  try {
    // Throws in Expo Go (SDK 53+ removed remote push there), when no EAS
    // project id is configured, or on devices without Google Play services.
    token = (await Notifications.getExpoPushTokenAsync()).data;
  } catch {
    return { registered: false, reason: 'token_unavailable' };
  }
  if (!token) {
    return { registered: false, reason: 'token_unavailable' };
  }

  try {
    await registerPushDevice(client, {
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      pushToken: token,
      ...(appVersion ? { appVersion } : {})
    });
    return { registered: true };
  } catch {
    return { registered: false, reason: 'api_unreachable' };
  }
}
