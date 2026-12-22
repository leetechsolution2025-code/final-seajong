import express from 'express';
import { dbAll, dbGet, dbRun, sqliteDb } from '../dbHelpers.js';
import { runFinancialAnomaliesScan } from '../financialAnomalyEngine.js';
import { computeFinancialReports } from '../../services/financialReportEngine.js';
import { syncPrismaFinanceToAccountingTables } from '../financeCore.js';

const router = express.Router();

let hasVerifiedNonEmptyLedgers = false;
let pendingSync = null;
async function ensureLedgersSynced(forceSync = false) {
  if (pendingSync) return pendingSync;

  let needSync = forceSync || Boolean(globalThis.__seajongAccountingLedgersDirty);
  if (!needSync && !hasVerifiedNonEmptyLedgers) {
    const cntRow = await dbGet(`SELECT COUNT(*) AS c FROM accounting_journal_entries`).catch(() => null);
    if ((Number(cntRow?.c) || 0) > 0) {
      hasVerifiedNonEmptyLedgers = true;
    } else {
      needSync = true;
    }
  }
  if (!needSync) return;

  pendingSync = (async () => {
    try {
      await syncPrismaFinanceToAccountingTables(sqliteDb);
      hasVerifiedNonEmptyLedgers = true;
    } catch (err) {
      console.warn('[AccountingLedgerSync] warning:', err?.message || err);
    } finally {
      pendingSync = null;
    }
  })();
  return pendingSync;
}

export async function isFiscalPeriodLocked(dateStr) {
  const iso = String(dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}/.test(iso)) return false;
  const periodKey = iso.slice(0, 7);
  const row = await dbGet(`SELECT status FROM fiscal_periods WHERE period_key = ? LIMIT 1`, [periodKey]).catch(() => null);
  return row?.status === 'locked';
}

async function getOpeningBalancesForYear(targetYear) {
  const y = Number(targetYear) || new Date().getFullYear();
  const yearRows = await dbAll(
    `SELECT account_code, opening_debit, opening_credit, period FROM accounting_opening_balances WHERE period LIKE ?`,
    [`${y}-%`]
  );
  if (yearRows.length > 0) {
    return {
      rows: yearRows,
      hasExplicitYearOpening: true,
      yearStartDate: `${y}-01-01`,
    };
  }
  const allRows = await dbAll(
    `SELECT account_code, opening_debit, opening_credit, period FROM accounting_opening_balances ORDER BY period ASC`
  );
  if (allRows.length === 0) {
    return { rows: [], hasExplicitYearOpening: false, yearStartDate: null };
  }
  // Chỉ lấy bộ số dư đầu kỳ của năm sớm nhất trước targetYear để tránh cộng trùng nhiều năm
  const priorPeriods = allRows
    .map((r) => String(r.period || '').slice(0, 4))
    .filter((yr) => /^\d{4}$/.test(yr) && Number(yr) <= y);
  const chosenYear = priorPeriods.length > 0 ? priorPeriods[priorPeriods.length - 1] : String(allRows[0].period || '').slice(0, 4);
  return {
    rows: allRows.filter((r) => String(r.period || '').startsWith(`${chosenYear}-`)),
    hasExplicitYearOpening: false,
    yearStartDate: `${chosenYear}-01-01`,
  };
}

// ── 1. KỲ KẾ TOÁN & KHÓA SỔ ────────────────────────────────────────────────────

