import express from 'express';
import sqlite3 from 'sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { computeFinancialReports as computeFinancialReportsStatic } from '../services/financialReportEngine.js';
import { syncAllSubledgersToJournal as syncAllSubledgersToJournalStatic } from '../services/journalSyncService.js';
import { syncPrismaFinanceToAccountingTables as syncPrismaFinanceToAccountingTablesStatic } from '../services/prismaFinanceSyncService.js';

const IS_PROD = process.env.NODE_ENV === 'production';

async function computeFinancialReportsDynamic(targetDb, period) {
  if (IS_PROD) return computeFinancialReportsStatic(targetDb, period);
  const mod = await import(`../services/financialReportEngine.js?t=${Date.now()}`);
  return mod.computeFinancialReports(targetDb, period);
}

async function syncAllSubledgersToJournal(targetDb) {
  if (IS_PROD) return syncAllSubledgersToJournalStatic(targetDb);
  const mod = await import(`../services/journalSyncService.js?t=${Date.now()}`);
  return mod.syncAllSubledgersToJournal(targetDb);
}

async function syncPrismaFinanceToAccountingTables(targetDb) {
  if (IS_PROD) return syncPrismaFinanceToAccountingTablesStatic(targetDb);
  const mod = await import(`../services/prismaFinanceSyncService.js?t=${Date.now()}`);
  return mod.syncPrismaFinanceToAccountingTables(targetDb);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbPath = path.join(__dirname, '..', 'prisma', 'dev.db');

let currentInode = globalThis.__seajongFinanceDbInode || null;
try {
  currentInode = fs.statSync(dbPath).ino;
} catch {}

function createSafeSqliteDb(p) {
  const instance = new sqlite3.Database(p, sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE, (err) => {
    if (err) console.warn('⚠️ [FinanceSQLite] Kết nối DB cảnh báo:', err.message);
  });
  if (typeof instance.configure === 'function') {
    instance.configure('busyTimeout', 30000);
  }
  instance.run('PRAGMA journal_mode = WAL;');
  instance.run('PRAGMA synchronous = FULL;');
  instance.on('error', (err) => {
    console.warn('⚠️ [FinanceSQLite rawDb error event]', err.message);
  });
  return instance;
}

if (!globalThis.__seajongFinanceRawDb || globalThis.__seajongFinanceDbInode !== currentInode) {
  if (globalThis.__seajongFinanceRawDb) {
    const prevDb = globalThis.__seajongFinanceRawDb;
    setTimeout(() => {
      try { prevDb.close(); } catch {}
    }, 2000);
  }
  globalThis.__seajongFinanceRawDb = createSafeSqliteDb(dbPath);
  globalThis.__seajongFinanceDbInode = currentInode;
}

let rawDb = globalThis.__seajongFinanceRawDb;
let lastReconnectTime = 0;
let lastInodeCheckTime = 0;

function ensureHealthyDb() {
  const now = Date.now();
  if (now - lastInodeCheckTime < 5000) {
    return rawDb;
  }
  lastInodeCheckTime = now;
  try {
    const stat = fs.statSync(dbPath);
    if (currentInode && stat.ino !== currentInode) {
      console.warn('⚠️ [FinanceSQLite Auto-Heal] Phát hiện file dev.db được thay mới (inode thay đổi), đang kết nối lại...');
      const oldDb = rawDb;
      currentInode = stat.ino;
      globalThis.__seajongFinanceDbInode = currentInode;
      rawDb = createSafeSqliteDb(dbPath);
      globalThis.__seajongFinanceRawDb = rawDb;
      setTimeout(() => {
        try { oldDb.close(); } catch {}
      }, 2000);
    }
  } catch {}
  return rawDb;
}

function reconnectRawDb() {
  const now = Date.now();
  if (now - lastReconnectTime < 5000) {
    return rawDb;
  }
  lastReconnectTime = now;
  console.warn('⚠️ [FinanceSQLite Auto-Heal] Đang khởi tạo lại kết nối SQLite cho FinanceAccountingRouter...');
  const oldDb = rawDb;
  try {
    currentInode = fs.statSync(dbPath).ino;
    globalThis.__seajongFinanceDbInode = currentInode;
  } catch {}
  rawDb = createSafeSqliteDb(dbPath);
  globalThis.__seajongFinanceRawDb = rawDb;
  setTimeout(() => {
    try { oldDb.close(); } catch {}
  }, 2000);
  return rawDb;
}

export const db = new Proxy({}, {
  get(_target, prop) {
    const activeDb = ensureHealthyDb();
    if (prop === 'all' || prop === 'get' || prop === 'exec' || prop === 'run') {
      return function (...args) {
        const lastArg = args[args.length - 1];
        if (typeof lastArg === 'function') {
          const origCb = lastArg;
          const wrappedArgs = [...args.slice(0, -1), function (err, ...rest) {
            if (err && String(err.message || '').includes('Database is closed')) {
              const freshDb = reconnectRawDb();
              return freshDb[prop](...args);
            }
            return origCb.call(this, err, ...rest);
          }];
          return activeDb[prop](...wrappedArgs);
        }
        return activeDb[prop](...args);
      };
    }
    const val = activeDb[prop];
    if (typeof val === 'function') {
      return val.bind(activeDb);
    }
    return val;
  }
});

console.log('✓ FinanceAccountingRouter đã kết nối SQLite (Auto-Heal):', dbPath);
db.run('ALTER TABLE advance_payments ADD COLUMN approved_amount REAL', () => {});

// Tự động tạo các Index tối ưu hiệu năng cho bảng Kế toán & Prisma lõi (idempotent, an toàn 100%)
const perfIndexes = [
  'CREATE INDEX IF NOT EXISTS idx_aje_entry_date ON accounting_journal_entries(entry_date)',
  'CREATE INDEX IF NOT EXISTS idx_aje_source_module ON accounting_journal_entries(source_module)',
  'CREATE INDEX IF NOT EXISTS idx_aje_ref_code ON accounting_journal_entries(reference_code)',
  'CREATE INDEX IF NOT EXISTS idx_ajl_entry_id ON accounting_journal_lines(entry_id)',
  'CREATE INDEX IF NOT EXISTS idx_ajl_account_type ON accounting_journal_lines(account_code, type)',
  'CREATE INDEX IF NOT EXISTS idx_fe_spend_status ON financial_expenses(spend_date, status)',
  'CREATE INDEX IF NOT EXISTS idx_fv_type_status_date ON financial_vouchers(voucher_type, status, date)',
  'CREATE INDEX IF NOT EXISTS idx_po_ref_status ON payment_orders(ref_code, status)',
  'CREATE INDEX IF NOT EXISTS idx_dr_customer ON debt_receivables(customer_id)',
  'CREATE INDEX IF NOT EXISTS idx_dp_supplier ON debt_payables(supplier_name)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_je_date ON "JournalEntry"(entryDate)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_je_mod_ref ON "JournalEntry"(sourceModule, referenceCode)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_jl_entry ON "JournalLine"(journalEntryId)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_jl_acc_type ON "JournalLine"(accountId, type)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_debt_ref ON "Debt"(referenceId)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_debt_cust ON "Debt"(customerId)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_debt_supp ON "Debt"(supplierId)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_pn_order ON "PaymentNotification"(saleOrderId)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_pn_status ON "PaymentNotification"(status)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_so_ngaydat ON "SaleOrder"(ngayDat)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_po_ngaydat ON "PurchaseOrder"(ngayDat)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_inv_updated ON "InventoryItem"(updatedAt)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_notif_created ON "Notification"(createdAt)',
  'CREATE INDEX IF NOT EXISTS idx_prisma_msg_created ON "Message"(createdAt)',
];
perfIndexes.forEach((sql) => db.run(sql, () => {}));

syncPrismaFinanceToAccountingTables(db)
  .then((res) => {
    console.log('✓ Đã đồng bộ dữ liệu Tài chính - Kế toán từ DB thực tế:', res);
  })
  .catch((e) => console.warn('Cảnh báo đồng bộ Finance:', e.message));

const router = express.Router();

function getCurrentDefaultPeriod() {
  const now = new Date();
  return String(now.getFullYear()) + '-' + String(now.getMonth() + 1).padStart(2, '0');
}

export function getAdaptiveYScaleMax(maxBillions) {
  if (!maxBillions || maxBillions <= 0.5) return 0.5;
  if (maxBillions <= 1) return 1.0;
  if (maxBillions <= 1.5) return 1.5;
  if (maxBillions <= 2) return 2.0;
  if (maxBillions <= 2.5) return 2.5;
  if (maxBillions <= 3) return 3.0;
  if (maxBillions <= 3.5) return 3.5;
  if (maxBillions <= 4) return 4.0;
  if (maxBillions <= 5) return 5.0;
  if (maxBillions <= 6) return 6.0;
  if (maxBillions <= 8) return 8.0;
  if (maxBillions <= 10) return 10.0;
  if (maxBillions <= 15) return 15.0;
  if (maxBillions <= 20) return 20.0;
  return Math.ceil((maxBillions * 1.15) / 5) * 5;
}

export function readVietnameseCurrency(num) {
  if (!num || isNaN(num) || num <= 0) return 'Không đồng chẵn';
  const digits = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

  function readThreeDigits(n, isFirst) {
    const hundred = Math.floor(n / 100);
    const ten = Math.floor((n % 100) / 10);
    const unit = n % 10;
    let res = '';

    if (hundred > 0 || !isFirst) {
      res += digits[hundred] + ' trăm ';
    }

    if (ten > 1) {
      res += digits[ten] + ' mươi ';
      if (unit === 1) res += 'mốt ';
      else if (unit === 5) res += 'lăm ';
      else if (unit > 0) res += digits[unit] + ' ';
    } else if (ten === 1) {
      res += 'mười ';
      if (unit === 5) res += 'lăm ';
      else if (unit > 0) res += digits[unit] + ' ';
    } else {
      if (hundred > 0 || !isFirst) {
        if (unit > 0) res += 'lẻ ' + digits[unit] + ' ';
      } else {
        if (unit > 0) res += digits[unit] + ' ';
      }
    }
    return res;
  }

  const units = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];
  let str = Math.floor(Math.abs(num)).toString();
  let groups = [];
  while (str.length > 0) {
    groups.unshift(parseInt(str.slice(-3), 10));
    str = str.slice(0, -3);
  }

  let result = '';
  for (let i = 0; i < groups.length; i++) {
    const val = groups[i];
    const isFirst = i === 0;
    if (val > 0) {
      result += readThreeDigits(val, isFirst) + units[groups.length - 1 - i] + ' ';
    }
  }

  const trimmed = result.trim();
  if (!trimmed) return 'Không đồng chẵn';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1) + ' đồng chẵn';
}

export const numberToVietnameseWords = readVietnameseCurrency;

router.get('/api/finance/cash-assets', (req, res) => {
  db.all('SELECT * FROM cash_and_bank_assets ORDER BY created_at ASC, id ASC', [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!rows || rows.length === 0) return res.json([]);
    const formatted = rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      type: r.type, // 'cash' | 'bank' | 'term_deposit'
      accountNumber: r.account_number || '',
      bankName: r.bank_name || '',
      branch: r.branch || '',
      balance: Number(r.balance) || 0,
      currency: r.currency || 'VND',
      termMonths: Number(r.term_months) || 0,
      interestRate: Number(r.interest_rate) || 0,
      startDate: r.start_date || '',
      maturityDate: r.maturity_date || '',
      managerName: r.manager_name || '',
      status: r.status || 'active',
      notes: r.notes || '',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
    res.json(formatted);
  });
});

router.post('/api/finance/cash-assets', (req, res) => {
  const item = req.body;
  if (!item || !item.name) {
    return res.status(400).json({ success: false, message: 'Thiếu thông tin tài sản bằng tiền' });
  }
  const id = item.id || `cba-${Date.now()}`;
  const code = item.code || (item.type === 'cash' ? `TM-${Date.now().toString().slice(-4)}` : item.type === 'term_deposit' ? `TG-${Date.now().toString().slice(-4)}` : `NH-${Date.now().toString().slice(-4)}`);
  const bal = Number(item.balance) || 0;

  db.run(`
    INSERT OR REPLACE INTO cash_and_bank_assets (
      id, code, name, type, account_number, bank_name, branch, balance,
      currency, term_months, interest_rate, start_date, maturity_date,
      manager_name, status, notes, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `, [
    id, code, item.name, item.type || 'bank', item.accountNumber || '',
    item.bankName || '', item.branch || '', bal, item.currency || 'VND',
    Number(item.termMonths) || 0, Number(item.interestRate) || 0,
    item.startDate || '', item.maturityDate || '', item.managerName || '',
    item.status || 'active', item.notes || ''
  ], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true, id, message: 'Đã lưu tài sản bằng tiền thành công' });
  });
});

router.delete('/api/finance/cash-assets/:id', (req, res) => {
  db.run('DELETE FROM cash_and_bank_assets WHERE id = ?', [req.params.id], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true, message: 'Đã xóa tài sản bằng tiền' });
  });
});

// ==========================================
// 2. API QUẢN LÝ TÀI SẢN CỐ ĐỊNH (FIXED ASSETS - TK 211 & TK 214)
// Kết nối trực tiếp bảng fixed_assets trong CSDL thực tế Seajong
// ==========================================

const categoryLabelMap = {
  machinery: 'Máy móc thiết bị sản xuất',
  vehicle: 'Phương tiện vận tải',
  it_office: 'Thiết bị văn phòng và CNTT',
  workshop: 'Nhà xưởng và Công trình',
  measuring: 'Thiết bị đo kiểm chất lượng',
};

const statusLabelMap = {
  active: 'Đang sử dụng',
  maintenance: 'Đang bảo dưỡng',
  in_stock: 'Trong kho lưu trữ',
  liquidated: 'Đã thanh lý',
};

router.get('/api/finance/assets', (req, res) => {
  const sql = `
    SELECT * FROM fixed_assets 
    ORDER BY 
      CASE 
        WHEN id LIKE 'TS-%' THEN CAST(SUBSTR(id, 4) AS INTEGER)
        ELSE 9999 
      END ASC,
      created_at ASC
  `;
  db.all(sql, [], (err, rows) => {
    if (err) {
      console.error('Lỗi truy vấn fixed_assets:', err);
      return res.status(500).json({ error: err.message });
    }
    if (!rows || rows.length === 0) return res.json([]);

    const formatted = rows.map((r) => {
      const orig = Number(r.original_price) || 0;
      let resVal = Number(r.residual_value);
      if (isNaN(resVal) || (resVal === 0 && orig > 0 && (!r.accumulated_depreciation || r.accumulated_depreciation === 0))) {
        resVal = orig;
      }
      const accDep = Number(r.accumulated_depreciation) || Math.max(0, orig - resVal);

      return {
        id: r.id,
        code: r.code,
        name: r.name,
        category: r.category || 'machinery',
        categoryLabel: r.category_label || categoryLabelMap[r.category] || 'Tài sản cố định khác',
        originalPrice: orig,
        residualValue: resVal,
        accumulatedDepreciation: accDep,
        department: r.department || 'Bộ phận sản xuất',
        departmentKey: r.department_key || '',
        managerName: r.manager_name || '',
        status: r.status || 'active',
        statusLabel: r.status_label || statusLabelMap[r.status] || 'Đang sử dụng',
        serialNumber: r.serial_number || '',
        purchasedDate: r.purchased_date || '01/10/2026',
        depreciationMonths: Number(r.depreciation_months) || 60,
        depreciationStartDate: r.depreciation_start_date || r.purchased_date || '01/10/2026',
        maintenanceCycle: r.maintenance_cycle || '6 tháng',
        warrantyExpireDate: r.warranty_expire_date || '',
        notes: r.notes || '',
        accountCode: r.account_code || '211',
        depreciationAccountCode: r.depreciation_account_code || '2141',
      };
    });

    res.json(formatted);
  });
});

const upsertFixedAsset = (item, callback) => {
  if (!item || !item.name) return callback(null);
  const id = item.id || `TS-${Date.now().toString().slice(-4)}`;
  const code = item.code || `TS-${Date.now().toString().slice(-4)}`;
  const origPrice = Number(item.originalPrice !== undefined ? item.originalPrice : (item.giaTriMua || 0));
  const resVal = Number(item.residualValue !== undefined ? item.residualValue : (item.giaTriConLai !== undefined ? item.giaTriConLai : origPrice));
  const accDep = Number(item.accumulatedDepreciation !== undefined ? item.accumulatedDepreciation : Math.max(0, origPrice - resVal));
  const cat = item.category || item.loai || 'machinery';
  const catLabel = item.categoryLabel || categoryLabelMap[cat] || 'Tài sản cố định khác';
  const status = item.status || 'active';
  const statusLabel = item.statusLabel || statusLabelMap[status] || 'Đang sử dụng';

  const sql = `
    INSERT OR REPLACE INTO fixed_assets (
      id, code, name, category, category_label, original_price, residual_value,
      accumulated_depreciation, department, department_key, manager_name, status,
      status_label, serial_number, purchased_date, depreciation_months,
      depreciation_start_date, maintenance_cycle, warranty_expire_date, notes,
      account_code, depreciation_account_code, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `;

  db.run(sql, [
    id, code, item.name, cat, catLabel, origPrice, resVal,
    accDep, item.department || 'Bộ phận sản xuất', item.departmentKey || '',
    item.managerName || '', status, statusLabel, item.serialNumber || '',
    item.purchasedDate || '01/10/2026', Number(item.depreciationMonths) || 60,
    item.depreciationStartDate || item.purchasedDate || '01/10/2026',
    item.maintenanceCycle || '6 tháng', item.warrantyExpireDate || '',
    item.notes || '', item.accountCode || '211', item.depreciationAccountCode || '2141'
  ], function(err) {
    callback(err, id);
  });
};

router.post('/api/finance/assets', (req, res) => {
  const body = req.body;
  if (!body) return res.status(400).json({ error: 'Dữ liệu không hợp lệ' });

  if (Array.isArray(body)) {
    let completed = 0;
    let hasError = false;
    if (body.length === 0) return res.json({ success: true, count: 0 });

    body.forEach((item) => {
      upsertFixedAsset(item, (err) => {
        if (err && !hasError) {
          hasError = true;
          return res.status(500).json({ error: err.message });
        }
        completed++;
        if (completed === body.length && !hasError) {
          res.json({ success: true, count: body.length });
        }
      });
    });
  } else {
    upsertFixedAsset(body, (err, id) => {
      if (err) return res.status(500).json({ error: err.message });
      res.status(201).json({ success: true, id, message: 'Đã lưu tài sản cố định thành công' });
    });
  }
});

router.put('/api/finance/assets/:id', (req, res) => {
  const id = req.params.id;
  const item = { ...req.body, id };
  upsertFixedAsset(item, (err) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true, id, message: 'Đã cập nhật tài sản cố định thành công' });
  });
});

router.delete('/api/finance/assets/:id', (req, res) => {
  const targetId = req.params.id;
  db.run('DELETE FROM fixed_assets WHERE id = ? OR code = ?', [targetId, targetId], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true, message: 'Đã xóa tài sản cố định thành công' });
  });
});

// ==========================================
// API BÁO CÁO TÀI CHÍNH TỰ ĐỘNG (FINANCIAL REPORTS ENGINE)
// Thông tư 200/2014/TT-BTC: B01-DN, B02-DN, B03-DN & 12 Chỉ số tài chính
// ==========================================

// 1. Tính toán và lấy báo cáo tài chính tự động theo kỳ
router.get('/api/finance/reports', async (req, res) => {
  try {
    const period = req.query.period || getCurrentDefaultPeriod();
    const report = await computeFinancialReportsDynamic(db, period);
    res.json(report);
  } catch (err) {
    console.error('Error computing financial report:', err);
    res.status(500).json({ error: err.message });
  }
});

// 2. Chốt sổ và Bút toán kết chuyển cuối kỳ (Period-End Closing)
router.post('/api/finance/reports/close-period', async (req, res) => {
  try {
    const period = req.body.period || getCurrentDefaultPeriod();
    const report = await computeFinancialReportsDynamic(db, period);
    const entryCode = `KC-${period.replace('-', '')}`;
    const description = `Bút toán kết chuyển doanh thu, chi phí xác định kết quả kinh doanh kỳ ${report.periodLabel}`;

    // Lưu bút toán kết chuyển vào Sổ nhật ký chung
    db.run(`
      INSERT OR REPLACE INTO accounting_journal_entries (
        id, entry_number, entry_date, document_date, reference_code, source_module, source_label,
        description, total_amount, status, status_label, created_at, updated_at
      ) VALUES (?, ?, CURRENT_DATE, CURRENT_DATE, ?, 'CLOSING', 'Kết chuyển cuối kỳ', ?, ?, 'posted', 'Đã ghi sổ', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `, [`CLOSING-${period}`, entryCode, entryCode, description, report.summaryCards.netProfit], (err) => {
      if (err) {
        console.warn('Note: Could not insert into accounting_journal_entries:', err.message);
      }
      res.json({
        success: true,
        message: `Đã thực hiện bút toán kết chuyển và chốt sổ thành công cho ${report.periodLabel}`,
        entryCode,
        period,
        netProfit: report.summaryCards.netProfit,
        report,
      });
    });
  } catch (err) {
    console.error('Error closing financial period:', err);
    res.status(500).json({ error: err.message });
  }
});

// 3. Lấy dữ liệu khai báo số dư đầu kỳ (Opening Balances Declaration)
router.get('/api/finance/initial-declaration', (req, res) => {
  const period = req.query.period || getCurrentDefaultPeriod();
  db.get('SELECT data_json, updated_at FROM financial_initial_declarations WHERE period = ?', [period], (err, row) => {
    if (err) {
      console.error('Error fetching initial declaration:', err);
      return res.status(500).json({ error: err.message });
    }
    if (row && row.data_json) {
      try {
        const parsed = JSON.parse(row.data_json);
        return res.json({ success: true, period, data: parsed, updatedAt: row.updated_at });
      } catch (parseErr) {
        console.error('JSON parse error:', parseErr);
      }
    }
    // Trả về mặc định nếu chưa lưu
    res.json({ success: true, period, data: null });
  });
});

// 4. Lưu / cập nhật dữ liệu khai báo số dư đầu kỳ
router.post('/api/finance/initial-declaration', (req, res) => {
  const { period = getCurrentDefaultPeriod(), data } = req.body;
  if (!data) {
    return res.status(400).json({ success: false, message: 'Dữ liệu khai báo không hợp lệ' });
  }
  const dataJson = JSON.stringify(data);
  db.run(`
    INSERT OR REPLACE INTO financial_initial_declarations (period, data_json, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
  `, [period, dataJson], function (err) {
    if (err) {
      console.error('Error saving initial declaration:', err);
      return res.status(500).json({ success: false, error: err.message });
    }
    res.json({
      success: true,
      message: `Đã lưu thành công dữ liệu khai báo số dư đầu kỳ ${period}`,
      period,
    });
  });
});

// ==========================================

// ==========================================

// 1. Lấy danh sách công nợ phải thu (Receivables) - Liên kết trực tiếp với bảng khách hàng (customers)
router.get('/api/debts/receivables', (req, res) => {
  const sql = `
    SELECT 
      d.id,
      d.code,
      COALESCE(c.id, d.customer_id) as customer_id,
      COALESCE(c.name, d.customer_name) as customer_name,
      COALESCE(c.address, d.customer_address) as customer_address,
      COALESCE(c.code, '') as customer_code,
      COALESCE(c.phone, '') as customer_phone,
      COALESCE(cust.daiDien, '') as representative_name,
      COALESCE(cust.chucVu, '') as representative_role,
      d.project_name,
      d.contract_value,
      d.paid_amount,
      d.remaining_amount,
      d.due_date,
      d.status,
      d.status_label,
      d.manager_name,
      d.notes,
      d.entries_json
    FROM debt_receivables d
    LEFT JOIN customers c ON d.customer_id = c.id
    LEFT JOIN Customer cust ON (d.customer_id = cust.id OR cust.name = d.customer_name)
    GROUP BY d.id
    ORDER BY d.created_at DESC
  `;
  db.all(sql, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    const formatted = rows.map((r) => {
      let entries = [];
      try {
        const rawEntries = JSON.parse(r.entries_json || '[]');
        const stagesOnly = (rawEntries || []).filter((e) => !e.code?.startsWith('PT-'));
        entries = stagesOnly.map((e, idx) => {
          const cVal = Number(e.contractValue !== undefined ? e.contractValue : (e.amount || 0));
          const pAmt = Number(e.paidAmount || 0);
          const rAmt = Number(e.remainingAmount !== undefined ? e.remainingAmount : (cVal - pAmt));
          const stagePct = e.percentage ? ` (${e.percentage}%)` : '';
          const stageTitle = e.title || (e.stage ? `${e.stage}: ${e.name || 'Thanh toán'}${stagePct}` : `Đợt ${idx + 1}: Khoản nợ theo hợp đồng`);
          
          let calcDueDate = e.dueDate || e.due_date || r.due_date || '18/11/2026';
          if (typeof calcDueDate === 'string' && (calcDueDate.includes('sau ký') || calcDueDate.includes('thương thảo'))) {
            calcDueDate = idx === 0 ? '24/10/2026' : (r.due_date || '18/11/2026');
          }

          return {
            id: e.id || `ent-${r.code}-${idx + 1}`,
            code: e.code || `${r.code}-D${idx + 1}`,
            title: stageTitle,
            date: e.date || '19/10/2026',
            time: e.time || '08:30',
            contractValue: cVal,
            paidAmount: pAmt,
            dueDate: calcDueDate,
            remainingAmount: rAmt,
            status: e.status || (rAmt <= 0 ? 'completed' : 'ontime'),
            statusLabel: e.statusLabel || (rAmt <= 0 ? 'Đã thu đủ' : (pAmt > 0 ? 'Thu một phần' : (idx === 0 ? 'Chờ thanh toán' : 'Chưa tới hạn'))),
            payments: e.payments || [],
            items: e.items || [],
          };
        });
      } catch (e) {
        entries = [];
      }
      return {
        id: r.id,
        code: r.code,
        customerId: r.customer_id,
        customerName: r.customer_name,
        customerAddress: r.customer_address || '',
        customerCode: r.customer_code || '',
        customerPhone: r.customer_phone || '',
        representativeName: r.representative_name || '',
        representativeRole: r.representative_role || '',
        projectName: r.project_name || '',
        contractValue: Number(r.contract_value) || 0,
        paidAmount: Number(r.paid_amount) || 0,
        remainingAmount: Number(r.remaining_amount) || 0,
        dueDate: r.due_date || '',
        status: r.status || 'ontime',
        statusLabel: r.status_label || 'Trong hạn thanh toán',
        managerName: r.manager_name || '',
        notes: r.notes || '',
        entries,
      };
    });
    res.json(formatted);
  });
});

