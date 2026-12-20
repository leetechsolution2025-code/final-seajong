import React, { Suspense, lazy } from 'react';
import { useDepartment } from '../../context/DepartmentContext';
import { useAuth } from '../../context/AuthContext';
import { canAccessDepartment, isMenuLocked, getMenuLockReason } from '../../lib/permissions';

const isChunkLoadError = (err: unknown): boolean => {
  const msg = String((err as any)?.message || err || '');
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('Loading chunk') ||
    msg.includes('ChunkLoadError')
  );
};

const lazyNamed = <T extends React.ComponentType<any>>(
  loader: () => Promise<Record<string, any>>,
  exportName: string
) =>
  lazy(() =>
    loader()
      .then((m) => ({ default: m[exportName] as T }))
      .catch((err) => {
        if (isChunkLoadError(err) && typeof window !== 'undefined') {
          const lastReload = Number(sessionStorage.getItem('seajong_chunk_reload_at') || 0);
          if (Date.now() - lastReload > 15000) {
            sessionStorage.setItem('seajong_chunk_reload_at', String(Date.now()));
            window.location.replace(`${window.location.origin}${window.location.pathname}?_t=${Date.now()}`);
            return new Promise<never>(() => {});
          }
        }
        throw err;
      })
  );

const BoardPage = lazyNamed(() => import('../../pages/BoardPage'), 'BoardPage');
const DepartmentPage = lazyNamed(() => import('../../pages/DepartmentPage'), 'DepartmentPage');
const FeatureDetailView = lazyNamed(() => import('./FeatureDetailView'), 'FeatureDetailView');

const EmployeesPage = lazyNamed(() => import('../../pages/hr/EmployeesPage'), 'EmployeesPage');
const RecruitmentPage = lazyNamed(() => import('../../pages/hr/RecruitmentPage'), 'RecruitmentPage');
const ProbationPage = lazyNamed(() => import('../../pages/hr/ProbationPage'), 'ProbationPage');
const TrainingPage = lazyNamed(() => import('../../pages/hr/TrainingPage'), 'TrainingPage');
const AttendancePayrollPage = lazyNamed(() => import('../../pages/hr/AttendancePayrollPage'), 'AttendancePayrollPage');
const InsurancePage = lazyNamed(() => import('../../pages/hr/InsurancePage'), 'InsurancePage');
const StationeryToolsPage = lazyNamed(() => import('../../pages/hr/StationeryToolsPage'), 'StationeryToolsPage');
const SalaryAdjustmentsPage = lazyNamed(() => import('../../pages/hr/SalaryAdjustmentsPage'), 'SalaryAdjustmentsPage');
const PromotionsPage = lazyNamed(() => import('../../pages/hr/PromotionsPage'), 'PromotionsPage');
const TerminationsPage = lazyNamed(() => import('../../pages/hr/TerminationsPage'), 'TerminationsPage');

const MarketingProductsPage = lazyNamed(() => import('../../pages/marketing/MarketingProductsPage'), 'MarketingProductsPage');
const BrandIdentityPage = lazyNamed(() => import('../../pages/marketing/BrandIdentityPage'), 'BrandIdentityPage');
const MarketingPlanPage = lazyNamed(() => import('../../pages/marketing/MarketingPlanPage'), 'MarketingPlanPage');
const MarketingDealersPage = lazyNamed(() => import('../../pages/marketing/MarketingDealersPage'), 'MarketingDealersPage');
const MarketingCompetitorsPage = lazyNamed(() => import('../../pages/marketing/MarketingCompetitorsPage'), 'MarketingCompetitorsPage');
const MarketingMarketAnalysisPage = lazyNamed(() => import('../../pages/marketing/MarketingMarketAnalysisPage'), 'MarketingMarketAnalysisPage');

