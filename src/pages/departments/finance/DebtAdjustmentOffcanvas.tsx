import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle } from 'react-bootstrap-icons';
import { Offcanvas } from '../../../components/common/Offcanvas';
import { Button } from '../../../components/common/Button';
import { Select } from '../../../components/common/Select';
import { NumberInput } from '../../../components/common/NumberInput';
import { Input } from '../../../components/common/Input';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../components/ui/Toast';
import { notifyFinanceUpdated } from '../../../services/financeSyncService';
import { numberToVietnameseWords } from './PaymentOrderOffcanvas';

export type DebtAdjustmentMode = 'receivable' | 'payable';

export type ReceivableAdjustmentType =
  | 'trade_discount'
  | 'price_reduction'
  | 'return_deduction'
  | 'payment_discount'
  | 'sales_bonus';

export type PayableAdjustmentType =
  | 'trade_discount'
  | 'payment_discount'
  | 'supplier_bonus'
  | 'return_deduction';

export type DebtAdjustmentType = ReceivableAdjustmentType | PayableAdjustmentType;

export interface DebtAdjustmentTarget {
  id: string;
  code: string;
  partnerName: string;
  subtitle?: string;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
}

export interface DebtAdjustmentOffcanvasProps {
  isOpen: boolean;
  onClose: () => void;
  mode: DebtAdjustmentMode;
  target: DebtAdjustmentTarget | null;
  initialType?: DebtAdjustmentType;
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
  onSuccess?: () => void;
}

interface AdjustmentPreset {
  value: DebtAdjustmentType;
  label: string;
  defaultAccount: string;
  accountOptions: { value: string; label: string }[];
  supportsVat: boolean;
  reportTarget: string;
  defaultNotePrefix: string;
}

const RECEIVABLE_PRESETS: AdjustmentPreset[] = [
  {
    value: 'trade_discount',
    label: 'Chiết khấu thương mại / Thưởng doanh số',
    defaultAccount: '5211',
    accountOptions: [
      { value: '5211', label: 'TK 5211 - Chiết khấu thương mại' },
      { value: '641', label: 'TK 641 - Chi phí bán hàng' },
    ],
    supportsVat: true,
    reportTarget: 'Giảm trừ doanh thu (Chỉ tiêu 02)',
    defaultNotePrefix: 'Chiết khấu thương mại / Thưởng doanh số',
  },
  {
    value: 'price_reduction',
    label: 'Giảm giá hàng bán',
    defaultAccount: '5212',
    accountOptions: [
      { value: '5212', label: 'TK 5212 - Giảm giá hàng bán' },
    ],
    supportsVat: true,
    reportTarget: 'Giảm trừ doanh thu (Chỉ tiêu 02)',
    defaultNotePrefix: 'Giảm giá hàng bán',
  },
  {
    value: 'return_deduction',
    label: 'Hàng bán bị trả lại / Giảm trừ nợ',
    defaultAccount: '5213',
    accountOptions: [
      { value: '5213', label: 'TK 5213 - Hàng bán bị trả lại' },
      { value: '5212', label: 'TK 5212 - Giảm giá hàng bán' },
    ],
    supportsVat: true,
    reportTarget: 'Giảm trừ doanh thu (Chỉ tiêu 02)',
    defaultNotePrefix: 'Giảm trừ công nợ hàng bán bị trả lại',
  },
  {
    value: 'payment_discount',
    label: 'Chiết khấu thanh toán (trả sớm)',
    defaultAccount: '635',
    accountOptions: [
      { value: '635', label: 'TK 635 - Chi phí tài chính' },
    ],
    supportsVat: false,
    reportTarget: 'Chi phí tài chính (Chỉ tiêu 22)',
    defaultNotePrefix: 'Chiết khấu thanh toán sớm',
  },
  {
    value: 'sales_bonus',
    label: 'Thưởng hỗ trợ bán hàng / Trưng bày',
    defaultAccount: '641',
    accountOptions: [
      { value: '641', label: 'TK 641 - Chi phí bán hàng' },
      { value: '5211', label: 'TK 5211 - Chiết khấu thương mại' },
    ],
    supportsVat: false,
    reportTarget: 'Chi phí bán hàng (Chỉ tiêu 25)',
    defaultNotePrefix: 'Thưởng hỗ trợ bán hàng / trưng bày',
  },
];

