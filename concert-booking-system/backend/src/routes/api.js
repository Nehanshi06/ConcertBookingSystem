import express from 'express';
import { authenticateUser } from '../middleware/auth.js';
import {
  getConcerts,
  getConcertSeats,
  holdSeats,
  releaseSeats,
  confirmBooking
} from '../services/bookingService.js';

const router = express.Router();

router.get('/health', (req, res) => {
  res.json({ status: 'ok', serverTime: new Date().toISOString() });
});

router.post('/auth/login', authenticateUser, (req, res) => {
  res.json({ user: req.user, serverTime: new Date().toISOString() });
});

router.get('/concerts', async (req, res, next) => {
  try {
    const concerts = await getConcerts();
    res.json({ concerts, serverTime: new Date().toISOString() });
  } catch (err) {
    next(err);
  }
});

router.get('/concerts/:id/seats', async (req, res, next) => {
  try {
    const concertId = Number(req.params.id);
    if (!Number.isInteger(concertId)) {
      return res.status(400).json({ error: 'Invalid concert ID.' });
    }
    const seats = await getConcertSeats(concertId);
    res.json({ seats, serverTime: new Date().toISOString() });
  } catch (err) {
    next(err);
  }
});

router.post('/concerts/:id/hold', authenticateUser, async (req, res, next) => {
  try {
    const concertId = Number(req.params.id);
    const { seatIds } = req.body;

    const result = await holdSeats({
      concertId,
      seatIds,
      userId: req.user.id
    });

    req.io.to(`concert:${concertId}`).emit('seats:updated', result.seats);
    res.json({
      ...result,
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    next(err);
  }
});

router.post('/concerts/:id/release', authenticateUser, async (req, res, next) => {
  try {
    const concertId = Number(req.params.id);
    const { seatIds } = req.body;

    const updatedSeats = await releaseSeats({
      concertId,
      seatIds,
      userId: req.user.id
    });

    req.io.to(`concert:${concertId}`).emit('seats:updated', updatedSeats);
    res.json({ seats: updatedSeats, serverTime: new Date().toISOString() });
  } catch (err) {
    next(err);
  }
});

router.post('/concerts/:id/book', authenticateUser, async (req, res, next) => {
  try {
    const concertId = Number(req.params.id);
    const { seatIds, idempotencyKey, simulatePaymentFailure } = req.body;

    const result = await confirmBooking({
      concertId,
      seatIds,
      userId: req.user.id,
      idempotencyKey,
      simulatePaymentFailure: Boolean(simulatePaymentFailure)
    });

    req.io.to(`concert:${concertId}`).emit('seats:updated', result.seats);
    res.status(201).json({
      ...result,
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    next(err);
  }
});

export default router;
