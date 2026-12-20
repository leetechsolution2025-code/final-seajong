import React, { useState, useEffect, useMemo } from 'react';
import { StepPage } from '../../components/common/StepPage';
import { TableToolbar } from '../../components/common/TableToolbar';
import { FullWidthTable, SwipeableTableRow } from '../../components/common/FullWidthTable';
import { Pagination } from '../../components/common/Pagination';
import { Button } from '../../components/common/Button';
import { Offcanvas } from '../../components/common/Offcanvas';
import { Select } from '../../components/common/Select';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import type { ModernStepItem } from '../../types';
import type { TickerItem } from '../../components/layout/DynamicTicker';
import {
  Headset,
  Send,
  PersonCheck,
  Shop,
  Trash,
} from 'react-bootstrap-icons';

export interface DealerSupportTicketItem {
  id: string;
  code: string;
  customerId?: string | null;
  dealerName: string;
  type: string;
  orderCode?: string | null;
  priority?: string;
  title: string;
  content?: string | null;
  responseContent?: string | null;
  status: string;
  requestDate?: string;
  resolvedAt?: string | null;
  createdAt: string;
  customer?: {
    id: string;
    code?: string;
    name: string;
    dienThoai?: string;
    address?: string;
    loai?: string;
    nhom?: string;
  } | null;
  handler?: {
    id: string;
    code?: string;
    fullName: string;
    phone?: string;
    workEmail?: string;
    position?: string;
  } | null;
}

