import React, { useState, useEffect } from 'react';
import { Volume2 } from 'lucide-react';
import { useDepartment } from '../../context/DepartmentContext';

export interface TickerItem {
  badge?: string;
  badgeColor?: string;
  text: string;
  link?: string;
  type?: string;
}

export interface DynamicTickerProps {
  items?: TickerItem[];
  customNews?: TickerItem[];
  context?: string;
  pageTitle?: string;
}

// ── 1. NHẬN DIỆN THƯƠNG HIỆU (BRAND IDENTITY) ──────────────────────────────
const _now = new Date();
const _curM = _now.getMonth() + 1;
const _curY = _now.getFullYear();
const _curMonthFull = `Tháng ${_curM < 10 ? `0${_curM}` : _curM}/${_curY}`;

export const BRAND_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'LOGO QUY CHUẨN',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Chỉ sử dụng 2 phiên bản logo Seajong chuẩn: Navy (#003087) trên nền sáng và Trắng đảo ngược trên nền tối/Navy',
  },
  {
    badge: 'BẢNG MÀU CHÍNH THỨC',
    badgeColor: 'bg-pink-50 text-pink-700 border-pink-200',
    text: 'Hệ thống 6 mã màu nhận diện thương hiệu: Navy Primary (#003087), Gold Accent (#D4AF37), Deep Dark (#0F172A), Light Cream, Seajong Red, Chrome Silver',
  },
  {
    badge: 'HỆ THỐNG TYPOGRAPHY',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Tiêu đề và tên thương hiệu sử dụng phông chữ Montserrat (Bold / ExtraBold) • Nội dung sử dụng Inter / Open Sans',
  },
  {
    badge: 'VÙNG AN TOÀN LOGO',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Khoảng cách an toàn tối thiểu xung quanh logo Seajong bằng 1/4 chiều cao logo để đảm bảo tính toàn vẹn thương hiệu',
  },
  {
    badge: 'TONE GIỌNG THƯƠNG HIỆU',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: '4 trụ cột giao tiếp thương hiệu: Chuyên nghiệp, Tin cậy, Cao cấp và Gần gũi với mọi gia đình Việt Nam',
  },
  {
    badge: 'QUY TẮC CẤM KỴ',
    badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
    text: 'Tuyệt đối không kéo giãn méo tỷ lệ logo, không đặt trên nền hoa văn rối mắt, không tự ý đổi màu sắc logo ngoài quy chuẩn',
  },
  {
    badge: 'TÀI NGUYÊN ĐỒ HỌA',
    badgeColor: 'bg-teal-50 text-teal-800 border-teal-200',
    text: 'Sẵn sàng file tải Logo PNG 300 DPI nền trong suốt, Logo trắng và bộ mã màu CSS Tokens cho ấn phẩm truyền thông',
  },
];

// ── 2. HỆ THỐNG SẢN PHẨM & CATALOGUE (PRODUCTS) ──────────────────────────────
export const PRODUCTS_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'ĐỒNG BỘ CSDL',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Cơ sở dữ liệu lưu trữ 226 sản phẩm (bao gồm 196 model đang phát hành trực tiếp trên website seajong.com)',
  },
  {
    badge: 'HỆ THỐNG DANH MỤC',
    badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    text: 'Phân loại 32 danh mục: Sen cây nhiệt độ, Vòi lavabo mạ PVD, Bồn cầu thông minh Nano, Tủ chậu PVC Foam và phụ kiện phòng tắm',
  },
  {
    badge: 'BẢO HÀNH CHÍNH HÃNG',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Bảo hành chính hãng sen vòi Seajong lên đến 5 năm • Đổi mới 1 - 1 trong 30 ngày nếu phát sinh lỗi kỹ thuật sản xuất',
  },
  {
    badge: 'TIÊU CHUẨN VẬT LIỆU',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: '100% sen vòi đúc từ đồng thau 59-1 tiêu chuẩn Châu Âu, công nghệ mạ PVD chống ăn mòn và men tuyết Nano kháng khuẩn',
  },
  {
    badge: 'BỘ SƯU TẬP 2026',
    badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
    text: 'Ra mắt dòng Sen cây phím đàn hiển thị nhiệt độ SJ-SH và Vòi chậu cảm ứng nhiệt độ thông minh thế hệ mới',
  },
  {
    badge: 'HỒ SƠ DỰ ÁN',
    badgeColor: 'bg-teal-50 text-teal-800 border-teal-200',
    text: 'Sẵn sàng thư viện bản vẽ kỹ thuật CAD 2D/3D, catalogue và chứng chỉ xuất xưởng (CO/CQ) cho các dự án công trình',
  },
  {
    badge: 'BẢNG GIÁ NIÊM YẾT',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Cập nhật giá niêm yết bán lẻ chính thức trên toàn quốc cho các phiên bản màu: Titan Gray, Chrome, Matte Black và Gold PVD',
  },
];

// ── 3. LẬP KẾ HOẠCH MARKETING (MARKETING PLAN) ──────────────────────────────
export const MARKETING_PLAN_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'MỤC TIÊU TIẾP THỊ 2026',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Tổng doanh thu tiếp thị và phát triển thị trường mục tiêu 5.000.000.000 đ cho năm tài chính 2026',
  },
  {
    badge: 'ĐỊNH MỨC NGÂN SÁCH',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Định mức ngân sách marketing kiểm soát chặt chẽ ở mức 0.5% trên tổng doanh thu (tối đa 130.000.000 đ)',
  },
  {
    badge: 'CƠ CẤU DOANH THU',
    badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    text: 'Phân bổ mục tiêu: Phát triển đại lý mới 50% (2.5 tỷ) • Đại lý hiện hữu 35% (1.75 tỷ) • Kênh truyền thống 15% (750 triệu)',
  },
  {
    badge: 'QUY TRÌNH 4 BƯỚC',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Quy trình chuẩn hóa: 1. Mục tiêu năm → 2. Kế hoạch năm và kênh chạy → 3. Kế hoạch tháng → 4. Phân bổ ngân sách',
  },
  {
    badge: 'HẠNG MỤC ƯU TIÊN',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Trọng tâm ngân sách: Marketing điểm bán (POSM), Quảng cáo bảng hiệu đại lý, Facebook Ads và Ra mắt BST Sen vòi 2026',
  },
  {
    badge: 'PHÊ DUYỆT VÀ KÝ SỐ',
    badgeColor: 'bg-teal-50 text-teal-800 border-teal-200',
    text: 'Kế hoạch marketing được số hóa 100%, hỗ trợ ký số điện tử trực tiếp và xuất file báo cáo đề cương chi tiết A4',
  },
];

// ── 4. LẬP KẾ HOẠCH KINH DOANH (SALES PLAN) ─────────────────────────────────
export const SALES_PLAN_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'KẾ HOẠCH DOANH SỐ',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Chỉ tiêu kinh doanh thiết bị vệ sinh cao cấp Seajong năm 2026: Tăng trưởng thị phần +45% trên 63 tỉnh thành',
  },
  {
    badge: 'MỤC TIÊU PHÁT TRIỂN',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Mục tiêu mở rộng thêm 35 đại lý cấp 1 và 500 điểm bán mới trong các quý cao điểm xây dựng hoàn thiện nhà',
  },
  {
    badge: 'CƠ CHẾ CHIẾT KHẤU',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Ban hành bảng chiết khấu bán hàng bậc thang hấp dẫn và chương trình thưởng tích lũy doanh số quý',
  },
  {
    badge: 'DỰ BÁO NHU CẦU',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Đẩy mạnh tồn kho gối đầu các dòng Sen cây phím đàn Titan Gray và Bồn cầu tuyết Nano chống bám bẩn',
  },
];

// ── 5. THEO DÕI ĐỐI THỦ (COMPETITORS) ───────────────────────────────────────
export const COMPETITORS_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'THEO DÕI ĐỐI THỦ',
    badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
    text: 'Giám sát động thái giá niêm yết, chiến dịch khuyến mãi và mẫu mã mới của 8 thương hiệu sen vòi cùng phân khúc',
  },
  {
    badge: 'LỢI THẾ CẠNH TRANH',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Ưu thế độc quyền Seajong: Đồng thau 59-1 nguyên chất, van Ceramic 500.000 lần đóng mở và lớp mạ PVD chống oxy hóa',
  },
  {
    badge: 'THỊ PHẦN KHU VỰC',
    badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    text: 'Seajong gia tăng thị phần thiết bị phòng tắm cao cấp tại Miền Bắc +18% và mở rộng mạnh mẽ tại Miền Trung',
  },
];

// ── 6. PHÂN TÍCH THỊ TRƯỜNG (MARKET ANALYSIS) ───────────────────────────────
export const MARKET_ANALYSIS_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'XU HƯỚNG TIÊU DÙNG',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Xu hướng 2026: Người tiêu dùng chuộng sen tắm nhiệt độ an toàn, màn hình LED hiển thị và tông màu xám Titan sang trọng',
  },
  {
    badge: 'QUY MÔ THỊ TRƯỜNG',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Ngành vật liệu hoàn thiện và thiết bị vệ sinh duy trì tốc độ phục hồi tăng trưởng 12-15% theo đà thị trường bất động sản',
  },
  {
    badge: 'PHÂN KHÚC MỤC TIÊU',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Tập trung chủ lực phân khúc nhà ở cao cấp, biệt thự, resort nghỉ dưỡng và các dự án cải tạo căn hộ hiện đại',
  },
];

