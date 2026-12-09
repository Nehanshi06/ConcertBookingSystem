import React, { useState, useEffect, useMemo, useRef } from 'react';
import { io } from 'socket.io-client';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:4000';

export default function App() {
  const [user, setUser] = useState(() => {
    const saved = localStorage.getItem('stagepass_user');
    return saved ? JSON.parse(saved) : null;
  });
  const [emailInput, setEmailInput] = useState('alice@example.com');
  const [nameInput, setNameInput] = useState('Alice Mercer');

  const [concerts, setConcerts] = useState([]);
  const [selectedConcertId, setSelectedConcertId] = useState(null);
  const [seats, setSeats] = useState([]);
  const [selectedSeatIds, setSelectedSeatIds] = useState([]);

  const [holdExpiresAt, setHoldExpiresAt] = useState(null);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const [serverTimeOffset, setServerTimeOffset] = useState(0);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [bookingReceipt, setBookingReceipt] = useState(null);

  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const socketRef = useRef(null);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const apiFetch = async (path, options = {}) => {
    const headers = {
      'Content-Type': 'application/json',
      ...(user ? { 'x-user-email': user.email, 'x-user-name': user.name } : {}),
      ...options.headers
    };
    const res = await fetch(`${API_URL}${path}`, { ...options, headers });
    const data = await res.json();
    if (data.serverTime) {
      setServerTimeOffset(new Date(data.serverTime).getTime() - Date.now());
    }
    if (!res.ok) {
      throw new Error(data.error || 'Request failed');
    }
    return data;
  };

  useEffect(() => {
    apiFetch('/concerts')
      .then((data) => {
        setConcerts(data.concerts);
        if (data.concerts.length > 0 && !selectedConcertId) {
          setSelectedConcertId(data.concerts[0].id);
        }
      })
      .catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    if (!selectedConcertId) return;
    setLoading(true);
    setError('');
    setSelectedSeatIds([]);
    setHoldExpiresAt(null);
    setBookingReceipt(null);

    apiFetch(`/concerts/${selectedConcertId}/seats`)
      .then((data) => {
        setSeats(data.seats);
        if (user) {
          const myHeld = data.seats.filter(
            (s) => s.status === 'HELD' && s.held_by_user_id === user.id
          );
          if (myHeld.length > 0) {
            setSelectedSeatIds(myHeld.map((s) => s.id));
            setHoldExpiresAt(myHeld[0].hold_expires_at);
            setIdempotencyKey(crypto.randomUUID());
          }
        }
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));

    const socket = io(SOCKET_URL);
    socketRef.current = socket;
    socket.emit('concert:join', selectedConcertId);

    socket.on('seats:updated', (updatedSeats) => {
      setSeats((prev) => {
        const map = new Map(prev.map((s) => [s.id, s]));
        updatedSeats.forEach((u) => map.set(u.id, u));
        return Array.from(map.values());
      });
    });

    return () => {
      socket.emit('concert:leave', selectedConcertId);
      socket.disconnect();
    };
  }, [selectedConcertId, user]);

  useEffect(() => {
    if (!holdExpiresAt) {
      setSecondsRemaining(0);
      return;
    }

    const tick = () => {
      const authoritativeNow = Date.now() + serverTimeOffset;
      const diff = Math.max(0, Math.floor((new Date(holdExpiresAt).getTime() - authoritativeNow) / 1000));
      setSecondsRemaining(diff);

      if (diff === 0) {
        setHoldExpiresAt(null);
        setSelectedSeatIds([]);
        setError('Your 5-minute seat hold expired and seats were released.');
      }
    };

    tick();
    const interval = setInterval(tick, 500);
    return () => clearInterval(interval);
  }, [holdExpiresAt, serverTimeOffset]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const res = await fetch(`${API_URL}/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-email': emailInput,
          'x-user-name': nameInput
        }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setUser(data.user);
      localStorage.setItem('stagepass_user', JSON.stringify(data.user));
    } catch (err) {
      setError(err.message);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('stagepass_user');
    setUser(null);
    setHoldExpiresAt(null);
    setSelectedSeatIds([]);
  };

  const toggleSeat = (seat) => {
    if (!user) {
      setError('Please sign in at the top right before selecting seats.');
      return;
    }
    if (holdExpiresAt) {
      showToast('Release your current hold to modify seat selection.');
      return;
    }
    if (seat.status !== 'AVAILABLE') return;

    setError('');
    setSelectedSeatIds((prev) =>
      prev.includes(seat.id) ? prev.filter((id) => id !== seat.id) : [...prev, seat.id]
    );
  };

  const handleHoldSeats = async () => {
    if (selectedSeatIds.length === 0) return;
    setActionLoading(true);
    setError('');
    setBookingReceipt(null);

    try {
      const data = await apiFetch(`/concerts/${selectedConcertId}/hold`, {
        method: 'POST',
        body: JSON.stringify({ seatIds: selectedSeatIds })
      });
      setHoldExpiresAt(data.holdExpiresAt);
      setIdempotencyKey(crypto.randomUUID());
      showToast('Seats locked for 5 minutes! Complete payment below.');
    } catch (err) {
      setError(err.message);
      const fresh = await apiFetch(`/concerts/${selectedConcertId}/seats`);
      setSeats(fresh.seats);
      setSelectedSeatIds([]);
    } finally {
      setActionLoading(false);
    }
  };

  const handleReleaseHold = async () => {
    setActionLoading(true);
    try {
      await apiFetch(`/concerts/${selectedConcertId}/release`, {
        method: 'POST',
        body: JSON.stringify({ seatIds: selectedSeatIds })
      });
      setHoldExpiresAt(null);
      setSelectedSeatIds([]);
      showToast('Hold released.');
    } catch (err) {
      setError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmBooking = async () => {
    setActionLoading(true);
    setError('');

    try {
      const data = await apiFetch(`/concerts/${selectedConcertId}/book`, {
        method: 'POST',
        body: JSON.stringify({
          seatIds: selectedSeatIds,
          idempotencyKey,
          simulatePaymentFailure: simulateFailure
        })
      });

      setBookingReceipt(data);
      setHoldExpiresAt(null);
      setSelectedSeatIds([]);
      showToast('Booking confirmed!');
    } catch (err) {
      setError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const seatsByRow = useMemo(() => {
    return seats.reduce((acc, seat) => {
      acc[seat.row_label] = acc[seat.row_label] || [];
      acc[seat.row_label].push(seat);
      return acc;
    }, {});
  }, [seats]);

  const activeSelectedSeats = useMemo(
    () => seats.filter((s) => selectedSeatIds.includes(s.id)),
    [seats, selectedSeatIds]
  );

  const totalPrice = activeSelectedSeats.reduce((sum, s) => sum + s.price, 0);
  const activeConcert = concerts.find((c) => c.id === selectedConcertId);

  const formatTimer = (sec) => {
    const m = Math.floor(sec / 60).toString().padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" />
          <h1>STAGEPASS</h1>
        </div>

        {user ? (
          <div className="user-pill">
            <span>Signed in as <strong>{user.name}</strong> ({user.email})</span>
            <button className="btn-ghost" onClick={handleLogout}>Switch User</button>
          </div>
        ) : (
          <form className="login-form" onSubmit={handleLogin}>
            <input
              type="text"
              placeholder="Name"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              required
            />
            <input
              type="email"
              placeholder="Email (e.g. bob@example.com)"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              required
            />
            <button type="submit" className="btn-primary">Sign In</button>
          </form>
        )}
      </header>

      {toast && <div className="banner toast">{toast}</div>}
      {error && <div className="banner error">{error}</div>}

      <main className="main-grid">
        <section className="venue-panel">
          <div className="concert-tabs">
            {concerts.map((c) => (
              <button
                key={c.id}
                className={`concert-tab ${c.id === selectedConcertId ? 'active' : ''}`}
                onClick={() => setSelectedConcertId(c.id)}
              >
                <div className="tab-artist">{c.artist}</div>
                <div className="tab-title">{c.title}</div>
                <div className="tab-meta">{c.venue} • {new Date(c.event_date).toLocaleDateString()}</div>
              </button>
            ))}
          </div>

          <div className="legend">
            <span><i className="swatch available" /> Available</span>
            <span><i className="swatch selected" /> Your Selection</span>
            <span><i className="swatch held" /> Held (Locked)</span>
            <span><i className="swatch booked" /> Booked</span>
          </div>

          <div className="stage-arc">MAIN STAGE</div>

          {loading ? (
            <div className="loader">Loading live seat map...</div>
          ) : (
            <div className="seat-map">
              {Object.entries(seatsByRow).map(([rowLabel, rowSeats]) => (
                <div key={rowLabel} className="seat-row">
                  <div className="row-info">
                    <span className="row-letter">{rowLabel}</span>
                    <span className="row-tier">{rowSeats[0]?.section} (${rowSeats[0]?.price})</span>
                  </div>
                  <div className="row-seats">
                    {rowSeats.map((seat) => {
                      const isSelected = selectedSeatIds.includes(seat.id);
                      const isMyHold = user && seat.status === 'HELD' && seat.held_by_user_id === user.id;
                      let stateClass = seat.status.toLowerCase();
                      if (isSelected || isMyHold) stateClass = 'selected';

                      return (
                        <button
                          key={seat.id}
                          className={`seat ${stateClass}`}
                          disabled={seat.status === 'BOOKED' || (seat.status === 'HELD' && !isMyHold)}
                          onClick={() => toggleSeat(seat)}
                          title={`${seat.section} ${seat.row_label}${seat.seat_number} - $${seat.price} (${seat.status})`}
                        >
                          {seat.seat_number}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <aside className="checkout-panel">
          {bookingReceipt ? (
            <div className="receipt-card">
              <div className="receipt-badge">CONFIRMED</div>
              <h2>Booking Successful</h2>
              <p className="booking-id">ID: {bookingReceipt.bookingId}</p>
              <div className="receipt-details">
                <p><strong>Event:</strong> {activeConcert?.artist}</p>
                <p><strong>Seats:</strong> {bookingReceipt.seats.map((s) => `${s.row_label}${s.seat_number}`).join(', ')}</p>
                <p><strong>Total Paid:</strong> ${bookingReceipt.totalAmount.toFixed(2)}</p>
              </div>
              <button className="btn-primary full" onClick={() => setBookingReceipt(null)}>
                Book More Seats
              </button>
            </div>
          ) : (
            <div className="summary-card">
              <h2>Order Summary</h2>

              {holdExpiresAt && (
                <div className={`timer-box ${secondsRemaining < 60 ? 'urgent' : ''}`}>
                  <span>Seats Reserved — Complete Payment In</span>
                  <strong>{formatTimer(secondsRemaining)}</strong>
                </div>
              )}

              {activeSelectedSeats.length === 0 ? (
                <p className="muted">Select available seats from the map to begin.</p>
              ) : (
                <>
                  <ul className="selected-list">
                    {activeSelectedSeats.map((s) => (
                      <li key={s.id}>
                        <span>{s.section} • Row {s.row_label}, Seat {s.seat_number}</span>
                        <strong>${s.price.toFixed(2)}</strong>
                      </li>
                    ))}
                  </ul>

                  <div className="total-row">
                    <span>Total</span>
                    <strong>${totalPrice.toFixed(2)}</strong>
                  </div>

                  {!holdExpiresAt ? (
                    <button
                      className="btn-primary full"
                      disabled={actionLoading}
                      onClick={handleHoldSeats}
                    >
                      {actionLoading ? 'Locking Seats...' : `Hold ${activeSelectedSeats.length} Seat(s) for 5 Min`}
                    </button>
                  ) : (
                    <div className="payment-box">
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={simulateFailure}
                          onChange={(e) => setSimulateFailure(e.target.checked)}
                        />
                        <span>Simulate Payment Gateway Decline</span>
                      </label>

                      <button
                        className="btn-success full"
                        disabled={actionLoading}
                        onClick={handleConfirmBooking}
                      >
                        {actionLoading ? 'Processing Payment...' : `Pay $${totalPrice.toFixed(2)} & Confirm`}
                      </button>

                      <button
                        className="btn-ghost full"
                        disabled={actionLoading}
                        onClick={handleReleaseHold}
                      >
                        Cancel & Release Seats
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}
