# StagePass — High-Concurrency Concert Seat Booking System

A full-stack concert ticketing engine engineered to prevent double-bookings under heavy concurrent load using MySQL 8 InnoDB row-level pessimistic locking (`SELECT ... FOR UPDATE`), idempotent payment processing, authoritative server-side hold expiration, and real-time Socket.IO seat synchronization.

---

## 1. Setup & Execution Commands

### Prerequisites
- Node.js v20+
- MySQL 8.0+

### Step 1: Initialize MySQL Database
```bash
mysql -u root -p < database/schema.sql
mysql -u root -p < database/seed.sql
```

### Step 2: Configure & Start Backend
```bash
cd backend
cp .env.example .env
# Edit .env and set your DB_PASSWORD
npm install
npm start
```
Backend runs on `http://localhost:4000`.

### Step 3: Run Concurrency Verification Tests
```bash
cd backend
npm test
```

### Step 4: Configure & Start Frontend
```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```
Frontend runs on `http://localhost:5173`. Open two browser windows signed in as different users (`alice@example.com` and `bob@example.com`) to observe live Socket.IO seat locking and race-condition handling.

---

## 2. API Endpoint Documentation

All mutating endpoints require the `x-user-email` header (and optional `x-user-name`).

| Method | Endpoint | Body / Headers | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/login` | Header: `x-user-email`, `x-user-name` | Authenticates or auto-provisions a user record. |
| `GET` | `/api/concerts` | — | Lists available concerts with live seat availability counts. |
| `GET` | `/api/concerts/:id/seats` | — | Returns all seats for a concert, dynamically normalizing expired holds. |
| `POST` | `/api/concerts/:id/hold` | `{ "seatIds": [1, 2] }` | Atomically locks seats for 300s using sorted `SELECT ... FOR UPDATE`. Returns `409` on conflict. |
| `POST` | `/api/concerts/:id/release` | `{ "seatIds": [1, 2] }` | Releases active holds owned by the requesting user. |
| `POST` | `/api/concerts/:id/book` | `{ "seatIds": [1, 2], "idempotencyKey": "uuid", "simulatePaymentFailure": false }` | Verifies hold ownership and expiry inside a transaction, processes payment idempotently, and marks seats `BOOKED`. |

---

## 3. System Design Note: Scaling to 50,000 Seats & 500,000 Users in 10 Minutes

To survive a flash-sale spike of 500,000 concurrent users competing for 50,000 seats (~833+ peak RPS with extreme read/write contention on hot rows), the architecture evolves across six pillars:

1. **Virtual Waiting Room (Edge Admission Control):**
   Place an edge queue (Cloudflare Waiting Room or AWS API Gateway + Redis sorted-set token dispenser) in front of the seat map. Users receive a signed cryptographic admission token (`JWT`) with a short TTL, throttling ingress into the core booking cluster to a sustainable 5,000–10,000 active shoppers while the remaining 490,000 wait smoothly with live queue position updates.

2. **Horizontal Load Balancing & Sticky WebSockets:**
   Deploy stateless Node.js API containers behind an L7 Load Balancer (ALB/NGINX) using least-connections routing. Back Socket.IO with the `@socket.io/redis-adapter` (Redis Pub/Sub) so seat state mutations broadcast across all horizontally scaled Node instances regardless of which pod a client connects to.

3. **Eliminating MySQL Hot-Row Lock Contention:**
   At 500k scale, thousands of `SELECT ... FOR UPDATE` queries hitting the same popular seats in MySQL will exhaust the connection pool (`max_connections`) and cause lock-wait timeouts. Shard the database by `concert_id` (or `concert_id + section`), keep transactions sub-10ms by executing external payment calls *outside* the DB lock window, and always sort `seat_id`s ascending prior to locking to eliminate deadlocks.

4. **Redis Distributed Seat Locks & TTL Expiration:**
   Offload ephemeral 5-minute holds from MySQL to a Redis Cluster using atomic Lua scripts (`SET seat:{id} {userId} NX PX 300000`). Redis handles 100k+ atomic operations/sec in memory and automatically evicts expired holds via native key TTLs—eliminating polling worker overhead and reducing MySQL writes solely to finalized bookings.

5. **Multi-Tier Read Caching & Delta Broadcasts:**
   500,000 users polling `GET /seats` will crush the primary DB. Serve the initial seat map snapshot from a Redis/CDN cache refreshed every 500ms, and push lightweight delta diffs (`{ seatId, status }`) over Socket.IO/SSE so clients never re-fetch the entire 50,000-seat payload.

6. **Payment Reliability & Outbox Pattern:**
   Decouple payment authorization from seat confirmation using a two-phase state (`HOLD` -> `PAYMENT_PENDING` -> `BOOKED`) with extended grace periods (e.g., +60s buffer during gateway capture) so a slow payment webhook never loses a customer's seat. Enforce strict `idempotency_key` unique constraints and use the Transactional Outbox pattern (MySQL + Debezium/Kafka) to guarantee ticket issuance and confirmation emails even if downstream services momentarily fail.
