const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { pool } = require('../config/database');
const { authMiddleware, kycRequired } = require('../middleware/auth');

function countWords(text) {
  return text.trim().split(/\s+/).filter(w => w.length > 0).length;
}

router.post('/request', authMiddleware, kycRequired, async (req, res) => {
  try {
    const { receiver_uuid } = req.body;
    const [receiver] = await pool.execute(
      'SELECT id FROM users WHERE uuid=? AND kyc_status="verified" AND is_active=TRUE',
      [receiver_uuid]
    );
    if (!receiver.length) return res.status(404).json({ success: false, message: 'User not found' });
    if (receiver[0].id === req.user.id) return res.status(400).json({ success: false, message: 'Cannot chat with yourself' });
    const [existing] = await pool.execute(
      'SELECT id, status FROM chat_requests WHERE (sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?)',
      [req.user.id, receiver[0].id, receiver[0].id, req.user.id]
    );
    if (existing.length) {
      return res.status(409).json({ success: false, message: 'Chat request already exists', status: existing[0].status });
    }
    await pool.execute(
      'INSERT INTO chat_requests (sender_id, receiver_id) VALUES (?,?)',
      [req.user.id, receiver[0].id]
    );
    return res.json({ success: true, message: 'Chat request sent' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.post('/request/:id/respond', authMiddleware, kycRequired, async (req, res) => {
  try {
    const { action } = req.body;
    if (!['accept', 'reject'].includes(action)) return res.status(400).json({ success: false, message: 'Invalid action' });
    const [reqRows] = await pool.execute(
      'SELECT * FROM chat_requests WHERE id=? AND receiver_id=? AND status="pending"',
      [req.params.id, req.user.id]
    );
    if (!reqRows.length) return res.status(404).json({ success: false, message: 'Request not found' });
    const chatReq = reqRows[0];
    const status = action === 'accept' ? 'accepted' : 'rejected';
    await pool.execute('UPDATE chat_requests SET status=? WHERE id=?', [status, chatReq.id]);
    if (action === 'accept') {
      const [existConv] = await pool.execute(
        'SELECT id, uuid FROM conversations WHERE (user1_id=? AND user2_id=?) OR (user1_id=? AND user2_id=?)',
        [chatReq.sender_id, chatReq.receiver_id, chatReq.receiver_id, chatReq.sender_id]
      );
      if (!existConv.length) {
        const convUuid = uuidv4();
        await pool.execute(
          'INSERT INTO conversations (uuid, user1_id, user2_id) VALUES (?,?,?)',
          [convUuid, chatReq.sender_id, chatReq.receiver_id]
        );
        return res.json({ success: true, message: 'Chat request accepted', conversationUuid: convUuid });
      }
      return res.json({ success: true, message: 'Chat request accepted', conversationUuid: existConv[0].uuid });
    }
    return res.json({ success: true, message: 'Chat request rejected' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.get('/requests/incoming', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT cr.id, cr.status, cr.created_at, u.uuid as sender_uuid, u.full_name as sender_name, u.avatar as sender_avatar
       FROM chat_requests cr JOIN users u ON cr.sender_id=u.id
       WHERE cr.receiver_id=? AND cr.status='pending' ORDER BY cr.created_at DESC`,
      [req.user.id]
    );
    return res.json({ success: true, requests: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.get('/conversations', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT c.id, c.uuid, c.created_at,
        CASE WHEN c.user1_id=? THEN u2.uuid ELSE u1.uuid END as other_uuid,
        CASE WHEN c.user1_id=? THEN u2.full_name ELSE u1.full_name END as other_name,
        CASE WHEN c.user1_id=? THEN u2.avatar ELSE u1.avatar END as other_avatar,
        CASE WHEN c.user1_id=? THEN u2.is_online ELSE u1.is_online END as other_online,
        (SELECT content FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) as last_message,
        (SELECT created_at FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) as last_message_time,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id AND m.sender_id!=? AND m.is_read=FALSE) as unread_count
       FROM conversations c
       JOIN users u1 ON c.user1_id=u1.id
       JOIN users u2 ON c.user2_id=u2.id
       WHERE (c.user1_id=? OR c.user2_id=?) AND c.is_active=TRUE
       ORDER BY last_message_time DESC`,
      [req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id]
    );
    return res.json({ success: true, conversations: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.get('/conversations/:uuid/messages', authMiddleware, async (req, res) => {
  try {
    const [conv] = await pool.execute(
      'SELECT * FROM conversations WHERE uuid=? AND (user1_id=? OR user2_id=?)',
      [req.params.uuid, req.user.id, req.user.id]
    );
    if (!conv.length) return res.status(404).json({ success: false, message: 'Conversation not found' });
    const [messages] = await pool.execute(
      `SELECT m.id, m.content, m.word_count, m.points_deducted, m.points_rewarded, m.is_read, m.created_at,
              u.uuid as sender_uuid, u.full_name as sender_name, u.avatar as sender_avatar,
              (m.sender_id = ?) as is_mine
       FROM messages m JOIN users u ON m.sender_id=u.id
       WHERE m.conversation_id=? ORDER BY m.created_at ASC LIMIT 100`,
      [req.user.id, conv[0].id]
    );
    await pool.execute(
      'UPDATE messages SET is_read=TRUE WHERE conversation_id=? AND sender_id!=? AND is_read=FALSE',
      [conv[0].id, req.user.id]
    );
    const otherId = conv[0].user1_id === req.user.id ? conv[0].user2_id : conv[0].user1_id;
    const [otherUser] = await pool.execute(
      'SELECT uuid, full_name, avatar, is_online, last_seen FROM users WHERE id=?', [otherId]
    );
    return res.json({ success: true, messages, conversation: conv[0], otherUser: otherUser[0] });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
