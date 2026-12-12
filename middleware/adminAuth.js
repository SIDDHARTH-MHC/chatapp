const jwt = require('jsonwebtoken');
const { pool } = require('../config/database');

const adminAuth = async (req, res, next) => {
  try {
    const token = req.cookies?.token || req.headers?.authorization?.split(' ')[1];
    if (!token) return res.redirect('/login');
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const [rows] = await pool.execute(
      'SELECT id, uuid, full_name, email, role FROM users WHERE id = ? AND role = "admin" AND is_active = TRUE',
      [decoded.userId]
    );
    if (!rows.length) return res.status(403).redirect('/dashboard');
    req.user = rows[0];
    next();
  } catch (err) {
    res.clearCookie('token');
    return res.redirect('/login');
  }
};

module.exports = adminAuth;
