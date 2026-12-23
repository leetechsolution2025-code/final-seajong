import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Bell,
  CheckCheck,
  AlertCircle,
  CheckCircle2,
  Info,
  ArrowRight,
  ShieldAlert,
  Trash2,
  Loader2,
  ChevronRight,
  ArrowLeft,
  User,
  Clock,
  Search
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useDepartment } from '../../context/DepartmentContext';
import { useToast } from '../ui/Toast';
import { Button, RejectReasonModal } from '../common';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { PayrollReviewModal } from '../departments/finance/PayrollReviewModal';

export interface NotificationItem {
  id: string;
  notificationId?: string;
  title: string;
  content: string;
  type: 'info' | 'success' | 'warning' | 'urgent';
  department: string;
  sender: string;
  time: string;
  isRead: boolean;
  priority?: string;
  priorityLevel?: string;
  link?: string;
  entityType?: string | null;
  entityId?: string | null;
  createdAt?: string;
  slipType?: 'ATTENDANCE_SLIP' | 'PAYSLIP' | null;
  slipData?: any;
  employeeId?: string | null;
  month?: number | null;
  year?: number | null;
  isSlipConfirmed?: boolean;
  processingStatus?: 'resolved' | 'pending';
}

/** Loại bỏ emoji/icon thừa đứng trước tiêu đề thông báo */
const stripLeadingEmoji = (text?: string): string => {
  if (!text) return '';
  return text.replace(/^[\p{Extended_Pictographic}\u2600-\u27BF\uFE0F\u200D\s]+/u, '').trim() || text.trim();
};

/** Nhận diện thông báo yêu cầu phê duyệt (đơn hàng, đơn mua, lệnh chi, tạm ứng, tờ trình...) */
const isApprovalNotificationItem = (item?: NotificationItem | null): boolean => {
  if (!item) return false;
  if (item.entityType === 'attendance_explanation') return false;
  const titleLower = String(item.title || '').toLowerCase();
  const contentLower = String(item.content || '').toLowerCase();
  // Bỏ qua các thông báo kết quả đã duyệt / đã từ chối
  if (
    item.type === 'success' ||
    titleLower.includes('đã được duyệt') ||
    titleLower.includes('đã phê duyệt') ||
    titleLower.includes('đã từ chối')
  ) {
    return false;
  }
  const entType = String(item.entityType || '').toLowerCase();
  if (
    [
      'sale_order',
      'purchase_order',
      'payment_order',
      'advance_payment',
      'approval_document',
      'approval_request',
      'personal_request',
    ].includes(entType)
  ) {
    return true;
  }
  if (item.link === '/board/approvals') return true;
  return /cần duyệt|trình duyệt|trình giám đốc|chờ.*phê duyệt|yêu cầu.*duyệt/i.test(`${titleLower} ${contentLower}`);
};

/** Trích xuất mã chứng từ (VD: DBH-20261223-01, DH-20261219-0001, YCCHI-..., YC-..., LC-...) */
const extractDocCodeFromNotification = (item?: NotificationItem | null): string => {
  if (!item) return '';
  const text = `${item.title || ''} ${item.content || ''}`;
  const m = text.match(/\b((?:DBH|DH|PO|YCCHI|YC|LC|CNPT|CNKH|PC|PT|TT)-[A-Z0-9-]+)\b/i);
  return m ? m[1].trim() : '';
};

interface NotificationOffcanvasProps {
  isOpen: boolean;
  onClose: () => void;
  onUnreadChange?: (count: number) => void;
}

