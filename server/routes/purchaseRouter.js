import express from 'express';

/**
 * Router phòng Mua hàng & Cung ứng (Đề xuất mua hàng, Đơn mua hàng PO, Nhà cung cấp, ĐVVC)
 * Tách nguyên khối từ server.js để dễ bảo trì và kiểm thử độc lập.
 */
export function createPurchaseRouter({
  prisma,
  sqliteDb,
  sqlite3,
  path,
  __dirname,
  sendCrossDeptNotification,
  scheduleAccountingSync,
  attachSupplementaryItemsToPo,
  markSupplementaryItemsReceivedForPo,
  rollbackSupplementaryItemsForPo,
}) {
  const router = express.Router();

router.get('/api/plan-finance/purchase-requests', async (req, res) => {
  try {
    const status = String(req.query.status || '').trim();
    const donVi = String(req.query.donVi || '').trim();
    const search = String(req.query.search || '').trim();
    const createdByFinance = req.query.createdByFinance === 'true';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10));
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '20'), 10)));

    const financeEmployees = await prisma.employee.findMany({
      where: {
        departmentCode: 'finance',
      },
      select: { userId: true },
    });
    const financeUserIds = financeEmployees.map((e) => e.userId).filter(Boolean);

    const where = {
      ...(status && { trangThai: status }),
      ...(createdByFinance
        ? { createdById: { in: financeUserIds } }
        : {
          ...(donVi && { donVi }),
          ...(donVi === 'Mua hàng' && financeUserIds.length > 0 && {
            createdById: { notIn: financeUserIds },
          }),
        }),
      ...(search && {
        OR: [
          { code: { contains: search } },
          { nguoiYeuCau: { contains: search } },
          { donVi: { contains: search } },
          { lyDo: { contains: search } },
        ],
      }),
    };

    const [total, items] = await Promise.all([
      prisma.purchaseRequest.count({ where }),
      prisma.purchaseRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          items: {
            select: {
              id: true,
              tenHang: true,
              donVi: true,
              soLuong: true,
              donGiaDK: true,
            },
          },
        },
      }),
    ]);

    res.json({
      items: items.map((r) => ({
        id: r.id,
        code: r.code,
        nguoiYeuCau: r.nguoiYeuCau,
        donVi: r.donVi,
        ngayTao: r.ngayTao,
        ngayCanCo: r.ngayCanCo,
        lyDo: r.lyDo,
        ghiChu: r.ghiChu,
        trangThai: r.trangThai,
        soMatHang: r.items.length,
        tongDuKien: r.items.reduce((sum, it) => sum + (Number(it.soLuong) || 0) * (Number(it.donGiaDK) || 0), 0),
        items: r.items,
      })),
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (error) {
    console.error('Error GET /api/plan-finance/purchase-requests:', error);
    res.status(500).json({ items: [], total: 0, page: 1, totalPages: 1 });
  }
});

// 2. POST /api/plan-finance/purchase-requests
router.post('/api/plan-finance/purchase-requests', async (req, res) => {
  try {
    const { donVi, nguoiYeuCau, ngayCanCo, lyDo, ghiChu, lines } = req.body || {};
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const dateStr = `${yyyy}${mm}${dd}`;

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const countToday = await prisma.purchaseRequest.count({
      where: { createdAt: { gte: todayStart } },
    });
    const stt = String(countToday + 1).padStart(3, '0');
    const code = `YCMH-${dateStr}-${stt}`;

    const created = await prisma.purchaseRequest.create({
      data: {
        code,
        donVi: donVi || 'Phòng Mua hàng',
        nguoiYeuCau: nguoiYeuCau || 'Lê Công Vụ',
        ngayCanCo: ngayCanCo ? new Date(ngayCanCo) : null,
        lyDo: lyDo || null,
        ghiChu: ghiChu || null,
        items: {
          create: (Array.isArray(lines) ? lines : []).map((l, i) => ({
            inventoryItemId: l.inventoryItemId || null,
            tenHang: l.tenHang || 'Mặt hàng',
            donVi: l.donVi || null,
            soLuong: Number(l.soLuong) || 1,
            donGiaDK: Number(l.donGiaDK) || 0,
            ghiChu: l.ghiChu || null,
            sortOrder: i,
          })),
        },
      },
      include: { items: true },
    });

    try {
      await sendCrossDeptNotification({
        title: `📦 Yêu cầu mua hàng mới: ${code}`,
        content: `${nguoiYeuCau || 'Nhân viên'} (${donVi || 'Bộ phận'}) vừa lập yêu cầu mua hàng ${code} với ${created.items?.length || 0} mặt hàng. Lý do: ${lyDo || 'Bổ sung vật tư sản xuất'}.`,
        type: 'info',
        priority: 'high',
        sourceDept: donVi || 'Phòng ban đề xuất',
        targetDept: 'purchase',
        senderName: nguoiYeuCau || 'Hệ thống',
        link: '/plan-finance/purchase-requests',
        entityType: 'PURCHASE_REQUEST',
        entityId: created.id,
      });
    } catch (ne) {
      console.warn('[PurchaseRequest notification error]:', ne.message);
    }

    res.status(201).json(created);
  } catch (error) {
    console.error('Error POST /api/plan-finance/purchase-requests:', error);
    res.status(500).json({ error: error.message });
  }
});

// Đồng bộ giá nhập (giaNhap) từ Đơn mua hàng (PO) của nhà cung cấp
async function syncGiaNhapFromPoItems(db, items, isZeroPricePo = false) {
  if (isZeroPricePo || !Array.isArray(items) || items.length === 0) return;
  for (const it of items) {
    const invId = it.inventoryItemId;
    const price = Number(it.donGia) || 0;
    if (!invId || price <= 0) continue;
    const existing = await db.inventoryItem.findUnique({
      where: { id: invId },
      select: { id: true, giaVon: true, soLuong: true },
    }).catch(() => null);
    if (!existing) continue;
    await db.inventoryItem.update({
      where: { id: invId },
      data: {
        giaNhap: price,
        ...((Number(existing.giaVon) || 0) <= 0 && (Number(existing.soLuong) || 0) <= 0
          ? { giaVon: price }
          : {}),
      },
    }).catch(() => null);
  }
}

// 3. GET /api/plan-finance/purchase-requests/:id
router.get('/api/plan-finance/purchase-requests/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const pr = await prisma.purchaseRequest.findUnique({
      where: { id },
      include: {
        items: {
          orderBy: { sortOrder: 'asc' },
          include: {
            inventoryItem: {
              select: {
                code: true,
                tenHang: true,
                donVi: true,
                categoryId: true,
                thongSoKyThuat: true,
                imageUrl: true,
                giaNhap: true,
              },
            },
          },
        },
      },
    });
    if (!pr) return res.status(404).json({ error: 'Not found' });
    res.json(pr);
  } catch (error) {
    console.error('Error GET /api/plan-finance/purchase-requests/:id:', error);
    res.status(500).json({ error: error.message });
  }
});

// 4. PATCH /api/plan-finance/purchase-requests/:id
router.patch('/api/plan-finance/purchase-requests/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { trangThai } = req.body || {};
    const VALID_STATUSES = ['chua-xu-ly', 'dang-xu-ly', 'da-xu-ly', 'tu-choi', 'huy-bo'];
    if (!trangThai || !VALID_STATUSES.includes(trangThai)) {
      return res.status(400).json({ error: 'Trạng thái không hợp lệ' });
    }
    const updated = await prisma.purchaseRequest.update({
      where: { id },
      data: { trangThai },
    });
    res.json(updated);
  } catch (error) {
    console.error('Error PATCH /api/plan-finance/purchase-requests/:id:', error);
    res.status(500).json({ error: error.message });
  }
});

// 5. DELETE /api/plan-finance/purchase-requests/:id
router.delete('/api/plan-finance/purchase-requests/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await prisma.$transaction(async (tx) => {
      await tx.purchaseRequestItem.deleteMany({ where: { purchaseRequestId: id } });
      await tx.purchaseRequest.delete({ where: { id } });
    });
    res.json({ success: true });
  } catch (error) {
    console.error('Error DELETE /api/plan-finance/purchase-requests/:id:', error);
    res.status(500).json({ error: error.message });
  }
});

