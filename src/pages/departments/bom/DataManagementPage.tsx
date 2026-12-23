import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { StepPage } from '../../../components/common/StepPage';
import { TableToolbar } from '../../../components/common/TableToolbar';
import { FullWidthTable, SwipeableTableRow } from '../../../components/common/FullWidthTable';
import { Pagination } from '../../../components/common/Pagination';
import { Button } from '../../../components/common/Button';
import { Badge } from '../../../components/common/Badge';
import { Offcanvas } from '../../../components/common/Offcanvas';
import { Select } from '../../../components/common/Select';
import { Input } from '../../../components/common/Input';
import { ConfirmDialog, type ConfirmDialogVariant } from '../../../components/common/ConfirmDialog';
import { useToast } from '../../../components/ui/Toast';

export interface BackupFileItem {
  name: string;
  size: string;
  sizeBytes?: number;
  createdAt: string;
}

export interface CurrentDbInfo {
  fileName: string;
  size: string;
  sizeBytes: number;
  updatedAt: string;
  counts?: {
    employees: number;
    users: number;
    attendances: number;
    personalRequests: number;
    orders: number;
    customers: number;
  };
}

export interface BackupConfigState {
  autoBackupEnabled: boolean;
  scheduleFrequency: string;
  backupTime: string;
  autoCleanupEnabled: boolean;
  retentionDays: number;
  maxBackups: number;
  cleanupScope: string;
}

export interface DbTableItem {
  name: string;
  rowCount: number;
  isReady?: boolean;
}

const TABLE_VI_LABELS: Record<string, string> = {
  _ClientToModule: 'Liên kết Đơn vị – Phân hệ chức năng',
  _ProductCategories: 'Liên kết Sản phẩm – Danh mục Seajong',
  Employee: 'Hồ sơ nhân sự',
  EmploymentHistory: 'Lịch sử công tác nhân sự',
  User: 'Tài khoản người dùng',
  Attendance: 'Dữ liệu chấm công',
  AttendanceConfirmation: 'Xác nhận bảng chấm công',
  Payroll: 'Bảng lương nhân viên',
  PayrollConfirmation: 'Xác nhận phiếu lương',
  PersonalRequest: 'Yêu cầu cá nhân (Nghỉ phép, Muộn/Sớm, OT)',
  SalaryAdjustmentRequest: 'Đề xuất điều chỉnh lương nhân sự',
  TerminationRequest: 'Đề xuất chấm dứt hợp đồng lao động',
  LaborContract: 'Hợp đồng lao động',
  LaborPolicy: 'Chính sách và Nội quy lao động',
  LaborShift: 'Cấu hình ca làm việc',
  LaborLunchRule: 'Quy định ăn ca và phụ cấp suất ăn',
  LaborOvertimeRule: 'Quy định làm thêm giờ (OT)',
  LaborViolationConfig: 'Cấu hình xử lý vi phạm chấm công',
  LaborViolationRule: 'Khung hình thức kỷ luật đi muộn/về sớm',
  LaborHolidayRule: 'Lịch nghỉ Lễ, Tết hưởng nguyên lương',
  LaborLeavePolicy: 'Chính sách nghỉ phép năm và chế độ',
  InsuranceHistory: 'Lịch sử tham gia Bảo hiểm',
  InsuranceChange: 'Biến động Bảo hiểm (Báo tăng/giảm)',
  InsuranceBenefit: 'Hồ sơ Chế độ và trợ cấp Bảo hiểm',
  InsuranceConfig: 'Cấu hình tỷ lệ Bảo hiểm',
  RecruitmentRequest: 'Yêu cầu tuyển dụng',
  Candidate: 'Hồ sơ ứng viên',
  InterviewScorecard: 'Phiếu đánh giá phỏng vấn',
  EmployeeProbation: 'Hồ sơ theo dõi thử việc',
  EmployeeProbationEvent: 'Sự kiện đánh giá thử việc',
  TrainingPlan: 'Kế hoạch đào tạo',
  TrainingCourse: 'Khóa đào tạo nội bộ',
  TrainingParticipant: 'Học viên tham gia đào tạo',
  TrainingQuestion: 'Ngân hàng câu hỏi sát hạch đào tạo',
  TrainingRequest: 'Đề xuất đào tạo',
  HrAssetHandover: 'Biên bản bàn giao tài sản hành chính',
  HrStationeryDepartmentBudget: 'Định mức ngân sách văn phòng phẩm phòng ban',
  HrStationeryNorm: 'Định mức văn phòng phẩm nhân sự',
  HrSupplyCategory: 'Danh mục văn phòng phẩm và vật tư HC',
  HrSupplyItem: 'Vật tư hành chính và văn phòng phẩm',
  HrSupplyRequest: 'Yêu cầu cấp phát văn phòng phẩm',
  HrSupplyRequestItem: 'Chi tiết yêu cầu văn phòng phẩm',
  HrSupplyTransaction: 'Giao dịch nhập xuất văn phòng phẩm',
  InternalArchiveDocument: 'Văn thư lưu trữ nội bộ',
  Customer: 'Khách hàng và đại lý phân phối',
  CustomerCareHistory: 'Lịch sử chăm sóc khách hàng',
  PartnerCareHistory: 'Lịch sử chăm sóc đối tác',
  PartnerBonusFormula: 'Công thức tính thưởng đại lý và đối tác',
  SaleOrder: 'Đơn hàng bán (Sale Orders)',
  SaleOrderItem: 'Chi tiết sản phẩm đơn hàng',
  OmnichannelOrder: 'Đơn hàng đa kênh (TMĐT)',
  OmnichannelOrderItem: 'Chi tiết sản phẩm đơn đa kênh',
  RetailInvoice: 'Hóa đơn bán lẻ',
  RetailInvoiceItem: 'Chi tiết sản phẩm hóa đơn bán lẻ',
  Quotation: 'Báo giá khách hàng',
  QuotationItem: 'Chi tiết sản phẩm báo giá',
  QuotationNegotiation: 'Lịch sử đàm phán báo giá',
  Contract: 'Hợp đồng kinh tế',
  DealerSupportTicket: 'Yêu cầu hỗ trợ đại lý',
  SalesYearlyPlan: 'Kế hoạch kinh doanh năm',
  SalesMonthlyPlan: 'Kế hoạch kinh doanh tháng',
  MonthlySalesSnapshot: 'Bản chụp kết quả doanh số tháng',
  OemSalesYearlyPlan: 'Kế hoạch doanh số OEM năm',
  OemMasterYearlyPlan: 'Kế hoạch tổng thể OEM năm',
  SalesPolicy: 'Chính sách bán hàng',
  SalesPromotion: 'Chương trình khuyến mãi',
  PromotionRequest: 'Đề xuất chương trình khuyến mãi',
  ChannelConnection: 'Kết nối kênh bán hàng TMĐT',
  Competitor: 'Hồ sơ đối thủ cạnh tranh',
  Industry: 'Danh mục ngành hàng và lĩnh vực',
  InternalIncomeReport: 'Báo cáo kết quả kinh doanh nội bộ',
  InternalKpiCriteria: 'Tiêu chí đánh giá KPI nội bộ',
  InternalKpiReport: 'Báo cáo đánh giá KPI định kỳ',
  InternalKpiReportDetail: 'Chi tiết chấm điểm KPI',
  SoftSkillQA: 'Cẩm nang kỹ năng và xử lý tình huống',
  Revenue: 'Doanh thu ghi nhận',
  Expense: 'Chi phí hoạt động',
  Debt: 'Công nợ phải thu / phải trả',
  Asset: 'Tài sản cố định và CCDC',
  BankLoan: 'Khoản vay ngân hàng',
  BankDisbursement: 'Giải ngân khoản vay',
  AccountingAccount: 'Hệ thống tài khoản kế toán',
  JournalEntry: 'Bút toán nhật ký chung',
  JournalLine: 'Chi tiết dòng bút toán',
  MonthlyBalance: 'Số dư kế toán tháng',
  PaymentNotification: 'Thông báo thanh toán',
  TaxPolicyNews: 'Bản tin chính sách thuế và pháp luật',
  TaxQA: 'Hỏi đáp nghiệp vụ thuế – kế toán',
  InventoryItem: 'Danh mục vật tư và hàng hóa kho',
  InventoryCategory: 'Nhóm vật tư hàng hóa kho',
  CabinetCategoryItem: 'Danh mục tủ chậu và thiết bị phòng tắm',
  InventoryStock: 'Tồn kho theo kho bãi',
  InventoryReservation: 'Đặt giữ hàng tồn kho',
  StockMovement: 'Lịch sử nhập xuất kho',
  StockCount: 'Phiếu kiểm kê kho',
  StockCountLine: 'Chi tiết dòng kiểm kê kho',
  Warehouse: 'Danh sách kho bãi',
  LogisticsTicket: 'Phiếu điều phối kho vận',
  LogisticsTicketItem: 'Chi tiết phiếu kho vận',
  LogisticsSyncLog: 'Nhật ký đồng bộ kho vận',
  LogisticsRetentionConfig: 'Cấu hình lưu trữ dữ liệu kho vận',
  PurchaseRequest: 'Yêu cầu mua hàng (PR)',
  PurchaseRequestItem: 'Chi tiết yêu cầu mua hàng',
  PurchaseOrder: 'Đơn đặt hàng mua (PO)',
  PurchaseOrderItem: 'Chi tiết đơn đặt hàng mua',
  PurchaseOrderActivity: 'Nhật ký tiến độ đơn mua hàng',
  Supplier: 'Nhà cung cấp',
  SupplierCategory: 'Nhóm nhà cung cấp',
  Carrier: 'Đơn vị vận chuyển',
  ProductionIncident: 'Sự cố sản xuất',
  DefectRecord: 'Bản ghi lỗi sản phẩm (QC)',
  DefectActivity: 'Lịch sử xử lý lỗi chất lượng',
  QualityInspection: 'Kiểm định chất lượng (QA/QC)',
  DinhMuc: 'Định mức nguyên vật liệu (BOM)',
  DinhMucVatTu: 'Chi tiết vật tư định mức',
  SeajongProduct: 'Sản phẩm thương hiệu Seajong',
  SeajongCategory: 'Danh mục sản phẩm Seajong',
  SeajongProductVariation: 'Biến thể sản phẩm Seajong',
  SeajongSyncLog: 'Nhật ký đồng bộ sản phẩm Seajong',
  MarketingCampaign: 'Chiến dịch Marketing',
  MarketingLead: 'Khách hàng tiềm năng (Leads)',
  MarketingContent: 'Nội dung truyền thông',
  MarketingBudgetPlan: 'Ngân sách Marketing',
  MarketingBudgetItem: 'Hạng mục ngân sách Marketing',
  MarketingAnnualPlan: 'Kế hoạch Marketing năm',
  MarketingMonthlyPlan: 'Kế hoạch Marketing tháng',
  MarketingMonthlyBudgetItem: 'Chi tiết ngân sách Marketing tháng',
  MarketingMonthlyBudgetTotal: 'Tổng hợp ngân sách Marketing tháng',
  MarketingYearlyPlan: 'Kế hoạch tổng thể Marketing',
  MarketingYearlyGoal: 'Mục tiêu Marketing năm',
  MarketingYearlyTask: 'Hạng mục công việc Marketing năm',
  MarketingGeneralPlan: 'Kế hoạch Marketing tổng quát',
  OutlineMarketingPlan: 'Đề cương kế hoạch Marketing',
  MarketingExecutionGroup: 'Nhóm triển khai chiến dịch Marketing',
  MarketingExecutionDetail: 'Chi tiết thực thi Marketing',
  MarketingExecutionMonth: 'Tiến độ thực thi Marketing theo tháng',
  MarketingEvent: 'Sự kiện và hội nghị khách hàng',
  MarketingEventContent: 'Nội dung kịch bản sự kiện Marketing',
  MarketingEventTask: 'Đầu việc tổ chức sự kiện Marketing',
  MarketingInsight: 'Phân tích thị trường và insight khách hàng',
  MarketingTask: 'Công việc chuyên môn Marketing',
  MarketingTaskComment: 'Trao đổi công việc Marketing',
  MarketingTheme: 'Chủ đề truyền thông Marketing',
  MediaFolder: 'Thư mục tư liệu truyền thông',
  MediaAsset: 'Tài nguyên hình ảnh và video Marketing',
  SocialConnection: 'Kết nối mạng xã hội (Fanpage/Zalo/TikTok)',
  Task: 'Công việc và nhiệm vụ',
  TaskComment: 'Bình luận công việc',
  ApprovalRequest: 'Tờ trình và phê duyệt tài liệu',
  ApprovalComment: 'Ý kiến phê duyệt',
  Meeting: 'Lịch họp và biên bản họp',
  Notification: 'Thông báo hệ thống',
  NotificationRecipient: 'Người nhận thông báo',
  Message: 'Tin nhắn nội bộ',
  MessageParticipant: 'Thành viên hội thoại nội bộ',
  Category: 'Danh mục dùng chung hệ thống',
  CategoryTypeDef: 'Định nghĩa nhóm danh mục',
  DepartmentCategory: 'Danh mục phòng ban và bộ phận',
  CompanyInfo: 'Thông tin doanh nghiệp',
  Client: 'Thông tin đơn vị thành viên',
  Module: 'Danh mục phân hệ phần mềm',
  EmailConfig: 'Cấu hình máy chủ gửi nhận Email',
  Branch: 'Chi nhánh và văn phòng',
  BranchSubnet: 'Dải mạng LAN chấm công chi nhánh',
  BranchWifi: 'Cấu hình mạng WiFi chấm công',
  BranchDevice: 'Thiết bị máy chấm công vân tay/AI',
  MasterYearlyPlan: 'Kế hoạch tổng thể Ban Giám đốc',
  accounting_chart_of_accounts: 'Hệ thống tài khoản kế toán (TT 99/2025)',
  accounting_journal_entries: 'Sổ nhật ký chung kế toán',
  accounting_journal_lines: 'Chi tiết định khoản nhật ký chung',
  accounting_opening_balances: 'Số dư đầu kỳ tài khoản kế toán',
  admin_hr_items: 'Dữ liệu hành chính và thử việc nhân sự',
  advance_payments: 'Phiếu chi tạm ứng nhân viên',
  advance_settlements: 'Phiếu quyết toán hoàn ứng',
  bank_loan_drawdowns: 'Khế ước giải ngân vay ngân hàng',
  bank_loan_repayments: 'Lịch sử trả nợ vay ngân hàng',
  bank_loans: 'Hợp đồng tín dụng ngân hàng',
  calendar_events: 'Lịch sự kiện và lịch công tác',
  cash_and_bank_assets: 'Quỹ tiền mặt và tiền gửi ngân hàng',
  contracts: 'Hợp đồng tài chính – kinh tế',
  customers: 'Danh mục đối tác công nợ',
  debt_payables: 'Sổ chi tiết công nợ phải trả (TK 331)',
  debt_receivables: 'Sổ chi tiết công nợ phải thu (TK 131)',
  financial_expenses: 'Khoản mục chi phí tài chính',
  financial_initial_declarations: 'Khai báo số dư tài chính ban đầu',
  financial_vouchers: 'Chứng từ thu chi tài chính',
  fixed_asset_depreciations: 'Bảng trích khấu hao TSCĐ',
  fixed_asset_maintenances: 'Lịch sử bảo trì tài sản cố định',
  fixed_assets: 'Danh mục tài sản cố định',
  goods: 'Danh mục hàng hóa kế toán',
  monthly_payrolls: 'Bảng tổng hợp quỹ lương tháng',
  payment_orders: 'Ủy nhiệm chi và đề nghị thanh toán',
  quotations: 'Hồ sơ báo giá tài chính',
  recruitment_candidates: 'Danh sách ứng viên tuyển dụng',
  recruitment_interviews: 'Lịch phỏng vấn ứng viên',
  recruitment_requests: 'Đề xuất tuyển dụng nhân sự',
  system_settings: 'Cấu hình tham số hệ thống',
  training_courses: 'Chương trình đào tạo nội bộ',
  warehouse_movements: 'Thẻ kho và phiếu nhập xuất',
};

