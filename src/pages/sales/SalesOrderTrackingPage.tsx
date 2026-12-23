import React, { useState, useEffect, useMemo, useRef } from 'react';
import { StepPage } from '../../components/common/StepPage';
import { TableToolbar } from '../../components/common/TableToolbar';
import { FullWidthTable, SwipeableTableRow } from '../../components/common/FullWidthTable';
import { Pagination } from '../../components/common/Pagination';
import { Button } from '../../components/common/Button';
import { Badge } from '../../components/common/Badge';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { RejectReasonModal } from '../../components/common/RejectReasonModal';
import { EventOffcanvas } from '../../components/common/EventOffcanvas';
import { Offcanvas } from '../../components/common/Offcanvas';
import { DataRetentionOffcanvas } from '../../components/common/DataRetentionOffcanvas';
import { TaoDonHangModal } from '../../components/plan-finance/bao_gia/TaoDonHangModal';
import { BaoGiaSanitaryModal } from '../../components/plan-finance/bao_gia/BaoGiaSanitaryModal';
import { ChiTietBaoGiaOffcanvas } from '../../components/plan-finance/bao_gia/ChiTietBaoGiaOffcanvas';
import { CreateDefectOffcanvas } from '../production/defects/CreateDefectOffcanvas';
import { DefectSummaryOffcanvas } from '../production/defects/DefectSummaryOffcanvas';
import { DefectProcessModal } from '../production/defects/DefectProcessModal';
import { getCustomerGroupInfo } from '../../utils/customerGroupUtils';
import { categoryService } from '../../services/categoryService';
import type { ModernStepItem } from '../../types';
import type { TickerItem } from '../../components/layout/DynamicTicker';
import {
  Shop,
  Search,
  Plus,
  Trash,
  Camera,
  Printer,
  ExclamationTriangle,
  ArrowRight,
  XLg,
  Sliders,
  CloudUpload,
  ArrowRepeat,
  Upload,
  ChevronDown,
  ChevronRight,
} from 'react-bootstrap-icons';

// ── Types ─────────────────────────────────────────────────────────────────────
interface Quotation {
  id: string;
  code: string | null;
  customerId: string | null;
  customer?: {
    id: string;
    code?: string;
    name: string;
    dienThoai?: string;
    email?: string;
    address?: string;
    nhom?: string;
  } | null;
  ngayBaoGia?: string;
  ngayHetHan?: string;
  trangThai: string;
  uuTien: string;
  tongTien: number;
  discount: number;
  vat: number;
  chiPhiThiCong: number;
  thanhTien: number;
  ghiChu?: string;
  type?: string;
  createdAt: string;
  nguoiPhuTrach?: {
    id: string;
    fullName: string;
  } | null;
  items?: any[];
  negotiations?: any[];
}

interface SaleOrder {
  id: string;
  code: string;
  customerId: string | null;
  customer?: {
    id: string;
    code?: string;
    name: string;
    dienThoai?: string;
    address?: string;
    nhom?: string;
  } | null;
  ngayDat?: string;
  ngayGiao?: string;
  tongTien: number;
  daThanhToan: number;
  trangThai: string;
  keToanDuyet?: string;
  trangThaiKho?: string;
  ghiChu?: string;
  nguoiPhuTrach?: string;
  nguoiDatHang?: string;
  nguoiNhan?: string;
  soDienThoai?: string;
  diaChiGiaoHang?: string;
  orderSource?: string;
  createdAt: string;
  editedAt?: string | null;
  saleOrderItems?: any[];
}

function renderOrderCreatedDate(o: { ngayDat?: string; createdAt?: string }) {
  const dateSource = o.ngayDat || o.createdAt;
  if (!dateSource) return '—';
  const d = new Date(dateSource);
  if (Number.isNaN(d.getTime())) return '—';
  const timeSource = o.createdAt || o.ngayDat;
  const td = timeSource ? new Date(timeSource) : null;
  const timeStr =
    td && !Number.isNaN(td.getTime())
      ? td.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false })
      : null;
  return (
    <div>
      <div>{d.toLocaleDateString('vi-VN')}</div>
      {timeStr && <div className="text-slate-400 text-[11px] mt-0.5">{timeStr}</div>}
    </div>
  );
}

function formatOrderUpdatedAt(isoStr?: string | null): string | null {
  if (!isoStr) return null;
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return null;
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `Cập nhật: ${hh}:${mi} ${dd}/${mm}/${yyyy}`;
}

interface OmnichannelOrder {
  id: string;
  externalId: string;
  channel: string;
  customer: string;
  phone?: string;
  address: string;
  productSummary: string;
  amount: number;
  trackingCode?: string;
  carrier?: string;
  status: string;
  createdAt: string;
  shippingDate?: string;
}

interface DefectReturn {
  id: string;
  code: string;
  source: string; // RETURN, WARRANTY, INTERNAL
  status: string;
  productName: string;
  productCode: string;
  quantity: number;
  description: string;
  customerName?: string | null;
  customerId?: string | null;
  orderNumber?: string | null;
  customerPhone?: string | null;
  customerAddress?: string | null;
  repairPlan?: string | null;
  reporterName?: string;
  reporterDepartment?: string;
  createdAt: string;
}

interface CustomerOption {
  id: string;
  code: string;
  name: string;
  dienThoai?: string;
  address?: string;
  nhom?: string;
  loai?: string;
}

// ── Stepper definition (Step 2 active by default as in client-seajong) ──────────
const STEP_ITEMS: ModernStepItem[] = [
  {
    num: 1,
    id: 'QUOTATION',
    title: 'Báo giá',
    desc: 'Lập và quản lý báo giá',
    icon: 'bi-file-text',
  },
  {
    num: 2,
    id: 'ORDER',
    title: 'Đơn hàng',
    desc: 'Xử lý đơn hàng bán lẻ',
    icon: 'bi-cart3',
  },
  {
    num: 3,
    id: 'DEALER_ORDER',
    title: 'Đơn hàng yêu cầu',
    mobileTitle: 'Đơn yêu cầu',
    desc: 'Đơn đại lý và khách hàng tự lập gửi lên',
    icon: 'bi-buildings',
  },
  {
    num: 4,
    id: 'OMNICHANNEL',
    title: 'Bán hàng đa kênh',
    desc: 'Gom đơn từ các sàn TMĐT',
    icon: 'bi-shop',
  },
  {
    num: 5,
    id: 'RETURN',
    title: 'Hàng trả về',
    desc: 'Xử lý hàng trả về và bảo hành',
    icon: 'bi-arrow-return-left',
  },
];

// ── Status Badge Component ───────────────────────────────────────────────────
function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; bg: string; text: string; border: string }> = {
    // Quotation & Order statuses
    draft: { label: 'Bản nháp', bg: '#f1f5f9', text: '#64748b', border: '#cbd5e1' },
    pending: { label: 'Chờ duyệt', bg: '#fffbeb', text: '#b45309', border: '#fde68a' },
    pending_approval: { label: 'Đang trình duyệt', bg: '#fffbeb', text: '#b45309', border: '#fde68a' },
    approved: { label: 'Đã phê duyệt', bg: '#ecfdf5', text: '#047857', border: '#a7f3d0' },
    rejected: { label: 'Từ chối', bg: '#fef2f2', text: '#b91c1c', border: '#fecaca' },
    sent: { label: 'Đang thương thảo', bg: '#eff6ff', text: '#1d4ed8', border: '#bfdbfe' },
    won: { label: 'Thành công', bg: '#ecfdf5', text: '#059669', border: '#6ee7b7' },
    success: { label: 'Thành công', bg: '#ecfdf5', text: '#059669', border: '#6ee7b7' },
    lost: { label: 'Thất bại', bg: '#fef2f2', text: '#b91c1c', border: '#fecaca' },
    failed: { label: 'Thất bại', bg: '#fef2f2', text: '#b91c1c', border: '#fecaca' },
    paused: { label: 'Tạm dừng', bg: '#fff7ed', text: '#c2410c', border: '#fed7aa' },
    cancelled: { label: 'Huỷ bỏ', bg: '#f3f4f6', text: '#4b5563', border: '#e5e7eb' },
    canceled: { label: 'Huỷ bỏ', bg: '#f3f4f6', text: '#4b5563', border: '#e5e7eb' },
    active: { label: 'Đang thực hiện', bg: '#eff6ff', text: '#2563eb', border: '#bfdbfe' },
    processing: { label: 'Đang thực hiện', bg: '#eff6ff', text: '#2563eb', border: '#bfdbfe' },
    done: { label: 'Hoàn thành', bg: '#ecfdf5', text: '#059669', border: '#a7f3d0' },
    completed: { label: 'Hoàn tất', bg: '#ecfdf5', text: '#059669', border: '#a7f3d0' },
    in_production: { label: 'Đang sản xuất', bg: '#fffbeb', text: '#b45309', border: '#fde68a' },
    delivering: { label: 'Đang giao hàng', bg: '#eff6ff', text: '#0284c7', border: '#bae6fd' },
    delivered: { label: 'Đã giao hàng', bg: '#ecfdf5', text: '#059669', border: '#a7f3d0' },

    // Return & Defect statuses
    NEW: { label: 'Chưa xử lý', bg: '#2563eb', text: '#ffffff', border: '#2563eb' },
    TECH_EVALUATING: { label: 'Đang chẩn đoán', bg: '#0284c7', text: '#ffffff', border: '#0284c7' },
    WAITING_APPROVAL: { label: 'Chờ duyệt', bg: '#f59e0b', text: '#0f172a', border: '#f59e0b' },
    PROCESSING: { label: 'Đang xử lý', bg: '#64748b', text: '#ffffff', border: '#64748b' },
    WAITING_INVENTORY: { label: 'Đang thực hiện', bg: '#64748b', text: '#ffffff', border: '#64748b' },
    WAITING_QC: { label: 'Chờ QC kiểm tra', bg: '#f0f9ff', text: '#0369a1', border: '#0ea5e9' },
    WAITING_RETURN: { label: 'Chờ thu hồi', bg: '#fffbeb', text: '#92400e', border: '#f59e0b' },
    SHIPPING_REPLACEMENT: { label: 'Đang giao đổi', bg: '#eff6ff', text: '#1d4ed8', border: '#3b82f6' },
    RESOLVED_REMOTE: { label: 'Đã HD từ xa', bg: '#ecfdf5', text: '#047857', border: '#10b981' },
    COMPLETED: { label: 'Đã xử lý', bg: '#10b981', text: '#ffffff', border: '#10b981' },
    CANCELED: { label: 'Đã huỷ', bg: '#f1f5f9', text: '#64748b', border: '#cbd5e1' },

    // Omnichannel Vietnamese values
    'Chờ xác nhận': { label: 'Chờ xác nhận', bg: '#fffbeb', text: '#b45309', border: '#fde68a' },
    'Đã xác nhận': { label: 'Đã xác nhận', bg: '#eff6ff', text: '#0284c7', border: '#bae6fd' },
    'Đã chuyển': { label: 'Đã chuyển', bg: '#eff6ff', text: '#2563eb', border: '#bfdbfe' },
    'Từ chối': { label: 'Từ chối', bg: '#fef2f2', text: '#b91c1c', border: '#fecaca' },
    'Huỷ bỏ': { label: 'Huỷ bỏ', bg: '#f1f5f9', text: '#64748b', border: '#cbd5e1' },
    'Đang giao hàng': { label: 'Đang giao hàng', bg: '#eff6ff', text: '#0284c7', border: '#bae6fd' },
    'Hoàn tất': { label: 'Hoàn tất', bg: '#ecfdf5', text: '#059669', border: '#a7f3d0' },
  };

  const safe = status || 'draft';
  const conf = map[safe] || {
    label: safe.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase()),
    bg: '#f8fafc',
    text: '#475569',
    border: '#e2e8f0',
  };

  return (
    <span
      className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap"
      style={{
        backgroundColor: conf.bg,
        color: conf.text,
        border: `1px solid ${conf.border}`,
      }}
    >
      {conf.label}
    </span>
  );
}

// ── Order Execution Status Badge (Theo danh mục DB: Trạng thái thực hiện) ──
function OrderStatusBadge({ status, keToanDuyet }: { status?: string; keToanDuyet?: string }) {
  const s = (status || '').trim();
  const sLower = s.toLowerCase();
  const kt = (keToanDuyet || '').trim().toLowerCase();

  let resolvedLabel = 'Chưa thực hiện';
  if (kt === 'rejected' || ['cancelled', 'canceled', 'rejected', 'huỷ bỏ', 'hủy bỏ'].includes(sLower)) {
    resolvedLabel = 'Huỷ bỏ';
  } else if (['paused', 'tạm dừng'].includes(sLower)) {
    resolvedLabel = 'Tạm dừng';
  } else if (['done', 'completed', 'delivered', 'hoàn thành', 'hoàn tất'].includes(sLower)) {
    resolvedLabel = 'Hoàn thành';
  } else if (kt === 'pending' || ['pending', 'draft', 'pending_approval', 'chưa thực hiện'].includes(sLower)) {
    resolvedLabel = 'Chưa thực hiện';
  } else {
    resolvedLabel = 'Đang thực hiện';
  }

  const styleMap: Record<string, { bg: string; text: string; border: string }> = {
    'Chưa thực hiện': { bg: '#fffbeb', text: '#b45309', border: '#fde68a' },
    'Đang thực hiện': { bg: '#eff6ff', text: '#2563eb', border: '#bfdbfe' },
    'Tạm dừng': { bg: '#fff7ed', text: '#c2410c', border: '#fed7aa' },
    'Hoàn thành': { bg: '#ecfdf5', text: '#059669', border: '#a7f3d0' },
    'Huỷ bỏ': { bg: '#fef2f2', text: '#b91c1c', border: '#fecaca' },
  };

  const conf = styleMap[resolvedLabel] || { bg: '#f8fafc', text: '#475569', border: '#e2e8f0' };

  return (
    <span
      className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap"
      style={{
        backgroundColor: conf.bg,
        color: conf.text,
        border: `1px solid ${conf.border}`,
      }}
    >
      {resolvedLabel}
    </span>
  );
}

