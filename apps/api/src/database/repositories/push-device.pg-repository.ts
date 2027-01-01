import type pg from 'pg';
import type { PushDevice, PushDeviceRepository } from './push-device.repository.js';

/**
 * PostgreSQL implementation over channels.push_devices
 * (infra/postgres/130_push_devices.sql).
 */
export function createPgPushDeviceRepository(pool: pg.Pool): PushDeviceRepository {
  function fromRow(row: Record<string, unknown>): PushDevice {
    return {
      id: row.id as string,
      userId: row.user_id as string,
      platform: row.platform as PushDevice['platform'],
      pushToken: row.push_token as string,
      ...(row.app_version != null ? { appVersion: row.app_version as string } : {}),
      createdAt: (row.created_at as Date).toISOString(),
      updatedAt: (row.updated_at as Date).toISOString()
    };
  }

  return {
    async upsert(device: PushDevice): Promise<PushDevice> {
      await pool.query(
        'INSERT INTO channels.push_devices (id, user_id, platform, push_token, app_version, created_at, updated_at) ' +
          'VALUES ($1, $2, $3, $4, $5, $6, $7) ' +
          'ON CONFLICT (user_id, push_token) DO UPDATE SET ' +
          'platform = EXCLUDED.platform, app_version = EXCLUDED.app_version, ' +
          'updated_at = EXCLUDED.updated_at',
        [
          device.id,
          device.userId,
          device.platform,
          device.pushToken,
          device.appVersion ?? null,
          device.createdAt,
          device.updatedAt
        ]
      );
      return device;
    },
    async listForUser(userId: string): Promise<PushDevice[]> {
      const result = await pool.query(
        'SELECT id, user_id, platform, push_token, app_version, created_at, updated_at ' +
          'FROM channels.push_devices WHERE user_id = $1 ORDER BY created_at ASC',
        [userId]
      );
      return result.rows.map(fromRow);
    },
    async remove(userId: string, pushToken: string): Promise<boolean> {
      const result = await pool.query(
        'DELETE FROM channels.push_devices WHERE user_id = $1 AND push_token = $2',
        [userId, pushToken]
      );
      return (result.rowCount ?? 0) > 0;
    },
    async removeForUser(userId: string): Promise<number> {
      const result = await pool.query(
        'DELETE FROM channels.push_devices WHERE user_id = $1',
        [userId]
      );
      return result.rowCount ?? 0;
    }
  };
}
