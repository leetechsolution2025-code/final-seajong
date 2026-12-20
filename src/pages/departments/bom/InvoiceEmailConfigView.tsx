import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowRepeat,
  Check2Circle,
  EnvelopeAt,
  Eye,
  EyeSlash,
  PencilSquare,
  PlusLg,
  Trash3,
} from 'react-bootstrap-icons';
import {
  Badge,
  Button,
  ConfirmDialog,
  FullWidthTable,
  Input,
  Offcanvas,
  Select,
  TableToolbar,
  Toggle,
} from '../../../components/common';
import { NumberInput } from '../../../components/common/NumberInput';

interface InvoiceEmailConfigItem {
  id: string;
  label: string;
  providerType: string;
  imapHost: string;
  imapPort: number;
  useTls: boolean;
  rejectUnauthorized: boolean;
  emailAddress: string;
  username: string;
  hasPassword: boolean;
  mailboxFolder: string;
  syncIntervalMinutes: number;
  lookbackDays: number;
  autoSyncEnabled: boolean;
  markAsSeen: boolean;
  lastSyncedAt: string | null;
  lastSyncStatus: string;
  lastSyncMessage: string;
  totalImportedCount: number;
  isActive: boolean;
}

export interface InvoiceEmailConfigViewProps {
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
}

const PROVIDER_OPTIONS = [
  { value: 'GMAIL', label: 'Google Workspace / Gmail', hint: 'imap.gmail.com:993 • App Password' },
  { value: 'CUSTOM_DOMAIN', label: 'Mail Server riêng (cPanel / Vietnix / Mắt Bão)', hint: 'mail.<tenmien>:993' },
  { value: 'OUTLOOK', label: 'Microsoft 365 / Outlook', hint: 'outlook.office365.com:993' },
  { value: 'ZOHO', label: 'Zoho Mail', hint: 'imap.zoho.com:993' },
];

const INTERVAL_OPTIONS = [
  { value: '5', label: 'Mỗi 5 phút' },
  { value: '15', label: 'Mỗi 15 phút' },
  { value: '30', label: 'Mỗi 30 phút' },
  { value: '60', label: 'Mỗi 60 phút' },
];