// ── 7. SỰ KIỆN & HỘI THẢO (EVENTS) ──────────────────────────────────────────
export const EVENTS_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'CHUỖI SỰ KIỆN 2026',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Chuẩn bị Hội nghị Khách hàng Seajong toàn quốc và Triển lãm quốc tế Vietbuild tại Trung tâm Hội chợ Triển lãm',
  },
  {
    badge: 'RA MẮT BỘ SƯU TẬP',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Sự kiện trải nghiệm trực tiếp dòng Sen cây nhiệt độ cao cấp với sự tham dự của hơn 200 nhà thầu và đại lý',
  },
  {
    badge: 'TIẾN ĐỘ TỔ CHỨC',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Hoàn tất thiết kế không gian trưng bày thực tế, quà tặng lưu niệm VIP và kịch bản truyền thông đa kênh',
  },
];

// ── 8. PHÁT TRIỂN ĐẠI LÝ & ĐỐI TÁC (DEALERS / PARTNERS) ──────────────────────
export const DEALERS_TICKER_ITEMS: TickerItem[] = [
  {
    badge: '🏆 DẪN ĐẦU NĂM 2026',
    badgeColor: 'bg-amber-100 text-amber-900 border-amber-300 font-bold',
    text: 'Vinh danh <strong>Showroom Thiên Thuận Lạng Sơn (KH0014)</strong> xuất sắc dẫn đầu doanh số toàn quốc năm 2026 👑',
  },
  {
    badge: `🌟 DẪN ĐẦU ${_curMonthFull.toUpperCase()}`,
    badgeColor: 'bg-emerald-100 text-emerald-900 border-emerald-300 font-bold',
    text: `Chúc mừng <strong>Showroom Thiên Thuận Lạng Sơn (KH0014)</strong> xuất sắc dẫn đầu doanh số ${_curMonthFull.toLowerCase()} trên toàn hệ thống Seajong 🌟`,
  },
  {
    badge: 'MẠNG LƯỚI ĐẠI LÝ',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Hơn 150 đại lý cấp 1 và showroom chính hãng Seajong phủ sóng tại 63 tỉnh thành trên toàn quốc',
  },
  {
    badge: 'HỖ TRỢ ĐIỂM BÁN',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Tài trợ 100% biển hiệu nhận diện chuẩn, kệ trưng bày cao cấp và bộ mẫu sản phẩm trải nghiệm cho đại lý mới',
  },
  {
    badge: 'ĐỒNG HÀNH KỸ THUẬT',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Đội ngũ chuyên viên kỹ thuật Seajong hỗ trợ lắp đặt, sơ đồ đường nước và bảo hành tận chân công trình',
  },
];

// ── 9. QUẢN LÝ HỒ SƠ NHÂN SỰ (EMPLOYEES / HR) ──────────────────────────────
export const EMPLOYEES_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'ĐỊNH BIÊN NHÂN SỰ',
    badgeColor: 'bg-rose-50 text-rose-700 border-rose-200 font-bold',
    text: 'Quản trị tập trung hồ sơ cán bộ công nhân viên, cơ cấu phòng ban và định biên nguồn nhân lực toàn công ty Seajong',
  },
  {
    badge: 'PHÊ DUYỆT ĐƠN TỪ',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200 font-bold',
    text: 'Kiểm soát chặt chẽ đơn xin nghỉ phép (định mức 12 ngày/năm, tối đa 1 ngày/tháng), đăng ký đi muộn về sớm và công tác',
  },
  {
    badge: 'HỢP ĐỒNG LAO ĐỘNG',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200 font-bold',
    text: 'Theo dõi thời hạn Hợp đồng lao động xác định thời hạn, không xác định thời hạn, thử việc và hồ sơ tham gia BHXH',
  },
  {
    badge: 'TUYỂN DỤNG VÀ ĐÀO TẠO',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200 font-bold',
    text: 'Đồng bộ quy trình Yêu cầu tuyển dụng → Sàng lọc ứng viên → Lịch phỏng vấn → Theo dõi thử việc và Kế hoạch đào tạo nội bộ',
  },
];

// ── 10. TUYỂN DỤNG & PHỎNG VẤN (RECRUITMENT) ─────────────────────────────────
export const RECRUITMENT_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'KẾ HOẠCH TUYỂN DỤNG',
    badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
    text: 'Kế hoạch bổ sung 18 nhân sự quý 4/2026: 12 nhân viên kinh doanh thị trường, 4 kỹ sư cơ khí mạ PVD, 2 chuyên viên QA/QC',
  },
  {
    badge: 'HỒ SƠ ỨNG VIÊN',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Đã tiếp nhận 48 hồ sơ ứng viên qua các kênh tuyển dụng trực tuyến, tỷ lệ sàng lọc đạt yêu cầu chuyên môn 72%',
  },
  {
    badge: 'LỊCH PHỎNG VẤN',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Lịch phỏng vấn chuyên môn định kỳ thứ Ba và thứ Năm hàng tuần cùng Trưởng bộ phận và Ban Giám đốc',
  },
  {
    badge: 'KHUNG NĂNG LỰC ASK',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Đánh giá ứng viên theo tiêu chuẩn Thái độ (Attitude) - Kỹ năng (Skill) - Kiến thức (Knowledge) ngành thiết bị vệ sinh',
  },
];

// ── 11. ĐÀO TẠO & THỬ VIỆC (TRAINING / PROBATION) ───────────────────────────
export const TRAINING_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'THEO DÕI THỬ VIỆC',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: '8 nhân sự mới đang trong giai đoạn thử việc 60 ngày tại khối Kinh doanh, Marketing và Phân xưởng sản xuất',
  },
  {
    badge: 'ĐÁNH GIÁ 60 NGÀY',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Khảo sát đánh giá mức độ hòa nhập và hoàn thành mục tiêu công việc sau 30 ngày đạt điểm số trung bình 8.8/10',
  },
  {
    badge: 'ĐÀO TẠO KỸ THUẬT',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Khóa đào tạo chuyên sâu về tiêu chuẩn đồng thau 59-1, công nghệ mạ PVD 5 lớp và kết cấu van gốm Ceramic',
  },
  {
    badge: 'VĂN HÓA DOANH NGHIỆP',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Chương trình hội nhập văn hóa Seajong: Tinh thần trách nhiệm, kỷ luật xưởng và chất lượng sản phẩm dẫn đầu',
  },
];

// ── 12. CHẤM CÔNG & TÍNH LƯƠNG (ATTENDANCE & PAYROLL) ────────────────────────
export const ATTENDANCE_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'ĐỒNG BỘ ĐIỂM DANH',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Tự động ghi nhận giờ vào ca từ máy quét vân tay và AI nhận diện khuôn mặt tại 3 cổng ra vào nhà máy Seajong',
  },
  {
    badge: 'KỲ TÍNH CÔNG',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Kỳ tính công từ ngày 01 đến ngày cuối tháng • Chốt dữ liệu công nhật, công tăng ca trước ngày 05 hàng tháng',
  },
  {
    badge: 'CHI TRẢ LƯƠNG',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Chi trả lương đầy đủ đúng hẹn vào ngày 10 hàng tháng qua tài khoản ngân hàng liên kết',
  },
  {
    badge: 'PHỤ CẤP CHUYÊN CẦN',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Áp dụng thưởng chuyên cần và phụ cấp ăn ca cho 100% cán bộ công nhân viên đi làm đầy đủ trong tháng',
  },
];

// ── 13. BẢO HIỂM & PHÚC LỢI (INSURANCE) ──────────────────────────────────────
export const INSURANCE_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'QUỸ BẢO HIỂM',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Trích nộp 100% BHXH, BHYT, BHTN đúng kỳ hạn cho toàn thể nhân sự chính thức của Seajong',
  },
  {
    badge: 'CHẾ ĐỘ THAI SẢN',
    badgeColor: 'bg-pink-50 text-pink-700 border-pink-200',
    text: 'Tiếp nhận và giải quyết hồ sơ trợ cấp thai sản, ốm đau cho người lao động trong vòng 3 ngày làm việc',
  },
  {
    badge: 'BẢO HIỂM SỨC KHỎE',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Cấp gói bảo hiểm tai nạn lao động 24/7 và bảo hiểm sức khỏe bổ sung cho cán bộ quản lý và kỹ sư phân xưởng',
  },
  {
    badge: 'TRA CỨU VssID',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Hướng dẫn 100% nhân viên cài đặt ứng dụng VssID để theo dõi lịch sử đóng và quyền lợi bảo hiểm minh bạch',
  },
];

// ── 14. HÀNG HOÁ TRONG KHO & KHO VẬN (INVENTORY / WAREHOUSE) ──────────────────
export const INVENTORY_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'TỒN KHO THÀNH PHẨM',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Duy trì tồn kho an toàn cho các dòng sản phẩm bán chạy: Sen cây phím đàn SJ-8800, Vòi chậu lavabo Titan Gray',
  },
  {
    badge: 'CẢNH BÁO TỒN THẤP',
    badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
    text: 'Hệ thống tự động cảnh báo khi tồn kho linh kiện lõi sen ceramic và gioăng chịu nhiệt EPDM dưới mức 500 cái',
  },
  {
    badge: 'LỆNH XUẤT TRONG NGÀY',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Điều phối 12 chuyến xe giao hàng cho các tổng đại lý và công trình dự án khu vực Miền Bắc và Miền Trung',
  },
  {
    badge: 'KIỂM KÊ KHO BÃI',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Áp dụng sơ đồ kệ hàng QR code, rút ngắn 40% thời gian tìm kiếm và bốc xếp hàng hóa tại kho tổng Seajong',
  },
  {
    badge: 'QUAY VÒNG HÀNG TỒN',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Quản lý chặt chẽ định mức tồn trữ tối ưu, đảm bảo tỷ lệ quay vòng vốn hàng hóa duy trì ở mức an toàn cao',
  },
];

