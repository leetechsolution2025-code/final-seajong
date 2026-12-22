import React, { useState, useEffect, memo } from 'react';
import { useOptionalDepartment } from '../../context/DepartmentContext';
import { getActiveSidebarMeta } from './Sidebar';

export interface PageHeaderProps {
  /** Tên phòng ban / tiêu đề trang */
  title: string;
  /** Mô tả ngắn */
  description?: string;
  /** Icon Bootstrap (vd: "bi-shield-lock", "bi-people", "bi-building") */
  icon?: string;
  /** Màu accent cho icon box: "rose" | "indigo" | "emerald" | "amber" | "blue" | "violet" | "cyan" */
  color?: 'rose' | 'indigo' | 'emerald' | 'amber' | 'blue' | 'violet' | 'cyan';
  /** Badge hiển thị cạnh tiêu đề (VD: "SECURITY", "FINANCE") */
  badge?: string;
}

const WEEKDAYS = [
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];

const COLOR_MAP: Record<string, { bg: string; icon: string }> = {
  rose: { bg: 'ph-icon-box-cyan', icon: 'ph-icon-cyan' },
  indigo: { bg: 'ph-icon-box-cyan', icon: 'ph-icon-cyan' },
  emerald: { bg: 'ph-icon-box-cyan', icon: 'ph-icon-cyan' },
  amber: { bg: 'ph-icon-box-cyan', icon: 'ph-icon-cyan' },
  blue: { bg: 'ph-icon-box-cyan', icon: 'ph-icon-cyan' },
  violet: { bg: 'ph-icon-box-cyan', icon: 'ph-icon-cyan' },
  cyan: { bg: 'ph-icon-box-cyan', icon: 'ph-icon-cyan' },
};

/** Đồng hồ điện tử tách riêng để tránh re-render toàn bộ PageHeader mỗi giây */
const PageHeaderClock: React.FC = memo(() => {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) setNow(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const timeStr = now.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const year = now.getFullYear();
  const dateStr = `${WEEKDAYS[now.getDay()]}, ngày ${day} tháng ${month} năm ${year}`;

  return (
    <div className="page-header-right hidden sm:flex">
      <div className="flex flex-col text-right select-none pl-2 border-l border-slate-300/60">
        <span className="page-header-clock font-mono">{timeStr}</span>
        <span className="page-header-date">{dateStr}</span>
      </div>
    </div>
  );
});

export const PageHeader: React.FC<PageHeaderProps> = memo(({
  title,
  description,
  icon = 'bi-grid',
  color = 'cyan',
  badge,
}) => {
  const colors = COLOR_MAP[color] ?? COLOR_MAP.indigo;
  const deptCtx = useOptionalDepartment();
  const sidebarMeta = deptCtx
    ? getActiveSidebarMeta(deptCtx.activeDeptCode, deptCtx.activeMenuKey)
    : null;
  const resolvedTitle = sidebarMeta?.menuLabel || title;
  const resolvedBadge = sidebarMeta?.deptName || badge;

  return (
    <div className="page-header-bar select-none">
      {/* ── LEFT: Icon box + Tên phòng ban + badge + mô tả (TUYỆT ĐỐI KHÔNG CÓ NÚT BẤM) ── */}
      <div className="page-header-left">
        {/* Icon box với hiệu ứng màu chuẩn client-seajong */}
        <div className={`ph-icon-box ${colors.bg}`}>
          <i className={`bi ${icon} ${colors.icon}`} />
        </div>

        {/* Text */}
        <div className="ph-text">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="page-header-title">{resolvedTitle}</h1>
            {resolvedBadge && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-cyan-50 text-cyan-700 border border-cyan-200/80">
                {resolvedBadge}
              </span>
            )}
          </div>
          {description && (
            <p className="page-header-desc" title={description}>
              {description}
            </p>
          )}
        </div>
      </div>

      {/* ── RIGHT: Chỉ hiển thị đồng hồ điện tử thời gian thực (TUYỆT ĐỐI KHÔNG CÓ NÚT BẤM) ── */}
      <PageHeaderClock />
    </div>
  );
});

// Alias export PageTitle
export const PageTitle = PageHeader;
export default PageHeader;