// Tra cứu danh sách hàng hoá chi tiết theo mã đơn hàng hoặc mã chứng từ phát sinh (kể cả hàng bán trả lại)
router.get('/api/debts/order-items/:code', (req, res) => {
  const code = String(req.params.code || '').trim();
  const sql = `
    SELECT 
      soi.id,
      soi.tenHang,
      soi.soLuong,
      soi.donGia,
      soi.thanhTien,
      COALESCE(soi.donViTinh, 'Bộ') as donViTinh,
      soi.dinhMucId,
      soi.ghiChu,
      ii.code as inventoryCode,
      ii.tenHang as inventoryName
    FROM SaleOrderItem soi
    LEFT JOIN SaleOrder so ON soi.saleOrderId = so.id
    LEFT JOIN InventoryItem ii ON soi.inventoryItemId = ii.id
    WHERE so.code = ? OR soi.saleOrderId = ?
    ORDER BY soi.rowid ASC
  `;
  db.all(sql, [code, code], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    if (rows && rows.length > 0) {
      return res.json({ success: true, items: rows });
    }

    // Kiểm tra đơn mua hàng (PurchaseOrderItem / PurchaseOrder) cho Nhà cung cấp
    const poSql = `
      SELECT 
        poi.id,
        poi.tenHang,
        poi.soLuong,
        poi.donGia,
        poi.thanhTien,
        COALESCE(poi.donVi, 'cái') as donViTinh,
        poi.dinhMucId,
        poi.ghiChu,
        ii.code as inventoryCode,
        ii.tenHang as inventoryName
      FROM PurchaseOrderItem poi
      LEFT JOIN PurchaseOrder po ON poi.purchaseOrderId = po.id
      LEFT JOIN InventoryItem ii ON poi.inventoryItemId = ii.id
      WHERE po.code = ? OR poi.purchaseOrderId = ? OR po.code LIKE ? OR poi.purchaseOrderId LIKE ?
      ORDER BY poi.rowid ASC
    `;
    db.all(poSql, [code, code, `%${code}%`, `%${code}%`], (poErr, poRows) => {
      if (!poErr && poRows && poRows.length > 0) {
        return res.json({ success: true, items: poRows });
      }

      // Kiểm tra thêm trong entries_json của debt_payables hoặc debt_receivables
      db.all("SELECT entries_json FROM debt_payables WHERE entries_json LIKE ? LIMIT 5", [`%${code}%`], (dpErr, dpRows) => {
        if (!dpErr && dpRows && dpRows.length > 0) {
          for (const dpRow of dpRows) {
            try {
              const entries = JSON.parse(dpRow.entries_json || '[]');
              const matched = entries.find((e) => e.code === code || e.code?.includes(code));
              if (matched && Array.isArray(matched.items) && matched.items.length > 0) {
                return res.json({ success: true, items: matched.items });
              }
            } catch {}
          }
        }

        // Fallback: kiểm tra QualityInspection.metadata (khi PurchaseOrder gốc đã bị xóa/lưu trữ nhưng biên bản IQC vẫn lưu danh sách hàng hóa)
        db.get(
          `SELECT metadata FROM QualityInspection WHERE metadata LIKE ? OR code LIKE ? LIMIT 1`,
          [`%${code}%`, `%${code}%`],
          (qiErr, qiRow) => {
            if (!qiErr && qiRow?.metadata) {
              try {
                const meta = JSON.parse(qiRow.metadata);
                if (Array.isArray(meta?.items) && meta.items.length > 0) {
                  const invIds = meta.items.map((it) => it.inventoryItemId).filter(Boolean);
                  const enrichAndReturn = (invMap) => {
                    const mapped = meta.items.map((it, idx) => {
                      const inv = invMap.get(it.inventoryItemId);
                      const qty = Number(it.quantity || it.soLuong) || 1;
                      const price = Number(it.donGia || it.price || inv?.giaNhap || inv?.giaVon || 0);
                      const total = Number(it.thanhTien || it.total) || (qty * price);
                      return {
                        id: it.id || `${code}-qi-${idx}`,
                        tenHang: it.productName || it.tenHang || inv?.tenHang || 'Hàng hóa',
                        soLuong: qty,
                        donGia: price,
                        thanhTien: total,
                        donViTinh: it.unit || it.donViTinh || inv?.donVi || 'cái',
                        inventoryCode: it.model || inv?.code || '',
                        inventoryName: inv?.tenHang || it.productName || '',
                      };
                    });
                    return res.json({ success: true, items: mapped });
                  };
                  if (invIds.length > 0) {
                    const placeholders = invIds.map(() => '?').join(',');
                    return db.all(
                      `SELECT id, code, tenHang, donVi, giaNhap, giaVon FROM InventoryItem WHERE id IN (${placeholders})`,
                      invIds,
                      (_invErr, invRows) => {
                        const invMap = new Map((invRows || []).map((r) => [r.id, r]));
                        return enrichAndReturn(invMap);
                      }
                    );
                  }
                  return enrichAndReturn(new Map());
                }
              } catch {}
            }

      // Trường hợp 1: Mã hàng trả lại / biên bản lỗi (ERR-...)
    if (code.startsWith('ERR-')) {
      const qSql = `SELECT metadata, notes FROM QualityInspection WHERE notes LIKE ? OR metadata LIKE ? LIMIT 1`;
      db.get(qSql, [`%${code}%`, `%${code}%`], (qErr, qRow) => {
        let metaObj = {};
        if (qRow && qRow.metadata) {
          try { metaObj = JSON.parse(qRow.metadata); } catch {}
        }
        const debtSql = `SELECT amount, paidAmount FROM Debt WHERE referenceId = ? OR description LIKE ? LIMIT 1`;
        db.get(debtSql, [code, `%${code}%`], (dErr, dRow) => {
          const retAmount = Number(dRow?.paidAmount || dRow?.amount || 1311368);
          const retQty = Number(metaObj.quantity || 1);
          const retPrice = Math.round(retAmount / retQty);
          const prodName = metaObj.productName || 'Sen tắm nóng lạnh Voriger VG-02S';
          const prodCode = metaObj.productCode || 'VG-02S';

          return res.json({
            success: true,
            isReturn: true,
            items: [
              {
                id: `ret-${code}`,
                tenHang: prodName,
                soLuong: retQty,
                donGia: retPrice,
                thanhTien: retAmount,
                donViTinh: 'Bộ',
                inventoryCode: prodCode,
                ghiChu: 'Hàng bán trả lại theo biên bản kiểm định chất lượng',
              }
            ]
          });
        });
      });
      return;
    }

    // Trường hợp 2: Kiểm tra Task xem có bóc tách linh kiện / sản phẩm của đơn này không (VD: DBH-20261108-01)
    const taskSql = `SELECT actualResult, description FROM Task WHERE title LIKE ? OR description LIKE ? LIMIT 1`;
    db.get(taskSql, [`%${code}%`, `%${code}%`], (tErr, tRow) => {
      if (tRow && tRow.actualResult) {
        try {
          const parsed = JSON.parse(tRow.actualResult);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const mapped = parsed.map((item, i) => {
              const q = Number(item.soLuongDat || item.soLuong || 1);
              const p = Number(item.donGia || 0);
              return {
                id: item.id || `task-item-${i}`,
                tenHang: item.tenHang || item.productName || 'Sản phẩm theo đơn',
                soLuong: q,
                donGia: p,
                thanhTien: Number(item.thanhTien || (q * p)),
                donViTinh: item.donVi || item.donViTinh || 'Bộ',
                inventoryCode: item.code || item.productCode || '',
                dinhMucId: item.dinhMucId || '',
                ghiChu: item.ghiChu || '',
              };
            });
            return res.json({ success: true, items: mapped });
          }
        } catch {}
      }
      return res.json({ success: true, items: [] });
    });
  });
  });
  });
});
});

// 1b. Cấu hình mốc tuổi nợ (Đến hạn, Quá hạn) để xác định trạng thái các khoản nợ
router.get('/api/debts/aging-config', (req, res) => {
  db.get("SELECT value FROM system_settings WHERE key = 'debt_aging_config'", (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (row && row.value) {
      try {
        return res.json(JSON.parse(row.value));
      } catch (e) {}
    }
    res.json({
      dueSoonDays: 7,
      overdueWarningDays: 30,
      badDebtDays: 90,
      autoUpdateStatus: true,
    });
  });
});

router.post('/api/debts/aging-config', (req, res) => {
  const config = req.body || {};
  const valStr = JSON.stringify(config);
  db.run(
    "INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('debt_aging_config', ?, CURRENT_TIMESTAMP)",
    [valStr],
    (err) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true, config });
    }
  );
});

// Thêm / Cập nhật công nợ phải thu - Lưu liên kết customer_id và hỗ trợ điều chỉnh Dư nợ đầu kỳ bền vững trong bảng Debt
router.post('/api/debts/receivables', async (req, res) => {
  const b = req.body || {};
  const id = b.id || `REC-${Date.now()}`;
  const code = b.code || `HD-${Date.now().toString().slice(-6)}`;
  const entriesJson = JSON.stringify(b.entries || []);
  const contractVal = Number(b.contractValue) || 0;
  const paid = Number(b.paidAmount) || 0;
  const remain = Number(b.remainingAmount !== undefined ? b.remainingAmount : contractVal - paid);
  const custId = b.customerId || b.customer_id || null;
  const custName = String(b.customerName || '').trim();

  try {
    // Nếu có yêu cầu điều chỉnh Dư nợ đầu kỳ, cập nhật trực tiếp bảng Prisma "Debt" rồi đồng bộ lại
    if (b.adjustOpeningBalance) {
      const openingBal = Math.max(0, Math.round(Number(b.openingBalance) || 0));
      const parsedOpDate = parseAccountingDateTime(b.openingDate);
      const opNoteBase = String(b.openingNote || 'Dư nợ đầu kỳ kết chuyển').trim();
      const nowEpoch = Date.now();
      const cleanFirstPart = custName.split('–')[0].split(' - ')[0].trim().toLowerCase();

      const existingOp = await new Promise((resolve) => {
        db.get(
          `SELECT * FROM "Debt"
           WHERE "type" IN ('RECEIVABLE', 'phai-thu')
             AND (LOWER(COALESCE("referenceId", '')) LIKE '%dư nợ%' OR LOWER(COALESCE("referenceId", '')) LIKE '%đầu kỳ%')
             AND (
               (? IS NOT NULL AND ? != '' AND "customerId" = ?)
               OR LOWER(TRIM(COALESCE("partnerName", ''))) = LOWER(?)
               OR (? != '' AND LOWER(TRIM(COALESCE("partnerName", ''))) = ?)
             )
           ORDER BY "createdAt" ASC
           LIMIT 1`,
          [custId, custId, custId, custName, cleanFirstPart, cleanFirstPart],
          (err, row) => resolve(err ? null : row)
        );
      });

      if (existingOp) {
        const oldDesc = String(existingOp.description || '');
        const logsIdx = oldDesc.indexOf('[PAYMENT_LOGS]:');
        const preservedLogs = logsIdx >= 0 ? `\n\n${oldDesc.slice(logsIdx)}` : '';
        const nextDesc = `${opNoteBase}${preservedLogs}`;
        const existingPaid = Number(existingOp.paidAmount) || 0;
        const nextStatus =
          openingBal <= existingPaid ? 'PAID' : existingPaid > 0 ? 'PARTIAL' : 'UNPAID';

        await new Promise((resolve, reject) => {
          db.run(
            `UPDATE "Debt"
             SET "amount" = ?, "description" = ?, "dueDate" = ?, "createdAt" = ?, "status" = ?, "updatedAt" = ?
             WHERE "id" = ?`,
            [openingBal, nextDesc, parsedOpDate.epochMs, parsedOpDate.epochMs, nextStatus, nowEpoch, existingOp.id],
            (err) => (err ? reject(err) : resolve())
          );
        });
      } else if (openingBal > 0) {
        const newOpId = `debt-op-${Date.now()}`;
        await new Promise((resolve, reject) => {
          db.run(
            `INSERT INTO "Debt" (
              "id", "type", "customerId", "partnerName", "amount", "paidAmount",
              "dueDate", "status", "description", "referenceId", "createdAt", "updatedAt"
            ) VALUES (?, 'RECEIVABLE', ?, ?, ?, 0, ?, 'UNPAID', ?, 'Dư nợ đầu kỳ', ?, ?)`,
            [
              newOpId,
              custId,
              custName || 'Khách hàng',
              openingBal,
              parsedOpDate.epochMs,
              opNoteBase,
              parsedOpDate.epochMs,
              nowEpoch,
            ],
            (err) => (err ? reject(err) : resolve())
          );
        });
      }

      await syncPrismaFinanceToAccountingTables(db);

      // Cập nhật thêm các trường thông tin phụ (địa chỉ, hạn thanh toán, ghi chú) trên dòng debt_receivables sau sync
      await new Promise((resolve) => {
        db.run(
          `UPDATE debt_receivables
           SET customer_address = COALESCE(NULLIF(?, ''), customer_address),
               due_date = COALESCE(NULLIF(?, ''), due_date),
               notes = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE (customer_id IS NOT NULL AND customer_id = ?) OR LOWER(TRIM(customer_name)) = LOWER(?) OR id = ?`,
          [b.customerAddress || '', b.dueDate || '', b.notes || '', custId, custName, id],
          () => resolve()
        );
      });

      res.json({ success: true, id, message: 'Đã cập nhật công nợ & điều chỉnh dư nợ đầu kỳ thành công' });
      return;
    }

    const sql = `
      INSERT OR REPLACE INTO debt_receivables (
        id, code, customer_id, customer_name, customer_address, project_name,
        contract_value, paid_amount, remaining_amount, due_date,
        status, status_label, manager_name, notes, entries_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `;
    const params = [
      id, code, custId, custName, b.customerAddress || '', b.projectName || '',
      contractVal, paid, remain, b.dueDate || '',
      b.status || (remain <= 0 ? 'completed' : 'ontime'),
      b.statusLabel || (remain <= 0 ? 'Đã thu đủ' : 'Trong hạn thanh toán'),
      b.managerName || '', b.notes || '', entriesJson
    ];

    db.run(sql, params, function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true, id, message: 'Đã lưu công nợ phải thu thành công' });
      syncAllSubledgersToJournal(db).catch((e) => console.warn('Lỗi auto-sync journal sau khi lưu phải thu:', e.message));
    });
  } catch (err) {
    console.error('Lỗi POST /api/debts/receivables:', err);
    res.status(500).json({ error: err.message || 'Lỗi lưu công nợ phải thu' });
  }
});

// Helper phân tích chuỗi ngày giờ hạch toán VN ("HH:mm DD/MM/YYYY", "DD/MM/YYYY", "YYYY-MM-DD...")
// trả về { dateStr: 'DD/MM/YYYY', timeStr: 'HH:mm', epochMs: number } theo múi giờ Việt Nam (+07:00)
function parseAccountingDateTime(raw) {
  const now = new Date();
  const vnNow = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const fallbackHH = String(vnNow.getUTCHours()).padStart(2, '0');
  const fallbackMI = String(vnNow.getUTCMinutes()).padStart(2, '0');
  const fallbackDD = String(vnNow.getUTCDate()).padStart(2, '0');
  const fallbackMM = String(vnNow.getUTCMonth() + 1).padStart(2, '0');
  const fallbackYYYY = vnNow.getUTCFullYear();

  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    return {
      dateStr: `${fallbackDD}/${fallbackMM}/${fallbackYYYY}`,
      timeStr: `${fallbackHH}:${fallbackMI}`,
      epochMs: now.getTime(),
    };
  }

  const trimmed = raw.trim();
  let dd;
  let mm;
  let yyyy;
  let hh = Number(fallbackHH);
  let mi = Number(fallbackMI);

  const timeFirst = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s+(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const dateFirst = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?)?$/);
  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::\d{2})?)?/);

  if (timeFirst) {
    hh = Number(timeFirst[1]);
    mi = Number(timeFirst[2]);
    dd = Number(timeFirst[3]);
    mm = Number(timeFirst[4]);
    yyyy = Number(timeFirst[5]);
  } else if (dateFirst) {
    dd = Number(dateFirst[1]);
    mm = Number(dateFirst[2]);
    yyyy = Number(dateFirst[3]);
    if (dateFirst[4] !== undefined) hh = Number(dateFirst[4]);
    if (dateFirst[5] !== undefined) mi = Number(dateFirst[5]);
  } else if (isoMatch) {
    yyyy = Number(isoMatch[1]);
    mm = Number(isoMatch[2]);
    dd = Number(isoMatch[3]);
    if (isoMatch[4] !== undefined) hh = Number(isoMatch[4]);
    if (isoMatch[5] !== undefined) mi = Number(isoMatch[5]);
  } else {
    return {
      dateStr: `${fallbackDD}/${fallbackMM}/${fallbackYYYY}`,
      timeStr: `${fallbackHH}:${fallbackMI}`,
      epochMs: now.getTime(),
    };
  }

  const epochMs = Date.UTC(yyyy, mm - 1, dd, hh - 7, mi, 0);
  if (Number.isNaN(epochMs)) {
    return {
      dateStr: `${fallbackDD}/${fallbackMM}/${fallbackYYYY}`,
      timeStr: `${fallbackHH}:${fallbackMI}`,
      epochMs: now.getTime(),
    };
  }

  return {
    dateStr: `${String(dd).padStart(2, '0')}/${String(mm).padStart(2, '0')}/${yyyy}`,
    timeStr: `${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')}`,
    epochMs,
  };
}

// Ghi nhận thanh toán thu nợ khách hàng (nhóm vào đợt thanh toán tương ứng)
router.post('/api/debts/receivables/:id/payments', (req, res) => {
  const { id } = req.params;
  const {
    amount,
    receiptCode,
    date,
    paymentDate,
    method,
    paymentMethod,
    note,
    paymentNote,
    stageId,
    stageCode,
    debitAccount,
    creditAccount,
    bankAccount,
    bankRef,
    payerName,
    payerAddress,
    accountant,
    originalDocsCount,
  } = req.body;
  const payAmt = Number(amount) || 0;
  const actualMethod = paymentMethod || method || 'Chuyển khoản';
  const actualNote = paymentNote || note || '';
  const parsedPayDate = parseAccountingDateTime(paymentDate || date);
  const actualDate = parsedPayDate.dateStr;
  const actualTime = parsedPayDate.timeStr;
  const isBank = actualMethod.toLowerCase().includes('khoản') || actualMethod.toLowerCase().includes('ngân hàng');
  const actualDebit = debitAccount || (isBank ? '1121' : '1111');
  const actualCredit = creditAccount || '131';

  db.get('SELECT * FROM debt_receivables WHERE id = ?', [id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: 'Không tìm thấy khoản công nợ' });

    let entries = [];
    try { entries = JSON.parse(row.entries_json || '[]'); } catch {}

    // Lọc bỏ các mục PT rời rạc nếu có
    entries = entries.filter((e) => !e.code?.startsWith('PT-'));

    // Tìm đợt thanh toán đích để nhóm thanh toán vào đợt đó
    let targetStage = null;
    if (stageId) {
      targetStage = entries.find((e) => e.id === stageId);
    } else if (stageCode) {
      targetStage = entries.find((e) => e.code === stageCode);
    }
    if (!targetStage) {
      targetStage = entries.find((e) => (e.remainingAmount === undefined || e.remainingAmount > 0));
    }
    if (!targetStage && entries.length > 0) {
      targetStage = entries[0];
    }

    const isCustomerAdvance =
      Boolean(req.body.isAdvance) ||
      Number(row.contract_value || 0) === 0 ||
      entries.length === 0 ||
      actualNote.toLowerCase().includes('ứng trước') ||
      actualNote.toLowerCase().includes('trả trước') ||
      actualNote.toLowerCase().includes('đặt cọc');

    const resolvedVCode = receiptCode || `PT-${Date.now().toString().slice(-6)}`;
    const payRecord = {
      id: `PAY-${Date.now()}`,
      code: resolvedVCode,
      receiptCode: resolvedVCode,
      title:
        actualNote ||
        (isCustomerAdvance
          ? `Khách hàng trả tiền trước (Ứng trước) - ${row.customer_name || ''}`
          : `Thu tiền khách hàng theo phiếu ${resolvedVCode}`),
      date: actualDate,
      time: actualTime,
      amount: payAmt,
      method: actualMethod,
      note: actualNote,
      isAdvance: isCustomerAdvance,
      type: 'receipt',
      typeLabel: isCustomerAdvance ? 'Khách trả trước' : 'Phiếu thu',
      debitAccount: actualDebit,
      creditAccount: actualCredit,
      bankAccount: bankAccount || '',
      bankRef: bankRef || '',
      payerName: payerName || row.customer_name || '',
      payerAddress: payerAddress || row.customer_address || '',
      accountant: accountant || 'Phạm Thu Hằng (Kế toán thanh toán)',
      originalDocsCount: originalDocsCount || '',
    };

    if (!targetStage) {
      targetStage = {
        id: `STG-ADV-${Date.now()}`,
        code: `UT-${resolvedVCode}`,
        title: isCustomerAdvance
          ? `Khách hàng trả tiền trước / Ứng trước (${resolvedVCode})`
          : `Đợt thu tiền (${resolvedVCode})`,
        date: actualDate,
        time: actualTime,
        contractValue: 0,
        paidAmount: 0,
        remainingAmount: 0,
        dueDate: actualDate,
        status: 'completed',
        statusLabel: isCustomerAdvance ? 'Khách ứng trước' : 'Đã thu đủ',
        isAdvance: isCustomerAdvance,
        items: [],
        payments: [],
      };
      entries.push(targetStage);
    }

    if (targetStage) {
      targetStage.payments = targetStage.payments || [];
      targetStage.payments.push(payRecord);
      targetStage.paidAmount = (Number(targetStage.paidAmount) || 0) + payAmt;
      const stageVal = Number(targetStage.contractValue !== undefined ? targetStage.contractValue : (targetStage.amount || 0));
      targetStage.remainingAmount = Math.max(0, stageVal - targetStage.paidAmount);
      targetStage.status = targetStage.remainingAmount <= 0 ? 'completed' : 'partial';
      targetStage.statusLabel = isCustomerAdvance && stageVal === 0
        ? 'Khách ứng trước'
        : targetStage.remainingAmount <= 0
          ? 'Đã thu đủ'
          : 'Thu một phần';
    }

    const newPaid = entries.reduce((sum, s) => sum + (Number(s.paidAmount) || 0), 0);
    const contractVal = Number(row.contract_value) || 0;
    const newRemaining = Math.max(0, contractVal - newPaid);
    const newStatus = newRemaining <= 0 ? 'completed' : (newPaid > 0 ? 'in_progress' : 'ontime');
    const newStatusLabel = isCustomerAdvance && contractVal === 0
      ? 'Khách ứng trước'
      : newRemaining <= 0
        ? 'Đã thu đủ'
        : newPaid > 0
          ? 'Đang thu'
          : 'Trong hạn thanh toán';

    // Lưu đồng thời vào bảng Prisma Debt để đồng bộ bền vững khi syncPrismaFinanceToAccountingTables chạy
    const nowEpoch = Date.now();
    const recordEpoch = parsedPayDate.epochMs;
    db.run(
      `INSERT OR REPLACE INTO "Debt" (
        "id", "type", "customerId", "partnerName", "amount", "paidAmount",
        "dueDate", "status", "description", "referenceId", "createdAt", "updatedAt"
      ) VALUES (?, 'RECEIVABLE', ?, ?, 0, ?, ?, 'PAID', ?, ?, ?, ?)`,
      [
        `debt-rec-${resolvedVCode}`,
        row.customer_id || null,
        row.customer_name || payerName || 'Khách hàng',
        payAmt,
        recordEpoch,
        payRecord.title,
        resolvedVCode,
        recordEpoch,
        nowEpoch,
      ],
      () => {}
    );

    db.run(
      'UPDATE debt_receivables SET paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [newPaid, newRemaining, newStatus, newStatusLabel, JSON.stringify(entries), id],
      function(updateErr) {
        if (updateErr) return res.status(500).json({ error: updateErr.message });
        // Tự động ghi / cập nhật vào bảng financial_vouchers để sẵn sàng truy xuất lại
        const vCode = payRecord.code || payRecord.receiptCode;
        const notesStr = [
          bankAccount ? `TK Thụ hưởng: ${bankAccount}` : '',
          bankRef ? `Số GD/UNC: ${bankRef}` : '',
          originalDocsCount ? `Kèm theo: ${originalDocsCount}` : '',
          actualNote ? `Ghi chú: ${actualNote}` : '',
        ].filter(Boolean).join(' | ');

        const vSql = `
          INSERT INTO financial_vouchers (
            id, voucher_code, voucher_type, date, partner_type, partner_name, partner_code,
            payer_receiver_name, address, amount, reason, payment_method, debit_account,
            credit_account, reference_code, stage_title, notes, creator, accountant,
            cashier, director, has_stamp, status, updated_at
          ) VALUES (?, ?, 'receipt', ?, 'customer', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'completed', CURRENT_TIMESTAMP)
          ON CONFLICT(voucher_code) DO UPDATE SET
            date = excluded.date,
            amount = excluded.amount,
            partner_name = excluded.partner_name,
            payer_receiver_name = excluded.payer_receiver_name,
            address = excluded.address,
            reason = excluded.reason,
            payment_method = excluded.payment_method,
            debit_account = excluded.debit_account,
            credit_account = excluded.credit_account,
            reference_code = excluded.reference_code,
            stage_title = excluded.stage_title,
            notes = excluded.notes,
            accountant = excluded.accountant,
            updated_at = CURRENT_TIMESTAMP
        `;
        db.run(
          vSql,
          [
            payRecord.id || `VOUCH-${vCode}`,
            vCode,
            payRecord.date || new Date().toLocaleDateString('vi-VN'),
            row.customer_name || '',
            row.customer_id || '',
            payRecord.payerName || row.customer_name || '',
            payRecord.payerAddress || row.customer_address || '',
            payAmt,
            payRecord.title || payRecord.note || `Thu tiền khách hàng - ${targetStage ? targetStage.title : row.code}`,
            actualMethod,
            actualDebit,
            actualCredit,
            row.code || (targetStage ? targetStage.code : ''),
            targetStage ? targetStage.title : '',
            notesStr || (isBank ? 'Giấy báo Có ngân hàng / Ủy nhiệm chi' : '01 Chứng từ gốc'),
            'Phòng Tài chính - Kế toán',
            payRecord.accountant || 'Phòng Tài chính - Kế toán',
            '',
            'Lê Công Vụ',
          ],
          (vErr) => {
            if (vErr) console.warn('Lỗi ghi financial_vouchers từ thu nợ:', vErr.message);
          }
        );

        // Đồng bộ tăng số dư quỹ tiền mặt (TK 1111) hoặc ngân hàng (TK 1121) tương ứng với phiếu thu
        if (payAmt > 0 && (actualDebit === '1111' || actualDebit === '1121')) {
          if (actualDebit === '1111') {
            db.run(
              "UPDATE cash_and_bank_assets SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT id FROM cash_and_bank_assets WHERE type = 'cash' ORDER BY balance DESC LIMIT 1)",
              [payAmt],
              () => {}
            );
          } else {
            db.run(
              "UPDATE cash_and_bank_assets SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT id FROM cash_and_bank_assets WHERE type = 'bank' ORDER BY balance DESC LIMIT 1)",
              [payAmt],
              () => {}
            );
          }
        }

        res.json({
          id,
          code: row.code,
          customerId: row.customer_id,
          customerName: row.customer_name,
          customerAddress: row.customer_address || '',
          customerCode: row.customer_code || '',
          customerPhone: row.customer_phone || '',
          projectName: row.project_name || '',
          contractValue: contractVal,
          paidAmount: newPaid,
          remainingAmount: newRemaining,
          dueDate: row.due_date || '',
          managerName: row.manager_name || '',
          status: newStatus,
          statusLabel: newStatusLabel,
          notes: row.notes || '',
          entries,
          success: true,
          newPaid,
          newRemaining,
          message: 'Đã ghi nhận thanh toán công nợ thành công'
        });
        syncAllSubledgersToJournal(db).catch((e) => console.warn('Lỗi auto-sync journal sau khi thu nợ:', e.message));
      }
    );
  });
});

