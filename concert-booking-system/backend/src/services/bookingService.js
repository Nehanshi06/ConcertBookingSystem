import { v4 as uuidv4 } from 'uuid';
import pool from '../config/db.js';

const HOLD_DURATION_SECONDS = Number(process.env.HOLD_DURATION_SECONDS) || 300;

export function normalizeSeat(seat) {
  const now = Date.now();
  const expiresAtMs = seat.hold_expires_at ? new Date(seat.hold_expires_at).getTime() : null;
  const isExpired = seat.status === 'HELD' && expiresAtMs !== null && expiresAtMs <= now;

  return {
    id: seat.id,
    concert_id: seat.concert_id,
    section: seat.section,
    row_label: seat.row_label,
    seat_number: seat.seat_number,
    price: Number(seat.price),
    status: isExpired ? 'AVAILABLE' : seat.status,
    held_by_user_id: isExpired ? null : seat.held_by_user_id,
    hold_expires_at: isExpired ? null : seat.hold_expires_at
  };
}

export async function getConcerts() {
  const [rows] = await pool.query(`
    SELECT c.*, 
      COUNT(s.id) AS total_seats,
      SUM(CASE WHEN s.status = 'AVAILABLE' OR (s.status = 'HELD' AND s.hold_expires_at <= UTC_TIMESTAMP(3)) THEN 1 ELSE 0 END) AS available_seats
    FROM concerts c
    LEFT JOIN seats s ON c.id = s.concert_id
    GROUP BY c.id
    ORDER BY c.event_date ASC
  `);
  return rows;
}

export async function getConcertSeats(concertId) {
  const [rows] = await pool.query(
    'SELECT * FROM seats WHERE concert_id = ? ORDER BY row_label ASC, seat_number ASC',
    [concertId]
  );
  return rows.map(normalizeSeat);
}