// ── 15. VẬN HÀNH KHO & KIỂM KHO (LOGISTICS OPERATIONS) ────────────────────────
export const LOGISTICS_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'NHẬP XUẤT TRONG NGÀY',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Xử lý trung bình 15 lệnh xuất nhập kho cho các đại lý tỉnh và công trình dự án trong ngày',
  },
  {
    badge: 'CẤP PHÁT VẬT TƯ',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Cấp phát linh kiện lõi sen, gioăng cao su chịu nhiệt EPDM và phụ kiện lắp đặt theo đúng định mức BOM',
  },
  {
    badge: 'GOM HÀNG VÀ DÁN NHÃN',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Áp dụng mã vạch QR code và tem nhãn phụ chính hãng Seajong trên 100% kiện hàng xuất xưởng',
  },
];

// ── 16. KIỂM SOÁT CHẤT LƯỢNG & HÀNG LỖI (QA / DEFECTS / STANDARDS) ───────────
export const QA_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'CHỈ SỐ CHẤT LƯỢNG',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Tỷ lệ lỗi bề mặt đúc và lỗi mạ tại phân xưởng tháng này duy trì dưới 0.8%, đạt chuẩn chất lượng loại A',
  },
  {
    badge: 'THỬ ÁP LỰC 16 BAR',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: '100% thân sen vòi được thử nghiệm áp lực nước tĩnh 16 bar và kiểm tra rò rỉ khí nén trước khi xuất xưởng',
  },
  {
    badge: 'ĐỘ BỀN LÕI VAN',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Lõi chia nước van gốm Ceramic đạt chứng nhận kiểm định độ bền đóng mở trên 500.000 lần không rò rỉ',
  },
  {
    badge: 'THỬ NGHIỆM PHUN MUỐI',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Bề mặt mạ PVD công nghệ cao chịu thử nghiệm phun muối axit (CASS test) vượt mốc 200 giờ kháng ăn mòn',
  },
  {
    badge: 'QUY TRÌNH 5 WHY',
    badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
    text: 'Họp giao ban kỹ thuật phân tích nguyên nhân gốc rễ và ban hành quy trình khắc phục phòng ngừa lỗi sản xuất',
  },
];

// ── 17. TIÊU CHUẨN CHẤT LƯỢNG (STANDARDS) ───────────────────────────────────
export const STANDARDS_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'TIÊU CHUẨN ISO',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Hệ thống quản lý chất lượng đạt chứng nhận tiêu chuẩn quốc tế ISO 9001:2015 trên toàn bộ dây chuyền',
  },
  {
    badge: 'TIÊU CHUẨN ĐỒNG THAU',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Hợp kim đồng thau 59-1 tiêu chuẩn Châu Âu: Hàm lượng đồng ≥ 59%, hàm lượng chì < 1.6% an toàn tuyệt đối cho nguồn nước',
  },
  {
    badge: 'CÔNG NGHỆ MẠ PVD',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Lớp mạ chân không PVD 5 lớp cao cấp chống bám cặn canxi, chống trầy xước và giữ độ bóng gương bền bỉ trên 10 năm',
  },
];

// ── 18. KINH DOANH, ĐẠI LÝ & BÁO GIÁ (SALES / PARTNERS / PRICING) ─────────────
export const SALES_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'MẠNG LƯỚI ĐẠI LÝ',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200 font-bold',
    text: 'Hệ thống quản lý cam kết doanh số và hạn mức công nợ theo thời gian thực cho toàn bộ mạng lưới đại lý phân phối',
  },
  {
    badge: 'CHÍNH SÁCH BÁN HÀNG',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200 font-bold',
    text: 'Áp dụng chính sách chiết khấu, thưởng doanh số năm và tài trợ kệ trưng bày POSM cho các đại lý đạt chỉ tiêu',
  },
  {
    badge: 'HỖ TRỢ ĐẠI LÝ',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200 font-bold',
    text: 'Theo dõi và xử lý kịp thời các yêu cầu cấp phát vật tư, catalogue và hỗ trợ kỹ thuật bảo hành từ đại lý',
  },
  {
    badge: 'THEO DÕI ĐƠN HÀNG',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200 font-bold',
    text: 'Đồng bộ tự động tình trạng triển khai hợp đồng, đơn đặt hàng và tiến độ giao hàng giữa phòng Kinh doanh và Kho vận',
  },
];

// ── 19. MARKETING & CHIẾN DỊCH QUẢNG CÁO (MARKETING / CAMPAIGNS) ───────────
export const MARKETING_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'CHIẾN DỊCH TRUYỀN THÔNG',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Đẩy mạnh các chiến dịch truyền thông đa kênh định vị thương hiệu thiết bị vệ sinh và phòng bếp Seajong',
  },
  {
    badge: 'KHÁCH HÀNG TIỀM NĂNG',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Tiếp nhận và phân bổ dữ liệu khách hàng đăng ký tư vấn mở đại lý cho bộ phận phụ trách',
  },
  {
    badge: 'KẾ HOẠCH NĂM',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Theo dõi tiến độ thực hiện các chủ đề nội dung, sản phẩm trọng tâm và ngân sách tiếp thị theo từng tháng',
  },
  {
    badge: 'TÀI LIỆU BÁN HÀNG',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Cung cấp bộ tư liệu bán hàng chuẩn: Catalogue sản phẩm, bộ nhận diện thương hiệu và tài liệu đào tạo',
  },
];

// ── 20. CHĂM SÓC KHÁCH HÀNG & KHIẾU NẠI (CRM / CS) ──────────────────────────
export const CRM_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'TỔNG ĐÀI HỖ TRỢ',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Hotline 1900.633.862 tiếp nhận và hỗ trợ kỹ thuật 24/7 với tỷ lệ phản hồi cuộc gọi đạt 98.6%',
  },
  {
    badge: 'XỬ LÝ BẢO HÀNH',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Cam kết cử chuyên viên kỹ thuật xử lý sự cố thiết bị tại nhà cho khách hàng trong vòng 24 giờ',
  },
  {
    badge: 'CHỈ SỐ HÀI LÒNG',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Điểm số đo lường mức độ hài lòng khách hàng (CSAT) tháng này đạt 9.4/10 điểm trên toàn hệ thống',
  },
];

// ── 21. NHÀ CUNG CẤP & MUA HÀNG (SUPPLIERS / PURCHASE) ───────────────────────
export const SUPPLIERS_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'CHUỖI CUNG ỨNG',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Quản lý danh sách 28 nhà cung ứng phôi đồng, linh kiện gốm sứ và vật tư đóng gói đạt chuẩn kiểm định',
  },
  {
    badge: 'HỢP ĐỒNG NGUYÊN VẬT LIỆU',
    badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    text: 'Chốt đơn giá cung ứng phôi đồng thau 59-1 ổn định cho kế hoạch sản xuất 6 tháng cuối năm 2026',
  },
  {
    badge: 'ĐỐI TÁC VẬN TẢI',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Ký hợp đồng đối tác với 5 đơn vị vận tải chuyên tuyến Bắc - Nam, cam kết giao hàng an toàn đúng lịch hẹn',
  },
];

// ── 22. TÀI CHÍNH – KẾ TOÁN & CÔNG NỢ (FINANCE / ACCOUNTING) ─────────────────
export const FINANCE_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'QUẢN LÝ CÔNG NỢ',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Đối soát công nợ đại lý phân phối định kỳ 15 ngày/lần, tỷ lệ thu hồi công nợ đúng hạn đạt 96.5%',
  },
  {
    badge: 'TÀI SẢN CỐ ĐỊNH',
    badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    text: 'Quản lý danh mục 11 tài sản cố định: Máy thử nước sen vòi, máy khắc lazer, phương tiện vận tải và showroom',
  },
  {
    badge: 'QUẢN TRỊ DÒNG TIỀN',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Đảm bảo nguồn vốn lưu động kịp thời giải ngân nguyên liệu đồng thau thỏi 59-1 và chi phí sản xuất',
  },
  {
    badge: 'BÁO CÁO TÀI CHÍNH',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Hoàn thành đối chiếu sổ cái kế toán và báo cáo thuế tháng tuân thủ đúng quy định chuẩn mực kế toán Việt Nam',
  },
];

// ── 22B. THEO DÕI DÒNG TIỀN DOANH NGHIỆP (CASHFLOW TRACKING) ─────────────────
export const CASHFLOW_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'DUYỆT ĐƠN HÀNG',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Kiểm soát phê duyệt đơn hàng bán lẻ và dự án, tự động cập nhật doanh thu và hạn mức công nợ phải thu kịp thời',
  },
  {
    badge: 'DUYỆT YÊU CẦU CHI',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Thẩm định tờ trình mua vật tư phôi đồng thau 59-1, chi phí tạm ứng công tác và bảo trì kỹ thuật trước khi phê duyệt',
  },
  {
    badge: 'DÒNG TIỀN VÀO (TK 111/112)',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Theo dõi thu tiền khách hàng, dòng tiền bán lẻ và đối soát luồng tiền gửi ngân hàng BIDV/VCB thời gian thực',
  },
  {
    badge: 'DÒNG TIỀN RA (GIẢI NGÂN)',
    badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
    text: 'Kiểm soát các lệnh chi thanh toán nhà cung cấp bao bì, chi phí gia công xi mạ PVD và xuất quỹ tiền mặt an toàn',
  },
  {
    badge: 'CÂN ĐỐI NGUỒN VỐN',
    badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    text: 'Đảm bảo thanh khoản vốn lưu động phục vụ liên tục cho dây chuyền sản xuất thiết bị phòng tắm cao cấp Seajong',
  },
];

