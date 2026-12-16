let socket = null;
let currentUser = null;
let currentConvUuid = null;
let typingTimer = null;

async function init() {
  const res = await fetch('/api/auth/me');
  const data = await res.json();
  if (!data.loggedIn) { window.location.href = '/login'; return; }
  if (data.user.kyc_status !== 'verified') { window.location.href = '/kyc'; return; }
  currentUser = data.user;
  document.getElementById('sidebar-points').textContent = '⚡ ' + data.user.points + ' pts';
  document.getElementById('chat-points').textContent = '⚡ ' + data.user.points + ' pts';
  await initSocket();
  loadConversations();
  const params = new URLSearchParams(window.location.search);
  if (params.get('conv')) {
    setTimeout(() => openConversation(params.get('conv')), 500);
  }
}

const RENDER_SOCKET_ORIGIN = 'https://chatconnect-32d2.onrender.com';

function needsCrossOriginSocket() {
  return location.hostname.includes('vercel.app');
}

async function initSocket() {
  const opts = {};
  let url;
  if (needsCrossOriginSocket()) {
    const res = await fetch('/api/auth/socket-token', { credentials: 'same-origin' });
    if (!res.ok) {
      showToast('Chat connection failed — try signing in again', 'error');
      return;
    }
    const data = await res.json();
    if (!data.token) {
      showToast('Chat connection failed', 'error');
      return;
    }
    url = RENDER_SOCKET_ORIGIN;
    opts.auth = { token: data.token };
  } else {
    opts.withCredentials = true;
  }
  socket = io(url, opts);
  socket.on('connect', () => console.log('Socket connected'));
  socket.on('connect_error', (err) => {
    console.error('Socket connect_error', err.message);
    showToast('Chat realtime unavailable', 'warning');
  });
  socket.on('new_message', onNewMessage);
  socket.on('typing', data => {
    if (data.userId !== currentUser.id) {
      document.getElementById('typing-indicator').style.display = 'block';
      document.getElementById('typing-indicator').textContent = `✏️ ${data.name} is typing...`;
    }
  });
  socket.on('stop_typing', () => {
    document.getElementById('typing-indicator').style.display = 'none';
  });
  socket.on('points_updated', data => {
    currentUser.points = data.points;
    document.getElementById('sidebar-points').textContent = '⚡ ' + data.points + ' pts';
    document.getElementById('chat-points').textContent = '⚡ ' + data.points + ' pts';
  });
  socket.on('user_online', data => updateUserOnlineStatus(data.userId, true));
  socket.on('user_offline', data => updateUserOnlineStatus(data.userId, false));
  socket.on('error', data => showToast(data.message, 'error'));
  socket.on('new_notification', data => showToast(data.message, 'info'));
}

function updateUserOnlineStatus(userId, isOnline) {
  if (currentConvUuid) {
    const dot = document.getElementById('chat-online-dot');
    const status = document.getElementById('chat-status');
    dot.style.display = isOnline ? 'block' : 'none';
    if (!isOnline) status.textContent = 'Last seen recently';
  }
}

async function loadConversations() {
  try {
    const res = await fetch('/api/chat/conversations');
    const data = await res.json();
    const list = document.getElementById('conversation-list');
    if (!data.conversations?.length) {
      list.innerHTML = '<div class="empty-state" style="padding:30px 16px"><div class="empty-state-icon">💬</div><div class="empty-state-title" style="font-size:15px">No chats yet</div><p style="font-size:13px"><a href="/dashboard">Discover people</a> and send chat requests</p></div>';
      return;
    }
    let totalUnread = 0;
    list.innerHTML = data.conversations.map(c => {
      totalUnread += c.unread_count || 0;
      return `<div class="chat-item ${c.uuid === currentConvUuid ? 'active' : ''}" onclick="openConversation('${c.uuid}')" id="conv-item-${c.uuid}">
        <div class="avatar-wrap">
          <div class="avatar">${c.other_avatar ? `<img src="/uploads/avatars/${c.other_avatar}" style="width:100%;height:100%;border-radius:50%;object-fit:cover">` : c.other_name.charAt(0).toUpperCase()}</div>
          ${c.other_online ? '<div class="online-dot"></div>' : ''}
        </div>
        <div class="chat-item-info">
          <div class="chat-item-name">
            <span>${escHtml(c.other_name)}</span>
            <span style="font-size:11px;color:var(--text-muted)">${formatTime(c.last_message_time)}</span>
          </div>
          <div class="chat-item-preview" style="display:flex;justify-content:space-between">
            <span>${escHtml(c.last_message||'No messages yet')}</span>
            ${c.unread_count > 0 ? `<span style="background:var(--primary);color:#fff;font-size:10px;font-weight:700;border-radius:10px;padding:1px 7px;flex-shrink:0">${c.unread_count}</span>` : ''}
          </div>
        </div>
      </div>`;
    }).join('');
    const badge = document.getElementById('unread-badge');
    if (badge) { badge.textContent = totalUnread; badge.style.display = totalUnread ? 'inline' : 'none'; }
  } catch (err) {
    console.error(err);
  }
}

