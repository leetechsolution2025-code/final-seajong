/**
 * Khởi tạo bảng ProductionOrder / ProductionOrderItem và di chuyển an toàn
 * các lệnh sản xuất nội bộ (LSX-...) từ SaleOrder sang ProductionOrder,
 * bảo toàn nguyên vẹn ID, items, LogisticsTicket và lịch sử liên quan.
 */
export async function ensureAndMigrateProductionOrders(prisma) {
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "ProductionOrder" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "code" TEXT UNIQUE,
        "ngayDat" DATETIME,
        "ngayGiao" DATETIME,
        "ngayHoanThanhSanXuat" DATETIME,
        "ngayYeuCauQC" DATETIME,
        "trangThai" TEXT NOT NULL DEFAULT 'pending',
        "trangThaiKho" TEXT NOT NULL DEFAULT 'in_stock',
        "ghiChu" TEXT,
        "nguoiPhuTrach" TEXT,
        "orderSource" TEXT DEFAULT 'system',
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "ProductionOrder_trangThai_idx" ON "ProductionOrder"("trangThai")`
    );

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "ProductionOrderItem" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "productionOrderId" TEXT NOT NULL,
        "inventoryItemId" TEXT,
        "donViTinh" TEXT DEFAULT 'Bộ',
        "tenHang" TEXT NOT NULL,
        "soLuong" REAL NOT NULL DEFAULT 1,
        "dinhMucId" TEXT,
        "ghiChu" TEXT,
        CONSTRAINT "ProductionOrderItem_productionOrderId_fkey" FOREIGN KEY ("productionOrderId") REFERENCES "ProductionOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT "ProductionOrderItem_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
        CONSTRAINT "ProductionOrderItem_dinhMucId_fkey" FOREIGN KEY ("dinhMucId") REFERENCES "DinhMuc" ("id") ON DELETE SET NULL ON UPDATE CASCADE
      )
    `);
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "ProductionOrderItem_productionOrderId_idx" ON "ProductionOrderItem"("productionOrderId")`
    );
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "ProductionOrderItem_inventoryItemId_idx" ON "ProductionOrderItem"("inventoryItemId")`
    );
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "ProductionOrderItem_dinhMucId_idx" ON "ProductionOrderItem"("dinhMucId")`
    );

    await prisma
      .$executeRawUnsafe(`ALTER TABLE "LogisticsTicket" ADD COLUMN "productionOrderId" TEXT`)
      .catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "LogisticsTicket_productionOrderId_idx" ON "LogisticsTicket"("productionOrderId")`
    );

    const legacyLsxOrders = await prisma.saleOrder.findMany({
      where: {
        code: { startsWith: 'LSX-' },
        customerId: null,
      },
      include: {
        saleOrderItems: true,
        incidents: { select: { id: true } },
      },
    });

    if (legacyLsxOrders.length === 0) return;

    let migratedCount = 0;
    for (const so of legacyLsxOrders) {
      await prisma.$transaction(async (tx) => {
        const existingPo = await tx.productionOrder.findUnique({ where: { id: so.id } });
        if (!existingPo) {
          await tx.productionOrder.create({
            data: {
              id: so.id,
              code: so.code,
              ngayDat: so.ngayDat,
              ngayGiao: so.ngayGiao,
              ngayHoanThanhSanXuat: so.ngayHoanThanhSanXuat,
              ngayYeuCauQC: so.ngayYeuCauQC,
              trangThai: so.trangThai || 'pending',
              trangThaiKho: so.trangThaiKho || 'in_stock',
              ghiChu: so.ghiChu,
              nguoiPhuTrach: so.nguoiPhuTrach,
              orderSource: so.orderSource || 'system',
              createdAt: so.createdAt,
              updatedAt: so.updatedAt,
              items: {
                create: (so.saleOrderItems || []).map((it) => ({
                  id: it.id,
                  inventoryItemId: it.inventoryItemId || null,
                  donViTinh: it.donViTinh || 'Bộ',
                  tenHang: it.tenHang,
                  soLuong: it.soLuong ?? 1,
                  dinhMucId: it.dinhMucId || null,
                  ghiChu: it.ghiChu || null,
                })),
              },
            },
          });
        }

        // Chuyển liên kết LogisticsTicket từ saleOrderId sang productionOrderId
        await tx.logisticsTicket.updateMany({
          where: { saleOrderId: so.id },
          data: {
            productionOrderId: so.id,
            saleOrderId: null,
          },
        });

        // Chỉ xoá bản ghi SaleOrder cũ khi đã xác minh ProductionOrder tồn tại và không có ProductionIncident ràng buộc FK
        const verifiedPo = await tx.productionOrder.findUnique({ where: { id: so.id } });
        if (verifiedPo && (!so.incidents || so.incidents.length === 0)) {
          await tx.saleOrder.delete({ where: { id: so.id } });
          migratedCount++;
        }
      });
    }

    if (migratedCount > 0) {
      console.log(`✓ [ProductionOrderMigration] Đã chuyển an toàn ${migratedCount} lệnh sản xuất (LSX-) từ SaleOrder sang ProductionOrder.`);
    }
  } catch (err) {
    console.warn('⚠️ [ProductionOrderMigration] Lỗi di chuyển dữ liệu:', err?.message || err);
  }
}
