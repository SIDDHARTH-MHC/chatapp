let currentKycId = null;
let currentUserId = null;
let userPage = 1;
let msgPage = 1;

async function checkAdminAuth() {
  const res = await fetch('/api/auth/me');
  const data = await res.json();
  if (!data.loggedIn || data.user.role !== 'admin') {
    window.location.href = '/login';
  }
}

function showSection(name, el) {
  document.querySelectorAll('[id^="section-"]').forEach(s => s.style.display = 'none');
  document.querySelectorAll('.admin-nav-item').forEach(n => n.classList.remove('active'));
  document.getElementById('section-' + name).style.display = 'block';
  if (el) el.classList.add('active');
  if (name === 'dashboard') loadDashboard();
  if (name === 'users') loadUsers(1);
  if (name === 'kyc') loadKyc();
  if (name === 'messages') loadMessages(1);
  if (name === 'settings') loadSettings();
}

async function loadDashboard() {
  try {
    const res = await fetch('/api/admin/stats');
    const data = await res.json();
    const s = data.stats;
    document.getElementById('st-total').textContent = s.total_users;
    document.getElementById('st-verified').textContent = s.verified_users;
    document.getElementById('st-kyc').textContent = s.pending_kyc;
    document.getElementById('st-online').textContent = s.online_users;
    document.getElementById('st-msgs').textContent = s.total_messages;
    document.getElementById('st-today').textContent = s.messages_today;
    document.getElementById('st-convs').textContent = s.total_conversations;
    document.getElementById('st-pts').textContent = s.total_points;
    if (s.pending_kyc > 0) {
      document.getElementById('kyc-quick-section').style.display = 'block';
      loadKycQuick();
    }
  } catch (err) { console.error(err); }
}

async function loadKycQuick() {
  const res = await fetch('/api/admin/kyc/pending');
  const data = await res.json();
  const list = document.getElementById('kyc-quick-list');
  if (!data.kyc?.length) { list.innerHTML = '<p style="color:var(--text-muted);font-size:14px">No pending KYC</p>'; return; }
  list.innerHTML = data.kyc.slice(0, 3).map(k => `
    <div class="card" style="padding:14px;display:flex;align-items:center;gap:14px;margin-bottom:10px;flex-wrap:wrap">
      <div style="flex:1"><div style="font-weight:700">${escHtml(k.full_name)}</div><div style="font-size:13px;color:var(--text-muted)">${k.email} • ${k.phone}</div></div>
      <span class="badge badge-warning">⏳ Pending</span>
      <button onclick="openKycModal(${JSON.stringify(k).replace(/"/g,'&quot;')})" class="btn btn-primary btn-sm">Review</button>
    </div>
  `).join('');
}