const SalesPartnersPage = lazyNamed(() => import('../../pages/sales/SalesPartnersPage'), 'SalesPartnersPage');
const SalesCustomersPage = lazyNamed(() => import('../../pages/sales/SalesCustomersPage'), 'SalesCustomersPage');
const SalesRoutesPage = lazyNamed(() => import('../../pages/sales/SalesRoutesPage'), 'SalesRoutesPage');
const SalesPricingPage = lazyNamed(() => import('../../pages/sales/SalesPricingPage'), 'SalesPricingPage');
const SalesPlanPage = lazyNamed(() => import('../../pages/sales/SalesPlanPage'), 'SalesPlanPage');
const SalesBusinessResultsPage = lazyNamed(() => import('../../pages/sales/SalesBusinessResultsPage'), 'SalesBusinessResultsPage');
const SalesReportPage = lazyNamed(() => import('../../pages/sales/SalesReportPage'), 'SalesReportPage');
const SalesInternalReportsPage = lazyNamed(() => import('../../pages/sales/SalesInternalReportsPage'), 'SalesInternalReportsPage');
const SalesOrdersPage = lazyNamed(() => import('../../pages/sales/SalesOrdersPage'), 'SalesOrdersPage');
const SalesOrderTrackingPage = lazyNamed(() => import('../../pages/sales/SalesOrderTrackingPage'), 'SalesOrderTrackingPage');
const SalesDealerSupportPage = lazyNamed(() => import('../../pages/sales/SalesDealerSupportPage'), 'SalesDealerSupportPage');
const SalesInventoryPage = lazyNamed(() => import('../../pages/sales/SalesInventoryPage'), 'SalesInventoryPage');

const FinanceOverviewPage = lazyNamed(() => import('../../pages/finance/FinanceOverviewPage'), 'FinanceOverviewPage');
const FinanceCashflowPage = lazyNamed(() => import('../../pages/finance/FinanceCashflowPage'), 'FinanceCashflowPage');
const FinanceDebtsPage = lazyNamed(() => import('../../pages/finance/FinanceDebtsPage'), 'FinanceDebtsPage');
const FinanceAssetsPage = lazyNamed(() => import('../../pages/finance/FinanceAssetsPage'), 'FinanceAssetsPage');
const FinanceReportsPage = lazyNamed(() => import('../../pages/finance/FinanceReportsPage'), 'FinanceReportsPage');
const FinanceJournalPage = lazyNamed(() => import('../../pages/finance/FinanceJournalPage'), 'FinanceJournalPage');
const FinanceDeclarationPage = lazyNamed(() => import('../../pages/finance/FinanceDeclarationPage'), 'FinanceDeclarationPage');
const InternalControlView = lazyNamed(() => import('../../pages/departments/finance/InternalControlView'), 'InternalControlView');
const InvoicesTaxView = lazyNamed(() => import('../../pages/departments/finance/InvoicesTaxView'), 'InvoicesTaxView');
const TaxDeclarationsView = lazyNamed(() => import('../../pages/departments/finance/TaxDeclarationsView'), 'TaxDeclarationsView');
const AccountingLedgersView = lazyNamed(() => import('../../pages/departments/finance/AccountingLedgersView'), 'AccountingLedgersView');
const FinanceAdvancesPage = lazyNamed(() => import('../../pages/finance/FinanceAdvancesPage'), 'FinanceAdvancesPage');

const LogisticsOverviewPage = lazyNamed(() => import('../../pages/logistics/LogisticsOverviewPage'), 'LogisticsOverviewPage');
const LogisticsInboundPage = lazyNamed(() => import('../../pages/logistics/LogisticsInboundPage'), 'LogisticsInboundPage');
const LogisticsMaterialPickingPage = lazyNamed(() => import('../../pages/logistics/LogisticsMaterialPickingPage'), 'LogisticsMaterialPickingPage');
const LogisticsBatchPackingPage = lazyNamed(() => import('../../pages/logistics/LogisticsBatchPackingPage'), 'LogisticsBatchPackingPage');
const LogisticsShipmentTrackingPage = lazyNamed(() => import('../../pages/logistics/LogisticsShipmentTrackingPage'), 'LogisticsShipmentTrackingPage');
const WarehousesPage = lazyNamed(() => import('../../pages/logistics/WarehousesPage'), 'WarehousesPage');
const LogisticsReportsPage = lazyNamed(() => import('../../pages/logistics/LogisticsReportsPage'), 'LogisticsReportsPage');
const InventoryOptimizationPage = lazyNamed(() => import('../../pages/logistics/InventoryOptimizationPage'), 'InventoryOptimizationPage');
const LogisticsAuditLogsPage = lazyNamed(() => import('../../pages/logistics/LogisticsAuditLogsPage'), 'LogisticsAuditLogsPage');