// 6. POST /api/plan-finance/purchase-requests/:id/create-orders
router.post('/api/plan-finance/purchase-requests/:id/create-orders', async (req, res) => {
  try {
    const purchaseRequestId = req.params.id;
    const { assignments, meta } = req.body || {};
    const resolvedVatPct = Math.min(100, Math.max(0, Number(meta?.thueVAT ?? meta?.vat ?? 0) || 0));

    if (!Array.isArray(assignments) || assignments.length === 0) {
      return res.status(400).json({ error: 'Thiếu dữ liệu phân công' });
    }

    const ids = purchaseRequestId.split(',').filter(Boolean);
    const purchaseRequests = await prisma.purchaseRequest.findMany({
      where: { id: { in: ids } },
      include: {
        items: {
          include: {
            inventoryItem: {
              include: { dinhMucs: true },
            },
          },
        },
      },
    });

    if (purchaseRequests.length === 0) {
      return res.status(404).json({ error: 'Không tìm thấy phiếu yêu cầu' });
    }

    const allItems = purchaseRequests.flatMap((pr) => pr.items);
    const itemMap = new Map(allItems.map((i) => [i.id, i]));

    const supplierGroups = new Map();
    const skippedIds = [];

    for (const a of assignments) {
      if (a.skip) {
        skippedIds.push(a.itemId);
      } else if (a.supplierId) {
        const group = supplierGroups.get(a.supplierId) || [];
        group.push(a);
        supplierGroups.set(a.supplierId, group);
      }
    }

    const createdOrders = [];

    for (const [supplierId, group] of supplierGroups.entries()) {
      const supplier = await prisma.supplier.findUnique({
        where: { id: supplierId },
        select: { name: true },
      });

      const today = new Date();
      const dateStr = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;
      const existing = await prisma.purchaseOrder.count({
        where: { code: { startsWith: `DH-${dateStr}` } },
      });
      let seq = existing + 1;
      let code = `DH-${dateStr}-${String(seq).padStart(4, '0')}`;
      while (await prisma.purchaseOrder.findUnique({ where: { code }, select: { id: true } })) {
        seq++;
        code = `DH-${dateStr}-${String(seq).padStart(4, '0')}`;
      }

      const orderItems = [];
      for (let idx = 0; idx < group.length; idx++) {
        const a = group[idx];
        const item = itemMap.get(a.itemId);
        let invItem = item?.inventoryItem || null;
        const resolvedInventoryItemId =
          a.inventoryItemId !== undefined ? a.inventoryItemId : item?.inventoryItemId || null;
        if (!invItem && resolvedInventoryItemId) {
          invItem = await prisma.inventoryItem.findUnique({
            where: { id: resolvedInventoryItemId },
            include: { dinhMucs: true },
          });
        }
        const defaultGiaNhap =
          invItem?.giaNhap && invItem.giaNhap > 0
            ? invItem.giaNhap
            : item?.donGiaDK || 0;
        const isZeroPriceSupp = Boolean(a.isSupplementary || a.isReplacement || a.supplementaryItemId);
        const donGia = isZeroPriceSupp ? 0 : (a.donGia !== undefined && a.donGia > 0 ? a.donGia : defaultGiaNhap);

        let dinhMucId = null;
        if (invItem?.dinhMucs?.length > 0) {
          const standardBom = invItem.dinhMucs.find((d) => d.code && !/-\d+$/.test(d.code));
          if (standardBom) {
            dinhMucId = standardBom.id;
          } else {
            const sortedByLength = [...invItem.dinhMucs].sort(
              (x, y) => (x.code?.length || 0) - (y.code?.length || 0)
            );
            dinhMucId = sortedByLength[0].id;
          }
        }

        const soLuong =
          a.soLuong !== undefined && Number(a.soLuong) > 0
            ? Number(a.soLuong)
            : item?.soLuong || 1;
        orderItems.push({
          inventoryItemId: resolvedInventoryItemId,
          tenHang: a.tenHang || item?.tenHang || invItem?.tenHang || 'Mặt hàng',
          donVi: a.donVi !== undefined ? a.donVi : item?.donVi || invItem?.donVi || null,
          soLuong,
          donGia,
          thanhTien: isZeroPriceSupp ? 0 : soLuong * donGia,
          dinhMucId,
          ghiChu: a.ghiChu || item?.ghiChu || null,
          sortOrder: idx,
          ngayGiao: a.ngayGiao ? new Date(a.ngayGiao) : null,
        });
      }

      const subTotal = orderItems.reduce((s, i) => s + i.thanhTien, 0);
      const vatAmount = resolvedVatPct > 0 ? Math.round((subTotal * resolvedVatPct) / 100) : 0;
      const tongTien = subTotal + vatAmount;
      const supplierName = supplier?.name || supplierId;
      const firstNgayGiao = group[0]?.ngayGiao;
      const ngayNhanVal = firstNgayGiao ? new Date(firstNgayGiao) : null;

      const order = await prisma.purchaseOrder.create({
        data: {
          code,
          trangThai: 'draft',
          vat: resolvedVatPct,
          tongTien,
          supplierId: supplierId || null,
          purchaseRequestId: purchaseRequestId.includes(',') ? null : purchaseRequestId,
          items: { create: orderItems },
          ngayDat: meta?.ngayDat ? new Date(meta.ngayDat) : new Date(),
          ngayNhan: ngayNhanVal,
          activities: {
            create: {
              loai: 'create',
              ngay: new Date(),
              nguoiThucHien: 'Hệ thống',
              ketQua: `Đơn mua hàng ${code} đã được khởi tạo${resolvedVatPct > 0 ? ` (Thuế GTGT ${resolvedVatPct}%)` : ''}.`,
            },
          },
        },
        include: { items: true },
      });

      await syncGiaNhapFromPoItems(prisma, order.items, tongTien <= 0);

      for (let i = 0; i < group.length; i++) {
        const a = group[i];
        const poItem = order.items[i];
        if (a.itemId && itemMap.has(a.itemId)) {
          await prisma.purchaseRequestItem.update({
            where: { id: a.itemId },
            data: {
              trangThaiXuLy: 'da-tao-don',
              supplierId,
              purchaseOrderItemId: poItem?.id || null,
              ...(poItem?.soLuong ? { soLuong: poItem.soLuong } : {}),
            },
          });
        } else if (ids[0]) {
          await prisma.purchaseRequestItem.create({
            data: {
              purchaseRequestId: ids[0],
              inventoryItemId: poItem?.inventoryItemId || null,
              tenHang: poItem?.tenHang || 'Mặt hàng',
              donVi: poItem?.donVi || null,
              soLuong: poItem?.soLuong || 1,
              donGiaDK: poItem?.donGia || 0,
              trangThaiXuLy: 'da-tao-don',
              supplierId,
              purchaseOrderItemId: poItem?.id || null,
            },
          });
        }
      }

      const attachedSuppList = group
        .filter((a) => a.supplementaryItemId && Number(a.soLuong) > 0)
        .map((a) => ({ supplementaryItemId: a.supplementaryItemId, qty: Number(a.soLuong) }));
      if (attachedSuppList.length > 0) {
        await attachSupplementaryItemsToPo(order.id, code, attachedSuppList).catch((e) =>
          console.warn('⚠️ Lỗi cập nhật SupplierSupplementaryItem khi tạo PO từ PR:', e.message)
        );
      }

      createdOrders.push({ id: order.id, code, supplierName, soMatHang: group.length, tongTien });
    }

    const validSkippedIds = skippedIds.filter((id) => itemMap.has(id));
    if (validSkippedIds.length > 0) {
      await prisma.purchaseRequestItem.updateMany({
        where: { id: { in: validSkippedIds } },
        data: { trangThaiXuLy: 'bo-qua' },
      });
    }

    let firstNewStatus = 'da-xu-ly';
    for (const prId of ids) {
      const prItems = await prisma.purchaseRequestItem.findMany({
        where: { purchaseRequestId: prId },
        select: { trangThaiXuLy: true },
      });
      const allDone = prItems.every((i) => i.trangThaiXuLy === 'da-tao-don' || i.trangThaiXuLy === 'bo-qua');
      const anyPending = prItems.some((i) => i.trangThaiXuLy === 'cho-xu-ly');
      const newStatus = allDone ? 'da-xu-ly' : anyPending ? 'dang-xu-ly' : 'da-xu-ly';
      if (prId === ids[0]) firstNewStatus = newStatus;

      await prisma.purchaseRequest.update({
        where: { id: prId },
        data: { trangThai: newStatus },
      });
    }

    res.json({
      success: true,
      createdOrders,
      purchaseRequestStatus: firstNewStatus,
    });
  } catch (error) {
    console.error('Error POST /api/plan-finance/purchase-requests/:id/create-orders:', error);
    res.status(500).json({ error: error.message });
  }
});