async function loadUsers(page = 1) {
  userPage = page;
  const search = document.getElementById('user-search')?.value || '';
  const status = document.getElementById('user-kyc-filter')?.value || '';
  const tbody = document.getElementById('users-tbody');
  tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:30px"><div class="spinner"></div></td></tr>';
  try {
    const res = await fetch(`/api/admin/users?page=${page}&search=${encodeURIComponent(search)}&kyc_status=${status}`);
    const data = await res.json();
    if (!data.users?.length) {
      tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--text-muted)">No users found</td></tr>';
      return;
    }
    const kycColors = { verified:'success', submitted:'warning', rejected:'danger', pending:'muted' };
    tbody.innerHTML = data.users.map(u => `
      <tr>
        <td>
          <div style="display:flex;align-items:center;gap:10px">
            <div class="avatar avatar-sm">${u.avatar ? `<img src="/uploads/avatars/${u.avatar}" style="width:100%;border-radius:50%;object-fit:cover">` : u.full_name.charAt(0)}</div>
            <div>
              <div style="font-weight:600">${escHtml(u.full_name)}</div>
              <div style="font-size:11px;color:var(--text-muted)">${u.is_online ? '🟢 Online' : '⚫ Offline'}</div>
            </div>
          </div>
        </td>
        <td><div style="font-size:13px">${u.email}</div><div style="font-size:12px;color:var(--text-muted)">${u.phone}</div></td>
        <td style="font-size:13px;color:var(--text-muted)">${u.city||'—'}, ${u.state||'—'}</td>
        <td style="font-weight:700;color:var(--warning)">${u.points}</td>
        <td><span class="badge badge-${kycColors[u.kyc_status]}">${u.kyc_status}</span></td>
        <td><span class="badge badge-${u.is_active?'success':'danger'}">${u.is_active?'Active':'Banned'}</span></td>
        <td style="font-size:12px;color:var(--text-muted)">${formatTime(u.created_at)}</td>
        <td>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button onclick="openPointsModal(${u.id},'${escHtml(u.full_name)}')" class="btn btn-sm" style="background:rgba(108,99,255,0.15);color:var(--primary);font-size:11px">⚡ Points</button>
            <button onclick="toggleUser(${u.id},this)" class="btn btn-sm btn-${u.is_active?'danger':'success'}" style="font-size:11px">${u.is_active?'Ban':'Unban'}</button>
          </div>
        </td>
      </tr>
    `).join('');
    renderPagination('users-pagination', data.total, 20, page, loadUsers);
  } catch (err) { tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--danger)">Error loading users</td></tr>'; }
}

async function loadKyc() {
  const list = document.getElementById('kyc-list');
  list.innerHTML = '<div style="text-align:center;padding:40px"><div class="spinner" style="width:32px;height:32px"></div></div>';
  try {
    const res = await fetch('/api/admin/kyc/pending');
    const data = await res.json();
    if (!data.kyc?.length) {
      list.innerHTML = '<div class="empty-state"><div class="empty-state-icon">✅</div><div class="empty-state-title">No pending KYC</div><p>All KYC submissions have been reviewed</p></div>';
      return;
    }
    list.innerHTML = data.kyc.map(k => `
      <div class="card" style="margin-bottom:16px;padding:18px">
        <div style="display:flex;align-items:flex-start;gap:16px;flex-wrap:wrap">
          <div style="flex:1;min-width:200px">
            <div style="font-size:17px;font-weight:700">${escHtml(k.full_name)}</div>
            <div style="font-size:13px;color:var(--text-muted);margin-top:4px">${k.email} • ${k.phone} • ${k.gender}</div>
            <div style="font-size:13px;color:var(--text-muted)">DOB: ${k.date_of_birth} • ${k.city||'—'}</div>
            <div style="margin-top:8px">
              <div style="font-size:12px;color:var(--text-muted)">Aadhaar: ****-****-${k.aadhaar_number.slice(-4)}</div>
              <div style="font-size:12px;color:var(--text-muted)">Submitted: ${formatTime(k.submitted_at)}</div>
            </div>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <div>
              <div style="font-size:11px;color:var(--text-muted);margin-bottom:4px;text-transform:uppercase">Front</div>
              <img src="/uploads/kyc/${k.aadhaar_front}" class="img-thumb" onclick="viewImg('/uploads/kyc/${k.aadhaar_front}')">
            </div>
            <div>
              <div style="font-size:11px;color:var(--text-muted);margin-bottom:4px;text-transform:uppercase">Back</div>
              <img src="/uploads/kyc/${k.aadhaar_back}" class="img-thumb" onclick="viewImg('/uploads/kyc/${k.aadhaar_back}')">
            </div>
            <div>
              <div style="font-size:11px;color:var(--text-muted);margin-bottom:4px;text-transform:uppercase">Selfie</div>
              <img src="/uploads/kyc/${k.selfie}" class="img-thumb" onclick="viewImg('/uploads/kyc/${k.selfie}')">
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button onclick="quickApprove(${k.id})" class="btn btn-success btn-sm">✅ Approve</button>
            <button onclick="openKycModal(${JSON.stringify(k).replace(/"/g,'&quot;')})" class="btn btn-secondary btn-sm">👁 Review</button>
          </div>
        </div>
      </div>
    `).join('');
  } catch (err) { list.innerHTML = '<div class="alert alert-danger">Failed to load KYC submissions</div>'; }
}

