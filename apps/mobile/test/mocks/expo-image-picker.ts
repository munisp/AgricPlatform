/**
 * Configurable mock of expo-image-picker for vitest. Defaults to granted
 * camera permission and a successful small-base64 shot; override with the
 * __set helpers.
 */

let granted = true;
let canceled = false;
let base64: string | undefined = 'ZmFrZS1wZXN0LXBob3Rv'; // 'fake-pest-photo'

export interface ImagePickerResult {
  canceled: boolean;
  assets?: Array<{ base64?: string; uri: string; width: number; height: number }>;
}

export async function requestCameraPermissionsAsync(): Promise<{
  granted: boolean;
  status: 'granted' | 'denied';
  canAskAgain: boolean;
}> {
  return { granted, status: granted ? 'granted' : 'denied', canAskAgain: true };
}

export async function launchCameraAsync(_options?: unknown): Promise<ImagePickerResult> {
  if (canceled) return { canceled: true };
  return {
    canceled: false,
    assets: [{ base64, uri: 'file:///tmp/pest.jpg', width: 640, height: 480 }]
  };
}

export function __setPermission(next: boolean): void {
  granted = next;
}

export function __setCanceled(next: boolean): void {
  canceled = next;
}

export function __setBase64(next: string | undefined): void {
  base64 = next;
}

export function __reset(): void {
  granted = true;
  canceled = false;
  base64 = 'ZmFrZS1wZXN0LXBob3Rv';
}
