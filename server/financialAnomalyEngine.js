/**
 * Engine phát hiện bất thường Tài chính – Kế toán & Tuân thủ Thuế 2026
 * Đối chiếu theo cam_nang_ke_toan_thue_2026.md (TT 99/2025, NĐ 181/2025, NĐ 320/2025).
 */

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

export async function runFinancialAnomaliesScan(db) {
  const anomalies = [];

  // 1. Kiểm tra bút toán Nợ != Có trong Sổ nhật ký chung
  try {
    const unbalanced = await dbAll(
      db,
      `SELECT j.id, j.voucher_code, j.entry_date, j.description,
              COALESCE(SUM(l.debit), 0) AS total_debit,
              COALESCE(SUM(l.credit), 0) AS total_credit
       FROM accounting_journal_entries j
       LEFT JOIN accounting_journal_lines l ON l.journal_entry_id = j.id
       GROUP BY j.id
       HAVING ABS(COALESCE(SUM(l.debit), 0) - COALESCE(SUM(l.credit), 0)) > 1
       LIMIT 50`
    );
    for (const row of unbalanced) {
      anomalies.push({
        id: `ANOM-UNBAL-${row.id}`,
        severity: 'critical',
        category: 'Sổ cái',
        code: row.voucher_code || row.id,
        title: `Bút toán mất cân đối Nợ/Có (${row.voucher_code || row.id})`,
        detail: `Tổng Nợ: ${Math.round(row.total_debit).toLocaleString('vi-VN')} đ ≠ Tổng Có: ${Math.round(row.total_credit).toLocaleString('vi-VN')} đ`,
        date: row.entry_date || '',
      });
    }
  } catch {}

  // 2. Kiểm tra quỹ tiền mặt / tài khoản ngân hàng bị âm
  try {
    const negativeCash = await dbAll(
      db,
      `SELECT id, name, account_code, current_balance
       FROM cash_and_bank_assets
       WHERE COALESCE(current_balance, 0) < 0`
    );
    for (const c of negativeCash) {
      anomalies.push({
        id: `ANOM-NEG-CASH-${c.id}`,
        severity: 'critical',
        category: 'Quỹ & Ngân hàng',
        code: c.account_code || '111/112',
        title: `Số dư quỹ/tài khoản âm: ${c.name}`,
        detail: `Số dư hiện tại: ${Math.round(c.current_balance).toLocaleString('vi-VN')} đ`,
        date: '',
      });
    }
  } catch {}

  // 3. Đối chiếu Công nợ chi tiết (AR/AP) với Sổ cái TK 131 / 331
  try {
    const [recRow, payRow, gl131, gl331] = await Promise.all([
      dbGet(db, `SELECT COALESCE(SUM(remaining_amount), 0) AS rem FROM debt_receivables`),
      dbGet(db, `SELECT COALESCE(SUM(remaining_amount), 0) AS rem FROM debt_payables`),
      dbGet(
        db,
        `SELECT COALESCE(SUM(debit), 0) - COALESCE(SUM(credit), 0) AS net
         FROM accounting_journal_lines WHERE account_code LIKE '131%'`
      ),
      dbGet(
        db,
        `SELECT COALESCE(SUM(credit), 0) - COALESCE(SUM(debit), 0) AS net
         FROM accounting_journal_lines WHERE account_code LIKE '331%'`
      ),
    ]);
    const recSub = Math.round(Number(recRow?.rem) || 0);
    const recGl = Math.round(Number(gl131?.net) || 0);
    if (Math.abs(recSub - recGl) > 1000) {
      anomalies.push({
        id: 'ANOM-REC-MISMATCH',
        severity: 'warning',
        category: 'Đối chiếu Công nợ',
        code: 'TK 131',
        title: 'Lệch sổ chi tiết Phải thu & Sổ cái TK 131',
        detail: `Sổ chi tiết: ${recSub.toLocaleString('vi-VN')} đ • Sổ cái TK 131: ${recGl.toLocaleString('vi-VN')} đ (Chênh: ${(recSub - recGl).toLocaleString('vi-VN')} đ)`,
        date: '',
      });
    }
    const paySub = Math.round(Number(payRow?.rem) || 0);
    const payGl = Math.round(Number(gl331?.net) || 0);
    if (Math.abs(paySub - payGl) > 1000) {
      anomalies.push({
        id: 'ANOM-PAY-MISMATCH',
        severity: 'warning',
        category: 'Đối chiếu Công nợ',
        code: 'TK 331',
        title: 'Lệch sổ chi tiết Phải trả & Sổ cái TK 331',
        detail: `Sổ chi tiết: ${paySub.toLocaleString('vi-VN')} đ • Sổ cái TK 331: ${payGl.toLocaleString('vi-VN')} đ (Chênh: ${(paySub - payGl).toLocaleString('vi-VN')} đ)`,
        date: '',
      });
    }
  } catch {}

  // 4. Kiểm tra ngưỡng 5.000.000 đ thanh toán không dùng tiền mặt (Điều 26 NĐ 181/2025/NĐ-CP từ 01/07/2025)
  try {
    const cashInvoices = await dbAll(
      db,
      `SELECT id, invoice_number, issue_date, partner_name, total_amount, vat_amount
       FROM invoices
       WHERE invoice_type = 'input'
         AND status != 'cancelled'
         AND payment_method = 'cash'
         AND total_amount >= 5000000
       ORDER BY issue_date DESC
       LIMIT 30`
    );
    for (const inv of cashInvoices) {
      anomalies.push({
        id: `ANOM-VAT-5M-${inv.id}`,
        severity: 'warning',
        category: 'Thuế & Hóa đơn (NĐ 181/2025)',
        code: inv.invoice_number,
        title: `Hóa đơn đầu vào ≥ 5 triệu thanh toán tiền mặt (${inv.invoice_number})`,
        detail: `${inv.partner_name} • Tổng: ${Math.round(inv.total_amount).toLocaleString('vi-VN')} đ (VAT: ${Math.round(inv.vat_amount).toLocaleString('vi-VN')} đ) — Không đủ ĐK khấu trừ GTGT & chi phí được trừ TNDN`,
        date: inv.issue_date || '',
      });
    }
  } catch {}

  // 5. Kiểm tra tạm ứng đã giải ngân chưa quyết toán
  try {
    const unsettledAdv = await dbAll(
      db,
      `SELECT id, code, requester_name, COALESCE(approved_amount, amount) AS amt, due_date
       FROM advance_payments
       WHERE LOWER(COALESCE(review_status, '')) = 'disbursed'
         AND LOWER(COALESCE(status, '')) NOT IN ('completed', 'settled')
       ORDER BY created_at DESC
       LIMIT 30`
    );
    for (const adv of unsettledAdv) {
      anomalies.push({
        id: `ANOM-ADV-${adv.id}`,
        severity: 'info',
        category: 'Tạm ứng',
        code: adv.code || adv.id,
        title: `Tạm ứng đã chi chưa hoàn ứng (${adv.code || adv.id})`,
        detail: `${adv.requester_name || 'Nhân viên'} • Số tiền: ${Math.round(Number(adv.amt) || 0).toLocaleString('vi-VN')} đ • Hạn: ${adv.due_date || '—'}`,
        date: adv.due_date || '',
      });
    }
  } catch {}

  return {
    total: anomalies.length,
    criticalCount: anomalies.filter((a) => a.severity === 'critical').length,
    warningCount: anomalies.filter((a) => a.severity === 'warning').length,
    infoCount: anomalies.filter((a) => a.severity === 'info').length,
    items: anomalies,
  };
}
