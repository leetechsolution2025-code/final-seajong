import React, { useState, useEffect, useMemo, useRef } from 'react';
import { fmtPlain as formatCurrency } from '@/utils/formatters';
import { createPortal } from 'react-dom';
import {
  FileEarmarkCheck,
  Printer,
  X,
  Calendar2Week,
  PlusLg,
  DashLg,
  Wallet2,
  ListTask,
  ClockHistory,
  Folder2Open,
  ChevronDown,
  ChevronRight,
  FileText,
  Building,
  PersonCheck,
} from 'react-bootstrap-icons';
import { Pagination, getStoredPageSize } from '../../../components/common/Pagination';
import { ReceiptVoucherPrintModal, type ReceiptVoucherData } from './ReceiptVoucherPrintModal';
import { PaymentVoucherPrintModal } from './PaymentVoucherPrintModal';
import { PrintPreview } from '../../../components/common/PrintPreview';
import { useCompanyInfo } from '../../../hooks/useCompanyInfo';
import { Input } from '../../../components/common/Input';
import { DebtSubEntryDetailOffcanvas } from './DebtSubEntryDetailOffcanvas';

// ─── CHUẨN HÓA THỜI GIAN SANG ISO CHUẨN ────────────────────────────────
export function parseToIsoDateTime(dateStr?: string, timeStr?: string): string {
  if (!dateStr) return new Date().toISOString();

  let d = String(dateStr).trim();
  let t = timeStr ? String(timeStr).trim() : '';

  // Case: ISO có T
  if (d.includes('T')) {
    const parts = d.split('T');
    d = parts[0];
    if (!t && parts[1]) t = parts[1];
  } else if (d.includes(' ')) {
    const parts = d.split(/\s+/);
    if (parts.length >= 2) {
      if (parts[0].includes(':')) {
        t = parts[0];
        d = parts[1];
      } else {
        d = parts[0];
        t = parts[1];
      }
    }
  }

  // Phân tích ngày tháng năm
  let yyyy = '';
  let mm = '';
  let dd = '';

  const sep = d.includes('/') ? '/' : d.includes('-') ? '-' : '';
  if (sep) {
    const parts = d.split(sep);
    if (parts.length === 3) {
      if (parts[0].length === 4) {
        // YYYY/MM/DD
        yyyy = parts[0];
        mm = parts[1].padStart(2, '0');
        dd = parts[2].padStart(2, '0');
      } else {
        // DD/MM/YYYY
        dd = parts[0].padStart(2, '0');
        mm = parts[1].padStart(2, '0');
        yyyy = parts[2];
      }
    }
  }

  if (!yyyy || !mm || !dd) {
    const now = new Date();
    yyyy = String(now.getFullYear());
    mm = String(now.getMonth() + 1).padStart(2, '0');
    dd = String(now.getDate()).padStart(2, '0');
  }

  // Phân tích giờ phút giây
  let hh = '08';
  let min = '30';
  let ss = '00';

  if (t) {
    const tClean = t.replace(/[^\d:]/g, '');
    const tParts = tClean.split(':');
    if (tParts[0]) hh = tParts[0].padStart(2, '0');
    if (tParts[1]) min = tParts[1].padStart(2, '0');
    if (tParts[2]) ss = tParts[2].padStart(2, '0');
  }

  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}`;
}

// ─── LOẠI BỎ CÁC NỘI DUNG TRONG NGOẶC (..) ─────────────────────────────
export function stripParentheses(text?: string): string {
  if (!text) return '';
  return text.replace(/\s*\([^)]*\)/g, '').trim();
}

// ─── CHUẨN HÓA TÊN ĐỐI TÁC HIỂN THỊ ĐẦY ĐỦ ──────────────────────────────
export function formatFullPartnerName(rawName?: string): string {
  if (!rawName) return 'Đối tác';
  let name = String(rawName).trim();
  // Chuẩn hóa dấu gạch nối: "Anh Ngọc-Gia Lâm" -> "Anh Ngọc - Gia Lâm"
  name = name.replace(/\s*[-–—]\s*/g, ' - ');
  return name;
}

// ─── TRÍCH XUẤT HỌ TÊN NGƯỜI ĐẠI DIỆN ĐẦY ĐỦ ─────────────────────────────
export function extractRepresentativeName(rawName?: string, explicitRepresentative?: string): string {
  if (explicitRepresentative && String(explicitRepresentative).trim()) {
    let rep = String(explicitRepresentative).trim();
    // Bỏ hậu tố địa danh sau gạch nối hoặc dấu phẩy: "Anh Ngọc - Gia Lâm" -> "Anh Ngọc"
    rep = rep.replace(/\s*[-–—,]\s*.*$/, '').trim();
    if (rep && rep.length >= 2) return rep;
  }
  if (!rawName) return 'Đại diện đối tác';
  let clean = String(rawName).trim();
  if (clean.includes('-') || clean.includes('–') || clean.includes('—')) {
    const parts = clean.split(/[-–—]/);
    if (parts[0] && parts[0].trim().length >= 2) {
      return parts[0].trim();
    }
  }
  if (clean.includes(',')) {
    const parts = clean.split(',');
    if (parts[0] && parts[0].trim().length >= 2) {
      return parts[0].trim();
    }
  }
  return clean;
}

// ─── LÀM SẠCH VÀ CHUẨN HÓA GHI CHÚ GIAO DỊCH CHUẨN VĂN BẢN ĐỐI CHIẾU ──────
export function cleanTransactionNote(
  text?: string,
  customerName?: string,
  customerPhone?: string,
  txType?: string
): string {
  if (!text) {
    if (txType?.includes('Bán hàng') || txType?.includes('Mua hàng')) return 'Giao dịch phát sinh đơn hàng';
    if (txType?.includes('thu') || txType?.includes('receipt')) return 'Khách hàng chuyển khoản thanh toán tiền hàng';
    if (txType?.includes('chi') || txType?.includes('payment')) return 'Thanh toán tiền hàng cho đối tác';
    if (txType?.includes('Giảm trừ')) return 'Giảm trừ công nợ do trả lại hàng / hàng lỗi';
    return 'Giao dịch phát sinh công nợ';
  }

  let cleaned = String(text);

  // 1. Trích xuất thông tin từ [RECON_META]:{...} để diễn giải thành tiếng Việt đầy đủ (không hiện JSON/mã kỹ thuật)
  let reconSummary = '';
  const reconMetaMatch = cleaned.match(/\[RECON_META\]:?\s*(\{[\s\S]*?\})(?=\s*(?:\[|$))/i);
  if (reconMetaMatch && reconMetaMatch[1]) {
    try {
      const meta = JSON.parse(reconMetaMatch[1]);
      const fmtVnd = (n: number) => `${Math.round(Math.abs(Number(n) || 0)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} đ`;
      const refVoucher = String(meta.refVoucherCode || '').trim();
      const isOrderTarget =
        meta.targetKind === 'order' ||
        /^(DBH-|DH-|PO-|HD-|BL-|SO-)/i.test(refVoucher);
      const orig = Number(meta.originalAmount);
      const recon = Number(meta.reconciledAmount);
      const delta = Number(meta.deltaAmount);
      if (Number.isFinite(orig) && Number.isFinite(recon)) {
        const diff = Number.isFinite(delta) ? delta : recon - orig;
        const dirText = diff > 0
          ? (isOrderTarget ? 'điều chỉnh tăng' : 'tăng số đã thanh toán')
          : diff < 0
            ? (isOrderTarget ? 'điều chỉnh giảm' : 'giảm số đã thanh toán')
            : 'không thay đổi';
        const diffPart = diff !== 0 ? `, ${dirText} ${fmtVnd(diff)}` : '';
        reconSummary = `Giá trị gốc: ${fmtVnd(orig)} → Thực tế: ${fmtVnd(recon)}${diffPart}`;
      }
    } catch {
      // Bỏ qua nếu JSON lỗi định dạng
    }
  }

  // Loại bỏ triệt để mọi thẻ log kỹ thuật và metadata JSON ngầm
  cleaned = cleaned.replace(/\[RECON_META\][\s\S]*$/i, '');
  cleaned = cleaned.replace(/\[RECONCILIATION_LOGS\][\s\S]*$/i, '');
  cleaned = cleaned.replace(/\[RECONCILIATION_LOGS\]:?\s*\[[\s\S]*?\]/gi, '');
  cleaned = cleaned.replace(/\[RECONCILIATION_HISTORY\][\s\S]*$/i, '');
  cleaned = cleaned.replace(/\[PAYMENT_LOGS\][\s\S]*$/i, '');
  cleaned = cleaned.replace(/\[AUDIT_LOGS\][\s\S]*$/i, '');
  cleaned = cleaned.replace(/\[LOGS?\]:?\s*\[[\s\S]*?\]/gi, '');
  cleaned = cleaned.replace(/\[\s*\{[\s\S]*?"id":\s*"DC-[\s\S]*?\}\s*\]/gi, '');
  cleaned = cleaned.replace(/\{\s*"[\s\S]*?"\s*:\s*[\s\S]*?\}\s*/g, '');
  cleaned = cleaned.trim();

  if (reconSummary) {
    cleaned = cleaned ? `${cleaned} (${reconSummary})` : `Đối soát công nợ (${reconSummary})`;
  }

  // 2. Chuẩn hóa câu chữ hệ thống sang văn phong kế toán chuẩn
  // Bán hàng (Phải thu - TK 131)
  cleaned = cleaned.replace(/Khách hàng thanh toán\s+Công nợ tự động phát sinh từ đơn hàng\s+/gi, 'Khách hàng thanh toán đơn hàng ');
  cleaned = cleaned.replace(/Khách hàng thanh toán\s+Công nợ tự động phát sinh từ đơn bán hàng\s+/gi, 'Khách hàng thanh toán đơn hàng ');
  cleaned = cleaned.replace(/Thanh toán\s+Công nợ tự động phát sinh từ đơn hàng\s+/gi, 'Thanh toán tiền hàng cho đơn hàng ');
  cleaned = cleaned.replace(/Công nợ tự động phát sinh từ đơn hàng\s+/gi, 'Xuất bán hàng theo đơn hàng ');
  cleaned = cleaned.replace(/Công nợ tự động phát sinh từ đơn bán hàng\s+/gi, 'Xuất bán hàng theo đơn hàng ');
  cleaned = cleaned.replace(/Phát sinh công nợ từ đơn hàng\s+/gi, 'Xuất bán hàng theo đơn hàng ');
  cleaned = cleaned.replace(/Công nợ phát sinh từ đơn hàng\s+/gi, 'Xuất bán hàng theo đơn hàng ');
  cleaned = cleaned.replace(/Công nợ đơn hàng\s+/gi, 'Xuất bán hàng theo đơn hàng ');

  // Mua hàng (Phải trả - TK 331)
  cleaned = cleaned.replace(/Công nợ từ đơn mua hàng\s+/gi, 'Nhập mua hàng theo đơn mua hàng ');
  cleaned = cleaned.replace(/Công nợ tự động phát sinh từ đơn mua hàng\s+/gi, 'Nhập mua hàng theo đơn mua hàng ');
  cleaned = cleaned.replace(/Công nợ phát sinh từ đơn mua hàng\s+/gi, 'Nhập mua hàng theo đơn mua hàng ');
  cleaned = cleaned.replace(/Đơn mua hàng Dư nợ đầu kỳ/gi, 'Dư nợ đầu kỳ');
  cleaned = cleaned.replace(/^nợ cũ chuyển sang$/gi, 'Dư nợ đầu kỳ kết chuyển');

  // 3. Xóa tên đối tác nếu xuất hiện ở đầu câu hoặc bị lặp lại sau gạch nối
  if (customerName) {
    const rawClean = customerName.replace(/\s*[-–—]\s*/g, '[-–—\\s]*');
    const firstPart = customerName.split(/[-–—]/)[0].trim();
    if (firstPart && firstPart.length >= 2) {
      cleaned = cleaned.replace(new RegExp(`^${firstPart}\\s*[-–—:]*\\s*`, 'gi'), '');
      cleaned = cleaned.replace(new RegExp(`\\s*[-–—:]\\s*${firstPart}\\b`, 'gi'), '');
    }
  }

  // 4. Xóa số điện thoại khách hàng nếu xuất hiện
  if (customerPhone) {
    const escapedPhone = customerPhone.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned.replace(new RegExp(`\\s*[-–—:]\\s*${escapedPhone}`, 'gi'), '');
  }

  // 5. Chuẩn hóa các từ viết tắt giao dịch ngân hàng / kế toán
  // Phân biệt "CK" = Chiết khấu (trong giảm trừ / chiết khấu sản phẩm, đơn hàng) với "CK" = Chuyển khoản
  cleaned = cleaned.replace(/\bck\s+(sản phẩm|đơn|hàng|thương mại|thanh toán)/gi, 'Chiết khấu $1');
  cleaned = cleaned.replace(/\bck\s*([-+]?\d+\s*%)/gi, 'Chiết khấu $1');
  if (!txType?.includes('Giảm trừ')) {
    cleaned = cleaned.replace(/\bck\b/gi, 'chuyển khoản');
  }
  cleaned = cleaned.replace(/(\d+)\s*tr\b/gi, '$1 triệu đồng');
  cleaned = cleaned.replace(/(\d+)\s*k\b/gi, '$1.000 đồng');
  cleaned = cleaned.replace(/\bnhân tiền\b/gi, 'nhận tiền');

  // 6. Xóa các mẫu thường gặp: "- Cửa hàng..." hoặc "- Đại lý..." hoặc "- 0988..."
  cleaned = cleaned.replace(/\s*[-–—]\s*(Cửa hàng|Đại lý|Khách hàng|Công ty)[^-–—\n]+(?=[-–—]|$)/gi, '');
  cleaned = cleaned.replace(/\s*[-–—]\s*(\+?84|0)[\d\.\s]{8,15}/g, '');

  // Xóa gạch nối lẻ loi ở đầu hoặc cuối
  cleaned = cleaned.replace(/^\s*[-–—:]+\s*/, '').replace(/\s*[-–—:]+\s*$/, '').trim();

  // Chuẩn hóa diễn giải tự sinh cũ trên Phiếu thu: "Thu tiền khách hàng - Xuất bán hàng theo đơn hàng DBH-..." -> "Thu nợ khách hàng"
  if (
    (txType?.includes('Phiếu thu') || txType?.includes('receipt')) &&
    /^Thu\s+tiền\s+khách\s+hàng\s*[-–—]\s*Xuất\s+bán\s+hàng\s+theo\s+đơn(\s+hàng)?\s+[A-Z0-9-]+$/i.test(cleaned)
  ) {
    return 'Thu nợ khách hàng';
  }

  // 7. Nếu sau khi làm sạch chuỗi quá ngắn hoặc chỉ còn chữ 'chuyển khoản' hoặc vô nghĩa:
  if (!cleaned || cleaned.toLowerCase() === 'chuyển khoản' || cleaned.length < 3) {
    if (txType?.includes('thu') || txType?.includes('receipt')) return 'Khách hàng chuyển khoản thanh toán tiền hàng';
    if (txType?.includes('chi') || txType?.includes('payment')) return 'Chuyển khoản thanh toán tiền hàng cho đối tác';
    if (txType?.includes('Bán hàng')) return 'Xuất bán hàng theo đơn hàng';
    if (txType?.includes('Mua hàng')) return 'Nhập mua hàng theo hóa đơn';
    return 'Giao dịch phát sinh công nợ';
  }

  // Viết hoa chữ cái đầu
  cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);

  return cleaned;
}

// ─── KIỂM TRA ĐỢT / CHỨNG TỪ CÓ PHẢI LÀ NỢ ĐẦU KỲ KẾT CHUYỂN HAY KHÔNG (DỰA TRÊN TRƯỜNG CẤU TRÚC, KHÔNG ĐOÁN TỪ) ───
export function isOpeningBalanceEntry(entry?: any): boolean {
  if (!entry) return false;
  if (entry.entryKind === 'opening' || entry.isOpening || entry.isOpeningBalance) return true;
  if (entry.entryKind && entry.entryKind !== 'opening') return false;
  const id = String(entry.id || '').toUpperCase().trim();
  const code = String(entry.code || entry.referenceId || '').toLowerCase().trim();
  return (
    id.startsWith('DEBT-OP-') ||
    code === 'dk' ||
    code === 'sddk' ||
    code === 'dndk' ||
    code === 'dư nợ đầu kỳ'
  );
}

// ─── KIỂM TRA CHỨNG TỪ CÓ PHẢI PHIẾU THU / CHI / ỨNG TRƯỚC ĐỘC LẬP HAY KHÔNG ───
export function isPaymentEntry(entry?: any): boolean {
  if (!entry) return false;
  if (
    entry.entryKind === 'payment' ||
    entry.entryKind === 'advance' ||
    entry.txType === 'payment' ||
    entry.txType === 'advance'
  ) {
    return true;
  }
  if (entry.entryKind && !['payment', 'advance'].includes(entry.entryKind)) return false;
  if (
    entry.type === 'payment' ||
    entry.voucherType === 'payment' ||
    entry.isPayment ||
    entry.type === 'receipt' ||
    entry.voucherType === 'receipt' ||
    entry.isReceipt ||
    entry.isAdvance
  ) {
    return true;
  }
  const c = String(entry.code || entry.paymentCode || entry.receiptCode || '').toUpperCase().trim();
  return c.startsWith('PC-') || c.startsWith('PT-') || c.startsWith('UNC-') || c.startsWith('UT-');
}

// ─── KIỂM TRA CHỨNG TỪ CÓ PHẢI CHỨNG TỪ ĐỐI SOÁT (DS-...) HAY KHÔNG ──────────
export function isReconciliationEntry(entry?: any): boolean {
  if (!entry) return false;
  if (
    entry.entryKind === 'reconciliation' ||
    entry.txType === 'reconciliation' ||
    entry.isReconciliation ||
    entry.type === 'reconciliation' ||
    entry.voucherType === 'reconciliation'
  ) {
    return true;
  }
  const c = String(entry.code || entry.receiptCode || entry.paymentCode || '').toUpperCase().trim();
  return c.startsWith('DS-');
}

// ─── KIỂM TRA CHỨNG TỪ CÓ PHẢI GIẢM TRỪ CÔNG NỢ / TRẢ LẠI HÀNG HAY KHÔNG ───
export function isReturnDeductionEntry(entry?: any): boolean {
  if (!entry) return false;
  if (
    entry.entryKind === 'return_deduction' ||
    entry.txType === 'return_deduction' ||
    entry.type === 'return_deduction' ||
    entry.type === 'deduction' ||
    entry.voucherType === 'deduction' ||
    entry.isReturn ||
    entry.isReturnDeduction ||
    entry.isDeduction
  ) {
    return true;
  }
  const c = String(entry.code || entry.receiptCode || entry.paymentCode || '').toUpperCase().trim();
  return c.startsWith('ERR-') || c.startsWith('TL-') || c.startsWith('GTR-') || c.startsWith('NCC-DED-');
}

// ─── ĐỌC SỐ TIỀN THÀNH CHỮ TIẾNG VIỆT ─────────────────────────────────
export function docSoTien(soTien: number): string {
  if (!Number.isFinite(soTien) || isNaN(soTien) || soTien === 0) return 'Không đồng';
  const isNegative = soTien < 0;
  const target = Math.trunc(Math.abs(soTien));
  if (target === 0) return 'Không đồng';
  const chuSo = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

  function docBlock3(n: number, isFirst: boolean): string {
    const tram = Math.floor(n / 100);
    const chuc = Math.floor((n % 100) / 10);
    const dvi = n % 10;
    let res = '';

    if (tram > 0 || !isFirst) {
      res += chuSo[tram] + ' trăm ';
    }

    if (chuc > 1) {
      res += chuSo[chuc] + ' mươi ';
    } else if (chuc === 1) {
      res += 'mười ';
    } else if (chuc === 0 && dvi > 0 && (tram > 0 || !isFirst)) {
      res += 'lẻ ';
    }

    if (dvi > 0) {
      if (dvi === 1 && chuc > 1) {
        res += 'mốt';
      } else if (dvi === 5 && chuc > 0) {
        res += 'lăm';
      } else if (dvi === 5 && chuc === 0) {
        res += 'năm';
      } else {
        res += chuSo[dvi];
      }
    }
    return res.trim();
  }

  const blocks: number[] = [];
  let temp = target;
  while (temp > 0) {
    blocks.push(temp % 1000);
    temp = Math.floor(temp / 1000);
  }

  const units = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];
  let text = '';
  for (let i = blocks.length - 1; i >= 0; i--) {
    const blockValue = blocks[i];
    if (blockValue > 0) {
      const isFirst = i === blocks.length - 1;
      text += ' ' + docBlock3(blockValue, isFirst) + ' ' + units[i];
    }
  }

  text = text.trim().replace(/\s+/g, ' ');
  if (text) {
    if (isNegative) {
      return `Âm ${text} đồng chẵn.`;
    }
    text = text.charAt(0).toUpperCase() + text.slice(1);
    return text + ' đồng chẵn.';
  }
  return 'Không đồng';
}

// ─── HÀM IN TÀI LIỆU BẰNG IFRAME ẨN ──────────────────────────────────
export function printDocumentById(documentId: string, orientation: 'portrait' | 'landscape' = 'portrait', title?: string) {
  const docEl = document.getElementById(documentId);
  if (!docEl) {
    window.print();
    return;
  }

  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;border:none;opacity:0;';
  document.body.appendChild(iframe);

  const iDoc = iframe.contentDocument ?? iframe.contentWindow?.document;
  if (!iDoc) {
    window.print();
    return;
  }

  iDoc.open();
  iDoc.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${title ?? 'In tài liệu'}</title>
  <style>
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      font-family: 'Roboto Condensed', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }
    body {
      margin: 0;
      padding: 15mm 15mm 15mm 20mm;
      color: #0f172a;
    }
    th {
      background-color: #003087 !important;
      color: #fff !important;
    }
    table {
      border-collapse: collapse;
      width: 100%;
    }
    @page {
      size: A4 ${orientation};
      margin: 0;
    }
  </style>
</head>
<body>
  ${docEl.innerHTML}
</body>
</html>`);
  iDoc.close();

  iframe.contentWindow?.focus();
  setTimeout(() => {
    try {
      iframe.contentWindow?.print();
    } catch (e) {
      console.error('Print error:', e);
    } finally {
      setTimeout(() => {
        document.body.removeChild(iframe);
      }, 1000);
    }
  }, 250);
}

