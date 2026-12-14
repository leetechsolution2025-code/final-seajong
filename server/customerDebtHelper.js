/**
 * Helper tính công nợ cũ của khách hàng tại một mốc thời gian (cut-off point-in-time)
 * Phục vụ chuẩn nghiệp vụ kế toán TK 131 khi lập/in lại Đơn bán hàng / Hóa đơn.
 */

export function getVnDateStr(dateInput) {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  // Chuyển sang múi giờ Việt Nam (+07:00)
  const vnTime = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  const y = vnTime.getUTCFullYear();
  const m = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  const day = String(vnTime.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Xác định mốc thời gian cut-off chính xác của một đơn hàng hoặc chuỗi ngày.
 * - Nếu đơn đã lưu và ngayDat cùng ngày VN với createdAt: dùng createdAt (chính xác từng ms, phân biệt được nhiều đơn trong cùng 1 ngày).
 * - Nếu ngayDat khác ngày với createdAt (đơn nhập lùi/tới ngày): dùng cuối ngày ngayDat (23:59:59.999+07:00) với cờ isEndOfDay = true.
 * - Nếu chỉ có chuỗi beforeDate YYYY-MM-DD (đơn chưa lưu): nếu là hôm nay -> now; nếu ngày khác -> cuối ngày đó.
 */
export function resolveCutoff(beforeDate, orderRecord) {
  if (orderRecord) {
    const hasNgayDat = Boolean(orderRecord.ngayDat);
    const hasCreatedAt = Boolean(orderRecord.createdAt);
    if (hasNgayDat && hasCreatedAt) {
      const ngayDatVn = getVnDateStr(orderRecord.ngayDat);
      const createdVn = getVnDateStr(orderRecord.createdAt);
      if (ngayDatVn && createdVn && ngayDatVn === createdVn) {
        return { date: new Date(orderRecord.createdAt), isEndOfDay: false };
      }
      if (ngayDatVn) {
        return { date: new Date(`${ngayDatVn}T23:59:59.999+07:00`), isEndOfDay: true };
      }
    }
    const fallback = orderRecord.createdAt || orderRecord.ngayDat;
    if (fallback) {
      return { date: new Date(fallback), isEndOfDay: false };
    }
  }

  if (beforeDate) {
    const raw = String(beforeDate).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const todayVn = getVnDateStr(new Date());
      if (raw === todayVn) {
        return { date: new Date(), isEndOfDay: false };
      }
      return { date: new Date(`${raw}T23:59:59.999+07:00`), isEndOfDay: true };
    }
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return { date: parsed, isEndOfDay: false };
    }
  }

  return null;
}

function isAfterOrAtCutoff(targetDate, cutoff) {
  if (!cutoff || !targetDate) return false;
  const t = new Date(targetDate).getTime();
  if (Number.isNaN(t)) return false;
  const c = cutoff.date.getTime();
  return cutoff.isEndOfDay ? t > c : t >= c;
}

function parsePaymentLogs(description) {
  const desc = String(description || '');
  if (!desc.includes('[PAYMENT_LOGS]:')) return [];
  try {
    const rawJson = desc.split('[PAYMENT_LOGS]:')[1].trim();
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Tính số dư công nợ cũ của khách hàng tính đến trước mốc thời gian T.
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {string} customerId
 * @param {{ excludeCodes?: string[], beforeDate?: string | Date | null, orderRecord?: { ngayDat?: Date | string | null, createdAt?: Date | string | null } | null }} [options]
 * @returns {Promise<number>}
 */
export async function calculateCustomerPreviousDebt(prisma, customerId, options = {}) {
  if (!customerId) return 0;

  const excludeSet = new Set(
    (options.excludeCodes || [])
      .map((v) => String(v || '').trim())
      .filter((v) => v && !v.includes('Tự động'))
  );

  const cutoff = resolveCutoff(options.beforeDate, options.orderRecord);

  const customerDebts = await prisma.debt.findMany({
    where: {
      customerId,
      type: { in: ['RECEIVABLE', 'phai-thu'] },
    },
    select: {
      id: true,
      amount: true,
      paidAmount: true,
      referenceId: true,
      description: true,
      createdAt: true,
    },
  });

  if (!cutoff) {
    const total = customerDebts
      .filter((d) => !excludeSet.has(String(d.referenceId || '').trim()))
      .reduce((sum, d) => sum + ((Number(d.amount) || 0) - (Number(d.paidAmount) || 0)), 0);
    return Math.round(total || 0);
  }

  const [saleOrders, verifiedPayments] = await Promise.all([
    prisma.saleOrder.findMany({
      where: { customerId },
      select: { id: true, code: true, ngayDat: true, createdAt: true },
    }),
    prisma.paymentNotification.findMany({
      where: {
        customerId,
        status: { in: ['verified', 'approved'] },
      },
      select: {
        id: true,
        amount: true,
        saleOrderId: true,
        verifiedAt: true,
        createdAt: true,
      },
    }),
  ]);

  const orderByCode = new Map();
  for (const so of saleOrders) {
    if (so.code) orderByCode.set(String(so.code).trim(), so);
  }

  const paymentsByOrderId = new Map();
  for (const pn of verifiedPayments) {
    if (!pn.saleOrderId) continue;
    const list = paymentsByOrderId.get(pn.saleOrderId) || [];
    list.push(pn);
    paymentsByOrderId.set(pn.saleOrderId, list);
  }

  let total = 0;

  for (const d of customerDebts) {
    const refId = String(d.referenceId || '').trim();
    if (excludeSet.has(refId)) continue;

    const linkedOrder = refId ? orderByCode.get(refId) : null;
    const debtEffectiveCutoff = linkedOrder ? resolveCutoff(null, linkedOrder) : null;
    const debtEffectiveDate = debtEffectiveCutoff ? debtEffectiveCutoff.date : d.createdAt;

    if (isAfterOrAtCutoff(debtEffectiveDate, cutoff)) {
      continue;
    }

    const amt = Number(d.amount) || 0;
    const rawPaid = Number(d.paidAmount) || 0;

    // Phiếu thu / chứng từ đối soát độc lập (không có giá trị phát sinh nợ mới)
    if (amt === 0 || refId.startsWith('PT-') || refId.startsWith('DS-')) {
      total -= rawPaid;
      continue;
    }

    // Dòng phát sinh nợ (đơn hàng hoặc dư nợ đầu kỳ): loại trừ các khoản thanh toán phát sinh sau mốc T
    let paidAfterCutoff = 0;
    const logs = parsePaymentLogs(d.description);
    if (logs.length > 0) {
      for (const lg of logs) {
        const lgAmt = Number(lg?.amount) || 0;
        if (lgAmt > 0 && lg?.date && isAfterOrAtCutoff(lg.date, cutoff)) {
          paidAfterCutoff += lgAmt;
        }
      }
    } else if (linkedOrder && paymentsByOrderId.has(linkedOrder.id)) {
      const orderPayments = paymentsByOrderId.get(linkedOrder.id) || [];
      for (const pn of orderPayments) {
        const pnAmt = Number(pn.amount) || 0;
        const payTime = pn.verifiedAt || pn.createdAt;
        if (pnAmt > 0 && payTime && isAfterOrAtCutoff(payTime, cutoff)) {
          paidAfterCutoff += pnAmt;
        }
      }
    }

    const paidBeforeCutoff = Math.max(0, rawPaid - paidAfterCutoff);
    total += amt - paidBeforeCutoff;
  }

  return Math.round(total || 0);
}