function formatDateTimeVi(raw: string | null): string {
  if (!raw) return 'Chưa đồng bộ';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return 'Chưa đồng bộ';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const InvoiceEmailConfigView: React.FC<InvoiceEmailConfigViewProps> = ({ onShowToast }) => {
  const [items, setItems] = useState<InvoiceEmailConfigItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [providerType, setProviderType] = useState('GMAIL');
  const [imapHost, setImapHost] = useState('imap.gmail.com');
  const [imapPort, setImapPort] = useState<number>(993);
  const [useTls, setUseTls] = useState(true);
  const [rejectUnauthorized, setRejectUnauthorized] = useState(true);
  const [emailAddress, setEmailAddress] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [hasSavedPassword, setHasSavedPassword] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [mailboxFolder, setMailboxFolder] = useState('INBOX');
  const [syncIntervalMinutes, setSyncIntervalMinutes] = useState('15');
  const [lookbackDays, setLookbackDays] = useState<number>(7);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(true);
  const [markAsSeen, setMarkAsSeen] = useState(false);
  const [isActive, setIsActive] = useState(true);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<InvoiceEmailConfigItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadConfigs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/system/invoice-email-configs');
      const data = await res.json();
      if (res.ok && data.success) {
        setItems(data.items || []);
      }
    } catch {
      onShowToast?.('error', 'Lỗi tải dữ liệu', 'Không tải được cấu hình hộp thư hóa đơn.');
    } finally {
      setLoading(false);
    }
  }, [onShowToast]);

  useEffect(() => {
    loadConfigs();
  }, [loadConfigs]);

  const applyProviderPreset = (nextProvider: string) => {
    setProviderType(nextProvider);
    setTestResult(null);
    if (nextProvider === 'GMAIL') {
      setImapHost('imap.gmail.com');
      setImapPort(993);
      setUseTls(true);
      setRejectUnauthorized(true);
    } else if (nextProvider === 'OUTLOOK') {
      setImapHost('outlook.office365.com');
      setImapPort(993);
      setUseTls(true);
      setRejectUnauthorized(true);
    } else if (nextProvider === 'ZOHO') {
      setImapHost('imap.zoho.com');
      setImapPort(993);
      setUseTls(true);
      setRejectUnauthorized(true);
    } else if (nextProvider === 'CUSTOM_DOMAIN') {
      const domain = emailAddress.includes('@') ? emailAddress.split('@')[1].trim() : '';
      setImapHost(domain ? `mail.${domain}` : '');
      setImapPort(993);
      setUseTls(true);
    }
  };

  const openCreateDrawer = () => {
    setEditingId(null);
    setLabel('');
    setProviderType('GMAIL');
    setImapHost('imap.gmail.com');
    setImapPort(993);
    setUseTls(true);
    setRejectUnauthorized(true);
    setEmailAddress('');
    setUsername('');
    setPassword('');
    setHasSavedPassword(false);
    setShowPassword(false);
    setMailboxFolder('INBOX');
    setSyncIntervalMinutes('15');
    setLookbackDays(7);
    setAutoSyncEnabled(true);
    setMarkAsSeen(false);
    setIsActive(true);
    setTestResult(null);
    setDrawerOpen(true);
  };

  const openEditDrawer = (item: InvoiceEmailConfigItem) => {
    setEditingId(item.id);
    setLabel(item.label);
    setProviderType(item.providerType || 'GMAIL');
    setImapHost(item.imapHost);
    setImapPort(item.imapPort || 993);
    setUseTls(item.useTls);
    setRejectUnauthorized(item.rejectUnauthorized);
    setEmailAddress(item.emailAddress);
    setUsername(item.username || '');
    setPassword('');
    setHasSavedPassword(item.hasPassword);
    setShowPassword(false);
    setMailboxFolder(item.mailboxFolder || 'INBOX');
    setSyncIntervalMinutes(String(item.syncIntervalMinutes || 15));
    setLookbackDays(item.lookbackDays || 7);
    setAutoSyncEnabled(item.autoSyncEnabled);
    setMarkAsSeen(item.markAsSeen);
    setIsActive(item.isActive);
    setTestResult(null);
    setDrawerOpen(true);
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/system/invoice-email-configs/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          configId: editingId || undefined,
          imapHost,
          imapPort,
          useTls,
          rejectUnauthorized,
          emailAddress,
          username,
          password,
          mailboxFolder,
        }),
      });
      const data = await res.json();
      setTestResult({ ok: Boolean(data.ok), message: data.message || '' });
      onShowToast?.(data.ok ? 'success' : 'error', 'Kiểm tra kết nối IMAP', data.message || '');
    } catch {
      setTestResult({ ok: false, message: 'Không thể kết nối tới máy chủ kiểm tra IMAP.' });
      onShowToast?.('error', 'Lỗi kết nối', 'Không thể kiểm tra kết nối IMAP.');
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!emailAddress.trim() || !imapHost.trim()) {
      onShowToast?.('warning', 'Thiếu thông tin', 'Vui lòng nhập Email và Máy chủ IMAP.');
      return;
    }
    if (!editingId && !password) {
      onShowToast?.('warning', 'Thiếu mật khẩu', 'Vui lòng nhập Mật khẩu / App Password.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        label: label.trim() || emailAddress.trim(),
        providerType,
        imapHost: imapHost.trim(),
        imapPort: Number(imapPort) || 993,
        useTls,
        rejectUnauthorized,
        emailAddress: emailAddress.trim(),
        username: (username || emailAddress).trim(),
        password: password || undefined,
        mailboxFolder: mailboxFolder.trim() || 'INBOX',
        syncIntervalMinutes: Number(syncIntervalMinutes) || 15,
        lookbackDays: Number(lookbackDays) || 7,
        autoSyncEnabled,
        markAsSeen,
        isActive,
      };
      const url = editingId
        ? `/api/system/invoice-email-configs/${editingId}`
        : '/api/system/invoice-email-configs';
      const res = await fetch(url, {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        onShowToast?.('error', 'Lỗi lưu cấu hình', data.error || 'Không thể lưu hộp thư.');
        return;
      }
      onShowToast?.('success', 'Đã lưu cấu hình', `Hộp thư ${emailAddress.trim()}`);
      setDrawerOpen(false);
      await loadConfigs();
    } finally {
      setSaving(false);
    }
  };

  const handleSyncOne = async (item: InvoiceEmailConfigItem) => {
    setSyncingId(item.id);
    try {
      const res = await fetch(`/api/system/invoice-email-configs/${item.id}/sync`, { method: 'POST' });
      const data = await res.json();
      onShowToast?.(
        data.success ? 'success' : 'error',
        `Đồng bộ ${item.emailAddress}`,
        data.message || (data.success ? 'Hoàn tất' : 'Lỗi đồng bộ')
      );
      await loadConfigs();
    } finally {
      setSyncingId(null);
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      const res = await fetch('/api/system/invoice-email-configs/sync-all', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        onShowToast?.(
          'success',
          'Đồng bộ tất cả hộp thư',
          `Đã nhập mới ${data.totalImported || 0} hóa đơn XML từ email.`
        );
      }
      await loadConfigs();
    } finally {
      setSyncingAll(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.emailAddress.toLowerCase().includes(q) ||
        i.imapHost.toLowerCase().includes(q)
    );
  }, [items, search]);

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full">
        <TableToolbar
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="Tìm địa chỉ email, nhãn hộp thư, máy chủ IMAP..."
          actions={
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                leftIcon={<ArrowRepeat size={13} />}
                onClick={handleSyncAll}
                isLoading={syncingAll}
                disabled={items.length === 0}
              >
                Quét tất cả ngay
              </Button>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<PlusLg size={13} />}
                onClick={openCreateDrawer}
              >
                Thêm hộp thư nhận HĐ
              </Button>
            </div>
          }
        />

        <FullWidthTable loading={loading} emptyText="Chưa thiết lập địa chỉ email nhận hóa đơn điện tử">
          <table className="w-full text-left border-collapse" style={{ fontSize: '13px' }}>
            <thead className="sticky top-0 z-10 bg-white border-t border-slate-200 border-b-2 border-slate-200">
              <tr className="text-slate-500 text-[11px] uppercase tracking-[0.06em] font-bold">
                <th className="py-2.5 px-3.5">Hộp thư / Email nhận hóa đơn</th>
                <th className="py-2.5 px-3.5">Máy chủ IMAP</th>
                <th className="py-2.5 px-3.5">Lịch quét</th>
                <th className="py-2.5 px-3.5">Trạng thái đồng bộ</th>
                <th className="py-2.5 px-3.5 text-right w-36">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400 text-xs">
                    Chưa thiết lập địa chỉ email nhận hóa đơn điện tử
                  </td>
                </tr>
              ) : (
                filtered.map((item: InvoiceEmailConfigItem) => (
                  <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2.5 px-3.5">
                      <div className="font-bold text-slate-900 flex items-center gap-1.5">
                        <EnvelopeAt size={13} className="text-blue-600" />
                        <span>{item.label}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">{item.emailAddress}</div>
                    </td>
                    <td className="py-2.5 px-3.5 text-xs">
                      <div className="font-mono font-semibold text-slate-700">
                        {item.imapHost}:{item.imapPort}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {item.providerType} • {item.mailboxFolder}
                      </div>
                    </td>
                    <td className="py-2.5 px-3.5 text-xs">
                      <div className="font-semibold text-slate-700">
                        {item.autoSyncEnabled ? `Mỗi ${item.syncIntervalMinutes} phút` : 'Thủ công'}
                      </div>
                      <div className="text-[11px] text-slate-400">Quét lùi {item.lookbackDays} ngày</div>
                    </td>
                    <td className="py-2.5 px-3.5">
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant={
                            item.lastSyncStatus === 'SUCCESS'
                              ? 'success'
                              : item.lastSyncStatus === 'ERROR'
                                ? 'danger'
                                : 'neutral'
                          }
                        >
                          {item.lastSyncStatus === 'SUCCESS'
                            ? 'Thành công'
                            : item.lastSyncStatus === 'ERROR'
                              ? 'Lỗi kết nối'
                              : 'Chưa chạy'}
                        </Badge>
                        <span className="text-[11px] font-semibold text-slate-600">
                          {item.totalImportedCount} HĐ
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {formatDateTimeVi(item.lastSyncedAt)}
                      </div>
                      {item.lastSyncMessage && (
                        <div
                          className={`text-[11px] truncate max-w-[220px] ${
                            item.lastSyncStatus === 'ERROR' ? 'text-rose-600' : 'text-slate-500'
                          }`}
                          title={item.lastSyncMessage}
                        >
                          {item.lastSyncMessage}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleSyncOne(item)}
                          isLoading={syncingId === item.id}
                          title="Quét email ngay"
                        >
                          <ArrowRepeat size={13} />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openEditDrawer(item)}
                          title="Chỉnh sửa"
                        >
                          <PencilSquare size={13} />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setDeleteTarget(item)}
                          title="Xóa hộp thư"
                        >
                          <Trash3 size={13} className="text-rose-500" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </FullWidthTable>

      {/* OFFCANVAS CẤU HÌNH HỘP THƯ (width="400px" chuẩn AGENTS.md) */}
      <Offcanvas
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editingId ? 'Cập nhật hộp thư hóa đơn' : 'Thêm hộp thư nhận hóa đơn'}
        width="400px"
        footer={
          <div className="flex items-center justify-between gap-2 w-full">
            <Button variant="outline" size="sm" isLoading={testing} onClick={handleTestConnection}>
              <Check2Circle size={14} className="mr-1" />
              Kiểm tra IMAP
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
                Đóng
              </Button>
              <Button variant="primary" size="sm" isLoading={saving} onClick={handleSave}>
                {editingId ? 'Cập nhật' : 'Lưu cấu hình'}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          <Input
            label="Tên gợi nhớ hộp thư"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="VD: Hóa đơn Seajong"
          />
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Trường hợp hộp thư / Nhà cung cấp
            </label>
            <div className="space-y-1.5">
              {PROVIDER_OPTIONS.map((opt) => {
                const checked = providerType === opt.value;
                return (
                  <label
                    key={opt.value}
                    className={`flex items-start gap-2.5 p-2 rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'border-blue-600 bg-blue-50/70'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="invoice-email-provider"
                      value={opt.value}
                      checked={checked}
                      onChange={() => applyProviderPreset(opt.value)}
                      className="mt-0.5 accent-blue-600"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-800">{opt.label}</div>
                      <div className="text-[11px] text-slate-500 font-mono">{opt.hint}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
          <Input
            label="Địa chỉ Email nhận hóa đơn"
            required
            value={emailAddress}
            onChange={(e) => {
              const nextEmail = e.target.value;
              setEmailAddress(nextEmail);
              if (providerType === 'CUSTOM_DOMAIN') {
                const domain = nextEmail.includes('@') ? nextEmail.split('@')[1].trim() : '';
                if (domain && (!imapHost || imapHost.startsWith('mail.'))) {
                  setImapHost(`mail.${domain}`);
                }
              }
            }}
            placeholder="ketoan@seajong.com"
          />
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <Input
                label="Máy chủ IMAP"
                required
                value={imapHost}
                onChange={(e) => setImapHost(e.target.value)}
                placeholder="imap.gmail.com"
              />
            </div>
            <NumberInput
              label="Cổng"
              value={imapPort}
              onValueChange={(v) => setImapPort(v || 993)}
            />
          </div>
          <Input
            label="Tên đăng nhập IMAP"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Để trống nếu trùng Email"
          />
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Mật khẩu / App Password {hasSavedPassword && !password ? '(đã lưu)' : ''}
            </label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={hasSavedPassword ? '•••••••• (nhập mới nếu đổi)' : 'Nhập App Password'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 pr-9 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700"
              >
                {showPassword ? <EyeSlash size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Input
              label="Thư mục IMAP"
              value={mailboxFolder}
              onChange={(e) => setMailboxFolder(e.target.value)}
              placeholder="INBOX"
            />
            <NumberInput
              label="Quét lùi (ngày)"
              value={lookbackDays}
              onValueChange={(v) => setLookbackDays(Math.max(1, v || 7))}
            />
          </div>
          <Select
            label="Chu kỳ đồng bộ"
            value={syncIntervalMinutes}
            onChange={(e) => setSyncIntervalMinutes(e.target.value)}
            options={INTERVAL_OPTIONS}
          />
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">Dùng SSL/TLS</span>
              <Toggle checked={useTls} onChange={setUseTls} />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">Xác minh chứng chỉ SSL</span>
              <Toggle checked={rejectUnauthorized} onChange={setRejectUnauthorized} />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">Tự động đồng bộ định kỳ</span>
              <Toggle checked={autoSyncEnabled} onChange={setAutoSyncEnabled} />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">Đánh dấu đã đọc sau khi cào</span>
              <Toggle checked={markAsSeen} onChange={setMarkAsSeen} />
            </div>
          </div>

          {testResult && (
            <div
              className={`rounded-lg px-3 py-2 text-xs font-medium ${
                testResult.ok
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-rose-50 text-rose-700 border border-rose-200'
              }`}
            >
              {testResult.message}
            </div>
          )}
        </div>
      </Offcanvas>

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        variant="danger"
        title="Xóa cấu hình hộp thư"
        message={`Bạn có chắc muốn xóa cấu hình email ${deleteTarget?.emailAddress || ''}?`}
        isLoading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          setDeleting(true);
          try {
            await fetch(`/api/system/invoice-email-configs/${deleteTarget.id}`, { method: 'DELETE' });
            setDeleteTarget(null);
            await loadConfigs();
          } finally {
            setDeleting(false);
          }
        }}
      />
    </div>
  );
};

export default InvoiceEmailConfigView;
