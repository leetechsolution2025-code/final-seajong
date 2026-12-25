/**
 * server/utils/entityResolver.js
 * Chuẩn hóa truy xuất đối tác & loại nghiệp vụ theo Mã định danh (ID-First).
 * Quy tắc AGENTS.md: luôn ưu tiên ID (customerId/supplierId/carrierId/partnerId) -> mã định danh (code).
 * Chỉ fallback sang tên chính xác (exact match) cho dữ liệu lịch sử chưa gắn ID.
 */

import { DEBT_TYPE, DEBT_TX_TYPE } from '../constants/dbEnums.js';

/**
 * Tra cứu ID nhà cung cấp hoặc đơn vị vận chuyển theo thứ tự ưu tiên:
 * 1) partnerId / supplierId / carrierId truyền thẳng
 * 2) Mã định danh (code: NCC-..., DVVC-...)
 * 3) Tên chính xác (fallback dữ liệu lịch sử)
 */
export async function resolvePayablePartnerId(dbGet, { isCarrier = false, partnerId = null, partnerCode = null, partnerName = '' } = {}) {
  const table = isCarrier ? 'Carrier' : 'Supplier';

  if (partnerId) {
    const byId = await dbGet(`SELECT id, name FROM "${table}" WHERE id = ?`, [String(partnerId).trim()]).catch(() => null);
    if (byId?.id) return byId.id;
  }

  if (partnerCode) {
    const byCode = await dbGet(`SELECT id, name FROM "${table}" WHERE code = ?`, [String(partnerCode).trim()]).catch(() => null);
    if (byCode?.id) return byCode.id;
  }

  const cleanName = String(partnerName || '').trim();
  if (cleanName) {
    const exact = await dbGet(`SELECT id FROM "${table}" WHERE TRIM(name) = ?`, [cleanName]).catch(() => null);
    if (exact?.id) return exact.id;
    const ci = await dbGet(`SELECT id FROM "${table}" WHERE name = ? COLLATE NOCASE`, [cleanName]).catch(() => null);
    if (ci?.id) return ci.id;
  }

  return null;
}

/**
 * Tra cứu ID khách hàng theo thứ tự ưu tiên: ID -> code -> tên chính xác.
 */
export async function resolveCustomerId(dbGet, { customerId = null, customerCode = null, customerName = '' } = {}) {
  if (customerId) {
    const byId = await dbGet(`SELECT id FROM "Customer" WHERE id = ?`, [String(customerId).trim()]).catch(() => null);
    if (byId?.id) return byId.id;
  }

  if (customerCode) {
    const byCode = await dbGet(`SELECT id FROM "Customer" WHERE code = ?`, [String(customerCode).trim()]).catch(() => null);
    if (byCode?.id) return byCode.id;
  }

  const cleanName = String(customerName || '').trim();
  if (cleanName) {
    const exact = await dbGet(`SELECT id FROM "Customer" WHERE TRIM(name) = ?`, [cleanName]).catch(() => null);
    if (exact?.id) return exact.id;
    const ci = await dbGet(`SELECT id FROM "Customer" WHERE name = ? COLLATE NOCASE`, [cleanName]).catch(() => null);
    if (ci?.id) return ci.id;
  }

  return null;
}

/**
 * Xác định loại giao dịch công nợ ưu tiên cột cấu trúc `txType` (ID-First),
 * chỉ suy luận từ mã tham chiếu/diễn giải khi bản ghi cũ chưa có `txType`.
 */
export function resolveDebtTxType(debtRow = {}) {
  if (debtRow.txType && Object.values(DEBT_TX_TYPE).includes(debtRow.txType)) {
    return debtRow.txType;
  }
  const ref = String(debtRow.referenceId || '').toUpperCase();
  if (ref.startsWith('DS-') || Number(debtRow.isNonCash) === 1) return DEBT_TX_TYPE.ADJUSTMENT;
  if (ref.endsWith('-VC') || debtRow.carrierId) return DEBT_TX_TYPE.SHIPPING;
  if (ref.startsWith('PO-') || debtRow.supplierId) return DEBT_TX_TYPE.PURCHASE_ORDER;
  if (ref.startsWith('DBH-') || ref.startsWith('DH-') || debtRow.customerId) return DEBT_TX_TYPE.SALE_ORDER;
  return DEBT_TX_TYPE.MANUAL;
}

export function isReceivableDebt(debtRow = {}) {
  const t = String(debtRow.type || '').toUpperCase();
  return t === DEBT_TYPE.RECEIVABLE || t === 'PHAI-THU';
}

export function isPayableDebt(debtRow = {}) {
  const t = String(debtRow.type || '').toUpperCase();
  return t === DEBT_TYPE.PAYABLE || t === 'PHAI-TRA';
}