const PAYABLE_PRESETS: AdjustmentPreset[] = [
  {
    value: 'trade_discount',
    label: 'Chiết khấu thương mại / Giảm giá hàng mua',
    defaultAccount: '632',
    accountOptions: [
      { value: '632', label: 'TK 632 - Giảm giá vốn hàng bán' },
      { value: '156', label: 'TK 156 - Giảm giá trị hàng hóa' },
      { value: '1521', label: 'TK 1521 - Giảm giá trị nguyên vật liệu' },
    ],
    supportsVat: true,
    reportTarget: 'Giảm Giá vốn / Tồn kho',
    defaultNotePrefix: 'Chiết khấu thương mại được hưởng từ NCC',
  },
  {
    value: 'payment_discount',
    label: 'Chiết khấu thanh toán được hưởng',
    defaultAccount: '515',
    accountOptions: [
      { value: '515', label: 'TK 515 - Doanh thu hoạt động tài chính' },
    ],
    supportsVat: false,
    reportTarget: 'Doanh thu tài chính (Chỉ tiêu 21)',
    defaultNotePrefix: 'Chiết khấu thanh toán sớm được hưởng từ NCC',
  },
  {
    value: 'supplier_bonus',
    label: 'Thưởng doanh số / Hỗ trợ từ NCC',
    defaultAccount: '711',
    accountOptions: [
      { value: '711', label: 'TK 711 - Thu nhập khác' },
      { value: '632', label: 'TK 632 - Giảm giá vốn hàng bán' },
    ],
    supportsVat: false,
    reportTarget: 'Thu nhập khác (Chỉ tiêu 31)',
    defaultNotePrefix: 'Thưởng doanh số / Hỗ trợ từ NCC',
  },
  {
    value: 'return_deduction',
    label: 'Giảm trừ hàng lỗi / Trả lại hàng mua',
    defaultAccount: '156',
    accountOptions: [
      { value: '156', label: 'TK 156 - Hàng hóa' },
      { value: '1521', label: 'TK 1521 - Nguyên liệu, vật liệu' },
      { value: '632', label: 'TK 632 - Giá vốn hàng bán' },
    ],
    supportsVat: true,
    reportTarget: 'Giảm Tồn kho / Giá vốn',
    defaultNotePrefix: 'Giảm trừ công nợ hàng lỗi / trả lại NCC',
  },
];