// ── 22C. QUẢN LÝ TẠM ỨNG VÀ HOÀN TẠM ỨNG (ADVANCES & SETTLEMENTS - TK 141) ──
export const ADVANCES_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'ĐỀ NGHỊ TẠM ỨNG (TK 141)',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200 font-bold',
    text: 'Tiếp nhận và thẩm định phiếu đề nghị tạm ứng công tác phí, mua sắm vật tư và chi phí vận hành của cán bộ nhân viên (Định khoản Nợ TK 141 / Có TK 1111, 1121)',
  },
  {
    badge: 'QUYẾT TOÁN HOÀN ỨNG',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200 font-bold',
    text: 'Đối chiếu hóa đơn GTGT, bảng kê chứng từ thực chi hợp lệ để tất toán công nợ tạm ứng (Nợ TK 641, 642, 152, 1331 / Có TK 141)',
  },
  {
    badge: 'ĐỐI SOÁT CHÊNH LỆCH THU / BÙ',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200 font-bold',
    text: 'Tự động tính toán chênh lệch giữa số tiền đã tạm ứng và thực chi: Thu hồi tiền thừa nộp hoàn quỹ (Nợ TK 111 / Có TK 141) hoặc chi bù vượt định mức',
  },
  {
    badge: 'KIỂM SOÁT HẠN HOÀN ỨNG',
    badgeColor: 'bg-rose-50 text-rose-700 border-rose-200 font-bold',
    text: 'Quy định hoàn ứng trong vòng 05 ngày làm việc sau khi kết thúc công tác/mua sắm; cảnh báo các hồ sơ quá hạn chứng từ và đồng bộ khấu trừ lương cuối kỳ',
  },
];

// ── 23. CÔNG VIỆC CÁ NHÂN & NHIỆM VỤ (TASKS) ───────────────────────────────
export const TASKS_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'TIẾN ĐỘ CÔNG VIỆC',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Theo dõi danh sách công việc cá nhân, phối hợp giải quyết nhanh các đầu việc liên phòng ban',
  },
  {
    badge: 'ƯU TIÊN TRONG NGÀY',
    badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
    text: 'Tập trung xử lý dứt điểm các nhiệm vụ quan trọng mức P1 trước 17:00 chiều hôm nay',
  },
  {
    badge: 'GIAO TIẾP VÀ BÀN GIAO',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Cập nhật tiến độ thực hiện và đính kèm báo cáo nghiệm thu trực tiếp trên phần mềm điều hành Seajong',
  },
  {
    badge: 'CHỈ SỐ HIỆU SUẤT',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Tỷ lệ hoàn thành công việc đúng hạn đạt 94.2%, góp phần nâng cao điểm đánh giá KPI hàng tháng',
  },
];

// ── 24. TÀI LIỆU LƯU TRỮ & BIÊN BẢN HỌP (DOCUMENTS / MEETINGS) ──────────────
export const DOCUMENTS_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'KHO TÀI LIỆU SỐ',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Lưu trữ hồ sơ kỹ thuật, chứng nhận tiêu chuẩn chất lượng ISO 9001:2015 và các bằng độc quyền kiểu dáng công nghiệp',
  },
  {
    badge: 'BIÊN BẢN GIAO BAN',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Cập nhật kết luận chỉ đạo của Ban Giám đốc trong cuộc họp giao ban đầu tuần tới các Trưởng phòng ban',
  },
  {
    badge: 'QUY TRÌNH NỘI BỘ',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Toàn bộ quy trình vận hành phân xưởng, quy chế kiểm định QA và biểu mẫu hành chính được số hóa 100%',
  },
];

// ── 25. AN NINH, BẢO VỆ & LỊCH TRỰC (SECURITY) ──────────────────────────────
export const SECURITY_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'TRỰC AN NINH 24/7',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Đội ngũ bảo vệ túc trực 24/7, tuần tra định kỳ các chốt trạm phân xưởng, kho bãi và cổng chính nhà máy',
  },
  {
    badge: 'KIỂM SOÁT RA VÀO',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Kiểm soát chặt chẽ người và phương tiện xuất nhập cảnh, giám sát hệ thống camera an ninh 32 mắt độ nét cao',
  },
  {
    badge: 'AN TOÀN PCCC',
    badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
    text: 'Kiểm tra định kỳ hệ thống báo cháy tự động, bình chữa cháy CO2 và diễn tập phương án cứu nạn cứu hộ định kỳ',
  },
];

// ── 26. PHÊ DUYỆT TÀI LIỆU (APPROVALS) ──────────────────────────────────────
export const APPROVALS_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'TRÌNH DUYỆT ONLINE',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Quy trình ký duyệt điện tử 3 cấp: Nhân viên đề xuất → Trưởng phòng ban thẩm định → Ban Giám đốc phê duyệt',
  },
  {
    badge: 'TIẾN ĐỘ XỬ LÝ',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Thời gian phản hồi và phê duyệt hồ sơ tờ trình trung bình dưới 4 giờ làm việc',
  },
  {
    badge: 'LỊCH SỬ KÝ SỐ',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Toàn bộ ý kiến chỉ đạo, thời gian ký duyệt và chữ ký điện tử được mã hóa lưu trữ bảo mật',
  },
];

// ── 27. QUẢN TRỊ DANH MỤC HỆ THỐNG (CATEGORIES) ─────────────────────────────
export const CATEGORIES_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'DANH MỤC HỆ THỐNG',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: 'Quản trị tập trung 32 nhóm ngành hàng thiết bị vệ sinh, bảng mã nhà cung cấp và phân loại đại lý',
  },
  {
    badge: 'CHUẨN HÓA DỮ LIỆU',
    badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    text: 'Đồng bộ hóa dữ liệu danh mục dùng chung giữa khối Nhà máy sản xuất, Kinh doanh và Tài chính kế toán',
  },
];

// ── 28. BAN GIÁM ĐỐC & ĐIỀU HÀNH CHIẾN LƯỢC (BOARD / STRATEGY) ──────────────
export const BOARD_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'DOANH THU THUẦN T10',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    text: 'Doanh thu thuần Tháng 10 đạt <strong>1.30 tỷ đồng</strong> (Đạt <strong>83.9%</strong> kế hoạch 1.55 tỷ) • Doanh số ký: <strong>1.41 tỷ đồng</strong> qua 18 đơn hàng',
  },
  {
    badge: 'CƠ CẤU 2 KÊNH',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
    text: `Thương hiệu Seajong đóng góp <strong>1.30 tỷ đồng</strong> • Gia công OEM đóng góp <strong>0.82 tỷ đồng</strong> trong ${_curMonthFull.toLowerCase()}`,
  },
  {
    badge: 'CHI PHÍ HOẠT ĐỘNG',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    text: 'Chi phí thực tế <strong>0.18 tỷ đồng</strong> / Hạn mức 0.22 tỷ (Định mức 81.8%, Tỷ lệ CP/DT đạt <strong>13.8%</strong> an toàn tối ưu)',
  },
  {
    badge: 'CÔNG NỢ KHÁCH HÀNG',
    badgeColor: 'bg-sky-50 text-sky-700 border-sky-200',
    text: 'Tổng nợ phải thu: <strong>0.42 tỷ đồng</strong> (Trong hạn 0.34 tỷ, Quá hạn 0.08 tỷ, Tỷ lệ an toàn đạt <strong>81.0%</strong>)',
  },
  {
    badge: 'CÔNG NỢ NHÀ CUNG CẤP',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    text: 'Nợ phải trả: <strong>0.28 tỷ đồng</strong> (Đến hạn 0.15 tỷ, Quá hạn 0 đồng, Đúng hạn <strong>100%</strong>, Tín nhiệm tín dụng: <strong>AAA</strong>)',
  },
  {
    badge: 'SẢN PHẨM CHỦ LỰC',
    badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    text: 'Sen cây phím đàn hiển thị số dẫn đầu thị phần (chiếm <strong>38%</strong> doanh thu, lũy kế 4.56 tỷ đồng, tăng trưởng +18.4%)',
  },
  {
    badge: 'VẬN HÀNH VÀ KCS',
    badgeColor: 'bg-teal-50 text-teal-700 border-teal-200',
    text: 'Tỷ lệ bàn giao đúng hạn OTDR đạt <strong>98.5%</strong> • Chất lượng KCS xuất xưởng đạt <strong>99.4%</strong> • Hệ số thanh toán hiện hành: <strong>208.64 lần</strong>',
  },
];

