/**
 * Khởi tạo an toàn (chỉ thêm bảng mới, không sửa/xóa dữ liệu cũ) các bảng nâng cấp
 * Bộ máy Tài chính – Kế toán & Thuế 2026 (theo brain/05_Tai_chinh_Ke_toan_Thue):
 * - fiscal_periods: Quản lý & Khóa kỳ kế toán
 * - opening_balance_locks: Khóa số dư đầu kỳ
 * - financial_report_snapshots: Snapshot BCTC khi chốt kỳ
 * - invoices: Hóa đơn điện tử đầu vào/ra (NĐ 70/2025, TT 32/2025, ngưỡng 5tr NĐ 181/2025)
 * - tax_obligations: Nghĩa vụ thuế GTGT (1701), TNDN (1052), TNCN (1001)
 * - tax_pit_dependents: Người phụ thuộc giảm trừ gia cảnh TNCN (6,2tr/người/tháng - NQ 110/2025)
 */
export async function ensureFinanceComplianceTables(prisma) {
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "fiscal_periods" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "year" INTEGER NOT NULL,
        "month" INTEGER NOT NULL,
        "period_key" TEXT NOT NULL UNIQUE,
        "status" TEXT NOT NULL DEFAULT 'open',
        "locked_by" TEXT,
        "locked_at" TEXT,
        "unlocked_by" TEXT,
        "unlocked_at" TEXT,
        "note" TEXT,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "opening_balance_locks" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "year" INTEGER NOT NULL UNIQUE,
        "is_locked" INTEGER NOT NULL DEFAULT 0,
        "locked_by" TEXT,
        "locked_at" TEXT,
        "note" TEXT,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "financial_report_snapshots" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "period_key" TEXT NOT NULL,
        "year" INTEGER NOT NULL,
        "month" INTEGER NOT NULL,
        "report_type" TEXT NOT NULL DEFAULT 'ALL',
        "payload_json" TEXT NOT NULL,
        "created_by" TEXT,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "financial_report_snapshots_period_idx" ON "financial_report_snapshots"("period_key")`
    );

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "invoices" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "invoice_number" TEXT NOT NULL,
        "invoice_series" TEXT,
        "invoice_type" TEXT NOT NULL DEFAULT 'input',
        "issue_date" TEXT NOT NULL,
        "partner_name" TEXT NOT NULL,
        "partner_tax_code" TEXT,
        "subtotal" REAL NOT NULL DEFAULT 0,
        "vat_rate" REAL NOT NULL DEFAULT 8,
        "vat_amount" REAL NOT NULL DEFAULT 0,
        "total_amount" REAL NOT NULL DEFAULT 0,
        "payment_method" TEXT NOT NULL DEFAULT 'transfer',
        "is_vat_deductible" INTEGER NOT NULL DEFAULT 1,
        "is_cit_deductible" INTEGER NOT NULL DEFAULT 1,
        "deductible_note" TEXT,
        "status" TEXT NOT NULL DEFAULT 'recorded',
        "linked_order_code" TEXT,
        "journal_entry_id" TEXT,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "fiscal_year_rollovers" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "from_year" INTEGER NOT NULL UNIQUE,
        "to_year" INTEGER NOT NULL,
        "revenue_vnd" REAL NOT NULL DEFAULT 0,
        "expense_vnd" REAL NOT NULL DEFAULT 0,
        "profit_before_tax_vnd" REAL NOT NULL DEFAULT 0,
        "cit_rate_pct" REAL NOT NULL DEFAULT 20,
        "cit_expense_vnd" REAL NOT NULL DEFAULT 0,
        "net_profit_vnd" REAL NOT NULL DEFAULT 0,
        "vat_carryforward_vnd" REAL NOT NULL DEFAULT 0,
        "carried_accounts_count" INTEGER NOT NULL DEFAULT 0,
        "closing_entry_id" TEXT,
        "snapshot_id" TEXT,
        "closed_by" TEXT,
        "closed_at" TEXT,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "invoices_type_date_idx" ON "invoices"("invoice_type", "issue_date")`
    );

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "tax_obligations" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "tax_type" TEXT NOT NULL,
        "form_code" TEXT NOT NULL,
        "sub_item_code" TEXT NOT NULL,
        "period_type" TEXT NOT NULL DEFAULT 'quarter',
        "period_key" TEXT NOT NULL,
        "year" INTEGER NOT NULL,
        "month" INTEGER,
        "quarter" INTEGER,
        "due_date" TEXT,
        "taxable_amount" REAL NOT NULL DEFAULT 0,
        "tax_amount" REAL NOT NULL DEFAULT 0,
        "deductible_amount" REAL NOT NULL DEFAULT 0,
        "payable_amount" REAL NOT NULL DEFAULT 0,
        "paid_amount" REAL NOT NULL DEFAULT 0,
        "status" TEXT NOT NULL DEFAULT 'pending',
        "note" TEXT,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "fiscal_year_rollovers" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "from_year" INTEGER NOT NULL UNIQUE,
        "to_year" INTEGER NOT NULL,
        "revenue_vnd" REAL NOT NULL DEFAULT 0,
        "expense_vnd" REAL NOT NULL DEFAULT 0,
        "profit_before_tax_vnd" REAL NOT NULL DEFAULT 0,
        "cit_rate_pct" REAL NOT NULL DEFAULT 20,
        "cit_expense_vnd" REAL NOT NULL DEFAULT 0,
        "net_profit_vnd" REAL NOT NULL DEFAULT 0,
        "vat_carryforward_vnd" REAL NOT NULL DEFAULT 0,
        "carried_accounts_count" INTEGER NOT NULL DEFAULT 0,
        "closing_entry_id" TEXT,
        "snapshot_id" TEXT,
        "closed_by" TEXT,
        "closed_at" TEXT,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "tax_obligations_period_idx" ON "tax_obligations"("year", "tax_type", "period_key")`
    );

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "tax_pit_dependents" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "employee_id" TEXT,
        "employee_name" TEXT NOT NULL,
        "dependent_name" TEXT NOT NULL,
        "relationship" TEXT,
        "id_number" TEXT,
        "tax_code" TEXT,
        "birth_date" TEXT,
        "deduction_from" TEXT,
        "deduction_to" TEXT,
        "is_active" INTEGER NOT NULL DEFAULT 1,
        "note" TEXT,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "fiscal_year_rollovers" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "from_year" INTEGER NOT NULL UNIQUE,
        "to_year" INTEGER NOT NULL,
        "revenue_vnd" REAL NOT NULL DEFAULT 0,
        "expense_vnd" REAL NOT NULL DEFAULT 0,
        "profit_before_tax_vnd" REAL NOT NULL DEFAULT 0,
        "cit_rate_pct" REAL NOT NULL DEFAULT 20,
        "cit_expense_vnd" REAL NOT NULL DEFAULT 0,
        "net_profit_vnd" REAL NOT NULL DEFAULT 0,
        "vat_carryforward_vnd" REAL NOT NULL DEFAULT 0,
        "carried_accounts_count" INTEGER NOT NULL DEFAULT 0,
        "closing_entry_id" TEXT,
        "snapshot_id" TEXT,
        "closed_by" TEXT,
        "closed_at" TEXT,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "tax_pit_dependents_emp_idx" ON "tax_pit_dependents"("employee_id", "is_active")`
    );

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "invoice_email_configs" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "label" TEXT NOT NULL,
        "provider_type" TEXT NOT NULL DEFAULT 'GMAIL',
        "imap_host" TEXT NOT NULL,
        "imap_port" INTEGER NOT NULL DEFAULT 993,
        "use_tls" INTEGER NOT NULL DEFAULT 1,
        "reject_unauthorized" INTEGER NOT NULL DEFAULT 1,
        "email_address" TEXT NOT NULL,
        "username" TEXT,
        "encrypted_password" TEXT NOT NULL,
        "mailbox_folder" TEXT NOT NULL DEFAULT 'INBOX',
        "sync_interval_minutes" INTEGER NOT NULL DEFAULT 15,
        "lookback_days" INTEGER NOT NULL DEFAULT 7,
        "auto_sync_enabled" INTEGER NOT NULL DEFAULT 1,
        "mark_as_seen" INTEGER NOT NULL DEFAULT 0,
        "last_synced_at" TEXT,
        "last_sync_status" TEXT NOT NULL DEFAULT 'IDLE',
        "last_sync_message" TEXT,
        "total_imported_count" INTEGER NOT NULL DEFAULT 0,
        "is_active" INTEGER NOT NULL DEFAULT 1,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "debt_transactions" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "debt_kind" TEXT NOT NULL,
        "debt_id" TEXT NOT NULL,
        "partner_id" TEXT,
        "partner_code" TEXT,
        "doc_type" TEXT NOT NULL,
        "doc_code" TEXT,
        "doc_date" TEXT,
        "amount" REAL NOT NULL DEFAULT 0,
        "paid_amount" REAL NOT NULL DEFAULT 0,
        "description" TEXT,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_dt_debt_id" ON "debt_transactions"("debt_id")`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_dt_partner_id" ON "debt_transactions"("partner_id")`);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "debt_order_snapshots" (
        "order_code" TEXT NOT NULL PRIMARY KEY,
        "order_id" TEXT,
        "order_type" TEXT NOT NULL DEFAULT 'sale',
        "partner_id" TEXT,
        "partner_name" TEXT,
        "total_amount" REAL NOT NULL DEFAULT 0,
        "items_json" TEXT NOT NULL DEFAULT '[]',
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "fiscal_year_rollovers" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "from_year" INTEGER NOT NULL UNIQUE,
        "to_year" INTEGER NOT NULL,
        "revenue_vnd" REAL NOT NULL DEFAULT 0,
        "expense_vnd" REAL NOT NULL DEFAULT 0,
        "profit_before_tax_vnd" REAL NOT NULL DEFAULT 0,
        "cit_rate_pct" REAL NOT NULL DEFAULT 20,
        "cit_expense_vnd" REAL NOT NULL DEFAULT 0,
        "net_profit_vnd" REAL NOT NULL DEFAULT 0,
        "vat_carryforward_vnd" REAL NOT NULL DEFAULT 0,
        "carried_accounts_count" INTEGER NOT NULL DEFAULT 0,
        "closing_entry_id" TEXT,
        "snapshot_id" TEXT,
        "closed_by" TEXT,
        "closed_at" TEXT,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
  } catch (err) {
    console.warn('⚠️ [FinanceComplianceMigration] Lỗi khởi tạo bảng:', err?.message || err);
  }
}
