/**
 * Service đồng bộ bổ sung các chứng từ phát sinh mới (Đối soát DS-..., Phiếu thu/chi mới lập trong ngày)
 * vào Sổ nhật ký chung (accounting_journal_entries và accounting_journal_lines)
 * mà không tạo dữ liệu rác hoặc ghi đè trùng lặp lên dữ liệu gốc từ Prisma JournalEntry.
 */

export function normalizeDate(d, codeHint = '') {
  // Ưu tiên ngày hạch toán tường minh mà người dùng chọn / lưu trên chứng từ trước
  if (d) {
    const str = String(d).trim();
    // Hỗ trợ "HH:mm DD/MM/YYYY", "DD/MM/YYYY HH:mm", "DD/MM/YYYY"
    const vnMatch = str.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (vnMatch) {
      const day = vnMatch[1].padStart(2, '0');
      const month = vnMatch[2].padStart(2, '0');
      const year = vnMatch[3];
      return `${year}-${month}-${day}`;
    }
    // Hỗ trợ "YYYY-MM-DD" hoặc "YYYY-MM-DDTHH:mm:ss"
    const isoMatch = str.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (isoMatch) {
      return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    }
    const dmyDash = str.match(/(\d{1,2})-(\d{1,2})-(\d{4})/);
    if (dmyDash) {
      return `${dmyDash[3]}-${dmyDash[2].padStart(2, '0')}-${dmyDash[1].padStart(2, '0')}`;
    }
  }

  // Fallback: trích xuất ngày từ mã chứng từ nếu không có ngày tường minh (ví dụ PT-20261104-166 -> 2026-11-04)
  const codeMatch = String(codeHint || '').match(/202\d[01]\d[0-3]\d/);
  if (codeMatch) {
    const raw = codeMatch[0];
    return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  }

  return new Date().toISOString().slice(0, 10);
}

let _journalSyncPromise = null;

export async function syncAllSubledgersToJournal(db) {
  if (_journalSyncPromise) {
    return _journalSyncPromise;
  }
  _journalSyncPromise = _runSyncAllSubledgersToJournal(db).finally(() => {
    _journalSyncPromise = null;
  });
  return _journalSyncPromise;
}

