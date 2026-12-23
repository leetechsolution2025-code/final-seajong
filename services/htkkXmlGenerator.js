/**
 * Bộ sinh file XML Tờ khai thuế chuẩn định dạng HTKK / Tổng cục Thuế (Thông tư 80/2021/TT-BTC)
 * Hỗ trợ 3 mẫu tờ khai chính thức:
 *  - 01/GTGT (Mã tờ khai: 842) — Thuế Giá trị gia tăng khấu trừ
 *  - 05/KK-TNCN (Mã tờ khai: 866) — Khấu trừ Thuế Thu nhập cá nhân
 *  - 03/TNDN (Mã tờ khai: 858) — Quyết toán / Tạm tính Thuế Thu nhập doanh nghiệp (Luật 67/2025: 15%/17%/20%)
 */

export function escapeXml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function sanitizeTaxCode(raw) {
  return String(raw ?? '').replace(/[^0-9-]/g, '').trim() || '0111509681';
}

function fmtDateISOToVN(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(String(isoDate))) {
    const now = new Date();
    return `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
  }
  const [y, m, d] = String(isoDate).slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function buildPeriodMeta({ year, quarter, month, isAnnual = false }) {
  const y = Number(year) || new Date().getFullYear();
  if (isAnnual) {
    return {
      kieuKy: 'Y',
      kyKKhai: `${y}`,
      kyKKhaiTuNgay: `01/01/${y}`,
      kyKKhaiDenNgay: `31/12/${y}`,
      fileSuffix: `NAM_${y}`,
    };
  }
  if (month && Number(month) >= 1 && Number(month) <= 12) {
    const m = Number(month);
    const lastDay = new Date(y, m, 0).getDate();
    const mm = String(m).padStart(2, '0');
    return {
      kieuKy: 'M',
      kyKKhai: `${mm}/${y}`,
      kyKKhaiTuNgay: `01/${mm}/${y}`,
      kyKKhaiDenNgay: `${String(lastDay).padStart(2, '0')}/${mm}/${y}`,
      fileSuffix: `T${mm}_${y}`,
    };
  }
  const q = Math.min(4, Math.max(1, Number(quarter) || 4));
  const startMonth = (q - 1) * 3 + 1;
  const endMonth = q * 3;
  const lastDay = new Date(y, endMonth, 0).getDate();
  return {
    kieuKy: 'Q',
    kyKKhai: `Q${q}/${y}`,
    kyKKhaiTuNgay: `01/${String(startMonth).padStart(2, '0')}/${y}`,
    kyKKhaiDenNgay: `${String(lastDay).padStart(2, '0')}/${String(endMonth).padStart(2, '0')}/${y}`,
    fileSuffix: `Q${q}_${y}`,
  };
}

function buildCommonHeader({ company, maTKhai, tenTKhai, pbanTKhaiXML, periodMeta, ngayLap }) {
  const mst = sanitizeTaxCode(company?.taxCode);
  const tenNNT = escapeXml(company?.name || 'CÔNG TY CỔ PHẦN SEAJONG VIỆT NAM');
  const dchiNNT = escapeXml(company?.address || 'Hà Nội, Việt Nam');
  const dthoaiNNT = escapeXml(String(company?.phone || '').split('|')[0].trim());
  const emailNNT = escapeXml(company?.email || 'contact@seajong.com');
  const tenNguoiKy = escapeXml(company?.legalRep || 'Lê Công Vụ');
  const ngayLapVN = fmtDateISOToVN(ngayLap);

  return `    <TTinChung>
      <TTinDVu>
        <maDVu>HTKK</maDVu>
        <tenDVu>HỖ TRỢ KÊ KHAI THUẾ (SEAJONG ERP)</tenDVu>
        <pbanDVu>5.3.0</pbanDVu>
        <ttinNhaCCapDVu>SEAJONG_ERP_2026</ttinNhaCCapDVu>
      </TTinDVu>
      <TTinTKhaiThue>
        <TKhaiThue>
          <maTKhai>${maTKhai}</maTKhai>
          <tenTKhai>${escapeXml(tenTKhai)}</tenTKhai>
          <moTaBMau>(Ban hành kèm theo Thông tư số 80/2021/TT-BTC ngày 29/9/2021 của Bộ Tài chính)</moTaBMau>
          <pbanTKhaiXML>${pbanTKhaiXML}</pbanTKhaiXML>
          <loaiTKhai>C</loaiTKhai>
          <soLan>0</soLan>
          <KyKKhaiThue>
            <kieuKy>${periodMeta.kieuKy}</kieuKy>
            <kyKKhai>${periodMeta.kyKKhai}</kyKKhai>
            <kyKKhaiTuNgay>${periodMeta.kyKKhaiTuNgay}</kyKKhaiTuNgay>
            <kyKKhaiDenNgay>${periodMeta.kyKKhaiDenNgay}</kyKKhaiDenNgay>
            <kyKKhaiTuThang/>
            <kyKKhaiDenThang/>
          </KyKKhaiThue>
          <maCQTNoiNop>10100</maCQTNoiNop>
          <tenCQTNoiNop>Cục Thuế Thành phố Hà Nội</tenCQTNoiNop>
          <ngayLapTKhai>${ngayLapVN}</ngayLapTKhai>
          <GiaHan>
            <maLyDoGiaHan/>
            <lyDoGiaHan/>
          </GiaHan>
          <nguoiKy>${tenNguoiKy}</nguoiKy>
          <ngayKy>${ngayLapVN}</ngayKy>
          <nganhNgheKD>Bán buôn, sản xuất thiết bị vệ sinh và nội thất</nganhNgheKD>
        </TKhaiThue>
        <NNT>
          <mst>${mst}</mst>
          <tenNNT>${tenNNT}</tenNNT>
          <dchiNNT>${dchiNNT}</dchiNNT>
          <phuongXa/>
          <maHuyenNNT/>
          <tenHuyenNNT/>
          <maTinhNNT>101</maTinhNNT>
          <tenTinhNNT>Thành phố Hà Nội</tenTinhNNT>
          <dthoaiNNT>${dthoaiNNT}</dthoaiNNT>
          <faxNNT/>
          <emailNNT>${emailNNT}</emailNNT>
        </NNT>
      </TTinTKhaiThue>
    </TTinChung>`;
}

/**
 * 1. Sinh XML Tờ khai 01/GTGT (Mã tờ khai 842 — TT 80/2021/TT-BTC)
 */
export function buildVat01GtgtXml({ company, year, quarter, month, data }) {
  const periodMeta = buildPeriodMeta({ year, quarter, month, isAnnual: false });
  const mst = sanitizeTaxCode(company?.taxCode);
  const n = (v) => Math.max(0, Math.round(Number(v) || 0));

  const ct22 = n(data?.c22);
  const ct23 = n(data?.c23);
  const ct24 = n(data?.c24);
  const ct25 = n(data?.c25);
  const ct26 = n(data?.c26);
  const ct29 = n(data?.c29);
  const ct30 = n(data?.c30);
  const ct31 = n(data?.c31);
  const ct32 = n(data?.c32 ?? data?.c34);
  const ct33 = n(data?.c33 ?? data?.c35);
  const ct27 = ct29 + ct30 + ct32;
  const ct28 = ct31 + ct33;
  const ct34 = ct26 + ct27;
  const ct35 = ct28;
  const ct36 = ct35 - ct25;
  const ct40a = Math.max(0, ct35 - ct22 - ct25);
  const ct40 = ct40a;
  const ct41 = Math.max(0, ct22 + ct25 - ct35);
  const ct43 = ct41;
  const ct21 = ct23 === 0 && ct34 === 0 && ct25 === 0 && ct35 === 0 ? 1 : 0;

  const header = buildCommonHeader({
    company,
    maTKhai: '842',
    tenTKhai: 'TỜ KHAI THUẾ GIÁ TRỊ GIA TĂNG (Mẫu số 01/GTGT)',
    pbanTKhaiXML: '2.7.5',
    periodMeta,
  });

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<HSoThueDTu xmlns="http://kekhaithue.gdt.gov.vn/TKhaiThue" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <HSoKhaiThue id="ID_1">
${header}
    <CTieuTKhaiChinh>
      <Header>
        <ma_nganh_nghe>00000</ma_nganh_nghe>
        <ten_nganh_nghe>Hoạt động sản xuất kinh doanh thông thường</ten_nganh_nghe>
      </Header>
      <ct21>${ct21}</ct21>
      <ct22>${ct22}</ct22>
      <GiaTriVaThueGTGTHHDVMuaVao>
        <ct23>${ct23}</ct23>
        <ct23a>0</ct23a>
        <ct24>${ct24}</ct24>
        <ct24a>0</ct24a>
      </GiaTriVaThueGTGTHHDVMuaVao>
      <ct25>${ct25}</ct25>
      <ct26>${ct26}</ct26>
      <HHDVBRaChiuThueGTGT>
        <ct27>${ct27}</ct27>
        <ct28>${ct28}</ct28>
      </HHDVBRaChiuThueGTGT>
      <ct29>${ct29}</ct29>
      <HHDVBRaChiuTSuat5>
        <ct30>${ct30}</ct30>
        <ct31>${ct31}</ct31>
      </HHDVBRaChiuTSuat5>
      <HHDVBRaChiuTSuat10>
        <ct32>${ct32}</ct32>
        <ct33>${ct33}</ct33>
      </HHDVBRaChiuTSuat10>
      <ct32a>0</ct32a>
      <TongDThuVaThueGTGTHHDVBRa>
        <ct34>${ct34}</ct34>
        <ct35>${ct35}</ct35>
      </TongDThuVaThueGTGTHHDVBRa>
      <ct36>${ct36}</ct36>
      <ct37>0</ct37>
      <ct38>0</ct38>
      <ct39a>0</ct39a>
      <ct40a>${ct40a}</ct40a>
      <ct40b>0</ct40b>
      <ct40>${ct40}</ct40>
      <ct41>${ct41}</ct41>
      <ct42>0</ct42>
      <ct43>${ct43}</ct43>
    </CTieuTKhaiChinh>
    <PLuc/>
  </HSoKhaiThue>
</HSoThueDTu>
`;

  return {
    xml,
    fileName: `ETAX_${mst}_01GTGT_${periodMeta.fileSuffix}.xml`,
    maTKhai: '842',
  };
}

