import pool from '../config/db.js';

export async function authenticateUser(req, res, next) {
  try {
    const email = (req.headers['x-user-email'] || '').trim().toLowerCase();
    const name = (req.headers['x-user-name'] || email.split('@')[0] || 'Guest').trim();

    if (!email || !email.includes('@')) {
      return res.status(401).json({ error: 'Valid x-user-email header is required.' });
    }

    const [rows] = await pool.query('SELECT id, email, name FROM users WHERE email = ?', [email]);
    if (rows.length > 0) {
      req.user = rows[0];
      return next();
    }

    const [result] = await pool.query(
      'INSERT INTO users (email, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)',
      [email, name]
    );
    req.user = { id: result.insertId, email, name };
    next();
  } catch (err) {
    next(err);
  }
}
