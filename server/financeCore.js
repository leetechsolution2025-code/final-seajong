import sqlite3 from 'sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { computeFinancialReports as computeFinancialReportsStatic } from '../services/financialReportEngine.js';
import { syncAllSubledgersToJournal as syncAllSubledgersToJournalStatic } from '../services/journalSyncService.js';
import { syncPrismaFinanceToAccountingTables as syncPrismaFinanceToAccountingTablesStatic } from '../services/prismaFinanceSyncService.js';

const IS_PROD = process.env.NODE_ENV === 'production';

export async function computeFinancialReportsDynamic(targetDb, period) {
  if (IS_PROD) return computeFinancialReportsStatic(targetDb, period);
  const mod = await import(`../services/financialReportEngine.js?t=${Date.now()}`);
  return mod.computeFinancialReports(targetDb, period);
}

let _journalSyncInFlight = null;
let _journalSyncPending = false;
let _journalSyncTimer = null;

async function runJournalSyncOnce(targetDb) {
  if (IS_PROD) return syncAllSubledgersToJournalStatic(targetDb);
  const mod = await import(`../services/journalSyncService.js?t=${Date.now()}`);
  return mod.syncAllSubledgersToJournal(targetDb);
}

export async function syncAllSubledgersToJournal(targetDb) {
  if (_journalSyncInFlight) {
    _journalSyncPending = true;
    return _journalSyncInFlight;
  }
  _journalSyncInFlight = (async () => {
    let lastRes = null;
    try {
      do {
        _journalSyncPending = false;
        lastRes = await runJournalSyncOnce(targetDb);
      } while (_journalSyncPending);
      return lastRes;
    } finally {
      _journalSyncInFlight = null;
    }
  })();
  return _journalSyncInFlight;
}

export function scheduleBackgroundJournalSync(targetDb, delayMs = 250) {
  if (_journalSyncTimer) clearTimeout(_journalSyncTimer);
  _journalSyncTimer = setTimeout(() => {
    _journalSyncTimer = null;
    syncAllSubledgersToJournal(targetDb).catch((err) => {
      console.warn('⚠️ [Background JournalSync]', err?.message || err);
    });
  }, delayMs);
}

let _prismaSyncInFlight = null;
let _prismaSyncPending = false;
let _prismaSyncTimer = null;

export function markAccountingLedgersDirty() {
  globalThis.__seajongAccountingLedgersDirty = true;
  globalThis.__seajongAccountingLedgersDirtyVersion =
    (globalThis.__seajongAccountingLedgersDirtyVersion || 0) + 1;
}

export function isAccountingLedgersDirty() {
  return Boolean(globalThis.__seajongAccountingLedgersDirty);
}

async function runPrismaSyncOnce(targetDb) {
  if (IS_PROD) return syncPrismaFinanceToAccountingTablesStatic(targetDb);
  const mod = await import(`../services/prismaFinanceSyncService.js?t=${Date.now()}`);
  return mod.syncPrismaFinanceToAccountingTables(targetDb);
}

export async function syncPrismaFinanceToAccountingTables(targetDb) {
  if (_prismaSyncTimer) {
    clearTimeout(_prismaSyncTimer);
    _prismaSyncTimer = null;
  }
  if (_prismaSyncInFlight) {
    _prismaSyncPending = true;
    return _prismaSyncInFlight;
  }
  _prismaSyncInFlight = (async () => {
    let lastRes = null;
    try {
      do {
        _prismaSyncPending = false;
        const startVersion = globalThis.__seajongAccountingLedgersDirtyVersion || 0;
        lastRes = await runPrismaSyncOnce(targetDb);
        if (
          lastRes?.success !== false &&
          (globalThis.__seajongAccountingLedgersDirtyVersion || 0) === startVersion
        ) {
          globalThis.__seajongAccountingLedgersDirty = false;
        }
      } while (_prismaSyncPending);
      return lastRes;
    } finally {
      _prismaSyncInFlight = null;
    }
  })();
  return _prismaSyncInFlight;
}

export function scheduleBackgroundPrismaSync(targetDb, delayMs = 1200) {
  markAccountingLedgersDirty();
  if (_prismaSyncTimer) clearTimeout(_prismaSyncTimer);
  _prismaSyncTimer = setTimeout(() => {
    _prismaSyncTimer = null;
    syncPrismaFinanceToAccountingTables(targetDb).catch((err) => {
      console.warn('⚠️ [Background PrismaSync]', err?.message || err);
    });
  }, delayMs);
}

globalThis.__seajongScheduleAccountingSync = scheduleBackgroundPrismaSync;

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
  instance.run('PRAGMA synchronous = NORMAL;');
  instance.run('PRAGMA cache_size = -64000;');
  instance.run('PRAGMA temp_store = MEMORY;');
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
db.run('ALTER TABLE "PurchaseOrder" ADD COLUMN "discount" REAL DEFAULT 0', () => {});

syncPrismaFinanceToAccountingTables(db)
  .then((res) => {
    console.log('✓ Đã đồng bộ dữ liệu Tài chính - Kế toán từ DB thực tế:', res);
  })
  .catch((e) => console.warn('Cảnh báo đồng bộ Finance:', e.message));

export function getCurrentDefaultPeriod() {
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


// Helper phân tích chuỗi ngày giờ hạch toán VN ("HH:mm DD/MM/YYYY", "DD/MM/YYYY", "YYYY-MM-DD...")
// trả về { dateStr: 'DD/MM/YYYY', timeStr: 'HH:mm', epochMs: number } theo múi giờ Việt Nam (+07:00)
export function parseAccountingDateTime(raw) {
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