const DocumentApprovalPage = lazyNamed(() => import('../../pages/departments/bom/DocumentApprovalPage'), 'DocumentApprovalPage');
const CategoryManagementPage = lazyNamed(() => import('../../pages/departments/bom/CategoryManagementPage'), 'CategoryManagementPage');
const LaborRulesPage = lazyNamed(() => import('../../pages/departments/bom/LaborRulesPage'), 'LaborRulesPage');
const UserAuthManagementPage = lazyNamed(() => import('../../pages/departments/bom/UserAuthManagementPage'), 'UserAuthManagementPage');
const DirectorPlanPage = lazyNamed(() => import('../../pages/departments/bom/DirectorPlanPage'), 'DirectorPlanPage');
const TaskManagementPage = lazyNamed(() => import('../../pages/departments/bom/TaskManagementPage'), 'TaskManagementPage');
const MyTasksPage = lazyNamed(() => import('../../pages/departments/bom/MyTasksPage'), 'MyTasksPage');
const MyRequestsPage = lazyNamed(() => import('../../pages/departments/bom/MyRequestsPage'), 'MyRequestsPage');
const MyAttendancePage = lazyNamed(() => import('../../pages/departments/bom/MyAttendancePage'), 'MyAttendancePage');
const DataManagementPage = lazyNamed(() => import('../../pages/departments/bom/DataManagementPage'), 'DataManagementPage');

const DealerPortalPage = lazyNamed(() => import('../../pages/dealer/DealerPortalPage'), 'DealerPortalPage');
const CustomerPortalPage = lazyNamed(() => import('../../pages/customer/CustomerPortalPage'), 'CustomerPortalPage');

const ProductionOverviewPage = lazyNamed(() => import('../../pages/production/ProductionOverviewPage'), 'ProductionOverviewPage');
const ProductionDefectsPage = lazyNamed(() => import('../../pages/production/ProductionDefectsPage'), 'ProductionDefectsPage');
const ProductionBomPage = lazyNamed(() => import('../../pages/production/ProductionBomPage'), 'ProductionBomPage');

const QaOverviewPage = lazyNamed(() => import('../../pages/qa/QaOverviewPage'), 'QaOverviewPage');
const QaStandardsPage = lazyNamed(() => import('../../pages/qa/QaStandardsPage'), 'QaStandardsPage');
const QaDefectsSummaryPage = lazyNamed(() => import('../../pages/qa/QaDefectsSummaryPage'), 'QaDefectsSummaryPage');

const PurchaseOverviewPage = lazyNamed(() => import('../../pages/purchase/PurchaseOverviewPage'), 'PurchaseOverviewPage');
const PurchaseSuppliersPage = lazyNamed(() => import('../../pages/purchase/PurchaseSuppliersPage'), 'PurchaseSuppliersPage');
const PurchaseDefectiveGoodsPage = lazyNamed(() => import('../../pages/purchase/PurchaseDefectiveGoodsPage'), 'PurchaseDefectiveGoodsPage');

const MeetingNotebookPage = lazyNamed(() => import('../../pages/common/MeetingNotebookPage'), 'MeetingNotebookPage');
const InternalDocumentLibraryPage = lazyNamed(() => import('../../pages/common/InternalDocumentLibraryPage'), 'InternalDocumentLibraryPage');

const PageSuspenseFallback: React.FC = () => (
  <div className="flex-1 flex items-center justify-center p-8 min-h-[320px]">
    <div className="flex items-center gap-2.5 text-slate-500 text-xs font-medium">
      <span className="inline-block w-4 h-4 border-2 border-cyan-600 border-t-transparent rounded-full animate-spin" />
      <span>Đang tải phân hệ...</span>
    </div>
  </div>
);