// ─── INTERFACES ──────────────────────────────────────────────────────
export interface ReconciliationLog {
  id: string;
  date: string;
  createdAt?: string;
  reconciler: string;
  status: 'MATCHED' | 'DISCREPANCY' | 'UNRECONCILED';
  note: string;
  differenceAmount?: number;
  periodStart?: string;
  periodEnd?: string;
}

export interface DebtReconciliationModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  debt: any | null;
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
  user?: any;
}


export const DebtReconciliationModal: React.FC<DebtReconciliationModalProps> = ({
  open,
  onClose,
  debt,
  user: _user,
}) => {
  const company = useCompanyInfo();
  const [mounted, setMounted] = useState(false);
  // Date Filters
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Trạng thái mở modal PrintPreview in biên bản đối chiếu
  const [isPrintPreviewOpen, setIsPrintPreviewOpen] = useState(false);
  // Thứ tự sắp xếp giao dịch trên biên bản in: 'asc' (Cũ → Mới, Đầu kỳ ở trên) | 'desc' (Mới → Cũ, Đầu kỳ ở dưới)
  const [printSortOrder, setPrintSortOrder] = useState<'asc' | 'desc'>('desc');
  const [printTemplateMode, setPrintTemplateMode] = useState<'reconciliation' | 'confirmation' | 'ledger' | 'items'>('reconciliation');

  // Chế độ xem: 'timeline' (Theo trình tự thời gian) | 'by_stage' (Nhóm các phiếu thu của từng đợt nợ)
  const [viewMode, setViewMode] = useState<'timeline' | 'by_stage'>('timeline');
  const [collapsedStages, setCollapsedStages] = useState<Record<string, boolean>>({});

  const toggleCollapseStage = (stageCode: string) => {
    setCollapsedStages((prev) => ({ ...prev, [stageCode]: !prev[stageCode] }));
  };

  const handleExpandAll = () => setCollapsedStages({});
  const handleCollapseAll = () => {
    const allCollapsed: Record<string, boolean> = {};
    const entries = Array.isArray(debt?.entries) ? debt.entries : [];
    entries.forEach((e: any) => {
      if (e.code) allCollapsed[e.code] = true;
    });
    setCollapsedStages(allCollapsed);
  };

  // Pagination states
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => getStoredPageSize(10));


  // States for viewing vouchers
  const [selectedReceiptForPrint, setSelectedReceiptForPrint] = useState<ReceiptVoucherData | null>(null);
  const [receiptPrintOpen, setReceiptPrintOpen] = useState(false);
  const [selectedExpenseForPrint, setSelectedExpenseForPrint] = useState<any | null>(null);
  const [paymentPrintOpen, setPaymentPrintOpen] = useState(false);

  // States for viewing sub-entry / order details Offcanvas
  const [selectedSubEntryForOffcanvas, setSelectedSubEntryForOffcanvas] = useState<{
    entry: any;
    parent: any;
    type?: 'receivable' | 'payable';
  } | null>(null);
  const [isOffcanvasOpen, setIsOffcanvasOpen] = useState(false);

  // Cache danh sách hàng hoá theo mã chứng từ (DBH-..., ERR-...)
  const [orderItemsMap, setOrderItemsMap] = useState<Record<string, any[]>>({});
  const [orderBreakdownMap, setOrderBreakdownMap] = useState<Record<string, any>>({});

  useEffect(() => {
    setMounted(true);
  }, []);

  const typeUpper = debt?.type?.toUpperCase() || '';
  const isReceivable = debt ? typeUpper === 'RECEIVABLE' || typeUpper === 'PHAI-THU' || typeUpper === 'PHAI_THU' : true;
  const isTransporter =
    !isReceivable &&
    (debt?.partnerType === 'transporter' ||
      String(debt?.code || '').toUpperCase().startsWith('CNVC') ||
      String(debt?.poCode || '').toUpperCase().startsWith('VC-'));

  // Initialize values ONLY when modal first opens or when debt ID changes
  const prevOpenRef = useRef(false);
  const prevDebtIdRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const isJustOpened = open && !prevOpenRef.current;
    const isDifferentDebt = Boolean(open && debt && debt.id && debt.id !== prevDebtIdRef.current);

    if (isJustOpened || isDifferentDebt) {
      const now = new Date();
      const yyyy = now.getFullYear();
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const lastDayOfMonth = new Date(yyyy, now.getMonth() + 1, 0).getDate();
      let defaultEnd = `${yyyy}-${mm}-${String(lastDayOfMonth).padStart(2, '0')}T23:59:59`;

      // Nếu có các đơn hàng/đợt nợ có ngày xa hơn tháng hiện tại, tự động mở rộng endDate
      if (Array.isArray(debt?.entries)) {
        debt.entries.forEach((en: any) => {
          const dStr = en.dueDate || en.date;
          if (dStr) {
            const iso = parseToIsoDateTime(dStr);
            if (iso > defaultEnd) {
              const enDate = new Date(iso);
              const enYear = enDate.getFullYear();
              const enMonth = String(enDate.getMonth() + 1).padStart(2, '0');
              const enLastDay = new Date(enYear, enDate.getMonth() + 1, 0).getDate();
              defaultEnd = `${enYear}-${enMonth}-${String(enLastDay).padStart(2, '0')}T23:59:59`;
            }
          }
        });
      }

      setStartDate('2026-01-01T00:00:00');
      setEndDate(defaultEnd);
      setCurrentPage(1);
      setIsPrintPreviewOpen(false);
      setCollapsedStages({});
    }

    if (!open && prevOpenRef.current) {
      setIsPrintPreviewOpen(false);
    }

    prevOpenRef.current = open;
    prevDebtIdRef.current = debt?.id;
  }, [open, debt?.id]);

  // Construct ledger transactions from debt and entries
  const transactions = useMemo(() => {
    if (!debt) {
      return {
        timelineTransactions: [] as any[],
        stageGroupedTransactions: [] as any[],
        openingBalanceValue: 0,
      };
    }

    const totalAmount = Number(debt.contractValue || debt.totalAmount || debt.amount || 0);
    const paidAmount = Number(debt.paidAmount || 0);
    const entries = Array.isArray(debt.entries) ? debt.entries : [];

    const timelineList: any[] = [];
    const stageGroupedList: any[] = [];
    let initialBalance = 0;
    let openingNote = '';
    let orderSeq = 0;

    const recordedPaymentCodes = new Set<string>();

    if (entries.length > 0) {
      // 1. Phân loại các entries con
      const openingEntries: any[] = [];
      const regularEntries: any[] = [];
      const standalonePaymentEntries: any[] = [];

      entries.forEach((e: any) => {
        if (isOpeningBalanceEntry(e)) {
          openingEntries.push(e);
        } else if (isPaymentEntry(e) || isReturnDeductionEntry(e) || isReconciliationEntry(e)) {
          standalonePaymentEntries.push(e);
        } else {
          regularEntries.push(e);
        }
      });

      // 2. Tính số dư đầu kỳ từ openingEntries
      openingEntries.forEach((op: any) => {
        const val = Number(op.contractValue || op.totalAmount || op.amount || 0);
        initialBalance += val;
        if (op.title && !openingNote) {
          openingNote = op.title;
        }
      });

      // 3. Thêm các đợt phát sinh tăng trong kỳ (Bán hàng / Mua hàng thông thường)
      regularEntries.forEach((entry: any, idx: number) => {
        const entryValue = Number(entry.contractValue || entry.totalAmount || entry.amount || 0);
        const entryPaid = Number(entry.paidAmount || 0);
        const entryIsoDate = parseToIsoDateTime(entry.date || entry.dateTime, entry.time || '08:30');
        const payments = Array.isArray(entry.payments) ? entry.payments : [];

        const stageMainTx = {
          id: `ENTRY_MAIN_${entry.id || idx}`,
          stageId: entry.id || `ent-${idx}`,
          stageCode: entry.code || `${debt.code}-D${idx + 1}`,
          stageTitle: entry.title || `Đợt ${idx + 1}`,
          stageValue: entryValue,
          stagePaid: entryPaid,
          stageRemaining: Math.max(0, entryValue - entryPaid),
          stageStatus: entry.status,
          stageStatusLabel: entry.statusLabel,
          paymentCount: payments.length || (entryPaid > 0 ? 1 : 0),
          isStageMain: true,
          date: entryIsoDate,
          ref: entry.code || debt.code || `CT-${idx + 1}`,
          type: isReceivable ? 'Bán hàng' : isTransporter ? 'Vận chuyển' : 'Mua hàng',
          increase: entryValue,
          decrease: 0,
          note: entry.title || `Hợp đồng đơn hàng đợt ${idx + 1} - ${entry.code || debt.code}`,
          orderIdx: orderSeq++,
          rawEntry: entry,
        };

        timelineList.push(stageMainTx);
        stageGroupedList.push(stageMainTx);
      });

      // 4. Thu thập toàn bộ các chứng từ thanh toán thực tế (Phiếu thu / Chi / Giảm trừ / Đối soát / Ứng trước)
      const pickPaymentAmount = (obj: any, recon: boolean): number => {
        const candidates = recon
          ? [obj.deltaAmount, obj.paidAmount, obj.amount, obj.contractValue, obj.totalAmount]
          : [obj.amount, obj.paidAmount, obj.totalAmount, obj.contractValue];
        for (const c of candidates) {
          if (c !== undefined && c !== null && c !== '' && Number(c) !== 0) {
            return Number(c);
          }
        }
        return 0;
      };

      const collectPayment = (p: any, pIdx: number, parentEntry?: any, source?: string) => {
        const rawCode = String(p.code || p.receiptCode || p.paymentCode || p.ref || '').trim();
        const isRecon = isReconciliationEntry(p);

        // Parse [RECON_META] nếu có để xác định chính xác chiều Tăng/Giảm của chứng từ đối soát
        let parsedReconMeta: any = p.reconMeta || null;
        if (isRecon && !parsedReconMeta) {
          const rawDesc = String(p.title || p.note || p.description || '');
          const m = rawDesc.match(/\[RECON_META\]:?\s*(\{[\s\S]*?\})(?=\s*(?:\[|$))/i);
          if (m && m[1]) {
            try {
              parsedReconMeta = JSON.parse(m[1]);
            } catch {}
          }
        }

        let txIncrease = 0;
        let txDecrease = 0;

        if (isRecon) {
          const rawInc = Number(p.amount ?? p.contractValue ?? p.totalAmount ?? 0);
          const rawDec = Number(p.paidAmount ?? 0);
          if (rawInc > 0 && rawDec === 0) {
            txIncrease = rawInc;
            txDecrease = 0;
          } else if (rawDec > 0 && rawInc === 0) {
            txIncrease = 0;
            txDecrease = rawDec;
          } else {
            const deltaVal = Number(p.deltaAmount ?? parsedReconMeta?.deltaAmount ?? pickPaymentAmount(p, true));
            const reconRefCode = String(p.refVoucherCode || parsedReconMeta?.refVoucherCode || '').toUpperCase().trim();
            const isOrderRecon =
              p.targetKind === 'order' ||
              parsedReconMeta?.targetKind === 'order' ||
              /^(DBH-|DH-|PO-|HD-|BL-|SO-)/.test(reconRefCode);
            if (isOrderRecon) {
              // Đối soát đơn hàng: thực tế > gốc (delta > 0) => TĂNG nợ; thực tế < gốc (delta < 0) => GIẢM nợ
              txIncrease = deltaVal > 0 ? deltaVal : 0;
              txDecrease = deltaVal < 0 ? Math.abs(deltaVal) : 0;
            } else {
              // Đối soát phiếu thu/chi: đã thu/chi thực tế > gốc (delta > 0) => GIẢM nợ; < gốc (delta < 0) => TĂNG nợ
              txIncrease = deltaVal < 0 ? Math.abs(deltaVal) : 0;
              txDecrease = deltaVal > 0 ? deltaVal : 0;
            }
          }
          if (txIncrease === 0 && txDecrease === 0) return;
        } else {
          const signedRawAmount = pickPaymentAmount(p, false);
          const pAmount = Math.abs(signedRawAmount);
          if (pAmount === 0) return;
          txIncrease = 0;
          txDecrease = pAmount;
        }

        const upperCode = rawCode.toUpperCase();
        if (upperCode && recordedPaymentCodes.has(upperCode)) return;

        if (upperCode) {
          recordedPaymentCodes.add(upperCode);
        }

        const isSubReturn = !isRecon && isReturnDeductionEntry(p);
        const rawTxType = String(p.txType || '').toLowerCase();
        const isNonCashAdj =
          !isRecon &&
          !isSubReturn &&
          (Boolean(p.isNonCash) ||
            ['trade_discount', 'price_reduction', 'payment_discount', 'sales_bonus', 'supplier_bonus', 'discount', 'bonus', 'adjustment'].includes(rawTxType));
        const adjLabelMap: Record<string, string> = {
          trade_discount: 'Chiết khấu TM',
          price_reduction: 'Giảm giá HB',
          return_deduction: 'Giảm trừ nợ',
          payment_discount: 'CK thanh toán',
          sales_bonus: 'Thưởng hỗ trợ',
          supplier_bonus: 'Thưởng NCC',
          discount: 'Chiết khấu TM',
          bonus: 'Thưởng doanh số',
          adjustment: 'Điều chỉnh nợ',
        };
        const resolvedTypeLabel = isRecon
          ? 'Đối soát'
          : isSubReturn
            ? 'Giảm trừ nợ'
            : isNonCashAdj
              ? (adjLabelMap[rawTxType] || p.typeLabel || 'Chiết khấu / Giảm trừ')
              : isReceivable
                ? 'Phiếu thu'
                : 'Phiếu chi';
        const pIsoDate = parseToIsoDateTime(
          p.date || p.dateTime || parentEntry?.date,
          p.time || parentEntry?.time || '08:30'
        );
        const pCode = rawCode || (isRecon ? `DS-${pIdx + 1}` : isSubReturn ? `ERR-${pIdx + 1}` : isNonCashAdj ? `CK-${pIdx + 1}` : isReceivable ? `PT-${pIdx + 1}` : `PC-${pIdx + 1}`);
        const parentCode = parentEntry?.code || (source === 'opening' ? 'DK' : debt.code);
        const parentTitle = parentEntry?.title || (source === 'opening' ? 'Dư nợ đầu kỳ' : '');

        const invNoSuffix = p.adjustmentInvoiceNo ? ` • HĐĐC: ${p.adjustmentInvoiceNo}` : '';

        const payTx = {
          id: `PAY_${source || 'ENTRY'}_${parentEntry?.id || 'root'}_${p.id || pIdx}`,
          stageId: parentEntry?.id,
          stageCode: parentCode,
          isStagePayment: true,
          isReturn: isSubReturn,
          isNonCashAdjustment: isNonCashAdj,
          isReconciliation: isRecon,
          parentStageCode: parentCode,
          parentStageTitle: parentTitle,
          date: pIsoDate,
          ref: pCode,
          type: resolvedTypeLabel,
          increase: txIncrease,
          decrease: txDecrease,
          note: (p.title || p.note || (isRecon
            ? `Đối soát công nợ chứng từ ${p.refVoucherCode || parentCode}`
            : isSubReturn
            ? `Giảm trừ công nợ do trả lại hàng theo ${pCode}`
            : isNonCashAdj
            ? `${resolvedTypeLabel} theo chứng từ ${pCode}`
            : isReceivable
              ? `Khách hàng thanh toán qua ${p.method || 'chuyển khoản'}`
              : `Thanh toán cho nhà cung cấp qua ${p.method || 'chuyển khoản'}`)) + invNoSuffix,
          orderIdx: orderSeq++,
          rawPayment: p,
          rawEntry: parentEntry,
        };

        timelineList.push(payTx);
        stageGroupedList.push(payTx);
      };

      // 4.1. Thu thập từ openingEntries.payments
      openingEntries.forEach((op: any, opIdx: number) => {
        if (Array.isArray(op.payments)) {
          op.payments.forEach((p: any, pIdx: number) => {
            collectPayment(p, pIdx, op, 'opening');
          });
        }
      });

      // 4.2. Thu thập từ regularEntries.payments
      regularEntries.forEach((reg: any, regIdx: number) => {
        if (Array.isArray(reg.payments)) {
          reg.payments.forEach((p: any, pIdx: number) => {
            collectPayment(p, pIdx, reg, 'stage');
          });
        }
      });

      // 4.3. Thu thập từ standalonePaymentEntries (luôn bung mảng payments con nếu có, ví dụ khoản ứng trước)
      standalonePaymentEntries.forEach((st: any, stIdx: number) => {
        if (Array.isArray(st.payments) && st.payments.length > 0) {
          st.payments.forEach((subP: any, subIdx: number) => {
            collectPayment(subP, subIdx, st, 'advance');
          });
        } else {
          collectPayment(st, stIdx, undefined, 'standalone');
        }
      });

      // 4.4. Thu thập từ debt.paymentHistory
      const rootHistory = Array.isArray(debt.paymentHistory) ? debt.paymentHistory : [];
      rootHistory.forEach((h: any, hIdx: number) => {
        collectPayment(h, hIdx, undefined, 'history');
      });

      // 5. Đối khớp tuyệt đối số dư cuối kỳ với bảng công nợ (xử lý các khoản đã ghi nhận paidAmount trực tiếp trên đơn nhưng chưa có phiếu thu/chi con trong payments[])
      const targetRemaining =
        debt.remainingAmount !== undefined && debt.remainingAmount !== null && !Number.isNaN(Number(debt.remainingAmount))
          ? Math.round(Number(debt.remainingAmount))
          : Math.round(totalAmount - paidAmount);
      const calculatedRemaining = Math.round(
        initialBalance + timelineList.reduce((sum, tx) => sum + (tx.increase || 0) - (tx.decrease || 0), 0)
      );
      const balanceDiscrepancy = calculatedRemaining - targetRemaining;
      if (Math.abs(balanceDiscrepancy) > 1) {
        const fallbackEntry =
          regularEntries.find((e: any) => Number(e.paidAmount || 0) > 0 && (!Array.isArray(e.payments) || e.payments.length === 0)) ||
          regularEntries[0] ||
          openingEntries[0];
        const fallbackIsoDate = parseToIsoDateTime(
          fallbackEntry?.date || debt.paidDate || debt.dueDate || debt.createdAt,
          fallbackEntry?.time || '14:00'
        );
        const fallbackCode = fallbackEntry?.code || debt.code || 'TT';
        const reconBalanceTx = {
          id: `DIRECT_PAY_SYNC_${debt.id || debt.code}`,
          stageId: fallbackEntry?.id,
          stageCode: fallbackCode,
          isStagePayment: true,
          parentStageCode: fallbackCode,
          parentStageTitle: fallbackEntry?.title || '',
          date: fallbackIsoDate,
          ref: balanceDiscrepancy > 0 ? `TT-${fallbackCode}` : `DC-${fallbackCode}`,
          type: balanceDiscrepancy > 0
            ? (isReceivable ? 'Thanh toán trực tiếp' : 'Chi trả trực tiếp')
            : 'Điều chỉnh công nợ',
          increase: balanceDiscrepancy < 0 ? Math.abs(balanceDiscrepancy) : 0,
          decrease: balanceDiscrepancy > 0 ? balanceDiscrepancy : 0,
          note: balanceDiscrepancy > 0
            ? `Thanh toán đã ghi nhận trực tiếp trên công nợ ${fallbackCode}`
            : `Điều chỉnh chênh lệch công nợ theo hồ sơ ${debt.code || fallbackCode}`,
          orderIdx: orderSeq++,
          rawEntry: fallbackEntry,
        };
        timelineList.push(reconBalanceTx);
        stageGroupedList.push(reconBalanceTx);
      }
    } else {
      // Trường hợp không có entries con: kiểm tra xem chính debt có phải nợ đầu kỳ kết chuyển hay không
      const isRootOpening = isOpeningBalanceEntry(debt);
      if (isRootOpening) {
        initialBalance = totalAmount;
        openingNote = debt.projectName || debt.notes || 'Dư nợ cũ kết chuyển từ kỳ trước';
      } else {
        const rootIsoDate = parseToIsoDateTime(debt.date || debt.createdAt, debt.time || '08:30');
        const rootMainTx = {
          id: `MAIN_${debt.id || debt.code}`,
          date: rootIsoDate,
          ref: debt.code || debt.referenceId || 'HD-2026',
          type: isReceivable ? 'Bán hàng' : isTransporter ? 'Vận chuyển' : 'Mua hàng',
          increase: totalAmount,
          decrease: 0,
          note: debt.projectName || debt.notes || 'Hợp đồng kinh tế cung ứng thiết bị vệ sinh và phụ kiện Seajong',
          orderIdx: orderSeq++,
        };
        timelineList.push(rootMainTx);
        stageGroupedList.push(rootMainTx);
      }

      const rootPayments = Array.isArray(debt.paymentHistory)
        ? debt.paymentHistory
        : Array.isArray(debt.payments)
          ? debt.payments
          : [];

      if (rootPayments.length > 0) {
        rootPayments.forEach((h: any, hIdx: number) => {
          const hCode = h.code || h.receiptCode || (isReceivable ? `PT-${debt.code || '01'}` : `UNC-${debt.code || '01'}`);
          const isReturn =
            h.type === 'return_deduction' ||
            h.isReturn ||
            String(hCode).startsWith('ERR-') ||
            String(h.title || '').toLowerCase().includes('trả lại') ||
            String(h.title || '').toLowerCase().includes('hàng lỗi') ||
            String(h.note || '').toLowerCase().includes('trả lại');

          const rootPayTx = {
            id: `PAID_HIST_${h.id || hIdx}`,
            date: parseToIsoDateTime(h.dateTime || h.date, h.time || '10:00'),
            ref: hCode,
            type: isReturn ? 'Giảm trừ nợ' : isReceivable ? 'Phiếu thu' : 'Phiếu chi',
            isReturn,
            increase: 0,
            decrease: Number(h.amount) || 0,
            note: h.title || h.note || (isReturn
              ? `Giảm trừ công nợ do trả lại hàng theo ${hCode}`
              : isRootOpening
                ? `Khách hàng thanh toán nợ cũ chuyển sang qua ${h.method || 'chuyển khoản'}`
                : isReceivable
                  ? `Khách hàng thanh toán qua ${h.method || 'chuyển khoản'}`
                  : `Thanh toán cho nhà cung cấp qua ${h.method || 'chuyển khoản'}`),
            orderIdx: orderSeq++,
            rawPayment: h,
          };
          timelineList.push(rootPayTx);
          stageGroupedList.push(rootPayTx);
        });
      } else if (paidAmount > 0 && !isRootOpening) {
        const rootPayTx = {
          id: `PAID_${debt.id || debt.code}`,
          date: parseToIsoDateTime(debt.paidDate, '14:15'),
          ref: isReceivable ? `PT-${debt.code || '01'}` : `UNC-${debt.code || '01'}`,
          type: isReceivable ? 'Phiếu thu' : 'Phiếu chi',
          increase: 0,
          decrease: paidAmount,
          note: isReceivable
            ? 'Khách hàng thanh toán tạm ứng hợp đồng chuyển khoản Vietcombank'
            : 'Thanh toán tiền vật tư chuyển khoản BIDV',
          orderIdx: orderSeq++,
        };
        timelineList.push(rootPayTx);
        stageGroupedList.push(rootPayTx);
      }
    }

    // Dòng Dư nợ đầu kỳ duy nhất
    const openingRow = {
      id: 'OPENING_BALANCE',
      date: startDate ? startDate.slice(0, 10) + 'T00:00:00' : '2026-01-01T00:00:00',
      ref: 'DK',
      type: 'Dư nợ đầu kỳ',
      increase: 0,
      decrease: 0,
      note: openingNote || (initialBalance > 0 ? 'Dư nợ cũ kết chuyển từ kỳ trước' : 'Dư nợ cũ chuyển sang từ kỳ trước'),
      orderIdx: -1,
    };

    // ── 1. Chuẩn bị danh sách theo dòng thời gian (Timeline)
    const timelineSorted = [...timelineList].sort((a, b) => {
      const timeA = new Date(a.date).getTime();
      const timeB = new Date(b.date).getTime();
      if (timeA !== timeB) return timeA - timeB;
      if (a.increase > 0 && b.decrease > 0) return -1;
      if (a.decrease > 0 && b.increase > 0) return 1;
      return (a.orderIdx ?? 0) - (b.orderIdx ?? 0);
    });

    // Cân chỉnh lũy kế để đảm bảo không bị âm số dư khi đối tác đã trả hết nợ
    const timelineTransactions = [openingRow, ...timelineSorted];
    let cumulative = initialBalance;
    timelineTransactions.forEach((tx) => {
      cumulative = cumulative + tx.increase - tx.decrease;
      tx.balance = cumulative;
    });

    // ── 2. Chuẩn bị danh sách nhóm theo đợt nợ (Stage Grouped)
    const stageGroupedTransactions = [openingRow, ...stageGroupedList];
    let stageCumulative = initialBalance;
    stageGroupedTransactions.forEach((tx) => {
      stageCumulative = stageCumulative + tx.increase - tx.decrease;
      tx.balance = stageCumulative;
    });

    return {
      timelineTransactions,
      stageGroupedTransactions,
      openingBalanceValue: initialBalance,
    };
  }, [debt, isReceivable]);

  const handleOpenVoucherModal = (tx: any) => {
    if (!tx) return;
    if (isReceivable) {
      const receiptData: ReceiptVoucherData = {
        code: tx.ref,
        date: tx.rawPayment?.date || (tx.date ? new Date(tx.date).toLocaleDateString('vi-VN') : new Date().toLocaleDateString('vi-VN')),
        customerName: debt.partnerName || debt.customerName || 'Khách hàng',
        payerName: tx.rawPayment?.payerName || debt.partnerName || debt.customerName || '',
        customerAddress: debt.address || debt.customerAddress || '',
        customerPhone: debt.customerPhone || '',
        amount: tx.decrease,
        reason: tx.note || `Thu tiền khách hàng theo chứng từ ${tx.ref}`,
        contractCode: debt.code,
        stageTitle: tx.rawEntry?.title,
        paymentMethod: tx.rawPayment?.method || 'Chuyển khoản',
        debitAccount: '1121',
        creditAccount: '131',
        creator: '',
        accountant: '',
        director: 'Lê Công Vụ',
      };
      setSelectedReceiptForPrint(receiptData);
      setReceiptPrintOpen(true);
    } else {
      setSelectedExpenseForPrint({
        id: tx.id,
        code: tx.ref,
        title: tx.note,
        category: 'production',
        categoryLabel: 'Chi phí mua hàng / trả nợ',
        amount: tx.decrease,
        paymentMethod: tx.rawPayment?.method || 'Chuyển khoản',
        date: tx.rawPayment?.date || (tx.date ? new Date(tx.date).toLocaleDateString('vi-VN') : new Date().toLocaleDateString('vi-VN')),
        receiverName: debt.partnerName || debt.supplierName || 'Nhà cung cấp',
        notes: tx.note,
        accountant: '',
        director: 'Lê Công Vụ',
      });
      setPaymentPrintOpen(true);
    }
  };

  // Nạp danh sách hàng hoá cho các đơn hàng và hàng lỗi (DBH-..., ERR-..., DH-..., PO-...)
  useEffect(() => {
    if (!open || !debt) return;

    // 1. Tự động đồng bộ ngay lập tức các items đã có sẵn trong debt.entries vào orderItemsMap
    const initialMap: Record<string, any[]> = {};
    if (Array.isArray(debt.entries)) {
      debt.entries.forEach((e: any) => {
        if (e.code && Array.isArray(e.items) && e.items.length > 0) {
          initialMap[e.code] = e.items;
        }
        if (Array.isArray(e.payments)) {
          e.payments.forEach((p: any) => {
            const pCode = p.code || p.receiptCode || p.paymentCode;
            if (pCode && Array.isArray(p.items) && p.items.length > 0) {
              initialMap[pCode] = p.items;
            }
          });
        }
      });
    }

    if (Object.keys(initialMap).length > 0) {
      setOrderItemsMap((prev) => ({ ...initialMap, ...prev }));
    }

    const codesToFetch: string[] = [];

    if (isTransporter) return;

    const scanList = (list: any[]) => {
      list.forEach((item) => {
        const code = item.ref || item.code || item.stageCode;
        if (code && typeof code === 'string' && !code.endsWith('-VC') && (code.startsWith('DBH-') || code.startsWith('ERR-') || code.startsWith('DH-') || code.startsWith('PO-'))) {
          const needsItems = !orderItemsMap[code] && !initialMap[code];
          const needsBreakdown = (code.startsWith('DBH-') || code.startsWith('DH-') || code.startsWith('PO-')) && !orderBreakdownMap[code];
          if ((needsItems || needsBreakdown) && !codesToFetch.includes(code)) {
            codesToFetch.push(code);
          }
        }
      });
    };

    scanList(transactions.timelineTransactions);
    if (Array.isArray(debt.entries)) {
      debt.entries.forEach((e: any) => {
        if (e.code && !String(e.code).endsWith('-VC')) {
          const c = String(e.code);
          const needsItems = !orderItemsMap[c] && !initialMap[c];
          const needsBreakdown = (c.startsWith('DBH-') || c.startsWith('DH-') || c.startsWith('PO-')) && !orderBreakdownMap[c];
          if ((needsItems || needsBreakdown) && !codesToFetch.includes(c)) {
            codesToFetch.push(c);
          }
        }
        if (Array.isArray(e.payments)) {
          e.payments.forEach((p: any) => {
            const pCode = p.code || p.receiptCode || p.paymentCode;
            if (pCode && typeof pCode === 'string' && (pCode.startsWith('ERR-') || pCode.startsWith('DBH-') || pCode.startsWith('DH-') || pCode.startsWith('PO-')) && !orderItemsMap[pCode] && !initialMap[pCode] && !codesToFetch.includes(pCode)) {
              codesToFetch.push(pCode);
            }
          });
        }
      });
    }

    if (codesToFetch.length === 0) return;

    Promise.all(
      codesToFetch.map((code) =>
        fetch(`/api/debts/order-items/${encodeURIComponent(code)}`)
          .then((res) => res.json())
          .then((data) => ({
            code,
            items: data.success && Array.isArray(data.items) ? data.items : [],
            priceBreakdown: data.success && data.priceBreakdown ? data.priceBreakdown : null,
          }))
          .catch(() => ({ code, items: [], priceBreakdown: null }))
      )
    ).then((results) => {
      setOrderItemsMap((prev) => {
        const next = { ...prev };
        let hasNew = false;
        results.forEach(({ code, items }) => {
          if (items.length > 0) {
            next[code] = items;
            hasNew = true;
          }
        });
        return hasNew ? next : prev;
      });
      setOrderBreakdownMap((prev) => {
        const next = { ...prev };
        let hasNew = false;
        results.forEach(({ code, priceBreakdown }) => {
          if (priceBreakdown) {
            next[code] = priceBreakdown;
            hasNew = true;
          }
        });
        return hasNew ? next : prev;
      });
    });
  }, [open, debt, transactions.timelineTransactions]);

  const handleRowClick = (tx: any) => {
    if (!tx || tx.id === 'OPENING_BALANCE') return;

    const isReturn =
      tx.isReturn ||
      tx.type === 'Giảm trừ nợ' ||
      String(tx.type || '').includes('Giảm trừ') ||
      String(tx.ref || '').startsWith('ERR-');

    const isMainOrder =
      !tx.isStagePayment &&
      !isReturn &&
      (String(tx.type || '').includes('Bán hàng') || String(tx.type || '').includes('Mua hàng') || String(tx.type || '').includes('Vận chuyển'));

    const rawItems = isMainOrder
      ? (Array.isArray(tx.rawEntry?.items) && tx.rawEntry.items.length > 0 ? tx.rawEntry.items : null) ||
      orderItemsMap[tx.ref] ||
      orderItemsMap[tx.code] ||
      []
      : isReturn
        ? (Array.isArray(tx.rawPayment?.items) && tx.rawPayment.items.length > 0 ? tx.rawPayment.items : null) ||
        orderItemsMap[tx.ref] ||
        orderItemsMap[tx.code] ||
        []
        : [];

    const entryData = tx.rawEntry || {
      id: tx.stageId || tx.id,
      code: tx.ref || tx.stageCode,
      title: tx.note,
      date: tx.date ? new Date(tx.date).toLocaleDateString('vi-VN') : '',
      contractValue: tx.increase || 0,
      totalAmount: tx.increase || 0,
      paidAmount: isReturn ? tx.decrease : (tx.decrease || 0),
      remainingAmount: isReturn ? 0 : Math.max(0, (tx.increase || 0) - (tx.decrease || 0)),
      isReturn,
      status: isReturn ? 'RETURNED' : 'COMPLETED',
      statusLabel: isReturn ? 'Trả lại hàng' : 'Đã giao hàng',
      payments: tx.rawPayment ? [tx.rawPayment] : [],
      items: rawItems,
    };

    setSelectedSubEntryForOffcanvas({
      entry: {
        ...entryData,
        code: tx.ref || entryData.code,
        title: tx.note || entryData.title,
        isReturn,
        amount: isReturn ? tx.decrease : (entryData.contractValue || tx.increase || tx.decrease),
        items: rawItems.length > 0 ? rawItems : (entryData.items || []),
      },
      parent: debt,
      type: isReceivable ? 'receivable' : 'payable',
    });
    setIsOffcanvasOpen(true);
  };

  // Filtered transactions and computed totals based on date range
  const { filteredTimelineTransactions, filteredStageTransactions, totals } = useMemo(() => {
    let openingBalance = transactions.openingBalanceValue;

    if (startDate) {
      const startDayTime = new Date(startDate);
      startDayTime.setHours(0, 0, 0, 0);
      const startDateTime = startDayTime.getTime();
      transactions.timelineTransactions.forEach((tx: any) => {
        if (tx.id !== 'OPENING_BALANCE' && tx.date) {
          const txTime = new Date(tx.date).getTime();
          if (txTime < startDateTime) {
            openingBalance = openingBalance + tx.increase - tx.decrease;
          }
        }
      });
    }

    const filterFn = (tx: any) => {
      if (tx.id === 'OPENING_BALANCE') return true;
      const txTime = new Date(tx.date).getTime();
      if (startDate) {
        const startDayTime = new Date(startDate);
        startDayTime.setHours(0, 0, 0, 0);
        if (txTime < startDayTime.getTime()) return false;
      }
      if (endDate) {
        const endDayTime = new Date(endDate);
        endDayTime.setHours(23, 59, 59, 999);
        if (txTime > endDayTime.getTime()) return false;
      }
      return true;
    };

    const filteredTimeline = transactions.timelineTransactions
      .filter(filterFn)
      .map((tx: any) => ({ ...tx }));

    const filteredStage = transactions.stageGroupedTransactions
      .filter(filterFn)
      .map((tx: any) => ({ ...tx }));

    let cumulative = openingBalance;
    let periodIncrease = 0;
    let periodDecrease = 0;

    filteredTimeline.forEach((tx: any) => {
      if (tx.id === 'OPENING_BALANCE') {
        tx.balance = cumulative;
      } else {
        periodIncrease += tx.increase;
        periodDecrease += tx.decrease;
        cumulative = cumulative + tx.increase - tx.decrease;
        tx.balance = cumulative;
      }
    });

    let stageCumulative = openingBalance;
    filteredStage.forEach((tx: any) => {
      if (tx.id === 'OPENING_BALANCE') {
        tx.balance = stageCumulative;
      } else {
        stageCumulative = stageCumulative + tx.increase - tx.decrease;
        tx.balance = stageCumulative;
      }
    });

    return {
      filteredTimelineTransactions: filteredTimeline,
      filteredStageTransactions: filteredStage,
      totals: {
        openingBalance,
        increase: periodIncrease,
        decrease: periodDecrease,
      },
    };
  }, [transactions, startDate, endDate]);

  // Reset pagination when date filter or view mode changes
  useEffect(() => {
    setCurrentPage(1);
  }, [startDate, endDate, viewMode]);

  // Danh sách hiển thị theo chế độ đã chọn
  const allDisplayTransactions = useMemo(() => {
    if (viewMode === 'by_stage') {
      return filteredStageTransactions.filter((tx: any) => {
        if (tx.isStagePayment && collapsedStages[tx.stageCode]) {
          return false;
        }
        return true;
      });
    }
    // Mặc định: theo thời gian, mới nhất lên trên
    return [...filteredTimelineTransactions].reverse();
  }, [viewMode, filteredStageTransactions, filteredTimelineTransactions, collapsedStages]);

  // Danh sách giao dịch cho bản in biên bản (tách riêng dòng đầu kỳ, sắp xếp theo lựa chọn printSortOrder)
  const printTransactions = useMemo(() => {
    const baseList =
      viewMode === 'by_stage'
        ? filteredStageTransactions.filter((tx: any) => !(tx.isStagePayment && collapsedStages[tx.stageCode]))
        : filteredTimelineTransactions;
    const bodyList = baseList.filter((tx: any) => tx.id !== 'OPENING_BALANCE');
    return printSortOrder === 'asc' ? bodyList : [...bodyList].reverse();
  }, [viewMode, filteredStageTransactions, filteredTimelineTransactions, collapsedStages, printSortOrder]);

  useEffect(() => {
    const maxPage = Math.max(1, Math.ceil(allDisplayTransactions.length / pageSize));
    if (currentPage > maxPage) {
      setCurrentPage(maxPage);
    }
  }, [allDisplayTransactions.length, pageSize, currentPage]);

  const paginatedTransactions = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return allDisplayTransactions.slice(start, start + pageSize);
  }, [allDisplayTransactions, currentPage, pageSize]);

  const handlePrintReconciliation = () => {
    setIsPrintPreviewOpen(true);
  };

  if (!mounted || !open || !debt) return null;

  const partnerRemaining = Number(debt.remainingAmount !== undefined ? debt.remainingAmount : 0);
  const rawCurrentRemaining = totals.openingBalance + totals.increase - totals.decrease;
  // Nếu trên bảng chính đối tác đã tất toán (remainingAmount = 0), dư nợ cuối kỳ toàn kỳ không bị âm
  const currentRemaining = (partnerRemaining === 0 && rawCurrentRemaining <= 0) ? 0 : rawCurrentRemaining;
  const rawPartnerName = debt.partnerName || debt.customerName || debt.supplierName || 'Đối tác';
  const partnerDisplayName = formatFullPartnerName(rawPartnerName);
  const defaultRepresentative = extractRepresentativeName(rawPartnerName, debt.representativeName || debt.daiDien);
  const defaultRole = debt.representativeRole || debt.chucVu || (isReceivable ? 'Chủ Đại lý' : 'Giám đốc / Đại diện Nhà cung cấp');

  return createPortal(
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 1060,
        backgroundColor: 'var(--bg-surface-1, #f8fafc)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        boxSizing: 'border-box',
        fontFamily: "'Roboto Condensed', -apple-system, BlinkMacSystemFont, sans-serif",
      }}
    >
      {/* ========================================================= */}
      {/* 1. TOP APP BAR (HEADER ĐỒNG BỘ CHUẨN DỰ ÁN)                */}
      {/* ========================================================= */}
      <div
        style={{
          height: '64px',
          borderBottom: '1px solid var(--border-default, #e2e8f0)',
          backgroundColor: 'var(--bg-surface-2, #ffffff)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 24px',
          flexShrink: 0,
          boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div
            style={{
              width: '40px',
              height: '40px',
              borderRadius: 'var(--radius-md, 8px)',
              backgroundColor: 'var(--color-primary-light, rgba(37, 99, 235, 0.1))',
              color: 'var(--color-primary, #2563eb)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <FileEarmarkCheck size={22} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <h2
                style={{
                  fontSize: '1.15rem',
                  fontWeight: 700,
                  margin: 0,
                  color: 'var(--text-primary, #0f172a)',
                  fontFamily: 'var(--font-display, inherit)',
                  letterSpacing: '-0.01em',
                }}
              >
                {isReceivable ? 'Đối chiếu công nợ khách hàng' : isTransporter ? 'Đối chiếu công nợ đơn vị vận chuyển' : 'Đối chiếu công nợ nhà cung cấp'}
              </h2>
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 'var(--radius-sm, 4px)',
                  backgroundColor: isReceivable ? 'rgba(37, 99, 235, 0.1)' : 'rgba(217, 119, 6, 0.1)',
                  color: isReceivable ? 'var(--color-primary, #2563eb)' : '#d97706',
                  border: isReceivable ? '1px solid rgba(37, 99, 235, 0.2)' : '1px solid rgba(217, 119, 6, 0.2)',
                  textTransform: 'uppercase',
                }}
              >
                {isReceivable ? 'Khách hàng phải thu' : isTransporter ? 'Phải trả đơn vị vận chuyển' : 'Phải trả nhà cung cấp'}
              </span>
            </div>
            <div
              style={{
                fontSize: '0.8125rem',
                color: 'var(--text-secondary, #64748b)',
                marginTop: '2px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
              }}
            >
              <span>
                {isReceivable ? 'Khách hàng' : isTransporter ? 'Đơn vị vận chuyển' : 'Nhà cung cấp'}:{' '}
                <strong style={{ color: 'var(--text-primary, #0f172a)' }}>{partnerDisplayName}</strong>
              </span>
              <span>•</span>
              <span>
                Mã HĐ/CT: <strong style={{ color: 'var(--color-primary, #2563eb)' }}>{debt.code || debt.referenceId || '---'}</strong>
              </span>
              {debt.contractValue ? (
                <>
                  <span>•</span>
                  <span>
                    Giá trị HĐ: <strong>{Number(debt.contractValue).toLocaleString('vi-VN')} đ</strong>
                  </span>
                </>
              ) : null}
            </div>
          </div>
        </div>

        {/* Nút hành động góc phải Top Bar */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button
            type="button"
            onClick={handlePrintReconciliation}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 16px',
              borderRadius: 'var(--radius-md, 6px)',
              border: '1px solid var(--border-default, #cbd5e1)',
              backgroundColor: 'var(--bg-surface-1, #ffffff)',
              color: 'var(--color-primary, #2563eb)',
              fontSize: '0.8125rem',
              fontWeight: 600,
              cursor: 'pointer',
              boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
              transition: 'all 0.15s ease',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--bg-surface-2, #f8fafc)';
              e.currentTarget.style.borderColor = 'var(--color-primary, #2563eb)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--bg-surface-1, #ffffff)';
              e.currentTarget.style.borderColor = 'var(--border-default, #cbd5e1)';
            }}
            title="Xem trước và in biên bản đối chiếu công nợ A4"
          >
            <Printer size={15} />
            <span>In biên bản</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            style={{
              width: '36px',
              height: '36px',
              borderRadius: 'var(--radius-md, 8px)',
              border: '1px solid var(--border-default, #cbd5e1)',
              backgroundColor: 'var(--bg-surface-1, #ffffff)',
              color: 'var(--text-secondary, #64748b)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.15s ease',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--bg-surface-2, #f8fafc)';
              e.currentTarget.style.color = 'var(--text-primary, #0f172a)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--bg-surface-1, #ffffff)';
              e.currentTarget.style.color = 'var(--text-secondary, #64748b)';
            }}
            title="Đóng modal đối chiếu"
          >
            <X size={20} />
          </button>
        </div>
      </div>

      {/* CONTENT WRAPPER */}
      <div
        style={{
          flex: '1 1 0%',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          overflow: 'hidden',
          padding: '8px',
          backgroundColor: '#f8fafc',
          minHeight: 0,
        }}
      >
        {/* 4 KPI METRIC CARDS */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            gap: '8px',
            flexShrink: 0,
          }}
        >
          {/* Card 1: Dư nợ đầu kỳ */}
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '10px',
              padding: '12px 16px',
              border: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
            }}
          >
            <div>
              <span style={{ fontSize: '0.7rem', textTransform: 'uppercase', fontWeight: 700, color: '#64748b', letterSpacing: '0.04em' }}>
                Dư nợ đầu kỳ
              </span>
              <h4 style={{ margin: '4px 0 0 0', fontSize: '1.25rem', fontWeight: 800, color: '#1e293b' }}>
                {formatCurrency(totals.openingBalance)} đ
              </h4>
            </div>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '50%',
                backgroundColor: '#f1f5f9',
                color: '#64748b',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Calendar2Week size={18} />
            </div>
          </div>

          {/* Card 2: Phát sinh tăng */}
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '10px',
              padding: '12px 16px',
              border: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
            }}
          >
            <div>
              <span style={{ fontSize: '0.7rem', textTransform: 'uppercase', fontWeight: 700, color: '#64748b', letterSpacing: '0.04em' }}>
                Phát sinh tăng
              </span>
              <h4 style={{ margin: '4px 0 0 0', fontSize: '1.25rem', fontWeight: 800, color: '#1d4ed8' }}>
                {formatCurrency(totals.increase)} đ
              </h4>
            </div>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '50%',
                backgroundColor: '#eff6ff',
                color: '#1d4ed8',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <PlusLg size={18} />
            </div>
          </div>

          {/* Card 3: Phát sinh giảm */}
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '10px',
              padding: '12px 16px',
              border: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
            }}
          >
            <div>
              <span style={{ fontSize: '0.7rem', textTransform: 'uppercase', fontWeight: 700, color: '#64748b', letterSpacing: '0.04em' }}>
                Phát sinh giảm
              </span>
              <h4 style={{ margin: '4px 0 0 0', fontSize: '1.25rem', fontWeight: 800, color: '#059669' }}>
                {formatCurrency(totals.decrease)} đ
              </h4>
            </div>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '50%',
                backgroundColor: '#ecfdf5',
                color: '#059669',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <DashLg size={18} />
            </div>
          </div>

          {/* Card 4: Dư nợ cuối kỳ */}
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '10px',
              padding: '12px 16px',
              border: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
            }}
          >
            <div>
              <span style={{ fontSize: '0.7rem', textTransform: 'uppercase', fontWeight: 700, color: '#64748b', letterSpacing: '0.04em' }}>
                Dư nợ cuối kỳ
              </span>
              <h4 style={{ margin: '4px 0 0 0', fontSize: '1.25rem', fontWeight: 800, color: currentRemaining > 0 ? '#dc2626' : '#059669' }}>
                {formatCurrency(currentRemaining)} đ
              </h4>
            </div>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '50%',
                backgroundColor: currentRemaining > 0 ? '#fef2f2' : '#ecfdf5',
                color: currentRemaining > 0 ? '#dc2626' : '#059669',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Wallet2 size={18} />
            </div>
          </div>
        </div>

        {/* MAIN LEDGER TABLE */}
        <div
          style={{
            flex: '1 1 0%',
            backgroundColor: '#ffffff',
            borderRadius: '12px',
            border: '1px solid #e2e8f0',
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            minHeight: 0,
          }}
        >
          {/* Header + Date Filters */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '12px',
              flexWrap: 'wrap',
              gap: '8px',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, color: '#0f172a', fontSize: '0.92rem' }}>
                <ListTask size={18} style={{ color: '#1d4ed8' }} />
                <span>Sổ chi tiết công nợ phát sinh</span>
              </div>

              {/* LỰA CHỌN CHẾ ĐỘ XEM: THEO THỜI GIAN HOẶC NHÓM THEO ĐỢT NỢ */}
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  backgroundColor: '#f1f5f9',
                  padding: '3px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  gap: '2px',
                }}
              >
                <button
                  type="button"
                  onClick={() => setViewMode('timeline')}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    border: 'none',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    backgroundColor: viewMode === 'timeline' ? '#ffffff' : 'transparent',
                    color: viewMode === 'timeline' ? '#1d4ed8' : '#64748b',
                    boxShadow: viewMode === 'timeline' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    transition: 'all 0.15s ease',
                  }}
                  title="Xem danh sách giao dịch theo dòng thời gian kế toán"
                >
                  <ClockHistory size={13} />
                  <span>Theo thời gian</span>
                </button>

                <button
                  type="button"
                  onClick={() => setViewMode('by_stage')}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    border: 'none',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    backgroundColor: viewMode === 'by_stage' ? '#ffffff' : 'transparent',
                    color: viewMode === 'by_stage' ? '#1d4ed8' : '#64748b',
                    boxShadow: viewMode === 'by_stage' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    transition: 'all 0.15s ease',
                  }}
                  title="Gom nhóm các phiếu thu/chi trực thuộc từng đợt nợ hợp đồng"
                >
                  <Folder2Open size={13} />
                  <span>Nhóm theo đợt nợ</span>
                </button>
              </div>

              {viewMode === 'by_stage' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <button
                    type="button"
                    onClick={handleExpandAll}
                    style={{
                      background: '#ffffff',
                      border: '1px solid #cbd5e1',
                      borderRadius: '6px',
                      padding: '3px 8px',
                      fontSize: '0.7rem',
                      fontWeight: 600,
                      color: '#334155',
                      cursor: 'pointer',
                    }}
                  >
                    Mở rộng tất cả
                  </button>
                  <button
                    type="button"
                    onClick={handleCollapseAll}
                    style={{
                      background: '#ffffff',
                      border: '1px solid #cbd5e1',
                      borderRadius: '6px',
                      padding: '3px 8px',
                      fontSize: '0.7rem',
                      fontWeight: 600,
                      color: '#334155',
                      cursor: 'pointer',
                    }}
                  >
                    Thu gọn tất cả
                  </button>
                </div>
              )}
            </div>

            {/* DATE RANGE FILTERS */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <input
                type="datetime-local"
                step="1"
                style={{
                  padding: '4px 8px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.75rem',
                  width: '185px',
                }}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                title="Từ ngày"
              />
              <span style={{ fontSize: '0.75rem', color: '#64748b' }}>đến</span>
              <input
                type="datetime-local"
                step="1"
                style={{
                  padding: '4px 8px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.75rem',
                  width: '185px',
                }}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                title="Đến ngày"
              />
              {(startDate || endDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setStartDate('');
                    setEndDate('');
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#dc2626',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    padding: '2px 4px',
                  }}
                >
                  Xóa lọc
                </button>
              )}
            </div>
          </div>

          {/* LEDGER TABLE */}
          <div style={{ flex: '1 1 0%', overflow: 'auto', minHeight: 0, border: '1px solid #e2e8f0', borderRadius: '8px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.8rem', tableLayout: 'fixed' }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: '#f8fafc' }}>
                <tr style={{ borderBottom: '1px solid #cbd5e1', fontSize: '0.72rem', textTransform: 'uppercase', color: '#475569', fontWeight: 800 }}>
                  <th style={{ padding: '8px 10px', width: '135px', textAlign: 'left', verticalAlign: 'middle' }}>Thời gian</th>
                  <th style={{ padding: '8px 10px', width: '175px', textAlign: 'left', verticalAlign: 'middle' }}>Số CT</th>
                  <th style={{ padding: '8px 10px', textAlign: 'left', verticalAlign: 'middle' }}>Diễn giải / Loại giao dịch</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right', width: '120px', verticalAlign: 'middle' }}>Phát sinh tăng</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right', width: '120px', verticalAlign: 'middle' }}>Phát sinh giảm</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right', width: '130px', verticalAlign: 'middle' }}>Dư nợ lũy kế</th>
                </tr>
              </thead>
              <tbody>
                {/* Hàng tổng phát sinh trong kỳ */}
                <tr style={{ backgroundColor: '#f1f5f9', borderBottom: '1px solid #cbd5e1', fontWeight: 800 }}>
                  <td colSpan={3} style={{ padding: '7px 10px', textTransform: 'uppercase', fontSize: '0.72rem', color: '#0f172a', verticalAlign: 'middle' }}>
                    Tổng phát sinh trong kỳ
                  </td>
                  <td style={{ padding: '7px 10px', textAlign: 'right', color: '#1d4ed8', fontWeight: 800, verticalAlign: 'middle' }}>
                    {totals.increase > 0 ? formatCurrency(totals.increase) : '-'}
                  </td>
                  <td style={{ padding: '7px 10px', textAlign: 'right', color: '#059669', fontWeight: 800, verticalAlign: 'middle' }}>
                    {totals.decrease > 0 ? formatCurrency(totals.decrease) : '-'}
                  </td>
                  <td style={{ padding: '7px 10px', textAlign: 'right', color: '#dc2626', fontWeight: 800, verticalAlign: 'middle' }}>
                    {formatCurrency(currentRemaining)}
                  </td>
                </tr>

                {paginatedTransactions.map((tx: any, idx: number) => {
                  const isOpening = tx.id === 'OPENING_BALANCE';
                  const isStageMain = tx.isStageMain;
                  const isStagePayment = tx.isStagePayment;
                  const isReceipt = tx.type.includes('Phiếu thu') || tx.type.includes('Phiếu chi');

                  let displayDate = tx.date;
                  try {
                    if (tx.date) {
                      const d = new Date(tx.date);
                      if (!isNaN(d.getTime())) {
                        displayDate = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} ${String(
                          d.getDate()
                        ).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
                      }
                    }
                  } catch (e) { }

                  // ── CHẾ ĐỘ 1: NHÓM THEO ĐỢT CÔNG NỢ (BY STAGE) ──
                  if (viewMode === 'by_stage') {
                    if (isStageMain) {
                      const hasPayments = tx.paymentCount > 0;
                      const isCollapsed = collapsedStages[tx.stageCode];
                      const cleanedNote = cleanTransactionNote(tx.note, partnerDisplayName, debt.customerPhone || debt.phone, tx.type);
                      const itemsCount =
                        isTransporter || String(tx.ref || '').endsWith('-VC')
                          ? 0
                          : (Array.isArray(tx.rawEntry?.items) && tx.rawEntry.items.length > 0 ? tx.rawEntry.items.length : 0) || orderItemsMap[tx.ref]?.length || 0;

                      return (
                        <tr
                          key={tx.id || idx}
                          onClick={() => handleRowClick(tx)}
                          title="Bấm để xem chi tiết khoản nợ và danh sách hàng hoá"
                          style={{
                            borderBottom: '1px solid #e2e8f0',
                            backgroundColor: '#f8fafc',
                            borderTop: idx > 0 ? '1px solid #e2e8f0' : 'none',
                            cursor: 'pointer',
                            transition: 'background-color 0.15s ease',
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                        >
                          <td style={{ padding: '8px 10px', color: '#475569', fontSize: '0.78rem', fontWeight: 600, whiteSpace: 'nowrap', verticalAlign: 'middle', lineHeight: '1.4' }}>
                            {displayDate}
                          </td>
                          <td style={{ padding: '8px 10px', fontWeight: 800, color: '#1e40af', whiteSpace: 'nowrap', verticalAlign: 'middle', fontSize: '0.78rem', lineHeight: '1.4' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              {hasPayments && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleCollapseStage(tx.stageCode);
                                  }}
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    padding: 0,
                                    cursor: 'pointer',
                                    color: '#2563eb',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                  }}
                                  title={isCollapsed ? 'Mở rộng các phiếu thu của đợt này' : 'Thu gọn các phiếu thu của đợt này'}
                                >
                                  {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                                </button>
                              )}
                              <span style={{ textDecoration: 'underline', textDecorationColor: '#93c5fd' }}>{tx.ref}</span>
                            </div>
                          </td>
                          <td style={{ padding: '8px 10px', verticalAlign: 'middle', maxWidth: 0 }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'nowrap', minWidth: 0 }}>
                                <span
                                  style={{
                                    display: 'inline-block',
                                    padding: '1px 6px',
                                    borderRadius: '3px',
                                    fontSize: '0.675rem',
                                    fontWeight: 700,
                                    width: 'fit-content',
                                    flexShrink: 0,
                                    whiteSpace: 'nowrap',
                                    backgroundColor: '#eff6ff',
                                    color: '#1d4ed8',
                                    border: '1px solid #bfdbfe',
                                  }}
                                >
                                  {stripParentheses(tx.type)}
                                </span>
                                <span
                                  className="truncate"
                                  title={cleanedNote}
                                  style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.8rem', minWidth: 0 }}
                                >
                                  {cleanedNote}
                                </span>
                                {itemsCount > 0 && (
                                  <span
                                    style={{
                                      padding: '1px 6px',
                                      borderRadius: '4px',
                                      fontSize: '0.675rem',
                                      fontWeight: 600,
                                      flexShrink: 0,
                                      whiteSpace: 'nowrap',
                                      backgroundColor: '#f1f5f9',
                                      color: '#0369a1',
                                      border: '1px solid #bae6fd',
                                    }}
                                  >
                                    📦 {itemsCount} sản phẩm
                                  </span>
                                )}
                              </div>

                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.7rem' }}>
                                <span
                                  style={{
                                    padding: '1px 7px',
                                    borderRadius: '9999px',
                                    fontWeight: 700,
                                    backgroundColor: tx.stageRemaining <= 0 ? '#ecfdf5' : tx.stagePaid > 0 ? '#eff6ff' : '#f8fafc',
                                    color: tx.stageRemaining <= 0 ? '#059669' : tx.stagePaid > 0 ? '#1d4ed8' : '#64748b',
                                    border: `1px solid ${tx.stageRemaining <= 0 ? '#a7f3d0' : tx.stagePaid > 0 ? '#bfdbfe' : '#cbd5e1'}`,
                                  }}
                                >
                                  {tx.stageRemaining <= 0
                                    ? '✓ Đã thu đủ 100%'
                                    : tx.stagePaid > 0
                                      ? `Đã thu ${formatCurrency(tx.stagePaid)} đ • Còn nợ ${formatCurrency(tx.stageRemaining)} đ`
                                      : 'Chưa phát sinh thu'}
                                </span>
                                {hasPayments ? (
                                  <span style={{ color: '#059669', fontWeight: 600 }}>
                                    • {tx.paymentCount} phiếu thu liên kết
                                  </span>
                                ) : (
                                  <span style={{ color: '#94a3b8' }}>• 0 phiếu thu</span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#1d4ed8', verticalAlign: 'middle', fontSize: '0.78rem' }}>
                            {tx.increase > 0 ? formatCurrency(tx.increase) : '-'}
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#059669', verticalAlign: 'middle', fontSize: '0.78rem' }}>
                            {tx.decrease > 0 ? formatCurrency(tx.decrease) : '-'}
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: '#0f172a', verticalAlign: 'middle', fontSize: '0.78rem' }}>
                            {formatCurrency(tx.balance)}
                          </td>
                        </tr>
                      );
                    }

                    if (isStagePayment) {
                      const cleanedNote = cleanTransactionNote(tx.note, partnerDisplayName, debt.customerPhone || debt.phone, tx.type);
                      const isReturnDeduction = tx.isReturn || tx.type === 'Giảm trừ nợ' || String(tx.type || '').includes('Giảm trừ');
                      const itemsCount = isReturnDeduction
                        ? ((Array.isArray(tx.rawPayment?.items) && tx.rawPayment.items.length > 0 ? tx.rawPayment.items.length : 0) || orderItemsMap[tx.ref]?.length || 0)
                        : 0;

                      return (
                        <tr
                          key={tx.id || idx}
                          onClick={() => handleRowClick(tx)}
                          title="Bấm để xem chi tiết chứng từ và danh sách hàng hoá"
                          style={{
                            borderBottom: '1px dashed #e2e8f0',
                            backgroundColor: '#f0fdf4',
                            cursor: 'pointer',
                            transition: 'background-color 0.15s ease',
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#dcfce7')}
                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#f0fdf4')}
                        >
                          <td style={{ padding: '8px 10px', paddingLeft: '24px', color: '#059669', fontSize: '0.78rem', fontWeight: 600, whiteSpace: 'nowrap', verticalAlign: 'middle', lineHeight: '1.4' }}>
                            <span style={{ color: '#10b981', marginRight: '5px', fontWeight: 800 }}>↳</span>
                            {displayDate}
                          </td>
                          <td style={{ padding: '8px 10px', paddingLeft: '24px', fontWeight: 700, color: '#059669', whiteSpace: 'nowrap', verticalAlign: 'middle', fontSize: '0.78rem', lineHeight: '1.4' }}>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenVoucherModal(tx);
                              }}
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: 0,
                                margin: 0,
                                color: '#059669',
                                fontWeight: 700,
                                cursor: 'pointer',
                                textDecoration: 'underline',
                                display: 'inline-flex',
                                alignItems: 'center',
                                verticalAlign: 'middle',
                                gap: '4px',
                                fontSize: '0.78rem',
                                lineHeight: '1.4',
                              }}
                              title={`Xem và in chi tiết ${tx.ref}`}
                            >
                              <Printer size={12} />
                              <span>{tx.ref}</span>
                            </button>
                          </td>
                          <td style={{ padding: '8px 10px', paddingLeft: '24px', verticalAlign: 'middle', maxWidth: 0 }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'nowrap', minWidth: 0 }}>
                                {(() => {
                                  const isReturnDeduction = tx.isReturn || tx.type === 'Giảm trừ nợ' || String(tx.type || '').includes('Giảm trừ');
                                  const isReconTx = tx.isReconciliation || tx.type === 'Đối soát';
                                  const isAdjTx = Boolean(tx.isNonCashAdjustment);
                                  return (
                                    <span
                                      style={{
                                        display: 'inline-block',
                                        padding: '1px 6px',
                                        borderRadius: '3px',
                                        fontSize: '0.675rem',
                                        fontWeight: 700,
                                        width: 'fit-content',
                                        flexShrink: 0,
                                        whiteSpace: 'nowrap',
                                        backgroundColor: isReconTx ? '#f5f3ff' : isAdjTx ? '#eff6ff' : isReturnDeduction ? '#fef3c7' : '#dcfce7',
                                        color: isReconTx ? '#6d28d9' : isAdjTx ? '#1d4ed8' : isReturnDeduction ? '#b45309' : '#15803d',
                                        border: `1px solid ${isReconTx ? '#ddd6fe' : isAdjTx ? '#bfdbfe' : isReturnDeduction ? '#fde68a' : '#86efac'}`,
                                      }}
                                    >
                                      {stripParentheses(tx.type)}
                                    </span>
                                  );
                                })()}
                                <span
                                  className="truncate"
                                  title={cleanedNote}
                                  style={{ color: (tx.isReturn || String(tx.type || '').includes('Giảm trừ')) ? '#b45309' : '#166534', fontSize: '0.78rem', fontWeight: 600, minWidth: 0 }}
                                >
                                  {cleanedNote}
                                </span>
                                {itemsCount > 0 && isReturnDeduction && (
                                  <span
                                    style={{
                                      padding: '1px 6px',
                                      borderRadius: '4px',
                                      fontSize: '0.675rem',
                                      fontWeight: 600,
                                      flexShrink: 0,
                                      whiteSpace: 'nowrap',
                                      backgroundColor: '#fffbeb',
                                      color: '#b45309',
                                      border: '1px solid #fde68a',
                                    }}
                                  >
                                    📦 {itemsCount} sản phẩm
                                  </span>
                                )}
                              </div>
                              {tx.rawPayment?.method && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingLeft: '4px' }}>
                                  <span style={{ fontSize: '0.675rem', color: '#64748b', fontStyle: 'italic' }}>
                                    Phương thức: {tx.rawPayment.method}
                                    {tx.rawPayment?.debitAccount && tx.rawPayment?.creditAccount
                                      ? ` • Nợ ${tx.rawPayment.debitAccount} / Có ${tx.rawPayment.creditAccount}`
                                      : ''}
                                  </span>
                                  {tx.isNonCashAdjustment && (
                                    <button
                                      type="button"
                                      onClick={async (e) => {
                                        e.stopPropagation();
                                        if (!window.confirm(`Xóa chứng từ ${tx.ref} và hoàn tác công nợ?`)) return;
                                        try {
                                          const url = isReceivable
                                            ? `/api/debts/receipts/${encodeURIComponent(tx.ref)}`
                                            : `/api/debts/payables/${encodeURIComponent(debt.id)}/adjustments/${encodeURIComponent(tx.ref)}`;
                                          const res = await fetch(url, {
                                            method: 'DELETE',
                                            headers: { 'Content-Type': 'application/json' },
                                            body: JSON.stringify({ parentId: debt.id, parentCode: debt.code, entryId: tx.rawPayment?.id }),
                                          });
                                          if (res.ok) {
                                            window.dispatchEvent(new CustomEvent('seajong_finance_updated'));
                                            onClose();
                                          }
                                        } catch {}
                                      }}
                                      style={{
                                        border: 'none',
                                        background: 'transparent',
                                        color: '#dc2626',
                                        fontSize: '0.675rem',
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        padding: 0,
                                      }}
                                    >
                                      Hoàn tác / Xóa
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#1d4ed8', verticalAlign: 'middle', fontSize: '0.78rem' }}>
                            {tx.increase > 0 ? formatCurrency(tx.increase) : '-'}
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: (tx.isReturn || String(tx.type || '').includes('Giảm trừ')) ? '#d97706' : '#059669', verticalAlign: 'middle', fontSize: '0.78rem' }}>
                            {tx.decrease > 0 ? formatCurrency(tx.decrease) : '-'}
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: '#0f172a', verticalAlign: 'middle', fontSize: '0.78rem' }}>
                            {formatCurrency(tx.balance)}
                          </td>
                        </tr>
                      );
                    }
                  }

                  // ── CHẾ ĐỘ 2: THEO TRÌNH TỰ THỜI GIAN (TIMELINE) HOẶC DÒNG ĐẦU KỲ ──
                  const isMain = tx.type.includes('Bán hàng') || tx.type.includes('Mua hàng') || tx.type.includes('Vận chuyển');
                  const isReturnDeduction = tx.isReturn || tx.type === 'Giảm trừ nợ' || String(tx.type || '').includes('Giảm trừ');
                  const cleanedNote = cleanTransactionNote(tx.note, partnerDisplayName, debt.customerPhone || debt.phone, tx.type);
                  const itemsCount =
                    isTransporter || String(tx.ref || '').endsWith('-VC')
                      ? 0
                      : isMain
                        ? ((Array.isArray(tx.rawEntry?.items) && tx.rawEntry.items.length > 0 ? tx.rawEntry.items.length : 0) || orderItemsMap[tx.ref]?.length || 0)
                        : isReturnDeduction
                          ? ((Array.isArray(tx.rawPayment?.items) && tx.rawPayment.items.length > 0 ? tx.rawPayment.items.length : 0) || orderItemsMap[tx.ref]?.length || 0)
                          : 0;

                  return (
                    <tr
                      key={tx.id || idx}
                      onClick={() => !isOpening && handleRowClick(tx)}
                      title={isOpening ? '' : 'Bấm để xem chi tiết chứng từ và danh sách hàng hoá'}
                      style={{
                        borderBottom: '1px solid #f1f5f9',
                        backgroundColor: isOpening ? '#fafafa' : '#ffffff',
                        cursor: isOpening ? 'default' : 'pointer',
                        transition: 'background-color 0.15s ease',
                      }}
                      onMouseEnter={(e) => {
                        if (!isOpening) e.currentTarget.style.backgroundColor = '#f8fafc';
                      }}
                      onMouseLeave={(e) => {
                        if (!isOpening) e.currentTarget.style.backgroundColor = '#ffffff';
                      }}
                    >
                      <td style={{ padding: '8px 10px', color: '#475569', fontSize: '0.78rem', whiteSpace: 'nowrap', verticalAlign: 'middle', lineHeight: '1.4' }}>
                        {displayDate}
                      </td>
                      <td style={{ padding: '8px 10px', fontWeight: 700, color: '#1e40af', whiteSpace: 'nowrap', verticalAlign: 'middle', fontSize: '0.78rem', lineHeight: '1.4' }}>
                        {isReceipt ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenVoucherModal(tx);
                            }}
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: 0,
                              margin: 0,
                              color: '#1d4ed8',
                              fontWeight: 700,
                              cursor: 'pointer',
                              textDecoration: 'underline',
                              display: 'inline-flex',
                              alignItems: 'center',
                              verticalAlign: 'middle',
                              gap: '4px',
                              fontSize: '0.78rem',
                              lineHeight: '1.4',
                            }}
                            title={`Xem và in chi tiết ${tx.ref}`}
                          >
                            <span>{tx.ref}</span>
                          </button>
                        ) : (
                          <span style={{ display: 'inline-block', verticalAlign: 'middle', textDecoration: isOpening ? 'none' : 'underline', textDecorationColor: '#bfdbfe' }}>
                            {tx.ref}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '8px 10px', verticalAlign: 'middle', maxWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'nowrap', minWidth: 0 }}>
                          {(() => {
                            const isReturnDeduction = tx.isReturn || tx.type === 'Giảm trừ nợ' || String(tx.type || '').includes('Giảm trừ');
                            const isReconTx = tx.isReconciliation || tx.type === 'Đối soát';
                            return (
                              <span
                                style={{
                                  display: 'inline-block',
                                  padding: '1px 6px',
                                  borderRadius: '3px',
                                  fontSize: '0.675rem',
                                  fontWeight: 700,
                                  width: 'fit-content',
                                  flexShrink: 0,
                                  whiteSpace: 'nowrap',
                                  backgroundColor: isOpening ? '#f1f5f9' : isMain ? '#eff6ff' : isReconTx ? '#f5f3ff' : isReturnDeduction ? '#fef3c7' : isReceipt ? '#ecfdf5' : '#fef2f2',
                                  color: isOpening ? '#475569' : isMain ? '#1d4ed8' : isReconTx ? '#6d28d9' : isReturnDeduction ? '#b45309' : isReceipt ? '#059669' : '#dc2626',
                                  border: `1px solid ${isOpening ? '#cbd5e1' : isMain ? '#bfdbfe' : isReconTx ? '#ddd6fe' : isReturnDeduction ? '#fde68a' : isReceipt ? '#a7f3d0' : '#fecaca'}`,
                                }}
                              >
                                {stripParentheses(tx.type)}
                              </span>
                            );
                          })()}
                          <span
                            className="truncate"
                            title={cleanedNote}
                            style={{ color: '#334155', fontSize: '0.78rem', fontWeight: 500, minWidth: 0 }}
                          >
                            {cleanedNote}
                          </span>
                          {itemsCount > 0 && (isMain || isReturnDeduction) && (
                            <span
                              style={{
                                padding: '1px 6px',
                                borderRadius: '4px',
                                fontSize: '0.675rem',
                                fontWeight: 600,
                                flexShrink: 0,
                                whiteSpace: 'nowrap',
                                backgroundColor: isMain ? '#eff6ff' : '#fffbeb',
                                color: isMain ? '#0369a1' : '#b45309',
                                border: `1px solid ${isMain ? '#bae6fd' : '#fde68a'}`,
                              }}
                            >
                              📦 {itemsCount} sản phẩm
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#1d4ed8', verticalAlign: 'middle', fontSize: '0.78rem' }}>
                        {tx.increase > 0 ? formatCurrency(tx.increase) : '-'}
                      </td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: (tx.isReturn || String(tx.type || '').includes('Giảm trừ')) ? '#d97706' : '#059669', verticalAlign: 'middle', fontSize: '0.78rem' }}>
                        {tx.decrease > 0 ? formatCurrency(tx.decrease) : '-'}
                      </td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: '#0f172a', verticalAlign: 'middle', fontSize: '0.78rem' }}>
                        {formatCurrency(tx.balance)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination Component */}
          <div
            style={{
              marginTop: '8px',
              flexShrink: 0,
            }}
          >
            <Pagination
              currentPage={currentPage}
              totalItems={allDisplayTransactions.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(newSize) => {
                setPageSize(newSize);
                setCurrentPage(1);
              }}
              pageSizeOptions={[5, 10, 20, 50]}
              style={{
                padding: '4px 0 0 0',
                backgroundColor: 'transparent',
                borderTop: 'none',
              }}
            />
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* 4. MODAL XEM TRƯỚC VÀ IN BIÊN BẢN ĐỐI CHIẾU CÔNG NỢ (A4) */}
      {/* ========================================================= */}
      {isPrintPreviewOpen && (
        <PrintPreview
          isOpen={isPrintPreviewOpen}
          onClose={() => setIsPrintPreviewOpen(false)}
          defaultPaperSize="A4"
          defaultOrientation="portrait"
          documentTitle="BIÊN BẢN ĐỐI CHIẾU CÔNG NỢ"
          documentCode={debt.code || debt.referenceId || `ĐC-${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, '0')}${String(new Date().getDate()).padStart(2, '0')}`}
          date={`${new Date().getDate()} tháng ${new Date().getMonth() + 1} năm ${new Date().getFullYear()}`}
          department="Phòng Kế toán - Tài chính"
          author="Lê Công Vụ"
          performerName="Lê Công Vụ"
          performerRole="Giám đốc / Đại diện tài chính"
          supervisorName={defaultRepresentative}
          supervisorRole={defaultRole}
          customerName={partnerDisplayName}
          customerAddress={debt.customerAddress || debt.supplierAddress || debt.address || 'Khu vực hoạt động kinh doanh'}
          projectName={debt.projectName || debt.code}
          sidebarTitle="Cấu hình biên bản đối chiếu"
          sidebarContent={({
            title,
            setTitle,
            docDate,
            setDocDate,
            performerName,
            setPerformerName,
            performerRole,
            setPerformerRole,
            supervisorName,
            setSupervisorName,
            supervisorRole,
            setSupervisorRole,
          }) => (
            <>
              {/* KHỐI 1: THÔNG TIN BIÊN BẢN */}
              <div className="print-sidebar-section">
                <div className="print-sidebar-section-title">
                  <FileText size={14} />
                  <span>Thông tin biên bản</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        color: 'var(--text-secondary, #475569)',
                        marginBottom: '6px',
                      }}
                    >
                      Mẫu biểu in
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                      {[
                        { mode: 'reconciliation' as const, label: 'Biên bản đối chiếu công nợ', value: 'BIÊN BẢN ĐỐI CHIẾU CÔNG NỢ' },
                        { mode: 'confirmation' as const, label: 'Biên bản xác nhận công nợ', value: 'BIÊN BẢN XÁC NHẬN CÔNG NỢ' },
                        { mode: 'ledger' as const, label: 'Sổ chi tiết công nợ khách hàng', value: 'SỔ CHI TIẾT CÔNG NỢ KHÁCH HÀNG' },
                        { mode: 'items' as const, label: 'Chi tiết hàng hoá phát sinh', value: 'CHI TIẾT HÀNG HOÁ PHÁT SINH' },
                      ].map((opt) => {
                        const isChecked = printTemplateMode === opt.mode;
                        return (
                          <label
                            key={opt.mode}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '8px',
                              padding: '6px 9px',
                              borderRadius: '7px',
                              border: isChecked ? '1px solid #0284c7' : '1px solid #e2e8f0',
                              backgroundColor: isChecked ? '#f0f9ff' : '#ffffff',
                              cursor: 'pointer',
                              fontSize: '0.76rem',
                              fontWeight: isChecked ? 600 : 500,
                              color: isChecked ? '#0369a1' : '#334155',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            <input
                              type="radio"
                              name="debt-reconciliation-title-preset"
                              checked={isChecked}
                              onChange={() => {
                                setPrintTemplateMode(opt.mode);
                                setTitle(opt.value);
                              }}
                              style={{ margin: 0, accentColor: '#0284c7', cursor: 'pointer' }}
                            />
                            <span>{opt.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                  <Input
                    label="Ngày lập biên bản"
                    value={docDate}
                    onChange={(e) => setDocDate(e.target.value)}
                    placeholder="Ví dụ: 23 tháng 10 năm 2026"
                  />
                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        color: 'var(--text-secondary, #475569)',
                        marginBottom: '6px',
                      }}
                    >
                      Thứ tự sắp xếp giao dịch
                    </label>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: '4px',
                        padding: '3px',
                        backgroundColor: 'var(--bg-surface-2, #f1f5f9)',
                        borderRadius: '8px',
                        border: '1px solid var(--border-default, #e2e8f0)',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setPrintSortOrder('asc')}
                        style={{
                          padding: '6px 8px',
                          borderRadius: '6px',
                          border: 'none',
                          fontSize: '0.73rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                          textAlign: 'center',
                          lineHeight: 1.25,
                          backgroundColor: printSortOrder === 'asc' ? '#ffffff' : 'transparent',
                          color: printSortOrder === 'asc' ? '#1d4ed8' : '#64748b',
                          boxShadow: printSortOrder === 'asc' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        Cũ → Mới
                        <div style={{ fontSize: '0.65rem', fontWeight: 500, opacity: 0.8 }}>
                          Đầu kỳ trên
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPrintSortOrder('desc')}
                        style={{
                          padding: '6px 8px',
                          borderRadius: '6px',
                          border: 'none',
                          fontSize: '0.73rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                          textAlign: 'center',
                          lineHeight: 1.25,
                          backgroundColor: printSortOrder === 'desc' ? '#ffffff' : 'transparent',
                          color: printSortOrder === 'desc' ? '#1d4ed8' : '#64748b',
                          boxShadow: printSortOrder === 'desc' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        Mới → Cũ
                        <div style={{ fontSize: '0.65rem', fontWeight: 500, opacity: 0.8 }}>
                          Đầu kỳ dưới
                        </div>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* KHỐI 2: ĐẠI DIỆN BÊN A (DECO DOOR) */}
              <div className="print-sidebar-section">
                <div className="print-sidebar-section-title">
                  <Building size={14} />
                  <span>Đại diện Bên A (Seajong)</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <Input
                    label="Họ và tên người đại diện"
                    value={performerName}
                    onChange={(e) => setPerformerName(e.target.value)}
                    placeholder="Họ tên người đại diện Bên A..."
                  />
                  <Input
                    label="Chức danh / Chức vụ"
                    value={performerRole}
                    onChange={(e) => setPerformerRole(e.target.value)}
                    placeholder="Chức vụ..."
                  />
                </div>
              </div>

              {/* KHỐI 3: ĐẠI DIỆN BÊN B (KHÁCH HÀNG / NCC) */}
              <div className="print-sidebar-section">
                <div className="print-sidebar-section-title">
                  <PersonCheck size={14} />
                  <span>Đại diện Bên B ({isReceivable ? 'Khách hàng' : 'Nhà cung cấp'})</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div
                    style={{
                      padding: '8px 10px',
                      backgroundColor: 'var(--bg-surface-2, #f8fafc)',
                      borderRadius: '6px',
                      border: '1px solid var(--border-default, #e2e8f0)',
                      fontSize: '0.78rem',
                    }}
                  >
                    <div style={{ color: 'var(--text-muted, #64748b)', fontSize: '0.7rem', marginBottom: '2px' }}>
                      Đơn vị đối tác:
                    </div>
                    <div style={{ fontWeight: 700, color: 'var(--text-primary, #0f172a)' }}>
                      {partnerDisplayName}
                    </div>
                  </div>
                  <Input
                    label="Họ và tên người đại diện"
                    value={supervisorName}
                    onChange={(e) => setSupervisorName(e.target.value)}
                    placeholder="Họ tên người đại diện Bên B..."
                  />
                  <Input
                    label="Chức danh / Chức vụ"
                    value={supervisorRole}
                    onChange={(e) => setSupervisorRole(e.target.value)}
                    placeholder="Chức vụ..."
                  />
                </div>
              </div>
            </>
          )}
        >
          {(meta) => (
            <>

              {/* Header văn bản: Logo & Tên Cty bên trái, Quốc hiệu tiêu ngữ bên phải */}
              <div
                className="print-doc-header"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  paddingBottom: '14px',
                  borderBottom: '2px solid #003087',
                  gap: '16px',
                }}
              >
                <div
                  className="print-doc-header-left"
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '12px',
                    flex: '1 1 auto',
                    minWidth: 0,
                    maxWidth: '62%',
                  }}
                >
                  {company.logo_url ? (
                    <img
                      src={company.logo_url}
                      alt={company.short_name || 'Logo'}
                      style={{
                        height: '46px',
                        maxHeight: '46px',
                        maxWidth: '110px',
                        objectFit: 'contain',
                        flexShrink: 0,
                        marginTop: '2px',
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: '42px',
                        height: '42px',
                        borderRadius: '6px',
                        backgroundColor: '#003087',
                        color: '#ffffff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontWeight: 900,
                        fontSize: '0.95rem',
                        letterSpacing: '1px',
                        flexShrink: 0,
                        marginTop: '2px',
                      }}
                    >
                      DCD
                    </div>
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      className="print-company-name"
                      style={{
                        fontSize: '0.82rem',
                        fontWeight: 800,
                        textTransform: 'uppercase',
                        color: '#003087',
                        lineHeight: 1.25,
                        wordBreak: 'break-word',
                      }}
                    >
                      {company.company_name || 'CÔNG TY CỔ PHẦN SEAJONG VIỆT NAM'}
                    </div>
                    <div
                      className="print-company-branch"
                      style={{
                        fontSize: '0.71rem',
                        fontWeight: 400,
                        color: '#475569',
                        marginTop: '3px',
                        lineHeight: 1.35,
                        wordBreak: 'break-word',
                        overflowWrap: 'break-word',
                        whiteSpace: 'normal',
                      }}
                    >
                      Địa chỉ: {company.address || 'Cụm 4, Xã Sơn Đồng, Thành phố Hà Nội, Việt Nam'}
                    </div>
                    <div
                      className="print-company-sub"
                      style={{
                        fontSize: '0.71rem',
                        fontWeight: 400,
                        color: '#64748b',
                        marginTop: '2px',
                        lineHeight: 1.35,
                        wordBreak: 'break-word',
                        overflowWrap: 'break-word',
                        whiteSpace: 'normal',
                      }}
                    >
                      ĐT: {company.phone || '0931339343'} | Email: {company.email || 'contact@seajong.com'}
                    </div>
                  </div>
                </div>

                <div
                  className="print-doc-header-right"
                  style={{
                    textAlign: 'center',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    flexShrink: 0,
                    width: '38%',
                    maxWidth: '260px',
                    marginLeft: '8px',
                  }}
                >
                  <div
                    style={{
                      fontWeight: 800,
                      fontSize: '0.78rem',
                      textTransform: 'uppercase',
                      color: '#0f172a',
                      letterSpacing: '0.3px',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
                  </div>
                  <div
                    style={{
                      fontSize: '0.74rem',
                      fontStyle: 'italic',
                      fontWeight: 600,
                      color: '#334155',
                      marginTop: '1px',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    Độc lập - Tự do - Hạnh phúc
                  </div>
                  <div
                    style={{
                      margin: '5px auto 0',
                      width: '100px',
                      borderBottom: '1px solid #0f172a',
                    }}
                  />
                </div>
              </div>

              {/* Tiêu đề Biên bản */}
              <div
                style={{
                  textAlign: 'center',
                  margin: '18px 0 14px',
                }}
              >
                <h1
                  style={{
                    fontWeight: 900,
                    margin: '0 0 4px 0',
                    fontSize: '1.25rem',
                    color: '#003087',
                    textTransform: 'uppercase',
                    letterSpacing: '0.8px',
                  }}
                >
                  {meta.title}
                </h1>
                <div
                  style={{
                    fontSize: '0.8rem',
                    fontStyle: 'italic',
                    color: '#475569',
                  }}
                >
                  {printTemplateMode === 'reconciliation'
                    ? `(V/v: Đối chiếu và xác nhận tình hình công nợ đến ngày ${meta.docDate})`
                    : printTemplateMode === 'confirmation'
                      ? `(V/v: Xác nhận số dư công nợ ${startDate && endDate ? `từ ${new Date(startDate).toLocaleDateString('vi-VN')} đến ${new Date(endDate).toLocaleDateString('vi-VN')}` : `đến ngày ${meta.docDate}`})`
                      : printTemplateMode === 'ledger'
                        ? `(V/v: Sổ chi tiết phát sinh công nợ ${startDate && endDate ? `từ ${new Date(startDate).toLocaleDateString('vi-VN')} đến ${new Date(endDate).toLocaleDateString('vi-VN')}` : `đến ngày ${meta.docDate}`})`
                        : `(V/v: Bảng kê chi tiết hàng hoá phát sinh ${startDate && endDate ? `từ ${new Date(startDate).toLocaleDateString('vi-VN')} đến ${new Date(endDate).toLocaleDateString('vi-VN')}` : `đến ngày ${meta.docDate}`})`}
                </div>
              </div>

              {/* Đại diện 2 bên (dùng chung cho cả 4 mẫu biểu) */}
              <div
                style={{
                  fontSize: '0.8rem',
                  lineHeight: 1.6,
                  color: '#1e293b',
                  marginBottom: '12px',
                }}
              >
                <div style={{ marginBottom: '6px', fontStyle: 'italic' }}>
                  Hôm nay, ngày {meta.docDate}, chúng tôi gồm có:
                </div>

                {/* BÊN A */}
                <div
                  style={{
                    padding: '8px 12px',
                    backgroundColor: '#f8fafc',
                    borderRadius: '4px',
                    border: '1px solid #e2e8f0',
                    marginBottom: '8px',
                  }}
                >
                  <div
                    style={{
                      fontWeight: 800,
                      color: '#003087',
                      fontSize: '0.825rem',
                      textTransform: 'uppercase',
                      marginBottom: '4px',
                      wordBreak: 'break-word',
                    }}
                  >
                    BÊN A (BÊN BÁN / ĐƠN VỊ CUNG CẤP): {company.company_name || 'CÔNG TY CỔ PHẦN SEAJONG VIỆT NAM'}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.8fr) minmax(0, 1fr)', gap: '8px', fontSize: '0.78rem', lineHeight: '1.4' }}>
                    <div style={{ wordBreak: 'break-word', overflowWrap: 'break-word' }}>
                      Địa chỉ: {company.address || 'Cụm 4, Xã Sơn Đồng, Thành phố Hà Nội, Việt Nam'}
                    </div>
                    <div style={{ wordBreak: 'break-word', overflowWrap: 'break-word' }}>
                      Điện thoại: <strong>{company.phone || '0346548982'}</strong>
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.8fr) minmax(0, 1fr)', gap: '8px', fontSize: '0.78rem', marginTop: '3px', lineHeight: '1.4' }}>
                    <div style={{ wordBreak: 'break-word' }}>
                      Đại diện: <strong>{meta.performerName || 'Lê Công Vụ'}</strong>
                    </div>
                    <div style={{ wordBreak: 'break-word' }}>
                      Chức vụ: <strong>{meta.performerRole || 'Kế toán trưởng'}</strong>
                    </div>
                  </div>
                </div>

                {/* BÊN B */}
                <div
                  style={{
                    padding: '8px 12px',
                    backgroundColor: '#f8fafc',
                    borderRadius: '4px',
                    border: '1px solid #e2e8f0',
                    marginBottom: '10px',
                  }}
                >
                  <div
                    style={{
                      fontWeight: 800,
                      color: '#0f172a',
                      fontSize: '0.825rem',
                      textTransform: 'uppercase',
                      marginBottom: '4px',
                      wordBreak: 'break-word',
                    }}
                  >
                    BÊN B ({isReceivable ? 'KHÁCH HÀNG' : isTransporter ? 'ĐƠN VỊ VẬN CHUYỂN' : 'NHÀ CUNG CẤP'}): {partnerDisplayName}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.8fr) minmax(0, 1fr)', gap: '8px', fontSize: '0.78rem', lineHeight: '1.4' }}>
                    <div style={{ wordBreak: 'break-word', overflowWrap: 'break-word' }}>
                      Địa chỉ: {debt.customerAddress || debt.supplierAddress || debt.address || 'Khu vực hoạt động kinh doanh'}
                    </div>
                    <div style={{ wordBreak: 'break-word', overflowWrap: 'break-word' }}>
                      Hợp đồng / Mã CT: <strong>{debt.code || debt.referenceId || '---'}</strong>
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.8fr) minmax(0, 1fr)', gap: '8px', fontSize: '0.78rem', marginTop: '3px', lineHeight: '1.4' }}>
                    <div style={{ wordBreak: 'break-word' }}>
                      Đại diện: <strong>{meta.supervisorName || defaultRepresentative}</strong>
                    </div>
                    <div style={{ wordBreak: 'break-word' }}>
                      Chức vụ: <strong>{meta.supervisorRole || defaultRole}</strong>
                    </div>
                  </div>
                </div>

                <div style={{ fontStyle: 'italic', marginBottom: '8px' }}>
                  {printTemplateMode === 'reconciliation'
                    ? 'Hai bên cùng nhau đối chiếu, kiểm tra và thống nhất xác nhận số liệu công nợ phát sinh theo các giao dịch/hợp đồng đã ký kết. Kết quả chi tiết như sau:'
                    : printTemplateMode === 'confirmation'
                      ? 'Sau khi đối chiếu chi tiết các giao dịch phát sinh, hai bên cùng nhau thống nhất xác nhận tổng hợp số dư công nợ như sau:'
                      : printTemplateMode === 'ledger'
                        ? 'Hai bên cùng nhau kiểm tra sổ chi tiết phát sinh tăng, giảm và số dư công nợ theo trình tự thời gian như sau:'
                        : 'Hai bên cùng nhau kiểm tra bảng kê chi tiết hàng hoá phát sinh theo từng chứng từ/đơn hàng như sau:'}
                </div>
              </div>

              {/* ── MẪU 01: BIÊN BẢN XÁC NHẬN CÔNG NỢ (RÚT GỌN 4 DÒNG) ── */}
              {printTemplateMode === 'confirmation' && (
                <>
                  <div style={{ textAlign: 'right', fontStyle: 'italic', fontSize: '0.72rem', color: '#64748b', marginBottom: '4px' }}>
                    Đơn vị tính: Đồng (VNĐ)
                  </div>

                  <table
                    className="print-table"
                    style={{
                      width: '100%',
                      borderCollapse: 'collapse',
                      fontSize: '0.82rem',
                      marginBottom: '16px',
                      border: '1px solid #cbd5e1',
                    }}
                  >
                    <thead>
                      <tr style={{ backgroundColor: '#f8fafc', borderBottom: '1.5px solid #0f172a' }}>
                        <th style={{ padding: '9px 12px', textAlign: 'left', fontWeight: 700, color: '#0f172a', borderRight: '1px solid #e2e8f0' }}>
                          Nội dung
                        </th>
                        <th style={{ padding: '9px 12px', width: '200px', textAlign: 'right', fontWeight: 700, color: '#0f172a' }}>
                          Số tiền (VNĐ)
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '9px 12px', color: '#0f172a', borderRight: '1px solid #e2e8f0' }}>
                          Số dư công nợ đầu kỳ
                        </td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 700, color: '#dc2626' }}>
                          {formatCurrency(totals.openingBalance)}
                        </td>
                      </tr>
                      <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '9px 12px', color: '#0f172a', borderRight: '1px solid #e2e8f0' }}>
                          Phát sinh tăng công nợ
                        </td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 600, color: '#0f172a' }}>
                          {formatCurrency(totals.increase)}
                        </td>
                      </tr>
                      <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '9px 12px', color: '#2563eb', fontWeight: 500, borderRight: '1px solid #e2e8f0' }}>
                          Phát sinh giảm công nợ
                        </td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 700, color: '#2563eb' }}>
                          {formatCurrency(totals.decrease)}
                        </td>
                      </tr>
                      <tr style={{ backgroundColor: '#fef2f2', borderTop: '1.5px solid #0f172a' }}>
                        <td style={{ padding: '10px 12px', fontWeight: 800, color: '#dc2626', borderRight: '1px solid #e2e8f0' }}>
                          Số dư công nợ cuối kỳ
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 800, fontSize: '0.9rem', color: '#dc2626' }}>
                          {formatCurrency(currentRemaining)}
                        </td>
                      </tr>
                    </tbody>
                  </table>

                  <div style={{ fontSize: '0.82rem', lineHeight: 1.7, color: '#0f172a', marginBottom: '22px' }}>
                    <div>
                      Số tiền còn phải thanh toán:{' '}
                      <strong style={{ fontStyle: 'italic', color: '#003087' }}>{docSoTien(currentRemaining)}</strong>
                    </div>
                    <div style={{ marginTop: '4px' }}>
                      Hai bên xác nhận số dư công nợ nêu trên phù hợp với số liệu đã đối chiếu.
                    </div>
                  </div>

                  <div
                    className="print-signatures"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: '40px',
                      marginTop: '24px',
                      textAlign: 'center',
                    }}
                  >
                    <div className="signature-col">
                      <div style={{ fontWeight: 800, textTransform: 'uppercase', fontSize: '0.825rem', color: '#003087' }}>
                        ĐẠI DIỆN SEAJONG
                      </div>
                      <div style={{ fontSize: '0.72rem', fontStyle: 'italic', color: '#64748b', marginTop: '2px' }}>
                        (Ký, ghi rõ họ tên và đóng dấu)
                      </div>
                      <div style={{ height: '90px' }} />
                      <div style={{ fontWeight: 700, fontSize: '0.8rem', color: '#0f172a' }}>
                        {meta.performerName || 'Lê Công Vụ'}
                      </div>
                    </div>
                    <div className="signature-col">
                      <div style={{ fontWeight: 800, textTransform: 'uppercase', fontSize: '0.825rem', color: '#0f172a' }}>
                        {isReceivable ? 'ĐẠI DIỆN KHÁCH HÀNG' : isTransporter ? 'ĐẠI DIỆN ĐƠN VỊ VẬN CHUYỂN' : 'ĐẠI DIỆN NHÀ CUNG CẤP'}
                      </div>
                      <div style={{ fontSize: '0.72rem', fontStyle: 'italic', color: '#64748b', marginTop: '2px' }}>
                        (Ký, ghi rõ họ tên và đóng dấu)
                      </div>
                      <div style={{ height: '90px' }} />
                      <div style={{ fontWeight: 700, fontSize: '0.8rem', color: '#0f172a' }}>
                        {meta.supervisorName || defaultRepresentative}
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* ── MẪU 02: SỔ CHI TIẾT CÔNG NỢ KHÁCH HÀNG (6 CỘT GỌN, KHÔNG KÈM BẢNG HÀNG HOÁ) ── */}
              {printTemplateMode === 'ledger' && (
                <>
                  <div style={{ textAlign: 'right', fontStyle: 'italic', fontSize: '0.72rem', color: '#64748b', marginBottom: '4px' }}>
                    Đơn vị tính: Đồng (VNĐ)
                  </div>

                  <table
                    className="print-table"
                    style={{
                      width: '100%',
                      borderCollapse: 'collapse',
                      fontSize: '0.75rem',
                      marginBottom: '18px',
                    }}
                  >
                    <thead>
                      <tr style={{ backgroundColor: '#f8fafc', borderTop: '1.5px solid #0f172a', borderBottom: '1.5px solid #0f172a' }}>
                        <th style={{ padding: '7px 6px', width: '78px', textAlign: 'center', fontWeight: 700, color: '#0f172a', border: '1px solid #cbd5e1' }}>Ngày</th>
                        <th style={{ padding: '7px 8px', width: '118px', textAlign: 'left', fontWeight: 700, color: '#0f172a', border: '1px solid #cbd5e1' }}>Chứng từ</th>
                        <th style={{ padding: '7px 8px', textAlign: 'left', fontWeight: 700, color: '#0f172a', border: '1px solid #cbd5e1' }}>Diễn giải</th>
                        <th style={{ padding: '7px 8px', width: '96px', textAlign: 'right', fontWeight: 700, color: '#0f172a', border: '1px solid #cbd5e1' }}>Tăng nợ</th>
                        <th style={{ padding: '7px 8px', width: '96px', textAlign: 'right', fontWeight: 700, color: '#0f172a', border: '1px solid #cbd5e1' }}>Giảm nợ</th>
                        <th style={{ padding: '7px 8px', width: '104px', textAlign: 'right', fontWeight: 700, color: '#0f172a', border: '1px solid #cbd5e1' }}>Còn nợ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {printSortOrder === 'asc' && (
                        <tr style={{ backgroundColor: '#fafafa' }}>
                          <td style={{ padding: '6px', textAlign: 'center', color: '#475569', border: '1px solid #e2e8f0' }}>
                            {startDate ? new Date(startDate).toLocaleDateString('vi-VN') : '—'}
                          </td>
                          <td style={{ padding: '6px 8px', textAlign: 'center', color: '#94a3b8', border: '1px solid #e2e8f0' }}>—</td>
                          <td style={{ padding: '6px 8px', fontWeight: 600, color: '#334155', border: '1px solid #e2e8f0' }}>Dư đầu kỳ</td>
                          <td style={{ padding: '6px 8px', textAlign: 'right', color: '#94a3b8', border: '1px solid #e2e8f0' }}>—</td>
                          <td style={{ padding: '6px 8px', textAlign: 'right', color: '#94a3b8', border: '1px solid #e2e8f0' }}>—</td>
                          <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 600, color: '#0f172a', border: '1px solid #e2e8f0' }}>
                            {formatCurrency(totals.openingBalance)}
                          </td>
                        </tr>
                      )}
                      {printTransactions.map((tx: any, idx: number) => {
                        const cleanNote = cleanTransactionNote(tx.note, partnerDisplayName, debt.customerPhone || debt.phone, tx.type);
                        const refCode = tx.ref || tx.code || '—';
                        const displayDate = tx.date ? new Date(tx.date).toLocaleDateString('vi-VN') : '—';
                        return (
                          <tr key={tx.id || idx} style={{ backgroundColor: idx % 2 === 1 ? '#fbfcfe' : '#ffffff' }}>
                            <td style={{ padding: '6px', textAlign: 'center', color: '#475569', border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>
                              {displayDate}
                            </td>
                            <td style={{ padding: '6px 8px', fontWeight: 600, color: '#003087', border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>
                              {refCode}
                            </td>
                            <td style={{ padding: '6px 8px', color: '#1e293b', border: '1px solid #e2e8f0' }}>
                              {cleanNote || stripParentheses(tx.type) || 'Phát sinh công nợ'}
                            </td>
                            <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: tx.increase > 0 ? 600 : 400, color: tx.increase > 0 ? '#0f172a' : '#94a3b8', border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>
                              {tx.increase > 0 ? formatCurrency(tx.increase) : '—'}
                            </td>
                            <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: tx.decrease > 0 ? 600 : 400, color: tx.decrease > 0 ? '#16a34a' : '#94a3b8', border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>
                              {tx.decrease > 0 ? formatCurrency(tx.decrease) : '—'}
                            </td>
                            <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 700, color: tx.balance > 0 ? '#b91c1c' : '#16a34a', border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>
                              {formatCurrency(tx.balance)}
                            </td>
                          </tr>
                        );
                      })}
                      {printSortOrder === 'desc' && (
                        <tr style={{ backgroundColor: '#fafafa' }}>
                          <td style={{ padding: '6px', textAlign: 'center', color: '#475569', border: '1px solid #e2e8f0' }}>
                            {startDate ? new Date(startDate).toLocaleDateString('vi-VN') : '—'}
                          </td>
                          <td style={{ padding: '6px 8px', textAlign: 'center', color: '#94a3b8', border: '1px solid #e2e8f0' }}>—</td>
                          <td style={{ padding: '6px 8px', fontWeight: 600, color: '#334155', border: '1px solid #e2e8f0' }}>Dư đầu kỳ</td>
                          <td style={{ padding: '6px 8px', textAlign: 'right', color: '#94a3b8', border: '1px solid #e2e8f0' }}>—</td>
                          <td style={{ padding: '6px 8px', textAlign: 'right', color: '#94a3b8', border: '1px solid #e2e8f0' }}>—</td>
                          <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 600, color: '#0f172a', border: '1px solid #e2e8f0' }}>
                            {formatCurrency(totals.openingBalance)}
                          </td>
                        </tr>
                      )}
                    </tbody>
                    <tfoot>
                      <tr style={{ fontWeight: 800, backgroundColor: '#f8fafc', borderTop: '1.5px solid #0f172a', borderBottom: '2px solid #0f172a' }}>
                        <td colSpan={3} style={{ padding: '8px 10px', textAlign: 'left', color: '#0f172a', border: '1px solid #cbd5e1' }}>
                          Tổng cộng
                        </td>
                        <td style={{ padding: '8px 8px', textAlign: 'right', color: '#003087', border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>
                          {formatCurrency(totals.increase)}
                        </td>
                        <td style={{ padding: '8px 8px', textAlign: 'right', color: '#16a34a', border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>
                          {formatCurrency(totals.decrease)}
                        </td>
                        <td style={{ padding: '8px 8px', textAlign: 'right', color: '#b91c1c', border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>
                          {formatCurrency(currentRemaining)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>

                  <div
                    className="print-signatures"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: '40px',
                      marginTop: '20px',
                      textAlign: 'center',
                    }}
                  >
                    <div className="signature-col">
                      <div style={{ fontWeight: 800, textTransform: 'uppercase', fontSize: '0.825rem', color: '#003087' }}>
                        ĐẠI DIỆN SEAJONG
                      </div>
                      <div style={{ fontSize: '0.72rem', fontStyle: 'italic', color: '#64748b', marginTop: '2px' }}>
                        (Ký, ghi rõ họ tên và đóng dấu)
                      </div>
                      <div style={{ height: '80px' }} />
                    </div>
                    <div className="signature-col">
                      <div style={{ fontWeight: 800, textTransform: 'uppercase', fontSize: '0.825rem', color: '#0f172a' }}>
                        {isReceivable ? 'ĐẠI DIỆN KHÁCH HÀNG' : isTransporter ? 'ĐẠI DIỆN ĐƠN VỊ VẬN CHUYỂN' : 'ĐẠI DIỆN NHÀ CUNG CẤP'}
                      </div>
                      <div style={{ fontSize: '0.72rem', fontStyle: 'italic', color: '#64748b', marginTop: '2px' }}>
                        (Ký, ghi rõ họ tên và đóng dấu)
                      </div>
                      <div style={{ height: '80px' }} />
                    </div>
                  </div>
                </>
              )}

              {/* ── MẪU 03: CHI TIẾT HÀNG HOÁ PHÁT SINH (GOM THEO CHỨNG TỪ, GIÁ NIÊM YẾT / CK / GIÁ BÁN / THÀNH TIỀN) ── */}
              {printTemplateMode === 'items' && (() => {
                const orderBlocks = printTransactions
                  .map((tx: any) => {
                    const refCode = tx.ref || tx.code || '---';
                    const displayDate = tx.date ? new Date(tx.date).toLocaleDateString('vi-VN') : '---';
                    const isMainOrder =
                      !tx.isStagePayment &&
                      (String(tx.type || '').includes('Bán hàng') || String(tx.type || '').includes('Mua hàng') || String(tx.type || '').includes('Vận chuyển'));
                    const isReturnTx =
                      Boolean(tx.isReturn) ||
                      tx.type === 'Giảm trừ nợ' ||
                      String(tx.type || '').includes('Giảm trừ') ||
                      String(refCode).startsWith('ERR-');
                    const itemsList =
                      isMainOrder && !isReturnTx
                        ? (Array.isArray(tx.rawEntry?.items) && tx.rawEntry.items.length > 0 ? tx.rawEntry.items : null) ||
                          orderItemsMap[refCode] ||
                          orderItemsMap[tx.ref] ||
                          []
                        : [];
                    const blockTotal = itemsList.reduce(
                      (acc: number, item: any) =>
                        acc + (Number(item.thanhTien ?? item.total) || (Number(item.soLuong || item.quantity) || 1) * (Number(item.donGia || item.price) || 0)),
                      0
                    );
                    const breakdown = orderBreakdownMap[refCode] || orderBreakdownMap[tx.ref] || null;
                    const orderDiscountPct = Number(breakdown?.orderDiscountPct || 0);
                    const orderDiscount = Number(breakdown?.orderDiscount || 0);
                    const afterDiscount = Math.max(0, blockTotal - orderDiscount);
                    const vatRate = Number(breakdown?.vatRate || 0);
                    const vatAmount = Number(breakdown?.vatAmount || 0);
                    const otherFee = Number(breakdown?.otherFee || 0);
                    const finalOrderTotal =
                      breakdown && Number(breakdown.netTotal) > 0
                        ? Number(breakdown.netTotal)
                        : afterDiscount + vatAmount + otherFee;
                    return {
                      id: tx.id,
                      refCode,
                      displayDate,
                      itemsList,
                      blockTotal,
                      orderDiscountPct,
                      orderDiscount,
                      afterDiscount,
                      vatRate,
                      vatAmount,
                      otherFee,
                      finalOrderTotal,
                    };
                  })
                  .filter((b: any) => b.itemsList.length > 0);

                const grandItemsTotal = orderBlocks.reduce((acc: number, b: any) => acc + b.finalOrderTotal, 0);

                return (
                  <>
                    <div style={{ textAlign: 'right', fontStyle: 'italic', fontSize: '0.72rem', color: '#64748b', marginBottom: '4px' }}>
                      Đơn vị tính: Đồng (VNĐ)
                    </div>

                    {orderBlocks.length === 0 ? (
                      <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', border: '1px dashed #cbd5e1', borderRadius: '6px', marginBottom: '18px', fontSize: '0.8rem' }}>
                        Không có chứng từ chi tiết hàng hoá phát sinh trong kỳ đối chiếu này.
                      </div>
                    ) : (
                      <table
                        className="print-table"
                        style={{
                          width: '100%',
                          borderCollapse: 'collapse',
                          fontSize: '0.73rem',
                          marginBottom: '18px',
                        }}
                      >
                        <tbody>
                          {orderBlocks.map((block: any, bIdx: number) => (
                            <React.Fragment key={block.id || bIdx}>
                              <tr style={{ backgroundColor: '#eff6ff', borderTop: '1.5px solid #1e3a8a', borderBottom: '1px solid #bfdbfe' }}>
                                <td colSpan={6} style={{ padding: '6px 10px', fontWeight: 700, color: '#1e3a8a', border: '1px solid #cbd5e1' }}>
                                  Chứng từ: {block.refCode} – Ngày {block.displayDate}
                                </td>
                              </tr>
                              <tr style={{ backgroundColor: '#f8fafc', color: '#334155' }}>
                                <th style={{ padding: '6px 8px', textAlign: 'left', fontWeight: 700, border: '1px solid #cbd5e1' }}>Mã hàng / Tên hàng hoá</th>
                                <th style={{ padding: '6px 6px', width: '48px', textAlign: 'center', fontWeight: 700, border: '1px solid #cbd5e1' }}>SL</th>
                                <th style={{ padding: '6px 8px', width: '92px', textAlign: 'right', fontWeight: 700, border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>Giá niêm yết</th>
                                <th style={{ padding: '6px 6px', width: '54px', textAlign: 'center', fontWeight: 700, border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>CK (%)</th>
                                <th style={{ padding: '6px 8px', width: '88px', textAlign: 'right', fontWeight: 700, border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>Giá bán</th>
                                <th style={{ padding: '6px 8px', width: '104px', textAlign: 'right', fontWeight: 700, border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>Thành tiền</th>
                              </tr>
                              {block.itemsList.map((it: any, itIdx: number) => {
                                const itName = it.tenHang || it.productName || 'Sản phẩm';
                                const itQty = Number(it.soLuong || it.quantity) || 1;
                                const listPrice = Number(it.giaNiemYet ?? it.donGia ?? it.price) || 0;
                                const itTotal = Number(it.thanhTien ?? it.total) || itQty * listPrice;
                                const salePrice = itQty > 0 ? Math.round(itTotal / itQty) : listPrice;
                                let parsedNote: any = {};
                                if (it.ghiChu && typeof it.ghiChu === 'string' && it.ghiChu.trim().startsWith('{')) {
                                  try {
                                    parsedNote = JSON.parse(it.ghiChu);
                                  } catch { }
                                }
                                const itCode = it.inventoryCode || it.productCode || parsedNote.code || '';
                                const explicitCk = Number(it.chietKhau ?? it.discount ?? parsedNote.chietKhau ?? parsedNote.discount);
                                const discountPct =
                                  !Number.isNaN(explicitCk) && explicitCk > 0
                                    ? explicitCk
                                    : listPrice > 0 && salePrice < listPrice
                                      ? Math.round(((listPrice - salePrice) / listPrice) * 1000) / 10
                                      : 0;

                                return (
                                  <tr key={itIdx} style={{ backgroundColor: itIdx % 2 === 1 ? '#fbfcfe' : '#ffffff' }}>
                                    <td style={{ padding: '5px 8px', color: '#0f172a', border: '1px solid #e2e8f0' }}>
                                      {itCode ? <strong style={{ color: '#003087', marginRight: '6px' }}>{itCode}</strong> : null}
                                      <span>{itName}</span>
                                    </td>
                                    <td style={{ padding: '5px 6px', textAlign: 'center', fontWeight: 600, color: '#0f172a', border: '1px solid #e2e8f0' }}>
                                      {itQty}
                                    </td>
                                    <td style={{ padding: '5px 8px', textAlign: 'right', color: '#475569', border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>
                                      {isTransporter ? '******' : formatCurrency(listPrice)}
                                    </td>
                                    <td style={{ padding: '5px 6px', textAlign: 'center', color: discountPct > 0 ? '#0284c7' : '#94a3b8', fontWeight: discountPct > 0 ? 600 : 400, border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>
                                      {discountPct > 0 ? `${discountPct}%` : '0%'}
                                    </td>
                                    <td style={{ padding: '5px 8px', textAlign: 'right', color: '#0f172a', fontWeight: 500, border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>
                                      {isTransporter ? '******' : formatCurrency(salePrice)}
                                    </td>
                                    <td style={{ padding: '5px 8px', textAlign: 'right', fontWeight: 700, color: '#003087', border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>
                                      {isTransporter ? '******' : formatCurrency(itTotal)}
                                    </td>
                                  </tr>
                                );
                              })}
                              <tr style={{ backgroundColor: '#f8fafc', fontWeight: 600 }}>
                                <td colSpan={5} style={{ padding: '5px 8px', textAlign: 'left', color: '#475569', border: '1px solid #cbd5e1' }}>
                                  Cộng tiền hàng
                                </td>
                                <td style={{ padding: '5px 8px', textAlign: 'right', color: '#0f172a', border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>
                                  {isTransporter ? '******' : formatCurrency(block.blockTotal)}
                                </td>
                              </tr>
                              {(block.orderDiscount > 0 || block.orderDiscountPct > 0) && (
                                <>
                                  <tr style={{ backgroundColor: '#ffffff' }}>
                                    <td colSpan={5} style={{ padding: '5px 8px', textAlign: 'left', color: '#475569', border: '1px solid #cbd5e1' }}>
                                      Chiết khấu tổng{block.orderDiscountPct > 0 ? ` (${block.orderDiscountPct}%)` : ''}
                                    </td>
                                    <td style={{ padding: '5px 8px', textAlign: 'right', color: '#dc2626', fontWeight: 600, border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>
                                      {isTransporter ? '******' : `-${formatCurrency(block.orderDiscount)}`}
                                    </td>
                                  </tr>
                                  <tr style={{ backgroundColor: '#f8fafc', fontWeight: 700 }}>
                                    <td colSpan={5} style={{ padding: '5px 8px', textAlign: 'left', color: '#0f172a', border: '1px solid #cbd5e1' }}>
                                      Số tiền sau chiết khấu
                                    </td>
                                    <td style={{ padding: '5px 8px', textAlign: 'right', color: '#003087', border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>
                                      {isTransporter ? '******' : formatCurrency(block.afterDiscount)}
                                    </td>
                                  </tr>
                                </>
                              )}
                              {block.vatAmount > 0 && (
                                <tr style={{ backgroundColor: '#ffffff' }}>
                                  <td colSpan={5} style={{ padding: '5px 8px', textAlign: 'left', color: '#475569', border: '1px solid #cbd5e1' }}>
                                    Thuế GTGT{block.vatRate > 0 ? ` (${block.vatRate}%)` : ''}
                                  </td>
                                  <td style={{ padding: '5px 8px', textAlign: 'right', color: '#0f172a', border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>
                                    {isTransporter ? '******' : `+${formatCurrency(block.vatAmount)}`}
                                  </td>
                                </tr>
                              )}
                              {block.otherFee > 0 && (
                                <tr style={{ backgroundColor: '#ffffff' }}>
                                  <td colSpan={5} style={{ padding: '5px 8px', textAlign: 'left', color: '#475569', border: '1px solid #cbd5e1' }}>
                                    Chi phí khác
                                  </td>
                                  <td style={{ padding: '5px 8px', textAlign: 'right', color: '#0f172a', border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>
                                    {isTransporter ? '******' : `+${formatCurrency(block.otherFee)}`}
                                  </td>
                                </tr>
                              )}
                              <tr style={{ backgroundColor: '#f1f5f9', fontWeight: 700 }}>
                                <td colSpan={5} style={{ padding: '6px 8px', textAlign: 'left', color: '#0f172a', border: '1px solid #cbd5e1' }}>
                                  Tổng giá trị đơn hàng
                                </td>
                                <td style={{ padding: '6px 8px', textAlign: 'right', color: '#003087', border: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>
                                  {isTransporter ? '******' : formatCurrency(block.finalOrderTotal)}
                                </td>
                              </tr>
                            </React.Fragment>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr style={{ fontWeight: 800, backgroundColor: '#eff6ff', borderTop: '2px solid #0f172a', borderBottom: '2px solid #0f172a' }}>
                            <td colSpan={5} style={{ padding: '8px 10px', textAlign: 'left', color: '#0f172a', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}>
                              Tổng
                            </td>
                            <td style={{ padding: '8px 8px', textAlign: 'right', color: '#b91c1c', border: '1px solid #cbd5e1', fontSize: '0.82rem', whiteSpace: 'nowrap' }}>
                              {isTransporter ? '******' : formatCurrency(grandItemsTotal)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    )}

                    <div
                      className="print-signatures"
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: '40px',
                        marginTop: '20px',
                        textAlign: 'center',
                      }}
                    >
                      <div className="signature-col">
                        <div style={{ fontWeight: 800, textTransform: 'uppercase', fontSize: '0.825rem', color: '#003087' }}>
                          ĐẠI DIỆN SEAJONG
                        </div>
                        <div style={{ fontSize: '0.72rem', fontStyle: 'italic', color: '#64748b', marginTop: '2px' }}>
                          (Ký, ghi rõ họ tên và đóng dấu)
                        </div>
                        <div style={{ height: '80px' }} />
                      </div>
                      <div className="signature-col">
                        <div style={{ fontWeight: 800, textTransform: 'uppercase', fontSize: '0.825rem', color: '#0f172a' }}>
                          {isReceivable ? 'ĐẠI DIỆN KHÁCH HÀNG' : isTransporter ? 'ĐẠI DIỆN ĐƠN VỊ VẬN CHUYỂN' : 'ĐẠI DIỆN NHÀ CUNG CẤP'}
                        </div>
                        <div style={{ fontSize: '0.72rem', fontStyle: 'italic', color: '#64748b', marginTop: '2px' }}>
                          (Ký, ghi rõ họ tên và đóng dấu)
                        </div>
                        <div style={{ height: '80px' }} />
                      </div>
                    </div>
                  </>
                );
              })()}

              {/* ── MẪU MẶC ĐỊNH: BIÊN BẢN ĐỐI CHIẾU CÔNG NỢ ĐẦY ĐỦ ── */}
              {printTemplateMode === 'reconciliation' && (
                <>
              {/* Bảng số liệu chi tiết đối chiếu - DỒN NGÀY VÀ SỐ CT, DIỄN GIẢI Ở DƯỚI, BỎ LƯỚI DỌC */}
              <div style={{ marginBottom: '14px' }}>
                <div style={{ textAlign: 'right', fontStyle: 'italic', fontSize: '0.72rem', color: '#64748b', marginBottom: '4px' }}>
                  Đơn vị tính: Đồng (VNĐ)
                </div>
                <table
                  className="print-table"
                  style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    fontSize: '0.76rem',
                    border: 'none',
                  }}
                >
                  <thead>
                    <tr style={{ backgroundColor: '#f8fafc', borderTop: '1.5px solid #0f172a', borderBottom: '1.5px solid #0f172a' }}>
                      <th style={{ border: 'none', padding: '8px 4px', width: '34px', textAlign: 'center', fontWeight: 700, color: '#0f172a' }}>STT</th>
                      <th style={{ border: 'none', padding: '8px 8px', textAlign: 'left', fontWeight: 700, color: '#0f172a' }}>Chứng từ và diễn giải giao dịch</th>
                      <th style={{ border: 'none', padding: '8px 6px', width: '105px', textAlign: 'right', fontWeight: 700, color: '#0f172a' }}>Phát sinh tăng</th>
                      <th style={{ border: 'none', padding: '8px 6px', width: '105px', textAlign: 'right', fontWeight: 700, color: '#0f172a' }}>Phát sinh giảm</th>
                      <th style={{ border: 'none', padding: '8px 6px', width: '115px', textAlign: 'right', fontWeight: 700, color: '#0f172a' }}>Dư nợ lũy kế</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* Dòng Dư nợ đầu kỳ (hiển thị ở đầu bảng khi sắp xếp Cũ → Mới) */}
                    {printSortOrder === 'asc' && (
                      <tr style={{ borderBottom: '1px solid #e2e8f0', backgroundColor: '#fafafa' }}>
                        <td style={{ border: 'none', padding: '6px 4px', textAlign: 'center', color: '#64748b' }}>-</td>
                        <td style={{ border: 'none', padding: '6px 8px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.74rem' }}>
                            <span style={{ color: '#475569', fontWeight: 600 }}>
                              {startDate ? new Date(startDate).toLocaleDateString('vi-VN') : '---'}
                            </span>
                            <span style={{ color: '#cbd5e1' }}>•</span>
                            <span style={{ color: '#003087', fontWeight: 700 }}>DK</span>
                          </div>
                          <div style={{ color: '#475569', marginTop: '2px', fontSize: '0.74rem', fontStyle: 'italic' }}>
                            {transactions.timelineTransactions.find((t: any) => t.id === 'OPENING_BALANCE')?.note || 'Số dư nợ chuyển sang từ đầu kỳ'}
                          </div>
                        </td>
                        <td style={{ border: 'none', padding: '6px 6px', textAlign: 'right', color: '#94a3b8' }}>-</td>
                        <td style={{ border: 'none', padding: '6px 6px', textAlign: 'right', color: '#94a3b8' }}>-</td>
                        <td style={{ border: 'none', padding: '6px 6px', textAlign: 'right', fontWeight: 600, color: '#0f172a' }}>
                          {formatCurrency(totals.openingBalance)}
                        </td>
                      </tr>
                    )}

                    {/* Danh sách giao dịch phát sinh */}
                    {printTransactions.map((tx: any, idx: number) => {
                      const cleanNote = cleanTransactionNote(tx.note, partnerDisplayName, debt.customerPhone || debt.phone, tx.type);
                      const cleanType = stripParentheses(tx.type);
                      const refCode = tx.ref || tx.code || '---';
                      const displayDate = tx.date ? new Date(tx.date).toLocaleDateString('vi-VN') : '---';
                      const isMainOrder =
                        !tx.isStagePayment &&
                        (String(tx.type || '').includes('Bán hàng') || String(tx.type || '').includes('Mua hàng') || String(tx.type || '').includes('Vận chuyển'));
                      const isReturnTx =
                        Boolean(tx.isReturn) ||
                        tx.type === 'Giảm trừ nợ' ||
                        String(tx.type || '').includes('Giảm trừ') ||
                        String(refCode).startsWith('ERR-');
                      const itemsList =
                        isMainOrder && !isReturnTx
                          ? (Array.isArray(tx.rawEntry?.items) && tx.rawEntry.items.length > 0 ? tx.rawEntry.items : null) ||
                          orderItemsMap[refCode] ||
                          orderItemsMap[tx.ref] ||
                          []
                          : [];

                      return (
                        <React.Fragment key={tx.id || idx}>
                          <tr style={{ borderBottom: itemsList.length > 0 ? 'none' : '1px solid #e2e8f0' }}>
                            <td style={{ border: 'none', padding: '7px 4px', textAlign: 'center', color: '#64748b', verticalAlign: 'middle' }}>
                              {idx + 1}
                            </td>
                            <td style={{ border: 'none', padding: '7px 8px', verticalAlign: 'middle' }}>
                              {/* Dòng trên: Ngày và Số chứng từ dồn cùng một dòng */}
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.74rem' }}>
                                <span style={{ color: '#475569', fontWeight: 600 }}>
                                  {displayDate}
                                </span>
                                <span style={{ color: '#cbd5e1' }}>•</span>
                                <strong style={{ color: '#003087', fontWeight: 700 }}>
                                  {refCode}
                                </strong>
                                {cleanType ? (
                                  <span
                                    style={{
                                      fontSize: '0.68rem',
                                      padding: '1px 6px',
                                      borderRadius: '3px',
                                      backgroundColor: '#f1f5f9',
                                      color: '#475569',
                                      border: '1px solid #e2e8f0',
                                      fontWeight: 500,
                                    }}
                                  >
                                    {cleanType}
                                  </span>
                                ) : null}
                              </div>

                              {/* Dòng dưới: Diễn giải nội dung hiển thị ở dưới số chứng từ */}
                              <div
                                style={{
                                  color: '#1e293b',
                                  marginTop: '3px',
                                  fontSize: '0.75rem',
                                  lineHeight: 1.35,
                                }}
                              >
                                {cleanNote || 'Giao dịch phát sinh công nợ'}
                              </div>
                            </td>
                            <td
                              style={{
                                border: 'none',
                                padding: '7px 6px',
                                textAlign: 'right',
                                fontWeight: tx.increase > 0 ? 600 : 400,
                                color: tx.increase > 0 ? '#0f172a' : '#94a3b8',
                                verticalAlign: 'middle',
                              }}
                            >
                              {tx.increase > 0 ? formatCurrency(tx.increase) : '-'}
                            </td>
                            <td
                              style={{
                                border: 'none',
                                padding: '7px 6px',
                                textAlign: 'right',
                                fontWeight: tx.decrease > 0 ? 600 : 400,
                                color: tx.decrease > 0 ? '#16a34a' : '#94a3b8',
                                verticalAlign: 'middle',
                              }}
                            >
                              {tx.decrease > 0 ? formatCurrency(tx.decrease) : '-'}
                            </td>
                            <td
                              style={{
                                border: 'none',
                                padding: '7px 6px',
                                textAlign: 'right',
                                fontWeight: 700,
                                color: tx.balance > 0 ? '#b91c1c' : '#0f172a',
                                verticalAlign: 'middle',
                              }}
                            >
                              {formatCurrency(tx.balance)}
                            </td>
                          </tr>

                          {/* DÒNG CHI TIẾT DANH MỤC HÀNG HOÁ TRẢI FULL TOÀN BỘ BỀ RỘNG KHỔ GIẤY IN (COLSPAN=5) */}
                          {itemsList.length > 0 && (
                            <tr style={{ borderBottom: '1px solid #e2e8f0', backgroundColor: '#fafbfc' }}>
                              <td colSpan={5} style={{ border: 'none', padding: '2px 8px 10px 8px' }}>
                                <div
                                  style={{
                                    width: '100%',
                                    backgroundColor: '#ffffff',
                                    borderRadius: '6px',
                                    border: '1px solid #cbd5e1',
                                    overflow: 'hidden',
                                    boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                                  }}
                                >
                                  {/* Header danh mục hàng hoá */}
                                  <div
                                    style={{
                                      backgroundColor: '#f1f5f9',
                                      padding: '5px 12px',
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      alignItems: 'center',
                                      borderBottom: '1px solid #e2e8f0',
                                      fontSize: '0.72rem',
                                    }}
                                  >
                                    <span style={{ fontWeight: 700, color: '#1e3a8a' }}>
                                      Chi tiết mặt hàng theo chứng từ {refCode}
                                    </span>
                                    <span style={{ color: '#64748b', fontStyle: 'italic' }}>
                                      Tổng cộng: <strong>{itemsList.length}</strong> mặt hàng
                                    </span>
                                  </div>

                                  {/* Bảng chi tiết hàng hoá Full chiều ngang */}
                                  {(() => {
                                    const itemsSubtotal = itemsList.reduce(
                                      (acc: number, item: any) =>
                                        acc +
                                        (Number(item.thanhTien ?? item.total) ||
                                          (Number(item.soLuong || item.quantity) || 1) * (Number(item.donGia || item.price) || 0)),
                                      0
                                    );
                                    const bd = orderBreakdownMap[refCode] || orderBreakdownMap[tx.ref] || null;
                                    const orderDiscPct = Number(bd?.orderDiscountPct || 0);
                                    const orderDiscAmt = Number(bd?.orderDiscount || 0);
                                    const afterDiscAmt = Math.max(0, itemsSubtotal - orderDiscAmt);
                                    const vatRateVal = Number(bd?.vatRate || 0);
                                    const vatAmtVal = Number(bd?.vatAmount || 0);
                                    const otherFeeVal = Number(bd?.otherFee || 0);
                                    const hasExtraSummary = orderDiscAmt > 0 || orderDiscPct > 0 || vatAmtVal > 0 || otherFeeVal > 0;
                                    const finalOrderAmt =
                                      bd && Number(bd.netTotal) > 0
                                        ? Number(bd.netTotal)
                                        : afterDiscAmt + vatAmtVal + otherFeeVal;

                                    return (
                                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.72rem' }}>
                                    <thead>
                                      <tr style={{ backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0', color: '#475569' }}>
                                        <th style={{ padding: '5px 8px', width: '36px', textAlign: 'center', fontWeight: 600 }}>#</th>
                                        <th style={{ padding: '5px 8px', textAlign: 'left', fontWeight: 600 }}>Tên hàng hoá / Quy cách sản phẩm</th>
                                        <th style={{ padding: '5px 6px', width: '56px', textAlign: 'center', fontWeight: 600 }}>ĐVT</th>
                                        <th style={{ padding: '5px 6px', width: '62px', textAlign: 'center', fontWeight: 600 }}>Số lượng</th>
                                        <th style={{ padding: '5px 8px', width: '84px', textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}>Đơn giá (đ)</th>
                                        <th style={{ padding: '5px 6px', width: '56px', textAlign: 'center', fontWeight: 600, whiteSpace: 'nowrap' }}>CK (%)</th>
                                        <th style={{ padding: '5px 12px', width: '122px', textAlign: 'right', fontWeight: 600 }}>Thành tiền (đ)</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {itemsList.map((it: any, itIdx: number) => {
                                        const itName = it.tenHang || it.productName || 'Sản phẩm';
                                        const itQty = Number(it.soLuong || it.quantity) || 1;
                                        const itUnit = it.donViTinh || it.donVi || 'Bộ';
                                        const itPrice = Number(it.giaNiemYet ?? it.donGia ?? it.price) || 0;
                                        const itTotal = Number(it.thanhTien ?? it.total) || (itQty * itPrice);
                                        let parsedNote: any = {};
                                        if (it.ghiChu && typeof it.ghiChu === 'string' && it.ghiChu.trim().startsWith('{')) {
                                          try {
                                            parsedNote = JSON.parse(it.ghiChu);
                                          } catch { }
                                        }
                                        const itCode = it.inventoryCode || it.productCode || parsedNote.code || '';
                                        const explicitCk = Number(it.chietKhau ?? it.discount ?? parsedNote.chietKhau ?? parsedNote.discount);
                                        const grossLine = itQty * itPrice;
                                        const itemCkPct =
                                          !Number.isNaN(explicitCk) && explicitCk > 0
                                            ? explicitCk
                                            : grossLine > 0 && itTotal < grossLine
                                              ? Math.round(((grossLine - itTotal) / grossLine) * 1000) / 10
                                              : 0;

                                        return (
                                          <tr
                                            key={itIdx}
                                            style={{
                                              borderBottom: itIdx < itemsList.length - 1 ? '1px dashed #e2e8f0' : 'none',
                                              backgroundColor: itIdx % 2 === 1 ? '#fbfcfe' : '#ffffff',
                                            }}
                                          >
                                            <td style={{ padding: '5px 8px', textAlign: 'center', color: '#64748b' }}>
                                              {itIdx + 1}
                                            </td>
                                            <td style={{ padding: '5px 8px', color: '#0f172a', fontWeight: 500 }}>
                                              <span>{itName}</span>
                                              {itCode && (
                                                <span style={{ color: '#64748b', fontSize: '0.68rem', marginLeft: '6px' }}>
                                                  (Mã: {itCode})
                                                </span>
                                              )}
                                            </td>
                                            <td style={{ padding: '5px 6px', textAlign: 'center', color: '#475569' }}>
                                              {itUnit}
                                            </td>
                                            <td style={{ padding: '5px 6px', textAlign: 'center', fontWeight: 700, color: '#0f172a' }}>
                                              {itQty}
                                            </td>
                                            <td style={{ padding: '5px 8px', textAlign: 'right', color: '#475569', whiteSpace: 'nowrap' }}>
                                              {isTransporter ? '******' : formatCurrency(itPrice)}
                                            </td>
                                            <td style={{ padding: '5px 6px', textAlign: 'center', color: itemCkPct > 0 ? '#0284c7' : '#94a3b8', fontWeight: itemCkPct > 0 ? 700 : 400, whiteSpace: 'nowrap' }}>
                                              {itemCkPct > 0 ? `${itemCkPct}%` : '0%'}
                                            </td>
                                            <td style={{ padding: '5px 12px', textAlign: 'right', fontWeight: 700, color: '#003087', whiteSpace: 'nowrap' }}>
                                              {isTransporter ? '******' : formatCurrency(itTotal)}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                    <tfoot>
                                      <tr style={{ backgroundColor: '#f8fafc', borderTop: '1px solid #e2e8f0', fontWeight: 700 }}>
                                        <td colSpan={3} style={{ padding: '5px 8px', textAlign: 'right', color: '#475569', fontSize: '0.7rem' }}>
                                          Cộng tiền hàng:
                                        </td>
                                        <td style={{ padding: '5px 6px', textAlign: 'center', color: '#0f172a', fontSize: '0.72rem' }}>
                                          {itemsList.reduce((acc: number, item: any) => acc + (Number(item.soLuong || item.quantity) || 1), 0)}
                                        </td>
                                        <td colSpan={2} style={{ padding: '5px 8px' }} />
                                        <td style={{ padding: '5px 12px', textAlign: 'right', color: '#003087', fontSize: '0.75rem', whiteSpace: 'nowrap' }}>
                                          {isTransporter ? '******' : `${formatCurrency(itemsSubtotal)} đ`}
                                        </td>
                                      </tr>
                                      {(orderDiscAmt > 0 || orderDiscPct > 0) && (
                                        <>
                                          <tr style={{ backgroundColor: '#ffffff', borderTop: '1px dashed #e2e8f0' }}>
                                            <td colSpan={6} style={{ padding: '4px 8px', textAlign: 'right', color: '#475569', fontSize: '0.7rem', fontWeight: 600 }}>
                                              Chiết khấu tổng{orderDiscPct > 0 ? ` (${orderDiscPct}%)` : ''}:
                                            </td>
                                            <td style={{ padding: '4px 12px', textAlign: 'right', color: '#dc2626', fontSize: '0.73rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                                              {isTransporter ? '******' : `-${formatCurrency(orderDiscAmt)} đ`}
                                            </td>
                                          </tr>
                                          <tr style={{ backgroundColor: '#f8fafc', borderTop: '1px dashed #e2e8f0' }}>
                                            <td colSpan={6} style={{ padding: '4px 8px', textAlign: 'right', color: '#0f172a', fontSize: '0.71rem', fontWeight: 700 }}>
                                              Số tiền sau chiết khấu:
                                            </td>
                                            <td style={{ padding: '4px 12px', textAlign: 'right', color: '#003087', fontSize: '0.74rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                                              {isTransporter ? '******' : `${formatCurrency(afterDiscAmt)} đ`}
                                            </td>
                                          </tr>
                                        </>
                                      )}
                                      {vatAmtVal > 0 && (
                                        <tr style={{ backgroundColor: '#ffffff', borderTop: '1px dashed #e2e8f0' }}>
                                          <td colSpan={6} style={{ padding: '4px 8px', textAlign: 'right', color: '#475569', fontSize: '0.7rem' }}>
                                            Thuế GTGT{vatRateVal > 0 ? ` (${vatRateVal}%)` : ''}:
                                          </td>
                                          <td style={{ padding: '4px 12px', textAlign: 'right', color: '#0f172a', fontSize: '0.72rem', fontWeight: 600, whiteSpace: 'nowrap' }}>
                                            {isTransporter ? '******' : `+${formatCurrency(vatAmtVal)} đ`}
                                          </td>
                                        </tr>
                                      )}
                                      {otherFeeVal > 0 && (
                                        <tr style={{ backgroundColor: '#ffffff', borderTop: '1px dashed #e2e8f0' }}>
                                          <td colSpan={6} style={{ padding: '4px 8px', textAlign: 'right', color: '#475569', fontSize: '0.7rem' }}>
                                            Chi phí khác:
                                          </td>
                                          <td style={{ padding: '4px 12px', textAlign: 'right', color: '#0f172a', fontSize: '0.72rem', fontWeight: 600, whiteSpace: 'nowrap' }}>
                                            {isTransporter ? '******' : `+${formatCurrency(otherFeeVal)} đ`}
                                          </td>
                                        </tr>
                                      )}
                                      {hasExtraSummary && (
                                        <tr style={{ backgroundColor: '#eff6ff', borderTop: '1px solid #cbd5e1', fontWeight: 700 }}>
                                          <td colSpan={6} style={{ padding: '5px 8px', textAlign: 'right', color: '#1e3a8a', fontSize: '0.72rem' }}>
                                            Tổng thanh toán đơn hàng:
                                          </td>
                                          <td style={{ padding: '5px 12px', textAlign: 'right', color: '#1e3a8a', fontSize: '0.76rem', whiteSpace: 'nowrap' }}>
                                            {isTransporter ? '******' : `${formatCurrency(finalOrderAmt)} đ`}
                                          </td>
                                        </tr>
                                      )}
                                    </tfoot>
                                  </table>
                                    );
                                  })()}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}

                    {/* Dòng Dư nợ đầu kỳ (hiển thị ở cuối bảng khi sắp xếp Mới → Cũ) */}
                    {printSortOrder === 'desc' && (
                      <tr style={{ borderBottom: '1px solid #e2e8f0', backgroundColor: '#fafafa' }}>
                        <td style={{ border: 'none', padding: '6px 4px', textAlign: 'center', color: '#64748b' }}>-</td>
                        <td style={{ border: 'none', padding: '6px 8px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.74rem' }}>
                            <span style={{ color: '#475569', fontWeight: 600 }}>
                              {startDate ? new Date(startDate).toLocaleDateString('vi-VN') : '---'}
                            </span>
                            <span style={{ color: '#cbd5e1' }}>•</span>
                            <span style={{ color: '#003087', fontWeight: 700 }}>DK</span>
                          </div>
                          <div style={{ color: '#475569', marginTop: '2px', fontSize: '0.74rem', fontStyle: 'italic' }}>
                            {transactions.timelineTransactions.find((t: any) => t.id === 'OPENING_BALANCE')?.note || 'Số dư nợ chuyển sang từ đầu kỳ'}
                          </div>
                        </td>
                        <td style={{ border: 'none', padding: '6px 6px', textAlign: 'right', color: '#94a3b8' }}>-</td>
                        <td style={{ border: 'none', padding: '6px 6px', textAlign: 'right', color: '#94a3b8' }}>-</td>
                        <td style={{ border: 'none', padding: '6px 6px', textAlign: 'right', fontWeight: 600, color: '#0f172a' }}>
                          {formatCurrency(totals.openingBalance)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr style={{ fontWeight: 800, backgroundColor: '#f8fafc', borderTop: '1.5px solid #0f172a', borderBottom: '2px solid #0f172a' }}>
                      <td
                        colSpan={2}
                        style={{
                          border: 'none',
                          padding: '8px 8px',
                          textTransform: 'uppercase',
                          textAlign: 'center',
                          letterSpacing: '0.4px',
                          color: '#0f172a',
                        }}
                      >
                        TỔNG CỘNG PHÁT SINH TRONG KỲ
                      </td>
                      <td style={{ border: 'none', padding: '8px 6px', textAlign: 'right', color: '#003087', fontWeight: 800 }}>
                        {formatCurrency(totals.increase)}
                      </td>
                      <td style={{ border: 'none', padding: '8px 6px', textAlign: 'right', color: '#16a34a', fontWeight: 800 }}>
                        {formatCurrency(totals.decrease)}
                      </td>
                      <td style={{ border: 'none', padding: '8px 6px', textAlign: 'right', color: '#b91c1c', fontWeight: 800 }}>
                        {formatCurrency(currentRemaining)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Kết luận đối chiếu & Xác nhận công nợ */}
              <div
                style={{
                  fontSize: '0.8rem',
                  lineHeight: 1.6,
                  color: '#1e293b',
                  marginBottom: '16px',
                  backgroundColor: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: '4px',
                  padding: '10px 14px',
                }}
              >
                <div style={{ fontWeight: 800, color: '#003087', textTransform: 'uppercase', marginBottom: '4px' }}>
                  KẾT LUẬN VÀ XÁC NHẬN CÔNG NỢ:
                </div>
                <ul style={{ margin: 0, paddingLeft: '18px' }}>
                  <li>
                    {isReceivable ? 'Số dư công nợ Bên B còn phải thanh toán cho Bên A tính đến thời điểm đối chiếu là:' : 'Số dư công nợ Bên A còn phải thanh toán cho Bên B tính đến thời điểm đối chiếu là:'}{' '}
                    <strong style={{ fontSize: '0.9rem', color: '#b91c1c' }}>
                      {formatCurrency(currentRemaining)} VNĐ
                    </strong>
                  </li>
                  <li>
                    Số tiền bằng chữ: <strong style={{ fontStyle: 'italic', color: '#003087' }}>{docSoTien(currentRemaining)}</strong>
                  </li>
                  <li>
                    Tình trạng khớp số liệu: <strong>HAI BÊN ĐÃ ĐỐI CHIẾU KHỚP ĐÚNG SỐ LIỆU, KHÔNG CÓ CHÊNH LỆCH.</strong>
                  </li>
                  <li>
                    Biên bản được lập thành 02 bản có giá trị pháp lý như nhau, mỗi bên giữ 01 bản để làm căn cứ theo dõi và thực hiện thanh toán đúng thời hạn quy định.
                  </li>
                </ul>
              </div>

              {/* Chữ ký và con dấu 2 bên */}
              <div
                className="print-signatures"
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '40px',
                  marginTop: '20px',
                  textAlign: 'center',
                }}
              >
                <div className="signature-col">
                  <div style={{ fontWeight: 800, textTransform: 'uppercase', fontSize: '0.825rem', color: '#003087' }}>
                    ĐẠI DIỆN BÊN A
                  </div>
                  <div style={{ fontSize: '0.72rem', fontStyle: 'italic', color: '#64748b', marginTop: '2px' }}>
                    (Ký, ghi rõ họ tên và đóng dấu)
                  </div>
                  <div style={{ height: '90px' }} />
                </div>

                <div className="signature-col">
                  <div style={{ fontWeight: 800, textTransform: 'uppercase', fontSize: '0.825rem', color: '#0f172a' }}>
                    ĐẠI DIỆN BÊN B
                  </div>
                  <div style={{ fontSize: '0.72rem', fontStyle: 'italic', color: '#64748b', marginTop: '2px' }}>
                    (Ký, ghi rõ họ tên và đóng dấu)
                  </div>
                  <div style={{ height: '90px' }} />
                </div>
              </div>
                </>
              )}
            </>
          )}
        </PrintPreview>
      )}
      {/* VOUCHER PRINT PREVIEW MODALS */}
      {receiptPrintOpen && (
        <ReceiptVoucherPrintModal
          isOpen={receiptPrintOpen}
          onClose={() => {
            setReceiptPrintOpen(false);
            setSelectedReceiptForPrint(null);
          }}
          receipt={selectedReceiptForPrint}
        />
      )}

      {paymentPrintOpen && (
        <PaymentVoucherPrintModal
          isOpen={paymentPrintOpen}
          onClose={() => {
            setPaymentPrintOpen(false);
            setSelectedExpenseForPrint(null);
          }}
          voucher={selectedExpenseForPrint}
        />
      )}

      {/* OFFCANVAS CHI TIẾT KHOẢN NỢ & DANH SÁCH HÀNG HOÁ (400PX) */}
      <DebtSubEntryDetailOffcanvas
        isOpen={isOffcanvasOpen}
        onClose={() => {
          setIsOffcanvasOpen(false);
          setSelectedSubEntryForOffcanvas(null);
        }}
        selectedSubEntry={selectedSubEntryForOffcanvas}
      />
    </div>,
    document.body
  );
};

export default DebtReconciliationModal;
