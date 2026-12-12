const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config();

function useSslForHost(host) {
  if (process.env.DB_SSL === 'true' || process.env.MYSQL_SSL === 'true') return true;
  return host && !['localhost', '127.0.0.1'].includes(host);
}

function buildPoolConfig() {
  const base = {
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    charset: 'utf8mb4'
  };
  if (process.env.DATABASE_URL) {
    return {
      ...base,
      uri: process.env.DATABASE_URL,
      ssl: useSslForHost(process.env.DB_HOST || 'remote') ? {} : undefined
    };
  }
  const host = process.env.DB_HOST || 'localhost';
  return {
    ...base,
    host,
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: useSslForHost(host) ? {} : undefined
  };
}

const pool = mysql.createPool(buildPoolConfig());

async function waitForDatabase(maxAttempts = 30) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const conn = await pool.getConnection();
      conn.release();
      return;
    } catch (err) {
      console.log(`Database not ready (attempt ${attempt}/${maxAttempts}): ${err.message}`);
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
  try {
    await waitForDatabase();
    await ensureSchema();
    const conn = await pool.getConnection();
    console.log('Database connected successfully');
    conn.release();
  } catch (err) {
    console.error('Database connection failed:', err.message);
    process.exit(1);
  }
}

module.exports = { pool, testConnection };
