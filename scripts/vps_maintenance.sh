#!/usr/bin/env bash
# ==============================================================================
# BẢO TRÌ ĐỊNH KỲ DATABASE & HỆ THỐNG (CHẠY CRON 03:00 SÁNG HÀNG NGÀY)
#   0 3 * * * /root/final-seajong/scripts/vps_maintenance.sh >> /root/final-seajong/backups/maintenance.log 2>&1
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
DB_PATH="${APP_DIR}/prisma/dev.db"
NOTIF_RETENTION_DAYS="${NOTIF_RETENTION_DAYS:-90}"

echo "======================================================================"
echo "[INFO] $(date '+%Y-%m-%d %H:%M:%S') Bắt đầu bảo trì định kỳ Seajong ERP"

# 1. Sao lưu DB an toàn có nén gzip + xoay vòng
bash "${SCRIPT_DIR}/backup_db.sh"

# 2. Dọn thông báo đã đọc quá NOTIF_RETENTION_DAYS ngày (hỗ trợ cả epoch ms của Prisma và chuỗi ISO) & tối ưu thống kê index
if [ -f "${DB_PATH}" ]; then
  CUTOFF_MS="$(( ($(date +%s) - NOTIF_RETENTION_DAYS * 86400) * 1000 ))"
  PRUNED="$(sqlite3 "${DB_PATH}" "
    PRAGMA busy_timeout = 10000;
    BEGIN IMMEDIATE;
    DELETE FROM NotificationRecipient
      WHERE isRead = 1
        AND readAt IS NOT NULL
        AND (
          (typeof(readAt) IN ('integer', 'real') AND readAt < ${CUTOFF_MS})
          OR (typeof(readAt) = 'text' AND datetime(readAt) < datetime('now', '-${NOTIF_RETENTION_DAYS} days'))
        );
    SELECT changes();
    DELETE FROM Notification
      WHERE (
          (typeof(createdAt) IN ('integer', 'real') AND createdAt < ${CUTOFF_MS})
          OR (typeof(createdAt) = 'text' AND datetime(createdAt) < datetime('now', '-${NOTIF_RETENTION_DAYS} days'))
        )
        AND id NOT IN (SELECT DISTINCT notificationId FROM NotificationRecipient);
    COMMIT;
    PRAGMA optimize;
  " | head -n 1)"
  echo "[OK] Đã dọn ${PRUNED:-0} bản ghi NotificationRecipient đã đọc quá ${NOTIF_RETENTION_DAYS} ngày & chạy PRAGMA optimize."
fi

# 3. Kiểm tra dung lượng ổ đĩa
DISK_USE="$(df -h / | awk 'NR==2 {print $5}')"
echo "[INFO] Dung lượng ổ đĩa hiện tại: ${DISK_USE}"
echo "======================================================================"
