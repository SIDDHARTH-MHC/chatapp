const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const { pool } = require('../config/database');
const { authMiddleware } = require('../middleware/auth');

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '../uploads/kyc')),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${req.user.uuid}_${file.fieldname}_${Date.now()}${ext}`);
  }
});

const fileFilter = (req, file, cb) => {
  const allowed = ['.jpg', '.jpeg', '.png', '.pdf'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowed.includes(ext)) cb(null, true);
  else cb(new Error('Only JPG, PNG, PDF files allowed'));
};

const upload = multer({ storage, fileFilter, limits: { fileSize: 5 * 1024 * 1024 } });

router.post('/submit', authMiddleware, upload.fields([
  { name: 'aadhaar_front', maxCount: 1 },
  { name: 'aadhaar_back', maxCount: 1 },
  { name: 'selfie', maxCount: 1 }
]), async (req, res) => {
  try {
    const { aadhaar_number } = req.body;
    if (!aadhaar_number || !/^\d{12}$/.test(aadhaar_number)) {
      return res.status(400).json({ success: false, message: 'Valid 12-digit Aadhaar number required' });
    }
    if (!req.files?.aadhaar_front || !req.files?.aadhaar_back || !req.files?.selfie) {
      return res.status(400).json({ success: false, message: 'All documents (Aadhaar front, back, selfie) are required' });
    }
    const [existingKyc] = await pool.execute('SELECT id FROM kyc_documents WHERE user_id = ?', [req.user.id]);
    if (existingKyc.length) {
      await pool.execute(
        `UPDATE kyc_documents SET aadhaar_number=?, aadhaar_front=?, aadhaar_back=?, selfie=?, status='submitted', submitted_at=NOW(), reviewed_at=NULL, rejection_reason=NULL WHERE user_id=?`,
        [aadhaar_number, req.files.aadhaar_front[0].filename, req.files.aadhaar_back[0].filename, req.files.selfie[0].filename, req.user.id]
      );
    } else {
      await pool.execute(
        `INSERT INTO kyc_documents (user_id, aadhaar_number, aadhaar_front, aadhaar_back, selfie) VALUES (?,?,?,?,?)`,
        [req.user.id, aadhaar_number, req.files.aadhaar_front[0].filename, req.files.aadhaar_back[0].filename, req.files.selfie[0].filename]
      );
    }
    await pool.execute(`UPDATE users SET kyc_status='submitted' WHERE id=?`, [req.user.id]);
    return res.json({ success: true, message: 'KYC documents submitted successfully. Admin will verify within 24 hours.' });
  } catch (err) {
    console.error('KYC submit error:', err);
    return res.status(500).json({ success: false, message: 'Server error. Please try again.' });
  }
});

router.get('/status', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT status, submitted_at, reviewed_at, rejection_reason FROM kyc_documents WHERE user_id = ?',
      [req.user.id]
    );
    return res.json({
      success: true,
      kycStatus: req.user.kyc_status,
      document: rows[0] || null
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