export const DebtAdjustmentOffcanvas: React.FC<DebtAdjustmentOffcanvasProps> = ({
  isOpen,
  onClose,
  mode,
  target,
  initialType,
  onShowToast,
  onSuccess,
}) => {
  const { user: authUser } = useAuth();
  const toastCtx = useToast();
  const showToast = (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => {
    if (onShowToast) onShowToast(type, title, message);
    else toastCtx[type]?.(title, message);
  };

  const currentUserName =
    String((authUser as any)?.fullName || (authUser as any)?.name || (authUser as any)?.displayName || '').trim() ||
    'Kế toán công nợ';

  const presets = mode === 'receivable' ? RECEIVABLE_PRESETS : PAYABLE_PRESETS;
  const [txType, setTxType] = useState<DebtAdjustmentType>(presets[0].value);
  const [accountCode, setAccountCode] = useState<string>(presets[0].defaultAccount);
  const [netAmount, setNetAmount] = useState<number>(0);
  const [vatRate, setVatRate] = useState<number>(0);
  const [adjustmentInvoiceNo, setAdjustmentInvoiceNo] = useState<string>('');
  const [voucherDate, setVoucherDate] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Gợi ý thưởng doanh số đại lý theo Tháng / Quý / Năm
  const nowDate = new Date();
  const [bonusPeriod, setBonusPeriod] = useState<'month' | 'quarter' | 'year'>('quarter');
  const [bonusPeriodIdx, setBonusPeriodIdx] = useState<number>(Math.floor(nowDate.getMonth() / 3) + 1);
  const [bonusLoading, setBonusLoading] = useState<boolean>(false);
  const [bonusSuggestion, setBonusSuggestion] = useState<{
    periodLabel: string;
    orderCount: number;
    periodRevenue: number;
    periodTarget: number;
    achievementPct: number;
    alreadyAwarded: number;
    suggestedBonus: number;
    policySummary: string;
  } | null>(null);

  const activePreset = useMemo(
    () => presets.find((p) => p.value === txType) || presets[0],
    [presets, txType]
  );

  useEffect(() => {
    if (!isOpen || !target) return;
    const chosen = presets.find((p) => p.value === initialType) || presets[0];
    setTxType(chosen.value);
    setAccountCode(chosen.defaultAccount);
    setNetAmount(0);
    setVatRate(0);
    setAdjustmentInvoiceNo('');

    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    setVoucherDate(`${yyyy}-${mm}-${dd}`);
    setNote(`${chosen.defaultNotePrefix} - ${target.partnerName}`);
    setIsSubmitting(false);
  }, [isOpen, target, mode, initialType]);

  const showBonusHelper =
    mode === 'receivable' && (txType === 'trade_discount' || txType === 'sales_bonus');

  useEffect(() => {
    if (!isOpen || !target?.id || !showBonusHelper) {
      setBonusSuggestion(null);
      return;
    }
    let active = true;
    const loadSuggestion = async () => {
      setBonusLoading(true);
      try {
        const yr = new Date().getFullYear();
        const res = await fetch(
          `/api/debts/receivables/${encodeURIComponent(target.id)}/bonus-suggestion?period=${bonusPeriod}&year=${yr}&periodIndex=${bonusPeriodIdx}`
        );
        if (!res.ok || !active) return;
        const data = await res.json();
        if (active && data?.success) {
          setBonusSuggestion(data);
        }
      } catch {
        if (active) setBonusSuggestion(null);
      } finally {
        if (active) setBonusLoading(false);
      }
    };
    loadSuggestion();
    return () => {
      active = false;
    };
  }, [isOpen, target?.id, showBonusHelper, bonusPeriod, bonusPeriodIdx]);

  const handleChangeTxType = (nextType: DebtAdjustmentType) => {
    const preset = presets.find((p) => p.value === nextType) || presets[0];
    setTxType(preset.value);
    setAccountCode(preset.defaultAccount);
    if (!preset.supportsVat) setVatRate(0);
    if (target) {
      setNote(`${preset.defaultNotePrefix} - ${target.partnerName}`);
    }
  };

  const vatAmount = useMemo(() => {
    if (!activePreset.supportsVat || vatRate <= 0 || netAmount <= 0) return 0;
    return Math.round((netAmount * vatRate) / 100);
  }, [activePreset.supportsVat, vatRate, netAmount]);

  const totalDeduction = netAmount + vatAmount;

  if (!target) return null;

  const isReceivable = mode === 'receivable';
  const accountingSummary = isReceivable
    ? vatAmount > 0
      ? `Nợ ${accountCode}, Nợ 3331 / Có 131`
      : `Nợ ${accountCode} / Có 131`
    : vatAmount > 0
      ? `Nợ 331 / Có ${accountCode}, Có 1331`
      : `Nợ 331 / Có ${accountCode}`;

  const handleSubmit = async () => {
    if (netAmount <= 0) {
      showToast('warning', 'Số tiền không hợp lệ', 'Vui lòng nhập giá trị chiết khấu / thưởng / giảm trừ lớn hơn 0 đ');
      return;
    }

    setIsSubmitting(true);
    const formattedDate = voucherDate
      ? voucherDate.split('-').reverse().join('/')
      : new Date().toLocaleDateString('vi-VN');
    const prefix =
      txType === 'sales_bonus' || txType === 'supplier_bonus'
        ? 'TH'
        : txType.includes('discount')
          ? 'CK'
          : 'GT';
    const voucherCode = `${prefix}-${Date.now().toString().slice(-6)}`;

    try {
      const endpoint = isReceivable
        ? `/api/debts/receivables/${encodeURIComponent(target.id)}/payments`
        : `/api/debts/payables/${encodeURIComponent(target.id)}/adjustments`;

      const payload = isReceivable
        ? {
            amount: totalDeduction,
            netAmount,
            vatRate,
            vatAmount,
            receiptCode: voucherCode,
            paymentDate: formattedDate,
            paymentMethod: 'Bù trừ công nợ',
            paymentNote: note.trim(),
            txType,
            isNonCash: true,
            debitAccount: accountCode,
            creditAccount: '131',
            accountant: currentUserName,
            adjustmentInvoiceNo: adjustmentInvoiceNo.trim(),
          }
        : {
            amount: totalDeduction,
            netAmount,
            vatRate,
            vatAmount,
            voucherCode,
            date: formattedDate,
            note: note.trim(),
            txType,
            debitAccount: '331',
            creditAccount: accountCode,
            accountant: currentUserName,
            adjustmentInvoiceNo: adjustmentInvoiceNo.trim(),
          };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        showToast(
          'success',
          'Ghi nhận nghiệp vụ thành công',
          `Đã ghi nhận ${activePreset.label} ${totalDeduction.toLocaleString('vi-VN')} đ (${voucherCode}), tự động hạch toán ${accountingSummary} vào Sổ cái & Báo cáo.`
        );
        notifyFinanceUpdated(isReceivable ? 'receivable' : 'payable', 'update');
        onSuccess?.();
        onClose();
      } else {
        const err = await res.json().catch(() => ({}));
        showToast('error', 'Không thể lưu nghiệp vụ', err?.error || `Lỗi máy chủ (HTTP ${res.status})`);
      }
    } catch (err: any) {
      showToast('error', 'Lỗi kết nối', err?.message || 'Không thể kết nối đến máy chủ');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Offcanvas
      isOpen={isOpen}
      onClose={onClose}
      title={isReceivable ? `Chiết khấu / Giảm trừ phải thu` : `Chiết khấu / Giảm trừ phải trả`}
      width="400px"
      position="right"
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', width: '100%' }}>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={isSubmitting}>
            Đóng
          </Button>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<CheckCircle size={14} />}
            isLoading={isSubmitting}
            disabled={isSubmitting || totalDeduction <= 0}
            onClick={handleSubmit}
          >
            {isSubmitting ? 'Đang ghi sổ...' : 'Xác nhận ghi sổ'}
          </Button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {/* Thông tin đối tượng công nợ */}
        <div
          style={{
            padding: '10px 12px',
            borderRadius: '8px',
            backgroundColor: 'var(--bg-surface-2)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div style={{ fontSize: '0.6875rem', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
            {isReceivable ? 'Khách hàng / Đại lý' : 'Nhà cung cấp / Đối tác'} • {target.code}
          </div>
          <div style={{ fontSize: '0.9375rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '3px' }}>
            {target.partnerName}
          </div>
          {target.subtitle && (
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
              {target.subtitle}
            </div>
          )}
        </div>

        {/* 3 chỉ số công nợ */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
          <div
            style={{
              padding: '8px',
              borderRadius: '6px',
              backgroundColor: 'var(--bg-surface-1)',
              border: '1px solid var(--border-subtle)',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: '0.6875rem', color: 'var(--text-secondary)' }}>Tổng nợ</div>
            <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '2px' }}>
              {target.totalAmount.toLocaleString('vi-VN')}
            </div>
          </div>
          <div
            style={{
              padding: '8px',
              borderRadius: '6px',
              backgroundColor: 'var(--bg-surface-1)',
              border: '1px solid var(--border-subtle)',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: '0.6875rem', color: 'var(--text-secondary)' }}>Đã TT / Giảm</div>
            <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#059669', marginTop: '2px' }}>
              {target.paidAmount.toLocaleString('vi-VN')}
            </div>
          </div>
          <div
            style={{
              padding: '8px',
              borderRadius: '6px',
              backgroundColor: 'rgba(239, 68, 68, 0.05)',
              border: '1px solid rgba(239, 68, 68, 0.2)',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: '0.6875rem', color: '#dc2626', fontWeight: 600 }}>Còn nợ</div>
            <div style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#dc2626', marginTop: '2px' }}>
              {target.remainingAmount.toLocaleString('vi-VN')}
            </div>
          </div>
        </div>

        {/* Loại nghiệp vụ */}
        <Select
          label="Loại nghiệp vụ bù trừ"
          value={txType}
          onChange={(e) => handleChangeTxType(e.target.value as DebtAdjustmentType)}
          options={presets.map((p) => ({ value: p.value, label: p.label }))}
        />

        {/* Tài khoản kế toán liên thông */}
        <Select
          label={isReceivable ? 'Tài khoản hạch toán Nợ' : 'Tài khoản hạch toán Có'}
          value={accountCode}
          onChange={(e) => setAccountCode(e.target.value)}
          options={activePreset.accountOptions}
        />

        {/* Gợi ý thưởng doanh số tự động theo chính sách đại lý (Tháng / Quý / Năm) */}
        {showBonusHelper && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              backgroundColor: 'rgba(14, 165, 233, 0.06)',
              border: '1px solid rgba(14, 165, 233, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.71875rem', fontWeight: 700, color: 'var(--color-primary)' }}>
                Gợi ý thưởng theo chính sách đại lý
              </span>
              {bonusSuggestion && bonusSuggestion.suggestedBonus > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setNetAmount(bonusSuggestion.suggestedBonus);
                    setNote(
                      `Thưởng doanh số / CK thương mại ${bonusSuggestion.periodLabel} (${bonusSuggestion.policySummary}) - ${target.partnerName}`
                    );
                  }}
                  style={{
                    border: 'none',
                    backgroundColor: 'var(--color-primary)',
                    color: '#ffffff',
                    borderRadius: '5px',
                    padding: '3px 8px',
                    fontSize: '0.6875rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Áp dụng {bonusSuggestion.suggestedBonus.toLocaleString('vi-VN')} đ
                </button>
              )}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: bonusPeriod === 'year' ? '1fr' : '1fr 1fr', gap: '6px' }}>
              <Select
                value={bonusPeriod}
                onChange={(e) => {
                  const p = e.target.value as 'month' | 'quarter' | 'year';
                  setBonusPeriod(p);
                  if (p === 'month') setBonusPeriodIdx(new Date().getMonth() + 1);
                  else if (p === 'quarter') setBonusPeriodIdx(Math.floor(new Date().getMonth() / 3) + 1);
                }}
                options={[
                  { value: 'month', label: 'Theo Tháng' },
                  { value: 'quarter', label: 'Theo Quý' },
                  { value: 'year', label: 'Theo Năm' },
                ]}
              />
              {bonusPeriod === 'month' && (
                <Select
                  value={String(bonusPeriodIdx)}
                  onChange={(e) => setBonusPeriodIdx(Number(e.target.value) || 1)}
                  options={Array.from({ length: 12 }, (_, i) => ({
                    value: String(i + 1),
                    label: `Tháng ${String(i + 1).padStart(2, '0')}/${new Date().getFullYear()}`,
                  }))}
                />
              )}
              {bonusPeriod === 'quarter' && (
                <Select
                  value={String(bonusPeriodIdx)}
                  onChange={(e) => setBonusPeriodIdx(Number(e.target.value) || 1)}
                  options={[1, 2, 3, 4].map((q) => ({
                    value: String(q),
                    label: `Quý ${q}/${new Date().getFullYear()}`,
                  }))}
                />
              )}
            </div>
            <div style={{ fontSize: '0.71875rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '2px' }}>
              {bonusLoading ? (
                <span>Đang tính doanh số kỳ...</span>
              ) : bonusSuggestion ? (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>DS {bonusSuggestion.periodLabel} ({bonusSuggestion.orderCount} đơn):</span>
                    <strong style={{ color: 'var(--text-primary)' }}>
                      {bonusSuggestion.periodRevenue.toLocaleString('vi-VN')} / {bonusSuggestion.periodTarget.toLocaleString('vi-VN')} đ ({bonusSuggestion.achievementPct}%)
                    </strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>{bonusSuggestion.policySummary}</span>
                    <strong style={{ color: '#059669' }}>
                      {bonusSuggestion.suggestedBonus.toLocaleString('vi-VN')} đ
                    </strong>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        )}

        {/* Giá trị trước thuế & Thuế suất GTGT */}
        <div style={{ display: 'grid', gridTemplateColumns: activePreset.supportsVat ? '1.35fr 0.65fr' : '1fr', gap: '8px' }}>
          <NumberInput
            label={activePreset.supportsVat ? 'Giá trị trước thuế (đ)' : 'Số tiền điều chỉnh (đ)'}
            required
            hideZero={false}
            value={netAmount}
            onValueChange={(val) => setNetAmount(Math.max(0, Math.round(Number(val) || 0)))}
            suffix="đ"
          />
          {activePreset.supportsVat && (
            <Select
              label="Thuế GTGT"
              value={String(vatRate)}
              onChange={(e) => setVatRate(Number(e.target.value) || 0)}
              options={[
                { value: '0', label: '0%' },
                { value: '5', label: '5%' },
                { value: '8', label: '8%' },
                { value: '10', label: '10%' },
              ]}
            />
          )}
        </div>

        {/* Tổng giảm trừ công nợ & định khoản */}
        <div
          style={{
            padding: '10px 12px',
            borderRadius: '8px',
            backgroundColor: 'var(--bg-surface-2)',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem' }}>
            <span style={{ color: 'var(--text-secondary)' }}>Tổng giảm trừ công nợ:</span>
            <strong style={{ color: 'var(--color-primary)', fontSize: '0.9375rem' }}>
              {totalDeduction.toLocaleString('vi-VN')} đ
            </strong>
          </div>
          {vatAmount > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.71875rem', color: 'var(--text-secondary)' }}>
              <span>Trong đó thuế GTGT ({vatRate}%):</span>
              <span>{vatAmount.toLocaleString('vi-VN')} đ</span>
            </div>
          )}
          {totalDeduction > 0 && (
            <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
              {numberToVietnameseWords(totalDeduction)}
            </div>
          )}
          <div
            style={{
              marginTop: '4px',
              paddingTop: '6px',
              borderTop: '1px dashed var(--border-subtle)',
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: '0.71875rem',
            }}
          >
            <strong>{accountingSummary}</strong>
            <span style={{ color: '#059669', fontWeight: 600 }}>{activePreset.reportTarget}</span>
          </div>
        </div>

        {/* Ngày chứng từ & Số hóa đơn điều chỉnh (NĐ 70/2025) */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.71875rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>
              Ngày hạch toán
            </label>
            <Input
              type="date"
              value={voucherDate}
              onChange={(e) => setVoucherDate(e.target.value)}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.71875rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>
              Số HĐ điều chỉnh / BB
            </label>
            <Input
              value={adjustmentInvoiceNo}
              onChange={(e) => setAdjustmentInvoiceNo(e.target.value)}
              placeholder="VD: HĐĐC-000123"
            />
          </div>
        </div>

        {/* Nội dung / Diễn giải */}
        <div>
          <label style={{ display: 'block', fontSize: '0.71875rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>
            Nội dung / Diễn giải
          </label>
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Nhập diễn giải nghiệp vụ..."
          />
        </div>
      </div>
    </Offcanvas>
  );
};