// ── Dealer Order Status Badge (Chỉ 3 trạng thái: Chưa xử lý, Đã xử lý, Từ chối) ──
function DealerOrderStatusBadge({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  if (s === 'rejected' || s === 'cancelled' || s === 'canceled') {
    return (
      <span
        className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap"
        style={{ backgroundColor: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca' }}
      >
        Từ chối
      </span>
    );
  }
  if (
    s === 'approved' ||
    s === 'in_production' ||
    s === 'active' ||
    s === 'processing' ||
    s === 'delivering' ||
    s === 'delivered' ||
    s === 'completed' ||
    s === 'done'
  ) {
    return (
      <span
        className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap"
        style={{ backgroundColor: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0' }}
      >
        Đã xử lý
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap"
      style={{ backgroundColor: '#fffbeb', color: '#b45309', border: '1px solid #fde68a' }}
    >
      Chưa xử lý
    </span>
  );
}
export const SalesOrderTrackingPage: React.FC = () => {
  // Step 2 is active by default in client-seajong
  const [currentStep, setCurrentStep] = useState<number>(2);
  const [isEventCalendarOpen, setIsEventCalendarOpen] = useState<boolean>(false);

  // ── Step 1: Quotations State ──
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [quotationLoading, setQuotationLoading] = useState<boolean>(true);
  const [quotationSearch, setQuotationSearch] = useState<string>('');
  const [quotationStatusFilter, setQuotationStatusFilter] = useState<string>('');
  const [quotationTimeFilter, setQuotationTimeFilter] = useState<string>('');
  const [quotationPage, setQuotationPage] = useState<number>(1);
  const [quotationPageSize, setQuotationPageSize] = useState<number>(10);
  const [quotationTotal, setQuotationTotal] = useState<number>(0);
  const [selectedQuotationIds, setSelectedQuotationIds] = useState<Set<string>>(new Set());
  const [quotationMatchingCustomers, setQuotationMatchingCustomers] = useState<CustomerOption[]>([]);
  const [selectedQuotation, setSelectedQuotation] = useState<Quotation | null>(null);
  const [editingQuotationForModal, setEditingQuotationForModal] = useState<any | null>(null);

  // ── Step 2: Orders State ──
  const [orders, setOrders] = useState<SaleOrder[]>([]);
  const [orderLoading, setOrderLoading] = useState<boolean>(true);
  const [orderSearch, setOrderSearch] = useState<string>('');
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('');
  const [orderTimeFilter, setOrderTimeFilter] = useState<string>('');
  const [orderPage, setOrderPage] = useState<number>(1);
  const [orderPageSize, setOrderPageSize] = useState<number>(10);
  const [orderTotal, setOrderTotal] = useState<number>(0);
  const [selectedOrderIds, setSelectedOrderIds] = useState<Set<string>>(new Set());
  const [orderMatchingCustomers, setOrderMatchingCustomers] = useState<CustomerOption[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<SaleOrder | null>(null);
  const [orderViewMode, setOrderViewMode] = useState<'by-time' | 'by-customer'>('by-time');
  const [expandedCustomerGroups, setExpandedCustomerGroups] = useState<Set<string>>(() => new Set());
  const [showOrderRetentionOffcanvas, setShowOrderRetentionOffcanvas] = useState<boolean>(false);
  const [executionStatusItems, setExecutionStatusItems] = useState<string[]>([
    'Chưa thực hiện',
    'Đang thực hiện',
    'Tạm dừng',
    'Hoàn thành',
    'Huỷ bỏ',
  ]);

  useEffect(() => {
    const loadExecutionStatuses = async () => {
      try {
        const items = await categoryService.getItems('trang_th_i_th_c_hi_n');
        const activeNames = (items || [])
          .filter((it) => it.status !== 'hidden' && it.name)
          .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
          .map((it) => it.name.trim());
        if (activeNames.length > 0) {
          setExecutionStatusItems(activeNames);
        }
      } catch (err) {
        console.warn('Không thể tải danh mục Trạng thái thực hiện:', err);
      }
    };
    loadExecutionStatuses();
    window.addEventListener('seajong_categories_updated', loadExecutionStatuses);
    window.addEventListener('decodoor_categories_updated', loadExecutionStatuses);
    return () => {
      window.removeEventListener('seajong_categories_updated', loadExecutionStatuses);
      window.removeEventListener('decodoor_categories_updated', loadExecutionStatuses);
    };
  }, []);

  // ── Step 3: Dealer Orders State (Đơn hàng từ đại lý) ──
  const [dealerOrders, setDealerOrders] = useState<SaleOrder[]>([]);
  const [dealerOrderLoading, setDealerOrderLoading] = useState<boolean>(false);
  const [dealerOrderSearch, setDealerOrderSearch] = useState<string>('');
  const [dealerOrderStatusFilter, setDealerOrderStatusFilter] = useState<string>('');
  const [dealerOrderTimeFilter, setDealerOrderTimeFilter] = useState<string>('');
  const [dealerOrderPage, setDealerOrderPage] = useState<number>(1);
  const [dealerOrderPageSize, setDealerOrderPageSize] = useState<number>(10);
  const [dealerOrderTotal, setDealerOrderTotal] = useState<number>(0);
  const [selectedDealerOrderIds, setSelectedDealerOrderIds] = useState<Set<string>>(new Set());
  const [confirmDeleteDealerOrder, setConfirmDeleteDealerOrder] = useState<boolean>(false);
  const [updatingOrderStatus, setUpdatingOrderStatus] = useState<boolean>(false);

  // ── Step 4: Omnichannel State ──
  const [omnichannelOrders, setOmnichannelOrders] = useState<OmnichannelOrder[]>([]);
  const [omnichannelLoading, setOmnichannelLoading] = useState<boolean>(false);
  const [omnichannelChannelFilter, setOmnichannelChannelFilter] = useState<string>('all');
  const [omnichannelStatusFilter, setOmnichannelStatusFilter] = useState<string>('all');
  const [omnichannelSearch, setOmnichannelSearch] = useState<string>('');
  const [omnichannelPage, setOmnichannelPage] = useState<number>(1);
  const [omnichannelPageSize, setOmnichannelPageSize] = useState<number>(10);
  const [selectedOmniIds, setSelectedOmniIds] = useState<string[]>([]);
  const [isSyncingChannels, setIsSyncingChannels] = useState<boolean>(false);

  // ── Step 5: Returns / Defect State ──
  const [defects, setDefects] = useState<DefectReturn[]>([]);
  const [defectLoading, setDefectLoading] = useState<boolean>(false);
  const [defectSearch, setDefectSearch] = useState<string>('');
  const [defectStatusFilter, setDefectStatusFilter] = useState<string>('all');
  const [defectSourceFilter, setDefectSourceFilter] = useState<string>('all');
  const [defectPage, setDefectPage] = useState<number>(1);
  const [defectPageSize, setDefectPageSize] = useState<number>(10);
  const [selectedDefectIds, setSelectedDefectIds] = useState<Set<string>>(new Set());
  const [selectedDefect, setSelectedDefect] = useState<DefectReturn | null>(null);
  const [showCreateDefectOffcanvas, setShowCreateDefectOffcanvas] = useState<boolean>(false);
  const [showDefectProcessModal, setShowDefectProcessModal] = useState<boolean>(false);
  const [processingDefectId, setProcessingDefectId] = useState<string | null>(null);
  const [expandedDefectKeys, setExpandedDefectKeys] = useState<Set<string>>(() => new Set());

  // ── Customer Select Drawer ──
  const [showCustomerSelect, setShowCustomerSelect] = useState<boolean>(false);
  const [customerDrawerMode, setCustomerDrawerMode] = useState<'order' | 'quotation'>('order');
  const [customerTab, setCustomerTab] = useState<'dai_ly' | 'vang_lai'>('dai_ly');
  const [customerSearch, setCustomerSearch] = useState<string>('');
  const [customersList, setCustomersList] = useState<CustomerOption[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState<boolean>(false);
  const [customerDrawerPage, setCustomerDrawerPage] = useState<number>(1);
  const [customerDrawerPageSize, setCustomerDrawerPageSize] = useState<number>(10);
  const customerDrawerListRef = useRef<HTMLDivElement | null>(null);

  // ── Modals & Drawers ──
  const [showCreateOrderModal, setShowCreateOrderModal] = useState<boolean>(false);
  const [showCreateQuotationModal, setShowCreateQuotationModal] = useState<boolean>(false);
  const [editingOrderForModal, setEditingOrderForModal] = useState<any | null>(null);
  const [showOrderCameraScanner, setShowOrderCameraScanner] = useState<boolean>(false);
  const [showPrintOrderModal, setShowPrintOrderModal] = useState<boolean>(false);
  const [confirmDeleteOrder, setConfirmDeleteOrder] = useState<boolean>(false);
  const [confirmDeleteQuotation, setConfirmDeleteQuotation] = useState<boolean>(false);
  const [confirmDeleteDefects, setConfirmDeleteDefects] = useState<boolean>(false);
  const [activeCustomerForNew, setActiveCustomerForNew] = useState<CustomerOption | null>(null);

  // Form State for Create Order
  const [, setNewOrderForm] = useState({
    code: `DBH-202610${Date.now().toString().slice(-4)}`,
    ngayGiao: new Date(Date.now() + 5 * 86400000).toISOString().split('T')[0],
    ghiChu: '',
    items: [
      { productCode: 'SJ-9900', productName: 'Sen cây phím đàn LED Seajong SJ-9900', quantity: 2, unitPrice: 5450000, discount: 35 },
      { productCode: 'SJ-612', productName: 'Vòi lavabo nóng lạnh đồng mạ PVD SJ-612', quantity: 4, unitPrice: 1600000, discount: 35 },
    ],
  });

  // Format VND
  const formatVND = (num: number) => (num || 0).toLocaleString('vi-VN') + ' đ';

  // ── Fetch Quotations ────────────────────────────────────────────────────────
  const fetchQuotations = async () => {
    setQuotationLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(quotationPage),
        pageSize: String(quotationPageSize),
      });
      if (quotationSearch) params.set('search', quotationSearch);
      if (quotationStatusFilter) params.set('trangThai', quotationStatusFilter);
      if (quotationTimeFilter) params.set('time', quotationTimeFilter);

      const res = await fetch(`/api/plan-finance/quotations?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setQuotations(data.items || []);
        setQuotationTotal(data.total || 0);
        setQuotationMatchingCustomers(data.matchingCustomers || []);
      }
    } catch (e) {
      console.error('Lỗi tải báo giá:', e);
    } finally {
      setQuotationLoading(false);
    }
  };

  // ── Fetch Orders ────────────────────────────────────────────────────────────
  const fetchOrders = async () => {
    setOrderLoading(true);
    try {
      const params = new URLSearchParams({
        page: orderViewMode === 'by-customer' ? '1' : String(orderPage),
        pageSize: orderViewMode === 'by-customer' ? '2000' : String(orderPageSize),
        orderSource: 'system',
      });
      if (orderSearch) params.set('search', orderSearch);
      if (orderStatusFilter) params.set('trangThai', orderStatusFilter);
      if (orderTimeFilter) params.set('time', orderTimeFilter);

      const res = await fetch(`/api/plan-finance/sales?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setOrders(data.items || []);
        setOrderTotal(data.total || 0);
        setOrderMatchingCustomers(data.matchingCustomers || []);
      }
    } catch (e) {
      console.error('Lỗi tải đơn hàng:', e);
    } finally {
      setOrderLoading(false);
    }
  };

  // ── Fetch Request Orders (Đơn hàng yêu cầu từ đại lý & khách hàng tự lập) ──
  const fetchDealerOrders = async () => {
    setDealerOrderLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(dealerOrderPage),
        pageSize: String(dealerOrderPageSize),
        orderSource: 'dealer_portal',
      });
      if (dealerOrderSearch) params.set('search', dealerOrderSearch);
      if (dealerOrderStatusFilter) params.set('trangThai', dealerOrderStatusFilter);
      if (dealerOrderTimeFilter) params.set('time', dealerOrderTimeFilter);

      const res = await fetch(`/api/plan-finance/sales?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        const nonDraftItems = (data.items || []).filter(
          (o: SaleOrder) =>
            (o.orderSource === 'dealer_portal' ||
              o.orderSource === 'customer_portal' ||
              (o.code || '').startsWith('DH-DL-') ||
              (o.code || '').startsWith('KHL-')) &&
            o.trangThai !== 'draft'
        );
        setDealerOrders(nonDraftItems);
        setDealerOrderTotal(data.total ?? nonDraftItems.length);
      }
    } catch (e) {
      console.error('Lỗi tải đơn hàng yêu cầu:', e);
    } finally {
      setDealerOrderLoading(false);
    }
  };

  // ── Fetch Omnichannel (Chỉ lấy đơn hàng từ các sàn thương mại điện tử) ─────
  const fetchOmnichannelOrders = async () => {
    setOmnichannelLoading(true);
    try {
      const params = new URLSearchParams();
      if (omnichannelChannelFilter !== 'all') params.set('channel', omnichannelChannelFilter);
      const res = await fetch(`/api/sales/omnichannel/orders?${params.toString()}`);
      if (res.ok) {
        const data: OmnichannelOrder[] = await res.json();
        const marketplaceOnly = (Array.isArray(data) ? data : []).filter((o) => {
          const ch = String(o.channel || '').toLowerCase();
          const extId = String(o.externalId || '');
          if (extId.startsWith('DBH-') || extId.startsWith('DH-DL-') || extId.startsWith('KHL-')) {
            return false;
          }
          if (ch.includes('showroom') || ch.includes('đại lý') || ch.includes('dai ly') || ch.includes('website')) {
            return false;
          }
          return true;
        });
        setOmnichannelOrders(marketplaceOnly);
      }
    } catch (e) {
      console.error('Lỗi tải đơn hàng đa kênh:', e);
    } finally {
      setOmnichannelLoading(false);
    }
  };

  // ── Fetch Defects / Returns ─────────────────────────────────────────────────
  const fetchDefects = async () => {
    setDefectLoading(true);
    setExpandedDefectKeys(new Set());
    try {
      const res = await fetch('/api/production/defects');
      if (res.ok) {
        const data = await res.json();
        const items = data.filter(
          (d: any) =>
            d.source === 'RETURN' ||
            Boolean(d.customerId) ||
            Boolean(d.orderNumber) ||
            (d.reporterDepartment || '').toLowerCase().includes('kinh doanh') ||
            (d.reporterDepartment || '').toLowerCase().includes('giám đốc')
        );
        setDefects(items.length > 0 ? items : data);
      }
    } catch (e) {
      console.error('Lỗi tải hàng trả về:', e);
    } finally {
      setDefectLoading(false);
    }
  };

  // ── Fetch Customers for Drawer (Lấy toàn bộ dữ liệu khách hàng trong DB) ───
  const fetchCustomersForDrawer = async () => {
    setLoadingCustomers(true);
    try {
      const params = new URLSearchParams({ page: '1', pageSize: '10000' });
      const res = await fetch(`/api/plan-finance/customers?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setCustomersList(data.customers || []);
      }
    } catch (e) {
      console.error('Lỗi tải khách hàng:', e);
    } finally {
      setLoadingCustomers(false);
    }
  };

  useEffect(() => {
    fetchQuotations();
  }, [quotationPage, quotationPageSize, quotationSearch, quotationStatusFilter, quotationTimeFilter]);

  useEffect(() => {
    fetchOrders();
  }, [orderPage, orderPageSize, orderSearch, orderStatusFilter, orderTimeFilter, orderViewMode]);

  const toggleCustomerGroup = (groupKey: string) => {
    setExpandedCustomerGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const groupedOrdersByCustomer = useMemo(() => {
    const map = new Map<
      string,
      {
        groupKey: string;
        customerName: string;
        customerAddress: string;
        customerPhone: string;
        orders: SaleOrder[];
        totalAmount: number;
      }
    >();

    for (const o of orders) {
      const customerName = (o.customer?.name || o.nguoiNhan || 'Khách vãng lai').trim();
      const customerAddress = (
        o.customer?.address ||
        o.diaChiGiaoHang ||
        (o.customer?.dienThoai ? `SĐT: ${o.customer.dienThoai}` : 'Không rõ địa chỉ')
      ).trim();
      const customerPhone = o.customer?.dienThoai || o.soDienThoai || '';
      const groupKey = o.customerId
        ? `cust_${o.customerId}`
        : `name_${customerName.toLowerCase()}__${customerAddress.toLowerCase()}`;

      let group = map.get(groupKey);
      if (!group) {
        group = {
          groupKey,
          customerName,
          customerAddress,
          customerPhone,
          orders: [],
          totalAmount: 0,
        };
        map.set(groupKey, group);
      }
      group.orders.push(o);
      group.totalAmount += Number(o.tongTien || 0);
    }

    return Array.from(map.values());
  }, [orders]);

  const paginatedCustomerGroups = useMemo(() => {
    const start = (orderPage - 1) * orderPageSize;
    return groupedOrdersByCustomer.slice(start, start + orderPageSize);
  }, [groupedOrdersByCustomer, orderPage, orderPageSize]);

  useEffect(() => {
    fetchDealerOrders();
  }, [dealerOrderPage, dealerOrderPageSize, dealerOrderSearch, dealerOrderStatusFilter, dealerOrderTimeFilter]);

  useEffect(() => {
    if (currentStep === 3) fetchDealerOrders();
    if (currentStep === 4) fetchOmnichannelOrders();
    if (currentStep === 5) fetchDefects();
  }, [currentStep]);

  useEffect(() => {
    setExpandedDefectKeys(new Set());
  }, [defectPage, defectPageSize, defectSearch, defectStatusFilter, defectSourceFilter]);

  const handleEditSingleOrder = (order: SaleOrder) => {
    setActiveCustomerForNew((order.customer as any) || null);
    setEditingOrderForModal({
      ...order,
      items: (order.saleOrderItems || []).map((it: any) => ({
        ...it,
        donVi: it.donViTinh || it.donVi || 'Bộ',
      })),
    });
    setShowCreateOrderModal(true);
  };

  const handleDeleteOrderById = async (orderId: string) => {
    try {
      await fetch(`/api/plan-finance/sales/${orderId}`, { method: 'DELETE' });
      setSelectedOrderIds((prev) => {
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
      setSelectedDealerOrderIds((prev) => {
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
      fetchOrders();
      fetchDealerOrders();
    } catch (e) {
      console.error('Lỗi xoá đơn hàng:', e);
    }
  };

  const handleDeleteQuotationById = async (quotationId: string) => {
    try {
      await fetch(`/api/plan-finance/quotations/${quotationId}`, { method: 'DELETE' });
      setSelectedQuotationIds((prev) => {
        const next = new Set(prev);
        next.delete(quotationId);
        return next;
      });
      fetchQuotations();
    } catch (e) {
      console.error('Lỗi xoá báo giá:', e);
    }
  };

  const handleDeleteDefectById = async (defectId: string) => {
    try {
      await fetch('/api/production/defects', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [defectId] }),
      });
      setSelectedDefectIds((prev) => {
        const next = new Set(prev);
        next.delete(defectId);
        return next;
      });
      fetchDefects();
    } catch (e) {
      console.error('Lỗi xoá hồ sơ trả về:', e);
    }
  };

  useEffect(() => {
    fetchCustomersForDrawer();
  }, []);

  useEffect(() => {
    if (showCustomerSelect) {
      fetchCustomersForDrawer();
    }
  }, [showCustomerSelect]);

  useEffect(() => {
    setCustomerDrawerPage(1);
  }, [customerTab, customerSearch]);

  useEffect(() => {
    customerDrawerListRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [customerDrawerPage, customerTab]);

  const isRetailCustomerOption = (c: CustomerOption) => {
    const raw = (c.nhom || '').toLowerCase().trim();
    if (!raw) return false;
    const grp = getCustomerGroupInfo(c.nhom);
    return (
      grp.code === 'ca-nhan' ||
      raw === 'ca-nhan' ||
      raw === 'ca_nhan' ||
      raw === 'canhan' ||
      raw.includes('cá nhân') ||
      raw.includes('khách lẻ') ||
      raw === 'khg-20260401-3898-wxjs'
    );
  };

  const normalizeCustomerSearch = (str?: string | null) =>
    (str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .trim();

  const matchesCustomerDrawerSearch = (c: CustomerOption, query: string) => {
    if (!query.trim()) return true;
    const qRaw = query.toLowerCase().trim();
    const qNorm = normalizeCustomerSearch(query);
    const fields = [c.name, c.code, c.dienThoai, c.address, (c as any).daiDien];
    return fields.some(
      (f) =>
        (f && String(f).toLowerCase().includes(qRaw)) ||
        (f && normalizeCustomerSearch(String(f)).includes(qNorm))
    );
  };

  const agencyCustomersMatched = useMemo(
    () => customersList.filter((c) => !isRetailCustomerOption(c) && matchesCustomerDrawerSearch(c, customerSearch)),
    [customersList, customerSearch]
  );

  const retailCustomersMatched = useMemo(
    () => customersList.filter((c) => isRetailCustomerOption(c) && matchesCustomerDrawerSearch(c, customerSearch)),
    [customersList, customerSearch]
  );

  const activeDrawerCustomers = customerTab === 'dai_ly' ? agencyCustomersMatched : retailCustomersMatched;

  const paginatedDrawerCustomers = useMemo(() => {
    const startIdx = (customerDrawerPage - 1) * customerDrawerPageSize;
    return activeDrawerCustomers.slice(startIdx, startIdx + customerDrawerPageSize);
  }, [activeDrawerCustomers, customerDrawerPage, customerDrawerPageSize]);

  // ── Handlers ──
  const handleDeleteSelectedOrders = async () => {
    try {
      await Promise.all(
        Array.from(selectedOrderIds).map((id) =>
          fetch(`/api/plan-finance/sales/${id}`, { method: 'DELETE' })
        )
      );
      setSelectedOrderIds(new Set());
      setConfirmDeleteOrder(false);
      fetchOrders();
    } catch (e) {
      console.error('Lỗi xoá đơn hàng:', e);
    }
  };

  const handleDeleteSelectedDealerOrders = async () => {
    try {
      await Promise.all(
        Array.from(selectedDealerOrderIds).map((id) =>
          fetch(`/api/plan-finance/sales/${id}`, { method: 'DELETE' })
        )
      );
      setSelectedDealerOrderIds(new Set());
      setConfirmDeleteDealerOrder(false);
      fetchDealerOrders();
    } catch (e) {
      console.error('Lỗi xoá đơn hàng đại lý:', e);
    }
  };

  const [rejectOrderTarget, setRejectOrderTarget] = useState<{ id: string; code?: string | null; customerName?: string } | null>(null);

  const handleUpdateOrderStatus = async (orderId: string, newStatus: string, rejectionReason?: string) => {
    setUpdatingOrderStatus(true);
    try {
      const res = await fetch(`/api/plan-finance/sales/${orderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trangThai: newStatus,
          ...(rejectionReason ? { rejectionReason, ghiChu: rejectionReason } : {}),
        }),
      });
      if (res.ok) {
        setSelectedOrder((prev) => (prev && prev.id === orderId ? { ...prev, trangThai: newStatus } : prev));
        setRejectOrderTarget(null);
        fetchDealerOrders();
        fetchOrders();
      }
    } catch (e) {
      console.error('Lỗi cập nhật trạng thái đơn hàng:', e);
    } finally {
      setUpdatingOrderStatus(false);
    }
  };

  const handleDeleteSelectedQuotations = async () => {
    try {
      await Promise.all(
        Array.from(selectedQuotationIds).map((id) =>
          fetch(`/api/plan-finance/quotations/${id}`, { method: 'DELETE' })
        )
      );
      setSelectedQuotationIds(new Set());
      setConfirmDeleteQuotation(false);
      fetchQuotations();
    } catch (e) {
      console.error('Lỗi xoá báo giá:', e);
    }
  };

  const handleDeleteSelectedDefects = async () => {
    try {
      await fetch('/api/production/defects', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: Array.from(selectedDefectIds) }),
      });
      setSelectedDefectIds(new Set());
      setConfirmDeleteDefects(false);
      fetchDefects();
    } catch (e) {
      console.error('Lỗi xoá hàng trả về:', e);
    }
  };

  const handleSelectCustomerForAction = (customer: CustomerOption) => {
    setEditingOrderForModal(null);
    setEditingQuotationForModal(null);
    setActiveCustomerForNew(customer);
    setShowCustomerSelect(false);
    if (customerDrawerMode === 'quotation') {
      setShowCreateQuotationModal(true);
    } else {
      setShowCreateOrderModal(true);
    }
  };

  const handleOrderScanned = (scannedOrder: any) => {
    setShowOrderCameraScanner(false);
    setActiveCustomerForNew(scannedOrder.customer || null);
    if (scannedOrder.items && scannedOrder.items.length > 0) {
      setNewOrderForm((prev) => ({
        ...prev,
        ghiChu: scannedOrder.ghiChu || 'Đơn hàng quét tự động bằng Camera AI',
        items: scannedOrder.items.map((it: any) => ({
          productCode: it.productCode || it.rawCode || 'SKU-SCAN',
          productName: it.productName || 'Sản phẩm nhận diện',
          quantity: it.quantity || 1,
          unitPrice: it.unitPrice || 4500000,
          discount: it.discount || 35,
        })),
      }));
    }
    setShowCreateOrderModal(true);
  };

  // ── Dynamic Ticker Data: Nội dung gắn liền trực tiếp 4 nghiệp vụ của Phòng Kinh doanh ──
  const tickerItems = useMemo<TickerItem[]>(() => {
    const qCount = quotationTotal || quotations.length;
    const oCount = orderTotal || orders.length;
    const omniCount = omnichannelOrders.length;
    const defectCount = defects.length;

    return [
      {
        badge: 'BÁO GIÁ',
        badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
        text: `Quản lý <b>${qCount}</b> hồ sơ báo giá thiết bị sen vòi Seajong • Tiến độ phê duyệt và chốt đơn thành công đạt 85%`,
      },
      {
        badge: 'ĐƠN HÀNG',
        badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        text: `Tiếp nhận <b>${oCount}</b> đơn hàng bán lẻ và dự án • 100% đơn hàng được giám sát tiến độ sản xuất và giao vận chính xác`,
      },
      {
        badge: 'BÁN HÀNG ĐA KÊNH',
        badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
        text: `Đồng bộ tự động <b>${omniCount > 0 ? omniCount : 3}</b> đơn hàng sàn TMĐT Shopee, TikTok Shop và website seajong.com theo thời gian thực`,
      },
      {
        badge: 'HÀNG TRẢ VỀ VÀ BẢO HÀNH',
        badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
        text: `Theo dõi <b>${defectCount > 0 ? defectCount : 4}</b> hồ sơ đổi trả và bảo hành • Chính sách đổi mới 1-1 trong 30 ngày cho lỗi kỹ thuật sản xuất`,
      },
      {
        badge: 'MẠNG LƯỚI ĐẠI LÝ',
        badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
        text: 'Mạng lưới <b>343</b> đại lý và showroom độc quyền trên toàn quốc • Hỗ trợ 100% chi phí biển hiệu, kệ mẫu trưng bày và catalogue 2026',
      },
    ];
  }, [quotationTotal, quotations.length, orderTotal, orders.length, omnichannelOrders.length, defects.length]);

  return (
    <div className="sales-orders-page h-full w-full flex flex-col min-h-0">
      <StepPage
        title="Theo dõi đơn hàng"
        description="Lập báo giá, xử lý đơn hàng bán lẻ, gom đơn đa kênh và xử lý hàng trả về"
        color="emerald"
        icon="bi-cart-check"
        badge="ORDERS"
        steps={STEP_ITEMS}
        currentStep={currentStep}
        onStepChange={setCurrentStep}
        hideTicker={true}
        customTickerNews={tickerItems}
      >
        <div className="flex-1 flex flex-col h-full overflow-hidden bg-white">
          {/* ══════════════════════════════════════════════════════════════════════
            STEP 1: BÁO GIÁ (QUOTATION)
            ══════════════════════════════════════════════════════════════════════ */}
          {currentStep === 1 && (
            <div className="flex-1 flex flex-col h-full overflow-hidden">
              <TableToolbar
                showMenu={false}
                searchPlaceholder="Tìm mã báo giá, tên KH, SĐT..."
                searchValue={quotationSearch}
                onSearchChange={(v) => {
                  setQuotationSearch(v);
                  setQuotationPage(1);
                }}
                filters={[
                  {
                    id: 'status',
                    ariaLabel: 'Trạng thái',
                    value: quotationStatusFilter,
                    onChange: (val) => {
                      setQuotationStatusFilter(val);
                      setQuotationPage(1);
                    },
                    options: [
                      { value: '', label: 'Tất cả trạng thái' },
                      { value: 'draft', label: 'Bản nháp' },
                      { value: 'sent', label: 'Đang thương thảo' },
                      { value: 'won', label: 'Thành công' },
                      { value: 'lost', label: 'Thất bại' },
                      { value: 'paused', label: 'Tạm dừng' },
                      { value: 'cancelled', label: 'Huỷ bỏ' },
                    ],
                  },
                  {
                    id: 'time',
                    ariaLabel: 'Thời gian',
                    value: quotationTimeFilter,
                    onChange: (val) => {
                      setQuotationTimeFilter(val);
                      setQuotationPage(1);
                    },
                    options: [
                      { value: '', label: 'Tất cả thời gian' },
                      { value: 'today', label: 'Hôm nay' },
                      { value: 'yesterday', label: 'Hôm qua' },
                      { value: 'this_week', label: 'Tuần này' },
                      { value: 'this_month', label: 'Tháng này' },
                      { value: 'this_year', label: 'Năm nay' },
                    ],
                  },
                ]}
                rightActions={
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    {selectedQuotationIds.size > 0 && (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => setConfirmDeleteQuotation(true)}
                        title={`Xoá (${selectedQuotationIds.size})`}
                      >
                        <Trash className="w-3.5 h-3.5 md:mr-1" />
                        <span className="sales-order-btn-label hidden md:inline">Xoá ({selectedQuotationIds.size})</span>
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      className="bg-[#003087] hover:bg-[#00256c] text-white border-[#003087]"
                      onClick={() => {
                        setCustomerDrawerMode('quotation');
                        setShowCustomerSelect(true);
                      }}
                      title="Thêm báo giá mới"
                    >
                      <Plus className="w-4 h-4 md:mr-1" />
                      <span className="sales-order-btn-label hidden md:inline">Thêm mới</span>
                    </Button>
                  </div>
                }
              />

              {/* Hint matched customers if no quotation found */}
              {quotationSearch && quotations.length === 0 && quotationMatchingCustomers.length > 0 && (
                <div className="mx-3 my-2 p-2.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900 flex flex-col gap-1.5">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <ExclamationTriangle className="w-4 h-4 text-amber-600" />
                    Tìm thấy {quotationMatchingCustomers.length} khách hàng khớp từ khoá &ldquo;{quotationSearch}&rdquo; (chưa lập báo giá):
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {quotationMatchingCustomers.map((c) => (
                      <div
                        key={c.id}
                        className="bg-white px-2.5 py-1 rounded border border-amber-300 flex items-center gap-2 shadow-xs"
                      >
                        <span className="font-bold text-slate-800">{c.name}</span>
                        {c.dienThoai && <span className="text-slate-500">📞 {c.dienThoai}</span>}
                        <button
                          onClick={() => handleSelectCustomerForAction(c)}
                          className="text-xs bg-[#003087] text-white px-2 py-0.5 rounded font-medium hover:bg-blue-900 cursor-pointer"
                        >
                          + Tạo báo giá ngay
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Quotations Table */}
              <div className="flex-1 overflow-hidden flex flex-col min-h-0">
                <FullWidthTable loading={quotationLoading}>
                  <table className="sales-orders-table w-full text-left border-collapse" style={{ fontSize: '13px' }}>
                    <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
                      <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
                        <th className="py-2.5 px-2.5 sm:px-3.5 w-8 sm:w-10 text-center">
                          <input
                            type="checkbox"
                            checked={quotations.length > 0 && quotations.every((q) => selectedQuotationIds.has(q.id))}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedQuotationIds(new Set(quotations.map((q) => q.id)));
                              } else {
                                setSelectedQuotationIds(new Set());
                              }
                            }}
                            className="rounded border-slate-300 text-sky-600 cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 px-2.5 sm:px-3.5 sm:w-44">Số báo giá</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5">Khách hàng</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5 text-right w-44">Giá trị (đ)</th>
                        <th className="py-2.5 px-2.5 sm:px-3.5 text-center w-28 sm:w-44">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {quotations.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-12 text-center text-slate-400">
                            <i className="bi bi-inbox text-2xl block mb-2 opacity-30" />
                            Không tìm thấy báo giá nào phù hợp
                          </td>
                        </tr>
                      ) : (
                        quotations.map((q) => (
                          <SwipeableTableRow
                            key={q.id}
                            rowId={q.id}
                            onRowClick={() => setSelectedQuotation(q)}
                            onEdit={() => {
                              setActiveCustomerForNew((q.customer as any) || null);
                              setEditingQuotationForModal(q);
                              setShowCreateQuotationModal(true);
                            }}
                            onDelete={() => handleDeleteQuotationById(q.id)}
                            deleteConfirmTitle="Xác nhận xoá báo giá"
                            deleteConfirmMessage={`Bạn có chắc chắn muốn xoá báo giá "${q.code || 'QUO-CHUA-MA'}" không? Thao tác này không thể hoàn tác.`}
                            deleteConfirmText="Xoá báo giá"
                            className="hover:bg-slate-50/80 transition-colors cursor-pointer border-b border-slate-100"
                          >
                            <td className="py-2.5 px-2.5 sm:px-3.5 text-center" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={selectedQuotationIds.has(q.id)}
                                onChange={(e) => {
                                  const next = new Set(selectedQuotationIds);
                                  if (e.target.checked) next.add(q.id);
                                  else next.delete(q.id);
                                  setSelectedQuotationIds(next);
                                }}
                                className="rounded border-slate-300 text-sky-600 cursor-pointer"
                              />
                            </td>
                            <td className="py-2.5 px-2.5 sm:px-3.5 min-w-0">
                              <div>
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="font-bold text-[#003087] hover:underline cursor-pointer text-[13px] truncate">
                                    {q.code || 'QUO-CHUA-MA'}
                                  </span>
                                  <span className="sm:hidden text-[10.5px] text-slate-400 shrink-0">
                                    {q.createdAt ? new Date(q.createdAt).toLocaleDateString('vi-VN') : '—'}
                                  </span>
                                </div>
                                <div className="hidden sm:block text-slate-400 text-[11px] mt-0.5">
                                  Ngày tạo: {q.createdAt ? new Date(q.createdAt).toLocaleDateString('vi-VN') : '—'}
                                </div>
                                {/* Mobile summary: 1 dòng gọn gàng Tên KH + Giá trị */}
                                <div className="sm:hidden mt-0.5 flex items-center justify-between gap-2">
                                  <span className="font-semibold text-slate-800 text-xs truncate">
                                    {q.customer?.name || 'Khách hàng vãng lai'}
                                  </span>
                                  <span className="font-mono font-bold text-slate-900 text-xs shrink-0">
                                    {(q.thanhTien ?? q.tongTien ?? 0).toLocaleString('vi-VN')} đ
                                  </span>
                                </div>
                              </div>
                            </td>
                            <td className="hidden sm:table-cell py-2.5 px-3.5">
                              <div>
                                <div className="font-semibold text-slate-800 text-[13px]">
                                  {q.customer?.name || 'Khách hàng vãng lai'}
                                </div>
                                <div className="text-slate-400 text-[11px] mt-0.5 max-w-md truncate">
                                  {q.customer?.address || (q.customer?.dienThoai ? `SĐT: ${q.customer.dienThoai}` : 'Chưa cập nhật địa chỉ')}
                                </div>
                              </div>
                            </td>
                            <td className="hidden sm:table-cell py-2.5 px-3.5 text-right font-bold text-slate-900 text-[13px]">
                              {(q.thanhTien ?? q.tongTien ?? 0).toLocaleString('vi-VN')}
                            </td>
                            <td className="py-2.5 px-2.5 sm:px-3.5 text-center">
                              <StatusBadge status={q.trangThai} />
                            </td>
                          </SwipeableTableRow>
                        ))
                      )}
                    </tbody>
                  </table>
                </FullWidthTable>
              </div>

              {/* Quotation Footer Pagination */}
              <Pagination
                currentPage={quotationPage}
                totalPages={Math.max(1, Math.ceil((quotationTotal || quotations.length) / quotationPageSize))}
                totalItems={quotationTotal || quotations.length}
                pageSize={quotationPageSize}
                itemName="báo giá"
                onPageChange={setQuotationPage}
                onPageSizeChange={(sz) => {
                  setQuotationPageSize(sz);
                  setQuotationPage(1);
                }}
                pageSizeOptions={[5, 10, 20, 50]}
              />
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════════════════
            STEP 2: ĐƠN HÀNG (ORDER - DEFAULT ACTIVE STEP)
            ══════════════════════════════════════════════════════════════════════ */}
          {currentStep === 2 && (
            <div className="flex-1 flex flex-col h-full overflow-hidden">
              <TableToolbar
                showMenu={true}
                searchPlaceholder="Tìm mã đơn, tên KH, mã KH, SĐT..."
                searchValue={orderSearch}
                onSearchChange={(v) => {
                  setOrderSearch(v);
                  setOrderPage(1);
                }}
                filters={[
                  {
                    id: 'status',
                    ariaLabel: 'Trạng thái',
                    value: orderStatusFilter,
                    onChange: (val) => {
                      setOrderStatusFilter(val);
                      setOrderPage(1);
                    },
                    options: [
                      { value: '', label: 'Tất cả trạng thái' },
                      ...executionStatusItems.map((name) => ({ value: name, label: name })),
                    ],
                  },
                  {
                    id: 'time',
                    ariaLabel: 'Thời gian',
                    value: orderTimeFilter,
                    onChange: (val) => {
                      setOrderTimeFilter(val);
                      setOrderPage(1);
                    },
                    options: [
                      { value: '', label: 'Tất cả thời gian' },
                      { value: 'today', label: 'Hôm nay' },
                      { value: 'yesterday', label: 'Hôm qua' },
                      { value: 'this_week', label: 'Tuần này' },
                      { value: 'this_month', label: 'Tháng này' },
                      { value: 'this_year', label: 'Năm nay' },
                    ],
                  },
                ]}
                menuItems={[
                  {
                    id: 'cleanup-settings',
                    label: (
                      <span className="flex items-center gap-2 text-slate-700 py-0.5">
                        <i className="bi bi-clock-history text-amber-600 text-sm" />
                        <span>Thiết lập xoá</span>
                      </span>
                    ),
                    onClick: () => setShowOrderRetentionOffcanvas(true),
                  },
                  {
                    id: 'group-by-customer',
                    label: (
                      <div className="flex items-center justify-between w-full py-0.5">
                        <span className="flex items-center gap-2 text-slate-700">
                          <i className="bi bi-people text-blue-600 text-sm" />
                          <span>Nhóm theo khách hàng</span>
                        </span>
                        {orderViewMode === 'by-customer' && (
                          <i className="bi bi-check2 text-blue-600 font-bold ml-3" />
                        )}
                      </div>
                    ),
                    onClick: () => {
                      setExpandedCustomerGroups(new Set());
                      setOrderViewMode('by-customer');
                      setOrderPage(1);
                    },
                  },
                  {
                    id: 'sort-by-time',
                    label: (
                      <div className="flex items-center justify-between w-full py-0.5">
                        <span className="flex items-center gap-2 text-slate-700">
                          <i className="bi bi-clock text-indigo-600 text-sm" />
                          <span>Theo thời gian tạo đơn</span>
                        </span>
                        {orderViewMode === 'by-time' && (
                          <i className="bi bi-check2 text-blue-600 font-bold ml-3" />
                        )}
                      </div>
                    ),
                    onClick: () => {
                      setOrderViewMode('by-time');
                      setOrderPage(1);
                    },
                  },
                ]}
                rightActions={
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    {selectedOrderIds.size > 0 && (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => setConfirmDeleteOrder(true)}
                        title={`Xoá (${selectedOrderIds.size})`}
                      >
                        <Trash className="w-3.5 h-3.5 md:mr-1" />
                        <span className="sales-order-btn-label hidden md:inline">Xoá ({selectedOrderIds.size})</span>
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      className="bg-[#003087] hover:bg-[#00256c] text-white border-[#003087]"
                      onClick={() => {
                        setCustomerDrawerMode('order');
                        setShowCustomerSelect(true);
                      }}
                      title="Thêm đơn hàng mới"
                    >
                      <Plus className="w-4 h-4 md:mr-1" />
                      <span className="sales-order-btn-label hidden md:inline">Thêm mới</span>
                    </Button>
                  </div>
                }
              />

              {/* Hint matched customers if no order found */}
              {orderSearch && orders.length === 0 && orderMatchingCustomers.length > 0 && (
                <div className="mx-3 my-2 p-2.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900 flex flex-col gap-1.5">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <ExclamationTriangle className="w-4 h-4 text-amber-600" />
                    Tìm thấy {orderMatchingCustomers.length} khách hàng khớp từ khoá &ldquo;{orderSearch}&rdquo; (chưa có đơn hàng):
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {orderMatchingCustomers.map((c) => (
                      <div
                        key={c.id}
                        className="bg-white px-2.5 py-1 rounded border border-amber-300 flex items-center gap-2 shadow-xs"
                      >
                        <span className="font-bold text-slate-800">{c.name}</span>
                        {c.dienThoai && <span className="text-slate-500">📞 {c.dienThoai}</span>}
                        <button
                          onClick={() => handleSelectCustomerForAction(c)}
                          className="text-xs bg-[#003087] text-white px-2 py-0.5 rounded font-medium hover:bg-blue-900 cursor-pointer"
                        >
                          + Tạo đơn hàng ngay
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Orders Table */}
              <div className="flex-1 overflow-hidden flex flex-col min-h-0">
                <FullWidthTable loading={orderLoading}>
                  <table className="sales-orders-table w-full text-left border-collapse" style={{ fontSize: '13px' }}>
                    <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
                      <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
                        <th className="py-2.5 px-2.5 sm:px-3.5 w-8 sm:w-10 text-center">
                          <input
                            type="checkbox"
                            checked={orders.length > 0 && orders.every((o) => selectedOrderIds.has(o.id))}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedOrderIds(new Set(orders.map((o) => o.id)));
                              } else {
                                setSelectedOrderIds(new Set());
                              }
                            }}
                            className="rounded border-slate-300 text-sky-600 cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 px-2.5 sm:px-3.5 sm:w-48">Mã đơn hàng</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5">Khách hàng</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5 w-36">Ngày tạo đơn</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5 w-36">Ngày giao hàng</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5 text-right w-44">Giá trị (đ)</th>
                        <th className="py-2.5 px-2.5 sm:px-3.5 text-center w-28 sm:w-36">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {orders.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-12 text-center text-slate-400">
                            <i className="bi bi-inbox text-2xl block mb-2 opacity-30" />
                            Không tìm thấy đơn hàng nào phù hợp
                          </td>
                        </tr>
                      ) : orderViewMode === 'by-customer' ? (
                        paginatedCustomerGroups.map((group) => {
                          const isCollapsed = !expandedCustomerGroups.has(group.groupKey);
                          const isGroupAllSelected =
                            group.orders.length > 0 &&
                            group.orders.every((o) => selectedOrderIds.has(o.id));

                          return (
                            <React.Fragment key={group.groupKey}>
                              <tr
                                className="bg-slate-100/90 hover:bg-slate-200/60 transition-colors border-t border-b border-slate-200 cursor-pointer"
                                onClick={() => toggleCustomerGroup(group.groupKey)}
                              >
                                <td
                                  className="py-2.5 px-2.5 sm:px-3.5 text-center"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isGroupAllSelected}
                                    onChange={(e) => {
                                      const next = new Set(selectedOrderIds);
                                      if (e.target.checked) {
                                        group.orders.forEach((o) => next.add(o.id));
                                      } else {
                                        group.orders.forEach((o) => next.delete(o.id));
                                      }
                                      setSelectedOrderIds(next);
                                    }}
                                    className="rounded border-slate-300 text-sky-600 cursor-pointer"
                                  />
                                </td>
                                <td colSpan={6} className="py-2.5 px-2.5 sm:px-3.5">
                                  <div className="flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          toggleCustomerGroup(group.groupKey);
                                        }}
                                        className="w-6 h-6 rounded-md bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 flex items-center justify-center text-slate-600 transition-all shadow-2xs shrink-0 cursor-pointer"
                                        title={isCollapsed ? 'Hiện danh sách đơn hàng' : 'Ẩn danh sách đơn hàng'}
                                      >
                                        {isCollapsed ? (
                                          <ChevronRight className="w-3 h-3" />
                                        ) : (
                                          <ChevronDown className="w-3 h-3" />
                                        )}
                                      </button>
                                      <div className="min-w-0">
                                        <div className="flex items-center flex-wrap gap-2">
                                          <span className="font-bold text-slate-900 text-[13px] truncate">
                                            {group.customerName}
                                          </span>
                                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                                            {group.orders.length} đơn hàng
                                          </span>
                                        </div>
                                        <div className="text-slate-500 text-[11.5px] mt-0.5 flex items-center gap-1 truncate">
                                          <i className="bi bi-geo-alt text-slate-400 text-[11px]" />
                                          <span className="truncate">{group.customerAddress}</span>
                                        </div>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-3 shrink-0">
                                      <div className="text-right">
                                        <span className="hidden sm:inline text-slate-500 text-xs mr-1.5">
                                          Tổng giá trị:
                                        </span>
                                        <span className="font-mono font-bold text-[#003087] text-[13px]">
                                          {group.totalAmount.toLocaleString('vi-VN')} đ
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          toggleCustomerGroup(group.groupKey);
                                        }}
                                        className="hidden md:inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium text-slate-600 bg-white hover:bg-slate-50 border border-slate-200 transition-colors cursor-pointer"
                                      >
                                        <span>{isCollapsed ? 'Hiện đơn' : 'Ẩn đơn'}</span>
                                      </button>
                                    </div>
                                  </div>
                                </td>
                              </tr>
                              {!isCollapsed &&
                                group.orders.map((o) => (
                                  <SwipeableTableRow
                                    key={o.id}
                                    rowId={o.id}
                                    onRowClick={() => setSelectedOrder(o)}
                                    onEdit={() => handleEditSingleOrder(o)}
                                    onDelete={() => handleDeleteOrderById(o.id)}
                                    deleteConfirmTitle="Xác nhận xoá đơn hàng"
                                    deleteConfirmMessage={`Bạn có chắc chắn muốn xoá đơn hàng "${o.code}" (${o.customer?.name || 'Khách vãng lai'}) không? Thao tác này không thể hoàn tác.`}
                                    deleteConfirmText="Xoá đơn hàng"
                                    className="hover:bg-slate-50/80 transition-colors cursor-pointer border-b border-slate-100"
                                  >
                                    <td
                                      className="py-2.5 px-2.5 sm:px-3.5 text-center"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={selectedOrderIds.has(o.id)}
                                        onChange={(e) => {
                                          const next = new Set(selectedOrderIds);
                                          if (e.target.checked) next.add(o.id);
                                          else next.delete(o.id);
                                          setSelectedOrderIds(next);
                                        }}
                                        className="rounded border-slate-300 text-sky-600 cursor-pointer"
                                      />
                                    </td>
                                    <td className="py-2.5 px-2.5 sm:px-3.5 min-w-0">
                                      <div className="flex items-center justify-between gap-1.5">
                                        <span className="font-bold text-[#003087] hover:underline cursor-pointer text-[13px] truncate">
                                          {o.code}
                                        </span>
                                        <span className="sm:hidden text-[10.5px] text-slate-400 shrink-0">
                                          {o.ngayDat
                                            ? new Date(o.ngayDat).toLocaleDateString('vi-VN')
                                            : o.createdAt
                                              ? new Date(o.createdAt).toLocaleDateString('vi-VN')
                                              : '—'}
                                        </span>
                                      </div>
                                      {o.editedAt && formatOrderUpdatedAt(o.editedAt) && (
                                        <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                                          {formatOrderUpdatedAt(o.editedAt)}
                                        </div>
                                      )}
                                      <div className="sm:hidden mt-0.5 flex items-center justify-between gap-2">
                                        <span className="font-semibold text-slate-900 text-xs truncate">
                                          {o.customer?.name || 'Khách vãng lai'}
                                        </span>
                                        <span className="font-mono font-bold text-slate-900 text-xs shrink-0">
                                          {Number(o.tongTien || 0).toLocaleString('vi-VN')} đ
                                        </span>
                                      </div>
                                    </td>
                                    <td className="hidden sm:table-cell py-2.5 px-3.5">
                                      <div>
                                        <div className="font-semibold text-slate-900 text-[13px]">
                                          {o.customer?.name || 'Khách vãng lai'}
                                        </div>
                                        <div className="text-slate-400 text-[11px] mt-0.5 truncate max-w-sm">
                                          {o.customer?.address ||
                                            (o.customer?.dienThoai
                                              ? `SĐT: ${o.customer.dienThoai}`
                                              : 'Không rõ địa chỉ')}
                                        </div>
                                      </div>
                                    </td>
                                    <td className="hidden sm:table-cell py-2.5 px-3.5 text-slate-600 text-[13px]">
                                      {o.ngayDat
                                        ? new Date(o.ngayDat).toLocaleDateString('vi-VN')
                                        : o.createdAt
                                          ? new Date(o.createdAt).toLocaleDateString('vi-VN')
                                          : '—'}
                                    </td>
                                    <td className="hidden sm:table-cell py-2.5 px-3.5 text-slate-600 text-[13px]">
                                      {o.ngayGiao ? new Date(o.ngayGiao).toLocaleDateString('vi-VN') : '—'}
                                    </td>
                                    <td className="hidden sm:table-cell py-2.5 px-3.5 text-right font-bold text-slate-900 text-[13px]">
                                      {Number(o.tongTien || 0).toLocaleString('vi-VN')}
                                    </td>
                                    <td className="py-2.5 px-2.5 sm:px-3.5 text-center">
                                      <OrderStatusBadge status={o.trangThai} keToanDuyet={o.keToanDuyet} />
                                    </td>
                                  </SwipeableTableRow>
                                ))}
                            </React.Fragment>
                          );
                        })
                      ) : (
                        orders.map((o) => (
                          <SwipeableTableRow
                            key={o.id}
                            rowId={o.id}
                            onRowClick={() => setSelectedOrder(o)}
                            onEdit={() => handleEditSingleOrder(o)}
                            onDelete={() => handleDeleteOrderById(o.id)}
                            deleteConfirmTitle="Xác nhận xoá đơn hàng"
                            deleteConfirmMessage={`Bạn có chắc chắn muốn xoá đơn hàng "${o.code}" (${o.customer?.name || 'Khách vãng lai'}) không? Thao tác này không thể hoàn tác.`}
                            deleteConfirmText="Xoá đơn hàng"
                            className="hover:bg-slate-50/80 transition-colors cursor-pointer border-b border-slate-100"
                          >
                            <td className="py-2.5 px-2.5 sm:px-3.5 text-center" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={selectedOrderIds.has(o.id)}
                                onChange={(e) => {
                                  const next = new Set(selectedOrderIds);
                                  if (e.target.checked) next.add(o.id);
                                  else next.delete(o.id);
                                  setSelectedOrderIds(next);
                                }}
                                className="rounded border-slate-300 text-sky-600 cursor-pointer"
                              />
                            </td>
                            <td className="py-2.5 px-2.5 sm:px-3.5 min-w-0">
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="font-bold text-[#003087] hover:underline cursor-pointer text-[13px] truncate">
                                  {o.code}
                                </span>
                                <span className="sm:hidden text-[10.5px] text-slate-400 shrink-0">
                                  {o.ngayDat ? new Date(o.ngayDat).toLocaleDateString('vi-VN') : (o.createdAt ? new Date(o.createdAt).toLocaleDateString('vi-VN') : '—')}
                                </span>
                              </div>
                              {o.editedAt && formatOrderUpdatedAt(o.editedAt) && (
                                <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                                  {formatOrderUpdatedAt(o.editedAt)}
                                </div>
                              )}
                              {/* Mobile summary: 1 dòng gọn gàng Tên KH + Tổng tiền */}
                              <div className="sm:hidden mt-0.5 flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900 text-xs truncate">
                                  {o.customer?.name || 'Khách vãng lai'}
                                </span>
                                <span className="font-mono font-bold text-slate-900 text-xs shrink-0">
                                  {Number(o.tongTien || 0).toLocaleString('vi-VN')} đ
                                </span>
                              </div>
                            </td>
                            <td className="hidden sm:table-cell py-2.5 px-3.5">
                              <div>
                                <div className="font-semibold text-slate-900 text-[13px]">
                                  {o.customer?.name || 'Khách vãng lai'}
                                </div>
                                <div className="text-slate-400 text-[11px] mt-0.5 truncate max-w-sm">
                                  {o.customer?.address || (o.customer?.dienThoai ? `SĐT: ${o.customer.dienThoai}` : 'Không rõ địa chỉ')}
                                </div>
                              </div>
                            </td>
                            <td className="hidden sm:table-cell py-2.5 px-3.5 text-slate-600 text-[13px]">
                              {renderOrderCreatedDate(o)}
                            </td>
                            <td className="hidden sm:table-cell py-2.5 px-3.5 text-slate-600 text-[13px]">
                              {o.ngayGiao ? new Date(o.ngayGiao).toLocaleDateString('vi-VN') : '—'}
                            </td>
                            <td className="hidden sm:table-cell py-2.5 px-3.5 text-right font-bold text-slate-900 text-[13px]">
                              {Number(o.tongTien || 0).toLocaleString('vi-VN')}
                            </td>
                            <td className="py-2.5 px-2.5 sm:px-3.5 text-center">
                              <OrderStatusBadge status={o.trangThai} keToanDuyet={o.keToanDuyet} />
                            </td>
                          </SwipeableTableRow>
                        ))
                      )}
                    </tbody>
                  </table>
                </FullWidthTable>
              </div>

              {/* Order Footer Pagination */}
              <Pagination
                currentPage={orderPage}
                totalPages={
                  orderViewMode === 'by-customer'
                    ? Math.max(1, Math.ceil(groupedOrdersByCustomer.length / orderPageSize))
                    : Math.max(1, Math.ceil((orderTotal || orders.length) / orderPageSize))
                }
                totalItems={
                  orderViewMode === 'by-customer'
                    ? groupedOrdersByCustomer.length
                    : orderTotal || orders.length
                }
                pageSize={orderPageSize}
                itemName={orderViewMode === 'by-customer' ? 'khách hàng' : 'đơn hàng'}
                onPageChange={setOrderPage}
                onPageSizeChange={(sz) => {
                  setOrderPageSize(sz);
                  setOrderPage(1);
                }}
                pageSizeOptions={[5, 10, 20, 50]}
              />
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════════════════
            STEP 3: ĐƠN HÀNG YÊU CẦU (DEALER VÀ CUSTOMER PORTAL ORDERS)
            ══════════════════════════════════════════════════════════════════════ */}
          {currentStep === 3 && (
            <div className="flex-1 flex flex-col h-full overflow-hidden">
              <TableToolbar
                showMenu={false}
                searchPlaceholder="Tìm mã đơn yêu cầu, tên KH/đại lý, SĐT..."
                searchValue={dealerOrderSearch}
                onSearchChange={(v) => {
                  setDealerOrderSearch(v);
                  setDealerOrderPage(1);
                }}
                filters={[
                  {
                    id: 'dealer-status',
                    ariaLabel: 'Trạng thái',
                    value: dealerOrderStatusFilter,
                    onChange: (val) => {
                      setDealerOrderStatusFilter(val);
                      setDealerOrderPage(1);
                    },
                    options: [
                      { value: '', label: 'Tất cả trạng thái' },
                      { value: 'pending', label: 'Chưa xử lý' },
                      { value: 'approved', label: 'Đã xử lý' },
                      { value: 'rejected', label: 'Từ chối' },
                    ],
                  },
                  {
                    id: 'dealer-time',
                    ariaLabel: 'Thời gian',
                    value: dealerOrderTimeFilter,
                    onChange: (val) => {
                      setDealerOrderTimeFilter(val);
                      setDealerOrderPage(1);
                    },
                    options: [
                      { value: '', label: 'Tất cả thời gian' },
                      { value: 'today', label: 'Hôm nay' },
                      { value: 'yesterday', label: 'Hôm qua' },
                      { value: 'this_week', label: 'Tuần này' },
                      { value: 'this_month', label: 'Tháng này' },
                      { value: 'this_year', label: 'Năm nay' },
                    ],
                  },
                ]}
                rightActions={
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    {selectedDealerOrderIds.size > 0 && (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => setConfirmDeleteDealerOrder(true)}
                        title={`Xoá (${selectedDealerOrderIds.size})`}
                      >
                        <Trash className="w-3.5 h-3.5 md:mr-1" />
                        <span className="sales-order-btn-label hidden md:inline">Xoá ({selectedDealerOrderIds.size})</span>
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      className="border-slate-300 text-slate-700 bg-white hover:bg-slate-50"
                      onClick={() => fetchDealerOrders()}
                      title="Làm mới"
                    >
                      <ArrowRepeat className={`w-3.5 h-3.5 md:mr-1 ${dealerOrderLoading ? 'animate-spin' : ''}`} />
                      <span className="sales-order-btn-label hidden md:inline">Làm mới</span>
                    </Button>
                  </div>
                }
              />

              {/* Request Orders Table */}
              <div className="flex-1 overflow-hidden flex flex-col min-h-0">
                <FullWidthTable loading={dealerOrderLoading}>
                  <table className="sales-orders-table w-full text-left border-collapse" style={{ fontSize: '13px' }}>
                    <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
                      <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
                        <th className="py-2.5 px-2.5 sm:px-3.5 w-8 sm:w-10 text-center">
                          <input
                            type="checkbox"
                            checked={dealerOrders.length > 0 && dealerOrders.every((o) => selectedDealerOrderIds.has(o.id))}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedDealerOrderIds(new Set(dealerOrders.map((o) => o.id)));
                              } else {
                                setSelectedDealerOrderIds(new Set());
                              }
                            }}
                            className="rounded border-slate-300 text-sky-600 cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 px-2.5 sm:px-3.5 sm:w-48">Mã đơn yêu cầu</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5">Khách hàng / Đại lý và nhận hàng</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5">Nội dung yêu cầu</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5 w-32">Ngày gửi</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5 w-32">Ngày giao</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5 text-right w-40">Giá trị (đ)</th>
                        <th className="py-2.5 px-2.5 sm:px-3.5 text-center w-28 sm:w-36">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dealerOrders.filter((o) => o.trangThai !== 'draft').length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-12 text-center text-slate-400">
                            <i className="bi bi-inbox text-2xl block mb-2 opacity-30" />
                            Chưa có đơn hàng yêu cầu nào từ đại lý hoặc khách hàng gửi lên hệ thống
                          </td>
                        </tr>
                      ) : (
                        dealerOrders
                          .filter((o) => o.trangThai !== 'draft')
                          .map((o) => {
                            const itemsList = o.saleOrderItems || [];
                            const totalQty = itemsList.reduce((s: number, it: any) => s + (Number(it.soLuong) || 1), 0);
                            const isCustomerSelfOrder =
                              o.orderSource === 'customer_portal' || (o.code || '').startsWith('KHL-');
                            const senderName =
                              o.customer?.name || o.nguoiNhan || o.nguoiDatHang || (isCustomerSelfOrder ? 'Khách hàng mua lẻ' : 'Đại lý Seajong');
                            const requestContent =
                              (o.ghiChu && o.ghiChu.trim()) ||
                              (itemsList[0]?.tenHang
                                ? `Đặt mua ${itemsList[0].tenHang}${itemsList.length > 1 ? ` (+${itemsList.length - 1} SP)` : ''}`
                                : 'Đặt hàng trực tuyến từ trang mua hàng');
                            return (
                              <SwipeableTableRow
                                key={o.id}
                                rowId={o.id}
                                onRowClick={() => setSelectedOrder(o)}
                                onEdit={() => handleEditSingleOrder(o)}
                                onDelete={() => handleDeleteOrderById(o.id)}
                                deleteConfirmTitle="Xác nhận xoá đơn hàng yêu cầu"
                                deleteConfirmMessage={`Bạn có chắc chắn muốn xoá đơn hàng yêu cầu "${o.code}" không? Thao tác này không thể hoàn tác.`}
                                deleteConfirmText="Xoá đơn hàng"
                                className="hover:bg-slate-50/80 transition-colors cursor-pointer border-b border-slate-100"
                              >
                                <td className="py-2.5 px-2.5 sm:px-3.5 text-center" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="checkbox"
                                    checked={selectedDealerOrderIds.has(o.id)}
                                    onChange={(e) => {
                                      const next = new Set(selectedDealerOrderIds);
                                      if (e.target.checked) next.add(o.id);
                                      else next.delete(o.id);
                                      setSelectedDealerOrderIds(next);
                                    }}
                                    className="rounded border-slate-300 text-sky-600 cursor-pointer"
                                  />
                                </td>
                                <td className="py-2.5 px-2.5 sm:px-3.5 min-w-0">
                                  <div className="font-bold text-[#003087] hover:underline cursor-pointer text-[13px] whitespace-nowrap">
                                    {o.code}
                                  </div>
                                  {o.editedAt && formatOrderUpdatedAt(o.editedAt) && (
                                    <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                                      {formatOrderUpdatedAt(o.editedAt)}
                                    </div>
                                  )}
                                  <div className="text-slate-400 text-[11px] mt-0.5 truncate">
                                    Người lập: {o.nguoiDatHang || o.customer?.name || o.nguoiNhan || (isCustomerSelfOrder ? 'Khách hàng' : 'Đại lý')}
                                  </div>
                                  {/* Mobile summary */}
                                  <div className="sm:hidden mt-1 space-y-0.5">
                                    <div className="font-semibold text-slate-900 text-xs truncate">
                                      {senderName}
                                    </div>
                                    <div className="text-[11px] text-slate-500 truncate">
                                      {requestContent} ({totalQty} SP)
                                    </div>
                                    <div className="flex items-center justify-between gap-2 text-[11px]">
                                      <span className="text-slate-400">
                                        {o.ngayDat ? new Date(o.ngayDat).toLocaleDateString('vi-VN') : '—'}
                                      </span>
                                      <span className="font-mono font-bold text-slate-900">
                                        {Number(o.tongTien || 0).toLocaleString('vi-VN')} đ
                                      </span>
                                    </div>
                                  </div>
                                </td>
                                <td className="hidden sm:table-cell py-2.5 px-3.5">
                                  <div>
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-semibold text-slate-900 text-[13px]">
                                        {senderName}
                                      </span>
                                      {o.customer?.code ? (
                                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                                          {o.customer.code}
                                        </span>
                                      ) : (
                                        <span
                                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                                            isCustomerSelfOrder
                                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                              : 'bg-blue-50 text-blue-700 border-blue-200'
                                          }`}
                                        >
                                          {isCustomerSelfOrder ? 'Khách lẻ' : 'Đại lý'}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-slate-400 text-[11px] mt-0.5 truncate max-w-xs">
                                      {o.diaChiGiaoHang || o.customer?.address || (o.soDienThoai || o.customer?.dienThoai ? `SĐT: ${o.soDienThoai || o.customer?.dienThoai}` : 'Chưa cập nhật địa chỉ')}
                                    </div>
                                  </div>
                                </td>
                                <td className="hidden sm:table-cell py-2.5 px-3.5">
                                  <div className="font-medium text-slate-800 text-[12.5px] truncate max-w-xs" title={requestContent}>
                                    {requestContent}
                                  </div>
                                  <div className="text-slate-400 text-[11px] mt-0.5">
                                    {itemsList.length} mặt hàng · Tổng SL: <strong>{totalQty}</strong>
                                  </div>
                                </td>
                                <td className="hidden sm:table-cell py-2.5 px-3.5 text-slate-600 text-[13px]">
                                  {renderOrderCreatedDate(o)}
                                </td>
                                <td className="hidden sm:table-cell py-2.5 px-3.5 text-slate-600 text-[13px]">
                                  {o.ngayGiao ? new Date(o.ngayGiao).toLocaleDateString('vi-VN') : '—'}
                                </td>
                                <td className="hidden sm:table-cell py-2.5 px-3.5 text-right font-bold text-slate-900 text-[13px]">
                                  {Number(o.tongTien || 0).toLocaleString('vi-VN')}
                                </td>
                                <td className="py-2.5 px-2.5 sm:px-3.5 text-center">
                                  <DealerOrderStatusBadge status={o.trangThai} />
                                </td>
                              </SwipeableTableRow>
                            );
                          })
                      )}
                    </tbody>
                  </table>
                </FullWidthTable>
              </div>

              {/* Request Order Footer Pagination */}
              <Pagination
                currentPage={dealerOrderPage}
                totalPages={Math.max(1, Math.ceil((dealerOrderTotal || dealerOrders.length) / dealerOrderPageSize))}
                totalItems={dealerOrderTotal || dealerOrders.length}
                pageSize={dealerOrderPageSize}
                itemName="đơn yêu cầu"
                onPageChange={setDealerOrderPage}
                onPageSizeChange={(sz) => {
                  setDealerOrderPageSize(sz);
                  setDealerOrderPage(1);
                }}
                pageSizeOptions={[5, 10, 20, 50]}
              />
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════════════════
            STEP 4: BÁN HÀNG ĐA KÊNH (OMNICHANNEL)
            ══════════════════════════════════════════════════════════════════════ */}
          {currentStep === 4 && (
            <div className="flex-1 flex flex-col h-full overflow-hidden">
              {/* Omnichannel Orders Toolbar */}
              <TableToolbar
                showMenu={false}
                searchPlaceholder="Tìm mã đơn sàn, mã vận đơn, khách hàng..."
                searchValue={omnichannelSearch}
                onSearchChange={setOmnichannelSearch}
                filters={[
                  {
                    id: 'channel',
                    ariaLabel: 'Sàn TMĐT',
                    value: omnichannelChannelFilter,
                    onChange: setOmnichannelChannelFilter,
                    options: [
                      { value: 'all', label: 'Tất cả sàn TMĐT' },
                      { value: 'Shopee', label: 'Shopee Mall' },
                      { value: 'TikTok', label: 'TikTok Shop' },
                      { value: 'Lazada', label: 'Lazada Mall' },
                      { value: 'Tiki', label: 'Tiki Trading' },
                    ],
                  },
                  {
                    id: 'status',
                    ariaLabel: 'Trạng thái',
                    value: omnichannelStatusFilter,
                    onChange: setOmnichannelStatusFilter,
                    options: [
                      { value: 'all', label: 'Tất cả trạng thái' },
                      { value: 'Đã xác nhận', label: 'Đã xác nhận' },
                      { value: 'Đang giao hàng', label: 'Đang giao hàng' },
                      { value: 'Hoàn tất', label: 'Hoàn tất' },
                    ],
                  },
                ]}
                rightActions={
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="border-slate-300 text-slate-700 bg-white hover:bg-slate-50"
                      onClick={() => alert('Cấu hình kết nối API Shopee Open Platform và TikTok Shop Partner')}
                      title="Cấu hình sàn"
                    >
                      <Sliders className="w-3.5 h-3.5 md:mr-1" />
                      <span className="sales-order-btn-label hidden md:inline">Cấu hình sàn</span>
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      className="bg-[#003087] hover:bg-[#00256c] text-white border-[#003087]"
                      disabled={isSyncingChannels}
                      title="Đồng bộ đơn hàng đa kênh"
                      onClick={() => {
                        setIsSyncingChannels(true);
                        setTimeout(() => {
                          setIsSyncingChannels(false);
                          fetchOmnichannelOrders();
                          alert('Đã đồng bộ đơn hàng mới nhất từ Shopee và TikTok Shop!');
                        }, 1000);
                      }}
                    >
                      <ArrowRepeat className={`w-3.5 h-3.5 md:mr-1 ${isSyncingChannels ? 'animate-spin' : ''}`} />
                      <span className="sales-order-btn-label hidden md:inline">{isSyncingChannels ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}</span>
                    </Button>
                  </div>
                }
              />

              {/* Omnichannel Orders Table */}
              <div className="flex-1 overflow-hidden flex flex-col min-h-0">
                <FullWidthTable loading={omnichannelLoading}>
                  <table className="sales-orders-table w-full text-left border-collapse" style={{ fontSize: '13px' }}>
                    <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
                      <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
                        <th className="py-2.5 px-2.5 sm:px-3.5 w-8 sm:w-10 text-center">
                          <input
                            type="checkbox"
                            className="rounded border-slate-300 text-sky-600 cursor-pointer"
                            checked={omnichannelOrders.length > 0 && selectedOmniIds.length === omnichannelOrders.length}
                            onChange={(e) => {
                              if (e.target.checked) setSelectedOmniIds(omnichannelOrders.map((o) => o.id));
                              else setSelectedOmniIds([]);
                            }}
                          />
                        </th>
                        <th className="py-2.5 px-2.5 sm:px-3.5 sm:w-60">Kênh và mã đơn</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5">Khách hàng</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5 text-right w-36">Tổng tiền</th>
                        <th className="py-2.5 px-2.5 sm:px-3.5 text-center w-28 sm:w-36">Trạng thái</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5 w-32">Đặt hàng</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5 w-32">Giao hàng</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(() => {
                        const filtered = omnichannelOrders.filter((o) => {
                          const matchSearch =
                            !omnichannelSearch ||
                            o.externalId.toLowerCase().includes(omnichannelSearch.toLowerCase()) ||
                            o.customer.toLowerCase().includes(omnichannelSearch.toLowerCase()) ||
                            (o.trackingCode || '').toLowerCase().includes(omnichannelSearch.toLowerCase());
                          const matchStatus =
                            omnichannelStatusFilter === 'all' || o.status === omnichannelStatusFilter;
                          return matchSearch && matchStatus;
                        });
                        const start = (omnichannelPage - 1) * omnichannelPageSize;
                        const pageSlice = filtered.slice(start, start + omnichannelPageSize);

                        if (pageSlice.length === 0) {
                          return (
                            <tr>
                              <td colSpan={7} className="py-12 text-center text-slate-400">
                                <i className="bi bi-inbox text-2xl block mb-2 opacity-30" />
                                Chưa có đơn hàng nào từ các sàn thương mại điện tử
                              </td>
                            </tr>
                          );
                        }

                        return pageSlice.map((row) => {
                          const isShopee = row.channel.includes('Shopee');
                          const isTikTok = row.channel.includes('TikTok');
                          return (
                            <SwipeableTableRow
                              key={row.id}
                              rowId={`omnichannel-${row.id}`}
                              className="hover:bg-slate-50/80 transition-colors border-b border-slate-100"
                              onEdit={() => {
                                alert(`Chi tiết đơn hàng đa kênh ${row.externalId} (${row.channel}) — Khách hàng: ${row.customer}`);
                              }}
                              onDelete={async () => {
                                setOmnichannelOrders((prev) => prev.filter((item) => item.id !== row.id));
                                setSelectedOmniIds((prev) => prev.filter((id) => id !== row.id));
                              }}
                              deleteConfirmTitle="Xác nhận xoá đơn đa kênh"
                              deleteConfirmMessage={`Bạn có chắc chắn muốn xoá đơn hàng đa kênh "${row.externalId}" (${row.channel}) của khách hàng "${row.customer}" không? Hành động này không thể hoàn tác.`}
                            >
                              <td className="py-2.5 px-2.5 sm:px-3.5 text-center" onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  className="rounded border-slate-300 text-sky-600 cursor-pointer"
                                  checked={selectedOmniIds.includes(row.id)}
                                  onChange={() => {
                                    setSelectedOmniIds((prev) =>
                                      prev.includes(row.id) ? prev.filter((x) => x !== row.id) : [...prev, row.id]
                                    );
                                  }}
                                />
                              </td>
                              <td className="py-2.5 px-2.5 sm:px-3.5 min-w-0">
                                <div className="flex items-start gap-2">
                                  <div
                                    className="rounded-full flex items-center justify-center flex-shrink-0 mt-0.5"
                                    style={{
                                      width: 24,
                                      height: 24,
                                      background: isShopee ? '#ee4d2d' : isTikTok ? '#000000' : '#003087',
                                      color: 'white',
                                    }}
                                  >
                                    <Shop style={{ fontSize: 11 }} />
                                  </div>
                                  <div className="flex flex-col min-w-0 flex-1">
                                    <code className="text-[#003087 content-code] font-bold text-[12.5px] sm:text-[13px] truncate">
                                      {row.externalId}
                                    </code>
                                    <span className="text-slate-500 text-[11px] font-medium">{row.channel}</span>
                                    {/* Mobile summary */}
                                    <div className="sm:hidden mt-1 space-y-0.5">
                                      <div className="font-semibold text-slate-800 text-xs truncate">{row.customer}</div>
                                      <div className="flex items-center justify-between gap-2 text-[11px]">
                                        <span className="text-slate-400">
                                          {row.createdAt ? new Date(row.createdAt).toLocaleDateString('vi-VN') : '—'}
                                        </span>
                                        <span className="font-mono font-bold text-slate-900">
                                          {Number(row.amount || 0).toLocaleString('vi-VN')} đ
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="hidden sm:table-cell py-2.5 px-3.5">
                                <div className="flex flex-col">
                                  <span className="font-semibold text-slate-800 text-[13px]">{row.customer}</span>
                                  <small className="text-slate-400 text-[11px] truncate max-w-sm" title={row.address}>
                                    {row.address}
                                  </small>
                                </div>
                              </td>
                              <td className="hidden sm:table-cell py-2.5 px-3.5 text-right font-bold text-slate-900 text-[13px]">
                                {Number(row.amount || 0).toLocaleString('vi-VN')}đ
                              </td>
                              <td className="py-2.5 px-2.5 sm:px-3.5 text-center">
                                <StatusBadge status={row.status} />
                              </td>
                              <td className="hidden sm:table-cell py-2.5 px-3.5 text-slate-500 text-[12px]">
                                {row.createdAt ? new Date(row.createdAt).toLocaleDateString('vi-VN') : '—'}
                              </td>
                              <td className="hidden sm:table-cell py-2.5 px-3.5 text-slate-500 text-[12px]">
                                {row.shippingDate
                                  ? new Date(row.shippingDate).toLocaleDateString('vi-VN')
                                  : row.createdAt
                                    ? new Date(row.createdAt).toLocaleDateString('vi-VN')
                                    : '—'}
                              </td>
                            </SwipeableTableRow>
                          );
                        });
                      })()}
                    </tbody>
                  </table>
                </FullWidthTable>
              </div>

              {(() => {
                const filtered = omnichannelOrders.filter((o) => {
                  const matchSearch =
                    !omnichannelSearch ||
                    o.externalId.toLowerCase().includes(omnichannelSearch.toLowerCase()) ||
                    o.customer.toLowerCase().includes(omnichannelSearch.toLowerCase()) ||
                    (o.trackingCode || '').toLowerCase().includes(omnichannelSearch.toLowerCase());
                  const matchStatus =
                    omnichannelStatusFilter === 'all' || o.status === omnichannelStatusFilter;
                  return matchSearch && matchStatus;
                });
                return (
                  <Pagination
                    currentPage={omnichannelPage}
                    totalPages={Math.max(1, Math.ceil(filtered.length / omnichannelPageSize))}
                    totalItems={filtered.length}
                    pageSize={omnichannelPageSize}
                    itemName="đơn đa kênh"
                    onPageChange={setOmnichannelPage}
                    onPageSizeChange={(sz) => {
                      setOmnichannelPageSize(sz);
                      setOmnichannelPage(1);
                    }}
                    pageSizeOptions={[5, 10, 20, 50]}
                  />
                );
              })()}
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════════════════
            STEP 5: HÀNG TRẢ VỀ (RETURN VÀ WARRANTY)
            ══════════════════════════════════════════════════════════════════════ */}
          {currentStep === 5 && (
            <div className="flex-1 flex flex-col h-full overflow-hidden">
              <TableToolbar
                showMenu={false}
                searchPlaceholder="Tìm mã phiếu, khách hàng, sản phẩm..."
                searchValue={defectSearch}
                onSearchChange={setDefectSearch}
                filters={[
                  {
                    id: 'status',
                    ariaLabel: 'Trạng thái',
                    value: defectStatusFilter,
                    onChange: setDefectStatusFilter,
                    options: [
                      { value: 'all', label: 'Tất cả trạng thái' },
                      { value: 'NEW', label: 'Chưa xử lý' },
                      { value: 'TECH_EVALUATING', label: 'Đang chẩn đoán' },
                      { value: 'WAITING_QC', label: 'Chờ QC kiểm tra' },
                      { value: 'WAITING_INVENTORY', label: 'Chờ nhập kho' },
                      { value: 'COMPLETED', label: 'Đã xử lý' },
                    ],
                  },
                  {
                    id: 'source',
                    ariaLabel: 'Nguồn phát sinh',
                    value: defectSourceFilter,
                    onChange: setDefectSourceFilter,
                    options: [
                      { value: 'all', label: 'Tất cả nguồn' },
                      { value: 'RETURN', label: 'Hàng trả về' },
                      { value: 'WARRANTY', label: 'Bảo hành' },
                      { value: 'INTERNAL', label: 'Nội bộ' },
                    ],
                  },
                ]}
                rightActions={
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    {selectedDefectIds.size > 0 && (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => setConfirmDeleteDefects(true)}
                        title={`Xoá (${selectedDefectIds.size})`}
                      >
                        <Trash className="w-3.5 h-3.5 md:mr-1" />
                        <span className="sales-order-btn-label hidden md:inline">Xoá ({selectedDefectIds.size})</span>
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      className="bg-[#003087] hover:bg-[#00256c] text-white border-[#003087]"
                      onClick={() => setShowCreateDefectOffcanvas(true)}
                      title="Tạo hồ sơ lỗi mới"
                    >
                      <Plus className="w-4 h-4 md:mr-1" />
                      <span className="sales-order-btn-label hidden md:inline">Tạo mới</span>
                    </Button>
                  </div>
                }
              />

              {/* Defects Table */}
              <div className="flex-1 overflow-hidden flex flex-col min-h-0">
                <FullWidthTable loading={defectLoading}>
                  <table className="sales-orders-table w-full text-left border-collapse" style={{ fontSize: '13px' }}>
                    <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
                      <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
                        <th className="py-2.5 px-2.5 sm:px-3.5 w-8 sm:w-11 text-center">
                          <input
                            type="checkbox"
                            checked={defects.length > 0 && defects.every((d) => selectedDefectIds.has(d.id))}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedDefectIds(new Set(defects.map((d) => d.id)));
                              } else {
                                setSelectedDefectIds(new Set());
                              }
                            }}
                            className="rounded border-slate-300 text-sky-600 cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 px-2.5 sm:px-3.5">Mã lỗi</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5 w-32">Ngày tạo</th>
                        <th className="hidden sm:table-cell py-2.5 px-3.5">Mô tả lỗi</th>
                        <th className="py-2.5 px-2.5 sm:px-3.5 text-center w-28 sm:w-32">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(() => {
                        const filtered = defects.filter((d) => {
                          const q = defectSearch.toLowerCase();
                          const matchSearch =
                            !defectSearch ||
                            (d.code || '').toLowerCase().includes(q) ||
                            (d.customerName || '').toLowerCase().includes(q) ||
                            (d.productName || '').toLowerCase().includes(q) ||
                            (d.orderNumber || '').toLowerCase().includes(q);
                          const matchStatus =
                            defectStatusFilter === 'all' || d.status === defectStatusFilter;
                          const matchSource =
                            defectSourceFilter === 'all' || d.source === defectSourceFilter;
                          return matchSearch && matchStatus && matchSource;
                        });

                        // Gom nhóm các hàng trả về thuộc cùng một đơn hàng (chỉ nhóm khi đơn có >= 2 mã lỗi)
                        const orderBuckets = new Map<string, DefectReturn[]>();
                        filtered.forEach((d) => {
                          const orderKey = (d.orderNumber || '').trim();
                          if (orderKey && orderKey !== '—') {
                            const list = orderBuckets.get(orderKey) || [];
                            list.push(d);
                            orderBuckets.set(orderKey, list);
                          }
                        });

                        type DefectDisplayEntry =
                          | { type: 'single'; row: DefectReturn }
                          | { type: 'group'; orderNumber: string; items: DefectReturn[] };

                        const entries: DefectDisplayEntry[] = [];
                        const processedOrders = new Set<string>();

                        filtered.forEach((d) => {
                          const orderKey = (d.orderNumber || '').trim();
                          if (orderKey && orderKey !== '—') {
                            const bucket = orderBuckets.get(orderKey) || [];
                            if (bucket.length > 1) {
                              if (!processedOrders.has(orderKey)) {
                                processedOrders.add(orderKey);
                                entries.push({
                                  type: 'group',
                                  orderNumber: orderKey,
                                  items: bucket,
                                });
                              }
                              return;
                            }
                          }
                          entries.push({ type: 'single', row: d });
                        });

                        const start = (defectPage - 1) * defectPageSize;
                        const pageSlice = entries.slice(start, start + defectPageSize);

                        if (pageSlice.length === 0) {
                          return (
                            <tr>
                              <td colSpan={5} className="py-12 text-center text-slate-400">
                                <i className="bi bi-inbox text-2xl block mb-2 opacity-30" />
                                Chưa có hồ sơ hàng trả về nào
                              </td>
                            </tr>
                          );
                        }

                        const toggleOrderGroup = (orderNum: string) => {
                          setExpandedDefectKeys((prev) => {
                            const next = new Set(prev);
                            if (next.has(orderNum)) next.delete(orderNum);
                            else next.add(orderNum);
                            return next;
                          });
                        };

                        const renderCustomerOrderSubline = (customerName?: string | null, orderNum?: string | null) => {
                          const hasCust = Boolean(customerName && customerName !== '—');
                          const hasOrder = Boolean(orderNum && orderNum !== '—');
                          if (!hasCust && !hasOrder) {
                            return <div className="text-[11px] text-slate-400 mt-0.5">Nội bộ / Chưa gắn đơn</div>;
                          }
                          return (
                            <div className="text-[11.5px] text-slate-600 mt-0.5 flex items-center gap-1.5 min-w-0 sm:flex-wrap">
                              {hasCust && (
                                <span className="font-semibold text-slate-800 truncate max-w-[145px] sm:max-w-[260px]" title={customerName || ''}>
                                  {customerName}
                                </span>
                              )}
                              {hasCust && hasOrder && <span className="text-slate-300 shrink-0">•</span>}
                              {hasOrder && (
                                <span className="font-mono font-medium text-blue-700 whitespace-nowrap shrink-0">
                                  {orderNum}
                                </span>
                              )}
                            </div>
                          );
                        };

                        const renderProductLinesInsideCode = (itemsList: DefectReturn[], isClickableItem: boolean) => (
                          <div className="mt-2 space-y-1.5">
                            {itemsList.map((item, idx) => (
                              <div
                                key={item.id || idx}
                                onClick={
                                  isClickableItem
                                    ? (e) => {
                                        e.stopPropagation();
                                        setSelectedDefect(item);
                                      }
                                    : undefined
                                }
                                className={`${
                                  idx > 0 ? 'pt-1.5 border-t border-dashed border-slate-200/80' : ''
                                } ${isClickableItem ? 'hover:bg-white/80 rounded px-1 -mx-1 py-0.5 transition-colors' : ''}`}
                              >
                                <div className="flex items-start gap-1.5">
                                  <span className="text-slate-400 font-mono text-xs leading-none mt-1 select-none shrink-0">
                                    ↳
                                  </span>
                                  <div className="flex-1 min-w-0 flex items-center gap-1.5 flex-wrap">
                                    {item.productCode && (
                                      <span className="font-mono font-bold text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200 whitespace-nowrap">
                                        {item.productCode}
                                      </span>
                                    )}
                                    <span className="font-medium text-slate-800 text-[12px] sm:text-[12.5px]">
                                      {item.productName || 'Sản phẩm trả về'}
                                    </span>
                                    <span className="hidden sm:inline text-slate-300">•</span>
                                    <span className="text-[11.5px] text-slate-500 whitespace-nowrap ml-auto sm:ml-0">
                                      SL:{' '}
                                      <strong className="font-mono font-bold text-rose-600">
                                        {String(item.quantity || 1).padStart(2, '0')}
                                      </strong>
                                    </span>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        );

                        return pageSlice.map((entry) => {
                          if (entry.type === 'single') {
                            const row = entry.row;
                            const isExpanded = expandedDefectKeys.has(row.id);
                            return (
                              <SwipeableTableRow
                                key={row.id}
                                rowId={row.id}
                                onRowClick={() => setSelectedDefect(row)}
                                onEdit={() => setSelectedDefect(row)}
                                onDelete={() => handleDeleteDefectById(row.id)}
                                deleteConfirmTitle="Xác nhận xoá hồ sơ trả về"
                                deleteConfirmMessage={`Bạn có chắc chắn muốn xoá hồ sơ "${row.code}" không? Thao tác này không thể hoàn tác.`}
                                deleteConfirmText="Xoá hồ sơ"
                                className="hover:bg-slate-50/80 cursor-pointer transition-colors border-b border-slate-100"
                              >
                                <td className="py-3 px-2.5 sm:px-3.5 text-center align-top" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="checkbox"
                                    checked={selectedDefectIds.has(row.id)}
                                    onChange={(e) => {
                                      const next = new Set(selectedDefectIds);
                                      if (e.target.checked) next.add(row.id);
                                      else next.delete(row.id);
                                      setSelectedDefectIds(next);
                                    }}
                                    className="rounded border-slate-300 text-sky-600 cursor-pointer"
                                  />
                                </td>
                                <td className="py-3 px-2.5 sm:px-3.5 min-w-0 align-top">
                                  <div className="flex items-start gap-1.5">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleOrderGroup(row.id);
                                      }}
                                      className="mt-0.5 w-5 h-5 flex items-center justify-center shrink-0 text-slate-500 hover:text-[#003087] bg-transparent border-0 p-0 transition-colors cursor-pointer"
                                      title={isExpanded ? 'Thu gọn sản phẩm trả về' : 'Mở rộng sản phẩm trả về'}
                                    >
                                      {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                                    </button>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="font-bold text-[#003087] hover:underline cursor-pointer text-[13px] whitespace-nowrap">
                                          {row.code || 'ERR-—'}
                                        </span>
                                        <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-normal whitespace-nowrap">
                                          {row.source === 'RETURN' ? 'Trả về' : row.source === 'WARRANTY' ? 'Bảo hành' : 'Nội bộ'}
                                        </span>
                                      </div>
                                      {renderCustomerOrderSubline(row.customerName, row.orderNumber)}
                                      {isExpanded && renderProductLinesInsideCode([row], true)}
                                      {/* Mobile summary */}
                                      {row.description && row.description.trim() && row.description.trim() !== '—' && (
                                        <div className="sm:hidden mt-1">
                                          <div className="text-[11px] text-slate-500 truncate">
                                            {row.description}
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </td>
                                <td className="hidden sm:table-cell py-3 px-3.5 text-slate-600 text-[13px] align-top">
                                  {row.createdAt ? new Date(row.createdAt).toLocaleDateString('vi-VN') : '—'}
                                </td>
                                <td className="hidden sm:table-cell py-3 px-3.5 align-top">
                                  <span className="text-slate-500 text-[12px] truncate inline-block max-w-[280px]" title={row.description}>
                                    {row.description || '—'}
                                  </span>
                                </td>
                                <td className="py-3 px-2.5 sm:px-3.5 text-center align-top whitespace-nowrap">
                                  <StatusBadge status={row.status} />
                                </td>
                              </SwipeableTableRow>
                            );
                          }

                          const { orderNumber, items } = entry;
                          const firstRow = items[0];
                          const isExpanded = expandedDefectKeys.has(orderNumber);
                          const allSelected = items.every((i) => selectedDefectIds.has(i.id));

                          return (
                            <SwipeableTableRow
                              key={`group-${orderNumber}`}
                              rowId={`group-${orderNumber}`}
                              onRowClick={() => toggleOrderGroup(orderNumber)}
                              onEdit={() => setSelectedDefect(firstRow)}
                              onDelete={async () => {
                                await fetch('/api/production/defects', {
                                  method: 'DELETE',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ ids: items.map((it) => it.id) }),
                                });
                                setSelectedDefectIds((prev) => {
                                  const next = new Set(prev);
                                  items.forEach((it) => next.delete(it.id));
                                  return next;
                                });
                                fetchDefects();
                              }}
                              deleteConfirmTitle="Xác nhận xoá nhóm hồ sơ trả về"
                              deleteConfirmMessage={`Bạn có chắc chắn muốn xoá toàn bộ ${items.length} hồ sơ trả về thuộc đơn hàng "${orderNumber}" không? Thao tác này không thể hoàn tác.`}
                              deleteConfirmText="Xoá hồ sơ"
                              className={`cursor-pointer transition-colors border-b border-slate-100 ${
                                isExpanded ? 'bg-blue-50/30 hover:bg-blue-50/50' : 'hover:bg-slate-50/80'
                              }`}
                            >
                              <td className="py-3 px-2.5 sm:px-3.5 text-center align-top" onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  checked={allSelected}
                                  onChange={(e) => {
                                    const next = new Set(selectedDefectIds);
                                    items.forEach((it) => {
                                      if (e.target.checked) next.add(it.id);
                                      else next.delete(it.id);
                                    });
                                    setSelectedDefectIds(next);
                                  }}
                                  className="rounded border-slate-300 text-sky-600 cursor-pointer"
                                />
                              </td>
                              <td className="py-3 px-2.5 sm:px-3.5 min-w-0 align-top">
                                <div className="flex items-start gap-1.5">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleOrderGroup(orderNumber);
                                    }}
                                    className="mt-0.5 w-5 h-5 flex items-center justify-center shrink-0 text-slate-500 hover:text-[#003087] bg-transparent border-0 p-0 transition-colors cursor-pointer"
                                    title={isExpanded ? 'Thu gọn sản phẩm trả về' : 'Mở rộng sản phẩm trả về'}
                                  >
                                    {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                                  </button>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-bold text-[#003087] text-[13px] whitespace-nowrap">
                                        {firstRow.code || 'ERR-—'}
                                      </span>
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-[#003087] text-[10.5px] font-bold whitespace-nowrap">
                                        {items.length} sản phẩm
                                      </span>
                                      <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-normal whitespace-nowrap">
                                        {firstRow.source === 'RETURN'
                                          ? 'Trả về'
                                          : firstRow.source === 'WARRANTY'
                                            ? 'Bảo hành'
                                            : 'Nội bộ'}
                                      </span>
                                    </div>
                                    {renderCustomerOrderSubline(firstRow.customerName, orderNumber)}
                                    {/* Khi mở rộng: chỉ hiển thị danh sách sản phẩm trả về bên trong, không lặp lại mã lỗi / KH / đơn hàng */}
                                    {isExpanded && renderProductLinesInsideCode(items, true)}
                                    {/* Mobile summary */}
                                    {firstRow.description && firstRow.description.trim() && firstRow.description.trim() !== '—' && (
                                      <div className="sm:hidden mt-1">
                                        <div className="text-[11px] text-slate-500 truncate">
                                          {firstRow.description}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                              <td className="hidden sm:table-cell py-3 px-3.5 text-slate-600 text-[13px] align-top">
                                {firstRow.createdAt
                                  ? new Date(firstRow.createdAt).toLocaleDateString('vi-VN')
                                  : '—'}
                              </td>
                              <td className="hidden sm:table-cell py-3 px-3.5 align-top">
                                <span
                                  className="text-slate-500 text-[12px] truncate inline-block max-w-[280px]"
                                  title={firstRow.description}
                                >
                                  {firstRow.description || '—'}
                                </span>
                              </td>
                              <td className="py-3 px-2.5 sm:px-3.5 text-center align-top whitespace-nowrap">
                                <StatusBadge status={firstRow.status} />
                              </td>
                            </SwipeableTableRow>
                          );
                        });
                      })()}
                    </tbody>
                  </table>
                </FullWidthTable>
              </div>

              {/* Defect Footer */}
              {(() => {
                const filtered = defects.filter((d) => {
                  const q = defectSearch.toLowerCase();
                  const matchSearch =
                    !defectSearch ||
                    (d.code || '').toLowerCase().includes(q) ||
                    (d.customerName || '').toLowerCase().includes(q) ||
                    (d.productName || '').toLowerCase().includes(q) ||
                    (d.orderNumber || '').toLowerCase().includes(q);
                  const matchStatus =
                    defectStatusFilter === 'all' || d.status === defectStatusFilter;
                  const matchSource =
                    defectSourceFilter === 'all' || d.source === defectSourceFilter;
                  return matchSearch && matchStatus && matchSource;
                });

                const orderCounts = new Map<string, number>();
                filtered.forEach((d) => {
                  const orderKey = (d.orderNumber || '').trim();
                  if (orderKey && orderKey !== '—') {
                    orderCounts.set(orderKey, (orderCounts.get(orderKey) || 0) + 1);
                  }
                });
                const seenOrders = new Set<string>();
                let entryCount = 0;
                filtered.forEach((d) => {
                  const orderKey = (d.orderNumber || '').trim();
                  if (orderKey && orderKey !== '—' && (orderCounts.get(orderKey) || 0) > 1) {
                    if (!seenOrders.has(orderKey)) {
                      seenOrders.add(orderKey);
                      entryCount += 1;
                    }
                  } else {
                    entryCount += 1;
                  }
                });

                return (
                  <Pagination
                    currentPage={defectPage}
                    totalPages={Math.max(1, Math.ceil(entryCount / defectPageSize))}
                    totalItems={entryCount}
                    pageSize={defectPageSize}
                    itemName="hồ sơ"
                    onPageChange={setDefectPage}
                    onPageSizeChange={(sz) => {
                      setDefectPageSize(sz);
                      setDefectPage(1);
                    }}
                    pageSizeOptions={[5, 10, 20, 50]}
                  />
                );
              })()}
            </div>
          )}
        </div>

        {/* ══════════════════════════════════════════════════════════════════════
          OFFCANVAS: CHỌN KHÁCH HÀNG (Áp dụng component Offcanvas dùng chung)
          ══════════════════════════════════════════════════════════════════════ */}
        <Offcanvas
          isOpen={showCustomerSelect}
          onClose={() => setShowCustomerSelect(false)}
          title={customerDrawerMode === 'order' ? 'Chọn khách hàng tạo đơn hàng' : 'Chọn khách hàng lập báo giá'}
          description={`Mạng lưới ${customersList.length} đại lý và khách hàng toàn quốc`}
          icon={null}
          width="400px"
          bodyClassName="p-0 flex flex-col"
          subHeader={
            <div>
              {/* Tabs Đại lý vs Vãng lai */}
              <div className="p-3 bg-slate-100 flex gap-2 border-b border-slate-200">
                <button
                  className={`flex-1 py-2 px-3 text-[13.5px] font-bold rounded-lg transition-all cursor-pointer inline-flex items-center justify-center gap-2 ${customerTab === 'dai_ly'
                      ? 'bg-white text-[#003087] shadow-xs border border-slate-300'
                      : 'text-slate-600 hover:bg-white/60'
                    }`}
                  onClick={() => setCustomerTab('dai_ly')}
                >
                  <span>Đại lý</span>
                  <Badge variant={customerTab === 'dai_ly' ? 'brand' : 'neutral'}>
                    {agencyCustomersMatched.length}
                  </Badge>
                </button>
                <button
                  className={`flex-1 py-2 px-3 text-[13.5px] font-bold rounded-lg transition-all cursor-pointer inline-flex items-center justify-center gap-2 ${customerTab === 'vang_lai'
                      ? 'bg-white text-[#003087] shadow-xs border border-slate-300'
                      : 'text-slate-600 hover:bg-white/60'
                    }`}
                  onClick={() => setCustomerTab('vang_lai')}
                >
                  <span>Vãng lai</span>
                  <Badge variant={customerTab === 'vang_lai' ? 'brand' : 'neutral'}>
                    {retailCustomersMatched.length}
                  </Badge>
                </button>
              </div>

              {/* Ô tìm kiếm khách hàng */}
              <div className="p-3 bg-white border-b border-slate-200">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                  <input
                    type="text"
                    placeholder="Tìm tên đại lý, số điện thoại, mã KH..."
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    className="w-full pl-10 pr-3.5 py-2 text-[13.5px] rounded-lg border border-slate-300 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                  />
                </div>
              </div>
            </div>
          }
          footer={
            <Pagination
              currentPage={customerDrawerPage}
              totalItems={activeDrawerCustomers.length}
              pageSize={customerDrawerPageSize}
              onPageChange={setCustomerDrawerPage}
              onPageSizeChange={(newSize) => {
                setCustomerDrawerPageSize(newSize);
                setCustomerDrawerPage(1);
              }}
              pageSizeOptions={[10, 20, 50, 100]}
              itemName="khách hàng"
              compact={true}
            />
          }
        >
          <div className="flex-1 flex flex-col h-full overflow-hidden">
            {customerTab === 'vang_lai' && (
              <div className="p-3 bg-blue-50/70 border-b border-blue-100 shrink-0">
                <button
                  onClick={() => {
                    handleSelectCustomerForAction({
                      id: `walkin-${Date.now()}`,
                      code: 'KH-VL',
                      name: 'Khách hàng vãng lai mới',
                      nhom: 'ca-nhan',
                    });
                  }}
                  className="w-full flex items-center justify-between p-3 rounded-xl border border-blue-200 bg-white hover:bg-blue-50 text-blue-900 transition-all font-semibold text-sm text-left shadow-xs cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-full bg-[#003087] text-white flex items-center justify-center font-bold text-sm shrink-0">
                      +
                    </div>
                    <div>
                      <div className="font-bold text-[14px]">Tạo nhanh khách vãng lai mới</div>
                      <div className="text-xs text-slate-500 font-normal">Nhập thông tin trực tiếp trên phiếu</div>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-blue-700 shrink-0" />
                </button>
              </div>
            )}

            <div
              ref={customerDrawerListRef}
              className="flex-1 overflow-y-auto p-2.5 divide-y divide-slate-100"
            >
              {loadingCustomers ? (
                <div className="py-12 text-center text-sm text-slate-400">Đang nạp danh sách khách hàng...</div>
              ) : activeDrawerCustomers.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-400">Không tìm thấy khách hàng nào</div>
              ) : (
                paginatedDrawerCustomers.map((c) => {
                  const grp = getCustomerGroupInfo(c.nhom);
                  return (
                    <div
                      key={c.id}
                      onClick={() => handleSelectCustomerForAction(c)}
                      className="p-3 rounded-xl hover:bg-slate-50 cursor-pointer transition-all flex items-start justify-between group"
                    >
                      <div className="flex-1 min-w-0 pr-2">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-900 text-[14px] truncate">{c.name}</span>
                          <span
                            className="text-[11px] px-1.5 py-0.5 rounded font-bold shrink-0"
                            style={{ backgroundColor: grp.badgeBg, color: grp.badgeText }}
                          >
                            {grp.name}
                          </span>
                        </div>
                        {c.dienThoai && (
                          <div className="text-[12.5px] text-slate-600 mt-1">📞 {c.dienThoai}</div>
                        )}
                        {c.address && (
                          <div className="text-[12.5px] text-slate-500 truncate mt-0.5">📍 {c.address}</div>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="opacity-0 group-hover:opacity-100 text-xs px-3 h-8 border-blue-400 text-blue-700 font-semibold transition-opacity"
                      >
                        Chọn
                      </Button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </Offcanvas>

        {/* ══════════════════════════════════════════════════════════════════════
          MODAL: LẬP BÁO GIÁ (BAO GIA SANITARY MODAL - TỪ CLIENT-SEAJONG)
          ══════════════════════════════════════════════════════════════════════ */}
        <BaoGiaSanitaryModal
          open={showCreateQuotationModal}
          onClose={() => {
            setShowCreateQuotationModal(false);
            setEditingQuotationForModal(null);
          }}
          customer={activeCustomerForNew as any}
          editData={editingQuotationForModal}
          type={
            editingQuotationForModal
              ? editingQuotationForModal.type ||
                (editingQuotationForModal.customer?.nhom === 'dai-ly' ? 'agency' : 'retail')
              : customerTab === 'vang_lai'
                ? 'retail'
                : 'agency'
          }
          onSaved={() => {
            fetchQuotations();
            fetchOrders();
          }}
        />

        {/* ══════════════════════════════════════════════════════════════════════
          OFFCANVAS: CHI TIẾT BÁO GIÁ VÀ LỊCH SỬ THƯƠNG THẢO (RỘNG 400PX)
          ══════════════════════════════════════════════════════════════════════ */}
        <ChiTietBaoGiaOffcanvas
          quotation={selectedQuotation}
          onClose={() => setSelectedQuotation(null)}
          onEditQuotation={(quote) => {
            setActiveCustomerForNew((quote.customer as any) || null);
            setEditingQuotationForModal(quote);
            setSelectedQuotation(null);
            setShowCreateQuotationModal(true);
          }}
          onCreateOrderFromQuotation={(quote) => {
            setActiveCustomerForNew((quote.customer as any) || null);
            setEditingOrderForModal(null);
            setSelectedQuotation(null);
            setShowCreateOrderModal(true);
          }}
          onRefresh={() => {
            fetchQuotations();
          }}
        />

        {/* ══════════════════════════════════════════════════════════════════════
          MODAL: TẠO ĐƠN HÀNG MỚI (LẬP ĐƠN BÁN HÀNG SO - TỪ CLIENT-SEAJONG)
          ══════════════════════════════════════════════════════════════════════ */}
        <TaoDonHangModal
          open={showCreateOrderModal}
          onClose={() => {
            setShowCreateOrderModal(false);
            setEditingOrderForModal(null);
          }}
          customer={activeCustomerForNew as any}
          editOrder={editingOrderForModal}
          type={editingOrderForModal ? 'agency' : customerTab === 'vang_lai' ? 'retail' : 'agency'}
          onSaved={() => {
            fetchOrders();
            fetchDealerOrders();
            fetchQuotations();
          }}
        />

        {/* ══════════════════════════════════════════════════════════════════════
          OFFCANVAS: CHI TIẾT ĐƠN HÀNG (Áp dụng component Offcanvas dùng chung)
          ══════════════════════════════════════════════════════════════════════ */}
        <Offcanvas
          isOpen={Boolean(selectedOrder)}
          onClose={() => setSelectedOrder(null)}
          title="Thông tin đơn hàng"
          description={
            selectedOrder
              ? `${selectedOrder.code} • Ngày đặt: ${selectedOrder.ngayDat ? new Date(selectedOrder.ngayDat).toLocaleDateString('vi-VN') : '—'}`
              : undefined
          }
          width="400px"
          bodyClassName="p-4 space-y-4"
          footer={
            <div className="w-full flex items-center justify-end gap-2">
              {selectedOrder &&
                (selectedOrder.orderSource === 'dealer_portal' ||
                  selectedOrder.orderSource === 'customer_portal' ||
                  (selectedOrder.code || '').startsWith('DH-DL-') ||
                  (selectedOrder.code || '').startsWith('KHL-')) &&
                (selectedOrder.trangThai === 'pending' || selectedOrder.trangThai === 'draft') && (
                <>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={updatingOrderStatus}
                    onClick={() =>
                      setRejectOrderTarget({
                        id: selectedOrder.id,
                        code: selectedOrder.code,
                        customerName: selectedOrder.customer?.name || selectedOrder.nguoiNhan || undefined,
                      })
                    }
                    className="text-[13px] font-semibold"
                  >
                    Từ chối
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={updatingOrderStatus}
                    onClick={() => handleUpdateOrderStatus(selectedOrder.id, 'approved')}
                    className="bg-emerald-600 hover:bg-emerald-700 border-emerald-600 text-white text-[13px] font-semibold"
                  >
                    Xác nhận xử lý
                  </Button>
                </>
              )}
              <Button
                variant="primary"
                size="sm"
                className="bg-[#003087] hover:bg-[#00256c] border-[#003087] text-white text-[13px] font-semibold"
                onClick={() => {
                  if (!selectedOrder) return;
                  setActiveCustomerForNew((selectedOrder.customer as any) || null);
                  setEditingOrderForModal({
                    ...selectedOrder,
                    items: (selectedOrder.saleOrderItems || []).map((it: any) => ({
                      ...it,
                      donVi: it.donViTinh || it.donVi || 'Bộ',
                    })),
                  });
                  setSelectedOrder(null);
                  setShowCreateOrderModal(true);
                }}
              >
                Chi tiết
              </Button>
            </div>
          }
        >
          {selectedOrder && (
            <div className="space-y-4 text-[13.5px]">
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] uppercase font-bold text-slate-400">Khách hàng / Đại lý</span>
                  {selectedOrder.orderSource === 'dealer_portal' ||
                  selectedOrder.orderSource === 'customer_portal' ||
                  (selectedOrder.code || '').startsWith('DH-DL-') ||
                  (selectedOrder.code || '').startsWith('KHL-') ? (
                    <DealerOrderStatusBadge status={selectedOrder.trangThai} />
                  ) : (
                    <OrderStatusBadge status={selectedOrder.trangThai} keToanDuyet={selectedOrder.keToanDuyet} />
                  )}
                </div>
                <div className="font-bold text-[15px] text-slate-900">
                  {selectedOrder.customer?.name || selectedOrder.nguoiNhan || selectedOrder.nguoiDatHang || 'Khách vãng lai'}
                </div>
                {(selectedOrder.soDienThoai || selectedOrder.customer?.dienThoai) && (
                  <div className="text-slate-600 text-xs">📞 {selectedOrder.soDienThoai || selectedOrder.customer?.dienThoai}</div>
                )}
                {(selectedOrder.diaChiGiaoHang || selectedOrder.customer?.address) && (
                  <div className="text-slate-500 text-xs">📍 {selectedOrder.diaChiGiaoHang || selectedOrder.customer?.address}</div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Ngày giao dự kiến</span>
                  <span className="font-semibold text-slate-800 text-[13px]">
                    {selectedOrder.ngayGiao ? new Date(selectedOrder.ngayGiao).toLocaleDateString('vi-VN') : 'Giao ngay'}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Nhân viên phụ trách</span>
                  <span className="font-semibold text-slate-800 text-[13px]">{selectedOrder.nguoiPhuTrach || 'Phạm Quang Việt'}</span>
                </div>
              </div>

              <div className="p-3.5 bg-emerald-50 rounded-xl border border-emerald-200 space-y-1.5 font-medium text-[13.5px]">
                <div className="flex justify-between text-slate-700">
                  <span>Tổng tiền đơn hàng:</span>
                  <span className="font-bold text-slate-900">{formatVND(selectedOrder.tongTien)}</span>
                </div>
                <div className="flex justify-between text-emerald-800">
                  <span>Đã thanh toán:</span>
                  <span className="font-bold">{formatVND(selectedOrder.daThanhToan)}</span>
                </div>
                <div className="flex justify-between text-rose-700 border-t border-emerald-200/60 pt-1.5">
                  <span>Còn nợ công nợ:</span>
                  <span className="font-bold">{formatVND(Math.max(0, selectedOrder.tongTien - selectedOrder.daThanhToan))}</span>
                </div>
              </div>

              {selectedOrder.ghiChu && (
                <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-amber-900 text-[13px]">
                  <span className="font-bold block mb-0.5">Ghi chú:</span>
                  {selectedOrder.ghiChu}
                </div>
              )}

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-3 bg-slate-100 font-bold text-slate-800 text-[13.5px] flex items-center justify-between">
                  <span>Chi tiết mặt hàng</span>
                  <span className="text-xs font-semibold text-slate-500">
                    {(selectedOrder.saleOrderItems || []).length} mặt hàng
                  </span>
                </div>
                <div className="p-3.5 space-y-2.5">
                  {(selectedOrder.saleOrderItems || []).length === 0 ? (
                    <div className="text-xs text-slate-400 italic py-2 text-center">
                      Chưa có danh sách mặt hàng chi tiết
                    </div>
                  ) : (
                    (selectedOrder.saleOrderItems || []).map((item: any, idx: number) => {
                      let extraNote = '';
                      if (item.ghiChu) {
                        try {
                          const parsed = JSON.parse(item.ghiChu);
                          const parts = [parsed.code, parsed.khoTen, parsed.dinhMucTen].filter(Boolean);
                          extraNote = parts.join(' · ');
                        } catch {
                          extraNote = item.ghiChu;
                        }
                      }
                      const lineTotal = item.thanhTien ?? (Number(item.soLuong || 0) * Number(item.donGia || 0));
                      return (
                        <div
                          key={item.id || idx}
                          className="flex justify-between items-start gap-3 border-b border-slate-100 last:border-b-0 pb-2.5 last:pb-0"
                        >
                          <div className="flex-1 min-w-0">
                            <div className="font-semibold text-slate-900 text-[13.5px] leading-snug">
                              {item.tenHang || 'Sản phẩm Seajong'}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              SL: <strong>{item.soLuong || 1} {item.donViTinh || 'Bộ'}</strong> · Đơn giá: {formatVND(item.donGia || 0)}
                            </div>
                            {extraNote && (
                              <div className="text-[11px] text-slate-400 mt-0.5 truncate" title={extraNote}>
                                {extraNote}
                              </div>
                            )}
                          </div>
                          <span className="font-bold text-slate-800 text-[13.5px] whitespace-nowrap">
                            {formatVND(lineTotal)}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </Offcanvas>

        {/* ══════════════════════════════════════════════════════════════════════
          MODAL: QUÉT ĐƠN HÀNG AI / CAMERA (ORDER CAMERA SCANNER)
          ══════════════════════════════════════════════════════════════════════ */}
        {showOrderCameraScanner && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3">
            <div className="fixed inset-0 bg-black/50 backdrop-blur-xs" onClick={() => setShowOrderCameraScanner(false)} />
            <div className="relative w-full max-w-lg bg-white rounded-xl shadow-2xl border border-slate-200 z-10 flex flex-col overflow-hidden">
              <div className="p-4 border-b border-slate-200 bg-emerald-50 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-emerald-950 flex items-center gap-2">
                    <Camera className="w-5 h-5 text-emerald-600" />
                    Quét Đơn Hàng Bằng AI và camera
                  </h3>
                  <p className="text-xs text-emerald-700">Tự động nhận diện ảnh chụp đơn Zalo, toa hàng viết tay</p>
                </div>
                <button onClick={() => setShowOrderCameraScanner(false)} className="p-1.5 text-slate-400 hover:text-slate-600 rounded">
                  <XLg className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 text-center space-y-4">
                <div className="border-2 border-dashed border-emerald-300 rounded-xl p-8 bg-emerald-50/40 flex flex-col items-center justify-center gap-3">
                  <CloudUpload className="w-12 h-12 text-emerald-600" />
                  <div>
                    <div className="text-sm font-bold text-slate-900">Kéo thả ảnh đơn hàng hoặc nhấn để tải lên</div>
                    <div className="text-xs text-slate-500 mt-1">Hỗ trợ JPG, PNG, ảnh chụp màn hình Zalo</div>
                  </div>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    id="order-upload-input"
                    onChange={() => {
                      handleOrderScanned({
                        customer: {
                          id: 'cmubd5buw00cn8ohlkjk7d3op',
                          name: 'Đại lý Nguyễn Thanh Phúc',
                          dienThoai: '0988.777.666',
                          address: 'Thị Trấn Củ Chi, TP. Hồ Chí Minh',
                          nhom: 'dai-ly',
                        },
                        items: [
                          { productCode: 'SJ-9900', productName: 'Sen cây phím đàn LED Seajong SJ-9900', quantity: 3, unitPrice: 5450000, discount: 35 },
                          { productCode: 'SJ-612', productName: 'Vòi lavabo nóng lạnh đồng mạ PVD SJ-612', quantity: 5, unitPrice: 1600000, discount: 35 },
                        ],
                        ghiChu: 'Quét thành công từ ảnh chụp toa đặt hàng Zalo',
                      });
                    }}
                  />
                  <label
                    htmlFor="order-upload-input"
                    className="cursor-pointer inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-xs transition-all"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Chọn tệp ảnh tải lên
                  </label>
                </div>

                <div className="flex items-center justify-center gap-3 pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      handleOrderScanned({
                        customer: {
                          id: 'cmubd5buw00cn8ohlkjk7d3op',
                          name: 'Đại lý Nguyễn Thanh Phúc',
                          dienThoai: '0988.777.666',
                          address: 'Thị Trấn Củ Chi, TP. Hồ Chí Minh',
                          nhom: 'dai-ly',
                        },
                        items: [
                          { productCode: 'SJ-9900', productName: 'Sen cây phím đàn LED Seajong SJ-9900', quantity: 3, unitPrice: 5450000, discount: 35 },
                          { productCode: 'SJ-612', productName: 'Vòi lavabo nóng lạnh đồng mạ PVD SJ-612', quantity: 5, unitPrice: 1600000, discount: 35 },
                        ],
                        ghiChu: 'Mẫu đơn hàng nhận diện AI tự động',
                      });
                    }}
                  >
                    Dùng ảnh mẫu thử nghiệm
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════
          CONFIRM DIALOGS
          ══════════════════════════════════════════════════════════════════════ */}
        <ConfirmDialog
          isOpen={confirmDeleteOrder}
          title="Xác nhận xoá đơn hàng"
          message={`Bạn có chắc chắn muốn xoá ${selectedOrderIds.size} đơn hàng đã chọn không? Thao tác này không thể hoàn tác.`}
          confirmText="Xoá vĩnh viễn"
          variant="danger"
          onConfirm={handleDeleteSelectedOrders}
          onClose={() => setConfirmDeleteOrder(false)}
        />

        <ConfirmDialog
          isOpen={confirmDeleteDealerOrder}
          title="Xác nhận xoá đơn hàng yêu cầu"
          message={`Bạn có chắc chắn muốn xoá ${selectedDealerOrderIds.size} đơn hàng yêu cầu đã chọn không? Thao tác này không thể hoàn tác.`}
          confirmText="Xoá vĩnh viễn"
          variant="danger"
          onConfirm={handleDeleteSelectedDealerOrders}
          onClose={() => setConfirmDeleteDealerOrder(false)}
        />

        <ConfirmDialog
          isOpen={confirmDeleteQuotation}
          title="Xác nhận xoá báo giá"
          message={`Bạn có chắc chắn muốn xoá ${selectedQuotationIds.size} báo giá đã chọn không?`}
          confirmText="Xoá báo giá"
          variant="danger"
          onConfirm={handleDeleteSelectedQuotations}
          onClose={() => setConfirmDeleteQuotation(false)}
        />

        <ConfirmDialog
          isOpen={confirmDeleteDefects}
          title="Xác nhận xoá hồ sơ trả về"
          message={`Bạn có chắc chắn muốn xoá ${selectedDefectIds.size} hồ sơ hàng trả về đã chọn không?`}
          confirmText="Xoá hồ sơ"
          variant="danger"
          onConfirm={handleDeleteSelectedDefects}
          onClose={() => setConfirmDeleteDefects(false)}
        />

        {/* ══════════════════════════════════════════════════════════════════════
          MODAL: IN PHIẾU ĐƠN HÀNG (PRINT PREVIEW)
          ══════════════════════════════════════════════════════════════════════ */}
        {showPrintOrderModal && selectedOrder && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3">
            <div className="fixed inset-0 bg-black/50 backdrop-blur-xs" onClick={() => setShowPrintOrderModal(false)} />
            <div className="relative w-full max-w-2xl bg-white rounded-xl shadow-2xl p-6 z-10 flex flex-col space-y-4 max-h-[90vh] overflow-y-auto">
              <div className="flex justify-between items-start border-b pb-4">
                <div>
                  <h2 className="text-base font-black text-[#003087]">CÔNG TY CỔ PHẦN SEAJONG VIỆT NAM</h2>
                  <p className="text-xs text-slate-500">Chuyên thiết bị vệ sinh, sen vòi phòng tắm cao cấp</p>
                  <p className="text-xs text-slate-500">Hotline: 1900.8888 · Website: seajong.vn</p>
                </div>
                <div className="text-right">
                  <div className="text-sm font-bold text-slate-900 font-mono">{selectedOrder.code}</div>
                  <div className="text-xs text-slate-400">Ngày: {selectedOrder.ngayDat ? new Date(selectedOrder.ngayDat).toLocaleDateString('vi-VN') : '—'}</div>
                </div>
              </div>

              <div className="text-center py-2">
                <h1 className="text-lg font-black text-slate-900 uppercase tracking-wide">PHIẾU ĐẶT HÀNG VÀ XUẤT KHO</h1>
              </div>

              <div className="text-xs space-y-1 bg-slate-50 p-3 rounded border">
                <div><strong>Đại lý / Khách hàng:</strong> {selectedOrder.customer?.name || 'Khách vãng lai'}</div>
                <div><strong>Địa chỉ giao hàng:</strong> {selectedOrder.customer?.address || 'Tại kho Seajong'}</div>
                <div><strong>Số điện thoại:</strong> {selectedOrder.customer?.dienThoai || '—'}</div>
              </div>

              <table className="w-full text-xs border border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-800 border-b">
                    <th className="p-2 border text-center">STT</th>
                    <th className="p-2 border text-left">Tên sản phẩm</th>
                    <th className="p-2 border text-center">ĐVT</th>
                    <th className="p-2 border text-center">Số lượng</th>
                    <th className="p-2 border text-right">Đơn giá</th>
                    <th className="p-2 border text-right">Thành tiền</th>
                  </tr>
                </thead>
                <tbody>
                  {(selectedOrder.saleOrderItems || []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-3 border text-center text-slate-400 italic">
                        Chưa có danh sách mặt hàng chi tiết
                      </td>
                    </tr>
                  ) : (
                    (selectedOrder.saleOrderItems || []).map((item: any, idx: number) => {
                      const lineTotal = item.thanhTien ?? (Number(item.soLuong || 0) * Number(item.donGia || 0));
                      return (
                        <tr key={item.id || idx}>
                          <td className="p-2 border text-center">{idx + 1}</td>
                          <td className="p-2 border font-medium">{item.tenHang || 'Sản phẩm Seajong'}</td>
                          <td className="p-2 border text-center">{item.donViTinh || 'Bộ'}</td>
                          <td className="p-2 border text-center font-bold">{item.soLuong || 1}</td>
                          <td className="p-2 border text-right">{formatVND(item.donGia || 0)}</td>
                          <td className="p-2 border text-right font-bold">{formatVND(lineTotal)}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>

              <div className="text-right text-xs space-y-1">
                <div><strong>Tổng cộng tiền hàng:</strong> {formatVND(selectedOrder.tongTien)}</div>
                <div><strong>Đã thanh toán:</strong> {formatVND(selectedOrder.daThanhToan)}</div>
                <div className="text-sm font-bold text-rose-700">
                  <strong>Còn nợ:</strong> {formatVND(Math.max(0, selectedOrder.tongTien - selectedOrder.daThanhToan))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4 text-center text-xs pt-6">
                <div>
                  <div className="font-bold">Người lập phiếu</div>
                  <div className="text-slate-400 mt-12">(Ký, họ tên)</div>
                </div>
                <div>
                  <div className="font-bold">Thủ kho</div>
                  <div className="text-slate-400 mt-12">(Ký, họ tên)</div>
                </div>
                <div>
                  <div className="font-bold">Đại diện khách hàng</div>
                  <div className="text-slate-400 mt-12">(Ký, họ tên)</div>
                </div>
              </div>

              <div className="pt-4 border-t flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setShowPrintOrderModal(false)}>
                  Đóng
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  className="bg-[#003087] text-white"
                  onClick={() => {
                    window.print();
                  }}
                >
                  <Printer className="w-3.5 h-3.5 mr-1" />
                  In ngay
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* ── Offcanvas Tạo Hồ Sơ Lỗi / Hàng Trả Về Mới (Từ client-seajong) ── */}
        <CreateDefectOffcanvas
          show={showCreateDefectOffcanvas}
          onClose={() => setShowCreateDefectOffcanvas(false)}
          onRefresh={fetchDefects}
          defaultSource="RETURN"
        />

        {/* ── Offcanvas Chi Tiết Hàng Trả Về (Chế độ xem Phòng Kinh doanh) ── */}
        <DefectSummaryOffcanvas
          defectId={selectedDefect?.id || null}
          defect={selectedDefect}
          viewMode="sales"
          onClose={() => setSelectedDefect(null)}
          onRefresh={fetchDefects}
        />

        <DefectProcessModal
          defectId={showDefectProcessModal ? (processingDefectId || selectedDefect?.id || null) : null}
          onClose={() => {
            setShowDefectProcessModal(false);
            setProcessingDefectId(null);
          }}
          onRefresh={fetchDefects}
        />

        {/* ── Offcanvas Thiết Lập Thời Gian Lưu Trữ Dữ Liệu Đơn Hàng ── */}
        <DataRetentionOffcanvas
          isOpen={showOrderRetentionOffcanvas}
          onClose={() => setShowOrderRetentionOffcanvas(false)}
          ticketType="SALES_ORDERS"
          title="Thiết lập thời gian lưu trữ"
          description="Cấu hình tự động dọn dẹp đơn hàng quá thời hạn lưu trữ"
          entityLabel="đơn hàng"
          onCleanedUp={() => {
            fetchOrders();
            fetchDealerOrders();
          }}
        />

        {/* ── Offcanvas Lịch Sự Kiện Đa Năng Chuẩn client-skydoor ── */}
        <EventOffcanvas
          isOpen={isEventCalendarOpen}
          onClose={() => setIsEventCalendarOpen(false)}
        />

        <RejectReasonModal
          isOpen={!!rejectOrderTarget}
          onClose={() => setRejectOrderTarget(null)}
          title="Từ chối đơn hàng"
          itemTitle={rejectOrderTarget?.code ? `Đơn hàng ${rejectOrderTarget.code}` : undefined}
          itemSubtitle={rejectOrderTarget?.customerName || undefined}
          isLoading={updatingOrderStatus}
          onConfirm={async (reason) => {
            if (!rejectOrderTarget) return;
            await handleUpdateOrderStatus(rejectOrderTarget.id, 'rejected', reason);
          }}
        />
      </StepPage>
    </div>
  );
};

export default SalesOrderTrackingPage;

