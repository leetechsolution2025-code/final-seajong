import React, { useState, useEffect, useCallback, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  FileEarmarkText,
  FileEarmarkCode,
  CalendarCheck,
  People,
  Plus,
  Trash,
  Printer,
  Check2Circle,
  ChevronDown,
  ChevronRight,
} from 'react-bootstrap-icons';
import {
  TableToolbar,
  FullWidthTable,
  Offcanvas,
  ConfirmDialog,
  Badge,
  Button,
  Input,
  Select,
  YearStepper,
} from '../../../components/common';
import { StepPage } from '../../../components/common/StepPage';
import { TableEmptyState } from '../../../components/common/TableEmptyState';
import { Pagination } from '../../../components/common/Pagination';
import { NumberInput } from '../../../components/common/NumberInput';
import { PrintPreview } from '../../../components/common/PrintPreview';
import { useCompanyInfo } from '../../../hooks/useCompanyInfo';
import { useToast } from '../../../components/ui/Toast';
import { fmtDateVN } from '@/utils/formatters';

const fmtMoney = (n?: number | null) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')} đ`;

const getTaxTypeName = (taxType?: string, formCode?: string): string => {
  const t = String(taxType || '').toUpperCase();
  const f = String(formCode || '').toUpperCase();
  if (t === 'VAT' || f.includes('GTGT')) return 'Thuế giá trị gia tăng';
  if (t === 'CIT' || f.includes('TNDN')) return 'Thuế thu nhập doanh nghiệp';
  if (t === 'PIT' || f.includes('TNCN')) return 'Thuế thu nhập cá nhân';
  return 'Nghĩa vụ thuế NSNN';
};

