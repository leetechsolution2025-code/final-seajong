import express from 'express';
import {
  db,
  getAdaptiveYScaleMax,
  numberToVietnameseWords,
  parseAccountingDateTime,
  readVietnameseCurrency,
  scheduleBackgroundJournalSync,
  syncAllSubledgersToJournal,
  syncPrismaFinanceToAccountingTables,
} from '../financeCore.js';

const router = express.Router();

function ensureAdvanceTablesSynced(callback) {
  db.all(
    `SELECT pr.id, pr.type, pr.status, pr.reason, pr.details, pr.createdAt, pr.endDate,
            e.fullName as emp_name, e.code as emp_code, e.departmentName as emp_dept
     FROM PersonalRequest pr
     LEFT JOIN Employee e ON pr.employeeId = e.id
     WHERE lower(pr.type) IN ('advance', 'salary-advance', 'salary_advance', 'advance_payment')
       AND UPPER(pr.status) IN ('APPROVED', 'COMPLETED')`,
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
              const mappedStatus = 'pending';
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
                  null,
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
    const query = `
      SELECT ap.* FROM advance_payments ap
      LEFT JOIN PersonalRequest pr ON pr.id = ap.id
      WHERE pr.id IS NULL OR UPPER(pr.status) IN ('APPROVED', 'COMPLETED')
      ORDER BY ap.created_at DESC
    `;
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
router.put('/api/advance-payments/:id', async (req, res) => {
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

  // Khóa định mức chi tại Backend: chỉ Ban Giám đốc / Admin mới được duyệt trực tiếp các khoản tạm ứng vượt định mức kế toán
  if (String(status || '').toLowerCase() === 'approved') {
    const roleUpper = String(req.user?.role || '').toUpperCase();
    const isDirectorOrAdmin = ['ADMIN', 'SUPER_ADMIN', 'DIRECTOR', 'BOM', 'GIAM_DOC', 'BAN_GIAM_DOC'].includes(roleUpper);
    if (!isDirectorOrAdmin) {
      try {
        const [advExisting, policyRow] = await Promise.all([
          new Promise((resolve) =>
            db.get('SELECT amount, approved_amount FROM advance_payments WHERE id = ? OR code = ? LIMIT 1', [id, id], (e, r) => resolve(e ? null : r))
          ),
          new Promise((resolve) =>
            db.get(`SELECT content FROM "LaborPolicy" WHERE clientId = 'seajong' AND type = 'system_settings' LIMIT 1`, [], (e, r) => resolve(e ? null : r))
          ),
        ]);
        let settings = {};
        try {
          settings = policyRow?.content ? JSON.parse(policyRow.content) : {};
        } catch {}
        const autoEnabled = settings.accounting_auto_enabled !== undefined ? Boolean(settings.accounting_auto_enabled) : true;
        const singleVal = Number(settings.accounting_single_limit) > 0 ? Number(settings.accounting_single_limit) : 0;
        const emergencyVal = Number(settings.accounting_emergency_advance) > 0 ? Number(settings.accounting_emergency_advance) : 0;
        const advanceLimit = singleVal > 0 && emergencyVal > 0 ? Math.min(singleVal, emergencyVal) : (singleVal || emergencyVal || 3000000);
        const effectiveAmount = Number(approvedAmount || amount || advExisting?.approved_amount || advExisting?.amount || 0);

        if (!autoEnabled || effectiveAmount > advanceLimit) {
          return res.status(403).json({
            error: !autoEnabled
              ? 'Hệ thống đang tắt quyền tự duyệt chi của Kế toán. Vui lòng bấm Trình Ban Giám đốc phê duyệt.'
              : `Số tiền tạm ứng (${effectiveAmount.toLocaleString('vi-VN')} đ) vượt định mức phê duyệt của Kế toán (${advanceLimit.toLocaleString('vi-VN')} đ). Vui lòng bấm Trình Ban Giám đốc phê duyệt.`,
            code: 'EXCEEDS_ACCOUNTING_LIMIT',
            advanceLimit,
            effectiveAmount,
          });
        }
      } catch (limitErr) {
        console.warn('⚠️ Lỗi kiểm tra định mức duyệt tạm ứng:', limitErr?.message);
      }
    }
  }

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
          db.get(
            'SELECT id, details FROM PersonalRequest WHERE id = ? OR id = ? OR details LIKE ? LIMIT 1',
            [adv.id, adv.code, `%${adv.code}%`],
            (prErr, prRow) => {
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
                  (uErr) => { if (uErr) console.warn('[PUT advance-payments] Sync PersonalRequest error:', uErr.message); }
                );
              }
            }
          );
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
                    (poInsErr) => {
                      if (poInsErr) console.warn('[PUT advance-payments] Lỗi sinh lệnh chi payment_orders:', poInsErr.message);
                    }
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
router.get('/api/finance/payment-orders', async (req, res) => {
  const { status, ref_type, search } = req.query;

  // Tự động rà soát và bù lệnh chi còn thiếu cho các phiếu tạm ứng đã duyệt nhưng chưa có lệnh chi trong payment_orders
  try {
    const missingAdvs = await new Promise((resolve) => {
      db.all(
        `SELECT a.*
         FROM advance_payments a
         WHERE a.status = 'approved'
           AND COALESCE(a.review_status, '') != 'disbursed'
           AND COALESCE(a.approved_amount, a.amount, 0) > 0
           AND NOT EXISTS (
             SELECT 1 FROM payment_orders po
             WHERE po.ref_code = a.code OR po.ref_code = a.id OR po.ref_id = a.id
           )`,
        [],
        (err, rows) => resolve(err ? [] : rows || [])
      );
    });
    for (const adv of missingAdvs) {
      const poRefCode = adv.code || adv.id;
      const poId = `PO-ADV-${poRefCode}`;
      const poOrderCode = `LC-${String(poRefCode).replace(/^(YC-|YCU-)/, '')}`;
      const amt = Number(adv.approved_amount || adv.amount || 0);
      const todayVN = adv.approved_date || adv.requested_date || new Date().toLocaleDateString('vi-VN');
      await new Promise((resolve) => {
        db.run(
          `INSERT OR IGNORE INTO payment_orders (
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
            `Chi tạm ứng ${poRefCode} - ${adv.employee_name || 'Cán bộ nhân viên'}`,
            adv.employee_name || 'Cán bộ nhân viên',
            adv.employee_code || 'NV',
            adv.department || 'Phòng ban Seajong',
            amt,
            numberToVietnameseWords(amt),
            adv.payment_method || 'bank_transfer',
            adv.bank_name || '',
            adv.bank_account || '',
            adv.purpose || `Chi tạm ứng ${poRefCode}`,
            adv.deadline_refund || todayVN,
            adv.approver || 'Ban Giám Đốc',
            todayVN,
            'Đã phê duyệt yêu cầu tạm ứng',
          ],
          () => resolve()
        );
      });
    }
  } catch (backfillErr) {
    console.warn('[GET payment-orders] Backfill missing advance payment orders error:', backfillErr?.message);
  }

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

  sql += " ORDER BY CASE WHEN ref_type IN ('purchase_order_deposit', 'purchase_order_payment', 'payable_payment', 'advance_supplier') THEN 0 ELSE 1 END, created_at DESC, rowid DESC";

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
  const { executedBy, paymentMethod, bankAccount, bankAccountId, cashAssetId, note, executedDate } = req.body || {};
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

    // Kiểm tra Quy chuẩn thẩm quyền giải ngân tài chính từ Nội quy lao động (LaborPolicy type='system_settings')
    const settingsRow = await new Promise((resolve) => {
      db.get(
        `SELECT content FROM "LaborPolicy" WHERE "clientId" = 'seajong' AND "type" = 'system_settings' LIMIT 1`,
        [],
        (err, row) => resolve(err ? null : row)
      );
    });
    let sysSettings = {};
    try {
      if (settingsRow?.content) sysSettings = JSON.parse(settingsRow.content);
    } catch {}
    const autoEnabled = sysSettings.accounting_auto_enabled !== false;
    const singleLimit = Number(sysSettings.accounting_single_limit) > 0 ? Number(sysSettings.accounting_single_limit) : 3_000_000;
    const dailyLimit = Number(sysSettings.accounting_daily_limit) > 0 ? Number(sysSettings.accounting_daily_limit) : 100_000_000;

    const approvalDoc = await new Promise((resolve) => {
      db.get(
        `SELECT status FROM approval_documents WHERE doc_type = 'payment_order' AND code = ? LIMIT 1`,
        [order.order_code],
        (err, row) => resolve(err ? null : row)
      );
    });
    const orderStatusLower = String(order.status || '').trim().toLowerCase();
    const hasDirectorApprover =
      Boolean(String(order.approved_by || '').trim()) &&
      !['submitted_director', 'pending_director', 'rejected', 'cancelled', 'draft'].includes(orderStatusLower);
    const isDirectorApproved =
      ['director_approved', 'approved', 'đã duyệt'].includes(orderStatusLower) ||
      String(approvalDoc?.status || '').trim().toLowerCase() === 'approved' ||
      hasDirectorApprover;

    const orderAmt = Number(order.amount) || 0;
    if (!isDirectorApproved) {
      if (!autoEnabled) {
        return res.status(403).json({
          error: 'Cơ chế kế toán tự động chi đang tắt theo Nội quy lao động. Bắt buộc chuyển sang "Trình Ban Giám đốc phê duyệt".',
          requiresDirectorApproval: true,
        });
      }
      if (orderAmt > singleLimit) {
        return res.status(403).json({
          error: `Khoản chi ${orderAmt.toLocaleString('vi-VN')} đ vượt hạn mức duyệt nhanh (${singleLimit.toLocaleString('vi-VN')} đ). Bắt buộc chuyển sang "Trình Ban Giám đốc phê duyệt".`,
          requiresDirectorApproval: true,
        });
      }
      const todayRow = await new Promise((resolve) => {
        db.get(
          `SELECT COALESCE(SUM(amount), 0) AS totalToday FROM payment_orders WHERE status = 'completed' AND executed_date = ?`,
          [effectiveDateStr],
          (err, row) => resolve(err ? { totalToday: 0 } : row)
        );
      });
      const todayTotal = Number(todayRow?.totalToday) || 0;
      if (todayTotal + orderAmt > dailyLimit) {
        return res.status(403).json({
          error: `Tổng chi trong ngày (${(todayTotal + orderAmt).toLocaleString('vi-VN')} đ) vượt hạn mức ngày (${dailyLimit.toLocaleString('vi-VN')} đ). Bắt buộc chuyển sang "Trình Ban Giám đốc phê duyệt".`,
          requiresDirectorApproval: true,
        });
      }
    }

    const voucherCode = `PC-${order.order_code}`;
    const voucherId = `vch-${Date.now()}`;

    // Kiểm tra số dư khả dụng trong cash_and_bank_assets trước khi cho phép giải ngân (không cho chi vượt số tiền đang có)
    const rawMethodLower = String(paymentMethod || '').trim().toLowerCase();
    const isExplicitCash =
      rawMethodLower === 'cash' ||
      rawMethodLower === 'tien_mat' ||
      rawMethodLower.includes('tiền mặt');
    const isExplicitBank =
      rawMethodLower === 'bank_transfer' ||
      rawMethodLower === 'transfer' ||
      rawMethodLower === 'ngan_hang' ||
      rawMethodLower.includes('chuyển khoản') ||
      rawMethodLower.includes('ngân hàng');
    const isCashMethod = isExplicitCash
      ? true
      : isExplicitBank
        ? false
        : order.payment_method === 'cash';
    let resolvedAssetId = String(bankAccountId || cashAssetId || '').trim();
    let resolvedBankName = order.bank_name || '';
    let resolvedBankAccount = order.bank_account || '';

    if (orderAmt > 0) {
      if (isCashMethod) {
        const cashRow = await new Promise((resolve) => {
          const sql = resolvedAssetId
            ? `SELECT id, name, balance FROM cash_and_bank_assets WHERE id = ? LIMIT 1`
            : `SELECT id, name, balance FROM cash_and_bank_assets WHERE type = 'cash' ORDER BY balance DESC LIMIT 1`;
          db.get(sql, resolvedAssetId ? [resolvedAssetId] : [], (err, r) => resolve(err ? null : r || null));
        });
        const availCash = Number(cashRow?.balance) || 0;
        if (!cashRow || availCash < orderAmt) {
          return res.status(400).json({
            error: `Số dư Quỹ tiền mặt hiện có (${availCash.toLocaleString('vi-VN')} đ) không đủ để chi ${orderAmt.toLocaleString('vi-VN')} đ.`,
            insufficientBalance: true,
          });
        }
        resolvedAssetId = cashRow.id;
      } else {
        const bankRow = await new Promise((resolve) => {
          if (resolvedAssetId) {
            db.get(
              `SELECT id, name, bank_name, account_number, balance FROM cash_and_bank_assets WHERE id = ? LIMIT 1`,
              [resolvedAssetId],
              (err, r) => resolve(err ? null : r || null)
            );
          } else {
            db.get(
              `SELECT id, name, bank_name, account_number, balance FROM cash_and_bank_assets WHERE type = 'bank' ORDER BY balance DESC LIMIT 1`,
              [],
              (err, r) => resolve(err ? null : r || null)
            );
          }
        });
        const availBank = Number(bankRow?.balance) || 0;
        if (!bankRow || availBank < orderAmt) {
          const accLabel = bankRow
            ? `${bankRow.bank_name || bankRow.name || 'Tài khoản'} (${bankRow.account_number || bankRow.id})`
            : 'Tài khoản ngân hàng';
          return res.status(400).json({
            error: `Số dư ${accLabel} hiện có (${availBank.toLocaleString('vi-VN')} đ) không đủ để chi ${orderAmt.toLocaleString('vi-VN')} đ.`,
            insufficientBalance: true,
          });
        }
        resolvedAssetId = bankRow.id;
        if (bankRow.bank_name) resolvedBankName = bankRow.bank_name;
        if (bankRow.account_number) resolvedBankAccount = bankRow.account_number;
      }
    }

    // Cập nhật trạng thái lệnh chi
    await new Promise((resolve, reject) => {
      db.run(
        `UPDATE payment_orders
         SET status = 'completed',
             status_label = 'Đã chi tiền',
             payment_method = ?,
             bank_name = ?,
             bank_account = ?,
             executed_by = ?,
             executed_date = ?,
             voucher_id = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [
          isCashMethod ? 'cash' : 'bank_transfer',
          isCashMethod ? '' : resolvedBankName,
          isCashMethod ? '' : (bankAccount || resolvedBankAccount),
          executedBy || 'Kế toán thanh toán',
          effectiveDateStr,
          voucherCode,
          order.id,
        ],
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
    const isBankLoanOrder =
      refTypeStr === 'bank_loan_repayment' ||
      refCodeStr.startsWith('TRANO-') ||
      ordCodeStr.startsWith('LC-VAY-');
    const isDirectExpenseOrder =
      refTypeStr === 'expense' ||
      refTypeStr === 'recurring_expense' ||
      refCodeStr.startsWith('CP-') ||
      refCodeStr.startsWith('CPDK-') ||
      ordCodeStr.startsWith('LC-CP-');
    const isSupplierOrder =
      !isPayrollOrder &&
      !isInsuranceOrder &&
      !isBankLoanOrder &&
      !isDirectExpenseOrder &&
      (refTypeStr === 'advance_supplier' ||
        refTypeStr === 'purchase_order_deposit' ||
        refTypeStr === 'purchase_order_payment' ||
        refTypeStr === 'payable_payment' ||
        refTypeStr === 'procurement' ||
        refCodeStr.startsWith('YCU-') ||
        refCodeStr.startsWith('YCCHI-') ||
        refCodeStr.startsWith('DH-') ||
        ordCodeStr.startsWith('LC-COC-'));

    const resolvedPartnerType = isSupplierOrder
      ? 'supplier'
      : (isInsuranceOrder || isBankLoanOrder)
        ? 'other'
        : 'employee';
    const resolvedDebitAcc = isPayrollOrder
      ? '334'
      : isInsuranceOrder
        ? '338'
        : isBankLoanOrder
          ? '341'
          : isDirectExpenseOrder
            ? '642'
            : isSupplierOrder
              ? '331'
              : '141';
    const resolvedDebitName = isPayrollOrder
      ? 'Phải trả người lao động'
      : isInsuranceOrder
        ? 'Phải trả, phải nộp khác (BHXH, BHYT, BHTN)'
        : isBankLoanOrder
          ? 'Vay và nợ thuê tài chính (Trả nợ vay ngân hàng)'
          : isDirectExpenseOrder
            ? 'Chi phí quản lý doanh nghiệp / Chi phí định kỳ'
            : isSupplierOrder
              ? 'Phải trả cho người bán (Nhà cung cấp)'
              : 'Tạm ứng người lao động';
    const resolvedExpCat = isSupplierOrder ? 'production' : 'administrative';
    const resolvedExpCatLabel = isSupplierOrder
      ? 'Chi phí mua hàng & sản xuất'
      : 'Chi phí quản lý doanh nghiệp';

    // 1. Tự động lập Phiếu chi trong sổ kế toán financial_vouchers
    const voucherMetaJson = JSON.stringify({
      cashAssetId: resolvedAssetId || '',
      bankAccountId: resolvedAssetId || '',
      bankName: isCashMethod ? '' : resolvedBankName,
      accountNumber: isCashMethod ? '' : (bankAccount || resolvedBankAccount),
    });
    const voucherNotes = isCashMethod
      ? ''
      : [resolvedBankName, bankAccount || resolvedBankAccount].filter(Boolean).join(' - ');

    // Riêng lệnh chi trả nợ vay ngân hàng (LC-VAY-...): tách bạch Gốc (Nợ TK 341) và Lãi (Nợ TK 635) theo TT 99/2025/TT-BTC
    let loanSplitMeta = null;
    if (isBankLoanOrder) {
      loanSplitMeta = await new Promise((resolve) => {
        db.get(
          `SELECT id, entityId, entityCode, metadata FROM ApprovalRequest
           WHERE LOWER(COALESCE(entityType, '')) = 'bank_loan_repayment'
             AND (id = ? OR entityCode = ?)
           ORDER BY createdAt DESC LIMIT 1`,
          [order.ref_id || '', order.ref_code || ''],
          (_e, aprRow) => {
            if (!aprRow) return resolve(null);
            try {
              const m = aprRow.metadata ? JSON.parse(String(aprRow.metadata)) : {};
              resolve({
                loanId: m.loanId || aprRow.entityId || '',
                drawdownId: m.drawdownId || '',
                principalAmount: Math.max(0, Math.round(Number(m.principalAmount) || 0)),
                interestAmount: Math.max(0, Math.round(Number(m.interestAmount) || 0)),
              });
            } catch {
              resolve(null);
            }
          }
        );
      });
    }

    if (isBankLoanOrder && loanSplitMeta && (loanSplitMeta.principalAmount > 0 || loanSplitMeta.interestAmount > 0)) {
      const creditAccLoan = isCashMethod ? '1111' : '1121';
      if (loanSplitMeta.principalAmount > 0) {
        await new Promise((resolve, reject) => {
          db.run(
            `INSERT OR REPLACE INTO financial_vouchers (
              id, voucher_code, voucher_type, date, partner_type, partner_name,
              partner_code, payer_receiver_name, amount, amount_in_words,
              reason, payment_method, debit_account, credit_account, reference_code,
              notes, metadata_json,
              creator, accountant, director, has_stamp, status, created_at, updated_at
            ) VALUES (?, ?, 'PC', ?, 'other', ?, ?, ?, ?, '', ?, ?, '341', ?, ?, ?, ?, ?, ?, ?, 1, 'completed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [
              `${voucherId}-GOC`,
              `${voucherCode}-GOC`,
              effectiveDateStr,
              order.beneficiary_name,
              order.beneficiary_code,
              order.beneficiary_name,
              loanSplitMeta.principalAmount,
              `Trả nợ gốc vay ${order.beneficiary_name} (${order.ref_code || order.order_code})`,
              isCashMethod ? 'Tiền mặt' : 'Chuyển khoản',
              creditAccLoan,
              `${order.ref_code || order.order_code}-GOC`,
              voucherNotes,
              voucherMetaJson,
              executedBy || 'Kế toán viên',
              executedBy || 'Kế toán thanh toán',
              order.approved_by || 'Ban Giám đốc',
            ],
            (err) => (err ? reject(err) : resolve())
          );
        });
      }
      if (loanSplitMeta.interestAmount > 0) {
        await new Promise((resolve, reject) => {
          db.run(
            `INSERT OR REPLACE INTO financial_vouchers (
              id, voucher_code, voucher_type, date, partner_type, partner_name,
              partner_code, payer_receiver_name, amount, amount_in_words,
              reason, payment_method, debit_account, credit_account, reference_code,
              notes, metadata_json,
              creator, accountant, director, has_stamp, status, created_at, updated_at
            ) VALUES (?, ?, 'PC', ?, 'other', ?, ?, ?, ?, '', ?, ?, '635', ?, ?, ?, ?, ?, ?, ?, 1, 'completed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [
              `${voucherId}-LAI`,
              `${voucherCode}-LAI`,
              effectiveDateStr,
              order.beneficiary_name,
              order.beneficiary_code,
              order.beneficiary_name,
              loanSplitMeta.interestAmount,
              `Trả lãi vay ngân hàng ${order.beneficiary_name} (${order.ref_code || order.order_code})`,
              isCashMethod ? 'Tiền mặt' : 'Chuyển khoản',
              creditAccLoan,
              `${order.ref_code || order.order_code}-LAI`,
              voucherNotes,
              voucherMetaJson,
              executedBy || 'Kế toán viên',
              executedBy || 'Kế toán thanh toán',
              order.approved_by || 'Ban Giám đốc',
            ],
            (err) => (err ? reject(err) : resolve())
          );
        });
      }

      // Ghi lịch sử trả nợ vay & tự động giảm dư nợ gốc còn lại trên bank_loans, bank_loan_drawdowns & LoanDisbursement
      if (loanSplitMeta.loanId) {
        await new Promise((resolve) => {
          db.run(
            `INSERT OR REPLACE INTO bank_loan_repayments (
              id, loan_id, repayment_code, repayment_date, principal_amount, interest_amount, payment_method, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              `REP-${order.order_code}`,
              loanSplitMeta.loanId,
              order.order_code,
              effectiveDateStr,
              loanSplitMeta.principalAmount,
              loanSplitMeta.interestAmount,
              isCashMethod ? 'Tiền mặt' : `Chuyển khoản ${resolvedBankName || ''}`.trim(),
              executedBy || 'Kế toán thanh toán',
            ],
            () => resolve()
          );
        });
        if (loanSplitMeta.principalAmount > 0) {
          await new Promise((resolve) => {
            db.run(
              `UPDATE bank_loans
               SET paid_principal = COALESCE(paid_principal, 0) + ?,
                   remaining_principal = MAX(0, COALESCE(remaining_principal, loan_limit) - ?),
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`,
              [loanSplitMeta.principalAmount, loanSplitMeta.principalAmount, loanSplitMeta.loanId],
              () => resolve()
            );
          });
          if (loanSplitMeta.drawdownId) {
            await new Promise((resolve) => {
              db.run(
                `UPDATE bank_loan_drawdowns
                 SET paid_principal = COALESCE(paid_principal, 0) + ?,
                     remaining_principal = MAX(0, COALESCE(remaining_principal, amount) - ?)
                 WHERE id = ?`,
                [loanSplitMeta.principalAmount, loanSplitMeta.principalAmount, loanSplitMeta.drawdownId],
                () => resolve()
              );
            });
            await new Promise((resolve) => {
              db.run(
                `UPDATE BankDisbursement
                 SET paidPrincipal = COALESCE(paidPrincipal, 0) + ?,
                     updatedAt = ?
                 WHERE id = ?`,
                [loanSplitMeta.principalAmount, Date.now(), loanSplitMeta.drawdownId],
                () => resolve()
              );
            });
          }
        }
      }
    } else {
      await new Promise((resolve, reject) => {
        db.run(
          `INSERT OR REPLACE INTO financial_vouchers (
            id, voucher_code, voucher_type, date, partner_type, partner_name,
            partner_code, payer_receiver_name, amount, amount_in_words,
            reason, payment_method, debit_account, credit_account, reference_code,
            notes, metadata_json,
            creator, accountant, director, has_stamp, status, created_at, updated_at
          ) VALUES (?, ?, 'PC', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'completed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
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
            isCashMethod ? 'Tiền mặt' : 'Chuyển khoản',
            resolvedDebitAcc,
            isCashMethod ? '1111' : '1121',
            order.ref_code,
            voucherNotes,
            voucherMetaJson,
            executedBy || 'Kế toán viên',
            executedBy || 'Kế toán thanh toán',
            order.approved_by || 'Ban Giám đốc'
          ],
          (err) => (err ? reject(err) : resolve())
        );
      });
    }

    // 2. Tự động ghi nhận vào phân hệ Quản lý chi phí (financial_expenses)
    const expenseId = `EXP-${order.order_code}`;
    const creditAcc = isCashMethod ? '1111' : '1121';
    const creditName = isCashMethod ? 'Tiền mặt quỹ (TK 1111)' : 'Tiền gửi ngân hàng (TK 1121)';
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

    // 3. Tự động cập nhật giảm số dư quỹ tiền mặt (TK 1111) hoặc ngân hàng (TK 1121) theo đúng tài khoản đã kiểm tra
    await new Promise((resolve) => {
      if (resolvedAssetId) {
        db.run(
          'UPDATE cash_and_bank_assets SET balance = MAX(0, balance - ?), updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [order.amount, resolvedAssetId],
          () => resolve()
        );
      } else if (isCashMethod) {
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
      const syncedAdvanceMeta = await new Promise((resolve) => {
        db.get(
          `SELECT id, employeeId, details FROM PersonalRequest WHERE id = ? OR details LIKE ? LIMIT 1`,
          [order.ref_code, `%${order.ref_code}%`],
          (prErr, prRow) => {
            if (!prErr && prRow) {
              let d = {};
              try { d = typeof prRow.details === 'string' ? JSON.parse(prRow.details) : prRow.details || {}; } catch {}
              d.isDisbursed = true;
              d.disbursedAt = effectiveDateStr;
              d.disbursedAmount = Number(order.amount || 0);
              db.run(
                `UPDATE PersonalRequest SET status = 'APPROVED', details = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
                [JSON.stringify(d), prRow.id],
                () => resolve({ employeeId: prRow.employeeId, details: d })
              );
            } else {
              resolve(null);
            }
          }
        );
      });

      // Đồng bộ ngay khoản trừ tạm ứng vào bảng Payroll (nếu bảng lương tháng đó đã được lưu và chưa chi trả)
      try {
        let targetEmpId = syncedAdvanceMeta?.employeeId || '';
        if (!targetEmpId && (order.beneficiary_code || order.beneficiary_name)) {
          const empRow = await new Promise((resolve) => {
            db.get(
              `SELECT id FROM Employee WHERE code = ? OR LOWER(TRIM(fullName)) = LOWER(TRIM(?)) LIMIT 1`,
              [order.beneficiary_code || '', order.beneficiary_name || ''],
              (eErr, row) => resolve(eErr ? null : row || null)
            );
          });
          if (empRow?.id) targetEmpId = empRow.id;
        }
        const rawYm = String(syncedAdvanceMeta?.details?.deductSalaryMonth || '').trim();
        const ymMatch = rawYm.match(/^(\d{4})-(\d{1,2})$/);
        let targetYear = 0;
        let targetMonth = 0;
        if (ymMatch) {
          targetYear = Number(ymMatch[1]);
          targetMonth = Number(ymMatch[2]);
        } else {
          const dMatch = String(effectiveDateStr || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
          if (dMatch) {
            targetMonth = Number(dMatch[2]);
            targetYear = Number(dMatch[3]);
          }
        }
        const deductFlag =
          syncedAdvanceMeta?.details?.deductFromSalary !== undefined
            ? Boolean(syncedAdvanceMeta.details.deductFromSalary)
            : true;

        if (targetEmpId && targetYear > 0 && targetMonth > 0 && deductFlag) {
          const existingPr = await new Promise((resolve) => {
            db.get(
              `SELECT id, luongCoBan, phuCap, thuong, luongLamThem, khauTruBH, thueTNCN, khauTruKhac, trangThai
               FROM Payroll
               WHERE employeeId = ? AND nam = ? AND thang = ?
               LIMIT 1`,
              [targetEmpId, targetYear, targetMonth],
              (pErr, row) => resolve(pErr ? null : row || null)
            );
          });
          if (existingPr && String(existingPr.trangThai || '') !== 'Đã chi trả') {
            const nextKhauTruKhac = Math.round(Number(existingPr.khauTruKhac || 0) + Number(order.amount || 0));
            const nextNet = Math.max(
              0,
              Math.round(
                Number(existingPr.luongCoBan || 0) +
                Number(existingPr.phuCap || 0) +
                Number(existingPr.thuong || 0) +
                Number(existingPr.luongLamThem || 0) -
                Number(existingPr.khauTruBH || 0) -
                Number(existingPr.thueTNCN || 0) -
                nextKhauTruKhac
              )
            );
            await new Promise((resolve) => {
              db.run(
                `UPDATE Payroll SET khauTruKhac = ?, luongThucNhan = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
                [nextKhauTruKhac, nextNet, existingPr.id],
                () => resolve()
              );
            });
          }
        }
      } catch (prSyncErr) {
        console.warn('[Execute payment-order] Sync Payroll error:', prSyncErr?.message);
      }
    }

    // 4b. Nếu là lệnh chi lương (payroll), cập nhật trạng thái bảng lương thành 'Đã chi trả' và ghi nhận ngayTra
    if (isPayrollOrder) {
      const mMatch = refCodeStr.match(/(\d{4})[-]?(\d{2})/) || ordCodeStr.match(/(\d{4})[-]?(\d{2})/);
      if (mMatch) {
        const pYear = Number(mMatch[1]);
        const pMonthNum = Number(mMatch[2]);
        const paidAtIso = new Date().toISOString();
        await new Promise((resolve) => {
          db.run(
            `UPDATE "Payroll" SET "trangThai" = 'Đã chi trả', "ngayTra" = COALESCE("ngayTra", ?), "updatedAt" = ? WHERE "nam" = ? AND "thang" = ?`,
            [paidAtIso, Date.now(), pYear, pMonthNum],
            () => resolve()
          );
        });
      }
    }

    // 4.5. Tự động cập nhật nghĩa vụ thuế NSNN (tax_obligations) & hạch toán Sổ cái TK 3331/3334/3335 khi hoàn tất lệnh chi nộp thuế
    if (order.ref_type === 'tax_payment' && order.ref_id) {
      const payAmt = Math.round(Number(order.amount) || 0);
      await new Promise((resolve) => {
        db.get(`SELECT * FROM tax_obligations WHERE id = ? LIMIT 1`, [order.ref_id], (_e, ob) => {
          if (!ob) return resolve();
          const newPaid = Math.min(Number(ob.payable_amount || payAmt), Number(ob.paid_amount || 0) + payAmt);
          const newStatus = newPaid >= Number(ob.payable_amount || 0) && Number(ob.payable_amount || 0) > 0 ? 'paid' : 'pending';
          db.run(
            `UPDATE tax_obligations SET paid_amount = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [newPaid, newStatus, ob.id],
            () => {
              const entryNumber = `NSNN-${ob.id}`;
              db.get(`SELECT id FROM accounting_journal_entries WHERE entry_number = ? LIMIT 1`, [entryNumber], (_jeErr, exJe) => {
                if (exJe || payAmt <= 0) return resolve();
                const taxAcc = ob.tax_type === 'VAT' ? '3331' : ob.tax_type === 'CIT' ? '3334' : '3335';
                const taxAccName = ob.tax_type === 'VAT' ? 'Thuế GTGT phải nộp' : ob.tax_type === 'CIT' ? 'Thuế TNDN phải nộp' : 'Thuế TNCN phải nộp';
                const cashAcc = order.payment_method === 'cash' ? '1111' : '1121';
                const cashAccName = cashAcc === '1111' ? 'Tiền mặt tại quỹ (VND)' : 'Tiền gửi ngân hàng (VND)';
                const jeId = `JE-NSNN-${Date.now()}`;
                const desc = `Nộp thuế NSNN ${ob.form_code} (Tiểu mục ${ob.sub_item_code}) kỳ ${ob.period_key} theo lệnh chi ${order.order_code}`;
                const paidIso = new Date().toISOString().slice(0, 10);
                db.run(
                  `INSERT INTO accounting_journal_entries (id, entry_number, entry_date, source_module, source_label, description, total_amount, created_by)
                   VALUES (?, ?, ?, 'MANUAL', 'Nộp thuế NSNN', ?, ?, 'Kế toán thuế')`,
                  [jeId, entryNumber, paidIso, desc, payAmt],
                  () => {
                    db.run(
                      `INSERT INTO accounting_journal_lines (id, entry_id, line_number, account_id, account_code, account_name, type, amount, description)
                       VALUES (?, ?, 1, ?, ?, ?, 'DEBIT', ?, ?)`,
                      [`JL-NSNN-${Date.now()}-1`, jeId, taxAcc, taxAcc, taxAccName, payAmt, desc],
                      () => {
                        db.run(
                          `INSERT INTO accounting_journal_lines (id, entry_id, line_number, account_id, account_code, account_name, type, amount, description)
                           VALUES (?, ?, 2, ?, ?, ?, 'CREDIT', ?, ?)`,
                          [`JL-NSNN-${Date.now()}-2`, jeId, cashAcc, cashAcc, cashAccName, payAmt, desc],
                          () => resolve()
                        );
                      }
                    );
                  }
                );
              });
            }
          );
        });
      });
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
        bankAccountId: resolvedAssetId || '',
        receiverName: order.beneficiary_name,
        type: 'payment',
        voucherType: 'payment',
        isAdvance: isAdvSupplier,
      };

      const nowEpoch = Date.now();
      // Tra cứu supplierId thực tế để gắn chuẩn khóa ngoại vào Debt và cập nhật PurchaseOrder.daThanhToan
      const linkedPoRow = await new Promise((resolve) => {
        db.get(
          `SELECT id, supplierId FROM "PurchaseOrder" WHERE id = ? OR code = ? LIMIT 1`,
          [order.ref_id || '', order.ref_code || ''],
          (_e, r) => resolve(r || null)
        );
      });
      let resolvedSupplierId = linkedPoRow?.supplierId || null;
      if (!resolvedSupplierId && order.beneficiary_name) {
        const cleanBenName = String(order.beneficiary_name).split('–')[0].split(' - ')[0].trim();
        const suppRow = await new Promise((resolve) => {
          db.get(
            `SELECT id FROM "Supplier" WHERE name = ? OR LOWER(name) = LOWER(?) LIMIT 1`,
            [cleanBenName, cleanBenName],
            (_e, r) => resolve(r || null)
          );
        });
        if (suppRow?.id) resolvedSupplierId = suppRow.id;
      }

      await new Promise((resolve) => {
        db.run(
          `INSERT OR REPLACE INTO "Debt" (
            "id", "type", "supplierId", "partnerName", "amount", "paidAmount",
            "dueDate", "status", "description", "referenceId", "createdAt", "updatedAt"
          ) VALUES (?, 'PAYABLE', ?, ?, 0, ?, ?, 'PAID', ?, ?, ?, ?)`,
          [
            `debt-pay-${voucherCode}`,
            resolvedSupplierId,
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

      // Đồng bộ ngược số tiền đã thanh toán vào PurchaseOrder.daThanhToan
      if (linkedPoRow?.id && payAmt > 0) {
        await new Promise((resolve) => {
          db.run(
            `UPDATE "PurchaseOrder" SET "daThanhToan" = COALESCE("daThanhToan", 0) + ?, "updatedAt" = ? WHERE "id" = ?`,
            [payAmt, nowEpoch, linkedPoRow.id],
            () => resolve()
          );
        });
      }

      await new Promise((resolve) => {
        db.get(
          `SELECT * FROM debt_payables
           WHERE id = ? OR code = ? OR po_code = ? OR code = ?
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

    // 6. Tự động đồng bộ ghi Sổ nhật ký chung (non-blocking coalesce)
    scheduleBackgroundJournalSync(db);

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

                    const periodReceivables = cumulativeReceivables;

                    const activeTargetWithBal = [...targetMonths].reverse().find((m) => m.netBalRaw > 0);
                    const periodCashBalance =
                      period === 'month' && selectedMonthNum < currentActualMonth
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
    "SELECT * FROM payment_orders WHERE status != 'completed' AND status != 'cancelled' AND status != 'rejected' AND (approved_by IS NOT NULL AND approved_by != '') AND status != 'submitted_director' AND status != 'pending_director' AND (ref_type IS NULL OR ref_type NOT IN ('procurement', 'purchase_order_deposit', 'purchase_order_payment')) ORDER BY created_at DESC, rowid DESC",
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

// ==========================================
// LỊCH CHI ĐỊNH KỲ & TỰ ĐỘNG SINH LỆNH CHI (VAY NGÂN HÀNG + CHI PHÍ CỐ ĐỊNH HÀNG THÁNG)
// Chỉ tạo ở trạng thái pending (Chờ kế toán xác nhận & giải ngân), có khóa idempotent theo kỳ tháng
// (Bảng recurring_expense_schedules đã được khai báo trong prisma/schema.prisma)
// ==========================================

async function generateDueRecurringPaymentOrders(lookaheadDays = 5) {
  const dbAllP = (sql, params = []) =>
    new Promise((resolve) => db.all(sql, params, (err, rows) => resolve(err ? [] : rows || [])));
  const dbGetP = (sql, params = []) =>
    new Promise((resolve) => db.get(sql, params, (err, row) => resolve(err ? null : row)));
  const dbRunP = (sql, params = []) =>
    new Promise((resolve) => db.run(sql, params, () => resolve()));

  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const todayDay = now.getDate();
  const ymKey = `${y}${String(m).padStart(2, '0')}`;
  const ymLabel = `${String(m).padStart(2, '0')}/${y}`;
  const lastDayOfMonth = new Date(y, m, 0).getDate();

  let createdLoanOrders = 0;
  let createdRecurringOrders = 0;

  // 1. Tự động gửi THÔNG BÁO nhắc lịch trả nợ vay ngân hàng (Gốc + Lãi) — KHÔNG tự tạo lệnh chi, KHÔNG tự trừ tiền
  // Chỉ khi Kế toán trình duyệt và Giám đốc phê duyệt thì hệ thống mới sinh Lệnh chi tiền (LC-VAY-...)
  const loansForRemind = await dbAllP(`
    SELECT id, code, contract_code, bank_name, remaining_principal, due_within_12m, interest_rate_val, interest_payment_day
    FROM bank_loans
    WHERE COALESCE(status, 'active') NOT IN ('closed', 'paid')
      AND COALESCE(remaining_principal, 0) > 0
  `);
  for (const ln of loansForRemind) {
    const remaining = Math.round(Number(ln.remaining_principal) || 0);
    if (remaining <= 0) continue;
    const dueDay = Math.min(lastDayOfMonth, Math.max(1, Number(ln.interest_payment_day) || 16));
    if (todayDay + lookaheadDays < dueDay) continue;

    const notifId = `NOTIF-LOAN-DUE-${ln.id}-${ymKey}`;
    const existingNotif = await dbGetP(`SELECT id FROM Notification WHERE id = ?`, [notifId]);
    if (existingNotif) continue;

    const ratePct = Number(ln.interest_rate_val) || 0;
    const estPrincipal = Math.min(remaining, Math.round((Number(ln.due_within_12m) || 0) / 12));
    const estInterest = ratePct > 0 ? Math.round((remaining * (ratePct / 100)) / 12) : 0;
    const estTotal = estPrincipal + estInterest;
    if (estTotal <= 0) continue;

    const dueDateStr = `${String(dueDay).padStart(2, '0')}/${ymLabel}`;
    const bankName = ln.bank_name || 'Ngân hàng';
    const loanCode = ln.contract_code || ln.code || ln.id;
    const acctUsers = await dbAllP(
      `SELECT id FROM User WHERE UPPER(COALESCE(role, '')) IN ('ACCOUNTANT', 'FINANCE', 'ADMIN', 'SUPERADMIN') OR LOWER(COALESCE(department, '')) LIKE '%tài chính%' OR LOWER(COALESCE(department, '')) LIKE '%kế toán%'`
    );
    const targetIds = (acctUsers || []).map((u) => u.id).filter(Boolean);
    if (targetIds.length > 0) {
      const nowEpoch = Date.now();
      await dbRunP(
        `INSERT OR IGNORE INTO Notification (id, title, content, type, priority, audienceType, audienceValue, attachments, createdById, createdAt, updatedAt)
         VALUES (?, ?, ?, 'warning', 'high', 'group', ?, ?, 'system', ?, ?)`,
        [
          notifId,
          `🏦 Nhắc lịch trả nợ vay ${bankName} kỳ ${ymLabel} (Hạn ${dueDateStr})`,
          `Sắp đến kỳ trả nợ vay ${bankName} (${loanCode}) ngày ${dueDateStr}. Dự kiến: Gốc ${estPrincipal.toLocaleString('vi-VN')} đ (TK 341) + Lãi ${estInterest.toLocaleString('vi-VN')} đ (TK 635) = ${estTotal.toLocaleString('vi-VN')} đ. Vui lòng đối chiếu giấy báo ngân hàng và trình Ban Giám đốc phê duyệt lệnh chi.`,
          JSON.stringify(targetIds),
          JSON.stringify({ link: '/finance/debts', entityType: 'bank_loan_due', entityId: ln.id }),
          nowEpoch,
          nowEpoch,
        ]
      );
      createdLoanOrders++;
    }
  }

  // 2. Tự động sinh lệnh chi nháp/pending cho các khoản Chi phí cố định định kỳ
  const schedules = await dbAllP(`SELECT * FROM recurring_expense_schedules WHERE status = 'active'`);
  for (const sc of schedules) {
    const dueDay = Math.min(lastDayOfMonth, Math.max(1, Number(sc.due_day) || 25));
    if (todayDay + lookaheadDays < dueDay) continue;

    const orderId = `REC-DUE-${sc.id}-${ymKey}`;
    const existing = await dbGetP(`SELECT id FROM payment_orders WHERE id = ?`, [orderId]);
    if (existing) continue;

    const amt = sc.is_variable ? 0 : Math.round(Number(sc.amount) || 0);
    const dueDateStr = `${String(dueDay).padStart(2, '0')}/${ymLabel}`;
    const payMethod = amt >= 5_000_000 ? 'bank_transfer' : (sc.payment_method || 'bank_transfer');
    const orderCode = `LC-CP-${ymKey}-${String(sc.code || sc.id).replace(/[^A-Za-z0-9]/g, '').slice(-4)}`;

    await dbRunP(
      `INSERT OR IGNORE INTO payment_orders (
        id, order_code, ref_type, ref_id, ref_code, title,
        beneficiary_name, beneficiary_code, department,
        amount, amount_in_words, payment_method, bank_name, bank_account, bank_branch,
        purpose, due_date, approved_by, approved_date, approval_note,
        status, status_label, created_at, updated_at
      ) VALUES (?, ?, 'recurring_expense', ?, ?, ?, ?, 'CPDK', ?, ?, '', ?, ?, ?, '', ?, ?, 'Tự động (Lịch định kỳ)', ?, ?, 'pending', 'Chờ xác nhận & chi', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [
        orderId,
        orderCode,
        sc.id,
        `CPDK-${sc.code || sc.id}-${ymKey}`,
        `${sc.title} — Kỳ ${ymLabel}`,
        sc.beneficiary_name || sc.title,
        sc.department || 'Phòng Tài chính - Kế toán',
        amt,
        payMethod,
        sc.bank_name || '',
        sc.bank_account || '',
        sc.is_variable
          ? `${sc.title} kỳ ${ymLabel} (Chi phí biến đổi — nhập số tiền theo hóa đơn VAT thực tế)`
          : `${sc.title} định kỳ tháng ${ymLabel}`,
        dueDateStr,
        dueDateStr,
        sc.notes || 'Lệnh chi định kỳ sinh tự động, chờ Kế toán xác nhận',
      ]
    );
    createdRecurringOrders++;
  }

  return { createdLoanOrders, createdRecurringOrders, period: ymLabel };
}

// Chạy quét sinh lệnh chi định kỳ sau khi server khởi động 15 giây và lặp lại mỗi 12 giờ
setTimeout(() => {
  generateDueRecurringPaymentOrders(5).catch(() => {});
}, 15000);
setInterval(() => {
  generateDueRecurringPaymentOrders(5).catch(() => {});
}, 12 * 60 * 60 * 1000);

router.get('/api/finance/recurring-schedules', (req, res) => {
  db.all('SELECT * FROM recurring_expense_schedules ORDER BY due_day ASC, created_at DESC', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows || []);
  });
});

router.post('/api/finance/recurring-schedules', (req, res) => {
  const b = req.body || {};
  const id = b.id || `RECSCH-${Date.now()}`;
  const code = b.code || `CPDK-${Date.now().toString().slice(-4)}`;
  const amt = Math.max(0, Number(b.amount) || 0);
  const payMethod = amt >= 5_000_000 ? 'bank_transfer' : (b.paymentMethod || b.payment_method || 'bank_transfer');
  db.run(
    `INSERT OR REPLACE INTO recurring_expense_schedules (
      id, code, title, beneficiary_name, department, amount, is_variable,
      due_day, cycle, debit_account, payment_method, bank_name, bank_account, status, notes, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    [
      id,
      code,
      String(b.title || 'Chi phí định kỳ').trim(),
      String(b.beneficiaryName || b.beneficiary_name || '').trim(),
      String(b.department || 'Phòng Tài chính - Kế toán').trim(),
      amt,
      b.isVariable || b.is_variable ? 1 : 0,
      Math.min(28, Math.max(1, Number(b.dueDay || b.due_day) || 25)),
      String(b.cycle || 'monthly'),
      String(b.debitAccount || b.debit_account || '642'),
      payMethod,
      String(b.bankName || b.bank_name || ''),
      String(b.bankAccount || b.bank_account || ''),
      String(b.status || 'active'),
      String(b.notes || ''),
    ],
    (err) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true, id, code });
    }
  );
});

router.delete('/api/finance/recurring-schedules/:id', (req, res) => {
  db.run('DELETE FROM recurring_expense_schedules WHERE id = ?', [req.params.id], (err) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});

router.post('/api/finance/recurring-schedules/generate-due', async (req, res) => {
  try {
    const lookahead = Math.min(31, Math.max(0, Number(req.body?.lookaheadDays ?? 5)));
    const result = await generateDueRecurringPaymentOrders(lookahead);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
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
