import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  Bank,
  CashStack,
  Download,
  Printer,
  ArrowDownLeft,
  ArrowUpRight,
  Calendar3,
  Funnel,
} from 'react-bootstrap-icons';
import { Modal } from '../../../components/common/Modal';
import { Button } from '../../../components/common/Button';
import { Badge } from '../../../components/common/Badge';
import { Input } from '../../../components/common/Input';
import { TableToolbar, type TableToolbarFilter } from '../../../components/common/TableToolbar';
import { FullWidthTable } from '../../../components/common/FullWidthTable';
import { Pagination, getStoredPageSize } from '../../../components/common/Pagination';
import { useCompanyInfo } from '../../../hooks/useCompanyInfo';

export interface CashAssetStatementAsset {
  id: string;
  code: string;
  name: string;
  type: 'cash' | 'bank' | 'term_deposit' | string;
  accountNumber?: string;
  bankName?: string;
  branch?: string;
  balance: number;
  currency?: string;
  managerName?: string;
  status?: string;
  notes?: string;
}

interface StatementTransaction {
  id: string;
  date: string;
  time?: string;
  sortTs: number;
  createdAt: string;
  voucherCode: string;
  voucherType: string;
  referenceCode: string;
  partnerName: string;
  executor?: string;
  executorDepartment?: string;
  description: string;
  paymentMethod: string;
  debitAccount: string;
  creditAccount: string;
  counterAccount: string;
  cashIn: number;
  cashOut: number;
  runningBalance: number;
  notes: string;
}

interface StatementResponse {
  asset: CashAssetStatementAsset;
  summary: {
    openingBalance: number;
    totalIn: number;
    totalOut: number;
    closingBalance: number;
    transactionCount: number;
  };
  transactions: StatementTransaction[];
}

export interface CashAssetStatementModalProps {
  isOpen: boolean;
  onClose: () => void;
  asset: CashAssetStatementAsset | null;
}

const FONT_CONDENSED = "'Roboto Condensed', sans-serif";

const formatVND = (val: number) => `${Math.round(val || 0).toLocaleString('vi-VN')} đ`;
const formatNumber = (val: number) => Math.round(val || 0).toLocaleString('vi-VN');

const extractTimeHms = (timeStr?: string, dateStr?: string, createdAt?: string): string => {
  for (const candidate of [timeStr, dateStr, createdAt]) {
    const s = String(candidate || '').trim();
    if (!s) continue;
    const m = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (m) {
      return `${m[1].padStart(2, '0')}:${m[2]}:${m[3] || '00'}`;
    }
  }
  return '08:30:00';
};

const parseDateMs = (dStr?: string, fallbackIso?: string): number => {
  const s = String(dStr || '').trim();
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])).getTime();
  const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymd) return new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])).getTime();
  const fb = fallbackIso ? new Date(String(fallbackIso).replace(' ', 'T')).getTime() : 0;
  return Number.isFinite(fb) ? fb : 0;
};

interface SimpleEmployee {
  fullName: string;
  departmentName: string;
}

const isGenericRoleLabel = (s?: string): boolean => {
  const low = String(s || '').trim().toLowerCase();
  if (!low) return true;
  return (
    low.startsWith('kế toán') ||
    low.startsWith('phòng ') ||
    low.startsWith('bộ phận') ||
    low.startsWith('thủ kho') ||
    low.startsWith('thủ quỹ') ||
    low.startsWith('ban giám đốc') ||
    low.startsWith('hệ thống') ||
    low.includes('seajong')
  );
};

const resolveExecutorDisplay = (
  rawExecutor?: string,
  rawDepartment?: string,
  sourceModule?: string,
  employees: SimpleEmployee[] = []
): { name: string; department: string } => {
  const raw = String(rawExecutor || '').trim();
  const parenMatch = raw.match(/^(.*?)\s*\((.*?)\)\s*$/);
  const cleanName = parenMatch ? parenMatch[1].trim() : raw;
  const hint = parenMatch ? parenMatch[2].trim() : '';

  const findByDeptKeywords = (keywords: string[]) => {
    for (const emp of employees) {
      const dn = String(emp.departmentName || '').toLowerCase();
      if (keywords.some((kw) => dn.includes(kw))) {
        return { name: emp.fullName, department: emp.departmentName };
      }
    }
    return null;
  };

  if (cleanName) {
    const exact = employees.find((e) => e.fullName.toLowerCase() === cleanName.toLowerCase());
    if (exact) return { name: exact.fullName, department: exact.departmentName };
  }

  if (cleanName && !isGenericRoleLabel(cleanName)) {
    return {
      name: cleanName,
      department: (rawDepartment && rawDepartment.trim()) || 'Tài chính – Kế toán',
    };
  }

  const combined = `${raw} ${hint} ${rawDepartment || ''} ${sourceModule || ''}`.toLowerCase();
  if (combined.includes('kinh doanh') || combined.includes('sales')) {
    return findByDeptKeywords(['kinh doanh']) || { name: cleanName || 'Nguyên Văn Thành', department: 'Kinh doanh' };
  }
  if (combined.includes('kho') || combined.includes('vật tư') || combined.includes('logistics')) {
    return findByDeptKeywords(['kho']) || { name: cleanName || 'Đặng Văn Kháng', department: 'Kho vận' };
  }
  if (combined.includes('sản xuất') || combined.includes('xưởng') || combined.includes('production')) {
    return findByDeptKeywords(['sản xuất']) || { name: cleanName || 'Nguyễn Văn Hoạ', department: 'Sản xuất' };
  }
  if (combined.includes('giám đốc')) {
    return findByDeptKeywords(['giám đốc']) || { name: cleanName || 'Lê Công Vụ', department: 'Ban Giám đốc' };
  }
  if (combined.includes('marketing')) {
    return findByDeptKeywords(['marketing']) || { name: cleanName || 'Vũ Hoàng Long', department: 'Marketing' };
  }

  return (
    findByDeptKeywords(['kế toán', 'tài chính']) || {
      name: cleanName || 'Hà Thị Nhung',
      department: (rawDepartment && rawDepartment.trim()) || 'Tài chính – Kế toán',
    }
  );
};