// Xóa chi tiết phiếu thu khách hàng (Hoàn tác công nợ, xóa voucher, xóa Debt và chuẩn hóa bộ máy kế toán)
router.delete('/api/debts/receipts/:code', async (req, res) => {
  try {
    const rawCode = decodeURIComponent(String(req.params.code || '')).trim();
    const { parentId, parentCode, entryId } = req.body || {};
    const targetCode = rawCode;
    const targetId = String(entryId || '').trim();

    if (!targetCode && !targetId) {
      return res.status(400).json({ error: 'Thiếu mã hoặc ID phiếu thu cần xóa' });
    }

    // 1. Tìm bản ghi debt_receivables chứa phiếu thu này
    let findQuery = `SELECT * FROM debt_receivables WHERE entries_json LIKE ? LIMIT 1`;
    let findParams = [`%${targetCode}%`];

    if (parentId || parentCode) {
      findQuery = `SELECT * FROM debt_receivables WHERE (id != '' AND id = ?) OR (code != '' AND code = ?) OR entries_json LIKE ? LIMIT 1`;
      findParams = [parentId || '', parentCode || '', `%${targetCode}%`];
    }

    db.get(findQuery, findParams, async (err, row) => {
      if (err) return res.status(500).json({ error: err.message });

      let updatedParent = null;
      let removedReceiptAmount = 0;

      if (row) {
        let entries = [];
        try {
          entries = JSON.parse(row.entries_json || '[]');
        } catch {}

        // Duyệt các entries và các sub-payments để tìm và xóa phiếu thu
        let foundAndRemoved = false;

        // Trường hợp 1: Nằm trong payments của một entry
        entries.forEach((entryItem) => {
          if (Array.isArray(entryItem.payments)) {
            const beforeCount = entryItem.payments.length;
            const keptPayments = [];
            entryItem.payments.forEach((p) => {
              const pCode = String(p.code || p.receiptCode || '').trim();
              const pId = String(p.id || '').trim();
              if ((targetCode && pCode === targetCode) || (targetId && pId === targetId)) {
                removedReceiptAmount += Number(p.amount ?? p.paidAmount) || 0;
                foundAndRemoved = true;
              } else {
                keptPayments.push(p);
              }
            });

            if (keptPayments.length !== beforeCount) {
              entryItem.payments = keptPayments;
              // Tính lại paidAmount của đợt này
              const stagePaid = keptPayments.reduce((acc, p) => acc + (Number(p.amount ?? p.paidAmount) || 0), 0);
              entryItem.paidAmount = stagePaid;
              const stageVal = Number(entryItem.contractValue !== undefined ? entryItem.contractValue : (entryItem.amount || 0));
              entryItem.remainingAmount = Math.max(0, stageVal - stagePaid);
              entryItem.status = entryItem.remainingAmount <= 0 ? 'completed' : stagePaid > 0 ? 'partial' : 'ontime';
              entryItem.statusLabel = entryItem.remainingAmount <= 0 ? 'Đã thu đủ' : stagePaid > 0 ? 'Thu một phần' : 'Chờ thanh toán';
            }
          }
        });

        // Trường hợp 2: Bản thân entry là một phiếu thu độc lập
        if (!foundAndRemoved) {
          const beforeEntriesCount = entries.length;
          const keptEntries = [];
          entries.forEach((e) => {
            const eCode = String(e.code || e.receiptCode || '').trim();
            const eId = String(e.id || '').trim();
            if ((targetCode && eCode === targetCode) || (targetId && eId === targetId)) {
              removedReceiptAmount += Number(e.amount ?? e.paidAmount ?? e.contractValue) || 0;
              foundAndRemoved = true;
            } else {
              keptEntries.push(e);
            }
          });
          if (keptEntries.length !== beforeEntriesCount) {
            entries = keptEntries;
          }
        }

        // Tính lại tổng tiền của hồ sơ debt_receivables
        let totalReceiptsSum = 0;
        entries.forEach((e) => {
          if (Array.isArray(e.payments)) {
            e.payments.forEach((p) => {
              totalReceiptsSum += Number(p.amount ?? p.paidAmount) || 0;
            });
          } else if (
            e.type === 'receipt' ||
            e.type === 'reconciliation' ||
            e.isReconciliation ||
            String(e.code || '').startsWith('PT-') ||
            String(e.code || '').startsWith('DS-')
          ) {
            totalReceiptsSum += Number(e.paidAmount ?? e.amount) || 0;
          }
        });

        const contractVal = Number(row.contract_value) || 0;
        const newPaid = totalReceiptsSum;
        const newRemaining = Math.max(0, contractVal - newPaid);
        const newStatus = newRemaining <= 0 ? 'completed' : newPaid > 0 ? 'ontime' : 'due';
        const newStatusLabel = newRemaining <= 0 ? 'Đã thu đủ' : newPaid > 0 ? 'Đang thu hồi nợ' : 'Trong hạn thanh toán';

        await new Promise((resolve) => {
          db.run(
            `UPDATE debt_receivables
             SET paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [newPaid, newRemaining, newStatus, newStatusLabel, JSON.stringify(entries), row.id],
            () => resolve()
          );
        });

        updatedParent = {
          id: row.id,
          code: row.code,
          customerId: row.customer_id,
          customerName: row.customer_name,
          customerAddress: row.customer_address || '',
          projectName: row.project_name || '',
          contractValue: contractVal,
          paidAmount: newPaid,
          remainingAmount: newRemaining,
          dueDate: row.due_date || '',
          status: newStatus,
          statusLabel: newStatusLabel,
          managerName: row.manager_name || '',
          notes: row.notes || '',
          entries,
        };
      }

      // 1b. Nếu chưa thấy ở debt_receivables (hoặc là công nợ phải trả), kiểm tra và xóa khỏi debt_payables
      if (!row || req.body?.debtType === 'payable') {
        const payRow = await new Promise((resolve) => {
          const pQuery =
            parentId || parentCode
              ? `SELECT * FROM debt_payables WHERE (id != '' AND id = ?) OR (code != '' AND code = ?) OR entries_json LIKE ? LIMIT 1`
              : `SELECT * FROM debt_payables WHERE entries_json LIKE ? LIMIT 1`;
          const pParams =
            parentId || parentCode
              ? [parentId || '', parentCode || '', `%${targetCode}%`]
              : [`%${targetCode}%`];
          db.get(pQuery, pParams, (_e, r) => resolve(r || null));
        });

        if (payRow) {
          let pEntries = [];
          try {
            pEntries = JSON.parse(payRow.entries_json || '[]');
          } catch {}

          let pFound = false;
          pEntries = pEntries.filter((e) => {
            const eCode = String(e.code || e.receiptCode || '').trim();
            const eId = String(e.id || '').trim();
            if ((targetCode && eCode === targetCode) || (targetId && eId === targetId)) {
              removedReceiptAmount += Number(e.paidAmount ?? e.amount ?? e.totalAmount) || 0;
              pFound = true;
              return false;
            }
            return true;
          });

          if (pFound) {
            let billTotal = 0;
            let paymentTotal = 0;
            pEntries.forEach((e) => {
              const isPayOrRecEnt =
                e.isReconciliation ||
                e.type === 'reconciliation' ||
                e.type === 'payment' ||
                e.voucherType === 'payment' ||
                e.statusLabel === 'Đã chi tiền' ||
                e.statusLabel === 'Đã đối soát' ||
                String(e.code || '').startsWith('DS-') ||
                String(e.code || '').startsWith('PC-') ||
                String(e.code || '').startsWith('UNC-') ||
                String(e.code || '').startsWith('CHI-');
              if (isPayOrRecEnt) {
                paymentTotal += Number(e.paidAmount ?? e.totalAmount ?? e.amount) || 0;
              } else {
                billTotal += Number(e.totalAmount ?? e.amount) || 0;
              }
            });

            const finalTotal = billTotal > 0 ? billTotal : Number(payRow.total_amount) || 0;
            const finalPaid = Math.max(0, paymentTotal);
            const finalRemain = Math.max(0, finalTotal - finalPaid);
            const finalStatus = finalRemain <= 0 ? 'completed' : 'pending';
            const finalStatusLabel = finalRemain <= 0 ? 'Đã hoàn tất' : 'Chờ thanh toán';

            await new Promise((resolve) => {
              db.run(
                `UPDATE debt_payables
                 SET total_amount = ?, paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [finalTotal, finalPaid, finalRemain, finalStatus, finalStatusLabel, JSON.stringify(pEntries), payRow.id],
                () => resolve()
              );
            });

            updatedParent = {
              id: payRow.id,
              code: payRow.code,
              supplierId: payRow.supplier_id,
              supplierName: payRow.supplier_name,
              supplierAddress: payRow.supplier_address || '',
              poCode: payRow.po_code || '',
              totalAmount: finalTotal,
              paidAmount: finalPaid,
              remainingAmount: finalRemain,
              dueDate: payRow.due_date || '',
              status: finalStatus,
              statusLabel: finalStatusLabel,
              entries: pEntries,
            };
          }
        }
      }

      // 2. Xóa khỏi financial_vouchers
      await new Promise((resolve) => {
        db.run(
          `DELETE FROM financial_vouchers
           WHERE (voucher_code != '' AND voucher_code = ?)
              OR (id != '' AND id = ?)
              OR (reference_code != '' AND reference_code = ?)`,
          [targetCode, targetId, targetCode],
          () => resolve()
        );
      });

      // 3. Xóa khỏi bảng Debt (Prisma)
      await new Promise((resolve) => {
        db.run(
          `DELETE FROM Debt
           WHERE (referenceId != '' AND referenceId = ?)
              OR (id != '' AND id = ?)
              OR (id != '' AND id = ?)
              OR (id != '' AND id LIKE ?)`,
          [targetCode, targetId, `debt-rec-${targetCode}`, `%${targetCode}%`],
          () => resolve()
        );
      });

      // 4. Xóa các phát sinh đối ứng trong cash_and_bank_assets nếu có
      await new Promise((resolve) => {
        db.run(
          `DELETE FROM cash_and_bank_assets
           WHERE (ref_voucher_code != '' AND ref_voucher_code = ?)
              OR (reference_code != '' AND reference_code = ?)`,
          [targetCode, targetCode],
          () => resolve()
        );
      });

      // 5. Chuẩn hóa & cân đối lại toàn bộ Sổ cái kế toán (syncPrismaFinanceToAccountingTables đã tự gọi syncAllSubledgersToJournal)
      try {
        await syncPrismaFinanceToAccountingTables(db);
      } catch (syncErr) {
        console.warn('[Delete Receipt] Lỗi đồng bộ sổ cái kế toán:', syncErr.message);
      }

      return res.json({
        success: true,
        message: `Đã xóa phiếu thu ${targetCode} và chuẩn hóa bộ máy kế toán thành công`,
        deletedCode: targetCode,
        removedAmount: removedReceiptAmount,
        updatedParent,
      });
    });
  } catch (error) {
    console.error('[Delete Receipt Error]', error);
    res.status(500).json({ error: error.message });
  }
});

// Xóa công nợ phải thu (Tự động xóa cascade các phiếu thu liên quan, hoàn tác dòng tiền & cập nhật sổ cái)
router.delete('/api/debts/receivables/:id', (req, res) => {
  const targetId = req.params.id;

  db.get('SELECT * FROM debt_receivables WHERE id = ? OR code = ?', [targetId, targetId], (err, recRow) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!recRow) {
      db.run('DELETE FROM debt_receivables WHERE id = ? OR code = ?', [targetId, targetId]);
      return res.json({ success: true, message: 'Đã xóa công nợ phải thu' });
    }

    const recId = recRow.id;
    const recCode = recRow.code;
    const custName = recRow.customer_name;
    const projName = recRow.project_name;

    // Trích xuất mã phiếu thu từ entries_json
    let linkedVoucherCodes = [];
    try {
      const entries = JSON.parse(recRow.entries_json || '[]');
      entries.forEach((e) => {
        if (e.payments && Array.isArray(e.payments)) {
          e.payments.forEach((p) => {
            if (p.code) linkedVoucherCodes.push(p.code);
            if (p.receiptCode) linkedVoucherCodes.push(p.receiptCode);
          });
        }
      });
    } catch {}

    // Tìm tất cả phiếu thu liên quan trong financial_vouchers
    let voucherQuery = `
      SELECT * FROM financial_vouchers 
      WHERE (voucher_type = 'receipt' OR voucher_type = 'PT')
        AND (
          reference_code = ? 
          OR reference_code = ?
          ${linkedVoucherCodes.length > 0 ? `OR voucher_code IN (${linkedVoucherCodes.map(() => '?').join(',')})` : ''}
          ${custName ? "OR (partner_name = ? AND partner_type = 'customer')" : ''}
        )
    `;
    let queryParams = [recCode, projName || ''];
    if (linkedVoucherCodes.length > 0) queryParams.push(...linkedVoucherCodes);
    if (custName) queryParams.push(custName);

    db.all(voucherQuery, queryParams, (vErr, relatedVouchers) => {
      const vouchers = relatedVouchers || [];

      // Hoàn tác trừ số dư tiền khỏi quỹ / ngân hàng vì phiếu thu bị hủy theo khoản nợ
      vouchers.forEach((v) => {
        const vAmt = Number(v.amount) || 0;
        if (vAmt > 0) {
          const isCash = (v.payment_method || '').toLowerCase().includes('mặt') || v.debit_account === '1111';
          if (isCash) {
            db.run("UPDATE cash_and_bank_assets SET balance = MAX(0, balance - ?), updated_at = CURRENT_TIMESTAMP WHERE type = 'cash'", [vAmt]);
          } else {
            db.run("UPDATE cash_and_bank_assets SET balance = MAX(0, balance - ?), updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT id FROM cash_and_bank_assets WHERE type = 'bank' ORDER BY balance DESC LIMIT 1)", [vAmt]);
          }
        }

        // Xóa bút toán trong sổ nhật ký chung
        db.run("DELETE FROM accounting_journal_lines WHERE entry_id IN (SELECT id FROM accounting_journal_entries WHERE reference_code = ? OR entry_number = ?)", [v.voucher_code, v.voucher_code]);
        db.run("DELETE FROM accounting_journal_entries WHERE reference_code = ? OR entry_number = ?", [v.voucher_code, v.voucher_code]);
      });

      // Xóa các phiếu thu liên quan
      if (vouchers.length > 0) {
        const vCodes = vouchers.map((v) => v.voucher_code).filter(Boolean);
        const vIds = vouchers.map((v) => v.id).filter(Boolean);
        const allTargets = Array.from(new Set([...vCodes, ...vIds]));
        const ph = allTargets.map(() => '?').join(',');
        db.run(`DELETE FROM financial_vouchers WHERE id IN (${ph}) OR voucher_code IN (${ph})`, [...allTargets, ...allTargets]);
      }

      // Xóa bản ghi trong debt_receivables
      db.run('DELETE FROM debt_receivables WHERE id = ? OR code = ?', [recId, recCode], function(delErr) {
        if (delErr) return res.status(500).json({ error: delErr.message });
        syncAllSubledgersToJournal(db).catch((e) => console.warn('Lỗi auto-sync journal sau khi xóa phải thu:', e.message));
        res.json({
          success: true,
          message: `Đã xóa công nợ và tự động dọn dẹp ${vouchers.length} chứng từ thu tiền liên quan, cập nhật dòng tiền.`,
          deletedVouchersCount: vouchers.length
        });
      });
    });
  });
});

// 2. Lấy danh sách công nợ phải trả nhà cung cấp (Payables)
router.get('/api/debts/payables', (req, res) => {
  db.all('SELECT * FROM debt_payables ORDER BY created_at DESC', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    const formatted = rows.map((r) => {
      let entries = [];
      try {
        entries = JSON.parse(r.entries_json || '[]');
      } catch (e) {
        entries = [];
      }
      return {
        id: r.id,
        code: r.code,
        supplierName: r.supplier_name,
        supplierAddress: r.supplier_address || '',
        poCode: r.po_code || '',
        totalAmount: Number(r.total_amount) || 0,
        paidAmount: Number(r.paid_amount) || 0,
        remainingAmount: Number(r.remaining_amount) || 0,
        dueDate: r.due_date || '',
        status: r.status || 'pending',
        statusLabel: r.status_label || 'Chờ thanh toán',
        accountant: r.accountant || '',
        notes: r.notes || '',
        partnerType: r.partner_type || (r.code?.startsWith('CNVC') || r.po_code?.startsWith('VC') ? 'transporter' : 'supplier'),
        entries,
      };
    });
    res.json(formatted);
  });
});

