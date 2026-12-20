# Cẩm nang Chuẩn hóa Nghiệp vụ Kế toán Thuế (Áp dụng kỳ tính thuế 2026)

Tài liệu trích yếu các tham số pháp lý bắt buộc từ bộ văn bản gốc đã lưu trữ tại `brain/05_Tai_chinh_Ke_toan_Thue/`. Mọi công thức, ngưỡng kiểm tra, mẫu biểu tờ khai và hạch toán thuế trong hệ thống `client-IBS` **bắt buộc tuân thủ tuyệt đối** các quy chuẩn dưới đây:

---

## 1. Thuế Giá trị gia tăng (Luật 48/2024/QH15 & Nghị định 181/2025/NĐ-CP)
- **Hiệu lực:** Từ `01/07/2025`.
- **Ngưỡng bắt buộc thanh toán không dùng tiền mặt (Điều 26 NĐ 181/2025/NĐ-CP):**
  - Mọi giao dịch mua hàng hóa, dịch vụ có tổng giá trị thanh toán từ **`5.000.000` đồng trở lên** (đã bao gồm thuế GTGT) bắt buộc phải có **chứng từ thanh toán không dùng tiền mặt** (ủy nhiệm chi, chuyển khoản ngân hàng, QR, ví điện tử hợp pháp — không bao gồm nộp tiền mặt trực tiếp vào tài khoản bên bán) mới đủ điều kiện **khấu trừ thuế GTGT đầu vào** và **tính chi phí được trừ TNDN**.
  - Giao dịch dưới `5.000.000` đồng thanh toán tiền mặt vẫn đủ điều kiện khấu trừ GTGT nếu có hóa đơn hợp pháp.
- **Kỳ kê khai thuế GTGT (Luật Quản lý thuế 38/2019 & TT 80/2021/TT-BTC):**
  - **Theo Tháng** (doanh thu năm trước liền kề trên `50` tỷ đồng): hạn nộp tờ khai `01/GTGT` và tiền thuế là **ngày 20 của tháng tiếp theo**.
  - **Theo Quý** (doanh thu năm trước liền kề từ `50` tỷ đồng trở xuống): hạn nộp là **ngày cuối cùng của tháng đầu quý tiếp theo** (`30/04`, `30/07`, `30/10`, `30/01`).
- **Các chỉ tiêu cốt lõi của Tờ khai `01/GTGT`:**
  - `[22]`: Thuế GTGT còn được khấu trừ kỳ trước chuyển sang.
  - `[23]` / `[24]`: Giá trị và thuế GTGT của hàng hóa, dịch vụ mua vào trong kỳ.
  - `[25]`: Tổng số thuế GTGT được khấu trừ kỳ này (chỉ tính hóa đơn đủ điều kiện theo Điều 26 NĐ 181/2025).
  - `[34]` / `[35]`: Tổng doanh thu và thuế GTGT của hàng hóa, dịch vụ bán ra trong kỳ.
  - `[40]`: Thuế GTGT còn phải nộp trong kỳ (`max(0, [35] - [22] - [25])`).
  - `[43]`: Thuế GTGT còn được khấu trừ chuyển kỳ sau (`max(0, [22] + [25] - [35])`).

---

## 2. Thuế Thu nhập doanh nghiệp (Luật 67/2025/QH15 & Nghị định 320/2025/NĐ-CP)
- **Thuế suất theo quy mô doanh thu từng pháp nhân:**
  - **`15%`:** Doanh nghiệp có tổng doanh thu năm không quá `3` tỷ đồng.
  - **`17%`:** Doanh nghiệp có tổng doanh thu năm từ trên `3` tỷ đồng đến không quá `50` tỷ đồng.
  - **`20%`:** Doanh nghiệp còn lại (mức phổ thông).
- **Nghĩa vụ nộp:** Tạm nộp theo quý (hạn ngày 30 tháng đầu quý sau) và quyết toán năm theo mẫu `03/TNDN` chậm nhất ngày `31/03` năm sau.
- **Chi phí không được trừ:** Các khoản chi không có hóa đơn hợp pháp, giao dịch từ `5.000.000` đồng trở lên không có chứng từ thanh toán không dùng tiền mặt, tiền phạt vi phạm hành chính... phải gắn cờ loại trừ (`isDeductibleCit = false`) khi tính thu nhập chịu thuế TNDN.

---

## 3. Thuế Thu nhập cá nhân (Luật 109/2025/QH15 & Nghị quyết 110/2025/UBTVQH15)
- **Áp dụng cho toàn bộ kỳ tính thuế năm 2026:**
  - **Mức giảm trừ bản thân người nộp thuế:** **`15.500.000` đồng/tháng** (`186.000.000` đồng/năm).
  - **Mức giảm trừ mỗi người phụ thuộc:** **`6.200.000` đồng/tháng** (`74.400.000` đồng/năm).
- **Biểu thuế lũy tiến từng phần 5 bậc mới (Luật 109/2025/QH15 — thay thế biểu 7 bậc cũ):**
  1. Đến `10.000.000` đồng/tháng: **`5%`**
  2. Trên `10.000.000` đến `30.000.000` đồng/tháng: **`10%`** (công thức rút gọn: `TNTT × 10% − 500.000`)
  3. Trên `30.000.000` đến `60.000.000` đồng/tháng: **`20%`** (công thức rút gọn: `TNTT × 20% − 3.500.000`)
  4. Trên `60.000.000` đến `100.000.000` đồng/tháng: **`30%`** (công thức rút gọn: `TNTT × 30% − 9.500.000`)
  5. Trên `100.000.000` đồng/tháng: **`35%`** (công thức rút gọn: `TNTT × 35% − 14.500.000`)
- **Tờ khai:** `05/KK-TNCN` (theo tháng hạn ngày 20 hoặc theo quý hạn ngày 30 tháng đầu quý sau) và quyết toán năm `05/QTT-TNCN` (hạn `31/03` năm sau).

---

## 4. Lệ phí môn bài (Nghị quyết 198/2025/QH15 — Khoản 7 Điều 10)
- **Chấm dứt hoàn toàn việc thu, nộp lệ phí môn bài từ ngày `01/01/2026`.**
- Hệ thống **không sinh lịch nộp tờ khai `01/LPMB`** cho năm `2026` trở đi (chỉ giữ theo dõi truy thu nếu có nợ cũ trước `01/01/2026`).

---

## 5. Hóa đơn điện tử (NĐ 123/2020, NĐ 70/2025 & Thông tư 32/2025/TT-BTC) và Mã Tiểu mục NSNN
- Hóa đơn điện tử phải tuân thủ chuẩn XML theo NĐ 70/2025/NĐ-CP và TT 32/2025/TT-BTC (hiệu lực `01/06/2025`).
- **Mã Tiểu mục nộp Ngân sách Nhà nước chuẩn (Mục lục NSNN):**
  - **`1701`:** Thuế GTGT hàng sản xuất, kinh doanh trong nước (`TK 3331`).
  - **`1052`:** Thuế TNDN của các đơn vị không hạch toán toàn ngành (`TK 3334`).
  - **`1001`:** Thuế TNCN từ tiền lương, tiền công (`TK 3335`).
