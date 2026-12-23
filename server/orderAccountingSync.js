import { PrismaClient } from '@prisma/client';
import { syncPrismaFinanceToAccountingTables } from '../services/prismaFinanceSyncService.js';

/**
 * Service đồng bộ đơn hàng bán hàng vào Bộ máy Kế toán & Quản lý Công nợ Seajong
 * Chuẩn mực Thông tư 200/2014/TT-BTC:
 * 1. Quản lý công nợ (Debt): Tự động ghi nhận công nợ phải thu (RECEIVABLE)
 * 2. Sổ nhật ký chung (JournalEntry):
 *    - Ghi nhận doanh thu & công nợ: Nợ TK 131 / Có TK 511, Có TK 3331
 *    - Ghi nhận thanh toán (nếu có): Nợ TK 1121 (hoặc 1111) / Có TK 131
 * 3. Đồng bộ tức thời sang hệ thống bảng SQLite chi tiết qua prismaFinanceSyncService
 */

export async function syncOrderToAccountingAndDebt(orderIdentifier, db = null, prismaInstance = null, syncSqlite = true) {
  const createdPrisma = !prismaInstance;
  const prisma = prismaInstance || new PrismaClient();

  try {
    const order = await prisma.saleOrder.findFirst({
      where: {
        OR: [
          { id: orderIdentifier },
          { code: orderIdentifier }
        ]
      },
      include: {
        customer: true,
        saleOrderItems: true
      }
    });

    if (!order) {
      console.warn(`[SyncOrderAccounting] Không tìm thấy đơn hàng: ${orderIdentifier}`);
      return { success: false, message: 'Order not found' };
    }

    const orderCode = order.code || order.id;
    const statusLower = String(order.trangThai || '').trim().toLowerCase();
    if (statusLower === 'cancelled' || statusLower === 'hủy' || statusLower === 'huỷ') {
      await prisma.debt.deleteMany({
        where: {
          type: { in: ['phai-thu', 'RECEIVABLE'] },
          referenceId: { in: [orderCode, order.id] },
          paidAmount: { lte: 0 },
        },
      }).catch(() => null);
      return { success: true, cancelledCleaned: true, orderCode };
    }
    const tongTien = Math.round(Number(order.tongTien) || 0);
    const daThanhToan = Math.round(Number(order.daThanhToan) || 0);
    const rawDiscountPct = Math.min(100, Math.max(0, Number(order.discount) || 0));
    const rawVat = Math.max(0, Number(order.vat) || 0);

    // 1. Tính tổng tiền hàng gộp (trước CK dòng) & tổng sau CK dòng từ saleOrderItems
    const itemsList = Array.isArray(order.saleOrderItems) ? order.saleOrderItems : [];
    const grossFromItems = Math.round(
      itemsList.reduce((s, it) => s + (Number(it.soLuong) || 0) * (Number(it.donGia) || 0), 0)
    );
    const subtotalFromItems = Math.round(
      itemsList.reduce(
        (s, it) => s + (Number(it.thanhTien) > 0 ? Number(it.thanhTien) : (Number(it.soLuong) || 0) * (Number(it.donGia) || 0)),
        0
      )
    );
    const lineDiscountAmt = Math.max(0, grossFromItems - subtotalFromItems);

    // 2. Chiết khấu tổng (%) trên tạm tính
    const orderDiscountAmt =
      subtotalFromItems > 0 && rawDiscountPct > 0
        ? Math.round((subtotalFromItems * rawDiscountPct) / 100)
        : 0;
    const afterDiscount = subtotalFromItems > 0 ? Math.max(0, subtotalFromItems - orderDiscountAmt) : 0;

    // 3. Chi phí khác (phụ phí ghi trong ghiChu: "Chi phí khác: 100.000 ₫")
    let otherFee = 0;
    const otherFeeMatch = String(order.ghiChu || '').match(/Chi\s*phí\s*khác\s*:\s*([\d.,]+)/i);
    if (otherFeeMatch) {
      otherFee = Math.max(0, Math.round(Number(otherFeeMatch[1].replace(/[^\d]/g, '')) || 0));
    }

    // 4. Thuế GTGT: order.vat <= 100 là thuế suất % (VD: 8 = 8%), > 100 là số tiền trực tiếp
    let vatRatePct = 0;
    let vatAmount = 0;
    if (rawVat > 0 && rawVat <= 100) {
      vatRatePct = rawVat;
      if (afterDiscount > 0) {
        vatAmount = Math.round((afterDiscount * vatRatePct) / 100);
      } else {
        const taxableBase = Math.max(0, tongTien - otherFee);
        vatAmount = Math.round(taxableBase - taxableBase / (1 + vatRatePct / 100));
      }
    } else if (rawVat > 100) {
      vatAmount = Math.round(rawVat);
    }

    // 5. Tổng chiết khấu thương mại (CK dòng + CK tổng) & Doanh thu gộp (TK 511) đảm bảo Nợ === Có tuyệt đối
    const totalDiscountAmt = lineDiscountAmt + orderDiscountAmt;
    // Kiểm tra tổng cân đối: Nợ 131 (tongTien) + Nợ 5211 (totalDiscountAmt) === Có 511 (grossRevenue) + Có 3331 (vatAmount) + Có 711 (otherFee)
    const grossRevenue = Math.max(0, tongTien + totalDiscountAmt - vatAmount - otherFee);
    const totalEntryDebit = tongTien + totalDiscountAmt;

    const partnerName = order.customer?.name
      ? `${order.customer.name}${order.customer.dienThoai ? ' – ' + order.customer.dienThoai : ''}`
      : (order.nguoiDatHang || order.nguoiNhan || `Khách hàng đơn ${orderCode}`);

    const debtStatus = daThanhToan >= tongTien
      ? 'PAID'
      : (daThanhToan > 0 ? 'PARTIAL' : 'UNPAID');

    const dueDate = order.ngayGiao
      ? new Date(order.ngayGiao)
      : new Date(new Date(order.ngayDat || new Date()).getTime() + 30 * 86400000);

    // ──────────────────────────────────────────────────────────────────────────
    // 1. CẬP NHẬT HOẶC TẠO MỚI CÔNG NỢ (DEBT)
    // ──────────────────────────────────────────────────────────────────────────
    const existingDebt = await prisma.debt.findFirst({
      where: {
        OR: [
          { referenceId: orderCode },
          { referenceId: order.id }
        ]
      }
    });

    if (existingDebt) {
      await prisma.debt.update({
        where: { id: existingDebt.id },
        data: {
          partnerName,
          customerId: order.customerId || existingDebt.customerId,
          amount: tongTien,
          paidAmount: daThanhToan,
          status: debtStatus,
          dueDate,
          description: `Công nợ đơn hàng ${orderCode} - ${partnerName}`,
          updatedAt: new Date(),
        }
      });
    } else {
      await prisma.debt.create({
        data: {
          type: 'RECEIVABLE',
          partnerName,
          customerId: order.customerId || null,
          amount: tongTien,
          paidAmount: daThanhToan,
          status: debtStatus,
          dueDate,
          referenceId: orderCode,
          description: `Công nợ đơn hàng ${orderCode} - ${partnerName}`,
        }
      });
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 2. CẬP NHẬT HOẶC TẠO MỚI SỔ NHẬT KÝ CHUNG (JOURNAL ENTRY)
    // ──────────────────────────────────────────────────────────────────────────
    // Lấy ID các tài khoản kế toán chuẩn Thông tư 99/2025/TT-BTC
    const accounts = await prisma.accountingAccount.findMany({
      where: {
        code: { in: ['131', '511', '5211', '521', '3331', '711', '1121', '1111'] }
      }
    });
    const accMap = new Map();
    accounts.forEach((a) => accMap.set(a.code, a));

    const acc131 = accMap.get('131');
    const acc511 = accMap.get('511');
    const acc5211 = accMap.get('5211') || accMap.get('521');
    const acc3331 = accMap.get('3331');
    const acc711 = accMap.get('711');
    const acc1121 = accMap.get('1121') || accMap.get('1111');

    if (acc131 && acc511 && tongTien > 0) {
      // 2A. Bút toán ghi nhận Doanh thu, Chiết khấu thương mại, Thuế GTGT & Chi phí khác:
      // Nợ TK 131: tongTien
      // Nợ TK 5211: totalDiscountAmt (CK dòng + CK tổng, nếu có)
      // Có TK 511: grossRevenue (Doanh thu bán hàng gộp trước chiết khấu)
      // Có TK 3331: vatAmount (Thuế GTGT đầu ra theo thuế suất %, nếu có)
      // Có TK 711: otherFee (Chi phí khác / phụ phí thu thêm, nếu có)
      const useDiscountLine = totalDiscountAmt > 0 && Boolean(acc5211);
      const useOtherFeeLine = otherFee > 0 && Boolean(acc711);
      const finalGross511 =
        (useDiscountLine ? tongTien + totalDiscountAmt : tongTien) -
        (vatAmount > 0 && acc3331 ? vatAmount : 0) -
        (useOtherFeeLine ? otherFee : 0);
      const finalEntryTotal = useDiscountLine ? totalEntryDebit : tongTien;

      const buildSalesLines = (entryId) => {
        const linesData = [
          {
            journalEntryId: entryId,
            accountId: acc131.id,
            type: 'DEBIT',
            amount: tongTien,
            description: `Phải thu khách hàng đơn ${orderCode} - ${partnerName}`,
          },
        ];
        if (useDiscountLine) {
          const ckParts = [];
          if (lineDiscountAmt > 0) ckParts.push(`CK dòng ${lineDiscountAmt.toLocaleString('vi-VN')} đ`);
          if (orderDiscountAmt > 0) ckParts.push(`CK tổng ${rawDiscountPct}% (${orderDiscountAmt.toLocaleString('vi-VN')} đ)`);
          linesData.push({
            journalEntryId: entryId,
            accountId: acc5211.id,
            type: 'DEBIT',
            amount: totalDiscountAmt,
            description: `Chiết khấu thương mại đơn ${orderCode}${ckParts.length ? ` (${ckParts.join(' + ')})` : ''}`,
          });
        }
        linesData.push({
          journalEntryId: entryId,
          accountId: acc511.id,
          type: 'CREDIT',
          amount: Math.max(0, finalGross511),
          description: `Doanh thu bán hàng đơn ${orderCode}`,
        });
        if (vatAmount > 0 && acc3331) {
          linesData.push({
            journalEntryId: entryId,
            accountId: acc3331.id,
            type: 'CREDIT',
            amount: vatAmount,
            description: `Thuế GTGT phải nộp${vatRatePct > 0 ? ` (${vatRatePct}%)` : ''} đơn ${orderCode}`,
          });
        }
        if (useOtherFeeLine) {
          linesData.push({
            journalEntryId: entryId,
            accountId: acc711.id,
            type: 'CREDIT',
            amount: otherFee,
            description: `Chi phí khác / phụ phí thu thêm đơn ${orderCode}`,
          });
        }
        return linesData;
      };

      const existingSalesEntry = await prisma.journalEntry.findFirst({
        where: {
          sourceModule: 'SALES',
          referenceCode: orderCode,
          description: { contains: 'Doanh thu bán hàng' }
        },
        include: { lines: true }
      });

      if (existingSalesEntry) {
        await prisma.journalLine.deleteMany({
          where: { journalEntryId: existingSalesEntry.id }
        });

        await prisma.journalEntry.update({
          where: { id: existingSalesEntry.id },
          data: {
            entryDate: order.ngayDat ? new Date(order.ngayDat) : new Date(),
            totalAmount: finalEntryTotal,
            description: `Doanh thu bán hàng đơn ${orderCode} - ${partnerName}`,
          }
        });

        await prisma.journalLine.createMany({ data: buildSalesLines(existingSalesEntry.id) });
      } else {
        const newEntry = await prisma.journalEntry.create({
          data: {
            entryDate: order.ngayDat ? new Date(order.ngayDat) : new Date(),
            referenceCode: orderCode,
            sourceModule: 'SALES',
            totalAmount: finalEntryTotal,
            description: `Doanh thu bán hàng đơn ${orderCode} - ${partnerName}`,
          }
        });

        await prisma.journalLine.createMany({ data: buildSalesLines(newEntry.id) });
      }

      // 2B. Nếu đơn hàng có thanh toán/đặt cọc (daThanhToan > 0):
      // Ghi nhận bút toán thu tiền:
      // Nợ TK 1121 (Tiền gửi ngân hàng) / Có TK 131 (Phải thu khách hàng)
      const payRefCode = `PT-${orderCode}`;
      const existingPaymentEntry = await prisma.journalEntry.findFirst({
        where: {
          sourceModule: 'SALES',
          referenceCode: payRefCode
        }
      });

      if (daThanhToan > 0 && acc1121) {
        if (existingPaymentEntry) {
          await prisma.journalLine.deleteMany({
            where: { journalEntryId: existingPaymentEntry.id }
          });
          await prisma.journalEntry.update({
            where: { id: existingPaymentEntry.id },
            data: {
              totalAmount: daThanhToan,
              description: `Thu tiền khách hàng đơn ${orderCode} - ${partnerName}`,
            }
          });
          await prisma.journalLine.createMany({
            data: [
              {
                journalEntryId: existingPaymentEntry.id,
                accountId: acc1121.id,
                type: 'DEBIT',
                amount: daThanhToan,
                description: `Tiền về tài khoản thu từ đơn ${orderCode}`,
              },
              {
                journalEntryId: existingPaymentEntry.id,
                accountId: acc131.id,
                type: 'CREDIT',
                amount: daThanhToan,
                description: `Giảm trừ công nợ đơn ${orderCode}`,
              }
            ]
          });
        } else {
          const newPayEntry = await prisma.journalEntry.create({
            data: {
              entryDate: new Date(),
              referenceCode: payRefCode,
              sourceModule: 'SALES',
              totalAmount: daThanhToan,
              description: `Thu tiền khách hàng đơn ${orderCode} - ${partnerName}`,
            }
          });
          await prisma.journalLine.createMany({
            data: [
              {
                journalEntryId: newPayEntry.id,
                accountId: acc1121.id,
                type: 'DEBIT',
                amount: daThanhToan,
                description: `Tiền về tài khoản thu từ đơn ${orderCode}`,
              },
              {
                journalEntryId: newPayEntry.id,
                accountId: acc131.id,
                type: 'CREDIT',
                amount: daThanhToan,
                description: `Giảm trừ công nợ đơn ${orderCode}`,
              }
            ]
          });
        }
      } else if (daThanhToan === 0 && existingPaymentEntry) {
        // Nếu trước đó có ghi nhận trả tiền nhưng giờ sửa thành 0: Xoá bút toán thu tiền
        await prisma.journalLine.deleteMany({
          where: { journalEntryId: existingPaymentEntry.id }
        });
        await prisma.journalEntry.delete({
          where: { id: existingPaymentEntry.id }
        });
      }
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 3. ĐỒNG BỘ SANG BẢNG SQLITE PHỤC VỤ VIEW TÀI CHÍNH KẾ TOÁN (QUẢN LÝ CÔNG NỢ & SỔ NHẬT KÝ)
    // ──────────────────────────────────────────────────────────────────────────
    if (syncSqlite) {
      let targetDb = db;
      if (!targetDb) {
        const mod = await import('./financeAccountingRouter.js');
        targetDb = mod.db;
      }
      if (targetDb) {
        try {
          await syncPrismaFinanceToAccountingTables(targetDb);
        } catch (syncErr) {
          console.warn('[SyncOrderAccounting] Cảnh báo đồng bộ sang SQLite:', syncErr.message);
        }
      }
    }

    return {
      success: true,
      orderCode,
      tongTien,
      daThanhToan,
      status: debtStatus
    };
  } catch (err) {
    console.error(`[SyncOrderAccounting] Lỗi đồng bộ đơn hàng ${orderIdentifier}:`, err);
    return { success: false, error: err.message };
  } finally {
    if (createdPrisma) {
      await prisma.$disconnect().catch(() => {});
    }
  }
}

/**
 * Đồng bộ toàn bộ các đơn hàng hiện có trong database vào bộ máy Kế toán & Công nợ
 */
export async function syncAllExistingOrdersToAccounting(db = null, prismaInstance = null) {
  const createdPrisma = !prismaInstance;
  const prisma = prismaInstance || new PrismaClient();
  try {
    const allOrders = await prisma.saleOrder.findMany({
      orderBy: { createdAt: 'asc' }
    });

    console.log(`[SyncAllOrders] Bắt đầu đồng bộ ${allOrders.length} đơn hàng vào Kế toán & Công nợ...`);
    let successCount = 0;
    for (const o of allOrders) {
      const res = await syncOrderToAccountingAndDebt(o.id, null, prisma, false);
      if (res.success) successCount++;
    }

    let targetDb = db;
    if (!targetDb) {
      const mod = await import('./financeAccountingRouter.js');
      targetDb = mod.db;
    }
    if (targetDb) {
      try {
        await syncPrismaFinanceToAccountingTables(targetDb);
        console.log('✓ Đã đồng bộ toàn bộ bảng Kế toán - Tài chính SQLite thành công!');
      } catch (e) {
        console.warn('Cảnh báo đồng bộ SQLite:', e.message);
      }
    }

    return { total: allOrders.length, synced: successCount };
  } finally {
    if (createdPrisma) {
      await prisma.$disconnect().catch(() => {});
    }
  }
}

