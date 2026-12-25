import express from 'express';
import { dbAll, dbGet, dbRun } from '../dbHelpers.js';
import {
  encryptEmailPassword,
  decryptEmailPassword,
  testImapConnection,
  syncInvoiceEmailConfig,
} from '../invoiceEmailSyncService.js';
import {
  buildVat01GtgtXml,
  buildPit05KkTncnXml,
  buildCit03TndnXml,
} from '../../services/htkkXmlGenerator.js';

const router = express.Router();

/**
 * Biểu thuế TNCN 5 bậc mới áp dụng từ 2026 (Luật TNCN 109/2025/QH15 & NQ 110/2025/UBTVQH15)
 * - Giảm trừ bản thân: 15.500.000 đ/tháng
 * - Giảm trừ người phụ thuộc: 6.200.000 đ/người/tháng
 */
export function calculatePit2026(grossIncome, insDeduction = 0, dependentsCount = 0) {
  const gross = Math.max(0, Number(grossIncome) || 0);
  const ins = Math.max(0, Number(insDeduction) || 0);
  const personalDeduction = 15_500_000;
  const dependentDeduction = Math.max(0, Number(dependentsCount) || 0) * 6_200_000;
  const taxableIncome = Math.max(0, gross - ins - personalDeduction - dependentDeduction);

  let tax = 0;
  if (taxableIncome <= 0) {
    tax = 0;
  } else if (taxableIncome <= 10_000_000) {
    tax = taxableIncome * 0.05;
  } else if (taxableIncome <= 30_000_000) {
    tax = taxableIncome * 0.10 - 500_000;
  } else if (taxableIncome <= 60_000_000) {
    tax = taxableIncome * 0.20 - 3_500_000;
  } else if (taxableIncome <= 100_000_000) {
    tax = taxableIncome * 0.30 - 9_500_000;
  } else {
    tax = taxableIncome * 0.35 - 14_500_000;
  }

  return {
    grossIncome: Math.round(gross),
    insuranceDeduction: Math.round(ins),
    personalDeduction,
    dependentDeduction,
    totalDeduction: Math.round(ins + personalDeduction + dependentDeduction),
    taxableIncome: Math.round(taxableIncome),
    pitTax: Math.max(0, Math.round(tax)),
  };
}

// ── 2. HÓA ĐƠN ĐIỆN TỬ & THUẾ 2026 (NĐ 181/2025, NĐ 320/2025, LUẬT 109/2025) ──

