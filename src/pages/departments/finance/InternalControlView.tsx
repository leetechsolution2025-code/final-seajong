import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Lock,
  Unlock,
} from 'react-bootstrap-icons';
import {
  TableToolbar,
  FullWidthTable,
  Pagination,
  ConfirmDialog,
  Badge,
  Button,
  YearStepper,
} from '../../../components/common';
import { StandardPage } from '../../../components/layout/StandardPage';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../components/ui/Toast';
import type { TickerItem } from '../../../components/layout/DynamicTicker';

export interface InternalControlViewProps {
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
}

export const InternalControlView: React.FC<InternalControlViewProps> = ({ onShowToast }) => {
  const { user } = useAuth();
  const toast = useToast();
  const notifyRef = useRef((_type: 'success' | 'error' | 'warning' | 'info', _title: string, _message: string) => {});
  notifyRef.current = (type, title, message) => {
    if (onShowToast) onShowToast(type, title, message);
    else if (toast && toast[type]) toast[type](title, message);
  };
  const notify = useCallback(
    (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => {
      notifyRef.current(type, title, message);
    },
    []
  );

  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState<number>(currentYear);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [periods, setPeriods] = useState<any[]>([]);
  const [openingLock, setOpeningLock] = useState<{ isLocked: boolean; lockedBy?: string; lockedAt?: string }>({
    isLocked: false,
  });
  const [anomalies, setAnomalies] = useState<any>({ total: 0, criticalCount: 0, warningCount: 0, items: [] });

  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    variant: 'danger' | 'warning' | 'primary';
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  const userName = (user as any)?.fullName || user?.name || 'Kế toán trưởng';

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [perRes, anomRes] = await Promise.all([
        fetch(`/api/finance/compliance/periods?year=${year}`).then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/finance/compliance/anomalies`).then((r) => (r.ok ? r.json() : null)),
      ]);
      if (perRes?.success) {
        setPeriods(perRes.periods || []);
        setOpeningLock(perRes.openingBalanceLock || { isLocked: false });
      }
      if (anomRes?.success) setAnomalies(anomRes);
    } catch {
      notify('error', 'Lỗi tải dữ liệu', 'Không thể tải dữ liệu kiểm soát nội bộ');
    } finally {
      setLoading(false);
    }
  }, [year, notify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleTogglePeriodLock = async (p: any) => {
    const isLocked = p.status === 'locked';
    setConfirmState({
      open: true,
      variant: isLocked ? 'warning' : 'primary',
      title: isLocked
        ? `Mở khóa kỳ ${String(p.month).padStart(2, '0')}/${p.year}`
        : `Khóa sổ kỳ ${String(p.month).padStart(2, '0')}/${p.year}`,
      message: isLocked
        ? 'Mở khóa kỳ cho phép chỉnh sửa chứng từ trong kỳ này. Bạn có chắc chắn?'
        : 'Khóa sổ sẽ đóng băng phát sinh và lưu Snapshot BCTC (CĐKT VÀ KQKD) của kỳ này.',
      onConfirm: async () => {
        const endpoint = isLocked
          ? '/api/finance/compliance/periods/unlock'
          : '/api/finance/compliance/periods/lock';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ year: p.year, month: p.month, userName }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          notify('error', 'Thất bại', data.error || 'Không thể cập nhật trạng thái kỳ');
          return;
        }
        notify(
          'success',
          isLocked ? 'Đã mở khóa kỳ' : 'Đã khóa kỳ kế toán',
          `Kỳ ${String(p.month).padStart(2, '0')}/${p.year}`
        );
        await loadData();
      },
    });
  };

  const handleToggleOpeningLock = async () => {
    const nextLock = !openingLock.isLocked;
    setConfirmState({
      open: true,
      variant: nextLock ? 'primary' : 'warning',
      title: nextLock ? `Khóa số dư đầu kỳ ${year}` : `Mở khóa số dư đầu kỳ ${year}`,
      message: nextLock
        ? 'Sau khi khóa, toàn bộ số dư đầu kỳ năm tài chính này sẽ được cố định.'
        : 'Mở khóa cho phép cập nhật lại số dư đầu kỳ.',
      onConfirm: async () => {
        const res = await fetch('/api/finance/compliance/opening-lock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ year, lock: nextLock, userName }),
        });
        const data = await res.json();
        if (data.success) {
          notify('success', 'Thành công', nextLock ? 'Đã khóa số dư đầu kỳ' : 'Đã mở khóa số dư đầu kỳ');
          await loadData();
        }
      },
    });
  };

  const filteredPeriods = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return periods;
    return periods.filter((p: any) => {
      const label = `tháng ${String(p.month).padStart(2, '0')}/${p.year}`;
      const statusLabel = p.status === 'locked' ? 'đã khóa sổ' : 'đang mở';
      return label.includes(q) || statusLabel.includes(q);
    });
  }, [periods, search]);

  const pagedPeriods = useMemo(
    () => filteredPeriods.slice((page - 1) * pageSize, page * pageSize),
    [filteredPeriods, page, pageSize]
  );

  const tickerItems: TickerItem[] = useMemo(() => {
    const items: TickerItem[] = [
      {
        badge: `ĐẦU KỲ ${year}`,
        badgeColor: openingLock.isLocked
          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
          : 'bg-amber-50 text-amber-800 border-amber-200',
        text: openingLock.isLocked ? 'Đã khóa số dư đầu kỳ' : 'Số dư đầu kỳ đang mở',
      },
      {
        badge: 'KIỂM SOÁT SỔ CÁI',
        badgeColor:
          (anomalies.criticalCount || 0) > 0
            ? 'bg-rose-50 text-rose-700 border-rose-200'
            : (anomalies.warningCount || 0) > 0
              ? 'bg-amber-50 text-amber-800 border-amber-200'
              : 'bg-emerald-50 text-emerald-700 border-emerald-200',
        text:
          (anomalies.total || 0) === 0
            ? '✓ Hệ thống sổ cái cân đối, chưa phát hiện bất thường'
            : `Phát hiện ${anomalies.total} cảnh báo (Nghiêm trọng: ${anomalies.criticalCount || 0} • Cảnh báo: ${anomalies.warningCount || 0})`,
      },
    ];

    (anomalies.items || []).forEach((a: any) => {
      items.push({
        badge: a.severity === 'critical' ? 'NGHIÊM TRỌNG' : 'CẢNH BÁO',
        badgeColor:
          a.severity === 'critical'
            ? 'bg-rose-50 text-rose-700 border-rose-200'
            : 'bg-amber-50 text-amber-800 border-amber-200',
        text: `${a.title}${a.detail ? ` — ${a.detail}` : ''}`,
      });
    });

    return items;
  }, [year, openingLock.isLocked, anomalies]);

  return (
    <StandardPage
      icon="bi-lock"
      title="Khóa kỳ và kiểm soát nội bộ"
      badge="TT 99/2025"
      description="Khóa kỳ kế toán, chốt số dư đầu kỳ, lưu snapshot BCTC và quét bất thường sổ cái"
      customTickerNews={tickerItems}
    >
      <div className="flex flex-col flex-1 min-h-0 h-full">
        <TableToolbar
          searchValue={search}
          onSearchChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          searchPlaceholder="Tìm kỳ kế toán (VD: 01/2026, đã khóa, đang mở)..."
          onRefresh={loadData}
          actionsBeforeSearch={
            <YearStepper
              year={year}
              maxYear={currentYear + 1}
              onYearChange={(y) => {
                setYear(y);
                setPage(1);
              }}
              active
            />
          }
          actions={
            <div className="flex items-center gap-2">
              <Button
                variant={openingLock.isLocked ? 'outline' : 'primary'}
                size="sm"
                leftIcon={openingLock.isLocked ? <Unlock size={13} /> : <Lock size={13} />}
                onClick={handleToggleOpeningLock}
              >
                {openingLock.isLocked ? `Mở khóa đầu kỳ ${year}` : `Khóa đầu kỳ ${year}`}
              </Button>
            </div>
          }
        />

        <div className="flex-1 overflow-hidden flex flex-col min-h-0">
          <FullWidthTable loading={loading} emptyText="Chưa có dữ liệu kỳ kế toán">
            <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
              <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
                <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
                  <th className="py-2.5 px-3.5 w-14 text-center">STT</th>
                  <th className="py-2.5 px-3.5">Kỳ kế toán</th>
                  <th className="py-2.5 px-3.5">Trạng thái</th>
                  <th className="py-2.5 px-3.5 text-center w-36">Snapshot BCTC</th>
                  <th className="py-2.5 px-3.5">Người khóa / Thời gian</th>
                  <th className="py-2.5 px-3.5 text-right w-36">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedPeriods.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400 text-xs">
                      Không có kỳ kế toán phù hợp
                    </td>
                  </tr>
                ) : (
                  pagedPeriods.map((p: any, idx: number) => (
                    <tr key={`${p.year}-${p.month}`} className="hover:bg-slate-50/80 transition-colors border-b border-slate-100">
                      <td className="py-2.5 px-3.5 text-center font-mono text-slate-400">
                        {(page - 1) * pageSize + idx + 1}
                      </td>
                      <td className="py-2.5 px-3.5 font-bold text-slate-900">
                        Tháng {String(p.month).padStart(2, '0')}/{p.year}
                      </td>
                      <td className="py-2.5 px-3.5">
                        <Badge variant={p.status === 'locked' ? 'success' : 'neutral'}>
                          {p.status === 'locked' ? 'Đã khóa sổ' : 'Đang mở'}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3.5 text-center font-mono text-xs font-semibold text-slate-700">
                        {p.snapshotCount || 0}
                      </td>
                      <td className="py-2.5 px-3.5 text-xs text-slate-500">
                        {p.lockedBy ? `${p.lockedBy}${p.lockedAt ? ` • ${String(p.lockedAt).slice(0, 16)}` : ''}` : '—'}
                      </td>
                      <td className="py-2.5 px-3.5 text-right">
                        <Button
                          size="sm"
                          variant={p.status === 'locked' ? 'outline' : 'primary'}
                          leftIcon={p.status === 'locked' ? <Unlock size={12} /> : <Lock size={12} />}
                          onClick={() => handleTogglePeriodLock(p)}
                        >
                          {p.status === 'locked' ? 'Mở khóa' : 'Khóa sổ'}
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </FullWidthTable>
        </div>

        <div className="flex-shrink-0 border-t border-slate-100">
          <Pagination
            currentPage={page}
            totalItems={filteredPeriods.length}
            pageSize={pageSize}
            itemName="kỳ kế toán"
            onPageChange={setPage}
            onPageSizeChange={(n) => {
              setPageSize(n);
              setPage(1);
            }}
            pageSizeOptions={[10, 20, 50]}
          />
        </div>
      </div>

      <ConfirmDialog
        isOpen={Boolean(confirmState?.open)}
        variant={confirmState?.variant || 'primary'}
        title={confirmState?.title || ''}
        message={confirmState?.message || ''}
        isLoading={confirmLoading}
        onCancel={() => setConfirmState(null)}
        onConfirm={async () => {
          if (!confirmState) return;
          setConfirmLoading(true);
          try {
            await confirmState.onConfirm();
            setConfirmState(null);
          } finally {
            setConfirmLoading(false);
          }
        }}
      />
    </StandardPage>
  );
};

export default InternalControlView;
