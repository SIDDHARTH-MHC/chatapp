const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const { pool } = require('../config/database');
const { authMiddleware, kycRequired } = require('../middleware/auth');

const avatarStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '../uploads/avatars')),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${req.user.uuid}_avatar_${Date.now()}${ext}`);
  }
});
const avatarUpload = multer({
  storage: avatarStorage,
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp'];
    if (allowed.includes(path.extname(file.originalname).toLowerCase())) cb(null, true);
    else cb(new Error('Only image files allowed'));
  },
  limits: { fileSize: 2 * 1024 * 1024 }
});

router.get('/discover', authMiddleware, kycRequired, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = 12;
    const offset = (page - 1) * limit;
    const gender = req.query.gender || null;
    let query = `SELECT id, uuid, full_name, gender, city, state, bio, avatar, last_seen, is_online
                 FROM users
                 WHERE kyc_status = 'verified' AND is_active = TRUE AND id != ? AND role = 'user'`;
    const params = [req.user.id];
    if (gender) { query += ` AND gender = ?`; params.push(gender); }
    query += ` ORDER BY RAND() LIMIT ? OFFSET ?`;
    params.push(limit, offset);
    const [users] = await pool.execute(query, params);
    const [countRow] = await pool.execute(
      `SELECT COUNT(*) as total FROM users WHERE kyc_status='verified' AND is_active=TRUE AND id!=? AND role='user'${gender ? ' AND gender=?' : ''}`,
      gender ? [req.user.id, gender] : [req.user.id]
    );
    return res.json({ success: true, users, total: countRow[0].total, page, limit });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.get('/profile/:uuid', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, uuid, full_name, gender, city, state, bio, avatar, last_seen, is_online, created_at
       FROM users WHERE uuid = ? AND kyc_status = 'verified' AND is_active = TRUE`,
      [req.params.uuid]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'User not found' });
    const user = rows[0];
    const [reqRow] = await pool.execute(
      `SELECT status FROM chat_requests WHERE (sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?)`,
      [req.user.id, user.id, user.id, req.user.id]
    );
    user.chatRequest = reqRow[0] || null;
    return res.json({ success: true, user });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.get('/me', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, uuid, full_name, email, phone, gender, date_of_birth, city, state, bio, avatar, points, kyc_status, is_online, last_seen, created_at FROM users WHERE id=?',
      [req.user.id]
    );
    return res.json({ success: true, user: rows[0] });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.put('/profile', authMiddleware, async (req, res) => {
  try {
    const { full_name, bio, city, state } = req.body;
    await pool.execute(
      'UPDATE users SET full_name=?, bio=?, city=?, state=? WHERE id=?',
      [full_name, bio || null, city || null, state || null, req.user.id]
    );
    return res.json({ success: true, message: 'Profile updated' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.post('/avatar', authMiddleware, avatarUpload.single('avatar'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: 'No file uploaded' });
    await pool.execute('UPDATE users SET avatar=? WHERE id=?', [req.file.filename, req.user.id]);
    return res.json({ success: true, avatar: req.file.filename });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.get('/points/history', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM point_transactions WHERE user_id=? ORDER BY created_at DESC LIMIT 50',
      [req.user.id]
    );
    const [user] = await pool.execute('SELECT points FROM users WHERE id=?', [req.user.id]);
    return res.json({ success: true, transactions: rows, balance: user[0].points });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