const COLUMN_VI_LABELS: Record<string, string> = {
  id: 'Mã bản ghi (ID)',
  code: 'Mã chứng từ',
  type: 'Phân loại',
  debt_kind: 'Loại công nợ',
  status: 'Trạng thái',
  trangThai: 'Trạng thái',
  status_label: 'Nhãn trạng thái',
  customerId: 'Mã khách hàng',
  customer_id: 'Mã khách hàng',
  customerName: 'Tên khách hàng',
  customer_name: 'Tên khách hàng',
  supplierId: 'Mã nhà cung cấp',
  supplier_id: 'Mã nhà cung cấp',
  supplier_name: 'Tên nhà cung cấp',
  carrierId: 'Mã đơn vị vận chuyển',
  partnerName: 'Tên đối tác',
  partner_name: 'Tên đối tác',
  partner_id: 'Mã đối tác',
  partner_code: 'Mã công nợ đối tác',
  partner_type: 'Nhóm đối tác',
  employeeId: 'Mã nhân viên',
  employee_id: 'Mã nhân viên',
  employee_name: 'Tên nhân viên',
  employee_code: 'Mã nhân viên',
  fullName: 'Họ và tên',
  department: 'Phòng ban',
  departmentName: 'Phòng ban',
  amount: 'Số tiền',
  paidAmount: 'Đã thanh toán',
  paid_amount: 'Đã thanh toán',
  remainingAmount: 'Còn lại',
  remaining_amount: 'Còn lại',
  contract_value: 'Tổng giá trị',
  total_amount: 'Tổng tiền',
  tongTien: 'Tổng tiền',
  daThanhToan: 'Đã thanh toán',
  donGia: 'Đơn giá',
  thanhTien: 'Thành tiền',
  soLuong: 'Số lượng',
  approved_amount: 'Số tiền phê duyệt',
  interestRate: 'Lãi suất (%)',
  referenceId: 'Mã chứng từ tham chiếu',
  referenceCode: 'Mã chứng từ tham chiếu',
  order_code: 'Mã đơn hàng',
  order_id: 'ID đơn hàng',
  order_type: 'Loại đơn hàng',
  dueDate: 'Hạn thanh toán',
  due_date: 'Hạn thanh toán',
  ngayDat: 'Ngày đặt hàng',
  ngayGiao: 'Ngày giao hàng',
  requested_date: 'Ngày đề nghị',
  approved_date: 'Ngày phê duyệt',
  deadline_refund: 'Hạn hoàn ứng',
  createdAt: 'Thời gian tạo',
  created_at: 'Thời gian tạo',
  updatedAt: 'Cập nhật lần cuối',
  updated_at: 'Cập nhật lần cuối',
  description: 'Mô tả / Diễn giải',
  notes: 'Ghi chú',
  note: 'Ghi chú',
  ghiChu: 'Ghi chú',
  reason: 'Lý do / Nội dung',
  purpose: 'Mục đích',
  title: 'Tiêu đề',
  tenHang: 'Tên hàng hoá',
  donViTinh: 'Đơn vị tính',
  donVi: 'Đơn vị tính',
  phone: 'Số điện thoại',
  dienThoai: 'Số điện thoại',
  email: 'Email',
  address: 'Địa chỉ',
  approver: 'Người phê duyệt',
  entries_json: 'Chi tiết công nợ (JSON)',
  items_json: 'Chi tiết mặt hàng (JSON)',
  metadata: 'Dữ liệu mở rộng (JSON)',
  details: 'Chi tiết hồ sơ (JSON)',
};

const VALUE_VI_MAP: Record<string, string> = {
  RECEIVABLE: 'Công nợ phải thu',
  PAYABLE: 'Công nợ phải trả',
  'phai-thu': 'Công nợ phải thu',
  'phai-tra': 'Công nợ phải trả',
  receivable: 'Phải thu',
  payable: 'Phải trả',
  UNPAID: 'Chưa thanh toán',
  PARTIAL: 'Thanh toán một phần',
  PAID: 'Đã thanh toán',
  PENDING: 'Chờ duyệt',
  pending: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  approved: 'Đã duyệt',
  REJECTED: 'Từ chối',
  rejected: 'Từ chối',
  completed: 'Hoàn tất',
  done: 'Hoàn tất',
  cancelled: 'Đã huỷ',
  ontime: 'Trong hạn',
  overdue: 'Quá hạn',
  sale: 'Đơn bán hàng',
  purchase: 'Đơn mua hàng',
  cash: 'Tiền mặt',
  bank_transfer: 'Chuyển khoản',
};