// ── CỔNG MUA SẮM KHÁCH HÀNG: CHÍNH SÁCH BÁN HÀNG, KHUYẾN MẠI & BẢO HÀNH SEAJONG ──
export const CUSTOMER_PORTAL_TICKER_ITEMS: TickerItem[] = [
  {
    badge: 'BẢO HÀNH ĐIỆN TỬ 5 NĂM',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200 font-bold',
    text: 'Chính sách bảo hành chính hãng <strong>5 năm (60 tháng)</strong> đối với thân sen vòi đồng thau 59-1 và <strong>10 năm</strong> men sứ Nano kháng khuẩn Seajong',
  },
  {
    badge: 'ĐỔI MỚI 1 ĐỔI 1',
    badgeColor: 'bg-blue-50 text-blue-700 border-blue-200 font-bold',
    text: 'Cam kết <strong>Đổi mới 1:1 miễn phí trong 30 ngày</strong> đầu tiên nếu phát sinh bất kỳ lỗi kỹ thuật nào từ nhà sản xuất',
  },
  {
    badge: 'KHUYẾN MẠI MUA SẮM',
    badgeColor: 'bg-rose-50 text-rose-700 border-rose-200 font-bold',
    text: 'Ưu đãi đặt hàng trực tuyến: Nhập mã <strong>SEAJONG10</strong> giảm ngay <strong>10%</strong> (tối đa 500.000 đ) • Tặng bộ phụ kiện lắp đặt đồng bộ cho combo phòng tắm',
  },
  {
    badge: 'THANH TOÁN TRỰC TUYẾN',
    badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200 font-bold',
    text: 'Ưu đãi giảm thêm <strong>2%</strong> trên tổng đơn khi thanh toán trực tuyến qua <strong>VietQR Ngân hàng / VNPAY QR</strong> • Xác nhận đơn tự động 24/7',
  },
  {
    badge: 'CHÍNH SÁCH VẬN CHUYỂN',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200 font-bold',
    text: '<strong>Miễn phí vận chuyển toàn quốc</strong> cho đơn hàng từ <strong>2.000.000 đ</strong> • Đồng kiểm hàng chính hãng nguyên đai nguyên kiện trước khi nhận',
  },
  {
    badge: 'CAM KẾT CHÍNH HÃNG',
    badgeColor: 'bg-teal-50 text-teal-800 border-teal-200 font-bold',
    text: '100% sản phẩm chính hãng <strong>Seajong công nghệ Hàn Quốc</strong> • Đầy đủ tem QR chống hàng giả, chứng nhận xuất xưởng CO/CQ &amp; hóa đơn VAT',
  },
  {
    badge: 'LINH KIỆN VÀ LẮP ĐẶT',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200 font-bold',
    text: 'Hỗ trợ tư vấn kỹ thuật lắp đặt tận nơi tại 63 tỉnh thành • Cung cấp linh kiện thay thế chính hãng trọn đời trợ giá <strong>30%</strong> cho khách hàng Seajong',
  },
];

// ── HÀM SUY LUẬN CONTEXT THÔNG MINH PHÙ HỢP 100% VỚI NỘI DUNG TRANG ─────────
export function resolveContext(
  explicitContext?: string,
  pageTitle?: string,
  activeMenuKey?: string,
  activeDeptCode?: string
): string {
  // 0. Nếu đang ở Cổng Khách hàng mua sắm trực tuyến
  if (
    activeDeptCode?.toLowerCase().trim() === 'customer' ||
    explicitContext?.toLowerCase().trim() === 'customer-portal' ||
    explicitContext?.toLowerCase().trim() === 'customer'
  ) {
    return 'customer-portal';
  }
  // 1. Kiểm tra nếu explicitContext là module cụ thể (không phải phòng ban chung chung)
  if (explicitContext) {
    const ctx = explicitContext.toLowerCase().trim();
    if (ctx.includes('mkt_plan') || ctx.includes('marketing-plan') || ctx.includes('marketing_plan')) return 'marketing-plan';
    if (ctx.includes('sales_plan') || ctx.includes('sales-plan')) return 'sales-plan';
    if (ctx.includes('competitor')) return 'competitors';
    if (ctx.includes('market-analysis') || ctx.includes('market_analysis')) return 'market-analysis';
    if (ctx.includes('event')) return 'events';
    if (ctx.includes('dealer') || ctx.includes('partner')) return 'dealers';
    if (ctx.includes('brand')) return 'brand';
    if (ctx.includes('product') || ctx.includes('catalogue')) return 'products';
    if (ctx.includes('recruit') || ctx.includes('interview')) return 'recruitment';
    if (ctx.includes('train') || ctx.includes('probat')) return 'training';
    if (ctx.includes('attend') || ctx.includes('payroll') || ctx.includes('salary')) return 'attendance';
    if (ctx.includes('insur')) return 'insurance';
    if (ctx.includes('inbound') || ctx.includes('material-picking') || ctx.includes('batch-packing')) return 'logistics';
    if (ctx.includes('invent') || ctx.includes('wareh') || ctx.includes('stock')) return 'inventory';
    if (ctx.includes('standard')) return 'standards';
    if (ctx.includes('defect') || ctx.includes('qa') || ctx.includes('qc') || ctx.includes('bom')) return 'qa';
    if (ctx.includes('crm') || ctx.includes('complaint')) return 'crm';
    if (ctx.includes('supplier') || ctx.includes('purchase')) return 'suppliers';
    if (ctx.includes('approval')) return 'approvals';
    if (ctx.includes('advance') || ctx.includes('tam-ung') || ctx.includes('tam_ung') || ctx.includes('settlement')) return 'advances';
    if (ctx.includes('categor')) return 'categories';
    if (ctx.includes('task') || ctx.includes('req')) return 'tasks';
    if (ctx.includes('doc') || ctx.includes('meet')) return 'documents';
    if (ctx.includes('shift') || ctx.includes('secur')) return 'security';
  }

  // 2. Tra cứu theo activeMenuKey chính xác từ Sidebar (Ưu tiên cao nhất cho chức năng cụ thể đang mở)
  if (activeMenuKey) {
    const m = activeMenuKey.toLowerCase().trim();
    if (m === 'mkt_plan' || m === 'marketing-plan' || m === 'planing-1111') return 'marketing-plan';
    if (m === 'sales_plan') return 'sales-plan';
    if (m === 'competitors') return 'competitors';
    if (m === 'market-analysis' || m === 'market_analysis') return 'market-analysis';
    if (m === 'events') return 'events';
    if (m === 'dealers' || m === 'partners') return 'dealers';
    if (m === 'brand' || m === 'brand-identity') return 'brand';
    if (m === 'products' || m === 'product') return 'products';
    if (m === 'employees' || m === 'promotions' || m === 'terminations') return 'employees';
    if (m === 'recruitment' || m === 'interviews') return 'recruitment';
    if (m === 'training' || m === 'probation') return 'training';
    if (m === 'attendance-payroll' || m === 'my_attendance' || m === 'salary-adjustments') return 'attendance';
    if (m === 'insurance') return 'insurance';
    if (m === 'stationery') return 'employees';
    if (m === 'inbound' || m === 'material-picking' || m === 'batch-packing' || m === 'system') return 'logistics';
    if (m === 'inventory' || m === 'inventory_top' || m === 'inventory-reports' || m === 'inventory-optimization' || m === 'audit-logs') return 'inventory';
    if (m === 'standards') return 'standards';
    if (m === 'defects' || m === 'defects-summary' || m === 'bom') return 'qa';
    if (m === 'fac_crm' || m === 'complaints') return 'crm';
    if (m === 'suppliers' || m === 'purchase-orders' || m === 'evaluations') return 'suppliers';
    if (m === 'customers' || m === 'pricing' || m === 'business-results' || m === 'sales-reports' || m === 'internal-reports' || m === 'retail') return 'sales';
    if (m === 'marketing') return 'marketing';
    if (m === 'cashflow' || m === 'dong-tien' || m === 'dong_tien') return 'cashflow';
    if (m === 'advances' || m === 'advance-payments' || m === 'advance-settlements') return 'advances';
    if (m === 'assets' || m === 'debts' || m === 'journal-entries' || m === 'reports') return 'finance';
    if (m === 'approvals') return 'approvals';
    if (m === 'categories') return 'categories';
    if (m === 'my_tasks' || m === 'tasks' || m === 'my_requests') return 'tasks';
    if (m === 'documents' || m === 'doc_library' || m === 'meetings' || m === 'meeting_minutes') return 'documents';
    if (m === 'shifts' || m === 'patrols' || m === 'incidents') return 'security';
    if (m === 'plan' || m === 'users' || m === 'labor-policy') return 'board';
  }

  // 3. Tra cứu theo tiêu đề trang (pageTitle)
  if (pageTitle) {
    const t = pageTitle.toLowerCase().trim();
    if (t.includes('kế hoạch marketing') || (t.includes('lập kế hoạch') && (t.includes('marketing') || activeDeptCode === 'marketing')) || t.includes('ngân sách tiếp thị')) return 'marketing-plan';
    if (t.includes('kế hoạch sale') || t.includes('kế hoạch kinh doanh') || t.includes('kế hoạch bán hàng')) return 'sales-plan';
    if (t.includes('đối thủ') || t.includes('cạnh tranh')) return 'competitors';
    if (t.includes('phân tích thị trường') || t.includes('thị trường')) return 'market-analysis';
    if (t.includes('sự kiện') || t.includes('hội nghị') || t.includes('triển lãm') || t.includes('vietbuild')) return 'events';
    if (t.includes('thương hiệu') || t.includes('brand') || t.includes('logo') || t.includes('nhận diện')) return 'brand';
    if (t.includes('sản phẩm') || t.includes('catalogue') || t.includes('thiết bị vệ sinh') || t.includes('sen vòi') || t.includes('bồn cầu')) return 'products';
    if (t.includes('hồ sơ nhân') || t.includes('danh sách nhân viên') || t.includes('nhân sự') || t.includes('cán bộ')) return 'employees';
    if (t.includes('tuyển dụng') || t.includes('phỏng vấn') || t.includes('ứng viên')) return 'recruitment';
    if (t.includes('thử việc') || t.includes('đào tạo')) return 'training';
    if (t.includes('chấm công') || t.includes('điểm danh') || t.includes('bảng lương') || t.includes('tính lương') || t.includes('thu nhập')) return 'attendance';
    if (t.includes('bảo hiểm') || t.includes('bhxh') || t.includes('bhyt')) return 'insurance';
    if (t.includes('văn phòng phẩm') || t.includes('dụng cụ')) return 'employees';
    if (t.includes('vận hành kho') || t.includes('cấp phát vật tư') || t.includes('dán nhãn') || t.includes('gom hàng')) return 'logistics';
    if (t.includes('hàng hoá') || t.includes('kho hàng') || t.includes('tồn kho') || t.includes('nhập xuất')) return 'inventory';
    if (t.includes('tiêu chuẩn') || t.includes('iso')) return 'standards';
    if (t.includes('hàng lỗi') || t.includes('chất lượng') || t.includes('kiểm định') || t.includes('qa') || t.includes('qc') || t.includes('bom')) return 'qa';
    if (t.includes('khiếu nại') || t.includes('chăm sóc') || t.includes('crm') || t.includes('hotline')) return 'crm';
    if (t.includes('nhà cung cấp') || t.includes('mua hàng') || t.includes('chuỗi cung ứng')) return 'suppliers';
    if (t.includes('đại lý') || t.includes('khách hàng') || t.includes('bán hàng') || t.includes('báo giá') || t.includes('chiết khấu') || t.includes('kinh doanh')) return 'sales';
    if (t.includes('quảng cáo') || t.includes('marketing') || t.includes('chiến dịch') || t.includes('lead')) return 'marketing';
    if (t.includes('dòng tiền') || t.includes('thu chi') || t.includes('cashflow')) return 'cashflow';
    if (t.includes('tạm ứng') || t.includes('hoàn ứng') || t.includes('hoàn tạm ứng')) return 'advances';
    if (t.includes('tài sản') || t.includes('công nợ') || t.includes('tài chính') || t.includes('kế toán') || t.includes('sổ cái')) return 'finance';
    if (t.includes('phê duyệt') || t.includes('tờ trình') || t.includes('ký số')) return 'approvals';
    if (t.includes('danh mục')) return 'categories';
    if (t.includes('công việc') || t.includes('nhiệm vụ') || t.includes('đề xuất cá nhân')) return 'tasks';
    if (t.includes('tài liệu') || t.includes('biên bản') || t.includes('cuộc họp')) return 'documents';
    if (t.includes('an ninh') || t.includes('bảo vệ') || t.includes('ca gác') || t.includes('lịch trực')) return 'security';
    if (t.includes('ban giám đốc') || t.includes('điều hành') || t.includes('chiến lược')) return 'board';
  }

  // 4. Nếu explicitContext là phòng ban chung
  if (explicitContext) {
    const ctx = explicitContext.toLowerCase().trim();
    if (ctx.includes('cashflow') || ctx.includes('dong-tien') || ctx.includes('dong_tien')) return 'cashflow';
    if (ctx.includes('employee') || ctx === 'hr') return 'employees';
    if (ctx.includes('custom') || ctx.includes('sale') || ctx.includes('price') || ctx.includes('retail')) return 'sales';
    if (ctx.includes('market') || ctx.includes('camp') || ctx.includes('lead')) return 'marketing';
    if (ctx.includes('asset') || ctx.includes('debt') || ctx.includes('financ') || ctx.includes('acc') || ctx.includes('tax')) return 'finance';
    if (ctx.includes('board') || ctx.includes('exec') || ctx === 'plan') return 'board';
    return ctx;
  }

  // 5. Tra cứu theo phòng ban (activeDeptCode)
  if (activeDeptCode) {
    const d = activeDeptCode.toLowerCase().trim();
    if (d === 'marketing') return 'marketing';
    if (d === 'sales') return 'sales';
    if (d === 'hr') return 'employees';
    if (d === 'accounting' || d === 'finance') return 'finance';
    if (d === 'warehouse' || d === 'logistics' || d === 'production') return 'inventory';
    if (d === 'qa' || d === 'qc') return 'qa';
    if (d === 'purchase') return 'suppliers';
    if (d === 'cs') return 'crm';
    if (d === 'security') return 'security';
    if (d === 'board') return 'board';
  }

  return 'board';
}

