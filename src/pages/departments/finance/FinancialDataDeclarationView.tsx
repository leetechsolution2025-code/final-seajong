import React, { useState, useEffect, useMemo } from 'react';
import {
  Save,
  CheckCircleFill,
  ExclamationTriangleFill,
  Wallet2,
  CreditCard,
  BoxSeam,
  Building,
  PiggyBank,
  Plus,
  Trash,
  PencilSquare,
  ArrowCounterclockwise,
  LockFill,
  UnlockFill,
  CloudDownload,
  CameraFill,
  Table as TableIcon,
  Calculator,
  Calendar3,
} from 'react-bootstrap-icons';
import { Button } from '../../../components/common/Button';
import { Input } from '../../../components/common/Input';
import { NumberInput } from '../../../components/common/NumberInput';
import { TableToolbar, type TableToolbarMenuItem } from '../../../components/common/TableToolbar';
import { FullWidthTable } from '../../../components/common/FullWidthTable';
import { Pagination } from '../../../components/common/Pagination';
import { Offcanvas } from '../../../components/common/Offcanvas';
import { Badge } from '../../../components/common/Badge';
import { notifyFinanceUpdated, useFinanceRealtimeSync } from '../../../services/financeSyncService';

export interface FinancialDataDeclarationViewProps {
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
}

type DeclarationTab =
  | 'cash-investments'
  | 'debts'
  | 'inventory'
  | 'fixed-assets'
  | 'capital-liabilities'
  | 'account-summary';

type DebtSubTab = 'receivables' | 'payables';

interface BankAccountItem {
  id: string;
  bankName: string;
  accountNumber: string;
  balance: number;
}

interface CustomerDebtItem {
  id: string;
  customerName: string;
  projectName: string;
  contractValue: number;
  paidAmount: number;
  remainingAmount: number;
}

interface SupplierDebtItem {
  id: string;
  supplierName: string;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
}

interface OpeningAccountBalanceRow {
  accountCode: string;
  accountName: string;
  openingDebit: number;
  openingCredit: number;
  period?: string;
}

type EditorKind = null | 'bank' | 'customer' | 'supplier';

const formatVND = (val: number): string => `${Math.round(val || 0).toLocaleString('vi-VN')} đ`;

