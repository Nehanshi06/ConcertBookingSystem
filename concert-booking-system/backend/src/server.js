import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import dotenv from 'dotenv';
import apiRoutes from './routes/api.js';
import { startExpirationWorker } from './services/expirationWorker.js';

dotenv.config();

const app = express();
const server = http.createServer(app);
const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173';

const io = new Server(server, {
  cors: {
    origin: corsOrigin,
    methods: ['GET', 'POST']
  }
});

app.use(cors({ origin: corsOrigin }));
app.use(express.json());

app.use((req, res, next) => {
  req.io = io;
  next();
});

app.use('/api', apiRoutes);

app.use((err, req, res, next) => {
  const status = err.status || 500;
  const message = err.message || 'Internal Server Error';
  if (status >= 500) {
    console.error('[Server Error]:', err);
  }
  res.status(status).json({ error: message });
});

io.on('connection', (socket) => {
  socket.on('concert:join', (concertId) => {
    socket.join(`concert:${concertId}`);
  });

  socket.on('concert:leave', (concertId) => {
    socket.leave(`concert:${concertId}`);
  });
});

startExpirationWorker(io, 2000);

const PORT = process.env.PORT || 4000;
if (process.env.NODE_ENV !== 'test') {
  server.listen(PORT, () => {
    console.log(`Concert Booking API running on http://localhost:${PORT}`);
  });
}

export { app, server, io };