export const DynamicTicker: React.FC<DynamicTickerProps> = ({
  items,
  customNews,
  context,
  pageTitle,
}) => {
  let deptContext;
  try {
    deptContext = useDepartment();
  } catch (_) {
    deptContext = undefined;
  }

  const activeMenu = deptContext?.activeMenuKey || '';
  const activeDept = deptContext?.activeDeptCode || '';

  // Giải quyết context liên quan mật thiết đến nội dung trang
  const resolvedContext = resolveContext(context, pageTitle, activeMenu, activeDept);

  // Dữ liệu thời gian thực từ cơ sở dữ liệu SQLite cho Ban Giám đốc, Bộ phận Nhân sự, Bộ phận QC & Bộ phận Mua hàng
  const [liveBoardItems, setLiveBoardItems] = useState<TickerItem[] | null>(null);
  const [liveHrItems, setLiveHrItems] = useState<TickerItem[] | null>(null);
  const [liveQaItems, setLiveQaItems] = useState<TickerItem[] | null>(null);
  const [liveSuppliersItems, setLiveSuppliersItems] = useState<TickerItem[] | null>(null);
  const [liveAdvancesItems, setLiveAdvancesItems] = useState<TickerItem[] | null>(null);

  useEffect(() => {
    if (resolvedContext === 'advances' && (!items || items.length === 0) && (!customNews || customNews.length === 0)) {
      const fetchAdvancesTicker = () => {
        Promise.all([
          fetch('/api/advance-payments').then((r) => (r.ok ? r.json() : [])).catch(() => []),
          fetch('/api/advance-settlements').then((r) => (r.ok ? r.json() : [])).catch(() => []),
        ]).then(([payRes, setRes]) => {
          const payments = Array.isArray(payRes) ? payRes : [];
          const settlements = Array.isArray(setRes) ? setRes : [];

          const pendingCount = payments.filter((p: any) => p.status === 'pending').length;
          const approvedPayments = payments.filter((p: any) => p.status === 'approved');
          const approvedCount = approvedPayments.length;
          const totalApprovedAmount = approvedPayments.reduce(
            (sum: number, p: any) => sum + (Number(p.amount) || 0),
            0
          );

          const totalActualSpent = settlements.reduce((sum: number, s: any) => sum + (Number(s.actualSpent) || 0), 0);
          const settledCount = settlements.filter((s: any) => s.status === 'settled').length;
          const unsettledCount = settlements.filter(
            (s: any) => s.status === 'unsettled' || s.status === 'processing' || s.status === 'overdue'
          ).length;

          let refundToCollect = 0;
          let extraReimbursement = 0;
          settlements.forEach((s: any) => {
            const actual = Number(s.actualSpent) || 0;
            const adv = Number(s.advanceAmount) || 0;
            if (actual > 0) {
              const diff = actual - adv;
              if (diff < 0) refundToCollect += Math.abs(diff);
              else if (diff > 0) extraReimbursement += diff;
            }
          });

          setLiveAdvancesItems([
            {
              badge: 'ĐỀ NGHỊ TẠM ỨNG (TK 141)',
              badgeColor: 'bg-blue-50 text-blue-700 border-blue-200 font-bold',
              text: `Tổng tạm ứng đã duyệt giải ngân: <strong>${totalApprovedAmount.toLocaleString('vi-VN')} đ</strong> (${approvedCount} phiếu) • Đang chờ xét duyệt: <strong>${pendingCount} phiếu</strong>`,
            },
            {
              badge: 'QUYẾT TOÁN HOÀN ỨNG',
              badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200 font-bold',
              text: `Thực chi đã quyết toán hóa đơn: <strong>${totalActualSpent.toLocaleString('vi-VN')} đ</strong> — Đã tất toán: <strong>${settledCount} hồ sơ</strong> • Đang theo dõi chứng từ: <strong>${unsettledCount} hồ sơ</strong>`,
            },
            {
              badge: 'ĐỐI SOÁT CHÊNH LỆCH THU / BÙ',
              badgeColor: 'bg-amber-50 text-amber-800 border-amber-200 font-bold',
              text: `Cần thu hoàn trả quỹ (TK 111/112): <strong>${refundToCollect.toLocaleString('vi-VN')} đ</strong> • Công ty cần chi bù thêm vượt định mức: <strong>${extraReimbursement.toLocaleString('vi-VN')} đ</strong>`,
            },
            {
              badge: 'QUY ĐỊNH QUẢN LÝ TK 141',
              badgeColor: 'bg-purple-50 text-purple-700 border-purple-200 font-bold',
              text: 'Hoàn ứng chứng từ hợp lệ trong vòng 05 ngày sau khi kết thúc công tác/mua sắm; tự động kết chuyển Sổ nhật ký chung và đối trừ bảng lương cuối kỳ',
            },
          ]);
        });
      };

      fetchAdvancesTicker();
      window.addEventListener('seajong_finance_updated', fetchAdvancesTicker);
      window.addEventListener('storage', fetchAdvancesTicker);
      return () => {
        window.removeEventListener('seajong_finance_updated', fetchAdvancesTicker);
        window.removeEventListener('storage', fetchAdvancesTicker);
      };
    }
  }, [resolvedContext, items, customNews]);

  useEffect(() => {
    if (resolvedContext === 'employees' && (!items || items.length === 0) && (!customNews || customNews.length === 0)) {
      Promise.all([
        fetch('/api/hr/employees?pageSize=200').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/personal-requests?scope=all').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/recruitment/requests').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/recruitment/candidates').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]).then(([empRes, reqRes, recReqRes, recCandRes]) => {
        const emps = Array.isArray(empRes?.employees) ? empRes.employees : [];
        const reqs = Array.isArray(reqRes) ? reqRes : [];
        const recReqs = Array.isArray(recReqRes) ? recReqRes : [];
        const recCands = Array.isArray(recCandRes) ? recCandRes : [];
        if (emps.length === 0 && reqs.length === 0) return;

        const activeEmps = emps.filter((e: any) => String(e.status || '').toLowerCase() !== 'resigned');
        const total = activeEmps.length;
        const probation = activeEmps.filter(
          (e: any) =>
            String(e.status || '').toLowerCase() === 'probation' ||
            String(e.employeeType || '').toLowerCase() === 'probation'
        ).length;
        const official = Math.max(0, total - probation);
        const signed = activeEmps.filter((e: any) => {
          const ct = String(e.contractType || '').toLowerCase().trim();
          return ct && ct !== 'unsigned' && ct !== 'chưa ký hợp đồng' && ct !== 'none';
        }).length;
        const unsigned = Math.max(0, total - signed);
        const pendingReqs = reqs.filter((r: any) => String(r.status || '').toLowerCase() === 'pending');

        setLiveHrItems([
          {
            badge: 'ĐỊNH BIÊN NHÂN SỰ',
            badgeColor: 'bg-rose-50 text-rose-700 border-rose-200 font-bold',
            text: `Tổng số <strong>${total} cán bộ nhân viên</strong> đang làm việc — Nhân sự chính thức: <strong>${official} người</strong> • Đang thử việc: <strong>${probation} người</strong>`,
          },
          {
            badge: 'YÊU CẦU CHỜ DUYỆT',
            badgeColor: 'bg-amber-50 text-amber-800 border-amber-200 font-bold',
            text: `Hiện có <strong>${pendingReqs.length} đơn từ &amp; đề xuất cá nhân</strong> đang ở trạng thái <strong>Chờ phê duyệt</strong> cần xử lý`,
          },
          {
            badge: 'HỢP ĐỒNG LAO ĐỘNG',
            badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200 font-bold',
            text: `Đã ký kết <strong>${signed}/${total} hợp đồng lao động</strong> — Cần rà soát / bổ sung hợp đồng: <strong>${unsigned} nhân sự</strong>`,
          },
          {
            badge: 'TUYỂN DỤNG VÀ ĐÀO TẠO',
            badgeColor: 'bg-blue-50 text-blue-700 border-blue-200 font-bold',
            text: `Đang triển khai <strong>${recReqs.length} yêu cầu tuyển dụng</strong> và tiếp nhận <strong>${recCands.length} hồ sơ ứng viên</strong> trên hệ thống`,
          },
        ]);
      });
    }
  }, [resolvedContext, items, customNews]);

  useEffect(() => {
    if (resolvedContext === 'suppliers' && (!items || items.length === 0) && (!customNews || customNews.length === 0)) {
      Promise.all([
        fetch('/api/plan-finance/purchase-requests?page=1&limit=100').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/plan-finance/purchasing?page=1&limit=100').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/plan-finance/suppliers?page=1&limit=100').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/plan-finance/carriers?page=1&limit=100').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]).then(([prRes, poRes, supRes, carRes]) => {
        const prs = Array.isArray(prRes?.items) ? prRes.items : [];
        const pos = Array.isArray(poRes?.items) ? poRes.items : [];
        const sups = Array.isArray(supRes?.items) ? supRes.items : [];
        const cars = Array.isArray(carRes?.items) ? carRes.items : [];
        if (prs.length === 0 && pos.length === 0 && sups.length === 0 && cars.length === 0) return;

        const pendingPrs = prs.filter((r: any) => r.trangThai === 'chua-xu-ly' || r.trangThai === 'dang-xu-ly').length;
        const donePrs = prs.filter((r: any) => r.trangThai === 'da-xu-ly').length;
        const activePos = pos.filter((o: any) => o.trangThai !== 'cancelled');
        const completedPos = pos.filter((o: any) => o.trangThai === 'completed' || o.trangThai === 'received').length;
        const totalPoValue = activePos.reduce((s: number, o: any) => s + (Number(o.tongTien) || 0), 0);
        const activeSups = sups.filter((s: any) => s.trangThai === 'active').length;
        const activeCars = cars.filter((c: any) => c.trangThai === 'active').length;

        setLiveSuppliersItems([
          {
            badge: 'YÊU CẦU MUA HÀNG',
            badgeColor: 'bg-amber-50 text-amber-800 border-amber-200 font-bold',
            text: `Tổng cộng <strong>${prs.length} phiếu yêu cầu mua hàng</strong> — Chờ xử lý &amp; đang đặt hàng: <strong>${pendingPrs} phiếu</strong> • Đã xử lý hoàn tất: <strong>${donePrs} phiếu</strong>`,
          },
          {
            badge: 'ĐƠN MUA HÀNG (PO)',
            badgeColor: 'bg-blue-50 text-blue-700 border-blue-200 font-bold',
            text: `Quản lý <strong>${activePos.length} đơn mua hàng</strong> với tổng giá trị <strong>${totalPoValue.toLocaleString('vi-VN')} ₫</strong> — Đã nhận hàng / hoàn tất: <strong>${completedPos} đơn</strong>`,
          },
          {
            badge: 'CHUỖI CUNG ỨNG VÀ VẬN TẢI',
            badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200 font-bold',
            text: `Hệ thống đối tác chiến lược: <strong>${activeSups}/${sups.length} nhà cung cấp</strong> đang hợp tác • <strong>${activeCars}/${cars.length} đơn vị vận chuyển</strong> hoạt động ổn định`,
          },
        ]);
      });
    }
  }, [resolvedContext, items, customNews]);

  useEffect(() => {
    if (resolvedContext === 'qa' && (!items || items.length === 0) && (!customNews || customNews.length === 0)) {
      Promise.all([
        fetch('/api/qa/inspections').then((r) => (r.ok ? r.json() : [])).catch(() => []),
        fetch('/api/production/defects').then((r) => (r.ok ? r.json() : [])).catch(() => []),
      ]).then(([insData, defData]) => {
        const inspections = Array.isArray(insData) ? insData : [];
        const defects = Array.isArray(defData) ? defData : [];
        if (inspections.length === 0 && defects.length === 0) return;

        const total = inspections.length;
        const iqcCount = inspections.filter((i: any) => i.type === 'IQC').length;
        const oqcCount = inspections.filter((i: any) => i.type === 'OQC').length;
        const pendingList = inspections.filter((i: any) => i.status === 'Chưa thực hiện');
        const completedList = inspections.filter((i: any) => i.status !== 'Chưa thực hiện');
        const passCount = completedList.filter((i: any) => i.result === 'Đạt').length;
        const partialCount = completedList.filter((i: any) => i.result === 'Lỗi một phần').length;
        const failCount = completedList.filter(
          (i: any) => i.result && i.result !== 'Đạt' && i.result !== 'Lỗi một phần'
        ).length;
        const passRate = completedList.length > 0 ? Math.round((passCount / completedList.length) * 100) : 100;

        const qaDefects = defects.filter((d: any) => (d.reporterDepartment || '').toLowerCase() === 'qa');
        const targetDefects = qaDefects.length > 0 ? qaDefects : defects;
        const pendingDefects = targetDefects.filter((d: any) => d.status !== 'COMPLETED').length;
        const resolvedDefects = targetDefects.filter((d: any) => d.status === 'COMPLETED').length;

        setLiveQaItems([
          {
            badge: 'YÊU CẦU KIỂM ĐỊNH',
            badgeColor: 'bg-amber-50 text-amber-800 border-amber-200 font-bold',
            text: `Đang có <strong>${pendingList.length} phiếu yêu cầu</strong> chờ kiểm định chất lượng — Phân bổ: <strong>${iqcCount} phiếu IQC</strong> &amp; <strong>${oqcCount} phiếu OQC</strong>`,
          },
          {
            badge: 'KẾT QUẢ THẨM ĐỊNH',
            badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200 font-bold',
            text: `Đã hoàn thành <strong>${completedList.length}/${total} phiếu kiểm định</strong> — Đạt chuẩn QC: <strong>${passCount} phiếu</strong>, Tỷ lệ đạt: <strong>${passRate}%</strong> • Lỗi một phần: <strong>${partialCount} phiếu</strong> • Không đạt: <strong>${failCount} phiếu</strong>`,
          },
          {
            badge: 'HỒ SƠ HÀNG LỖI QC',
            badgeColor: 'bg-rose-50 text-rose-700 border-rose-200 font-bold',
            text: `Tổng hợp biên bản hàng lỗi: <strong>${targetDefects.length} hồ sơ</strong> — Đang chờ xử lý: <strong>${pendingDefects} hồ sơ</strong> • Đã xử lý hoàn tất: <strong>${resolvedDefects} hồ sơ</strong>`,
          },
        ]);
      });
    }
  }, [resolvedContext, items, customNews]);

  useEffect(() => {
    if (resolvedContext === 'board' && (!items || items.length === 0) && (!customNews || customNews.length === 0)) {
      const now = new Date();
      const curM = now.getMonth() + 1;
      const curY = now.getFullYear();
      const mStr = String(curM).padStart(2, '0');
      fetch(`/api/bom/overview-stats?period=month&year=${curY}&month=${curM}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!data || !data.periodData) return;
          const p = data.periodData;
          const rev = p.revenue || { actual: 0, target: 0.38, rate: '0.0' };
          const cost = p.cost || { actual: 0, target: 0.55, ratio: '0.0%' };
          const rec = p.receivable || { total: 0, due: 0, safeRate: '100%' };
          const pay = p.payable || { total: 0, due: 0, onTimeRate: '100%' };
          const mCur = (data.monthlyChartData && data.monthlyChartData[curM - 1]) || { seajong: 0, oem: 0 };

          setLiveBoardItems([
            {
              badge: `DOANH THU THUẦN T${curM}`,
              badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
              text: `Doanh thu thực hiện: <strong>${Number(rev.actual).toFixed(2)} tỷ đồng</strong> (Đạt <strong>${rev.rate}%</strong> KH) • Doanh số ký: <strong>${Number(p.actualSales ?? 0).toFixed(2)} tỷ đồng</strong> (${p.contracts ?? '0 đơn hàng'})`,
            },
            {
              badge: 'CƠ CẤU 2 KÊNH',
              badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
              text: `Thương hiệu Seajong: <strong>${Number(mCur.seajong ?? 0).toFixed(2)} tỷ đồng</strong> • Gia công OEM: <strong>${Number(mCur.oem ?? 0).toFixed(2)} tỷ đồng</strong> trong tháng ${mStr}/${curY}`,
            },
            {
              badge: 'CHI PHÍ HOẠT ĐỘNG',
              badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
              text: `Chi phí thực tế: <strong>${Number(cost.actual).toFixed(2)} tỷ đồng</strong> / Hạn mức ${Number(cost.target).toFixed(2)} tỷ • Tỷ lệ CP/DT: <strong>${cost.ratio || '0.0%'}</strong> (${parseFloat(String(cost.ratio || '0')) > 100 ? 'Vượt thu' : parseFloat(String(cost.ratio || '0')) > 85 ? 'Cần kiểm soát' : 'An toàn tối ưu'})`,
            },
            {
              badge: 'CÔNG NỢ KHÁCH HÀNG',
              badgeColor: 'bg-sky-50 text-sky-700 border-sky-200',
              text: `Tổng nợ phải thu: <strong>${Number(rec.total).toFixed(2)} tỷ đồng</strong> (Trong hạn: ${Number(rec.due).toFixed(2)} tỷ, Quá hạn: ${Number(rec.overdue ?? 0).toFixed(2)} tỷ, Tỷ lệ an toàn: <strong>${rec.safeRate || '100%'}</strong>)`,
            },
            {
              badge: 'CÔNG NỢ NHÀ CUNG CẤP',
              badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
              text: `Nợ phải trả: <strong>${Number(pay.total).toFixed(2)} tỷ đồng</strong> (Đến hạn: ${Number(pay.due).toFixed(2)} tỷ, Quá hạn: ${Number(pay.overdue ?? 0) > 0 ? `${Number(pay.overdue).toFixed(2)} tỷ` : '0 đồng'}, Đúng hạn: <strong>${pay.onTimeRate || '100%'}</strong>, Tín nhiệm: <strong>AAA</strong>)`,
            },
            {
              badge: 'SẢN PHẨM CHỦ LỰC',
              badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
              text: 'Sen cây phím đàn hiển thị số chiếm <strong>38%</strong> doanh thu (Lũy kế 4.56 tỷ đồng, tăng trưởng +18.4%)',
            },
            {
              badge: 'VẬN HÀNH VÀ KCS',
              badgeColor: 'bg-teal-50 text-teal-700 border-teal-200',
              text: `Giao hàng đúng hạn OTDR: <strong>${p.otdrRate || '98.5'}%</strong> • KCS chất lượng xuất xưởng: <strong>${p.firstPassYield || '99.4%'}</strong> • Hệ số thanh toán: <strong>2.33 lần</strong>`,
            },
          ]);
        })
        .catch(() => {});
    }
  }, [resolvedContext, items, customNews]);

  // Chọn danh sách items hiển thị
  let displayItems = items || customNews;
  if (!displayItems || displayItems.length === 0) {
    switch (resolvedContext) {
      case 'marketing-plan':
        displayItems = MARKETING_PLAN_TICKER_ITEMS;
        break;
      case 'sales-plan':
        displayItems = SALES_PLAN_TICKER_ITEMS;
        break;
      case 'competitors':
        displayItems = COMPETITORS_TICKER_ITEMS;
        break;
      case 'market-analysis':
        displayItems = MARKET_ANALYSIS_TICKER_ITEMS;
        break;
      case 'events':
        displayItems = EVENTS_TICKER_ITEMS;
        break;
      case 'dealers':
        displayItems = DEALERS_TICKER_ITEMS;
        break;
      case 'brand':
        displayItems = BRAND_TICKER_ITEMS;
        break;
      case 'products':
        displayItems = PRODUCTS_TICKER_ITEMS;
        break;
      case 'employees':
        displayItems = liveHrItems || EMPLOYEES_TICKER_ITEMS;
        break;
      case 'recruitment':
        displayItems = RECRUITMENT_TICKER_ITEMS;
        break;
      case 'training':
        displayItems = TRAINING_TICKER_ITEMS;
        break;
      case 'attendance':
        displayItems = ATTENDANCE_TICKER_ITEMS;
        break;
      case 'insurance':
        displayItems = INSURANCE_TICKER_ITEMS;
        break;
      case 'logistics':
        displayItems = LOGISTICS_TICKER_ITEMS;
        break;
      case 'inventory':
        displayItems = INVENTORY_TICKER_ITEMS;
        break;
      case 'standards':
        displayItems = STANDARDS_TICKER_ITEMS;
        break;
      case 'qa':
        displayItems = liveQaItems || QA_TICKER_ITEMS;
        break;
      case 'crm':
        displayItems = CRM_TICKER_ITEMS;
        break;
      case 'suppliers':
        displayItems = liveSuppliersItems || SUPPLIERS_TICKER_ITEMS;
        break;
      case 'sales':
        displayItems = SALES_TICKER_ITEMS;
        break;
      case 'marketing':
        displayItems = MARKETING_TICKER_ITEMS;
        break;
      case 'finance':
        displayItems = FINANCE_TICKER_ITEMS;
        break;
      case 'advances':
        displayItems = liveAdvancesItems || ADVANCES_TICKER_ITEMS;
        break;
      case 'cashflow':
        displayItems = CASHFLOW_TICKER_ITEMS;
        break;
      case 'approvals':
        displayItems = APPROVALS_TICKER_ITEMS;
        break;
      case 'categories':
        displayItems = CATEGORIES_TICKER_ITEMS;
        break;
      case 'tasks':
        displayItems = TASKS_TICKER_ITEMS;
        break;
      case 'documents':
        displayItems = DOCUMENTS_TICKER_ITEMS;
        break;
      case 'security':
        displayItems = SECURITY_TICKER_ITEMS;
        break;
      case 'customer-portal':
        displayItems = CUSTOMER_PORTAL_TICKER_ITEMS;
        break;
      case 'board':
      default:
        displayItems = liveBoardItems || BOARD_TICKER_ITEMS;
        break;
    }
  }

  return (
    <div className="dynamic-ticker-bar h-8 bg-white/95 backdrop-blur-xs border-b border-slate-200/90 text-slate-700 flex items-center px-3.5 overflow-hidden text-xs select-none shadow-2xs">
      {/* Icon announcement (speaker) */}
      <div className="flex items-center gap-2 pr-3 border-r border-slate-200 shrink-0 z-20 bg-white">
        <div
          className="w-6 h-6 rounded-lg bg-blue-50 text-blue-600 border border-blue-200/70 flex items-center justify-center shadow-3xs"
          title="Thông báo hệ thống Seajong"
        >
          <Volume2 className="w-3.5 h-3.5 text-blue-600 animate-pulse" />
        </div>
      </div>

      {/* Marquee track với gradient fade 2 bên cạnh */}
      <div className="flex-1 overflow-hidden relative">
        <div className="pointer-events-none absolute left-0 top-0 bottom-0 w-6 bg-gradient-to-r from-white to-transparent z-10" />
        <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-10 bg-gradient-to-l from-white to-transparent z-10" />

        <div className="ticker-track flex items-center gap-8 pl-4">
          {[...displayItems, ...displayItems].map((item, idx) => {
            const badgeLabel = item.badge || (item.type && item.type !== 'text' ? item.type.toUpperCase() : 'THÔNG BÁO');
            return (
              <div key={idx} className="flex items-center gap-2 shrink-0">
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-md border font-mono tracking-wide ${
                    item.badgeColor || 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  {badgeLabel}
                </span>
                <span
                  className="text-slate-700 text-xs font-medium"
                  dangerouslySetInnerHTML={{ __html: item.text }}
                />
                <span className="text-slate-300 ml-4 font-bold select-none">•</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default DynamicTicker;