export const NotificationOffcanvas: React.FC<NotificationOffcanvasProps> = ({
  isOpen,
  onClose,
  onUnreadChange,
}) => {
  const { user } = useAuth();
  const { setActiveMenuKey } = useDepartment();
  const toast = useToast();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [resolvedApprovalDocIdMap, setResolvedApprovalDocIdMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState<boolean>(false);
  const [tab, setTab] = useState<'all' | 'unread' | 'urgent'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Quản lý 2 slide: Slide 1 (Danh sách), Slide 2 (Chi tiết)
  const [activeSlide, setActiveSlide] = useState<1 | 2>(1);
  const [selectedNotif, setSelectedNotif] = useState<NotificationItem | null>(null);
  const [confirmingSlip, setConfirmingSlip] = useState<boolean>(false);
  const [payrollReviewTarget, setPayrollReviewTarget] = useState<{
    month: number;
    year: number;
    mode: 'accounting' | 'director';
  } | null>(null);

  const handleConfirmSlip = async (item: NotificationItem) => {
    if (!item.slipType || item.isSlipConfirmed || confirmingSlip) return;
    setConfirmingSlip(true);
    try {
      const token = sessionStorage.getItem('seajong_token') || localStorage.getItem('seajong_token');
      const endpoint =
        item.slipType === 'ATTENDANCE_SLIP'
          ? '/api/hr/attendance/confirm'
          : '/api/hr/payroll/confirm';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(user?.id ? { 'x-chat-user-id': user.id } : {}),
        },
        body: JSON.stringify({
          employeeId: item.employeeId,
          month: item.month || item.slipData?.month,
          year: item.year || item.slipData?.year,
        }),
      });
      if (res.ok) {
        setNotifications((prev) =>
          prev.map((n) => (n.id === item.id ? { ...n, isSlipConfirmed: true } : n))
        );
        setSelectedNotif((prev) => (prev && prev.id === item.id ? { ...prev, isSlipConfirmed: true } : prev));
        window.dispatchEvent(new CustomEvent('attendance-updated'));
      }
    } catch (err) {
      console.error('Lỗi xác nhận phiếu:', err);
    } finally {
      setConfirmingSlip(false);
    }
  };

  // Quản lý ConfirmDialog & RejectReasonModal
  const [itemToDelete, setItemToDelete] = useState<NotificationItem | null>(null);
  const [isConfirmClearAllOpen, setIsConfirmClearAllOpen] = useState<boolean>(false);
  const [rejectTarget, setRejectTarget] = useState<{
    item: NotificationItem;
    mode: 'attendance_explanation' | 'approval';
  } | null>(null);
  const [explanationActionLoading, setExplanationActionLoading] = useState<'approved' | 'rejected' | null>(null);
  const [explanationHandledMap, setExplanationHandledMap] = useState<Record<string, 'approved' | 'rejected'>>({});

  const fetchNotifications = useCallback(async () => {
    try {
      setLoading(true);
      const token = sessionStorage.getItem('seajong_token') || localStorage.getItem('seajong_token');
      const res = await fetch('/api/notifications', {
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(user?.id ? { 'x-chat-user-id': user.id } : {}),
        },
      });

      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.notifications)) {
          setNotifications(data.notifications);
          const unread = typeof data.unreadCount === 'number'
            ? data.unreadCount
            : data.notifications.filter((n: NotificationItem) => !n.isRead).length;
          onUnreadChange?.(unread);
        }
      }
    } catch (err) {
      console.error('Lỗi tải danh sách thông báo:', err);
    } finally {
      setLoading(false);
    }
  }, [user?.id, onUnreadChange]);

  useEffect(() => {
    if (isOpen) {
      setActiveSlide(1); // Mặc định mở ở Slide 1
      setSelectedNotif(null);
      setSearchQuery('');
      fetchNotifications();
    }
  }, [isOpen, fetchNotifications]);

  if (!isOpen) return null;

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const markAsRead = async (id: string) => {
    const target = notifications.find((n) => n.id === id);
    if (!target || target.isRead) return;

    setNotifications((prev) =>
      prev.map((item) => (item.id === id ? { ...item, isRead: true } : item))
    );
    const newCount = Math.max(0, unreadCount - 1);
    onUnreadChange?.(newCount);

    try {
      const token = sessionStorage.getItem('seajong_token') || localStorage.getItem('seajong_token');
      await fetch(`/api/notifications/${id}/read`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(user?.id ? { 'x-chat-user-id': user.id } : {}),
        },
      });
    } catch (err) {
      console.error('Lỗi đánh dấu đã đọc:', err);
    }
  };

  const markAllAsRead = async () => {
    if (unreadCount === 0) return;
    setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
    onUnreadChange?.(0);

    try {
      const token = sessionStorage.getItem('seajong_token') || localStorage.getItem('seajong_token');
      await fetch('/api/notifications/read-all', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(user?.id ? { 'x-chat-user-id': user.id } : {}),
        },
      });
    } catch (err) {
      console.error('Lỗi đánh dấu tất cả đã đọc:', err);
    }
  };

  const clearAll = async () => {
    if (notifications.length === 0) return;
    setNotifications([]);
    setSelectedNotif(null);
    setActiveSlide(1);
    onUnreadChange?.(0);

    try {
      const token = sessionStorage.getItem('seajong_token') || localStorage.getItem('seajong_token');
      await fetch('/api/notifications', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(user?.id ? { 'x-chat-user-id': user.id } : {}),
        },
      });
    } catch (err) {
      console.error('Lỗi xoá tất cả thông báo:', err);
    }
  };

  const deleteSingle = async (id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
    if (selectedNotif?.id === id) {
      setActiveSlide(1);
      setSelectedNotif(null);
    }

    try {
      const token = sessionStorage.getItem('seajong_token') || localStorage.getItem('seajong_token');
      await fetch(`/api/notifications/${id}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(user?.id ? { 'x-chat-user-id': user.id } : {}),
        },
      });
    } catch (err) {
      console.error('Lỗi xoá thông báo:', err);
    }
  };

  const handleOpenDetail = (item: NotificationItem) => {
    markAsRead(item.id);
    const notifKey = String(item.entityId || item.id);
    if (item.entityType === 'attendance_explanation' && item.entityId && !explanationHandledMap[item.entityId]) {
      fetch(`/api/personal-requests/${item.entityId}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((reqData) => {
          const st = String(reqData?.status || '').toLowerCase();
          if (st === 'approved' || st === 'rejected') {
            setExplanationHandledMap((prev) => ({
              ...prev,
              [String(item.entityId)]: st as 'approved' | 'rejected',
            }));
          }
        })
        .catch(() => {});
    }
    if (isApprovalNotificationItem(item) && !explanationHandledMap[notifKey]) {
      const entType = String(item.entityType || '').toLowerCase();
      const docCode = extractDocCodeFromNotification(item);

      if (entType === 'personal_request' && item.entityId) {
        fetch(`/api/personal-requests/${encodeURIComponent(String(item.entityId))}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((reqData) => {
            const st = String(reqData?.status || '').toLowerCase();
            if (st === 'approved' || st === 'rejected') {
              setExplanationHandledMap((prev) => ({
                ...prev,
                [notifKey]: st as 'approved' | 'rejected',
              }));
            }
          })
          .catch(() => {});
      } else if (entType === 'sale_order' && item.entityId) {
        fetch(`/api/plan-finance/sales/${encodeURIComponent(String(item.entityId))}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((orderData) => {
            const st = String(orderData?.keToanDuyet || '').toLowerCase();
            if (st === 'approved' || st === 'rejected') {
              setExplanationHandledMap((prev) => ({
                ...prev,
                [notifKey]: st as 'approved' | 'rejected',
              }));
            }
          })
          .catch(() => {});
      } else {
        // Kiểm tra trạng thái trực tiếp hoặc tra cứu trong /api/approval-documents
        const checkByList = () =>
          fetch('/api/approval-documents')
            .then((r) => (r.ok ? r.json() : []))
            .then((docs: any) => {
              const list: any[] = Array.isArray(docs) ? docs : Array.isArray(docs?.items) ? docs.items : [];
              const matched = list.find(
                (d) =>
                  (item.entityId && (String(d.id) === String(item.entityId) || String(d.entityId || '') === String(item.entityId))) ||
                  (docCode && (String(d.code || '').toUpperCase() === docCode.toUpperCase() || String(d.title || '').toUpperCase().includes(docCode.toUpperCase())))
              );
              if (matched) {
                setResolvedApprovalDocIdMap((prev) => ({ ...prev, [notifKey]: String(matched.id) }));
                const st = String(matched.status || '').toLowerCase();
                if (st === 'approved' || st === 'rejected') {
                  setExplanationHandledMap((prev) => ({
                    ...prev,
                    [notifKey]: st as 'approved' | 'rejected',
                  }));
                }
              }
            })
            .catch(() => {});

        if (item.entityId) {
          fetch(`/api/approval-documents/${encodeURIComponent(String(item.entityId))}/status`)
            .then((r) => (r.ok ? r.json() : null))
            .then((docData) => {
              if (docData && docData.status) {
                setResolvedApprovalDocIdMap((prev) => ({ ...prev, [notifKey]: String(item.entityId) }));
                const st = String(docData.status || '').toLowerCase();
                if (st === 'approved' || st === 'rejected') {
                  setExplanationHandledMap((prev) => ({
                    ...prev,
                    [notifKey]: st as 'approved' | 'rejected',
                  }));
                }
              } else {
                checkByList();
              }
            })
            .catch(checkByList);
        } else {
          checkByList();
        }
      }
    }
    if ((item.entityType === 'hr_payroll_review' || item.entityType === 'payroll') && item.entityId) {
      const mMatch = String(item.entityId).match(/(\d{4})[-]?(\d{2})/);
      if (mMatch) {
        setPayrollReviewTarget({
          year: parseInt(mMatch[1], 10),
          month: parseInt(mMatch[2], 10),
          mode: item.entityType === 'payroll' ? 'director' : 'accounting',
        });
        return;
      }
    }
    setSelectedNotif(item);
    setActiveSlide(2);
  };

  const handleOpenApprovalCenterFocus = (item: NotificationItem) => {
    const notifKey = String(item.entityId || item.id);
    const focusPayload = {
      documentId: resolvedApprovalDocIdMap[notifKey] || item.entityId || '',
      entityId: item.entityId || '',
      entityType: item.entityType || '',
      code: extractDocCodeFromNotification(item),
      title: stripLeadingEmoji(item.title),
    };
    try {
      sessionStorage.setItem('seajong_focus_approval_target', JSON.stringify(focusPayload));
    } catch {}
    onClose();
    setActiveMenuKey('approvals');
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('seajong:focus-approval-item', { detail: focusPayload }));
    }, 120);
  };

  const handleQuickApprovalAction = async (
    item: NotificationItem,
    decision: 'approved' | 'rejected',
    rejectionReason?: string
  ) => {
    const notifKey = String(item.entityId || item.id);
    const entType = String(item.entityType || '').toLowerCase();
    const approverName = user?.name || 'Ban Giám đốc';
    setExplanationActionLoading(decision);

    try {
      let res: Response;
      if (entType === 'personal_request' && item.entityId) {
        res = await fetch(`/api/personal-requests/${encodeURIComponent(String(item.entityId))}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: decision,
            reviewerName: approverName,
            ...(decision === 'rejected' && rejectionReason
              ? { note: rejectionReason, rejectionReason, reviewNote: rejectionReason }
              : {}),
          }),
        });
      } else if (entType === 'sale_order' && item.entityId) {
        res = await fetch(`/api/plan-finance/sales/${encodeURIComponent(String(item.entityId))}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            keToanDuyet: decision,
            ...(decision === 'rejected'
              ? { trangThai: 'cancelled', ...(rejectionReason ? { rejectionReason, ghiChu: rejectionReason } : {}) }
              : {}),
          }),
        });
      } else {
        let targetDocId = resolvedApprovalDocIdMap[notifKey] || String(item.entityId || '');
        if (!targetDocId) {
          const docCode = extractDocCodeFromNotification(item);
          const listRes = await fetch('/api/approval-documents');
          if (listRes.ok) {
            const docs: any = await listRes.json();
            const list: any[] = Array.isArray(docs) ? docs : Array.isArray(docs?.items) ? docs.items : [];
            const matched = list.find(
              (d) =>
                docCode &&
                (String(d.code || '').toUpperCase() === docCode.toUpperCase() ||
                  String(d.title || '').toUpperCase().includes(docCode.toUpperCase()))
            );
            if (matched?.id) targetDocId = String(matched.id);
          }
        }
        if (!targetDocId) {
          toast.error('Không tìm thấy hồ sơ', 'Không xác định được mã hồ sơ phê duyệt tương ứng.');
          return;
        }
        res = await fetch(`/api/approval-documents/${encodeURIComponent(targetDocId)}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: decision,
            approverName,
            ...(decision === 'rejected' && rejectionReason
              ? { rejectionReason, reason: rejectionReason, note: rejectionReason }
              : {}),
          }),
        });
      }

      if (res.ok) {
        setExplanationHandledMap((prev) => ({ ...prev, [notifKey]: decision }));
        toast.success(
          decision === 'approved' ? 'Đã phê duyệt yêu cầu' : 'Đã từ chối yêu cầu',
          stripLeadingEmoji(item.title)
        );
        fetchNotifications();
        window.dispatchEvent(new Event('seajong_notifications_updated'));
        window.dispatchEvent(new CustomEvent('seajong_approval_documents_updated'));
        window.dispatchEvent(new CustomEvent('seajong_finance_updated'));
        window.dispatchEvent(new CustomEvent('seajong_personal_requests_updated'));
        window.dispatchEvent(new CustomEvent('attendance-updated'));
        onClose();
      } else if (res.status === 409) {
        const errData = await res.json().catch(() => ({}));
        const st = errData?.status === 'rejected' ? 'rejected' : 'approved';
        setExplanationHandledMap((prev) => ({ ...prev, [notifKey]: st }));
        toast.info('Hồ sơ đã được xử lý trước đó', st === 'approved' ? 'Hồ sơ này đã được phê duyệt.' : 'Hồ sơ này đã bị từ chối.');
      } else {
        const errData = await res.json().catch(() => ({}));
        toast.error('Không thể xử lý yêu cầu', errData?.error || `Lỗi máy chủ (HTTP ${res.status})`);
      }
    } catch (err: any) {
      toast.error('Lỗi kết nối', err?.message || 'Không thể gửi yêu cầu phê duyệt');
    } finally {
      setExplanationActionLoading(null);
    }
  };

  // Định dạng hiển thị người gửi | phòng ban
  const getSenderAndDept = (item: NotificationItem) => {
    let s = (item.sender || '').trim();
    if (!s || s.includes('Công ty cổ phần') || s.includes('Seajong Faucet') || s.toLowerCase().includes('admin')) {
      s = 'Ban Quản trị';
    }
    const d = (item.department || '').trim();
    if (d && d !== 'Hệ thống') {
      return `${s} | ${d}`;
    }
    return s;
  };

  // Lọc theo Tab và Từ khóa tìm kiếm
  const filtered = notifications.filter((item) => {
    if (tab === 'unread' && item.isRead) return false;
    if (tab === 'urgent' && item.type !== 'urgent' && item.priorityLevel !== 'urgent') return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const matchTitle = (item.title || '').toLowerCase().includes(q);
      const matchContent = (item.content || '').toLowerCase().includes(q);
      const matchSender = (item.sender || '').toLowerCase().includes(q);
      const matchDept = (item.department || '').toLowerCase().includes(q);
      return matchTitle || matchContent || matchSender || matchDept;
    }

    return true;
  });

  const getPriorityBadge = (item: NotificationItem) => {
    const pLevel = item.priorityLevel || (item.type === 'urgent' ? 'urgent' : 'normal');
    if (pLevel === 'urgent') {
      return {
        label: 'Khẩn cấp',
        className: 'bg-rose-50 text-rose-700 border-rose-200',
        dot: 'bg-rose-500',
      };
    }
    if (pLevel === 'high') {
      return {
        label: 'Ưu tiên cao',
        className: 'bg-amber-50 text-amber-700 border-amber-200',
        dot: 'bg-amber-500',
      };
    }
    if (pLevel === 'low') {
      return {
        label: 'Thấp',
        className: 'bg-slate-50 text-slate-600 border-slate-200',
        dot: 'bg-slate-400',
      };
    }
    return {
      label: 'Bình thường',
      className: 'bg-sky-50 text-sky-700 border-sky-200',
      dot: 'bg-sky-500',
    };
  };

  const renderContentLines = (text: string) => {
    if (!text) return null;
    const lines = text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('---'));

    return (
      <div className="space-y-2">
        {lines.map((line, idx) => {
          const parts = line.split(/(\*\*[^*]+\*\*)/g);
          return (
            <p key={idx} className="text-sm text-slate-700 leading-relaxed">
              {parts.map((part, pIdx) => {
                if (part.startsWith('**') && part.endsWith('**')) {
                  return (
                    <strong key={pIdx} className="font-semibold text-slate-900">
                      {part.slice(2, -2)}
                    </strong>
                  );
                }
                return part;
              })}
            </p>
          );
        })}
      </div>
    );
  };

  return (
    <>
      <div className="fixed inset-0 z-50 overflow-hidden">
        {/* Backdrop */}
        <div
          className="absolute inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity animate-fade-in"
          onClick={onClose}
        />

        {/* Drawer - tuân thủ chuẩn AGENTS.md width 400px */}
        <div className="fixed inset-0 md:inset-y-0 md:left-auto md:right-0 max-w-full flex pl-0 md:pl-10 pointer-events-none">
          <div 
            className="offcanvas-panel pointer-events-auto w-full sm:w-[400px] max-w-[400px] h-full bg-white shadow-2xl flex flex-col border-0 sm:border-l border-slate-200 animate-slide-left overflow-hidden"
            style={{ width: '400px' }}
          >

            {/* HEADER CHUẨN ĐỒNG BỘ TOÀN DỰ ÁN */}
            <div className="offcanvas-header bg-slate-50/90 border-b border-slate-200 py-3.5 px-4 flex items-center justify-between shrink-0">
              {activeSlide === 1 ? (
                <div className="offcanvas-header-content flex items-center gap-3 min-w-0 flex-1">
                  <div 
                    className="offcanvas-header-icon shrink-0"
                    style={{
                      background: 'linear-gradient(135deg, rgba(2, 132, 199, 0.1) 0%, rgba(2, 132, 199, 0.18) 100%)',
                      color: '#0284c7',
                      borderColor: 'rgba(2, 132, 199, 0.25)',
                    }}
                    aria-hidden="true"
                  >
                    <Bell className="w-5 h-5" />
                  </div>
                  <div className="offcanvas-header-text min-w-0 flex-1">
                    <h3 className="offcanvas-title">Trung tâm thông báo</h3>
                    <div className="offcanvas-description">
                      {unreadCount > 0 ? `${unreadCount} thông báo chưa đọc` : 'Tất cả đã đọc'}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="offcanvas-header-content flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setActiveSlide(1)}
                    className="px-2 py-1.5 -ml-1 rounded-lg text-slate-700 hover:text-cyan-600 hover:bg-slate-200/70 transition-colors flex items-center gap-1.5 text-sm font-semibold cursor-pointer"
                    title="Quay về danh sách thông báo"
                  >
                    <ArrowLeft className="w-4 h-4 text-cyan-600" />
                    <span>Quay lại</span>
                  </button>
                  <div className="h-4 w-px bg-slate-300 mx-1" />
                  <h3 className="offcanvas-title text-base">Chi tiết thông báo</h3>
                </div>
              )}

              <div className="flex items-center gap-1 shrink-0 ml-2">
                {activeSlide === 1 && unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={markAllAsRead}
                    className="p-1.5 rounded-lg text-slate-600 hover:text-cyan-600 hover:bg-slate-200/60 transition-colors text-xs flex items-center gap-1 font-semibold cursor-pointer"
                    title="Đánh dấu tất cả đã đọc"
                  >
                    <CheckCheck className="w-4 h-4 text-cyan-600" />
                    <span className="hidden sm:inline">Đã đọc hết</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onClose}
                  className="offcanvas-close-btn p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                  aria-label="Đóng bảng trượt"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* VÙNG CHỨA 2 SLIDE CHUYỂN ĐỘNG TRƯỢT NGANG (GPU translate3d mượt mà) */}
            <div className="flex-1 overflow-hidden relative w-full h-full">
              <div
                className="flex w-full h-full"
                style={{
                  transform: activeSlide === 1 ? 'translate3d(0%, 0, 0)' : 'translate3d(-100%, 0, 0)',
                  transition: 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
                  willChange: 'transform',
                }}
              >
                
                {/* ══════════════ SLIDE 1: DANH SÁCH THÔNG BÁO ══════════════ */}
                <div className="w-full min-w-full shrink-0 h-full flex flex-col bg-white overflow-hidden">
                  
                  {/* Hộp tìm kiếm thông báo */}
                  <div className="px-3.5 pt-2.5 pb-2 bg-slate-50/50 border-b border-slate-100 shrink-0">
                    <div className="relative flex items-center">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Tìm kiếm thông báo, người gửi, phòng ban..."
                        className="w-full pl-9 pr-8 py-1.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-cyan-500 transition-all text-slate-800 placeholder-slate-400"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          className="absolute right-2.5 p-1 rounded-full text-slate-400 hover:text-slate-600 cursor-pointer"
                          title="Xóa tìm kiếm"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Filter Tabs - chuẩn font size text-sm */}
                  <div className="flex items-center px-4 pt-2 border-b border-slate-100 gap-3 bg-white shrink-0">
                    <button
                      type="button"
                      onClick={() => setTab('all')}
                      className={`pb-2.5 text-sm font-semibold px-2 border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                        tab === 'all'
                          ? 'border-cyan-600 text-cyan-600'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <span>Tất cả</span>
                      <span
                        className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-none ${
                          tab === 'all'
                            ? 'bg-cyan-600 text-white'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {notifications.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('unread')}
                      className={`pb-2.5 text-sm font-semibold px-2 border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                        tab === 'unread'
                          ? 'border-cyan-600 text-cyan-600'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <span>Chưa đọc</span>
                      {unreadCount > 0 && (
                        <span
                          className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-none ${
                            tab === 'unread'
                              ? 'bg-cyan-600 text-white'
                              : 'bg-rose-500 text-white'
                          }`}
                        >
                          {unreadCount}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('urgent')}
                      className={`pb-2.5 text-sm font-semibold px-2 border-b-2 transition-colors cursor-pointer ${
                        tab === 'urgent'
                          ? 'border-cyan-600 text-cyan-600'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Khẩn cấp
                    </button>
                  </div>

                  {/* Danh sách items của Slide 1 */}
                  <div className="flex-1 overflow-y-auto p-3 space-y-2">
                    {loading && notifications.length === 0 ? (
                      <div className="h-64 flex flex-col items-center justify-center text-slate-400">
                        <Loader2 className="w-8 h-8 text-cyan-600 animate-spin mb-2" />
                        <p className="text-sm font-medium">Đang tải thông báo...</p>
                      </div>
                    ) : filtered.length === 0 ? (
                      <div className="h-64 flex flex-col items-center justify-center text-slate-400">
                        <CheckCircle2 className="w-11 h-11 stroke-[1.5] text-slate-300 mb-2" />
                        <p className="text-sm font-medium">
                          {searchQuery ? 'Không tìm thấy thông báo phù hợp' : 'Không có thông báo nào'}
                        </p>
                      </div>
                    ) : (
                      filtered.map((item) => {
                        const priority = getPriorityBadge(item);
                        const senderAndDept = getSenderAndDept(item);

                        return (
                          <div
                            key={item.id}
                            onClick={() => handleOpenDetail(item)}
                            className={`p-2.5 rounded-xl border transition-all cursor-pointer relative group ${
                              !item.isRead
                                ? 'bg-sky-50/40 border-sky-200 shadow-xs hover:border-sky-300 hover:bg-sky-50/70'
                                : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/70'
                            }`}
                          >
                            {!item.isRead && (
                              <span className="absolute top-3 right-3 w-2 h-2 rounded-full bg-cyan-600 ring-2 ring-sky-100"></span>
                            )}

                            {/* Dòng 1: Nút xóa ở góc trên bên trái (icon only) + Mức độ ưu tiên + Thời gian */}
                            <div className="flex items-center gap-2 mb-1.5 pr-5">
                              {/* Nút Xoá ở góc trên bên trái mỗi thông báo */}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setItemToDelete(item);
                                }}
                                className="p-1 -ml-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
                                title="Xóa thông báo này"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>

                              <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-semibold border ${priority.className}`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${priority.dot}`}></span>
                                {priority.label}
                              </span>

                              {(() => {
                                const isResolved = item.processingStatus === 'resolved';
                                return (
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                                      isResolved
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : 'bg-amber-50 text-amber-700 border-amber-200'
                                    }`}
                                  >
                                    {isResolved ? 'Đã xử lý' : 'Chờ xử lý'}
                                  </span>
                                );
                              })()}

                              <span className="text-xs text-slate-500 font-medium">
                                {item.time}
                              </span>
                            </div>

                            {/* Dòng 2: Tiêu đề thông báo (bỏ icon/emoji đầu dòng, đã xử lý không in đậm) */}
                            <h4
                              className={`text-[13px] leading-snug group-hover:text-sky-700 transition-colors line-clamp-2 ${
                                item.processingStatus === 'resolved'
                                  ? 'font-normal text-slate-600'
                                  : 'font-bold text-slate-900'
                              }`}
                            >
                              {stripLeadingEmoji(item.title)}
                            </h4>

                            {/* Dòng 3: Người gửi | Bộ phận hoặc phòng ban + Mũi tên xem chi tiết */}
                            <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-between">
                              <div className="flex items-center gap-1.5 text-xs text-slate-600 truncate max-w-[260px]">
                                <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                <span className="text-slate-400 font-normal">Từ:</span>
                                <span className="font-semibold text-slate-700 truncate">
                                  {senderAndDept}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 text-xs font-semibold text-cyan-600 group-hover:translate-x-0.5 transition-transform shrink-0">
                                <span>Chi tiết</span>
                                <ChevronRight className="w-4 h-4" />
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Footer Slide 1 */}
                  <div className="p-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-500 shrink-0">
                    <span className="text-xs">Hệ thống thông báo Seajong ERP</span>
                    <button
                      type="button"
                      onClick={() => setIsConfirmClearAllOpen(true)}
                      disabled={notifications.length === 0}
                      className="text-xs text-slate-500 hover:text-rose-600 flex items-center gap-1 font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Xóa tất cả</span>
                    </button>
                  </div>
                </div>

                {/* ══════════════ SLIDE 2: CHI TIẾT THÔNG BÁO ══════════════ */}
                <div className="w-full min-w-full shrink-0 h-full flex flex-col bg-white overflow-hidden">
                  {selectedNotif ? (
                    <div className="flex-1 flex flex-col h-full overflow-hidden">
                      <div
                        className={`flex-1 min-h-0 p-4 flex flex-col gap-3 ${
                          selectedNotif.slipType === 'ATTENDANCE_SLIP' || selectedNotif.slipType === 'PAYSLIP'
                            ? 'overflow-y-auto'
                            : 'overflow-hidden'
                        }`}
                      >
                        
                        {/* Huy hiệu ưu tiên, trạng thái xử lý & thời gian */}
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5">
                            {(() => {
                              const priority = getPriorityBadge(selectedNotif);
                              return (
                                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border ${priority.className}`}>
                                  <span className={`w-1.5 h-1.5 rounded-full ${priority.dot}`}></span>
                                  Mức độ: {priority.label}
                                </span>
                              );
                            })()}
                            <span
                              className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs font-semibold border ${
                                selectedNotif.processingStatus === 'resolved'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-amber-50 text-amber-700 border-amber-200'
                              }`}
                            >
                              {selectedNotif.processingStatus === 'resolved' ? 'Đã xử lý' : 'Chờ xử lý'}
                            </span>
                          </div>

                          <span className="text-xs text-slate-500 font-medium flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {selectedNotif.time}
                          </span>
                        </div>

                        {/* Tiêu đề thông báo đầy đủ */}
                        <div className="pb-3 border-b border-slate-100">
                          <h3
                            className={`text-base leading-snug ${
                              selectedNotif.processingStatus === 'resolved'
                                ? 'font-normal text-slate-700'
                                : 'font-bold text-slate-900'
                            }`}
                          >
                            {stripLeadingEmoji(selectedNotif.title)}
                          </h3>
                        </div>

                        {/* Box thông tin nguồn gửi: Người gửi | Bộ phận hoặc phòng ban */}
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500 font-medium">Nguồn gửi:</span>
                            <span className="text-sm font-semibold text-slate-800">
                              {getSenderAndDept(selectedNotif)}
                            </span>
                          </div>
                        </div>

                        {/* Toàn bộ nội dung chi tiết (chiếm hết chiều cao khả dụng, cuộn khi dài) */}
                        <div
                          className={
                            selectedNotif.slipType === 'ATTENDANCE_SLIP' || selectedNotif.slipType === 'PAYSLIP'
                              ? 'space-y-1.5 shrink-0'
                              : 'flex-1 min-h-0 flex flex-col gap-1.5'
                          }
                        >
                          <label className="text-xs font-bold uppercase tracking-wider text-slate-500 shrink-0">
                            Nội dung chi tiết
                          </label>
                          <div
                            className={`p-3.5 rounded-xl bg-slate-50/60 border border-slate-200 ${
                              selectedNotif.slipType === 'ATTENDANCE_SLIP' || selectedNotif.slipType === 'PAYSLIP'
                                ? ''
                                : 'flex-1 min-h-0 overflow-y-auto'
                            }`}
                          >
                            {renderContentLines(selectedNotif.content)}
                          </div>
                        </div>

                        {/* Bảng chi tiết Phiếu chấm công nếu slipType === 'ATTENDANCE_SLIP' */}
                        {selectedNotif.slipType === 'ATTENDANCE_SLIP' && selectedNotif.slipData && (
                          <div className="space-y-3">
                            <div className="grid grid-cols-2 gap-2">
                              <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70">
                                <div className="text-[11px] text-slate-500 font-medium">Tổng ngày công</div>
                                <div className="text-[14px] font-bold text-emerald-600">
                                  {Number(selectedNotif.slipData.totalWorkdays || 0).toFixed(2)} / {selectedNotif.slipData.standardWorkDays || 26} ngày
                                </div>
                              </div>
                              <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70">
                                <div className="text-[11px] text-slate-500 font-medium">Nghỉ phép / KL</div>
                                <div className="text-[14px] font-bold text-blue-600">
                                  {selectedNotif.slipData.leaveDays || 0} ngày
                                </div>
                              </div>
                              <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70">
                                <div className="text-[11px] text-slate-500 font-medium">Tăng ca (OT)</div>
                                <div className="text-[14px] font-bold text-cyan-600">
                                  {Number(selectedNotif.slipData.otHours || 0).toFixed(1)} giờ
                                </div>
                              </div>
                              <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70">
                                <div className="text-[11px] text-slate-500 font-medium">Vi phạm muộn/sớm</div>
                                <div className="text-[14px] font-bold text-amber-600">
                                  {selectedNotif.slipData.violationMinutes || 0} phút
                                </div>
                              </div>
                            </div>

                            {Array.isArray(selectedNotif.slipData.days) && selectedNotif.slipData.days.length > 0 && (
                              <div className="border border-slate-200 rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                                <table className="w-full text-[11.5px]">
                                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold sticky top-0">
                                    <tr>
                                      <th className="py-1.5 px-2.5 text-left w-14">Ngày</th>
                                      <th className="py-1.5 px-1.5 text-center w-12">Mã</th>
                                      <th className="py-1.5 px-1.5 text-center w-12">Công</th>
                                      <th className="py-1.5 px-2.5 text-left">Chi tiết</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {selectedNotif.slipData.days.map((d: any) => (
                                      <tr key={d.day} className="hover:bg-slate-50/60">
                                        <td className="py-1.5 px-2.5 font-semibold text-slate-700">{d.dateStr}</td>
                                        <td className="py-1.5 px-1.5 text-center font-bold text-slate-700">{d.code}</td>
                                        <td className="py-1.5 px-1.5 text-center font-bold text-emerald-700">{Number(d.workday || 0).toFixed(1)}</td>
                                        <td className="py-1.5 px-2.5 text-slate-600">{d.label || '—'}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}

                            <button
                              type="button"
                              disabled={Boolean(selectedNotif.isSlipConfirmed) || confirmingSlip}
                              onClick={() => handleConfirmSlip(selectedNotif)}
                              className={`w-full py-2.5 px-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                                selectedNotif.isSlipConfirmed
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                              }`}
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              <span>
                                {selectedNotif.isSlipConfirmed
                                  ? 'Đã xác nhận bảng chấm công'
                                  : confirmingSlip
                                  ? 'Đang xác nhận...'
                                  : 'Xác nhận số liệu chấm công'}
                              </span>
                            </button>
                          </div>
                        )}

                        {/* Bảng chi tiết Phiếu lương nếu slipType === 'PAYSLIP' */}
                        {selectedNotif.slipType === 'PAYSLIP' && selectedNotif.slipData && (
                          <div className="space-y-2.5">
                            <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-2 text-[12.5px]">
                              <div className="flex justify-between py-1.5 border-b border-slate-100">
                                <span className="text-slate-500">Lương cơ bản định mức</span>
                                <span className="font-bold text-slate-800">
                                  {Number(selectedNotif.slipData.baseSalary || 0).toLocaleString('vi-VN')} đ
                                </span>
                              </div>
                              <div className="flex justify-between py-1.5 border-b border-slate-100">
                                <span className="text-slate-500">Ngày công thực tế / Ngày chuẩn</span>
                                <span className="font-bold text-slate-800">
                                  {Number(selectedNotif.slipData.totalWorkdays || 0).toFixed(2)} / {selectedNotif.slipData.standardWorkDays || 26} ngày
                                </span>
                              </div>
                              <div className="flex justify-between py-1.5 border-b border-slate-100">
                                <span className="text-slate-500">Lương theo ngày công</span>
                                <span className="font-bold text-slate-800">
                                  {Number(selectedNotif.slipData.salaryByWorkdays || 0).toLocaleString('vi-VN')} đ
                                </span>
                              </div>
                              <div className="flex justify-between py-1.5 border-b border-slate-100">
                                <span className="text-slate-500">Phụ cấp ăn ca</span>
                                <span className="font-semibold text-slate-700">
                                  {Number(selectedNotif.slipData.mealAllowanceTotal || 0).toLocaleString('vi-VN')} đ
                                </span>
                              </div>
                              <div className="flex justify-between py-1.5 border-b border-slate-100">
                                <span className="text-slate-500">Phụ cấp xăng xe, ĐT, thâm niên</span>
                                <span className="font-semibold text-slate-700">
                                  {Number(selectedNotif.slipData.otherAllowances || 0).toLocaleString('vi-VN')} đ
                                </span>
                              </div>
                              <div className="flex justify-between py-1.5 border-b border-slate-100">
                                <span className="text-slate-500">Lương làm thêm giờ ({Number(selectedNotif.slipData.otHours || 0).toFixed(1)}h)</span>
                                <span className="font-bold text-amber-600">
                                  {Number(selectedNotif.slipData.otSalary || 0).toLocaleString('vi-VN')} đ
                                </span>
                              </div>
                              <div className="flex justify-between py-1.5 border-b border-slate-100">
                                <span className="text-slate-500">Khấu trừ BHXH, BHYT, BHTN ({selectedNotif.slipData.insuranceRate || 10.5}%)</span>
                                <span className="font-bold text-rose-600">
                                  -{Number(selectedNotif.slipData.insuranceDeduction || 0).toLocaleString('vi-VN')} đ
                                </span>
                              </div>
                              {Number(selectedNotif.slipData.advanceDeduction || 0) > 0 && (
                                <div className="flex justify-between py-1.5 border-b border-slate-100">
                                  <span className="text-slate-500">Khấu trừ tạm ứng đã chi tiền</span>
                                  <span className="font-bold text-rose-600">
                                    -{Number(selectedNotif.slipData.advanceDeduction || 0).toLocaleString('vi-VN')} đ
                                  </span>
                                </div>
                              )}
                              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between mt-2">
                                <span className="font-bold text-emerald-900 text-[13px]">THỰC LĨNH</span>
                                <span className="font-bold text-emerald-700 text-[16px]">
                                  {Number(selectedNotif.slipData.netSalary || 0).toLocaleString('vi-VN')} đ
                                </span>
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={Boolean(selectedNotif.isSlipConfirmed) || confirmingSlip}
                              onClick={() => handleConfirmSlip(selectedNotif)}
                              className={`w-full py-2.5 px-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                                selectedNotif.isSlipConfirmed
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                              }`}
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              <span>
                                {selectedNotif.isSlipConfirmed
                                  ? 'Đã xác nhận phiếu lương'
                                  : confirmingSlip
                                  ? 'Đang xác nhận...'
                                  : 'Xác nhận phiếu lương'}
                              </span>
                            </button>
                          </div>
                        )}

                        {(selectedNotif.entityType === 'hr_payroll_review' || selectedNotif.entityType === 'payroll') && selectedNotif.entityId && (
                          <div className="pt-2">
                            <button
                              type="button"
                              onClick={() => {
                                const mMatch = String(selectedNotif.entityId).match(/(\d{4})[-]?(\d{2})/);
                                if (mMatch) {
                                  setPayrollReviewTarget({
                                    year: parseInt(mMatch[1], 10),
                                    month: parseInt(mMatch[2], 10),
                                    mode: selectedNotif.entityType === 'payroll' ? 'director' : 'accounting',
                                  });
                                }
                              }}
                              className="w-full py-2.5 px-4 rounded-xl bg-cyan-600 hover:bg-sky-700 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
                            >
                              <span>Xem chi tiết và duyệt bảng lương</span>
                              <ArrowRight className="w-4 h-4" />
                            </button>
                          </div>
                        )}

                        {selectedNotif.entityType === 'attendance_explanation' &&
                          selectedNotif.entityId &&
                          explanationHandledMap[selectedNotif.entityId] && (
                            <div
                              className={`w-full py-2 px-3 rounded-lg text-xs font-semibold text-center border ${
                                explanationHandledMap[selectedNotif.entityId] === 'approved'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              {explanationHandledMap[selectedNotif.entityId] === 'approved'
                                ? 'Đã đồng ý giải trình và cập nhật chấm công'
                                : 'Đã từ chối giải trình (giữ nguyên chấm công)'}
                            </div>
                          )}
                      </div>

                      {/* Footer Slide 2 */}
                      <div className="p-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setItemToDelete(selectedNotif)}
                          className="text-xs text-slate-500 hover:text-rose-600 flex items-center gap-1 font-semibold transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>Xóa thông báo</span>
                        </button>

                        {selectedNotif.entityType === 'attendance_explanation' &&
                          selectedNotif.entityId &&
                          !explanationHandledMap[selectedNotif.entityId] && (
                            <div className="flex items-center gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={Boolean(explanationActionLoading)}
                                onClick={() =>
                                  setRejectTarget({
                                    item: selectedNotif,
                                    mode: 'attendance_explanation',
                                  })
                                }
                              >
                                {explanationActionLoading === 'rejected' ? 'Đang xử lý...' : 'Từ chối'}
                              </Button>
                              <Button
                                size="sm"
                                variant="primary"
                                disabled={Boolean(explanationActionLoading)}
                                onClick={async () => {
                                  const reqId = String(selectedNotif.entityId);
                                  setExplanationActionLoading('approved');
                                  try {
                                    const res = await fetch(`/api/personal-requests/${reqId}`, {
                                      method: 'PUT',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({
                                        status: 'approved',
                                        reviewerName: user?.name || 'Người phê duyệt',
                                      }),
                                    });
                                    if (res.ok) {
                                      setExplanationHandledMap((prev) => ({ ...prev, [reqId]: 'approved' }));
                                      fetchNotifications();
                                      window.dispatchEvent(new Event('seajong_notifications_updated'));
                                    }
                                  } finally {
                                    setExplanationActionLoading(null);
                                  }
                                }}
                              >
                                {explanationActionLoading === 'approved' ? 'Đang xử lý...' : 'Đồng ý'}
                              </Button>
                            </div>
                          )}

                        {isApprovalNotificationItem(selectedNotif) && (() => {
                          const notifKey = String(selectedNotif.entityId || selectedNotif.id);
                          const handledStatus = explanationHandledMap[notifKey];
                          const isPersonalReq = String(selectedNotif.entityType || '').toLowerCase() === 'personal_request';
                          return (
                            <div className="flex items-center gap-1.5 flex-wrap justify-end">
                              {!isPersonalReq && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleOpenApprovalCenterFocus(selectedNotif)}
                                >
                                  Chi tiết
                                </Button>
                              )}
                              {handledStatus ? (
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold ${
                                    handledStatus === 'approved'
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : 'bg-rose-50 text-rose-700 border border-rose-200'
                                  }`}
                                >
                                  {handledStatus === 'approved' ? 'Đã phê duyệt' : 'Đã từ chối'}
                                </span>
                              ) : (
                                <>
                                  <Button
                                    size="sm"
                                    variant="danger"
                                    disabled={Boolean(explanationActionLoading)}
                                    onClick={() =>
                                      setRejectTarget({
                                        item: selectedNotif,
                                        mode: 'approval',
                                      })
                                    }
                                  >
                                    {explanationActionLoading === 'rejected' ? 'Đang xử lý...' : 'Từ chối'}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="primary"
                                    disabled={Boolean(explanationActionLoading)}
                                    onClick={() => handleQuickApprovalAction(selectedNotif, 'approved')}
                                  >
                                    {explanationActionLoading === 'approved' ? 'Đang xử lý...' : 'Phê duyệt'}
                                  </Button>
                                </>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center text-slate-400 p-4">
                      <Info className="w-9 h-9 stroke-[1.5] text-slate-300 mb-2" />
                      <p className="text-sm">Chưa chọn thông báo nào</p>
                      <button
                        type="button"
                        onClick={() => setActiveSlide(1)}
                        className="mt-3 text-sm text-cyan-600 font-semibold hover:underline cursor-pointer"
                      >
                        Quay về danh sách
                      </button>
                    </div>
                  )}
                </div>

              </div>
            </div>

          </div>
        </div>
      </div>

      {/* DIALOG XÁC NHẬN XÓA TỪNG THÔNG BÁO */}
      <ConfirmDialog
        isOpen={!!itemToDelete}
        title="Xác nhận xóa thông báo"
        message={
          <div>
            Bạn có chắc chắn muốn xóa thông báo này?
            {itemToDelete && (
              <p className="mt-2 p-2 bg-slate-50 rounded-lg text-xs font-semibold text-slate-700 border border-slate-200 line-clamp-2">
                {itemToDelete.title}
              </p>
            )}
          </div>
        }
        confirmText="Xóa thông báo"
        cancelText="Hủy bỏ"
        variant="danger"
        zIndex={1700}
        onConfirm={async () => {
          if (itemToDelete) {
            await deleteSingle(itemToDelete.id);
            setItemToDelete(null);
          }
        }}
        onCancel={() => setItemToDelete(null)}
      />

      {/* DIALOG XÁC NHẬN XÓA TẤT CẢ THÔNG BÁO */}
      <ConfirmDialog
        isOpen={isConfirmClearAllOpen}
        title="Xác nhận xóa tất cả thông báo"
        message="Bạn có chắc chắn muốn xóa toàn bộ danh sách thông báo? Thao tác này sẽ xóa vĩnh viễn và không thể hoàn tác."
        confirmText="Xóa tất cả"
        cancelText="Hủy bỏ"
        variant="danger"
        zIndex={1700}
        onConfirm={async () => {
          await clearAll();
          setIsConfirmClearAllOpen(false);
        }}
        onCancel={() => setIsConfirmClearAllOpen(false)}
      />

      {/* HỘP THOẠI NHẬP LÝ DO TỪ CHỐI */}
      <RejectReasonModal
        isOpen={!!rejectTarget}
        onClose={() => setRejectTarget(null)}
        title="Từ chối phê duyệt"
        itemTitle={rejectTarget ? stripLeadingEmoji(rejectTarget.item.title) : undefined}
        itemSubtitle={rejectTarget ? getSenderAndDept(rejectTarget.item) : undefined}
        isLoading={explanationActionLoading === 'rejected'}
        onConfirm={async (reason) => {
          if (!rejectTarget) return;
          if (rejectTarget.mode === 'attendance_explanation') {
            const reqId = String(rejectTarget.item.entityId || '');
            if (!reqId) {
              setRejectTarget(null);
              return;
            }
            setExplanationActionLoading('rejected');
            try {
              const res = await fetch(`/api/personal-requests/${encodeURIComponent(reqId)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  status: 'rejected',
                  reviewerName: user?.name || 'Người phê duyệt',
                  note: reason,
                  rejectionReason: reason,
                  reviewNote: reason,
                }),
              });
              if (res.ok) {
                setExplanationHandledMap((prev) => ({ ...prev, [reqId]: 'rejected' }));
                toast.success('Đã từ chối giải trình', stripLeadingEmoji(rejectTarget.item.title));
                fetchNotifications();
                window.dispatchEvent(new Event('seajong_notifications_updated'));
                window.dispatchEvent(new CustomEvent('seajong_personal_requests_updated'));
                window.dispatchEvent(new CustomEvent('attendance-updated'));
                setRejectTarget(null);
                onClose();
              } else {
                const errData = await res.json().catch(() => ({}));
                toast.error('Không thể từ chối', errData?.error || `Lỗi máy chủ (HTTP ${res.status})`);
              }
            } finally {
              setExplanationActionLoading(null);
            }
          } else {
            await handleQuickApprovalAction(rejectTarget.item, 'rejected', reason);
            setRejectTarget(null);
          }
        }}
      />

      {/* MODAL FULLSCREEN KIỂM TRA & DUYỆT BẢNG LƯƠNG (KẾ TOÁN / GIÁM ĐỐC) */}
      <PayrollReviewModal
        isOpen={!!payrollReviewTarget}
        month={payrollReviewTarget?.month || new Date().getMonth() + 1}
        year={payrollReviewTarget?.year || new Date().getFullYear()}
        mode={payrollReviewTarget?.mode || 'accounting'}
        onClose={() => setPayrollReviewTarget(null)}
        onActionSuccess={() => {
          fetchNotifications();
          window.dispatchEvent(new CustomEvent('attendance-updated'));
        }}
      />
    </>
  );
};
