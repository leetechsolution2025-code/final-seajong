import React, { useState, useEffect } from 'react';
import {
  CheckCircle,
} from 'react-bootstrap-icons';
import { Offcanvas } from '../../../components/common/Offcanvas';
import { Button } from '../../../components/common/Button';
import { NumberInput } from '../../../components/common/NumberInput';
import { Input } from '../../../components/common/Input';
import { Select } from '../../../components/common/Select';
import { useToast } from '../../../components/ui/Toast';
import { useAuth } from '../../../context/AuthContext';
import { notifyFinanceUpdated } from '../../../services/financeSyncService';
import { numberToVietnameseWords } from './PaymentOrderOffcanvas';

export interface ReceiptOrderOffcanvasProps {
  isOpen: boolean;
  onClose: () => void;
  data: any;
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
  onSuccess?: () => void;
}

interface CashAssetOption {
  id: string;
  name?: string;
  type?: string;
  bankName?: string;
  accountNumber?: string;
  branch?: string;
  balance?: number;
  currency?: string;
}

const formatCashAssetLabel = (acc: CashAssetOption) =>
  acc.type === 'cash'
    ? acc.name || acc.accountNumber || 'Quỹ tiền mặt'
    : [acc.bankName, acc.accountNumber, acc.branch].filter(Boolean).join(' - ') || acc.name || acc.accountNumber || '';