function _runSyncAllSubledgersToJournal(db) {
  const dbAllAsync = (sql, params = []) =>
    new Promise((res) => {
      db.all(sql, params, (err, rows) => res(err ? [] : rows || []));
    });

  return new Promise(async (resolve, reject) => {
    try {
      const [
        receivables,
        payables,
        dsDebts,
        advVouchers,
        advOrders,
        advSettlements,
        suppOrders,
        suppVouchers,
        prepaidSaleOrders,
        verifiedPayNotifs,
        prepaidPoDebts,
        payrollSummaries,
        expenseAndHrVouchers,
        shipmentFees,
        poShippingFees,
        loanDrawdowns,
        materialTickets,
        qcInspections,
        receiptVoucherRows,
        stockExportDocs,
        approvedExpenses,
        existing627Rows,
        poAccountMetaRows,
        fixedAssetRows,
        lockedFiscalYearsRows,
        lockedFiscalPeriodsRows,
        partnerDirectoryRows,
      ] = await Promise.all([
        dbAllAsync('SELECT * FROM debt_receivables'),
        dbAllAsync('SELECT * FROM debt_payables'),
        dbAllAsync("SELECT * FROM Debt WHERE referenceId LIKE 'DS-%'"),
        dbAllAsync(
          "SELECT * FROM financial_vouchers WHERE status = 'completed' AND (debit_account = '141' OR (partner_type = 'employee' AND COALESCE(debit_account, '141') = '141'))"
        ),
        dbAllAsync(
          "SELECT * FROM payment_orders WHERE status = 'completed' AND ref_type IN ('advance', 'advance_payment')"
        ),
        dbAllAsync(
          "SELECT * FROM advance_settlements WHERE status = 'settled' AND COALESCE(actual_spent, 0) > 0"
        ),
        dbAllAsync(
          `SELECT * FROM payment_orders
           WHERE status = 'completed'
             AND (ref_type IN ('advance_supplier', 'purchase_order_deposit', 'purchase_order_payment', 'payable_payment')
                  OR ref_code LIKE 'YCU-%'
                  OR ref_code LIKE 'YCCHI-%'
                  OR order_code LIKE 'LC-COC-%'
                  OR order_code LIKE 'YCU-%'
                  OR order_code LIKE 'YCCHI-%')`
        ),
        dbAllAsync(
          `SELECT * FROM financial_vouchers
           WHERE status = 'completed'
             AND (debit_account LIKE '331%' OR partner_type IN ('supplier', 'transporter'))
             AND (voucher_type = 'PC'
                  OR voucher_code LIKE 'PC-LC-%'
                  OR voucher_code LIKE 'PC-YCU-%'
                  OR voucher_code LIKE 'PC-YCCHI-%'
                  OR voucher_code LIKE 'PC-COC-%'
                  OR voucher_code LIKE 'PC-2026%')`
        ),
        dbAllAsync(
          `SELECT so.*, c.name as customerName
           FROM SaleOrder so
           LEFT JOIN Customer c ON so.customerId = c.id
           WHERE COALESCE(so.trangThai, '') != 'cancelled'`
        ),
        dbAllAsync(
          `SELECT pn.*, so.code as orderCode, c.name as customerName
           FROM PaymentNotification pn
           LEFT JOIN SaleOrder so ON pn.saleOrderId = so.id
           LEFT JOIN Customer c ON COALESCE(pn.customerId, so.customerId) = c.id
           WHERE pn.status = 'verified' AND COALESCE(pn.amount, 0) > 0`
        ),
        dbAllAsync(
          `SELECT * FROM Debt
           WHERE (type = 'PAYABLE' OR type = 'phai-tra')
             AND COALESCE(amount, 0) > 0
             AND COALESCE(paidAmount, 0) > 0
             AND referenceId LIKE 'DH-%'`
        ),
        dbAllAsync(
          `SELECT month, year,
                  MAX(status) as status,
                  COUNT(CASE WHEN COALESCE(work_salary, 0) + COALESCE(total_allowance, 0) + COALESCE(ot_salary, 0) + COALESCE(bonus_amount, 0) + COALESCE(corporate_insurance, 0) > 0 THEN 1 END) as emp_cnt,
                  SUM(COALESCE(work_salary, 0) + COALESCE(total_allowance, 0) + COALESCE(ot_salary, 0) + COALESCE(bonus_amount, 0)) as total_gross,
                  SUM(COALESCE(insurance_deduction, 0)) as total_emp_ins,
                  SUM(COALESCE(corporate_insurance, 0)) as total_corp_ins,
                  SUM(COALESCE(tax_deduction, 0)) as total_tax,
                  SUM(COALESCE(advance_or_penalties, 0)) as total_adv_ded,
                  SUM(COALESCE(net_salary, 0)) as total_net,
                  MAX(updated_at) as last_updated
           FROM monthly_payrolls
           GROUP BY year, month`
        ),
        dbAllAsync(
          `SELECT * FROM financial_vouchers
           WHERE status = 'completed'
             AND (debit_account LIKE '64%'
                  OR debit_account LIKE '62%'
                  OR debit_account LIKE '63%'
                  OR debit_account LIKE '334%'
                  OR debit_account LIKE '338%'
                  OR debit_account LIKE '341%')`
        ),
        dbAllAsync(
          `SELECT s.*, c.name as resolvedCarrierName
           FROM LogisticsShipment s
           LEFT JOIN Carrier c ON s.carrierId = c.id
           WHERE COALESCE(s.shippingFee, 0) > 0`
        ),
        dbAllAsync(
          `SELECT po.*, c.name as resolvedCarrierName, s.name as resolvedSupplierName
           FROM PurchaseOrder po
           LEFT JOIN Carrier c ON po.carrierId = c.id
           LEFT JOIN Supplier s ON po.supplierId = s.id
           WHERE COALESCE(po.shippingFee, 0) > 0
             AND po.trangThai IN ('received', 'completed')`
        ),
        dbAllAsync(
          `SELECT d.*, l.bank_name, l.contract_code
           FROM bank_loan_drawdowns d
           LEFT JOIN bank_loans l ON d.loan_id = l.id
           WHERE COALESCE(d.amount, 0) > 0`
        ),
        dbAllAsync(
          `SELECT lt.*, so.code as saleOrderCode,
                  COALESCE((
                    SELECT SUM(COALESCE(lti.requestedQty, 0) * COALESCE(ii.giaNhap, 50000))
                    FROM LogisticsTicketItem lti
                    LEFT JOIN InventoryItem ii ON lti.inventoryItemId = ii.id
                    WHERE lti.ticketId = lt.id
                  ), 0) as totalCost
           FROM LogisticsTicket lt
           LEFT JOIN SaleOrder so ON lt.saleOrderId = so.id
           WHERE lt.type IN ('MATERIAL_PICKING', 'WARRANTY_MATERIAL')
             AND (lt.status IN ('COMPLETED', 'PICKED', 'PACKED', 'da_cap_phat') OR lt.createdAt IS NOT NULL)`
        ),
        dbAllAsync(
          `SELECT q.*,
                  COALESCE((
                    SELECT SUM(COALESCE(soi.soLuong, 1) * COALESCE(ii.giaNhap, 250000))
                    FROM SaleOrder so
                    JOIN SaleOrderItem soi ON so.id = soi.saleOrderId
                    LEFT JOIN InventoryItem ii ON soi.inventoryItemId = ii.id
                    WHERE so.code = q.code OR q.notes LIKE '%' || so.code || '%'
                  ), 0) as totalValue
           FROM QualityInspection q
           WHERE q.type = 'OQC'
             AND q.status IN ('Đã hoàn thành', 'approved', 'COMPLETED', 'Đạt')`
        ),
        dbAllAsync(
          `SELECT voucher_code FROM financial_vouchers WHERE status = 'completed' AND voucher_type IN ('receipt', 'PT')`
        ),
        dbAllAsync(
          `SELECT
             sm.soChungTu,
             MIN(sm.createdAt) as createdAt,
             MAX(COALESCE(sm.lyDo, '')) as lyDo,
             SUM(
               COALESCE(sm.soLuong, 0) * (
                 CASE
                   WHEN COALESCE(ii.giaVon, 0) > 0 THEN ii.giaVon
                   WHEN COALESCE(ii.giaNhap, 0) > 0 THEN ii.giaNhap
                   ELSE COALESCE(sm.donGia, 0) * 0.6
                 END
               )
             ) as totalVal,
             SUM(
               CASE
                 WHEN EXISTS (SELECT 1 FROM "DinhMuc" dm WHERE dm.inventoryItemId = ii.id)
                 THEN COALESCE(sm.soLuong, 0) * (
                   CASE
                     WHEN COALESCE(ii.giaVon, 0) > 0 THEN ii.giaVon
                     WHEN COALESCE(ii.giaNhap, 0) > 0 THEN ii.giaNhap
                     ELSE COALESCE(sm.donGia, 0) * 0.6
                   END
                 )
                 ELSE 0
               END
             ) as manufacturedVal
           FROM "StockMovement" sm
           LEFT JOIN "InventoryItem" ii ON ii.id = sm.inventoryItemId
           WHERE sm.type = 'xuat' AND sm.soChungTu IS NOT NULL AND sm.soChungTu != ''
           GROUP BY sm.soChungTu`
        ),
        dbAllAsync(
          `SELECT * FROM financial_expenses
           WHERE COALESCE(debit_account, '') NOT IN ('141', '331')
             AND COALESCE(status, 'approved') IN ('approved', 'completed', 'paid')`
        ),
        dbAllAsync(
          `SELECT substr(e.entry_date, 1, 7) AS ym,
                  SUM(CASE WHEN l.type = 'DEBIT' THEN l.amount ELSE -l.amount END) AS netAmt
           FROM accounting_journal_lines l
           JOIN accounting_journal_entries e ON e.id = l.entry_id
           WHERE l.account_code LIKE '627%'
             AND e.id NOT LIKE 'JE-KC627-%'
             AND e.id NOT LIKE 'JE-FIN-EXP-%'
             AND e.entry_date IS NOT NULL
           GROUP BY substr(e.entry_date, 1, 7)`
        ),
        dbAllAsync(
          `SELECT po.code,
                  COALESCE(po.vat, 0) as vat,
                  COALESCE(po.discount, 0) as discount,
                  COALESCE(po.tongTien, 0) as tongTien,
                  SUM(CASE WHEN COALESCE(ii.loai, '') = 'vat-tu' THEN COALESCE(poi.thanhTien, poi.soLuong * poi.donGia, 0) ELSE 0 END) as materialVal,
                  SUM(CASE WHEN COALESCE(ii.loai, '') != 'vat-tu' THEN COALESCE(poi.thanhTien, poi.soLuong * poi.donGia, 0) ELSE 0 END) as goodsVal
           FROM "PurchaseOrder" po
           LEFT JOIN "PurchaseOrderItem" poi ON poi.purchaseOrderId = po.id
           LEFT JOIN "InventoryItem" ii ON ii.id = poi.inventoryItemId
           WHERE po.code IS NOT NULL AND po.code != ''
           GROUP BY po.id`
        ),
        dbAllAsync(
          `SELECT id, code, name, original_price, depreciation_months, depreciation_start_date,
                  department, department_key, status, depreciation_account_code
           FROM fixed_assets
           WHERE COALESCE(original_price, 0) > 0
             AND COALESCE(depreciation_months, 0) > 0
             AND COALESCE(status, 'active') NOT IN ('disposed', 'liquidated', 'thanh-ly', 'cancelled')`
        ),
        dbAllAsync('SELECT from_year FROM fiscal_year_rollovers'),
        dbAllAsync(`SELECT period_key FROM fiscal_periods WHERE status = 'locked'`),
        dbAllAsync(`
          SELECT id, TRIM(name) AS name, 'customer' AS ptype FROM "Customer" WHERE name IS NOT NULL AND TRIM(name) != ''
          UNION ALL
          SELECT id, TRIM(name) AS name, 'supplier' AS ptype FROM "Supplier" WHERE name IS NOT NULL AND TRIM(name) != ''
          UNION ALL
          SELECT id, TRIM(name) AS name, 'carrier' AS ptype FROM "Carrier" WHERE name IS NOT NULL AND TRIM(name) != ''
          UNION ALL
          SELECT id, TRIM(fullName) AS name, 'employee' AS ptype FROM "Employee" WHERE fullName IS NOT NULL AND TRIM(fullName) != ''
        `),
      ]);
      const partnerIdLookup = new Map();
      (partnerDirectoryRows || []).forEach((p) => {
        const key = String(p?.name || '').trim().toLowerCase();
        if (key && p?.id && !partnerIdLookup.has(key)) {
          partnerIdLookup.set(key, { id: String(p.id), type: p.ptype || null });
        }
      });
      const lockedFiscalYears = new Set(
        (lockedFiscalYearsRows || [])
          .map((r) => String(r?.from_year || '').trim())
          .filter((y) => /^\d{4}$/.test(y))
      );
      const lockedFiscalPeriods = new Set(
        (lockedFiscalPeriodsRows || [])
          .map((r) => String(r?.period_key || '').trim())
          .filter((p) => /^\d{4}-\d{2}$/.test(p))
      );
      const lockedYearsSqlList =
        lockedFiscalYears.size > 0
          ? Array.from(lockedFiscalYears)
              .map((y) => `'${y}'`)
              .join(', ')
          : '';
      const lockedPeriodsSqlList =
        lockedFiscalPeriods.size > 0
          ? Array.from(lockedFiscalPeriods)
              .map((p) => `'${p}'`)
              .join(', ')
          : '';
      const poMetaByCode = new Map();
      (poAccountMetaRows || []).forEach((r) => {
        if (r?.code) poMetaByCode.set(String(r.code).trim(), r);
      });
      const recordedReceiptVoucherCodes = new Set(
        (receiptVoucherRows || []).map((r) => String(r.voucher_code || '').trim()).filter(Boolean)
      );

      db.serialize(() => {
        db.run('PRAGMA foreign_keys = OFF');

        // Đảm bảo bảng Sổ nhật ký chung luôn tồn tại trước khi thao tác
        db.run(`
          CREATE TABLE IF NOT EXISTS accounting_journal_entries (
            id TEXT PRIMARY KEY,
            entry_number TEXT UNIQUE NOT NULL,
            entry_date TEXT NOT NULL,
            document_date TEXT,
            reference_code TEXT,
            source_module TEXT NOT NULL DEFAULT 'MANUAL',
            source_label TEXT,
            description TEXT NOT NULL,
            total_amount REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'posted',
            status_label TEXT NOT NULL DEFAULT 'Đã ghi sổ',
            created_by TEXT,
            posted_by TEXT,
            created_at TEXT DEFAULT (datetime('now', 'localtime')),
            updated_at TEXT DEFAULT (datetime('now', 'localtime'))
          )
        `);
        db.run(`
          CREATE TABLE IF NOT EXISTS accounting_journal_lines (
            id TEXT PRIMARY KEY,
            entry_id TEXT NOT NULL,
            line_number INTEGER NOT NULL DEFAULT 1,
            account_id TEXT NOT NULL,
            account_code TEXT NOT NULL,
            account_name TEXT NOT NULL,
            type TEXT NOT NULL,
            amount REAL NOT NULL DEFAULT 0,
            description TEXT,
            partner TEXT,
            partner_type TEXT,
            created_at TEXT DEFAULT (datetime('now', 'localtime')),
            FOREIGN KEY(entry_id) REFERENCES accounting_journal_entries(id) ON DELETE CASCADE
          )
        `);

        // 1. Xóa sạch các bút toán JE-% tự sinh cũ trong KỲ ĐANG MỞ (bảo vệ tuyệt đối bút toán MANUAL, các năm tài chính và các tháng đã khóa sổ)
        const lockedEntryClauses = [];
        if (lockedYearsSqlList) lockedEntryClauses.push(`substr(COALESCE(entry_date, ''), 1, 4) IN (${lockedYearsSqlList})`);
        if (lockedPeriodsSqlList) lockedEntryClauses.push(`substr(COALESCE(entry_date, ''), 1, 7) IN (${lockedPeriodsSqlList})`);
        const openPeriodFilterEntries = lockedEntryClauses.length > 0
          ? ` AND NOT (${lockedEntryClauses.join(' OR ')})`
          : '';
        const openPeriodFilterLines = lockedEntryClauses.length > 0
          ? ` AND entry_id NOT IN (SELECT id FROM accounting_journal_entries WHERE ${lockedEntryClauses.join(' OR ')})`
          : '';

        db.run(`
          DELETE FROM accounting_journal_lines
          WHERE (
            (id LIKE 'JE-%' OR entry_id LIKE 'JE-%')
            AND entry_id NOT IN (
              SELECT id FROM accounting_journal_entries WHERE source_module = 'MANUAL'
            )
            ${openPeriodFilterLines}
          )
             OR entry_id IN (
               SELECT id FROM accounting_journal_entries
               WHERE description LIKE '%cửa công trình%'
                  OR description LIKE '%cửa gỗ%'
                  OR description LIKE '%Gỗ sấy%'
             )
        `);

        db.run(`
          DELETE FROM accounting_journal_entries
          WHERE (id LIKE 'JE-%' AND COALESCE(source_module, '') != 'MANUAL'${openPeriodFilterEntries})
             OR description LIKE '%cửa công trình%'
             OR description LIKE '%cửa gỗ%'
             OR description LIKE '%Gỗ sấy%'
        `);

        // 2. Lấy danh sách các mã chứng từ gốc đã có sẵn trong Sổ nhật ký chung
        db.all(
          'SELECT entry_number, reference_code, entry_date, source_module, total_amount, description FROM accounting_journal_entries',
          [],
          (exErr, existingRows) => {
            const existingCodes = new Set();
            const existingPaymentCodes = new Set();
            const existingBillCodes = new Set();
            const existingOrderPrepaymentCodes = new Set();
            const existingOrderRevenueCodes = new Set();
            (existingRows || []).forEach((r) => {
              const eNum = String(r.entry_number || '').trim();
              const rCode = String(r.reference_code || '').trim();
              const desc = String(r.description || '').toLowerCase();
              const srcMod = String(r.source_module || '').toUpperCase();
              if (eNum) existingCodes.add(eNum);
              if (rCode) {
                if (rCode.startsWith('DBH-')) {
                  if (desc.includes('thu tiền') || desc.includes('ứng trước') || desc.includes('trả trước')) {
                    existingOrderPrepaymentCodes.add(rCode);
                  } else if (desc.includes('doanh thu') || desc.includes('công nợ')) {
                    existingOrderRevenueCodes.add(rCode);
                  } else {
                    existingCodes.add(rCode);
                  }
                } else if (rCode.startsWith('DH-') && srcMod === 'CASH') {
                  existingPaymentCodes.add(rCode);
                } else {
                  existingCodes.add(rCode);
                }
              }
            });

            let txStarted = false;
            db.serialize(() => {
            db.run('BEGIN IMMEDIATE', (txErr) => {
              if (!txErr) txStarted = true;
            });

            const rawInsertEntryStmt = db.prepare(`
              INSERT OR REPLACE INTO accounting_journal_entries (
                id, entry_number, entry_date, document_date, reference_code,
                source_module, source_label, description, total_amount,
                status, status_label, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', 'Đã ghi sổ', ?, ?, ?)
            `);
            rawInsertEntryStmt.on('error', (stmtErr) => {
              console.warn('⚠️ [journalSyncService] insertEntryStmt error:', stmtErr.message);
            });

            const rawInsertLineStmt = db.prepare(`
              INSERT OR REPLACE INTO accounting_journal_lines (
                id, entry_id, line_number, account_id, account_code,
                account_name, type, amount, description, partner,
                partner_id, partner_type, is_cit_deductible, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            `);
            rawInsertLineStmt.on('error', (stmtErr) => {
              console.warn('⚠️ [journalSyncService] insertLineStmt error:', stmtErr.message);
            });

            // Wrapper Open-Period Sync: chặn tuyệt đối ghi đè / chèn mới vào các năm tài chính đã chốt sổ
            const skippedLockedEntryIds = new Set();
            const insertEntryStmt = {
              run: (...args) => {
                const entryId = args[0];
                const entryDate = String(args[2] || '').trim();
                const entryYear = entryDate.slice(0, 4);
                const entryYm = entryDate.slice(0, 7);
                if (
                  (lockedFiscalYears.size > 0 && lockedFiscalYears.has(entryYear)) ||
                  (lockedFiscalPeriods.size > 0 && lockedFiscalPeriods.has(entryYm))
                ) {
                  if (entryId) skippedLockedEntryIds.add(entryId);
                  return;
                }
                return rawInsertEntryStmt.run(...args);
              },
              finalize: (...args) => rawInsertEntryStmt.finalize(...args),
            };
            const insertLineStmt = {
              run: (...args) => {
                const entryId = args[1];
                if (entryId && skippedLockedEntryIds.has(entryId)) return;
                // Chuẩn hóa đủ 13 tham số (tự động gắn partner_id, partner_type & is_cit_deductible)
                const base = args.slice(0, 10);
                while (base.length < 10) base.push(null);
                let partnerId = args.length > 10 ? args[10] : null;
                let partnerType = args.length > 11 ? args[11] : null;
                const isCitDeductible = args.length > 12 && args[12] !== undefined ? Number(args[12]) : 1;
                if (!partnerId && base[9]) {
                  const rawPartner = String(base[9]).trim();
                  const stripped = rawPartner.split('–')[0].split(' - ')[0].trim().toLowerCase();
                  const hit = partnerIdLookup.get(rawPartner.toLowerCase()) || partnerIdLookup.get(stripped);
                  if (hit) {
                    partnerId = hit.id;
                    partnerType = partnerType || hit.type;
                  }
                }
                return rawInsertLineStmt.run(...base, partnerId, partnerType, isCitDeductible);
              },
              finalize: (...args) => rawInsertLineStmt.finalize(...args),
            };

            let syncedCount = 0;

            // ==========================================
            // A. ĐỒNG BỘ CHỨNG TỪ ĐỐI SOÁT (DS-...), KHÁCH HÀNG TRẢ TRƯỚC & PHIẾU THU TỪ CÔNG NỢ PHẢI THU
            // ==========================================
            (receivables || []).forEach((rec) => {
              let entriesList = [];
              try {
                entriesList = JSON.parse(rec.entries_json || '[]');
              } catch {
                entriesList = [];
              }

              entriesList.forEach((ent, entIdx) => {
                const entCode = String(ent.code || '').trim();
                const entContractVal = Math.round(Number(ent.contractValue ?? ent.totalAmount ?? ent.amount) || 0);
                const isOpEnt =
                  ent.entryKind === 'opening' ||
                  Boolean(ent.isOpeningBalance) ||
                  entCode === 'Dư nợ đầu kỳ' ||
                  ['DK', 'SDDK', 'DNDK'].includes(entCode.toUpperCase());

                if (
                  entCode &&
                  !isOpEnt &&
                  entContractVal > 0 &&
                  !existingOrderRevenueCodes.has(entCode) &&
                  !existingCodes.has(`PKT-DT-${entCode}`)
                ) {
                  existingOrderRevenueCodes.add(entCode);
                  existingCodes.add(`PKT-DT-${entCode}`);
                  const eDate = normalizeDate(ent.date || ent.dueDate, entCode);
                  const eTime = String(ent.time || '09:00').trim();
                  const eCreatedStr = eTime.length === 5 ? `${eDate} ${eTime}:00` : `${eDate} ${eTime}`;
                  const revId = `JE-REC-REV-${entCode.replace(/[^a-zA-Z0-9-]/g, '')}-${entIdx}`;
                  const revDesc = ent.title || `Ghi nhận doanh thu bán hàng ${entCode} - ${rec.customer_name}`;

                  insertEntryStmt.run(
                    revId,
                    `PKT-DT-${entCode}`,
                    eDate,
                    eDate,
                    entCode,
                    'SALES',
                    'Bán hàng',
                    revDesc,
                    entContractVal,
                    'Kế toán tổng hợp',
                    eCreatedStr,
                    eCreatedStr
                  );

                  insertLineStmt.run(
                    `${revId}-L1`,
                    revId,
                    1,
                    '131',
                    '131',
                    'Phải thu của khách hàng',
                    'DEBIT',
                    entContractVal,
                    revDesc,
                    rec.customer_name
                  );

                  insertLineStmt.run(
                    `${revId}-L2`,
                    revId,
                    2,
                    '511',
                    '511',
                    'Doanh thu bán hàng và cung cấp dịch vụ',
                    'CREDIT',
                    entContractVal,
                    revDesc,
                    rec.customer_name
                  );

                  syncedCount++;
                }

                const subPayments = Array.isArray(ent.payments) ? ent.payments : [];

                subPayments.forEach((p, pIdx) => {
                  const pCode = String(p.code || p.receiptCode || '').trim();
                  if (!pCode || existingCodes.has(pCode)) return;

                  const isRecon =
                    p.txType === 'reconciliation' ||
                    p.isReconciliation ||
                    p.type === 'reconciliation' ||
                    pCode.startsWith('DS-');
                  const isReturnEntry =
                    !isRecon &&
                    (p.txType === 'return_deduction' ||
                      Boolean(p.isReturn) ||
                      p.type === 'return' ||
                      p.type === 'return_deduction' ||
                      pCode.startsWith('ERR-') ||
                      pCode.startsWith('WR-'));
                  const isNonCashAdj =
                    !isRecon &&
                    !isReturnEntry &&
                    (Boolean(p.isNonCash) ||
                      ['trade_discount', 'price_reduction', 'payment_discount', 'sales_bonus', 'discount', 'bonus', 'adjustment'].includes(
                        String(p.txType || '').toLowerCase()
                      ) ||
                      (p.debitAccount &&
                        !String(p.debitAccount).startsWith('111') &&
                        !String(p.debitAccount).startsWith('112')));
                  const isCustomerAdvance =
                    !isReturnEntry &&
                    !isNonCashAdj &&
                    (p.txType === 'advance' ||
                      ent.entryKind === 'advance' ||
                      Boolean(p.isAdvance || ent.isAdvance) ||
                      entCode.startsWith('UT-'));

                  const dbhMatch =
                    (entCode.startsWith('DBH-') ? entCode : '') ||
                    (pCode.startsWith('PT-DBH-') ? pCode.replace(/^PT-/, '') : '') ||
                    (String(p.title || '').match(/DBH-\d{8}-\d+/) || [])[0] ||
                    '';
                  if (dbhMatch && existingOrderPrepaymentCodes.has(dbhMatch) && isCustomerAdvance) return;

                  const pDate = normalizeDate(p.date || ent.date, pCode);
                  if (!isRecon && !isReturnEntry && !isNonCashAdj && !isCustomerAdvance && !recordedReceiptVoucherCodes.has(pCode) && pDate < '2026-11-11') return;

                  const rawAmt = Math.round(Number(p.amount ?? p.paidAmount) || 0);
                  const absAmt = Math.abs(rawAmt);
                  if (absAmt <= 0) return;

                  existingCodes.add(pCode);
                  if (dbhMatch && isCustomerAdvance) existingOrderPrepaymentCodes.add(dbhMatch);
                  const payEntryId = `JE-REC-${pCode.replace(/[^a-zA-Z0-9-]/g, '')}-${pIdx}`;
                  const pTime = String(p.time || ent.time || '09:00').trim();
                  const createdAtStr = pTime.length === 5 ? `${pDate} ${pTime}:00` : `${pDate} ${pTime}`;

                  if (isReturnEntry) {
                    const retAcc = String(p.debitAccount || '5213').trim() || '5213';
                    const retVat = Math.max(0, Math.round(Number(p.vatAmount || 0)));
                    const retNet = retVat > 0 && retVat < absAmt ? absAmt - retVat : absAmt;
                    const retDesc = p.title || `Giảm trừ doanh thu / công nợ do trả lại hàng theo ${pCode} - ${rec.customer_name}`;
                    insertEntryStmt.run(
                      payEntryId,
                      pCode,
                      pDate,
                      pDate,
                      entCode || pCode,
                      'SALES',
                      'Giảm trừ doanh thu',
                      retDesc,
                      absAmt,
                      p.accountant || rec.manager_name || 'Kế toán công nợ',
                      createdAtStr,
                      createdAtStr
                    );
                    insertLineStmt.run(
                      `${payEntryId}-L1`,
                      payEntryId,
                      1,
                      retAcc,
                      retAcc,
                      retAcc === '5212' ? 'Giảm giá hàng bán' : 'Hàng bán bị trả lại',
                      'DEBIT',
                      retNet,
                      retDesc,
                      rec.customer_name
                    );
                    if (retVat > 0 && retVat < absAmt) {
                      insertLineStmt.run(
                        `${payEntryId}-L2`,
                        payEntryId,
                        2,
                        '3331',
                        '3331',
                        'Thuế GTGT đầu ra điều chỉnh giảm',
                        'DEBIT',
                        retVat,
                        `Điều chỉnh giảm thuế GTGT - ${retDesc}`,
                        rec.customer_name
                      );
                    }
                    insertLineStmt.run(
                      `${payEntryId}-L3`,
                      payEntryId,
                      retVat > 0 && retVat < absAmt ? 3 : 2,
                      '131',
                      '131',
                      'Phải thu của khách hàng',
                      'CREDIT',
                      absAmt,
                      retDesc,
                      rec.customer_name
                    );
                    syncedCount++;
                  } else if (isNonCashAdj) {
                    const adjDebitMap = {
                      '5211': 'Chiết khấu thương mại',
                      '5212': 'Giảm giá hàng bán',
                      '5213': 'Hàng bán bị trả lại',
                      '635': 'Chi phí tài chính (Chiết khấu thanh toán)',
                      '641': 'Chi phí bán hàng (Thưởng / Hỗ trợ bán hàng)',
                      '811': 'Chi phí khác (Điều chỉnh công nợ)',
                    };
                    const defaultAccByTx =
                      p.txType === 'payment_discount'
                        ? '635'
                        : p.txType === 'sales_bonus'
                          ? '641'
                          : p.txType === 'price_reduction'
                            ? '5212'
                            : '5211';
                    const adjDebitAcc = String(p.debitAccount || defaultAccByTx).trim() || defaultAccByTx;
                    const adjDebitName = adjDebitMap[adjDebitAcc] || 'Chiết khấu thương mại / Giảm trừ doanh thu';
                    const adjVat = Math.max(0, Math.round(Number(p.vatAmount || 0)));
                    const adjNet = adjVat > 0 && adjVat < absAmt ? absAmt - adjVat : absAmt;
                    const invRefSuffix = p.adjustmentInvoiceNo ? ` (HĐĐC: ${p.adjustmentInvoiceNo})` : '';
                    const adjDesc = (p.title || `${p.typeLabel || adjDebitName} (${pCode}) - ${rec.customer_name}`) + invRefSuffix;
                    const isRevDed = adjDebitAcc.startsWith('521');

                    insertEntryStmt.run(
                      payEntryId,
                      pCode,
                      pDate,
                      pDate,
                      entCode || rec.code,
                      'SALES',
                      isRevDed ? 'Giảm trừ doanh thu' : 'Điều chỉnh công nợ',
                      adjDesc,
                      absAmt,
                      p.accountant || rec.manager_name || 'Kế toán công nợ',
                      createdAtStr,
                      createdAtStr
                    );
                    insertLineStmt.run(
                      `${payEntryId}-L1`,
                      payEntryId,
                      1,
                      adjDebitAcc,
                      adjDebitAcc,
                      adjDebitName,
                      'DEBIT',
                      adjNet,
                      adjDesc,
                      rec.customer_name
                    );
                    if (adjVat > 0 && adjVat < absAmt) {
                      insertLineStmt.run(
                        `${payEntryId}-L2`,
                        payEntryId,
                        2,
                        '3331',
                        '3331',
                        'Thuế GTGT đầu ra điều chỉnh giảm',
                        'DEBIT',
                        adjVat,
                        `Điều chỉnh giảm thuế GTGT - ${adjDesc}`,
                        rec.customer_name
                      );
                    }
                    insertLineStmt.run(
                      `${payEntryId}-L3`,
                      payEntryId,
                      adjVat > 0 && adjVat < absAmt ? 3 : 2,
                      '131',
                      '131',
                      'Phải thu của khách hàng',
                      'CREDIT',
                      absAmt,
                      adjDesc,
                      rec.customer_name
                    );
                    syncedCount++;
                  } else if (isRecon) {
                    const debitAcc = rawAmt >= 0 ? '811' : '131';
                    const debitName =
                      rawAmt >= 0 ? 'Chi phí khác (Điều chỉnh đối soát)' : 'Phải thu của khách hàng';
                    const creditAcc = rawAmt >= 0 ? '131' : '711';
                    const creditName =
                      rawAmt >= 0 ? 'Phải thu của khách hàng' : 'Thu nhập khác (Điều chỉnh đối soát)';

                    insertEntryStmt.run(
                      payEntryId,
                      pCode,
                      pDate,
                      pDate,
                      p.refVoucherCode || entCode || rec.code,
                      'RECONCILIATION',
                      'Đối soát công nợ',
                      p.title || `Đối soát công nợ chứng từ ${p.refVoucherCode || entCode} - KH: ${rec.customer_name}`,
                      absAmt,
                      rec.manager_name || 'Kế toán công nợ',
                      createdAtStr,
                      createdAtStr
                    );

                    insertLineStmt.run(
                      `${payEntryId}-L1`,
                      payEntryId,
                      1,
                      debitAcc,
                      debitAcc,
                      debitName,
                      'DEBIT',
                      absAmt,
                      p.title || `Đối soát công nợ chứng từ ${p.refVoucherCode || entCode}`,
                      rec.customer_name
                    );

                    insertLineStmt.run(
                      `${payEntryId}-L2`,
                      payEntryId,
                      2,
                      creditAcc,
                      creditAcc,
                      creditName,
                      'CREDIT',
                      absAmt,
                      p.title || `Đối soát công nợ chứng từ ${p.refVoucherCode || entCode}`,
                      rec.customer_name
                    );

                    syncedCount++;
                  } else {
                    const explicitDebit = String(p.debitAccount || '').trim();
                    const isNonCashRec =
                      Boolean(p.isNonCash) ||
                      p.txType === 'adjustment' ||
                      (explicitDebit !== '' && !explicitDebit.startsWith('111') && !explicitDebit.startsWith('112'));
                    const isCashRec =
                      !isNonCashRec &&
                      (explicitDebit === '1111' ||
                        String(p.method || '').toLowerCase().includes('tiền mặt'));
                    const recAccCode = isNonCashRec
                      ? explicitDebit || '811'
                      : isCashRec
                        ? '1111'
                        : '1121';
                    const recAccNameMap = {
                      '1111': 'Tiền Việt Nam (Tiền mặt quỹ)',
                      '1121': 'Tiền gửi ngân hàng (VND)',
                      '331': 'Phải trả cho người bán (Bù trừ công nợ)',
                      '521': 'Các khoản giảm trừ doanh thu',
                      '5211': 'Chiết khấu thương mại',
                      '5212': 'Hàng bán bị trả lại',
                      '635': 'Chi phí tài chính (Chênh lệch lỗ tỷ giá)',
                      '811': 'Chi phí khác (Điều chỉnh/Cân đối công nợ)',
                      '1388': 'Phải thu khác',
                    };
                    const recAccName = recAccNameMap[recAccCode] || `Tài khoản đối ứng (${recAccCode})`;
                    const entryDesc = isNonCashRec
                      ? p.title || `Đối trừ / Điều chỉnh công nợ KH - ${rec.customer_name}`
                      : isCustomerAdvance
                        ? p.title || `Thu tiền khách hàng trả trước (Ứng trước) - ${rec.customer_name}`
                        : p.title || `Thu tiền khách hàng - ${rec.customer_name}`;

                    insertEntryStmt.run(
                      payEntryId,
                      pCode,
                      pDate,
                      pDate,
                      entCode || rec.code,
                      isNonCashRec ? 'ADJUSTMENT' : 'SALES',
                      isNonCashRec ? 'Đối trừ / Điều chỉnh công nợ' : 'Bán hàng',
                      entryDesc,
                      absAmt,
                      rec.manager_name || 'Kế toán thanh toán',
                      createdAtStr,
                      createdAtStr
                    );

                    insertLineStmt.run(
                      `${payEntryId}-L1`,
                      payEntryId,
                      1,
                      recAccCode,
                      recAccCode,
                      recAccName,
                      'DEBIT',
                      absAmt,
                      entryDesc,
                      rec.customer_name
                    );

                    insertLineStmt.run(
                      `${payEntryId}-L2`,
                      payEntryId,
                      2,
                      '131',
                      '131',
                      isCustomerAdvance
                        ? 'Phải thu của khách hàng (Khách hàng ứng trước)'
                        : 'Phải thu của khách hàng',
                      'CREDIT',
                      absAmt,
                      isCustomerAdvance
                        ? `Khách hàng ${rec.customer_name} trả tiền trước / đặt cọc`
                        : `Thu hồi công nợ khách hàng ${rec.customer_name}`,
                      rec.customer_name
                    );

                    syncedCount++;
                  }
                });
              });
            });

            // ==========================================
            // B. ĐỒNG BỘ CHỨNG TỪ ĐỐI SOÁT (DS-...), ỨNG TRƯỚC NCC & PHIẾU CHI MỚI TỪ CÔNG NỢ PHẢI TRẢ
            // ==========================================
            (payables || []).forEach((pay) => {
              let entriesList = [];
              try {
                entriesList = JSON.parse(pay.entries_json || '[]');
              } catch {
                entriesList = [];
              }

              entriesList.forEach((pe, pIdx) => {
                const peCode = String(pe.code || '').trim();
                const isOpBill =
                  peCode === 'Dư nợ đầu kỳ' ||
                  peCode.toLowerCase().includes('dư nợ') ||
                  peCode.toLowerCase().includes('đầu kỳ') ||
                  String(pe.title || '').toLowerCase().includes('dư nợ đầu kỳ') ||
                  String(pe.title || '').toLowerCase().includes('nợ cũ');
                if (!peCode || isOpBill) return;

                const isRecon =
                  pe.isReconciliation ||
                  pe.type === 'reconciliation' ||
                  pe.voucherType === 'reconciliation' ||
                  peCode.startsWith('DS-');
                const peTitleLower = String(pe.title || '').toLowerCase();
                const isSupplierAdvance =
                  Boolean(pe.isAdvance) ||
                  peCode.startsWith('PC-LC-') ||
                  peCode.startsWith('PC-YCU-') ||
                  peCode.startsWith('PC-YCCHI-') ||
                  peCode.startsWith('PC-COC-') ||
                  peCode.startsWith('YCU-') ||
                  peTitleLower.includes('ứng trước') ||
                  peTitleLower.includes('تạm ứng') ||
                  peTitleLower.includes('tạm ứng') ||
                  peTitleLower.includes('đặt cọc');
                const isPayment =
                  !isRecon &&
                  !peCode.startsWith('DH-') &&
                  !peCode.startsWith('PO-') &&
                  (isSupplierAdvance ||
                    pe.type === 'payment' ||
                    pe.voucherType === 'payment' ||
                    pe.statusLabel === 'Đã chi tiền' ||
                    ((peCode.startsWith('PC-') || peCode.startsWith('UNC-')) && !Array.isArray(pe.items)));
                const isDeductionEntry =
                  !isRecon &&
                  !isPayment &&
                  (pe.type === 'deduction' || pe.voucherType === 'deduction' || Boolean(pe.isDeduction));
                const isPurchaseBill =
                  !isRecon &&
                  !isPayment &&
                  !isDeductionEntry &&
                  Number(pe.totalAmount || pe.amount || 0) > 0;

                const pDate = normalizeDate(pe.date || pe.dueDate, peCode);
                const peTime = String(pe.time || '08:30').trim();
                const peCreatedAtStr = peTime.length === 5 ? `${pDate} ${peTime}:00` : `${pDate} ${peTime}`;

                if (isPurchaseBill) {
                  if (existingBillCodes.has(peCode) || existingCodes.has(`PKT-MH-${peCode}`)) return;
                  const billAmt = Math.round(Number(pe.totalAmount || pe.amount) || 0);
                  if (billAmt <= 0) return;
                  existingBillCodes.add(peCode);
                  existingCodes.add(`PKT-MH-${peCode}`);
                  if (peCode.endsWith('-VC')) {
                    existingCodes.add(peCode);
                  }

                  const billEntryId = `JE-PAY-BILL-${peCode.replace(/[^a-zA-Z0-9-]/g, '')}-${pIdx}`;
                  const isTransporter = pay.partner_type === 'transporter';
                  const poBaseCode = peCode.replace(/-VC$/i, '');
                  const poMeta = poMetaByCode.get(peCode) || poMetaByCode.get(poBaseCode) || null;
                  const isMaterialPo = Boolean(
                    poMeta && Number(poMeta.materialVal || 0) > 0 && Number(poMeta.materialVal || 0) >= Number(poMeta.goodsVal || 0)
                  );

                  let debitAcc = '156';
                  let debitName = 'Hàng hóa';
                  if (isTransporter) {
                    if (peCode.endsWith('-VC') && poMeta) {
                      // Chi phí vận chuyển hàng mua nhập kho -> vốn hóa vào 1521/156 theo TT 99/2025
                      debitAcc = isMaterialPo ? '1521' : '156';
                      debitName = isMaterialPo ? 'Nguyên liệu, vật liệu (Chi phí thu mua)' : 'Hàng hóa (Chi phí thu mua)';
                    } else {
                      debitAcc = '641';
                      debitName = 'Chi phí bán hàng (Vận chuyển)';
                    }
                  } else if (isMaterialPo) {
                    debitAcc = '1521';
                    debitName = 'Nguyên liệu, vật liệu';
                  }

                  const vatRate = !isTransporter ? Math.min(100, Math.max(0, Number(poMeta?.vat) || 0)) : 0;
                  const netBillAmt = vatRate > 0 ? Math.round(billAmt / (1 + vatRate / 100)) : billAmt;
                  const vatBillAmt = vatRate > 0 ? Math.max(0, billAmt - netBillAmt) : 0;
                  const billTitle = pe.title || `Mua hàng nhập kho theo đơn ${peCode} - NCC: ${pay.supplier_name}`;

                  insertEntryStmt.run(
                    billEntryId,
                    `PKT-MH-${peCode}`,
                    pDate,
                    pDate,
                    peCode,
                    'LOGISTICS',
                    'Kho vận & Mua hàng',
                    billTitle,
                    billAmt,
                    pay.accountant || 'Kế toán công nợ',
                    peCreatedAtStr,
                    peCreatedAtStr
                  );

                  insertLineStmt.run(
                    `${billEntryId}-L1`,
                    billEntryId,
                    1,
                    debitAcc,
                    debitAcc,
                    debitName,
                    'DEBIT',
                    netBillAmt,
                    billTitle,
                    pay.supplier_name
                  );

                  let creditLineNum = 2;
                  if (vatBillAmt > 0) {
                    insertLineStmt.run(
                      `${billEntryId}-LVAT`,
                      billEntryId,
                      2,
                      '1331',
                      '1331',
                      'Thuế GTGT được khấu trừ của hàng hóa, dịch vụ',
                      'DEBIT',
                      vatBillAmt,
                      `Thuế GTGT đầu vào (${vatRate}%) đơn ${peCode}`,
                      pay.supplier_name
                    );
                    creditLineNum = 3;
                  }

                  insertLineStmt.run(
                    `${billEntryId}-L2`,
                    billEntryId,
                    creditLineNum,
                    '331',
                    '331',
                    'Phải trả cho người bán (Nhà cung cấp)',
                    'CREDIT',
                    billAmt,
                    billTitle,
                    pay.supplier_name
                  );

                  syncedCount++;

                  if (peCode.startsWith('PC-') && !existingPaymentCodes.has(peCode) && !existingCodes.has(peCode)) {
                    const pcPaidVal = Math.round(Number(pe.actualPaidAmount || pe.paidAmount) || billAmt);
                    existingPaymentCodes.add(peCode);
                    existingCodes.add(peCode);
                    const disbEntryId = `JE-PAY-DISB-${peCode.replace(/[^a-zA-Z0-9-]/g, '')}-${pIdx}`;
                    const payTitle = pe.title || `Thanh toán NCC - ${pay.supplier_name}`;
                    insertEntryStmt.run(
                      disbEntryId,
                      peCode,
                      pDate,
                      pDate,
                      peCode,
                      'CASH',
                      'Quỹ và Ngân hàng',
                      payTitle,
                      pcPaidVal,
                      pay.accountant || 'Kế toán thanh toán',
                      peCreatedAtStr,
                      peCreatedAtStr
                    );
                    insertLineStmt.run(
                      `${disbEntryId}-L1`,
                      disbEntryId,
                      1,
                      '331',
                      '331',
                      'Phải trả cho người bán (Nhà cung cấp)',
                      'DEBIT',
                      pcPaidVal,
                      payTitle,
                      pay.supplier_name
                    );
                    insertLineStmt.run(
                      `${disbEntryId}-L2`,
                      disbEntryId,
                      2,
                      '1121',
                      '1121',
                      'Tiền gửi ngân hàng (VND)',
                      'CREDIT',
                      pcPaidVal,
                      `Chuyển khoản ngân hàng thanh toán cho ${pay.supplier_name}`,
                      pay.supplier_name
                    );
                    syncedCount++;
                  }
                  return;
                }

                const isPayableAdjustment =
                  Boolean(pe.isNonCash) ||
                  pe.entryKind === 'adjustment' ||
                  ['trade_discount', 'payment_discount', 'supplier_bonus', 'discount', 'bonus', 'adjustment'].includes(
                    String(pe.txType || '').toLowerCase()
                  );

                if (isPayableAdjustment) {
                  if (existingCodes.has(peCode)) return;
                  const adjAmt = Math.round(Number(pe.paidAmount ?? pe.amount ?? pe.totalAmount) || 0);
                  if (adjAmt <= 0) return;
                  existingCodes.add(peCode);
                  const adjEntryId = `JE-PAY-ADJ-${peCode.replace(/[^a-zA-Z0-9-]/g, '')}-${pIdx}`;
                  const adjCreditMap = {
                    '632': 'Giá vốn hàng bán (Chiết khấu thương mại NCC)',
                    '156': 'Hàng hóa (Giảm giá hàng mua / Trả lại)',
                    '1521': 'Nguyên liệu, vật liệu (Giảm giá mua / Trả lại)',
                    '515': 'Doanh thu hoạt động tài chính (Chiết khấu thanh toán)',
                    '711': 'Thu nhập khác (Thưởng / Hỗ trợ từ NCC)',
                  };
                  const defaultCreditByTx =
                    pe.txType === 'payment_discount'
                      ? '515'
                      : pe.txType === 'supplier_bonus' || pe.txType === 'bonus'
                        ? '711'
                        : pe.txType === 'return_deduction'
                          ? '156'
                          : '632';
                  const adjCreditAcc = String(pe.creditAccount || defaultCreditByTx).trim() || defaultCreditByTx;
                  const adjCreditName = adjCreditMap[adjCreditAcc] || 'Giảm trừ công nợ nhà cung cấp';
                  const adjVat = Math.max(0, Math.round(Number(pe.vatAmount || 0)));
                  const adjNet = adjVat > 0 && adjVat < adjAmt ? adjAmt - adjVat : adjAmt;
                  const invRefSuffix = pe.adjustmentInvoiceNo ? ` (HĐĐC: ${pe.adjustmentInvoiceNo})` : '';
                  const adjTitle = (pe.title || `${pe.typeLabel || adjCreditName} (${peCode}) - ${pay.supplier_name}`) + invRefSuffix;

                  insertEntryStmt.run(
                    adjEntryId,
                    peCode,
                    pDate,
                    pDate,
                    pe.refVoucherCode || pay.code,
                    'PURCHASE',
                    'Điều chỉnh công nợ NCC',
                    adjTitle,
                    adjAmt,
                    pe.accountant || pay.accountant || 'Kế toán công nợ',
                    peCreatedAtStr,
                    peCreatedAtStr
                  );
                  insertLineStmt.run(
                    `${adjEntryId}-L1`,
                    adjEntryId,
                    1,
                    '331',
                    '331',
                    'Phải trả cho người bán (Nhà cung cấp)',
                    'DEBIT',
                    adjAmt,
                    adjTitle,
                    pay.supplier_name
                  );
                  insertLineStmt.run(
                    `${adjEntryId}-L2`,
                    adjEntryId,
                    2,
                    adjCreditAcc,
                    adjCreditAcc,
                    adjCreditName,
                    'CREDIT',
                    adjNet,
                    adjTitle,
                    pay.supplier_name
                  );
                  if (adjVat > 0 && adjVat < adjAmt) {
                    insertLineStmt.run(
                      `${adjEntryId}-L3`,
                      adjEntryId,
                      3,
                      '1331',
                      '1331',
                      'Thuế GTGT đầu vào điều chỉnh giảm',
                      'CREDIT',
                      adjVat,
                      `Điều chỉnh giảm thuế GTGT đầu vào - ${adjTitle}`,
                      pay.supplier_name
                    );
                  }
                  syncedCount++;
                  return;
                }

                if (isDeductionEntry) {
                  if (existingCodes.has(peCode)) return;
                  const dedAmt = Math.round(Number(pe.paidAmount ?? pe.amount ?? pe.totalAmount) || 0);
                  if (dedAmt <= 0) return;
                  existingCodes.add(peCode);
                  const dedEntryId = `JE-PAY-DED-${peCode.replace(/[^a-zA-Z0-9-]/g, '')}-${pIdx}`;
                  const dedTitle = pe.title || `Khấu trừ công nợ nhà cung cấp do hàng lỗi (${peCode}) - ${pay.supplier_name}`;
                  insertEntryStmt.run(
                    dedEntryId,
                    peCode,
                    pDate,
                    pDate,
                    pe.refVoucherCode || pay.code,
                    'LOGISTICS',
                    'Kho vận & Mua hàng',
                    dedTitle,
                    dedAmt,
                    pay.accountant || 'Kế toán công nợ',
                    peCreatedAtStr,
                    peCreatedAtStr
                  );
                  insertLineStmt.run(
                    `${dedEntryId}-L1`,
                    dedEntryId,
                    1,
                    '331',
                    '331',
                    'Phải trả cho người bán (Nhà cung cấp)',
                    'DEBIT',
                    dedAmt,
                    dedTitle,
                    pay.supplier_name
                  );
                  insertLineStmt.run(
                    `${dedEntryId}-L2`,
                    dedEntryId,
                    2,
                    '156',
                    '156',
                    'Hàng hóa (Giảm trừ hàng lỗi)',
                    'CREDIT',
                    dedAmt,
                    dedTitle,
                    pay.supplier_name
                  );
                  syncedCount++;
                } else if (isRecon) {
                  if (existingCodes.has(peCode)) return;
                  const rawDelta = Math.round(
                    Number(pe.paidAmount ?? pe.amount ?? pe.totalAmount) || 0
                  );
                  const absDelta = Math.abs(rawDelta);
                  if (absDelta <= 0) return;
                  existingCodes.add(peCode);

                  const reconEntryId = `JE-PAY-RECON-${peCode.replace(/[^a-zA-Z0-9-]/g, '')}-${pIdx}`;
                  const refVchUpper = String(pe.refVoucherCode || '').toUpperCase();
                  const isPoAdjustment = refVchUpper.startsWith('DH-') || refVchUpper.startsWith('PO-');
                  const debitAcc = rawDelta >= 0 ? '331' : isPoAdjustment ? '1521' : '811';
                  const debitName =
                    rawDelta >= 0
                      ? 'Phải trả cho người bán (Nhà cung cấp)'
                      : isPoAdjustment
                        ? 'Nguyên liệu, vật liệu (Điều chỉnh đơn mua hàng)'
                        : 'Chi phí khác (Điều chỉnh đối soát)';
                  const creditAcc = rawDelta >= 0 ? (isPoAdjustment ? '1521' : '711') : '331';
                  const creditName =
                    rawDelta >= 0
                      ? isPoAdjustment
                        ? 'Nguyên liệu, vật liệu (Điều chỉnh đơn mua hàng)'
                        : 'Thu nhập khác (Điều chỉnh đối soát)'
                      : 'Phải trả cho người bán (Nhà cung cấp)';

                  insertEntryStmt.run(
                    reconEntryId,
                    peCode,
                    pDate,
                    pDate,
                    pe.refVoucherCode || pay.code,
                    'RECONCILIATION',
                    'Đối soát công nợ',
                    pe.title || `Đối soát công nợ chứng từ ${pe.refVoucherCode || pay.code} - NCC: ${pay.supplier_name}`,
                    absDelta,
                    pay.accountant || 'Kế toán công nợ',
                    peCreatedAtStr,
                    peCreatedAtStr
                  );

                  insertLineStmt.run(
                    `${reconEntryId}-L1`,
                    reconEntryId,
                    1,
                    debitAcc,
                    debitAcc,
                    debitName,
                    'DEBIT',
                    absDelta,
                    pe.title || `Đối soát công nợ chứng từ ${pe.refVoucherCode || pay.code}`,
                    pay.supplier_name
                  );

                  insertLineStmt.run(
                    `${reconEntryId}-L2`,
                    reconEntryId,
                    2,
                    creditAcc,
                    creditAcc,
                    creditName,
                    'CREDIT',
                    absDelta,
                    pe.title || `Đối soát công nợ chứng từ ${pe.refVoucherCode || pay.code}`,
                    pay.supplier_name
                  );

                  syncedCount++;
                } else if (isPayment) {
                  if (existingCodes.has(peCode)) return;
                  const pAmount = Math.round(
                    Number(pe.paidAmount || pe.totalAmount || pe.amount) || 0
                  );
                  if (pAmount <= 0) return;
                  existingCodes.add(peCode);

                  const disbEntryId = `JE-PAY-DISB-${peCode.replace(/[^a-zA-Z0-9-]/g, '')}-${pIdx}`;
                  const explicitCredit = String(pe.creditAccount || '').trim();
                  const isNonCashPay =
                    Boolean(pe.isNonCash) ||
                    pe.txType === 'adjustment' ||
                    (explicitCredit !== '' && !explicitCredit.startsWith('111') && !explicitCredit.startsWith('112'));
                  const isCashPay =
                    !isNonCashPay &&
                    (explicitCredit === '1111' ||
                      String(pe.paymentMethod || '').toLowerCase().includes('tiền mặt'));
                  const payAccCode = isNonCashPay
                    ? explicitCredit || '711'
                    : isCashPay
                      ? '1111'
                      : '1121';
                  const payAccNameMap = {
                    '1111': 'Tiền Việt Nam (Tiền mặt quỹ)',
                    '1121': 'Tiền gửi ngân hàng (VND)',
                    '131': 'Phải thu của khách hàng (Bù trừ công nợ)',
                    '711': 'Thu nhập khác (Đối trừ TS / Giảm trừ NCC)',
                    '1521': 'Nguyên liệu, vật liệu (Điều chỉnh giá nhập)',
                    '156': 'Hàng hóa (Điều chỉnh giá nhập)',
                    '515': 'Doanh thu hoạt động tài chính (Lãi tỷ giá)',
                    '635': 'Chi phí tài chính (Lỗ tỷ giá)',
                    '3388': 'Phải trả, phải nộp khác',
                    '3411': 'Các khoản đi vay (Thẻ tín dụng DN)',
                  };
                  const payAccName = payAccNameMap[payAccCode] || `Tài khoản đối ứng (${payAccCode})`;
                  const payTitle = isNonCashPay
                    ? pe.title || `Đối trừ / Điều chỉnh công nợ NCC - ${pay.supplier_name}`
                    : isSupplierAdvance
                      ? pe.title || `Ứng trước / Đặt cọc cho nhà cung cấp - ${pay.supplier_name}`
                      : pe.title || `Thanh toán NCC - ${pay.supplier_name}`;

                  insertEntryStmt.run(
                    disbEntryId,
                    peCode,
                    pDate,
                    pDate,
                    pe.refVoucherCode || peCode,
                    isNonCashPay ? 'ADJUSTMENT' : 'CASH',
                    isNonCashPay ? 'Đối trừ / Điều chỉnh công nợ' : 'Quỹ và Ngân hàng',
                    payTitle,
                    pAmount,
                    pay.accountant || 'Kế toán thanh toán',
                    peCreatedAtStr,
                    peCreatedAtStr
                  );

                  insertLineStmt.run(
                    `${disbEntryId}-L1`,
                    disbEntryId,
                    1,
                    '331',
                    '331',
                    isSupplierAdvance
                      ? 'Phải trả cho người bán (Ứng trước cho nhà cung cấp)'
                      : 'Phải trả cho người bán (Nhà cung cấp)',
                    'DEBIT',
                    pAmount,
                    payTitle,
                    pay.supplier_name
                  );

                  insertLineStmt.run(
                    `${disbEntryId}-L2`,
                    disbEntryId,
                    2,
                    payAccCode,
                    payAccCode,
                    payAccName,
                    'CREDIT',
                    pAmount,
                    payAccCode === '1111'
                      ? `Chi tiền mặt thanh toán / ứng trước cho ${pay.supplier_name}`
                      : `Chuyển khoản ngân hàng thanh toán / ứng trước cho ${pay.supplier_name}`,
                    pay.supplier_name
                  );

                  syncedCount++;
                }
              });
            });

            // ==========================================
            // C. ĐỒNG BỘ TRỰC TIẾP TỪ BẢNG Debt CHO CÁC CHỨNG TỪ ĐỐI SOÁT (DS-...) CHƯA NẰM TRONG SUBLEDGER
            // ==========================================
            (dsDebts || []).forEach((d, dIdx) => {
              const dsCode = String(d.referenceId || '').trim();
              if (!dsCode || existingCodes.has(dsCode)) return;

              const rawDelta = Math.round(Number(d.paidAmount) || 0);
              const absDelta = Math.abs(rawDelta);
              if (absDelta <= 0) return;

              existingCodes.add(dsCode);
              const rawDesc = String(d.description || '');
              const cleanTitle = rawDesc.split('\n')[0].trim();
              let reconMeta = null;
              if (rawDesc.includes('[RECON_META]:')) {
                try {
                  reconMeta = JSON.parse(rawDesc.split('[RECON_META]:')[1].trim());
                } catch {}
              }
              const refVch = reconMeta?.refVoucherCode || dsCode;
              const pDate = normalizeDate(reconMeta?.date || '', dsCode);
              const dsTime = String(reconMeta?.time || '09:00').trim();
              const dsCreatedAtStr = dsTime.length === 5 ? `${pDate} ${dsTime}:00` : `${pDate} ${dsTime}`;
              const isRecType = d.type === 'RECEIVABLE' || d.type === 'phai-thu';
              const entryId = `JE-DS-DEBT-${dsCode.replace(/[^a-zA-Z0-9-]/g, '')}-${dIdx}`;

              const debitAcc = isRecType
                ? rawDelta >= 0 ? '811' : '131'
                : rawDelta >= 0 ? '331' : '811';
              const debitName =
                debitAcc === '811'
                  ? 'Chi phí khác (Điều chỉnh đối soát)'
                  : debitAcc === '131'
                    ? 'Phải thu của khách hàng'
                    : 'Phải trả cho người bán (Nhà cung cấp)';
              const creditAcc = isRecType
                ? rawDelta >= 0 ? '131' : '711'
                : rawDelta >= 0 ? '711' : '331';
              const creditName =
                creditAcc === '711'
                  ? 'Thu nhập khác (Điều chỉnh đối soát)'
                  : creditAcc === '131'
                    ? 'Phải thu của khách hàng'
                    : 'Phải trả cho người bán (Nhà cung cấp)';
              const partnerName = d.partnerName || 'Đối tác';

              insertEntryStmt.run(
                entryId,
                dsCode,
                pDate,
                pDate,
                refVch,
                'RECONCILIATION',
                'Đối soát công nợ',
                cleanTitle || `Đối soát công nợ chứng từ ${refVch} - ${partnerName}`,
                absDelta,
                'Kế toán công nợ',
                dsCreatedAtStr,
                dsCreatedAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                debitAcc,
                debitAcc,
                debitName,
                'DEBIT',
                absDelta,
                cleanTitle || `Đối soát công nợ chứng từ ${refVch}`,
                partnerName
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                creditAcc,
                creditAcc,
                creditName,
                'CREDIT',
                absDelta,
                cleanTitle || `Đối soát công nợ chứng từ ${refVch}`,
                partnerName
              );

              syncedCount++;
            });

            // ==========================================
            // D. ĐỒNG BỘ CHI TẠM ỨNG NHÂN VIÊN & QUYẾT TOÁN HOÀN TẠM ỨNG (TK 141)
            // ==========================================
            const syncedAdvanceRefs = new Set();

            (advVouchers || []).forEach((v, idx) => {
              const vCode = String(v.voucher_code || '').trim();
              const refCode = String(v.reference_code || vCode).trim();
              if (!vCode || existingCodes.has(vCode) || (refCode && existingCodes.has(refCode))) return;
              const amt = Math.round(Number(v.amount) || 0);
              if (amt <= 0) return;

              existingCodes.add(vCode);
              if (refCode) {
                existingCodes.add(refCode);
                syncedAdvanceRefs.add(refCode);
              }

              const pDate = normalizeDate(v.date, '');
              const createdAtStr = v.created_at && String(v.created_at).includes('-')
                ? String(v.created_at)
                : `${pDate} 10:00:00`;
              const isCash =
                v.credit_account === '1111' ||
                String(v.payment_method || '').toLowerCase().includes('tiền mặt') ||
                v.payment_method === 'cash';
              const creditAcc = isCash ? '1111' : '1121';
              const creditName = isCash ? 'Tiền Việt Nam (Tiền mặt quỹ)' : 'Tiền gửi ngân hàng (VND)';
              const partnerName = v.partner_name || 'Cán bộ nhân viên';
              const cleanReason = String(v.reason || '').replace(/^Thời hạn hoàn ứng.*$/i, '').trim();
              const desc = cleanReason
                ? `Chi tạm ứng nhân viên ${partnerName} (${refCode}): ${cleanReason}`
                : `Chi tạm ứng nhân viên ${partnerName} theo phiếu ${refCode}`;
              const entryId = `JE-ADV-VCH-${vCode.replace(/[^a-zA-Z0-9-]/g, '')}-${idx}`;

              insertEntryStmt.run(
                entryId,
                `PKT-TU-${vCode}`,
                pDate,
                pDate,
                refCode || vCode,
                'ADVANCE',
                'Tạm ứng & Hoàn ứng',
                desc,
                amt,
                v.accountant || v.cashier || 'Kế toán thanh toán',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                '141',
                '141',
                'Tạm ứng',
                'DEBIT',
                amt,
                desc,
                partnerName
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                creditAcc,
                creditAcc,
                creditName,
                'CREDIT',
                amt,
                isCash ? `Chi tiền mặt tạm ứng cho ${partnerName}` : `Chuyển khoản chi tạm ứng cho ${partnerName}`,
                partnerName
              );

              syncedCount++;
            });

            (advOrders || []).forEach((ord, idx) => {
              const refCode = String(ord.ref_code || ord.order_code || '').trim();
              const vCode = String(ord.voucher_id || `PC-${ord.order_code}`).trim();
              if (
                existingCodes.has(vCode) ||
                existingCodes.has(refCode) ||
                syncedAdvanceRefs.has(refCode)
              ) {
                return;
              }
              const amt = Math.round(Number(ord.amount) || 0);
              if (amt <= 0) return;

              existingCodes.add(vCode);
              if (refCode) existingCodes.add(refCode);

              const pDate = normalizeDate(ord.executed_date || ord.due_date || ord.approved_date, '');
              const createdAtStr = `${pDate} 10:15:00`;
              const isCash =
                ord.payment_method === 'cash' ||
                String(ord.payment_method || '').toLowerCase().includes('tiền mặt');
              const creditAcc = isCash ? '1111' : '1121';
              const creditName = isCash ? 'Tiền Việt Nam (Tiền mặt quỹ)' : 'Tiền gửi ngân hàng (VND)';
              const partnerName = ord.beneficiary_name || 'Cán bộ nhân viên';
              const desc = `Chi tạm ứng nhân viên ${partnerName} (${refCode}) - ${ord.purpose || ord.title || 'Tạm ứng công tác phí'}`;
              const entryId = `JE-ADV-ORD-${vCode.replace(/[^a-zA-Z0-9-]/g, '')}-${idx}`;

              insertEntryStmt.run(
                entryId,
                `PKT-TU-${vCode}`,
                pDate,
                pDate,
                refCode || vCode,
                'ADVANCE',
                'Tạm ứng & Hoàn ứng',
                desc,
                amt,
                ord.executed_by || 'Kế toán thanh toán',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                '141',
                '141',
                'Tạm ứng',
                'DEBIT',
                amt,
                desc,
                partnerName
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                creditAcc,
                creditAcc,
                creditName,
                'CREDIT',
                amt,
                isCash ? `Chi tiền mặt tạm ứng cho ${partnerName}` : `Chuyển khoản chi tạm ứng cho ${partnerName}`,
                partnerName
              );

              syncedCount++;
            });

            (advSettlements || []).forEach((s, idx) => {
              const sCode = `QT-${s.advance_code || s.id}`;
              if (existingCodes.has(sCode)) return;
              const actualSpent = Math.round(Number(s.actual_spent) || 0);
              if (actualSpent <= 0) return;

              existingCodes.add(sCode);
              const pDate = normalizeDate(s.approved_date, '');
              const createdAtStr = `${pDate} 15:00:00`;
              const partnerName = s.employee_name || 'Cán bộ nhân viên';
              const desc = `Quyết toán hoàn tạm ứng ${s.advance_code || ''} - ${partnerName}: ${s.purpose || 'Hoàn ứng chi phí'}`;
              const entryId = `JE-ADV-SET-${sCode.replace(/[^a-zA-Z0-9-]/g, '')}-${idx}`;

              insertEntryStmt.run(
                entryId,
                `PKT-${sCode}`,
                pDate,
                pDate,
                s.advance_code || sCode,
                'ADVANCE',
                'Tạm ứng & Hoàn ứng',
                desc,
                actualSpent,
                s.approver || 'Kế toán thanh toán',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                '642',
                '642',
                'Chi phí quản lý doanh nghiệp',
                'DEBIT',
                actualSpent,
                desc,
                partnerName
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                '141',
                '141',
                'Tạm ứng',
                'CREDIT',
                actualSpent,
                `Kết chuyển hoàn tạm ứng nhân viên ${partnerName} (${s.advance_code || ''})`,
                partnerName
              );

              syncedCount++;
            });

            // ==========================================
            // E. ĐỒNG BỘ ỨNG TRƯỚC CHO NHÀ CUNG CẤP / ĐẶT CỌC MUA HÀNG (TK 331)
            // ==========================================
            (suppOrders || []).forEach((ord, idx) => {
              const vCode = String(ord.voucher_id || `PC-${ord.order_code}`).trim();
              const refCode = String(ord.ref_code || ord.order_code || vCode).trim();
              if (existingCodes.has(vCode) || existingCodes.has(refCode)) return;
              const amt = Math.round(Number(ord.amount) || 0);
              if (amt <= 0) return;

              existingCodes.add(vCode);
              const pDate = normalizeDate(ord.executed_date || ord.due_date || ord.approved_date, vCode);
              const createdAtStr = `${pDate} 09:30:00`;
              const isCash =
                ord.payment_method === 'cash' ||
                String(ord.payment_method || '').toLowerCase().includes('tiền mặt');
              const creditAcc = isCash ? '1111' : '1121';
              const creditName = isCash ? 'Tiền Việt Nam (Tiền mặt quỹ)' : 'Tiền gửi ngân hàng (VND)';
              const partnerName = ord.beneficiary_name || 'Nhà cung cấp';
              const isAdvanceOrDeposit =
                ord.ref_type === 'advance_supplier' ||
                ord.ref_type === 'purchase_order_deposit' ||
                refCode.startsWith('YCU-') ||
                String(ord.order_code || '').startsWith('LC-COC-');
              const desc = isAdvanceOrDeposit
                ? `Ứng trước / Đặt cọc cho nhà cung cấp ${partnerName} (${refCode}) - ${ord.purpose || ord.title || ''}`
                : ord.title || `Thanh toán nhà cung cấp ${partnerName} (${refCode})`;
              const entryId = `JE-SUPP-ORD-${vCode.replace(/[^a-zA-Z0-9-]/g, '')}-${idx}`;

              insertEntryStmt.run(
                entryId,
                vCode,
                pDate,
                pDate,
                refCode,
                'CASH',
                'Quỹ và Ngân hàng',
                desc,
                amt,
                ord.executed_by || 'Kế toán thanh toán',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                '331',
                '331',
                isAdvanceOrDeposit
                  ? 'Phải trả cho người bán (Ứng trước cho nhà cung cấp)'
                  : 'Phải trả cho người bán (Nhà cung cấp)',
                'DEBIT',
                amt,
                desc,
                partnerName
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                creditAcc,
                creditAcc,
                creditName,
                'CREDIT',
                amt,
                isCash
                  ? `Chi tiền mặt ứng trước / thanh toán cho NCC ${partnerName}`
                  : `Chuyển khoản ngân hàng ứng trước / thanh toán cho NCC ${partnerName}`,
                partnerName
              );

              syncedCount++;
            });

            (suppVouchers || []).forEach((v, idx) => {
              const vCode = String(v.voucher_code || '').trim();
              const refCode = String(v.reference_code || vCode).trim();
              if (!vCode || existingCodes.has(vCode) || existingCodes.has(refCode)) return;
              const amt = Math.round(Number(v.amount) || 0);
              if (amt <= 0) return;

              existingCodes.add(vCode);
              const pDate = normalizeDate(v.date, vCode);
              const createdAtStr = `${pDate} 09:45:00`;
              const isCash =
                v.credit_account === '1111' ||
                String(v.payment_method || '').toLowerCase().includes('tiền mặt') ||
                v.payment_method === 'cash';
              const creditAcc = isCash ? '1111' : '1121';
              const creditName = isCash ? 'Tiền Việt Nam (Tiền mặt quỹ)' : 'Tiền gửi ngân hàng (VND)';
              const partnerName = v.partner_name || 'Nhà cung cấp';
              const desc = v.reason || `Ứng trước / Thanh toán cho nhà cung cấp ${partnerName} (${vCode})`;
              const entryId = `JE-SUPP-VCH-${vCode.replace(/[^a-zA-Z0-9-]/g, '')}-${idx}`;

              insertEntryStmt.run(
                entryId,
                vCode,
                pDate,
                pDate,
                refCode,
                'CASH',
                'Quỹ và Ngân hàng',
                desc,
                amt,
                v.accountant || 'Kế toán thanh toán',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                '331',
                '331',
                'Phải trả cho người bán (Nhà cung cấp)',
                'DEBIT',
                amt,
                desc,
                partnerName
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                creditAcc,
                creditAcc,
                creditName,
                'CREDIT',
                amt,
                isCash
                  ? `Chi tiền mặt cho NCC ${partnerName}`
                  : `Chuyển khoản ngân hàng cho NCC ${partnerName}`,
                partnerName
              );

              syncedCount++;
            });

            // Đồng bộ các khoản ứng trước / đặt cọc trên đơn mua hàng trong bảng Debt (예: DH-20260807-0003) chưa có bút toán
            (prepaidPoDebts || []).forEach((d, idx) => {
              const refCode = String(d.referenceId || '').trim();
              if (!refCode || existingPaymentCodes.has(refCode) || existingCodes.has(`PKT-UNC-${refCode}`)) return;
              const paidAmt = Math.round(Number(d.paidAmount) || 0);
              if (paidAmt <= 0) return;

              existingPaymentCodes.add(refCode);
              existingCodes.add(`PKT-UNC-${refCode}`);
              const pDate = normalizeDate('', refCode);
              const createdAtStr = `${pDate} 09:15:00`;
              const partnerName = d.partnerName || 'Nhà cung cấp';
              const isAdvanceDeposit = paidAmt < Math.round(Number(d.amount) || 0);
              const desc = isAdvanceDeposit
                ? `Ứng trước / Đặt cọc tiền hàng cho NCC ${partnerName} theo đơn ${refCode}`
                : `Thanh toán NCC - ${partnerName} (${refCode})`;
              const entryId = `JE-PO-PREP-${refCode.replace(/[^a-zA-Z0-9-]/g, '')}-${idx}`;

              insertEntryStmt.run(
                entryId,
                `PKT-UNC-${refCode}`,
                pDate,
                pDate,
                refCode,
                'CASH',
                'Quỹ và Ngân hàng',
                desc,
                paidAmt,
                'Kế toán thanh toán',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                '331',
                '331',
                isAdvanceDeposit
                  ? 'Phải trả cho người bán (Ứng trước cho nhà cung cấp)'
                  : 'Phải trả cho người bán (Nhà cung cấp)',
                'DEBIT',
                paidAmt,
                desc,
                partnerName
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                '1121',
                '1121',
                'Tiền gửi ngân hàng (VND)',
                'CREDIT',
                paidAmt,
                `Chuyển khoản ứng trước / thanh toán đơn mua hàng ${refCode} cho ${partnerName}`,
                partnerName
              );

              syncedCount++;
            });

            // ==========================================
            // F. ĐỒNG BỘ KHÁCH HÀNG TRẢ TIỀN TRƯỚC / ỨNG TRƯỚC TIỀN HÀNG (PaymentNotification & SaleOrder.daThanhToan > 0)
            // ==========================================
            (verifiedPayNotifs || []).forEach((pn, idx) => {
              const ptCode = String(pn.code || '').trim();
              const ordCode = String(pn.orderCode || '').trim();
              if (!ptCode || existingCodes.has(ptCode)) return;
              if (ordCode && existingOrderPrepaymentCodes.has(ordCode)) return;

              const amt = Math.round(Number(pn.amount) || 0);
              if (amt <= 0) return;

              existingCodes.add(ptCode);
              if (ordCode) existingOrderPrepaymentCodes.add(ordCode);

              const pDate = normalizeDate('', ptCode);
              const createdAtStr = `${pDate} 10:30:00`;
              const isCash =
                String(pn.paymentMethod || '').toLowerCase() === 'cash' ||
                String(pn.paymentMethod || '').toLowerCase().includes('tiền mặt');
              const debitAcc = isCash ? '1111' : '1121';
              const debitName = isCash ? 'Tiền Việt Nam (Tiền mặt quỹ)' : 'Tiền gửi ngân hàng (VND)';
              const partnerName = pn.customerName || 'Khách hàng';
              const desc = ordCode
                ? `Khách hàng trả tiền trước / đặt cọc đơn hàng ${ordCode} - ${partnerName}`
                : `Khách hàng trả tiền trước (Ứng trước) theo phiếu ${ptCode} - ${partnerName}`;
              const entryId = `JE-CUST-PREP-${ptCode.replace(/[^a-zA-Z0-9-]/g, '')}-${idx}`;

              insertEntryStmt.run(
                entryId,
                `PKT-${ptCode}`,
                pDate,
                pDate,
                ordCode || ptCode,
                'SALES',
                'Bán hàng',
                desc,
                amt,
                'Kế toán thanh toán',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                debitAcc,
                debitAcc,
                debitName,
                'DEBIT',
                amt,
                desc,
                partnerName
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                '131',
                '131',
                'Phải thu của khách hàng (Khách hàng trả tiền trước)',
                'CREDIT',
                amt,
                `Nhận tiền ứng trước / đặt cọc từ khách hàng ${partnerName}`,
                partnerName
              );

              syncedCount++;
            });

            (prepaidSaleOrders || []).forEach((so, idx) => {
              const ordCode = String(so.code || '').trim();
              if (!ordCode) return;
              const paidAmt = Math.round(Number(so.daThanhToan) || 0);
              const totalAmt = Math.round(Number(so.tongTien) || 0);
              const pDate = normalizeDate('', ordCode);
              const createdAtStr = `${pDate} 10:45:00`;
              const partnerName = so.customerName || so.nguoiNhan || 'Khách hàng';

              // 1. Bút toán khách hàng trả tiền trước (nếu chưa có từ PaymentNotification hoặc JournalEntry)
              if (paidAmt > 0 && !existingOrderPrepaymentCodes.has(ordCode) && !existingCodes.has(`PT-${ordCode}`)) {
                existingOrderPrepaymentCodes.add(ordCode);
                const prepId = `JE-SO-PREP-${ordCode.replace(/[^a-zA-Z0-9-]/g, '')}-${idx}`;
                const desc = `Khách hàng trả tiền trước / đặt cọc đơn hàng ${ordCode} - ${partnerName}`;

                insertEntryStmt.run(
                  prepId,
                  `PKT-PT-${ordCode}`,
                  pDate,
                  pDate,
                  ordCode,
                  'SALES',
                  'Bán hàng',
                  desc,
                  paidAmt,
                  'Kế toán thanh toán',
                  createdAtStr,
                  createdAtStr
                );

                insertLineStmt.run(
                  `${prepId}-L1`,
                  prepId,
                  1,
                  '1121',
                  '1121',
                  'Tiền gửi ngân hàng (VND)',
                  'DEBIT',
                  paidAmt,
                  desc,
                  partnerName
                );

                insertLineStmt.run(
                  `${prepId}-L2`,
                  prepId,
                  2,
                  '131',
                  '131',
                  'Phải thu của khách hàng (Khách hàng trả tiền trước)',
                  'CREDIT',
                  paidAmt,
                  `Nhận tiền khách hàng trả trước đơn ${ordCode} - ${partnerName}`,
                  partnerName
                );

                syncedCount++;
              }

              // 2. Bút toán ghi nhận doanh thu / công nợ đơn hàng (nếu đơn không bị hủy và chưa có bút toán doanh thu)
              if (
                totalAmt > 0 &&
                ordCode !== 'DBH-20260930-06' &&
                !existingOrderRevenueCodes.has(ordCode)
              ) {
                existingOrderRevenueCodes.add(ordCode);
                const revId = `JE-SO-REV-${ordCode.replace(/[^a-zA-Z0-9-]/g, '')}-${idx}`;
                const desc = `Ghi nhận doanh thu bán hàng đơn ${ordCode} - ${partnerName}`;

                insertEntryStmt.run(
                  revId,
                  `PKT-DT-${ordCode}`,
                  pDate,
                  pDate,
                  ordCode,
                  'SALES',
                  'Bán hàng',
                  desc,
                  totalAmt,
                  'Kế toán tổng hợp',
                  createdAtStr,
                  createdAtStr
                );

                insertLineStmt.run(
                  `${revId}-L1`,
                  revId,
                  1,
                  '131',
                  '131',
                  'Phải thu của khách hàng',
                  'DEBIT',
                  totalAmt,
                  desc,
                  partnerName
                );

                insertLineStmt.run(
                  `${revId}-L2`,
                  revId,
                  2,
                  '5112',
                  '5112',
                  'Doanh thu bán thành phẩm',
                  'CREDIT',
                  totalAmt,
                  `Doanh thu bán hàng đơn ${ordCode} - ${partnerName}`,
                  partnerName
                );

                syncedCount++;
              }
            });

            // ==========================================
            // G. ĐỒNG BỘ TIỀN LƯƠNG, BẢO HIỂM BẮT BUỘC & KHẤU TRỪ TẠM ỨNG VÀO LƯƠNG (TK 334, 338, 642, 141)
            // ==========================================
            (payrollSummaries || []).forEach((ps) => {
              const yr = String(ps.year || new Date().getFullYear());
              const mo = String(ps.month || new Date().getMonth() + 1).padStart(2, '0');
              const pMonth = ps.payroll_month ? String(ps.payroll_month).trim() : `${yr}-${mo}`;
              if (!pMonth) return;
              const compactMonth = pMonth.replace(/[^0-9]/g, '');
              const empCount = Number(ps.emp_cnt || ps.emp_count) || 0;
              const totalGross = Math.round(Number(ps.total_gross) || 0);
              const totalEmpIns = Math.round(Number(ps.total_emp_ins) || 0);
              const totalCorpIns = Math.round(Number(ps.total_corp_ins) || 0);
              const totalTax = Math.round(Number(ps.total_tax) || 0);
              const totalAdvDed = Math.round(Number(ps.total_adv_ded) || 0);

              const nowIso = new Date().toISOString().slice(0, 10);
              const currentMonthIso = nowIso.slice(0, 7);
              const lastDay = yr && mo ? new Date(Number(yr), Number(mo), 0).getDate() : 28;
              const entryDate = pMonth === currentMonthIso ? nowIso : `${pMonth}-${String(lastDay).padStart(2, '0')}`;
              const createdAtStr = `${entryDate} 17:30:00`;

              // G1. Hạch toán chi phí tiền lương phải trả NLĐ: Nợ TK 642 / Có TK 334
              const salEntryNo = `PKT-LUONG-${compactMonth}`;
              if (totalGross > 0 && !existingCodes.has(salEntryNo)) {
                const salId = `JE-HR-SAL-${compactMonth}`;
                const salDesc = `Hạch toán chi phí tiền lương & phụ cấp tháng ${mo}/${yr} (${empCount} nhân sự)`;
                insertEntryStmt.run(
                  salId,
                  salEntryNo,
                  entryDate,
                  entryDate,
                  `BL-${compactMonth}`,
                  'HR',
                  'Tiền lương & BHXH',
                  salDesc,
                  totalGross,
                  'Kế toán tiền lương',
                  createdAtStr,
                  createdAtStr
                );
                insertLineStmt.run(
                  `${salId}-L1`,
                  salId,
                  1,
                  '642',
                  '642',
                  'Chi phí quản lý doanh nghiệp',
                  'DEBIT',
                  totalGross,
                  salDesc,
                  `Tập thể CBNV (${empCount} NS)`
                );
                insertLineStmt.run(
                  `${salId}-L2`,
                  salId,
                  2,
                  '334',
                  '334',
                  'Phải trả người lao động',
                  'CREDIT',
                  totalGross,
                  `Phải trả lương & phụ cấp kỳ ${mo}/${yr}`,
                  `Tập thể CBNV (${empCount} NS)`
                );
                existingCodes.add(salEntryNo);
                syncedCount++;
              }

              // G2. Hạch toán trích BHXH, BHYT, BHTN bắt buộc (DN đóng 21.5% + NLĐ đóng 10.5%): Nợ 642, Nợ 334 / Có 338
              const totalIns = totalCorpIns + totalEmpIns;
              const insEntryNo = `PKT-BHXH-${compactMonth}`;
              if (totalIns > 0 && !existingCodes.has(insEntryNo)) {
                const insId = `JE-HR-INS-${compactMonth}`;
                const insDesc = `Trích BHXH, BHYT, BHTN bắt buộc tháng ${mo}/${yr} (DN đóng 21.5% + Khấu trừ lương NLĐ 10.5%)`;
                insertEntryStmt.run(
                  insId,
                  insEntryNo,
                  entryDate,
                  entryDate,
                  `BHXH-${compactMonth}`,
                  'HR',
                  'Tiền lương & BHXH',
                  insDesc,
                  totalIns,
                  'Kế toán tiền lương',
                  createdAtStr,
                  createdAtStr
                );
                let lineIdx = 1;
                if (totalCorpIns > 0) {
                  insertLineStmt.run(
                    `${insId}-L${lineIdx}`,
                    insId,
                    lineIdx++,
                    '642',
                    '642',
                    'Chi phí quản lý doanh nghiệp',
                    'DEBIT',
                    totalCorpIns,
                    `Chi phí BHXH, BHYT, BHTN doanh nghiệp đóng (21.5%) kỳ ${mo}/${yr}`,
                    'Cơ quan BHXH'
                  );
                }
                if (totalEmpIns > 0) {
                  insertLineStmt.run(
                    `${insId}-L${lineIdx}`,
                    insId,
                    lineIdx++,
                    '334',
                    '334',
                    'Phải trả người lao động',
                    'DEBIT',
                    totalEmpIns,
                    `Khấu trừ BHXH, BHYT, BHTN vào lương NLĐ (10.5%) kỳ ${mo}/${yr}`,
                    'Cơ quan BHXH'
                  );
                }
                insertLineStmt.run(
                  `${insId}-L${lineIdx}`,
                  insId,
                  lineIdx,
                  '338',
                  '338',
                  'Phải trả, phải nộp khác (BHXH, BHYT, BHTN)',
                  'CREDIT',
                  totalIns,
                  `Phải nộp BHXH, BHYT, BHTN bắt buộc kỳ ${mo}/${yr}`,
                  'Cơ quan BHXH'
                );
                existingCodes.add(insEntryNo);
                syncedCount++;
              }

              // G3. Hạch toán thuế TNCN khấu trừ tại nguồn (nếu có): Nợ TK 334 / Có TK 3335
              const taxEntryNo = `PKT-TNCN-${compactMonth}`;
              if (totalTax > 0 && !existingCodes.has(taxEntryNo)) {
                const taxId = `JE-HR-TAX-${compactMonth}`;
                const taxDesc = `Khấu trừ thuế TNCN tại nguồn kỳ lương tháng ${mo}/${yr}`;
                insertEntryStmt.run(
                  taxId,
                  taxEntryNo,
                  entryDate,
                  entryDate,
                  `TNCN-${compactMonth}`,
                  'HR',
                  'Tiền lương & BHXH',
                  taxDesc,
                  totalTax,
                  'Kế toán tiền lương',
                  createdAtStr,
                  createdAtStr
                );
                insertLineStmt.run(
                  `${taxId}-L1`,
                  taxId,
                  1,
                  '334',
                  '334',
                  'Phải trả người lao động',
                  'DEBIT',
                  totalTax,
                  taxDesc,
                  'Cơ quan Thuế'
                );
                insertLineStmt.run(
                  `${taxId}-L2`,
                  taxId,
                  2,
                  '3335',
                  '3335',
                  'Thuế thu nhập cá nhân',
                  'CREDIT',
                  totalTax,
                  taxDesc,
                  'Cơ quan Thuế'
                );
                existingCodes.add(taxEntryNo);
                syncedCount++;
              }

              // G4. Hạch toán khấu trừ tạm ứng vào lương (đối với các khoản tạm ứng đã thực chi): Nợ TK 334 / Có TK 141
              const advDedEntryNo = `PKT-KTTU-${compactMonth}`;
              if (totalAdvDed > 0 && !existingCodes.has(advDedEntryNo)) {
                const advDedId = `JE-HR-ADVDED-${compactMonth}`;
                const advDedDesc = `Khấu trừ khoản tạm ứng đã chi vào lương nhân viên kỳ ${mo}/${yr}`;
                insertEntryStmt.run(
                  advDedId,
                  advDedEntryNo,
                  entryDate,
                  entryDate,
                  `KTTU-${compactMonth}`,
                  'HR',
                  'Tiền lương & BHXH',
                  advDedDesc,
                  totalAdvDed,
                  'Kế toán tiền lương',
                  createdAtStr,
                  createdAtStr
                );
                insertLineStmt.run(
                  `${advDedId}-L1`,
                  advDedId,
                  1,
                  '334',
                  '334',
                  'Phải trả người lao động',
                  'DEBIT',
                  totalAdvDed,
                  advDedDesc,
                  `Tập thể CBNV (${empCount} NS)`
                );
                insertLineStmt.run(
                  `${advDedId}-L2`,
                  advDedId,
                  2,
                  '141',
                  '141',
                  'Tạm ứng nhân viên',
                  'CREDIT',
                  totalAdvDed,
                  `Thu hồi tạm ứng qua khấu trừ lương kỳ ${mo}/${yr}`,
                  `Tập thể CBNV (${empCount} NS)`
                );
                existingCodes.add(advDedEntryNo);
                syncedCount++;
              }
            });

            // ==========================================
            // H. ĐỒNG BỘ PHIẾU CHI CHI PHÍ HOẠT ĐỘNG, CHI LƯƠNG & NỘP BẢO HIỂM TRỰC TIẾP (TK 641, 642, 627, 635, 334, 338, 341)
            // ==========================================
            (expenseAndHrVouchers || []).forEach((v, idx) => {
              const vCode = String(v.voucher_code || '').trim();
              const refCode = String(v.reference_code || vCode).trim();
              if (!vCode || existingCodes.has(vCode) || (refCode && existingCodes.has(refCode))) return;
              const amt = Math.round(Number(v.amount) || 0);
              if (amt <= 0) return;

              const debitAcc = String(v.debit_account || '642').trim();
              const creditAcc =
                String(v.credit_account || '').trim() ||
                (v.payment_method === 'cash' ? '1111' : '1121');
              const accountNameMap = {
                '641': 'Chi phí bán hàng',
                '642': 'Chi phí quản lý doanh nghiệp',
                '627': 'Chi phí sản xuất chung',
                '632': 'Giá vốn hàng bán',
                '635': 'Chi phí tài chính (Lãi vay)',
                '334': 'Phải trả người lao động',
                '338': 'Phải trả, phải nộp khác (BHXH, BHYT, BHTN)',
                '3388': 'Phải trả, phải nộp khác',
                '341': 'Vay và nợ thuê tài chính',
                '1111': 'Tiền mặt tại quỹ (VNĐ)',
                '1121': 'Tiền gửi Ngân hàng (VNĐ)',
              };
              const debitName = accountNameMap[debitAcc] || `Tài khoản ${debitAcc}`;
              const creditName = accountNameMap[creditAcc] || (creditAcc === '1111' ? 'Tiền mặt tại quỹ (VNĐ)' : 'Tiền gửi Ngân hàng (VNĐ)');
              const isHrVoucher = debitAcc.startsWith('334') || (debitAcc.startsWith('338') && debitAcc !== '3388');
              const srcModule = isHrVoucher ? 'HR' : 'CASH';
              const srcLabel = isHrVoucher
                ? 'Tiền lương & BHXH'
                : debitAcc === '3388'
                  ? 'Hoàn trả nợ mượn / Chi khác'
                  : 'Chi phí hoạt động';

              const entryId = `JE-EXP-${v.id || idx + 1}`;
              const entryNo = `PKT-CP-${vCode}`;
              const vDate = normalizeDate(v.date || v.voucher_date, vCode);
              const partnerName = v.partner_name || v.target_name || v.payer_receiver_name || 'Đối tác / Nội bộ';
              const desc = v.reason || v.description || `Chi phí hoạt động theo phiếu ${vCode} - ${partnerName}`;
              const createdAtStr =
                v.created_at && String(v.created_at).includes(':')
                  ? String(v.created_at)
                  : `${vDate} 14:00:00`;

              insertEntryStmt.run(
                entryId,
                entryNo,
                vDate,
                vDate,
                refCode || vCode,
                srcModule,
                srcLabel,
                desc,
                amt,
                v.creator || v.created_by || 'Kế toán thanh toán',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                debitAcc,
                debitAcc,
                debitName,
                'DEBIT',
                amt,
                desc,
                partnerName
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                creditAcc,
                creditAcc,
                creditName,
                'CREDIT',
                amt,
                desc,
                partnerName
              );

              existingCodes.add(vCode);
              if (refCode) existingCodes.add(refCode);
              syncedCount++;
            });

            // ==========================================
            // I. ĐỒNG BỘ CHI PHÍ VẬN CHUYỂN GIAO HÀNG (LogisticsShipment -> Nợ TK 641 / Có TK 331)
            // ==========================================
            (shipmentFees || []).forEach((sh, idx) => {
              const tCode = String(sh.trackingCode || '').trim();
              if (!tCode || existingCodes.has(tCode)) return;
              const fee = Math.round(Number(sh.shippingFee) || 0);
              if (fee <= 0) return;

              const entryId = `JE-SHIP-${sh.id || idx + 1}`;
              const entryNo = `PKT-VC-${tCode}`;
              const shDate = sh.createdAt
                ? (/^\d+$/.test(String(sh.createdAt))
                    ? new Date(Number(sh.createdAt)).toISOString().slice(0, 10)
                    : normalizeDate(sh.createdAt, tCode))
                : normalizeDate(null, tCode);
              const partnerName = sh.resolvedCarrierName || sh.carrierName || 'Đơn vị vận chuyển';
              const ordPart = sh.orderCode ? ` (Đơn ${sh.orderCode})` : '';
              const desc = `Chi phí vận chuyển giao hàng vận đơn ${tCode}${ordPart} - ${partnerName}`;
              const createdAtStr = `${shDate} 16:15:00`;

              insertEntryStmt.run(
                entryId,
                entryNo,
                shDate,
                shDate,
                tCode,
                'LOGISTICS',
                'Vận chuyển & Giao vận',
                desc,
                fee,
                'Kế toán công nợ',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                '641',
                '641',
                'Chi phí bán hàng (Vận chuyển)',
                'DEBIT',
                fee,
                desc,
                partnerName
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                '331',
                '331',
                'Phải trả cho người bán (ĐV vận chuyển)',
                'CREDIT',
                fee,
                desc,
                partnerName
              );

              existingCodes.add(tCode);
              syncedCount++;
            });

            // ==========================================
            // I2. ĐỒNG BỘ CHI PHÍ VẬN CHUYỂN HÀNG MUA NHẬP KHO (PurchaseOrder -> Nợ TK 156 / Có TK 331)
            // ==========================================
            (poShippingFees || []).forEach((po, idx) => {
              const poCode = String(po.code || '').trim();
              const vCode = `${poCode}-VC`;
              if (!poCode || existingCodes.has(vCode)) return;
              const fee = Math.round(Number(po.shippingFee) || 0);
              if (fee <= 0) return;

              const entryId = `JE-PO-SHIP-${po.id || idx + 1}`;
              const entryNo = `PKT-VC-${poCode}`;
              const poDate = po.ngayNhan
                ? (/^\d+$/.test(String(po.ngayNhan))
                    ? new Date(Number(po.ngayNhan)).toISOString().slice(0, 10)
                    : normalizeDate(po.ngayNhan, poCode))
                : (po.createdAt
                    ? (/^\d+$/.test(String(po.createdAt))
                        ? new Date(Number(po.createdAt)).toISOString().slice(0, 10)
                        : normalizeDate(po.createdAt, poCode))
                    : normalizeDate(null, poCode));
              const carrierName = po.resolvedCarrierName || 'Đơn vị vận chuyển';
              const suppPart = po.resolvedSupplierName ? ` (NCC: ${po.resolvedSupplierName})` : '';
              const depotPart = po.shippingDepot ? ` • Bến bãi: ${po.shippingDepot}` : '';
              const desc = `Chi phí vận chuyển hàng mua nhập kho đơn ${poCode}${suppPart}${depotPart} - ${carrierName}`;
              const createdAtStr = `${poDate} 16:20:00`;

              insertEntryStmt.run(
                entryId,
                entryNo,
                poDate,
                poDate,
                vCode,
                'KHO_VAN',
                'Kho vận',
                desc,
                fee,
                'Kế toán công nợ',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                '156',
                '156',
                'Hàng hóa (Chi phí thu mua)',
                'DEBIT',
                fee,
                desc,
                carrierName
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                '331',
                '331',
                'Phải trả cho người bán (ĐV vận chuyển)',
                'CREDIT',
                fee,
                desc,
                carrierName
              );

              existingCodes.add(vCode);
              existingCodes.add(entryNo);
              syncedCount++;
            });

            // ==========================================
            // J. ĐỒNG BỘ GIẢI NGÂN VỐN VAY NGÂN HÀNG (bank_loan_drawdowns -> Nợ TK 1121 hoặc TK 211 / Có TK 341)
            // ==========================================
            (loanDrawdowns || []).forEach((ld, idx) => {
              const dCode = String(ld.drawdown_code || ld.contract_code || '').trim();
              if (!dCode || existingCodes.has(dCode)) return;
              const amt = Math.round(Number(ld.amount) || 0);
              if (amt <= 0) return;

              const entryId = `JE-LOAN-${ld.id || idx + 1}`;
              const entryNo = `PKT-VAY-${dCode}`;
              const dDate = normalizeDate(ld.drawdown_date, dCode);
              const bankName = ld.bank_name || 'Ngân hàng thương mại';
              const debitAcc = String(ld.debit_account || '1121').trim() || '1121';
              const debitAccNameMap = {
                '211': 'Tài sản cố định hữu hình',
                '2111': 'Nhà cửa, vật kiến trúc',
                '2112': 'Máy móc, thiết bị',
                '2113': 'Phương tiện vận tải, truyền dẫn',
                '331': 'Phải trả cho người bán',
                '1121': 'Tiền gửi Ngân hàng (VNĐ)',
                '1111': 'Tiền mặt tại quỹ (VNĐ)',
              };
              const debitAccName = debitAccNameMap[debitAcc] || (debitAcc.startsWith('211') ? 'Tài sản cố định hữu hình' : 'Tiền gửi Ngân hàng (VNĐ)');
              const isDirectAssetDisbursement = debitAcc.startsWith('211');
              const desc = isDirectAssetDisbursement
                ? `Giải ngân vay mua TSCĐ (NH chuyển thẳng NCC) ${dCode}${ld.contract_code ? ` (HĐ ${ld.contract_code})` : ''} - ${bankName}${ld.purpose ? `: ${ld.purpose}` : ''}`
                : `Giải ngân khế ước vay vốn ${dCode}${ld.contract_code ? ` (HĐ ${ld.contract_code})` : ''} - ${bankName}${ld.purpose ? `: ${ld.purpose}` : ''}`;
              const createdAtStr = `${dDate} 10:00:00`;

              insertEntryStmt.run(
                entryId,
                entryNo,
                dDate,
                dDate,
                dCode,
                isDirectAssetDisbursement ? 'ASSET' : 'CASH',
                'Tín dụng & Vay vốn',
                desc,
                amt,
                'Kế toán ngân hàng',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                debitAcc,
                debitAcc,
                debitAccName,
                'DEBIT',
                amt,
                desc,
                bankName
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                '341',
                '341',
                'Vay và nợ thuê tài chính',
                'CREDIT',
                amt,
                desc,
                bankName
              );

              existingCodes.add(dCode);
              syncedCount++;
            });

            // ==========================================
            // K. ĐỒNG BỘ XUẤT KHO VẬT TƯ CẤP PHÁT CHO SẢN XUẤT (Nợ TK 154 / Có TK 1521)
            // ==========================================
            const total154DebitByYear = new Map();
            const add154Debit = (dateStr, amt) => {
              const yr = String(dateStr || '').slice(0, 4);
              if (/^\d{4}$/.test(yr) && amt > 0) {
                total154DebitByYear.set(yr, (total154DebitByYear.get(yr) || 0) + amt);
              }
            };

            (materialTickets || []).forEach((mt, idx) => {
              const tCode = String(mt.code || '').trim();
              if (!tCode || existingCodes.has(tCode)) return;
              const cost = Math.round(Number(mt.totalCost) || 0);
              if (cost <= 0) return;

              const entryId = `JE-MAT-EXP-${mt.id || idx + 1}`;
              const entryNo = `PKT-XKVT-${tCode}`;
              const entryDate = normalizeDate(mt.completedAt || mt.createdAt, tCode);
              const orderRef = mt.saleOrderCode || tCode;
              const desc = `Xuất kho vật tư cấp phát sản xuất theo lệnh ${tCode} (${orderRef})`;
              const createdAtStr = `${entryDate} 08:30:00`;

              insertEntryStmt.run(
                entryId,
                entryNo,
                entryDate,
                entryDate,
                tCode,
                'LOGISTICS',
                'Xuất kho sản xuất',
                desc,
                cost,
                'Thủ kho vật tư',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                '154',
                '154',
                'Chi phí sản xuất kinh doanh dở dang',
                'DEBIT',
                cost,
                desc,
                'Xưởng sản xuất'
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                '1521',
                '1521',
                'Nguyên liệu, vật liệu',
                'CREDIT',
                cost,
                desc,
                'Kho vật tư'
              );

              add154Debit(entryDate, cost);
              existingCodes.add(tCode);
              syncedCount++;
            });

            // ==========================================
            // M. ĐỒNG BỘ XUẤT KHO BÁN HÀNG (Nợ 632 / Có 155 hoặc 156) & SẢN XUẤT (Nợ 154 / Có 1521)
            // ==========================================
            (stockExportDocs || []).forEach((sm, idx) => {
              const docCode = String(sm.soChungTu || '').trim();
              if (!docCode || existingCodes.has(docCode)) return;
              const val = Math.round(Number(sm.totalVal) || 0);
              if (val <= 0) return;

              const reasonLower = String(sm.lyDo || '').toLowerCase();
              const isProdExport =
                reasonLower.includes('lsx-') ||
                reasonLower.includes('lệnh sản xuất') ||
                reasonLower.includes('xuất sản xuất');

              const entryId = `JE-SM-EXP-${docCode.replace(/[^a-zA-Z0-9-]/g, '')}-${idx}`;
              const entryNo = isProdExport ? `PKT-SX-${docCode}` : `PKT-GV-${docCode}`;
              const entryDate = sm.createdAt
                ? (/^\d+$/.test(String(sm.createdAt))
                    ? new Date(Number(sm.createdAt)).toISOString().slice(0, 10)
                    : normalizeDate(sm.createdAt, docCode))
                : normalizeDate(null, docCode);
              const desc = isProdExport
                ? `Xuất kho nguyên vật liệu phục vụ sản xuất theo phiếu ${docCode}`
                : `Giá vốn xuất kho bán hàng theo phiếu ${docCode}`;
              const createdAtStr = `${entryDate} 15:30:00`;
              const debitAcc = isProdExport ? '154' : '632';
              const debitName = isProdExport ? 'Chi phí sản xuất, kinh doanh dở dang' : 'Giá vốn hàng bán';
              const partnerLabel = isProdExport ? 'Xưởng sản xuất' : 'Kho thành phẩm';

              insertEntryStmt.run(
                entryId,
                entryNo,
                entryDate,
                entryDate,
                docCode,
                'LOGISTICS',
                'Kho vận & Mua hàng',
                desc,
                val,
                'Thủ kho thành phẩm',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                debitAcc,
                debitAcc,
                debitName,
                'DEBIT',
                val,
                desc,
                partnerLabel
              );

              if (isProdExport) {
                insertLineStmt.run(
                  `${entryId}-L2`,
                  entryId,
                  2,
                  '1521',
                  '1521',
                  'Nguyên liệu, vật liệu',
                  'CREDIT',
                  val,
                  desc,
                  partnerLabel
                );
                add154Debit(entryDate, val);
              } else {
                const mfgVal = Math.min(val, Math.max(0, Math.round(Number(sm.manufacturedVal) || 0)));
                const tradeVal = val - mfgVal;
                let lineNo = 2;
                if (mfgVal > 0) {
                  insertLineStmt.run(
                    `${entryId}-L${lineNo}`,
                    entryId,
                    lineNo,
                    '155',
                    '155',
                    'Thành phẩm',
                    'CREDIT',
                    mfgVal,
                    desc,
                    'Kho thành phẩm'
                  );
                  lineNo++;
                }
                if (tradeVal > 0) {
                  insertLineStmt.run(
                    `${entryId}-L${lineNo}`,
                    entryId,
                    lineNo,
                    '156',
                    '156',
                    'Hàng hóa',
                    'CREDIT',
                    tradeVal,
                    desc,
                    'Kho hàng hóa'
                  );
                }
              }

              existingCodes.add(docCode);
              syncedCount++;
            });

            // ==========================================
            // N. ĐỒNG BỘ CHI PHÍ HOẠT ĐỘNG TỪ financial_expenses (TK 641, 642, 627, 635)
            // ==========================================
            const total627ByMonth = new Map();
            (existing627Rows || []).forEach((r) => {
              const ym = String(r.ym || '').trim();
              const net = Math.round(Number(r.netAmt) || 0);
              if (/^\d{4}-\d{2}$/.test(ym) && net > 0) {
                total627ByMonth.set(ym, (total627ByMonth.get(ym) || 0) + net);
              }
            });
            (approvedExpenses || []).forEach((exp, idx) => {
              const expCode = String(exp.code || '').trim();
              if (!expCode || existingCodes.has(expCode) || existingCodes.has(`PKT-CP-${expCode}`)) return;
              const amt = Math.round(Number(exp.amount) || 0);
              if (amt <= 0) return;

              const cat = String(exp.category || '').toLowerCase();
              const debitAcc = exp.debit_account && !['141', '331'].includes(String(exp.debit_account))
                ? String(exp.debit_account)
                : cat === 'sales'
                  ? '641'
                  : cat === 'production'
                    ? '627'
                    : cat === 'finance' || cat === 'financial'
                      ? '635'
                      : '642';
              const debitName =
                debitAcc === '641'
                  ? 'Chi phí bán hàng'
                  : debitAcc === '627'
                    ? 'Chi phí sản xuất chung'
                    : debitAcc === '635'
                      ? 'Chi phí tài chính'
                      : 'Chi phí quản lý doanh nghiệp';
              const creditAcc = String(exp.credit_account || '1121');
              const creditName = creditAcc === '1111' ? 'Tiền Việt Nam (Tiền mặt quỹ)' : 'Tiền gửi ngân hàng (VND)';
              const entryDate = normalizeDate(exp.spend_date, expCode);
              const entryId = `JE-FIN-EXP-${expCode.replace(/[^a-zA-Z0-9-]/g, '')}-${idx}`;
              const entryNo = `PKT-FEXP-${expCode}`;
              const desc = exp.title || `Chi phí hoạt động (${expCode})`;
              const createdAtStr = `${entryDate} 14:30:00`;

              insertEntryStmt.run(
                entryId,
                entryNo,
                entryDate,
                entryDate,
                expCode,
                'EXPENSE',
                'Chi phí hoạt động',
                desc,
                amt,
                exp.spender || 'Kế toán tổng hợp',
                createdAtStr,
                createdAtStr
              );

              insertLineStmt.run(
                `${entryId}-L1`,
                entryId,
                1,
                debitAcc,
                debitAcc,
                debitName,
                'DEBIT',
                amt,
                desc,
                exp.department || 'Nội bộ'
              );

              insertLineStmt.run(
                `${entryId}-L2`,
                entryId,
                2,
                creditAcc,
                creditAcc,
                creditName,
                'CREDIT',
                amt,
                desc,
                exp.department || 'Nội bộ'
              );

              if (debitAcc === '627') {
                const ym = String(entryDate || '').slice(0, 7);
                if (/^\d{4}-\d{2}$/.test(ym)) {
                  total627ByMonth.set(ym, (total627ByMonth.get(ym) || 0) + amt);
                }
              }

              existingCodes.add(expCode);
              syncedCount++;
            });

            // ==========================================
            // N2. TỰ ĐỘNG KẾT CHUYỂN CHI PHÍ SXC CUỐI THÁNG (Nợ TK 154 / Có TK 627 — TT 99/2025/TT-BTC)
            // ==========================================
            Array.from(total627ByMonth.entries())
              .sort(([a], [b]) => a.localeCompare(b))
              .forEach(([ym, amt627]) => {
                const amt = Math.round(Number(amt627) || 0);
                if (amt <= 0) return;
                const [yStr, mStr] = ym.split('-');
                const lastDay = new Date(Number(yStr), Number(mStr), 0).getDate();
                const entryDate = `${ym}-${String(lastDay).padStart(2, '0')}`;
                const refCode = `KC627-${yStr}${mStr}`;
                if (existingCodes.has(refCode)) return;
                const entryId = `JE-KC627-${yStr}${mStr}`;
                const entryNo = `PKT-${refCode}`;
                const desc = `Kết chuyển chi phí sản xuất chung tháng ${mStr}/${yStr} vào giá thành sản xuất (TK 154)`;
                const createdAtStr = `${entryDate} 23:50:00`;

                insertEntryStmt.run(
                  entryId,
                  entryNo,
                  entryDate,
                  entryDate,
                  refCode,
                  'PRODUCTION',
                  'Kết chuyển giá thành',
                  desc,
                  amt,
                  'Kế toán giá thành',
                  createdAtStr,
                  createdAtStr
                );

                insertLineStmt.run(
                  `${entryId}-L1`,
                  entryId,
                  1,
                  '154',
                  '154',
                  'Chi phí sản xuất kinh doanh dở dang',
                  'DEBIT',
                  amt,
                  desc,
                  'Xưởng sản xuất'
                );

                insertLineStmt.run(
                  `${entryId}-L2`,
                  entryId,
                  2,
                  '627',
                  '627',
                  'Chi phí sản xuất chung',
                  'CREDIT',
                  amt,
                  desc,
                  'Xưởng sản xuất'
                );

                add154Debit(entryDate, amt);
                existingCodes.add(refCode);
                syncedCount++;
              });

            // ==========================================
            // N3. TỰ ĐỘNG TRÍCH KHẤU HAO TSCĐ HÀNG THÁNG (TT 45/2013/TT-BTC & TT 99/2025/TT-BTC)
            //     Nợ TK 6274 (Xưởng SX) hoặc 6424 (QLDN) / Có TK 2141 (Hao mòn TSCĐ hữu hình)
            // ==========================================
            const nowDepr = new Date();
            const curDeprYm = `${nowDepr.getFullYear()}-${String(nowDepr.getMonth() + 1).padStart(2, '0')}`;
            (fixedAssetRows || []).forEach((fa) => {
              const origPrice = Math.round(Number(fa.original_price) || 0);
              const totalMonths = Math.max(1, Math.round(Number(fa.depreciation_months) || 0));
              if (origPrice <= 0 || totalMonths <= 0) return;

              const startIso = normalizeDate(fa.depreciation_start_date, fa.code || fa.id);
              const startParts = String(startIso || '').split('-').map(Number);
              if (startParts.length < 2 || !startParts[0] || !startParts[1]) return;

              const monthlyAmt = Math.round(origPrice / totalMonths);
              if (monthlyAmt <= 0) return;

              const deptText = `${fa.department_key || ''} ${fa.department || ''}`.toLowerCase();
              const isProdAsset = deptText.includes('production') || deptText.includes('xưởng') || deptText.includes('sản xuất');
              const debitAcc = isProdAsset ? '6274' : '6424';
              const debitName = isProdAsset ? 'Chi phí khấu hao TSCĐ (Sản xuất chung)' : 'Chi phí khấu hao TSCĐ (QLDN)';
              const creditAcc = String(fa.depreciation_account_code || '2141').trim() || '2141';

              let y = startParts[0];
              let m = startParts[1];
              let accDepr = 0;
              for (let k = 0; k < totalMonths; k++) {
                const ym = `${y}-${String(m).padStart(2, '0')}`;
                if (ym > curDeprYm) break;
                const refCode = `KH-${fa.code || fa.id}-${ym}`;
                const amt = k === totalMonths - 1 ? Math.max(0, origPrice - accDepr) : Math.min(monthlyAmt, Math.max(0, origPrice - accDepr));
                accDepr += amt;
                if (amt > 0 && !existingCodes.has(refCode)) {
                  const lastDay = new Date(y, m, 0).getDate();
                  const entryDate = `${ym}-${String(lastDay).padStart(2, '0')}`;
                  const entryId = `JE-DEPR-${String(fa.id || fa.code).replace(/[^a-zA-Z0-9-]/g, '')}-${ym}`;
                  const desc = `Trích khấu hao TSCĐ kỳ ${String(m).padStart(2, '0')}/${y}: ${fa.name || fa.code} (${fa.code || fa.id})`;

                  insertEntryStmt.run(
                    entryId,
                    `PKT-${refCode}`,
                    entryDate,
                    entryDate,
                    refCode,
                    'FIXED_ASSETS',
                    'Khấu hao TSCĐ (TT 45/2013)',
                    desc,
                    amt,
                    'Kế toán TSCĐ',
                    `${entryDate} 23:30:00`,
                    `${entryDate} 23:30:00`
                  );
                  insertLineStmt.run(
                    `${entryId}-L1`,
                    entryId,
                    1,
                    debitAcc,
                    debitAcc,
                    debitName,
                    'DEBIT',
                    amt,
                    desc,
                    fa.department || 'Ban Quản trị'
                  );
                  insertLineStmt.run(
                    `${entryId}-L2`,
                    entryId,
                    2,
                    creditAcc,
                    creditAcc,
                    'Hao mòn TSCĐ hữu hình',
                    'CREDIT',
                    amt,
                    desc,
                    fa.code || fa.name || 'TSCĐ'
                  );
                  existingCodes.add(refCode);
                  syncedCount++;
                }
                m++;
                if (m > 12) { m = 1; y++; }
              }
            });

            // ==========================================
            // L. ĐỒNG BỘ NHẬP KHO THÀNH PHẨM SẢN XUẤT ĐẠT CHUẨN QC (Nợ TK 155 / Có TK 154)
            //    Phân bổ theo CHI PHÍ THỰC TẾ đã tập hợp bên Nợ TK 154 (không tạo số dư Có âm trên 154)
            // ==========================================
            const qcCandidatesByYear = new Map();
            (qcInspections || []).forEach((qc, idx) => {
              const qCode = String(qc.code || '').trim();
              if (!qCode || existingCodes.has(qCode)) return;
              let weight = Math.round(Number(qc.totalValue) || 0);
              if (weight <= 0) {
                try {
                  const m = typeof qc.metadata === 'string' ? JSON.parse(qc.metadata) : qc.metadata;
                  const qty = Number(m?.totalQuantity) || 10;
                  weight = qty * 400000;
                } catch {
                  weight = 1500000;
                }
              }
              if (weight <= 0) return;
              const entryDate = normalizeDate(qc.executionTime || qc.createdAt, qCode);
              const yr = String(entryDate || '').slice(0, 4);
              if (!qcCandidatesByYear.has(yr)) qcCandidatesByYear.set(yr, []);
              qcCandidatesByYear.get(yr).push({ qc, idx, qCode, entryDate, weight });
            });

            for (const [yr, list] of qcCandidatesByYear.entries()) {
              const available154 = Math.round(total154DebitByYear.get(yr) || 0);
              if (available154 <= 0) continue;
              const sumWeight = list.reduce((s, item) => s + item.weight, 0);
              const needScale = sumWeight > available154;
              let allocatedSoFar = 0;

              list.forEach((item, i) => {
                const { qc, idx, qCode, entryDate, weight } = item;
                let val;
                if (!needScale) {
                  val = weight;
                } else if (i === list.length - 1) {
                  val = Math.max(0, available154 - allocatedSoFar);
                } else {
                  val = Math.round((weight / sumWeight) * available154);
                  allocatedSoFar += val;
                }
                if (val <= 0) return;

                const entryId = `JE-PROD-IN-${qc.id || idx + 1}`;
                const entryNo = `PKT-NKTP-${qCode}`;
                const desc = `Nhập kho thành phẩm sản xuất đạt chuẩn QC ${qCode} - ${qc.productName || 'Thành phẩm'}`;
                const createdAtStr = `${entryDate} 16:30:00`;

                insertEntryStmt.run(
                  entryId,
                  entryNo,
                  entryDate,
                  entryDate,
                  qCode,
                  'LOGISTICS',
                  'Nhập kho thành phẩm',
                  desc,
                  val,
                  'Thủ kho thành phẩm',
                  createdAtStr,
                  createdAtStr
                );

                insertLineStmt.run(
                  `${entryId}-L1`,
                  entryId,
                  1,
                  '155',
                  '155',
                  'Thành phẩm',
                  'DEBIT',
                  val,
                  desc,
                  'Kho thành phẩm'
                );

                insertLineStmt.run(
                  `${entryId}-L2`,
                  entryId,
                  2,
                  '154',
                  '154',
                  'Chi phí sản xuất kinh doanh dở dang',
                  'CREDIT',
                  val,
                  desc,
                  'Xưởng sản xuất'
                );

                existingCodes.add(qCode);
                syncedCount++;
              });
            }

            insertEntryStmt.finalize();
            insertLineStmt.finalize((finErr) => {
              const finish = () => {
                if (finErr) return reject(finErr);
                resolve({
                  success: true,
                  syncedCount,
                });
              };
              if (txStarted) {
                db.run(finErr ? 'ROLLBACK' : 'COMMIT', () => finish());
              } else {
                finish();
              }
            });
            });
          }
        );
      });
    } catch (err) {
      reject(err);
    }
  });
}
