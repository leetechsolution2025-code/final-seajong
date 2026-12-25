import express from 'express';
import {
  db,
  computeFinancialReportsDynamic,
  getCurrentDefaultPeriod,
  parseAccountingDateTime,
  readVietnameseCurrency,
  scheduleBackgroundJournalSync,
  scheduleBackgroundPrismaSync,
  syncAllSubledgersToJournal,
  syncPrismaFinanceToAccountingTables,
} from '../financeCore.js';
import { resolvePayablePartnerId } from '../utils/entityResolver.js';

const dbGetAsync = (sql, params = []) =>
  new Promise((resolve) => db.get(sql, params, (err, row) => resolve(err ? null : row || null)));

const router = express.Router();

function updateCashOrBankBalance(targetDb, { accountId, isCash, delta }, onDone) {
  const done = typeof onDone === 'function' ? onDone : () => {};
  const amtDelta = Number(delta) || 0;
  if (amtDelta === 0) return done();
  const assetType = isCash ? 'cash' : 'bank';
  const fallbackSql =
    amtDelta < 0
      ? `UPDATE cash_and_bank_assets SET balance = MAX(0, balance + ?), updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT id FROM cash_and_bank_assets WHERE type = ? ORDER BY balance DESC LIMIT 1)`
      : `UPDATE cash_and_bank_assets SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT id FROM cash_and_bank_assets WHERE type = ? ORDER BY balance DESC LIMIT 1)`;

  if (accountId) {
    const exactSql =
      amtDelta < 0
        ? `UPDATE cash_and_bank_assets SET balance = MAX(0, balance + ?), updated_at = CURRENT_TIMESTAMP WHERE id = ?`
        : `UPDATE cash_and_bank_assets SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`;
    targetDb.run(exactSql, [amtDelta, String(accountId)], function (err) {
      if (err || !this?.changes) {
        targetDb.run(fallbackSql, [amtDelta, assetType], () => done());
      } else {
        done();
      }
    });
  } else {
    targetDb.run(fallbackSql, [amtDelta, assetType], () => done());
  }
}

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

// Sao kê chi tiết giao dịch theo từng Tài khoản ngân hàng / Quỹ tiền mặt
router.get('/api/finance/cash-assets/:id/statement', (req, res) => {
  const { id } = req.params;
  db.all('SELECT * FROM cash_and_bank_assets ORDER BY balance DESC, created_at ASC', [], (assetErr, allAssets) => {
    if (assetErr) return res.status(500).json({ error: assetErr.message });
    const assets = Array.isArray(allAssets) ? allAssets : [];
    const target = assets.find((a) => String(a.id) === String(id));
    if (!target) return res.status(404).json({ error: 'Không tìm thấy tài khoản/quỹ tiền mặt' });

    const isCashAsset = target.type === 'cash';
    const sameTypeAssets = assets.filter((a) => (isCashAsset ? a.type === 'cash' : a.type !== 'cash'));
    const primaryDefaultAsset =
      sameTypeAssets.find((a) => a.id === (isCashAsset ? 'cba-1111' : 'cba-1121')) || sameTypeAssets[0];
    const isPrimaryDefault = primaryDefaultAsset && String(primaryDefaultAsset.id) === String(target.id);

    const accPrefix = isCashAsset ? '111' : '112';
    const accNumNorm = String(target.account_number || '').trim().toLowerCase();
    const bankNameNorm = String(target.bank_name || '').trim().toLowerCase();
    const assetNameNorm = String(target.name || '').trim().toLowerCase();

    const sql = `
      SELECT v.*,
             po.bank_name AS po_bank_name,
             po.bank_account AS po_bank_account,
             po.order_code AS po_order_code,
             po.department AS po_department
      FROM financial_vouchers v
      LEFT JOIN payment_orders po ON po.voucher_id = v.voucher_code
      WHERE (v.status IS NULL OR LOWER(v.status) != 'cancelled')
        AND (v.debit_account LIKE ? OR v.credit_account LIKE ?)
      ORDER BY v.created_at ASC, v.rowid ASC
    `;

    db.all('SELECT fullName, departmentName FROM Employee', [], (empErr, empRows) => {
      const empList = !empErr && Array.isArray(empRows) ? empRows : [];
      const empDeptMap = new Map();
      const deptLeadMap = new Map();
      for (const emp of empList) {
        const fn = String(emp.fullName || '').trim();
        const dn = String(emp.departmentName || '').trim();
        if (fn && dn) {
          empDeptMap.set(fn.toLowerCase(), { name: fn, department: dn });
          const dnKey = dn.toLowerCase();
          if (!deptLeadMap.has(dnKey)) deptLeadMap.set(dnKey, { name: fn, department: dn });
        }
      }

      const findEmployeeByDeptKeywords = (keywords) => {
        for (const emp of empList) {
          const dn = String(emp.departmentName || '').toLowerCase();
          if (keywords.some((kw) => dn.includes(kw))) {
            return { name: String(emp.fullName || '').trim(), department: String(emp.departmentName || '').trim() };
          }
        }
        return null;
      };

      const isGenericRoleLabel = (s) => {
        const low = String(s || '').trim().toLowerCase();
        if (!low) return true;
        return (
          low.startsWith('kế toán') ||
          low.startsWith('phòng ') ||
          low.startsWith('bộ phận') ||
          low.startsWith('thủ kho') ||
          low.startsWith('thủ quỹ') ||
          low.startsWith('ban giám đốc') ||
          low.startsWith('hệ thống') ||
          low.includes('seajong')
        );
      };

      const resolveExecutorAndDept = (rawExec, fallbackDept) => {
        const raw = String(rawExec || '').trim();
        const parenMatch = raw.match(/^(.*?)\s*\((.*?)\)\s*$/);
        const cleanName = parenMatch ? parenMatch[1].trim() : raw;
        const hint = parenMatch ? parenMatch[2].trim() : '';

        // 1. Nếu khớp trực tiếp tên nhân sự thật trong bảng Employee
        const exactEmp = empDeptMap.get(cleanName.toLowerCase());
        if (exactEmp) return exactEmp;

        // 2. Nếu là tên người thật (không phải nhãn vai trò/phòng ban chung chung)
        if (cleanName && !isGenericRoleLabel(cleanName)) {
          const combined = `${hint} ${fallbackDept || ''}`.toLowerCase();
          const matchedDeptEmp =
            combined.includes('kinh doanh') ? findEmployeeByDeptKeywords(['kinh doanh']) :
            combined.includes('kho') ? findEmployeeByDeptKeywords(['kho']) :
            combined.includes('sản xuất') ? findEmployeeByDeptKeywords(['sản xuất']) :
            combined.includes('giám đốc') ? findEmployeeByDeptKeywords(['giám đốc']) :
            findEmployeeByDeptKeywords(['kế toán', 'tài chính']);
          return {
            name: cleanName,
            department: String(fallbackDept || '').trim() || matchedDeptEmp?.department || 'Tài chính – Kế toán',
          };
        }

        // 3. Nếu dữ liệu cũ lưu nhãn vai trò chung (vd: "Kế toán thanh toán", "Phòng Kinh doanh Seajong"), ánh xạ về nhân sự phụ trách thực tế trong bảng Employee
        const combined = `${raw} ${hint} ${fallbackDept || ''}`.toLowerCase();
        if (combined.includes('kinh doanh') || combined.includes('sales')) {
          return findEmployeeByDeptKeywords(['kinh doanh']) || { name: cleanName || 'Kinh doanh', department: 'Kinh doanh' };
        }
        if (combined.includes('kho') || combined.includes('vật tư')) {
          return findEmployeeByDeptKeywords(['kho']) || { name: cleanName || 'Kho vận', department: 'Kho vận' };
        }
        if (combined.includes('sản xuất') || combined.includes('xưởng')) {
          return findEmployeeByDeptKeywords(['sản xuất']) || { name: cleanName || 'Sản xuất', department: 'Sản xuất' };
        }
        if (combined.includes('giám đốc')) {
          return findEmployeeByDeptKeywords(['giám đốc']) || { name: cleanName || 'Ban Giám đốc', department: 'Ban Giám đốc' };
        }
        if (combined.includes('marketing')) {
          return findEmployeeByDeptKeywords(['marketing']) || { name: cleanName || 'Marketing', department: 'Marketing' };
        }
        return (
          findEmployeeByDeptKeywords(['kế toán', 'tài chính']) || {
            name: cleanName || 'Kế toán thanh toán',
            department: String(fallbackDept || '').trim() || 'Tài chính – Kế toán',
          }
        );
      };

    db.all(sql, [`${accPrefix}%`, `${accPrefix}%`], (vErr, rows) => {
      if (vErr) return res.status(500).json({ error: vErr.message });

      const parseDateMs = (dStr, fallbackIso) => {
        const s = String(dStr || '').trim();
        const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (dmy) return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])).getTime();
        const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (ymd) return new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])).getTime();
        const fb = fallbackIso ? new Date(String(fallbackIso).replace(' ', 'T')).getTime() : 0;
        return Number.isFinite(fb) ? fb : 0;
      };

      const extractTimeHms = (dStr, fallbackIso) => {
        const s1 = String(dStr || '').trim();
        const m1 = s1.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
        if (m1) return `${m1[1].padStart(2, '0')}:${m1[2]}:${m1[3] || '00'}`;
        const s2 = String(fallbackIso || '').trim();
        const m2 = s2.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
        if (m2) return `${m2[1].padStart(2, '0')}:${m2[2]}:${m2[3] || '00'}`;
        return '08:30:00';
      };

      const matched = [];
      for (const r of rows || []) {
        let meta = {};
        try {
          if (r.metadata_json) meta = JSON.parse(r.metadata_json);
        } catch {}

        const metaAssetId = String(meta.cashAssetId || meta.bankAccountId || '').trim();
        const notesLower = String(r.notes || '').toLowerCase();
        const poAccLower = String(r.po_bank_account || '').toLowerCase();
        const poBankLower = String(r.po_bank_name || '').toLowerCase();

        let belongsToTarget = false;
        let hasExplicitOwner = Boolean(metaAssetId);

        if (metaAssetId) {
          belongsToTarget = metaAssetId === String(target.id);
        } else {
          // Kiểm tra khớp theo số tài khoản hoặc tên ngân hàng trong notes / payment_order
          const matchedOtherAsset = sameTypeAssets.find((other) => {
            if (String(other.id) === String(target.id)) return false;
            const oAcc = String(other.account_number || '').trim().toLowerCase();
            const oBank = String(other.bank_name || '').trim().toLowerCase();
            if (oAcc && oAcc.length >= 4 && !oAcc.startsWith('tk-') && (notesLower.includes(oAcc) || poAccLower.includes(oAcc))) {
              return true;
            }
            if (oBank && oBank.length >= 3 && (notesLower.includes(oBank) || poBankLower.includes(oBank))) {
              return true;
            }
            return false;
          });

          const matchesSelfByAcc =
            accNumNorm &&
            accNumNorm.length >= 4 &&
            !accNumNorm.startsWith('tk-') &&
            (notesLower.includes(accNumNorm) || poAccLower.includes(accNumNorm));
          const matchesSelfByBank =
            bankNameNorm &&
            bankNameNorm.length >= 3 &&
            bankNameNorm !== 'nội bộ công ty' &&
            (notesLower.includes(bankNameNorm) || poBankLower.includes(bankNameNorm));
          const matchesSelfByName =
            assetNameNorm && assetNameNorm.length >= 4 && notesLower.includes(assetNameNorm);

          if (matchesSelfByAcc || matchesSelfByBank || matchesSelfByName) {
            belongsToTarget = true;
            hasExplicitOwner = true;
          } else if (matchedOtherAsset) {
            belongsToTarget = false;
            hasExplicitOwner = true;
          } else if (!hasExplicitOwner && isPrimaryDefault) {
            belongsToTarget = true;
          }
        }

        if (!belongsToTarget) continue;

        const amt = Math.abs(Number(r.amount) || 0);
        if (amt <= 0) continue;

        const debitStr = String(r.debit_account || '').trim();
        const creditStr = String(r.credit_account || '').trim();
        const isInflow = debitStr.startsWith(accPrefix);
        const isOutflow = creditStr.startsWith(accPrefix) && !isInflow;

        const execInfo = resolveExecutorAndDept(r.accountant || r.creator || r.cashier || '', r.po_department || '');
        matched.push({
          id: r.id,
          date: r.date || '',
          time: extractTimeHms(r.date, r.created_at),
          sortTs: parseDateMs(r.date, r.created_at),
          createdAt: r.created_at || '',
          voucherCode: r.voucher_code || '',
          voucherType: r.voucher_type || '',
          referenceCode: r.reference_code || r.po_order_code || '',
          partnerName: r.partner_name || r.payer_receiver_name || '',
          executor: execInfo.name,
          executorDepartment: execInfo.department,
          description: r.reason || r.stage_title || (isInflow ? 'Thu tiền vào tài khoản' : 'Chi tiền từ tài khoản'),
          paymentMethod: r.payment_method || (isCashAsset ? 'Tiền mặt' : 'Chuyển khoản'),
          debitAccount: debitStr,
          creditAccount: creditStr,
          counterAccount: isInflow ? creditStr : debitStr,
          cashIn: isInflow ? amt : 0,
          cashOut: isOutflow ? amt : 0,
          notes: r.notes || '',
        });
      }

      matched.sort((a, b) => {
        if (a.sortTs !== b.sortTs) return a.sortTs - b.sortTs;
        return String(a.createdAt).localeCompare(String(b.createdAt));
      });

      const currentBalance = Number(target.balance) || 0;
      const totalIn = matched.reduce((s, t) => s + t.cashIn, 0);
      const totalOut = matched.reduce((s, t) => s + t.cashOut, 0);
      const openingBalance = currentBalance - (totalIn - totalOut);

      let running = openingBalance;
      const transactions = matched.map((t) => {
        running = running + t.cashIn - t.cashOut;
        return {
          ...t,
          runningBalance: running,
        };
      });

      res.json({
        asset: {
          id: target.id,
          code: target.code,
          name: target.name,
          type: target.type,
          bankName: target.bank_name || '',
          accountNumber: target.account_number || '',
          branch: target.branch || '',
          balance: currentBalance,
          currency: target.currency || 'VND',
          managerName: target.manager_name || '',
          status: target.status || 'active',
          notes: target.notes || '',
        },
        summary: {
          openingBalance,
          totalIn,
          totalOut,
          closingBalance: currentBalance,
          transactionCount: transactions.length,
        },
        transactions,
      });
    });
    });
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