export const ReceiptOrderOffcanvas: React.FC<ReceiptOrderOffcanvasProps> = ({
  isOpen,
  onClose,
  data,
  onShowToast,
  onSuccess,
}) => {
  const { user: authUser } = useAuth();
  const currentUserName =
    String((authUser as any)?.fullName || (authUser as any)?.name || (authUser as any)?.displayName || '').trim() ||
    '';
  const toastCtx = useToast();
  const showToast = (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => {
    if (onShowToast) onShowToast(type, title, message);
    else toastCtx[type]?.(title, message);
  };

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [payAmount, setPayAmount] = useState<number>(0);
  const [paymentDate, setPaymentDate] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'transfer' | 'cash'>('transfer');
  const [bankAccounts, setBankAccounts] = useState<CashAssetOption[]>([]);
  const [cashFunds, setCashFunds] = useState<CashAssetOption[]>([]);
  const [bankAccountId, setBankAccountId] = useState<string>('');
  const [bankAccount, setBankAccount] = useState<string>('');
  const [cashFundId, setCashFundId] = useState<string>('');
  const [cashFundLabel, setCashFundLabel] = useState<string>('');
  const [bankRef, setBankRef] = useState<string>('');
  const [payerName, setPayerName] = useState<string>('');
  const [payerAddress, setPayerAddress] = useState<string>('');
  const [paymentNote, setPaymentNote] = useState<string>('');

  useEffect(() => {
    let active = true;
    const loadCashAssets = async () => {
      try {
        const res = await fetch('/api/finance/cash-assets');
        if (!res.ok || !active) return;
        const rows = await res.json();
        const list: CashAssetOption[] = Array.isArray(rows) ? rows : [];
        const banks = list.filter((r) => r.type === 'bank' || (r.type !== 'cash' && r.type !== 'term_deposit' && Boolean(r.accountNumber)));
        const cashes = list.filter((r) => r.type === 'cash');
        if (!active) return;
        setBankAccounts(banks);
        setCashFunds(cashes);
        if (banks.length > 0) {
          setBankAccountId((prev) => (prev && banks.some((b) => b.id === prev) ? prev : banks[0].id));
          setBankAccount((prev) => prev || formatCashAssetLabel(banks[0]));
        }
        if (cashes.length > 0) {
          setCashFundId((prev) => (prev && cashes.some((c) => c.id === prev) ? prev : cashes[0].id));
          setCashFundLabel((prev) => prev || formatCashAssetLabel(cashes[0]));
        }
      } catch (err) {
        console.error('Lỗi tải tài khoản ngân hàng/quỹ tiền mặt:', err);
      }
    };
    if (isOpen) loadCashAssets();
    window.addEventListener('seajong_finance_updated', loadCashAssets);
    return () => {
      active = false;
      window.removeEventListener('seajong_finance_updated', loadCashAssets);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !data) return;

    const remaining = Number(data.remainingAmount ?? data.rawAmount ?? 0);
    setPayAmount(remaining > 0 ? remaining : 0);

    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    setPaymentDate(`${yyyy}-${mm}-${dd}`);

    const customer = data.customerName || data.partner?.split('(')[0]?.trim() || 'Khách hàng';
    const code = data.code || `PT-${data.id || '2026'}`;
    setPayerName(customer);
    setPayerAddress(data.customerAddress || '');
    setPaymentNote(`Thu hồi công nợ khách hàng ${customer} - ${code}`);
    setBankRef(`FT${Date.now().toString().slice(-6)}`);
    setPaymentMethod('transfer');
    if (bankAccounts.length > 0) {
      setBankAccountId(bankAccounts[0].id);
      setBankAccount(formatCashAssetLabel(bankAccounts[0]));
    } else {
      setBankAccountId('');
      setBankAccount('');
    }
    if (cashFunds.length > 0) {
      setCashFundId(cashFunds[0].id);
      setCashFundLabel(formatCashAssetLabel(cashFunds[0]));
    } else {
      setCashFundId('');
      setCashFundLabel('');
    }
    setIsSubmitting(false);
  }, [isOpen, data]);

  if (!data) return null;

  const code = data.code || `PT-${data.id || '2026'}`;
  const customerName = data.customerName || data.partner?.split('(')[0]?.trim() || 'Khách hàng';
  const projectName = data.projectName || data.partner?.match(/\((.*?)\)/)?.[1] || 'Dự án / Hợp đồng';
  const totalContract = Number(data.contractValue || (Number(data.paidAmount || 0) + Number(data.rawAmount || 0)) || data.rawAmount || 0);
  const paidTotal = Number(data.paidAmount || 0);
  const remainingTotal = Number(data.remainingAmount ?? data.rawAmount ?? 0);
  const dueDate = data.dueDate || 'Theo hợp đồng';
  const amountInWords = numberToVietnameseWords(payAmount);

  const handleSubmit = async () => {
    if (payAmount <= 0) {
      showToast('warning', 'Số tiền không hợp lệ', 'Vui lòng nhập số tiền thực thu lớn hơn 0 đ');
      return;
    }

    const rawId = data.receivableId ?? data.id;
    const targetId = typeof rawId === 'string' && rawId.startsWith('rec-') ? rawId.replace('rec-', '') : rawId;

    if (!targetId) {
      showToast('error', 'Lỗi dữ liệu', 'Không xác định được mã công nợ cần thu');
      return;
    }

    setIsSubmitting(true);
    const isBank = paymentMethod === 'transfer';
    const selectedAssetId = isBank ? bankAccountId : cashFundId;
    const selectedAssetLabel = isBank ? bankAccount : cashFundLabel;
    const formattedDate = paymentDate ? paymentDate.split('-').reverse().join('/') : new Date().toLocaleDateString('vi-VN');
    const receiptCode = `PT-${Date.now().toString().slice(-6)}`;

    try {
      const res = await fetch(`/api/debts/receivables/${targetId}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: payAmount,
          receiptCode,
          paymentDate: formattedDate,
          paymentMethod: isBank ? 'Chuyển khoản' : 'Tiền mặt',
          paymentNote: paymentNote.trim(),
          debitAccount: isBank ? '1121' : '1111',
          creditAccount: '131',
          bankAccountId: selectedAssetId || '',
          cashAssetId: selectedAssetId || '',
          bankAccount: selectedAssetLabel || '',
          bankRef: isBank ? bankRef : '',
          payerName: payerName.trim(),
          payerAddress: payerAddress.trim(),
          accountant: currentUserName || undefined,
        }),
      });

      if (res.ok) {
        showToast(
          'success',
          'Xác nhận thu nợ thành công',
          `Đã ghi nhận thu ${payAmount.toLocaleString('vi-VN')} đ từ ${customerName}, lập Phiếu thu ${receiptCode} và tự động cập nhật số dư tài khoản/quỹ.`
        );
        notifyFinanceUpdated('receivable', 'update');
        onSuccess?.();
        onClose();
      } else {
        const errJson = await res.json().catch(() => ({}));
        showToast(
          'error',
          'Không thể thu nợ',
          errJson.error || 'Có lỗi xảy ra trong quá trình ghi nhận thanh toán, vui lòng thử lại.'
        );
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
      title={`Xác nhận thu nợ: ${code}`}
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
            leftIcon={<CheckCircle size={15} />}
            isLoading={isSubmitting}
            onClick={handleSubmit}
            style={{ justifyContent: 'center', whiteSpace: 'nowrap' }}
          >
            {isSubmitting ? 'Đang xử lý...' : 'Xác nhận thu nợ'}
          </Button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {/* Banner thông tin khách hàng */}
        <div
          style={{
            padding: '10px 12px',
            borderRadius: '8px',
            backgroundColor: 'var(--bg-surface-2)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '0.6875rem', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
              Khách hàng / Đối tác
            </span>
            <span
              style={{
                fontSize: '0.6875rem',
                fontWeight: 700,
                padding: '2px 6px',
                borderRadius: '4px',
                backgroundColor: 'rgba(16, 185, 129, 0.12)',
                color: '#059669',
              }}
            >
              Hạn: {dueDate}
            </span>
          </div>
          <div style={{ fontSize: '0.9375rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '4px' }}>
            {customerName}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
            {projectName} {data.customerAddress ? `• ${data.customerAddress}` : ''}
          </div>
        </div>

        {/* 3 chỉ số kiểm soát ngắn gọn */}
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
            <div style={{ fontSize: '0.6875rem', color: 'var(--text-secondary)' }}>Nợ gốc</div>
            <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '2px' }}>
              {totalContract > 0 ? totalContract.toLocaleString('vi-VN') : '—'}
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
            <div style={{ fontSize: '0.6875rem', color: 'var(--text-secondary)' }}>Đã thu</div>
            <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#059669', marginTop: '2px' }}>
              {paidTotal > 0 ? paidTotal.toLocaleString('vi-VN') : '0'}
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
              {remainingTotal.toLocaleString('vi-VN')}
            </div>
          </div>
        </div>

        {/* Form nhập liệu thu tiền */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {/* Số tiền thu */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                Số tiền thực thu (đ) <span style={{ color: '#dc2626' }}>*</span>
              </label>
              {remainingTotal > 0 && payAmount !== remainingTotal && (
                <button
                  type="button"
                  onClick={() => setPayAmount(remainingTotal)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: '#2563eb',
                    fontSize: '0.6875rem',
                    cursor: 'pointer',
                    fontWeight: 600,
                    padding: 0,
                  }}
                >
                  Thu hết nợ
                </button>
              )}
            </div>
            <NumberInput
              value={payAmount}
              onChange={(val) => setPayAmount(Number(val) || 0)}
              min={0}
              placeholder="Nhập số tiền thu"
            />
            {payAmount > 0 && (
              <div
                style={{
                  fontSize: '0.6875rem',
                  color: 'var(--text-secondary)',
                  marginTop: '4px',
                  fontStyle: 'italic',
                  lineHeight: 1.3,
                }}
              >
                Bằng chữ: <strong>{amountInWords}</strong>
              </div>
            )}
          </div>

          {/* Ngày thu & Hình thức */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.71875rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>
                Ngày thu tiền
              </label>
              <Input
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
              />
            </div>
            <div>
              <Select
                label="Hình thức"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as 'transfer' | 'cash')}
                options={[
                  { value: 'transfer', label: 'Chuyển khoản NH' },
                  { value: 'cash', label: 'Tiền mặt' },
                ]}
              />
            </div>
          </div>

          {/* Tài khoản ngân hàng hoặc Quỹ tiền mặt nhận tiền */}
          {paymentMethod === 'transfer' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <Select
                label="Tài khoản ngân hàng nhận tiền"
                value={bankAccountId}
                onChange={(e) => {
                  const selected = bankAccounts.find((b) => b.id === e.target.value);
                  setBankAccountId(e.target.value);
                  setBankAccount(selected ? formatCashAssetLabel(selected) : '');
                }}
                options={
                  bankAccounts.length > 0
                    ? bankAccounts.map((b) => ({
                        value: b.id,
                        label: formatCashAssetLabel(b),
                        rightLabel: (
                          <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '0.71875rem', color: '#059669' }}>
                            {Number(b.balance || 0).toLocaleString('vi-VN')} đ
                          </span>
                        ),
                      }))
                    : [{ value: '', label: '-- Chưa có tài khoản ngân hàng --', disabled: true }]
                }
              />
              <Input
                placeholder="Mã giao dịch / Số tham chiếu ngân hàng"
                value={bankRef}
                onChange={(e) => setBankRef(e.target.value)}
              />
            </div>
          ) : (
            <Select
              label="Quỹ tiền mặt nhận tiền"
              value={cashFundId}
              onChange={(e) => {
                const selected = cashFunds.find((c) => c.id === e.target.value);
                setCashFundId(e.target.value);
                setCashFundLabel(selected ? formatCashAssetLabel(selected) : '');
              }}
              options={
                cashFunds.length > 0
                  ? cashFunds.map((c) => ({
                      value: c.id,
                      label: formatCashAssetLabel(c),
                      rightLabel: (
                        <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '0.71875rem', color: '#059669' }}>
                          {Number(c.balance || 0).toLocaleString('vi-VN')} đ
                        </span>
                      ),
                    }))
                  : [{ value: '', label: '-- Chưa có quỹ tiền mặt --', disabled: true }]
              }
            />
          )}

          {/* Hạch toán Nợ / Có ngắn gọn */}
          <div
            style={{
              padding: '6px 10px',
              borderRadius: '6px',
              backgroundColor: 'var(--bg-surface-2)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '0.71875rem',
            }}
          >
            <span>
              Định khoản: <strong>Nợ {paymentMethod === 'transfer' ? '1121' : '1111'}</strong> / <strong>Có 131</strong>
            </span>
            <span style={{ color: '#059669', fontWeight: 600 }}>
              Tự động ghi Sổ quỹ
            </span>
          </div>

          {/* Người nộp tiền */}
          <div>
            <label style={{ display: 'block', fontSize: '0.71875rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>
              Người nộp tiền
            </label>
            <Input
              value={payerName}
              onChange={(e) => setPayerName(e.target.value)}
              placeholder="Họ tên người nộp"
            />
          </div>

          {/* Diễn giải / Lý do thu */}
          <div>
            <label style={{ display: 'block', fontSize: '0.71875rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>
              Nội dung / Diễn giải thu tiền
            </label>
            <Input
              value={paymentNote}
              onChange={(e) => setPaymentNote(e.target.value)}
              placeholder="Diễn giải nghiệp vụ thu"
            />
          </div>
        </div>
      </div>
    </Offcanvas>
  );
};
