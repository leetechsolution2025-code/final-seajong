#!/usr/bin/env node
/**
 * Script idempotent trích xuất toàn bộ ảnh Base64 (data:image/...) trong bảng InventoryItem và goods
 * ra file tĩnh tại uploads/inventory/ và cập nhật đường dẫn DB thành /uploads/inventory/<filename>.
 * An toàn chạy lặp lại nhiều lần trên cả Local lẫn VPS.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'prisma', 'dev.db');
const OUT_DIR = path.join(ROOT, 'uploads', 'inventory');

const require = createRequire(import.meta.url);
const sqlite3 = require('sqlite3').verbose();

if (!fs.existsSync(DB_PATH)) {
  console.log('[extract_base64_images] Không tìm thấy prisma/dev.db, bỏ qua.');
  process.exit(0);
}

fs.mkdirSync(OUT_DIR, { recursive: true });

const db = new sqlite3.Database(DB_PATH);
const dbAll = (sql, params = []) =>
  new Promise((resolve, reject) => db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || []))));
const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) => db.run(sql, params, (err) => (err ? reject(err) : resolve())));

function saveBase64DataUrl(dataUrl, idHint) {
  const m = String(dataUrl || '').match(/^data:image\/([a-zA-Z0-9+.-]+);base64,([\s\S]+)$/);
  if (!m) return null;
  let ext = m[1].toLowerCase().replace('jpeg', 'jpg').replace('svg+xml', 'svg');
  if (!['png', 'jpg', 'webp', 'gif', 'svg'].includes(ext)) ext = 'png';
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (!buf.length) return null;
  const hash = crypto.createHash('md5').update(buf).digest('hex').slice(0, 10);
  const safeId = String(idHint || 'item').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'item';
  const fileName = `inv-${safeId}-${hash}.${ext}`;
  const filePath = path.join(OUT_DIR, fileName);
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, buf);
  }
  return `/uploads/inventory/${fileName}`;
}

async function run() {
  await dbRun('PRAGMA busy_timeout = 10000');
  let convertedInv = 0;
  let convertedGoods = 0;

  // 1. Bảng InventoryItem (Prisma)
  const invRows = await dbAll(
    `SELECT id, imageUrl FROM "InventoryItem" WHERE imageUrl LIKE 'data:image/%'`
  ).catch(() => []);
  for (const row of invRows) {
    const nextUrl = saveBase64DataUrl(row.imageUrl, row.id);
    if (nextUrl) {
      await dbRun(`UPDATE "InventoryItem" SET imageUrl = ? WHERE id = ?`, [nextUrl, row.id]);
      convertedInv++;
    }
  }

  // 2. Bảng goods (chỉ chạy nếu vẫn là bảng vật lý, bỏ qua nếu đã chuyển thành SQL VIEW)
  const goodsMeta = await dbAll(`SELECT type FROM sqlite_master WHERE name = 'goods' LIMIT 1`).catch(() => []);
  const goodsRows =
    goodsMeta[0]?.type === 'table'
      ? await dbAll(`SELECT id, image_url FROM "goods" WHERE image_url LIKE 'data:image/%'`).catch(() => [])
      : [];
  for (const row of goodsRows) {
    const nextUrl = saveBase64DataUrl(row.image_url, row.id);
    if (nextUrl) {
      await dbRun(`UPDATE "goods" SET image_url = ? WHERE id = ?`, [nextUrl, row.id]);
      convertedGoods++;
    }
  }

  console.log(`[extract_base64_images] Đã chuyển đổi: InventoryItem=${convertedInv}, goods=${convertedGoods}`);
  db.close();
}

run().catch((err) => {
  console.error('[extract_base64_images] Error:', err?.message || err);
  db.close();
  process.exit(1);
});
