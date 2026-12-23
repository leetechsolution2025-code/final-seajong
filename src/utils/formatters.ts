/**
 * Thư viện chuẩn hóa định dạng tiền tệ, số liệu, ngày tháng và đọc số thành chữ (dùng chung toàn hệ thống)
 */

export function fmtVnd(value: number | string | null | undefined, suffix = '₫'): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return `0 ${suffix}`.trim();
  const formatted = Math.round(num).toLocaleString('vi-VN');
  return suffix ? `${formatted} ${suffix}` : formatted;
}

export function fmtPlain(value: number | string | null | undefined): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  return Math.round(num).toLocaleString('vi-VN');
}

export function fmtVndOrDash(value: number | string | null | undefined, suffix = '₫'): string {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '—';
  return `${Math.round(num).toLocaleString('vi-VN')} ${suffix}`.trim();
}

export function fmtNumber(value: number | string | null | undefined, maximumFractionDigits = 2): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('vi-VN', { maximumFractionDigits });
}

export function fmtDateVN(value: string | Date | null | undefined, fallback = '—'): string {
  if (!value) return fallback;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/**
 * Đọc số tiền bằng chữ chuẩn tiếng Việt cho các mẫu in chứng từ (TT 99/2025/TT-BTC)
 */
export function soThanhChu(n: number): string {
  if (!Number.isFinite(n) || Math.round(n) === 0) return 'Không đồng';
  const isNegative = n < 0;
  const absN = Math.round(Math.abs(n));
  const CS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

  function doc3(num: number, leading: boolean): string {
    if (num === 0) return '';
    const h = Math.floor(num / 100);
    const t = Math.floor((num % 100) / 10);
    const u = num % 10;
    let s = '';
    if (h > 0) {
      s = `${CS[h]} trăm`;
    } else if (!leading) {
      if (t === 0) return `lẻ ${CS[u]}`;
      s = 'không trăm';
    }
    if (t === 0) {
      if (u > 0) s += `${s ? ' lẻ ' : ''}${CS[u]}`;
    } else if (t === 1) {
      s += `${s ? ' ' : ''}mười`;
      if (u === 5) s += ' lăm';
      else if (u > 0) s += ` ${CS[u]}`;
    } else {
      s += `${s ? ' ' : ''}${CS[t]} mươi`;
      if (u === 1) s += ' mốt';
      else if (u === 5) s += ' lăm';
      else if (u > 0) s += ` ${CS[u]}`;
    }
    return s;
  }

  const scales = [
    { v: 1_000_000_000_000, label: 'nghìn tỷ' },
    { v: 1_000_000_000, label: 'tỷ' },
    { v: 1_000_000, label: 'triệu' },
    { v: 1_000, label: 'nghìn' },
    { v: 1, label: '' },
  ];

  let result = '';
  let rem = absN;
  let first = true;
  for (const { v, label } of scales) {
    const q = Math.floor(rem / v);
    rem %= v;
    if (q === 0) continue;
    result += (result ? ' ' : '') + doc3(q, first) + (label ? ` ${label}` : '');
    first = false;
  }

  const prefix = isNegative ? 'Âm ' : '';
  const capitalized = result.charAt(0).toUpperCase() + result.slice(1);
  return `${prefix}${capitalized} đồng`;
}
