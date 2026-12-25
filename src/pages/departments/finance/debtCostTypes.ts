import type { TickerItem } from '../../../components/layout/DynamicTicker';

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

