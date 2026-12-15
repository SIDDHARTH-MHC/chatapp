const jwt = require('jsonwebtoken');
const { pool } = require('../config/database');
const { shouldAutoVerifyKyc } = require('../config/e2e');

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
    const user = rows[0];
    if (user.kyc_status !== 'verified' && shouldAutoVerifyKyc(user.email)) {
      const pts = parseInt(process.env.INITIAL_POINTS, 10) || 200;
      await pool.execute(
        "UPDATE users SET kyc_status='verified', points=GREATEST(points, ?) WHERE id=?",
        [pts, user.id]
      );
      user.kyc_status = 'verified';
      user.points = Math.max(user.points, pts);
    }
    req.user = user;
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
  if (req.user.kyc_status !== 'verified' && !shouldAutoVerifyKyc(req.user.email)) {
    if (req.xhr || req.headers.accept?.includes('application/json')) {
      return res.status(403).json({ success: false, message: 'KYC verification required', kycStatus: req.user.kyc_status });
    }
    return res.redirect('/kyc');
  }
  next();
};

module.exports = { authMiddleware, kycRequired };
