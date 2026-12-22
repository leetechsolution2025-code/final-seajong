import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  Plus,
  Trash,
  Upload,
  JournalCheck,
  EnvelopeAt,
} from 'react-bootstrap-icons';
import type { TickerItem } from '../../../components/layout/DynamicTicker';
import {
  TableToolbar,
  FullWidthTable,
  Pagination,
  Offcanvas,
  ConfirmDialog,
  Badge,
  Button,
  Input,
  Select,
} from '../../../components/common';
import { StandardPage } from '../../../components/layout/StandardPage';
import { NumberInput } from '../../../components/common/NumberInput';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../components/ui/Toast';

const fmtMoney = (n?: number | null) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')} đ`;

function getXmlTagText(root: Document | Element, tagName: string): string {
  const el = root.getElementsByTagName(tagName)[0];
  return el?.textContent?.trim() || '';
}

export interface InvoicesTaxViewProps {
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
}

export const InvoicesTaxView: React.FC<InvoicesTaxViewProps> = ({ onShowToast }) => {
  const { user } = useAuth();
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

  const userName = (user as any)?.fullName || user?.name || 'Kế toán thuế';
  const xmlInputRef = useRef<HTMLInputElement | null>(null);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [loading, setLoading] = useState(false);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  // Offcanvas: Thêm hóa đơn (tự điền thông minh từ XML)
  const [invOpen, setInvOpen] = useState(false);
  const [invSubmitting, setInvSubmitting] = useState(false);
  const [xmlFileName, setXmlFileName] = useState('');
  const [xmlParties, setXmlParties] = useState<{
    sellerName: string;
    sellerMst: string;
    buyerName: string;
    buyerMst: string;
  } | null>(null);
  const [invForm, setInvForm] = useState({
    invoiceNumber: '',
    invoiceSeries: '1C26TYY',
    invoiceType: 'input',
    issueDate: new Date().toISOString().slice(0, 10),
    partnerName: '',
    partnerTaxCode: '',
    subtotal: 0,
    vatRate: 8,
    paymentMethod: 'transfer',
    linkedOrderCode: '',
  });

  // Offcanvas: Chi tiết hóa đơn
  const [detailInvoice, setDetailInvoice] = useState<any>(null);

  // Offcanvas: Hạch toán vào Sổ cái
  const [postLedgerInvoice, setPostLedgerInvoice] = useState<any>(null);
  const [postAccountCode, setPostAccountCode] = useState('156');
  const [postSubmitting, setPostSubmitting] = useState(false);
  const [syncingEmail, setSyncingEmail] = useState(false);

  const handleSyncEmail = async () => {
    setSyncingEmail(true);
    try {
      const res = await fetch('/api/system/invoice-email-configs/sync-all', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        notify('error', 'Đồng bộ Email thất bại', data.error || 'Không thể kết nối máy chủ email');
        return;
      }
      notify('success', 'Đồng bộ Email hoàn tất', `Đã nhập mới ${data.totalImported || 0} hóa đơn XML từ hộp thư.`);
      await loadInvoices();
    } catch {
      notify('error', 'Lỗi kết nối', 'Không thể đồng bộ email hóa đơn');
    } finally {
      setSyncingEmail(false);
    }
  };

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/finance/tax/invoices');
      const data = await res.json();
      if (res.ok && data.success) {
        setInvoices(data.items || []);
      }
    } catch {
      notify('error', 'Lỗi tải dữ liệu', 'Không thể tải danh sách hóa đơn');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadInvoices();
  }, [loadInvoices]);

  const resetCreateForm = () => {
    setXmlFileName('');
    setXmlParties(null);
    setInvForm({
      invoiceNumber: '',
      invoiceSeries: '1C26TYY',
      invoiceType: 'input',
      issueDate: new Date().toISOString().slice(0, 10),
      partnerName: '',
      partnerTaxCode: '',
      subtotal: 0,
      vatRate: 8,
      paymentMethod: 'transfer',
      linkedOrderCode: '',
    });
  };

  const handleXmlFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    // Nhập hàng loạt nhiều file XML cùng lúc (có tự động chống trùng số/ký hiệu/MST)
    if (files.length > 1) {
      try {
        const xmlFiles = await Promise.all(
          files.map(async (f) => ({
            fileName: f.name,
            xmlContent: await f.text(),
          }))
        );
        const res = await fetch('/api/finance/tax/invoices/import-xml', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            xmlFiles,
            invoiceType: typeFilter === 'output' ? 'output' : 'input',
            paymentMethod: 'transfer',
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          notify('error', 'Nhập hàng loạt thất bại', data.error || 'Không thể nhập các file XML.');
          return;
        }
        await loadInvoices();
        notify(
          'success',
          'Nhập XML hàng loạt hoàn tất',
          `Đã nhập ${data.importedCount || 0} hóa đơn mới${data.duplicateCount ? `, bỏ qua ${data.duplicateCount} hóa đơn trùng` : ''}.`
        );
      } catch (err: any) {
        notify('error', 'Lỗi nhập XML hàng loạt', err?.message || 'Không thể đọc danh sách tệp XML.');
      }
      return;
    }

    const file = files[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parser = new DOMParser();
      const xml = parser.parseFromString(text, 'application/xml');
      if (xml.getElementsByTagName('parsererror').length > 0) {
        notify('error', 'XML không hợp lệ', 'Tệp XML không đúng cấu trúc hóa đơn điện tử.');
        return;
      }

      const khms = getXmlTagText(xml, 'KHMSHDon');
      const khhd = getXmlTagText(xml, 'KHHDon');
      const shdon = getXmlTagText(xml, 'SHDon');
      const nlap = getXmlTagText(xml, 'NLap');
      const htttoan = getXmlTagText(xml, 'HTTToan').toLowerCase();

      const nbanEl = xml.getElementsByTagName('NBan')[0];
      const nmuaEl = xml.getElementsByTagName('NMua')[0];
      const sellerName = nbanEl?.getElementsByTagName('Ten')[0]?.textContent?.trim() || '';
      const sellerMst = (nbanEl?.getElementsByTagName('MST')[0]?.textContent?.trim() || '').replace(/\s+/g, '');
      const buyerName =
        nmuaEl?.getElementsByTagName('Ten')[0]?.textContent?.trim() ||
        nmuaEl?.getElementsByTagName('HVTNMHang')[0]?.textContent?.trim() ||
        '';
      const buyerMst = (nmuaEl?.getElementsByTagName('MST')[0]?.textContent?.trim() || '').replace(/\s+/g, '');

      const subtotalRaw = Number(getXmlTagText(xml, 'TgTCThue') || 0);
      const vatRaw = Number(getXmlTagText(xml, 'TgTThue') || 0);
      const tsuatStr = getXmlTagText(xml, 'TSuat').replace('%', '').trim();
      const vatRateParsed = ['0', '5', '8', '10'].includes(tsuatStr)
        ? Number(tsuatStr)
        : subtotalRaw > 0
          ? Math.round((vatRaw / subtotalRaw) * 100)
          : 8;

      let detectedType: 'input' | 'output' = 'input';
      if (sellerName.toLowerCase().includes('seajong') && !buyerName.toLowerCase().includes('seajong')) {
        detectedType = 'output';
      }

      const detectedPayment: 'transfer' | 'cash' =
        htttoan.includes('tm') || htttoan.includes('tiền mặt') ? 'cash' : 'transfer';

      setXmlParties({ sellerName, sellerMst, buyerName, buyerMst });
      setXmlFileName(file.name);
      setInvForm({
        invoiceNumber: shdon || '',
        invoiceSeries: `${khms}${khhd}` || '1C26TYY',
        invoiceType: detectedType,
        issueDate: /^\d{4}-\d{2}-\d{2}/.test(nlap) ? nlap.slice(0, 10) : new Date().toISOString().slice(0, 10),
        partnerName: detectedType === 'input' ? sellerName || buyerName : buyerName || sellerName,
        partnerTaxCode: detectedType === 'input' ? sellerMst || buyerMst : buyerMst || sellerMst,
        subtotal: Math.round(subtotalRaw),
        vatRate: vatRateParsed,
        paymentMethod: detectedPayment,
        linkedOrderCode: '',
      });
      setInvOpen(true);
      notify('success', 'Đã bóc tách XML', `Tự động điền dữ liệu từ tệp ${file.name}`);
    } catch {
      notify('error', 'Lỗi đọc XML', 'Không thể đọc tệp XML hóa đơn.');
    }
  };

  const handleSaveInvoice = async () => {
    if (!invForm.invoiceNumber.trim() || !invForm.partnerName.trim()) {
      notify('warning', 'Thiếu thông tin', 'Vui lòng nhập số hóa đơn và tên đối tác');
      return;
    }
    setInvSubmitting(true);
    try {
      const res = await fetch('/api/finance/tax/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...invForm,
          source: xmlFileName ? 'xml_upload' : 'manual',
          note: xmlFileName ? `Nhập từ tệp XML: ${xmlFileName}` : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        notify('error', 'Lỗi lưu hóa đơn', data.error || 'Không thể lưu hóa đơn');
        return;
      }
      notify('success', 'Đã lưu hóa đơn', `Số HĐ: ${invForm.invoiceNumber}`);
      setInvOpen(false);
      resetCreateForm();
      await loadInvoices();
    } catch {
      notify('error', 'Lỗi kết nối', 'Không thể gửi yêu cầu lưu hóa đơn');
    } finally {
      setInvSubmitting(false);
    }
  };

  const handlePostToLedger = async () => {
    if (!postLedgerInvoice) return;
    setPostSubmitting(true);
    try {
      const res = await fetch(`/api/finance/tax/invoices/${postLedgerInvoice.id}/post-ledger`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountCode: postAccountCode, userName }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        notify('error', 'Không thể hạch toán', json.error || 'Lỗi hạch toán sổ cái');
        return;
      }
      notify('success', 'Đã ghi sổ cái', `Chứng từ ${json.voucherCode}`);
      setPostLedgerInvoice(null);
      await loadInvoices();
    } finally {
      setPostSubmitting(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((i) => {
      if (typeFilter !== 'all' && i.invoice_type !== typeFilter) return false;
      if (!q) return true;
      return (
        String(i.invoice_number || '').toLowerCase().includes(q) ||
        String(i.partner_name || '').toLowerCase().includes(q) ||
        String(i.partner_tax_code || '').toLowerCase().includes(q)
      );
    });
  }, [invoices, search, typeFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = useMemo(() => filtered.slice((page - 1) * pageSize, page * pageSize), [filtered, page, pageSize]);

  const vatTickerItems: TickerItem[] = useMemo(() => {
    let outputVat = 0;
    let inputDeductible = 0;
    let inputNonDeductible = 0;
    for (const inv of invoices) {
      const vat = Number(inv.vat_amount || 0);
      if (inv.invoice_type === 'output') {
        outputVat += vat;
      } else if (Number(inv.is_vat_deductible) === 1) {
        inputDeductible += vat;
      } else {
        inputNonDeductible += vat;
      }
    }
    const payableVat = outputVat - inputDeductible;
    const items: TickerItem[] = [
      {
        badge: 'ĐẦU RA (TK 3331)',
        badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
        text: fmtMoney(outputVat),
      },
      {
        badge: 'KHẤU TRỪ (TK 1331)',
        badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        text: fmtMoney(inputDeductible),
      },
      {
        badge: payableVat >= 0 ? 'GTGT PHẢI NỘP' : 'CÒN ĐƯỢC KHẤU TRỪ',
        badgeColor:
          payableVat >= 0
            ? 'bg-rose-50 text-rose-700 border-rose-200'
            : 'bg-blue-50 text-blue-700 border-blue-200',
        text: fmtMoney(Math.abs(payableVat)),
      },
    ];
    if (inputNonDeductible > 0) {
      items.push({
        badge: 'KHÔNG KHẤU TRỪ (NĐ 181)',
        badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
        text: fmtMoney(inputNonDeductible),
      });
    }
    return items;
  }, [invoices]);

  const handleExportHtkkExcel = () => {
    const mapRow = (i: any, idx: number) => ({
      STT: idx + 1,
      'Ký hiệu hóa đơn': i.invoice_series || '',
      'Số hóa đơn': i.invoice_number,
      'Ngày hóa đơn': i.issue_date,
      'Tên đối tác': i.partner_name,
      'Mã số thuế': i.partner_tax_code || '',
      'Doanh số chưa thuế': Number(i.subtotal || 0),
      'Thuế suất': `${Number(i.vat_rate || 0)}%`,
      'Thuế GTGT': Number(i.vat_amount || 0),
      'Tổng thanh toán': Number(i.total_amount || 0),
      'Đủ điều kiện khấu trừ GTGT (NĐ 181)':
        i.invoice_type === 'input' ? (Number(i.is_vat_deductible) === 1 ? 'Có' : 'Không') : '—',
    });

    const inputRows = filtered.filter((i) => i.invoice_type !== 'output').map(mapRow);
    const outputRows = filtered.filter((i) => i.invoice_type === 'output').map(mapRow);

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(inputRows), 'BangKe_MuaVao');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(outputRows), 'BangKe_BanRa');
    XLSX.writeFile(wb, `Bang_Ke_HTKK_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <StandardPage
      icon="bi-receipt"
      title="Hóa đơn điện tử và GTGT"
      badge="NĐ 181/2025"
      description="Bóc tách XML hóa đơn (NĐ 70/2025), kiểm tra điều kiện khấu trừ ≥5 triệu, xuất bảng kê HTKK 2 sheet và hạch toán sổ cái"
      customTickerNews={vatTickerItems}
    >
      <input
        ref={xmlInputRef}
        type="file"
        accept=".xml,text/xml,application/xml"
        multiple
        onChange={handleXmlFileSelected}
        className="hidden"
      />

      <div className="flex flex-col flex-1 min-h-0 h-full">
        <TableToolbar
          searchValue={search}
          onSearchChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          searchPlaceholder="Tìm số hóa đơn, tên đối tác, MST..."
          onRefresh={loadInvoices}
          onExportExcel={handleExportHtkkExcel}
          extraMenuItems={[
            {
              id: 'sync-email',
              label: syncingEmail ? 'Đang quét Email...' : 'Đồng bộ Email hóa đơn',
              icon: <EnvelopeAt size={15} style={{ color: '#0A91B1', flexShrink: 0 }} />,
              disabled: syncingEmail,
              onClick: () => void handleSyncEmail(),
            },
          ]}
          filters={[
            {
              id: 'type',
              label: 'Phân loại',
              value: typeFilter,
              onChange: (v) => {
                setTypeFilter(v);
                setPage(1);
              },
              options: [
                { value: 'all', label: 'Tất cả hóa đơn' },
                { value: 'input', label: 'Hóa đơn đầu vào' },
                { value: 'output', label: 'Hóa đơn đầu ra' },
              ],
            },
          ]}
          actions={
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                leftIcon={<Upload size={13} />}
                onClick={() => xmlInputRef.current?.click()}
              >
                Nhập XML
              </Button>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus size={15} />}
                onClick={() => {
                  resetCreateForm();
                  setInvOpen(true);
                }}
              >
                Thêm hóa đơn
              </Button>
            </div>
          }
        />

        <div className="flex-1 overflow-hidden flex flex-col min-h-0">
          <FullWidthTable loading={loading} emptyText="Chưa có hóa đơn điện tử nào">
            <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
              <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
                <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
                  <th className="py-2.5 px-3.5 w-12 text-center">STT</th>
                  <th className="py-2.5 px-3.5 w-28">Loại</th>
                  <th className="py-2.5 px-3.5 w-40">Số hóa đơn</th>
                  <th className="py-2.5 px-3.5">Đối tác</th>
                  <th className="py-2.5 px-3.5 text-right w-36">Tổng thanh toán</th>
                  <th className="py-2.5 px-3.5 text-right w-32">Thuế GTGT</th>
                  <th className="py-2.5 px-3.5 w-40">NĐ 181/2025</th>
                  <th className="py-2.5 px-3.5 text-right w-36">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paged.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-400 text-xs">
                      Chưa có hóa đơn điện tử nào
                    </td>
                  </tr>
                ) : (
                  paged.map((r: any, idx: number) => (
                    <tr key={r.id} className="hover:bg-slate-50/80 transition-colors border-b border-slate-100">
                      <td className="py-2.5 px-3.5 text-center font-mono text-slate-400">
                        {(page - 1) * pageSize + idx + 1}
                      </td>
                      <td className="py-2.5 px-3.5">
                        <Badge variant={r.invoice_type === 'output' ? 'brand' : 'info'}>
                          {r.invoice_type === 'output' ? 'Đầu ra' : 'Đầu vào'}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3.5">
                        <button
                          type="button"
                          onClick={() => setDetailInvoice(r)}
                          className="text-left hover:underline cursor-pointer"
                        >
                          <div className="font-bold text-[#003087]">{r.invoice_number}</div>
                          <div className="text-[11px] text-slate-400">
                            {r.invoice_series || '-'} • {r.issue_date}
                          </div>
                        </button>
                      </td>
                      <td className="py-2.5 px-3.5">
                        <div className="font-semibold text-slate-800">{r.partner_name}</div>
                        {r.partner_tax_code && (
                          <div className="text-[11px] text-slate-400">MST: {r.partner_tax_code}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-bold font-mono text-slate-900">
                        {fmtMoney(r.total_amount)}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono text-slate-700">
                        {fmtMoney(r.vat_amount)}
                      </td>
                      <td className="py-2.5 px-3.5">
                        <Badge variant={Number(r.is_vat_deductible) === 1 ? 'success' : 'danger'}>
                          {Number(r.is_vat_deductible) === 1 ? 'Đủ ĐK khấu trừ' : 'Không đủ ĐK (≥5tr TM)'}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {r.journal_entry_id ? (
                            <Badge variant="success">Đã ghi sổ</Badge>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              leftIcon={<JournalCheck size={12} />}
                              onClick={() => {
                                setPostAccountCode(r.invoice_type === 'output' ? '511' : '156');
                                setPostLedgerInvoice(r);
                              }}
                            >
                              Hạch toán
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setConfirmState({
                                open: true,
                                title: 'Xóa hóa đơn',
                                message: `Bạn có chắc chắn muốn xóa hóa đơn ${r.invoice_number}?`,
                                onConfirm: async () => {
                                  await fetch(`/api/finance/tax/invoices/${r.id}`, { method: 'DELETE' });
                                  await loadInvoices();
                                },
                              })
                            }
                          >
                            <Trash size={13} className="text-rose-500" />
                          </Button>
                        </div>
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
            totalItems={filtered.length}
            pageSize={pageSize}
            itemName="hóa đơn"
            onPageChange={setPage}
            onPageSizeChange={(n) => {
              setPageSize(n);
              setPage(1);
            }}
            pageSizeOptions={[10, 20, 50, 100]}
          />
        </div>
      </div>

      {/* OFFCANVAS THÊM HÓA ĐƠN / XEM TRƯỚC TỪ XML (width="400px") */}
      <Offcanvas
        isOpen={invOpen}
        onClose={() => setInvOpen(false)}
        title={xmlFileName ? 'Xác nhận hóa đơn từ XML' : 'Thêm hóa đơn điện tử'}
        width="400px"
        confirmText="Lưu hóa đơn"
        cancelText="Đóng"
        isSubmitting={invSubmitting}
        onConfirm={handleSaveInvoice}
      >
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            {xmlFileName ? (
              <Badge variant="success">XML: {xmlFileName}</Badge>
            ) : (
              <span className="text-xs text-slate-500">Chọn tệp XML để tự điền</span>
            )}
            <Button
              variant="outline"
              size="sm"
              leftIcon={<Upload size={12} />}
              onClick={() => xmlInputRef.current?.click()}
            >
              Chọn XML
            </Button>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Phân loại hóa đơn</label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { value: 'input', label: 'Hóa đơn mua vào' },
                { value: 'output', label: 'Hóa đơn bán ra' },
              ].map((opt) => {
                const checked = invForm.invoiceType === opt.value;
                return (
                  <label
                    key={opt.value}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      checked
                        ? 'border-teal-600 bg-teal-50/70 text-teal-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="invoiceType"
                      value={opt.value}
                      checked={checked}
                      onChange={() => {
                        const nextType = opt.value;
                        setInvForm((prev) => {
                          if (!xmlParties) return { ...prev, invoiceType: nextType };
                          return {
                            ...prev,
                            invoiceType: nextType,
                            partnerName:
                              nextType === 'input'
                                ? xmlParties.sellerName || xmlParties.buyerName
                                : xmlParties.buyerName || xmlParties.sellerName,
                            partnerTaxCode:
                              nextType === 'input'
                                ? xmlParties.sellerMst || xmlParties.buyerMst
                                : xmlParties.buyerMst || xmlParties.sellerMst,
                          };
                        });
                      }}
                      className="accent-teal-600"
                    />
                    <span>{opt.label}</span>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Input
              label="Số hóa đơn"
              required
              value={invForm.invoiceNumber}
              onChange={(e) => setInvForm({ ...invForm, invoiceNumber: e.target.value })}
              placeholder="0000123"
            />
            <Input
              label="Ký hiệu"
              value={invForm.invoiceSeries}
              onChange={(e) => setInvForm({ ...invForm, invoiceSeries: e.target.value })}
            />
          </div>
          <Input
            label="Ngày hóa đơn"
            type="date"
            value={invForm.issueDate}
            onChange={(e) => setInvForm({ ...invForm, issueDate: e.target.value })}
          />
          <Input
            label="Tên đối tác"
            required
            value={invForm.partnerName}
            onChange={(e) => setInvForm({ ...invForm, partnerName: e.target.value })}
          />
          <Input
            label="Mã số thuế đối tác"
            value={invForm.partnerTaxCode}
            onChange={(e) => setInvForm({ ...invForm, partnerTaxCode: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-2">
            <NumberInput
              label="Tiền trước thuế"
              value={invForm.subtotal}
              suffix="đ"
              onValueChange={(v) => setInvForm({ ...invForm, subtotal: v })}
            />
            <NumberInput
              label="Thuế suất GTGT"
              value={invForm.vatRate}
              suffix="%"
              onValueChange={(v) => setInvForm({ ...invForm, vatRate: v })}
            />
          </div>
          <div className="flex items-center justify-between text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <span className="text-slate-600">Tổng cộng thanh toán:</span>
            <span className="font-mono font-bold text-blue-700">
              {fmtMoney(Math.round(invForm.subtotal * (1 + invForm.vatRate / 100)))}
            </span>
          </div>
          <Select
            label="Hình thức thanh toán"
            value={invForm.paymentMethod}
            onChange={(e) => setInvForm({ ...invForm, paymentMethod: e.target.value })}
            options={[
              { value: 'transfer', label: 'Chuyển khoản / Không dùng tiền mặt' },
              { value: 'cash', label: 'Tiền mặt' },
            ]}
          />
        </div>
      </Offcanvas>

      {/* OFFCANVAS CHI TIẾT HÓA ĐƠN (width="400px") */}
      <Offcanvas
        isOpen={Boolean(detailInvoice)}
        onClose={() => setDetailInvoice(null)}
        title="Chi tiết hóa đơn điện tử"
        width="400px"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <Button variant="outline" size="sm" onClick={() => setDetailInvoice(null)}>
              Đóng
            </Button>
            {detailInvoice && !detailInvoice.journal_entry_id && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<JournalCheck size={13} />}
                onClick={() => {
                  const inv = detailInvoice;
                  setDetailInvoice(null);
                  setPostAccountCode(inv.invoice_type === 'output' ? '511' : '156');
                  setPostLedgerInvoice(inv);
                }}
              >
                Hạch toán sổ cái
              </Button>
            )}
          </div>
        }
      >
        {detailInvoice && (
          <div className="space-y-3 text-xs">
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm text-[#003087]">HĐ {detailInvoice.invoice_number}</span>
                <Badge variant={detailInvoice.invoice_type === 'output' ? 'brand' : 'info'}>
                  {detailInvoice.invoice_type === 'output' ? 'Đầu ra' : 'Đầu vào'}
                </Badge>
              </div>
              <div className="text-slate-500">
                Ký hiệu: <strong>{detailInvoice.invoice_series || '-'}</strong> • Ngày:{' '}
                <strong>{detailInvoice.issue_date}</strong>
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Đối tác:</span>
                <span className="font-semibold text-right">{detailInvoice.partner_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">MST đối tác:</span>
                <span className="font-mono">{detailInvoice.partner_tax_code || '-'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Tiền chưa thuế:</span>
                <span className="font-mono">{fmtMoney(detailInvoice.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Thuế GTGT ({detailInvoice.vat_rate}%):</span>
                <span className="font-mono">{fmtMoney(detailInvoice.vat_amount)}</span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-1.5 font-bold">
                <span>Tổng thanh toán:</span>
                <span className="font-mono text-blue-700">{fmtMoney(detailInvoice.total_amount)}</span>
              </div>
            </div>
          </div>
        )}
      </Offcanvas>

      {/* OFFCANVAS HẠCH TOÁN SỔ CÁI (width="400px") */}
      <Offcanvas
        isOpen={Boolean(postLedgerInvoice)}
        onClose={() => setPostLedgerInvoice(null)}
        title="Hạch toán hóa đơn vào Sổ cái"
        width="400px"
        confirmText="Ghi sổ cái"
        cancelText="Hủy"
        isSubmitting={postSubmitting}
        onConfirm={handlePostToLedger}
      >
        {postLedgerInvoice && (
          <div className="space-y-3">
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1">
              <div className="font-bold text-slate-800">
                HĐ {postLedgerInvoice.invoice_number} ({postLedgerInvoice.invoice_type === 'output' ? 'Đầu ra' : 'Đầu vào'})
              </div>
              <div className="text-slate-600">{postLedgerInvoice.partner_name}</div>
              <div className="font-mono font-semibold text-blue-700">{fmtMoney(postLedgerInvoice.total_amount)}</div>
            </div>
            <Select
              label="Tài khoản hạch toán đối ứng (TT 99/2025)"
              value={postAccountCode}
              onChange={(e) => setPostAccountCode(e.target.value)}
              options={
                postLedgerInvoice.invoice_type === 'output'
                  ? [
                      { value: '511', label: '511 - Doanh thu bán hàng và cung cấp DV' },
                      { value: '711', label: '711 - Thu nhập khác' },
                    ]
                  : [
                      { value: '156', label: '156 - Hàng hóa nhập kho' },
                      { value: '152', label: '152 - Nguyên liệu, vật liệu' },
                      { value: '642', label: '642 - Chi phí quản lý doanh nghiệp' },
                      { value: '641', label: '641 - Chi phí bán hàng' },
                      { value: '211', label: '211 - Tài sản cố định hữu hình' },
                    ]
              }
            />
          </div>
        )}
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
    </StandardPage>
  );
};

export default InvoicesTaxView;
