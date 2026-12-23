import express from 'express';
import { calculatePit2026 } from './taxInvoiceRouter.js';

/**
 * Router phòng Nhân sự (Tuyển dụng, Thử việc, Đào tạo, Chấm công, Bảng lương, Suất ăn)
 * Tách nguyên khối từ server.js để dễ bảo trì và kiểm thử độc lập.
 */
export function createHrRouter({
  prisma,
  sqliteDb,
  sqlite3,
  path,
  __dirname,
  sendCrossDeptNotification,
  scheduleAccountingSync,
  DEFAULT_HOLIDAY_RULES_DATA_SERVER,
  getResolvedHolidayRules,
  extractPaidHolidaysMap,
  ensureValidChatUserId,
  resolveCurrentAuthUserId,
  parseFlexibleDate,
  formatDateYmd,
  buildEmployeeLeaveSchedule,
}) {
  const router = express.Router();

// ══════════════════════════════════════════════════════════════════════════════
// TUYỂN DỤNG, THỬ VIỆC VÀ ĐÀO TẠO (RECRUITMENT, PROBATION & TRAINING)
// ══════════════════════════════════════════════════════════════════════════════

let hrRecruitmentTablesInitialized = false;
async function ensureHrRecruitmentTables() {
  if (hrRecruitmentTablesInitialized) return;
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS admin_hr_items (
        id TEXT PRIMARY KEY,
        category TEXT,
        title TEXT,
        sub TEXT,
        value TEXT,
        status TEXT,
        date TEXT,
        department TEXT,
        owner TEXT,
        priority TEXT,
        description TEXT,
        progress INTEGER DEFAULT 0,
        target INTEGER DEFAULT 0,
        email TEXT,
        phone TEXT,
        location TEXT,
        tags TEXT,
        salary TEXT,
        deadline TEXT,
        extra_json TEXT,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS recruitment_requests (
        id TEXT PRIMARY KEY,
        code TEXT,
        title TEXT,
        department TEXT,
        requester TEXT,
        quantity INTEGER DEFAULT 1,
        filled INTEGER DEFAULT 0,
        type TEXT,
        salary_range TEXT,
        experience TEXT,
        deadline TEXT,
        priority TEXT,
        status TEXT,
        description TEXT,
        extra_json TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS recruitment_candidates (
        id TEXT PRIMARY KEY,
        code TEXT,
        name TEXT,
        phone TEXT,
        email TEXT,
        position TEXT,
        department TEXT,
        source TEXT,
        experience TEXT,
        expected_salary TEXT,
        applied_date TEXT,
        stage TEXT,
        rating INTEGER DEFAULT 4,
        cv_file TEXT,
        interviewer TEXT,
        notes TEXT,
        extra_json TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS recruitment_interviews (
        id TEXT PRIMARY KEY,
        code TEXT,
        candidate_id TEXT,
        candidate_name TEXT,
        phone TEXT,
        position TEXT,
        department TEXT,
        round TEXT,
        interview_date TEXT,
        interview_time TEXT,
        format TEXT,
        location TEXT,
        interviewer TEXT,
        score REAL DEFAULT 0,
        result TEXT,
        notes TEXT,
        extra_json TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS training_courses (
        id TEXT PRIMARY KEY,
        code TEXT,
        title TEXT,
        category TEXT,
        department TEXT,
        trainer TEXT,
        format TEXT,
        location TEXT,
        start_date TEXT,
        end_date TEXT,
        duration_hours INTEGER DEFAULT 8,
        budget REAL DEFAULT 0,
        status TEXT,
        progress INTEGER DEFAULT 0,
        enrolled_count INTEGER DEFAULT 0,
        max_capacity INTEGER DEFAULT 30,
        completion_rate INTEGER DEFAULT 0,
        avg_score REAL DEFAULT 0,
        description TEXT,
        materials TEXT,
        extra_json TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Dọn dẹp các dòng dữ liệu mẫu cũ (PROB-SJ-*, REQ-SJ-*, CAND-SJ-*, INT-SJ-*, TRN-SJ-*)
    await prisma.$executeRawUnsafe(`DELETE FROM admin_hr_items WHERE id LIKE 'PROB-SJ-%'`);
    await prisma.$executeRawUnsafe(`DELETE FROM recruitment_requests WHERE id LIKE 'REQ-SJ-%'`);
    await prisma.$executeRawUnsafe(`DELETE FROM recruitment_candidates WHERE id LIKE 'CAND-SJ-%'`);
    await prisma.$executeRawUnsafe(`DELETE FROM recruitment_interviews WHERE id LIKE 'INT-SJ-%'`);
    await prisma.$executeRawUnsafe(`DELETE FROM training_courses WHERE id LIKE 'TRN-SJ-%'`);

    // Đồng bộ từ các bảng Prisma thực tế (RecruitmentRequest, Candidate, Employee)
    const [prismaReqs, prismaCands, prismaEmps] = await Promise.all([
      prisma.recruitmentRequest.findMany().catch(() => []),
      prisma.candidate.findMany().catch(() => []),
      prisma.employee.findMany().catch(() => []),
    ]);
    const empMap = new Map((prismaEmps || []).map((e) => [e.id, e]));

    for (const r of prismaReqs || []) {
      const reqDate = r.date ? new Date(r.date).toLocaleDateString('vi-VN') : '';
      const dlDate = r.deadline ? new Date(r.deadline).toLocaleDateString('vi-VN') : '';
      const requesterEmp = r.requesterId ? empMap.get(r.requesterId) : null;
      const requesterName = r.requestedBy || requesterEmp?.fullName || '';
      const salMin = Number(r.salaryMin) || 0;
      const salMax = Number(r.salaryMax) || 0;
      const salRange =
        salMin > 0 && salMax > 0
          ? `${(salMin / 1000000).toFixed(0)} - ${(salMax / 1000000).toFixed(0)} triệu`
          : 'Thỏa thuận';
      const stLower = String(r.status || '').toLowerCase();
      const statusNorm = stLower.includes('close') || stLower.includes('done') ? 'completed' : 'recruiting';
      const statusLabel = statusNorm === 'completed' ? 'Đã đủ chỉ tiêu' : 'Đang tuyển dụng';
      const code = `YC-TD-${String(r.id).slice(-6).toUpperCase()}`;
      const extra = {
        position: r.position || '',
        experienceLevel: r.experience || '',
        requestDate: reqDate,
        statusLabel,
        receivedCount: 0,
      };
      await prisma.$executeRawUnsafe(
        `INSERT OR IGNORE INTO recruitment_requests (
          id, code, title, department, requester, quantity, filled, type, salary_range,
          experience, deadline, priority, status, description, extra_json
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
        r.id,
        code,
        r.position || '',
        r.department || '',
        requesterName,
        Number(r.quantity) || 1,
        r.workType || 'Toàn thời gian',
        salRange,
        r.experience || '',
        dlDate,
        String(r.priority || 'normal').toLowerCase(),
        statusNorm,
        r.description || '',
        JSON.stringify(extra)
      );
    }

    for (const c of prismaCands || []) {
      const appDate = c.date ? new Date(c.date).toLocaleDateString('vi-VN') : '';
      const code = `UV-${String(c.id).slice(-6).toUpperCase()}`;
      const stLower = String(c.status || '').toLowerCase();
      const stage = stLower.includes('hired')
        ? 'hired'
        : stLower.includes('interview')
          ? 'interview'
          : stLower.includes('reject')
            ? 'rejected'
            : 'screening';
      const statusLabel =
        stage === 'hired'
          ? 'Trúng tuyển'
          : stage === 'interview'
            ? 'Phỏng vấn'
            : stage === 'rejected'
              ? 'Từ chối'
              : 'Sơ loại hồ sơ';
      const extra = {
        fullName: c.name || '',
        gender: c.gender || 'Nam',
        permanentAddress: c.address || '',
        appliedPosition: c.position || '',
        education: c.education || 'Đại học',
        status: stage,
        statusLabel,
        note: c.summary || '',
      };
      await prisma.$executeRawUnsafe(
        `INSERT OR IGNORE INTO recruitment_candidates (
          id, code, name, phone, email, position, department, source, experience,
          expected_salary, applied_date, stage, rating, cv_file, interviewer, notes, extra_json
        ) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, 4, ?, ?, ?, ?)`,
        c.id,
        code,
        c.name || '',
        c.phone || '',
        c.email || '',
        c.position || '',
        c.source || 'Trực tiếp',
        c.experience || c.expYears || '',
        c.desiredSalary || 'Thỏa thuận',
        appDate,
        stage,
        c.cvUrl || '',
        c.interviewer || '',
        c.summary || '',
        JSON.stringify(extra)
      );
    }

    hrRecruitmentTablesInitialized = true;
  } catch (err) {
    console.error('Lỗi khởi tạo bảng Tuyển dụng & Đào tạo:', err);
  }
}

// GET /api/positions (Alias danh sách chức vụ cho form Tuyển dụng & Nhân sự)
router.get('/api/positions', async (req, res) => {
  try {
    const items = await prisma.category.findMany({
      where: { type: 'position' },
      orderBy: { name: 'asc' },
    });
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users (Khởi tạo hồ sơ nhân sự từ ứng viên trúng tuyển)
router.post('/api/users', async (req, res) => {
  try {
    const body = req.body || {};
    const fullName = (body.fullName || body.name || '').trim();
    if (!fullName) {
      return res.status(400).json({ error: 'Họ và tên nhân sự không được để trống' });
    }
    const count = await prisma.employee.count();
    const employeeCode = body.employeeCode || `SJ${String(count + 1).padStart(4, '0')}`;
    const emp = await prisma.employee.create({
      data: {
        employeeCode,
        fullName,
        phone: body.phone || null,
        workEmail: body.email || body.workEmail || null,
        personalEmail: body.personalEmail || body.email || null,
        departmentName: body.department || body.departmentName || 'Phòng Kinh doanh',
        positionName: body.position || body.positionName || 'Nhân viên',
        employmentStatus: body.status || body.employmentStatus || 'Thử việc',
        contractType: body.contractType || 'Hợp đồng thử việc',
        joinDate: body.startDate || body.joinDate || new Date().toISOString().slice(0, 10),
        baseSalary: Number(String(body.salary || body.baseSalary || '0').replace(/[^0-9]/g, '')) || 0,
      },
    });
    res.status(201).json({ success: true, user: emp, employee: emp });
  } catch (err) {
    console.error('Lỗi POST /api/users:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── 1. API THEO DÕI THỬ VIỆC & HR ITEMS (/api/admin/hr-items) ─────────────────
router.get('/api/admin/hr-items', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const { category, status, department, q } = req.query;
    let sql = 'SELECT * FROM admin_hr_items WHERE 1=1';
    const params = [];
    if (category && category !== 'all') {
      sql += ' AND category = ?';
      params.push(String(category));
    }
    if (status && status !== 'all') {
      sql += ' AND status = ?';
      params.push(String(status));
    }
    if (department && department !== 'all') {
      sql += ' AND department = ?';
      params.push(String(department));
    }
    if (q && String(q).trim() !== '') {
      const s = `%${String(q).trim()}%`;
      sql += ' AND (title LIKE ? OR sub LIKE ? OR id LIKE ? OR owner LIKE ? OR description LIKE ?)';
      params.push(s, s, s, s, s);
    }
    sql += ' ORDER BY updated_at DESC, id DESC';
    const rows = await prisma.$queryRawUnsafe(sql, ...params);
    const parsed = (rows || []).map((r) => {
      let tags = [];
      let extra = {};
      try { tags = r.tags ? JSON.parse(r.tags) : []; } catch { }
      try { extra = r.extra_json ? JSON.parse(r.extra_json) : {}; } catch { }
      return {
        ...extra,
        ...r,
        progress: Number(r.progress || 0),
        target: Number(r.target || 0),
        tags,
        extra,
      };
    });
    res.json(parsed);
  } catch (err) {
    console.error('Lỗi GET /api/admin/hr-items:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/admin/hr-items', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const b = req.body || {};
    const id = b.id || `HR-${Date.now().toString().slice(-6)}`;
    const tagsStr = Array.isArray(b.tags) ? JSON.stringify(b.tags) : (b.tags || '[]');
    const extraStr = b.extra ? JSON.stringify(b.extra) : (b.extra_json || '{}');
    await prisma.$executeRawUnsafe(
      `INSERT INTO admin_hr_items (
        id, category, title, sub, value, status, date, department, owner, priority,
        description, progress, target, email, phone, location, tags, salary, deadline, extra_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      id,
      b.category || 'probation',
      b.title || '',
      b.sub || '',
      b.value || '',
      b.status || 'Đang thử việc',
      b.date || '',
      b.department || '',
      b.owner || '',
      b.priority || 'Bình thường',
      b.description || '',
      Number(b.progress) || 0,
      Number(b.target) || 100,
      b.email || '',
      b.phone || '',
      b.location || '',
      tagsStr,
      b.salary || '',
      b.deadline || '',
      extraStr
    );
    res.json({ success: true, id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/api/admin/hr-items/:id', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const { id } = req.params;
    const rows = await prisma.$queryRawUnsafe('SELECT * FROM admin_hr_items WHERE id = ?', id);
    const existing = rows?.[0];
    if (!existing) return res.status(404).json({ error: 'Không tìm thấy bản ghi' });
    const b = req.body || {};
    const tagsStr = b.tags !== undefined
      ? (Array.isArray(b.tags) ? JSON.stringify(b.tags) : b.tags)
      : existing.tags;
    let mergedExtra = {};
    try { mergedExtra = existing.extra_json ? JSON.parse(existing.extra_json) : {}; } catch { }
    if (b.extra && typeof b.extra === 'object') {
      mergedExtra = { ...mergedExtra, ...b.extra };
    }
    const extraStr = b.extra_json !== undefined ? b.extra_json : JSON.stringify(mergedExtra);

    await prisma.$executeRawUnsafe(
      `UPDATE admin_hr_items SET
        category = ?, title = ?, sub = ?, value = ?, status = ?, date = ?, department = ?,
        owner = ?, priority = ?, description = ?, progress = ?, target = ?, email = ?,
        phone = ?, location = ?, tags = ?, salary = ?, deadline = ?, extra_json = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
      b.category ?? existing.category,
      b.title ?? existing.title,
      b.sub ?? existing.sub,
      b.value ?? existing.value,
      b.status ?? existing.status,
      b.date ?? existing.date,
      b.department ?? existing.department,
      b.owner ?? existing.owner,
      b.priority ?? existing.priority,
      b.description ?? existing.description,
      b.progress !== undefined ? Number(b.progress) : Number(existing.progress || 0),
      b.target !== undefined ? Number(b.target) : Number(existing.target || 0),
      b.email ?? existing.email,
      b.phone ?? existing.phone,
      b.location ?? existing.location,
      tagsStr,
      b.salary ?? existing.salary,
      b.deadline ?? existing.deadline,
      extraStr,
      id
    );
    res.json({ success: true, id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/admin/hr-items/:id', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    await prisma.$executeRawUnsafe('DELETE FROM admin_hr_items WHERE id = ?', req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/admin/hr-items/bulk-delete', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const { ids } = req.body || {};
    if (Array.isArray(ids) && ids.length > 0) {
      for (const id of ids) {
        await prisma.$executeRawUnsafe('DELETE FROM admin_hr_items WHERE id = ?', String(id));
      }
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── 2. API YÊU CẦU TUYỂN DỤNG (/api/recruitment/requests) ─────────────────────
router.get('/api/recruitment/requests', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const rows = await prisma.$queryRawUnsafe('SELECT * FROM recruitment_requests ORDER BY created_at DESC');
    const data = (rows || []).map((r) => {
      let extra = {};
      try { extra = JSON.parse(r.extra_json || '{}'); } catch { }
      return {
        ...extra,
        ...r,
        id: r.id,
        code: r.code,
        position: extra.position || r.title || '',
        title: r.title || extra.position || '',
        department: r.department || '',
        quantity: Number(r.quantity || 1),
        filled: Number(r.filled || 0),
        receivedCount: Number(extra.receivedCount ?? r.filled ?? 0),
        salaryRange: r.salary_range || extra.salaryRange || '',
        experienceLevel: extra.experienceLevel || r.experience || '',
        requestDate: extra.requestDate || '01/10/2026',
        deadline: r.deadline || '',
        priority: r.priority || 'normal',
        requester: r.requester || '',
        status: r.status || 'recruiting',
        statusLabel: extra.statusLabel || (r.status === 'completed' ? 'Đã đủ chỉ tiêu' : 'Đang tuyển dụng'),
        description: r.description || '',
      };
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/recruitment/requests', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const b = req.body || {};
    const id = b.id || `req-${Date.now()}`;
    const code = b.code || `YC-TD-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 900))}`;
    const position = b.position || b.title || '';
    const department = b.department || '';
    const requester = b.requester || '';
    const quantity = Number(b.quantity || 1);
    const receivedCount = Number(b.receivedCount ?? b.filled ?? 0);
    const salaryRange = b.salaryRange || b.salary_range || 'Thỏa thuận';
    const experienceLevel = b.experienceLevel || b.experience || '';
    const deadline = b.deadline || '';
    const priority = b.priority || 'normal';
    const status = b.status || 'recruiting';
    const statusLabel = b.statusLabel || 'Đang tuyển dụng';
    const description = b.description || '';
    const extra = {
      ...b,
      position,
      experienceLevel,
      requestDate: b.requestDate || new Date().toLocaleDateString('vi-VN'),
      statusLabel,
      receivedCount,
    };
    await prisma.$executeRawUnsafe(
      `INSERT INTO recruitment_requests (
        id, code, title, department, requester, quantity, filled, type, salary_range,
        experience, deadline, priority, status, description, extra_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, code, position, department, requester, quantity, receivedCount,
      b.type || 'Toàn thời gian', salaryRange, experienceLevel, deadline, priority, status, description, JSON.stringify(extra)
    );
    res.status(201).json({ id, code, position, department, quantity, salaryRange, experienceLevel, requestDate: extra.requestDate, deadline, priority, requester, status, statusLabel, description, receivedCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/api/recruitment/requests/:id', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const { id } = req.params;
    const rows = await prisma.$queryRawUnsafe('SELECT * FROM recruitment_requests WHERE id = ?', id);
    const existing = rows?.[0];
    if (!existing) return res.status(404).json({ error: 'Not found' });
    let oldExtra = {};
    try { oldExtra = JSON.parse(existing.extra_json || '{}'); } catch { }
    const b = req.body || {};
    const mergedExtra = { ...oldExtra, ...b };
    const nextTitle = b.position ?? b.title ?? existing.title;
    const nextExp = b.experienceLevel ?? b.experience ?? existing.experience;
    const nextFilled = b.receivedCount !== undefined ? Number(b.receivedCount) : (b.filled !== undefined ? Number(b.filled) : Number(existing.filled || 0));
    await prisma.$executeRawUnsafe(
      `UPDATE recruitment_requests SET
        code = ?, title = ?, department = ?, requester = ?, quantity = ?, filled = ?,
        type = ?, salary_range = ?, experience = ?, deadline = ?, priority = ?, status = ?,
        description = ?, extra_json = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
      b.code ?? existing.code,
      nextTitle,
      b.department ?? existing.department,
      b.requester ?? existing.requester,
      b.quantity !== undefined ? Number(b.quantity) : Number(existing.quantity || 1),
      nextFilled,
      b.type ?? existing.type,
      b.salaryRange ?? b.salary_range ?? existing.salary_range,
      nextExp,
      b.deadline ?? existing.deadline,
      b.priority ?? existing.priority,
      b.status ?? existing.status,
      b.description ?? existing.description,
      JSON.stringify(mergedExtra),
      id
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/recruitment/requests/:id', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    await prisma.$executeRawUnsafe('DELETE FROM recruitment_requests WHERE id = ?', req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/recruitment/requests/bulk-delete', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const { ids } = req.body || {};
    if (Array.isArray(ids)) {
      for (const itemId of ids) {
        await prisma.$executeRawUnsafe('DELETE FROM recruitment_requests WHERE id = ?', String(itemId));
      }
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── 3. API ỨNG VIÊN TUYỂN DỤNG (/api/recruitment/candidates) ──────────────────
router.get('/api/recruitment/candidates', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const rows = await prisma.$queryRawUnsafe('SELECT * FROM recruitment_candidates ORDER BY created_at DESC');
    const data = (rows || []).map((r) => {
      let extra = {};
      try { extra = JSON.parse(r.extra_json || '{}'); } catch { }
      return {
        ...extra,
        ...r,
        id: r.id,
        code: r.code,
        fullName: extra.fullName || r.name || '',
        name: r.name || extra.fullName || '',
        gender: extra.gender || 'Nam',
        permanentAddress: extra.permanentAddress || '',
        phone: r.phone || '',
        email: r.email || '',
        appliedPosition: extra.appliedPosition || r.position || '',
        position: r.position || extra.appliedPosition || '',
        experience: r.experience || '',
        education: extra.education || 'Đại học',
        source: r.source || 'TopCV',
        appliedDate: r.applied_date || '',
        status: extra.status || r.stage || 'new',
        statusLabel: extra.statusLabel || 'Ứng viên mới',
        note: extra.note || r.notes || '',
      };
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/recruitment/candidates', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const b = req.body || {};
    const id = b.id || `cand-${Date.now()}`;
    const code = b.code || `UV-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 900))}`;
    const fullName = b.fullName || b.name || '';
    const appliedPosition = b.appliedPosition || b.position || '';
    const appliedDate = b.appliedDate || b.applied_date || new Date().toLocaleDateString('vi-VN');
    const status = b.status || b.stage || 'new';
    const note = b.note || b.notes || '';
    const extra = {
      ...b,
      fullName,
      gender: b.gender || 'Nam',
      permanentAddress: b.permanentAddress || '',
      appliedPosition,
      education: b.education || 'Đại học',
      status,
      statusLabel: b.statusLabel || 'Ứng viên mới',
      note,
    };
    await prisma.$executeRawUnsafe(
      `INSERT INTO recruitment_candidates (
        id, code, name, phone, email, position, department, source, experience,
        expected_salary, applied_date, stage, rating, cv_file, interviewer, notes, extra_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, code, fullName, b.phone || '', b.email || '', appliedPosition, b.department || '',
      b.source || 'TopCV', b.experience || '', b.expectedSalary || 'Thỏa thuận',
      appliedDate, status, Number(b.rating || 4), b.cvFile || '', b.interviewer || '', note, JSON.stringify(extra)
    );
    res.status(201).json({ id, code, fullName, gender: extra.gender, permanentAddress: extra.permanentAddress, phone: b.phone || '', email: b.email || '', appliedPosition, experience: b.experience || '', education: extra.education, source: b.source || 'TopCV', appliedDate, status, statusLabel: extra.statusLabel, note });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/api/recruitment/candidates/:id', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const { id } = req.params;
    const rows = await prisma.$queryRawUnsafe('SELECT * FROM recruitment_candidates WHERE id = ?', id);
    const existing = rows?.[0];
    if (!existing) return res.status(404).json({ error: 'Not found' });
    let oldExtra = {};
    try { oldExtra = JSON.parse(existing.extra_json || '{}'); } catch { }
    const b = req.body || {};
    const mergedExtra = { ...oldExtra, ...b };
    const nextName = b.fullName ?? b.name ?? existing.name;
    const nextPos = b.appliedPosition ?? b.position ?? existing.position;
    const nextStage = b.status ?? b.stage ?? existing.stage;
    const nextNotes = b.note ?? b.notes ?? existing.notes;
    await prisma.$executeRawUnsafe(
      `UPDATE recruitment_candidates SET
        code = ?, name = ?, phone = ?, email = ?, position = ?, department = ?, source = ?,
        experience = ?, expected_salary = ?, applied_date = ?, stage = ?, rating = ?,
        cv_file = ?, interviewer = ?, notes = ?, extra_json = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
      b.code ?? existing.code,
      nextName,
      b.phone ?? existing.phone,
      b.email ?? existing.email,
      nextPos,
      b.department ?? existing.department,
      b.source ?? existing.source,
      b.experience ?? existing.experience,
      b.expectedSalary ?? b.expected_salary ?? existing.expected_salary,
      b.appliedDate ?? b.applied_date ?? existing.applied_date,
      nextStage,
      b.rating !== undefined ? Number(b.rating) : Number(existing.rating || 4),
      b.cvFile ?? b.cv_file ?? existing.cv_file,
      b.interviewer ?? existing.interviewer,
      nextNotes,
      JSON.stringify(mergedExtra),
      id
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/recruitment/candidates/:id', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    await prisma.$executeRawUnsafe('DELETE FROM recruitment_candidates WHERE id = ?', req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/recruitment/candidates/bulk-delete', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const { ids } = req.body || {};
    if (Array.isArray(ids)) {
      for (const itemId of ids) {
        await prisma.$executeRawUnsafe('DELETE FROM recruitment_candidates WHERE id = ?', String(itemId));
      }
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── 4. API LỊCH PHỎNG VẤN (/api/recruitment/interviews) ───────────────────────
router.get('/api/recruitment/interviews', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const rows = await prisma.$queryRawUnsafe('SELECT * FROM recruitment_interviews ORDER BY interview_date DESC, interview_time DESC');
    const data = (rows || []).map((r) => {
      let extra = {};
      try { extra = JSON.parse(r.extra_json || '{}'); } catch { }
      return {
        ...extra,
        ...r,
        id: r.id,
        code: r.code,
        candidateId: r.candidate_id || extra.candidateId || '',
        candidateName: r.candidate_name || extra.candidateName || '',
        candidatePhone: extra.candidatePhone || r.phone || '',
        position: r.position || '',
        round: r.round || 'round_1',
        roundLabel: extra.roundLabel || 'Vòng 1: Sơ vấn HR',
        interviewDate: r.interview_date || '',
        interviewTime: r.interview_time || '',
        location: r.location || '',
        interviewers: extra.interviewers || r.interviewer || '',
        score: r.score !== null && r.score !== undefined ? Number(r.score) : null,
        result: r.result || 'pending',
        resultLabel: extra.resultLabel || 'Chờ đánh giá',
        notes: r.notes || '',
        hasProbation: Boolean(extra.hasProbation),
        probationDays: extra.probationDays !== undefined ? Number(extra.probationDays) : 60,
        probationSupervisor: extra.probationSupervisor || '',
        probationStartDate: extra.probationStartDate || '',
      };
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/recruitment/interviews', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const b = req.body || {};
    const id = b.id || `int-${Date.now()}`;
    const code = b.code || `PV-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 900))}`;
    const candidateId = b.candidateId || b.candidate_id || '';
    const candidateName = b.candidateName || b.candidate_name || '';
    const candidatePhone = b.candidatePhone || b.phone || '';
    const interviewers = b.interviewers || b.interviewer || '';
    const round = b.round || 'round_1';
    const result = b.result || 'pending';
    const extra = {
      ...b,
      candidatePhone,
      roundLabel: b.roundLabel || 'Vòng 1: Sơ vấn HR',
      interviewers,
      resultLabel: b.resultLabel || 'Chờ đánh giá',
      hasProbation: Boolean(b.hasProbation),
      probationDays: b.probationDays !== undefined ? Number(b.probationDays) : 60,
      probationSupervisor: b.probationSupervisor || '',
      probationStartDate: b.probationStartDate || '',
    };
    await prisma.$executeRawUnsafe(
      `INSERT INTO recruitment_interviews (
        id, code, candidate_id, candidate_name, phone, position, department, round,
        interview_date, interview_time, format, location, interviewer, score, result, notes, extra_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, code, candidateId, candidateName, candidatePhone, b.position || '', b.department || '',
      round, b.interviewDate || '', b.interviewTime || '09:00', b.format || 'Trực tiếp',
      b.location || '', interviewers, Number(b.score || 0), result, b.notes || '', JSON.stringify(extra)
    );
    res.status(201).json({ id, code, candidateId, candidateName, candidatePhone, position: b.position || '', round, roundLabel: extra.roundLabel, interviewDate: b.interviewDate || '', interviewTime: b.interviewTime || '09:00', location: b.location || '', interviewers, score: b.score, result, resultLabel: extra.resultLabel, notes: b.notes || '', hasProbation: extra.hasProbation, probationDays: extra.probationDays, probationSupervisor: extra.probationSupervisor, probationStartDate: extra.probationStartDate });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/api/recruitment/interviews/:id', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const { id } = req.params;
    const rows = await prisma.$queryRawUnsafe('SELECT * FROM recruitment_interviews WHERE id = ?', id);
    const existing = rows?.[0];
    if (!existing) return res.status(404).json({ error: 'Not found' });
    let oldExtra = {};
    try { oldExtra = JSON.parse(existing.extra_json || '{}'); } catch { }
    const b = req.body || {};
    const mergedExtra = { ...oldExtra, ...b };
    await prisma.$executeRawUnsafe(
      `UPDATE recruitment_interviews SET
        code = ?, candidate_id = ?, candidate_name = ?, phone = ?, position = ?, department = ?,
        round = ?, interview_date = ?, interview_time = ?, format = ?, location = ?,
        interviewer = ?, score = ?, result = ?, notes = ?, extra_json = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
      b.code ?? existing.code,
      b.candidateId ?? b.candidate_id ?? existing.candidate_id,
      b.candidateName ?? b.candidate_name ?? existing.candidate_name,
      b.candidatePhone ?? b.phone ?? existing.phone,
      b.position ?? existing.position,
      b.department ?? existing.department,
      b.round ?? existing.round,
      b.interviewDate ?? b.interview_date ?? existing.interview_date,
      b.interviewTime ?? b.interview_time ?? existing.interview_time,
      b.format ?? existing.format,
      b.location ?? existing.location,
      b.interviewers ?? b.interviewer ?? existing.interviewer,
      b.score !== undefined ? Number(b.score) : Number(existing.score || 0),
      b.result ?? existing.result,
      b.notes ?? existing.notes,
      JSON.stringify(mergedExtra),
      id
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/recruitment/interviews/:id', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    await prisma.$executeRawUnsafe('DELETE FROM recruitment_interviews WHERE id = ?', req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/recruitment/interviews/bulk-delete', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const { ids } = req.body || {};
    if (Array.isArray(ids)) {
      for (const itemId of ids) {
        await prisma.$executeRawUnsafe('DELETE FROM recruitment_interviews WHERE id = ?', String(itemId));
      }
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── 5. API KẾ HOẠCH ĐÀO TẠO (/api/training/courses) ───────────────────────────
router.get('/api/training/courses', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const rows = await prisma.$queryRawUnsafe('SELECT * FROM training_courses ORDER BY start_date DESC, created_at DESC');
    const data = (rows || []).map((r) => {
      let extra = {};
      try { extra = JSON.parse(r.extra_json || '{}'); } catch { }
      return {
        ...extra,
        ...r,
        id: r.id,
        code: r.code,
        title: r.title,
        category: r.category || 'production_tech',
        categoryLabel: extra.categoryLabel || 'Kỹ thuật sản xuất',
        targetAudience: extra.targetAudience || 'Cán bộ công nhân viên',
        targetDept: extra.targetDept || r.department || 'Toàn công ty',
        instructorType: extra.instructorType || 'internal',
        instructorName: extra.instructorName || r.trainer || '',
        instructorInfo: extra.instructorInfo || '',
        startDate: r.start_date || '',
        endDate: r.end_date || '',
        duration: extra.duration || `${r.duration_hours || 8} giờ`,
        location: r.location || '',
        maxParticipants: Number(extra.maxParticipants ?? r.max_capacity ?? 20),
        enrolledCount: Number(r.enrolled_count || 0),
        passedCount: Number(extra.passedCount ?? 0),
        status: r.status || 'upcoming',
        statusLabel: extra.statusLabel || 'Sắp diễn ra',
        objectives: extra.objectives || r.description || '',
        notes: extra.notes || '',
      };
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/training/courses', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const b = req.body || {};
    const id = b.id || `course-${Date.now()}`;
    const code = b.code || `ĐT-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 900))}`;
    const extra = {
      ...b,
      categoryLabel: b.categoryLabel || 'Kỹ thuật sản xuất',
      targetAudience: b.targetAudience || 'Cán bộ công nhân viên',
      targetDept: b.targetDept || b.department || 'Toàn công ty',
      instructorType: b.instructorType || 'internal',
      instructorName: b.instructorName || b.trainer || '',
      instructorInfo: b.instructorInfo || '',
      duration: b.duration || '02 ngày (12 giờ)',
      maxParticipants: Number(b.maxParticipants ?? 20),
      passedCount: Number(b.passedCount ?? 0),
      statusLabel: b.statusLabel || 'Sắp diễn ra',
      objectives: b.objectives || b.description || '',
      notes: b.notes || '',
    };
    await prisma.$executeRawUnsafe(
      `INSERT INTO training_courses (
        id, code, title, category, department, trainer, format, location, start_date,
        end_date, duration_hours, budget, status, progress, enrolled_count, max_capacity,
        completion_rate, avg_score, description, materials, extra_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      code,
      b.title || '',
      b.category || 'production_tech',
      extra.targetDept,
      extra.instructorName,
      extra.instructorType,
      b.location || '',
      b.startDate || '',
      b.endDate || '',
      12,
      0,
      b.status || 'upcoming',
      0,
      Number(b.enrolledCount || 0),
      extra.maxParticipants,
      0,
      0,
      extra.objectives,
      '',
      JSON.stringify(extra)
    );
    res.status(201).json({ id, code, ...extra });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/api/training/courses/:id', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const { id } = req.params;
    const rows = await prisma.$queryRawUnsafe('SELECT * FROM training_courses WHERE id = ?', id);
    const existing = rows?.[0];
    if (!existing) return res.status(404).json({ error: 'Not found' });
    let oldExtra = {};
    try { oldExtra = JSON.parse(existing.extra_json || '{}'); } catch { }
    const b = req.body || {};
    const mergedExtra = { ...oldExtra, ...b };
    await prisma.$executeRawUnsafe(
      `UPDATE training_courses SET
        code = ?, title = ?, category = ?, department = ?, trainer = ?, format = ?,
        location = ?, start_date = ?, end_date = ?, status = ?,
        enrolled_count = ?, max_capacity = ?, description = ?, extra_json = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
      b.code ?? existing.code,
      b.title ?? existing.title,
      b.category ?? existing.category,
      b.targetDept ?? b.department ?? existing.department,
      b.instructorName ?? b.trainer ?? existing.trainer,
      b.instructorType ?? b.format ?? existing.format,
      b.location ?? existing.location,
      b.startDate ?? b.start_date ?? existing.start_date,
      b.endDate ?? b.end_date ?? existing.end_date,
      b.status ?? existing.status,
      b.enrolledCount !== undefined ? Number(b.enrolledCount) : Number(existing.enrolled_count || 0),
      b.maxParticipants !== undefined ? Number(b.maxParticipants) : Number(existing.max_capacity || 20),
      b.objectives ?? b.description ?? existing.description,
      JSON.stringify(mergedExtra),
      id
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/training/courses/:id', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    await prisma.$executeRawUnsafe('DELETE FROM training_courses WHERE id = ?', req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/training/courses/bulk-delete', async (req, res) => {
  try {
    await ensureHrRecruitmentTables();
    const { ids } = req.body || {};
    if (Array.isArray(ids)) {
      for (const itemId of ids) {
        await prisma.$executeRawUnsafe('DELETE FROM training_courses WHERE id = ?', String(itemId));
      }
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// API TỔNG HỢP CÔNG VÀ TÍNH LƯƠNG (CHUẨN CLIENT-SEAJONG + ĐỒNG BỘ YÊU CẦU CÁ NHÂN)
// ════════════════════════════════════════════════════════════════════════════
const parseHmToMinutes = (hmStr) => {
  if (!hmStr || typeof hmStr !== 'string') return null;
  const parts = hmStr.trim().split(':');
  if (parts.length < 2) return null;
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
};

const extractHmFromDate = (dt) => {
  if (!dt) return null;
  const d = dt instanceof Date ? dt : new Date(dt);
  if (isNaN(d.getTime())) return null;
  return d.getHours() * 60 + d.getMinutes();
};

const computeShiftViolationAndPoints = (
  checkInDt,
  checkOutDt,
  stdInStr,
  stdOutStr,
  lateRules,
  excusedMinutes = 0
) => {
  if (!checkInDt && !checkOutDt) {
    return { points: 0, violationMin: 0, lateMin: 0, earlyMin: 0, isMiss: false, isInsufficient: false };
  }
  if (!checkInDt || !checkOutDt) {
    return { points: 0, violationMin: 0, lateMin: 0, earlyMin: 0, isMiss: true, isInsufficient: false };
  }
  const inMin = extractHmFromDate(checkInDt);
  const outMin = extractHmFromDate(checkOutDt);
  if (inMin === null || outMin === null) {
    return { points: 0, violationMin: 0, lateMin: 0, earlyMin: 0, isMiss: true, isInsufficient: false };
  }
  const duration = outMin - inMin;
  if (duration < 60) {
    return { points: 0, violationMin: 0, lateMin: 0, earlyMin: 0, isMiss: false, isInsufficient: true };
  }
  const stdInMin = parseHmToMinutes(stdInStr) ?? 480;
  const stdOutMin = parseHmToMinutes(stdOutStr) ?? 720;
  const rawLate = Math.max(0, inMin - stdInMin);
  const rawEarly = Math.max(0, stdOutMin - outMin);
  const totalRawViolation = Math.max(0, rawLate + rawEarly - (Number(excusedMinutes) || 0));

  const allowance = Number(lateRules?.allowance ?? 30);
  const t50 = Number(lateRules?.t50 ?? 60);
  let points = 0.5;
  if (totalRawViolation > t50) {
    points = 0.25;
  } else if (totalRawViolation > allowance) {
    points = 0.375;
  }
  return {
    points,
    violationMin: totalRawViolation,
    lateMin: rawLate,
    earlyMin: rawEarly,
    isMiss: false,
    isInsufficient: false,
  };
};

const computeHrAttendanceAndPayroll = async (month, year) => {
  const m = Math.max(1, Math.min(12, parseInt(month, 10) || new Date().getMonth() + 1));
  const y = parseInt(year, 10) || new Date().getFullYear();
  const startDate = new Date(y, m - 1, 1, 0, 0, 0, 0);
  const endDate = new Date(y, m, 0, 23, 59, 59, 999);
  const daysInMonthCount = new Date(y, m, 0).getDate();

  let sundaysCount = 0;
  for (let d = 1; d <= daysInMonthCount; d++) {
    const dayObj = new Date(y, m - 1, d);
    if (dayObj.getDay() === 0) sundaysCount++;
  }
  const calculatedStandardWorkDays = daysInMonthCount - sundaysCount;

  const [
    holidayRulesData,
    laborPolicy,
    employees,
    insuranceHistories,
    insuranceConfig,
    attendances,
    allPersonalRequests,
    payrollRecords,
    posCategories,
    advancePaymentRows,
    paymentOrderRows,
  ] = await Promise.all([
    getResolvedHolidayRules().catch(() => DEFAULT_HOLIDAY_RULES_DATA_SERVER),
    prisma.laborPolicy
      .findFirst({ where: { type: { in: ['labor_rules', 'labor_regulation'] } } })
      .catch(() => null),
    prisma.employee.findMany({
      where: { status: { not: 'resigned' } },
      include: {
        attendanceConfirmations: { where: { month: m, year: y } },
        payrollConfirmations: { where: { month: m, year: y } },
      },
      orderBy: [{ departmentName: 'asc' }, { fullName: 'asc' }],
    }),
    prisma.insuranceHistory.findMany({ where: { month: m, year: y } }).catch(() => []),
    prisma.insuranceConfig
      .findFirst({ where: { isActive: true }, orderBy: { createdAt: 'desc' } })
      .catch(() => null),
    prisma.attendance.findMany({
      where: { date: { gte: startDate, lte: endDate } },
    }),
    prisma.personalRequest.findMany({
      orderBy: { createdAt: 'asc' },
    }),
    prisma.payroll.findMany({
      where: { thang: m, nam: y },
    }),
    prisma.category.findMany({
      where: { type: 'position' },
      select: { code: true, name: true },
    }),
    prisma.$queryRawUnsafe(`SELECT id, code, employee_name, employee_code, status, review_status, project, amount, approved_amount, requested_date, deadline_refund, created_at FROM advance_payments`).catch(() => []),
    prisma.$queryRawUnsafe(`SELECT ref_code, status, executed_date FROM payment_orders WHERE ref_code IS NOT NULL AND ref_code != ''`).catch(() => []),
  ]);

  const posMap = new Map(posCategories.map((p) => [p.code, p.name]));
  const advPayByCode = new Map();
  (Array.isArray(advancePaymentRows) ? advancePaymentRows : []).forEach((ap) => {
    if (ap.code) advPayByCode.set(ap.code, ap);
    if (ap.id) advPayByCode.set(ap.id, ap);
  });
  const disbursedRefCodes = new Set();
  const disbursedInfoByRef = new Map();
  (Array.isArray(paymentOrderRows) ? paymentOrderRows : []).forEach((po) => {
    if (String(po.status || '').toLowerCase() === 'completed' && po.ref_code) {
      disbursedRefCodes.add(po.ref_code);
      disbursedInfoByRef.set(po.ref_code, { executedDate: po.executed_date || '' });
    }
  });

  // Trích xuất bản đồ các ngày nghỉ lễ được hưởng nguyên lương từ Nội quy lao động (holiday_rules)
  const paidHolidaysMap = extractPaidHolidaysMap(holidayRulesData, y);

  const defaultRules = {
    summer: { inMorning: '08:00', outLunch: '12:00', inAfternoon: '13:30', outAfternoon: '17:30' },
    winter: { enabled: false, inMorning: '08:30', outLunch: '12:00', inAfternoon: '13:00', outAfternoon: '17:00' },
    late: { allowance: 30, t75: 30, t50: 60 },
    ot: { weekday: 1.5, sat: 2, sun: 2, hol: 3, min: 30 },
  };
  let rules = { ...defaultRules };
  if (laborPolicy?.content) {
    try {
      const parsed = JSON.parse(laborPolicy.content);
      if (parsed && Array.isArray(parsed.shifts)) {
        const activeShift =
          parsed.shifts.find((s) => s.id === parsed.selectedShiftId) || parsed.shifts[0];
        if (activeShift) {
          rules.summer = {
            inMorning: activeShift.morningStart || '08:00',
            outLunch: activeShift.morningEnd || '12:00',
            inAfternoon: activeShift.afternoonStart || '13:30',
            outAfternoon: activeShift.afternoonEnd || '17:30',
          };
        }
        if (parsed.overtimeRule) {
          rules.ot = {
            weekday: Number(parsed.overtimeRule.weekdayRatePercent || 150) / 100,
            sat: Number(parsed.overtimeRule.weekendRatePercent || 200) / 100,
            sun: Number(parsed.overtimeRule.weekendRatePercent || 200) / 100,
            hol: Number(parsed.overtimeRule.holidayRatePercent || 300) / 100,
            min: Number(parsed.overtimeRule.minOvertimeMinutes || 30),
          };
        }
      } else {
        rules = { ...defaultRules, ...parsed };
      }
    } catch { }
  }

  const insuranceMap = new Map();
  insuranceHistories.forEach((ih) => insuranceMap.set(ih.employeeId, ih));
  const employerRate = insuranceConfig
    ? (insuranceConfig.employerBhxh || 0) +
    (insuranceConfig.employerBhyt || 0) +
    (insuranceConfig.employerBhtn || 0)
    : 21.5;
  const employeeRate = insuranceConfig
    ? (insuranceConfig.employeeBhxh || 0) +
    (insuranceConfig.employeeBhyt || 0) +
    (insuranceConfig.employeeBhtn || 0)
    : 10.5;

  const payrollMap = new Map(payrollRecords.map((p) => [p.employeeId, p]));

  const attByEmpAndDate = new Map();
  attendances.forEach((a) => {
    const dStr = formatDateYmd(a.date);
    if (!dStr) return;
    attByEmpAndDate.set(`${a.employeeId}_${dStr}`, a);
  });

  const reqsByEmp = new Map();
  allPersonalRequests.forEach((r) => {
    const list = reqsByEmp.get(r.employeeId) || [];
    list.push(r);
    reqsByEmp.set(r.employeeId, list);
  });

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const nowEnd = new Date();
  nowEnd.setHours(23, 59, 59, 999);
  const dowMap = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

  const departments = {};

  for (const emp of employees) {
    const deptName = emp.departmentName || 'Khối Văn phòng';
    if (!departments[deptName]) {
      departments[deptName] = [];
    }

    const empReqs = reqsByEmp.get(emp.id) || [];
    const { leaveMapByDate } = buildEmployeeLeaveSchedule(empReqs);

    // Build map of late_early & overtime requests by date (YYYY-MM-DD)
    const lateEarlyByDate = new Map();
    const overtimeByDate = new Map();
    let approvedAdvanceTotal = 0;
    const countedAdvanceKeys = new Set();

    for (const reqItem of empReqs) {
      let details = {};
      try {
        details =
          typeof reqItem.details === 'string'
            ? JSON.parse(reqItem.details)
            : reqItem.details || {};
      } catch { }

      const statusLower = String(reqItem.status || details.status || 'pending').toLowerCase();
      const rawType = String(details.type || reqItem.type || '').toLowerCase();

      // Tạm ứng đã duyệt VÀ ĐÃ XÁC NHẬN CHI TIỀN (disbursed) trong tháng: chỉ khấu trừ khi có lựa chọn Trừ tạm ứng vào lương
      if (
        (rawType === 'advance' || rawType === 'salary-advance' || rawType === 'salary_advance' || rawType === 'advance_payment') &&
        (statusLower === 'approved' || statusLower === 'completed')
      ) {
        const reqCode = details.code || reqItem.id;
        countedAdvanceKeys.add(String(reqItem.id));
        if (reqCode) countedAdvanceKeys.add(String(reqCode));
        const apRow = advPayByCode.get(reqCode) || advPayByCode.get(reqItem.id);
        const isDeductFromSalary =
          details.deductFromSalary !== undefined
            ? Boolean(details.deductFromSalary)
            : String(apRow?.project || '').toLowerCase().includes('lương') || rawType === 'salary-advance' || rawType === 'salary_advance';
        const poDisbInfo = disbursedInfoByRef.get(reqCode) || disbursedInfoByRef.get(reqItem.id);
        const isDisbursed = Boolean(
          details.isDisbursed ||
          String(apRow?.review_status || '').toLowerCase() === 'disbursed' ||
          disbursedRefCodes.has(reqCode) ||
          disbursedRefCodes.has(reqItem.id)
        );
        const isSettled = Boolean(details.settled || details.isRefunded || statusLower === 'completed');
        if (isDeductFromSalary && isDisbursed && !isSettled) {
          let matchSelectedMonth = false;
          const rawDeductYm = String(details.deductSalaryMonth || '').trim();
          const ymMatch = rawDeductYm.match(/^(\d{4})-(\d{1,2})$/);
          if (ymMatch) {
            matchSelectedMonth = Number(ymMatch[1]) === y && Number(ymMatch[2]) === m;
          } else {
            // Ưu tiên tháng chi tiền thực tế (executed_date / disbursedAt), sau đó mới tới hạn hoàn ứng / ngày tạo
            const advDate = parseFlexibleDate(
              poDisbInfo?.executedDate ||
              details.disbursedAt ||
              details.advanceDueDate ||
              details.deadlineRefund ||
              reqItem.endDate ||
              reqItem.startDate ||
              reqItem.createdAt
            );
            matchSelectedMonth = Boolean(advDate && advDate.getFullYear() === y && advDate.getMonth() + 1 === m);
          }
          if (matchSelectedMonth) {
            const deductAmt = Number(
              apRow?.approved_amount || details.approvedAmount || details.advanceAmount || details.amount || apRow?.amount || 0
            );
            approvedAdvanceTotal += deductAmt;
          }
        }
      }

      // Đi muộn / về sớm
      if (
        rawType === 'late_early' ||
        rawType === 'late-early' ||
        rawType === 'late' ||
        rawType === 'early'
      ) {
        const dt = parseFlexibleDate(details.lateEarlyDate || details.date || reqItem.startDate);
        const dStr = dt ? formatDateYmd(dt) : null;
        if (dStr) {
          const leType = details.lateEarlyType || (rawType === 'early' ? 'early' : 'late');
          const targetTime =
            details.lateEarlyTargetTime ||
            details.time ||
            details.requestedTime ||
            (leType === 'early' ? '17:00' : '08:30');
          const minutes = Number(details.lateEarlyMinutes || details.minutes || 30);
          const existingLe = lateEarlyByDate.get(dStr);
          if (!existingLe || statusLower === 'approved') {
            lateEarlyByDate.set(dStr, {
              id: reqItem.id,
              status: statusLower,
              lateEarlyType: leType,
              targetTime,
              minutes,
              reason: reqItem.reason || details.content || details.title || '',
            });
          }
        }
      }

      // Làm thêm giờ (Overtime)
      if (
        (rawType === 'overtime' ||
          String(details.title || reqItem.reason || '').toLowerCase().includes('làm thêm giờ')) &&
        statusLower === 'approved'
      ) {
        const dt = parseFlexibleDate(details.date || reqItem.startDate);
        const dStr = dt ? formatDateYmd(dt) : null;
        if (dStr) {
          const hoursMatch = String(details.title || reqItem.reason || '').match(/(\d+(?:\.\d+)?)\s*giờ/i);
          const hours = Number(details.otHours || details.totalHours || (hoursMatch ? hoursMatch[1] : 2));
          overtimeByDate.set(dStr, {
            id: reqItem.id,
            hours,
            reason: reqItem.reason || details.content || details.title || '',
          });
        }
      }
    }

    const days = [];
    for (let d = 1; d <= daysInMonthCount; d++) {
      const dayDate = new Date(y, m - 1, d, 0, 0, 0, 0);
      const dateStr = formatDateYmd(dayDate);

      const holidayInfo = paidHolidaysMap.get(dateStr) || null;
      const isHoliday = Boolean(holidayInfo);

      const leaveInfo = leaveMapByDate.get(dateStr);
      const lateEarlyInfo = lateEarlyByDate.get(dateStr);
      const otInfo = overtimeByDate.get(dateStr);
      const att = attByEmpAndDate.get(`${emp.id}_${dateStr}`);

      if (dayDate > nowEnd && !isHoliday && !(leaveInfo && leaveInfo.status === 'approved')) {
        days.push({
          code: null,
          workday: 0,
          leaveDays: 0,
          otHours: 0,
          violationMinutes: 0,
          registeredLunch: Boolean(att?.registeredLunch),
          registeredDinner: Boolean(att?.registeredDinner),
          label:
            leaveInfo && leaveInfo.status === 'pending'
              ? `[Đang chờ duyệt] ${leaveInfo.leaveCategoryLabel}`
              : '',
        });
        continue;
      }

      if (isHoliday) {
        const holOtHours = otInfo ? Number(otInfo.hours || 0) * Number(rules.ot?.hol || 3) : 0;
        const holidayTitle = holidayInfo?.name || holidayInfo?.periodName || 'Nghỉ Lễ / Tết';
        days.push({
          code: 'L',
          workday: 1.0,
          leaveDays: 0,
          otHours: holOtHours,
          violationMinutes: 0,
          registeredLunch: Boolean(att?.registeredLunch),
          registeredDinner: Boolean(att?.registeredDinner),
          label: `${holidayTitle} (Hưởng nguyên lương: 1.0 công)${holOtHours > 0 ? ` • Làm thêm ngày lễ: ${holOtHours.toFixed(1)}h` : ''}`,
        });
        continue;
      }

      // Chủ nhật
      if (dayDate.getDay() === 0) {
        const otHrs = otInfo ? Number(otInfo.hours || 0) * Number(rules.ot?.sun || 2) : 0;
        days.push({
          code: otHrs > 0 ? 'OT' : 'CN',
          workday: 0,
          leaveDays: 0,
          otHours: otHrs,
          violationMinutes: 0,
          registeredLunch: Boolean(att?.registeredLunch),
          registeredDinner: Boolean(att?.registeredDinner),
          label: otHrs > 0 ? `Chủ nhật • Làm thêm giờ (${otHrs}h)` : 'Chủ nhật',
        });
        continue;
      }

      // Cấu hình giờ chuẩn theo mùa + áp dụng đơn xin đi muộn / về sớm đã được phê duyệt
      let baseCfg = rules.summer || defaultRules.summer;
      if (rules.winter?.enabled && [11, 12, 1, 2, 3].includes(m)) {
        baseCfg = rules.winter;
      }
      const shiftCfg = { ...baseCfg };
      let excusedMorningMin = 0;
      let excusedAfternoonMin = 0;
      let lateEarlyTooltip = '';

      if (lateEarlyInfo) {
        const typeLabel = lateEarlyInfo.lateEarlyType === 'early' ? 'Về sớm' : 'Đi muộn';
        if (lateEarlyInfo.status === 'approved') {
          lateEarlyTooltip = `[Đã duyệt] ${typeLabel} (${lateEarlyInfo.minutes}p - ${lateEarlyInfo.targetTime})`;
          const tMin = parseHmToMinutes(lateEarlyInfo.targetTime);
          if (lateEarlyInfo.lateEarlyType === 'late') {
            if (tMin !== null && tMin >= 12 * 60) {
              shiftCfg.inAfternoon = lateEarlyInfo.targetTime;
              excusedAfternoonMin = lateEarlyInfo.minutes;
            } else {
              shiftCfg.inMorning = lateEarlyInfo.targetTime;
              excusedMorningMin = lateEarlyInfo.minutes;
            }
          } else {
            if (tMin !== null && tMin <= 13 * 60) {
              shiftCfg.outLunch = lateEarlyInfo.targetTime;
              excusedMorningMin = lateEarlyInfo.minutes;
            } else {
              shiftCfg.outAfternoon = lateEarlyInfo.targetTime;
              excusedAfternoonMin = lateEarlyInfo.minutes;
            }
          }
        } else if (lateEarlyInfo.status === 'pending') {
          lateEarlyTooltip = `[Chờ duyệt] ${typeLabel} (${lateEarlyInfo.minutes}p)`;
        }
      }

      // 1. Trường hợp có đơn xin nghỉ phép ĐÃ DUYỆT (Cả ngày hoặc Nửa ngày)
      if (leaveInfo && leaveInfo.status === 'approved') {
        const lvCode =
          leaveInfo.leaveCategory === 'sick'
            ? 'BHXH'
            : leaveInfo.isPaidLeave
              ? 'P'
              : 'KL';

        if (leaveInfo.leaveSession === 'all_day') {
          days.push({
            code: lvCode,
            workday: Number(leaveInfo.paidCredit || 0),
            leaveDays: 1.0,
            otHours: otInfo ? Number(otInfo.hours || 0) * Number(rules.ot?.weekday || 1.5) : 0,
            violationMinutes: 0,
            registeredLunch: Boolean(att?.registeredLunch),
            registeredDinner: Boolean(att?.registeredDinner),
            label: `[Đã duyệt] ${leaveInfo.leaveCategoryLabel} (Cả ngày: ${Number(leaveInfo.paidCredit || 0).toFixed(1)} công)`,
          });
          continue;
        }

        // Nghỉ nửa ngày (Buổi sáng hoặc Buổi chiều)
        if (leaveInfo.leaveSession === 'morning') {
          const aftCalc = computeShiftViolationAndPoints(
            att?.checkInAfternoon,
            att?.checkOutAfternoon,
            shiftCfg.inAfternoon,
            shiftCfg.outAfternoon,
            rules.late,
            excusedAfternoonMin
          );
          const totalWorkday = Math.min(
            1.0,
            Number(leaveInfo.morningPaidCredit || 0) + aftCalc.points
          );
          days.push({
            code: lvCode,
            workday: totalWorkday,
            leaveDays: 0.5,
            otHours: otInfo ? Number(otInfo.hours || 0) * Number(rules.ot?.weekday || 1.5) : 0,
            violationMinutes: aftCalc.violationMin,
            registeredLunch: Boolean(att?.registeredLunch),
            registeredDinner: Boolean(att?.registeredDinner),
            label: `Sáng: ${leaveInfo.leaveCategoryLabel} (${leaveInfo.morningPaidCredit} công) • Chiều: Đi làm (${aftCalc.points} công)`,
          });
          continue;
        }

        if (leaveInfo.leaveSession === 'afternoon') {
          const mornCalc = computeShiftViolationAndPoints(
            att?.checkInMorning,
            att?.checkOutMorning,
            shiftCfg.inMorning,
            shiftCfg.outLunch,
            rules.late,
            excusedMorningMin
          );
          const totalWorkday = Math.min(
            1.0,
            mornCalc.points + Number(leaveInfo.afternoonPaidCredit || 0)
          );
          days.push({
            code: lvCode,
            workday: totalWorkday,
            leaveDays: 0.5,
            otHours: otInfo ? Number(otInfo.hours || 0) * Number(rules.ot?.weekday || 1.5) : 0,
            violationMinutes: mornCalc.violationMin,
            registeredLunch: Boolean(att?.registeredLunch),
            registeredDinner: Boolean(att?.registeredDinner),
            label: `Sáng: Đi làm (${mornCalc.points} công) • Chiều: ${leaveInfo.leaveCategoryLabel} (${leaveInfo.afternoonPaidCredit} công)`,
          });
          continue;
        }
      }

      // 2. Ngày làm việc bình thường (hoặc đơn nghỉ đang chờ duyệt / bị từ chối)
      const mornCalc = computeShiftViolationAndPoints(
        att?.checkInMorning,
        att?.checkOutMorning,
        shiftCfg.inMorning,
        shiftCfg.outLunch,
        rules.late,
        excusedMorningMin
      );
      const aftCalc = computeShiftViolationAndPoints(
        att?.checkInAfternoon,
        att?.checkOutAfternoon,
        shiftCfg.inAfternoon,
        shiftCfg.outAfternoon,
        rules.late,
        excusedAfternoonMin
      );

      let workPoints = mornCalc.points + aftCalc.points;
      let totalViolation = mornCalc.violationMin + aftCalc.violationMin;

      // Fallback nếu bản ghi Attendance đã được tạo sẵn với status === 'valid' / 'present' mà không lưu chi tiết giờ
      if (
        workPoints === 0 &&
        att &&
        ['valid', 'present', 'OK'].includes(String(att.status || '')) &&
        !att.checkInMorning &&
        !att.checkInAfternoon
      ) {
        workPoints = 1.0;
      }

      const otHrs = otInfo ? Number(otInfo.hours || 0) * Number(rules.ot?.weekday || 1.5) : 0;

      let code = null;
      if (workPoints > 0) {
        if (totalViolation > Number(rules.late?.t50 ?? 60)) {
          code = 'ERR';
        } else if (totalViolation > Number(rules.late?.allowance ?? 30)) {
          code = 'WARN';
        } else {
          code = dowMap[dayDate.getDay()];
        }
      } else if (mornCalc.isInsufficient || aftCalc.isInsufficient) {
        code = 'ERR';
      } else if (dayDate <= today) {
        code = '-';
      }

      const labelParts = [];
      if (workPoints > 0) labelParts.push(`Công thực tế: ${workPoints.toFixed(2)} ngày`);
      if (totalViolation > 0) labelParts.push(`Vi phạm: ${totalViolation} phút`);
      if (lateEarlyTooltip) labelParts.push(lateEarlyTooltip);
      if (leaveInfo && leaveInfo.status === 'pending') {
        labelParts.push(`[Chờ duyệt] ${leaveInfo.leaveCategoryLabel}`);
      } else if (leaveInfo && leaveInfo.status === 'rejected' && workPoints === 0) {
        labelParts.push(`[Vắng mặt chưa được chấp thuận - Đơn nghỉ bị từ chối]`);
      }
      if (otHrs > 0) labelParts.push(`Làm thêm giờ: ${otHrs.toFixed(1)}h`);

      days.push({
        code,
        workday: dayDate > nowEnd ? 0 : workPoints,
        leaveDays: 0,
        otHours: otHrs,
        violationMinutes: totalViolation,
        registeredLunch: Boolean(att?.registeredLunch),
        registeredDinner: Boolean(att?.registeredDinner),
        label: labelParts.join(' • '),
      });
    }

    const totalWorkdaysInMonth = days.reduce((acc, a) => acc + (a?.workday || 0), 0);
    const totalOtInMonth = days.reduce((acc, a) => acc + (a?.otHours || 0), 0);
    const empBaseSalary = emp.baseSalary || 0;
    const empMealAllowance = emp.mealAllowance || 0;
    const empFuelAllowance = emp.fuelAllowance || 0;
    const empPhoneAllowance = emp.phoneAllowance || 0;
    const empSeniorityAllowance = emp.seniorityAllowance || 0;

    const grossSalaryInMonth =
      (empBaseSalary / (calculatedStandardWorkDays || 26)) * totalWorkdaysInMonth +
      empMealAllowance * totalWorkdaysInMonth +
      (totalWorkdaysInMonth > 0
        ? empFuelAllowance + empPhoneAllowance + empSeniorityAllowance
        : 0) +
      totalOtInMonth * (empBaseSalary / (calculatedStandardWorkDays || 26) / 8);

    const isEnrolled = Boolean(
      emp.isInsuranceEnrolled ||
      (emp.socialInsuranceNumber && emp.socialInsuranceNumber.trim() !== '') ||
      (emp.insuranceSalary && emp.insuranceSalary > 0)
    );
    let insuranceDeduction = 0;
    let employerContribution = 0;
    if (isEnrolled) {
      const hist = insuranceMap.get(emp.id);
      const insSalary = Number(emp.insuranceSalary || hist?.insuranceSalary || 0);
      insuranceDeduction =
        insSalary > 0
          ? Math.round((insSalary * employeeRate) / 100)
          : Number(hist?.employeeAmount || 0);
      employerContribution =
        insSalary > 0
          ? Math.round((insSalary * employerRate) / 100)
          : Number(hist?.employerAmount || 0);
    }

    // Đảm bảo tính cả các phiếu tạm ứng tạo trực tiếp từ trang Quản lý tạm ứng (advance_payments) không có bản ghi PersonalRequest
    const empNameNorm = String(emp.fullName || '').trim().toLowerCase();
    const empCodeNorm = String(emp.code || '').trim().toLowerCase();
    for (const ap of Array.isArray(advancePaymentRows) ? advancePaymentRows : []) {
      const apIdStr = String(ap.id || '');
      const apCodeStr = String(ap.code || '');
      if ((apIdStr && countedAdvanceKeys.has(apIdStr)) || (apCodeStr && countedAdvanceKeys.has(apCodeStr))) {
        continue;
      }
      const apCodeMatch = empCodeNorm && String(ap.employee_code || '').trim().toLowerCase() === empCodeNorm;
      const apNameMatch = empNameNorm && String(ap.employee_name || '').trim().toLowerCase() === empNameNorm;
      if (!apCodeMatch && !apNameMatch) continue;

      const apStatus = String(ap.status || '').toLowerCase();
      const isDeductFromSalary = String(ap.project || '').toLowerCase().includes('lương');
      const poDisbInfo = disbursedInfoByRef.get(apCodeStr) || disbursedInfoByRef.get(apIdStr);
      const isDisbursed = Boolean(
        String(ap.review_status || '').toLowerCase() === 'disbursed' ||
        disbursedRefCodes.has(apCodeStr) ||
        disbursedRefCodes.has(apIdStr)
      );
      if (apStatus === 'approved' && isDeductFromSalary && isDisbursed) {
        const advDate = parseFlexibleDate(
          poDisbInfo?.executedDate || ap.deadline_refund || ap.requested_date || ap.created_at
        );
        if (advDate && advDate.getFullYear() === y && advDate.getMonth() + 1 === m) {
          approvedAdvanceTotal += Number(ap.approved_amount || ap.amount || 0);
        }
      }
    }

    // Đảm bảo tổng khấu trừ (BHXH người lao động + tạm ứng) không vượt quá tổng thu nhập thực tế trong kỳ (tránh thực lĩnh âm)
    const maxAllowedAdvance = Math.max(0, Math.round(grossSalaryInMonth - insuranceDeduction));
    const safeAdvanceDeduction = Math.min(approvedAdvanceTotal, maxAllowedAdvance);

    departments[deptName].push({
      id: emp.id,
      code: emp.code,
      fullName: emp.fullName,
      position: emp.position,
      positionTitle: posMap.get(emp.position) || emp.position || 'Nhân viên',
      departmentName: deptName,
      avatarUrl: emp.avatarUrl,
      baseSalary: empBaseSalary,
      insuranceDeduction,
      employerContribution,
      advanceDeduction: safeAdvanceDeduction,
      totalDisbursedAdvance: Math.round(approvedAdvanceTotal),
      remainingAdvanceDebt: Math.max(0, Math.round(approvedAdvanceTotal - safeAdvanceDeduction)),
      mealAllowance: empMealAllowance,
      fuelAllowance: totalWorkdaysInMonth > 0 ? empFuelAllowance : 0,
      phoneAllowance: totalWorkdaysInMonth > 0 ? empPhoneAllowance : 0,
      seniorityAllowance: totalWorkdaysInMonth > 0 ? empSeniorityAllowance : 0,
      userId: emp.userId,
      attendance: days,
      payrollStatus: payrollMap.get(emp.id)?.trangThai || null,
      isConfirmed: Boolean(emp.attendanceConfirmations && emp.attendanceConfirmations.length > 0),
      isPayrollConfirmed: Boolean(emp.payrollConfirmations && emp.payrollConfirmations.length > 0),
    });
  }

  const todayIndex =
    today.getFullYear() === y && today.getMonth() + 1 === m ? today.getDate() - 1 : -1;
  const totalEmployees = employees.length;
  let presentToday = 0;
  let absentToday = 0;
  let leaveToday = 0;
  let totalViolationMinutes = 0;

  const departmentList = Object.entries(departments).map(([name, emps]) => {
    if (todayIndex >= 0) {
      emps.forEach((emp) => {
        const st = emp.attendance[todayIndex]?.code;
        if (['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'OK', 'WARN', 'ERR'].includes(st)) {
          presentToday++;
        } else if (['P', 'KL', 'BHXH'].includes(st)) {
          leaveToday++;
        } else if (st === '-') {
          absentToday++;
        }
      });
    }

    emps.forEach((emp) => {
      totalViolationMinutes += emp.attendance.reduce(
        (acc, a) => acc + (a?.violationMinutes || 0),
        0
      );
    });

    return {
      id: name,
      name,
      employees: emps,
    };
  });

  const isAccountingPending =
    payrollRecords.length > 0
      ? payrollRecords.some((p) => p.trangThai === 'Chờ kế toán duyệt')
      : false;
  const isAccountingRejected =
    payrollRecords.length > 0
      ? payrollRecords.some((p) => p.trangThai === 'Kế toán từ chối')
      : false;
  const isAccountingApproved =
    payrollRecords.length > 0
      ? payrollRecords.some((p) =>
        ['Kế toán đã duyệt', 'Chờ Giám đốc duyệt', 'Giám đốc đã duyệt', 'Đã duyệt'].includes(
          p.trangThai
        )
      )
      : false;
  const isDirectorSubmitted =
    payrollRecords.length > 0
      ? payrollRecords.some((p) =>
        ['Chờ Giám đốc duyệt', 'Giám đốc đã duyệt', 'Đã duyệt'].includes(p.trangThai)
      )
      : false;
  const isDirectorApproved =
    payrollRecords.length > 0
      ? payrollRecords.some((p) => ['Giám đốc đã duyệt', 'Đã duyệt'].includes(p.trangThai))
      : false;

  const firstApproved = payrollRecords.find((p) =>
    ['Đã duyệt', 'Giám đốc đã duyệt'].includes(p.trangThai)
  );
  const firstStatus = firstApproved?.trangThai || payrollRecords[0]?.trangThai || null;

  return {
    departments: departmentList,
    isAccountingPending,
    isAccountingRejected,
    isAccountingApproved,
    isDirectorSubmitted,
    isDirectorApproved,
    payrollStatus: firstStatus,
    stats: {
      totalEmployees,
      presentToday,
      absentToday,
      leaveToday,
      totalViolationMinutes,
      workDays: calculatedStandardWorkDays,
    },
  };
};

router.get('/api/hr/attendance-payroll', async (req, res) => {
  try {
    const month = parseInt(req.query.month, 10) || new Date().getMonth() + 1;
    const year = parseInt(req.query.year, 10) || new Date().getFullYear();
    const result = await computeHrAttendanceAndPayroll(month, year);
    res.json(result);
  } catch (err) {
    console.error('Lỗi GET /api/hr/attendance-payroll:', err);
    res.status(500).json({ error: err.message });
  }
});

const upsertMonthPayrollRecords = async (month, year, targetStatus) => {
  const m = parseInt(month, 10) || new Date().getMonth() + 1;
  const y = parseInt(year, 10) || new Date().getFullYear();
  const data = await computeHrAttendanceAndPayroll(m, y);
  const stdDays = data.stats.workDays || 26;
  let updatedCount = 0;

  // Tải danh sách người phụ thuộc giảm trừ gia cảnh TNCN (6,2tr/người/tháng - NQ 110/2025/UBTVQH15)
  const depCountMap = new Map();
  try {
    const depRows = await prisma.$queryRawUnsafe(
      `SELECT employee_id, employee_code, COUNT(*) as cnt FROM tax_pit_dependents WHERE is_active = 1 GROUP BY employee_id, employee_code`
    );
    for (const r of depRows || []) {
      const cnt = Number(r.cnt) || 0;
      if (r.employee_id) depCountMap.set(String(r.employee_id), (depCountMap.get(String(r.employee_id)) || 0) + cnt);
      if (r.employee_code) depCountMap.set(String(r.employee_code), (depCountMap.get(String(r.employee_code)) || 0) + cnt);
    }
  } catch {
    // Bảng tax_pit_dependents chưa khởi tạo hoặc rỗng
  }

  for (const dept of data.departments) {
    for (const emp of dept.employees) {
      const cong = emp.attendance.reduce((acc, a) => acc + (a?.workday || 0), 0);
      const phep = emp.attendance.reduce((acc, a) => acc + (a?.leaveDays || 0), 0);
      const ot = emp.attendance.reduce((acc, a) => acc + (a?.otHours || 0), 0);
      const salary = emp.baseSalary || 0;
      const mealTotal = (emp.mealAllowance || 0) * cong;
      const otherAllowances =
        (emp.fuelAllowance || 0) + (emp.phoneAllowance || 0) + (emp.seniorityAllowance || 0);
      const allowances = mealTotal + otherAllowances;
      const salaryTheoCong = (salary / stdDays) * cong;
      const otSalary = ot * (salary / stdDays / 8);
      const khauTruBH = emp.insuranceDeduction ?? 0;
      const chiPhiCty = emp.employerContribution ?? 0;
      const tamUng = emp.advanceDeduction ?? 0;

      const existing = await prisma.payroll.findFirst({
        where: { employeeId: emp.id, thang: m, nam: y },
      });

      const thuong = existing ? Number(existing.thuong || 0) : 0;
      const grossIncome = salaryTheoCong + allowances + otSalary + thuong;
      const depCount =
        depCountMap.get(String(emp.id)) ||
        (emp.code ? depCountMap.get(String(emp.code)) : 0) ||
        0;
      // Tính thuế TNCN 2026 chuẩn Luật 109/2025/QH15 & NQ 110/2025/UBTVQH15 (15,5tr + 6,2tr/NPT + biểu 5 bậc)
      const pitResult = calculatePit2026(grossIncome, khauTruBH, depCount);
      const thueTNCN = pitResult.pitTax;
      const net = Math.max(
        0,
        Math.round(grossIncome - khauTruBH - thueTNCN - tamUng)
      );
      const tongChiPhi = Math.round(grossIncome + chiPhiCty);

      if (existing) {
        await prisma.payroll.update({
          where: { id: existing.id },
          data: {
            ngayCong: Number(cong.toFixed(2)),
            ngayNghiPhep: Number(phep.toFixed(1)),
            gioLamThem: Number(ot.toFixed(1)),
            luongCoBan: salary,
            phuCap: Math.round(allowances),
            luongLamThem: Math.round(otSalary),
            khauTruBH: Math.round(khauTruBH),
            thueTNCN,
            khauTruKhac: Math.round(tamUng),
            luongThucNhan: net,
            chiPhiCtyDong: Math.round(chiPhiCty),
            tongChiPhiCty: tongChiPhi,
            ...(targetStatus ? { trangThai: targetStatus } : {}),
          },
        });
      } else {
        await prisma.payroll.create({
          data: {
            employeeId: emp.id,
            thang: m,
            nam: y,
            ngayCong: Number(cong.toFixed(2)),
            ngayNghiPhep: Number(phep.toFixed(1)),
            gioLamThem: Number(ot.toFixed(1)),
            luongCoBan: salary,
            phuCap: Math.round(allowances),
            thuong: 0,
            luongLamThem: Math.round(otSalary),
            khauTruBH: Math.round(khauTruBH),
            thueTNCN,
            khauTruKhac: Math.round(tamUng),
            luongThucNhan: net,
            chiPhiCtyDong: Math.round(chiPhiCty),
            tongChiPhiCty: tongChiPhi,
            trangThai: targetStatus || 'Bản nháp',
          },
        });
      }
      updatedCount++;
    }
  }

  // Tự động đồng bộ sang bộ máy Tài chính - Kế toán (monthly_payrolls, Sổ nhật ký chung & Báo cáo tài chính)
  try {
    const mm = String(m).padStart(2, '0');
    const compactMonth = `${y}${mm}`;
    const todayStr = new Date().toISOString().slice(0, 10);

    // Khi Ban Giám đốc phê duyệt bảng lương ('Đã duyệt'), tự động sinh Lệnh chi tiền lương & Lệnh chi BHXH chờ chi
    if (targetStatus === 'Đã duyệt') {
      const monthRows = await prisma.payroll.findMany({ where: { thang: m, nam: y } });
      const totalNetSalary = Math.round(monthRows.reduce((s, r) => s + (Number(r.luongThucNhan) || 0), 0));
      const totalInsPayable = Math.round(
        monthRows.reduce((s, r) => s + (Number(r.khauTruBH) || 0) + (Number(r.chiPhiCtyDong) || 0), 0)
      );

      if (totalNetSalary > 0) {
        const salOrderCode = `LC-LUONG-${compactMonth}`;
        await prisma.$executeRawUnsafe(
          `INSERT INTO payment_orders (
            id, order_code, ref_type, ref_id, ref_code, title, beneficiary_name, beneficiary_code,
            department, amount, payment_method, purpose, approved_by, approved_date,
            approval_note, status, status_label, due_date, created_at, updated_at
          ) VALUES (?, ?, 'payroll', ?, ?, ?, ?, 'CBNV', 'Hành chính - Nhân sự', ?, 'bank_transfer', ?, 'Ban Giám đốc', ?, 'Đã phê duyệt bảng lương tháng', 'pending', 'Chờ chi tiền', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
          ON CONFLICT(order_code) DO UPDATE SET
            amount = CASE WHEN status = 'pending' THEN excluded.amount ELSE amount END,
            updated_at = CURRENT_TIMESTAMP`,
          `PO-SAL-${compactMonth}`,
          salOrderCode,
          `BL-${compactMonth}`,
          `BL-${compactMonth}`,
          `Chi trả lương & phụ cấp thực lĩnh kỳ ${mm}/${y} (${monthRows.length} nhân sự)`,
          `Tập thể CBNV (${monthRows.length} NS)`,
          totalNetSalary,
          `Thanh toán tiền lương & phụ cấp thực lĩnh tháng ${mm}/${y} theo bảng lương đã phê duyệt`,
          todayStr,
          todayStr
        ).catch(() => {});
      }

      if (totalInsPayable > 0) {
        const insOrderCode = `LC-BHXH-${compactMonth}`;
        await prisma.$executeRawUnsafe(
          `INSERT INTO payment_orders (
            id, order_code, ref_type, ref_id, ref_code, title, beneficiary_name, beneficiary_code,
            department, amount, payment_method, purpose, approved_by, approved_date,
            approval_note, status, status_label, due_date, created_at, updated_at
          ) VALUES (?, ?, 'insurance', ?, ?, ?, 'Cơ quan Bảo hiểm Xã hội', 'BHXH-VN', 'Hành chính - Nhân sự', ?, 'bank_transfer', ?, 'Ban Giám đốc', ?, 'Trích nộp BHXH bắt buộc theo bảng lương', 'pending', 'Chờ chi tiền', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
          ON CONFLICT(order_code) DO UPDATE SET
            amount = CASE WHEN status = 'pending' THEN excluded.amount ELSE amount END,
            updated_at = CURRENT_TIMESTAMP`,
          `PO-INS-${compactMonth}`,
          insOrderCode,
          `BHXH-${compactMonth}`,
          `BHXH-${compactMonth}`,
          `Nộp BHXH, BHYT, BHTN bắt buộc kỳ ${mm}/${y} (DN 21.5% + NLĐ 10.5%)`,
          totalInsPayable,
          `Nộp tiền bảo hiểm bắt buộc tháng ${mm}/${y} cho Cơ quan BHXH`,
          todayStr,
          todayStr
        ).catch(() => {});
      }
    }

    if (typeof sqliteDb !== 'undefined' && sqliteDb) {
      scheduleAccountingSync(sqliteDb);
    }
  } catch (syncErr) {
    console.warn('⚠️ [Payroll -> Accounting Sync] Cảnh báo:', syncErr.message);
  }

  return updatedCount;
};

const resolveSenderForHrSlip = async (req) => {
  let senderId = await resolveCurrentAuthUserId(req);
  let senderName = 'Phòng Hành chính - Nhân sự';
  if (senderId) {
    const u = await prisma.user.findUnique({
      where: { id: senderId },
      include: { employee: true },
    }).catch(() => null);
    if (u?.employee?.fullName) senderName = u.employee.fullName;
    else if (u?.name && !u.name.includes('Công ty cổ phần')) senderName = u.name;
  } else {
    const hrOrAdmin = await prisma.user.findFirst({
      where: { role: 'ADMIN' },
      include: { employee: true },
    }).catch(() => null);
    senderId = hrOrAdmin?.id || null;
    if (hrOrAdmin?.employee?.fullName) senderName = hrOrAdmin.employee.fullName;
  }
  return { senderId, senderName };
};

router.post('/api/hr/attendance/publish', async (req, res) => {
  try {
    const { month, year, employeeId } = req.body || {};
    const m = parseInt(month, 10) || new Date().getMonth() + 1;
    const y = parseInt(year, 10) || new Date().getFullYear();
    const mm = String(m).padStart(2, '0');

    await upsertMonthPayrollRecords(m, y, null);
    const data = await computeHrAttendanceAndPayroll(m, y);
    const stdDays = data.stats.workDays || 26;
    const { senderId, senderName } = await resolveSenderForHrSlip(req);

    const allUsers = await prisma.user.findMany({
      where: { NOT: { role: { in: ['CUSTOMER', 'DEALER'] } } },
      select: { id: true, name: true, email: true },
    });

    const allEmps = data.departments.flatMap((d) =>
      (d.employees || []).map((emp) => ({ ...emp, deptName: d.name }))
    );
    const targetEmps = employeeId
      ? allEmps.filter((e) => e.id === employeeId || e.code === employeeId || e.userId === employeeId)
      : allEmps;

    const notifiedUserIds = new Set();
    let sentEmpCount = 0;

    for (const emp of targetEmps) {
      const primaryUid = emp.userId || (await ensureValidChatUserId(emp.id));
      const matchingUsers = allUsers.filter(
        (u) =>
          u.id === primaryUid ||
          (u.name && emp.fullName && u.name.trim().toLowerCase() === emp.fullName.trim().toLowerCase())
      );
      const empRecipientUids = Array.from(
        new Set([primaryUid, ...matchingUsers.map((u) => u.id)].filter(Boolean))
      );
      if (empRecipientUids.length === 0) continue;

      const cong = (emp.attendance || []).reduce((acc, a) => acc + (a?.workday || 0), 0);
      const phep = (emp.attendance || []).reduce((acc, a) => {
        if (typeof a?.leaveDays === 'number' && a.leaveDays > 0) return acc + a.leaveDays;
        if (['P', 'KL', 'BHXH'].includes(a?.code || '')) return acc + 1;
        return acc;
      }, 0);
      const otHours = (emp.attendance || []).reduce((acc, a) => acc + (a?.otHours || 0), 0);
      const viPham = (emp.attendance || []).reduce((acc, a) => acc + (a?.violationMinutes || 0), 0);
      const comTrua = (emp.attendance || []).filter((a) => a?.registeredLunch).length;
      const comToi = (emp.attendance || []).filter((a) => a?.registeredDinner).length;

      const daysList = [];
      (emp.attendance || []).forEach((cell, idx) => {
        if (!cell || !cell.code) return;
        daysList.push({
          day: idx + 1,
          dateStr: `${String(idx + 1).padStart(2, '0')}/${mm}`,
          code: cell.code,
          workday: Number((cell.workday || 0).toFixed(1)),
          label: cell.label || '—',
        });
      });

      const title = `📋 Phiếu chấm công tháng ${mm}/${y} — ${emp.fullName}`;
      const content = [
        `Nhân sự: **${emp.fullName}** (${emp.positionTitle || 'Nhân viên'} • ${emp.deptName})`,
        `Kỳ chấm công: **Tháng ${mm}/${y}** (Chuẩn công: **${stdDays} ngày**)`,
        `Tổng ngày công thực tế: **${cong.toFixed(2)} / ${stdDays} ngày**`,
        `Nghỉ phép / Nghỉ KL: **${Number.isInteger(phep) ? phep : phep.toFixed(1)} ngày**`,
        `Tăng ca (OT): **${otHours.toFixed(1)} giờ**`,
        `Vi phạm muộn / sớm: **${viPham} phút**`,
        `Suất ăn đăng ký: **${comTrua} bữa trưa • ${comToi} bữa tối**`,
        `Đề nghị nhân viên kiểm tra bảng tổng hợp công chi tiết bên dưới và bấm xác nhận số liệu.`,
      ].join('\n');

      const slipData = {
        month: m,
        year: y,
        standardWorkDays: stdDays,
        totalWorkdays: Number(cong.toFixed(2)),
        leaveDays: Number(phep.toFixed(1)),
        otHours: Number(otHours.toFixed(1)),
        violationMinutes: viPham,
        lunchCount: comTrua,
        dinnerCount: comToi,
        days: daysList,
      };

      const attachments = JSON.stringify({
        slipType: 'ATTENDANCE_SLIP',
        month: m,
        year: y,
        employeeId: emp.id,
        employeeCode: emp.code,
        employeeName: emp.fullName,
        positionTitle: emp.positionTitle || 'Nhân viên',
        departmentName: emp.deptName,
        department: 'Hành chính - Nhân sự',
        sender: senderName,
        link: '/hr/my_attendance',
        isConfirmed: Boolean(emp.isConfirmed),
        slipData,
        timestamp: new Date().toISOString(),
      });

      const notif = await prisma.notification.create({
        data: {
          title,
          content,
          type: 'info',
          priority: 'high',
          audienceType: 'personal_slip',
          audienceValue: 'hr',
          attachments,
          createdById: senderId || empRecipientUids[0],
        },
      });

      for (const uId of empRecipientUids) {
        notifiedUserIds.add(uId);
        await prisma.notificationRecipient.upsert({
          where: { notificationId_userId: { notificationId: notif.id, userId: uId } },
          update: { isRead: false, readAt: null },
          create: { notificationId: notif.id, userId: uId, isRead: false },
        });
      }

      sentEmpCount++;
    }

    // Nếu phát hành toàn hệ thống, gửi thêm thông báo tổng hợp cho các tài khoản quản trị/nhân sự chưa gắn hồ sơ Employee trực tiếp
    if (!employeeId) {
      const remainingUids = allUsers
        .map((u) => u.id)
        .filter((uid) => uid && !notifiedUserIds.has(uid));
      if (remainingUids.length > 0) {
        const summaryNotif = await prisma.notification.create({
          data: {
            title: `📋 Đã phát hành phiếu chấm công tháng ${mm}/${y} toàn hệ thống`,
            content: `Phòng Hành chính - Nhân sự đã phát hành phiếu tổng hợp công **Tháng ${mm}/${y}** đến **${sentEmpCount} nhân viên** trên toàn hệ thống (Chuẩn công: **${stdDays} ngày**).`,
            type: 'info',
            priority: 'high',
            audienceType: 'personal_slip',
            audienceValue: 'hr',
            attachments: JSON.stringify({
              department: 'Hành chính - Nhân sự',
              sender: senderName,
              link: '/hr/attendance-payroll',
              timestamp: new Date().toISOString(),
            }),
            createdById: senderId || remainingUids[0],
          },
        });
        for (const uId of remainingUids) {
          await prisma.notificationRecipient.upsert({
            where: { notificationId_userId: { notificationId: summaryNotif.id, userId: uId } },
            update: { isRead: false, readAt: null },
            create: { notificationId: summaryNotif.id, userId: uId, isRead: false },
          });
        }
      }
    }

    res.json({
      success: true,
      message: employeeId
        ? `Đã gửi thông báo & thông tin phiếu chấm công tháng ${mm}/${y} tới nhân viên!`
        : `Đã phát hành và gửi thông báo phiếu chấm công tháng ${mm}/${y} đến tất cả ${sentEmpCount} nhân viên trong hệ thống!`,
      count: sentEmpCount,
    });
  } catch (err) {
    console.error('[POST /api/hr/attendance/publish] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/hr/payroll/calculate', async (req, res) => {
  try {
    const { month, year, status } = req.body || {};
    const count = await upsertMonthPayrollRecords(month, year, status || 'Bản nháp');
    res.json({
      success: true,
      message: `Đã tính toán và đồng bộ bảng lương tháng ${month}/${year} cho ${count} nhân viên.`,
      count,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function getMonthPayrollTotals(month, year) {
  const m = parseInt(month, 10) || new Date().getMonth() + 1;
  const y = parseInt(year, 10) || new Date().getFullYear();
  const rows = await prisma.payroll.findMany({ where: { thang: m, nam: y } });
  const totalNet = rows.reduce((s, r) => s + Math.trunc(Number(r.luongThucNhan) || 0), 0);
  return { m, y, mm: String(m).padStart(2, '0'), count: rows.length, totalNet };
}

async function approvePayrollAndCreatePaymentOrder(month, year, approverName, note) {
  const count = await upsertMonthPayrollRecords(month, year, 'Đã duyệt');
  const { m, y, mm, totalNet } = await getMonthPayrollTotals(month, year);
  const blCode = `BL-${y}-${mm}`;
  const approverLabel = approverName || 'Ban Giám đốc';
  let createdOrderCode = null;
  let createdOrderId = null;

  if (totalNet > 0) {
    const dbPath = path.join(__dirname, 'prisma', 'dev.db');
    const sqliteConn = new sqlite3.Database(dbPath);
    const dbGet = (sql, params) => new Promise((resolve, reject) => sqliteConn.get(sql, params, (e, r) => (e ? reject(e) : resolve(r))));
    const dbRun = (sql, params) => new Promise((resolve, reject) => sqliteConn.run(sql, params, (e) => (e ? reject(e) : resolve())));
    try {
      const existing = await dbGet(
        `SELECT id, order_code FROM payment_orders WHERE ref_type = 'payroll' AND ref_code = ?`,
        [blCode]
      );
      if (!existing) {
        const now = new Date();
        const datePrefix = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
        const rand3 = String(Math.floor(100 + Math.random() * 900));
        createdOrderId = `PO-PR-${y}${mm}-${Date.now().toString().slice(-4)}`;
        createdOrderCode = `LC-${datePrefix}-${rand3}`;
        const todayVN = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
        await dbRun(
          `INSERT INTO payment_orders (
            id, order_code, ref_type, ref_id, ref_code, title,
            beneficiary_name, beneficiary_code, department,
            amount, amount_in_words, payment_method, bank_name, bank_account, bank_branch,
            purpose, due_date, approved_by, approved_date, approval_note,
            status, status_label, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
          [
            createdOrderId,
            createdOrderCode,
            'payroll',
            blCode,
            blCode,
            `Chi lương tháng ${mm}/${y} (${count} nhân sự)`,
            `Cán bộ nhân viên Seajong (${count} người)`,
            'NV',
            'Phòng Hành chính – Nhân sự',
            Math.trunc(totalNet),
            '',
            'bank_transfer',
            '',
            '',
            '',
            `Thanh toán lương tháng ${mm}/${y} theo bảng lương đã duyệt`,
            todayVN,
            approverLabel,
            todayVN,
            note || `Giám đốc đã duyệt bảng lương tháng ${mm}/${y}`,
            'pending',
            'Chờ chi tiền',
          ]
        );
      }
    } finally {
      sqliteConn.close();
    }
  }

  scheduleAccountingSync(sqliteDb);

  if (createdOrderCode) {
    await sendCrossDeptNotification({
      title: `💳 Lệnh chi lương tháng ${mm}/${y}: ${createdOrderCode}`,
      content: `Giám đốc **${approverLabel}** đã duyệt bảng lương tháng **${mm}/${y}** (${count} nhân sự). Hệ thống đã tạo lệnh chi **${createdOrderCode}** với tổng thực lĩnh **${Math.trunc(totalNet).toLocaleString('vi-VN')} đ** chuyển bộ phận Kế toán giải ngân.`,
      type: 'warning',
      priority: 'urgent',
      sourceDept: 'Ban Giám đốc',
      targetDept: 'finance',
      senderName: approverLabel,
      link: '/finance/cashflow',
      entityType: 'payment_order',
      entityId: createdOrderId,
      allowSelfNotify: true,
    }).catch(() => null);
  }

  await sendCrossDeptNotification({
    title: `✅ Giám đốc đã duyệt bảng lương tháng ${mm}/${y}`,
    content: `Giám đốc **${approverLabel}** đã phê duyệt bảng lương tháng **${mm}/${y}**. Phòng Nhân sự có thể tiến hành phát hành phiếu lương cho nhân viên.`,
    type: 'success',
    priority: 'high',
    sourceDept: 'Ban Giám đốc',
    targetDept: 'hr',
    senderName: approverLabel,
    link: '/hr/attendance-payroll',
    allowSelfNotify: true,
  }).catch(() => null);

  return { count, totalNet, createdOrderCode };
}

router.post('/api/hr/payroll/send-accounting', async (req, res) => {
  try {
    const { month, year } = req.body || {};
    const count = await upsertMonthPayrollRecords(month, year, 'Chờ kế toán duyệt');
    const { y, mm, totalNet } = await getMonthPayrollTotals(month, year);
    const { senderId, senderName } = await resolveSenderForHrSlip(req);

    await sendCrossDeptNotification({
      title: `📊 Yêu cầu duyệt bảng lương tháng ${mm}/${y}`,
      content: `**${senderName}** (Phòng Hành chính – Nhân sự) vừa chuyển bảng lương tháng **${mm}/${y}** (${count} nhân sự, tổng thực lĩnh: **${totalNet.toLocaleString('vi-VN')} đ**) sang bộ phận Kế toán để kiểm tra và phê duyệt.`,
      type: 'warning',
      priority: 'urgent',
      sourceDept: 'Hành chính - Nhân sự',
      targetDept: 'finance',
      senderUserId: senderId,
      senderName,
      link: '/hr/attendance-payroll',
      entityType: 'hr_payroll_review',
      entityId: `${y}-${mm}`,
      allowSelfNotify: true,
    });

    res.json({
      success: true,
      message: `Đã chuyển bảng lương tháng ${mm}/${y} (${count} nhân sự) tới phòng Kế toán chờ duyệt!`,
      count,
      totalNet,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/hr/payroll/accounting-decision', async (req, res) => {
  try {
    const { month, year, decision, note } = req.body || {};
    const isApprove = decision === 'approve';
    const nextStatus = isApprove ? 'Kế toán đã duyệt' : 'Kế toán từ chối';
    const count = await upsertMonthPayrollRecords(month, year, nextStatus);
    const { y, mm, totalNet } = await getMonthPayrollTotals(month, year);
    const { senderId, senderName } = await resolveSenderForHrSlip(req);

    await sendCrossDeptNotification({
      title: isApprove
        ? `✅ Kế toán đã duyệt bảng lương tháng ${mm}/${y}`
        : `❌ Kế toán từ chối bảng lương tháng ${mm}/${y}`,
      content: isApprove
        ? `**${senderName}** (Phòng Tài chính – Kế toán) đã kiểm tra và duyệt bảng lương tháng **${mm}/${y}** (${count} nhân sự, tổng thực lĩnh: **${totalNet.toLocaleString('vi-VN')} đ**). Nhân sự có thể bấm **Trình duyệt** lên Ban Giám đốc.`
        : `**${senderName}** (Phòng Tài chính – Kế toán) đã từ chối bảng lương tháng **${mm}/${y}**${note ? `.\nLý do: ${note}` : '.'}`,
      type: isApprove ? 'success' : 'urgent',
      priority: 'high',
      sourceDept: 'Tài chính - Kế toán',
      targetDept: 'hr',
      senderUserId: senderId,
      senderName,
      link: '/hr/attendance-payroll',
      allowSelfNotify: true,
    });

    res.json({
      success: true,
      message: isApprove
        ? `Kế toán đã duyệt bảng lương tháng ${mm}/${y}!`
        : `Đã từ chối bảng lương tháng ${mm}/${y} và gửi lại Nhân sự.`,
      count,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/hr/payroll/send-director', async (req, res) => {
  try {
    const { month, year } = req.body || {};
    const m = parseInt(month, 10) || new Date().getMonth() + 1;
    const y = parseInt(year, 10) || new Date().getFullYear();
    const mm = String(m).padStart(2, '0');
    const existingRows = await prisma.payroll.findMany({ where: { thang: m, nam: y } });
    const hasAccountingApproved = existingRows.some((p) =>
      ['Kế toán đã duyệt', 'Chờ Giám đốc duyệt', 'Giám đốc đã duyệt', 'Đã duyệt'].includes(p.trangThai)
    );
    if (!hasAccountingApproved) {
      return res.status(400).json({
        error: 'Kế toán chưa duyệt bảng lương này. Chỉ có thể trình Giám đốc sau khi Kế toán đồng ý duyệt.',
      });
    }

    const count = await upsertMonthPayrollRecords(m, y, 'Chờ Giám đốc duyệt');
    const { totalNet } = await getMonthPayrollTotals(m, y);
    const { senderId, senderName } = await resolveSenderForHrSlip(req);
    const blCode = `BL-${y}-${mm}`;

    const existingReq = await prisma.approvalRequest.findFirst({
      where: { entityType: 'payroll', entityCode: blCode, status: 'pending' },
    }).catch(() => null);
    if (!existingReq) {
      await prisma.approvalRequest.create({
        data: {
          entityType: 'payroll',
          entityId: blCode,
          entityCode: blCode,
          entityTitle: `Phê duyệt bảng lương tháng ${mm}/${y} (${count} nhân sự)`,
          department: 'Phòng Hành chính – Nhân sự',
          requestedById: senderId || 'cmra9to1p00048oq7p8si6x1j',
          requestedByName: senderName || 'Phòng Nhân sự',
          priority: 'high',
          status: 'pending',
          note: `Bảng lương tháng ${mm}/${y} đã được Kế toán kiểm tra và duyệt. Tổng thực lĩnh: ${totalNet.toLocaleString('vi-VN')} đ.`,
          metadata: JSON.stringify({
            month: m,
            year: y,
            count,
            totalAmount: totalNet,
            soTien: totalNet,
            amount: totalNet,
            loaiText: 'Phê duyệt bảng lương tháng',
            proposer: senderName || 'Phòng Nhân sự',
          }),
        },
      }).catch(() => null);
    }

    await sendCrossDeptNotification({
      title: `📑 Trình duyệt bảng lương tháng ${mm}/${y}`,
      content: `**${senderName}** đã trình Ban Giám đốc phê duyệt bảng lương tháng **${mm}/${y}** (${count} nhân sự, tổng thực lĩnh: **${totalNet.toLocaleString('vi-VN')} đ**, đã qua Kế toán duyệt).`,
      type: 'warning',
      priority: 'urgent',
      sourceDept: 'Hành chính - Nhân sự',
      targetDept: 'board',
      senderUserId: senderId,
      senderName,
      link: '/board/approvals',
      entityType: 'payroll',
      entityId: blCode,
      allowSelfNotify: true,
    });

    res.json({
      success: true,
      message: `Đã trình Ban Giám đốc phê duyệt bảng lương tháng ${mm}/${y}!`,
      count,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/hr/payroll/approve-director', async (req, res) => {
  try {
    const { month, year } = req.body || {};
    const { senderName } = await resolveSenderForHrSlip(req);
    const result = await approvePayrollAndCreatePaymentOrder(month, year, senderName || 'Ban Giám đốc', '');
    res.json({
      success: true,
      message: `Ban Giám đốc đã phê duyệt bảng lương tháng ${month}/${year}${result.createdOrderCode ? ` và tạo lệnh chi ${result.createdOrderCode}` : ''}!`,
      count: result.count,
      paymentOrderCode: result.createdOrderCode,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/hr/payroll/publish', async (req, res) => {
  try {
    const { month, year, employeeId } = req.body || {};
    const m = parseInt(month, 10) || new Date().getMonth() + 1;
    const y = parseInt(year, 10) || new Date().getFullYear();
    const mm = String(m).padStart(2, '0');

    await upsertMonthPayrollRecords(m, y, null);
    const data = await computeHrAttendanceAndPayroll(m, y);
    const stdDays = data.stats.workDays || 26;
    const { senderId, senderName } = await resolveSenderForHrSlip(req);

    const insConfig = await prisma.insuranceConfig
      .findFirst({ where: { isActive: true }, orderBy: { createdAt: 'desc' } })
      .catch(() => null);
    const empInsRate = insConfig
      ? Number(insConfig.empBhxhRate ?? 8) +
        Number(insConfig.empBhytRate ?? 1.5) +
        Number(insConfig.empBhtnRate ?? 1)
      : 10.5;

    const allUsers = await prisma.user.findMany({
      where: { NOT: { role: { in: ['CUSTOMER', 'DEALER'] } } },
      select: { id: true, name: true, email: true },
    });

    const allEmps = data.departments.flatMap((d) =>
      (d.employees || []).map((emp) => ({ ...emp, deptName: d.name }))
    );
    const targetEmps = employeeId
      ? allEmps.filter((e) => e.id === employeeId || e.code === employeeId || e.userId === employeeId)
      : allEmps;

    const notifiedUserIds = new Set();
    let sentEmpCount = 0;

    for (const emp of targetEmps) {
      const primaryUid = emp.userId || (await ensureValidChatUserId(emp.id));
      const matchingUsers = allUsers.filter(
        (u) =>
          u.id === primaryUid ||
          (u.name && emp.fullName && u.name.trim().toLowerCase() === emp.fullName.trim().toLowerCase())
      );
      const empRecipientUids = Array.from(
        new Set([primaryUid, ...matchingUsers.map((u) => u.id)].filter(Boolean))
      );
      if (empRecipientUids.length === 0) continue;

      const cong = (emp.attendance || []).reduce((acc, a) => acc + (a?.workday || 0), 0);
      const ot = (emp.attendance || []).reduce((acc, a) => acc + (a?.otHours || 0), 0);
      const salary = Math.round(emp.baseSalary || 0);
      const mealTotal = Math.round((emp.mealAllowance || 0) * cong);
      const otherAllowances = Math.round(
        (emp.fuelAllowance || 0) + (emp.phoneAllowance || 0) + (emp.seniorityAllowance || 0)
      );
      const allowances = mealTotal + otherAllowances;
      const salaryTheoCong = Math.round((salary / stdDays) * cong);
      const otSalary = Math.round(ot * (salary / stdDays / 8));
      const khauTruBH = Math.round(emp.insuranceDeduction ?? 0);
      const khauTruTamUng = Math.round(emp.advanceDeduction ?? 0);
      const net = Math.max(
        0,
        Math.round(salaryTheoCong + allowances + otSalary - khauTruBH - khauTruTamUng)
      );

      const title = `💰 Phiếu lương tháng ${mm}/${y} — ${emp.fullName} (Thực lĩnh: ${net.toLocaleString('vi-VN')} đ)`;
      const contentLines = [
        `Nhân sự: **${emp.fullName}** (${emp.positionTitle || 'Nhân viên'} • ${emp.deptName})`,
        `Kỳ lương: **Tháng ${mm}/${y}**`,
        `Lương cơ bản định mức: **${salary.toLocaleString('vi-VN')} đ**`,
        `Ngày công thực tế / Ngày chuẩn: **${cong.toFixed(2)} / ${stdDays} ngày**`,
        `Lương theo ngày công: **${salaryTheoCong.toLocaleString('vi-VN')} đ**`,
        `Phụ cấp ăn ca (${cong.toFixed(1)} công): **${mealTotal.toLocaleString('vi-VN')} đ**`,
        `Phụ cấp xăng xe, điện thoại, thâm niên: **${otherAllowances.toLocaleString('vi-VN')} đ**`,
        `Lương làm thêm giờ (${ot.toFixed(1)}h): **${otSalary.toLocaleString('vi-VN')} đ**`,
        `Khấu trừ BHXH, BHYT, BHTN (${empInsRate}%): **-${khauTruBH.toLocaleString('vi-VN')} đ**`,
      ];
      if (khauTruTamUng > 0) {
        contentLines.push(
          `Khấu trừ tạm ứng đã chi tiền: **-${khauTruTamUng.toLocaleString('vi-VN')} đ**`
        );
      }
      contentLines.push(`Thực lĩnh: **${net.toLocaleString('vi-VN')} đ**`);
      contentLines.push(`Đề nghị kiểm tra chi tiết phiếu lương bên dưới và bấm xác nhận phiếu lương.`);

      const slipData = {
        month: m,
        year: y,
        baseSalary: salary,
        standardWorkDays: stdDays,
        totalWorkdays: Number(cong.toFixed(2)),
        salaryByWorkdays: salaryTheoCong,
        mealAllowanceTotal: mealTotal,
        otherAllowances,
        otHours: Number(ot.toFixed(1)),
        otSalary,
        insuranceRate: empInsRate,
        insuranceDeduction: khauTruBH,
        advanceDeduction: khauTruTamUng,
        netSalary: net,
      };

      const attachments = JSON.stringify({
        slipType: 'PAYSLIP',
        month: m,
        year: y,
        employeeId: emp.id,
        employeeCode: emp.code,
        employeeName: emp.fullName,
        positionTitle: emp.positionTitle || 'Nhân viên',
        departmentName: emp.deptName,
        department: 'Tài chính - Kế toán & Nhân sự',
        sender: senderName,
        link: '/hr/my_attendance',
        isPayrollConfirmed: Boolean(emp.isPayrollConfirmed),
        slipData,
        timestamp: new Date().toISOString(),
      });

      const notif = await prisma.notification.create({
        data: {
          title,
          content: contentLines.join('\n'),
          type: 'success',
          priority: 'high',
          audienceType: 'personal_slip',
          audienceValue: 'hr',
          attachments,
          createdById: senderId || empRecipientUids[0],
        },
      });

      for (const uId of empRecipientUids) {
        notifiedUserIds.add(uId);
        await prisma.notificationRecipient.upsert({
          where: { notificationId_userId: { notificationId: notif.id, userId: uId } },
          update: { isRead: false, readAt: null },
          create: { notificationId: notif.id, userId: uId, isRead: false },
        });
      }

      sentEmpCount++;
    }

    // Gửi thêm thông báo tổng hợp cho các tài khoản quản trị/kế toán chưa gắn hồ sơ Employee trực tiếp
    if (!employeeId) {
      const remainingUids = allUsers
        .map((u) => u.id)
        .filter((uid) => uid && !notifiedUserIds.has(uid));
      if (remainingUids.length > 0) {
        const summaryNotif = await prisma.notification.create({
          data: {
            title: `💰 Đã phát hành phiếu lương tháng ${mm}/${y} toàn hệ thống`,
            content: `Phòng Hành chính - Nhân sự & Kế toán đã phát hành phiếu lương **Tháng ${mm}/${y}** đến **${sentEmpCount} nhân viên** trên toàn hệ thống.`,
            type: 'success',
            priority: 'high',
            audienceType: 'personal_slip',
            audienceValue: 'hr',
            attachments: JSON.stringify({
              department: 'Tài chính - Kế toán & Nhân sự',
              sender: senderName,
              link: '/hr/attendance-payroll',
              timestamp: new Date().toISOString(),
            }),
            createdById: senderId || remainingUids[0],
          },
        });
        for (const uId of remainingUids) {
          await prisma.notificationRecipient.upsert({
            where: { notificationId_userId: { notificationId: summaryNotif.id, userId: uId } },
            update: { isRead: false, readAt: null },
            create: { notificationId: summaryNotif.id, userId: uId, isRead: false },
          });
        }
      }
    }

    res.json({
      success: true,
      message: employeeId
        ? `Đã gửi thông báo & thông tin phiếu lương tháng ${mm}/${y} tới nhân viên!`
        : `Đã phát hành và gửi thông báo phiếu lương tháng ${mm}/${y} đến tất cả ${sentEmpCount} nhân viên trong hệ thống!`,
      count: sentEmpCount,
    });
  } catch (err) {
    console.error('[POST /api/hr/payroll/publish] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/hr/attendance/confirm', async (req, res) => {
  try {
    const { employeeId, month, year } = req.body || {};
    const m = parseInt(month, 10) || new Date().getMonth() + 1;
    const y = parseInt(year, 10) || new Date().getFullYear();

    let targetEmpId = employeeId;
    if (!targetEmpId) {
      const uid = await resolveCurrentAuthUserId(req);
      if (uid) {
        const emp = await prisma.employee.findFirst({ where: { userId: uid } });
        if (emp) targetEmpId = emp.id;
      }
    }
    if (!targetEmpId) {
      return res.status(400).json({ error: 'Không xác định được nhân viên xác nhận.' });
    }

    await prisma.attendanceConfirmation.upsert({
      where: {
        employeeId_month_year: {
          employeeId: targetEmpId,
          month: m,
          year: y,
        },
      },
      update: { confirmedAt: new Date() },
      create: {
        employeeId: targetEmpId,
        month: m,
        year: y,
      },
    });

    res.json({
      success: true,
      message: `Đã xác nhận bảng chấm công tháng ${m}/${y} thành công!`,
    });
  } catch (err) {
    console.error('[POST /api/hr/attendance/confirm] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/hr/payroll/confirm', async (req, res) => {
  try {
    const { employeeId, month, year } = req.body || {};
    const m = parseInt(month, 10) || new Date().getMonth() + 1;
    const y = parseInt(year, 10) || new Date().getFullYear();

    let targetEmpId = employeeId;
    if (!targetEmpId) {
      const uid = await resolveCurrentAuthUserId(req);
      if (uid) {
        const emp = await prisma.employee.findFirst({ where: { userId: uid } });
        if (emp) targetEmpId = emp.id;
      }
    }
    if (!targetEmpId) {
      return res.status(400).json({ error: 'Không xác định được nhân viên xác nhận.' });
    }

    await prisma.payrollConfirmation.upsert({
      where: {
        employeeId_month_year: {
          employeeId: targetEmpId,
          month: m,
          year: y,
        },
      },
      update: { confirmedAt: new Date() },
      create: {
        employeeId: targetEmpId,
        month: m,
        year: y,
      },
    });

    res.json({
      success: true,
      message: `Đã xác nhận phiếu lương tháng ${m}/${y} thành công!`,
    });
  } catch (err) {
    console.error('[POST /api/hr/payroll/confirm] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/hr/attendance/lunch-notification', async (req, res) => {
  try {
    const { summaryDate, totalLunch = 0, totalDinner = 0 } = req.body || {};
    const { senderId, senderName } = await resolveSenderForHrSlip(req);
    const allUsers = await prisma.user.findMany({
      where: { NOT: { role: { in: ['CUSTOMER', 'DEALER'] } } },
      select: { id: true },
    });
    if (allUsers.length > 0) {
      const notif = await prisma.notification.create({
        data: {
          title: `🍱 Tổng hợp suất ăn ngày ${summaryDate} (${totalLunch} trưa • ${totalDinner} tối)`,
          content: `Phòng Hành chính - Nhân sự thông báo tổng hợp suất ăn ngày **${summaryDate}**:\n• Ăn trưa: **${totalLunch} suất**\n• Ăn tối: **${totalDinner} suất**`,
          type: 'info',
          priority: 'normal',
          audienceType: 'personal_slip',
          audienceValue: 'hr',
          attachments: JSON.stringify({
            department: 'Hành chính - Nhân sự',
            sender: senderName,
            link: '/hr/attendance-payroll',
            timestamp: new Date().toISOString(),
          }),
          createdById: senderId || allUsers[0].id,
        },
      });
      for (const u of allUsers) {
        await prisma.notificationRecipient.upsert({
          where: { notificationId_userId: { notificationId: notif.id, userId: u.id } },
          update: { isRead: false, readAt: null },
          create: { notificationId: notif.id, userId: u.id, isRead: false },
        });
      }
    }
    res.json({
      success: true,
      message: `Đã gửi danh sách suất ăn ngày ${summaryDate} (${totalLunch} trưa, ${totalDinner} tối) tới bộ phận Bếp & toàn hệ thống!`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


  return { router, approvePayrollAndCreatePaymentOrder };
}

export default createHrRouter;
