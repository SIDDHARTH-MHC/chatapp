try {
  require('dotenv').config();
} catch {
  /* dotenv optional when env is injected by the host */
}
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const {
  pool,
  maintainDatabaseConnection,
  isDbReady
} = require('./config/database');
const { shouldAutoVerifyKyc, initialPointsForNewUser } = require('./config/e2e');

for (const dir of ['uploads/kyc', 'uploads/avatars']) {
  fs.mkdirSync(path.join(__dirname, dir), { recursive: true });
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const chatRoutes = require('./routes/chat');
const kycRoutes = require('./routes/kyc');
const adminRoutes = require('./routes/admin');

app.use('/api', (req, res, next) => {
  if (req.method === 'GET' && req.path === '/health') return next();
  if (!isDbReady()) {
    return res.status(503).json({
      success: false,
      message: 'Database is not connected yet. Check TiDB credentials on Render and retry.'
    });
  }
  next();
});

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/kyc', kycRoutes);
app.use('/api/admin', adminRoutes);

app.get('/api/health', async (req, res) => {
  if (!isDbReady()) {
    return res.status(503).json({ ok: false, db: 'connecting' });
  }
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, db: 'up' });
  } catch {
    res.status(503).json({ ok: false, db: 'down' });
  }
});

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public/index.html')));
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public/login.html')));
app.get('/register', (req, res) => res.sendFile(path.join(__dirname, 'public/register.html')));
app.get('/kyc', (req, res) => res.sendFile(path.join(__dirname, 'public/kyc.html')));
app.get('/dashboard', (req, res) => res.sendFile(path.join(__dirname, 'public/dashboard.html')));
app.get('/chat', (req, res) => res.sendFile(path.join(__dirname, 'public/chat.html')));
app.get('/profile', (req, res) => res.sendFile(path.join(__dirname, 'public/profile.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public/admin/index.html')));
app.get('/admin/*', (req, res) => res.sendFile(path.join(__dirname, 'public/admin/index.html')));

const onlineUsers = new Map();