// Trích khấu hao TSCĐ hàng tháng sang Sổ cái (Nợ TK 6424 / Có TK 2141)
router.post('/api/finance/assets/depreciate', async (req, res) => {
  try {
    const period = String(req.body?.period || getCurrentDefaultPeriod()).trim();
    if (!/^\d{4}-\d{2}$/.test(period)) {
      return res.status(400).json({ error: 'Kỳ khấu hao không hợp lệ (định dạng YYYY-MM)' });
    }
    const userName = String(req.body?.userName || 'Kế toán trưởng');

    const fp = await new Promise((resolve) => {
      db.get('SELECT status FROM fiscal_periods WHERE period_key = ?', [period], (e, row) => resolve(e ? null : row));
    });
    if (fp?.status === 'locked') {
      return res.status(400).json({ error: `Kỳ kế toán ${period} đã khóa sổ, không thể trích khấu hao` });
    }

    const entryNumber = `KH-${period}`;
    const existingJe = await new Promise((resolve) => {
      db.get('SELECT id FROM accounting_journal_entries WHERE entry_number = ? LIMIT 1', [entryNumber], (e, row) =>
        resolve(e ? null : row)
      );
    });
    if (existingJe) {
      return res.status(400).json({ error: `Kỳ ${period} đã trích khấu hao TSCĐ trước đó (${entryNumber})` });
    }

    const assets = await new Promise((resolve, reject) => {
      db.all(
        `SELECT * FROM fixed_assets WHERE status = 'active' AND residual_value > 0 AND original_price > 0`,
        [],
        (err, rows) => (err ? reject(err) : resolve(rows || []))
      );
    });

    if (!assets || assets.length === 0) {
      return res.status(400).json({ error: 'Không có tài sản cố định đang hoạt động còn giá trị phải khấu hao' });
    }

    const [yStr, mStr] = period.split('-');
    const lastDay = new Date(Number(yStr), Number(mStr), 0).getDate();
    const entryDate = `${period}-${String(lastDay).padStart(2, '0')}`;
    const jeId = `JE-KH-${Date.now()}`;
    let totalDep = 0;
    const items = [];

    for (const a of assets) {
      const months = Math.max(1, Number(a.depreciation_months) || 60);
      const orig = Math.max(0, Number(a.original_price) || 0);
      const resBefore = Math.max(0, Number(a.residual_value) || 0);
      const monthly = Math.min(resBefore, Math.round(orig / months));
      if (monthly <= 0) continue;
      totalDep += monthly;
      items.push({
        assetId: a.id,
        depAmt: monthly,
        accAfter: Math.round((Number(a.accumulated_depreciation) || 0) + monthly),
        resAfter: Math.max(0, Math.round(resBefore - monthly)),
      });
    }

    if (totalDep <= 0) {
      return res.status(400).json({ error: 'Tổng số khấu hao kỳ này bằng 0' });
    }

    const desc = `Trích khấu hao TSCĐ kỳ ${mStr}/${yStr} (${items.length} tài sản)`;
    await new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO accounting_journal_entries (id, entry_number, entry_date, source_module, source_label, description, total_amount, created_by)
         VALUES (?, ?, ?, 'MANUAL', 'Khấu hao TSCĐ', ?, ?, ?)`,
        [jeId, entryNumber, entryDate, desc, totalDep, userName],
        (err) => (err ? reject(err) : resolve())
      );
    });
    await new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO accounting_journal_lines (id, entry_id, line_number, account_id, account_code, account_name, type, amount, description)
         VALUES (?, ?, 1, '6424', '6424', 'Chi phí khấu hao TSCĐ', 'DEBIT', ?, ?)`,
        [`JL-KH-${Date.now()}-1`, jeId, totalDep, desc],
        (err) => (err ? reject(err) : resolve())
      );
    });
    await new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO accounting_journal_lines (id, entry_id, line_number, account_id, account_code, account_name, type, amount, description)
         VALUES (?, ?, 2, '2141', '2141', 'Hao mòn tài sản cố định hữu hình', 'CREDIT', ?, ?)`,
        [`JL-KH-${Date.now()}-2`, jeId, totalDep, desc],
        (err) => (err ? reject(err) : resolve())
      );
    });

    for (const it of items) {
      await new Promise((resolve) => {
        db.run(
          `UPDATE fixed_assets SET accumulated_depreciation = ?, residual_value = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          [it.accAfter, it.resAfter, it.assetId],
          () => resolve()
        );
      });
      await new Promise((resolve) => {
        db.run(
          `INSERT INTO fixed_asset_depreciations (id, asset_id, period, depreciation_amount, residual_value_after, journal_entry_id)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [`FAD-${period}-${it.assetId}`, it.assetId, period, it.depAmt, it.resAfter, jeId],
          () => resolve()
        );
      });
    }

    res.json({ success: true, period, totalDepreciation: totalDep, assetCount: items.length, journalEntryId: jeId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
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

// Helper: chuyển đổi danh sách tài khoản `accounting_opening_balances` sang cấu trúc form khai báo đầu kỳ
function buildDeclarationFromOpeningBalances(rows = []) {
  const byCode = new Map();
  for (const r of rows) {
    const code = String(r.account_code || '').trim();
    if (!code) continue;
    byCode.set(code, {
      debit: Math.round(Number(r.opening_debit) || 0),
      credit: Math.round(Number(r.opening_credit) || 0),
    });
  }
  const dr = (prefix) => {
    let s = 0;
    for (const [k, v] of byCode.entries()) {
      if (k === prefix || k.startsWith(prefix)) s += v.debit;
    }
    return s;
  };
  const cr = (prefix) => {
    let s = 0;
    for (const [k, v] of byCode.entries()) {
      if (k === prefix || k.startsWith(prefix)) s += v.credit;
    }
    return s;
  };
  const cashInHand = dr('111');
  const bankDeposits = dr('112');
  const shortTermInvestments = dr('128');
  const custRec = dr('131');
  const vatDed = dr('133');
  const otherRec = dr('138') + dr('141');
  const rawMaterials = dr('152');
  const workInProgress = dr('154');
  const manufacturedGoods = dr('155');
  const finishedGoods = dr('156');
  const tangibleOriginal = dr('211');
  const tangibleDepreciation = -cr('214');
  const intangibleOriginal = dr('213');
  const constructionInProgress = dr('241');
  const longTermPrepayments = dr('242');
  const suppPay = cr('331');
  const taxPay = cr('333');
  const empPay = cr('334');
  const otherPay = cr('338');
  const loans = cr('341');
  const ownerEquity = cr('411');
  const developmentFund = cr('414');
  const retained = cr('421') - dr('421');

  const bankAccounts =
    bankDeposits > 0
      ? [{ id: 'BA-1121', bankName: 'Tài khoản ngân hàng (TK 1121)', accountNumber: 'TK-1121', balance: bankDeposits }]
      : [];
  const customerDebts =
    custRec > 0
      ? [{ id: 'OB-131', customerName: 'Tổng dư Nợ phải thu khách hàng (TK 131)', projectName: 'Số dư chuyển sang từ năm trước', contractValue: custRec, paidAmount: 0, remainingAmount: custRec }]
      : [];
  const supplierDebts =
    suppPay > 0
      ? [{ id: 'OB-331', supplierName: 'Tổng dư Có phải trả người bán (TK 331)', totalAmount: suppPay, paidAmount: 0, remainingAmount: suppPay }]
      : [];

  return {
    source: 'year_end_rollover',
    cashAndInvestments: { cashInHand, bankDeposits, bankAccounts, shortTermInvestments },
    debts: {
      customerDebts,
      customerReceivablesTotal: custRec,
      prepaymentsToSuppliers: 0,
      otherShortTermReceivables: otherRec,
      supplierDebts,
      supplierPayablesTotal: suppPay,
      customerPrepayments: otherPay,
    },
    inventory: {
      rawMaterials,
      workInProgress,
      manufacturedGoods,
      finishedGoods,
      inventoryProvision: 0,
    },
    fixedAssets: {
      tangibleOriginal,
      tangibleDepreciation,
      intangibleOriginal,
      intangibleDepreciation: 0,
      constructionInProgress,
      longTermPrepayments,
      longTermReceivables: 0,
    },
    capitalAndLiabilities: {
      ownerEquity,
      developmentFund,
      retainedEarningsAccumulated: retained,
      shortTermLoans: 0,
      longTermLoans: loans,
      taxPayables: taxPay,
      vatDeductible: vatDed,
      otherTaxReceivables: 0,
      employeePayables: empPay,
    },
  };
}

// Helper: chuyển đổi form khai báo đầu kỳ sang các dòng TK chuẩn TT 99/2025/TT-BTC
function buildOpeningBalanceLinesFromDeclaration(data = {}) {
  const cash = data.cashAndInvestments || {};
  const debts = data.debts || {};
  const inv = data.inventory || {};
  const fa = data.fixedAssets || {};
  const cap = data.capitalAndLiabilities || {};

  const bankTotal = Array.isArray(cash.bankAccounts)
    ? cash.bankAccounts.reduce((s, a) => s + (Number(a.balance) || 0), 0)
    : Number(cash.bankDeposits) || 0;
  const custTotal = Array.isArray(debts.customerDebts)
    ? debts.customerDebts.reduce((s, a) => s + (Number(a.remainingAmount) || 0), 0)
    : Number(debts.customerReceivablesTotal) || 0;
  const suppTotal = Array.isArray(debts.supplierDebts)
    ? debts.supplierDebts.reduce((s, a) => s + (Number(a.remainingAmount) || 0), 0)
    : Number(debts.supplierPayablesTotal) || 0;

  const lines = [];
  const pushLine = (code, debit, credit) => {
    const dr = Math.round(Number(debit) || 0);
    const cr = Math.round(Number(credit) || 0);
    if (dr > 0 || cr > 0) lines.push({ code, debit: dr, credit: cr });
  };

  pushLine('1111', Math.max(0, Number(cash.cashInHand) || 0), 0);
  pushLine('1121', Math.max(0, bankTotal), 0);
  pushLine('128', Math.max(0, Number(cash.shortTermInvestments) || 0), 0);
  pushLine('131', Math.max(0, custTotal), Math.max(0, Number(debts.customerPrepayments) || 0));
  pushLine('133', Math.max(0, Number(cap.vatDeductible) || 0), 0);
  pushLine(
    '138',
    Math.max(0, (Number(debts.otherShortTermReceivables) || 0) + (Number(cap.otherTaxReceivables) || 0) + (Number(fa.longTermReceivables) || 0)),
    0
  );
  pushLine('1521', Math.max(0, Number(inv.rawMaterials) || 0), 0);
  pushLine('154', Math.max(0, Number(inv.workInProgress) || 0), 0);
  pushLine('155', Math.max(0, Number(inv.manufacturedGoods) || 0), 0);
  pushLine('156', Math.max(0, Number(inv.finishedGoods) || 0), 0);
  if ((Number(inv.inventoryProvision) || 0) < 0) {
    pushLine('2294', 0, Math.abs(Number(inv.inventoryProvision) || 0));
  }
  pushLine('211', Math.max(0, Number(fa.tangibleOriginal) || 0), 0);
  if ((Number(fa.tangibleDepreciation) || 0) !== 0) {
    pushLine('2141', 0, Math.abs(Number(fa.tangibleDepreciation) || 0));
  }
  pushLine('213', Math.max(0, Number(fa.intangibleOriginal) || 0), 0);
  if ((Number(fa.intangibleDepreciation) || 0) !== 0) {
    pushLine('2143', 0, Math.abs(Number(fa.intangibleDepreciation) || 0));
  }
  pushLine('241', Math.max(0, Number(fa.constructionInProgress) || 0), 0);
  pushLine('242', Math.max(0, Number(fa.longTermPrepayments) || 0), 0);
  pushLine('331', Math.max(0, Number(debts.prepaymentsToSuppliers) || 0), Math.max(0, suppTotal));
  pushLine('333', 0, Math.max(0, Number(cap.taxPayables) || 0));
  pushLine('334', 0, Math.max(0, Number(cap.employeePayables) || 0));
  pushLine('341', 0, Math.max(0, (Number(cap.shortTermLoans) || 0) + (Number(cap.longTermLoans) || 0)));
  pushLine('411', 0, Math.max(0, Number(cap.ownerEquity) || 0));
  pushLine('414', 0, Math.max(0, Number(cap.developmentFund) || 0));
  const ret = Number(cap.retainedEarningsAccumulated) || 0;
  if (ret >= 0) pushLine('4211', 0, ret);
  else pushLine('4211', Math.abs(ret), 0);

  return lines;
}

const OB_ACCOUNT_NAMES = {
  '1111': 'Tiền Việt Nam (Quỹ tiền mặt)',
  '1121': 'Tiền Việt Nam (Ngân hàng)',
  '128': 'Đầu tư nắm giữ đến ngày đáo hạn',
  '131': 'Phải thu của khách hàng',
  '133': 'Thuế GTGT được khấu trừ',
  '138': 'Phải thu khác',
  '141': 'Tạm ứng',
  '1521': 'Nguyên liệu, vật liệu chính',
  '154': 'Chi phí SXKD dở dang',
  '155': 'Thành phẩm',
  '156': 'Hàng hóa',
  '211': 'Tài sản cố định hữu hình',
  '213': 'Tài sản cố định vô hình',
  '214': 'Hao mòn tài sản cố định',
  '2141': 'Hao mòn TSCĐ hữu hình',
  '2143': 'Hao mòn TSCĐ vô hình',
  '2294': 'Dự phòng giảm giá hàng tồn kho',
  '241': 'Xây dựng cơ bản dở dang',
  '242': 'Chi phí trả trước',
  '331': 'Phải trả cho người bán',
  '333': 'Thuế và các khoản phải nộp Nhà nước',
  '3331': 'Thuế GTGT phải nộp',
  '3334': 'Thuế thu nhập doanh nghiệp',
  '334': 'Phải trả người lao động',
  '338': 'Phải trả, phải nộp khác',
  '3387': 'Doanh thu chưa thực hiện',
  '341': 'Vay và nợ thuê tài chính',
  '411': 'Vốn đầu tư của chủ sở hữu',
  '414': 'Quỹ đầu tư phát triển',
  '421': 'Lợi nhuận sau thuế chưa phân phối',
  '4211': 'LNST chưa phân phối năm trước',
};

// 3. Lấy dữ liệu khai báo số dư đầu kỳ (theo Năm tài chính — đồng bộ 2 chiều với accounting_opening_balances & opening_balance_locks)
router.get('/api/finance/initial-declaration', async (req, res) => {
  try {
    const rawPeriod = String(req.query.year || req.query.period || getCurrentDefaultPeriod()).trim();
    const yearMatch = rawPeriod.match(/^(\d{4})/);
    const year = yearMatch ? parseInt(yearMatch[1], 10) : new Date().getFullYear();
    const canonicalPeriod = `${year}-01`;

    const qGet = (sql, params = []) =>
      new Promise((resolve) => db.get(sql, params, (e, r) => resolve(e ? null : r || null)));
    const qAll = (sql, params = []) =>
      new Promise((resolve) => db.all(sql, params, (e, r) => resolve(e ? [] : r || [])));

    const [declRows, obRows, lockRow, rolloverRow] = await Promise.all([
      qAll(
        `SELECT period, data_json, updated_at
         FROM financial_initial_declarations
         WHERE period = ? OR period = ? OR period LIKE ?
         ORDER BY CASE WHEN period = ? THEN 0 WHEN period = ? THEN 1 ELSE 2 END, updated_at DESC`,
        [canonicalPeriod, String(year), `${year}-%`, canonicalPeriod, String(year)]
      ),
      qAll(
        `SELECT account_code, opening_debit, opening_credit, period
         FROM accounting_opening_balances
         WHERE period LIKE ?
         ORDER BY account_code ASC`,
        [`${year}-%`]
      ),
      qGet(`SELECT is_locked, locked_by, locked_at, note FROM opening_balance_locks WHERE year = ? LIMIT 1`, [year]),
      qGet(`SELECT from_year, to_year, net_profit, executed_by, executed_at FROM fiscal_year_rollovers WHERE to_year = ? LIMIT 1`, [year]),
    ]);

    const isNonZeroDecl = (d) => {
      if (!d || typeof d !== 'object') return false;
      const totA = Number(d.totalAssets) || 0;
      const totR = Number(d.totalResources) || 0;
      const cash = Number(d.cashAndInvestments?.cashInHand) || 0;
      const inv =
        (Number(d.inventory?.rawMaterials) || 0) +
        (Number(d.inventory?.workInProgress) || 0) +
        (Number(d.inventory?.finishedGoods) || 0);
      const eq = Number(d.capitalAndLiabilities?.ownerEquity) || 0;
      return totA > 0 || totR > 0 || cash > 0 || inv > 0 || eq > 0;
    };

    let parsedData = null;
    let declUpdatedAt = null;
    for (const r of declRows) {
      if (!r?.data_json) continue;
      try {
        const candidate = JSON.parse(r.data_json);
        if (!parsedData) {
          parsedData = candidate;
          declUpdatedAt = r.updated_at;
        }
        if (isNonZeroDecl(candidate)) {
          parsedData = candidate;
          declUpdatedAt = r.updated_at;
          break;
        }
      } catch {
        // ignore malformed row
      }
    }
    // Nếu chưa có bản khai báo có số liệu nhưng đã có số dư trong accounting_opening_balances, tự tổng hợp lên giao diện
    if ((!parsedData || !isNonZeroDecl(parsedData)) && obRows.length > 0) {
      parsedData = buildDeclarationFromOpeningBalances(obRows);
    }

    const accountBalances = obRows.map((r) => ({
      accountCode: String(r.account_code),
      accountName: OB_ACCOUNT_NAMES[String(r.account_code)] || `Tài khoản ${r.account_code}`,
      openingDebit: Math.round(Number(r.opening_debit) || 0),
      openingCredit: Math.round(Number(r.opening_credit) || 0),
      period: r.period,
    }));

    return res.json({
      success: true,
      year,
      period: canonicalPeriod,
      data: parsedData,
      updatedAt: declUpdatedAt || rolloverRow?.executed_at || null,
      accountBalances,
      lockInfo: {
        isLocked: Boolean(lockRow?.is_locked),
        lockedBy: lockRow?.locked_by || null,
        lockedAt: lockRow?.locked_at || null,
        note: lockRow?.note || '',
      },
      rolloverInfo: rolloverRow
        ? {
            fromYear: rolloverRow.from_year,
            toYear: rolloverRow.to_year,
            netProfit: Number(rolloverRow.net_profit) || 0,
            executedBy: rolloverRow.executed_by || null,
            executedAt: rolloverRow.executed_at || null,
          }
        : null,
    });
  } catch (err) {
    console.error('Error fetching initial declaration:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 3b. Tự động tổng hợp số dư đầu kỳ từ DB:
//     - mode = 'opening_db' (mặc định): kéo từ dữ liệu đầu kỳ gốc / Chốt năm trước
//     - mode = 'current_snapshot': chụp toàn bộ SỐ DƯ THỰC TẾ HIỆN TẠI (Quỹ, NH, Công nợ còn lại, Tồn kho thực tế, TSCĐ, Tạm ứng, Vay) để khởi tạo mốc mở sổ mới (vd: Năm 2027)
router.post('/api/finance/initial-declaration/auto-sync', async (req, res) => {
  try {
    const rawPeriod = String(req.body?.year || req.body?.period || getCurrentDefaultPeriod()).trim();
    const yearMatch = rawPeriod.match(/^(\d{4})/);
    const year = yearMatch ? parseInt(yearMatch[1], 10) : new Date().getFullYear();
    const canonicalPeriod = `${year}-01`;
    const mode = String(req.body?.mode || 'opening_db').trim();

    const qGet = (sql, params = []) =>
      new Promise((resolve) => db.get(sql, params, (e, r) => resolve(e ? null : r || null)));
    const qAll = (sql, params = []) =>
      new Promise((resolve) => db.all(sql, params, (e, r) => resolve(e ? [] : r || [])));
    const qRun = (sql, params = []) =>
      new Promise((resolve, reject) => db.run(sql, params, function (e) { e ? reject(e) : resolve(this); }));

    const lockRow = await qGet(`SELECT is_locked, locked_by FROM opening_balance_locks WHERE year = ? LIMIT 1`, [year]);
    if (lockRow?.is_locked) {
      return res.status(403).json({
        success: false,
        message: `Số dư đầu kỳ năm ${year} đã được khóa sổ. Vui lòng mở khóa trước khi đồng bộ lại.`,
      });
    }

    if (mode === 'current_snapshot') {
      // Chụp toàn bộ số dư thực tế hiện có trong hệ thống để khởi tạo mốc mở sổ mới cho năm tài chính `year` (Cutover)
      const [cashRows, recRows, payRows, invRows, faRows, loanRows, ledgerAuxRows, prevEqRow] = await Promise.all([
        qAll(`SELECT id, name, account_number, bank_name, type, balance FROM cash_and_bank_assets`),
        qAll(
          `SELECT id, customer_name, project_name, contract_value, paid_amount, remaining_amount
           FROM debt_receivables
           WHERE COALESCE(remaining_amount, 0) != 0
           ORDER BY remaining_amount DESC`
        ),
        qAll(
          `SELECT id, supplier_name, total_amount, paid_amount, remaining_amount
           FROM debt_payables
           WHERE COALESCE(remaining_amount, 0) != 0
           ORDER BY remaining_amount DESC`
        ),
        qAll(
          `SELECT ii.id, ii.loai, ii.giaVon, ii.giaNhap,
                  COALESCE(SUM(s.soLuong), 0) AS qty,
                  EXISTS (SELECT 1 FROM "DinhMuc" dm WHERE dm.inventoryItemId = ii.id) AS hasBom
           FROM "InventoryItem" ii
           LEFT JOIN "InventoryStock" s ON s.inventoryItemId = ii.id
           GROUP BY ii.id
           HAVING COALESCE(SUM(s.soLuong), 0) > 0`
        ),
        qAll(
          `SELECT account_code, original_price, accumulated_depreciation, residual_value
           FROM fixed_assets
           WHERE COALESCE(status, 'active') != 'disposed'`
        ),
        qAll(
          `SELECT remaining_principal, due_within_12m, term_type
           FROM bank_loans
           WHERE COALESCE(status, 'active') NOT IN ('closed', 'paid')
             AND COALESCE(remaining_principal, 0) > 0`
        ),
        qAll(
          `SELECT substr(account_code, 1, 3) AS acc3,
                  SUM(CASE WHEN type = 'DEBIT' THEN amount ELSE 0 END) AS dr,
                  SUM(CASE WHEN type = 'CREDIT' THEN amount ELSE 0 END) AS cr
           FROM accounting_journal_lines
           WHERE account_code LIKE '141%' OR account_code LIKE '133%' OR account_code LIKE '333%' OR account_code LIKE '334%'
           GROUP BY substr(account_code, 1, 3)`
        ),
        qGet(`SELECT opening_credit FROM accounting_opening_balances WHERE account_code = '411' ORDER BY period DESC LIMIT 1`),
      ]);

      let cashInHand = 0;
      const bankAccounts = [];
      for (const c of cashRows) {
        const bal = Math.max(0, Math.round(Number(c.balance) || 0));
        if (String(c.type || '').toLowerCase() === 'cash') {
          cashInHand += bal;
        } else {
          bankAccounts.push({
            id: c.id || `BA-${bankAccounts.length + 1}`,
            bankName: c.bank_name || c.name || 'Tài khoản ngân hàng',
            accountNumber: c.account_number || 'TK-1121',
            balance: bal,
          });
        }
      }
      const bankDeposits = bankAccounts.reduce((s, b) => s + b.balance, 0);

      // Phân tách chuẩn 2 bên tài khoản lưỡng tính 131 (TT 99/2025):
      // remaining > 0 -> Phải thu KH (Dư Nợ 131); remaining < 0 -> Người mua trả tiền trước (Dư Có 131)
      const customerDebts = [];
      let customerPrepayments = 0;
      recRows.forEach((r, i) => {
        const rem = Math.round(Number(r.remaining_amount) || 0);
        if (rem > 0) {
          customerDebts.push({
            id: r.id || `SNAP-131-${i + 1}`,
            customerName: r.customer_name || 'Khách hàng',
            projectName: r.project_name || `Số dư chuyển sang đầu năm ${year}`,
            contractValue: rem,
            paidAmount: 0,
            remainingAmount: rem,
          });
        } else if (rem < 0) {
          customerPrepayments += Math.abs(rem);
        }
      });
      const customerReceivablesTotal = customerDebts.reduce((s, d) => s + d.remainingAmount, 0);

      // Phân tách chuẩn 2 bên tài khoản lưỡng tính 331 (TT 99/2025):
      // remaining > 0 -> Phải trả NCC (Dư Có 331); remaining < 0 -> Trả trước cho người bán (Dư Nợ 331)
      const supplierDebts = [];
      let prepaymentsToSuppliers = 0;
      payRows.forEach((p, i) => {
        const rem = Math.round(Number(p.remaining_amount) || 0);
        if (rem > 0) {
          supplierDebts.push({
            id: p.id || `SNAP-331-${i + 1}`,
            supplierName: p.supplier_name || 'Nhà cung cấp',
            totalAmount: rem,
            paidAmount: 0,
            remainingAmount: rem,
          });
        } else if (rem < 0) {
          prepaymentsToSuppliers += Math.abs(rem);
        }
      });
      const supplierPayablesTotal = supplierDebts.reduce((s, d) => s + d.remainingAmount, 0);

      let rawMaterials = 0;
      let manufacturedGoods = 0;
      let finishedGoods = 0;
      for (const item of invRows) {
        const qty = Number(item.qty) || 0;
        const unitCost = Number(item.giaVon) > 0 ? Number(item.giaVon) : (Number(item.giaNhap) || 0);
        const val = Math.round(qty * unitCost);
        if (val <= 0) continue;
        const loai = String(item.loai || '').toLowerCase();
        if (loai === 'vat-tu' || loai.includes('vat_tu') || loai.includes('vật tư') || loai.includes('linh_kien') || loai.includes('nvl') || loai === 'material') {
          rawMaterials += val;
        } else if (loai === 'thanh-pham' || Number(item.hasBom) > 0) {
          manufacturedGoods += val;
        } else {
          finishedGoods += val;
        }
      }

      let tangibleOriginal = 0;
      let tangibleDepAbs = 0;
      let intangibleOriginal = 0;
      let intangibleDepAbs = 0;
      for (const fa of faRows) {
        const orig = Math.round(Number(fa.original_price) || 0);
        const dep = Math.round(Number(fa.accumulated_depreciation) || Math.max(0, orig - (Number(fa.residual_value) || orig)));
        if (String(fa.account_code || '').startsWith('213')) {
          intangibleOriginal += orig;
          intangibleDepAbs += Math.max(0, dep);
        } else {
          tangibleOriginal += orig;
          tangibleDepAbs += Math.max(0, dep);
        }
      }
      const tangibleDepreciation = -tangibleDepAbs;
      const intangibleDepreciation = -intangibleDepAbs;

      // Đọc số dư thực tế Tạm ứng (141), Thuế GTGT khấu trừ (133), Thuế phải nộp (333), Lương phải trả (334) từ Sổ cái
      const auxMap = new Map((ledgerAuxRows || []).map((r) => [String(r.acc3), { dr: Number(r.dr) || 0, cr: Number(r.cr) || 0 }]));
      const advRow = auxMap.get('141') || { dr: 0, cr: 0 };
      const vatInRow = auxMap.get('133') || { dr: 0, cr: 0 };
      const taxOutRow = auxMap.get('333') || { dr: 0, cr: 0 };
      const empRow = auxMap.get('334') || { dr: 0, cr: 0 };
      const otherShortTermReceivables = Math.max(0, Math.round(advRow.dr - advRow.cr));
      const vatDeductible = Math.max(0, Math.round(vatInRow.dr - vatInRow.cr));
      const taxPayables = Math.max(0, Math.round(taxOutRow.cr - taxOutRow.dr));
      const employeePayables = Math.max(0, Math.round(empRow.cr - empRow.dr));

      let shortTermLoans = 0;
      let longTermLoans = 0;
      for (const l of loanRows) {
        const rem = Math.max(0, Math.round(Number(l.remaining_principal) || 0));
        if (String(l.term_type || '') === 'short_term') {
          shortTermLoans += rem;
        } else {
          const due12 = Math.min(rem, Math.max(0, Math.round(Number(l.due_within_12m) || 0)));
          shortTermLoans += due12;
          longTermLoans += Math.max(0, rem - due12);
        }
      }

      const totalAssets =
        cashInHand +
        bankDeposits +
        customerReceivablesTotal +
        prepaymentsToSuppliers +
        otherShortTermReceivables +
        vatDeductible +
        rawMaterials +
        manufacturedGoods +
        finishedGoods +
        (tangibleOriginal + tangibleDepreciation) +
        (intangibleOriginal + intangibleDepreciation);
      const totalLiabilities =
        supplierPayablesTotal +
        customerPrepayments +
        shortTermLoans +
        longTermLoans +
        taxPayables +
        employeePayables;
      const netEquity = totalAssets - totalLiabilities;
      const prevOwnerEq = Math.round(Number(prevEqRow?.opening_credit) || 0);
      const ownerEquity = prevOwnerEq > 0 ? prevOwnerEq : Math.max(0, netEquity);
      const retainedEarningsAccumulated = netEquity - ownerEquity;

      const snapshotPayload = {
        source: 'current_snapshot',
        cashAndInvestments: { cashInHand, bankDeposits, bankAccounts, shortTermInvestments: 0 },
        debts: {
          customerDebts,
          customerReceivablesTotal,
          prepaymentsToSuppliers,
          otherShortTermReceivables,
          supplierDebts,
          supplierPayablesTotal,
          customerPrepayments,
        },
        inventory: {
          rawMaterials,
          workInProgress: 0,
          manufacturedGoods,
          finishedGoods,
          inventoryProvision: 0,
          totalInventory: rawMaterials + manufacturedGoods + finishedGoods,
        },
        fixedAssets: {
          tangibleOriginal,
          tangibleDepreciation,
          tangibleNet: tangibleOriginal + tangibleDepreciation,
          intangibleOriginal,
          intangibleDepreciation,
          intangibleNet: intangibleOriginal + intangibleDepreciation,
          constructionInProgress: 0,
          longTermPrepayments: 0,
          longTermReceivables: 0,
        },
        capitalAndLiabilities: {
          ownerEquity,
          developmentFund: 0,
          retainedEarningsAccumulated,
          shortTermLoans,
          longTermLoans,
          taxPayables,
          vatDeductible,
          otherTaxReceivables: 0,
          employeePayables,
        },
        totalAssets,
        totalResources: totalLiabilities + ownerEquity + retainedEarningsAccumulated,
        isBalanced: true,
      };

      await qRun(
        `INSERT OR REPLACE INTO financial_initial_declarations (period, data_json, updated_at)
         VALUES (?, ?, CURRENT_TIMESTAMP)`,
        [canonicalPeriod, JSON.stringify(snapshotPayload)]
      );

      const openingLines = buildOpeningBalanceLinesFromDeclaration(snapshotPayload);
      await qRun(`DELETE FROM accounting_opening_balances WHERE period LIKE ?`, [`${year}-%`]);
      let idx = 1;
      for (const ol of openingLines) {
        await qRun(
          `INSERT OR REPLACE INTO accounting_opening_balances (id, period, account_code, opening_debit, opening_credit)
           VALUES (?, ?, ?, ?, ?)`,
          [`OB-${year}-${idx++}`, canonicalPeriod, ol.code, ol.debit, ol.credit]
        );
      }

      scheduleBackgroundPrismaSync(db);

      return res.json({
        success: true,
        message: `Đã khởi tạo số dư đầu kỳ năm ${year} từ số dư thực tế hiện tại (${customerDebts.length} KH, ${supplierDebts.length} NCC, ${openingLines.length} tài khoản cân đối Nợ = Có).`,
        year,
        period: canonicalPeriod,
      });
    }

    const rolloverRow = await qGet(`SELECT from_year FROM fiscal_year_rollovers WHERE to_year = ? LIMIT 1`, [year]);
    if (rolloverRow) {
      await qRun(`DELETE FROM financial_initial_declarations WHERE period LIKE ?`, [`${year}-%`]);
      return res.json({
        success: true,
        message: `Đã đồng bộ lại số dư đầu kỳ năm ${year} từ kết quả Chốt năm ${rolloverRow.from_year}.`,
        year,
      });
    }

    // Năm tài chính đầu tiên (2026): xóa cờ chỉnh tay và kéo lại toàn bộ từ DB thực tế (Quỹ, Công nợ đầu kỳ, Kho, TSCĐ, Vay)
    await qRun(`DELETE FROM financial_initial_declarations WHERE period LIKE ?`, [`${year}-%`]);
    await syncPrismaFinanceToAccountingTables(db);

    return res.json({
      success: true,
      message: `Đã tự động tổng hợp số dư đầu kỳ năm ${year} từ dữ liệu DB thực tế (Quỹ, Công nợ đầu kỳ, Kho, TSCĐ).`,
      year,
    });
  } catch (err) {
    console.error('Error auto-syncing initial declaration:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
});

// 4. Lưu / cập nhật dữ liệu khai báo số dư đầu kỳ (có kiểm tra khóa sổ & đồng bộ 2 chiều sang accounting_opening_balances)
router.post('/api/finance/initial-declaration', async (req, res) => {
  try {
    const rawPeriod = String(req.body?.year || req.body?.period || getCurrentDefaultPeriod()).trim();
    const yearMatch = rawPeriod.match(/^(\d{4})/);
    const year = yearMatch ? parseInt(yearMatch[1], 10) : new Date().getFullYear();
    const canonicalPeriod = `${year}-01`;
    const data = req.body?.data;
    const confirmClearAll = Boolean(req.body?.confirmClearAll);
    if (!data) {
      return res.status(400).json({ success: false, message: 'Dữ liệu khai báo không hợp lệ' });
    }

    const qGet = (sql, params = []) =>
      new Promise((resolve) => db.get(sql, params, (e, r) => resolve(e ? null : r || null)));
    const qRun = (sql, params = []) =>
      new Promise((resolve, reject) => db.run(sql, params, function (e) { e ? reject(e) : resolve(this); }));

    const lockRow = await qGet(`SELECT is_locked, locked_by FROM opening_balance_locks WHERE year = ? LIMIT 1`, [year]);
    if (lockRow?.is_locked) {
      return res.status(403).json({
        success: false,
        message: `Số dư đầu kỳ năm ${year} đã được khóa sổ${lockRow.locked_by ? ` bởi ${lockRow.locked_by}` : ''}. Vui lòng mở khóa tại trang Khóa kỳ & Kiểm soát nội bộ trước khi chỉnh sửa.`,
      });
    }

    const openingLines = buildOpeningBalanceLinesFromDeclaration(data);
    if (openingLines.length === 0 && !confirmClearAll) {
      return res.status(400).json({
        success: false,
        message: 'Không thể lưu bản khai báo trống (toàn bộ bằng 0 đ). Nếu muốn xóa sạch về 0, hãy dùng nút "Xóa sạch về 0".',
      });
    }

    const payloadToSave = { ...data, source: 'manual' };
    await qRun(
      `INSERT OR REPLACE INTO financial_initial_declarations (period, data_json, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)`,
      [canonicalPeriod, JSON.stringify(payloadToSave)]
    );

    // Đồng bộ 2 chiều sang bảng accounting_opening_balances cho đúng năm tài chính
    await qRun(`DELETE FROM accounting_opening_balances WHERE period LIKE ?`, [`${year}-%`]);
    let idx = 1;
    for (const ol of openingLines) {
      await qRun(
        `INSERT OR REPLACE INTO accounting_opening_balances (id, period, account_code, opening_debit, opening_credit)
         VALUES (?, ?, ?, ?, ?)`,
        [`OB-${year}-${idx++}`, canonicalPeriod, ol.code, ol.debit, ol.credit]
      );
    }

    // Đánh dấu đồng bộ sổ cái chạy nền
    scheduleBackgroundPrismaSync(db);

    return res.json({
      success: true,
      message: `Đã lưu và đồng bộ số dư đầu kỳ năm ${year} sang Sổ cái kế toán (${openingLines.length} tài khoản).`,
      year,
      period: canonicalPeriod,
      syncedAccountsCount: openingLines.length,
    });
  } catch (err) {
    console.error('Error saving initial declaration:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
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
    LEFT JOIN Customer cust ON d.customer_id = cust.id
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

    // Đính kèm chi tiết cấu thành đơn bán hàng (Tiền hàng, Chiết khấu, VAT, Chi phí khác) cho chế độ "Xem phụ phí"
    db.all('SELECT id, code, tongTien, discount, vat, ghiChu FROM "SaleOrder"', [], (_soErr, soRows) => {
      if (_soErr || !Array.isArray(soRows) || soRows.length === 0) {
        return res.json(formatted);
      }
      db.all('SELECT saleOrderId, soLuong, donGia, thanhTien FROM "SaleOrderItem"', [], (_itErr, itRows) => {
        const itemsByOrderId = new Map();
        if (!_itErr && Array.isArray(itRows)) {
          for (const it of itRows) {
            if (!itemsByOrderId.has(it.saleOrderId)) itemsByOrderId.set(it.saleOrderId, []);
            itemsByOrderId.get(it.saleOrderId).push(it);
          }
        }
        const breakdownByCode = new Map();
        for (const so of soRows) {
          const codeKey = String(so.code || '').trim();
          if (!codeKey) continue;
          const its = itemsByOrderId.get(so.id) || [];
          const grossAmount = Math.round(its.reduce((s, x) => s + (Number(x.soLuong) || 0) * (Number(x.donGia) || 0), 0));
          const subtotal = Math.round(
            its.reduce((s, x) => s + (Number(x.thanhTien) > 0 ? Number(x.thanhTien) : (Number(x.soLuong) || 0) * (Number(x.donGia) || 0)), 0)
          );
          const lineDiscount = Math.max(0, grossAmount - subtotal);
          const orderDiscountPct = Math.min(100, Math.max(0, Number(so.discount) || 0));
          const orderDiscount = subtotal > 0 && orderDiscountPct > 0 ? Math.round((subtotal * orderDiscountPct) / 100) : 0;
          const totalDiscount = lineDiscount + orderDiscount;
          const afterDiscount = Math.max(0, subtotal - orderDiscount);
          const rawVat = Math.max(0, Number(so.vat) || 0);
          const vatRate = rawVat > 0 && rawVat <= 100 ? rawVat : 0;
          const vatAmount =
            vatRate > 0
              ? Math.round((afterDiscount * vatRate) / 100)
              : rawVat > 100
                ? Math.round(rawVat)
                : 0;
          let otherFee = 0;
          const m = String(so.ghiChu || '').match(/Chi\s*phí\s*khác\s*:\s*([\d.,]+)/i);
          if (m) otherFee = Math.max(0, Math.round(Number(m[1].replace(/[^\d]/g, '')) || 0));

          breakdownByCode.set(codeKey, {
            grossAmount: grossAmount || Number(so.tongTien) || 0,
            lineDiscount,
            orderDiscountPct,
            orderDiscount,
            totalDiscount,
            vatRate,
            vatAmount,
            otherFee,
            netTotal: Math.round(Number(so.tongTien) || 0),
          });
        }

        for (const item of formatted) {
          if (Array.isArray(item.entries)) {
            item.entries = item.entries.map((ent) => {
              const bd = breakdownByCode.get(String(ent.code || '').trim());
              return bd ? { ...ent, priceBreakdown: bd } : ent;
            });
          }
        }
        res.json(formatted);
      });
    });
  });
});

// Tra cứu danh sách hàng hoá chi tiết theo mã đơn hàng hoặc mã chứng từ phát sinh (kể cả hàng bán trả lại)
function enrichFallbackItemsWithPricing(db, code, items, done) {
  if (!Array.isArray(items) || items.length === 0) return done([]);
  const hasAllPrices = items.every((it) => Number(it.donGia || it.price || 0) > 0);
  if (hasAllPrices) return done(items);

  const isPurchase = String(code || '').toUpperCase().startsWith('PO-');
  const codes = [...new Set(items.map((it) => String(it.inventoryCode || it.productCode || '').trim()).filter(Boolean))];
  const names = [...new Set(items.map((it) => String(it.tenHang || it.productName || '').trim().toLowerCase()).filter(Boolean))];

  const invSql =
    codes.length > 0 || names.length > 0
      ? `SELECT id, code, tenHang, donVi, giaBan, giaNhap, giaVon FROM InventoryItem
         WHERE ${[
           codes.length > 0 ? `code IN (${codes.map(() => '?').join(',')})` : '',
           names.length > 0 ? `LOWER(TRIM(tenHang)) IN (${names.map(() => '?').join(',')})` : '',
         ].filter(Boolean).join(' OR ')}`
      : null;
  const invParams = [...codes, ...names];

  const runEnrich = (invRows) => {
    const byCode = new Map();
    const byName = new Map();
    (invRows || []).forEach((r) => {
      if (r.code) byCode.set(String(r.code).trim().toUpperCase(), r);
      if (r.tenHang) byName.set(String(r.tenHang).trim().toLowerCase(), r);
    });

    db.get(`SELECT amount FROM Debt WHERE referenceId = ? LIMIT 1`, [code], (_dErr, dRow) => {
      const debtAmount = Math.max(0, Math.round(Number(dRow?.amount) || 0));
      const mapped = items.map((it) => {
        const qty = Math.max(1, Number(it.soLuong || it.quantity) || 1);
        const cKey = String(it.inventoryCode || it.productCode || '').trim().toUpperCase();
        const nKey = String(it.tenHang || it.productName || '').trim().toLowerCase();
        const inv = (cKey && byCode.get(cKey)) || (nKey && byName.get(nKey)) || null;
        const catalogPrice = isPurchase
          ? Number(inv?.giaNhap || inv?.giaVon || 0)
          : Number(inv?.giaBan || inv?.giaNhap || 0);
        const price = Number(it.donGia || it.price || 0) > 0 ? Number(it.donGia || it.price) : catalogPrice;
        const total = Number(it.thanhTien || it.total || 0) > 0 ? Number(it.thanhTien || it.total) : qty * price;
        return {
          ...it,
          soLuong: qty,
          donGia: Math.round(price),
          thanhTien: Math.round(total),
          donViTinh: it.donViTinh || it.donVi || inv?.donVi || 'Bộ',
          inventoryCode: it.inventoryCode || inv?.code || '',
        };
      });

      if (debtAmount > 0) {
        const rawSum = mapped.reduce((s, it) => s + (Number(it.thanhTien) || 0), 0);
        const totalQty = mapped.reduce((s, it) => s + (Number(it.soLuong) || 1), 0);
        if (rawSum <= 0 && totalQty > 0) {
          let acc = 0;
          mapped.forEach((it, idx) => {
            if (idx === mapped.length - 1) {
              it.thanhTien = Math.max(0, debtAmount - acc);
            } else {
              it.thanhTien = Math.round((debtAmount * it.soLuong) / totalQty);
              acc += it.thanhTien;
            }
            it.donGia = Math.round(it.thanhTien / it.soLuong);
          });
        } else if (rawSum > 0 && rawSum !== debtAmount) {
          let acc = 0;
          mapped.forEach((it, idx) => {
            if (idx === mapped.length - 1) {
              it.thanhTien = Math.max(0, debtAmount - acc);
            } else {
              it.thanhTien = Math.round((it.thanhTien / rawSum) * debtAmount);
              acc += it.thanhTien;
            }
            it.donGia = Math.round(it.thanhTien / it.soLuong);
          });
        }
      }
      done(mapped);
    });
  };

  if (invSql) {
    db.all(invSql, invParams, (_e, rows) => runEnrich(rows));
  } else {
    runEnrich([]);
  }
}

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
      return db.get(
        'SELECT tongTien, discount, vat, ghiChu FROM "SaleOrder" WHERE code = ? OR id = ? LIMIT 1',
        [code, code],
        (_soErr, so) => {
          let priceBreakdown = null;
          if (so) {
            const grossAmount = Math.round(
              rows.reduce((s, x) => s + (Number(x.soLuong) || 0) * (Number(x.donGia) || 0), 0)
            );
            const subtotal = Math.round(
              rows.reduce(
                (s, x) => s + (Number(x.thanhTien) > 0 ? Number(x.thanhTien) : (Number(x.soLuong) || 0) * (Number(x.donGia) || 0)),
                0
              )
            );
            const lineDiscount = Math.max(0, grossAmount - subtotal);
            const orderDiscountPct = Math.min(100, Math.max(0, Number(so.discount) || 0));
            const orderDiscount =
              subtotal > 0 && orderDiscountPct > 0 ? Math.round((subtotal * orderDiscountPct) / 100) : 0;
            const afterDiscount = Math.max(0, subtotal - orderDiscount);
            const rawVat = Math.max(0, Number(so.vat) || 0);
            const vatRate = rawVat > 0 && rawVat <= 100 ? rawVat : 0;
            const vatAmount =
              vatRate > 0 ? Math.round((afterDiscount * vatRate) / 100) : rawVat > 100 ? Math.round(rawVat) : 0;
            let otherFee = 0;
            const m = String(so.ghiChu || '').match(/Chi\s*phí\s*khác\s*:\s*([\d.,]+)/i);
            if (m) otherFee = Math.max(0, Math.round(Number(m[1].replace(/[^\d]/g, '')) || 0));
            priceBreakdown = {
              kind: 'sale',
              grossAmount: grossAmount || Math.round(Number(so.tongTien) || 0),
              lineDiscount,
              orderDiscountPct,
              orderDiscount,
              totalDiscount: lineDiscount + orderDiscount,
              vatRate,
              vatAmount,
              otherFee,
              netTotal: Math.round(Number(so.tongTien) || 0),
            };
          }
          return res.json({ success: true, items: rows, priceBreakdown });
        }
      );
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
        return db.get(
          'SELECT tongTien, discount, vat, shippingFee FROM "PurchaseOrder" WHERE code = ? OR id = ? OR code LIKE ? LIMIT 1',
          [code, code, `%${code}%`],
          (_pErr, po) => {
            let priceBreakdown = null;
            if (po) {
              const grossAmount = Math.round(
                poRows.reduce(
                  (s, x) => s + (Number(x.thanhTien) > 0 ? Number(x.thanhTien) : (Number(x.soLuong) || 0) * (Number(x.donGia) || 0)),
                  0
                )
              );
              const discountPct = Math.min(100, Math.max(0, Number(po.discount) || 0));
              const discountAmount =
                grossAmount > 0 && discountPct > 0 ? Math.round((grossAmount * discountPct) / 100) : 0;
              const afterDiscount = Math.max(0, grossAmount - discountAmount);
              const vatRate = Math.min(100, Math.max(0, Number(po.vat) || 0));
              const vatAmount =
                afterDiscount > 0 && vatRate > 0 ? Math.round((afterDiscount * vatRate) / 100) : 0;
              const shippingFee = Math.max(0, Math.round(Number(po.shippingFee) || 0));
              priceBreakdown = {
                kind: 'purchase',
                grossAmount: grossAmount || Math.round(Number(po.tongTien) || 0),
                discountPct,
                discountAmount,
                vatRate,
                vatAmount,
                shippingFee,
                netTotal: Math.round(Number(po.tongTien) || 0),
              };
            }
            return res.json({ success: true, items: poRows, priceBreakdown });
          }
        );
      }

      // Kiểm tra bản sao bất biến debt_order_snapshots (khi đơn hàng gốc đã bị xóa)
      db.get(
        "SELECT items_json FROM debt_order_snapshots WHERE order_code = ? OR order_id = ? LIMIT 1",
        [code, code],
        (snapErr, snapRow) => {
          if (!snapErr && snapRow?.items_json) {
            try {
              const snapItems = JSON.parse(snapRow.items_json);
              if (Array.isArray(snapItems) && snapItems.length > 0) {
                return res.json({ success: true, items: snapItems });
              }
            } catch {}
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
                        donViTinh: it.unit || it.donViTinh || it.donVi || inv?.donVi || 'cái',
                        inventoryCode: it.model || inv?.code || '',
                        inventoryName: inv?.tenHang || it.productName || '',
                      };
                    });
                    return enrichFallbackItemsWithPricing(db, code, mapped, (enriched) =>
                      res.json({ success: true, items: enriched })
                    );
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
            return enrichFallbackItemsWithPricing(db, code, mapped, (enriched) =>
              res.json({ success: true, items: enriched })
            );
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
        const wherePartner = custId
          ? `"customerId" = ?`
          : `(LOWER(TRIM(COALESCE("partnerName", ''))) = LOWER(?) OR (? != '' AND LOWER(TRIM(COALESCE("partnerName", ''))) = ?))`;
        const paramsPartner = custId ? [custId] : [custName, cleanFirstPart, cleanFirstPart];
        db.get(
          `SELECT * FROM "Debt"
           WHERE "type" IN ('RECEIVABLE', 'phai-thu')
             AND (LOWER(COALESCE("referenceId", '')) LIKE '%dư nợ%' OR LOWER(COALESCE("referenceId", '')) LIKE '%đầu kỳ%')
             AND ${wherePartner}
           ORDER BY "createdAt" ASC
           LIMIT 1`,
          paramsPartner,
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
        const whereClause = custId
          ? `(customer_id = ? OR id = ?)`
          : `(LOWER(TRIM(customer_name)) = LOWER(?) OR id = ?)`;
        const whereParams = custId ? [custId, id] : [custName, id];
        db.run(
          `UPDATE debt_receivables
           SET customer_address = COALESCE(NULLIF(?, ''), customer_address),
               due_date = COALESCE(NULLIF(?, ''), due_date),
               notes = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE ${whereClause}`,
          [b.customerAddress || '', b.dueDate || '', b.notes || '', ...whereParams],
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
    bankAccountId,
    cashAssetId,
    bankAccount,
    bankRef,
    payerName,
    payerAddress,
    accountant,
    originalDocsCount,
  } = req.body || {};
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
    if (err) {
      console.error('[POST /api/debts/receivables/:id/payments] SELECT error:', err.message);
      return res.status(500).json({ error: err.message });
    }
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

    const explicitTxType = String(req.body.txType || '').trim().toLowerCase();
    const NON_CASH_REC_TYPES = [
      'trade_discount',
      'price_reduction',
      'return_deduction',
      'payment_discount',
      'sales_bonus',
      'discount',
      'bonus',
      'adjustment',
    ];
    const isNonCashAdjustment =
      Boolean(req.body.isNonCash) ||
      NON_CASH_REC_TYPES.includes(explicitTxType) ||
      (Boolean(debitAccount) && !String(debitAccount).startsWith('111') && !String(debitAccount).startsWith('112'));
    const isCustomerAdvance =
      !isNonCashAdjustment &&
      (explicitTxType === 'advance' ||
        Boolean(req.body.isAdvance) ||
        Number(row.contract_value || 0) === 0 ||
        entries.length === 0);
    const resolvedTxType = [
      'payment',
      'advance',
      'trade_discount',
      'price_reduction',
      'payment_discount',
      'sales_bonus',
      'discount',
      'bonus',
      'adjustment',
      'return_deduction',
      'reconciliation',
    ].includes(explicitTxType)
      ? explicitTxType
      : isCustomerAdvance
        ? 'advance'
        : 'payment';
    const txTypeLabelMap = {
      payment: 'Phiếu thu',
      advance: 'Khách trả trước',
      trade_discount: 'Chiết khấu thương mại',
      price_reduction: 'Giảm giá hàng bán',
      return_deduction: 'Hàng bán bị trả lại / Giảm trừ nợ',
      payment_discount: 'Chiết khấu thanh toán',
      sales_bonus: 'Thưởng hỗ trợ bán hàng',
      discount: 'Chiết khấu thương mại',
      bonus: 'Thưởng doanh số',
      adjustment: 'Điều chỉnh công nợ',
      reconciliation: 'Đối soát',
    };

    const defaultPrefix = isNonCashAdjustment
      ? resolvedTxType.includes('bonus')
        ? 'TH'
        : resolvedTxType.includes('discount')
          ? 'CK'
          : 'GT'
      : 'PT';
    const resolvedVCode = receiptCode || `${defaultPrefix}-${Date.now().toString().slice(-6)}`;
    const vatRateVal = Math.max(0, Number(req.body.vatRate || 0));
    const vatAmtVal = Math.max(0, Math.round(Number(req.body.vatAmount || 0)));
    const netAmtVal =
      vatAmtVal > 0 && vatAmtVal < payAmt
        ? payAmt - vatAmtVal
        : Math.max(0, Math.round(Number(req.body.netAmount || payAmt)));

    const payRecord = {
      id: `PAY-${Date.now()}`,
      code: resolvedVCode,
      receiptCode: resolvedVCode,
      title:
        actualNote ||
        (isNonCashAdjustment
          ? `${txTypeLabelMap[resolvedTxType] || 'Giảm trừ công nợ'} - ${row.customer_name || ''}`
          : isCustomerAdvance
            ? `Khách hàng trả tiền trước (Ứng trước) - ${row.customer_name || ''}`
            : `Thu tiền khách hàng theo phiếu ${resolvedVCode}`),
      date: actualDate,
      time: actualTime,
      amount: payAmt,
      netAmount: netAmtVal,
      vatRate: vatRateVal,
      vatAmount: vatAmtVal,
      method: isNonCashAdjustment ? 'Bù trừ công nợ' : actualMethod,
      note: actualNote,
      isAdvance: isCustomerAdvance,
      isNonCash: isNonCashAdjustment,
      txType: resolvedTxType,
      type: isNonCashAdjustment ? 'adjustment' : 'receipt',
      typeLabel: txTypeLabelMap[resolvedTxType] || 'Phiếu thu',
      debitAccount: actualDebit,
      creditAccount: actualCredit,
      bankAccountId: isNonCashAdjustment ? '' : bankAccountId || cashAssetId || '',
      bankAccount: isNonCashAdjustment ? '' : bankAccount || '',
      bankRef: isNonCashAdjustment ? '' : bankRef || '',
      payerName: payerName || row.customer_name || '',
      payerAddress: payerAddress || row.customer_address || '',
      accountant: accountant || 'Kế toán công nợ',
      adjustmentInvoiceNo: String(req.body.adjustmentInvoiceNo || '').trim(),
      originalDocsCount: originalDocsCount || '',
    };

    if (!targetStage) {
      targetStage = {
        id: `STG-ADV-${Date.now()}`,
        code: `UT-${resolvedVCode}`,
        entryKind: isCustomerAdvance ? 'advance' : 'payment',
        txType: resolvedTxType,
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
    // Cho phép số dư âm khi khách hàng thanh toán vượt công nợ (ứng trước / dư Có TK 131)
    const newRemaining = contractVal - newPaid;
    const isOverpaid = newRemaining < 0;
    const newStatus = newRemaining <= 0 ? 'completed' : (newPaid > 0 ? 'in_progress' : 'ontime');
    const newStatusLabel = isOverpaid || (isCustomerAdvance && contractVal === 0)
      ? 'Khách ứng trước'
      : newRemaining === 0
        ? 'Đã thu đủ'
        : newPaid > 0
          ? 'Đang thu'
          : 'Trong hạn thanh toán';

    // Lưu đồng thời vào bảng Prisma Debt để đồng bộ bền vững khi syncPrismaFinanceToAccountingTables chạy
    const nowEpoch = Date.now();
    const recordEpoch = parsedPayDate.epochMs;
    const finalTxType = isOverpaid && resolvedTxType === 'payment' ? 'payment' : resolvedTxType;
    db.run(
      `INSERT OR REPLACE INTO "Debt" (
        "id", "type", "customerId", "partnerName", "amount", "paidAmount",
        "dueDate", "status", "description", "referenceId", "createdAt", "updatedAt",
        "txType", "debitAccount", "creditAccount", "isNonCash"
      ) VALUES (?, 'RECEIVABLE', ?, ?, 0, ?, ?, 'PAID', ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        finalTxType,
        actualDebit,
        actualCredit,
        isNonCashAdjustment ? 1 : 0,
      ],
      (debtInsertErr) => {
        if (debtInsertErr) {
          console.error('[POST /api/debts/receivables/:id/payments] INSERT Debt error:', debtInsertErr.message);
          return res.status(500).json({ error: debtInsertErr.message });
        }

        db.run(
          'UPDATE debt_receivables SET paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [newPaid, newRemaining, newStatus, newStatusLabel, JSON.stringify(entries), id],
          function(updateErr) {
            if (updateErr) {
              console.error('[POST /api/debts/receivables/:id/payments] UPDATE debt_receivables error:', updateErr.message);
              return res.status(500).json({ error: updateErr.message });
            }
        // Tự động ghi / cập nhật vào bảng financial_vouchers để sẵn sàng truy xuất lại
        const vCode = payRecord.code || payRecord.receiptCode;
        const notesStr = [
          bankAccount ? `TK Thụ hưởng: ${bankAccount}` : '',
          bankRef ? `Số GD/UNC: ${bankRef}` : '',
          originalDocsCount ? `Kèm theo: ${originalDocsCount}` : '',
          actualNote ? `Ghi chú: ${actualNote}` : '',
        ].filter(Boolean).join(' | ');

        const voucherMetaJson = JSON.stringify({
          cashAssetId: bankAccountId || cashAssetId || payRecord.bankAccountId || '',
          bankAccountId: bankAccountId || cashAssetId || payRecord.bankAccountId || '',
          bankAccount: bankAccount || '',
          bankRef: bankRef || '',
        });
        const vSql = `
          INSERT INTO financial_vouchers (
            id, voucher_code, voucher_type, date, partner_type, partner_name, partner_code,
            payer_receiver_name, address, amount, reason, payment_method, debit_account,
            credit_account, reference_code, stage_title, notes, creator, accountant,
            cashier, director, has_stamp, status, metadata_json, updated_at
          ) VALUES (?, ?, 'receipt', ?, 'customer', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'completed', ?, CURRENT_TIMESTAMP)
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
            metadata_json = excluded.metadata_json,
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
            voucherMetaJson,
          ],
          (vErr) => {
            if (vErr) console.warn('Lỗi ghi financial_vouchers từ thu nợ:', vErr.message);
          }
        );

        const sendResponse = () => {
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
        };

        // Đồng bộ tăng số dư quỹ tiền mặt (TK 1111) hoặc ngân hàng (TK 1121) chỉ khi là phiếu thu tiền thật (không phải bù trừ công nợ)
        if (!isNonCashAdjustment && payAmt > 0 && (actualDebit === '1111' || actualDebit === '1121')) {
          updateCashOrBankBalance(
            db,
            {
              accountId: bankAccountId || cashAssetId || payRecord.bankAccountId || null,
              isCash: actualDebit === '1111',
              delta: payAmt,
            },
            sendResponse
          );
        } else {
          sendResponse();
        }
          }
        );
      }
    );
  });
});

// Tự động tính gợi ý thưởng doanh số / chiết khấu thương mại theo Tháng / Quý / Năm dựa trên chính sách đại lý
router.get('/api/debts/receivables/:id/bonus-suggestion', (req, res) => {
  const { id } = req.params;
  const period = ['month', 'quarter', 'year'].includes(String(req.query.period || '').toLowerCase())
    ? String(req.query.period).toLowerCase()
    : 'quarter';
  const now = new Date();
  const year = Number(req.query.year) || now.getFullYear();
  const defaultIdx = period === 'month' ? now.getMonth() + 1 : Math.floor(now.getMonth() / 3) + 1;
  const periodIndex = Number(req.query.periodIndex) || defaultIdx;

  let startMonth = 1;
  let endMonth = 12;
  let periodLabel = `Năm ${year}`;
  if (period === 'month') {
    startMonth = Math.min(12, Math.max(1, periodIndex));
    endMonth = startMonth;
    periodLabel = `Tháng ${String(startMonth).padStart(2, '0')}/${year}`;
  } else if (period === 'quarter') {
    const q = Math.min(4, Math.max(1, periodIndex));
    startMonth = (q - 1) * 3 + 1;
    endMonth = q * 3;
    periodLabel = `Quý ${q}/${year}`;
  }

  const startMs = new Date(year, startMonth - 1, 1, 0, 0, 0).getTime();
  const endMs = new Date(year, endMonth, 0, 23, 59, 59, 999).getTime();

  const extractPct = (text, fallback) => {
    const m = String(text || '').match(/(\d+(?:[.,]\d+)?)\s*%/);
    if (!m) return fallback;
    const n = parseFloat(m[1].replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };

  db.get('SELECT * FROM debt_receivables WHERE id = ? OR code = ?', [id, id], (err, recRow) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!recRow) return res.status(404).json({ error: 'Không tìm thấy công nợ khách hàng' });

    const customerQuery = recRow.customer_id
      ? 'SELECT * FROM "Customer" WHERE id = ? OR LOWER(name) = LOWER(?) LIMIT 1'
      : 'SELECT * FROM "Customer" WHERE LOWER(name) = LOWER(?) LIMIT 1';
    const customerParams = recRow.customer_id
      ? [recRow.customer_id, recRow.customer_name || '']
      : [recRow.customer_name || ''];

    db.get(customerQuery, customerParams, (_cErr, custRow) => {
      const targetCustomerId = custRow?.id || recRow.customer_id || '';
      const saleSql = targetCustomerId
        ? `SELECT id, code, ngayDat, tongTien, trangThai FROM "SaleOrder" WHERE customerId = ? AND LOWER(COALESCE(trangThai, '')) NOT IN ('cancelled', 'draft', 'rejected', 'huy')`
        : `SELECT id, code, ngayDat, tongTien, trangThai FROM "SaleOrder" WHERE 1=0`;

      db.all(saleSql, targetCustomerId ? [targetCustomerId] : [], (_oErr, orders) => {
        const orderList = Array.isArray(orders) ? orders : [];
        let periodRevenue = 0;
        let orderCount = 0;

        for (const o of orderList) {
          const ts = typeof o.ngayDat === 'number' ? o.ngayDat : new Date(o.ngayDat || 0).getTime();
          if (Number.isFinite(ts) && ts >= startMs && ts <= endMs) {
            periodRevenue += Math.max(0, Number(o.tongTien) || 0);
            orderCount++;
          }
        }

        // Nếu không có SaleOrder khớp trực tiếp, tính bổ sung từ entries_json của công nợ trong kỳ
        let entries = [];
        try { entries = JSON.parse(recRow.entries_json || '[]'); } catch {}
        let alreadyAwarded = 0;
        const parseDateToMs = (dStr) => {
          const s = String(dStr || '').trim();
          const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
          if (dmy) return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])).getTime();
          const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
          if (ymd) return new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])).getTime();
          return 0;
        };

        if (periodRevenue === 0) {
          for (const ent of entries) {
            if (ent.isOpening || ent.entryKind === 'advance') continue;
            const eMs = parseDateToMs(ent.date);
            if (eMs >= startMs && eMs <= endMs) {
              const v = Math.max(0, Number(ent.contractValue || ent.amount || 0));
              if (v > 0) {
                periodRevenue += v;
                orderCount++;
              }
            }
          }
        }

        for (const ent of entries) {
          const pays = Array.isArray(ent.payments) ? ent.payments : [];
          for (const p of pays) {
            if (['trade_discount', 'sales_bonus', 'bonus', 'discount'].includes(String(p.txType || '').toLowerCase())) {
              const pMs = parseDateToMs(p.date);
              if (pMs >= startMs && pMs <= endMs) {
                alreadyAwarded += Math.max(0, Number(p.netAmount || p.amount || 0));
              }
            }
          }
        }

        // Đọc chính sách thưởng của đại lý từ Customer
        const annualCommitment = Number(String(custRow?.doanhSoCamKet || '').replace(/[^\d]/g, '')) || 0;
        const periodTarget =
          annualCommitment > 0
            ? period === 'year'
              ? annualCommitment
              : period === 'quarter'
                ? Math.round(annualCommitment / 4)
                : Math.round(annualCommitment / 12)
            : period === 'year'
              ? 1_000_000_000
              : period === 'quarter'
                ? 250_000_000
                : 80_000_000;

        const baseRate = extractPct(custRow?.thuongDoanhSoNam, period === 'year' ? 2 : period === 'quarter' ? 1.5 : 1);
        const exceedRate = extractPct(custRow?.thuongVuotDoanhSo, 3);
        const paymentBonusRate = extractPct(custRow?.thuongThanhToan, 2);

        const achievementPct = periodTarget > 0 ? Math.round((periodRevenue / periodTarget) * 1000) / 10 : 0;
        let grossSuggestedBonus = 0;
        let policySummary = '';

        if (periodRevenue <= 0) {
          policySummary = `Chưa có doanh số phát sinh trong ${periodLabel}`;
        } else if (periodRevenue >= periodTarget) {
          const basePart = Math.round((periodTarget * baseRate) / 100);
          const exceedPart = Math.round(((periodRevenue - periodTarget) * exceedRate) / 100);
          grossSuggestedBonus = basePart + exceedPart;
          policySummary =
            exceedPart > 0
              ? `Đạt ${achievementPct}% chỉ tiêu (${baseRate}% định mức + ${exceedRate}% phần vượt)`
              : `Đạt ${achievementPct}% chỉ tiêu (${baseRate}% doanh số)`;
        } else {
          // Chưa đạt 100% chỉ tiêu: gợi ý mức chiết khấu thương mại bậc cơ bản nếu >= 50% chỉ tiêu
          if (achievementPct >= 50) {
            const partialRate = Math.round((baseRate / 2) * 10) / 10;
            grossSuggestedBonus = Math.round((periodRevenue * partialRate) / 100);
            policySummary = `Đạt ${achievementPct}% chỉ tiêu (gợi ý bậc khuyến khích ${partialRate}%)`;
          } else {
            policySummary = `Đạt ${achievementPct}% chỉ tiêu ${periodLabel} (chưa đạt ngưỡng thưởng 50%)`;
          }
        }

        const suggestedBonus = Math.max(0, grossSuggestedBonus - alreadyAwarded);

        res.json({
          success: true,
          period,
          year,
          periodIndex,
          periodLabel,
          customerName: recRow.customer_name || custRow?.name || '',
          orderCount,
          periodRevenue,
          periodTarget,
          annualCommitment,
          achievementPct,
          baseRate,
          exceedRate,
          paymentBonusRate,
          grossSuggestedBonus,
          alreadyAwarded,
          suggestedBonus,
          policySummary,
          hasCustomPolicy: Boolean(annualCommitment > 0 || custRow?.thuongDoanhSoNam),
        });
      });
    });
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
          let removedPayableCash = false;
          let removedPayableBankAccountId = '';
          let removedPayableAmt = 0;
          pEntries = pEntries.filter((e) => {
            const eCode = String(e.code || e.receiptCode || '').trim();
            const eId = String(e.id || '').trim();
            if ((targetCode && eCode === targetCode) || (targetId && eId === targetId)) {
              const eAmt = Number(e.paidAmount ?? e.amount ?? e.totalAmount) || 0;
              removedReceiptAmount += eAmt;
              const isActualPayment =
                !e.isReconciliation &&
                e.type !== 'reconciliation' &&
                !String(eCode).startsWith('DS-') &&
                (e.type === 'payment' ||
                  e.voucherType === 'payment' ||
                  e.statusLabel === 'Đã chi tiền' ||
                  String(eCode).startsWith('PC-') ||
                  String(eCode).startsWith('UNC-') ||
                  String(eCode).startsWith('CHI-'));
              if (isActualPayment && eAmt > 0) {
                removedPayableAmt += eAmt;
                removedPayableCash =
                  e.creditAccount === '1111' ||
                  String(e.paymentMethod || '').toLowerCase().includes('tiền mặt');
                removedPayableBankAccountId = String(e.bankAccountId || '').trim();
              }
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

            if (removedPayableAmt > 0) {
              updateCashOrBankBalance(db, {
                accountId: removedPayableBankAccountId || null,
                isCash: removedPayableCash,
                delta: removedPayableAmt,
              });
            }
          }
        }
      }

      // 2. Xóa khỏi financial_vouchers, financial_expenses và cập nhật payment_orders liên quan (nếu là phiếu chi)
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
      await new Promise((resolve) => {
        db.run(
          `DELETE FROM financial_expenses WHERE code = ? OR id = ?`,
          [targetCode, `EXP-${targetCode.replace(/^PC-/, '')}`],
          () => resolve()
        );
      });
      await new Promise((resolve) => {
        db.run(
          `UPDATE payment_orders
           SET status = 'cancelled', status_label = 'Đã hủy phiếu chi', updated_at = CURRENT_TIMESTAMP
           WHERE voucher_id = ? OR order_code = ?`,
          [targetCode, targetCode.replace(/^PC-/, '')],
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

      // 5. Chuẩn hóa & cân đối lại toàn bộ Sổ cái kế toán chạy nền (không chặn phản hồi người dùng)
      scheduleBackgroundPrismaSync(db);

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
          updateCashOrBankBalance(db, { isCash, delta: -vAmt });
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

    // Đính kèm chi tiết cấu thành đơn mua hàng (Tiền hàng, Chiết khấu NCC, Thuế GTGT, Cước vận chuyển) cho chế độ "Xem phụ phí"
    db.all('SELECT id, code, tongTien, discount, vat, shippingFee FROM "PurchaseOrder"', [], (_poErr, poRows) => {
      if (_poErr || !Array.isArray(poRows) || poRows.length === 0) {
        return res.json(formatted);
      }
      db.all('SELECT purchaseOrderId, soLuong, donGia, thanhTien FROM "PurchaseOrderItem"', [], (_itErr, itRows) => {
        const itemsByPoId = new Map();
        if (!_itErr && Array.isArray(itRows)) {
          for (const it of itRows) {
            if (!itemsByPoId.has(it.purchaseOrderId)) itemsByPoId.set(it.purchaseOrderId, []);
            itemsByPoId.get(it.purchaseOrderId).push(it);
          }
        }
        const breakdownByCode = new Map();
        for (const po of poRows) {
          const codeKey = String(po.code || '').trim();
          if (!codeKey) continue;
          const its = itemsByPoId.get(po.id) || [];
          const grossAmount = Math.round(
            its.reduce((s, x) => s + (Number(x.thanhTien) > 0 ? Number(x.thanhTien) : (Number(x.soLuong) || 0) * (Number(x.donGia) || 0)), 0)
          );
          const discountPct = Math.min(100, Math.max(0, Number(po.discount) || 0));
          const discountAmount = grossAmount > 0 && discountPct > 0 ? Math.round((grossAmount * discountPct) / 100) : 0;
          const afterDiscount = Math.max(0, grossAmount - discountAmount);
          const vatRate = Math.min(100, Math.max(0, Number(po.vat) || 0));
          const vatAmount = afterDiscount > 0 && vatRate > 0 ? Math.round((afterDiscount * vatRate) / 100) : 0;
          const shippingFee = Math.max(0, Math.round(Number(po.shippingFee) || 0));
          breakdownByCode.set(codeKey, {
            grossAmount: grossAmount || Math.round(Number(po.tongTien) || 0),
            discountPct,
            discountAmount,
            vatRate,
            vatAmount,
            shippingFee,
            netTotal: Math.round(Number(po.tongTien) || 0),
          });
        }

        for (const item of formatted) {
          if (Array.isArray(item.entries)) {
            item.entries = item.entries.map((ent) => {
              const bd = breakdownByCode.get(String(ent.code || '').trim());
              return bd ? { ...ent, priceBreakdown: bd } : ent;
            });
          }
        }
        res.json(formatted);
      });
    });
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
        const wherePayPartner = targetCarrierId
          ? `"carrierId" = ?`
          : targetSupplierId
            ? `"supplierId" = ?`
            : `(LOWER(TRIM(COALESCE("partnerName", ''))) = LOWER(?) OR (? != '' AND LOWER(TRIM(COALESCE("partnerName", ''))) = ?))`;
        const paramsPayPartner = targetCarrierId
          ? [targetCarrierId]
          : targetSupplierId
            ? [targetSupplierId]
            : [suppName, cleanFirstPart, cleanFirstPart];
        db.get(
          `SELECT * FROM "Debt"
           WHERE "type" IN ('PAYABLE', 'phai-tra')
             AND (LOWER(COALESCE("referenceId", '')) LIKE '%dư nợ%' OR LOWER(COALESCE("referenceId", '')) LIKE '%đầu kỳ%')
             AND ${wherePayPartner}
           ORDER BY "createdAt" ASC
           LIMIT 1`,
          paramsPayPartner,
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
      scheduleBackgroundPrismaSync(db);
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
  const explicitTxType = String(b.txType || '').trim().toLowerCase();
  const isNonCashAdjustment =
    Boolean(b.isNonCash) ||
    explicitTxType === 'adjustment' ||
    /đối trừ|bù trừ|điều chỉnh/i.test(String(paymentMethod)) ||
    (!String(creditAccount).startsWith('111') && !String(creditAccount).startsWith('112'));
  const receiverName = b.receiverName || b.payer_receiver_name || '';
  const receiverAddress = b.receiverAddress || b.address || '';
  const sourceBank = isNonCashAdjustment ? '' : (b.sourceBankAccount || '');
  const destBank = isNonCashAdjustment ? '' : (b.destBankAccount || '');
  const creator = b.creator || 'Phòng Tài chính - Kế toán';
  const accountant = b.accountant || 'Phòng Tài chính - Kế toán';
  const director = b.director || 'Lê Công Vụ';
  const targetEntryId = b.entryId || null;
  const requestedBankAccountId = isNonCashAdjustment ? '' : String(b.bankAccountId || b.cashAssetId || '').trim();
  const isCashPay = !isNonCashAdjustment && (creditAccount === '1111' || String(paymentMethod).toLowerCase().includes('tiền mặt'));

  const proceedPayment = (resolvedAssetId) => {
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
        (isNonCashAdjustment
          ? `Đối trừ / Điều chỉnh công nợ NCC - ${row.supplier_name}`
          : isSupplierAdvance
            ? `Ứng trước / Đặt cọc cho nhà cung cấp - ${row.supplier_name}`
            : `Thanh toán tiền hàng cho nhà cung cấp - ${row.supplier_name}`),
      date: paymentDate,
      totalAmount: payAmt,
      paidAmount: payAmt,
      remainingAmount: 0,
      status: 'completed',
      statusLabel: isNonCashAdjustment ? 'Đã đối trừ / điều chỉnh' : 'Đã chi tiền',
      debitAccount,
      creditAccount,
      paymentMethod: isNonCashAdjustment ? (paymentMethod || 'Đối trừ / Điều chỉnh công nợ') : paymentMethod,
      sourceBank,
      destBank,
      bankAccountId: isNonCashAdjustment ? '' : (resolvedAssetId || ''),
      receiverName: receiverName || row.supplier_name,
      type: isNonCashAdjustment ? 'adjustment' : 'payment',
      txType: isNonCashAdjustment ? 'adjustment' : 'payment',
      voucherType: isNonCashAdjustment ? 'adjustment' : 'payment',
      isAdvance: !isNonCashAdjustment && isSupplierAdvance,
      isNonCash: isNonCashAdjustment,
    };
    entries.push(newPaymentLog);

    // Lưu đồng thời vào bảng Prisma Debt để đồng bộ bền vững
    const nowEpoch = Date.now();
    const isTransporter = row.partner_type === 'transporter' || row.code?.startsWith('CNVC');
    const debtPaymentLogMeta = JSON.stringify([
      {
        id: `PT-${nowEpoch}`,
        amount: payAmt,
        date: new Date(nowEpoch).toISOString().slice(0, 16),
        ref: paymentCode,
        method: newPaymentLog.paymentMethod,
        debitAccount,
        creditAccount,
        isNonCash: isNonCashAdjustment,
        note: newPaymentLog.title,
      },
    ]);
    const debtDescWithLog = `${newPaymentLog.title}\n\n[PAYMENT_LOGS]: ${debtPaymentLogMeta}`;
    resolvePayablePartnerId(dbGetAsync, {
      isCarrier: isTransporter,
      partnerId: row.supplier_id || row.partner_id || null,
      partnerCode: row.supplier_code || row.code || null,
      partnerName: row.supplier_name || receiverName || '',
    }).then((resolvedPartnerId) => {
      const resolvedCarrierId = isTransporter ? resolvedPartnerId : null;
      const resolvedSupplierId = !isTransporter ? resolvedPartnerId : null;
      db.run(
        `INSERT OR REPLACE INTO "Debt" (
          "id", "type", "carrierId", "supplierId", "partnerName", "amount", "paidAmount",
          "dueDate", "status", "description", "referenceId", "createdAt", "updatedAt",
          "txType", "debitAccount", "creditAccount", "isNonCash"
        ) VALUES (?, 'PAYABLE', ?, ?, ?, 0, ?, ?, 'PAID', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `debt-pay-${paymentCode}`,
          resolvedCarrierId,
          resolvedSupplierId,
          row.supplier_name || receiverName || 'Nhà cung cấp',
          payAmt,
          nowEpoch,
          debtDescWithLog,
          paymentCode,
          nowEpoch,
          nowEpoch,
          isNonCashAdjustment ? 'adjustment' : 'payment',
          debitAccount || null,
          creditAccount || null,
          isNonCashAdjustment ? 1 : 0,
        ],
        () => {}
      );
    });

    db.run(
      'UPDATE debt_payables SET paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [newPaid, newRemaining, newStatus, newStatusLabel, JSON.stringify(entries), id],
      function(updateErr) {
        if (updateErr) return res.status(500).json({ error: updateErr.message });
        
        // Tự động ghi / cập nhật vào bảng financial_vouchers (CHỈ khi chi tiền thật 1111/1121, không ghi cho đối trừ/điều chỉnh phi tiền mặt)
        const vCode = paymentCode;
        if (!isNonCashAdjustment) {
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
        }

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

        if (payAmt > 0 && !isNonCashAdjustment) {
          updateCashOrBankBalance(db, {
            accountId: resolvedAssetId || null,
            isCash: isCashPay,
            delta: -payAmt,
          });
        }

        res.json({
          success: true,
          updated: updatedRow,
          newPaid,
          newRemaining,
          message: isNonCashAdjustment
            ? `Đã ghi nhận đối trừ / điều chỉnh công nợ NCC (Nợ ${debitAccount} / Có ${creditAccount}, không ảnh hưởng quỹ tiền)`
            : 'Đã lập phiếu chi thanh toán nhà cung cấp thành công',
        });
        syncAllSubledgersToJournal(db).catch((e) => console.warn('Lỗi auto-sync journal sau khi chi trả NCC:', e.message));
      }
    );
  });
  };

  if (payAmt <= 0 || isNonCashAdjustment) {
    return proceedPayment('');
  }

  const checkSql = requestedBankAccountId
    ? `SELECT id, name, bank_name, account_number, balance FROM cash_and_bank_assets WHERE id = ? LIMIT 1`
    : `SELECT id, name, bank_name, account_number, balance FROM cash_and_bank_assets WHERE type = ? ORDER BY balance DESC LIMIT 1`;
  const checkParam = requestedBankAccountId ? [requestedBankAccountId] : [isCashPay ? 'cash' : 'bank'];

  db.get(checkSql, checkParam, (balErr, assetRow) => {
    if (balErr) return res.status(500).json({ error: balErr.message });
    const avail = Number(assetRow?.balance) || 0;
    if (!assetRow || avail < payAmt) {
      const label = assetRow
        ? (isCashPay ? assetRow.name || 'Quỹ tiền mặt' : `${assetRow.bank_name || 'Tài khoản'} (${assetRow.account_number || assetRow.id})`)
        : (isCashPay ? 'Quỹ tiền mặt' : 'Tài khoản ngân hàng');
      return res.status(400).json({
        error: `Số dư ${label} hiện có (${avail.toLocaleString('vi-VN')} đ) không đủ để chi ${payAmt.toLocaleString('vi-VN')} đ.`,
        insufficientBalance: true,
      });
    }
    proceedPayment(assetRow.id);
  });
});