export const FinancialDataDeclarationView: React.FC<FinancialDataDeclarationViewProps> = ({ onShowToast }) => {
  const [activeTab, setActiveTab] = useState<DeclarationTab>('cash-investments');
  const [debtSubTab, setDebtSubTab] = useState<DebtSubTab>('receivables');
  const [fiscalYear, setFiscalYear] = useState<number>(() => new Date().getFullYear());
  const period = `${fiscalYear}-01`;

  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncingDb, setIsSyncingDb] = useState(false);
  const [isTogglingLock, setIsTogglingLock] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [accountBalances, setAccountBalances] = useState<OpeningAccountBalanceRow[]>([]);
  const [dataSourceTag, setDataSourceTag] = useState<string>('');
  const [lockInfo, setLockInfo] = useState<{ isLocked: boolean; lockedBy: string | null; lockedAt: string | null }>({
    isLocked: false,
    lockedBy: null,
    lockedAt: null,
  });
  const [rolloverInfo, setRolloverInfo] = useState<{ fromYear: number; toYear: number; netProfit: number } | null>(null);

  // Offcanvas editor state (width="400px" chuẩn dự án)
  const [editorKind, setEditorKind] = useState<EditorKind>(null);
  const [editingBank, setEditingBank] = useState<BankAccountItem | null>(null);
  const [editingCustomer, setEditingCustomer] = useState<CustomerDebtItem | null>(null);
  const [editingSupplier, setEditingSupplier] = useState<SupplierDebtItem | null>(null);

  const availableYears = useMemo(() => {
    const cur = new Date().getFullYear();
    return [cur - 1, cur, cur + 1, cur + 2];
  }, []);

  // 1. Tiền và Đầu tư tài chính
  const [cashInHand, setCashInHand] = useState<number>(0);
  const [bankAccounts, setBankAccounts] = useState<BankAccountItem[]>([]);
  const [shortTermInvestments, setShortTermInvestments] = useState<number>(0);

  // 2. Công nợ chi tiết đầu kỳ
  const [customerDebts, setCustomerDebts] = useState<CustomerDebtItem[]>([]);
  const [prepaymentsToSuppliers, setPrepaymentsToSuppliers] = useState<number>(0);
  const [otherShortTermReceivables, setOtherShortTermReceivables] = useState<number>(0);
  const [supplierDebts, setSupplierDebts] = useState<SupplierDebtItem[]>([]);
  const [customerPrepayments, setCustomerPrepayments] = useState<number>(0);

  // 3. Hàng tồn kho đầu kỳ (1521, 154, 155, 156, 2294)
  const [rawMaterials, setRawMaterials] = useState<number>(0);
  const [workInProgress, setWorkInProgress] = useState<number>(0);
  const [manufacturedGoods, setManufacturedGoods] = useState<number>(0);
  const [finishedGoods, setFinishedGoods] = useState<number>(0);
  const [inventoryProvision, setInventoryProvision] = useState<number>(0);

  // 4. Tài sản cố định và Dài hạn
  const [tangibleOriginal, setTangibleOriginal] = useState<number>(0);
  const [tangibleDepreciation, setTangibleDepreciation] = useState<number>(0);
  const [intangibleOriginal, setIntangibleOriginal] = useState<number>(0);
  const [intangibleDepreciation, setIntangibleDepreciation] = useState<number>(0);
  const [constructionInProgress, setConstructionInProgress] = useState<number>(0);
  const [longTermPrepayments, setLongTermPrepayments] = useState<number>(0);
  const [longTermReceivables, setLongTermReceivables] = useState<number>(0);

  // 5. Nguồn vốn và Nợ vay
  const [ownerEquity, setOwnerEquity] = useState<number>(0);
  const [developmentFund, setDevelopmentFund] = useState<number>(0);
  const [retainedEarningsAccumulated, setRetainedEarningsAccumulated] = useState<number>(0);
  const [shortTermLoans, setShortTermLoans] = useState<number>(0);
  const [longTermLoans, setLongTermLoans] = useState<number>(0);
  const [taxPayables, setTaxPayables] = useState<number>(0);
  const [vatDeductible, setVatDeductible] = useState<number>(0);
  const [otherTaxReceivables, setOtherTaxReceivables] = useState<number>(0);
  const [employeePayables, setEmployeePayables] = useState<number>(0);

  // Tính tổng
  const totalBankDeposits = useMemo(
    () => bankAccounts.reduce((sum, item) => sum + (Number(item.balance) || 0), 0),
    [bankAccounts]
  );
  const totalCustomerReceivables = useMemo(
    () => customerDebts.reduce((sum, item) => sum + (Number(item.remainingAmount) || 0), 0),
    [customerDebts]
  );
  const totalSupplierPayables = useMemo(
    () => supplierDebts.reduce((sum, item) => sum + (Number(item.remainingAmount) || 0), 0),
    [supplierDebts]
  );
  const totalInventory = useMemo(
    () =>
      (rawMaterials || 0) +
      (workInProgress || 0) +
      (manufacturedGoods || 0) +
      (finishedGoods || 0) +
      (inventoryProvision || 0),
    [rawMaterials, workInProgress, manufacturedGoods, finishedGoods, inventoryProvision]
  );
  const totalTangibleFixedAssetsNet = useMemo(
    () => (tangibleOriginal || 0) + (tangibleDepreciation || 0),
    [tangibleOriginal, tangibleDepreciation]
  );
  const totalIntangibleFixedAssetsNet = useMemo(
    () => (intangibleOriginal || 0) + (intangibleDepreciation || 0),
    [intangibleOriginal, intangibleDepreciation]
  );

  const totalAssets = useMemo(() => {
    const cashTotal = (cashInHand || 0) + totalBankDeposits + (shortTermInvestments || 0);
    const recTotal = totalCustomerReceivables + (prepaymentsToSuppliers || 0) + (otherShortTermReceivables || 0);
    const taxAssetsTotal = (vatDeductible || 0) + (otherTaxReceivables || 0);
    const longTermTotal =
      (longTermReceivables || 0) +
      totalTangibleFixedAssetsNet +
      totalIntangibleFixedAssetsNet +
      (constructionInProgress || 0) +
      (longTermPrepayments || 0);
    return cashTotal + recTotal + totalInventory + taxAssetsTotal + longTermTotal;
  }, [
    cashInHand,
    totalBankDeposits,
    shortTermInvestments,
    totalCustomerReceivables,
    prepaymentsToSuppliers,
    otherShortTermReceivables,
    vatDeductible,
    otherTaxReceivables,
    totalInventory,
    longTermReceivables,
    totalTangibleFixedAssetsNet,
    totalIntangibleFixedAssetsNet,
    constructionInProgress,
    longTermPrepayments,
  ]);

  const totalResources = useMemo(() => {
    const equityTotal = (ownerEquity || 0) + (developmentFund || 0) + (retainedEarningsAccumulated || 0);
    const debtTotal =
      totalSupplierPayables +
      (customerPrepayments || 0) +
      (taxPayables || 0) +
      (employeePayables || 0) +
      (shortTermLoans || 0) +
      (longTermLoans || 0);
    return equityTotal + debtTotal;
  }, [
    ownerEquity,
    developmentFund,
    retainedEarningsAccumulated,
    totalSupplierPayables,
    customerPrepayments,
    taxPayables,
    employeePayables,
    shortTermLoans,
    longTermLoans,
  ]);

  const signedDiff = totalAssets - totalResources;
  const balanceDiff = Math.abs(signedDiff);
  const isBalanced = balanceDiff < 1000;

  const resetAllFields = () => {
    setCashInHand(0);
    setBankAccounts([]);
    setShortTermInvestments(0);
    setCustomerDebts([]);
    setPrepaymentsToSuppliers(0);
    setOtherShortTermReceivables(0);
    setSupplierDebts([]);
    setCustomerPrepayments(0);
    setRawMaterials(0);
    setWorkInProgress(0);
    setManufacturedGoods(0);
    setFinishedGoods(0);
    setInventoryProvision(0);
    setTangibleOriginal(0);
    setTangibleDepreciation(0);
    setIntangibleOriginal(0);
    setIntangibleDepreciation(0);
    setConstructionInProgress(0);
    setLongTermPrepayments(0);
    setLongTermReceivables(0);
    setOwnerEquity(0);
    setDevelopmentFund(0);
    setRetainedEarningsAccumulated(0);
    setShortTermLoans(0);
    setLongTermLoans(0);
    setTaxPayables(0);
    setVatDeductible(0);
    setOtherTaxReceivables(0);
    setEmployeePayables(0);
  };

  const loadDeclaration = async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/finance/initial-declaration?year=${fiscalYear}`);
      const result = await res.json();
      setAccountBalances(Array.isArray(result.accountBalances) ? result.accountBalances : []);
      setLockInfo(result.lockInfo || { isLocked: false, lockedBy: null, lockedAt: null });
      setRolloverInfo(result.rolloverInfo || null);

      if (result.success && result.data) {
        const d = result.data;
        setDataSourceTag(String(d.source || ''));
        setCashInHand(d.cashAndInvestments?.cashInHand ?? 0);
        setBankAccounts(Array.isArray(d.cashAndInvestments?.bankAccounts) ? d.cashAndInvestments.bankAccounts : []);
        setShortTermInvestments(d.cashAndInvestments?.shortTermInvestments ?? 0);

        setCustomerDebts(Array.isArray(d.debts?.customerDebts) ? d.debts.customerDebts : []);
        setSupplierDebts(Array.isArray(d.debts?.supplierDebts) ? d.debts.supplierDebts : []);
        setPrepaymentsToSuppliers(d.debts?.prepaymentsToSuppliers ?? 0);
        setOtherShortTermReceivables(d.debts?.otherShortTermReceivables ?? 0);
        setCustomerPrepayments(d.debts?.customerPrepayments ?? 0);

        setRawMaterials(d.inventory?.rawMaterials ?? 0);
        setWorkInProgress(d.inventory?.workInProgress ?? 0);
        setManufacturedGoods(d.inventory?.manufacturedGoods ?? 0);
        setFinishedGoods(d.inventory?.finishedGoods ?? 0);
        setInventoryProvision(d.inventory?.inventoryProvision ?? 0);

        setTangibleOriginal(d.fixedAssets?.tangibleOriginal ?? 0);
        setTangibleDepreciation(d.fixedAssets?.tangibleDepreciation ?? 0);
        setIntangibleOriginal(d.fixedAssets?.intangibleOriginal ?? 0);
        setIntangibleDepreciation(d.fixedAssets?.intangibleDepreciation ?? 0);
        setConstructionInProgress(d.fixedAssets?.constructionInProgress ?? 0);
        setLongTermPrepayments(d.fixedAssets?.longTermPrepayments ?? 0);
        setLongTermReceivables(d.fixedAssets?.longTermReceivables ?? 0);

        setOwnerEquity(d.capitalAndLiabilities?.ownerEquity ?? 0);
        setDevelopmentFund(d.capitalAndLiabilities?.developmentFund ?? 0);
        setRetainedEarningsAccumulated(d.capitalAndLiabilities?.retainedEarningsAccumulated ?? 0);
        setShortTermLoans(d.capitalAndLiabilities?.shortTermLoans ?? 0);
        setLongTermLoans(d.capitalAndLiabilities?.longTermLoans ?? 0);
        setTaxPayables(d.capitalAndLiabilities?.taxPayables ?? 0);
        setVatDeductible(d.capitalAndLiabilities?.vatDeductible ?? 0);
        setOtherTaxReceivables(d.capitalAndLiabilities?.otherTaxReceivables ?? 0);
        setEmployeePayables(d.capitalAndLiabilities?.employeePayables ?? 0);
      } else {
        setDataSourceTag('');
        resetAllFields();
      }
    } catch (err: any) {
      console.error('Error loading declaration:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    setPage(1);
    setSearchQuery('');
    loadDeclaration();
  }, [fiscalYear]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, debtSubTab, searchQuery]);

  useFinanceRealtimeSync(() => {
    if (!lockInfo.isLocked && !isSaving && !isSyncingDb) {
      loadDeclaration();
    }
  }, false);

  const handleSave = async (overridePayload?: any) => {
    if (lockInfo.isLocked) {
      onShowToast?.('warning', 'Đã khóa số dư đầu kỳ', `Số dư đầu kỳ năm ${fiscalYear} đã được khóa sổ.`);
      return;
    }
    setIsSaving(true);
    try {
      const payload = overridePayload || {
        year: fiscalYear,
        period,
        data: {
          cashAndInvestments: {
            cashInHand,
            bankDeposits: totalBankDeposits,
            bankAccounts,
            shortTermInvestments,
          },
          debts: {
            customerDebts,
            customerReceivablesTotal: totalCustomerReceivables,
            prepaymentsToSuppliers,
            otherShortTermReceivables,
            supplierDebts,
            supplierPayablesTotal: totalSupplierPayables,
            customerPrepayments,
          },
          inventory: {
            rawMaterials,
            workInProgress,
            manufacturedGoods,
            finishedGoods,
            inventoryProvision,
            totalInventory,
          },
          fixedAssets: {
            tangibleOriginal,
            tangibleDepreciation,
            tangibleNet: totalTangibleFixedAssetsNet,
            intangibleOriginal,
            intangibleDepreciation,
            intangibleNet: totalIntangibleFixedAssetsNet,
            constructionInProgress,
            longTermPrepayments,
            longTermReceivables,
          },
          capitalAndLiabilities: {
            ownerEquity,
            developmentFund,
            retainedEarningsAccumulated,
            shortTermLoans,
            longTermLoans,
            taxPayables,
            vatDeductible,
            otherTaxReceivables,
            employeePayables,
          },
          totalAssets,
          totalResources,
          isBalanced,
        },
      };

      const res = await fetch('/api/finance/initial-declaration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success) {
        notifyFinanceUpdated('initial_declaration', 'update');
        await loadDeclaration();
        onShowToast?.(
          'success',
          'Lưu & đồng bộ thành công',
          data.message || `Đã cập nhật số dư đầu kỳ năm ${fiscalYear} sang Sổ cái & BCTC.`
        );
      } else {
        onShowToast?.('error', 'Lưu thất bại', data.message || 'Có lỗi xảy ra khi lưu dữ liệu.');
      }
    } catch (err: any) {
      onShowToast?.('error', 'Lỗi kết nối', err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleAutoSyncFromDb = async (mode: 'opening_db' | 'current_snapshot') => {
    if (lockInfo.isLocked) {
      onShowToast?.('warning', 'Đã khóa số dư đầu kỳ', `Vui lòng mở khóa số dư đầu kỳ năm ${fiscalYear} trước.`);
      return;
    }
    if (mode === 'current_snapshot') {
      const ok = window.confirm(
        `Khởi tạo số dư đầu kỳ Năm ${fiscalYear} từ TOÀN BỘ SỐ DƯ THỰC TẾ HIỆN TẠI (Quỹ, Ngân hàng, Công nợ còn lại KH/NCC, Tồn kho thực tế, TSCĐ, Tạm ứng, Vay)?\n\nSố liệu hiện có trên biểu mẫu Năm ${fiscalYear} sẽ được thay thế.`
      );
      if (!ok) return;
    }
    setIsSyncingDb(true);
    try {
      const res = await fetch('/api/finance/initial-declaration/auto-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: fiscalYear, mode }),
      });
      const data = await res.json();
      if (data.success) {
        await loadDeclaration();
        notifyFinanceUpdated('initial_declaration', 'update');
        onShowToast?.('success', 'Đồng bộ thành công', data.message || `Đã cập nhật số dư đầu kỳ năm ${fiscalYear}.`);
      } else {
        onShowToast?.('error', 'Đồng bộ thất bại', data.message || 'Không thể đồng bộ dữ liệu.');
      }
    } catch (err: any) {
      onShowToast?.('error', 'Lỗi kết nối', err.message);
    } finally {
      setIsSyncingDb(false);
    }
  };

  const handleToggleOpeningLock = async () => {
    const nextLocked = !lockInfo.isLocked;
    if (nextLocked && !isBalanced) {
      onShowToast?.('warning', 'Chưa cân đối Nợ = Có', 'Vui lòng cân đối Tổng Tài sản = Tổng Nguồn vốn trước khi khóa.');
      return;
    }
    const msg = nextLocked
      ? `Xác nhận KHÓA số dư đầu kỳ năm ${fiscalYear}? Sau khi khóa, dữ liệu mở sổ sẽ được bảo vệ.`
      : `Xác nhận MỞ KHÓA số dư đầu kỳ năm ${fiscalYear} để chỉnh sửa?`;
    if (!window.confirm(msg)) return;

    setIsTogglingLock(true);
    try {
      const res = await fetch('/api/finance/compliance/opening-lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: fiscalYear, isLocked: nextLocked }),
      });
      const data = await res.json();
      if (data.success) {
        await loadDeclaration();
        notifyFinanceUpdated('initial_declaration', 'update');
        onShowToast?.(
          'success',
          nextLocked ? 'Đã khóa số dư đầu kỳ' : 'Đã mở khóa số dư đầu kỳ',
          `Số dư đầu kỳ năm ${fiscalYear} đã được ${nextLocked ? 'khóa sổ an toàn' : 'mở khóa'}.`
        );
      } else {
        onShowToast?.('error', 'Thao tác thất bại', data.message || 'Không thể cập nhật trạng thái khóa.');
      }
    } catch (err: any) {
      onShowToast?.('error', 'Lỗi kết nối', err.message);
    } finally {
      setIsTogglingLock(false);
    }
  };

  const handleClearAll = async () => {
    if (lockInfo.isLocked) return;
    if (!window.confirm(`Xóa sạch toàn bộ số dư đầu kỳ năm ${fiscalYear} về 0?`)) return;
    resetAllFields();
    await handleSave({
      year: fiscalYear,
      period,
      confirmClearAll: true,
      data: {
        cashAndInvestments: { cashInHand: 0, bankDeposits: 0, bankAccounts: [], shortTermInvestments: 0 },
        debts: {
          customerDebts: [],
          customerReceivablesTotal: 0,
          prepaymentsToSuppliers: 0,
          otherShortTermReceivables: 0,
          supplierDebts: [],
          supplierPayablesTotal: 0,
          customerPrepayments: 0,
        },
        inventory: { rawMaterials: 0, workInProgress: 0, manufacturedGoods: 0, finishedGoods: 0, inventoryProvision: 0, totalInventory: 0 },
        fixedAssets: {
          tangibleOriginal: 0,
          tangibleDepreciation: 0,
          tangibleNet: 0,
          intangibleOriginal: 0,
          intangibleDepreciation: 0,
          intangibleNet: 0,
          constructionInProgress: 0,
          longTermPrepayments: 0,
          longTermReceivables: 0,
        },
        capitalAndLiabilities: {
          ownerEquity: 0,
          developmentFund: 0,
          retainedEarningsAccumulated: 0,
          shortTermLoans: 0,
          longTermLoans: 0,
          taxPayables: 0,
          vatDeductible: 0,
          otherTaxReceivables: 0,
          employeePayables: 0,
        },
        totalAssets: 0,
        totalResources: 0,
        isBalanced: true,
      },
    });
  };

  const handleAutoBalanceInto = (target: '411' | '4211') => {
    if (lockInfo.isLocked || isBalanced) return;
    if (target === '411') {
      setOwnerEquity((prev) => Math.max(0, (prev || 0) + signedDiff));
      onShowToast?.('info', 'Đã tự động cân đối', `Đã điều chỉnh Vốn CSH (TK 411) thêm ${formatVND(signedDiff)}. Bấm "Lưu khởi tạo" để áp dụng.`);
    } else {
      setRetainedEarningsAccumulated((prev) => (prev || 0) + signedDiff);
      onShowToast?.('info', 'Đã tự động cân đối', `Đã điều chỉnh LNST lũy kế (TK 4211) thêm ${formatVND(signedDiff)}. Bấm "Lưu khởi tạo" để áp dụng.`);
    }
  };

  // Offcanvas CRUD helpers
  const closeEditor = () => {
    setEditorKind(null);
    setEditingBank(null);
    setEditingCustomer(null);
    setEditingSupplier(null);
  };

  const openAddBank = () => {
    setEditingBank({ id: `bank-${Date.now()}`, bankName: '', accountNumber: '', balance: 0 });
    setEditorKind('bank');
  };
  const openEditBank = (item: BankAccountItem) => {
    setEditingBank({ ...item });
    setEditorKind('bank');
  };
  const saveBankEditor = () => {
    if (!editingBank) return;
    setBankAccounts((prev) => {
      const exists = prev.some((x) => x.id === editingBank.id);
      return exists ? prev.map((x) => (x.id === editingBank.id ? editingBank : x)) : [editingBank, ...prev];
    });
    closeEditor();
  };

  const openAddCustomer = () => {
    setEditingCustomer({
      id: `cust-${Date.now()}`,
      customerName: '',
      projectName: `Số dư công nợ đầu kỳ ${fiscalYear}`,
      contractValue: 0,
      paidAmount: 0,
      remainingAmount: 0,
    });
    setEditorKind('customer');
  };
  const openEditCustomer = (item: CustomerDebtItem) => {
    setEditingCustomer({ ...item });
    setEditorKind('customer');
  };
  const saveCustomerEditor = () => {
    if (!editingCustomer) return;
    const normalized = {
      ...editingCustomer,
      remainingAmount: Math.max(0, (Number(editingCustomer.contractValue) || 0) - (Number(editingCustomer.paidAmount) || 0)),
    };
    setCustomerDebts((prev) => {
      const exists = prev.some((x) => x.id === normalized.id);
      return exists ? prev.map((x) => (x.id === normalized.id ? normalized : x)) : [normalized, ...prev];
    });
    closeEditor();
  };

  const openAddSupplier = () => {
    setEditingSupplier({ id: `supp-${Date.now()}`, supplierName: '', totalAmount: 0, paidAmount: 0, remainingAmount: 0 });
    setEditorKind('supplier');
  };
  const openEditSupplier = (item: SupplierDebtItem) => {
    setEditingSupplier({ ...item });
    setEditorKind('supplier');
  };
  const saveSupplierEditor = () => {
    if (!editingSupplier) return;
    const normalized = {
      ...editingSupplier,
      remainingAmount: Math.max(0, (Number(editingSupplier.totalAmount) || 0) - (Number(editingSupplier.paidAmount) || 0)),
    };
    setSupplierDebts((prev) => {
      const exists = prev.some((x) => x.id === normalized.id);
      return exists ? prev.map((x) => (x.id === normalized.id ? normalized : x)) : [normalized, ...prev];
    });
    closeEditor();
  };

  // Filtered & paginated lists
  const qLower = searchQuery.trim().toLowerCase();

  const filteredBanks = useMemo(
    () =>
      qLower
        ? bankAccounts.filter(
            (b) =>
              b.bankName.toLowerCase().includes(qLower) || b.accountNumber.toLowerCase().includes(qLower)
          )
        : bankAccounts,
    [bankAccounts, qLower]
  );

  const filteredCustomerDebts = useMemo(
    () =>
      qLower
        ? customerDebts.filter(
            (c) =>
              c.customerName.toLowerCase().includes(qLower) || c.projectName.toLowerCase().includes(qLower)
          )
        : customerDebts,
    [customerDebts, qLower]
  );

  const filteredSupplierDebts = useMemo(
    () =>
      qLower
        ? supplierDebts.filter((s) => s.supplierName.toLowerCase().includes(qLower))
        : supplierDebts,
    [supplierDebts, qLower]
  );

  const filteredAccounts = useMemo(
    () =>
      qLower
        ? accountBalances.filter(
            (a) =>
              a.accountCode.toLowerCase().includes(qLower) || a.accountName.toLowerCase().includes(qLower)
          )
        : accountBalances,
    [accountBalances, qLower]
  );

  const pagedCustomerDebts = useMemo(
    () => filteredCustomerDebts.slice((page - 1) * pageSize, page * pageSize),
    [filteredCustomerDebts, page, pageSize]
  );
  const pagedSupplierDebts = useMemo(
    () => filteredSupplierDebts.slice((page - 1) * pageSize, page * pageSize),
    [filteredSupplierDebts, page, pageSize]
  );

  const showSearch =
    activeTab === 'cash-investments' || activeTab === 'debts' || activeTab === 'account-summary';

  const toolbarMenuItems: TableToolbarMenuItem[] = [
    {
      id: 'sync-opening',
      label: `Đồng bộ lại đầu kỳ gốc (${fiscalYear})`,
      icon: <CloudDownload size={14} />,
      onClick: () => handleAutoSyncFromDb('opening_db'),
      disabled: lockInfo.isLocked || isSyncingDb,
    },
    {
      id: 'balance-411',
      label: 'Tự cân đối chênh lệch vào TK 411',
      icon: <Calculator size={14} />,
      onClick: () => handleAutoBalanceInto('411'),
      disabled: lockInfo.isLocked || isBalanced,
    },
    {
      id: 'balance-4211',
      label: 'Tự cân đối chênh lệch vào TK 4211',
      icon: <Calculator size={14} />,
      onClick: () => handleAutoBalanceInto('4211'),
      disabled: lockInfo.isLocked || isBalanced,
    },
    {
      id: 'clear-all',
      label: 'Xóa sạch số dư năm này về 0',
      icon: <ArrowCounterclockwise size={14} />,
      onClick: handleClearAll,
      danger: true,
      divider: true,
      disabled: lockInfo.isLocked || isSaving,
    },
  ];

  const tabs: { id: DeclarationTab; label: string; shortLabel: string; icon: React.ReactNode; count?: number }[] = [
    { id: 'cash-investments', label: '1. Tiền & Ngân hàng', shortLabel: '1. Tiền tệ', icon: <Wallet2 size={14} />, count: bankAccounts.length },
    { id: 'debts', label: '2. Công nợ đầu kỳ', shortLabel: '2. Công nợ', icon: <CreditCard size={14} />, count: customerDebts.length + supplierDebts.length },
    { id: 'inventory', label: '3. Hàng tồn kho', shortLabel: '3. Tồn kho', icon: <BoxSeam size={14} /> },
    { id: 'fixed-assets', label: '4. TSCĐ & Dài hạn', shortLabel: '4. TSCĐ', icon: <Building size={14} /> },
    { id: 'capital-liabilities', label: '5. Nguồn vốn & Vay', shortLabel: '5. Nguồn vốn', icon: <PiggyBank size={14} /> },
    { id: 'account-summary', label: '6. Bảng tổng hợp TK', shortLabel: '6. Tổng hợp TK', icon: <TableIcon size={14} />, count: accountBalances.length },
  ];

  const obSumDr = useMemo(() => accountBalances.reduce((s, r) => s + (r.openingDebit || 0), 0), [accountBalances]);
  const obSumCr = useMemo(() => accountBalances.reduce((s, r) => s + (r.openingCredit || 0), 0), [accountBalances]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, backgroundColor: 'var(--bg-surface-1)' }}>
      {/* 1. Thanh KPI Cân đối gọn */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          padding: '10px 14px',
          borderBottom: '1px solid var(--border-default)',
          backgroundColor: 'var(--bg-surface-2)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: '0.6875rem', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
              Tổng Tài sản (Bên Nợ)
            </div>
            <div style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--color-primary)', fontVariantNumeric: 'tabular-nums' }}>
              {formatVND(totalAssets)}
            </div>
          </div>
          <div style={{ width: '1px', height: '28px', backgroundColor: 'var(--border-default)' }} />
          <div>
            <div style={{ fontSize: '0.6875rem', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
              Tổng Nguồn vốn (Bên Có)
            </div>
            <div style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
              {formatVND(totalResources)}
            </div>
          </div>
          <div style={{ width: '1px', height: '28px', backgroundColor: 'var(--border-default)' }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {isBalanced ? (
              <Badge variant="success">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <CheckCircleFill size={12} /> Cân đối Nợ = Có
                </span>
              </Badge>
            ) : (
              <>
                <Badge variant="danger">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <ExclamationTriangleFill size={12} /> Lệch {formatVND(balanceDiff)}
                  </span>
                </Badge>
                {!lockInfo.isLocked && (
                  <Button variant="secondary" size="sm" onClick={() => handleAutoBalanceInto('4211')}>
                    Cân đối vào TK 4211
                  </Button>
                )}
              </>
            )}
            {lockInfo.isLocked && (
              <Badge variant="warning">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <LockFill size={11} /> Đã khóa đầu kỳ {fiscalYear}
                </span>
              </Badge>
            )}
            {rolloverInfo && (
              <Badge variant="info">Chốt từ năm {rolloverInfo.fromYear}</Badge>
            )}
            {!rolloverInfo && dataSourceTag === 'current_snapshot' && (
              <Badge variant="info">Khởi tạo từ số dư thực tế</Badge>
            )}
          </div>
        </div>
      </div>

      {/* 2. Thanh Navigation Tabs chuẩn */}
      <div
        style={{
          display: 'flex',
          gap: '2px',
          padding: '0 12px',
          borderBottom: '1px solid var(--border-default)',
          backgroundColor: 'var(--bg-surface-1)',
          overflowX: 'auto',
        }}
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              style={{
                padding: '9px 12px',
                border: 'none',
                borderBottom: isActive ? '2px solid var(--color-primary)' : '2px solid transparent',
                backgroundColor: 'transparent',
                color: isActive ? 'var(--color-primary)' : 'var(--text-secondary)',
                fontWeight: isActive ? 600 : 500,
                fontSize: '0.8125rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                whiteSpace: 'nowrap',
              }}
            >
              {tab.icon}
              <span className="hidden sm:inline">{tab.label}</span>
              <span className="sm:hidden">{tab.shortLabel}</span>
              {typeof tab.count === 'number' && (
                <span
                  style={{
                    fontSize: '0.7rem',
                    padding: '1px 6px',
                    borderRadius: '999px',
                    backgroundColor: isActive ? 'rgba(13, 148, 136, 0.12)' : 'var(--bg-surface-2)',
                    color: isActive ? 'var(--color-primary)' : 'var(--text-secondary)',
                    fontWeight: 600,
                  }}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 3. TableToolbar chuẩn dự án */}
      <div style={{ padding: '8px', borderBottom: '1px solid var(--border-default)', backgroundColor: 'var(--bg-surface-1)' }}>
        <TableToolbar
          searchValue={showSearch ? searchQuery : undefined}
          onSearchChange={showSearch ? setSearchQuery : undefined}
          searchPlaceholder={
            activeTab === 'debts'
              ? 'Tìm tên khách hàng, NCC, dự án...'
              : activeTab === 'account-summary'
                ? 'Tìm mã tài khoản, tên TK...'
                : 'Tìm tên ngân hàng, số tài khoản...'
          }
          filters={[
            {
              id: 'fiscal-year',
              value: String(fiscalYear),
              onChange: (val) => setFiscalYear(Number(val)),
              minWidth: '175px',
              leftIcon: <Calendar3 size={13} />,
              options: availableYears.map((yr) => ({
                value: String(yr),
                label: `Năm ${yr} (01/01/${yr})`,
              })),
            },
          ]}
          onRefresh={loadDeclaration}
          menuItems={toolbarMenuItems}
          rightActions={
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => handleAutoSyncFromDb('current_snapshot')}
                disabled={isLoading || isSaving || isSyncingDb || lockInfo.isLocked}
                title={`Lấy toàn bộ số dư thực tế hiện có trong hệ thống làm số dư đầu kỳ Năm ${fiscalYear}`}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <CameraFill size={13} />
                  <span className="hidden lg:inline">{isSyncingDb ? 'Đang lấy...' : `Lấy số dư hiện tại → ${fiscalYear}`}</span>
                  <span className="lg:hidden">Số dư hiện tại</span>
                </span>
              </Button>

              <Button
                variant="secondary"
                size="sm"
                onClick={handleToggleOpeningLock}
                disabled={isLoading || isSaving || isSyncingDb || isTogglingLock}
                style={lockInfo.isLocked ? { color: '#b45309', borderColor: '#f59e0b' } : undefined}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  {lockInfo.isLocked ? <UnlockFill size={13} /> : <LockFill size={13} />}
                  <span className="hidden sm:inline">{lockInfo.isLocked ? 'Mở khóa' : 'Khóa đầu kỳ'}</span>
                </span>
              </Button>

              <Button
                variant="primary"
                size="sm"
                onClick={() => handleSave()}
                disabled={isLoading || isSaving || isSyncingDb || lockInfo.isLocked}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <Save size={13} />
                  <span className="hidden sm:inline">{isSaving ? 'Đang lưu...' : 'Lưu khởi tạo'}</span>
                  <span className="sm:hidden">Lưu</span>
                </span>
              </Button>
            </div>
          }
        />
      </div>

      {/* 4. Nội dung từng Tab */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {/* TAB 1: TIỀN & NGÂN HÀNG */}
        {activeTab === 'cash-investments' && (
          <div style={{ flex: 1, overflowY: 'auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '14px' }}>
              <div style={{ padding: '14px', borderRadius: '8px', border: '1px solid var(--border-default)', backgroundColor: 'var(--bg-surface-1)' }}>
                <NumberInput
                  label="Tiền mặt tại quỹ két (TK 1111)"
                  value={cashInHand}
                  onValueChange={(val) => !lockInfo.isLocked && setCashInHand(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
              </div>
              <div style={{ padding: '14px', borderRadius: '8px', border: '1px solid var(--border-default)', backgroundColor: 'var(--bg-surface-1)' }}>
                <NumberInput
                  label="Đầu tư tài chính ngắn hạn (TK 128)"
                  value={shortTermInvestments}
                  onValueChange={(val) => !lockInfo.isLocked && setShortTermInvestments(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
              </div>
            </div>

            <div style={{ borderRadius: '8px', border: '1px solid var(--border-default)', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
              <div
                style={{
                  padding: '10px 14px',
                  borderBottom: '1px solid var(--border-default)',
                  backgroundColor: 'var(--bg-surface-2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  Tiền gửi ngân hàng (TK 1121) — Tổng: <span style={{ color: 'var(--color-primary)' }}>{formatVND(totalBankDeposits)}</span>
                </div>
                <Button variant="primary" size="sm" onClick={openAddBank} disabled={lockInfo.isLocked}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <Plus size={15} /> Thêm tài khoản
                  </span>
                </Button>
              </div>
              <FullWidthTable loading={isLoading}>
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-[var(--bg-surface-2)] border-b border-[var(--border-default)] text-left text-xs uppercase text-[var(--text-secondary)]">
                      <th className="py-2.5 px-3 w-12 text-center">#</th>
                      <th className="py-2.5 px-3">Ngân hàng / Tên tài khoản</th>
                      <th className="py-2.5 px-3 w-48">Số tài khoản</th>
                      <th className="py-2.5 px-3 w-44 text-right">Số dư đầu kỳ</th>
                      <th className="py-2.5 px-3 w-24 text-center">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredBanks.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-[var(--text-secondary)]">
                          Chưa có tài khoản ngân hàng đầu kỳ.
                        </td>
                      </tr>
                    ) : (
                      filteredBanks.map((b, idx) => (
                        <tr key={b.id} className="border-b border-[var(--border-default)] hover:bg-[var(--bg-surface-2)]">
                          <td className="py-2.5 px-3 text-center text-[var(--text-secondary)]">{idx + 1}</td>
                          <td className="py-2.5 px-3 font-medium text-[var(--text-primary)]">{b.bankName || '—'}</td>
                          <td className="py-2.5 px-3 font-mono text-xs">{b.accountNumber || '—'}</td>
                          <td className="py-2.5 px-3 text-right font-semibold tabular-nums text-[var(--color-primary)]">
                            {formatVND(b.balance)}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <div style={{ display: 'inline-flex', gap: '6px' }}>
                              <button
                                onClick={() => openEditBank(b)}
                                disabled={lockInfo.isLocked}
                                className="p-1 rounded hover:bg-[var(--bg-surface-2)] text-[var(--text-secondary)] disabled:opacity-40"
                                title="Sửa"
                              >
                                <PencilSquare size={14} />
                              </button>
                              <button
                                onClick={() => setBankAccounts((prev) => prev.filter((x) => x.id !== b.id))}
                                disabled={lockInfo.isLocked}
                                className="p-1 rounded hover:bg-red-50 text-red-500 disabled:opacity-40"
                                title="Xóa"
                              >
                                <Trash size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </FullWidthTable>
            </div>
          </div>
        )}

        {/* TAB 2: CÔNG NỢ ĐẦU KỲ (FullWidthTable + Pagination + Offcanvas) */}
        {activeTab === 'debts' && (
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <div
              style={{
                padding: '8px 14px',
                borderBottom: '1px solid var(--border-default)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
                backgroundColor: 'var(--bg-surface-2)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Button
                  variant={debtSubTab === 'receivables' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => setDebtSubTab('receivables')}
                >
                  Phải thu KH — TK 131 ({customerDebts.length} • {formatVND(totalCustomerReceivables)})
                </Button>
                <Button
                  variant={debtSubTab === 'payables' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => setDebtSubTab('payables')}
                >
                  Phải trả NCC — TK 331 ({supplierDebts.length} • {formatVND(totalSupplierPayables)})
                </Button>
              </div>
              <Button
                variant="primary"
                size="sm"
                onClick={debtSubTab === 'receivables' ? openAddCustomer : openAddSupplier}
                disabled={lockInfo.isLocked}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <Plus size={15} /> {debtSubTab === 'receivables' ? 'Thêm KH nợ đầu kỳ' : 'Thêm NCC nợ đầu kỳ'}
                </span>
              </Button>
            </div>

            <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              <FullWidthTable loading={isLoading} style={{ flex: 1 }}>
                {debtSubTab === 'receivables' ? (
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-[var(--bg-surface-2)] border-b border-[var(--border-default)] text-left text-xs uppercase text-[var(--text-secondary)]">
                        <th className="py-2.5 px-3 w-12 text-center">#</th>
                        <th className="py-2.5 px-3">Khách hàng / Đại lý</th>
                        <th className="py-2.5 px-3">Diễn giải / Dự án</th>
                        <th className="py-2.5 px-3 w-40 text-right">Dư nợ đầu kỳ</th>
                        <th className="py-2.5 px-3 w-24 text-center">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedCustomerDebts.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-[var(--text-secondary)]">
                            Không có dữ liệu công nợ phải thu đầu kỳ.
                          </td>
                        </tr>
                      ) : (
                        pagedCustomerDebts.map((c, idx) => (
                          <tr key={c.id} className="border-b border-[var(--border-default)] hover:bg-[var(--bg-surface-2)]">
                            <td className="py-2 px-3 text-center text-[var(--text-secondary)]">
                              {(page - 1) * pageSize + idx + 1}
                            </td>
                            <td className="py-2 px-3 font-medium text-[var(--text-primary)]">{c.customerName}</td>
                            <td className="py-2 px-3 text-[var(--text-secondary)] text-xs">{c.projectName || '—'}</td>
                            <td className="py-2 px-3 text-right font-semibold tabular-nums text-[var(--color-primary)]">
                              {formatVND(c.remainingAmount)}
                            </td>
                            <td className="py-2 px-3 text-center">
                              <div style={{ display: 'inline-flex', gap: '6px' }}>
                                <button
                                  onClick={() => openEditCustomer(c)}
                                  disabled={lockInfo.isLocked}
                                  className="p-1 rounded hover:bg-[var(--bg-surface-2)] text-[var(--text-secondary)] disabled:opacity-40"
                                >
                                  <PencilSquare size={14} />
                                </button>
                                <button
                                  onClick={() => setCustomerDebts((prev) => prev.filter((x) => x.id !== c.id))}
                                  disabled={lockInfo.isLocked}
                                  className="p-1 rounded hover:bg-red-50 text-red-500 disabled:opacity-40"
                                >
                                  <Trash size={14} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-[var(--bg-surface-2)] border-b border-[var(--border-default)] text-left text-xs uppercase text-[var(--text-secondary)]">
                        <th className="py-2.5 px-3 w-12 text-center">#</th>
                        <th className="py-2.5 px-3">Nhà cung cấp / Đối tác</th>
                        <th className="py-2.5 px-3 w-44 text-right">Dư nợ phải trả đầu kỳ</th>
                        <th className="py-2.5 px-3 w-24 text-center">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedSupplierDebts.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-8 text-center text-[var(--text-secondary)]">
                            Không có dữ liệu công nợ phải trả đầu kỳ.
                          </td>
                        </tr>
                      ) : (
                        pagedSupplierDebts.map((s, idx) => (
                          <tr key={s.id} className="border-b border-[var(--border-default)] hover:bg-[var(--bg-surface-2)]">
                            <td className="py-2 px-3 text-center text-[var(--text-secondary)]">
                              {(page - 1) * pageSize + idx + 1}
                            </td>
                            <td className="py-2 px-3 font-medium text-[var(--text-primary)]">{s.supplierName}</td>
                            <td className="py-2 px-3 text-right font-semibold tabular-nums text-rose-600">
                              {formatVND(s.remainingAmount)}
                            </td>
                            <td className="py-2 px-3 text-center">
                              <div style={{ display: 'inline-flex', gap: '6px' }}>
                                <button
                                  onClick={() => openEditSupplier(s)}
                                  disabled={lockInfo.isLocked}
                                  className="p-1 rounded hover:bg-[var(--bg-surface-2)] text-[var(--text-secondary)] disabled:opacity-40"
                                >
                                  <PencilSquare size={14} />
                                </button>
                                <button
                                  onClick={() => setSupplierDebts((prev) => prev.filter((x) => x.id !== s.id))}
                                  disabled={lockInfo.isLocked}
                                  className="p-1 rounded hover:bg-red-50 text-red-500 disabled:opacity-40"
                                >
                                  <Trash size={14} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}
              </FullWidthTable>

              <div style={{ borderTop: '1px solid var(--border-default)', padding: '6px 12px' }}>
                <Pagination
                  currentPage={page}
                  totalItems={debtSubTab === 'receivables' ? filteredCustomerDebts.length : filteredSupplierDebts.length}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={(sz) => {
                    setPageSize(sz);
                    setPage(1);
                  }}
                  itemName={debtSubTab === 'receivables' ? 'khách hàng' : 'nhà cung cấp'}
                />
              </div>
            </div>

            {/* Các khoản công nợ khác */}
            <div
              style={{
                padding: '10px 14px',
                borderTop: '1px solid var(--border-default)',
                backgroundColor: 'var(--bg-surface-2)',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '12px',
              }}
            >
              <NumberInput
                label="Trả trước cho người bán (Dư Nợ TK 331)"
                value={prepaymentsToSuppliers}
                onValueChange={(val) => !lockInfo.isLocked && setPrepaymentsToSuppliers(val)}
                disabled={lockInfo.isLocked}
                suffix="đ"
              />
              <NumberInput
                label="Phải thu khác & Tạm ứng (TK 138, 141)"
                value={otherShortTermReceivables}
                onValueChange={(val) => !lockInfo.isLocked && setOtherShortTermReceivables(val)}
                disabled={lockInfo.isLocked}
                suffix="đ"
              />
              <NumberInput
                label="Người mua trả tiền trước (Dư Có TK 131)"
                value={customerPrepayments}
                onValueChange={(val) => !lockInfo.isLocked && setCustomerPrepayments(val)}
                disabled={lockInfo.isLocked}
                suffix="đ"
              />
            </div>
          </div>
        )}

        {/* TAB 3: HÀNG TỒN KHO ĐẦU KỲ (1521, 154, 155, 156, 2294) */}
        {activeTab === 'inventory' && (
          <div style={{ flex: 1, overflowY: 'auto', padding: '14px' }}>
            <div
              style={{
                padding: '16px',
                borderRadius: '8px',
                border: '1px solid var(--border-default)',
                backgroundColor: 'var(--bg-surface-1)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                <span style={{ fontSize: '0.9375rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  Hàng tồn kho đầu kỳ (Chuẩn TT 99/2025/TT-BTC)
                </span>
                <span style={{ fontSize: '0.9375rem', fontWeight: 700, color: 'var(--color-primary)' }}>
                  Tổng tồn kho: {formatVND(totalInventory)}
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px' }}>
                <NumberInput
                  label="Nguyên liệu, vật liệu chính (TK 1521)"
                  value={rawMaterials}
                  onValueChange={(val) => !lockInfo.isLocked && setRawMaterials(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Chi phí SXKD dở dang (TK 154)"
                  value={workInProgress}
                  onValueChange={(val) => !lockInfo.isLocked && setWorkInProgress(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Thành phẩm sản xuất (TK 155)"
                  value={manufacturedGoods}
                  onValueChange={(val) => !lockInfo.isLocked && setManufacturedGoods(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Hàng hóa thương mại (TK 156)"
                  value={finishedGoods}
                  onValueChange={(val) => !lockInfo.isLocked && setFinishedGoods(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Dự phòng giảm giá HTK (TK 2294 — ghi âm)"
                  value={inventoryProvision}
                  onValueChange={(val) => !lockInfo.isLocked && setInventoryProvision(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: TÀI SẢN CỐ ĐỊNH & DÀI HẠN */}
        {activeTab === 'fixed-assets' && (
          <div style={{ flex: 1, overflowY: 'auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ padding: '16px', borderRadius: '8px', border: '1px solid var(--border-default)', backgroundColor: 'var(--bg-surface-1)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '14px' }}>
                <span style={{ fontSize: '0.9375rem', fontWeight: 700 }}>Tài sản cố định hữu hình & vô hình</span>
                <span style={{ fontSize: '0.875rem', fontWeight: 700, color: 'var(--color-primary)' }}>
                  Giá trị còn lại: {formatVND(totalTangibleFixedAssetsNet + totalIntangibleFixedAssetsNet)}
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px' }}>
                <NumberInput
                  label="Nguyên giá TSCĐ hữu hình (TK 211)"
                  value={tangibleOriginal}
                  onValueChange={(val) => !lockInfo.isLocked && setTangibleOriginal(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Hao mòn lũy kế TSCĐ hữu hình (TK 2141 — ghi âm)"
                  value={tangibleDepreciation}
                  onValueChange={(val) => !lockInfo.isLocked && setTangibleDepreciation(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Nguyên giá TSCĐ vô hình (TK 213)"
                  value={intangibleOriginal}
                  onValueChange={(val) => !lockInfo.isLocked && setIntangibleOriginal(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Hao mòn lũy kế TSCĐ vô hình (TK 2143 — ghi âm)"
                  value={intangibleDepreciation}
                  onValueChange={(val) => !lockInfo.isLocked && setIntangibleDepreciation(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
              </div>
            </div>

            <div style={{ padding: '16px', borderRadius: '8px', border: '1px solid var(--border-default)', backgroundColor: 'var(--bg-surface-1)' }}>
              <div style={{ fontSize: '0.9375rem', fontWeight: 700, marginBottom: '14px' }}>Tài sản dài hạn khác</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px' }}>
                <NumberInput
                  label="Chi phí XDCB dở dang (TK 241)"
                  value={constructionInProgress}
                  onValueChange={(val) => !lockInfo.isLocked && setConstructionInProgress(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Chi phí trả trước dài hạn (TK 242)"
                  value={longTermPrepayments}
                  onValueChange={(val) => !lockInfo.isLocked && setLongTermPrepayments(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Phải thu dài hạn khác (TK 138 / 244)"
                  value={longTermReceivables}
                  onValueChange={(val) => !lockInfo.isLocked && setLongTermReceivables(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: NGUỒN VỐN & VAY */}
        {activeTab === 'capital-liabilities' && (
          <div style={{ flex: 1, overflowY: 'auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ padding: '16px', borderRadius: '8px', border: '1px solid var(--border-default)', backgroundColor: 'var(--bg-surface-1)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
                <span style={{ fontSize: '0.9375rem', fontWeight: 700 }}>Vốn chủ sở hữu & Lợi nhuận chưa phân phối</span>
                {!isBalanced && !lockInfo.isLocked && (
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <Button variant="secondary" size="sm" onClick={() => handleAutoBalanceInto('411')}>
                      Cân đối vào TK 411
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => handleAutoBalanceInto('4211')}>
                      Cân đối vào TK 4211
                    </Button>
                  </div>
                )}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px' }}>
                <NumberInput
                  label="Vốn đầu tư của chủ sở hữu (TK 411)"
                  value={ownerEquity}
                  onValueChange={(val) => !lockInfo.isLocked && setOwnerEquity(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Quỹ đầu tư phát triển (TK 414)"
                  value={developmentFund}
                  onValueChange={(val) => !lockInfo.isLocked && setDevelopmentFund(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="LNST chưa phân phối năm trước (TK 4211)"
                  value={retainedEarningsAccumulated}
                  onValueChange={(val) => !lockInfo.isLocked && setRetainedEarningsAccumulated(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
              </div>
            </div>

            <div style={{ padding: '16px', borderRadius: '8px', border: '1px solid var(--border-default)', backgroundColor: 'var(--bg-surface-1)' }}>
              <div style={{ fontSize: '0.9375rem', fontWeight: 700, marginBottom: '14px' }}>Vay ngân hàng, Thuế & Phải trả người lao động</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px' }}>
                <NumberInput
                  label="Vay ngắn hạn ngân hàng (TK 3411)"
                  value={shortTermLoans}
                  onValueChange={(val) => !lockInfo.isLocked && setShortTermLoans(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Vay trung và dài hạn (TK 3412)"
                  value={longTermLoans}
                  onValueChange={(val) => !lockInfo.isLocked && setLongTermLoans(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Thuế và các khoản phải nộp NN (TK 333)"
                  value={taxPayables}
                  onValueChange={(val) => !lockInfo.isLocked && setTaxPayables(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Thuế GTGT được khấu trừ đầu kỳ (TK 1331)"
                  value={vatDeductible}
                  onValueChange={(val) => !lockInfo.isLocked && setVatDeductible(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
                <NumberInput
                  label="Phải trả người lao động (TK 334)"
                  value={employeePayables}
                  onValueChange={(val) => !lockInfo.isLocked && setEmployeePayables(val)}
                  disabled={lockInfo.isLocked}
                  suffix="đ"
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: BẢNG TỔNG HỢP TK (FullWidthTable) */}
        {activeTab === 'account-summary' && (
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <FullWidthTable loading={isLoading} style={{ flex: 1 }}>
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-[var(--bg-surface-2)] border-b border-[var(--border-default)] text-left text-xs uppercase text-[var(--text-secondary)]">
                    <th className="py-2.5 px-4 w-28">Mã TK</th>
                    <th className="py-2.5 px-4">Tên tài khoản (TT 99/2025/TT-BTC)</th>
                    <th className="py-2.5 px-4 w-48 text-right">Dư Nợ đầu kỳ</th>
                    <th className="py-2.5 px-4 w-48 text-right">Dư Có đầu kỳ</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAccounts.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-[var(--text-secondary)]">
                        Chưa có số dư đầu kỳ cho năm {fiscalYear}. Bấm "Lấy số dư hiện tại → {fiscalYear}" hoặc nhập liệu ở Tab 1–5 rồi bấm "Lưu khởi tạo".
                      </td>
                    </tr>
                  ) : (
                    <>
                      {filteredAccounts.map((row) => (
                        <tr key={row.accountCode} className="border-b border-[var(--border-default)] hover:bg-[var(--bg-surface-2)]">
                          <td className="py-2.5 px-4 font-bold text-[var(--color-primary)]">{row.accountCode}</td>
                          <td className="py-2.5 px-4 text-[var(--text-primary)]">{row.accountName}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums font-medium">
                            {row.openingDebit > 0 ? formatVND(row.openingDebit) : '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums font-medium">
                            {row.openingCredit > 0 ? formatVND(row.openingCredit) : '—'}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-[var(--bg-surface-2)] font-bold">
                        <td colSpan={2} className="py-2.5 px-4">
                          TỔNG CỘNG ({accountBalances.length} tài khoản)
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-[var(--color-primary)]">{formatVND(obSumDr)}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-[var(--color-primary)]">{formatVND(obSumCr)}</td>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
            </FullWidthTable>
          </div>
        )}
      </div>

      {/* OFFCANVAS THÊM / SỬA DÒNG CHI TIẾT (width="400px" chuẩn dự án) */}
      <Offcanvas
        isOpen={editorKind !== null}
        onClose={closeEditor}
        title={
          editorKind === 'bank'
            ? 'Tài khoản ngân hàng đầu kỳ'
            : editorKind === 'customer'
              ? 'Công nợ phải thu đầu kỳ (TK 131)'
              : 'Công nợ phải trả đầu kỳ (TK 331)'
        }
        width="400px"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', width: '100%' }}>
            <Button variant="secondary" size="sm" onClick={closeEditor}>
              Hủy
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={
                editorKind === 'bank'
                  ? saveBankEditor
                  : editorKind === 'customer'
                    ? saveCustomerEditor
                    : saveSupplierEditor
              }
            >
              Xác nhận
            </Button>
          </div>
        }
      >
        {editorKind === 'bank' && editingBank && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <Input
              label="Tên ngân hàng"
              value={editingBank.bankName}
              onChange={(e) => setEditingBank({ ...editingBank, bankName: e.target.value })}
              placeholder="VD: Vietcombank, BIDV, Techcombank..."
            />
            <Input
              label="Số tài khoản"
              value={editingBank.accountNumber}
              onChange={(e) => setEditingBank({ ...editingBank, accountNumber: e.target.value })}
              placeholder="VD: 1029384756"
            />
            <NumberInput
              label="Số dư đầu kỳ (VNĐ)"
              value={editingBank.balance}
              onValueChange={(val) => setEditingBank({ ...editingBank, balance: val })}
              suffix="đ"
            />
          </div>
        )}

        {editorKind === 'customer' && editingCustomer && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <Input
              label="Tên khách hàng / Đại lý"
              value={editingCustomer.customerName}
              onChange={(e) => setEditingCustomer({ ...editingCustomer, customerName: e.target.value })}
              placeholder="Nhập tên khách hàng..."
            />
            <Input
              label="Diễn giải / Dự án"
              value={editingCustomer.projectName}
              onChange={(e) => setEditingCustomer({ ...editingCustomer, projectName: e.target.value })}
              placeholder="Số dư công nợ đầu kỳ..."
            />
            <NumberInput
              label="Dư nợ đầu kỳ (VNĐ)"
              value={editingCustomer.contractValue}
              onValueChange={(val) =>
                setEditingCustomer({
                  ...editingCustomer,
                  contractValue: val,
                  paidAmount: 0,
                  remainingAmount: val,
                })
              }
              suffix="đ"
            />
          </div>
        )}

        {editorKind === 'supplier' && editingSupplier && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <Input
              label="Tên nhà cung cấp"
              value={editingSupplier.supplierName}
              onChange={(e) => setEditingSupplier({ ...editingSupplier, supplierName: e.target.value })}
              placeholder="Nhập tên nhà cung cấp..."
            />
            <NumberInput
              label="Dư nợ phải trả đầu kỳ (VNĐ)"
              value={editingSupplier.totalAmount}
              onValueChange={(val) =>
                setEditingSupplier({
                  ...editingSupplier,
                  totalAmount: val,
                  paidAmount: 0,
                  remainingAmount: val,
                })
              }
              suffix="đ"
            />
          </div>
        )}
      </Offcanvas>
    </div>
  );
};
