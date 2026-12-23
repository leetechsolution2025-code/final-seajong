import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  CashCoin,
  ArrowUpRight,
  ArrowDownLeft,
  CheckCircle,
  Clock,
  Printer,
  FileEarmarkExcel,
  Eye,
  PlusLg,
  XCircle,
  CurrencyExchange,
  Receipt,
  CartCheck,
  Building,
  ArrowRepeat,
  ShieldCheck,
  BagCheck,
  CreditCard,
  Bank,
  Trash,
  ExclamationTriangleFill,
  ExclamationTriangle,
  ExclamationCircle,
  CheckCircleFill,
  ChevronDown,
  XLg,
  Check2,
  CheckLg,
  BoxSeam,
  ArrowLeft,
  Person,
  Telephone,
  GeoAlt,
  Diagram3,
  CartX,
  Send,
  FileEarmarkArrowDownFill,
  SendCheckFill,
  CalendarEvent,
  PencilSquare,
} from 'react-bootstrap-icons';
import { TableToolbar, type TableToolbarFilter, type TableToolbarMenuItem } from '../../../components/common/TableToolbar';
import { RejectReasonModal } from '../../../components/common/RejectReasonModal';
import { FullWidthTable, SwipeableTableRow } from '../../../components/common/FullWidthTable';
import { Pagination } from '../../../components/common/Pagination';
import { Button } from '../../../components/common/Button';
import { Badge } from '../../../components/common/Badge';
import { Modal } from '../../../components/common/Modal';
import { Offcanvas } from '../../../components/common/Offcanvas';
import { ConfirmDialog } from '../../../components/common/ConfirmDialog';
import { Input } from '../../../components/common/Input';
import { NumberInput } from '../../../components/common/NumberInput';
import { Select } from '../../../components/common/Select';
import { Toggle } from '../../../components/common/Toggle';
import { PrintPreview } from '../../../components/common/PrintPreview';
import { SuggestionInput, type SuggestionItem } from '../../../components/common/SuggestionInput';
import { useCompanyInfo } from '../../../hooks/useCompanyInfo';
import {
  EXPENSE_OPERATION_TYPES,
  STANDARD_DEBIT_ACCOUNTS,
  STANDARD_CREDIT_ACCOUNTS,
  convertNumberToVietnameseWords,
} from './DebtCostManagementView';
import { notifyFinanceUpdated, useFinanceRealtimeSync } from '../../../services/financeSyncService';
import { getCustomerGroupInfo, STANDARD_CUSTOMER_GROUPS } from '../../../utils/customerGroupUtils';
import { PaymentOrderOffcanvas } from './PaymentOrderOffcanvas';

// ── 1. DANH MỤC TÀI KHOẢN KẾ TOÁN CÓ CHO DÒNG TIỀN RA (OUTFLOW - TT 200/133) ──
export const ACCOUNTING_CREDIT_ACCOUNTS = [
  { code: '1121', name: '1121 - Tiền gửi ngân hàng (VND)' },
  { code: '1111', name: '1111 - Tiền mặt tại quỹ (VND)' },
  { code: '1122', name: '1122 - Tiền gửi ngân hàng (Ngoại tệ)' },
  { code: '331',  name: '331 - Phải trả cho người bán (Đối trừ công nợ)' },
  { code: '141',  name: '141 - Tạm ứng (Trừ hoàn ứng nhân viên)' },
];

// ── 1B. DANH MỤC TÀI KHOẢN KẾ TOÁN CHO DÒNG TIỀN VÀO (INFLOW - TT 200/133) ──
export const INFLOW_DEBIT_ACCOUNTS = [
  { code: '1121', name: '1121 - Tiền gửi ngân hàng (VND)' },
  { code: '1111', name: '1111 - Tiền mặt tại quỹ (VND)' },
  { code: '1122', name: '1122 - Tiền gửi ngân hàng (Ngoại tệ)' },
  { code: '131',  name: '131 - Phải thu của khách hàng (Bù trừ đối trừ)' },
];

export const INFLOW_CREDIT_ACCOUNTS = [
  { code: '131', name: '131 - Phải thu của khách hàng (Thu nợ bán hàng/Dự án)' },
  { code: '511', name: '511 - Doanh thu bán hàng và cung cấp dịch vụ' },
  { code: '141', name: '141 - Tạm ứng (Nhân viên hoàn ứng kinh phí)' },
  { code: '341', name: '341 - Vay và nợ thuê tài chính (Rút vốn tín dụng)' },
  { code: '515', name: '515 - Doanh thu hoạt động tài chính (Lãi tiền gửi)' },
  { code: '711', name: '711 - Thu nhập khác (Thanh lý phế liệu, bồi thường)' },
  { code: '338', name: '338 - Phải trả, phải nộp khác' },
];

export const INFLOW_OPERATION_TYPES = [
  { id: 'thu_no_khach', label: 'Thu hồi công nợ đại lý và hợp đồng dự án', debit: '1121', credit: '131', method: 'ngan_hang' as const },
  { id: 'ban_le', label: 'Thu tiền mặt bán lẻ trực tiếp tại Showroom', debit: '1111', credit: '511', method: 'tien_mat' as const },
  { id: 'hoan_ung', label: 'Thu hoàn ứng tạm ứng công tác và mua sắm nhân viên', debit: '1111', credit: '141', method: 'tien_mat' as const },
  { id: 'vay_ngan_hang', label: 'Rút vốn vay hạn mức tín dụng tài trợ sản xuất', debit: '1121', credit: '341', method: 'ngan_hang' as const },
  { id: 'lai_tien_gui', label: 'Thu lãi tiền gửi ngân hàng định kỳ', debit: '1121', credit: '515', method: 'ngan_hang' as const },
];

// ── 2. DANH MỤC TÀI KHOẢN NGÂN HÀNG & QUỸ TIỀN MẶT THỰC TẾ (COMPANY BANK ACCOUNTS) ──
export interface CompanyBankAccount {
  id: string;
  bankName: string;
  bankShortName: string;
  accountNumber: string;
  branch: string;
  accountingCode: string; // '1121' | '1111' | '331' | '141'
  type: 'bank' | 'cash' | 'offset';
  label: string;
}

export const COMPANY_BANK_ACCOUNTS: CompanyBankAccount[] = [
  {
    id: 'bidv',
    bankName: 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam',
    bankShortName: 'BIDV',
    accountNumber: '12810000392818',
    branch: 'Chi nhánh Thăng Long, Hà Nội',
    accountingCode: '1121',
    type: 'bank',
    label: 'BIDV - STK: 12810000392818 (Chi nhánh Thăng Long, Hà Nội)',
  },
  {
    id: 'vcb',
    bankName: 'Ngân hàng TMCP Ngoại thương Việt Nam',
    bankShortName: 'Vietcombank',
    accountNumber: '0021000492888',
    branch: 'Chi nhánh Hà Nội',
    accountingCode: '1121',
    type: 'bank',
    label: 'Vietcombank - STK: 0021000492888 (Chi nhánh Hà Nội)',
  },
  {
    id: 'vietin',
    bankName: 'Ngân hàng TMCP Công thương Việt Nam',
    bankShortName: 'VietinBank',
    accountNumber: '113002891920',
    branch: 'Chi nhánh Tây Hà Nội',
    accountingCode: '1121',
    type: 'bank',
    label: 'VietinBank - STK: 113002891920 (Chi nhánh Tây Hà Nội)',
  },
  {
    id: 'mb',
    bankName: 'Ngân hàng TMCP Quân đội',
    bankShortName: 'MB Bank',
    accountNumber: '0880199283888',
    branch: 'Chi nhánh Sở Giao Dịch',
    accountingCode: '1121',
    type: 'bank',
    label: 'MB Bank - STK: 0880199283888 (Chi nhánh Sở Giao Dịch)',
  },
  {
    id: 'cash_fund',
    bankName: 'Két quỹ tiền mặt Seajong',
    bankShortName: 'Tiền mặt',
    accountNumber: 'QUY-TIEN-MAT-SEAJONG',
    branch: 'Trụ sở Công ty CP Seajong Việt Nam',
    accountingCode: '1111',
    type: 'cash',
    label: 'Quỹ tiền mặt Seajong (Két quỹ công ty)',
  },
  {
    id: 'offset',
    bankName: 'Đối trừ công nợ bù trừ',
    bankShortName: 'Bù trừ',
    accountNumber: 'DOI-TRU-CONG-NO',
    branch: 'Phòng Kế toán',
    accountingCode: '331',
    type: 'offset',
    label: 'Đối trừ công nợ bù trừ (Không xuất dòng tiền)',
  },
];

// Tương thích ngược
export const PAYMENT_SOURCE_ACCOUNTS = COMPANY_BANK_ACCOUNTS.map((acc) => ({
  code: acc.accountingCode,
  name: acc.label,
}));

// Helper trích xuất mã tài khoản kế toán Nợ
export const extractDebitCode = (str?: string): string => {
  if (!str) return '331';
  const match = str.match(/\b(331|334|338|333|141|242|621|622|627|632|635|641|642|811|1521|1522|154|155|211|131)\b/);
  return match ? match[1] : (STANDARD_DEBIT_ACCOUNTS.some((a) => a.code === str) ? str : '331');
};

// Helper trích xuất mã tài khoản kế toán CÓ
export const extractCreditCode = (str?: string, method?: string): string => {
  if (method === 'tien_mat') return '1111';
  if (!str) return '1121';
  if (str.includes('1111') || str.toLowerCase().includes('tiền mặt')) return '1111';
  if (str.includes('1122')) return '1122';
  if (str.includes('331') || str.toLowerCase().includes('đối trừ')) return '331';
  if (str.includes('141')) return '141';
  return '1121';
};

// Helper trích xuất ID tài khoản ngân hàng / quỹ xuất tiền
export const extractBankAccountId = (str?: string, method?: string): string => {
  if (method === 'tien_mat') return 'cash_fund';
  if (!str) return 'bidv';
  const lower = str.toLowerCase();
  if (lower.includes('tiền mặt') || lower.includes('1111')) return 'cash_fund';
  if (lower.includes('vcb') || lower.includes('vietcombank') || lower.includes('0021000492888')) return 'vcb';
  if (lower.includes('vietin') || lower.includes('113002891920')) return 'vietin';
  if (lower.includes('mb') || lower.includes('0880199283888')) return 'mb';
  if (lower.includes('đối trừ') || lower.includes('bù trừ') || lower.includes('331')) return 'offset';
  return 'bidv';
};

export interface FinanceEmployeeOption {
  value: string;
  label: string;
  role: string;
  isChief?: boolean;
}

// Danh sách nhân viên thực tế trong Database (bảng Employee của Seajong)
export const DEFAULT_FINANCE_EMPLOYEES: FinanceEmployeeOption[] = [
  {
    value: 'Trần Thị Linh (Kế toán trưởng - Phòng Tài chính – Kế toán)',
    label: 'Trần Thị Linh (Kế toán trưởng - Phòng Tài chính – Kế toán)',
    role: 'Kế toán trưởng',
    isChief: true,
  },
  {
    value: 'Đoàn Thị Yến (Trợ lý Giám đốc - Ban Giám đốc)',
    label: 'Đoàn Thị Yến (Trợ lý Giám đốc - Ban Giám đốc)',
    role: 'Ban Giám đốc',
  },
  {
    value: 'Cao Thị Phương (Trưởng phòng - Phòng Nhân sự)',
    label: 'Cao Thị Phương (Trưởng phòng - Phòng Nhân sự)',
    role: 'Nhân sự',
  },
  {
    value: 'Trần Thị Mai Anh (Trưởng bộ phận - Phòng Mua hàng)',
    label: 'Trần Thị Mai Anh (Trưởng bộ phận - Phòng Mua hàng)',
    role: 'Mua hàng',
  },
  {
    value: 'Lưu xuân Trung (Thủ kho - Phòng Kho vận)',
    label: 'Lưu xuân Trung (Thủ kho - Phòng Kho vận)',
    role: 'Kho vận',
  },
  {
    value: 'Đặng Văn Kháng (Phụ kho - Phòng Kho vận)',
    label: 'Đặng Văn Kháng (Phụ kho - Phòng Kho vận)',
    role: 'Kho vận',
  },
  {
    value: 'Phạm Quang Việt (Nhân viên Bán hàng - Phòng Kinh doanh)',
    label: 'Phạm Quang Việt (Nhân viên Bán hàng - Phòng Kinh doanh)',
    role: 'Kinh doanh',
  },
  {
    value: 'Lê Anh Vân (Trưởng phòng - Phòng Đảm bảo chất lượng)',
    label: 'Lê Anh Vân (Trưởng phòng - Phòng Đảm bảo chất lượng)',
    role: 'Đảm bảo chất lượng',
  },
  {
    value: 'Hà Thị Bích Ngọc (Lắp ráp - Phòng Sản xuất)',
    label: 'Hà Thị Bích Ngọc (Lắp ráp - Phòng Sản xuất)',
    role: 'Sản xuất',
  },
  {
    value: 'Nguyễn Thu Huyền (Trưởng phòng - Phòng Marketing)',
    label: 'Nguyễn Thu Huyền (Trưởng phòng - Phòng Marketing)',
    role: 'Marketing',
  },
  {
    value: 'Nguyễn Lê Dũng (Nhân viên - Phòng ban chung)',
    label: 'Nguyễn Lê Dũng (Nhân viên - Phòng ban chung)',
    role: 'Nhân viên',
  },
  {
    value: 'Vũ Hùng Cường (Nhân viên - Phòng ban chung)',
    label: 'Vũ Hùng Cường (Nhân viên - Phòng ban chung)',
    role: 'Nhân viên',
  },
];

export interface CashflowTrackingViewProps {
  currentStep: number;
  onStepChange?: (step: number) => void;
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
}

// ── Định dạng tiền tệ VND ──
const formatVND = (val: number): string => {
  return (val || 0).toLocaleString('vi-VN') + ' đ';
};

// ── KIỂU DỮ LIỆU BƯỚC 1: DUYỆT ĐƠN HÀNG ──
interface OrderApprovalItem {
  id: string;
  code: string;
  customerId?: string | null;
  customerName: string;
  customerPhone: string;
  customerAddress?: string;
  customerGroup: string;
  outstandingDebt?: number;
  creditLimit?: number;
  orderDate: string;
  deliveryDate: string;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: 'cho_duyet' | 'da_duyet' | 'dang_san_xuat' | 'hoan_tat' | 'tu_choi';
  rawTrangThai?: string;
  keToanDuyet?: string;
  trangThaiKho?: string;
  ghiChu?: string;
  itemsSummary: string;
  salesPerson: string;
  purchaseRequestCode?: string | null;
  stockMovementCode?: string | null;
  hasLenhXuatKho?: boolean;
}

// ── KIỂU DỮ LIỆU BƯỚC 2: DUYỆT YÊU CẦU ──
interface RequestApprovalItem {
  id: string;
  code: string;
  type: 'tam_ung' | 'vat_tu' | 'cong_tac' | 'hanh_chinh';
  title: string;
  department: string;
  proposer: string;
  requestDate: string;
  amount: number;
  priority: 'urgent' | 'high' | 'normal';
  status: 'cho_duyet' | 'da_duyet' | 'da_giai_ngan' | 'tu_choi';
  reason: string;
  metadata?: any;
}

// ── KIỂU DỮ LIỆU BƯỚC 3: TIỀN VÀO (INFLOW) ──
interface CashInflowItem {
  id: string;
  code: string;
  source: 'thu_no_khach' | 'ban_le' | 'hoan_ung' | 'vay_ngan_hang';
  sourceTitle: string;
  payerName: string;
  method: 'tien_mat' | 'ngan_hang';
  accountDebit: string;
  accountCredit: string;
  date: string;
  amount: number;
  status: 'cho_thu' | 'da_vao_quy' | 'da_doi_soat';
  voucherCode?: string;
  bankAccountId?: string;
  note: string;
}

// ── KIỂU DỮ LIỆU BƯỚC 4: TIỀN RA (OUTFLOW) ──
interface CashOutflowItem {
  id: string;
  code: string;
  category: 'dong_thau' | 'ma_pvd' | 'no_ncc' | 'tam_ung' | 'luong_van_hanh';
  categoryTitle: string;
  beneficiary: string;
  method: 'unc_ngan_hang' | 'tien_mat';
  accountDebit: string;
  accountCredit: string;
  dueDate: string;
  amount: number;
  status: 'cho_chi' | 'da_chi';
  voucherCode?: string;
  note: string;
  approvedBy?: string;
  approvedDate?: string;
}