export const SalesDealerSupportPage: React.FC = () => {
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [tickets, setTickets] = useState<DealerSupportTicketItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [search, setSearch] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);

  // Offcanvas state
  const [selectedTicket, setSelectedTicket] = useState<DealerSupportTicketItem | null>(null);
  const [responseStatus, setResponseStatus] = useState<string>('In Progress');
  const [responseContent, setResponseContent] = useState<string>('');
  const [savingResponse, setSavingResponse] = useState<boolean>(false);

  // Selection & delete state
  const [selectedTicketIds, setSelectedTicketIds] = useState<Set<string>>(new Set());
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState<boolean>(false);
  const [deletingSelected, setDeletingSelected] = useState<boolean>(false);

  const handleDeleteTicketById = async (ticketId: string) => {
    try {
      await fetch(`/api/sales/dealer-support-tickets/${ticketId}`, { method: 'DELETE' });
      setSelectedTicketIds((prev) => {
        const next = new Set(prev);
        next.delete(ticketId);
        return next;
      });
      fetchTickets();
    } catch (err) {
      console.error('Lỗi xoá yêu cầu hỗ trợ đại lý:', err);
    }
  };

  const handleDeleteSelectedTickets = async () => {
    if (selectedTicketIds.size === 0) return;
    setDeletingSelected(true);
    try {
      await fetch('/api/sales/dealer-support-tickets', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: Array.from(selectedTicketIds) }),
      });
      setSelectedTicketIds(new Set());
      setConfirmDeleteSelected(false);
      fetchTickets();
    } catch (err) {
      console.error('Lỗi xoá danh sách yêu cầu hỗ trợ đại lý:', err);
    } finally {
      setDeletingSelected(false);
    }
  };

  const fetchTickets = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/sales/dealer-support-tickets');
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.data)) {
          setTickets(json.data);
          return;
        }
      }
      const fallbackRes = await fetch('/api/dealer/support-tickets?scope=sales');
      if (fallbackRes.ok) {
        const fallbackJson = await fallbackRes.json();
        if (Array.isArray(fallbackJson.data)) {
          setTickets(fallbackJson.data);
        }
      }
    } catch (err) {
      console.error('Lỗi tải danh sách yêu cầu hỗ trợ đại lý:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTickets();
  }, []);

  const openTicketDrawer = (tk: DealerSupportTicketItem) => {
    setSelectedTicket(tk);
    setResponseStatus(
      tk.status === 'Resolved' || tk.status === 'Completed'
        ? 'Resolved'
        : tk.status === 'In Progress'
        ? 'In Progress'
        : 'In Progress'
    );
    setResponseContent(tk.responseContent || '');
  };

  const handleSaveTicketResponse = async () => {
    if (!selectedTicket) return;
    setSavingResponse(true);
    try {
      const res = await fetch(`/api/sales/dealer-support-tickets/${selectedTicket.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: responseStatus,
          responseContent,
        }),
      });

      if (res.ok) {
        setSelectedTicket(null);
        fetchTickets();
      } else {
        const fallback = await fetch(`/api/dealer/support-tickets/${selectedTicket.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: responseStatus,
            responseContent,
          }),
        });
        if (fallback.ok) {
          setSelectedTicket(null);
          fetchTickets();
        }
      }
    } catch (err) {
      console.error('Lỗi lưu phản hồi yêu cầu đại lý:', err);
    } finally {
      setSavingResponse(false);
    }
  };

  const activeTicketsCount = useMemo(
    () =>
      tickets.filter(
        (t) => t.status !== 'Resolved' && t.status !== 'Completed' && t.status !== 'Draft'
      ).length,
    [tickets]
  );

  const resolvedTicketsCount = useMemo(
    () => tickets.filter((t) => t.status === 'Resolved' || t.status === 'Completed').length,
    [tickets]
  );

  const supportSteps: ModernStepItem[] = useMemo(
    () => [
      {
        num: 1,
        id: 'pending-support',
        title: 'Danh sách yêu cầu',
        desc: 'Tiếp nhận và đang xử lý yêu cầu từ đại lý',
        icon: 'bi-headset',
        badge: activeTicketsCount > 0 ? `${activeTicketsCount}` : undefined,
        badgeVariant: 'warning',
      },
      {
        num: 2,
        id: 'resolved-support',
        title: 'Đã xử lý',
        desc: 'Yêu cầu đã được Phòng Kinh doanh phản hồi',
        icon: 'bi-check2-circle',
        badge: resolvedTicketsCount > 0 ? `${resolvedTicketsCount}` : undefined,
        badgeVariant: 'success',
      },
    ],
    [activeTicketsCount, resolvedTicketsCount]
  );

  const filteredTickets = useMemo(() => {
    return tickets.filter((t) => {
      if (t.status === 'Draft') return false;
      const isResolved = t.status === 'Resolved' || t.status === 'Completed';
      if (currentStep === 1 && isResolved) return false;
      if (currentStep === 2 && !isResolved) return false;

      if (typeFilter !== 'all' && t.type !== typeFilter) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;

      const isUrgent =
        t.priority === 'urgent' || /\[Ưu tiên:\s*Khẩn cấp\]/.test(String(t.content || ''));
      if (priorityFilter === 'urgent' && !isUrgent) return false;
      if (priorityFilter === 'normal' && isUrgent) return false;

      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const matchCode = (t.code || '').toLowerCase().includes(q);
        const matchDealer =
          (t.dealerName || '').toLowerCase().includes(q) ||
          (t.customer?.name || '').toLowerCase().includes(q) ||
          (t.customer?.code || '').toLowerCase().includes(q);
        const matchTitle = (t.title || '').toLowerCase().includes(q);
        const matchContent = (t.content || '').toLowerCase().includes(q);
        const matchOrder = (t.orderCode || '').toLowerCase().includes(q);
        if (!matchCode && !matchDealer && !matchTitle && !matchContent && !matchOrder) {
          return false;
        }
      }

      return true;
    });
  }, [tickets, currentStep, typeFilter, statusFilter, priorityFilter, search]);

  const pagedTickets = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredTickets.slice(start, start + pageSize);
  }, [filteredTickets, page, pageSize]);

  const tickerItems = useMemo<TickerItem[]>(
    () => [
      {
        badge: 'HỖ TRỢ ĐẠI LÝ',
        badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
        text: `Đang có <b>${activeTicketsCount}</b> yêu cầu hỗ trợ từ đại lý chờ tiếp nhận và xử lý • Cam kết phản hồi trong vòng 2 giờ làm việc`,
      },
      {
        badge: 'ĐÃ HOÀN TẤT',
        badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        text: `Đã xử lý thành công <b>${resolvedTicketsCount}</b> yêu cầu hỗ trợ bảo hành linh kiện, POSM, đơn hàng và đối soát công nợ`,
      },
    ],
    [activeTicketsCount, resolvedTicketsCount]
  );

  return (
    <div className="sales-support-page h-full w-full flex flex-col min-h-0">
    <StepPage
      title="Hỗ trợ đại lý"
      description="Tiếp nhận, xử lý và phản hồi các yêu cầu hỗ trợ gửi từ hệ thống đại lý và nhà phân phối Seajong"
      color="blue"
      icon="bi-headset"
      badge="SUPPORT"
      steps={supportSteps}
      currentStep={currentStep}
      onStepChange={(stepNum) => {
        setCurrentStep(stepNum);
        setPage(1);
        setStatusFilter('all');
      }}
      customTickerNews={tickerItems}
    >
      <div className="flex flex-col h-full flex-1 overflow-hidden bg-white">
        <TableToolbar
          showMenu={false}
          searchPlaceholder="Tìm mã yêu cầu, tên đại lý, mã ĐL, tiêu đề, nội dung..."
          searchValue={search}
          onSearchChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
          filters={[
            {
              id: 'support-type',
              value: typeFilter,
              onChange: (val) => {
                setTypeFilter(val);
                setPage(1);
              },
              minWidth: '215px',
              options: [
                { value: 'all', label: 'Tất cả phân loại yêu cầu' },
                { value: 'Bảo hành và linh kiện', label: 'Bảo hành và linh kiện' },
                { value: 'Hỗ trợ catalog và POSM', label: 'Hỗ trợ catalog và POSM' },
                { value: 'Cấp phát vật tư và phụ kiện', label: 'Cấp phát vật tư và phụ kiện' },
                { value: 'Hỗ trợ đơn hàng và giao nhận', label: 'Hỗ trợ đơn hàng và giao nhận' },
                { value: 'Đối soát công nợ và điểm thưởng', label: 'Đối soát công nợ và điểm thưởng' },
                { value: 'Xin cơ chế giá dự án / công trình', label: 'Xin cơ chế giá dự án / công trình' },
              ],
            },
            {
              id: 'support-status',
              value: statusFilter,
              onChange: (val) => {
                setStatusFilter(val);
                setPage(1);
              },
              minWidth: '175px',
              options:
                currentStep === 1
                  ? [
                      { value: 'all', label: 'Tất cả đang thực hiện' },
                      { value: 'Pending', label: 'Chờ tiếp nhận' },
                      { value: 'In Progress', label: 'Đang xử lý' },
                    ]
                  : [
                      { value: 'all', label: 'Tất cả đã xử lý' },
                      { value: 'Resolved', label: 'Đã xử lý' },
                    ],
            },
            {
              id: 'support-priority',
              value: priorityFilter,
              onChange: (val) => {
                setPriorityFilter(val);
                setPage(1);
              },
              minWidth: '155px',
              options: [
                { value: 'all', label: 'Tất cả mức độ' },
                { value: 'urgent', label: 'Khẩn cấp (Gấp)' },
                { value: 'normal', label: 'Bình thường' },
              ],
            },
          ]}
          onRefresh={fetchTickets}
          rightActions={
            selectedTicketIds.size > 0 ? (
              <Button
                variant="danger"
                size="sm"
                onClick={() => setConfirmDeleteSelected(true)}
                title={`Xoá (${selectedTicketIds.size})`}
              >
                <Trash className="w-3.5 h-3.5 md:mr-1" />
                <span className="hidden md:inline">Xoá ({selectedTicketIds.size})</span>
              </Button>
            ) : undefined
          }
        />

        <div className="flex-1 overflow-hidden flex flex-col min-h-0">
          <FullWidthTable
            loading={loading}
            emptyText={
              currentStep === 1
                ? 'Hiện chưa có yêu cầu hỗ trợ nào từ đại lý đang chờ xử lý.'
                : 'Chưa có yêu cầu hỗ trợ nào đã xử lý.'
            }
          >
            <table className="sales-support-table w-full text-left border-collapse" style={{ fontSize: '13px' }}>
              <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-800 text-[11px] font-extrabold uppercase">
                <tr>
                  <th className="py-2.5 px-2.5 sm:px-3.5 text-center w-8 sm:w-10">
                    <input
                      type="checkbox"
                      checked={pagedTickets.length > 0 && pagedTickets.every((tk) => selectedTicketIds.has(tk.id))}
                      onChange={(e) => {
                        const next = new Set(selectedTicketIds);
                        if (e.target.checked) {
                          pagedTickets.forEach((tk) => next.add(tk.id));
                        } else {
                          pagedTickets.forEach((tk) => next.delete(tk.id));
                        }
                        setSelectedTicketIds(next);
                      }}
                      className="rounded border-slate-300 text-sky-600 cursor-pointer"
                    />
                  </th>
                  <th className="py-2.5 px-2.5 sm:px-3.5 sm:w-[270px]">Mã yêu cầu và đại lý gửi</th>
                  <th className="hidden sm:table-cell py-2.5 px-3.5 w-[125px]">Ngày gửi</th>
                  <th className="hidden sm:table-cell py-2.5 px-3.5 w-[205px]">Phân loại yêu cầu</th>
                  <th className="hidden sm:table-cell py-2.5 px-3.5">Tiêu đề và Nội dung chi tiết</th>
                  <th className="hidden sm:table-cell py-2.5 px-3.5 w-[180px]">Người phụ trách</th>
                  <th className="py-2.5 px-2.5 sm:px-3.5 text-center w-[105px] sm:w-[135px]">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {pagedTickets.map((tk) => {
                  const rawContent = String(tk.content || '');
                  const orderMatch = rawContent.match(/\[Đơn hàng:\s*([^\]]+)\]/);
                  const relatedOrderCode =
                    tk.orderCode || (orderMatch ? orderMatch[1].trim() : '');
                  const isUrgent =
                    tk.priority === 'urgent' || /\[Ưu tiên:\s*Khẩn cấp\]/.test(rawContent);
                  const cleanBody = rawContent
                    .replace(/\[Đơn hàng:\s*[^\]]+\]\s*/g, '')
                    .replace(/\[Ưu tiên:\s*[^\]]+\]\s*/g, '')
                    .trim();
                  const isResolved = tk.status === 'Resolved' || tk.status === 'Completed';

                  return (
                    <SwipeableTableRow
                      key={tk.id}
                      rowId={tk.id}
                      onRowClick={() => openTicketDrawer(tk)}
                      onEdit={() => openTicketDrawer(tk)}
                      onDelete={() => handleDeleteTicketById(tk.id)}
                      deleteConfirmTitle="Xác nhận xoá yêu cầu hỗ trợ"
                      deleteConfirmMessage={`Bạn có chắc chắn muốn xoá yêu cầu hỗ trợ "${tk.code}" (${tk.customer?.name || tk.dealerName}) không? Thao tác này không thể hoàn tác.`}
                      deleteConfirmText="Xoá yêu cầu"
                      className="border-b border-slate-100 hover:bg-slate-50/80 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-2.5 sm:px-3.5 text-center align-top" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedTicketIds.has(tk.id)}
                          onChange={(e) => {
                            const next = new Set(selectedTicketIds);
                            if (e.target.checked) next.add(tk.id);
                            else next.delete(tk.id);
                            setSelectedTicketIds(next);
                          }}
                          className="rounded border-slate-300 text-sky-600 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 sm:py-3 px-2.5 sm:px-3.5 align-top min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-bold text-xs text-sky-700 hover:underline">
                            {tk.code}
                          </span>
                          {isUrgent && (
                            <span className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-700 text-[9.5px] font-extrabold">
                              Gấp
                            </span>
                          )}
                          {relatedOrderCode && (
                            <span className="text-[10.5px] font-mono text-slate-400">
                              • Đơn: #{relatedOrderCode}
                            </span>
                          )}
                        </div>
                        <div className="font-bold text-slate-900 text-xs truncate max-w-[230px] sm:max-w-[250px] mt-0.5">
                          {tk.customer?.name || tk.dealerName}
                        </div>
                        {(tk.customer?.code || tk.customer?.dienThoai) && (
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5">
                            {tk.customer?.code && (
                              <span className="font-mono font-semibold text-sky-700">
                                {tk.customer.code}
                              </span>
                            )}
                            {tk.customer?.dienThoai && (
                              <span className="font-mono">
                                {tk.customer?.code ? '• ' : ''}
                                {tk.customer.dienThoai}
                              </span>
                            )}
                          </div>
                        )}
                        {/* Mobile compact info */}
                        <div className="sm:hidden mt-1 pt-1 border-t border-dashed border-slate-200 space-y-0.5">
                          <div className="text-[11px] font-bold text-slate-800 line-clamp-1">{tk.title}</div>
                          <div className="flex items-center gap-1.5 flex-wrap text-[10.5px] text-slate-500">
                            <span className="px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 font-semibold border border-indigo-100">
                              {tk.type}
                            </span>
                            <span>• {new Date(tk.requestDate || tk.createdAt).toLocaleDateString('vi-VN')}</span>
                            <span>• {tk.handler?.fullName || 'Phòng KD'}</span>
                          </div>
                        </div>
                      </td>
                      <td className="hidden sm:table-cell py-3 px-3.5 text-xs text-slate-600 align-top whitespace-nowrap">
                        {new Date(tk.requestDate || tk.createdAt).toLocaleDateString('vi-VN')}
                      </td>
                      <td className="hidden sm:table-cell py-3 px-3.5 align-top">
                        <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-100">
                          {tk.type}
                        </span>
                      </td>
                      <td className="hidden sm:table-cell py-3 px-3.5 align-top">
                        <div className="font-bold text-slate-900 text-xs">{tk.title}</div>
                        {cleanBody && (
                          <div className="text-slate-500 text-xs mt-0.5 line-clamp-1">
                            {cleanBody}
                          </div>
                        )}
                        {tk.responseContent && (
                          <div className="text-emerald-700 text-[11px] font-medium mt-0.5 line-clamp-1">
                            ↳ Phản hồi: {tk.responseContent}
                          </div>
                        )}
                      </td>
                      <td className="hidden sm:table-cell py-3 px-3.5 align-top">
                        <div className="font-semibold text-slate-800 text-xs">
                          {tk.handler?.fullName || 'Phòng Kinh doanh'}
                        </div>
                        {tk.handler?.phone && (
                          <div className="text-[11px] font-mono text-sky-700">{tk.handler.phone}</div>
                        )}
                      </td>
                      <td className="py-2.5 sm:py-3 px-2 sm:px-3.5 text-center align-top whitespace-nowrap">
                        <span
                          className={`inline-block px-2 sm:px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-bold whitespace-nowrap ${
                            isResolved
                              ? 'bg-emerald-100 text-emerald-700'
                              : tk.status === 'In Progress'
                              ? 'bg-blue-100 text-blue-700'
                              : 'bg-amber-100 text-amber-700'
                          }`}
                        >
                          {isResolved
                            ? 'Đã xử lý'
                            : tk.status === 'In Progress'
                            ? 'Đang xử lý'
                            : 'Chờ tiếp nhận'}
                        </span>
                      </td>
                    </SwipeableTableRow>
                  );
                })}
              </tbody>
            </table>
          </FullWidthTable>
        </div>

        <Pagination
          page={page}
          pageSize={pageSize}
          totalItems={filteredTickets.length}
          itemName="yêu cầu hỗ trợ"
          onPageChange={setPage}
          onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
          }}
        />
      </div>

      {/* ── Offcanvas Tiếp nhận & Phản hồi Yêu cầu Hỗ trợ Đại lý ── */}
      <Offcanvas
        isOpen={Boolean(selectedTicket)}
        onClose={() => !savingResponse && setSelectedTicket(null)}
        title="Tiếp nhận và xử lý yêu cầu"
        description={
          selectedTicket
            ? `${selectedTicket.code} • ${selectedTicket.customer?.name || selectedTicket.dealerName}`
            : undefined
        }
        icon={<Headset size={18} />}
        width="400px"
        bodyStyle={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          overflow: 'hidden',
        }}
        footer={
          <div className="flex items-center gap-2 w-full">
            <Button
              variant="secondary"
              size="md"
              disabled={savingResponse}
              onClick={() => setSelectedTicket(null)}
              className="w-1/3 justify-center font-semibold text-[13.5px]"
            >
              Đóng
            </Button>
            <Button
              variant="primary"
              size="md"
              disabled={savingResponse}
              onClick={handleSaveTicketResponse}
              className="flex-1 justify-center gap-1.5 font-bold text-[13.5px]"
            >
              <Send className="w-4 h-4" />
              <span>{savingResponse ? 'Đang lưu...' : 'Cập nhật và phản hồi'}</span>
            </Button>
          </div>
        }
      >
        {selectedTicket &&
          (() => {
            const rawContent = String(selectedTicket.content || '');
            const orderMatch = rawContent.match(/\[Đơn hàng:\s*([^\]]+)\]/);
            const relatedOrderCode =
              selectedTicket.orderCode || (orderMatch ? orderMatch[1].trim() : '');
            const isUrgent =
              selectedTicket.priority === 'urgent' ||
              /\[Ưu tiên:\s*Khẩn cấp\]/.test(rawContent);
            const cleanBody = rawContent
              .replace(/\[Đơn hàng:\s*[^\]]+\]\s*/g, '')
              .replace(/\[Ưu tiên:\s*[^\]]+\]\s*/g, '')
              .trim();

            return (
              <div className="flex-1 flex flex-col min-h-0 gap-3.5 text-[13.5px] h-full">
                {/* Thông tin Đại lý gửi */}
                <div className="p-3 rounded-xl bg-sky-50/80 border border-sky-200/70 space-y-1.5 shrink-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold uppercase text-sky-800 flex items-center gap-1.5">
                      <Shop className="w-3.5 h-3.5 text-sky-600" />
                      <span>Đại lý gửi yêu cầu</span>
                    </div>
                    {selectedTicket.customer?.code && (
                      <span className="px-2 py-0.5 rounded bg-white border border-sky-200 text-sky-700 font-mono font-bold text-xs">
                        {selectedTicket.customer.code}
                      </span>
                    )}
                  </div>
                  <div className="font-bold text-slate-900 text-sm">
                    {selectedTicket.customer?.name || selectedTicket.dealerName}
                  </div>
                  {(selectedTicket.customer?.dienThoai || selectedTicket.customer?.address) && (
                    <div className="text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                      {selectedTicket.customer?.dienThoai && (
                        <span className="font-mono font-semibold text-sky-800">
                          📞 {selectedTicket.customer.dienThoai}
                        </span>
                      )}
                      {selectedTicket.customer?.address && (
                        <span className="truncate">{selectedTicket.customer.address}</span>
                      )}
                    </div>
                  )}
                </div>

                {/* Thông tin Mã yêu cầu & Nội dung Đại lý gửi */}
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 shrink-0">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 text-xs">Mã yêu cầu:</span>
                    <div className="flex items-center gap-1.5">
                      <strong className="font-mono text-slate-900">{selectedTicket.code}</strong>
                      {isUrgent && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-extrabold">
                          Khẩn cấp
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 text-xs">Phân loại:</span>
                    <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-100 font-semibold text-xs">
                      {selectedTicket.type}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 text-xs">Ngày gửi:</span>
                    <span className="font-medium text-slate-800 text-xs">
                      {new Date(selectedTicket.requestDate || selectedTicket.createdAt).toLocaleString('vi-VN')}
                    </span>
                  </div>
                  {relatedOrderCode && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 text-xs">Đơn hàng liên quan:</span>
                      <span className="font-mono font-bold text-sky-700 text-xs">
                        #{relatedOrderCode}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 text-xs">Người tiếp nhận:</span>
                    <span className="font-semibold text-slate-800 text-xs flex items-center gap-1">
                      <PersonCheck className="w-3.5 h-3.5 text-sky-600" />
                      {selectedTicket.handler?.fullName || 'Phòng Kinh doanh'}
                    </span>
                  </div>

                  <div className="pt-2 border-t border-slate-200/80 space-y-1">
                    <div className="font-bold text-slate-900 text-[13.5px]">
                      {selectedTicket.title}
                    </div>
                    <div className="text-slate-700 text-[13px] leading-relaxed whitespace-pre-line max-h-[120px] overflow-y-auto">
                      {cleanBody || 'Không có mô tả chi tiết bổ sung.'}
                    </div>
                  </div>
                </div>

                {/* Khu vực xử lý của Phòng Kinh doanh */}
                <div className="shrink-0">
                  <Select
                    label="Trạng thái xử lý"
                    value={responseStatus}
                    onChange={(e) => setResponseStatus(e.target.value)}
                    options={[
                      { value: 'Pending', label: 'Chờ tiếp nhận' },
                      { value: 'In Progress', label: 'Đang xử lý' },
                      { value: 'Resolved', label: 'Đã xử lý (Hoàn tất)' },
                    ]}
                  />
                </div>

                <div className="flex-1 flex flex-col min-h-0">
                  <label className="form-label block shrink-0">
                    Nội dung phản hồi cho đại lý
                  </label>
                  <textarea
                    value={responseContent}
                    onChange={(e) => setResponseContent(e.target.value)}
                    placeholder="Nhập phương án xử lý, mã vận đơn linh kiện / POSM hoặc kết quả phản hồi gửi đại lý..."
                    className="flex-1 w-full h-full min-h-[110px] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-slate-900 rounded-lg border border-slate-300 bg-white focus:outline-hidden focus:border-sky-600 resize-none"
                  />
                </div>
              </div>
            );
          })()}
      </Offcanvas>

      <ConfirmDialog
        isOpen={confirmDeleteSelected}
        title="Xác nhận xoá yêu cầu hỗ trợ"
        message={`Bạn có chắc chắn muốn xoá ${selectedTicketIds.size} yêu cầu hỗ trợ đã chọn không? Thao tác này không thể hoàn tác.`}
        confirmText="Xoá dữ liệu"
        cancelText="Huỷ"
        variant="danger"
        loading={deletingSelected}
        onConfirm={handleDeleteSelectedTickets}
        onClose={() => {
          if (!deletingSelected) setConfirmDeleteSelected(false);
        }}
      />
    </StepPage>
    </div>
  );
};

export default SalesDealerSupportPage;