function tokenFromSocketHandshake(socket) {
  if (socket.handshake.auth?.token) return socket.handshake.auth.token;
  const raw = socket.handshake.headers?.cookie;
  if (!raw) return null;
  const m = raw.match(/(?:^|;\s*)token=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

io.use(async (socket, next) => {
  try {
    const token = tokenFromSocketHandshake(socket);
    if (!token) return next(new Error('Unauthorized'));
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const [rows] = await pool.execute(
      'SELECT id, full_name, email, avatar, kyc_status, points FROM users WHERE id=? AND is_active=TRUE',
      [decoded.userId]
    );
    if (!rows.length) return next(new Error('User not found'));
    let user = rows[0];
    if (user.kyc_status !== 'verified' && shouldAutoVerifyKyc(user.email)) {
      const pts = initialPointsForNewUser();
      await pool.execute(
        "UPDATE users SET kyc_status='verified', points=GREATEST(points, ?) WHERE id=?",
        [pts, user.id]
      );
      user = { ...user, kyc_status: 'verified', points: Math.max(user.points, pts) };
    }
    socket.user = user;
    next();
  } catch (e) {
    next(new Error('Unauthorized'));
  }
});

io.on('connection', async (socket) => {
  const userId = socket.user.id;
  onlineUsers.set(userId, socket.id);
  await pool.execute('UPDATE users SET is_online=TRUE, last_seen=NOW() WHERE id=?', [userId]);
  io.emit('user_online', { userId });

  socket.on('join_conversation', (convUuid) => {
    socket.join(`conv_${convUuid}`);
  });

  socket.on('send_message', async (data) => {
    try {
      const { conversation_uuid, content } = data;
      if (!content?.trim()) return;
      const [conv] = await pool.execute(
        'SELECT * FROM conversations WHERE uuid=? AND (user1_id=? OR user2_id=?) AND is_active=TRUE',
        [conversation_uuid, userId, userId]
      );
      if (!conv.length) return;
      const conversation = conv[0];
      const receiverId = conversation.user1_id === userId ? conversation.user2_id : conversation.user1_id;
      const wordCount = content.trim().split(/\s+/).filter(w => w.length > 0).length;
      const costPerWord = parseInt(process.env.POINTS_COST_PER_WORD) || 2;
      const rewardPerWord = parseInt(process.env.POINTS_REWARD_PER_WORD) || 1;
      const pointsCost = wordCount * costPerWord;
      const pointsReward = wordCount * rewardPerWord;

      const [senderRows] = await pool.execute('SELECT points FROM users WHERE id=?', [userId]);
      if (senderRows[0].points < pointsCost) {
        socket.emit('error', { message: `Insufficient points. Need ${pointsCost} points to send this message (${wordCount} words × ${costPerWord} pts).` });
        return;
      }

      await pool.execute('UPDATE users SET points=points-? WHERE id=?', [pointsCost, userId]);
      await pool.execute('UPDATE users SET points=points+? WHERE id=?', [pointsReward, receiverId]);

      const [msgResult] = await pool.execute(
        'INSERT INTO messages (conversation_id, sender_id, content, word_count, points_deducted, points_rewarded) VALUES (?,?,?,?,?,?)',
        [conversation.id, userId, content.trim(), wordCount, pointsCost, pointsReward]
      );

      await pool.execute(
        'INSERT INTO point_transactions (user_id, amount, type, reason, reference_id, balance_after) SELECT ?, ?, "debit", "Message sent", ?, points FROM users WHERE id=?',
        [userId, pointsCost, msgResult.insertId, userId]
      );
      await pool.execute(
        'INSERT INTO point_transactions (user_id, amount, type, reason, reference_id, balance_after) SELECT ?, ?, "credit", "Message received", ?, points FROM users WHERE id=?',
        [receiverId, pointsReward, msgResult.insertId, receiverId]
      );

      const [senderUpdated] = await pool.execute('SELECT points FROM users WHERE id=?', [userId]);
      const [receiverUpdated] = await pool.execute('SELECT points FROM users WHERE id=?', [receiverId]);

      const messagePayload = {
        id: msgResult.insertId,
        conversation_uuid,
        content: content.trim(),
        word_count: wordCount,
        points_deducted: pointsCost,
        points_rewarded: pointsReward,
        sender_id: userId,
        sender_name: socket.user.full_name,
        sender_avatar: socket.user.avatar,
        created_at: new Date().toISOString()
      };

      io.to(`conv_${conversation_uuid}`).emit('new_message', messagePayload);
      socket.emit('points_updated', { points: senderUpdated[0].points });
      const receiverSocket = onlineUsers.get(receiverId);
      if (receiverSocket) {
        io.to(receiverSocket).emit('points_updated', { points: receiverUpdated[0].points });
        io.to(receiverSocket).emit('new_notification', { type: 'message', message: `New message from ${socket.user.full_name}` });
      }
    } catch (err) {
      console.error('send_message error:', err);
      socket.emit('error', { message: 'Failed to send message' });
    }
  });

  socket.on('typing', (data) => {
    socket.to(`conv_${data.conversation_uuid}`).emit('typing', { userId, name: socket.user.full_name });
  });

  socket.on('stop_typing', (data) => {
    socket.to(`conv_${data.conversation_uuid}`).emit('stop_typing', { userId });
  });

  socket.on('chat_request_response', async (data) => {
    const receiverSocket = onlineUsers.get(data.senderId);
    if (receiverSocket) {
      io.to(receiverSocket).emit('chat_request_update', data);
    }
  });

  socket.on('disconnect', async () => {
    onlineUsers.delete(userId);
    await pool.execute('UPDATE users SET is_online=FALSE, last_seen=NOW() WHERE id=?', [userId]);
    io.emit('user_offline', { userId });
  });
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, '0.0.0.0', () => {
  console.log(`ChatApp server running on port ${PORT}`);
});

maintainDatabaseConnection().catch((err) => {
  console.error('Database setup stopped:', err.message);
});