function formatHumanDbField(col: string, raw: any): { text: string; isJson: boolean } {
  if (raw === null || raw === undefined || raw === '') {
    return { text: '—', isJson: false };
  }
  if (typeof raw === 'boolean') {
    return { text: raw ? 'Có' : 'Không', isJson: false };
  }
  if (typeof raw === 'object') {
    return { text: JSON.stringify(raw, null, 2), isJson: true };
  }
  const str = String(raw).trim();
  if (str.startsWith('{') || str.startsWith('[')) {
    try {
      return { text: JSON.stringify(JSON.parse(str), null, 2), isJson: true };
    } catch {}
  }

  const colLower = col.toLowerCase();
  // Enum trạng thái / phân loại
  if (['status', 'trangthai', 'type', 'debt_kind', 'order_type', 'review_status', 'payment_method'].includes(colLower)) {
    if (VALUE_VI_MAP[str]) return { text: `${VALUE_VI_MAP[str]} (${str})`, isJson: false };
  }

  // Ngày giờ / Epoch milliseconds
  const isDateCol =
    colLower.includes('date') ||
    colLower.includes('ngay') ||
    colLower.endsWith('_at') ||
    colLower.endsWith('at') ||
    colLower.includes('time');
  if (isDateCol) {
    if (/^\d{12,13}$/.test(str)) {
      const d = new Date(Number(str));
      if (!isNaN(d.getTime())) {
        return { text: d.toLocaleString('vi-VN'), isJson: false };
      }
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
      const d = new Date(str);
      if (!isNaN(d.getTime())) {
        return { text: d.toLocaleString('vi-VN'), isJson: false };
      }
    }
  }

  // Số tiền
  const isMoneyCol =
    colLower.includes('amount') ||
    colLower.includes('tien') ||
    colLower.includes('gia') ||
    colLower.includes('price') ||
    colLower.includes('salary') ||
    colLower.includes('luong') ||
    colLower.includes('value') ||
    colLower.includes('balance') ||
    colLower.includes('debit') ||
    colLower.includes('credit');
  if (isMoneyCol && !Number.isNaN(Number(str))) {
    return { text: `${Math.round(Number(str)).toLocaleString('vi-VN')} đ`, isJson: false };
  }

  return { text: str, isJson: false };
}