async function quickApprove(id) {
  if (!confirm('Approve this KYC?')) return;
  const res = await fetch(`/api/admin/kyc/${id}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'approve' })
  });
  const data = await res.json();
  if (data.success) { showToast('KYC approved! User received 200 points.', 'success'); loadKyc(); loadDashboard(); }
  else showToast(data.message, 'error');
}

function openKycModal(kycData) {
  currentKycId = kycData.id;
  const k = typeof kycData === 'string' ? JSON.parse(kycData) : kycData;
  document.getElementById('kyc-modal-content').innerHTML = `
    <div style="margin-bottom:16px">
      <div style="font-size:18px;font-weight:700">${escHtml(k.full_name)}</div>
      <div style="font-size:13px;color:var(--text-muted)">${k.email} • ${k.phone} • ${k.gender}</div>
      <div style="font-size:13px;color:var(--text-muted)">Aadhaar: ${k.aadhaar_number}</div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:16px">
      <div><div style="font-size:11px;color:var(--text-muted);margin-bottom:4px">AADHAAR FRONT</div><img src="/uploads/kyc/${k.aadhaar_front}" style="width:100%;border-radius:8px;cursor:pointer" onclick="viewImg('/uploads/kyc/${k.aadhaar_front}')"></div>
      <div><div style="font-size:11px;color:var(--text-muted);margin-bottom:4px">AADHAAR BACK</div><img src="/uploads/kyc/${k.aadhaar_back}" style="width:100%;border-radius:8px;cursor:pointer" onclick="viewImg('/uploads/kyc/${k.aadhaar_back}')"></div>
      <div><div style="font-size:11px;color:var(--text-muted);margin-bottom:4px">SELFIE</div><img src="/uploads/kyc/${k.selfie}" style="width:100%;border-radius:8px;cursor:pointer" onclick="viewImg('/uploads/kyc/${k.selfie}')"></div>
    </div>
  `;
  document.getElementById('reject-form').style.display = 'none';
  document.getElementById('kyc-modal').style.display = 'flex';
}

function closeKycModal() { document.getElementById('kyc-modal').style.display = 'none'; currentKycId = null; }

async function approveKyc() {
  if (!currentKycId) return;
  const res = await fetch(`/api/admin/kyc/${currentKycId}/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'approve' }) });
  const data = await res.json();
  if (data.success) { showToast('KYC Approved!', 'success'); closeKycModal(); loadKyc(); loadDashboard(); }
  else showToast(data.message, 'error');
}

function showRejectForm() { document.getElementById('reject-form').style.display = 'block'; }