async function openConversation(convUuid) {
  currentConvUuid = convUuid;
  document.querySelectorAll('.chat-item').forEach(el => el.classList.remove('active'));
  const item = document.getElementById(`conv-item-${convUuid}`);
  if (item) item.classList.add('active');
  document.getElementById('chat-placeholder').style.display = 'none';
  const activeChat = document.getElementById('active-chat');
  activeChat.style.display = 'flex';
  activeChat.style.flexDirection = 'column';
  document.getElementById('messages-container').innerHTML = '<div style="text-align:center;padding:40px"><div class="spinner"></div></div>';
  if (socket) {
    socket.emit('join_conversation', convUuid);
  }
  try {
    const res = await fetch(`/api/chat/conversations/${convUuid}/messages`);
    const data = await res.json();
    if (!res.ok) { showToast(data.message, 'error'); return; }
    renderChatHeader(data.otherUser);
    renderMessages(data.messages);
    loadConversations();
  } catch (err) {
    showToast('Failed to load messages', 'error');
  }
}

function renderChatHeader(user) {
  document.getElementById('chat-name').textContent = user.full_name;
  document.getElementById('chat-status').textContent = user.is_online ? '● Online' : `Last seen ${formatTime(user.last_seen)}`;
  const av = document.getElementById('chat-avatar');
  if (user.avatar) {
    av.innerHTML = `<img src="/uploads/avatars/${user.avatar}" style="width:100%;height:100%;border-radius:50%;object-fit:cover">`;
  } else {
    av.textContent = user.full_name.charAt(0).toUpperCase();
  }
  const dot = document.getElementById('chat-online-dot');
  dot.style.display = user.is_online ? 'block' : 'none';
}

function renderMessages(messages) {
  const container = document.getElementById('messages-container');
  if (!messages.length) {
    container.innerHTML = '<div class="empty-state"><div class="empty-state-icon">👋</div><div class="empty-state-title">Say hello!</div><p style="font-size:13px">Start the conversation — costs 2 points per word you send</p></div>';
    return;
  }
  container.innerHTML = messages.map(m => renderMessage(m)).join('');
  container.scrollTop = container.scrollHeight;
}

function renderMessage(m) {
  const isMine = m.is_mine || m.sender_id === currentUser?.id;
  const time = formatTime(m.created_at);
  const pts = isMine
    ? `<span class="msg-points">-${m.points_deducted} pts</span>`
    : `<span class="msg-points">+${m.points_rewarded} pts</span>`;
  return `<div class="msg ${isMine ? 'mine' : 'theirs'}">
    ${!isMine ? `<div class="avatar avatar-sm">${m.sender_avatar ? `<img src="/uploads/avatars/${m.sender_avatar}" style="width:100%;height:100%;border-radius:50%;object-fit:cover">` : m.sender_name.charAt(0)}</div>` : ''}
    <div>
      <div class="msg-bubble">${escHtml(m.content)}</div>
      <div class="msg-meta">${pts} · ${time}</div>
    </div>
  </div>`;
}

function onNewMessage(msg) {
  if (msg.conversation_uuid === currentConvUuid) {
    const container = document.getElementById('messages-container');
    const emptyState = container.querySelector('.empty-state');
    if (emptyState) container.innerHTML = '';
    container.insertAdjacentHTML('beforeend', renderMessage({
      ...msg,
      is_mine: msg.sender_id === currentUser?.id
    }));
    container.scrollTop = container.scrollHeight;
    document.getElementById('typing-indicator').style.display = 'none';
  }
  loadConversations();
}

async function sendMessage() {
  const input = document.getElementById('msg-input');
  const content = input.value.trim();
  if (!content || !currentConvUuid || !socket) return;
  const wordCount = content.split(/\s+/).filter(w => w.length > 0).length;
  const cost = wordCount * 2;
  if (currentUser.points < cost) {
    showToast(`Insufficient points! Need ${cost} pts (${wordCount} words × 2 pts)`, 'error');
    return;
  }
  input.value = '';
  input.style.height = 'auto';
  document.getElementById('send-cost-preview').style.display = 'none';
  socket.emit('send_message', { conversation_uuid: currentConvUuid, content });
}

function handleKey(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
  if (socket && currentConvUuid) {
    socket.emit('typing', { conversation_uuid: currentConvUuid });
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => socket.emit('stop_typing', { conversation_uuid: currentConvUuid }), 1500);
  }
}

function updateCostPreview() {
  const input = document.getElementById('msg-input');
  const content = input.value.trim();
  const preview = document.getElementById('send-cost-preview');
  if (!content) { preview.style.display = 'none'; return; }
  const words = content.split(/\s+/).filter(w => w.length > 0).length;
  const cost = words * 2;
  preview.style.display = 'block';
  preview.textContent = `${words} word${words!==1?'s':''} → will cost ${cost} pts (you have ${currentUser?.points||0} pts)`;
  preview.style.color = (currentUser?.points||0) >= cost ? 'var(--success)' : 'var(--danger)';
}

function backToList() {
  document.getElementById('active-chat').style.display = 'none';
  document.getElementById('chat-placeholder').style.display = 'flex';
  currentConvUuid = null;
}

init();