// Thêm / Cập nhật công nợ phải trả - Hỗ trợ điều chỉnh Dư nợ đầu kỳ bền vững trong bảng Debt và đồng bộ sổ kế toán
router.post('/api/debts/payables', async (req, res) => {
  const b = req.body || {};
  const id = b.id || `AP-${Date.now()}`;
  const code = b.code || (b.partnerType === 'transporter' ? `CNVC-${Date.now().toString().slice(-4)}` : `PO-${Date.now().toString().slice(-6)}`);
  const entriesJson = JSON.stringify(b.entries || []);
  const totalVal = Number(b.totalAmount) || 0;
  const paid = Number(b.paidAmount) || 0;
  const remain = Number(b.remainingAmount !== undefined ? b.remainingAmount : totalVal - paid);
  const partnerType = b.partnerType || (b.code?.startsWith('CNVC') || b.poCode?.startsWith('VC') ? 'transporter' : 'supplier');
  const suppName = String(b.supplierName || '').trim();

  try {
    if (b.adjustOpeningBalance) {
      const openingBal = Math.max(0, Math.round(Number(b.openingBalance) || 0));
      const parsedOpDate = parseAccountingDateTime(b.openingDate);
      const opNoteBase = String(b.openingNote || 'Dư nợ đầu kỳ kết chuyển').trim();
      const nowEpoch = Date.now();
      const cleanFirstPart = suppName.split('–')[0].split(' - ')[0].trim().toLowerCase();

      const matchedPartner = await new Promise((resolve) => {
        const tbl = partnerType === 'transporter' ? '"Carrier"' : '"Supplier"';
        db.get(
          `SELECT "id" FROM ${tbl} WHERE LOWER(TRIM("name")) = LOWER(?) OR (? != '' AND LOWER(TRIM("name")) = ?) LIMIT 1`,
          [suppName, cleanFirstPart, cleanFirstPart],
          (err, row) => resolve(err ? null : row)
        );
      });
      const targetSupplierId = partnerType === 'transporter' ? null : (b.supplierId || matchedPartner?.id || null);
      const targetCarrierId = partnerType === 'transporter' ? (b.carrierId || matchedPartner?.id || null) : null;

      const existingOp = await new Promise((resolve) => {
        db.get(
          `SELECT * FROM "Debt"
           WHERE "type" IN ('PAYABLE', 'phai-tra')
             AND (LOWER(COALESCE("referenceId", '')) LIKE '%dư nợ%' OR LOWER(COALESCE("referenceId", '')) LIKE '%đầu kỳ%')
             AND (
               (? IS NOT NULL AND "carrierId" = ?)
               OR (? IS NOT NULL AND "supplierId" = ?)
               OR LOWER(TRIM(COALESCE("partnerName", ''))) = LOWER(?)
               OR (? != '' AND LOWER(TRIM(COALESCE("partnerName", ''))) = ?)
             )
           ORDER BY
             CASE
               WHEN (? IS NOT NULL AND "carrierId" = ?) THEN 0
               WHEN (? IS NOT NULL AND "supplierId" = ?) THEN 0
               ELSE 1
             END ASC,
             "createdAt" ASC
           LIMIT 1`,
          [
            targetCarrierId, targetCarrierId,
            targetSupplierId, targetSupplierId,
            suppName, cleanFirstPart, cleanFirstPart,
            targetCarrierId, targetCarrierId,
            targetSupplierId, targetSupplierId,
          ],
          (err, row) => resolve(err ? null : row)
        );
      });

      if (existingOp) {
        const oldDesc = String(existingOp.description || '');
        const logsIdx = oldDesc.indexOf('[PAYMENT_LOGS]:');
        const preservedLogs = logsIdx >= 0 ? `\n\n${oldDesc.slice(logsIdx)}` : '';
        const nextDesc = `${opNoteBase}${preservedLogs}`;
        const existingPaid = Number(existingOp.paidAmount) || 0;
        const nextStatus =
          openingBal <= existingPaid ? 'PAID' : existingPaid > 0 ? 'PARTIAL' : 'UNPAID';

        await new Promise((resolve, reject) => {
          db.run(
            `UPDATE "Debt"
             SET "amount" = ?, "carrierId" = ?, "supplierId" = ?, "description" = ?, "dueDate" = ?, "createdAt" = ?, "status" = ?, "updatedAt" = ?
             WHERE "id" = ?`,
            [openingBal, targetCarrierId, targetSupplierId, nextDesc, parsedOpDate.epochMs, parsedOpDate.epochMs, nextStatus, nowEpoch, existingOp.id],
            (err) => (err ? reject(err) : resolve())
          );
        });
      } else if (openingBal > 0) {
        const newOpId = `debt-pay-op-${Date.now()}`;
        await new Promise((resolve, reject) => {
          db.run(
            `INSERT INTO "Debt" (
              "id", "type", "supplierId", "carrierId", "partnerName", "amount", "paidAmount",
              "dueDate", "status", "description", "referenceId", "createdAt", "updatedAt"
            ) VALUES (?, 'PAYABLE', ?, ?, ?, ?, 0, ?, 'UNPAID', ?, 'Dư nợ đầu kỳ', ?, ?)`,
            [
              newOpId,
              targetSupplierId,
              targetCarrierId,
              suppName || 'Nhà cung cấp',
              openingBal,
              parsedOpDate.epochMs,
              opNoteBase,
              parsedOpDate.epochMs,
              nowEpoch,
            ],
            (err) => (err ? reject(err) : resolve())
          );
        });
      }

      // Cập nhật trực tiếp bản ghi debt_payables để phản hồi ngay lập tức (<50ms), sau đó đồng bộ Sổ cái ở background
      const currentPayRow = await new Promise((resolve) => {
        db.get(
          `SELECT * FROM debt_payables WHERE id = ? OR code = ? LIMIT 1`,
          [id, code],
          (_e, row) => resolve(row || null)
        );
      });

      if (currentPayRow) {
        let curEntries = [];
        try {
          curEntries = JSON.parse(currentPayRow.entries_json || '[]');
        } catch {}

        const opIdx = curEntries.findIndex((e) => {
          const r = String(e.code || e.referenceId || e.title || '').toLowerCase();
          return r.includes('dư nợ') || r.includes('đầu kỳ') || e.isOpening || e.type === 'opening_balance';
        });
        const oldOpVal = opIdx >= 0 ? Number(curEntries[opIdx]?.totalAmount ?? curEntries[opIdx]?.amount ?? 0) : 0;
        const newOpEntry = {
          id: opIdx >= 0 ? curEntries[opIdx].id : `OP-${Date.now()}`,
          code: 'DK',
          title: opNoteBase,
          type: 'opening_balance',
          isOpening: true,
          date: parsedOpDate.dateStr,
          time: '00:00',
          amount: openingBal,
          totalAmount: openingBal,
          paidAmount: opIdx >= 0 ? Number(curEntries[opIdx].paidAmount) || 0 : 0,
          remainingAmount: Math.max(0, openingBal - (opIdx >= 0 ? Number(curEntries[opIdx].paidAmount) || 0 : 0)),
        };

        if (opIdx >= 0) {
          if (openingBal > 0) {
            curEntries[opIdx] = { ...curEntries[opIdx], ...newOpEntry };
          } else {
            curEntries.splice(opIdx, 1);
          }
        } else if (openingBal > 0) {
          curEntries.unshift(newOpEntry);
        }

        const nextTotalAmount =
          b.totalAmount !== undefined
            ? totalVal
            : Math.max(0, (Number(currentPayRow.total_amount) || 0) + (openingBal - oldOpVal));
        const curPaidAmount = Number(currentPayRow.paid_amount) || 0;
        const nextRemainAmount = Math.max(0, nextTotalAmount - curPaidAmount);
        const nextRowStatus = nextRemainAmount <= 0 ? 'completed' : 'pending';
        const nextRowStatusLabel = nextRemainAmount <= 0 ? 'Đã hoàn tất' : 'Chờ thanh toán';

        await new Promise((resolve) => {
          db.run(
            `UPDATE debt_payables
             SET supplier_address = COALESCE(NULLIF(?, ''), supplier_address),
                 due_date = COALESCE(NULLIF(?, ''), due_date),
                 notes = ?,
                 partner_type = ?,
                 total_amount = ?,
                 remaining_amount = ?,
                 status = ?,
                 status_label = ?,
                 entries_json = ?,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [
              b.supplierAddress || '',
              b.dueDate || '',
              b.notes || '',
              partnerType,
              nextTotalAmount,
              nextRemainAmount,
              nextRowStatus,
              nextRowStatusLabel,
              JSON.stringify(curEntries),
              currentPayRow.id,
            ],
            () => resolve()
          );
        });
      }

      res.json({ success: true, id, message: 'Đã cập nhật công nợ phải trả & điều chỉnh dư nợ đầu kỳ thành công' });
      setImmediate(() => {
        syncPrismaFinanceToAccountingTables(db).catch((e) =>
          console.warn('Lỗi background sync sau khi điều chỉnh dư nợ phải trả:', e?.message)
        );
      });
      return;
    }

    const sql = `
      INSERT OR REPLACE INTO debt_payables (
        id, code, supplier_name, supplier_address, po_code,
        total_amount, paid_amount, remaining_amount, due_date,
        status, status_label, accountant, notes, partner_type, entries_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `;
    const params = [
      id, code, suppName, b.supplierAddress || '', b.poCode || '',
      totalVal, paid, remain, b.dueDate || '',
      b.status || (remain <= 0 ? 'completed' : 'pending'),
      b.statusLabel || (remain <= 0 ? 'Đã hoàn tất' : 'Chờ thanh toán'),
      b.accountant || '', b.notes || '', partnerType, entriesJson
    ];

    db.run(sql, params, function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true, id, message: 'Đã lưu công nợ phải trả thành công' });
      syncAllSubledgersToJournal(db).catch((e) => console.warn('Lỗi auto-sync journal sau khi lưu phải trả:', e.message));
    });
  } catch (err) {
    console.error('Lỗi POST /api/debts/payables:', err);
    res.status(500).json({ error: err.message || 'Lỗi lưu công nợ phải trả' });
  }
});

// Ghi nhận thanh toán trả nợ nhà cung cấp
router.post('/api/debts/payables/:id/payments', (req, res) => {
  const { id } = req.params;
  const b = req.body || {};
  const payAmt = Number(b.amount) || 0;
  const paymentCode = b.paymentCode || b.code || `PC-${Date.now().toString().slice(-6)}`;
  const paymentDate = b.date || b.paymentDate || new Date().toLocaleDateString('vi-VN');
  const paymentMethod = b.method || b.paymentMethod || 'Chuyển khoản';
  const paymentNote = b.note || b.paymentNote || 'Thanh toán tiền hàng cho nhà cung cấp';
  const debitAccount = b.debitAccount || '331';
  const creditAccount = b.creditAccount || (paymentMethod === 'Tiền mặt' ? '1111' : '1121');
  const receiverName = b.receiverName || b.payer_receiver_name || '';
  const receiverAddress = b.receiverAddress || b.address || '';
  const sourceBank = b.sourceBankAccount || '';
  const destBank = b.destBankAccount || '';
  const creator = b.creator || 'Phòng Tài chính - Kế toán';
  const accountant = b.accountant || 'Phòng Tài chính - Kế toán';
  const director = b.director || 'Lê Công Vụ';
  const targetEntryId = b.entryId || null;

  db.get('SELECT * FROM debt_payables WHERE id = ?', [id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: 'Không tìm thấy khoản công nợ nhà cung cấp' });

    let entries = [];
    try { entries = JSON.parse(row.entries_json || '[]'); } catch {}

    const newPaid = Number(row.paid_amount) + payAmt;
    const newRemaining = Math.max(0, Number(row.total_amount) - newPaid);
    const newStatus = newRemaining <= 0 ? 'completed' : (newPaid > 0 ? 'pending' : row.status);
    const newStatusLabel = newRemaining <= 0 ? 'Đã hoàn tất' : (newPaid > 0 ? 'Thanh toán một phần' : row.status_label);

    // Nếu thanh toán cho một đơn PO con cụ thể
    if (targetEntryId) {
      entries = entries.map(ent => {
        if (ent.id === targetEntryId) {
          const entPaid = (Number(ent.paidAmount) || 0) + payAmt;
          const entTotal = Number(ent.totalAmount) || 0;
          const entRemain = Math.max(0, entTotal - entPaid);
          return {
            ...ent,
            paidAmount: entPaid,
            remainingAmount: entRemain,
            status: entRemain <= 0 ? 'completed' : 'pending',
            statusLabel: entRemain <= 0 ? 'Đã thanh toán' : 'Chờ thanh toán',
          };
        }
        return ent;
      });
    }

    const isSupplierAdvance =
      Boolean(b.isAdvance) ||
      Number(row.total_amount || 0) === 0 ||
      String(paymentNote).toLowerCase().includes('ứng trước') ||
      String(paymentNote).toLowerCase().includes('đặt cọc');

    const newPaymentLog = {
      id: `ENTRY-AP-${Date.now()}`,
      code: paymentCode,
      title:
        paymentNote ||
        (isSupplierAdvance
          ? `Ứng trước / Đặt cọc cho nhà cung cấp - ${row.supplier_name}`
          : `Thanh toán tiền hàng cho nhà cung cấp - ${row.supplier_name}`),
      date: paymentDate,
      totalAmount: payAmt,
      paidAmount: payAmt,
      remainingAmount: 0,
      status: 'completed',
      statusLabel: 'Đã chi tiền',
      debitAccount,
      creditAccount,
      paymentMethod,
      sourceBank,
      destBank,
      receiverName: receiverName || row.supplier_name,
      type: 'payment',
      voucherType: 'payment',
      isAdvance: isSupplierAdvance,
    };
    entries.push(newPaymentLog);

    // Lưu đồng thời vào bảng Prisma Debt để đồng bộ bền vững
    const nowEpoch = Date.now();
    const isTransporter = row.partner_type === 'transporter' || row.code?.startsWith('CNVC');
    db.get(
      isTransporter
        ? 'SELECT id FROM Carrier WHERE name = ? COLLATE NOCASE'
        : 'SELECT id FROM Supplier WHERE name = ? COLLATE NOCASE',
      [row.supplier_name || receiverName],
      (lookupErr, partnerRow) => {
        const resolvedCarrierId = isTransporter ? (partnerRow?.id || null) : null;
        const resolvedSupplierId = !isTransporter ? (partnerRow?.id || null) : null;
        db.run(
          `INSERT OR REPLACE INTO "Debt" (
            "id", "type", "carrierId", "supplierId", "partnerName", "amount", "paidAmount",
            "dueDate", "status", "description", "referenceId", "createdAt", "updatedAt"
          ) VALUES (?, 'PAYABLE', ?, ?, ?, 0, ?, ?, 'PAID', ?, ?, ?, ?)`,
          [
            `debt-pay-${paymentCode}`,
            resolvedCarrierId,
            resolvedSupplierId,
            row.supplier_name || receiverName || 'Nhà cung cấp',
            payAmt,
            nowEpoch,
            newPaymentLog.title,
            paymentCode,
            nowEpoch,
            nowEpoch,
          ],
          () => {}
        );
      }
    );

    db.run(
      'UPDATE debt_payables SET paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [newPaid, newRemaining, newStatus, newStatusLabel, JSON.stringify(entries), id],
      function(updateErr) {
        if (updateErr) return res.status(500).json({ error: updateErr.message });
        
        // Tự động ghi / cập nhật vào bảng financial_vouchers
        const vCode = paymentCode;
        const vSql = `
          INSERT INTO financial_vouchers (
            id, voucher_code, voucher_type, date, partner_type, partner_name,
            payer_receiver_name, address, amount, reason, payment_method, debit_account,
            credit_account, reference_code, notes, creator, accountant,
            cashier, director, has_stamp, status, updated_at
          ) VALUES (?, ?, 'payment', ?, 'supplier', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, 1, 'completed', CURRENT_TIMESTAMP)
          ON CONFLICT(voucher_code) DO UPDATE SET
            date = excluded.date,
            amount = excluded.amount,
            partner_name = excluded.partner_name,
            payer_receiver_name = excluded.payer_receiver_name,
            address = excluded.address,
            reason = excluded.reason,
            payment_method = excluded.payment_method,
            debit_account = excluded.debit_account,
            credit_account = excluded.credit_account,
            reference_code = excluded.reference_code,
            notes = excluded.notes,
            updated_at = CURRENT_TIMESTAMP
        `;
        db.run(
          vSql,
          [
            newPaymentLog.id || `VOUCH-${vCode}`,
            vCode,
            paymentDate,
            row.supplier_name || '',
            receiverName || row.supplier_name || '',
            receiverAddress || row.supplier_address || '',
            payAmt,
            paymentNote || `Thanh toán công nợ NCC ${row.supplier_name}`,
            paymentMethod,
            debitAccount,
            creditAccount,
            row.po_code || row.code || '',
            `Ủy nhiệm chi / Phiếu chi thanh toán NCC. Nguồn: ${sourceBank || 'TK VCB Seajong'} - Thụ hưởng: ${destBank || row.supplier_name}`,
            creator,
            accountant,
            director,
          ],
          (vErr) => {
            if (vErr) console.warn('Lỗi ghi financial_vouchers từ trả nợ NCC:', vErr.message);

            // Đồng bộ trực tiếp vào bảng Quản lý chi phí (financial_expenses)
            const expSql = `
              INSERT INTO financial_expenses (
                id, code, title, category, category_label, amount, department,
                spend_date, spender, status, status_label, notes,
                debit_account, debit_account_name, credit_account, credit_account_name,
                operation_type, proposer, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', 'Đã chi tiền', ?, ?, ?, ?, ?, 'payment', ?, CURRENT_TIMESTAMP)
              ON CONFLICT(code) DO UPDATE SET
                title = excluded.title,
                amount = excluded.amount,
                spend_date = excluded.spend_date,
                spender = excluded.spender,
                updated_at = CURRENT_TIMESTAMP
            `;
            const dateParts = (paymentDate || '').split(' ');
            const rawDate = dateParts[0].includes('/') ? dateParts[0] : (dateParts[1] || '09/11/2026');
            db.run(
              expSql,
              [
                `EXP-${vCode}`,
                vCode,
                paymentNote || `Thanh toán công nợ NCC ${row.supplier_name}`,
                'production',
                'Chi phí mua hàng & sản xuất',
                payAmt,
                'Phòng Mua hàng & Kho vận',
                rawDate,
                receiverName || row.supplier_name || 'Nhà cung cấp',
                paymentNote || `Ủy nhiệm chi thanh toán cho ${row.supplier_name}`,
                debitAccount || '331',
                'Phải trả cho người bán',
                creditAccount || '1121',
                'Tiền gửi Ngân hàng',
                creator || 'Kế toán viên',
              ],
              (eErr) => {
                if (eErr) console.warn('Lỗi đồng bộ financial_expenses từ trả nợ NCC:', eErr.message);
              }
            );
          }
        );

        const updatedRow = {
          id: row.id,
          code: row.code,
          supplierName: row.supplier_name,
          supplierAddress: row.supplier_address || '',
          poCode: row.po_code || '',
          totalAmount: Number(row.total_amount) || 0,
          paidAmount: newPaid,
          remainingAmount: newRemaining,
          dueDate: row.due_date || '',
          status: newStatus,
          statusLabel: newStatusLabel,
          accountant: row.accountant || '',
          notes: row.notes || '',
          partnerType: row.partner_type || 'supplier',
          entries,
        };

        res.json({ success: true, updated: updatedRow, newPaid, newRemaining, message: 'Đã lập phiếu chi thanh toán nhà cung cấp thành công' });
        syncAllSubledgersToJournal(db).catch((e) => console.warn('Lỗi auto-sync journal sau khi chi trả NCC:', e.message));
      }
    );
  });
});

// Đối soát chứng từ thu, chi: giữ nguyên giá trị chứng từ gốc, sinh thêm 1 chứng từ Đối soát (DS-...) để cập nhật số tiền thừa/thiếu vào danh sách công nợ
router.post('/api/debts/reconcile-entry', (req, res) => {
  const {
    type, // 'receivable' | 'payable' | 'inflow' | 'outflow'
    parentId,
    parentCode,
    entryId,
    entryCode,
    paymentCode,
    originalAmount,
    newAmount,
    note,
  } = req.body || {};

  const numNew = Number(newAmount);
  if (isNaN(numNew) || numNew < 0) {
    return res.status(400).json({
      error: 'Số tiền sau đối soát không hợp lệ (không được âm)',
    });
  }

  const reconciledVal = Math.max(0, Math.round(numNew));
  const origVal = Math.max(0, Math.round(Number(originalAmount) || 0));
  const delta = reconciledVal - origVal;

  if (origVal > 0 && delta === 0) {
    return res.status(400).json({
      error: 'Số tiền sau đối soát trùng với số tiền của chứng từ gốc',
    });
  }
  if (origVal === 0 && reconciledVal === 0) {
    return res.status(400).json({
      error: 'Số tiền sau đối soát và số tiền gốc đều bằng 0',
    });
  }

  const targetCode = String(paymentCode || entryCode || '').trim();
  const targetId = String(entryId || '').trim();

  const now = new Date();
  const nowMs = now.getTime();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  const nowDateVN = `${dd}/${mm}/${yyyy}`;
  const nowTimeVN = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const dsCode = `DS-${yyyy}${mm}${dd}-${Math.floor(100 + Math.random() * 900)}`;

  const defaultTitle =
    note && String(note).trim()
      ? String(note).trim()
      : `Đối soát công nợ chứng từ ${targetCode}`;

  const isPayableFlow = type === 'payable' || type === 'outflow';
  const isReceivableFlow = type === 'receivable' || type === 'inflow';

  // 1. Nếu là Công nợ phải trả (payable / outflow): giữ nguyên chứng từ gốc, thêm chứng từ Đối soát (DS-...) vào danh sách công nợ & DB
  if (isPayableFlow) {
    db.get(
      `SELECT * FROM debt_payables
       WHERE (id != '' AND id = ?)
          OR (code != '' AND code = ?)
          OR (? != '' AND entries_json LIKE ?)
       LIMIT 1`,
      [parentId || '', parentCode || '', targetCode, `%${targetCode}%`],
      (err, row) => {
        let entries = [];
        if (row) {
          try {
            entries = JSON.parse(row.entries_json || '[]');
          } catch {}
        }

        let resolvedOrig = origVal;
        const foundTarget = entries.find(
          (e) => (targetId && e.id === targetId) || (targetCode && e.code === targetCode)
        );
        if (!resolvedOrig && foundTarget) {
          resolvedOrig = Math.round(
            Number(foundTarget.paidAmount || foundTarget.totalAmount || foundTarget.amount) || 0
          );
        }
        const finalDelta = reconciledVal - resolvedOrig;
        if (finalDelta === 0) {
          return res.status(400).json({
            error: 'Số tiền sau đối soát trùng với số tiền hiện tại của chứng từ',
          });
        }

        const partnerName = row?.supplier_name || 'Nhà cung cấp';
        const dsEntry = {
          id: `ENT-DS-${nowMs}`,
          code: dsCode,
          refVoucherCode: targetCode,
          title: defaultTitle,
          date: nowDateVN,
          time: nowTimeVN,
          totalAmount: finalDelta,
          paidAmount: finalDelta,
          amount: finalDelta,
          originalAmount: resolvedOrig,
          reconciledAmount: reconciledVal,
          deltaAmount: finalDelta,
          remainingAmount: 0,
          status: 'completed',
          statusLabel: 'Đã đối soát',
          type: 'reconciliation',
          voucherType: 'reconciliation',
          isReconciliation: true,
          paymentMethod: 'Đối soát công nợ',
          receiverName: partnerName,
        };

        const reconMeta = {
          refVoucherCode: targetCode,
          originalAmount: resolvedOrig,
          reconciledAmount: reconciledVal,
          deltaAmount: finalDelta,
          date: nowDateVN,
          time: nowTimeVN,
        };
        const debtDescription = `${dsEntry.title}\n[RECON_META]:${JSON.stringify(reconMeta)}`;

        // Lưu bản ghi Debt vào bảng Prisma chuẩn (không có cột remainingAmount) để tồn tại bền vững trong DB
        db.run(
          `INSERT INTO Debt (id, type, partnerName, amount, paidAmount, status, referenceId, description, dueDate, createdAt, updatedAt)
           VALUES (?, 'PAYABLE', ?, 0, ?, 'PAID', ?, ?, ?, ?, ?)`,
          [dsEntry.id, partnerName, finalDelta, dsCode, debtDescription, nowMs, nowMs, nowMs],
          (debtErr) => {
            if (debtErr) {
              console.error('[reconcile-entry] Lỗi INSERT Debt (PAYABLE):', debtErr.message);
            }

            if (!row) {
              syncAllSubledgersToJournal(db)
                .catch(() => {})
                .finally(() => {
                  res.json({
                    success: true,
                    dsCode,
                    delta: finalDelta,
                    newAmount: reconciledVal,
                    title: dsEntry.title,
                    reconciliationEntry: dsEntry,
                  });
                });
              return;
            }

            entries.push(dsEntry);

            let billTotal = 0;
            let paymentTotal = 0;
            entries.forEach((e) => {
              const isPayOrRecEnt =
                e.isReconciliation ||
                e.type === 'reconciliation' ||
                e.type === 'payment' ||
                e.voucherType === 'payment' ||
                e.statusLabel === 'Đã chi tiền' ||
                e.statusLabel === 'Đã đối soát' ||
                String(e.code || '').startsWith('DS-') ||
                String(e.code || '').startsWith('PC-') ||
                String(e.code || '').startsWith('UNC-') ||
                String(e.code || '').startsWith('CHI-');
              if (isPayOrRecEnt) {
                paymentTotal += Number(e.paidAmount ?? e.totalAmount ?? e.amount) || 0;
              } else {
                billTotal += Number(e.totalAmount ?? e.amount) || 0;
              }
            });

            const finalTotal = billTotal > 0 ? billTotal : Number(row.total_amount) || 0;
            const finalPaid = Math.max(0, paymentTotal);

            let unalloc = finalPaid;
            entries = entries.map((e) => {
              const isPayOrRecEnt =
                e.isReconciliation ||
                e.type === 'reconciliation' ||
                e.type === 'payment' ||
                e.voucherType === 'payment' ||
                e.statusLabel === 'Đã chi tiền' ||
                e.statusLabel === 'Đã đối soát' ||
                String(e.code || '').startsWith('DS-') ||
                String(e.code || '').startsWith('PC-') ||
                String(e.code || '').startsWith('UNC-') ||
                String(e.code || '').startsWith('CHI-');
              if (isPayOrRecEnt) return e;
              const bVal = Number(e.totalAmount ?? e.amount) || 0;
              const alloc = Math.min(bVal, Math.max(0, unalloc));
              unalloc = Math.max(0, unalloc - alloc);
              const bRem = Math.max(0, bVal - alloc);
              return {
                ...e,
                paidAmount: alloc,
                remainingAmount: bRem,
                status: bRem <= 0 ? 'completed' : 'pending',
                statusLabel: bRem <= 0 ? 'Đã thanh toán' : 'Chờ thanh toán',
              };
            });

            const finalRemain = Math.max(0, finalTotal - finalPaid);
            const finalStatus = finalRemain <= 0 ? 'completed' : 'pending';
            const finalStatusLabel = finalRemain <= 0 ? 'Đã hoàn tất' : 'Chờ thanh toán';

            db.run(
              `UPDATE debt_payables
               SET total_amount = ?, paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`,
              [finalTotal, finalPaid, finalRemain, finalStatus, finalStatusLabel, JSON.stringify(entries), row.id],
              () => {
                syncAllSubledgersToJournal(db)
                  .catch(() => {})
                  .finally(() => {
                    res.json({
                      success: true,
                      dsCode,
                      delta: finalDelta,
                      newAmount: reconciledVal,
                      title: dsEntry.title,
                      reconciliationEntry: dsEntry,
                      updatedParent: {
                        id: row.id,
                        code: row.code,
                        supplierName: row.supplier_name,
                        supplierAddress: row.supplier_address || '',
                        poCode: row.po_code || '',
                        totalAmount: finalTotal,
                        paidAmount: finalPaid,
                        remainingAmount: finalRemain,
                        dueDate: row.due_date || '',
                        status: finalStatus,
                        statusLabel: finalStatusLabel,
                        accountant: row.accountant || '',
                        notes: row.notes || '',
                        partnerType: row.partner_type || 'supplier',
                        entries,
                      },
                    });
                  });
              }
            );
          }
        );
      }
    );
    return;
  }

  // 2. Nếu là Công nợ phải thu (receivable / inflow): giữ nguyên chứng từ gốc, thêm chứng từ Đối soát (DS-...) vào danh sách công nợ & DB
  if (isReceivableFlow) {
    db.get(
      `SELECT * FROM debt_receivables
       WHERE (id != '' AND id = ?)
          OR (code != '' AND code = ?)
          OR (? != '' AND entries_json LIKE ?)
       LIMIT 1`,
      [parentId || '', parentCode || '', targetCode, `%${targetCode}%`],
      (err, row) => {
        let entries = [];
        if (row) {
          try {
            entries = JSON.parse(row.entries_json || '[]');
          } catch {}
        }

        let resolvedOrig = origVal;
        if (!resolvedOrig && entries.length > 0) {
          entries.forEach((e) => {
            if ((targetId && e.id === targetId) || (targetCode && e.code === targetCode)) {
              resolvedOrig = Math.round(Number(e.paidAmount || e.contractValue || e.amount) || 0);
            }
            if (Array.isArray(e.payments)) {
              e.payments.forEach((p) => {
                const pCode = String(p.code || p.receiptCode || '').trim();
                if ((targetId && p.id === targetId) || (targetCode && pCode === targetCode)) {
                  resolvedOrig = Math.round(Number(p.amount) || 0);
                }
              });
            }
          });
        }

        const finalDelta = reconciledVal - resolvedOrig;
        if (finalDelta === 0) {
          return res.status(400).json({
            error: 'Số tiền sau đối soát trùng với số tiền hiện tại của chứng từ',
          });
        }

        const partnerName = row?.customer_name || 'Khách hàng';
        const dsReceipt = {
          id: `PAY-DS-${nowMs}`,
          code: dsCode,
          receiptCode: dsCode,
          refVoucherCode: targetCode,
          title: defaultTitle,
          note: defaultTitle,
          date: nowDateVN,
          time: nowTimeVN,
          amount: finalDelta,
          originalAmount: resolvedOrig,
          reconciledAmount: reconciledVal,
          deltaAmount: finalDelta,
          method: 'Đối soát công nợ',
          type: 'reconciliation',
          typeLabel: 'Đối soát',
          isReconciliation: true,
          payerName: partnerName,
          payerAddress: row?.customer_address || '',
        };

        const reconMeta = {
          refVoucherCode: targetCode,
          originalAmount: resolvedOrig,
          reconciledAmount: reconciledVal,
          deltaAmount: finalDelta,
          date: nowDateVN,
          time: nowTimeVN,
        };
        const debtDescription = `${dsReceipt.title}\n[RECON_META]:${JSON.stringify(reconMeta)}`;

        // Lưu bản ghi Debt vào bảng Prisma chuẩn (không có cột remainingAmount) để tồn tại bền vững trong DB
        db.run(
          `INSERT INTO Debt (id, type, customerId, partnerName, amount, paidAmount, status, referenceId, description, dueDate, createdAt, updatedAt)
           VALUES (?, 'RECEIVABLE', ?, ?, 0, ?, 'PAID', ?, ?, ?, ?, ?)`,
          [
            dsReceipt.id,
            row?.customer_id || null,
            partnerName,
            finalDelta,
            dsCode,
            debtDescription,
            nowMs,
            nowMs,
            nowMs,
          ],
          (debtErr) => {
            if (debtErr) {
              console.error('[reconcile-entry] Lỗi INSERT Debt (RECEIVABLE):', debtErr.message);
            }

            if (!row) {
              syncAllSubledgersToJournal(db)
                .catch(() => {})
                .finally(() => {
                  res.json({
                    success: true,
                    dsCode,
                    delta: finalDelta,
                    newAmount: reconciledVal,
                    title: dsReceipt.title,
                    reconciliationEntry: dsReceipt,
                  });
                });
              return;
            }

            if (entries.length > 0) {
              entries[0].payments = Array.isArray(entries[0].payments) ? entries[0].payments : [];
              entries[0].payments.push(dsReceipt);
            }

            let allReceiptsSum = 0;
            let allInvoicesSum = 0;
            entries.forEach((e) => {
              allInvoicesSum += Number(e.contractValue ?? e.amount) || 0;
              if (Array.isArray(e.payments)) {
                e.payments.forEach((p) => {
                  allReceiptsSum += Number(p.amount) || 0;
                });
              }
            });

            const finalContract = allInvoicesSum > 0 ? allInvoicesSum : Number(row.contract_value) || 0;
            const finalPaid = Math.max(0, allReceiptsSum > 0 ? allReceiptsSum : Number(row.paid_amount) + finalDelta);

            let unalloc = finalPaid;
            entries = entries.map((e) => {
              const invVal = Number(e.contractValue ?? e.amount) || 0;
              const alloc = Math.min(invVal, Math.max(0, unalloc));
              unalloc = Math.max(0, unalloc - alloc);
              const invRem = Math.max(0, invVal - alloc);
              return {
                ...e,
                paidAmount: alloc,
                remainingAmount: invRem,
                status: invRem <= 0 ? 'completed' : alloc > 0 ? 'partial' : 'ontime',
                statusLabel: invRem <= 0 ? 'Đã thu đủ' : alloc > 0 ? 'Thu một phần' : 'Chờ thanh toán',
              };
            });

            const finalRemain = Math.max(0, finalContract - finalPaid);
            const finalStatus = finalRemain <= 0 ? 'completed' : finalPaid > 0 ? 'ontime' : 'due';
            const finalStatusLabel = finalRemain <= 0 ? 'Đã thu đủ' : finalPaid > 0 ? 'Đang thu hồi nợ' : 'Chờ thu nợ';

            db.run(
              `UPDATE debt_receivables
               SET contract_value = ?, paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`,
              [finalContract, finalPaid, finalRemain, finalStatus, finalStatusLabel, JSON.stringify(entries), row.id],
              () => {
                syncAllSubledgersToJournal(db)
                  .catch(() => {})
                  .finally(() => {
                    res.json({
                      success: true,
                      dsCode,
                      delta: finalDelta,
                      newAmount: reconciledVal,
                      title: dsReceipt.title,
                      reconciliationEntry: dsReceipt,
                      updatedParent: {
                        id: row.id,
                        code: row.code,
                        customerId: row.customer_id,
                        customerName: row.customer_name,
                        customerAddress: row.customer_address || '',
                        projectName: row.project_name || '',
                        contractValue: finalContract,
                        paidAmount: finalPaid,
                        remainingAmount: finalRemain,
                        dueDate: row.due_date || '',
                        status: finalStatus,
                        statusLabel: finalStatusLabel,
                        managerName: row.manager_name || '',
                        notes: row.notes || '',
                        entries,
                      },
                    });
                  });
              }
            );
          }
        );
      }
    );
    return;
  }

  syncAllSubledgersToJournal(db)
    .catch(() => {})
    .finally(() => {
      res.json({ success: true, dsCode, delta, newAmount: reconciledVal, title: defaultTitle });
    });
});

// Xóa công nợ phải trả (Tự động xóa cascade các phiếu chi liên quan, hoàn trả tiền vào quỹ/ngân hàng & cập nhật sổ cái)
router.delete('/api/debts/payables/:id', (req, res) => {
  const targetId = req.params.id;

  db.get('SELECT * FROM debt_payables WHERE id = ? OR code = ?', [targetId, targetId], (err, payRow) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!payRow) {
      db.run('DELETE FROM debt_payables WHERE id = ? OR code = ?', [targetId, targetId]);
      return res.json({ success: true, message: 'Đã xóa công nợ phải trả' });
    }

    const payId = payRow.id;
    const payCode = payRow.code;
    const poCode = payRow.po_code;
    const suppName = payRow.supplier_name;

    let linkedVoucherCodes = [];
    try {
      const entries = JSON.parse(payRow.entries_json || '[]');
      entries.forEach((e) => {
        if (e.payments && Array.isArray(e.payments)) {
          e.payments.forEach((p) => {
            if (p.code) linkedVoucherCodes.push(p.code);
            if (p.paymentCode) linkedVoucherCodes.push(p.paymentCode);
          });
        }
      });
    } catch {}

    let voucherQuery = `
      SELECT * FROM financial_vouchers 
      WHERE (voucher_type = 'payment' OR voucher_type = 'PC')
        AND (
          reference_code = ? 
          OR reference_code = ?
          ${linkedVoucherCodes.length > 0 ? `OR voucher_code IN (${linkedVoucherCodes.map(() => '?').join(',')})` : ''}
          ${suppName ? "OR (partner_name = ? AND partner_type = 'supplier')" : ''}
        )
    `;
    let queryParams = [payCode, poCode || ''];
    if (linkedVoucherCodes.length > 0) queryParams.push(...linkedVoucherCodes);
    if (suppName) queryParams.push(suppName);

    db.all(voucherQuery, queryParams, (vErr, relatedVouchers) => {
      const vouchers = relatedVouchers || [];

      // Hoàn lại tiền vào quỹ / ngân hàng vì phiếu chi bị hủy
      vouchers.forEach((v) => {
        const vAmt = Number(v.amount) || 0;
        if (vAmt > 0) {
          const isCash = (v.payment_method || '').toLowerCase().includes('mặt') || v.credit_account === '1111';
          if (isCash) {
            db.run("UPDATE cash_and_bank_assets SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE type = 'cash'", [vAmt]);
          } else {
            db.run("UPDATE cash_and_bank_assets SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT id FROM cash_and_bank_assets WHERE type = 'bank' ORDER BY balance DESC LIMIT 1)", [vAmt]);
          }
        }

        // Xóa chi phí liên quan nếu có
        db.run("DELETE FROM financial_expenses WHERE code = ? OR id = ? OR reference_code = ?", [v.voucher_code, v.id, payCode]);

        // Xóa bút toán trong sổ nhật ký chung
        db.run("DELETE FROM accounting_journal_lines WHERE entry_id IN (SELECT id FROM accounting_journal_entries WHERE reference_code = ? OR entry_number = ?)", [v.voucher_code, v.voucher_code]);
        db.run("DELETE FROM accounting_journal_entries WHERE reference_code = ? OR entry_number = ?", [v.voucher_code, v.voucher_code]);
      });

      // Xóa các phiếu chi liên quan
      if (vouchers.length > 0) {
        const vCodes = vouchers.map((v) => v.voucher_code).filter(Boolean);
        const vIds = vouchers.map((v) => v.id).filter(Boolean);
        const allTargets = Array.from(new Set([...vCodes, ...vIds]));
        const ph = allTargets.map(() => '?').join(',');
        db.run(`DELETE FROM financial_vouchers WHERE id IN (${ph}) OR voucher_code IN (${ph})`, [...allTargets, ...allTargets]);
      }

      // Xóa bản ghi trong debt_payables
      db.run('DELETE FROM debt_payables WHERE id = ? OR code = ?', [payId, payCode], function(delErr) {
        if (delErr) return res.status(500).json({ error: delErr.message });
        syncAllSubledgersToJournal(db).catch((e) => console.warn('Lỗi auto-sync journal sau khi xóa phải trả:', e.message));
        res.json({
          success: true,
          message: `Đã xóa công nợ phải trả và tự động dọn dẹp ${vouchers.length} chứng từ chi liên quan, hoàn lại số dư tiền.`,
          deletedVouchersCount: vouchers.length
        });
      });
    });
  });
});

// ==========================================
// 3. NỢ VAY NGÂN HÀNG & TỔ CHỨC TÍN DỤNG (BANK LOANS)
// ==========================================

// Lấy danh sách nợ vay ngân hàng (chuẩn BCTC & quản trị tín dụng)
router.get('/api/debts/loans', (req, res) => {
  db.all('SELECT * FROM bank_loans ORDER BY created_at DESC', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    const formatted = (rows || []).map((r) => ({
      id: r.id,
      code: r.code,
      bankName: r.bank_name,
      contractCode: r.contract_code || '',
      facilityType: r.facility_type || 'working_capital',
      facilityLabel: r.facility_label || 'Vay vốn lưu động hạn mức',
      termType: r.term_type || 'short_term',
      loanLimit: Number(r.loan_limit) || 0,
      paidPrincipal: Number(r.paid_principal) || 0,
      remainingPrincipal: Number(r.remaining_principal !== undefined ? r.remaining_principal : (r.loan_limit - r.paid_principal)),
      dueWithin12m: Number(r.due_within_12m) || 0,
      interestRate: r.interest_rate || '7.5% / năm',
      interestRateVal: Number(r.interest_rate_val) || 7.5,
      interestType: r.interest_type || 'floating',
      interestPaymentDay: Number(r.interest_payment_day) || 25,
      monthlyInterestEst: Number(r.monthly_interest_est) || 0,
      startDate: r.start_date || '',
      maturityDate: r.maturity_date || '',
      collateralAssetId: r.collateral_asset_id || '',
      collateralName: r.collateral_name || '',
      collateralValue: Number(r.collateral_value) || 0,
      bankAccountId: r.bank_account_id || '',
      bankAccountNumber: r.bank_account_number || '',
      status: r.status || 'active',
      statusLabel: r.status_label || 'Dư nợ trong hạn',
      loanType: r.loan_type || '',
      notes: r.notes || '',
    }));
    res.json(formatted);
  });
});

// Thêm / cập nhật hợp đồng nợ vay
router.post('/api/debts/loans', (req, res) => {
  const b = req.body;
  const id = b.id || `LN-${Date.now()}`;
  const code = b.code || `VAY-${Date.now().toString().slice(-4)}`;
  const limit = Number(b.loanLimit) || 0;
  const paid = Number(b.paidPrincipal) || 0;
  const remain = Number(b.remainingPrincipal !== undefined ? b.remainingPrincipal : (limit - paid));
  const due12m = Number(b.dueWithin12m) || (b.termType === 'short_term' ? remain : 0);
  const rateVal = Number(b.interestRateVal) || 7.5;
  const monthlyInt = Number(b.monthlyInterestEst) || Math.round((remain * rateVal) / 100 / 12);

  const sql = `
    INSERT OR REPLACE INTO bank_loans (
      id, code, bank_name, contract_code, facility_type, facility_label,
      term_type, loan_limit, paid_principal, remaining_principal, due_within_12m,
      interest_rate, interest_rate_val, interest_type, interest_payment_day,
      monthly_interest_est, start_date, maturity_date, collateral_asset_id,
      collateral_name, collateral_value, bank_account_id, bank_account_number,
      status, status_label, loan_type, notes, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `;

  db.run(
    sql,
    [
      id,
      code,
      b.bankName || '',
      b.contractCode || '',
      b.facilityType || 'working_capital',
      b.facilityLabel || 'Vay vốn lưu động hạn mức',
      b.termType || 'short_term',
      limit,
      paid,
      remain,
      due12m,
      b.interestRate || `${rateVal}% / năm`,
      rateVal,
      b.interestType || 'floating',
      Number(b.interestPaymentDay) || 25,
      monthlyInt,
      b.startDate || '',
      b.maturityDate || '',
      b.collateralAssetId || '',
      b.collateralName || '',
      Number(b.collateralValue) || 0,
      b.bankAccountId || '',
      b.bankAccountNumber || '',
      b.status || 'active',
      b.statusLabel || 'Dư nợ trong hạn',
      b.loanType || '',
      b.notes || '',
    ],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true, id, message: 'Đã lưu thông tin nợ vay thành công' });
    }
  );
});

// Xóa hợp đồng nợ vay
router.delete('/api/debts/loans/:id', (req, res) => {
  db.run('DELETE FROM bank_loans WHERE id = ?', [req.params.id], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true, message: 'Đã xóa hợp đồng nợ vay' });
  });
});

// Lấy danh sách khế ước giải ngân (KUNN) theo Hợp đồng vay
router.get('/api/debts/loans/:id/drawdowns', (req, res) => {
  db.all(
    'SELECT * FROM bank_loan_drawdowns WHERE loan_id = ? ORDER BY drawdown_date DESC',
    [req.params.id],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      const formatted = (rows || []).map((r) => ({
        id: r.id,
        loanId: r.loan_id,
        drawdownCode: r.drawdown_code,
        drawdownDate: r.drawdown_date,
        maturityDate: r.maturity_date,
        amount: Number(r.amount) || 0,
        paidPrincipal: Number(r.paid_principal) || 0,
        remainingPrincipal: Number(r.remaining_principal) || 0,
        interestRate: Number(r.interest_rate) || 7.5,
        purpose: r.purpose || '',
        status: r.status || 'active',
      }));
      res.json(formatted);
    }
  );
});

// Thêm / Cập nhật Khế ước giải ngân
router.post('/api/debts/loans/:id/drawdowns', (req, res) => {
  const loanId = req.params.id;
  const b = req.body;
  const id = b.id || `KUNN-${Date.now()}`;
  const code = b.drawdownCode || `KUNN-${Date.now().toString().slice(-4)}`;
  const amt = Number(b.amount) || 0;
  const paid = Number(b.paidPrincipal) || 0;
  const remain = Number(b.remainingPrincipal !== undefined ? b.remainingPrincipal : (amt - paid));

  const sql = `
    INSERT OR REPLACE INTO bank_loan_drawdowns (
      id, loan_id, drawdown_code, drawdown_date, maturity_date,
      amount, paid_principal, remaining_principal, interest_rate,
      purpose, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  db.run(
    sql,
    [
      id,
      loanId,
      code,
      b.drawdownDate || '',
      b.maturityDate || '',
      amt,
      paid,
      remain,
      Number(b.interestRate) || 7.5,
      b.purpose || '',
      b.status || 'active',
    ],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true, id, message: 'Đã lưu khế ước giải ngân thành công' });
    }
  );
});

// Xóa khế ước giải ngân
router.delete('/api/debts/loans/drawdowns/:drawdownId', (req, res) => {
  db.run('DELETE FROM bank_loan_drawdowns WHERE id = ?', [req.params.drawdownId], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true, message: 'Đã xóa khế ước nhận nợ' });
  });
});

// ==========================================
// 4. QUẢN LÝ CHI PHÍ KINH DOANH (EXPENSES)
// ==========================================

// Lấy danh sách chi phí
router.get('/api/debts/expenses', (req, res) => {
  db.all('SELECT * FROM financial_expenses ORDER BY spend_date DESC, created_at DESC', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    const formatted = (rows || []).map((r) => ({
      id: r.id,
      code: r.code,
      title: r.title,
      category: r.category,
      categoryLabel: r.category_label,
      amount: Number(r.amount) || 0,
      department: r.department,
      spendDate: r.spend_date,
      spender: r.spender,
      status: r.status || 'approved',
      statusLabel: r.status_label || 'Đã chi tiền',
      notes: r.notes || '',
      debitAccount: r.debit_account || '',
      debitAccountName: r.debit_account_name || '',
      creditAccount: r.credit_account || '',
      creditAccountName: r.credit_account_name || '',
      operationType: r.operation_type || '',
      proposer: r.proposer || '',
    }));
    res.json(formatted);
  });
});

// Thêm / cập nhật chi phí (hỗ trợ định khoản Nợ/Có và auto-sync vào Sổ nhật ký chung)
router.post('/api/debts/expenses', (req, res) => {
  const b = req.body;
  const id = b.id || `EXP-${Date.now()}`;
  const code = b.code || `PC-${Date.now().toString().slice(-4)}`;
  const amt = Number(b.amount) || 0;

  const sql = `
    INSERT OR REPLACE INTO financial_expenses (
      id, code, title, category, category_label, amount, department,
      spend_date, spender, status, status_label, notes,
      debit_account, debit_account_name, credit_account, credit_account_name, operation_type, proposer,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `;

  db.run(
    sql,
    [
      id,
      code,
      b.title || '',
      b.category || 'production',
      b.categoryLabel || 'Chi phí sản xuất',
      amt,
      b.department || 'Khối Sản Xuất',
      b.spendDate || '',
      b.spender || '',
      b.status || 'approved',
      b.statusLabel || 'Đã chi tiền',
      b.notes || '',
      b.debitAccount || '',
      b.debitAccountName || '',
      b.creditAccount || '',
      b.creditAccountName || '',
      b.operationType || '',
      b.proposer || '',
    ],
    async function (err) {
      if (err) return res.status(500).json({ error: err.message });

      // 1. Cập nhật giảm số dư quỹ tiền mặt (TK 1111) hoặc tài khoản ngân hàng (TK 1121)
      if (amt > 0) {
        if (b.creditAccount === '1111') {
          db.run(
            "UPDATE cash_and_bank_assets SET balance = MAX(0, balance - ?) WHERE id = (SELECT id FROM cash_and_bank_assets WHERE type = 'cash' LIMIT 1)",
            [amt]
          );
        } else if (b.creditAccount === '1121') {
          db.run(
            "UPDATE cash_and_bank_assets SET balance = MAX(0, balance - ?) WHERE id = (SELECT id FROM cash_and_bank_assets WHERE type = 'bank' OR bank_name LIKE '%Vietcombank%' LIMIT 1)",
            [amt]
          );
        }
      }

      // 2. Tự động ghi / cập nhật vào bảng financial_vouchers để sẵn sàng truy xuất lại
      const isBank = (b.creditAccount || '1111') === '1121';
      const vSql = `
        INSERT INTO financial_vouchers (
          id, voucher_code, voucher_type, date, partner_type, partner_name,
          payer_receiver_name, amount, reason, payment_method, debit_account,
          credit_account, reference_code, notes, creator, accountant,
          cashier, director, has_stamp, status, updated_at
        ) VALUES (?, ?, 'payment', ?, 'other', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Phòng Tài chính - Kế toán', '', 'Lê Công Vụ', 1, 'completed', CURRENT_TIMESTAMP)
        ON CONFLICT(voucher_code) DO UPDATE SET
          date = excluded.date,
          amount = excluded.amount,
          partner_name = excluded.partner_name,
          payer_receiver_name = excluded.payer_receiver_name,
          reason = excluded.reason,
          payment_method = excluded.payment_method,
          debit_account = excluded.debit_account,
          credit_account = excluded.credit_account,
          reference_code = excluded.reference_code,
          notes = excluded.notes,
          creator = excluded.creator,
          updated_at = CURRENT_TIMESTAMP
      `;
      db.run(
        vSql,
        [
          id,
          code,
          b.spendDate || new Date().toLocaleDateString('vi-VN'),
          b.spender || b.department || 'Bộ phận nội bộ',
          b.proposer || b.spender || '',
          amt,
          b.title || 'Chi phí hoạt động',
          isBank ? 'Chuyển khoản' : 'Tiền mặt',
          b.debitAccount || '642',
          b.creditAccount || '1111',
          id,
          b.notes || 'Hóa đơn / Giấy đề nghị chi',
          b.spender || 'Nguyễn Thị Tuyết'
        ],
        (vErr) => {
          if (vErr) console.warn('Lỗi ghi financial_vouchers từ chi phí:', vErr.message);
        }
      );

      // 3. Tự động đồng bộ ngay vào Sổ nhật ký chung và tính toán lại toàn bộ Báo cáo tài chính
      try {
        await syncAllSubledgersToJournal(db);
        res.json({
          success: true,
          id,
          message: 'Đã lưu phiếu chi, tự động ghi Sổ nhật ký chung và cập nhật Báo cáo tài chính theo thời gian thực',
        });
      } catch (syncErr) {
        console.warn('Lỗi auto-sync journal sau khi lưu chi phí:', syncErr.message);
        res.json({ success: true, id, message: 'Đã lưu phiếu chi thành công' });
      }
    }
  );
});

// Xóa chi phí (Tự động hoàn tiền vào quỹ/ngân hàng, dọn dẹp phiếu chi, hoàn trả trạng thái lệnh chi & cập nhật sổ cái)
router.delete('/api/debts/expenses/:id', (req, res) => {
  const targetId = req.params.id;

  db.get('SELECT * FROM financial_expenses WHERE id = ? OR code = ?', [targetId, targetId], (err, expRow) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!expRow) {
      db.run('DELETE FROM financial_expenses WHERE id = ? OR code = ?', [targetId, targetId]);
      return res.json({ success: true, message: 'Đã xóa chi phí' });
    }

    const expAmt = Number(expRow.amount) || 0;
    const expCode = expRow.code;
    const creditAcc = expRow.credit_account || '1121';

    // 1. Hoàn lại số dư quỹ tiền mặt hoặc ngân hàng nếu chi phí đã được chi
    if (expAmt > 0 && expRow.status === 'approved') {
      if (creditAcc === '1111') {
        db.run("UPDATE cash_and_bank_assets SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE type = 'cash' LIMIT 1", [expAmt]);
      } else {
        db.run("UPDATE cash_and_bank_assets SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT id FROM cash_and_bank_assets WHERE type = 'bank' ORDER BY balance DESC LIMIT 1)", [expAmt]);
      }
    }

    // 2. Nếu chi phí gắn với Lệnh chi tiền, hoàn lại trạng thái Lệnh chi thành 'pending'
    db.run(
      "UPDATE payment_orders SET status = 'pending', status_label = 'Chờ chi tiền', voucher_id = NULL, executed_by = NULL, executed_date = NULL, updated_at = CURRENT_TIMESTAMP WHERE voucher_id = ? OR order_code = ? OR id = ?",
      [expCode, expRow.id, targetId]
    );

    // 3. Nếu là tạm ứng nhân viên, trả trạng thái tạm ứng về 'approved' (chưa giải ngân)
    if (expRow.operation_type === 'advance_payment' || expRow.category === 'advance') {
      db.run("UPDATE advance_payments SET review_status = 'approved', updated_at = CURRENT_TIMESTAMP WHERE code = ? OR purpose LIKE ?", [expRow.notes || '', `%${expRow.proposer || ''}%`]);
    }

    // 4. Xóa phiếu chi trong financial_vouchers
    db.run('DELETE FROM financial_vouchers WHERE voucher_code = ? OR id = ? OR reference_code = ?', [expCode, expRow.id, expCode]);

    // 5. Xóa bút toán sổ nhật ký chung
    db.run("DELETE FROM accounting_journal_lines WHERE entry_id IN (SELECT id FROM accounting_journal_entries WHERE reference_code = ? OR entry_number = ?)", [expCode, expCode]);
    db.run("DELETE FROM accounting_journal_entries WHERE reference_code = ? OR entry_number = ?", [expCode, expCode]);

    // 6. Xóa bản ghi trong financial_expenses
    db.run('DELETE FROM financial_expenses WHERE id = ? OR code = ?', [expRow.id, expCode], async function (delErr) {
      if (delErr) return res.status(500).json({ error: delErr.message });

      try {
        await syncAllSubledgersToJournal(db);
        res.json({ success: true, message: 'Đã xóa chi phí, hoàn trả tiền vào tài khoản và cập nhật sổ cái thành công' });
      } catch (syncErr) {
        console.warn('Lỗi auto-sync journal sau khi xóa chi phí:', syncErr.message);
        res.json({ success: true, message: 'Đã xóa chi phí' });
      }
    });
  });
});

// =========================================================================

// ==========================================
// HỆ THỐNG KẾ TOÁN & SỔ NHẬT KÝ CHUNG (GENERAL JOURNAL - MẪU S03a-DN)
// ==========================================

// Helper tự động sinh mã bút toán nếu chưa có
function generateNextJournalEntryNumber(prefix = 'PKT', callback) {
  const currentYear = new Date().getFullYear();
  const pattern = `${prefix}-${currentYear}-%`;
  db.get(
    'SELECT entry_number FROM accounting_journal_entries WHERE entry_number LIKE ? ORDER BY entry_number DESC LIMIT 1',
    [pattern],
    (err, row) => {
      if (err || !row) {
        return callback(null, `${prefix}-${currentYear}-0001`);
      }
      const parts = row.entry_number.split('-');
      const lastSeq = parseInt(parts[parts.length - 1], 10);
      const nextSeq = isNaN(lastSeq) ? 1 : lastSeq + 1;
      const nextNumber = `${prefix}-${currentYear}-${String(nextSeq).padStart(4, '0')}`;
      callback(null, nextNumber);
    }
  );
}

// 1. API Lấy danh mục hệ thống tài khoản kế toán
router.get('/api/finance/chart-of-accounts', (req, res) => {
  db.all('SELECT * FROM accounting_chart_of_accounts WHERE is_active = 1 ORDER BY code ASC', [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows || []);
  });
});