export async function holdSeats({ concertId, seatIds, userId }) {
  if (!Array.isArray(seatIds) || seatIds.length === 0) {
    throw { status: 400, message: 'At least one seat must be selected.' };
  }
  if (seatIds.length > 8) {
    throw { status: 400, message: 'Maximum 8 seats can be held per transaction.' };
  }

  const uniqueSortedIds = [...new Set(seatIds.map(Number))].sort((a, b) => a - b);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [lockedSeats] = await conn.query(
      `SELECT * FROM seats WHERE concert_id = ? AND id IN (?) ORDER BY id ASC FOR UPDATE`,
      [concertId, uniqueSortedIds]
    );

    if (lockedSeats.length !== uniqueSortedIds.length) {
      throw { status: 404, message: 'One or more selected seats do not exist for this concert.' };
    }

    const now = Date.now();
    const unavailable = lockedSeats.filter((seat) => {
      if (seat.status === 'BOOKED') return true;
      if (seat.status === 'HELD') {
        const expiresAt = new Date(seat.hold_expires_at).getTime();
        if (expiresAt > now && seat.held_by_user_id !== userId) {
          return true;
        }
      }
      return false;
    });

    if (unavailable.length > 0) {
      const labels = unavailable.map((s) => `${s.row_label}${s.seat_number}`).join(', ');
      throw {
        status: 409,
        message: `Seat(s) ${labels} are already held or booked by another user.`
      };
    }

    const expiresAt = new Date(now + HOLD_DURATION_SECONDS * 1000);

    await conn.query(
      `UPDATE seats 
       SET status = 'HELD', held_by_user_id = ?, hold_expires_at = ?, version = version + 1
       WHERE id IN (?)`,
      [userId, expiresAt, uniqueSortedIds]
    );

    const [updatedSeats] = await conn.query(
      'SELECT * FROM seats WHERE id IN (?) ORDER BY row_label ASC, seat_number ASC',
      [uniqueSortedIds]
    );

    await conn.commit();
    return {
      seats: updatedSeats.map(normalizeSeat),
      holdExpiresAt: expiresAt.toISOString()
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function releaseSeats({ concertId, seatIds, userId }) {
  const uniqueSortedIds = [...new Set(seatIds.map(Number))].sort((a, b) => a - b);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [lockedSeats] = await conn.query(
      'SELECT * FROM seats WHERE concert_id = ? AND id IN (?) ORDER BY id ASC FOR UPDATE',
      [concertId, uniqueSortedIds]
    );

    const ownedIds = lockedSeats
      .filter((s) => s.status === 'HELD' && s.held_by_user_id === userId)
      .map((s) => s.id);

    if (ownedIds.length > 0) {
      await conn.query(
        `UPDATE seats SET status = 'AVAILABLE', held_by_user_id = NULL, hold_expires_at = NULL, version = version + 1 WHERE id IN (?)`,
        [ownedIds]
      );
    }

    const [updatedSeats] = await conn.query(
      'SELECT * FROM seats WHERE id IN (?)',
      [uniqueSortedIds]
    );

    await conn.commit();
    return updatedSeats.map(normalizeSeat);
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function confirmBooking({ concertId, seatIds, userId, idempotencyKey, simulatePaymentFailure = false }) {
  if (!idempotencyKey || typeof idempotencyKey !== 'string') {
    throw { status: 400, message: 'Idempotency key is required.' };
  }
  if (!Array.isArray(seatIds) || seatIds.length === 0) {
    throw { status: 400, message: 'No seats provided for booking.' };
  }

  const [existingBookings] = await pool.query(
    'SELECT * FROM bookings WHERE idempotency_key = ?',
    [idempotencyKey]
  );
  if (existingBookings.length > 0) {
    const existing = existingBookings[0];
    if (existing.user_id !== userId) {
      throw { status: 403, message: 'Idempotency key belongs to another user.' };
    }
    const [bookedSeats] = await pool.query(
      `SELECT s.* FROM seats s JOIN booking_seats bs ON s.id = bs.seat_id WHERE bs.booking_id = ?`,
      [existing.id]
    );
    return {
      bookingId: existing.id,
      totalAmount: Number(existing.total_amount),
      seats: bookedSeats.map(normalizeSeat),
      idempotentReplay: true
    };
  }

  const uniqueSortedIds = [...new Set(seatIds.map(Number))].sort((a, b) => a - b);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [txExisting] = await conn.query(
      'SELECT * FROM bookings WHERE idempotency_key = ? FOR UPDATE',
      [idempotencyKey]
    );
    if (txExisting.length > 0) {
      await conn.commit();
      const existing = txExisting[0];
      const [bookedSeats] = await pool.query(
        `SELECT s.* FROM seats s JOIN booking_seats bs ON s.id = bs.seat_id WHERE bs.booking_id = ?`,
        [existing.id]
      );
      return {
        bookingId: existing.id,
        totalAmount: Number(existing.total_amount),
        seats: bookedSeats.map(normalizeSeat),
        idempotentReplay: true
      };
    }

    const [lockedSeats] = await conn.query(
      'SELECT * FROM seats WHERE concert_id = ? AND id IN (?) ORDER BY id ASC FOR UPDATE',
      [concertId, uniqueSortedIds]
    );

    if (lockedSeats.length !== uniqueSortedIds.length) {
      throw { status: 404, message: 'Invalid seat selection.' };
    }

    const now = Date.now();
    for (const seat of lockedSeats) {
      if (seat.status === 'BOOKED') {
        throw { status: 409, message: `Seat ${seat.row_label}${seat.seat_number} is already booked.` };
      }
      if (seat.status !== 'HELD' || seat.held_by_user_id !== userId) {
        throw { status: 403, message: `You do not hold an active reservation for seat ${seat.row_label}${seat.seat_number}.` };
      }
      if (!seat.hold_expires_at || new Date(seat.hold_expires_at).getTime() <= now) {
        throw { status: 410, message: `Hold expired for seat ${seat.row_label}${seat.seat_number}. Please re-select seats.` };
      }
    }

    if (simulatePaymentFailure) {
      throw { status: 402, message: 'Payment declined by card issuer. Your seats remain held until timer expiration.' };
    }

    const totalAmount = lockedSeats.reduce((sum, s) => sum + Number(s.price), 0);
    const bookingId = `BK-${uuidv4().slice(0, 8).toUpperCase()}`;

    await conn.query(
      `INSERT INTO bookings (id, user_id, concert_id, idempotency_key, total_amount, payment_status)
       VALUES (?, ?, ?, ?, ?, 'CONFIRMED')`,
      [bookingId, userId, concertId, idempotencyKey, totalAmount]
    );

    for (const seat of lockedSeats) {
      await conn.query(
        'INSERT INTO booking_seats (booking_id, seat_id, price_paid) VALUES (?, ?, ?)',
        [bookingId, seat.id, seat.price]
      );
    }

    await conn.query(
      `UPDATE seats 
       SET status = 'BOOKED', held_by_user_id = NULL, hold_expires_at = NULL, version = version + 1
       WHERE id IN (?)`,
      [uniqueSortedIds]
    );

    const [finalSeats] = await conn.query(
      'SELECT * FROM seats WHERE id IN (?) ORDER BY row_label ASC, seat_number ASC',
      [uniqueSortedIds]
    );

    await conn.commit();

    return {
      bookingId,
      totalAmount,
      seats: finalSeats.map(normalizeSeat),
      idempotentReplay: false
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}