async function rejectKyc() {
  if (!currentKycId) return;
  const reason = document.getElementById('reject-reason').value.trim();
  if (!reason) { showToast('Please provide a rejection reason', 'error'); return; }
  const res = await fetch(`/api/admin/kyc/${currentKycId}/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reject', rejection_reason: reason }) });
  const data = await res.json();
  if (data.success) { showToast('KYC Rejected', 'info'); closeKycModal(); loadKyc(); }
  else showToast(data.message, 'error');
}

async function toggleUser(id, btn) {
  btn.disabled = true;
  const res = await fetch(`/api/admin/users/${id}/toggle`, { method: 'POST' });
  const data = await res.json();
  if (data.success) { showToast(data.message, 'info'); loadUsers(userPage); }
  else { showToast(data.message, 'error'); btn.disabled = false; }
}

function openPointsModal(userId, name) {
  currentUserId = userId;
  document.getElementById('pts-modal-title').textContent = `Adjust Points — ${name}`;
  document.getElementById('pts-amount').value = '';
  document.getElementById('pts-reason').value = '';
  document.getElementById('points-modal').style.display = 'flex';
}

function closePointsModal() { document.getElementById('points-modal').style.display = 'none'; currentUserId = null; }

async function submitPoints() {
  const amount = document.getElementById('pts-amount').value;
  const reason = document.getElementById('pts-reason').value;
  const type = document.getElementById('pts-type').value;
  if (!amount || !reason) { showToast('Please fill all fields', 'error'); return; }
  const res = await fetch(`/api/admin/users/${currentUserId}/points`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount, reason, type }) });
  const data = await res.json();
  if (data.success) { showToast('Points updated!', 'success'); closePointsModal(); loadUsers(userPage); }
  else showToast(data.message, 'error');
}

async function loadMessages(page = 1) {
  msgPage = page;
  const tbody = document.getElementById('msgs-tbody');
  tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:30px"><div class="spinner"></div></td></tr>';
  try {
    const res = await fetch(`/api/admin/messages?page=${page}`);
    const data = await res.json();
    if (!data.messages?.length) { tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--text-muted)">No messages</td></tr>'; return; }
    tbody.innerHTML = data.messages.map(m => `
      <tr>
        <td style="font-size:12px;color:var(--text-muted)">${formatTime(m.created_at)}</td>
        <td><div style="font-size:13px;font-weight:600">${escHtml(m.sender_name)}</div><div style="font-size:11px;color:var(--text-muted)">${m.sender_email}</div></td>
        <td style="max-width:300px;font-size:13px">${escHtml(m.content.substring(0,120))}${m.content.length>120?'...':''}</td>
        <td style="font-weight:600">${m.word_count}</td>
        <td style="color:var(--danger);font-weight:600">-${m.points_deducted} pts</td>
      </tr>
    `).join('');
    renderPagination('msgs-pagination', data.total, 50, page, loadMessages);
  } catch (err) { tbody.innerHTML = '<tr><td colspan="5" style="color:var(--danger);text-align:center">Error</td></tr>'; }
}

async function loadSettings() {
  const res = await fetch('/api/admin/settings');
  const data = await res.json();
  const s = data.settings;
  document.getElementById('s-initial').value = s.initial_points || 200;
  document.getElementById('s-cost').value = s.points_cost_per_word || 2;
  document.getElementById('s-reward').value = s.points_reward_per_word || 1;
}

document.getElementById('settings-form')?.addEventListener('submit', async e => {
  e.preventDefault();
  const res = await fetch('/api/admin/settings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ settings: { initial_points: document.getElementById('s-initial').value, points_cost_per_word: document.getElementById('s-cost').value, points_reward_per_word: document.getElementById('s-reward').value } })
  });
  const data = await res.json();
  document.getElementById('settings-alert').innerHTML = `<div class="alert alert-${data.success?'success':'danger'}">${data.message}</div>`;
});

function renderPagination(containerId, total, limit, current, fn) {
  const pages = Math.ceil(total / limit);
  const p = document.getElementById(containerId);
  if (!p || pages <= 1) { if (p) p.innerHTML = ''; return; }
  let html = `<span style="font-size:13px;color:var(--text-muted);margin-right:8px">Total: ${total}</span>`;
  for (let i = 1; i <= Math.min(pages, 10); i++) {
    html += `<div class="page-btn ${i===current?'active':''}" onclick="${fn.name}(${i})">${i}</div>`;
  }
  p.innerHTML = html;
}

function viewImg(src) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.style.cssText = 'cursor:zoom-out;z-index:9999';
  overlay.innerHTML = `<img src="${src}" style="max-width:90vw;max-height:90vh;border-radius:12px;box-shadow:0 20px 60px rgba(0,0,0,0.8)">`;
  overlay.onclick = () => overlay.remove();
  document.body.appendChild(overlay);
}

function debounce(fn, delay) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); };
}

checkAdminAuth().then(() => loadDashboard());
