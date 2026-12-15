const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config();

function useSslForHost(host) {
  if (process.env.DB_SSL === 'false' || process.env.MYSQL_SSL === 'false') return false;
  if (process.env.DB_SSL === 'true' || process.env.MYSQL_SSL === 'true') return true;
  return host && !['localhost', '127.0.0.1'].includes(host);
}

function loadCaBundle() {
  const candidates = [
    path.join(__dirname, 'tidb-isrg-root.pem'),
    '/etc/ssl/certs/ca-certificates.crt',
    '/etc/pki/tls/certs/ca-bundle.crt',
    '/etc/ssl/cert.pem'
  ];
  for (const caPath of candidates) {
    if (fs.existsSync(caPath)) return fs.readFileSync(caPath);
  }
  return undefined;
}

function sslOptions(host) {
  if (!useSslForHost(host)) return undefined;
  const ca = loadCaBundle();
  const opts = { minVersion: 'TLSv1.2', rejectUnauthorized: true };
  if (ca) opts.ca = ca;
  return opts;
}

function buildPoolConfig(overrides = {}) {
  const base = {
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    charset: 'utf8mb4',
    ...overrides
  };
  const host = process.env.DB_HOST;
  if (host) {
    return {
      ...base,
      host,
      port: parseInt(process.env.DB_PORT, 10) || 3306,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      ssl: sslOptions(host)
    };
  }
  const url = process.env.DATABASE_URL?.trim();
  if (url) {
    return {
      ...base,
      uri: url,
      ssl: sslOptions('remote')
    };
  }
  return {
    ...base,
    host: 'localhost',
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: sslOptions('localhost')
  };
}

let dbReady = false;

const pool = mysql.createPool(buildPoolConfig());

function isDbReady() {
  return dbReady;
}

async function ensureDatabaseExists() {
  const dbName = process.env.DB_NAME || 'chatapp';
  if (!process.env.DB_HOST && !process.env.DATABASE_URL?.trim()) return;
  const base = buildPoolConfig();
  const host = base.host || 'remote';
  console.log(
    `TiDB/MySQL connect: user=${base.user} host=${host} port=${base.port} db=${dbName} ssl=${!!base.ssl}`
  );
  const conn = await mysql.createConnection({ ...base, database: undefined });
  try {
    const safe = dbName.replace(/`/g, '');
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${safe}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await conn.end();
  }
}

async function waitForDatabase(maxAttempts = 30) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const conn = await pool.getConnection();
      conn.release();
      return;
    } catch (err) {
      const detail = err.message || err.code || String(err);
      console.log(`Database not ready (attempt ${attempt}/${maxAttempts}): ${detail}`);
      if (attempt === maxAttempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

async function ensureSchema() {
  const [tables] = await pool.execute("SHOW TABLES LIKE 'users'");
  if (tables.length) return;
  console.log('Applying database schema (first run)...');
  let sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  sql = sql.replace(/^CREATE DATABASE.*?;\s*/im, '').replace(/^USE\s+\w+\s*;\s*/im, '');
  const conn = await pool.getConnection();
  try {
    await conn.query({ sql, multipleStatements: true });
  } finally {
    conn.release();
  }
  console.log('Database schema applied');
}

async function testConnection() {
  await ensureDatabaseExists();
  await waitForDatabase();
  await ensureSchema();
  const conn = await pool.getConnection();
  console.log('Database connected successfully');
  conn.release();
}

/** Retry until TiDB credentials work (e.g. after reset in TiDB Cloud). */
async function maintainDatabaseConnection() {
  for (;;) {
    try {
      dbReady = false;
      await testConnection();
      dbReady = true;
      return;
    } catch (err) {
      dbReady = false;
      console.error('Database connection failed:', err.message);
      await new Promise((resolve) => setTimeout(resolve, 15000));
    }
  }
}

module.exports = { pool, testConnection, maintainDatabaseConnection, isDbReady };