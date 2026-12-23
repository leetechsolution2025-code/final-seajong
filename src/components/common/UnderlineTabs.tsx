import React from 'react';

export interface UnderlineTabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  badge?: number | string | null;
  badgeTone?: 'neutral' | 'primary' | 'danger' | 'warning' | 'success';
  disabled?: boolean;
}

export interface UnderlineTabsProps<T extends string = string> {
  tabs: UnderlineTabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  className?: string;
}

const BADGE_CLASSES: Record<string, string> = {
  neutral: 'bg-slate-100 text-slate-600',
  primary: 'bg-sky-100 text-sky-700',
  danger: 'bg-red-100 text-red-700',
  warning: 'bg-amber-100 text-amber-700',
  success: 'bg-emerald-100 text-emerald-700',
};

/**
 * Thanh Tab gạch chân chuẩn dùng chung toàn hệ thống
 */
export function UnderlineTabs<T extends string = string>({
  tabs,
  activeId,
  onChange,
  className = '',
}: UnderlineTabsProps<T>) {
  return (
    <div
      className={`flex items-center gap-1 border-b border-slate-200 overflow-x-auto no-scrollbar ${className}`}
      role="tablist"
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeId;
        const badgeCls = BADGE_CLASSES[tab.badgeTone || (isActive ? 'primary' : 'neutral')];
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            disabled={tab.disabled}
            onClick={() => !tab.disabled && onChange(tab.id)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-[13px] font-semibold whitespace-nowrap border-b-2 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              isActive
                ? 'border-[var(--primary,#0284c7)] text-[var(--primary,#0284c7)]'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {tab.badge !== undefined && tab.badge !== null && tab.badge !== '' && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${badgeCls}`}>
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
