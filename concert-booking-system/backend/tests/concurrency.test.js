import test from 'node:test';
import assert from 'node:assert/strict';
import pool from '../src/config/db.js';
import { holdSeats, confirmBooking } from '../src/services/bookingService.js';

test('Concurrency: 15 simultaneous users attempt to hold the exact same seat — exactly 1 succeeds', async () => {
  await pool.query(
    `UPDATE seats SET status = 'AVAILABLE', held_by_user_id = NULL, hold_expires_at = NULL WHERE id = 1`
  );

  const userIds = [];
  for (let i = 1; i <= 15; i++) {
    const [res] = await pool.query(
      `INSERT INTO users (email, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)`,
      [`loaduser${i}@test.com`, `Load User ${i}`]
    );
    userIds.push(res.insertId);
  }

  const results = await Promise.allSettled(
    userIds.map((userId) => holdSeats({ concertId: 1, seatIds: [1], userId }))
  );

  const succeeded = results.filter((r) => r.status === 'fulfilled');
  const failed = results.filter((r) => r.status === 'rejected');

  assert.equal(succeeded.length, 1, 'Exactly one concurrent request must acquire the lock');
  assert.equal(failed.length, 14, 'All other 14 concurrent requests must fail with conflict');
  failed.forEach((f) => assert.equal(f.reason.status, 409));

  const [rows] = await pool.query('SELECT * FROM seats WHERE id = 1');
  assert.equal(rows[0].status, 'HELD');
});

test('Idempotency & Ownership: Duplicate payment requests return same booking; unauthorized user is blocked', async () => {
  await pool.query(`DELETE FROM booking_seats WHERE seat_id IN (2, 3)`);
  await pool.query(
    `UPDATE seats SET status = 'AVAILABLE', held_by_user_id = NULL, hold_expires_at = NULL WHERE id IN (2, 3)`
  );

  const [u1] = await pool.query(`SELECT id FROM users WHERE email = 'alice@example.com'`);
  const [u2] = await pool.query(`SELECT id FROM users WHERE email = 'bob@example.com'`);
  const aliceId = u1[0].id;
  const bobId = u2[0].id;

  await holdSeats({ concertId: 1, seatIds: [2, 3], userId: aliceId });

  await assert.rejects(
    () => confirmBooking({ concertId: 1, seatIds: [2, 3], userId: bobId, idempotencyKey: 'bob-key-1' }),
    (err) => err.status === 403
  );

  const idemKey = `idem-${Date.now()}`;
  const [res1, res2] = await Promise.all([
    confirmBooking({ concertId: 1, seatIds: [2, 3], userId: aliceId, idempotencyKey: idemKey }),
    confirmBooking({ concertId: 1, seatIds: [2, 3], userId: aliceId, idempotencyKey: idemKey })
  ]);

  assert.equal(res1.bookingId, res2.bookingId, 'Both requests must return the exact same booking ID');
  assert.equal(res1.seats.length, 2);

  await pool.end();
});