// Chuyển phân loại chứng từ thanh toán công nợ cũ sang Đối trừ / Điều chỉnh phi tiền mặt (sửa TK đối ứng 1111/1121 -> 711/811/521/515/635/131/331/1521/156)
router.patch('/api/finance/debts/entries/:id/reclassify', async (req, res) => {
  const { id } = req.params;
  const b = req.body || {};
  const contraAccount = String(b.contraAccount || '').trim();
  const paymentMethod = String(b.paymentMethod || 'Đối trừ / Điều chỉnh công nợ').trim();
  const newNote = b.note !== undefined ? String(b.note).trim() : null;

  if (!contraAccount) {
    return res.status(400).json({ error: 'Vui lòng chọn Tài khoản đối ứng hợp lệ (VD: 711, 811, 521, 515, 635, 131, 331, 1521, 156)' });
  }

  const isNonCash = !contraAccount.startsWith('111') && !contraAccount.startsWith('112');
  const ACC_NAMES = {
    '1111': 'Tiền mặt tại quỹ (VND)',
    '1121': 'Tiền gửi ngân hàng (VND)',
    '131': 'Phải thu của khách hàng (Bù trừ công nợ)',
    '331': 'Phải trả cho người bán (Bù trừ công nợ)',
    '515': 'Doanh thu hoạt động tài chính (Lãi tỷ giá)',
    '521': 'Các khoản giảm trừ doanh thu',
    '5211': 'Chiết khấu thương mại',
    '5212': 'Hàng bán bị trả lại',
    '635': 'Chi phí tài chính (Lỗ tỷ giá)',
    '711': 'Thu nhập khác (Đối trừ TS / Giảm trừ NCC)',
    '811': 'Chi phí khác (Điều chỉnh/Cân đối công nợ)',
    '1521': 'Nguyên liệu, vật liệu (Điều chỉnh giá nhập)',
    '156': 'Hàng hóa (Điều chỉnh giá nhập)',
    '1388': 'Phải thu khác',
    '3388': 'Phải trả, phải nộp khác',
  };

  const dbGet = (sql, params = []) =>
    new Promise((resolve, reject) => db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));
  const dbAll = (sql, params = []) =>
    new Promise((resolve, reject) => db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || []))));
  const dbRun = (sql, params = []) =>
    new Promise((resolve, reject) => db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    }));

  try {
    const debtRow = await dbGet(
      'SELECT * FROM "Debt" WHERE id = ? OR referenceId = ? LIMIT 1',
      [id, id]
    );
    if (!debtRow) {
      return res.status(404).json({ error: `Không tìm thấy chứng từ công nợ (${id})` });
    }

    const isPayable = ['PAYABLE', 'phai-tra'].includes(String(debtRow.type || ''));
    const debitAccount = isPayable ? '331' : contraAccount;
    const creditAccount = isPayable ? contraAccount : '131';
    const rawDesc = String(debtRow.description || '');
    const parts = rawDesc.split('[PAYMENT_LOGS]:');
    const cleanNote = newNote !== null && newNote !== '' ? newNote : parts[0].trim();
    let logs = [];
    if (parts[1]) {
      try {
        const parsed = JSON.parse(parts[1].trim());
        if (Array.isArray(parsed)) logs = parsed;
      } catch {}
    }
    if (logs.length === 0) {
      logs.push({
        id: `PT-${Date.now()}`,
        amount: Number(debtRow.paidAmount || debtRow.amount || 0),
        date: new Date(Number(debtRow.createdAt) || Date.now()).toISOString().slice(0, 16),
        ref: debtRow.referenceId || debtRow.id,
      });
    }
    logs = logs.map((lg) => ({
      ...lg,
      method: paymentMethod,
      debitAccount,
      creditAccount,
      isNonCash,
      note: cleanNote || lg.note || '',
    }));
    const updatedDesc = `${cleanNote}\n\n[PAYMENT_LOGS]: ${JSON.stringify(logs)}`;

    // 1. Cập nhật bảng Prisma Debt (giữ nguyên số tiền & công nợ đối tác)
    await dbRun(
      'UPDATE "Debt" SET description = ?, txType = ?, updatedAt = ? WHERE id = ?',
      [updatedDesc, isNonCash ? 'adjustment' : 'payment', Date.now(), debtRow.id]
    );

    // 2. Cập nhật bút toán trong Prisma JournalEntry / JournalEntryLine (nếu đã tồn tại)
    const refCode = debtRow.referenceId || '';
    if (refCode) {
      const targetAcc = await dbGet('SELECT id, code, name FROM "AccountingAccount" WHERE code = ? LIMIT 1', [contraAccount]);
      const prismaEntries = await dbAll('SELECT id FROM "JournalEntry" WHERE referenceCode = ?', [refCode]);
      for (const je of prismaEntries) {
        await dbRun(
          'UPDATE "JournalEntry" SET sourceModule = ? WHERE id = ?',
          [isNonCash ? 'ADJUSTMENT' : 'CASH', je.id]
        );
        // Đổi dòng tiền mặt/ngân hàng (1111/1121 hoặc dòng đối ứng cũ) sang TK đối ứng mới
        const targetLineType = isPayable ? 'CREDIT' : 'DEBIT';
        if (targetAcc?.id) {
          await dbRun(
            'UPDATE "JournalLine" SET accountId = ? WHERE journalEntryId = ? AND type = ?',
            [targetAcc.id, je.id, targetLineType]
          );
        }
      }

      // 3. Cập nhật trực tiếp bảng SQLite accounting_journal_entries & accounting_journal_lines
      const sqlEntries = await dbAll(
        'SELECT id FROM accounting_journal_entries WHERE reference_code = ? OR entry_number = ? OR entry_number LIKE ?',
        [refCode, refCode, `%-${refCode}`]
      );
      for (const se of sqlEntries) {
        await dbRun(
          'UPDATE accounting_journal_entries SET source_module = ?, source_label = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [
            isNonCash ? 'ADJUSTMENT' : 'CASH',
            isNonCash ? 'Đối trừ / Điều chỉnh công nợ' : 'Quỹ và Ngân hàng',
            se.id,
          ]
        );
        const targetLineType = isPayable ? 'CREDIT' : 'DEBIT';
        await dbRun(
          'UPDATE accounting_journal_lines SET account_id = ?, account_code = ?, account_name = ? WHERE entry_id = ? AND type = ?',
          [contraAccount, contraAccount, ACC_NAMES[contraAccount] || `Tài khoản ${contraAccount}`, se.id, targetLineType]
        );
      }

      // 4. Nếu chuyển sang đối trừ phi tiền mặt, xóa phiếu thu/chi ảo trong financial_vouchers (nếu có)
      if (isNonCash) {
        await dbRun('DELETE FROM financial_vouchers WHERE voucher_code = ?', [refCode]);
      }
    }

    // 5. Đồng bộ lại subledger + Sổ cái để số dư TK 1111/1121 cập nhật ngay lập tức
    await syncPrismaToFinance(db);
    await syncAllSubledgersToJournal(db);

    res.json({
      success: true,
      id: debtRow.id,
      referenceCode: refCode,
      debitAccount,
      creditAccount,
      isNonCash,
      message: `Đã chuyển phân loại chứng từ ${refCode || debtRow.id} sang Nợ TK ${debitAccount} / Có TK ${creditAccount} (giữ nguyên dư nợ đối tác).`,
    });
  } catch (err) {
    console.error('Lỗi PATCH /api/finance/debts/entries/:id/reclassify:', err);
    res.status(500).json({ error: err.message || 'Lỗi chuyển phân loại chứng từ công nợ' });
  }
});

