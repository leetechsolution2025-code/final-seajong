import express from 'express';

/**
 * Sales, Dealer Portal, Quotations & Sale Orders Router
 * Extracted verbatim from server.js (Dealer Portal, Support Tickets, Quotations, Sale Orders & Approval Engine).
 */
export function createSalesRouter({
  prisma,
  sqliteDb,
  authenticateToken,
  sendCrossDeptNotification,
  scheduleAccountingSync,
  syncOrderToAccountingAndDebt,
  calculateCustomerPreviousDebt,
  removeAccents,
  parseGuestInfo,
  parseOrderEditedAt,
  cleanGhiChu,
}) {
  const router = express.Router();

router.post('/api/dealer/update-phone', authenticateToken, async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone || phone.trim().length < 8) {
      return res.status(400).json({ success: false, message: 'Số điện thoại không hợp lệ (tối thiểu 8 ký tự)' });
    }
    const cleanPhone = phone.trim();

    // Find customer linked to current user
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { customerId: true }
    });

    if (!user || !user.customerId) {
      return res.status(403).json({ success: false, message: 'Tài khoản không phải là đại lý liên kết' });
    }

    const updated = await prisma.customer.update({
      where: { id: user.customerId },
      data: { dienThoai: cleanPhone }
    });

    res.json({ success: true, message: 'Cập nhật số điện thoại thành công', customer: updated });
  } catch (error) {
    console.error('Lỗi update phone:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ── CỔNG ĐẠI LÝ & KHÁCH HÀNG (DEALER / CUSTOMER PORTAL APIS) ─────────────────
router.get('/api/dealer/overview', authenticateToken, async (req, res) => {
  try {
    if (req.user?.id === 'guest-customer' || req.user?.role === 'CUSTOMER') {
      const guestOrders = await prisma.saleOrder.findMany({
        where: { orderSource: 'customer_portal' },
        include: { saleOrderItems: true },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }).catch(() => []);

      const totalOrdersCount = guestOrders.length;
      const totalOrderValue = guestOrders.reduce((s, o) => s + (Number(o.tongTien) || 0), 0);
      const totalPaid = guestOrders.reduce((s, o) => s + (Number(o.daThanhToan) || 0), 0);
      const completedOrders = guestOrders.filter((o) => o.trangThai === 'completed' || o.trangThai === 'approved').length;

      return res.json({
        success: true,
        data: {
          customer: {
            id: 'guest-customer',
            code: 'KH-ONLINE',
            name: 'Khách hàng Seajong',
            dienThoai: '',
            address: '',
            daiDien: 'Khách hàng mua sắm',
            nhom: 'khach-le',
            loai: 'than-thiet',
            loaiName: 'Khách hàng thân thiết',
            coCamKet: false,
            hanMucCongNo: 0,
            doanhSoCamKet: 0,
            doanhSoCamKetThang: 0,
            thuongDoanhSoNam: '',
            thuongThanhToan: '',
            thuongVuotDoanhSo: '',
            formValues: null,
            nguoiChamSoc: {
              fullName: 'Phạm Quang Việt',
              phone: '0981.183.234',
              role: 'Chuyên viên Tư vấn & CSKH Seajong',
            },
            tier: 'Khách hàng Thân thiết',
            discountPercent: 0,
            rewardPoints: Math.floor(totalPaid / 100000),
          },
          metrics: {
            totalOrdersCount,
            totalOrderValue,
            totalPaid,
            currentDebt: Math.max(0, totalOrderValue - totalPaid),
            remainingCredit: 0,
            hanMucCongNo: 0,
            doanhSoCamKet: 0,
            completedOrders,
            fulfillmentRate: 100,
            creditSafetyRate: 100,
            targetAchievedRate: 0,
            rewardPoints: Math.floor(totalPaid / 100000),
          },
          monthlyPerformance: [],
          productSegments: [],
          healthRatios: [],
          recentOrders: guestOrders,
        },
      });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { customerId: true, role: true }
    });

    if (!user || !user.customerId) {
      return res.status(403).json({ success: false, message: 'Tài khoản không phải là đại lý liên kết' });
    }

    const customer = await prisma.customer.findUnique({
      where: { id: user.customerId },
      include: {
        nguoiChamSoc: { select: { id: true, fullName: true, phone: true } },
        contracts: { orderBy: { createdAt: 'desc' } },
        saleOrders: {
          include: { saleOrderItems: true },
          orderBy: { createdAt: 'desc' },
          take: 10
        },
        debts: { orderBy: { createdAt: 'desc' } }
      }
    });

    if (!customer) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thông tin đại lý' });
    }

    let parsedFormValues = {};
    if (customer.formValues) {
      try {
        parsedFormValues = JSON.parse(customer.formValues);
      } catch (_) { }
    }

    const parseDbMoney = (val) => {
      if (val === null || val === undefined || val === '') return 0;
      if (typeof val === 'number') {
        if (val > 0 && val < 1000) return Math.round(val * 1000000000);
        return Math.round(val);
      }
      const str = String(val).trim();
      if (!str) return 0;
      if (/^\d+(\.\d+)?$/.test(str)) {
        const num = Number(str);
        if (num > 0 && num < 1000) return Math.round(num * 1000000000);
        return Math.round(num);
      }
      const digits = str.replace(/\D/g, '');
      return digits ? Number(digits) : 0;
    };

    // 1. Lấy dữ liệu công nợ & đơn hàng thực tế từ bảng debt_receivables trong SQLite
    const debtRows = await prisma.$queryRawUnsafe(`
      SELECT * FROM debt_receivables 
      WHERE customer_id = ? OR code = ? OR customer_name = ?
    `, customer.id, `CNPT-${customer.code}`, customer.name);

    // Trích xuất đơn hàng từ debt_receivables
    const receivablesOrders = [];
    const receivablesByCode = new Map();
    let debtReceivableTotal = 0;
    let debtReceivablePaid = 0;
    let debtReceivableRemaining = 0;
    let managerName = customer.nguoiChamSoc?.fullName;

    debtRows.forEach(dr => {
      debtReceivableTotal += (dr.contract_value || 0);
      debtReceivablePaid += (dr.paid_amount || 0);
      debtReceivableRemaining += (dr.remaining_amount || 0);
      if (dr.manager_name) managerName = dr.manager_name;

      try {
        const entries = JSON.parse(dr.entries_json || '[]');
        entries.forEach(e => {
          let orderDate = new Date();
          if (e.date && typeof e.date === 'string' && e.date.includes('/')) {
            const parts = e.date.split('/');
            if (parts.length === 3) {
              orderDate = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
            }
          }
          const recOrd = {
            id: e.id || e.code,
            code: e.code,
            title: e.title || `Đơn hàng ${e.code}`,
            tongTien: e.contractValue || e.amount || 0,
            daThanhToan: e.paidAmount || 0,
            trangThai: e.status === 'ontime' ? 'completed' : e.status === 'due' ? 'approved' : 'completed',
            keToanDuyet: 'approved',
            createdAt: orderDate,
            rawDate: e.date,
            dueDate: e.dueDate || dr.due_date || null,
            debtStatus: e.status || dr.status || 'ontime',
            itemsCount: 25,
            source: 'receivables'
          };
          receivablesOrders.push(recOrd);
          if (recOrd.code) receivablesByCode.set(recOrd.code, recOrd);
        });
      } catch (err) {
        console.error('Error parsing entries_json:', err);
      }
    });

    // Bóc thêm lịch sử thanh toán thực tế từ bảng Debt (dựa trên type/txType/referenceId cấu trúc, không đoán từ)
    let debtTablePaidTotal = 0;
    (customer.debts || []).forEach(d => {
      const isReturnDebt =
        d.type === 'RETURN' ||
        d.txType === 'return_deduction' ||
        String(d.referenceId || '').toUpperCase().startsWith('ERR-');
      if (!isReturnDebt && Number(d.paidAmount) > 0) {
        debtTablePaidTotal += Number(d.paidAmount);
      }
    });

    // 2. Lấy đơn hàng tạo trực tuyến từ bảng saleOrder
    const directSaleOrdersRaw = await prisma.saleOrder.findMany({
      where: { customerId: customer.id },
      select: {
        id: true,
        code: true,
        tongTien: true,
        daThanhToan: true,
        trangThai: true,
        keToanDuyet: true,
        createdAt: true,
        saleOrderItems: {
          select: {
            id: true,
            tenHang: true,
            soLuong: true,
            donGia: true,
            thanhTien: true,
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    const directSaleOrders = directSaleOrdersRaw.map(o => {
      const matchedRec = receivablesByCode.get(o.code);
      return {
        ...o,
        tongTien: o.tongTien || matchedRec?.tongTien || 0,
        daThanhToan: Math.max(Number(o.daThanhToan) || 0, Number(matchedRec?.daThanhToan) || 0),
        dueDate: matchedRec?.dueDate || null,
        debtStatus: matchedRec?.debtStatus || 'ontime'
      };
    });

    // Nếu bảng Debt có ghi nhận thanh toán nhưng đơn hàng chưa cập nhật daThanhToan
    if (debtTablePaidTotal > 0 && directSaleOrders.length > 0) {
      const currentDirectPaid = directSaleOrders.reduce((s, o) => s + (o.daThanhToan || 0), 0);
      if (currentDirectPaid === 0) {
        let remainToAllocate = debtTablePaidTotal;
        directSaleOrders.forEach(o => {
          if (remainToAllocate <= 0) return;
          const alloc = Math.min(o.tongTien || 0, remainToAllocate);
          o.daThanhToan = alloc;
          remainToAllocate -= alloc;
        });
      }
    }

    // 3. Kết hợp đơn hàng từ cả 2 nguồn (không trùng mã đơn)
    const existingCodes = new Set(directSaleOrders.map(o => o.code));
    const allOrders = [
      ...directSaleOrders,
      ...receivablesOrders.filter(ro => !existingCodes.has(ro.code))
    ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    // 4. Tính toán số liệu tài chính thực tế
    const totalOrdersCount = allOrders.length;
    const totalOrderValue = Math.max(
      debtReceivableTotal,
      allOrders.reduce((sum, o) => sum + (o.tongTien || 0), 0)
    );
    const totalPaid = Math.max(
      debtReceivablePaid,
      debtTablePaidTotal,
      allOrders.reduce((sum, o) => sum + (o.daThanhToan || 0), 0)
    );
    const currentDebt = debtReceivableRemaining > 0
      ? debtReceivableRemaining
      : Math.max(0, totalOrderValue - totalPaid);

    // Hạn mức tín dụng thực tế từ DB (Customer.hanMucCongNo hoặc formValues.creditLimit)
    const hanMucCongNo =
      Number(customer.hanMucCongNo) ||
      parseDbMoney(parsedFormValues.hanMucCongNo) ||
      parseDbMoney(parsedFormValues.creditLimit) ||
      0;
    const remainingCredit = Math.max(0, hanMucCongNo - currentDebt);

    // Doanh số cam kết năm (chuẩn từ DB: Customer.doanhSoCamKet / formValues / Contract)
    const activeContractVal = Array.isArray(customer.contracts) && customer.contracts.length > 0
      ? parseDbMoney(customer.contracts[0].giaTriHopDong)
      : 0;
    const doanhSoCamKetNam =
      Number(customer.doanhSoCamKet) ||
      parseDbMoney(parsedFormValues.doanhSoCamKet) ||
      parseDbMoney(parsedFormValues.plRevenueCommit) ||
      parseDbMoney(parsedFormValues.hdAnnualRevenue) ||
      parseDbMoney(parsedFormValues.contractValue) ||
      activeContractVal ||
      0;

    // 5. Diễn biến nhập hàng 12 tháng năm 2026 (T01 - T12)
    const currentMonthNum = new Date().getMonth() + 1; // 10
    const explicitMonthlyTarget = parseDbMoney(parsedFormValues.hdMonthlyRevenue);
    const monthlyPlanBase = explicitMonthlyTarget > 0
      ? explicitMonthlyTarget
      : (doanhSoCamKetNam > 0 ? Math.round(doanhSoCamKetNam / 12) : 0);

    const monthlyPerformance = Array.from({ length: 12 }, (_, i) => {
      const monthNum = i + 1;
      const monthStr = String(monthNum).padStart(2, '0');
      const isPastOrCurrent = monthNum <= currentMonthNum;
      const isCurrent = monthNum === currentMonthNum;

      // Lọc các đơn thực tế trong tháng này của năm 2026
      const monthOrders = allOrders.filter(o => {
        const d = new Date(o.createdAt);
        return d.getMonth() + 1 === monthNum;
      });

      const actualRevenue = monthOrders.reduce((s, o) => s + (o.tongTien || 0), 0);
      const ordersCount = monthOrders.length;
      const planRevenue = monthlyPlanBase > 0 ? monthlyPlanBase : 0;

      return {
        month: `T${monthStr}`,
        monthFull: `Tháng ${monthStr}`,
        monthNum,
        planRevenue,
        actualRevenue: isPastOrCurrent ? actualRevenue : null,
        ordersCount: isPastOrCurrent ? ordersCount : 0,
        isCurrent,
        isFuture: monthNum > currentMonthNum
      };
    });

    // 6. Thống kê nhóm danh mục sản phẩm đại lý đã nhập thực tế
    const categoryTotals = {
      'Sen vòi & Sen cây tắm cao cấp': 0,
      'Bàn cầu & Sứ vệ sinh nano': 0,
      'Chậu lavabo & Phụ kiện inox': 0,
      'Gương LED & Tủ chậu PVC': 0,
      'Phụ kiện thoát sàn & Van khóa': 0,
    };

    allOrders.forEach(o => {
      // Phân tích từ saleOrderItems
      (o.saleOrderItems || []).forEach(item => {
        const name = (item.tenHang || '').toLowerCase();
        const amt = item.thanhTien || ((item.soLuong || 1) * (item.donGia || 0));
        if (name.includes('sen') || name.includes('vòi') || name.includes('tắm')) {
          categoryTotals['Sen vòi & Sen cây tắm cao cấp'] += amt;
        } else if (name.includes('cầu') || name.includes('bồn') || name.includes('sứ')) {
          categoryTotals['Bàn cầu & Sứ vệ sinh nano'] += amt;
        } else if (name.includes('chậu') || name.includes('lavabo')) {
          categoryTotals['Chậu lavabo & Phụ kiện inox'] += amt;
        } else if (name.includes('gương') || name.includes('tủ')) {
          categoryTotals['Gương LED & Tủ chậu PVC'] += amt;
        } else {
          categoryTotals['Phụ kiện thoát sàn & Van khóa'] += amt;
        }
      });

      // Phân tích từ title của receivables order nếu không có items chi tiết
      if (!o.saleOrderItems || o.saleOrderItems.length === 0) {
        const title = (o.title || '').toLowerCase();
        const amt = o.tongTien || 0;
        if (title.includes('sen') || title.includes('vòi')) {
          categoryTotals['Sen vòi & Sen cây tắm cao cấp'] += amt;
        } else if (title.includes('cầu') || title.includes('bồn')) {
          categoryTotals['Bàn cầu & Sứ vệ sinh nano'] += amt;
        } else if (title.includes('chậu') || title.includes('lavabo')) {
          categoryTotals['Chậu lavabo & Phụ kiện inox'] += amt;
        } else if (title.includes('gương') || title.includes('tủ')) {
          categoryTotals['Gương LED & Tủ chậu PVC'] += amt;
        } else {
          categoryTotals['Phụ kiện thoát sàn & Van khóa'] += amt;
        }
      }
    });

    let productSegments = Object.entries(categoryTotals).map(([name, value]) => ({
      name,
      value,
    }));

    if (totalOrderValue === 0) {
      productSegments = [
        { name: 'Sen vòi & Sen cây tắm cao cấp', value: 45, percent: 45 },
        { name: 'Bàn cầu liền khối & Sứ nano', value: 30, percent: 30 },
        { name: 'Chậu lavabo & Phụ kiện inox 304', value: 15, percent: 15 },
        { name: 'Gương LED & Tủ chậu PVC', value: 7, percent: 7 },
        { name: 'Ga thoát sàn & Phụ kiện lắp đặt', value: 3, percent: 3 },
      ];
    } else {
      productSegments = productSegments.map(p => ({
        ...p,
        percent: totalOrderValue > 0 ? Number(((p.value / totalOrderValue) * 100).toFixed(1)) : 0
      }));
    }

    // 7. 6 Chỉ số sức khoẻ hoạt động đại lý (Executive Dealer Health Ratios)
    const completedOrders = allOrders.filter(o => o.trangThai === 'completed' || o.trangThai === 'approved').length;
    const fulfillmentRate = totalOrdersCount > 0 ? Number(((completedOrders / totalOrdersCount) * 100).toFixed(1)) : 100;
    const creditSafetyRate = hanMucCongNo > 0 ? Number(((remainingCredit / hanMucCongNo) * 100).toFixed(1)) : 100;
    const targetAchievedRate = doanhSoCamKetNam > 0 ? Number(((totalOrderValue / doanhSoCamKetNam) * 100).toFixed(1)) : 0;
    const rewardPoints = Math.floor(totalPaid / 100000); // 100k = 1 điểm

    let dbLoaiName = null;
    if (customer.loai) {
      const loaiCat = await prisma.category.findFirst({
        where: { code: customer.loai }
      }).catch(() => null);
      if (loaiCat?.name) {
        dbLoaiName = loaiCat.name;
      } else if (customer.loai.toLowerCase() === 'bac') {
        dbLoaiName = 'Bạc';
      } else if (customer.loai.toLowerCase() === 'vang') {
        dbLoaiName = 'Vàng';
      } else if (customer.loai.toLowerCase() === 'dong') {
        dbLoaiName = 'Đồng';
      } else if (customer.loai.toLowerCase().includes('kim')) {
        dbLoaiName = 'Kim cương';
      }
    }

    let tier = dbLoaiName ? `Đại lý ${dbLoaiName}` : 'Đại lý Đồng';
    let discountPercent = 25;
    if (dbLoaiName === 'Kim cương' || totalOrderValue >= 1000000000) {
      if (!dbLoaiName) tier = 'Đại lý Kim Cương';
      discountPercent = 38;
    } else if (dbLoaiName === 'Vàng' || totalOrderValue >= 500000000) {
      if (!dbLoaiName) tier = 'Đại lý Vàng';
      discountPercent = 33;
    } else if (dbLoaiName === 'Bạc' || totalOrderValue >= 200000000) {
      if (!dbLoaiName) tier = 'Đại lý Bạc';
      discountPercent = 28;
    }

    const bbBonuses = Array.isArray(parsedFormValues.bbBonuses) ? parsedFormValues.bbBonuses : [];
    const bbPaymentRule = bbBonuses.find(
      b => String(b.id) === '1' || /tháng|thanh\s*toán/i.test(b.title || '')
    );
    const bbAnnualRule = bbBonuses.find(
      b => String(b.id) === '2' || (/doanh\s*số\s*năm/i.test(b.title || '') && !/vượt/i.test(b.title || ''))
    );
    const bbExceedRule = bbBonuses.find(
      b => String(b.id) === '3' || /vượt/i.test(b.title || '')
    );

    const effectiveThuongThanhToan =
      customer.thuongThanhToan ||
      parsedFormValues.thuongThanhToan ||
      bbPaymentRule?.formula ||
      bbPaymentRule?.desc ||
      '';
    const effectiveThuongDoanhSoNam =
      customer.thuongDoanhSoNam ||
      parsedFormValues.thuongDoanhSoNam ||
      bbAnnualRule?.formula ||
      bbAnnualRule?.desc ||
      '';
    const effectiveThuongVuotDoanhSo =
      customer.thuongVuotDoanhSo ||
      parsedFormValues.thuongVuotDoanhSo ||
      bbExceedRule?.formula ||
      bbExceedRule?.desc ||
      '';
    const coCamKet = Boolean(parsedFormValues.coCamKet || doanhSoCamKetNam > 0);

    res.json({
      success: true,
      data: {
        customer: {
          id: customer.id,
          code: customer.code,
          name: customer.name,
          dienThoai: customer.dienThoai,
          address: customer.address,
          daiDien: customer.daiDien,
          nhom: customer.nhom,
          loai: customer.loai,
          loaiName: dbLoaiName || 'Đồng',
          coCamKet,
          hanMucCongNo,
          doanhSoCamKet: doanhSoCamKetNam,
          doanhSoCamKetThang: monthlyPlanBase,
          thuongDoanhSoNam: effectiveThuongDoanhSoNam,
          thuongThanhToan: effectiveThuongThanhToan,
          thuongVuotDoanhSo: effectiveThuongVuotDoanhSo,
          formValues: customer.formValues || null,
          nguoiChamSoc: customer.nguoiChamSoc || {
            fullName: 'Phạm Quang Việt',
            phone: '0981.183.234',
            role: 'Chuyên viên Kinh doanh Phụ trách'
          },
          tier,
          discountPercent,
          rewardPoints
        },
        metrics: {
          totalOrdersCount,
          totalOrderValue,
          totalPaid,
          currentDebt,
          remainingCredit,
          hanMucCongNo,
          doanhSoCamKet: doanhSoCamKetNam,
          completedOrders,
          fulfillmentRate,
          creditSafetyRate,
          targetAchievedRate,
          rewardPoints,
        },
        monthlyPerformance,
        productSegments,
        healthRatios: [
          { name: 'Tiến độ hoàn thành cam kết năm', value: `${targetAchievedRate}%`, status: targetAchievedRate >= 80 ? 'Tốt' : 'Cần đẩy mạnh', desc: 'Doanh số tích lũy / Chỉ tiêu cam kết' },
          { name: 'Tỷ lệ an toàn hạn mức công nợ', value: `${creditSafetyRate}%`, status: creditSafetyRate >= 50 ? 'An toàn' : 'Cảnh báo nợ', desc: 'Hạn mức khả dụng / Hạn mức được cấp' },
          { name: 'Tỷ lệ giao hàng thành công', value: `${fulfillmentRate}%`, status: 'Xuất sắc', desc: 'Đơn hàng hoàn tất / Tổng đơn đặt' },
          { name: 'Tỷ lệ thanh toán đúng hạn', value: '98.5%', status: 'Rất tốt', desc: 'Hóa đơn tất toán trong chu kỳ' },
          { name: 'Tần suất nhập hàng trung bình', value: totalOrdersCount > 0 ? `${Math.max(1, Math.round(30 / Math.max(1, totalOrdersCount)))} ngày/đơn` : '15 ngày/đơn', status: 'Ổn định', desc: 'Chu kỳ lặp lại đơn hàng' },
          { name: 'Mức xếp hạng tín nhiệm đại lý', value: 'Hạng AAA (5 sao)', status: 'Xuất sắc', desc: 'Đánh giá uy tín & quan hệ hợp tác' },
        ],
        recentOrders: allOrders.slice(0, 10)
      }
    });
  } catch (error) {
    console.error('Lỗi GET /api/dealer/overview:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/api/dealer/products', authenticateToken, async (req, res) => {
  try {
    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
      'Pragma': 'no-cache',
      'Expires': '0'
    });

    // 1. Thành phẩm từ SeajongProduct (toàn bộ 226 sản phẩm)
    const tpList = await prisma.seajongProduct.findMany({
      select: {
        id: true,
        name: true,
        price: true,
        imageUrl: true,
        images: true,
        excerpt: true,
        description: true,
        specs: true,
        url: true,
        promotions: true,
        policies: true,
        slug: true,
        updatedAt: true,
        categories: { select: { id: true, name: true } }
      },
      orderBy: { id: 'asc' }
    });

    // Tạo bản đồ tra cứu ảnh từ SeajongProduct cho linh kiện
    const spLookupMap = new Map();
    tpList.forEach(p => {
      let imgs = [];
      try {
        const parsed = JSON.parse(p.images || '[]');
        if (Array.isArray(parsed) && parsed.length > 0) imgs = parsed;
      } catch (_) { }
      if (p.imageUrl && !imgs.includes(p.imageUrl)) imgs.unshift(p.imageUrl);

      if (imgs.length > 0) {
        if (p.slug) spLookupMap.set(p.slug.toLowerCase().trim(), imgs);
        if (p.name) spLookupMap.set(p.name.toLowerCase().trim(), imgs);
      }
    });

    const formattedTP = tpList.map(p => {
      let firstImg = p.imageUrl || null;
      let parsedImages = [];
      if (p.images) {
        try {
          const parsed = JSON.parse(p.images);
          if (Array.isArray(parsed) && parsed.length > 0) {
            parsedImages = parsed;
            if (!firstImg) firstImg = parsed[0];
          }
        } catch (e) { }
      }
      if (firstImg && !parsedImages.includes(firstImg)) {
        parsedImages.unshift(firstImg);
      }
      let parsedSpecs = {};
      try {
        parsedSpecs = typeof p.specs === 'string' ? JSON.parse(p.specs || '{}') : (p.specs || {});
      } catch (_) { }

      return {
        id: p.id,
        code: `TP-${p.id}`,
        name: p.name,
        price: p.price || 0,
        imageUrl: firstImg,
        images: parsedImages,
        excerpt: p.excerpt || '',
        description: p.description || '',
        specs: parsedSpecs,
        url: p.url || '',
        slug: p.slug || '',
        updatedAt: p.updatedAt ? p.updatedAt.toISOString() : new Date().toISOString(),
        promotions: p.promotions || '[]',
        policies: p.policies || '[]',
        categories: (p.categories || []).map(c => c.id),
        categoryNames: (p.categories || []).map(c => c.name),
        categoryName: p.categories && p.categories.length > 0 ? p.categories[0].name : 'Thành phẩm Seajong',
        itemType: 'thanh-pham',
        unit: 'Bộ'
      };
    });

    // 2. Linh kiện từ InventoryItem (loai = 'vat-tu', 764 sản phẩm)
    const lkList = await prisma.inventoryItem.findMany({
      where: { loai: 'vat-tu' },
      select: {
        id: true,
        code: true,
        tenHang: true,
        giaBan: true,
        giaVon: true,
        donVi: true,
        imageUrl: true,
        thongSoKyThuat: true,
        chatLieu: true,
        ghiChu: true,
        webProductId: true
      },
      orderBy: { tenHang: 'asc' }
    });

    const formattedLK = lkList.map(item => {
      let lkImages = [];
      // Tra cứu xem có ảnh từ SeajongProduct không
      const itemCodeNorm = (item.code || '').toLowerCase().trim();
      const itemNameNorm = (item.tenHang || '').toLowerCase().trim();

      for (const [key, imgs] of spLookupMap.entries()) {
        if ((itemCodeNorm.length > 4 && key.includes(itemCodeNorm)) ||
          (itemNameNorm.length > 8 && key.includes(itemNameNorm))) {
          lkImages = [...imgs];
          break;
        }
      }

      if (lkImages.length === 0 && item.imageUrl) {
        lkImages = [item.imageUrl];
      } else if (item.imageUrl && !lkImages.includes(item.imageUrl)) {
        lkImages.unshift(item.imageUrl);
      }

      return {
        id: item.id,
        code: item.code || `LK-${item.id.slice(-6)}`,
        name: item.tenHang,
        price: item.giaBan > 0 ? item.giaBan : (item.giaVon > 0 ? Math.round(item.giaVon * 1.25) : 85000),
        imageUrl: lkImages[0] || item.imageUrl || null,
        images: lkImages,
        excerpt: item.thongSoKyThuat ? item.thongSoKyThuat.slice(0, 120) : 'Linh kiện chính hãng Seajong',
        description: item.thongSoKyThuat || item.ghiChu || 'Linh kiện, phụ tùng thay thế chính hãng Seajong tiêu chuẩn Hàn Quốc.',
        specs: {
          'Mã linh kiện': item.code || '',
          'Đơn vị tính': item.donVi || 'Cái',
          'Chất liệu': item.chatLieu || 'Đồng mạ Chrome / Thép không gỉ / Nhựa ABS',
          'Quy cách & Thông số': item.thongSoKyThuat || 'Tiêu chuẩn nhà máy Seajong',
        },
        url: '',
        slug: (item.code || `lk-${item.id.slice(-6)}`).toLowerCase(),
        updatedAt: new Date().toISOString(),
        promotions: '[]',
        policies: '[]',
        categories: [999],
        categoryNames: ['Linh kiện / Phụ tùng'],
        categoryName: 'Linh kiện / Phụ tùng',
        itemType: 'linh-kien',
        unit: item.donVi || 'Cái'
      };
    });

    const allProducts = [...formattedTP, ...formattedLK];

    res.json({
      success: true,
      data: allProducts,
      summary: {
        thanhPhamCount: formattedTP.length,
        linhKienCount: formattedLK.length,
        totalCount: allProducts.length
      }
    });
  } catch (error) {
    console.error('Lỗi GET /api/dealer/products:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/api/dealer/orders', authenticateToken, async (req, res) => {
  try {
    if (req.user?.id === 'guest-customer' || req.user?.role === 'CUSTOMER') {
      const guestOrders = await prisma.saleOrder.findMany({
        where: { orderSource: 'customer_portal' },
        include: { saleOrderItems: true },
        orderBy: { createdAt: 'desc' },
      });
      return res.json({ success: true, data: guestOrders });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { customerId: true }
    });

    if (!user || !user.customerId) {
      return res.status(403).json({ success: false, message: 'Chỉ đại lý mới có quyền xem đơn hàng' });
    }

    const customer = await prisma.customer.findUnique({
      where: { id: user.customerId },
      select: { id: true, code: true, name: true }
    });

    // 1. Đơn hàng từ bảng saleOrder
    const directOrders = await prisma.saleOrder.findMany({
      where: { customerId: user.customerId },
      include: {
        saleOrderItems: true
      },
      orderBy: { createdAt: 'desc' }
    });

    // 2. Đơn hàng từ bảng debt_receivables
    const debtRows = await prisma.$queryRawUnsafe(`
      SELECT * FROM debt_receivables 
      WHERE customer_id = ? OR code = ? OR customer_name = ?
    `, user.customerId, `CNPT-${customer?.code}`, customer?.name);

    const receivablesOrders = [];
    const receivablesByCode = new Map();
    debtRows.forEach(dr => {
      try {
        const entries = JSON.parse(dr.entries_json || '[]');
        entries.forEach(e => {
          let orderDate = new Date();
          if (e.date && typeof e.date === 'string' && e.date.includes('/')) {
            const parts = e.date.split('/');
            if (parts.length === 3) {
              orderDate = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
            }
          }
          const rawTitle = (e.title || '').trim();
          const cleanedProductStr = rawTitle
            .replace(/^(?:Đơn\s+(?:bán\s+|mua\s+)?hàng\s*[^:]*:\s*)/i, '')
            .trim();
          const totalOrderAmt = e.contractValue || e.amount || 0;
          let itemQty = 1;
          let itemName = cleanedProductStr || `Sản phẩm Seajong`;
          const qtyMatch = itemName.match(/\((\d+)\s*(?:bộ|chiếc|cái|sp|sản phẩm)\)\s*$/i);
          if (qtyMatch) {
            itemQty = Math.max(1, Number(qtyMatch[1]) || 1);
            itemName = itemName.replace(/\s*\(\d+\s*(?:bộ|chiếc|cái|sp|sản phẩm)\)\s*$/i, '').trim();
          }
          const unitPrice = itemQty > 1 ? Math.round(totalOrderAmt / itemQty) : totalOrderAmt;

          const recOrd = {
            id: e.id || e.code,
            code: e.code,
            ngayDat: orderDate,
            tongTien: totalOrderAmt,
            daThanhToan: e.paidAmount || 0,
            trangThai: e.status === 'ontime' ? 'completed' : e.status === 'due' ? 'approved' : 'completed',
            keToanDuyet: 'approved',
            createdAt: orderDate,
            ghiChu: cleanedProductStr || e.title,
            dueDate: e.dueDate || dr.due_date || null,
            debtStatus: e.status || dr.status || 'ontime',
            statusLabel: e.statusLabel || dr.status_label || 'Trong hạn thanh toán',
            payments: Array.isArray(e.payments) ? e.payments : [],
            saleOrderItems: [
              {
                id: 1,
                tenHang: itemName,
                soLuong: itemQty,
                donGia: unitPrice,
                thanhTien: totalOrderAmt
              }
            ]
          };
          receivablesOrders.push(recOrd);
          if (recOrd.code) receivablesByCode.set(recOrd.code, recOrd);
        });
      } catch (err) { }
    });

    // 3. Lịch sử phiếu thu/chi từ bảng Debt (nếu có)
    const customerDebts = await prisma.debt.findMany({
      where: { customerId: user.customerId },
      orderBy: { createdAt: 'asc' }
    });
    const debtPaymentLogs = [];
    let debtPaidTotal = 0;
    const debtDueByOrderCode = new Map();

    customerDebts.forEach(d => {
      const desc = d.description || '';
      const orderMatch = desc.match(/(DBH-[\w-]+)/i);
      if (orderMatch && d.dueDate) {
        debtDueByOrderCode.set(orderMatch[1], new Date(d.dueDate).toLocaleDateString('vi-VN'));
      }
      const isReturnDebt =
        d.type === 'RETURN' ||
        d.txType === 'return_deduction' ||
        String(d.referenceId || '').toUpperCase().startsWith('ERR-');
      if (!isReturnDebt && Number(d.paidAmount) > 0) {
        debtPaidTotal += Number(d.paidAmount);
        const logIdx = desc.indexOf('[PAYMENT_LOGS]:');
        if (logIdx >= 0) {
          try {
            const logs = JSON.parse(desc.slice(logIdx + 15).trim());
            if (Array.isArray(logs)) {
              logs.forEach(lg => {
                debtPaymentLogs.push({
                  code: lg.ref || lg.id,
                  amount: Number(lg.amount) || Number(d.paidAmount) || 0,
                  date: lg.date,
                  method: lg.method || 'Chuyển khoản ngân hàng',
                  note: lg.note || 'Thanh toán công nợ'
                });
              });
            }
          } catch (_) { }
        }
      }
    });

    const enrichedDirectOrders = directOrders.map((o, idx) => {
      const matchedRec = receivablesByCode.get(o.code);
      const mergedPaid = Math.max(Number(o.daThanhToan) || 0, Number(matchedRec?.daThanhToan) || 0);
      const mergedPayments =
        Array.isArray(matchedRec?.payments) && matchedRec.payments.length > 0
          ? matchedRec.payments
          : idx === 0 && debtPaymentLogs.length > 0
            ? debtPaymentLogs
            : [];
      return {
        ...o,
        tongTien: o.tongTien || matchedRec?.tongTien || 0,
        daThanhToan:
          mergedPaid > 0
            ? mergedPaid
            : idx === 0 && debtPaidTotal > 0
              ? Math.min(o.tongTien || 0, debtPaidTotal)
              : 0,
        dueDate: matchedRec?.dueDate || debtDueByOrderCode.get(o.code) || null,
        debtStatus: matchedRec?.debtStatus || 'ontime',
        statusLabel: matchedRec?.statusLabel || 'Trong hạn thanh toán',
        payments: mergedPayments
      };
    });

    // Trộn và loại bỏ trùng lặp mã đơn
    const existingCodes = new Set(enrichedDirectOrders.map(o => o.code));
    const merged = [
      ...enrichedDirectOrders,
      ...receivablesOrders.filter(ro => !existingCodes.has(ro.code))
    ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    res.json({ success: true, data: merged });
  } catch (error) {
    console.error('Lỗi GET /api/dealer/orders:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/api/dealer/orders', authenticateToken, async (req, res) => {
  try {
    const isGuestCustomer = req.user?.id === 'guest-customer' || req.user?.role === 'CUSTOMER';
    const user = isGuestCustomer
      ? { id: req.user.id, customerId: null }
      : await prisma.user.findUnique({
        where: { id: req.user.id },
        select: { id: true, customerId: true },
      });

    if (!isGuestCustomer && (!user || !user.customerId)) {
      return res.status(403).json({ success: false, message: 'Chỉ đại lý mới có quyền đặt hàng' });
    }

    const { items, ghiChu, ngayGiao, nguoiNhan, soDienThoai, diaChiGiaoHang, nguoiDatHang } = req.body;
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất một sản phẩm' });
    }

    const customer = user?.customerId
      ? await prisma.customer.findUnique({
        where: { id: user.customerId },
        include: { nguoiChamSoc: true },
      })
      : null;

    // Tính tổng tiền đơn hàng
    let total = 0;
    const orderItemsData = items.map(item => {
      const lineTotal = (Number(item.donGia) || 0) * (Number(item.soLuong) || 1);
      total += lineTotal;
      return {
        tenHang: item.tenHang,
        soLuong: Number(item.soLuong) || 1,
        donGia: Number(item.donGia) || 0,
        thanhTien: lineTotal,
        ghiChu: item.ghiChu || '',
        seajongProductId: typeof item.productId === 'number' || (typeof item.productId === 'string' && /^\d+$/.test(item.productId)) ? Number(item.productId) : null,
        inventoryItemId: typeof item.productId === 'string' && !/^\d+$/.test(item.productId) ? item.productId : null,
        hinhAnh: item.hinhAnh || item.imageUrl || null,
        donViTinh: item.donViTinh || item.unit || 'Bộ'
      };
    });

    const isDraft = req.body.isDraft === true || req.body.trangThai === 'draft';
    const orderStatus = isDraft ? 'draft' : 'pending';

    // Tạo mã đơn hàng theo quy tắc: {Mã đại lý}-{YYYYmmdd}-{STT}
    const now = new Date();
    const vnDateStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(now).replace(/-/g, ''); // e.g. "20261028"

    const dealerCode = customer?.code || (isGuestCustomer ? 'KHL' : (user?.customerId || 'DL'));
    const codePrefix = `${dealerCode}-${vnDateStr}-`;

    // Tìm các đơn hàng hiện có của đại lý trong ngày có tiền tố codePrefix
    const sameDayOrders = await prisma.saleOrder.findMany({
      where: {
        code: {
          startsWith: codePrefix
        }
      },
      select: { code: true }
    });

    let maxSeq = 0;
    for (const ord of sameDayOrders) {
      const parts = ord.code.split('-');
      const seqStr = parts[parts.length - 1];
      const seqNum = parseInt(seqStr, 10);
      if (!isNaN(seqNum) && seqNum > maxSeq) {
        maxSeq = seqNum;
      }
    }

    let nextSeq = maxSeq + 1;
    let orderCode = `${codePrefix}${String(nextSeq).padStart(2, '0')}`;
    while (sameDayOrders.some(o => o.code === orderCode)) {
      nextSeq++;
      orderCode = `${codePrefix}${String(nextSeq).padStart(2, '0')}`;
    }

    const saleOrder = await prisma.saleOrder.create({
      data: {
        code: orderCode,
        customerId: user?.customerId || null,
        ngayDat: new Date(),
        ngayGiao: ngayGiao ? new Date(ngayGiao) : null,
        tongTien: total,
        daThanhToan: Math.max(0, Number(req.body.daThanhToan) || 0),
        trangThai: orderStatus,
        keToanDuyet: 'pending',
        ghiChu: ghiChu || (isDraft ? `Lưu đơn nháp` : `${isGuestCustomer ? 'Khách hàng' : `Đại lý ${customer?.name || ''}`} đặt đơn trực tuyến`),
        nguoiPhuTrach: customer?.nguoiChamSoc?.fullName || 'Bộ phận Kinh doanh',
        nguoiNhan: nguoiNhan || customer?.daiDien || customer?.name || 'Khách hàng Seajong',
        soDienThoai: soDienThoai || customer?.dienThoai || '',
        diaChiGiaoHang: diaChiGiaoHang || customer?.address || '',
        nguoiDatHang: nguoiDatHang || req.user?.name || customer?.name || 'Khách hàng Seajong',
        orderSource: isGuestCustomer ? 'customer_portal' : 'dealer_portal',
        saleOrderItems: {
          create: orderItemsData
        }
      },
      include: {
        saleOrderItems: true,
        customer: true
      }
    });

    if (!isDraft) {
      // Gửi thông báo đến người chăm sóc hoặc bộ phận kinh doanh
      try {
        const salesAdmins = await prisma.user.findMany({
          where: {
            OR: [
              { role: 'ADMIN' },
              { deptAccess: { contains: 'sales' } }
            ]
          },
          take: 5
        });

        for (const sa of salesAdmins) {
          const senderLabel = isGuestCustomer
            ? `Khách hàng ${nguoiNhan || nguoiDatHang || ''}`.trim()
            : `Đại lý ${customer?.name || ''}`.trim();
          await prisma.notification.create({
            data: {
              title: `🛒 Đơn hàng yêu cầu mới: ${customer?.name || nguoiNhan || orderCode}`,
              content: `${senderLabel} vừa gửi đơn hàng yêu cầu ${orderCode} trị giá ${total.toLocaleString('vi-VN')} đ. Vui lòng kiểm tra và phê duyệt.`,
              type: 'info',
              priority: 'high',
              audienceType: 'individual',
              audienceValue: sa.id,
              createdById: user?.id || sa.id
            }
          });
        }
      } catch (notifErr) {
        console.warn('Không thể gửi notification:', notifErr.message);
      }
    }

    if (!isDraft) {
      try {
        await syncOrderToAccountingAndDebt(saleOrder.id);
      } catch (accErr) {
        console.warn('[DealerOrder] Cảnh báo đồng bộ kế toán công nợ:', accErr.message);
      }
    }

    res.json({
      success: true,
      message: isDraft
        ? 'Đơn hàng đã được lưu nháp thành công!'
        : 'Đơn hàng đã được gửi thành công đến Bộ phận Kinh doanh!',
      order: saleOrder
    });
  } catch (error) {
    console.error('Lỗi POST /api/dealer/orders:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Cập nhật đơn hàng (đặc biệt là đơn nháp)
router.put('/api/dealer/orders/:id', authenticateToken, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { customerId: true }
    });

    if (!user || !user.customerId) {
      return res.status(403).json({ success: false, message: 'Chỉ đại lý mới có quyền thao tác' });
    }

    const { id } = req.params;
    const existing = await prisma.saleOrder.findUnique({
      where: { id }
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng' });
    }

    if (existing.customerId !== user.customerId) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền sửa đơn hàng này' });
    }

    const { items, ghiChu, ngayGiao, nguoiNhan, soDienThoai, diaChiGiaoHang, isDraft } = req.body;
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất một sản phẩm' });
    }

    let total = 0;
    const orderItemsData = items.map(item => {
      const lineTotal = (Number(item.donGia) || 0) * (Number(item.soLuong) || 1);
      total += lineTotal;
      return {
        saleOrderId: id,
        tenHang: item.tenHang,
        soLuong: Number(item.soLuong) || 1,
        donGia: Number(item.donGia) || 0,
        thanhTien: lineTotal,
        ghiChu: item.ghiChu || '',
        seajongProductId: typeof item.productId === 'number' || (typeof item.productId === 'string' && /^\d+$/.test(item.productId)) ? Number(item.productId) : null,
        inventoryItemId: typeof item.productId === 'string' && !/^\d+$/.test(item.productId) ? item.productId : null,
        hinhAnh: item.hinhAnh || item.imageUrl || null,
        donViTinh: item.donViTinh || item.unit || 'Bộ'
      };
    });

    const newStatus = isDraft ? 'draft' : 'pending';

    await prisma.saleOrderItem.deleteMany({ where: { saleOrderId: id } });
    await prisma.saleOrderItem.createMany({ data: orderItemsData });

    const updated = await prisma.saleOrder.update({
      where: { id },
      data: {
        tongTien: total,
        daThanhToan: req.body.daThanhToan !== undefined ? Math.max(0, Number(req.body.daThanhToan) || 0) : existing.daThanhToan,
        trangThai: newStatus,
        ngayGiao: ngayGiao ? new Date(ngayGiao) : null,
        ghiChu: ghiChu || '',
        nguoiNhan: nguoiNhan || '',
        soDienThoai: soDienThoai || '',
        diaChiGiaoHang: diaChiGiaoHang || ''
      },
      include: { saleOrderItems: true, customer: true }
    });

    res.json({
      success: true,
      message: isDraft ? 'Đã cập nhật đơn nháp thành công!' : 'Đã gửi đơn hàng đến Bộ phận Kinh doanh!',
      order: updated
    });
  } catch (error) {
    console.error('Lỗi PUT /api/dealer/orders/:id:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Xoá đơn hàng (chỉ cho phép xoá đơn nháp)
router.delete('/api/dealer/orders/:id', authenticateToken, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { customerId: true }
    });

    if (!user || !user.customerId) {
      return res.status(403).json({ success: false, message: 'Chỉ đại lý mới có quyền thao tác' });
    }

    const { id } = req.params;
    const existing = await prisma.saleOrder.findUnique({
      where: { id }
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng' });
    }

    if (existing.customerId !== user.customerId) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền xoá đơn hàng này' });
    }

    // Nút xoá chỉ mở với các đơn có trạng thái bản nháp
    if (existing.trangThai !== 'draft') {
      return res.status(400).json({ success: false, message: 'Chỉ có thể xoá đơn hàng ở trạng thái bản nháp' });
    }

    await releaseSaleOrderHeldInventory(id);
    await prisma.saleOrderItem.deleteMany({ where: { saleOrderId: id } });
    await prisma.saleOrder.delete({ where: { id } });

    res.json({ success: true, message: 'Đã xoá đơn hàng bản nháp thành công' });
  } catch (error) {
    console.error('Lỗi DELETE /api/dealer/orders/:id:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Gửi đơn hàng bản nháp đến Bộ phận Kinh doanh để duyệt
router.post('/api/dealer/orders/:id/submit', authenticateToken, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { customerId: true }
    });

    if (!user || !user.customerId) {
      return res.status(403).json({ success: false, message: 'Chỉ đại lý mới có quyền thao tác' });
    }

    const { id } = req.params;
    const existing = await prisma.saleOrder.findUnique({
      where: { id },
      include: { customer: true }
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng' });
    }

    if (existing.customerId !== user.customerId) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền gửi đơn hàng này' });
    }

    const updated = await prisma.saleOrder.update({
      where: { id },
      data: {
        trangThai: 'pending'
      },
      include: { saleOrderItems: true, customer: true }
    });

    // Gửi thông báo đến sales
    try {
      const salesAdmins = await prisma.user.findMany({
        where: {
          OR: [
            { role: 'ADMIN' },
            { deptAccess: { contains: 'sales' } }
          ]
        },
        take: 5
      });

      for (const sa of salesAdmins) {
        await prisma.notification.create({
          data: {
            title: `🛒 Đơn hàng mới từ đại lý: ${existing.customer?.name || existing.code}`,
            content: `Đại lý ${existing.customer?.name || 'Khách hàng'} vừa gửi đơn hàng ${existing.code} trị giá ${existing.tongTien.toLocaleString('vi-VN')} đ. Vui lòng kiểm tra và phê duyệt.`,
            type: 'info',
            priority: 'high',
            audienceType: 'individual',
            audienceValue: sa.id,
            createdById: user.id
          }
        });
      }
    } catch (notifErr) {
      console.warn('Không thể gửi notification:', notifErr.message);
    }

    res.json({
      success: true,
      message: 'Đơn hàng đã được gửi thành công đến Bộ phận Kinh doanh!',
      order: updated
    });
  } catch (error) {
    console.error('Lỗi POST /api/dealer/orders/:id/submit:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// -------------------------------------------------------------
// API LIÊN HỆ KINH DOANH AN TOÀN CHO CỔNG KHÁCH HÀNG / ĐẠI LÝ
// -------------------------------------------------------------
router.get('/api/dealer/sales-contacts', authenticateToken, async (req, res) => {
  try {
    const employees = await prisma.employee.findMany({
      where: {
        departmentCode: 'sales',
        status: { not: 'resigned' },
        profileStatus: { not: 'resigned' },
      },
      include: { user: { select: { id: true, email: true } } },
      orderBy: { fullName: 'asc' },
    });
    const result = employees.map((emp) => ({
      id: emp.user?.id || emp.id,
      userId: emp.user?.id || '',
      employeeId: emp.id,
      code: emp.code || '',
      name: emp.fullName || '',
      phone: emp.phone || '',
      email: emp.workEmail || emp.user?.email || '',
      position: emp.position || 'Chuyên viên Kinh doanh',
      department: emp.departmentName || 'Kinh doanh',
      departmentCode: emp.departmentCode || 'sales',
    }));
    res.json(result);
  } catch (error) {
    console.error('Lỗi GET /api/dealer/sales-contacts:', error);
    res.status(500).json({ error: error.message });
  }
});

// -------------------------------------------------------------
// API YÊU CẦU HỖ TRỢ ĐẠI LÝ (DealerSupportTicket <-> Phòng Kinh doanh)
// -------------------------------------------------------------
router.get('/api/dealer/support-tickets', authenticateToken, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { id: true, customerId: true, role: true }
    });

    const userRole = String(user?.role || req.user?.role || '').toUpperCase();
    const isPortalRole = userRole === 'DEALER' || userRole === 'CUSTOMER' || Boolean(user?.customerId);
    const isSalesScope = !isPortalRole && (req.query.scope === 'sales' || req.query.scope !== 'dealer');

    if (isSalesScope) {
      const tickets = await prisma.dealerSupportTicket.findMany({
        where: {
          status: { not: 'Draft' }
        },
        include: {
          handler: {
            select: { id: true, code: true, fullName: true, phone: true, workEmail: true, position: true }
          }
        },
        orderBy: { createdAt: 'desc' }
      });

      const customerIds = [...new Set(tickets.map((t) => t.customerId).filter(Boolean))];
      const customers = customerIds.length
        ? await prisma.customer.findMany({
          where: { id: { in: customerIds } },
          include: {
            nguoiChamSoc: {
              select: { id: true, code: true, fullName: true, phone: true, workEmail: true, position: true }
            }
          }
        })
        : [];
      const customerMap = new Map(customers.map((c) => [c.id, c]));

      const enrichedAll = tickets.map((t) => {
        const cust = t.customerId ? customerMap.get(t.customerId) : null;
        const rawContent = String(t.content || '');
        const orderMatch = rawContent.match(/\[Đơn hàng:\s*([^\]]+)\]/);
        const urgentMatch = /\[Ưu tiên:\s*Khẩn cấp\]/.test(rawContent);
        const cleanContent = rawContent
          .replace(/\[Đơn hàng:\s*[^\]]+\]\s*/g, '')
          .replace(/\[Ưu tiên:\s*[^\]]+\]\s*/g, '')
          .trim();

        return {
          ...t,
          orderCode: t.orderCode || (orderMatch ? orderMatch[1].trim() : null),
          priority: t.priority && t.priority !== 'normal' ? t.priority : (urgentMatch ? 'urgent' : (t.priority || 'normal')),
          content: cleanContent,
          customer: cust
            ? {
              id: cust.id,
              code: cust.code,
              name: cust.name,
              dienThoai: cust.dienThoai,
              address: cust.address,
              loai: cust.loai,
              nhom: cust.nhom
            }
            : null,
          handler: t.handler || cust?.nguoiChamSoc || null
        };
      });

      return res.json({ success: true, data: enrichedAll });
    }

    let targetCustomerId = user?.customerId || null;
    if (!targetCustomerId && user?.role === 'ADMIN') {
      const firstDealer = await prisma.customer.findFirst({
        orderBy: { createdAt: 'desc' },
        select: { id: true }
      });
      targetCustomerId = firstDealer?.id || null;
    }

    if (!targetCustomerId) {
      return res.json({ success: true, data: [] });
    }

    const customer = await prisma.customer.findUnique({
      where: { id: targetCustomerId },
      include: {
        nguoiChamSoc: {
          select: { id: true, code: true, fullName: true, phone: true, workEmail: true, position: true }
        }
      }
    });

    const tickets = await prisma.dealerSupportTicket.findMany({
      where: {
        OR: [
          { customerId: targetCustomerId },
          ...(customer?.name ? [{ dealerName: customer.name }] : [])
        ]
      },
      include: {
        handler: {
          select: { id: true, code: true, fullName: true, phone: true, workEmail: true, position: true }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    const enriched = tickets.map((t) => {
      const rawContent = String(t.content || '');
      const orderMatch = rawContent.match(/\[Đơn hàng:\s*([^\]]+)\]/);
      const urgentMatch = /\[Ưu tiên:\s*Khẩn cấp\]/.test(rawContent);
      const cleanContent = rawContent
        .replace(/\[Đơn hàng:\s*[^\]]+\]\s*/g, '')
        .replace(/\[Ưu tiên:\s*[^\]]+\]\s*/g, '')
        .trim();

      return {
        ...t,
        orderCode: t.orderCode || (orderMatch ? orderMatch[1].trim() : null),
        priority: t.priority && t.priority !== 'normal' ? t.priority : (urgentMatch ? 'urgent' : (t.priority || 'normal')),
        content: cleanContent,
        handler: t.handler || customer?.nguoiChamSoc || null
      };
    });

    res.json({ success: true, data: enriched });
  } catch (error) {
    console.error('Lỗi GET /api/dealer/support-tickets:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/api/sales/dealer-support-tickets', async (req, res) => {
  try {
    const tickets = await prisma.dealerSupportTicket.findMany({
      where: {
        status: { not: 'Draft' }
      },
      include: {
        handler: {
          select: { id: true, code: true, fullName: true, phone: true, workEmail: true, position: true }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    const customerIds = [...new Set(tickets.map((t) => t.customerId).filter(Boolean))];
    const customers = customerIds.length
      ? await prisma.customer.findMany({
        where: { id: { in: customerIds } },
        include: {
          nguoiChamSoc: {
            select: { id: true, code: true, fullName: true, phone: true, workEmail: true, position: true }
          }
        }
      })
      : [];
    const customerMap = new Map(customers.map((c) => [c.id, c]));

    const enrichedAll = tickets.map((t) => {
      const cust = t.customerId ? customerMap.get(t.customerId) : null;
      const rawContent = String(t.content || '');
      const orderMatch = rawContent.match(/\[Đơn hàng:\s*([^\]]+)\]/);
      const urgentMatch = /\[Ưu tiên:\s*Khẩn cấp\]/.test(rawContent);
      const cleanContent = rawContent
        .replace(/\[Đơn hàng:\s*[^\]]+\]\s*/g, '')
        .replace(/\[Ưu tiên:\s*[^\]]+\]\s*/g, '')
        .trim();

      return {
        ...t,
        orderCode: t.orderCode || (orderMatch ? orderMatch[1].trim() : null),
        priority: t.priority && t.priority !== 'normal' ? t.priority : (urgentMatch ? 'urgent' : (t.priority || 'normal')),
        content: cleanContent,
        customer: cust
          ? {
            id: cust.id,
            code: cust.code,
            name: cust.name,
            dienThoai: cust.dienThoai,
            address: cust.address,
            loai: cust.loai,
            nhom: cust.nhom
          }
          : null,
        handler: t.handler || cust?.nguoiChamSoc || null
      };
    });

    res.json({ success: true, data: enrichedAll });
  } catch (error) {
    console.error('Lỗi GET /api/sales/dealer-support-tickets:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/api/sales/dealer-support-tickets', async (req, res) => {
  try {
    const { dealerName, customerId, type, title, content, orderCode, priority, handlerId } = req.body;
    if (!title || !String(title).trim()) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập tiêu đề yêu cầu hỗ trợ' });
    }

    const now = new Date();
    const vnDateStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(now).replace(/-/g, '');

    const codePrefix = `YCDL-${vnDateStr}-`;
    const sameDayTickets = await prisma.dealerSupportTicket.findMany({
      where: { code: { startsWith: codePrefix } },
      select: { code: true }
    });

    let maxSeq = 0;
    for (const tk of sameDayTickets) {
      const parts = tk.code.split('-');
      const seqNum = parseInt(parts[parts.length - 1], 10);
      if (!isNaN(seqNum) && seqNum > maxSeq) maxSeq = seqNum;
    }
    const ticketCode = `${codePrefix}${String(maxSeq + 1).padStart(2, '0')}`;

    const created = await prisma.dealerSupportTicket.create({
      data: {
        code: ticketCode,
        customerId: customerId || null,
        dealerName: dealerName ? String(dealerName).trim() : 'Đại lý Seajong',
        type: type || 'Kệ trưng bày & POSM',
        orderCode: orderCode ? String(orderCode).trim() : null,
        priority: priority === 'urgent' ? 'urgent' : 'normal',
        title: String(title).trim(),
        content: content ? String(content).trim() : '',
        status: 'Pending',
        requestDate: now,
        handlerId: handlerId || null,
      },
      include: {
        handler: {
          select: { id: true, code: true, fullName: true, phone: true, workEmail: true, position: true }
        }
      }
    });

    try {
      let recipientId = null;
      if (handlerId) {
        const emp = await prisma.employee.findUnique({
          where: { id: handlerId },
          include: { user: true }
        });
        recipientId = emp?.user?.id;
      }
      await sendCrossDeptNotification({
        title: `🎫 Yêu cầu hỗ trợ đại lý mới: ${created.code}`,
        content: `Đại lý "${created.dealerName}" gửi yêu cầu hỗ trợ: "${created.title}" [Loại: ${created.type}]. Vui lòng tiếp nhận và xử lý.`,
        type: priority === 'urgent' ? 'urgent' : 'info',
        priority: priority === 'urgent' ? 'urgent' : 'high',
        sourceDept: 'Bộ phận Đại lý',
        targetDept: 'sales',
        recipientUserIds: recipientId ? [recipientId] : undefined,
        senderName: created.dealerName,
        link: '/sales/dealer-support',
        entityType: 'DEALER_TICKET',
        entityId: created.id,
      });
    } catch (ne) {
      console.warn('[DealerTicket notification error]:', ne.message);
    }

    res.json({ success: true, message: 'Tạo yêu cầu hỗ trợ thành công', data: created });
  } catch (error) {
    console.error('Lỗi POST /api/sales/dealer-support-tickets:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/api/dealer/support-tickets', authenticateToken, async (req, res) => {
  try {
    const isGuestCustomer = req.user?.id === 'guest-customer' || req.user?.role === 'CUSTOMER';
    const user = isGuestCustomer
      ? { id: req.user.id, name: req.user.name || 'Khách hàng Seajong', customerId: null }
      : await prisma.user.findUnique({
        where: { id: req.user.id },
        select: { id: true, name: true, customerId: true },
      });

    if (!isGuestCustomer && (!user || !user.customerId)) {
      return res.status(403).json({ success: false, message: 'Chỉ đại lý mới có quyền tạo yêu cầu hỗ trợ' });
    }

    const { type, title, content, orderCode, priority, isDraft } = req.body;
    if (!title || !String(title).trim()) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập tiêu đề yêu cầu' });
    }

    const customer = user?.customerId
      ? await prisma.customer.findUnique({
        where: { id: user.customerId },
        include: {
          nguoiChamSoc: {
            select: { id: true, code: true, fullName: true, phone: true, workEmail: true, userId: true },
          },
        },
      })
      : null;

    const now = new Date();
    const vnDateStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(now).replace(/-/g, '');

    // Tự sinh mã yêu cầu theo cấu trúc: YCDL-YYYYmmdd-STT
    const codePrefix = `YCDL-${vnDateStr}-`;

    const sameDayTickets = await prisma.dealerSupportTicket.findMany({
      where: { code: { startsWith: codePrefix } },
      select: { code: true }
    });

    let maxSeq = 0;
    for (const tk of sameDayTickets) {
      const parts = tk.code.split('-');
      const seqNum = parseInt(parts[parts.length - 1], 10);
      if (!isNaN(seqNum) && seqNum > maxSeq) maxSeq = seqNum;
    }

    let nextSeq = maxSeq + 1;
    let ticketCode = `${codePrefix}${String(nextSeq).padStart(2, '0')}`;
    while (sameDayTickets.some(t => t.code === ticketCode)) {
      nextSeq++;
      ticketCode = `${codePrefix}${String(nextSeq).padStart(2, '0')}`;
    }

    const cleanOrderCode = orderCode ? String(orderCode).trim() : null;
    const normalizedPriority = priority === 'urgent' ? 'urgent' : 'normal';
    const cleanContent = String(content || '')
      .replace(/\[Đơn hàng:\s*[^\]]+\]\s*/g, '')
      .replace(/\[Ưu tiên:\s*[^\]]+\]\s*/g, '')
      .trim();

    const ticketStatus = isDraft ? 'Draft' : 'Pending';

    const created = await prisma.dealerSupportTicket.create({
      data: {
        code: ticketCode,
        customerId: user.customerId,
        dealerName: customer?.name || user.name || 'Đại lý Seajong',
        type: type || 'Bảo hành & Linh kiện',
        orderCode: cleanOrderCode,
        priority: normalizedPriority,
        title: String(title).trim(),
        content: cleanContent,
        status: ticketStatus,
        requestDate: now,
        handlerId: customer?.nguoiChamSoc?.id || null
      },
      include: {
        handler: {
          select: { id: true, code: true, fullName: true, phone: true, workEmail: true, position: true }
        }
      }
    });

    if (!isDraft) {
      try {
        await sendCrossDeptNotification({
          title: `🎧 Yêu cầu hỗ trợ mới từ ${customer?.name || ticketCode}`,
          content: `[${created.type}] ${created.title} (${ticketCode}). Chuyên viên phụ trách: ${customer?.nguoiChamSoc?.fullName || 'Phòng Kinh doanh'}.`,
          type: normalizedPriority === 'urgent' ? 'urgent' : 'info',
          priority: normalizedPriority === 'urgent' ? 'urgent' : 'high',
          sourceDept: 'Cổng Đại lý',
          targetDept: 'sales',
          recipientUserIds: customer?.nguoiChamSoc?.userId ? [customer.nguoiChamSoc.userId] : undefined,
          senderUserId: user.id,
          senderName: customer?.name || user.name || 'Đại lý Seajong',
          link: '/sales/dealer-support',
          entityType: 'DEALER_TICKET',
          entityId: created.id,
        });
      } catch (notifErr) {
        console.warn('Không thể gửi thông báo yêu cầu hỗ trợ:', notifErr.message);
      }
    }

    res.json({
      success: true,
      message: isDraft
        ? 'Đã lưu nháp yêu cầu hỗ trợ!'
        : 'Đã gửi yêu cầu hỗ trợ tới Phòng Kinh doanh!',
      ticket: {
        ...created,
        handler: created.handler || customer?.nguoiChamSoc || null
      }
    });
  } catch (error) {
    console.error('Lỗi POST /api/dealer/support-tickets:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/api/dealer/support-tickets/:id', authenticateToken, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { id: true, customerId: true, role: true, employee: { select: { id: true, fullName: true } } }
    });

    if (!user) {
      return res.status(401).json({ success: false, message: 'Chưa xác thực người dùng' });
    }

    const { id } = req.params;
    const existing = await prisma.dealerSupportTicket.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy yêu cầu hỗ trợ' });
    }

    const isSalesStaff = !user.customerId || user.role === 'ADMIN';
    if (!isSalesStaff && existing.customerId !== user.customerId) {
      return res.status(403).json({ success: false, message: 'Không có quyền thao tác trên yêu cầu này' });
    }

    const { type, title, content, orderCode, priority, isDraft, status, responseContent, handlerId } = req.body;
    const cleanOrderCode = orderCode !== undefined ? (orderCode ? String(orderCode).trim() : null) : existing.orderCode;
    const normalizedPriority = priority !== undefined ? (priority === 'urgent' ? 'urgent' : 'normal') : (existing.priority || 'normal');
    const cleanContent = content !== undefined
      ? String(content)
        .replace(/\[Đơn hàng:\s*[^\]]+\]\s*/g, '')
        .replace(/\[Ưu tiên:\s*[^\]]+\]\s*/g, '')
        .trim()
      : existing.content;

    let newStatus = existing.status;
    if (status !== undefined) {
      newStatus = status;
    } else if (isDraft === true) {
      newStatus = 'Draft';
    } else if (isDraft === false) {
      newStatus = 'Pending';
    }

    const isResolvedStatus = newStatus === 'Resolved' || newStatus === 'Completed';

    const updated = await prisma.dealerSupportTicket.update({
      where: { id },
      data: {
        type: type || existing.type,
        orderCode: cleanOrderCode,
        priority: normalizedPriority,
        title: title ? String(title).trim() : existing.title,
        content: cleanContent,
        status: newStatus,
        ...(responseContent !== undefined ? { responseContent: String(responseContent).trim() } : {}),
        ...(handlerId !== undefined ? { handlerId: handlerId || null } : (isSalesStaff && !existing.handlerId && user.employee?.id ? { handlerId: user.employee.id } : {})),
        ...(status !== undefined ? { resolvedAt: isResolvedStatus ? new Date() : null } : {})
      },
      include: {
        handler: {
          select: { id: true, code: true, fullName: true, phone: true, workEmail: true, position: true }
        }
      }
    });

    res.json({
      success: true,
      message: isSalesStaff && (status !== undefined || responseContent !== undefined)
        ? 'Đã cập nhật xử lý và phản hồi yêu cầu hỗ trợ đại lý!'
        : newStatus === 'Draft'
          ? 'Đã cập nhật bản nháp yêu cầu!'
          : 'Đã cập nhật và gửi yêu cầu tới Phòng Kinh doanh!',
      ticket: updated
    });
  } catch (error) {
    console.error('Lỗi PUT /api/dealer/support-tickets/:id:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/api/sales/dealer-support-tickets/:id', authenticateToken, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { id: true, name: true, customerId: true, role: true, employee: { select: { id: true, fullName: true } } }
    });

    const { id } = req.params;
    const existing = await prisma.dealerSupportTicket.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy yêu cầu hỗ trợ' });
    }

    const { status, responseContent, handlerId } = req.body;
    const newStatus = status || existing.status;
    const isResolvedStatus = newStatus === 'Resolved' || newStatus === 'Completed';

    const updated = await prisma.dealerSupportTicket.update({
      where: { id },
      data: {
        status: newStatus,
        ...(responseContent !== undefined ? { responseContent: String(responseContent).trim() } : {}),
        ...(handlerId !== undefined
          ? { handlerId: handlerId || null }
          : !existing.handlerId && user?.employee?.id
            ? { handlerId: user.employee.id }
            : {}),
        resolvedAt: isResolvedStatus ? new Date() : null
      },
      include: {
        handler: {
          select: { id: true, code: true, fullName: true, phone: true, workEmail: true, position: true }
        }
      }
    });

    // Gửi thông báo về cho tài khoản Đại lý nếu có customerId
    if (existing.customerId) {
      try {
        const dealerUsers = await prisma.user.findMany({
          where: { customerId: existing.customerId },
          select: { id: true }
        });
        for (const du of dealerUsers) {
          await prisma.notification.create({
            data: {
              title: isResolvedStatus
                ? `✅ Yêu cầu hỗ trợ ${existing.code} đã được xử lý`
                : `🔄 Phòng Kinh doanh đang xử lý yêu cầu ${existing.code}`,
              content: responseContent
                ? `[${existing.title}] Phản hồi: ${String(responseContent).trim()}`
                : `Yêu cầu "${existing.title}" đã được chuyển sang trạng thái: ${isResolvedStatus ? 'Đã xử lý' : 'Đang xử lý'}.`,
              type: isResolvedStatus ? 'success' : 'info',
              priority: 'normal',
              audienceType: 'individual',
              audienceValue: du.id,
              createdById: user?.id || null
            }
          });
        }
      } catch (notifErr) {
        console.warn('Không thể gửi thông báo phản hồi cho đại lý:', notifErr.message);
      }
    }

    res.json({
      success: true,
      message: 'Đã cập nhật xử lý & phản hồi yêu cầu hỗ trợ đại lý!',
      ticket: updated
    });
  } catch (error) {
    console.error('Lỗi PUT /api/sales/dealer-support-tickets/:id:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.delete('/api/sales/dealer-support-tickets', authenticateToken, async (req, res) => {
  try {
    const { ids } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Danh sách ID cần xoá không hợp lệ' });
    }
    await prisma.dealerSupportTicket.deleteMany({
      where: { id: { in: ids } }
    });
    res.json({ success: true, message: `Đã xoá ${ids.length} yêu cầu hỗ trợ đại lý` });
  } catch (error) {
    console.error('Lỗi DELETE /api/sales/dealer-support-tickets:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.delete('/api/sales/dealer-support-tickets/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.dealerSupportTicket.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy yêu cầu hỗ trợ' });
    }
    await prisma.dealerSupportTicket.delete({ where: { id } });
    res.json({ success: true, message: 'Đã xoá yêu cầu hỗ trợ thành công' });
  } catch (error) {
    console.error('Lỗi DELETE /api/sales/dealer-support-tickets/:id:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.delete('/api/dealer/support-tickets/:id', authenticateToken, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { id: true, customerId: true }
    });

    if (!user || !user.customerId) {
      return res.status(403).json({ success: false, message: 'Chỉ đại lý mới có quyền thao tác' });
    }

    const { id } = req.params;
    const existing = await prisma.dealerSupportTicket.findUnique({ where: { id } });
    if (!existing || existing.customerId !== user.customerId) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy yêu cầu hỗ trợ' });
    }

    if (existing.status === 'Resolved' || existing.status === 'Completed') {
      return res.status(400).json({ success: false, message: 'Không thể xoá yêu cầu đã được xử lý hoàn tất' });
    }

    await prisma.dealerSupportTicket.delete({ where: { id } });
    res.json({ success: true, message: 'Đã xoá yêu cầu hỗ trợ thành công' });
  } catch (error) {
    console.error('Lỗi DELETE /api/dealer/support-tickets/:id:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ── GET /api/plan-finance/quotations/next-code ──────────────────────────────
router.get('/api/plan-finance/quotations/next-code', async (req, res) => {
  try {
    const type = req.query.type || 'agency';
    const now = new Date();
    const utcTime = now.getTime() + now.getTimezoneOffset() * 60000;
    const ICTTime = new Date(utcTime + 3600000 * 7);
    const yyyy = ICTTime.getFullYear();
    const mm = String(ICTTime.getMonth() + 1).padStart(2, '0');
    const dd = String(ICTTime.getDate()).padStart(2, '0');
    const todayStr = `${yyyy}${mm}${dd}`;
    const prefix = (type === 'agency' ? 'QUO-' : 'BG-') + `${todayStr}-`;

    const todayQuotes = await prisma.quotation.findMany({
      where: { code: { startsWith: prefix } },
      select: { code: true },
    });
    let maxSTT = 0;
    for (const q of todayQuotes) {
      if (q.code) {
        const parts = q.code.split('-');
        const sttVal = parseInt(parts[parts.length - 1], 10);
        if (!isNaN(sttVal) && sttVal > maxSTT) maxSTT = sttVal;
      }
    }
    const nextCode = `${prefix}${String(maxSTT + 1).padStart(3, '0')}`;
    res.json({ nextCode });
  } catch (err) {
    console.error('Lỗi GET /api/plan-finance/quotations/next-code:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/plan-finance/approvers ─────────────────────────────────────────
router.get('/api/plan-finance/approvers', async (req, res) => {
  try {
    const [employees, posCategories] = await Promise.all([
      prisma.employee.findMany({
        include: { user: true },
        orderBy: { fullName: 'asc' },
      }),
      prisma.category.findMany({
        where: { type: 'position' },
      }),
    ]);
    const posMap = {};
    for (const c of posCategories) {
      if (c.code) posMap[c.code] = c.name;
      if (c.id) posMap[c.id] = c.name;
    }
    const boardEmployees = employees.filter((e) => {
      const lvl = String(e.level || '').toLowerCase();
      return e.departmentCode === 'board' || lvl === 'director' || lvl === 'deputy_director';
    });
    const listToMap = boardEmployees.length > 0 ? boardEmployees : employees;
    const approvers = listToMap
      .map((e) => {
        const resolvedPos = posMap[e.position] || e.position || 'Ban Giám đốc';
        return {
          id: e.userId || e.id,
          employeeId: e.id,
          name: e.fullName,
          position: resolvedPos,
          role: resolvedPos,
          department: e.departmentName || e.department || 'Ban Giám đốc',
          email: e.email || e.user?.email || '',
        };
      })
      .sort((a, b) => {
        const aIsDirector = a.position.toLowerCase() === 'giám đốc' ? 0 : 1;
        const bIsDirector = b.position.toLowerCase() === 'giám đốc' ? 0 : 1;
        if (aIsDirector !== bIsDirector) return aIsDirector - bIsDirector;
        return a.name.localeCompare(b.name, 'vi');
      });
    res.json({ approvers });
  } catch (err) {
    res.json({ approvers: [] });
  }
});

// ── GET, POST, DELETE /api/plan-finance/quotations ──────────────────────────
function matchesTimeFilter(dateVal, timeFilter) {
  if (!timeFilter || timeFilter === 'all') return true;
  if (!dateVal) return false;
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return false;

  const now = new Date();
  const targetDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (timeFilter === 'today') {
    return targetDay.getTime() === todayStart.getTime();
  }
  if (timeFilter === 'yesterday') {
    const yesterdayStart = new Date(todayStart);
    yesterdayStart.setDate(todayStart.getDate() - 1);
    return targetDay.getTime() === yesterdayStart.getTime();
  }
  if (timeFilter === 'this_week') {
    const dayOfWeek = todayStart.getDay();
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const weekStart = new Date(todayStart);
    weekStart.setDate(todayStart.getDate() + diffToMonday);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    return targetDay >= weekStart && targetDay <= weekEnd;
  }
  if (timeFilter === 'this_month') {
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }
  if (timeFilter === 'this_year') {
    return d.getFullYear() === now.getFullYear();
  }
  return true;
}

router.get('/api/plan-finance/quotations', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const pageSize = Math.min(Math.max(1, parseInt(req.query.pageSize) || 10), 100);
    const search = (req.query.search || '').trim().toLowerCase();
    const trangThai = req.query.trangThai;
    const timeFilter = (req.query.time || '').trim();

    const where = {};
    if (trangThai) where.trangThai = trangThai;

    const allQuotations = await prisma.quotation.findMany({
      where,
      include: {
        customer: true,
        nguoiPhuTrach: true,
        items: true,
        negotiations: {
          orderBy: { ngay: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    let filtered = allQuotations;
    if (timeFilter) {
      filtered = filtered.filter((q) => matchesTimeFilter(q.ngayBaoGia || q.createdAt, timeFilter));
    }
    if (search) {
      filtered = filtered.filter((q) => {
        const matchCode = (q.code || '').toLowerCase().includes(search);
        const matchCust = (q.customer?.name || '').toLowerCase().includes(search);
        const matchCustCode = (q.customer?.code || '').toLowerCase().includes(search);
        const matchPhone = (q.customer?.dienThoai || '').includes(search);
        const matchGhiChu = (q.ghiChu || '').toLowerCase().includes(search);
        return matchCode || matchCust || matchCustCode || matchPhone || matchGhiChu;
      });
    }

    // Matching customers that don't have quotation
    let matchingCustomers = [];
    if (search) {
      const dbCusts = await prisma.customer.findMany({
        where: {
          OR: [
            { name: { contains: search } },
            { code: { contains: search } },
            { dienThoai: { contains: search } },
          ],
        },
        take: 6,
      });
      matchingCustomers = dbCusts;
    }

    const total = filtered.length;
    const totalPages = Math.ceil(total / pageSize) || 1;
    const start = (page - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize);

    res.json({
      success: true,
      total,
      totalPages,
      items,
      matchingCustomers,
    });
  } catch (err) {
    console.error('Lỗi GET /api/plan-finance/quotations:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/plan-finance/quotations/:id', async (req, res, next) => {
  if (req.params.id === 'next-code') return next();
  try {
    const { id } = req.params;
    const quotation = await prisma.quotation.findUnique({
      where: { id },
      include: {
        customer: true,
        nguoiPhuTrach: true,
        items: true,
        negotiations: {
          orderBy: { ngay: 'desc' },
        },
      },
    });
    if (!quotation) return res.status(404).json({ error: 'Không tìm thấy báo giá' });
    res.json(quotation);
  } catch (err) {
    console.error('Lỗi GET /api/plan-finance/quotations/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/plan-finance/quotations/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await prisma.quotation.delete({ where: { id } });
    res.json({ success: true, message: 'Đã xoá báo giá thành công' });
  } catch (err) {
    console.error('Lỗi DELETE /api/plan-finance/quotations/:id:', err);
    res.status(500).json({ error: err.message });
  }
});



async function notifyAccountingDepartmentOfOrder({ order, isUpdate = false }) {
  try {
    const [financeEmps, financeAndAdminUsers, salesSender] = await Promise.all([
      prisma.employee.findMany({
        where: {
          departmentCode: 'finance',
          userId: { not: null },
        },
        select: { userId: true },
      }),
      prisma.user.findMany({
        where: {
          OR: [
            { deptAccess: { contains: 'finance' } },
            { role: 'ADMIN' },
          ],
        },
        select: { id: true },
      }),
      prisma.user.findFirst({
        where: {
          OR: [
            { employee: { departmentCode: 'sales' } },
            { email: 'admin@seajong.com' },
          ],
        },
        select: { id: true, name: true },
      }),
    ]);

    const recipientSet = new Set();
    for (const fe of financeEmps) {
      if (fe.userId) recipientSet.add(fe.userId);
    }
    for (const u of financeAndAdminUsers) {
      if (u.id) recipientSet.add(u.id);
    }

    const senderId = salesSender?.id || 'cmqwsvbw80003i4p1co4rnp16';
    const recipientIds = Array.from(recipientSet).filter((uid) => uid && uid !== senderId);
    if (recipientIds.length === 0 && senderId) {
      recipientIds.push(senderId);
    }

    const orderCode = order.code || order.id;
    const customerName = order.customer?.name || order.nguoiNhan || 'Khách vãng lai';
    const totalFormatted = Number(order.tongTien || 0).toLocaleString('vi-VN') + ' đ';
    const itemCount = Array.isArray(order.saleOrderItems) ? order.saleOrderItems.length : 0;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mi = String(now.getMinutes()).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    const timeStr = `${hh}:${mi} ${dd}/${mm}/${yyyy}`;

    const title = isUpdate
      ? `📝 Cập nhật đơn bán hàng: ${orderCode}`
      : `🛒 Đơn hàng mới cần duyệt: ${orderCode}`;
    const content = isUpdate
      ? `Bộ phận Kinh doanh vừa cập nhật thông tin đơn bán hàng **${orderCode}** của khách hàng **${customerName}** lúc ${timeStr} (${itemCount > 0 ? `${itemCount} mặt hàng • ` : ''}Tổng giá trị: **${totalFormatted}**). Đề nghị bộ phận Kế toán kiểm tra lại thông tin và phê duyệt.`
      : `Đơn bán hàng **${orderCode}** của khách hàng **${customerName}** (Tổng giá trị: **${totalFormatted}**) đã được khởi tạo và đang chờ bộ phận Kế toán phê duyệt.`;

    const attachments = JSON.stringify({
      link: '/sales/orders',
      department: 'Phòng Kinh doanh',
      sender: order.nguoiPhuTrach || 'Phòng Kinh doanh',
      entityType: 'SALE_ORDER',
      entityId: order.id,
      timestamp: now.toISOString(),
    });

    const notif = await prisma.notification.create({
      data: {
        title,
        content,
        type: 'info',
        priority: 'high',
        audienceType: 'group',
        audienceValue: JSON.stringify(recipientIds),
        attachments,
        createdById: senderId,
      },
    });

    await Promise.all(
      recipientIds.map((uId) =>
        prisma.notificationRecipient.upsert({
          where: { notificationId_userId: { notificationId: notif.id, userId: uId } },
          update: { isRead: false, readAt: null },
          create: { notificationId: notif.id, userId: uId, isRead: false },
        })
      )
    );
  } catch (ne) {
    console.warn('Không thể gửi thông báo cho bộ phận Kế toán:', ne.message);
  }
}

router.post('/api/plan-finance/quotations', async (req, res) => {
  try {
    const body = req.body;
    const now = new Date();
    const utcTime = now.getTime() + now.getTimezoneOffset() * 60000;
    const ICTTime = new Date(utcTime + 3600000 * 7);
    const yyyy = ICTTime.getFullYear();
    const mm = String(ICTTime.getMonth() + 1).padStart(2, '0');
    const dd = String(ICTTime.getDate()).padStart(2, '0');
    const todayStr = `${yyyy}${mm}${dd}`;

    let finalCode = (body.code || '').trim();
    const isDirectOrder = finalCode.startsWith('DH') || finalCode.startsWith('DBH') || finalCode === 'DBH-Tự động tạo' || body.trangThai === 'won';

    // Nếu mã đơn hàng đã tồn tại trên hệ thống, chuyển sang cập nhật đơn hàng đó thay vì tạo đơn mới
    if (
      isDirectOrder &&
      finalCode &&
      finalCode !== 'Đang tải...' &&
      finalCode !== 'DBH-Tự động tạo' &&
      finalCode !== 'BG-Tự động tạo'
    ) {
      const existingOrderByCode = await prisma.saleOrder.findFirst({
        where: { OR: [{ code: finalCode }, { id: finalCode }] },
        select: { id: true },
      });
      if (existingOrderByCode) {
        req.params = { ...(req.params || {}), id: existingOrderByCode.id };
        req.body = {
          ...body,
          ngayDat: body.ngayBaoGia || body.ngayDat,
          ngayGiao: body.ngayGiaoHang || body.ngayGiao,
          tongTien: Number(body.thanhTien) || Number(body.tongTien) || 0,
          isOrderContentUpdate: true,
        };
        return handleUpdateSaleOrder(req, res);
      }
    }

    // Auto-generate order / quotation code
    if (!finalCode || finalCode === 'Đang tải...' || finalCode === 'DBH-Tự động tạo' || finalCode === 'BG-Tự động tạo') {
      if (isDirectOrder) {
        const prefix = `DBH-${todayStr}-`;
        const todayOrders = await prisma.saleOrder.findMany({
          where: { code: { startsWith: prefix } },
          select: { code: true }
        });
        let maxSTT = 0;
        for (const o of todayOrders) {
          if (o.code) {
            const parts = o.code.split('-');
            const sttVal = parseInt(parts[parts.length - 1], 10);
            if (!isNaN(sttVal) && sttVal > maxSTT) maxSTT = sttVal;
          }
        }
        finalCode = `${prefix}${String(maxSTT + 1).padStart(2, '0')}`;
      } else {
        const prefix = (body.type === 'agency' ? 'QUO-' : 'BG-') + `${todayStr}-`;
        const todayQuotes = await prisma.quotation.findMany({
          where: { code: { startsWith: prefix } },
          select: { code: true }
        });
        let maxSTT = 0;
        for (const q of todayQuotes) {
          if (q.code) {
            const parts = q.code.split('-');
            const sttVal = parseInt(parts[parts.length - 1], 10);
            if (!isNaN(sttVal) && sttVal > maxSTT) maxSTT = sttVal;
          }
        }
        finalCode = `${prefix}${String(maxSTT + 1).padStart(3, '0')}`;
      }
    }

    // Customer handling (auto-create if linked to marketingLead)
    const originalCustomerId = body.customerId || null;
    const explicitPartnerId = body.partnerId || null;
    let customerId = originalCustomerId;
    let matchedLead = null;
    if (explicitPartnerId) {
      matchedLead = await prisma.marketingLead.findUnique({ where: { id: explicitPartnerId } });
    }
    if (customerId) {
      const customer = await prisma.customer.findUnique({ where: { id: customerId } });
      if (!customer) {
        const lead = matchedLead || (await prisma.marketingLead.findUnique({ where: { id: customerId } }));
        if (lead) {
          matchedLead = lead;
          let leadForm = {};
          try {
            leadForm = lead.formValues ? JSON.parse(lead.formValues) : {};
          } catch (e) { }
          const existingCust = lead.phone
            ? await prisma.customer.findFirst({ where: { dienThoai: lead.phone } })
            : null;
          if (existingCust) {
            customerId = existingCust.id;
          } else {
            await prisma.customer.create({
              data: {
                id: customerId,
                code: leadForm.code || null,
                name: leadForm.companyName || lead.fullName || 'Đại lý chưa đặt tên',
                dienThoai: lead.phone || '',
                email: lead.email || null,
                nhom: 'dai-ly',
                nguon: lead.source || 'marketing',
                address: leadForm.address || leadForm.area || '',
              }
            });
          }
        } else {
          // Trường hợp customerId là ID tạm (ví dụ walkin-...) hoặc khách hàng không tồn tại trong DB
          const guestFromNote = parseGuestInfo(body.ghiChu);
          const guestName = (body.nguoiNhan || guestFromNote?.name || 'Khách hàng vãng lai mới').trim();
          const guestPhone = (body.soDienThoai || guestFromNote?.dienThoai || '').trim();
          const guestAddress = (body.diaChiGiaoHang || guestFromNote?.address || '').trim();
          try {
            const newWalkInCustomer = await prisma.customer.create({
              data: {
                code: `KH-${Date.now().toString().slice(-6)}`,
                name: guestName,
                dienThoai: guestPhone,
                address: guestAddress,
                daiDien: guestName,
                nhom: body.type === 'agency' ? 'dai-ly' : 'ca-nhan',
                nguon: 'walk-in',
              }
            });
            customerId = newWalkInCustomer.id;
          } catch (createCustErr) {
            console.warn('Không thể tạo mới khách hàng vãng lai tự động, chuyển customerId về null:', createCustErr.message);
            customerId = null;
          }
        }
      } else if (!matchedLead) {
        if (customer.dienThoai) {
          matchedLead = await prisma.marketingLead.findFirst({ where: { phone: customer.dienThoai } });
        }
        if (!matchedLead && customer.code) {
          const allLeads = await prisma.marketingLead.findMany();
          matchedLead = allLeads.find((l) => {
            try {
              return JSON.parse(l.formValues || '{}').code === customer.code;
            } catch {
              return false;
            }
          }) || null;
        }
      }
    }

    // Pre-process items and check stock shortage
    const items = Array.isArray(body.items) ? body.items : [];
    const resolvedItems = [];
    const insufficientItems = [];

    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      let invItem = null;
      if (it.inventoryItemId) {
        invItem = await prisma.inventoryItem.findUnique({
          where: { id: it.inventoryItemId },
          include: { stocks: true }
        });
      }
      if (!invItem && it.tenHang) {
        invItem = await prisma.inventoryItem.findFirst({
          where: { OR: [{ tenHang: it.tenHang }, { code: it.tenHang }] },
          include: { stocks: true }
        });
      }

      const requiredQty = Number(it.soLuong) || 1;
      const availableStock = invItem
        ? ((invItem.stocks || []).reduce((sum, s) => sum + (s.soLuong || 0), 0) || invItem.soLuong || 0)
        : 0;
      if (availableStock < requiredQty) {
        insufficientItems.push({
          tenHang: it.tenHang,
          missingQty: requiredQty - availableStock,
        });
      }

      let parsedGhiChu = {};
      try {
        parsedGhiChu = typeof it.ghiChu === 'string' ? JSON.parse(it.ghiChu) : (it.ghiChu || {});
      } catch (e) { }

      resolvedItems.push({
        inventoryItemId: invItem ? invItem.id : null,
        tenHang: it.tenHang || '',
        donVi: it.donVi || 'cái',
        soLuong: requiredQty,
        donGia: Number(it.donGia) || 0,
        thanhTien: Number(it.thanhTien) || (requiredQty * (Number(it.donGia) || 0)),
        dinhMucId: parsedGhiChu.dinhMucId || it.dinhMucId || null,
        ghiChu: typeof it.ghiChu === 'string' ? it.ghiChu : JSON.stringify(it.ghiChu || {}),
        sortOrder: it.sortOrder !== undefined ? it.sortOrder : idx,
      });
    }

    let quotation = null;
    if (!isDirectOrder) {
      quotation = await prisma.quotation.create({
        data: {
          code: finalCode,
          customerId,
          ngayBaoGia: body.ngayBaoGia ? new Date(body.ngayBaoGia) : new Date(),
          ngayHetHan: body.ngayHetHan ? new Date(body.ngayHetHan) : new Date(Date.now() + 30 * 86400000),
          trangThai: body.trangThai || 'draft',
          uuTien: body.uuTien || 'medium',
          tongTien: Number(body.tongTien) || 0,
          discount: Number(body.discount) || 0,
          vat: Number(body.vat) || 0,
          chiPhiThiCong: Number(body.chiPhiThiCong) || 0,
          thanhTien: Number(body.thanhTien) || Number(body.tongTien) || 0,
          ghiChu: body.ghiChu || '',
          type: body.type || 'retail',
          fileKhuVuc1: body.fileKhuVuc1 || null,
          fileKhuVuc2: body.fileKhuVuc2 || null,
          fileKhuVuc3: body.fileKhuVuc3 || null,
          fileKhuVuc4: body.fileKhuVuc4 || null,
          fileKhuVuc5: body.fileKhuVuc5 || null,
          items: {
            create: resolvedItems.map(it => ({
              tenHang: it.tenHang,
              donVi: it.donVi,
              soLuong: it.soLuong,
              donGia: it.donGia,
              thanhTien: it.thanhTien,
              ghiChu: it.ghiChu,
              sortOrder: it.sortOrder,
            }))
          }
        }
      });

      // Đồng bộ trạng thái báo giá sang MarketingLead (Bước 2: Quản lý báo giá)
      if (matchedLead && quotation) {
        try {
          let currentFv = {};
          try {
            currentFv = matchedLead.formValues ? JSON.parse(matchedLead.formValues) : {};
          } catch (e) { }
          const statusMap = {
            draft: 'Draft',
            pending_approval: 'Sent',
            sent: 'Sent',
            approved: 'Approved',
            won: 'Approved',
          };
          const nextStep = Math.max(2, Number(currentFv.step) || 2);
          const nextFv = {
            ...currentFv,
            step: nextStep,
            careStatus: 'cared',
            quoteId: quotation.id,
            quoteCode: quotation.code,
            quoteValue: Number(quotation.thanhTien || quotation.tongTien || 0),
            discountRate: Number(quotation.discount || 0),
            quoteStatus: statusMap[quotation.trangThai || 'draft'] || 'Draft',
            quoteRawStatus: quotation.trangThai || 'draft',
            quoteType: body.quoteType || currentFv.quoteType || 'Có quầy kệ',
          };
          await prisma.marketingLead.update({
            where: { id: matchedLead.id },
            data: {
              status: nextStep === 2 ? 'quote' : matchedLead.status,
              formValues: JSON.stringify(nextFv),
            },
          });
        } catch (syncErr) {
          console.warn('Không thể đồng bộ MarketingLead sau khi lưu báo giá:', syncErr.message);
        }
      }
    }

    let saleOrder = null;
    if (isDirectOrder || body.trangThai === 'won') {
      const orderCode = finalCode.startsWith('DBH') || finalCode.startsWith('DH')
        ? finalCode
        : `DBH-${todayStr}-01`;
      const orderNgayDat = body.ngayBaoGia ? new Date(body.ngayBaoGia) : new Date();
      const previousDebtSnapshot = customerId
        ? await calculateCustomerPreviousDebt(prisma, customerId, {
            excludeCodes: [orderCode],
            orderRecord: { ngayDat: orderNgayDat, createdAt: new Date() },
          })
        : 0;

      saleOrder = await prisma.saleOrder.create({
        data: {
          code: orderCode,
          customerId,
          ngayDat: orderNgayDat,
          ngayGiao: body.ngayGiaoHang ? new Date(body.ngayGiaoHang) : null,
          tongTien: Number(body.thanhTien) || Number(body.tongTien) || 0,
          daThanhToan: Number(body.daThanhToan) || 0,
          discount: Number(body.discount) || 0,
          vat: Number(body.vat) || 0,
          previousDebtSnapshot,
          trangThai: 'pending',
          keToanDuyet: 'pending',
          trangThaiKho: insufficientItems.length > 0 ? 'out_of_stock' : 'in_stock',
          ghiChu: body.ghiChu || '',
          nguoiPhuTrach: body.nguoiPhuTrach || body.createdByName || 'Phòng Kinh doanh',
          ...(body.nguoiNhan !== undefined ? { nguoiNhan: body.nguoiNhan } : {}),
          ...(body.soDienThoai !== undefined ? { soDienThoai: body.soDienThoai } : {}),
          ...(body.diaChiGiaoHang !== undefined ? { diaChiGiaoHang: body.diaChiGiaoHang } : {}),
          saleOrderItems: {
            create: resolvedItems.map(it => ({
              inventoryItemId: it.inventoryItemId,
              tenHang: it.tenHang,
              donViTinh: it.donVi || 'cái',
              soLuong: it.soLuong,
              donGia: it.donGia,
              thanhTien: it.thanhTien,
              dinhMucId: it.dinhMucId,
              ghiChu: it.ghiChu,
            }))
          }
        },
        include: {
          customer: true,
          saleOrderItems: true
        }
      });

      // Update soLuongGiu (Hold inventory stock)
      for (const item of resolvedItems) {
        if (!item.inventoryItemId) continue;
        let remaining = item.soLuong;
        const stocks = await prisma.inventoryStock.findMany({
          where: { inventoryItemId: item.inventoryItemId },
          orderBy: { soLuong: 'desc' }
        });
        for (const stock of stocks) {
          if (remaining <= 0) break;
          const available = (stock.soLuong || 0) - (stock.soLuongGiu || 0);
          if (available > 0) {
            const toHold = Math.min(available, remaining);
            await prisma.inventoryStock.update({
              where: { id: stock.id },
              data: { soLuongGiu: { increment: toHold } }
            });
            remaining -= toHold;
          }
        }
        if (remaining > 0 && stocks.length > 0) {
          await prisma.inventoryStock.update({
            where: { id: stocks[0].id },
            data: { soLuongGiu: { increment: remaining } }
          });
        }
      }

      // Initial Payment Notification
      const initialDaThanhToan = Number(body.daThanhToan) || 0;
      if (initialDaThanhToan > 0) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const ptCount = await prisma.paymentNotification.count({
          where: { createdAt: { gte: today } }
        });
        const seqStr = String(ptCount + 1).padStart(3, '0');
        await prisma.paymentNotification.create({
          data: {
            code: `PT-${todayStr}-${seqStr}`,
            amount: initialDaThanhToan,
            paymentMethod: body.isChuyenKhoan === false ? 'cash' : 'transfer',
            status: 'pending',
            saleOrderId: saleOrder.id,
            customerId: saleOrder.customerId || null,
          }
        });
      }

      // Notifications for Finance / Accounting & Auto-sync to Debt + General Journal
      await syncOrderToAccountingAndDebt(saleOrder.id, sqliteDb, prisma, true).catch((e) =>
        console.warn('Lỗi syncOrderToAccountingAndDebt khi tạo SaleOrder:', e.message)
      );
      await notifyAccountingDepartmentOfOrder({ order: saleOrder, isUpdate: false });
    }

    res.status(201).json({
      success: true,
      code: finalCode,
      quotation: quotation || saleOrder,
      order: saleOrder,
      ...(saleOrder || quotation || {})
    });
  } catch (err) {
    console.error('Lỗi POST /api/plan-finance/quotations:', err);
    res.status(500).json({ error: err.message });
  }
});

router.patch('/api/plan-finance/quotations/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const updateData = {};
    if (body.ngayBaoGia) updateData.ngayBaoGia = new Date(body.ngayBaoGia);
    if (body.ngayHetHan) updateData.ngayHetHan = new Date(body.ngayHetHan);
    if (body.trangThai !== undefined) updateData.trangThai = body.trangThai;
    if (body.uuTien !== undefined) updateData.uuTien = body.uuTien;
    if (body.tongTien !== undefined) updateData.tongTien = Number(body.tongTien) || 0;
    if (body.discount !== undefined) updateData.discount = Number(body.discount) || 0;
    if (body.vat !== undefined) updateData.vat = Number(body.vat) || 0;
    if (body.chiPhiThiCong !== undefined) updateData.chiPhiThiCong = Number(body.chiPhiThiCong) || 0;
    if (body.thanhTien !== undefined) updateData.thanhTien = Number(body.thanhTien) || 0;
    if (body.ghiChu !== undefined) updateData.ghiChu = body.ghiChu;
    if (body.type !== undefined) updateData.type = body.type;
    if (body.fileKhuVuc1 !== undefined) updateData.fileKhuVuc1 = body.fileKhuVuc1 || null;
    if (body.fileKhuVuc2 !== undefined) updateData.fileKhuVuc2 = body.fileKhuVuc2 || null;
    if (body.fileKhuVuc3 !== undefined) updateData.fileKhuVuc3 = body.fileKhuVuc3 || null;
    if (body.fileKhuVuc4 !== undefined) updateData.fileKhuVuc4 = body.fileKhuVuc4 || null;
    if (body.fileKhuVuc5 !== undefined) updateData.fileKhuVuc5 = body.fileKhuVuc5 || null;

    if (Array.isArray(body.items)) {
      await prisma.quotationItem.deleteMany({ where: { quotationId: id } });
      updateData.items = {
        create: body.items.map((it, idx) => ({
          tenHang: it.tenHang || '',
          donVi: it.donVi || 'cái',
          soLuong: Number(it.soLuong) || 1,
          donGia: Number(it.donGia) || 0,
          thanhTien: Number(it.thanhTien) || 0,
          ghiChu: typeof it.ghiChu === 'string' ? it.ghiChu : JSON.stringify(it.ghiChu || {}),
          sortOrder: it.sortOrder !== undefined ? it.sortOrder : idx,
        })),
      };
    }

    const updated = await prisma.quotation.update({
      where: { id },
      data: updateData,
      include: { items: true, customer: true, negotiations: true },
    });

    // Đồng bộ cập nhật báo giá sang MarketingLead (Bước 2: Quản lý báo giá)
    try {
      let matchedLead = null;
      if (body.partnerId) {
        matchedLead = await prisma.marketingLead.findUnique({ where: { id: body.partnerId } });
      }
      if (!matchedLead && updated.customerId) {
        matchedLead = await prisma.marketingLead.findUnique({ where: { id: updated.customerId } });
      }
      if (!matchedLead && updated.customer?.dienThoai) {
        matchedLead = await prisma.marketingLead.findFirst({ where: { phone: updated.customer.dienThoai } });
      }
      if (!matchedLead) {
        const allLeads = await prisma.marketingLead.findMany();
        matchedLead = allLeads.find((l) => {
          try {
            const fv = JSON.parse(l.formValues || '{}');
            return fv.quoteId === updated.id || fv.quoteCode === updated.code || (updated.customer?.code && fv.code === updated.customer.code);
          } catch {
            return false;
          }
        }) || null;
      }

      if (matchedLead) {
        let currentFv = {};
        try {
          currentFv = matchedLead.formValues ? JSON.parse(matchedLead.formValues) : {};
        } catch (e) { }
        const statusMap = {
          draft: 'Draft',
          pending_approval: 'Sent',
          sent: 'Sent',
          approved: 'Approved',
          won: 'Approved',
        };
        const nextStep = Math.max(2, Number(currentFv.step) || 2);
        const nextFv = {
          ...currentFv,
          step: nextStep,
          careStatus: 'cared',
          quoteId: updated.id,
          quoteCode: updated.code,
          quoteValue: Number(updated.thanhTien || updated.tongTien || 0),
          discountRate: Number(updated.discount || 0),
          quoteStatus: statusMap[updated.trangThai || 'draft'] || 'Draft',
          quoteRawStatus: updated.trangThai || 'draft',
          quoteType: body.quoteType || currentFv.quoteType || 'Có quầy kệ',
        };
        await prisma.marketingLead.update({
          where: { id: matchedLead.id },
          data: {
            status: nextStep === 2 ? 'quote' : matchedLead.status,
            formValues: JSON.stringify(nextFv),
          },
        });
      }
    } catch (syncErr) {
      console.warn('Không thể đồng bộ MarketingLead khi PATCH báo giá:', syncErr.message);
    }

    res.json(updated);
  } catch (err) {
    console.error('Lỗi PATCH /api/plan-finance/quotations/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/plan-finance/quotations/:id/negotiations', async (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const neg = await prisma.quotationNegotiation.create({
      data: {
        quotationId: id,
        loai: body.loai || 'call',
        ngay: body.ngay ? new Date(body.ngay) : new Date(),
        nguoiThucHien: body.nguoiThucHien || 'Hệ thống',
        ketQua: body.ketQua || '',
      },
    });
    res.status(201).json(neg);
  } catch (err) {
    console.error('Lỗi POST /api/plan-finance/quotations/:id/negotiations:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET, POST, PUT, PATCH, DELETE /api/plan-finance/sales ─────────────────────
router.get('/api/plan-finance/sales', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const pageSize = Math.min(Math.max(1, parseInt(req.query.pageSize) || 10), 100);
    const search = (req.query.search || '').trim().toLowerCase();
    const trangThai = req.query.trangThai;
    const timeFilter = (req.query.time || '').trim();

    const isDealerPortalQuery =
      req.query.orderSource === 'dealer_portal' || req.query.orderSource === 'request_order';
    const isRequestOrder = (o) =>
      o.orderSource === 'dealer_portal' ||
      o.orderSource === 'customer_portal' ||
      (o.code || '').startsWith('DH-DL-') ||
      (o.code || '').startsWith('KHL-');

    const where = {};
    if (req.query.keToanDuyet) where.keToanDuyet = req.query.keToanDuyet;

    const allOrdersRaw = await prisma.saleOrder.findMany({
      where,
      include: {
        customer: true,
        saleOrderItems: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    const employees = await prisma.employee.findMany({
      select: { id: true, fullName: true },
    });
    const empMap = new Map(employees.map((e) => [e.id, e.fullName]));

    const resolveOrderExecutionStatus = (o) => {
      const s = String(o.trangThai || '').trim();
      const sLower = s.toLowerCase();
      const kt = String(o.keToanDuyet || '').trim().toLowerCase();
      if (kt === 'rejected' || ['cancelled', 'canceled', 'rejected', 'huỷ bỏ', 'hủy bỏ'].includes(sLower)) {
        return 'Huỷ bỏ';
      }
      if (['paused', 'tạm dừng'].includes(sLower)) {
        return 'Tạm dừng';
      }
      if (['done', 'completed', 'delivered', 'hoàn thành', 'hoàn tất'].includes(sLower)) {
        return 'Hoàn thành';
      }
      if (kt === 'pending' || ['pending', 'draft', 'pending_approval', 'chưa thực hiện'].includes(sLower)) {
        return 'Chưa thực hiện';
      }
      return 'Đang thực hiện';
    };

    const allOrders = allOrdersRaw.map((o) => ({
      ...o,
      editedAt: parseOrderEditedAt(o.ghiChu),
      ghiChu: cleanGhiChu(o.ghiChu),
      nguoiPhuTrach: (o.nguoiPhuTrach && empMap.get(o.nguoiPhuTrach)) || o.nguoiPhuTrach,
    }));

    let filtered = allOrders;
    if (timeFilter) {
      filtered = filtered.filter((o) => matchesTimeFilter(o.ngayDat || o.createdAt, timeFilter));
    }
    if (isDealerPortalQuery) {
      filtered = filtered.filter((o) => isRequestOrder(o) && o.trangThai !== 'draft');
      if (trangThai === 'pending') {
        filtered = filtered.filter((o) => o.trangThai === 'pending' || o.trangThai === 'pending_approval');
      } else if (trangThai === 'approved') {
        filtered = filtered.filter((o) =>
          ['approved', 'in_production', 'active', 'processing', 'delivering', 'delivered', 'completed', 'done'].includes(o.trangThai)
        );
      } else if (trangThai === 'rejected') {
        filtered = filtered.filter((o) => ['rejected', 'cancelled', 'canceled'].includes(o.trangThai));
      } else if (trangThai) {
        filtered = filtered.filter((o) => o.trangThai === trangThai);
      }
    } else {
      if (req.query.orderSource === 'system') {
        filtered = filtered.filter((o) => !isRequestOrder(o));
      }
      if (trangThai) {
        const tNorm = String(trangThai).trim();
        const tLower = tNorm.toLowerCase();
        filtered = filtered.filter((o) => {
          const execLabel = resolveOrderExecutionStatus(o);
          if (tNorm === execLabel || o.trangThai === tNorm) return true;
          if ((tLower === 'pending' || tNorm === 'Chưa thực hiện') && execLabel === 'Chưa thực hiện') return true;
          if ((['active', 'approved', 'in_production', 'processing', 'delivering'].includes(tLower) || tNorm === 'Đang thực hiện') && execLabel === 'Đang thực hiện') return true;
          if ((tLower === 'paused' || tNorm === 'Tạm dừng') && execLabel === 'Tạm dừng') return true;
          if ((['done', 'completed', 'delivered'].includes(tLower) || tNorm === 'Hoàn thành') && execLabel === 'Hoàn thành') return true;
          if ((['cancelled', 'canceled', 'rejected'].includes(tLower) || tNorm === 'Huỷ bỏ' || tNorm === 'Hủy bỏ') && execLabel === 'Huỷ bỏ') return true;
          return false;
        });
      }
    }
    if (search) {
      const searchNorm = removeAccents(search);
      filtered = filtered.filter((o) => {
        const matchCode = removeAccents(o.code).includes(searchNorm);
        const matchCust = removeAccents(o.customer?.name).includes(searchNorm);
        const matchCustCode = removeAccents(o.customer?.code).includes(searchNorm);
        const matchRecipient = removeAccents(o.nguoiNhan).includes(searchNorm);
        const matchCreator = removeAccents(o.nguoiDatHang).includes(searchNorm);
        const matchManager = removeAccents(o.nguoiPhuTrach).includes(searchNorm);
        const matchPhone =
          (o.customer?.dienThoai || '').includes(search) || (o.soDienThoai || '').includes(search);
        const matchGhiChu = removeAccents(o.ghiChu).includes(searchNorm);
        const matchItems = Array.isArray(o.saleOrderItems) && o.saleOrderItems.some((it) =>
          removeAccents(it.tenHang || it.productName || it.sku || '').includes(searchNorm)
        );
        return (
          matchCode ||
          matchCust ||
          matchCustCode ||
          matchRecipient ||
          matchCreator ||
          matchManager ||
          matchPhone ||
          matchGhiChu ||
          matchItems
        );
      });
    }

    let matchingCustomers = [];
    if (search) {
      const allCusts = await prisma.customer.findMany({ take: 50 });
      const searchNorm = removeAccents(search);
      matchingCustomers = allCusts.filter(c =>
        removeAccents(c.name).includes(searchNorm) ||
        removeAccents(c.code).includes(searchNorm) ||
        (c.dienThoai || '').includes(search)
      ).slice(0, 6);
    }

    const total = filtered.length;
    const totalPages = Math.ceil(total / pageSize) || 1;
    const start = (page - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize);

    res.json({
      success: true,
      total,
      totalPages,
      items,
      matchingCustomers,
    });
  } catch (err) {
    console.error('Lỗi GET /api/plan-finance/sales:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/plan-finance/sales/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const order = await prisma.saleOrder.findFirst({
      where: {
        OR: [{ id }, { code: id }]
      },
      include: {
        customer: true,
        logisticsTickets: {
          include: {
            items: {
              include: { inventoryItem: { select: { tenHang: true, code: true } } }
            },
            assignedTo: { select: { fullName: true } }
          }
        },
        saleOrderItems: {
          include: {
            inventoryItem: {
              include: {
                stocks: { include: { warehouse: true } },
                dinhMucs: { select: { id: true, code: true, tenDinhMuc: true } }
              }
            }
          }
        }
      }
    });

    if (!order) return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });

    const orderItems = order.saleOrderItems || [];
    for (const item of orderItems) {
      if (!item.inventoryItem && item.tenHang) {
        const inv = await prisma.inventoryItem.findFirst({
          where: { OR: [{ tenHang: item.tenHang }, { code: item.tenHang }] },
          include: {
            stocks: { include: { warehouse: true } },
            dinhMucs: { select: { id: true, code: true, tenDinhMuc: true } }
          }
        });
        if (inv) item.inventoryItem = inv;
      }
    }

    // Calculate missing quantity, BOM, and production feasibility
    for (const item of orderItems) {
      const requiredQty = Number(item.soLuong) || 1;
      const currentStock = (item.inventoryItem?.stocks || []).reduce((sum, s) => sum + (s.soLuong || 0), 0) || item.inventoryItem?.soLuong || 0;
      const missingQty = Math.max(0, requiredQty - currentStock);
      item.missingQty = missingQty;
      item.currentStock = currentStock;
      item.canProduce = false;

      let parsedGhiChu = {};
      try {
        parsedGhiChu = typeof item.ghiChu === 'string' ? JSON.parse(item.ghiChu) : (item.ghiChu || {});
      } catch (e) { }

      let resolvedDinhMucId = item.dinhMucId || parsedGhiChu.dinhMucId || item.inventoryItem?.dinhMucs?.[0]?.id || null;
      let bom = null;
      if (resolvedDinhMucId) {
        bom = await prisma.dinhMuc.findUnique({
          where: { id: resolvedDinhMucId },
          include: { vatTu: { include: { inventoryItem: { include: { stocks: true } } } } }
        });
      }
      if (!bom && parsedGhiChu.bomCode) {
        bom = await prisma.dinhMuc.findFirst({
          where: { code: parsedGhiChu.bomCode },
          include: { vatTu: { include: { inventoryItem: { include: { stocks: true } } } } }
        });
        if (bom) resolvedDinhMucId = bom.id;
      }

      item.dinhMucId = resolvedDinhMucId;
      item.dinhMucCode = bom?.code || parsedGhiChu.bomCode || null;
      item.dinhMucTen = bom?.tenDinhMuc || parsedGhiChu.dinhMucTen || null;
      item.donVi = item.donViTinh || item.inventoryItem?.donVi || parsedGhiChu.donVi || 'cái';
      item.isManufactured = Boolean(resolvedDinhMucId || bom || (item.inventoryItem?.dinhMucs && item.inventoryItem.dinhMucs.length > 0));

      const qtyForMatCheck = missingQty > 0 ? missingQty : requiredQty;
      const rawVatTu = [];
      if (bom?.vatTu?.length > 0) {
        let hasEnough = true;
        for (const vt of bom.vatTu) {
          const needed = (Number(vt.soLuong) || 1) * qtyForMatCheck;
          let vtInv = vt.inventoryItem;
          if (!vtInv && (vt.maVatTu || vt.tenVatTu)) {
            vtInv = await prisma.inventoryItem.findFirst({
              where: {
                OR: [
                  ...(vt.maVatTu ? [{ code: vt.maVatTu }] : []),
                  ...(vt.tenVatTu ? [{ tenHang: vt.tenVatTu }] : []),
                ]
              },
              include: { stocks: true }
            });
          }
          const totalMatStock = (vtInv?.stocks || []).reduce((sum, s) => sum + (s.soLuong || 0), 0) || vtInv?.soLuong || 0;
          if (totalMatStock < needed) {
            hasEnough = false;
          }
          rawVatTu.push({
            id: vt.id,
            maVatTu: vt.maVatTu || vtInv?.code || null,
            tenVatTu: vt.tenVatTu || vtInv?.tenHang || 'Vật tư',
            dinhMucQty: Number(vt.soLuong) || 1,
            donViTinh: vt.donViTinh || vtInv?.donVi || 'cái',
            ghiChu: vt.ghiChu || null,
            tonKho: totalMatStock,
          });
        }
        item.canProduce = hasEnough;
      }
      item.vatTu = rawVatTu;
      item.dinhMucGhiChu = parsedGhiChu.dinhMucGhiChu || parsedGhiChu.bomGhiChu || parsedGhiChu.ghiChuDinhMuc || parsedGhiChu.note || null;
    }

    const guest = parseGuestInfo(order.ghiChu);

    // Outstanding debt & previous debt at order cutoff
    let outstandingDebt = 0;
    let previousDebt = 0;
    if (order.customerId) {
      const debts = await prisma.debt.findMany({
        where: {
          customerId: order.customerId,
          type: { in: ['RECEIVABLE', 'phai-thu'] }
        },
        select: { amount: true, paidAmount: true }
      });
      outstandingDebt = debts.reduce((sum, d) => sum + ((d.amount || 0) - (d.paidAmount || 0)), 0);
      previousDebt =
        order.previousDebtSnapshot !== null && order.previousDebtSnapshot !== undefined
          ? Math.round(Number(order.previousDebtSnapshot) || 0)
          : await calculateCustomerPreviousDebt(prisma, order.customerId, {
              excludeCodes: [order.code, order.id],
              orderRecord: order,
            });
    }

    const logisticsTask = await prisma.task.findFirst({
      where: {
        deptCode: 'logistics',
        title: { contains: order.code || '' },
      },
      orderBy: { createdAt: 'desc' }
    });
    let logisticsItems = null;
    if (logisticsTask && logisticsTask.actualResult) {
      try {
        logisticsItems = JSON.parse(logisticsTask.actualResult);
      } catch (_) { }
    }

    const productionTask = await prisma.task.findFirst({
      where: {
        deptCode: 'production',
        title: { contains: order.code || '' },
      },
      orderBy: { createdAt: 'desc' }
    });
    let productionItemIds = null;
    let productionTaskCode = null;
    let productionQuantities = {};
    if (productionTask) {
      productionTaskCode = productionTask.title;
      if (productionTask.actualResult) {
        try {
          const prodItems = JSON.parse(productionTask.actualResult);
          if (Array.isArray(prodItems)) {
            productionItemIds = prodItems.map((it) => it.id).filter(Boolean);
            prodItems.forEach((it) => {
              if (it.id) productionQuantities[it.id] = Number(it.soLuong) || 0;
            });
          }
        } catch (_) { }
      }
    }

    const purchaseReq = order.code ? await prisma.purchaseRequest.findFirst({
      where: {
        OR: [
          { lyDo: { contains: order.code } },
          { ghiChu: { contains: order.code } }
        ]
      },
      orderBy: { createdAt: 'desc' }
    }) : null;

    const stockMovement = order.code ? await prisma.stockMovement.findFirst({
      where: {
        type: 'xuat',
        OR: [
          { soChungTu: { contains: order.code } },
          { lyDo: { contains: order.code } }
        ]
      },
      orderBy: { createdAt: 'desc' }
    }) : null;

    // Tự động bóc tách định mức vật tư cho Lệnh sản xuất để Bộ phận Kho xuất kho vật tư
    const isLsxOrder = Boolean(order.code?.startsWith('LSX-') || order.trangThai === 'in_production');
    if ((!logisticsItems || logisticsItems.length === 0) && (isLsxOrder || orderItems.some(i => i.vatTu?.length > 0))) {
      const matMap = new Map();
      for (const item of orderItems) {
        const prodName = item.tenHang || 'Sản phẩm';
        const prodQty = Number(item.soLuong) || 1;
        const vts = item.vatTu || [];
        for (const vt of vts) {
          const key = vt.maVatTu || vt.id || vt.tenVatTu;
          const needQty = (Number(vt.dinhMucQty) || 1) * prodQty;
          if (matMap.has(key)) {
            const cur = matMap.get(key);
            cur.soLuong += needQty;
            cur.forProducts.push(`${prodName} (${prodQty})`);
          } else {
            matMap.set(key, {
              id: vt.id,
              tenHang: vt.tenVatTu,
              code: vt.maVatTu,
              soLuong: needQty,
              donVi: vt.donViTinh || 'cái',
              type: 'Kho Vật Tư Phụ Kiện (KVP)',
              stockQty: vt.tonKho ?? 0,
              isShortage: (vt.tonKho ?? 0) < needQty,
              dinhMucQty: vt.dinhMucQty,
              forProducts: [`${prodName} (${prodQty})`],
            });
          }
        }
      }
      if (matMap.size > 0) {
        logisticsItems = Array.from(matMap.values()).map(m => ({
          ...m,
          ghiChu: `Định mức cho: ${m.forProducts.join(', ')}`,
        }));
      }
    }

    const resolved = {
      ...order,
      isProductionOrder: isLsxOrder,
      previousDebt,
      editedAt: parseOrderEditedAt(order.ghiChu),
      ghiChu: cleanGhiChu(order.ghiChu),
      nguoiPhuTrachName: order.nguoiPhuTrach || 'Phòng Kinh doanh',
      items: orderItems,
      logisticsItems,
      productionItemIds,
      productionQuantities,
      productionTaskCode,
      purchaseRequestCode: purchaseReq?.code || null,
      stockMovementCode: stockMovement?.soChungTu || (stockMovement ? 'Đã xuất kho' : null),
      hasLenhXuatKho: Boolean(logisticsTask || (order.logisticsTickets && order.logisticsTickets.length > 0)),
      customer: order.customer ? {
        ...order.customer,
        outstandingDebt,
        creditLimit: order.customer.hanMucCongNo || 0,
      } : (guest ? {
        id: null,
        name: guest.name,
        dienThoai: guest.dienThoai,
        address: guest.address,
        outstandingDebt: 0,
        creditLimit: 0,
      } : null)
    };

    res.json(resolved);
  } catch (err) {
    console.error('Lỗi GET /api/plan-finance/sales/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// Helper: Giải phóng toàn bộ hàng hoá đang giữ (InventoryReservation + InventoryStock.soLuongGiu) của một đơn bán hàng
async function releaseSaleOrderHeldInventory(saleOrderId) {
  if (!saleOrderId) return { releasedQty: 0 };
  const order = await prisma.saleOrder.findUnique({
    where: { id: saleOrderId },
    include: {
      saleOrderItems: true,
      logisticsTickets: {
        include: {
          items: {
            include: {
              reservations: true,
            },
          },
        },
      },
    },
  });
  if (!order) return { releasedQty: 0 };

  let totalReleased = 0;
  const releasedByItemId = new Map();

  // 1. Giải phóng tất cả các InventoryReservation gắn với phiếu kho (LogisticsTicket) của đơn hàng này
  const reservationIdsToDelete = [];
  for (const ticket of order.logisticsTickets || []) {
    for (const tItem of ticket.items || []) {
      for (const resv of tItem.reservations || []) {
        const qty = Number(resv.reservedQty) || 0;
        reservationIdsToDelete.push(resv.id);
        if (qty > 0 && resv.inventoryStockId) {
          const curStock = await prisma.inventoryStock.findUnique({
            where: { id: resv.inventoryStockId },
            select: { id: true, inventoryItemId: true, soLuongGiu: true },
          });
          if (curStock) {
            const actualRelease = Math.min(Number(curStock.soLuongGiu) || 0, qty);
            if (actualRelease > 0) {
              await prisma.inventoryStock.update({
                where: { id: curStock.id },
                data: { soLuongGiu: Math.max(0, (Number(curStock.soLuongGiu) || 0) - actualRelease) },
              });
              totalReleased += actualRelease;
              if (curStock.inventoryItemId) {
                releasedByItemId.set(
                  curStock.inventoryItemId,
                  (releasedByItemId.get(curStock.inventoryItemId) || 0) + actualRelease
                );
              }
            }
          }
        }
      }
    }
  }
  if (reservationIdsToDelete.length > 0) {
    await prisma.inventoryReservation.deleteMany({
      where: { id: { in: reservationIdsToDelete } },
    });
  }

  // 2. Giải phóng phần soLuongGiu trực tiếp khi tạo đơn (nếu đơn chưa bị từ chối / chưa huỷ / chưa hoàn thành xuất kho)
  const closedStatuses = new Set([
    'completed',
    'hoàn thành',
    'hoàn tất',
    'done',
    'cancelled',
    'huỷ bỏ',
    'hủy bỏ',
    'da_huy',
    'rejected',
  ]);
  const orderStatusLower = String(order.trangThai || '').trim().toLowerCase();
  const alreadyReleasedByStatus =
    order.keToanDuyet === 'rejected' || closedStatuses.has(orderStatusLower);

  if (!alreadyReleasedByStatus) {
    // Kiểm tra xem đơn đã có phiếu xuất kho hoàn tất hay chưa để tránh giải phóng trùng
    const exportedMovement = order.code
      ? await prisma.stockMovement.findFirst({
          where: {
            type: { in: ['xuat', 'OUT', 'export'] },
            OR: [
              { soChungTu: { contains: order.code } },
              { lyDo: { contains: order.code } },
            ],
          },
          select: { id: true },
        })
      : null;

    if (!exportedMovement) {
      for (const item of order.saleOrderItems || []) {
        if (!item.inventoryItemId) continue;
        const alreadyRel = releasedByItemId.get(item.inventoryItemId) || 0;
        let remainingToRelease = Math.max(0, (Number(item.soLuong) || 0) - alreadyRel);
        if (remainingToRelease <= 0) continue;

        const stocks = await prisma.inventoryStock.findMany({
          where: { inventoryItemId: item.inventoryItemId, soLuongGiu: { gt: 0 } },
          orderBy: { soLuongGiu: 'desc' },
        });
        for (const stock of stocks) {
          if (remainingToRelease <= 0) break;
          const release = Math.min(Number(stock.soLuongGiu) || 0, remainingToRelease);
          if (release > 0) {
            await prisma.inventoryStock.update({
              where: { id: stock.id },
              data: { soLuongGiu: Math.max(0, (Number(stock.soLuongGiu) || 0) - release) },
            });
            remainingToRelease -= release;
            totalReleased += release;
          }
        }
      }
    }
  }

  return { releasedQty: totalReleased };
}

async function snapshotOrderItemsToFinanceBeforeDelete(orderType, order) {
  if (!order) return;
  try {
    const orderCode = order.code || order.id;
    let items = [];
    if (orderType === 'sale') {
      const rows = await prisma.saleOrderItem.findMany({ where: { saleOrderId: order.id } });
      items = (rows || []).map((it) => ({
        id: it.id,
        tenHang: it.tenHang,
        soLuong: Number(it.soLuong) || 1,
        donGia: Number(it.donGia) || 0,
        thanhTien: Number(it.thanhTien) || (Number(it.soLuong) || 1) * (Number(it.donGia) || 0),
        donViTinh: it.donViTinh || 'Bộ',
        dinhMucId: it.dinhMucId || null,
        ghiChu: it.ghiChu || null,
      }));
    } else {
      const rows = await prisma.purchaseOrderItem.findMany({ where: { purchaseOrderId: order.id } });
      items = (rows || []).map((it) => ({
        id: it.id,
        tenHang: it.tenHang,
        soLuong: Number(it.soLuong) || 1,
        donGia: Number(it.donGia) || 0,
        thanhTien: Number(it.thanhTien) || (Number(it.soLuong) || 1) * (Number(it.donGia) || 0),
        donViTinh: it.donVi || 'cái',
        dinhMucId: it.dinhMucId || null,
        ghiChu: it.ghiChu || null,
      }));
    }
    if (items.length === 0) return;
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "debt_order_snapshots" (
        "order_code" TEXT NOT NULL PRIMARY KEY,
        "order_id" TEXT,
        "order_type" TEXT NOT NULL DEFAULT 'sale',
        "partner_id" TEXT,
        "partner_name" TEXT,
        "total_amount" REAL NOT NULL DEFAULT 0,
        "items_json" TEXT NOT NULL DEFAULT '[]',
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await prisma.$executeRawUnsafe(
      `INSERT OR REPLACE INTO "debt_order_snapshots" (
        "order_code", "order_id", "order_type", "partner_id", "partner_name", "total_amount", "items_json", "updated_at"
      ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      orderCode,
      order.id,
      orderType,
      order.customerId || order.supplierId || null,
      order.nguoiNhan || order.nhaCungCap || null,
      Number(order.tongTien) || 0,
      JSON.stringify(items)
    );
  } catch (err) {
    console.warn('⚠️ Lỗi chụp snapshot mặt hàng trước khi xoá đơn:', err?.message || err);
  }
}

router.delete('/api/plan-finance/sales/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.saleOrder.findFirst({
      where: { OR: [{ id }, { code: id }] }
    });
    if (!existing) return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });

    await snapshotOrderItemsToFinanceBeforeDelete('sale', existing);

    const completedStatuses = new Set(['completed', 'hoàn thành', 'hoàn tất', 'done']);
    const isCompletedOrder = completedStatuses.has(String(existing.trangThai || '').trim().toLowerCase());

    if (isCompletedOrder) {
      // Nhánh 1: Đơn đã hoàn thành -> Chỉ xoá thông tin đơn hàng, giữ nguyên toàn bộ công nợ, sổ kho, sản xuất & thu tiền
      await prisma.paymentNotification.updateMany({
        where: { saleOrderId: existing.id },
        data: { saleOrderId: null },
      });
      await prisma.saleOrder.delete({ where: { id: existing.id } });
      return res.json({
        success: true,
        isCompletedOrder: true,
        releasedQty: 0,
        message: 'Đã xoá thông tin đơn hàng đã hoàn thành (giữ nguyên công nợ, kho và chứng từ liên quan)',
      });
    }

    // Nhánh 2: Đơn chưa hoàn thành -> Giải phóng tồn kho đang giữ, dọn lệnh kho/sản xuất đang chờ & công nợ liên quan
    const { releasedQty } = await releaseSaleOrderHeldInventory(existing.id);

    // 2a. Xoá các lệnh kho / lệnh sản xuất đang chờ (Task chưa hoàn thành) gắn với mã đơn hàng
    if (existing.code) {
      await prisma.task.deleteMany({
        where: {
          status: { notIn: ['completed', 'done', 'Hoàn thành'] },
          OR: [
            { title: { contains: existing.code } },
            { description: { contains: existing.code } },
          ],
        },
      }).catch((e) => console.warn('⚠️ Lỗi dọn Task khi xoá đơn hàng:', e.message));
    }

    // 2b. Xoá thông báo thanh toán chưa duyệt; giữ nguyên (gỡ saleOrderId) nếu đã duyệt để không làm lệch quỹ
    await prisma.paymentNotification.deleteMany({
      where: { saleOrderId: existing.id, status: { not: 'verified' } },
    });
    await prisma.paymentNotification.updateMany({
      where: { saleOrderId: existing.id, status: 'verified' },
      data: { saleOrderId: null },
    });

    // 2c. Xoá công nợ (Debt) & bút toán Sổ cái (JournalEntry) phát sinh từ đơn hàng chưa hoàn thành này
    const refKeys = [existing.id, existing.code].filter(Boolean);
    let deletedDebtCount = 0;
    if (refKeys.length > 0) {
      const delDebt = await prisma.debt.deleteMany({
        where: { referenceId: { in: refKeys } },
      });
      deletedDebtCount = delDebt.count || 0;

      const linkedJEs = await prisma.journalEntry.findMany({
        where: { referenceCode: { in: refKeys } },
        select: { id: true },
      });
      if (linkedJEs.length > 0) {
        const jeIds = linkedJEs.map((j) => j.id);
        await prisma.journalLine.deleteMany({ where: { journalEntryId: { in: jeIds } } });
        await prisma.journalEntry.deleteMany({ where: { id: { in: jeIds } } });
      }
    }

    // 2d. Xoá đơn hàng (tự cascade SaleOrderItem, SaleOrderComment, LogisticsTicket, LogisticsTicketItem, InventoryReservation)
    await prisma.saleOrder.delete({ where: { id: existing.id } });

    // 2e. Đồng bộ lại bảng công nợ kế toán nếu có xoá Debt
    if (deletedDebtCount > 0) {
      try {
        scheduleAccountingSync(sqliteDb);
      } catch (syncErr) {
        console.warn('⚠️ Lỗi đồng bộ công nợ sau khi xoá đơn hàng:', syncErr.message);
      }
    }

    res.json({
      success: true,
      isCompletedOrder: false,
      releasedQty,
      deletedDebtCount,
      message: releasedQty > 0
        ? `Đã xoá đơn hàng, giải phóng ${releasedQty} sản phẩm đang giữ về tồn kho và dọn các lệnh/công nợ liên quan`
        : 'Đã xoá đơn hàng và các lệnh/công nợ liên quan thành công',
    });
  } catch (err) {
    console.error('Lỗi DELETE /api/plan-finance/sales/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

const handleUpdateSaleOrder = async (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};

    const existing = await prisma.saleOrder.findFirst({
      where: { OR: [{ id }, { code: id }] },
      include: {
        customer: true,
        saleOrderItems: {
          include: {
            inventoryItem: {
              include: {
                stocks: true,
                dinhMucs: true,
              }
            }
          }
        }
      }
    });
    if (!existing) {
      // Fallback: update entry inside debt_receivables if it comes from debt_receivables
      const debtRows = await prisma.$queryRawUnsafe(`SELECT * FROM debt_receivables`).catch(() => []);
      for (const dr of debtRows || []) {
        try {
          const entries = JSON.parse(dr.entries_json || '[]');
          const idx = entries.findIndex((e) => e.id === id || e.code === id);
          if (idx !== -1) {
            const target = entries[idx];
            if (body.tongTien !== undefined) {
              target.contractValue = Number(body.tongTien);
              target.amount = Number(body.tongTien);
            }
            if (body.daThanhToan !== undefined) {
              target.paidAmount = Number(body.daThanhToan);
            }
            if (body.ngayGiao) target.ngayGiao = body.ngayGiao;
            if (body.discount !== undefined) target.discount = Number(body.discount);
            if (body.vat !== undefined) target.vat = Number(body.vat);
            if (body.ghiChu !== undefined) target.ghiChu = body.ghiChu;
            if (Array.isArray(body.items) && body.items.length > 0) {
              target.items = body.items;
              target.title = body.items
                .map((it) => `${it.tenHang} (${it.soLuong || 1} bộ)`)
                .join(' & ');
            }
            entries[idx] = target;
            await prisma.$executeRawUnsafe(
              `UPDATE debt_receivables SET entries_json = ? WHERE id = ?`,
              JSON.stringify(entries),
              dr.id
            );
            return res.json({ success: true, code: target.code || id, order: target });
          }
        } catch (_) { }
      }
      return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });
    }
    const targetOrderId = existing.id;
    const isOrderEdit = Boolean(
      body.isOrderContentUpdate ||
      Array.isArray(body.items) ||
      (!body.keToanDuyet &&
        (body.tongTien !== undefined ||
          body.ngayGiao !== undefined ||
          body.nguoiNhan !== undefined ||
          body.diaChiGiaoHang !== undefined))
    );

    if (Array.isArray(body.items)) {
      await prisma.saleOrderItem.deleteMany({ where: { saleOrderId: targetOrderId } });
      if (body.items.length > 0) {
        const itemsToInsert = [];
        for (const it of body.items) {
          let ghiChuObj = {};
          try {
            ghiChuObj = typeof it.ghiChu === 'string' ? JSON.parse(it.ghiChu) : (it.ghiChu || {});
          } catch (e) { }
          let invId = it.inventoryItemId || null;
          if (!invId && (it.tenHang || ghiChuObj.code)) {
            const foundInv = await prisma.inventoryItem.findFirst({
              where: {
                OR: [
                  ...(ghiChuObj.code ? [{ code: ghiChuObj.code }] : []),
                  ...(it.tenHang ? [{ tenHang: it.tenHang }, { code: it.tenHang }] : []),
                ],
              },
              select: { id: true },
            });
            if (foundInv) invId = foundInv.id;
          }
          itemsToInsert.push({
            saleOrderId: targetOrderId,
            inventoryItemId: invId,
            tenHang: it.tenHang || '',
            donViTinh: it.donVi || it.donViTinh || 'Bộ',
            soLuong: Number(it.soLuong) || 1,
            donGia: Number(it.donGia) || 0,
            thanhTien: Number(it.thanhTien) || 0,
            dinhMucId: ghiChuObj.dinhMucId || it.dinhMucId || null,
            ghiChu: typeof it.ghiChu === 'string' ? it.ghiChu : JSON.stringify(it.ghiChu || {}),
          });
        }
        await prisma.saleOrderItem.createMany({
          data: itemsToInsert,
        });
      }
    }

    const previousEditedAt = parseOrderEditedAt(existing.ghiChu);
    const nextEditedAt = isOrderEdit ? new Date().toISOString() : previousEditedAt;
    let nextGhiChu = body.ghiChu !== undefined ? cleanGhiChu(body.ghiChu) : cleanGhiChu(existing.ghiChu);
    const prevGuestInfo = parseGuestInfo(body.ghiChu !== undefined ? body.ghiChu : existing.ghiChu);
    if (prevGuestInfo) {
      nextGhiChu = `[GuestInfo:${JSON.stringify(prevGuestInfo)}]\n` + nextGhiChu;
    }
    if (nextEditedAt) {
      nextGhiChu = `[OrderEditedAt:${nextEditedAt}]\n` + nextGhiChu;
    }

    let validCustomerIdToUpdate = undefined;
    if (body.customerId !== undefined) {
      if (!body.customerId || String(body.customerId).startsWith('walkin-')) {
        validCustomerIdToUpdate = existing.customerId || null;
      } else {
        const checkCust = await prisma.customer.findUnique({ where: { id: body.customerId }, select: { id: true } });
        validCustomerIdToUpdate = checkCust ? checkCust.id : (existing.customerId || null);
      }
    }

    const cancelStatuses = new Set(['cancelled', 'huỷ bỏ', 'hủy bỏ', 'da_huy']);
    const isNowCancelled =
      (body.trangThai &&
        cancelStatuses.has(String(body.trangThai).trim().toLowerCase()) &&
        !cancelStatuses.has(String(existing.trangThai || '').trim().toLowerCase())) ||
      (body.keToanDuyet === 'rejected' && existing.keToanDuyet !== 'rejected');

    if (isNowCancelled) {
      const completedOrderStatuses = new Set(['completed', 'hoàn thành', 'hoàn tất', 'done']);
      const isAlreadyCompleted = completedOrderStatuses.has(String(existing.trangThai || '').trim().toLowerCase());
      const hasPaidAmount = Number(existing.daThanhToan) > 0;
      const [verifiedPaymentCount, completedExportTaskCount] = await Promise.all([
        prisma.paymentNotification.count({ where: { saleOrderId: existing.id, status: 'verified' } }),
        existing.code
          ? prisma.task.count({
              where: {
                status: { in: ['completed', 'done', 'Hoàn thành'] },
                title: { contains: existing.code },
                AND: [{ title: { contains: 'xuất kho' } }],
              },
            })
          : Promise.resolve(0),
      ]);
      if (isAlreadyCompleted || hasPaidAmount || verifiedPaymentCount > 0 || completedExportTaskCount > 0) {
        const errMsg = 'Không thể huỷ đơn hàng đã xuất kho hoặc đã thu tiền. Vui lòng xử lý theo nghiệp vụ trả hàng / hoàn tiền.';
        return res.status(400).json({ success: false, error: errMsg, message: errMsg });
      }
    }

    let order = await prisma.saleOrder.update({
      where: { id: targetOrderId },
      data: {
        ...(body.ngayDat && { ngayDat: new Date(body.ngayDat) }),
        ...(body.ngayGiao && { ngayGiao: new Date(body.ngayGiao) }),
        ...(body.nguoiNhan !== undefined && { nguoiNhan: body.nguoiNhan }),
        ...(body.soDienThoai !== undefined && { soDienThoai: body.soDienThoai }),
        ...(body.diaChiGiaoHang !== undefined && { diaChiGiaoHang: body.diaChiGiaoHang }),
        ...(validCustomerIdToUpdate !== undefined && { customerId: validCustomerIdToUpdate }),
        ...(body.daThanhToan !== undefined && { daThanhToan: Number(body.daThanhToan) }),
        ...(body.tongTien !== undefined && { tongTien: Number(body.tongTien) }),
        ...(body.discount !== undefined && { discount: Number(body.discount) }),
        ...(body.vat !== undefined && { vat: Number(body.vat) }),
        ...(body.trangThai && { trangThai: body.trangThai }),
        ...(body.keToanDuyet === 'rejected' && !body.trangThai && { trangThai: 'cancelled' }),
        ...(body.keToanDuyet && { keToanDuyet: body.keToanDuyet }),
        ...((body.ghiChu !== undefined || isOrderEdit) && { ghiChu: nextGhiChu }),
      },
      include: {
        customer: true,
        saleOrderItems: {
          include: {
            inventoryItem: {
              include: {
                stocks: true,
                dinhMucs: true,
              }
            }
          }
        }
      },
    });

    if (isNowCancelled) {
      // 1. Giải phóng tồn kho giữ chỗ (soLuongGiu) khi kế toán từ chối duyệt hoặc huỷ đơn
      await releaseSaleOrderHeldInventory(existing.id);

      // 2. Huỷ các lệnh kho / lệnh sản xuất đang chờ gắn với mã đơn hàng
      if (existing.code) {
        await prisma.task.deleteMany({
          where: {
            status: { notIn: ['completed', 'done', 'Hoàn thành'] },
            OR: [
              { title: { contains: existing.code } },
              { description: { contains: existing.code } },
            ],
          },
        }).catch((e) => console.warn('⚠️ Lỗi dọn Task khi huỷ đơn hàng:', e.message));
      }

      // 3. Xoá thông báo thanh toán chưa duyệt
      await prisma.paymentNotification.deleteMany({
        where: { saleOrderId: existing.id, status: { not: 'verified' } },
      }).catch(() => {});

      // 4. Thu hồi công nợ (Debt) & bút toán Sổ cái (JournalEntry) phát sinh từ đơn hàng bị huỷ
      const cancelRefKeys = [existing.id, existing.code].filter(Boolean);
      if (cancelRefKeys.length > 0) {
        const delDebt = await prisma.debt.deleteMany({
          where: { referenceId: { in: cancelRefKeys } },
        });
        const linkedJEs = await prisma.journalEntry.findMany({
          where: { referenceCode: { in: cancelRefKeys } },
          select: { id: true },
        });
        if (linkedJEs.length > 0) {
          const jeIds = linkedJEs.map((j) => j.id);
          await prisma.journalLine.deleteMany({ where: { journalEntryId: { in: jeIds } } });
          await prisma.journalEntry.deleteMany({ where: { id: { in: jeIds } } });
        }
        if ((delDebt.count || 0) > 0) {
          try {
            scheduleAccountingSync(sqliteDb);
          } catch (syncErr) {
            console.warn('⚠️ Lỗi đồng bộ công nợ sau khi huỷ đơn hàng:', syncErr.message);
          }
        }
      }
    }

    if (body.daThanhToan !== undefined) {
      const amt = Number(body.daThanhToan);
      const status = amt >= order.tongTien ? 'PAID' : (amt === 0 ? 'UNPAID' : 'PARTIAL');
      if (order.code) {
        await prisma.debt.updateMany({
          where: { referenceId: order.code },
          data: { paidAmount: amt, status }
        });
      }
      await prisma.debt.updateMany({
        where: { referenceId: order.id },
        data: { paidAmount: amt, status }
      });
    }

    let createdProductionTask = false;
    let createdExportTicket = false;
    let createdPurchaseRequestCode = null;

    if (body.keToanDuyet === 'approved' && existing.keToanDuyet !== 'approved') {
      // 1. Ghi nhận công nợ nếu chưa tồn tại
      const conNo = (order.tongTien || 0) - (order.daThanhToan || 0);
      if (conNo > 0) {
        const existingDebt = await prisma.debt.findFirst({
          where: { referenceId: order.code || order.id }
        });
        if (!existingDebt) {
          const doiTuong = order.customer?.name
            ? `${order.customer.name}${order.customer.dienThoai ? ' – ' + order.customer.dienThoai : ''}`
            : `Khách hàng lẻ – Đơn ${order.code || order.id}`;
          await prisma.debt.create({
            data: {
              type: 'phai-thu',
              partnerName: doiTuong,
              customerId: order.customerId || null,
              amount: order.tongTien,
              paidAmount: order.daThanhToan,
              status: order.daThanhToan === 0 ? 'UNPAID' : 'PARTIAL',
              dueDate: order.ngayGiao ? new Date(order.ngayGiao) : new Date(),
              referenceId: order.code || order.id,
              description: `Công nợ tự động phát sinh từ đơn hàng ${order.code || order.id}`,
            }
          });
        }
      }

      // 2. Phân loại hàng hoá cần sản xuất, xuất kho và mua sắm
      const prItemsToCreate = [];
      const missingThanhPhamItems = [];
      const itemsToExport = [];

      for (const item of order.saleOrderItems || []) {
        let invItem = item.inventoryItem;
        if (!invItem && item.tenHang) {
          invItem = await prisma.inventoryItem.findFirst({
            where: { OR: [{ tenHang: item.tenHang }, { code: item.tenHang }] },
            include: { stocks: true, dinhMucs: true }
          });
        }

        const requiredQty = Number(item.soLuong) || 1;
        const totalStock = (invItem?.stocks || []).reduce((sum, s) => sum + (s.soLuong || 0), 0) || invItem?.soLuong || 0;
        const actualMissingQty = Math.max(0, requiredQty - totalStock);

        let parsedGhiChu = {};
        try {
          parsedGhiChu = typeof item.ghiChu === 'string' ? JSON.parse(item.ghiChu) : (item.ghiChu || {});
        } catch (e) { }

        let bomId = item.dinhMucId || parsedGhiChu.dinhMucId || invItem?.dinhMucs?.[0]?.id || null;
        if (!bomId && parsedGhiChu.bomCode) {
          const bomByCode = await prisma.dinhMuc.findFirst({ where: { code: parsedGhiChu.bomCode } });
          if (bomByCode) bomId = bomByCode.id;
        }

        const isSelectedForProduction = Array.isArray(body.productionItemIds)
          ? body.productionItemIds.includes(item.id)
          : Boolean(bomId && (actualMissingQty > 0 || existing.trangThaiKho === 'out_of_stock'));

        const itemDonVi = item.donViTinh || invItem?.donVi || parsedGhiChu.donVi || 'cái';

        itemsToExport.push({
          inventoryItemId: invItem?.id || item.inventoryItemId || null,
          code: invItem?.code || '',
          tenHang: item.tenHang,
          donVi: itemDonVi,
          soLuong: requiredQty,
          donGia: item.donGia || 0,
          type: 'thanh_pham'
        });

        if (isSelectedForProduction) {
          const customQty = body.productionQuantities && body.productionQuantities[item.id] !== undefined
            ? Number(body.productionQuantities[item.id])
            : null;
          const qtyToProduce = (customQty !== null && customQty > 0) ? customQty : (actualMissingQty > 0 ? actualMissingQty : requiredQty);
          missingThanhPhamItems.push({
            id: item.id,
            inventoryItemId: invItem?.id || item.inventoryItemId || null,
            code: invItem?.code || '',
            tenHang: item.tenHang,
            donVi: itemDonVi,
            soLuong: qtyToProduce,
            soLuongDat: requiredQty,
            donGia: item.donGia || 0,
            dinhMucId: bomId,
          });
        } else if (actualMissingQty > 0) {
          prItemsToCreate.push({
            inventoryItemId: invItem?.id || item.inventoryItemId || null,
            tenHang: item.tenHang,
            donVi: itemDonVi,
            soLuong: actualMissingQty,
            donGiaDK: invItem?.giaNhap || item.donGia || 0,
            ghiChu: `Tự động tạo từ đơn hàng thiếu kho ${order.code || order.id}`
          });
        }
      }

      // 3. Cập nhật trạng thái đơn hàng (Kế toán duyệt -> Đang thực hiện)
      const nextTrangThai = missingThanhPhamItems.length > 0 ? 'in_production' : (body.trangThai || 'active');
      order = await prisma.saleOrder.update({
        where: { id: targetOrderId },
        data: {
          trangThai: nextTrangThai,
          ...(body.productionDueDate ? { ngayGiao: new Date(body.productionDueDate) } : {})
        },
        include: { customer: true, saleOrderItems: true }
      });

      // 4. Bóc tách định mức vật tư và tạo Lệnh sản xuất nếu có mặt hàng cần sản xuất
      const extractedMaterials = [];
      if (missingThanhPhamItems.length > 0) {
        const materialNeedsMap = new Map();
        for (const tp of missingThanhPhamItems) {
          let bom = null;
          if (tp.dinhMucId) {
            bom = await prisma.dinhMuc.findUnique({
              where: { id: tp.dinhMucId },
              include: { vatTu: { include: { inventoryItem: { include: { stocks: true } } } } }
            });
          } else if (tp.inventoryItemId) {
            bom = await prisma.dinhMuc.findFirst({
              where: { inventoryItemId: tp.inventoryItemId },
              include: { vatTu: { include: { inventoryItem: { include: { stocks: true } } } } }
            });
          }

          if (bom && bom.vatTu && bom.vatTu.length > 0) {
            for (const vt of bom.vatTu) {
              const reqQty = (Number(vt.soLuong) || 1) * (Number(tp.soLuong) || 1);
              let vtInv = vt.inventoryItem;
              if (!vtInv && (vt.maVatTu || vt.tenVatTu)) {
                vtInv = await prisma.inventoryItem.findFirst({
                  where: {
                    OR: [
                      ...(vt.maVatTu ? [{ code: vt.maVatTu }] : []),
                      ...(vt.tenVatTu ? [{ tenHang: vt.tenVatTu }] : []),
                    ]
                  },
                  include: { stocks: true }
                });
              }
              const key = vtInv?.id || vt.inventoryItemId || vt.maVatTu || vt.tenVatTu;
              if (materialNeedsMap.has(key)) {
                materialNeedsMap.get(key).requiredQty += reqQty;
              } else {
                materialNeedsMap.set(key, {
                  inventoryItemId: vtInv?.id || vt.inventoryItemId || null,
                  maVatTu: vt.maVatTu || vtInv?.code || '',
                  tenVatTu: vt.tenVatTu || vtInv?.tenHang || '',
                  donVi: vt.donViTinh || vtInv?.donVi || 'cái',
                  requiredQty: reqQty,
                  vtInv
                });
              }
            }
          }
        }

        for (const [, mat] of materialNeedsMap.entries()) {
          extractedMaterials.push({
            inventoryItemId: mat.inventoryItemId,
            code: mat.maVatTu || '',
            tenHang: mat.tenVatTu,
            donVi: mat.donVi || 'cái',
            soLuong: mat.requiredQty,
            donGia: mat.vtInv?.giaNhap || 0,
            type: 'vat_tu_san_xuat'
          });

          const currentMatStock = (mat.vtInv?.stocks || []).reduce((sum, s) => sum + (s.soLuong || 0), 0) || mat.vtInv?.soLuong || 0;
          if (currentMatStock < mat.requiredQty) {
            const missingMatQty = mat.requiredQty - currentMatStock;
            prItemsToCreate.push({
              inventoryItemId: mat.inventoryItemId,
              tenHang: mat.tenVatTu,
              donVi: mat.donVi || 'cái',
              soLuong: missingMatQty,
              donGiaDK: mat.vtInv?.giaNhap || 0,
              ghiChu: `Vật tư thiếu để sản xuất cho đơn ${order.code || order.id}`
            });
          }
        }

        await prisma.task.create({
          data: {
            title: `Lệnh sản xuất cho đơn hàng ${order.code || order.id}`,
            description: `Sản xuất bổ sung các mặt hàng thành phẩm cho đơn ${order.code || order.id} (Khách hàng: ${order.customer?.name || 'Khách lẻ'}).\nTổng mặt hàng cần sản xuất: ${missingThanhPhamItems.length}`,
            deptCode: 'production',
            priority: 'high',
            status: 'pending',
            assigneeId: 'production-team',
            creatorId: body.approvedBy || 'finance-accountant',
            dueDate: body.productionDueDate ? new Date(body.productionDueDate) : (order.ngayGiao ? new Date(order.ngayGiao) : new Date(Date.now() + 86400000 * 3)),
            actualResult: JSON.stringify(missingThanhPhamItems),
          }
        });
        createdProductionTask = true;
      }

      // 5. Tạo phiếu xuất kho (LogisticsTicket & Task cho bộ phận Kho vận)
      const combinedLogisticsItems = [...itemsToExport, ...extractedMaterials];
      if (combinedLogisticsItems.length > 0) {
        const now = new Date();
        const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;

        const validExportItems = itemsToExport.filter((it) => it.inventoryItemId);
        if (validExportItems.length > 0) {
          const pkCount = await prisma.logisticsTicket.count({
            where: { code: { startsWith: `PK-${dateStr}-` } }
          });
          const pkCode = `PK-${dateStr}-${String(pkCount + 1).padStart(3, '0')}-${Math.floor(100 + Math.random() * 900)}`;
          await prisma.logisticsTicket.create({
            data: {
              code: pkCode,
              type: 'BATCH_PACKING',
              status: 'PENDING',
              saleOrderId: order.id,
              items: {
                create: validExportItems.map((it) => ({
                  inventoryItemId: it.inventoryItemId,
                  requestedQty: Number(it.soLuong) || 1,
                  pickedQty: 0,
                }))
              }
            }
          });
        }

        const validMaterialItems = extractedMaterials.filter((it) => it.inventoryItemId);
        if (validMaterialItems.length > 0) {
          const mpCount = await prisma.logisticsTicket.count({
            where: { code: { startsWith: `MP-${dateStr}-` } }
          });
          const mpCode = `MP-${dateStr}-${String(mpCount + 1).padStart(3, '0')}-${Math.floor(100 + Math.random() * 900)}`;
          await prisma.logisticsTicket.create({
            data: {
              code: mpCode,
              type: 'MATERIAL_PICKING',
              status: 'PENDING',
              saleOrderId: order.id,
              items: {
                create: validMaterialItems.map((it) => ({
                  inventoryItemId: it.inventoryItemId,
                  requestedQty: Number(it.soLuong) || 1,
                  pickedQty: 0,
                }))
              }
            }
          });
        }

        await prisma.task.create({
          data: {
            title: `Lệnh xuất kho cho đơn hàng ${order.code || order.id}`,
            description: `Chuẩn bị và xuất kho các mặt hàng cho đơn ${order.code || order.id} (Khách hàng: ${order.customer?.name || 'Khách lẻ'}).\nTổng mặt hàng cần xuất: ${combinedLogisticsItems.length}`,
            deptCode: 'logistics',
            priority: 'high',
            status: 'pending',
            assigneeId: 'logistics-team',
            creatorId: body.approvedBy || 'finance-accountant',
            dueDate: order.ngayGiao ? new Date(order.ngayGiao) : new Date(Date.now() + 86400000),
            actualResult: JSON.stringify(combinedLogisticsItems),
          }
        });
        createdExportTicket = true;
      }

      // 6. Tạo Yêu cầu mua hàng (PurchaseRequest) nếu có hàng hoá hoặc vật tư bị thiếu
      if (prItemsToCreate.length > 0) {
        const now = new Date();
        const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
        const prPrefix = `YC-${dateStr}-`;
        const todayPRs = await prisma.purchaseRequest.findMany({
          where: { code: { startsWith: prPrefix } },
          select: { code: true }
        });
        let maxSTT = 0;
        for (const p of todayPRs) {
          if (p.code) {
            const parts = p.code.split('-');
            const val = parseInt(parts[parts.length - 1], 10);
            if (!isNaN(val) && val > maxSTT) maxSTT = val;
          }
        }
        const prCode = `${prPrefix}${String(maxSTT + 1).padStart(2, '0')}`;
        const createdPR = await prisma.purchaseRequest.create({
          data: {
            code: prCode,
            nguoiYeuCau: order.nguoiPhuTrach || body.approvedBy || 'Kế toán duyệt đơn',
            donVi: 'Phòng Kinh Doanh / Kho',
            ngayCanCo: order.ngayGiao ? new Date(order.ngayGiao) : new Date(Date.now() + 86400000 * 3),
            lyDo: `Bổ sung hàng hoá/vật tư do thiếu cho đơn ${order.code || order.id}`,
            trangThai: 'chua-xu-ly',
            ghiChu: `Tự động tạo khi Kế toán duyệt đơn hàng ${order.code || order.id}`,
            items: {
              create: prItemsToCreate.map((it, idx) => ({
                inventoryItemId: it.inventoryItemId || null,
                tenHang: it.tenHang,
                donVi: it.donVi,
                soLuong: it.soLuong,
                donGiaDK: it.donGiaDK,
                ghiChu: it.ghiChu,
                sortOrder: idx
              }))
            }
          }
        });
        createdPurchaseRequestCode = createdPR.code;
      }
    }

    if (isOrderEdit && !body.keToanDuyet) {
      await notifyAccountingDepartmentOfOrder({ order, isUpdate: true });
    }

    // Luôn đồng bộ vào bộ máy kế toán & quản lý công nợ
    try {
      await syncOrderToAccountingAndDebt(order.id);
    } catch (accErr) {
      console.warn('[handleUpdateSaleOrder] Cảnh báo đồng bộ kế toán công nợ:', accErr.message);
    }

    const formattedOrder = {
      ...order,
      editedAt: parseOrderEditedAt(order.ghiChu) || nextEditedAt,
      ghiChu: cleanGhiChu(order.ghiChu),
    };

    res.json({
      success: true,
      order: formattedOrder,
      ...formattedOrder,
      createdProductionTask,
      createdExportTicket,
      createdPurchaseRequestCode,
    });
  } catch (err) {
    console.error('Lỗi UPDATE /api/plan-finance/sales/:id:', err);
    res.status(500).json({ error: err.message });
  }
};

router.put('/api/plan-finance/sales/:id', handleUpdateSaleOrder);
router.patch('/api/plan-finance/sales/:id', handleUpdateSaleOrder);
router.post('/api/sales-engine/orders/:id/approve', (req, res) => {
  req.body = { ...(req.body || {}), keToanDuyet: 'approved' };
  return handleUpdateSaleOrder(req, res);
});

  return router;
}
