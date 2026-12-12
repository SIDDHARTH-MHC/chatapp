# ChatConnect — Deployment Guide (Hostinger)

## What This App Does

- **Real-time chat** with Aadhaar KYC verified users only
- **Points system**: sender pays 2 pts/word, receiver earns 1 pt/word
- **KYC Verification**: Aadhaar card upload + selfie — admin reviews and approves
- **Admin Panel**: full user management, KYC review, message logs, points adjustment
- **Profile Discovery**: browse random verified users, send/accept chat requests
- **Anti-bot**: only admin-verified real users can access chat

---

## Prerequisites on Hostinger

1. **Node.js Hosting** plan (Business or higher) — supports Node.js apps
2. **MySQL database** — create one in Hostinger hPanel
3. Port 3000 or use the PORT provided by Hostinger

---

## Step-by-Step Deployment

### 1. Upload Files

- Zip this folder (without `node_modules/`)
- Upload to Hostinger File Manager → `public_html` or your domain folder
- Extract the zip

### 2. Set Up MySQL Database

In Hostinger **hPanel → Databases → MySQL Databases**:
1. Create a new database (e.g., `chatapp`)
2. Create a database user and assign it to the database
3. Go to **phpMyAdmin**
4. Select your database
5. Click **Import** → upload `config/schema.sql`
6. This creates all tables and a default admin account

### 3. Configure Environment Variables

In Hostinger **hPanel → Advanced → Node.js** or create a `.env` file:

```
PORT=3000
NODE_ENV=production
DB_HOST=localhost
DB_PORT=3306
DB_USER=your_db_username
DB_PASSWORD=your_db_password
DB_NAME=chatapp
JWT_SECRET=change_this_to_a_random_64_char_string
ADMIN_EMAIL=admin@yourdomain.com
ADMIN_PASSWORD=Admin@123456
INITIAL_POINTS=200
POINTS_COST_PER_WORD=2
POINTS_REWARD_PER_WORD=1
```

> ⚠️ **Change JWT_SECRET** to a random string. Never share it.

### 4. Install Dependencies

In Hostinger Node.js manager or via SSH:
```bash
npm install --production
```

### 5. Start the App

In Hostinger **hPanel → Advanced → Node.js**:
- Set entry point: `server.js`
- Set Node.js version: 16+ (18 recommended)
- Click **Start Application**

Or via SSH:
```bash
node server.js
```

---

## Default Admin Login

After importing schema.sql, the default admin credentials are:
- **Email**: `admin@chatapp.com`
- **Password**: `Admin@123456`

> ⚠️ **Change this immediately** after first login via the database!

To change via phpMyAdmin:
```sql
UPDATE users SET password_hash = 'new_bcrypt_hash' WHERE email = 'admin@chatapp.com';
```

Or update the SQL in `config/schema.sql` before importing.

---

## App URLs

| Page | URL |
|------|-----|
| Landing | `yourdomain.com/` |
| Register | `yourdomain.com/register` |
| Login | `yourdomain.com/login` |
| KYC | `yourdomain.com/kyc` |
| Dashboard | `yourdomain.com/dashboard` |
| Chat | `yourdomain.com/chat` |
| Admin | `yourdomain.com/admin` |

---

## How the Points System Works

| Action | Points Change |
|--------|--------------|
| KYC Verified | +200 pts (welcome bonus) |
| Send message (per word) | -2 pts |
| Receive message (per word) | +1 pt |
| Admin adjustment | Varies |

**Example**: Sending "Hello how are you" (4 words)
- Sender loses: 4 × 2 = **8 points**
- Receiver gains: 4 × 1 = **4 points**

If a sender has 0 points, they cannot send messages.

---

## KYC Flow

1. User registers → status: `pending`
2. User uploads Aadhaar front, back + selfie → status: `submitted`
3. Admin reviews documents in admin panel
4. Admin approves → status: `verified` + user gets 200 bonus points
5. Admin rejects → status: `rejected` + user can resubmit

---

## Folder Structure

```
chatapp-hostinger/
├── server.js          — Main entry point
├── package.json       — Dependencies
├── .env               — Environment config (create from .env.example)
├── config/
│   ├── database.js    — MySQL connection
│   └── schema.sql     — Database setup script
├── middleware/
│   ├── auth.js        — JWT authentication
│   └── adminAuth.js   — Admin-only guard
├── routes/
│   ├── auth.js        — Login/register/logout
│   ├── users.js       — Profile, discover, avatars
│   ├── chat.js        — Chat requests, messages
│   ├── kyc.js         — KYC submission
│   └── admin.js       — Admin operations
├── public/
│   ├── index.html     — Landing page
│   ├── login.html     — Login
│   ├── register.html  — Registration
│   ├── kyc.html       — KYC submission
│   ├── dashboard.html — Discover profiles
│   ├── chat.html      — Chat interface
│   ├── profile.html   — User profile
│   ├── admin/         — Admin panel
│   ├── css/style.css  — All styles
│   └── js/            — Frontend JavaScript
└── uploads/
    ├── kyc/           — KYC documents
    └── avatars/       — Profile photos
```

---

## Troubleshooting

**App won't start:**
- Check `.env` file exists with correct DB credentials
- Run `npm install` to ensure dependencies are installed
- Check Node.js version is 16+

**Database errors:**
- Verify DB credentials in `.env`
- Make sure `schema.sql` was imported successfully
- Check database user has full permissions on the database

**KYC files not showing:**
- Ensure `uploads/kyc/` and `uploads/avatars/` folders are writable
- `chmod 755 uploads/ uploads/kyc/ uploads/avatars/`

**Socket.io not connecting:**
- Hostinger Business plan supports WebSockets
- Check that your plan supports persistent connections

---

## Security Notes

1. Change the default admin password immediately
2. Use a strong random JWT_SECRET (minimum 32 characters)
3. KYC document photos are private (served from `/uploads/kyc/` — consider restricting access)
4. The admin panel is only accessible to users with `role = 'admin'`