/**
 * 2. Sinh XML Tờ khai 05/KK-TNCN (Mã tờ khai 866 — TT 80/2021/TT-BTC & NQ 110/2025)
 */
export function buildPit05KkTncnXml({ company, year, quarter, month, data }) {
  const periodMeta = buildPeriodMeta({ year, quarter, month, isAnnual: false });
  const mst = sanitizeTaxCode(company?.taxCode);
  const n = (v) => Math.max(0, Math.round(Number(v) || 0));

  const ct21 = n(data?.totalEmployees);
  const ct22 = ct21;
  const ct24 = n(data?.taxedEmployees);
  const ct26 = n(data?.totalGrossIncome);
  const ct27 = ct26;
  const ct29 = n(data?.taxableIncomeWithheld ?? data?.totalGrossIncome);
  const ct30 = ct29;
  const ct32 = n(data?.totalPitTax);
  const ct33 = ct32;

  const header = buildCommonHeader({
    company,
    maTKhai: '866',
    tenTKhai: 'TỜ KHAI KHẤU TRỪ THUẾ THU NHẬP CÁ NHÂN (Mẫu số 05/KK-TNCN)',
    pbanTKhaiXML: '2.6.2',
    periodMeta,
  });

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<HSoThueDTu xmlns="http://kekhaithue.gdt.gov.vn/TKhaiThue" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <HSoKhaiThue id="ID_1">
${header}
    <CTieuTKhaiChinh>
      <ct21>${ct21}</ct21>
      <ct22>${ct22}</ct22>
      <ct23>0</ct23>
      <ct24>${ct24}</ct24>
      <ct25>0</ct25>
      <ct26>${ct26}</ct26>
      <ct27>${ct27}</ct27>
      <ct28>0</ct28>
      <ct29>${ct29}</ct29>
      <ct30>${ct30}</ct30>
      <ct31>0</ct31>
      <ct32>${ct32}</ct32>
      <ct33>${ct33}</ct33>
      <ct34>0</ct34>
    </CTieuTKhaiChinh>
    <PLuc/>
  </HSoKhaiThue>
</HSoThueDTu>
`;

  return {
    xml,
    fileName: `ETAX_${mst}_05KKTNCN_${periodMeta.fileSuffix}.xml`,
    maTKhai: '866',
  };
}

/**
 * 3. Sinh XML Tờ khai 03/TNDN (Mã tờ khai 858 — TT 80/2021/TT-BTC & Luật 67/2025: 15%/17%/20%)
 */
export function buildCit03TndnXml({ company, year, quarter, isAnnual = false, data }) {
  const periodMeta = buildPeriodMeta({ year, quarter, isAnnual });
  const mst = sanitizeTaxCode(company?.taxCode);
  const n = (v) => Math.round(Number(v) || 0);
  const pos = (v) => Math.max(0, Math.round(Number(v) || 0));

  const accountingProfit = n(data?.accountingProfit ?? data?.taxableProfit);
  const nonDeductible = pos(data?.nonDeductibleExpense);
  const taxableProfit = pos(data?.taxableProfit ?? (accountingProfit + nonDeductible));
  const citRate = Number(data?.citRate) || 17;
  const citPayable = pos(data?.citPayable ?? Math.round((taxableProfit * citRate) / 100));
  const paidAmount = pos(data?.paidAmount);
  const remaining = Math.max(0, citPayable - paidAmount);

  const header = buildCommonHeader({
    company,
    maTKhai: '858',
    tenTKhai: isAnnual
      ? 'TỜ KHAI QUYẾT TOÁN THUẾ THU NHẬP DOANH NGHIỆP (Mẫu số 03/TNDN)'
      : 'TỜ KHAI THUẾ THU NHẬP DOANH NGHIỆP TẠM TÍNH (Mẫu số 03/TNDN)',
    pbanTKhaiXML: '2.7.2',
    periodMeta,
  });

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<HSoThueDTu xmlns="http://kekhaithue.gdt.gov.vn/TKhaiThue" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <HSoKhaiThue id="ID_1">
${header}
    <CTieuTKhaiChinh>
      <A1>${accountingProfit}</A1>
      <B1>${nonDeductible}</B1>
      <B2>${nonDeductible}</B2>
      <B4>${nonDeductible}</B4>
      <B8>0</B8>
      <B12>${taxableProfit}</B12>
      <B13>${taxableProfit}</B13>
      <B14>0</B14>
      <C1>${taxableProfit}</C1>
      <C2>0</C2>
      <C3>0</C3>
      <C4>${taxableProfit}</C4>
      <C5>0</C5>
      <C6>${taxableProfit}</C6>
      <C7>${citRate === 20 ? taxableProfit : 0}</C7>
      <C8>${citRate !== 20 ? taxableProfit : 0}</C8>
      <C9>${citRate}</C9>
      <C10>${citPayable}</C10>
      <C11>${citRate === 20 ? citPayable : 0}</C11>
      <C12>${citRate !== 20 ? citPayable : 0}</C12>
      <C16>${citPayable}</C16>
      <D1>${citPayable}</D1>
      <D>${citPayable}</D>
      <E1>${paidAmount}</E1>
      <E>${paidAmount}</E>
      <G1>${remaining}</G1>
      <G>${remaining}</G>
    </CTieuTKhaiChinh>
    <PLuc/>
  </HSoKhaiThue>
</HSoThueDTu>
`;

  return {
    xml,
    fileName: `ETAX_${mst}_03TNDN_${periodMeta.fileSuffix}.xml`,
    maTKhai: '858',
  };
}
