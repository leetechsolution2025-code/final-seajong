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
  {
    version: '001_brain2026_columns_id_enums_indexes',
    name: 'Bước DB-2: Bổ sung cột chuẩn brain/ 2026, mã định danh ID, chuẩn hóa Enum & thêm Index',
    async up(db, { dbAll, dbRun, hasTable, ensureColumn }) {
      // 1. Bổ sung cột chuẩn brain/ 2026 (NĐ 181/2025, NĐ 320/2025, TT 32/2025, TT 99/2025)
      await ensureColumn(db, 'financial_expenses', 'is_cit_deductible', 'INTEGER NOT NULL DEFAULT 1');
      await ensureColumn(db, 'financial_expenses', 'payment_method', "TEXT NOT NULL DEFAULT 'BANK_TRANSFER'");
      await ensureColumn(db, 'financial_expenses', 'invoice_id', 'TEXT');

      await ensureColumn(db, 'invoices', 'partner_id', 'TEXT');
      await ensureColumn(db, 'invoices', 'tax_authority_code', 'TEXT');

      await ensureColumn(db, 'Debt', 'paymentMethodCode', 'TEXT');
      await ensureColumn(db, 'Debt', 'debitAccount', 'TEXT');
      await ensureColumn(db, 'Debt', 'creditAccount', 'TEXT');
      await ensureColumn(db, 'Debt', 'isNonCash', 'INTEGER NOT NULL DEFAULT 0');
      await ensureColumn(db, 'Debt', 'invoiceId', 'TEXT');

      await ensureColumn(db, 'accounting_journal_lines', 'partner_id', 'TEXT');
      await ensureColumn(db, 'accounting_journal_lines', 'is_cit_deductible', 'INTEGER NOT NULL DEFAULT 1');

      // 2. Gắn cờ tự động theo Điều 26 NĐ 181/2025 cho financial_expenses (chi tiền mặt >= 5tr -> không được trừ TNDN)
      if (await hasTable(db, 'financial_expenses')) {
        await dbRun(
          db,
          `UPDATE financial_expenses
           SET payment_method = CASE WHEN credit_account = '1111' THEN 'CASH' ELSE 'BANK_TRANSFER' END
           WHERE payment_method IS NULL OR payment_method = ''`
        );
        await dbRun(
          db,
          `UPDATE financial_expenses
           SET is_cit_deductible = 0
           WHERE payment_method = 'CASH' AND amount >= 5000000`
        );
      }

      // 3. Chuẩn hóa Enum bảng Debt: 'phai-thu' -> 'RECEIVABLE', 'phai-tra' -> 'PAYABLE'
      if (await hasTable(db, 'Debt')) {
        await dbRun(db, `UPDATE "Debt" SET "type" = 'RECEIVABLE' WHERE "type" = 'phai-thu'`);
        await dbRun(db, `UPDATE "Debt" SET "type" = 'PAYABLE' WHERE "type" = 'phai-tra'`);

        // 4. Backfill cột cấu trúc (paymentMethodCode, debitAccount, creditAccount, isNonCash) từ [PAYMENT_LOGS]
        const debtRows = await dbAll(
          db,
          `SELECT id, type, txType, description FROM "Debt" WHERE paymentMethodCode IS NULL AND description LIKE '%[PAYMENT_LOGS]:%'`
        );
        for (const row of debtRows) {
          const parts = String(row.description || '').split('[PAYMENT_LOGS]:');
          if (parts.length < 2) continue;
          try {
            const logs = JSON.parse(parts[1].trim());
            const lg = Array.isArray(logs) && logs.length > 0 ? logs[0] : null;
            if (!lg) continue;
            const debitAcc = String(lg.debitAccount || '').trim() || null;
            const creditAcc = String(lg.creditAccount || '').trim() || null;
            const isNonCash =
              lg.isNonCash ||
              row.txType === 'adjustment' ||
              row.txType === 'return_deduction' ||
              /đối trừ|bù trừ|điều chỉnh|cấn trừ/i.test(String(lg.method || ''))
                ? 1
                : 0;
            const methodCode = isNonCash
              ? 'OFFSET'
              : String(lg.method || '').toLowerCase().includes('tiền mặt') || debitAcc === '1111' || creditAcc === '1111'
                ? 'CASH'
                : 'BANK_TRANSFER';
            await dbRun(
              db,
              `UPDATE "Debt" SET paymentMethodCode = ?, debitAccount = COALESCE(debitAccount, ?), creditAccount = COALESCE(creditAccount, ?), isNonCash = ? WHERE id = ?`,
              [methodCode, debitAcc, creditAcc, isNonCash, row.id]
            );
          } catch {
            // Bỏ qua nếu log cũ không phải JSON chuẩn
          }
        }

        // 5. Backfill customerId / supplierId / carrierId theo khớp chính xác (1-1)
        if (await hasTable(db, 'Customer')) {
          await dbRun(
            db,
            `UPDATE "Debt"
             SET "customerId" = (SELECT c.id FROM "Customer" c WHERE lower(trim(c.name)) = lower(trim("Debt"."partnerName")) LIMIT 1)
             WHERE "type" = 'RECEIVABLE' AND "customerId" IS NULL AND "partnerName" IS NOT NULL AND trim("partnerName") != ''`
          );
        }
        if (await hasTable(db, 'Supplier')) {
          await dbRun(
            db,
            `UPDATE "Debt"
             SET "supplierId" = (SELECT s.id FROM "Supplier" s WHERE lower(trim(s.name)) = lower(trim("Debt"."partnerName")) LIMIT 1)
             WHERE "type" = 'PAYABLE' AND "supplierId" IS NULL AND "carrierId" IS NULL AND "partnerName" IS NOT NULL AND trim("partnerName") != ''`
          );
        }
      }

      // 6. Tạo INDEX tối ưu tốc độ truy vấn theo kỳ & mã định danh (idempotent)
      const indexes = [
        `CREATE INDEX IF NOT EXISTS idx_aje_entry_date ON accounting_journal_entries(entry_date)`,
        `CREATE INDEX IF NOT EXISTS idx_aje_ref_code ON accounting_journal_entries(reference_code)`,
        `CREATE INDEX IF NOT EXISTS idx_ajl_entry_id ON accounting_journal_lines(entry_id)`,
        `CREATE INDEX IF NOT EXISTS idx_ajl_account_code ON accounting_journal_lines(account_code)`,
        `CREATE INDEX IF NOT EXISTS idx_ajl_partner_id ON accounting_journal_lines(partner_id)`,
        `CREATE INDEX IF NOT EXISTS idx_debt_customer_id ON "Debt"("customerId")`,
        `CREATE INDEX IF NOT EXISTS idx_debt_supplier_id ON "Debt"("supplierId")`,
        `CREATE INDEX IF NOT EXISTS idx_debt_reference_id ON "Debt"("referenceId")`,
        `CREATE INDEX IF NOT EXISTS idx_debt_type_txtype ON "Debt"("type", "txType")`,
        `CREATE INDEX IF NOT EXISTS idx_invoices_issue_date ON invoices(issue_date)`,
        `CREATE INDEX IF NOT EXISTS idx_invoices_partner_id ON invoices(partner_id)`,
        `CREATE INDEX IF NOT EXISTS idx_tax_ob_year_type ON tax_obligations(year, tax_type)`,
        `CREATE INDEX IF NOT EXISTS idx_po_ref ON payment_orders(ref_type, ref_id)`,
      ];
      for (const sql of indexes) {
        await dbRun(db, sql);
      }
    },
  },
  {
    version: '002_unify_goods_and_quotations_as_views',
    name: 'Bước DB-3: Hợp nhất bảng trùng goods (1.259 dòng) & quotations thành SQL VIEW đọc trực tiếp từ InventoryItem & Quotation',
    async up(db, { dbGet, dbRun, hasTable }) {
      // 1. Chuyển bảng vật lý goods -> SQL VIEW goods đọc real-time từ InventoryItem + InventoryCategory + InventoryStock
      if (await hasTable(db, 'InventoryItem')) {
        const goodsMeta = await dbGet(db, `SELECT type FROM sqlite_master WHERE name = 'goods' LIMIT 1`);
        if (goodsMeta?.type === 'table') {
          await dbRun(db, `DROP TABLE "goods"`);
        } else if (goodsMeta?.type === 'view') {
          await dbRun(db, `DROP VIEW "goods"`);
        }
        await dbRun(
          db,
          `CREATE VIEW "goods" AS
           SELECT
             ii.id AS id,
             COALESCE(ii.code, ii.id) AS code,
             COALESCE(ii.tenHang, 'Sản phẩm Seajong') AS name,
             COALESCE(ic.name, ii.loai, 'Thiết bị phòng tắm Seajong') AS category,
             CASE
               WHEN lower(COALESCE(ii.loai, '')) IN ('vat-tu') OR lower(COALESCE(ii.loai, '')) LIKE '%vật tư%' OR lower(COALESCE(ii.loai, '')) LIKE '%linh kiện%'
                 THEN 'Kho Vật tư & Linh kiện'
               ELSE 'Kho Thành phẩm Seajong'
             END AS warehouse,
             COALESCE(ii.imageUrl, '') AS image_url,
             COALESCE(st.totalQty, ii.soLuong, 0) AS system_stock,
             COALESCE(st.reservedQty, 0) AS reserved_stock,
             COALESCE(ii.soLuongMin, 5) AS min_stock,
             MAX(0, COALESCE(st.totalQty, ii.soLuong, 0) - COALESCE(st.reservedQty, 0)) AS actual_stock,
             COALESCE(ii.donVi, 'Bộ') AS unit,
             ROUND(CASE WHEN COALESCE(ii.giaNhap, 0) > 0 THEN ii.giaNhap ELSE COALESCE(ii.giaVon, 0) END) AS purchase_price,
             ROUND(CASE WHEN COALESCE(ii.giaVon, 0) > 0 THEN ii.giaVon ELSE COALESCE(ii.giaNhap, 0) END) AS cost_price,
             ROUND(COALESCE(ii.giaBan, 0)) AS selling_price,
             COALESCE(ii.nhaCungCap, 'Nhà máy Seajong') AS supplier,
             COALESCE(ii.brand, 'Seajong') AS brand,
             COALESCE(ii.chieuDai, 0) AS length,
             COALESCE(ii.chieuRong, 0) AS width,
             COALESCE(ii.chieuDay, 0) AS thickness,
             CASE
               WHEN MAX(0, COALESCE(st.totalQty, ii.soLuong, 0) - COALESCE(st.reservedQty, 0)) <= 0 THEN 'out_of_stock'
               WHEN MAX(0, COALESCE(st.totalQty, ii.soLuong, 0) - COALESCE(st.reservedQty, 0)) <= COALESCE(ii.soLuongMin, 5) THEN 'low_stock'
               ELSE 'in_stock'
             END AS status,
             CASE
               WHEN MAX(0, COALESCE(st.totalQty, ii.soLuong, 0) - COALESCE(st.reservedQty, 0)) <= 0 THEN 'Hết hàng'
               WHEN MAX(0, COALESCE(st.totalQty, ii.soLuong, 0) - COALESCE(st.reservedQty, 0)) <= COALESCE(ii.soLuongMin, 5) THEN 'Sắp hết hàng'
               ELSE 'Còn hàng'
             END AS status_label,
             COALESCE(ii.ghiChu, ii.thongSoKyThuat, '') AS notes,
             ii.createdAt AS created_at,
             ii.updatedAt AS updated_at
           FROM "InventoryItem" ii
           LEFT JOIN "InventoryCategory" ic ON ic.id = ii.categoryId
           LEFT JOIN (
             SELECT inventoryItemId, SUM(COALESCE(soLuong, 0)) AS totalQty, SUM(COALESCE(soLuongGiu, 0)) AS reservedQty
             FROM "InventoryStock"
             GROUP BY inventoryItemId
           ) st ON st.inventoryItemId = ii.id`
        );
      }

      // 2. Chuyển bảng vật lý quotations -> SQL VIEW quotations đọc real-time từ Quotation + Customer
      if (await hasTable(db, 'Quotation')) {
        const qMeta = await dbGet(db, `SELECT type FROM sqlite_master WHERE name = 'quotations' LIMIT 1`);
        if (qMeta?.type === 'table') {
          await dbRun(db, `DROP TABLE "quotations"`);
        } else if (qMeta?.type === 'view') {
          await dbRun(db, `DROP VIEW "quotations"`);
        }
        await dbRun(
          db,
          `CREATE VIEW "quotations" AS
           SELECT
             q.id AS id,
             COALESCE(q.code, 'BG-' || substr(q.id, -6)) AS code,
             COALESCE(c.name, 'Đối tác Đại lý Seajong') AS customer_name,
             'Báo giá chính sách đại lý ' || COALESCE(q.code, '') AS project_name,
             COALESCE(c.daiDien, c.name, 'Đại diện đại lý') AS contact_person,
             COALESCE(c.dienThoai, '') AS phone,
             CASE WHEN q.type = 'agency' THEN 'Đại lý phân phối' ELSE 'Khách lẻ / Dự án' END AS category,
             ROUND(COALESCE(NULLIF(q.thanhTien, 0), q.tongTien, 0)) AS total_value,
             q.ngayBaoGia AS created_date,
             COALESCE(q.ngayHetHan, q.ngayBaoGia) AS effective_date,
             COALESCE(e.fullName, 'Phòng Kinh doanh') AS creator_name,
             CASE
               WHEN q.trangThai = 'approved' THEN 'approved'
               WHEN q.trangThai = 'draft' THEN 'draft'
               ELSE 'sent'
             END AS status,
             CASE
               WHEN q.trangThai = 'approved' THEN 'Đã phê duyệt'
               WHEN q.trangThai = 'draft' THEN 'Bản nháp'
               ELSE 'Đã gửi báo giá'
             END AS status_label,
             COALESCE(q.ghiChu, '') AS notes,
             '[]' AS items_json,
             COALESCE(c.address, '') AS customer_address,
             q.createdAt AS created_at,
             q.updatedAt AS updated_at
           FROM "Quotation" q
           LEFT JOIN "Customer" c ON c.id = q.customerId
           LEFT JOIN "Employee" e ON e.id = q.nguoiPhuTrachId`
        );
      }
    },
  },
  {
    version: '003_defect_record_id_links',
    name: 'Khép kín luồng Hàng lỗi/Trả hàng khách hàng: bổ sung saleOrderId & inventoryItemId cho DefectRecord + gắn txType return_deduction',
    async up(db, { dbRun, hasTable, ensureColumn }) {
      if (await hasTable(db, 'DefectRecord')) {
        await ensureColumn(db, 'DefectRecord', 'saleOrderId', 'TEXT');
        await ensureColumn(db, 'DefectRecord', 'inventoryItemId', 'TEXT');

        // Backfill saleOrderId theo mã đơn khớp tuyệt đối (SaleOrder.code = DefectRecord.orderNumber)
        if (await hasTable(db, 'SaleOrder')) {
          await dbRun(
            db,
            `UPDATE "DefectRecord"
             SET "saleOrderId" = (
               SELECT so.id FROM "SaleOrder" so
               WHERE TRIM(so.code) = TRIM("DefectRecord"."orderNumber")
               LIMIT 1
             )
             WHERE ("saleOrderId" IS NULL OR "saleOrderId" = '')
               AND "orderNumber" IS NOT NULL AND TRIM("orderNumber") != ''`
          );
        }

        // Backfill inventoryItemId theo mã hàng khớp tuyệt đối (ưu tiên code, sau đó tên hàng chính xác)
        if (await hasTable(db, 'InventoryItem')) {
          await dbRun(
            db,
            `UPDATE "DefectRecord"
             SET "inventoryItemId" = COALESCE(
               (SELECT ii.id FROM "InventoryItem" ii WHERE TRIM(ii.code) = TRIM("DefectRecord"."productCode") LIMIT 1),
               (SELECT ii.id FROM "InventoryItem" ii WHERE TRIM(ii.tenHang) = TRIM("DefectRecord"."productName") LIMIT 1)
             )
             WHERE ("inventoryItemId" IS NULL OR "inventoryItemId" = '')`
          );
        }

        await dbRun(db, `CREATE INDEX IF NOT EXISTS idx_defect_sale_order ON "DefectRecord"("saleOrderId")`);
        await dbRun(db, `CREATE INDEX IF NOT EXISTS idx_defect_inventory_item ON "DefectRecord"("inventoryItemId")`);
      }

      // Chuẩn hóa các bản ghi Debt trả lại hàng cũ (ERR-/WR-) sang txType = 'return_deduction' & isNonCash = 1
      if (await hasTable(db, 'Debt')) {
        await dbRun(
          db,
          `UPDATE "Debt"
           SET "txType" = 'return_deduction',
               "isNonCash" = 1,
               "debitAccount" = COALESCE("debitAccount", '5212'),
               "creditAccount" = COALESCE("creditAccount", '131')
           WHERE "type" = 'RECEIVABLE'
             AND ("referenceId" LIKE 'ERR-%' OR "referenceId" LIKE 'WR-%' OR "referenceId" LIKE 'KH-TRA-%')
             AND ("txType" IS NULL OR "txType" = '' OR "txType" = 'manual')`
        );
      }
    },
  },
  {
    version: '004_normalize_stock_movement_datetime',
    name: 'Chuẩn hóa định dạng DateTime ISO-8601 trong StockMovement.createdAt để tránh lỗi Prisma DateTime',
    async up(db, { dbRun, hasTable }) {
      if (await hasTable(db, 'StockMovement')) {
        await dbRun(
          db,
          `UPDATE "StockMovement"
           SET "createdAt" = REPLACE("createdAt", ' ', 'T') || '.000Z'
           WHERE typeof("createdAt") = 'text'
             AND "createdAt" LIKE '____-__-__ __:__:__'`
        );
      }
    },
  },
  {
    version: '005_fix_order_reconciliation_sign',
    name: 'Sửa đúng dấu tăng/giảm cho các chứng từ đối soát DS-... áp dụng trực tiếp lên đơn hàng (DBH-/DH-)',
    async up(db, { dbAll, dbRun, hasTable }) {
      if (!(await hasTable(db, 'Debt'))) return;
      const dsRows = await dbAll(
        db,
        `SELECT id, type, amount, paidAmount, description FROM "Debt"
         WHERE "referenceId" LIKE 'DS-%' AND COALESCE("amount", 0) = 0 AND COALESCE("paidAmount", 0) != 0`
      );
      for (const r of dsRows) {
        const desc = String(r.description || '');
        if (!desc.includes('[RECON_META]:')) continue;
        let meta = null;
        try {
          meta = JSON.parse(desc.split('[RECON_META]:')[1].trim());
        } catch {
          continue;
        }
        const refCode = String(meta?.refVoucherCode || '').trim();
        const isOrderRef = /^(DBH|DH|DHBL|PO|HD|LSX)-/i.test(refCode) || refCode.endsWith('-VC');
        if (!isOrderRef) continue;
        const delta = Number(meta?.deltaAmount ?? r.paidAmount) || 0;
        if (delta === 0) continue;
        const isPayable = String(r.type || '').toUpperCase() === 'PAYABLE';
        if (delta > 0) {
          // Đơn thực tế > đơn gốc -> tăng công nợ (amount = +delta, paidAmount = 0)
          await dbRun(
            db,
            `UPDATE "Debt"
             SET "amount" = ?, "paidAmount" = 0, "status" = 'UNPAID', "txType" = 'reconciliation', "isNonCash" = 1,
                 "debitAccount" = ?, "creditAccount" = ?
             WHERE id = ?`,
            [delta, isPayable ? '156' : '131', isPayable ? '331' : '5111', r.id]
          );
        } else {
          // Đơn thực tế < đơn gốc -> giảm công nợ (amount = 0, paidAmount = +|delta|)
          await dbRun(
            db,
            `UPDATE "Debt"
             SET "amount" = 0, "paidAmount" = ?, "status" = 'PAID', "txType" = 'reconciliation', "isNonCash" = 1,
                 "debitAccount" = ?, "creditAccount" = ?
             WHERE id = ?`,
            [Math.abs(delta), isPayable ? '331' : '5213', isPayable ? '156' : '131', r.id]
          );
        }
      }
    },
  },
  {
    version: '006_fix_debt_receivables_fk_view',
    name: 'Gỡ khóa ngoại lỗi REFERENCES customers(id) (customers là VIEW) trên bảng debt_receivables',
    async up(db, { dbGet, dbRun }) {
      const tbl = await dbGet(
        db,
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'debt_receivables'`
      );
      if (!tbl || !/REFERENCES\s+["'`]?customers["'`]?/i.test(tbl.sql || '')) {
        return;
      }

      await dbRun(
        db,
        `CREATE TABLE debt_receivables__new (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL,
          customer_name TEXT NOT NULL,
          customer_address TEXT,
          project_name TEXT,
          contract_value REAL DEFAULT 0,
          paid_amount REAL DEFAULT 0,
          remaining_amount REAL DEFAULT 0,
          due_date TEXT,
          status TEXT DEFAULT 'ontime',
          status_label TEXT DEFAULT 'Trong hạn thanh toán',
          manager_name TEXT,
          notes TEXT,
          entries_json TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          customer_id TEXT
        )`
      );
      await dbRun(
        db,
        `INSERT INTO debt_receivables__new (
          id, code, customer_name, customer_address, project_name,
          contract_value, paid_amount, remaining_amount, due_date,
          status, status_label, manager_name, notes, entries_json,
          created_at, updated_at, customer_id
        )
        SELECT
          id, code, customer_name, customer_address, project_name,
          contract_value, paid_amount, remaining_amount, due_date,
          status, status_label, manager_name, notes, entries_json,
          created_at, updated_at, customer_id
        FROM debt_receivables`
      );
      await dbRun(db, `DROP TABLE debt_receivables`);
      await dbRun(db, `ALTER TABLE debt_receivables__new RENAME TO debt_receivables`);
      await dbRun(db, `CREATE INDEX IF NOT EXISTS idx_dr_customer ON debt_receivables(customer_id)`);
    },
  },
  {
    version: '007_loan_drawdown_debit_account',
    name: 'Thêm cột debit_account cho bank_loan_drawdowns và chuyển khoản vay mua ô tô HD01NH sang Nợ TK 211 (NH chuyển thẳng hãng xe)',
    async up(db, { ensureColumn, dbRun }) {
      await ensureColumn(db, 'bank_loan_drawdowns', 'debit_account', 'TEXT');
      await dbRun(
        db,
        `UPDATE bank_loan_drawdowns
         SET debit_account = '211'
         WHERE drawdown_code = 'HD01NH' AND (debit_account IS NULL OR debit_account = '' OR debit_account = '1121')`
      );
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