/**
 * Fallback dựng sao kê từ /api/finance/journal-entries nếu backend chưa khởi động lại endpoint /statement
 */
async function buildFallbackStatementFromJournal(
  asset: CashAssetStatementAsset,
  employees: SimpleEmployee[] = []
): Promise<StatementResponse> {
  const [journalRes, assetsRes] = await Promise.all([
    fetch('/api/finance/journal-entries'),
    fetch('/api/finance/cash-assets'),
  ]);
  const journalPayload = journalRes.ok ? await journalRes.json() : [];
  const journalList: any[] = Array.isArray(journalPayload)
    ? journalPayload
    : Array.isArray(journalPayload?.entries)
      ? journalPayload.entries
      : [];
  const allAssets: CashAssetStatementAsset[] = assetsRes.ok ? await assetsRes.json() : [asset];

  const isCashAsset = asset.type === 'cash';
  const sameTypeAssets = allAssets.filter((a) => (isCashAsset ? a.type === 'cash' : a.type !== 'cash'));
  const primaryDefault =
    sameTypeAssets.find((a) => a.id === (isCashAsset ? 'cba-1111' : 'cba-1121')) ||
    [...sameTypeAssets].sort((a, b) => (Number(b.balance) || 0) - (Number(a.balance) || 0))[0];
  const isPrimaryDefault = primaryDefault && String(primaryDefault.id) === String(asset.id);

  const accPrefix = isCashAsset ? '111' : '112';
  const accNumNorm = String(asset.accountNumber || '').trim().toLowerCase();
  const bankNameNorm = String(asset.bankName || '').trim().toLowerCase();

  const matched: Omit<StatementTransaction, 'runningBalance'>[] = [];
  for (const e of journalList) {
    const lines: any[] = Array.isArray(e.lines) ? e.lines : [];
    const targetLines = lines.filter((l) =>
      String(l.accountCode || l.account_code || '').trim().startsWith(accPrefix)
    );
    if (targetLines.length === 0) continue;

    const otherLine = lines.find(
      (l) => !String(l.accountCode || l.account_code || '').trim().startsWith(accPrefix)
    );
    const partnerFromLines =
      targetLines.find((l) => l.partner)?.partner || otherLine?.partner || e.partnerName || '';

    const textBag = [
      e.description,
      e.notes,
      e.referenceCode,
      e.entryNumber,
      partnerFromLines,
      ...lines.map((l) => `${l.description || ''} ${l.partner || ''}`),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    const matchedOther = sameTypeAssets.find((other) => {
      if (String(other.id) === String(asset.id)) return false;
      const oAcc = String(other.accountNumber || '').trim().toLowerCase();
      const oBank = String(other.bankName || '').trim().toLowerCase();
      if (oAcc && oAcc.length >= 4 && !oAcc.startsWith('tk-') && textBag.includes(oAcc)) return true;
      if (oBank && oBank.length >= 3 && oBank !== 'nội bộ công ty' && textBag.includes(oBank)) return true;
      return false;
    });

    const matchesSelf =
      (accNumNorm && accNumNorm.length >= 4 && !accNumNorm.startsWith('tk-') && textBag.includes(accNumNorm)) ||
      (bankNameNorm && bankNameNorm.length >= 3 && bankNameNorm !== 'nội bộ công ty' && textBag.includes(bankNameNorm));

    if (!matchesSelf && (matchedOther || !isPrimaryDefault)) continue;

    for (const tl of targetLines) {
      const lineType = String(tl.type || '').toUpperCase();
      const lineAmt = Math.abs(Number(tl.amount || 0));
      const debitAmt = lineType === 'DEBIT' ? lineAmt : Math.abs(Number(tl.debit || 0));
      const creditAmt = lineType === 'CREDIT' ? lineAmt : Math.abs(Number(tl.credit || 0));
      if (debitAmt <= 0 && creditAmt <= 0) continue;

      const tlAcc = String(tl.accountCode || tl.account_code || '').trim();
      const counterAcc = String(otherLine?.accountCode || otherLine?.account_code || '').trim();
      const rawDate = String(e.entryDate || e.date || e.postingDate || '').trim();
      const ymdMatch = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
      const displayDate = ymdMatch ? `${ymdMatch[3]}/${ymdMatch[2]}/${ymdMatch[1]}` : rawDate;

      const execDisplay = resolveExecutorDisplay(
        e.createdBy || e.created_by || '',
        '',
        e.sourceModule || e.sourceLabel,
        employees
      );

      matched.push({
        id: String(tl.id || `${e.id}-${tlAcc}`),
        date: displayDate,
        time: extractTimeHms(e.entryTime, rawDate, e.createdAt),
        sortTs: parseDateMs(rawDate, e.createdAt),
        createdAt: e.createdAt || '',
        voucherCode: e.entryNumber || e.voucherCode || e.code || '',
        voucherType: debitAmt > 0 ? 'receipt' : 'PC',
        referenceCode: e.referenceCode || '',
        partnerName: tl.partner || partnerFromLines || '',
        executor: execDisplay.name,
        executorDepartment: execDisplay.department,
        description: tl.description || e.description || (debitAmt > 0 ? 'Thu tiền vào tài khoản' : 'Chi tiền từ tài khoản'),
        paymentMethod: isCashAsset ? 'Tiền mặt' : 'Chuyển khoản',
        debitAccount: debitAmt > 0 ? tlAcc : counterAcc,
        creditAccount: creditAmt > 0 ? tlAcc : counterAcc,
        counterAccount: counterAcc,
        cashIn: debitAmt,
        cashOut: creditAmt,
        notes: e.notes || '',
      });
    }
  }

  matched.sort((a, b) => (a.sortTs !== b.sortTs ? a.sortTs - b.sortTs : a.createdAt.localeCompare(b.createdAt)));
  const currentBalance = Number(asset.balance) || 0;
  const totalIn = matched.reduce((s, t) => s + t.cashIn, 0);
  const totalOut = matched.reduce((s, t) => s + t.cashOut, 0);
  const openingBalance = currentBalance - (totalIn - totalOut);
  let running = openingBalance;
  const transactions: StatementTransaction[] = matched.map((t) => {
    running = running + t.cashIn - t.cashOut;
    return { ...t, runningBalance: running };
  });

  return {
    asset,
    summary: {
      openingBalance,
      totalIn,
      totalOut,
      closingBalance: currentBalance,
      transactionCount: transactions.length,
    },
    transactions,
  };
}

export const CashAssetStatementModal: React.FC<CashAssetStatementModalProps> = ({
  isOpen,
  onClose,
  asset,
}) => {
  const companyInfo = useCompanyInfo();
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statement, setStatement] = useState<StatementResponse | null>(null);
  const [employees, setEmployees] = useState<SimpleEmployee[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [directionFilter, setDirectionFilter] = useState<'all' | 'in' | 'out'>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(() => getStoredPageSize(20));

  const loadStatement = useCallback(async () => {
    if (!asset?.id) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      let empList: SimpleEmployee[] = employees;
      if (empList.length === 0) {
        try {
          const empRes = await fetch('/api/hr/employees');
          if (empRes.ok) {
            const empData = await empRes.json();
            const rawArr: any[] = Array.isArray(empData)
              ? empData
              : Array.isArray(empData?.employees)
                ? empData.employees
                : Array.isArray(empData?.data)
                  ? empData.data
                  : [];
            empList = rawArr
              .map((e) => ({
                fullName: String(e.fullName || e.name || '').trim(),
                departmentName: String(e.departmentName || e.department || '').trim(),
              }))
              .filter((e) => Boolean(e.fullName));
            setEmployees(empList);
          }
        } catch {}
      }

      const res = await fetch(`/api/finance/cash-assets/${encodeURIComponent(asset.id)}/statement`);
      if (res.ok) {
        const data: StatementResponse = await res.json();
        setStatement(data);
        return;
      }
      if (res.status === 404) {
        const fallbackData = await buildFallbackStatementFromJournal(asset, empList);
        setStatement(fallbackData);
        return;
      }
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error || `Không thể tải sao kê (HTTP ${res.status})`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi tải dữ liệu sao kê');
    } finally {
      setLoading(false);
    }
  }, [asset, employees]);

  useEffect(() => {
    if (!isOpen || !asset?.id) return;
    loadStatement();
    window.addEventListener('seajong_finance_updated', loadStatement);
    return () => {
      window.removeEventListener('seajong_finance_updated', loadStatement);
    };
  }, [isOpen, asset?.id, loadStatement]);

  useEffect(() => {
    if (isOpen) {
      setSearchQuery('');
      setDirectionFilter('all');
      setFromDate('');
      setToDate('');
      setCurrentPage(1);
    }
  }, [isOpen, asset?.id]);

  const activeAsset = statement?.asset || asset;
  const isCash = activeAsset?.type === 'cash';

  const { filteredTransactions, periodOpeningBalance, periodTotalIn, periodTotalOut, periodClosingBalance } =
    useMemo(() => {
      const allTx = statement?.transactions || [];
      const baseOpening = statement?.summary?.openingBalance ?? (activeAsset?.balance || 0);
      const fromMs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : null;
      const toMs = toDate ? new Date(`${toDate}T23:59:59`).getTime() : null;
      const q = searchQuery.trim().toLowerCase();

      let openBal = baseOpening;
      if (fromMs !== null) {
        for (const tx of allTx) {
          if (tx.sortTs < fromMs) {
            openBal = openBal + tx.cashIn - tx.cashOut;
          }
        }
      }

      const filtered = allTx.filter((tx) => {
        if (fromMs !== null && tx.sortTs < fromMs) return false;
        if (toMs !== null && tx.sortTs > toMs) return false;
        if (directionFilter === 'in' && tx.cashIn <= 0) return false;
        if (directionFilter === 'out' && tx.cashOut <= 0) return false;
        if (q) {
          const hay = [
            tx.voucherCode,
            tx.referenceCode,
            tx.partnerName,
            tx.executor,
            tx.executorDepartment,
            tx.description,
            tx.counterAccount,
            tx.notes,
            tx.date,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const totIn = filtered.reduce((s, t) => s + t.cashIn, 0);
      const totOut = filtered.reduce((s, t) => s + t.cashOut, 0);
      const closeBal =
        filtered.length > 0 && !q && directionFilter === 'all'
          ? filtered[filtered.length - 1].runningBalance
          : openBal + totIn - totOut;

      return {
        filteredTransactions: filtered,
        periodOpeningBalance: openBal,
        periodTotalIn: totIn,
        periodTotalOut: totOut,
        periodClosingBalance: closeBal,
      };
    }, [statement, activeAsset, fromDate, toDate, directionFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredTransactions.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedTransactions = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredTransactions.slice(start, start + pageSize);
  }, [filteredTransactions, safePage, pageSize]);

  const handleExportCSV = () => {
    if (!activeAsset) return;
    const headers = [
      'STT',
      'Ngày giao dịch',
      'Giờ giao dịch',
      'Số chứng từ',
      'Mã tham chiếu',
      'Đối tác & Nội dung giao dịch',
      'Người thực hiện',
      'Phòng ban',
      'TK đối ứng',
      'Ghi Nợ / Tiền ra (VND)',
      'Ghi Có / Tiền vào (VND)',
      'Số dư sau GD (VND)',
    ];
    const rows = filteredTransactions.map((tx, idx) => {
      const mergedDesc = [tx.partnerName, tx.description].filter(Boolean).join(' - ');
      const execDisp = resolveExecutorDisplay(tx.executor, tx.executorDepartment, undefined, employees);
      return [
        idx + 1,
        tx.date,
        extractTimeHms(tx.time, tx.date, tx.createdAt),
        tx.voucherCode,
        tx.referenceCode,
        `"${mergedDesc.replace(/"/g, '""')}"`,
        `"${execDisp.name.replace(/"/g, '""')}"`,
        `"${execDisp.department.replace(/"/g, '""')}"`,
        tx.counterAccount,
        tx.cashOut || 0,
        tx.cashIn || 0,
        tx.runningBalance || 0,
      ];
    });
    const csvContent =
      '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Sao_ke_${activeAsset.code}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintStatement = () => {
    if (!activeAsset) return;
    const win = window.open('', '_blank', 'width=1100,height=800');
    if (!win) return;
    const periodText =
      fromDate || toDate
        ? `Từ ngày ${fromDate ? fromDate.split('-').reverse().join('/') : '...'} đến ngày ${toDate ? toDate.split('-').reverse().join('/') : '...'}`
        : `Tính đến ngày ${new Date().toLocaleDateString('vi-VN')}`;
    const rowsHtml = filteredTransactions
      .map(
        (tx, idx) => `
      <tr>
        <td style="text-align:center">${idx + 1}</td>
        <td style="text-align:center;white-space:nowrap">
          <div>${tx.date || '—'}</div>
          <div style="font-size:10px;color:#64748b">${extractTimeHms(tx.time, tx.date, tx.createdAt)}</div>
        </td>
        <td style="font-weight:600;white-space:nowrap">${tx.voucherCode || '—'}</td>
        <td>
          ${tx.partnerName ? `<div style="font-weight:700">${tx.partnerName}</div>` : ''}
          <div>${tx.description || '—'}</div>
        </td>
        <td>
          ${(() => {
            const ed = resolveExecutorDisplay(tx.executor, tx.executorDepartment, undefined, employees);
            return `<div style="font-weight:700">${ed.name}</div><div style="font-size:10px;color:#64748b">${ed.department}</div>`;
          })()}
        </td>
        <td style="text-align:center">${tx.counterAccount || '—'}</td>
        <td style="text-align:right;color:#b91c1c">${tx.cashOut > 0 ? formatNumber(tx.cashOut) : ''}</td>
        <td style="text-align:right;color:#047857">${tx.cashIn > 0 ? formatNumber(tx.cashIn) : ''}</td>
        <td style="text-align:right;font-weight:700">${formatNumber(tx.runningBalance)}</td>
      </tr>`
      )
      .join('');

    win.document.write(`
      <!doctype html>
      <html lang="vi">
      <head>
        <meta charset="utf-8" />
        <title>Sao kê ${activeAsset.name}</title>
        <style>
          body { font-family: 'Roboto Condensed', Arial, sans-serif; color: #0f172a; margin: 24px; font-size: 12px; }
          .header { display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 16px; }
          .title { text-align: center; margin: 12px 0 16px; }
          .title h1 { font-size: 18px; margin: 0 0 4px; text-transform: uppercase; letter-spacing: 0.5px; }
          .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; background: #f8fafc; border: 1px solid #cbd5e1; padding: 12px; border-radius: 6px; margin-bottom: 16px; }
          .meta-row { display: flex; justify-content: space-between; margin-bottom: 4px; }
          table { width: 100%; border-collapse: collapse; margin-top: 8px; }
          th, td { border: 1px solid #cbd5e1; padding: 6px 8px; vertical-align: top; }
          th { background: #f1f5f9; font-weight: 700; text-transform: uppercase; font-size: 11px; }
          .summary-row td { background: #f8fafc; font-weight: 700; }
          .sign-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 24px; margin-top: 32px; text-align: center; }
          @media print { body { margin: 10mm; } }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <strong>${companyInfo?.company_name || 'CÔNG TY CỔ PHẦN SEAJONG VIỆT NAM'}</strong><br/>
            <span>${companyInfo?.address || ''}</span>
          </div>
          <div style="text-align:right">
            <strong>Mã tài khoản: ${activeAsset.code}</strong><br/>
            <span>Ngày in: ${new Date().toLocaleString('vi-VN')}</span>
          </div>
        </div>
        <div class="title">
          <h1>${isCash ? 'SỔ CHI TIẾT QUỸ TIỀN MẶT' : 'SAO KÊ TÀI KHOẢN NGÂN HÀNG'}</h1>
          <div>${periodText}</div>
        </div>
        <div class="meta-grid">
          <div>
            <div class="meta-row"><span>Tên tài khoản / quỹ:</span><strong>${activeAsset.name}</strong></div>
            ${!isCash ? `<div class="meta-row"><span>Ngân hàng:</span><strong>${activeAsset.bankName || '—'}${activeAsset.branch ? ` - ${activeAsset.branch}` : ''}</strong></div>` : ''}
            <div class="meta-row"><span>Số tài khoản:</span><strong>${activeAsset.accountNumber || '—'}</strong></div>
            <div class="meta-row"><span>Loại tiền:</span><strong>${activeAsset.currency || 'VND'}</strong></div>
          </div>
          <div>
            <div class="meta-row"><span>Số dư đầu kỳ:</span><strong>${formatVND(periodOpeningBalance)}</strong></div>
            <div class="meta-row"><span>Tổng ghi Có (Tiền vào):</span><strong style="color:#047857">+${formatVND(periodTotalIn)}</strong></div>
            <div class="meta-row"><span>Tổng ghi Nợ (Tiền ra):</span><strong style="color:#b91c1c">-${formatVND(periodTotalOut)}</strong></div>
            <div class="meta-row"><span>Số dư cuối kỳ:</span><strong>${formatVND(periodClosingBalance)}</strong></div>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th style="width:36px">STT</th>
              <th style="width:92px">Ngày GD</th>
              <th style="width:155px">Số chứng từ</th>
              <th>Đối tác & Nội dung giao dịch</th>
              <th style="width:130px">Người thực hiện</th>
              <th style="width:66px">TK ĐƯ</th>
              <th style="width:110px">Ghi Nợ / Tiền ra</th>
              <th style="width:110px">Ghi Có / Tiền vào</th>
              <th style="width:120px">Số dư sau GD</th>
            </tr>
          </thead>
          <tbody>
            <tr class="summary-row">
              <td colspan="8" style="font-style:italic">Số dư đầu kỳ</td>
              <td style="text-align:right">${formatNumber(periodOpeningBalance)}</td>
            </tr>
            ${rowsHtml || '<tr><td colspan="9" style="text-align:center;padding:18px;color:#64748b">Không có giao dịch phát sinh trong kỳ</td></tr>'}
            <tr class="summary-row">
              <td colspan="6" style="text-align:right">Cộng phát sinh trong kỳ (${filteredTransactions.length} giao dịch)</td>
              <td style="text-align:right;color:#b91c1c">${formatNumber(periodTotalOut)}</td>
              <td style="text-align:right;color:#047857">${formatNumber(periodTotalIn)}</td>
              <td style="text-align:right">${formatNumber(periodClosingBalance)}</td>
            </tr>
          </tbody>
        </table>
        <div class="sign-grid">
          <div><strong>Người lập biểu</strong><br/><span style="color:#64748b">(Ký, họ tên)</span></div>
          <div><strong>Kế toán trưởng</strong><br/><span style="color:#64748b">(Ký, họ tên)</span></div>
          <div><strong>Giám đốc</strong><br/><span style="color:#64748b">(Ký, họ tên, đóng dấu)</span></div>
        </div>
        <script>window.onload = function() { window.print(); };</script>
      </body>
      </html>
    `);
    win.document.close();
  };

  const toolbarFilters: TableToolbarFilter[] = useMemo(
    () => [
      {
        id: 'direction',
        value: directionFilter,
        onChange: (val) => {
          setDirectionFilter(val as 'all' | 'in' | 'out');
          setCurrentPage(1);
        },
        leftIcon: <Funnel size={13} />,
        minWidth: '185px',
        options: [
          { value: 'all', label: 'Tất cả giao dịch' },
          { value: 'in', label: 'Ghi Có / Tiền vào (+)' },
          { value: 'out', label: 'Ghi Nợ / Tiền ra (-)' },
        ],
      },
    ],
    [directionFilter]
  );

  const hasActiveFilter = Boolean(fromDate || toDate || directionFilter !== 'all' || searchQuery);

  if (!isOpen || !activeAsset) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      isFullscreen={true}
      padding="12px 16px"
      zIndex={1250}
      headerIcon={
        isCash ? (
          <CashStack size={20} style={{ color: '#059669' }} />
        ) : (
          <Bank size={20} style={{ color: 'var(--color-primary)' }} />
        )
      }
      title={isCash ? 'SỔ CHI TIẾT QUỸ TIỀN MẶT' : 'SAO KÊ TÀI KHOẢN NGÂN HÀNG'}
      description={`${activeAsset.name} • Mã: ${activeAsset.code}${activeAsset.accountNumber ? ` • STK: ${activeAsset.accountNumber}` : ''}`}
      headerActions={
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Download size={13} />}
            onClick={handleExportCSV}
            disabled={loading}
          >
            Xuất CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Printer size={13} />}
            onClick={handlePrintStatement}
            disabled={loading}
          >
            In sao kê
          </Button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', flex: '1 1 0%', minHeight: 0, width: '100%', fontFamily: FONT_CONDENSED }}>
        {/* 1. PHẦN THÔNG TIN SAO KÊ NGÂN HÀNG & 4 CHỈ SỐ TỔNG HỢP */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(280px, 1.15fr) repeat(4, minmax(150px, 1fr))',
            gap: '10px',
            flexShrink: 0,
          }}
        >
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              backgroundColor: 'var(--bg-surface-2)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <span style={{ fontSize: '0.6875rem', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
                {companyInfo?.company_name || 'CÔNG TY CỔ PHẦN SEAJONG VIỆT NAM'}
              </span>
              <Badge variant={isCash ? 'success' : activeAsset.type === 'term_deposit' ? 'warning' : 'brand'}>
                {isCash ? 'TK 1111' : 'TK 1121'}
              </Badge>
            </div>
            <div style={{ fontSize: '0.9375rem', fontWeight: 800, color: 'var(--text-primary)' }}>
              {activeAsset.name}
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
              {!isCash && activeAsset.bankName && (
                <span>
                  Ngân hàng: <strong style={{ color: 'var(--text-primary)' }}>{activeAsset.bankName}</strong>
                  {activeAsset.branch ? ` (${activeAsset.branch})` : ''}
                </span>
              )}
              {activeAsset.accountNumber && (
                <span>
                  STK: <strong style={{ fontFamily: FONT_CONDENSED, color: 'var(--color-primary)' }}>{activeAsset.accountNumber}</strong>
                </span>
              )}
              <span>
                Tiền tệ: <strong style={{ color: 'var(--text-primary)' }}>{activeAsset.currency || 'VND'}</strong>
              </span>
            </div>
          </div>

          <div
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              backgroundColor: 'var(--bg-surface-1)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
            }}
          >
            <span style={{ fontSize: '0.6875rem', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
              Số dư đầu kỳ
            </span>
            <div style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', fontFamily: FONT_CONDENSED, marginTop: '4px' }}>
              {formatVND(periodOpeningBalance)}
            </div>
            <span style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', marginTop: '2px' }}>
              Opening Balance
            </span>
          </div>

          <div
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              backgroundColor: 'rgba(16, 185, 129, 0.06)',
              border: '1px solid rgba(16, 185, 129, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
            }}
          >
            <span style={{ fontSize: '0.6875rem', fontWeight: 700, color: '#059669', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <ArrowDownLeft size={13} /> Ghi Có / Tiền vào (+)
            </span>
            <div style={{ fontSize: '1.25rem', fontWeight: 700, color: '#059669', fontFamily: FONT_CONDENSED, marginTop: '4px' }}>
              +{formatVND(periodTotalIn)}
            </div>
            <span style={{ fontSize: '0.6875rem', color: '#047857', marginTop: '2px' }}>
              {filteredTransactions.filter((t) => t.cashIn > 0).length} giao dịch thu
            </span>
          </div>

          <div
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              backgroundColor: 'rgba(244, 63, 94, 0.06)',
              border: '1px solid rgba(244, 63, 94, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
            }}
          >
            <span style={{ fontSize: '0.6875rem', fontWeight: 700, color: '#e11d48', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <ArrowUpRight size={13} /> Ghi Nợ / Tiền ra (-)
            </span>
            <div style={{ fontSize: '1.25rem', fontWeight: 700, color: '#e11d48', fontFamily: FONT_CONDENSED, marginTop: '4px' }}>
              -{formatVND(periodTotalOut)}
            </div>
            <span style={{ fontSize: '0.6875rem', color: '#be123c', marginTop: '2px' }}>
              {filteredTransactions.filter((t) => t.cashOut > 0).length} giao dịch chi
            </span>
          </div>

          <div
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              backgroundColor: 'rgba(14, 165, 233, 0.08)',
              border: '1px solid rgba(14, 165, 233, 0.3)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
            }}
          >
            <span style={{ fontSize: '0.6875rem', fontWeight: 700, color: 'var(--color-primary)', textTransform: 'uppercase' }}>
              Số dư cuối kỳ
            </span>
            <div style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--color-primary)', fontFamily: FONT_CONDENSED, marginTop: '4px' }}>
              {formatVND(periodClosingBalance)}
            </div>
            <span style={{ fontSize: '0.6875rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
              Closing Balance ({filteredTransactions.length} GD)
            </span>
          </div>
        </div>

        {/* 2. KHỐI BẢNG CHUẨN HỆ THỐNG: TableToolbar + FullWidthTable + Pagination */}
        <div
          className="rounded-xl"
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            border: '1px solid var(--border-subtle)',
            backgroundColor: 'var(--bg-surface-1)',
            overflow: 'hidden',
          }}
        >
          <TableToolbar
            searchValue={searchQuery}
            onSearchChange={(val) => {
              setSearchQuery(val);
              setCurrentPage(1);
            }}
            searchPlaceholder="Tìm số chứng từ, đối tác, nội dung giao dịch..."
            searchMinWidth="240px"
            filters={toolbarFilters}
            customFilters={
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Calendar3 size={13} style={{ color: 'var(--text-secondary)' }} />
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                    Từ ngày:
                  </span>
                  <Input
                    type="date"
                    value={fromDate}
                    onChange={(e) => {
                      setFromDate(e.target.value);
                      setCurrentPage(1);
                    }}
                    style={{ width: '140px' }}
                  />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                    Đến ngày:
                  </span>
                  <Input
                    type="date"
                    value={toDate}
                    onChange={(e) => {
                      setToDate(e.target.value);
                      setCurrentPage(1);
                    }}
                    style={{ width: '140px' }}
                  />
                </div>
                {hasActiveFilter && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setFromDate('');
                      setToDate('');
                      setDirectionFilter('all');
                      setSearchQuery('');
                      setCurrentPage(1);
                    }}
                  >
                    Đặt lại
                  </Button>
                )}
              </div>
            }
            onRefresh={loadStatement}
            onExportExcel={handleExportCSV}
            onPrint={handlePrintStatement}
            printLabel="In sao kê"
            menuHasActiveFilter={hasActiveFilter}
          />

          <FullWidthTable
            loading={loading}
            loadingText="Đang tải dữ liệu sao kê..."
            style={{ flex: '1 1 0%', minHeight: 0 }}
          >
            {errorMsg ? (
              <div style={{ padding: '32px', textAlign: 'center', color: '#e11d48', fontSize: '0.875rem' }}>
                {errorMsg}
              </div>
            ) : (
              <table
                className="data-table"
                style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', fontSize: '0.875rem', fontFamily: FONT_CONDENSED }}
              >
                <colgroup>
                  <col style={{ width: '46px' }} />
                  <col style={{ width: '104px' }} />
                  <col style={{ width: '220px' }} />
                  <col />
                  <col style={{ width: '155px' }} />
                  <col style={{ width: '74px' }} />
                  <col style={{ width: '132px' }} />
                  <col style={{ width: '132px' }} />
                  <col style={{ width: '142px' }} />
                </colgroup>
                <thead>
                  <tr>
                    <th style={{ textAlign: 'center', fontFamily: FONT_CONDENSED }}>STT</th>
                    <th style={{ textAlign: 'center', fontFamily: FONT_CONDENSED }}>Ngày GD</th>
                    <th style={{ textAlign: 'left', fontFamily: FONT_CONDENSED, whiteSpace: 'nowrap' }}>Số chứng từ / Mã GD</th>
                    <th style={{ textAlign: 'left', fontFamily: FONT_CONDENSED }}>Đối tác & Nội dung giao dịch</th>
                    <th style={{ textAlign: 'left', fontFamily: FONT_CONDENSED }}>Người thực hiện</th>
                    <th style={{ textAlign: 'center', fontFamily: FONT_CONDENSED }}>TK ĐƯ</th>
                    <th style={{ textAlign: 'right', color: '#e11d48', fontFamily: FONT_CONDENSED }}>Ghi Nợ / Tiền ra (-)</th>
                    <th style={{ textAlign: 'right', color: '#059669', fontFamily: FONT_CONDENSED }}>Ghi Có / Tiền vào (+)</th>
                    <th style={{ textAlign: 'right', fontFamily: FONT_CONDENSED }}>Số dư sau GD</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    style={{
                      backgroundColor: 'rgba(148, 163, 184, 0.08)',
                      borderBottom: '1px solid var(--border-subtle)',
                    }}
                  >
                    <td colSpan={8} style={{ padding: '8px 12px', fontStyle: 'italic', fontWeight: 600, color: 'var(--text-secondary)', fontFamily: FONT_CONDENSED }}>
                      Số dư đầu kỳ (Opening Balance)
                    </td>
                    <td style={{ padding: '8px 12px', textAlign: 'right', fontFamily: FONT_CONDENSED, fontWeight: 700, color: 'var(--text-primary)' }}>
                      {formatNumber(periodOpeningBalance)}
                    </td>
                  </tr>

                  {paginatedTransactions.length === 0 ? (
                    <tr>
                      <td colSpan={9} style={{ padding: '48px 16px', textAlign: 'center', color: 'var(--text-muted)', fontFamily: FONT_CONDENSED }}>
                        Chưa có giao dịch phát sinh phù hợp cho tài khoản này.
                      </td>
                    </tr>
                  ) : (
                    paginatedTransactions.map((tx, idx) => {
                      const globalIdx = (safePage - 1) * pageSize + idx + 1;
                      const timeHms = extractTimeHms(tx.time, tx.date, tx.createdAt);
                      return (
                        <tr key={`${tx.id}-${idx}`}>
                          <td style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.8125rem', fontFamily: FONT_CONDENSED }}>
                            {globalIdx}
                          </td>
                          <td style={{ textAlign: 'center', fontFamily: FONT_CONDENSED, whiteSpace: 'nowrap' }}>
                            <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{tx.date || '—'}</div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '1px' }}>{timeHms}</div>
                          </td>
                          <td style={{ fontFamily: FONT_CONDENSED, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            <div
                              title={tx.voucherCode || ''}
                              style={{ fontWeight: 700, color: 'var(--color-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                            >
                              {tx.voucherCode || '—'}
                            </div>
                            {tx.referenceCode && tx.referenceCode !== tx.voucherCode && (
                              <div
                                title={`Ref: ${tx.referenceCode}`}
                                style={{ fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                              >
                                Ref: {tx.referenceCode}
                              </div>
                            )}
                          </td>
                          <td style={{ lineHeight: 1.4, fontFamily: FONT_CONDENSED }}>
                            {tx.partnerName && (
                              <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                                {tx.partnerName}
                              </div>
                            )}
                            <div style={{ color: 'var(--text-secondary)', marginTop: tx.partnerName ? '1px' : 0 }}>
                              {tx.description}
                            </div>
                            {tx.notes && (
                              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                                {tx.notes}
                              </div>
                            )}
                          </td>
                          <td style={{ fontFamily: FONT_CONDENSED, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {(() => {
                              const execDisp = resolveExecutorDisplay(tx.executor, tx.executorDepartment, undefined, employees);
                              return (
                                <>
                                  <div style={{ fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={execDisp.name}>
                                    {execDisp.name}
                                  </div>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '1px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={execDisp.department}>
                                    {execDisp.department}
                                  </div>
                                </>
                              );
                            })()}
                          </td>
                          <td style={{ textAlign: 'center', fontFamily: FONT_CONDENSED }}>
                            <Badge variant="neutral">{tx.counterAccount || '—'}</Badge>
                          </td>
                          <td style={{ textAlign: 'right', fontFamily: FONT_CONDENSED, fontWeight: 700, color: '#e11d48', whiteSpace: 'nowrap' }}>
                            {tx.cashOut > 0 ? `-${formatNumber(tx.cashOut)}` : ''}
                          </td>
                          <td style={{ textAlign: 'right', fontFamily: FONT_CONDENSED, fontWeight: 700, color: '#059669', whiteSpace: 'nowrap' }}>
                            {tx.cashIn > 0 ? `+${formatNumber(tx.cashIn)}` : ''}
                          </td>
                          <td style={{ textAlign: 'right', fontFamily: FONT_CONDENSED, fontWeight: 700, whiteSpace: 'nowrap' }}>
                            {formatNumber(tx.runningBalance)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}
          </FullWidthTable>

          {/* Dòng tổng cộng đính chặt vào cuối bảng, căn thẳng cột với bảng dữ liệu */}
          <div
            style={{
              flexShrink: 0,
              backgroundColor: 'var(--bg-surface-2)',
              borderTop: '1px solid var(--border-default)',
              borderBottom: '1px solid var(--border-subtle)',
              fontFamily: FONT_CONDENSED,
            }}
          >
            <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', fontSize: '0.875rem', fontFamily: FONT_CONDENSED }}>
              <colgroup>
                <col style={{ width: '46px' }} />
                <col style={{ width: '104px' }} />
                <col style={{ width: '220px' }} />
                <col />
                <col style={{ width: '155px' }} />
                <col style={{ width: '74px' }} />
                <col style={{ width: '132px' }} />
                <col style={{ width: '132px' }} />
                <col style={{ width: '142px' }} />
              </colgroup>
              <tbody>
                <tr>
                  <td colSpan={6} style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: 'var(--text-primary)' }}>
                    Cộng phát sinh trong kỳ ({filteredTransactions.length} giao dịch) • Số dư cuối kỳ:
                  </td>
                  <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: FONT_CONDENSED, fontWeight: 700, color: '#e11d48', whiteSpace: 'nowrap' }}>
                    {periodTotalOut > 0 ? `-${formatNumber(periodTotalOut)}` : '0'}
                  </td>
                  <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: FONT_CONDENSED, fontWeight: 700, color: '#059669', whiteSpace: 'nowrap' }}>
                    {periodTotalIn > 0 ? `+${formatNumber(periodTotalIn)}` : '0'}
                  </td>
                  <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: FONT_CONDENSED, fontWeight: 700, color: 'var(--color-primary)', whiteSpace: 'nowrap' }}>
                    {formatNumber(periodClosingBalance)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <Pagination
            currentPage={safePage}
            totalItems={filteredTransactions.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setCurrentPage(1);
            }}
          />
        </div>
      </div>
    </Modal>
  );
};