// 2. API Lấy danh sách Sổ nhật ký chung + Các dòng định khoản + Tổng hợp số liệu KPI
router.get('/api/finance/journal-entries', async (req, res) => {
  const { month, sourceModule, accountCode, search, forceSync } = req.query;

  // Chỉ đồng bộ lại toàn bộ khi được yêu cầu tường minh (forceSync=1) hoặc khi bảng đang rỗng
  try {
    const needSync = forceSync === '1' || forceSync === 'true';
    const existingCnt = needSync
      ? 0
      : await new Promise((resolve) => {
          db.get('SELECT COUNT(*) as c FROM accounting_journal_entries', [], (e, row) => resolve(e ? 0 : (row?.c || 0)));
        });
    if (needSync || existingCnt === 0) {
      await syncAllSubledgersToJournal(db);
    }
  } catch (syncErr) {
    console.warn('Lỗi auto-sync Sổ nhật ký chung:', syncErr.message);
  }

  let query = 'SELECT * FROM accounting_journal_entries WHERE 1=1';
  const params = [];

  if (month && month !== 'all') {
    query += ' AND entry_date LIKE ?';
    params.push(`${month}%`);
  }

  if (sourceModule && sourceModule !== 'ALL') {
    query += ' AND source_module = ?';
    params.push(sourceModule);
  }

  if (search && search.trim()) {
    const s = `%${search.trim()}%`;
    query += ` AND (entry_number LIKE ? OR reference_code LIKE ? OR description LIKE ? OR id IN (
      SELECT entry_id FROM accounting_journal_lines WHERE account_code LIKE ? OR description LIKE ? OR partner LIKE ?
    ))`;
    params.push(s, s, s, s, s, s);
  }

  query += ' ORDER BY entry_date DESC, created_at DESC';

  db.all(query, params, async (err, entries) => {
    if (err) return res.status(500).json({ error: err.message });

    if (!entries || entries.length === 0) {
      return res.json({
        entries: [],
        summary: {
          totalEntries: 0,
          totalDebit: 0,
          totalCredit: 0,
          isBalanced: true,
        },
      });
    }

    const entryIds = entries.map((e) => e.id);
    const CHUNK_SIZE = 400;
    const allLines = [];
    try {
      for (let i = 0; i < entryIds.length; i += CHUNK_SIZE) {
        const chunk = entryIds.slice(i, i + CHUNK_SIZE);
        const placeholders = chunk.map(() => '?').join(',');
        const chunkLines = await new Promise((resolve, reject) => {
          db.all(
            `SELECT * FROM accounting_journal_lines WHERE entry_id IN (${placeholders}) ORDER BY entry_id, line_number ASC`,
            chunk,
            (lErr, rows) => (lErr ? reject(lErr) : resolve(rows || []))
          );
        });
        allLines.push(...chunkLines);
      }
    } catch (lErr) {
      return res.status(500).json({ error: lErr.message });
    }

    const linesByEntry = {};
    for (const line of allLines) {
      if (!linesByEntry[line.entry_id]) linesByEntry[line.entry_id] = [];
      linesByEntry[line.entry_id].push({
        id: line.id,
        accountId: line.account_id,
        accountCode: line.account_code,
        accountName: line.account_name,
        type: line.type,
        amount: Number(line.amount || 0),
        description: line.description,
        partner: line.partner,
      });
    }

        let totalDebit = 0;
        let totalCredit = 0;

        let formattedEntries = entries.map((e) => {
          const entryLines = linesByEntry[e.id] || [];
          for (const l of entryLines) {
            if (l.type === 'DEBIT') totalDebit += l.amount;
            if (l.type === 'CREDIT') totalCredit += l.amount;
          }

          let entryTime = '';
          if (e.created_at) {
            const rawTs = String(e.created_at).trim();
            const timePart = rawTs.split(/[ T]/)[1] || '';
            if (timePart) {
              entryTime = timePart.slice(0, 5);
            }
          }

          return {
            id: e.id,
            entryNumber: e.entry_number,
            entryDate: e.entry_date,
            entryTime: entryTime || '08:30',
            documentDate: e.document_date || e.entry_date,
            referenceCode: e.reference_code,
            sourceModule: e.source_module,
            sourceLabel: e.source_label,
            description: e.description,
            totalAmount: Number(e.total_amount || 0),
            status: e.status,
            statusLabel: e.status_label,
            createdBy: e.created_by,
            createdAt: e.created_at,
            lines: entryLines,
          };
        });

        // Lọc theo accountCode nếu có
        if (accountCode && accountCode !== 'ALL') {
          formattedEntries = formattedEntries.filter((e) =>
            e.lines.some((l) => l.accountCode.startsWith(accountCode))
          );
        }

        const isBalanced = Math.abs(totalDebit - totalCredit) < 0.01;

        res.json({
          entries: formattedEntries,
          summary: {
            totalEntries: formattedEntries.length,
            totalDebit,
            totalCredit,
            isBalanced,
          },
        });
  });
});

// 3. API Thêm mới bút toán Sổ nhật ký chung (Validate Nợ = Có)
router.post('/api/finance/journal-entries', (req, res) => {
  const {
    entryNumber,
    entryDate,
    documentDate,
    referenceCode,
    sourceModule,
    sourceLabel,
    description,
    createdBy,
    lines,
  } = req.body;

  if (!description || !entryDate || !Array.isArray(lines) || lines.length < 2) {
    return res.status(400).json({ error: 'Bút toán phải có ngày ghi sổ, diễn giải và tối thiểu 2 dòng định khoản Nợ / Có' });
  }

  // Validate Cân đối định khoản: Tổng Nợ == Tổng Có
  let debitSum = 0;
  let creditSum = 0;

  for (const line of lines) {
    const amt = Number(line.amount || 0);
    if (amt <= 0) {
      return res.status(400).json({ error: 'Số tiền định khoản phải lớn hơn 0' });
    }
    if (line.type === 'DEBIT') debitSum += amt;
    else if (line.type === 'CREDIT') creditSum += amt;
    else {
      return res.status(400).json({ error: 'Loại định khoản phải là Nợ (DEBIT) hoặc Có (CREDIT)' });
    }
  }

  if (Math.abs(debitSum - creditSum) > 0.01) {
    return res.status(400).json({
      error: `Định khoản không cân đối! Tổng Nợ (${debitSum.toLocaleString('vi-VN')} đ) phải bằng Tổng Có (${creditSum.toLocaleString('vi-VN')} đ)`,
    });
  }

  const finalSourceModule = sourceModule || 'MANUAL';
  const prefix = finalSourceModule === 'CASH' ? 'UNC' : (finalSourceModule === 'ADVANCE' ? 'PC' : 'PKT');

  const proceedWithNumber = (finalNumber) => {
    const entryId = 'JE-' + Date.now();
    const docDate = documentDate || entryDate;
    const finalSourceLabel = sourceLabel || (
      finalSourceModule === 'PROCUREMENT' ? 'Mua hàng' :
      finalSourceModule === 'SALES' ? 'Bán hàng' :
      finalSourceModule === 'LOGISTICS' ? 'Kho vận' :
      finalSourceModule === 'CASH' ? 'Quỹ và Ngân hàng' :
      finalSourceModule === 'ADVANCE' ? 'Tạm ứng' : 'Thủ công'
    );

    const now = new Date();
    const localTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    const localCreatedAt = `${entryDate} ${localTimeStr}`;

    db.run(
      `INSERT INTO accounting_journal_entries (
        id, entry_number, entry_date, document_date, reference_code,
        source_module, source_label, description, total_amount, status,
        status_label, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', 'Đã ghi sổ', ?, ?, ?)`,
      [
        entryId,
        finalNumber,
        entryDate,
        docDate,
        referenceCode || null,
        finalSourceModule,
        finalSourceLabel,
        description.trim(),
        debitSum,
        createdBy || 'Kế toán tổng hợp',
        localCreatedAt,
        localCreatedAt,
      ],
      function (err) {
        if (err) return res.status(500).json({ error: err.message });

        const insertLineStmt = db.prepare(`
          INSERT INTO accounting_journal_lines (
            id, entry_id, line_number, account_id, account_code,
            account_name, type, amount, description, partner
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        let idx = 1;
        for (const line of lines) {
          insertLineStmt.run(
            'L-' + Date.now() + '-' + idx,
            entryId,
            idx++,
            line.accountId || line.accountCode,
            line.accountCode || line.accountId,
            line.accountName || line.accountCode,
            line.type,
            Number(line.amount || 0),
            line.description ? line.description.trim() : description.trim(),
            line.partner ? line.partner.trim() : null
          );
        }

        insertLineStmt.finalize((lErr) => {
          if (lErr) return res.status(500).json({ error: lErr.message });

          res.json({
            success: true,
            id: entryId,
            entryNumber: finalNumber,
            totalAmount: debitSum,
            message: `Đã ghi sổ thành công bút toán ${finalNumber}`,
          });
        });
      }
    );
  };

  if (entryNumber && entryNumber.trim()) {
    proceedWithNumber(entryNumber.trim());
  } else {
    generateNextJournalEntryNumber(prefix, (gErr, num) => {
      proceedWithNumber(num || `PKT-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`);
    });
  }
});

// 4. API Xóa bút toán
router.delete('/api/finance/journal-entries/:id', (req, res) => {
  const { id } = req.params;
  db.run('DELETE FROM accounting_journal_lines WHERE entry_id = ?', [id], (lErr) => {
    if (lErr) return res.status(500).json({ error: lErr.message });
    db.run('DELETE FROM accounting_journal_entries WHERE id = ?', [id], function (err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true, message: 'Đã xóa bút toán thành công' });
    });
  });
});

// 5. API Cập nhật bút toán
router.put('/api/finance/journal-entries/:id', (req, res) => {
  const { id } = req.params;
  const {
    entryDate,
    documentDate,
    referenceCode,
    description,
    sourceModule,
    sourceLabel,
    statusLabel,
    lines,
  } = req.body;

  if (!description || !entryDate) {
    return res.status(400).json({ error: 'Bút toán phải có ngày ghi sổ và diễn giải' });
  }

  const now = new Date();
  const localTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
  const localUpdatedAt = `${entryDate} ${localTimeStr}`;

  // If lines are provided, validate balance and update
  if (Array.isArray(lines) && lines.length >= 2) {
    let debitSum = 0;
    let creditSum = 0;
    for (const line of lines) {
      const amt = Number(line.amount || 0);
      if (amt <= 0) return res.status(400).json({ error: 'Số tiền định khoản phải lớn hơn 0' });
      if (line.type === 'DEBIT') debitSum += amt;
      else if (line.type === 'CREDIT') creditSum += amt;
      else return res.status(400).json({ error: 'Loại định khoản phải là Nợ hoặc Có' });
    }

    if (Math.abs(debitSum - creditSum) > 0.01) {
      return res.status(400).json({
        error: `Định khoản không cân đối! Tổng Nợ (${debitSum.toLocaleString('vi-VN')} đ) phải bằng Tổng Có (${creditSum.toLocaleString('vi-VN')} đ)`,
      });
    }

    db.run(
      `UPDATE accounting_journal_entries SET
        entry_date = ?, document_date = ?, reference_code = ?,
        description = ?, total_amount = ?, source_module = COALESCE(?, source_module),
        source_label = COALESCE(?, source_label), status_label = COALESCE(?, status_label),
        updated_at = ?
      WHERE id = ?`,
      [
        entryDate,
        documentDate || entryDate,
        referenceCode || null,
        description.trim(),
        debitSum,
        sourceModule || null,
        sourceLabel || null,
        statusLabel || null,
        localUpdatedAt,
        id,
      ],
      function (err) {
        if (err) return res.status(500).json({ error: err.message });

        db.run('DELETE FROM accounting_journal_lines WHERE entry_id = ?', [id], (delErr) => {
          if (delErr) return res.status(500).json({ error: delErr.message });

          const insertLineStmt = db.prepare(`
            INSERT INTO accounting_journal_lines (
              id, entry_id, line_number, account_id, account_code,
              account_name, type, amount, description, partner
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);

          let idx = 1;
          for (const line of lines) {
            insertLineStmt.run(
              'L-' + Date.now() + '-' + idx,
              id,
              idx++,
              line.accountId || line.accountCode,
              line.accountCode || line.accountId,
              line.accountName || line.accountCode,
              line.type,
              Number(line.amount || 0),
              line.description ? line.description.trim() : description.trim(),
              line.partner ? line.partner.trim() : null
            );
          }

          insertLineStmt.finalize((finalizeErr) => {
            if (finalizeErr) return res.status(500).json({ error: finalizeErr.message });
            res.json({ success: true, message: 'Đã cập nhật bút toán thành công', totalAmount: debitSum });
          });
        });
      }
    );
  } else {
    db.run(
      `UPDATE accounting_journal_entries SET
        entry_date = ?, document_date = ?, reference_code = ?,
        description = ?, source_module = COALESCE(?, source_module),
        source_label = COALESCE(?, source_label), status_label = COALESCE(?, status_label),
        updated_at = ?
      WHERE id = ?`,
      [
        entryDate,
        documentDate || entryDate,
        referenceCode || null,
        description.trim(),
        sourceModule || null,
        sourceLabel || null,
        statusLabel || null,
        localUpdatedAt,
        id,
      ],
      function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true, message: 'Đã cập nhật thông tin chứng từ thành công' });
      }
    );
  }
});

