#!/usr/bin/env node
/**
 * Seajong ERP — Versioned Database Migration Runner (Idempotent & Transactional)
 *
 * Cách chạy:
 *   node scripts/migrate_db_schema.mjs                   # Chạy trên prisma/dev.db mặc định
 *   node scripts/migrate_db_schema.mjs --db /tmp/test.db # Chạy thử trên bản sao DB tạm
 *
 * Nguyên tắc:
 *   1. Mọi migration đều đánh số phiên bản tăng dần và ghi vết vào bảng `_seajong_migrations`.
 *   2. Mỗi migration chạy trong 1 TRANSACTION (lỗi tự ROLLBACK, không để DB nửa vời).
 *   3. Thiết kế 100% idempotent (kiểm tra tồn tại cột/index/view trước khi tạo).
 *   4. KHÔNG BAO GIỜ xóa dữ liệu có thật của doanh nghiệp.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sqlite3 from 'sqlite3';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function parseDbArg() {
  const idx = process.argv.indexOf('--db');
  if (idx !== -1 && process.argv[idx + 1]) {
    return path.resolve(process.argv[idx + 1]);
  }
  return path.join(ROOT, 'prisma', 'dev.db');
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

async function hasTable(db, tableName) {
  const r = await dbGet(
    db,
    `SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type IN ('table','view') AND name = ?`,
    [tableName]
  );
  return (r?.cnt || 0) > 0;
}

async function hasColumn(db, tableName, colName) {
  const cols = await dbAll(db, `PRAGMA table_info("${tableName}")`);
  return cols.some((c) => c.name === colName);
}

async function ensureColumn(db, tableName, colName, definitionSql) {
  if (!(await hasTable(db, tableName))) return false;
  if (await hasColumn(db, tableName, colName)) return false;
  await dbRun(db, `ALTER TABLE "${tableName}" ADD COLUMN "${colName}" ${definitionSql}`);
  return true;
}

/**
 * Danh sách Versioned Migrations theo đúng thứ tự
 */
export const MIGRATIONS = [
  {
    version: '000_init_migration_tracker',
    name: 'Khởi tạo hệ thống theo dõi phiên bản migration & kiểm tra WAL',
    async up(db) {
      await dbRun(db, `PRAGMA busy_timeout = 15000`);
    },
  },
];

export async function runMigrations(dbPath = parseDbArg()) {
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Không tìm thấy file CSDL: ${dbPath}`);
  }

  const db = new sqlite3.Database(dbPath);
  try {
    await dbRun(db, `PRAGMA busy_timeout = 15000`);
    await dbRun(
      db,
      `CREATE TABLE IF NOT EXISTS _seajong_migrations (
         version TEXT PRIMARY KEY,
         name TEXT NOT NULL,
         applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
       )`
    );

    const appliedRows = await dbAll(db, `SELECT version FROM _seajong_migrations`);
    const appliedSet = new Set(appliedRows.map((r) => r.version));

    let appliedCount = 0;
    for (const mig of MIGRATIONS) {
      if (appliedSet.has(mig.version)) continue;

      console.log(`→ Đang chạy migration [${mig.version}]: ${mig.name}...`);
      await dbRun(db, 'BEGIN IMMEDIATE');
      try {
        await mig.up(db, { dbAll, dbGet, dbRun, hasTable, hasColumn, ensureColumn });
        await dbRun(
          db,
          `INSERT INTO _seajong_migrations (version, name) VALUES (?, ?)`,
          [mig.version, mig.name]
        );
        await dbRun(db, 'COMMIT');
        appliedCount++;
        console.log(`  ✓ Hoàn tất [${mig.version}]`);
      } catch (err) {
        await dbRun(db, 'ROLLBACK').catch(() => {});
        throw new Error(`Migration [${mig.version}] thất bại (đã ROLLBACK): ${err.message}`);
      }
    }

    if (appliedCount === 0) {
      console.log(`✓ CSDL (${path.basename(dbPath)}) đã ở phiên bản migration mới nhất (${appliedSet.size} bản ghi).`);
    } else {
      console.log(`✓ Đã áp dụng thành công ${appliedCount} migration mới cho ${path.basename(dbPath)}.`);
    }
    return { appliedCount };
  } finally {
    await new Promise((resolve) => db.close(() => resolve()));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runMigrations()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`❌ [MIGRATION ERROR] ${err.message}`);
      process.exit(1);
    });
}