export const DataManagementPage: React.FC = () => {
  const { success, error } = useToast();

  const [backups, setBackups] = useState<BackupFileItem[]>([]);
  const [currentDb, setCurrentDb] = useState<CurrentDbInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);

  // Tab StepPage: 1 = Sao lưu & khôi phục, 2 = Dữ liệu trong DB
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [liveTables, setLiveTables] = useState<DbTableItem[]>([]);
  const [liveTablesLoading, setLiveTablesLoading] = useState<boolean>(false);
  const [liveTableSearch, setLiveTableSearch] = useState<string>('');
  const [liveTableFilter, setLiveTableFilter] = useState<string>('ALL');
  const [liveTablePage, setLiveTablePage] = useState<number>(1);
  const [liveTablePageSize, setLiveTablePageSize] = useState<number>(20);

  // Drill-down xem các dòng dữ liệu trong 1 bảng
  const [selectedLiveTable, setSelectedLiveTable] = useState<string | null>(null);
  const [liveRowsLoading, setLiveRowsLoading] = useState<boolean>(false);
  const [liveColumns, setLiveColumns] = useState<string[]>([]);
  const [liveRows, setLiveRows] = useState<Record<string, any>[]>([]);
  const [liveRowsTotal, setLiveRowsTotal] = useState<number>(0);
  const [liveRowPage, setLiveRowPage] = useState<number>(1);
  const [liveRowPageSize, setLiveRowPageSize] = useState<number>(20);
  const [liveRowSearch, setLiveRowSearch] = useState<string>('');
  const [selectedLiveRow, setSelectedLiveRow] = useState<Record<string, any> | null>(null);
  const [deleteDebtTarget, setDeleteDebtTarget] = useState<Record<string, any> | null>(null);
  const [debtConfirmCode, setDebtConfirmCode] = useState<string>('');
  const [deletingDebt, setDeletingDebt] = useState<boolean>(false);

  const fetchLiveDbTables = useCallback(async () => {
    setLiveTablesLoading(true);
    try {
      const res = await fetch('/api/board/data/tables?current=true');
      if (res.ok) {
        const data = await res.json();
        setLiveTables(Array.isArray(data.tables) ? data.tables : []);
      } else {
        error('Lỗi', 'Không thể đọc danh sách bảng trong DB');
      }
    } catch {
      error('Lỗi', 'Lỗi kết nối khi đọc danh sách bảng trong DB');
    } finally {
      setLiveTablesLoading(false);
    }
  }, [error]);

  const fetchLiveTableRows = useCallback(
    async (tableName: string, targetPage = 1, targetPageSize = 20, targetSearch = '') => {
      setLiveRowsLoading(true);
      try {
        const qs = new URLSearchParams({
          table: tableName,
          page: String(targetPage),
          pageSize: String(targetPageSize),
          search: targetSearch,
        });
        const res = await fetch(`/api/board/data/table-rows?${qs.toString()}`);
        if (res.ok) {
          const data = await res.json();
          setLiveColumns(Array.isArray(data.columns) ? data.columns : []);
          setLiveRows(Array.isArray(data.rows) ? data.rows : []);
          setLiveRowsTotal(Number(data.total) || 0);
        } else {
          error('Lỗi', 'Không thể tải dữ liệu bảng');
        }
      } catch {
        error('Lỗi', 'Lỗi kết nối khi tải dữ liệu bảng');
      } finally {
        setLiveRowsLoading(false);
      }
    },
    [error]
  );

  useEffect(() => {
    if (currentStep === 2 && liveTables.length === 0) {
      fetchLiveDbTables();
    }
  }, [currentStep, liveTables.length, fetchLiveDbTables]);

  useEffect(() => {
    if (currentStep === 2 && selectedLiveTable) {
      fetchLiveTableRows(selectedLiveTable, liveRowPage, liveRowPageSize, liveRowSearch);
    }
  }, [currentStep, selectedLiveTable, liveRowPage, liveRowPageSize, liveRowSearch, fetchLiveTableRows]);

  const filteredLiveTables = useMemo(() => {
    const q = liveTableSearch.trim().toLowerCase();
    return liveTables.filter((t) => {
      if (liveTableFilter === 'NON_EMPTY' && t.rowCount <= 0) return false;
      if (!q) return true;
      const viLabel = (TABLE_VI_LABELS[t.name] || '').toLowerCase();
      return t.name.toLowerCase().includes(q) || viLabel.includes(q);
    });
  }, [liveTables, liveTableSearch, liveTableFilter]);

  const pagedLiveTables = useMemo(() => {
    const start = (liveTablePage - 1) * liveTablePageSize;
    return filteredLiveTables.slice(start, start + liveTablePageSize);
  }, [filteredLiveTables, liveTablePage, liveTablePageSize]);

  const handleConfirmDeleteDebt = async () => {
    if (!deleteDebtTarget?.id) return;
    if (debtConfirmCode.trim() !== 'vt20031404') {
      error('Sai mã xác nhận', 'Mã xác nhận không chính xác. Vui lòng kiểm tra lại.');
      return;
    }
    setDeletingDebt(true);
    try {
      const res = await fetch(`/api/board/data/debt/${encodeURIComponent(deleteDebtTarget.id)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmCode: debtConfirmCode.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        success('Đã xoá bản ghi công nợ', 'Hệ thống đã tự động đồng bộ lại số liệu công nợ.');
        if (selectedLiveRow?.id === deleteDebtTarget.id) {
          setSelectedLiveRow(null);
        }
        setDeleteDebtTarget(null);
        setDebtConfirmCode('');
        await Promise.all([
          fetchLiveTableRows('Debt', liveRowPage, liveRowPageSize, liveRowSearch),
          fetchLiveDbTables(),
        ]);
      } else {
        error('Không thể xoá', data.error || 'Xoá bản ghi công nợ thất bại');
      }
    } catch {
      error('Lỗi', 'Lỗi kết nối khi xoá bản ghi công nợ');
    } finally {
      setDeletingDebt(false);
    }
  };

  const [selectedBackup, setSelectedBackup] = useState<BackupFileItem | null>(null);
  const [configOpen, setConfigOpen] = useState<boolean>(false);
  const [savingConfig, setSavingConfig] = useState<boolean>(false);
  const [configForm, setConfigForm] = useState<BackupConfigState>({
    autoBackupEnabled: true,
    scheduleFrequency: 'daily',
    backupTime: '02:00',
    autoCleanupEnabled: true,
    retentionDays: 30,
    maxBackups: 30,
    cleanupScope: 'auto_only',
  });

  // Offcanvas 400px chọn bảng dữ liệu cần thay thế
  const [restoreDrawerOpen, setRestoreDrawerOpen] = useState<boolean>(false);
  const [inspectingTables, setInspectingTables] = useState<boolean>(false);
  const [restoreTarget, setRestoreTarget] = useState<{
    filename: string;
    displayFilename?: string;
    isStaged?: boolean;
    size: string;
    tables: DbTableItem[];
  } | null>(null);
  const [selectedTables, setSelectedTables] = useState<Set<string>>(new Set());
  const [tableSearchQuery, setTableSearchQuery] = useState<string>('');
  const [onlyNonEmptyTables, setOnlyNonEmptyTables] = useState<boolean>(false);

  // Tiến độ tải lên file .db (Progress Bar thời gian thực)
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadSpeed, setUploadSpeed] = useState<string>('');
  const [uploadLoadedBytes, setUploadLoadedBytes] = useState<number>(0);
  const [uploadTotalBytes, setUploadTotalBytes] = useState<number>(0);
  const [uploadPhase, setUploadPhase] = useState<'uploading' | 'inspecting' | 'idle'>('idle');
  const uploadXhrRef = useRef<XMLHttpRequest | null>(null);
  const uploadStartTimeRef = useRef<number>(0);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const [confirmOpen, setConfirmOpen] = useState<boolean>(false);
  const [confirmConfig, setConfirmConfig] = useState<{
    title: string;
    message: React.ReactNode;
    variant: ConfirmDialogVariant;
    confirmText?: string;
    onConfirm: () => void | Promise<void>;
  }>({
    title: '',
    message: '',
    variant: 'info',
    confirmText: 'Xác nhận',
    onConfirm: () => { },
  });

  const fetchBackups = useCallback(
    async (silent = false) => {
      try {
        if (!silent) {
          setLoading(true);
        }
        const res = await fetch('/api/board/data');
        if (res.ok) {
          const data = await res.json();
          setBackups(Array.isArray(data.backups) ? data.backups : []);
          if (data.currentDb) {
            setCurrentDb(data.currentDb);
          }
          if (!silent && data.config) {
            setConfigForm({
              autoBackupEnabled: Boolean(data.config.autoBackupEnabled ?? true),
              scheduleFrequency: String(data.config.scheduleFrequency || 'daily'),
              backupTime: String(data.config.backupTime || '02:00'),
              autoCleanupEnabled: Boolean(data.config.autoCleanupEnabled ?? true),
              retentionDays: Number(data.config.retentionDays) || 30,
              maxBackups: Number(data.config.maxBackups) || 30,
              cleanupScope: String(data.config.cleanupScope || 'auto_only'),
            });
          }
        } else if (!silent) {
          error('Lỗi', 'Không thể lấy danh sách bản sao lưu dữ liệu');
        }
      } catch {
        if (!silent) {
          error('Lỗi', 'Không thể kết nối máy chủ quản trị dữ liệu');
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [error]
  );

  useEffect(() => {
    fetchBackups(false);
    const timer = setInterval(() => {
      if (document.hidden) return;
      fetchBackups(true);
    }, 15000);
    return () => clearInterval(timer);
  }, [fetchBackups]);

  const handleSaveConfig = async () => {
    try {
      setSavingConfig(true);
      const res = await fetch('/api/board/data/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(configForm),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        success('Đã lưu thiết lập', data.message || 'Đã cập nhật cấu hình tự động sao lưu và lưu trữ');
        setConfigOpen(false);
        await fetchBackups();
      } else {
        error('Lỗi', data.error || 'Không thể lưu cấu hình sao lưu');
      }
    } catch {
      error('Lỗi', 'Không thể kết nối máy chủ khi lưu thiết lập');
    } finally {
      setSavingConfig(false);
    }
  };

  const getBackupTypeMeta = (name: string) => {
    if (name.startsWith('before_restore_')) {
      return {
        code: 'SAFETY',
        label: 'Sao lưu dự phòng',
        desc: 'Tự động sao lưu dự phòng trước khi khôi phục dữ liệu',
        variant: 'warning' as const,
        icon: 'bi-shield-fill-check',
      };
    }
    if (name.startsWith('auto_')) {
      return {
        code: 'AUTO',
        label: 'Sao lưu tự động',
        desc: 'Tự động sao lưu định kỳ theo lịch hệ thống',
        variant: 'info' as const,
        icon: 'bi-robot',
      };
    }
    return {
      code: 'MANUAL',
      label: 'Sao lưu thủ công',
      desc: 'Bản sao lưu chủ động do Quản trị viên tạo',
      variant: 'success' as const,
      icon: 'bi-person-check-fill',
    };
  };

  const filteredBackups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return backups.filter((item) => {
      const meta = getBackupTypeMeta(item.name);
      if (typeFilter !== 'ALL' && meta.code !== typeFilter) return false;
      if (q && !item.name.toLowerCase().includes(q) && !meta.label.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [backups, searchQuery, typeFilter]);

  const paginatedBackups = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredBackups.slice(start, start + pageSize);
  }, [filteredBackups, page, pageSize]);

  // Danh sách bảng lọc trong Offcanvas 400px
  const filteredDbTables = useMemo(() => {
    if (!restoreTarget) return [];
    const q = tableSearchQuery.trim().toLowerCase();
    return restoreTarget.tables.filter((tbl) => {
      if (onlyNonEmptyTables && tbl.rowCount <= 0) return false;
      if (q) {
        const viLabel = (TABLE_VI_LABELS[tbl.name] || '').toLowerCase();
        if (!tbl.name.toLowerCase().includes(q) && !viLabel.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [restoreTarget, tableSearchQuery, onlyNonEmptyTables]);

  const handleCreateBackupClick = () => {
    setConfirmConfig({
      title: 'Tạo bản sao lưu dữ liệu mới',
      message: 'Hệ thống sẽ sao chép toàn bộ cơ sở dữ liệu hiện tại thành một file sao lưu (.db) an toàn.',
      variant: 'info',
      confirmText: 'Tạo sao lưu ngay',
      onConfirm: executeCreateBackup,
    });
    setConfirmOpen(true);
  };

  const executeCreateBackup = async () => {
    setConfirmOpen(false);
    try {
      setBusy(true);
      const res = await fetch('/api/board/data', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        success('Thành công', data.message || 'Đã tạo bản sao lưu dữ liệu mới');
        await fetchBackups();
      } else {
        error('Lỗi', data.error || 'Không thể tạo bản sao lưu');
      }
    } catch {
      error('Lỗi', 'Đã xảy ra lỗi khi tạo bản sao lưu');
    } finally {
      setBusy(false);
    }
  };

  // Mở Offcanvas 400px chọn bảng từ một file sao lưu có sẵn
  const handleRestoreClick = async (filename: string) => {
    try {
      setSelectedBackup(null);
      setRestoreDrawerOpen(true);
      setInspectingTables(true);
      setTableSearchQuery('');
      setOnlyNonEmptyTables(false);

      const res = await fetch(`/api/board/data/tables?filename=${encodeURIComponent(filename)}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.tables)) {
        const tbls: DbTableItem[] = data.tables;
        setRestoreTarget({
          filename: data.filename || filename,
          size: data.size || '',
          tables: tbls,
        });
        setSelectedTables(new Set(tbls.map((t) => t.name)));
      } else {
        setRestoreDrawerOpen(false);
        error('Lỗi đọc file', data.error || 'Không thể đọc danh sách bảng từ file sao lưu');
      }
    } catch {
      setRestoreDrawerOpen(false);
      error('Lỗi', 'Không thể kết nối máy chủ để đọc danh sách bảng');
    } finally {
      setInspectingTables(false);
    }
  };

  const handleUploadClick = () => {
    fileInputRef.current?.click();
  };

  // Khi người dùng chọn file .db từ máy: Tải file lên với thanh tiến độ thời gian thực & mở ngay Offcanvas 400px
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.db') && !lower.endsWith('.sqlite') && !lower.endsWith('.sqlite3')) {
      error('Định dạng không hợp lệ', 'Chỉ hỗ trợ file cơ sở dữ liệu có đuôi .db');
      return;
    }

    // Hủy kết nối upload cũ nếu có
    if (uploadXhrRef.current) {
      uploadXhrRef.current.abort();
      uploadXhrRef.current = null;
    }

    setRestoreDrawerOpen(true);
    setInspectingTables(true);
    setUploadPhase('uploading');
    setUploadProgress(0);
    setUploadSpeed('Đang bắt đầu...');
    setUploadLoadedBytes(0);
    setUploadTotalBytes(file.size);
    setTableSearchQuery('');
    setOnlyNonEmptyTables(false);
    setRestoreTarget(null);

    uploadStartTimeRef.current = Date.now();

    const xhr = new XMLHttpRequest();
    uploadXhrRef.current = xhr;

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        const percent = Math.min(100, Math.round((evt.loaded / evt.total) * 100));
        setUploadProgress(percent);
        setUploadLoadedBytes(evt.loaded);
        setUploadTotalBytes(evt.total);

        const elapsedSec = (Date.now() - uploadStartTimeRef.current) / 1000;
        if (elapsedSec > 0.4) {
          const speedBytesPerSec = evt.loaded / elapsedSec;
          const speedMB = (speedBytesPerSec / (1024 * 1024)).toFixed(2);
          const remainingSec = Math.max(0, Math.round((evt.total - evt.loaded) / speedBytesPerSec));
          setUploadSpeed(`${speedMB} MB/s (Còn ~${remainingSec}s)`);
        }

        if (percent >= 100) {
          setUploadPhase('inspecting');
        }
      }
    };

    xhr.onload = async () => {
      uploadXhrRef.current = null;
      if (xhr.status === 200) {
        try {
          const data = JSON.parse(xhr.responseText);
          if (Array.isArray(data.tables)) {
            const tbls: DbTableItem[] = data.tables;
            setRestoreTarget({
              filename: data.filename || file.name,
              displayFilename: data.displayFilename || file.name,
              isStaged: true,
              size: data.size || `${(file.size / (1024 * 1024)).toFixed(2)} MB`,
              tables: tbls,
            });
            setSelectedTables(new Set(tbls.map((t) => t.name)));
            setUploadPhase('idle');
            setInspectingTables(false);
            // Tự động làm mới danh sách sao lưu
            fetchBackups(true);
            return;
          }
        } catch { }
        setRestoreDrawerOpen(false);
        setInspectingTables(false);
        setUploadPhase('idle');
        error('Lỗi định dạng', 'Không thể đọc danh sách bảng từ phản hồi máy chủ');
      } else if (xhr.status === 413) {
        setRestoreDrawerOpen(false);
        setInspectingTables(false);
        setUploadPhase('idle');
        error('File quá lớn', 'Dung lượng file (.db) vượt quá giới hạn cấu hình của máy chủ');
      } else {
        setRestoreDrawerOpen(false);
        setInspectingTables(false);
        setUploadPhase('idle');
        let errMsg = `Không thể tải file lên máy chủ (Mã phản hồi: ${xhr.status})`;
        try {
          const errData = JSON.parse(xhr.responseText);
          if (errData.error) errMsg = errData.error;
        } catch { }
        error('Lỗi tải file', errMsg);
      }
    };

    xhr.onerror = () => {
      uploadXhrRef.current = null;
      setRestoreDrawerOpen(false);
      setInspectingTables(false);
      setUploadPhase('idle');
      error('Lỗi kết nối', 'Không thể kết nối máy chủ để tải file .db');
    };

    xhr.onabort = () => {
      uploadXhrRef.current = null;
      setInspectingTables(false);
      setUploadPhase('idle');
    };

    const targetUrl = `/api/board/data/inspect-upload?filename=${encodeURIComponent(file.name)}`;
    xhr.open('POST', targetUrl, true);
    const authToken = sessionStorage.getItem('seajong_token') || localStorage.getItem('seajong_token');
    if (authToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);
    }
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.send(file);
  };

  const handleCancelRestoreDrawer = () => {
    if (busy) return;
    if (uploadXhrRef.current) {
      uploadXhrRef.current.abort();
      uploadXhrRef.current = null;
    }
    if (restoreTarget?.isStaged && restoreTarget.filename) {
      fetch(`/api/board/data/staging?filename=${encodeURIComponent(restoreTarget.filename)}`, {
        method: 'DELETE',
      }).catch(() => { });
    }
    setRestoreDrawerOpen(false);
    setRestoreTarget(null);
    setInspectingTables(false);
    setUploadPhase('idle');
    setUploadProgress(0);
  };

  const executeRestoreSelectedTables = async () => {
    if (!restoreTarget) return;
    if (selectedTables.size === 0) {
      error('Chưa chọn bảng', 'Vui lòng chọn ít nhất 1 bảng dữ liệu để thay thế');
      return;
    }

    try {
      setBusy(true);
      const res = await fetch('/api/board/data', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: restoreTarget.filename,
          isStaged: Boolean(restoreTarget.isStaged),
          tables: Array.from(selectedTables),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        [
          'seajong_cached_cash_balance',
          'decodoor_cached_cash_balance',
          'seajong_cached_receivables_total',
          'decodoor_cached_receivables_total',
          'seajong_cached_expenses_total',
          'decodoor_cached_expenses_total',
          'seajong_cached_revenue_total',
          'decodoor_cached_revenue_total',
          'seajong_finance_assets',
          'decodoor_finance_assets',
        ].forEach((k) => {
          try {
            localStorage.removeItem(k);
          } catch { }
        });
        setRestoreDrawerOpen(false);
        setRestoreTarget(null);
        success(
          'Thay thế dữ liệu thành công',
          data.message || `Đã thay thế ${selectedTables.size} bảng dữ liệu. Đang tải lại...`
        );
        setTimeout(() => {
          window.location.reload();
        }, 1200);
      } else {
        error('Lỗi phục hồi', data.error || 'Không thể thay thế dữ liệu các bảng đã chọn');
        setBusy(false);
      }
    } catch {
      error('Lỗi', 'Đã xảy ra lỗi kết nối khi thay thế dữ liệu');
      setBusy(false);
    }
  };

  const toggleTableSelection = (tableName: string) => {
    setSelectedTables((prev) => {
      const next = new Set(prev);
      if (next.has(tableName)) {
        next.delete(tableName);
      } else {
        next.add(tableName);
      }
      return next;
    });
  };

  const handleToggleSelectAllFiltered = () => {
    if (!restoreTarget) return;
    const targetList = filteredDbTables.map((t) => t.name);
    const allFilteredSelected =
      targetList.length > 0 && targetList.every((name) => selectedTables.has(name));

    setSelectedTables((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        targetList.forEach((name) => next.delete(name));
      } else {
        targetList.forEach((name) => next.add(name));
      }
      return next;
    });
  };

  const handleDeleteClick = (filename: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setConfirmConfig({
      title: 'Xác nhận xóa bản sao lưu',
      message: `Bạn có chắc chắn muốn xóa file sao lưu "${filename}" khỏi máy chủ?`,
      variant: 'danger',
      confirmText: 'Xóa bản sao lưu',
      onConfirm: () => executeDelete(filename),
    });
    setConfirmOpen(true);
  };

  const executeDelete = async (filename: string) => {
    setConfirmOpen(false);
    try {
      const res = await fetch(`/api/board/data?filename=${encodeURIComponent(filename)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        success('Đã xóa', `Đã xóa bản sao lưu ${filename}`);
        setBackups((prev) => prev.filter((b) => b.name !== filename));
        if (selectedBackup?.name === filename) {
          setSelectedBackup(null);
        }
      } else {
        error('Lỗi', 'Không thể xóa bản sao lưu');
      }
    } catch {
      error('Lỗi', 'Đã xảy ra lỗi khi xóa bản sao lưu');
    }
  };

  const handleDownloadFile = (filename: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const link = document.createElement('a');
    link.href = `/api/board/data?download=${encodeURIComponent(filename)}`;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const allFilteredSelected =
    filteredDbTables.length > 0 && filteredDbTables.every((t) => selectedTables.has(t.name));

  return (
    <StepPage
      title="Quản trị dữ liệu"
      description="Quản lý bản sao lưu an toàn, khôi phục và tra cứu dữ liệu thực tế trong DB hệ thống Seajong"
      icon="bi-database-lock"
      color="indigo"
      badge="DỮ LIỆU HỆ THỐNG"
      hideTicker={true}
      currentStep={currentStep}
      onStepChange={(step) => setCurrentStep(step)}
      steps={[
        {
          num: 1,
          id: '1',
          title: 'Sao lưu và khôi phục',
          desc: 'Quản lý file .db và phục hồi dữ liệu',
          icon: <i className="bi bi-cloud-arrow-up" />,
        },
        {
          num: 2,
          id: '2',
          title: 'Dữ liệu trong DB',
          desc: `${liveTables.length > 0 ? `${liveTables.length} bảng` : 'Xem bảng và bản ghi hiện tại'}`,
          icon: <i className="bi bi-table" />,
        },
      ]}
    >
      {/* Hidden File Input for .db Upload */}
      <input
        type="file"
        accept=".db,.sqlite,.sqlite3"
        ref={fileInputRef}
        onChange={handleFileChange}
        className="hidden"
      />

      {currentStep === 1 && (
        <>
          {/* TableToolbar chuẩn dự án */}
      <TableToolbar
        searchValue={searchQuery}
        onSearchChange={(val) => {
          setSearchQuery(val);
          setPage(1);
        }}
        searchPlaceholder="Tìm theo tên file sao lưu (.db)..."
        filters={[
          {
            id: 'backup-type-filter',
            value: typeFilter,
            onChange: (val) => {
              setTypeFilter(val);
              setPage(1);
            },
            minWidth: '175px',
            options: [
              { value: 'ALL', label: 'Tất cả phân loại' },
              { value: 'MANUAL', label: 'Sao lưu thủ công' },
              { value: 'SAFETY', label: 'Sao lưu dự phòng' },
              { value: 'AUTO', label: 'Sao lưu tự động' },
            ],
          },
        ]}
        rightActions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              leftIcon={<i className="bi bi-cloud-arrow-up" />}
              onClick={handleCreateBackupClick}
              isLoading={busy}
              disabled={busy}
            >
              Tạo bản sao
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<i className="bi bi-cloud-upload" />}
              onClick={handleUploadClick}
              disabled={busy || inspectingTables}
            >
              Khôi phục dữ liệu
            </Button>
            <button
              type="button"
              onClick={() => setConfigOpen(true)}
              title="Thiết lập tự động sao lưu và lưu trữ"
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '8px',
                border: '1px solid var(--border-default, #e2e8f0)',
                backgroundColor: configOpen ? 'var(--bg-surface-2, #f1f5f9)' : 'var(--bg-surface-1, #ffffff)',
                color: 'var(--text-secondary, #475569)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                flexShrink: 0,
              }}
              className="hover:bg-slate-100 hover:text-indigo-600"
            >
              <i className="bi bi-gear text-[15px]" />
            </button>
          </div>
        }
        showMenu={false}
      />

      {/* Bảng danh sách bản sao lưu chuẩn FullWidthTable */}
      <style>{`
        .data-mgmt-backup-table {
          width: 100% !important;
          max-width: 100% !important;
          min-width: 0 !important;
          table-layout: fixed !important;
        }
        .data-mgmt-col-actions {
          width: 116px !important;
        }
        @media (min-width: 640px) {
          .data-mgmt-col-actions {
            width: 244px !important;
          }
        }
      `}</style>
      <FullWidthTable loading={loading}>
        <table
          className="custom-table data-mgmt-backup-table"
          style={{
            width: '100%',
            maxWidth: '100%',
            tableLayout: 'fixed',
            borderCollapse: 'collapse',
            textAlign: 'left',
            fontSize: '0.8125rem',
          }}
        >
          <thead
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 10,
              backgroundColor: 'var(--bg-surface-2, #f8fafc)',
            }}
          >
            <tr
              style={{
                backgroundColor: 'var(--bg-surface-2, #f8fafc)',
                borderBottom: '1px solid var(--border-default, #e2e8f0)',
                color: 'var(--text-secondary, #64748b)',
                fontSize: '0.75rem',
                fontWeight: 700,
              }}
            >
              <th className="hidden sm:table-cell" style={{ padding: '10px 8px', width: '48px', textAlign: 'center' }}>STT</th>
              <th style={{ padding: '10px 12px' }}>TÊN FILE SAO LƯU (.DB)</th>
              <th className="hidden sm:table-cell" style={{ padding: '10px 10px', width: '160px' }}>PHÂN LOẠI</th>
              <th className="hidden sm:table-cell" style={{ padding: '10px 10px', width: '110px', textAlign: 'right' }}>DUNG LƯỢNG</th>
              <th className="hidden sm:table-cell" style={{ padding: '10px 10px', width: '155px', textAlign: 'center' }}>THỜI GIAN TẠO</th>
              <th className="data-mgmt-col-actions" style={{ padding: '10px 14px', textAlign: 'right' }}>THAO TÁC</th>
            </tr>
          </thead>
          <tbody>
            {paginatedBackups.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  style={{ textAlign: 'center', padding: '40px 20px', color: '#64748b' }}
                >
                  Chưa có bản sao lưu nào. Hãy bấm &ldquo;Tạo bản sao&rdquo; hoặc &ldquo;Khôi phục dữ liệu&rdquo;.
                </td>
              </tr>
            ) : (
              paginatedBackups.map((item, idx) => {
                const stt = (page - 1) * pageSize + idx + 1;
                const meta = getBackupTypeMeta(item.name);
                const isSelected = selectedBackup?.name === item.name;

                return (
                  <SwipeableTableRow
                    key={item.name}
                    rowId={item.name}
                    editLabel="Phục hồi"
                    onEdit={() => handleRestoreClick(item.name)}
                    onDelete={() => executeDelete(item.name)}
                    deleteConfirmTitle="Xác nhận xóa bản sao lưu"
                    deleteConfirmMessage={`Bạn có chắc chắn muốn xóa file sao lưu "${item.name}" khỏi máy chủ?`}
                    onClick={() => setSelectedBackup(item)}
                    className={`border-b border-slate-100 transition-colors cursor-pointer ${isSelected ? 'bg-indigo-50/70' : 'hover:bg-slate-50/90'
                      }`}
                    title="Nhấn vào dòng để xem chi tiết hoặc phục hồi bản sao lưu"
                  >
                    <td
                      className="hidden sm:table-cell text-center text-xs font-mono text-slate-400"
                      style={{ padding: '10px 8px' }}
                    >
                      {stt}
                    </td>
                    <td
                      className="max-w-0 overflow-hidden"
                      style={{ padding: '10px 12px' }}
                    >
                      <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
                        <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center shrink-0">
                          <i className="bi bi-database-fill-check text-xs sm:text-sm" />
                        </div>
                        <div className="min-w-0 flex-1 overflow-hidden">
                          <div
                            className="text-xs font-bold text-slate-800 font-mono truncate"
                            title={item.name}
                          >
                            {item.name}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">{meta.desc}</div>
                          <div className="flex sm:hidden items-center gap-1.5 mt-0.5 text-[10px] text-slate-500 font-mono">
                            <span className="font-semibold text-slate-700 bg-slate-100 px-1.5 py-0.2 rounded whitespace-nowrap">{item.size}</span>
                            <span>•</span>
                            <span className="truncate">{new Date(item.createdAt).toLocaleDateString('vi-VN')}</span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td
                      className="hidden sm:table-cell whitespace-nowrap"
                      style={{ padding: '10px 10px' }}
                    >
                      <Badge variant={meta.variant}>
                        <i className={`bi ${meta.icon} mr-1`} />
                        {meta.label}
                      </Badge>
                    </td>
                    <td
                      className="hidden sm:table-cell text-right whitespace-nowrap"
                      style={{ padding: '10px 10px' }}
                    >
                      <span className="inline-block text-xs font-mono font-semibold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 whitespace-nowrap">
                        {item.size}
                      </span>
                    </td>
                    <td
                      className="hidden sm:table-cell text-center text-xs font-mono text-slate-600 whitespace-nowrap"
                      style={{ padding: '10px 10px' }}
                    >
                      {new Date(item.createdAt).toLocaleString('vi-VN')}
                    </td>
                    <td
                      className="text-right whitespace-nowrap"
                      style={{ padding: '10px 14px' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-end gap-1.5 w-full">
                        <Button
                          variant="outline"
                          size="sm"
                          style={{ padding: '0 10px', height: '30px', gap: '4px', fontSize: '0.78rem' }}
                          leftIcon={<i className="bi bi-download" />}
                          onClick={(e) => handleDownloadFile(item.name, e)}
                          title="Tải file .db về máy"
                        >
                          <span className="hidden sm:inline">Tải về</span>
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          style={{ padding: '0 10px', height: '30px', gap: '4px', fontSize: '0.78rem' }}
                          leftIcon={<i className="bi bi-arrow-counterclockwise" />}
                          onClick={() => handleRestoreClick(item.name)}
                          disabled={busy || inspectingTables}
                          title="Chọn bảng dữ liệu để thay thế từ bản sao lưu này"
                        >
                          <span className="hidden sm:inline">Phục hồi</span>
                        </Button>
                        <button
                          type="button"
                          onClick={(e) => handleDeleteClick(item.name, e)}
                          disabled={busy}
                          style={{ width: '30px', height: '30px' }}
                          className="rounded-lg border border-rose-200 bg-rose-50/70 text-rose-600 hover:bg-rose-100 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                          title="Xóa bản sao lưu"
                        >
                          <i className="bi bi-trash text-xs" />
                        </button>
                      </div>
                    </td>
                  </SwipeableTableRow>
                );
              })
            )}
          </tbody>
        </table>
      </FullWidthTable>

      {/* Phân trang chuẩn dự án */}
      <Pagination
        currentPage={page}
        totalItems={filteredBackups.length}
        pageSize={pageSize}
        itemName="bản sao lưu"
        onPageChange={setPage}
        onPageSizeChange={(s) => {
          setPageSize(s);
          setPage(1);
        }}
      />
        </>
      )}

      {currentStep === 2 && !selectedLiveTable && (
        <>
          <TableToolbar
            searchValue={liveTableSearch}
            onSearchChange={(val) => {
              setLiveTableSearch(val);
              setLiveTablePage(1);
            }}
            searchPlaceholder="Tìm theo tên bảng hoặc mô tả..."
            filters={[
              {
                id: 'live-table-filter',
                value: liveTableFilter,
                onChange: (val) => {
                  setLiveTableFilter(val);
                  setLiveTablePage(1);
                },
                minWidth: '185px',
                options: [
                  { value: 'ALL', label: 'Tất cả bảng dữ liệu' },
                  { value: 'NON_EMPTY', label: 'Chỉ bảng có dữ liệu (> 0)' },
                ],
              },
            ]}
            rightActions={
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<i className="bi bi-arrow-clockwise" />}
                  onClick={fetchLiveDbTables}
                  isLoading={liveTablesLoading}
                  disabled={liveTablesLoading}
                >
                  Làm mới
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<i className="bi bi-download" />}
                  onClick={() => handleDownloadFile('__current__')}
                >
                  Tải DB hiện tại
                </Button>
              </div>
            }
          />

          <FullWidthTable loading={liveTablesLoading && liveTables.length === 0}>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr
                  style={{
                    backgroundColor: '#f8fafc',
                    borderBottom: '1px solid #e2e8f0',
                  }}
                >
                  <th style={{ width: '56px', padding: '10px 14px', fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                    STT
                  </th>
                  <th style={{ padding: '10px 14px', fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                    Tên bảng trong DB
                  </th>
                  <th style={{ padding: '10px 14px', fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                    Mô tả nghiệp vụ
                  </th>
                  <th className="text-right" style={{ width: '140px', padding: '10px 14px', fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                    Số bản ghi
                  </th>
                  <th className="text-right" style={{ width: '140px', padding: '10px 14px', fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedLiveTables.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="text-center py-10 text-slate-400 text-xs">
                      Không tìm thấy bảng dữ liệu nào khớp với bộ lọc.
                    </td>
                  </tr>
                ) : (
                  pagedLiveTables.map((tbl, idx) => (
                  <tr
                    key={tbl.name}
                    onClick={() => {
                      setSelectedLiveTable(tbl.name);
                      setLiveRowPage(1);
                      setLiveRowSearch('');
                    }}
                    className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                  >
                    <td style={{ padding: '10px 14px', fontSize: '0.78rem', color: '#64748b' }}>
                      {(liveTablePage - 1) * liveTablePageSize + idx + 1}
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: '0.82rem', fontWeight: 700, color: '#0f172a', fontFamily: 'monospace' }}>
                      {tbl.name}
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: '0.8rem', color: '#475569' }}>
                      {TABLE_VI_LABELS[tbl.name] || 'Bảng dữ liệu hệ thống'}
                    </td>
                    <td className="text-right" style={{ padding: '10px 14px' }}>
                      <Badge variant={tbl.rowCount > 0 ? 'info' : 'neutral'}>
                        {tbl.rowCount.toLocaleString('vi-VN')} dòng
                      </Badge>
                    </td>
                    <td className="text-right" style={{ padding: '10px 14px' }} onClick={(e) => e.stopPropagation()}>
                      <Button
                        variant="outline"
                        size="sm"
                        style={{ padding: '0 10px', height: '30px', gap: '4px', fontSize: '0.78rem' }}
                        leftIcon={<i className="bi bi-eye" />}
                        onClick={() => {
                          setSelectedLiveTable(tbl.name);
                          setLiveRowPage(1);
                          setLiveRowSearch('');
                        }}
                      >
                        Xem dữ liệu
                      </Button>
                    </td>
                  </tr>
                  ))
                )}
              </tbody>
            </table>
          </FullWidthTable>

          <Pagination
            currentPage={liveTablePage}
            totalItems={filteredLiveTables.length}
            pageSize={liveTablePageSize}
            itemName="bảng dữ liệu"
            onPageChange={setLiveTablePage}
            onPageSizeChange={(s) => {
              setLiveTablePageSize(s);
              setLiveTablePage(1);
            }}
          />
        </>
      )}

      {currentStep === 2 && selectedLiveTable && (
        <>
          <TableToolbar
            searchValue={liveRowSearch}
            onSearchChange={(val) => {
              setLiveRowSearch(val);
              setLiveRowPage(1);
            }}
            searchPlaceholder={`Tìm kiếm trong bảng ${selectedLiveTable}...`}
            rightActions={
              <div className="flex items-center gap-2">
                <Badge variant="info">
                  {selectedLiveTable}
                </Badge>
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<i className="bi bi-arrow-left" />}
                  onClick={() => {
                    setSelectedLiveTable(null);
                    setLiveRows([]);
                    setLiveColumns([]);
                  }}
                >
                  Danh sách bảng
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<i className="bi bi-arrow-clockwise" />}
                  onClick={() => fetchLiveTableRows(selectedLiveTable, liveRowPage, liveRowPageSize, liveRowSearch)}
                  isLoading={liveRowsLoading}
                  disabled={liveRowsLoading}
                >
                  Làm mới
                </Button>
              </div>
            }
          />

          <FullWidthTable loading={liveRowsLoading && liveRows.length === 0}>
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr
                    style={{
                      backgroundColor: '#f8fafc',
                      borderBottom: '1px solid #e2e8f0',
                    }}
                  >
                    <th style={{ width: '50px', padding: '10px 12px', fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                      #
                    </th>
                    {liveColumns.map((col) => (
                      <th
                        key={col}
                        className="whitespace-nowrap"
                        style={{ padding: '10px 12px', fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}
                      >
                        {col}
                      </th>
                    ))}
                    {selectedLiveTable === 'Debt' && (
                      <th
                        className="text-right whitespace-nowrap"
                        style={{ width: '76px', padding: '10px 12px', fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}
                      >
                        Thao tác
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {liveRows.length === 0 ? (
                    <tr>
                      <td colSpan={Math.max(2, liveColumns.length + (selectedLiveTable === 'Debt' ? 2 : 1))} className="text-center py-10 text-slate-400 text-xs">
                        Bảng chưa có dữ liệu hoặc không có bản ghi khớp với từ khóa tìm kiếm.
                      </td>
                    </tr>
                  ) : (
                    liveRows.map((row, rIdx) => (
                    <tr
                      key={row.id || rIdx}
                      onClick={() => setSelectedLiveRow(row)}
                      className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                    >
                      <td style={{ padding: '8px 12px', fontSize: '0.76rem', color: '#64748b' }}>
                        {(liveRowPage - 1) * liveRowPageSize + rIdx + 1}
                      </td>
                      {liveColumns.map((col) => {
                        const raw = row[col];
                        const display =
                          raw === null || raw === undefined
                            ? '—'
                            : typeof raw === 'object'
                              ? JSON.stringify(raw)
                              : String(raw);
                        return (
                          <td
                            key={col}
                            title={display}
                            className="max-w-[240px] truncate whitespace-nowrap"
                            style={{ padding: '8px 12px', fontSize: '0.78rem', color: '#0f172a' }}
                          >
                            {display}
                          </td>
                        );
                      })}
                      {selectedLiveTable === 'Debt' && (
                        <td
                          className="text-right whitespace-nowrap"
                          style={{ padding: '8px 12px' }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteDebtTarget(row);
                              setDebtConfirmCode('');
                            }}
                            style={{ width: '28px', height: '28px' }}
                            className="rounded-lg border border-rose-200 bg-rose-50/70 text-rose-600 hover:bg-rose-100 inline-flex items-center justify-center transition-colors cursor-pointer"
                            title="Xoá bản ghi Debt"
                          >
                            <i className="bi bi-trash text-xs" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                  )}
                </tbody>
              </table>
            </div>
          </FullWidthTable>

          <Pagination
            currentPage={liveRowPage}
            totalItems={liveRowsTotal}
            pageSize={liveRowPageSize}
            itemName="bản ghi"
            onPageChange={setLiveRowPage}
            onPageSizeChange={(s) => {
              setLiveRowPageSize(s);
              setLiveRowPage(1);
            }}
          />
        </>
      )}

      {/* Offcanvas 400px hiển thị danh sách các bảng trong DB để chọn thay thế */}
      <Offcanvas
        isOpen={restoreDrawerOpen}
        onClose={handleCancelRestoreDrawer}
        title="Chọn bảng dữ liệu thay thế"
        width="400px"
        confirmText={
          restoreTarget
            ? `Thay thế (${selectedTables.size}/${restoreTarget.tables.length})`
            : 'Thay thế dữ liệu'
        }
        cancelText="Hủy bỏ"
        onConfirm={executeRestoreSelectedTables}
        onCancel={handleCancelRestoreDrawer}
        isSubmitting={busy}
        confirmDisabled={busy || inspectingTables || selectedTables.size === 0}
      >
        {inspectingTables ? (
          <div className="py-8 px-2 flex flex-col items-center justify-center text-center">
            {uploadPhase === 'uploading' ? (
              <div className="w-full space-y-3.5">
                <div className="w-12 h-12 mx-auto rounded-full bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 text-xl shadow-xs">
                  <i className="bi bi-cloud-arrow-up-fill animate-pulse" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-800">
                    Đang tải file sao lưu lên máy chủ
                  </div>
                  <div className="text-xs text-slate-500 mt-1 font-mono">
                    {(uploadLoadedBytes / (1024 * 1024)).toFixed(1)} MB / {(uploadTotalBytes / (1024 * 1024)).toFixed(1)} MB
                  </div>
                </div>

                {/* Thanh tiến độ trực quan */}
                <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden border border-slate-200">
                  <div
                    className="bg-cyan-600 h-3 rounded-full transition-all duration-150 ease-out"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono px-0.5">
                  <span className="font-bold text-indigo-600">{uploadProgress}% hoàn tất</span>
                  <span>{uploadSpeed}</span>
                </div>

                <div className="pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    leftIcon={<i className="bi bi-x-circle" />}
                    onClick={handleCancelRestoreDrawer}
                  >
                    Hủy tải lên
                  </Button>
                </div>
              </div>
            ) : (
              <div className="w-full space-y-3">
                <div className="w-10 h-10 mx-auto rounded-full border-2 border-indigo-600 border-t-transparent animate-spin" />
                <div>
                  <div className="text-xs font-bold text-slate-800">
                    {uploadPhase === 'inspecting' ? 'Đã nhận file hoàn tất (100%)' : 'Đang đọc file sao lưu'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Đang phân tích danh sách bảng trong file (.db)...
                  </div>
                </div>
                <div className="pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    leftIcon={<i className="bi bi-x-circle" />}
                    onClick={handleCancelRestoreDrawer}
                  >
                    Hủy bỏ
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : restoreTarget ? (
          <div className="flex flex-col gap-3 text-xs">
            {/* Thông tin file nguồn */}
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] text-slate-400">File cơ sở dữ liệu nguồn</div>
                <div className="font-mono font-bold text-slate-900 truncate mt-0.5">
                  {restoreTarget.displayFilename || restoreTarget.filename}
                </div>
              </div>
              <span className="font-mono font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100 shrink-0">
                {restoreTarget.size}
              </span>
            </div>

            {/* Tìm kiếm bảng & Chọn tất cả */}
            <div className="space-y-2">
              <Input
                type="text"
                value={tableSearchQuery}
                onChange={(e) => setTableSearchQuery(e.target.value)}
                placeholder="Tìm tên bảng (VD: Employee, Attendance, SaleOrder...)"
              />

              <div className="flex items-center justify-between px-1 pt-0.5">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={handleToggleSelectAllFiltered}
                    className="w-4 h-4 accent-indigo-600 rounded cursor-pointer"
                  />
                  <span>
                    Chọn tất cả ({selectedTables.size}/{restoreTarget.tables.length} bảng)
                  </span>
                </label>

                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-[11px] text-slate-500">
                  <input
                    type="checkbox"
                    checked={onlyNonEmptyTables}
                    onChange={(e) => setOnlyNonEmptyTables(e.target.checked)}
                    className="w-3.5 h-3.5 accent-indigo-600 rounded cursor-pointer"
                  />
                  <span>Chỉ bảng có dữ liệu</span>
                </label>
              </div>
            </div>

            {/* Danh sách các bảng trong DB */}
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-[calc(100vh-310px)] overflow-y-auto bg-white">
              {filteredDbTables.length === 0 ? (
                <div className="py-8 text-center text-slate-400 text-xs">
                  Không tìm thấy bảng dữ liệu phù hợp
                </div>
              ) : (
                filteredDbTables.map((tbl) => {
                  const isChecked = selectedTables.has(tbl.name);
                  const viDesc = TABLE_VI_LABELS[tbl.name] || 'Bảng dữ liệu hệ thống';
                  const isReady = tbl.isReady !== false;

                  return (
                    <label
                      key={tbl.name}
                      className={`flex items-center justify-between gap-2.5 px-3 py-2 cursor-pointer transition-colors select-none ${isChecked ? 'bg-indigo-50/40 hover:bg-indigo-50/70' : 'hover:bg-slate-50'
                        }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleTableSelection(tbl.name)}
                          className="w-4 h-4 accent-indigo-600 rounded cursor-pointer shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-slate-800 truncate text-xs">
                            {tbl.name}
                          </div>
                          {isReady ? (
                            <div className="text-[11px] text-slate-500 truncate">{viDesc}</div>
                          ) : (
                            <div className="text-[11px] font-medium text-rose-500 truncate">
                              Chưa sẵn sàng
                            </div>
                          )}
                        </div>
                      </div>

                      <span
                        className={`font-mono text-[11px] px-2 py-0.5 rounded-full border shrink-0 ${tbl.rowCount > 0
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 font-semibold'
                          : 'bg-slate-50 text-slate-400 border-slate-200'
                          }`}
                      >
                        {tbl.rowCount.toLocaleString('vi-VN')} dòng
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        ) : null}
      </Offcanvas>

      {/* Offcanvas 400px thiết lập thời gian tự động sao lưu & lưu trữ tự động xóa */}
      <Offcanvas
        isOpen={configOpen}
        onClose={() => setConfigOpen(false)}
        title="Thiết lập sao lưu và lưu trữ"
        width="400px"
        confirmText="Lưu thiết lập"
        cancelText="Đóng"
        onConfirm={handleSaveConfig}
        isSubmitting={savingConfig}
        confirmDisabled={savingConfig}
      >
        <div className="space-y-4 text-xs">
          {/* Khối 1: Lịch tự động sao lưu */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-bold text-slate-800 text-[13px]">Tự động sao lưu định kỳ</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Tạo bản sao lưu cơ sở dữ liệu theo lịch
                </div>
              </div>
              <input
                type="checkbox"
                checked={configForm.autoBackupEnabled}
                onChange={(e) =>
                  setConfigForm((prev) => ({ ...prev, autoBackupEnabled: e.target.checked }))
                }
                className="w-4 h-4 accent-indigo-600 rounded cursor-pointer"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-200/80">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Chu kỳ sao lưu
                </label>
                <Select
                  value={configForm.scheduleFrequency}
                  onChange={(e) =>
                    setConfigForm((prev) => ({ ...prev, scheduleFrequency: e.target.value }))
                  }
                  disabled={!configForm.autoBackupEnabled}
                  options={[
                    { value: 'daily', label: 'Hằng ngày' },
                    { value: '6h', label: 'Mỗi 6 giờ' },
                    { value: '12h', label: 'Mỗi 12 giờ' },
                    { value: 'weekly', label: 'Hằng tuần (Thứ 2)' },
                  ]}
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Thời điểm sao lưu
                </label>
                <Input
                  type="time"
                  value={configForm.backupTime}
                  disabled={
                    !configForm.autoBackupEnabled ||
                    configForm.scheduleFrequency === '6h' ||
                    configForm.scheduleFrequency === '12h'
                  }
                  onChange={(e) =>
                    setConfigForm((prev) => ({ ...prev, backupTime: e.target.value }))
                  }
                />
              </div>
            </div>
          </div>

          {/* Khối 2: Thời gian lưu trữ & Tự động xóa */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-bold text-slate-800 text-[13px]">Tự động xóa bản sao lưu cũ</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Giải phóng dung lượng theo thời hạn lưu trữ
                </div>
              </div>
              <input
                type="checkbox"
                checked={configForm.autoCleanupEnabled}
                onChange={(e) =>
                  setConfigForm((prev) => ({ ...prev, autoCleanupEnabled: e.target.checked }))
                }
                className="w-4 h-4 accent-indigo-600 rounded cursor-pointer"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-200/80">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Thời gian lưu trữ
                </label>
                <Select
                  value={String(configForm.retentionDays)}
                  onChange={(e) =>
                    setConfigForm((prev) => ({
                      ...prev,
                      retentionDays: Number(e.target.value) || 30,
                    }))
                  }
                  disabled={!configForm.autoCleanupEnabled}
                  options={[
                    { value: '7', label: '7 ngày' },
                    { value: '14', label: '14 ngày' },
                    { value: '30', label: '30 ngày' },
                    { value: '60', label: '60 ngày' },
                    { value: '90', label: '90 ngày' },
                    { value: '180', label: '180 ngày' },
                    { value: '365', label: '365 ngày' },
                  ]}
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Số bản lưu tối đa
                </label>
                <Select
                  value={String(configForm.maxBackups)}
                  onChange={(e) =>
                    setConfigForm((prev) => ({
                      ...prev,
                      maxBackups: Number(e.target.value) || 30,
                    }))
                  }
                  disabled={!configForm.autoCleanupEnabled}
                  options={[
                    { value: '10', label: 'Tối đa 10 bản' },
                    { value: '20', label: 'Tối đa 20 bản' },
                    { value: '30', label: 'Tối đa 30 bản' },
                    { value: '50', label: 'Tối đa 50 bản' },
                    { value: '100', label: 'Tối đa 100 bản' },
                  ]}
                />
              </div>
            </div>

            <div className="pt-1">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Phạm vi tự động xóa
              </label>
              <Select
                value={configForm.cleanupScope}
                onChange={(e) =>
                  setConfigForm((prev) => ({ ...prev, cleanupScope: e.target.value }))
                }
                disabled={!configForm.autoCleanupEnabled}
                options={[
                  { value: 'auto_only', label: 'Bản sao lưu tự động và trước phục hồi' },
                  { value: 'all', label: 'Tất cả bản sao lưu vượt thời hạn' },
                ]}
              />
            </div>
          </div>

          {/* Chỉ số kiểm soát ngắn gọn */}
          <div className="p-3 rounded-xl bg-white border border-slate-200 grid grid-cols-2 gap-2">
            <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
              <div className="text-[11px] text-slate-400">Tổng bản sao lưu</div>
              <div className="font-bold text-slate-800 mt-0.5">{backups.length} file (.db)</div>
            </div>
            <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
              <div className="text-[11px] text-slate-400">Dung lượng DB hiện tại</div>
              <div className="font-bold text-indigo-600 mt-0.5">{currentDb?.size || '—'}</div>
            </div>
          </div>
        </div>
      </Offcanvas>

      {/* Offcanvas 400px chi tiết bản sao lưu khi nhấn vào dòng */}
      <Offcanvas
        isOpen={Boolean(selectedBackup)}
        onClose={() => setSelectedBackup(null)}
        title="Chi tiết bản sao lưu (.db)"
        width="400px"
        confirmText="Chọn bảng thay thế"
        cancelText="Đóng"
        onConfirm={
          selectedBackup
            ? () => {
              handleRestoreClick(selectedBackup.name);
            }
            : undefined
        }
        confirmDisabled={busy || inspectingTables}
      >
        {selectedBackup && (
          <div className="space-y-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div>
                <div className="text-[11px] text-slate-400">Tên file cơ sở dữ liệu</div>
                <div className="font-mono font-bold text-slate-900 break-all mt-0.5">
                  {selectedBackup.name}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/80">
                <div>
                  <div className="text-[11px] text-slate-400">Dung lượng</div>
                  <div className="font-mono font-bold text-indigo-600 mt-0.5">{selectedBackup.size}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Thời gian lưu</div>
                  <div className="font-mono font-semibold text-slate-700 mt-0.5">
                    {new Date(selectedBackup.createdAt).toLocaleString('vi-VN')}
                  </div>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between">
                <span className="text-[11px] text-slate-400">Phân loại</span>
                <Badge variant={getBackupTypeMeta(selectedBackup.name).variant}>
                  {getBackupTypeMeta(selectedBackup.name).label}
                </Badge>
              </div>
            </div>

            {currentDb?.counts && (
              <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
                <div className="font-bold text-slate-800">Chỉ số cơ sở dữ liệu hiện hành</div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="text-[11px] text-slate-400">Nhân sự</div>
                    <div className="font-bold text-slate-800">{currentDb.counts.employees} hồ sơ</div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="text-[11px] text-slate-400">Tài khoản</div>
                    <div className="font-bold text-slate-800">{currentDb.counts.users} user</div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="text-[11px] text-slate-400">Bản ghi chấm công</div>
                    <div className="font-bold text-slate-800">{currentDb.counts.attendances} dòng</div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="text-[11px] text-slate-400">Yêu cầu cá nhân</div>
                    <div className="font-bold text-slate-800">{currentDb.counts.personalRequests} đơn</div>
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <Button
                variant="outline"
                size="sm"
                className="flex-1"
                leftIcon={<i className="bi bi-download" />}
                onClick={() => handleDownloadFile(selectedBackup.name)}
              >
                Tải file .db về máy
              </Button>
              <Button
                variant="danger"
                size="sm"
                leftIcon={<i className="bi bi-trash" />}
                onClick={() => handleDeleteClick(selectedBackup.name)}
              >
                Xóa
              </Button>
            </div>
          </div>
        )}
      </Offcanvas>

      {/* Hộp thoại xác nhận tạo / xóa sao lưu */}
      <ConfirmDialog
        open={confirmOpen}
        title={confirmConfig.title}
        message={confirmConfig.message}
        variant={confirmConfig.variant}
        confirmText={confirmConfig.confirmText}
        cancelText="Hủy bỏ"
        loading={busy}
        onConfirm={confirmConfig.onConfirm}
        onCancel={() => setConfirmOpen(false)}
      />

      {/* Offcanvas 400px hiển thị chi tiết bản ghi trong DB */}
      <Offcanvas
        isOpen={Boolean(selectedLiveRow)}
        onClose={() => setSelectedLiveRow(null)}
        title={`Chi tiết bản ghi (${selectedLiveTable || 'DB'})`}
        width="400px"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            {selectedLiveTable === 'Debt' && selectedLiveRow && (
              <Button
                variant="danger"
                size="sm"
                leftIcon={<i className="bi bi-trash" />}
                onClick={() => {
                  setDeleteDebtTarget(selectedLiveRow);
                  setDebtConfirmCode('');
                }}
              >
                Xoá bản ghi
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setSelectedLiveRow(null)}>
              Đóng
            </Button>
          </div>
        }
      >
        {selectedLiveRow && (
          <div className="space-y-2.5 text-xs">
            {[...liveColumns]
              .sort((a, b) => {
                const aEmpty = selectedLiveRow[a] === null || selectedLiveRow[a] === undefined || selectedLiveRow[a] === '';
                const bEmpty = selectedLiveRow[b] === null || selectedLiveRow[b] === undefined || selectedLiveRow[b] === '';
                return Number(aEmpty) - Number(bEmpty);
              })
              .map((col) => {
                const { text, isJson } = formatHumanDbField(col, selectedLiveRow[col]);
                const viLabel = COLUMN_VI_LABELS[col];
                return (
                  <div key={col} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[11px] font-bold text-slate-600">
                        {viLabel || col}
                      </span>
                      {viLabel && (
                        <span className="text-[10px] font-mono text-slate-400">
                          {col}
                        </span>
                      )}
                    </div>
                    {isJson ? (
                      <pre className="text-[11px] font-mono text-slate-800 whitespace-pre-wrap break-all max-h-60 overflow-y-auto bg-white p-2 rounded border border-slate-200">
                        {text}
                      </pre>
                    ) : (
                      <div className="text-slate-900 font-medium break-words whitespace-pre-wrap">
                        {text}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        )}
      </Offcanvas>

      {/* Offcanvas 400px xác nhận xoá bản ghi Debt bằng mã xác nhận */}
      <Offcanvas
        isOpen={Boolean(deleteDebtTarget)}
        onClose={() => {
          if (!deletingDebt) {
            setDeleteDebtTarget(null);
            setDebtConfirmCode('');
          }
        }}
        title="Xác nhận xoá bản ghi công nợ"
        width="400px"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <Button
              variant="outline"
              size="sm"
              disabled={deletingDebt}
              onClick={() => {
                setDeleteDebtTarget(null);
                setDebtConfirmCode('');
              }}
            >
              Huỷ
            </Button>
            <Button
              variant="danger"
              size="sm"
              leftIcon={<i className="bi bi-trash" />}
              isLoading={deletingDebt}
              disabled={deletingDebt || debtConfirmCode.trim() !== 'vt20031404'}
              onClick={handleConfirmDeleteDebt}
            >
              Xác nhận xoá
            </Button>
          </div>
        }
      >
        {deleteDebtTarget && (
          <div className="space-y-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Mã bản ghi:</span>
                <span className="font-mono font-semibold text-slate-800">{deleteDebtTarget.id}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Đối tác:</span>
                <span className="font-semibold text-slate-900 text-right">{deleteDebtTarget.partnerName || '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Chứng từ:</span>
                <span className="font-semibold text-slate-800">{deleteDebtTarget.referenceId || '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Số tiền:</span>
                <span className="font-bold text-rose-600">
                  {Math.round(Number(deleteDebtTarget.amount) || 0).toLocaleString('vi-VN')} đ
                </span>
              </div>
            </div>

            <Input
              label="Mã xác nhận"
              type="password"
              value={debtConfirmCode}
              onChange={(e) => setDebtConfirmCode(e.target.value)}
              placeholder="Nhập mã xác nhận..."
              autoFocus
            />
          </div>
        )}
      </Offcanvas>
    </StepPage>
  );
};

export default DataManagementPage;