/** Hạn nộp 01/GTGT theo Luật Quản lý thuế 38/2019/QH14 (Điều 44 & Điều 55) */
function computeVatDueDate(year: number, quarter: number, monthStr: string): string {
  if (monthStr) {
    const m = Number(monthStr);
    const nextYear = m === 12 ? year + 1 : year;
    const nextMonth = m === 12 ? 1 : m + 1;
    return `${nextYear}-${String(nextMonth).padStart(2, '0')}-20`;
  }
  const dueYear = quarter === 4 ? year + 1 : year;
  const dueMonth = quarter === 4 ? 1 : quarter * 3 + 1;
  const lastDay = new Date(dueYear, dueMonth, 0).getDate();
  return `${dueYear}-${String(dueMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

/** Hạn tạm nộp 03/TNDN quý theo NĐ 91/2022/NĐ-CP & Luật QLT 38/2019 (ngày 30 tháng đầu quý sau) */
function computeCitDueDate(year: number, quarter: number): string {
  const dueYear = quarter === 4 ? year + 1 : year;
  const dueMonth = quarter === 4 ? 1 : quarter * 3 + 1;
  return `${dueYear}-${String(dueMonth).padStart(2, '0')}-30`;
}

const POSITION_LABEL_MAP: Record<string, string> = {
  'vtr-20260401-8730-eauc': 'Giám đốc',
  'vtr-20260401-1547-pvnx': 'Trợ lý giám đốc',
  'vtr-20260401-1964-sbmg': 'Trưởng phòng',
  'vtr-20260401-5965-bpwb': 'Thủ kho',
  'vtr-20260506-8426-tbrm': 'Phụ kho',
  'vtr-20260423-1936-rhsc': 'Media',
  'vtr-20260423-7487-kbld': 'Design',
  'vtr-20260423-8087-dhzp': 'Content',
  'vtr-20260423-9537-ppxf': 'SEO',
  'vtr-20260423-5271-tfgm': 'Quản đốc xưởng sản xuất',
  'vtr-20260506-4479-xema': 'Kế toán',
  'vtr-20260506-5443-ydsz': 'Kế toán nội bộ',
  'vtr-20260506-4026-xhba': 'Kế toán tổng hợp',
  'vtr-20260506-1576-bahy': 'Lắp ráp',
  'vtr-20260506-4259-uwpn': 'Giao hàng',
  'vtr-20260506-6329-ltts': 'Mua hàng',
  'vtr-20260506-0090-kkjp': 'Lái xe',
  'vtr-20260506-6657-nwnu': 'Tạp vụ',
  'vtr-20260506-0437-ktqb': 'Cộng tác viên',
  'vtr-20260508-5167-ugnx': 'Bán hàng',
  'vtr-20260603-9393-rvwb': 'Giao hàng',
  'vtr-20260603-2034-jjbl': 'Trưởng bộ phận',
};

const resolvePositionLabel = (pos?: string | null) => {
  const key = String(pos || '').trim();
  if (!key) return '-';
  return POSITION_LABEL_MAP[key] || key;
};

export interface TaxDeclarationsViewProps {
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
}

export const TaxDeclarationsView: React.FC<TaxDeclarationsViewProps> = ({ onShowToast }) => {
  const company = useCompanyInfo();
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
  const currentMonth = new Date().getMonth() + 1;
  const currentQuarter = Math.ceil(currentMonth / 3);
  const [step, setStep] = useState<number>(1);
  const [year, setYear] = useState<number>(currentYear);
  const [quarter, setQuarter] = useState<number>(currentQuarter);
  const [month, setMonth] = useState<string>('');
  const [pitBasis, setPitBasis] = useState<'paid' | 'accrued'>('paid');
  const [citRateOverride, setCitRateOverride] = useState<string>('AUTO');
  const [search, setSearch] = useState('');
  const [obQuarterFilter, setObQuarterFilter] = useState<string>('ALL');
  const [obTaxTypeFilter, setObTaxTypeFilter] = useState<string>('ALL');
  const [obPage, setObPage] = useState(1);
  const [obPageSize, setObPageSize] = useState(20);
  const [loading, setLoading] = useState(false);

  const [obligations, setObligations] = useState<any[]>([]);
  const [selectedObligation, setSelectedObligation] = useState<any | null>(null);
  const [obActionLoading, setObActionLoading] = useState(false);
  const [dependents, setDependents] = useState<any[]>([]);
  const [taxSummary, setTaxSummary] = useState<any>(null);
  const [showTaxPrint, setShowTaxPrint] = useState(false);

  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  const [taxOpen, setTaxOpen] = useState(false);
  const [taxSubmitting, setTaxSubmitting] = useState(false);
  const [taxForm, setTaxForm] = useState({
    taxType: 'VAT',
    periodKey: `Q${Math.ceil((new Date().getMonth() + 1) / 3)}/${currentYear}`,
    dueDate: '',
    taxableAmount: 0,
    taxAmount: 0,
    deductibleAmount: 0,
    paidAmount: 0,
    note: '',
  });

  const [depOpen, setDepOpen] = useState(false);
  const [depSubmitting, setDepSubmitting] = useState(false);
  const [annualSettlement, setAnnualSettlement] = useState<any>(null);
  const [expandedEmpIds, setExpandedEmpIds] = useState<Record<string, boolean>>({});
  const [selectedPitEmp, setSelectedPitEmp] = useState<any | null>(null);
  const [depForm, setDepForm] = useState({
    employeeName: '',
    dependentName: '',
    relationship: 'Con',
    idNumber: '',
    deductionFrom: `01/${currentYear}`,
    note: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        year: String(year),
        quarter: String(quarter),
        pitBasis,
        ...(month ? { month } : {}),
      });
      const [obRes, depRes, sumRes, annRes] = await Promise.all([
        fetch(`/api/finance/tax/obligations?year=${year}`).then((r) => (r.ok ? r.json() : null)),
        fetch('/api/finance/tax/pit-dependents').then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/finance/tax/summary?${qs.toString()}`).then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/finance/tax/annual-settlement?year=${year}`).then((r) => (r.ok ? r.json() : null)),
      ]);
      if (obRes?.success) setObligations(obRes.items || []);
      if (depRes?.success) setDependents(depRes.items || []);
      if (sumRes?.success) setTaxSummary(sumRes);
      if (annRes?.success) setAnnualSettlement(annRes);
    } catch {
      onShowToast?.('error', 'Lỗi tải dữ liệu', 'Không thể tải dữ liệu kê khai thuế');
    } finally {
      setLoading(false);
    }
  }, [year, quarter, month, pitBasis, onShowToast]);

  useEffect(() => {
    setSelectedPitEmp(null);
    setExpandedEmpIds({});
    if (step === 3 && !month) {
      setMonth(String(year >= currentYear ? currentMonth : 12));
    }
  }, [step, year, quarter, month, pitBasis, currentYear, currentMonth]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSaveObligation = async () => {
    setTaxSubmitting(true);
    try {
      const res = await fetch('/api/finance/tax/obligations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(taxForm),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        onShowToast?.('error', 'Lỗi', data.error || 'Không thể lưu nghĩa vụ thuế');
        return;
      }
      onShowToast?.('success', 'Đã ghi nhận nghĩa vụ thuế', `${data.formCode || taxForm.taxType} - ${taxForm.periodKey}`);
      setTaxOpen(false);
      await loadData();
    } finally {
      setTaxSubmitting(false);
    }
  };

  const handleCommitPeriodToSchedule = async () => {
    if (!taxSummary) return;
    const vatPeriodType = month ? 'month' : 'quarter';
    const vatPeriodKey = month
      ? `T${String(Number(month)).padStart(2, '0')}/${year}`
      : `Q${quarter}/${year}`;
    const vatId = month
      ? `TAX-VAT-${year}-M${String(Number(month)).padStart(2, '0')}`
      : `TAX-VAT-${year}-Q${quarter}`;
    const citPeriodKey = `Q${quarter}/${year}`;
    const citId = `TAX-CIT-${year}-Q${quarter}`;

    const vat = taxSummary.vat01Gtgt || {};
    const cit = taxSummary.citSummary || {};

    const vatPayable = Math.max(0, Math.round(Number(vat.c40) || 0));
    const citPayable = Math.max(0, Math.round(Number(effectiveEstimatedCit) || 0));

    const requests = [
      fetch('/api/finance/tax/obligations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: vatId,
          taxType: 'VAT',
          formCode: '01/GTGT',
          subItemCode: '1701',
          periodType: vatPeriodType,
          periodKey: vatPeriodKey,
          year,
          month: month ? Number(month) : null,
          quarter,
          dueDate: computeVatDueDate(year, quarter, month),
          taxableAmount: Math.round(Number(vat.c34) || 0),
          taxAmount: Math.round(Number(vat.c35) || 0),
          deductibleAmount: Math.round((Number(vat.c22) || 0) + (Number(vat.c25) || 0)),
          payableAmount: vatPayable,
          paidAmount: 0,
          status: vatPayable === 0 ? 'paid' : 'pending',
          note: `Chốt tự động từ Tổng hợp 01/GTGT (${vatPeriodKey})`,
        }),
      }),
      fetch('/api/finance/tax/obligations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: citId,
          taxType: 'CIT',
          formCode: '03/TNDN',
          subItemCode: '1052',
          periodType: 'quarter',
          periodKey: citPeriodKey,
          year,
          month: null,
          quarter,
          dueDate: computeCitDueDate(year, quarter),
          taxableAmount: Math.round(Number(cit.taxableProfit) || 0),
          taxAmount: citPayable,
          deductibleAmount: 0,
          payableAmount: citPayable,
          paidAmount: 0,
          status: citPayable === 0 ? 'paid' : 'pending',
          note: `Chốt tự động 03/TNDN tạm tính ${effectiveCitRate}% (${citPeriodKey})`,
        }),
      }),
    ];

    const results = await Promise.all(requests);
    const failed = results.find((r) => !r.ok);
    if (failed) {
      onShowToast?.('error', 'Lỗi chốt kỳ', 'Không thể chốt nghĩa vụ thuế vào lịch nộp NSNN');
      return;
    }
    onShowToast?.(
      'success',
      'Đã chốt nghĩa vụ thuế vào lịch nộp NSNN',
      `01/GTGT (${vatPeriodKey}): ${fmtMoney(vatPayable)} • 03/TNDN (${citPeriodKey}): ${fmtMoney(citPayable)}`
    );
    await loadData();
    setStep(2);
  };

  const handleSaveDependent = async () => {
    if (!depForm.employeeName || !depForm.dependentName) {
      onShowToast?.('warning', 'Thiếu thông tin', 'Nhập tên nhân viên và người phụ thuộc');
      return;
    }
    setDepSubmitting(true);
    try {
      const res = await fetch('/api/finance/tax/pit-dependents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(depForm),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        onShowToast?.('error', 'Lỗi', data.error || 'Không thể lưu người phụ thuộc');
        return;
      }
      onShowToast?.('success', 'Đã thêm người phụ thuộc', `${depForm.dependentName} (${depForm.employeeName})`);
      setDepOpen(false);
      await loadData();
    } finally {
      setDepSubmitting(false);
    }
  };

  const handleExportTaxExcel = () => {
    const v = taxSummary?.vat01Gtgt || {};
    const c = taxSummary?.citSummary || {};
    const summaryRows = [
      { 'Chỉ tiêu': '[22] Thuế GTGT còn được khấu trừ kỳ trước chuyển sang', 'Giá trị (VNĐ)': Number(v.c22 || 0) },
      { 'Chỉ tiêu': '[23] Giá trị HHDV mua vào', 'Giá trị (VNĐ)': Number(v.c23 || 0) },
      { 'Chỉ tiêu': '[24] Thuế GTGT HHDV mua vào', 'Giá trị (VNĐ)': Number(v.c24 || 0) },
      { 'Chỉ tiêu': '[25] Thuế GTGT được khấu trừ kỳ này', 'Giá trị (VNĐ)': Number(v.c25 || 0) },
      { 'Chỉ tiêu': '[34] Doanh thu HHDV bán ra chịu thuế', 'Giá trị (VNĐ)': Number(v.c34 || 0) },
      { 'Chỉ tiêu': '[35] Thuế GTGT đầu ra phát sinh', 'Giá trị (VNĐ)': Number(v.c35 || 0) },
      { 'Chỉ tiêu': '[40] Thuế GTGT phải nộp trong kỳ (TM 1701)', 'Giá trị (VNĐ)': Number(v.c40 || 0) },
      { 'Chỉ tiêu': '[43] Thuế GTGT còn được khấu trừ chuyển kỳ sau', 'Giá trị (VNĐ)': Number(v.c43 || 0) },
      { 'Chỉ tiêu': 'TNDN - Doanh thu tính thuế', 'Giá trị (VNĐ)': Number(c.revenue || 0) },
      { 'Chỉ tiêu': 'TNDN - Chi phí được trừ', 'Giá trị (VNĐ)': Number(c.expense || 0) },
      { 'Chỉ tiêu': 'TNDN - Chi phí không được trừ (NĐ 181/2025)', 'Giá trị (VNĐ)': Number(c.nonDeductibleAmount || 0) },
      { 'Chỉ tiêu': 'TNDN - Thu nhập tính thuế', 'Giá trị (VNĐ)': Number(c.taxableProfit || 0) },
      { 'Chỉ tiêu': `TNDN - Thuế TNDN tạm tính (${c.recommendedCitRate || 20}%, TM 1052)`, 'Giá trị (VNĐ)': Number(c.estimatedCit || 0) },
    ];
    const ws = XLSX.utils.json_to_sheet(summaryRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `ToKhai_Q${quarter}_${year}`);

    // Bảng kê PL 01-2/GTGT (Hóa đơn mua vào chuẩn HTKK)
    const inputInvs = taxSummary.htkkInvoices?.input || [];
    const pl012Rows = inputInvs.map((inv: any, idx: number) => ({
      STT: idx + 1,
      'Ký hiệu HĐ': inv.invoiceSeries,
      'Số hóa đơn': inv.invoiceNumber,
      'Ngày lập': inv.issueDate,
      'Tên người bán': inv.partnerName,
      'MST người bán': inv.partnerTaxCode,
      'Doanh số mua chưa thuế': inv.subtotal,
      'Thuế suất (%)': inv.vatRate,
      'Thuế GTGT': inv.vatAmount,
      'Tổng thanh toán': inv.totalAmount,
      'Khấu trừ (NĐ 181/2025)': inv.isVatDeductible ? 'Đủ ĐK' : 'Loại (TM ≥ 5tr)',
      'Ghi chú': inv.note,
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(pl012Rows.length ? pl012Rows : [{ STT: '', 'Ghi chú': 'Không có hóa đơn đầu vào trong kỳ' }]),
      'PL_01_2_MuaVao_HTKK'
    );

    // Bảng kê PL 01-1/GTGT (Hóa đơn bán ra chuẩn HTKK)
    const outputInvs = taxSummary.htkkInvoices?.output || [];
    const pl011Rows = outputInvs.map((inv: any, idx: number) => ({
      STT: idx + 1,
      'Ký hiệu HĐ': inv.invoiceSeries,
      'Số hóa đơn': inv.invoiceNumber,
      'Ngày lập': inv.issueDate,
      'Tên người mua': inv.partnerName,
      'MST người mua': inv.partnerTaxCode,
      'Doanh thu chưa thuế': inv.subtotal,
      'Thuế suất (%)': inv.vatRate,
      'Thuế GTGT': inv.vatAmount,
      'Tổng thanh toán': inv.totalAmount,
      'Ghi chú': inv.note,
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(pl011Rows.length ? pl011Rows : [{ STT: '', 'Ghi chú': 'Không có hóa đơn đầu ra trong kỳ' }]),
      'PL_01_1_BanRa_HTKK'
    );

    XLSX.writeFile(wb, `To_Khai_Thue_HTKK_Q${quarter}_${year}.xlsx`);
  };

  const handleDownloadHtkkXml = async (params: {
    taxType: string;
    year: number;
    quarter?: number | null;
    month?: string | number | null;
    annual?: boolean;
    obligationId?: string;
  }) => {
    try {
      const qs = new URLSearchParams();
      qs.set('taxType', params.taxType);
      qs.set('year', String(params.year));
      if (params.quarter) qs.set('quarter', String(params.quarter));
      if (params.month) qs.set('month', String(params.month));
      if (params.annual) qs.set('annual', '1');
      if (params.obligationId) qs.set('obligationId', params.obligationId);

      const res = await fetch(`/api/finance/tax/export-xml?${qs.toString()}`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        notify('error', 'Không xuất được XML HTKK', err?.error || `HTTP ${res.status}`);
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const fnMatch = cd.match(/filename="([^"]+)"/i);
      const fileName = fnMatch?.[1] || `ETAX_${params.taxType}_${params.year}.xml`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify('success', 'Đã xuất file XML HTKK', `Tải thành công ${fileName} — sẵn sàng nạp vào HTKK / Thuế điện tử`);
    } catch (err: any) {
      notify('error', 'Lỗi xuất file XML', err?.message || 'Không thể tải file XML');
    }
  };

  const handleExportAnnualSettlementExcel = () => {
    if (!annualSettlement) return;
    const wb = XLSX.utils.book_new();
    const cit = annualSettlement.citAnnual || {};
    const citRows = [
      { 'Chỉ tiêu (Mẫu 03/TNDN)': 'Doanh thu thuần cả năm', 'Số tiền (VNĐ)': cit.netRevenue || 0 },
      { 'Chỉ tiêu (Mẫu 03/TNDN)': 'Tổng chi phí cả năm', 'Số tiền (VNĐ)': cit.totalExpense || 0 },
      { 'Chỉ tiêu (Mẫu 03/TNDN)': 'Chi phí không được trừ (NĐ 181/2025)', 'Số tiền (VNĐ)': cit.nonDeductibleAmount || 0 },
      { 'Chỉ tiêu (Mẫu 03/TNDN)': 'Thu nhập tính thuế TNDN', 'Số tiền (VNĐ)': cit.taxableProfit || 0 },
      { 'Chỉ tiêu (Mẫu 03/TNDN)': `Thuế TNDN phải nộp cả năm (${cit.citRate || 17}%)`, 'Số tiền (VNĐ)': cit.annualCitPayable || 0 },
      { 'Chỉ tiêu (Mẫu 03/TNDN)': 'Đã tạm nộp 4 quý', 'Số tiền (VNĐ)': cit.provisionalCitPaid || 0 },
      { 'Chỉ tiêu (Mẫu 03/TNDN)': 'Ngưỡng tối thiểu 80% (NĐ 91/2022)', 'Số tiền (VNĐ)': cit.threshold80Pct || 0 },
      { 'Chỉ tiêu (Mẫu 03/TNDN)': 'Số thuế TNDN còn phải nộp', 'Số tiền (VNĐ)': cit.remainingCitPayable || 0 },
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(citRows), `03_TNDN_${year}`);

    const pitEmps = annualSettlement.pitAnnual?.employees || [];
    const pitRows = pitEmps.map((e: any, idx: number) => ({
      STT: idx + 1,
      'Mã NV': e.employeeCode,
      'Họ và tên': e.fullName,
      'Phòng ban': e.departmentName,
      'Số tháng': e.monthsCount,
      'Số NPT': e.dependentsCount,
      'Tổng thu nhập năm': e.totalIncome,
      'BHXH khấu trừ': e.annualInsurance,
      'Giảm trừ gia cảnh năm': e.personalDeduction + e.dependentDeduction,
      'Thu nhập tính thuế năm': e.taxableIncome,
      'Thuế TNCN phải nộp năm': e.annualPitTax,
      'Đã khấu trừ trong năm': e.pitWithheld,
      'Còn phải nộp thêm': e.pitPayableMore,
      'Nộp thừa / Hoàn thuế': e.pitRefund,
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(pitRows.length ? pitRows : [{ STT: '', 'Họ và tên': 'Chưa có dữ liệu bảng lương trong năm' }]),
      `05_QTT_TNCN_${year}`
    );

    XLSX.writeFile(wb, `Quyet_Toan_Thue_Nam_${year}.xlsx`);
  };

  const qLower = search.trim().toLowerCase();
  const filteredObligations = obligations.filter((o) => {
    const matchSearch =
      !qLower ||
      String(o.form_code || '').toLowerCase().includes(qLower) ||
      String(o.period_key || '').toLowerCase().includes(qLower) ||
      String(o.sub_item_code || '').toLowerCase().includes(qLower);
    const matchQuarter =
      obQuarterFilter === 'ALL' ||
      String(o.quarter || '') === obQuarterFilter ||
      String(o.period_key || '').toUpperCase().startsWith(`Q${obQuarterFilter}/`);
    const matchTaxType =
      obTaxTypeFilter === 'ALL' ||
      String(o.tax_type || '').toUpperCase() === obTaxTypeFilter;
    return matchSearch && matchQuarter && matchTaxType;
  });
  const obSafePage = Math.min(obPage, Math.max(1, Math.ceil(filteredObligations.length / obPageSize)));
  const paginatedObligations = filteredObligations.slice(
    (obSafePage - 1) * obPageSize,
    obSafePage * obPageSize
  );
  const getEmployeeDependents = (emp: any) => {
    const empId = String(emp?.employeeId || '').trim();
    const empName = String(emp?.employeeName || emp?.fullName || '').trim().toLowerCase();
    return dependents.filter((d: any) => {
      if (empId && d.employee_id && String(d.employee_id).trim() === empId) return true;
      return empName && String(d.employee_name || '').trim().toLowerCase() === empName;
    });
  };

  const steps = [
    {
      num: 1,
      id: '1',
      title: 'Tổng hợp nghĩa vụ thuế',
      desc: 'Tổng hợp 01/GTGT [22]..[43] và 03/TNDN tạm tính',
      icon: <FileEarmarkText className="w-4 h-4" />,
    },
    {
      num: 2,
      id: '2',
      title: 'Lịch kê khai và nộp NSNN',
      desc: 'Theo dõi hạn nộp và ghi nhận nộp tiền thuế',
      badge: obligations.length,
      icon: <CalendarCheck className="w-4 h-4" />,
    },
    {
      num: 3,
      id: '3',
      title: 'Thuế TNCN và giảm trừ',
      desc: 'Biểu 5 bậc 2026, giảm trừ 15,5tr bản thân và 6,2tr NPT',
      badge: dependents.length,
      icon: <People className="w-4 h-4" />,
    },
    {
      num: 4,
      id: '4',
      title: 'Quyết toán năm và đối soát',
      desc: '03/TNDN (80% NĐ 91), 05/QTT-TNCN & đối soát HĐ–Sổ cái',
      icon: <Check2Circle className="w-4 h-4" />,
    },
  ];

  const effectiveCitRate =
    citRateOverride === 'AUTO'
      ? Number(taxSummary?.citSummary?.recommendedCitRate || 20)
      : Number(citRateOverride);
  const effectiveEstimatedCit = Math.round(
    (Number(taxSummary?.citSummary?.taxableProfit || 0) * effectiveCitRate) / 100
  );

  return (
    <StepPage
      icon="bi-file-earmark-ruled"
      title="Kê khai và nghĩa vụ thuế"
      badge="CHUẨN 2026"
      description="Tổng hợp tờ khai 01/GTGT, 03/TNDN (15%/17%/20%), 05/KK-TNCN (giảm trừ 15,5tr / 6,2tr • 5 bậc) và nghĩa vụ nộp ngân sách"
      hideTicker
      steps={steps}
      currentStep={step}
      onStepChange={setStep}
      stepperToolbar={
        <TableToolbar
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder={
            step === 1
              ? 'Tìm chỉ tiêu tờ khai...'
              : step === 2
                ? 'Tìm tờ khai, kỳ tính thuế...'
                : 'Tìm nhân viên, người phụ thuộc...'
          }
          onRefresh={loadData}
          onExportExcel={step === 1 ? handleExportTaxExcel : step === 4 ? handleExportAnnualSettlementExcel : undefined}
          actionsBeforeSearch={
            <YearStepper
              year={year}
              maxYear={currentYear}
              onYearChange={(y) => {
                setYear(y);
                const maxQ = y >= currentYear ? currentQuarter : 4;
                const maxM = y >= currentYear ? currentMonth : 12;
                if (quarter > maxQ) setQuarter(maxQ);
                if (month && Number(month) > maxM) setMonth('');
              }}
              active
            />
          }
          filters={
            step === 1
              ? [
                  {
                    id: 'quarter',
                    label: 'Quý',
                    value: String(quarter),
                    minWidth: '135px',
                    onChange: (v: string) => {
                      setQuarter(Number(v) || 1);
                      setMonth('');
                    },
                    options: Array.from(
                      { length: year >= currentYear ? currentQuarter : 4 },
                      (_, idx) => idx + 1
                    ).map((q) => ({ value: String(q), label: `Quý ${q}/${year}` })),
                  },
                  {
                    id: 'month',
                    label: 'Tháng',
                    value: month,
                    minWidth: '150px',
                    onChange: (v: string) => {
                      setMonth(v);
                      if (v) {
                        setQuarter(Math.ceil(Number(v) / 3));
                      }
                    },
                    options: [
                      { value: '', label: 'Theo Quý (01/GTGT)' },
                      ...Array.from(
                        { length: year >= currentYear ? currentMonth : 12 },
                        (_, idx) => idx + 1
                      ).map((m) => ({
                        value: String(m),
                        label: `Tháng ${String(m).padStart(2, '0')}/${year}`,
                      })),
                    ],
                  },
                  {
                    id: 'citRate',
                    label: 'Thuế suất TNDN',
                    value: citRateOverride,
                    onChange: (v: string) => setCitRateOverride(v),
                    options: [
                      { value: 'AUTO', label: 'Tự động (NĐ 320/2025)' },
                      { value: '15', label: '15% (DT ≤ 3 tỷ)' },
                      { value: '17', label: '17% (DT 3–50 tỷ)' },
                      { value: '20', label: '20% (Phổ thông)' },
                    ],
                  },
                ]
              : step === 2
                ? [
                    {
                      id: 'ob-quarter',
                      label: 'Quý',
                      value: obQuarterFilter,
                      minWidth: '135px',
                      onChange: (v: string) => {
                        setObQuarterFilter(v);
                        setObPage(1);
                      },
                      options: [
                        { value: 'ALL', label: 'Tất cả các quý' },
                        { value: '4', label: `Quý 4/${year}` },
                        { value: '3', label: `Quý 3/${year}` },
                        { value: '2', label: `Quý 2/${year}` },
                        { value: '1', label: `Quý 1/${year}` },
                      ],
                    },
                    {
                      id: 'ob-tax-type',
                      label: 'Loại kê khai',
                      value: obTaxTypeFilter,
                      minWidth: '175px',
                      onChange: (v: string) => {
                        setObTaxTypeFilter(v);
                        setObPage(1);
                      },
                      options: [
                        { value: 'ALL', label: 'Tất cả loại thuế' },
                        { value: 'VAT', label: '01/GTGT (TM 1701)' },
                        { value: 'CIT', label: '03/TNDN (TM 1052)' },
                        { value: 'PIT', label: '05/KK-TNCN (TM 1001)' },
                      ],
                    },
                  ]
                : step === 3
                ? [
                    {
                      id: 'pit-month',
                      label: 'Kỳ bảng lương',
                      value: month || String(year >= currentYear ? currentMonth : 12),
                      minWidth: '185px',
                      onChange: (v: string) => setMonth(v),
                      options: Array.from(
                        { length: year >= currentYear ? currentMonth : 12 },
                        (_, idx) => idx + 1
                      )
                        .reverse()
                        .map((m) => ({
                          value: String(m),
                          label: `Bảng lương T${String(m).padStart(2, '0')}/${year}`,
                        })),
                    },
                  ]
                : undefined
          }
          actions={
            step === 1 ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<FileEarmarkCode size={13} />}
                  onClick={() =>
                    handleDownloadHtkkXml({
                      taxType: 'VAT',
                      year,
                      quarter,
                      month: month || undefined,
                    })
                  }
                >
                  XML 01/GTGT
                </Button>
                <Button variant="outline" size="sm" leftIcon={<Printer size={13} />} onClick={() => setShowTaxPrint(true)}>
                  In tờ khai
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Check2Circle size={14} />}
                  onClick={() => {
                    const vatPeriodKey = month
                      ? `Tháng ${String(Number(month)).padStart(2, '0')}/${year}`
                      : `Quý ${quarter}/${year}`;
                    const vatPayable = Math.max(0, Math.round(Number(taxSummary?.vat01Gtgt?.c40) || 0));
                    const citPayable = Math.max(0, Math.round(Number(effectiveEstimatedCit) || 0));
                    setConfirmState({
                      open: true,
                      title: 'Chốt kỳ vào lịch nộp NSNN',
                      message: `Chốt tự động 01/GTGT (${vatPeriodKey}): ${fmtMoney(vatPayable)} và 03/TNDN tạm tính (Quý ${quarter}/${year}): ${fmtMoney(citPayable)} vào Lịch kê khai và nộp NSNN?`,
                      onConfirm: handleCommitPeriodToSchedule,
                    });
                  }}
                >
                  Chốt kỳ nộp NSNN
                </Button>
              </div>
            ) : step === 2 ? (
              <div className="flex items-center gap-2">
                <Button variant="primary" size="sm" leftIcon={<Plus size={15} />} onClick={() => setTaxOpen(true)}>
                  Thêm nghĩa vụ
                </Button>
              </div>
            ) : step === 3 ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Plus size={15} />}
                  onClick={() => {
                    setDepForm({
                      employeeName: '',
                      dependentName: '',
                      relationship: 'Con',
                      idNumber: '',
                      deductionFrom: `01/${year}`,
                      note: '',
                    });
                    setDepOpen(true);
                  }}
                >
                  Đăng ký người phụ thuộc
                </Button>
              </div>
            ) : step === 4 ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<FileEarmarkCode size={14} />}
                  onClick={() =>
                    handleDownloadHtkkXml({
                      taxType: 'CIT',
                      year,
                      annual: true,
                    })
                  }
                >
                  Xuất XML 03/TNDN
                </Button>
              </div>
            ) : undefined
          }
        />
      }
    >
      <div className={step === 2 ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'flex-1 min-h-0 overflow-y-auto'}>

        {step === 1 && (
          <div className="divide-y divide-slate-200">
            {taxSummary?.vat01Gtgt && (
              <div>
                <div className="px-3.5 py-2 border-b border-slate-100 flex items-center justify-between bg-slate-50/60">
                    <span className="text-xs font-bold text-slate-800 uppercase">
                      Bảng tổng hợp chỉ tiêu Tờ khai 01/GTGT — {taxSummary?.periodLabel || `Quý ${quarter}/${year}`}
                    </span>
                    <Badge variant="brand">Tiểu mục 1701</Badge>
                  </div>
                  <FullWidthTable loading={loading}>
                    <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
                      <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
                        <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
                          <th className="py-2 px-3 w-20">Mã CT</th>
                          <th className="py-2 px-3">Chỉ tiêu kê khai trên 01/GTGT</th>
                          <th className="py-2 px-3 text-right w-44">Số tiền (VNĐ)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {[
                          { code: '[22]', label: 'Thuế GTGT còn được khấu trừ kỳ trước chuyển sang', val: taxSummary.vat01Gtgt.c22 },
                          { code: '[23]', label: 'Giá trị hàng hóa, dịch vụ mua vào', val: taxSummary.vat01Gtgt.c23 },
                          { code: '[24]', label: 'Thuế GTGT hàng hóa, dịch vụ mua vào', val: taxSummary.vat01Gtgt.c24 },
                          { code: '[25]', label: 'Tổng số thuế GTGT được khấu trừ kỳ này (đã lọc NĐ 181/2025)', val: taxSummary.vat01Gtgt.c25 },
                          { code: '[34]', label: 'Tổng doanh thu hàng hóa, dịch vụ bán ra chịu thuế', val: taxSummary.vat01Gtgt.c34 },
                          { code: '[35]', label: 'Tổng số thuế GTGT hàng hóa, dịch vụ bán ra', val: taxSummary.vat01Gtgt.c35 },
                          { code: '[40]', label: 'Thuế GTGT phải nộp trong kỳ', val: taxSummary.vat01Gtgt.c40 },
                          { code: '[43]', label: 'Thuế GTGT còn được khấu trừ chuyển kỳ sau', val: taxSummary.vat01Gtgt.c43 },
                        ].map((r) => (
                          <tr key={r.code} className="hover:bg-slate-50/80">
                            <td className="py-2 px-3 font-mono font-bold text-[#003087]">{r.code}</td>
                            <td className="py-2 px-3 text-slate-700">{r.label}</td>
                            <td className="py-2 px-3 text-right font-mono font-bold">{fmtMoney(r.val)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </FullWidthTable>
              </div>
            )}

            {taxSummary?.citSummary && (
              <div>
                <div className="px-3.5 py-2 border-b border-slate-100 flex items-center justify-between bg-slate-50/60">
                  <span className="text-xs font-bold text-slate-800 uppercase">
                    Tổng hợp Thuế TNDN tạm tính (Mẫu 03/TNDN — NĐ 320/2025)
                  </span>
                  <Badge variant="brand">Tiểu mục 1052 • Thuế suất {effectiveCitRate}%</Badge>
                </div>
                <FullWidthTable loading={loading}>
                  <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
                    <tbody className="divide-y divide-slate-100">
                      <tr className="hover:bg-slate-50/80">
                        <td className="py-2 px-3 text-slate-700">Doanh thu tính thuế TNDN</td>
                        <td className="py-2 px-3 text-right font-mono font-bold w-44">{fmtMoney(taxSummary.citSummary.revenue)}</td>
                      </tr>
                      <tr className="hover:bg-slate-50/80">
                        <td className="py-2 px-3 text-slate-700">Chi phí được trừ</td>
                        <td className="py-2 px-3 text-right font-mono font-bold">{fmtMoney(taxSummary.citSummary.expense)}</td>
                      </tr>
                      <tr className="hover:bg-slate-50/80">
                        <td className="py-2 px-3 text-slate-700">Chi phí không được trừ (HĐ tiền mặt ≥ 5tr theo NĐ 181/2025)</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-rose-600">{fmtMoney(taxSummary.citSummary.nonDeductibleAmount)}</td>
                      </tr>
                      <tr className="hover:bg-slate-50/80">
                        <td className="py-2 px-3 text-slate-700 font-semibold">Thu nhập tính thuế TNDN</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-slate-900">{fmtMoney(taxSummary.citSummary.taxableProfit)}</td>
                      </tr>
                      <tr className="bg-amber-50/50">
                        <td className="py-2 px-3 font-bold text-slate-900">Thuế TNDN tạm tính ({effectiveCitRate}%)</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-rose-600">{fmtMoney(effectiveEstimatedCit)}</td>
                      </tr>
                    </tbody>
                  </table>
                </FullWidthTable>
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-auto">
              <FullWidthTable loading={loading} emptyText="Chưa có tờ khai nghĩa vụ thuế nào">
                <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
                  <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
                    <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
                      <th className="py-2 px-3">Tờ khai &amp; Loại thuế</th>
                      <th className="py-2 px-3">Kỳ tính thuế &amp; Hạn nộp</th>
                      <th className="py-2 px-3 text-right">Phải nộp</th>
                      <th className="py-2 px-3 text-right">Đã nộp</th>
                      <th className="py-2 px-3 text-right">Còn lại</th>
                      <th className="py-2 px-3">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredObligations.length === 0 ? (
                      <TableEmptyState colSpan={6} message="Chưa có tờ khai nghĩa vụ thuế nào" />
                    ) : (
                      paginatedObligations.map((r: any) => {
                        const remaining = Math.max(0, Number(r.payable_amount || 0) - Number(r.paid_amount || 0));
                        return (
                          <tr
                            key={r.id}
                            onClick={() => setSelectedObligation(r)}
                            className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                          >
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-[#003087]">{r.form_code}</span>
                                <Badge variant="brand">TM {r.sub_item_code}</Badge>
                              </div>
                              <div className="text-[11.5px] text-slate-500 mt-0.5">
                                {getTaxTypeName(r.tax_type, r.form_code)}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-800">{r.period_key}</div>
                              <div className="text-[11.5px] text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                                <span>Hạn nộp: {r.due_date ? fmtDateVN(r.due_date) : '—'}</span>
                                {r.dueStatus === 'overdue' && remaining > 0 && (
                                  <span className="text-[10.5px] font-bold text-rose-600">
                                    (Quá hạn {Math.abs(Number(r.daysUntilDue || 0))} ngày)
                                  </span>
                                )}
                                {r.dueStatus === 'due_soon' && remaining > 0 && (
                                  <span className="text-[10.5px] font-bold text-amber-600">
                                    (Còn {Number(r.daysUntilDue || 0)} ngày)
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold text-slate-800">{fmtMoney(r.payable_amount)}</td>
                            <td className="py-2.5 px-3 text-right font-bold text-emerald-700">{fmtMoney(r.paid_amount)}</td>
                            <td className="py-2.5 px-3 text-right font-bold text-rose-600">{fmtMoney(remaining)}</td>
                            <td className="py-2.5 px-3">
                              <div className="flex flex-col items-start gap-1">
                                <Badge
                                  variant={
                                    r.status === 'paid' || remaining === 0
                                      ? 'success'
                                      : r.dueStatus === 'overdue'
                                        ? 'danger'
                                        : 'warning'
                                  }
                                >
                                  {r.status === 'paid'
                                    ? 'Đã nộp đủ'
                                    : remaining === 0
                                      ? 'Không phát sinh'
                                      : r.paymentOrderCode
                                        ? r.paymentOrderStatusLabel || 'Chờ chi tiền'
                                        : r.approvalCode
                                          ? 'Chờ Giám đốc duyệt'
                                          : r.dueStatus === 'overdue'
                                            ? 'Quá hạn nộp'
                                            : 'Chờ nộp'}
                                </Badge>
                                {r.status !== 'paid' && (r.paymentOrderCode || r.approvalCode) && (
                                  <span className="text-[10.5px] font-semibold text-blue-700">
                                    {r.paymentOrderCode || r.approvalCode}
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </FullWidthTable>
            </div>
            <div className="shrink-0">
              <Pagination
                page={obSafePage}
                pageSize={obPageSize}
                totalItems={filteredObligations.length}
                onPageChange={setObPage}
                onPageSizeChange={(size) => {
                  setObPageSize(size);
                  setObPage(1);
                }}
              />
            </div>
          </div>
        )}

        {step === 3 && (
          <div>
            <div>
              <div className="px-3.5 py-2 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50/60">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xs font-bold text-slate-800 uppercase">
                    Thuế TNCN (Biểu 5 bậc 2026)
                  </span>
                  <div className="flex items-center gap-3 text-xs">
                    <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer text-slate-700">
                      <input
                        type="radio"
                        name="pitBasis"
                        checked={pitBasis === 'paid'}
                        onChange={() => setPitBasis('paid')}
                      />
                      Kê khai thực chi (Chuẩn 05/KK-TNCN)
                    </label>
                    <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer text-slate-700">
                      <input
                        type="radio"
                        name="pitBasis"
                        checked={pitBasis === 'accrued'}
                        onChange={() => setPitBasis('accrued')}
                      />
                      Tạm tính theo bảng lương
                    </label>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {taxSummary?.pitSummary?.payrollMonthLabel && (
                    <Badge variant={taxSummary?.pitSummary?.incomeSource === 'payroll' ? 'success' : 'warning'}>
                      {taxSummary.pitSummary.payrollMonthLabel}
                    </Badge>
                  )}
                  <Badge variant="brand">TM 1001</Badge>
                </div>
              </div>
              <FullWidthTable
                loading={loading}
                emptyText={
                  month
                    ? pitBasis === 'paid'
                      ? `Chưa phát sinh chi trả lương Tháng ${String(month).padStart(2, '0')}/${year}`
                      : `Chưa có dữ liệu bảng lương Tháng ${String(month).padStart(2, '0')}/${year}`
                    : 'Chưa có dữ liệu bảng lương'
                }
              >
                <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
                  <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
                    <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
                      <th className="py-2 px-3">Nhân viên</th>
                      <th className="py-2 px-3 text-right">Thu nhập chịu thuế</th>
                      <th className="py-2 px-3 text-center">Số NPT</th>
                      <th className="py-2 px-3 text-right">Tổng giảm trừ</th>
                      <th className="py-2 px-3 text-right">TN tính thuế</th>
                      <th className="py-2 px-3 text-right">Thuế TNCN</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(taxSummary?.pitSummary?.employees || []).length === 0 ? (
                      <TableEmptyState
                        colSpan={6}
                        message={
                          month
                            ? pitBasis === 'paid'
                              ? `Chưa phát sinh chi trả lương Tháng ${String(month).padStart(2, '0')}/${year} (chưa phát sinh nghĩa vụ nộp TNCN)`
                              : `Chưa có dữ liệu bảng lương Tháng ${String(month).padStart(2, '0')}/${year}`
                            : 'Chưa có dữ liệu bảng lương'
                        }
                      />
                    ) : (
                      (taxSummary?.pitSummary?.employees || [])
                      .filter((r: any) => {
                        if (!qLower) return true;
                        const empDeps = getEmployeeDependents(r);
                        return (
                          String(r.employeeName || r.fullName || '').toLowerCase().includes(qLower) ||
                          String(r.employeeCode || '').toLowerCase().includes(qLower) ||
                          String(r.departmentName || '').toLowerCase().includes(qLower) ||
                          resolvePositionLabel(r.position).toLowerCase().includes(qLower) ||
                          empDeps.some((d: any) => String(d.dependent_name || '').toLowerCase().includes(qLower))
                        );
                      })
                      .map((r: any, idx: number) => {
                        const rowKey = String(r.employeeId || r.employeeName || idx);
                        const empDeps = getEmployeeDependents(r);
                        const depCount = empDeps.length > 0 ? empDeps.length : Number(r.dependentsCount || 0);
                        const isExpanded = !!expandedEmpIds[rowKey];
                        const posLabel = resolvePositionLabel(r.position);
                        const deptLabel = r.departmentName && r.departmentName !== '-' ? r.departmentName : 'Chưa phân phòng ban';

                        return (
                          <React.Fragment key={rowKey}>
                            <tr
                              className="hover:bg-slate-50/80 cursor-pointer transition-colors"
                              onClick={() => setSelectedPitEmp(r)}
                            >
                              <td className="py-2 px-3">
                                <div className="font-bold text-slate-900">{r.employeeName || r.fullName || '-'}</div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {deptLabel} | {posLabel}
                                </div>
                              </td>
                              <td className="py-2 px-3 text-right font-mono">{fmtMoney(r.grossIncome)}</td>
                              <td className="py-2 px-3 text-center">
                                {empDeps.length > 0 ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setExpandedEmpIds((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
                                    }}
                                    title={isExpanded ? 'Ẩn danh sách người phụ thuộc' : 'Hiện danh sách người phụ thuộc'}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-xs font-semibold cursor-pointer transition-colors"
                                  >
                                    {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                    <span>{depCount}</span>
                                  </button>
                                ) : (
                                  <Badge variant="info">{depCount}</Badge>
                                )}
                              </td>
                              <td className="py-2 px-3 text-right font-mono text-emerald-700">{fmtMoney(r.totalDeduction)}</td>
                              <td className="py-2 px-3 text-right font-mono">{fmtMoney(r.taxableIncome)}</td>
                              <td className="py-2 px-3 text-right font-mono font-bold text-rose-600">{fmtMoney(r.pitTax)}</td>
                            </tr>

                            {isExpanded && empDeps.length > 0 && (
                              <tr className="bg-slate-50/70">
                                <td colSpan={6} className="px-6 py-2">
                                  <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                                    <table className="w-full text-left border-collapse text-xs">
                                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                                        <tr>
                                          <th className="py-1.5 px-3">Người phụ thuộc</th>
                                          <th className="py-1.5 px-3">Quan hệ</th>
                                          <th className="py-1.5 px-3">CCCD / Mã định danh</th>
                                          <th className="py-1.5 px-3">Giảm trừ từ</th>
                                          <th className="py-1.5 px-3 text-right w-14"></th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {empDeps.map((d: any) => (
                                          <tr key={d.id} className="hover:bg-slate-50/80">
                                            <td className="py-1.5 px-3 font-semibold text-slate-800">{d.dependent_name}</td>
                                            <td className="py-1.5 px-3">
                                              <Badge variant="info">{d.relationship || 'Người phụ thuộc'}</Badge>
                                            </td>
                                            <td className="py-1.5 px-3 font-mono">{d.id_number || '-'}</td>
                                            <td className="py-1.5 px-3 font-semibold">{d.deduction_from || '-'}</td>
                                            <td className="py-1.5 px-3 text-right">
                                              <Button
                                                size="sm"
                                                variant="ghost"
                                                onClick={() =>
                                                  setConfirmState({
                                                    open: true,
                                                    title: 'Xóa người phụ thuộc',
                                                    message: `Xóa người phụ thuộc ${d.dependent_name} của ${d.employee_name}?`,
                                                    onConfirm: async () => {
                                                      await fetch(`/api/finance/tax/pit-dependents/${d.id}`, { method: 'DELETE' });
                                                      await loadData();
                                                    },
                                                  })
                                                }
                                              >
                                                <Trash size={12} className="text-rose-500" />
                                              </Button>
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </FullWidthTable>
            </div>
          </div>
        )}

        {/* BƯỚC 4: QUYẾT TOÁN THUẾ CẢ NĂM (03/TNDN, 05/QTT-TNCN & ĐỐI SOÁT HÓA ĐƠN – SỔ CÁI) */}
        {step === 4 && (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4">
            {/* 4.1. Đối soát chéo Hóa đơn GTGT <-> Sổ cái & NĐ 181/2025 */}
            {annualSettlement?.crossCheck && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="border border-slate-200 rounded-xl p-3 bg-white">
                  <div className="text-[11px] font-semibold text-slate-500 uppercase">Đối soát Doanh thu TK 511 ↔ HĐ đầu ra</div>
                  <div className="mt-1 flex items-baseline justify-between text-xs">
                    <span className="text-slate-600">Sổ cái TK 511:</span>
                    <span className="font-mono font-bold text-slate-900">{fmtMoney(annualSettlement.crossCheck.glRevenue511)}</span>
                  </div>
                  <div className="flex items-baseline justify-between text-xs mt-0.5">
                    <span className="text-slate-600">HĐ GTGT đầu ra ({annualSettlement.crossCheck.outputInvoicesCount} HĐ):</span>
                    <span className="font-mono font-semibold text-teal-700">{fmtMoney(annualSettlement.crossCheck.outputInvoicesSubtotal)}</span>
                  </div>
                  <div className="mt-1.5 pt-1.5 border-t border-slate-100 flex items-center justify-between text-xs">
                    <span className="text-slate-500">Chưa xuất hóa đơn:</span>
                    <Badge variant={annualSettlement.crossCheck.unbilledRevenueGap > 0 ? 'warning' : 'success'}>
                      {fmtMoney(annualSettlement.crossCheck.unbilledRevenueGap)}
                    </Badge>
                  </div>
                </div>

                <div className="border border-slate-200 rounded-xl p-3 bg-white">
                  <div className="text-[11px] font-semibold text-slate-500 uppercase">Tình trạng hạch toán Hóa đơn GTGT</div>
                  <div className="mt-1 flex items-baseline justify-between text-xs">
                    <span className="text-slate-600">Tổng hóa đơn năm {year}:</span>
                    <span className="font-bold text-slate-900">{annualSettlement.crossCheck.totalInvoicesCount} hóa đơn</span>
                  </div>
                  <div className="mt-1.5 pt-1.5 border-t border-slate-100 flex items-center justify-between text-xs">
                    <span className="text-slate-500">Chưa ghi sổ cái:</span>
                    <Badge variant={annualSettlement.crossCheck.unpostedInvoicesCount > 0 ? 'warning' : 'success'}>
                      {annualSettlement.crossCheck.unpostedInvoicesCount} hóa đơn
                    </Badge>
                  </div>
                </div>

                <div className="border border-slate-200 rounded-xl p-3 bg-white">
                  <div className="text-[11px] font-semibold text-slate-500 uppercase">Kiểm soát NĐ 181/2025 (TM ≥ 5 triệu)</div>
                  <div className="mt-1 flex items-baseline justify-between text-xs">
                    <span className="text-slate-600">HĐ đầu vào tiền mặt ≥ 5tr:</span>
                    <span className="font-bold text-rose-600">{annualSettlement.crossCheck.cashOver5mInputCount} hóa đơn</span>
                  </div>
                  <div className="mt-1.5 pt-1.5 border-t border-slate-100 flex items-center justify-between text-xs">
                    <span className="text-slate-500">Giá trị có nguy cơ bị loại:</span>
                    <Badge variant={annualSettlement.crossCheck.cashOver5mInputCount > 0 ? 'danger' : 'success'}>
                      {fmtMoney(annualSettlement.crossCheck.cashOver5mInputTotal)}
                    </Badge>
                  </div>
                </div>
              </div>
            )}

            {/* 4.2. Quyết toán TNDN cả năm (03/TNDN) + Kiểm tra tạm nộp >= 80% NĐ 91/2022 */}
            {annualSettlement?.citAnnual && (
              <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between flex-wrap gap-2">
                  <div className="font-bold text-xs uppercase text-slate-800">
                    I. Quyết toán Thuế TNDN cả năm {year} (Mẫu 03/TNDN — Hạn nộp 31/03/{year + 1})
                  </div>
                  <Badge variant={annualSettlement.citAnnual.isCompliant80Pct ? 'success' : 'warning'}>
                    {annualSettlement.citAnnual.isCompliant80Pct
                      ? 'Đạt quy tắc tạm nộp ≥ 80% (NĐ 91/2022)'
                      : `Cần tạm nộp thêm tối thiểu ${fmtMoney(annualSettlement.citAnnual.shortfall80Pct)} trước 30/01/${year + 1}`}
                  </Badge>
                </div>
                <table className="w-full text-xs border-collapse">
                  <tbody>
                    <tr className="border-b border-slate-100">
                      <td className="py-2 px-3.5 text-slate-700">Doanh thu thuần tính thuế TNDN cả năm {year}</td>
                      <td className="py-2 px-3.5 text-right font-mono font-semibold">{fmtMoney(annualSettlement.citAnnual.netRevenue)}</td>
                    </tr>
                    <tr className="border-b border-slate-100">
                      <td className="py-2 px-3.5 text-slate-700">Tổng chi phí phát sinh cả năm</td>
                      <td className="py-2 px-3.5 text-right font-mono">{fmtMoney(annualSettlement.citAnnual.totalExpense)}</td>
                    </tr>
                    <tr className="border-b border-slate-100">
                      <td className="py-2 px-3.5 text-slate-700">Chi phí không được trừ (hóa đơn TM ≥ 5tr theo NĐ 181/2025)</td>
                      <td className="py-2 px-3.5 text-right font-mono text-rose-600">{fmtMoney(annualSettlement.citAnnual.nonDeductibleAmount)}</td>
                    </tr>
                    <tr className="border-b border-slate-100">
                      <td className="py-2 px-3.5 font-semibold text-slate-800">Thu nhập tính thuế TNDN cả năm</td>
                      <td className="py-2 px-3.5 text-right font-mono font-bold">{fmtMoney(annualSettlement.citAnnual.taxableProfit)}</td>
                    </tr>
                    <tr className="border-b border-slate-100 bg-amber-50/40">
                      <td className="py-2 px-3.5 font-bold text-slate-900">
                        Thuế TNDN phải nộp cả năm (Thuế suất {annualSettlement.citAnnual.citRate}% — NĐ 320/2025)
                      </td>
                      <td className="py-2 px-3.5 text-right font-mono font-bold text-amber-800">{fmtMoney(annualSettlement.citAnnual.annualCitPayable)}</td>
                    </tr>
                    <tr className="border-b border-slate-100">
                      <td className="py-2 px-3.5 text-slate-700">Đã tạm nộp 4 quý (từ Lịch nộp NSNN) / Ngưỡng tối thiểu 80%</td>
                      <td className="py-2 px-3.5 text-right font-mono">
                        <span className="font-semibold text-emerald-700">{fmtMoney(annualSettlement.citAnnual.provisionalCitPaid)}</span>
                        <span className="text-slate-400"> / {fmtMoney(annualSettlement.citAnnual.threshold80Pct)}</span>
                      </td>
                    </tr>
                    <tr className="bg-slate-50 font-bold">
                      <td className="py-2 px-3.5 text-slate-900">Số thuế TNDN còn phải nộp khi quyết toán (Tiểu mục 1052)</td>
                      <td className="py-2 px-3.5 text-right font-mono text-teal-700">{fmtMoney(annualSettlement.citAnnual.remainingCitPayable)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            {/* 4.3. Quyết toán TNCN cả năm (05/QTT-TNCN) */}
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between flex-wrap gap-2">
                <div className="font-bold text-xs uppercase text-slate-800">
                  II. Quyết toán Thuế TNCN cả năm {year} (Mẫu 05/QTT-TNCN — Giảm trừ 186tr bản thân + 74,4tr/NPT)
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <Badge variant="info">{annualSettlement?.pitAnnual?.employeesCount || 0} nhân sự</Badge>
                  <Badge variant="warning">
                    Tổng thuế năm: {fmtMoney(annualSettlement?.pitAnnual?.totalAnnualPitTax)}
                  </Badge>
                </div>
              </div>
              <FullWidthTable loading={loading}>
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                      <th className="py-2 px-3">Nhân sự</th>
                      <th className="py-2 px-3 text-center">Số tháng</th>
                      <th className="py-2 px-3 text-center">NPT</th>
                      <th className="py-2 px-3 text-right">Tổng TN năm</th>
                      <th className="py-2 px-3 text-right">Giảm trừ năm</th>
                      <th className="py-2 px-3 text-right">TN tính thuế</th>
                      <th className="py-2 px-3 text-right">Thuế năm</th>
                      <th className="py-2 px-3 text-right">Đã khấu trừ</th>
                      <th className="py-2 px-3 text-right">Nộp thêm / Hoàn</th>
                    </tr>
                  </thead>
                  <tbody>
                    {((annualSettlement?.pitAnnual?.employees || []) as any[])
                      .filter(
                        (e) =>
                          !qLower ||
                          String(e.fullName || '').toLowerCase().includes(qLower) ||
                          String(e.employeeCode || '').toLowerCase().includes(qLower)
                      )
                      .map((e: any) => (
                        <tr key={e.employeeId} className="border-b border-slate-100 hover:bg-slate-50/70">
                          <td className="py-2 px-3">
                            <div className="font-semibold text-slate-800">{e.fullName}</div>
                            <div className="text-[11px] text-slate-400">{e.employeeCode} • {e.departmentName}</div>
                          </td>
                          <td className="py-2 px-3 text-center">{e.monthsCount}</td>
                          <td className="py-2 px-3 text-center">{e.dependentsCount}</td>
                          <td className="py-2 px-3 text-right font-mono">{fmtMoney(e.totalIncome)}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-500">{fmtMoney(e.personalDeduction + e.dependentDeduction)}</td>
                          <td className="py-2 px-3 text-right font-mono">{fmtMoney(e.taxableIncome)}</td>
                          <td className="py-2 px-3 text-right font-mono font-semibold text-amber-700">{fmtMoney(e.annualPitTax)}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-600">{fmtMoney(e.pitWithheld)}</td>
                          <td className="py-2 px-3 text-right font-mono font-semibold">
                            {e.pitPayableMore > 0 ? (
                              <span className="text-rose-600">+{fmtMoney(e.pitPayableMore)}</span>
                            ) : e.pitRefund > 0 ? (
                              <span className="text-emerald-700">Hoàn {fmtMoney(e.pitRefund)}</span>
                            ) : (
                              <span className="text-slate-400">0 đ</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    {(!annualSettlement?.pitAnnual?.employees || annualSettlement.pitAnnual.employees.length === 0) && (
                      <TableEmptyState
                        colSpan={9}
                        message={`Chưa có dữ liệu bảng lương năm ${year} để tổng hợp quyết toán 05/QTT-TNCN.`}
                      />
                    )}
                  </tbody>
                </table>
              </FullWidthTable>
            </div>
          </div>
        )}
      </div>

      {/* OFFCANVAS LẬP TỜ KHAI THUẾ (width="400px") */}
      <Offcanvas
        isOpen={taxOpen}
        onClose={() => setTaxOpen(false)}
        title="Ghi nhận nghĩa vụ thuế"
        width="400px"
        confirmText="Lưu tờ khai"
        cancelText="Đóng"
        isSubmitting={taxSubmitting}
        onConfirm={handleSaveObligation}
      >
        <div className="space-y-3">
          <Select
            label="Loại thuế"
            value={taxForm.taxType}
            onChange={(e) => setTaxForm({ ...taxForm, taxType: e.target.value })}
            options={[
              { value: 'VAT', label: 'Thuế GTGT — 01/GTGT (TM 1701)' },
              { value: 'CIT', label: 'Thuế TNDN — 03/TNDN (TM 1052)' },
              { value: 'PIT', label: 'Thuế TNCN — 05/KK-TNCN (TM 1001)' },
            ]}
          />
          <Input
            label="Kỳ tính thuế"
            value={taxForm.periodKey}
            onChange={(e) => setTaxForm({ ...taxForm, periodKey: e.target.value })}
            placeholder="Q4/2026"
          />
          <NumberInput
            label="Thuế phát sinh"
            value={taxForm.taxAmount}
            suffix="đ"
            onValueChange={(v) => setTaxForm({ ...taxForm, taxAmount: v })}
          />
          <NumberInput
            label="Thuế được khấu trừ"
            value={taxForm.deductibleAmount}
            suffix="đ"
            onValueChange={(v) => setTaxForm({ ...taxForm, deductibleAmount: v })}
          />
          <NumberInput
            label="Đã nộp NSNN"
            value={taxForm.paidAmount}
            suffix="đ"
            onValueChange={(v) => setTaxForm({ ...taxForm, paidAmount: v })}
          />
        </div>
      </Offcanvas>

      {/* OFFCANVAS THÊM NGƯỜI PHỤ THUỘC (width="400px") */}
      <Offcanvas
        isOpen={depOpen}
        onClose={() => setDepOpen(false)}
        title="Đăng ký người phụ thuộc"
        width="400px"
        confirmText="Lưu"
        cancelText="Đóng"
        isSubmitting={depSubmitting}
        onConfirm={handleSaveDependent}
      >
        <div className="space-y-3">
          <Input
            label="Tên nhân viên"
            required
            value={depForm.employeeName}
            onChange={(e) => setDepForm({ ...depForm, employeeName: e.target.value })}
          />
          <Input
            label="Họ tên người phụ thuộc"
            required
            value={depForm.dependentName}
            onChange={(e) => setDepForm({ ...depForm, dependentName: e.target.value })}
          />
          <Input
            label="Quan hệ"
            value={depForm.relationship}
            onChange={(e) => setDepForm({ ...depForm, relationship: e.target.value })}
            placeholder="Con / Cha / Mẹ"
          />
          <Input
            label="CCCD / Định danh"
            value={depForm.idNumber}
            onChange={(e) => setDepForm({ ...depForm, idNumber: e.target.value })}
          />
          <Input
            label="Giảm trừ từ tháng"
            value={depForm.deductionFrom}
            onChange={(e) => setDepForm({ ...depForm, deductionFrom: e.target.value })}
            placeholder="01/2026"
          />
        </div>
      </Offcanvas>

      {/* OFFCANVAS CHI TIẾT NGHĨA VỤ THUẾ & TRÌNH DUYỆT NSNN (width="400px") */}
      <Offcanvas
        isOpen={Boolean(selectedObligation)}
        onClose={() => setSelectedObligation(null)}
        title={
          selectedObligation
            ? `${selectedObligation.form_code} — ${selectedObligation.period_key}`
            : 'Chi tiết nghĩa vụ thuế'
        }
        width="400px"
        footer={
          selectedObligation ? (() => {
            const rem = Math.max(
              0,
              Number(selectedObligation.payable_amount || 0) - Number(selectedObligation.paid_amount || 0)
            );
            const isPaid = selectedObligation.status === 'paid' || rem === 0;
            return (
              <div className="flex items-center justify-between gap-2 w-full">
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<FileEarmarkCode size={13} />}
                    onClick={() =>
                      handleDownloadHtkkXml({
                        taxType: selectedObligation.tax_type,
                        year: selectedObligation.year || year,
                        quarter: selectedObligation.quarter,
                        month: selectedObligation.month,
                        obligationId: selectedObligation.id,
                      })
                    }
                  >
                    Xuất XML
                  </Button>
                  {!selectedObligation.isAutoDraft && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setConfirmState({
                          open: true,
                          title: 'Xóa nghĩa vụ thuế',
                          message: `Xóa tờ khai ${selectedObligation.form_code} kỳ ${selectedObligation.period_key}?`,
                          onConfirm: async () => {
                            await fetch(`/api/finance/tax/obligations/${selectedObligation.id}`, { method: 'DELETE' });
                            setSelectedObligation(null);
                            await loadData();
                          },
                        })
                      }
                    >
                      <Trash size={14} className="text-rose-500" />
                    </Button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {!isPaid && !selectedObligation.paymentOrderCode && !selectedObligation.approvalCode && (
                    <Button
                      size="sm"
                      variant="primary"
                      isLoading={obActionLoading}
                      onClick={async () => {
                        setObActionLoading(true);
                        try {
                          const taxName = getTaxTypeName(selectedObligation.tax_type, selectedObligation.form_code);
                          const periodClean = String(selectedObligation.period_key || '').replace(/[^A-Za-z0-9]/g, '');
                          const approvalCode = `TD-NSNN-${selectedObligation.sub_item_code}-${periodClean}`;
                          const appRes = await fetch('/api/approval-requests', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              entityType: 'tax_payment',
                              entityId: selectedObligation.id,
                              entityCode: approvalCode,
                              entityTitle: `Đề xuất nộp thuế NSNN ${selectedObligation.form_code} (${selectedObligation.period_key})`,
                              department: 'Phòng Tài chính – Kế toán',
                              requestedByName: 'Kế toán thuế',
                              amount: rem,
                              priority: selectedObligation.dueStatus === 'overdue' ? 'urgent' : 'high',
                              reason: `${taxName} — Tiểu mục ${selectedObligation.sub_item_code} — Kỳ ${selectedObligation.period_key} (Hạn nộp: ${fmtDateVN(selectedObligation.due_date)})`,
                              metadata: {
                                loaiText: 'Đề xuất nộp thuế NSNN',
                                obligationId: selectedObligation.id,
                                approvalCode,
                                formCode: selectedObligation.form_code,
                                subItemCode: selectedObligation.sub_item_code,
                                periodKey: selectedObligation.period_key,
                                dueDate: selectedObligation.due_date,
                                amount: rem,
                              },
                            }),
                          });
                          if (!appRes.ok) {
                            const errData = await appRes.json().catch(() => ({}));
                            notify('error', 'Không gửi được hồ sơ trình duyệt', errData?.error || `HTTP ${appRes.status}`);
                            return;
                          }
                          window.dispatchEvent(new CustomEvent('decodoor_approval_documents_updated'));
                          window.dispatchEvent(new CustomEvent('seajong_approval_documents_updated'));
                          window.dispatchEvent(new CustomEvent('seajong_notifications_updated'));
                          notify(
                            'success',
                            'Đã gửi hồ sơ trình Giám đốc duyệt',
                            `Hồ sơ ${approvalCode} đang chờ Ban Giám đốc phê duyệt. Sau khi duyệt sẽ tự động sinh Lệnh chi tiền.`
                          );
                          setSelectedObligation(null);
                          await loadData();
                        } finally {
                          setObActionLoading(false);
                        }
                      }}
                    >
                      Trình duyệt
                    </Button>
                  )}
                  {!isPaid && (
                    <Button
                      size="sm"
                      variant="outline"
                      leftIcon={<Check2Circle size={13} />}
                      onClick={() =>
                        setConfirmState({
                          open: true,
                          title: 'Xác nhận nộp thuế NSNN',
                          message: `Ghi nhận đã nộp đủ ${fmtMoney(selectedObligation.payable_amount)} cho ${selectedObligation.form_code} (${selectedObligation.period_key}) và tự động hạch toán Sổ cái TK 333?`,
                          onConfirm: async () => {
                            await fetch('/api/finance/tax/obligations', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                id: selectedObligation.id,
                                taxType: selectedObligation.tax_type,
                                formCode: selectedObligation.form_code,
                                subItemCode: selectedObligation.sub_item_code,
                                periodKey: selectedObligation.period_key,
                                year: selectedObligation.year,
                                dueDate: selectedObligation.due_date,
                                taxableAmount: selectedObligation.taxable_amount,
                                taxAmount: selectedObligation.tax_amount,
                                deductibleAmount: selectedObligation.deductible_amount,
                                payableAmount: selectedObligation.payable_amount,
                                paidAmount: selectedObligation.payable_amount,
                                status: 'paid',
                              }),
                            });
                            notify('success', 'Đã nộp NSNN', `${selectedObligation.form_code} kỳ ${selectedObligation.period_key}`);
                            setSelectedObligation(null);
                            await loadData();
                          },
                        })
                      }
                    >
                      Đã nộp thuế
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" onClick={() => setSelectedObligation(null)}>
                    Đóng
                  </Button>
                </div>
              </div>
            );
          })() : undefined
        }
      >
        {selectedObligation && (() => {
          const rem = Math.max(
            0,
            Number(selectedObligation.payable_amount || 0) - Number(selectedObligation.paid_amount || 0)
          );
          return (
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between pb-2.5 border-b border-slate-100">
                <div>
                  <div className="font-bold text-[#003087] text-base">{selectedObligation.form_code}</div>
                  <div className="text-xs text-slate-500">
                    {getTaxTypeName(selectedObligation.tax_type, selectedObligation.form_code)}
                  </div>
                </div>
                <Badge variant="brand">TM {selectedObligation.sub_item_code}</Badge>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">Kỳ tính thuế</div>
                  <div className="font-bold text-slate-800 mt-0.5">{selectedObligation.period_key}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">Hạn nộp NSNN</div>
                  <div className="font-bold text-slate-800 mt-0.5">
                    {selectedObligation.due_date ? fmtDateVN(selectedObligation.due_date) : '—'}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 divide-y divide-slate-100 text-xs">
                <div className="flex justify-between px-3 py-2">
                  <span className="text-slate-500">Căn cứ / Thu nhập chịu thuế</span>
                  <span className="font-semibold text-slate-800">{fmtMoney(selectedObligation.taxable_amount)}</span>
                </div>
                <div className="flex justify-between px-3 py-2">
                  <span className="text-slate-500">Thuế phát sinh trong kỳ</span>
                  <span className="font-semibold text-slate-800">{fmtMoney(selectedObligation.tax_amount)}</span>
                </div>
                {Number(selectedObligation.deductible_amount || 0) > 0 && (
                  <div className="flex justify-between px-3 py-2">
                    <span className="text-slate-500">Được khấu trừ</span>
                    <span className="font-semibold text-emerald-700">{fmtMoney(selectedObligation.deductible_amount)}</span>
                  </div>
                )}
                <div className="flex justify-between px-3 py-2 bg-slate-50/70">
                  <span className="font-semibold text-slate-700">Tổng phải nộp</span>
                  <span className="font-bold text-slate-900">{fmtMoney(selectedObligation.payable_amount)}</span>
                </div>
                <div className="flex justify-between px-3 py-2">
                  <span className="text-slate-500">Đã nộp NSNN</span>
                  <span className="font-bold text-emerald-700">{fmtMoney(selectedObligation.paid_amount)}</span>
                </div>
                <div className="flex justify-between px-3 py-2 bg-rose-50/40">
                  <span className="font-semibold text-rose-700">Còn phải nộp</span>
                  <span className="font-bold text-rose-600">{fmtMoney(rem)}</span>
                </div>
              </div>

              {selectedObligation.approvalCode && !selectedObligation.paymentOrderCode && (
                <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-amber-50/70 border border-amber-100 text-xs">
                  <span className="text-slate-600">Hồ sơ trình duyệt</span>
                  <span className="font-bold text-amber-800">
                    {selectedObligation.approvalCode} (Chờ Giám đốc duyệt)
                  </span>
                </div>
              )}

              {selectedObligation.paymentOrderCode && (
                <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-blue-50/60 border border-blue-100 text-xs">
                  <span className="text-slate-600">Lệnh chi NSNN</span>
                  <span className="font-bold text-[#003087]">
                    {selectedObligation.paymentOrderCode} ({selectedObligation.paymentOrderStatusLabel || 'Chờ duyệt'})
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 border border-slate-100 text-xs">
                <span className="text-slate-500">Tài khoản hạch toán</span>
                <span className="font-semibold text-slate-800">
                  Nợ TK {selectedObligation.tax_type === 'VAT' ? '3331' : selectedObligation.tax_type === 'CIT' ? '3334' : '3335'} / Có TK 1121
                </span>
              </div>
            </div>
          );
        })()}
      </Offcanvas>

      {showTaxPrint && taxSummary && (
        <PrintPreview
          isOpen={showTaxPrint}
          onClose={() => setShowTaxPrint(false)}
          hideSidebar={true}
          documentTitle={`TỜ KHAI THUẾ GTGT (01/GTGT) & TNDN (03/TNDN) — ${month ? `T${month}` : `Q${quarter}`}/${year}`}
          documentCode={month ? `TK-THUE-${year}${month}` : `TK-THUE-Q${quarter}-${year}`}
          defaultOrientation="portrait"
          defaultPaperSize="A4"
        >
          <div className="text-slate-900 text-xs" style={{ fontFamily: '"Times New Roman", Times, serif' }}>
            {/* Quốc hiệu - Tiêu ngữ căn giữa + Khung Mẫu số góc phải chuẩn TT 80/2021/TT-BTC */}
            <div style={{ position: 'relative', marginBottom: '12px' }}>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                  CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
                </div>
                <div style={{ fontSize: '12px', fontWeight: 700, marginTop: '2px' }}>
                  Độc lập - Tự do - Hạnh phúc
                </div>
                <div style={{ width: '120px', height: '1px', backgroundColor: '#0f172a', margin: '3px auto 0' }} />
              </div>
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  right: 0,
                  border: '1px solid #334155',
                  padding: '3px 8px',
                  fontSize: '9.5px',
                  textAlign: 'center',
                  lineHeight: 1.35,
                  maxWidth: '185px',
                }}
              >
                <div style={{ fontWeight: 700 }}>Mẫu số: 01/GTGT & 03/TNDN</div>
                <div style={{ fontStyle: 'italic' }}>
                  (Ban hành kèm theo Thông tư số 80/2021/TT-BTC ngày 29/9/2021 của Bộ Tài chính)
                </div>
              </div>
            </div>

            {/* Tiêu đề Tờ khai chuẩn */}
            <div style={{ textAlign: 'center', marginTop: '26px', marginBottom: '10px' }}>
              <h2 style={{ fontSize: '15px', fontWeight: 700, textTransform: 'uppercase', margin: 0 }}>
                TỜ KHAI TỔNG HỢP THUẾ GIÁ TRỊ GIA TĂNG & THUẾ TNDN TẠM TÍNH
              </h2>
              <div style={{ fontSize: '11.5px', fontStyle: 'italic', marginTop: '3px' }}>
                (Áp dụng theo Thông tư 80/2021/TT-BTC, Nghị định 181/2025/NĐ-CP và Nghị định 320/2025/NĐ-CP)
              </div>
              <div style={{ fontSize: '12px', marginTop: '6px' }}>
                <span style={{ fontWeight: 700 }}>[01] Kỳ tính thuế:</span>{' '}
                {month ? `Tháng ${month} năm ${year}` : `Quý ${quarter} năm ${year}`}
              </div>
              <div style={{ fontSize: '11.5px', marginTop: '3px' }}>
                <span style={{ fontWeight: 700 }}>[02] Lần đầu:</span> [x] &nbsp;&nbsp;&nbsp;&nbsp;
                <span style={{ fontWeight: 700 }}>[03] Bổ sung lần thứ:</span> [ &nbsp;&nbsp; ]
              </div>
            </div>

            {/* Thông tin Người nộp thuế chuẩn TT 80/2021 */}
            <div style={{ fontSize: '12px', lineHeight: 1.65, marginBottom: '10px' }}>
              <div>
                <span style={{ fontWeight: 700 }}>[04] Tên người nộp thuế:</span>{' '}
                <span style={{ fontWeight: 700, textTransform: 'uppercase' }}>
                  {company.company_name || 'CÔNG TY CỔ PHẦN SEAJONG VIỆT NAM'}
                </span>
              </div>
              <div>
                <span style={{ fontWeight: 700 }}>[05] Mã số thuế:</span>{' '}
                <span style={{ fontWeight: 700, letterSpacing: '1px' }}>
                  {company.tax_code || '—'}
                </span>
              </div>
              <div>
                <span style={{ fontWeight: 700 }}>[06] Địa chỉ:</span>{' '}
                {company.address || 'Sàn dịch vụ thương mại tầng 1, chung cư CT3, Khu nhà ở Cầu Diễn, Phường Phú Diễn, Thành Phố Hà Nội, Việt Nam'}
              </div>
              <div>
                <span style={{ fontWeight: 700 }}>[07] Điện thoại:</span> {company.phone || '0931339343'}
                &nbsp;&nbsp;&nbsp;&nbsp;
                <span style={{ fontWeight: 700 }}>[08] Email:</span> {company.email || 'contact@seajong.com'}
              </div>
            </div>

            <div style={{ textAlign: 'right', fontSize: '11px', fontStyle: 'italic', marginBottom: '4px' }}>
              Đơn vị tính: Đồng Việt Nam (VNĐ)
            </div>

            <h3 style={{ fontWeight: 700, fontSize: '12px', textTransform: 'uppercase', marginBottom: '6px' }}>
              I. Tờ khai thuế Giá trị gia tăng (Mẫu 01/GTGT — Tiểu mục 1701)
            </h3>
            <table className="w-full border-collapse border border-slate-700 text-[11.5px] mb-4">
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-slate-700 p-1.5 text-center w-10">STT</th>
                  <th className="border border-slate-700 p-1.5 text-left">Chỉ tiêu</th>
                  <th className="border border-slate-700 p-1.5 text-center w-16">Mã số</th>
                  <th className="border border-slate-700 p-1.5 text-right w-40">Số tiền (VNĐ)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-700 p-1.5 text-center">1</td>
                  <td className="border border-slate-700 p-1.5">Thuế GTGT còn được khấu trừ kỳ trước chuyển sang</td>
                  <td className="border border-slate-700 p-1.5 text-center">[22]</td>
                  <td className="border border-slate-700 p-1.5 text-right">{fmtMoney(taxSummary.vat01Gtgt?.c22)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 p-1.5 text-center">2</td>
                  <td className="border border-slate-700 p-1.5">Giá trị hàng hóa, dịch vụ mua vào</td>
                  <td className="border border-slate-700 p-1.5 text-center">[23]</td>
                  <td className="border border-slate-700 p-1.5 text-right">{fmtMoney(taxSummary.vat01Gtgt?.c23)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 p-1.5 text-center">3</td>
                  <td className="border border-slate-700 p-1.5">Thuế GTGT của hàng hóa, dịch vụ mua vào</td>
                  <td className="border border-slate-700 p-1.5 text-center">[24]</td>
                  <td className="border border-slate-700 p-1.5 text-right">{fmtMoney(taxSummary.vat01Gtgt?.c24)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 p-1.5 text-center">4</td>
                  <td className="border border-slate-700 p-1.5">Tổng số thuế GTGT được khấu trừ kỳ này (đã lọc NĐ 181/2025)</td>
                  <td className="border border-slate-700 p-1.5 text-center">[25]</td>
                  <td className="border border-slate-700 p-1.5 text-right">{fmtMoney(taxSummary.vat01Gtgt?.c25)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 p-1.5 text-center">5</td>
                  <td className="border border-slate-700 p-1.5">Tổng doanh thu hàng hóa, dịch vụ bán ra chịu thuế GTGT</td>
                  <td className="border border-slate-700 p-1.5 text-center">[34]</td>
                  <td className="border border-slate-700 p-1.5 text-right">{fmtMoney(taxSummary.vat01Gtgt?.c34)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 p-1.5 text-center">6</td>
                  <td className="border border-slate-700 p-1.5">Tổng thuế GTGT hàng hóa, dịch vụ bán ra</td>
                  <td className="border border-slate-700 p-1.5 text-center">[35]</td>
                  <td className="border border-slate-700 p-1.5 text-right">{fmtMoney(taxSummary.vat01Gtgt?.c35)}</td>
                </tr>
                <tr className="font-bold">
                  <td className="border border-slate-700 p-1.5 text-center">7</td>
                  <td className="border border-slate-700 p-1.5">Thuế GTGT phải nộp trong kỳ</td>
                  <td className="border border-slate-700 p-1.5 text-center">[40]</td>
                  <td className="border border-slate-700 p-1.5 text-right">{fmtMoney(taxSummary.vat01Gtgt?.c40)}</td>
                </tr>
                <tr className="font-bold">
                  <td className="border border-slate-700 p-1.5 text-center">8</td>
                  <td className="border border-slate-700 p-1.5">Thuế GTGT còn được khấu trừ chuyển kỳ sau</td>
                  <td className="border border-slate-700 p-1.5 text-center">[43]</td>
                  <td className="border border-slate-700 p-1.5 text-right">{fmtMoney(taxSummary.vat01Gtgt?.c43)}</td>
                </tr>
              </tbody>
            </table>

            <h3 style={{ fontWeight: 700, fontSize: '12px', textTransform: 'uppercase', marginBottom: '6px' }}>
              II. Thuế Thu nhập doanh nghiệp tạm tính (Mẫu 03/TNDN — Tiểu mục 1052)
            </h3>
            <table className="w-full border-collapse border border-slate-700 text-[11.5px] mb-4">
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-slate-700 p-1.5 text-center w-10">STT</th>
                  <th className="border border-slate-700 p-1.5 text-left">Chỉ tiêu</th>
                  <th className="border border-slate-700 p-1.5 text-center w-16">Mã số</th>
                  <th className="border border-slate-700 p-1.5 text-right w-40">Số tiền (VNĐ)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-700 p-1.5 text-center">1</td>
                  <td className="border border-slate-700 p-1.5">Doanh thu tính thuế TNDN trong kỳ</td>
                  <td className="border border-slate-700 p-1.5 text-center">[A1]</td>
                  <td className="border border-slate-700 p-1.5 text-right">{fmtMoney(taxSummary.citSummary?.revenue)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 p-1.5 text-center">2</td>
                  <td className="border border-slate-700 p-1.5">Chi phí được trừ khi xác định thu nhập chịu thuế</td>
                  <td className="border border-slate-700 p-1.5 text-center">[B1]</td>
                  <td className="border border-slate-700 p-1.5 text-right">{fmtMoney(taxSummary.citSummary?.expense)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 p-1.5 text-center">3</td>
                  <td className="border border-slate-700 p-1.5">Chi phí không được trừ (hóa đơn tiền mặt ≥ 5 triệu — NĐ 181/2025)</td>
                  <td className="border border-slate-700 p-1.5 text-center">[B4]</td>
                  <td className="border border-slate-700 p-1.5 text-right">{fmtMoney(taxSummary.citSummary?.nonDeductibleAmount)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 p-1.5 text-center">4</td>
                  <td className="border border-slate-700 p-1.5">Thu nhập tính thuế TNDN</td>
                  <td className="border border-slate-700 p-1.5 text-center">[C4]</td>
                  <td className="border border-slate-700 p-1.5 text-right">{fmtMoney(taxSummary.citSummary?.taxableProfit)}</td>
                </tr>
                <tr className="font-bold">
                  <td className="border border-slate-700 p-1.5 text-center">5</td>
                  <td className="border border-slate-700 p-1.5">
                    Thuế TNDN tạm tính (thuế suất {taxSummary.citSummary?.recommendedCitRate || 20}% — NĐ 320/2025)
                  </td>
                  <td className="border border-slate-700 p-1.5 text-center">[D1]</td>
                  <td className="border border-slate-700 p-1.5 text-right">{fmtMoney(taxSummary.citSummary?.estimatedCit)}</td>
                </tr>
                <tr className="font-bold bg-slate-100">
                  <td colSpan={3} className="border border-slate-700 p-1.5 uppercase">
                    Tổng nghĩa vụ thuế phải nộp NSNN trong kỳ ([40] + [D1])
                  </td>
                  <td className="border border-slate-700 p-1.5 text-right">
                    {fmtMoney((Number(taxSummary.vat01Gtgt?.c40) || 0) + (Number(taxSummary.citSummary?.estimatedCit) || 0))}
                  </td>
                </tr>
              </tbody>
            </table>

            {/* Cam đoan & Chữ ký chuẩn TT 80/2021/TT-BTC */}
            <div style={{ fontSize: '11.5px', fontStyle: 'italic', marginBottom: '6px' }}>
              Tôi cam đoan số liệu kê khai trên là đúng sự thật và chịu trách nhiệm trước pháp luật về những số liệu đã kê khai./.
            </div>
            <div style={{ textAlign: 'right', fontSize: '11.5px', fontStyle: 'italic', marginBottom: '10px' }}>
              Hà Nội, ngày {new Date().getDate()} tháng {new Date().getMonth() + 1} năm {new Date().getFullYear()}
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: '16px',
                textAlign: 'center',
                pageBreakInside: 'avoid',
                fontSize: '11.5px',
              }}
            >
              <div>
                <div style={{ fontWeight: 700, textTransform: 'uppercase' }}>Người lập biểu</div>
                <div style={{ fontSize: '10.5px', fontStyle: 'italic' }}>(Ký, ghi rõ họ tên)</div>
                <div style={{ height: '72px' }} />
              </div>
              <div>
                <div style={{ fontWeight: 700, textTransform: 'uppercase' }}>Kế toán trưởng</div>
                <div style={{ fontSize: '10.5px', fontStyle: 'italic' }}>(Ký, ghi rõ họ tên)</div>
                <div style={{ height: '72px' }} />
              </div>
              <div>
                <div style={{ fontWeight: 700, textTransform: 'uppercase' }}>Người nộp thuế hoặc đại diện hợp pháp</div>
                <div style={{ fontSize: '10.5px', fontStyle: 'italic' }}>(Ký, ghi rõ họ tên; chức vụ và đóng dấu)</div>
                <div style={{ height: '72px' }} />
              </div>
            </div>
          </div>
        </PrintPreview>
      )}

      {/* OFFCANVAS CHI TIẾT THUẾ TNCN NHÂN VIÊN (width="400px") */}
      <Offcanvas
        isOpen={Boolean(selectedPitEmp)}
        onClose={() => setSelectedPitEmp(null)}
        title={selectedPitEmp ? selectedPitEmp.employeeName || selectedPitEmp.fullName || 'Chi tiết thuế TNCN' : 'Chi tiết thuế TNCN'}
        width="400px"
        footer={null}
      >
        {selectedPitEmp && (() => {
          const empDeps = getEmployeeDependents(selectedPitEmp);
          const depCount = empDeps.length > 0 ? empDeps.length : Number(selectedPitEmp.dependentsCount || 0);
          const posLabel = resolvePositionLabel(selectedPitEmp.position);
          const deptLabel =
            selectedPitEmp.departmentName && selectedPitEmp.departmentName !== '-'
              ? selectedPitEmp.departmentName
              : 'Chưa phân phòng ban';
          const personalDed = Number(selectedPitEmp.personalDeduction ?? 15_500_000);
          const insDed = Number(selectedPitEmp.insuranceDeduction || 0);
          const depDed = Number(selectedPitEmp.dependentDeduction ?? depCount * 6_200_000);
          const totalDed = Number(selectedPitEmp.totalDeduction ?? personalDed + insDed + depDed);

          return (
            <div className="space-y-3 text-[13px]">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 text-sm">
                    {selectedPitEmp.employeeName || selectedPitEmp.fullName}
                  </span>
                  {selectedPitEmp.employeeCode && (
                    <Badge variant="brand">{selectedPitEmp.employeeCode}</Badge>
                  )}
                </div>
                <div className="text-xs text-slate-600">
                  {deptLabel} | {posLabel}
                </div>
                {selectedPitEmp.payrollPeriod && (
                  <div className="text-[11px] font-semibold text-sky-700">
                    Kỳ bảng lương: {selectedPitEmp.payrollPeriod}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 divide-y divide-slate-100">
                {Number(selectedPitEmp.taxExemptAllowance || 0) > 0 && (
                  <>
                    <div className="px-3 py-2 flex items-center justify-between">
                      <span className="text-slate-600">Tổng thu nhập bảng lương</span>
                      <span className="font-mono text-slate-800">{fmtMoney(selectedPitEmp.totalIncome)}</span>
                    </div>
                    <div className="px-3 py-2 flex items-center justify-between">
                      <span className="text-slate-600">Phụ cấp miễn thuế (ăn trưa, ĐT)</span>
                      <span className="font-mono text-emerald-700">-{fmtMoney(selectedPitEmp.taxExemptAllowance)}</span>
                    </div>
                  </>
                )}
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="text-slate-600">Thu nhập chịu thuế</span>
                  <span className="font-mono font-semibold text-slate-900">{fmtMoney(selectedPitEmp.grossIncome)}</span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="text-slate-600">Giảm trừ bản thân</span>
                  <span className="font-mono text-slate-800">{fmtMoney(personalDed)}</span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="text-slate-600">Bảo hiểm bắt buộc (10,5%)</span>
                  <span className="font-mono text-slate-800">{fmtMoney(insDed)}</span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="text-slate-600">Giảm trừ NPT ({depCount})</span>
                  <span className="font-mono text-slate-800">{fmtMoney(depDed)}</span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between bg-emerald-50/50">
                  <span className="font-semibold text-emerald-800">Tổng giảm trừ</span>
                  <span className="font-mono font-bold text-emerald-700">{fmtMoney(totalDed)}</span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="text-slate-600">Thu nhập tính thuế</span>
                  <span className="font-mono font-semibold text-slate-900">{fmtMoney(selectedPitEmp.taxableIncome)}</span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between bg-rose-50/50">
                  <span className="font-bold text-slate-900">Thuế TNCN tạm tính (5 bậc)</span>
                  <span className="font-mono font-bold text-rose-600">{fmtMoney(selectedPitEmp.pitTax)}</span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-slate-700">
                    Người phụ thuộc ({empDeps.length})
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<Plus size={12} />}
                    onClick={() => {
                      const empName = selectedPitEmp.employeeName || selectedPitEmp.fullName || '';
                      setSelectedPitEmp(null);
                      setDepForm({
                        employeeName: empName,
                        dependentName: '',
                        relationship: 'Con',
                        idNumber: '',
                        deductionFrom: `01/${year}`,
                        note: '',
                      });
                      setDepOpen(true);
                    }}
                  >
                    Thêm NPT
                  </Button>
                </div>

                {empDeps.length === 0 ? (
                  <div className="p-3 rounded-lg border border-dashed border-slate-200 text-center text-xs text-slate-400">
                    Chưa đăng ký người phụ thuộc
                  </div>
                ) : (
                  <div className="rounded-lg border border-slate-200 divide-y divide-slate-100">
                    {empDeps.map((d: any) => (
                      <div key={d.id} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800 truncate">{d.dependent_name}</div>
                          <div className="text-[11px] text-slate-500">
                            {d.relationship || 'NPT'} • {d.id_number || 'Chưa có CCCD'} • Từ {d.deduction_from || '-'}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setConfirmState({
                              open: true,
                              title: 'Xóa người phụ thuộc',
                              message: `Xóa người phụ thuộc ${d.dependent_name} của ${d.employee_name}?`,
                              onConfirm: async () => {
                                await fetch(`/api/finance/tax/pit-dependents/${d.id}`, { method: 'DELETE' });
                                await loadData();
                              },
                            })
                          }
                        >
                          <Trash size={12} className="text-rose-500" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </Offcanvas>

      <ConfirmDialog
        isOpen={Boolean(confirmState?.open)}
        variant="danger"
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
    </StepPage>
  );
};

export default TaxDeclarationsView;
