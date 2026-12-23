import React from 'react';

export interface TableEmptyStateProps {
  colSpan: number;
  message?: string;
  subMessage?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
}

/**
 * Dòng trạng thái bảng trống chuẩn enterprise dùng chung cho mọi bảng dữ liệu
 */
export const TableEmptyState: React.FC<TableEmptyStateProps> = ({
  colSpan,
  message = 'Không có dữ liệu phù hợp',
  subMessage,
  icon,
  action,
}) => {
  return (
    <tr>
      <td colSpan={colSpan} className="py-12 px-4 text-center text-slate-400">
        <div className="flex flex-col items-center justify-center gap-2">
          {icon && <div className="text-slate-300">{icon}</div>}
          <div className="text-sm font-medium text-slate-500">{message}</div>
          {subMessage && <div className="text-xs text-slate-400">{subMessage}</div>}
          {action && <div className="mt-1">{action}</div>}
        </div>
      </td>
    </tr>
  );
};