// 6. API Đối soát chứng từ trong Sổ nhật ký chung (Phương án A: Giữ nguyên chứng từ gốc, tự động tạo chứng từ đối soát DS-...)
router.post('/api/finance/journal-entries/:id/reconcile', (req, res) => {
  const { id } = req.params;
  const { newAmount, note } = req.body;

  const numNew = Number(newAmount);
  if (isNaN(numNew) || numNew < 0) {
    return res.status(400).json({ error: 'Số tiền đối soát không hợp lệ (không được âm)' });
  }

  db.get('SELECT * FROM accounting_journal_entries WHERE id = ?', [id], (err, entry) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!entry) return res.status(404).json({ error: 'Không tìm thấy chứng từ cần đối soát' });

    const origAmount = Number(entry.total_amount || 0);
    const finalAmount = numNew > 0 ? numNew : origAmount;
    const finalDelta = finalAmount - origAmount;
    const targetCode = String(entry.reference_code || entry.entry_number || '').trim();

    // 1. Cập nhật trạng thái đối soát và số tiền trên Sổ nhật ký chung
    db.run(
      `UPDATE accounting_journal_entries SET
        total_amount = ?,
        status_label = 'Đã đối soát',
        updated_at = datetime('now', 'localtime')
      WHERE id = ?`,
      [finalAmount, id],
      function (uErr) {
        if (uErr) return res.status(500).json({ error: uErr.message });

        // Cập nhật dòng định khoản theo tỉ lệ nếu số tiền thay đổi
        if (origAmount > 0 && Math.abs(finalDelta) > 0.01) {
          const ratio = finalAmount / origAmount;
          db.run(
            `UPDATE accounting_journal_lines SET amount = ROUND(amount * ?, 0) WHERE entry_id = ?`,
            [ratio, id],
            (lErr) => {
              if (lErr) console.warn('Lỗi cập nhật dòng định khoản khi đối soát:', lErr.message);
            }
          );
        }

        // 2. Phương án A: Nếu có chênh lệch (finalDelta !== 0), tự động sinh Phiếu đối soát DS-... liên kết với phiếu gốc
        if (Math.abs(finalDelta) > 0.01 && targetCode) {
          const now = new Date();
          const nowMs = now.getTime();
          const dd = String(now.getDate()).padStart(2, '0');
          const mm = String(now.getMonth() + 1).padStart(2, '0');
          const yyyy = now.getFullYear();
          const nowDateVN = `${dd}/${mm}/${yyyy}`;
          const nowTimeVN = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
          const dsCode = `DS-${yyyy}${mm}${dd}-${Math.floor(100 + Math.random() * 900)}`;
          const defaultTitle = (note && String(note).trim()) || `Đối soát chứng từ ${targetCode}`;

          // Xác định luồng Thu (receivable / inflow) hay Chi (payable / outflow)
          db.all(
            `SELECT * FROM accounting_journal_lines WHERE entry_id = ?`,
            [id],
            (linesErr, jLines) => {
              let isPayable = false;
              let isReceivable = false;
              let partnerName = '';

              for (const l of jLines || []) {
                if (l.partner && !partnerName) partnerName = l.partner.trim();
                if (l.type === 'CREDIT' && (l.account_code?.startsWith('111') || l.account_code?.startsWith('112'))) {
                  isPayable = true;
                }
                if (l.type === 'DEBIT' && (l.account_code?.startsWith('111') || l.account_code?.startsWith('112'))) {
                  isReceivable = true;
                }
              }

              if (targetCode.startsWith('PC-') || targetCode.startsWith('UNC-') || targetCode.startsWith('CHI-') || targetCode.startsWith('LC-')) {
                isPayable = true;
              } else if (targetCode.startsWith('PT-') || targetCode.startsWith('THU-')) {
                isReceivable = true;
              }

              // Mặc định nếu không xác định được thì dựa vào module
              if (!isPayable && !isReceivable) {
                if (entry.source_module === 'PROCUREMENT' || entry.source_module === 'ADVANCE') isPayable = true;
                else isReceivable = true;
              }

              const reconMeta = {
                refVoucherCode: targetCode,
                originalAmount: origAmount,
                reconciledAmount: finalAmount,
                deltaAmount: finalDelta,
                date: nowDateVN,
                time: nowTimeVN,
              };
              const debtDescription = `${defaultTitle}\n[RECON_META]:${JSON.stringify(reconMeta)}`;

              if (isPayable) {
                const partnerFinal = partnerName || 'Nhà cung cấp';
                const dsEntry = {
                  id: `ENT-DS-${nowMs}`,
                  code: dsCode,
                  refVoucherCode: targetCode,
                  title: defaultTitle,
                  date: nowDateVN,
                  time: nowTimeVN,
                  totalAmount: finalDelta,
                  paidAmount: finalDelta,
                  amount: finalDelta,
                  originalAmount: origAmount,
                  reconciledAmount: finalAmount,
                  deltaAmount: finalDelta,
                  remainingAmount: 0,
                  status: 'completed',
                  statusLabel: 'Đã đối soát',
                  type: 'reconciliation',
                  voucherType: 'reconciliation',
                  isReconciliation: true,
                  paymentMethod: 'Đối soát công nợ',
                  receiverName: partnerFinal,
                };

                // Lưu vào bảng Debt chuẩn Prisma
                db.run(
                  `INSERT INTO Debt (id, type, partnerName, amount, paidAmount, status, referenceId, description, dueDate, createdAt, updatedAt)
                   VALUES (?, 'PAYABLE', ?, 0, ?, 'PAID', ?, ?, ?, ?, ?)`,
                  [dsEntry.id, partnerFinal, finalDelta, dsCode, debtDescription, nowMs, nowMs, nowMs],
                  () => {
                    // Cập nhật vào debt_payables nếu có khoản nợ liên quan
                    db.get(
                      `SELECT * FROM debt_payables WHERE entries_json LIKE ? OR code = ? LIMIT 1`,
                      [`%${targetCode}%`, targetCode],
                      (pErr, pRow) => {
                        if (pRow) {
                          let pEntries = [];
                          try {
                            pEntries = JSON.parse(pRow.entries_json || '[]');
                          } catch {}
                          pEntries.push(dsEntry);

                          let billTotal = 0;
                          let paymentTotal = 0;
                          pEntries.forEach((e) => {
                            const isP =
                              e.isReconciliation ||
                              e.type === 'reconciliation' ||
                              e.type === 'payment' ||
                              String(e.code || '').startsWith('DS-') ||
                              String(e.code || '').startsWith('PC-') ||
                              String(e.code || '').startsWith('UNC-');
                            if (isP) paymentTotal += Number(e.paidAmount ?? e.totalAmount ?? e.amount) || 0;
                            else billTotal += Number(e.totalAmount ?? e.amount) || 0;
                          });

                          const finalTot = billTotal > 0 ? billTotal : Number(pRow.total_amount) || 0;
                          const finalP = Math.max(0, paymentTotal);
                          const finalRem = Math.max(0, finalTot - finalP);
                          const finalSt = finalRem <= 0 ? 'completed' : 'pending';
                          const finalStLbl = finalRem <= 0 ? 'Đã hoàn tất' : 'Chờ thanh toán';

                          db.run(
                            `UPDATE debt_payables SET total_amount = ?, paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                            [finalTot, finalP, finalRem, finalSt, finalStLbl, JSON.stringify(pEntries), pRow.id],
                            () => {
                              res.json({
                                success: true,
                                message: `Đã đối soát thành công chứng từ ${entry.entry_number}. Tự động tạo chứng từ đối soát ${dsCode} liên kết với phiếu ${targetCode}.`,
                                dsCode,
                                delta: finalDelta,
                                newAmount: finalAmount,
                                statusLabel: 'Đã đối soát',
                              });
                            }
                          );
                        } else {
                          res.json({
                            success: true,
                            message: `Đã đối soát thành công chứng từ ${entry.entry_number}. Tự động tạo chứng từ đối soát ${dsCode} liên kết với phiếu ${targetCode}.`,
                            dsCode,
                            delta: finalDelta,
                            newAmount: finalAmount,
                            statusLabel: 'Đã đối soát',
                          });
                        }
                      }
                    );
                  }
                );
              } else {
                // Luồng Thu (Phải thu / Receivables)
                const partnerFinal = partnerName || 'Khách hàng';
                const dsEntry = {
                  id: `ENT-DS-${nowMs}`,
                  code: dsCode,
                  refVoucherCode: targetCode,
                  title: defaultTitle,
                  date: nowDateVN,
                  time: nowTimeVN,
                  contractValue: finalDelta,
                  totalAmount: finalDelta,
                  paidAmount: finalDelta,
                  amount: finalDelta,
                  originalAmount: origAmount,
                  reconciledAmount: finalAmount,
                  deltaAmount: finalDelta,
                  remainingAmount: 0,
                  status: 'completed',
                  statusLabel: 'Đã đối soát',
                  type: 'reconciliation',
                  voucherType: 'reconciliation',
                  isReconciliation: true,
                  paymentMethod: 'Đối soát công nợ',
                  customerName: partnerFinal,
                };

                db.run(
                  `INSERT INTO Debt (id, type, partnerName, amount, paidAmount, status, referenceId, description, dueDate, createdAt, updatedAt)
                   VALUES (?, 'RECEIVABLE', ?, 0, ?, 'PAID', ?, ?, ?, ?, ?)`,
                  [dsEntry.id, partnerFinal, finalDelta, dsCode, debtDescription, nowMs, nowMs, nowMs],
                  () => {
                    db.get(
                      `SELECT * FROM debt_receivables WHERE entries_json LIKE ? OR code = ? LIMIT 1`,
                      [`%${targetCode}%`, targetCode],
                      (rErr, rRow) => {
                        if (rRow) {
                          let rEntries = [];
                          try {
                            rEntries = JSON.parse(rRow.entries_json || '[]');
                          } catch {}
                          rEntries.push(dsEntry);

                          let billTotal = 0;
                          let paymentTotal = 0;
                          rEntries.forEach((e) => {
                            const isP =
                              e.isReconciliation ||
                              e.type === 'reconciliation' ||
                              e.type === 'payment' ||
                              String(e.code || '').startsWith('DS-') ||
                              String(e.code || '').startsWith('PT-');
                            if (isP) paymentTotal += Number(e.paidAmount ?? e.contractValue ?? e.amount) || 0;
                            else billTotal += Number(e.contractValue ?? e.totalAmount ?? e.amount) || 0;
                          });

                          const finalTot = billTotal > 0 ? billTotal : Number(rRow.total_amount) || 0;
                          const finalP = Math.max(0, paymentTotal);
                          const finalRem = Math.max(0, finalTot - finalP);
                          const finalSt = finalRem <= 0 ? 'completed' : 'pending';
                          const finalStLbl = finalRem <= 0 ? 'Đã thu hồi' : 'Chờ thu';

                          db.run(
                            `UPDATE debt_receivables SET total_amount = ?, paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                            [finalTot, finalP, finalRem, finalSt, finalStLbl, JSON.stringify(rEntries), rRow.id],
                            () => {
                              res.json({
                                success: true,
                                message: `Đã đối soát thành công chứng từ ${entry.entry_number}. Tự động tạo chứng từ đối soát ${dsCode} liên kết với phiếu ${targetCode}.`,
                                dsCode,
                                delta: finalDelta,
                                newAmount: finalAmount,
                                statusLabel: 'Đã đối soát',
                              });
                            }
                          );
                        } else {
                          res.json({
                            success: true,
                            message: `Đã đối soát thành công chứng từ ${entry.entry_number}. Tự động tạo chứng từ đối soát ${dsCode} liên kết với phiếu ${targetCode}.`,
                            dsCode,
                            delta: finalDelta,
                            newAmount: finalAmount,
                            statusLabel: 'Đã đối soát',
                          });
                        }
                      }
                    );
                  }
                );
              }
            }
          );
        } else {
          // Không có chênh lệch hoặc không có mã phiếu liên kết
          res.json({
            success: true,
            message: `Đã xác nhận đối soát khớp số liệu chứng từ ${entry.entry_number}`,
            newAmount: finalAmount,
            statusLabel: 'Đã đối soát',
          });
        }
      }
    );
  });
});

// API QUẢN LÝ TẠM ỨNG (ADVANCE PAYMENTS)
// ==========================================

// Helper: Đồng bộ tự động từ PersonalRequest sang advance_payments và từ advance_payments sang advance_settlements
function ensureAdvanceTablesSynced(callback) {
  db.all(
    `SELECT pr.id, pr.type, pr.status, pr.reason, pr.details, pr.createdAt, pr.endDate,
            e.fullName as emp_name, e.code as emp_code, e.departmentName as emp_dept
     FROM PersonalRequest pr
     LEFT JOIN Employee e ON pr.employeeId = e.id
     WHERE lower(pr.type) IN ('advance', 'salary-advance', 'salary_advance', 'advance_payment')`,
    [],
    (prErr, prRows) => {
      const syncPersonalRows = (rows, idx, done) => {
        if (!rows || idx >= rows.length) return done();
        const r = rows[idx];
        let details = {};
        try {
          details = typeof r.details === 'string' ? JSON.parse(r.details) : r.details || {};
        } catch {
          details = {};
        }
        const itemCode = details.code || r.id;
        const amount = Number(details.advanceAmount || details.amount || 0);
        if (amount <= 0) return syncPersonalRows(rows, idx + 1, done);

        db.get(
          'SELECT id, status FROM advance_payments WHERE id = ? OR code = ?',
          [r.id, itemCode],
          (chkErr, existingAdv) => {
            if (!existingAdv) {
              const statusUpper = String(r.status || 'PENDING').toUpperCase();
              const mappedStatus =
                statusUpper === 'APPROVED' || statusUpper === 'COMPLETED'
                  ? 'approved'
                  : statusUpper === 'REJECTED' || statusUpper === 'CANCELLED'
                  ? 'rejected'
                  : 'pending';
              const empName = r.emp_name || details.applicantName || details.employeeName || 'Cán bộ nhân viên';
              const empCode = r.emp_code || details.employeeCode || 'NV-001';
              const dept = r.emp_dept || details.department || 'Phòng ban';
              const purpose = details.advancePurpose || details.purpose || details.title || r.reason || 'Tạm ứng chi phí';
              const isCash = details.paymentMethod === 'cash' || details.method === 'cash';
              const payMethod = isCash ? 'cash' : 'bank_transfer';
              const bankName = details.bankName || details.bankInfo?.bankName || 'Techcombank';
              const bankAcc = details.bankAccount || details.bankInfo?.accountNumber || '';
              const bankAccName = details.bankAccountName || details.bankInfo?.accountName || empName;
              const reqDate = details.createdAt
                ? String(details.createdAt).slice(0, 10)
                : r.createdAt
                ? new Date(r.createdAt).toLocaleDateString('vi-VN')
                : new Date().toLocaleDateString('vi-VN');
              const deadline = details.advanceDueDate || details.deadlineRefund || reqDate;
              const approver = details.approver || 'Phòng Tài chính – Kế toán';
              const note = details.note || details.content || '';

              db.run(
                `INSERT OR IGNORE INTO advance_payments (
                  id, code, employee_name, employee_code, department, purpose, project,
                  amount, requested_date, payment_method, bank_name, bank_account, bank_account_name,
                  status, review_status, approver, approved_date, deadline_refund, note, attached_docs_count
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
                [
                  r.id,
                  itemCode,
                  empName,
                  empCode,
                  dept,
                  purpose,
                  details.project || 'Nội bộ công ty',
                  amount,
                  reqDate,
                  payMethod,
                  isCash ? null : bankName,
                  isCash ? null : bankAcc,
                  isCash ? null : bankAccName,
                  mappedStatus,
                  mappedStatus === 'approved' ? 'approved' : 'unprocessed',
                  approver,
                  mappedStatus === 'approved' ? reqDate : null,
                  deadline,
                  note,
                ],
                () => syncPersonalRows(rows, idx + 1, done)
              );
            } else {
              syncPersonalRows(rows, idx + 1, done);
            }
          }
        );
      };

      syncPersonalRows(prRows || [], 0, () => {
        // Đồng bộ từ advance_payments sang advance_settlements cho các phiếu chưa bị từ chối
        db.all("SELECT * FROM advance_payments WHERE status != 'rejected'", [], (advErr, advRows) => {
          const syncAdvToSettlement = (list, i, finish) => {
            if (!list || i >= list.length) return finish();
            const adv = list[i];
            db.get(
              'SELECT id FROM advance_settlements WHERE advance_id = ? OR advance_code = ?',
              [adv.id, adv.code],
              (sErr, sRow) => {
                if (!sRow) {
                  db.run(
                    `INSERT OR IGNORE INTO advance_settlements (
                      id, advance_id, advance_code, employee_name, employee_code,
                      department, purpose, project, advance_amount, approved_date,
                      approver, deadline_refund, status, actual_spent, invoices, note
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unsettled', 0, '[]', ?)`,
                    [
                      `SET-${adv.id}`,
                      adv.id,
                      adv.code,
                      adv.employee_name,
                      adv.employee_code,
                      adv.department,
                      adv.purpose,
                      adv.project || 'Nội bộ công ty',
                      Number(adv.amount || 0),
                      adv.approved_date || adv.requested_date || new Date().toLocaleDateString('vi-VN'),
                      adv.approver || (adv.status === 'approved' ? 'Ban Giám đốc' : 'Chờ phê duyệt'),
                      adv.deadline_refund || adv.requested_date || '',
                      adv.note || '',
                    ],
                    () => syncAdvToSettlement(list, i + 1, finish)
                  );
                } else {
                  syncAdvToSettlement(list, i + 1, finish);
                }
              }
            );
          };
          syncAdvToSettlement(advRows || [], 0, callback);
        });
      });
    }
  );
}

// 1. Lấy danh sách phiếu tạm ứng
router.get('/api/advance-payments', (req, res) => {
  const queryAndSend = (shouldSyncBg) => {
    const query = 'SELECT * FROM advance_payments ORDER BY created_at DESC';
    db.all(query, [], (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      if ((!rows || rows.length === 0) && shouldSyncBg) {
        return ensureAdvanceTablesSynced(() => queryAndSend(false));
      }
      if (shouldSyncBg) {
        setTimeout(() => {
          try { ensureAdvanceTablesSynced(() => {}); } catch {}
        }, 50);
      }
      const parseDmyMs = (dStr) => {
        const m = String(dStr || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (!m) return 0;
        return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])).getTime();
      };
      const addFiveDaysVN = (dStr) => {
        const ms = parseDmyMs(dStr);
        const d = ms ? new Date(ms) : new Date();
        d.setDate(d.getDate() + 5);
        return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
      };
      const formatted = (rows || []).map((r) => {
        let deadlineVal = r.deadline_refund || '';
        if (!deadlineVal) {
          const mDate = String(r.purpose || r.note || '').match(/(\d{2}\/\d{2}\/\d{4})/);
          if (mDate) {
            deadlineVal = mDate[1];
          } else {
            const mSal = String(r.project || '').match(/(\d{1,2})\/(\d{4})/);
            if (mSal) {
              const lastDay = new Date(Number(mSal[2]), Number(mSal[1]), 0).getDate();
              deadlineVal = `${String(lastDay).padStart(2, '0')}/${String(mSal[1]).padStart(2, '0')}/${mSal[2]}`;
            } else {
              deadlineVal = addFiveDaysVN(r.requested_date);
            }
          }
        }
        const reqMs = parseDmyMs(r.requested_date);
        const deadMs = parseDmyMs(deadlineVal);
        if (reqMs > 0 && (!deadMs || deadMs < reqMs)) {
          deadlineVal = addFiveDaysVN(r.requested_date);
        }
        const rawProj = String(r.project || '').trim();
        const projectVal =
          rawProj.toLowerCase().includes('lương')
            ? 'Trừ tạm ứng vào lương'
            : rawProj === 'Tạm ứng công tác' || rawProj === 'Nội bộ công ty'
            ? ''
            : rawProj;
        const statusVal = r.status || 'pending';
        const reviewStatusVal =
          statusVal === 'approved'
            ? (r.review_status === 'disbursed' ? 'disbursed' : 'approved')
            : statusVal === 'rejected'
            ? 'rejected'
            : r.review_status || 'unprocessed';
        const rawAmt = Number(r.amount || 0);
        const appAmt = r.approved_amount !== null && r.approved_amount !== undefined && Number(r.approved_amount) > 0
          ? Number(r.approved_amount)
          : (statusVal === 'approved' ? rawAmt : undefined);
        return {
          id: r.id,
          code: r.code,
          employeeName: r.employee_name,
          employeeCode: r.employee_code,
          department: r.department,
          purpose: String(r.purpose || '').replace(/^'+|'+$/g, '').trim(),
          project: projectVal,
          amount: rawAmt,
          approvedAmount: appAmt,
          requestedDate: r.requested_date,
          paymentMethod: r.payment_method || 'bank_transfer',
          bankInfo: r.bank_name ? {
            bankName: r.bank_name,
            accountNumber: String(r.bank_account || '').replace(/^'+|'+$/g, '').trim(),
            accountName: String(r.bank_account_name || '').replace(/^'+|'+$/g, '').trim(),
          } : undefined,
          status: statusVal,
          reviewStatus: reviewStatusVal,
          approver: r.approver,
          approvedDate: r.approved_date,
          rejectReason: r.reject_reason,
          rejectedDate: r.rejected_date,
          deadlineRefund: deadlineVal,
          note: r.note,
          attachedDocsCount: r.attached_docs_count || 0,
          createdAt: r.created_at,
        };
      });
      res.json(formatted);
    });
  };
  queryAndSend(true);
});

// 2. Tạo mới phiếu đề nghị tạm ứng
router.post('/api/advance-payments', (req, res) => {
  const {
    id,
    code,
    employeeName,
    employeeCode,
    department,
    purpose,
    project,
    amount,
    requestedDate,
    paymentMethod,
    bankInfo,
    status,
    reviewStatus,
    deadlineRefund,
    note,
    attachedDocsCount,
  } = req.body;

  if (!purpose || !amount) {
    return res.status(400).json({ error: 'Mục đích và số tiền tạm ứng là bắt buộc' });
  }

  const itemId = id || `adv-${Date.now()}`;
  const itemCode = code || `TU-${new Date().getFullYear()}/${String(Date.now()).slice(-4)}`;

  const stmt = db.prepare(`
    INSERT INTO advance_payments (
      id, code, employee_name, employee_code, department, purpose, project,
      amount, requested_date, payment_method, bank_name, bank_account, bank_account_name,
      status, review_status, deadline_refund, note, attached_docs_count
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run([
    itemId,
    itemCode,
    employeeName || 'Cán bộ nhân viên',
    employeeCode || 'NV-001',
    department || 'Phòng Tài chính - Kế toán',
    purpose,
    project || '',
    Number(amount || 0),
    requestedDate || new Date().toISOString().split('T')[0],
    paymentMethod || 'bank_transfer',
    bankInfo?.bankName || null,
    bankInfo?.accountNumber || null,
    bankInfo?.accountName || null,
    status || 'pending',
    reviewStatus || 'unprocessed',
    deadlineRefund || '',
    note || '',
    attachedDocsCount || 0,
  ], function (err) {
    if (err) return res.status(500).json({ error: err.message });

    // Đồng bộ sang approval_documents cho Ban Giám đốc phê duyệt
    const advDocId = `APR-${itemId}`;
    const advAmt = Number(amount || 0);
    const advSummary = `Mục đích: ${purpose} • Dự án: ${project || 'Chung'} • Hạn hoàn ứng: ${deadlineRefund || 'Chưa xác định'}`;
    const advContent = `Kính gửi Ban Giám đốc,\n\nTôi là ${employeeName || 'Cán bộ'} thuộc bộ phận ${department || 'Phòng ban'}.\nTôi làm đơn đề xuất Ban Giám đốc phê duyệt tạm ứng số tiền: ${advAmt.toLocaleString('vi-VN')} đ.\n- Mục đích: ${purpose}\n- Dự án liên quan: ${project || 'Chung'}\n- Hạn hoàn ứng: ${deadlineRefund || 'Chưa xác định'}\n- Phương thức thanh toán: ${paymentMethod === 'cash' ? 'Tiền mặt' : `Chuyển khoản (${bankInfo?.bankName || ''} - STK: ${bankInfo?.accountNumber || ''})`}\n\nKính mong Ban Giám đốc xem xét phê duyệt.`;

    db.run(
      `INSERT OR REPLACE INTO approval_documents (
        id, code, title, doc_type, doc_type_name, department,
        submitter, submitter_code, submitter_role, submit_date,
        value, value_label, summary, content, priority, status, is_read,
        created_at, updated_at
      ) VALUES (?, ?, ?, 'advance', 'Yêu cầu tạm ứng', ?, ?, ?, 'Cán bộ', ?, ?, ?, ?, ?, 'high', ?, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [
        advDocId,
        itemCode,
        `Đề nghị tạm ứng ${advAmt.toLocaleString('vi-VN')} đ - ${employeeName || 'Cán bộ'}`,
        department || 'Kế toán',
        employeeName || 'Cán bộ',
        employeeCode || '',
        requestedDate || new Date().toLocaleDateString('vi-VN'),
        advAmt,
        `${advAmt.toLocaleString('vi-VN')} đ`,
        advSummary,
        advContent,
        status || 'pending'
      ],
      (aprErr) => {
        if (aprErr) console.warn('[Auto-Sync] Lỗi chèn approval_documents từ advance-payments:', aprErr);
      }
    );

    // Đồng bộ sang advance_settlements để theo dõi trên cả Bước 2
    db.run(
      `INSERT OR IGNORE INTO advance_settlements (
        id, advance_id, advance_code, employee_name, employee_code,
        department, purpose, project, advance_amount, approved_date,
        approver, deadline_refund, status, actual_spent, invoices, note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unsettled', 0, '[]', ?)`,
      [
        `SET-${itemId}`,
        itemId,
        itemCode,
        employeeName || 'Cán bộ nhân viên',
        employeeCode || 'NV-001',
        department || 'Phòng Tài chính - Kế toán',
        purpose,
        project || 'Nội bộ công ty',
        advAmt,
        requestedDate || new Date().toLocaleDateString('vi-VN'),
        'Phòng Tài chính – Kế toán',
        deadlineRefund || '',
        note || '',
      ],
      () => {}
    );

    res.status(201).json({
      id: itemId,
      code: itemCode,
      employeeName,
      employeeCode,
      department,
      purpose,
      project,
      amount: Number(amount),
      requestedDate,
      paymentMethod,
      bankInfo,
      status: status || 'pending',
      reviewStatus: reviewStatus || 'unprocessed',
      deadlineRefund,
      note,
      attachedDocsCount,
    });
  });
  stmt.finalize();
});