// Ghi nhận chiết khấu, thưởng, giảm trừ công nợ phải trả NCC (phi tiền mặt - không qua Quỹ/Ngân hàng)
router.post('/api/debts/payables/:id/adjustments', (req, res) => {
  const { id } = req.params;
  const b = req.body || {};
  const totalAmt = Math.round(Number(b.amount) || 0);
  if (totalAmt <= 0) {
    return res.status(400).json({ error: 'Số tiền điều chỉnh/giảm trừ phải lớn hơn 0' });
  }

  const rawTxType = String(b.txType || 'trade_discount').trim().toLowerCase();
  const txTypeLabelMap = {
    trade_discount: 'Chiết khấu thương mại NCC',
    payment_discount: 'Chiết khấu thanh toán được hưởng',
    supplier_bonus: 'Thưởng doanh số / Hỗ trợ từ NCC',
    return_deduction: 'Giảm trừ hàng lỗi / Trả lại hàng mua',
    adjustment: 'Điều chỉnh giảm công nợ NCC',
  };
  const defaultCreditMap = {
    trade_discount: '632',
    payment_discount: '515',
    supplier_bonus: '711',
    return_deduction: '156',
    adjustment: '711',
  };
  const resolvedTxType = txTypeLabelMap[rawTxType] ? rawTxType : 'trade_discount';
  const creditAccount = String(b.creditAccount || defaultCreditMap[resolvedTxType] || '632').trim();
  const debitAccount = '331';
  const vatRate = Math.max(0, Number(b.vatRate || 0));
  const vatAmount = Math.max(0, Math.round(Number(b.vatAmount || 0)));
  const netAmount = vatAmount > 0 && vatAmount < totalAmt ? totalAmt - vatAmount : totalAmt;
  const prefix = resolvedTxType === 'supplier_bonus' ? 'TH' : resolvedTxType.includes('discount') ? 'CK' : 'GT';
  const voucherCode = String(b.voucherCode || '').trim() || `${prefix}-NCC-${Date.now().toString().slice(-6)}`;
  const parsedDate = parseAccountingDateTime(b.date || b.paymentDate);
  const dateStr = parsedDate.dateStr;
  const timeStr = parsedDate.timeStr;
  const noteStr = String(b.note || b.paymentNote || '').trim();
  const accountantName = String(b.accountant || b.creator || 'Kế toán công nợ').trim();

  db.get('SELECT * FROM debt_payables WHERE id = ? OR code = ?', [id, id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: 'Không tìm thấy khoản công nợ nhà cung cấp' });

    let entries = [];
    try { entries = JSON.parse(row.entries_json || '[]'); } catch {}

    const newPaid = (Number(row.paid_amount) || 0) + totalAmt;
    const totalVal = Number(row.total_amount) || 0;
    const newRemaining = Math.max(0, totalVal - newPaid);
    const newStatus = newRemaining <= 0 ? 'completed' : (newPaid > 0 ? 'pending' : row.status);
    const newStatusLabel = newRemaining <= 0 ? 'Đã hoàn tất' : (newPaid > 0 ? 'Thanh toán một phần' : row.status_label);

    const adjEntry = {
      id: `ENTRY-AP-ADJ-${Date.now()}`,
      code: voucherCode,
      title: noteStr || `${txTypeLabelMap[resolvedTxType]} - ${row.supplier_name}`,
      date: dateStr,
      time: timeStr,
      totalAmount: totalAmt,
      paidAmount: totalAmt,
      amount: totalAmt,
      netAmount,
      vatRate,
      vatAmount,
      remainingAmount: 0,
      status: 'completed',
      statusLabel: txTypeLabelMap[resolvedTxType],
      debitAccount,
      creditAccount,
      paymentMethod: 'Bù trừ công nợ',
      accountant: accountantName,
      adjustmentInvoiceNo: String(b.adjustmentInvoiceNo || '').trim(),
      entryKind: 'adjustment',
      isNonCash: true,
      txType: resolvedTxType,
      typeLabel: txTypeLabelMap[resolvedTxType],
      type: 'adjustment',
    };
    entries.push(adjEntry);

    const nowEpoch = Date.now();
    const recordEpoch = parsedDate.epochMs;
    const isTransporter = row.partner_type === 'transporter' || row.code?.startsWith('CNVC');
    resolvePayablePartnerId(dbGetAsync, {
      isCarrier: isTransporter,
      partnerId: row.supplier_id || row.partner_id || null,
      partnerCode: row.supplier_code || row.code || null,
      partnerName: row.supplier_name || '',
    }).then((resolvedPartnerId) => {
      const resolvedCarrierId = isTransporter ? resolvedPartnerId : null;
      const resolvedSupplierId = !isTransporter ? resolvedPartnerId : null;
      db.run(
        `INSERT OR REPLACE INTO "Debt" (
          "id", "type", "carrierId", "supplierId", "partnerName", "amount", "paidAmount",
          "dueDate", "status", "description", "referenceId", "createdAt", "updatedAt",
          "txType", "debitAccount", "creditAccount", "isNonCash"
        ) VALUES (?, 'PAYABLE', ?, ?, ?, 0, ?, ?, 'PAID', ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          `debt-pay-adj-${voucherCode}`,
          resolvedCarrierId,
          resolvedSupplierId,
          row.supplier_name || 'Nhà cung cấp',
          totalAmt,
          recordEpoch,
          adjEntry.title,
          voucherCode,
          recordEpoch,
          nowEpoch,
          resolvedTxType || 'adjustment',
          adjEntry.debitAccount || null,
          adjEntry.creditAccount || null,
        ],
        () => {}
      );
    });

    db.run(
      'UPDATE debt_payables SET paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [newPaid, newRemaining, newStatus, newStatusLabel, JSON.stringify(entries), row.id],
      function (updateErr) {
        if (updateErr) return res.status(500).json({ error: updateErr.message });
        res.json({
          success: true,
          voucherCode,
          newPaid,
          newRemaining,
          entry: adjEntry,
          message: `Đã ghi nhận ${txTypeLabelMap[resolvedTxType]} và tự động đồng bộ Sổ nhật ký chung`,
        });
        syncAllSubledgersToJournal(db).catch((e) =>
          console.warn('Lỗi auto-sync journal sau khi điều chỉnh công nợ NCC:', e.message)
        );
      }
    );
  });
});

// Xóa / Hoàn tác chứng từ Chiết khấu, Thưởng, Giảm trừ công nợ NCC
router.delete('/api/debts/payables/:id/adjustments/:code', (req, res) => {
  const { id } = req.params;
  const targetCode = decodeURIComponent(String(req.params.code || '')).trim();
  if (!targetCode) return res.status(400).json({ error: 'Thiếu mã chứng từ cần xóa' });

  db.get('SELECT * FROM debt_payables WHERE id = ? OR code = ?', [id, id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: 'Không tìm thấy khoản công nợ nhà cung cấp' });

    let entries = [];
    try { entries = JSON.parse(row.entries_json || '[]'); } catch {}

    let removedAmt = 0;
    const nextEntries = entries.filter((e) => {
      const c = String(e.code || '').trim();
      if (c === targetCode) {
        removedAmt += Math.abs(Number(e.paidAmount ?? e.amount ?? e.totalAmount) || 0);
        return false;
      }
      return true;
    });

    if (nextEntries.length === entries.length) {
      return res.status(404).json({ error: `Không tìm thấy chứng từ ${targetCode}` });
    }

    const newPaid = Math.max(0, (Number(row.paid_amount) || 0) - removedAmt);
    const totalVal = Number(row.total_amount) || 0;
    const newRemaining = Math.max(0, totalVal - newPaid);
    const newStatus = newRemaining <= 0 ? 'completed' : newPaid > 0 ? 'pending' : 'pending';
    const newStatusLabel = newRemaining <= 0 ? 'Đã hoàn tất' : newPaid > 0 ? 'Thanh toán một phần' : 'Chưa thanh toán';

    db.run('DELETE FROM "Debt" WHERE "referenceId" = ? OR "id" = ?', [targetCode, `debt-pay-adj-${targetCode}`], () => {});
    db.run(
      'UPDATE debt_payables SET paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [newPaid, newRemaining, newStatus, newStatusLabel, JSON.stringify(nextEntries), row.id],
      function (uErr) {
        if (uErr) return res.status(500).json({ error: uErr.message });
        res.json({ success: true, removedCode: targetCode, removedAmt, newPaid, newRemaining });
        syncAllSubledgersToJournal(db).catch((e) =>
          console.warn('Lỗi auto-sync journal sau khi xóa điều chỉnh công nợ NCC:', e.message)
        );
      }
    );
  });
});

// Điều chỉnh lại giá trị gốc của 1 đơn nhập / khoản phải trả (khi nhập nhầm số tiền)
router.patch('/api/debts/payables/:id/entries/:entryId/amount', (req, res) => {
  const { id, entryId } = req.params;
  const { newAmount, entryCode } = req.body || {};
  const nextVal = Math.round(Number(newAmount));

  if (isNaN(nextVal) || nextVal < 0) {
    return res.status(400).json({ error: 'Giá trị đơn nhập mới không hợp lệ (không được âm)' });
  }

  db.get('SELECT * FROM debt_payables WHERE id = ? OR code = ?', [id, id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: 'Không tìm thấy khoản công nợ nhà cung cấp' });

    let entries = [];
    try { entries = JSON.parse(row.entries_json || '[]'); } catch {}

    let updatedEntryCode = String(entryCode || '').trim();
    let found = false;
    entries = entries.map((e) => {
      const matchById = entryId && String(e.id || '') === String(entryId);
      const matchByCode = updatedEntryCode && String(e.code || '') === updatedEntryCode;
      if (matchById || matchByCode) {
        found = true;
        updatedEntryCode = String(e.code || updatedEntryCode || '').trim();
        const entPaid = Number(e.paidAmount) || 0;
        const entRemain = Math.max(0, nextVal - entPaid);
        return {
          ...e,
          totalAmount: nextVal,
          amount: nextVal,
          remainingAmount: entRemain,
          status: entRemain <= 0 ? 'completed' : 'pending',
          statusLabel: entRemain <= 0 ? 'Đã thanh toán' : 'Chờ thanh toán',
        };
      }
      return e;
    });

    if (!found) {
      return res.status(404).json({ error: 'Không tìm thấy dòng chứng từ cần sửa trong công nợ NCC' });
    }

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

    const finalPaid = Math.max(0, paymentTotal);
    const finalRemain = Math.max(0, billTotal - finalPaid);
    const finalStatus = finalRemain <= 0 ? 'completed' : (finalPaid > 0 ? 'pending' : 'pending');
    const finalStatusLabel = finalRemain <= 0 ? 'Đã hoàn tất' : (finalPaid > 0 ? 'Thanh toán một phần' : 'Chờ thanh toán');

    db.run(
      `UPDATE debt_payables
       SET total_amount = ?, paid_amount = ?, remaining_amount = ?, status = ?, status_label = ?, entries_json = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [billTotal, finalPaid, finalRemain, finalStatus, finalStatusLabel, JSON.stringify(entries), row.id],
      (uErr) => {
        if (uErr) return res.status(500).json({ error: uErr.message });

        if (updatedEntryCode) {
          db.run(
            `UPDATE "Debt" SET "amount" = ?, "updatedAt" = ? WHERE "type" = 'PAYABLE' AND ("referenceId" = ? OR "id" LIKE ?)`,
            [nextVal, Date.now(), updatedEntryCode, `%${updatedEntryCode}%`],
            () => {}
          );
        }

        const updatedParent = {
          id: row.id,
          code: row.code,
          supplierId: row.supplier_id,
          supplierName: row.supplier_name,
          supplierAddress: row.supplier_address || '',
          poCode: row.po_code || '',
          totalAmount: billTotal,
          paidAmount: finalPaid,
          remainingAmount: finalRemain,
          dueDate: row.due_date || '',
          status: finalStatus,
          statusLabel: finalStatusLabel,
          partnerType: row.partner_type || 'supplier',
          entries,
        };

        res.json({
          success: true,
          updatedParent,
          message: `Đã điều chỉnh giá trị chứng từ ${updatedEntryCode || entryId} thành ${nextVal.toLocaleString('vi-VN')} đ.`,
        });
        syncAllSubledgersToJournal(db).catch((e) => console.warn('Lỗi auto-sync journal sau khi sửa giá trị công nợ NCC:', e.message));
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
  const isPaymentDoc =
    Boolean(paymentCode) ||
    /^(PT|PC|UNC|CHI|THU|LC|YCU|YCCHI|UT|NCC-DED|ERR|WR|DS)-/i.test(targetCode);
  const isOrderTarget =
    !isPaymentDoc &&
    (/^(DBH|DH|DHBL|PO|HD|LSX)-/i.test(targetCode) || targetCode.endsWith('-VC'));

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
          targetKind: isOrderTarget ? 'order' : 'payment',
          originalAmount: resolvedOrig,
          reconciledAmount: reconciledVal,
          deltaAmount: finalDelta,
          date: nowDateVN,
          time: nowTimeVN,
        };
        const debtDescription = `${dsEntry.title}\n[RECON_META]:${JSON.stringify(reconMeta)}`;

        // Chuẩn hóa dấu tăng/giảm công nợ:
        // - Đối soát ĐƠN HÀNG: thực tế > gốc (finalDelta > 0) -> tăng công nợ (amount = +delta, paidAmount = 0);
        //                      thực tế < gốc (finalDelta < 0) -> giảm công nợ (amount = 0, paidAmount = +|delta|).
        // - Đối soát PHIẾU CHI: giữ nguyên paidAmount = finalDelta.
        const debtAmountVal = isOrderTarget && finalDelta > 0 ? finalDelta : 0;
        const debtPaidVal = isOrderTarget
          ? (finalDelta < 0 ? Math.abs(finalDelta) : 0)
          : finalDelta;
        const debtStatusVal = debtAmountVal > 0 ? 'UNPAID' : 'PAID';
        const debitAccVal = isOrderTarget ? (finalDelta > 0 ? '156' : '331') : null;
        const creditAccVal = isOrderTarget ? (finalDelta > 0 ? '331' : '156') : null;

        // Lưu bản ghi Debt vào bảng Prisma chuẩn kèm supplierId/carrierId & cờ đối soát ID-First
        const isReconCarrier = row?.partner_type === 'transporter' || String(row?.code || '').startsWith('CNVC');
        const reconSupplierId = !isReconCarrier ? (row?.supplier_id || null) : null;
        const reconCarrierId = isReconCarrier ? (row?.supplier_id || null) : null;
        db.run(
          `INSERT INTO Debt (id, type, supplierId, carrierId, partnerName, amount, paidAmount, status, referenceId, description, dueDate, createdAt, updatedAt, txType, debitAccount, creditAccount, isNonCash)
           VALUES (?, 'PAYABLE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'reconciliation', ?, ?, 1)`,
          [dsEntry.id, reconSupplierId, reconCarrierId, partnerName, debtAmountVal, debtPaidVal, debtStatusVal, dsCode, debtDescription, nowMs, nowMs, nowMs, debitAccVal, creditAccVal],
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
                syncPrismaFinanceToAccountingTables(db)
                  .then(() => syncAllSubledgersToJournal(db))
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
          targetKind: isOrderTarget ? 'order' : 'payment',
          originalAmount: resolvedOrig,
          reconciledAmount: reconciledVal,
          deltaAmount: finalDelta,
          date: nowDateVN,
          time: nowTimeVN,
        };
        const debtDescription = `${dsReceipt.title}\n[RECON_META]:${JSON.stringify(reconMeta)}`;

        // Chuẩn hóa dấu tăng/giảm công nợ phải thu:
        // - Đối soát ĐƠN BÁN HÀNG: thực tế > gốc (finalDelta > 0) -> tăng công nợ (amount = +delta, paidAmount = 0);
        //                          thực tế < gốc (finalDelta < 0) -> giảm công nợ (amount = 0, paidAmount = +|delta|).
        // - Đối soát PHIẾU THU: giữ nguyên paidAmount = finalDelta.
        const debtAmountVal = isOrderTarget && finalDelta > 0 ? finalDelta : 0;
        const debtPaidVal = isOrderTarget
          ? (finalDelta < 0 ? Math.abs(finalDelta) : 0)
          : finalDelta;
        const debtStatusVal = debtAmountVal > 0 ? 'UNPAID' : 'PAID';
        const debitAccVal = isOrderTarget ? (finalDelta > 0 ? '131' : '5213') : null;
        const creditAccVal = isOrderTarget ? (finalDelta > 0 ? '5111' : '131') : null;

        // Lưu bản ghi Debt vào bảng Prisma chuẩn kèm customerId & cờ đối soát ID-First
        db.run(
          `INSERT INTO Debt (id, type, customerId, partnerName, amount, paidAmount, status, referenceId, description, dueDate, createdAt, updatedAt, txType, debitAccount, creditAccount, isNonCash)
           VALUES (?, 'RECEIVABLE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'reconciliation', ?, ?, 1)`,
          [
            dsReceipt.id,
            row?.customer_id || null,
            partnerName,
            debtAmountVal,
            debtPaidVal,
            debtStatusVal,
            dsCode,
            debtDescription,
            nowMs,
            nowMs,
            nowMs,
            debitAccVal,
            creditAccVal,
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
                syncPrismaFinanceToAccountingTables(db)
                  .then(() => syncAllSubledgersToJournal(db))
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
          updateCashOrBankBalance(db, { isCash, delta: vAmt });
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

// Trình Ban Giám đốc phê duyệt kỳ trả nợ vay ngân hàng (tách rõ Gốc TK 341 + Lãi TK 635)
// Chỉ khi Giám đốc phê duyệt mới sinh Lệnh chi tiền (LC-VAY-...), và khi Kế toán thực chi mới trừ tiền & hạch toán
router.post('/api/debts/loans/:id/submit-repayment', (req, res) => {
  const loanId = String(req.params.id || '').trim();
  const b = req.body || {};
  const principalAmount = Math.max(0, Math.round(Number(b.principalAmount) || 0));
  const interestAmount = Math.max(0, Math.round(Number(b.interestAmount) || 0));
  const totalAmount = principalAmount + interestAmount;
  if (totalAmount <= 0) {
    return res.status(400).json({ error: 'Vui lòng nhập số tiền gốc hoặc lãi phải trả lớn hơn 0' });
  }

  db.get('SELECT * FROM bank_loans WHERE id = ? LIMIT 1', [loanId], (loanErr, loan) => {
    if (loanErr) return res.status(500).json({ error: loanErr.message });
    if (!loan) return res.status(404).json({ error: 'Không tìm thấy hợp đồng vay ngân hàng' });

    db.get(
      'SELECT * FROM bank_loan_drawdowns WHERE loan_id = ? ORDER BY remaining_principal DESC, id ASC LIMIT 1',
      [loanId],
      (ddErr, dd) => {
        if (ddErr) return res.status(500).json({ error: ddErr.message });
        const now = new Date();
        const ymKey = String(b.periodKey || `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`).replace(/[^0-9]/g, '');
        const ymLabel = ymKey.length === 6 ? `${ymKey.slice(4, 6)}/${ymKey.slice(0, 4)}` : `${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
        const dueDay = Number(loan.interest_payment_day) || 16;
        const dueDateStr = String(b.dueDate || `${String(dueDay).padStart(2, '0')}/${ymLabel}`).trim();
        const ddCode = dd?.drawdown_code || loan.contract_code || loan.code || loan.id;
        const entityCode = `TRANO-${ddCode}-${ymKey}`;
        const reqId = `apr-loan-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
        const requesterId = String(req.user?.id || b.requestedById || 'usr-admin');
        const requesterName = String(req.user?.fullName || req.user?.name || b.requestedByName || 'Phòng Tài chính - Kế toán');
        const bankName = loan.bank_name || 'Ngân hàng';
        const entityTitle = `Đề nghị trả nợ vay ${bankName} kỳ ${ymLabel} (Gốc ${principalAmount.toLocaleString('vi-VN')} đ + Lãi ${interestAmount.toLocaleString('vi-VN')} đ)`;
        const metaObj = {
          loanId: loan.id,
          drawdownId: dd?.id || '',
          drawdownCode: ddCode,
          contractCode: loan.contract_code || loan.code || '',
          bankName,
          periodKey: ymKey,
          periodLabel: ymLabel,
          dueDate: dueDateStr,
          principalAmount,
          interestAmount,
          totalAmount,
          amount: totalAmount,
          bankAccount: String(b.bankAccount || loan.bank_account_number || '').trim(),
          note: String(b.note || '').trim(),
        };
        const nowIso = now.toISOString();

        db.run(
          `INSERT INTO ApprovalRequest (
            id, entityType, entityId, entityCode, entityTitle, status, priority,
            department, metadata, requestedById, requestedByName, note, createdAt, updatedAt
          ) VALUES (?, 'bank_loan_repayment', ?, ?, ?, 'pending', 'high', 'Phòng Tài chính - Kế toán', ?, ?, ?, ?, ?, ?)`,
          [
            reqId,
            loan.id,
            entityCode,
            entityTitle,
            JSON.stringify(metaObj),
            requesterId,
            requesterName,
            String(b.note || `Trả nợ vay kỳ ${ymLabel} — Gốc (TK 341): ${principalAmount.toLocaleString('vi-VN')} đ | Lãi (TK 635): ${interestAmount.toLocaleString('vi-VN')} đ`).trim(),
            nowIso,
            nowIso,
          ],
          (insErr) => {
            if (insErr) return res.status(500).json({ error: insErr.message });

            // Gửi thông báo cho Ban Giám đốc phê duyệt
            db.all(
              `SELECT id FROM User WHERE UPPER(COALESCE(role, '')) IN ('DIRECTOR', 'ADMIN', 'SUPERADMIN')`,
              [],
              (_uErr, dirRows) => {
                const targetIds = (dirRows || []).map((u) => u.id).filter(Boolean);
                if (targetIds.length > 0) {
                  const notifId = `notif-loan-apr-${Date.now()}`;
                  const nowEpoch = Date.now();
                  db.run(
                    `INSERT INTO Notification (id, title, content, type, priority, audienceType, audienceValue, attachments, createdById, createdAt, updatedAt)
                     VALUES (?, ?, ?, 'warning', 'high', 'group', ?, ?, ?, ?, ?)`,
                    [
                      notifId,
                      `🏦 Trình duyệt trả nợ vay ${bankName} kỳ ${ymLabel}: ${totalAmount.toLocaleString('vi-VN')} đ`,
                      `Đề nghị trả nợ vay ${bankName} (${ddCode}) kỳ ${ymLabel} — Tiền gốc: ${principalAmount.toLocaleString('vi-VN')} đ (TK 341) + Tiền lãi: ${interestAmount.toLocaleString('vi-VN')} đ (TK 635) = ${totalAmount.toLocaleString('vi-VN')} đ. Hạn thanh toán: ${dueDateStr}.`,
                      JSON.stringify(targetIds),
                      JSON.stringify({ link: '/director/approvals', entityType: 'bank_loan_repayment', entityId: reqId }),
                      requesterId,
                      nowEpoch,
                      nowEpoch,
                    ],
                    () => {}
                  );
                }
              }
            );

            res.json({
              success: true,
              approvalRequestId: reqId,
              entityCode,
              principalAmount,
              interestAmount,
              totalAmount,
              message: 'Đã trình Ban Giám đốc phê duyệt. Khi Giám đốc duyệt hệ thống sẽ tự động sinh Lệnh chi tiền.',
            });
          }
        );
      }
    );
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
  // Kiểm soát Điều 26 NĐ 181/2025 & NĐ 320/2025: chi tiền mặt (1111) >= 5.000.000 đ không đủ ĐK khấu trừ GTGT & chi phí được trừ TNDN
  const violatesCash5M = String(b.creditAccount || '').startsWith('111') && amt >= 5_000_000;
  const rawNotes = String(b.notes || '').trim();
  const complianceTag = '[LOAI_TRU_TNDN_TIEN_MAT_5TR]';
  const finalNotes = violatesCash5M && !rawNotes.includes(complianceTag)
    ? `${rawNotes ? `${rawNotes} | ` : ''}${complianceTag} Chi tiền mặt ≥ 5.000.000 đ (NĐ 181/2025 & NĐ 320/2025)`
    : rawNotes;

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
      finalNotes,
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

      // 3. Tự động đồng bộ vào Sổ nhật ký chung (non-blocking coalesce)
      scheduleBackgroundJournalSync(db);
      res.json({
        success: true,
        id,
        message: 'Đã lưu phiếu chi và tự động đồng bộ Sổ nhật ký chung',
      });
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
    db.run('DELETE FROM financial_expenses WHERE id = ? OR code = ?', [expRow.id, expCode], function (delErr) {
      if (delErr) return res.status(500).json({ error: delErr.message });

      scheduleBackgroundJournalSync(db);
      res.json({ success: true, message: 'Đã xóa chi phí, hoàn trả tiền vào tài khoản và đồng bộ sổ cái' });
    });
  });
});

// =========================================================================

// ==========================================
// HỆ THỐNG KẾ TOÁN & SỔ NHẬT KÝ CHUNG (GENERAL JOURNAL - MẪU S03a-DN)
// ==========================================

// Helper tự động sinh mã bút toán nếu chưa có

export default router;
