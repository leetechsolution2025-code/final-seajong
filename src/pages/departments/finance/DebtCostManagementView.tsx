import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus,
  ThreeDotsVertical,
  Pencil,
  Trash3,
  FileEarmarkSpreadsheet,
  FileEarmarkText,
  CashCoin,
  Wallet2,
  FileEarmarkCheck,
  Send,
  Printer,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  ClockHistory,
  PlusCircleFill,
  Bank,
  ShieldCheck,
  Receipt,
  DatabaseCheck,
  FileEarmarkExcel,
  BellFill,
  ArrowRepeat,
  Truck,
  Building,
  BoxSeam,
  FileText,
  BagCheck,
  CreditCard,
  Gear,
  Percent,
  Gift,
  DashCircle,
} from 'react-bootstrap-icons';
import {
  TableToolbar,
  type TableToolbarFilter,
  type TableToolbarMenuItem,
} from '../../../components/common/TableToolbar';
import { Pagination, getStoredPageSize } from '../../../components/common/Pagination';
import { Badge } from '../../../components/common/Badge';
import { Button } from '../../../components/common/Button';
import { Modal } from '../../../components/common/Modal';
import { Offcanvas } from '../../../components/common/Offcanvas';
import { Input } from '../../../components/common/Input';
import { DatePicker } from '../../../components/common/DatePicker';
import { Select } from '../../../components/common/Select';
import { ConfirmDialog } from '../../../components/common/ConfirmDialog';
import { EmployeeSelect } from '../../../components/common/EmployeeSelect';
import { SuggestionInput, type SuggestionItem } from '../../../components/common/SuggestionInput';
import { notifyFinanceUpdated, useFinanceRealtimeSync } from '../../../services/financeSyncService';
import { DebtReconciliationModal, formatFullPartnerName } from './DebtReconciliationModal';
import { PaymentVoucherPrintModal } from './PaymentVoucherPrintModal';
import { ReceiptVoucherPrintModal, type ReceiptVoucherData } from './ReceiptVoucherPrintModal';
import { DebtAgingConfigOffcanvas, type DebtAgingConfig, DEFAULT_DEBT_AGING_CONFIG } from './DebtAgingConfigOffcanvas';
import { DebtCostReportPrintModal } from './DebtCostReportPrintModal';
import { DebtSubEntryDetailOffcanvas, formatDebtDetailTitle } from './DebtSubEntryDetailOffcanvas';
import {
  DebtAdjustmentOffcanvas,
  type DebtAdjustmentMode,
  type DebtAdjustmentTarget,
  type DebtAdjustmentType,
} from './DebtAdjustmentOffcanvas';
import type { TickerItem } from '../../../components/layout/DynamicTicker';
import { useAuth } from '../../../context/AuthContext';

// Chuyển đổi chuỗi ngày giờ kiểu VN ("HH:mm DD/MM/YYYY" hoặc "DD/MM/YYYY") sang ISO cho DatePicker
const toIsoForDatePicker = (raw?: string): string => {
  if (!raw || !raw.trim()) return '';
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed;
  // "HH:mm DD/MM/YYYY" hoặc "HH:mm:ss DD/MM/YYYY"
  const timeFirst = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s+(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (timeFirst) {
    const [, hh, mi, ss = '00', dd, mm, yyyy] = timeFirst;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}T${hh.padStart(2, '0')}:${mi.padStart(2, '0')}:${ss.padStart(2, '0')}`;
  }
  // "DD/MM/YYYY HH:mm"
  const dateFirst = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (dateFirst) {
    const [, dd, mm, yyyy, hh, mi, ss = '00'] = dateFirst;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}T${hh.padStart(2, '0')}:${mi.padStart(2, '0')}:${ss.padStart(2, '0')}`;
  }
  // "DD/MM/YYYY"
  const dateOnly = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dateOnly) {
    const [, dd, mm, yyyy] = dateOnly;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  return trimmed;
};

// Chuyển đổi ISO từ DatePicker về định dạng hiển thị VN ("HH:mm DD/MM/YYYY" hoặc "DD/MM/YYYY")
const fromIsoDatePicker = (iso: string, includeTime: boolean): string => {
  if (!iso || !iso.trim()) return '';
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/);
  if (!m) return iso.trim();
  const [, yyyy, mm, dd, hh, mi] = m;
  if (!includeTime) return `${dd}/${mm}/${yyyy}`;
  const now = new Date();
  const h = hh ?? String(now.getHours()).padStart(2, '0');
  const min = mi ?? String(now.getMinutes()).padStart(2, '0');
  return `${h}:${min} ${dd}/${mm}/${yyyy}`;
};

// Hàm tính toán và xác định trạng thái tuổi nợ khách hàng theo cấu hình
export const calculateReceivableAgingStatus = (
  dueDateStr: string | undefined,
  remainingAmount: number,
  config: DebtAgingConfig
): { status: 'completed' | 'ontime' | 'due' | 'overdue'; statusLabel: string; diffDays: number } => {
  if (remainingAmount <= 0) {
    return { status: 'completed', statusLabel: 'Đã thu đủ', diffDays: 0 };
  }

  if (!dueDateStr) {
    return { status: 'ontime', statusLabel: 'Trong hạn thanh toán', diffDays: 999 };
  }

  let due: Date | null = null;
  if (dueDateStr.includes('/')) {
    const parts = dueDateStr.split('/');
    if (parts.length === 3) {
      due = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
    }
  } else if (dueDateStr.includes('-')) {
    const parts = dueDateStr.split('-');
    if (parts.length === 3) {
      due = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    }
  }

  if (!due || isNaN(due.getTime())) {
    return { status: 'ontime', statusLabel: 'Trong hạn thanh toán', diffDays: 999 };
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  due.setHours(0, 0, 0, 0);

  const diffMs = due.getTime() - today.getTime();
  const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays);
    const isBadDebt = config.badDebtDays && overdueDays > config.badDebtDays;
    return {
      status: 'overdue',
      statusLabel: isBadDebt ? `Quá hạn ${overdueDays} ngày (Khó đòi)` : `Quá hạn ${overdueDays} ngày`,
      diffDays,
    };
  }

  if (diffDays <= (config.dueSoonDays || 7)) {
    return {
      status: 'due',
      statusLabel: diffDays === 0 ? 'Đến hạn hôm nay' : `Sắp đến hạn (${diffDays} ngày)`,
      diffDays,
    };
  }

  return {
    status: 'ontime',
    statusLabel: 'Trong hạn thanh toán',
    diffDays,
  };
};

// Hàm định dạng số phân tách hàng nghìn (không làm tròn đến 1.000đ cho dữ liệu kế toán gốc)
const formatNumberGroup = (val: number | string | undefined | null): string => {
  if (val === undefined || val === null || val === '') return '0';
  const num = typeof val === 'number' ? val : Number(String(val).replace(/\D/g, ''));
  if (isNaN(num)) return '0';
  return Math.trunc(num).toLocaleString('vi-VN');
};

// Định dạng tiền tệ cho ô nhập liệu (Input field): không tự làm tròn hàng nghìn, cho phép xóa trống
const formatMoneyInput = (val: string | number | undefined | null): string => {
  if (val === undefined || val === null || val === '') return '';
  const digits = String(val).replace(/\D/g, '');
  if (!digits) return '';
  return Number(digits).toLocaleString('vi-VN');
};

// Giao dich lich su thu no
export interface PaymentHistoryRecord {
  id: string;
  code: string;
  dateTime: string;
  method: string;
  amount: number;
  debitAccount?: string;
  creditAccount?: string;
  bankAccount?: string;
  bankRef?: string;
  payerName?: string;
  payerAddress?: string;
  accountant?: string;
  originalDocsCount?: string;
  note?: string;
}

// Hàm đọc số tiền thành chữ tiếng Việt (không làm tròn đến 1.000đ)
export const convertNumberToVietnameseWords = (num: number): string => {
  const rounded = Math.trunc(Number(num) || 0);
  if (!rounded || isNaN(rounded) || rounded <= 0) return 'Không đồng chẵn.';
  const digits = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

  const readThreeDigits = (n: number, showLeadingZeroHundred: boolean): string => {
    let text = '';
    const h = Math.floor(n / 100);
    const rem = n % 100;
    const t = Math.floor(rem / 10);
    const u = rem % 10;

    if (h > 0 || showLeadingZeroHundred) {
      text += digits[h] + ' trăm ';
      if (t === 0 && u > 0) text += 'lẻ ';
    }
    if (t === 1) {
      text += 'mười ';
    } else if (t > 1) {
      text += digits[t] + ' mươi ';
    }
    if (t > 0 && u === 1 && t !== 1) {
      text += 'mốt ';
    } else if (u === 5 && (t > 0 || h > 0)) {
      text += 'lăm ';
    } else if (u > 0 && (t > 0 || h > 0 || !showLeadingZeroHundred)) {
      text += digits[u] + ' ';
    }
    return text;
  };

  const scaleNames = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];
  let remaining = Math.floor(rounded);
  const blocks: number[] = [];
  while (remaining > 0) {
    blocks.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  let fullText = '';
  for (let idx = blocks.length - 1; idx >= 0; idx--) {
    const val = blocks[idx];
    if (val > 0) {
      const isFirst = idx === blocks.length - 1;
      fullText += readThreeDigits(val, !isFirst) + scaleNames[idx] + ' ';
    }
  }

  fullText = fullText.trim();
  if (!fullText) return 'Không đồng chẵn.';
  const cap = fullText.charAt(0).toUpperCase() + fullText.slice(1);
  return `${cap} đồng chẵn.`;
};

// ==========================================
// 1. DATA TYPES CHO 4 BƯỚC CỦA CÔNG NỢ VÀ CHI PHÍ
// ==========================================

// Phiếu phát sinh công nợ / Đợt thanh toán
export interface DebtEntryItem {
  id: string;
  code: string;
  title: string;
  date: string;
  time?: string;
  contractValue: number;
  paidAmount: number;
  dueDate: string;
  remainingAmount: number;
  status: 'ontime' | 'due' | 'overdue' | 'completed' | string;
  statusLabel: string;
  payments?: any[];
}

// Bước 1: Công nợ phải thu theo từng khách hàng
export interface ReceivableItem {
  id: string;
  code: string;
  customerId?: string;
  customerCode?: string;
  customerPhone?: string;
  customerName: string;
  customerAddress: string;
  projectName: string;
  contractValue: number;
  paidAmount: number;
  remainingAmount: number;
  dueDate: string;
  status: 'ontime' | 'due' | 'overdue' | 'completed' | string;
  statusLabel: string;
  managerName: string;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
  entries: DebtEntryItem[];
}

// Phiếu phát sinh công nợ phải trả
export interface PayableEntryItem {
  id: string;
  code: string;
  title: string;
  date: string;
  time?: string;
  totalAmount: number;
  paidAmount: number;
  dueDate: string;
  remainingAmount: number;
  status: 'pending' | 'due_soon' | 'overdue' | 'completed';
  statusLabel: string;
  items?: any[];
  payments?: any[];
}

// Bước 2: Công nợ phải trả theo từng nhà cung cấp
export interface PayableItem {
  id: string;
  code: string;
  partnerType?: 'supplier' | 'transporter';
  supplierName: string;
  supplierAddress: string;
  poCode: string;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  dueDate: string;
  status: 'pending' | 'due_soon' | 'overdue' | 'completed';
  statusLabel: string;
  accountant: string;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
  entries: PayableEntryItem[];
}

// Chi tiết khế ước nhận nợ / Giải ngân
export interface LoanDrawdownItem {
  id: string;
  loanId: string;
  drawdownCode: string;
  drawdownDate: string;
  maturityDate: string;
  amount: number;
  paidPrincipal: number;
  remainingPrincipal: number;
  interestRate: number;
  purpose: string;
  status: 'active' | 'closed';
}

// Bước 3: Nợ vay ngân hàng và tổ chức tín dụng (chuẩn quản trị tín dụng và BCTC TT200)
export interface LoanItem {
  id: string;
  code: string;
  bankName: string;
  contractCode: string;
  facilityType: 'working_capital' | 'term_loan' | 'overdraft' | 'guarantee' | 'letter_of_credit';
  facilityLabel: string;
  termType: 'short_term' | 'long_term';
  loanLimit: number;
  paidPrincipal: number;
  remainingPrincipal: number;
  dueWithin12m: number;
  interestRate: string;
  interestRateVal?: number;
  interestType?: 'fixed' | 'floating';
  interestPaymentDay?: number;
  monthlyInterestEst?: number;
  startDate: string;
  maturityDate: string;
  collateralAssetId?: string;
  collateralName?: string;
  collateralValue?: number;
  bankAccountId?: string;
  bankAccountNumber?: string;
  status: 'active' | 'due_soon' | 'overdue' | 'closed';
  statusLabel: string;
  loanType: string;
  notes?: string;
}

// Bước 4: Quản lý chi phí
export interface ExpenseItem {
  id: string;
  code: string;
  title: string;
  category: 'production' | 'sales' | 'administrative' | 'finance';
  categoryLabel: string;
  amount: number;
  department: string;
  proposer?: string;
  spendDate: string;
  spender: string;
  status: 'approved' | 'pending' | 'rejected';
  statusLabel: string;
  notes?: string;
  debitAccount?: string;
  debitAccountName?: string;
  creditAccount?: string;
  creditAccountName?: string;
  operationType?: string;
  isAutoDepreciation?: boolean;
  depreciationBreakdown?: { prod: number; sales: number; admin: number };
}

// 3 nhóm chi phí chuẩn theo yêu cầu quản trị doanh nghiệp:
// 1. Chi phí mua hàng (Đơn mua hàng, NVL, vật tư, phụ liệu sản xuất)
// 2. Thanh toán công nợ (Trả nợ NCC, tạm ứng người lao động, BHXH, thuế, nợ vay)
// 3. Chi phí vận hành (Chi phí QLDN, bán hàng, sản xuất chung, khấu hao TSCĐ & tài chính)
export type ExpenseGroupType = 'purchase' | 'debt_payment' | 'operating';

export const classifyExpenseItem = (item: ExpenseItem): ExpenseGroupType => {
  const op = item.operationType || '';
  const debit = String(item.debitAccount || '').replace(/['"]/g, '').trim();
  const titleLower = (item.title || '').toLowerCase();
  const catLabelLower = (item.categoryLabel || '').toLowerCase();

  // 1. Chi phí mua hàng: Đơn mua hàng (PURCHASE_ORDER), mua NVL 621, mua hàng 156/152/153, hoặc liên quan đến đơn hàng mua sắm
  if (
    op === 'PURCHASE_ORDER' ||
    op === 'expense_materials_621' ||
    op === 'expense_goods_156' ||
    debit === '621' ||
    debit === '152' ||
    debit === '156' ||
    debit === '153'
  ) {
    return 'purchase';
  }

  // 2. Thanh toán công nợ: Trả nợ NCC (331), tạm ứng nhân viên (141), trả lương (334), nộp bảo hiểm (338), nộp thuế (333), trả gốc vay (341)
  if (
    op === 'PERSONAL_REQUEST' ||
    op === 'advance_payment' ||
    op === 'pay_supplier_bank' ||
    op === 'pay_supplier_cash' ||
    op === 'pay_salary_bank' ||
    op === 'pay_salary_cash' ||
    op === 'pay_insurance' ||
    op === 'pay_tax' ||
    debit === '331' ||
    debit === '141' ||
    debit === '334' ||
    debit === '338' ||
    debit === '333' ||
    debit === '341'
  ) {
    return 'debt_payment';
  }

  // 3. Chi phí vận hành: Khấu hao TSCĐ, Chi phí bán hàng (641), Chi phí QLDN (642), Chi phí SXC (627), Chi phí tài chính (635), Chi phí khác (811)
  return 'operating';
};

// Danh mục loại nghiệp vụ chi chuẩn kế toán doanh nghiệp (Tự động định khoản kép đầy đủ theo TT200 / TT133, phân nhóm trực quan)
export const EXPENSE_OPERATION_TYPES = [
  // ── NHÓM 1: CHI PHÍ SẢN XUẤT ──
  {
    id: 'expense_materials_621',
    label: 'Mua nguyên vật liệu trực tiếp sản xuất sen vòi, sứ vệ sinh',
    groupLabel: 'CHI PHÍ SẢN XUẤT',
    cat: 'production' as const,
    catLabel: 'Chi phí sản xuất',
    dept: 'Khối Sản Xuất',
    debit: '621',
    debitName: '621 - Chi phí nguyên liệu, vật liệu trực tiếp',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },
  {
    id: 'expense_labor_622',
    label: 'Chi trả nhân công trực tiếp xưởng sản xuất',
    groupLabel: 'CHI PHÍ SẢN XUẤT',
    cat: 'production' as const,
    catLabel: 'Chi phí sản xuất',
    dept: 'Khối Sản Xuất',
    debit: '622',
    debitName: '622 - Chi phí nhân công trực tiếp xưởng',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },
  {
    id: 'production_overhead',
    label: 'Bảo dưỡng máy móc, điện nước, phụ liệu xưởng sản xuất',
    groupLabel: 'CHI PHÍ SẢN XUẤT',
    cat: 'production' as const,
    catLabel: 'Chi phí sản xuất',
    dept: 'Khối Sản Xuất',
    debit: '627',
    debitName: '627 - Chi phí sản xuất chung (máy móc, điện, xưởng)',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },
  {
    id: 'production_outsourcing',
    label: 'Chi phí thuê gia công, xi mạ PVD, xử lý bề mặt bên ngoài',
    groupLabel: 'CHI PHÍ SẢN XUẤT',
    cat: 'production' as const,
    catLabel: 'Chi phí sản xuất',
    dept: 'Khối Sản Xuất',
    debit: '627',
    debitName: '627 - Chi phí sản xuất chung (Xi mạ, gia công ngoài)',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },
  {
    id: 'production_tools',
    label: 'Mua công cụ dụng cụ, đồ bảo hộ lao động, jig gá xưởng sản xuất',
    groupLabel: 'CHI PHÍ SẢN XUẤT',
    cat: 'production' as const,
    catLabel: 'Chi phí sản xuất',
    dept: 'Khối Sản Xuất',
    debit: '627',
    debitName: '627 - Chi phí sản xuất chung (Công cụ, BHLĐ)',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },

  // ── NHÓM 2: CHI PHÍ BÁN HÀNG ──
  {
    id: 'sales_transport',
    label: 'Cước xe tải, vận chuyển giao hàng đại lý và showroom',
    groupLabel: 'CHI PHÍ BÁN HÀNG',
    cat: 'sales' as const,
    catLabel: 'Chi phí bán hàng',
    dept: 'Phòng Kinh Doanh',
    debit: '641',
    debitName: '641 - Chi phí bán hàng và vận chuyển',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },
  {
    id: 'sales_marketing',
    label: 'Chi phí quảng cáo tiếp thị, hội chợ triển lãm Vietbuild',
    groupLabel: 'CHI PHÍ BÁN HÀNG',
    cat: 'sales' as const,
    catLabel: 'Chi phí bán hàng',
    dept: 'Phòng Kinh Doanh',
    debit: '641',
    debitName: '641 - Chi phí bán hàng (Quảng cáo, Triển lãm)',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },
  {
    id: 'sales_packaging',
    label: 'Chi phí vỏ hộp bao bì carton, mút xốp đóng gói sản phẩm',
    groupLabel: 'CHI PHÍ BÁN HÀNG',
    cat: 'sales' as const,
    catLabel: 'Chi phí bán hàng',
    dept: 'Phòng Kinh Doanh',
    debit: '641',
    debitName: '641 - Chi phí bán hàng (Bao bì, đóng gói)',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },
  {
    id: 'sales_commission',
    label: 'Chiết khấu thương mại, hoa hồng bán hàng cho đại lý cấp 1',
    groupLabel: 'CHI PHÍ BÁN HÀNG',
    cat: 'sales' as const,
    catLabel: 'Chi phí bán hàng',
    dept: 'Phòng Kinh Doanh',
    debit: '641',
    debitName: '641 - Chi phí bán hàng (Hoa hồng, chiết khấu)',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },
  {
    id: 'sales_showroom_display',
    label: 'Chi phí kệ mẫu trưng bày sen vòi, bồn cầu tại showroom đại lý',
    groupLabel: 'CHI PHÍ BÁN HÀNG',
    cat: 'sales' as const,
    catLabel: 'Chi phí bán hàng',
    dept: 'Phòng Kinh Doanh',
    debit: '641',
    debitName: '641 - Chi phí bán hàng (Kệ mẫu showroom)',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },
  {
    id: 'sales_travel',
    label: 'Công tác phí phát triển thị trường đại lý thiết bị vệ sinh',
    groupLabel: 'CHI PHÍ BÁN HÀNG',
    cat: 'sales' as const,
    catLabel: 'Chi phí bán hàng',
    dept: 'Phòng Kinh Doanh',
    debit: '641',
    debitName: '641 - Chi phí bán hàng (Công tác phí thị trường)',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },

  // ── NHÓM 3: CHI PHÍ QUẢN LÝ DOANH NGHIỆP ──
  {
    id: 'expense_admin_642',
    label: 'Văn phòng phẩm, tiếp khách, quản lý doanh nghiệp',
    groupLabel: 'CHI PHÍ QUẢN LÝ DOANH NGHIỆP',
    cat: 'administrative' as const,
    catLabel: 'Chi phí quản lý',
    dept: 'Phòng Hành Chính Nhân Sự',
    debit: '642',
    debitName: '642 - Chi phí quản lý doanh nghiệp',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },
  {
    id: 'admin_utilities',
    label: 'Chi phí điện, nước, viễn thông, mạng internet văn phòng',
    groupLabel: 'CHI PHÍ QUẢN LÝ DOANH NGHIỆP',
    cat: 'administrative' as const,
    catLabel: 'Chi phí quản lý',
    dept: 'Phòng Hành Chính Nhân Sự',
    debit: '642',
    debitName: '642 - Chi phí quản lý doanh nghiệp (Điện, nước, net)',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },
  {
    id: 'admin_software',
    label: 'Chi phí bản quyền phần mềm ERP, CRM, duy trì máy chủ',
    groupLabel: 'CHI PHÍ QUẢN LÝ DOANH NGHIỆP',
    cat: 'administrative' as const,
    catLabel: 'Chi phí quản lý',
    dept: 'Phòng Hành Chính Nhân Sự',
    debit: '642',
    debitName: '642 - Chi phí quản lý doanh nghiệp (Phần mềm, IT)',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },
  {
    id: 'admin_rent',
    label: 'Chi phí thuê văn phòng, kho bãi, trụ sở làm việc công ty',
    groupLabel: 'CHI PHÍ QUẢN LÝ DOANH NGHIỆP',
    cat: 'administrative' as const,
    catLabel: 'Chi phí quản lý',
    dept: 'Ban Giám Đốc',
    debit: '642',
    debitName: '642 - Chi phí quản lý doanh nghiệp (Thuê văn phòng)',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },
  {
    id: 'admin_training_recruitment',
    label: 'Chi phí tuyển dụng, đào tạo nâng cao nghiệp vụ nhân viên',
    groupLabel: 'CHI PHÍ QUẢN LÝ DOANH NGHIỆP',
    cat: 'administrative' as const,
    catLabel: 'Chi phí quản lý',
    dept: 'Phòng Hành Chính Nhân Sự',
    debit: '642',
    debitName: '642 - Chi phí quản lý doanh nghiệp (Đào tạo, tuyển dụng)',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },
  {
    id: 'admin_consulting_legal',
    label: 'Chi phí dịch vụ pháp lý, tư vấn, kiểm toán độc lập',
    groupLabel: 'CHI PHÍ QUẢN LÝ DOANH NGHIỆP',
    cat: 'administrative' as const,
    catLabel: 'Chi phí quản lý',
    dept: 'Phòng Tài Chính Kế Toán',
    debit: '642',
    debitName: '642 - Chi phí quản lý doanh nghiệp (Tư vấn, kiểm toán)',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },

  // ── NHÓM 4: CHI PHÍ TÀI CHÍNH ──
  {
    id: 'financial_interest',
    label: 'Trả lãi vay ngân hàng định kỳ (Vietcombank, BIDV)',
    groupLabel: 'CHI PHÍ TÀI CHÍNH',
    cat: 'finance' as const,
    catLabel: 'Chi phí tài chính',
    dept: 'Phòng Tài Chính Kế Toán',
    debit: '635',
    debitName: '635 - Chi phí tài chính (Lãi vay và phí NH)',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },
  {
    id: 'financial_fee',
    label: 'Phí dịch vụ ngân hàng, phí chuyển tiền trong và quốc tế',
    groupLabel: 'CHI PHÍ TÀI CHÍNH',
    cat: 'finance' as const,
    catLabel: 'Chi phí tài chính',
    dept: 'Phòng Tài Chính Kế Toán',
    debit: '635',
    debitName: '635 - Chi phí tài chính (Lãi vay và phí NH)',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },
  {
    id: 'financial_discount',
    label: 'Chiết khấu thanh toán cho khách hàng thanh toán sớm',
    groupLabel: 'CHI PHÍ TÀI CHÍNH',
    cat: 'finance' as const,
    catLabel: 'Chi phí tài chính',
    dept: 'Phòng Tài Chính Kế Toán',
    debit: '635',
    debitName: '635 - Chi phí tài chính (Chiết khấu thanh toán)',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },

  // ── NHÓM 5: THANH TOÁN CÔNG NỢ & NGHĨA VỤ ──
  {
    id: 'pay_supplier_bank',
    label: 'Thanh toán tiền hàng cho Nhà cung cấp vật tư và thiết bị (Ủy nhiệm chi UNC)',
    groupLabel: 'THANH TOÁN CÔNG NỢ VÀ NGHĨA VỤ',
    cat: 'production' as const,
    catLabel: 'Thanh toán công nợ',
    dept: 'Phòng Mua Hàng',
    debit: '331',
    debitName: '331 - Phải trả cho người bán (Nhà cung cấp)',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },
  {
    id: 'pay_supplier_cash',
    label: 'Thanh toán tiền hàng cho Nhà cung cấp bằng tiền mặt',
    groupLabel: 'THANH TOÁN CÔNG NỢ VÀ NGHĨA VỤ',
    cat: 'production' as const,
    catLabel: 'Thanh toán công nợ',
    dept: 'Phòng Mua Hàng',
    debit: '331',
    debitName: '331 - Phải trả cho người bán (Nhà cung cấp)',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },
  {
    id: 'pay_salary_bank',
    label: 'Chi trả tiền lương cán bộ công nhân viên (Chuyển khoản)',
    groupLabel: 'THANH TOÁN CÔNG NỢ VÀ NGHĨA VỤ',
    cat: 'administrative' as const,
    catLabel: 'Chi trả tiền lương',
    dept: 'Phòng Hành Chính Nhân Sự',
    debit: '334',
    debitName: '334 - Phải trả người lao động (Tiền lương)',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },
  {
    id: 'pay_salary_cash',
    label: 'Chi trả tiền lương công nhân viên bằng tiền mặt quỹ',
    groupLabel: 'THANH TOÁN CÔNG NỢ VÀ NGHĨA VỤ',
    cat: 'administrative' as const,
    catLabel: 'Chi trả tiền lương',
    dept: 'Phòng Hành Chính Nhân Sự',
    debit: '334',
    debitName: '334 - Phải trả người lao động (Tiền lương)',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },
  {
    id: 'pay_insurance',
    label: 'Chi nộp tiền BHXH, BHYT, BHTN và kinh phí công đoàn',
    groupLabel: 'THANH TOÁN CÔNG NỢ VÀ NGHĨA VỤ',
    cat: 'administrative' as const,
    catLabel: 'Nghĩa vụ bảo hiểm',
    dept: 'Phòng Hành Chính Nhân Sự',
    debit: '338',
    debitName: '338 - Phải trả, phải nộp khác (BHXH, BHYT, KPCĐ)',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },
  {
    id: 'pay_tax',
    label: 'Chi nộp thuế và các khoản phải nộp Ngân sách Nhà nước (GTGT, TNDN)',
    groupLabel: 'THANH TOÁN CÔNG NỢ VÀ NGHĨA VỤ',
    cat: 'administrative' as const,
    catLabel: 'Nghĩa vụ ngân sách',
    dept: 'Phòng Tài Chính Kế Toán',
    debit: '333',
    debitName: '333 - Thuế và các khoản phải nộp Nhà nước',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },
  {
    id: 'advance_employee',
    label: 'Tạm ứng công tác phí / mua vật tư cho nhân viên công ty',
    groupLabel: 'THANH TOÁN CÔNG NỢ VÀ NGHĨA VỤ',
    cat: 'administrative' as const,
    catLabel: 'Tạm ứng nội bộ',
    dept: 'Phòng Kế Toán',
    debit: '141',
    debitName: '141 - Tạm ứng nhân viên',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },

  // ── NHÓM 6: CHI PHÍ KHÁC & CHI PHÍ TRẢ TRƯỚC ──
  {
    id: 'other_penalty',
    label: 'Chi tiền phạt vi phạm hợp đồng, phạt thuế, nộp phạt',
    groupLabel: 'CHI PHÍ KHÁC VÀ CHI PHÍ TRẢ TRƯỚC',
    cat: 'administrative' as const,
    catLabel: 'Chi phí khác',
    dept: 'Phòng Kế Toán',
    debit: '811',
    debitName: '811 - Chi phí khác (phạt, chi phí ngoài HĐ)',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },
  {
    id: 'other_expenses',
    label: 'Các khoản chi phí bất thường khác ngoài hoạt động',
    groupLabel: 'CHI PHÍ KHÁC VÀ CHI PHÍ TRẢ TRƯỚC',
    cat: 'administrative' as const,
    catLabel: 'Chi phí khác',
    dept: 'Phòng Kế Toán',
    debit: '811',
    debitName: '811 - Chi phí khác',
    credit: '1111',
    creditName: '1111 - Tiền mặt tại quỹ (VND)',
  },
  {
    id: 'prepaid_expenses',
    label: 'Chi phí trả trước phân bổ (Thuê xưởng, bảo hiểm, công cụ)',
    groupLabel: 'CHI PHÍ KHÁC VÀ CHI PHÍ TRẢ TRƯỚC',
    cat: 'administrative' as const,
    catLabel: 'Chi phí trả trước',
    dept: 'Phòng Kế Toán',
    debit: '242',
    debitName: '242 - Chi phí trả trước phân bổ',
    credit: '1121',
    creditName: '1121 - Tiền gửi ngân hàng Vietcombank',
  },
];

export const STANDARD_DEBIT_ACCOUNTS = [
  { code: '621', name: '621 - Chi phí nguyên liệu, vật liệu trực tiếp' },
  { code: '622', name: '622 - Chi phí nhân công trực tiếp xưởng' },
  { code: '627', name: '627 - Chi phí sản xuất chung (máy móc, điện, xưởng)' },
  { code: '641', name: '641 - Chi phí bán hàng và vận chuyển' },
  { code: '642', name: '642 - Chi phí quản lý doanh nghiệp' },
  { code: '635', name: '635 - Chi phí tài chính (lãi vay, phí NH)' },
  { code: '811', name: '811 - Chi phí khác (phạt, chi phí ngoài HĐ)' },
  { code: '331', name: '331 - Phải trả cho người bán (Nhà cung cấp)' },
  { code: '334', name: '334 - Phải trả người lao động (Tiền lương)' },
  { code: '338', name: '338 - Phải trả, phải nộp khác (BHXH, BHYT, KPCĐ)' },
  { code: '333', name: '333 - Thuế và các khoản phải nộp Nhà nước' },
  { code: '141', name: '141 - Tạm ứng nhân viên' },
  { code: '242', name: '242 - Chi phí trả trước phân bổ' },
];

export const STANDARD_CREDIT_ACCOUNTS = [
  { code: '1111', name: '1111 - Tiền mặt tại quỹ (VND)' },
  { code: '1121', name: '1121 - Tiền gửi ngân hàng Vietcombank' },
  { code: '1122', name: '1122 - Tiền gửi ngân hàng BIDV' },
  { code: '1124', name: '1124 - Tiền gửi ngân hàng VietinBank' },
  { code: '331', name: '331 - Phải trả người bán (Đối trừ công nợ)' },
  { code: '141', name: '141 - Hoàn ứng tạm ứng nhân viên' },
];

export interface DebtCostManagementViewProps {
  currentStep: number;
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
  user?: any;
  onUpdateTickerItems?: (items: TickerItem[]) => void;
}

// ==========================================
// 2. DỮ LIỆU KHỞI TẠO MẪU CHUẨN THỰC TẾ
// ==========================================

const INITIAL_RECEIVABLES: ReceivableItem[] = [];
const INITIAL_PAYABLES: PayableItem[] = [];
const INITIAL_LOANS: LoanItem[] = [];
const INITIAL_EXPENSES: ExpenseItem[] = [];

// Hàm lấy tên tài khoản đăng nhập hiện tại từ props hoặc session lưu trữ
const getLoggedInUserName = (userProp?: any): string => {
  if (userProp?.name) return userProp.name;
  if (userProp?.employee?.fullName) return userProp.employee.fullName;
  if (userProp?.fullName) return userProp.fullName;
  try {
    const saved = localStorage.getItem('seajong_session') || localStorage.getItem('decodoor_session');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed.user?.name) return parsed.user.name;
      if (parsed.user?.fullName) return parsed.user.fullName;
      if (parsed.user?.username) return parsed.user.username;
    }
  } catch { }
  return '';
};

export const DebtCostManagementView: React.FC<DebtCostManagementViewProps> = ({
  currentStep,
  onShowToast,
  user,
  onUpdateTickerItems,
}) => {
  const { user: authUser } = useAuth();
  const activeUser = user || authUser;
  // Dữ liệu từng bước
  const [receivables, setReceivables] = useState<ReceivableItem[]>(INITIAL_RECEIVABLES);
  const [payables, setPayables] = useState<PayableItem[]>(INITIAL_PAYABLES);
  const [loans, setLoans] = useState<LoanItem[]>(INITIAL_LOANS);
  const [expenses, setExpenses] = useState<ExpenseItem[]>(INITIAL_EXPENSES);
  const [_isLoading, setIsLoading] = useState(false);
  const [selectedYear, setSelectedYear] = useState('2026');
  const [dbFixedAssets, setDbFixedAssets] = useState<any[]>([]);

  // Tính toán mức trích khấu hao TSCĐ định kỳ hàng tháng từ cơ sở dữ liệu fixed_assets
  const fixedAssetDepreciationMonthly = useMemo(() => {
    let prod = 0;
    let sales = 0;
    let admin = 0;

    const assetsToUse = dbFixedAssets || [];

    assetsToUse.forEach((asset: any) => {
      const orig = Number(asset.originalPrice) || 0;
      const months = Number(asset.depreciationMonths) || 60;
      const monthlyAmt = months > 0 ? Math.round(orig / months) : 0;
      const cat = asset.category || '';

      if (cat === 'machinery' || cat === 'workshop' || cat === 'measuring') {
        prod += monthlyAmt;
      } else if (cat === 'vehicle') {
        sales += monthlyAmt;
      } else {
        admin += monthlyAmt;
      }
    });

    return {
      prod,
      sales,
      admin,
      total: prod + sales + admin,
    };
  }, [dbFixedAssets]);

  // Tính toán số liệu thống kê realtime cho Ticker chuyên biệt theo từng tab (bước) được chọn
  const debtCostTickerItems = useMemo<TickerItem[]>(() => {
    // 1. Số liệu tổng hợp Công nợ phải thu (TK 131)
    const totalRecRemaining = receivables.reduce((sum, r) => sum + (Number(r.remainingAmount) || 0), 0);
    const totalRecPaid = receivables.reduce((sum, r) => sum + (Number(r.paidAmount) || 0), 0);
    const totalRecContract = receivables.reduce((sum, r) => sum + (Number(r.contractValue) || (Number(r.paidAmount) + Number(r.remainingAmount)) || 0), 0);
    const recoveryRate = totalRecContract > 0 ? ((totalRecPaid / totalRecContract) * 100).toFixed(1) : '0';

    const overdueRecItems = receivables.filter((r) => r.status === 'overdue' || (r.entries || []).some((e) => e.status === 'overdue'));
    const totalRecOverdue = receivables.reduce((sum, r) => {
      if (r.status === 'overdue') return sum + (Number(r.remainingAmount) || 0);
      const entrySum = (r.entries || []).filter((e) => e.status === 'overdue').reduce((s, e) => s + (Number(e.remainingAmount) || 0), 0);
      return sum + entrySum;
    }, 0);

    // 2. Số liệu tổng hợp Công nợ phải trả (TK 331)
    const totalPayRemaining = payables.reduce((sum, p) => sum + (Number(p.remainingAmount) || 0), 0);
    const totalPayPaid = payables.reduce((sum, p) => sum + (Number(p.paidAmount) || 0), 0);
    const totalPayContract = payables.reduce((sum, p) => sum + (Number(p.totalAmount) || (Number(p.paidAmount) + Number(p.remainingAmount)) || 0), 0);
    const payRate = totalPayContract > 0 ? ((totalPayPaid / totalPayContract) * 100).toFixed(1) : '0';

    const overduePayItems = payables.filter((p) => p.status === 'overdue' || (p.entries || []).some((e) => e.status === 'overdue'));
    const totalPayOverdue = payables.reduce((sum, p) => {
      if (p.status === 'overdue') return sum + (Number(p.remainingAmount) || 0);
      const entrySum = (p.entries || []).filter((e) => e.status === 'overdue').reduce((s, e) => s + (Number(e.remainingAmount) || 0), 0);
      return sum + entrySum;
    }, 0);

    // 3. Số liệu tổng hợp Nợ vay ngân hàng (TK 341)
    const totalLoanRemaining = loans.reduce((sum, l) => sum + (Number(l.remainingPrincipal) || 0), 0);
    const totalLoanLimit = loans.reduce((sum, l) => sum + (Number(l.loanLimit) || 0), 0);
    const totalLoanPaid = loans.reduce((sum, l) => sum + (Number(l.paidPrincipal) || 0), 0);
    const totalLoan12m = loans.reduce((sum, l) => sum + (Number(l.dueWithin12m) || 0), 0);
    const totalLoanInterest = loans.reduce((sum, l) => sum + (Number(l.monthlyInterestEst) || 0), 0);

    // 4. Số liệu tổng hợp Quản lý chi phí (TK 62-64)
    const totalExpense = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const allPurchaseTotal = expenses.filter((e) => classifyExpenseItem(e) === 'purchase').reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const allDebtTotal = expenses.filter((e) => classifyExpenseItem(e) === 'debt_payment').reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const allOperatingTotal = expenses.filter((e) => classifyExpenseItem(e) === 'operating').reduce((sum, e) => sum + (Number(e.amount) || 0), 0) + fixedAssetDepreciationMonthly.total;

    // Các thẻ Ticker cơ bản theo đúng yêu cầu: Tổng số tiền gốc, Tổng đã thu/trả, Tổng nợ phải thu/trả
    const tickerRecItem: TickerItem = {
      badge: 'CÔNG NỢ PHẢI THU',
      badgeColor: 'bg-sky-50 text-sky-700 border-sky-200',
      text: `Tổng số tiền gốc: <strong>${formatNumberGroup(totalRecContract)} đ</strong> • Tổng đã thu: <strong style="color: #059669">${formatNumberGroup(totalRecPaid)} đ</strong> (${recoveryRate}%) • Tổng nợ phải thu: <strong style="color: #dc2626">${formatNumberGroup(totalRecRemaining)} đ</strong> (${receivables.length} khách hàng)`,
    };

    const tickerPayItem: TickerItem = {
      badge: 'CÔNG NỢ PHẢI TRẢ',
      badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
      text: `Tổng số tiền gốc: <strong>${formatNumberGroup(totalPayContract)} đ</strong> • Tổng đã trả: <strong style="color: #059669">${formatNumberGroup(totalPayPaid)} đ</strong> (${payRate}%) • Tổng nợ phải trả: <strong style="color: #dc2626">${formatNumberGroup(totalPayRemaining)} đ</strong> (${payables.length} đối tác)`,
    };

    const tickerLoanItem: TickerItem = {
      badge: 'VAY VỐN NGÂN HÀNG',
      badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
      text: `Tổng hạn mức vay: <strong>${formatNumberGroup(totalLoanLimit)} đ</strong> • Đã trả nợ gốc: <strong style="color: #059669">${formatNumberGroup(totalLoanPaid)} đ</strong> • Dư nợ còn lại: <strong style="color: #dc2626">${formatNumberGroup(totalLoanRemaining)} đ</strong> (${loans.length} HĐ)`,
    };

    const tickerExpItem: TickerItem = {
      badge: 'QUẢN LÝ CHI PHÍ',
      badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      text: `Tổng chi phí: <strong>${formatNumberGroup(totalExpense)} đ</strong> • Mua hàng: <strong>${formatNumberGroup(allPurchaseTotal)} đ</strong> • Công nợ: <strong>${formatNumberGroup(allDebtTotal)} đ</strong> • Vận hành: <strong>${formatNumberGroup(allOperatingTotal)} đ</strong>`,
    };

    if (currentStep === 1) {
      return [
        tickerRecItem,
        tickerPayItem,
        overdueRecItems.length > 0
          ? {
            badge: 'NỢ PHẢI THU QUÁ HẠN',
            badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
            text: `Cảnh báo: Có <strong>${overdueRecItems.length} khoản nợ quá hạn</strong> thu hồi: <strong>${formatNumberGroup(totalRecOverdue)} đ</strong>`,
          }
          : {
            badge: 'TRONG HẠN AN TOÀN',
            badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            text: `Dư nợ trong hạn an toàn: <strong>${formatNumberGroup(totalRecRemaining)} đ</strong> (100% trong hạn thanh toán)`,
          },
        tickerLoanItem,
        tickerExpItem,
      ];
    }

    if (currentStep === 2) {
      return [
        tickerPayItem,
        tickerRecItem,
        overduePayItems.length > 0
          ? {
            badge: 'NỢ PHẢI TRẢ QUÁ HẠN',
            badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
            text: `Cảnh báo: Có <strong>${overduePayItems.length} khoản nợ quá hạn</strong> chưa trả NCC: <strong>${formatNumberGroup(totalPayOverdue)} đ</strong>`,
          }
          : {
            badge: 'TRONG HẠN THANH TOÁN',
            badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            text: `100% các khoản phải trả nhà cung cấp và đối tác vận chuyển đều trong thời hạn thanh toán`,
          },
        tickerLoanItem,
        tickerExpItem,
      ];
    }

    if (currentStep === 3) {
      return [
        tickerLoanItem,
        tickerRecItem,
        tickerPayItem,
        totalLoan12m > 0
          ? {
            badge: 'GỐC ĐẾN HẠN 12T',
            badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
            text: `Nợ gốc ngân hàng đến hạn trả trong 12 tháng tới (Mã 320 B01): <strong>${formatNumberGroup(totalLoan12m)} đ</strong>`,
          }
          : {
            badge: 'CHI PHÍ LÃI VAY',
            badgeColor: 'bg-sky-50 text-sky-700 border-sky-200',
            text: `Ước tính lãi vay phải trả tháng này: <strong>${formatNumberGroup(totalLoanInterest)} đ</strong>`,
          },
        tickerExpItem,
      ];
    }

    return [
      tickerExpItem,
      tickerRecItem,
      tickerPayItem,
      tickerLoanItem,
    ];
  }, [receivables, payables, loans, expenses, currentStep, selectedYear, fixedAssetDepreciationMonthly]);

  useEffect(() => {
    onUpdateTickerItems?.(debtCostTickerItems);
  }, [debtCostTickerItems, onUpdateTickerItems]);

  // Cấu hình mốc tuổi nợ (Đến hạn, Quá hạn)
  const [isDebtAgingConfigOpen, setIsDebtAgingConfigOpen] = useState(false);
  const [debtAgingConfig, setDebtAgingConfig] = useState<DebtAgingConfig>(() => {
    try {
      const cached = localStorage.getItem('seajong_debt_aging_config') || localStorage.getItem('decodoor_debt_aging_config');
      if (cached) return JSON.parse(cached);
    } catch { }
    return DEFAULT_DEBT_AGING_CONFIG;
  });

  useEffect(() => {
    fetch('/api/debts/aging-config')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.dueSoonDays === 'number') {
          setDebtAgingConfig(d);
          try {
            localStorage.setItem('seajong_debt_aging_config', JSON.stringify(d));
            localStorage.setItem('decodoor_debt_aging_config', JSON.stringify(d));
          } catch { }
        }
      })
      .catch(() => { });
  }, []);

  // Tải dữ liệu thực tế từ Database kèm tính toán trạng thái theo cấu hình tuổi nợ
  const fetchReceivables = async (agingCfg = debtAgingConfig) => {
    try {
      setIsLoading(true);
      const res = await fetch('/api/debts/receivables');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          const enriched = data.map((item: ReceivableItem) => {
            const calculated = calculateReceivableAgingStatus(item.dueDate, item.remainingAmount, agingCfg);
            const enrichedEntries = (item.entries || []).map((entry) => {
              const eRem = entry.remainingAmount !== undefined ? entry.remainingAmount : (entry.contractValue - (entry.paidAmount || 0));
              const eCalc = calculateReceivableAgingStatus(entry.dueDate || item.dueDate, eRem, agingCfg);
              return {
                ...entry,
                status: eCalc.status,
                statusLabel: eCalc.statusLabel,
              };
            });
            return {
              ...item,
              status: calculated.status,
              statusLabel: calculated.statusLabel,
              entries: enrichedEntries,
            };
          });
          const cleanReceivables = enriched.filter((item: any) =>
            !String(item.id || '').startsWith('PAY-') &&
            !String(item.code || '').startsWith('CNTR-') &&
            !String(item.code || '').startsWith('CNVC-') &&
            !(item.supplierName && !item.customerName)
          );
          setReceivables(cleanReceivables);
          return;
        }
      }
      setReceivables(INITIAL_RECEIVABLES);
    } catch (err) {
      console.error('Lỗi tải danh sách công nợ phải thu:', err);
      setReceivables(INITIAL_RECEIVABLES);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchPayables = async () => {
    try {
      const res = await fetch('/api/debts/payables');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          const cleanPayables = data.filter((item: any) =>
            !String(item.id || '').startsWith('REC-') &&
            !(item.code && String(item.code).startsWith('CNPT-') && !String(item.code).startsWith('CNPT-NCC')) &&
            !(item.customerName && !item.supplierName)
          );
          setPayables(cleanPayables);
          return;
        }
      }
      setPayables(INITIAL_PAYABLES);
    } catch (err) {
      console.error('Lỗi tải danh sách công nợ phải trả:', err);
      setPayables(INITIAL_PAYABLES);
    }
  };

  const fetchLoans = async () => {
    try {
      const res = await fetch('/api/debts/loans');
      if (res.ok) {
        const data = await res.json();
        setLoans(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error('Lỗi tải danh sách nợ vay từ DB:', err);
    }
  };

  const fetchExpenses = async () => {
    try {
      const res = await fetch('/api/debts/expenses');
      if (res.ok) {
        const data = await res.json();
        setExpenses(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error('Lỗi tải danh sách chi phí từ DB:', err);
    }
  };

  const [dbCashAssets, setDbCashAssets] = useState<Array<{ id: string; code?: string; name: string; type?: string; accountNumber: string; bankName: string; branch?: string; balance?: number; currency?: string }>>([]);

  const fetchDbFixedAssets = async () => {
    try {
      const res = await fetch('/api/finance/assets');
      if (res.ok) {
        const data = await res.json();
        setDbFixedAssets(Array.isArray(data) ? data : []);
        return;
      }
    } catch (err) {
      console.error('Lỗi tải danh sách TSCĐ từ máy chủ:', err);
    }
    setDbFixedAssets([]);
  };

  const fetchDbCashAssets = async () => {
    try {
      const res = await fetch('/api/finance/cash-assets');
      if (res.ok) {
        const data = await res.json();
        setDbCashAssets(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error('Lỗi tải danh sách tài khoản ngân hàng:', err);
    }
  };

  const handleSyncAll = () => {
    fetchReceivables();
    fetchPayables();
    fetchLoans();
    fetchExpenses();
    fetchDbFixedAssets();
    fetchDbCashAssets();
  };

  useEffect(() => {
    handleSyncAll();
    const handleFinanceSync = () => {
      fetchDbCashAssets();
    };
    window.addEventListener('seajong_finance_updated', handleFinanceSync);
    return () => window.removeEventListener('seajong_finance_updated', handleFinanceSync);
  }, []);

  const bankCashAssets = React.useMemo(
    () => dbCashAssets.filter((acc) => acc.type === 'bank' || Boolean(acc.accountNumber)),
    [dbCashAssets]
  );

  const formatCashAssetLabel = (acc: { bankName?: string; accountNumber?: string; branch?: string; name?: string }) =>
    [acc.bankName, acc.accountNumber, acc.branch].filter(Boolean).join(' - ') || acc.name || acc.accountNumber || '';

  // Bộ lọc và tìm kiếm dùng chung cho từng bước
  const [searchValue, setSearchValue] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  // Bộ lọc chuyên sâu cho nợ vay ngân hàng (Bước 3)
  const [loanFacilityFilter, setLoanFacilityFilter] = useState('all');
  const [loanTermFilter, setLoanTermFilter] = useState('all');

  // Bộ lọc cho Công nợ phải trả (Bước 2: Tất cả / Nhà cung cấp / Đơn vị vận chuyển)
  const [payablePartnerFilter, setPayablePartnerFilter] = useState<'all' | 'supplier' | 'transporter'>('all');

  // Modal quản lý Khế ước nhận nợ (Drawdowns / KUNN)
  const [isDrawdownModalOpen, setIsDrawdownModalOpen] = useState(false);
  const [selectedLoanForDrawdown, setSelectedLoanForDrawdown] = useState<LoanItem | null>(null);
  const [drawdowns, setDrawdowns] = useState<LoanDrawdownItem[]>([]);
  const [isLoadingDrawdowns, setIsLoadingDrawdowns] = useState(false);
  const [isAddingDrawdown, setIsAddingDrawdown] = useState(false);
  const [ddCode, setDdCode] = useState('');
  const [ddDate, setDdDate] = useState('');
  const [ddMaturity, setDdMaturity] = useState('');
  const [ddAmount, setDdAmount] = useState('');
  const [ddRate, setDdRate] = useState('6.5');
  const [ddPurpose, setDdPurpose] = useState('');

  const fetchDrawdowns = async (loanId: string) => {
    try {
      setIsLoadingDrawdowns(true);
      const res = await fetch(`/api/debts/loans/${loanId}/drawdowns`);
      if (res.ok) {
        const data = await res.json();
        setDrawdowns(data);
      }
    } catch (err) {
      console.error('Lỗi tải danh sách khế ước:', err);
    } finally {
      setIsLoadingDrawdowns(false);
    }
  };

  const handleOpenDrawdownModal = (loan: LoanItem) => {
    setSelectedLoanForDrawdown(loan);
    setIsDrawdownModalOpen(true);
    setIsAddingDrawdown(false);
    setDdCode(`KUNN-${new Date().getFullYear()}/${loan.code.replace('VAY-', '')}-${String(Math.floor(Math.random() * 90) + 10)}`);
    setDdDate(new Date().toLocaleDateString('vi-VN'));
    setDdMaturity(loan.maturityDate || '31/12/2026');
    setDdAmount('');
    setDdRate(String(loan.interestRateVal || 6.5));
    setDdPurpose('');
    fetchDrawdowns(loan.id);
  };

  const handleSaveDrawdown = async () => {
    if (!selectedLoanForDrawdown) return;
    const amtNum = Number(ddAmount.replace(/\D/g, '')) || 0;
    if (amtNum <= 0) {
      if (onShowToast) onShowToast('warning', 'Thiếu thông tin', 'Vui lòng nhập số tiền giải ngân');
      return;
    }
    try {
      const payload = {
        drawdownCode: ddCode || `KUNN-${Date.now().toString().slice(-4)}`,
        drawdownDate: ddDate || new Date().toLocaleDateString('vi-VN'),
        maturityDate: ddMaturity || '31/12/2026',
        amount: amtNum,
        paidPrincipal: 0,
        remainingPrincipal: amtNum,
        interestRate: Number(ddRate) || 6.5,
        purpose: ddPurpose,
        status: 'active',
      };
      const res = await fetch(`/api/debts/loans/${selectedLoanForDrawdown.id}/drawdowns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        if (onShowToast) onShowToast('success', 'Thành công', 'Đã thêm khế ước giải ngân mới');
        setIsAddingDrawdown(false);
        fetchDrawdowns(selectedLoanForDrawdown.id);
        fetchLoans();
        notifyFinanceUpdated();
      }
    } catch (e) {
      console.error('Lỗi lưu khế ước:', e);
    }
  };

  const handleDeleteDrawdown = async (drawdownId: string) => {
    if (!selectedLoanForDrawdown) return;
    try {
      const res = await fetch(`/api/debts/loans/drawdowns/${drawdownId}`, { method: 'DELETE' });
      if (res.ok) {
        if (onShowToast) onShowToast('success', 'Đã xóa', 'Đã xóa khế ước nhận nợ');
        fetchDrawdowns(selectedLoanForDrawdown.id);
        fetchLoans();
        notifyFinanceUpdated();
      }
    } catch (e) {
      console.error('Lỗi xóa khế ước:', e);
    }
  };

  // Phân trang
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => getStoredPageSize(10));

  // Tự động làm sạch và đặt lại bộ lọc về 'all' khi chuyển tab/bước để không bị ẩn dữ liệu nhầm
  useEffect(() => {
    setStatusFilter('all');
    setCategoryFilter('all');
    setLoanFacilityFilter('all');
    setLoanTermFilter('all');
    setPayablePartnerFilter('all');
    setSearchValue('');
    setCurrentPage(1);

    // Kích hoạt nạp dữ liệu chính xác tương ứng với từng bước, ngăn ngừa tình trạng lẫn dữ liệu
    if (currentStep === 1) {
      fetchReceivables();
    } else if (currentStep === 2) {
      fetchPayables();
    } else if (currentStep === 3) {
      fetchLoans();
    } else if (currentStep === 4) {
      fetchExpenses();
    }
  }, [currentStep]);

  // Dropdown ba cham tren tung dong va co che tinh toan vi tri thong minh chong che khuat
  const [activeRowMenuId, setActiveRowMenuId] = useState<string | null>(null);
  const [showOrderExtras, setShowOrderExtras] = useState<boolean>(false);
  const [debtAdjustmentState, setDebtAdjustmentState] = useState<{
    isOpen: boolean;
    mode: DebtAdjustmentMode;
    target: DebtAdjustmentTarget | null;
    initialType?: DebtAdjustmentType;
  }>({ isOpen: false, mode: 'receivable', target: null });
  const [rowMenuPos, setRowMenuPos] = useState<{
    top?: number;
    bottom?: number;
    right: number;
    maxHeight: number;
  }>({ top: 0, right: 16, maxHeight: 360 });

  const handleToggleRowMenu = (id: string, e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    if (activeRowMenuId === id) {
      setActiveRowMenuId(null);
    } else {
      const rect = e.currentTarget.getBoundingClientRect();
      const viewportH = window.innerHeight;
      const viewportW = window.innerWidth;
      const spaceBelow = viewportH - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      // Ưu tiên mở xuống dưới nếu đủ chỗ (~360px) hoặc khoảng trống bên dưới >= bên trên
      const openUp = spaceBelow < 360 && spaceAbove > spaceBelow;
      const right = Math.max(8, viewportW - rect.right);
      const maxHeight = Math.max(160, Math.floor((openUp ? spaceAbove : spaceBelow) - 8));
      setRowMenuPos(
        openUp
          ? { bottom: Math.max(8, viewportH - rect.top + 4), right, maxHeight }
          : { top: Math.max(8, rect.bottom + 4), right, maxHeight }
      );
      setActiveRowMenuId(id);
    }
  };

  // Modal Offcanvas them/sua
  const [isOffcanvasOpen, setIsOffcanvasOpen] = useState(false);
  const [isSavingOffcanvas, setIsSavingOffcanvas] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [formPartnerType, setFormPartnerType] = useState<'supplier' | 'transporter'>('supplier');
  const [formCustomerId, setFormCustomerId] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formAddress, setFormAddress] = useState('');
  const [formProjectOrPo, setFormProjectOrPo] = useState('');
  const [formAmount, setFormAmount] = useState('');
  const [formDueDate, setFormDueDate] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formOpeningBalance, setFormOpeningBalance] = useState('');
  const [originalOpeningBalance, setOriginalOpeningBalance] = useState(0);
  const [formOpeningDate, setFormOpeningDate] = useState('');
  const [formOpeningNote, setFormOpeningNote] = useState('Dư nợ đầu kỳ kết chuyển');

  // Các trường mở rộng chuẩn quản trị nợ vay ngân hàng (Bước 3)
  const [formContractCode, setFormContractCode] = useState('');
  const [formLoanType, setFormLoanType] = useState('');
  const [formFacilityType, setFormFacilityType] = useState<string>('working_capital');
  const [formTermType, setFormTermType] = useState<string>('short_term');
  const [formDueWithin12m, setFormDueWithin12m] = useState<string>('0');
  const [formInterestRateVal, setFormInterestRateVal] = useState<string>('7.5');
  const [formInterestType, setFormInterestType] = useState<string>('floating');
  const [formInterestPaymentDay, setFormInterestPaymentDay] = useState<string>('25');
  const [formCollateralName, setFormCollateralName] = useState<string>('');
  const [formCollateralValue, setFormCollateralValue] = useState<string>('');
  const [formBankAccountNumber, setFormBankAccountNumber] = useState<string>('');

  // Các trường định khoản kế toán và nghiệp vụ chi chuyên sâu (Bước 4)
  const [formExpenseOpType, setFormExpenseOpType] = useState<string>('production_overhead');
  const [formDebitAccount, setFormDebitAccount] = useState<string>('627');
  const [formDebitAccountName, setFormDebitAccountName] = useState<string>('Chi phí sản xuất chung');
  const [formCreditAccount, setFormCreditAccount] = useState<string>('1111');
  const [formCreditAccountName, setFormCreditAccountName] = useState<string>('Tiền Việt Nam (Tiền mặt quỹ)');
  const [formExpenseCategory, setFormExpenseCategory] = useState<'production' | 'sales' | 'administrative' | 'finance'>('production');
  const [formExpenseCategoryLabel, setFormExpenseCategoryLabel] = useState<string>('Chi phí sản xuất');
  const [formExpenseDepartment, setFormExpenseDepartment] = useState<string>('Khối Sản Xuất');
  const currentLoggedInUserName = useMemo(() => getLoggedInUserName(activeUser), [activeUser]);
  const [formSpender, setFormSpender] = useState<string>(() => getLoggedInUserName(activeUser));
  const [formProposer, setFormProposer] = useState<string>('');
  const [formSelectedLoanId, setFormSelectedLoanId] = useState<string>('');

  // Modal xem chi tiết phân bổ khấu hao 12 tài sản cố định
  const [isDeprecModalOpen, setIsDeprecModalOpen] = useState(false);
  const [selectedDeprecItem, setSelectedDeprecItem] = useState<ExpenseItem | null>(null);

  // Lựa chọn in phiếu chi sau khi lập và modal xem trước in ấn
  const [isPrintPaymentVoucherChecked, setIsPrintPaymentVoucherChecked] = useState<boolean>(true);
  const [isPrintVoucherModalOpen, setIsPrintVoucherModalOpen] = useState<boolean>(false);
  const [voucherToPrint, setVoucherToPrint] = useState<ExpenseItem | null>(null);

  // Modal xem trước và in phiếu thu A4 (PrintPreview) sau khi ghi nhận thanh toán
  const [isPrintReceiptModalOpen, setIsPrintReceiptModalOpen] = useState<boolean>(false);
  const [receiptToPrint, setReceiptToPrint] = useState<ReceiptVoucherData | null>(null);

  // Modal lập và in báo cáo công nợ, nợ vay và chi phí (sử dụng PrintPreview)
  const [isReportPrintModalOpen, setIsReportPrintModalOpen] = useState<boolean>(false);

  // Danh sách gợi ý loại nghiệp vụ chi cho SuggestionInput
  const expenseSuggestions = useMemo<SuggestionItem[]>(() => {
    return EXPENSE_OPERATION_TYPES.map((op) => ({
      id: op.id,
      value: op.label,
      label: op.label,
      category: op.catLabel,
      subText: `Nợ TK ${op.debit} • Có TK ${op.credit}`,
    }));
  }, []);

  // Tên hiển thị loại nghiệp vụ chi hiện tại
  const selectedExpenseOp = EXPENSE_OPERATION_TYPES.find(
    (o) => o.id === formExpenseOpType || o.label === formExpenseOpType
  );
  const formExpenseOpName = selectedExpenseOp ? selectedExpenseOp.label : formExpenseOpType;

  // Xử lý khi người dùng chọn loại nghiệp vụ chi -> Tự động định khoản kép
  const handleExpenseOpTypeChange = (opIdOrLabel: string) => {
    const op = EXPENSE_OPERATION_TYPES.find(
      (o) =>
        o.id === opIdOrLabel ||
        o.label.toLowerCase() === opIdOrLabel.trim().toLowerCase()
    );
    if (op) {
      setFormExpenseOpType(op.id);
      setFormDebitAccount(op.debit);
      setFormDebitAccountName(op.debitName);
      setFormCreditAccount(op.credit);
      setFormCreditAccountName(op.creditName);
      setFormExpenseCategory(op.cat);
      setFormExpenseCategoryLabel(op.catLabel);
      setFormExpenseDepartment(op.dept);

      if (!formName || EXPENSE_OPERATION_TYPES.some((o) => o.label === formName || formName.startsWith(o.catLabel))) {
        setFormName(op.label.replace(/\s*\(.*\)$/, ''));
      }
    } else {
      setFormExpenseOpType(opIdOrLabel);
    }
  };

  // Xử lý khi chọn hợp đồng vay ngân hàng để trả lãi
  const handleSelectLoanForInterest = (loanId: string) => {
    setFormSelectedLoanId(loanId);
    const loan = loans.find((l) => l.id === loanId);
    if (loan) {
      const curMonth = new Date().getMonth() + 1;
      const monthStr = curMonth < 10 ? `0${curMonth}` : `${curMonth}`;
      setFormAmount(String(loan.monthlyInterestEst || 0));
      setFormName(`Chi trả lãi vay ${loan.bankName} Tháng ${monthStr}/${selectedYear}`);
      setFormCreditAccount('1121');
      setFormCreditAccountName('Tiền gửi ngân hàng Vietcombank');
      setFormExpenseCategory('finance');
      setFormExpenseCategoryLabel('Chi phí tài chính');
      setFormExpenseDepartment('Phòng Tài Chính Kế Toán');
    }
  };

  // Cập nhật giá trị form khi mở Offcanvas
  useEffect(() => {
    if (editingItem) {
      setFormCustomerId(editingItem.customerId || '');
      setFormCode(editingItem.code || '');
      setFormName(
        editingItem.customerName ||
        editingItem.supplierName ||
        editingItem.bankName ||
        editingItem.title ||
        ''
      );
      setFormAddress(
        editingItem.customerAddress ||
        editingItem.supplierAddress ||
        ''
      );
      setFormProjectOrPo(
        editingItem.projectName ||
        editingItem.poCode ||
        ''
      );
      setFormAmount(
        String(
          editingItem.contractValue ||
          editingItem.totalAmount ||
          editingItem.loanLimit ||
          editingItem.amount ||
          ''
        )
      );
      setFormDueDate(editingItem.dueDate || editingItem.maturityDate || editingItem.spendDate || '');
      setFormNotes(editingItem.notes || '');

      // Điền thông tin điều chỉnh dư nợ đầu kỳ nếu là bước 1 (Phải thu) hoặc bước 2 (Phải trả)
      if (currentStep === 1 || currentStep === 2) {
        if (currentStep === 2) {
          setFormPartnerType(
            editingItem.partnerType === 'transporter' || String(editingItem.code || '').startsWith('CNVC')
              ? 'transporter'
              : 'supplier'
          );
        }
        const now = new Date();
        const todayStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
        const entriesList = Array.isArray(editingItem.entries) ? editingItem.entries : [];
        const openingEntry = entriesList.find((e: any) => {
          const codeStr = String(e.code || '').toLowerCase();
          const titleStr = String(e.title || '').toLowerCase();
          return (
            codeStr.includes('dư nợ') ||
            codeStr.includes('đầu kỳ') ||
            codeStr === 'dk' ||
            titleStr.includes('dư nợ đầu kỳ') ||
            titleStr.includes('nợ cũ')
          );
        });
        const opAmt = Math.round(Number(openingEntry?.totalAmount ?? openingEntry?.contractValue ?? 0));
        setOriginalOpeningBalance(opAmt);
        setFormOpeningBalance(opAmt > 0 ? String(opAmt) : '0');
        setFormOpeningDate(openingEntry?.date || todayStr);
        setFormOpeningNote(openingEntry?.title || 'Dư nợ đầu kỳ kết chuyển');
      }

      // Điền các trường nợ vay nếu là bước 3
      if (currentStep === 3) {
        setFormContractCode(editingItem.contractCode || '');
        setFormLoanType(editingItem.loanType || '');
        setFormFacilityType(editingItem.facilityType || 'working_capital');
        setFormTermType(editingItem.termType || 'short_term');
        setFormDueWithin12m(String(editingItem.dueWithin12m || 0));
        setFormInterestRateVal(String(editingItem.interestRateVal || 7.5));
        setFormInterestType(editingItem.interestType || 'floating');
        setFormInterestPaymentDay(String(editingItem.interestPaymentDay || 25));
        setFormCollateralName(editingItem.collateralName || '');
        setFormCollateralValue(editingItem.collateralValue ? String(editingItem.collateralValue) : '');
        setFormBankAccountNumber(editingItem.bankAccountNumber || '');
      }

      // Điền các trường chi phí nếu là bước 4
      if (currentStep === 4) {
        setFormExpenseOpType(editingItem.operationType || 'production_overhead');
        setFormDebitAccount(editingItem.debitAccount || '627');
        setFormDebitAccountName(editingItem.debitAccountName || 'Chi phí sản xuất chung');
        setFormCreditAccount(editingItem.creditAccount || '1111');
        setFormCreditAccountName(editingItem.creditAccountName || 'Tiền Việt Nam (Tiền mặt quỹ)');
        setFormExpenseCategory(editingItem.category || 'production');
        setFormExpenseCategoryLabel(editingItem.categoryLabel || 'Chi phí sản xuất');
        setFormExpenseDepartment(editingItem.department || 'Khối Sản Xuất');
        setFormSpender(editingItem.spender || currentLoggedInUserName);
        setFormProposer(editingItem.proposer || '');
        setFormSelectedLoanId('');
      }
    } else {
      setFormCustomerId('');
      setFormCode('');
      setFormName('');
      setFormAddress('');
      const nowInit = new Date();
      const todayInit = `${String(nowInit.getDate()).padStart(2, '0')}/${String(nowInit.getMonth() + 1).padStart(2, '0')}/${nowInit.getFullYear()}`;
      setFormOpeningBalance('');
      setOriginalOpeningBalance(0);
      setFormOpeningDate(todayInit);
      setFormOpeningNote('Dư nợ đầu kỳ kết chuyển');
      setFormProjectOrPo('');
      setFormAmount('');
      setFormDueDate(new Date().toLocaleDateString('vi-VN'));
      setFormNotes('');

      // Mặc định nợ vay mới
      setFormContractCode('');
      setFormLoanType('');
      setFormFacilityType('working_capital');
      setFormTermType('short_term');
      setFormDueWithin12m('0');
      setFormInterestRateVal('7.5');
      setFormInterestType('floating');
      setFormInterestPaymentDay('25');
      setFormCollateralName('');
      setFormCollateralValue('');
      setFormBankAccountNumber('');

      // Mặc định chi phí mới
      setFormExpenseOpType('production_overhead');
      setFormDebitAccount('627');
      setFormDebitAccountName('Chi phí sản xuất chung');
      setFormCreditAccount('1111');
      setFormCreditAccountName('Tiền Việt Nam (Tiền mặt quỹ)');
      setFormExpenseCategory('production');
      setFormExpenseCategoryLabel('Chi phí sản xuất');
      setFormExpenseDepartment('Khối Sản Xuất');
      setFormSpender(currentLoggedInUserName);
      setFormProposer('');
      setFormSelectedLoanId('');
    }
  }, [editingItem, isOffcanvasOpen, currentStep, selectedYear, currentLoggedInUserName]);

  // Modal Ghi nhận thanh toán bước 1 và bước 2
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [isSupplierAdvancePayment, setIsSupplierAdvancePayment] = useState(false);
  const [selectedReceivableForPayment, setSelectedReceivableForPayment] = useState<ReceivableItem | null>(null);
  const [selectedPayableForPayment, setSelectedPayableForPayment] = useState<PayableItem | null>(null);
  const [paymentAmountInput, setPaymentAmountInput] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Chuyển khoản');
  const [paymentDate, setPaymentDate] = useState(() => {
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const date = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
    return `${time} ${date}`;
  });
  const [paymentNote, setPaymentNote] = useState('');

  // Offcanvas Ghi nhận thanh toán thu nợ khách hàng rộng 480px (chuẩn nghiệp vụ kế toán)
  const [paymentOffcanvasOpen, setPaymentOffcanvasOpen] = useState(false);
  const [isAdvancePayment, setIsAdvancePayment] = useState(false);
  const [selectedStageForPayment, setSelectedStageForPayment] = useState<DebtEntryItem | null>(null);
  const [receiptCodeInput, setReceiptCodeInput] = useState(() => {
    const now = new Date();
    const dStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    return `PT-${dStr}-${Math.floor(100 + Math.random() * 900)}`;
  });
  const [printReceiptChecked, setPrintReceiptChecked] = useState(true);
  const [linkedOrderInput, setLinkedOrderInput] = useState('Dư nợ đầu kỳ');

  // Nghiệp vụ kế toán định khoản kép & chứng từ thanh toán
  const [paymentDebitAccount, setPaymentDebitAccount] = useState('1121');
  const [paymentCreditAccount, setPaymentCreditAccount] = useState('131');
  const [paymentBankAccountId, setPaymentBankAccountId] = useState('');
  const [paymentBankAccount, setPaymentBankAccount] = useState('');
  const [paymentBankRef, setPaymentBankRef] = useState('');
  const [paymentPayerName, setPaymentPayerName] = useState('');
  const [paymentPayerAddress, setPaymentPayerAddress] = useState('');
  const [paymentAccountantName, setPaymentAccountantName] = useState(() => getLoggedInUserName(activeUser) || 'Kế toán thanh toán');
  const [paymentOriginalDocsCount, setPaymentOriginalDocsCount] = useState('01 Giấy báo Có ngân hàng');

  // ── CÁC TRƯỜNG NGHIỆP VỤ HẠCH TOÁN KẾ TOÁN CHO OFFCANVAS LẬP PHIẾU CHI NHÀ CUNG CẤP (BƯỚC 2) ──
  const [selectedPayableEntryId, setSelectedPayableEntryId] = useState<string>('');
  const [payableVoucherCode, setPayableVoucherCode] = useState<string>(() => {
    const now = new Date();
    const dStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    return `PC-${dStr}-${Math.floor(100 + Math.random() * 900)}`;
  });
  const [payablePaymentDate, setPayablePaymentDate] = useState<string>(() => {
    const now = new Date();
    return `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
  });
  const [payablePaymentTime, setPayablePaymentTime] = useState<string>(() => {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  });
  const [payableDebitAccount, setPayableDebitAccount] = useState<string>('331');
  const [payableCreditAccount, setPayableCreditAccount] = useState<string>('1121');
  const [payableSourceBankId, setPayableSourceBankId] = useState<string>('');
  const [payableSourceBank, setPayableSourceBank] = useState<string>('');
  const [payableDestBank, setPayableDestBank] = useState<string>('Vietcombank');
  const [payableDestAccount, setPayableDestAccount] = useState<string>('1029384756');
  const [payableDestBeneficiary, setPayableDestBeneficiary] = useState<string>('');
  const [payableReceiverName, setPayableReceiverName] = useState<string>('');
  const [payableReceiverAddress, setPayableReceiverAddress] = useState<string>('');
  const [payableOriginalDocsCount, setPayableOriginalDocsCount] = useState<string>('01 Giấy báo Nợ ngân hàng và 01 Hóa đơn PO');
  const [isPrintPayableVoucherChecked, setIsPrintPayableVoucherChecked] = useState<boolean>(true);

  const [customerPaymentHistories, setCustomerPaymentHistories] = useState<Record<string, PaymentHistoryRecord[]>>({
    'REC-001': [
      { id: 'hist-xm-1', code: 'PT-20261012-001', dateTime: '12/10/2026 11:28', method: 'Chuyển khoản', amount: 100000000, debitAccount: '1121', creditAccount: '131', bankAccount: 'Vietcombank - 0011004123456', bankRef: 'FT261012001' },
    ],
    'REC-002': [
      { id: 'hist-vin-1', code: 'PT-20261010-002', dateTime: '10/10/2026 14:20', method: 'Chuyển khoản', amount: 350000000, debitAccount: '1121', creditAccount: '131', bankAccount: 'BIDV - 12010000898866', bankRef: 'FT261010002' },
    ],
  });

  // Modal Đối chiếu công nợ bước 1 và bước 2
  const [reconcileModalOpen, setReconcileModalOpen] = useState(false);
  const [selectedReceivableForReconcile, setSelectedReceivableForReconcile] = useState<ReceivableItem | null>(null);
  const [selectedPayableForReconcile, setSelectedPayableForReconcile] = useState<PayableItem | null>(null);

  const reconcileDebt = useMemo(() => {
    if (selectedReceivableForReconcile) {
      return {
        ...selectedReceivableForReconcile,
        partnerName: selectedReceivableForReconcile.customerName,
        address: selectedReceivableForReconcile.customerAddress,
        type: 'RECEIVABLE' as const,
        amount: selectedReceivableForReconcile.contractValue,
        paymentHistory: customerPaymentHistories[selectedReceivableForReconcile.id] || [],
        representativeName: (selectedReceivableForReconcile as any).representativeName,
        representativeRole: (selectedReceivableForReconcile as any).representativeRole,
      };
    }
    if (selectedPayableForReconcile) {
      return {
        ...selectedPayableForReconcile,
        partnerName: selectedPayableForReconcile.supplierName,
        address: selectedPayableForReconcile.supplierAddress,
        type: 'PAYABLE' as const,
        amount: selectedPayableForReconcile.totalAmount,
        representativeName: (selectedPayableForReconcile as any).representativeName,
        representativeRole: (selectedPayableForReconcile as any).representativeRole,
      };
    }
    return null;
  }, [selectedReceivableForReconcile, selectedPayableForReconcile, customerPaymentHistories]);

  // Offcanvas chi tiết khoản nợ danh mục con rộng 400px kèm 2 slide (Thông tin khoản nợ & Danh sách hàng hoá)
  const [subEntryDetailOpen, setSubEntryDetailOpen] = useState(false);
  const [selectedSubEntry, setSelectedSubEntry] = useState<{
    entry: any;
    parent: any;
    type: 'receivable' | 'payable';
  } | null>(null);
  const [subEntryActiveTab, setSubEntryActiveTab] = useState<'info' | 'items'>('info');
  const [subEntryItems, setSubEntryItems] = useState<any[]>([]);
  const [loadingSubEntryItems, setLoadingSubEntryItems] = useState<boolean>(false);

  useEffect(() => {
    if (!selectedSubEntry) {
      setSubEntryActiveTab('info');
      setSubEntryItems([]);
      return;
    }
    const entry = selectedSubEntry.entry;
    if (entry?.items && Array.isArray(entry.items) && entry.items.length > 0) {
      setSubEntryItems(entry.items);
    } else if (entry?.code) {
      setLoadingSubEntryItems(true);
      fetch(`/api/debts/order-items/${encodeURIComponent(entry.code)}`)
        .then((res) => res.json())
        .then((data) => {
          if (data.success && Array.isArray(data.items) && data.items.length > 0) {
            setSubEntryItems(data.items);
          } else {
            setSubEntryItems([]);
          }
        })
        .catch(() => setSubEntryItems([]))
        .finally(() => setLoadingSubEntryItems(false));
    } else {
      setSubEntryItems([]);
    }
  }, [selectedSubEntry]);

  const isAnyModalOpen = Boolean(
    reconcileModalOpen ||
    isDrawdownModalOpen ||
    selectedReceivableForPayment ||
    selectedPayableForPayment ||
    subEntryDetailOpen
  );

  // Kích hoạt đồng bộ thời gian thực (tự động tạm dừng polling ngầm khi bất kỳ modal/offcanvas nào đang mở)
  useFinanceRealtimeSync(handleSyncAll, !isAnyModalOpen);

  // Mặc định chỉ mở rộng nội dung con của tháng hiện hành (ví dụ: tháng 11)
  // Đảm bảo chỉ có duy nhất một tháng được hiện nội dung con tại một thời điểm
  const [activeExpandedMonth, setActiveExpandedMonth] = useState<number | null>(new Date().getMonth() + 1);

  const toggleExpandMonth = (monthNum: number) => {
    setActiveExpandedMonth((prev) => (prev === monthNum ? null : monthNum));
  };

  // Quản lý trạng thái mở rộng 3 nhóm con trong mỗi tháng: Chi phí mua hàng, Thanh toán công nợ, Chi phí vận hành (Mặc định ẩn chi tiết bên trong)
  const [expandedExpenseSubGroups, setExpandedExpenseSubGroups] = useState<Record<string, boolean>>({});

  const toggleExpenseSubGroup = (monthNum: number, groupId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const key = `${monthNum}-${groupId}`;
    setExpandedExpenseSubGroups((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  // Confirm Dialog xoa
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<any>(null);

  // Tai mot thoi diem chi hien cac danh muc con cua 1 khach hang (Buoc 1)
  const [expandedCustomerId, setExpandedCustomerId] = useState<string | null>('AR-001');

  const toggleExpandCustomer = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setExpandedCustomerId((prev) => (prev === id ? null : id));
  };

  // Tai mot thoi diem chi hien cac danh muc con cua 1 nha cung cap (Buoc 2)
  const [expandedSupplierId, setExpandedSupplierId] = useState<string | null>('AP-001');

  const toggleExpandSupplier = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setExpandedSupplierId((prev) => (prev === id ? null : id));
  };

  // Reset trang và tìm kiếm khi chuyển bước
  useEffect(() => {
    setSearchValue('');
    setStatusFilter('all');
    setCategoryFilter('all');
    setCurrentPage(1);
    setActiveRowMenuId(null);
  }, [currentStep]);

  // Đóng menu ba chấm của dòng khi click ra ngoài
  useEffect(() => {
    const handleWindowClick = () => {
      setActiveRowMenuId(null);
    };
    window.addEventListener('click', handleWindowClick);
    return () => window.removeEventListener('click', handleWindowClick);
  }, []);

  // ----------------------------------------------------
  // DỮ LIỆU ĐÃ LỌC CHO TỪNG BƯỚC
  // ----------------------------------------------------

  // Bước 1: Công nợ phải thu (lọc theo trạng thái hợp đồng hoặc các đợt phát sinh con)
  const filteredReceivables = useMemo(() => {
    return receivables.filter((item) => {
      // Hard filter: Chỉ chứa Khách hàng / Đại lý, tuyệt đối không lẫn NCC / Vận chuyển
      if (
        (item.id && String(item.id).startsWith('PAY-')) ||
        (item.code && (String(item.code).startsWith('CNTR-') || String(item.code).startsWith('CNVC-') || String(item.code).startsWith('CNPT-NCC-'))) ||
        ((item as any).supplierName && !item.customerName)
      ) {
        return false;
      }

      if (statusFilter !== 'all') {
        const itemMatches = item.status === statusFilter;
        const entryMatches = (item.entries || []).some((entry) => {
          if (statusFilter === 'completed') {
            const eRem = entry.remainingAmount !== undefined ? entry.remainingAmount : (entry.contractValue - (entry.paidAmount || 0));
            return eRem <= 0 || entry.status === 'completed';
          }
          if (statusFilter === 'ontime') {
            return entry.status === 'ontime';
          }
          if (statusFilter === 'due') {
            return entry.status === 'due' || entry.status === 'due_soon';
          }
          if (statusFilter === 'overdue') {
            return entry.status === 'overdue';
          }
          return entry.status === statusFilter;
        });

        if (statusFilter === 'completed') {
          if (!itemMatches && !entryMatches && item.remainingAmount > 0) return false;
        } else if (!itemMatches && !entryMatches) {
          return false;
        }
      }
      if (searchValue.trim()) {
        const query = searchValue.toLowerCase().trim();
        const matchCode = (item.code || '').toLowerCase().includes(query);
        const matchCust = (item.customerName || '').toLowerCase().includes(query);
        const matchProj = (item.projectName || '').toLowerCase().includes(query);
        if (!matchCode && !matchCust && !matchProj) return false;
      }
      return true;
    });
  }, [receivables, statusFilter, searchValue]);

  // Bước 2: Công nợ phải trả (lọc theo trạng thái đơn PO hoặc các đợt trả con, Nhà cung cấp, Đơn vị vận chuyển)
  const filteredPayables = useMemo(() => {
    return payables.filter((item) => {
      // Hard filter: Chỉ chứa Nhà cung cấp & ĐV Vận chuyển, tuyệt đối không lẫn Khách hàng
      if (
        (item.id && String(item.id).startsWith('REC-')) ||
        (item.code && String(item.code).startsWith('CNPT-') && !String(item.code).startsWith('CNPT-NCC')) ||
        ((item as any).customerName && !item.supplierName)
      ) {
        return false;
      }

      // 1. Lọc theo trạng thái thanh toán
      if (statusFilter !== 'all') {
        const itemMatches = item.status === statusFilter;
        const entryMatches = (item.entries || []).some((entry) => {
          if (statusFilter === 'completed') {
            const eRem = entry.remainingAmount !== undefined ? entry.remainingAmount : (entry.totalAmount - (entry.paidAmount || 0));
            return eRem <= 0 || entry.status === 'completed';
          }
          if (statusFilter === 'pending') {
            return entry.status === 'pending';
          }
          if (statusFilter === 'due_soon') {
            return entry.status === 'due_soon';
          }
          if (statusFilter === 'overdue') {
            return entry.status === 'overdue';
          }
          return entry.status === statusFilter;
        });

        if (statusFilter === 'completed') {
          if (!itemMatches && !entryMatches && item.remainingAmount > 0) return false;
        } else if (!itemMatches && !entryMatches) {
          return false;
        }
      }

      const isTransporter = item.partnerType === 'transporter' || item.code?.startsWith('CNVC') || item.poCode?.startsWith('VC');

      // 2. Lọc theo đối tác (Tất cả / Nhà cung cấp / Đơn vị vận chuyển)
      if (payablePartnerFilter !== 'all') {
        const isTransporter = item.partnerType === 'transporter' || item.code?.startsWith('CNVC') || item.poCode?.startsWith('VC');
        if (payablePartnerFilter === 'supplier' && isTransporter) return false;
        if (payablePartnerFilter === 'transporter' && !isTransporter) return false;
      }

      // 3. Lọc theo từ khóa tìm kiếm
      if (searchValue.trim()) {
        const query = searchValue.toLowerCase().trim();
        const matchCode = (item.code || '').toLowerCase().includes(query);
        const matchSupp = (item.supplierName || '').toLowerCase().includes(query);
        const matchPo = (item.poCode || '').toLowerCase().includes(query);
        const matchAddr = (item.supplierAddress || '').toLowerCase().includes(query);
        if (!matchCode && !matchSupp && !matchPo && !matchAddr) return false;
      }
      return true;
    });
  }, [payables, statusFilter, payablePartnerFilter, searchValue]);

  // Bước 3: Nợ vay ngân hàng
  const filteredLoans = useMemo(() => {
    return loans.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (loanFacilityFilter !== 'all' && item.facilityType !== loanFacilityFilter) return false;
      if (loanTermFilter !== 'all' && item.termType !== loanTermFilter) return false;
      if (searchValue.trim()) {
        const query = searchValue.toLowerCase().trim();
        const matchCode = (item.code || '').toLowerCase().includes(query);
        const matchBank = (item.bankName || '').toLowerCase().includes(query);
        const matchContract = (item.contractCode || '').toLowerCase().includes(query);
        const matchFacility = (item.facilityLabel || '').toLowerCase().includes(query);
        const matchCollateral = (item.collateralName || '').toLowerCase().includes(query);
        const matchLoanType = (item.loanType || '').toLowerCase().includes(query);
        if (!matchCode && !matchBank && !matchContract && !matchFacility && !matchCollateral && !matchLoanType) return false;
      }
      return true;
    });
  }, [loans, statusFilter, loanFacilityFilter, loanTermFilter, searchValue]);

  // Bước 4: Quản lý chi phí (kết hợp các phiếu chi thực tế và các khoản trích khấu hao TSCĐ tự động)
  const filteredExpenses = useMemo(() => {
    const directExpenses = expenses.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (categoryFilter !== 'all') {
        if (categoryFilter === 'purchase' || categoryFilter === 'debt_payment' || categoryFilter === 'operating') {
          if (classifyExpenseItem(item) !== categoryFilter) return false;
        } else if (item.category !== categoryFilter) {
          return false;
        }
      }
      if (selectedYear) {
        const parts = item.spendDate.split('/');
        if (parts.length >= 3 && parts[2] !== selectedYear) return false;
      }
      if (searchValue.trim()) {
        const query = searchValue.toLowerCase().trim();
        const matchCode = (item.code || '').toLowerCase().includes(query);
        const matchTitle = (item.title || '').toLowerCase().includes(query);
        const matchDept = (item.department || '').toLowerCase().includes(query);
        if (!matchCode && !matchTitle && !matchDept) return false;
      }
      return true;
    });

    // Sinh các khoản trích khấu hao TSCĐ tự động định kỳ tính chung vào 1 mục duy nhất mỗi tháng
    const autoDeprecItems: ExpenseItem[] = [];
    if (selectedYear && (statusFilter === 'all' || statusFilter === 'approved') && fixedAssetDepreciationMonthly.total > 0) {
      const curYearNum = new Date().getFullYear();
      const curMonthNum = new Date().getMonth() + 1;
      const maxMonths = parseInt(selectedYear, 10) === curYearNum ? curMonthNum : 12;
      for (let m = 1; m <= maxMonths; m++) {
        const monthStr = m < 10 ? `0${m}` : `${m}`;
        const query = searchValue.toLowerCase().trim();

        // Kiểm tra bộ lọc khoản mục chi
        const matchesCategory =
          categoryFilter === 'all' ||
          categoryFilter === 'operating' ||
          categoryFilter === 'depreciation' ||
          categoryFilter === 'production' ||
          categoryFilter === 'sales' ||
          categoryFilter === 'administrative';

        if (!matchesCategory) continue;

        const title = 'Chi phí khấu hao tài sản cố định (TSCĐ)';
        const code = `KH-${selectedYear}-${monthStr}`;
        const catLabel = 'Khấu hao TSCĐ (TK 627, 641, 642)';
        const matchesQuery =
          !query ||
          title.toLowerCase().includes(query) ||
          code.toLowerCase().includes(query) ||
          `tháng ${monthStr}`.includes(query) ||
          catLabel.toLowerCase().includes(query) ||
          'khấu hao'.includes(query) ||
          'tscđ'.includes(query);

        if (matchesQuery) {
          autoDeprecItems.push({
            id: `AUTO-DEP-${selectedYear}-${monthStr}`,
            code,
            title,
            category: 'production',
            categoryLabel: catLabel,
            amount: fixedAssetDepreciationMonthly.total,
            department: 'Toàn công ty',
            spendDate: `30/${monthStr}/${selectedYear}`,
            spender: 'Hệ thống tự động',
            status: 'approved',
            statusLabel: 'Tự động trích khấu hao',
            notes: 'Trích khấu hao toàn bộ máy móc nhà xưởng (TK 627), phương tiện vận tải (TK 641) và thiết bị văn phòng (TK 642) theo TT 99/2025/TT-BTC & TT 45/2013/TT-BTC',
            isAutoDepreciation: true,
            debitAccount: '627 / 641 / 642',
            debitAccountName: 'Chi phí SXC, Bán hàng và QLDN',
            creditAccount: '2141',
            creditAccountName: 'Hao mòn TSCĐ',
            depreciationBreakdown: {
              prod: fixedAssetDepreciationMonthly.prod,
              sales: fixedAssetDepreciationMonthly.sales,
              admin: fixedAssetDepreciationMonthly.admin,
            },
          });
        }
      }
    }

    return [...directExpenses, ...autoDeprecItems];
  }, [expenses, statusFilter, categoryFilter, selectedYear, searchValue, fixedAssetDepreciationMonthly]);

  // ----------------------------------------------------
  // CẤU HÌNH TABLE TOOLBAR THEO BƯỚC
  // ----------------------------------------------------
  const toolbarFilters = useMemo((): TableToolbarFilter[] => {
    if (currentStep === 1) {
      return [
        {
          id: 'ar-status-filter',
          value: statusFilter,
          onChange: (val: string) => {
            setStatusFilter(val);
            setCurrentPage(1);
          },
          options: [
            { value: 'all', label: 'Tất cả trạng thái nợ' },
            { value: 'ontime', label: 'Trong hạn thanh toán' },
            { value: 'due', label: 'Sắp đến hạn' },
            { value: 'overdue', label: 'Quá hạn thanh toán' },
            { value: 'completed', label: 'Đã thu đủ tiền' },
          ],
          minWidth: '180px',
        },
      ];
    }
    if (currentStep === 2) {
      return [
        {
          id: 'ap-status-filter',
          value: statusFilter,
          onChange: (val: string) => {
            setStatusFilter(val);
            setCurrentPage(1);
          },
          options: [
            { value: 'all', label: 'Tất cả trạng thái trả' },
            { value: 'pending', label: 'Chờ thanh toán' },
            { value: 'due_soon', label: 'Sắp đến hạn' },
            { value: 'overdue', label: 'Quá hạn trả' },
            { value: 'completed', label: 'Đã hoàn tất thanh toán' },
          ],
          minWidth: '165px',
        },
        {
          id: 'ap-partner-filter',
          value: payablePartnerFilter,
          onChange: (val: string) => {
            setPayablePartnerFilter(val as 'all' | 'supplier' | 'transporter');
            setCurrentPage(1);
          },
          options: [
            { value: 'all', label: 'Tất cả' },
            { value: 'supplier', label: 'Nhà cung cấp' },
            { value: 'transporter', label: 'Đơn vị vận chuyển' },
          ],
          minWidth: '175px',
        },
      ];
    }
    if (currentStep === 3) {
      return [
        {
          id: 'loan-facility-filter',
          value: loanFacilityFilter,
          onChange: (v: string) => {
            setLoanFacilityFilter(v);
            setCurrentPage(1);
          },
          options: [
            { value: 'all', label: 'Tất cả hình thức tín dụng' },
            { value: 'working_capital', label: 'Vay vốn lưu động hạn mức' },
            { value: 'term_loan', label: 'Vay trung dài hạn đầu tư TSCĐ' },
            { value: 'guarantee', label: 'Hạn mức bảo lãnh hợp đồng' },
            { value: 'letter_of_credit', label: 'Thư tín dụng (L/C)' },
            { value: 'overdraft', label: 'Hạn mức thấu chi tài khoản' },
          ],
          minWidth: '205px',
        },
        {
          id: 'loan-term-filter',
          value: loanTermFilter,
          onChange: (v: string) => {
            setLoanTermFilter(v);
            setCurrentPage(1);
          },
          options: [
            { value: 'all', label: 'Tất cả kỳ hạn' },
            { value: 'short_term', label: 'Ngắn hạn' },
            { value: 'long_term', label: 'Dài hạn' },
          ],
          minWidth: '180px',
        },
        {
          id: 'loan-status-filter',
          value: statusFilter,
          onChange: (v: string) => {
            setStatusFilter(v);
            setCurrentPage(1);
          },
          options: [
            { value: 'all', label: 'Tất cả trạng thái nợ' },
            { value: 'active', label: 'Dư nợ trong hạn' },
            { value: 'due_soon', label: 'Đáo hạn kỳ tới' },
            { value: 'closed', label: 'Đã tất toán' },
          ],
          minWidth: '160px',
        },
      ];
    }
    // Bước 4: Quản lý chi phí
    return [
      {
        id: 'expense-year-filter',
        value: selectedYear,
        onChange: (val: string) => {
          setSelectedYear(val);
          setCurrentPage(1);
        },
        options: [
          { value: '2026', label: 'Năm 2026' },
          { value: '2025', label: 'Năm 2025' },
          { value: '2024', label: 'Năm 2024' },
          { value: '2023', label: 'Năm 2023' },
          { value: '2022', label: 'Năm 2022' },
        ],
        minWidth: '130px',
      },
      {
        id: 'expense-cat-filter',
        value: categoryFilter,
        onChange: (val: string) => {
          setCategoryFilter(val);
          setCurrentPage(1);
        },
        options: [
          { value: 'all', label: 'Tất cả khoản mục chi' },
          { value: 'purchase', label: '1. Chi phí mua hàng' },
          { value: 'debt_payment', label: '2. Thanh toán công nợ' },
          { value: 'operating', label: '3. Chi phí vận hành' },
          { value: 'depreciation', label: 'Khấu hao TSCĐ (TK 627, 641, 642)' },
          { value: 'production', label: 'Chi phí sản xuất' },
          { value: 'sales', label: 'Chi phí bán hàng' },
          { value: 'administrative', label: 'Chi phí quản lý' },
          { value: 'finance', label: 'Chi phí tài chính' },
        ],
        minWidth: '180px',
      },
      {
        id: 'expense-status-filter',
        value: statusFilter,
        onChange: (val: string) => {
          setStatusFilter(val);
          setCurrentPage(1);
        },
        options: [
          { value: 'all', label: 'Tất cả trạng thái duyệt' },
          { value: 'approved', label: 'Đã chi tiền' },
          { value: 'pending', label: 'Chờ duyệt chi' },
          { value: 'rejected', label: 'Từ chối' },
        ],
        minWidth: '180px',
      },
    ];
  }, [currentStep, statusFilter, categoryFilter, selectedYear, loanFacilityFilter, loanTermFilter, payablePartnerFilter]);

  // Tên nút Thêm mới theo từng bước
  const createButtonText = useMemo(() => {
    switch (currentStep) {
      case 1:
        return 'Tạo công nợ phải thu';
      case 2:
        return 'Tạo khoản phải trả';
      case 3:
        return 'Tạo hợp đồng vay';
      case 4:
        return 'Lập phiếu chi';
      default:
        return 'Thêm mới';
    }
  }, [currentStep]);

  // Placeholder tìm kiếm
  const searchPlaceholder = useMemo(() => {
    switch (currentStep) {
      case 1:
        return 'Tìm theo khách hàng, mã hợp đồng, dự án...';
      case 2:
        return 'Tìm theo nhà cung cấp, đơn vị vận chuyển, mã PO/vận đơn...';
      case 3:
        return 'Tìm theo ngân hàng, mã hợp đồng tín dụng...';
      case 4:
        return 'Tìm theo nội dung chi, mã phiếu, phòng ban...';
      default:
        return 'Tìm kiếm nhanh...';
    }
  }, [currentStep]);

  // Xuat file Excel truc tiep
  const handleExportExcel = () => {
    const stepNames = ['Cong_no_phai_thu', 'Cong_no_phai_tra', 'No_vay_ngan_hang', 'Quan_ly_chi_phi'];
    const fileName = `${stepNames[currentStep - 1]}_${new Date().toISOString().slice(0, 10)}.csv`;
    let csvContent = 'data:text/csv;charset=utf-8,\uFEFF';

    if (currentStep === 1) {
      csvContent += 'STT,Khách hàng,Số tiền gốc,Đã thanh toán,Hạn thanh toán,Còn lại\n';
      filteredReceivables.forEach((item, idx) => {
        csvContent += `${idx + 1},"${item.customerName}",${item.contractValue},${item.paidAmount},"${item.dueDate}",${item.remainingAmount}\n`;
      });
    } else if (currentStep === 2) {
      csvContent += 'STT,Mã phiếu,Nhà cung cấp,Đơn hàng PO,Tổng tiền,Đã trả,Còn phải trả,Hạn thanh toán,Trạng thái\n';
      filteredPayables.forEach((item, idx) => {
        csvContent += `${idx + 1},"${item.code}","${item.supplierName}","${item.poCode}",${item.totalAmount},${item.paidAmount},${item.remainingAmount},"${item.dueDate}","${item.statusLabel}"\n`;
      });
    } else if (currentStep === 3) {
      csvContent += 'STT,Mã hợp đồng,Ngân hàng,Hình thức tín dụng,Kỳ hạn BCTC,Hạn mức vay,Đã trả gốc,Dư nợ còn lại,Đến hạn 12T,Lãi suất,Lãi dự kiến tháng,Tài sản đảm bảo,TK trích nợ,Ngày đáo hạn,Trạng thái\n';
      filteredLoans.forEach((item, idx) => {
        csvContent += `${idx + 1},"${item.contractCode}","${item.bankName}","${item.facilityLabel || ''}","${item.termType === 'long_term' ? 'Dài hạn (Mã 338)' : 'Ngắn hạn (Mã 320)'}",${item.loanLimit},${item.paidPrincipal},${item.remainingPrincipal},${item.dueWithin12m || 0},"${item.interestRate}",${item.monthlyInterestEst || 0},"${item.collateralName || ''}","${item.bankAccountNumber || ''}","${item.maturityDate}","${item.statusLabel}"\n`;
      });
    } else {
      csvContent += 'STT,Mã phiếu chi,Nội dung chi,Khoản mục,Số tiền,Phòng ban,Ngày chi,Người chi,Trạng thái\n';
      filteredExpenses.forEach((item, idx) => {
        csvContent += `${idx + 1},"${item.code}","${item.title}","${item.categoryLabel}",${item.amount},"${item.department}","${item.spendDate}","${item.spender}","${item.statusLabel}"\n`;
      });
    }

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', fileName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    if (onShowToast) {
      onShowToast('success', 'Xuất bảng excel', 'Đã tải xuống tệp dữ liệu thành công');
    }
  };

  // Dropdown menu ba chấm trên TableToolbar theo chuẩn hệ thống:
  // Gồm: Xuất ra bảng excel, Lập báo cáo, Thiết lập cảnh báo, Làm mới dữ liệu
  // Áp dụng đồng bộ cho Công nợ phải thu, Công nợ phải trả và Nợ vay
  const toolbarMenuItems = useMemo<TableToolbarMenuItem[]>(() => {
    return [
      {
        id: 'export-excel',
        label: 'Xuất ra bảng excel',
        icon: <FileEarmarkExcel size={15} style={{ color: '#10b981', flexShrink: 0 }} />,
        onClick: handleExportExcel,
      },
      {
        id: 'create-report',
        label: 'Lập báo cáo',
        icon: <Printer size={15} style={{ color: '#0284c7', flexShrink: 0 }} />,
        onClick: () => {
          setIsReportPrintModalOpen(true);
        },
      },
      {
        id: 'debt-alert-config',
        label: 'Thiết lập cảnh báo',
        icon: <BellFill size={15} style={{ color: '#f59e0b', flexShrink: 0 }} />,
        onClick: () => setIsDebtAgingConfigOpen(true),
      },
      {
        id: 'divider',
        label: '',
        divider: true,
        onClick: () => { },
      },
      {
        id: 'refresh-data',
        label: 'Làm mới dữ liệu',
        icon: <ArrowRepeat size={15} style={{ color: '#8b5cf6', flexShrink: 0 }} />,
        onClick: () => {
          if (currentStep === 1) fetchReceivables();
          else if (currentStep === 2) fetchPayables();
          else if (currentStep === 3) fetchLoans();
          else fetchExpenses();
          notifyFinanceUpdated();
          if (onShowToast) {
            onShowToast('success', 'Làm mới dữ liệu', 'Đã đồng bộ dữ liệu mới nhất từ hệ thống');
          }
        },
      },
    ];
  }, [currentStep, handleExportExcel, onShowToast]);

  // Badge trang thai
  const renderStatusBadge = (status: string, label: string) => {
    switch (status) {
      case 'ontime':
      case 'approved':
      case 'completed':
      case 'closed':
        return <Badge variant="success" style={{ whiteSpace: 'nowrap' }}>{label}</Badge>;
      case 'due':
      case 'due_soon':
      case 'pending':
        return <Badge variant="warning" style={{ whiteSpace: 'nowrap' }}>{label}</Badge>;
      case 'overdue':
      case 'rejected':
        return <Badge variant="danger" style={{ whiteSpace: 'nowrap' }}>{label}</Badge>;
      case 'active':
        return <Badge variant="info" style={{ whiteSpace: 'nowrap' }}>{label}</Badge>;
      default:
        return <Badge variant="neutral" style={{ whiteSpace: 'nowrap' }}>{label}</Badge>;
    }
  };

  // ── CÁC HÀM XỬ LÝ CHỨC NĂNG DROPLIST BƯỚC 1: CÔNG NỢ PHẢI THU ──

  // 1. Mở Offcanvas Ghi nhận thanh toán thu nợ (trích nợ theo tổng công nợ khách hàng)
  const handleOpenPaymentModal = (item: ReceivableItem, _stage?: DebtEntryItem) => {
    setIsAdvancePayment(false);
    setSelectedReceivableForPayment(item);
    setSelectedStageForPayment(null);

    const defaultAmt = Math.max(0, Math.round(Number(item.remainingAmount) || 0));
    setPaymentAmountInput(String(defaultAmt));
    setPaymentMethod('Chuyển khoản');
    setPaymentDebitAccount('1121');
    setPaymentCreditAccount('131');
    const defaultBank = bankCashAssets[0];
    setPaymentBankAccountId(defaultBank ? defaultBank.id : '');
    setPaymentBankAccount(defaultBank ? formatCashAssetLabel(defaultBank) : '');
    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const dateStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
    const fullDateCode = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const dateCode = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    setPaymentDate(`${timeStr} ${dateStr}`);
    setReceiptCodeInput(`PT-${fullDateCode}-${Math.floor(100 + Math.random() * 900)}`);
    setPaymentBankRef(`FT${dateCode}-${Math.floor(1000 + Math.random() * 9000)}`);
    setPaymentPayerName(item.customerName || '');
    setPaymentPayerAddress(item.customerAddress || 'Hà Nội');
    setPaymentAccountantName(getLoggedInUserName(activeUser) || 'Kế toán thanh toán');
    setPaymentOriginalDocsCount('01 Giấy báo Có ngân hàng');
    setPaymentNote(`Thu nợ khách hàng - ${item.customerName}`);
    setPrintReceiptChecked(true);
    setLinkedOrderInput(item.projectName || `Tổng công nợ - ${item.customerName}`);
    setPaymentOffcanvasOpen(true);
  };

  // 1b. Mở Offcanvas Thu tiền ứng trước của khách hàng (chưa có đơn hàng hoặc đặt cọc)
  const handleOpenAdvancePaymentModal = (item: ReceivableItem) => {
    setIsAdvancePayment(true);
    setSelectedReceivableForPayment(item);
    setSelectedStageForPayment(null);
    setPaymentAmountInput('');
    setPaymentMethod('Chuyển khoản');
    setPaymentDebitAccount('1121');
    setPaymentCreditAccount('131');
    const defaultBank = bankCashAssets[0];
    setPaymentBankAccountId(defaultBank ? defaultBank.id : '');
    setPaymentBankAccount(defaultBank ? formatCashAssetLabel(defaultBank) : '');
    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const dateStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
    const fullDateCode = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const dateCode = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    setPaymentDate(`${timeStr} ${dateStr}`);
    setReceiptCodeInput(`PT-${fullDateCode}-${Math.floor(100 + Math.random() * 900)}`);
    setPaymentBankRef(`FT${dateCode}-${Math.floor(1000 + Math.random() * 9000)}`);
    setPaymentPayerName(item.customerName || '');
    setPaymentPayerAddress(item.customerAddress || 'Hà Nội');
    setPaymentAccountantName(getLoggedInUserName(activeUser) || 'Kế toán thanh toán');
    setPaymentOriginalDocsCount('01 Giấy báo Có ngân hàng');
    setPaymentNote(`Thu tiền ứng trước / đặt cọc tiền hàng - ${item.customerName}`);
    setPrintReceiptChecked(true);
    setLinkedOrderInput('Khách hàng ứng trước tiền hàng (Dư Có TK 131 - Chưa có đơn hàng)');
    setPaymentOffcanvasOpen(true);
  };

  // Xác nhận ghi nhận thanh toán (nhóm vào đợt thanh toán tương ứng và mở PrintPreview nếu chọn in)
  const handleConfirmPayment = async () => {
    if (!selectedReceivableForPayment) return;
    const paidNum = Number(paymentAmountInput.replace(/\D/g, '')) || 0;
    if (paidNum <= 0) {
      if (onShowToast) onShowToast('warning', 'Số tiền không hợp lệ', 'Vui lòng nhập số tiền thanh toán lớn hơn 0');
      return;
    }

    const currentItem = selectedReceivableForPayment;
    const targetStage = selectedStageForPayment;
    const isBankTransfer = paymentMethod.toLowerCase().includes('khoản') || paymentMethod.toLowerCase().includes('ngân hàng');
    const nowFallback = new Date();
    const fallbackYmd = `${nowFallback.getFullYear()}${String(nowFallback.getMonth() + 1).padStart(2, '0')}${String(nowFallback.getDate()).padStart(2, '0')}`;
    const newHistItem: PaymentHistoryRecord = {
      id: `hist-${Date.now()}`,
      code: receiptCodeInput || `PT-${fallbackYmd}-${Math.floor(100 + Math.random() * 900)}`,
      dateTime: paymentDate,
      method: paymentMethod,
      amount: paidNum,
      debitAccount: paymentDebitAccount,
      creditAccount: paymentCreditAccount,
      bankAccount: isBankTransfer ? paymentBankAccount : undefined,
      bankRef: isBankTransfer ? paymentBankRef : undefined,
      payerName: paymentPayerName || currentItem.customerName,
      payerAddress: paymentPayerAddress || currentItem.customerAddress,
      accountant: paymentAccountantName,
      originalDocsCount: paymentOriginalDocsCount,
      note: paymentNote,
    };
    setCustomerPaymentHistories((prev) => ({
      ...prev,
      [currentItem.id]: [
        newHistItem,
        ...(prev[currentItem.id] || []),
      ],
    }));

    const newPaymentRecord = {
      id: `PAY-${Date.now()}`,
      code: newHistItem.code,
      receiptCode: newHistItem.code,
      title: paymentNote || `Thu tiền khách hàng theo phiếu ${newHistItem.code}`,
      date: paymentDate.includes(' ') ? paymentDate.split(' ')[1] : paymentDate,
      time: paymentDate.includes(' ') ? paymentDate.split(' ')[0] : '08:30',
      amount: paidNum,
      method: paymentMethod,
      note: paymentNote,
      debitAccount: paymentDebitAccount,
      creditAccount: paymentCreditAccount,
      bankAccount: isBankTransfer ? paymentBankAccount : '',
      bankRef: isBankTransfer ? paymentBankRef : '',
      payerName: paymentPayerName || currentItem.customerName,
      accountant: paymentAccountantName,
    };

    // Chuẩn bị dữ liệu phiếu thu A4 cho PrintPreview
    const receiptPayload: ReceiptVoucherData = {
      code: newHistItem.code,
      date: paymentDate,
      customerName: currentItem.customerName,
      payerName: paymentPayerName || currentItem.customerName,
      customerAddress: paymentPayerAddress || currentItem.customerAddress || '',
      amount: paidNum,
      reason: paymentNote || `Thu nợ khách hàng - ${currentItem.customerName}`,
      contractCode: currentItem.code,
      stageTitle: targetStage?.title,
      paymentMethod: paymentMethod,
      debitAccount: paymentDebitAccount,
      creditAccount: paymentCreditAccount,
      notes: [
        isBankTransfer && paymentBankAccount ? `TK Thụ hưởng: ${paymentBankAccount}` : '',
        isBankTransfer && paymentBankRef ? `Mã UNC/GD: ${paymentBankRef}` : '',
        paymentOriginalDocsCount ? `Kèm theo: ${paymentOriginalDocsCount}` : '',
        paymentNote,
      ].filter(Boolean).join(' | '),
      creator: getLoggedInUserName(activeUser) || 'Kế toán thanh toán',
      accountant: paymentAccountantName || 'Kế toán trưởng',
      cashier: isBankTransfer ? '' : 'Thủ quỹ',
      director: 'Lê Công Vụ',
    };

    const isNonCashReceivable =
      /đối trừ|bù trừ|điều chỉnh/i.test(paymentMethod) ||
      (!String(paymentDebitAccount).startsWith('111') && !String(paymentDebitAccount).startsWith('112'));

    try {
      const res = await fetch(`/api/debts/receivables/${currentItem.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: paidNum,
          receiptCode: newHistItem.code,
          paymentDate,
          paymentMethod,
          paymentNote,
          isAdvance: !isNonCashReceivable && isAdvancePayment,
          isNonCash: isNonCashReceivable,
          txType: isNonCashReceivable ? 'adjustment' : (isAdvancePayment ? 'advance' : 'payment'),
          stageId: targetStage?.id,
          stageCode: targetStage?.code,
          debitAccount: paymentDebitAccount,
          creditAccount: paymentCreditAccount,
          bankAccountId: !isNonCashReceivable && isBankTransfer ? paymentBankAccountId : '',
          bankAccount: !isNonCashReceivable && isBankTransfer ? paymentBankAccount : '',
          bankRef: isNonCashReceivable ? '' : paymentBankRef,
          payerName: paymentPayerName,
          payerAddress: paymentPayerAddress,
          accountant: paymentAccountantName,
          originalDocsCount: paymentOriginalDocsCount,
        }),
      });

      if (res.ok) {
        const updated = await res.json();
        setReceivables((prev) => prev.map((rec) => (rec.id === updated.id ? { ...rec, ...updated } : rec)));
      } else {
        setReceivables((prev) =>
          prev.map((rec) => {
            if (rec.id !== currentItem.id) return rec;
            let updatedEntries = rec.entries || [];
            let newPaidTotal = rec.paidAmount || 0;

            if (targetStage) {
              updatedEntries = updatedEntries.map((ent) => {
                if (ent.id === targetStage.id || ent.code === targetStage.code) {
                  const newPaidAmt = (ent.paidAmount || 0) + paidNum;
                  const newRem = Math.max(0, ent.contractValue - newPaidAmt);
                  return {
                    ...ent,
                    paidAmount: newPaidAmt,
                    remainingAmount: newRem,
                    status: (newRem <= 0 ? 'completed' : 'ontime') as any,
                    statusLabel: newRem <= 0 ? 'Đã thu đủ' : 'Thu một phần',
                    payments: [...(ent.payments || []), newPaymentRecord],
                  };
                }
                return ent;
              });
              newPaidTotal = updatedEntries.reduce((sum, s) => sum + (s.paidAmount || 0), 0);
            } else {
              // Ứng trước hoặc thu ngoài đơn: tăng tổng đã thanh toán của đối tác
              newPaidTotal = (rec.paidAmount || 0) + paidNum;
            }
            const newRemainTotal = Math.max(0, rec.contractValue - newPaidTotal);
            return {
              ...rec,
              paidAmount: newPaidTotal,
              remainingAmount: newRemainTotal,
              status: (newRemainTotal <= 0 ? 'completed' : rec.status) as any,
              statusLabel: newRemainTotal <= 0 ? 'Đã thu đủ' : rec.statusLabel,
              entries: updatedEntries,
            };
          })
        );
      }
    } catch (err) {
      console.error('Error recording payment:', err);
    }

    setPaymentOffcanvasOpen(false);
    const custName = currentItem.customerName;
    const isAdvance = isAdvancePayment;
    setSelectedReceivableForPayment(null);
    setSelectedStageForPayment(null);
    setIsAdvancePayment(false);

    // Khi công tắc In phiếu thu được chọn, gọi modal PrintPreview để hỗ trợ in sau khi lưu
    if (printReceiptChecked) {
      setReceiptToPrint(receiptPayload);
      setIsPrintReceiptModalOpen(true);
    }

    if (onShowToast) {
      onShowToast(
        'success',
        isAdvance ? 'Thu tiền ứng trước thành công' : 'Ghi nhận thanh toán thành công',
        printReceiptChecked
          ? `Đã tạo phiếu thu ${newHistItem.code} số tiền ${formatNumberGroup(paidNum)} VND và mở xem trước in ấn`
          : `Đã cập nhật ${isAdvance ? 'thu tiền ứng trước' : 'thu'} số tiền ${formatNumberGroup(paidNum)} VND từ khách hàng ${custName}`
      );
    }
  };

  // 2. Mở modal Đối chiếu công nợ
  const handleOpenReconciliation = (item: ReceivableItem) => {
    setSelectedReceivableForReconcile(item);
    setReconcileModalOpen(true);
  };

  // 3. Đề nghị thanh toán (Đã khóa chức năng)
  const handleSendPaymentRequest = (_item: ReceivableItem) => {
    if (onShowToast) {
      onShowToast(
        'warning',
        'Chức năng đã khóa',
        'Chức năng Đề nghị thanh toán hiện đang tạm khóa theo quy chế quản trị tài chính.'
      );
    }
  };

  // ── CÁC HÀM XỬ LÝ CHỨC NĂNG DROPLIST BƯỚC 2: CÔNG NỢ PHẢI TRẢ ──
  // 1. Mở Offcanvas Tạo yêu cầu chi tiền thanh toán nhà cung cấp (trích trừ nợ theo tổng nợ)
  const handleOpenPayablePaymentModal = (item: PayableItem, _initialEntryId?: string) => {
    const itemRemaining = Number(item.remainingAmount !== undefined ? item.remainingAmount : (item.totalAmount - (item.paidAmount || 0))) || 0;
    if (itemRemaining <= 0) {
      if (onShowToast) onShowToast('info', 'Đã thanh toán đủ', 'Khoản nợ phải trả này đã được tất toán, không còn số dư cần thanh toán.');
      return;
    }
    setIsSupplierAdvancePayment(false);
    setSelectedPayableForPayment(item);

    setSelectedPayableEntryId('');
    setPaymentAmountInput(String(Math.max(0, Math.round(itemRemaining))));
    setPaymentMethod('Chuyển khoản');

    const now = new Date();
    const dateStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setPayablePaymentDate(dateStr);
    setPayablePaymentTime(timeStr);
    setPayableVoucherCode(`YCCHI-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.floor(100 + Math.random() * 900)}`);

    const isTransporter = item.partnerType === 'transporter' || item.code?.startsWith('CNVC');
    setPayableDebitAccount(isTransporter ? '3312' : '331');
    setPayableCreditAccount('1121');

    // Ngân hàng nguồn chi Seajong
    const defaultSourceBank = bankCashAssets[0];
    setPayableSourceBankId(defaultSourceBank ? defaultSourceBank.id : '');
    setPayableSourceBank(defaultSourceBank ? `${defaultSourceBank.bankName} - ${defaultSourceBank.accountNumber}` : '');

    // Ngân hàng thụ hưởng của NCC / ĐV vận chuyển
    setPayableDestBank(isTransporter ? 'Vietcombank' : 'BIDV');
    setPayableDestAccount(isTransporter ? '1029384756' : '9988776655');
    setPayableDestBeneficiary(item.supplierName);
    setPayableReceiverName(item.supplierName);
    setPayableReceiverAddress(item.supplierAddress || 'Hà Nội');

    setPaymentNote(`Yêu cầu chi tiền thanh toán công nợ cho ${item.supplierName}`);
    setPayableOriginalDocsCount('01 Giấy báo Nợ ngân hàng / UNC và 01 Hóa đơn GTGT');
    setIsPrintPayableVoucherChecked(false);
    setPaymentModalOpen(true);
  };

  // 1b. Mở Offcanvas Tạo yêu cầu ứng trước cho nhà cung cấp (chưa có đơn hàng hoặc đặt cọc)
  const handleOpenPayableAdvanceModal = (item: PayableItem) => {
    setIsSupplierAdvancePayment(true);
    setSelectedPayableForPayment(item);
    setSelectedPayableEntryId('');
    setPaymentAmountInput('');
    setPaymentMethod('Chuyển khoản');

    const now = new Date();
    const dateStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setPayablePaymentDate(dateStr);
    setPayablePaymentTime(timeStr);
    setPayableVoucherCode(`YCU-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.floor(100 + Math.random() * 900)}`);

    const isTransporter = item.partnerType === 'transporter' || item.code?.startsWith('CNVC');
    setPayableDebitAccount(isTransporter ? '3312' : '331');
    setPayableCreditAccount('1121');

    const defaultSourceBank = bankCashAssets[0];
    setPayableSourceBankId(defaultSourceBank ? defaultSourceBank.id : '');
    setPayableSourceBank(defaultSourceBank ? `${defaultSourceBank.bankName} - ${defaultSourceBank.accountNumber}` : '');
    setPayableDestBank(isTransporter ? 'Vietcombank' : 'BIDV');
    setPayableDestAccount(isTransporter ? '1029384756' : '9988776655');
    setPayableDestBeneficiary(item.supplierName);
    setPayableReceiverName(item.supplierName);
    setPayableReceiverAddress(item.supplierAddress || 'Hà Nội');

    setPaymentNote(`Yêu cầu ứng trước tiền mua hàng cho ${item.supplierName}`);
    setPayableOriginalDocsCount('01 Giấy báo Nợ ngân hàng / UNC và giấy đề nghị tạm ứng');
    setIsPrintPayableVoucherChecked(false);
    setPaymentModalOpen(true);
  };

  const handleConfirmPayablePayment = async () => {
    if (!selectedPayableForPayment) return;
    const paidNum = Number(paymentAmountInput.replace(/\D/g, '')) || 0;
    if (paidNum <= 0) {
      if (onShowToast) onShowToast('warning', 'Số tiền không hợp lệ', 'Vui lòng nhập số tiền lớn hơn 0');
      return;
    }

    const isNonCashPayable =
      /đối trừ|bù trừ|điều chỉnh/i.test(paymentMethod) ||
      (!String(payableCreditAccount).startsWith('111') && !String(payableCreditAccount).startsWith('112'));

    // Nếu là Đối trừ / Bù trừ / Điều chỉnh công nợ phi tiền mặt: ghi nhận thẳng vào công nợ & Sổ cái (không qua Lệnh chi, không kiểm tra quỹ tiền)
    if (isNonCashPayable) {
      const currentItem = selectedPayableForPayment;
      try {
        const res = await fetch(`/api/debts/payables/${currentItem.id}/payments`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: paidNum,
            paymentCode: payableVoucherCode,
            date: payablePaymentDate,
            method: paymentMethod,
            note: paymentNote || `Đối trừ / Điều chỉnh công nợ NCC ${currentItem.supplierName}`,
            debitAccount: payableDebitAccount || '331',
            creditAccount: payableCreditAccount || '711',
            isNonCash: true,
            txType: 'adjustment',
            entryId: selectedPayableEntryId || undefined,
            receiverName: currentItem.supplierName,
            receiverAddress: currentItem.supplierAddress || '',
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          onShowToast?.('error', 'Không thể ghi nhận đối trừ công nợ', data?.error || `HTTP ${res.status}`);
          return;
        }
        if (data?.updated) {
          setPayables((prev) => prev.map((p) => (p.id === data.updated.id ? { ...p, ...data.updated } : p)));
        }
        setPaymentModalOpen(false);
        setSelectedPayableForPayment(null);
        setIsSupplierAdvancePayment(false);
        onShowToast?.(
          'success',
          'Đã ghi nhận đối trừ / điều chỉnh công nợ',
          data?.message || `Nợ TK ${payableDebitAccount || '331'} / Có TK ${payableCreditAccount || '711'}: ${formatMoneyInput(paidNum)} đ (không ảnh hưởng quỹ tiền).`
        );
      } catch (err) {
        console.error('Error submitting non-cash payable adjustment:', err);
        onShowToast?.('error', 'Lỗi kết nối', 'Không thể lưu bút toán đối trừ công nợ.');
      }
      return;
    }

    // Kiểm tra số dư khả dụng trong Quỹ tiền mặt / Tài khoản ngân hàng trước khi trình chi
    const isCashPay = paymentMethod === 'Tiền mặt' || payableCreditAccount === '1111';
    if (dbCashAssets.length > 0) {
      if (isCashPay) {
        const cashAssets = dbCashAssets.filter((a) => a.type === 'cash');
        const totalCash = cashAssets.reduce((s, a) => s + (Number(a.balance) || 0), 0);
        if (cashAssets.length > 0 && paidNum > totalCash) {
          onShowToast?.(
            'warning',
            'Số dư Quỹ tiền mặt không đủ',
            `Quỹ tiền mặt hiện có ${formatMoneyInput(totalCash)} đ, không đủ để chi ${formatMoneyInput(paidNum)} đ.`
          );
          return;
        }
      } else if (bankCashAssets.length > 0) {
        const selectedBank =
          bankCashAssets.find((a) => a.id === payableSourceBankId) ||
          bankCashAssets.find((a) => `${a.bankName} - ${a.accountNumber}` === payableSourceBank) ||
          bankCashAssets[0];
        const bankBal = Number(selectedBank?.balance) || 0;
        if (selectedBank && paidNum > bankBal) {
          onShowToast?.(
            'warning',
            'Số dư tài khoản không đủ',
            `Tài khoản ${selectedBank.bankName} (${selectedBank.accountNumber}) hiện chỉ có ${formatMoneyInput(bankBal)} đ, không đủ để chi ${formatMoneyInput(paidNum)} đ.`
          );
          return;
        }
      }
    }

    const currentItem = selectedPayableForPayment;
    const isAdv = isSupplierAdvancePayment;
    const reqCode = payableVoucherCode;
    const suppName = currentItem.supplierName;
    const isTransporter = currentItem.partnerType === 'transporter' || currentItem.code?.startsWith('CNVC');
    const deptName = isTransporter ? 'Phòng Kho vận và logistics' : 'Phòng Mua hàng và cung ứng';
    const reqTitle = isAdv
      ? `Yêu cầu ứng trước tiền mua hàng cho ${suppName}`
      : `Yêu cầu chi tiền thanh toán nợ cho ${suppName}`;

    try {
      // 1. Tạo yêu cầu chi tiền (chưa phát sinh công nợ, gửi trình Giám đốc phê duyệt)
      const poRes = await fetch('/api/finance/payment-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: `PO-${Date.now()}`,
          orderCode: reqCode,
          refType: isAdv ? 'advance_supplier' : 'payable_payment',
          refId: currentItem.id,
          refCode: selectedPayableEntryId ? (currentItem.entries?.find((e) => e.id === selectedPayableEntryId)?.code || currentItem.code) : currentItem.code,
          title: reqTitle,
          beneficiaryName: suppName,
          beneficiaryCode: currentItem.code,
          department: deptName,
          amount: paidNum,
          amountInWords: convertNumberToVietnameseWords(paidNum),
          paymentMethod: paymentMethod === 'Tiền mặt' ? 'cash' : 'bank_transfer',
          bankName: payableDestBank,
          bankAccount: payableDestAccount,
          purpose: paymentNote,
          dueDate: payablePaymentDate,
          status: 'submitted_director',
          statusLabel: 'Chờ Giám đốc duyệt',
          approvalNote: `Yêu cầu trình Ban Giám đốc phê duyệt ${isAdv ? 'tạm ứng' : 'thanh toán'} cho đối tác ${suppName}`,
        }),
      });
      if (!poRes.ok) {
        const errData = await poRes.json().catch(() => ({}));
        onShowToast?.(
          'error',
          'Không thể gửi yêu cầu chi tiền',
          errData?.error || errData?.message || `Máy chủ trả về lỗi HTTP ${poRes.status}.`
        );
        return;
      }

      // 2. Đồng bộ sang approval_documents để Giám đốc duyệt trực tiếp
      const docSummary = `Đối tác: ${suppName} • Số tiền: ${formatMoneyInput(paidNum)} đ • Hình thức: ${paymentMethod} • Mục đích: ${paymentNote}`;
      const docContent = `Kính gửi Ban Giám đốc,\n\nBộ phận Kế toán kính trình Ban Giám đốc xem xét phê duyệt ${isAdv ? 'ứng trước tiền mua hàng' : 'chi tiền thanh toán nợ'} cho đối tác:\n- Đối tác thụ hưởng: ${suppName} (${currentItem.supplierAddress || 'Hà Nội'})\n- Số tiền đề xuất: ${formatMoneyInput(paidNum)} đ (${convertNumberToVietnameseWords(paidNum)})\n- Lý do chi: ${paymentNote}\n- Phương thức: ${paymentMethod} (Nguồn trích: ${payableSourceBank} ➔ Thụ hưởng: ${payableDestBank} - STK: ${payableDestAccount})\n- Hồ sơ đính kèm: ${payableOriginalDocsCount}\n\nKính đề nghị Ban Giám đốc xem xét phê duyệt để chuyển thành Lệnh chi tiền giải ngân.`;

      const approvalRes = await fetch('/api/approval-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityType: isAdv ? 'advance_supplier' : 'payable_payment',
          entityCode: reqCode,
          entityTitle: reqTitle,
          department: 'Phòng Tài chính – Kế toán',
          requestedByName: currentLoggedInUserName || 'Kế toán thanh toán',
          amount: paidNum,
          priority: 'high',
          reason: paymentNote,
          metadata: {
            supplierId: currentItem.id,
            supplierName: suppName,
            entryId: selectedPayableEntryId,
            reqCode: reqCode,
            requestDate: payablePaymentDate,
            amount: paidNum,
            paymentMethod,
            destBank: payableDestBank,
            destAccount: payableDestAccount,
            summary: docSummary,
            content: docContent,
          },
        }),
      });
      if (!approvalRes.ok) {
        console.warn('Cảnh báo: Không đồng bộ được sang approval-requests:', approvalRes.status);
      }
    } catch (err) {
      console.error('Error submitting payment request:', err);
      onShowToast?.(
        'error',
        'Lỗi kết nối',
        'Không thể gửi yêu cầu chi tiền lên máy chủ. Vui lòng thử lại.'
      );
      return;
    }

    // Đóng form, thông báo đã gửi trình Giám đốc phê duyệt (CHƯA PHÁT SINH CÔNG NỢ)
    setPaymentModalOpen(false);
    setSelectedPayableForPayment(null);
    setIsSupplierAdvancePayment(false);

    if (onShowToast) {
      onShowToast(
        'success',
        'Đã gửi yêu cầu trình Giám đốc phê duyệt',
        `Đã tạo ${isAdv ? 'yêu cầu ứng trước' : 'yêu cầu chi tiền'} ${formatMoneyInput(paidNum)} đ cho đối tác ${suppName}. Hồ sơ đang chờ Ban Giám đốc phê duyệt để chuyển thành Lệnh chi tiền.`
      );
    }

    // Bắn sự kiện thời gian thực cho hệ thống phê duyệt, thông báo & lệnh chi
    window.dispatchEvent(new CustomEvent('decodoor_approval_documents_updated'));
    window.dispatchEvent(new CustomEvent('decodoor_payment_orders_updated'));
    window.dispatchEvent(new CustomEvent('seajong_approval_documents_updated'));
    window.dispatchEvent(new CustomEvent('decodoor_notifications_updated'));
    window.dispatchEvent(new CustomEvent('seajong_notifications_updated'));
    window.dispatchEvent(new CustomEvent('decodoor_notification_created'));
  };

  const handleOpenPayableReconciliation = (item: PayableItem) => {
    setSelectedPayableForReconcile(item);
    setReconcileModalOpen(true);

    // Tự động làm tươi dữ liệu công nợ nhà cung cấp với các items mới nhất từ CSDL
    fetch('/api/debts/payables')
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) {
          const fresh = data.find((p: any) => p.id === item.id || p.code === item.code);
          if (fresh) {
            setSelectedPayableForReconcile(fresh);
            setPayables((prev) => prev.map((p) => (p.id === fresh.id ? fresh : p)));
          }
        }
      })
      .catch(() => { });
  };

  const handleSendPayablePaymentRequest = (_item: PayableItem) => {
    if (onShowToast) {
      onShowToast(
        'warning',
        'Chức năng đã khóa',
        'Chức năng Đề nghị thanh toán hiện đang tạm khóa theo quy chế quản trị tài chính.'
      );
    }
  };

  // 5. Xoá khoản nợ
  const handleConfirmDelete = async () => {
    if (!itemToDelete) return;
    const targetId = itemToDelete.id;
    if (currentStep === 1) {
      try {
        await fetch(`/api/debts/receivables/${targetId}`, { method: 'DELETE' });
      } catch (err) {
        console.error('Lỗi khi xoá công nợ phải thu:', err);
      }
      setReceivables((prev) => prev.filter((i) => i.id !== targetId));
    } else if (currentStep === 2) {
      try {
        await fetch(`/api/debts/payables/${targetId}`, { method: 'DELETE' });
      } catch (err) {
        console.error('Lỗi khi xoá công nợ phải trả:', err);
      }
      setPayables((prev) => prev.filter((i) => i.id !== targetId));
    } else if (currentStep === 3) {
      try {
        await fetch(`/api/debts/loans/${targetId}`, { method: 'DELETE' });
      } catch (err) {
        console.error('Lỗi khi xoá hợp đồng nợ vay:', err);
      }
      setLoans((prev) => prev.filter((i) => i.id !== targetId));
    } else {
      try {
        await fetch(`/api/debts/expenses/${targetId}`, { method: 'DELETE' });
      } catch (err) {
        console.error('Lỗi khi xoá chi phí:', err);
      }
      setExpenses((prev) => prev.filter((i) => i.id !== targetId));
    }
    setConfirmDeleteOpen(false);
    setItemToDelete(null);
    notifyFinanceUpdated('debt_cost', 'delete');
    if (onShowToast) {
      onShowToast('success', 'Xoá thành công', 'Đã xoá bản ghi thành công khỏi hệ thống');
    }
  };

  // Lưu thông tin từ Offcanvas tạo mới/chỉnh sửa
  const handleSaveOffcanvas = async () => {
    if (isSavingOffcanvas) return;
    setIsSavingOffcanvas(true);
    const amountNum = Number(formAmount.replace(/\D/g, '')) || 0;
    try {
      if (currentStep === 1) {
        const openingBalNum = Math.max(0, Number(String(formOpeningBalance || '').replace(/\D/g, '')) || 0);
        const openingDiff = editingItem ? openingBalNum - originalOpeningBalance : 0;
        const nextContractVal = editingItem
          ? Math.max(0, (Number(editingItem.contractValue) || 0) + openingDiff)
          : openingBalNum || amountNum;
        const payload = {
          code: formCode || `CNPT-${Math.floor(100 + Math.random() * 900)}`,
          customerId: formCustomerId || editingItem?.customerId || null,
          customerName: formName || 'Khách hàng mới',
          customerAddress: formAddress || '',
          projectName: formProjectOrPo || editingItem?.projectName || 'Công nợ phải thu khách hàng',
          contractValue: nextContractVal,
          paidAmount: editingItem ? editingItem.paidAmount : 0,
          remainingAmount: editingItem ? Math.max(0, nextContractVal - (editingItem.paidAmount || 0)) : nextContractVal,
          dueDate: formDueDate || '',
          status: editingItem?.status || 'ontime',
          statusLabel: editingItem?.statusLabel || 'Trong hạn thanh toán',
          managerName: editingItem?.managerName || 'Phòng Tài chính - Kế toán',
          notes: formNotes,
          adjustOpeningBalance: true,
          openingBalance: openingBalNum,
          openingDate: formOpeningDate,
          openingNote: formOpeningNote || 'Dư nợ đầu kỳ kết chuyển',
        };

        const res = await fetch('/api/debts/receivables', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(editingItem ? { ...editingItem, ...payload } : payload),
        });
        if (res.ok) {
          await fetchReceivables();
        }
      } else if (currentStep === 2) {
        const isTransporter = formPartnerType === 'transporter';
        const openingBalNum = Math.max(0, Number(String(formOpeningBalance || '').replace(/\D/g, '')) || 0);
        const openingDiff = editingItem ? openingBalNum - originalOpeningBalance : 0;
        const nextTotalVal = editingItem
          ? Math.max(0, (Number(editingItem.totalAmount) || 0) + openingDiff)
          : openingBalNum || amountNum;
        const payload: any = {
          code: formCode || (isTransporter ? `CNVC-${Math.floor(100 + Math.random() * 900)}` : `CNTR-${Math.floor(100 + Math.random() * 900)}`),
          partnerType: formPartnerType,
          supplierName: formName || (isTransporter ? 'Đơn vị vận chuyển mới' : 'Nhà cung cấp mới'),
          supplierAddress: formAddress || 'Việt Nam',
          poCode: formProjectOrPo || editingItem?.poCode || (isTransporter ? `VC-${Math.floor(100 + Math.random() * 900)}` : `PO-${Math.floor(100 + Math.random() * 900)}`),
          totalAmount: nextTotalVal,
          paidAmount: editingItem ? editingItem.paidAmount : 0,
          remainingAmount: editingItem ? Math.max(0, nextTotalVal - (editingItem.paidAmount || 0)) : nextTotalVal,
          dueDate: formDueDate || '',
          status: editingItem?.status || 'pending',
          statusLabel: editingItem?.statusLabel || 'Chờ thanh toán',
          accountant: editingItem?.accountant || 'Kế toán thanh toán',
          notes: formNotes,
          adjustOpeningBalance: true,
          openingBalance: openingBalNum,
          openingDate: formOpeningDate,
          openingNote: formOpeningNote || 'Dư nợ đầu kỳ kết chuyển',
        };

        const res = await fetch('/api/debts/payables', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(editingItem ? { ...editingItem, ...payload } : payload),
        });
        if (res.ok) {
          await fetchPayables();
        } else if (editingItem) {
          setPayables((prev) => prev.map((p) => (p.id === editingItem.id ? { ...p, ...payload } : p)));
        } else {
          setPayables((prev) => [{ id: `PAY-${Date.now()}`, ...payload, entries: [] }, ...prev]);
        }
      } else if (currentStep === 3) {
        const rateValNum = Number(formInterestRateVal) || 7.5;
        const due12mNum = Number(formDueWithin12m) || (formTermType === 'short_term' ? amountNum : 0);
        const monthlyInt = Math.round((Math.max(0, amountNum - (editingItem?.paidPrincipal || 0)) * rateValNum) / 100 / 12);

        const facilityLabels: Record<string, string> = {
          working_capital: 'Vay vốn lưu động hạn mức',
          term_loan: 'Vay trung dài hạn đầu tư TSCĐ',
          guarantee: 'Hạn mức bảo lãnh hợp đồng',
          letter_of_credit: 'Thư tín dụng (L/C)',
          overdraft: 'Hạn mức thấu chi tài khoản',
        };

        const loanPayload: LoanItem = editingItem
          ? {
            ...editingItem,
            code: formCode || editingItem.code,
            bankName: formName || 'Ngân hàng TMCP',
            contractCode: formContractCode || editingItem.contractCode,
            facilityType: (formFacilityType as any) || 'working_capital',
            facilityLabel: facilityLabels[formFacilityType] || 'Vay vốn lưu động hạn mức',
            termType: (formTermType as any) || 'short_term',
            loanLimit: amountNum,
            remainingPrincipal: Math.max(0, amountNum - (editingItem.paidPrincipal || 0)),
            dueWithin12m: due12mNum,
            interestRate: `${rateValNum}% / năm`,
            interestRateVal: rateValNum,
            interestType: (formInterestType as any) || 'floating',
            interestPaymentDay: Number(formInterestPaymentDay) || 25,
            monthlyInterestEst: monthlyInt,
            maturityDate: formDueDate || editingItem.maturityDate,
            collateralName: formCollateralName,
            collateralValue: Number(formCollateralValue) || 0,
            bankAccountNumber: formBankAccountNumber,
            loanType: formLoanType || editingItem.loanType || 'Vay vốn kinh doanh',
            notes: formNotes,
          }
          : {
            id: `LN-${Date.now()}`,
            code: formCode || `VAY-${Date.now().toString().slice(-4)}`,
            bankName: formName || 'Ngân hàng TMCP',
            contractCode: formContractCode || `HDTD-2026-${Date.now().toString().slice(-4)}`,
            facilityType: (formFacilityType as any) || 'working_capital',
            facilityLabel: facilityLabels[formFacilityType] || 'Vay vốn lưu động hạn mức',
            termType: (formTermType as any) || 'short_term',
            loanLimit: amountNum,
            paidPrincipal: 0,
            remainingPrincipal: amountNum,
            dueWithin12m: due12mNum,
            interestRate: `${rateValNum}% / năm`,
            interestRateVal: rateValNum,
            interestType: (formInterestType as any) || 'floating',
            interestPaymentDay: Number(formInterestPaymentDay) || 25,
            monthlyInterestEst: monthlyInt,
            startDate: new Date().toLocaleDateString('vi-VN'),
            maturityDate: formDueDate || '31/12/2026',
            collateralName: formCollateralName,
            collateralValue: Number(formCollateralValue) || 0,
            bankAccountNumber: formBankAccountNumber,
            status: 'active',
            statusLabel: 'Dư nợ trong hạn',
            loanType: formLoanType || 'Vay vốn bổ sung kinh doanh',
            notes: formNotes,
          };

        try {
          const res = await fetch('/api/debts/loans', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(loanPayload),
          });
          if (res.ok) {
            fetchLoans();
            notifyFinanceUpdated();
            if (onShowToast) onShowToast('success', 'Thành công', editingItem ? 'Đã cập nhật hợp đồng vay' : 'Đã tạo hợp đồng tín dụng mới');
          }
        } catch (e) {
          console.error('Lỗi lưu nợ vay:', e);
        }
      } else {
        const expPayload: ExpenseItem = editingItem
          ? {
            ...editingItem,
            code: formCode || editingItem.code,
            title: formName,
            category: formExpenseCategory,
            categoryLabel: formExpenseCategoryLabel,
            amount: amountNum,
            department: formExpenseDepartment,
            spendDate: formDueDate,
            spender: formSpender,
            proposer: formProposer || formExpenseDepartment,
            notes: formNotes,
            debitAccount: formDebitAccount,
            debitAccountName: formDebitAccountName,
            creditAccount: formCreditAccount,
            creditAccountName: formCreditAccountName,
            operationType: formExpenseOpType,
          }
          : {
            id: `EXP-${Date.now()}`,
            code: formCode || `PC-${Date.now().toString().slice(-4)}`,
            title: formName,
            category: formExpenseCategory,
            categoryLabel: formExpenseCategoryLabel,
            amount: amountNum,
            department: formExpenseDepartment,
            spendDate: formDueDate || new Date().toLocaleDateString('vi-VN'),
            spender: formSpender || 'Kế toán trưởng',
            proposer: formProposer || formExpenseDepartment,
            status: 'approved',
            statusLabel: 'Đã chi tiền',
            notes: formNotes,
            debitAccount: formDebitAccount,
            debitAccountName: formDebitAccountName,
            creditAccount: formCreditAccount,
            creditAccountName: formCreditAccountName,
            operationType: formExpenseOpType,
          };

        try {
          const res = await fetch('/api/debts/expenses', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(expPayload),
          });
          if (res.ok) {
            fetchExpenses();
            notifyFinanceUpdated();
            if (onShowToast) onShowToast('success', 'Lập phiếu chi', 'Đã lưu phiếu chi và tự động định khoản vào Sổ nhật ký chung');
          }
        } catch (e) {
          console.error('Lỗi lưu chi phí:', e);
        }

        // Nếu người dùng chọn "In phiếu chi", kích hoạt mở modal xem trước in ấn
        if (isPrintPaymentVoucherChecked) {
          setVoucherToPrint(expPayload);
          setIsPrintVoucherModalOpen(true);
        }
      }
    } catch (err) {
      console.error('Error saving offcanvas data:', err);
    } finally {
      setIsSavingOffcanvas(false);
    }

    setIsOffcanvasOpen(false);
    notifyFinanceUpdated('debt_cost', editingItem ? 'update' : 'create');
    if (onShowToast) {
      onShowToast('success', 'Lưu dữ liệu', 'Đã cập nhật thông tin thành công vào hệ thống');
    }
  };

  // Du lieu phan trang theo buoc
  const currentListLength = useMemo(() => {
    if (currentStep === 1) return filteredReceivables.length;
    if (currentStep === 2) return filteredPayables.length;
    if (currentStep === 3) return filteredLoans.length;
    return filteredExpenses.length;
  }, [currentStep, filteredReceivables.length, filteredPayables.length, filteredLoans.length, filteredExpenses.length]);

  const pagedList = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    if (currentStep === 1) return filteredReceivables.slice(startIndex, startIndex + pageSize);
    if (currentStep === 2) return filteredPayables.slice(startIndex, startIndex + pageSize);
    if (currentStep === 3) return filteredLoans.slice(startIndex, startIndex + pageSize);
    return filteredExpenses.slice(startIndex, startIndex + pageSize);
  }, [currentStep, filteredReceivables, filteredPayables, filteredLoans, filteredExpenses, currentPage, pageSize]);

  // Tính tổng số liệu cho dòng Tổng cộng ở các bước (chuẩn như Bước 4):
  const totalRecContractAll = useMemo(
    () => filteredReceivables.reduce((sum, r) => sum + (Number(r.contractValue) || 0), 0),
    [filteredReceivables]
  );
  const totalRecPaidAll = useMemo(
    () => filteredReceivables.reduce((sum, r) => sum + (Number(r.paidAmount) || 0), 0),
    [filteredReceivables]
  );
  const totalRecRemainingAll = useMemo(
    () => filteredReceivables.reduce((sum, r) => sum + (Number(r.remainingAmount) || 0), 0),
    [filteredReceivables]
  );

  const totalPayContractAll = useMemo(
    () => filteredPayables.reduce((sum, p) => sum + (Number(p.totalAmount) || 0), 0),
    [filteredPayables]
  );
  const totalPayPaidAll = useMemo(
    () => filteredPayables.reduce((sum, p) => sum + (Number(p.paidAmount) || 0), 0),
    [filteredPayables]
  );
  const totalPayRemainingAll = useMemo(
    () => filteredPayables.reduce((sum, p) => sum + (Number(p.remainingAmount) || 0), 0),
    [filteredPayables]
  );

  const totalLoanLimitAll = useMemo(
    () => filteredLoans.reduce((sum, l) => sum + (Number(l.loanLimit) || 0), 0),
    [filteredLoans]
  );
  const totalLoanRemainingAll = useMemo(
    () => filteredLoans.reduce((sum, l) => sum + (Number(l.remainingPrincipal) || 0), 0),
    [filteredLoans]
  );
  const totalLoanPaidAll = useMemo(
    () => filteredLoans.reduce((sum, l) => sum + (Number(l.paidPrincipal) || 0), 0),
    [filteredLoans]
  );
  const totalLoan12mAll = useMemo(
    () => filteredLoans.reduce((sum, l) => sum + (Number(l.dueWithin12m) || 0), 0),
    [filteredLoans]
  );
  const totalLoanInterestAll = useMemo(
    () => filteredLoans.reduce((sum, l) => sum + (Number(l.monthlyInterestEst) || 0), 0),
    [filteredLoans]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%', minHeight: 0 }}>
      {/* ── 1. TABLE TOOLBAR TIÊU CHUẨN (GIẢM KHOẢNG CÁCH SÁT BẢNG) ── */}
      <TableToolbar
        searchValue={searchValue}
        onSearchChange={(val) => {
          setSearchValue(val);
          setCurrentPage(1);
        }}
        searchPlaceholder={searchPlaceholder}
        filters={toolbarFilters}
        customFilters={
          (currentStep === 1 || currentStep === 2) ? (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                height: '34px',
                padding: '0 10px',
                borderRadius: '6px',
                border: `1px solid ${showOrderExtras ? 'var(--color-primary)' : 'var(--border-subtle)'}`,
                backgroundColor: showOrderExtras ? 'rgba(14, 165, 233, 0.08)' : 'var(--bg-surface-1)',
                color: showOrderExtras ? 'var(--color-primary)' : 'var(--text-primary)',
                fontSize: '0.75rem',
                fontWeight: 600,
                cursor: 'pointer',
                userSelect: 'none',
                whiteSpace: 'nowrap',
              }}
            >
              <input
                type="checkbox"
                checked={showOrderExtras}
                onChange={(e) => setShowOrderExtras(e.target.checked)}
                style={{ cursor: 'pointer', accentColor: 'var(--color-primary)' }}
              />
              <span>Xem phụ phí</span>
            </label>
          ) : undefined
        }
        style={{ marginBottom: 0, paddingBottom: '8px' }}
        onExportExcel={handleExportExcel}
        showMenu={true}
        menuItems={toolbarMenuItems}
        rightActions={
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Button
              type="button"
              variant="primary"
              size="sm"
              leftIcon={<Plus size={16} />}
              disabled={currentStep === 2}
              title={currentStep === 2 ? 'Công nợ phải trả được đồng bộ tự động từ hệ thống' : undefined}
              onClick={() => {
                if (currentStep === 2) return;
                setEditingItem(null);
                setIsOffcanvasOpen(true);
              }}
              style={{
                height: '34px',
                fontSize: '0.75rem',
                fontWeight: 600,
                borderRadius: '6px',
                whiteSpace: 'nowrap',
              }}
              className="!px-3"
            >
              <span className="hidden sm:inline">{createButtonText}</span>
              <span className="sm:hidden">Tạo</span>
            </Button>
          </div>
        }
      />

      {/* BANNER THÔNG TIN KẾT NỐI VÀO BÁO CÁO TÀI CHÍNH */}
      {currentStep === 3 && (
        <div
          className="hidden sm:flex"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            padding: '8px 12px',
            marginBottom: '8px',
            backgroundColor: 'rgba(16, 185, 129, 0.06)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
            borderRadius: '6px',
            fontSize: '0.78125rem',
            color: '#065f46',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <DatabaseCheck size={16} style={{ color: '#10b981', flexShrink: 0 }} />
            <span style={{ fontWeight: 700 }}>Đồng bộ tự động vào Báo cáo tài chính:</span>
            <span>
              Vay ngắn hạn (Mã 320 B01): <strong>{formatNumberGroup(loans.reduce((acc, l) => acc + (l.status !== 'closed' ? (l.termType === 'short_term' || l.facilityType === 'working_capital' || l.facilityType === 'guarantee' ? (Number(l.remainingPrincipal) || 0) : (Number(l.dueWithin12m) || 0)) : 0), 0))} đ</strong>
            </span>
            <span style={{ color: '#cbd5e1' }}>•</span>
            <span>
              Vay dài hạn (Mã 338 B01): <strong>{formatNumberGroup(loans.reduce((acc, l) => acc + (l.status !== 'closed' && l.termType === 'long_term' ? Math.max(0, (Number(l.remainingPrincipal) || 0) - (Number(l.dueWithin12m) || 0)) : 0), 0))} đ</strong>
            </span>
            <span style={{ color: '#cbd5e1' }}>•</span>
            <span>
              Lãi vay (Mã 23 B02): <strong>~{formatNumberGroup(loans.reduce((acc, l) => acc + (Number(l.monthlyInterestEst) || 0), 0))} đ/tháng</strong>
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '2px 8px',
                borderRadius: '12px',
                backgroundColor: 'rgba(16, 185, 129, 0.15)',
                color: '#047857',
                fontWeight: 700,
                fontSize: '0.6875rem',
              }}
            >
              <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#10b981', display: 'inline-block' }} />
              Đã kết nối CSDL BCTC
            </span>
          </div>
        </div>
      )}

      {/* ── 2. FULL WIDTH TABLE CHÍNH THEO BƯỚC (CHUẨN STEPPAGE KHÔNG BỌC CARD) ── */}
      <div
        className="table-responsive custom-scrollbar"
        style={{
          flex: '1 1 0%',
          minHeight: 0,
          overflowY: 'auto',
          overflowX: 'auto',
          width: '100%',
        }}
      >
        <table
          key={`debt-table-step-${currentStep}`}
          className="custom-table"
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            textAlign: 'left',
            fontSize: '0.8125rem',
            margin: 0,
          }}
        >
          <thead
            style={{
              backgroundColor: '#f8fafc',
              borderBottom: '1px solid var(--border-default, #cbd5e1)',
            }}
          >
            {/* BƯỚC 1: HEADER CÔNG NỢ PHẢI THU (ĐÃ BỎ STT) */}
            {currentStep === 1 && (
              <tr style={{ color: '#475569', fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                <th style={{ padding: '7px 12px' }}>Khách hàng</th>
                <th className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right' }}>Số tiền gốc</th>
                <th className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right' }}>Đã thanh toán</th>
                <th className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'center' }}>Ngày thực hiện</th>
                <th style={{ padding: '7px 12px', textAlign: 'right' }}>Còn lại</th>
                <th style={{ padding: '7px 8px', textAlign: 'center', width: '50px' }}></th>
              </tr>
            )}

            {/* BƯỚC 2: HEADER CÔNG NỢ PHẢI TRẢ (ĐỒNG BỘ BƯỚC 1, ĐÃ BỎ STT) */}
            {currentStep === 2 && (
              <tr style={{ color: '#475569', fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                <th style={{ padding: '7px 12px' }}>Nhà cung cấp / Đơn vị vận chuyển</th>
                <th className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right' }}>Tổng tiền đơn</th>
                <th className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right' }}>Đã thanh toán</th>
                <th className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'center' }}>Ngày thực hiện</th>
                <th style={{ padding: '7px 12px', textAlign: 'right' }}>Còn lại</th>
                <th style={{ padding: '7px 8px', textAlign: 'center', width: '50px' }}></th>
              </tr>
            )}

            {/* BƯỚC 3: HEADER NỢ VAY - CÁC CỘT QUẢN TRỊ TÍN DỤNG */}
            {currentStep === 3 && (
              <tr style={{ color: '#475569', fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                <th style={{ padding: '7px 12px' }}>Ngân hàng và Hợp đồng tín dụng</th>
                <th className="hidden sm:table-cell" style={{ padding: '7px 12px', width: '160px', whiteSpace: 'nowrap' }}>Kỳ hạn và trạng thái</th>
                <th className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right', width: '200px', whiteSpace: 'nowrap' }}>Hạn mức và Dư nợ gốc</th>
                <th className="hidden sm:table-cell" style={{ padding: '7px 12px', width: '220px', whiteSpace: 'nowrap' }}>Lãi suất và lãi dự kiến</th>
                <th style={{ padding: '7px 8px', textAlign: 'center', width: '50px' }}></th>
              </tr>
            )}

            {/* BƯỚC 4: HEADER QUẢN LÝ CHI PHÍ - CÁC CỘT: KHOẢN CHI PHÍ, SỐ TIỀN CHI */}
            {currentStep === 4 && (
              <tr style={{ color: '#475569', fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                <th style={{ padding: '7px 12px' }}>Khoản chi phí</th>
                <th style={{ padding: '7px 12px', textAlign: 'right' }}>Số tiền chi</th>
                <th style={{ padding: '7px 8px', textAlign: 'center', width: '50px' }}></th>
              </tr>
            )}
          </thead>

          <tbody key={`debt-tbody-step-${currentStep}`}>
            {currentStep === 4 ? (
              <>
                {/* DÒNG TỔNG CỘNG GHIM CHẶT VÀO ĐẦU BẢNG (HIỂN THỊ TỔNG 3 NHÓM CHI PHÍ) */}
                {(() => {
                  const allPurchaseTotal = filteredExpenses
                    .filter((item) => classifyExpenseItem(item) === 'purchase')
                    .reduce((sum, item) => sum + item.amount, 0);

                  const allDebtTotal = filteredExpenses
                    .filter((item) => classifyExpenseItem(item) === 'debt_payment')
                    .reduce((sum, item) => sum + item.amount, 0);

                  const allOperatingTotal = filteredExpenses
                    .filter((item) => classifyExpenseItem(item) === 'operating')
                    .reduce((sum, item) => sum + item.amount, 0);

                  const grandTotal = filteredExpenses.reduce((sum, item) => sum + item.amount, 0);

                  return (
                    <tr
                      style={{
                        position: 'sticky',
                        top: 0,
                        zIndex: 10,
                        backgroundColor: '#f1f5f9',
                        borderBottom: '2px solid #cbd5e1',
                        boxShadow: '0 2px 4px rgba(0, 0, 0, 0.05)',
                      }}
                    >
                      <td style={{ padding: '7px 12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#0f172a', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                            Tổng cộng
                          </span>

                          {/* TỔNG 3 NHÓM CHI PHÍ */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            {/* 1. Mua hàng */}
                            <div
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '2px 8px',
                                backgroundColor: '#eff6ff',
                                border: '1px solid #bfdbfe',
                                borderRadius: '6px',
                                fontSize: '0.75rem',
                              }}
                              title="Tổng chi phí mua hàng, nguyên vật liệu, phụ kiện"
                            >
                              <span style={{ color: '#0284c7', display: 'flex', alignItems: 'center' }}>
                                <BagCheck size={12} />
                              </span>
                              <span style={{ color: '#475569', fontWeight: 600 }}>Mua hàng:</span>
                              <span style={{ color: '#0369a1', fontWeight: 800 }}>
                                {formatNumberGroup(allPurchaseTotal)}
                              </span>
                            </div>

                            {/* 2. Thanh toán công nợ */}
                            <div
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '2px 8px',
                                backgroundColor: '#fffbeb',
                                border: '1px solid #fde68a',
                                borderRadius: '6px',
                                fontSize: '0.75rem',
                              }}
                              title="Tổng thanh toán nợ nhà cung cấp, tạm ứng người lao động"
                            >
                              <span style={{ color: '#d97706', display: 'flex', alignItems: 'center' }}>
                                <CreditCard size={12} />
                              </span>
                              <span style={{ color: '#475569', fontWeight: 600 }}>Công nợ:</span>
                              <span style={{ color: '#b45309', fontWeight: 800 }}>
                                {formatNumberGroup(allDebtTotal)}
                              </span>
                            </div>

                            {/* 3. Chi phí vận hành */}
                            <div
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '2px 8px',
                                backgroundColor: '#f5f3ff',
                                border: '1px solid #ddd6fe',
                                borderRadius: '6px',
                                fontSize: '0.75rem',
                              }}
                              title="Tổng chi phí vận hành: QLDN, bán hàng, sản xuất chung, khấu hao TSCĐ và tài chính"
                            >
                              <span style={{ color: '#7c3aed', display: 'flex', alignItems: 'center' }}>
                                <Gear size={12} />
                              </span>
                              <span style={{ color: '#475569', fontWeight: 600 }}>Vận hành:</span>
                              <span style={{ color: '#6d28d9', fontWeight: 800 }}>
                                {formatNumberGroup(allOperatingTotal)}
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: '#b91c1c', fontSize: '0.9375rem', whiteSpace: 'nowrap' }}>
                        {formatNumberGroup(grandTotal)}
                      </td>
                      <td style={{ padding: '7px 8px', textAlign: 'center', width: '50px' }}></td>
                    </tr>
                  );
                })()}

                {/* CÁC DÒNG THÁNG TRONG NĂM SẮP XẾP NGƯỢC LẠI TỪ THÁNG HIỆN TẠI VỀ THÁNG 1 */}
                {(() => {
                  const currentYearNum = new Date().getFullYear();
                  const currentMonthNum = new Date().getMonth() + 1;
                  const maxM = parseInt(selectedYear, 10) === currentYearNum ? currentMonthNum : 12;
                  const months: number[] = [];
                  for (let m = maxM; m >= 1; m--) {
                    months.push(m);
                  }
                  return months;
                })().map((monthNum) => {
                  const monthItems = filteredExpenses.filter((item) => {
                    const parts = item.spendDate.split('/');
                    return parts.length >= 2 && parseInt(parts[1], 10) === monthNum;
                  });
                  const monthTotal = monthItems.reduce((acc, curr) => acc + curr.amount, 0);
                  const isExpanded = activeExpandedMonth === monthNum;

                  return (
                    <React.Fragment key={`expense-month-${monthNum}`}>
                      {/* DÒNG THÁNG */}
                      <tr
                        onClick={() => toggleExpandMonth(monthNum)}
                        style={{
                          backgroundColor: isExpanded ? '#f8fafc' : '#ffffff',
                          borderBottom: isExpanded ? 'none' : '1px solid #e2e8f0',
                          cursor: 'pointer',
                          transition: 'background-color 0.15s ease',
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                        onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = isExpanded ? '#f8fafc' : '#ffffff')}
                        title="Nhấn để ẩn hoặc hiện các khoản mục chi phí của tháng"
                      >
                        <td style={{ padding: '7px 12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ color: '#0284c7', display: 'flex', alignItems: 'center' }}>
                              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            </span>
                            <span style={{ fontWeight: 800, color: '#0284c7', fontSize: '0.8125rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                              THÁNG {monthNum < 10 ? `0${monthNum}` : monthNum} NĂM {selectedYear}
                            </span>
                            <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                              • {monthItems.length} khoản chi phí
                            </span>
                          </div>
                        </td>
                        <td style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: '#0f172a', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                          {formatNumberGroup(monthTotal)}
                        </td>
                        <td style={{ padding: '7px 8px', textAlign: 'center' }}></td>
                      </tr>

                      {/* CÁC KHOẢN MỤC CHI PHÍ BÊN TRONG THÁNG KHI MỞ RỘNG (ĐƯỢC NHÓM THÀNH 3 MỤC: MUA HÀNG, CÔNG NỢ, VẬN HÀNH) */}
                      {isExpanded && monthItems.length === 0 && (
                        <tr style={{ backgroundColor: '#f8fafc', borderBottom: '1px solid #f1f5f9' }}>
                          <td colSpan={3} style={{ padding: '6px 12px 6px 36px', color: '#94a3b8', fontStyle: 'italic', fontSize: '0.75rem' }}>
                            Chưa có khoản chi phí nào phát sinh trong tháng {monthNum}
                          </td>
                        </tr>
                      )}

                      {isExpanded && monthItems.length > 0 && (() => {
                        const purchaseItems = monthItems.filter((item) => classifyExpenseItem(item) === 'purchase');
                        const debtItems = monthItems.filter((item) => classifyExpenseItem(item) === 'debt_payment');
                        const operatingItems = monthItems.filter((item) => classifyExpenseItem(item) === 'operating');

                        const purchaseTotal = purchaseItems.reduce((acc, curr) => acc + curr.amount, 0);
                        const debtTotal = debtItems.reduce((acc, curr) => acc + curr.amount, 0);
                        const operatingTotal = operatingItems.reduce((acc, curr) => acc + curr.amount, 0);

                        const expenseSubGroups = [
                          {
                            id: 'purchase',
                            title: 'Chi phí mua hàng',
                            desc: 'Đơn mua hàng, mua nguyên vật liệu, phụ kiện, vật tư',
                            items: purchaseItems,
                            total: purchaseTotal,
                            icon: <BagCheck size={14} />,
                            color: '#0284c7',
                            bgColor: '#f0f9ff',
                            borderColor: '#bae6fd',
                          },
                          {
                            id: 'debt_payment',
                            title: 'Thanh toán công nợ',
                            desc: 'Thanh toán nợ nhà cung cấp, tạm ứng nhân viên, nợ phải trả',
                            items: debtItems,
                            total: debtTotal,
                            icon: <CreditCard size={14} />,
                            color: '#d97706',
                            bgColor: '#fffbeb',
                            borderColor: '#fde68a',
                          },
                          {
                            id: 'operating',
                            title: 'Chi phí vận hành',
                            desc: 'Chi phí QLDN, bán hàng, sản xuất chung, khấu hao TSCĐ và tài chính',
                            items: operatingItems,
                            total: operatingTotal,
                            icon: <Gear size={14} />,
                            color: '#7c3aed',
                            bgColor: '#f5f3ff',
                            borderColor: '#ddd6fe',
                          },
                        ];

                        return expenseSubGroups.map((group) => {
                          const subGroupKey = `${monthNum}-${group.id}`;
                          const isSubExpanded = Boolean(expandedExpenseSubGroups[subGroupKey]);

                          return (
                            <React.Fragment key={`month-${monthNum}-subgroup-${group.id}`}>
                              {/* TIÊU ĐỀ PHÂN NHÓM 1 TRONG 3 MỤC: MUA HÀNG, CÔNG NỢ, VẬN HÀNH (MẶC ĐỊNH ẨN CHI TIẾT) */}
                              <tr
                                onClick={(e) => toggleExpenseSubGroup(monthNum, group.id, e)}
                                style={{
                                  backgroundColor: group.bgColor,
                                  borderTop: `1px solid ${group.borderColor}`,
                                  borderBottom: `1px solid ${group.borderColor}`,
                                  cursor: 'pointer',
                                  userSelect: 'none',
                                  transition: 'background-color 0.15s ease',
                                }}
                                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = group.bgColor)}
                                title={`Nhấn để ${isSubExpanded ? 'thu gọn' : 'mở rộng xem'} danh sách ${group.title}`}
                              >
                                <td style={{ padding: '9px 14px 9px 34px' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <span style={{ color: group.color, display: 'flex', alignItems: 'center' }}>
                                      {isSubExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                                    </span>
                                    <span style={{ color: group.color, display: 'flex', alignItems: 'center' }}>
                                      {group.icon}
                                    </span>
                                    <span style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.8125rem' }}>
                                      {group.title}
                                    </span>
                                    <span
                                      style={{
                                        fontSize: '0.6875rem',
                                        fontWeight: 700,
                                        color: group.color,
                                        backgroundColor: '#ffffff',
                                        border: `1px solid ${group.borderColor}`,
                                        borderRadius: '9999px',
                                        padding: '1px 8px',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {group.items.length} khoản
                                    </span>
                                    <span className="hidden sm:inline" style={{ fontSize: '0.6875rem', color: '#64748b' }}>
                                      — {group.desc}
                                    </span>
                                  </div>
                                </td>
                                <td style={{ padding: '9px 14px', textAlign: 'right', fontWeight: 800, color: group.color, fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                                  {formatNumberGroup(group.total)}
                                </td>
                                <td style={{ padding: '9px 8px', textAlign: 'center' }}></td>
                              </tr>

                              {/* DÒNG KHI NHÓM ĐƯỢC MỞ NHƯNG KHÔNG CÓ KHOẢN CHI NÀO */}
                              {isSubExpanded && group.items.length === 0 && (
                                <tr style={{ backgroundColor: '#ffffff', borderBottom: '1px solid #f1f5f9' }}>
                                  <td colSpan={3} style={{ padding: '8px 14px 8px 56px', color: '#94a3b8', fontStyle: 'italic', fontSize: '0.75rem' }}>
                                    Chưa có khoản {group.title.toLowerCase()} phát sinh trong tháng {monthNum}
                                  </td>
                                </tr>
                              )}

                              {/* DANH SÁCH CÁC KHOẢN CHI THUỘC NHÓM NÀY CHỈ HIỂN THỊ KHI ĐƯỢC BẤM MỞ RỘNG */}
                              {isSubExpanded &&
                                group.items.map((item) => (
                                  <tr
                                    key={item.id}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (item.isAutoDepreciation) {
                                        setSelectedDeprecItem(item);
                                        setIsDeprecModalOpen(true);
                                        return;
                                      }
                                      setEditingItem(item);
                                      setIsOffcanvasOpen(true);
                                    }}
                                    style={{
                                      backgroundColor: item.isAutoDepreciation ? '#faf5ff' : '#ffffff',
                                      borderBottom: '1px solid #f1f5f9',
                                      cursor: 'pointer',
                                      transition: 'background-color 0.15s ease',
                                    }}
                                    onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = item.isAutoDepreciation ? '#f3e8ff' : '#f8fafc')}
                                    onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = item.isAutoDepreciation ? '#faf5ff' : '#ffffff')}
                                    title={item.isAutoDepreciation ? `Nhấn để xem bảng phân bổ chi tiết ${dbFixedAssets.length} tài sản cố định` : "Nhấn để xem hoặc chỉnh sửa chi tiết khoản chi phí"}
                                  >
                                    <td style={{ padding: '8px 14px 8px 56px' }}>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <span style={{ fontWeight: 600, color: item.isAutoDepreciation ? '#6b21a8' : '#334155', fontSize: '0.8125rem' }}>
                                          {item.title}
                                        </span>
                                        {item.isAutoDepreciation && (
                                          <span
                                            style={{
                                              fontSize: '0.6875rem',
                                              fontWeight: 700,
                                              backgroundColor: '#ede9fe',
                                              color: '#7c3aed',
                                              border: '1px solid #ddd6fe',
                                              borderRadius: '9999px',
                                              padding: '1px 8px',
                                              whiteSpace: 'nowrap',
                                            }}
                                          >
                                            Tự động • Khấu hao TSCĐ (Phi tiền mặt)
                                          </span>
                                        )}
                                      </div>
                                      <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                        <span style={{ fontWeight: 600, color: item.isAutoDepreciation ? '#7c3aed' : '#475569' }}>{item.code}</span>
                                        <span style={{ color: '#cbd5e1' }}>•</span>
                                        <span>Ngày {item.spendDate}</span>
                                        <span style={{ color: '#cbd5e1' }}>•</span>
                                        <span>{item.categoryLabel}</span>
                                        {item.isAutoDepreciation ? (
                                          <>
                                            <span style={{ color: '#cbd5e1' }}>•</span>
                                            <span style={{ color: '#7c3aed', fontWeight: 600 }}>
                                              Nợ {item.debitAccount} / Có {item.creditAccount || '2141'}
                                            </span>
                                            <span style={{ color: '#cbd5e1' }}>•</span>
                                            <span>{item.department}</span>
                                          </>
                                        ) : (
                                          <>
                                            {item.debitAccount && (
                                              <>
                                                <span style={{ color: '#cbd5e1' }}>•</span>
                                                <span style={{ color: '#0284c7', fontWeight: 600 }}>
                                                  Nợ {item.debitAccount} / Có {item.creditAccount || '1111'}
                                                </span>
                                              </>
                                            )}
                                            <span style={{ color: '#cbd5e1' }}>•</span>
                                            <span>{item.department}</span>
                                            <span style={{ color: '#cbd5e1' }}>•</span>
                                            {(() => {
                                              const isSupplierPay =
                                                item.debitAccount === '331' ||
                                                item.title.toLowerCase().includes('ncc') ||
                                                item.title.toLowerCase().includes('mua hàng') ||
                                                item.title.toLowerCase().includes('tiền điện') ||
                                                item.title.toLowerCase().includes('vận chuyển') ||
                                                item.title.toLowerCase().includes('kho bãi');
                                              const isAdvance =
                                                item.debitAccount === '141' ||
                                                item.title.toLowerCase().includes('tạm ứng');

                                              if (isSupplierPay) {
                                                return <span>Đơn vị nhận: <strong className="text-slate-700">{item.spender}</strong></span>;
                                              }
                                              if (isAdvance) {
                                                return <span>Người nhận: <strong className="text-slate-700">{item.spender}</strong> (Tạm ứng)</span>;
                                              }
                                              return <span>Người thực hiện: <strong className="text-slate-700">{item.spender}</strong></span>;
                                            })()}
                                          </>
                                        )}
                                      </div>
                                    </td>
                                    <td style={{ padding: '8px 14px', textAlign: 'right', fontWeight: item.isAutoDepreciation ? 700 : 400, color: item.isAutoDepreciation ? '#6b21a8' : '#334155', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                                      {formatNumberGroup(item.amount)}
                                    </td>
                                    <td style={{ padding: '8px 8px', textAlign: 'center', position: 'relative' }} onClick={(e) => e.stopPropagation()}>
                                      <button
                                        type="button"
                                        title="Tùy chọn thao tác"
                                        onClick={(e) => handleToggleRowMenu(item.id, e)}
                                        style={{
                                          background: activeRowMenuId === item.id ? '#f1f5f9' : 'transparent',
                                          border: '1px solid',
                                          borderColor: activeRowMenuId === item.id ? '#cbd5e1' : 'transparent',
                                          borderRadius: '6px',
                                          padding: '4px 6px',
                                          cursor: 'pointer',
                                          color: '#475569',
                                        }}
                                      >
                                        <ThreeDotsVertical size={14} />
                                      </button>
                                      {activeRowMenuId === item.id &&
                                        createPortal(
                                          <div
                                            onClick={(e) => e.stopPropagation()}
                                            style={{
                                              position: 'fixed',
                                              right: `${rowMenuPos.right}px`,
                                              ...(rowMenuPos.top !== undefined ? { top: `${rowMenuPos.top}px` } : {}),
                                              ...(rowMenuPos.bottom !== undefined ? { bottom: `${rowMenuPos.bottom}px` } : {}),
                                              maxHeight: `${rowMenuPos.maxHeight}px`,
                                              minWidth: item.isAutoDepreciation ? '220px' : '160px',
                                              backgroundColor: '#ffffff',
                                              borderRadius: '8px',
                                              border: '1px solid #cbd5e1',
                                              boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.18)',
                                              zIndex: 9999,
                                              overflowY: 'auto',
                                              display: 'flex',
                                              flexDirection: 'column',
                                              textAlign: 'left',
                                            }}
                                          >
                                          {item.isAutoDepreciation ? (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setActiveRowMenuId(null);
                                                setSelectedDeprecItem(item);
                                                setIsDeprecModalOpen(true);
                                              }}
                                              style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 14px', background: 'none', border: 'none', fontSize: '0.8125rem', fontWeight: 500, color: '#6b21a8', cursor: 'pointer', width: '100%', textAlign: 'left' }}
                                              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#faf5ff')}
                                              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                            >
                                              <FileEarmarkSpreadsheet size={13} style={{ color: '#7c3aed' }} />
                                              <span>Xem bảng phân bổ 12 TSCĐ</span>
                                            </button>
                                          ) : (
                                            <>
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setActiveRowMenuId(null);
                                                  setVoucherToPrint(item);
                                                  setIsPrintVoucherModalOpen(true);
                                                }}
                                                style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 14px', background: 'none', border: 'none', fontSize: '0.8125rem', fontWeight: 500, color: '#0369a1', cursor: 'pointer', width: '100%', textAlign: 'left' }}
                                                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f0f9ff')}
                                                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                              >
                                                <Printer size={13} style={{ color: '#0284c7' }} />
                                                <span>Xem và in phiếu chi A4</span>
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setActiveRowMenuId(null);
                                                  setEditingItem(item);
                                                  setIsOffcanvasOpen(true);
                                                }}
                                                style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 14px', background: 'none', border: 'none', fontSize: '0.8125rem', fontWeight: 500, color: '#334155', cursor: 'pointer', width: '100%', textAlign: 'left' }}
                                                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                              >
                                                <Pencil size={13} style={{ color: '#64748b' }} />
                                                <span>Chỉnh sửa thông tin</span>
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setActiveRowMenuId(null);
                                                  setItemToDelete(item);
                                                  setConfirmDeleteOpen(true);
                                                }}
                                                style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 14px', background: 'none', border: 'none', fontSize: '0.8125rem', fontWeight: 500, color: '#ef4444', cursor: 'pointer', width: '100%', textAlign: 'left' }}
                                                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#fef2f2')}
                                                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                              >
                                                <Trash3 size={13} style={{ color: '#ef4444' }} />
                                                <span>Xoá phiếu chi</span>
                                              </button>
                                            </>
                                          )}
                                        </div>,
                                          document.body
                                        )}
                                    </td>
                                  </tr>
                                ))}
                            </React.Fragment>
                          );
                        });
                      })()}
                    </React.Fragment>
                  );
                })}
              </>
            ) : (
              <>
                {/* DÒNG TỔNG CỘNG BƯỚC 1: CÔNG NỢ PHẢI THU (STICKY ĐẦU BẢNG NHƯ BƯỚC 4) */}
                {currentStep === 1 && (
                  <tr
                    style={{
                      position: 'sticky',
                      top: 0,
                      zIndex: 10,
                      backgroundColor: '#f1f5f9',
                      borderBottom: '2px solid #cbd5e1',
                      boxShadow: '0 2px 4px rgba(0, 0, 0, 0.05)',
                    }}
                  >
                    <td style={{ padding: '7px 12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#0f172a', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                          Tổng cộng
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '2px 8px',
                              backgroundColor: '#eff6ff',
                              border: '1px solid #bfdbfe',
                              borderRadius: '6px',
                              fontSize: '0.75rem',
                            }}
                            title="Tổng số lượng khách hàng / đại lý"
                          >
                            <span style={{ color: '#0284c7', fontWeight: 600 }}>Khách hàng:</span>
                            <span style={{ color: '#0369a1', fontWeight: 800 }}>{filteredReceivables.length} đối tác</span>
                          </div>
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '2px 8px',
                              backgroundColor: '#ecfdf5',
                              border: '1px solid #a7f3d0',
                              borderRadius: '6px',
                              fontSize: '0.75rem',
                            }}
                            title="Tỷ lệ thu hồi nợ"
                          >
                            <span style={{ color: '#059669', fontWeight: 600 }}>Tỷ lệ thu hồi:</span>
                            <span style={{ color: '#047857', fontWeight: 800 }}>
                              {totalRecContractAll > 0 ? ((totalRecPaidAll / totalRecContractAll) * 100).toFixed(1) : 0}%
                            </span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: '#0f172a', fontSize: '0.875rem', whiteSpace: 'nowrap' }}>
                      {formatNumberGroup(totalRecContractAll)}
                    </td>
                    <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: '#059669', fontSize: '0.875rem', whiteSpace: 'nowrap' }}>
                      {formatNumberGroup(totalRecPaidAll)}
                    </td>
                    <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'center', fontSize: '0.75rem', color: '#64748b', fontWeight: 600 }}>
                      Đã thu {totalRecContractAll > 0 ? ((totalRecPaidAll / totalRecContractAll) * 100).toFixed(1) : 0}%
                    </td>
                    <td style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: totalRecRemainingAll > 0 ? '#dc2626' : '#059669', fontSize: '0.9375rem', whiteSpace: 'nowrap' }}>
                      {formatNumberGroup(totalRecRemainingAll)}
                    </td>
                    <td style={{ padding: '7px 8px', textAlign: 'center', width: '50px' }}></td>
                  </tr>
                )}

                {/* DÒNG TỔNG CỘNG BƯỚC 2: CÔNG NỢ PHẢI TRẢ (STICKY ĐẦU BẢNG NHƯ BƯỚC 4) */}
                {currentStep === 2 && (
                  <tr
                    style={{
                      position: 'sticky',
                      top: 0,
                      zIndex: 10,
                      backgroundColor: '#f1f5f9',
                      borderBottom: '2px solid #cbd5e1',
                      boxShadow: '0 2px 4px rgba(0, 0, 0, 0.05)',
                    }}
                  >
                    <td style={{ padding: '7px 12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#0f172a', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                          Tổng cộng
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '2px 8px',
                              backgroundColor: '#fffbeb',
                              border: '1px solid #fde68a',
                              borderRadius: '6px',
                              fontSize: '0.75rem',
                            }}
                            title="Tổng số lượng nhà cung cấp và đơn vị vận chuyển"
                          >
                            <span style={{ color: '#d97706', fontWeight: 600 }}>Đối tác:</span>
                            <span style={{ color: '#b45309', fontWeight: 800 }}>{filteredPayables.length} đối tác</span>
                          </div>
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '2px 8px',
                              backgroundColor: '#ecfdf5',
                              border: '1px solid #a7f3d0',
                              borderRadius: '6px',
                              fontSize: '0.75rem',
                            }}
                            title="Tỷ lệ thanh toán"
                          >
                            <span style={{ color: '#059669', fontWeight: 600 }}>Tỷ lệ đã trả:</span>
                            <span style={{ color: '#047857', fontWeight: 800 }}>
                              {totalPayContractAll > 0 ? ((totalPayPaidAll / totalPayContractAll) * 100).toFixed(1) : 0}%
                            </span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: '#0f172a', fontSize: '0.875rem', whiteSpace: 'nowrap' }}>
                      {formatNumberGroup(totalPayContractAll)}
                    </td>
                    <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: '#059669', fontSize: '0.875rem', whiteSpace: 'nowrap' }}>
                      {formatNumberGroup(totalPayPaidAll)}
                    </td>
                    <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'center', fontSize: '0.75rem', color: '#64748b', fontWeight: 600 }}>
                      Đã trả {totalPayContractAll > 0 ? ((totalPayPaidAll / totalPayContractAll) * 100).toFixed(1) : 0}%
                    </td>
                    <td style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: totalPayRemainingAll > 0 ? '#dc2626' : '#059669', fontSize: '0.9375rem', whiteSpace: 'nowrap' }}>
                      {formatNumberGroup(totalPayRemainingAll)}
                    </td>
                    <td style={{ padding: '7px 8px', textAlign: 'center', width: '50px' }}></td>
                  </tr>
                )}

                {/* DÒNG TỔNG CỘNG BƯỚC 3: NỢ VAY NGÂN HÀNG (STICKY ĐẦU BẢNG NHƯ BƯỚC 4) */}
                {currentStep === 3 && (
                  <tr
                    style={{
                      position: 'sticky',
                      top: 0,
                      zIndex: 10,
                      backgroundColor: '#f1f5f9',
                      borderBottom: '2px solid #cbd5e1',
                      boxShadow: '0 2px 4px rgba(0, 0, 0, 0.05)',
                    }}
                  >
                    <td style={{ padding: '7px 12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#0f172a', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                          Tổng cộng
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '2px 8px',
                              backgroundColor: '#f5f3ff',
                              border: '1px solid #ddd6fe',
                              borderRadius: '6px',
                              fontSize: '0.75rem',
                            }}
                            title="Tổng số hợp đồng vay ngân hàng"
                          >
                            <span style={{ color: '#7c3aed', fontWeight: 600 }}>Hợp đồng tín dụng:</span>
                            <span style={{ color: '#6d28d9', fontWeight: 800 }}>{filteredLoans.length} HĐ</span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell" style={{ padding: '7px 12px', fontSize: '0.75rem', color: '#64748b' }}>
                      {totalLoan12mAll > 0 ? (
                        <span style={{ color: '#dc2626', fontWeight: 700 }}>
                          Đến hạn 12T: {formatNumberGroup(totalLoan12mAll)}
                        </span>
                      ) : (
                        <span style={{ color: '#059669', fontWeight: 600 }}>Dư nợ trong hạn</span>
                      )}
                    </td>
                    <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ fontWeight: 800, color: '#dc2626', fontSize: '0.875rem' }}>
                        {formatNumberGroup(totalLoanRemainingAll)}
                      </div>
                      <div style={{ fontSize: '0.6875rem', color: '#64748b' }}>
                        HM: {formatNumberGroup(totalLoanLimitAll)} • Đã trả: {formatNumberGroup(totalLoanPaidAll)}
                      </div>
                    </td>
                    <td className="hidden sm:table-cell" style={{ padding: '7px 12px', whiteSpace: 'nowrap' }}>
                      <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#0284c7' }}>
                        ~{formatNumberGroup(totalLoanInterestAll)} đ/th
                      </div>
                      <div style={{ fontSize: '0.6875rem', color: '#64748b' }}>
                        Ước tính lãi vay hàng tháng
                      </div>
                    </td>
                    <td style={{ padding: '7px 8px', textAlign: 'center', width: '50px' }}></td>
                  </tr>
                )}

                {pagedList.length === 0 ? (
                  <tr>
                    <td colSpan={10} style={{ padding: '40px 16px', textAlign: 'center', color: '#64748b' }}>
                      Không tìm thấy bản ghi nào phù hợp với bộ lọc tìm kiếm
                    </td>
                  </tr>
                ) : (
                  pagedList.map((row: any) => {

                    // ── DÒNG BƯỚC 1: CÔNG NỢ PHẢI THU (BỎ STT, MỖI THỜI ĐIỂM CHỈ MỞ 1 MỤC LỚN) ──
                    if (currentStep === 1) {
                      const item = row as ReceivableItem;
                      const isExpanded = statusFilter !== 'all' ? true : expandedCustomerId === item.id;
                      return (
                        <React.Fragment key={`rec-row-${item.id}`}>
                          <tr
                            onClick={() => toggleExpandCustomer(item.id)}
                            style={{
                              borderBottom: isExpanded ? 'none' : '1px solid #f1f5f9',
                              transition: 'background-color 0.15s ease',
                              cursor: 'pointer',
                              backgroundColor: isExpanded ? '#f8fafc' : 'transparent',
                            }}
                            onMouseEnter={(e) => {
                              if (!isExpanded) e.currentTarget.style.backgroundColor = '#f8fafc';
                            }}
                            onMouseLeave={(e) => {
                              if (!isExpanded) e.currentTarget.style.backgroundColor = 'transparent';
                            }}
                          >
                            {/* Cột 1: Khách hàng (kèm nút toggle mở rộng nếu có đơn con) */}
                            <td style={{ padding: '7px 12px' }}>
                              {(() => {
                                const hasEntries = Boolean(item.entries && item.entries.length > 0);
                                return (
                                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                                    {hasEntries ? (
                                      <button
                                        type="button"
                                        title={isExpanded ? 'Thu gọn' : 'Xem danh sách đơn hàng'}
                                        onClick={(e) => toggleExpandCustomer(item.id, e)}
                                        style={{
                                          background: 'none',
                                          border: 'none',
                                          padding: '2px',
                                          cursor: 'pointer',
                                          color: '#64748b',
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                          borderRadius: '4px',
                                          marginTop: '2px',
                                          flexShrink: 0,
                                        }}
                                      >
                                        {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                      </button>
                                    ) : (
                                      <div style={{ width: '18px', height: '18px', flexShrink: 0 }} />
                                    )}
                                    <div>
                                      <div
                                        style={{
                                          fontWeight: 800,
                                          color: '#0284c7',
                                          fontSize: '0.875rem',
                                          letterSpacing: '0.01em',
                                        }}
                                      >
                                        {formatFullPartnerName(item.customerName)}
                                      </div>
                                      <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '3px' }}>
                                        {item.customerAddress}
                                      </div>
                                      <div className="sm:hidden text-[11px] text-slate-500 mt-1">
                                        Gốc: <span className="font-semibold text-slate-700">{formatNumberGroup(item.contractValue)}</span> • Đã thu: <span className="font-semibold text-emerald-600">{formatNumberGroup(item.paidAmount)}</span>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })()}
                            </td>

                            {/* Cột 2: Số tiền gốc */}
                            <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: '#0f172a', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                              {formatNumberGroup(item.contractValue)}
                            </td>

                            {/* Cột 3: Đã thanh toán */}
                            <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: '#059669', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                              {formatNumberGroup(item.paidAmount)}
                            </td>

                            {/* Cột 4: Ngày thực hiện (chỉ hiển thị ở các dòng có hoạt động thanh toán/giảm trừ) */}
                            <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'center', fontSize: '0.75rem', color: '#94a3b8', fontWeight: 500 }}>
                              —
                            </td>

                            {/* Cột 5: Còn lại */}
                            <td style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: item.remainingAmount > 0 ? '#dc2626' : '#059669', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                              {formatNumberGroup(item.remainingAmount)}
                            </td>

                            {/* Cột 6: Droplist cuối dòng gồm 5 chức năng */}
                            <td style={{ padding: '7px 8px', textAlign: 'center', position: 'relative' }} onClick={(e) => e.stopPropagation()}>
                              {(() => {
                                const itemRemaining = Number(item.remainingAmount !== undefined ? item.remainingAmount : (item.contractValue - (item.paidAmount || 0))) || 0;
                                const isReceivableZero = itemRemaining <= 0 || item.status === 'completed';

                                return (
                                  <>
                                    <button
                                      type="button"
                                      title="Tùy chọn thao tác"
                                      onClick={(e) => handleToggleRowMenu(item.id, e)}
                                      style={{
                                        background: activeRowMenuId === item.id ? '#f1f5f9' : 'transparent',
                                        border: '1px solid',
                                        borderColor: activeRowMenuId === item.id ? '#cbd5e1' : 'transparent',
                                        borderRadius: '6px',
                                        width: '28px',
                                        height: '28px',
                                        padding: 0,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        cursor: 'pointer',
                                        color: '#475569',
                                      }}
                                    >
                                      <ThreeDotsVertical size={14} />
                                    </button>

                                    {activeRowMenuId === item.id &&
                                      createPortal(
                                        <div
                                          onClick={(e) => e.stopPropagation()}
                                          style={{
                                            position: 'fixed',
                                            right: `${rowMenuPos.right}px`,
                                            ...(rowMenuPos.top !== undefined ? { top: `${rowMenuPos.top}px` } : {}),
                                            ...(rowMenuPos.bottom !== undefined ? { bottom: `${rowMenuPos.bottom}px` } : {}),
                                            maxHeight: `${rowMenuPos.maxHeight}px`,
                                            minWidth: '205px',
                                            backgroundColor: '#ffffff',
                                            borderRadius: '8px',
                                            border: '1px solid #cbd5e1',
                                            boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.18)',
                                            zIndex: 9999,
                                            overflowY: 'auto',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            textAlign: 'left',
                                          }}
                                        >
                                          {/* 1. Ghi nhận thanh toán (Khoá khi khách hàng đã hết nợ) */}
                                        <button
                                          type="button"
                                          disabled={isReceivableZero}
                                          onClick={() => {
                                            if (isReceivableZero) return;
                                            setActiveRowMenuId(null);
                                            handleOpenPaymentModal(item);
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: isReceivableZero ? '#94a3b8' : '#334155',
                                            cursor: isReceivableZero ? 'not-allowed' : 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                            opacity: isReceivableZero ? 0.5 : 1,
                                          }}
                                          onMouseEnter={(e) => {
                                            if (!isReceivableZero) e.currentTarget.style.backgroundColor = '#f1f5f9';
                                          }}
                                          onMouseLeave={(e) => {
                                            if (!isReceivableZero) e.currentTarget.style.backgroundColor = 'transparent';
                                          }}
                                        >
                                          <CashCoin size={14} style={{ color: isReceivableZero ? '#cbd5e1' : '#64748b' }} />
                                          <span>Ghi nhận thanh toán</span>
                                        </button>

                                        {/* 2. Thu tiền ứng trước */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            handleOpenAdvancePaymentModal(item);
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#334155',
                                            cursor: 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <Wallet2 size={14} style={{ color: '#64748b' }} />
                                          <span>Thu tiền ứng trước</span>
                                        </button>

                                        <div style={{ borderTop: '1px solid #e2e8f0', margin: '2px 0' }} />

                                        {/* 2b. Chiết khấu thương mại / Thưởng doanh số (TK 5211) */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            setDebtAdjustmentState({
                                              isOpen: true,
                                              mode: 'receivable',
                                              initialType: 'trade_discount',
                                              target: {
                                                id: item.id,
                                                code: item.code,
                                                partnerName: item.customerName,
                                                subtitle: item.projectName,
                                                totalAmount: Number(item.contractValue) || 0,
                                                paidAmount: Number(item.paidAmount) || 0,
                                                remainingAmount: Number(item.remainingAmount) || 0,
                                              },
                                            });
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#334155',
                                            cursor: 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                            whiteSpace: 'nowrap',
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <Percent size={14} style={{ color: '#059669' }} />
                                          <span>Chiết khấu TM / Thưởng DT</span>
                                        </button>

                                        {/* 2c. Chiết khấu thanh toán / Thưởng hỗ trợ (TK 635 / 641) */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            setDebtAdjustmentState({
                                              isOpen: true,
                                              mode: 'receivable',
                                              initialType: 'payment_discount',
                                              target: {
                                                id: item.id,
                                                code: item.code,
                                                partnerName: item.customerName,
                                                subtitle: item.projectName,
                                                totalAmount: Number(item.contractValue) || 0,
                                                paidAmount: Number(item.paidAmount) || 0,
                                                remainingAmount: Number(item.remainingAmount) || 0,
                                              },
                                            });
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#334155',
                                            cursor: 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                            whiteSpace: 'nowrap',
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <Gift size={14} style={{ color: '#2563eb' }} />
                                          <span>CK thanh toán / Thưởng hỗ trợ</span>
                                        </button>

                                        {/* 2d. Giảm giá hàng bán / Giảm trừ công nợ (TK 5212 / 5213) */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            setDebtAdjustmentState({
                                              isOpen: true,
                                              mode: 'receivable',
                                              initialType: 'price_reduction',
                                              target: {
                                                id: item.id,
                                                code: item.code,
                                                partnerName: item.customerName,
                                                subtitle: item.projectName,
                                                totalAmount: Number(item.contractValue) || 0,
                                                paidAmount: Number(item.paidAmount) || 0,
                                                remainingAmount: Number(item.remainingAmount) || 0,
                                              },
                                            });
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#334155',
                                            cursor: 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                            whiteSpace: 'nowrap',
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <DashCircle size={14} style={{ color: '#d97706' }} />
                                          <span>Giảm giá / Giảm trừ công nợ</span>
                                        </button>

                                        <div style={{ borderTop: '1px solid #e2e8f0', margin: '2px 0' }} />

                                        {/* 3. Đối chiếu công nợ */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            handleOpenReconciliation(item);
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#334155',
                                            cursor: 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <FileEarmarkCheck size={14} style={{ color: '#64748b' }} />
                                          <span>Đối chiếu công nợ</span>
                                        </button>

                                        {/* 4. Đề nghị thanh toán (Đã khóa) */}
                                        <button
                                          type="button"
                                          disabled
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#94a3b8',
                                            cursor: 'not-allowed',
                                            width: '100%',
                                            textAlign: 'left',
                                            opacity: 0.5,
                                          }}
                                        >
                                          <Send size={14} style={{ color: '#94a3b8' }} />
                                          <span>Đề nghị thanh toán</span>
                                        </button>

                                        {/* Đường phân cách rõ nét phía trên chức năng Chỉnh sửa thông tin */}
                                        <div style={{ height: '1px', backgroundColor: '#e2e8f0', margin: '4px 0' }} />

                                        {/* 5. Chỉnh sửa thông tin */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            setEditingItem(item);
                                            setIsOffcanvasOpen(true);
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#334155',
                                            cursor: 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <Pencil size={13} style={{ color: '#64748b' }} />
                                          <span>Chỉnh sửa thông tin</span>
                                        </button>

                                        {/* 5. Xoá khoản nợ */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            setItemToDelete(item);
                                            setConfirmDeleteOpen(true);
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#334155',
                                            cursor: 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <Trash3 size={13} style={{ color: '#64748b' }} />
                                          <span>Xoá khoản nợ</span>
                                        </button>
                                      </div>,
                                        document.body
                                      )}
                                  </>
                                );
                              })()}
                            </td>
                          </tr>

                          {/* Danh sách các đợt phát sinh công nợ con khi mở rộng: Đơn bán hàng, Phiếu thu, Đối soát & Hàng trả về đặt cùng cấp */}
                          {isExpanded && (() => {
                            // Gom danh sách tất cả các hoạt động tài chính độc lập của khách hàng (Phiếu thu, Đối soát, Giảm trừ hàng trả về)
                            const customerReceipts: any[] = [];
                            const seenReceiptCodes = new Set<string>();

                            (item.entries || []).forEach((ent) => {
                              (ent.payments || []).forEach((pay: any) => {
                                const isReturn =
                                  pay.isReturn ||
                                  pay.type === 'return_deduction' ||
                                  String(pay.code || pay.receiptCode || '').startsWith('ERR-') ||
                                  String(pay.title || '').toLowerCase().includes('trả lại') ||
                                  String(pay.note || '').toLowerCase().includes('trả lại') ||
                                  String(pay.title || '').toLowerCase().includes('hàng lỗi');
                                const c = pay.code || pay.receiptCode || pay.id;
                                if (c && !seenReceiptCodes.has(c)) {
                                  seenReceiptCodes.add(c);
                                  customerReceipts.push({
                                    ...pay,
                                    isReturn,
                                    type: isReturn ? 'return_deduction' : pay.type,
                                    parentEntryTitle: ent.title,
                                    parentEntryCode: ent.code,
                                  });
                                }
                              });
                            });

                            (item.entries || []).forEach((ent) => {
                              if (ent.code?.startsWith('PT-')) {
                                const c = ent.code || ent.id;
                                if (c && !seenReceiptCodes.has(c)) {
                                  seenReceiptCodes.add(c);
                                  customerReceipts.push({
                                    id: ent.id,
                                    code: ent.code,
                                    receiptCode: ent.code,
                                    title: ent.title,
                                    date: ent.date,
                                    time: ent.time || '08:30',
                                    amount: ent.paidAmount || (ent as any).amount || 0,
                                    method: (ent as any).method || 'Chuyển khoản',
                                    debitAccount: (ent as any).debitAccount || '1121',
                                    creditAccount: (ent as any).creditAccount || '131',
                                  });
                                }
                              }
                            });

                            const histories = customerPaymentHistories[item.id] || [];
                            histories.forEach((h) => {
                              const c = h.code || h.id;
                              if (c && !seenReceiptCodes.has(c)) {
                                seenReceiptCodes.add(c);
                                customerReceipts.push({
                                  id: h.id,
                                  code: h.code,
                                  receiptCode: h.code,
                                  title: h.note || `Thu tiền khách hàng theo phiếu ${h.code}`,
                                  date: h.dateTime,
                                  time: h.dateTime.includes(' ') ? h.dateTime.split(' ')[0] : '08:30',
                                  amount: h.amount,
                                  method: h.method || 'Chuyển khoản',
                                  debitAccount: h.debitAccount || '1121',
                                  creditAccount: h.creditAccount || '131',
                                  bankAccount: h.bankAccount,
                                  bankRef: h.bankRef,
                                  payerName: h.payerName,
                                  payerAddress: h.payerAddress,
                                  accountant: h.accountant,
                                  originalDocsCount: h.originalDocsCount,
                                  note: h.note,
                                });
                              }
                            });

                            const visibleEntries = (item.entries || [])
                              .filter((entry) => !entry.code?.startsWith('PT-'))
                              .filter((entry) => {
                                if (statusFilter === 'all') return true;
                                if (statusFilter === 'completed') {
                                  const isStageDone = (entry.remainingAmount !== undefined ? entry.remainingAmount : (entry.contractValue - (entry.paidAmount || 0))) <= 0;
                                  return isStageDone || entry.status === 'completed';
                                }
                                if (statusFilter === 'ontime') {
                                  return entry.status === 'ontime';
                                }
                                if (statusFilter === 'due') {
                                  return entry.status === 'due' || entry.status === 'due_soon';
                                }
                                if (statusFilter === 'overdue') {
                                  return entry.status === 'overdue';
                                }
                                return entry.status === statusFilter;
                              });

                            return (
                              <React.Fragment>
                                {/* 1. CÁC ĐƠN BÁN HÀNG */}
                                {visibleEntries.map((entry) => {
                                  const rawEntryPaid = Number(entry.paidAmount) || 0;
                                  const entryDisplayRemaining =
                                    entry.remainingAmount !== undefined
                                      ? Math.max(0, Number(entry.remainingAmount) || 0)
                                      : Math.max(0, (entry.contractValue || (entry as any).amount || 0) - rawEntryPaid);
                                  const isStageDone = entryDisplayRemaining <= 0;

                                  return (
                                    <React.Fragment key={entry.id}>
                                      <tr
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setSelectedSubEntry({ entry, parent: item, type: 'receivable' });
                                          setSubEntryDetailOpen(true);
                                        }}
                                        title="Nhấn để xem chi tiết khoản nợ"
                                        style={{
                                          backgroundColor: '#f8fafc',
                                          borderBottom: '1px solid #f1f5f9',
                                          cursor: 'pointer',
                                          transition: 'background-color 0.15s ease',
                                        }}
                                        onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                        onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                                      >
                                        {/* Cột Khách hàng: Mã phiếu và giờ ngày tháng trên cùng dòng cách nhau | */}
                                        <td style={{ padding: '8px 14px 8px 36px' }}>
                                          <div style={{ fontWeight: 600, color: '#1e293b', fontSize: '0.8125rem', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                            <span style={{ color: '#0369a1', fontWeight: 700 }}>{entry.code}</span>
                                            <span style={{ color: '#cbd5e1' }}>|</span>
                                            <span style={{ color: '#64748b', fontSize: '0.75rem', fontWeight: 400 }}>
                                              {entry.time || '08:30'} • {entry.date}
                                            </span>
                                            {isStageDone ? (
                                              <span style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: '4px', backgroundColor: '#dcfce7', color: '#15803d', fontWeight: 700 }}>
                                                Đã thu đủ
                                              </span>
                                            ) : rawEntryPaid > 0 ? (
                                              <span style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: '4px', backgroundColor: '#dcfce7', color: '#15803d', fontWeight: 700 }}>
                                                Thu một phần
                                              </span>
                                            ) : null}
                                          </div>
                                          <div style={{ fontSize: '0.75rem', color: '#475569', marginTop: '2px', fontWeight: 500 }}>
                                            {formatDebtDetailTitle(entry.title || (entry as any).note, entry, item.customerName)}
                                          </div>
                                          {showOrderExtras && (entry as any).priceBreakdown && (() => {
                                            const bd = (entry as any).priceBreakdown;
                                            return (
                                              <div
                                                style={{
                                                  display: 'flex',
                                                  alignItems: 'center',
                                                  flexWrap: 'wrap',
                                                  gap: '8px',
                                                  marginTop: '4px',
                                                  padding: '3px 8px',
                                                  borderRadius: '5px',
                                                  backgroundColor: 'rgba(14, 165, 233, 0.06)',
                                                  border: '1px solid rgba(14, 165, 233, 0.2)',
                                                  fontSize: '0.71875rem',
                                                  color: '#334155',
                                                }}
                                              >
                                                <span>Tiền hàng: <strong>{formatNumberGroup(bd.grossAmount)} đ</strong></span>
                                                {bd.totalDiscount > 0 && (
                                                  <span style={{ color: '#059669' }}>
                                                    • Chiết khấu: <strong>-{formatNumberGroup(bd.totalDiscount)} đ</strong>
                                                    {bd.orderDiscountPct > 0 ? ` (CK tổng ${bd.orderDiscountPct}%)` : ''}
                                                  </span>
                                                )}
                                                {bd.vatAmount > 0 && (
                                                  <span style={{ color: '#0369a1' }}>
                                                    • VAT{bd.vatRate > 0 ? ` ${bd.vatRate}%` : ''}: <strong>+{formatNumberGroup(bd.vatAmount)} đ</strong>
                                                  </span>
                                                )}
                                                {bd.otherFee > 0 && (
                                                  <span style={{ color: '#b45309' }}>
                                                    • CP khác: <strong>+{formatNumberGroup(bd.otherFee)} đ</strong>
                                                  </span>
                                                )}
                                              </div>
                                            );
                                          })()}
                                        </td>

                                        {/* Cột Số tiền gốc */}
                                        <td className="hidden sm:table-cell" style={{ padding: '8px 14px', textAlign: 'right', fontWeight: 600, color: '#334155', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                                          {formatNumberGroup(entry.contractValue || (entry as any).amount || 0)}
                                        </td>

                                        {/* Cột Đã thanh toán */}
                                        <td className="hidden sm:table-cell" style={{ padding: '8px 14px', textAlign: 'right', fontWeight: 700, color: rawEntryPaid > 0 ? '#059669' : '#94a3b8', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                                          {rawEntryPaid > 0 ? formatNumberGroup(rawEntryPaid) : '—'}
                                        </td>

                                        {/* Cột Ngày thực hiện: chỉ hiển thị ở dòng có hoạt động thanh toán */}
                                        <td className="hidden sm:table-cell" style={{ padding: '8px 14px', textAlign: 'center', fontWeight: 500, color: '#94a3b8', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                                          —
                                        </td>

                                        {/* Cột Còn lại */}
                                        <td style={{ padding: '8px 14px', textAlign: 'right', fontWeight: 700, color: entryDisplayRemaining > 0 ? '#dc2626' : '#059669', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                                          {formatNumberGroup(entryDisplayRemaining)}
                                        </td>

                                        {/* Cột Thao tác */}
                                        <td style={{ padding: '8px 6px', textAlign: 'center' }}>
                                        </td>
                                      </tr>
                                    </React.Fragment>
                                  );
                                })}

                                {/* 2. CÁC HOẠT ĐỘNG TÀI CHÍNH ĐỘC LẬP: PHIẾU THU, ĐỐI SOÁT & GIẢM TRỪ HÀNG TRẢ VỀ (CÙNG CẤP VỚI ĐƠN BÁN HÀNG) */}
                                {customerReceipts.map((pay: any, pIdx: number) => {
                                  const payCode = String(pay.code || pay.receiptCode || '');
                                  const isRecon =
                                    pay.isReconciliation ||
                                    pay.type === 'reconciliation' ||
                                    payCode.startsWith('DS-');
                                  const isReturn =
                                    !isRecon &&
                                    (pay.isReturn ||
                                      pay.type === 'return_deduction' ||
                                      payCode.startsWith('ERR-') ||
                                      String(pay.title || '').toLowerCase().includes('trả lại') ||
                                      String(pay.note || '').toLowerCase().includes('trả lại') ||
                                      String(pay.title || '').toLowerCase().includes('hàng lỗi'));
                                  const payAmt = Number(pay.amount) || 0;
                                  const isBankTransfer = (pay.method || '').toLowerCase().includes('khoản') || (pay.method || '').toLowerCase().includes('ngân hàng');
                                  const badgeStyle = isRecon
                                    ? { backgroundColor: '#f5f3ff', color: '#6d28d9', border: '1px solid #ddd6fe' }
                                    : isReturn
                                      ? { backgroundColor: '#fef3c7', color: '#b45309', border: '1px solid #fde68a' }
                                      : { backgroundColor: '#dcfce7', color: '#15803d', border: '1px solid #86efac' };
                                  const badgeLabel = isRecon ? 'Đối soát' : isReturn ? 'Hàng trả về' : 'Phiếu thu';
                                  const codeColor = isRecon ? '#6d28d9' : isReturn ? '#b45309' : '#0369a1';
                                  const amountColor = isReturn ? '#d97706' : payAmt < 0 ? '#dc2626' : '#059669';
                                  const amountText = isReturn
                                    ? `-${formatNumberGroup(Math.abs(payAmt))}`
                                    : `${payAmt >= 0 ? '+' : '-'}${formatNumberGroup(Math.abs(payAmt))}`;

                                  return (
                                    <tr
                                      key={pay.id || `cust-receipt-${pIdx}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedSubEntry({
                                          entry: {
                                            ...pay,
                                            code: payCode,
                                            contractValue: Math.abs(payAmt),
                                            paidAmount: payAmt,
                                            remainingAmount: 0,
                                            isReceipt: !isRecon && !isReturn,
                                            isReconciliation: isRecon,
                                            isReturn,
                                            type: isRecon ? 'reconciliation' : isReturn ? 'return_deduction' : 'receipt',
                                          },
                                          parent: item,
                                          type: 'receivable',
                                        });
                                        setSubEntryDetailOpen(true);
                                      }}
                                      title={
                                        isRecon
                                          ? 'Nhấn để xem chi tiết chứng từ đối soát'
                                          : isReturn
                                            ? 'Nhấn để xem chi tiết giảm trừ công nợ hàng trả về'
                                            : 'Nhấn để xem chi tiết và đối soát phiếu thu'
                                      }
                                      style={{
                                        backgroundColor: '#f8fafc',
                                        borderBottom: '1px solid #e2e8f0',
                                        cursor: 'pointer',
                                        transition: 'background-color 0.15s ease',
                                      }}
                                      onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                      onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                                    >
                                      {/* Cột Khách hàng: Thụt lề 36px đúng bằng cấp độ của đơn hàng DBH */}
                                      <td style={{ padding: '8px 14px 8px 36px' }}>
                                        <div style={{ fontWeight: 600, color: '#1e293b', fontSize: '0.8125rem', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                          <span
                                            style={{
                                              ...badgeStyle,
                                              padding: '1px 6px',
                                              borderRadius: '4px',
                                              fontSize: '0.6875rem',
                                              fontWeight: 700,
                                            }}
                                          >
                                            {badgeLabel}
                                          </span>
                                          <span style={{ color: codeColor, fontWeight: 700 }}>{payCode}</span>
                                          <span style={{ color: '#cbd5e1' }}>|</span>
                                          <span style={{ color: '#64748b', fontSize: '0.75rem', fontWeight: 400 }}>
                                            {pay.time || '08:30'} • {pay.date}
                                          </span>
                                          <span style={{ color: isReturn ? '#b45309' : '#64748b', fontSize: '0.75rem', fontStyle: 'italic', fontWeight: 400 }}>
                                            ({pay.method || (isRecon ? 'Đối soát công nợ' : isReturn ? 'Cấn trừ hàng trả lại' : 'Chuyển khoản')})
                                          </span>
                                        </div>
                                        <div style={{ fontSize: '0.75rem', color: '#475569', marginTop: '2px', fontWeight: 500 }}>
                                          {(() => {
                                            const rawDesc =
                                              pay.title ||
                                              pay.note ||
                                              (isRecon
                                                ? `Chứng từ đối soát công nợ ${payCode}`
                                                : isReturn
                                                  ? `Giảm trừ công nợ do trả lại hàng theo ${payCode}`
                                                  : `Thu nợ khách hàng - ${item.customerName}`);
                                            if (
                                              !isRecon &&
                                              !isReturn &&
                                              /^Thu\s+tiền\s+khách\s+hàng\s*[-–—]\s*(Công\s+nợ\s+(tự\s+động\s+)?phát\s+sinh\s+từ\s+đơn(\s+(bán\s+)?hàng)?|Xuất\s+bán\s+hàng\s+theo\s+đơn(\s+hàng)?)\s+[A-Z0-9-]+$/i.test(
                                                String(rawDesc).trim()
                                              )
                                            ) {
                                              return `Thu nợ khách hàng - ${item.customerName}`;
                                            }
                                            return rawDesc;
                                          })()}
                                        </div>
                                      </td>

                                      {/* Cột Số tiền gốc: để trống hoặc — */}
                                      <td className="hidden sm:table-cell" style={{ padding: '8px 14px', textAlign: 'right', color: '#94a3b8' }}>
                                        —
                                      </td>

                                      {/* Cột Đã thanh toán: Hiển thị số tiền đã thu / giảm trừ / chênh lệch đối soát */}
                                      <td
                                        className="hidden sm:table-cell"
                                        style={{
                                          padding: '8px 14px',
                                          textAlign: 'right',
                                          fontWeight: 700,
                                          color: amountColor,
                                          fontSize: '0.8125rem',
                                          whiteSpace: 'nowrap',
                                        }}
                                      >
                                        {amountText}
                                      </td>

                                      {/* Cột Ngày thực hiện */}
                                      <td
                                        className="hidden sm:table-cell"
                                        style={{
                                          padding: '8px 14px',
                                          textAlign: 'center',
                                          color: '#475569',
                                          fontWeight: 600,
                                          fontSize: '0.8125rem',
                                          whiteSpace: 'nowrap',
                                        }}
                                      >
                                        {pay.date
                                          ? (String(pay.date).includes(' ') ? String(pay.date).split(' ').pop() : String(pay.date))
                                          : '—'}
                                      </td>

                                      {/* Cột Còn lại */}
                                      <td style={{ padding: '8px 14px', textAlign: 'right', color: '#94a3b8', whiteSpace: 'nowrap' }}>
                                        <span className="hidden sm:inline">—</span>
                                        <span className={`sm:hidden font-bold ${isReturn ? 'text-amber-600' : payAmt < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                                          {amountText}
                                        </span>
                                      </td>

                                      {/* Cột Thao tác: Nút in phiếu thu / chứng từ giảm trừ A4 */}
                                      <td style={{ padding: '8px 8px', textAlign: 'center' }}>
                                        <button
                                          type="button"
                                          title={isReturn ? 'Xem chứng từ giảm trừ công nợ A4' : 'Xem và in phiếu thu A4'}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setReceiptToPrint({
                                              code: pay.code || pay.receiptCode || (isReturn ? 'BBGT-20261109' : 'PT-20261004'),
                                              date: pay.date || item.createdAt || '09/11/2026',
                                              customerName: item.customerName,
                                              customerAddress: pay.payerAddress || item.customerAddress || '',
                                              amount: pay.amount,
                                              reason: (() => {
                                                const rawReason =
                                                  pay.title ||
                                                  pay.note ||
                                                  (isReturn
                                                    ? `Giảm trừ công nợ do trả lại hàng theo ${payCode}`
                                                    : `Thu nợ khách hàng - ${item.customerName}`);
                                                if (
                                                  !isRecon &&
                                                  !isReturn &&
                                                  /^Thu\s+tiền\s+khách\s+hàng\s*[-–—]\s*(Công\s+nợ\s+(tự\s+động\s+)?phát\s+sinh\s+từ\s+đơn(\s+(bán\s+)?hàng)?|Xuất\s+bán\s+hàng\s+theo\s+đơn(\s+hàng)?)\s+[A-Z0-9-]+$/i.test(
                                                    String(rawReason).trim()
                                                  )
                                                ) {
                                                  return `Thu nợ khách hàng - ${item.customerName}`;
                                                }
                                                return rawReason;
                                              })(),
                                              contractCode: item.code,
                                              stageTitle: pay.parentEntryTitle || item.customerName,
                                              paymentMethod: pay.method || (isReturn ? 'Cấn trừ hàng trả lại' : 'Chuyển khoản'),
                                              debitAccount: isReturn ? '5212' : pay.debitAccount || (isBankTransfer ? '1121' : '1111'),
                                              creditAccount: pay.creditAccount || '131',
                                              notes: isReturn
                                                ? 'Hồ sơ hàng trả lại (ERR)'
                                                : [
                                                    pay.bankAccount ? `TK: ${pay.bankAccount}` : '',
                                                    pay.bankRef ? `Số GD/UNC: ${pay.bankRef}` : '',
                                                    pay.originalDocsCount ? `Kèm theo: ${pay.originalDocsCount}` : '',
                                                    pay.note || pay.title,
                                                  ].filter(Boolean).join(' | ') || (isBankTransfer ? 'Giấy báo Có ngân hàng' : '01 Chứng từ gốc'),
                                              creator: getLoggedInUserName(activeUser) || 'Kế toán thanh toán',
                                              accountant: pay.accountant || 'Kế toán trưởng',
                                              cashier: isReturn || isBankTransfer ? '' : 'Thủ quỹ',
                                              director: 'Lê Công Vụ',
                                            });
                                            setIsPrintReceiptModalOpen(true);
                                          }}
                                          onMouseEnter={(e) => {
                                            e.currentTarget.style.backgroundColor = isReturn ? '#fef3c7' : '#dbeafe';
                                            e.currentTarget.style.borderColor = isReturn ? '#fde68a' : '#93c5fd';
                                          }}
                                          onMouseLeave={(e) => {
                                            e.currentTarget.style.backgroundColor = isReturn ? '#fffbeb' : '#eff6ff';
                                            e.currentTarget.style.borderColor = isReturn ? '#fde68a' : '#bfdbfe';
                                          }}
                                          style={{
                                            width: '24px',
                                            height: '24px',
                                            borderRadius: '4px',
                                            border: `1px solid ${isReturn ? '#fde68a' : '#bfdbfe'}`,
                                            backgroundColor: isReturn ? '#fffbeb' : '#eff6ff',
                                            color: isReturn ? '#d97706' : '#2563eb',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            cursor: 'pointer',
                                            padding: 0,
                                            transition: 'all 0.15s ease',
                                          }}
                                        >
                                          <Printer size={12} />
                                        </button>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </React.Fragment>
                            );
                          })()}
                        </React.Fragment>
                      );
                    }

                    // ── DÒNG BƯỚC 2: CÔNG NỢ PHẢI TRẢ (ĐỒNG BỘ CẤU TRÚC BƯỚC 1, TÊN MÀU ĐỎ ĐẬM) ──
                    if (currentStep === 2) {
                      const item = row as PayableItem;
                      const isExpanded = statusFilter !== 'all' ? true : expandedSupplierId === item.id;
                      return (
                        <React.Fragment key={`pay-row-${item.id}`}>
                          <tr
                            onClick={() => toggleExpandSupplier(item.id)}
                            style={{
                              borderBottom: isExpanded ? 'none' : '1px solid #f1f5f9',
                              transition: 'background-color 0.15s ease',
                              cursor: 'pointer',
                              backgroundColor: isExpanded ? '#f8fafc' : 'transparent',
                            }}
                            onMouseEnter={(e) => {
                              if (!isExpanded) e.currentTarget.style.backgroundColor = '#f8fafc';
                            }}
                            onMouseLeave={(e) => {
                              if (!isExpanded) e.currentTarget.style.backgroundColor = 'transparent';
                            }}
                          >
                            {/* Cột 1: Nhà cung cấp / Đơn vị vận chuyển */}
                            <td style={{ padding: '7px 12px' }}>
                              {(() => {
                                const isTransporter = item.partnerType === 'transporter' || item.code?.startsWith('CNVC') || item.poCode?.startsWith('VC');
                                const hasEntries = Boolean(item.entries && item.entries.length > 0);
                                return (
                                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                                    {hasEntries ? (
                                      <button
                                        type="button"
                                        title={isExpanded ? 'Thu gọn' : (isTransporter ? 'Xem danh sách vận đơn' : 'Xem danh sách đơn mua hàng (PO)')}
                                        onClick={(e) => toggleExpandSupplier(item.id, e)}
                                        style={{
                                          background: 'none',
                                          border: 'none',
                                          padding: '2px',
                                          cursor: 'pointer',
                                          color: '#64748b',
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                          borderRadius: '4px',
                                          marginTop: '1px',
                                          flexShrink: 0,
                                        }}
                                      >
                                        {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                      </button>
                                    ) : (
                                      <div style={{ width: '18px', height: '18px', flexShrink: 0 }} />
                                    )}
                                    <div>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                        <span
                                          style={{
                                            fontWeight: 800,
                                            color: isTransporter ? '#1d4ed8' : '#b91c1c',
                                            fontSize: '0.8125rem',
                                            letterSpacing: '0.01em',
                                            lineHeight: 1.25,
                                          }}
                                        >
                                          {formatFullPartnerName(item.supplierName)}
                                        </span>
                                        {isTransporter ? (
                                          <span
                                            style={{
                                              display: 'inline-flex',
                                              alignItems: 'center',
                                              gap: '3px',
                                              fontSize: '0.6563rem',
                                              fontWeight: 700,
                                              padding: '1px 6px',
                                              borderRadius: '4px',
                                              backgroundColor: '#eff6ff',
                                              color: '#1d4ed8',
                                              border: '1px solid #bfdbfe',
                                            }}
                                          >
                                            <Truck size={10} /> ĐV Vận chuyển
                                          </span>
                                        ) : (
                                          <span
                                            style={{
                                              display: 'inline-flex',
                                              alignItems: 'center',
                                              gap: '3px',
                                              fontSize: '0.6563rem',
                                              fontWeight: 700,
                                              padding: '1px 6px',
                                              borderRadius: '4px',
                                              backgroundColor: '#f8fafc',
                                              color: '#475569',
                                              border: '1px solid #e2e8f0',
                                            }}
                                          >
                                            <Building size={10} /> Nhà cung cấp
                                          </span>
                                        )}
                                      </div>
                                      <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '1px' }}>
                                        {item.supplierAddress}
                                      </div>
                                      <div className="sm:hidden text-[11px] text-slate-500 mt-1">
                                        Tổng: <span className="font-semibold text-slate-700">{formatNumberGroup(item.totalAmount)}</span> • Đã trả: <span className="font-semibold text-emerald-600">{formatNumberGroup(item.paidAmount)}</span>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })()}
                            </td>

                            {/* Cột 2: Tổng tiền đơn */}
                            <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: '#0f172a', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                              {formatNumberGroup(item.totalAmount)}
                            </td>

                            {/* Cột 3: Đã thanh toán */}
                            <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: '#059669', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                              {formatNumberGroup(item.paidAmount)}
                            </td>

                            {/* Cột 4: Hạn thanh toán (Không ghi hạn thanh toán ở mục chính) */}
                            <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'center' }}>
                            </td>

                            {/* Cột 5: Còn lại */}
                            <td style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 800, color: item.remainingAmount > 0 ? '#dc2626' : '#059669', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                              {formatNumberGroup(item.remainingAmount)}
                            </td>

                            {/* Cột 6: Droplist cuối dòng */}
                            <td style={{ padding: '7px 8px', textAlign: 'center', position: 'relative' }} onClick={(e) => e.stopPropagation()}>
                              {(() => {
                                const itemRemaining = Number(item.remainingAmount !== undefined ? item.remainingAmount : (item.totalAmount - (item.paidAmount || 0))) || 0;
                                const isPayableZero = itemRemaining <= 0 || item.status === 'completed';

                                return (
                                  <>
                                    <button
                                      type="button"
                                      title="Tùy chọn thao tác"
                                      onClick={(e) => handleToggleRowMenu(item.id, e)}
                                      style={{
                                        background: activeRowMenuId === item.id ? '#f1f5f9' : 'transparent',
                                        border: '1px solid',
                                        borderColor: activeRowMenuId === item.id ? '#cbd5e1' : 'transparent',
                                        borderRadius: '6px',
                                        width: '28px',
                                        height: '28px',
                                        padding: 0,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        cursor: 'pointer',
                                        color: '#475569',
                                      }}
                                    >
                                      <ThreeDotsVertical size={14} />
                                    </button>

                                    {activeRowMenuId === item.id &&
                                      createPortal(
                                        <div
                                          onClick={(e) => e.stopPropagation()}
                                          style={{
                                            position: 'fixed',
                                            right: `${rowMenuPos.right}px`,
                                            ...(rowMenuPos.top !== undefined ? { top: `${rowMenuPos.top}px` } : {}),
                                            ...(rowMenuPos.bottom !== undefined ? { bottom: `${rowMenuPos.bottom}px` } : {}),
                                            maxHeight: `${rowMenuPos.maxHeight}px`,
                                            minWidth: '205px',
                                            backgroundColor: '#ffffff',
                                            borderRadius: '8px',
                                            border: '1px solid #cbd5e1',
                                            boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.18)',
                                            zIndex: 9999,
                                            overflowY: 'auto',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            textAlign: 'left',
                                          }}
                                        >
                                          {/* 1. Tạo yêu cầu chi tiền (Khoá khi đã hết nợ) */}
                                        <button
                                          type="button"
                                          disabled={isPayableZero}
                                          onClick={() => {
                                            if (isPayableZero) return;
                                            setActiveRowMenuId(null);
                                            handleOpenPayablePaymentModal(item);
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: isPayableZero ? '#94a3b8' : '#334155',
                                            cursor: isPayableZero ? 'not-allowed' : 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                            opacity: isPayableZero ? 0.5 : 1,
                                          }}
                                          onMouseEnter={(e) => {
                                            if (!isPayableZero) e.currentTarget.style.backgroundColor = '#f1f5f9';
                                          }}
                                          onMouseLeave={(e) => {
                                            if (!isPayableZero) e.currentTarget.style.backgroundColor = 'transparent';
                                          }}
                                        >
                                          <CashCoin size={14} style={{ color: isPayableZero ? '#cbd5e1' : '#64748b' }} />
                                          <span>Tạo yêu cầu chi tiền</span>
                                        </button>

                                        {/* 2. Chi tiền ứng trước */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            handleOpenPayableAdvanceModal(item);
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#334155',
                                            cursor: 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <Wallet2 size={14} style={{ color: '#64748b' }} />
                                          <span>Tạo yêu cầu ứng trước</span>
                                        </button>

                                        <div style={{ borderTop: '1px solid #e2e8f0', margin: '2px 0' }} />

                                        {/* 2b. Chiết khấu thương mại / Giảm giá hàng mua từ NCC (TK 632 / 156 / 1521) */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            setDebtAdjustmentState({
                                              isOpen: true,
                                              mode: 'payable',
                                              initialType: 'trade_discount',
                                              target: {
                                                id: item.id,
                                                code: item.code,
                                                partnerName: item.supplierName,
                                                subtitle: item.poCode ? `Đơn mua: ${item.poCode}` : undefined,
                                                totalAmount: Number(item.totalAmount) || 0,
                                                paidAmount: Number(item.paidAmount) || 0,
                                                remainingAmount: Number(item.remainingAmount) || 0,
                                              },
                                            });
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#334155',
                                            cursor: 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                            whiteSpace: 'nowrap',
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <Percent size={14} style={{ color: '#059669' }} />
                                          <span>Chiết khấu TM / Giảm giá mua</span>
                                        </button>

                                        {/* 2c. Thưởng doanh số / Chiết khấu thanh toán từ NCC (TK 711 / 515) */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            setDebtAdjustmentState({
                                              isOpen: true,
                                              mode: 'payable',
                                              initialType: 'supplier_bonus',
                                              target: {
                                                id: item.id,
                                                code: item.code,
                                                partnerName: item.supplierName,
                                                subtitle: item.poCode ? `Đơn mua: ${item.poCode}` : undefined,
                                                totalAmount: Number(item.totalAmount) || 0,
                                                paidAmount: Number(item.paidAmount) || 0,
                                                remainingAmount: Number(item.remainingAmount) || 0,
                                              },
                                            });
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#334155',
                                            cursor: 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                            whiteSpace: 'nowrap',
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <Gift size={14} style={{ color: '#2563eb' }} />
                                          <span>Thưởng NCC / CK thanh toán</span>
                                        </button>

                                        {/* 2d. Giảm trừ hàng lỗi / Trả lại hàng mua (TK 156 / 1521) */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            setDebtAdjustmentState({
                                              isOpen: true,
                                              mode: 'payable',
                                              initialType: 'return_deduction',
                                              target: {
                                                id: item.id,
                                                code: item.code,
                                                partnerName: item.supplierName,
                                                subtitle: item.poCode ? `Đơn mua: ${item.poCode}` : undefined,
                                                totalAmount: Number(item.totalAmount) || 0,
                                                paidAmount: Number(item.paidAmount) || 0,
                                                remainingAmount: Number(item.remainingAmount) || 0,
                                              },
                                            });
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#334155',
                                            cursor: 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                            whiteSpace: 'nowrap',
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <DashCircle size={14} style={{ color: '#d97706' }} />
                                          <span>Giảm trừ hàng lỗi / Trả hàng</span>
                                        </button>

                                        <div style={{ borderTop: '1px solid #e2e8f0', margin: '2px 0' }} />

                                        {/* 2. Đối chiếu công nợ */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            handleOpenPayableReconciliation(item);
                                          }}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#334155',
                                            cursor: 'pointer',
                                            width: '100%',
                                            textAlign: 'left',
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <FileEarmarkCheck size={14} style={{ color: '#64748b' }} />
                                          <span>Đối chiếu công nợ</span>
                                        </button>

                                        {/* 3. Đề nghị thanh toán (Đã khóa chức năng) */}
                                        {/* 3. Đề nghị thanh toán (Đã khóa) */}
                                        <button
                                          type="button"
                                          disabled
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '9px 14px',
                                            background: 'none',
                                            border: 'none',
                                            fontSize: '0.8125rem',
                                            fontWeight: 500,
                                            color: '#94a3b8',
                                            cursor: 'not-allowed',
                                            width: '100%',
                                            textAlign: 'left',
                                            opacity: 0.5,
                                          }}
                                        >
                                          <Send size={14} style={{ color: '#94a3b8' }} />
                                          <span>Đề nghị thanh toán</span>
                                        </button>

                                        {/* Đường phân cách rõ nét phía trên chức năng Chỉnh sửa thông tin */}
                                        <div style={{ height: '1px', backgroundColor: '#e2e8f0', margin: '4px 0' }} />

                                        {/* 4. Chỉnh sửa thông tin */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            setEditingItem(item);
                                            setIsOffcanvasOpen(true);
                                          }}
                                          style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 14px', background: 'none', border: 'none', fontSize: '0.8125rem', fontWeight: 500, color: '#334155', cursor: 'pointer', width: '100%', textAlign: 'left' }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <Pencil size={13} style={{ color: '#64748b' }} />
                                          <span>Chỉnh sửa thông tin</span>
                                        </button>

                                        {/* 5. Xoá khoản nợ */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveRowMenuId(null);
                                            setItemToDelete(item);
                                            setConfirmDeleteOpen(true);
                                          }}
                                          style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 14px', background: 'none', border: 'none', fontSize: '0.8125rem', fontWeight: 500, color: '#334155', cursor: 'pointer', width: '100%', textAlign: 'left' }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                          <Trash3 size={13} style={{ color: '#64748b' }} />
                                          <span>Xoá khoản nợ</span>
                                        </button>
                                      </div>,
                                        document.body
                                      )}
                                  </>
                                );
                              })()}
                            </td>
                          </tr>

                          {/* Danh sách các phiếu phát sinh công nợ con khi mở rộng (Đồng bộ Bước 1) */}
                          {isExpanded &&
                            (item.entries || [])
                              .filter((entry) => {
                                if (statusFilter === 'all') return true;
                                if (statusFilter === 'completed') {
                                  const isStageDone = (entry.remainingAmount !== undefined ? entry.remainingAmount : (entry.totalAmount - (entry.paidAmount || 0))) <= 0;
                                  return isStageDone || entry.status === 'completed';
                                }
                                if (statusFilter === 'pending') {
                                  return entry.status === 'pending';
                                }
                                if (statusFilter === 'due_soon') {
                                  return entry.status === 'due_soon';
                                }
                                if (statusFilter === 'overdue') {
                                  return entry.status === 'overdue';
                                }
                                return entry.status === statusFilter;
                              })
                              .map((entry) => {
                                const isTransporter =
                                  item.partnerType === 'transporter' ||
                                  item.code?.startsWith('CNVC') ||
                                  item.poCode?.startsWith('VC');
                                const isReconciliation =
                                  (entry as any).isReconciliation ||
                                  (entry as any).type === 'reconciliation' ||
                                  (entry as any).voucherType === 'reconciliation' ||
                                  String(entry.code || '').startsWith('DS-');
                                const isDeduction = !isReconciliation && (
                                  (entry as any).isDeduction ||
                                  (entry as any).type === 'deduction' ||
                                  (entry as any).voucherType === 'deduction' ||
                                  String(entry.code || '').startsWith('NCC-DED-') ||
                                  String(entry.title || '').toLowerCase().includes('cấn trừ công nợ') ||
                                  String(entry.title || '').toLowerCase().includes('khấu trừ công nợ') ||
                                  String(entry.title || '').toLowerCase().includes('giảm trừ công nợ')
                                );
                                const isPayment = !isReconciliation && !isDeduction && !entry.code?.startsWith('DH-') && !entry.code?.startsWith('PO-') && !entry.code?.startsWith('VD-') && (
                                  entry.code?.startsWith('PC-') ||
                                  entry.code?.startsWith('UNC-') ||
                                  entry.statusLabel === 'Đã chi tiền' ||
                                  (entry as any).type === 'payment' ||
                                  (entry as any).voucherType === 'payment' ||
                                  String(entry.title || '').toLowerCase().includes('ứng trước') ||
                                  String(entry.title || '').toLowerCase().includes('chi tiền')
                                );
                                const isOpeningBalance =
                                  String(entry.code || '').toLowerCase().includes('dư nợ đầu kỳ') ||
                                  String(entry.title || '').toLowerCase().includes('nợ cũ chuyển sang');
                                const isPurchaseOrder = !isPayment && !isDeduction && !isReconciliation && !isOpeningBalance && (
                                  isTransporter ||
                                  String(entry.code || '').startsWith('DH-') ||
                                  String(entry.code || '').startsWith('PO-') ||
                                  String(entry.code || '').startsWith('VD-') ||
                                  String(entry.code || '').startsWith('DBH-') ||
                                  String(entry.title || '').toLowerCase().includes('đơn mua hàng') ||
                                  String(entry.title || '').toLowerCase().includes('vận chuyển')
                                );
                                const isCreditActivity = isPayment || isDeduction || isReconciliation;
                                const rawPaidVal = Number(entry.paidAmount ?? entry.totalAmount) || 0;
                                const custName = (entry as any).customerName || '';
                                const custAddr = (entry as any).customerAddress || '';
                                const rawTitleClean = formatDebtDetailTitle(entry.title || (entry as any).note, entry, item.supplierName);
                                const baseEntryTitle = isTransporter
                                  ? rawTitleClean
                                    .replace(/đơn mua hàng/gi, 'đơn hàng')
                                    .split(' • Khách hàng:')[0]
                                    .trim()
                                  : rawTitleClean;

                                return (
                                  <tr
                                    key={entry.id}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedSubEntry({ entry, parent: item, type: 'payable' });
                                      setSubEntryDetailOpen(true);
                                    }}
                                    title={
                                      isReconciliation
                                        ? 'Nhấn để xem chi tiết chứng từ đối soát'
                                        : isDeduction
                                          ? 'Nhấn để xem chi tiết khấu trừ công nợ hàng lỗi'
                                          : isPayment
                                            ? 'Nhấn để xem chi tiết phiếu chi'
                                            : 'Nhấn để xem chi tiết khoản nợ'
                                    }
                                    style={{
                                      backgroundColor: '#f8fafc',
                                      borderBottom: '1px solid #f1f5f9',
                                      cursor: 'pointer',
                                      transition: 'background-color 0.15s ease',
                                    }}
                                    onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                    onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                                  >
                                    {/* Cột Nhà cung cấp: Có badge Phiếu chi / Khấu trừ công nợ / Đối soát / Mua hàng vào đầu dòng */}
                                    <td style={{ padding: '6px 14px 6px 36px' }}>
                                      <div style={{ fontWeight: 500, color: '#334155', fontSize: '0.8125rem', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                        {isReconciliation && (
                                          <span
                                            style={{
                                              backgroundColor: '#f5f3ff',
                                              color: '#6d28d9',
                                              border: '1px solid #ddd6fe',
                                              padding: '1px 6px',
                                              borderRadius: '4px',
                                              fontSize: '0.6875rem',
                                              fontWeight: 700,
                                            }}
                                          >
                                            Đối soát
                                          </span>
                                        )}
                                        {isDeduction && (
                                          <span
                                            style={{
                                              backgroundColor: '#fef3c7',
                                              color: '#b45309',
                                              border: '1px solid #fde68a',
                                              padding: '1px 6px',
                                              borderRadius: '4px',
                                              fontSize: '0.6875rem',
                                              fontWeight: 700,
                                            }}
                                          >
                                            Khấu trừ công nợ
                                          </span>
                                        )}
                                        {isPayment && (
                                          <span
                                            style={{
                                              backgroundColor: '#dcfce7',
                                              color: '#15803d',
                                              border: '1px solid #86efac',
                                              padding: '1px 6px',
                                              borderRadius: '4px',
                                              fontSize: '0.6875rem',
                                              fontWeight: 700,
                                            }}
                                          >
                                            Phiếu chi
                                          </span>
                                        )}
                                        {isPurchaseOrder && (
                                          <span
                                            style={{
                                              backgroundColor: '#eff6ff',
                                              color: '#1d4ed8',
                                              border: '1px solid #bfdbfe',
                                              padding: '1px 6px',
                                              borderRadius: '4px',
                                              fontSize: '0.6875rem',
                                              fontWeight: 700,
                                            }}
                                          >
                                            {isTransporter ? 'Chuyển hàng' : 'Mua hàng'}
                                          </span>
                                        )}
                                        <span
                                          style={{
                                            color: isReconciliation ? '#6d28d9' : isDeduction ? '#b45309' : isPayment ? '#0369a1' : '#334155',
                                            fontWeight: isCreditActivity ? 700 : 500,
                                          }}
                                        >
                                          {entry.code}
                                        </span>
                                        <span style={{ color: '#cbd5e1' }}>|</span>
                                        <span style={{ color: '#64748b', fontSize: '0.75rem', fontWeight: 400 }}>
                                          {entry.time || '09:00'} • {entry.date}
                                        </span>
                                        {isCreditActivity && ((entry as any).paymentMethod || isDeduction) && (
                                          <span style={{ color: isDeduction ? '#b45309' : '#64748b', fontSize: '0.75rem', fontStyle: 'italic', fontWeight: 400 }}>
                                            ({isDeduction ? 'Cấn trừ hàng lỗi' : (entry as any).paymentMethod})
                                          </span>
                                        )}
                                      </div>
                                      <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '2px', fontWeight: 400, display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                        <span>{baseEntryTitle}</span>
                                        {showOrderExtras && (entry as any).priceBreakdown && (() => {
                                          const bd = (entry as any).priceBreakdown;
                                          return (
                                            <div
                                              style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                flexWrap: 'wrap',
                                                gap: '8px',
                                                width: '100%',
                                                marginTop: '3px',
                                                padding: '3px 8px',
                                                borderRadius: '5px',
                                                backgroundColor: 'rgba(14, 165, 233, 0.06)',
                                                border: '1px solid rgba(14, 165, 233, 0.2)',
                                                fontSize: '0.71875rem',
                                                color: '#334155',
                                              }}
                                            >
                                              <span>Tiền hàng: <strong>{formatNumberGroup(bd.grossAmount)} đ</strong></span>
                                              {bd.discountAmount > 0 && (
                                                <span style={{ color: '#059669' }}>
                                                  • CK NCC{bd.discountPct > 0 ? ` ${bd.discountPct}%` : ''}: <strong>-{formatNumberGroup(bd.discountAmount)} đ</strong>
                                                </span>
                                              )}
                                              {bd.vatAmount > 0 && (
                                                <span style={{ color: '#0369a1' }}>
                                                  • VAT{bd.vatRate > 0 ? ` ${bd.vatRate}%` : ''}: <strong>+{formatNumberGroup(bd.vatAmount)} đ</strong>
                                                </span>
                                              )}
                                              {bd.shippingFee > 0 && (
                                                <span style={{ color: '#b45309' }}>
                                                  • Cước VC: <strong>+{formatNumberGroup(bd.shippingFee)} đ</strong>
                                                </span>
                                              )}
                                            </div>
                                          );
                                        })()}
                                        {isTransporter && !isCreditActivity && !isOpeningBalance && (custName || custAddr) && (
                                          <>
                                            <span style={{ color: '#cbd5e1' }}>•</span>
                                            <span style={{ color: '#334155', fontWeight: 600 }}>
                                              Khách hàng: {custName || 'Khách lẻ'}
                                            </span>
                                            {custAddr && (
                                              <span style={{ color: '#64748b' }}>
                                                — Địa chỉ: {custAddr}
                                              </span>
                                            )}
                                          </>
                                        )}
                                      </div>
                                    </td>

                                    {/* Cột Tổng tiền đơn: font thường không đậm */}
                                    <td className="hidden sm:table-cell" style={{ padding: '6px 14px', textAlign: 'right', fontWeight: 400, color: '#334155', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                                      {isCreditActivity ? '—' : formatNumberGroup(entry.totalAmount)}
                                    </td>

                                    {/* Cột Đã thanh toán: phân biệt màu xanh (Phiếu chi) và cam (Khấu trừ công nợ) */}
                                    <td
                                      className="hidden sm:table-cell"
                                      style={{
                                        padding: '6px 14px',
                                        textAlign: 'right',
                                        fontWeight: isCreditActivity ? 700 : 400,
                                        color: isDeduction
                                          ? '#d97706'
                                          : isReconciliation && rawPaidVal < 0
                                            ? '#dc2626'
                                            : '#059669',
                                        fontSize: '0.8125rem',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {isReconciliation
                                        ? `${rawPaidVal >= 0 ? '+' : '-'}${formatNumberGroup(Math.abs(rawPaidVal))}`
                                        : isDeduction
                                          ? `-${formatNumberGroup(Math.abs(entry.paidAmount || entry.totalAmount))}`
                                          : isPayment
                                            ? `+${formatNumberGroup(entry.paidAmount || entry.totalAmount)}`
                                            : formatNumberGroup(entry.paidAmount)}
                                    </td>

                                    {/* Cột Ngày thực hiện / Trạng thái */}
                                    <td
                                      className="hidden sm:table-cell"
                                      style={{
                                        padding: '6px 14px',
                                        textAlign: 'center',
                                        fontWeight: isCreditActivity ? 600 : 400,
                                        color: isReconciliation ? '#6d28d9' : isDeduction ? '#d97706' : isPayment ? '#059669' : '#475569',
                                        fontSize: '0.8125rem',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {isReconciliation ? 'Đối soát' : isDeduction ? 'Khấu trừ' : isPayment ? 'Đã chi' : (entry.dueDate || '—')}
                                    </td>

                                    {/* Cột Còn lại */}
                                    <td style={{ padding: '6px 14px', textAlign: 'right', fontWeight: 400, color: isCreditActivity ? '#94a3b8' : (entry.remainingAmount > 0 ? '#dc2626' : '#059669'), fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                                      {isCreditActivity ? '—' : formatNumberGroup(entry.remainingAmount)}
                                    </td>

                                    {/* Cột Thao tác: Nút in phiếu chi / chứng từ khấu trừ A4 */}
                                    <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                                      {isPayment || isDeduction ? (
                                        <button
                                          type="button"
                                          title={isDeduction ? 'Xem và in chứng từ khấu trừ công nợ A4' : 'Xem và in phiếu chi A4'}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            const isTransporter = item.partnerType === 'transporter' || item.code?.startsWith('CNVC');
                                            const generatedExpense: ExpenseItem = {
                                              id: entry.id || `${isDeduction ? 'KT' : 'PC'}-${Date.now()}`,
                                              code: entry.code,
                                              title: entry.title,
                                              category: isTransporter ? 'sales' : 'production',
                                              categoryLabel: isDeduction
                                                ? 'Khấu trừ công nợ hàng lỗi NCC (TK 331)'
                                                : isTransporter
                                                  ? 'Chi phí vận chuyển, logistics (TK 641)'
                                                  : 'Chi thanh toán NCC linh kiện sen vòi (TK 331)',
                                              amount: entry.paidAmount || entry.totalAmount,
                                              department: isTransporter ? 'Phòng Kho vận và logistics' : 'Phòng Mua hàng và cung ứng',
                                              spendDate: entry.date,
                                              spender: (entry as any).receiverName || item.supplierName,
                                              status: 'approved',
                                              statusLabel: isDeduction ? 'Đã khấu trừ công nợ' : 'Đã hoàn tất thanh toán',
                                              notes: isDeduction
                                                ? `Chứng từ khấu trừ công nợ hàng lỗi đối tác ${item.supplierName}`
                                                : `Chứng từ chi tiền đối tác ${item.supplierName}`,
                                              debitAccount: (entry as any).debitAccount || (isTransporter ? '3312' : '331'),
                                              debitAccountName: isTransporter ? 'Phải trả ĐV vận chuyển' : 'Phải trả cho người bán',
                                              creditAccount: isDeduction
                                                ? '152'
                                                : (entry as any).creditAccount || ((entry as any).paymentMethod === 'Tiền mặt' ? '1111' : '1121'),
                                              creditAccountName: isDeduction
                                                ? 'Giảm trừ hàng mua / Nguyên vật liệu lỗi'
                                                : (entry as any).paymentMethod === 'Tiền mặt'
                                                  ? 'Tiền mặt tại quỹ (VND)'
                                                  : 'Tiền gửi ngân hàng (VND)',
                                            };
                                            setVoucherToPrint(generatedExpense);
                                            setIsPrintVoucherModalOpen(true);
                                          }}
                                          style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            width: '28px',
                                            height: '28px',
                                            borderRadius: '6px',
                                            backgroundColor: isDeduction ? '#fffbeb' : '#eff6ff',
                                            border: `1px solid ${isDeduction ? '#fde68a' : '#bfdbfe'}`,
                                            color: isDeduction ? '#d97706' : '#1d4ed8',
                                            cursor: 'pointer',
                                            transition: 'all 0.15s ease',
                                          }}
                                          onMouseEnter={(e) => {
                                            e.currentTarget.style.backgroundColor = isDeduction ? '#fef3c7' : '#dbeafe';
                                            e.currentTarget.style.borderColor = isDeduction ? '#fde68a' : '#93c5fd';
                                          }}
                                          onMouseLeave={(e) => {
                                            e.currentTarget.style.backgroundColor = isDeduction ? '#fffbeb' : '#eff6ff';
                                            e.currentTarget.style.borderColor = isDeduction ? '#fde68a' : '#bfdbfe';
                                          }}
                                        >
                                          <Printer size={13} />
                                        </button>
                                      ) : null}
                                    </td>
                                  </tr>
                                );
                              })}
                        </React.Fragment>
                      );
                    }

                    // ── DÒNG BƯỚC 3: NỢ VAY NGÂN HÀNG & BCTC TT200 ──
                    if (currentStep === 3) {
                      const item = row as LoanItem;
                      const facilityColorMap: Record<string, { bg: string; color: string; border: string }> = {
                        working_capital: { bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
                        term_loan: { bg: '#f5f3ff', color: '#6d28d9', border: '#ddd6fe' },
                        guarantee: { bg: '#fffbeb', color: '#b45309', border: '#fde68a' },
                        letter_of_credit: { bg: '#fef3c7', color: '#92400e', border: '#fcd34d' },
                        overdraft: { bg: '#fdf2f8', color: '#be185d', border: '#fbcfe8' },
                      };
                      const facilityStyle = facilityColorMap[item.facilityType] || facilityColorMap.working_capital;

                      return (
                        <tr
                          key={`loan-row-${item.id}`}
                          onClick={() => {
                            setEditingItem(item);
                            setIsOffcanvasOpen(true);
                          }}
                          style={{
                            borderBottom: '1px solid #f1f5f9',
                            transition: 'background-color 0.15s ease',
                            cursor: 'pointer',
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                        >
                          {/* Cột 1: Ngân hàng và Hợp đồng tín dụng */}
                          <td style={{ padding: '7px 12px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <span style={{ fontWeight: 800, color: '#0369a1', fontSize: '0.8125rem' }}>
                                {item.bankName}
                              </span>
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  fontSize: '0.6875rem',
                                  fontWeight: 700,
                                  padding: '2px 7px',
                                  borderRadius: '4px',
                                  backgroundColor: facilityStyle.bg,
                                  color: facilityStyle.color,
                                  border: `1px solid ${facilityStyle.border}`,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {item.facilityLabel || 'Vay vốn lưu động'}
                              </span>
                              {item.bankAccountNumber && (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    fontSize: '0.6875rem',
                                    color: '#475569',
                                    backgroundColor: '#f1f5f9',
                                    padding: '2px 7px',
                                    borderRadius: '4px',
                                    border: '1px solid #e2e8f0',
                                    whiteSpace: 'nowrap',
                                  }}
                                  title={`Tài khoản trích nợ: ${item.bankAccountNumber}`}
                                >
                                  <span>Tài khoản trích nợ: <strong style={{ color: '#0f172a' }}>{item.bankAccountNumber}</strong></span>
                                </span>
                              )}
                            </div>
                            {item.loanType && (
                              <div
                                title={item.loanType}
                                style={{
                                  fontSize: '0.75rem',
                                  color: '#64748b',
                                  marginTop: '1px',
                                  lineHeight: 1.4,
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                              >
                                {item.loanType}
                              </div>
                            )}
                            {/* Tóm tắt hiển thị trên màn hình điện thoại */}
                            <div className="sm:hidden mt-1.5 space-y-0.5 text-[11.5px]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-600">Hạn mức: <strong className="text-slate-900">{formatNumberGroup(item.loanLimit)} đ</strong></span>
                                <span className="font-bold text-rose-600">Dư nợ: {formatNumberGroup(item.remainingPrincipal)} đ</span>
                              </div>
                              <div className="flex items-center justify-between gap-2 text-slate-500">
                                <span>Lãi: <strong className="text-slate-700">{item.interestRate}</strong> (~{formatNumberGroup(item.monthlyInterestEst)} đ/th)</span>
                                <span>Đáo hạn: <strong className="text-slate-700">{item.maturityDate}</strong></span>
                              </div>
                            </div>
                          </td>

                          {/* Cột 2: Kỳ hạn & Trạng thái */}
                          <td className="hidden sm:table-cell" style={{ padding: '7px 12px', width: '160px', whiteSpace: 'nowrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '3px', whiteSpace: 'nowrap' }}>
                              {renderStatusBadge(item.status, item.statusLabel)}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: '#64748b', whiteSpace: 'nowrap' }}>
                              Đáo hạn: <span style={{ fontWeight: 600, color: '#334155' }}>{item.maturityDate}</span>
                            </div>
                          </td>

                          {/* Cột 3: Hạn mức và Dư nợ gốc */}
                          <td className="hidden sm:table-cell" style={{ padding: '7px 12px', textAlign: 'right', width: '200px', whiteSpace: 'nowrap' }}>
                            <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.8125rem' }}>
                              {formatNumberGroup(item.loanLimit)} đ
                            </div>
                            <div style={{ fontSize: '0.75rem', fontWeight: 700, color: item.remainingPrincipal > 0 ? '#dc2626' : '#059669', marginTop: '1px' }}>
                              Dư nợ: {formatNumberGroup(item.remainingPrincipal)} đ
                            </div>
                            <div style={{ fontSize: '0.6875rem', color: '#059669', fontWeight: 600, marginTop: '1px' }}>
                              Đã trả: {formatNumberGroup(item.paidPrincipal)} đ
                            </div>
                          </td>

                          {/* Cột 4: Lãi suất và Lãi dự kiến */}
                          <td className="hidden sm:table-cell" style={{ padding: '7px 12px', width: '220px', whiteSpace: 'nowrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}>
                              <span style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.8125rem' }}>
                                {item.interestRate}
                              </span>
                              <span
                                style={{
                                  fontSize: '0.65rem',
                                  fontWeight: 700,
                                  padding: '1px 5px',
                                  borderRadius: '3px',
                                  backgroundColor: item.interestType === 'fixed' ? '#f1f5f9' : '#ecfdf5',
                                  color: item.interestType === 'fixed' ? '#475569' : '#047857',
                                  border: `1px solid ${item.interestType === 'fixed' ? '#e2e8f0' : '#a7f3d0'}`,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {item.interestType === 'fixed' ? 'Cố định' : 'Thả nổi'}
                              </span>
                            </div>
                            <div style={{ fontSize: '0.75rem', color: '#334155', fontWeight: 600, marginTop: '2px', whiteSpace: 'nowrap' }}>
                              Lãi ước tính: <span style={{ color: '#0284c7' }}>~{formatNumberGroup(item.monthlyInterestEst)} đ/th</span>
                            </div>
                            <div style={{ fontSize: '0.6875rem', color: '#64748b', marginTop: '1px', whiteSpace: 'nowrap' }}>
                              Chốt lãi ngày {item.interestPaymentDay || 25} hàng tháng
                            </div>
                          </td>

                          {/* Cột 6: Thao tác */}
                          <td style={{ padding: '7px 8px', textAlign: 'center', position: 'relative' }} onClick={(e) => e.stopPropagation()}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <button
                                type="button"
                                title="Tùy chọn thao tác"
                                onClick={(e) => handleToggleRowMenu(item.id, e)}
                                style={{
                                  background: activeRowMenuId === item.id ? '#f1f5f9' : 'transparent',
                                  border: '1px solid',
                                  borderColor: activeRowMenuId === item.id ? '#cbd5e1' : 'transparent',
                                  borderRadius: '6px',
                                  width: '28px',
                                  height: '28px',
                                  padding: 0,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  cursor: 'pointer',
                                  color: '#475569',
                                }}
                              >
                                <ThreeDotsVertical size={14} />
                              </button>
                            </div>

                            {activeRowMenuId === item.id &&
                              createPortal(
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  style={{
                                    position: 'fixed',
                                    right: `${rowMenuPos.right}px`,
                                    ...(rowMenuPos.top !== undefined ? { top: `${rowMenuPos.top}px` } : {}),
                                    ...(rowMenuPos.bottom !== undefined ? { bottom: `${rowMenuPos.bottom}px` } : {}),
                                    maxHeight: `${rowMenuPos.maxHeight}px`,
                                    minWidth: '175px',
                                    backgroundColor: '#ffffff',
                                    borderRadius: '8px',
                                    border: '1px solid #cbd5e1',
                                    boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.18)',
                                    zIndex: 9999,
                                    overflowY: 'auto',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    textAlign: 'left',
                                  }}
                                >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveRowMenuId(null);
                                    handleOpenDrawdownModal(item);
                                  }}
                                  style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 14px', background: 'none', border: 'none', fontSize: '0.8125rem', fontWeight: 500, color: '#334155', cursor: 'pointer', width: '100%', textAlign: 'left' }}
                                  onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                  onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                >
                                  <Receipt size={13} style={{ color: '#0284c7' }} />
                                  <span>Khế ước nhận nợ</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveRowMenuId(null);
                                    setEditingItem(item);
                                    setIsOffcanvasOpen(true);
                                  }}
                                  style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 14px', background: 'none', border: 'none', fontSize: '0.8125rem', fontWeight: 500, color: '#334155', cursor: 'pointer', width: '100%', textAlign: 'left' }}
                                  onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                                  onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                >
                                  <Pencil size={13} style={{ color: '#64748b' }} />
                                  <span>Chỉnh sửa thông tin</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveRowMenuId(null);
                                    setItemToDelete(item);
                                    setConfirmDeleteOpen(true);
                                  }}
                                  style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 14px', background: 'none', border: 'none', fontSize: '0.8125rem', fontWeight: 500, color: '#dc2626', cursor: 'pointer', width: '100%', textAlign: 'left' }}
                                  onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#fef2f2')}
                                  onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                >
                                  <Trash3 size={13} style={{ color: '#dc2626' }} />
                                  <span>Xoá hợp đồng vay</span>
                                </button>
                              </div>,
                                document.body
                              )}
                          </td>
                        </tr>
                      );
                    }

                    return null;
                  })
                )}
              </>
            )}
          </tbody>
        </table>
      </div>

      {/* ── 3. PAGINATION PHÂN TRANG (CHUẨN LIỀN MẠCH, KHÔNG BỌC THẺ CARD THỪA) ── */}
      <div
        className="pagination-container"
        style={{
          marginTop: 'auto',
          flexShrink: 0,
          borderTop: '1px solid var(--border-subtle)',
          backgroundColor: 'var(--bg-surface-1)',
        }}
      >
        <Pagination
          currentPage={currentPage}
          totalItems={currentListLength}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={(newSize) => {
            setPageSize(newSize);
            setCurrentPage(1);
          }}
          pageSizeOptions={[5, 10, 20, 50]}
        />
      </div>

      {/* ── 4. OFFCANVAS THÊM HOẶC CHỈNH SỬA DỮ LIỆU GỌN GÀNG (CHUẨN 400PX) ── */}
      <Offcanvas
        isOpen={isOffcanvasOpen}
        onClose={() => setIsOffcanvasOpen(false)}
        closeOnBackdropClick={false}
        icon={
          currentStep === 3 ? (
            <Bank size={22} style={{ color: '#0284c7' }} />
          ) : currentStep === 1 ? (
            <FileEarmarkText size={22} style={{ color: '#0284c7' }} />
          ) : currentStep === 2 ? (
            <FileEarmarkCheck size={22} style={{ color: '#059669' }} />
          ) : (
            <CashCoin size={22} style={{ color: '#d97706' }} />
          )
        }
        title={
          editingItem
            ? currentStep === 4
              ? 'Chỉnh sửa phiếu chi'
              : currentStep === 3
                ? 'Chỉnh sửa hợp đồng vay'
                : 'Chỉnh sửa thông tin'
            : currentStep === 4
              ? 'Lập phiếu chi'
              : createButtonText
        }
        description={
          currentStep === 4
            ? 'Khai báo chi phí và ghi sổ kép tự động vào Sổ nhật ký chung'
            : currentStep === 3
              ? 'Khai báo hạn mức tín dụng, lãi suất và tài sản thế chấp'
              : currentStep === 1
                ? 'Theo dõi chi tiết công nợ phải thu của khách hàng'
                : 'Theo dõi chi tiết công nợ phải trả nhà cung cấp'
        }
        width="400px"
        confirmText={editingItem ? 'Lưu thay đổi' : currentStep === 4 ? 'Lập phiếu chi' : 'Tạo mới'}
        cancelText="Huỷ"
        isSubmitting={isSavingOffcanvas}
        onConfirm={handleSaveOffcanvas}
        onCancel={() => setIsOffcanvasOpen(false)}
        footerLeft={
          currentStep === 4 ? (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '0.8125rem',
                fontWeight: 600,
                color: '#334155',
                cursor: 'pointer',
                userSelect: 'none',
              }}
              title="Tự động mở cửa sổ xem trước và in ấn A4 sau khi lưu"
            >
              <input
                type="checkbox"
                checked={isPrintPaymentVoucherChecked}
                onChange={(e) => setIsPrintPaymentVoucherChecked(e.target.checked)}
                style={{
                  width: '15px',
                  height: '15px',
                  cursor: 'pointer',
                  accentColor: '#0284c7',
                }}
              />
              <Printer size={15} style={{ color: '#0284c7' }} />
              <span>In phiếu chi</span>
            </label>
          ) : undefined
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {currentStep !== 4 && (
            <div>
              <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                Mã quản lý:
              </label>
              <Input
                type="text"
                placeholder="Hệ thống tự sinh mã nếu để trống"
                value={formCode}
                onChange={(e) => setFormCode(e.target.value)}
                style={{ marginBottom: 0 }}
              />
            </div>
          )}

          {currentStep === 3 ? (
            <>
              <div>
                <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                  Ngân hàng hoặc tổ chức tín dụng:
                </label>
                <Input
                  type="text"
                  placeholder="Ví dụ: Vietcombank, BIDV, MBBank, VietinBank..."
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  style={{ marginBottom: 0 }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                  Số hợp đồng tín dụng:
                </label>
                <Input
                  type="text"
                  placeholder="Ví dụ: HDTD-2026-VCB-01..."
                  value={formContractCode}
                  onChange={(e) => setFormContractCode(e.target.value)}
                  style={{ marginBottom: 0 }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                    Hình thức tín dụng:
                  </label>
                  <select
                    className="form-input"
                    value={formFacilityType}
                    onChange={(e) => setFormFacilityType(e.target.value)}
                    style={{ width: '100%', marginBottom: 0 }}
                  >
                    <option value="working_capital">Vốn lưu động hạn mức</option>
                    <option value="term_loan">Vay trung dài hạn TSCĐ</option>
                    <option value="guarantee">Hạn mức bảo lãnh</option>
                    <option value="letter_of_credit">Thư tín dụng (L/C)</option>
                    <option value="overdraft">Hạn mức thấu chi</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                    Kỳ hạn BCTC:
                  </label>
                  <select
                    className="form-input"
                    value={formTermType}
                    onChange={(e) => setFormTermType(e.target.value)}
                    style={{ width: '100%', marginBottom: 0 }}
                  >
                    <option value="short_term">Ngắn hạn (Mã 320)</option>
                    <option value="long_term">Dài hạn (Mã 338)</option>
                  </select>
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                  Hạn mức cấp tín dụng:
                </label>
                <Input
                  type="text"
                  placeholder="Nhập số tiền VNĐ"
                  value={formAmount ? formatNumberGroup(formAmount) : ''}
                  onChange={(e) => setFormAmount(e.target.value.replace(/\D/g, ''))}
                  rightIcon={<span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>đ</span>}
                  style={{ marginBottom: 0 }}
                />
              </div>

              {formTermType === 'long_term' && (
                <div style={{ backgroundColor: '#fff7ed', padding: '10px', borderRadius: '6px', border: '1px solid #fed7aa' }}>
                  <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, color: '#9a3412', marginBottom: '3px' }}>
                    Nợ dài hạn đến hạn trả trong vòng 12 tháng:
                  </label>
                  <Input
                    type="text"
                    placeholder="Số tiền đến hạn trả trong 12T..."
                    value={formDueWithin12m ? formatNumberGroup(formDueWithin12m) : ''}
                    onChange={(e) => setFormDueWithin12m(e.target.value.replace(/\D/g, ''))}
                    rightIcon={<span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>đ</span>}
                    style={{ marginBottom: 0, backgroundColor: '#ffffff' }}
                  />
                  <span style={{ fontSize: '0.6875rem', color: '#c2410c', marginTop: '3px', display: 'block' }}>
                    * Phần nợ này sẽ tự động kết chuyển vào chỉ tiêu 320 trên Bảng CĐKT B01-DN.
                  </span>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                    Lãi suất (%/năm):
                  </label>
                  <Input
                    type="text"
                    placeholder="7.5"
                    value={formInterestRateVal}
                    onChange={(e) => setFormInterestRateVal(e.target.value)}
                    rightIcon={<span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>%</span>}
                    style={{ marginBottom: 0 }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                    Cơ chế lãi suất:
                  </label>
                  <select
                    className="form-input"
                    value={formInterestType}
                    onChange={(e) => setFormInterestType(e.target.value)}
                    style={{ width: '100%', marginBottom: 0 }}
                  >
                    <option value="floating">Lãi suất thả nổi</option>
                    <option value="fixed">Lãi suất cố định</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                    Ngày chốt lãi tháng:
                  </label>
                  <Input
                    type="text"
                    placeholder="25"
                    value={formInterestPaymentDay}
                    onChange={(e) => setFormInterestPaymentDay(e.target.value)}
                    style={{ marginBottom: 0 }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                    Ngày đáo hạn HĐ:
                  </label>
                  <Input
                    type="text"
                    placeholder="dd/mm/yyyy"
                    value={formDueDate}
                    onChange={(e) => setFormDueDate(e.target.value)}
                    style={{ marginBottom: 0 }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                  Tài sản đảm bảo / Thế chấp:
                </label>
                {dbFixedAssets.length > 0 && (
                  <select
                    className="form-input"
                    style={{ width: '100%', marginBottom: '6px' }}
                    onChange={(e) => {
                      const sel = dbFixedAssets.find((a) => a.id === e.target.value);
                      if (sel) {
                        setFormCollateralName(`${sel.name} (${sel.code})`);
                        setFormCollateralValue(String(sel.originalPrice || ''));
                      }
                    }}
                  >
                    <option value="">-- Chọn nhanh từ danh mục TSCĐ ({dbFixedAssets.length} tài sản) --</option>
                    {dbFixedAssets.map((fa) => (
                      <option key={fa.id} value={fa.id}>
                        {fa.name} (Nguyên giá: {formatNumberGroup(fa.originalPrice)} đ)
                      </option>
                    ))}
                  </select>
                )}
                <Input
                  type="text"
                  placeholder="Mô tả tài sản thế chấp hoặc tín chấp..."
                  value={formCollateralName}
                  onChange={(e) => setFormCollateralName(e.target.value)}
                  style={{ marginBottom: '6px' }}
                />
                <Input
                  type="text"
                  placeholder="Giá trị định giá tài sản đảm bảo (VNĐ)"
                  value={formCollateralValue ? formatNumberGroup(formCollateralValue) : ''}
                  onChange={(e) => setFormCollateralValue(e.target.value.replace(/\D/g, ''))}
                  rightIcon={<span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>đ</span>}
                  style={{ marginBottom: 0 }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                  Tài khoản ngân hàng trích nợ:
                </label>
                {dbCashAssets.length > 0 && (
                  <select
                    className="form-input"
                    style={{ width: '100%', marginBottom: '6px' }}
                    onChange={(e) => {
                      const sel = dbCashAssets.find((c) => c.accountNumber === e.target.value);
                      if (sel) {
                        setFormBankAccountNumber(sel.accountNumber);
                      }
                    }}
                  >
                    <option value="">-- Chọn tài khoản ngân hàng trích nợ Seajong --</option>
                    {dbCashAssets.filter(c => c.accountNumber).map((ca) => (
                      <option key={ca.id} value={ca.accountNumber}>
                        {ca.bankName} - TK: {ca.accountNumber} ({ca.name})
                      </option>
                    ))}
                  </select>
                )}
                <Input
                  type="text"
                  placeholder="Số tài khoản ngân hàng trích nợ..."
                  value={formBankAccountNumber}
                  onChange={(e) => setFormBankAccountNumber(e.target.value)}
                  style={{ marginBottom: 0 }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                  Mục đích vay vốn:
                </label>
                <Input
                  type="text"
                  placeholder="Ví dụ: Vay bổ sung vốn lưu động nhập khẩu thiết bị vệ sinh Seajong..."
                  value={formLoanType}
                  onChange={(e) => setFormLoanType(e.target.value)}
                  style={{ marginBottom: 0 }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px' }}>
                  Ghi chú điều kiện cấp tín dụng:
                </label>
                <textarea
                  className="form-input"
                  rows={2}
                  placeholder="Nhập điều kiện giải ngân, cam kết duy trì số dư..."
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  style={{ width: '100%', resize: 'vertical' }}
                />
              </div>
            </>
          ) : (
            <>
              {currentStep === 1 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {/* Tóm tắt công nợ hiện tại khi chỉnh sửa */}
                  {editingItem && (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(3, 1fr)',
                        gap: '8px',
                        padding: '10px',
                        borderRadius: '8px',
                        backgroundColor: '#f8fafc',
                        border: '1px solid #e2e8f0',
                        textAlign: 'center',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '0.625rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                          TỔNG NỢ
                        </div>
                        <div style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#0f172a', marginTop: '2px' }}>
                          {formatNumberGroup(editingItem.contractValue)}đ
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: '0.625rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                          ĐÃ THANH TOÁN
                        </div>
                        <div style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#059669', marginTop: '2px' }}>
                          {formatNumberGroup(editingItem.paidAmount)}đ
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: '0.625rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                          CÒN PHẢI THU
                        </div>
                        <div style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#dc2626', marginTop: '2px' }}>
                          {formatNumberGroup(editingItem.remainingAmount)}đ
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Thông tin khách hàng */}
                  <div>
                    <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px', color: '#334155' }}>
                      Tên khách hàng:
                    </label>
                    <Input
                      type="text"
                      placeholder="Tên khách hàng chi tiết..."
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      style={{ marginBottom: 0 }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px', color: '#334155' }}>
                      Địa chỉ khách hàng:
                    </label>
                    <Input
                      type="text"
                      placeholder="Nhập địa chỉ..."
                      value={formAddress}
                      onChange={(e) => setFormAddress(e.target.value)}
                      style={{ marginBottom: 0 }}
                    />
                  </div>

                  {/* Khối Điều chỉnh dư nợ đầu kỳ */}
                  <div
                    style={{
                      padding: '12px',
                      borderRadius: '8px',
                      backgroundColor: '#f0f9ff',
                      border: '1px solid #bae6fd',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0369a1', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                      Điều chỉnh dư nợ đầu kỳ
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                        Số dư nợ đầu kỳ (VNĐ):
                      </label>
                      <Input
                        type="text"
                        placeholder="0"
                        value={formatMoneyInput(formOpeningBalance)}
                        onChange={(e) => setFormOpeningBalance(e.target.value.replace(/\D/g, ''))}
                        rightIcon={<span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>đ</span>}
                        style={{ marginBottom: 0, fontWeight: 700, fontSize: '0.9375rem', color: '#0f172a', backgroundColor: '#ffffff' }}
                      />
                      <div style={{ fontSize: '0.7188rem', color: '#64748b', fontStyle: 'italic', marginTop: '4px', lineHeight: 1.3 }}>
                        Bằng chữ: {convertNumberToVietnameseWords(Number(formOpeningBalance.replace(/\D/g, '')) || 0)}
                      </div>
                      {editingItem && (Number(formOpeningBalance.replace(/\D/g, '')) || 0) !== originalOpeningBalance && (
                        <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#0369a1', marginTop: '6px' }}>
                          Còn phải thu sau điều chỉnh:{' '}
                          <span style={{ color: '#dc2626' }}>
                            {formatNumberGroup(
                              Math.max(
                                0,
                                (Number(editingItem.remainingAmount) || 0) +
                                  ((Number(formOpeningBalance.replace(/\D/g, '')) || 0) - originalOpeningBalance)
                              )
                            )}đ
                          </span>
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                          Ngày chốt dư nợ:
                        </label>
                        <DatePicker
                          value={toIsoForDatePicker(formOpeningDate)}
                          onChange={(iso) => {
                            const formatted = fromIsoDatePicker(iso, false);
                            if (formatted) setFormOpeningDate(formatted);
                          }}
                          placeholder="Chọn ngày..."
                          style={{ width: '100%' }}
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                          Hạn thanh toán:
                        </label>
                        <DatePicker
                          value={toIsoForDatePicker(formDueDate)}
                          onChange={(iso) => {
                            const formatted = fromIsoDatePicker(iso, false);
                            if (formatted) setFormDueDate(formatted);
                          }}
                          placeholder="Chọn hạn..."
                          style={{ width: '100%' }}
                        />
                      </div>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                        Diễn giải dư nợ đầu kỳ:
                      </label>
                      <Input
                        type="text"
                        placeholder="Dư nợ đầu kỳ kết chuyển"
                        value={formOpeningNote}
                        onChange={(e) => setFormOpeningNote(e.target.value)}
                        style={{ marginBottom: 0, backgroundColor: '#ffffff' }}
                      />
                    </div>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px', color: '#334155' }}>
                      Ghi chú thêm:
                    </label>
                    <textarea
                      className="form-input"
                      rows={2}
                      placeholder="Nhập ghi chú công nợ..."
                      value={formNotes}
                      onChange={(e) => setFormNotes(e.target.value)}
                      style={{ width: '100%', resize: 'vertical' }}
                    />
                  </div>
                </div>
              ) : currentStep === 4 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {/* 1. LOẠI NGHIỆP VỤ CHI (DÙNG COMPONENT INPUT CÓ DANH SÁCH GỢI Ý SUGGESTIONINPUT) */}
                  <div>
                    <SuggestionInput
                      label="Loại nghiệp vụ chi"
                      required
                      value={formExpenseOpName}
                      onChange={(val) => {
                        handleExpenseOpTypeChange(val);
                      }}
                      onSelectSuggestion={(item) => {
                        if (item.id) {
                          handleExpenseOpTypeChange(item.id);
                        } else {
                          handleExpenseOpTypeChange(item.value);
                        }
                      }}
                      suggestions={expenseSuggestions}
                      placeholder="Gõ tìm kiếm (ví dụ: vật liệu, tiếp khách, sửa chữa, lãi vay...)"
                      emptyMessage="Không tìm thấy nghiệp vụ phù hợp"
                      containerStyle={{ marginBottom: 0 }}
                      inputStyle={{ fontWeight: 600, color: '#0369a1' }}
                    />
                  </div>

                  {/* CHỌN HỢP ĐỒNG VAY NẾU LÀ TRẢ LÃI */}
                  {formExpenseOpType === 'financial_interest' && (
                    <div style={{ padding: '10px 12px', backgroundColor: '#f0fdf4', borderRadius: '8px', border: '1px solid #bbf7d0' }}>
                      <Select
                        label="Chọn hợp đồng vay ngân hàng đang có dư nợ"
                        value={formSelectedLoanId}
                        onChange={(e) => handleSelectLoanForInterest(e.target.value)}
                        options={[
                          { value: '', label: '-- Chọn hợp đồng tín dụng ngân hàng --' },
                          ...loans.filter((l) => l.remainingPrincipal > 0).map((l) => ({
                            value: l.id,
                            label: `${l.bankName} (Dư nợ: ${(l.remainingPrincipal / 1e9).toFixed(1)} tỷ - Lãi ước tính: ${formatNumberGroup(l.monthlyInterestEst)} đồng)`,
                          })),
                        ]}
                        style={{ marginBottom: 0 }}
                      />
                    </div>
                  )}

                  {/* 2. CARD ĐỊNH KHOẢN KẾ TOÁN (ÁP DỤNG COMPONENT SELECT, TÁCH 2 DÒNG RIÊNG) */}
                  <div
                    style={{
                      padding: '10px 12px',
                      backgroundColor: '#f8fafc',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '4px' }}>
                      <span style={{ fontSize: '0.71875rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.02em', color: '#475569' }}>
                        Định khoản Sổ nhật ký chung
                      </span>
                      <span
                        style={{
                          fontSize: '0.6875rem',
                          fontWeight: 700,
                          backgroundColor: '#e0f2fe',
                          color: '#0284c7',
                          padding: '2px 7px',
                          borderRadius: '6px',
                          border: '1px solid #bae6fd',
                        }}
                      >
                        Nợ TK {formDebitAccount} / Có TK {formCreditAccount}
                      </span>
                    </div>

                    {/* Dòng 1: Tài khoản NỢ (Áp dụng component Select) */}
                    <div>
                      <Select
                        label="Tài khoản NỢ"
                        required
                        value={formDebitAccount}
                        onChange={(e) => {
                          const acc = STANDARD_DEBIT_ACCOUNTS.find((a) => a.code === e.target.value);
                          setFormDebitAccount(e.target.value);
                          if (acc) setFormDebitAccountName(acc.name);
                        }}
                        options={STANDARD_DEBIT_ACCOUNTS.map((acc) => ({
                          value: acc.code,
                          label: acc.name,
                        }))}
                        style={{ marginBottom: 0 }}
                      />
                    </div>

                    {/* Dòng 2: Tài khoản CÓ (Áp dụng component Select) */}
                    <div>
                      <Select
                        label="Tài khoản CÓ"
                        required
                        value={formCreditAccount}
                        onChange={(e) => {
                          const acc = STANDARD_CREDIT_ACCOUNTS.find((a) => a.code === e.target.value);
                          setFormCreditAccount(e.target.value);
                          if (acc) setFormCreditAccountName(acc.name);
                        }}
                        options={STANDARD_CREDIT_ACCOUNTS.map((acc) => ({
                          value: acc.code,
                          label: acc.name,
                        }))}
                        style={{ marginBottom: 0 }}
                      />
                    </div>
                  </div>

                  {/* 3. SỐ TIỀN & NGÀY CHI TIỀN (ÁP DỤNG COMPONENT INPUT, ĐƠN VỊ ĐỒNG) */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '8px' }}>
                    <div>
                      <Input
                        label="Số tiền"
                        required
                        type="text"
                        placeholder="0"
                        value={formAmount ? formatNumberGroup(formAmount) : ''}
                        onChange={(e) => {
                          const raw = e.target.value.replace(/\D/g, '');
                          setFormAmount(raw);
                        }}
                        rightIcon={<span style={{ fontSize: '0.8125rem', fontWeight: 600, color: '#64748b' }}>đồng</span>}
                        style={{ marginBottom: 0, fontWeight: 700, color: '#b91c1c' }}
                      />
                    </div>

                    <div>
                      <Input
                        label="Ngày chi tiền"
                        type="text"
                        placeholder="dd/mm/yyyy"
                        value={formDueDate}
                        onChange={(e) => setFormDueDate(e.target.value)}
                        style={{ marginBottom: 0 }}
                      />
                    </div>
                  </div>
                  {Number(String(formAmount).replace(/\D/g, '')) > 0 && (
                    <div style={{ fontSize: '0.71875rem', fontStyle: 'italic', color: '#0369a1', marginTop: '-6px' }}>
                      Bằng chữ: {convertNumberToVietnameseWords(Number(String(formAmount).replace(/\D/g, '')))}
                    </div>
                  )}

                  {/* 4. NGƯỜI CHI (ÁP DỤNG COMPONENT EMPLOYEESELECT) */}
                  <div>
                    <EmployeeSelect
                      label="Người chi"
                      multiple={false}
                      placeholder="Chọn hoặc tìm người chi tiền..."
                      searchPlaceholder="Tìm theo tên, chức vụ..."
                      value={formSpender}
                      onChange={(val) => {
                        setFormSpender(val);
                      }}
                      style={{ marginBottom: 0 }}
                    />
                  </div>

                  {/* 5. NGƯỜI ĐỀ XUẤT (ÁP DỤNG COMPONENT EMPLOYEESELECT) */}
                  <div>
                    <EmployeeSelect
                      label="Người đề xuất"
                      multiple={false}
                      placeholder="Chọn người đề xuất..."
                      searchPlaceholder="Tìm theo tên, phòng ban..."
                      value={formProposer}
                      onChange={(val, selectedEmps) => {
                        setFormProposer(val);
                        if (selectedEmps && selectedEmps.length > 0 && selectedEmps[0].department) {
                          setFormExpenseDepartment(selectedEmps[0].department);
                        }
                      }}
                      style={{ marginBottom: 0 }}
                    />
                  </div>

                  {/* 6. CHỨNG TỪ KÈM THEO */}
                  <div>
                    <label className="form-label" style={{ display: 'block', fontSize: '0.8125rem', fontWeight: 600, marginBottom: '3px' }}>
                      Chứng từ kèm theo
                    </label>
                    <textarea
                      className="form-input form-control"
                      rows={2}
                      placeholder="Kèm theo hóa đơn GTGT, biên bản giao nhận, lệnh chuyển tiền..."
                      value={formNotes}
                      onChange={(e) => setFormNotes(e.target.value)}
                      style={{ width: '100%', resize: 'vertical' }}
                    />
                  </div>

                  {/* 7. NỘI DUNG / DIỄN GIẢI KHOẢN CHI (CHUYỂN XUỐNG CUỐI CÙNG, DÙNG COMPONENT INPUT) */}
                  <div>
                    <Input
                      label="Nội dung / Diễn giải khoản chi"
                      required
                      type="text"
                      placeholder="Ví dụ: Mua nguyên vật liệu trực tiếp sản xuất cửa..."
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      style={{ marginBottom: 0 }}
                    />
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {/* Tóm tắt công nợ phải trả hiện tại khi chỉnh sửa */}
                  {currentStep === 2 && editingItem && (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(3, 1fr)',
                        gap: '8px',
                        padding: '10px',
                        borderRadius: '8px',
                        backgroundColor: '#fffbeb',
                        border: '1px solid #fde68a',
                        textAlign: 'center',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '0.625rem', fontWeight: 700, color: '#92400e', textTransform: 'uppercase' }}>
                          TỔNG ĐƠN
                        </div>
                        <div style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#0f172a', marginTop: '2px' }}>
                          {formatNumberGroup(editingItem.totalAmount)}đ
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: '0.625rem', fontWeight: 700, color: '#92400e', textTransform: 'uppercase' }}>
                          ĐÃ CHI TRẢ
                        </div>
                        <div style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#059669', marginTop: '2px' }}>
                          {formatNumberGroup(editingItem.paidAmount)}đ
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: '0.625rem', fontWeight: 700, color: '#92400e', textTransform: 'uppercase' }}>
                          CÒN PHẢI TRẢ
                        </div>
                        <div style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#dc2626', marginTop: '2px' }}>
                          {formatNumberGroup(editingItem.remainingAmount)}đ
                        </div>
                      </div>
                    </div>
                  )}

                  {currentStep === 2 && (
                    <div>
                      <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '6px' }}>
                        Phân loại đối tác phải trả:
                      </label>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                        <button
                          type="button"
                          onClick={() => setFormPartnerType('supplier')}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '6px',
                            padding: '8px 12px',
                            borderRadius: '6px',
                            border: formPartnerType === 'supplier' ? '2px solid #b91c1c' : '1px solid #cbd5e1',
                            backgroundColor: formPartnerType === 'supplier' ? '#fef2f2' : '#ffffff',
                            color: formPartnerType === 'supplier' ? '#b91c1c' : '#475569',
                            fontWeight: 700,
                            fontSize: '0.8125rem',
                            cursor: 'pointer',
                          }}
                        >
                          <Building size={14} /> Nhà cung cấp
                        </button>
                        <button
                          type="button"
                          onClick={() => setFormPartnerType('transporter')}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '6px',
                            padding: '8px 12px',
                            borderRadius: '6px',
                            border: formPartnerType === 'transporter' ? '2px solid #1d4ed8' : '1px solid #cbd5e1',
                            backgroundColor: formPartnerType === 'transporter' ? '#eff6ff' : '#ffffff',
                            color: formPartnerType === 'transporter' ? '#1d4ed8' : '#475569',
                            fontWeight: 700,
                            fontSize: '0.8125rem',
                            cursor: 'pointer',
                          }}
                        >
                          <Truck size={14} /> Đơn vị vận chuyển
                        </button>
                      </div>
                    </div>
                  )}

                  <div>
                    <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px', color: '#334155' }}>
                      {formPartnerType === 'transporter' ? 'Tên đơn vị vận chuyển:' : 'Tên nhà cung cấp:'}
                    </label>
                    <Input
                      type="text"
                      placeholder={
                        formPartnerType === 'transporter'
                          ? 'Ví dụ: Viettel Post, GHTK, Vận tải Á Châu...'
                          : 'Ví dụ: Nhà cung cấp thiết bị vệ sinh, phụ kiện sen vòi...'
                      }
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      style={{ marginBottom: 0 }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px', color: '#334155' }}>
                      {formPartnerType === 'transporter' ? 'Địa chỉ bến bãi / HUB ĐVVC:' : 'Địa chỉ nhà cung cấp:'}
                    </label>
                    <Input
                      type="text"
                      placeholder={
                        formPartnerType === 'transporter'
                          ? 'Bến bãi trung chuyển hoặc địa chỉ văn phòng ĐVVC...'
                          : 'Nhập địa chỉ...'
                      }
                      value={formAddress}
                      onChange={(e) => setFormAddress(e.target.value)}
                      style={{ marginBottom: 0 }}
                    />
                  </div>

                  {/* Khối Điều chỉnh dư nợ đầu kỳ phải trả */}
                  <div
                    style={{
                      padding: '12px',
                      borderRadius: '8px',
                      backgroundColor: '#f0f9ff',
                      border: '1px solid #bae6fd',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0369a1', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                      Điều chỉnh dư nợ đầu kỳ
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                        Số dư nợ đầu kỳ (VNĐ):
                      </label>
                      <Input
                        type="text"
                        placeholder="0"
                        value={formatMoneyInput(formOpeningBalance)}
                        onChange={(e) => setFormOpeningBalance(e.target.value.replace(/\D/g, ''))}
                        rightIcon={<span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>đ</span>}
                        style={{ marginBottom: 0, fontWeight: 700, fontSize: '0.9375rem', color: '#0f172a', backgroundColor: '#ffffff' }}
                      />
                      <div style={{ fontSize: '0.7188rem', color: '#64748b', fontStyle: 'italic', marginTop: '4px', lineHeight: 1.3 }}>
                        Bằng chữ: {convertNumberToVietnameseWords(Number(formOpeningBalance.replace(/\D/g, '')) || 0)}
                      </div>
                      {editingItem && (Number(formOpeningBalance.replace(/\D/g, '')) || 0) !== originalOpeningBalance && (
                        <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#0369a1', marginTop: '6px' }}>
                          Còn phải trả sau điều chỉnh:{' '}
                          <span style={{ color: '#dc2626' }}>
                            {formatNumberGroup(
                              Math.max(
                                0,
                                (Number(editingItem.remainingAmount) || 0) +
                                  ((Number(formOpeningBalance.replace(/\D/g, '')) || 0) - originalOpeningBalance)
                              )
                            )}đ
                          </span>
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                          Ngày chốt dư nợ:
                        </label>
                        <DatePicker
                          value={toIsoForDatePicker(formOpeningDate)}
                          onChange={(iso) => {
                            const formatted = fromIsoDatePicker(iso, false);
                            if (formatted) setFormOpeningDate(formatted);
                          }}
                          placeholder="Chọn ngày..."
                          style={{ width: '100%' }}
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                          Hạn thanh toán:
                        </label>
                        <DatePicker
                          value={toIsoForDatePicker(formDueDate)}
                          onChange={(iso) => {
                            const formatted = fromIsoDatePicker(iso, false);
                            if (formatted) setFormDueDate(formatted);
                          }}
                          placeholder="Chọn hạn..."
                          style={{ width: '100%' }}
                        />
                      </div>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                        Diễn giải dư nợ đầu kỳ:
                      </label>
                      <Input
                        type="text"
                        placeholder="Dư nợ đầu kỳ kết chuyển"
                        value={formOpeningNote}
                        onChange={(e) => setFormOpeningNote(e.target.value)}
                        style={{ marginBottom: 0, backgroundColor: '#ffffff' }}
                      />
                    </div>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.7813rem', fontWeight: 700, marginBottom: '3px', color: '#334155' }}>
                      Ghi chú thêm:
                    </label>
                    <textarea
                      className="form-input"
                      rows={2}
                      placeholder="Nhập ghi chú hoặc điều kiện thanh toán..."
                      value={formNotes}
                      onChange={(e) => setFormNotes(e.target.value)}
                      style={{ width: '100%', resize: 'vertical' }}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </Offcanvas>

      {/* ── 5. OFFCANVAS GHI NHẬN THANH TOÁN THU NỢ KHÁCH HÀNG (RỘNG 400PX CHUẨN GIAO DIỆN) ── */}
      {selectedReceivableForPayment && (
        <Offcanvas
          isOpen={paymentOffcanvasOpen}
          onClose={() => {
            setPaymentOffcanvasOpen(false);
            setSelectedReceivableForPayment(null);
            setIsAdvancePayment(false);
          }}
          closeOnBackdropClick={false}
          icon={isAdvancePayment ? <Wallet2 size={22} style={{ color: '#059669' }} /> : <CashCoin size={22} style={{ color: '#059669' }} />}
          title={isAdvancePayment ? 'Thu tiền ứng trước của khách hàng' : 'Ghi nhận thanh toán và lập phiếu thu'}
          width="400px"
          position="right"
          bodyStyle={{
            padding: '14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
            overflowY: 'auto',
          }}
          footer={
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', width: '100%' }}>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setPaymentOffcanvasOpen(false);
                  setSelectedReceivableForPayment(null);
                  setIsAdvancePayment(false);
                }}
                style={{ minWidth: '80px' }}
              >
                Hủy
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={handleConfirmPayment}
                style={{
                  minWidth: '140px',
                  fontWeight: 700,
                  backgroundColor: '#0a3a78',
                  borderColor: '#0a3a78',
                }}
              >
                {isAdvancePayment ? 'Xác nhận thu ứng trước' : 'Xác nhận thanh toán'}
              </Button>
            </div>
          }
        >
          {/* KHỐI 1: THÔNG TIN ĐỐI TÁC VÀ CÔNG NỢ */}
          <div style={{ paddingBottom: '14px', borderBottom: '1px solid #e2e8f0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600 }}>Đối tác / Khách hàng</span>
              {isAdvancePayment ? (
                <Badge variant="info">Tiền ứng trước / Đặt cọc</Badge>
              ) : (
                <Badge variant="warning">Còn nợ</Badge>
              )}
            </div>
            <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.9375rem', lineHeight: 1.3 }}>
              {selectedReceivableForPayment.customerName}
            </div>
            <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '4px' }}>
              Mã: <span style={{ fontWeight: 700, color: '#0f172a' }}>{selectedReceivableForPayment.code}</span>
              {selectedReceivableForPayment.customerAddress && (
                <span> • {selectedReceivableForPayment.customerAddress}</span>
              )}
            </div>

            {/* 3 ô chỉ số thống kê */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr 1fr',
                gap: '6px',
                marginTop: '12px',
                padding: '10px 8px',
                backgroundColor: '#f8fafc',
                borderRadius: '8px',
                border: '1px solid #e2e8f0',
                textAlign: 'center',
              }}
            >
              <div>
                <div style={{ fontSize: '0.625rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                  TỔNG NỢ
                </div>
                <div style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#0f172a', marginTop: '2px' }}>
                  {formatNumberGroup(selectedReceivableForPayment.contractValue)}đ
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.625rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                  ĐÃ THANH TOÁN
                </div>
                <div style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#059669', marginTop: '2px' }}>
                  {formatNumberGroup(selectedReceivableForPayment.paidAmount)}đ
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.625rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                  CÒN PHẢI THU
                </div>
                <div style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#dc2626', marginTop: '2px' }}>
                  {formatNumberGroup(selectedReceivableForPayment.remainingAmount)}đ
                </div>
              </div>
            </div>
          </div>

          {/* KHỐI 2: THÔNG TIN KHOẢN NỢ & TIỀN THU */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', paddingBottom: '16px', borderBottom: '1px solid #e2e8f0' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <PlusCircleFill size={14} style={{ color: '#059669' }} />
              <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#059669', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                {isAdvancePayment ? '1. NỘI DUNG ỨNG TRƯỚC VÀ SỐ TIỀN THU' : '1. THÔNG TIN THU NỢ VÀ SỐ TIỀN THU'}
              </span>
            </div>

            {isAdvancePayment && (
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Loại nghiệp vụ
                </label>
                <div
                  style={{
                    padding: '8px 10px',
                    backgroundColor: '#f0fdf4',
                    borderRadius: '6px',
                    border: '1px solid #bbf7d0',
                    fontSize: '0.7813rem',
                    fontWeight: 600,
                    color: '#166534',
                  }}
                >
                  Khách hàng ứng trước tiền mua hàng (Ghi Có TK 131 - Chưa có đơn hàng)
                </div>
              </div>
            )}

            {/* Số tiền thu VND */}
            <div>
              <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                {isAdvancePayment ? 'Số tiền thu ứng trước (VND)' : 'Số tiền thu VND'} <span style={{ color: '#dc2626' }}>*</span>
              </label>
              <Input
                type="text"
                placeholder={isAdvancePayment ? 'Nhập số tiền ứng trước (VD: 10.000.000)' : '0'}
                value={formatMoneyInput(paymentAmountInput)}
                onChange={(e) => setPaymentAmountInput(e.target.value.replace(/\D/g, ''))}
                style={{ marginBottom: 0, fontWeight: 700, fontSize: '0.9375rem', color: '#0f172a' }}
              />
              <div style={{ fontSize: '0.7188rem', color: '#64748b', fontStyle: 'italic', marginTop: '4px', lineHeight: 1.3 }}>
                Bằng chữ: {convertNumberToVietnameseWords(Number(paymentAmountInput) || 0)}
              </div>
            </div>

            {/* Ngày thu và Số phiếu thu */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Ngày hạch toán / lập phiếu
                </label>
                <DatePicker
                  showTime
                  value={toIsoForDatePicker(paymentDate)}
                  onChange={(iso) => {
                    const formatted = fromIsoDatePicker(iso, true);
                    if (formatted) setPaymentDate(formatted);
                    const ymdMatch = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
                    if (ymdMatch) {
                      const nextYmd = `${ymdMatch[1]}${ymdMatch[2]}${ymdMatch[3]}`;
                      setReceiptCodeInput((prev) => prev.replace(/^(PT-)\d{8}(-)/, `$1${nextYmd}$2`));
                    }
                  }}
                  placeholder="Chọn ngày giờ..."
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Số phiếu thu (Mã chứng từ)
                </label>
                <Input
                  type="text"
                  value={receiptCodeInput}
                  onChange={(e) => setReceiptCodeInput(e.target.value)}
                  style={{ marginBottom: 0, fontSize: '0.7813rem' }}
                />
              </div>
            </div>

            {/* Phương thức thanh toán và In phiếu thu */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
              <div style={{ flex: 1 }}>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Phương thức thanh toán
                </label>
                <select
                  className="form-select"
                  value={paymentMethod}
                  onChange={(e) => {
                    const method = e.target.value;
                    setPaymentMethod(method);
                    if (method === 'Tiền mặt') {
                      setPaymentDebitAccount('1111');
                      setPaymentOriginalDocsCount('01 Phiếu thu kiêm BB giao nhận');
                    } else if (method === 'Chuyển khoản') {
                      setPaymentDebitAccount('1121');
                      setPaymentOriginalDocsCount('01 Giấy báo Có ngân hàng / UNC');
                    } else if (method === 'Bù trừ công nợ') {
                      setPaymentDebitAccount('331');
                      setPaymentOriginalDocsCount('01 Biên bản đối trừ công nợ 2 bên');
                    } else if (method === 'Đối trừ / Điều chỉnh công nợ') {
                      setPaymentDebitAccount('811');
                      setPaymentOriginalDocsCount('01 Biên bản đối chiếu & điều chỉnh công nợ');
                    } else if (method === 'Thẻ tín dụng doanh nghiệp') {
                      setPaymentDebitAccount('1121');
                      setPaymentOriginalDocsCount('01 Hóa đơn POS / Cà thẻ');
                    }
                  }}
                  style={{ width: '100%', height: '36px', fontSize: '0.7813rem', borderRadius: '6px', border: '1px solid #cbd5e1', padding: '0 8px' }}
                >
                  <option value="Chuyển khoản">Chuyển khoản ngân hàng (TK 1121)</option>
                  <option value="Tiền mặt">Tiền mặt tại quỹ (TK 1111)</option>
                  <option value="Thẻ tín dụng doanh nghiệp">Thẻ tín dụng doanh nghiệp</option>
                  <option value="Bù trừ công nợ">Bù trừ công nợ 2 chiều (TK 331 - Không qua tiền)</option>
                  <option value="Đối trừ / Điều chỉnh công nợ">Đối trừ / Điều chỉnh sổ sách (Không qua tiền)</option>
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingTop: '20px' }}>
                <label
                  style={{
                    position: 'relative',
                    display: 'inline-block',
                    width: '36px',
                    height: '20px',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={printReceiptChecked}
                    onChange={(e) => setPrintReceiptChecked(e.target.checked)}
                    style={{ opacity: 0, width: 0, height: 0 }}
                  />
                  <span
                    style={{
                      position: 'absolute',
                      cursor: 'pointer',
                      top: 0,
                      left: 0,
                      right: 0,
                      bottom: 0,
                      backgroundColor: printReceiptChecked ? '#0284c7' : '#cbd5e1',
                      borderRadius: '20px',
                      transition: '0.2s',
                    }}
                  >
                    <span
                      style={{
                        position: 'absolute',
                        content: '""',
                        height: '14px',
                        width: '14px',
                        left: printReceiptChecked ? '18px' : '3px',
                        bottom: '3px',
                        backgroundColor: 'white',
                        borderRadius: '50%',
                        transition: '0.2s',
                      }}
                    />
                  </span>
                </label>
                <span style={{ fontSize: '0.75rem', color: '#334155', fontWeight: 600 }}>In phiếu thu</span>
              </div>
            </div>
          </div>

          {/* KHỐI 3: [ĐẶC TRƯNG NGHIỆP VỤ KẾ TOÁN] HẠCH TOÁN ĐỊNH KHOẢN KÉP VAS / TT200 */}
          <div
            style={{
              padding: '12px',
              backgroundColor: '#f0f9ff',
              borderRadius: '8px',
              border: '1px solid #bae6fd',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Receipt size={14} style={{ color: '#0284c7' }} />
              <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0369a1', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                2. ĐỊNH KHOẢN KẾ TOÁN (TT 99/2025/TT-BTC)
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              {/* Tài khoản Nợ */}
              <div>
                <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#0369a1', marginBottom: '3px' }}>
                  Tài khoản Nợ (Debit) <span style={{ color: '#dc2626' }}>*</span>
                </label>
                <select
                  className="form-select"
                  value={paymentDebitAccount}
                  onChange={(e) => setPaymentDebitAccount(e.target.value)}
                  style={{
                    width: '100%',
                    height: '34px',
                    fontSize: '0.7813rem',
                    fontWeight: 700,
                    color: '#0369a1',
                    borderRadius: '6px',
                    border: '1px solid #7dd3fc',
                    backgroundColor: '#ffffff',
                    padding: '0 8px',
                  }}
                >
                  <option value="1121">1121 - Tiền gửi ngân hàng (VND)</option>
                  <option value="1111">1111 - Tiền mặt tại quỹ (VND)</option>
                  <option value="331">331 - Bù trừ phải trả người bán</option>
                  <option value="521">521 - Giảm trừ doanh thu (CKTM / Giảm giá)</option>
                  <option value="811">811 - Chi phí khác (Điều chỉnh / Cân đối sổ)</option>
                  <option value="635">635 - Chi phí tài chính (Lỗ tỷ giá)</option>
                  <option value="1388">1388 - Phải thu khác</option>
                </select>
              </div>

              {/* Tài khoản Có */}
              <div>
                <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#0369a1', marginBottom: '3px' }}>
                  Tài khoản Có (Credit) <span style={{ color: '#dc2626' }}>*</span>
                </label>
                <div
                  style={{
                    height: '34px',
                    display: 'flex',
                    alignItems: 'center',
                    padding: '0 10px',
                    backgroundColor: '#ffffff',
                    border: '1px solid #7dd3fc',
                    borderRadius: '6px',
                    fontSize: '0.7813rem',
                    fontWeight: 700,
                    color: '#0f172a',
                  }}
                >
                  131 - Phải thu khách hàng
                </div>
              </div>
            </div>

            {/* Bút toán tóm tắt */}
            <div
              style={{
                fontSize: '0.7188rem',
                backgroundColor: '#ffffff',
                padding: '6px 10px',
                borderRadius: '5px',
                border: '1px dashed #7dd3fc',
                color: '#0369a1',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span>
                <strong>Bút toán:</strong> Nợ TK {paymentDebitAccount} / Có TK {paymentCreditAccount}
              </span>
              <span style={{ fontWeight: 800, color: '#059669' }}>
                {formatNumberGroup(paymentAmountInput)}đ
              </span>
            </div>
          </div>

          {/* KHỐI 4: THÔNG TIN THỤ HƯỞNG & GIAO DỊCH NGÂN HÀNG (KHI CHUYỂN KHOẢN) */}
          {(paymentMethod === 'Chuyển khoản' || paymentDebitAccount === '1121') && (
            <div
              style={{
                padding: '12px',
                backgroundColor: '#f8fafc',
                borderRadius: '8px',
                border: '1px solid #e2e8f0',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Bank size={14} style={{ color: '#4f46e5' }} />
                <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#4f46e5', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  3. TÀI KHOẢN THỤ HƯỞNG VÀ GIAO DỊCH NGÂN HÀNG
                </span>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>
                  Tài khoản Seajong tiếp nhận tiền
                </label>
                <select
                  className="form-select"
                  value={paymentBankAccountId}
                  onChange={(e) => {
                    const selected = bankCashAssets.find((acc) => acc.id === e.target.value);
                    setPaymentBankAccountId(e.target.value);
                    setPaymentBankAccount(selected ? formatCashAssetLabel(selected) : '');
                  }}
                  style={{
                    width: '100%',
                    height: '34px',
                    fontSize: '0.75rem',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                    padding: '0 8px',
                    backgroundColor: '#ffffff',
                    fontWeight: 600,
                  }}
                >
                  {bankCashAssets.length > 0 ? (
                    bankCashAssets.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {formatCashAssetLabel(acc)} ({acc.currency || 'VND'})
                      </option>
                    ))
                  ) : (
                    <option value="">-- Chưa có tài khoản ngân hàng trong Danh mục Tài sản --</option>
                  )}
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>
                  Số giao dịch / Mã tham chiếu UNC / Giấy báo Có
                </label>
                <Input
                  type="text"
                  value={paymentBankRef}
                  onChange={(e) => setPaymentBankRef(e.target.value)}
                  placeholder="Ví dụ: FT2610278891 hoặc số UNC..."
                  style={{ marginBottom: 0, fontSize: '0.75rem' }}
                />
              </div>
            </div>
          )}

          {/* KHỐI 5: THÔNG TIN NGƯỜI NỘP TIỀN & CHỨNG TỪ PHÁP LÝ */}
          <div
            style={{
              padding: '12px',
              backgroundColor: '#fafafa',
              borderRadius: '8px',
              border: '1px solid #e5e7eb',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <FileEarmarkText size={14} style={{ color: '#0d9488' }} />
              <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0f766e', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                4. THÔNG TIN NGƯỜI NỘP VÀ CHỨNG TỪ GỐC
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>
                  Họ và tên người nộp tiền
                </label>
                <Input
                  type="text"
                  value={paymentPayerName}
                  onChange={(e) => setPaymentPayerName(e.target.value)}
                  placeholder="Tên người nộp / đại diện..."
                  style={{ marginBottom: 0, fontSize: '0.75rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>
                  Kế toán lập phiếu phụ trách
                </label>
                <Input
                  type="text"
                  value={paymentAccountantName}
                  onChange={(e) => setPaymentAccountantName(e.target.value)}
                  placeholder="Họ tên kế toán..."
                  style={{ marginBottom: 0, fontSize: '0.75rem' }}
                />
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>
                Địa chỉ / Đơn vị người nộp tiền
              </label>
              <Input
                type="text"
                value={paymentPayerAddress}
                onChange={(e) => setPaymentPayerAddress(e.target.value)}
                placeholder="Địa chỉ / Đơn vị..."
                style={{ marginBottom: 0, fontSize: '0.75rem' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>
                Chứng từ gốc kèm theo
              </label>
              <Input
                type="text"
                value={paymentOriginalDocsCount}
                onChange={(e) => setPaymentOriginalDocsCount(e.target.value)}
                placeholder="Ví dụ: 01 Giấy báo Có ngân hàng..."
                style={{ marginBottom: 0, fontSize: '0.75rem' }}
              />
            </div>
          </div>

          {/* KHỐI 6: DIỄN GIẢI THU TIỀN VÀ ĐƠN HÀNG LIÊN KẾT */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                Nội dung thu tiền (Diễn giải nghiệp vụ)
              </label>
              <Input
                type="text"
                value={paymentNote}
                onChange={(e) => setPaymentNote(e.target.value)}
                placeholder="Diễn giải chi tiết lý do nộp tiền..."
                style={{ marginBottom: 0, fontSize: '0.7813rem' }}
              />
            </div>

            <div>
              <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Đơn hàng liên kết: </span>
              <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#0f172a' }}>{linkedOrderInput}</span>
            </div>
          </div>

          {/* KHỐI 7: LỊCH SỬ THANH TOÁN (LỊCH SỬ THU NỢ ĐỐI TÁC) */}
          {(() => {
            const listHist = customerPaymentHistories[selectedReceivableForPayment.id] || [];

            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', paddingTop: '10px', borderTop: '1px solid #e2e8f0' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <ClockHistory size={14} style={{ color: '#0284c7' }} />
                  <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0284c7', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    LỊCH SỬ THANH TOÁN • {listHist.length} LẦN
                  </span>
                </div>

                {listHist.length === 0 ? (
                  <div style={{ padding: '16px', textAlign: 'center', fontSize: '0.75rem', color: '#94a3b8', fontStyle: 'italic', backgroundColor: '#f8fafc', borderRadius: '6px', border: '1px dashed #e2e8f0' }}>
                    Chưa có lịch sử thanh toán nào cho khách hàng này.
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.6875rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', padding: '0 4px' }}>
                      <span>Giao dịch và định khoản</span>
                      <span>Số tiền</span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {listHist.map((hist) => (
                        <div
                          key={hist.id}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            padding: '8px 10px',
                            backgroundColor: '#f8fafc',
                            borderRadius: '6px',
                            border: '1px solid #f1f5f9',
                          }}
                        >
                          <div>
                            <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#1e293b' }}>
                              {hist.code}
                            </div>
                            <div style={{ fontSize: '0.6875rem', color: '#64748b', marginTop: '2px' }}>
                              {hist.dateTime} • {hist.method}
                            </div>
                            <div style={{ fontSize: '0.6875rem', color: '#0369a1', marginTop: '2px', fontWeight: 600 }}>
                              Nợ TK {hist.debitAccount || (hist.method.includes('khoản') ? '1121' : '1111')} / Có TK {hist.creditAccount || '131'}
                              {hist.bankRef ? ` • Ref: ${hist.bankRef}` : ''}
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#059669', whiteSpace: 'nowrap' }}>
                              {formatNumberGroup(hist.amount)}đ
                            </span>
                            <button
                              type="button"
                              title="Xem và in phiếu thu A4"
                              onClick={() => {
                                const isBankTransfer = (hist.method || '').toLowerCase().includes('khoản') || (hist.method || '').toLowerCase().includes('ngân hàng');
                                setReceiptToPrint({
                                  code: hist.code,
                                  date: hist.dateTime,
                                  customerName: selectedReceivableForPayment.customerName,
                                  payerName: hist.payerName || selectedReceivableForPayment.customerName,
                                  customerAddress: hist.payerAddress || selectedReceivableForPayment.customerAddress || '',
                                  amount: hist.amount,
                                  reason: hist.note || `Thu tiền khách hàng - Phiếu ${hist.code}`,
                                  contractCode: selectedReceivableForPayment.code,
                                  paymentMethod: hist.method,
                                  debitAccount: hist.debitAccount || (isBankTransfer ? '1121' : '1111'),
                                  creditAccount: hist.creditAccount || '131',
                                  notes: [
                                    hist.bankAccount ? `TK: ${hist.bankAccount}` : '',
                                    hist.bankRef ? `Số GD/UNC: ${hist.bankRef}` : '',
                                    hist.originalDocsCount ? `Kèm theo: ${hist.originalDocsCount}` : '',
                                    hist.note,
                                  ].filter(Boolean).join(' | ') || (isBankTransfer ? 'Giấy báo Có ngân hàng' : '01 Chứng từ gốc'),
                                  creator: getLoggedInUserName(activeUser) || 'Kế toán thanh toán',
                                  accountant: hist.accountant || 'Kế toán trưởng',
                                  cashier: isBankTransfer ? '' : 'Thủ quỹ',
                                  director: 'Lê Công Vụ',
                                });
                                setIsPrintReceiptModalOpen(true);
                              }}
                              style={{
                                width: '26px',
                                height: '26px',
                                borderRadius: '50%',
                                border: '1px solid #bfdbfe',
                                backgroundColor: '#eff6ff',
                                color: '#2563eb',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                                padding: 0,
                              }}
                            >
                              <Printer size={13} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            );
          })()}
        </Offcanvas>
      )}

      {/* ── 5B. OFFCANVAS LẬP PHIẾU CHI THANH TOÁN NHÀ CUNG CẤP (RỘNG 400PX CHUẨN VAS / TT200) ── */}
      {selectedPayableForPayment && (
        <Offcanvas
          isOpen={paymentModalOpen}
          onClose={() => {
            setPaymentModalOpen(false);
            setSelectedPayableForPayment(null);
            setIsSupplierAdvancePayment(false);
          }}
          closeOnBackdropClick={false}
          icon={isSupplierAdvancePayment ? <Wallet2 size={22} style={{ color: '#0284c7' }} /> : <Receipt size={22} style={{ color: '#0284c7' }} />}
          title={isSupplierAdvancePayment ? 'Tạo yêu cầu ứng trước cho nhà cung cấp' : 'Tạo yêu cầu chi tiền thanh toán nợ'}
          width="400px"
          position="right"
          bodyStyle={{
            padding: '14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
            overflowY: 'auto',
          }}
          footer={
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', width: '100%' }}>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setPaymentModalOpen(false);
                  setSelectedPayableForPayment(null);
                  setIsSupplierAdvancePayment(false);
                }}
                style={{ minWidth: '80px' }}
              >
                Hủy
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={handleConfirmPayablePayment}
                leftIcon={<Send size={15} />}
                style={{
                  minWidth: '160px',
                  fontWeight: 700,
                  backgroundColor: '#0284c7',
                  borderColor: '#0284c7',
                }}
              >
                {isSupplierAdvancePayment ? 'Gửi yêu cầu ứng trước' : 'Gửi yêu cầu chi tiền'}
              </Button>
            </div>
          }
        >
          {/* KHỐI 1: THÔNG TIN ĐỐI TÁC VÀ CÔNG NỢ */}
          <div style={{ paddingBottom: '14px', borderBottom: '1px solid #e2e8f0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600 }}>
                {selectedPayableForPayment.partnerType === 'transporter' || selectedPayableForPayment.code?.startsWith('CNVC')
                  ? 'Đơn vị vận chuyển và logistics'
                  : 'Nhà cung cấp / Xưởng sản xuất'}
              </span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '2px 8px',
                  borderRadius: '12px',
                  backgroundColor: isSupplierAdvancePayment ? '#eff6ff' : (selectedPayableForPayment.remainingAmount > 0 ? '#fff7ed' : '#f0fdf4'),
                  color: isSupplierAdvancePayment ? '#1d4ed8' : (selectedPayableForPayment.remainingAmount > 0 ? '#c2410c' : '#15803d'),
                  fontSize: '0.6875rem',
                  fontWeight: 700,
                  border: `1px solid ${isSupplierAdvancePayment ? '#bfdbfe' : (selectedPayableForPayment.remainingAmount > 0 ? '#fed7aa' : '#bbf7d0')}`,
                }}
              >
                {isSupplierAdvancePayment ? 'Ứng trước tiền hàng' : (selectedPayableForPayment.remainingAmount > 0 ? 'Còn phải trả' : 'Đã tất toán')}
              </span>
            </div>
            <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.9375rem', lineHeight: 1.3 }}>
              {selectedPayableForPayment.supplierName}
            </div>
            <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '4px' }}>
              Mã: <span style={{ fontWeight: 700, color: '#0f172a' }}>{selectedPayableForPayment.code}</span>
              {selectedPayableForPayment.poCode && <span> • Đơn: {selectedPayableForPayment.poCode}</span>}
              {selectedPayableForPayment.supplierAddress && <span> • {selectedPayableForPayment.supplierAddress}</span>}
            </div>

            {/* 3 ô chỉ số thống kê */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr 1fr',
                gap: '6px',
                marginTop: '12px',
                padding: '10px 8px',
                backgroundColor: '#fff7ed',
                borderRadius: '8px',
                border: '1px solid #fed7aa',
                textAlign: 'center',
              }}
            >
              <div>
                <div style={{ fontSize: '0.625rem', fontWeight: 700, color: '#9a3412', textTransform: 'uppercase' }}>
                  TỔNG ĐƠN
                </div>
                <div style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#0f172a', marginTop: '2px' }}>
                  {formatNumberGroup(selectedPayableForPayment.totalAmount)}đ
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.625rem', fontWeight: 700, color: '#9a3412', textTransform: 'uppercase' }}>
                  ĐÃ CHI TRẢ
                </div>
                <div style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#059669', marginTop: '2px' }}>
                  {formatNumberGroup(selectedPayableForPayment.paidAmount)}đ
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.625rem', fontWeight: 700, color: '#9a3412', textTransform: 'uppercase' }}>
                  CÒN PHẢI TRẢ
                </div>
                <div style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#c2410c', marginTop: '2px' }}>
                  {formatNumberGroup(selectedPayableForPayment.remainingAmount)}đ
                </div>
              </div>
            </div>
          </div>

          {/* KHỐI 2: ĐƠN MUA HÀNG (PO) / VẬN ĐƠN & SỐ TIỀN CHI */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', paddingBottom: '16px', borderBottom: '1px solid #e2e8f0' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <PlusCircleFill size={14} style={{ color: '#0284c7' }} />
              <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0284c7', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                {isSupplierAdvancePayment ? '1. NỘI DUNG ỨNG TRƯỚC VÀ SỐ TIỀN CHI' : '1. THÔNG TIN CHI TRẢ VÀ SỐ TIỀN CHI'}
              </span>
            </div>

            {isSupplierAdvancePayment && (
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Loại nghiệp vụ chi
                </label>
                <div
                  style={{
                    padding: '8px 10px',
                    backgroundColor: '#f0fdf4',
                    borderRadius: '6px',
                    border: '1px solid #bbf7d0',
                    fontSize: '0.7813rem',
                    fontWeight: 600,
                    color: '#166534',
                  }}
                >
                  Ứng trước tiền mua hàng cho nhà cung cấp (Ghi Nợ TK 331 - Chưa có đơn mua hàng)
                </div>
              </div>
            )}

            {/* Số tiền chi VND */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#334155' }}>
                  {isSupplierAdvancePayment ? 'Số tiền chi ứng trước VND' : 'Số tiền chi trả VND'} <span style={{ color: '#dc2626' }}>*</span>
                </label>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      const maxRem = selectedPayableEntryId
                        ? (() => {
                          const found = selectedPayableForPayment.entries?.find((s) => s.id === selectedPayableEntryId);
                          return found ? (found.remainingAmount !== undefined ? found.remainingAmount : found.totalAmount - (found.paidAmount || 0)) : selectedPayableForPayment.remainingAmount;
                        })()
                        : selectedPayableForPayment.remainingAmount;
                      setPaymentAmountInput(String(maxRem));
                    }}
                    style={{
                      fontSize: '0.6875rem',
                      fontWeight: 700,
                      padding: '2px 6px',
                      borderRadius: '4px',
                      backgroundColor: '#eff6ff',
                      color: '#0284c7',
                      border: '1px solid #bfdbfe',
                      cursor: 'pointer',
                    }}
                  >
                    Chi hết nợ
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const maxRem = selectedPayableEntryId
                        ? (() => {
                          const found = selectedPayableForPayment.entries?.find((s) => s.id === selectedPayableEntryId);
                          return found ? (found.remainingAmount !== undefined ? found.remainingAmount : found.totalAmount - (found.paidAmount || 0)) : selectedPayableForPayment.remainingAmount;
                        })()
                        : selectedPayableForPayment.remainingAmount;
                      setPaymentAmountInput(String(Math.round(maxRem / 2)));
                    }}
                    style={{
                      fontSize: '0.6875rem',
                      fontWeight: 700,
                      padding: '2px 6px',
                      borderRadius: '4px',
                      backgroundColor: '#f1f5f9',
                      color: '#475569',
                      border: '1px solid #cbd5e1',
                      cursor: 'pointer',
                    }}
                  >
                    Tạm ứng 50%
                  </button>
                </div>
              </div>
              <Input
                type="text"
                placeholder="0"
                value={formatMoneyInput(paymentAmountInput)}
                onChange={(e) => setPaymentAmountInput(e.target.value.replace(/\D/g, ''))}
                rightIcon={<span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>đ</span>}
                style={{ marginBottom: 0, fontWeight: 700, fontSize: '0.9375rem', color: '#0f172a' }}
              />
              <div style={{ fontSize: '0.7188rem', color: '#64748b', fontStyle: 'italic', marginTop: '4px', lineHeight: 1.3 }}>
                Bằng chữ: {convertNumberToVietnameseWords(Number(paymentAmountInput) || 0)}
              </div>
            </div>

            {/* Ngày lập yêu cầu và Mã yêu cầu đề xuất */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Ngày đề xuất yêu cầu
                </label>
                <DatePicker
                  value={toIsoForDatePicker(payablePaymentDate)}
                  onChange={(iso) => {
                    const formatted = fromIsoDatePicker(iso, false);
                    if (formatted) setPayablePaymentDate(formatted);
                    const ymdMatch = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
                    if (ymdMatch) {
                      const nextYmd = `${ymdMatch[1]}${ymdMatch[2]}${ymdMatch[3]}`;
                      setPayableVoucherCode((prev) => prev.replace(/^((?:YCCHI|YCU)-)\d{8}(-)/, `$1${nextYmd}$2`));
                    }
                  }}
                  placeholder="Chọn ngày..."
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Mã yêu cầu trình duyệt
                </label>
                <Input
                  type="text"
                  value={payableVoucherCode}
                  onChange={(e) => setPayableVoucherCode(e.target.value)}
                  style={{ marginBottom: 0, fontSize: '0.7813rem' }}
                />
              </div>
            </div>

            {/* Phương thức thanh toán và In phiếu chi */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
              <div style={{ flex: 1 }}>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Phương thức thanh toán
                </label>
                <select
                  className="form-select"
                  value={paymentMethod}
                  onChange={(e) => {
                    const method = e.target.value;
                    setPaymentMethod(method);
                    if (method === 'Tiền mặt') {
                      setPayableCreditAccount('1111');
                      setPayableOriginalDocsCount('01 Phiếu chi kiêm BB bàn giao tiền mặt');
                    } else if (method === 'Chuyển khoản') {
                      setPayableCreditAccount('1121');
                      setPayableOriginalDocsCount('01 Giấy báo Nợ ngân hàng và 01 Lệnh UNC');
                    } else if (method === 'Bù trừ công nợ') {
                      setPayableCreditAccount('131');
                      setPayableOriginalDocsCount('01 Biên bản đối trừ công nợ 2 bên');
                    } else if (method === 'Đối trừ / Điều chỉnh công nợ') {
                      setPayableCreditAccount('711');
                      setPayableOriginalDocsCount('01 Biên bản đối chiếu & điều chỉnh công nợ');
                    } else if (method === 'Thẻ tín dụng doanh nghiệp') {
                      setPayableCreditAccount('3411');
                      setPayableOriginalDocsCount('01 Hóa đơn POS và sao kê thẻ');
                    }
                  }}
                  style={{ width: '100%', height: '36px', fontSize: '0.7813rem', borderRadius: '6px', border: '1px solid #cbd5e1', padding: '0 8px' }}
                >
                  <option value="Chuyển khoản">Chuyển khoản ngân hàng (TK 1121)</option>
                  <option value="Tiền mặt">Tiền mặt tại quỹ (TK 1111)</option>
                  <option value="Thẻ tín dụng doanh nghiệp">Thẻ tín dụng doanh nghiệp</option>
                  <option value="Bù trừ công nợ">Bù trừ công nợ 2 chiều (TK 131 - Không qua tiền)</option>
                  <option value="Đối trừ / Điều chỉnh công nợ">Đối trừ / Điều chỉnh sổ sách (Không qua tiền)</option>
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingTop: '20px' }}>
                <label
                  style={{
                    position: 'relative',
                    display: 'inline-block',
                    width: '36px',
                    height: '20px',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={isPrintPayableVoucherChecked}
                    onChange={(e) => setIsPrintPayableVoucherChecked(e.target.checked)}
                    style={{ opacity: 0, width: 0, height: 0 }}
                  />
                  <span
                    style={{
                      position: 'absolute',
                      cursor: 'pointer',
                      top: 0,
                      left: 0,
                      right: 0,
                      bottom: 0,
                      backgroundColor: isPrintPayableVoucherChecked ? '#0284c7' : '#cbd5e1',
                      borderRadius: '20px',
                      transition: '0.2s',
                    }}
                  >
                    <span
                      style={{
                        position: 'absolute',
                        content: '""',
                        height: '14px',
                        width: '14px',
                        left: isPrintPayableVoucherChecked ? '18px' : '3px',
                        bottom: '3px',
                        backgroundColor: 'white',
                        borderRadius: '50%',
                        transition: '0.2s',
                      }}
                    />
                  </span>
                </label>
                <span style={{ fontSize: '0.75rem', color: '#334155', fontWeight: 600 }}>In phiếu chi A4</span>
              </div>
            </div>
          </div>

          {/* KHỐI 3: [ĐẶC TRƯNG NGHIỆP VỤ KẾ TOÁN] HẠCH TOÁN ĐỊNH KHOẢN KÉP VAS / TT200 */}
          <div
            style={{
              padding: '12px',
              backgroundColor: '#f0f9ff',
              borderRadius: '8px',
              border: '1px solid #bae6fd',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Receipt size={14} style={{ color: '#0284c7' }} />
              <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0369a1', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                2. ĐỊNH KHOẢN KẾ TOÁN (TT 99/2025/TT-BTC)
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              {/* Tài khoản Nợ */}
              <div>
                <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#0369a1', marginBottom: '3px' }}>
                  Tài khoản Nợ (Debit) <span style={{ color: '#dc2626' }}>*</span>
                </label>
                <select
                  className="form-select"
                  value={payableDebitAccount}
                  onChange={(e) => setPayableDebitAccount(e.target.value)}
                  style={{
                    width: '100%',
                    height: '34px',
                    fontSize: '0.7813rem',
                    fontWeight: 700,
                    color: '#0369a1',
                    borderRadius: '6px',
                    border: '1px solid #7dd3fc',
                    backgroundColor: '#ffffff',
                    padding: '0 8px',
                  }}
                >
                  <option value="331">331 - Phải trả người bán (Chung)</option>
                  <option value="3311">3311 - Phải trả NCC nguyên vật liệu sen vòi</option>
                  <option value="3312">3312 - Phải trả đơn vị vận tải, logistics</option>
                  <option value="3388">3388 - Phải trả khác</option>
                </select>
              </div>

              {/* Tài khoản Có */}
              <div>
                <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#0369a1', marginBottom: '3px' }}>
                  Tài khoản Có (Credit) <span style={{ color: '#dc2626' }}>*</span>
                </label>
                <select
                  className="form-select"
                  value={payableCreditAccount}
                  onChange={(e) => setPayableCreditAccount(e.target.value)}
                  style={{
                    width: '100%',
                    height: '34px',
                    fontSize: '0.7813rem',
                    fontWeight: 700,
                    color: '#0369a1',
                    borderRadius: '6px',
                    border: '1px solid #7dd3fc',
                    backgroundColor: '#ffffff',
                    padding: '0 8px',
                  }}
                >
                  <option value="1121">1121 - Tiền gửi ngân hàng (VND)</option>
                  <option value="1111">1111 - Tiền mặt tại quỹ (VND)</option>
                  <option value="711">711 - Thu nhập khác (Đối trừ TS / Giảm trừ NCC)</option>
                  <option value="131">131 - Bù trừ phải thu khách hàng</option>
                  <option value="1521">1521 - Điều chỉnh giảm giá trị NVL / kho</option>
                  <option value="156">156 - Điều chỉnh giảm giá trị hàng hóa</option>
                  <option value="515">515 - Chênh lệch lãi tỷ giá</option>
                  <option value="3388">3388 - Phải trả khác</option>
                  <option value="3411">3411 - Vay ngắn hạn (Thẻ tín dụng DN)</option>
                </select>
              </div>
            </div>
          </div>

          {/* KHỐI 4: THÔNG TIN TÀI KHOẢN NGÂN HÀNG & ỦY NHIỆM CHI (UNC) */}
          {paymentMethod === 'Chuyển khoản' && (
            <div
              style={{
                padding: '12px',
                backgroundColor: '#f8fafc',
                borderRadius: '8px',
                border: '1px solid #e2e8f0',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Bank size={14} style={{ color: '#0284c7' }} />
                <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  3. LỆNH CHUYỂN TIỀN VÀ TÀI KHOẢN NGÂN HÀNG
                </span>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                  Tài khoản nguồn trích tiền (Công ty Seajong chi)
                </label>
                <select
                  className="form-select"
                  value={payableSourceBankId || payableSourceBank}
                  onChange={(e) => {
                    const selected = bankCashAssets.find((acc) => acc.id === e.target.value);
                    if (selected) {
                      setPayableSourceBankId(selected.id);
                      setPayableSourceBank(`${selected.bankName} - ${selected.accountNumber}`);
                    } else {
                      setPayableSourceBankId('');
                      setPayableSourceBank(e.target.value);
                    }
                  }}
                  style={{
                    width: '100%',
                    height: '34px',
                    fontSize: '0.7813rem',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                    padding: '0 8px',
                    backgroundColor: '#ffffff',
                  }}
                >
                  {bankCashAssets.length > 0 ? (
                    bankCashAssets.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.bankName} - {acc.accountNumber} (Số dư: {formatNumberGroup(acc.balance || 0)} đ)
                      </option>
                    ))
                  ) : (
                    <option value="">-- Chưa có tài khoản ngân hàng trong Danh mục Tài sản --</option>
                  )}
                </select>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Ngân hàng thụ hưởng (NCC)
                  </label>
                  <Input
                    type="text"
                    value={payableDestBank}
                    onChange={(e) => setPayableDestBank(e.target.value)}
                    placeholder="VD: Vietcombank, BIDV, ICBC..."
                    style={{ marginBottom: 0, fontSize: '0.7813rem' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                    Số tài khoản thụ hưởng
                  </label>
                  <Input
                    type="text"
                    value={payableDestAccount}
                    onChange={(e) => setPayableDestAccount(e.target.value)}
                    placeholder="Số TK ngân hàng NCC"
                    style={{ marginBottom: 0, fontSize: '0.7813rem' }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* KHỐI 5: CHỨNG TỪ PHÁP LÝ & KÝ DUYỆT PHIẾU CHI */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <FileEarmarkCheck size={14} style={{ color: '#0284c7' }} />
              <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                4. CHỨNG TỪ PHÁP LÝ VÀ KÝ DUYỆT
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                  Người nhận tiền / Đại diện NCC
                </label>
                <Input
                  type="text"
                  value={payableReceiverName}
                  onChange={(e) => setPayableReceiverName(e.target.value)}
                  placeholder="Họ tên người nhận"
                  style={{ marginBottom: 0, fontSize: '0.7813rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                  Địa chỉ / Đơn vị nhận tiền
                </label>
                <Input
                  type="text"
                  value={payableReceiverAddress}
                  onChange={(e) => setPayableReceiverAddress(e.target.value)}
                  placeholder="Địa chỉ nhà xưởng/công ty"
                  style={{ marginBottom: 0, fontSize: '0.7813rem' }}
                />
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                Nội dung chi / Diễn giải hạch toán
              </label>
              <textarea
                className="form-input"
                rows={2}
                value={paymentNote}
                onChange={(e) => setPaymentNote(e.target.value)}
                placeholder="Diễn giải chi tiết lý do chi tiền..."
                style={{ width: '100%', resize: 'none', fontSize: '0.7813rem', padding: '6px 8px' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.7188rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                Kèm theo chứng từ gốc
              </label>
              <Input
                type="text"
                value={payableOriginalDocsCount}
                onChange={(e) => setPayableOriginalDocsCount(e.target.value)}
                placeholder="01 Giấy báo Nợ ngân hàng / UNC và 01 Hóa đơn GTGT"
                style={{ marginBottom: 0, fontSize: '0.7813rem' }}
              />
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '8px',
                padding: '8px 10px',
                backgroundColor: '#f8fafc',
                borderRadius: '6px',
                border: '1px solid #e2e8f0',
                fontSize: '0.6875rem',
                color: '#64748b',
              }}
            >
              <div>
                <span style={{ fontWeight: 700, color: '#334155' }}>Người lập phiếu:</span> {currentLoggedInUserName || 'Kế toán thanh toán'}
              </div>
              <div>
                <span style={{ fontWeight: 700, color: '#334155' }}>Kế toán trưởng:</span> Bộ phận Kế toán
              </div>
              <div>
                <span style={{ fontWeight: 700, color: '#334155' }}>Giám đốc duyệt:</span> Lê Công Vụ
              </div>
              <div>
                <span style={{ fontWeight: 700, color: '#334155' }}>Thủ quỹ / Chi tiền:</span> {paymentMethod === 'Tiền mặt' ? 'Thủ quỹ Seajong' : 'Ngân hàng điện tử'}
              </div>
            </div>
          </div>
        </Offcanvas>
      )}

      {/* ── 6. MODAL ĐỐI CHIẾU CÔNG NỢ CAO CẤP TỪ CLIENT-SEAJONG (BƯỚC 1 VÀ BƯỚC 2) ── */}
      {(selectedReceivableForReconcile || selectedPayableForReconcile) && (
        <DebtReconciliationModal
          open={reconcileModalOpen}
          onClose={() => {
            setReconcileModalOpen(false);
            setSelectedReceivableForReconcile(null);
            setSelectedPayableForReconcile(null);
          }}
          debt={reconcileDebt}
          onShowToast={onShowToast}
          onSuccess={() => {
            setReconcileModalOpen(false);
            setSelectedReceivableForReconcile(null);
            setSelectedPayableForReconcile(null);
          }}
        />
      )}

      {/* ── OFFCANVAS CHI TIẾT KHOẢN NỢ DANH MỤC CON RỘNG 400PX (2 SLIDE: THÔNG TIN & HÀNG HOÁ) ── */}
      <DebtSubEntryDetailOffcanvas
        isOpen={subEntryDetailOpen}
        onClose={() => {
          setSubEntryDetailOpen(false);
          setSelectedSubEntry(null);
        }}
        selectedSubEntry={selectedSubEntry}
        onConfirmPayment={(parent, entry) => {
          if (selectedSubEntry?.type === "receivable" && parent) {
            handleOpenPaymentModal(parent, entry);
          } else if (onShowToast) {
            onShowToast("success", "Xác nhận thanh toán", `Đã xác nhận thanh toán khoản nợ ${entry?.code || ""} thành công`);
          }
        }}
        onPrintReceipt={(receiptData) => {
          setReceiptToPrint(receiptData);
          setIsPrintReceiptModalOpen(true);
        }}
        onReconcileSuccess={(updatedParent) => {
          if (updatedParent) {
            if (selectedSubEntry?.type === "payable") {
              setPayables((prev) => prev.map((p) => (p.id === updatedParent.id ? updatedParent : p)));
            } else {
              setReceivables((prev) => prev.map((r) => (r.id === updatedParent.id ? updatedParent : r)));
            }
          }
          fetchReceivables();
          fetchPayables();
          fetchDbCashAssets();
        }}
        onDeleteReceiptSuccess={() => {
          fetchReceivables();
          fetchPayables();
          fetchDbCashAssets();
        }}
        onShowToast={onShowToast}
        userName={getLoggedInUserName(activeUser) || "Lê Công Vụ"}
      />

      {/* ── 7. OFFCANVAS QUẢN LÝ KHẾ ƯỚC NHẬN NỢ (DRAWDOWN / KUNN) RỘNG 400PX ── */}
      <Offcanvas
        isOpen={isDrawdownModalOpen}
        onClose={() => setIsDrawdownModalOpen(false)}
        closeOnBackdropClick={false}
        icon={<Receipt size={22} style={{ color: '#0284c7' }} />}
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span>Khế ước nhận nợ (KUNN)</span>
            {selectedLoanForDrawdown?.contractCode && (
              <Badge variant="brand">{selectedLoanForDrawdown.contractCode}</Badge>
            )}
          </div>
        }
        description={
          <div>
            <strong>{selectedLoanForDrawdown?.bankName}</strong> • {selectedLoanForDrawdown?.facilityLabel}
          </div>
        }
        width="400px"
        position="right"
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
            <div style={{ fontSize: '0.7813rem', color: '#64748b' }}>
              Tổng số khế ước: <strong>{drawdowns.length}</strong>
            </div>
            <Button type="button" variant="secondary" onClick={() => setIsDrawdownModalOpen(false)}>
              Đóng
            </Button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Card tóm tắt hạn mức */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, 1fr)',
              gap: '10px',
              backgroundColor: '#f8fafc',
              padding: '12px',
              borderRadius: '8px',
              border: '1px solid #e2e8f0',
            }}
          >
            <div>
              <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                Hạn mức cấp
              </div>
              <div style={{ fontSize: '0.875rem', fontWeight: 800, color: '#0f172a', marginTop: '2px', wordBreak: 'break-all' }}>
                {formatNumberGroup(selectedLoanForDrawdown?.loanLimit)} đ
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                Dư nợ hiện tại
              </div>
              <div
                style={{
                  fontSize: '0.875rem',
                  fontWeight: 800,
                  color: (selectedLoanForDrawdown?.remainingPrincipal || 0) > 0 ? '#dc2626' : '#059669',
                  marginTop: '2px',
                  wordBreak: 'break-all',
                }}
              >
                {formatNumberGroup(selectedLoanForDrawdown?.remainingPrincipal)} đ
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                Đã trả nợ gốc
              </div>
              <div style={{ fontSize: '0.875rem', fontWeight: 800, color: '#059669', marginTop: '2px', wordBreak: 'break-all' }}>
                {formatNumberGroup(selectedLoanForDrawdown?.paidPrincipal)} đ
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                Khả dụng rút vốn
              </div>
              <div style={{ fontSize: '0.875rem', fontWeight: 800, color: '#0284c7', marginTop: '2px', wordBreak: 'break-all' }}>
                {formatNumberGroup(
                  Math.max(0, (selectedLoanForDrawdown?.loanLimit || 0) - (selectedLoanForDrawdown?.remainingPrincipal || 0))
                )}{' '}
                đ
              </div>
            </div>
          </div>

          {/* Thanh công cụ danh sách khế ước */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#1e293b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              Danh sách các lần rút vốn
            </span>
            <Button
              type="button"
              variant={isAddingDrawdown ? 'secondary' : 'primary'}
              leftIcon={isAddingDrawdown ? undefined : <Plus size={15} />}
              onClick={() => setIsAddingDrawdown((p) => !p)}
              style={{ fontSize: '0.75rem', padding: '5px 10px' }}
            >
              {isAddingDrawdown ? 'Đóng form' : '+ Rút vốn / Thêm KUNN'}
            </Button>
          </div>

          {/* Form thêm mới khế ước rút vốn */}
          {isAddingDrawdown && (
            <div
              style={{
                backgroundColor: '#eff6ff',
                borderRadius: '8px',
                border: '1px solid #bfdbfe',
                padding: '12px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ fontWeight: 700, color: '#1d4ed8', fontSize: '0.8125rem', borderBottom: '1px solid #dbeafe', paddingBottom: '6px' }}>
                Thông tin khế ước nhận nợ (rút vốn từ hạn mức)
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#1e293b', marginBottom: '3px' }}>
                  Số KUNN:
                </label>
                <Input
                  type="text"
                  value={ddCode}
                  onChange={(e) => setDdCode(e.target.value)}
                  placeholder="VD: KUNN-01"
                  style={{ marginBottom: 0, backgroundColor: '#ffffff' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#1e293b', marginBottom: '3px' }}>
                    Ngày giải ngân:
                  </label>
                  <Input
                    type="text"
                    value={ddDate}
                    onChange={(e) => setDdDate(e.target.value)}
                    placeholder="dd/mm/yyyy"
                    style={{ marginBottom: 0, backgroundColor: '#ffffff' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#1e293b', marginBottom: '3px' }}>
                    Ngày đáo hạn:
                  </label>
                  <Input
                    type="text"
                    value={ddMaturity}
                    onChange={(e) => setDdMaturity(e.target.value)}
                    placeholder="dd/mm/yyyy"
                    style={{ marginBottom: 0, backgroundColor: '#ffffff' }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#1e293b', marginBottom: '3px' }}>
                    Số tiền rút vốn (VNĐ):
                  </label>
                  <Input
                    type="text"
                    value={formatNumberGroup(ddAmount)}
                    onChange={(e) => setDdAmount(e.target.value.replace(/\D/g, ''))}
                    rightIcon={<span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>đ</span>}
                    style={{ marginBottom: 0, backgroundColor: '#ffffff', fontWeight: 700 }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#1e293b', marginBottom: '3px' }}>
                    Lãi suất (%/năm):
                  </label>
                  <Input
                    type="text"
                    value={ddRate}
                    onChange={(e) => setDdRate(e.target.value)}
                    rightIcon={<span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>%</span>}
                    style={{ marginBottom: 0, backgroundColor: '#ffffff' }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#1e293b', marginBottom: '3px' }}>
                  Mục đích sử dụng tiền rút vốn:
                </label>
                <Input
                  type="text"
                  placeholder="Ví dụ: Thanh toán lô hàng thiết bị vệ sinh, linh kiện sen vòi..."
                  value={ddPurpose}
                  onChange={(e) => setDdPurpose(e.target.value)}
                  style={{ marginBottom: 0, backgroundColor: '#ffffff' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                <Button type="button" variant="secondary" onClick={() => setIsAddingDrawdown(false)} style={{ fontSize: '0.75rem' }}>
                  Huỷ
                </Button>
                <Button type="button" variant="primary" onClick={handleSaveDrawdown} style={{ fontSize: '0.75rem', fontWeight: 700 }}>
                  Xác nhận rút vốn
                </Button>
              </div>
            </div>
          )}

          {/* Danh sách Khế ước nhận nợ */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {isLoadingDrawdowns ? (
              <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', fontSize: '0.8125rem' }}>
                Đang tải danh sách khế ước nhận nợ...
              </div>
            ) : drawdowns.length === 0 ? (
              <div
                style={{
                  padding: '24px 16px',
                  textAlign: 'center',
                  color: '#94a3b8',
                  backgroundColor: '#f8fafc',
                  borderRadius: '8px',
                  border: '1px dashed #cbd5e1',
                  fontSize: '0.8125rem',
                }}
              >
                Chưa có khế ước nhận nợ nào được tạo cho hợp đồng này.
              </div>
            ) : (
              drawdowns.map((d) => (
                <div
                  key={d.id}
                  style={{
                    border: '1px solid #e2e8f0',
                    borderRadius: '8px',
                    padding: '12px',
                    backgroundColor: '#ffffff',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontWeight: 800, color: '#0369a1', fontSize: '0.875rem' }}>{d.drawdownCode}</span>
                        <Badge variant="brand">{d.interestRate}%/năm</Badge>
                      </div>
                      <div style={{ fontSize: '0.6875rem', color: '#64748b', marginTop: '2px' }}>
                        Giải ngân: {d.drawdownDate} • Hạn: <strong>{d.maturityDate}</strong>
                      </div>
                    </div>
                    <button
                      type="button"
                      title="Xóa khế ước này"
                      onClick={() => handleDeleteDrawdown(d.id)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#94a3b8',
                        cursor: 'pointer',
                        padding: '4px',
                        borderRadius: '4px',
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.color = '#dc2626')}
                      onMouseLeave={(e) => (e.currentTarget.style.color = '#94a3b8')}
                    >
                      <Trash3 size={14} />
                    </button>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: '8px',
                      backgroundColor: '#f8fafc',
                      padding: '8px 10px',
                      borderRadius: '6px',
                      fontSize: '0.75rem',
                    }}
                  >
                    <div>
                      <span style={{ color: '#64748b', display: 'block', fontSize: '0.6875rem' }}>Số tiền rút</span>
                      <span style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.8125rem' }}>
                        {formatNumberGroup(d.amount)} đ
                      </span>
                    </div>
                    <div>
                      <span style={{ color: '#64748b', display: 'block', fontSize: '0.6875rem' }}>Dư nợ gốc</span>
                      <span
                        style={{
                          fontWeight: 700,
                          color: d.remainingPrincipal > 0 ? '#dc2626' : '#059669',
                          fontSize: '0.8125rem',
                        }}
                      >
                        {formatNumberGroup(d.remainingPrincipal)} đ
                      </span>
                    </div>
                  </div>

                  {d.purpose && (
                    <div style={{ fontSize: '0.7188rem', color: '#475569', lineHeight: 1.4 }}>
                      <span style={{ color: '#64748b', fontWeight: 600 }}>Mục đích: </span>
                      {d.purpose}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </Offcanvas>

      {/* ── 8. MODAL CHI TIẾT BẢNG PHÂN BỔ TRÍCH KHẤU HAO TÀI SẢN CỐ ĐỊNH ── */}
      <Modal
        isOpen={isDeprecModalOpen}
        onClose={() => setIsDeprecModalOpen(false)}
        headerIcon={<DatabaseCheck size={24} style={{ color: '#7c3aed' }} />}
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span>Bảng phân bổ trích khấu hao tài sản cố định</span>
            <Badge variant="brand" style={{ backgroundColor: '#f3e8ff', color: '#7e22ce', borderColor: '#d8b4fe' }}>
              {selectedDeprecItem?.code || 'KH-TSCĐ'}
            </Badge>
          </div>
        }
        description={
          <div>
            Định kỳ hàng tháng theo chuẩn Thông tư 99/2025/TT-BTC & TT 45/2013/TT-BTC • <strong>Chi phí phi tiền mặt (non-cash)</strong>
          </div>
        }
        maxWidth="840px"
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
            <div style={{ fontSize: '0.7813rem', color: '#64748b' }}>
              Tổng trích khấu hao: <strong style={{ color: '#7e22ce' }}>{formatNumberGroup(selectedDeprecItem?.amount || 119583333)} đ / tháng</strong>
            </div>
            <Button type="button" variant="secondary" onClick={() => setIsDeprecModalOpen(false)}>
              Đóng
            </Button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Card tổng hợp 3 nhóm hạch toán */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
            <div style={{ padding: '12px', backgroundColor: '#f0fdf4', borderRadius: '8px', border: '1px solid #bbf7d0' }}>
              <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#166534' }}>1. Chi phí sản xuất chung (TK 627)</div>
              <div style={{ fontSize: '1.125rem', fontWeight: 800, color: '#15803d', marginTop: '4px' }}>
                {formatNumberGroup(fixedAssetDepreciationMonthly.prod)} đ
              </div>
              <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: '2px' }}>
                Máy thử nước sen vòi, máy khắc laser, dây chuyền lắp ráp
              </div>
            </div>

            <div style={{ padding: '12px', backgroundColor: '#eff6ff', borderRadius: '8px', border: '1px solid #bfdbfe' }}>
              <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#1e40af' }}>2. Chi phí bán hàng (TK 641)</div>
              <div style={{ fontSize: '1.125rem', fontWeight: 800, color: '#1d4ed8', marginTop: '4px' }}>
                {formatNumberGroup(fixedAssetDepreciationMonthly.sales)} đ
              </div>
              <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: '2px' }}>
                Xe tải vận chuyển chuyên dụng, xe nâng hàng
              </div>
            </div>

            <div style={{ padding: '12px', backgroundColor: '#faf5ff', borderRadius: '8px', border: '1px solid #e9d5ff' }}>
              <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#6b21a8' }}>3. Chi phí quản lý DN (TK 642)</div>
              <div style={{ fontSize: '1.125rem', fontWeight: 800, color: '#7e22ce', marginTop: '4px' }}>
                {formatNumberGroup(fixedAssetDepreciationMonthly.admin)} đ
              </div>
              <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: '2px' }}>
                Phần mềm ERP, bản quyền sở hữu công nghiệp
              </div>
            </div>
          </div>

          {/* Bảng chi tiết 12 tài sản cố định */}
          <div style={{ border: '1px solid #e2e8f0', borderRadius: '8px', overflow: 'hidden' }}>
            <div style={{ padding: '10px 14px', backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0', fontWeight: 700, fontSize: '0.8125rem', color: '#0f172a' }}>
              Danh sách chi tiết phân bổ khấu hao từng tài sản trong CSDL (bảng fixed_assets)
            </div>
            <div style={{ maxHeight: '280px', overflowY: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                <thead>
                  <tr style={{ backgroundColor: '#f1f5f9', borderBottom: '1px solid #cbd5e1', position: 'sticky', top: 0 }}>
                    <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 700 }}>Mã TS</th>
                    <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 700 }}>Tên tài sản cố định</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700 }}>Nguyên giá</th>
                    <th style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 700 }}>TG (tháng)</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700 }}>Trích tháng này</th>
                    <th style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 700 }}>TK Hạch toán</th>
                  </tr>
                </thead>
                <tbody>
                  {(dbFixedAssets || []).length > 0 ? (
                    (dbFixedAssets as any[]).map((asset) => {
                      const orig = Number(asset.originalPrice) || 0;
                      const months = Number(asset.depreciationMonths) || 60;
                      const monthly = months > 0 ? Math.round(orig / months) : 0;
                      const cat = asset.category || '';
                      const isProd = cat === 'machinery' || cat === 'workshop' || cat === 'measuring';
                      const isSales = cat === 'vehicle';
                      const tkNo = isProd ? '627' : isSales ? '641' : '642';

                      return (
                        <tr key={asset.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '8px 10px', fontWeight: 700, color: '#475569' }}>{asset.code}</td>
                          <td style={{ padding: '8px 10px', color: '#1e293b' }}>{asset.name}</td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', color: '#475569' }}>
                            {formatNumberGroup(orig)}
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'center', color: '#64748b' }}>{months}</td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#7e22ce' }}>
                            {formatNumberGroup(monthly)}
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                            <Badge variant={isProd ? 'neutral' : isSales ? 'brand' : 'warning'}>
                              Nợ {tkNo} / Có 2141
                            </Badge>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={6} style={{ padding: '20px', textAlign: 'center', color: '#94a3b8' }}>
                        Đang đồng bộ dữ liệu tài sản từ hệ thống...
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Ghi chú nguyên tắc kế toán */}
          <div
            style={{
              padding: '10px 14px',
              backgroundColor: '#faf5ff',
              borderRadius: '8px',
              border: '1px solid #e9d5ff',
              fontSize: '0.75rem',
              color: '#581c87',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <ShieldCheck size={18} style={{ color: '#7e22ce', flexShrink: 0 }} />
            <span>
              <strong>Nguyên tắc kiểm soát dòng tiền:</strong> Khoản trích này là <strong>chi phí phi tiền mặt (non-cash)</strong> phục vụ tính giá thành sản phẩm và lãi lỗ kế toán, <strong>tuyệt đối không làm giảm số dư tiền mặt hoặc tài khoản ngân hàng</strong> của công ty.
            </span>
          </div>
        </div>
      </Modal>

      {/* ── 9. CONFIRM DIALOG XOÁ KHOẢN NỢ ── */}
      <ConfirmDialog
        isOpen={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={handleConfirmDelete}
        title="Xác nhận xoá khoản nợ"
        message="Bạn có chắc chắn muốn xoá khoản nợ này khỏi sổ theo dõi công nợ không? Dữ liệu sau khi xoá sẽ không thể phục hồi."
        confirmText="Xác nhận xoá"
        cancelText="Đóng"
        type="danger"
      />

      {/* ── 10. MODAL XEM TRƯỚC VÀ IN PHIẾU CHI A4 (PRINTPREVIEWMODAL) ── */}
      <PaymentVoucherPrintModal
        isOpen={isPrintVoucherModalOpen}
        onClose={() => setIsPrintVoucherModalOpen(false)}
        voucher={voucherToPrint}
      />

      {/* ── 11. MODAL XEM TRƯỚC VÀ IN PHIẾU THU A4 (PRINTPREVIEW) ── */}
      <ReceiptVoucherPrintModal
        isOpen={isPrintReceiptModalOpen}
        onClose={() => setIsPrintReceiptModalOpen(false)}
        receipt={receiptToPrint}
      />

      {/* ── 12. OFFCANVAS THIẾT LẬP CẤU HÌNH TUỔI NỢ (ĐẾN HẠN, QUÁ HẠN) ── */}
      <DebtAgingConfigOffcanvas
        isOpen={isDebtAgingConfigOpen}
        onClose={() => setIsDebtAgingConfigOpen(false)}
        config={debtAgingConfig}
        step={currentStep}
        onSave={(newCfg) => {
          setDebtAgingConfig(newCfg);
          fetchReceivables(newCfg);
        }}
        onShowToast={onShowToast}
      />

      {/* ── 13. MODAL LẬP VÀ IN BÁO CÁO CÔNG NỢ, NỢ VAY VÀ CHI PHÍ (PRINTPREVIEW) ── */}
      <DebtCostReportPrintModal
        isOpen={isReportPrintModalOpen}
        onClose={() => setIsReportPrintModalOpen(false)}
        currentStep={currentStep}
        receivables={receivables}
        payables={payables}
        loans={loans}
        expenses={expenses}
        selectedYear={selectedYear}
        fixedAssetDepreciationMonthly={fixedAssetDepreciationMonthly}
        dbFixedAssets={dbFixedAssets}
      />
      {/* ── 14. OFFCANVAS CHIẾT KHẤU, THƯỞNG, GIẢM TRỪ CÔNG NỢ (PHI TIỀN MẶT - RỘNG 400PX) ── */}
      <DebtAdjustmentOffcanvas
        isOpen={debtAdjustmentState.isOpen}
        onClose={() => setDebtAdjustmentState((prev) => ({ ...prev, isOpen: false }))}
        mode={debtAdjustmentState.mode}
        target={debtAdjustmentState.target}
        initialType={debtAdjustmentState.initialType}
        onShowToast={onShowToast}
        onSuccess={() => {
          if (debtAdjustmentState.mode === 'receivable') {
            fetchReceivables();
          } else {
            fetchPayables();
          }
        }}
      />
    </div>
  );
};