// 3. Cập nhật phiếu tạm ứng (Duyệt, từ chối, chỉnh sửa)
router.put('/api/advance-payments/:id', (req, res) => {
  const { id } = req.params;
  const {
    status,
    reviewStatus,
    approver,
    approvedDate,
    rejectReason,
    rejectedDate,
    purpose,
    project,
    amount,
    approvedAmount,
    deadlineRefund,
    note,
    paymentMethod,
    bankInfo,
  } = req.body;

  let query = 'UPDATE advance_payments SET updated_at = CURRENT_TIMESTAMP';
  const params = [];

  if (status !== undefined) { query += ', status = ?'; params.push(status); }
  if (reviewStatus !== undefined) { query += ', review_status = ?'; params.push(reviewStatus); }
  if (approver !== undefined) { query += ', approver = ?'; params.push(approver); }
  if (approvedDate !== undefined) { query += ', approved_date = ?'; params.push(approvedDate); }
  if (rejectReason !== undefined) { query += ', reject_reason = ?'; params.push(rejectReason); }
  if (rejectedDate !== undefined) { query += ', rejected_date = ?'; params.push(rejectedDate); }
  if (purpose !== undefined) { query += ', purpose = ?'; params.push(purpose); }
  if (project !== undefined) { query += ', project = ?'; params.push(project); }
  if (amount !== undefined) { query += ', amount = ?'; params.push(Number(amount)); }
  if (approvedAmount !== undefined) { query += ', approved_amount = ?'; params.push(Number(approvedAmount)); }
  if (deadlineRefund !== undefined) { query += ', deadline_refund = ?'; params.push(deadlineRefund); }
  if (note !== undefined) { query += ', note = ?'; params.push(note); }
  if (paymentMethod !== undefined) { query += ', payment_method = ?'; params.push(paymentMethod); }
  if (bankInfo?.bankName !== undefined) { query += ', bank_name = ?'; params.push(bankInfo.bankName); }
  if (bankInfo?.accountNumber !== undefined) { query += ', bank_account = ?'; params.push(bankInfo.accountNumber); }
  if (bankInfo?.accountName !== undefined) { query += ', bank_account_name = ?'; params.push(bankInfo.accountName); }

  query += ' WHERE id = ? OR code = ?';
  params.push(id, id);

  db.run(query, params, function (err) {
    if (err) return res.status(500).json({ error: err.message });

    db.get('SELECT * FROM advance_payments WHERE id = ? OR code = ?', [id, id], (findErr, adv) => {
      if (!findErr && adv) {
        // Đồng bộ sang approval_documents, personal_requests và PersonalRequest (Prisma)
        if (status !== undefined) {
          const syncStatus = status === 'approved' ? 'approved' : (status === 'rejected' ? 'rejected' : 'pending');
          const syncUpper = syncStatus.toUpperCase();
          db.run(
            `UPDATE approval_documents
             SET status = ?, approved_by = ?, approval_date = ?, rejection_reason = ?, updated_at = CURRENT_TIMESTAMP
             WHERE code = ? OR id = ? OR id = ?`,
            [syncStatus, adv.approver || 'Ban Giám đốc', adv.approved_date || null, adv.reject_reason || null, adv.code, `APR-${id}`, `APR-REQ-${id}`],
            () => {}
          );
          db.run(
            `UPDATE personal_requests
             SET status = ?, status_label = ?, approver = ?, approval_date = ?, rejection_reason = ?, updated_at = CURRENT_TIMESTAMP
             WHERE code = ? OR id = ?`,
            [syncStatus, syncStatus === 'approved' ? 'Đã duyệt' : (syncStatus === 'rejected' ? 'Từ chối' : 'Chờ duyệt'), adv.approver || 'Ban Giám đốc', adv.approved_date || null, adv.reject_reason || null, adv.code, adv.id],
            () => {}
          );
          db.get('SELECT id, details FROM PersonalRequest WHERE id = ? OR id = ?', [adv.id, adv.code], (prErr, prRow) => {
            if (!prErr && prRow) {
              let d = {};
              try { d = typeof prRow.details === 'string' ? JSON.parse(prRow.details) : prRow.details || {}; } catch {}
              d.status = syncStatus;
              d.statusLabel = syncStatus === 'approved' ? 'Đã duyệt' : syncStatus === 'rejected' ? 'Từ chối' : 'Chờ duyệt';
              if (adv.approver) d.approver = adv.approver;
              if (adv.approved_date) d.approvalDate = adv.approved_date;
              if (adv.reject_reason) d.rejectionReason = adv.reject_reason;
              db.run(
                'UPDATE PersonalRequest SET status = ?, details = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?',
                [syncUpper, JSON.stringify(d), prRow.id],
                () => {}
              );
            }
          });
        }

        // Khi duyệt (status === 'approved'), tự động đồng bộ sang bảng advance_settlements để theo dõi hoàn ứng và tự sinh Lệnh chi tiền
        if (status === 'approved') {
          const effectiveApprovedAmt =
            adv.approved_amount !== null && adv.approved_amount !== undefined && Number(adv.approved_amount) > 0
              ? Number(adv.approved_amount)
              : Number(adv.amount || 0);
          db.get('SELECT id FROM advance_settlements WHERE advance_id = ? OR advance_code = ?', [adv.id, adv.code], (setErr, setRow) => {
            if (!setRow) {
              const settlementId = `SET-${adv.id}`;
              db.run(`
                INSERT INTO advance_settlements (
                  id, advance_id, advance_code, employee_name, employee_code,
                  department, purpose, project, advance_amount, approved_date,
                  approver, deadline_refund, status, actual_spent, invoices
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unsettled', 0, '[]')
              `, [
                settlementId,
                adv.id,
                adv.code,
                adv.employee_name,
                adv.employee_code,
                adv.department,
                adv.purpose,
                adv.project,
                effectiveApprovedAmt,
                adv.approved_date || new Date().toISOString().split('T')[0],
                adv.approver || 'Ban Giám Đốc',
                adv.deadline_refund,
              ]);
            } else {
              db.run(
                `UPDATE advance_settlements
                 SET approver = ?, approved_date = ?, advance_amount = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [adv.approver || 'Ban Giám Đốc', adv.approved_date || new Date().toISOString().split('T')[0], effectiveApprovedAmt, setRow.id],
                () => {}
              );
            }
          });

          // Tự sinh Lệnh chi tiền trong bảng payment_orders để hiển thị ở Trang Tổng quan
          const poRefCode = adv.code || adv.id;
          const poId = `PO-ADV-${poRefCode}`;
          const poOrderCode = `LC-${String(poRefCode).replace(/^(YC-|YCU-)/, '')}`;
          const todayVN = adv.approved_date || new Date().toLocaleDateString('vi-VN');
          const approverLabel = adv.approver || 'Ban Giám Đốc';
          const beneficiaryName = adv.employee_name || 'Cán bộ nhân viên';
          const deptName = adv.department || 'Phòng ban Seajong';
          const purposeText = adv.purpose || `Chi tạm ứng ${poRefCode}`;
          const amountNum = effectiveApprovedAmt;
          if (amountNum > 0) {
            db.get(
              `SELECT id FROM payment_orders WHERE id = ? OR order_code = ? OR (ref_code = ? AND status != 'completed') LIMIT 1`,
              [poId, poOrderCode, poRefCode],
              (poFindErr, poExisting) => {
                if (!poFindErr && poExisting) {
                  db.run(
                    `UPDATE payment_orders SET
                      amount = ?,
                      amount_in_words = ?,
                      title = ?,
                      beneficiary_name = ?,
                      department = ?,
                      purpose = ?,
                      approved_by = ?,
                      approved_date = ?,
                      status = 'pending',
                      status_label = 'Chờ chi tiền',
                      updated_at = CURRENT_TIMESTAMP
                     WHERE id = ?`,
                    [
                      amountNum,
                      numberToVietnameseWords(amountNum),
                      `Chi tạm ứng ${poRefCode} - ${beneficiaryName}`,
                      beneficiaryName,
                      deptName,
                      purposeText,
                      approverLabel,
                      todayVN,
                      poExisting.id,
                    ],
                    () => {}
                  );
                } else {
                  db.run(
                    `INSERT INTO payment_orders (
                      id, order_code, ref_type, ref_id, ref_code, title,
                      beneficiary_name, beneficiary_code, department,
                      amount, amount_in_words, payment_method, bank_name, bank_account, bank_branch,
                      purpose, due_date, approved_by, approved_date, approval_note,
                      status, status_label, created_at, updated_at
                    ) VALUES (?, ?, 'advance_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, 'pending', 'Chờ chi tiền', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
                    [
                      poId,
                      poOrderCode,
                      adv.id,
                      poRefCode,
                      `Chi tạm ứng ${poRefCode} - ${beneficiaryName}`,
                      beneficiaryName,
                      adv.employee_id || adv.employee_code || 'NV',
                      deptName,
                      amountNum,
                      numberToVietnameseWords(amountNum),
                      adv.payment_method || 'bank_transfer',
                      adv.bank_name || '',
                      adv.bank_account || '',
                      purposeText,
                      adv.due_date || adv.deadline_refund || todayVN,
                      approverLabel,
                      todayVN,
                      'Đã phê duyệt yêu cầu tạm ứng',
                    ],
                    () => {}
                  );
                }
              }
            );
          }
        } else if (status === 'rejected') {
          db.run("DELETE FROM advance_settlements WHERE (advance_id = ? OR advance_code = ?) AND status = 'unsettled'", [adv.id, adv.code], () => {});
          db.run("DELETE FROM payment_orders WHERE (ref_code = ? OR ref_id = ?) AND status != 'completed'", [adv.code, adv.id], () => {});
        }
      }
    });

    res.json({ success: true, message: 'Cập nhật phiếu tạm ứng thành công' });
  });
});

// 4. Xóa phiếu tạm ứng
router.delete('/api/advance-payments/:id', (req, res) => {
  const { id } = req.params;
  db.get('SELECT code FROM advance_payments WHERE id = ?', [id], (findErr, adv) => {
    const advCode = adv?.code;
    db.run('DELETE FROM advance_payments WHERE id = ?', [id], function (err) {
      if (err) return res.status(500).json({ error: err.message });
      // Đồng thời xóa khỏi bảng settlement nếu có
      db.run('DELETE FROM advance_settlements WHERE advance_id = ? OR advance_code = ?', [id, advCode || id]);
      if (advCode) {
        db.run('DELETE FROM approval_documents WHERE code = ? OR id = ?', [advCode, `APR-${id}`], () => {});
      }
      res.json({ success: true, message: 'Đã xóa phiếu tạm ứng' });
    });
  });
});

// ==========================================
// API QUẢN LÝ HOÀN TẠM ỨNG (ADVANCE SETTLEMENTS)
// ==========================================

// 1. Lấy danh sách hoàn tạm ứng
router.get('/api/advance-settlements', (req, res) => {
  const queryAndSend = (shouldSyncBg) => {
    const query = 'SELECT * FROM advance_settlements ORDER BY created_at DESC';
    db.all(query, [], (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      if ((!rows || rows.length === 0) && shouldSyncBg) {
        return ensureAdvanceTablesSynced(() => queryAndSend(false));
      }
      if (shouldSyncBg) {
        setTimeout(() => {
          try { ensureAdvanceTablesSynced(() => {}); } catch {}
        }, 50);
      }
      const formatted = (rows || []).map((r) => {
        let invoices = [];
        try {
          invoices = r.invoices ? JSON.parse(r.invoices) : [];
        } catch (e) {
          invoices = [];
        }
        return {
          id: r.id,
          advanceId: r.advance_id,
          advanceCode: r.advance_code,
          settlementCode: r.settlement_code,
          employeeName: r.employee_name,
          employeeCode: r.employee_code,
          department: r.department,
          purpose: r.purpose,
          project: r.project,
          advanceAmount: Number(r.advance_amount || 0),
          approvedDate: r.approved_date,
          approver: r.approver,
          deadlineRefund: r.deadline_refund,
          settlementDate: r.settlement_date,
          actualSpent: Number(r.actual_spent || 0),
          status: r.status || 'unsettled',
          invoices,
          note: r.note,
          createdAt: r.created_at,
        };
      });
      res.json(formatted);
    });
  };
  queryAndSend(true);
});