router.get('/api/finance/compliance/periods', async (req, res) => {
  try {
    const year = Math.max(2020, Math.min(2100, parseInt(String(req.query.year || new Date().getFullYear()), 10) || new Date().getFullYear()));
    const [periodRows, openingLock, snapCounts] = await Promise.all([
      dbAll(`SELECT * FROM fiscal_periods WHERE year = ? ORDER BY month ASC`, [year]),
      dbGet(`SELECT * FROM opening_balance_locks WHERE year = ? LIMIT 1`, [year]),
      dbAll(
        `SELECT period_key, COUNT(*) AS cnt FROM financial_report_snapshots WHERE year = ? GROUP BY period_key`,
        [year]
      ),
    ]);

    const periodMap = new Map(periodRows.map((r) => [Number(r.month), r]));
    const snapMap = new Map(snapCounts.map((s) => [s.period_key, Number(s.cnt) || 0]));

    const periods = [];
    for (let m = 1; m <= 12; m++) {
      const key = `${year}-${String(m).padStart(2, '0')}`;
      const existing = periodMap.get(m);
      periods.push({
        id: existing?.id || `FP-${key}`,
        year,
        month: m,
        periodKey: key,
        status: existing?.status || 'open',
        lockedBy: existing?.locked_by || null,
        lockedAt: existing?.locked_at || null,
        unlockedBy: existing?.unlocked_by || null,
        unlockedAt: existing?.unlocked_at || null,
        note: existing?.note || '',
        snapshotCount: snapMap.get(key) || 0,
      });
    }

    res.json({
      success: true,
      year,
      openingBalanceLock: {
        year,
        isLocked: Boolean(openingLock?.is_locked),
        lockedBy: openingLock?.locked_by || null,
        lockedAt: openingLock?.locked_at || null,
        note: openingLock?.note || '',
      },
      periods,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/finance/compliance/periods/lock', async (req, res) => {
  try {
    const year = parseInt(String(req.body?.year || ''), 10);
    const month = parseInt(String(req.body?.month || ''), 10);
    if (!year || !month || month < 1 || month > 12) {
      return res.status(400).json({ error: 'Năm hoặc tháng không hợp lệ' });
    }
    const periodKey = `${year}-${String(month).padStart(2, '0')}`;
    const userName = String(req.body?.userName || 'Kế toán trưởng').trim();
    const note = String(req.body?.note || `Chốt sổ & lưu snapshot BCTC kỳ ${String(month).padStart(2, '0')}/${year}`).trim();
    const nowIso = new Date().toISOString();

    await dbRun(
      `INSERT INTO fiscal_periods (id, year, month, period_key, status, locked_by, locked_at, note, updated_at)
       VALUES (?, ?, ?, ?, 'locked', ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(period_key) DO UPDATE SET
         status = 'locked',
         locked_by = excluded.locked_by,
         locked_at = excluded.locked_at,
         note = excluded.note,
         updated_at = CURRENT_TIMESTAMP`,
      [`FP-${periodKey}`, year, month, periodKey, userName, nowIso, note]
    );

    // Tự động lưu Snapshot Báo cáo tài chính khi khóa kỳ
    let snapshotId = null;
    try {
      const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
      const lastDay = new Date(year, month, 0).getDate();
      const endDate = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      const reportData = await computeFinancialReports(sqliteDb, { startDate, endDate, year, month });
      snapshotId = `SNAP-${periodKey}-${Date.now()}`;
      await dbRun(
        `INSERT INTO financial_report_snapshots (id, period_key, year, month, report_type, payload_json, created_by)
         VALUES (?, ?, ?, ?, 'ALL', ?, ?)`,
        [snapshotId, periodKey, year, month, JSON.stringify(reportData || {}), userName]
      );
    } catch (snapErr) {
      console.warn('[FiscalLock] Lỗi lưu snapshot BCTC:', snapErr?.message);
    }

    res.json({ success: true, periodKey, status: 'locked', snapshotId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/finance/compliance/periods/unlock', async (req, res) => {
  try {
    const year = parseInt(String(req.body?.year || ''), 10);
    const month = parseInt(String(req.body?.month || ''), 10);
    if (!year || !month || month < 1 || month > 12) {
      return res.status(400).json({ error: 'Năm hoặc tháng không hợp lệ' });
    }
    const periodKey = `${year}-${String(month).padStart(2, '0')}`;
    const userName = String(req.body?.userName || 'Giám đốc').trim();
    const note = String(req.body?.note || 'Mở khóa kỳ kế toán').trim();
    const nowIso = new Date().toISOString();

    await dbRun(
      `INSERT INTO fiscal_periods (id, year, month, period_key, status, unlocked_by, unlocked_at, note, updated_at)
       VALUES (?, ?, ?, ?, 'open', ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(period_key) DO UPDATE SET
         status = 'open',
         unlocked_by = excluded.unlocked_by,
         unlocked_at = excluded.unlocked_at,
         note = excluded.note,
         updated_at = CURRENT_TIMESTAMP`,
      [`FP-${periodKey}`, year, month, periodKey, userName, nowIso, note]
    );

    res.json({ success: true, periodKey, status: 'open' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/finance/compliance/opening-lock', async (req, res) => {
  try {
    const year = parseInt(String(req.body?.year || new Date().getFullYear()), 10);
    const isLocked = (req.body?.isLocked ?? req.body?.lock) ? 1 : 0;
    const userName = String(req.body?.userName || 'Kế toán trưởng').trim();
    const nowIso = new Date().toISOString();
    const note = String(req.body?.note || (isLocked ? `Khóa số dư đầu kỳ năm ${year}` : `Mở khóa số dư đầu kỳ năm ${year}`)).trim();

    await dbRun(
      `INSERT INTO opening_balance_locks (id, year, is_locked, locked_by, locked_at, note, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(year) DO UPDATE SET
         is_locked = excluded.is_locked,
         locked_by = excluded.locked_by,
         locked_at = excluded.locked_at,
         note = excluded.note,
         updated_at = CURRENT_TIMESTAMP`,
      [`OBL-${year}`, year, isLocked, userName, nowIso, note]
    );

    res.json({ success: true, year, isLocked: Boolean(isLocked) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/finance/compliance/snapshots', async (req, res) => {
  try {
    const year = parseInt(String(req.query.year || new Date().getFullYear()), 10);
    const rows = await dbAll(
      `SELECT id, period_key, year, month, report_type, created_by, created_at
       FROM financial_report_snapshots
       WHERE year = ?
       ORDER BY created_at DESC
       LIMIT 50`,
      [year]
    );
    res.json({ success: true, items: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/finance/compliance/anomalies', async (_req, res) => {
  try {
    const result = await runFinancialAnomaliesScan(sqliteDb);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Sổ cái tài khoản / Sổ quỹ tiền mặt S07-DN (TK 111) / Sổ tiền gửi ngân hàng S08-DN (TK 112)
router.get('/api/finance/compliance/ledgers', async (req, res) => {
  try {
    const forceSync = req.query.forceSync === '1' || req.query.forceSync === 'true';
    await ensureLedgersSynced(forceSync);
    const accountCode = String(req.query.accountCode || '111').trim();
    const today = new Date().toISOString().slice(0, 10);
    const yearStart = `${today.slice(0, 4)}-01-01`;
    const startDate = String(req.query.startDate || yearStart).trim();
    const endDate = String(req.query.endDate || today).trim();

    const startYear = parseInt(startDate.slice(0, 4), 10) || new Date().getFullYear();
    const [accounts, openingPack, entries, lines] = await Promise.all([
      dbAll(`SELECT code, name FROM accounting_chart_of_accounts ORDER BY code ASC`),
      getOpeningBalancesForYear(startYear),
      dbAll(`SELECT id, entry_date, entry_number, source_label, description, created_at FROM accounting_journal_entries ORDER BY entry_date ASC, created_at ASC`),
      dbAll(`SELECT id, entry_id, account_code, type, amount, description FROM accounting_journal_lines`),
    ]);
    const openingRows = openingPack.rows;
    const minRollDate = openingPack.hasExplicitYearOpening ? openingPack.yearStartDate : null;

    const accInfo = accounts.find((a) => a.code === accountCode);
    const linesByEntry = new Map();
    for (const l of lines) {
      const arr = linesByEntry.get(l.entry_id) || [];
      arr.push(l);
      linesByEntry.set(l.entry_id, arr);
    }

    // Xác định chiều số dư chuẩn theo đầu tài khoản (1xx, 2xx, 6xx, 8xx = Dư Nợ; còn lại = Dư Có)
    const isDebitNormal = ['1', '2', '6', '8'].includes(accountCode.charAt(0));

    let openingBalanceVnd = openingRows
      .filter((o) => String(o.account_code || '').startsWith(accountCode))
      .reduce((s, o) => {
        const d = Number(o.opening_debit) || 0;
        const c = Number(o.opening_credit) || 0;
        return s + (isDebitNormal ? d - c : c - d);
      }, 0);

    const rows = [];
    let totalDebitVnd = 0;
    let totalCreditVnd = 0;

    for (const entry of entries) {
      const eDate = String(entry.entry_date || '').slice(0, 10);
      const entryLines = linesByEntry.get(entry.id) || [];
      const matchingLines = entryLines.filter((l) => String(l.account_code || '').startsWith(accountCode));
      if (matchingLines.length === 0) continue;

      const debitSum = matchingLines.reduce((s, l) => s + (l.type === 'DEBIT' ? Number(l.amount) || 0 : 0), 0);
      const creditSum = matchingLines.reduce((s, l) => s + (l.type === 'CREDIT' ? Number(l.amount) || 0 : 0), 0);

      if (minRollDate && eDate && eDate < minRollDate) {
        continue;
      }
      if (eDate && eDate < startDate) {
        openingBalanceVnd += isDebitNormal ? debitSum - creditSum : creditSum - debitSum;
        continue;
      }
      if ((eDate && eDate > endDate) || (!eDate && startDate > yearStart)) {
        continue;
      }

      const counterCodes = Array.from(
        new Set(
          entryLines
            .filter((l) => !String(l.account_code || '').startsWith(accountCode))
            .map((l) => l.account_code)
            .filter(Boolean)
        )
      ).join(', ');

      const rawEntryDate = String(entry.entry_date || '').trim();
      const rawCreatedAt = String(entry.created_at || '').trim();
      const timeMatch = rawEntryDate.match(/[ T](\d{2}:\d{2}:\d{2})/) || rawCreatedAt.match(/[ T](\d{2}:\d{2}:\d{2})/);
      const postingTime = timeMatch ? timeMatch[1] : '08:30:00';

      totalDebitVnd += debitSum;
      totalCreditVnd += creditSum;
      rows.push({
        id: entry.id,
        postingDate: eDate || today,
        postingTime,
        voucherNo: entry.entry_number || entry.id,
        voucherType: entry.source_label || 'Kế toán',
        description: matchingLines[0]?.description || entry.description || '',
        accountCode,
        counterAccount: counterCodes || '—',
        debitVnd: Math.round(debitSum),
        creditVnd: Math.round(creditSum),
        runningBalanceVnd: 0,
      });
    }

    let running = Math.round(openingBalanceVnd);
    for (const r of rows) {
      running += isDebitNormal ? r.debitVnd - r.creditVnd : r.creditVnd - r.debitVnd;
      r.runningBalanceVnd = Math.round(running);
    }

    res.json({
      success: true,
      accountCode,
      accountName: accInfo?.name || (accountCode === '111' ? 'Tiền mặt' : accountCode === '112' ? 'Tiền gửi ngân hàng' : `Tài khoản ${accountCode}`),
      openingBalanceVnd: Math.round(openingBalanceVnd),
      totalDebitVnd: Math.round(totalDebitVnd),
      totalCreditVnd: Math.round(totalCreditVnd),
      closingBalanceVnd: Math.round(running),
      rows,
      accounts,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


router.get('/api/finance/compliance/reports', async (req, res) => {
  try {
    const forceSync = req.query.forceSync === '1' || req.query.forceSync === 'true';
    await ensureLedgersSynced(forceSync);
    const today = new Date().toISOString().slice(0, 10);
    const yearStart = `${today.slice(0, 4)}-01-01`;
    const startDate = String(req.query.startDate || yearStart).trim();
    const endDate = String(req.query.endDate || today).trim();
    const b01Mode = String(req.query.b01Mode || 'continuous');
    const taxMode = String(req.query.taxMode || 'booked');
    const explicitCitRate = req.query.citRate !== undefined && req.query.citRate !== '' ? Number(req.query.citRate) : null;

    const startYear = parseInt(startDate.slice(0, 4), 10) || new Date().getFullYear();
    const [accounts, openingPack, entries, lines, anomalyResult] = await Promise.all([
      dbAll(`SELECT code, name, level FROM accounting_chart_of_accounts ORDER BY code ASC`),
      getOpeningBalancesForYear(startYear),
      dbAll(`SELECT id, entry_number, entry_date, description FROM accounting_journal_entries ORDER BY entry_date DESC, created_at DESC`),
      dbAll(`SELECT id, entry_id, account_code, type, amount, description FROM accounting_journal_lines`),
      runFinancialAnomaliesScan(sqliteDb),
    ]);
    const openingRows = openingPack.rows;
    const minRollDate = openingPack.hasExplicitYearOpening ? openingPack.yearStartDate : null;

    const entryDateMap = new Map(entries.map((e) => [e.id, String(e.entry_date || '').slice(0, 10)]));
    const accMap = new Map();
    for (const a of accounts) {
      accMap.set(a.code, {
        accountCode: a.code,
        accountName: a.name,
        accountClass: a.code.charAt(0),
        openingDebit: 0,
        openingCredit: 0,
        periodDebit: 0,
        periodCredit: 0,
        closingDebit: 0,
        closingCredit: 0,
      });
    }

    const ensureAcc = (code) => {
      if (!accMap.has(code)) {
        accMap.set(code, {
          accountCode: code,
          accountName: `Tài khoản ${code}`,
          accountClass: code.charAt(0),
          openingDebit: 0,
          openingCredit: 0,
          periodDebit: 0,
          periodCredit: 0,
          closingDebit: 0,
          closingCredit: 0,
        });
      }
      return accMap.get(code);
    };

    for (const o of openingRows) {
      const row = ensureAcc(String(o.account_code || '').trim());
      row.openingDebit += Number(o.opening_debit) || 0;
      row.openingCredit += Number(o.opening_credit) || 0;
    }

    const linesByEntry = new Map();
    for (const l of lines) {
      const arr = linesByEntry.get(l.entry_id) || [];
      arr.push(l);
      linesByEntry.set(l.entry_id, arr);

      const eDate = entryDateMap.get(l.entry_id) || '';
      const code = String(l.account_code || '').trim();
      if (!code) continue;
      const row = ensureAcc(code);
      const amt = Number(l.amount) || 0;
      const isDebit = l.type === 'DEBIT';

      if (minRollDate && eDate && eDate < minRollDate) {
        continue;
      }
      if (eDate && eDate < startDate) {
        if (isDebit) row.openingDebit += amt;
        else row.openingCredit += amt;
      } else if (!eDate || (eDate >= startDate && eDate <= endDate)) {
        if (isDebit) row.periodDebit += amt;
        else row.periodCredit += amt;
      }
    }

    const trialBalance = Array.from(accMap.values())
      .sort((a, b) => a.accountCode.localeCompare(b.accountCode))
      .map((r) => {
        const netOpen = r.openingDebit - r.openingCredit;
        const openD = netOpen > 0 ? Math.round(netOpen) : 0;
        const openC = netOpen < 0 ? Math.round(-netOpen) : 0;
        const netClose = openD - openC + r.periodDebit - r.periodCredit;
        const closeD = netClose > 0 ? Math.round(netClose) : 0;
        const closeC = netClose < 0 ? Math.round(-netClose) : 0;
        return {
          ...r,
          openingDebit: openD,
          openingCredit: openC,
          periodDebit: Math.round(r.periodDebit),
          periodCredit: Math.round(r.periodCredit),
          closingDebit: closeD,
          closingCredit: closeC,
        };
      });

    const trialBalanceTotals = trialBalance.reduce(
      (acc, r) => ({
        openingDebit: acc.openingDebit + r.openingDebit,
        openingCredit: acc.openingCredit + r.openingCredit,
        periodDebit: acc.periodDebit + r.periodDebit,
        periodCredit: acc.periodCredit + r.periodCredit,
        closingDebit: acc.closingDebit + r.closingDebit,
        closingCredit: acc.closingCredit + r.closingCredit,
      }),
      { openingDebit: 0, openingCredit: 0, periodDebit: 0, periodCredit: 0, closingDebit: 0, closingCredit: 0 }
    );

    const sumPrefixOpen = (prefixes) =>
      trialBalance
        .filter((r) => prefixes.some((p) => r.accountCode.startsWith(p)))
        .reduce((s, r) => s + (r.openingDebit - r.openingCredit), 0);

    const sumPrefixClose = (prefixes) =>
      trialBalance
        .filter((r) => prefixes.some((p) => r.accountCode.startsWith(p)))
        .reduce((s, r) => s + (r.closingDebit - r.closingCredit), 0);

    const sumPrefixPeriod = (prefixes, side = 'credit_minus_debit') =>
      trialBalance
        .filter((r) => prefixes.some((p) => r.accountCode.startsWith(p)))
        .reduce(
          (s, r) =>
            s + (side === 'credit_minus_debit' ? r.periodCredit - r.periodDebit : r.periodDebit - r.periodCredit),
          0
        );

    // B01: Báo cáo tình hình tài chính đầy đủ chuẩn Thông tư 99/2025/TT-BTC (tách chuẩn lưỡng tính 131, 331, 333)
    const c111 = Math.max(0, sumPrefixClose(['111', '112']));
    const p111 = Math.max(0, sumPrefixOpen(['111', '112']));
    const c112 = Math.max(0, sumPrefixClose(['113', '1281']));
    const p112 = Math.max(0, sumPrefixOpen(['113', '1281']));
    const c110 = c111 + c112;
    const p110 = p111 + p112;

    const c121 = Math.max(0, sumPrefixClose(['121']));
    const p121 = Math.max(0, sumPrefixOpen(['121']));
    const c122 = -Math.max(0, -sumPrefixClose(['2291']));
    const p122 = -Math.max(0, -sumPrefixOpen(['2291']));
    const c123 = Math.max(0, sumPrefixClose(['128']) - sumPrefixClose(['1281']));
    const p123 = Math.max(0, sumPrefixOpen(['128']) - sumPrefixOpen(['1281']));
    const c120 = Math.max(0, c121 + c122 + c123);
    const p120 = Math.max(0, p121 + p122 + p123);

    const close131 = sumPrefixClose(['131']);
    const open131 = sumPrefixOpen(['131']);
    const close331 = sumPrefixClose(['331']); // > 0 là Trả trước cho NCC (Mã 132)
    const open331 = sumPrefixOpen(['331']);
    const close333 = sumPrefixClose(['333']); // > 0 là Thuế nộp thừa (Mã 153)
    const open333 = sumPrefixOpen(['333']);

    const c131 = Math.max(0, close131);
    const p131 = Math.max(0, open131);
    const c132 = Math.max(0, close331);
    const p132 = Math.max(0, open331);
    const c133 = Math.max(0, sumPrefixClose(['1361']));
    const p133 = Math.max(0, sumPrefixOpen(['1361']));
    const c135 = Math.max(0, sumPrefixClose(['1288']));
    const p135 = Math.max(0, sumPrefixOpen(['1288']));
    const c136 = Math.max(0, sumPrefixClose(['138', '141']) + (sumPrefixClose(['136']) - c133));
    const p136 = Math.max(0, sumPrefixOpen(['138', '141']) + (sumPrefixOpen(['136']) - p133));
    const c137 = -Math.max(0, -sumPrefixClose(['2293']));
    const p137 = -Math.max(0, -sumPrefixOpen(['2293']));
    const c130 = Math.max(0, c131 + c132 + c133 + c135 + c136 + c137);
    const p130 = Math.max(0, p131 + p132 + p133 + p135 + p136 + p137);

    const c141 = Math.max(0, sumPrefixClose(['151', '152', '153', '154', '155', '156', '157']));
    const p141 = Math.max(0, sumPrefixOpen(['151', '152', '153', '154', '155', '156', '157']));
    const c149 = -Math.max(0, -sumPrefixClose(['2294']));
    const p149 = -Math.max(0, -sumPrefixOpen(['2294']));
    const c140 = Math.max(0, c141 + c149);
    const p140 = Math.max(0, p141 + p149);

    const c151 = Math.max(0, sumPrefixClose(['242']));
    const p151 = Math.max(0, sumPrefixOpen(['242']));
    const c152 = Math.max(0, sumPrefixClose(['133']));
    const p152 = Math.max(0, sumPrefixOpen(['133']));
    const c153 = Math.max(0, close333);
    const p153 = Math.max(0, open333);
    const c155 = Math.max(0, sumPrefixClose(['171']));
    const p155 = Math.max(0, sumPrefixOpen(['171']));
    const c150 = c151 + c152 + c153 + c155;
    const p150 = p151 + p152 + p153 + p155;

    const c100 = c110 + c120 + c130 + c140 + c150;
    const p100 = p110 + p120 + p130 + p140 + p150;

    // B. TÀI SẢN DÀI HẠN
    const c222 = Math.max(0, sumPrefixClose(['211']));
    const p222 = Math.max(0, sumPrefixOpen(['211']));
    const c223 = -Math.max(0, -sumPrefixClose(['2141']));
    const p223 = -Math.max(0, -sumPrefixOpen(['2141']));
    const c221 = c222 + c223;
    const p221 = p222 + p223;

    const c225 = Math.max(0, sumPrefixClose(['212']));
    const p225 = Math.max(0, sumPrefixOpen(['212']));
    const c226 = -Math.max(0, -sumPrefixClose(['2142']));
    const p226 = -Math.max(0, -sumPrefixOpen(['2142']));
    const c224 = c225 + c226;
    const p224 = p225 + p226;

    const c228 = Math.max(0, sumPrefixClose(['213']));
    const p228 = Math.max(0, sumPrefixOpen(['213']));
    const c229 = -Math.max(0, -sumPrefixClose(['2143']));
    const p229 = -Math.max(0, -sumPrefixOpen(['2143']));
    const c227 = c228 + c229;
    const p227 = p228 + p229;

    // Nếu 214 hạch toán ở cấp cha (214) không tách 2141/2142/2143
    const extra214Close = sumPrefixClose(['214']) - sumPrefixClose(['2141', '2142', '2143']);
    const extra214Open = sumPrefixOpen(['214']) - sumPrefixOpen(['2141', '2142', '2143']);
    const c220 = c221 + c224 + c227 + extra214Close;
    const p220 = p221 + p224 + p227 + extra214Open;

    const c231 = Math.max(0, sumPrefixClose(['217']));
    const p231 = Math.max(0, sumPrefixOpen(['217']));
    const c232 = -Math.max(0, -sumPrefixClose(['2147']));
    const p232 = -Math.max(0, -sumPrefixOpen(['2147']));
    const c230 = c231 + c232;
    const p230 = p231 + p232;

    const c242 = Math.max(0, sumPrefixClose(['241']));
    const p242 = Math.max(0, sumPrefixOpen(['241']));
    const c240 = c242;
    const p240 = p242;

    const c251 = Math.max(0, sumPrefixClose(['221']));
    const p251 = Math.max(0, sumPrefixOpen(['221']));
    const c252 = Math.max(0, sumPrefixClose(['222']));
    const p252 = Math.max(0, sumPrefixOpen(['222']));
    const c253 = Math.max(0, sumPrefixClose(['228']));
    const p253 = Math.max(0, sumPrefixOpen(['228']));
    const c254 = -Math.max(0, -sumPrefixClose(['2292']));
    const p254 = -Math.max(0, -sumPrefixOpen(['2292']));
    const c250 = Math.max(0, c251 + c252 + c253 + c254);
    const p250 = Math.max(0, p251 + p252 + p253 + p254);

    const c262 = Math.max(0, sumPrefixClose(['243']));
    const p262 = Math.max(0, sumPrefixOpen(['243']));
    const c260 = c262;
    const p260 = p262;

    const c200 = Math.max(0, c220 + c230 + c240 + c250 + c260);
    const p200 = Math.max(0, p220 + p230 + p240 + p250 + p260);
    const c270 = c100 + c200;
    const p270 = p100 + p200;

    // C. NỢ PHẢI TRẢ
    const c311 = Math.max(0, -close331);
    const p311 = Math.max(0, -open331);
    const c312 = Math.max(0, -close131);
    const p312 = Math.max(0, -open131);
    const c313 = Math.max(0, -close333);
    const p313 = Math.max(0, -open333);
    const c314 = Math.max(0, -sumPrefixClose(['334']));
    const p314 = Math.max(0, -sumPrefixOpen(['334']));
    const c315 = Math.max(0, -sumPrefixClose(['335']));
    const p315 = Math.max(0, -sumPrefixOpen(['335']));
    const c318 = Math.max(0, -sumPrefixClose(['3387']));
    const p318 = Math.max(0, -sumPrefixOpen(['3387']));
    const c319 = Math.max(0, -sumPrefixClose(['336', '338']) - c318);
    const p319 = Math.max(0, -sumPrefixOpen(['336', '338']) - p318);
    const c320 = Math.max(0, -sumPrefixClose(['341']));
    const p320 = Math.max(0, -sumPrefixOpen(['341']));
    const c321 = Math.max(0, -sumPrefixClose(['352']));
    const p321 = Math.max(0, -sumPrefixOpen(['352']));
    const c322 = Math.max(0, -sumPrefixClose(['353']));
    const p322 = Math.max(0, -sumPrefixOpen(['353']));
    const c310 = c311 + c312 + c313 + c314 + c315 + c318 + c319 + c320 + c321 + c322;
    const p310 = p311 + p312 + p313 + p314 + p315 + p318 + p319 + p320 + p321 + p322;
    const c330 = 0;
    const p330 = 0;
    const c300 = c310 + c330;
    const p300 = p310 + p330;

    // Lợi nhuận giữ lại chưa kết chuyển (toàn bộ đầu 5, 7 trừ toàn bộ đầu 6, 8 để khớp 100% với B02 & cân đối 270 = 440)
    const revPeriod = sumPrefixPeriod(['5', '7'], 'credit_minus_debit');
    const expPeriod = sumPrefixPeriod(['6', '8'], 'debit_minus_credit');
    const unclosedProfit = Math.round(revPeriod - expPeriod);

    const c411 = Math.max(0, -sumPrefixClose(['411']));
    const p411 = Math.max(0, -sumPrefixOpen(['411']));
    const c412 = -sumPrefixClose(['4112']);
    const p412 = -sumPrefixOpen(['4112']);
    const c418 = Math.max(0, -sumPrefixClose(['418']));
    const p418 = Math.max(0, -sumPrefixOpen(['418']));
    const c421 = -sumPrefixClose(['421']) + unclosedProfit;
    const p421 = -sumPrefixOpen(['421']);
    const c410 = c411 + c418 + c421;
    const p410 = p411 + p418 + p421;
    const c400 = c410;
    const p400 = p410;
    const c440 = c300 + c400;
    const p440 = p300 + p400;

    const b01 = [
      { code: '100', name: b01Mode === 'non_continuous' ? 'A. TÀI SẢN NGẮN HẠN (Cơ sở không liên tục)' : 'A. TÀI SẢN NGẮN HẠN', currentValue: c100, previousValue: p100, isBold: true, isSection: true },
      { code: '110', name: 'I. Tiền và các khoản tương đương tiền', currentValue: c110, previousValue: p110, isBold: true, indentLevel: 1, accountCodes: ['111', '112', '113'] },
      { code: '111', name: '1. Tiền', currentValue: c111, previousValue: p111, indentLevel: 2, accountCodes: ['111', '112'] },
      { code: '112', name: '2. Các khoản tương đương tiền', currentValue: c112, previousValue: p112, indentLevel: 2, accountCodes: ['113', '1281'] },
      { code: '120', name: 'II. Đầu tư tài chính ngắn hạn', currentValue: c120, previousValue: p120, isBold: true, indentLevel: 1, accountCodes: ['121', '128'] },
      { code: '121', name: '1. Chứng khoán kinh doanh', currentValue: c121, previousValue: p121, indentLevel: 2, accountCodes: ['121'] },
      { code: '122', name: '2. Dự phòng giảm giá chứng khoán kinh doanh (*)', currentValue: c122, previousValue: p122, indentLevel: 2, accountCodes: ['2291'] },
      { code: '123', name: '3. Đầu tư nắm giữ đến ngày đáo hạn', currentValue: c123, previousValue: p123, indentLevel: 2, accountCodes: ['128'] },
      { code: '130', name: 'III. Các khoản phải thu ngắn hạn', currentValue: c130, previousValue: p130, isBold: true, indentLevel: 1, accountCodes: ['131', '136', '138', '141', '331'] },
      { code: '131', name: '1. Phải thu ngắn hạn của khách hàng', currentValue: c131, previousValue: p131, indentLevel: 2, accountCodes: ['131'] },
      { code: '132', name: '2. Trả trước cho người bán ngắn hạn', currentValue: c132, previousValue: p132, indentLevel: 2, accountCodes: ['331'] },
      { code: '133', name: '3. Phải thu nội bộ ngắn hạn', currentValue: c133, previousValue: p133, indentLevel: 2, accountCodes: ['1361'] },
      { code: '134', name: '4. Phải thu theo tiến độ kế hoạch hợp đồng xây dựng', currentValue: 0, previousValue: 0, indentLevel: 2, accountCodes: ['337'] },
      { code: '135', name: '5. Phải thu về cho vay ngắn hạn', currentValue: c135, previousValue: p135, indentLevel: 2, accountCodes: ['1288'] },
      { code: '136', name: '6. Phải thu ngắn hạn khác (Tạm ứng, phải thu khác)', currentValue: c136, previousValue: p136, indentLevel: 2, accountCodes: ['138', '141'] },
      { code: '137', name: '7. Dự phòng phải thu ngắn hạn khó đòi (*)', currentValue: c137, previousValue: p137, indentLevel: 2, accountCodes: ['2293'] },
      { code: '139', name: '8. Tài sản thiếu chờ xử lý', currentValue: 0, previousValue: 0, indentLevel: 2, accountCodes: ['1381'] },
      { code: '140', name: 'IV. Hàng tồn kho', currentValue: c140, previousValue: p140, isBold: true, indentLevel: 1, accountCodes: ['151', '152', '153', '154', '155', '156', '157'] },
      { code: '141', name: '1. Hàng tồn kho', currentValue: c141, previousValue: p141, indentLevel: 2, accountCodes: ['151', '152', '153', '154', '155', '156', '157'] },
      { code: '149', name: '2. Dự phòng giảm giá hàng tồn kho (*)', currentValue: c149, previousValue: p149, indentLevel: 2, accountCodes: ['2294'] },
      { code: '150', name: 'V. Tài sản ngắn hạn khác', currentValue: c150, previousValue: p150, isBold: true, indentLevel: 1, accountCodes: ['133', '242', '333'] },
      { code: '151', name: '1. Chi phí trả trước ngắn hạn', currentValue: c151, previousValue: p151, indentLevel: 2, accountCodes: ['242'] },
      { code: '152', name: '2. Thuế GTGT được khấu trừ', currentValue: c152, previousValue: p152, indentLevel: 2, accountCodes: ['133'] },
      { code: '153', name: '3. Thuế và các khoản khác phải thu Nhà nước', currentValue: c153, previousValue: p153, indentLevel: 2, accountCodes: ['333'] },
      { code: '154', name: '4. Giao dịch mua bán lại trái phiếu Chính phủ', currentValue: 0, previousValue: 0, indentLevel: 2, accountCodes: ['171'] },
      { code: '155', name: '5. Tài sản ngắn hạn khác', currentValue: c155, previousValue: p155, indentLevel: 2 },

      { code: '200', name: 'B. TÀI SẢN DÀI HẠN', currentValue: c200, previousValue: p200, isBold: true, isSection: true },
      { code: '210', name: 'I. Các khoản phải thu dài hạn', currentValue: 0, previousValue: 0, isBold: true, indentLevel: 1 },
      { code: '211', name: '1. Phải thu dài hạn của khách hàng', currentValue: 0, previousValue: 0, indentLevel: 2 },
      { code: '212', name: '2. Trả trước cho người bán dài hạn', currentValue: 0, previousValue: 0, indentLevel: 2 },
      { code: '213', name: '3. Vốn kinh doanh ở đơn vị trực thuộc', currentValue: 0, previousValue: 0, indentLevel: 2 },
      { code: '214', name: '4. Phải thu nội bộ dài hạn', currentValue: 0, previousValue: 0, indentLevel: 2 },
      { code: '215', name: '5. Phải thu về cho vay dài hạn', currentValue: 0, previousValue: 0, indentLevel: 2 },
      { code: '216', name: '6. Phải thu dài hạn khác', currentValue: 0, previousValue: 0, indentLevel: 2 },
      { code: '220', name: 'II. Tài sản cố định', currentValue: c220, previousValue: p220, isBold: true, indentLevel: 1, accountCodes: ['211', '212', '213', '214'] },
      { code: '221', name: '1. Tài sản cố định hữu hình', currentValue: c221 + extra214Close, previousValue: p221 + extra214Open, indentLevel: 2, accountCodes: ['211', '2141', '214'] },
      { code: '222', name: '- Nguyên giá', currentValue: c222, previousValue: p222, indentLevel: 3, accountCodes: ['211'] },
      { code: '223', name: '- Giá trị hao mòn luỹ kế (*)', currentValue: c223 + extra214Close, previousValue: p223 + extra214Open, indentLevel: 3, accountCodes: ['2141', '214'] },
      { code: '224', name: '2. Tài sản cố định thuê tài chính', currentValue: c224, previousValue: p224, indentLevel: 2, accountCodes: ['212', '2142'] },
      { code: '225', name: '- Nguyên giá', currentValue: c225, previousValue: p225, indentLevel: 3, accountCodes: ['212'] },
      { code: '226', name: '- Giá trị hao mòn luỹ kế (*)', currentValue: c226, previousValue: p226, indentLevel: 3, accountCodes: ['2142'] },
      { code: '227', name: '3. Tài sản cố định vô hình', currentValue: c227, previousValue: p227, indentLevel: 2, accountCodes: ['213', '2143'] },
      { code: '228', name: '- Nguyên giá', currentValue: c228, previousValue: p228, indentLevel: 3, accountCodes: ['213'] },
      { code: '229', name: '- Giá trị hao mòn luỹ kế (*)', currentValue: c229, previousValue: p229, indentLevel: 3, accountCodes: ['2143'] },
      { code: '230', name: 'III. Tài sản sinh học dài hạn / Bất động sản đầu tư', currentValue: c230, previousValue: p230, isBold: true, indentLevel: 1, accountCodes: ['217', '2147'] },
      { code: '231', name: '- Nguyên giá', currentValue: c231, previousValue: p231, indentLevel: 2, accountCodes: ['217'] },
      { code: '232', name: '- Giá trị hao mòn luỹ kế (*)', currentValue: c232, previousValue: p232, indentLevel: 2, accountCodes: ['2147'] },
      { code: '240', name: 'IV. Tài sản dở dang dài hạn', currentValue: c240, previousValue: p240, isBold: true, indentLevel: 1, accountCodes: ['241'] },
      { code: '241', name: '1. Chi phí sản xuất, kinh doanh dở dang dài hạn', currentValue: 0, previousValue: 0, indentLevel: 2 },
      { code: '242', name: '2. Chi phí xây dựng cơ bản dở dang', currentValue: c242, previousValue: p242, indentLevel: 2, accountCodes: ['241'] },
      { code: '250', name: 'V. Đầu tư tài chính dài hạn', currentValue: c250, previousValue: p250, isBold: true, indentLevel: 1, accountCodes: ['221', '222', '228', '2292'] },
      { code: '251', name: '1. Đầu tư vào công ty con', currentValue: c251, previousValue: p251, indentLevel: 2, accountCodes: ['221'] },
      { code: '252', name: '2. Đầu tư vào công ty liên doanh, liên kết', currentValue: c252, previousValue: p252, indentLevel: 2, accountCodes: ['222'] },
      { code: '253', name: '3. Đầu tư góp vốn vào đơn vị khác', currentValue: c253, previousValue: p253, indentLevel: 2, accountCodes: ['228'] },
      { code: '254', name: '4. Dự phòng đầu tư tài chính dài hạn (*)', currentValue: c254, previousValue: p254, indentLevel: 2, accountCodes: ['2292'] },
      { code: '260', name: 'VI. Tài sản dài hạn khác', currentValue: c260, previousValue: p260, isBold: true, indentLevel: 1, accountCodes: ['243'] },
      { code: '261', name: '1. Chi phí trả trước dài hạn', currentValue: 0, previousValue: 0, indentLevel: 2 },
      { code: '262', name: '2. Tài sản thuế thu nhập hoãn lại', currentValue: c262, previousValue: p262, indentLevel: 2, accountCodes: ['243'] },
      { code: '270', name: 'TỔNG CỘNG TÀI SẢN (270 = 100 + 200)', currentValue: c270, previousValue: p270, isBold: true, isSection: true },

      { code: '300', name: 'C. NỢ PHẢI TRẢ', currentValue: c300, previousValue: p300, isBold: true, isSection: true },
      { code: '310', name: 'I. Nợ ngắn hạn', currentValue: c310, previousValue: p310, isBold: true, indentLevel: 1, accountCodes: ['331', '131', '333', '334', '335', '338', '341'] },
      { code: '311', name: '1. Phải trả người bán ngắn hạn', currentValue: c311, previousValue: p311, indentLevel: 2, accountCodes: ['331'] },
      { code: '312', name: '2. Người mua trả tiền trước ngắn hạn', currentValue: c312, previousValue: p312, indentLevel: 2, accountCodes: ['131'] },
      { code: '313', name: '3. Thuế và các khoản phải nộp Nhà nước', currentValue: c313, previousValue: p313, indentLevel: 2, accountCodes: ['333'] },
      { code: '314', name: '4. Phải trả người lao động', currentValue: c314, previousValue: p314, indentLevel: 2, accountCodes: ['334'] },
      { code: '315', name: '5. Chi phí phải trả ngắn hạn', currentValue: c315, previousValue: p315, indentLevel: 2, accountCodes: ['335'] },
      { code: '318', name: '6. Doanh thu chưa thực hiện ngắn hạn', currentValue: c318, previousValue: p318, indentLevel: 2, accountCodes: ['3387'] },
      { code: '319', name: '7. Phải trả ngắn hạn khác', currentValue: c319, previousValue: p319, indentLevel: 2, accountCodes: ['336', '338'] },
      { code: '320', name: '8. Vay và nợ thuê tài chính ngắn hạn', currentValue: c320, previousValue: p320, indentLevel: 2, accountCodes: ['341'] },
      { code: '321', name: '9. Dự phòng phải trả ngắn hạn', currentValue: c321, previousValue: p321, indentLevel: 2, accountCodes: ['352'] },
      { code: '322', name: '10. Quỹ khen thưởng, phúc lợi', currentValue: c322, previousValue: p322, indentLevel: 2, accountCodes: ['353'] },
      { code: '330', name: 'II. Nợ dài hạn', currentValue: c330, previousValue: p330, isBold: true, indentLevel: 1 },
      { code: '338', name: '1. Vay và nợ thuê tài chính dài hạn', currentValue: 0, previousValue: 0, indentLevel: 2 },

      { code: '400', name: 'D. VỐN CHỦ SỞ HỮU', currentValue: c400, previousValue: p400, isBold: true, isSection: true },
      { code: '410', name: 'I. Vốn chủ sở hữu', currentValue: c410, previousValue: p410, isBold: true, indentLevel: 1 },
      { code: '411', name: '1. Vốn góp của chủ sở hữu', currentValue: c411, previousValue: p411, indentLevel: 2, accountCodes: ['411'] },
      { code: '412', name: '2. Thặng dư vốn cổ phần', currentValue: c412, previousValue: p412, indentLevel: 2, accountCodes: ['4112'] },
      { code: '418', name: '3. Quỹ đầu tư phát triển', currentValue: c418, previousValue: p418, indentLevel: 2, accountCodes: ['418'] },
      { code: '421', name: '4. Lợi nhuận sau thuế chưa phân phối', currentValue: c421, previousValue: p421, indentLevel: 2, accountCodes: ['421'] },
      { code: '440', name: 'TỔNG CỘNG NGUỒN VỐN (440 = 300 + 400)', currentValue: c440, previousValue: p440, isBold: true, isSection: true },
    ];

    // B02: Kết quả hoạt động kinh doanh
    const r01 = Math.round(sumPrefixPeriod(['511'], 'credit_minus_debit'));
    const r02 = Math.round(sumPrefixPeriod(['521'], 'debit_minus_credit'));
    const r10 = r01 - r02;
    const r11 = Math.round(sumPrefixPeriod(['632'], 'debit_minus_credit'));
    const r20 = r10 - r11;
    const r21 = Math.round(sumPrefixPeriod(['515'], 'credit_minus_debit'));
    const r22 = Math.round(sumPrefixPeriod(['635'], 'debit_minus_credit'));
    const r25 = Math.round(sumPrefixPeriod(['641'], 'debit_minus_credit'));
    const r26 = Math.round(sumPrefixPeriod(['642'], 'debit_minus_credit'));
    const r30 = r20 + r21 - r22 - r25 - r26;
    const r31 = Math.round(sumPrefixPeriod(['711'], 'credit_minus_debit'));
    const r32 = Math.round(sumPrefixPeriod(['811'], 'debit_minus_credit'));
    const r40 = r31 - r32;
    const r50 = r30 + r40;
    const annualNetRevenue = Math.max(0, r10);
    const citRate =
      explicitCitRate && explicitCitRate > 0
        ? explicitCitRate
        : annualNetRevenue <= 3_000_000_000
          ? 15
          : annualNetRevenue <= 50_000_000_000
            ? 17
            : 20;
    const bookedTax = Math.round(sumPrefixPeriod(['821'], 'debit_minus_credit'));
    const r51 = taxMode === 'estimated' ? (r50 > 0 ? Math.round((r50 * citRate) / 100) : 0) : bookedTax;
    const r60 = r50 - r51;

    const b02 = [
      { code: '01', name: '1. Doanh thu bán hàng và cung cấp dịch vụ', currentValue: r01, previousValue: 0, accountCodes: ['511'] },
      { code: '02', name: '2. Các khoản giảm trừ doanh thu', currentValue: r02, previousValue: 0, accountCodes: ['521'] },
      { code: '10', name: '3. Doanh thu thuần về bán hàng và cung cấp dịch vụ', currentValue: r10, previousValue: 0, isBold: true },
      { code: '11', name: '4. Giá vốn hàng bán', currentValue: r11, previousValue: 0, accountCodes: ['632'] },
      { code: '20', name: '5. Lợi nhuận gộp về bán hàng và cung cấp dịch vụ', currentValue: r20, previousValue: 0, isBold: true },
      { code: '21', name: '6. Doanh thu hoạt động tài chính', currentValue: r21, previousValue: 0, accountCodes: ['515'] },
      { code: '22', name: '7. Chi phí tài chính', currentValue: r22, previousValue: 0, accountCodes: ['635'] },
      { code: '25', name: '8. Chi phí bán hàng', currentValue: r25, previousValue: 0, accountCodes: ['641'] },
      { code: '26', name: '9. Chi phí quản lý doanh nghiệp', currentValue: r26, previousValue: 0, accountCodes: ['642'] },
      { code: '30', name: '10. Lợi nhuận thuần từ hoạt động kinh doanh', currentValue: r30, previousValue: 0, isBold: true },
      { code: '31', name: '11. Thu nhập khác', currentValue: r31, previousValue: 0, accountCodes: ['711'] },
      { code: '32', name: '12. Chi phí khác', currentValue: r32, previousValue: 0, accountCodes: ['811'] },
      { code: '40', name: '13. Lợi nhuận khác', currentValue: r40, previousValue: 0 },
      { code: '50', name: '14. Tổng lợi nhuận kế toán trước thuế', currentValue: r50, previousValue: 0, isBold: true },
      { code: '51', name: `15. Chi phí thuế TNDN (${taxMode === 'estimated' ? `Tạm tính ${citRate}%` : 'TK 821'})`, currentValue: r51, previousValue: 0, accountCodes: ['821'] },
      { code: '60', name: '16. Lợi nhuận sau thuế thu nhập doanh nghiệp', currentValue: r60, previousValue: 0, isBold: true },
    ];

    // B03: Báo cáo lưu chuyển tiền tệ chuẩn Mẫu B03-DN (Phụ lục IV TT 99/2025/TT-BTC)
    const cashOpen = Math.round(sumPrefixOpen(['111', '112', '113', '1281']));
    let cash01 = 0, cash02 = 0, cash03 = 0, cash04 = 0, cash05 = 0, cash06 = 0, cash07 = 0;
    let cash21 = 0, cash22 = 0, cash23 = 0, cash24 = 0, cash25 = 0, cash26 = 0, cash27 = 0;
    let cash31 = 0, cash32 = 0, cash33 = 0, cash34 = 0, cash35 = 0, cash36 = 0;

    for (const e of entries) {
      const d = String(e.entry_date || '').slice(0, 10);
      if (d && (d < startDate || d > endDate)) continue;
      const eLines = linesByEntry.get(e.id) || [];
      const cashLines = eLines.filter((l) => ['111', '112', '113', '1281'].some((p) => String(l.account_code || '').startsWith(p)));
      if (cashLines.length === 0) continue;
      const otherCodes = eLines
        .filter((l) => !['111', '112', '113', '1281'].some((p) => String(l.account_code || '').startsWith(p)))
        .map((l) => String(l.account_code || ''));
      const cashIn = cashLines.reduce((s, l) => s + (l.type === 'DEBIT' ? Number(l.amount) || 0 : 0), 0);
      const cashOut = cashLines.reduce((s, l) => s + (l.type === 'CREDIT' ? Number(l.amount) || 0 : 0), 0);

      if (cashIn > 0) {
        if (otherCodes.some((c) => c.startsWith('131') || c.startsWith('511'))) cash01 += cashIn;
        else if (otherCodes.some((c) => c.startsWith('411'))) cash31 += cashIn;
        else if (otherCodes.some((c) => c.startsWith('341'))) cash33 += cashIn;
        else if (otherCodes.some((c) => c.startsWith('211') || c.startsWith('213') || c.startsWith('711'))) cash22 += cashIn;
        else if (otherCodes.some((c) => c.startsWith('128'))) cash24 += cashIn;
        else if (otherCodes.some((c) => c.startsWith('221') || c.startsWith('222') || c.startsWith('228'))) cash26 += cashIn;
        else if (otherCodes.some((c) => c.startsWith('515'))) cash27 += cashIn;
        else cash06 += cashIn;
      }
      if (cashOut > 0) {
        if (otherCodes.some((c) => c.startsWith('331') || c.startsWith('15') || c.startsWith('62') || c.startsWith('632') || c.startsWith('64'))) cash02 += cashOut;
        else if (otherCodes.some((c) => c.startsWith('334'))) cash03 += cashOut;
        else if (otherCodes.some((c) => c.startsWith('635') || c.startsWith('335'))) cash04 += cashOut;
        else if (otherCodes.some((c) => c.startsWith('3334'))) cash05 += cashOut;
        else if (otherCodes.some((c) => c.startsWith('211') || c.startsWith('213') || c.startsWith('241'))) cash21 += cashOut;
        else if (otherCodes.some((c) => c.startsWith('128'))) cash23 += cashOut;
        else if (otherCodes.some((c) => c.startsWith('221') || c.startsWith('222') || c.startsWith('228'))) cash25 += cashOut;
        else if (otherCodes.some((c) => c.startsWith('411') || c.startsWith('419'))) cash32 += cashOut;
        else if (otherCodes.some((c) => c.startsWith('3412'))) cash35 += cashOut;
        else if (otherCodes.some((c) => c.startsWith('341'))) cash34 += cashOut;
        else if (otherCodes.some((c) => c.startsWith('332') || c.startsWith('421'))) cash36 += cashOut;
        else cash07 += cashOut;
      }
    }

    const r = (v) => Math.round(v);
    const netOpDirect = r(cash01 - cash02 - cash03 - cash04 - cash05 + cash06 - cash07);
    const netInvestDirect = r(-cash21 + cash22 - cash23 + cash24 - cash25 + cash26 + cash27);
    const netFinDirect = r(cash31 - cash32 + cash33 - cash34 - cash35 - cash36);
    const netCashDirect = r(netOpDirect + netInvestDirect + netFinDirect);

    const b03Direct = [
      { code: 'I', name: 'I. Lưu chuyển tiền từ hoạt động kinh doanh', currentValue: netOpDirect, previousValue: 0, isBold: true, isSection: true },
      { code: '01', name: '1. Tiền thu từ bán hàng, cung cấp dịch vụ và doanh thu khác', currentValue: r(cash01), previousValue: 0, indentLevel: 1, accountCodes: ['111', '112', '131', '511'] },
      { code: '02', name: '2. Tiền chi trả cho người cung cấp hàng hóa và dịch vụ', currentValue: -r(cash02), previousValue: 0, indentLevel: 1, accountCodes: ['111', '112', '331', '152'] },
      { code: '03', name: '3. Tiền chi trả cho người lao động', currentValue: -r(cash03), previousValue: 0, indentLevel: 1, accountCodes: ['334'] },
      { code: '04', name: '4. Chi phí đi vay đã trả', currentValue: -r(cash04), previousValue: 0, indentLevel: 1, accountCodes: ['635', '335'] },
      { code: '05', name: '5. Thuế thu nhập doanh nghiệp đã nộp', currentValue: -r(cash05), previousValue: 0, indentLevel: 1, accountCodes: ['3334'] },
      { code: '06', name: '6. Tiền thu khác từ hoạt động kinh doanh', currentValue: r(cash06), previousValue: 0, indentLevel: 1 },
      { code: '07', name: '7. Tiền chi khác cho hoạt động kinh doanh', currentValue: -r(cash07), previousValue: 0, indentLevel: 1 },
      { code: '20', name: 'Lưu chuyển tiền thuần từ hoạt động kinh doanh', currentValue: netOpDirect, previousValue: 0, isBold: true },
      { code: 'II', name: 'II. Lưu chuyển tiền từ hoạt động đầu tư', currentValue: netInvestDirect, previousValue: 0, isBold: true, isSection: true },
      { code: '21', name: '1. Tiền chi để mua sắm, xây dựng TSCĐ và các tài sản dài hạn khác', currentValue: -r(cash21), previousValue: 0, indentLevel: 1, accountCodes: ['211', '213', '241'] },
      { code: '22', name: '2. Tiền thu từ thanh lý, nhượng bán TSCĐ và các tài sản dài hạn khác', currentValue: r(cash22), previousValue: 0, indentLevel: 1, accountCodes: ['211', '711'] },
      { code: '23', name: '3. Tiền chi cho vay, mua các công cụ nợ của đơn vị khác', currentValue: -r(cash23), previousValue: 0, indentLevel: 1, accountCodes: ['128'] },
      { code: '24', name: '4. Tiền thu hồi cho vay, bán lại các công cụ nợ của đơn vị khác', currentValue: r(cash24), previousValue: 0, indentLevel: 1, accountCodes: ['128'] },
      { code: '25', name: '5. Tiền chi đầu tư góp vốn vào đơn vị khác', currentValue: -r(cash25), previousValue: 0, indentLevel: 1, accountCodes: ['221', '222', '228'] },
      { code: '26', name: '6. Tiền thu hồi đầu tư góp vốn vào đơn vị khác', currentValue: r(cash26), previousValue: 0, indentLevel: 1, accountCodes: ['221', '222', '228'] },
      { code: '27', name: '7. Tiền thu lãi cho vay, cổ tức và lợi nhuận được chia', currentValue: r(cash27), previousValue: 0, indentLevel: 1, accountCodes: ['515'] },
      { code: '30', name: 'Lưu chuyển tiền thuần từ hoạt động đầu tư', currentValue: netInvestDirect, previousValue: 0, isBold: true },
      { code: 'III', name: 'III. Lưu chuyển tiền từ hoạt động tài chính', currentValue: netFinDirect, previousValue: 0, isBold: true, isSection: true },
      { code: '31', name: '1. Tiền thu từ phát hành cổ phiếu, nhận vốn góp của chủ sở hữu', currentValue: r(cash31), previousValue: 0, indentLevel: 1, accountCodes: ['411'] },
      { code: '32', name: '2. Tiền trả lại vốn góp cho các chủ sở hữu, mua lại cổ phiếu đã phát hành', currentValue: -r(cash32), previousValue: 0, indentLevel: 1, accountCodes: ['411', '419'] },
      { code: '33', name: '3. Tiền thu từ đi vay', currentValue: r(cash33), previousValue: 0, indentLevel: 1, accountCodes: ['341'] },
      { code: '34', name: '4. Tiền trả nợ gốc vay', currentValue: -r(cash34), previousValue: 0, indentLevel: 1, accountCodes: ['341'] },
      { code: '35', name: '5. Tiền trả nợ gốc thuê tài chính', currentValue: -r(cash35), previousValue: 0, indentLevel: 1, accountCodes: ['3412'] },
      { code: '36', name: '6. Cổ tức, lợi nhuận đã trả cho chủ sở hữu', currentValue: -r(cash36), previousValue: 0, indentLevel: 1, accountCodes: ['332', '421'] },
      { code: '40', name: 'Lưu chuyển tiền thuần từ hoạt động tài chính', currentValue: netFinDirect, previousValue: 0, isBold: true },
      { code: '50', name: 'Lưu chuyển tiền thuần trong kỳ', currentValue: netCashDirect, previousValue: 0, isBold: true },
      { code: '60', name: 'Tiền và tương đương tiền đầu kỳ', currentValue: cashOpen, previousValue: 0, accountCodes: ['111', '112', '113', '1281'] },
      { code: '61', name: 'Ảnh hưởng của thay đổi tỷ giá hối đoái quy đổi ngoại tệ', currentValue: 0, previousValue: 0 },
      { code: '70', name: 'Tiền và tương đương tiền cuối kỳ', currentValue: cashOpen + netCashDirect, previousValue: 0, isBold: true, isSection: true },
    ];

    const ind02 = r(sumPrefixPeriod(['214'], 'credit_minus_debit'));
    const ind03 = r(sumPrefixClose(['229', '352']) - sumPrefixOpen(['229', '352']));
    const ind04 = 0;
    const ind05 = r(-r21);
    const ind06 = r(r22);
    const ind07 = 0;
    const ind08 = r(r50 + ind02 - ind03 + ind04 + ind05 + ind06 + ind07);
    const ind09 = r(-(sumPrefixClose(['131', '133', '136', '138', '141']) - sumPrefixOpen(['131', '133', '136', '138', '141'])));
    const ind10 = r(-(sumPrefixClose(['151', '152', '153', '154', '155', '156']) - sumPrefixOpen(['151', '152', '153', '154', '155', '156'])));
    const ind11 = r(-(sumPrefixClose(['331', '333', '334', '338']) - sumPrefixOpen(['331', '333', '334', '338'])));
    const ind12 = r(-(sumPrefixClose(['242']) - sumPrefixOpen(['242'])));
    const ind13 = r(-(sumPrefixClose(['121']) - sumPrefixOpen(['121'])));
    const ind14 = -r(cash04);
    const ind15 = -r(cash05);
    const ind16 = r(cash06);
    const ind17 = -r(cash07);
    const netOpIndirect = r(ind08 + ind09 + ind10 + ind11 + ind12 + ind13 + ind14 + ind15 + ind16 + ind17);
    const netCashIndirect = r(netOpIndirect + netInvestDirect + netFinDirect);

    const b03Indirect = [
      { code: 'I', name: 'I. Lưu chuyển tiền từ hoạt động kinh doanh', currentValue: netOpIndirect, previousValue: 0, isBold: true, isSection: true },
      { code: '01', name: '1. Lợi nhuận trước thuế', currentValue: r50, previousValue: 0, isBold: true, indentLevel: 1 },
      { code: '', name: '2. Điều chỉnh cho các khoản', currentValue: 0, previousValue: 0, isBold: true, indentLevel: 1 },
      { code: '02', name: '- Khấu hao TSCĐ và BĐSĐT', currentValue: ind02, previousValue: 0, indentLevel: 2, accountCodes: ['214'] },
      { code: '03', name: '- Các khoản dự phòng', currentValue: -ind03, previousValue: 0, indentLevel: 2, accountCodes: ['229', '352'] },
      { code: '04', name: '- Lãi, lỗ chênh lệch tỷ giá hối đoái do đánh giá lại các khoản mục tiền tệ có gốc ngoại tệ', currentValue: ind04, previousValue: 0, indentLevel: 2, accountCodes: ['413'] },
      { code: '05', name: '- Lãi, lỗ từ hoạt động đầu tư, tài chính', currentValue: ind05, previousValue: 0, indentLevel: 2, accountCodes: ['515', '5117'] },
      { code: '06', name: '- Chi phí đi vay', currentValue: ind06, previousValue: 0, indentLevel: 2, accountCodes: ['635'] },
      { code: '07', name: '- Các khoản điều chỉnh khác', currentValue: ind07, previousValue: 0, indentLevel: 2 },
      { code: '08', name: '3. Lợi nhuận từ hoạt động kinh doanh trước thay đổi vốn lưu động', currentValue: ind08, previousValue: 0, isBold: true, indentLevel: 1 },
      { code: '09', name: '- Tăng, giảm các khoản phải thu', currentValue: ind09, previousValue: 0, indentLevel: 2, accountCodes: ['131', '133', '136', '138', '141'] },
      { code: '10', name: '- Tăng, giảm hàng tồn kho', currentValue: ind10, previousValue: 0, indentLevel: 2, accountCodes: ['151', '152', '153', '154', '155', '156'] },
      { code: '11', name: '- Tăng, giảm các khoản phải trả (Không kể lãi vay phải trả, thuế thu nhập doanh nghiệp phải nộp)', currentValue: ind11, previousValue: 0, indentLevel: 2, accountCodes: ['331', '333', '334', '338'] },
      { code: '12', name: '- Tăng, giảm chi phí chờ phân bổ', currentValue: ind12, previousValue: 0, indentLevel: 2, accountCodes: ['242'] },
      { code: '13', name: '- Tăng, giảm chứng khoán kinh doanh', currentValue: ind13, previousValue: 0, indentLevel: 2, accountCodes: ['121'] },
      { code: '14', name: '- Chi phí đi vay đã trả', currentValue: ind14, previousValue: 0, indentLevel: 2, accountCodes: ['635', '335'] },
      { code: '15', name: '- Thuế thu nhập doanh nghiệp đã nộp', currentValue: ind15, previousValue: 0, indentLevel: 2, accountCodes: ['3334'] },
      { code: '16', name: '- Tiền thu khác từ hoạt động kinh doanh', currentValue: ind16, previousValue: 0, indentLevel: 2 },
      { code: '17', name: '- Tiền chi khác cho hoạt động kinh doanh', currentValue: ind17, previousValue: 0, indentLevel: 2 },
      { code: '20', name: 'Lưu chuyển tiền thuần từ hoạt động kinh doanh', currentValue: netOpIndirect, previousValue: 0, isBold: true },
      { code: 'II', name: 'II. Lưu chuyển tiền từ hoạt động đầu tư', currentValue: netInvestDirect, previousValue: 0, isBold: true, isSection: true },
      { code: '21', name: '1. Tiền chi để mua sắm, xây dựng TSCĐ và các tài sản dài hạn khác', currentValue: -r(cash21), previousValue: 0, indentLevel: 1, accountCodes: ['211', '213', '241'] },
      { code: '22', name: '2. Tiền thu từ thanh lý, nhượng bán TSCĐ và các tài sản dài hạn khác', currentValue: r(cash22), previousValue: 0, indentLevel: 1, accountCodes: ['211', '711'] },
      { code: '23', name: '3. Tiền chi cho vay, mua các công cụ nợ của đơn vị khác', currentValue: -r(cash23), previousValue: 0, indentLevel: 1, accountCodes: ['128'] },
      { code: '24', name: '4. Tiền thu hồi cho vay, bán lại các công cụ nợ của đơn vị khác', currentValue: r(cash24), previousValue: 0, indentLevel: 1, accountCodes: ['128'] },
      { code: '25', name: '5. Tiền chi đầu tư góp vốn vào đơn vị khác', currentValue: -r(cash25), previousValue: 0, indentLevel: 1, accountCodes: ['221', '222', '228'] },
      { code: '26', name: '6. Tiền thu hồi đầu tư góp vốn vào đơn vị khác', currentValue: r(cash26), previousValue: 0, indentLevel: 1, accountCodes: ['221', '222', '228'] },
      { code: '27', name: '7. Tiền thu lãi cho vay, cổ tức và lợi nhuận được chia', currentValue: r(cash27), previousValue: 0, indentLevel: 1, accountCodes: ['515'] },
      { code: '30', name: 'Lưu chuyển tiền thuần từ hoạt động đầu tư', currentValue: netInvestDirect, previousValue: 0, isBold: true },
      { code: 'III', name: 'III. Lưu chuyển tiền từ hoạt động tài chính', currentValue: netFinDirect, previousValue: 0, isBold: true, isSection: true },
      { code: '31', name: '1. Tiền thu từ phát hành cổ phiếu, nhận vốn góp của chủ sở hữu', currentValue: r(cash31), previousValue: 0, indentLevel: 1, accountCodes: ['411'] },
      { code: '32', name: '2. Tiền trả lại vốn góp cho các chủ sở hữu, mua lại cổ phiếu đã phát hành', currentValue: -r(cash32), previousValue: 0, indentLevel: 1, accountCodes: ['411', '419'] },
      { code: '33', name: '3. Tiền thu từ đi vay', currentValue: r(cash33), previousValue: 0, indentLevel: 1, accountCodes: ['341'] },
      { code: '34', name: '4. Tiền trả nợ gốc vay', currentValue: -r(cash34), previousValue: 0, indentLevel: 1, accountCodes: ['341'] },
      { code: '35', name: '5. Tiền trả nợ gốc thuê tài chính', currentValue: -r(cash35), previousValue: 0, indentLevel: 1, accountCodes: ['3412'] },
      { code: '36', name: '6. Cổ tức, lợi nhuận đã trả cho chủ sở hữu', currentValue: -r(cash36), previousValue: 0, indentLevel: 1, accountCodes: ['332', '421'] },
      { code: '40', name: 'Lưu chuyển tiền thuần từ hoạt động tài chính', currentValue: netFinDirect, previousValue: 0, isBold: true },
      { code: '50', name: 'Lưu chuyển tiền thuần trong kỳ', currentValue: netCashIndirect, previousValue: 0, isBold: true },
      { code: '60', name: 'Tiền và tương đương tiền đầu kỳ', currentValue: cashOpen, previousValue: 0, accountCodes: ['111', '112', '113', '1281'] },
      { code: '61', name: 'Ảnh hưởng của thay đổi tỷ giá hối đoái quy đổi ngoại tệ', currentValue: 0, previousValue: 0 },
      { code: '70', name: 'Tiền và tương đương tiền cuối kỳ', currentValue: cashOpen + netCashIndirect, previousValue: 0, isBold: true, isSection: true },
    ];

    const periodEntries = entries
      .filter((e) => {
        const d = String(e.entry_date || '').slice(0, 10);
        return !d || (d >= startDate && d <= endDate);
      })
      .slice(0, 400)
      .map((e) => ({
        id: e.id,
        voucherNo: e.entry_number,
        postingDate: String(e.entry_date || '').slice(0, 10),
        description: e.description,
        lines: (linesByEntry.get(e.id) || []).map((l) => ({
          accountCode: l.account_code,
          description: l.description,
          debitVnd: l.type === 'DEBIT' ? Math.round(Number(l.amount) || 0) : 0,
          creditVnd: l.type === 'CREDIT' ? Math.round(Number(l.amount) || 0) : 0,
        })),
      }));

    res.json({
      success: true,
      citRate,
      trialBalance,
      trialBalanceTotals,
      b01,
      b01Check: {
        totalAssets: Math.round(c270),
        totalResources: Math.round(c440),
        isBalanced: Math.abs(c270 - c440) < 10,
      },
      b02,
      b03Direct,
      b03Indirect,
      anomalies: (anomalyResult.items || []).map((a, idx) => ({
        id: `${a.code}-${idx}`,
        code: a.code,
        severity: String(a.severity || 'warning').toUpperCase(),
        title: a.title,
        detail: a.detail,
        suggestion: a.suggestion || '',
      })),
      entries: periodEntries,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── CHỐT NĂM TÀI CHÍNH & CHUYỂN SỐ DƯ ĐẦU KỲ SANG NĂM MỚI (TT 99/2025/TT-BTC) ──

async function ensureFiscalYearRolloversTable() {
  await dbRun(`
    CREATE TABLE IF NOT EXISTS "fiscal_year_rollovers" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "from_year" INTEGER NOT NULL UNIQUE,
      "to_year" INTEGER NOT NULL,
      "revenue_vnd" REAL NOT NULL DEFAULT 0,
      "expense_vnd" REAL NOT NULL DEFAULT 0,
      "profit_before_tax_vnd" REAL NOT NULL DEFAULT 0,
      "cit_rate_pct" REAL NOT NULL DEFAULT 20,
      "cit_expense_vnd" REAL NOT NULL DEFAULT 0,
      "net_profit_vnd" REAL NOT NULL DEFAULT 0,
      "vat_carryforward_vnd" REAL NOT NULL DEFAULT 0,
      "carried_accounts_count" INTEGER NOT NULL DEFAULT 0,
      "closing_entry_id" TEXT,
      "snapshot_id" TEXT,
      "closed_by" TEXT,
      "closed_at" TEXT,
      "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `).catch(() => {});
}

async function computeYearEndClosingPreview(fromYear) {
  await ensureFiscalYearRolloversTable();
  const toYear = fromYear + 1;
  const yearStart = `${fromYear}-01-01`;
  const yearEnd = `${fromYear}-12-31`;

  const [accounts, openingPack, entries, lines, periodRows, anomalyResult, existingRollover] = await Promise.all([
    dbAll(`SELECT code, name FROM accounting_chart_of_accounts ORDER BY code ASC`),
    getOpeningBalancesForYear(fromYear),
    dbAll(
      `SELECT id, entry_date, source_module FROM accounting_journal_entries WHERE entry_date <= ?`,
      [yearEnd]
    ),
    dbAll(`SELECT entry_id, account_code, type, amount FROM accounting_journal_lines`),
    dbAll(`SELECT month, status FROM fiscal_periods WHERE year = ?`, [fromYear]),
    runFinancialAnomaliesScan(sqliteDb),
    dbGet(`SELECT * FROM fiscal_year_rollovers WHERE from_year = ? LIMIT 1`, [fromYear]).catch(() => null),
  ]);

  const accNameMap = new Map(accounts.map((a) => [a.code, a.name]));
  const minRollDate = openingPack.hasExplicitYearOpening ? openingPack.yearStartDate : null;

  // Map entry_id -> { date, isPriorClosing }
  const entryMetaMap = new Map();
  for (const e of entries) {
    const eDate = String(e.entry_date || '').slice(0, 10);
    if (minRollDate && eDate && eDate < minRollDate) continue;
    const isSameYearClosing =
      e.source_module === 'YEAR_END_CLOSING' && eDate.startsWith(`${fromYear}-`);
    entryMetaMap.set(e.id, { eDate, isSameYearClosing });
  }

  // Cộng số dư đầu kỳ + phát sinh trong năm (loại trừ bút toán kết chuyển năm cũ để đảm bảo idempotent)
  const balMap = new Map();
  const ensureBal = (code) => {
    const c = String(code || '').trim();
    if (!c) return null;
    if (!balMap.has(c)) {
      balMap.set(c, { code: c, name: accNameMap.get(c) || `Tài khoản ${c}`, debit: 0, credit: 0 });
    }
    return balMap.get(c);
  };

  for (const ob of openingPack.rows || []) {
    const b = ensureBal(ob.account_code);
    if (!b) continue;
    b.debit += Number(ob.opening_debit) || 0;
    b.credit += Number(ob.opening_credit) || 0;
  }

  for (const l of lines) {
    const meta = entryMetaMap.get(l.entry_id);
    if (!meta || meta.isSameYearClosing) continue;
    const b = ensureBal(l.account_code);
    if (!b) continue;
    const amt = Number(l.amount) || 0;
    if (l.type === 'DEBIT') b.debit += amt;
    else if (l.type === 'CREDIT') b.credit += amt;
  }

  // Tính Doanh thu, Chi phí, Lợi nhuận trước thuế & Thuế suất TNDN theo Luật 67/2025 & NĐ 320/2025
  let revenueVnd = 0;
  let deductionRevVnd = 0;
  let expenseVnd = 0;
  const plAccountsToClose = [];

  for (const b of balMap.values()) {
    const cls = b.code.charAt(0);
    if (!['5', '6', '7', '8'].includes(cls)) continue;
    if (b.code.startsWith('821')) continue; // Thuế TNDN sẽ tính mới bên dưới
    const netCredit = b.credit - b.debit;
    const netDebit = b.debit - b.credit;
    if (b.code.startsWith('521')) {
      if (Math.abs(netDebit) > 0.5) {
        deductionRevVnd += netDebit;
        plAccountsToClose.push({ code: b.code, name: b.name, side: 'CREDIT', amount: Math.round(netDebit) });
      }
    } else if (cls === '5' || cls === '7') {
      if (Math.abs(netCredit) > 0.5) {
        revenueVnd += netCredit;
        plAccountsToClose.push({ code: b.code, name: b.name, side: 'DEBIT', amount: Math.round(netCredit) });
      }
    } else if (cls === '6' || cls === '8') {
      if (Math.abs(netDebit) > 0.5) {
        expenseVnd += netDebit;
        plAccountsToClose.push({ code: b.code, name: b.name, side: 'CREDIT', amount: Math.round(netDebit) });
      }
    }
  }

  const netRevenueVnd = Math.round(revenueVnd - deductionRevVnd);
  const totalExpenseVnd = Math.round(expenseVnd);
  const profitBeforeTaxVnd = netRevenueVnd - totalExpenseVnd;

  // Luật Thuế TNDN 67/2025/QH15 & NĐ 320/2025/NĐ-CP: ≤ 3 tỷ (15%), > 3–50 tỷ (17%), > 50 tỷ (20%)
  const citRatePct = netRevenueVnd <= 3_000_000_000 ? 15 : netRevenueVnd <= 50_000_000_000 ? 17 : 20;
  const citExpenseVnd = profitBeforeTaxVnd > 0 ? Math.round((profitBeforeTaxVnd * citRatePct) / 100) : 0;
  const netProfitVnd = profitBeforeTaxVnd - citExpenseVnd;

  // Số dư cuối kỳ (Loại 1, 2, 3, 4) sau kết chuyển để chuyển sang đầu kỳ toYear
  const carriedMap = new Map();
  const addCarried = (code, dr, cr) => {
    const c = String(code || '').trim();
    if (!c || !['1', '2', '3', '4'].includes(c.charAt(0))) return;
    const cur = carriedMap.get(c) || { code: c, name: accNameMap.get(c) || `Tài khoản ${c}`, debit: 0, credit: 0 };
    cur.debit += dr;
    cur.credit += cr;
    carriedMap.set(c, cur);
  };

  for (const b of balMap.values()) {
    const cls = b.code.charAt(0);
    if (!['1', '2', '3', '4'].includes(cls)) continue;
    // Kết chuyển toàn bộ TK 4212 (LNST năm nay) sang TK 4211 (LNST năm trước)
    if (b.code === '4212') {
      addCarried('4211', b.debit, b.credit);
    } else {
      addCarried(b.code, b.debit, b.credit);
    }
  }

  if (citExpenseVnd > 0) {
    addCarried('3334', 0, citExpenseVnd);
  }
  if (netProfitVnd > 0) {
    addCarried('4211', 0, netProfitVnd);
  } else if (netProfitVnd < 0) {
    addCarried('4211', Math.abs(netProfitVnd), 0);
  }

  const carriedBalances = Array.from(carriedMap.values())
    .map((item) => {
      const diff = Math.round(item.debit - item.credit);
      return {
        accountCode: item.code,
        accountName: item.name,
        openingDebit: diff > 0 ? diff : 0,
        openingCredit: diff < 0 ? Math.abs(diff) : 0,
      };
    })
    .filter((item) => item.openingDebit > 0 || item.openingCredit > 0)
    .sort((a, b) => a.accountCode.localeCompare(b.accountCode));

  const vatCarryforwardVnd = carriedBalances
    .filter((a) => a.accountCode.startsWith('133'))
    .reduce((s, a) => s + a.openingDebit - a.openingCredit, 0);

  const lockedMonthsCount = periodRows.filter((p) => p.status === 'locked').length;
  const totalCarriedDebit = carriedBalances.reduce((s, a) => s + a.openingDebit, 0);
  const totalCarriedCredit = carriedBalances.reduce((s, a) => s + a.openingCredit, 0);

  return {
    fromYear,
    toYear,
    yearStart,
    yearEnd,
    lockedMonthsCount,
    criticalAnomaliesCount: anomalyResult?.criticalCount || 0,
    warningAnomaliesCount: anomalyResult?.warningCount || 0,
    revenueVnd: netRevenueVnd,
    expenseVnd: totalExpenseVnd,
    profitBeforeTaxVnd,
    citRatePct,
    citExpenseVnd,
    netProfitVnd,
    vatCarryforwardVnd: Math.max(0, Math.round(vatCarryforwardVnd)),
    plAccountsToClose,
    carriedBalances,
    totalCarriedDebit,
    totalCarriedCredit,
    isBalanced: Math.abs(totalCarriedDebit - totalCarriedCredit) < 10,
    existingRollover: existingRollover || null,
  };
}

router.get('/api/finance/compliance/year-end-preview', async (req, res) => {
  try {
    await ensureLedgersSynced(false);
    const fromYear = parseInt(String(req.query.year || new Date().getFullYear()), 10);
    if (!fromYear || fromYear < 2020 || fromYear > 2100) {
      return res.status(400).json({ error: 'Năm tài chính không hợp lệ' });
    }
    const preview = await computeYearEndClosingPreview(fromYear);
    res.json({ success: true, ...preview });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/finance/compliance/year-end-rollover', async (req, res) => {
  try {
    await ensureLedgersSynced(false);
    const fromYear = parseInt(String(req.body?.fromYear || req.body?.year || new Date().getFullYear()), 10);
    if (!fromYear || fromYear < 2020 || fromYear > 2100) {
      return res.status(400).json({ error: 'Năm tài chính không hợp lệ' });
    }
    const toYear = fromYear + 1;
    const userName = String(req.body?.userName || 'Kế toán trưởng').trim();
    const nowIso = new Date().toISOString();

    const preview = await computeYearEndClosingPreview(fromYear);
    const closingDate = `${fromYear}-12-31`;
    const closingEntryId = `YEAR-CLOSE-${fromYear}`;
    const closingEntryNumber = `KC-NAM-${fromYear}`;

    // 1. Ghi bút toán kết chuyển cuối năm (idempotent)
    await dbRun(`DELETE FROM accounting_journal_lines WHERE entry_id = ?`, [closingEntryId]);
    await dbRun(`DELETE FROM accounting_journal_entries WHERE id = ?`, [closingEntryId]);

    const closingLines = [];
    let lineNo = 1;
    for (const pl of preview.plAccountsToClose) {
      if (pl.amount <= 0) continue;
      if (pl.side === 'DEBIT') {
        closingLines.push({ lineNo: lineNo++, code: pl.code, name: pl.name, type: 'DEBIT', amount: pl.amount, desc: `Kết chuyển ${pl.code} sang TK 911 cuối năm ${fromYear}` });
        closingLines.push({ lineNo: lineNo++, code: '911', name: 'Xác định kết quả kinh doanh', type: 'CREDIT', amount: pl.amount, desc: `Kết chuyển doanh thu ${pl.code} năm ${fromYear}` });
      } else {
        closingLines.push({ lineNo: lineNo++, code: '911', name: 'Xác định kết quả kinh doanh', type: 'DEBIT', amount: pl.amount, desc: `Kết chuyển chi phí ${pl.code} năm ${fromYear}` });
        closingLines.push({ lineNo: lineNo++, code: pl.code, name: pl.name, type: 'CREDIT', amount: pl.amount, desc: `Kết chuyển ${pl.code} sang TK 911 cuối năm ${fromYear}` });
      }
    }
    if (preview.citExpenseVnd > 0) {
      closingLines.push({ lineNo: lineNo++, code: '8211', name: 'Chi phí thuế TNDN hiện hành', type: 'DEBIT', amount: preview.citExpenseVnd, desc: `Ghi nhận thuế TNDN năm ${fromYear} (${preview.citRatePct}%)` });
      closingLines.push({ lineNo: lineNo++, code: '3334', name: 'Thuế thu nhập doanh nghiệp', type: 'CREDIT', amount: preview.citExpenseVnd, desc: `Thuế TNDN phải nộp năm ${fromYear}` });
      closingLines.push({ lineNo: lineNo++, code: '911', name: 'Xác định kết quả kinh doanh', type: 'DEBIT', amount: preview.citExpenseVnd, desc: `Kết chuyển chi phí thuế TNDN năm ${fromYear}` });
      closingLines.push({ lineNo: lineNo++, code: '8211', name: 'Chi phí thuế TNDN hiện hành', type: 'CREDIT', amount: preview.citExpenseVnd, desc: `Kết chuyển TK 8211 sang TK 911 năm ${fromYear}` });
    }
    if (preview.netProfitVnd > 0) {
      closingLines.push({ lineNo: lineNo++, code: '911', name: 'Xác định kết quả kinh doanh', type: 'DEBIT', amount: preview.netProfitVnd, desc: `Kết chuyển lãi sau thuế năm ${fromYear}` });
      closingLines.push({ lineNo: lineNo++, code: '4211', name: 'Lợi nhuận sau thuế chưa phân phối năm trước', type: 'CREDIT', amount: preview.netProfitVnd, desc: `Chuyển LNST năm ${fromYear} sang đầu năm ${toYear}` });
    } else if (preview.netProfitVnd < 0) {
      const lossAmt = Math.abs(preview.netProfitVnd);
      closingLines.push({ lineNo: lineNo++, code: '4211', name: 'Lợi nhuận sau thuế chưa phân phối năm trước', type: 'DEBIT', amount: lossAmt, desc: `Chuyển lỗ sau thuế năm ${fromYear} sang đầu năm ${toYear}` });
      closingLines.push({ lineNo: lineNo++, code: '911', name: 'Xác định kết quả kinh doanh', type: 'CREDIT', amount: lossAmt, desc: `Kết chuyển lỗ sau thuế năm ${fromYear}` });
    }

    if (closingLines.length > 0) {
      const totalClosingAmt = closingLines.filter((l) => l.type === 'DEBIT').reduce((s, l) => s + l.amount, 0);
      await dbRun(
        `INSERT INTO accounting_journal_entries (
          id, entry_number, entry_date, document_date, reference_code, source_module, source_label,
          description, total_amount, status, status_label, created_by, posted_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'YEAR_END_CLOSING', 'Kết chuyển cuối năm', ?, ?, 'posted', 'Đã ghi sổ', ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [
          closingEntryId,
          closingEntryNumber,
          closingDate,
          closingDate,
          closingEntryNumber,
          `Bút toán kết chuyển xác định KQKD và chuyển sổ năm ${fromYear} sang ${toYear} (TT 99/2025)`,
          totalClosingAmt,
          userName,
          userName,
        ]
      );
      for (const l of closingLines) {
        await dbRun(
          `INSERT INTO accounting_journal_lines (
            id, entry_id, line_number, account_id, account_code, account_name, type, amount, description, partner
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Nội bộ')`,
          [`${closingEntryId}-L${l.lineNo}`, closingEntryId, l.lineNo, l.code, l.code, l.name, l.type, l.amount, l.desc]
        );
      }
    }

    // 2. Ghi số dư đầu kỳ năm mới (period = '${toYear}-01') cho các TK Loại 1, 2, 3, 4
    const targetPeriod = `${toYear}-01`;
    await dbRun(`DELETE FROM accounting_opening_balances WHERE period LIKE ?`, [`${toYear}-%`]);
    await dbRun(`DELETE FROM financial_initial_declarations WHERE period LIKE ?`, [`${toYear}-%`]);
    for (let i = 0; i < preview.carriedBalances.length; i++) {
      const b = preview.carriedBalances[i];
      await dbRun(
        `INSERT INTO accounting_opening_balances (id, period, account_code, opening_debit, opening_credit)
         VALUES (?, ?, ?, ?, ?)`,
        [`OB-${toYear}-${b.accountCode}`, targetPeriod, b.accountCode, b.openingDebit, b.openingCredit]
      );
    }

    // 3. Khóa kỳ 12/{fromYear} và lưu Snapshot BCTC cả năm {fromYear}
    const decKey = `${fromYear}-12`;
    await dbRun(
      `INSERT INTO fiscal_periods (id, year, month, period_key, status, locked_by, locked_at, note, updated_at)
       VALUES (?, ?, 12, ?, 'locked', ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(period_key) DO UPDATE SET
         status = 'locked', locked_by = excluded.locked_by, locked_at = excluded.locked_at, note = excluded.note, updated_at = CURRENT_TIMESTAMP`,
      [`FP-${decKey}`, fromYear, decKey, userName, nowIso, `Chốt năm tài chính ${fromYear} & chuyển sổ sang ${toYear}`]
    );

    let snapshotId = null;
    try {
      const reportData = await computeFinancialReports(sqliteDb, {
        startDate: `${fromYear}-01-01`,
        endDate: `${fromYear}-12-31`,
        year: fromYear,
        month: 12,
      });
      snapshotId = `SNAP-YEAR-${fromYear}-${Date.now()}`;
      await dbRun(
        `INSERT INTO financial_report_snapshots (id, period_key, year, month, report_type, payload_json, created_by)
         VALUES (?, ?, ?, 12, 'YEAR_END', ?, ?)`,
        [snapshotId, decKey, fromYear, JSON.stringify(reportData || {}), userName]
      );
    } catch {}

    // 4. Lưu nhật ký chốt chuyển năm
    await dbRun(
      `INSERT INTO fiscal_year_rollovers (
        id, from_year, to_year, revenue_vnd, expense_vnd, profit_before_tax_vnd,
        cit_rate_pct, cit_expense_vnd, net_profit_vnd, vat_carryforward_vnd,
        carried_accounts_count, closing_entry_id, snapshot_id, closed_by, closed_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(from_year) DO UPDATE SET
        to_year = excluded.to_year,
        revenue_vnd = excluded.revenue_vnd,
        expense_vnd = excluded.expense_vnd,
        profit_before_tax_vnd = excluded.profit_before_tax_vnd,
        cit_rate_pct = excluded.cit_rate_pct,
        cit_expense_vnd = excluded.cit_expense_vnd,
        net_profit_vnd = excluded.net_profit_vnd,
        vat_carryforward_vnd = excluded.vat_carryforward_vnd,
        carried_accounts_count = excluded.carried_accounts_count,
        closing_entry_id = excluded.closing_entry_id,
        snapshot_id = excluded.snapshot_id,
        closed_by = excluded.closed_by,
        closed_at = excluded.closed_at,
        updated_at = CURRENT_TIMESTAMP`,
      [
        `ROLL-${fromYear}-${toYear}`,
        fromYear,
        toYear,
        preview.revenueVnd,
        preview.expenseVnd,
        preview.profitBeforeTaxVnd,
        preview.citRatePct,
        preview.citExpenseVnd,
        preview.netProfitVnd,
        preview.vatCarryforwardVnd,
        preview.carriedBalances.length,
        closingEntryId,
        snapshotId,
        userName,
        nowIso,
      ]
    );

    res.json({
      success: true,
      fromYear,
      toYear,
      closingEntryNumber,
      carriedAccountsCount: preview.carriedBalances.length,
      netProfitVnd: preview.netProfitVnd,
      citRatePct: preview.citRatePct,
      citExpenseVnd: preview.citExpenseVnd,
      vatCarryforwardVnd: preview.vatCarryforwardVnd,
      snapshotId,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;

