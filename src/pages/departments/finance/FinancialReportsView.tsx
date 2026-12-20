import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  BookmarkCheck,
  ExclamationTriangleFill,
  FileEarmarkExcel,
  Printer,
} from 'react-bootstrap-icons';
import {
  Badge,
  Button,
  ConfirmDialog,
  FullWidthTable,
  Offcanvas,
  Pagination,
  PrintPreviewModal,
  Select,
  TableToolbar,
  YearStepper,
} from '../../../components/common';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../components/ui/Toast';

interface ReportLine {
  code: string;
  name: string;
  noteRef?: string;
  currentValue: number;
  previousValue: number;
  isBold?: boolean;
  isSection?: boolean;
  indentLevel?: number;
  accountCodes?: string[];
}

interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  accountClass: string;
  openingDebit: number;
  openingCredit: number;
  periodDebit: number;
  periodCredit: number;
  closingDebit: number;
  closingCredit: number;
}

interface JournalEntrySummary {
  id: string;
  voucherNo: string;
  postingDate: string;
  description: string;
  lines: Array<{
    accountCode: string;
    description: string | null;
    debitVnd: number;
    creditVnd: number;
  }>;
}

interface FinancialAnomaly {
  id: string;
  code: string;
  severity: string;
  title: string;
  detail: string;
  suggestion: string;
}

interface FinancialReportPayload {
  trialBalance: TrialBalanceRow[];
  trialBalanceTotals: {
    openingDebit: number;
    openingCredit: number;
    periodDebit: number;
    periodCredit: number;
    closingDebit: number;
    closingCredit: number;
  };
  b01: ReportLine[];
  b01Check: {
    totalAssets: number;
    totalResources: number;
    isBalanced: boolean;
  };
  b02: ReportLine[];
  b03Direct: ReportLine[];
  b03Indirect: ReportLine[];
  anomalies?: FinancialAnomaly[];
  entries: JournalEntrySummary[];
}

const fmtNum = (n?: number | null) => {
  const v = Math.round(Number(n) || 0);
  if (v < 0) return `(${Math.abs(v).toLocaleString('vi-VN')})`;
  return v.toLocaleString('vi-VN');
};
const fmtMoney = (n?: number | null) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')} đ`;

