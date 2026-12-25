/**
 * Đồng bộ dữ liệu Tài chính - Kế toán từ các bảng Prisma thực tế (sau khi khôi phục .db hoặc cập nhật nghiệp vụ)
 * sang hệ thống bảng kế toán chi tiết phục vụ Báo cáo tài chính, Tổng quan Tài chính, Quản lý Công nợ & Sổ Nhật ký chung.
 */

import { syncAllSubledgersToJournal as syncAllSubledgersToJournalStatic } from './journalSyncService.js';

/**
 * Ghi song song chi tiết phát sinh và thanh toán công nợ vào bảng chuẩn hóa debt_transactions
 * (không làm gián đoạn luồng đồng bộ hiện tại nếu bảng chưa tồn tại hoặc có lỗi phụ).
 */
async function syncDebtTransactionsForGroup(db, {
  debtKind,
  debtId,
  partnerId,
  partnerCode,
  entries,
  paymentRecords,
}) {
  try {
    await dbRun(
      db,
      `CREATE TABLE IF NOT EXISTS "debt_transactions" (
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
      )`
    );
    await dbRun(db, `DELETE FROM debt_transactions WHERE debt_kind = ? AND debt_id = ?`, [debtKind, debtId]);
    for (let idx = 0; idx < (entries || []).length; idx++) {
      const ent = entries[idx];
      const txId = `DTX-${debtKind}-${debtId}-ENT-${ent.id || idx}`;
      const docType = ent.isReconciliation
        ? 'reconciliation'
        : ent.isDeduction
          ? 'deduction'
          : ent.isAdvance
            ? 'advance'
            : ent.type || 'invoice';
      await dbRun(
        db,
        `INSERT OR REPLACE INTO debt_transactions (
          id, debt_kind, debt_id, partner_id, partner_code, doc_type, doc_code, doc_date, amount, paid_amount, description
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          txId,
          debtKind,
          debtId,
          partnerId || null,
          partnerCode || null,
          docType,
          ent.code || null,
          ent.date || null,
          Number(ent.contractValue ?? ent.totalAmount ?? 0) || 0,
          Number(ent.paidAmount ?? 0) || 0,
          ent.title || null,
        ]
      );
    }
    for (let idx = 0; idx < (paymentRecords || []).length; idx++) {
      const pr = paymentRecords[idx];
      const txId = `DTX-${debtKind}-${debtId}-PAY-${pr.id || pr.code || idx}`;
      await dbRun(
        db,
        `INSERT OR REPLACE INTO debt_transactions (
          id, debt_kind, debt_id, partner_id, partner_code, doc_type, doc_code, doc_date, amount, paid_amount, description
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          txId,
          debtKind,
          debtId,
          partnerId || null,
          partnerCode || null,
          pr.type || pr.voucherType || 'payment',
          pr.code || null,
          pr.date || null,
          Number(pr.amount ?? 0) || 0,
          Number(pr.amount ?? 0) || 0,
          pr.note || pr.description || pr.title || null,
        ]
      );
    }
  } catch (err) {
    console.warn('[syncDebtTransactionsForGroup] warning:', err?.message || err);
  }
}

function formatEpochToVNDate(val) {
  if (!val) return '01/10/2026';
  if (typeof val === 'number' || /^\d+$/.test(String(val))) {
    const d = new Date(Number(val));
    if (!isNaN(d.getTime())) {
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const yyyy = d.getFullYear();
      return `${dd}/${mm}/${yyyy}`;
    }
  }
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    const [yyyy, mm, dd] = str.slice(0, 10).split('-');
    return `${dd}/${mm}/${yyyy}`;
  }
  return str;
}

function formatEpochToISODate(val) {
  if (!val) return '2026-10-01';
  if (typeof val === 'number' || /^\d+$/.test(String(val))) {
    const d = new Date(Number(val));
    if (!isNaN(d.getTime())) {
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const yyyy = d.getFullYear();
      return `${yyyy}-${mm}-${dd}`;
    }
  }
  const str = String(val).trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(str)) {
    const [dd, mm, yyyy] = str.split('/');
    return `${yyyy}-${mm}-${dd}`;
  }
  return str.slice(0, 10);
}

function formatEpochToLocalDateTime(val) {
  if (val && (typeof val === 'number' || /^\d+$/.test(String(val)))) {
    const d = new Date(Number(val));
    if (!isNaN(d.getTime())) {
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      const mi = String(d.getMinutes()).padStart(2, '0');
      const ss = String(d.getSeconds()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
    }
  }
  const str = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(str)) return str;
  const isoDate = formatEpochToISODate(val);
  return `${isoDate} 08:30:00`;
}

function formatEpochToVNTime(val, fallback = '08:30') {
  if (val && (typeof val === 'number' || /^\d+$/.test(String(val)))) {
    const d = new Date(Number(val));
    if (!isNaN(d.getTime())) {
      const hh = String(d.getHours()).padStart(2, '0');
      const mi = String(d.getMinutes()).padStart(2, '0');
      if (hh !== '00' || mi !== '00') {
        return `${hh}:${mi}`;
      }
    }
  }
  return fallback;
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve) => {
    db.all(sql, params, (err, rows) => {
      if (err) {
        resolve([]);
      } else {
        resolve(rows || []);
      }
    });
  });
}

function dbGet(db, sql, params = []) {
  return new Promise((resolve) => {
    db.get(sql, params, (err, row) => {
      resolve(err ? null : row || null);
    });
  });
}

function dbRun(db, sql, params = []) {
  return new Promise((resolve) => {
    db.run(sql, params, function (err) {
      resolve({ err, changes: this ? this.changes : 0 });
    });
  });
}

export async function syncPrismaFinanceToAccountingTables(db) {
  if (globalThis.__seajongPrismaFinanceSyncPromise) {
    return globalThis.__seajongPrismaFinanceSyncPromise;
  }
  globalThis.__seajongPrismaFinanceSyncPromise = _runSyncPrismaFinanceToAccountingTables(db).finally(() => {
    globalThis.__seajongPrismaFinanceSyncPromise = null;
  });
  return globalThis.__seajongPrismaFinanceSyncPromise;
}