// 7. GET /api/plan-finance/purchasing/next-code
router.get('/api/plan-finance/purchasing/next-code', async (req, res) => {
  try {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    const dateStr = `${yyyy}${mm}${dd}`;
    const count = await prisma.purchaseOrder.count({
      where: { code: { startsWith: `DH-${dateStr}` } },
    });
    const nextCode = `DH-${dateStr}-${String(count + 1).padStart(4, '0')}`;
    res.json({ nextCode });
  } catch (error) {
    const d = new Date();
    const dateStr = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    res.json({ nextCode: `DH-${dateStr}-0001` });
  }
});

// 8. GET /api/plan-finance/purchasing/stats
router.get('/api/plan-finance/purchasing/stats', async (req, res) => {
  try {
    const now = new Date();
    const yearStart = new Date(now.getFullYear(), 0, 1);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const [ordersYear, ordersMonth, ordAll, reqAll] = await Promise.all([
      prisma.purchaseOrder.aggregate({
        where: { createdAt: { gte: yearStart }, trangThai: { notIn: ['cancelled'] } },
        _sum: { tongTien: true },
      }),
      prisma.purchaseOrder.aggregate({
        where: { createdAt: { gte: monthStart }, trangThai: { notIn: ['cancelled'] } },
        _sum: { tongTien: true },
      }),
      prisma.purchaseOrder.groupBy({
        by: ['trangThai'],
        _count: { id: true },
        where: { trangThai: { notIn: ['cancelled'] } },
      }),
      prisma.purchaseRequest.groupBy({
        by: ['trangThai'],
        _count: { id: true },
      }),
    ]);

    const ORD_LIST = [
      { value: 'draft', label: 'Đang tạo đơn' },
      { value: 'pending_approval', label: 'Chờ duyệt' },
      { value: 'approved', label: 'Đã duyệt' },
      { value: 'ordered', label: 'Đã đặt hàng' },
      { value: 'received', label: 'Đã nhận hàng' },
      { value: 'disputed', label: 'Đang khiếu nại' },
      { value: 'completed', label: 'Hoàn thành' },
      { value: 'paused', label: 'Tạm dừng' },
    ];
    const REQ_LIST = [
      { value: 'chua-xu-ly', label: 'Chưa xử lý' },
      { value: 'dang-xu-ly', label: 'Đang xử lý' },
      { value: 'da-xu-ly', label: 'Đã xử lý' },
      { value: 'tu-choi', label: 'Từ chối' },
    ];

    const ordMap = Object.fromEntries(ordAll.map((r) => [r.trangThai, r._count.id]));
    const reqMap = Object.fromEntries(reqAll.map((r) => [r.trangThai, r._count.id]));

    res.json({
      tongChiPhiNam: ordersYear._sum.tongTien ?? 0,
      chiPhiThang: ordersMonth._sum.tongTien ?? 0,
      trangThaiDon: ORD_LIST.map(({ value, label }) => ({ label, value: ordMap[value] ?? 0 })),
      trangThaiYeuCau: REQ_LIST.map(({ value, label }) => ({ label, value: reqMap[value] ?? 0 })),
    });
  } catch (error) {
    console.error('Error GET /api/plan-finance/purchasing/stats:', error);
    res.json({ tongChiPhiNam: 0, chiPhiThang: 0, trangThaiDon: [], trangThaiYeuCau: [] });
  }
});

// 9. GET /api/plan-finance/purchasing
router.get('/api/plan-finance/purchasing', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10));
    const limit = Math.max(1, parseInt(String(req.query.limit || '10'), 10));
    const search = String(req.query.search || '').trim();
    const trangThai = String(req.query.trangThai || '').trim();

    const where = {
      ...(search && {
        OR: [
          { code: { contains: search } },
          { supplier: { name: { contains: search } } },
        ],
      }),
      ...(trangThai && {
        trangThai:
          trangThai === 'active_orders'
            ? { notIn: ['cancelled'] }
            : trangThai,
      }),
    };

    const [total, items] = await Promise.all([
      prisma.purchaseOrder.count({ where }),
      prisma.purchaseOrder.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          supplier: { select: { id: true, name: true, address: true, phone: true, email: true } },
          carrier: true,
          items: { select: { id: true, tenHang: true, soLuong: true, donVi: true, donGia: true, thanhTien: true } },
        },
      }),
    ]);

    res.json({
      items,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (error) {
    console.error('Error GET /api/plan-finance/purchasing:', error);
    res.json({ items: [], total: 0, page: 1, totalPages: 1 });
  }
});

// 10. POST /api/plan-finance/purchasing
router.post('/api/plan-finance/purchasing', async (req, res) => {
  try {
    const { code, supplierId, ngayDat, ngayNhan, trangThai, discount, vat, thueVAT, tongTien, daThanhToan, ghiChu, items, isReplacementPo } = req.body || {};

    let finalCode = code;
    if (finalCode) {
      let existing = await prisma.purchaseOrder.findUnique({ where: { code: finalCode } });
      if (existing) {
        const match = finalCode.match(/^(DH-\d{8})-/);
        if (match) {
          const prefix = match[1];
          const count = await prisma.purchaseOrder.count({ where: { code: { startsWith: prefix } } });
          let suffix = 1;
          while (existing) {
            finalCode = `${prefix}-${String(count + suffix).padStart(4, '0')}`;
            existing = await prisma.purchaseOrder.findUnique({ where: { code: finalCode } });
            suffix++;
          }
        }
      }
    }

    const resolvedStatus = isReplacementPo ? 'ordered' : (trangThai ?? 'draft');
    const resolvedDiscount = isReplacementPo ? 0 : Math.min(100, Math.max(0, parseFloat(discount ?? 0) || 0));
    const resolvedVat = isReplacementPo ? 0 : Math.min(100, Math.max(0, parseFloat(vat ?? thueVAT ?? 0) || 0));
    const resolvedTongTien = isReplacementPo ? 0 : parseFloat(tongTien ?? 0);

    const item = await prisma.purchaseOrder.create({
      data: {
        code: finalCode,
        trangThai: resolvedStatus,
        discount: resolvedDiscount,
        vat: resolvedVat,
        tongTien: resolvedTongTien,
        daThanhToan: parseFloat(daThanhToan ?? 0),
        ghiChu: ghiChu || null,
        ...(supplierId && { supplierId }),
        ...(ngayDat && { ngayDat: new Date(ngayDat) }),
        ...(ngayNhan && { ngayNhan: new Date(ngayNhan) }),
        ...(items &&
          Array.isArray(items) &&
          items.length > 0 && {
          items: {
            create: await Promise.all(
              items.map(async (i, index) => {
                let dinhMucId = null;
                let invItem = null;
                if (i.inventoryItemId) {
                  invItem = await prisma.inventoryItem.findUnique({
                    where: { id: i.inventoryItemId },
                    include: { dinhMucs: { orderBy: { createdAt: 'desc' } } },
                  });
                  if (invItem && invItem.dinhMucs.length > 0) {
                    const stdBom =
                      invItem.dinhMucs.find((d) => d.code === `DM-${invItem.model}`) || invItem.dinhMucs[0];
                    dinhMucId = stdBom.id;
                  }
                }
                const isZeroPriceItem = Boolean(isReplacementPo || i.isSupplementary || i.isReplacement || i.supplementaryItemId);
                const defaultGiaNhap = invItem?.giaNhap && invItem.giaNhap > 0 ? invItem.giaNhap : 0;
                const donGia = isZeroPriceItem ? 0 : (parseFloat(i.donGia) > 0 ? parseFloat(i.donGia) : defaultGiaNhap);
                const soLuong = parseFloat(i.soLuong) || 1;
                const thanhTien = isZeroPriceItem
                  ? 0
                  : (parseFloat(i.thanhTien) > 0 && parseFloat(i.donGia) > 0
                    ? parseFloat(i.thanhTien)
                    : soLuong * donGia);

                return {
                  inventoryItemId: i.inventoryItemId || null,
                  tenHang: i.tenHang,
                  donVi: i.donVi || null,
                  soLuong,
                  donGia,
                  thanhTien,
                  ghiChu: i.ghiChu || null,
                  sortOrder: index,
                  dinhMucId,
                };
              })
            ),
          },
        }),
        activities: {
          create: {
            loai: 'create',
            ngay: new Date(),
            nguoiThucHien: req.user?.name || req.user?.email || 'Hệ thống',
            ketQua: isReplacementPo
              ? `Đơn bù hàng lỗi ${finalCode || ''} (0 ₫) đã được khởi tạo và tự động chuyển trạng thái Đã đặt hàng (không cần duyệt).`
              : `Đơn mua hàng ${finalCode || ''} đã được khởi tạo.`,
          },
        },
      },
      include: { items: true },
    });

    await syncGiaNhapFromPoItems(prisma, item.items, Boolean(isReplacementPo));

    // Cập nhật tiến độ các mặt hàng gửi bù (Phương án 2) nếu có đính kèm vào đơn PO này
    if (Array.isArray(items) && items.length > 0) {
      const attachedSuppList = items
        .filter((i) => i.supplementaryItemId && Number(i.soLuong) > 0)
        .map((i) => ({ supplementaryItemId: i.supplementaryItemId, qty: Number(i.soLuong) }));
      if (attachedSuppList.length > 0) {
        await attachSupplementaryItemsToPo(item.id, item.code, attachedSuppList).catch((e) =>
          console.warn('⚠️ Lỗi cập nhật SupplierSupplementaryItem khi tạo PO trực tiếp:', e.message)
        );
      }
    }

    res.status(201).json(item);
  } catch (error) {
    console.error('Error POST /api/plan-finance/purchasing:', error);
    res.status(500).json({ error: error.message });
  }
});

