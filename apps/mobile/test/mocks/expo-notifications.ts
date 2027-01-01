/**
 * Configurable mock of expo-notifications for vitest. Defaults to granted
 * permission and a fixed Expo push token; override with the __set helpers.
 */

let granted = true;
let token: string | null = 'ExponentPushToken[test-device]';
let tokenError: Error | null = null;
let handler: unknown = null;

export interface NotificationPermissionsStatus {
  granted: boolean;
  status: 'granted' | 'denied';
  canAskAgain: boolean;
}

export async function getPermissionsAsync(): Promise<NotificationPermissionsStatus> {
  return { granted, status: granted ? 'granted' : 'denied', canAskAgain: true };
}

export async function requestPermissionsAsync(): Promise<NotificationPermissionsStatus> {
  return getPermissionsAsync();
}

export async function getExpoPushTokenAsync(): Promise<{ data: string }> {
  if (tokenError) throw tokenError;
  if (token == null) throw new Error('no project id configured');
  return { data: token };
}

export function setNotificationHandler(next: unknown): void {
  handler = next;
}

export function __getHandler(): unknown {
  return handler;
}

export function __setPermission(next: boolean): void {
  granted = next;
}

export function __setToken(next: string | null): void {
  token = next;
  tokenError = null;
}

export function __failToken(error: Error | null): void {
  tokenError = error;
}

export function __reset(): void {
  granted = true;
  token = 'ExponentPushToken[test-device]';
  tokenError = null;
  handler = null;
}