// 2. Tạo mới / lưu quyết toán hoàn tạm ứng
router.post('/api/advance-settlements', (req, res) => {
  const {
    id,
    advanceId,
    advanceCode,
    settlementCode,
    employeeName,
    employeeCode,
    department,
    purpose,
    project,
    advanceAmount,
    approvedDate,
    approver,
    deadlineRefund,
    settlementDate,
    actualSpent,
    status,
    invoices,
    note,
  } = req.body;

  const itemId = id || `set-${Date.now()}`;
  const stmt = db.prepare(`
    INSERT INTO advance_settlements (
      id, advance_id, advance_code, settlement_code, employee_name, employee_code,
      department, purpose, project, advance_amount, approved_date, approver,
      deadline_refund, settlement_date, actual_spent, status, invoices, note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run([
    itemId,
    advanceId || null,
    advanceCode,
    settlementCode || null,
    employeeName,
    employeeCode,
    department,
    purpose,
    project,
    Number(advanceAmount || 0),
    approvedDate,
    approver,
    deadlineRefund,
    settlementDate || null,
    Number(actualSpent || 0),
    status || 'unsettled',
    JSON.stringify(invoices || []),
    note || '',
  ], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    syncAllSubledgersToJournal(db).catch((e) => console.warn('Lỗi đồng bộ journal sau khi tạo quyết toán tạm ứng:', e.message));
    res.status(201).json({ success: true, id: itemId });
  });
  stmt.finalize();
});

// 3. Cập nhật hồ sơ hoàn tạm ứng
router.put('/api/advance-settlements/:id', (req, res) => {
  const { id } = req.params;
  const {
    settlementCode,
    settlementDate,
    actualSpent,
    status,
    invoices,
    note,
  } = req.body;

  let query = 'UPDATE advance_settlements SET updated_at = CURRENT_TIMESTAMP';
  const params = [];

  if (settlementCode !== undefined) { query += ', settlement_code = ?'; params.push(settlementCode); }
  if (settlementDate !== undefined) { query += ', settlement_date = ?'; params.push(settlementDate); }
  if (actualSpent !== undefined) { query += ', actual_spent = ?'; params.push(Number(actualSpent)); }
  if (status !== undefined) { query += ', status = ?'; params.push(status); }
  if (invoices !== undefined) { query += ', invoices = ?'; params.push(JSON.stringify(invoices)); }
  if (note !== undefined) { query += ', note = ?'; params.push(note); }

  query += ' WHERE id = ?';
  params.push(id);

  db.run(query, params, function (err) {
    if (err) return res.status(500).json({ error: err.message });
    syncAllSubledgersToJournal(db).catch((e) => console.warn('Lỗi đồng bộ journal sau khi cập nhật quyết toán tạm ứng:', e.message));
    res.json({ success: true, message: 'Cập nhật quyết toán hoàn ứng thành công' });
  });
});

// 4. Xóa hồ sơ hoàn ứng
router.delete('/api/advance-settlements/:id', (req, res) => {
  const { id } = req.params;
  db.run('DELETE FROM advance_settlements WHERE id = ?', [id], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    syncAllSubledgersToJournal(db).catch((e) => console.warn('Lỗi đồng bộ journal sau khi xóa quyết toán tạm ứng:', e.message));
    res.json({ success: true, message: 'Đã xóa hồ sơ hoàn ứng' });
  });
});

// ==========================================
// API QUẢN LÝ LỆNH CHI TIỀN (PAYMENT ORDERS)
// Gửi từ Ban Giám đốc sang Bộ phận Kế toán
// ==========================================

// 1. Lấy danh sách lệnh chi tiền
router.get('/api/finance/payment-orders', (req, res) => {
  const { status, ref_type, search } = req.query;
  let sql = 'SELECT * FROM payment_orders WHERE 1=1';
  const params = [];

  if (status && status !== 'all') {
    sql += ' AND status = ?';
    params.push(status);
  }
  if (ref_type && ref_type !== 'all') {
    sql += ' AND ref_type = ?';
    params.push(ref_type);
  }
  if (search) {
    sql += ' AND (order_code LIKE ? OR title LIKE ? OR beneficiary_name LIKE ? OR ref_code LIKE ?)';
    const term = `%${search}%`;
    params.push(term, term, term, term);
  }

  sql += " ORDER BY CASE WHEN ref_type IN ('purchase_order_deposit', 'payable_payment', 'advance_supplier') THEN 0 ELSE 1 END, created_at DESC, rowid DESC";

  db.all(sql, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    const formatted = (rows || []).map((r) => ({
      id: r.id,
      orderCode: r.order_code,
      refType: r.ref_type,
      refId: r.ref_id,
      refCode: r.ref_code,
      title: r.title,
      beneficiaryName: r.beneficiary_name,
      beneficiaryCode: r.beneficiary_code,
      department: r.department,
      amount: Number(r.amount || 0),
      amountInWords: r.amount_in_words,
      paymentMethod: r.payment_method,
      bankName: r.bank_name,
      bankAccount: r.bank_account,
      bankBranch: r.bank_branch,
      purpose: r.purpose,
      dueDate: r.due_date,
      approvedBy: r.approved_by,
      approvedDate: r.approved_date,
      approvalNote: r.approval_note,
      status: r.status,
      statusLabel: r.status_label,
      executedBy: r.executed_by,
      executedDate: r.executed_date,
      voucherId: r.voucher_id,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
    res.json(formatted);
  });
});


// 2. Tạo mới một lệnh chi tiền thủ công (nếu cần)
router.post('/api/finance/payment-orders', (req, res) => {
  const b = req.body;
  if (!b.amount || !b.beneficiaryName) {
    return res.status(400).json({ error: 'Thiếu số tiền hoặc người thụ hưởng' });
  }

  const orderId = b.id || `PO-${Date.now()}`;
  const orderCode = b.orderCode || `LC-${Date.now().toString().slice(-6)}`;
  const nowStr = new Date().toLocaleDateString('vi-VN');
  const amountVal = Number(b.amount || 0);

  // Nếu là Lệnh chi tiền được duyệt từ một Yêu cầu chi tiền (submitted_director) hoặc đã tồn tại theo mã hồ sơ tham chiếu, cập nhật trực tiếp bản ghi đó thay vì tạo trùng
  if (b.status !== 'submitted_director' && (b.refCode || b.id)) {
    db.get(
      `SELECT id FROM payment_orders WHERE (id = ? OR order_code = ? OR ref_code = ?) AND status != 'completed' LIMIT 1`,
      [orderId, b.refCode || orderCode, b.refCode || ''],
      (findErr, existingRow) => {
        if (!findErr && existingRow) {
          db.run(
            `UPDATE payment_orders
             SET order_code = ?,
                 ref_code = ?,
                 title = ?,
                 beneficiary_name = ?,
                 department = ?,
                 amount = ?,
                 amount_in_words = ?,
                 purpose = ?,
                 status = 'pending',
                 status_label = 'Chờ chi tiền',
                 approved_by = ?,
                 approved_date = ?,
                 approval_note = ?,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [
              orderCode,
              b.refCode || '',
              b.title || `Lệnh chi tiền: ${b.purpose || b.beneficiaryName}`,
              b.beneficiaryName,
              b.department || 'Tài chính - Kế toán',
              amountVal,
              b.amountInWords || numberToVietnameseWords(amountVal),
              b.purpose || b.title || '',
              b.approvedBy || 'Ban Giám đốc',
              b.approvedDate || nowStr,
              b.approvalNote || '',
              existingRow.id,
            ],
            function (upErr) {
              if (upErr) return res.status(500).json({ error: upErr.message });
              return res.status(200).json({ success: true, id: existingRow.id, orderCode });
            }
          );
          return;
        }
        insertNewPaymentOrder();
      }
    );
    return;
  }

  insertNewPaymentOrder();

  function insertNewPaymentOrder() {
  const stmt = db.prepare(`
    INSERT INTO payment_orders (
      id, order_code, ref_type, ref_id, ref_code, title,
      beneficiary_name, beneficiary_code, department,
      amount, amount_in_words, payment_method, bank_name, bank_account, bank_branch,
      purpose, due_date, approved_by, approved_date, approval_note,
      status, status_label, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
  `);

  stmt.run([
    orderId,
    orderCode,
    b.refType || 'advance',
    b.refId || null,
    b.refCode || null,
    b.title || `Lệnh chi tiền: ${b.purpose || b.beneficiaryName}`,
    b.beneficiaryName,
    b.beneficiaryCode || 'NV',
    b.department || 'Ban giám đốc',
    amountVal,
    b.amountInWords || readVietnameseCurrency(amountVal),
    b.paymentMethod || 'bank_transfer',
    b.bankName || '',
    b.bankAccount || '',
    b.bankBranch || '',
    b.purpose || '',
    b.dueDate || nowStr,
    b.approvedBy || 'Ban Giám đốc',
    b.approvedDate || nowStr,
    b.approvalNote || '',
    b.status || 'pending',
    b.statusLabel || 'Chờ chi tiền',
  ], function (err) {
    if (err) return res.status(500).json({ error: err.message });

    // Nếu là yêu cầu trình Giám đốc duyệt (submitted_director), tự động đồng bộ vào bảng approval_documents trong SQLite
    if (b.status === 'submitted_director') {
      const docId = `APR-${orderCode}`;
      const docSummary = `Đối tác: ${b.beneficiaryName} • Số tiền: ${amountVal.toLocaleString('vi-VN')} đ • Hình thức: ${b.paymentMethod === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'} • Mục đích: ${b.purpose || b.title}`;
      const docContent = b.content || `Kính gửi Ban Giám đốc,\n\nBộ phận Kế toán kính trình Ban Giám đốc xem xét phê duyệt lệnh chi tiền / tạm ứng cho đối tác:\n- Thụ hưởng: ${b.beneficiaryName}\n- Số tiền: ${amountVal.toLocaleString('vi-VN')} đ (${b.amountInWords || readVietnameseCurrency(amountVal)})\n- Lý do chi: ${b.purpose || b.title}\n\nKính đề nghị Ban Giám đốc xem xét phê duyệt.`;

      db.run(
        `INSERT OR REPLACE INTO approval_documents (
          id, code, title, doc_type, doc_type_name, department,
          submitter, submitter_code, submitter_role, submit_date,
          value, value_label, summary, content, priority, status, is_read,
          created_at, updated_at
        ) VALUES (?, ?, ?, 'proposal', ?, ?, ?, 'KT', 'Kế toán viên', ?, ?, ?, ?, ?, 'high', 'pending', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [
          docId,
          orderCode,
          b.title || `Yêu cầu chi tiền cho ${b.beneficiaryName}`,
          b.refType?.includes('advance') ? 'Đề xuất tạm ứng NCC' : 'Yêu cầu chi tiền',
          b.department || 'Phòng Tài chính – Kế toán',
          b.submitter || 'Kế toán thanh toán',
          b.dueDate || nowStr,
          amountVal,
          `${amountVal.toLocaleString('vi-VN')} đ`,
          docSummary,
          docContent,
        ],
        () => {}
      );
    }

    res.status(201).json({ success: true, id: orderId, orderCode });
  });
  stmt.finalize();
  }
});

// 3. Kế toán xác nhận thực hiện chi tiền (giải ngân)
router.patch('/api/finance/payment-orders/:id/execute', async (req, res) => {
  const { id } = req.params;
  const { executedBy, paymentMethod, bankAccount, note, executedDate } = req.body || {};
  const nowStr = new Date().toLocaleDateString('vi-VN');

  try {
    const order = await new Promise((resolve, reject) => {
      db.get('SELECT * FROM payment_orders WHERE id = ? OR order_code = ?', [id, id], (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    });

    if (!order) return res.status(404).json({ error: 'Không tìm thấy lệnh chi tiền' });

    const parsedExecDate = parseAccountingDateTime(executedDate || order.due_date || nowStr);
    const effectiveDateStr = parsedExecDate.dateStr;
    const effectiveTimeStr = parsedExecDate.timeStr;
    const effectiveEpoch = parsedExecDate.epochMs;

    const voucherCode = `PC-${order.order_code}`;
    const voucherId = `vch-${Date.now()}`;

    // Cập nhật trạng thái lệnh chi
    await new Promise((resolve, reject) => {
      db.run(
        `UPDATE payment_orders
         SET status = 'completed',
             status_label = 'Đã chi tiền',
             executed_by = ?,
             executed_date = ?,
             voucher_id = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [executedBy || 'Kế toán thanh toán', effectiveDateStr, voucherCode, order.id],
        (err) => (err ? reject(err) : resolve())
      );
    });

    const refTypeStr = String(order.ref_type || '').trim();
    const refCodeStr = String(order.ref_code || '').trim();
    const ordCodeStr = String(order.order_code || '').trim();
    const isPayrollOrder =
      refTypeStr === 'payroll' ||
      refCodeStr.startsWith('BL-') ||
      ordCodeStr.startsWith('LC-LUONG-');
    const isInsuranceOrder =
      refTypeStr === 'insurance' ||
      refCodeStr.startsWith('BHXH-') ||
      ordCodeStr.startsWith('LC-BHXH-');
    const isDirectExpenseOrder =
      refTypeStr === 'expense' ||
      refCodeStr.startsWith('CP-') ||
      ordCodeStr.startsWith('LC-CP-');
    const isSupplierOrder =
      !isPayrollOrder &&
      !isInsuranceOrder &&
      !isDirectExpenseOrder &&
      (refTypeStr === 'advance_supplier' ||
        refTypeStr === 'purchase_order_deposit' ||
        refTypeStr === 'payable_payment' ||
        refTypeStr === 'procurement' ||
        refCodeStr.startsWith('YCU-') ||
        refCodeStr.startsWith('YCCHI-') ||
        refCodeStr.startsWith('DH-') ||
        ordCodeStr.startsWith('LC-COC-'));

    const resolvedPartnerType = isSupplierOrder
      ? 'supplier'
      : isInsuranceOrder
        ? 'other'
        : 'employee';
    const resolvedDebitAcc = isPayrollOrder
      ? '334'
      : isInsuranceOrder
        ? '338'
        : isDirectExpenseOrder
          ? '642'
          : isSupplierOrder
            ? '331'
            : '141';
    const resolvedDebitName = isPayrollOrder
      ? 'Phải trả người lao động'
      : isInsuranceOrder
        ? 'Phải trả, phải nộp khác (BHXH, BHYT, BHTN)'
        : isDirectExpenseOrder
          ? 'Chi phí quản lý doanh nghiệp'
          : isSupplierOrder
            ? 'Phải trả cho người bán (Nhà cung cấp)'
            : 'Tạm ứng người lao động';
    const resolvedExpCat = isSupplierOrder ? 'production' : 'administrative';
    const resolvedExpCatLabel = isSupplierOrder
      ? 'Chi phí mua hàng & sản xuất'
      : 'Chi phí quản lý doanh nghiệp';

    // 1. Tự động lập Phiếu chi trong sổ kế toán financial_vouchers
    await new Promise((resolve, reject) => {
      db.run(
        `INSERT OR REPLACE INTO financial_vouchers (
          id, voucher_code, voucher_type, date, partner_type, partner_name,
          partner_code, payer_receiver_name, amount, amount_in_words,
          reason, payment_method, debit_account, credit_account, reference_code,
          creator, accountant, director, has_stamp, status, created_at, updated_at
        ) VALUES (?, ?, 'PC', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'completed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [
          voucherId,
          voucherCode,
          effectiveDateStr,
          resolvedPartnerType,
          order.beneficiary_name,
          order.beneficiary_code,
          order.beneficiary_name,
          order.amount,
          order.amount_in_words,
          order.purpose || order.title,
          paymentMethod || (order.payment_method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'),
          resolvedDebitAcc,
          order.payment_method === 'cash' ? '1111' : '1121',
          order.ref_code,
          executedBy || 'Kế toán viên',
          executedBy || 'Kế toán thanh toán',
          order.approved_by || 'Ban Giám đốc'
        ],
        (err) => (err ? reject(err) : resolve())
      );
    });

    // 2. Tự động ghi nhận vào phân hệ Quản lý chi phí (financial_expenses)
    const expenseId = `EXP-${order.order_code}`;
    const creditAcc = order.payment_method === 'cash' ? '1111' : '1121';
    const creditName = order.payment_method === 'cash' ? 'Tiền mặt quỹ (TK 1111)' : 'Tiền gửi ngân hàng (TK 1121)';
    await new Promise((resolve, reject) => {
      db.run(
        `INSERT OR REPLACE INTO financial_expenses (
          id, code, title, category, category_label, amount, department,
          spend_date, spender, status, status_label, notes,
          debit_account, debit_account_name, credit_account, credit_account_name, operation_type, proposer,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
        [
          expenseId,
          voucherCode,
          order.title || order.purpose,
          resolvedExpCat,
          resolvedExpCatLabel,
          order.amount,
          order.department || 'Ban giám đốc',
          effectiveDateStr,
          order.beneficiary_name,
          'approved',
          'Đã chi tiền',
          `Chi theo Lệnh chi ${order.order_code} (Căn cứ ${order.ref_code || ''}). Bút phê duyệt: ${order.approval_note || 'Đồng ý phê duyệt'}`,
          resolvedDebitAcc,
          resolvedDebitName,
          creditAcc,
          creditName,
          isSupplierOrder ? 'payable_payment' : 'advance_payment',
          order.beneficiary_name
        ],
        (err) => (err ? reject(err) : resolve())
      );
    });

    // 3. Tự động cập nhật giảm số dư quỹ tiền mặt (TK 1111) hoặc ngân hàng (TK 1121)
    await new Promise((resolve) => {
      if (order.payment_method === 'cash') {
        db.run(
          "UPDATE cash_and_bank_assets SET balance = MAX(0, balance - ?), updated_at = CURRENT_TIMESTAMP WHERE type = 'cash' LIMIT 1",
          [order.amount],
          () => resolve()
        );
      } else {
        db.run(
          "UPDATE cash_and_bank_assets SET balance = MAX(0, balance - ?), updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT id FROM cash_and_bank_assets WHERE type = 'bank' AND balance >= ? ORDER BY balance DESC LIMIT 1)",
          [order.amount, order.amount],
          () => resolve()
        );
      }
    });

    // 4. Đồng bộ trạng thái đã giải ngân (Đã chi tiền) trong bảng advance_payments và PersonalRequest (nếu là tạm ứng nhân viên)
    if (!isSupplierOrder && !isPayrollOrder && !isInsuranceOrder && !isDirectExpenseOrder && order.ref_code) {
      await new Promise((resolve) => {
        db.run(
          `UPDATE advance_payments
           SET status = 'approved', review_status = 'disbursed', updated_at = CURRENT_TIMESTAMP
           WHERE code = ? OR id = ?`,
          [order.ref_code, order.ref_code],
          () => resolve()
        );
      });
      await new Promise((resolve) => {
        db.get(
          `SELECT id, details FROM PersonalRequest WHERE id = ? OR details LIKE ? LIMIT 1`,
          [order.ref_code, `%${order.ref_code}%`],
          (prErr, prRow) => {
            if (!prErr && prRow) {
              let d = {};
              try { d = typeof prRow.details === 'string' ? JSON.parse(prRow.details) : prRow.details || {}; } catch {}
              d.isDisbursed = true;
              d.disbursedAt = nowStr;
              d.disbursedAmount = Number(order.amount || 0);
              db.run(
                `UPDATE PersonalRequest SET details = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
                [JSON.stringify(d), prRow.id],
                () => resolve()
              );
            } else {
              resolve();
            }
          }
        );
      });
    }

    // 4b. Nếu là lệnh chi lương (payroll), cập nhật trạng thái bảng lương thành 'da_chi_tra'
    if (isPayrollOrder) {
      const mMatch = refCodeStr.match(/(\d{4})[-]?(\d{2})/) || ordCodeStr.match(/(\d{4})[-]?(\d{2})/);
      if (mMatch) {
        const pMonth = `${mMatch[1]}-${mMatch[2]}`;
        await new Promise((resolve) => {
          db.run(
            `UPDATE "Payroll" SET "trangThai" = 'da_chi_tra', "updatedAt" = ? WHERE "month" = ?`,
            [Date.now(), pMonth],
            () => resolve()
          );
        });
      }
    }

    // 5. Tự động cập nhật công nợ phải trả nhà cung cấp (debt_payables & Debt) nếu là ứng trước / đặt cọc / thanh toán NCC
    if (isSupplierOrder) {
      const payAmt = Number(order.amount) || 0;
      const nowTime = new Date();
      const timeStr = `${String(nowTime.getHours()).padStart(2, '0')}:${String(nowTime.getMinutes()).padStart(2, '0')}`;
      const isAdvSupplier =
        order.ref_type === 'advance_supplier' ||
        order.ref_type === 'purchase_order_deposit' ||
        String(order.ref_code || '').startsWith('YCU-') ||
        String(order.order_code || '').startsWith('LC-COC-');
      const newPaymentLog = {
        id: `ENTRY-AP-${Date.now()}`,
        code: voucherCode,
        title:
          order.title ||
          order.purpose ||
          (isAdvSupplier
            ? `Ứng trước / Đặt cọc cho nhà cung cấp theo Lệnh chi ${order.order_code}`
            : `Chi thanh toán theo Lệnh chi ${order.order_code}`),
        date: effectiveDateStr,
        time: effectiveTimeStr,
        totalAmount: payAmt,
        paidAmount: payAmt,
        remainingAmount: 0,
        status: 'completed',
        statusLabel: 'Đã chi tiền',
        debitAccount: '331',
        creditAccount: order.payment_method === 'cash' ? '1111' : '1121',
        paymentMethod: paymentMethod || (order.payment_method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'),
        sourceBank: bankAccount || order.bank_name || '',
        receiverName: order.beneficiary_name,
        type: 'payment',
        voucherType: 'payment',
        isAdvance: isAdvSupplier,
      };

      const nowEpoch = Date.now();
      await new Promise((resolve) => {
        db.run(
          `INSERT OR REPLACE INTO "Debt" (
            "id", "type", "partnerName", "amount", "paidAmount",
            "dueDate", "status", "description", "referenceId", "createdAt", "updatedAt"
          ) VALUES (?, 'PAYABLE', ?, 0, ?, ?, 'PAID', ?, ?, ?, ?)`,
          [
            `debt-pay-${voucherCode}`,
            order.beneficiary_name || 'Nhà cung cấp',
            payAmt,
            effectiveEpoch,
            newPaymentLog.title,
            voucherCode,
            effectiveEpoch,
            nowEpoch,
          ],
          () => resolve()
        );
      });

      await new Promise((resolve) => {
        db.get(
          `SELECT * FROM debt_payables
           WHERE id = ? OR code = ? OR po_code = ? OR code = ? OR supplier_name = ?
           ORDER BY
             CASE
               WHEN id = ? THEN 0
               WHEN code = ? THEN 1
               WHEN po_code = ? THEN 2
               ELSE 3
             END,
             remaining_amount DESC
           LIMIT 1`,
          [
            order.ref_id || '',
            order.beneficiary_code || '',
            order.ref_code || '',
            order.ref_code || '',
            order.beneficiary_name || '',
            order.ref_id || '',
            order.beneficiary_code || '',
            order.ref_code || '',
          ],
          (err, payableRow) => {
            if (!payableRow) {
              const newPayId = `AP-ADV-${Date.now()}`;
              const newPayCode = `CNPT-NCC-${Date.now().toString().slice(-4)}`;
              db.run(
                `INSERT OR REPLACE INTO debt_payables (
                  id, code, supplier_name, supplier_address, po_code,
                  total_amount, paid_amount, remaining_amount, due_date,
                  status, status_label, accountant, notes, partner_type, entries_json, updated_at
                ) VALUES (?, ?, ?, '', ?, 0, ?, 0, ?, 'completed', 'Đã ứng trước', 'Kế toán công nợ Seajong', ?, 'supplier', ?, CURRENT_TIMESTAMP)`,
                [
                  newPayId,
                  newPayCode,
                  order.beneficiary_name || 'Nhà cung cấp',
                  order.ref_code || order.order_code,
                  payAmt,
                  nowStr,
                  `Ứng trước / Đặt cọc cho NCC: ${payAmt.toLocaleString('vi-VN')} đ`,
                  JSON.stringify([newPaymentLog]),
                ],
                () => resolve()
              );
              return;
            }
            let entries = [];
            try { entries = JSON.parse(payableRow.entries_json || '[]'); } catch {}

            const newPaid = Number(payableRow.paid_amount || 0) + payAmt;
            const newRemaining = Math.max(0, Number(payableRow.total_amount || 0) - newPaid);
            const isCompleted = newRemaining <= 0;

            entries.push(newPaymentLog);

            db.run(
              `UPDATE debt_payables
               SET paid_amount = ?,
                   remaining_amount = ?,
                   status = ?,
                   status_label = ?,
                   entries_json = ?,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`,
              [newPaid, newRemaining, isCompleted ? 'completed' : 'partial', isCompleted ? 'Đã hoàn tất' : 'Thanh toán một phần', JSON.stringify(entries), payableRow.id],
              () => resolve()
            );
          }
        );
      });
    }

    // 6. Tự động hạch toán ghi Sổ nhật ký chung của bộ máy tài chính kế toán (AWAITED ĐẢM BẢO GHI SỔ HOÀN TẤT)
    await syncAllSubledgersToJournal(db);

    return res.json({
      success: true,
      message: 'Đã thực hiện chi tiền, cập nhật công nợ và tự động ghi sổ tài chính kế toán thành công',
      voucherCode,
      orderCode: order.order_code
    });
  } catch (err) {
    console.error('Lỗi khi thực hiện chi tiền:', err);
    return res.status(500).json({ error: err.message || 'Lỗi xử lý nghiệp vụ chi tiền' });
  }
});

// 3a. Trình duyệt Lệnh chi tiền lên Ban Giám đốc phê duyệt (khi vượt hạn mức nội quy lao động)
router.patch('/api/finance/payment-orders/:id/submit-director', (req, res) => {
  const { id } = req.params;
  const { submitter = 'Kế toán thanh toán', note = '' } = req.body || {};
  const nowStr = new Date().toLocaleDateString('vi-VN');

  db.get('SELECT * FROM payment_orders WHERE id = ? OR order_code = ?', [id, id], (err, order) => {
    if (err || !order) return res.status(404).json({ error: 'Không tìm thấy lệnh chi tiền' });

    db.run(
      `UPDATE payment_orders
       SET status = 'submitted_director',
           status_label = 'Chờ Giám đốc duyệt',
           approval_note = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [note || 'Trình Ban Giám đốc phê duyệt chi do vượt quá hạn mức định mức nội quy lao động', order.id],
      function (upErr) {
        if (upErr) return res.status(500).json({ error: upErr.message });

        // Đồng bộ sang bảng approval_documents để Giám đốc duyệt trong module Phê duyệt văn bản
        const docId = `APR-${order.order_code}`;
        const docSummary = `Lệnh chi: ${order.order_code} • Thụ hưởng: ${order.beneficiary_name} (${order.department || 'Bộ phận'}) • Số tiền: ${Number(order.amount).toLocaleString('vi-VN')} đ`;
        const docContent = `Kính gửi Ban Giám đốc,\n\nBộ phận Kế toán kính trình Ban Giám đốc phê duyệt Lệnh chi tiền số ${order.order_code}.\n- Đối tượng thụ hưởng: ${order.beneficiary_name} (${order.department || 'Nhân sự'})\n- Số tiền chi đề xuất: ${Number(order.amount).toLocaleString('vi-VN')} đ (${order.amount_in_words || ''})\n- Lý do / Mục đích chi: ${order.purpose || order.title}\n- Hình thức thanh toán: ${order.payment_method === 'cash' ? 'Tiền mặt' : `Chuyển khoản (${order.bank_name || ''} - STK: ${order.bank_account || ''})`}\n- Căn cứ: Hồ sơ đề xuất ${order.ref_code || ''} (Vượt định mức phê duyệt theo Nội quy lao động)\n\nKính đề nghị Ban Giám đốc xem xét phê duyệt.`;

        db.run(
          `INSERT OR REPLACE INTO approval_documents (
            id, code, title, doc_type, doc_type_name, department,
            submitter, submitter_code, submitter_role, submit_date,
            value, value_label, summary, content, priority, status, is_read,
            created_at, updated_at
          ) VALUES (?, ?, ?, 'payment_order', 'Lệnh chi tiền', ?, ?, 'KT', 'Kế toán viên', ?, ?, ?, ?, ?, 'high', 'pending', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
          [
            docId,
            order.order_code,
            `Trình duyệt Lệnh chi ${order.order_code} - ${Number(order.amount).toLocaleString('vi-VN')} đ (${order.beneficiary_name})`,
            order.department || 'Tài chính - Kế toán',
            submitter,
            nowStr,
            order.amount,
            `${Number(order.amount).toLocaleString('vi-VN')} đ`,
            docSummary,
            docContent,
          ],
          () => {}
        );

        res.json({
          success: true,
          message: 'Đã gửi trình Ban Giám đốc phê duyệt lệnh chi thành công',
          orderCode: order.order_code,
        });
      }
    );
  });
});

// 3b. API Biểu đồ diễn biến dòng tiền Thu - Chi và Số dư quỹ 6 tháng + KPI theo kỳ (Tháng / Quý / Năm)
router.get('/api/finance/cashflow-chart', (req, res) => {
  const now = new Date();
  const currentActualMonth = now.getMonth() + 1;
  const currentActualYear = now.getFullYear();
  const period = String(req.query.period || 'month'); // 'month' | 'quarter' | 'year'
  const selectedMonthNum = Math.min(Math.max(Number(req.query.month) || currentActualMonth, 1), 12);
  const selectedYear = Number(req.query.year) || currentActualYear;
  const selectedIsoPrefix = `${selectedYear}-${String(selectedMonthNum).padStart(2, '0')}`;

  const allYearMonths = Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    const mStr = String(m).padStart(2, '0');
    return {
      monthNum: m,
      month: m === currentActualMonth ? `T${mStr}/26 (HT)` : `T${mStr}/26`,
      key: `${mStr}/${selectedYear}`,
      isoPrefix: `${selectedYear}-${mStr}`,
    };
  });

  const cxPositions = [84.6, 183.8, 282.9, 382.1, 481.3, 580.4];
  const endWindowMonth = selectedMonthNum < 6 ? 6 : Math.min(selectedMonthNum, 12);
  const startWindowMonth = Math.max(1, endWindowMonth - 5);

  const journalSql = `
    SELECT e.entry_date, l.account_code, l.type, l.amount
    FROM accounting_journal_lines l
    INNER JOIN accounting_journal_entries e ON l.entry_id = e.id
    WHERE l.account_code IN ('1111', '1121', '131')
  `;

  db.all(journalSql, [], (jErr, allJRows) => {
    const jRows = (allJRows || []).filter((r) => r.account_code === '1111' || r.account_code === '1121');
    const j131Rows = (allJRows || []).filter((r) => r.account_code === '131');
    db.all('SELECT voucher_type, date, amount FROM financial_vouchers', (vErr, vRows) => {
      db.all('SELECT type, balance FROM cash_and_bank_assets WHERE status = "active"', (bErr, bRows) => {
        db.all(
          `SELECT mb.openingDebit, mb.openingCredit, a.code
           FROM "MonthlyBalance" mb
           INNER JOIN "AccountingAccount" a ON mb.accountId = a.id
           WHERE a.code IN ('1111', '1121')`,
          [],
          (mbErr, mbRows) => {
            db.all(
              `SELECT createdAt, dueDate, amount, paidAmount, status, type
               FROM "Debt"
               WHERE type IN ('RECEIVABLE', 'phai-thu')`,
              [],
              (dErr, debtRows) => {
                db.get(
                  'SELECT SUM(remaining_amount) as total_rem FROM debt_receivables',
                  [],
                  (drErr, drSumRow) => {
                    const totalCurrentBalance = (bRows || []).reduce(
                      (acc, r) => acc + (Number(r.balance) || 0),
                      0
                    );
                    const openingFund = (mbRows || []).reduce(
                      (acc, r) => acc + ((Number(r.openingDebit) || 0) - (Number(r.openingCredit) || 0)),
                      0
                    );

                    const hasJournalCashLines = Array.isArray(jRows) && jRows.length > 0;
                    let runningBalance = openingFund > 0 ? openingFund : 0;

                    // Tính dòng tiền và số dư quỹ lũy kế cho cả 12 tháng trong năm
                    const fullYearCalculated = allYearMonths.map((cfg) => {
                      const openingMonthBal = runningBalance;
                      let inFlowRaw = 0;
                      let outFlowRaw = 0;

                      if (hasJournalCashLines) {
                        (jRows || []).forEach((row) => {
                          const eDate = String(row.entry_date || '');
                          if (eDate.startsWith(cfg.isoPrefix) || eDate.includes(cfg.key)) {
                            const amt = Number(row.amount) || 0;
                            if (row.type === 'DEBIT') inFlowRaw += amt;
                            else if (row.type === 'CREDIT') outFlowRaw += amt;
                          }
                        });
                      } else {
                        (vRows || []).forEach((v) => {
                          const vDate = String(v.date || '');
                          if (vDate.includes(cfg.key) || vDate.startsWith(cfg.isoPrefix)) {
                            const amt = Number(v.amount) || 0;
                            if (v.voucher_type === 'receipt' || v.voucher_type === 'PT') {
                              inFlowRaw += amt;
                            } else if (v.voucher_type === 'PC' || v.voucher_type === 'payment') {
                              outFlowRaw += amt;
                            }
                          }
                        });
                      }

                      inFlowRaw = Math.round(inFlowRaw);
                      outFlowRaw = Math.round(outFlowRaw);

                      if (inFlowRaw > 0 || outFlowRaw > 0 || cfg.monthNum >= 7) {
                        runningBalance = Math.max(0, runningBalance + inFlowRaw - outFlowRaw);
                      }

                      const hasActivity = inFlowRaw > 0 || outFlowRaw > 0 || (cfg.monthNum >= 7 && cfg.monthNum <= currentActualMonth);
                      const netBalRaw = hasActivity ? runningBalance : 0;

                      // Tính Công nợ phải thu phát sinh và đã thu trong tháng trực tiếp từ Sổ nhật ký chung (TK 131)
                      let debtInvoiced = 0;
                      let debtCollected = 0;
                      (j131Rows || []).forEach((row) => {
                        const eDate = String(row.entry_date || '');
                        if (eDate.startsWith(cfg.isoPrefix) || eDate.includes(cfg.key)) {
                          const amt = Number(row.amount) || 0;
                          if (row.type === 'DEBIT') debtInvoiced += amt;
                          else if (row.type === 'CREDIT') debtCollected += amt;
                        }
                      });
                      if (debtInvoiced === 0 && debtCollected === 0) {
                        (debtRows || []).forEach((d) => {
                          const dt = new Date(Number(d.createdAt || d.dueDate));
                          if (!isNaN(dt.getTime())) {
                            const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
                            if (ym === cfg.isoPrefix) {
                              debtInvoiced += Number(d.amount) || 0;
                              debtCollected += Number(d.paidAmount) || 0;
                            }
                          }
                        });
                      }
                      debtInvoiced = Math.round(debtInvoiced);
                      debtCollected = Math.round(debtCollected);
                      const debtNetRemain = Math.max(0, debtInvoiced - debtCollected);

                      return {
                        ...cfg,
                        openingMonthBal: Math.round(openingMonthBal),
                        inFlowRaw,
                        outFlowRaw,
                        netBalRaw: Math.round(netBalRaw),
                        debtInvoiced,
                        debtCollected,
                        debtNetRemain,
                      };
                    });

                    // Cửa sổ 6 tháng hiển thị trên biểu đồ
                    const rawMonths = fullYearCalculated
                      .filter((m) => m.monthNum >= startWindowMonth && m.monthNum <= endWindowMonth)
                      .map((m, idx) => ({
                        ...m,
                        cx: cxPositions[idx] || 84.6 + idx * 99.16,
                      }));

                    const maxValBillions = Math.max(
                      0.5,
                      ...rawMonths.flatMap((m) => [m.inFlowRaw / 1e9, m.outFlowRaw / 1e9, m.netBalRaw / 1e9])
                    );
                    const yScaleMax = getAdaptiveYScaleMax(maxValBillions);

                    const months = rawMonths.map((m) => {
                      const netBal = +(m.netBalRaw / 1e9).toFixed(3);
                      const cy =
                        netBal > 0 ? +(175 - Math.min(yScaleMax, netBal) * (150 / yScaleMax)).toFixed(2) : 175;
                      const val =
                        m.netBalRaw > 0
                          ? m.netBalRaw >= 1e9
                            ? `${(m.netBalRaw / 1e9).toFixed(2)} tỷ`
                            : `${(m.netBalRaw / 1e6).toFixed(1)} tr`
                          : '0 đ';

                      return {
                        monthNum: m.monthNum,
                        month: m.month,
                        inFlow: +(m.inFlowRaw / 1e9).toFixed(3),
                        outFlow: +(m.outFlowRaw / 1e9).toFixed(3),
                        inFlowRaw: m.inFlowRaw,
                        outFlowRaw: m.outFlowRaw,
                        netBalance: netBal,
                        netBalRaw: m.netBalRaw,
                        openingMonthBal: m.openingMonthBal,
                        debtInvoiced: m.debtInvoiced,
                        debtCollected: m.debtCollected,
                        debtNetRemain: m.debtNetRemain,
                        cx: m.cx,
                        cy,
                        val,
                      };
                    });

                    // Tính toán 4 chỉ số KPI chuẩn xác theo Kỳ được chọn (month | quarter | year)
                    const cumulativeReceivables = Math.round(Number(drSumRow?.total_rem) || 0);
                    let targetMonths = fullYearCalculated.filter((m) => m.monthNum === selectedMonthNum);
                    if (period === 'quarter') {
                      // Kỳ Quý: tổng hợp 3 tháng của quý hiện tại
                      const curQ = Math.ceil(selectedMonthNum / 3);
                      const qMonths = [curQ * 3 - 2, curQ * 3 - 1, curQ * 3];
                      targetMonths = fullYearCalculated.filter((m) => qMonths.includes(m.monthNum));
                    } else if (period === 'year') {
                      // Kỳ Năm: tổng hợp toàn bộ 12 tháng trong năm 2026
                      targetMonths = fullYearCalculated;
                    }

                    const periodInflow = targetMonths.reduce((s, m) => s + m.inFlowRaw, 0);
                    const periodOutflow = targetMonths.reduce((s, m) => s + m.outFlowRaw, 0);
                    const periodDebtInvoiced = targetMonths.reduce((s, m) => s + m.debtInvoiced, 0);
                    const periodDebtCollected = targetMonths.reduce((s, m) => s + m.debtCollected, 0);

                    const periodReceivables =
                      period === 'year'
                        ? cumulativeReceivables
                        : Math.max(0, periodDebtInvoiced - periodDebtCollected);

                    const activeTargetWithBal = [...targetMonths].reverse().find((m) => m.netBalRaw > 0);
                    const periodCashBalance =
                      period === 'month' && selectedMonthNum <= currentActualMonth
                        ? activeTargetWithBal?.netBalRaw || totalCurrentBalance
                        : totalCurrentBalance;
                    const periodOpeningCash =
                      targetMonths.find((m) => m.inFlowRaw > 0 || m.outFlowRaw > 0)?.openingMonthBal ||
                      Math.round(openingFund);

                    res.json({
                      months,
                      yScaleMax,
                      currentInflow: periodInflow,
                      currentOutflow: periodOutflow,
                      currentBalance: periodCashBalance,
                      currentReceivables: periodReceivables,
                      periodStats: {
                        period,
                        selectedMonth: selectedMonthNum,
                        cashBalance: periodCashBalance,
                        openingCashBalance: periodOpeningCash,
                        inflowTotal: periodInflow,
                        outflowTotal: periodOutflow,
                        receivablesTotal: periodReceivables,
                        receivablesCumulative: cumulativeReceivables,
                        receivablesInvoiced: periodDebtInvoiced,
                        receivablesCollected: periodDebtCollected,
                      },
                    });
                  }
                );
              }
            );
          }
        );
      });
    });
  });
});


// 4. Xóa / hủy lệnh chi tiền (Tự động hoàn tiền vào tài khoản, xóa phiếu chi, hoàn trả trạng thái tạm ứng & cập nhật sổ cái)
router.delete('/api/finance/payment-orders/:id', (req, res) => {
  const { id } = req.params;

  db.get('SELECT * FROM payment_orders WHERE id = ? OR order_code = ?', [id, id], (err, order) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!order) {
      db.run('DELETE FROM payment_orders WHERE id = ? OR order_code = ?', [id, id]);
      return res.json({ success: true, message: 'Lệnh chi tiền không tồn tại hoặc đã được xóa' });
    }

    // Nếu lệnh chi đã giải ngân (completed hoặc có voucher_id):
    if (order.status === 'completed' || order.voucher_id) {
      const vCode = order.voucher_id || `PC-${order.order_code}`;
      const oAmt = Number(order.amount) || 0;

      // 1. Hoàn lại tiền vào quỹ hoặc tài khoản ngân hàng
      if (oAmt > 0) {
        if (order.payment_method === 'cash') {
          db.run("UPDATE cash_and_bank_assets SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE type = 'cash' LIMIT 1", [oAmt]);
        } else {
          db.run("UPDATE cash_and_bank_assets SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT id FROM cash_and_bank_assets WHERE type = 'bank' ORDER BY balance DESC LIMIT 1)", [oAmt]);
        }
      }

      // 2. Xóa phiếu chi trong financial_vouchers
      db.run("DELETE FROM financial_vouchers WHERE voucher_code = ? OR reference_code = ?", [vCode, order.ref_code || order.order_code]);

      // 3. Xóa chi phí trong financial_expenses
      db.run("DELETE FROM financial_expenses WHERE code = ? OR id = ?", [vCode, order.id]);

      // 4. Xóa bút toán sổ nhật ký chung
      db.run("DELETE FROM accounting_journal_lines WHERE entry_id IN (SELECT id FROM accounting_journal_entries WHERE reference_code = ? OR entry_number = ?)", [vCode, vCode]);
      db.run("DELETE FROM accounting_journal_entries WHERE reference_code = ? OR entry_number = ?", [vCode, vCode]);

      // 5. Trả trạng thái tạm ứng về approved (chưa giải ngân)
      if (order.ref_code) {
        db.run("UPDATE advance_payments SET review_status = 'approved', updated_at = CURRENT_TIMESTAMP WHERE code = ? OR id = ?", [order.ref_code, order.ref_code]);
        db.get(
          `SELECT id, details FROM PersonalRequest WHERE id = ? OR details LIKE ? LIMIT 1`,
          [order.ref_code, `%${order.ref_code}%`],
          (prErr, prRow) => {
            if (!prErr && prRow) {
              let d = {};
              try { d = typeof prRow.details === 'string' ? JSON.parse(prRow.details) : prRow.details || {}; } catch {}
              d.isDisbursed = false;
              delete d.disbursedAt;
              delete d.disbursedAmount;
              db.run(
                `UPDATE PersonalRequest SET details = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
                [JSON.stringify(d), prRow.id]
              );
            }
          }
        );
      }
    }

    // Xóa lệnh chi
    db.run('DELETE FROM payment_orders WHERE id = ? OR order_code = ?', [order.id, order.order_code], function (delErr) {
      if (delErr) return res.status(500).json({ error: delErr.message });
      syncAllSubledgersToJournal(db).catch(() => {});
      res.json({ success: true, message: 'Đã xóa lệnh chi tiền và tự động cập nhật các bảng dữ liệu liên quan thành công' });
    });
  });
});

// 5. API Thông báo dòng tiền (Cashflow notices) cho trang Tổng quan Phòng tài chính (Hình 2)
// CHỈ HIỂN THỊ CÁC NỘI DUNG ĐÃ ĐƯỢC GIÁM ĐỐC PHÊ DUYỆT, ĐỢI CHI TIỀN (Lệnh chi đã duyệt & Công nợ chưa thu đủ)
router.get('/api/finance/cashflow-notices', (req, res) => {
  const parseTs = (val) => {
    if (!val) return 0;
    if (typeof val === 'number') return val;
    const str = String(val).trim();
    const dmy = str.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (dmy) return new Date(`${dmy[3]}-${dmy[2]}-${dmy[1]}T00:00:00`).getTime() || 0;
    const t = new Date(str.includes(' ') && !str.includes('T') ? str.replace(' ', 'T') : str).getTime();
    return Number.isFinite(t) ? t : 0;
  };

  db.all(
    "SELECT * FROM payment_orders WHERE status != 'completed' AND status != 'cancelled' AND status != 'rejected' AND (approved_by IS NOT NULL AND approved_by != '') AND status != 'submitted_director' AND status != 'pending_director' AND (ref_type IS NULL OR ref_type NOT IN ('procurement', 'purchase_order_deposit')) ORDER BY created_at DESC, rowid DESC",
    [],
    (poErr, poRows) => {
      const notices = [];

      (poRows || []).forEach((r) => {
        const ts = parseTs(r.created_at) || parseTs(r.updated_at) || parseTs(r.approved_date) || parseTs(r.due_date);
        notices.push({
          id: r.id,
          type: 'outflow', // Lệnh chi tiền
          title: r.title || `Lệnh chi tạm ứng - ${r.beneficiary_name}`,
          partner: `${r.beneficiary_name} (${r.department || 'Bộ phận'})`,
          code: r.order_code,
          amount: `-${Number(r.amount || 0).toLocaleString('vi-VN')} đ`,
          rawAmount: Number(r.amount || 0),
          dueDate: r.due_date || r.approved_date || 'Ngay khi duyệt',
          createdAt: r.created_at || r.updated_at || null,
          _sortTs: ts,
          status: r.status_label || 'Chờ chi tiền',
          statusVariant: r.status === 'submitted_director' ? 'warning' : 'danger',
          paymentOrder: {
            id: r.id,
            orderCode: r.order_code,
            refCode: r.ref_code,
            refType: r.ref_type,
            beneficiaryName: r.beneficiary_name,
            beneficiaryCode: r.beneficiary_code,
            department: r.department,
            amount: Number(r.amount || 0),
            amountInWords: r.amount_in_words,
            paymentMethod: r.payment_method,
            bankName: r.bank_name,
            bankAccount: r.bank_account,
            bankBranch: r.bank_branch,
            purpose: r.purpose,
            dueDate: r.due_date,
            approvedBy: r.approved_by,
            approvedDate: r.approved_date,
            approvalNote: r.approval_note,
            status: r.status,
            statusLabel: r.status_label,
            executedBy: r.executed_by,
            executedDate: r.executed_date,
            voucherId: r.voucher_id,
          },
        });
      });

      // Lấy các khoản công nợ phải thu CHƯA THU ĐỦ (remaining_amount > 0 và status != 'completed')
      db.all(
        "SELECT * FROM debt_receivables WHERE remaining_amount > 0 AND status != 'completed' ORDER BY COALESCE(updated_at, created_at) DESC, id DESC LIMIT 20",
        [],
        (drErr, drRows) => {
          (drRows || []).forEach((r) => {
            let parsedEntries = [];
            try {
              parsedEntries = r.entries_json ? JSON.parse(r.entries_json) : [];
            } catch {}

            const ts = parseTs(r.updated_at) || parseTs(r.created_at) || parseTs(r.due_date);
            notices.push({
              id: `rec-${r.id}`,
              receivableId: r.id,
              type: 'inflow', // Thu nợ
              title: `Thu hồi công nợ: ${r.customer_name || 'Khách hàng'}`,
              partner: `${r.customer_name || 'Khách hàng'} (${r.project_name || 'Dự án'})`,
              customerName: r.customer_name || 'Khách hàng',
              customerAddress: r.customer_address || '',
              projectName: r.project_name || '',
              code: r.code || `PT-${r.id}`,
              contractValue: Number(r.contract_value || 0),
              paidAmount: Number(r.paid_amount || 0),
              remainingAmount: Number(r.remaining_amount || 0),
              amount: `+${Number(r.remaining_amount || 0).toLocaleString('vi-VN')} đ`,
              rawAmount: Number(r.remaining_amount || 0),
              dueDate: r.due_date || 'Theo hợp đồng',
              createdAt: r.updated_at || r.created_at || null,
              _sortTs: ts,
              status: 'Chờ thu nợ',
              statusVariant: 'info',
              entries: parsedEntries,
              rawReceivable: r,
            });
          });

          notices.sort((a, b) => (b._sortTs || 0) - (a._sortTs || 0));
          res.json(notices);
        }
      );
    }
  );
});

// Route đồng bộ thủ công từ toàn bộ các phân hệ (Bán hàng, Mua hàng, Kho vận, Lương & BHXH, Tạm ứng, TSCĐ)
router.post('/api/finance/sync-journal', async (req, res) => {
  try {
    const result = await syncAllSubledgersToJournal(db);
    res.json({
      success: true,
      message: `Đã rà soát và đồng bộ thành công ${result?.syncedCount || 'toàn bộ'} bút toán từ các phân hệ vào Sổ nhật ký chung`,
      syncedCount: result?.syncedCount || 0
    });
  } catch (err) {
    console.error('Lỗi sync-journal:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
