import React, { useState, useEffect, useCallback, useMemo } from 'react';
import * as XLSX from 'xlsx';
import {
  JournalBookmark,
  CashStack,
  Bank,
  Printer,
  FileEarmarkExcel,
  ArrowRepeat,
} from 'react-bootstrap-icons';
import {
  TableToolbar,
  FullWidthTable,
  Pagination,
  Button,
  Input,
  PrintPreviewModal,
} from '../../../components/common';
import { StepPage } from '../../../components/common/StepPage';

function formatViDate(raw?: string): string {
  if (!raw) return '—';
  const m = String(raw).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return String(raw);
}

interface LedgerRow {
  id: string;
  postingDate: string;
  postingTime?: string;
  voucherNo: string;
  voucherType?: string;
  description: string;
  counterAccount: string;
  debitVnd: number;
  creditVnd: number;
  runningBalanceVnd: number;
}

interface AccountOption {
  code: string;
  name: string;
}

interface LedgerResponse {
  success: boolean;
  accountCode: string;
  accountName: string;
  openingBalanceVnd: number;
  totalDebitVnd: number;
  totalCreditVnd: number;
  closingBalanceVnd: number;
  rows: LedgerRow[];
  accounts: AccountOption[];
}

const fmtMoney = (n?: number | null) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')} đ`;