// 11. GET /api/plan-finance/purchasing/:id
router.get('/api/plan-finance/purchasing/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const po = await prisma.purchaseOrder.findFirst({
      where: { OR: [{ id }, { code: id }] },
      include: {
        supplier: { select: { id: true, name: true, address: true, phone: true, email: true } },
        carrier: true,
        items: {
          include: {
            inventoryItem: { select: { id: true, code: true, tenHang: true, donVi: true, giaNhap: true, imageUrl: true } },
            dinhMuc: { select: { code: true } },
          },
          orderBy: { sortOrder: 'asc' },
        },
      },
    });
    if (!po) return res.status(404).json({ error: 'Không tìm thấy PO' });

    // Lấy công nợ ĐVVC thực tế từ debt_payables (tái sử dụng kết nối sqliteDb dùng chung)
    if (po.carrier || po.carrierId) {
      const carrName = (po.carrier?.name || '').trim();
      if (carrName) {
        try {
          const liveRow = await new Promise((resolve) => {
            sqliteDb.get(
              `SELECT remaining_amount FROM debt_payables WHERE partner_type = 'transporter' AND (supplier_name = ? OR supplier_name LIKE ? OR code = ?) LIMIT 1`,
              [carrName, `%${carrName}%`, po.carrier?.code || ''],
              (err, row) => resolve(row)
            );
          });
          if (liveRow && liveRow.remaining_amount !== undefined) {
            po.carrierDebt = Number(liveRow.remaining_amount) || 0;
            if (po.carrier) {
              po.carrier.hanMucNo = po.carrierDebt;
            }
          }
        } catch (_) {}
      }
    }

    if (po && (po.trangThai === 'received' || po.trangThai === 'completed')) {
      await markSupplementaryItemsReceivedForPo(po.id, po.code).catch((e) =>
        console.warn('⚠️ Lỗi cập nhật thời gian nhận hàng bù:', e.message)
      );
    }

    res.json(po);
  } catch (error) {
    console.error('Error GET /api/plan-finance/purchasing/:id:', error);
    res.status(500).json({ error: error.message });
  }
});