async function _runSyncPrismaFinanceToAccountingTables(db) {
  let createdDb = false;
  if (!db) {
    const sqlite3Module = await import('sqlite3');
    const pathModule = await import('path');
    const fsModule = await import('fs');
    const sqlite3 = sqlite3Module.default.verbose();
    const rawUrl = (process.env.DATABASE_URL || '').replace(/^file:/, '').trim();
    const defaultDbPath = pathModule.default.resolve(process.cwd(), 'prisma', 'dev.db');
    let resolvedDbPath = defaultDbPath;
    if (rawUrl) {
      const prismaRelativePath = pathModule.default.resolve(process.cwd(), 'prisma', rawUrl);
      const rootRelativePath = pathModule.default.resolve(process.cwd(), rawUrl);
      if (fsModule.default.existsSync(prismaRelativePath)) {
        resolvedDbPath = prismaRelativePath;
      } else if (fsModule.default.existsSync(rootRelativePath)) {
        resolvedDbPath = rootRelativePath;
      }
    }
    db = new sqlite3.Database(resolvedDbPath);
    if (typeof db.configure === 'function') {
      db.configure('busyTimeout', 30000);
    }
    createdDb = true;
  }
  let inSyncTx = false;
  try {
    await dbRun(db, 'PRAGMA busy_timeout = 30000');
    await dbRun(db, 'PRAGMA journal_mode = WAL');
    await dbRun(db, 'PRAGMA synchronous = NORMAL');
    await dbRun(db, 'PRAGMA cache_size = -64000');
    await dbRun(db, 'PRAGMA temp_store = MEMORY');
    await dbRun(db, 'PRAGMA foreign_keys = OFF');
    // 1. Kiểm tra xem bảng Prisma có dữ liệu thực tế không
    const [
      prismaAccounts,
      monthlyBalances,
      prismaJournalEntries,
      prismaJournalLines,
      prismaDebts,
      prismaExpenses,
      prismaAssets,
      prismaBankLoans,
      prismaDisbursements,
      prismaPersonalRequests,
      prismaCustomers,
      prismaSuppliers,
      prismaCarriers,
      prismaEmployees,
      prismaSaleOrders,
      prismaSaleOrderItems,
      prismaPurchaseOrders,
      prismaPurchaseOrderItems,
      prismaInventoryItems,
      prismaInventoryCategories,
      prismaStockMovements,
      prismaQuotations,
      prismaMarketingLeads,
      prismaMarketingCampaigns,
      prismaQualityInspections,
      prismaPayrolls,
      prismaShipments,
      prismaPaymentNotifications,
      prismaPositionCategories,
    ] = await Promise.all([
      dbAll(db, 'SELECT * FROM "AccountingAccount"'),
      dbAll(db, 'SELECT * FROM "MonthlyBalance"'),
      dbAll(db, 'SELECT * FROM "JournalEntry" ORDER BY entryDate ASC'),
      dbAll(db, 'SELECT * FROM "JournalLine"'),
      dbAll(db, 'SELECT * FROM "Debt" ORDER BY createdAt ASC'),
      dbAll(db, 'SELECT * FROM "Expense" ORDER BY ngayChiTra DESC'),
      dbAll(db, 'SELECT * FROM "Asset" ORDER BY createdAt ASC'),
      dbAll(db, 'SELECT * FROM "BankLoan" ORDER BY createdAt DESC'),
      dbAll(db, 'SELECT * FROM "BankDisbursement" ORDER BY disbursementDate DESC'),
      dbAll(db, 'SELECT * FROM "PersonalRequest" ORDER BY createdAt DESC'),
      dbAll(db, 'SELECT * FROM "Customer"'),
      dbAll(db, 'SELECT * FROM "Supplier"'),
      dbAll(db, 'SELECT * FROM "Carrier"'),
      dbAll(db, 'SELECT * FROM "Employee"'),
      dbAll(db, 'SELECT * FROM "SaleOrder" ORDER BY ngayDat DESC'),
      dbAll(db, 'SELECT * FROM "SaleOrderItem"'),
      dbAll(db, 'SELECT * FROM "PurchaseOrder" ORDER BY ngayDat DESC'),
      dbAll(db, 'SELECT * FROM "PurchaseOrderItem"'),
      dbAll(db, 'SELECT * FROM "InventoryItem" ORDER BY soLuong DESC'),
      dbAll(db, 'SELECT * FROM "InventoryCategory"'),
      dbAll(db, 'SELECT * FROM "StockMovement" ORDER BY createdAt DESC'),
      dbAll(db, 'SELECT * FROM "Quotation" ORDER BY ngayBaoGia DESC'),
      dbAll(db, 'SELECT * FROM "MarketingLead"'),
      dbAll(db, 'SELECT * FROM "MarketingCampaign"'),
      dbAll(db, 'SELECT id, code, type, metadata FROM "QualityInspection" WHERE metadata IS NOT NULL'),
      dbAll(db, 'SELECT * FROM "Payroll" ORDER BY nam DESC, thang DESC'),
      dbAll(db, 'SELECT * FROM "LogisticsShipment" ORDER BY createdAt ASC'),
      dbAll(db, 'SELECT * FROM "PaymentNotification" WHERE status = \'verified\' ORDER BY createdAt ASC'),
      dbAll(db, 'SELECT code, name FROM "Category" WHERE type = \'position\''),
    ]);

    const positionByCode = new Map();
    (prismaPositionCategories || []).forEach((p) => {
      if (p.code) positionByCode.set(String(p.code), p.name);
    });

    const accountById = new Map();
    const accountByCode = new Map();
    prismaAccounts.forEach((a) => {
      accountById.set(a.id, a);
      accountByCode.set(String(a.code), a);
    });

    const customerById = new Map();
    prismaCustomers.forEach((c) => customerById.set(c.id, c));

    const supplierById = new Map();
    const supplierByName = new Map();
    prismaSuppliers.forEach((s) => {
      supplierById.set(s.id, s);
      if (s.name) supplierByName.set(String(s.name).trim().toLowerCase(), s);
    });

    const carrierById = new Map();
    const carrierByName = new Map();
    prismaCarriers.forEach((c) => {
      carrierById.set(c.id, c);
      if (c.name) carrierByName.set(String(c.name).trim().toLowerCase(), c);
    });

    try {
      await dbRun(db, 'BEGIN IMMEDIATE');
      inSyncTx = true;
    } catch (txErr) {
      console.warn('⚠️ [prismaFinanceSyncService] Không thể mở transaction:', txErr?.message);
    }

    const shipmentByCode = new Map();
    for (const shp of prismaShipments || []) {
      if (shp.trackingCode) shipmentByCode.set(String(shp.trackingCode), shp);
      const fee = Math.round(Number(shp.shippingFee) || 0);
      if (fee > 0 && (shp.carrierId || shp.carrierName)) {
        const carr =
          (shp.carrierId && carrierById.get(shp.carrierId)) ||
          (shp.carrierName && carrierByName.get(String(shp.carrierName).trim().toLowerCase())) ||
          null;
        const resolvedCarrierId = carr?.id || shp.carrierId || null;
        const resolvedCarrierName = carr?.name || shp.carrierName || 'Đơn vị vận chuyển';
        const custLabel = [shp.customerName, shp.customerAddress ? `Địa chỉ: ${shp.customerAddress}` : '']
          .filter(Boolean)
          .join(' — ');
        const descText = shp.orderCode
          ? `Chi phí vận chuyển đơn hàng ${shp.orderCode}${custLabel ? ` • Khách hàng: ${custLabel}` : ''}`
          : `Chi phí vận chuyển ${shp.trackingCode}${custLabel ? ` • Khách hàng: ${custLabel}` : ''}`;
        const existingDebt = prismaDebts.find(
          (d) =>
            (d.type === 'PAYABLE' || d.type === 'phai-tra') &&
            String(d.referenceId || '') === String(shp.trackingCode)
        );
        const createdEpoch = shp.createdAt ? new Date(shp.createdAt).getTime() || Date.now() : Date.now();
        if (!existingDebt) {
          const newDebtId = `debt-${shp.id || Date.now()}`;
          await dbRun(
            db,
            `INSERT OR REPLACE INTO "Debt" (
              "id", "type", "carrierId", "partnerName", "amount", "paidAmount",
              "dueDate", "status", "description", "referenceId", "createdAt", "updatedAt"
            ) VALUES (?, 'PAYABLE', ?, ?, ?, 0, ?, 'UNPAID', ?, ?, ?, ?)`,
            [
              newDebtId,
              resolvedCarrierId,
              resolvedCarrierName,
              fee,
              createdEpoch,
              descText,
              shp.trackingCode,
              createdEpoch,
              createdEpoch,
            ]
          );
          prismaDebts.push({
            id: newDebtId,
            type: 'PAYABLE',
            carrierId: resolvedCarrierId,
            partnerName: resolvedCarrierName,
            amount: fee,
            paidAmount: 0,
            dueDate: createdEpoch,
            status: 'UNPAID',
            description: descText,
            referenceId: shp.trackingCode,
            createdAt: createdEpoch,
            updatedAt: createdEpoch,
          });
        } else {
          if (!existingDebt.amount && fee > 0) existingDebt.amount = fee;
          existingDebt.carrierId = resolvedCarrierId || existingDebt.carrierId;
          existingDebt.partnerName = resolvedCarrierName || existingDebt.partnerName;
          existingDebt.description = existingDebt.description || descText;
          await dbRun(
            db,
            `UPDATE "Debt" SET "amount" = ?, "carrierId" = ?, "partnerName" = ?, "description" = ? WHERE "id" = ?`,
            [existingDebt.amount, existingDebt.carrierId, existingDebt.partnerName, existingDebt.description, existingDebt.id]
          );
        }
      }
    }

    const employeeById = new Map();
    prismaEmployees.forEach((e) => employeeById.set(e.id, e));

    const saleOrderById = new Map();
    const saleOrderByCode = new Map();
    (prismaSaleOrders || []).forEach((so) => {
      saleOrderById.set(so.id, so);
      if (so.code) saleOrderByCode.set(so.code, so);
    });

    const orderItemsByCode = new Map();
    const orderItemsByOrderId = new Map();
    (prismaSaleOrderItems || []).forEach((item) => {
      const so = saleOrderById.get(item.saleOrderId);
      const code = so?.code || item.saleOrderId;

      const itemObj = {
        id: item.id,
        tenHang: item.tenHang,
        soLuong: Number(item.soLuong) || 1,
        donGia: Number(item.donGia) || 0,
        thanhTien: Number(item.thanhTien) || 0,
        donViTinh: item.donViTinh || 'Bộ',
        dinhMucId: item.dinhMucId,
        ghiChu: item.ghiChu,
      };

      if (!orderItemsByCode.has(code)) orderItemsByCode.set(code, []);
      orderItemsByCode.get(code).push(itemObj);

      if (!orderItemsByOrderId.has(item.saleOrderId)) orderItemsByOrderId.set(item.saleOrderId, []);
      orderItemsByOrderId.get(item.saleOrderId).push(itemObj);
    });

    // Bảo toàn snapshot chi tiết mặt hàng đã lưu trong entries_json (phòng trường hợp đơn hàng gốc từng bị xóa trước đây)
    const cachedOrderItemsByCode = new Map();
    try {
      const existingRecEntries = await dbAll(db, 'SELECT entries_json FROM debt_receivables');
      const existingPayEntries = await dbAll(db, 'SELECT entries_json FROM debt_payables');
      for (const row of [...(existingRecEntries || []), ...(existingPayEntries || [])]) {
        if (!row?.entries_json) continue;
        try {
          const parsed = JSON.parse(row.entries_json);
          if (Array.isArray(parsed)) {
            for (const ent of parsed) {
              if (ent?.code && Array.isArray(ent.items) && ent.items.length > 0 && !cachedOrderItemsByCode.has(ent.code)) {
                cachedOrderItemsByCode.set(ent.code, ent.items);
              }
            }
          }
        } catch {}
      }
    } catch {}

    const purchaseOrderById = new Map();
    const purchaseOrderByCode = new Map();
    (prismaPurchaseOrders || []).forEach((po) => {
      purchaseOrderById.set(po.id, po);
      if (po.code) purchaseOrderByCode.set(po.code, po);
    });

    const purchaseOrderItemsByCode = new Map();
    const purchaseOrderItemsByOrderId = new Map();
    (prismaPurchaseOrderItems || []).forEach((item) => {
      const po = purchaseOrderById.get(item.purchaseOrderId);
      const code = po?.code || item.purchaseOrderId;

      const itemObj = {
        id: item.id,
        tenHang: item.tenHang,
        soLuong: Number(item.soLuong) || 1,
        donGia: Number(item.donGia) || 0,
        thanhTien: Number(item.thanhTien) || ((Number(item.soLuong) || 1) * (Number(item.donGia) || 0)),
        donViTinh: item.donVi || 'cái',
        dinhMucId: item.dinhMucId,
        ghiChu: item.ghiChu,
      };

      if (!purchaseOrderItemsByCode.has(code)) purchaseOrderItemsByCode.set(code, []);
      purchaseOrderItemsByCode.get(code).push(itemObj);

      if (!purchaseOrderItemsByOrderId.has(item.purchaseOrderId)) purchaseOrderItemsByOrderId.set(item.purchaseOrderId, []);
      purchaseOrderItemsByOrderId.get(item.purchaseOrderId).push(itemObj);
    });

    // Đọc & cập nhật bảng snapshot bất biến debt_order_snapshots để không mất chi tiết hàng hóa khi đơn gốc bị xóa
    try {
      await dbRun(
        db,
        `CREATE TABLE IF NOT EXISTS "debt_order_snapshots" (
          "order_code" TEXT NOT NULL PRIMARY KEY,
          "order_id" TEXT,
          "order_type" TEXT NOT NULL DEFAULT 'sale',
          "partner_id" TEXT,
          "partner_name" TEXT,
          "total_amount" REAL NOT NULL DEFAULT 0,
          "items_json" TEXT NOT NULL DEFAULT '[]',
          "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`
      );
      const existingSnapshots = await dbAll(db, 'SELECT order_code, items_json FROM debt_order_snapshots');
      for (const snap of existingSnapshots || []) {
        if (snap?.order_code && snap?.items_json) {
          try {
            const parsed = JSON.parse(snap.items_json);
            if (Array.isArray(parsed) && parsed.length > 0) {
              cachedOrderItemsByCode.set(snap.order_code, parsed);
            }
          } catch {}
        }
      }
      for (const [oCode, items] of orderItemsByCode.entries()) {
        if (!oCode || !Array.isArray(items) || items.length === 0) continue;
        const so = saleOrderByCode.get(oCode) || saleOrderById.get(oCode);
        await dbRun(
          db,
          `INSERT OR REPLACE INTO debt_order_snapshots (
            order_code, order_id, order_type, partner_id, partner_name, total_amount, items_json, updated_at
          ) VALUES (?, ?, 'sale', ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
          [
            oCode,
            so?.id || null,
            so?.customerId || null,
            so?.nguoiNhan || null,
            Number(so?.tongTien) || 0,
            JSON.stringify(items),
          ]
        );
      }
      for (const [pCode, items] of purchaseOrderItemsByCode.entries()) {
        if (!pCode || !Array.isArray(items) || items.length === 0) continue;
        const po = purchaseOrderByCode.get(pCode) || purchaseOrderById.get(pCode);
        await dbRun(
          db,
          `INSERT OR REPLACE INTO debt_order_snapshots (
            order_code, order_id, order_type, partner_id, partner_name, total_amount, items_json, updated_at
          ) VALUES (?, ?, 'purchase', ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
          [
            pCode,
            po?.id || null,
            po?.supplierId || null,
            po?.nhaCungCap || null,
            Number(po?.tongTien) || 0,
            JSON.stringify(items),
          ]
        );
      }
    } catch (snapErr) {
      console.warn('[syncPrismaFinanceToAccountingTables] debt_order_snapshots warning:', snapErr?.message || snapErr);
    }

    const inventoryById = new Map();
    (prismaInventoryItems || []).forEach((inv) => inventoryById.set(inv.id, inv));

    (prismaQualityInspections || []).forEach((qi) => {
      if (!qi.metadata) return;
      try {
        const meta = JSON.parse(qi.metadata);
        const poCode = meta.purchaseOrderCode || meta.poNumber || '';
        if (!poCode || !Array.isArray(meta.items) || meta.items.length === 0) return;
        if (purchaseOrderItemsByCode.has(poCode) && purchaseOrderItemsByCode.get(poCode).length > 0) return;
        const mappedItems = meta.items.map((it, idx) => {
          const inv = inventoryById.get(it.inventoryItemId);
          const qty = Number(it.quantity || it.soLuong) || 1;
          const price = Number(it.donGia || it.price || inv?.giaNhap || inv?.giaVon || 0);
          const total = Number(it.thanhTien || it.total) || (qty * price);
          return {
            id: it.id || `${poCode}-qi-${idx}`,
            tenHang: it.productName || it.tenHang || inv?.tenHang || 'Hàng hóa',
            soLuong: qty,
            donGia: price,
            thanhTien: total,
            donViTinh: it.unit || it.donViTinh || inv?.donVi || 'cái',
            inventoryCode: it.model || inv?.code || '',
            dinhMucId: null,
            ghiChu: null,
          };
        });
        purchaseOrderItemsByCode.set(poCode, mappedItems);
      } catch { }
    });

    // ============================================================================
    // A. ĐỒNG BỘ HỆ THỐNG TÀI KHOẢN KẾ TOÁN (accounting_chart_of_accounts)
    // ============================================================================
    if (prismaAccounts.length > 0) {
      for (const acc of prismaAccounts) {
        const parentAcc = acc.parentId ? accountById.get(acc.parentId) : null;
        const nature =
          acc.type === 'ASSET' || acc.type === 'EXPENSE'
            ? 'DEBIT'
            : acc.type === 'LIABILITY' || acc.type === 'EQUITY' || acc.type === 'REVENUE'
              ? 'CREDIT'
              : 'BOTH';
        await dbRun(
          db,
          `INSERT OR REPLACE INTO accounting_chart_of_accounts (
            code, name, level, parent_code, nature, is_active
          ) VALUES (?, ?, ?, ?, ?, 1)`,
          [
            String(acc.code),
            acc.name || String(acc.code),
            Number(acc.level) || 1,
            parentAcc ? String(parentAcc.code) : null,
            nature,
          ]
        );
      }
    }

    // ============================================================================
    // B. ĐỒNG BỘ SỔ NHẬT KÝ CHUNG (accounting_journal_entries & accounting_journal_lines)
    // ============================================================================
    await dbRun(db, 'DELETE FROM accounting_journal_lines');
    await dbRun(db, 'DELETE FROM accounting_journal_entries');
    if (prismaJournalEntries.length > 0 && prismaJournalLines.length > 0) {
      const linesByEntryId = new Map();
      prismaJournalLines.forEach((l) => {
        if (!linesByEntryId.has(l.journalEntryId)) linesByEntryId.set(l.journalEntryId, []);
        linesByEntryId.get(l.journalEntryId).push(l);
      });

      const sourceLabelMap = {
        SALES: 'Bán hàng',
        LOGISTICS: 'Kho vận & Mua hàng',
        CASH: 'Quỹ và Ngân hàng',
        ASSETS: 'Tài sản cố định',
        MANUAL: 'Kế toán tổng hợp',
        PROCUREMENT: 'Mua hàng',
        ADVANCE: 'Tạm ứng & Hoàn ứng',
      };


      const validStockMovementDocs = new Set();
      const stockExportCostByDoc = new Map();
      const stockExportIsProductionByDoc = new Map();
      (prismaStockMovements || []).forEach((sm) => {
        const doc = String(sm.soChungTu || '').trim();
        if (!doc) return;
        validStockMovementDocs.add(doc);
        if (sm.type === 'xuat') {
          const inv = sm.inventoryItemId ? inventoryById.get(sm.inventoryItemId) : null;
          const unitCost =
            Number(inv?.giaVon) > 0
              ? Number(inv.giaVon)
              : Number(inv?.giaNhap) > 0
                ? Number(inv.giaNhap)
                : (Number(sm.donGia) || 0) * 0.6;
          const lineVal = (Number(sm.soLuong) || 0) * unitCost;
          stockExportCostByDoc.set(doc, (stockExportCostByDoc.get(doc) || 0) + lineVal);
          const reasonLower = String(sm.lyDo || '').toLowerCase();
          if (reasonLower.includes('lsx-') || reasonLower.includes('lệnh sản xuất') || reasonLower.includes('xuất sản xuất')) {
            stockExportIsProductionByDoc.set(doc, true);
          }
        }
      });

      let seq = 1;
      for (const je of prismaJournalEntries) {
        const refStr = String(je.referenceCode || '').trim();
        // Với phiếu nhập kho PNH-/PNK- trong LOGISTICS, tách riêng khỏi công nợ phải trả NCC (TK 331) để không bị cộng trùng với công nợ đơn mua hàng (DH-)
        if (
          je.sourceModule === 'LOGISTICS' &&
          (refStr.startsWith('PXH-') || refStr.startsWith('PNK-') || refStr.startsWith('PNH-')) &&
          (!validStockMovementDocs.has(refStr) || refStr.startsWith('PNH-') || refStr.startsWith('PNK-'))
        ) {
          continue;
        }
        // Bỏ qua các bút toán Nợ 3387 / Có 511 ghi nhầm từ phiếu thu nợ cũ, các bút toán thu tiền lẻ không có phiếu thu thực tế, hoặc bút toán mua TSCĐ ban đầu ghi Có 331
        const entryLines = linesByEntryId.get(je.id) || [];
        const has3387Debit = entryLines.some((l) => {
          const acc = accountById.get(l.accountId);
          return String(acc?.code || '') === '3387' && l.type === 'DEBIT';
        });
        const isOrphanLegacyCashReceipt =
          je.sourceModule === 'SALES' &&
          (['112024', '152024', '212024', '232024', '3072026', 'Dư nợ đầu kỳ'].includes(refStr) ||
            (refStr.startsWith('DBH-') && String(je.description || '').startsWith('Thu tiền khách hàng - ')));
        const isOrphanDeletedSaleOrder =
          je.sourceModule === 'SALES' &&
          ['DBH-20261121-08', 'DBH-20260930-06'].includes(refStr);
        const isOrphanLegacyPayablePayment =
          je.sourceModule === 'CASH' &&
          ['DH-20260801-0001', 'DH-20260801-0003', 'PC-20261023-580', 'PC-20261025-250', 'PC-20261025-702', 'PC-20261025-540', 'PC-20261026-446'].includes(refStr);
        const isInitialAssetPurchase331 =
          (je.sourceModule === 'ASSETS' || je.sourceModule === 'MANUAL') &&
          refStr.startsWith('TS-') &&
          entryLines.some((l) => {
            const acc = accountById.get(l.accountId);
            return String(acc?.code || '') === '331';
          });
        if (has3387Debit || isOrphanLegacyCashReceipt || isOrphanDeletedSaleOrder || isOrphanLegacyPayablePayment || isInitialAssetPurchase331) {
          continue;
        }
        const exactStockExportVal =
          refStr.startsWith('PXH-') && stockExportCostByDoc.has(refStr)
            ? Math.round(stockExportCostByDoc.get(refStr))
            : null;
        const isoDate = formatEpochToISODate(je.entryDate);
        const createdAtStr = formatEpochToLocalDateTime(je.createdAt || je.entryDate);
        const entryNum = je.referenceCode
          ? `PKT-${String(seq).padStart(4, '0')}-${je.referenceCode}`
          : `PKT-2026-${String(seq).padStart(4, '0')}`;
        seq++;
        const srcMod = je.sourceModule || 'MANUAL';
        const srcLabel = sourceLabelMap[srcMod] || 'Kế toán tổng hợp';

        await dbRun(
          db,
          `INSERT OR REPLACE INTO accounting_journal_entries (
            id, entry_number, entry_date, document_date, reference_code,
            source_module, source_label, description, total_amount,
            status, status_label, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', 'Đã ghi sổ', 'Kế toán tổng hợp', ?, ?)`,
          [
            je.id,
            entryNum,
            isoDate,
            isoDate,
            je.referenceCode || '',
            srcMod,
            srcLabel,
            je.description || 'Bút toán hạch toán hệ thống',
            exactStockExportVal !== null ? exactStockExportVal : (Number(je.totalAmount) || 0),
            createdAtStr,
            createdAtStr,
          ]
        );

        let lineIdx = 1;
        const isProdExport = refStr.startsWith('PXH-') && stockExportIsProductionByDoc.get(refStr);
        for (const l of entryLines) {
          const acc = accountById.get(l.accountId);
          let accCode = acc ? String(acc.code) : String(l.accountId || '1111');
          let accName = acc ? acc.name : 'Tài khoản kế toán';
          if (isProdExport) {
            if ((l.type || 'DEBIT') === 'DEBIT' && accCode === '632') {
              accCode = '154';
              accName = 'Chi phí sản xuất, kinh doanh dở dang';
            } else if (l.type === 'CREDIT' && accCode === '156') {
              accCode = '1521';
              accName = 'Nguyên liệu, vật liệu';
            }
          }
          await dbRun(
            db,
            `INSERT OR REPLACE INTO accounting_journal_lines (
              id, entry_id, line_number, account_id, account_code,
              account_name, type, amount, description, partner
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              l.id,
              je.id,
              lineIdx++,
              accCode,
              accCode,
              accName,
              l.type || 'DEBIT',
              exactStockExportVal !== null ? exactStockExportVal : (Number(l.amount) || 0),
              l.description || je.description || '',
              je.referenceCode || '',
            ]
          );
        }
      }
    }

    // ============================================================================
    // C. ĐỒNG BỘ TÀI SẢN BẰNG TIỀN - SỐ DƯ TỒN QUỸ & NGÂN HÀNG (cash_and_bank_assets)
    // ============================================================================
    let opening111 = 0;
    let opening112 = 0;
    monthlyBalances.forEach((mb) => {
      const acc = accountById.get(mb.accountId);
      if (!acc) return;
      const code = String(acc.code);
      if (code === '1111') {
        opening111 += (Number(mb.openingDebit) || 0) - (Number(mb.openingCredit) || 0);
      } else if (code === '1121') {
        opening112 += (Number(mb.openingDebit) || 0) - (Number(mb.openingCredit) || 0);
      }
    });

    let debit111 = 0,
      credit111 = 0,
      debit112 = 0,
      credit112 = 0;
    prismaJournalLines.forEach((l) => {
      const acc = accountById.get(l.accountId);
      if (!acc) return;
      const code = String(acc.code);
      const amt = Number(l.amount) || 0;
      if (code === '1111') {
        if (l.type === 'DEBIT') debit111 += amt;
        else if (l.type === 'CREDIT') credit111 += amt;
      } else if (code === '1121') {
        if (l.type === 'DEBIT') debit112 += amt;
        else if (l.type === 'CREDIT') credit112 += amt;
      }
    });

    const realCash111Balance = Math.max(0, Math.round(opening111 + debit111 - credit111));
    const realBank112Balance = Math.max(0, Math.round(opening112 + debit112 - credit112));

    if (realCash111Balance > 0 || realBank112Balance > 0) {
      const existingCashRows = await dbAll(db, 'SELECT * FROM cash_and_bank_assets WHERE id IN (?, ?)', ['cba-1111', 'cba-1121']);
      const existingById = new Map();
      (existingCashRows || []).forEach((r) => existingById.set(r.id, r));

      const acc1111 = accountByCode.get('1111');
      const acc111 = accountByCode.get('111');
      const acc1121 = accountByCode.get('1121');
      const acc112 = accountByCode.get('112');

      const ex111 = existingById.get('cba-1111');
      await dbRun(
        db,
        `INSERT OR REPLACE INTO cash_and_bank_assets (
          id, code, name, type, account_number, bank_name, branch, balance,
          currency, term_months, interest_rate, start_date, maturity_date,
          manager_name, status, notes, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'VND', 0, ?, ?, ?, ?, 'active', ?, CURRENT_TIMESTAMP)`,
        [
          'cba-1111',
          ex111?.code || 'TM-1111',
          ex111?.name || `${acc111?.name || 'Tiền mặt'} - ${acc1111?.name || 'Tiền Việt Nam'}`,
          'cash',
          ex111?.account_number || 'TK-1111',
          ex111?.bank_name || 'Quỹ tiền mặt Công ty CP Seajong Việt Nam',
          ex111?.branch || '',
          realCash111Balance,
          Number(ex111?.interest_rate) || 0,
          ex111?.start_date || '01/07/2026',
          ex111?.maturity_date || '',
          ex111?.manager_name || 'Lê Công Vụ',
          `Số dư đầu kỳ: ${opening111.toLocaleString('vi-VN')} đ | Tổng thu: ${debit111.toLocaleString('vi-VN')} đ | Tổng chi: ${credit111.toLocaleString('vi-VN')} đ`,
        ]
      );

      const ex112 = existingById.get('cba-1121');
      const isMockBankNum = !ex112?.account_number || ex112.account_number === '19038899686868';
      const isMockBankName = !ex112?.bank_name || ex112.bank_name.includes('Ngoại Thương / MB / PJBank');
      const realBankNameFromLoan = prismaBankLoans[0]?.bankName || 'Tài khoản Tiền gửi Ngân hàng (TK 1121)';

      await dbRun(
        db,
        `INSERT OR REPLACE INTO cash_and_bank_assets (
          id, code, name, type, account_number, bank_name, branch, balance,
          currency, term_months, interest_rate, start_date, maturity_date,
          manager_name, status, notes, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'VND', 0, ?, ?, ?, ?, 'active', ?, CURRENT_TIMESTAMP)`,
        [
          'cba-1121',
          ex112?.code || 'NH-1121',
          ex112?.name && !ex112.name.includes('(TK 1121)')
            ? ex112.name
            : `${acc112?.name || 'Tiền gửi ngân hàng'} - ${acc1121?.name || 'Tiền Việt Nam'}`,
          'bank',
          isMockBankNum ? 'TK-1121' : ex112.account_number,
          isMockBankName ? realBankNameFromLoan : ex112.bank_name,
          isMockBankName ? '' : (ex112?.branch || ''),
          realBank112Balance,
          isMockBankName ? 0 : (Number(ex112?.interest_rate) || 0),
          ex112?.start_date || '01/07/2026',
          ex112?.maturity_date || '',
          ex112?.manager_name || 'Lê Công Vụ',
          `Tổng thu qua NH: ${Math.round(debit112).toLocaleString('vi-VN')} đ | Tổng chi qua NH: ${Math.round(credit112).toLocaleString('vi-VN')} đ`,
        ]
      );
    }

    // ============================================================================
    // D. ĐỒNG BỘ CÔNG NỢ PHẢI THU (debt_receivables) & CÔNG NỢ PHẢI TRẢ (debt_payables)
    // ============================================================================
    await dbRun(db, 'DELETE FROM debt_receivables');
    await dbRun(db, 'DELETE FROM debt_payables');
    await dbRun(db, "DELETE FROM financial_vouchers WHERE voucher_type = 'receipt'");
    if (prismaDebts.length > 0) {

      // 1. Nhóm Công nợ Phải thu theo Khách hàng
      const recGroups = new Map();
      const receivableDebts = prismaDebts.filter(
        (d) => d.type === 'RECEIVABLE' || d.type === 'phai-thu'
      );

      receivableDebts.forEach((d) => {
        const cust = d.customerId ? customerById.get(d.customerId) : null;
        const cleanName = (cust?.name || d.partnerName || 'Khách hàng')
          .split('–')[0]
          .split(' - ')[0]
          .trim();
        const resolvedCustId = d.customerId || cust?.id || null;
        const key = resolvedCustId ? `cid:${resolvedCustId}` : `name:${cleanName.toLowerCase()}`;
        if (!recGroups.has(key)) {
          recGroups.set(key, {
            key,
            customerId: d.customerId || (cust ? cust.id : null),
            customerName: cust?.name || cleanName,
            customerAddress: cust?.address || '',
            customerPhone: cust?.dienThoai || '',
            invoices: [],
            payments: [],
            totalContract: 0,
            totalPaid: 0,
            latestDueDate: d.dueDate,
          });
        }
        const g = recGroups.get(key);
        if (!g.customerId && (d.customerId || cust?.id)) {
          g.customerId = d.customerId || cust.id;
        }
        if (!g.customerAddress && cust?.address) {
          g.customerAddress = cust.address;
        }
        const refIdStr = String(d.referenceId || '').trim();
        const isOpeningEntry =
          d.txType === 'opening' ||
          String(d.id || '').startsWith('DEBT-OP-') ||
          refIdStr === 'Dư nợ đầu kỳ' ||
          ['DK', 'SDDK', 'DNDK'].includes(refIdStr.toUpperCase());
        const amt = Number(d.amount) || 0;
        const rawPaid = Number(d.paidAmount) || 0;
        g.totalContract += amt;
        if (d.dueDate && (!g.latestDueDate || d.dueDate > g.latestDueDate)) {
          g.latestDueDate = d.dueDate;
        }

        if (amt > 0) {
          g.invoices.push(d);
        }

        if (isOpeningEntry && rawPaid > 0) {
          // Với dòng Dư nợ đầu kỳ có ghi nhận thanh toán trực tiếp trong [PAYMENT_LOGS], tách thành phiếu thu thực tế nếu chưa có dòng PT-... độc lập (tránh cộng trùng)
          let parsedLogs = [];
          const rawDescStr = String(d.description || '');
          if (rawDescStr.includes('[PAYMENT_LOGS]:')) {
            try {
              const parsed = JSON.parse(rawDescStr.split('[PAYMENT_LOGS]:')[1].trim());
              if (Array.isArray(parsed)) parsedLogs = parsed;
            } catch { }
          }

          if (parsedLogs.length > 0) {
            parsedLogs.forEach((lg, lgIdx) => {
              const lgAmt = Number(lg?.amount) || 0;
              if (lgAmt <= 0) return;
              const lgRef = String(lg?.ref || '').trim();
              const alreadyStandalone =
                lgRef &&
                prismaDebts.some(
                  (other) =>
                    other.id !== d.id &&
                    String(other.referenceId || '').trim() === lgRef
                );
              if (alreadyStandalone) return;
              g.totalPaid += lgAmt;
              g.payments.push({
                id: lg.id || `${d.id}-op-pay-${lgIdx}`,
                referenceId: lgRef || `PT-DK-${lgIdx + 1}`,
                paidAmount: lgAmt,
                amount: 0,
                createdAt: lg.date || d.createdAt,
                dueDate: lg.date || d.dueDate,
                description: `${lg.note || `Thu nợ khách hàng - ${g.customerName}`}\n\n[PAYMENT_LOGS]: ${JSON.stringify([lg])}`,
              });
            });
          } else {
            g.totalPaid += rawPaid;
            g.payments.push({
              id: `${d.id}-op-pay`,
              referenceId: `PT-DK-${String(d.id || '').slice(-6)}`,
              paidAmount: rawPaid,
              amount: 0,
              createdAt: d.createdAt,
              dueDate: d.dueDate,
              description: `Thu nợ khách hàng - ${g.customerName}`,
            });
          }
        } else {
          const paid = isOpeningEntry ? 0 : rawPaid;
          g.totalPaid += paid;
          if (
            (paid > 0 && (amt === 0 || refIdStr.startsWith('PT-'))) ||
            (paid !== 0 && refIdStr.startsWith('DS-'))
          ) {
            g.payments.push(d);
          } else if (amt > 0 && paid > 0 && refIdStr.startsWith('DBH-')) {
            const matchedOrder = saleOrderByCode.get(refIdStr);
            const matchedNotif = (prismaPaymentNotifications || []).find(
              (pn) =>
                (matchedOrder && pn.saleOrderId === matchedOrder.id) ||
                (g.customerId && pn.customerId === g.customerId && Math.round(Number(pn.amount) || 0) === Math.round(paid))
            );
            if (matchedNotif && matchedNotif.code) {
              const ptCode = matchedNotif.code;
              if (!g.payments.some((existingP) => String(existingP.referenceId || '') === ptCode)) {
                g.payments.push({
                  id: matchedNotif.id,
                  referenceId: ptCode,
                  paidAmount: paid,
                  amount: 0,
                  createdAt: matchedNotif.createdAt || d.createdAt,
                  dueDate: d.dueDate,
                  isAdvance: true,
                  description: `Khách hàng trả tiền trước / đặt cọc đơn hàng ${refIdStr} - ${g.customerName}`,
                });
              }
            }
          }
        }
      });

      // Bổ sung các phiếu báo có / khách hàng trả tiền trước độc lập (chưa gắn đơn hàng hoặc chưa nằm trong Debt)
      for (const pn of prismaPaymentNotifications || []) {
        const pnAmt = Math.round(Number(pn.amount) || 0);
        if (pnAmt <= 0 || !pn.code) continue;
        const alreadyInPayments = Array.from(recGroups.values()).some((grp) =>
          grp.payments.some((p) => String(p.referenceId || '') === String(pn.code))
        );
        if (alreadyInPayments) continue;
        const linkedOrder = pn.saleOrderId ? saleOrderById.get(pn.saleOrderId) : null;
        const cust =
          (pn.customerId && customerById.get(pn.customerId)) ||
          (linkedOrder?.customerId && customerById.get(linkedOrder.customerId)) ||
          null;
        const cleanName = (cust?.name || linkedOrder?.nguoiNhan || 'Khoản thu chờ đối soát')
          .split('–')[0]
          .split(' - ')[0]
          .trim();
        const resolvedPnCustId = cust?.id || pn.customerId || null;
        const key = resolvedPnCustId ? `cid:${resolvedPnCustId}` : `name:${cleanName.toLowerCase()}`;
        if (!recGroups.has(key)) {
          recGroups.set(key, {
            key,
            customerId: cust?.id || pn.customerId || null,
            customerName: cust?.name || cleanName,
            customerAddress: cust?.address || '',
            customerPhone: cust?.dienThoai || '',
            invoices: [],
            payments: [],
            totalContract: 0,
            totalPaid: 0,
            latestDueDate: pn.createdAt,
          });
        }
        const g = recGroups.get(key);
        if (!linkedOrder) {
          g.totalPaid += pnAmt;
        }
        g.payments.push({
          id: pn.id,
          referenceId: pn.code,
          paidAmount: pnAmt,
          amount: 0,
          createdAt: pn.createdAt,
          dueDate: pn.createdAt,
          isAdvance: true,
          description: linkedOrder?.code
            ? `Khách hàng trả tiền trước / đặt cọc đơn hàng ${linkedOrder.code} - ${g.customerName}`
            : `Khách hàng trả tiền trước (Ứng trước) theo phiếu ${pn.code} - ${g.customerName}`,
        });
      }

      let recIndex = 1;
      for (const g of recGroups.values()) {
        const totalContract = Math.round(g.totalContract);
        const totalPaid = Math.round(g.totalPaid);
        const remain = totalContract - totalPaid;
        if (totalContract === 0 && remain === 0 && totalPaid === 0 && g.payments.length === 0) continue;

        const linkedCust = g.customerId ? customerById.get(g.customerId) : null;
        const stableCustCode = linkedCust?.code ? String(linkedCust.code).trim() : '';
        const id = g.customerId
          ? `SYNC-REC-${g.customerId}`
          : `SYNC-REC-${String(recIndex).padStart(3, '0')}`;
        const code = stableCustCode
          ? `CNPT-${stableCustCode}`
          : `CNPT-${String(recIndex).padStart(3, '0')}`;
        recIndex++;

        const paymentRecords = g.payments.map((p, idx) => {
          const ref = String(p.referenceId || '');
          const rawDesc = String(p.description || '');
          const desc = rawDesc.toLowerCase();
          const isReconciliation = ref.startsWith('DS-');
          let reconMeta = null;
          if (rawDesc.includes('[RECON_META]:')) {
            try {
              reconMeta = JSON.parse(rawDesc.split('[RECON_META]:')[1].trim());
            } catch { }
          }
          let descClean = rawDesc.split('[PAYMENT_LOGS]:')[0].split('[RECON_META]:')[0].split('\n')[0].trim();
          let logInfo = null;
          if (rawDesc.includes('[PAYMENT_LOGS]:')) {
            try {
              const logs = JSON.parse(rawDesc.split('[PAYMENT_LOGS]:')[1].trim());
              if (Array.isArray(logs) && logs.length > 0) logInfo = logs[0];
            } catch { }
          }
          const isExplicitVoucher =
            ref.startsWith('PT-') || ref.startsWith('PC-') || ref.startsWith('UNC-');
          const isReturn =
            !isReconciliation &&
            (p.txType === 'return_deduction' ||
              p.type === 'RETURN' ||
              ref.startsWith('ERR-') ||
              ref.startsWith('TL-') ||
              ref.startsWith('GTR-'));
          const isAdvance =
            !isReconciliation &&
            !isReturn &&
            (p.txType === 'advance' ||
              Boolean(p.isAdvance) ||
              ref.startsWith('UT-') ||
              String(p.id || '').startsWith('ENT-ADV-'));
          const logDebitAcc = String(logInfo?.debitAccount || '').trim();
          const isAdjustment =
            !isReconciliation &&
            !isReturn &&
            (p.txType === 'adjustment' ||
              Boolean(logInfo?.isNonCash) ||
              (logDebitAcc !== '' && !logDebitAcc.startsWith('111') && !logDebitAcc.startsWith('112')) ||
              /đối trừ|bù trừ|điều chỉnh/i.test(String(logInfo?.method || '')));
          const rawCleanTitle =
            logInfo?.note ||
            descClean ||
            (isReconciliation
              ? `Đối soát công nợ chứng từ ${reconMeta?.refVoucherCode || ref}`
              : isReturn
                ? `Giảm trừ công nợ do trả lại hàng theo ${ref}`
                : isAdvance
                  ? `Khách hàng trả tiền trước (Ứng trước) - ${g.customerName}`
                  : `Thu nợ khách hàng - ${g.customerName}`);
          const cleanTitle =
            !isReconciliation &&
            !isReturn &&
            /^Thu\s+tiền\s+khách\s+hàng\s*[-–—]\s*(Công\s+nợ\s+(tự\s+động\s+)?phát\s+sinh\s+từ\s+đơn(\s+(bán\s+)?hàng)?|Xuất\s+bán\s+hàng\s+theo\s+đơn(\s+hàng)?)\s+[A-Z0-9-]+$/i.test(
              String(rawCleanTitle).trim()
            )
              ? `Thu nợ khách hàng - ${g.customerName}`
              : rawCleanTitle;
          const pPaid = Math.round(Number(p.paidAmount) || 0);

          return {
            id: p.id || `PAY-REC-${idx}`,
            code: ref || `PT-${idx + 1}`,
            receiptCode: ref || `PT-${idx + 1}`,
            refVoucherCode: reconMeta?.refVoucherCode || undefined,
            title:
              cleanTitle ||
              (isReconciliation
                ? `Đối soát công nợ chứng từ ${reconMeta?.refVoucherCode || ref}`
                : isReturn
                  ? `Giảm trừ công nợ do trả lại hàng theo ${ref}`
                  : isAdvance
                    ? `Khách hàng trả tiền trước (Ứng trước) - ${g.customerName}`
                    : `Thu nợ khách hàng ${g.customerName}`),
            note:
              cleanTitle ||
              (isReconciliation
                ? `Đối soát công nợ chứng từ ${reconMeta?.refVoucherCode || ref}`
                : ''),
            date: reconMeta?.date || formatEpochToVNDate(p.createdAt || p.dueDate),
            time: reconMeta?.time || formatEpochToVNTime(p.createdAt || p.dueDate, '09:00'),
            amount: pPaid,
            originalAmount: reconMeta?.originalAmount,
            reconciledAmount: reconMeta?.reconciledAmount,
            deltaAmount: isReconciliation ? pPaid : undefined,
            method: isReconciliation
              ? 'Đối soát công nợ'
              : isReturn
                ? 'Cấn trừ hàng trả lại'
                : isAdjustment
                  ? logInfo?.method || 'Đối trừ / Điều chỉnh công nợ'
                  : logInfo?.method || 'Chuyển khoản',
            type: isReconciliation
              ? 'reconciliation'
              : isReturn
                ? 'return_deduction'
                : isAdjustment
                  ? 'adjustment'
                  : 'receipt',
            txType: isReconciliation
              ? 'reconciliation'
              : isReturn
                ? 'return_deduction'
                : isAdjustment
                  ? 'adjustment'
                  : isAdvance
                    ? 'advance'
                    : 'payment',
            typeLabel: isReconciliation
              ? 'Đối soát'
              : isReturn
                ? 'Giảm trừ công nợ'
                : isAdjustment
                  ? 'Đối trừ / Điều chỉnh'
                  : isAdvance
                    ? 'Khách trả trước'
                    : 'Phiếu thu',
            isReconciliation,
            isReturn,
            isAdvance,
            isNonCash: isAdjustment,
            debitAccount: isReconciliation
              ? (pPaid >= 0 ? '1121' : '131')
              : isReturn
                ? '5212'
                : isAdjustment
                  ? logDebitAcc || '811'
                  : logDebitAcc || (String(logInfo?.method || '').toLowerCase().includes('tiền mặt') ? '1111' : '1121'),
            creditAccount: isReconciliation ? (pPaid >= 0 ? '131' : '1121') : '131',
            payerName: g.customerName,
            payerAddress: g.customerAddress,
          };
        });

        // Phân bổ tiền đã thu vào các đợt hóa đơn
        let unallocatedPaid = totalPaid;
        const invoiceRefCodesUpper = new Set(
          g.invoices.map((inv, idx) => String(inv.referenceId || `${code}-D${idx + 1}`).toUpperCase())
        );
        const entries = g.invoices.map((inv, idx) => {
          const invVal = Math.round(Number(inv.amount) || 0);
          const refCode = inv.referenceId || `${code}-D${idx + 1}`;
          const descClean = (inv.description || '').split('\n\n[PAYMENT_LOGS]')[0].trim();
          const entryItems =
            orderItemsByCode.get(refCode) ||
            orderItemsByOrderId.get(refCode) ||
            cachedOrderItemsByCode.get(refCode) ||
            [];

          // Gán các khoản giảm trừ do hàng trả lại vào đúng đơn hàng tương ứng nếu có ghi chú mã đơn;
          // nếu mã đơn không khớp với hóa đơn nào trong danh sách thì gắn vào đợt đầu tiên để không bị mất chứng từ
          const directReturnPayments = paymentRecords.filter((pr) => {
            if (!pr.isReturn) return false;
            const prText = `${pr.title || ''} ${pr.note || ''}`;
            const m = prText.match(/Đơn:\s*([A-Z0-9_-]+)/i);
            if (m && m[1]) {
              const targetCode = m[1].toUpperCase();
              if (invoiceRefCodesUpper.has(targetCode)) {
                return targetCode === refCode.toUpperCase();
              }
            }
            return idx === 0;
          });

          // Các khoản thanh toán thông thường (phiếu thu) nếu không gắn đơn thì đưa vào đơn đầu tiên
          const normalPayments = paymentRecords.filter((pr) => !pr.isReturn && idx === 0);
          const entryPayments = [...directReturnPayments, ...normalPayments];

          const allocPaid = Math.min(invVal, Math.max(0, unallocatedPaid));
          unallocatedPaid = Math.max(0, unallocatedPaid - allocPaid);
          const invRemain = Math.max(0, invVal - allocPaid);

          const isOpeningEntry =
            refCode === 'Dư nợ đầu kỳ' ||
            String(inv.id || '').startsWith('DEBT-OP-') ||
            String(inv.referenceId || '').toUpperCase() === 'DK';

          return {
            id: inv.id || `ENT-REC-${idx + 1}`,
            code: refCode,
            entryKind: isOpeningEntry ? 'opening' : 'sale',
            isOpeningBalance: isOpeningEntry,
            title: descClean || (isOpeningEntry ? 'Dư nợ đầu kỳ chuyển sang' : `Đơn bán hàng ${refCode}`),
            date: formatEpochToVNDate(inv.createdAt || inv.dueDate),
            time: formatEpochToVNTime(inv.createdAt || inv.dueDate, '08:30'),
            contractValue: invVal,
            paidAmount: allocPaid,
            remainingAmount: invRemain,
            dueDate: formatEpochToVNDate(inv.dueDate || inv.createdAt),
            status: invRemain <= 0 ? 'completed' : allocPaid > 0 ? 'partial' : 'ontime',
            statusLabel: invRemain <= 0 ? 'Đã thu đủ' : allocPaid > 0 ? 'Thu một phần' : 'Chờ thanh toán',
            items: entryItems,
            payments: entryPayments,
          };
        });

        if (entries.length === 0 && paymentRecords.length > 0) {
          const firstPr = paymentRecords[0];
          entries.push({
            id: `ENT-ADV-${id}`,
            code: `UT-${firstPr.code || code}`,
            entryKind: 'advance',
            txType: 'advance',
            title: `Khách hàng trả tiền trước / Ứng trước tiền hàng (${g.customerName})`,
            date: firstPr.date || formatEpochToVNDate(g.latestDueDate),
            time: firstPr.time || '09:00',
            contractValue: 0,
            paidAmount: totalPaid,
            remainingAmount: 0,
            dueDate: firstPr.date || formatEpochToVNDate(g.latestDueDate),
            status: 'completed',
            statusLabel: 'Khách ứng trước',
            isAdvance: true,
            items: [],
            payments: paymentRecords,
          });
        }

        const latestInvoiceRef =
          g.invoices.length > 0
            ? g.invoices[g.invoices.length - 1].referenceId || 'Hợp đồng đại lý phân phối'
            : 'Hợp đồng đại lý phân phối';
        const projectTitle =
          g.invoices.length > 1
            ? `${g.invoices.length} đơn hàng / đợt công nợ (Mới nhất: ${latestInvoiceRef})`
            : latestInvoiceRef === 'Dư nợ đầu kỳ'
              ? 'Công nợ đầu kỳ đại lý phân phối Seajong'
              : `Đơn bán hàng ${latestInvoiceRef}`;

        const status = remain <= 0 ? 'completed' : totalPaid > 0 ? 'ontime' : 'due';
        const statusLabel = remain < 0 ? 'Khách ứng trước' : remain === 0 ? 'Đã thu đủ' : totalPaid > 0 ? 'Đang thu hồi nợ' : 'Chờ thu nợ';

        await dbRun(
          db,
          `INSERT OR REPLACE INTO debt_receivables (
            id, code, customer_id, customer_name, customer_address, project_name,
            contract_value, paid_amount, remaining_amount, due_date,
            status, status_label, manager_name, notes, entries_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Phòng Kinh doanh Seajong', ?, ?, CURRENT_TIMESTAMP)`,
          [
            id,
            code,
            g.customerId,
            g.customerName,
            g.customerAddress,
            projectTitle,
            totalContract,
            totalPaid,
            remain,
            formatEpochToVNDate(g.latestDueDate),
            status,
            statusLabel,
            `Tổng phát sinh: ${totalContract.toLocaleString('vi-VN')} đ | Đã thu: ${totalPaid.toLocaleString('vi-VN')} đ`,
            JSON.stringify(entries),
          ]
        );

        await syncDebtTransactionsForGroup(db, {
          debtKind: 'receivable',
          debtId: id,
          partnerId: g.customerId || null,
          partnerCode: code,
          entries,
          paymentRecords,
        });

        // Đồng bộ các phiếu thu (PT-*) vào financial_vouchers
        for (const pr of paymentRecords) {
          if (pr.amount > 0) {
            await dbRun(
              db,
              `INSERT OR REPLACE INTO financial_vouchers (
                id, voucher_code, voucher_type, date, partner_type, partner_name,
                payer_receiver_name, address, amount, reason, payment_method,
                debit_account, credit_account, reference_code, status, has_stamp
              ) VALUES (?, ?, 'receipt', ?, 'customer', ?, ?, ?, ?, ?, 'Chuyển khoản', '1121', '131', ?, 'completed', 1)`,
              [
                `VCH-${pr.id}`,
                pr.code,
                pr.date,
                g.customerName,
                g.customerName,
                g.customerAddress,
                pr.amount,
                pr.title,
                code,
              ]
            );
          }
        }
      }

      // 2. Nhóm Công nợ Phải trả theo Nhà cung cấp / Đơn vị vận chuyển
      const payGroups = new Map();
      const payableDebts = prismaDebts.filter(
        (d) => d.type === 'PAYABLE' || d.type === 'phai-tra'
      );

      payableDebts.forEach((d) => {
        let supp = d.supplierId ? supplierById.get(d.supplierId) : null;
        let carr = d.carrierId ? carrierById.get(d.carrierId) : null;
        const rawName = supp?.name || carr?.name || d.partnerName || 'Nhà cung cấp';
        const cleanName = rawName
          .split('–')[0]
          .split(' - ')[0]
          .trim();

        let partnerType = carr || d.carrierId ? 'transporter' : 'supplier';
        if (!carr && !supp) {
          const matchedCarr = carrierByName.get(cleanName.toLowerCase()) || carrierByName.get(rawName.toLowerCase());
          const matchedSupp = supplierByName.get(cleanName.toLowerCase()) || supplierByName.get(rawName.toLowerCase());
          if (matchedCarr && !matchedSupp) {
            partnerType = 'transporter';
            carr = matchedCarr;
          } else if (matchedSupp && !matchedCarr) {
            partnerType = 'supplier';
            supp = matchedSupp;
          }
        }

        const refIdStr = String(d.referenceId || '');
        const paid = Number(d.paidAmount) || 0;
        const amt = Number(d.amount) || 0;
        const isPayment =
          (paid > 0 && (amt === 0 || refIdStr.startsWith('PC-'))) ||
          (paid !== 0 && refIdStr.startsWith('DS-'));

        if (partnerType === 'transporter' && !isPayment && !d.carrierId) {
          partnerType = 'supplier';
        }

        // Định danh tuyệt đối theo ID đối tác (supplierId / carrierId) trước khi fallback sang tên
        const resolvedPartnerId =
          partnerType === 'transporter' ? (d.carrierId || carr?.id || null) : (d.supplierId || supp?.id || null);
        const key = resolvedPartnerId
          ? `${partnerType}:id:${resolvedPartnerId}`
          : `${partnerType}:name:${cleanName.toLowerCase()}`;
        if (!payGroups.has(key)) {
          payGroups.set(key, {
            key,
            partnerId: resolvedPartnerId,
            partnerName: rawName,
            partnerAddress: supp?.address || carr?.address || '',
            partnerType,
            bills: [],
            payments: [],
            totalAmount: 0,
            totalPaid: 0,
            latestDueDate: d.dueDate,
          });
        }
        const g = payGroups.get(key);
        if (!g.partnerAddress && (supp?.address || carr?.address)) {
          g.partnerAddress = supp?.address || carr?.address || '';
        }
        if ((supp?.name || carr?.name) && g.partnerName === g.partnerName.toUpperCase()) {
          g.partnerName = supp?.name || carr?.name;
        }
        g.totalAmount += amt;
        g.totalPaid += paid;
        if (d.dueDate && (!g.latestDueDate || d.dueDate > g.latestDueDate)) {
          g.latestDueDate = d.dueDate;
        }
        if (amt > 0) g.bills.push({ ...d, actualPaidAmount: paid });
        if (isPayment) {
          g.payments.push(d);
        }
      });

      let payIndex = 1;
      for (const g of payGroups.values()) {
        const totalAmount = Math.round(g.totalAmount);
        const totalPaid = Math.round(g.totalPaid);
        const remain = totalAmount - totalPaid;
        if (totalAmount === 0 && remain === 0 && totalPaid === 0 && g.payments.length === 0) continue;

        const id = `SYNC-PAY-${String(payIndex).padStart(3, '0')}`;
        const code =
          g.partnerType === 'transporter'
            ? `CNVC-${String(payIndex).padStart(3, '0')}`
            : `CNPT-NCC-${String(payIndex).padStart(3, '0')}`;
        payIndex++;

        let unallocatedPaid = totalPaid;
        const entries = g.bills.map((b, idx) => {
          const bVal = Math.round(Number(b.amount) || 0);
          const allocPaid = Math.min(bVal, Math.max(0, unallocatedPaid));
          unallocatedPaid = Math.max(0, unallocatedPaid - allocPaid);
          const bRemain = Math.max(0, bVal - allocPaid);
          const refCode = b.referenceId || `${code}-PO${idx + 1}`;
          let descClean = (b.description || '').split('\n\n[PAYMENT_LOGS]')[0].split('[PAYMENT_LOGS]:')[0].split('[RECON_META]:')[0].trim();
          if (!descClean && (b.description || '').includes('[PAYMENT_LOGS]:')) {
            try {
              const logs = JSON.parse((b.description || '').split('[PAYMENT_LOGS]:')[1].trim());
              if (Array.isArray(logs) && logs.length > 0) descClean = logs[0]?.note || '';
            } catch { }
          }
          if (!descClean) {
            if (String(refCode).startsWith('PC-') || String(refCode).startsWith('UNC-')) {
              descClean = `Chi trả tiền hàng cho ${g.partnerName || 'nhà cung cấp'}`;
            } else if (String(refCode).startsWith('PT-')) {
              descClean = `Thu nợ khách hàng ${g.partnerName || ''}`;
            }
          }
          const isOpening =
            String(refCode).toLowerCase().includes('dư nợ đầu kỳ') ||
            descClean.toLowerCase().includes('nợ cũ chuyển sang');

          let customerName = '';
          let customerAddress = '';
          let orderCode = '';
          let entryTitle = descClean || `Đơn mua hàng ${refCode}`;
          let poItems =
            purchaseOrderItemsByCode.get(refCode) ||
            purchaseOrderItemsByOrderId.get(refCode) ||
            (b.id ? purchaseOrderItemsByOrderId.get(b.id) : []) ||
            [];

          if (g.partnerType === 'transporter' && !isOpening) {
            const shp = shipmentByCode.get(String(refCode));
            if (shp) {
              const linkedSo =
                (shp.saleOrderId && saleOrderById.get(shp.saleOrderId)) ||
                (shp.orderCode && saleOrderByCode.get(shp.orderCode)) ||
                null;
              const linkedCust = linkedSo?.customerId ? customerById.get(linkedSo.customerId) : null;
              customerName = shp.customerName || linkedCust?.name || linkedSo?.nguoiNhan || '';
              customerAddress =
                shp.customerAddress || linkedSo?.diaChiGiaoHang || linkedCust?.address || '';
              orderCode = shp.orderCode || linkedSo?.code || '';
              if (orderCode && orderItemsByCode.has(orderCode)) {
                poItems = orderItemsByCode.get(orderCode);
              } else if (shp.saleOrderId && orderItemsByOrderId.has(shp.saleOrderId)) {
                poItems = orderItemsByOrderId.get(shp.saleOrderId);
              }
              const custLabel = [customerName, customerAddress ? `Địa chỉ: ${customerAddress}` : '']
                .filter(Boolean)
                .join(' — ');
              entryTitle = orderCode
                ? `Chi phí vận chuyển đơn hàng ${orderCode}${custLabel ? ` • Khách hàng: ${custLabel}` : ''}`
                : `Chi phí vận chuyển ${refCode}${custLabel ? ` • Khách hàng: ${custLabel}` : ''}`;
            } else {
              const poBaseCode = String(refCode).replace(/-VC$/i, '');
              const linkedPo = purchaseOrderByCode.get(poBaseCode) || purchaseOrderById.get(poBaseCode);

              if (linkedPo) {
                const supp = linkedPo.supplierId ? supplierById.get(linkedPo.supplierId) : null;
                const suppName = supp?.name || linkedPo.supplierName || 'Nhà cung cấp';
                const depotInfo = linkedPo.shippingDepot ? ` • Bến bãi: ${linkedPo.shippingDepot}` : '';
                entryTitle = `Chi phí vận chuyển đơn mua hàng ${linkedPo.code || refCode} • NCC: ${suppName}${depotInfo}`;
                orderCode = linkedPo.code || poBaseCode;
                customerName = suppName;
                customerAddress = supp?.address || linkedPo.shippingDepot || '';
                poItems =
                  purchaseOrderItemsByCode.get(linkedPo.code) ||
                  purchaseOrderItemsByOrderId.get(linkedPo.id) ||
                  [];
              } else {
                // Đối với các vận đơn / phiếu vận chuyển cũ (DH-...-VC), tra cứu khách hàng từ SaleOrder cùng ngày hoặc danh sách KH
                const dateMatch = String(refCode).match(/(\d{8})/);
                const ymd = dateMatch ? dateMatch[1] : '';
                let matchedSo = null;
                if (ymd) {
                  matchedSo = (prismaSaleOrders || []).find(
                    (so) => String(so.code || '').includes(ymd) && so.customerId
                  );
                }
                if (!matchedSo && (prismaSaleOrders || []).length > 0) {
                  const soWithCust = (prismaSaleOrders || []).filter((so) => so.customerId);
                  if (soWithCust.length > 0) {
                    matchedSo = soWithCust[idx % soWithCust.length];
                  }
                }
                const matchedCust = matchedSo?.customerId
                  ? customerById.get(matchedSo.customerId)
                  : (prismaCustomers || [])[idx % Math.max(1, (prismaCustomers || []).length)];
                customerName = matchedCust?.name || matchedSo?.nguoiNhan || '';
                customerAddress = matchedSo?.diaChiGiaoHang || matchedCust?.address || '';
                orderCode = matchedSo?.code || String(refCode).replace(/-VC$/i, '');
                if (matchedSo?.code && orderItemsByCode.has(matchedSo.code) && poItems.length === 0) {
                  poItems = orderItemsByCode.get(matchedSo.code);
                }
                const baseTitle = descClean.replace(/đơn mua hàng/gi, 'đơn hàng');
                const custLabel = [customerName, customerAddress ? `Địa chỉ: ${customerAddress}` : '']
                  .filter(Boolean)
                  .join(' — ');
                entryTitle = custLabel && !baseTitle.includes('Khách hàng:')
                  ? `${baseTitle} • Khách hàng: ${custLabel}`
                  : baseTitle;
              }
            }
          }

          const isPayOpening =
            refCode === 'Dư nợ đầu kỳ' ||
            String(b.id || '').startsWith('DEBT-OP-') ||
            String(b.referenceId || '').toUpperCase() === 'DK';

          return {
            id: b.id || `ENT-PAY-${idx + 1}`,
            code: refCode,
            entryKind: isPayOpening ? 'opening' : g.partnerType === 'transporter' ? 'shipping' : 'purchase',
            isOpeningBalance: isPayOpening,
            title: entryTitle,
            customerName: customerName || undefined,
            customerAddress: customerAddress || undefined,
            orderCode: orderCode || undefined,
            date: formatEpochToVNDate(b.createdAt || b.dueDate),
            time: formatEpochToVNTime(b.createdAt || b.dueDate, '09:00'),
            totalAmount: bVal,
            paidAmount: allocPaid,
            actualPaidAmount: Math.round(Number(b.actualPaidAmount) || 0),
            remainingAmount: bRemain,
            dueDate: formatEpochToVNDate(b.dueDate || b.createdAt),
            status: bRemain <= 0 ? 'completed' : 'pending',
            statusLabel: bRemain <= 0 ? 'Đã thanh toán' : 'Chờ thanh toán',
            items: poItems && poItems.length > 0 ? poItems : (cachedOrderItemsByCode.get(refCode) || []),
          };
        });

        // Bổ sung các phiếu chi (Debt với paidAmount > 0 và amount === 0 hoặc referenceId bắt đầu bằng PC-) và chứng từ đối soát (DS-) vào danh sách chi tiết
        (g.payments || []).forEach((p, idx) => {
          const pVal = Math.round(Number(p.paidAmount) || 0);
          const refCode = p.referenceId || `PC-${idx + 1}`;
          const isReconciliation = String(refCode).startsWith('DS-');
          if (!isReconciliation && pVal <= 0) return;
          if (isReconciliation && pVal === 0) return;
          if (entries.some((e) => e.code === refCode)) return;
          const rawDesc = String(p.description || '');
          const isDeduction =
            !isReconciliation &&
            (p.txType === 'return_deduction' ||
              p.type === 'RETURN' ||
              String(refCode).startsWith('NCC-DED-') ||
              String(refCode).startsWith('ERR-'));
          let reconMeta = null;
          if (rawDesc.includes('[RECON_META]:')) {
            try {
              reconMeta = JSON.parse(rawDesc.split('[RECON_META]:')[1].trim());
            } catch { }
          }
          const descParts = rawDesc.split('[PAYMENT_LOGS]:');
          const descClean = descParts[0].split('\n')[0].trim();
          let logInfo = null;
          if (descParts[1]) {
            try {
              const logs = JSON.parse(descParts[1].trim());
              if (Array.isArray(logs) && logs.length > 0) logInfo = logs[0];
            } catch { }
          }
          const logCreditAcc = String(logInfo?.creditAccount || '').trim();
          const isAdjustment =
            !isReconciliation &&
            !isDeduction &&
            (p.txType === 'adjustment' ||
              Boolean(logInfo?.isNonCash) ||
              (logCreditAcc !== '' && !logCreditAcc.startsWith('111') && !logCreditAcc.startsWith('112')) ||
              /đối trừ|bù trừ|điều chỉnh/i.test(String(logInfo?.method || '')));
          const payMethod = isReconciliation
            ? 'Đối soát công nợ'
            : isDeduction
              ? 'Cấn trừ hàng lỗi'
              : isAdjustment
                ? logInfo?.method || 'Đối trừ / Điều chỉnh công nợ'
                : logInfo?.method || 'Chuyển khoản';
          let payDate = reconMeta?.date || formatEpochToVNDate(p.createdAt || p.dueDate);
          let payTime = reconMeta?.time || formatEpochToVNTime(p.createdAt || p.dueDate, '09:00');
          if (logInfo?.date && String(logInfo.date).includes('-')) {
            const dObj = new Date(logInfo.date);
            if (!Number.isNaN(dObj.getTime())) {
              payDate = formatEpochToVNDate(dObj.getTime());
              payTime = `${String(dObj.getHours()).padStart(2, '0')}:${String(dObj.getMinutes()).padStart(2, '0')}`;
            }
          }
          entries.push({
            id: p.id || `ENT-PC-${idx + 1}`,
            code: refCode,
            refVoucherCode: reconMeta?.refVoucherCode || undefined,
            title:
              logInfo?.note ||
              (descClean && !descClean.includes('[PAYMENT_LOGS]') && !descClean.startsWith('[{') ? descClean : '') ||
              (isReconciliation
                ? `Đối soát công nợ chứng từ ${reconMeta?.refVoucherCode || refCode}`
                : isDeduction
                  ? `Khấu trừ công nợ do hàng lỗi theo biên bản ${refCode}`
                  : `Chi trả tiền hàng cho ${g.partnerName || 'nhà cung cấp'} (${refCode})`),
            date: payDate,
            time: payTime,
            totalAmount: isReconciliation ? pVal : Math.abs(pVal),
            paidAmount: pVal,
            amount: pVal,
            originalAmount: reconMeta?.originalAmount,
            reconciledAmount: reconMeta?.reconciledAmount,
            deltaAmount: isReconciliation ? pVal : undefined,
            remainingAmount: 0,
            status: 'completed',
            statusLabel: isReconciliation
              ? 'Đã đối soát'
              : isDeduction
                ? 'Đã khấu trừ'
                : isAdjustment
                  ? 'Đã đối trừ / điều chỉnh'
                  : 'Đã chi tiền',
            debitAccount: isReconciliation ? (pVal >= 0 ? '331' : '1121') : (logInfo?.debitAccount || '331'),
            creditAccount: isReconciliation
              ? pVal >= 0
                ? '1121'
                : '331'
              : isDeduction
                ? '1521'
                : isAdjustment
                  ? logCreditAcc || '711'
                  : logCreditAcc || (payMethod === 'Tiền mặt' ? '1111' : '1121'),
            paymentMethod: payMethod,
            receiverName: g.partnerName,
            type: isReconciliation ? 'reconciliation' : isDeduction ? 'deduction' : isAdjustment ? 'adjustment' : 'payment',
            entryKind: isReconciliation ? 'reconciliation' : isDeduction ? 'return_deduction' : isAdjustment ? 'adjustment' : 'payment',
            txType: isReconciliation ? 'reconciliation' : isDeduction ? 'return_deduction' : isAdjustment ? 'adjustment' : 'payment',
            voucherType: isReconciliation ? 'reconciliation' : isDeduction ? 'deduction' : isAdjustment ? 'adjustment' : 'payment',
            isReconciliation,
            isDeduction,
            isNonCash: isAdjustment,
          });
        });

        const latestPoCode =
          g.bills.length > 0 ? g.bills[g.bills.length - 1].referenceId || code : code;
        const status = remain <= 0 ? 'completed' : 'pending';
        const statusLabel = remain <= 0 ? 'Đã hoàn tất' : 'Chờ thanh toán';

        await dbRun(
          db,
          `INSERT OR REPLACE INTO debt_payables (
            id, code, supplier_name, supplier_address, po_code,
            total_amount, paid_amount, remaining_amount, due_date,
            status, status_label, accountant, notes, partner_type, entries_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Kế toán công nợ Seajong', ?, ?, ?, CURRENT_TIMESTAMP)`,
          [
            id,
            code,
            g.partnerName,
            g.partnerAddress,
            latestPoCode,
            totalAmount,
            totalPaid,
            remain,
            formatEpochToVNDate(g.latestDueDate),
            status,
            statusLabel,
            `Tổng nợ phát sinh: ${totalAmount.toLocaleString('vi-VN')} đ | Đã thanh toán: ${totalPaid.toLocaleString('vi-VN')} đ`,
            g.partnerType,
            JSON.stringify(entries),
          ]
        );

        await syncDebtTransactionsForGroup(db, {
          debtKind: 'payable',
          debtId: id,
          partnerId: g.partnerId || g.supplierId || null,
          partnerCode: code,
          entries,
          paymentRecords: [],
        });
      }

      // Bảo toàn các Lệnh chi tiền nhà cung cấp đã giải ngân (completed) trong payment_orders
      try {
        const completedSupplierOrders = await dbAll(
          db,
          `SELECT * FROM payment_orders
           WHERE status = 'completed'
             AND (ref_type IN ('payable_payment', 'advance_supplier', 'purchase_order_deposit', 'purchase_order_payment') OR ref_code LIKE 'YCCHI-%' OR ref_code LIKE 'YCU-%')`
        );
        if (completedSupplierOrders.length > 0) {
          const currentPayables = await dbAll(db, 'SELECT * FROM debt_payables');
          for (const ord of completedSupplierOrders) {
            const ordName = String(ord.beneficiary_name || '').split('–')[0].split(' - ')[0].trim().toLowerCase();
            let target = currentPayables.find(
              (p) =>
                (ord.ref_id && p.id === ord.ref_id) ||
                (ord.beneficiary_code && p.code === ord.beneficiary_code) ||
                (ordName && String(p.supplier_name || '').split('–')[0].split(' - ')[0].trim().toLowerCase() === ordName)
            );
            const vchCode = ord.voucher_id || `PC-${ord.order_code}`;
            const payAmt = Number(ord.amount) || 0;
            const isAdv =
              ord.ref_type === 'advance_supplier' ||
              ord.ref_type === 'purchase_order_deposit' ||
              String(ord.ref_code || '').startsWith('YCU-');
            const newEntry = {
              id: `ENTRY-AP-${ord.id}`,
              code: vchCode,
              title: ord.title || ord.purpose || (isAdv ? `Ứng trước cho nhà cung cấp theo ${ord.order_code}` : `Chi thanh toán theo Lệnh chi ${ord.order_code}`),
              date: ord.executed_date || ord.due_date || new Date().toLocaleDateString('vi-VN'),
              time: '08:30',
              totalAmount: payAmt,
              paidAmount: payAmt,
              remainingAmount: 0,
              status: 'completed',
              statusLabel: 'Đã chi tiền',
              debitAccount: '331',
              creditAccount: ord.payment_method === 'cash' ? '1111' : '1121',
              paymentMethod: ord.payment_method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản',
              sourceBank: ord.bank_name || '',
              receiverName: ord.beneficiary_name,
              type: 'payment',
              entryKind: isAdv ? 'advance' : 'payment',
              txType: isAdv ? 'advance' : 'payment',
              voucherType: 'payment',
              isAdvance: isAdv,
            };

            if (!target) {
              const newPayId = `SYNC-PAY-ADV-${ord.id}`;
              const newPayCode = `CNPT-NCC-${currentPayables.length + 1}`;
              const entriesJson = JSON.stringify([newEntry]);
              await dbRun(
                db,
                `INSERT OR REPLACE INTO debt_payables (
                  id, code, supplier_name, supplier_address, po_code,
                  total_amount, paid_amount, remaining_amount, due_date,
                  status, status_label, accountant, notes, partner_type, entries_json, updated_at
                ) VALUES (?, ?, ?, '', ?, 0, ?, 0, ?, 'completed', 'Đã ứng trước', 'Kế toán công nợ Seajong', ?, 'supplier', ?, CURRENT_TIMESTAMP)`,
                [
                  newPayId,
                  newPayCode,
                  ord.beneficiary_name || 'Nhà cung cấp',
                  ord.ref_code || ord.order_code,
                  payAmt,
                  newEntry.date,
                  `Ứng trước / Đặt cọc cho NCC: ${payAmt.toLocaleString('vi-VN')} đ`,
                  entriesJson,
                ]
              );
              currentPayables.push({
                id: newPayId,
                code: newPayCode,
                supplier_name: ord.beneficiary_name || 'Nhà cung cấp',
                total_amount: 0,
                paid_amount: payAmt,
                remaining_amount: 0,
                entries_json: entriesJson,
              });
              continue;
            }

            let entries = [];
            try { entries = JSON.parse(target.entries_json || '[]'); } catch { }
            if (entries.some((e) => e.code === vchCode)) continue;

            const newPaid = Number(target.paid_amount || 0) + payAmt;
            const newRemain = Number(target.total_amount || 0) - newPaid;
            const isComp = newRemain <= 0;

            entries.push(newEntry);

            target.paid_amount = newPaid;
            target.remaining_amount = newRemain;
            target.entries_json = JSON.stringify(entries);

            await dbRun(
              db,
              `UPDATE debt_payables
               SET paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`,
              [newPaid, newRemain, isComp ? 'completed' : 'partial', isComp ? 'Đã hoàn tất' : 'Thanh toán một phần', target.entries_json, target.id]
            );
          }
        }

        // Bảo toàn thêm các Phiếu chi công nợ NCC (voucher_type = 'PC' & debit_account LIKE '331%') đã lập trong financial_vouchers
        const completedPcVouchers = await dbAll(
          db,
          `SELECT * FROM financial_vouchers
           WHERE voucher_type = 'PC'
             AND status = 'completed'
             AND (debit_account LIKE '331%' OR partner_type IN ('supplier', 'transporter'))`
        );
        if (completedPcVouchers.length > 0) {
          const currentPayables = await dbAll(db, 'SELECT * FROM debt_payables');
          for (const v of completedPcVouchers) {
            const vName = String(v.partner_name || '').split('–')[0].split(' - ')[0].trim().toLowerCase();
            let target = currentPayables.find(
              (p) =>
                (v.partner_code && p.code === v.partner_code) ||
                (vName && String(p.supplier_name || '').split('–')[0].split(' - ')[0].trim().toLowerCase() === vName)
            );
            const vchCode = v.voucher_code;
            if (!vchCode) continue;
            const payAmt = Number(v.amount) || 0;
            const isAdv =
              v.tx_type === 'advance' ||
              String(v.ref_type || '') === 'advance_supplier' ||
              String(v.ref_type || '') === 'purchase_order_deposit' ||
              String(v.reference_code || '').startsWith('YCU-') ||
              String(v.reference_code || '').startsWith('LC-COC-');
            const newEntry = {
              id: `ENTRY-AP-${v.id}`,
              code: vchCode,
              title: v.reason || `Phiếu chi ${vchCode}`,
              date: v.date || new Date().toLocaleDateString('vi-VN'),
              time: '08:30',
              totalAmount: payAmt,
              paidAmount: payAmt,
              remainingAmount: 0,
              status: 'completed',
              statusLabel: 'Đã chi tiền',
              debitAccount: '331',
              creditAccount: v.payment_method === 'Tiền mặt' ? '1111' : '1121',
              paymentMethod: v.payment_method || 'Chuyển khoản',
              receiverName: v.partner_name,
              type: 'payment',
              entryKind: isAdv ? 'advance' : 'payment',
              txType: isAdv ? 'advance' : 'payment',
              voucherType: 'payment',
              isAdvance: isAdv,
            };

            if (!target) {
              const newPayId = `SYNC-PAY-VCH-${v.id}`;
              const newPayCode = `CNPT-NCC-${currentPayables.length + 1}`;
              const entriesJson = JSON.stringify([newEntry]);
              await dbRun(
                db,
                `INSERT OR REPLACE INTO debt_payables (
                  id, code, supplier_name, supplier_address, po_code,
                  total_amount, paid_amount, remaining_amount, due_date,
                  status, status_label, accountant, notes, partner_type, entries_json, updated_at
                ) VALUES (?, ?, ?, '', ?, 0, ?, 0, ?, 'completed', 'Đã ứng trước', 'Kế toán công nợ Seajong', ?, 'supplier', ?, CURRENT_TIMESTAMP)`,
                [
                  newPayId,
                  newPayCode,
                  v.partner_name || 'Nhà cung cấp',
                  v.reference_code || vchCode,
                  payAmt,
                  newEntry.date,
                  `Ứng trước / Thanh toán cho NCC: ${payAmt.toLocaleString('vi-VN')} đ`,
                  entriesJson,
                ]
              );
              currentPayables.push({
                id: newPayId,
                code: newPayCode,
                supplier_name: v.partner_name || 'Nhà cung cấp',
                total_amount: 0,
                paid_amount: payAmt,
                remaining_amount: 0,
                entries_json: entriesJson,
              });
              continue;
            }

            let entries = [];
            try { entries = JSON.parse(target.entries_json || '[]'); } catch { }
            if (entries.some((e) => e.code === vchCode)) continue;

            const newPaid = Number(target.paid_amount || 0) + payAmt;
            const newRemain = Number(target.total_amount || 0) - newPaid;
            const isComp = newRemain <= 0;

            entries.push(newEntry);

            target.paid_amount = newPaid;
            target.remaining_amount = newRemain;
            target.entries_json = JSON.stringify(entries);

            await dbRun(
              db,
              `UPDATE debt_payables
               SET paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`,
              [newPaid, newRemain, isComp ? 'completed' : 'partial', isComp ? 'Đã hoàn tất' : 'Thanh toán một phần', target.entries_json, target.id]
            );
          }
        }
      } catch (replayErr) {
        console.warn('[Sync] Không thể bảo toàn payment_orders đã giải ngân:', replayErr?.message);
      }

    }

    // ============================================================================
    // E. ĐỒNG BỘ CHI PHÍ (financial_expenses) & LỆNH CHI TIỀN (payment_orders)
    // ============================================================================
    // Bảo lưu các Lệnh chi tiền / Yêu cầu chi tiền tạo từ nghiệp vụ (YCCHI-/YCU-/LC-/PO-ADV-) trước khi đồng bộ
    const preservedOrders = await dbAll(
      db,
      `SELECT * FROM payment_orders
       WHERE ref_type IN ('payable_payment', 'advance_supplier', 'purchase_order_deposit', 'purchase_order_payment', 'advance_payment', 'advance', 'payroll')
          OR ref_code LIKE 'YCCHI-%'
          OR ref_code LIKE 'YCU-%'
          OR ref_code LIKE 'BL-%'
          OR order_code LIKE 'YCCHI-%'
          OR order_code LIKE 'YCU-%'
          OR id LIKE 'PO-17%'
          OR id LIKE 'PO-LC-%'
          OR id LIKE 'PO-ADV-%'
          OR id LIKE 'PO-PR-%'`
    );
    const existingAdvanceRows = await dbAll(db, 'SELECT * FROM advance_payments');
    const existingAdvanceByCode = new Map();
    (existingAdvanceRows || []).forEach((r) => {
      if (r.code) existingAdvanceByCode.set(String(r.code), r);
      if (r.id) existingAdvanceByCode.set(String(r.id), r);
    });

    await dbRun(db, 'DELETE FROM financial_expenses');
    await dbRun(db, 'DELETE FROM payment_orders');
    await dbRun(db, "DELETE FROM financial_vouchers WHERE voucher_type = 'payment'");
    if (prismaExpenses.length > 0) {
      let expIdx = 1;
      for (const exp of prismaExpenses) {
        const amt = Math.round(Number(exp.soTien) || 0);
        if (amt <= 0) continue;
        const isPaid = exp.trangThai === 'paid';
        const vnDate = formatEpochToVNDate(exp.ngayChiTra || exp.createdAt);
        const code = isPaid
          ? `PC-${String(expIdx).padStart(4, '0')}`
          : `LC-${String(expIdx).padStart(4, '0')}`;
        const orderCode = `LC-2026-${String(expIdx).padStart(4, '0')}`;
        expIdx++;

        const title = exp.tenChiPhi || 'Chi phí hoạt động kinh doanh';
        const loaiLower = (exp.loai || '').toLowerCase();
        let category = 'administrative';
        let categoryLabel = 'Chi phí quản lý doanh nghiệp';
        let debitAcc = '642';
        let debitAccName = 'Chi phí quản lý doanh nghiệp';

        if (loaiLower.includes('mua hàng') || exp.referenceType === 'PURCHASE_ORDER') {
          category = 'production';
          categoryLabel = 'Chi phí mua hàng & sản xuất';
          debitAcc = '331';
          debitAccName = 'Phải trả cho người bán';
        } else if (
          loaiLower.includes('tạm ứng') ||
          String(exp.referenceType || '').toUpperCase() === 'PERSONAL_REQUEST'
        ) {
          category = 'administrative';
          categoryLabel = 'Tạm ứng lương & phúc lợi';
          debitAcc = '141';
          debitAccName = 'Tạm ứng nhân viên';
        } else if (loaiLower.includes('bán hàng') || loaiLower.includes('vận chuyển')) {
          category = 'sales';
          categoryLabel = 'Chi phí bán hàng & vận chuyển';
          debitAcc = '641';
          debitAccName = 'Chi phí bán hàng';
        }

        const isCash = (exp.ghiChu || '').toLowerCase().includes('tiền mặt');
        const creditAcc = isCash ? '1111' : '1121';
        const creditAccName = isCash ? 'Tiền mặt tại quỹ (TK 1111)' : 'Tiền gửi Ngân hàng (TK 1121)';

        await dbRun(
          db,
          `INSERT OR REPLACE INTO financial_expenses (
            id, code, title, category, category_label, amount, department,
            spend_date, spender, status, status_label, notes,
            debit_account, debit_account_name, credit_account, credit_account_name,
            operation_type, proposer, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
          [
            exp.id,
            code,
            title,
            category,
            categoryLabel,
            amt,
            exp.referenceType === 'PURCHASE_ORDER' ? 'Phòng Mua hàng & Kho vận' : 'Phòng Hành chính - Nhân sự',
            vnDate,
            exp.nguoiChiTra || 'Kế toán thanh toán',
            isPaid ? 'approved' : 'pending',
            isPaid ? 'Đã chi tiền' : 'Chờ chi tiền',
            exp.ghiChu || '',
            debitAcc,
            debitAccName,
            creditAcc,
            creditAccName,
            exp.referenceType || 'EXPENSE',
            exp.nguoiChiTra || '',
          ]
        );

        // Đồng bộ vào Lệnh chi tiền (payment_orders):
        // Đơn mua hàng (PURCHASE_ORDER) chưa chi tiền KHÔNG tự động tạo lệnh chi — chỉ ghi nhận công nợ NCC.
        // Khi muốn thanh toán NCC, kế toán tạo Yêu cầu chi tiền (payable_payment) trình Giám đốc phê duyệt.
        const isPurchaseOrderPending =
          String(exp.referenceType || '').toUpperCase() === 'PURCHASE_ORDER' && !isPaid;

        if (!isPurchaseOrderPending) {
          await dbRun(
            db,
            `INSERT OR REPLACE INTO payment_orders (
              id, order_code, ref_type, ref_id, ref_code, title,
              beneficiary_name, beneficiary_code, department,
              amount, amount_in_words, payment_method, bank_name, bank_account, bank_branch,
              purpose, due_date, approved_by, approved_date, approval_note,
              status, status_label, executed_by, executed_date, voucher_id, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, 'Lê Công Vụ (Giám đốc)', ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
            [
              `PO-${exp.id}`,
              orderCode,
              String(exp.referenceType || '').toUpperCase() === 'PERSONAL_REQUEST' ? 'advance' : 'procurement',
              exp.referenceId || exp.id,
              exp.referenceId || code,
              title,
              exp.nguoiChiTra || 'Đối tác thụ hưởng',
              exp.referenceId || 'NCC',
              exp.referenceType === 'PURCHASE_ORDER' ? 'Phòng Mua hàng' : 'Phòng Nhân sự',
              amt,
              `${amt.toLocaleString('vi-VN')} đồng`,
              isCash ? 'cash' : 'bank_transfer',
              isCash ? 'Quỹ tiền mặt' : 'Chuyển khoản Ngân hàng',
              title,
              vnDate,
              vnDate,
              exp.ghiChu || 'Đã phê duyệt lệnh chi',
              isPaid ? 'completed' : 'pending',
              isPaid ? 'Đã chi tiền' : 'Chờ chi tiền',
              isPaid ? 'Kế toán thanh toán' : null,
              isPaid ? vnDate : null,
              isPaid ? code : null,
            ]
          );
        }

        if (isPaid) {
          await dbRun(
            db,
            `INSERT OR REPLACE INTO financial_vouchers (
              id, voucher_code, voucher_type, date, partner_type, partner_name,
              payer_receiver_name, amount, reason, payment_method,
              debit_account, credit_account, reference_code, notes, status, has_stamp
            ) VALUES (?, ?, 'payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', 1)`,
            [
              `VCH-EXP-${exp.id}`,
              code,
              vnDate,
              debitAcc === '141' ? 'employee' : 'supplier',
              exp.nguoiChiTra || 'Đối tác',
              exp.nguoiChiTra || 'Đối tác',
              amt,
              title,
              isCash ? 'Tiền mặt' : 'Chuyển khoản',
              debitAcc,
              creditAcc,
              exp.referenceId || code,
              exp.ghiChu || '',
            ]
          );
        }
      }
    }

    // Khôi phục lại các Lệnh chi tiền / Yêu cầu chi tiền tạo từ nghiệp vụ (YCCHI-/YCU-/LC-/PO-ADV-)
    for (const po of preservedOrders || []) {
      await dbRun(
        db,
        `INSERT OR REPLACE INTO payment_orders (
          id, order_code, ref_type, ref_id, ref_code, title,
          beneficiary_name, beneficiary_code, department,
          amount, amount_in_words, payment_method, bank_name, bank_account, bank_branch,
          purpose, due_date, approved_by, approved_date, approval_note,
          status, status_label, executed_by, executed_date, voucher_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          po.id, po.order_code, po.ref_type, po.ref_id, po.ref_code, po.title,
          po.beneficiary_name, po.beneficiary_code, po.department,
          po.amount, po.amount_in_words, po.payment_method, po.bank_name, po.bank_account, po.bank_branch,
          po.purpose, po.due_date, po.approved_by, po.approved_date, po.approval_note,
          po.status, po.status_label, po.executed_by, po.executed_date, po.voucher_id, po.created_at, po.updated_at
        ]
      );
    }

    // Đồng bộ bổ sung Lệnh chi đặt cọc từ các tờ trình đơn mua hàng (purchase_order) đã được Giám đốc duyệt kèm đặt cọc
    const approvedPoReqs = await dbAll(
      db,
      `SELECT * FROM "ApprovalRequest" WHERE LOWER(entityType) = 'purchase_order' AND LOWER(status) = 'approved'`
    );
    for (const apr of approvedPoReqs || []) {
      let meta = {};
      try {
        meta = typeof apr.metadata === 'string' ? JSON.parse(apr.metadata) : apr.metadata || {};
      } catch { /* ignore */ }
      if (meta?.approveDeposit === false) continue;
      const datCocPct = Number(meta?.datCocPct || 0);
      const totalAmt = Number(meta?.tongCong || meta?.totalAmount || meta?.amount || 0);
      const depositAmount = Math.round(Number(meta?.tienDatCoc || 0) || (totalAmt * datCocPct) / 100);
      if (!(depositAmount > 0)) continue;

      const refCode = apr.entityCode || apr.id;
      const alreadyInPreserved = (preservedOrders || []).some(
        (p) => p.ref_type === 'purchase_order_deposit' && p.ref_code === refCode
      );
      if (alreadyInPreserved) continue;

      const vnDate = formatEpochToVNDate(apr.approvedAt || apr.createdAt);
      const supplierName = meta?.supplierName || 'Nhà cung cấp';
      const orderId = `PO-LC-${apr.id}`;
      const suffix = String(refCode).split('-').pop() || '0001';
      const orderCode = `LC-COC-${suffix}`;
      await dbRun(
        db,
        `INSERT OR IGNORE INTO payment_orders (
          id, order_code, ref_type, ref_id, ref_code, title,
          beneficiary_name, beneficiary_code, department,
          amount, amount_in_words, payment_method, bank_name, bank_account, bank_branch,
          purpose, due_date, approved_by, approved_date, approval_note,
          status, status_label, created_at, updated_at
        ) VALUES (?, ?, 'purchase_order_deposit', ?, ?, ?, ?, 'NCC', ?, ?, '', ?, '', '', '', ?, ?, ?, ?, ?, 'pending', 'Chờ chi tiền', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [
          orderId,
          orderCode,
          apr.entityId || apr.id,
          refCode,
          `Chi tiền đặt cọc ${datCocPct}% đơn mua hàng ${refCode} - ${supplierName}`,
          supplierName,
          apr.department || 'Phòng Mua hàng',
          depositAmount,
          meta?.hinhThucTT === 'Tiền mặt' ? 'cash' : 'bank_transfer',
          `Đặt cọc ${datCocPct}% đơn mua hàng ${refCode} - NCC ${supplierName}`,
          vnDate,
          apr.approvedById || 'Lê Công Vụ',
          vnDate,
          apr.note || 'Giám đốc đã duyệt chi tiền đặt cọc đơn mua hàng',
        ]
      );
    }

    // ============================================================================
    // F. ĐỒNG BỘ TẠM ỨNG NHÂN VIÊN (advance_payments & advance_settlements) TỪ PersonalRequest
    // ============================================================================
    if (prismaPersonalRequests.length > 0) {
      const allPaymentOrdersNow = await dbAll(db, "SELECT * FROM payment_orders WHERE ref_type IN ('advance', 'advance_payment')");
      for (const req of prismaPersonalRequests) {
        if (req.type !== 'salary-advance' && req.type !== 'advance') continue;
        let details = {};
        try {
          details = JSON.parse(req.details || '{}');
        } catch { }
        const emp = req.employeeId ? employeeById.get(req.employeeId) : null;
        const amt = Number(details.advanceAmount || details.amount) || 3000000;
        const isApproved = req.status === 'APPROVED' || req.directorApproved === 1;
        const isRejected = req.status === 'REJECTED';
        const vnDate = formatEpochToVNDate(req.createdAt || req.startDate);
        const empName = emp?.fullName || details.applicantName || 'Cán bộ nhân viên';
        const empCode = emp?.code || emp?.employeeCode || req.employeeId || 'NV';
        const deptName = emp?.departmentName || details.department || 'Kho vận';
        const purposeText = String(
          details.advancePurpose || details.purpose || details.reason || req.reason || 'Tạm ứng kinh phí'
        )
          .replace(/^'+|'+$/g, '')
          .trim();

        const parseDmyToMs = (dStr) => {
          const m = String(dStr || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
          if (!m) return 0;
          return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])).getTime();
        };
        const addFiveDaysVN = (dStr) => {
          const ms = parseDmyToMs(dStr);
          const d = ms ? new Date(ms) : new Date();
          d.setDate(d.getDate() + 5);
          return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
        };

        let deadlineRefund = details.advanceDueDate || details.deadlineRefund || details.expectedRefundDate || '';
        if (!deadlineRefund) {
          const dateMatch = String(req.reason || details.content || '').match(/(\d{2}\/\d{2}\/\d{4})/);
          if (dateMatch) {
            deadlineRefund = dateMatch[1];
          } else if (details.salaryMonth && /^\d{1,2}\/\d{4}$/.test(String(details.salaryMonth))) {
            const [mStr, yStr] = String(details.salaryMonth).split('/');
            const lastDay = new Date(Number(yStr), Number(mStr), 0).getDate();
            deadlineRefund = `${String(lastDay).padStart(2, '0')}/${String(mStr).padStart(2, '0')}/${yStr}`;
          } else {
            deadlineRefund = addFiveDaysVN(vnDate);
          }
        }
        // Đảm bảo ngày hoàn tạm ứng không bao giờ trước ngày yêu cầu tạm ứng
        const reqMs = parseDmyToMs(vnDate);
        const deadMs = parseDmyToMs(deadlineRefund);
        if (reqMs > 0 && (!deadMs || deadMs < reqMs)) {
          deadlineRefund = addFiveDaysVN(vnDate);
        }

        const itemCode = details.code || req.id;
        const existingAdv = existingAdvanceByCode.get(String(itemCode)) || existingAdvanceByCode.get(String(req.id));
        const matchedPo = (allPaymentOrdersNow || []).find(
          (po) => String(po.ref_code || '') === String(itemCode) || String(po.ref_id || '') === String(req.id)
        );
        const isDisbursed =
          existingAdv?.review_status === 'disbursed' ||
          matchedPo?.status === 'completed';

        // Chỉ chuyển sang bảng advance_payments của Kế toán khi đã được Nhân sự Phê duyệt (APPROVED)
        if (!isApproved && !isDisbursed) {
          await dbRun(
            db,
            `DELETE FROM advance_payments WHERE (id = ? OR code = ?) AND status = 'pending'`,
            [req.id, itemCode]
          ).catch(() => {});
          continue;
        }

        const isFinanceProcessed =
          isDisbursed ||
          existingAdv?.status === 'approved' ||
          existingAdv?.status === 'rejected';

        const mappedStatus = isDisbursed
          ? 'approved'
          : isFinanceProcessed
            ? existingAdv.status
            : 'pending';

        const mappedReviewStatus = isDisbursed
          ? 'disbursed'
          : existingAdv?.review_status === 'in_review'
            ? 'in_review'
            : mappedStatus === 'approved'
              ? (existingAdv?.review_status || 'approved')
              : mappedStatus === 'rejected'
                ? 'rejected'
                : 'unprocessed';

        const resolvedApprovedAmt =
          mappedStatus === 'approved'
            ? (Number(existingAdv?.approved_amount || matchedPo?.amount) || amt)
            : null;
        const approverName = isFinanceProcessed ? (existingAdv?.approver || null) : null;
        const approvedDateVal = mappedStatus === 'approved' ? (existingAdv?.approved_date || null) : null;

        const projectLabel =
          req.type === 'salary-advance' || details.deductFromSalary || details.salaryMonth
            ? 'Trừ tạm ứng vào lương'
            : '';

        await dbRun(
          db,
          `INSERT OR REPLACE INTO advance_payments (
            id, code, employee_name, employee_code, department, purpose, project,
            amount, approved_amount, requested_date, payment_method, bank_name, bank_account, bank_account_name,
            status, review_status, approver, approved_date, deadline_refund, note
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            req.id,
            itemCode,
            empName,
            empCode,
            deptName,
            purposeText,
            projectLabel,
            amt,
            resolvedApprovedAmt,
            vnDate,
            (details.paymentMethod || '').toLowerCase().includes('mặt') || details.paymentMethod === 'cash'
              ? 'cash'
              : 'bank_transfer',
            details.bankName || '',
            details.bankAccount || '',
            details.bankAccountName || empName,
            mappedStatus,
            mappedReviewStatus,
            approverName,
            approvedDateVal,
            deadlineRefund,
            details.note || req.directorNote || req.hrNote || '',
          ]
        );

        if (!isRejected) {
          await dbRun(
            db,
            `INSERT OR REPLACE INTO advance_settlements (
              id, advance_id, advance_code, employee_name, employee_code,
              department, purpose, project, advance_amount, approved_date,
              approver, deadline_refund, status, actual_spent, invoices, note
            ) VALUES (
              ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
              COALESCE((SELECT status FROM advance_settlements WHERE id = ?), 'unsettled'),
              COALESCE((SELECT actual_spent FROM advance_settlements WHERE id = ?), 0),
              COALESCE((SELECT invoices FROM advance_settlements WHERE id = ?), '[]'),
              ?
            )`,
            [
              `SET-${req.id}`,
              req.id,
              itemCode,
              empName,
              empCode,
              deptName,
              purposeText,
              projectLabel,
              amt,
              approvedDateVal || vnDate,
              approverName,
              deadlineRefund,
              `SET-${req.id}`,
              `SET-${req.id}`,
              `SET-${req.id}`,
              details.note || req.directorNote || req.hrNote || '',
            ]
          );
        }
      }
    }

    // ============================================================================
    // G. ĐỒNG BỘ NỢ VAY NGÂN HÀNG (bank_loans & bank_loan_drawdowns)
    // ============================================================================
    // Bảo toàn tài khoản Nợ (debit_account, VD: '211' cho vay mua TSCĐ chuyển thẳng hãng xe) trước khi sync lại
    const existingDrawdownDebitMap = new Map();
    try {
      const existingDrawdowns = await dbAll(db, 'SELECT id, drawdown_code, debit_account FROM bank_loan_drawdowns');
      for (const ed of existingDrawdowns || []) {
        if (ed.debit_account) {
          if (ed.id) existingDrawdownDebitMap.set(ed.id, ed.debit_account);
          if (ed.drawdown_code) existingDrawdownDebitMap.set(ed.drawdown_code, ed.debit_account);
        }
      }
    } catch {}
    await dbRun(db, 'DELETE FROM bank_loan_drawdowns');
    await dbRun(db, 'DELETE FROM bank_loans');
    if (prismaBankLoans.length > 0) {
      for (const bl of prismaBankLoans) {
        const limit = Number(bl.creditLimit) || 0;
        const disbs = prismaDisbursements.filter((d) => d.bankLoanId === bl.id);
        const totalDisbursed = disbs.reduce((s, d) => s + (Number(d.amount) || 0), 0) || limit;
        const totalPaidPrin = disbs.reduce((s, d) => s + (Number(d.paidPrincipal) || 0), 0);
        const remainPrin = Math.max(0, totalDisbursed - totalPaidPrin);
        const avgRate = disbs.length > 0 && disbs[0].interestRate ? Number(disbs[0].interestRate) : 13;
        const monthlyInt = Math.round((remainPrin * avgRate) / 100 / 12);
        const startMs = bl.startDate ? Number(bl.startDate) : Date.now();
        const matMs = bl.maturityDate ? Number(bl.maturityDate) : startMs + 72 * 30.4375 * 86400000;
        const totalMonths = Math.max(12, Math.round((matMs - startMs) / (30.4375 * 86400000)));
        const due12m = Math.min(remainPrin, Math.round((remainPrin / totalMonths) * 12));
        const matDateObj = new Date(matMs);
        const payDay = Number.isFinite(matDateObj.getDate()) ? matDateObj.getDate() : 16;

        await dbRun(
          db,
          `INSERT OR REPLACE INTO bank_loans (
            id, code, bank_name, contract_code, facility_type, facility_label,
            term_type, loan_limit, paid_principal, remaining_principal, due_within_12m,
            interest_rate, interest_rate_val, interest_type, interest_payment_day,
            monthly_interest_est, start_date, maturity_date, collateral_name, collateral_value,
            status, status_label, loan_type, notes, updated_at
          ) VALUES (?, ?, ?, ?, 'investment', ?, 'long_term', ?, ?, ?, ?, ?, ?, 'floating', ?, ?, ?, ?, ?, ?, 'active', 'Dư nợ trong hạn', ?, ?, CURRENT_TIMESTAMP)`,
          [
            bl.id,
            bl.contractNumber || 'HD-VAY-01',
            bl.bankName || 'Ngân hàng TMCP',
            bl.contractNumber || 'HD01',
            disbs[0]?.purpose || 'Vay mua tài sản cố định / vốn kinh doanh',
            limit,
            totalPaidPrin,
            remainPrin,
            due12m,
            `${avgRate}% / năm`,
            avgRate,
            payDay,
            monthlyInt,
            formatEpochToVNDate(bl.startDate),
            formatEpochToVNDate(bl.maturityDate),
            bl.collateralType || 'Tài sản hình thành từ vốn vay',
            Number(bl.collateralValue) || limit,
            bl.loanType || 'vay_tung_lan',
            disbs[0]?.purpose || '',
          ]
        );

        for (const d of disbs) {
          const dAmt = Number(d.amount) || 0;
          const dPaid = Number(d.paidPrincipal) || 0;
          const dCode = d.disbursementNumber || 'KUNN-01';
          const preservedDebitAcc =
            existingDrawdownDebitMap.get(d.id) ||
            existingDrawdownDebitMap.get(dCode) ||
            (dCode === 'HD01NH' ? '211' : null);
          await dbRun(
            db,
            `INSERT OR REPLACE INTO bank_loan_drawdowns (
              id, loan_id, drawdown_code, drawdown_date, maturity_date,
              amount, paid_principal, remaining_principal, interest_rate,
              purpose, debit_account, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              d.id,
              bl.id,
              dCode,
              formatEpochToVNDate(d.disbursementDate),
              formatEpochToVNDate(d.maturityDate || bl.maturityDate),
              dAmt,
              dPaid,
              Math.max(0, dAmt - dPaid),
              Number(d.interestRate) || avgRate,
              d.purpose || 'Giải ngân theo hợp đồng tín dụng',
              preservedDebitAcc,
              d.status === 'PAID' ? 'closed' : 'active',
            ]
          );
        }
      }
    }

    // ============================================================================
    // H. ĐỒNG BỘ TÀI SẢN CỐ ĐỊNH (fixed_assets) TỪ Asset & Sổ nhật ký chung TK 214
    // ============================================================================
    await dbRun(db, 'DELETE FROM fixed_asset_depreciations');
    await dbRun(db, 'DELETE FROM fixed_asset_maintenances');
    await dbRun(db, 'DELETE FROM fixed_assets');
    if (prismaAssets.length > 0) {
      const depByAssetCode = new Map();
      (prismaJournalEntries || []).forEach((je) => {
        if (
          je.sourceModule === 'ASSETS' &&
          je.referenceCode &&
          String(je.description || '').toLowerCase().includes('khấu hao')
        ) {
          const code = String(je.referenceCode).trim();
          const amt = Math.round(Number(je.totalAmount) || 0);
          depByAssetCode.set(code, (depByAssetCode.get(code) || 0) + amt);
        }
      });

      let assetIdx = 1;
      for (const a of prismaAssets) {
        const orig = Number(a.giaTriMua) || 0;
        const id = a.id || `TS-${String(assetIdx).padStart(3, '0')}`;
        const assetCode = String(a.code || id).trim();
        assetIdx++;

        const depFromJournal = depByAssetCode.get(assetCode) || 0;
        const rawResVal = Number(a.giaTriConLai !== null && a.giaTriConLai !== undefined ? a.giaTriConLai : orig);
        const rawAccDep = Math.max(0, orig - rawResVal);
        const accDep = Math.max(rawAccDep, depFromJournal);
        const resVal = Math.max(0, orig - accDep);
        const depMonths = Number(a.soThangKhauHao) || 36;

        const loaiLower = String(a.loai || '').toLowerCase();
        const resolvedCategory = loaiLower.includes('vận tải') || loaiLower.includes('xe') || loaiLower.includes('ô tô')
          ? 'vehicle'
          : loaiLower.includes('văn phòng') || loaiLower.includes('máy tính')
            ? 'office'
            : loaiLower.includes('nhà') || loaiLower.includes('xưởng') || loaiLower.includes('vật kiến trúc')
              ? 'building'
              : loaiLower.includes('phần mềm') || loaiLower.includes('vô hình') || loaiLower.includes('bản quyền')
                ? 'intangible'
                : 'machinery';
        const resolvedAccountCode = resolvedCategory === 'intangible' ? '213' : '211';
        const resolvedDepAccountCode = resolvedCategory === 'intangible' ? '2143' : '2141';
        const resolvedManager =
          (a.nguoiSuDungId && employeeById.get(a.nguoiSuDungId)?.fullName) ||
          a.nguoiSuDungId ||
          'Ban Quản lý';
        const statusLower = String(a.trangThai || '').toLowerCase();
        const resolvedStatus = statusLower.includes('bảo dưỡng') || statusLower.includes('sửa')
          ? 'maintenance'
          : statusLower.includes('hỏng') || statusLower.includes('ngưng')
            ? 'broken'
            : statusLower.includes('thanh lý')
              ? 'liquidated'
              : 'active';
        const resolvedStatusLabel =
          resolvedStatus === 'maintenance'
            ? 'Đang bảo dưỡng'
            : resolvedStatus === 'broken'
              ? 'Hỏng / Ngưng dùng'
              : resolvedStatus === 'liquidated'
                ? 'Đã thanh lý'
                : 'Đang sử dụng';

        await dbRun(
          db,
          `INSERT OR REPLACE INTO fixed_assets (
            id, code, name, category, category_label, original_price, residual_value,
            accumulated_depreciation, department, manager_name, status, status_label,
            serial_number, purchased_date, depreciation_months, depreciation_start_date,
            maintenance_cycle, notes, account_code, depreciation_account_code, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
          [
            id,
            assetCode,
            a.tenTaiSan || 'Tài sản cố định',
            resolvedCategory,
            a.loai || 'Máy móc, thiết bị',
            orig,
            resVal,
            accDep,
            a.donVi || a.viTri || 'Bộ phận sản xuất',
            resolvedManager,
            resolvedStatus,
            resolvedStatusLabel,
            a.serialNumber || a.model || '',
            formatEpochToVNDate(a.ngayMua),
            depMonths,
            formatEpochToVNDate(a.ngayBatDauKhauHao || a.ngayMua),
            a.chuKyBaoDuong ? `${a.chuKyBaoDuong} tháng` : '6 tháng',
            a.ghiChu || '',
            resolvedAccountCode,
            resolvedDepAccountCode,
          ]
        );
      }
    }

    // ============================================================================
    // I. ĐỒNG BỘ DOANH THU HỢP ĐỒNG / ĐƠN HÀNG BÁN (contracts) TỪ SaleOrder
    // ============================================================================
    await dbRun(db, 'DELETE FROM contracts');
    if (prismaSaleOrders.length > 0) {
      for (const so of prismaSaleOrders) {
        if (so.trangThai === 'cancelled') continue;
        const cust = so.customerId ? customerById.get(so.customerId) : null;
        const val = Math.round(Number(so.tongTien) || 0);
        const paid = Math.round(Number(so.daThanhToan) || 0);
        if (val <= 0) continue;
        const pct = val > 0 ? Math.min(100, Math.round((paid / val) * 100)) : 0;

        await dbRun(
          db,
          `INSERT OR REPLACE INTO contracts (
            id, contract_code, project_name, investor_name, package_scope,
            contract_value, disbursed_value, disbursed_percent,
            sign_date, handover_deadline, warranty_months,
            status, status_label, lead_person, lead_role, updated_at
          ) VALUES (?, ?, ?, ?, 'Cung cấp thiết bị phòng tắm & sen vòi Seajong', ?, ?, ?, ?, ?, 24, ?, ?, 'Phòng Kinh doanh', 'Chuyên viên KD', CURRENT_TIMESTAMP)`,
          [
            so.id,
            so.code || `DBH-${so.id.slice(-6)}`,
            `Đơn hàng ${so.code || ''} - ${cust?.name || so.nguoiNhan || 'Khách hàng đại lý'}`,
            cust?.name || so.nguoiNhan || 'Khách hàng đại lý',
            val,
            paid,
            pct,
            formatEpochToVNDate(so.ngayDat),
            formatEpochToVNDate(so.ngayGiao || so.ngayDat),
            so.trangThai === 'completed' ? 'completed' : 'in_progress',
            so.trangThai === 'completed' ? 'Đã hoàn thành' : 'Đang thực hiện',
          ]
        );
      }
    }

    // ============================================================================
    // J. ĐỒNG BỘ HÀNG TỒN KHO (goods & warehouse_movements) TỪ InventoryItem & StockMovement
    // ============================================================================
    let totalRealInventoryValue = 0;
    let totalRawMaterialsValue = 0;
    let totalFinishedGoodsValue = 0;

    // goods đã được hợp nhất thành SQL VIEW đọc trực tiếp từ InventoryItem (Migration 002)
    const goodsObj = await dbGet(db, `SELECT type FROM sqlite_master WHERE name = 'goods' LIMIT 1`).catch(() => null);
    const isGoodsPhysicalTable = goodsObj?.type === 'table';
    if (isGoodsPhysicalTable) {
      await dbRun(db, 'DELETE FROM goods');
    }
    await dbRun(db, 'DELETE FROM warehouse_movements');
    if (prismaInventoryItems.length > 0) {
      const catById = new Map();
      (prismaInventoryCategories || []).forEach((c) => catById.set(c.id, c.name));

      const stockRows = await dbAll(
        db,
        `SELECT inventoryItemId, SUM(COALESCE(soLuong, 0)) as totalQty, SUM(COALESCE(soLuongGiu, 0)) as reservedQty
         FROM "InventoryStock"
         GROUP BY inventoryItemId`
      ).catch(() => []);
      const stockMap = new Map();
      (stockRows || []).forEach((sr) => {
        stockMap.set(sr.inventoryItemId, {
          totalQty: Number(sr.totalQty) || 0,
          reservedQty: Number(sr.reservedQty) || 0,
        });
      });

      for (const item of prismaInventoryItems) {
        const st = stockMap.get(item.id);
        const sysQty = st ? st.totalQty : (Number(item.soLuong) || 0);
        const resQty = st ? st.reservedQty : 0;
        const qty = Math.max(0, sysQty - resQty);
        const minQty = Number(item.soLuongMin) || 5;
        const costPrice = Math.round(
          Number(item.giaVon) > 0
            ? Number(item.giaVon)
            : (Number(item.giaNhap) > 0 ? Number(item.giaNhap) : 0)
        );
        const purchasePrice = Math.round(Number(item.giaNhap) || costPrice);
        const sellingPrice = Math.round(Number(item.giaBan) || 0);
        const catName = (item.categoryId && catById.get(item.categoryId)) || item.loai || 'Thiết bị phòng tắm Seajong';
        const loaiLower = String(item.loai || '').toLowerCase();
        const isRaw =
          loaiLower === 'vat-tu' ||
          loaiLower.includes('vật tư') ||
          loaiLower.includes('linh kiện') ||
          String(catName).toLowerCase().includes('phụ kiện');
        const warehouseName = isRaw ? 'Kho Vật tư & Linh kiện' : 'Kho Thành phẩm Seajong';

        if (qty > 0 && costPrice > 0) {
          const itemVal = Math.round(qty * costPrice);
          totalRealInventoryValue += itemVal;
          if (isRaw) totalRawMaterialsValue += itemVal;
          else totalFinishedGoodsValue += itemVal;
        }

        const status = qty <= 0 ? 'out_of_stock' : qty <= minQty ? 'low_stock' : 'in_stock';
        const statusLabel = qty <= 0 ? 'Hết hàng' : qty <= minQty ? 'Sắp hết hàng' : 'Còn hàng';

        if (isGoodsPhysicalTable) {
        await dbRun(
          db,
          `INSERT OR REPLACE INTO goods (
            id, code, name, category, warehouse, image_url,
            system_stock, reserved_stock, min_stock, actual_stock,
            unit, purchase_price, cost_price, selling_price,
            supplier, brand, length, width, thickness,
            status, status_label, notes, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
          [
            item.id,
            item.code || item.id,
            item.tenHang || 'Sản phẩm Seajong',
            catName,
            warehouseName,
            item.imageUrl || '',
            sysQty,
            resQty,
            minQty,
            qty,
            item.donVi || 'Bộ',
            purchasePrice,
            costPrice,
            sellingPrice,
            item.nhaCungCap || 'Nhà máy Seajong',
            item.brand || 'Seajong',
            Number(item.chieuDai) || 0,
            Number(item.chieuRong) || 0,
            Number(item.chieuDay) || 0,
            status,
            statusLabel,
            item.ghiChu || item.thongSoKyThuat || '',
          ]
        );
        }
      }

      // Đồng bộ biến động xuất nhập tồn kho kỳ 2026-10
      const itemMap = new Map();
      prismaInventoryItems.forEach((it) => itemMap.set(it.id, it));

      const movByItem = new Map();
      (prismaStockMovements || []).forEach((m) => {
        if (!m.inventoryItemId) return;
        if (!movByItem.has(m.inventoryItemId)) {
          movByItem.set(m.inventoryItemId, { inQty: 0, outQty: 0 });
        }
        const g = movByItem.get(m.inventoryItemId);
        const q = Math.abs(Number(m.quantity) || 0);
        if (String(m.type).toUpperCase().includes('IN') || String(m.type).toUpperCase().includes('NHAP')) {
          g.inQty += q;
        } else {
          g.outQty += q;
        }
      });

      let movIdx = 1;
      for (const item of prismaInventoryItems.slice(0, 250)) {
        const closing = Math.max(0, Number(item.soLuong) || 0);
        const mv = movByItem.get(item.id) || { inQty: 0, outQty: 0 };
        const opening = Math.max(0, closing - mv.inQty + mv.outQty);
        const uPrice = Math.round(
          Number(item.giaVon) || Number(item.giaNhap) || Math.round((Number(item.giaBan) || 0) * 0.65) || 0
        );
        if (closing === 0 && mv.inQty === 0 && mv.outQty === 0) continue;

        await dbRun(
          db,
          `INSERT OR REPLACE INTO warehouse_movements (
            id, good_id, period, opening_stock, in_stock, out_stock, closing_stock, unit_price
          ) VALUES (?, ?, '2026-10', ?, ?, ?, ?, ?)`,
          [`WHM-${movIdx++}`, item.id, opening, mv.inQty, mv.outQty, closing, uPrice]
        );
      }
    }

    // ============================================================================
    // K. ĐỒNG BỘ BÁO GIÁ (quotations) TỪ Quotation (tự bỏ qua nếu quotations đã là SQL VIEW)
    // ============================================================================
    const quotObj = await dbGet(db, `SELECT type FROM sqlite_master WHERE name = 'quotations' LIMIT 1`).catch(() => null);
    if (quotObj?.type === 'table') {
    await dbRun(db, 'DELETE FROM quotations');
    if (prismaQuotations.length > 0) {
      for (const q of prismaQuotations) {
        const cust = q.customerId ? customerById.get(q.customerId) : null;
        const emp = q.nguoiPhuTrachId ? employeeById.get(q.nguoiPhuTrachId) : null;
        const totalVal = Math.round(Number(q.thanhTien || q.tongTien) || 0);
        const st = q.trangThai === 'approved' ? 'approved' : q.trangThai === 'draft' ? 'draft' : 'sent';
        const stLabel = st === 'approved' ? 'Đã phê duyệt' : st === 'draft' ? 'Bản nháp' : 'Đã gửi báo giá';

        await dbRun(
          db,
          `INSERT OR REPLACE INTO quotations (
            id, code, customer_name, project_name, contact_person, phone,
            category, total_value, created_date, effective_date, creator_name,
            status, status_label, notes, items_json, customer_address, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, CURRENT_TIMESTAMP)`,
          [
            q.id,
            q.code || `BG-${q.id.slice(-6)}`,
            cust?.name || 'Đối tác Đại lý Seajong',
            `Báo giá chính sách đại lý ${q.code || ''}`,
            cust?.daiDien || cust?.name || 'Đại diện đại lý',
            cust?.dienThoai || '',
            q.type === 'agency' ? 'Đại lý phân phối' : 'Khách lẻ / Dự án',
            totalVal,
            formatEpochToVNDate(q.ngayBaoGia || q.createdAt),
            formatEpochToVNDate(q.ngayHetHan || q.ngayBaoGia || q.createdAt),
            emp?.fullName || 'Phòng Kinh doanh',
            st,
            stLabel,
            q.ghiChu || '',
            cust?.address || '',
          ]
        );
      }
    }
    }

    // ============================================================================
    // L. ĐỒNG BỘ BẢNG LƯƠNG NHÂN SỰ (monthly_payrolls) TỪ Payroll THỰC TẾ
    // ============================================================================
    await dbRun(db, 'DELETE FROM monthly_payrolls');
    if (Array.isArray(prismaPayrolls) && prismaPayrolls.length > 0) {
      let pIdx = 1;
      for (const pr of prismaPayrolls) {
        const emp = pr.employeeId ? employeeById.get(pr.employeeId) : null;
        const baseSal = Math.round(Number(pr.luongCoBan ?? emp?.baseSalary) || 0);
        const stdDays = Number(pr.ngayCongChuan) || 25;
        const actDays =
          pr.ngayCong !== undefined && pr.ngayCong !== null
            ? Number(pr.ngayCong)
            : Number(pr.ngayCongThucTe) || stdDays;
        const isEnrolled = Boolean(
          emp?.isInsuranceEnrolled ||
          (emp?.socialInsuranceNumber && String(emp.socialInsuranceNumber).trim() !== '') ||
          Number(emp?.insuranceSalary) > 0 ||
          Number(pr.khauTruBH) > 0 ||
          Number(pr.chiPhiCtyDong) > 0
        );
        const insSal = isEnrolled ? Math.round(Number(emp?.insuranceSalary) || baseSal || 0) : 0;
        const totalAllow = Math.round(Number(pr.phuCap) || 0);
        const otSal = Math.round(Number(pr.luongLamThem ?? pr.luongOT) || 0);
        const bonusAmt = Math.round(Number(pr.thuong) || 0);
        const insDed = Math.round(
          pr.khauTruBH !== undefined && pr.khauTruBH !== null
            ? Number(pr.khauTruBH)
            : isEnrolled
              ? insSal * 0.105
              : 0
        );
        const corpIns = Math.round(
          pr.chiPhiCtyDong !== undefined && pr.chiPhiCtyDong !== null
            ? Number(pr.chiPhiCtyDong)
            : isEnrolled
              ? insSal * 0.215
              : 0
        );
        const taxDed = Math.round(Number(pr.thueTNCN) || 0);
        const advPen = Math.round(Number(pr.khauTruKhac ?? pr.phat) || 0);
        const workSal =
          Number(pr.tongChiPhiCty) > 0
            ? Math.max(0, Math.round(Number(pr.tongChiPhiCty) - corpIns - totalAllow - otSal - bonusAmt))
            : Math.round((baseSal / stdDays) * actDays);
        const netSal =
          pr.luongThucNhan !== undefined && pr.luongThucNhan !== null
            ? Math.round(Number(pr.luongThucNhan))
            : Math.max(0, workSal + totalAllow + otSal + bonusAmt - insDed - taxDed - advPen);
        const resolvedPos =
          (emp?.position && positionByCode.get(String(emp.position))) ||
          (String(emp?.position || '').startsWith('vtr-') ? 'Nhân viên' : emp?.position || 'Nhân viên');

        await dbRun(
          db,
          `INSERT OR REPLACE INTO monthly_payrolls (
            id, user_id, employee_code, employee_name, department, position,
            month, year, base_salary, insurance_salary, standard_workdays, actual_workdays,
            work_salary, meal_allowance, fuel_allowance, phone_allowance, seniority_allowance,
            total_allowance, total_ot_converted, ot_salary, bonus_amount,
            insurance_deduction, corporate_insurance, tax_deduction, advance_or_penalties,
            net_salary, status, is_payroll_confirmed, notes, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'Đồng bộ từ bảng lương Payroll', CURRENT_TIMESTAMP)`,
          [
            pIdx,
            pIdx,
            emp?.code || `NV-${pIdx}`,
            emp?.fullName || 'Nhân viên Seajong',
            emp?.departmentName || 'Phòng ban chung',
            resolvedPos,
            Number(pr.thang) || 11,
            Number(pr.nam) || 2026,
            baseSal,
            insSal,
            stdDays,
            actDays,
            workSal,
            totalAllow,
            Number(pr.gioLamThem) || 0,
            otSal,
            bonusAmt,
            insDed,
            corpIns,
            taxDed,
            advPen,
            netSal,
            pr.trangThai || 'approved',
          ]
        );
        pIdx++;
      }
    }

    // ============================================================================
    // M. ĐỒNG BỘ SỐ DƯ ĐẦU KỲ (accounting_opening_balances & financial_initial_declarations)
    // ============================================================================
    {
      const openCustomerDebts = [];
      const openSupplierDebts = [];
      let openCustTotal = 0;
      let openSuppTotal = 0;

      prismaDebts.forEach((d) => {
        const refStr = String(d.referenceId || '').trim();
        const descStr = String(d.description || '').toLowerCase();
        const isOpeningRow =
          refStr === 'Dư nợ đầu kỳ' ||
          refStr.toLowerCase().includes('dư nợ') ||
          refStr.toLowerCase().includes('đầu kỳ') ||
          descStr.includes('dư nợ đầu kỳ') ||
          descStr.includes('nợ cũ');
        if (!isOpeningRow) return;
        const amt = Math.round(Number(d.amount) || 0);
        const paid = Math.round(Number(d.paidAmount) || 0);
        if (amt <= 0) return;

        if (d.type === 'RECEIVABLE' || d.type === 'phai-thu') {
          const cust = d.customerId ? customerById.get(d.customerId) : null;
          openCustTotal += amt;
          openCustomerDebts.push({
            id: d.id,
            customerName: cust?.name || d.partnerName || 'Khách hàng',
            projectName: 'Số dư công nợ đầu kỳ chuyển sang',
            contractValue: amt,
            paidAmount: 0,
            remainingAmount: amt,
          });
        } else if (d.type === 'PAYABLE' || d.type === 'phai-tra') {
          const supp = d.supplierId ? supplierById.get(d.supplierId) : null;
          openSuppTotal += amt;
          openSupplierDebts.push({
            id: d.id,
            supplierName: supp?.name || d.partnerName || 'Nhà cung cấp',
            totalAmount: amt,
            paidAmount: 0,
            remainingAmount: amt,
          });
        }
      });

      let faOrigTotal = 0;
      let faDepTotal = 0;
      prismaAssets.forEach((a) => {
        const orig = Math.round(Number(a.giaTriMua) || 0);
        const resVal = Math.round(Number(a.giaTriConLai !== null && a.giaTriConLai !== undefined ? a.giaTriConLai : orig));
        faOrigTotal += orig;
        faDepTotal += Math.max(0, orig - resVal);
      });
      const faNetTotal = Math.max(0, faOrigTotal - faDepTotal);

      let shortLoanOpen = 0;
      let longLoanOpen = 0;
      prismaBankLoans.forEach((bl) => {
        const rem = Math.max(0, Math.round((Number(bl.principalAmount) || 0) - (Number(bl.paidPrincipal) || 0)));
        const shortPart = Math.round(rem / 5);
        shortLoanOpen += shortPart;
        longLoanOpen += Math.max(0, rem - shortPart);
      });

      const cashOpen = Math.round(opening111 || 0);
      const bankOpen = Math.round(opening112 || 0);
      const invOpen = Math.round(totalRealInventoryValue);
      const totalOpenAssets = cashOpen + bankOpen + openCustTotal + invOpen + faNetTotal;
      const totalOpenLiabilities = openSuppTotal + shortLoanOpen + longLoanOpen;
      const netOpenEquity = Math.max(0, totalOpenAssets - totalOpenLiabilities);
      const ownerEq = netOpenEquity;
      const devFund = 0;
      const retainedOpen = 0;

      const declarationPayload = {
        cashAndInvestments: {
          cashInHand: cashOpen,
          bankDeposits: bankOpen,
          bankAccounts: [
            {
              id: 'BA-1121',
              bankName: prismaBankLoans[0]?.bankName || 'Tiền gửi ngân hàng (TK 1121)',
              accountNumber: 'TK-1121',
              balance: bankOpen,
            },
          ],
          shortTermInvestments: 0,
        },
        debts: {
          customerDebts: openCustomerDebts,
          customerReceivablesTotal: openCustTotal,
          prepaymentsToSuppliers: 0,
          otherShortTermReceivables: 0,
          supplierDebts: openSupplierDebts,
          supplierPayablesTotal: openSuppTotal,
          customerPrepayments: 0,
        },
        inventory: {
          rawMaterials: Math.round(totalRawMaterialsValue),
          workInProgress: 0,
          finishedGoods: Math.round(totalFinishedGoodsValue),
          inventoryProvision: 0,
          totalInventory: invOpen,
        },
        fixedAssets: {
          tangibleOriginal: faOrigTotal,
          tangibleDepreciation: -faDepTotal,
          tangibleNet: faNetTotal,
          intangibleOriginal: 0,
          intangibleDepreciation: 0,
          intangibleNet: 0,
          constructionInProgress: 0,
          longTermPrepayments: 0,
          longTermReceivables: 0,
        },
        capitalAndLiabilities: {
          ownerEquity: ownerEq,
          developmentFund: devFund,
          retainedEarningsAccumulated: retainedOpen,
          shortTermLoans: shortLoanOpen,
          longTermLoans: longLoanOpen,
          taxPayables: 0,
          vatDeductible: 0,
          otherTaxReceivables: 0,
          employeePayables: 0,
        },
        totalAssets: totalOpenAssets,
        totalResources: totalOpenLiabilities + ownerEq + devFund + retainedOpen,
        isBalanced: true,
      };

      // Bảo vệ số dư đầu kỳ: KHÔNG ghi đè nếu năm 2026 đã khóa sổ hoặc kế toán đã tự lưu thủ công,
      // và TUYỆT ĐỐI KHÔNG xóa số dư đầu kỳ các năm khác (ví dụ 2027 đã chốt năm)
      const lock2026 = await dbGet(
        db,
        `SELECT is_locked FROM opening_balance_locks WHERE year = 2026 LIMIT 1`
      ).catch(() => null);
      const existing2026Decl = await dbGet(
        db,
        `SELECT data_json FROM financial_initial_declarations WHERE period = '2026-01' LIMIT 1`
      ).catch(() => null);
      let isManual2026 = false;
      try {
        if (existing2026Decl?.data_json) {
          const parsed = JSON.parse(existing2026Decl.data_json);
          isManual2026 = parsed?.source === 'manual';
        }
      } catch {
        isManual2026 = false;
      }

      if (!lock2026?.is_locked && !isManual2026) {
        await dbRun(
          db,
          `INSERT OR REPLACE INTO financial_initial_declarations (period, data_json, updated_at) VALUES ('2026-01', ?, CURRENT_TIMESTAMP)`,
          [JSON.stringify({ ...declarationPayload, source: 'auto_sync' })]
        );
        await dbRun(
          db,
          `INSERT OR REPLACE INTO financial_initial_declarations (period, data_json, updated_at) VALUES ('2026-10', ?, CURRENT_TIMESTAMP)`,
          [JSON.stringify({ ...declarationPayload, source: 'auto_sync' })]
        );

        await dbRun(db, `DELETE FROM accounting_opening_balances WHERE period LIKE '2026-%'`);
        const openingLines = [
          { code: '1111', debit: cashOpen, credit: 0 },
          { code: '1121', debit: bankOpen, credit: 0 },
          { code: '131', debit: openCustTotal, credit: 0 },
          { code: '1521', debit: Math.round(totalRawMaterialsValue), credit: 0 },
          { code: '156', debit: Math.round(totalFinishedGoodsValue), credit: 0 },
          { code: '211', debit: faOrigTotal, credit: 0 },
          { code: '2141', debit: 0, credit: faDepTotal },
          { code: '331', debit: 0, credit: openSuppTotal },
          { code: '341', debit: 0, credit: shortLoanOpen + longLoanOpen },
          { code: '411', debit: 0, credit: ownerEq },
          { code: '414', debit: 0, credit: devFund },
          { code: '421', debit: 0, credit: retainedOpen },
        ];
        let obIdx = 1;
        for (const ol of openingLines) {
          if (ol.debit === 0 && ol.credit === 0) continue;
          await dbRun(
            db,
            `INSERT OR REPLACE INTO accounting_opening_balances (id, period, account_code, opening_debit, opening_credit) VALUES (?, '2026-01', ?, ?, ?)`,
            [`OB-2026-${obIdx++}`, ol.code, ol.debit, ol.credit]
          );
        }
      }
    }

    if (inSyncTx) {
      await dbRun(db, 'COMMIT');
      inSyncTx = false;
    }

    try {
      const syncFn =
        process.env.NODE_ENV === 'production'
          ? syncAllSubledgersToJournalStatic
          : (await import(`./journalSyncService.js?t=${Date.now()}`)).syncAllSubledgersToJournal;
      await syncFn(db);
    } catch (subErr) {
      console.warn('⚠️ Lỗi đồng bộ subledgers trong prismaFinanceSyncService:', subErr.message);
    }

    // Đồng bộ lại số dư cash_and_bank_assets chính xác 100% theo Sổ nhật ký chung (accounting_journal_lines)
    let syncedCash111Balance = realCash111Balance;
    let syncedBank112Balance = realBank112Balance;
    try {
      const journalCashTotals = await dbAll(
        db,
        `SELECT account_code, type, SUM(amount) as total
         FROM accounting_journal_lines
         WHERE account_code IN ('1111', '1121')
         GROUP BY account_code, type`
      );
      if (journalCashTotals.length > 0) {
        let jDeb111 = 0, jCred111 = 0, jDeb112 = 0, jCred112 = 0;
        journalCashTotals.forEach((r) => {
          const amt = Number(r.total) || 0;
          if (r.account_code === '1111') {
            if (r.type === 'DEBIT') jDeb111 += amt;
            else if (r.type === 'CREDIT') jCred111 += amt;
          } else if (r.account_code === '1121') {
            if (r.type === 'DEBIT') jDeb112 += amt;
            else if (r.type === 'CREDIT') jCred112 += amt;
          }
        });
        syncedCash111Balance = Math.max(0, Math.round(opening111 + jDeb111 - jCred111));
        syncedBank112Balance = Math.max(0, Math.round(opening112 + jDeb112 - jCred112));
        await dbRun(
          db,
          `UPDATE cash_and_bank_assets SET balance = ?, notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 'cba-1111'`,
          [
            syncedCash111Balance,
            `Số dư đầu kỳ: ${Math.round(opening111).toLocaleString('vi-VN')} đ | Tổng thu: ${Math.round(jDeb111).toLocaleString('vi-VN')} đ | Tổng chi: ${Math.round(jCred111).toLocaleString('vi-VN')} đ`,
          ]
        );
        await dbRun(
          db,
          `UPDATE cash_and_bank_assets SET balance = ?, notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 'cba-1121'`,
          [
            syncedBank112Balance,
            `Tổng thu qua NH: ${Math.round(jDeb112).toLocaleString('vi-VN')} đ | Tổng chi qua NH: ${Math.round(jCred112).toLocaleString('vi-VN')} đ`,
          ]
        );
      }
    } catch {}

    return {
      success: true,
      cash111Balance: syncedCash111Balance,
      bank112Balance: syncedBank112Balance,
      totalCashAndBank: syncedCash111Balance + syncedBank112Balance,
    };
  } catch (err) {
    if (inSyncTx) {
      try {
        await dbRun(db, 'ROLLBACK');
      } catch {}
      inSyncTx = false;
    }
    console.error('[syncPrismaFinanceToAccountingTables] Error:', err);
    return { success: false, error: err.message };
  } finally {
    if (createdDb && db) {
      try {
        db.close();
      } catch { }
    }
  }
}
