# AGENTS.MD - Hướng dẫn và Quy tắc Dự án Seajong

## Quy tắc thiết kế Component PageTitle (PageHeader)

> [!CRITICAL]
> **KHÔNG ĐƯỢC THÊM CÁC NỘI DUNG KHÁC VÀO COMPONENT `PageTitle` (`PageHeader`)!**

1. **Phạm vi duy nhất của `PageTitle` (`PageHeader`)**:
   - Icon phòng ban / tính năng.
   - Tiêu đề trang (`title`).
   - Badge nhận diện (nếu có).
   - Mô tả ngắn của trang (`description`).
   - Đồng hồ điện tử thời gian thực (Giờ:Phút:Giây & Ngày tháng năm).

2. **Cấm tuyệt đối**:
   - **TUYỆT ĐỐI KHÔNG CÓ NÚT BẤM** trong `PageTitle`: Không nút Quay về, không nút "Về Tổng quan", không nút Thêm mới/Xuất Excel hay bất kỳ nút con `{children}` nào.
   - Không được thêm bảng dữ liệu, ô tìm kiếm, thanh ticker, nút hành động bảng, hay các nội dung nghiệp vụ khác vào bên trong `PageTitle`.
   - Các công cụ thao tác bảng (Tìm kiếm, Bộ lọc, Nút Thêm mới, Xuất Excel, Menu 3 chấm) phải đặt trong component **`TableToolbar`** bên trong thẻ card chính của **`StandardPage`** hoặc **`StepPage`**.

3. **Cấu trúc Component Bảng Chuẩn**:
   - Dùng **`StandardPage`** (khoảng đệm ngoài cố định 8px, card bo góc `rounded-xl`).
   - Dùng **`TableToolbar`** (từ `client-skydoor`, padding 8px).
   - Dùng **`FullWidthTable`** (sticky header, chống giật nháy loading).
   - Dùng **`Pagination`** (phân trang chuẩn enterprise).

4. **Quy tắc thiết kế Form / Offcanvas / Modal**:
   - **Kích thước Offcanvas chuẩn toàn dự án**: Tất cả các component `Offcanvas` bắt buộc phải có chiều rộng cố định là **`400px`** (`width="400px"`). Không được tùy tiện dùng các kích thước khác.
   - **KHÔNG hiển thị các đoạn ghi chú / giải thích dài dòng** (ví dụ: các hộp văn bản `⛔ Đã khóa nút...`, `✅ Hợp lệ trong định mức...`, `Lưu ý: ...`) bên trong Form, Offcanvas hoặc Modal. Chỉ hiển thị các trường dữ liệu và chỉ số kiểm soát ngắn gọn, trực quan.

## Quy tắc đọc kho tài liệu chuẩn `brain/` trước khi triển khai công việc

> [!IMPORTANT]
> **BẮT BUỘC ĐỌC VÀ ĐỐI CHIẾU TÀI LIỆU TRONG THƯ MỤC `brain/` TRƯỚC KHI THIẾT KẾ, LẬP TRÌNH HOẶC THẨM ĐỊNH!**

1. **Phạm vi áp dụng**:
   - Mọi công việc liên quan đến **Tài chính – Kế toán – Thuế – Hóa đơn – Lương/TNCN** phải đọc trước [`brain/README.md`](brain/README.md) và đối chiếu trực tiếp các văn bản trong `brain/05_Tai_chinh_Ke_toan_Thue/` (đặc biệt là `cam_nang_ke_toan_thue_2026.md`, TT 99/2025/TT-BTC, NĐ 181/2025/NĐ-CP, NĐ 320/2025/NĐ-CP, TT 32/2025/TT-BTC, NĐ 70/2025/NĐ-CP, Luật TNCN 109/2025/QH15, NQ 110/2025/UBTVQH15, NQ 198/2025/QH15, TT 80/2021/TT-BTC, TT 40/2025/TT-BTC, TT 45/2013/TT-BTC).
   - Mọi công việc liên quan đến **Hợp đồng & Pháp chế** phải đọc và đối chiếu tài liệu trong `brain/06_Hop_dong_Phap_che/`.
   - Các văn bản pháp quy/quy chuẩn/tiêu chuẩn kỹ thuật khác (nếu liên quan) tra cứu tại `brain/01_Phap_ly/`, `brain/02_QCVN/`, `brain/03_TCVN/`, `brain/04_Du_toan_Xay_dung/`.

2. **Nguyên tắc tuân thủ**:
   - Tuyệt đối không tự suy đoán hệ thống tài khoản, thuế suất, ngưỡng khấu trừ GTGT (`5 triệu` từ 01/07/2025), mức giảm trừ gia cảnh (`15,5 triệu` và `6,2 triệu` + biểu 5 bậc từ 2026), lệ phí môn bài (chấm dứt từ 01/01/2026), quy định hóa đơn chứng từ hay căn cứ pháp lý trái với tài liệu hiện hành trong `brain/`.

## Quy tắc Cơ sở dữ liệu (1 Nguồn Chân Lý, Mã Định Danh ID & Versioned Migration)

> [!CRITICAL]
> **CHỈ DÙNG 1 NGUỒN CHÂN LÝ DUY NHẤT — CẤM ĐẺ BẢNG NGOÀI `prisma/schema.prisma` VÀ CẤM ĐOÁN TÊN / ĐOÁN CHỮ!**

1. **Một Schema duy nhất (`prisma/schema.prisma`)**:
   - Mọi bảng dữ liệu mới bắt buộc phải khai báo trong `prisma/schema.prisma` (dùng `@@map` nếu cần giữ tên `snake_case`). **Cấm tuyệt đối** viết `CREATE TABLE IF NOT EXISTS` rải rác ngoài `schema.prisma` tạo bảng song sinh.
   - Mọi thay đổi cấu trúc trên DB đang chạy (thêm cột, index, view, chuẩn hóa dữ liệu) phải đóng gói vào **Versioned Migration** trong `scripts/migrate_db_schema.mjs` (idempotent, tự động chạy có backup & Auto-Rollback khi `./scripts/update.sh`).

2. **Truy xuất & Liên kết theo Mã định danh (`ID-First`)**:
   - Mọi thao tác liên kết giữa các bảng (JOIN, lưu công nợ, hạch toán Sổ cái, phê duyệt, lệnh chi, QC/hàng lỗi) **bắt buộc dùng mã định danh (`id` / khóa ngoại)** như `customerId`, `supplierId`, `carrierId`, `saleOrderId`, `purchaseOrderId`, `employeeId`, `inventoryItemId`.
   - **Cấm tuyệt đối** ghép nối dữ liệu giữa các bảng bằng tên mờ (`WHERE name = ? COLLATE NOCASE`), cấm đoán loại nghiệp vụ từ chuỗi diễn giải tiếng Việt (`note.includes('ứng trước')`) hoặc cắt ghép tiền tố mã chứng từ (`code.replace('DBH-', 'LSX-')`).
   - Ô tìm kiếm trên giao diện người dùng (Search UI) vẫn hỗ trợ tìm theo tên/mã/SĐT bình thường, nhưng ngay khi chọn xong phải truyền và lưu `id` định danh.

3. **Cổng kiểm thử bắt buộc**:
   - Mọi thay đổi backend/DB phải vượt qua `node scripts/verify_system.mjs` (đủ cả 4 lớp: Cú pháp & Import, Bất biến Kế toán & Kho, Chuẩn pháp lý 2026 `brain/`, và Kiểm tra Tĩnh Tham chiếu Router + Cột SQL) trước khi commit hoặc deploy.