// 12. PATCH /api/plan-finance/purchasing/:id
router.patch('/api/plan-finance/purchasing/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { trangThai, ghiChu, carrierId, carrierName, shippingFee, shippingDepot, carrierDebt, packageCount, weightKg, volumeM3 } = req.body || {};

    const oldPo = await prisma.purchaseOrder.findUnique({
      where: { id },
      select: { trangThai: true, code: true },
    });
    if (!oldPo) return res.status(404).json({ error: 'Không tìm thấy PO' });

    const dataUpdate = {};
    if (trangThai !== undefined) dataUpdate.trangThai = trangThai;
    if (ghiChu !== undefined) dataUpdate.ghiChu = ghiChu;
    if (shippingFee !== undefined) {
      const num = typeof shippingFee === 'number' ? shippingFee : parseFloat(shippingFee);
      dataUpdate.shippingFee = isNaN(num) ? 0 : Math.max(0, num);
    }
    if (shippingDepot !== undefined) {
      dataUpdate.shippingDepot = typeof shippingDepot === 'string' ? shippingDepot.trim() : null;
    }
    if (carrierDebt !== undefined) {
      const num = typeof carrierDebt === 'number' ? carrierDebt : parseFloat(carrierDebt);
      dataUpdate.carrierDebt = isNaN(num) ? 0 : num;
    }
    if (packageCount !== undefined) {
      const num = typeof packageCount === 'number' ? packageCount : parseInt(packageCount, 10);
      dataUpdate.packageCount = isNaN(num) ? 0 : Math.max(0, num);
    }
    if (weightKg !== undefined) {
      const num = typeof weightKg === 'number' ? weightKg : parseFloat(weightKg);
      dataUpdate.weightKg = isNaN(num) ? 0 : Math.max(0, num);
    }
    if (volumeM3 !== undefined) {
      const num = typeof volumeM3 === 'number' ? volumeM3 : parseFloat(volumeM3);
      dataUpdate.volumeM3 = isNaN(num) ? 0 : Math.max(0, num);
    }

    if (carrierId !== undefined || carrierName !== undefined) {
      let resolvedCarrierId = null;
      if (carrierId) {
        const exists = await prisma.carrier.findUnique({ where: { id: carrierId } }).catch(() => null);
        if (exists) resolvedCarrierId = exists.id;
      }
      const nameToSearch = (carrierName?.trim() || (typeof carrierId === 'string' ? carrierId.trim() : ''));
      if (!resolvedCarrierId && nameToSearch) {
        const found = await prisma.carrier.findFirst({
          where: {
            OR: [{ name: nameToSearch }, { code: nameToSearch }],
          },
        });
        if (found) {
          resolvedCarrierId = found.id;
        } else {
          try {
            const newCarrier = await prisma.carrier.create({
              data: {
                name: nameToSearch,
                address: shippingDepot?.trim() || null,
                hanMucNo: typeof carrierDebt === 'number' ? carrierDebt : 0,
              },
            });
            resolvedCarrierId = newCarrier.id;
          } catch (_) { }
        }
      }
      dataUpdate.carrierId = resolvedCarrierId;
    }

    const po = await prisma.$transaction(async (tx) => {
      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: dataUpdate,
        include: {
          supplier: { select: { id: true, name: true, address: true, phone: true, email: true } },
          carrier: true,
          items: {
            include: {
              inventoryItem: { select: { id: true, code: true, tenHang: true, donVi: true, giaNhap: true, imageUrl: true } },
              dinhMuc: { select: { code: true } },
            },
            orderBy: { sortOrder: 'asc' },
          },
        },
      });

      if (trangThai !== undefined && trangThai !== oldPo.trangThai) {
        const statusLabels = {
          draft: 'Đang tạo đơn',
          pending_approval: 'Chờ duyệt',
          approved: 'Đã duyệt',
          ordered: 'Đã đặt hàng',
          received: 'Đã nhận hàng',
          disputed: 'Đang khiếu nại',
          completed: 'Hoàn thành',
          paused: 'Tạm dừng',
          cancelled: 'Huỷ bỏ',
        };
        const oldLabel = statusLabels[oldPo.trangThai] ?? oldPo.trangThai;
        const newLabel = statusLabels[trangThai] ?? trangThai;

      await tx.purchaseOrderActivity.create({
          data: {
            purchaseOrderId: id,
            loai: 'system',
            ngay: new Date(),
            nguoiThucHien: req.user?.name || req.user?.email || 'Hệ thống',
            ketQua: `Trạng thái đơn hàng thay đổi từ [${oldLabel}] sang [${newLabel}].`,
          },
        });
      }

      return updated;
    });

    // Tự động tạo phiếu kiểm tra IQC khi nhận hàng (idempotent: không tạo trùng nếu PO đã có IQC)
    if (trangThai === 'received' && oldPo.trangThai !== 'received') {
      try {
        const poCode = po.code ?? id;
        const existingIqcs = await prisma.qualityInspection.findMany({
          where: {
            type: 'IQC',
            status: { not: 'Huỷ bỏ' },
            OR: [
              { productName: { contains: poCode } },
              { metadata: { contains: id } },
              { metadata: { contains: poCode } },
            ],
          },
          select: { id: true, code: true },
        });

        if (existingIqcs.length === 0) {
          const supplierName = po.supplier?.name ?? 'Nhà cung cấp';
          const poItemsMeta = (po.items || []).map((item) => ({
            id: item.id,
            productName: item.tenHang,
            inventoryItemId: item.inventoryItem?.id || null,
            model: item.inventoryItem?.code || null,
            quantity: item.soLuong,
            unit: item.donVi,
            bomCode: item.dinhMuc?.code || null,
          }));

          const d = new Date();
          const ts = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
          const qcCount = await prisma.qualityInspection.count({
            where: { code: { startsWith: `QC-${ts}-` } },
          });
          let qcSeq = qcCount + 1;
          let qcCode = `QC-${ts}-${String(qcSeq).padStart(2, '0')}`;
          while (await prisma.qualityInspection.findUnique({ where: { code: qcCode }, select: { id: true } })) {
            qcSeq++;
            qcCode = `QC-${ts}-${String(qcSeq).padStart(2, '0')}`;
          }

          await prisma.qualityInspection.create({
            data: {
              code: qcCode,
              type: 'IQC',
              status: 'Chưa thực hiện',
              productName: `Đơn hàng ${poCode}`,
              requesterName: req.user?.name || req.user?.email || 'Phòng Mua hàng',
              requesterDept: 'Phòng Mua hàng',
              metadata: JSON.stringify({
                purchaseOrderId: id,
                purchaseOrderCode: poCode,
                poNumber: poCode,
                supplierName,
                items: poItemsMeta,
              }),
              executionTime: new Date(),
            },
          });
        }
      } catch (qcErr) {
        console.error('Failed to auto-create IQC inspection:', qcErr);
      }
    }

    // Tự động ghi nhận công nợ vận chuyển cho ĐVVC khi đơn hàng chuyển sang 'received' hoặc khi đã nhận hàng
    const isNowReceived = trangThai === 'received' || (!trangThai && oldPo.trangThai === 'received');
    const finalFee = Math.round(Number(po.shippingFee || shippingFee || 0));
    const finalCarrierId = po.carrierId || carrierId;

    if (isNowReceived && finalFee > 0 && finalCarrierId) {
      try {
        const carr = await prisma.carrier.findUnique({ where: { id: finalCarrierId } });
        const partnerName = carr?.name || carrierName || 'Đơn vị vận chuyển';
        const poCode = po.code || id;
        const refId = `${poCode}-VC`;
        const descText = `Chi phí vận chuyển đơn mua hàng ${poCode}${po.shippingDepot ? ` (Bến bãi: ${po.shippingDepot})` : (carr?.address ? ` (Bến bãi: ${carr.address})` : '')}`;

        const existingDebt = await prisma.debt.findFirst({
          where: {
            type: { in: ['PAYABLE', 'phai-tra'] },
            referenceId: refId,
          },
        });

        if (existingDebt) {
          await prisma.debt.update({
            where: { id: existingDebt.id },
            data: {
              carrierId: finalCarrierId,
              partnerName,
              amount: finalFee,
              description: descText,
              updatedAt: new Date(),
            },
          });
        } else {
          await prisma.debt.create({
            data: {
              type: 'PAYABLE',
              carrierId: finalCarrierId,
              partnerName,
              amount: finalFee,
              paidAmount: 0,
              dueDate: po.ngayNhan || new Date(),
              status: 'UNPAID',
              description: descText,
              referenceId: refId,
            },
          });
        }

        // Cập nhật lại số dư công nợ tích lũy cho Carrier (hanMucNo)
        const allCarrierDebts = await prisma.debt.findMany({
          where: {
            type: { in: ['phai-tra', 'PAYABLE'] },
            carrierId: finalCarrierId,
          },
        });
        const totalCarrierDebt = allCarrierDebts.reduce((sum, d) => {
          const amt = Number(d.amount) || 0;
          const paid = Number(d.paidAmount) || 0;
          return sum + Math.max(0, amt - paid);
        }, 0);

        await prisma.carrier.update({
          where: { id: finalCarrierId },
          data: { hanMucNo: totalCarrierDebt },
        });

        // Đồng bộ tức thời sang hệ thống bảng Kế toán & Công nợ SQLite (debt_payables)
        scheduleAccountingSync(sqliteDb);
      } catch (carrierDebtErr) {
        console.error('Failed to auto-record carrier debt on received PO:', carrierDebtErr);
      }
    }

    if (po && (po.trangThai === 'received' || po.trangThai === 'completed')) {
      await markSupplementaryItemsReceivedForPo(po.id, po.code).catch((e) =>
        console.warn('⚠️ Lỗi cập nhật thời gian nhận hàng bù:', e.message)
      );
    }

    res.json(po);
  } catch (error) {
    console.error('Error PATCH /api/plan-finance/purchasing/:id:', error);
    res.status(500).json({ error: error.message });
  }
});