router.get('/api/finance/tax/invoices', async (req, res) => {
  try {
    const type = String(req.query.type || '').trim();
    const rows = type
      ? await dbAll(`SELECT * FROM invoices WHERE invoice_type = ? ORDER BY issue_date DESC, created_at DESC`, [type])
      : await dbAll(`SELECT * FROM invoices ORDER BY issue_date DESC, created_at DESC`);
    res.json({ success: true, items: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/finance/tax/invoices', async (req, res) => {
  try {
    const b = req.body || {};
    const invoiceNumber = String(b.invoiceNumber || '').trim();
    const partnerName = String(b.partnerName || '').trim();
    if (!invoiceNumber || !partnerName) {
      return res.status(400).json({ error: 'Thiếu số hóa đơn hoặc tên đối tác' });
    }
    const invoiceType = b.invoiceType === 'output' ? 'output' : 'input';
    const issueDate = String(b.issueDate || new Date().toISOString().slice(0, 10)).trim();
    const subtotal = Math.max(0, Math.round(Number(b.subtotal) || 0));
    const vatRate = Math.max(0, Number(b.vatRate ?? 8));
    const vatAmount = b.vatAmount !== undefined ? Math.max(0, Math.round(Number(b.vatAmount) || 0)) : Math.round((subtotal * vatRate) / 100);
    const totalAmount = b.totalAmount !== undefined ? Math.max(0, Math.round(Number(b.totalAmount) || 0)) : subtotal + vatAmount;
    const paymentMethod = b.paymentMethod === 'cash' ? 'cash' : 'transfer';

    // Điều 26 NĐ 181/2025/NĐ-CP (từ 01/07/2025): >= 5.000.000 đ bắt buộc thanh toán không dùng tiền mặt
    const violatesNonCash5M = invoiceType === 'input' && totalAmount >= 5_000_000 && paymentMethod === 'cash';
    const isVatDeductible = violatesNonCash5M ? 0 : 1;
    const isCitDeductible = violatesNonCash5M ? 0 : 1;
    const deductibleNote = violatesNonCash5M
      ? 'Không đủ ĐK khấu trừ GTGT & chi phí được trừ TNDN (≥ 5 triệu thanh toán tiền mặt theo NĐ 181/2025)'
      : 'Đủ điều kiện khấu trừ theo quy định';

    const id = b.id || `INV-${Date.now()}`;
    const linkedCode = String(b.linkedOrderCode || '').trim();
    // Đối soát 3 chiều theo mã định danh (ID-First): invoices <-> PurchaseOrder / SaleOrder <-> Debt
    let resolvedPartnerId = b.partnerId ? String(b.partnerId).trim() : null;
    let resolvedSaleOrderId = b.saleOrderId ? String(b.saleOrderId).trim() : null;
    let resolvedPurchaseOrderId = b.purchaseOrderId ? String(b.purchaseOrderId).trim() : null;
    if (linkedCode) {
      if (invoiceType === 'output' && !resolvedSaleOrderId) {
        const soRow = await dbGet(`SELECT id, customerId FROM "SaleOrder" WHERE code = ? LIMIT 1`, [linkedCode]).catch(() => null);
        if (soRow) {
          resolvedSaleOrderId = soRow.id;
          if (!resolvedPartnerId && soRow.customerId) resolvedPartnerId = soRow.customerId;
        }
      } else if (invoiceType === 'input' && !resolvedPurchaseOrderId) {
        const poRow = await dbGet(`SELECT id, supplierId FROM "PurchaseOrder" WHERE code = ? LIMIT 1`, [linkedCode]).catch(() => null);
        if (poRow) {
          resolvedPurchaseOrderId = poRow.id;
          if (!resolvedPartnerId && poRow.supplierId) resolvedPartnerId = poRow.supplierId;
        }
      }
    }
    if (!resolvedPartnerId && partnerName) {
      const partnerTbl = invoiceType === 'output' ? 'Customer' : 'Supplier';
      const pRow = await dbGet(`SELECT id FROM "${partnerTbl}" WHERE TRIM(name) = ? LIMIT 1`, [String(partnerName).trim()]).catch(() => null);
      if (pRow?.id) resolvedPartnerId = pRow.id;
    }

    await dbRun(
      `INSERT INTO invoices (
        id, invoice_number, invoice_series, invoice_type, issue_date,
        partner_name, partner_tax_code, partner_id, sale_order_id, purchase_order_id,
        subtotal, vat_rate, vat_amount, total_amount,
        payment_method, is_vat_deductible, is_cit_deductible, deductible_note, status, linked_order_code, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        invoice_number = excluded.invoice_number,
        invoice_series = excluded.invoice_series,
        invoice_type = excluded.invoice_type,
        issue_date = excluded.issue_date,
        partner_name = excluded.partner_name,
        partner_tax_code = excluded.partner_tax_code,
        partner_id = COALESCE(excluded.partner_id, invoices.partner_id),
        sale_order_id = COALESCE(excluded.sale_order_id, invoices.sale_order_id),
        purchase_order_id = COALESCE(excluded.purchase_order_id, invoices.purchase_order_id),
        subtotal = excluded.subtotal,
        vat_rate = excluded.vat_rate,
        vat_amount = excluded.vat_amount,
        total_amount = excluded.total_amount,
        payment_method = excluded.payment_method,
        is_vat_deductible = excluded.is_vat_deductible,
        is_cit_deductible = excluded.is_cit_deductible,
        deductible_note = excluded.deductible_note,
        linked_order_code = excluded.linked_order_code,
        updated_at = CURRENT_TIMESTAMP`,
      [
        id,
        invoiceNumber,
        String(b.invoiceSeries || '').trim(),
        invoiceType,
        issueDate,
        partnerName,
        String(b.partnerTaxCode || '').trim(),
        resolvedPartnerId,
        resolvedSaleOrderId,
        resolvedPurchaseOrderId,
        subtotal,
        vatRate,
        vatAmount,
        totalAmount,
        paymentMethod,
        isVatDeductible,
        isCitDeductible,
        deductibleNote,
        String(b.status || 'recorded'),
        linkedCode,
      ]
    );
    // Tự động gắn invoiceId vào sổ công nợ Debt nếu có đơn hàng liên kết
    if (linkedCode) {
      await dbRun(`UPDATE "Debt" SET "invoiceId" = ? WHERE "referenceId" = ? AND ("invoiceId" IS NULL OR "invoiceId" = '')`, [id, linkedCode]).catch(() => {});
    }

    res.json({ success: true, id, isVatDeductible: Boolean(isVatDeductible), isCitDeductible: Boolean(isCitDeductible), deductibleNote });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/finance/tax/invoices/:id', async (req, res) => {
  try {
    await dbRun(`DELETE FROM invoices WHERE id = ?`, [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Parse & Import XML Hóa đơn điện tử chuẩn NĐ 70/2025 & TT 32/2025/TT-BTC (hỗ trợ 1 file hoặc nhiều file hàng loạt + chống trùng)
router.post('/api/finance/tax/invoices/import-xml', async (req, res) => {
  try {
    const direction = req.body?.invoiceType === 'output' ? 'output' : 'input';
    const paymentMethod = req.body?.paymentMethod === 'cash' ? 'cash' : 'transfer';

    const xmlList = Array.isArray(req.body?.xmlFiles) && req.body.xmlFiles.length > 0
      ? req.body.xmlFiles.map((f) => ({ fileName: String(f?.fileName || ''), xmlContent: String(f?.xmlContent || '').trim() })).filter((f) => f.xmlContent)
      : (String(req.body?.xmlContent || '').trim() ? [{ fileName: '', xmlContent: String(req.body.xmlContent).trim() }] : []);

    if (xmlList.length === 0) {
      return res.status(400).json({ error: 'Thiếu nội dung file XML hóa đơn điện tử' });
    }

    const extractTag = (src, tag) => {
      const m = src.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return m ? m[1].trim() : '';
    };

    const imported = [];
    const duplicates = [];

    for (let idx = 0; idx < xmlList.length; idx++) {
      const xml = xmlList[idx].xmlContent;
      const invoiceNumber = extractTag(xml, 'SHDon') || `HD-${Date.now().toString().slice(-6)}-${idx}`;
      const invoiceSeries = extractTag(xml, 'KHDon') || extractTag(xml, 'KHHDon') || '1C26TYY';
      const issueDateRaw = extractTag(xml, 'NLap');
      const issueDate = /^\d{4}-\d{2}-\d{2}/.test(issueDateRaw) ? issueDateRaw.slice(0, 10) : new Date().toISOString().slice(0, 10);

      const partnerBlock = direction === 'input' ? extractTag(xml, 'NBan') : extractTag(xml, 'NMua');
      const partnerName = extractTag(partnerBlock || xml, 'Ten') || 'Đối tác hóa đơn XML';
      const partnerTaxCode = extractTag(partnerBlock || xml, 'MST') || '';

      // Chống trùng số hóa đơn + ký hiệu + MST đối tác + loại hóa đơn
      const dup = await dbGet(
        `SELECT id FROM invoices
         WHERE invoice_number = ? AND invoice_series = ? AND COALESCE(partner_tax_code, '') = ? AND invoice_type = ?
         LIMIT 1`,
        [invoiceNumber, invoiceSeries, partnerTaxCode, direction]
      );
      if (dup) {
        duplicates.push({ invoiceNumber, invoiceSeries, partnerName, fileName: xmlList[idx].fileName });
        continue;
      }

      const subtotal = Math.round(Number(extractTag(xml, 'TgTCThue') || extractTag(xml, 'TgTien') || 0) || 0);
      const vatAmount = Math.round(Number(extractTag(xml, 'TgTThue') || 0) || 0);
      const totalAmount = Math.round(Number(extractTag(xml, 'TgTTToan') || (subtotal + vatAmount)) || 0);
      const vatRate = subtotal > 0 ? Math.round((vatAmount / subtotal) * 100) : 8;

      const violatesNonCash5M = direction === 'input' && totalAmount >= 5_000_000 && paymentMethod === 'cash';
      const isVatDeductible = violatesNonCash5M ? 0 : 1;
      const isCitDeductible = violatesNonCash5M ? 0 : 1;
      const deductibleNote = violatesNonCash5M
        ? 'Không đủ ĐK khấu trừ GTGT & chi phí được trừ TNDN (≥ 5 triệu thanh toán tiền mặt theo NĐ 181/2025)'
        : 'Nhập từ XML chuẩn TT 32/2025 — Đủ ĐK khấu trừ';

      const id = `INV-XML-${Date.now()}-${idx}`;
      await dbRun(
        `INSERT INTO invoices (
          id, invoice_number, invoice_series, invoice_type, issue_date,
          partner_name, partner_tax_code, subtotal, vat_rate, vat_amount, total_amount,
          payment_method, is_vat_deductible, is_cit_deductible, deductible_note, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'recorded')`,
        [
          id, invoiceNumber, invoiceSeries, direction, issueDate,
          partnerName, partnerTaxCode, subtotal, vatRate, vatAmount, totalAmount,
          paymentMethod, isVatDeductible, isCitDeductible, deductibleNote,
        ]
      );
      imported.push({ id, invoiceNumber, invoiceSeries, partnerName, totalAmount, vatAmount });
    }

    if (xmlList.length === 1 && duplicates.length === 1) {
      return res.status(409).json({
        success: false,
        duplicate: true,
        error: `Hóa đơn ${duplicates[0].invoiceSeries}-${duplicates[0].invoiceNumber} (${duplicates[0].partnerName}) đã tồn tại trong hệ thống.`,
      });
    }

    const first = imported[0] || {};
    res.json({
      success: true,
      id: first.id || null,
      invoiceNumber: first.invoiceNumber || '',
      partnerName: first.partnerName || '',
      totalAmount: first.totalAmount || 0,
      vatAmount: first.vatAmount || 0,
      importedCount: imported.length,
      duplicateCount: duplicates.length,
      imported,
      duplicates,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Ghi sổ kép hóa đơn vào Sổ nhật ký chung (kiểm tra khóa kỳ kế toán trước khi ghi)
router.post('/api/finance/tax/invoices/:id/post-ledger', async (req, res) => {
  try {
    const inv = await dbGet(`SELECT * FROM invoices WHERE id = ?`, [req.params.id]);
    if (!inv) return res.status(404).json({ error: 'Không tìm thấy hóa đơn' });
    if (inv.journal_entry_id) {
      return res.status(400).json({ error: 'Hóa đơn này đã được ghi sổ nhật ký chung trước đó' });
    }

    // Chống ghi trùng bút toán Nợ 1521/156 - Có 331 khi đơn PO liên kết đã được đồng bộ vào Sổ nhật ký chung
    if (inv.invoice_type === 'input' && inv.linked_order_code && !req.body?.force) {
      const existingPoEntry = await dbGet(
        `SELECT id, entry_number FROM accounting_journal_entries WHERE reference_code = ? OR entry_number = ? LIMIT 1`,
        [inv.linked_order_code, `PKT-MH-${inv.linked_order_code}`]
      );
      if (existingPoEntry) {
        return res.status(400).json({
          error: `Đơn mua hàng ${inv.linked_order_code} đã có bút toán ${existingPoEntry.entry_number} trên Sổ nhật ký chung. Tránh hạch toán trùng công nợ TK 331.`,
          existingEntryId: existingPoEntry.id,
        });
      }
    }

    const periodKey = String(inv.issue_date || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(periodKey)) {
      const fp = await dbGet(`SELECT status FROM fiscal_periods WHERE period_key = ?`, [periodKey]);
      if (fp?.status === 'locked') {
        return res.status(400).json({ error: `Kỳ kế toán ${periodKey} đã khóa sổ, không thể ghi bút toán mới vào kỳ này` });
      }
    }

    const targetAccount = String(req.body?.accountCode || (inv.invoice_type === 'output' ? '511' : '642')).trim();
    const settlementAcc = inv.payment_method === 'cash' ? '1111' : inv.invoice_type === 'output' ? '131' : '331';
    const jeId = `JE-INV-${Date.now()}`;
    const voucherCode = `HD-${inv.invoice_number}`;
    const desc = `${inv.invoice_type === 'output' ? 'HĐ bán ra' : 'HĐ mua vào'} ${inv.invoice_number} - ${inv.partner_name}`;

    const accRows = await dbAll(`SELECT code, name FROM accounting_chart_of_accounts`);
    const accNameMap = new Map(accRows.map((a) => [a.code, a.name]));
    const getAccName = (c) => accNameMap.get(c) || `Tài khoản ${c}`;

    await dbRun(
      `INSERT INTO accounting_journal_entries (id, entry_number, entry_date, source_module, source_label, description, total_amount, created_by)
       VALUES (?, ?, ?, 'MANUAL', 'Hóa đơn GTGT', ?, ?, ?)`,
      [jeId, voucherCode, inv.issue_date, desc, inv.total_amount, String(req.body?.userName || 'Kế toán thuế')]
    );

    const insertLine = async (lineNum, accCode, lineType, amt, lineDesc) => {
      await dbRun(
        `INSERT INTO accounting_journal_lines (id, entry_id, line_number, account_id, account_code, account_name, type, amount, description)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [`JL-${Date.now()}-${lineNum}`, jeId, lineNum, accCode, accCode, getAccName(accCode), lineType, Math.round(Number(amt) || 0), lineDesc]
      );
    };

    if (inv.invoice_type === 'output') {
      await insertLine(1, settlementAcc, 'DEBIT', inv.total_amount, desc);
      await insertLine(2, targetAccount, 'CREDIT', inv.subtotal, desc);
      if (Number(inv.vat_amount) > 0) {
        await insertLine(3, '3331', 'CREDIT', inv.vat_amount, `Thuế GTGT đầu ra ${inv.invoice_number}`);
      }
    } else {
      await insertLine(1, targetAccount, 'DEBIT', inv.subtotal, desc);
      let nextLine = 2;
      if (Number(inv.vat_amount) > 0) {
        const vatAcc = Number(inv.is_vat_deductible) === 1 ? '1331' : targetAccount;
        await insertLine(nextLine++, vatAcc, 'DEBIT', inv.vat_amount, `Thuế GTGT đầu vào ${inv.invoice_number}`);
      }
      await insertLine(nextLine, settlementAcc, 'CREDIT', inv.total_amount, desc);
    }

    await dbRun(`UPDATE invoices SET journal_entry_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [jeId, inv.id]);
    res.json({ success: true, journalEntryId: jeId, voucherCode });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// ĐỐI SOÁT 3 CHIỀU HÓA ĐƠN ĐIỆN TỬ (INVOICES <-> PO / SO <-> NHẬP/XUẤT KHO)
// ==========================================
async function ensureInvoice3WayColumns() {
  const cols = await dbAll(`PRAGMA table_info("invoices")`).catch(() => []);
  const names = new Set((cols || []).map((c) => c.name));
  const toAdd = [
    ['purchase_order_id', 'TEXT'],
    ['sale_order_id', 'TEXT'],
    ['match_status', "TEXT DEFAULT 'UNMATCHED'"],
    ['match_note', 'TEXT'],
  ];
  for (const [col, def] of toAdd) {
    if (!names.has(col)) {
      await dbRun(`ALTER TABLE "invoices" ADD COLUMN "${col}" ${def}`).catch(() => {});
    }
  }
}
ensureInvoice3WayColumns().catch(() => {});

// Tự động đối soát 3 chiều toàn bộ hóa đơn chưa khớp
router.post('/api/finance/invoices/auto-match', async (req, res) => {
  try {
    await ensureInvoice3WayColumns();
    const [allInvoices, pos, sos, stockInByPo] = await Promise.all([
      dbAll(`SELECT * FROM invoices WHERE COALESCE(match_status, 'UNMATCHED') != 'MATCHED'`),
      dbAll(`
        SELECT po.id, po.code, po.tongTien, po.vat, po.ngayDat, po.trangThai,
               s.name as supplierName, s.taxCode as supplierTaxCode,
               (SELECT COALESCE(SUM(soLuong), 0) FROM "PurchaseOrderItem" poi WHERE poi.purchaseOrderId = po.id) as orderedQty
        FROM "PurchaseOrder" po
        LEFT JOIN "Supplier" s ON s.id = po.supplierId
        WHERE COALESCE(po.trangThai, '') != 'cancelled'
      `),
      dbAll(`
        SELECT so.id, so.code, so.tongTien, so.vat, so.ngayDat, so.trangThai,
               c.name as customerName, c.taxCode as customerTaxCode
        FROM "SaleOrder" so
        LEFT JOIN "Customer" c ON c.id = so.customerId
        WHERE COALESCE(so.trangThai, '') != 'cancelled'
      `),
      dbAll(`
        SELECT purchaseOrderId, COALESCE(SUM(soLuong), 0) as receivedQty
        FROM "StockMovement"
        WHERE purchaseOrderId IS NOT NULL AND type IN ('nhap', 'NHAP_KHO', 'inbound')
        GROUP BY purchaseOrderId
      `),
    ]);

    const stockInMap = new Map((stockInByPo || []).map((r) => [r.purchaseOrderId, Number(r.receivedQty) || 0]));
    let matchedCount = 0;
    let mismatchCount = 0;

    for (const inv of allInvoices || []) {
      const invTotal = Math.round(Number(inv.total_amount) || 0);
      const invTax = String(inv.partner_tax_code || '').trim();
      const invLinked = String(inv.linked_order_code || '').trim().toUpperCase();

      if (inv.invoice_type === 'input') {
        const candidate = (pos || []).find((po) => {
          const codeUp = String(po.code || '').trim().toUpperCase();
          if (invLinked && codeUp === invLinked) return true;
          const taxOk = invTax && po.supplierTaxCode && String(po.supplierTaxCode).trim() === invTax;
          const amtDiff = Math.abs(Math.round(Number(po.tongTien) || 0) - invTotal);
          return taxOk && amtDiff <= 1000;
        });
        if (!candidate) continue;

        const amtDiff = Math.abs(Math.round(Number(candidate.tongTien) || 0) - invTotal);
        const orderedQty = Number(candidate.orderedQty) || 0;
        const receivedQty = stockInMap.get(candidate.id) || 0;

        let matchStatus = 'MATCHED';
        let matchNote = `Khớp 3 chiều với PO ${candidate.code} (Nhập kho ${receivedQty}/${orderedQty})`;
        if (amtDiff > 1000) {
          matchStatus = 'MISMATCH_AMT';
          matchNote = `Lệch tiền so với PO ${candidate.code}: HĐ ${invTotal.toLocaleString('vi-VN')} đ vs PO ${Math.round(candidate.tongTien).toLocaleString('vi-VN')} đ`;
          mismatchCount++;
        } else if (orderedQty > 0 && receivedQty + 0.001 < orderedQty) {
          matchStatus = 'MISMATCH_QTY';
          matchNote = `Hóa đơn khớp tiền PO ${candidate.code} nhưng kho mới nhập ${receivedQty}/${orderedQty}`;
          mismatchCount++;
        } else {
          matchedCount++;
        }

        await dbRun(
          `UPDATE invoices
           SET purchase_order_id = ?, linked_order_code = ?, match_status = ?, match_note = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [candidate.id, candidate.code, matchStatus, matchNote, inv.id]
        );
      } else {
        const candidate = (sos || []).find((so) => {
          const codeUp = String(so.code || '').trim().toUpperCase();
          if (invLinked && codeUp === invLinked) return true;
          const taxOk = invTax && so.customerTaxCode && String(so.customerTaxCode).trim() === invTax;
          const amtDiff = Math.abs(Math.round(Number(so.tongTien) || 0) - invTotal);
          return taxOk && amtDiff <= 1000;
        });
        if (!candidate) continue;

        const amtDiff = Math.abs(Math.round(Number(candidate.tongTien) || 0) - invTotal);
        const matchStatus = amtDiff <= 1000 ? 'MATCHED' : 'MISMATCH_AMT';
        const matchNote =
          amtDiff <= 1000
            ? `Khớp với đơn bán hàng ${candidate.code}`
            : `Lệch tiền so với đơn bán ${candidate.code}: HĐ ${invTotal.toLocaleString('vi-VN')} đ vs Đơn ${Math.round(candidate.tongTien).toLocaleString('vi-VN')} đ`;
        if (matchStatus === 'MATCHED') matchedCount++;
        else mismatchCount++;

        await dbRun(
          `UPDATE invoices
           SET sale_order_id = ?, linked_order_code = ?, match_status = ?, match_note = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [candidate.id, candidate.code, matchStatus, matchNote, inv.id]
        );
      }
    }

    res.json({ success: true, scanned: (allInvoices || []).length, matchedCount, mismatchCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Ghép / Gỡ liên kết 3 chiều thủ công cho 1 hóa đơn
router.post('/api/finance/invoices/:id/match', async (req, res) => {
  try {
    await ensureInvoice3WayColumns();
    const { orderCode, orderType } = req.body || {};
    const inv = await dbGet(`SELECT * FROM invoices WHERE id = ?`, [req.params.id]);
    if (!inv) return res.status(404).json({ error: 'Không tìm thấy hóa đơn' });

    if (!orderCode) {
      await dbRun(
        `UPDATE invoices SET purchase_order_id = NULL, sale_order_id = NULL, linked_order_code = NULL, match_status = 'UNMATCHED', match_note = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [inv.id]
      );
      return res.json({ success: true, matchStatus: 'UNMATCHED' });
    }

    const isInput = (orderType || inv.invoice_type) === 'input' || orderType === 'purchase';
    if (isInput) {
      const po = await dbGet(`SELECT id, code, tongTien FROM "PurchaseOrder" WHERE code = ? OR id = ? LIMIT 1`, [orderCode, orderCode]);
      if (!po) return res.status(404).json({ error: `Không tìm thấy đơn mua hàng ${orderCode}` });
      const amtDiff = Math.abs(Math.round(Number(po.tongTien) || 0) - Math.round(Number(inv.total_amount) || 0));
      const status = amtDiff <= 1000 ? 'MATCHED' : 'MISMATCH_AMT';
      const note = status === 'MATCHED' ? `Đã ghép thủ công với PO ${po.code}` : `Ghép thủ công PO ${po.code} (lệch ${amtDiff.toLocaleString('vi-VN')} đ)`;
      await dbRun(
        `UPDATE invoices SET purchase_order_id = ?, linked_order_code = ?, match_status = ?, match_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [po.id, po.code, status, note, inv.id]
      );
      return res.json({ success: true, matchStatus: status, matchNote: note });
    } else {
      const so = await dbGet(`SELECT id, code, tongTien FROM "SaleOrder" WHERE code = ? OR id = ? LIMIT 1`, [orderCode, orderCode]);
      if (!so) return res.status(404).json({ error: `Không tìm thấy đơn bán hàng ${orderCode}` });
      const amtDiff = Math.abs(Math.round(Number(so.tongTien) || 0) - Math.round(Number(inv.total_amount) || 0));
      const status = amtDiff <= 1000 ? 'MATCHED' : 'MISMATCH_AMT';
      const note = status === 'MATCHED' ? `Đã ghép thủ công với đơn bán ${so.code}` : `Ghép thủ công đơn bán ${so.code} (lệch ${amtDiff.toLocaleString('vi-VN')} đ)`;
      await dbRun(
        `UPDATE invoices SET sale_order_id = ?, linked_order_code = ?, match_status = ?, match_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [so.id, so.code, status, note, inv.id]
      );
      return res.json({ success: true, matchStatus: status, matchNote: note });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Tự động sinh & cập nhật khung Lịch kê khai thuế 4 quý (Live Draft) cho năm đang xem:
 * - 01/GTGT (TM 1701), 03/TNDN tạm tính (TM 1052), 05/KK-TNCN (TM 1001)
 * - Chỉ cập nhật các dòng AUTO chưa nộp (status != 'paid'); không ghi đè dòng đã nộp hoặc nhập tay.
 */
async function syncAutoQuarterlyTaxObligations(year) {
  const y = Number(year);
  if (!Number.isFinite(y) || y < 2020 || y > 2100) return;

  const [allYearInvs, jeRows, jeLines, payrolls, dependents] = await Promise.all([
    dbAll(`SELECT invoice_type, issue_date, subtotal, vat_amount, is_vat_deductible, is_cit_deductible FROM invoices WHERE issue_date >= ? AND issue_date <= ?`, [`${y}-01-01`, `${y}-12-31`]),
    dbAll(`SELECT id, entry_date FROM accounting_journal_entries WHERE entry_date >= ? AND entry_date <= ?`, [`${y}-01-01`, `${y}-12-31`]),
    dbAll(`SELECT entry_id, account_code, type, amount FROM accounting_journal_lines`),
    dbAll(`SELECT "employeeId", "thang", "nam", "tongThuNhap", "bhxhNv", "bhytNv", "bhtnNv", "thueTncn", "trangThai" FROM "Payroll" WHERE "nam" = ?`, [y]).catch(() => []),
    dbAll(`SELECT employee_id, employee_name FROM tax_pit_dependents`).catch(() => []),
  ]);

  const entryDateById = new Map(jeRows.map((e) => [e.id, String(e.entry_date || '')]));

  // Tổng doanh thu năm để xác định thuế suất TNDN bậc 15% / 17% / 20% (Luật 67/2025 & NĐ 320/2025)
  let annualRevenue = 0;
  for (const l of jeLines) {
    if (!entryDateById.has(l.entry_id)) continue;
    const ac = String(l.account_code || '');
    const amt = Number(l.amount) || 0;
    const d = l.type === 'DEBIT' ? amt : 0;
    const c = l.type === 'CREDIT' ? amt : 0;
    if (ac.startsWith('511') || ac.startsWith('515') || ac.startsWith('711')) annualRevenue += c - d;
    else if (ac.startsWith('521')) annualRevenue -= d - c;
  }
  const citRate = annualRevenue <= 3_000_000_000 ? 15 : annualRevenue <= 50_000_000_000 ? 17 : 20;

  const depCountByEmp = new Map();
  for (const d of dependents) {
    const k = d.employee_id || String(d.employee_name || '').toLowerCase().trim();
    depCountByEmp.set(k, (depCountByEmp.get(k) || 0) + 1);
  }

  const quarters = [
    { q: 1, start: `${y}-01-01`, end: `${y}-03-31`, months: [1, 2, 3], dueVat: `${y}-04-30`, dueCit: `${y}-04-30` },
    { q: 2, start: `${y}-04-01`, end: `${y}-06-30`, months: [4, 5, 6], dueVat: `${y}-07-31`, dueCit: `${y}-07-30` },
    { q: 3, start: `${y}-07-01`, end: `${y}-09-30`, months: [7, 8, 9], dueVat: `${y}-10-31`, dueCit: `${y}-10-30` },
    { q: 4, start: `${y}-10-01`, end: `${y}-12-31`, months: [10, 11, 12], dueVat: `${y + 1}-01-31`, dueCit: `${y + 1}-01-30` },
  ];

  let carryForwardVat = 0;
  for (const qInfo of quarters) {
    const periodKey = `Q${qInfo.q}/${y}`;

    // 1. 01/GTGT (TM 1701)
    const qInvs = allYearInvs.filter((i) => i.issue_date >= qInfo.start && i.issue_date <= qInfo.end);
    let qVatInDed = 0;
    let qVatOut = 0;
    let qSalesSub = 0;
    let qNonDedCit = 0;
    for (const inv of qInvs) {
      if (inv.invoice_type === 'input') {
        if (Number(inv.is_vat_deductible) === 1) qVatInDed += Number(inv.vat_amount) || 0;
        if (Number(inv.is_cit_deductible) === 0) qNonDedCit += Number(inv.subtotal) || 0;
      } else {
        qSalesSub += Number(inv.subtotal) || 0;
        qVatOut += Number(inv.vat_amount) || 0;
      }
    }
    const vatDedTotal = Math.round(carryForwardVat + qVatInDed);
    const vatPayable = Math.max(0, Math.round(qVatOut - vatDedTotal));
    carryForwardVat = Math.max(0, vatDedTotal - Math.round(qVatOut));

    // 2. 03/TNDN tạm tính (TM 1052)
    let qRev = 0;
    let qExp = 0;
    for (const l of jeLines) {
      const dt = entryDateById.get(l.entry_id);
      if (!dt || dt < qInfo.start || dt > qInfo.end) continue;
      const ac = String(l.account_code || '');
      const amt = Number(l.amount) || 0;
      const d = l.type === 'DEBIT' ? amt : 0;
      const c = l.type === 'CREDIT' ? amt : 0;
      if (ac.startsWith('511') || ac.startsWith('515') || ac.startsWith('711')) qRev += c - d;
      else if (ac.startsWith('521')) qRev -= d - c;
      else if (ac.startsWith('62') || ac.startsWith('63') || ac.startsWith('64') || ac.startsWith('811')) qExp += d - c;
    }
    const qTaxableProfit = Math.max(0, Math.round(qRev - qExp + qNonDedCit));
    const qCitPayable = Math.round((qTaxableProfit * citRate) / 100);

    // 3. 05/KK-TNCN (TM 1001) — từ bảng lương thực chi trong quý
    let qPitIncome = 0;
    let qPitPayable = 0;
    for (const pr of payrolls) {
      if (!qInfo.months.includes(Number(pr.thang))) continue;
      const st = String(pr.trangThai || '').toLowerCase();
      if (!st.includes('chi trả') && !st.includes('paid') && !st.includes('đã trả')) continue;
      const gross = Math.max(0, Number(pr.tongThuNhap) || 0);
      const ins = Math.max(0, (Number(pr.bhxhNv) || 0) + (Number(pr.bhytNv) || 0) + (Number(pr.bhtnNv) || 0));
      qPitIncome += gross;
      const recordedTax = Math.max(0, Math.round(Number(pr.thueTncn) || 0));
      if (recordedTax > 0) {
        qPitPayable += recordedTax;
      } else {
        const deps = depCountByEmp.get(pr.employeeId) || 0;
        qPitPayable += calculatePit2026(gross, ins, deps).pitTax;
      }
    }

    const drafts = [
      {
        id: `AUTO-VAT-${y}-Q${qInfo.q}`,
        taxType: 'VAT',
        formCode: '01/GTGT',
        subItemCode: '1701',
        dueDate: qInfo.dueVat,
        taxableAmount: Math.round(qSalesSub),
        taxAmount: Math.round(qVatOut),
        deductibleAmount: vatDedTotal,
        payableAmount: vatPayable,
        note: `Tự động tổng hợp 01/GTGT ${periodKey} (NĐ 181/2025)`,
      },
      {
        id: `AUTO-CIT-${y}-Q${qInfo.q}`,
        taxType: 'CIT',
        formCode: '03/TNDN',
        subItemCode: '1052',
        dueDate: qInfo.dueCit,
        taxableAmount: qTaxableProfit,
        taxAmount: qCitPayable,
        deductibleAmount: 0,
        payableAmount: qCitPayable,
        note: `Tự động tạm tính 03/TNDN ${periodKey} (thuế suất ${citRate}% — Luật 67/2025)`,
      },
      {
        id: `AUTO-PIT-${y}-Q${qInfo.q}`,
        taxType: 'PIT',
        formCode: '05/KK-TNCN',
        subItemCode: '1001',
        dueDate: qInfo.dueVat,
        taxableAmount: Math.round(qPitIncome),
        taxAmount: qPitPayable,
        deductibleAmount: 0,
        payableAmount: qPitPayable,
        note: `Tự động tổng hợp 05/KK-TNCN ${periodKey} (Biểu 5 bậc 2026 — NQ 110/2025)`,
      },
    ];

    for (const d of drafts) {
      const existing = await dbGet(
        `SELECT id, status FROM tax_obligations WHERE (id = ? OR (year = ? AND period_key = ? AND tax_type = ?)) LIMIT 1`,
        [d.id, y, periodKey, d.taxType]
      );
      if (!existing) {
        await dbRun(
          `INSERT INTO tax_obligations (
            id, tax_type, form_code, sub_item_code, period_type, period_key, year, quarter,
            due_date, taxable_amount, tax_amount, deductible_amount, payable_amount, paid_amount, status, note, updated_at
          ) VALUES (?, ?, ?, ?, 'quarter', ?, ?, ?, ?, ?, ?, ?, ?, 0, 'pending', ?, CURRENT_TIMESTAMP)`,
          [
            d.id, d.taxType, d.formCode, d.subItemCode, periodKey, y, qInfo.q,
            d.dueDate, d.taxableAmount, d.taxAmount, d.deductibleAmount, d.payableAmount, d.note,
          ]
        );
      } else if (String(existing.id).startsWith('AUTO-') && existing.status !== 'paid') {
        await dbRun(
          `UPDATE tax_obligations
           SET due_date = ?, taxable_amount = ?, tax_amount = ?, deductible_amount = ?, payable_amount = ?, note = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [d.dueDate, d.taxableAmount, d.taxAmount, d.deductibleAmount, d.payableAmount, d.note, existing.id]
        );
      }
    }
  }
}

router.get('/api/finance/tax/obligations', async (req, res) => {
  try {
    const year = parseInt(String(req.query.year || new Date().getFullYear()), 10);
    await syncAutoQuarterlyTaxObligations(year);
    const rows = await dbAll(
      `SELECT * FROM tax_obligations WHERE year = ? ORDER BY quarter DESC, period_key DESC, tax_type ASC`,
      [year]
    );
    const todayIso = new Date().toISOString().slice(0, 10);
    const todayMs = new Date(`${todayIso}T00:00:00Z`).getTime();

    // Tra cứu các Lệnh chi nộp NSNN (chỉ có sau khi Giám đốc duyệt) & Hồ sơ đang trình duyệt
    const [taxPos, taxApprovals] = await Promise.all([
      dbAll(
        `SELECT id, order_code, ref_id, status, status_label FROM payment_orders WHERE ref_type = 'tax_payment' AND status != 'cancelled' AND status != 'rejected'`
      ).catch(() => []),
      dbAll(
        `SELECT id, entityId, entityCode, status FROM "ApprovalRequest" WHERE lower(entityType) = 'tax_payment' AND status NOT IN ('rejected', 'cancelled') ORDER BY createdAt DESC`
      ).catch(() => []),
    ]);
    const poByRef = new Map(taxPos.map((p) => [p.ref_id, p]));
    const approvalByRef = new Map();
    for (const a of taxApprovals) {
      if (a.entityId && !approvalByRef.has(a.entityId)) approvalByRef.set(a.entityId, a);
    }

    const enriched = rows.map((r) => {
      const remaining = Math.max(0, Math.round(Number(r.payable_amount || 0) - Number(r.paid_amount || 0)));
      let daysUntilDue = null;
      let dueStatus = r.status === 'paid' || remaining === 0 ? 'paid' : 'upcoming';
      if (r.due_date && /^\d{4}-\d{2}-\d{2}$/.test(r.due_date) && r.status !== 'paid' && remaining > 0) {
        const dueMs = new Date(`${r.due_date}T00:00:00Z`).getTime();
        daysUntilDue = Math.round((dueMs - todayMs) / 86400000);
        if (daysUntilDue < 0) dueStatus = 'overdue';
        else if (daysUntilDue <= 5) dueStatus = 'due_soon';
      }
      const linkedPo = poByRef.get(r.id) || null;
      const linkedApproval = approvalByRef.get(r.id) || null;
      return {
        ...r,
        isAutoDraft: String(r.id || '').startsWith('AUTO-'),
        daysUntilDue,
        dueStatus,
        approvalCode: linkedApproval?.entityCode || null,
        approvalStatus: linkedApproval?.status || null,
        paymentOrderCode: linkedPo?.order_code || null,
        paymentOrderStatus: linkedPo?.status || null,
        paymentOrderStatusLabel: linkedPo?.status_label || null,
      };
    });

    res.json({ success: true, year, items: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Tự tạo Lệnh chi nộp Ngân sách Nhà nước (PaymentOrder ref_type = 'tax_payment') trình Giám đốc duyệt
router.post('/api/finance/tax/obligations/:id/create-payment-order', async (req, res) => {
  try {
    const { id } = req.params;
    const ob = await dbGet(`SELECT * FROM tax_obligations WHERE id = ? LIMIT 1`, [id]);
    if (!ob) return res.status(404).json({ error: 'Không tìm thấy nghĩa vụ thuế' });

    const remaining = Math.max(0, Math.round(Number(ob.payable_amount || 0) - Number(ob.paid_amount || 0)));
    if (remaining <= 0 || ob.status === 'paid') {
      return res.status(400).json({ error: 'Nghĩa vụ thuế này đã nộp đủ hoặc không phát sinh số phải nộp' });
    }

    const existingPo = await dbGet(
      `SELECT id, order_code, status FROM payment_orders WHERE ref_type = 'tax_payment' AND ref_id = ? AND status NOT IN ('cancelled', 'rejected') LIMIT 1`,
      [id]
    );
    if (existingPo) {
      return res.json({
        success: true,
        alreadyExists: true,
        orderCode: existingPo.order_code,
        message: `Đã có lệnh chi nộp thuế ${existingPo.order_code} đang xử lý cho kỳ này`,
      });
    }

    const now = new Date();
    const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const orderCode = `LC-NSNN-${ymd}-${String(Date.now()).slice(-3)}`;
    const poId = `PO-TAX-${Date.now()}`;
    const title = `Nộp thuế NSNN ${ob.form_code} (TM ${ob.sub_item_code}) kỳ ${ob.period_key}`;
    const purpose = `Nộp Ngân sách Nhà nước theo tờ khai ${ob.form_code} — Tiểu mục ${ob.sub_item_code} — Kỳ ${ob.period_key} (Hạn nộp: ${ob.due_date || 'theo luật định'})`;

    await dbRun(
      `INSERT INTO payment_orders (
        id, order_code, ref_type, ref_id, ref_code, title,
        beneficiary_name, beneficiary_code, department,
        amount, amount_in_words, payment_method, bank_name, bank_account, bank_branch,
        purpose, due_date, approved_by, approved_date, approval_note,
        status, status_label, created_at, updated_at
      ) VALUES (?, ?, 'tax_payment', ?, ?, ?, 'Kho bạc Nhà nước', ?, 'Phòng Tài chính - Kế toán', ?, '', 'bank_transfer', 'Kho bạc Nhà nước', ?, '', ?, ?, '', '', ?, 'submitted_director', 'Chờ Giám đốc duyệt', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [
        poId,
        orderCode,
        ob.id,
        `${ob.form_code}-${ob.period_key}`,
        title,
        `TM-${ob.sub_item_code}`,
        remaining,
        `TM ${ob.sub_item_code}`,
        purpose,
        ob.due_date || new Date().toISOString().slice(0, 10),
        `Trình Giám đốc duyệt nộp thuế NSNN ${ob.form_code} kỳ ${ob.period_key}`,
      ]
    );

    res.json({
      success: true,
      id: poId,
      orderCode,
      amount: remaining,
      message: `Đã tạo lệnh chi nộp thuế ${orderCode} (${remaining.toLocaleString('vi-VN')} đ) trình Giám đốc duyệt`,
    });
  } catch (err) {
    console.error('Lỗi tạo lệnh chi nộp NSNN:', err);
    res.status(500).json({ error: err.message });
  }
});

// Xuất file XML chuẩn HTKK / Tổng cục Thuế (01/GTGT, 05/KK-TNCN, 03/TNDN) để nạp cổng Thuế điện tử
router.get('/api/finance/tax/export-xml', async (req, res) => {
  try {
    let taxType = String(req.query.taxType || 'VAT').toUpperCase();
    let year = parseInt(String(req.query.year || new Date().getFullYear()), 10);
    let quarter = req.query.quarter ? parseInt(String(req.query.quarter), 10) : null;
    let month = req.query.month ? parseInt(String(req.query.month), 10) : null;
    const isAnnual = String(req.query.annual || '') === '1' || String(req.query.periodType || '') === 'year';
    const obligationId = String(req.query.obligationId || '').trim();

    let ob = null;
    if (obligationId) {
      ob = await dbGet(`SELECT * FROM tax_obligations WHERE id = ? LIMIT 1`, [obligationId]);
      if (ob) {
        taxType = String(ob.tax_type || taxType).toUpperCase();
        year = Number(ob.year) || year;
        if (ob.quarter) quarter = Number(ob.quarter);
        if (ob.month) month = Number(ob.month);
      }
    }

    const company =
      (await dbGet(`SELECT name, shortName, address, phone, email, taxCode, legalRep FROM "CompanyInfo" LIMIT 1`).catch(() => null)) ||
      {};

    // Xác định khoảng ngày kỳ kê khai
    let startIso = `${year}-01-01`;
    let endIso = `${year}-12-31`;
    let monthsInPeriod = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    if (!isAnnual) {
      if (month && month >= 1 && month <= 12) {
        const mm = String(month).padStart(2, '0');
        const lastDay = new Date(year, month, 0).getDate();
        startIso = `${year}-${mm}-01`;
        endIso = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`;
        monthsInPeriod = [month];
      } else {
        const q = Math.min(4, Math.max(1, quarter || 4));
        quarter = q;
        const sm = (q - 1) * 3 + 1;
        const em = q * 3;
        const lastDay = new Date(year, em, 0).getDate();
        startIso = `${year}-${String(sm).padStart(2, '0')}-01`;
        endIso = `${year}-${String(em).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
        monthsInPeriod = [sm, sm + 1, em];
      }
    }

    let result;
    if (taxType === 'VAT') {
      const allYearInvs = await dbAll(
        `SELECT invoice_type, issue_date, subtotal, vat_amount, vat_rate, is_vat_deductible FROM invoices WHERE issue_date >= ? AND issue_date <= ?`,
        [`${year}-01-01`, `${year}-12-31`]
      );
      let c22 = 0;
      for (const prevInv of allYearInvs) {
        if (prevInv.issue_date < startIso) {
          if (prevInv.invoice_type === 'output') c22 -= Number(prevInv.vat_amount) || 0;
          else if (Number(prevInv.is_vat_deductible) === 1) c22 += Number(prevInv.vat_amount) || 0;
        }
      }
      c22 = Math.max(0, Math.round(c22));

      const invs = allYearInvs.filter((i) => i.issue_date >= startIso && i.issue_date <= endIso);
      let c23 = 0, c24 = 0, c25 = 0, c29 = 0, c30 = 0, c31 = 0, c32 = 0, c33 = 0;
      for (const inv of invs) {
        if (inv.invoice_type === 'input') {
          c23 += Number(inv.subtotal) || 0;
          c24 += Number(inv.vat_amount) || 0;
          if (Number(inv.is_vat_deductible) === 1) c25 += Number(inv.vat_amount) || 0;
        } else {
          const rate = Number(inv.vat_rate || 0);
          const sub = Number(inv.subtotal) || 0;
          const vat = Number(inv.vat_amount) || 0;
          if (rate === 0) c29 += sub;
          else if (rate === 5) { c30 += sub; c31 += vat; }
          else { c32 += sub; c33 += vat; }
        }
      }
      result = buildVat01GtgtXml({
        company,
        year,
        quarter,
        month,
        data: { c22, c23, c24, c25, c29, c30, c31, c32, c33 },
      });
    } else if (taxType === 'PIT') {
      const [payrolls, dependents] = await Promise.all([
        dbAll(`SELECT "employeeId", "thang", "tongThuNhap", "bhxhNv", "bhytNv", "bhtnNv", "thueTncn", "trangThai" FROM "Payroll" WHERE "nam" = ?`, [year]).catch(() => []),
        dbAll(`SELECT employee_id, employee_name FROM tax_pit_dependents`).catch(() => []),
      ]);
      const depMap = new Map();
      for (const d of dependents) {
        const k = d.employee_id || String(d.employee_name || '').toLowerCase().trim();
        depMap.set(k, (depMap.get(k) || 0) + 1);
      }
      const empSet = new Set();
      const taxedEmpSet = new Set();
      let totalGrossIncome = 0;
      let taxableIncomeWithheld = 0;
      let totalPitTax = 0;
      for (const pr of payrolls) {
        if (!monthsInPeriod.includes(Number(pr.thang))) continue;
        const st = String(pr.trangThai || '').toLowerCase();
        if (!st.includes('chi trả') && !st.includes('paid') && !st.includes('đã trả')) continue;
        empSet.add(pr.employeeId);
        const gross = Math.max(0, Number(pr.tongThuNhap) || 0);
        const ins = Math.max(0, (Number(pr.bhxhNv) || 0) + (Number(pr.bhytNv) || 0) + (Number(pr.bhtnNv) || 0));
        totalGrossIncome += gross;
        const recTax = Math.max(0, Math.round(Number(pr.thueTncn) || 0));
        const pit = recTax > 0 ? recTax : calculatePit2026(gross, ins, depMap.get(pr.employeeId) || 0).pitTax;
        if (pit > 0) {
          taxedEmpSet.add(pr.employeeId);
          taxableIncomeWithheld += gross;
          totalPitTax += pit;
        }
      }
      if (ob && totalPitTax === 0 && Number(ob.payable_amount || 0) > 0) {
        totalPitTax = Number(ob.payable_amount);
        totalGrossIncome = Number(ob.taxable_amount || 0);
      }
      result = buildPit05KkTncnXml({
        company,
        year,
        quarter,
        month,
        data: {
          totalEmployees: empSet.size,
          taxedEmployees: taxedEmpSet.size,
          totalGrossIncome,
          taxableIncomeWithheld,
          totalPitTax,
        },
      });
    } else {
      // CIT (03/TNDN)
      const [jeRows, jeLines, invsNonDed, citPaidRows] = await Promise.all([
        dbAll(`SELECT id, entry_date FROM accounting_journal_entries WHERE entry_date >= ? AND entry_date <= ?`, [`${year}-01-01`, `${year}-12-31`]),
        dbAll(`SELECT entry_id, account_code, type, amount FROM accounting_journal_lines`),
        dbAll(`SELECT subtotal FROM invoices WHERE invoice_type = 'input' AND is_cit_deductible = 0 AND issue_date >= ? AND issue_date <= ?`, [startIso, endIso]),
        dbAll(`SELECT paid_amount FROM tax_obligations WHERE year = ? AND tax_type = 'CIT'`, [year]),
      ]);
      const entryDateById = new Map(jeRows.map((e) => [e.id, String(e.entry_date || '')]));
      let annualRev = 0, pRev = 0, pExp = 0;
      for (const l of jeLines) {
        const dt = entryDateById.get(l.entry_id);
        if (!dt) continue;
        const ac = String(l.account_code || '');
        const amt = Number(l.amount) || 0;
        const d = l.type === 'DEBIT' ? amt : 0;
        const c = l.type === 'CREDIT' ? amt : 0;
        if (ac.startsWith('511') || ac.startsWith('515') || ac.startsWith('711')) {
          annualRev += c - d;
          if (dt >= startIso && dt <= endIso) pRev += c - d;
        } else if (ac.startsWith('521')) {
          annualRev -= d - c;
          if (dt >= startIso && dt <= endIso) pRev -= d - c;
        } else if ((ac.startsWith('62') || ac.startsWith('63') || ac.startsWith('64') || ac.startsWith('811')) && dt >= startIso && dt <= endIso) {
          pExp += d - c;
        }
      }
      const citRate = annualRev <= 3_000_000_000 ? 15 : annualRev <= 50_000_000_000 ? 17 : 20;
      const nonDeductibleExpense = Math.round(invsNonDed.reduce((s, r) => s + (Number(r.subtotal) || 0), 0));
      const accountingProfit = Math.round(pRev - pExp);
      const taxableProfit = Math.max(0, accountingProfit + nonDeductibleExpense);
      const citPayable = ob && Number(ob.payable_amount || 0) > 0 && !isAnnual
        ? Number(ob.payable_amount)
        : Math.round((taxableProfit * citRate) / 100);
      const paidAmount = isAnnual
        ? Math.round(citPaidRows.reduce((s, r) => s + (Number(r.paid_amount) || 0), 0))
        : Math.round(Number(ob?.paid_amount || 0));

      result = buildCit03TndnXml({
        company,
        year,
        quarter,
        isAnnual,
        data: { accountingProfit, nonDeductibleExpense, taxableProfit, citRate, citPayable, paidAmount },
      });
    }

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
    res.send(result.xml);
  } catch (err) {
    console.error('Lỗi xuất XML HTKK:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/finance/tax/obligations', async (req, res) => {
  try {
    const b = req.body || {};
    const taxType = String(b.taxType || 'VAT').toUpperCase();
    const year = parseInt(String(b.year || new Date().getFullYear()), 10);
    if (taxType === 'LPMB' && year >= 2026) {
      return res.status(400).json({ error: 'Theo NQ 198/2025/QH15, chấm dứt lệ phí môn bài từ 01/01/2026' });
    }
    const defaultSubItem = taxType === 'VAT' ? '1701' : taxType === 'CIT' ? '1052' : '1001';
    const defaultForm = taxType === 'VAT' ? '01/GTGT' : taxType === 'CIT' ? '03/TNDN' : '05/KK-TNCN';
    const id = b.id || `TAX-${Date.now()}`;
    const taxableAmount = Math.max(0, Math.round(Number(b.taxableAmount) || 0));
    const taxAmount = Math.max(0, Math.round(Number(b.taxAmount) || 0));
    const deductibleAmount = Math.max(0, Math.round(Number(b.deductibleAmount) || 0));
    const payableAmount = b.payableAmount !== undefined ? Math.max(0, Math.round(Number(b.payableAmount) || 0)) : Math.max(0, taxAmount - deductibleAmount);
    const paidAmount = Math.max(0, Math.round(Number(b.paidAmount) || 0));
    const status = paidAmount >= payableAmount && payableAmount > 0 ? 'paid' : String(b.status || 'pending');

    await dbRun(
      `INSERT INTO tax_obligations (
        id, tax_type, form_code, sub_item_code, period_type, period_key, year, month, quarter,
        due_date, taxable_amount, tax_amount, deductible_amount, payable_amount, paid_amount, status, note, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        tax_type = excluded.tax_type,
        form_code = excluded.form_code,
        sub_item_code = excluded.sub_item_code,
        period_key = excluded.period_key,
        due_date = excluded.due_date,
        taxable_amount = excluded.taxable_amount,
        tax_amount = excluded.tax_amount,
        deductible_amount = excluded.deductible_amount,
        payable_amount = excluded.payable_amount,
        paid_amount = excluded.paid_amount,
        status = excluded.status,
        note = excluded.note,
        updated_at = CURRENT_TIMESTAMP`,
      [
        id,
        taxType,
        String(b.formCode || defaultForm),
        String(b.subItemCode || defaultSubItem),
        String(b.periodType || 'quarter'),
        String(b.periodKey || `Q4/${year}`),
        year,
        b.month ? Number(b.month) : null,
        b.quarter ? Number(b.quarter) : null,
        String(b.dueDate || ''),
        taxableAmount,
        taxAmount,
        deductibleAmount,
        payableAmount,
        paidAmount,
        status,
        String(b.note || ''),
      ]
    );

    let journalEntryId = null;
    if (status === 'paid' && paidAmount > 0) {
      const paidDate = String(b.paidDate || new Date().toISOString().slice(0, 10));
      const paidPeriodKey = paidDate.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(paidPeriodKey)) {
        const fp = await dbGet(`SELECT status FROM fiscal_periods WHERE period_key = ?`, [paidPeriodKey]);
        if (fp?.status === 'locked') {
          return res.status(400).json({ error: `Kỳ kế toán ${paidPeriodKey} đã khóa sổ, không thể hạch toán nộp thuế vào kỳ này` });
        }
      }

      const entryNumber = `NSNN-${id}`;
      const existingJe = await dbGet(
        `SELECT id FROM accounting_journal_entries WHERE entry_number = ? LIMIT 1`,
        [entryNumber]
      );
      if (!existingJe) {
        const taxAcc = taxType === 'VAT' ? '3331' : taxType === 'CIT' ? '3334' : '3335';
        const cashAcc = b.paymentMethod === 'cash' ? '1111' : '1121';
        const accRows = await dbAll(`SELECT code, name FROM accounting_chart_of_accounts`);
        const accNameMap = new Map(accRows.map((a) => [a.code, a.name]));
        const getAccName = (c) => accNameMap.get(c) || `Tài khoản ${c}`;

        journalEntryId = `JE-NSNN-${Date.now()}`;
        const formLabel = String(b.formCode || defaultForm);
        const periodLbl = String(b.periodKey || `Q4/${year}`);
        const desc = `Nộp thuế NSNN ${formLabel} (Tiểu mục ${String(b.subItemCode || defaultSubItem)}) kỳ ${periodLbl}`;

        await dbRun(
          `INSERT INTO accounting_journal_entries (id, entry_number, entry_date, source_module, source_label, description, total_amount, created_by)
           VALUES (?, ?, ?, 'MANUAL', 'Nộp thuế NSNN', ?, ?, ?)`,
          [journalEntryId, entryNumber, paidDate, desc, paidAmount, String(b.userName || 'Kế toán thuế')]
        );
        await dbRun(
          `INSERT INTO accounting_journal_lines (id, entry_id, line_number, account_id, account_code, account_name, type, amount, description)
           VALUES (?, ?, 1, ?, ?, ?, 'DEBIT', ?, ?)`,
          [`JL-NSNN-${Date.now()}-1`, journalEntryId, taxAcc, taxAcc, getAccName(taxAcc), paidAmount, desc]
        );
        await dbRun(
          `INSERT INTO accounting_journal_lines (id, entry_id, line_number, account_id, account_code, account_name, type, amount, description)
           VALUES (?, ?, 2, ?, ?, ?, 'CREDIT', ?, ?)`,
          [`JL-NSNN-${Date.now()}-2`, journalEntryId, cashAcc, cashAcc, getAccName(cashAcc), paidAmount, desc]
        );

        await dbRun(
          `INSERT OR IGNORE INTO financial_vouchers (
            id, voucher_code, voucher_type, date, partner_type, partner_name,
            amount, reason, payment_method, debit_account, credit_account, reference_code, status, creator
          ) VALUES (?, ?, 'expense', ?, 'other', 'Kho bạc Nhà nước', ?, ?, ?, ?, ?, ?, 'completed', ?)`,
          [
            `FV-NSNN-${id}`,
            `PC-NSNN-${id.slice(-8)}`,
            paidDate,
            paidAmount,
            desc,
            b.paymentMethod === 'cash' ? 'Tiền mặt' : 'Chuyển khoản',
            taxAcc,
            cashAcc,
            entryNumber,
            String(b.userName || 'Kế toán thuế'),
          ]
        );
      } else {
        journalEntryId = existingJe.id;
      }
    }

    res.json({ success: true, id, formCode: String(b.formCode || defaultForm), journalEntryId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/finance/tax/obligations/:id', async (req, res) => {
  try {
    await dbRun(`DELETE FROM tax_obligations WHERE id = ?`, [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/finance/tax/pit-dependents', async (_req, res) => {
  try {
    const rows = await dbAll(`SELECT * FROM tax_pit_dependents ORDER BY employee_name ASC, created_at DESC`);
    res.json({ success: true, items: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/finance/tax/pit-dependents', async (req, res) => {
  try {
    const b = req.body || {};
    const employeeName = String(b.employeeName || '').trim();
    const dependentName = String(b.dependentName || '').trim();
    if (!employeeName || !dependentName) {
      return res.status(400).json({ error: 'Thiếu tên nhân viên hoặc tên người phụ thuộc' });
    }
    const id = b.id || `DEP-${Date.now()}`;
    await dbRun(
      `INSERT INTO tax_pit_dependents (
        id, employee_id, employee_name, dependent_name, relationship, id_number, tax_code,
        birth_date, deduction_from, deduction_to, is_active, note, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        employee_id = excluded.employee_id,
        employee_name = excluded.employee_name,
        dependent_name = excluded.dependent_name,
        relationship = excluded.relationship,
        id_number = excluded.id_number,
        tax_code = excluded.tax_code,
        birth_date = excluded.birth_date,
        deduction_from = excluded.deduction_from,
        deduction_to = excluded.deduction_to,
        is_active = excluded.is_active,
        note = excluded.note,
        updated_at = CURRENT_TIMESTAMP`,
      [
        id,
        b.employeeId || null,
        employeeName,
        dependentName,
        String(b.relationship || 'Con'),
        String(b.idNumber || ''),
        String(b.taxCode || ''),
        String(b.birthDate || ''),
        String(b.deductionFrom || '01/2026'),
        String(b.deductionTo || ''),
        b.isActive === false ? 0 : 1,
        String(b.note || ''),
      ]
    );
    res.json({ success: true, id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/finance/tax/pit-dependents/:id', async (req, res) => {
  try {
    await dbRun(`DELETE FROM tax_pit_dependents WHERE id = ?`, [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/finance/tax/summary', async (req, res) => {
  try {
    const year = parseInt(String(req.query.year || new Date().getFullYear()), 10);
    const rawMonth = req.query.month ? parseInt(String(req.query.month), 10) : 0;
    const month = rawMonth >= 1 && rawMonth <= 12 ? rawMonth : 0;
    const pitBasis = String(req.query.pitBasis || 'paid') === 'accrued' ? 'accrued' : 'paid';
    const quarter = month
      ? Math.ceil(month / 3)
      : parseInt(String(req.query.quarter || Math.ceil((new Date().getMonth() + 1) / 3)), 10);
    const qStartMonth = month || (quarter - 1) * 3 + 1;
    const qEndMonth = month || quarter * 3;
    const startIso = `${year}-${String(qStartMonth).padStart(2, '0')}-01`;
    const endDay = new Date(year, qEndMonth, 0).getDate();
    const endIso = `${year}-${String(qEndMonth).padStart(2, '0')}-${String(endDay).padStart(2, '0')}`;
    const periodLabel = month
      ? `Tháng ${String(month).padStart(2, '0')}/${year}`
      : `Quý ${quarter}/${year}`;

    const [allYearInvs, employees, dependents, openingRows, jeRows, jeLines, payrollRows] = await Promise.all([
      dbAll(
        `SELECT * FROM invoices WHERE status != 'cancelled' AND issue_date >= ? AND issue_date <= ?`,
        [`${year}-01-01`, `${year}-12-31`]
      ),
      dbAll(`SELECT id, code, fullName, departmentName, position, baseSalary, insuranceSalary, mealAllowance, phoneAllowance, isInsuranceEnrolled, dependents, status FROM Employee WHERE status = 'active' ORDER BY fullName ASC`),
      dbAll(`SELECT * FROM tax_pit_dependents WHERE is_active = 1`),
      dbAll(`SELECT account_code, opening_debit, opening_credit FROM accounting_opening_balances WHERE period LIKE ?`, [`${year}-%`]),
      dbAll(`SELECT id, entry_date FROM accounting_journal_entries WHERE entry_date >= ? AND entry_date <= ?`, [startIso, endIso]),
      dbAll(`SELECT entry_id, account_code, type, amount FROM accounting_journal_lines`),
      month
        ? pitBasis === 'paid'
          ? dbAll(
              `SELECT employeeId, luongCoBan, phuCap, thuong, luongLamThem, khauTruBH, thueTNCN, trangThai, ngayTra
               FROM Payroll
               WHERE (ngayTra IS NOT NULL AND strftime('%Y-%m', ngayTra) = ?)
                  OR (ngayTra IS NULL AND trangThai IN ('da-tra', 'da_chi_tra', 'Đã trả', 'Đã chi trả', 'Hoàn thành') AND nam = ? AND thang = ?)`,
              [`${year}-${String(month).padStart(2, '0')}`, year, month]
            )
          : dbAll(
              `SELECT employeeId, luongCoBan, phuCap, thuong, luongLamThem, khauTruBH, thueTNCN, trangThai, ngayTra
               FROM Payroll
               WHERE nam = ? AND thang = ?`,
              [year, month]
            )
        : Promise.resolve([]),
    ]);

    // Chỉ tiêu [22]: Thuế GTGT còn được khấu trừ kỳ trước chuyển sang (TK 133 đầu năm + lũy kế kỳ trước)
    let c22 = openingRows
      .filter((o) => String(o.account_code || '').startsWith('133'))
      .reduce((s, o) => s + (Number(o.opening_debit) || 0) - (Number(o.opening_credit) || 0), 0);
    for (const prevInv of allYearInvs) {
      if (prevInv.issue_date >= `${year}-01-01` && prevInv.issue_date < startIso) {
        if (prevInv.invoice_type === 'output') {
          c22 -= Number(prevInv.vat_amount) || 0;
        } else if (Number(prevInv.is_vat_deductible) === 1) {
          c22 += Number(prevInv.vat_amount) || 0;
        }
      }
    }
    c22 = Math.max(0, Math.round(c22));

    const invs = allYearInvs.filter((i) => i.issue_date >= startIso && i.issue_date <= endIso);

    // Tờ khai 01/GTGT (NĐ 181/2025/NĐ-CP)
    let c23 = 0;
    let c24 = 0;
    let c25 = 0;
    let c34 = 0;
    let c35 = 0;
    let nonDeductibleCitInvoices = 0;

    for (const inv of invs) {
      if (inv.invoice_type === 'input') {
        c23 += Number(inv.subtotal) || 0;
        c24 += Number(inv.vat_amount) || 0;
        if (Number(inv.is_vat_deductible) === 1) {
          c25 += Number(inv.vat_amount) || 0;
        }
        if (Number(inv.is_cit_deductible) === 0) {
          nonDeductibleCitInvoices += Number(inv.subtotal) || 0;
        }
      } else {
        c34 += Number(inv.subtotal) || 0;
        c35 += Number(inv.vat_amount) || 0;
      }
    }

    const c40 = Math.max(0, c35 - c22 - c25);
    const c43 = Math.max(0, c22 + c25 - c35);

    // Tờ khai 03/TNDN (Luật 67/2025/QH15 & NĐ 320/2025/NĐ-CP: 15% / 17% / 20%)
    const periodEntryIds = new Set(jeRows.map((e) => e.id));
    let glRevenue = 0;
    let glExpense = 0;
    for (const l of jeLines) {
      if (!periodEntryIds.has(l.entry_id)) continue;
      const ac = String(l.account_code || '');
      const amt = Number(l.amount) || 0;
      const d = l.type === 'DEBIT' ? amt : 0;
      const c = l.type === 'CREDIT' ? amt : 0;
      if (ac.startsWith('511') || ac.startsWith('515') || ac.startsWith('711')) {
        glRevenue += c - d;
      } else if (ac.startsWith('62') || ac.startsWith('63') || ac.startsWith('64') || ac.startsWith('811')) {
        glExpense += d - c;
      }
    }
    const effectiveRevenue = Math.max(0, Math.round(glRevenue || c34));
    const effectiveExpense = Math.max(0, Math.round(glExpense));
    const recommendedCitRate = effectiveRevenue <= 3_000_000_000 ? 15 : effectiveRevenue <= 50_000_000_000 ? 17 : 20;
    const taxableProfit = Math.max(0, effectiveRevenue - effectiveExpense + Math.round(nonDeductibleCitInvoices));
    const estimatedCit = Math.round((taxableProfit * recommendedCitRate) / 100);

    // Tính nhanh thuế TNCN dự kiến theo Luật 109/2025 & NQ 110/2025
    const depCountByEmp = new Map();
    for (const d of dependents) {
      const k = d.employee_id || String(d.employee_name || '').toLowerCase().trim();
      depCountByEmp.set(k, (depCountByEmp.get(k) || 0) + 1);
    }

const POSITION_LABEL_MAP = {
  'vtr-20260401-8730-eauc': 'Giám đốc',
  'vtr-20260401-1547-pvnx': 'Trợ lý giám đốc',
  'vtr-20260401-1964-sbmg': 'Trưởng phòng',
  'vtr-20260401-5965-bpwb': 'Thủ kho',
  'vtr-20260506-8426-tbrm': 'Phụ kho',
  'vtr-20260423-1936-rhsc': 'Media',
  'vtr-20260423-7487-kbld': 'Design',
  'vtr-20260423-8087-dhzp': 'Content',
  'vtr-20260423-9537-ppxf': 'SEO',
  'vtr-20260423-5271-tfgm': 'Quản đốc xưởng sản xuất',
  'vtr-20260506-4479-xema': 'Kế toán',
  'vtr-20260506-5443-ydsz': 'Kế toán nội bộ',
  'vtr-20260506-4026-xhba': 'Kế toán tổng hợp',
  'vtr-20260506-1576-bahy': 'Lắp ráp',
  'vtr-20260506-4259-uwpn': 'Giao hàng',
  'vtr-20260506-6329-ltts': 'Mua hàng',
  'vtr-20260506-0090-kkjp': 'Lái xe',
  'vtr-20260506-6657-nwnu': 'Tạp vụ',
  'vtr-20260506-0437-ktqb': 'Cộng tác viên',
  'vtr-20260508-5167-ugnx': 'Bán hàng',
  'vtr-20260603-9393-rvwb': 'Giao hàng',
  'vtr-20260603-2034-jjbl': 'Trưởng bộ phận',
};

function resolvePositionLabel(pos) {
  const key = String(pos || '').trim();
  if (!key) return '-';
  return POSITION_LABEL_MAP[key] || key;
}

    const payrollByEmp = new Map();
    for (const p of payrollRows || []) {
      if (p.employeeId) payrollByEmp.set(String(p.employeeId), p);
    }
    const targetMonth = month || (new Date().getMonth() + 1);
    const hasMonthPayroll = payrollByEmp.size > 0;

    // Nếu chọn tháng (hoặc mặc định không có dữ liệu bảng lương tháng đó), KHÔNG fallback sang lương HĐ để tránh sai lệch kỳ
    const pitPreview = hasMonthPayroll
      ? employees
          .filter((emp) => payrollByEmp.has(String(emp.id)))
          .map((emp) => {
            const regDepCnt =
              depCountByEmp.get(emp.id) ||
              depCountByEmp.get(String(emp.fullName || '').toLowerCase().trim()) ||
              0;
            const depCnt = regDepCnt > 0 ? regDepCnt : Math.max(0, Number(emp.dependents) || 0);
            const pr = payrollByEmp.get(String(emp.id));
            const isPaidRow = Boolean(
              pr?.ngayTra ||
                ['da-tra', 'da_chi_tra', 'Đã trả', 'Đã chi trả', 'Hoàn thành'].includes(String(pr?.trangThai || ''))
            );
            const totalIncome =
              (Number(pr.luongCoBan) || 0) +
              (Number(pr.phuCap) || 0) +
              (Number(pr.thuong) || 0) +
              (Number(pr.luongLamThem) || 0);
            // Phụ cấp miễn thuế theo TT 111/2013: ăn trưa tối đa 730.000đ + phụ cấp ĐT theo định mức
            const mealExempt = Math.min(730_000, Math.max(0, Number(emp.mealAllowance) || 0));
            const phoneExempt = Math.max(0, Number(emp.phoneAllowance) || 0);
            const taxExemptAllowance = Math.min(Math.max(0, Number(pr.phuCap) || 0), mealExempt + phoneExempt);
            const grossIncome = Math.max(0, totalIncome - taxExemptAllowance);
            const ins = Math.max(0, Math.round(Number(pr.khauTruBH) || 0));
            const calc = calculatePit2026(grossIncome, ins, depCnt);
            return {
              employeeId: emp.id,
              employeeCode: emp.code || '',
              employeeName: emp.fullName || '',
              fullName: emp.fullName || '',
              departmentName: emp.departmentName || '-',
              position: resolvePositionLabel(emp.position),
              dependentsCount: depCnt,
              incomeSource: 'payroll',
              isPaid: isPaidRow,
              payrollStatus: pr.trangThai || '',
              payrollPeriod: `T${String(targetMonth).padStart(2, '0')}/${year}`,
              totalIncome: Math.round(totalIncome),
              taxExemptAllowance: Math.round(taxExemptAllowance),
              ...calc,
            };
          })
      : [];

    res.json({
      success: true,
      year,
      quarter,
      month: month || null,
      periodLabel,
      vat01Gtgt: {
        subItemCode: '1701',
        c22,
        c23: Math.round(c23),
        c24: Math.round(c24),
        c25: Math.round(c25),
        c34: Math.round(c34),
        c35: Math.round(c35),
        c40: Math.round(c40),
        c43: Math.round(c43),
      },
      citSummary: {
        subItemCode: '1052',
        revenue: effectiveRevenue,
        expense: effectiveExpense,
        nonDeductibleAmount: Math.round(nonDeductibleCitInvoices),
        taxableProfit,
        recommendedCitRate,
        estimatedCit,
      },
      pitSummary: {
        subItemCode: '1001',
        personalDeduction: 15_500_000,
        dependentDeduction: 6_200_000,
        totalMonthlyPit: pitPreview.reduce((s, p) => s + p.pitTax, 0),
        hasPayrollData: hasMonthPayroll,
        pitBasis,
        incomeSource: hasMonthPayroll ? 'payroll' : 'none',
        payrollMonthLabel: hasMonthPayroll
          ? pitBasis === 'paid'
            ? `Đã chi lương T${String(targetMonth).padStart(2, '0')}/${year}`
            : `Bảng lương T${String(targetMonth).padStart(2, '0')}/${year}`
          : month
            ? pitBasis === 'paid'
              ? `Chưa chi trả lương T${String(month).padStart(2, '0')}/${year}`
              : `Chưa có bảng lương T${String(month).padStart(2, '0')}/${year}`
            : 'Chưa chọn tháng bảng lương',
        employees: pitPreview,
      },
      businessLicenseFee: {
        abolishedFrom: '2026-01-01',
        legalRef: 'Nghị quyết 198/2025/QH15 (Khoản 7 Điều 10)',
        required: year < 2026,
      },
      htkkInvoices: {
        input: invs
          .filter((i) => i.invoice_type === 'input')
          .map((i) => ({
            invoiceSeries: i.invoice_series || '',
            invoiceNumber: i.invoice_number || '',
            issueDate: i.issue_date || '',
            partnerName: i.partner_name || '',
            partnerTaxCode: i.partner_tax_code || '',
            subtotal: Math.round(Number(i.subtotal) || 0),
            vatRate: Number(i.vat_rate) || 0,
            vatAmount: Math.round(Number(i.vat_amount) || 0),
            totalAmount: Math.round(Number(i.total_amount) || 0),
            paymentMethod: i.payment_method || 'transfer',
            isVatDeductible: Number(i.is_vat_deductible) === 1,
            note: i.deductible_note || '',
          })),
        output: invs
          .filter((i) => i.invoice_type === 'output')
          .map((i) => ({
            invoiceSeries: i.invoice_series || '',
            invoiceNumber: i.invoice_number || '',
            issueDate: i.issue_date || '',
            partnerName: i.partner_name || '',
            partnerTaxCode: i.partner_tax_code || '',
            subtotal: Math.round(Number(i.subtotal) || 0),
            vatRate: Number(i.vat_rate) || 0,
            vatAmount: Math.round(Number(i.vat_amount) || 0),
            totalAmount: Math.round(Number(i.total_amount) || 0),
            note: i.note || '',
          })),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// QUYẾT TOÁN THUẾ CẢ NĂM (03/TNDN + KIỂM TRA 80% NĐ 91/2022 + 05/QTT-TNCN + ĐỐI SOÁT CHÉO)
// ============================================================

function calculateAnnualPit2026(annualGrossIncome, annualInsurance, dependentsCount) {
  const personalDed = 15_500_000 * 12; // 186.000.000 đ/năm (NQ 110/2025)
  const dependentDed = Math.max(0, Number(dependentsCount) || 0) * 6_200_000 * 12; // 74.400.000 đ/NPT/năm
  const taxable = Math.max(0, annualGrossIncome - annualInsurance - personalDed - dependentDed);
  // Biểu thuế lũy tiến 5 bậc năm 2026 (Luật TNCN 109/2025/QH15 — quy đổi năm = bậc tháng * 12)
  const brackets = [
    { limit: 120_000_000, rate: 0.05 },
    { limit: 360_000_000, rate: 0.1 },
    { limit: 720_000_000, rate: 0.2 },
    { limit: 1_200_000_000, rate: 0.3 },
    { limit: Infinity, rate: 0.35 },
  ];
  let tax = 0;
  let prev = 0;
  for (const b of brackets) {
    if (taxable <= prev) break;
    const slice = Math.min(taxable, b.limit) - prev;
    tax += slice * b.rate;
    prev = b.limit;
  }
  return {
    personalDeduction: personalDed,
    dependentDeduction: dependentDed,
    taxableIncome: Math.round(taxable),
    annualPitTax: Math.round(tax),
  };
}

router.get('/api/finance/tax/annual-settlement', async (req, res) => {
  try {
    const year = Math.max(2020, Math.min(2100, parseInt(String(req.query.year || new Date().getFullYear()), 10) || new Date().getFullYear()));
    const yearStart = `${year}-01-01`;
    const yearEnd = `${year}-12-31`;

    const [jeRows, jeLines, yearInvs, citObligations, employees, dependents, payrollRows, monthlyPayrolls] = await Promise.all([
      dbAll(`SELECT id, entry_date FROM accounting_journal_entries WHERE entry_date >= ? AND entry_date <= ?`, [yearStart, yearEnd]),
      dbAll(`SELECT entry_id, account_code, type, amount FROM accounting_journal_lines`),
      dbAll(`SELECT * FROM invoices WHERE status != 'cancelled' AND issue_date >= ? AND issue_date <= ?`, [yearStart, yearEnd]),
      dbAll(`SELECT id, period_key, payable_amount, paid_amount, status FROM tax_obligations WHERE year = ? AND tax_type = 'CIT'`, [year]),
      dbAll(`SELECT id, code, fullName, departmentName, position, mealAllowance, phoneAllowance, dependents, status FROM Employee ORDER BY fullName ASC`),
      dbAll(`SELECT * FROM tax_pit_dependents WHERE is_active = 1`),
      dbAll(
        `SELECT employeeId, thang, luongCoBan, phuCap, thuong, luongLamThem, khauTruBH, thueTNCN, trangThai
         FROM Payroll WHERE nam = ?`,
        [year]
      ).catch(() => []),
      dbAll(
        `SELECT employee_id, month, work_salary, total_allowance, ot_salary, bonus_amount, insurance_deduction, tax_deduction, net_salary, status
         FROM monthly_payrolls WHERE year = ?`,
        [year]
      ).catch(() => []),
    ]);

    // 1. Quyết toán TNDN cả năm (03/TNDN — NĐ 320/2025 + Quy tắc tạm nộp >= 80% NĐ 91/2022)
    const yearEntryIds = new Set(jeRows.map((e) => e.id));
    let glRevenue511 = 0;
    let glRevenueTotal = 0;
    let glDeductions521 = 0;
    let glExpenseTotal = 0;
    for (const l of jeLines) {
      if (!yearEntryIds.has(l.entry_id)) continue;
      const ac = String(l.account_code || '');
      const amt = Number(l.amount) || 0;
      const dr = l.type === 'DEBIT' ? amt : 0;
      const cr = l.type === 'CREDIT' ? amt : 0;
      if (ac.startsWith('511')) {
        glRevenue511 += cr - dr;
        glRevenueTotal += cr - dr;
      } else if (ac.startsWith('515') || ac.startsWith('711')) {
        glRevenueTotal += cr - dr;
      } else if (ac.startsWith('521')) {
        glDeductions521 += dr - cr;
      } else if (ac.startsWith('632') || ac.startsWith('635') || ac.startsWith('641') || ac.startsWith('642') || ac.startsWith('811')) {
        glExpenseTotal += dr - cr;
      }
    }
    const netRevenue = Math.max(0, Math.round(glRevenueTotal - glDeductions521));
    const totalExpense = Math.max(0, Math.round(glExpenseTotal));
    const nonDeductibleAmount = Math.round(
      yearInvs
        .filter((i) => i.invoice_type === 'input' && Number(i.is_cit_deductible) === 0)
        .reduce((s, i) => s + (Number(i.subtotal) || 0), 0)
    );
    const taxableProfit = Math.max(0, netRevenue - Math.max(0, totalExpense - nonDeductibleAmount));
    const citRate = netRevenue <= 3_000_000_000 ? 15 : netRevenue <= 50_000_000_000 ? 17 : 20;
    const annualCitPayable = Math.round((taxableProfit * citRate) / 100);
    const provisionalCitPaid = Math.round(citObligations.reduce((s, o) => s + (Number(o.paid_amount) || 0), 0));
    const threshold80Pct = Math.round(annualCitPayable * 0.8);
    const shortfall80Pct = Math.max(0, threshold80Pct - provisionalCitPaid);
    const remainingCitPayable = Math.max(0, annualCitPayable - provisionalCitPaid);

    // 2. Quyết toán TNCN cả năm (05/QTT-TNCN — Luật TNCN 109/2025 & NQ 110/2025)
    const depCountByEmp = new Map();
    for (const d of dependents) {
      const k1 = d.employee_id ? String(d.employee_id) : '';
      const k2 = String(d.employee_name || '').toLowerCase().trim();
      if (k1) depCountByEmp.set(k1, (depCountByEmp.get(k1) || 0) + 1);
      if (k2) depCountByEmp.set(k2, (depCountByEmp.get(k2) || 0) + 1);
    }

    const empAgg = new Map();
    const usePrismaPayroll = (payrollRows || []).length > 0;
    if (usePrismaPayroll) {
      for (const p of payrollRows) {
        const eid = String(p.employeeId || '');
        if (!eid) continue;
        const cur = empAgg.get(eid) || { months: new Set(), totalIncome: 0, allowance: 0, insurance: 0, pitWithheld: 0 };
        if (p.thang) cur.months.add(Number(p.thang));
        cur.totalIncome += (Number(p.luongCoBan) || 0) + (Number(p.phuCap) || 0) + (Number(p.thuong) || 0) + (Number(p.luongLamThem) || 0);
        cur.allowance += Number(p.phuCap) || 0;
        cur.insurance += Number(p.khauTruBH) || 0;
        cur.pitWithheld += Number(p.thueTNCN) || 0;
        empAgg.set(eid, cur);
      }
    } else {
      for (const p of monthlyPayrolls || []) {
        const eid = String(p.employee_id || '');
        if (!eid) continue;
        const cur = empAgg.get(eid) || { months: new Set(), totalIncome: 0, allowance: 0, insurance: 0, pitWithheld: 0 };
        if (p.month) cur.months.add(Number(p.month));
        cur.totalIncome += (Number(p.work_salary) || 0) + (Number(p.total_allowance) || 0) + (Number(p.ot_salary) || 0) + (Number(p.bonus_amount) || 0);
        cur.allowance += Number(p.total_allowance) || 0;
        cur.insurance += Number(p.insurance_deduction) || 0;
        cur.pitWithheld += Number(p.tax_deduction) || 0;
        empAgg.set(eid, cur);
      }
    }

    const pitAnnualEmployees = employees
      .filter((emp) => empAgg.has(String(emp.id)))
      .map((emp) => {
        const agg = empAgg.get(String(emp.id));
        const monthsCount = Math.max(1, agg.months.size);
        const regDep = depCountByEmp.get(String(emp.id)) || depCountByEmp.get(String(emp.fullName || '').toLowerCase().trim()) || 0;
        const depCnt = regDep > 0 ? regDep : Math.max(0, Number(emp.dependents) || 0);
        const mealExempt = Math.min(730_000, Math.max(0, Number(emp.mealAllowance) || 0)) * monthsCount;
        const phoneExempt = Math.max(0, Number(emp.phoneAllowance) || 0) * monthsCount;
        const taxExempt = Math.min(Math.max(0, agg.allowance), mealExempt + phoneExempt);
        const grossAnnual = Math.max(0, Math.round(agg.totalIncome - taxExempt));
        const insAnnual = Math.max(0, Math.round(agg.insurance));
        const calc = calculateAnnualPit2026(grossAnnual, insAnnual, depCnt);
        const withheld = Math.max(0, Math.round(agg.pitWithheld));
        const diff = calc.annualPitTax - withheld;
        return {
          employeeId: emp.id,
          employeeCode: emp.code || '',
          fullName: emp.fullName || '',
          departmentName: emp.departmentName || '-',
          monthsCount,
          dependentsCount: depCnt,
          totalIncome: Math.round(agg.totalIncome),
          taxExemptAllowance: Math.round(taxExempt),
          grossAnnualIncome: grossAnnual,
          annualInsurance: insAnnual,
          ...calc,
          pitWithheld: withheld,
          pitPayableMore: Math.max(0, diff),
          pitRefund: Math.max(0, -diff),
        };
      });

    // 3. Đối soát chéo Hóa đơn GTGT <-> Sổ cái & NĐ 181/2025
    const outputInvs = yearInvs.filter((i) => i.invoice_type === 'output');
    const inputInvs = yearInvs.filter((i) => i.invoice_type === 'input');
    const outputInvoicesSubtotal = Math.round(outputInvs.reduce((s, i) => s + (Number(i.subtotal) || 0), 0));
    const unpostedInvoicesCount = yearInvs.filter((i) => !i.journal_entry_id).length;
    const cashOver5mInputs = inputInvs.filter((i) => Number(i.total_amount) >= 5_000_000 && i.payment_method === 'cash');
    const cashOver5mInputTotal = Math.round(cashOver5mInputs.reduce((s, i) => s + (Number(i.total_amount) || 0), 0));

    res.json({
      success: true,
      year,
      dueDate: `${year + 1}-03-31`,
      citAnnual: {
        subItemCode: '1052',
        netRevenue,
        totalExpense,
        nonDeductibleAmount,
        taxableProfit,
        citRate,
        annualCitPayable,
        provisionalCitPaid,
        threshold80Pct,
        isCompliant80Pct: provisionalCitPaid >= threshold80Pct,
        shortfall80Pct,
        remainingCitPayable,
      },
      pitAnnual: {
        subItemCode: '1001',
        personalDeductionAnnual: 186_000_000,
        dependentDeductionAnnual: 74_400_000,
        employeesCount: pitAnnualEmployees.length,
        totalAnnualIncome: pitAnnualEmployees.reduce((s, e) => s + e.totalIncome, 0),
        totalAnnualPitTax: pitAnnualEmployees.reduce((s, e) => s + e.annualPitTax, 0),
        totalPitWithheld: pitAnnualEmployees.reduce((s, e) => s + e.pitWithheld, 0),
        totalPitPayableMore: pitAnnualEmployees.reduce((s, e) => s + e.pitPayableMore, 0),
        totalPitRefund: pitAnnualEmployees.reduce((s, e) => s + e.pitRefund, 0),
        employees: pitAnnualEmployees,
      },
      crossCheck: {
        totalInvoicesCount: yearInvs.length,
        outputInvoicesCount: outputInvs.length,
        inputInvoicesCount: inputInvs.length,
        glRevenue511: Math.round(glRevenue511),
        outputInvoicesSubtotal,
        unbilledRevenueGap: Math.round(glRevenue511 - outputInvoicesSubtotal),
        unpostedInvoicesCount,
        cashOver5mInputCount: cashOver5mInputs.length,
        cashOver5mInputTotal,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// CẤU HÌNH EMAIL TỰ ĐỘNG CÀO HÓA ĐƠN (IMAP)
// ============================================================

const emailDbAdapter = {
  $queryRawUnsafe: (sql, ...params) => dbAll(sql, params),
  $executeRawUnsafe: (sql, ...params) => dbRun(sql, params),
};

function mapEmailConfigRow(r) {
  return {
    id: r.id,
    label: r.label,
    providerType: r.provider_type || 'GMAIL',
    imapHost: r.imap_host,
    imapPort: Number(r.imap_port) || 993,
    useTls: Number(r.use_tls) !== 0,
    rejectUnauthorized: Number(r.reject_unauthorized) !== 0,
    emailAddress: r.email_address,
    username: r.username || r.email_address,
    hasPassword: Boolean(r.encrypted_password),
    mailboxFolder: r.mailbox_folder || 'INBOX',
    syncIntervalMinutes: Number(r.sync_interval_minutes) || 15,
    lookbackDays: Number(r.lookback_days) || 7,
    autoSyncEnabled: Number(r.auto_sync_enabled) !== 0,
    markAsSeen: Number(r.mark_as_seen) === 1,
    lastSyncedAt: r.last_synced_at || null,
    lastSyncStatus: r.last_sync_status || 'IDLE',
    lastSyncMessage: r.last_sync_message || '',
    totalImportedCount: Number(r.total_imported_count) || 0,
    isActive: Number(r.is_active) !== 0,
  };
}

router.get('/api/system/invoice-email-configs', async (_req, res) => {
  try {
    const rows = await dbAll(`SELECT * FROM invoice_email_configs ORDER BY created_at DESC`);
    res.json({ success: true, items: rows.map(mapEmailConfigRow) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/system/invoice-email-configs', async (req, res) => {
  try {
    const b = req.body || {};
    const emailAddress = String(b.emailAddress || '').trim();
    const imapHost = String(b.imapHost || '').trim();
    const password = String(b.password || '');
    if (!emailAddress || !imapHost || !password) {
      return res.status(400).json({ error: 'Vui lòng nhập Email, máy chủ IMAP và Mật khẩu ứng dụng' });
    }
    const id = `IEC-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const encrypted = encryptEmailPassword(password);
    await dbRun(
      `INSERT INTO invoice_email_configs (
        id, label, provider_type, imap_host, imap_port, use_tls, reject_unauthorized,
        email_address, username, encrypted_password, mailbox_folder,
        sync_interval_minutes, lookback_days, auto_sync_enabled, mark_as_seen, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        String(b.label || emailAddress).trim(),
        String(b.providerType || 'GMAIL'),
        imapHost,
        Number(b.imapPort) || 993,
        b.useTls === false ? 0 : 1,
        b.rejectUnauthorized === false ? 0 : 1,
        emailAddress,
        String(b.username || emailAddress).trim(),
        encrypted,
        String(b.mailboxFolder || 'INBOX').trim() || 'INBOX',
        Number(b.syncIntervalMinutes) || 15,
        Number(b.lookbackDays) || 7,
        b.autoSyncEnabled === false ? 0 : 1,
        b.markAsSeen ? 1 : 0,
        b.isActive === false ? 0 : 1,
      ]
    );
    const created = await dbGet(`SELECT * FROM invoice_email_configs WHERE id = ?`, [id]);
    res.json({ success: true, item: mapEmailConfigRow(created) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/api/system/invoice-email-configs/:id', async (req, res) => {
  try {
    const existing = await dbGet(`SELECT * FROM invoice_email_configs WHERE id = ?`, [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Không tìm thấy cấu hình hộp thư' });

    const b = req.body || {};
    const encrypted = b.password
      ? encryptEmailPassword(String(b.password))
      : existing.encrypted_password;

    await dbRun(
      `UPDATE invoice_email_configs SET
        label = ?, provider_type = ?, imap_host = ?, imap_port = ?,
        use_tls = ?, reject_unauthorized = ?, email_address = ?, username = ?,
        encrypted_password = ?, mailbox_folder = ?, sync_interval_minutes = ?,
        lookback_days = ?, auto_sync_enabled = ?, mark_as_seen = ?, is_active = ?,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [
        String(b.label || existing.label).trim(),
        String(b.providerType || existing.provider_type),
        String(b.imapHost || existing.imap_host).trim(),
        Number(b.imapPort) || existing.imap_port,
        b.useTls === undefined ? existing.use_tls : b.useTls ? 1 : 0,
        b.rejectUnauthorized === undefined ? existing.reject_unauthorized : b.rejectUnauthorized ? 1 : 0,
        String(b.emailAddress || existing.email_address).trim(),
        String(b.username || existing.username || existing.email_address).trim(),
        encrypted,
        String(b.mailboxFolder || existing.mailbox_folder || 'INBOX').trim(),
        Number(b.syncIntervalMinutes) || existing.sync_interval_minutes,
        Number(b.lookbackDays) || existing.lookback_days,
        b.autoSyncEnabled === undefined ? existing.auto_sync_enabled : b.autoSyncEnabled ? 1 : 0,
        b.markAsSeen === undefined ? existing.mark_as_seen : b.markAsSeen ? 1 : 0,
        b.isActive === undefined ? existing.is_active : b.isActive ? 1 : 0,
        req.params.id,
      ]
    );
    const updated = await dbGet(`SELECT * FROM invoice_email_configs WHERE id = ?`, [req.params.id]);
    res.json({ success: true, item: mapEmailConfigRow(updated) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/system/invoice-email-configs/:id', async (req, res) => {
  try {
    await dbRun(`DELETE FROM invoice_email_configs WHERE id = ?`, [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/system/invoice-email-configs/test', async (req, res) => {
  try {
    const b = req.body || {};
    let password = String(b.password || '');
    if (!password && b.configId) {
      const existing = await dbGet(`SELECT encrypted_password FROM invoice_email_configs WHERE id = ?`, [b.configId]);
      if (existing?.encrypted_password) password = decryptEmailPassword(existing.encrypted_password);
    }
    if (!b.imapHost || !b.emailAddress || !password) {
      return res.status(400).json({ ok: false, message: 'Vui lòng nhập đầy đủ Máy chủ IMAP, Email và Mật khẩu' });
    }
    const result = await testImapConnection({
      imapHost: b.imapHost,
      imapPort: b.imapPort,
      useTls: b.useTls,
      rejectUnauthorized: b.rejectUnauthorized,
      emailAddress: b.emailAddress,
      username: b.username,
      password,
      mailboxFolder: b.mailboxFolder,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

router.post('/api/system/invoice-email-configs/sync-all', async (_req, res) => {
  try {
    const active = await dbAll(`SELECT id FROM invoice_email_configs WHERE is_active = 1`);
    let totalImported = 0;
    const results = [];
    for (const row of active) {
      const r = await syncInvoiceEmailConfig(emailDbAdapter, row.id);
      totalImported += r.importedCount || 0;
      results.push({ id: row.id, ...r });
    }
    res.json({ success: true, totalImported, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/system/invoice-email-configs/:id/sync', async (req, res) => {
  try {
    const result = await syncInvoiceEmailConfig(emailDbAdapter, req.params.id);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ============================================================
// HỆ THỐNG BÁO CÁO TÀI CHÍNH CHUẨN TT 99/2025/TT-BTC (B01, B02, B03, CĐPS)
// ============================================================


export default router;
