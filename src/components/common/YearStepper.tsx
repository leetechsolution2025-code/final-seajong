import React from 'react';
import { ChevronLeft, ChevronRight } from 'react-bootstrap-icons';

export interface YearStepperProps {
  year: number;
  onYearChange: (year: number) => void;
  /** True when the full-year mode is active (highlights label); false when a quarter/month is narrowed */
  active?: boolean;
  /** Optional handler when clicking the center "Năm YYYY" label (e.g. reset quarter/month to full year) */
  onSelectFullYear?: () => void;
  minYear?: number;
  maxYear?: number;
}

/**
 * Compact Year stepper control with Prev / Next icons for TableToolbar.
 */
export const YearStepper: React.FC<YearStepperProps> = ({
  year,
  onYearChange,
  active = true,
  onSelectFullYear,
  minYear = 2000,
  maxYear = new Date().getFullYear(),
}) => {
  const canPrev = year > minYear;
  const canNext = year < maxYear;

  return (
    <div
      className={`inline-flex items-center rounded-lg border overflow-hidden select-none flex-shrink-0 ${
        active ? 'border-sky-500 bg-sky-50/70' : 'border-slate-300 bg-white'
      }`}
      style={{ height: '38px' }}
    >
      <button
        type="button"
        onClick={() => canPrev && onYearChange(year - 1)}
        disabled={!canPrev}
        title={`Năm ${year - 1}`}
        aria-label="Năm trước"
        className="h-full px-2 flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors border-r border-slate-200 cursor-pointer"
      >
        <ChevronLeft size={13} />
      </button>

      <button
        type="button"
        onClick={() => onSelectFullYear?.()}
        title={onSelectFullYear ? `Xem cả năm ${year}` : `Năm ${year}`}
        className={`h-full px-3 flex items-center justify-center text-[13px] font-semibold whitespace-nowrap transition-colors ${
          active ? 'text-sky-700' : 'text-slate-700 hover:bg-slate-50'
        } ${onSelectFullYear ? 'cursor-pointer' : 'cursor-default'}`}
      >
        Năm {year}
      </button>

      <button
        type="button"
        onClick={() => canNext && onYearChange(year + 1)}
        disabled={!canNext}
        title={`Năm ${year + 1}`}
        aria-label="Năm sau"
        className="h-full px-2 flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors border-l border-slate-200 cursor-pointer"
      >
        <ChevronRight size={13} />
      </button>
    </div>
  );
};