// 13. PUT /api/plan-finance/purchasing/:id
router.put('/api/plan-finance/purchasing/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { supplierId, ngayNhan, ghiChu, discount, vat, thueVAT, items } = req.body || {};

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Đơn hàng phải có ít nhất 1 mặt hàng' });
    }

    const oldPo = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: { select: { id: true, name: true } },
        items: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!oldPo) return res.status(404).json({ error: 'Không tìm thấy PO' });

    const lockedStatuses = new Set(['received', 'completed', 'hoàn thành']);
    const stockMoveCount = await prisma.stockMovement.count({ where: { purchaseOrderId: id } });
    if (lockedStatuses.has(String(oldPo.trangThai || '').trim().toLowerCase()) || stockMoveCount > 0) {
      return res.status(400).json({
        error: 'Không thể chỉnh sửa đơn mua hàng đã nhận hàng hoặc đã nhập kho.',
      });
    }

    const subTotal = items.reduce((s, i) => s + (Number(i.soLuong) || 0) * (Number(i.donGia) || 0), 0);
    const resolvedDiscount = Math.min(100, Math.max(0, Number(discount ?? oldPo.discount ?? 0) || 0));
    const resolvedVat = Math.min(100, Math.max(0, Number(vat ?? thueVAT ?? oldPo.vat ?? 0) || 0));
    const afterDiscount = Math.round(subTotal * (1 - resolvedDiscount / 100));
    const vatAmount = resolvedVat > 0 ? Math.round((afterDiscount * resolvedVat) / 100) : 0;
    const tongTien = afterDiscount + vatAmount;

    const shouldResetToDraft = oldPo.trangThai === 'pending_approval' || oldPo.trangThai === 'approved';

    const updatedPo = await prisma.$transaction(async (tx) => {
      const existingById = new Map((oldPo.items || []).map((it) => [it.id, it]));
      const keptIds = new Set();

      const resolvedItems = await Promise.all(
        items.map(async (item, idx) => {
          let dinhMucId = null;
          let invItem = null;
          if (item.inventoryItemId) {
            invItem = await tx.inventoryItem.findUnique({
              where: { id: item.inventoryItemId },
              include: { dinhMucs: { orderBy: { createdAt: 'desc' } } },
            });
            if (invItem && invItem.dinhMucs.length > 0) {
              const stdBom =
                invItem.dinhMucs.find((d) => d.code === `DM-${invItem.model}`) || invItem.dinhMucs[0];
              dinhMucId = stdBom.id;
            }
          }
          const defaultGiaNhap = invItem?.giaNhap && invItem.giaNhap > 0 ? invItem.giaNhap : 0;
          const donGia = parseFloat(item.donGia) > 0 ? parseFloat(item.donGia) : defaultGiaNhap;
          const soLuong = parseFloat(item.soLuong) || 1;
          const thanhTien =
            parseFloat(item.thanhTien) > 0 && parseFloat(item.donGia) > 0
              ? parseFloat(item.thanhTien)
              : soLuong * donGia;

          return {
            id: item.id && existingById.has(item.id) ? item.id : null,
            inventoryItemId: item.inventoryItemId || null,
            tenHang: item.tenHang,
            donVi: item.donVi || null,
            soLuong,
            donGia,
            thanhTien,
            ghiChu: item.ghiChu || null,
            sortOrder: idx,
            ngayGiao: item.ngayGiao ? new Date(item.ngayGiao) : null,
            dinhMucId,
          };
        })
      );

      for (const rItem of resolvedItems) {
        if (rItem.id) {
          keptIds.add(rItem.id);
          const { id: itemId, ...updateFields } = rItem;
          await tx.purchaseOrderItem.update({
            where: { id: itemId },
            data: updateFields,
          });
        } else {
          const { id: _ignored, ...createFields } = rItem;
          await tx.purchaseOrderItem.create({
            data: { purchaseOrderId: id, ...createFields },
          });
        }
      }

      const removedIds = (oldPo.items || []).map((it) => it.id).filter((oldId) => !keptIds.has(oldId));
      if (removedIds.length > 0) {
        await tx.purchaseRequestItem.updateMany({
          where: { purchaseOrderItemId: { in: removedIds } },
          data: { trangThaiXuLy: 'cho-xu-ly', purchaseOrderItemId: null },
        });
        await tx.purchaseOrderItem.deleteMany({ where: { id: { in: removedIds } } });
      }

      if (shouldResetToDraft) {
        await tx.approvalRequest.deleteMany({
          where: {
            entityType: 'purchase_order',
            status: 'pending',
            OR: [{ entityId: id }, ...(oldPo.code ? [{ entityCode: oldPo.code }] : [])],
          },
        }).catch(() => null);
        // Nếu đơn đã duyệt rồi bị chỉnh sửa quay về nháp -> dọn công nợ chưa thanh toán của PO này
        if (oldPo.trangThai === 'approved' && oldPo.code) {
          await tx.debt.deleteMany({
            where: {
              referenceId: { in: [oldPo.code, `${oldPo.code}-VC`] },
              paidAmount: { lte: 0 },
            },
          }).catch(() => null);
        }
      }

      const po = await tx.purchaseOrder.update({
        where: { id },
        data: {
          supplierId: supplierId || null,
          ngayNhan: ngayNhan ? new Date(ngayNhan) : null,
          ghiChu: ghiChu || null,
          discount: resolvedDiscount,
          vat: resolvedVat,
          tongTien,
          ...(shouldResetToDraft ? { trangThai: 'draft' } : {}),
        },
        include: {
          supplier: { select: { id: true, name: true, address: true, phone: true, email: true } },
          carrier: true,
          items: {
            include: {
              inventoryItem: { select: { id: true, code: true, tenHang: true, donVi: true, giaNhap: true, imageUrl: true } },
              dinhMuc: { select: { code: true } },
            },
            orderBy: { sortOrder: 'asc' },
          },
        },
      });

      await tx.purchaseOrderActivity.create({
        data: {
          purchaseOrderId: id,
          loai: 'update',
          ngay: new Date(),
          nguoiThucHien: req.user?.name || req.user?.email || 'Hệ thống',
          ketQua: `Cập nhật đơn hàng: Tổng tiền: từ ${(oldPo.tongTien || 0).toLocaleString('vi-VN')} ₫ thành ${tongTien.toLocaleString('vi-VN')} ₫${resolvedVat > 0 ? ` (VAT ${resolvedVat}%)` : ''}`,
        },
      });

      return po;
    });

    await syncGiaNhapFromPoItems(prisma, updatedPo.items, tongTien <= 0);
    if (shouldResetToDraft && oldPo.trangThai === 'approved') {
      if (oldPo.code) {
        await new Promise((resolve) =>
          sqliteDb.run(
            `DELETE FROM payment_orders WHERE (ref_id = ? OR ref_code = ?) AND status != 'completed'`,
            [id, oldPo.code],
            () => resolve()
          )
        );
      }
      scheduleAccountingSync(sqliteDb);
    }

    res.json(updatedPo);
  } catch (error) {
    console.error('Error PUT /api/plan-finance/purchasing/:id:', error);
    res.status(500).json({ error: error.message });
  }
});