export const CashflowTrackingView: React.FC<CashflowTrackingViewProps> = ({
  currentStep,
  onStepChange,
  onShowToast,
}) => {
  // ── 1. DỮ LIỆU BƯỚC 1: DUYỆT ĐƠN HÀNG (NẠP TỪ SQLITE DB) ──
  const [orders, setOrders] = useState<OrderApprovalItem[]>([]);

  // Checkbox lựa chọn xóa dữ liệu cho các bước
  const [selectedOrderIds, setSelectedOrderIds] = useState<Set<string>>(new Set());
  const [selectedRequestIds, setSelectedRequestIds] = useState<Set<string>>(new Set());
  const [selectedInflowIds, setSelectedInflowIds] = useState<Set<string>>(new Set());
  const [selectedOutflowIds, setSelectedOutflowIds] = useState<Set<string>>(new Set());
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<boolean>(false);

  // ── 2. DỮ LIỆU BƯỚC 2: DUYỆT YÊU CẦU (NẠP TỪ SQLITE DB) ──
  const [requests, setRequests] = useState<RequestApprovalItem[]>([]);

  // ── 3. DỮ LIỆU BƯỚC 3: TIỀN VÀO - INFLOW (NẠP TỪ SQLITE DB) ──
  const [inflows, setInflows] = useState<CashInflowItem[]>([]);

  // ── 4. DỮ LIỆU BƯỚC 4: TIỀN RA - OUTFLOW (NẠP TỪ SQLITE DB) ──
  const [outflows, setOutflows] = useState<CashOutflowItem[]>([]);

  // ── FILTER VÀ TÌM KIẾM TRÊN TỪNG BƯỚC ──
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [filter1, setFilter1] = useState<string>('all');
  const [filter2, setFilter2] = useState<string>('all');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  // Modal/Offcanvas xem chi tiết và giải ngân lệnh chi
  const [selectedOrder, setSelectedOrder] = useState<OrderApprovalItem | null>(null);
  const [showItemsOffcanvas, setShowItemsOffcanvas] = useState<boolean>(false);
  const [orderDetails, setOrderDetails] = useState<any[]>([]);
  const [orderFullDetail, setOrderFullDetail] = useState<any | null>(null);
  const [fetchingOrderDetails, setFetchingOrderDetails] = useState<boolean>(false);
  const [productionItemIds, setProductionItemIds] = useState<string[]>([]);
  const [productionQuantities, setProductionQuantities] = useState<Record<string, number | string>>({});
  const [productionDueDate, setProductionDueDate] = useState<string>('');
  const [selectedItemIdForBreakdown, setSelectedItemIdForBreakdown] = useState<string | null>(null);
  const [isItemSelectOpen, setIsItemSelectOpen] = useState<boolean>(false);
  const [isSubmittingOrderAction, setIsSubmittingOrderAction] = useState<boolean>(false);
  const [showSingleOrderDeleteConfirm, setShowSingleOrderDeleteConfirm] = useState<boolean>(false);
  const [selectedRequest, setSelectedRequest] = useState<RequestApprovalItem | null>(null);
  const [selectedOutflow, setSelectedOutflow] = useState<CashOutflowItem | null>(null);
  const [payoutExecutionDate, setPayoutExecutionDate] = useState<string>(() => {
    const d = new Date();
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  });
  const [payoutMethod, setPayoutMethod] = useState<'unc_ngan_hang' | 'tien_mat'>('unc_ngan_hang');
  const [financeEmployees, setFinanceEmployees] = useState<FinanceEmployeeOption[]>(DEFAULT_FINANCE_EMPLOYEES);
  const [payoutExecutor, setPayoutExecutor] = useState<string>('Trần Thị Linh (Kế toán trưởng - Phòng Tài chính – Kế toán)');
  const [payoutDebitAccount, setPayoutDebitAccount] = useState<string>('331');
  const [payoutCreditAccount, setPayoutCreditAccount] = useState<string>('1121');
  const [payoutBankAccountId, setPayoutBankAccountId] = useState<string>('bidv');
  const company = useCompanyInfo();
  const [isPrintVoucherToggle, setIsPrintVoucherToggle] = useState<boolean>(true);
  const [isPrintPreviewOpen, setIsPrintPreviewOpen] = useState<boolean>(false);
  const [printPreviewItem, setPrintPreviewItem] = useState<{
    voucherCode: string;
    code: string;
    amount: number;
    beneficiary: string;
    categoryTitle: string;
    note: string;
    method: 'unc_ngan_hang' | 'tien_mat' | 'ngan_hang';
    direction?: 'inflow' | 'outflow';
    debitAccount: string;
    creditAccount: string;
    bankAccountId?: string;
    executor: string;
    date: string;
  } | null>(null);

  const handlePayoutBankAccountChange = (bankId: string) => {
    setPayoutBankAccountId(bankId);
    const bankItem = companyAccounts.find((b) => b.id === bankId);
    if (!bankItem) return;
    if (bankItem.type === 'bank') {
      setPayoutMethod('unc_ngan_hang');
      setPayoutCreditAccount('1121');
    } else if (bankItem.type === 'cash') {
      setPayoutMethod('tien_mat');
      setPayoutCreditAccount('1111');
    } else if (bankItem.type === 'offset') {
      setPayoutCreditAccount('331');
    }
  };

  const handlePayoutMethodChange = (method: 'unc_ngan_hang' | 'tien_mat') => {
    setPayoutMethod(method);
    if (method === 'tien_mat') {
      setPayoutCreditAccount('1111');
      setPayoutBankAccountId('cash_fund');
    } else {
      setPayoutCreditAccount('1121');
      if (payoutBankAccountId === 'cash_fund') {
        setPayoutBankAccountId('bidv');
      }
    }
  };

  const handlePayoutCreditChange = (code: string) => {
    setPayoutCreditAccount(code);
    if (code === '1111') {
      setPayoutMethod('tien_mat');
      setPayoutBankAccountId('cash_fund');
    } else if (code === '1121' || code === '1122') {
      setPayoutMethod('unc_ngan_hang');
      if (payoutBankAccountId === 'cash_fund' || payoutBankAccountId === 'offset') {
        setPayoutBankAccountId('bidv');
      }
    } else if (code === '331') {
      setPayoutBankAccountId('offset');
    }
  };

  const handleOpenOutflowDetail = (out: CashOutflowItem) => {
    setSelectedOutflow(out);
    setPayoutMethod(out.method || 'unc_ngan_hang');
    setPayoutExecutionDate(out.dueDate || new Date().toLocaleDateString('vi-VN'));
    setPayoutExecutor('Trần Thị Linh (Kế toán trưởng - Phòng Tài chính – Kế toán)');
    setPayoutDebitAccount(extractDebitCode(out.accountDebit));
    setPayoutCreditAccount(extractCreditCode(out.accountCredit, out.method));
    setPayoutBankAccountId(extractBankAccountId(out.accountCredit, out.method));
  };

  // ── STATE & HANDLERS CHO BƯỚC 3: XÁC NHẬN THU TIỀN (INFLOW) ──
  const [selectedInflow, setSelectedInflow] = useState<CashInflowItem | null>(null);
  const [inflowExecutionDate, setInflowExecutionDate] = useState<string>(() => {
    const d = new Date();
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  });
  const [inflowMethod, setInflowMethod] = useState<'ngan_hang' | 'tien_mat'>('ngan_hang');
  const [inflowCollector, setInflowCollector] = useState<string>('Trần Thị Linh (Kế toán trưởng - Phòng Tài chính – Kế toán)');
  const [inflowDebitAccount, setInflowDebitAccount] = useState<string>('1121');
  const [inflowCreditAccount, setInflowCreditAccount] = useState<string>('131');
  const [inflowBankAccountId, setInflowBankAccountId] = useState<string>('vcb');
  const [isInflowPrintToggle, setIsInflowPrintToggle] = useState<boolean>(true);

  // Modal tạo phiếu thu tiền mới (Bước 3)
  const [showCreateInflowModal, setShowCreateInflowModal] = useState<boolean>(false);
  const [newInflowPayer, setNewInflowPayer] = useState<string>('');
  const [newInflowSourceTitle, setNewInflowSourceTitle] = useState<string>('Thu hồi công nợ bán hàng đại lý và dự án');
  const [newInflowAmount, setNewInflowAmount] = useState<string>('');
  const [newInflowMethod, setNewInflowMethod] = useState<'ngan_hang' | 'tien_mat'>('ngan_hang');
  const [newInflowDebitAccount, setNewInflowDebitAccount] = useState<string>('1121');
  const [newInflowCreditAccount, setNewInflowCreditAccount] = useState<string>('131');
  const [newInflowBankAccountId, setNewInflowBankAccountId] = useState<string>('vcb');
  const [newInflowCollector, setNewInflowCollector] = useState<string>('Trần Thị Linh (Kế toán trưởng - Phòng Tài chính – Kế toán)');
  const [newInflowNote, setNewInflowNote] = useState<string>('');

  const handleInflowBankAccountChange = (bankId: string) => {
    setInflowBankAccountId(bankId);
    const bankItem = companyAccounts.find((b) => b.id === bankId);
    if (!bankItem) return;
    if (bankItem.type === 'bank') {
      setInflowMethod('ngan_hang');
      setInflowDebitAccount('1121');
    } else if (bankItem.type === 'cash') {
      setInflowMethod('tien_mat');
      setInflowDebitAccount('1111');
    }
  };

  const handleInflowMethodChange = (method: 'ngan_hang' | 'tien_mat') => {
    setInflowMethod(method);
    if (method === 'tien_mat') {
      setInflowDebitAccount('1111');
      setInflowBankAccountId('cash_fund');
    } else {
      setInflowDebitAccount('1121');
      if (inflowBankAccountId === 'cash_fund') {
        setInflowBankAccountId('vcb');
      }
    }
  };

  const handleInflowDebitChange = (code: string) => {
    setInflowDebitAccount(code);
    if (code === '1111') {
      setInflowMethod('tien_mat');
      setInflowBankAccountId('cash_fund');
    } else if (code === '1121' || code === '1122') {
      setInflowMethod('ngan_hang');
      if (inflowBankAccountId === 'cash_fund') {
        setInflowBankAccountId('vcb');
      }
    }
  };

  const handleOpenInflowDetail = (inf: CashInflowItem) => {
    setSelectedInflow(inf);
    setInflowMethod(inf.method || 'ngan_hang');
    setInflowExecutionDate(inf.date ? inf.date.split(' ')[0] : new Date().toLocaleDateString('vi-VN'));
    setInflowCollector('Trần Thị Linh (Kế toán trưởng - Phòng Tài chính – Kế toán)');

    const debitCode = inf.accountDebit.includes('1111') ? '1111' : (inf.accountDebit.includes('1122') ? '1122' : '1121');
    setInflowDebitAccount(debitCode);

    const creditMatch = inf.accountCredit.match(/\b(131|511|141|341|515|711|338)\b/);
    setInflowCreditAccount(creditMatch ? creditMatch[1] : '131');

    const bankId = inf.bankAccountId || extractBankAccountId(inf.accountDebit, inf.method);
    setInflowBankAccountId(bankId);
  };

  // Xác nhận thu tiền
  const handleExecuteInflow = (inflowItem: CashInflowItem) => {
    const isCash = inflowMethod === 'tien_mat';
    const voucherNum = inflowItem.voucherCode || (isCash ? `PT-${Date.now().toString().slice(-6)}` : `BC-${Date.now().toString().slice(-6)}`);
    const bankItem = companyAccounts.find((b) => b.id === inflowBankAccountId);
    const debitAccObj = INFLOW_DEBIT_ACCOUNTS.find((a) => a.code === inflowDebitAccount);
    const creditAccObj = INFLOW_CREDIT_ACCOUNTS.find((a) => a.code === inflowCreditAccount);

    const accountDebitDisplay = bankItem && bankItem.type === 'bank'
      ? `TK ${inflowDebitAccount} (${bankItem.bankShortName} - STK ${bankItem.accountNumber})`
      : (debitAccObj ? `TK ${debitAccObj.code} (${debitAccObj.name.replace(/^[\d]+\s*-\s*/, '')})` : `TK ${inflowDebitAccount}`);

    const accountCreditDisplay = creditAccObj
      ? `TK ${creditAccObj.code} (${creditAccObj.name.replace(/^[\d]+\s*-\s*/, '')})`
      : `TK ${inflowCreditAccount}`;

    setInflows((prev) =>
      prev.map((i) =>
        i.id === inflowItem.id
          ? {
              ...i,
              status: 'da_vao_quy',
              voucherCode: voucherNum,
              method: inflowMethod,
              accountDebit: accountDebitDisplay,
              accountCredit: accountCreditDisplay,
              bankAccountId: inflowBankAccountId,
              date: `${inflowExecutionDate} ${new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`,
            }
          : i
      )
    );

    notifyFinanceUpdated();
    onShowToast?.(
      'success',
      'Xác nhận thu tiền thành công',
      `Đã thu vào quỹ ${formatVND(inflowItem.amount)} từ ${inflowItem.payerName}, cấp số chứng từ ${voucherNum} và hạch toán Nợ TK ${inflowDebitAccount} / Có TK ${inflowCreditAccount}.`
    );

    return voucherNum;
  };

  // Tạo phiếu thu tiền mới
  const handleOpenCreateInflowModal = () => {
    setNewInflowPayer('');
    setNewInflowSourceTitle('Thu hồi công nợ đại lý phân phối');
    setNewInflowAmount('');
    setNewInflowMethod('ngan_hang');
    setNewInflowDebitAccount('1121');
    setNewInflowCreditAccount('131');
    setNewInflowBankAccountId('vcb');
    setNewInflowCollector('Trần Thị Linh (Kế toán trưởng - Phòng Tài chính – Kế toán)');
    setNewInflowNote('');
    setShowCreateInflowModal(true);
  };

  const handleCreateInflowSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newInflowPayer.trim() || !newInflowAmount || Number(newInflowAmount) <= 0) {
      onShowToast?.('warning', 'Thiếu thông tin', 'Vui lòng nhập đối tượng nộp tiền và số tiền thu hợp lệ.');
      return;
    }
    const isCash = newInflowMethod === 'tien_mat';
    const newCode = `PT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Date.now().toString().slice(-2)}`;
    const bankItem = companyAccounts.find((b) => b.id === newInflowBankAccountId);
    const debitAccObj = INFLOW_DEBIT_ACCOUNTS.find((a) => a.code === newInflowDebitAccount);
    const creditAccObj = INFLOW_CREDIT_ACCOUNTS.find((a) => a.code === newInflowCreditAccount);

    const accountDebitDisplay = bankItem && bankItem.type === 'bank'
      ? `TK ${newInflowDebitAccount} (${bankItem.bankShortName} - STK ${bankItem.accountNumber})`
      : (debitAccObj ? `TK ${debitAccObj.code} (${debitAccObj.name.replace(/^[\d]+\s*-\s*/, '')})` : `TK ${newInflowDebitAccount}`);

    const accountCreditDisplay = creditAccObj
      ? `TK ${creditAccObj.code} (${creditAccObj.name.replace(/^[\d]+\s*-\s*/, '')})`
      : `TK ${newInflowCreditAccount}`;

    const newInflowItem: CashInflowItem = {
      id: `in-${Date.now()}`,
      code: newCode,
      source: 'thu_no_khach',
      sourceTitle: newInflowSourceTitle.trim(),
      payerName: newInflowPayer.trim(),
      method: newInflowMethod,
      accountDebit: accountDebitDisplay,
      accountCredit: accountCreditDisplay,
      date: `${new Date().toLocaleDateString('vi-VN')} ${new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`,
      amount: Number(newInflowAmount),
      status: 'cho_thu',
      bankAccountId: newInflowBankAccountId,
      note: newInflowNote.trim() ? `${newInflowNote.trim()} (Người thu: ${newInflowCollector})` : `(Người thu: ${newInflowCollector})`,
    };

    setInflows((prev) => [newInflowItem, ...prev]);
    setShowCreateInflowModal(false);
    notifyFinanceUpdated();
    onShowToast?.(
      'success',
      'Đã lập phiếu thu tiền',
      `Đã tạo phiếu thu ${newCode} cho ${newInflowPayer} với số tiền ${formatVND(Number(newInflowAmount))}.`
    );
  };

  // Modal/Offcanvas tạo lệnh chi mới (Bước 4) - Chuẩn Offcanvas 400px
  const [showCreateOutflowModal, setShowCreateOutflowModal] = useState<boolean>(false);
  const [newBeneficiary, setNewBeneficiary] = useState<string>('');
  const [newCategoryTitle, setNewCategoryTitle] = useState<string>('Bảo dưỡng máy móc, điện nước, phụ liệu xưởng sản xuất');
  const [selectedExpenseOpId, setSelectedExpenseOpId] = useState<string>('production_overhead');
  const [selectedDebitAccount, setSelectedDebitAccount] = useState<string>('627');
  const [selectedCreditAccount, setSelectedCreditAccount] = useState<string>('1121');
  const [selectedBankAccountId, setSelectedBankAccountId] = useState<string>('bidv');
  const [newAmount, setNewAmount] = useState<string>('');
  const [newMethod, setNewMethod] = useState<'unc_ngan_hang' | 'tien_mat'>('unc_ngan_hang');
  const [newCreator, setNewCreator] = useState<string>('Trần Thị Linh (Kế toán trưởng - Phòng Tài chính – Kế toán)');
  const [newNote, setNewNote] = useState<string>('');
  const [isSubmitForApproval, setIsSubmitForApproval] = useState<boolean>(false);
  const [isPrintVoucher, setIsPrintVoucher] = useState<boolean>(false);
  const [isExpenseDropdownOpen, setIsExpenseDropdownOpen] = useState<boolean>(false);
  const [expenseSearchKeyword, setExpenseSearchKeyword] = useState<string>('');

  const handleOpenCreateModal = () => {
    setNewBeneficiary('');
    setNewCategoryTitle('Bảo dưỡng máy móc, điện nước, phụ liệu xưởng sản xuất');
    setSelectedExpenseOpId('production_overhead');
    setSelectedDebitAccount('627');
    setSelectedCreditAccount('1121');
    setSelectedBankAccountId('bidv');
    setNewMethod('unc_ngan_hang');
    setNewAmount('');
    setNewNote('');
    setIsSubmitForApproval(false);
    setIsPrintVoucher(false);
    setIsExpenseDropdownOpen(false);
    setExpenseSearchKeyword('');
    setShowCreateOutflowModal(true);
  };

  const handleSelectExpenseOp = (op: typeof EXPENSE_OPERATION_TYPES[0]) => {
    setNewCategoryTitle(op.label);
    setSelectedExpenseOpId(op.id);
    setSelectedDebitAccount(op.debit);
    if (newMethod === 'tien_mat') {
      setSelectedCreditAccount('1111');
      setSelectedBankAccountId('cash_fund');
    } else {
      setSelectedCreditAccount(op.credit === '1111' ? '1121' : op.credit);
      if (selectedBankAccountId === 'cash_fund') {
        setSelectedBankAccountId('bidv');
      }
    }
    setIsExpenseDropdownOpen(false);
  };

  const handleClearExpenseOp = (e: React.MouseEvent) => {
    e.stopPropagation();
    setNewCategoryTitle('');
    setSelectedExpenseOpId('');
  };

  const handleNewBankAccountChange = (bankId: string) => {
    setSelectedBankAccountId(bankId);
    const bankItem = companyAccounts.find((b) => b.id === bankId);
    if (!bankItem) return;
    if (bankItem.type === 'bank') {
      setNewMethod('unc_ngan_hang');
      setSelectedCreditAccount('1121');
    } else if (bankItem.type === 'cash') {
      setNewMethod('tien_mat');
      setSelectedCreditAccount('1111');
    } else if (bankItem.type === 'offset') {
      setSelectedCreditAccount('331');
    }
  };

  const handleMethodChange = (method: 'unc_ngan_hang' | 'tien_mat') => {
    setNewMethod(method);
    if (method === 'tien_mat') {
      setSelectedCreditAccount('1111');
      setSelectedBankAccountId('cash_fund');
    } else {
      setSelectedCreditAccount('1121');
      if (selectedBankAccountId === 'cash_fund') {
        setSelectedBankAccountId('bidv');
      }
    }
  };

  const handleNewCreditChange = (code: string) => {
    setSelectedCreditAccount(code);
    if (code === '1111') {
      setNewMethod('tien_mat');
      setSelectedBankAccountId('cash_fund');
    } else if (code === '1121' || code === '1122') {
      setNewMethod('unc_ngan_hang');
      if (selectedBankAccountId === 'cash_fund' || selectedBankAccountId === 'offset') {
        setSelectedBankAccountId('bidv');
      }
    } else if (code === '331') {
      setSelectedBankAccountId('offset');
    }
  };

  // Danh sách loại nghiệp vụ chi đã lọc theo từ khóa tìm kiếm
  const filteredExpenseOps = useMemo(() => {
    if (!expenseSearchKeyword.trim()) return EXPENSE_OPERATION_TYPES;
    const kw = expenseSearchKeyword.toLowerCase();
    return EXPENSE_OPERATION_TYPES.filter(
      (op) =>
        op.label.toLowerCase().includes(kw) ||
        op.debit.includes(kw) ||
        op.credit.includes(kw) ||
        op.catLabel.toLowerCase().includes(kw) ||
        (op.groupLabel && op.groupLabel.toLowerCase().includes(kw))
    );
  }, [expenseSearchKeyword]);

  // Phân nhóm nghiệp vụ chi theo Header nhóm chuẩn kế toán giống hình 2
  const groupedExpenseOps = useMemo(() => {
    const groups: { [key: string]: typeof EXPENSE_OPERATION_TYPES } = {};
    filteredExpenseOps.forEach((op) => {
      const grp = op.groupLabel || 'NGHIỆP VỤ KHÁC';
      if (!groups[grp]) groups[grp] = [];
      groups[grp].push(op);
    });
    return groups;
  }, [filteredExpenseOps]);

  // Khi chuyển bước: Reset filter, page & các dòng được chọn
  const [isReconcilingCashflow, setIsReconcilingCashflow] = useState<boolean>(false);
  const [reconcileCashflowAmount, setReconcileCashflowAmount] = useState<number>(0);
  const [reconcileCashflowNote, setReconcileCashflowNote] = useState<string>('');
  const [reconcileCashflowSaving, setReconcileCashflowSaving] = useState<boolean>(false);
  const [accountingSingleLimit, setAccountingSingleLimit] = useState<number>(3000000);
  const [accountingDailyLimit, setAccountingDailyLimit] = useState<number>(100000000);
  const [accountingAutoEnabled, setAccountingAutoEnabled] = useState<boolean>(true);
  const [companyAccounts, setCompanyAccounts] = useState<CompanyBankAccount[]>(COMPANY_BANK_ACCOUNTS);

  useEffect(() => {
    const loadCompanyCashAssets = async () => {
      try {
        const res = await fetch('/api/finance/cash-assets');
        if (!res.ok) return;
        const rows = await res.json();
        if (!Array.isArray(rows) || rows.length === 0) return;
        const mapped: CompanyBankAccount[] = rows.map((r: any) => {
          const isCash = r.type === 'cash';
          const shortName = isCash ? 'Tiền mặt' : (r.bank_name || r.name || 'Ngân hàng');
          const accNum = r.account_number || (isCash ? 'TK-1111' : 'TK-1121');
          const branch = r.branch || '';
          return {
            id: String(r.id),
            bankName: r.bank_name || r.name || shortName,
            bankShortName: shortName,
            accountNumber: accNum,
            branch,
            accountingCode: isCash ? '1111' : '1121',
            type: isCash ? 'cash' : 'bank',
            label: isCash
              ? `${r.name || 'Quỹ tiền mặt'} (${accNum})`
              : `${shortName} - STK: ${accNum}${branch ? ` (${branch})` : ''}`,
          };
        });
        const offsetAcc = COMPANY_BANK_ACCOUNTS.find((a) => a.id === 'offset');
        if (offsetAcc && !mapped.some((a) => a.id === 'offset')) {
          mapped.push(offsetAcc);
        }
        setCompanyAccounts(mapped);
      } catch {}
    };
    loadCompanyCashAssets();
    window.addEventListener('seajong_finance_updated', loadCompanyCashAssets);
    return () => window.removeEventListener('seajong_finance_updated', loadCompanyCashAssets);
  }, []);

  useEffect(() => {
    const syncAccountingSettings = async () => {
      try {
        const res = await fetch('/api/system-settings');
        if (res.ok) {
          const data = await res.json();
          if (data && typeof data === 'object') {
            if (Number(data.accounting_single_limit) > 0) {
              setAccountingSingleLimit(Number(data.accounting_single_limit));
            }
            if (Number(data.accounting_daily_limit) > 0) {
              setAccountingDailyLimit(Number(data.accounting_daily_limit));
            }
            if (data.accounting_auto_enabled !== undefined) {
              setAccountingAutoEnabled(Boolean(data.accounting_auto_enabled));
            }
          }
        }
      } catch {}
    };
    syncAccountingSettings();
    window.addEventListener('seajong_settings_saved', syncAccountingSettings);
    return () => window.removeEventListener('seajong_settings_saved', syncAccountingSettings);
  }, []);
  useEffect(() => {
    setSearchTerm('');
    setFilter1('all');
    setFilter2('all');
    setCurrentPage(1);
    setSelectedOrderIds(new Set());
    setSelectedRequestIds(new Set());
    setSelectedInflowIds(new Set());
    setSelectedOutflowIds(new Set());
  }, [currentStep]);

  // Đồng bộ thời gian thực từ cơ sở dữ liệu
  const loadBackendData = useCallback(() => {
    setIsLoading(true);

    // 1. Tải danh sách đơn hàng thực tế từ DB
    fetch('/api/sales/orders')
      .then((res) => res.json())
      .then((data) => {
        if (data?.orders && Array.isArray(data.orders)) {
          const mappedOrders: OrderApprovalItem[] = data.orders.map((o: any) => {
            const rawGroup = o.customer?.nhom || (o.customer?.id ? 'dai-ly' : 'khach-le');
            const total = Number(o.tongTien) || 0;
            const paid = Number(o.daThanhToan) || 0;
            let st: OrderApprovalItem['status'] = 'cho_duyet';
            if (o.keToanDuyet === 'rejected' || o.trangThai === 'cancelled') st = 'tu_choi';
            else if (o.trangThai === 'completed' || o.trangThai === 'done' || o.trangThaiKho === 'exported') st = 'hoan_tat';
            else if (o.trangThai === 'in_production') st = 'dang_san_xuat';
            else if (o.keToanDuyet === 'approved' || o.trangThai === 'approved') st = 'da_duyet';

            let cName = o.customer?.name || o.nguoiNhan || o.nguoiDatHang || (o.code ? `Khách hàng ${o.code}` : 'Khách vãng lai');
            let cPhone = o.customer?.dienThoai || o.soDienThoai || '';
            let cAddress = o.customer?.address || o.diaChiGiaoHang || '';

            if (!o.customer && o.ghiChu) {
              const match = o.ghiChu.match(/Tên khách hàng:\s*(.*?)\s*Số điện thoại:\s*(.*?)\s*Địa chỉ giao hàng:\s*(.*)/);
              if (match) {
                cName = match[1].trim() || cName;
                cPhone = match[2].trim() || cPhone;
                cAddress = match[3].trim() || cAddress;
              }
            }

            return {
              id: o.id,
              code: o.code || `DBH-${o.id}`,
              customerId: o.customerId ?? o.customer?.id ?? null,
              customerName: cName,
              customerPhone: cPhone,
              customerAddress: cAddress,
              customerGroup: rawGroup,
              outstandingDebt: Number(o.customer?.outstandingDebt) || 0,
              creditLimit: Number(o.customer?.creditLimit ?? o.customer?.hanMucCongNo) || 0,
              orderDate: o.ngayDat ? new Date(o.ngayDat).toLocaleDateString('vi-VN') : (o.createdAt ? new Date(o.createdAt).toLocaleDateString('vi-VN') : ''),
              deliveryDate: o.ngayGiao ? new Date(o.ngayGiao).toLocaleDateString('vi-VN') : '---',
              totalAmount: total,
              paidAmount: paid,
              remainingAmount: Math.max(0, total - paid),
              status: st,
              rawTrangThai: o.trangThai || 'active',
              keToanDuyet: o.keToanDuyet || 'pending',
              trangThaiKho: o.trangThaiKho || 'in_stock',
              ghiChu: o.ghiChu || '',
              itemsSummary: '',
              salesPerson: o.nguoiPhuTrachName || o.nguoiPhuTrach || 'Hệ thống',
            };
          });
          setOrders(mappedOrders);
          setSelectedOrder((prev) => {
            if (!prev) return null;
            return mappedOrders.find((m) => m.id === prev.id) || prev;
          });
        }
      })
      .catch((err) => console.error('Lỗi tải danh sách đơn hàng từ DB:', err));

    // 2. Tải danh sách yêu cầu đề xuất thực tế từ DB (/api/approval-requests)
    fetch('/api/approval-requests')
      .then((res) => res.json())
      .then((json) => {
        const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
        const mappedReqs: RequestApprovalItem[] = rows
          .filter((r: any) => {
            const title = String(r.entityTitle || '').toLowerCase();
            let meta: any = {};
            try { meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata || {}; } catch {}
            const amt = Number(meta?.totalAmount || meta?.soTien || meta?.details?.amount || meta?.amount || 0);
            // Loại bỏ các yêu cầu nghỉ phép, đi muộn về sớm thuộc Phòng Nhân sự (số tiền = 0)
            if ((title.includes('nghỉ phép') || title.includes('đi muộn') || title.includes('về sớm')) && amt === 0) {
              return false;
            }
            return true;
          })
          .map((r: any, idx: number) => {
            let meta: any = {};
            try {
              meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata || {};
            } catch {}
            const ent = String(r.entityType || '').toLowerCase();
            const metaType = String(meta?.type || '').toLowerCase();
            const entCodeUpper = String(r.entityCode || '').toUpperCase();
            let reqType: RequestApprovalItem['type'] = 'hanh_chinh';
            if (ent.includes('purchase') || ent.includes('vat_tu') || entCodeUpper.startsWith('PR-') || entCodeUpper.startsWith('PO-')) reqType = 'vat_tu';
            else if (ent.includes('advance') || metaType.includes('advance') || entCodeUpper.startsWith('YC-') || entCodeUpper.startsWith('YCU-')) reqType = 'tam_ung';
            else if (ent.includes('business_trip') || metaType.includes('trip')) reqType = 'cong_tac';

            const amt = Number(meta?.totalAmount || meta?.soTien || meta?.details?.amount || meta?.amount || 0);
            const rawSt = String(r.status || 'pending').toLowerCase();
            const st: RequestApprovalItem['status'] =
              rawSt === 'completed'
                ? 'da_giai_ngan'
                : rawSt === 'approved'
                ? 'da_duyet'
                : rawSt === 'rejected'
                ? 'tu_choi'
                : 'cho_duyet';

            const rawPr = String(r.priority || 'normal').toLowerCase();
            const pr: RequestApprovalItem['priority'] =
              rawPr === 'urgent' ? 'urgent' : rawPr === 'high' ? 'high' : 'normal';

            return {
              id: String(r.id || `req-${idx + 1}`),
              code: String(r.entityCode || meta?.personalRequestId || `YCD-${String(idx + 1).padStart(4, '0')}`),
              type: reqType,
              title: String(r.entityTitle || 'Yêu cầu phê duyệt'),
              department: String(r.department || meta?.departmentName || (ent.includes('purchase') ? 'Phòng Mua hàng' : 'Phòng ban Seajong')),
              proposer: String(r.requestedByName || meta?.employeeName || 'Cán bộ Seajong'),
              requestDate: r.createdAt ? new Date(r.createdAt).toLocaleDateString('vi-VN') : '',
              amount: amt,
              priority: pr,
              status: st,
              reason: String(meta?.reason || meta?.details?.reason || r.note || r.entityTitle || ''),
              metadata: meta,
            };
          });
        setRequests(mappedReqs);
      })
      .catch((err) => console.error('Lỗi tải danh sách yêu cầu từ DB:', err));

    // 3. Tải dữ liệu dòng tiền vào thực tế từ DB (/api/finance/payment-notifications & /api/debts/receivables)
    Promise.all([
      fetch('/api/finance/payment-notifications?limit=100').then((r) => (r.ok ? r.json() : { items: [] })).catch(() => ({ items: [] })),
      fetch('/api/debts/receivables').then((r) => (r.ok ? r.json() : [])).catch(() => []),
    ])
      .then(([notifData, recData]) => {
        const notifItems = Array.isArray(notifData?.items) ? notifData.items : Array.isArray(notifData?.data) ? notifData.data : [];
        const mappedFromNotifs: CashInflowItem[] = notifItems.map((n: any) => ({
          id: String(n.id),
          code: n.code || `PT-${n.id}`,
          source: 'thu_no_khach',
          sourceTitle: n.saleOrder?.code ? `Thu tiền đơn hàng ${n.saleOrder.code}` : 'Thu hồi công nợ bán hàng',
          payerName: n.customer?.name || 'Khách hàng Seajong',
          method: n.paymentMethod === 'cash' ? 'tien_mat' : 'ngan_hang',
          accountDebit: n.paymentMethod === 'cash' ? 'TK 1111 (Quỹ tiền mặt Seajong)' : 'TK 1121 (Ngân hàng Seajong)',
          accountCredit: 'TK 131 (Phải thu khách hàng)',
          date: n.createdAt ? new Date(n.createdAt).toLocaleDateString('vi-VN') : '',
          amount: Number(n.amount) || 0,
          status: n.status === 'verified' ? 'da_doi_soat' : 'cho_thu',
          voucherCode: n.code,
          bankAccountId: n.paymentMethod === 'cash' ? 'cash_fund' : 'vcb',
          note: n.note || '',
        }));

        const recRows = Array.isArray(recData) ? recData : [];
        const mappedFromRecs: CashInflowItem[] = recRows
          .filter((r: any) => Number(r.paidAmount || r.remainingAmount) > 0)
          .slice(0, 60)
          .map((r: any) => {
            const isPaid = Number(r.paidAmount) > 0 && Number(r.remainingAmount) <= 0;
            const amt = isPaid ? Number(r.paidAmount) : Number(r.remainingAmount) || Number(r.paidAmount) || 0;
            return {
              id: `rec-${r.id}`,
              code: r.code || `PT-${r.id}`,
              source: 'thu_no_khach',
              sourceTitle: r.projectName || 'Thu hồi công nợ đại lý phân phối',
              payerName: r.customerName || 'Khách hàng Seajong',
              method: 'ngan_hang',
              accountDebit: 'TK 1121 (Vietcombank CN Hà Nội)',
              accountCredit: 'TK 131 (Phải thu khách hàng)',
              date: r.dueDate || '',
              amount: amt,
              status: isPaid ? 'da_doi_soat' : 'cho_thu',
              voucherCode: isPaid ? r.code : undefined,
              bankAccountId: 'vcb',
              note: r.notes || r.projectName || '',
            };
          });

        setInflows(mappedFromNotifs.length > 0 ? [...mappedFromNotifs, ...mappedFromRecs] : mappedFromRecs);
      })
      .catch((err) => console.error('Lỗi tải dữ liệu tiền vào từ DB:', err));

    // 4. Tải dữ liệu các lệnh chi tiền & yêu cầu liên quan đến tiền đã được Giám đốc phê duyệt từ DB
    fetch('/api/finance/payment-orders')
      .then((res) => res.json())
      .then((data) => {
        const orderList = Array.isArray(data)
          ? data
          : Array.isArray(data?.orders)
          ? data.orders
          : Array.isArray(data?.data)
          ? data.data
          : [];

        if (orderList.length > 0) {
          const mapped: CashOutflowItem[] = orderList.map((o: any) => {
            const isExecuted =
              o.status === 'executed' ||
              o.status === 'completed' ||
              o.status === 'da_chi' ||
              Boolean(o.voucherId);

            let cat: CashOutflowItem['category'] = 'no_ncc';
            const refTypeLower = String(o.refType || o.ref_type || '').toLowerCase();
            const refCodeUpper = String(o.refCode || o.ref_code || o.orderCode || '').toUpperCase();
            const debitAcc = String(o.debitAccount || o.debit_account || '');

            if (refTypeLower.includes('advance') || debitAcc === '141' || refCodeUpper.startsWith('YC-') || refCodeUpper.startsWith('YCU-')) {
              cat = 'tam_ung';
            } else if (refTypeLower.includes('payroll') || debitAcc === '334' || refCodeUpper.startsWith('LUONG-')) {
              cat = 'luong_van_hanh';
            } else if (refTypeLower.includes('pvd')) {
              cat = 'ma_pvd';
            } else if (refTypeLower.includes('tender')) {
              cat = 'dong_thau';
            }

            const isCash =
              o.paymentMethod === 'cash' ||
              o.paymentMethod === 'tien_mat' ||
              o.method === 'tien_mat';

            return {
              id: String(o.id),
              code: o.orderCode || o.refCode || `LC-${o.id}`,
              category: cat,
              categoryTitle: o.title || o.purpose || o.description || 'Lệnh chi thanh toán đã phê duyệt',
              beneficiary: o.beneficiaryName || 'Đối tác / Cán bộ thụ hưởng',
              method: isCash ? 'tien_mat' : 'unc_ngan_hang',
              accountDebit:
                o.accountDebit ||
                (cat === 'tam_ung'
                  ? 'TK 141 (Tạm ứng)'
                  : cat === 'luong_van_hanh'
                  ? 'TK 334 (Phải trả NLĐ)'
                  : 'TK 331 (Phải trả NCC)'),
              accountCredit: isCash
                ? 'TK 1111 (Quỹ tiền mặt)'
                : 'TK 1121 (Tiền gửi ngân hàng)',
              dueDate:
                o.dueDate ||
                (o.createdAt
                  ? new Date(o.createdAt).toLocaleDateString('vi-VN')
                  : new Date().toLocaleDateString('vi-VN')),
              amount: Number(o.amount) || 0,
              status: isExecuted ? 'da_chi' : 'cho_chi',
              voucherCode: o.voucherId || o.voucherCode || (isExecuted ? o.refCode : undefined),
              note: o.approvalNote || o.purpose || o.description || '',
              approvedBy: o.approvedBy || 'Lê Công Vụ (Giám đốc)',
              approvedDate: o.approvedDate || (o.createdAt ? new Date(o.createdAt).toLocaleDateString('vi-VN') : ''),
            };
          });
          setOutflows(mapped);
        }
      })
      .catch((err) => console.error('Lỗi tải lệnh chi từ DB:', err))
      .finally(() => setIsLoading(false));

    // 3. Tải danh sách nhân viên thực tế từ Database (bảng Employee)
    fetch('/api/hr/employees?pageSize=100')
      .then((res) => res.json())
      .then((data) => {
        if (data?.employees && Array.isArray(data.employees) && data.employees.length > 0) {
          const mapped: FinanceEmployeeOption[] = data.employees.map((emp: any) => {
            const pos = emp.positionTitle || (emp.position?.startsWith('vtr') ? 'Cán bộ' : emp.position) || 'Cán bộ';
            const dept = emp.departmentName || 'Công ty CP Seajong';
            const isChief = emp.fullName?.toLowerCase().includes('linh') || pos?.toLowerCase().includes('kế toán trưởng');
            const formattedPos = isChief ? 'Kế toán trưởng' : pos;
            const text = `${emp.fullName} (${formattedPos} - ${dept})`;
            return {
              value: text,
              label: text,
              role: formattedPos,
              isChief,
            };
          });

          // Sắp xếp: Kế toán trưởng lên đầu tiên, sau đó đến Phòng Tài chính - Kế toán, Ban Giám đốc...
          mapped.sort((a, b) => {
            if (a.isChief) return -1;
            if (b.isChief) return 1;
            if (a.label.includes('Tài chính') || a.label.includes('Kế toán')) return -1;
            if (b.label.includes('Tài chính') || b.label.includes('Kế toán')) return 1;
            if (a.label.includes('Giám đốc')) return -1;
            if (b.label.includes('Giám đốc')) return 1;
            return a.label.localeCompare(b.label, 'vi');
          });

          setFinanceEmployees(mapped);
        }
      })
      .catch((err) => console.log('Sử dụng danh sách nhân viên thực tế fallback:', err));
  }, []);

  useEffect(() => {
    loadBackendData();
  }, [loadBackendData]);

  useFinanceRealtimeSync(() => {
    loadBackendData();
  });


  // ── NẠP CHI TIẾT ĐƠN HÀNG & VẬT TƯ SẢN XUẤT KHI MỞ OFFCANVAS BƯỚC 1 ──
  useEffect(() => {
    const orderId = selectedOrder?.id;
    setShowItemsOffcanvas(false);
    if (!orderId) {
      setOrderDetails([]);
      setOrderFullDetail(null);
      setProductionItemIds([]);
      return;
    }

    let cancelled = false;
    const fetchOrderDetail = async () => {
      setFetchingOrderDetails(true);
      try {
        const res = await fetch(`/api/plan-finance/sales/${encodeURIComponent(orderId)}`);
        if (!res.ok) return;
        const json = await res.json();
        if (cancelled) return;
        const detail = json?.data || json;
        setOrderFullDetail(detail || null);
        const items = Array.isArray(detail?.items) ? detail.items : [];
        setOrderDetails(items);
        if (items.length > 0) {
          setSelectedItemIdForBreakdown(String(items[0].id));
        } else {
          setSelectedItemIdForBreakdown(null);
        }

        if (detail?.keToanDuyet === 'approved' && Array.isArray(detail?.productionItemIds)) {
          setProductionItemIds(detail.productionItemIds.map((id: any) => String(id)));
        } else {
          const defaultProdIds = items
            .filter(
              (it: any) =>
                (Number(it.missingQty || 0) > 0 || detail?.trangThaiKho === 'out_of_stock') &&
                it.isManufactured
            )
            .map((it: any) => String(it.id));
          setProductionItemIds(defaultProdIds);
        }

        const initialQuantities: Record<string, number> = {};
        if (detail?.productionQuantities && typeof detail.productionQuantities === 'object') {
          Object.entries(detail.productionQuantities).forEach(([k, v]) => {
            initialQuantities[k] = Number(v) || 0;
          });
        }
        items.forEach((it: any) => {
          if (initialQuantities[it.id] === undefined) {
            initialQuantities[it.id] = Number(it.missingQty || 0) > 0 ? Number(it.missingQty) : Number(it.soLuong || 1);
          }
        });
        setProductionQuantities(initialQuantities);

        // Khởi tạo ngày hoàn thành sản xuất từ ngày giao hàng của đơn hàng
        const rawDeliveryDate = detail?.ngayGiao || selectedOrder?.deliveryDate || '';
        let initialDueDate = '';
        if (rawDeliveryDate) {
          if (/^\d{4}-\d{2}-\d{2}/.test(rawDeliveryDate)) {
            initialDueDate = rawDeliveryDate.slice(0, 10);
          } else {
            const parts = rawDeliveryDate.split('/');
            if (parts.length === 3) {
              initialDueDate = `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
            }
          }
        }
        const todayStr = new Date().toISOString().slice(0, 10);
        if (!initialDueDate || initialDueDate < todayStr) {
          initialDueDate = todayStr;
        }
        setProductionDueDate(initialDueDate);

        setSelectedOrder((prev) => {
          if (!prev || prev.id !== orderId) return prev;
          return {
            ...prev,
            outstandingDebt: Number(detail?.customer?.outstandingDebt ?? prev.outstandingDebt ?? 0),
            creditLimit: Number(detail?.customer?.creditLimit ?? prev.creditLimit ?? 0),
            rawTrangThai: detail?.trangThai || prev.rawTrangThai,
            keToanDuyet: detail?.keToanDuyet || prev.keToanDuyet,
            trangThaiKho: detail?.trangThaiKho || prev.trangThaiKho,
            ghiChu: detail?.ghiChu ?? prev.ghiChu,
            purchaseRequestCode: detail?.purchaseRequestCode ?? prev.purchaseRequestCode,
            stockMovementCode: detail?.stockMovementCode ?? prev.stockMovementCode,
            hasLenhXuatKho: Boolean(detail?.hasLenhXuatKho ?? prev.hasLenhXuatKho),
          };
        });
      } catch (err) {
        console.error('Lỗi tải chi tiết đơn hàng:', err);
      } finally {
        if (!cancelled) {
          setFetchingOrderDetails(false);
        }
      }
    };

    fetchOrderDetail();
    return () => {
      cancelled = true;
    };
  }, [selectedOrder?.id]);

  // ── XỬ LÝ HÀNH ĐỘNG BƯỚC 1: DUYỆT / TỪ CHỐI / XÓA ĐƠN HÀNG ──
  const handleApproveOrder = async (orderId: string) => {
    setIsSubmittingOrderAction(true);
    try {
      const sanitizedQuantities: Record<string, number> = {};
      Object.entries(productionQuantities).forEach(([k, v]) => {
        const n = Number(v);
        if (!isNaN(n) && n > 0) sanitizedQuantities[k] = n;
      });

      const res = await fetch(`/api/plan-finance/sales/${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          keToanDuyet: 'approved',
          productionItemIds,
          productionQuantities: sanitizedQuantities,
          productionDueDate,
          approvedBy: 'Trần Thị Linh (Kế toán trưởng)',
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Không thể phê duyệt đơn hàng');
      }
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? { ...o, status: 'da_duyet', keToanDuyet: 'approved' } : o
        )
      );
      setSelectedOrder(null);
      notifyFinanceUpdated();
      loadBackendData();
      onShowToast?.(
        'success',
        'Đã duyệt đơn hàng',
        'Đơn hàng đã được Kế toán phê duyệt, tự động cập nhật công nợ và điều phối kho / sản xuất.'
      );
    } catch (err: any) {
      console.error('Lỗi duyệt đơn hàng:', err);
      onShowToast?.('error', 'Lỗi phê duyệt', err?.message || 'Không thể duyệt đơn hàng');
    } finally {
      setIsSubmittingOrderAction(false);
    }
  };

  const [rejectOrderTarget, setRejectOrderTarget] = useState<{ id: string; code?: string; customerName?: string } | null>(null);

  const handleRejectOrder = async (orderId: string, rejectionReason: string) => {
    setIsSubmittingOrderAction(true);
    try {
      const res = await fetch(`/api/plan-finance/sales/${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          keToanDuyet: 'rejected',
          trangThai: 'cancelled',
          rejectionReason,
          ghiChu: rejectionReason,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Không thể từ chối đơn hàng');
      }
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? { ...o, status: 'tu_choi', keToanDuyet: 'rejected' } : o
        )
      );
      setSelectedOrder(null);
      setRejectOrderTarget(null);
      notifyFinanceUpdated();
      loadBackendData();
      onShowToast?.(
        'warning',
        'Đã từ chối đơn hàng',
        `Đơn hàng ${selectedOrder?.code || ''} đã chuyển sang trạng thái Từ chối. Lý do: ${rejectionReason}`
      );
    } catch (err: any) {
      console.error('Lỗi từ chối đơn hàng:', err);
      onShowToast?.('error', 'Lỗi cập nhật', err?.message || 'Không thể từ chối đơn hàng');
    } finally {
      setIsSubmittingOrderAction(false);
    }
  };

  const handleSubmitOrderToDirector = () => {
    onShowToast?.(
      'info',
      'Trình Giám đốc',
      `Đã gửi trình Giám đốc phê duyệt đơn hàng ${selectedOrder?.code || ''}!`
    );
  };

  const handleDeleteSingleOrder = async (orderId: string) => {
    setIsSubmittingOrderAction(true);
    try {
      const res = await fetch(`/api/plan-finance/sales/${encodeURIComponent(orderId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Không thể xóa đơn hàng');
      }
      const deletedCode = selectedOrder?.code || orderId;
      setOrders((prev) => prev.filter((o) => o.id !== orderId));
      setSelectedOrderIds((prev) => {
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
      setShowSingleOrderDeleteConfirm(false);
      setSelectedOrder(null);
      notifyFinanceUpdated();
      loadBackendData();
      onShowToast?.('success', 'Đã xóa đơn hàng', `Đã xóa đơn hàng ${deletedCode} khỏi hệ thống.`);
    } catch (err: any) {
      console.error('Lỗi xóa đơn hàng:', err);
      onShowToast?.('error', 'Lỗi xóa đơn hàng', err?.message || 'Không thể xóa đơn hàng');
    } finally {
      setIsSubmittingOrderAction(false);
    }
  };

  const currentSelectedCount = useMemo(() => {
    if (currentStep === 1) return selectedOrderIds.size;
    if (currentStep === 2) return selectedRequestIds.size;
    if (currentStep === 3) return selectedInflowIds.size;
    return selectedOutflowIds.size;
  }, [currentStep, selectedOrderIds, selectedRequestIds, selectedInflowIds, selectedOutflowIds]);

  const handleDeleteSelectedItems = async () => {
    if (currentStep === 1) {
      const idsToDelete = Array.from(selectedOrderIds);
      const count = idsToDelete.length;
      await Promise.allSettled(
        idsToDelete.map((id) =>
          fetch(`/api/plan-finance/sales/${encodeURIComponent(id)}`, { method: 'DELETE' })
        )
      );
      setOrders((prev) => prev.filter((o) => !selectedOrderIds.has(o.id)));
      setSelectedOrderIds(new Set());
      setShowDeleteConfirm(false);
      notifyFinanceUpdated();
      loadBackendData();
      onShowToast?.('success', 'Đã xóa đơn hàng', `Đã xóa thành công ${count} đơn hàng khỏi hệ thống.`);
    } else if (currentStep === 2) {
      const count = selectedRequestIds.size;
      setRequests((prev) => prev.filter((r) => !selectedRequestIds.has(r.id)));
      setSelectedRequestIds(new Set());
      setShowDeleteConfirm(false);
      notifyFinanceUpdated();
      onShowToast?.('success', 'Đã xóa yêu cầu', `Đã xóa thành công ${count} yêu cầu đề xuất khỏi hệ thống.`);
    } else if (currentStep === 3) {
      const count = selectedInflowIds.size;
      setInflows((prev) => prev.filter((inf) => !selectedInflowIds.has(inf.id)));
      setSelectedInflowIds(new Set());
      setShowDeleteConfirm(false);
      notifyFinanceUpdated();
      onShowToast?.('success', 'Đã xóa phiếu thu', `Đã xóa thành công ${count} giao dịch dòng vào khỏi hệ thống.`);
    } else if (currentStep === 4) {
      const count = selectedOutflowIds.size;
      setOutflows((prev) => prev.filter((out) => !selectedOutflowIds.has(out.id)));
      setSelectedOutflowIds(new Set());
      setShowDeleteConfirm(false);
      notifyFinanceUpdated();
      onShowToast?.('success', 'Đã xóa lệnh chi', `Đã xóa thành công ${count} lệnh chi tiền khỏi hệ thống.`);
    }
  };

  // ── XỬ LÝ HÀNH ĐỘNG BƯỚC 2: DUYỆT YÊU CẦU ──
  const handleApproveRequest = (reqId: string) => {
    const target = requests.find((r) => r.id === reqId);
    setRequests((prev) =>
      prev.map((r) => (r.id === reqId ? { ...r, status: 'da_duyet' } : r))
    );
    // Tự động thêm một lệnh chi tiền chờ giải ngân ở Bước 4
    if (target) {
      const newOutflow: CashOutflowItem = {
        id: `out-auto-${Date.now()}`,
        code: `LC-${Date.now().toString().slice(-6)}`,
        category: 'tam_ung',
        categoryTitle: target.title,
        beneficiary: target.proposer,
        method: 'unc_ngan_hang',
        accountDebit: 'TK 331/141',
        accountCredit: 'TK 1121',
        dueDate: new Date().toLocaleDateString('vi-VN'),
        amount: target.amount,
        status: 'cho_chi',
        note: `Giải ngân tự động theo Yêu cầu ${target.code}`,
      };
      setOutflows((prev) => [newOutflow, ...prev]);
    }
    notifyFinanceUpdated();
    onShowToast?.('success', 'Đã duyệt yêu cầu', 'Yêu cầu đã được duyệt và tự động sinh Lệnh chi tiền ở Bước 4.');
  };

  const handleRejectRequest = (reqId: string) => {
    setRequests((prev) =>
      prev.map((r) => (r.id === reqId ? { ...r, status: 'tu_choi' } : r))
    );
    notifyFinanceUpdated();
    onShowToast?.('warning', 'Đã từ chối', 'Yêu cầu đã bị từ chối phê duyệt.');
  };

  // ── XỬ LÝ HÀNH ĐỘNG BƯỚC 4: GIẢI NGÂN LỆNH CHI ──
  const handleExecutePayout = async (outflowItem: CashOutflowItem) => {
    try {
      const res = await fetch(`/api/finance/payment-orders/${outflowItem.id}/execute`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          executedBy: payoutExecutor,
          executedDate: payoutExecutionDate,
          paymentMethod: payoutMethod,
          bankAccountId: payoutBankAccountId || '',
          cashAssetId: payoutBankAccountId || '',
          accountDebit: payoutDebitAccount || outflowItem.accountDebit,
          accountCredit: payoutCreditAccount || outflowItem.accountCredit,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShowToast?.(
          'error',
          'Giải ngân thất bại',
          data?.error || data?.message || `Máy chủ từ chối thao tác giải ngân (HTTP ${res.status}).`
        );
        return null;
      }
      const voucherNum = data?.voucherCode || `PC-${Date.now().toString().slice(-6)}`;

      setOutflows((prev) =>
        prev.map((o) =>
          o.id === outflowItem.id
            ? {
                ...o,
                status: 'da_chi',
                method: payoutMethod,
                voucherCode: voucherNum,
                accountDebit: payoutDebitAccount || o.accountDebit,
                accountCredit: payoutCreditAccount || o.accountCredit,
              }
            : o
        )
      );
      notifyFinanceUpdated();
      onShowToast?.(
        'success',
        'Giải ngân và hạch toán thành công',
        `Đã xuất quỹ ${formatVND(outflowItem.amount)} bởi ${payoutExecutor}, tự động lập Phiếu chi ${voucherNum} và ghi sổ kép Nhật ký chung.`
      );
      return voucherNum;
    } catch (err) {
      console.error('Lỗi giải ngân lệnh chi:', err);
      onShowToast?.(
        'error',
        'Lỗi kết nối khi giải ngân',
        'Không thể kết nối máy chủ để xác nhận chi tiền. Vui lòng thử lại sau.'
      );
      return null;
    }
  };

  const handleCreateOutflow = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBeneficiary.trim() || !newAmount || Number(newAmount) <= 0) {
      onShowToast?.('warning', 'Thiếu thông tin', 'Vui lòng nhập đối tượng thụ hưởng và số tiền hợp lệ.');
      return;
    }
    const newCode = `LC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Date.now().toString().slice(-2)}`;
    const autoLimit = accountingSingleLimit;
    const isAutoEnabled = accountingAutoEnabled;
    const numAmount = Number(newAmount);
    const todayStr = new Date().toLocaleDateString('vi-VN');
    const todayDisbursedTotal = outflows
      .filter((o) => String(o.dueDate || '').includes(todayStr) && o.status === 'da_chi')
      .reduce((s, o) => s + (Number(o.amount) || 0), 0);
    const isOverLimit = numAmount > autoLimit || (todayDisbursedTotal + numAmount > accountingDailyLimit);
    const mustSubmitApproval = !isAutoEnabled || isOverLimit;
    const willSubmitForApproval = mustSubmitApproval || isSubmitForApproval;

    const debitAccObj = STANDARD_DEBIT_ACCOUNTS.find((a) => a.code === selectedDebitAccount);
    const creditAccObj = ACCOUNTING_CREDIT_ACCOUNTS.find((a) => a.code === selectedCreditAccount);
    const bankItem = companyAccounts.find((b) => b.id === selectedBankAccountId);

    const accountCreditDisplay = bankItem && bankItem.type === 'bank'
      ? `TK ${selectedCreditAccount} (${bankItem.bankShortName} - STK ${bankItem.accountNumber})`
      : (creditAccObj ? `TK ${creditAccObj.code} (${creditAccObj.name.replace(/^[\d]+\s*-\s*/, '')})` : `TK ${selectedCreditAccount}`);

    const newItem: CashOutflowItem = {
      id: `out-${Date.now()}`,
      code: newCode,
      category: 'no_ncc',
      categoryTitle: newCategoryTitle.trim() || 'Bảo dưỡng máy móc, điện nước, phụ liệu xưởng sản xuất',
      beneficiary: newBeneficiary.trim(),
      method: newMethod,
      accountDebit: debitAccObj ? `TK ${debitAccObj.code} (${debitAccObj.name.replace(/^[\d]+\s*-\s*/, '')})` : `TK ${selectedDebitAccount}`,
      accountCredit: accountCreditDisplay,
      dueDate: new Date().toLocaleDateString('vi-VN'),
      amount: numAmount,
      status: willSubmitForApproval ? 'cho_chi' : 'da_chi',
      voucherCode: willSubmitForApproval
        ? undefined
        : `PC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Date.now().toString().slice(-2)}`,
      note: newNote.trim() ? `${newNote.trim()} (Người đề xuất: ${newCreator})` : `(Người đề xuất: ${newCreator})`,
    };
    setOutflows((prev) => [newItem, ...prev]);
    setShowCreateOutflowModal(false);
    setNewBeneficiary('');
    setNewCategoryTitle('Bảo dưỡng máy móc, điện nước, phụ liệu xưởng sản xuất');
    setSelectedExpenseOpId('production_overhead');
    setSelectedDebitAccount('627');
    setSelectedCreditAccount('1121');
    setSelectedBankAccountId('bidv');
    setNewMethod('unc_ngan_hang');
    setNewAmount('');
    setNewNote('');
    setIsSubmitForApproval(false);
    notifyFinanceUpdated();

    if (willSubmitForApproval) {
      onShowToast?.(
        'success',
        'Đã trình duyệt lệnh chi',
        `Đã lập và gửi trình duyệt Lệnh chi ${newCode} (${formatVND(newItem.amount)}) tới Ban Giám đốc phê duyệt.`
      );
    } else {
      onShowToast?.(
        'success',
        'Đã xác nhận tự động chi',
        `Lệnh chi ${newCode} (${formatVND(newItem.amount)}) trong hạn mức quy định đã được Kế toán duyệt và giải ngân thành công.`
      );
    }
    if (isPrintVoucher) {
      setIsPrintVoucher(false);
      setTimeout(() => {
        onShowToast?.('info', 'In phiếu chi', `Đang kết xuất Phiếu chi cho Lệnh chi ${newCode}...`);
        window.print();
      }, 500);
    }
  };

  // ══════════════════════════════════════════════════════════════════
  // LỌC DỮ LIỆU THEO TỪNG BƯỚC
  // ══════════════════════════════════════════════════════════════════

  // Bước 1: Duyệt đơn hàng
  const filteredOrders = useMemo(() => {
    return orders.filter((item) => {
      const matchSearch =
        !searchTerm ||
        item.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.customerName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.customerPhone.includes(searchTerm) ||
        item.salesPerson.toLowerCase().includes(searchTerm.toLowerCase());
      const matchStatus = filter1 === 'all' || item.status === filter1;
      const matchGroup = filter2 === 'all' || item.customerGroup === filter2;
      return matchSearch && matchStatus && matchGroup;
    });
  }, [orders, searchTerm, filter1, filter2]);

  // Bước 2: Duyệt yêu cầu
  const filteredRequests = useMemo(() => {
    return requests.filter((item) => {
      const matchSearch =
        !searchTerm ||
        item.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.proposer.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.department.toLowerCase().includes(searchTerm.toLowerCase());
      const matchStatus = filter1 === 'all' || item.status === filter1;
      const matchType = filter2 === 'all' || item.type === filter2;
      return matchSearch && matchStatus && matchType;
    });
  }, [requests, searchTerm, filter1, filter2]);

  // Bước 3: Tiền vào
  const filteredInflows = useMemo(() => {
    return inflows.filter((item) => {
      const matchSearch =
        !searchTerm ||
        item.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.payerName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.sourceTitle.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.note.toLowerCase().includes(searchTerm.toLowerCase());
      const matchMethod = filter1 === 'all' || item.method === filter1;
      const matchSource = filter2 === 'all' || item.source === filter2;
      return matchSearch && matchMethod && matchSource;
    });
  }, [inflows, searchTerm, filter1, filter2]);

  // Bước 4: Tiền ra
  const filteredOutflows = useMemo(() => {
    return outflows.filter((item) => {
      const matchSearch =
        !searchTerm ||
        item.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.beneficiary.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.categoryTitle.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.note.toLowerCase().includes(searchTerm.toLowerCase());
      const matchStatus = filter1 === 'all' || item.status === filter1;
      const matchMethod = filter2 === 'all' || item.method === filter2;
      return matchSearch && matchStatus && matchMethod;
    });
  }, [outflows, searchTerm, filter1, filter2]);

  // ══════════════════════════════════════════════════════════════════
  // CẤU HÌNH TABLE TOOLBAR THEO TỪNG BƯỚC
  // ══════════════════════════════════════════════════════════════════

  const toolbarFilters = useMemo((): TableToolbarFilter[] => {
    if (currentStep === 1) {
      // Trích xuất các nhóm khách hàng thực tế xuất hiện trong dữ liệu DB
      const existingGroups = Array.from(new Set(orders.map((o) => o.customerGroup).filter(Boolean)));
      const dynamicGroupOptions = existingGroups.map((grpCode) => {
        const info = getCustomerGroupInfo(grpCode);
        return {
          value: grpCode,
          label: info.name,
        };
      });

      return [
        {
          id: 'order-status',
          ariaLabel: 'Trạng thái đơn hàng',
          value: filter1,
          onChange: setFilter1,
          options: [
            { value: 'all', label: 'Tất cả trạng thái' },
            { value: 'cho_duyet', label: 'Chờ duyệt' },
            { value: 'da_duyet', label: 'Đã phê duyệt' },
            { value: 'dang_san_xuat', label: 'Đang sản xuất' },
            { value: 'hoan_tat', label: 'Hoàn tất' },
            { value: 'tu_choi', label: 'Từ chối' },
          ],
        },
        {
          id: 'order-group',
          ariaLabel: 'Phân loại khách hàng',
          value: filter2,
          onChange: setFilter2,
          options: [
            { value: 'all', label: 'Tất cả khách hàng' },
            ...dynamicGroupOptions,
          ],
        },
      ];
    }

    if (currentStep === 2) {
      return [
        {
          id: 'req-status',
          ariaLabel: 'Trạng thái yêu cầu',
          value: filter1,
          onChange: setFilter1,
          options: [
            { value: 'all', label: 'Tất cả trạng thái' },
            { value: 'cho_duyet', label: 'Chờ duyệt chi' },
            { value: 'da_duyet', label: 'Đã duyệt chi' },
            { value: 'da_giai_ngan', label: 'Đã lập lệnh chi' },
            { value: 'tu_choi', label: 'Đã từ chối' },
          ],
        },
        {
          id: 'req-type',
          ariaLabel: 'Phân loại yêu cầu',
          value: filter2,
          onChange: setFilter2,
          options: [
            { value: 'all', label: 'Tất cả loại yêu cầu' },
            { value: 'vat_tu', label: 'Mua vật tư đồng thau' },
            { value: 'tam_ung', label: 'Tạm ứng công tác' },
            { value: 'hanh_chinh', label: 'Bảo trì và vận hành' },
          ],
        },
      ];
    }

    if (currentStep === 3) {
      return [
        {
          id: 'inflow-method',
          ariaLabel: 'Hình thức thanh toán',
          value: filter1,
          onChange: setFilter1,
          options: [
            { value: 'all', label: 'Tất cả hình thức' },
            { value: 'ngan_hang', label: 'Ngân hàng (TK 1121)' },
            { value: 'tien_mat', label: 'Tiền mặt (TK 1111)' },
          ],
        },
        {
          id: 'inflow-source',
          ariaLabel: 'Nguồn thu',
          value: filter2,
          onChange: setFilter2,
          options: [
            { value: 'all', label: 'Tất cả nguồn thu' },
            { value: 'thu_no_khach', label: 'Thu nợ khách hàng (131)' },
            { value: 'ban_le', label: 'Doanh thu bán lẻ (511)' },
            { value: 'hoan_ung', label: 'Thu hoàn ứng (141)' },
            { value: 'vay_ngan_hang', label: 'Vay tín dụng (341)' },
          ],
        },
      ];
    }

    // currentStep === 4
    return [
      {
        id: 'outflow-status',
        ariaLabel: 'Trạng thái giải ngân',
        value: filter1,
        onChange: setFilter1,
        options: [
          { value: 'all', label: 'Tất cả trạng thái' },
          { value: 'cho_chi', label: 'Chờ giải ngân' },
          { value: 'da_chi', label: 'Đã xuất quỹ' },
        ],
      },
      {
        id: 'outflow-method',
        ariaLabel: 'Phương thức chi',
        value: filter2,
        onChange: setFilter2,
        options: [
          { value: 'all', label: 'Tất cả hình thức' },
          { value: 'unc_ngan_hang', label: 'Ủy nhiệm chi (UNC)' },
          { value: 'tien_mat', label: 'Phiếu chi tiền mặt' },
        ],
      },
    ];
  }, [currentStep, filter1, filter2, orders]);

  const toolbarMenuItems: TableToolbarMenuItem[] = useMemo(() => [
    {
      id: 'refresh',
      label: 'Làm mới dữ liệu',
      icon: <ArrowRepeat size={14} />,
      onClick: () => {
        loadBackendData();
        onShowToast?.('success', 'Đã đồng bộ', 'Dữ liệu luồng tiền đã được cập nhật mới nhất');
      },
    },
    {
      id: 'print-list',
      label: 'In bảng dữ liệu',
      icon: <Printer size={14} />,
      onClick: () => window.print(),
    },
    {
      id: 'export-csv',
      label: 'Xuất file dữ liệu (CSV)',
      icon: <FileEarmarkExcel size={14} />,
      onClick: () => {
        onShowToast?.('info', 'Xuất dữ liệu', 'Đang kết xuất bảng dữ liệu sang tệp bảng tính Excel');
      },
    },
  ], [loadBackendData, onShowToast]);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        backgroundColor: '#ffffff',
      }}
    >


      {/* ── B. COMPONENT TABLETOOLBAR CHUẨN DOANH NGHIỆP ── */}
      <TableToolbar
        searchValue={searchTerm}
        onSearchChange={(val) => {
          setSearchTerm(val);
          setCurrentPage(1);
        }}
        searchPlaceholder={
          currentStep === 1
            ? 'Tìm mã đơn hàng, tên khách hàng, số điện thoại...'
            : currentStep === 2
            ? 'Tìm mã yêu cầu, tiêu đề đề xuất, phòng ban, người đề xuất...'
            : currentStep === 3
            ? 'Tìm mã phiếu thu, đối tượng nộp tiền, nội dung ghi nhận...'
            : 'Tìm mã lệnh chi, nhà cung cấp thụ hưởng, nội dung chi tiền...'
        }
        filters={toolbarFilters}
        rightActions={
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Button
              variant="outline"
              size="sm"
              className="!hidden sm:!inline-flex"
              onClick={() => onShowToast?.('info', 'Xuất Excel', 'Đang trích xuất dữ liệu dòng tiền ra file Excel.')}
              leftIcon={<FileEarmarkExcel size={14} color="#16a34a" />}
            >
              Xuất Excel
            </Button>
            {currentStep === 3 && (
              <Button
                variant="primary"
                size="sm"
                onClick={handleOpenCreateInflowModal}
                leftIcon={<PlusLg size={14} />}
                className="!bg-emerald-600 hover:!bg-emerald-700 !text-white !px-2.5 sm:!px-3"
              >
                <span className="hidden sm:inline">Lập phiếu thu</span>
                <span className="sm:hidden">Thu</span>
              </Button>
            )}
            {currentStep === 4 && (
              <Button
                variant="primary"
                size="sm"
                onClick={handleOpenCreateModal}
                leftIcon={<PlusLg size={14} />}
                className="!px-2.5 sm:!px-3"
              >
                <span className="hidden sm:inline">Tạo mới</span>
              </Button>
            )}
            <Button
              variant="danger"
              size="sm"
              disabled={currentSelectedCount === 0}
              onClick={() => setShowDeleteConfirm(true)}
              leftIcon={<Trash size={14} />}
              className="!px-2.5 sm:!px-3"
            >
              <span className="hidden sm:inline">Xoá{currentSelectedCount > 0 ? ` (${currentSelectedCount})` : ''}</span>
            </Button>
          </div>
        }
        showMenu={false}
        menuItems={[]}
      />

      {/* ── C. COMPONENT FULLWIDTHTABLE CHO TỪNG BƯỚC ── */}
      <FullWidthTable loading={isLoading}>
        {/* ══════════════════════════════════════════════════════════════════
            BƯỚC 1: DUYỆT ĐƠN HÀNG (ORDER APPROVALS)
            4 Cột: Mã đơn hàng | Thông tin khách hàng | Giá trị | Trạng thái
            ══════════════════════════════════════════════════════════════════ */}
        {currentStep === 1 && (
          <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
            <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
              <tr className="text-slate-500 text-[11.5px] uppercase tracking-[0.06em] font-bold">
                <th className="py-2.5 px-3.5 sm:w-56">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={filteredOrders.length > 0 && selectedOrderIds.size === filteredOrders.length}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedOrderIds(new Set(filteredOrders.map((o) => o.id)));
                        } else {
                          setSelectedOrderIds(new Set());
                        }
                      }}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer"
                      title="Chọn tất cả đơn hàng"
                    />
                    <span>Mã đơn hàng</span>
                  </div>
                </th>
                <th className="hidden sm:table-cell py-2.5 px-3.5 min-w-[280px]">Thông tin khách hàng</th>
                <th className="hidden sm:table-cell py-2.5 px-3.5 w-44 text-right">Giá trị</th>
                <th className="hidden sm:table-cell py-2.5 px-3.5 w-36 text-center">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={4} className="text-center py-10 px-4 text-slate-400">
                    Không có đơn hàng nào khớp với điều kiện tìm kiếm
                  </td>
                </tr>
              ) : (
                filteredOrders.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((ord) => (
                  <SwipeableTableRow
                    key={ord.id}
                    rowId={`cf-ord-${ord.id}`}
                    onClick={() => setSelectedOrder(ord)}
                    onEdit={() => setSelectedOrder(ord)}
                    onDelete={async () => {
                      try {
                        const delRes = await fetch(`/api/plan-finance/sales/${encodeURIComponent(ord.id)}`, {
                          method: 'DELETE',
                        });
                        if (!delRes.ok) {
                          const errBody = await delRes.json().catch(() => ({}));
                          onShowToast?.(
                            'error',
                            'Không thể xóa đơn hàng',
                            errBody?.error || errBody?.message || `Lỗi máy chủ (HTTP ${delRes.status}).`
                          );
                          return;
                        }
                        setOrders((prev) => prev.filter((o) => o.id !== ord.id));
                        setSelectedOrderIds((prev) => {
                          const next = new Set(prev);
                          next.delete(ord.id);
                          return next;
                        });
                        notifyFinanceUpdated();
                        loadBackendData();
                        onShowToast?.('success', 'Đã xóa đơn hàng', `Đã xóa đơn hàng ${ord.code} khỏi hệ thống.`);
                      } catch (err) {
                        console.error('Lỗi xóa đơn hàng:', err);
                        onShowToast?.('error', 'Lỗi kết nối', 'Không thể kết nối máy chủ để xóa đơn hàng.');
                      }
                    }}
                    deleteConfirmTitle="Xác nhận xóa dữ liệu đơn hàng"
                    deleteConfirmMessage={`Bạn có chắc chắn muốn xóa đơn hàng "${ord.code}" của khách hàng "${ord.customerName}" khỏi hệ thống? Dữ liệu sau khi xóa sẽ không thể phục hồi.`}
                    className="hover:bg-slate-50/80 transition-colors border-b border-slate-100 cursor-pointer"
                  >
                    <td className="py-2.5 px-3.5 align-top">
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={selectedOrderIds.has(ord.id)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const next = new Set(selectedOrderIds);
                            if (e.target.checked) next.add(ord.id);
                            else next.delete(ord.id);
                            setSelectedOrderIds(next);
                          }}
                          className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900 text-[13px] block">
                              {ord.code}
                            </span>
                            <span
                              className={`sm:hidden inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold whitespace-nowrap ${
                                ord.status === 'cho_duyet'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : ord.status === 'da_duyet'
                                  ? 'bg-sky-50 text-sky-700 border border-sky-200'
                                  : ord.status === 'dang_san_xuat'
                                  ? 'bg-purple-50 text-purple-700 border border-purple-200'
                                  : ord.status === 'tu_choi'
                                  ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              }`}
                            >
                              {ord.status === 'cho_duyet'
                                ? 'Chờ duyệt'
                                : ord.status === 'da_duyet'
                                ? 'Đã phê duyệt'
                                : ord.status === 'dang_san_xuat'
                                ? 'Đang sản xuất'
                                : ord.status === 'tu_choi'
                                ? 'Từ chối'
                                : 'Hoàn tất'}
                            </span>
                          </div>
                          <div className="text-[11.5px] text-slate-500 mt-0.5 whitespace-nowrap">
                            Ngày đặt: {ord.orderDate} • Giao: {ord.deliveryDate}
                          </div>
                          {/* Tóm tắt hiển thị trên màn hình điện thoại */}
                          <div className="sm:hidden mt-1 space-y-0.5">
                            <div className="text-[12px] font-semibold text-slate-800 truncate">
                              {ord.customerName}
                              {ord.customerGroup ? ` • ${getCustomerGroupInfo(ord.customerGroup).name}` : ''}
                            </div>
                            <div className="flex items-center justify-between text-[11.5px]">
                              <span className="font-bold text-slate-900">{formatVND(ord.totalAmount)}</span>
                              <span className="text-emerald-600 font-semibold">Đã thu: {formatVND(ord.paidAmount)}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3.5 align-top">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-slate-900 text-[13px]">
                          {ord.customerName}
                        </span>
                        {ord.customerGroup && (
                          <>
                            <span className="text-slate-300 text-[12px]">|</span>
                            <span className="text-slate-500 text-[12px] font-medium">
                              {getCustomerGroupInfo(ord.customerGroup).name}
                            </span>
                          </>
                        )}
                      </div>
                      {ord.customerAddress && (
                        <div className="text-[11.5px] text-slate-500 mt-0.5 line-clamp-1" title={ord.customerAddress}>
                          {ord.customerAddress}
                        </div>
                      )}
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3.5 align-top text-right">
                      <div className="font-bold text-slate-900 text-[13px]">
                        {formatVND(ord.totalAmount)}
                      </div>
                      <div className="text-[11.5px] text-emerald-600 font-medium mt-0.5 whitespace-nowrap">
                        Đã thu: {formatVND(ord.paidAmount)}
                      </div>
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3.5 align-top text-center">
                      <span
                        className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11.5px] font-semibold whitespace-nowrap ${
                          ord.status === 'cho_duyet'
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : ord.status === 'da_duyet'
                            ? 'bg-sky-50 text-sky-700 border border-sky-200'
                            : ord.status === 'dang_san_xuat'
                            ? 'bg-purple-50 text-purple-700 border border-purple-200'
                            : ord.status === 'tu_choi'
                            ? 'bg-rose-50 text-rose-700 border border-rose-200'
                            : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        }`}
                      >
                        {ord.status === 'cho_duyet'
                          ? 'Chờ duyệt'
                          : ord.status === 'da_duyet'
                          ? 'Đã phê duyệt'
                          : ord.status === 'dang_san_xuat'
                          ? 'Đang sản xuất'
                          : ord.status === 'tu_choi'
                          ? 'Từ chối'
                          : 'Hoàn tất'}
                      </span>
                    </td>
                  </SwipeableTableRow>
                ))
              )}
            </tbody>
          </table>
        )}

        {/* ══════════════════════════════════════════════════════════════════
            BƯỚC 2: DUYỆT YÊU CẦU (REQUEST APPROVALS)
            4 Cột: Mã yêu cầu | Người yêu cầu | Nội dung | Trạng thái
            ══════════════════════════════════════════════════════════════════ */}
        {currentStep === 2 && (
          <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
            <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
              <tr className="text-slate-500 text-[11.5px] uppercase tracking-[0.06em] font-bold">
                <th className="py-2.5 px-3.5 sm:w-56">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={filteredRequests.length > 0 && selectedRequestIds.size === filteredRequests.length}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedRequestIds(new Set(filteredRequests.map((r) => r.id)));
                        } else {
                          setSelectedRequestIds(new Set());
                        }
                      }}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer"
                      title="Chọn tất cả yêu cầu"
                    />
                    <span>Mã yêu cầu</span>
                  </div>
                </th>
                <th className="hidden sm:table-cell py-2.5 px-3.5 w-52">Người yêu cầu</th>
                <th className="hidden sm:table-cell py-2.5 px-3.5 min-w-[280px]">Nội dung</th>
                <th className="hidden sm:table-cell py-2.5 px-3.5 w-36 text-center">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRequests.length === 0 ? (
                <tr>
                  <td colSpan={4} className="text-center py-10 px-4 text-slate-400">
                    Không có yêu cầu nào khớp với điều kiện tìm kiếm
                  </td>
                </tr>
              ) : (
                filteredRequests.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((req) => (
                  <SwipeableTableRow
                    key={req.id}
                    rowId={`cf-req-${req.id}`}
                    onClick={() => setSelectedRequest(req)}
                    onEdit={() => setSelectedRequest(req)}
                    onDelete={() => {
                      setRequests((prev) => prev.filter((r) => r.id !== req.id));
                      setSelectedRequestIds((prev) => {
                        const next = new Set(prev);
                        next.delete(req.id);
                        return next;
                      });
                      notifyFinanceUpdated();
                      onShowToast?.('success', 'Đã xóa yêu cầu', `Đã xóa yêu cầu đề xuất ${req.code} khỏi hệ thống.`);
                    }}
                    deleteConfirmTitle="Xác nhận xóa yêu cầu đề xuất"
                    deleteConfirmMessage={`Bạn có chắc chắn muốn xóa yêu cầu "${req.code}" (${req.title}) khỏi hệ thống? Dữ liệu sau khi xóa sẽ không thể phục hồi.`}
                    className="hover:bg-slate-50/80 transition-colors border-b border-slate-100 cursor-pointer"
                  >
                    <td className="py-2.5 px-3.5 align-top">
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={selectedRequestIds.has(req.id)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const next = new Set(selectedRequestIds);
                            if (e.target.checked) next.add(req.id);
                            else next.delete(req.id);
                            setSelectedRequestIds(next);
                          }}
                          className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900 text-[13px] block">
                              {req.code}
                            </span>
                            <span
                              className={`sm:hidden inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold whitespace-nowrap ${
                                req.status === 'cho_duyet'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : req.status === 'da_duyet'
                                  ? 'bg-sky-50 text-sky-700 border border-sky-200'
                                  : req.status === 'da_giai_ngan'
                                  ? 'bg-purple-50 text-purple-700 border border-purple-200'
                                  : 'bg-rose-50 text-rose-700 border border-rose-200'
                              }`}
                            >
                              {req.status === 'cho_duyet'
                                ? 'Chờ duyệt chi'
                                : req.status === 'da_duyet'
                                ? 'Đã duyệt chi'
                                : req.status === 'da_giai_ngan'
                                ? 'Đã lập lệnh chi'
                                : 'Đã từ chối'}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${
                                req.type === 'vat_tu'
                                  ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                  : req.type === 'tam_ung'
                                  ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                  : req.type === 'cong_tac'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : 'bg-slate-100 text-slate-700 border border-slate-200'
                              }`}
                            >
                              {req.type === 'vat_tu'
                                ? 'Mua vật tư'
                                : req.type === 'tam_ung'
                                ? 'Tạm ứng'
                                : req.type === 'cong_tac'
                                ? 'Công tác'
                                : 'Hành chính'}
                            </span>
                            <span className="text-[11px] text-slate-400">{req.requestDate}</span>
                          </div>
                          {/* Tóm tắt hiển thị trên màn hình điện thoại */}
                          <div className="sm:hidden mt-1 space-y-0.5">
                            <div className="text-[12px] font-semibold text-slate-800 line-clamp-1">{req.title}</div>
                            <div className="flex items-center justify-between text-[11.5px]">
                              <span className="text-slate-500 truncate">{req.proposer} • {req.department}</span>
                              <span className="font-bold text-emerald-700 shrink-0 ml-2">{formatVND(req.amount)}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3.5 align-top">
                      <div className="font-semibold text-slate-900 text-[13px]">{req.proposer}</div>
                      <div className="text-[11.5px] text-slate-500 mt-0.5">{req.department}</div>
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3.5 align-top">
                      <div className="font-semibold text-slate-900 text-[13px]">{req.title}</div>
                      <div className="text-[11.5px] text-slate-500 mt-0.5">{req.reason}</div>
                      <div className="text-[12px] font-bold text-slate-800 mt-1">
                        Số tiền đề xuất: <span className="text-emerald-700">{formatVND(req.amount)}</span>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3.5 align-top text-center">
                      <span
                        className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11.5px] font-semibold whitespace-nowrap ${
                          req.status === 'cho_duyet'
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : req.status === 'da_duyet'
                            ? 'bg-sky-50 text-sky-700 border border-sky-200'
                            : req.status === 'da_giai_ngan'
                            ? 'bg-purple-50 text-purple-700 border border-purple-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {req.status === 'cho_duyet'
                          ? 'Chờ duyệt chi'
                          : req.status === 'da_duyet'
                          ? 'Đã duyệt chi'
                          : req.status === 'da_giai_ngan'
                          ? 'Đã lập lệnh chi'
                          : 'Đã từ chối'}
                      </span>
                    </td>
                  </SwipeableTableRow>
                ))
              )}
            </tbody>
          </table>
        )}

        {/* ══════════════════════════════════════════════════════════════════
            BƯỚC 3: DÒNG VÀO (CASH INFLOW)
            4 Cột: Mã hiệu | Nguồn vào | Số tiền | Trạng thái
            ══════════════════════════════════════════════════════════════════ */}
        {currentStep === 3 && (
          <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
            <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
              <tr className="text-slate-500 text-[11.5px] uppercase tracking-[0.06em] font-bold">
                <th className="py-2.5 px-3.5 sm:w-56">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={filteredInflows.length > 0 && selectedInflowIds.size === filteredInflows.length}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedInflowIds(new Set(filteredInflows.map((inf) => inf.id)));
                        } else {
                          setSelectedInflowIds(new Set());
                        }
                      }}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer"
                      title="Chọn tất cả giao dịch dòng vào"
                    />
                    <span>Mã hiệu</span>
                  </div>
                </th>
                <th className="hidden sm:table-cell py-2.5 px-3.5 min-w-[300px]">Nguồn vào</th>
                <th className="hidden sm:table-cell py-2.5 px-3.5 w-48 text-right">Số tiền</th>
                <th className="hidden sm:table-cell py-2.5 px-3.5 w-36 text-center">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredInflows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="text-center py-10 px-4 text-slate-400">
                    Không có dữ liệu dòng vào nào khớp điều kiện tìm kiếm
                  </td>
                </tr>
              ) : (
                filteredInflows.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((inf) => (
                  <SwipeableTableRow
                    key={inf.id}
                    rowId={`cf-inf-${inf.id}`}
                    onClick={() => handleOpenInflowDetail(inf)}
                    onEdit={() => handleOpenInflowDetail(inf)}
                    onDelete={() => {
                      setInflows((prev) => prev.filter((x) => x.id !== inf.id));
                      setSelectedInflowIds((prev) => {
                        const next = new Set(prev);
                        next.delete(inf.id);
                        return next;
                      });
                      notifyFinanceUpdated();
                      onShowToast?.('success', 'Đã xóa phiếu thu', `Đã xóa giao dịch dòng vào ${inf.code} khỏi hệ thống.`);
                    }}
                    deleteConfirmTitle="Xác nhận xóa giao dịch dòng vào"
                    deleteConfirmMessage={`Bạn có chắc chắn muốn xóa giao dịch dòng vào "${inf.code}" (${inf.sourceTitle}) khỏi hệ thống? Dữ liệu sau khi xóa sẽ không thể phục hồi.`}
                    className="hover:bg-slate-50/80 transition-colors border-b border-slate-100 cursor-pointer"
                  >
                    <td className="py-2.5 px-3.5 align-top">
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={selectedInflowIds.has(inf.id)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const next = new Set(selectedInflowIds);
                            if (e.target.checked) next.add(inf.id);
                            else next.delete(inf.id);
                            setSelectedInflowIds(next);
                          }}
                          className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900 text-[13px] block">
                              {inf.code}
                            </span>
                            <span
                              className={`sm:hidden inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold whitespace-nowrap gap-1 ${
                                inf.status === 'cho_thu'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-300'
                                  : inf.status === 'da_vao_quy'
                                  ? 'bg-sky-50 text-sky-700 border border-sky-300'
                                  : 'bg-emerald-50 text-emerald-700 border border-emerald-300'
                              }`}
                            >
                              {inf.status === 'cho_thu'
                                ? 'Chờ thu'
                                : inf.status === 'da_vao_quy'
                                ? 'Đã vào quỹ'
                                : 'Đã đối soát'}
                            </span>
                          </div>
                          {inf.voucherCode && (
                            <span className="text-[11px] text-emerald-700 font-semibold block mt-0.5">
                              ✓ {inf.voucherCode}
                            </span>
                          )}
                          <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${
                                inf.method === 'ngan_hang'
                                  ? 'bg-sky-50 text-sky-700 border border-sky-200'
                                  : 'bg-amber-50 text-amber-700 border border-amber-200'
                              }`}
                            >
                              {inf.method === 'ngan_hang' ? 'Chuyển khoản' : 'Tiền mặt'}
                            </span>
                            <span className="text-[11px] text-slate-400">{inf.date}</span>
                          </div>
                          {/* Tóm tắt hiển thị trên màn hình điện thoại */}
                          <div className="sm:hidden mt-1 space-y-0.5">
                            <div className="text-[12px] font-semibold text-slate-800 line-clamp-1">{inf.sourceTitle}</div>
                            <div className="flex items-center justify-between text-[11.5px]">
                              <span className="text-slate-600 truncate">{inf.payerName}</span>
                              <span className="font-bold text-emerald-600 shrink-0 ml-2">+{formatVND(inf.amount)}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3.5 align-top">
                      <div className="font-semibold text-slate-900 text-[13px]">{inf.sourceTitle}</div>
                      <div className="text-[11.5px] text-slate-600 mt-0.5">
                        Đối tượng nộp: <span className="font-medium text-slate-800">{inf.payerName}</span>
                      </div>
                      <div className="text-[11.5px] text-slate-500 mt-0.5">
                        Hạch toán: Nợ <span className="font-mono text-slate-700">{inf.accountDebit}</span> • Có <span className="font-mono text-slate-700">{inf.accountCredit}</span>
                      </div>
                      {inf.note && (
                        <div className="text-[11.5px] text-slate-400 mt-0.5 line-clamp-1">{inf.note}</div>
                      )}
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3.5 align-top text-right">
                      <div className="font-bold text-emerald-600 text-[13.5px]">
                        +{formatVND(inf.amount)}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">Thực thu quỹ</div>
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3.5 align-top text-center">
                      <span
                        className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11.5px] font-semibold whitespace-nowrap gap-1 ${
                          inf.status === 'cho_thu'
                            ? 'bg-amber-50 text-amber-700 border border-amber-300'
                            : inf.status === 'da_vao_quy'
                            ? 'bg-sky-50 text-sky-700 border border-sky-300'
                            : 'bg-emerald-50 text-emerald-700 border border-emerald-300'
                        }`}
                      >
                        {inf.status === 'cho_thu' ? (
                          <>
                            <Clock size={11} className="text-amber-600" />
                            Chờ xác nhận thu
                          </>
                        ) : inf.status === 'da_vao_quy' ? (
                          <>
                            <CheckCircleFill size={11} className="text-sky-600" />
                            Đã vào quỹ
                          </>
                        ) : (
                          <>
                            <CheckCircleFill size={11} className="text-emerald-600" />
                            Đã đối soát
                          </>
                        )}
                      </span>
                    </td>
                  </SwipeableTableRow>
                ))
              )}
            </tbody>
          </table>
        )}

        {/* ══════════════════════════════════════════════════════════════════
            BƯỚC 4: DÒNG RA (CASH OUTFLOW)
            4 Cột: Mã hiệu | Thông tin chi phí | Số tiền | Trạng thái
            ══════════════════════════════════════════════════════════════════ */}
        {currentStep === 4 && (
          <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
            <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
              <tr className="text-slate-500 text-[11.5px] uppercase tracking-[0.06em] font-bold">
                <th className="py-2.5 px-3.5 sm:w-56">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={filteredOutflows.length > 0 && selectedOutflowIds.size === filteredOutflows.length}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedOutflowIds(new Set(filteredOutflows.map((out) => out.id)));
                        } else {
                          setSelectedOutflowIds(new Set());
                        }
                      }}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer"
                      title="Chọn tất cả lệnh chi"
                    />
                    <span>Mã hiệu</span>
                  </div>
                </th>
                <th className="hidden sm:table-cell py-2.5 px-3.5 min-w-[300px]">Thông tin chi phí</th>
                <th className="hidden sm:table-cell py-2.5 px-3.5 w-48 text-right">Số tiền</th>
                <th className="hidden sm:table-cell py-2.5 px-3.5 w-36 text-center">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredOutflows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="text-center py-10 px-4 text-slate-400">
                    Không có lệnh chi tiền nào khớp điều kiện tìm kiếm
                  </td>
                </tr>
              ) : (
                filteredOutflows.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((out) => (
                  <SwipeableTableRow
                    key={out.id}
                    rowId={`cf-out-${out.id}`}
                    onClick={() => handleOpenOutflowDetail(out)}
                    onEdit={() => handleOpenOutflowDetail(out)}
                    onDelete={() => {
                      setOutflows((prev) => prev.filter((x) => x.id !== out.id));
                      setSelectedOutflowIds((prev) => {
                        const next = new Set(prev);
                        next.delete(out.id);
                        return next;
                      });
                      notifyFinanceUpdated();
                      onShowToast?.('success', 'Đã xóa lệnh chi', `Đã xóa lệnh chi tiền ${out.code} khỏi hệ thống.`);
                    }}
                    deleteConfirmTitle="Xác nhận xóa lệnh chi tiền"
                    deleteConfirmMessage={`Bạn có chắc chắn muốn xóa lệnh chi tiền "${out.code}" (${out.categoryTitle}) khỏi hệ thống? Dữ liệu sau khi xóa sẽ không thể phục hồi.`}
                    className="hover:bg-slate-50/80 transition-colors border-b border-slate-100 cursor-pointer"
                  >
                    <td className="py-2.5 px-3.5 align-top">
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={selectedOutflowIds.has(out.id)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const next = new Set(selectedOutflowIds);
                            if (e.target.checked) next.add(out.id);
                            else next.delete(out.id);
                            setSelectedOutflowIds(next);
                          }}
                          className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900 text-[13px] block">
                              {out.code}
                            </span>
                            <span
                              className={`sm:hidden inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold whitespace-nowrap ${
                                out.status === 'cho_chi'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              }`}
                            >
                              {out.status === 'cho_chi' ? 'Chờ giải ngân' : 'Đã xuất quỹ'}
                            </span>
                          </div>
                          {out.voucherCode && (
                            <span className="text-[11px] text-emerald-700 font-semibold block mt-0.5">
                              ✓ {out.voucherCode}
                            </span>
                          )}
                          <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${
                                out.method === 'unc_ngan_hang'
                                  ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                  : 'bg-amber-50 text-amber-700 border border-amber-200'
                              }`}
                            >
                              {out.method === 'unc_ngan_hang' ? 'UNC Ngân hàng' : 'Tiền mặt'}
                            </span>
                            <span className="text-[11px] text-slate-400">Hạn: {out.dueDate}</span>
                          </div>
                          {/* Tóm tắt hiển thị trên màn hình điện thoại */}
                          <div className="sm:hidden mt-1 space-y-0.5">
                            <div className="text-[12px] font-semibold text-slate-800 line-clamp-1">{out.categoryTitle}</div>
                            <div className="flex items-center justify-between text-[11.5px]">
                              <span className="text-slate-600 truncate">Thụ hưởng: {out.beneficiary}</span>
                              <span className="font-bold text-rose-600 shrink-0 ml-2">-{formatVND(out.amount)}</span>
                            </div>
                            {out.approvedBy && (
                              <div className="text-[10.5px] text-emerald-700 font-medium">
                                ✓ Đã duyệt: {out.approvedBy}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3.5 align-top">
                      <div className="font-semibold text-slate-900 text-[13px]">{out.categoryTitle}</div>
                      <div className="text-[11.5px] text-slate-600 mt-0.5">
                        Thụ hưởng: <span className="font-medium text-slate-800">{out.beneficiary}</span>
                      </div>
                      <div className="text-[11.5px] text-slate-500 mt-0.5">
                        Hạch toán: Nợ <span className="font-mono text-slate-700">{out.accountDebit}</span> • Có <span className="font-mono text-slate-700">{out.accountCredit}</span>
                      </div>
                      {out.approvedBy && (
                        <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle size={10} className="text-emerald-600" />
                            <span>Đã duyệt: {out.approvedBy}</span>
                          </span>
                          {out.approvedDate && (
                            <span className="text-[10.5px] text-slate-400 font-mono">
                              ({out.approvedDate})
                            </span>
                          )}
                        </div>
                      )}
                      {out.note && (
                        <div className="text-[11.5px] text-slate-400 mt-0.5 line-clamp-1">{out.note}</div>
                      )}
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3.5 align-top text-right">
                      <div className="font-bold text-rose-600 text-[13.5px]">
                        -{formatVND(out.amount)}
                      </div>
                      {out.accountCredit && (
                        <div className="text-[11px] text-slate-500 mt-0.5 whitespace-nowrap">
                          {out.accountCredit}
                        </div>
                      )}
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3.5 align-top text-center">
                      <span
                        className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11.5px] font-semibold whitespace-nowrap ${
                          out.status === 'cho_chi'
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        }`}
                      >
                        {out.status === 'cho_chi' ? 'Chờ giải ngân' : 'Đã xuất quỹ'}
                      </span>
                    </td>
                  </SwipeableTableRow>
                ))
              )}
            </tbody>
          </table>
        )}
      </FullWidthTable>

      {/* ── D. COMPONENT PAGINATION PHÂN TRANG CHUẨN DOANH NGHIỆP ── */}
      <Pagination
        currentPage={currentPage}
        totalItems={
          currentStep === 1
            ? filteredOrders.length
            : currentStep === 2
            ? filteredRequests.length
            : currentStep === 3
            ? filteredInflows.length
            : filteredOutflows.length
        }
        pageSize={pageSize}
        onPageChange={setCurrentPage}
        onPageSizeChange={(newSize) => {
          setPageSize(newSize);
          setCurrentPage(1);
        }}
        pageSizeOptions={[5, 10, 20, 50]}
        itemName={
          currentStep === 1
            ? 'đơn hàng'
            : currentStep === 2
            ? 'yêu cầu'
            : currentStep === 3
            ? 'khoản thu'
            : 'lệnh chi'
        }
      />

      {/* ── OFFCANVAS XEM CHI TIẾT ĐƠN HÀNG (BƯỚC 1) ── */}
      {selectedOrder && (
        <Offcanvas
          isOpen={true}
          onClose={() => {
            setSelectedOrder(null);
            setShowItemsOffcanvas(false);
          }}
          title="Thông tin đơn hàng"
          description={`Đơn hàng: ${selectedOrder.code} • ${orderDetails.length} sản phẩm`}
          width="400px"
          bodyClassName={showItemsOffcanvas ? '!p-3.5 !flex !flex-col !overflow-hidden !h-full' : '!p-4'}
          footer={
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (showItemsOffcanvas) {
                      setShowItemsOffcanvas(false);
                    } else {
                      setSelectedOrder(null);
                    }
                  }}
                >
                  {showItemsOffcanvas ? 'Quay lại' : 'Đóng'}
                </Button>
                {!showItemsOffcanvas && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleSubmitOrderToDirector}
                      title="Trình Ban Giám đốc phê duyệt"
                      className="!p-0 !w-8 !h-8 inline-flex items-center justify-center"
                    >
                      <Send size={14} className="text-blue-600" />
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => setShowSingleOrderDeleteConfirm(true)}
                      title="Xoá đơn hàng khỏi hệ thống"
                      className="!p-0 !w-8 !h-8 inline-flex items-center justify-center"
                    >
                      <Trash size={14} />
                    </Button>
                  </>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {selectedOrder.keToanDuyet !== 'approved' && selectedOrder.status !== 'da_duyet' && (
                  <>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={isSubmittingOrderAction}
                      onClick={() =>
                        setRejectOrderTarget({
                          id: selectedOrder.id,
                          code: selectedOrder.code,
                          customerName: selectedOrder.customerName,
                        })
                      }
                    >
                      Từ chối
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isSubmittingOrderAction}
                      onClick={() => handleApproveOrder(selectedOrder.id)}
                    >
                      {isSubmittingOrderAction ? 'Đang duyệt...' : 'Duyệt đơn'}
                    </Button>
                  </>
                )}
              </div>
            </div>
          }
        >
          {showItemsOffcanvas ? (
            /* ════ MÀN HÌNH 2: DANH SÁCH HÀNG HOÁ & CHỌN MẶT HÀNG SẢN XUẤT ════ */
            <div className="flex flex-col h-full min-h-0 text-[13px]">
              {/* THANH ĐIỀU HƯỚNG QUAY LẠI */}
              <div className="shrink-0 flex items-center justify-between pb-2 border-b border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowItemsOffcanvas(false)}
                  className="inline-flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-700 font-semibold cursor-pointer"
                >
                  <ArrowLeft size={13} />
                  <span>Quay lại chi tiết đơn hàng</span>
                </button>
                <span className="text-[11px] text-slate-500 font-medium">
                  {orderDetails.length} mặt hàng
                </span>
              </div>

              {fetchingOrderDetails ? (
                <div className="flex-1 flex flex-col items-center justify-center text-slate-400">
                  <div className="inline-block animate-spin rounded-full h-6 w-6 border-2 border-blue-500 border-t-transparent mb-2" />
                  <p className="text-xs">Đang kiểm tra tồn kho và định mức vật tư...</p>
                </div>
              ) : orderDetails.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-slate-400">
                  <BoxSeam size={28} className="mx-auto mb-2 text-slate-300" />
                  <p className="text-xs">Đơn hàng không có danh mục sản phẩm</p>
                </div>
              ) : (
                (() => {
                  const activeItem = orderDetails.find((it: any) => String(it.id) === String(selectedItemIdForBreakdown)) || orderDetails[0];
                  const isApproved = selectedOrder.keToanDuyet === 'approved' || selectedOrder.status === 'da_duyet';
                  const isChecked = productionItemIds.includes(String(activeItem?.id));
                  const isManufactured = Boolean(activeItem?.isManufactured);
                  const missingQty = Number(activeItem?.missingQty || 0);
                  const rawVal = productionQuantities[activeItem?.id];
                  const displayVal = rawVal !== undefined ? rawVal : (missingQty > 0 ? missingQty : Number(activeItem?.soLuong) || 1);
                  const effectiveProdQty = (typeof rawVal === 'number' && rawVal > 0)
                    ? rawVal
                    : (Number(rawVal) > 0 ? Number(rawVal) : (missingQty > 0 ? missingQty : Number(activeItem?.soLuong) || 1));

                  return (
                    <div className="flex-1 min-h-0 flex flex-col pt-2.5">
                      {/* BỘ CHỌN SẢN PHẨM (KHI ĐƠN HÀNG CÓ NHIỀU HƠN 1 MẶT HÀNG) */}
                      {orderDetails.length > 1 && (
                        <div className="shrink-0 mb-2.5 relative">
                          <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                            Danh sách hàng hoá
                          </label>
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() => setIsItemSelectOpen((prev) => !prev)}
                              className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg hover:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all text-left shadow-2xs cursor-pointer"
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <BoxSeam size={13} className="text-blue-600 shrink-0" />
                                <span className="font-semibold text-slate-900 truncate text-[12px]">
                                  {activeItem.tenHang || activeItem.productName}
                                </span>
                                {isChecked && (
                                  <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-bold bg-blue-100 text-blue-700 shrink-0">
                                    Lập SX
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0 ml-2">
                                <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-800 border border-slate-200">
                                  {activeItem.soLuong || 1} {activeItem.donVi || 'Bộ'}
                                </span>
                                <ChevronDown
                                  size={12}
                                  className={`text-slate-500 transition-transform duration-150 ${
                                    isItemSelectOpen ? 'rotate-180' : ''
                                  }`}
                                />
                              </div>
                            </button>

                            {/* DROPDOWN MENU */}
                            {isItemSelectOpen && (
                              <>
                                <div
                                  className="fixed inset-0 z-40"
                                  onClick={() => setIsItemSelectOpen(false)}
                                />
                                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg z-50 py-1 max-h-56 overflow-y-auto divide-y divide-slate-100 animate-in fade-in zoom-in-95 duration-100">
                                  {orderDetails.map((it: any) => {
                                    const isActive = String(it.id) === String(activeItem?.id);
                                    const itChecked = productionItemIds.includes(String(it.id));
                                    return (
                                      <button
                                        key={it.id}
                                        type="button"
                                        onClick={() => {
                                          setSelectedItemIdForBreakdown(String(it.id));
                                          setIsItemSelectOpen(false);
                                        }}
                                        className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-left transition-colors cursor-pointer ${
                                          isActive
                                            ? 'bg-blue-50/80 text-blue-900 font-semibold'
                                            : 'hover:bg-slate-50 text-slate-700 font-medium'
                                        }`}
                                      >
                                        <div className="flex items-center gap-2 min-w-0 flex-1">
                                          <div
                                            className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                                              isActive
                                                ? 'bg-cyan-600 text-white'
                                                : 'border border-slate-300'
                                            }`}
                                          >
                                            {isActive && <Check2 size={11} strokeWidth={2} />}
                                          </div>
                                          <span className="truncate text-[12px]">
                                            {it.tenHang || it.productName}
                                          </span>
                                          {itChecked && (
                                            <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-bold bg-blue-100 text-blue-700 shrink-0">
                                              Lập SX
                                            </span>
                                          )}
                                        </div>
                                        <span
                                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold shrink-0 ml-2 ${
                                            isActive
                                              ? 'bg-blue-100 text-blue-800'
                                              : 'bg-slate-100 text-slate-700'
                                          }`}
                                        >
                                          {it.soLuong || 1} {it.donVi || 'Bộ'}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </>
                            )}
                          </div>
                        </div>
                      )}

                      {/* KHỐI THÔNG TIN SẢN PHẨM & CẤU HÌNH SẢN XUẤT (ĐÃ ĐƯA RA NGOÀI CARD CŨ) */}
                      <div className="shrink-0 bg-slate-50 border border-slate-200 rounded-lg p-3 shadow-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2 flex-1 min-w-0">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              disabled={isApproved || !isManufactured}
                              title={
                                !isManufactured
                                  ? 'Sản phẩm thương mại/mua ngoài (không thể lập lệnh sản xuất)'
                                  : isApproved
                                  ? 'Đơn hàng đã duyệt'
                                  : 'Chọn sản xuất cho mặt hàng này'
                              }
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setProductionItemIds((prev) => [...prev, String(activeItem.id)]);
                                } else {
                                  setProductionItemIds((prev) =>
                                    prev.filter((id) => id !== String(activeItem.id))
                                  );
                                }
                              }}
                              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-4 h-4 mt-0.5 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="font-bold text-slate-900 text-[13px] leading-snug">
                                {activeItem.tenHang || activeItem.productName}
                              </div>
                              {activeItem.dinhMucCode && (
                                <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200 font-medium">
                                  <Diagram3 size={11} className="shrink-0" />
                                  <span className="truncate">{activeItem.dinhMucCode}: {activeItem.dinhMucTen || 'Định mức'}</span>
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="text-[11px] text-slate-500">SL Đặt hàng</div>
                            <div className="font-bold text-slate-900 text-[14px]">
                              {activeItem.soLuong || 1} <span className="text-xs font-normal text-slate-600">{activeItem.donVi || 'sp'}</span>
                            </div>
                          </div>
                        </div>

                        {/* Ghi chú định mức (nếu có) */}
                        {(activeItem.dinhMucGhiChu || activeItem.bom?.ghiChu) && (
                          <div className="mt-2 text-[11px] text-amber-900 bg-amber-50/90 px-2 py-1 rounded border border-amber-200">
                            <span className="font-bold">Ghi chú ĐM: </span>
                            <span>{activeItem.dinhMucGhiChu || activeItem.bom?.ghiChu}</span>
                          </div>
                        )}

                        {/* Trạng thái tồn kho & Khả năng sản xuất */}
                        <div className="mt-2 flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70 text-xs">
                          <div>
                            {missingQty <= 0 ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                                <CheckLg size={11} /> Đủ hàng trong kho
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                <ExclamationTriangle size={11} /> Thiếu: {missingQty} {activeItem.donVi || 'sp'}
                              </span>
                            )}
                          </div>
                          <div>
                            {activeItem.canProduce ? (
                              <span className="text-[11px] text-emerald-600 font-medium">
                                ✓ Đủ phụ kiện để sản xuất
                              </span>
                            ) : activeItem.isManufactured ? (
                              <span className="text-[11px] text-rose-600 font-medium">
                                ⚠ Thiếu phụ kiện
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-500 font-medium">
                                Hàng mua ngoài
                              </span>
                            )}
                          </div>
                        </div>

                        {/* SỐ LƯỢNG CẦN SẢN XUẤT & NGÀY HOÀN THÀNH SẢN XUẤT */}
                        {isManufactured && (
                          <div className="mt-2.5 pt-2 border-t border-slate-200 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-800">
                                Số lượng cần sản xuất:
                              </span>
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="number"
                                  min={1}
                                  value={displayVal}
                                  disabled={isApproved || !isChecked}
                                  onChange={(e) => {
                                    const text = e.target.value;
                                    setProductionQuantities((prev) => ({
                                      ...prev,
                                      [activeItem.id]: text === '' ? '' : Math.max(1, parseInt(text, 10) || 1),
                                    }));
                                  }}
                                  onBlur={(e) => {
                                    const text = e.target.value.trim();
                                    const num = parseInt(text, 10);
                                    if (!text || isNaN(num) || num <= 0) {
                                      setProductionQuantities((prev) => ({
                                        ...prev,
                                        [activeItem.id]: missingQty > 0 ? missingQty : Number(activeItem?.soLuong) || 1,
                                      }));
                                    }
                                  }}
                                  className="w-20 h-7 px-2 text-right font-bold text-blue-900 bg-white border border-slate-300 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 text-xs disabled:bg-slate-100 disabled:text-slate-400 shadow-2xs"
                                />
                                <span className="text-xs text-slate-600 font-medium">{activeItem.donVi || 'sp'}</span>
                              </div>
                            </div>

                            {/* Ô NHẬP NGÀY HOÀN THÀNH SẢN XUẤT */}
                            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/60">
                              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                                <CalendarEvent size={13} className={isChecked ? 'text-blue-600' : 'text-slate-400'} />
                                <span>Ngày hoàn thành sản xuất:</span>
                              </div>
                              <input
                                type="date"
                                min={new Date().toISOString().slice(0, 10)}
                                value={productionDueDate}
                                disabled={isApproved || !isChecked}
                                onChange={(e) => {
                                  const selectedDate = e.target.value;
                                  const today = new Date().toISOString().slice(0, 10);
                                  if (selectedDate && selectedDate < today) {
                                    onShowToast?.('warning', 'Ngày không hợp lệ', 'Không thể chọn ngày hoàn thành trong quá khứ.');
                                    return;
                                  }
                                  setProductionDueDate(selectedDate);
                                }}
                                className="h-7 px-2 font-semibold text-slate-900 bg-white border border-slate-300 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 text-xs disabled:bg-slate-100 disabled:text-slate-400 shadow-2xs cursor-pointer disabled:cursor-not-allowed"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      {/* DANH SÁCH VẬT TƯ: KHI ĐƠN HÀNG CẦN SẢN XUẤT THÌ HIỂN THỊ, KHI KHÔNG CẦN SX THÌ ẨN ĐI */}
                      {isChecked ? (
                        <div className="flex-1 min-h-0 flex flex-col mt-3">
                          <div className="shrink-0 flex items-center justify-between pb-1.5">
                            <span className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                              Bóc tách vật tư theo định mức
                            </span>
                            <span className="text-[11px] text-slate-500 font-medium">
                              {activeItem.vatTu?.length || 0} loại vật tư
                            </span>
                          </div>

                          {activeItem.vatTu && activeItem.vatTu.length > 0 ? (
                            <div className="flex-1 min-h-0 overflow-y-auto border border-slate-200 rounded-lg bg-white shadow-2xs divide-y divide-slate-100">
                              {activeItem.vatTu.map((vt: any) => {
                                const requiredMatQty = (Number(vt.dinhMucQty) || 1) * effectiveProdQty;
                                const matStock = Number(vt.tonKho) || 0;
                                const isMatEnough = matStock >= requiredMatQty;

                                return (
                                  <div key={vt.id} className="p-2.5 hover:bg-slate-50/80 transition-colors text-xs">
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="font-semibold text-slate-900 leading-snug">
                                        {vt.tenVatTu}
                                        {vt.maVatTu && (
                                          <span className="text-[10.5px] font-normal text-slate-400 ml-1.5">
                                            ({vt.maVatTu})
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-right shrink-0 font-bold text-slate-900">
                                        {requiredMatQty} <span className="font-normal text-slate-500 text-[11px]">{vt.donViTinh || 'cái'}</span>
                                      </div>
                                    </div>

                                    <div className="flex items-center justify-between mt-1 text-[11px] text-slate-500">
                                      <div>
                                        Định mức: <strong className="text-slate-700">{vt.dinhMucQty}</strong> {vt.donViTinh}/sp • Tồn kho: <strong className={isMatEnough ? 'text-emerald-600' : 'text-rose-600'}>{matStock}</strong>
                                      </div>
                                      <span
                                        className={`inline-flex items-center px-1.5 py-0.2 rounded font-semibold text-[10.5px] ${
                                          isMatEnough
                                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                                        }`}
                                      >
                                        {isMatEnough ? 'Đủ vật tư' : `Thiếu ${requiredMatQty - matStock}`}
                                      </span>
                                    </div>

                                    {vt.ghiChu && (
                                      <div className="mt-1 text-[10.5px] text-slate-400 italic">
                                        * Ghi chú: {vt.ghiChu}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="flex-1 min-h-0 flex flex-col items-center justify-center border border-dashed border-slate-200 rounded-lg bg-slate-50 text-slate-400 p-4 text-center">
                              <BoxSeam size={24} className="mb-1 text-slate-300" />
                              <p className="text-xs">Sản phẩm chưa cấu hình danh mục vật tư định mức</p>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="flex-1 min-h-0 flex flex-col items-center justify-center border border-dashed border-slate-200 rounded-lg bg-slate-50/70 text-slate-400 p-6 text-center mt-3">
                          <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mb-2">
                            <CheckLg size={20} />
                          </div>
                          <div className="font-semibold text-slate-800 text-xs mb-1">
                            {missingQty <= 0 ? 'Đủ hàng trong kho — Không cần sản xuất' : 'Chưa chọn lệnh sản xuất cho mặt hàng này'}
                          </div>
                          <p className="text-[11.5px] text-slate-500 max-w-xs">
                            {missingQty <= 0
                              ? 'Hàng hoá có sẵn trong kho để xuất trực tiếp cho đơn hàng. Nếu cần sản xuất bổ sung, vui lòng tích chọn ô "SX" phía trên.'
                              : 'Tích chọn ô "SX" phía trên để mở khoá ngày hoàn thành và bóc tách vật tư.'}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })()
              )}
            </div>
          ) : (
            /* ════ MÀN HÌNH 1: CHI TIẾT ĐƠN HÀNG DÀNH CHO KẾ TOÁN DUYỆT ════ */
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '0.85rem' }}>
              {/* KHỐI 1: KHÁCH HÀNG & CÔNG NỢ */}
              <div style={{ backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Khách hàng
                    </span>
                    {(() => {
                      const grp = getCustomerGroupInfo(selectedOrder.customerGroup);
                      return (
                        <span
                          style={{
                            padding: '1px 6px',
                            borderRadius: '4px',
                            fontSize: '0.68rem',
                            fontWeight: 600,
                            backgroundColor: grp.badgeBg,
                            color: grp.badgeText,
                            border: `1px solid ${grp.badgeBorder}`,
                          }}
                        >
                          {grp.name}
                        </span>
                      );
                    })()}
                  </div>
                  {/* Nút Xem Hàng Hoá */}
                  <Button
                    variant="outline"
                    size="sm"
                    className="!py-0.5 !px-2 !text-[11px] !h-6"
                    onClick={() => setShowItemsOffcanvas(true)}
                    leftIcon={<BoxSeam size={12} className="text-blue-600" />}
                  >
                    Xem hàng hoá
                  </Button>
                </div>

                <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#0f172a' }}>
                  {selectedOrder.customerName}
                </div>
                {selectedOrder.customerAddress && (
                  <div style={{ fontSize: '0.78rem', color: '#475569', marginTop: '4px', display: 'flex', alignItems: 'flex-start', gap: '4px' }}>
                    <GeoAlt size={12} className="shrink-0 mt-0.5 text-slate-400" />
                    <span>{selectedOrder.customerAddress}</span>
                  </div>
                )}
                <div style={{ fontSize: '0.78rem', color: '#475569', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Telephone size={12} className="shrink-0 text-slate-400" />
                  <span>{selectedOrder.customerPhone || 'Chưa cập nhật SĐT'}</span>
                </div>

                {/* Hộp so sánh Công nợ vs Hạn mức */}
                <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid #e2e8f0' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    <div style={{ backgroundColor: '#ffffff', padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                      <span style={{ fontSize: '0.7rem', color: '#64748b', display: 'block' }}>Công nợ hiện tại:</span>
                      <strong
                        style={{
                          fontSize: '0.85rem',
                          color: (selectedOrder.outstandingDebt || 0) > (selectedOrder.creditLimit || 0) && (selectedOrder.creditLimit || 0) > 0 ? '#dc2626' : '#0f172a',
                        }}
                      >
                        {formatVND(selectedOrder.outstandingDebt || 0)}
                      </strong>
                    </div>
                    <div style={{ backgroundColor: '#ffffff', padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                      <span style={{ fontSize: '0.7rem', color: '#64748b', display: 'block' }}>Hạn mức công nợ:</span>
                      <strong style={{ fontSize: '0.85rem', color: '#0f172a' }}>
                        {(selectedOrder.creditLimit || 0) > 0 ? formatVND(selectedOrder.creditLimit || 0) : 'Không giới hạn'}
                      </strong>
                    </div>
                  </div>
                  {(selectedOrder.outstandingDebt || 0) > (selectedOrder.creditLimit || 0) && (selectedOrder.creditLimit || 0) > 0 && (
                    <div className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-700 bg-amber-50 px-2 py-1 rounded border border-amber-200">
                      <ExclamationTriangle size={12} className="shrink-0" />
                      <span>Cảnh báo: Khách hàng đang vượt hạn mức công nợ cho phép.</span>
                    </div>
                  )}
                </div>
              </div>

              {/* KHỐI 2: THÔNG TIN DUYỆT & TIẾN ĐỘ */}
              <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '8px' }}>
                  Thông tin duyệt và điều phối
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '0.8rem' }}>
                  <div>
                    <span style={{ color: '#64748b', display: 'block', fontSize: '0.72rem' }}>Trạng thái chung:</span>
                    <span
                      style={{
                        display: 'inline-block',
                        marginTop: '2px',
                        padding: '1px 6px',
                        borderRadius: '4px',
                        fontSize: '0.72rem',
                        fontWeight: 600,
                        backgroundColor:
                          selectedOrder.status === 'cho_duyet' ? '#fef3c7' :
                          selectedOrder.status === 'da_duyet' ? '#e0f2fe' :
                          selectedOrder.status === 'dang_san_xuat' ? '#ede9fe' :
                          selectedOrder.status === 'tu_choi' ? '#ffe4e6' : '#dcfce7',
                        color:
                          selectedOrder.status === 'cho_duyet' ? '#b45309' :
                          selectedOrder.status === 'da_duyet' ? '#0369a1' :
                          selectedOrder.status === 'dang_san_xuat' ? '#6d28d9' :
                          selectedOrder.status === 'tu_choi' ? '#e11d48' : '#15803d',
                      }}
                    >
                      {selectedOrder.status === 'cho_duyet' ? 'Chờ duyệt' :
                       selectedOrder.status === 'da_duyet' ? 'Đã duyệt' :
                       selectedOrder.status === 'dang_san_xuat' ? 'Đang sản xuất' :
                       selectedOrder.status === 'tu_choi' ? 'Từ chối' : 'Hoàn tất'}
                    </span>
                  </div>

                  <div>
                    <span style={{ color: '#64748b', display: 'block', fontSize: '0.72rem' }}>Kế toán duyệt:</span>
                    <span
                      style={{
                        display: 'inline-block',
                        marginTop: '2px',
                        padding: '1px 6px',
                        borderRadius: '4px',
                        fontSize: '0.72rem',
                        fontWeight: 600,
                        backgroundColor:
                          selectedOrder.keToanDuyet === 'approved' ? '#dcfce7' :
                          selectedOrder.keToanDuyet === 'rejected' ? '#ffe4e6' : '#fef3c7',
                        color:
                          selectedOrder.keToanDuyet === 'approved' ? '#15803d' :
                          selectedOrder.keToanDuyet === 'rejected' ? '#e11d48' : '#b45309',
                      }}
                    >
                      {selectedOrder.keToanDuyet === 'approved' ? '✓ Đã phê duyệt' :
                       selectedOrder.keToanDuyet === 'rejected' ? '✕ Đã từ chối' : '⏳ Chờ duyệt'}
                    </span>
                  </div>
                </div>

                <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid #f1f5f9', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '0.8rem' }}>
                  <div>
                    <span style={{ color: '#64748b', display: 'block', fontSize: '0.72rem' }}>Trạng thái kho:</span>
                    <span
                      style={{
                        display: 'inline-block',
                        marginTop: '2px',
                        padding: '1px 6px',
                        borderRadius: '4px',
                        fontSize: '0.72rem',
                        fontWeight: 600,
                        backgroundColor: selectedOrder.trangThaiKho === 'out_of_stock' ? '#fef3c7' : '#dcfce7',
                        color: selectedOrder.trangThaiKho === 'out_of_stock' ? '#b45309' : '#15803d',
                      }}
                    >
                      {selectedOrder.trangThaiKho === 'out_of_stock' ? 'Thiếu hàng' : 'Đủ hàng'}
                    </span>
                  </div>
                  <div>
                    <span style={{ color: '#64748b', display: 'block', fontSize: '0.72rem' }}>Người phụ trách:</span>
                    <strong style={{ color: '#1e293b' }}>{selectedOrder.salesPerson || 'Phòng Kinh doanh'}</strong>
                  </div>
                </div>

                {/* Các chứng từ tự động liên kết (nếu có) */}
                {(selectedOrder.purchaseRequestCode || selectedOrder.stockMovementCode || selectedOrder.hasLenhXuatKho) && (
                  <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid #f1f5f9' }} className="space-y-1">
                    {selectedOrder.purchaseRequestCode && (
                      <div className="flex items-center gap-1.5 text-[11px] text-blue-700 bg-blue-50 px-2 py-1 rounded">
                        <FileEarmarkArrowDownFill size={11} className="shrink-0" />
                        <span>Phiếu mua vật tư: <strong>{selectedOrder.purchaseRequestCode}</strong></span>
                      </div>
                    )}
                    {(selectedOrder.stockMovementCode || selectedOrder.hasLenhXuatKho) && (
                      <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 bg-emerald-50 px-2 py-1 rounded">
                        <SendCheckFill size={11} className="shrink-0" />
                        <span>Lệnh xuất kho: <strong>{selectedOrder.stockMovementCode || 'Đã tạo lệnh xuất'}</strong></span>
                      </div>
                    )}
                  </div>
                )}

                <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid #f1f5f9', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '0.8rem' }}>
                  <div>
                    <span style={{ color: '#64748b', display: 'block', fontSize: '0.72rem' }}>Ngày đặt hàng:</span>
                    <strong style={{ color: '#1e293b' }}>{selectedOrder.orderDate}</strong>
                  </div>
                  <div>
                    <span style={{ color: '#64748b', display: 'block', fontSize: '0.72rem' }}>Hạn giao hàng:</span>
                    <strong style={{ color: '#1e293b' }}>{selectedOrder.deliveryDate}</strong>
                  </div>
                </div>
              </div>

              {/* KHỐI 3: THANH TOÁN */}
              <div style={{ backgroundColor: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '10px', padding: '12px' }}>
                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#065f46', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '8px' }}>
                  Thanh toán
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <span style={{ color: '#047857', fontSize: '0.8rem' }}>Tổng tiền đơn hàng:</span>
                  <strong style={{ fontSize: '1.05rem', color: '#0f172a' }}>{formatVND(selectedOrder.totalAmount)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '4px', borderTop: '1px solid #d1fae5' }}>
                  <span style={{ color: '#047857', fontSize: '0.8rem' }}>Đã nhận thanh toán:</span>
                  <strong style={{ color: '#059669' }}>{formatVND(selectedOrder.paidAmount)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '4px', marginTop: '4px', borderTop: '1px dashed #a7f3d0' }}>
                  <span style={{ color: '#047857', fontSize: '0.8rem' }}>Còn phải thu:</span>
                  <strong style={{ color: selectedOrder.totalAmount - selectedOrder.paidAmount > 0 ? '#dc2626' : '#059669' }}>
                    {formatVND(Math.max(0, selectedOrder.totalAmount - selectedOrder.paidAmount))}
                  </strong>
                </div>
              </div>

              {/* KHỐI 4: GHI CHÚ & VẬT TƯ SẢN XUẤT */}
              <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '6px' }}>
                  Vật tư sản xuất và linh kiện
                </div>
                <div className="flex items-center justify-between text-xs py-1">
                  <span className="text-slate-600">Trạng thái linh kiện:</span>
                  <span className="font-semibold text-slate-800">
                    {fetchingOrderDetails
                      ? 'Đang kiểm tra...'
                      : orderDetails.some((it: any) => !it.canProduce && it.isManufactured && Number(it.missingQty || 0) > 0)
                      ? '⚠ Thiếu vật tư sản xuất'
                      : '✓ Đủ điều kiện'}
                  </span>
                </div>
                {selectedOrder.ghiChu && (
                  <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid #f1f5f9', fontSize: '0.78rem', color: '#475569' }}>
                    <span style={{ color: '#64748b', display: 'block', fontSize: '0.7rem', fontWeight: 600 }}>Ghi chú:</span>
                    <span>{selectedOrder.ghiChu}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </Offcanvas>
      )}

      {/* ── CONFIRM DIALOG XÁC NHẬN XÓA ĐƠN HÀNG ĐƠN LẺ ── */}
      <ConfirmDialog
        isOpen={showSingleOrderDeleteConfirm}
        title="Xác nhận xóa dữ liệu đơn hàng"
        message={`Bạn có chắc chắn muốn xóa đơn hàng "${selectedOrder?.code || ''}" khỏi hệ thống? Dữ liệu sau khi xóa sẽ không thể phục hồi.`}
        variant="danger"
        confirmText="Xác nhận xóa"
        cancelText="Hủy bỏ"
        onConfirm={() => {
          if (selectedOrder) {
            handleDeleteSingleOrder(selectedOrder.id);
          }
        }}
        onClose={() => setShowSingleOrderDeleteConfirm(false)}
      />

      {/* ── CONFIRM DIALOG XÁC NHẬN XÓA DỮ LIỆU HÀNG LOẠT ── */}
      <ConfirmDialog
        isOpen={showDeleteConfirm}
        title={
          currentStep === 1
            ? 'Xác nhận xóa dữ liệu đơn hàng'
            : currentStep === 2
            ? 'Xác nhận xóa yêu cầu đề xuất'
            : currentStep === 3
            ? 'Xác nhận xóa giao dịch dòng vào'
            : 'Xác nhận xóa lệnh chi tiền'
        }
        message={
          currentStep === 1
            ? `Bạn có chắc chắn muốn xóa ${selectedOrderIds.size} đơn hàng đã chọn khỏi hệ thống? Dữ liệu sau khi xóa sẽ không thể phục hồi.`
            : currentStep === 2
            ? `Bạn có chắc chắn muốn xóa ${selectedRequestIds.size} yêu cầu đề xuất đã chọn khỏi hệ thống? Dữ liệu sau khi xóa sẽ không thể phục hồi.`
            : currentStep === 3
            ? `Bạn có chắc chắn muốn xóa ${selectedInflowIds.size} giao dịch dòng vào đã chọn khỏi hệ thống? Dữ liệu sau khi xóa sẽ không thể phục hồi.`
            : `Bạn có chắc chắn muốn xóa ${selectedOutflowIds.size} lệnh chi tiền đã chọn khỏi hệ thống? Dữ liệu sau khi xóa sẽ không thể phục hồi.`
        }
        variant="danger"
        confirmText="Xác nhận xóa"
        cancelText="Hủy bỏ"
        onConfirm={handleDeleteSelectedItems}
        onClose={() => setShowDeleteConfirm(false)}
      />

      {/* ── OFFCANVAS XỬ LÝ YÊU CẦU TẠM ỨNG & ĐỀ NGHỊ CHI TIỀN (BƯỚC 2 - COMPONENT DÙNG CHUNG) ── */}
      {selectedRequest && (
        <PaymentOrderOffcanvas
          isOpen={Boolean(selectedRequest)}
          onClose={() => setSelectedRequest(null)}
          data={selectedRequest}
          onShowToast={onShowToast}
          onSuccess={() => {
            setSelectedRequest(null);
            setRequests((prev) =>
              prev.map((r) =>
                r.id === selectedRequest.id ? { ...r, status: 'da_giai_ngan' } : r
              )
            );
          }}
        />
      )}

      {/* ── OFFCANVAS XEM CHI TIẾT & HẠCH TOÁN LỆNH CHI (BƯỚC 4) ── */}
      {selectedOutflow && (
        <Offcanvas
          isOpen={true}
          onClose={() => setSelectedOutflow(null)}
          icon={<Receipt size={22} className="text-blue-600" />}
          title={`Xác nhận chi tiền: ${selectedOutflow.code}`}
          description={
            selectedOutflow.status === 'da_chi'
              ? 'Đã giải ngân và hạch toán Sổ nhật ký chung'
              : 'Chờ Kế toán trưởng giải ngân và ghi sổ kép tự động'
          }
          subHeader={
            <div className="px-4 py-2 bg-slate-50 flex items-center justify-between gap-2 border-b border-slate-200 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                <span>Mã chứng từ:</span>
                <span className="font-mono text-blue-700 font-bold">{selectedOutflow.code}</span>
              </div>
              {selectedOutflow.status === 'da_chi' ? (
                <span className="text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded border border-emerald-300 flex items-center gap-1">
                  <CheckCircleFill size={11} className="text-emerald-600" />
                  Đã giải ngân
                </span>
              ) : (
                <span className="text-[11px] font-bold text-amber-700 bg-amber-100 px-2 py-0.5 rounded border border-amber-300 flex items-center gap-1">
                  <Clock size={11} className="text-amber-600" />
                  Chờ giải ngân
                </span>
              )}
            </div>
          }
          width="400px"
          footer={
            <div className="flex items-center justify-between gap-2 w-full">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setIsReconcilingCashflow(false);
                  setSelectedOutflow(null);
                }}
              >
                Đóng
              </Button>
              <div className="flex items-center gap-2">
                {isReconcilingCashflow ? (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={reconcileCashflowSaving}
                      onClick={() => setIsReconcilingCashflow(false)}
                    >
                      Huỷ
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      isLoading={reconcileCashflowSaving}
                      disabled={
                        reconcileCashflowSaving ||
                        reconcileCashflowAmount === undefined ||
                        reconcileCashflowAmount === null ||
                        isNaN(Number(reconcileCashflowAmount)) ||
                        Number(reconcileCashflowAmount) < 0 ||
                        Math.round(Number(reconcileCashflowAmount)) === Math.round(Number(selectedOutflow.amount) || 0)
                      }
                      leftIcon={<CheckCircle size={13} />}
                      onClick={async () => {
                        const nextVal = Math.max(0, Math.round(Number(reconcileCashflowAmount) || 0));
                        if (nextVal < 0 || nextVal === Math.round(Number(selectedOutflow.amount) || 0)) {
                          return;
                        }
                        setReconcileCashflowSaving(true);
                        try {
                          await fetch('/api/debts/reconcile-entry', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              type: 'outflow',
                              entryId: selectedOutflow.id,
                              entryCode: selectedOutflow.code,
                              newAmount: nextVal,
                              note: reconcileCashflowNote.trim(),
                            }),
                          });
                          const nextNote = reconcileCashflowNote.trim() || selectedOutflow.categoryTitle;
                          setOutflows((prev) =>
                            prev.map((o) =>
                              o.id === selectedOutflow.id
                                ? { ...o, amount: nextVal, categoryTitle: nextNote }
                                : o
                            )
                          );
                          setSelectedOutflow((prev) =>
                            prev ? { ...prev, amount: nextVal, categoryTitle: nextNote } : null
                          );
                          setIsReconcilingCashflow(false);
                          onShowToast?.(
                            'success',
                            'Đối soát thành công',
                            `Đã cập nhật số tiền lệnh chi ${selectedOutflow.code} thành ${formatVND(nextVal)}`
                          );
                        } finally {
                          setReconcileCashflowSaving(false);
                        }
                      }}
                    >
                      Lưu đối soát
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      leftIcon={<PencilSquare size={13} />}
                      onClick={() => {
                        setReconcileCashflowAmount(selectedOutflow.amount);
                        setReconcileCashflowNote(`Đối soát công nợ chứng từ ${selectedOutflow.code}`);
                        setIsReconcilingCashflow(true);
                      }}
                    >
                      Đối soát
                    </Button>
                    {selectedOutflow.status === 'cho_chi' ? (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={async () => {
                          const currentOutflow = selectedOutflow;
                          const voucherNum = await handleExecutePayout(currentOutflow);
                          if (!voucherNum) return;
                          if (isPrintVoucherToggle) {
                            setPrintPreviewItem({
                              voucherCode: voucherNum,
                              code: currentOutflow.code,
                              amount: currentOutflow.amount,
                              beneficiary: currentOutflow.beneficiary,
                              categoryTitle: currentOutflow.categoryTitle,
                              note: currentOutflow.note || '',
                              method: payoutMethod,
                              debitAccount: payoutDebitAccount,
                              creditAccount: payoutCreditAccount,
                              bankAccountId: payoutBankAccountId,
                              executor: payoutExecutor,
                              date: payoutExecutionDate || new Date().toLocaleDateString('vi-VN'),
                            });
                            setIsPrintPreviewOpen(true);
                          }
                          setSelectedOutflow(null);
                        }}
                      >
                        Xác nhận giải ngân
                      </Button>
                    ) : (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          setPrintPreviewItem({
                            voucherCode: selectedOutflow.voucherCode || `PC-${selectedOutflow.code}`,
                            code: selectedOutflow.code,
                            amount: selectedOutflow.amount,
                            beneficiary: selectedOutflow.beneficiary,
                            categoryTitle: selectedOutflow.categoryTitle,
                            note: selectedOutflow.note || '',
                            method: payoutMethod,
                            debitAccount: payoutDebitAccount,
                            creditAccount: payoutCreditAccount,
                            bankAccountId: payoutBankAccountId,
                            executor: payoutExecutor,
                            date: payoutExecutionDate || selectedOutflow.dueDate || new Date().toLocaleDateString('vi-VN'),
                          });
                          setIsPrintPreviewOpen(true);
                        }}
                      >
                        <Printer size={13} className="mr-1 inline" />
                        In chứng từ chi
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          }
        >
          <div className="flex flex-col gap-3 text-[13px] pb-4">
            {/* 1. THẺ THÔNG TIN KHOẢN MỤC CHI TIÊU & ĐƠN VỊ THỤ HƯỞNG */}
            <div className="bg-rose-50/80 border border-rose-200 rounded-xl p-3 flex flex-col gap-1.5">
              <div className="text-[10.5px] uppercase font-bold text-rose-700 tracking-wider">
                Khoản mục chi tiêu
              </div>
              <div className="font-bold text-slate-900 text-sm leading-snug">
                {selectedOutflow.categoryTitle}
              </div>
              <div className="text-xs text-rose-950/80 pt-1.5 border-t border-rose-200/60 mt-0.5 flex items-center justify-between">
                <span>Đơn vị thụ hưởng:</span>
                <strong className="text-slate-900 font-semibold truncate max-w-[240px]">
                  {selectedOutflow.beneficiary}
                </strong>
              </div>
            </div>

            {/* 2. CARD ĐỊNH KHOẢN TỰ ĐỘNG SỔ NHẬT KÝ CHUNG (TÀI KHOẢN KẾ TOÁN TT 200) */}
            <div className="p-3 bg-[#f8fafc] border border-blue-200/70 rounded-xl flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                  ĐỊNH KHOẢN TỰ ĐỘNG SỔ NHẬT KÝ CHUNG
                </span>
                <span className="text-[11px] font-bold text-[#0284c7] bg-[#e0f2fe] px-2 py-0.5 rounded-md border border-[#bae6fd]">
                  Nợ TK {payoutDebitAccount} / Có TK {payoutCreditAccount}
                </span>
              </div>

              {/* Ô CHỌN TÀI KHOẢN KẾ TOÁN NỢ (Chi phí / Công nợ) */}
              <div>
                <Select
                  label="Tài khoản Kế toán NỢ (Chi phí / Công nợ)"
                  required
                  value={payoutDebitAccount}
                  onChange={(e) => setPayoutDebitAccount(e.target.value)}
                  disabled={selectedOutflow.status === 'da_chi'}
                  options={STANDARD_DEBIT_ACCOUNTS.map((acc) => ({
                    value: acc.code,
                    label: acc.name,
                  }))}
                />
              </div>

              {/* Ô CHỌN TÀI KHOẢN KẾ TOÁN CÓ (Nguồn xuất quỹ kế toán) */}
              <div>
                <Select
                  label="Tài khoản Kế toán CÓ (Nguồn xuất quỹ)"
                  required
                  value={payoutCreditAccount}
                  onChange={(e) => handlePayoutCreditChange(e.target.value)}
                  disabled={selectedOutflow.status === 'da_chi'}
                  options={ACCOUNTING_CREDIT_ACCOUNTS.map((acc) => ({
                    value: acc.code,
                    label: acc.name,
                  }))}
                />
              </div>

              <div className="text-[10.5px] text-slate-500 italic leading-snug">
                * Hạch toán kép vào Sổ nhật ký chung theo chế độ kế toán doanh nghiệp (TT 99/2025).
              </div>
            </div>

            {/* 3. THẺ SỐ TIỀN XUẤT QUỸ */}
            <div className="p-3 bg-rose-50/90 border border-rose-200 rounded-xl flex items-center justify-between">
              <span className="text-xs font-bold text-rose-800 uppercase tracking-wide">
                Số tiền xuất quỹ:
              </span>
              <span className="text-lg font-extrabold text-rose-600">
                {formatVND(selectedOutflow.amount)}
              </span>
            </div>

            {isReconcilingCashflow && (
              <div className="p-3 bg-blue-50/90 border border-blue-200 rounded-xl flex flex-col gap-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-blue-900">Đối soát giá trị tiền</span>
                  <Badge variant="brand">{selectedOutflow.code}</Badge>
                </div>
                <NumberInput
                  label="Số tiền sau đối soát"
                  required
                  hideZero={false}
                  suffix="₫"
                  value={reconcileCashflowAmount}
                  onValueChange={(val) => setReconcileCashflowAmount(val)}
                />
                <Input
                  label="Nội dung chi tiết / Lý do điều chỉnh"
                  value={reconcileCashflowNote}
                  onChange={(e) => setReconcileCashflowNote(e.target.value)}
                  placeholder="Nhập nội dung đối soát..."
                />
              </div>
            )}

            {/* CÔNG TẮC TOGGLE "IN CHỨNG TỪ" DƯỚI SỐ TIỀN XUẤT QUỸ */}
            <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between shadow-xs">
              <div className="flex flex-col">
                <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Printer size={13} className="text-blue-600" />
                  In chứng từ
                </span>
                <span className="text-[11px] text-slate-500">
                  {payoutMethod === 'tien_mat'
                    ? 'Tự động mở xem trước Phiếu chi sau khi giải ngân'
                    : 'Tự động mở xem trước Ủy nhiệm chi (UNC) sau khi giải ngân'}
                </span>
              </div>
              <div className="flex items-center">
                <Toggle
                  checked={isPrintVoucherToggle}
                  onChange={(val) => setIsPrintVoucherToggle(val)}
                  disabled={selectedOutflow.status === 'da_chi'}
                />
              </div>
            </div>

            {/* 4. CHI TIẾT GIẢI NGÂN: NGƯỜI CHI, NGÀY CHI, HÌNH THỨC & TÀI KHOẢN NGÂN HÀNG TRÍCH TIỀN */}
            <div className="border border-slate-200 rounded-xl p-3 bg-white space-y-2.5 shadow-sm">
              <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Thông tin giải ngân &amp; Chứng từ
              </div>

              {/* Ô HÌNH THỨC THANH TOÁN (CHO PHÉP THAY ĐỔI) & HẠN GIẢI NGÂN */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <Select
                    label="Hình thức thanh toán"
                    value={payoutMethod}
                    disabled={selectedOutflow.status === 'da_chi'}
                    onChange={(e) => handlePayoutMethodChange(e.target.value as 'unc_ngan_hang' | 'tien_mat')}
                    options={[
                      { value: 'unc_ngan_hang', label: 'Ủy nhiệm chi (UNC)' },
                      { value: 'tien_mat', label: 'Phiếu chi tiền mặt' },
                    ]}
                  />
                </div>

                <div>
                  <span className="block text-[11px] text-slate-500 mb-1">Hạn giải ngân:</span>
                  <div className="h-[38px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 flex items-center">
                    {selectedOutflow.dueDate}
                  </div>
                </div>
              </div>

              {/* Ô CHỌN TÀI KHOẢN NGÂN HÀNG TRÍCH TIỀN / QUỸ XUẤT TIỀN */}
              <div className="pt-2 border-t border-slate-100">
                <Select
                  label="Tài khoản ngân hàng trích tiền / Quỹ xuất tiền"
                  required
                  value={payoutBankAccountId}
                  onChange={(e) => handlePayoutBankAccountChange(e.target.value)}
                  disabled={selectedOutflow.status === 'da_chi'}
                  options={companyAccounts.map((acc) => ({
                    value: acc.id,
                    label: acc.label,
                  }))}
                />
                {(() => {
                  const selectedBank = companyAccounts.find((b) => b.id === payoutBankAccountId);
                  if (!selectedBank) return null;
                  return (
                    <div className="text-[11px] text-slate-500 bg-slate-50 p-2 rounded-lg border border-slate-200/70 mt-1.5 flex flex-col gap-0.5">
                      {selectedBank.type === 'bank' ? (
                        <>
                          <div><span className="font-semibold text-slate-700">Ngân hàng:</span> {selectedBank.bankName}</div>
                          <div><span className="font-semibold text-slate-700">Số tài khoản:</span> <span className="font-mono font-bold text-blue-700">{selectedBank.accountNumber}</span> - {selectedBank.branch}</div>
                        </>
                      ) : selectedBank.type === 'cash' ? (
                        <div><span className="font-semibold text-slate-700">Nguồn tiền:</span> Thủ quỹ xuất tiền mặt trực tiếp tại két công ty Seajong</div>
                      ) : (
                        <div><span className="font-semibold text-slate-700">Hình thức:</span> Bù trừ đối chiếu công nợ nhà cung cấp hai bên</div>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
                <div>
                  <Input
                    type="text"
                    label="Ngày chi thực tế"
                    value={payoutExecutionDate}
                    onChange={(e) => setPayoutExecutionDate(e.target.value)}
                    placeholder="DD/MM/YYYY"
                    disabled={selectedOutflow.status === 'da_chi'}
                  />
                </div>

                <div>
                  <Select
                    label="Người thực hiện chi"
                    value={payoutExecutor}
                    onChange={(e) => setPayoutExecutor(e.target.value)}
                    disabled={selectedOutflow.status === 'da_chi'}
                    options={financeEmployees.map((emp) => ({
                      value: emp.value,
                      label: emp.label,
                    }))}
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <span className="block text-[11px] text-slate-500 mb-0.5">Số chứng từ kế toán:</span>
                {selectedOutflow.voucherCode ? (
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-emerald-700 text-xs bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      {selectedOutflow.voucherCode}
                    </span>
                    <span className="text-[11px] text-emerald-600 font-medium">
                      (Đã ghi sổ kép)
                    </span>
                  </div>
                ) : (
                  <span className="text-xs text-amber-600 italic">
                    Tự động cấp số Phiếu chi PC-... khi nhấn Xác nhận giải ngân
                  </span>
                )}
              </div>

              {selectedOutflow.note && (
                <div className="pt-2 border-t border-slate-100">
                  <span className="block text-[11px] text-slate-500 mb-1">Nội dung chi tiết / Căn cứ:</span>
                  <div className="text-xs text-slate-700 bg-slate-50 p-2 rounded-lg border border-slate-100 leading-relaxed">
                    {selectedOutflow.note}
                  </div>
                </div>
              )}
            </div>
          </div>
        </Offcanvas>
      )}

      {/* ── OFFCANVAS XEM CHI TIẾT & XÁC NHẬN THU TIỀN VÀO QUỸ (BƯỚC 3) ── */}
      {selectedInflow && (
        <Offcanvas
          isOpen={true}
          onClose={() => setSelectedInflow(null)}
          icon={<Receipt size={22} className="text-emerald-600" />}
          title={`Xác nhận thu nợ: ${selectedInflow.code}`}
          description={
            selectedInflow.status !== 'cho_thu'
              ? 'Đã thu vào quỹ và hạch toán Sổ nhật ký chung'
              : 'Chờ Thủ quỹ / Kế toán xác nhận thu tiền vào quỹ và ghi sổ kép tự động'
          }
          subHeader={
            <div className="px-4 py-2 bg-slate-50 flex items-center justify-between gap-2 border-b border-slate-200 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                <span>Mã chứng từ:</span>
                <span className="font-mono text-emerald-700 font-bold">{selectedInflow.code}</span>
              </div>
              {selectedInflow.status !== 'cho_thu' ? (
                <span className="text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded border border-emerald-300 flex items-center gap-1">
                  <CheckCircleFill size={11} className="text-emerald-600" />
                  {selectedInflow.status === 'da_doi_soat' ? 'Đã đối soát' : 'Đã vào quỹ'}
                </span>
              ) : (
                <span className="text-[11px] font-bold text-amber-700 bg-amber-100 px-2 py-0.5 rounded border border-amber-300 flex items-center gap-1">
                  <Clock size={11} className="text-amber-600" />
                  Chờ xác nhận thu
                </span>
              )}
            </div>
          }
          width="400px"
          footer={
            <div className="flex items-center justify-between gap-2 w-full">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setIsReconcilingCashflow(false);
                  setSelectedInflow(null);
                }}
              >
                Đóng
              </Button>
              <div className="flex items-center gap-2">
                {isReconcilingCashflow ? (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={reconcileCashflowSaving}
                      onClick={() => setIsReconcilingCashflow(false)}
                    >
                      Huỷ
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      isLoading={reconcileCashflowSaving}
                      disabled={
                        reconcileCashflowSaving ||
                        reconcileCashflowAmount === undefined ||
                        reconcileCashflowAmount === null ||
                        isNaN(Number(reconcileCashflowAmount)) ||
                        Number(reconcileCashflowAmount) < 0 ||
                        Math.round(Number(reconcileCashflowAmount)) === Math.round(Number(selectedInflow.amount) || 0)
                      }
                      leftIcon={<CheckCircle size={13} />}
                      onClick={async () => {
                        const nextVal = Math.max(0, Math.round(Number(reconcileCashflowAmount) || 0));
                        if (nextVal < 0 || nextVal === Math.round(Number(selectedInflow.amount) || 0)) {
                          return;
                        }
                        setReconcileCashflowSaving(true);
                        try {
                          await fetch('/api/debts/reconcile-entry', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              type: 'inflow',
                              entryId: selectedInflow.id,
                              entryCode: selectedInflow.code,
                              newAmount: nextVal,
                              note: reconcileCashflowNote.trim(),
                            }),
                          });
                          const nextNote = reconcileCashflowNote.trim() || selectedInflow.sourceTitle;
                          setInflows((prev) =>
                            prev.map((inf) =>
                              inf.id === selectedInflow.id
                                ? { ...inf, amount: nextVal, sourceTitle: nextNote }
                                : inf
                            )
                          );
                          setSelectedInflow((prev) =>
                            prev ? { ...prev, amount: nextVal, sourceTitle: nextNote } : null
                          );
                          setIsReconcilingCashflow(false);
                          onShowToast?.(
                            'success',
                            'Đối soát thành công',
                            `Đã cập nhật số tiền phiếu thu ${selectedInflow.code} thành ${formatVND(nextVal)}`
                          );
                        } finally {
                          setReconcileCashflowSaving(false);
                        }
                      }}
                    >
                      Lưu đối soát
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      leftIcon={<PencilSquare size={13} />}
                      onClick={() => {
                        setReconcileCashflowAmount(selectedInflow.amount);
                        setReconcileCashflowNote(`Đối soát công nợ chứng từ ${selectedInflow.code}`);
                        setIsReconcilingCashflow(true);
                      }}
                    >
                      Đối soát
                    </Button>
                    {selectedInflow.status === 'cho_thu' ? (
                      <Button
                        variant="primary"
                        size="sm"
                        className="!bg-emerald-600 hover:!bg-emerald-700 !text-white"
                        onClick={() => {
                          const currentInflow = selectedInflow;
                          const voucherNum = handleExecuteInflow(currentInflow);
                          if (isInflowPrintToggle) {
                            setPrintPreviewItem({
                              voucherCode: voucherNum,
                              code: currentInflow.code,
                              amount: currentInflow.amount,
                              beneficiary: currentInflow.payerName,
                              categoryTitle: currentInflow.sourceTitle,
                              note: currentInflow.note || '',
                              method: inflowMethod === 'tien_mat' ? 'tien_mat' : 'ngan_hang',
                              direction: 'inflow',
                              debitAccount: inflowDebitAccount,
                              creditAccount: inflowCreditAccount,
                              bankAccountId: inflowBankAccountId,
                              executor: inflowCollector,
                              date: inflowExecutionDate || new Date().toLocaleDateString('vi-VN'),
                            });
                            setIsPrintPreviewOpen(true);
                          }
                          setSelectedInflow(null);
                        }}
                      >
                        <CheckCircleFill size={13} className="mr-1 inline" />
                        Xác nhận thu tiền
                      </Button>
                    ) : (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          setPrintPreviewItem({
                            voucherCode: selectedInflow.voucherCode || selectedInflow.code,
                            code: selectedInflow.code,
                            amount: selectedInflow.amount,
                            beneficiary: selectedInflow.payerName,
                            categoryTitle: selectedInflow.sourceTitle,
                            note: selectedInflow.note || '',
                            method: inflowMethod === 'tien_mat' ? 'tien_mat' : 'ngan_hang',
                            direction: 'inflow',
                            debitAccount: inflowDebitAccount,
                            creditAccount: inflowCreditAccount,
                            bankAccountId: inflowBankAccountId,
                            executor: inflowCollector,
                            date: inflowExecutionDate || new Date().toLocaleDateString('vi-VN'),
                          });
                          setIsPrintPreviewOpen(true);
                        }}
                      >
                        <Printer size={13} className="mr-1 inline" />
                        In chứng từ thu
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          }
        >
          <div className="flex flex-col gap-3 text-[13px] pb-4">
            {/* 1. THẺ THÔNG TIN KHOẢN MỤC THU & ĐỐI TƯỢNG NỘP */}
            <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3 flex flex-col gap-1.5">
              <div className="text-[10.5px] uppercase font-bold text-emerald-800 tracking-wider">
                Khoản mục thu tiền
              </div>
              <div className="font-bold text-slate-900 text-sm leading-snug">
                {selectedInflow.sourceTitle}
              </div>
              <div className="text-xs text-emerald-950/80 pt-1.5 border-t border-emerald-200/60 mt-0.5 flex items-center justify-between">
                <span>Đối tượng nộp tiền:</span>
                <strong className="text-slate-900 font-semibold truncate max-w-[240px]">
                  {selectedInflow.payerName}
                </strong>
              </div>
            </div>

            {/* 2. CARD ĐỊNH KHOẢN TỰ ĐỘNG SỔ NHẬT KÝ CHUNG (TÀI KHOẢN KẾ TOÁN TT 200) */}
            <div className="p-3 bg-[#f8fafc] border border-blue-200/70 rounded-xl flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                  ĐỊNH KHOẢN TỰ ĐỘNG SỔ NHẬT KÝ CHUNG
                </span>
                <span className="text-[11px] font-bold text-[#0284c7] bg-[#e0f2fe] px-2 py-0.5 rounded-md border border-[#bae6fd]">
                  Nợ TK {inflowDebitAccount} / Có TK {inflowCreditAccount}
                </span>
              </div>

              {/* Ô CHỌN TÀI KHOẢN KẾ TOÁN NỢ (Nguồn thu nhận tiền) */}
              <div>
                <Select
                  label="Tài khoản Kế toán NỢ (Nguồn nhận tiền vào)"
                  required
                  value={inflowDebitAccount}
                  onChange={(e) => handleInflowDebitChange(e.target.value)}
                  disabled={selectedInflow.status !== 'cho_thu'}
                  options={INFLOW_DEBIT_ACCOUNTS.map((acc) => ({
                    value: acc.code,
                    label: acc.name,
                  }))}
                />
              </div>

              {/* Ô CHỌN TÀI KHOẢN KẾ TOÁN CÓ (Công nợ phải thu / Doanh thu) */}
              <div>
                <Select
                  label="Tài khoản Kế toán CÓ (Công nợ / Doanh thu / Nguồn thu)"
                  required
                  value={inflowCreditAccount}
                  onChange={(e) => setInflowCreditAccount(e.target.value)}
                  disabled={selectedInflow.status !== 'cho_thu'}
                  options={INFLOW_CREDIT_ACCOUNTS.map((acc) => ({
                    value: acc.code,
                    label: acc.name,
                  }))}
                />
              </div>

              <div className="text-[10.5px] text-slate-500 italic leading-snug">
                * Hạch toán kép vào Sổ nhật ký chung theo chế độ kế toán doanh nghiệp (TT 99/2025).
              </div>
            </div>

            {/* 3. THẺ SỐ TIỀN THỰC THU QUỸ */}
            <div className="p-3 bg-emerald-50/90 border border-emerald-200 rounded-xl flex items-center justify-between">
              <span className="text-xs font-bold text-emerald-800 uppercase tracking-wide">
                Số tiền thực thu vào quỹ:
              </span>
              <span className="text-lg font-extrabold text-emerald-600">
                +{formatVND(selectedInflow.amount)}
              </span>
            </div>

            {isReconcilingCashflow && (
              <div className="p-3 bg-blue-50/90 border border-blue-200 rounded-xl flex flex-col gap-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-blue-900">Đối soát giá trị tiền</span>
                  <Badge variant="brand">{selectedInflow.code}</Badge>
                </div>
                <NumberInput
                  label="Số tiền sau đối soát"
                  required
                  hideZero={false}
                  suffix="₫"
                  value={reconcileCashflowAmount}
                  onValueChange={(val) => setReconcileCashflowAmount(val)}
                />
                <Input
                  label="Nội dung chi tiết / Lý do điều chỉnh"
                  value={reconcileCashflowNote}
                  onChange={(e) => setReconcileCashflowNote(e.target.value)}
                  placeholder="Nhập nội dung đối soát..."
                />
              </div>
            )}

            {/* CÔNG TẮC TOGGLE "IN CHỨNG TỪ" */}
            <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between shadow-xs">
              <div className="flex flex-col">
                <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Printer size={13} className="text-blue-600" />
                  In chứng từ thu
                </span>
                <span className="text-[11px] text-slate-500">
                  {inflowMethod === 'tien_mat'
                    ? 'Tự động mở xem trước Phiếu thu tiền mặt sau khi xác nhận thu'
                    : 'Tự động mở xem trước Giấy báo Có ngân hàng sau khi xác nhận thu'}
                </span>
              </div>
              <div className="flex items-center">
                <Toggle
                  checked={isInflowPrintToggle}
                  onChange={(val) => setIsInflowPrintToggle(val)}
                  disabled={selectedInflow.status !== 'cho_thu'}
                />
              </div>
            </div>

            {/* 4. CHI TIẾT THU TIỀN: HÌNH THỨC, TÀI KHOẢN NGÂN HÀNG NHẬN, NGƯỜI THU */}
            <div className="border border-slate-200 rounded-xl p-3 bg-white space-y-2.5 shadow-sm">
              <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Thông tin thu tiền &amp; Chứng từ
              </div>

              {/* Ô HÌNH THỨC THANH TOÁN (CHO PHÉP THAY ĐỔI) & NGÀY CHỨNG TỪ */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <Select
                    label="Hình thức nhận tiền"
                    value={inflowMethod}
                    disabled={selectedInflow.status !== 'cho_thu'}
                    onChange={(e) => handleInflowMethodChange(e.target.value as 'ngan_hang' | 'tien_mat')}
                    options={[
                      { value: 'ngan_hang', label: 'Chuyển khoản ngân hàng' },
                      { value: 'tien_mat', label: 'Tiền mặt tại quỹ' },
                    ]}
                  />
                </div>

                <div>
                  <span className="block text-[11px] text-slate-500 mb-1">Ngày lập phiếu / ghi nhận:</span>
                  <div className="h-[38px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 flex items-center">
                    {selectedInflow.date}
                  </div>
                </div>
              </div>

              {/* Ô CHỌN TÀI KHOẢN NGÂN HÀNG NHẬN TIỀN / QUỸ NHẬN TIỀN */}
              <div className="pt-2 border-t border-slate-100">
                <Select
                  label="Tài khoản ngân hàng nhận tiền / Quỹ nhận tiền"
                  required
                  value={inflowBankAccountId}
                  onChange={(e) => handleInflowBankAccountChange(e.target.value)}
                  disabled={selectedInflow.status !== 'cho_thu'}
                  options={companyAccounts.map((acc) => ({
                    value: acc.id,
                    label: acc.label,
                  }))}
                />
                {(() => {
                  const selectedBank = companyAccounts.find((b) => b.id === inflowBankAccountId);
                  if (!selectedBank) return null;
                  return (
                    <div className="text-[11px] text-slate-500 bg-slate-50 p-2 rounded-lg border border-slate-200/70 mt-1.5 flex flex-col gap-0.5">
                      {selectedBank.type === 'bank' ? (
                        <>
                          <div><span className="font-semibold text-slate-700">Ngân hàng thụ hưởng:</span> {selectedBank.bankName}</div>
                          <div><span className="font-semibold text-slate-700">Số tài khoản:</span> <span className="font-mono font-bold text-blue-700">{selectedBank.accountNumber}</span> - {selectedBank.branch}</div>
                        </>
                      ) : selectedBank.type === 'cash' ? (
                        <div><span className="font-semibold text-slate-700">Nơi nhận quỹ:</span> Tiền mặt tại két thủ quỹ công ty Seajong</div>
                      ) : (
                        <div><span className="font-semibold text-slate-700">Hình thức:</span> Bù trừ đối chiếu công nợ hai chiều</div>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
                <div>
                  <Input
                    type="text"
                    label="Ngày thu tiền thực tế"
                    value={inflowExecutionDate}
                    onChange={(e) => setInflowExecutionDate(e.target.value)}
                    placeholder="DD/MM/YYYY"
                    disabled={selectedInflow.status !== 'cho_thu'}
                  />
                </div>

                <div>
                  <Select
                    label="Người thực hiện thu"
                    value={inflowCollector}
                    onChange={(e) => setInflowCollector(e.target.value)}
                    disabled={selectedInflow.status !== 'cho_thu'}
                    options={financeEmployees.map((emp) => ({
                      value: emp.value,
                      label: emp.label,
                    }))}
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <span className="block text-[11px] text-slate-500 mb-0.5">Số chứng từ kế toán:</span>
                {selectedInflow.voucherCode ? (
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-emerald-700 text-xs bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      {selectedInflow.voucherCode}
                    </span>
                    <span className="text-[11px] text-emerald-600 font-medium">
                      (Đã ghi sổ kép)
                    </span>
                  </div>
                ) : (
                  <span className="text-xs text-amber-600 italic">
                    Tự động cấp số Phiếu thu PT-... khi nhấn Xác nhận thu tiền
                  </span>
                )}
              </div>

              {selectedInflow.note && (
                <div className="pt-2 border-t border-slate-100">
                  <span className="block text-[11px] text-slate-500 mb-1">Nội dung chi tiết / Căn cứ:</span>
                  <div className="text-xs text-slate-700 bg-slate-50 p-2 rounded-lg border border-slate-100 leading-relaxed">
                    {selectedInflow.note}
                  </div>
                </div>
              )}
            </div>
          </div>
        </Offcanvas>
      )}

      {/* ── OFFCANVAS TẠO PHIẾU THU MỚI RỘNG 400PX (BƯỚC 3) ── */}
      {showCreateInflowModal && (
        <Offcanvas
          isOpen={showCreateInflowModal}
          onClose={() => setShowCreateInflowModal(false)}
          title="Lập phiếu thu tiền mới"
          width="400px"
          footer={
            <div className="flex justify-end gap-2 w-full">
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => setShowCreateInflowModal(false)}
              >
                Hủy bỏ
              </Button>
              <Button
                variant="primary"
                size="sm"
                type="submit"
                form="form-create-cash-inflow"
                className="!bg-emerald-600 hover:!bg-emerald-700 !text-white"
              >
                Tạo phiếu thu
              </Button>
            </div>
          }
        >
          <form
            id="form-create-cash-inflow"
            onSubmit={handleCreateInflowSubmit}
            className="flex flex-col gap-3 text-[13px] pb-4"
          >
            {/* 1. ĐỐI TƯỢNG NỘP TIỀN */}
            <div>
              <Input
                type="text"
                label="Đối tượng nộp tiền (Khách hàng / Nhân viên / Ngân hàng)"
                required
                value={newInflowPayer}
                onChange={(e) => setNewInflowPayer(e.target.value)}
                placeholder="Ví dụ: Đại lý Minh Châu, Lê Văn Dũng..."
              />
            </div>

            {/* 2. KHOẢN MỤC THU / LÝ DO NỘP */}
            <div>
              <Select
                label="Loại nghiệp vụ thu tiền"
                value={newInflowSourceTitle}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewInflowSourceTitle(val);
                  const op = INFLOW_OPERATION_TYPES.find((o) => o.label === val);
                  if (op) {
                    setNewInflowDebitAccount(op.debit);
                    setNewInflowCreditAccount(op.credit);
                    setNewInflowMethod(op.method);
                    if (op.method === 'tien_mat') {
                      setNewInflowBankAccountId('cash_fund');
                    } else {
                      setNewInflowBankAccountId('vcb');
                    }
                  }
                }}
                options={INFLOW_OPERATION_TYPES.map((op) => ({
                  value: op.label,
                  label: op.label,
                }))}
              />
            </div>

            {/* 3. CARD ĐỊNH KHOẢN SỔ NHẬT KÝ CHUNG */}
            <div className="p-3 bg-[#f8fafc] border border-blue-200/70 rounded-xl flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                  ĐỊNH KHOẢN SỔ NHẬT KÝ CHUNG
                </span>
                <span className="text-[11px] font-bold text-[#0284c7] bg-[#e0f2fe] px-2 py-0.5 rounded-md border border-[#bae6fd]">
                  Nợ TK {newInflowDebitAccount} / Có TK {newInflowCreditAccount}
                </span>
              </div>

              <div>
                <Select
                  label="Tài khoản Kế toán NỢ (Nguồn nhận tiền vào)"
                  required
                  value={newInflowDebitAccount}
                  onChange={(e) => setNewInflowDebitAccount(e.target.value)}
                  options={INFLOW_DEBIT_ACCOUNTS.map((acc) => ({
                    value: acc.code,
                    label: acc.name,
                  }))}
                />
              </div>

              <div>
                <Select
                  label="Tài khoản Kế toán CÓ (Công nợ / Doanh thu)"
                  required
                  value={newInflowCreditAccount}
                  onChange={(e) => setNewInflowCreditAccount(e.target.value)}
                  options={INFLOW_CREDIT_ACCOUNTS.map((acc) => ({
                    value: acc.code,
                    label: acc.name,
                  }))}
                />
              </div>
            </div>

            {/* 4. SỐ TIỀN & HÌNH THỨC */}
            <div className="grid grid-cols-2 gap-2.5">
              <Input
                type="number"
                label="Số tiền thu (đồng)"
                required
                min={1000}
                value={newInflowAmount}
                onChange={(e) => setNewInflowAmount(e.target.value)}
                placeholder="0"
                suffix="đồng"
              />

              <Select
                label="Hình thức nhận tiền"
                value={newInflowMethod}
                onChange={(e) => {
                  const val = e.target.value as 'ngan_hang' | 'tien_mat';
                  setNewInflowMethod(val);
                  if (val === 'tien_mat') {
                    setNewInflowDebitAccount('1111');
                    setNewInflowBankAccountId('cash_fund');
                  } else {
                    setNewInflowDebitAccount('1121');
                    setNewInflowBankAccountId('vcb');
                  }
                }}
                options={[
                  { value: 'ngan_hang', label: 'Chuyển khoản ngân hàng' },
                  { value: 'tien_mat', label: 'Tiền mặt tại quỹ' },
                ]}
              />
            </div>

            {/* TÀI KHOẢN NGÂN HÀNG / QUỸ TIỀN MẶT */}
            <div>
              <Select
                label="Tài khoản ngân hàng nhận tiền / Quỹ nhận tiền"
                required
                value={newInflowBankAccountId}
                onChange={(e) => {
                  const bId = e.target.value;
                  setNewInflowBankAccountId(bId);
                  const b = companyAccounts.find((item) => item.id === bId);
                  if (b?.type === 'bank') {
                    setNewInflowMethod('ngan_hang');
                    setNewInflowDebitAccount('1121');
                  } else if (b?.type === 'cash') {
                    setNewInflowMethod('tien_mat');
                    setNewInflowDebitAccount('1111');
                  }
                }}
                options={companyAccounts.map((acc) => ({
                  value: acc.id,
                  label: acc.label,
                }))}
              />
            </div>

            {/* 5. NGƯỜI LẬP PHIẾU */}
            <div>
              <Select
                label="Người lập phiếu thu / Kế toán ghi nhận"
                value={newInflowCollector}
                onChange={(e) => setNewInflowCollector(e.target.value)}
                options={financeEmployees.map((emp) => ({
                  value: emp.value,
                  label: emp.label,
                }))}
              />
            </div>

            {/* 6. GHI CHÚ */}
            <div>
              <Input
                type="text"
                label="Diễn giải chi tiết / Căn cứ chứng từ"
                value={newInflowNote}
                onChange={(e) => setNewInflowNote(e.target.value)}
                placeholder="Ví dụ: Thu tiền cọc theo hợp đồng số..."
              />
            </div>
          </form>
        </Offcanvas>
      )}

      {/* ── OFFCANVAS TẠO LỆNH CHI MỚI RỘNG 400PX (BƯỚC 4) ── */}
      {(() => {
        const autoLimit = accountingSingleLimit;
        const isAutoEnabled = accountingAutoEnabled;
        const numAmount = Number(newAmount) || 0;
        const todayStr = new Date().toLocaleDateString('vi-VN');
        const todayDisbursedTotal = outflows
          .filter((o) => String(o.dueDate || '').includes(todayStr) && o.status === 'da_chi')
          .reduce((s, o) => s + (Number(o.amount) || 0), 0);
        const isExceeded = numAmount > autoLimit || (todayDisbursedTotal + numAmount > accountingDailyLimit);
        const isMustSubmitApproval = numAmount > 0 && (!isAutoEnabled || isExceeded);
        const isEligibleAutoApprove = isAutoEnabled && numAmount > 0 && !isExceeded;
        const willSubmit = isMustSubmitApproval || isSubmitForApproval;

        return (
          <Offcanvas
            isOpen={showCreateOutflowModal}
            onClose={() => setShowCreateOutflowModal(false)}
            title="Tạo lệnh chi tiền mới"
            width="400px"
            footer={
              <div className="flex justify-end gap-2 w-full">
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => setShowCreateOutflowModal(false)}
                >
                  Hủy bỏ
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  type="submit"
                  form="form-create-cash-outflow"
                >
                  {willSubmit ? 'Trình duyệt' : 'Xác nhận chi'}
                </Button>
              </div>
            }
          >
            <form
              id="form-create-cash-outflow"
              onSubmit={handleCreateOutflow}
              className="flex flex-col gap-3 text-[13px] pb-4"
            >
              {/* 1. ĐỐI TƯỢNG THỤ HƯỞNG */}
              <Input
                label="Đối tượng thụ hưởng"
                required
                value={newBeneficiary}
                onChange={(e) => setNewBeneficiary(e.target.value)}
                placeholder="Ví dụ: Công ty CP Đúc Đồng và kim Khí Minh Phát hoặc Nhà máy Sứ Vệ Sinh Tân Á..."
              />

              {/* 2. LOẠI NGHIỆP VỤ CHI (GIAO DIỆN THEO CHUẨN THIẾT KẾ ĐÍNH KÈM) */}
              <div className="relative">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Loại nghiệp vụ chi <span className="text-red-500">*</span>
                </label>

                {/* Khung ô chọn có text xanh dương đậm, nút x xóa và mũi tên v */}
                <div
                  onClick={() => setIsExpenseDropdownOpen(!isExpenseDropdownOpen)}
                  className="w-full min-h-[40px] px-3 py-2 bg-white border border-slate-300 hover:border-sky-400 focus-within:border-sky-500 rounded-lg flex items-center justify-between gap-2 cursor-pointer shadow-sm transition-all"
                >
                  <div className="flex-1 truncate">
                    {newCategoryTitle ? (
                      <span className="font-semibold text-[#0369a1] text-[13px] leading-snug">
                        {newCategoryTitle}
                      </span>
                    ) : (
                      <span className="text-slate-400 text-xs">
                        Chọn loại nghiệp vụ chi thiết bị vệ sinh...
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 flex-shrink-0 text-slate-400">
                    {newCategoryTitle && (
                      <button
                        type="button"
                        onClick={handleClearExpenseOp}
                        className="p-1 hover:text-slate-600 rounded-full hover:bg-slate-100 transition-colors"
                        title="Xóa lựa chọn"
                      >
                        <XLg size={11} />
                      </button>
                    )}
                    <ChevronDown
                      size={13}
                      className={`transition-transform duration-200 text-slate-500 ${
                        isExpenseDropdownOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </div>
                </div>

                {/* Popup dropdown danh mục nghiệp vụ chi */}
                {isExpenseDropdownOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-[1500]"
                      onClick={() => setIsExpenseDropdownOpen(false)}
                    />
                    <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl z-[1510] overflow-hidden max-h-64 flex flex-col">
                      <div className="p-2 border-b border-slate-100 bg-slate-50/80">
                        <input
                          type="text"
                          value={expenseSearchKeyword}
                          onChange={(e) => setExpenseSearchKeyword(e.target.value)}
                          placeholder="Tìm kiếm nghiệp vụ chi thiết bị vệ sinh..."
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-500"
                          autoFocus
                          onClick={(e) => e.stopPropagation()}
                        />
                      </div>

                      <div className="overflow-y-auto max-h-72">
                        {filteredExpenseOps.length === 0 ? (
                          <div className="py-6 text-center text-xs text-slate-400">
                            Không tìm thấy nghiệp vụ phù hợp
                          </div>
                        ) : (
                          Object.entries(groupedExpenseOps).map(([groupTitle, items]) => (
                            <div key={groupTitle}>
                              {/* TIÊU ĐỀ PHÂN NHÓM CHUẨN KẾ TOÁN GIỐNG HÌNH 2 */}
                              <div className="px-3 py-1.5 bg-slate-50 text-sky-700 text-[11px] font-bold uppercase tracking-wider border-y border-slate-100 sticky top-0 z-10 select-none shadow-sm">
                                {groupTitle}
                              </div>

                              <div className="divide-y divide-slate-50">
                                {items.map((op) => {
                                  const isSelected = selectedExpenseOpId === op.id || newCategoryTitle === op.label;
                                  const targetCredit = newMethod === 'tien_mat' ? '1111' : (op.credit === '1111' ? '1121' : op.credit);
                                  return (
                                    <div
                                      key={op.id}
                                      onClick={() => handleSelectExpenseOp(op)}
                                      className={`px-3 py-2 cursor-pointer transition-colors flex items-center justify-between gap-2 ${
                                        isSelected ? 'bg-sky-50 text-sky-950' : 'hover:bg-slate-50 text-slate-700'
                                      }`}
                                    >
                                      <div className="flex-1 min-w-0 pr-1">
                                        <div className={`text-[12.5px] leading-snug line-clamp-2 ${isSelected ? 'font-semibold text-sky-900' : 'text-slate-800'}`}>
                                          {op.label}
                                        </div>
                                        <div className="text-[11px] text-slate-400 font-normal mt-0.5">
                                          Nợ TK {op.debit} • Có TK {targetCredit}
                                        </div>
                                      </div>

                                      {/* DẤU TÍCH XANH NẾU ĐANG ĐƯỢC CHỌN GIỐNG HÌNH 2 */}
                                      {isSelected && (
                                        <Check2 size={16} className="text-sky-600 flex-shrink-0" />
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* 3. CARD ĐỊNH KHOẢN SỔ NHẬT KÝ CHUNG (TÀI KHOẢN KẾ TOÁN TT 200) */}
              <div className="p-3 bg-[#f8fafc] border border-blue-200/70 rounded-xl flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                    ĐỊNH KHOẢN SỔ NHẬT KÝ CHUNG
                  </span>
                  <span className="text-[11px] font-bold text-[#0284c7] bg-[#e0f2fe] px-2 py-0.5 rounded-md border border-[#bae6fd]">
                    Nợ TK {selectedDebitAccount} / Có TK {selectedCreditAccount}
                  </span>
                </div>

                {/* Dòng 1: Tài khoản Kế toán NỢ */}
                <div>
                  <Select
                    label="Tài khoản Kế toán NỢ (Chi phí / Công nợ)"
                    required
                    value={selectedDebitAccount}
                    onChange={(e) => setSelectedDebitAccount(e.target.value)}
                    options={STANDARD_DEBIT_ACCOUNTS.map((acc) => ({
                      value: acc.code,
                      label: acc.name,
                    }))}
                  />
                </div>

                {/* Dòng 2: Tài khoản Kế toán CÓ */}
                <div>
                  <Select
                    label="Tài khoản Kế toán CÓ (Nguồn xuất quỹ)"
                    required
                    value={selectedCreditAccount}
                    onChange={(e) => handleNewCreditChange(e.target.value)}
                    options={ACCOUNTING_CREDIT_ACCOUNTS.map((acc) => ({
                      value: acc.code,
                      label: acc.name,
                    }))}
                  />
                </div>
              </div>

              {/* 4. SỐ TIỀN & PHƯƠNG THỨC THANH TOÁN */}
              <div className="grid grid-cols-2 gap-2.5">
                <Input
                  type="number"
                  label="Số tiền chi (đồng)"
                  required
                  min={1000}
                  value={newAmount}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewAmount(val);
                    const limit = accountingSingleLimit;
                    const enabled = accountingAutoEnabled;
                    const num = Number(val) || 0;
                    const todayStr = new Date().toLocaleDateString('vi-VN');
                    const todayDisbursedTotal = outflows
                      .filter((o) => String(o.dueDate || '').includes(todayStr) && o.status === 'da_chi')
                      .reduce((s, o) => s + (Number(o.amount) || 0), 0);
                    if (num > limit || (todayDisbursedTotal + num > accountingDailyLimit) || !enabled) {
                      setIsSubmitForApproval(true);
                    } else {
                      setIsSubmitForApproval(false);
                    }
                  }}
                  placeholder="0"
                  suffix="đồng"
                />

                <Select
                  label="Phương thức thanh toán"
                  value={newMethod}
                  onChange={(e) => handleMethodChange(e.target.value as any)}
                  options={[
                    { value: 'unc_ngan_hang', label: 'Ủy nhiệm chi (UNC)' },
                    { value: 'tien_mat', label: 'Phiếu chi tiền mặt' },
                  ]}
                />
              </div>

              {/* Ô CHỌN TÀI KHOẢN NGÂN HÀNG TRÍCH TIỀN / QUỸ XUẤT TIỀN THỰC TẾ */}
              <div>
                <Select
                  label="Tài khoản ngân hàng trích tiền / Quỹ xuất tiền"
                  required
                  value={selectedBankAccountId}
                  onChange={(e) => handleNewBankAccountChange(e.target.value)}
                  options={companyAccounts.map((acc) => ({
                    value: acc.id,
                    label: acc.label,
                  }))}
                />
                {(() => {
                  const selectedBank = companyAccounts.find((b) => b.id === selectedBankAccountId);
                  if (!selectedBank) return null;
                  return (
                    <div className="text-[11px] text-slate-500 bg-slate-50 p-2 rounded-lg border border-slate-200/70 mt-1 flex flex-col gap-0.5">
                      {selectedBank.type === 'bank' ? (
                        <>
                          <div><span className="font-semibold text-slate-700">Ngân hàng:</span> {selectedBank.bankName}</div>
                          <div><span className="font-semibold text-slate-700">Số tài khoản:</span> <span className="font-mono font-bold text-blue-700">{selectedBank.accountNumber}</span> - {selectedBank.branch}</div>
                        </>
                      ) : selectedBank.type === 'cash' ? (
                        <div><span className="font-semibold text-slate-700">Nguồn tiền:</span> Thủ quỹ xuất tiền mặt trực tiếp tại két công ty Seajong</div>
                      ) : (
                        <div><span className="font-semibold text-slate-700">Hình thức:</span> Bù trừ đối chiếu công nợ nhà cung cấp hai bên</div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* 5. NGƯỜI ĐỀ XUẤT / LẬP LỆNH CHI (TỪ DATABASE) */}
              <div>
                <Select
                  label="Người đề xuất / Lập lệnh chi"
                  value={newCreator}
                  onChange={(e) => setNewCreator(e.target.value)}
                  options={financeEmployees.map((emp) => ({
                    value: emp.value,
                    label: emp.label,
                  }))}
                />
              </div>

              {/* Chỉ báo định mức tự động chi của Kế toán theo Nội quy lao động */}
              {newAmount && Number(newAmount) > 0 && (() => {
                if (!isAutoEnabled) {
                  return (
                    <div className="text-[11px] text-amber-700 bg-amber-50 px-2.5 py-1.5 rounded-md border border-amber-200 flex items-center gap-1.5 leading-snug">
                      <ExclamationTriangleFill size={12} className="text-amber-600 flex-shrink-0" />
                      <span>Cơ chế tự động chi đang tắt trong Quy chế — Lệnh chi bắt buộc chuyển sang <strong>Trình Ban Giám đốc</strong>.</span>
                    </div>
                  );
                }
                if (isExceeded) {
                  return (
                    <div className="text-[11px] text-amber-800 bg-amber-50 px-2.5 py-1.5 rounded-md border border-amber-200 flex items-center gap-1.5 leading-snug">
                      <ExclamationTriangleFill size={12} className="text-amber-600 flex-shrink-0" />
                      <span>Vượt hạn mức tự động chi (&gt; <strong>{autoLimit.toLocaleString('vi-VN')} đồng</strong>) — Bắt buộc <strong>Trình Ban Giám đốc</strong> ký duyệt.</span>
                    </div>
                  );
                }
                return (
                  <div className="text-[11px] text-emerald-800 bg-emerald-50 px-2.5 py-1.5 rounded-md border border-emerald-200 flex items-center gap-1.5 leading-snug">
                    <CheckCircleFill size={12} className="text-emerald-600 flex-shrink-0" />
                    <span>Trong hạn mức tự động chi (≤ <strong>{autoLimit.toLocaleString('vi-VN')} đồng</strong>) — Kế toán được phê duyệt &amp; giải ngân trực tiếp.</span>
                  </div>
                );
              })()}

              {/* GHI CHÚ */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ghi chú
                </label>
                <textarea
                  rows={2}
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder="Ghi chú điều khoản hợp đồng hoặc căn cứ đề xuất..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs focus:ring-1 focus:ring-blue-500 focus:border-blue-500 outline-none resize-none"
                />
              </div>

              {/* CHECKBOX TRÌNH DUYỆT & IN PHIẾU CHI */}
              <div className="flex items-center gap-5 pt-0.5 pb-1">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="submit-approval-check"
                    checked={willSubmit}
                    disabled={isMustSubmitApproval}
                    onChange={(e) => {
                      if (!isMustSubmitApproval) {
                        setIsSubmitForApproval(e.target.checked);
                      }
                    }}
                    className={`w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 ${
                      isMustSubmitApproval ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                    }`}
                  />
                  <label
                    htmlFor="submit-approval-check"
                    className={`text-xs font-medium select-none flex items-center gap-1.5 ${
                      isMustSubmitApproval ? 'cursor-not-allowed text-slate-500' : 'cursor-pointer text-slate-800'
                    }`}
                  >
                    <span>Trình duyệt</span>
                    {isMustSubmitApproval ? (
                      <span className="text-[10px] font-normal text-amber-700 bg-amber-100/80 px-1.5 py-0.5 rounded border border-amber-300">
                        Bắt buộc
                      </span>
                    ) : isEligibleAutoApprove ? (
                      <span className="text-[10px] font-normal text-emerald-700 bg-emerald-100/80 px-1.5 py-0.5 rounded border border-emerald-300">
                        Tự duyệt
                      </span>
                    ) : null}
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="print-voucher-check"
                    checked={isPrintVoucher}
                    onChange={(e) => setIsPrintVoucher(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                  />
                  <label
                    htmlFor="print-voucher-check"
                    className="text-xs font-medium text-slate-800 cursor-pointer select-none"
                  >
                    In phiếu chi
                  </label>
                </div>
              </div>
            </form>
          </Offcanvas>
        );
      })()}

      {/* ── MODAL XEM TRƯỚC VÀ IN CHỨNG TỪ (PRINTPREVIEW) CHO PHIẾU CHI & ỦY NHIỆM CHI ── */}
      {isPrintPreviewOpen && printPreviewItem && (() => {
        const parts = (printPreviewItem.date || '').split(/[\/\-]/);
        const day = parts.length === 3 ? (parts[0].length === 4 ? parts[2] : parts[0]) : String(new Date().getDate()).padStart(2, '0');
        const month = parts.length === 3 ? parts[1] : String(new Date().getMonth() + 1).padStart(2, '0');
        const year = parts.length === 3 ? (parts[0].length === 4 ? parts[0] : parts[2]) : String(new Date().getFullYear());
        const isInflow = printPreviewItem.direction === 'inflow';
        const isCashInflow = isInflow && printPreviewItem.method === 'tien_mat';
        const isCreditAdvice = isInflow && (printPreviewItem.method === 'ngan_hang' || printPreviewItem.method === 'unc_ngan_hang');
        const isUNC = !isInflow && printPreviewItem.method === 'unc_ngan_hang';
        const isCashOutflow = !isInflow && printPreviewItem.method === 'tien_mat';

        const docTitle = isInflow
          ? (isCashInflow ? 'PHIẾU THU TIỀN MẶT' : 'GIẤY BÁO CÓ (CREDIT ADVICE)')
          : (isUNC ? 'ỦY NHIỆM CHI (UNC)' : 'PHIẾU CHI TIỀN MẶT');

        const getBankInfo = (bankAccId?: string, code?: string) => {
          const found = companyAccounts.find((b) => b.id === bankAccId);
          if (found && found.type === 'bank') {
            return {
              bankName: found.bankName,
              branch: found.branch,
              accountNumber: found.accountNumber,
            };
          }
          if (bankAccId === 'vcb' || code === '1121') {
            return {
              bankName: 'Ngân hàng TMCP Ngoại thương Việt Nam (Vietcombank)',
              branch: 'Chi nhánh Hà Nội',
              accountNumber: '0021000492888',
            };
          }
          if (bankAccId === 'vietin' || code === '1124') {
            return {
              bankName: 'Ngân hàng TMCP Công thương Việt Nam (VietinBank)',
              branch: 'Chi nhánh Tây Hà Nội',
              accountNumber: '113002891920',
            };
          }
          if (bankAccId === 'mb' || code === '1123') {
            return {
              bankName: 'Ngân hàng TMCP Quân đội (MB Bank)',
              branch: 'Chi nhánh Sở Giao Dịch',
              accountNumber: '0880199283888',
            };
          }
          return {
            bankName: 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam (BIDV)',
            branch: 'Chi nhánh Thăng Long, Hà Nội',
            accountNumber: '12810000392818',
          };
        };

        const bankInfo = getBankInfo(printPreviewItem.bankAccountId, printPreviewItem.creditAccount);
        const amountWords = convertNumberToVietnameseWords(printPreviewItem.amount);

        return (
          <PrintPreview
            isOpen={isPrintPreviewOpen}
            onClose={() => setIsPrintPreviewOpen(false)}
            documentTitle={docTitle}
            documentCode={printPreviewItem.voucherCode}
            date={`Ngày ${day} tháng ${month} năm ${year}`}
            department="Phòng Tài chính – Kế toán"
            author={printPreviewItem.executor}
            defaultPaperSize="A4"
            defaultOrientation="portrait"
            hideSidebar={true}
          >
            {() => (
              <div
                style={{
                  fontFamily: '"Times New Roman", Times, serif',
                  color: '#000000',
                  lineHeight: 1.45,
                  fontSize: '13pt',
                  width: '100%',
                }}
              >
                {/* 1. MẪU ỦY NHIỆM CHI (UNC) CHO NGÂN HÀNG (DÒNG TIỀN RA) */}
                {isUNC && (
                  <div>
                    {/* Header ngân hàng & Mẫu UNC */}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        borderBottom: '2px solid #000',
                        paddingBottom: '12px',
                        marginBottom: '16px',
                      }}
                    >
                      <div style={{ maxWidth: '65%' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '13pt', textTransform: 'uppercase', color: '#0369a1' }}>
                          {bankInfo.bankName}
                        </div>
                        <div style={{ fontSize: '10.5pt', marginTop: '3px' }}>
                          <strong>Chi nhánh:</strong> {bankInfo.branch}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', minWidth: '32%' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '11.5pt' }}>Mẫu số: 01/UNC</div>
                        <div style={{ fontSize: '10pt', marginTop: '2px' }}>
                          <strong>Số UNC:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 'bold' }}>{printPreviewItem.voucherCode}</span>
                        </div>
                        <div style={{ fontSize: '10pt', fontStyle: 'italic', marginTop: '2px' }}>
                          Ngày {day}/{month}/{year}
                        </div>
                      </div>
                    </div>

                    {/* Tiêu đề Ủy nhiệm chi */}
                    <div style={{ textAlign: 'center', margin: '14px 0 18px 0' }}>
                      <h1
                        style={{
                          fontSize: '20pt',
                          fontWeight: 'bold',
                          letterSpacing: '1px',
                          margin: '0 0 4px 0',
                          textTransform: 'uppercase',
                        }}
                      >
                        ỦY NHIỆM CHI - PAYMENT ORDER
                      </h1>
                      <div style={{ fontStyle: 'italic', fontSize: '11pt' }}>
                        (Chuyển khoản thanh toán qua hệ thống ngân hàng)
                      </div>
                    </div>

                    {/* Khung Thông tin Bên chuyển & Bên nhận */}
                    <div
                      style={{
                        border: '1.5px solid #000',
                        borderRadius: '4px',
                        padding: '12px 14px',
                        marginBottom: '14px',
                      }}
                    >
                      {/* BÊN TRẢ TIỀN */}
                      <div style={{ marginBottom: '12px', paddingBottom: '10px', borderBottom: '1px dashed #666' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt', textTransform: 'uppercase', color: '#0369a1', marginBottom: '4px' }}>
                          A. ĐƠN VỊ TRẢ TIỀN (TRÍCH NỢ):
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '4px', fontSize: '11.5pt' }}>
                          <span>Tên tài khoản:</span>
                          <strong style={{ textTransform: 'uppercase' }}>
                            {company?.company_name || 'CÔNG TY CỔ PHẦN SEAJONG FAUCET VIỆT NAM'}
                          </strong>
                          <span>Số tài khoản:</span>
                          <strong style={{ fontSize: '12.5pt', fontFamily: 'monospace', color: '#000' }}>
                            {bankInfo.accountNumber}
                          </strong>
                          <span>Tại ngân hàng:</span>
                          <span>{bankInfo.bankName} - {bankInfo.branch}</span>
                        </div>
                      </div>

                      {/* BÊN THỤ HƯỞNG */}
                      <div>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt', textTransform: 'uppercase', color: '#0369a1', marginBottom: '4px' }}>
                          B. ĐƠN VỊ THỤ HƯỞNG (GHI CÓ):
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '4px', fontSize: '11.5pt' }}>
                          <span>Tên đơn vị nhận:</span>
                          <strong style={{ textTransform: 'uppercase' }}>{printPreviewItem.beneficiary}</strong>
                          <span>Số tài khoản:</span>
                          <span style={{ fontSize: '12pt', fontFamily: 'monospace', fontWeight: 'bold' }}>
                            0491000889218
                          </span>
                          <span>Tại ngân hàng:</span>
                          <span>Ngân hàng TMCP Ngoại thương Việt Nam (Vietcombank) - Chi nhánh Hải Phòng</span>
                        </div>
                      </div>
                    </div>

                    {/* Khung Số tiền & Nội dung */}
                    <div
                      style={{
                        border: '1.5px solid #000',
                        borderRadius: '4px',
                        padding: '12px 14px',
                        marginBottom: '16px',
                        backgroundColor: '#fafafa',
                      }}
                    >
                      <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '6px', fontSize: '12pt' }}>
                        <span>Số tiền bằng số:</span>
                        <strong style={{ fontSize: '14pt', color: '#b91c1c' }}>
                          {formatVND(printPreviewItem.amount)}
                        </strong>
                        <span>Số tiền bằng chữ:</span>
                        <strong style={{ fontStyle: 'italic' }}>{amountWords}</strong>
                        <span>Nội dung chi tiết:</span>
                        <span>{printPreviewItem.note || printPreviewItem.categoryTitle}</span>
                        <span>Phí chuyển tiền:</span>
                        <span>Đơn vị trả tiền chịu</span>
                      </div>
                    </div>

                    {/* Chữ ký hai bên và ngân hàng */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1.2fr 1fr',
                        gap: '16px',
                        marginTop: '20px',
                      }}
                    >
                      <div style={{ border: '1px solid #999', borderRadius: '4px', padding: '10px', textAlign: 'center' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt', textTransform: 'uppercase', marginBottom: '4px' }}>
                          ĐƠN VỊ TRẢ TIỀN (SEAJONG)
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-around', marginTop: '12px' }}>
                          <div>
                            <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>Kế toán trưởng</div>
                            <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, họ tên)</div>
                            <div style={{ height: '70px' }} />
                            <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>{printPreviewItem.executor}</div>
                          </div>
                          <div>
                            <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>Chủ tài khoản</div>
                            <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, đóng dấu)</div>
                            <div style={{ height: '70px' }} />
                            <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>
                              {company?.legal_rep || 'Ban Giám Đốc'}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div style={{ border: '1px solid #999', borderRadius: '4px', padding: '10px', textAlign: 'center' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt', textTransform: 'uppercase', marginBottom: '4px' }}>
                          DÀNH CHO NGÂN HÀNG
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-around', marginTop: '12px' }}>
                          <div>
                            <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>Giao dịch viên</div>
                            <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, họ tên)</div>
                            <div style={{ height: '70px' }} />
                            <div style={{ fontSize: '10.5pt' }}>Đã kiểm soát</div>
                          </div>
                          <div>
                            <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>Kiểm soát viên</div>
                            <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, đóng dấu ngày)</div>
                            <div style={{ height: '70px' }} />
                            <div style={{ fontSize: '10.5pt' }}>Đã thực hiện</div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* 2. MẪU PHIẾU CHI TIỀN MẶT (MẪU 02-TT THEO THÔNG TƯ 99/2025/TT-BTC) */}
                {isCashOutflow && (
                  <div>
                    {/* Header thông tin công ty và mẫu số Thông tư */}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        marginBottom: '16px',
                      }}
                    >
                      <div style={{ maxWidth: '64%' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt', textTransform: 'uppercase', lineHeight: 1.3 }}>
                          {company?.company_name || 'CÔNG TY CỔ PHẦN SEAJONG FAUCET VIỆT NAM'}
                        </div>
                        <div style={{ fontSize: '10pt', marginTop: '2px', lineHeight: 1.35 }}>
                          <strong>Địa chỉ:</strong> {company?.address || 'KCN Phùng Xá, Thạch Thất, TP. Hà Nội'}
                        </div>
                        <div style={{ fontSize: '10pt', marginTop: '2px' }}>
                          <strong>Mã số thuế:</strong> {company?.tax_code || '0109876543'}
                        </div>
                      </div>

                      <div style={{ textAlign: 'center', minWidth: '34%' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '11.5pt' }}>Mẫu số 02 - TT</div>
                        <div style={{ fontSize: '9.5pt', fontStyle: 'italic', marginTop: '2px' }}>
                          (Ban hành theo Thông tư số 99/2025/TT-BTC
                        </div>
                        <div style={{ fontSize: '9.5pt', fontStyle: 'italic' }}>
                          Ngày 27/10/2025 của Bộ Tài chính)
                        </div>
                      </div>
                    </div>

                    {/* Tiêu đề chính Phiếu Chi */}
                    <div style={{ textAlign: 'center', margin: '20px 0 16px 0' }}>
                      <h1
                        style={{
                          fontSize: '22pt',
                          fontWeight: 'bold',
                          letterSpacing: '1px',
                          margin: '0 0 4px 0',
                          textTransform: 'uppercase',
                        }}
                      >
                        PHIẾU CHI
                      </h1>
                      <div style={{ fontStyle: 'italic', fontSize: '12pt', marginBottom: '8px' }}>
                        Ngày {day} tháng {month} năm {year}
                      </div>

                      {/* Thông tin số phiếu & Định khoản Nợ / Có */}
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'center',
                          gap: '28px',
                          fontSize: '11.5pt',
                          marginTop: '4px',
                        }}
                      >
                        <div>
                          <strong>Số:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 'bold' }}>{printPreviewItem.voucherCode}</span>
                        </div>
                        <div>
                          <strong>Nợ:</strong> <span>TK {printPreviewItem.debitAccount}</span>
                        </div>
                        <div>
                          <strong>Có:</strong> <span>TK {printPreviewItem.creditAccount}</span>
                        </div>
                      </div>
                    </div>

                    {/* Nội dung chi tiết Phiếu chi */}
                    <div style={{ fontSize: '12.5pt', lineHeight: 1.7, marginTop: '16px' }}>
                      <div>
                        - Họ và tên người nhận tiền: <strong>{printPreviewItem.beneficiary}</strong>
                      </div>
                      <div>
                        - Địa chỉ (Bộ phận): Đơn vị thụ hưởng / Khách hàng Seajong
                      </div>
                      <div>
                        - Lý do chi: {printPreviewItem.categoryTitle} {printPreviewItem.note ? `(${printPreviewItem.note})` : ''}
                      </div>
                      <div>
                        - Số tiền: <strong style={{ fontSize: '13pt', color: '#b91c1c' }}>{formatVND(printPreviewItem.amount)}</strong>
                      </div>
                      <div>
                        - Viết bằng chữ: <strong style={{ fontStyle: 'italic' }}>{amountWords}</strong>
                      </div>
                      <div>
                        - Kèm theo: 01 chứng từ kế toán gốc.
                      </div>
                    </div>

                    <div style={{ textAlign: 'right', fontStyle: 'italic', marginTop: '14px', fontSize: '11.5pt' }}>
                      Ngày {day} tháng {month} năm {year}
                    </div>

                    {/* 5 Cột Chữ ký */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(5, 1fr)',
                        textAlign: 'center',
                        marginTop: '10px',
                        gap: '6px',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>Giám đốc</div>
                        <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, đóng dấu)</div>
                        <div style={{ height: '70px' }} />
                        <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>{company?.legal_rep || 'Ban Giám Đốc'}</div>
                      </div>
                      <div>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>Kế toán trưởng</div>
                        <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, họ tên)</div>
                        <div style={{ height: '70px' }} />
                        <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>{printPreviewItem.executor}</div>
                      </div>
                      <div>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>Thủ quỹ</div>
                        <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, họ tên)</div>
                        <div style={{ height: '70px' }} />
                        <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>Thủ quỹ Seajong</div>
                      </div>
                      <div>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>Người lập phiếu</div>
                        <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, họ tên)</div>
                        <div style={{ height: '70px' }} />
                        <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>Kế toán thanh toán</div>
                      </div>
                      <div>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>Người nhận tiền</div>
                        <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, họ tên)</div>
                        <div style={{ height: '70px' }} />
                        <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>{printPreviewItem.beneficiary.slice(0, 18)}</div>
                      </div>
                    </div>

                    {/* Phần xác nhận nhận tiền */}
                    <div style={{ marginTop: '24px', paddingTop: '10px', borderTop: '1px dashed #999', fontSize: '11pt', fontStyle: 'italic' }}>
                      Đã nhận đủ số tiền (viết bằng chữ): {amountWords}
                    </div>
                  </div>
                )}

                {/* 3. MẪU PHIẾU THU TIỀN MẶT (MẪU 01-TT THEO THÔNG TƯ 99/2025/TT-BTC) (DÒNG TIỀN VÀO) */}
                {isCashInflow && (
                  <div>
                    {/* Header thông tin công ty và mẫu số Thông tư */}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        marginBottom: '16px',
                      }}
                    >
                      <div style={{ maxWidth: '64%' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt', textTransform: 'uppercase', lineHeight: 1.3 }}>
                          {company?.company_name || 'CÔNG TY CỔ PHẦN SEAJONG FAUCET VIỆT NAM'}
                        </div>
                        <div style={{ fontSize: '10pt', marginTop: '2px', lineHeight: 1.35 }}>
                          <strong>Địa chỉ:</strong> {company?.address || 'KCN Phùng Xá, Thạch Thất, TP. Hà Nội'}
                        </div>
                        <div style={{ fontSize: '10pt', marginTop: '2px' }}>
                          <strong>Mã số thuế:</strong> {company?.tax_code || '0109876543'}
                        </div>
                      </div>

                      <div style={{ textAlign: 'center', minWidth: '34%' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '11.5pt' }}>Mẫu số 01 - TT</div>
                        <div style={{ fontSize: '9.5pt', fontStyle: 'italic', marginTop: '2px' }}>
                          (Ban hành theo Thông tư số 99/2025/TT-BTC
                        </div>
                        <div style={{ fontSize: '9.5pt', fontStyle: 'italic' }}>
                          Ngày 27/10/2025 của Bộ Tài chính)
                        </div>
                      </div>
                    </div>

                    {/* Tiêu đề chính Phiếu Thu */}
                    <div style={{ textAlign: 'center', margin: '20px 0 16px 0' }}>
                      <h1
                        style={{
                          fontSize: '22pt',
                          fontWeight: 'bold',
                          letterSpacing: '1px',
                          margin: '0 0 4px 0',
                          textTransform: 'uppercase',
                          color: '#047857',
                        }}
                      >
                        PHIẾU THU
                      </h1>
                      <div style={{ fontStyle: 'italic', fontSize: '12pt', marginBottom: '8px' }}>
                        Ngày {day} tháng {month} năm {year}
                      </div>

                      {/* Thông tin số phiếu & Định khoản Nợ / Có */}
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'center',
                          gap: '28px',
                          fontSize: '11.5pt',
                          marginTop: '4px',
                        }}
                      >
                        <div>
                          <strong>Số:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 'bold' }}>{printPreviewItem.voucherCode}</span>
                        </div>
                        <div>
                          <strong>Nợ:</strong> <span>TK {printPreviewItem.debitAccount}</span>
                        </div>
                        <div>
                          <strong>Có:</strong> <span>TK {printPreviewItem.creditAccount}</span>
                        </div>
                      </div>
                    </div>

                    {/* Nội dung chi tiết Phiếu thu */}
                    <div style={{ fontSize: '12.5pt', lineHeight: 1.7, marginTop: '16px' }}>
                      <div>
                        - Họ và tên người nộp tiền: <strong>{printPreviewItem.beneficiary}</strong>
                      </div>
                      <div>
                        - Địa chỉ (Bộ phận): Khách hàng / Đại lý / Đối tác của Seajong
                      </div>
                      <div>
                        - Lý do nộp: {printPreviewItem.categoryTitle} {printPreviewItem.note ? `(${printPreviewItem.note})` : ''}
                      </div>
                      <div>
                        - Số tiền: <strong style={{ fontSize: '13pt', color: '#047857' }}>+{formatVND(printPreviewItem.amount)}</strong>
                      </div>
                      <div>
                        - Viết bằng chữ: <strong style={{ fontStyle: 'italic' }}>{amountWords}</strong>
                      </div>
                      <div>
                        - Kèm theo: 01 chứng từ kế toán gốc / Biên nhận thu tiền.
                      </div>
                    </div>

                    <div style={{ textAlign: 'right', fontStyle: 'italic', marginTop: '14px', fontSize: '11.5pt' }}>
                      Ngày {day} tháng {month} năm {year}
                    </div>

                    {/* 5 Cột Chữ ký */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(5, 1fr)',
                        textAlign: 'center',
                        marginTop: '10px',
                        gap: '6px',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>Giám đốc</div>
                        <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, đóng dấu)</div>
                        <div style={{ height: '70px' }} />
                        <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>{company?.legal_rep || 'Ban Giám Đốc'}</div>
                      </div>
                      <div>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>Kế toán trưởng</div>
                        <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, họ tên)</div>
                        <div style={{ height: '70px' }} />
                        <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>{printPreviewItem.executor}</div>
                      </div>
                      <div>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>Người nộp tiền</div>
                        <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, họ tên)</div>
                        <div style={{ height: '70px' }} />
                        <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>{printPreviewItem.beneficiary.slice(0, 18)}</div>
                      </div>
                      <div>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>Người lập phiếu</div>
                        <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, họ tên)</div>
                        <div style={{ height: '70px' }} />
                        <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>Kế toán thu tiền</div>
                      </div>
                      <div>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>Thủ quỹ</div>
                        <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, họ tên)</div>
                        <div style={{ height: '70px' }} />
                        <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>Thủ quỹ Seajong</div>
                      </div>
                    </div>

                    {/* Phần xác nhận nhận tiền */}
                    <div style={{ marginTop: '24px', paddingTop: '10px', borderTop: '1px dashed #999', fontSize: '11pt', fontStyle: 'italic' }}>
                      Đã nhận đủ số tiền (viết bằng chữ): {amountWords}
                    </div>
                  </div>
                )}

                {/* 4. MẪU GIẤY BÁO CÓ NGÂN HÀNG (CREDIT ADVICE) (DÒNG TIỀN VÀO CHUYỂN KHOẢN) */}
                {isCreditAdvice && (
                  <div>
                    {/* Header ngân hàng & Mẫu số */}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        borderBottom: '2px solid #000',
                        paddingBottom: '12px',
                        marginBottom: '16px',
                      }}
                    >
                      <div style={{ maxWidth: '65%' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '13pt', textTransform: 'uppercase', color: '#047857' }}>
                          {bankInfo.bankName}
                        </div>
                        <div style={{ fontSize: '10.5pt', marginTop: '3px' }}>
                          <strong>Chi nhánh:</strong> {bankInfo.branch}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', minWidth: '32%' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '11.5pt' }}>Mẫu số: 02/BÁO CÓ</div>
                        <div style={{ fontSize: '10pt', marginTop: '2px' }}>
                          <strong>Số Báo Có:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 'bold' }}>{printPreviewItem.voucherCode}</span>
                        </div>
                        <div style={{ fontSize: '10pt', fontStyle: 'italic', marginTop: '2px' }}>
                          Ngày {day}/{month}/{year}
                        </div>
                      </div>
                    </div>

                    {/* Tiêu đề Giấy Báo Có */}
                    <div style={{ textAlign: 'center', margin: '14px 0 18px 0' }}>
                      <h1
                        style={{
                          fontSize: '20pt',
                          fontWeight: 'bold',
                          letterSpacing: '1px',
                          margin: '0 0 4px 0',
                          textTransform: 'uppercase',
                          color: '#047857',
                        }}
                      >
                        GIẤY BÁO CÓ - CREDIT ADVICE
                      </h1>
                      <div style={{ fontStyle: 'italic', fontSize: '11pt' }}>
                        (Chứng từ ghi Có tài khoản tiền gửi thanh toán doanh nghiệp)
                      </div>
                    </div>

                    {/* Khung Thông tin tài khoản thụ hưởng & người chuyển */}
                    <div
                      style={{
                        border: '1.5px solid #000',
                        borderRadius: '4px',
                        padding: '12px 14px',
                        marginBottom: '14px',
                      }}
                    >
                      {/* ĐƠN VỊ THỤ HƯỞNG (GHI CÓ VÀO TK) */}
                      <div style={{ marginBottom: '12px', paddingBottom: '10px', borderBottom: '1px dashed #666' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt', textTransform: 'uppercase', color: '#047857', marginBottom: '4px' }}>
                          A. TÀI KHOẢN THỤ HƯỞNG (GHI CÓ):
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '4px', fontSize: '11.5pt' }}>
                          <span>Tên tài khoản:</span>
                          <strong style={{ textTransform: 'uppercase' }}>
                            {company?.company_name || 'CÔNG TY CỔ PHẦN SEAJONG FAUCET VIỆT NAM'}
                          </strong>
                          <span>Số tài khoản:</span>
                          <strong style={{ fontSize: '12.5pt', fontFamily: 'monospace', color: '#047857' }}>
                            {bankInfo.accountNumber}
                          </strong>
                          <span>Tại ngân hàng:</span>
                          <span>{bankInfo.bankName} - {bankInfo.branch}</span>
                        </div>
                      </div>

                      {/* ĐƠN VỊ NỘP / CHUYỂN TIỀN */}
                      <div>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt', textTransform: 'uppercase', color: '#047857', marginBottom: '4px' }}>
                          B. ĐƠN VỊ NỘP / CHUYỂN TIỀN:
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '4px', fontSize: '11.5pt' }}>
                          <span>Tên người nộp:</span>
                          <strong style={{ textTransform: 'uppercase' }}>{printPreviewItem.beneficiary}</strong>
                          <span>Hạch toán kế toán:</span>
                          <span>
                            Nợ <strong>TK {printPreviewItem.debitAccount}</strong> • Có <strong>TK {printPreviewItem.creditAccount}</strong>
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Khung Số tiền & Nội dung */}
                    <div
                      style={{
                        border: '1.5px solid #000',
                        borderRadius: '4px',
                        padding: '12px 14px',
                        marginBottom: '16px',
                        backgroundColor: '#f0fdf4',
                      }}
                    >
                      <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '6px', fontSize: '12pt' }}>
                        <span>Số tiền ghi Có:</span>
                        <strong style={{ fontSize: '14pt', color: '#047857' }}>
                          +{formatVND(printPreviewItem.amount)}
                        </strong>
                        <span>Số tiền bằng chữ:</span>
                        <strong style={{ fontStyle: 'italic' }}>{amountWords}</strong>
                        <span>Nội dung giao dịch:</span>
                        <span>{printPreviewItem.note || printPreviewItem.categoryTitle}</span>
                        <span>Ngày hạch toán:</span>
                        <span>{day}/{month}/{year}</span>
                      </div>
                    </div>

                    {/* Chữ ký hai bên */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: '16px',
                        marginTop: '20px',
                      }}
                    >
                      <div style={{ border: '1px solid #999', borderRadius: '4px', padding: '10px', textAlign: 'center' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt', textTransform: 'uppercase', marginBottom: '4px' }}>
                          ĐƠN VỊ THỤ HƯỞNG (SEAJONG)
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-around', marginTop: '12px' }}>
                          <div>
                            <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>Kế toán trưởng</div>
                            <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, họ tên)</div>
                            <div style={{ height: '70px' }} />
                            <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>{printPreviewItem.executor}</div>
                          </div>
                        </div>
                      </div>

                      <div style={{ border: '1px solid #999', borderRadius: '4px', padding: '10px', textAlign: 'center' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '11pt', textTransform: 'uppercase', marginBottom: '4px' }}>
                          NGÂN HÀNG THỰC HIỆN
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-around', marginTop: '12px' }}>
                          <div>
                            <div style={{ fontWeight: 'bold', fontSize: '10.5pt' }}>Kiểm soát viên</div>
                            <div style={{ fontSize: '9pt', fontStyle: 'italic' }}>(Ký, đóng dấu điện tử)</div>
                            <div style={{ height: '70px' }} />
                            <div style={{ fontSize: '10.5pt', color: '#047857', fontWeight: 'bold' }}>✓ Đã hạch toán thành công</div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </PrintPreview>
        );
      })()}

      <RejectReasonModal
        isOpen={!!rejectOrderTarget}
        onClose={() => setRejectOrderTarget(null)}
        title="Từ chối duyệt đơn hàng"
        itemTitle={rejectOrderTarget?.code ? `Đơn hàng ${rejectOrderTarget.code}` : undefined}
        itemSubtitle={rejectOrderTarget?.customerName || undefined}
        isLoading={isSubmittingOrderAction}
        onConfirm={async (reason) => {
          if (!rejectOrderTarget) return;
          await handleRejectOrder(rejectOrderTarget.id, reason);
        }}
      />
    </div>
  );
};

export default CashflowTrackingView;
