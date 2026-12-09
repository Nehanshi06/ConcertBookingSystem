USE concert_booking;

INSERT INTO users (id, email, name) VALUES
(1, 'alice@example.com', 'Alice Mercer'),
(2, 'bob@example.com', 'Bob Vance'),
(3, 'charlie@example.com', 'Charlie Day');

INSERT INTO concerts (id, title, artist, venue, event_date) VALUES
(1, 'Neon Horizon World Tour', 'THE MIDNIGHT ECHO', 'Madison Square Arena', '2026-12-20 20:00:00'),
(2, 'Symphony of Shadows', 'AETHERIA ORCHESTRA', 'Grand Philharmonic Hall', '2026-12-28 19:30:00');

INSERT INTO seats (concert_id, section, row_label, seat_number, price) VALUES
(1,'VIP','A',1,250.00),(1,'VIP','A',2,250.00),(1,'VIP','A',3,250.00),(1,'VIP','A',4,250.00),(1,'VIP','A',5,250.00),
(1,'VIP','A',6,250.00),(1,'VIP','A',7,250.00),(1,'VIP','A',8,250.00),(1,'VIP','A',9,250.00),(1,'VIP','A',10,250.00),
(1,'FLOOR','B',1,150.00),(1,'FLOOR','B',2,150.00),(1,'FLOOR','B',3,150.00),(1,'FLOOR','B',4,150.00),(1,'FLOOR','B',5,150.00),
(1,'FLOOR','B',6,150.00),(1,'FLOOR','B',7,150.00),(1,'FLOOR','B',8,150.00),(1,'FLOOR','B',9,150.00),(1,'FLOOR','B',10,150.00),
(1,'FLOOR','C',1,150.00),(1,'FLOOR','C',2,150.00),(1,'FLOOR','C',3,150.00),(1,'FLOOR','C',4,150.00),(1,'FLOOR','C',5,150.00),
(1,'FLOOR','C',6,150.00),(1,'FLOOR','C',7,150.00),(1,'FLOOR','C',8,150.00),(1,'FLOOR','C',9,150.00),(1,'FLOOR','C',10,150.00),
(1,'BALCONY','D',1,95.00),(1,'BALCONY','D',2,95.00),(1,'BALCONY','D',3,95.00),(1,'BALCONY','D',4,95.00),(1,'BALCONY','D',5,95.00),
(1,'BALCONY','D',6,95.00),(1,'BALCONY','D',7,95.00),(1,'BALCONY','D',8,95.00),(1,'BALCONY','D',9,95.00),(1,'BALCONY','D',10,95.00);

INSERT INTO seats (concert_id, section, row_label, seat_number, price) VALUES
(2,'VIP','A',1,300.00),(2,'VIP','A',2,300.00),(2,'VIP','A',3,300.00),(2,'VIP','A',4,300.00),(2,'VIP','A',5,300.00),
(2,'VIP','A',6,300.00),(2,'VIP','A',7,300.00),(2,'VIP','A',8,300.00),(2,'VIP','A',9,300.00),(2,'VIP','A',10,300.00),
(2,'STANDARD','B',1,120.00),(2,'STANDARD','B',2,120.00),(2,'STANDARD','B',3,120.00),(2,'STANDARD','B',4,120.00),(2,'STANDARD','B',5,120.00),
(2,'STANDARD','B',6,120.00),(2,'STANDARD','B',7,120.00),(2,'STANDARD','B',8,120.00),(2,'STANDARD','B',9,120.00),(2,'STANDARD','B',10,120.00);