// 14. DELETE /api/plan-finance/purchasing/:id
router.delete('/api/plan-finance/purchasing/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const poToDelete = await prisma.purchaseOrder.findUnique({ where: { id } });
    if (!poToDelete) return res.status(404).json({ error: 'Không tìm thấy đơn mua hàng' });

    const poCode = poToDelete.code || id;
    const statusLower = String(poToDelete.trangThai || '').trim().toLowerCase();

    // 1. Chặn xóa đơn đã nhận hàng / hoàn thành / đã nhập kho / đã chi tiền thực tế
    if (statusLower === 'received' || statusLower === 'completed' || statusLower === 'hoàn thành') {
      return res.status(400).json({
        error: `Không thể xóa đơn mua hàng ${poCode} vì đơn đã ở trạng thái "${statusLower === 'received' ? 'Đã nhận hàng' : 'Hoàn thành'}".`,
      });
    }

    const stockMovementCount = await prisma.stockMovement.count({
      where: { purchaseOrderId: id },
    });
    if (stockMovementCount > 0) {
      return res.status(400).json({
        error: `Không thể xóa đơn mua hàng ${poCode} vì đã phát sinh ${stockMovementCount} phiếu nhập kho liên kết.`,
      });
    }

    const completedPaymentOrder = await new Promise((resolve) => {
      sqliteDb.get(
        `SELECT order_code FROM payment_orders WHERE (ref_id = ? OR ref_code = ?) AND status = 'completed' LIMIT 1`,
        [id, poCode],
        (_err, row) => resolve(row || null)
      );
    });
    if (completedPaymentOrder || (Number(poToDelete.daThanhToan) || 0) > 0) {
      return res.status(400).json({
        error: `Không thể xóa đơn mua hàng ${poCode} vì đã phát sinh giải ngân thanh toán (${completedPaymentOrder?.order_code || 'đã thanh toán'}).`,
      });
    }

    // 2. Hoàn tác hàng gửi bù nếu có đính kèm
    await rollbackSupplementaryItemsForPo(id, poToDelete?.code).catch((e) =>
      console.warn('⚠️ Lỗi hoàn tác hàng gửi bù khi xóa PO:', e.message)
    );

    // 3. Xóa PO cùng toàn bộ công nợ, hồ sơ trình duyệt & khôi phục Đề xuất mua hàng
    await prisma.$transaction(async (tx) => {
      const poItems = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId: id },
        select: { id: true },
      });
      const poItemIds = poItems.map((i) => i.id);

      if (poItemIds.length > 0) {
        const affectedPrItems = await tx.purchaseRequestItem.findMany({
          where: { purchaseOrderItemId: { in: poItemIds } },
          select: { purchaseRequestId: true },
        });
        const prIds = [...new Set(affectedPrItems.map((i) => i.purchaseRequestId))];

        await tx.purchaseRequestItem.updateMany({
          where: { purchaseOrderItemId: { in: poItemIds } },
          data: { trangThaiXuLy: 'cho-xu-ly', purchaseOrderItemId: null },
        });

        for (const prId of prIds) {
          if (prId) {
            const remainItems = await tx.purchaseRequestItem.findMany({
              where: { purchaseRequestId: prId },
              select: { trangThaiXuLy: true },
            });
            const allPending = remainItems.every((r) => r.trangThaiXuLy === 'cho-xu-ly');
            await tx.purchaseRequest.update({
              where: { id: prId },
              data: { trangThai: allPending ? 'chua-xu-ly' : 'dang-xu-ly' },
            });
          }
        }
      }

      // Xóa hồ sơ trình duyệt liên quan
      await tx.approvalRequest.deleteMany({
        where: {
          entityType: 'purchase_order',
          OR: [{ entityId: id }, ...(poToDelete.code ? [{ entityCode: poToDelete.code }] : [])],
        },
      });

      // Xóa công nợ phải trả NCC và ĐVVC phát sinh từ PO này
      const debtRefIds = [id];
      if (poToDelete.code) {
        debtRefIds.push(poToDelete.code, `${poToDelete.code}-VC`);
      }
      await tx.debt.deleteMany({
        where: {
          type: { in: ['phai-tra', 'PAYABLE'] },
          referenceId: { in: debtRefIds },
        },
      });

      // Cập nhật lại hạn mức nợ ĐVVC nếu PO có gán ĐVVC
      if (poToDelete.carrierId) {
        const remainCarrierDebts = await tx.debt.findMany({
          where: {
            type: { in: ['phai-tra', 'PAYABLE'] },
            carrierId: poToDelete.carrierId,
          },
          select: { amount: true, paidAmount: true },
        });
        const totalCarrierDebt = remainCarrierDebts.reduce(
          (sum, d) => sum + Math.max(0, (Number(d.amount) || 0) - (Number(d.paidAmount) || 0)),
          0
        );
        await tx.carrier.update({
          where: { id: poToDelete.carrierId },
          data: { hanMucNo: totalCarrierDebt },
        }).catch(() => null);
      }

      await tx.purchaseOrder.delete({ where: { id } });
    });

    // 4. Dọn sạch lệnh chi chờ xử lý (pending) & bản sao snapshot công nợ của PO đã xóa
    await Promise.all([
      new Promise((resolve) =>
        sqliteDb.run(
          `DELETE FROM payment_orders WHERE (ref_id = ? OR ref_code = ?) AND status != 'completed'`,
          [id, poCode],
          () => resolve()
        )
      ),
      new Promise((resolve) =>
        sqliteDb.run(
          `DELETE FROM debt_order_snapshots WHERE order_code = ? OR order_id = ?`,
          [poCode, id],
          () => resolve()
        )
      ),
    ]);

    // 5. Đồng bộ tức thời bảng công nợ phải trả (debt_payables) & Sổ nhật ký chung
    scheduleAccountingSync(sqliteDb);

    res.json({ success: true });
  } catch (error) {
    console.error('Error DELETE /api/plan-finance/purchasing/:id:', error);
    res.status(500).json({ error: error.message });
  }
});

// 15. GET & POST & PATCH & DELETE /api/plan-finance/purchasing/:id/activities
router.get('/api/plan-finance/purchasing/:id/activities', async (req, res) => {
  try {
    const { id } = req.params;
    const rows = await prisma.purchaseOrderActivity.findMany({
      where: { purchaseOrderId: id },
      orderBy: { ngay: 'asc' },
    });
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/plan-finance/purchasing/:id/activities', async (req, res) => {
  try {
    const { id } = req.params;
    const { loai, ngay, nguoiThucHien, ketQua } = req.body || {};
    if (!nguoiThucHien || !ketQua) {
      return res.status(400).json({ error: 'Thiếu thông tin bắt buộc' });
    }
    const row = await prisma.purchaseOrderActivity.create({
      data: {
        purchaseOrderId: id,
        loai: loai ?? 'system',
        ngay: ngay ? new Date(ngay) : new Date(),
        nguoiThucHien,
        ketQua,
      },
    });
    res.status(201).json(row);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 16. GET & POST /api/plan-finance/suppliers
router.get('/api/plan-finance/suppliers', async (req, res) => {
  try {
    const id = String(req.query.id || '').trim();
    if (id) {
      const supplier = await prisma.supplier.findUnique({
        where: { id },
        include: { categories: { include: { category: true } } },
      });
      return res.json({
        total: supplier ? 1 : 0,
        supplier,
        items: supplier ? [supplier] : [],
      });
    }

    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10));
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '15'), 10)));
    const search = String(req.query.search || '').trim();
    const trangThai = String(req.query.trangThai || '').trim();
    const categoryId = String(req.query.categoryId || '').trim();
    const categoryIds = String(req.query.categoryIds || '').trim();

    const categoryIdList = categoryIds ? categoryIds.split(',') : categoryId ? [categoryId] : [];

    const where = {
      ...(search && {
        OR: [
          { name: { contains: search } },
          { contactName: { contains: search } },
          { phone: { contains: search } },
          { code: { contains: search } },
          { address: { contains: search } },
        ],
      }),
      ...(trangThai && { trangThai }),
    };

    if (categoryIdList.length > 0) {
      where.categories = { some: { categoryId: { in: categoryIdList } } };
    }

    const [total, items] = await Promise.all([
      prisma.supplier.count({ where }),
      prisma.supplier.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          code: true,
          name: true,
          contactName: true,
          xungHo: true,
          phone: true,
          email: true,
          address: true,
          taxCode: true,
          website: true,
          hanMucNo: true,
          danhGia: true,
          ghiChu: true,
          trangThai: true,
          createdAt: true,
          categories: { select: { categoryId: true, category: { select: { id: true, name: true } } } },
        },
      }),
    ]);

    res.json({ items, total, page, totalPages: Math.max(1, Math.ceil(total / limit)) });
  } catch (error) {
    console.error('Error GET /api/plan-finance/suppliers:', error);
    res.json({ items: [], total: 0, page: 1, totalPages: 1 });
  }
});

router.post('/api/plan-finance/suppliers', async (req, res) => {
  try {
    const { name, taxCode, address, phone, email, website, contactName, xungHo, hanMucNo, categoryIds, trangThai, ghiChu } = req.body || {};
    if (!name?.trim()) {
      return res.status(400).json({ error: 'Tên nhà cung cấp không được để trống' });
    }

    const prefix = 'NCC';
    const d = new Date();
    const dateStr = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    let generatedCode = req.body.code?.trim();
    if (!generatedCode) {
      const countToday = await prisma.supplier.count({
        where: { code: { startsWith: `${prefix}-${dateStr}` } },
      });
      generatedCode = `${prefix}-${dateStr}-${String(countToday + 1).padStart(3, '0')}`;
    }

    const item = await prisma.supplier.create({
      data: {
        name: name.trim(),
        code: generatedCode,
        taxCode: taxCode || null,
        address: address || null,
        phone: phone || null,
        email: email || null,
        website: website || null,
        contactName: contactName || null,
        xungHo: xungHo || 'Anh',
        ghiChu: ghiChu || '',
        hanMucNo: Number(hanMucNo) || 0,
        trangThai: trangThai || 'active',
        categories:
          Array.isArray(categoryIds) && categoryIds.length > 0
            ? { create: categoryIds.map((cid) => ({ categoryId: cid })) }
            : undefined,
      },
      include: { categories: { include: { category: true } } },
    });

    res.status(201).json(item);
  } catch (error) {
    console.error('Error POST /api/plan-finance/suppliers:', error);
    res.status(500).json({ error: error.message });
  }
});

// 17. GET & PATCH & DELETE /api/plan-finance/suppliers/:id
router.get('/api/plan-finance/suppliers/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [supplier, orders] = await Promise.all([
      prisma.supplier.findUnique({
        where: { id },
        include: { categories: { include: { category: true } } },
      }),
      prisma.purchaseOrder.findMany({
        where: { supplierId: id },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          code: true,
          ngayDat: true,
          trangThai: true,
          tongTien: true,
          daThanhToan: true,
        },
      }),
    ]);
    if (!supplier) return res.status(404).json({ error: 'Not found' });

    const congNoHienTai = orders
      .filter((o) => o.trangThai !== 'cancelled')
      .reduce((sum, o) => sum + Math.max(0, (o.tongTien || 0) - (o.daThanhToan || 0)), 0);

    res.json({ supplier, orders, congNoHienTai });
  } catch (error) {
    console.error('Error GET /api/plan-finance/suppliers/:id:', error);
    res.status(500).json({ error: error.message });
  }
});