function buildPeriodRange(year: number, quarter: string, month: string) {
  if (month) {
    const m = Number(month);
    const mm = String(m).padStart(2, '0');
    const lastDay = new Date(year, m, 0).getDate();
    return {
      value: `M-${year}-${mm}`,
      label: `Tháng ${mm}/${year}`,
      fiscalYear: year,
      startDate: `${year}-${mm}-01`,
      endDate: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  if (quarter) {
    const q = Number(quarter);
    const startM = (q - 1) * 3 + 1;
    const endM = q * 3;
    const lastDay = new Date(year, endM, 0).getDate();
    return {
      value: `Q-${year}-${q}`,
      label: `Quý ${q}/${year}`,
      fiscalYear: year,
      startDate: `${year}-${String(startM).padStart(2, '0')}-01`,
      endDate: `${year}-${String(endM).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  return {
    value: `Y-${year}`,
    label: `Năm ${year}`,
    fiscalYear: year,
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
  };
}

export interface FinancialReportsViewProps {
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
}

export const FinancialReportsView: React.FC<FinancialReportsViewProps> = ({ onShowToast }) => {
  const { user } = useAuth();
  const toast = useToast();
  const notifyRef = useRef((type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => {});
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
  const currentMonth = new Date().getMonth() + 1;
  const currentQuarter = Math.ceil(currentMonth / 3);
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedQuarter, setSelectedQuarter] = useState<string>('');
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'b01' | 'b02' | 'b03' | 'cdps'>('cdps');
  const [b01Mode, setB01Mode] = useState<'continuous' | 'non_continuous'>('continuous');
  const [taxMode, setTaxMode] = useState<'booked' | 'estimated'>('booked');
  const [citRate, setCitRate] = useState('20');
  const [b03Method, setB03Method] = useState<'indirect' | 'direct'>('indirect');
  const [search, setSearch] = useState('');
  const [cdpsPage, setCdpsPage] = useState(1);
  const [cdpsPageSize, setCdpsPageSize] = useState(20);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [report, setReport] = useState<FinancialReportPayload | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [anomalyOpen, setAnomalyOpen] = useState(false);
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [closingPeriod, setClosingPeriod] = useState(false);
  const [drilldown, setDrilldown] = useState<{ title: string; accounts: string[] } | null>(null);

  const currentPeriod = useMemo(
    () => buildPeriodRange(selectedYear, selectedQuarter, selectedMonth),
    [selectedYear, selectedQuarter, selectedMonth]
  );

  const maxQuarterForYear = selectedYear >= currentYear ? currentQuarter : 4;
  const maxMonthForYear = selectedYear >= currentYear ? currentMonth : 12;

  const quarterOptions = useMemo(
    () => [
      { value: '', label: 'Tất cả Quý' },
      ...Array.from({ length: maxQuarterForYear }, (_, idx) => {
        const q = idx + 1;
        return { value: String(q), label: `Quý ${q}/${selectedYear}` };
      }),
    ],
    [selectedYear, maxQuarterForYear]
  );

  const monthOptions = useMemo(
    () => [
      { value: '', label: 'Tất cả Tháng' },
      ...Array.from({ length: maxMonthForYear }, (_, idx) => {
        const m = idx + 1;
        return { value: String(m), label: `Tháng ${String(m).padStart(2, '0')}/${selectedYear}` };
      }),
    ],
    [selectedYear, maxMonthForYear]
  );

  const loadReport = useCallback(async () => {
    if (!currentPeriod) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const qs = new URLSearchParams({
        startDate: currentPeriod.startDate,
        endDate: currentPeriod.endDate,
        b01Mode,
        taxMode,
        citRate,
      });
      const res = await fetch(`/api/finance/compliance/reports?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Không thể tải báo cáo tài chính');
      }
      setReport(data);
    } catch (err: any) {
      const msg = err?.message || 'Không thể tải dữ liệu báo cáo tài chính';
      setErrorMsg(msg);
      notify('error', 'Lỗi tải báo cáo', msg);
    } finally {
      setLoading(false);
    }
  }, [currentPeriod, b01Mode, taxMode, citRate, notify]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const handleClosePeriod = async () => {
    setClosingPeriod(true);
    try {
      const res = await fetch('/api/finance/close-period', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          period: currentPeriod.startDate.slice(0, 7),
          userName: (user as any)?.fullName || user?.name || 'Kế toán trưởng',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify('error', 'Không thể kết chuyển', data.error || 'Lỗi khi kết chuyển cuối kỳ');
        return;
      }
      notify(
        'success',
        'Chốt sổ và kết chuyển thành công',
        data.message || `Đã kết chuyển kỳ ${currentPeriod.label}`
      );
      setCloseConfirmOpen(false);
      await loadReport();
    } catch {
      notify('error', 'Lỗi kết nối', 'Không thể kết chuyển cuối kỳ');
    } finally {
      setClosingPeriod(false);
    }
  };

  const qLower = search.trim().toLowerCase();

  const filterLines = (lines: ReportLine[]) => {
    if (!qLower) return lines;
    return lines.filter(
      (l) =>
        l.isSection ||
        l.name.toLowerCase().includes(qLower) ||
        l.code.toLowerCase().includes(qLower) ||
        (l.accountCodes || []).some((c) => c.toLowerCase().includes(qLower))
    );
  };

  const filteredB01 = useMemo(() => filterLines(report?.b01 || []), [report?.b01, qLower]);
  const filteredB02 = useMemo(() => filterLines(report?.b02 || []), [report?.b02, qLower]);
  const b03Lines = useMemo(
    () => (b03Method === 'direct' ? report?.b03Direct || [] : report?.b03Indirect || []),
    [b03Method, report?.b03Direct, report?.b03Indirect]
  );
  const filteredB03 = useMemo(() => filterLines(b03Lines), [b03Lines, qLower]);

  const filteredCdps = useMemo(() => {
    const rows = report?.trialBalance || [];
    if (!qLower) return rows;
    return rows.filter(
      (r) =>
        r.accountCode.toLowerCase().includes(qLower) ||
        r.accountName.toLowerCase().includes(qLower)
    );
  }, [report?.trialBalance, qLower]);

  const pagedCdps = useMemo(
    () => filteredCdps.slice((cdpsPage - 1) * cdpsPageSize, cdpsPage * cdpsPageSize),
    [filteredCdps, cdpsPage, cdpsPageSize]
  );

  const drilldownEntries = useMemo(() => {
    if (!drilldown || !report?.entries) return [];
    return report.entries.filter((e) =>
      e.lines.some((l) => drilldown.accounts.some((ac) => l.accountCode.startsWith(ac)))
    );
  }, [drilldown, report?.entries]);

  const handleExportExcel = () => {
    if (!report) return;
    const wb = XLSX.utils.book_new();
    const mapStatement = (lines: ReportLine[]) =>
      lines.map((l) => ({
        'Mã số': l.code,
        'Chỉ tiêu': l.name,
        'Kỳ này (VNĐ)': l.code ? l.currentValue : '',
        'Kỳ trước (VNĐ)': l.code ? l.previousValue : '',
      }));

    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mapStatement(report.b01)), 'B01_TinhHinhTaiChinh');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mapStatement(report.b02)), 'B02_KetQuaKinhDoanh');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mapStatement(b03Lines)), 'B03_LuuChuyenTienTe');
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        report.trialBalance.map((r) => ({
          'Số hiệu TK': r.accountCode,
          'Tên tài khoản': r.accountName,
          'Dư Nợ ĐK': r.openingDebit,
          'Dư Có ĐK': r.openingCredit,
          'Phát sinh Nợ': r.periodDebit,
          'Phát sinh Có': r.periodCredit,
          'Dư Nợ CK': r.closingDebit,
          'Dư Có CK': r.closingCredit,
        }))
      ),
      'BangCanDoiTaiKhoan'
    );
    XLSX.writeFile(wb, `Bao_Cao_Tai_Chinh_${currentPeriod.value}.xlsx`);
  };

  const anomalyCount = report?.anomalies?.length || 0;
  const cdpsBalanced =
    report && report.trialBalanceTotals.closingDebit === report.trialBalanceTotals.closingCredit;

  const renderStatementTable = (lines: ReportLine[]) => (
    <FullWidthTable loading={loading}>
      <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
        <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
          <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
            <th className="py-2.5 px-3.5">Chỉ tiêu</th>
            <th className="py-2.5 px-3.5 text-center w-24">Mã số</th>
            <th className="py-2.5 px-3.5 text-right w-44">Số cuối kỳ (VNĐ)</th>
            <th className="py-2.5 px-3.5 text-right w-44">Số đầu kỳ (VNĐ)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {lines.map((r, idx) => (
            <tr
              key={`${r.code || 'sec'}-${idx}`}
              onClick={() => {
                if (r.accountCodes && r.accountCodes.length > 0) {
                  setDrilldown({ title: r.name, accounts: r.accountCodes });
                }
              }}
              className={`${r.isSection ? 'bg-slate-50/90' : 'hover:bg-slate-50/80'} ${
                r.accountCodes?.length ? 'cursor-pointer' : ''
              }`}
            >
              <td
                className={`py-2 px-3.5 ${r.isBold ? 'font-bold text-slate-900' : 'text-slate-700'}`}
                style={{ paddingLeft: `${14 + (r.indentLevel || 0) * 16}px` }}
              >
                {r.name}
              </td>
              <td className="py-2 px-3.5 text-center font-mono text-xs font-semibold text-[#003087]">
                {r.code || ''}
              </td>
              <td className={`py-2 px-3.5 text-right font-mono ${r.isBold ? 'font-bold text-slate-900' : ''}`}>
                {r.code ? fmtNum(r.currentValue) : ''}
              </td>
              <td className={`py-2 px-3.5 text-right font-mono text-slate-500 ${r.isBold ? 'font-bold' : ''}`}>
                {r.code ? fmtNum(r.previousValue) : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </FullWidthTable>
  );

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full">
      <TableToolbar
        searchValue={search}
        onSearchChange={(val) => {
          setSearch(val);
          setCdpsPage(1);
        }}
        searchPlaceholder="Tìm chỉ tiêu, mã số hoặc tài khoản kế toán..."
        onRefresh={loadReport}
        onExportExcel={handleExportExcel}
        onPrint={() => setPrintOpen(true)}
        extraMenuItems={[
          {
            id: 'close-period',
            label: 'Chốt sổ và kết chuyển cuối kỳ',
            icon: <BookmarkCheck size={15} style={{ color: '#0284c7', flexShrink: 0 }} />,
            onClick: () => setCloseConfirmOpen(true),
          },
        ]}
        actionsBeforeSearch={
          <YearStepper
            year={selectedYear}
            maxYear={currentYear}
            onYearChange={(y) => {
              setSelectedYear(y);
              if (y >= currentYear) {
                if (selectedQuarter && Number(selectedQuarter) > currentQuarter) setSelectedQuarter('');
                if (selectedMonth && Number(selectedMonth) > currentMonth) setSelectedMonth('');
              }
              setCdpsPage(1);
            }}
            active={!selectedQuarter && !selectedMonth}
            onSelectFullYear={() => {
              setSelectedQuarter('');
              setSelectedMonth('');
              setCdpsPage(1);
            }}
          />
        }
        filters={[
          {
            id: 'quarter',
            label: 'Theo Quý',
            value: selectedQuarter,
            minWidth: '140px',
            onChange: (val) => {
              setSelectedQuarter(val);
              if (val) setSelectedMonth('');
              setCdpsPage(1);
            },
            options: quarterOptions,
          },
          {
            id: 'month',
            label: 'Theo Tháng',
            value: selectedMonth,
            minWidth: '150px',
            onChange: (val) => {
              setSelectedMonth(val);
              if (val) setSelectedQuarter('');
              setCdpsPage(1);
            },
            options: monthOptions,
          },
        ]}
      />

      {/* Thanh 4 nút báo cáo + Radio phương pháp lập + Kiểm soát cân đối */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 border-t border-b border-slate-200 flex-shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'b01' as const, label: 'Tình hình tài chính' },
            { id: 'b02' as const, label: 'Kết quả kinh doanh' },
            { id: 'b03' as const, label: 'Lưu chuyển tiền tệ' },
            { id: 'cdps' as const, label: 'Bảng cân đối tài khoản' },
          ].map((t) => (
            <Button
              key={t.id}
              variant={activeTab === t.id ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setActiveTab(t.id)}
            >
              {t.label}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {activeTab === 'b01' && (
            <>
              <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                <input
                  type="radio"
                  name="b01Mode"
                  checked={b01Mode === 'continuous'}
                  onChange={() => setB01Mode('continuous')}
                />
                Hoạt động liên tục
              </label>
              <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                <input
                  type="radio"
                  name="b01Mode"
                  checked={b01Mode === 'non_continuous'}
                  onChange={() => setB01Mode('non_continuous')}
                />
                Không liên tục
              </label>
              {report && (
                <Badge variant={report.b01Check.isBalanced ? 'success' : 'danger'}>
                  {report.b01Check.isBalanced ? 'Cân đối Tài sản = Nguồn vốn' : 'Lệch Tài sản / Nguồn vốn'}
                </Badge>
              )}
            </>
          )}

          {activeTab === 'b02' && (
            <>
              <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                <input
                  type="radio"
                  name="taxMode"
                  checked={taxMode === 'booked'}
                  onChange={() => setTaxMode('booked')}
                />
                Thuế TNDN theo bút toán TK 821
              </label>
              <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                <input
                  type="radio"
                  name="taxMode"
                  checked={taxMode === 'estimated'}
                  onChange={() => setTaxMode('estimated')}
                />
                Tự tạm tính thuế TNDN
              </label>
              {taxMode === 'estimated' && (
                <div className="w-32">
                  <Select
                    value={citRate}
                    onChange={(e) => setCitRate(e.target.value)}
                    options={[
                      { value: '15', label: 'Thuế suất 15%' },
                      { value: '17', label: 'Thuế suất 17%' },
                      { value: '20', label: 'Thuế suất 20%' },
                    ]}
                  />
                </div>
              )}
            </>
          )}

          {activeTab === 'b03' && (
            <>
              <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                <input
                  type="radio"
                  name="b03Method"
                  checked={b03Method === 'indirect'}
                  onChange={() => setB03Method('indirect')}
                />
                Phương pháp gián tiếp
              </label>
              <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                <input
                  type="radio"
                  name="b03Method"
                  checked={b03Method === 'direct'}
                  onChange={() => setB03Method('direct')}
                />
                Phương pháp trực tiếp
              </label>
            </>
          )}

          {activeTab === 'cdps' && report && (
            <>
              <Badge variant={cdpsBalanced ? 'success' : 'danger'}>
                {cdpsBalanced ? 'Cân đối Nợ = Có' : 'Lệch Nợ / Có'}
              </Badge>
              <Button
                size="sm"
                variant={anomalyCount > 0 ? 'outline' : 'ghost'}
                leftIcon={<ExclamationTriangleFill size={12} className="text-rose-600" />}
                onClick={() => setAnomalyOpen(true)}
              >
                <span className="text-rose-600 font-bold">Giám sát bất thường: {anomalyCount}</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Nội dung bảng */}
      <div className="flex-1 overflow-hidden flex flex-col min-h-0">
        {errorMsg && (
          <div className="m-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center justify-between">
            <span>{errorMsg}</span>
            <Button size="sm" variant="outline" onClick={loadReport}>
              Thử lại
            </Button>
          </div>
        )}
        {activeTab === 'b01' && renderStatementTable(filteredB01)}
        {activeTab === 'b02' && renderStatementTable(filteredB02)}
        {activeTab === 'b03' && renderStatementTable(filteredB03)}
        {activeTab === 'cdps' && (
          <FullWidthTable loading={loading}>
            <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
              <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
                <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
                  <th className="py-2.5 px-3.5 w-24">Số hiệu TK</th>
                  <th className="py-2.5 px-3.5">Tên tài khoản</th>
                  <th className="py-2.5 px-3.5 text-right w-32">Dư Nợ ĐK</th>
                  <th className="py-2.5 px-3.5 text-right w-32">Dư Có ĐK</th>
                  <th className="py-2.5 px-3.5 text-right w-32">Phát sinh Nợ</th>
                  <th className="py-2.5 px-3.5 text-right w-32">Phát sinh Có</th>
                  <th className="py-2.5 px-3.5 text-right w-32">Dư Nợ CK</th>
                  <th className="py-2.5 px-3.5 text-right w-32">Dư Có CK</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedCdps.map((r) => (
                  <tr
                    key={r.accountCode}
                    onClick={() => setDrilldown({ title: `${r.accountCode} - ${r.accountName}`, accounts: [r.accountCode] })}
                    className="hover:bg-slate-50/80 cursor-pointer"
                  >
                    <td className="py-2 px-3.5 font-mono font-bold text-slate-900">{r.accountCode}</td>
                    <td className="py-2 px-3.5 text-slate-700">{r.accountName}</td>
                    <td className="py-2 px-3.5 text-right font-mono">{fmtNum(r.openingDebit)}</td>
                    <td className="py-2 px-3.5 text-right font-mono">{fmtNum(r.openingCredit)}</td>
                    <td className="py-2 px-3.5 text-right font-mono">{fmtNum(r.periodDebit)}</td>
                    <td className="py-2 px-3.5 text-right font-mono">{fmtNum(r.periodCredit)}</td>
                    <td className="py-2 px-3.5 text-right font-mono font-bold text-slate-900">{fmtNum(r.closingDebit)}</td>
                    <td className="py-2 px-3.5 text-right font-mono font-bold text-slate-900">{fmtNum(r.closingCredit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </FullWidthTable>
        )}
      </div>

      {activeTab === 'cdps' && (
        <div className="flex-shrink-0 border-t border-slate-100">
          <Pagination
            currentPage={cdpsPage}
            totalItems={filteredCdps.length}
            pageSize={cdpsPageSize}
            itemName="bản ghi"
            onPageChange={setCdpsPage}
            onPageSizeChange={(n) => {
              setCdpsPageSize(n);
              setCdpsPage(1);
            }}
            pageSizeOptions={[10, 20, 50, 100]}
          />
        </div>
      )}

      {/* OFFCANVAS GIÁM SÁT BẤT THƯỜNG (width="400px") */}
      <Offcanvas
        isOpen={anomalyOpen}
        onClose={() => setAnomalyOpen(false)}
        title={`Giám sát bất thường (${anomalyCount})`}
        width="400px"
        footer={
          <Button variant="outline" size="sm" onClick={() => setAnomalyOpen(false)}>
            Đóng
          </Button>
        }
      >
        <div className="space-y-2">
          {anomalyCount === 0 ? (
            <div className="text-xs text-emerald-700 font-semibold py-6 text-center">
              Hệ thống sổ cái cân đối, không phát hiện bất thường.
            </div>
          ) : (
            (report?.anomalies || []).map((a) => (
              <div key={a.id} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 space-y-1">
                <Badge variant={a.severity === 'CRITICAL' ? 'danger' : 'warning'}>
                  {a.severity === 'CRITICAL' ? 'Nghiêm trọng' : 'Cảnh báo'}
                </Badge>
                <div className="text-xs font-bold text-slate-800">{a.title}</div>
                <div className="text-[11px] text-slate-600">{a.detail}</div>
              </div>
            ))
          )}
        </div>
      </Offcanvas>

      {/* OFFCANVAS DRILL-DOWN BÚT TOÁN ĐỐI ỨNG (width="400px") */}
      <Offcanvas
        isOpen={Boolean(drilldown)}
        onClose={() => setDrilldown(null)}
        title={drilldown?.title || 'Chi tiết phát sinh'}
        width="400px"
        footer={
          <Button variant="outline" size="sm" onClick={() => setDrilldown(null)}>
            Đóng
          </Button>
        }
      >
        <div className="space-y-2">
          {drilldownEntries.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">
              Chưa có bút toán phát sinh trong kỳ cho tài khoản này.
            </div>
          ) : (
            drilldownEntries.map((e) => (
              <div key={e.id} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 space-y-1 text-xs">
                <div className="flex justify-between font-bold text-[#003087]">
                  <span>{e.voucherNo}</span>
                  <span className="text-slate-500 font-mono">{e.postingDate}</span>
                </div>
                <div className="text-slate-700">{e.description}</div>
                <div className="space-y-0.5 pt-1 border-t border-slate-200">
                  {e.lines.map((l, i) => (
                    <div key={i} className="flex justify-between font-mono text-[11px]">
                      <span>TK {l.accountCode}</span>
                      <span>
                        {l.debitVnd > 0 ? `Nợ ${fmtMoney(l.debitVnd)}` : `Có ${fmtMoney(l.creditVnd)}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </Offcanvas>

      {printOpen && report && (
        <PrintPreviewModal
          title={`BÁO CÁO TÀI CHÍNH — ${currentPeriod.label.toUpperCase()}`}
          subtitle="Chuẩn Thông tư 99/2025/TT-BTC"
          documentId="financial-report-print-doc"
          printOrientation="portrait"
          onClose={() => setPrintOpen(false)}
          document={
            <div className="pdf-content-page p-6 text-slate-900 text-xs">
              <div className="text-center mb-4">
                <div className="font-bold text-sm uppercase">CÔNG TY CỔ PHẦN SEAJONG VIỆT NAM</div>
                <h2 className="text-base font-bold uppercase mt-1">
                  {activeTab === 'b01'
                    ? 'BÁO CÁO TÌNH HÌNH TÀI CHÍNH (MẪU B01-DN)'
                    : activeTab === 'b02'
                      ? 'BÁO CÁO KẾT QUẢ HOẠT ĐỘNG KINH DOANH (MẪU B02-DN)'
                      : activeTab === 'b03'
                        ? 'BÁO CÁO LƯU CHUYỂN TIỀN TỆ (MẪU B03-DN)'
                        : 'BẢNG CÂN ĐỐI TÀI KHOẢN'}
                </h2>
                <div className="text-xs mt-0.5">Kỳ báo cáo: {currentPeriod.label}</div>
              </div>
              {activeTab !== 'cdps' ? (
                <table className="w-full border-collapse border border-slate-400 text-[11px]">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="border border-slate-400 p-1.5 text-left">Chỉ tiêu</th>
                      <th className="border border-slate-400 p-1.5 text-center w-16">Mã số</th>
                      <th className="border border-slate-400 p-1.5 text-right w-32">Số cuối kỳ</th>
                      <th className="border border-slate-400 p-1.5 text-right w-32">Số đầu kỳ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(activeTab === 'b01' ? filteredB01 : activeTab === 'b02' ? filteredB02 : filteredB03).map((r, i) => (
                      <tr key={i} className={r.isBold ? 'font-bold bg-slate-50' : ''}>
                        <td className="border border-slate-400 p-1.5">{r.name}</td>
                        <td className="border border-slate-400 p-1.5 text-center font-mono">{r.code}</td>
                        <td className="border border-slate-400 p-1.5 text-right font-mono">{r.code ? fmtNum(r.currentValue) : ''}</td>
                        <td className="border border-slate-400 p-1.5 text-right font-mono">{r.code ? fmtNum(r.previousValue) : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="w-full border-collapse border border-slate-400 text-[10px]">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="border border-slate-400 p-1">TK</th>
                      <th className="border border-slate-400 p-1 text-left">Tên tài khoản</th>
                      <th className="border border-slate-400 p-1 text-right">Dư Nợ ĐK</th>
                      <th className="border border-slate-400 p-1 text-right">Dư Có ĐK</th>
                      <th className="border border-slate-400 p-1 text-right">PS Nợ</th>
                      <th className="border border-slate-400 p-1 text-right">PS Có</th>
                      <th className="border border-slate-400 p-1 text-right">Dư Nợ CK</th>
                      <th className="border border-slate-400 p-1 text-right">Dư Có CK</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCdps.map((r) => (
                      <tr key={r.accountCode}>
                        <td className="border border-slate-400 p-1 font-mono">{r.accountCode}</td>
                        <td className="border border-slate-400 p-1">{r.accountName}</td>
                        <td className="border border-slate-400 p-1 text-right font-mono">{fmtNum(r.openingDebit)}</td>
                        <td className="border border-slate-400 p-1 text-right font-mono">{fmtNum(r.openingCredit)}</td>
                        <td className="border border-slate-400 p-1 text-right font-mono">{fmtNum(r.periodDebit)}</td>
                        <td className="border border-slate-400 p-1 text-right font-mono">{fmtNum(r.periodCredit)}</td>
                        <td className="border border-slate-400 p-1 text-right font-mono">{fmtNum(r.closingDebit)}</td>
                        <td className="border border-slate-400 p-1 text-right font-mono">{fmtNum(r.closingCredit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          }
        />
      )}

      <ConfirmDialog
        isOpen={closeConfirmOpen}
        variant="primary"
        title="Chốt sổ và kết chuyển cuối kỳ"
        message={`Xác nhận kết chuyển doanh thu, chi phí kỳ ${currentPeriod?.label || ''} sang TK 911 và xác định lợi nhuận sau thuế (TK 421)?`}
        isLoading={closingPeriod}
        onCancel={() => setCloseConfirmOpen(false)}
        onConfirm={handleClosePeriod}
      />
    </div>
  );
};

export default FinancialReportsView;