const DashboardViewContent: React.FC = () => {
  const { activeDeptCode, activeMenuKey, setActiveMenuKey, navigateToUserDept } = useDepartment();
  const { user } = useAuth();

  // ── KIỂM TRA QUYỀN TRUY CẬP PHÒNG BAN & CHỨC NĂNG NGHIỆP VỤ ──
  if (user && !canAccessDepartment(user, activeDeptCode)) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-slate-50/50 h-full">
        <div className="max-w-md bg-white rounded-2xl border border-slate-200 p-8 shadow-sm flex flex-col items-center gap-3">
          <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600">
            <i className="bi bi-shield-lock-fill text-2xl" />
          </div>
          <h3 className="text-base font-extrabold text-slate-900 m-0">
            Chưa được cấp quyền truy cập phòng ban
          </h3>
          <p className="text-xs text-slate-500 leading-relaxed m-0">
            Tài khoản <b>{user.name || user.email}</b> chưa được cấp quyền truy cập bộ phận này. Vui lòng liên hệ Quản trị viên để được phân quyền.
          </p>
          <button
            type="button"
            onClick={() => navigateToUserDept(user)}
            className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-all cursor-pointer border-0"
          >
            <i className="bi bi-arrow-left" />
            <span>Về phòng ban trực thuộc</span>
          </button>
        </div>
      </div>
    );
  }

  if (user && isMenuLocked(user, activeDeptCode, activeMenuKey)) {
    const lockReason = getMenuLockReason(user, activeDeptCode, activeMenuKey);
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-slate-50/50 h-full">
        <div className="max-w-md bg-white rounded-2xl border border-slate-200 p-8 shadow-sm flex flex-col items-center gap-3">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
            <i className="bi bi-lock-fill text-2xl" />
          </div>
          <h3 className="text-base font-extrabold text-slate-900 m-0">
            Chức năng đã bị khóa
          </h3>
          <p className="text-xs text-slate-500 leading-relaxed m-0">
            Tài khoản <b>{user.name || user.email}</b> chưa được cấp quyền sử dụng chức năng nghiệp vụ này.
          </p>
          {lockReason && (
            <div className="px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700">
              {lockReason}
            </div>
          )}
          <button
            type="button"
            onClick={() => setActiveMenuKey('overview')}
            className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-all cursor-pointer border-0"
          >
            <i className="bi bi-speedometer2" />
            <span>Quay về Tổng quan</span>
          </button>
        </div>
      </div>
    );
  }

  // ── QUẢN TRỊ DỮ LIỆU HỆ THỐNG (ADMIN / BAN GIÁM ĐỐC) ──
  if (activeMenuKey === 'data-management' || activeMenuKey === 'board_data' || activeMenuKey === 'data') {
    return <DataManagementPage />;
  }

  // ── CỔNG THÔNG TIN ĐẠI LÝ (DEALER PORTAL) ──
  if (activeDeptCode === 'dealer' || activeDeptCode === 'dai-ly') {
    return <DealerPortalPage />;
  }

  // ── CỔNG THÔNG TIN KHÁCH HÀNG (CUSTOMER PORTAL) ──
  if (activeDeptCode === 'customer' || activeDeptCode === 'khach-hang') {
    return <CustomerPortalPage />;
  }

  // ── TIỆN ÍCH DÙNG CHUNG TẤT CẢ PHÒNG BAN: THƯ VIỆN TÀI LIỆU & SỔ GHI CHÉP CUỘC HỌP ──
  if (
    activeMenuKey === 'documents' ||
    activeMenuKey === 'doc_library' ||
    activeMenuKey === 'internal-documents' ||
    activeMenuKey === 'thu-vien-tai-lieu'
  ) {
    return <InternalDocumentLibraryPage deptCode={activeDeptCode} user={user} />;
  }

  if (
    activeMenuKey === 'notebook' ||
    activeMenuKey === 'journal' ||
    activeMenuKey === 'meetings' ||
    activeMenuKey === 'meeting_minutes' ||
    activeMenuKey === 'meeting-minutes' ||
    activeMenuKey === 'noi-dung-cuoc-hop'
  ) {
    return <MeetingNotebookPage deptCode={activeDeptCode} user={user} />;
  }

  // ── PHÒNG TÀI CHÍNH – KẾ TOÁN (FINANCE) ROUTES ──
  if (activeDeptCode === 'finance' || activeDeptCode === 'tai-chinh' || activeDeptCode === 'ke-toan') {
    if (activeMenuKey === 'cashflow' || activeMenuKey === 'cashflow-tracking') {
      return <FinanceCashflowPage />;
    }
    if (activeMenuKey === 'debts' || activeMenuKey === 'debt-cost-mgmt') {
      return <FinanceDebtsPage />;
    }
    if (activeMenuKey === 'advances' || activeMenuKey === 'advance-payment' || activeMenuKey === 'refund-advance') {
      return <FinanceAdvancesPage />;
    }
    if (activeMenuKey === 'assets') {
      return <FinanceAssetsPage />;
    }
    if (activeMenuKey === 'inventory') {
      return <SalesInventoryPage />;
    }
    if (activeMenuKey === 'audit-logs' || activeMenuKey === 'nhat-ky-kho' || activeMenuKey === 'nhat-ky-hoat-dong-kho') {
      return <LogisticsAuditLogsPage />;
    }
    if (activeMenuKey === 'inventory-reports' || activeMenuKey === 'bao-cao-kho') {
      return <LogisticsReportsPage />;
    }
    if (activeMenuKey === 'sales-reports' || activeMenuKey === 'sales-report' || activeMenuKey === 'bao-cao-ban-hang') {
      return <SalesReportPage />;
    }
    if (activeMenuKey === 'reports' || activeMenuKey === 'financial-reports') {
      return <FinanceReportsPage />;
    }
    if (activeMenuKey === 'journal-entries' || activeMenuKey === 'general-journal') {
      return <FinanceJournalPage />;
    }
    if (activeMenuKey === 'accounting-ledgers') {
      return <AccountingLedgersView />;
    }
    if (activeMenuKey === 'initial-declaration') {
      return <FinanceDeclarationPage />;
    }
    if (activeMenuKey === 'internal-controls') {
      return <InternalControlView />;
    }
    if (activeMenuKey === 'tax-invoices') {
      return <InvoicesTaxView />;
    }
    if (activeMenuKey === 'tax-declarations' || activeMenuKey === 'compliance-tax') {
      return <TaxDeclarationsView />;
    }
    if (activeMenuKey === 'overview' || !activeMenuKey) {
      return <FinanceOverviewPage />;
    }
  }

  // ── BỘ PHẬN KHO HÀNG (LOGISTICS / KHO VẬN) ──
  if (activeDeptCode === 'logistics' || activeDeptCode === 'kho' || activeDeptCode === 'kho-hang' || activeDeptCode === 'warehouse') {
    if (activeMenuKey === 'system' || activeMenuKey === 'warehouses' || activeMenuKey === 'warehouse-system') {
      return <WarehousesPage />;
    }
    if (activeMenuKey === 'inbound') {
      return <LogisticsInboundPage />;
    }
    if (activeMenuKey === 'material-picking') {
      return <LogisticsMaterialPickingPage />;
    }
    if (activeMenuKey === 'batch-packing') {
      return <LogisticsBatchPackingPage />;
    }
    if (activeMenuKey === 'shipment-tracking') {
      return <LogisticsShipmentTrackingPage />;
    }
    if (activeMenuKey === 'inventory-reports' || activeMenuKey === 'reports' || activeMenuKey === 'bao-cao-kho') {
      return <LogisticsReportsPage />;
    }
    if (activeMenuKey === 'audit-logs' || activeMenuKey === 'nhat-ky-kho' || activeMenuKey === 'nhat-ky-hoat-dong-kho') {
      return <LogisticsAuditLogsPage />;
    }
    if (activeMenuKey === 'overview' || !activeMenuKey) {
      return <LogisticsOverviewPage />;
    }
  }

  // ── BỘ PHẬN SẢN XUẤT (PRODUCTION) ──
  if (activeDeptCode === 'production' || activeDeptCode === 'san-xuat' || activeDeptCode === 'sx') {
    if (activeMenuKey === 'defects') {
      return <ProductionDefectsPage />;
    }
    if (activeMenuKey === 'bom') {
      return <ProductionBomPage />;
    }
    if (activeMenuKey === 'inventory') {
      return <SalesInventoryPage />;
    }
    if (
      activeMenuKey === 'overview' ||
      !activeMenuKey ||
      activeMenuKey === 'recruitment_req' ||
      activeMenuKey === 'approvals' ||
      activeMenuKey === 'requests_approvals' ||
      activeMenuKey === 'hr_requests_approvals'
    ) {
      return <ProductionOverviewPage />;
    }
  }

  // ── BỘ PHẬN QUẢN LÝ CHẤT LƯỢNG (QA / QC) ──
  if (activeDeptCode === 'qa' || activeDeptCode === 'qc' || activeDeptCode === 'quality' || activeDeptCode === 'quan-ly-chat-luong') {
    if (activeMenuKey === 'standards' || activeMenuKey === 'qa_standards') {
      return <QaStandardsPage />;
    }
    if (activeMenuKey === 'defects-summary' || activeMenuKey === 'defects_summary') {
      return <QaDefectsSummaryPage />;
    }
    if (activeMenuKey === 'overview' || !activeMenuKey) {
      return <QaOverviewPage />;
    }
  }

  // ── BỘ PHẬN MUA HÀNG (PURCHASE / PROCUREMENT) ──
  if (
    activeDeptCode === 'purchase' ||
    activeDeptCode === 'procurement' ||
    activeDeptCode === 'mua-hang' ||
    activeDeptCode === 'purchasing'
  ) {
    if (activeMenuKey === 'defective-goods' || activeMenuKey === 'purchase-defects') {
      return <PurchaseDefectiveGoodsPage />;
    }
    if (activeMenuKey === 'suppliers' || activeMenuKey === 'carriers') {
      return <PurchaseSuppliersPage />;
    }
    if (activeMenuKey === 'inventory') {
      return <SalesInventoryPage />;
    }
    if (activeMenuKey === 'overview' || !activeMenuKey) {
      return <PurchaseOverviewPage />;
    }
  }

  if (activeMenuKey === 'defective-goods' || activeMenuKey === 'purchase-defects') {
    return <PurchaseDefectiveGoodsPage />;
  }

  if (activeMenuKey === 'suppliers' || activeMenuKey === 'carriers') {
    return <PurchaseSuppliersPage />;
  }
  if (activeMenuKey === 'purchasing') {
    return <PurchaseOverviewPage />;
  }

  if (activeMenuKey === 'standards' || activeMenuKey === 'qa_standards') {
    return <QaStandardsPage />;
  }
  if (activeMenuKey === 'defects-summary' || activeMenuKey === 'defects_summary') {
    return <QaDefectsSummaryPage />;
  }
  if (activeMenuKey === 'defects') {
    return <ProductionDefectsPage />;
  }
  if (activeMenuKey === 'bom') {
    return <ProductionBomPage />;
  }

  // Khi người dùng chọn chức năng từ menu trực tiếp
  if (activeMenuKey === 'inventory-reports' || activeMenuKey === 'bao-cao-kho') {
    return <LogisticsReportsPage />;
  }
  if (activeMenuKey === 'inventory-optimization' || activeMenuKey === 'toi-uu-ton-kho') {
    return <InventoryOptimizationPage />;
  }
  if (activeMenuKey === 'audit-logs' || activeMenuKey === 'nhat-ky-kho' || activeMenuKey === 'nhat-ky-hoat-dong-kho') {
    return <LogisticsAuditLogsPage />;
  }
  if (activeMenuKey === 'inbound') {
    return <LogisticsInboundPage />;
  }
  if (activeMenuKey === 'material-picking') {
    return <LogisticsMaterialPickingPage />;
  }
  if (activeMenuKey === 'batch-packing') {
    return <LogisticsBatchPackingPage />;
  }
  if (activeMenuKey === 'shipment-tracking') {
    return <LogisticsShipmentTrackingPage />;
  }
  if (activeMenuKey === 'system' || activeMenuKey === 'warehouses' || activeMenuKey === 'warehouse-system') {
    return <WarehousesPage />;
  }

  // ── PHÒNG KINH DOANH (SALES) ROUTES ──
  if (activeMenuKey === 'order-tracking' || activeMenuKey === 'order_tracking') {
    return <SalesOrderTrackingPage />;
  }
  if (activeMenuKey === 'dealer-support' || activeMenuKey === 'dealer_support') {
    return <SalesDealerSupportPage />;
  }
  if (activeMenuKey === 'partners') {
    return <SalesPartnersPage />;
  }
  if (activeMenuKey === 'customers') {
    return <SalesCustomersPage />;
  }
  if (activeMenuKey === 'routes' || activeMenuKey === 'sales-routes' || activeMenuKey === 'route-management') {
    return <SalesRoutesPage />;
  }
  if (activeMenuKey === 'dealers') {
    return <MarketingDealersPage />;
  }
  if (activeMenuKey === 'events') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-slate-50/50 h-full">
        <div className="max-w-md bg-white rounded-2xl border border-slate-200 p-8 shadow-sm flex flex-col items-center gap-3">
          <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600">
            <i className="bi bi-lock-fill text-2xl" />
          </div>
          <h3 className="text-base font-extrabold text-slate-900 m-0">
            Chức năng Sự kiện tạm khóa
          </h3>
          <p className="text-xs text-slate-500 leading-relaxed m-0">
            Phân hệ Quản lý Sự kiện hiện tại chưa đưa vào sử dụng trong quy trình vận hành. Vui lòng chuyển sang phân hệ <b>Đại lý</b> hoặc <b>Lập kế hoạch</b>.
          </p>
          <button
            type="button"
            onClick={() => setActiveMenuKey('dealers')}
            className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-all cursor-pointer border-0"
          >
            <i className="bi bi-shop" />
            <span>Chuyển sang Quản trị Đại lý</span>
          </button>
        </div>
      </div>
    );
  }
  if (activeMenuKey === 'pricing') {
    return <SalesPricingPage />;
  }
  if (activeMenuKey === 'sales_plan' || (activeMenuKey === 'plan' && activeDeptCode === 'sales')) {
    return <SalesPlanPage />;
  }
  if (activeMenuKey === 'business-results') {
    return <SalesBusinessResultsPage />;
  }
  if (
    activeMenuKey === 'sales-reports' ||
    activeMenuKey === 'sales-report' ||
    activeMenuKey === 'bao-cao-ban-hang'
  ) {
    return <SalesReportPage />;
  }
  if (activeMenuKey === 'internal-reports') {
    return <SalesInternalReportsPage />;
  }
  if (activeMenuKey === 'inventory') {
    return <SalesInventoryPage />;
  }
  if (activeMenuKey === 'orders' || activeMenuKey === 'sale_orders') {
    return <SalesOrdersPage />;
  }

  // Khi người dùng chọn chức năng Quản lý hồ sơ nhân viên
  if (activeMenuKey === 'employees') {
    return <EmployeesPage />;
  }

  // Khi người dùng chọn chức năng Tuyển dụng và đào tạo (chuẩn client-skydoor)
  if (activeMenuKey === 'recruitment' || activeMenuKey === 'interviews') {
    return <RecruitmentPage />;
  }
  if (activeMenuKey === 'probation') {
    return <ProbationPage />;
  }
  if (activeMenuKey === 'training') {
    return <TrainingPage />;
  }

  // Khi người dùng chọn chức năng Sản phẩm (chuẩn client-seajong)
  if (activeMenuKey === 'products' || activeMenuKey === 'product') {
    return <MarketingProductsPage />;
  }

  // Khi người dùng chọn chức năng Nhận diện thương hiệu (chuẩn client-seajong)
  if (activeMenuKey === 'brand' || activeMenuKey === 'brand-identity') {
    return <BrandIdentityPage />;
  }

  // Khi người dùng chọn chức năng Theo dõi đối thủ (chuẩn client-seajong)
  if (activeMenuKey === 'competitors' || activeMenuKey === 'competitor' || activeMenuKey === 'market_competitors') {
    return <MarketingCompetitorsPage />;
  }

  // Khi người dùng chọn chức năng Phân tích thị trường (chuẩn client-seajong)
  if (activeMenuKey === 'market-analysis' || activeMenuKey === 'market_analysis' || activeMenuKey === 'marketAnalysis') {
    return <MarketingMarketAnalysisPage />;
  }

  // Khi người dùng chọn chức năng Lập kế hoạch Marketing (chuẩn client-seajong)
  if (activeMenuKey === 'mkt_plan' || activeMenuKey === 'marketing-plan' || activeMenuKey === 'planing-1111') {
    return <MarketingPlanPage />;
  }

  // Khi người dùng chọn chức năng Phê duyệt tài liệu / Trung tâm phê duyệt (chuẩn client-skydoor)
  if (activeMenuKey === 'approvals' || activeMenuKey === 'requests_approvals' || activeMenuKey === 'hr_requests_approvals') {
    return <DocumentApprovalPage />;
  }

  // Khi người dùng chọn chức năng Quản lý danh mục hệ thống (chuẩn client-skydoor kết nối DB thực tế)
  if (activeMenuKey === 'categories' || activeMenuKey === 'system_categories' || activeMenuKey === 'danh-muc') {
    return <CategoryManagementPage />;
  }

  // Khi người dùng chọn chức năng Nội quy lao động (chuẩn client-skydoor kết nối DB thực tế)
  if (activeMenuKey === 'labor-policy' || activeMenuKey === 'labor-rules' || activeMenuKey === 'labor_policy') {
    return <LaborRulesPage />;
  }

  // Khi người dùng chọn chức năng Phân quyền người dùng (chuẩn client-seajong kết nối DB thực tế)
  if (activeMenuKey === 'users' || activeMenuKey === 'user-auth' || activeMenuKey === 'permissions' || activeMenuKey === 'user_auth') {
    return <UserAuthManagementPage />;
  }

  // Khi người dùng chọn chức năng Lập kế hoạch của Ban Giám đốc (chuẩn client-seajong kết nối DB thực tế)
  if (
    (activeMenuKey === 'plan' && (activeDeptCode === 'board' || !activeDeptCode)) ||
    activeMenuKey === 'board_plan' ||
    activeMenuKey === 'director-plan' ||
    activeMenuKey === 'master-plan'
  ) {
    return <DirectorPlanPage />;
  }



  // Khi người dùng chọn chức năng Quản trị công việc (chuẩn client-skydoor với biểu đồ Gantt & danh sách nhiệm vụ)
  if (
    activeMenuKey === 'tasks' ||
    activeMenuKey === 'task-management' ||
    activeMenuKey === 'work-management' ||
    activeMenuKey === 'task'
  ) {
    // Ban Giám đốc (BOM / Board / Director) có quyền theo dõi công việc của toàn bộ các phòng ban, xưởng sản xuất
    const targetDept = (!activeDeptCode || activeDeptCode === 'bom' || activeDeptCode === 'board' || activeDeptCode === 'director')
      ? 'all'
      : activeDeptCode;
    return <TaskManagementPage department={targetDept} />;
  }

  // Khi người dùng chọn Danh sách công việc cá nhân (chuẩn client-skydoor với MyTasksView)
  if (
    activeMenuKey === 'my_tasks' ||
    activeMenuKey === 'my-tasks' ||
    activeMenuKey === 'personal-tasks'
  ) {
    return <MyTasksPage user={user} />;
  }

  // Khi người dùng chọn Tổng hợp công và tính lương của bộ phận Nhân sự (chuẩn client-seajong kết nối bộ máy yêu cầu cá nhân)
  if (
    activeMenuKey === 'attendance-payroll' ||
    activeMenuKey === 'payroll'
  ) {
    return <AttendancePayrollPage />;
  }

  // Khi người dùng chọn Bảo hiểm của bộ phận Nhân sự
  if (
    activeMenuKey === 'insurance' ||
    activeMenuKey === 'social-insurance' ||
    activeMenuKey === 'bhxh'
  ) {
    return <InsurancePage />;
  }

  // Khi người dùng chọn Văn phòng phẩm và dụng cụ của bộ phận Nhân sự
  if (
    activeMenuKey === 'stationery' ||
    activeMenuKey === 'stationery-tools' ||
    activeMenuKey === 'van-phong-pham'
  ) {
    return <StationeryToolsPage />;
  }

  // Khi người dùng chọn Điều chỉnh thu nhập & Thưởng KPI
  if (
    activeMenuKey === 'salary-adjustments' ||
    activeMenuKey === 'salary_adjustments' ||
    activeMenuKey === 'dieu-chinh-thu-nhap'
  ) {
    return <SalaryAdjustmentsPage />;
  }

  // Khi người dùng chọn Điều chuyển và đề bạt
  if (
    activeMenuKey === 'promotions' ||
    activeMenuKey === 'transfers' ||
    activeMenuKey === 'dieu-chuyen-de-bat'
  ) {
    return <PromotionsPage />;
  }

  // Khi người dùng chọn Sa thải và thôi việc
  if (
    activeMenuKey === 'terminations' ||
    activeMenuKey === 'resignations' ||
    activeMenuKey === 'sa-thai-thoi-viec'
  ) {
    return <TerminationsPage />;
  }

  // Khi người dùng chọn Chấm công cá nhân
  if (
    activeMenuKey === 'my_attendance' ||
    activeMenuKey === 'my-attendance' ||
    activeMenuKey === 'attendance'
  ) {
    return <MyAttendancePage />;
  }

  // Khi người dùng chọn Yêu cầu cá nhân (chuẩn client-skydoor với MyRequestsView)
  if (
    activeMenuKey === 'my_requests' ||
    activeMenuKey === 'my-requests' ||
    activeMenuKey === 'requests'
  ) {
    return <MyRequestsPage />;
  }

  // Khi người dùng chọn bất kỳ chức năng con nào từ Sidebar
  if (activeMenuKey && activeMenuKey !== 'overview') {
    return <FeatureDetailView menuKey={activeMenuKey} deptCode={activeDeptCode} />;
  }

  // Khi ở màn hình Tổng quan
  if (activeDeptCode === 'board') {
    return <BoardPage />;
  }

  return <DepartmentPage deptCode={activeDeptCode} />;
};

export const DashboardView: React.FC = () => (
  <Suspense fallback={<PageSuspenseFallback />}>
    <DashboardViewContent />
  </Suspense>
);

export default DashboardView;