router.patch('/api/plan-finance/suppliers/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { categoryIds, ...rest } = req.body || {};

    const data = {};
    if (rest.name !== undefined) data.name = rest.name;
    if (rest.address !== undefined) data.address = rest.address || null;
    if (rest.contactName !== undefined) data.contactName = rest.contactName || null;
    if (rest.xungHo !== undefined) data.xungHo = rest.xungHo || null;
    if (rest.phone !== undefined) data.phone = rest.phone || null;
    if (rest.email !== undefined) data.email = rest.email || null;
    if (rest.taxCode !== undefined) data.taxCode = rest.taxCode || null;
    if (rest.website !== undefined) data.website = rest.website || null;
    if (rest.hanMucNo !== undefined) data.hanMucNo = Number(rest.hanMucNo) || 0;
    if (rest.danhGia !== undefined) data.danhGia = Number(rest.danhGia) || 0;
    if (rest.ghiChu !== undefined) data.ghiChu = rest.ghiChu || null;
    if (rest.trangThai !== undefined) data.trangThai = rest.trangThai;

    if (Array.isArray(categoryIds)) {
      await prisma.supplierCategory.deleteMany({ where: { supplierId: id } });
      if (categoryIds.length > 0) {
        await prisma.supplierCategory.createMany({
          data: categoryIds.map((cid) => ({ supplierId: id, categoryId: cid })),
        });
      }
    }

    const supplier = await prisma.supplier.update({
      where: { id },
      data,
      include: { categories: { include: { category: true } } },
    });

    res.json(supplier);
  } catch (error) {
    console.error('Error PATCH /api/plan-finance/suppliers/:id:', error);
    res.status(500).json({ error: error.message });
  }
});

router.delete('/api/plan-finance/suppliers/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await prisma.supplier.delete({ where: { id } });
    res.json({ ok: true });
  } catch (error) {
    console.error('Error DELETE /api/plan-finance/suppliers/:id:', error);
    res.status(500).json({ error: error.message });
  }
});

// 18. GET & POST /api/plan-finance/carriers
router.get('/api/plan-finance/carriers', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10));
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '15'), 10)));
    const search = String(req.query.search || '').trim();
    const trangThai = String(req.query.trangThai || '').trim();
    const serviceType = String(req.query.serviceType || '').trim();

    const where = {
      ...(trangThai && { trangThai }),
      ...(serviceType && { serviceType }),
      ...(search && {
        OR: [
          { name: { contains: search } },
          { code: { contains: search } },
          { contactName: { contains: search } },
          { phone: { contains: search } },
          { address: { contains: search } },
          { transactionAddress: { contains: search } },
        ],
      }),
    };

    const [total, items] = await Promise.all([
      prisma.carrier.count({ where }),
      prisma.carrier.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    // Lấy công nợ thực tế từ debt_payables
    let enrichedItems = items;
    try {
      const dbPath = path.join(__dirname, 'prisma', 'dev.db');
      const sqliteConn = new sqlite3.Database(dbPath);
      const payables = await new Promise((resolve) => {
        sqliteConn.all(
          `SELECT supplier_name, remaining_amount, code FROM debt_payables WHERE partner_type = 'transporter'`,
          (err, rows) => resolve(rows || [])
        );
      });
      sqliteConn.close();

      const debtByName = new Map();
      payables.forEach((p) => {
        if (p.supplier_name) {
          debtByName.set(p.supplier_name.trim().toLowerCase(), Number(p.remaining_amount) || 0);
        }
      });

      enrichedItems = items.map((c) => {
        const liveDebt = debtByName.get((c.name || '').trim().toLowerCase());
        return {
          ...c,
          hanMucNo: liveDebt !== undefined ? liveDebt : (c.hanMucNo ?? 0),
        };
      });
    } catch (_) {}

    res.json({
      items: enrichedItems,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (error) {
    console.error('Error GET /api/plan-finance/carriers:', error);
    res.json({ items: [], total: 0, page: 1, totalPages: 1 });
  }
});

router.post('/api/plan-finance/carriers', async (req, res) => {
  try {
    const {
      name,
      serviceType,
      contactName,
      contactRole,
      phone,
      email,
      website,
      transactionAddress,
      address,
      routes,
      hanMucNo,
      danhGia,
      trangThai,
      ghiChu,
    } = req.body || {};

    if (!name?.trim()) {
      return res.status(400).json({ error: 'Tên đơn vị vận chuyển không được để trống' });
    }

    let finalCode = req.body.code?.trim();
    if (!finalCode) {
      const today = new Date();
      const dateStr = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;
      const prefix = `VCH-${dateStr}-`;
      const countToday = await prisma.carrier.count({
        where: { code: { startsWith: prefix } },
      });
      finalCode = `${prefix}${String(countToday + 1).padStart(3, '0')}`;
    }

    const carrier = await prisma.carrier.create({
      data: {
        code: finalCode,
        name: name.trim(),
        serviceType: serviceType?.trim() || 'Chuyển phát nhanh',
        contactName: contactName?.trim() || null,
        contactRole: contactRole?.trim() || null,
        phone: phone?.trim() || null,
        email: email?.trim() || null,
        website: website?.trim() || null,
        transactionAddress: transactionAddress?.trim() || null,
        address: address?.trim() || null,
        routes: routes?.trim() || null,
        hanMucNo: typeof hanMucNo === 'number' ? hanMucNo : parseFloat(hanMucNo) || 0,
        danhGia: typeof danhGia === 'number' ? danhGia : parseInt(danhGia, 10) || 5,
        trangThai: trangThai || 'active',
        ghiChu: ghiChu?.trim() || null,
      },
    });

    res.status(201).json(carrier);
  } catch (error) {
    console.error('Error POST /api/plan-finance/carriers:', error);
    res.status(500).json({ error: error.message });
  }
});

// 19. GET & PATCH & DELETE /api/plan-finance/carriers/:id
router.get('/api/plan-finance/carriers/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const carrier = await prisma.carrier.findUnique({ where: { id } });
    if (!carrier) return res.status(404).json({ error: 'Không tìm thấy đơn vị vận chuyển' });
    res.json({ carrier });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.patch('/api/plan-finance/carriers/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const data = {};
    if (body.name !== undefined) data.name = body.name.trim();
    if (body.code !== undefined) data.code = body.code?.trim() || null;
    if (body.serviceType !== undefined) data.serviceType = body.serviceType;
    if (body.contactName !== undefined) data.contactName = body.contactName?.trim() || null;
    if (body.contactRole !== undefined) data.contactRole = body.contactRole?.trim() || null;
    if (body.phone !== undefined) data.phone = body.phone?.trim() || null;
    if (body.email !== undefined) data.email = body.email?.trim() || null;
    if (body.website !== undefined) data.website = body.website?.trim() || null;
    if (body.transactionAddress !== undefined) data.transactionAddress = body.transactionAddress?.trim() || null;
    if (body.address !== undefined) data.address = body.address?.trim() || null;
    if (body.routes !== undefined) data.routes = body.routes?.trim() || null;
    if (body.hanMucNo !== undefined) data.hanMucNo = typeof body.hanMucNo === 'number' ? body.hanMucNo : parseFloat(body.hanMucNo) || 0;
    if (body.danhGia !== undefined) data.danhGia = typeof body.danhGia === 'number' ? body.danhGia : parseInt(body.danhGia, 10) || 5;
    if (body.trangThai !== undefined) data.trangThai = body.trangThai;
    if (body.ghiChu !== undefined) data.ghiChu = body.ghiChu?.trim() || null;

    const carrier = await prisma.carrier.update({ where: { id }, data });
    res.json(carrier);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/api/plan-finance/carriers/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await prisma.carrier.delete({ where: { id } });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

  return router;
}

export default createPurchaseRouter;