export const AccountingLedgersView: React.FC = () => {
  const today = new Date().toISOString().slice(0, 10);
  const firstDayOfYear = `${new Date().getFullYear()}-01-01`;

  const [step, setStep] = useState<number>(1);
  const [selectedAccount, setSelectedAccount] = useState<string>('111');
  const [startDate, setStartDate] = useState<string>(firstDayOfYear);
  const [endDate, setEndDate] = useState<string>(today);
  const [search, setSearch] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [data, setData] = useState<LedgerResponse | null>(null);
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(20);
  const [showPrint, setShowPrint] = useState<boolean>(false);

  const effectiveAccount = step === 2 ? '111' : step === 3 ? '112' : selectedAccount;

  const fetchLedger = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        accountCode: effectiveAccount,
        startDate,
        endDate,
      });
      const res = await fetch(`/api/finance/compliance/ledgers?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setData(json);
      setPage(1);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải dữ liệu sổ kế toán');
    } finally {
      setLoading(false);
    }
  }, [effectiveAccount, startDate, endDate]);

  useEffect(() => {
    fetchLedger();
  }, [fetchLedger]);

  const filteredRows = useMemo(() => {
    const rows = data?.rows || [];
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        (r.voucherNo || '').toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q) ||
        (r.counterAccount || '').toLowerCase().includes(q)
    );
  }, [data?.rows, search]);

  const pagedRows = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, page, pageSize]);

  const ledgerTitle =
    step === 2
      ? 'SỔ QUỸ TIỀN MẶT (MẪU S07-DN)'
      : step === 3
        ? 'SỔ TIỀN GỬI NGÂN HÀNG (MẪU S08-DN)'
        : `SỔ CÁI TÀI KHOẢN ${effectiveAccount} (MẪU S03b-DN)`;

  const handleExportExcel = () => {
    if (!data) return;
    const sheetRows = filteredRows.map((r, idx) => ({
      STT: idx + 1,
      'Ngày chứng từ': formatViDate(r.postingDate),
      'Số chứng từ': r.voucherNo,
      'Diễn giải': r.description,
      'TK đối ứng': r.counterAccount,
      'Phát sinh Nợ (VNĐ)': r.debitVnd,
      'Phát sinh Có (VNĐ)': r.creditVnd,
      'Số dư lũy kế (VNĐ)': r.runningBalanceVnd,
    }));
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `So_${effectiveAccount}`);
    XLSX.writeFile(wb, `So_Ke_Toan_TK${effectiveAccount}_${startDate}_${endDate}.xlsx`);
  };

  const steps = [
    {
      num: 1,
      id: '1',
      title: 'Sổ cái tài khoản',
      desc: 'Tra cứu phát sinh Nợ Có và số dư lũy kế theo tài khoản',
      icon: <JournalBookmark className="w-4 h-4" />,
    },
    {
      num: 2,
      id: '2',
      title: 'Sổ quỹ tiền mặt S07-DN',
      desc: 'Theo dõi thu chi và tồn quỹ tiền mặt TK 111',
      icon: <CashStack className="w-4 h-4" />,
    },
    {
      num: 3,
      id: '3',
      title: 'Sổ tiền gửi ngân hàng S08-DN',
      desc: 'Theo dõi báo có, báo nợ và số dư TK 112',
      icon: <Bank className="w-4 h-4" />,
    },
  ];

  const columns = [
    {
      key: 'postingDate',
      header: 'Ngày CT',
      width: '110px',
      render: (r: LedgerRow) => <span className="font-mono text-xs text-slate-600">{r.postingDate}</span>,
    },
    {
      key: 'voucherNo',
      header: 'Số chứng từ',
      width: '140px',
      render: (r: LedgerRow) => <span className="font-mono font-semibold text-blue-700">{r.voucherNo}</span>,
    },
    {
      key: 'description',
      header: 'Diễn giải',
      render: (r: LedgerRow) => <span className="text-slate-800">{r.description}</span>,
    },
    {
      key: 'counterAccount',
      header: 'TK đối ứng',
      width: '100px',
      align: 'center' as const,
      render: (r: LedgerRow) => <span className="font-mono text-xs font-semibold text-slate-700">{r.counterAccount || '-'}</span>,
    },
    {
      key: 'debitVnd',
      header: 'Phát sinh Nợ',
      width: '140px',
      align: 'right' as const,
      render: (r: LedgerRow) => (
        <span className="font-mono text-emerald-700 font-medium">
          {r.debitVnd > 0 ? fmtMoney(r.debitVnd) : '-'}
        </span>
      ),
    },
    {
      key: 'creditVnd',
      header: 'Phát sinh Có',
      width: '140px',
      align: 'right' as const,
      render: (r: LedgerRow) => (
        <span className="font-mono text-rose-700 font-medium">
          {r.creditVnd > 0 ? fmtMoney(r.creditVnd) : '-'}
        </span>
      ),
    },
    {
      key: 'runningBalanceVnd',
      header: 'Số dư lũy kế',
      width: '150px',
      align: 'right' as const,
      render: (r: LedgerRow) => (
        <span className="font-mono font-semibold text-slate-900">{fmtMoney(r.runningBalanceVnd)}</span>
      ),
    },
  ];

  const tickerItems = useMemo(() => {
    if (!data) return undefined;
    return [
      {
        badge: `SỐ DƯ ĐẦU KỲ (${effectiveAccount})`,
        badgeColor: 'bg-slate-100 text-slate-700 border-slate-200',
        text: fmtMoney(data.openingBalanceVnd),
      },
      {
        badge: 'TỔNG PHÁT SINH NỢ',
        badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        text: fmtMoney(data.totalDebitVnd),
      },
      {
        badge: 'TỔNG PHÁT SINH CÓ',
        badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
        text: fmtMoney(data.totalCreditVnd),
      },
      {
        badge: 'SỐ DƯ CUỐI KỲ',
        badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
        text: fmtMoney(data.closingBalanceVnd),
      },
    ];
  }, [data, effectiveAccount]);

  return (
    <StepPage
      icon="bi-journal-bookmark"
      title="Sổ cái và sổ quỹ"
      badge="TT 99/2025"
      description="Sổ cái tài khoản (S03b-DN), Sổ quỹ tiền mặt (S07-DN) và Sổ tiền gửi ngân hàng (S08-DN)"
      customTickerNews={tickerItems}
      steps={steps}
      currentStep={step}
      onStepChange={(s) => {
        setStep(s);
        setPage(1);
      }}
      stepperToolbar={
        <TableToolbar
          searchValue={search}
          onSearchChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          searchPlaceholder="Tìm số chứng từ, diễn giải hoặc tài khoản đối ứng..."
          onRefresh={fetchLedger}
          onExportExcel={handleExportExcel}
          filters={
            step === 1
              ? [
                  {
                    id: 'account',
                    label: 'Tài khoản',
                    value: selectedAccount,
                    onChange: (val: string) => {
                      setSelectedAccount(val);
                      setPage(1);
                    },
                    options: (data?.accounts || [{ code: '111', name: 'Tiền mặt' }]).map((a) => ({
                      value: a.code,
                      label: `${a.code} - ${a.name}`,
                    })),
                  },
                ]
              : []
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-36">
                <Input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>
              <span className="text-xs text-slate-400">đến</span>
              <div className="w-36">
                <Input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>
              <Button variant="primary" size="sm" onClick={() => setShowPrint(true)} disabled={!data}>
                <Printer className="w-3.5 h-3.5 mr-1" />
                In sổ
              </Button>
            </div>
          }
        />
      }
    >
      <div className="flex flex-col flex-1 min-h-0 h-full">

          {error && (
            <div className="mx-3 mb-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
              {error}
            </div>
          )}

          <div className="flex-1 overflow-hidden flex flex-col min-h-0">
            <FullWidthTable loading={loading} emptyText="Không có phát sinh trong khoảng thời gian đã chọn">
              <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
                <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
                  <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
                    <th className="py-2.5 px-3.5 w-32">Ngày chứng từ</th>
                    <th className="py-2.5 px-3.5">Diễn giải</th>
                    <th className="py-2.5 px-3.5 text-center w-24">TK đối ứng</th>
                    <th className="py-2.5 px-3.5 text-right w-36">Phát sinh Nợ</th>
                    <th className="py-2.5 px-3.5 text-right w-36">Phát sinh Có</th>
                    <th className="py-2.5 px-3.5 text-right w-40">Số dư lũy kế</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400 text-xs">
                        Không có phát sinh trong khoảng thời gian đã chọn
                      </td>
                    </tr>
                  ) : (
                    pagedRows.map((r: LedgerRow) => (
                      <tr key={r.id} className="hover:bg-slate-50/80 transition-colors border-b border-slate-100">
                        <td className="py-2.5 px-3.5">
                          <div className="font-mono text-xs font-semibold text-slate-800">
                            {formatViDate(r.postingDate)}
                          </div>
                          <div className="font-mono text-[11px] text-slate-400 mt-0.5">
                            {r.postingTime || '08:30:00'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3.5">
                          <div className="text-slate-800 font-medium">{r.description}</div>
                          <div className="font-mono text-[11px] font-semibold text-blue-700 mt-0.5">
                            {r.voucherNo}
                          </div>
                        </td>
                        <td className="py-2.5 px-3.5 text-center font-mono text-xs font-semibold text-slate-700">
                          {r.counterAccount || '-'}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono text-emerald-700 font-medium">
                          {r.debitVnd > 0 ? fmtMoney(r.debitVnd) : '-'}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono text-rose-700 font-medium">
                          {r.creditVnd > 0 ? fmtMoney(r.creditVnd) : '-'}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono font-semibold text-slate-900">
                          {fmtMoney(r.runningBalanceVnd)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </FullWidthTable>
          </div>

          <div className="flex-shrink-0 border-t border-slate-100">
            <Pagination
              currentPage={page}
              totalItems={filteredRows.length}
              pageSize={pageSize}
              itemName="phát sinh"
              onPageChange={setPage}
              onPageSizeChange={(n) => {
                setPageSize(n);
                setPage(1);
              }}
              pageSizeOptions={[10, 20, 50, 100]}
            />
          </div>
      </div>

      {showPrint && data && (
        <PrintPreviewModal
          title={ledgerTitle}
          subtitle={`TK ${effectiveAccount} - ${data.accountName} (${startDate} → ${endDate})`}
          documentId="accounting-ledger-print-doc"
          printOrientation="landscape"
          onClose={() => setShowPrint(false)}
          document={
            <div className="pdf-content-page p-6 text-slate-900 text-xs">
              <div className="flex justify-between items-start mb-4">
                <div>
                  <div className="font-bold text-sm uppercase">CÔNG TY CỔ PHẦN SEAJONG VIỆT NAM</div>
                  <div className="text-[11px] text-slate-600">Chế độ kế toán theo TT 99/2025/TT-BTC</div>
                </div>
                <div className="text-right text-[11px]">
                  <div className="font-bold">
                    {step === 2 ? 'Mẫu số S07-DN' : step === 3 ? 'Mẫu số S08-DN' : 'Mẫu số S03b-DN'}
                  </div>
                  <div>Đơn vị tính: VNĐ</div>
                </div>
              </div>

              <div className="text-center mb-4">
                <h2 className="text-base font-bold uppercase">{ledgerTitle}</h2>
                <div className="text-xs mt-1">
                  Tài khoản: <strong>{effectiveAccount}</strong> - {data.accountName} | Từ ngày{' '}
                  <strong>{startDate}</strong> đến ngày <strong>{endDate}</strong>
                </div>
              </div>

              <table className="w-full border-collapse border border-slate-400 text-[11px]">
                <thead>
                  <tr className="bg-slate-100">
                    <th className="border border-slate-400 p-1.5 text-center w-24">Ngày CT</th>
                    <th className="border border-slate-400 p-1.5 text-center w-28">Số chứng từ</th>
                    <th className="border border-slate-400 p-1.5 text-left">Diễn giải</th>
                    <th className="border border-slate-400 p-1.5 text-center w-20">TK đối ứng</th>
                    <th className="border border-slate-400 p-1.5 text-right w-28">Phát sinh Nợ</th>
                    <th className="border border-slate-400 p-1.5 text-right w-28">Phát sinh Có</th>
                    <th className="border border-slate-400 p-1.5 text-right w-32">Số dư lũy kế</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="font-semibold bg-slate-50">
                    <td className="border border-slate-400 p-1.5" colSpan={4}>
                      Số dư đầu kỳ
                    </td>
                    <td className="border border-slate-400 p-1.5 text-right">-</td>
                    <td className="border border-slate-400 p-1.5 text-right">-</td>
                    <td className="border border-slate-400 p-1.5 text-right font-mono">
                      {fmtMoney(data.openingBalanceVnd)}
                    </td>
                  </tr>
                  {filteredRows.map((r) => (
                    <tr key={r.id}>
                      <td className="border border-slate-400 p-1.5 text-center font-mono">{formatViDate(r.postingDate)}</td>
                      <td className="border border-slate-400 p-1.5 text-center font-mono">{r.voucherNo}</td>
                      <td className="border border-slate-400 p-1.5">{r.description}</td>
                      <td className="border border-slate-400 p-1.5 text-center font-mono">
                        {r.counterAccount || '-'}
                      </td>
                      <td className="border border-slate-400 p-1.5 text-right font-mono">
                        {r.debitVnd > 0 ? fmtMoney(r.debitVnd) : '-'}
                      </td>
                      <td className="border border-slate-400 p-1.5 text-right font-mono">
                        {r.creditVnd > 0 ? fmtMoney(r.creditVnd) : '-'}
                      </td>
                      <td className="border border-slate-400 p-1.5 text-right font-mono">
                        {fmtMoney(r.runningBalanceVnd)}
                      </td>
                    </tr>
                  ))}
                  <tr className="font-bold bg-slate-100">
                    <td className="border border-slate-400 p-1.5" colSpan={4}>
                      Cộng phát sinh trong kỳ / Số dư cuối kỳ
                    </td>
                    <td className="border border-slate-400 p-1.5 text-right font-mono">
                      {fmtMoney(data.totalDebitVnd)}
                    </td>
                    <td className="border border-slate-400 p-1.5 text-right font-mono">
                      {fmtMoney(data.totalCreditVnd)}
                    </td>
                    <td className="border border-slate-400 p-1.5 text-right font-mono">
                      {fmtMoney(data.closingBalanceVnd)}
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="grid grid-cols-3 gap-4 mt-8 text-center text-xs">
                <div>
                  <div className="font-bold">Người lập biểu</div>
                  <div className="text-[10px] italic text-slate-500 mt-1">(Ký, họ tên)</div>
                </div>
                <div>
                  <div className="font-bold">Kế toán trưởng</div>
                  <div className="text-[10px] italic text-slate-500 mt-1">(Ký, họ tên)</div>
                </div>
                <div>
                  <div className="font-bold">Giám đốc</div>
                  <div className="text-[10px] italic text-slate-500 mt-1">(Ký, họ tên, đóng dấu)</div>
                </div>
              </div>
            </div>
          }
        />
      )}
    </StepPage>
  );
};
