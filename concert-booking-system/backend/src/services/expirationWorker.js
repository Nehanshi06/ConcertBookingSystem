import pool from '../config/db.js';
import { normalizeSeat } from './bookingService.js';

export function startExpirationWorker(io, intervalMs = 2000) {
  return setInterval(async () => {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [expiredSeats] = await conn.query(
        `SELECT * FROM seats 
         WHERE status = 'HELD' AND hold_expires_at <= UTC_TIMESTAMP(3)
         ORDER BY id ASC
         FOR UPDATE SKIP LOCKED`
      );

      if (expiredSeats.length === 0) {
        await conn.commit();
        return;
      }

      const expiredIds = expiredSeats.map((s) => s.id);
      await conn.query(
        `UPDATE seats 
         SET status = 'AVAILABLE', held_by_user_id = NULL, hold_expires_at = NULL, version = version + 1
         WHERE id IN (?)`,
        [expiredIds]
      );

      await conn.commit();

      const byConcert = expiredSeats.reduce((acc, seat) => {
        const released = normalizeSeat({
          ...seat,
          status: 'AVAILABLE',
          held_by_user_id: null,
          hold_expires_at: null
        });
        acc[seat.concert_id] = acc[seat.concert_id] || [];
        acc[seat.concert_id].push(released);
        return acc;
      }, {});

      for (const [concertId, seats] of Object.entries(byConcert)) {
        io.to(`concert:${concertId}`).emit('seats:updated', seats);
      }
    } catch (err) {
      await conn.rollback();
      console.error('[ExpirationWorker Error]:', err.message);
    } finally {
      conn.release();
    }
  }, intervalMs);
}
