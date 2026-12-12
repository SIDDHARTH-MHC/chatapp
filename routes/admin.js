const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { pool } = require('../config/database');
const adminAuth = require('../middleware/adminAuth');

router.get('/stats', adminAuth, async (req, res) => {
  try {
    const [[total]] = await pool.execute('SELECT COUNT(*) as c FROM users WHERE role="user"');
    const [[verified]] = await pool.execute('SELECT COUNT(*) as c FROM users WHERE kyc_status="verified" AND role="user"');
    const [[pending]] = await pool.execute('SELECT COUNT(*) as c FROM users WHERE kyc_status="submitted"');
    const [[online]] = await pool.execute('SELECT COUNT(*) as c FROM users WHERE is_online=TRUE AND role="user"');
    const [[msgs]] = await pool.execute('SELECT COUNT(*) as c FROM messages');
    const [[today]] = await pool.execute('SELECT COUNT(*) as c FROM messages WHERE DATE(created_at)=CURDATE()');
    const [[convs]] = await pool.execute('SELECT COUNT(*) as c FROM conversations');
    const [[points]] = await pool.execute('SELECT SUM(points) as total FROM users WHERE role="user"');
    return res.json({
      success: true,
      stats: {
        total_users: total.c, verified_users: verified.c,
        pending_kyc: pending.c, online_users: online.c,
        total_messages: msgs.c, messages_today: today.c,
        total_conversations: convs.c, total_points: points.total || 0
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.get('/users', adminAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = 20;
    const offset = (page - 1) * limit;
    const search = req.query.search || '';
    const status = req.query.kyc_status || '';
    let query = `SELECT id, uuid, full_name, email, phone, gender, city, state, points, kyc_status, is_active, is_online, last_seen, created_at FROM users WHERE role='user'`;
    const params = [];
    if (search) { query += ` AND (full_name LIKE ? OR email LIKE ? OR phone LIKE ?)`; params.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    if (status) { query += ` AND kyc_status=?`; params.push(status); }
    query += ` ORDER BY created_at DESC LIMIT ? OFFSET ?`;
    params.push(limit, offset);
    const [users] = await pool.execute(query, params);
    let countQuery = `SELECT COUNT(*) as total FROM users WHERE role='user'`;
    const countParams = [];
    if (search) { countQuery += ` AND (full_name LIKE ? OR email LIKE ? OR phone LIKE ?)`; countParams.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    if (status) { countQuery += ` AND kyc_status=?`; countParams.push(status); }
    const [[count]] = await pool.execute(countQuery, countParams);
    return res.json({ success: true, users, total: count.total, page, limit });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.get('/kyc/pending', adminAuth, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT k.id, k.aadhaar_number, k.aadhaar_front, k.aadhaar_back, k.selfie, k.submitted_at, k.status,
              u.id as user_id, u.uuid as user_uuid, u.full_name, u.email, u.phone, u.gender, u.city, u.date_of_birth
       FROM kyc_documents k JOIN users u ON k.user_id=u.id
       WHERE k.status='submitted' ORDER BY k.submitted_at ASC`
    );
    return res.json({ success: true, kyc: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.post('/kyc/:id/verify', adminAuth, async (req, res) => {
  try {
    const { action, rejection_reason } = req.body;
    if (!['approve', 'reject'].includes(action)) return res.status(400).json({ success: false, message: 'Invalid action' });
    const [rows] = await pool.execute('SELECT * FROM kyc_documents WHERE id=?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, message: 'KYC not found' });
    const kyc = rows[0];
    const status = action === 'approve' ? 'verified' : 'rejected';
    await pool.execute(
      'UPDATE kyc_documents SET status=?, reviewed_at=NOW(), reviewed_by=?, rejection_reason=? WHERE id=?',
      [status, req.user.id, rejection_reason || null, kyc.id]
    );
    await pool.execute(
      'UPDATE users SET kyc_status=?, kyc_rejection_reason=? WHERE id=?',
      [status, rejection_reason || null, kyc.user_id]
    );
    if (action === 'approve') {
      const initialPoints = parseInt(process.env.INITIAL_POINTS) || 200;
      await pool.execute('UPDATE users SET points=points+? WHERE id=?', [initialPoints, kyc.user_id]);
      await pool.execute(
        'INSERT INTO point_transactions (user_id, amount, type, reason, balance_after) SELECT ?, ?, "credit", "KYC Verification Bonus", points FROM users WHERE id=?',
        [kyc.user_id, initialPoints, kyc.user_id]
      );
    }
    return res.json({ success: true, message: `KYC ${action === 'approve' ? 'approved' : 'rejected'} successfully` });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.post('/users/:id/toggle', adminAuth, async (req, res) => {
  try {
    const [rows] = await pool.execute('SELECT id, is_active FROM users WHERE id=? AND role="user"', [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, message: 'User not found' });
    const newStatus = !rows[0].is_active;
    await pool.execute('UPDATE users SET is_active=? WHERE id=?', [newStatus, req.params.id]);
    return res.json({ success: true, message: `User ${newStatus ? 'activated' : 'deactivated'}`, is_active: newStatus });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.post('/users/:id/points', adminAuth, async (req, res) => {
  try {
    const { amount, reason, type } = req.body;
    const pts = parseInt(amount);
    if (isNaN(pts) || pts <= 0) return res.status(400).json({ success: false, message: 'Invalid amount' });
    const [rows] = await pool.execute('SELECT id, points FROM users WHERE id=? AND role="user"', [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, message: 'User not found' });
    const delta = type === 'debit' ? -pts : pts;
    await pool.execute('UPDATE users SET points=points+? WHERE id=?', [delta, req.params.id]);
    await pool.execute(
      'INSERT INTO point_transactions (user_id, amount, type, reason, balance_after) SELECT ?, ?, ?, ?, points FROM users WHERE id=?',
      [req.params.id, pts, type, reason || 'Admin adjustment', req.params.id]
    );
    return res.json({ success: true, message: 'Points updated' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.get('/messages', adminAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = 50;
    const offset = (page - 1) * limit;
    const [rows] = await pool.execute(
      `SELECT m.id, m.content, m.word_count, m.points_deducted, m.created_at,
              u.full_name as sender_name, u.email as sender_email
       FROM messages m JOIN users u ON m.sender_id=u.id
       ORDER BY m.created_at DESC LIMIT ? OFFSET ?`,
      [limit, offset]
    );
    const [[count]] = await pool.execute('SELECT COUNT(*) as total FROM messages');
    return res.json({ success: true, messages: rows, total: count.total });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.get('/settings', adminAuth, async (req, res) => {
  try {
    const [rows] = await pool.execute('SELECT setting_key, setting_value FROM settings');
    const settings = {};
    rows.forEach(r => settings[r.setting_key] = r.setting_value);
    return res.json({ success: true, settings });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.post('/settings', adminAuth, async (req, res) => {
  try {
    const { settings } = req.body;
    for (const [key, value] of Object.entries(settings)) {
      await pool.execute(
        'INSERT INTO settings (setting_key, setting_value) VALUES (?,?) ON DUPLICATE KEY UPDATE setting_value=?',
        [key, value, value]
      );
    }
    return res.json({ success: true, message: 'Settings updated' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
