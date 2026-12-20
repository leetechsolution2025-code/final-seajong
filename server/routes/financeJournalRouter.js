import express from 'express';
import { db, syncAllSubledgersToJournal } from '../financeCore.js';

const router = express.Router();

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

export default router;
