/**
 * Seajong ERP — Bộ hằng số định danh CSDL chuẩn (Single Source of Truth)
 * Dùng chung cho toàn bộ backend để chấm dứt tình trạng lẫn lộn tiếng Việt / tiếng Anh / đoán chuỗi.
 */

export const DEBT_TYPE = Object.freeze({
  RECEIVABLE: 'RECEIVABLE',
  PAYABLE: 'PAYABLE',
});

export const DEBT_TX_TYPE = Object.freeze({
  OPENING: 'opening',
  SALE: 'sale',
  PURCHASE: 'purchase',
  PAYMENT: 'payment',
  ADVANCE: 'advance',
  RETURN_DEDUCTION: 'return_deduction',
  ADJUSTMENT: 'adjustment',
  RECONCILIATION: 'reconciliation',
});

export const PAYMENT_METHOD_CODE = Object.freeze({
  CASH: 'CASH',
  BANK_TRANSFER: 'BANK_TRANSFER',
  OFFSET: 'OFFSET',
  CREDIT_CARD: 'CREDIT_CARD',
});

export const ORDER_STATUS = Object.freeze({
  DRAFT: 'draft',
  PENDING_APPROVAL: 'pending_approval',
  APPROVED: 'approved',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
});

export const APPROVAL_ENTITY_TYPE = Object.freeze({
  PURCHASE_ORDER: 'purchase_order',
  PURCHASE_REQUEST: 'PURCHASE_REQUEST',
  PRODUCTION_REQUEST: 'PRODUCTION_REQUEST',
  PAYROLL: 'payroll',
  PAYABLE_PAYMENT: 'payable_payment',
  ADVANCE_SUPPLIER: 'advance_supplier',
  ADVANCE_PAYMENT: 'advance_payment',
  TAX_PAYMENT: 'tax_payment',
  DEFECT_MATERIAL_EXPORT: 'DEFECT_MATERIAL_EXPORT',
  DEFECT_PRODUCT_EXPORT: 'DEFECT_PRODUCT_EXPORT',
});

/** Chuẩn hóa loại công nợ (hỗ trợ tương thích ngược dữ liệu cũ) */
export function normalizeDebtType(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'payable' || s === 'phai-tra') return DEBT_TYPE.PAYABLE;
  return DEBT_TYPE.RECEIVABLE;
}

/** Chuẩn hóa mã phương thức thanh toán từ dữ liệu đầu vào */
export function normalizePaymentMethodCode(raw, accountCode = '') {
  const acc = String(accountCode || '').trim();
  if (acc.startsWith('111')) return PAYMENT_METHOD_CODE.CASH;
  if (acc.startsWith('112')) return PAYMENT_METHOD_CODE.BANK_TRANSFER;
  if (acc === '3411') return PAYMENT_METHOD_CODE.CREDIT_CARD;
  if (acc && !acc.startsWith('111') && !acc.startsWith('112')) return PAYMENT_METHOD_CODE.OFFSET;

  const s = String(raw || '').trim().toLowerCase();
  if (s === 'cash' || s.includes('tiền mặt')) return PAYMENT_METHOD_CODE.CASH;
  if (s === 'offset' || /đối trừ|bù trừ|điều chỉnh|cấn trừ/.test(s)) return PAYMENT_METHOD_CODE.OFFSET;
  if (s === 'credit_card' || s.includes('thẻ tín dụng')) return PAYMENT_METHOD_CODE.CREDIT_CARD;
  return PAYMENT_METHOD_CODE.BANK_TRANSFER;
}
