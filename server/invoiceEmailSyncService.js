import crypto from 'crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import AdmZip from 'adm-zip';

function getAesKey() {
  return crypto
    .createHash('sha256')
    .update(String(process.env.JWT_SECRET || 'seajong-invoice-email-key'))
    .digest();
}

export function encryptEmailPassword(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getAesKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function decryptEmailPassword(payload) {
  if (!payload) return '';
  const parts = String(payload).split(':');
  if (parts.length !== 3) return String(payload);
  const [ivHex, tagHex, encHex] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', getAesKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const dec = Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]);
  return dec.toString('utf8');
}

function formatImapError(err, host, port) {
  const msg = String(err?.responseText || err?.message || err || '');
  const lower = msg.toLowerCase();
  if (lower.includes('invalid credentials') || lower.includes('authenticationfailed') || lower.includes('auth')) {
    return `Sai tài khoản hoặc mật khẩu IMAP (${host}:${port}). Với Gmail/Google Workspace hãy dùng Mật khẩu ứng dụng (App Password).`;
  }
  if (lower.includes('enotfound') || lower.includes('eai_again')) {
    return `Không tìm thấy máy chủ IMAP "${host}". Kiểm tra lại tên miền máy chủ.`;
  }
  if (lower.includes('etimedout') || lower.includes('econnrefused')) {
    return `Không kết nối được tới ${host}:${port}. Kiểm tra cổng (993 SSL / 143 STARTTLS) hoặc tường lửa.`;
  }
  if (lower.includes('certificate') || lower.includes('self signed')) {
    return `Lỗi chứng chỉ SSL trên ${host}:${port}. Thử tắt "Xác minh chứng chỉ SSL".`;
  }
  return msg || 'Lỗi kết nối IMAP không xác định';
}

function pickXmlTag(xml, tagNames) {
  for (const tag of tagNames) {
    const re = new RegExp(`<(?:[a-zA-Z0-9_]+:)?${tag}[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_]+:)?${tag}>`, 'i');
    const m = xml.match(re);
    if (m && m[1] !== undefined) {
      return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
    }
  }
  return '';
}

function pickXmlSection(xml, tag) {
  const re = new RegExp(`<(?:[a-zA-Z0-9_]+:)?${tag}[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_]+:)?${tag}>`, 'i');
  const m = xml.match(re);
  return m ? m[1] : '';
}

function parseInvoiceXmlText(xmlContent) {
  const xml = String(xmlContent || '');
  if (!xml.includes('<') || (!xml.includes('HDon') && !xml.includes('SHDon') && !xml.includes('TTChung'))) {
    return null;
  }
  const invoiceNumber = pickXmlTag(xml, ['SHDon', 'SoHoaDon']);
  if (!invoiceNumber) return null;

  const khms = pickXmlTag(xml, ['KHMSHDon']);
  const khhd = pickXmlTag(xml, ['KHHDon', 'KyHieu']);
  const invoiceSeries = `${khms}${khhd}`.trim();
  const rawDate = pickXmlTag(xml, ['NLap', 'NgayLap']);
  const issueDate = /^\d{4}-\d{2}-\d{2}/.test(rawDate)
    ? rawDate.slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const sellerSec = pickXmlSection(xml, 'NBan');
  const partnerName =
    pickXmlTag(sellerSec || xml, ['Ten', 'TenNguoiBan']) || 'Nhà cung cấp từ Email XML';
  const partnerTaxCode = pickXmlTag(sellerSec || xml, ['MST', 'MaSoThue']);

  const subtotal = Number(pickXmlTag(xml, ['TgTCThue', 'TongTienChuaThue']) || 0);
  const vatAmount = Number(pickXmlTag(xml, ['TgTThue', 'TongTienThue']) || 0);
  const totalAmount = Number(pickXmlTag(xml, ['TgTTTBSo', 'TongTienThanhToan']) || subtotal + vatAmount);
  const vatRate = subtotal > 0 ? Math.round((vatAmount / subtotal) * 100) : 8;
  const hinhThuc = pickXmlTag(xml, ['HTTToan']).toLowerCase();
  const paymentMethod = hinhThuc.includes('tm') || hinhThuc.includes('tiền mặt') ? 'cash' : 'transfer';

  return {
    invoiceNumber,
    invoiceSeries,
    invoiceType: 'input',
    issueDate,
    partnerName,
    partnerTaxCode,
    subtotal,
    vatRate,
    vatAmount,
    totalAmount,
    paymentMethod,
  };
}

export async function testImapConnection(params) {
  const host = String(params.imapHost || '').trim();
  const port = Number(params.imapPort) || 993;
  const useTls = params.useTls !== false && params.useTls !== 0;
  const rejectUnauthorized = params.rejectUnauthorized !== false && params.rejectUnauthorized !== 0;
  const user = String(params.username || params.emailAddress || '').trim();
  const pass = String(params.password || '');
  const folder = String(params.mailboxFolder || 'INBOX').trim() || 'INBOX';

  const client = new ImapFlow({
    host,
    port,
    secure: useTls,
    auth: { user, pass },
    tls: { rejectUnauthorized },
    logger: false,
    connectionTimeout: 12000,
    greetingTimeout: 10000,
  });

  try {
    await client.connect();
    const lock = await client.getMailboxLock(folder);
    const totalMessages = client.mailbox?.exists ?? 0;
    lock.release();
    await client.logout();
    return {
      ok: true,
      message: `Kết nối thành công tới ${host}:${port} • Thư mục ${folder} có ${totalMessages} thư.`,
    };
  } catch (err) {
    try {
      client.close();
    } catch {}
    return {
      ok: false,
      message: formatImapError(err, host, port),
    };
  }
}

export async function syncInvoiceEmailConfig(prisma, configId) {
  const rows = await prisma.$queryRawUnsafe(`SELECT * FROM "invoice_email_configs" WHERE "id" = ? LIMIT 1`, configId);
  const cfg = rows?.[0];
  if (!cfg) {
    return { success: false, importedCount: 0, message: 'Không tìm thấy cấu hình hộp thư' };
  }

  const password = decryptEmailPassword(cfg.encrypted_password);
  const folder = String(cfg.mailbox_folder || 'INBOX').trim() || 'INBOX';
  const lookbackDays = Math.max(1, Number(cfg.lookback_days || 7));
  const sinceDate = new Date(Date.now() - lookbackDays * 86400000);

  const client = new ImapFlow({
    host: String(cfg.imap_host).trim(),
    port: Number(cfg.imap_port) || 993,
    secure: Number(cfg.use_tls) !== 0,
    auth: {
      user: String(cfg.username || cfg.email_address).trim(),
      pass: password,
    },
    tls: { rejectUnauthorized: Number(cfg.reject_unauthorized) !== 0 },
    logger: false,
    connectionTimeout: 15000,
    greetingTimeout: 12000,
  });

  let scannedMessages = 0;
  let importedCount = 0;

  try {
    await client.connect();
    const lock = await client.getMailboxLock(folder);
    try {
      const uids = await client.search({ since: sinceDate }, { uid: true });
      const recentUids = Array.isArray(uids) ? uids.slice(-60) : [];

      for (const uid of recentUids) {
        scannedMessages += 1;
        const msg = await client.fetchOne(uid, { source: true }, { uid: true });
        if (!msg?.source) continue;

        const parsed = await simpleParser(msg.source);
        const xmlBuffers = [];

        for (const att of parsed.attachments || []) {
          const fname = String(att.filename || '').toLowerCase();
          if (fname.endsWith('.xml') || att.contentType === 'text/xml' || att.contentType === 'application/xml') {
            xmlBuffers.push(att.content.toString('utf8'));
          } else if (fname.endsWith('.zip')) {
            try {
              const zip = new AdmZip(att.content);
              for (const entry of zip.getEntries()) {
                if (!entry.isDirectory && entry.entryName.toLowerCase().endsWith('.xml')) {
                  xmlBuffers.push(entry.getData().toString('utf8'));
                }
              }
            } catch {}
          }
        }

        for (const xmlText of xmlBuffers) {
          const inv = parseInvoiceXmlText(xmlText);
          if (!inv) continue;

          const existing = await prisma.$queryRawUnsafe(
            `SELECT "id" FROM "invoices" WHERE "invoice_number" = ? AND COALESCE("invoice_series",'') = ? LIMIT 1`,
            inv.invoiceNumber,
            inv.invoiceSeries || ''
          );
          if (existing?.length > 0) continue;

          const isDeductible = inv.paymentMethod === 'cash' && inv.totalAmount >= 5000000 ? 0 : 1;
          const id = `INV-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
          await prisma.$executeRawUnsafe(
            `INSERT INTO "invoices" (
              "id", "invoice_number", "invoice_series", "invoice_type", "issue_date",
              "partner_name", "partner_tax_code", "subtotal", "vat_rate", "vat_amount",
              "total_amount", "payment_method", "is_vat_deductible", "is_cit_deductible", "status", "source", "note"
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'email_imap', ?)`,
            id,
            inv.invoiceNumber,
            inv.invoiceSeries,
            inv.invoiceType,
            inv.issueDate,
            inv.partnerName,
            inv.partnerTaxCode,
            inv.subtotal,
            inv.vatRate,
            inv.vatAmount,
            inv.totalAmount,
            inv.paymentMethod,
            isDeductible,
            isDeductible,
            `Đồng bộ tự động từ ${cfg.email_address}`
          );
          importedCount += 1;
        }

        if (Number(cfg.mark_as_seen) === 1 && xmlBuffers.length > 0) {
          await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
        }
      }
    } finally {
      lock.release();
    }
    await client.logout();

    const message = `Đã quét ${scannedMessages} email (${lookbackDays} ngày gần nhất), nhập mới ${importedCount} hóa đơn XML.`;
    await prisma.$executeRawUnsafe(
      `UPDATE "invoice_email_configs"
       SET "last_synced_at" = CURRENT_TIMESTAMP,
           "last_sync_status" = 'SUCCESS',
           "last_sync_message" = ?,
           "total_imported_count" = "total_imported_count" + ?,
           "updated_at" = CURRENT_TIMESTAMP
       WHERE "id" = ?`,
      message,
      importedCount,
      configId
    );
    return { success: true, importedCount, scannedMessages, message };
  } catch (err) {
    try {
      client.close();
    } catch {}
    const errMsg = formatImapError(err, cfg.imap_host, cfg.imap_port);
    await prisma.$executeRawUnsafe(
      `UPDATE "invoice_email_configs"
       SET "last_synced_at" = CURRENT_TIMESTAMP,
           "last_sync_status" = 'ERROR',
           "last_sync_message" = ?,
           "updated_at" = CURRENT_TIMESTAMP
       WHERE "id" = ?`,
      errMsg,
      configId
    );
    return { success: false, importedCount: 0, message: errMsg };
  }
}
