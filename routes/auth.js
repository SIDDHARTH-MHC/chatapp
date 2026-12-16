const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { pool } = require('../config/database');
const { shouldAutoVerifyKyc, initialPointsForNewUser } = require('../config/e2e');

router.post('/register', async (req, res) => {
  try {
    const { full_name, email, phone, password, gender, date_of_birth, city, state, bio } = req.body;
    if (!full_name || !email || !phone || !password || !gender || !date_of_birth) {
      return res.status(400).json({ success: false, message: 'All required fields must be filled' });
    }
    if (password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters' });
    }
    const [existing] = await pool.execute(
      'SELECT id FROM users WHERE email = ? OR phone = ?', [email, phone]
    );
    if (existing.length) {
      return res.status(409).json({ success: false, message: 'Email or phone already registered' });
    }
    const hash = await bcrypt.hash(password, 12);
    const uuid = uuidv4();
    const autoKyc = shouldAutoVerifyKyc(email);
    const points = autoKyc ? initialPointsForNewUser() : 0;
    const kycStatus = autoKyc ? 'verified' : 'pending';
    await pool.execute(
      `INSERT INTO users (uuid, full_name, email, phone, password_hash, gender, date_of_birth, city, state, bio, points, kyc_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [uuid, full_name, email, phone, hash, gender, date_of_birth, city || null, state || null, bio || null, points, kycStatus]
    );
    const message = autoKyc
      ? 'Registration successful. Test account verified for E2E.'
      : 'Registration successful. Please complete KYC to start chatting.';
    return res.json({ success: true, message });
  } catch (err) {
    console.error('Register error:', err);
    return res.status(500).json({ success: false, message: 'Server error. Please try again.' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email and password required' });
    }
    const [rows] = await pool.execute(
      'SELECT * FROM users WHERE (email = ? OR phone = ?) AND is_active = TRUE',
      [email, email]
    );
    if (!rows.length) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }
    const user = rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }
    const token = jwt.sign({ userId: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });
    if (user.kyc_status !== 'verified' && shouldAutoVerifyKyc(user.email)) {
      const pts = initialPointsForNewUser();
      await pool.execute(
        "UPDATE users SET kyc_status='verified', points=GREATEST(points, ?) WHERE id=?",
        [pts, user.id]
      );
      user.kyc_status = 'verified';
      user.points = Math.max(user.points, pts);
    }
    await pool.execute('UPDATE users SET is_online = TRUE, last_seen = NOW() WHERE id = ?', [user.id]);
    const redirect =
      user.role === 'admin' ? '/admin' : user.kyc_status === 'verified' ? '/dashboard' : '/kyc';
    return res.json({
      success: true,
      user: { id: user.id, uuid: user.uuid, full_name: user.full_name, role: user.role, kyc_status: user.kyc_status, points: user.points, avatar: user.avatar },
      redirect
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.post('/logout', async (req, res) => {
  try {
    const token = req.cookies?.token;
    if (token) {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      await pool.execute('UPDATE users SET is_online = FALSE, last_seen = NOW() WHERE id = ?', [decoded.userId]);
    }
  } catch (_) {}
  res.clearCookie('token');
  return res.json({ success: true });
});

/** Lets cross-origin frontends (e.g. Vercel) pass the session JWT into Socket.io auth. */
router.get('/socket-token', async (req, res) => {
  try {
    const token = req.cookies?.token;
    if (!token) return res.status(401).json({ success: false, message: 'Not authenticated' });
    jwt.verify(token, process.env.JWT_SECRET);
    return res.json({ success: true, token });
  } catch (_) {
    return res.status(401).json({ success: false, message: 'Invalid session' });
  }
});

router.get('/me', async (req, res) => {
  try {
    const token = req.cookies?.token;
    if (!token) return res.json({ loggedIn: false });
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const [rows] = await pool.execute(
      'SELECT id, uuid, full_name, email, phone, gender, city, state, bio, avatar, points, role, kyc_status FROM users WHERE id = ?',
      [decoded.userId]
    );
    if (!rows.length) return res.json({ loggedIn: false });
    let user = rows[0];
    if (user.kyc_status !== 'verified' && shouldAutoVerifyKyc(user.email)) {
      const pts = initialPointsForNewUser();
      await pool.execute(
        "UPDATE users SET kyc_status='verified', points=GREATEST(points, ?) WHERE id=?",
        [pts, user.id]
      );
      user = { ...user, kyc_status: 'verified', points: Math.max(user.points, pts) };
    }
    return res.json({ loggedIn: true, user });
  } catch (_) {
    return res.json({ loggedIn: false });
  }
});

module.exports = router;
