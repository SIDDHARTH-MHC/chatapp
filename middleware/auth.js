const jwt = require('jsonwebtoken');
const { pool } = require('../config/database');

const authMiddleware = async (req, res, next) => {
  try {
    const token = req.cookies?.token || req.headers?.authorization?.split(' ')[1];
    if (!token) {
      if (req.xhr || req.headers.accept?.includes('application/json')) {
        return res.status(401).json({ success: false, message: 'Authentication required' });
      }
      return res.redirect('/login');
    }
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const [rows] = await pool.execute(
      'SELECT id, uuid, full_name, email, phone, role, kyc_status, points, is_active, avatar FROM users WHERE id = ? AND is_active = TRUE',
      [decoded.userId]
    );
    if (!rows.length) {
      res.clearCookie('token');
      return res.redirect('/login');
    }
    req.user = rows[0];
    next();
  } catch (err) {
    res.clearCookie('token');
    if (req.xhr || req.headers.accept?.includes('application/json')) {
      return res.status(401).json({ success: false, message: 'Invalid or expired token' });
    }
    return res.redirect('/login');
  }
};

const kycRequired = (req, res, next) => {
  if (req.user.kyc_status !== 'verified') {
    if (req.xhr || req.headers.accept?.includes('application/json')) {
      return res.status(403).json({ success: false, message: 'KYC verification required', kycStatus: req.user.kyc_status });
    }
    return res.redirect('/kyc');
  }
  next();
};

module.exports = { authMiddleware, kycRequired };
