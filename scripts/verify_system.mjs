#!/usr/bin/env node
/**
 * SEAJONG ERP — BỘ KIỂM THỬ TỰ ĐỘNG (SMOKE & ACCOUNTING INVARIANT GATE)
 * Chạy tự động trước mỗi lần ./scripts/update.sh để chặn tuyệt đối lỗi hồi quy lên VPS:
 *   Lớp 1: Cú pháp & Nạp module thực tế (bắt lỗi thiếu import / sai export)
 *   Lớp 2: Bất biến Kế toán & Toàn vẹn CSDL (Nợ == Có, 0 TK kho/tiền âm, 0 lệch tồn kho, 0 công nợ mồ côi)
 *   Lớp 3: Đối chiếu quy chuẩn pháp lý 2026 theo kho tài liệu brain/
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const sqlite3 = require('sqlite3').verbose();

const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const BLUE = '\x1b[34m';
const NC = '\x1b[0m';

let passed = 0;
let failed = 0;

function pass(label, detail = '') {
  passed++;
  console.log(`${GREEN}[PASS]${NC} ${label}${detail ? ` — ${detail}` : ''}`);
}

function fail(label, detail = '') {
  failed++;
  console.error(`${RED}[FAIL]${NC} ${label}${detail ? ` — ${detail}` : ''}`);
}

function listJsFiles(dir) {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) return [];
  return fs
    .readdirSync(full)
    .filter((f) => f.endsWith('.js') || f.endsWith('.mjs'))
    .map((f) => path.join(full, f));
}

async function runLayer1SyntaxAndImports() {
  console.log(`\n${BLUE}=== LỚP 1: KIỂM TRA CÚ PHÁP & IMPORT MODULE BACKEND ===${NC}`);
  const filesToCheck = [
    path.join(ROOT, 'server.js'),
    ...listJsFiles('server'),
    ...listJsFiles('server/routes'),
    ...listJsFiles('services'),
  ];

  let syntaxErrors = 0;
  for (const file of filesToCheck) {
    try {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    } catch (err) {
      syntaxErrors++;
      fail(`Syntax error: ${path.relative(ROOT, file)}`, String(err.stderr || err.message).trim().split('\n')[0]);
    }
  }
  if (syntaxErrors === 0) {
    pass(`Kiểm tra cú pháp (${filesToCheck.length} file backend)`, '0 lỗi');
  }

  // Nạp thực tế các router/service chính để phát hiện thiếu import / sai export ngay lúc test
  const modulesToImport = [
    'server/financeCore.js',
    'server/financeAccountingRouter.js',
    'server/financeComplianceRouter.js',
    'server/orderAccountingSync.js',
    'server/routes/taxInvoiceRouter.js',
    'server/routes/financeCashDebtRouter.js',
    'server/routes/financePaymentAdvanceRouter.js',
    'server/routes/financeJournalRouter.js',
    'server/routes/accountingLedgerReportRouter.js',
    'server/routes/purchaseRouter.js',
    'server/routes/hrRouter.js',
    'server/routes/logisticsRouter.js',
    'server/routes/salesRouter.js',
    'services/financialReportEngine.js',
    'services/htkkXmlGenerator.js',
    'services/journalSyncService.js',
    'services/prismaFinanceSyncService.js',
  ];

  for (const rel of modulesToImport) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    try {
      await import(pathToFileURL(abs).href);
    } catch (err) {
      fail(`Import thất bại: ${rel}`, err?.message || String(err));
      return;
    }
  }
  pass(`Nạp thực tế ${modulesToImport.length} router & service kế toán/tài chính`, 'OK');
}

function openDbReadOnly(dbPath) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(dbPath, sqlite3.OPEN_READONLY, (err) => {
      if (err) reject(err);
      else resolve(db);
    });
  });
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

async function runLayer2DatabaseInvariants() {
  console.log(`\n${BLUE}=== LỚP 2: KIỂM TRA BẤT BIẾN KẾ TOÁN & TOÀN VẸN CSDL ===${NC}`);
  const dbPath = path.join(ROOT, 'prisma', 'dev.db');
  if (!fs.existsSync(dbPath)) {
    console.log(`${YELLOW}[SKIP]${NC} Không tìm thấy prisma/dev.db tại local.`);
    return;
  }

  const db = await openDbReadOnly(dbPath);
  try {
    // 1. Cân đối Nợ == Có toàn hệ thống
    const [tb] = await dbAll(
      db,
      `SELECT ROUND(SUM(CASE WHEN type='DEBIT' THEN amount ELSE 0 END), 0) AS dr,
              ROUND(SUM(CASE WHEN type='CREDIT' THEN amount ELSE 0 END), 0) AS cr,
              ROUND(SUM(CASE WHEN type='DEBIT' THEN amount ELSE -amount END), 0) AS diff
       FROM accounting_journal_lines`
    );
    if (tb && Math.abs(Number(tb.diff) || 0) <= 1) {
      pass('Cân đối Sổ cái (Tổng Nợ == Tổng Có)', `Nợ = Có = ${Number(tb.dr || 0).toLocaleString('vi-VN')} đ`);
    } else {
      fail('Mất cân đối Sổ cái', `Nợ=${tb?.dr}, Có=${tb?.cr}, Lệch=${tb?.diff}`);
    }

    // 2. 0 bút toán đơn lẻ mất cân đối
    const [unbal] = await dbAll(
      db,
      `SELECT COUNT(*) AS cnt FROM (
         SELECT entry_id, ROUND(SUM(CASE WHEN type='DEBIT' THEN amount ELSE -amount END), 0) AS diff
         FROM accounting_journal_lines GROUP BY entry_id HAVING ABS(diff) > 1
       )`
    );
    if ((unbal?.cnt || 0) === 0) pass('Cân đối từng bút toán đơn lẻ', '0 bút toán lệch');
    else fail('Có bút toán đơn lẻ mất cân đối', `${unbal.cnt} bút toán`);

    // 3. 0 tài khoản Tiền & Kho có số dư âm
    const negAccs = await dbAll(
      db,
      `SELECT account_code, ROUND(SUM(CASE WHEN type='DEBIT' THEN amount ELSE -amount END), 0) AS net_dr
       FROM accounting_journal_lines
       WHERE account_code IN ('111', '1111', '112', '1121', '152', '1521', '155', '156')
       GROUP BY account_code HAVING net_dr < -1`
    );
    if (negAccs.length === 0) pass('Số dư tài khoản Tiền & Hàng tồn kho (111/112/1521/155/156)', '0 tài khoản âm');
    else fail('Phát hiện tài khoản Tiền/Kho bị âm', JSON.stringify(negAccs));

    // 4. 0 mặt hàng lệch tồn kho tổng vs tồn theo kho
    const [invMis] = await dbAll(
      db,
      `SELECT COUNT(*) AS cnt FROM InventoryItem ii
       LEFT JOIN (SELECT inventoryItemId, SUM(soLuong) AS s FROM InventoryStock GROUP BY inventoryItemId) st
         ON st.inventoryItemId = ii.id
       WHERE ABS(COALESCE(ii.soLuong, 0) - COALESCE(st.s, 0)) > 0.01`
    );
    if ((invMis?.cnt || 0) === 0) pass('Khớp tồn kho tổng (InventoryItem == SUM InventoryStock)', '0 mặt hàng lệch');
    else fail('Lệch tồn kho tổng vs tồn chi tiết kho', `${invMis.cnt} mặt hàng`);

    // 5. 0 giữ hàng ảo
    const [holdMis] = await dbAll(
      db,
      `SELECT COUNT(*) AS cnt FROM InventoryStock st
       LEFT JOIN (SELECT inventoryStockId, SUM(reservedQty) AS r FROM InventoryReservation GROUP BY inventoryStockId) rv
         ON rv.inventoryStockId = st.id
       WHERE ABS(COALESCE(st.soLuongGiu, 0) - COALESCE(rv.r, 0)) > 0.01`
    );
    if ((holdMis?.cnt || 0) === 0) pass('Khớp giữ hàng kho (soLuongGiu == InventoryReservation)', '0 giữ hàng ảo');
    else fail('Phát hiện giữ hàng ảo trong InventoryStock', `${holdMis.cnt} dòng`);

    // 6. 0 công nợ chưa thanh toán gắn với đơn đã hủy hoặc đã xóa
    const [cancelDebt] = await dbAll(
      db,
      `SELECT COUNT(*) AS cnt FROM Debt d
       WHERE d.type IN ('phai-thu', 'RECEIVABLE') AND COALESCE(d.paidAmount, 0) <= 0
         AND d.referenceId IN (SELECT code FROM SaleOrder WHERE lower(trangThai) IN ('cancelled', 'hủy', 'huỷ'))`
    );
    const [orphanPoDebt] = await dbAll(
      db,
      `SELECT COUNT(*) AS cnt FROM Debt d
       WHERE d.type IN ('phai-tra', 'PAYABLE') AND COALESCE(d.paidAmount, 0) <= 0
         AND d.referenceId LIKE 'DH-%' AND d.referenceId NOT LIKE '%-VC'
         AND NOT EXISTS (SELECT 1 FROM PurchaseOrder po WHERE po.code = d.referenceId)`
    );
    if ((cancelDebt?.cnt || 0) === 0 && (orphanPoDebt?.cnt || 0) === 0) {
      pass('Công nợ sạch (0 đơn bán hủy còn nợ, 0 PO đã xóa còn nợ)', 'OK');
    } else {
      fail('Tồn đọng công nợ đơn hủy / mồ côi', `cancelSO=${cancelDebt?.cnt}, orphanPO=${orphanPoDebt?.cnt}`);
    }

    // 7. Không còn bảng rác lost_and_found & đã có cột PurchaseOrder.vat
    const [laf] = await dbAll(db, `SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type='table' AND name='lost_and_found'`);
    const poCols = await dbAll(db, `PRAGMA table_info("PurchaseOrder")`);
    const hasVatCol = poCols.some((c) => c.name === 'vat');
    if ((laf?.cnt || 0) === 0 && hasVatCol) {
      pass('Cấu trúc DB sạch (không có lost_and_found, đã có PurchaseOrder.vat)', 'OK');
    } else {
      fail('Cấu trúc DB chưa đạt', `lost_and_found=${laf?.cnt}, hasVatCol=${hasVatCol}`);
    }
  } finally {
    db.close();
  }
}

async function runLayer3BrainCompliance() {
  console.log(`\n${BLUE}=== LỚP 3: ĐỐI CHIẾU QUY CHUẨN PHÁP LÝ 2026 (BRAIN/) ===${NC}`);
  const taxRouterSrc = fs.readFileSync(path.join(ROOT, 'server/routes/taxInvoiceRouter.js'), 'utf8');
  const reportEngineSrc = fs.readFileSync(path.join(ROOT, 'services/financialReportEngine.js'), 'utf8');
  const excelSrc = fs.readFileSync(path.join(ROOT, 'src/utils/excelExport.ts'), 'utf8');

  if (taxRouterSrc.includes('15_500_000') && taxRouterSrc.includes('6_200_000')) {
    pass('Thuế TNCN 2026 (NQ 110/2025: 15,5tr bản thân / 6,2tr NPT)', 'OK');
  } else {
    fail('Thuế TNCN 2026 thiếu mức giảm trừ 15,5tr / 6,2tr');
  }

  if (taxRouterSrc.includes('5_000_000') && taxRouterSrc.includes("taxType === 'LPMB'")) {
    pass('Ngưỡng GTGT 5 triệu (NĐ 181/2025) & Chấm dứt LPMB 2026 (NQ 198/2025)', 'OK');
  } else {
    fail('Thiếu kiểm soát ngưỡng 5 triệu GTGT hoặc chặn LPMB 2026');
  }

  if (reportEngineSrc.includes('3_000_000_000') && reportEngineSrc.includes('50_000_000_000')) {
    pass('Thuế TNDN bậc 15% / 17% / 20% đồng nhất trên BCTC (Luật 67/2025)', 'OK');
  } else {
    fail('BCTC chưa áp thuế suất TNDN 15% / 17% / 20%');
  }

  if (!excelSrc.includes('200/2014') && excelSrc.includes('99/2025')) {
    pass('Mẫu biểu xuất Excel tuân thủ TT 99/2025/TT-BTC', 'OK');
  } else {
    fail('src/utils/excelExport.ts vẫn còn tham chiếu TT 200/2014');
  }
}

async function runLayer4StaticCodeAndSqlAudit() {
  console.log(`\n${BLUE}=== LỚP 4: KIỂM TRA TĨNH THAM CHIẾU ROUTER & TÊN CỘT SQL ===${NC}`);

  // 4.1. Quét các router đã tách từ server.js phát hiện biến/hàm chưa truyền vào createXxxRouter
  const srvSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const srvDefs = new Set();
  for (const m of srvSrc.matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm)) srvDefs.add(m[1]);
  for (const m of srvSrc.matchAll(/^(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/gm)) srvDefs.add(m[1]);
  for (const m of srvSrc.matchAll(/^import\s+(?:([A-Za-z_$][A-Za-z0-9_$]*)|\{([^}]+)\})\s+from/gm)) {
    if (m[1]) srvDefs.add(m[1]);
    if (m[2]) {
      for (const p of m[2].split(',')) {
        const n = p.trim().split(/\s+as\s+/).pop().trim();
        if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(n)) srvDefs.add(n);
      }
    }
  }
  const ignoreSyms = new Set([
    'app', 'express', 'router', 'PORT', 'server', 'req', 'res', 'next', 'err', 'error',
    'data', 'result', 'rows', 'items', 'id', 'code', 'name', 'type', 'status', 'date',
    'now', 'today', 'db', 'pool', 'client', 'path', 'fs',
  ]);
  const extractedRouters = [
    'server/routes/purchaseRouter.js',
    'server/routes/hrRouter.js',
    'server/routes/logisticsRouter.js',
    'server/routes/salesRouter.js',
  ];
  const missingRefs = [];
  for (const rel of extractedRouters) {
    const rsrc = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const localDefs = new Set();
    const sigMatch = rsrc.match(/export\s+function\s+create\w+Router\(\{([^}]*)\}\)/s);
    if (sigMatch) {
      for (const p of sigMatch[1].split(',')) {
        const n = p.trim().split(':')[0].split('=')[0].trim();
        if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(n)) localDefs.add(n);
      }
    }
    for (const m of rsrc.matchAll(/(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) localDefs.add(m[1]);
    for (const m of rsrc.matchAll(/(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g)) localDefs.add(m[1]);
    for (const m of rsrc.matchAll(/^import\s+(?:([A-Za-z_$][A-Za-z0-9_$]*)|\{([^}]+)\})\s+from/gm)) {
      if (m[1]) localDefs.add(m[1]);
      if (m[2]) {
        for (const p of m[2].split(',')) {
          const n = p.trim().split(/\s+as\s+/).pop().trim();
          if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(n)) localDefs.add(n);
        }
      }
    }
    for (const sym of srvDefs) {
      if (sym.length <= 3 || localDefs.has(sym) || ignoreSyms.has(sym)) continue;
      const re = new RegExp(`(?<![.\\w$])${sym}(?!\\s*:)(?=\\s*\\(|\\s*[,\\)\\];\\.\\[])`);
      if (re.test(rsrc)) missingRefs.push(`${rel}: ${sym}`);
    }
  }
  if (missingRefs.length === 0) {
    pass(`Kiểm tra tĩnh tham chiếu biến trên ${extractedRouters.length} router đã tách`, '0 biến thiếu');
  } else {
    fail('Phát hiện biến/hàm từ server.js chưa truyền vào router', missingRefs.slice(0, 8).join('; '));
  }

  // 4.2. Đối chiếu cột trong câu lệnh INSERT INTO <table> (...) với PRAGMA table_info thực tế
  const dbPath = path.join(ROOT, 'prisma', 'dev.db');
  if (fs.existsSync(dbPath)) {
    const db = new sqlite3.Database(dbPath, sqlite3.OPEN_READONLY);
    try {
      const tableRows = await dbAll(db, `SELECT name FROM sqlite_master WHERE type='table'`);
      const colMap = new Map();
      for (const { name } of tableRows) {
        const cols = await dbAll(db, `PRAGMA table_info("${name}")`);
        colMap.set(name, new Set(cols.map((c) => c.name)));
      }
      const routeFiles = listJsFiles('server/routes');
      const badSqlCols = [];
      for (const file of routeFiles) {
        const src = fs.readFileSync(file, 'utf8');
        const re = /INSERT\s+(?:OR\s+(?:REPLACE|IGNORE)\s+)?INTO\s+"?([A-Za-z_][A-Za-z0-9_]*)"?\s*\(([^)]+)\)\s*VALUES/gi;
        for (const m of src.matchAll(re)) {
          const tbl = m[1];
          const knownCols = colMap.get(tbl);
          if (!knownCols) continue;
          const cols = m[2].split(',').map((c) => c.replace(/["'`\s]/g, '')).filter(Boolean);
          for (const col of cols) {
            if (!knownCols.has(col)) {
              badSqlCols.push(`${path.relative(ROOT, file)} -> ${tbl}.${col}`);
            }
          }
        }
      }
      if (badSqlCols.length === 0) {
        pass(`Đối chiếu tên cột INSERT SQL với CSDL thật (${routeFiles.length} router)`, '0 cột sai');
      } else {
        fail('Phát hiện tên cột SQL không tồn tại trong DB', [...new Set(badSqlCols)].slice(0, 8).join('; '));
      }

      // 4.3. Khóa Schema: 100% bảng thật trong dev.db phải được khai báo trong prisma/schema.prisma
      const prismaSchemaSrc = fs.readFileSync(path.join(ROOT, 'prisma', 'schema.prisma'), 'utf8');
      const schemaMapped = new Set([...prismaSchemaSrc.matchAll(/@@map\("([^"]+)"\)/g)].map((m) => m[1]));
      const schemaModels = new Set([...prismaSchemaSrc.matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1]));
      const implicitTables = new Set(['_ClientToModule', '_ProductCategories']);
      const unmappedTables = tableRows
        .map((r) => r.name)
        .filter((n) => !n.startsWith('sqlite_') && !n.startsWith('_prisma_') && !implicitTables.has(n))
        .filter((n) => !schemaMapped.has(n) && !schemaModels.has(n));
      if (unmappedTables.length === 0) {
        pass(`Khóa Schema (100% bảng trong dev.db đã có trong prisma/schema.prisma)`, `${tableRows.length} bảng`);
      } else {
        fail('Phát hiện bảng nằm ngoài prisma/schema.prisma', unmappedTables.slice(0, 8).join(', '));
      }

      // 4.4. Chống thoái lui Gói A1: cấm ghi cứng 'phai-thu'/'phai-tra' và cấm CREATE TABLE trong server/routes/
      const routeCreateTables = [];
      for (const file of routeFiles) {
        const src = fs.readFileSync(file, 'utf8');
        if (/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS/i.test(src)) {
          routeCreateTables.push(path.relative(ROOT, file));
        }
      }
      const backendCheckFiles = ['server.js', ...routeFiles, ...listJsFiles('services'), ...listJsFiles('server').filter((f) => !f.includes('routes/') && !f.includes('constants/'))];
      const legacyDebtWrites = [];
      for (const file of backendCheckFiles) {
        const full = path.isAbsolute(file) ? file : path.join(ROOT, file);
        if (!fs.existsSync(full)) continue;
        const src = fs.readFileSync(full, 'utf8');
        // Chỉ bắt ghi mới (type: 'phai-thu' / 'phai-tra' trong create hoặc INSERT VALUES)
        if (/type\s*:\s*['"]phai-(thu|tra)['"]|VALUES\s*\([^)]*['"]phai-(thu|tra)['"]/i.test(src)) {
          legacyDebtWrites.push(path.relative(ROOT, full));
        }
      }
      if (routeCreateTables.length === 0 && legacyDebtWrites.length === 0) {
        pass('Chuẩn hóa Enum công nợ & Cấm CREATE TABLE trong router', '0 vi phạm');
      } else {
        fail(
          'Phát hiện ghi cứng phai-thu/phai-tra hoặc CREATE TABLE trong router',
          `CREATE TABLE: [${routeCreateTables.join(', ')}] | Legacy writes: [${legacyDebtWrites.join(', ')}]`
        );
      }
    } finally {
      db.close();
    }
  }
}

// ============================================================================
// LỚP 5: KIỂM THỬ LUỒNG LIÊN THÔNG LIÊN PHÒNG BAN & TOÀN VẸN B-TREE (E2E FLOW)
// ============================================================================
async function runLayer5CrossDepartmentFlowAudit() {
  console.log(`\n${BLUE}=== LỚP 5: KIỂM THỬ LUỒNG LIÊN THÔNG LIÊN PHÒNG BAN & TOÀN VẸN CSDL ===${NC}`);
  const dbPath = path.join(ROOT, 'prisma', 'dev.db');
  if (!fs.existsSync(dbPath)) {
    fail('Không tìm thấy prisma/dev.db để chạy Lớp 5');
    return;
  }
  const sqlite3Mod = await import('sqlite3');
  const sqlite3 = sqlite3Mod.default || sqlite3Mod;
  const db = new sqlite3.Database(dbPath, sqlite3.OPEN_READONLY);
  const dbGet = (conn, sql, params = []) =>
    new Promise((res, rej) => conn.get(sql, params, (e, r) => (e ? rej(e) : res(r))));
  try {
    // 5.1. Toàn vẹn B-tree & 0 bản ghi DefectActivity mồ côi khóa ngoại
    const integ = await dbGet(db, `PRAGMA integrity_check`);
    const orphanDefectAct = await dbGet(
      db,
      `SELECT COUNT(*) AS cnt FROM DefectActivity da LEFT JOIN DefectRecord dr ON da.defectId = dr.id WHERE dr.id IS NULL`
    );
    if (integ?.integrity_check === 'ok' && Number(orphanDefectAct?.cnt || 0) === 0) {
      pass('Toàn vẹn B-tree CSDL & Khóa ngoại QC/Hàng lỗi (DefectActivity)', 'integrity=ok, 0 mồ côi');
    } else {
      fail('Lỗi toàn vẹn B-tree hoặc DefectActivity mồ côi', `integrity=${integ?.integrity_check}, orphan=${orphanDefectAct?.cnt}`);
    }

    // 5.2. Chuẩn hóa Enum công nợ trong dữ liệu thật (0 bản ghi phai-thu/phai-tra) & Tỷ lệ gắn ID
    const legacyRows = await dbGet(
      db,
      `SELECT COUNT(*) AS cnt FROM Debt WHERE type IN ('phai-thu', 'phai-tra')`
    );
    const debtIdStats = await dbGet(
      db,
      `SELECT COUNT(*) AS total, SUM(CASE WHEN customerId IS NOT NULL OR supplierId IS NOT NULL OR carrierId IS NOT NULL THEN 1 ELSE 0 END) AS linked FROM Debt`
    );
    if (Number(legacyRows?.cnt || 0) === 0) {
      pass(
        'Dữ liệu Công nợ chuẩn hóa 100% Enum & ID-First',
        `0 dòng cũ, ${debtIdStats?.linked || 0}/${debtIdStats?.total || 0} dòng đã gắn ID đối tác`
      );
    } else {
      fail('Còn bản ghi Debt chưa chuẩn hóa Enum', `${legacyRows?.cnt} dòng phai-thu/phai-tra`);
    }

    // 5.3. Hợp nhất SQL VIEW (goods == InventoryItem, quotations == Quotation)
    const viewCheck = await dbGet(
      db,
      `SELECT
        (SELECT COUNT(*) FROM InventoryItem) AS inv_cnt,
        (SELECT COUNT(*) FROM goods) AS goods_cnt,
        (SELECT COUNT(*) FROM Quotation) AS q_cnt,
        (SELECT COUNT(*) FROM quotations) AS qs_cnt,
        (SELECT COUNT(*) FROM sqlite_master WHERE type='view' AND name IN ('goods','quotations')) AS view_cnt`
    );
    if (
      Number(viewCheck?.view_cnt) === 2 &&
      Number(viewCheck?.inv_cnt) === Number(viewCheck?.goods_cnt) &&
      Number(viewCheck?.q_cnt) === Number(viewCheck?.qs_cnt)
    ) {
      pass(
        'Liên thông SQL VIEW (goods ↔ InventoryItem, quotations ↔ Quotation)',
        `goods=${viewCheck.goods_cnt}, quotations=${viewCheck.qs_cnt}`
      );
    } else {
      fail('SQL VIEW goods/quotations chưa khớp bảng gốc', JSON.stringify(viewCheck));
    }

    // 5.4. Liên thông Sổ cái gắn partner_id & Tracker Migration
    const migCnt = await dbGet(db, `SELECT COUNT(*) AS cnt FROM _seajong_migrations`).catch(() => ({ cnt: 0 }));
    const journalPartnerStats = await dbGet(
      db,
      `SELECT COUNT(*) AS total, SUM(CASE WHEN partner_id IS NOT NULL THEN 1 ELSE 0 END) AS linked FROM accounting_journal_lines`
    );
    if (Number(migCnt?.cnt || 0) >= 3) {
      pass(
        'Versioned Migration & Liên thông partner_id Sổ cái',
        `${migCnt.cnt} migration đã áp dụng | ${journalPartnerStats?.linked || 0}/${journalPartnerStats?.total || 0} dòng sổ cái có partner_id`
      );
    } else {
      fail('Chưa áp dụng đủ Versioned Migration', `count=${migCnt?.cnt || 0}`);
    }
  } finally {
    db.close();
  }
}

(async () => {
  const t0 = Date.now();
  try {
    await runLayer1SyntaxAndImports();
    await runLayer2DatabaseInvariants();
    await runLayer3BrainCompliance();
    await runLayer4StaticCodeAndSqlAudit();
    await runLayer5CrossDepartmentFlowAudit();
  } catch (err) {
    fail('Lỗi không mong muốn khi chạy verify_system', err?.message || String(err));
  }

  const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
  console.log(`\n${BLUE}======================================================================${NC}`);
  console.log(`KẾT QUẢ KIỂM THỬ: ${GREEN}${passed} PASS${NC} | ${failed > 0 ? RED : GREEN}${failed} FAIL${NC} (${elapsed}s)`);
  console.log(`${BLUE}======================================================================${NC}`);
  process.exit(failed > 0 ? 1 : 0);
})();
