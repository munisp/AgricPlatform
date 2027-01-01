/**
 * Push-device registry persistence port (wave AG6). Rows map to
 * channels.push_devices (infra/postgres/130_push_devices.sql). The unique
 * key (userId, pushToken) makes re-registration idempotent — an app
 * reinstall or token refresh upserts instead of duplicating the device.
 */
export type PushPlatform = 'android' | 'ios' | 'web';

export interface PushDevice {
  id: string;
  userId: string;
  platform: PushPlatform;
  /** Expo push token (ExponentPushToken[...]) or a future FCM/APNs token. */
  pushToken: string;
  appVersion?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PushDeviceRepository {
  /** Insert or refresh keyed on (userId, pushToken). */
  upsert(device: PushDevice): Promise<PushDevice>;
  listForUser(userId: string): Promise<PushDevice[]>;
  remove(userId: string, pushToken: string): Promise<boolean>;
  /** Erasure fan-out: drop every device belonging to one user. */
  removeForUser(userId: string): Promise<number>;
}

export function createInMemoryPushDeviceRepository(
  seed: PushDevice[] = []
): PushDeviceRepository {
  const items = new Map<string, PushDevice>();
  // Composite key as a JSON tuple — a bare concat could collide
  // ('ab'+'c' vs 'a'+'bc') where the pg UNIQUE(user_id, push_token) cannot.
  const keyOf = (userId: string, pushToken: string): string =>
    JSON.stringify([userId, pushToken]);
  for (const device of seed) {
    items.set(keyOf(device.userId, device.pushToken), { ...device });
  }
  return {
    async upsert(device: PushDevice): Promise<PushDevice> {
      items.set(keyOf(device.userId, device.pushToken), { ...device });
      return { ...device };
    },
    async listForUser(userId: string): Promise<PushDevice[]> {
      return [...items.values()]
        .filter((device) => device.userId === userId)
        .map((device) => ({ ...device }));
    },
    async remove(userId: string, pushToken: string): Promise<boolean> {
      return items.delete(keyOf(userId, pushToken));
    },
    async removeForUser(userId: string): Promise<number> {
      let removed = 0;
      for (const [key, device] of items) {
        if (device.userId === userId) {
          items.delete(key);
          removed += 1;
        }
      }
      return removed;
    }
  };
}
