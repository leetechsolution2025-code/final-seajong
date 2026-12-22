import React from 'react';
import { useCompanyInfo } from '../../hooks/useCompanyInfo';

export interface PrintCompanyInfo {
  company_name?: string;
  short_name?: string;
  tax_code?: string;
  address?: string;
  phone?: string;
  email?: string;
  logo_url?: string;
}

export interface PrintCompanyHeaderProps {
  /** Truyền trực tiếp nếu trang cha đã tải sẵn thông tin doanh nghiệp; nếu bỏ trống component tự lấy từ useCompanyInfo */
  company?: PrintCompanyInfo | null;
  /** Hiển thị Quốc hiệu - Tiêu ngữ bên phải (mặc định: true) */
  showNationalMotto?: boolean;
  /** Hiển thị Mã số thuế (mặc định: true) */
  showTaxCode?: boolean;
}

export const PrintCompanyHeader: React.FC<PrintCompanyHeaderProps> = ({
  company: propCompany,
  showNationalMotto = true,
  showTaxCode = false,
}) => {
  const hookCompany = useCompanyInfo();
  const company: PrintCompanyInfo = propCompany || hookCompany || {};

  return (
    <div
      className="print-doc-header"
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        paddingBottom: '12px',
        borderBottom: '2px solid #003087',
        gap: '16px',
      }}
    >
      <div
        className="print-doc-header-left"
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: '12px',
          flex: '1 1 auto',
          minWidth: 0,
          maxWidth: showNationalMotto ? '62%' : '100%',
        }}
      >
        {company.logo_url ? (
          <img
            src={company.logo_url}
            alt={company.short_name || 'Logo'}
            style={{
              height: '46px',
              maxHeight: '46px',
              maxWidth: '110px',
              objectFit: 'contain',
              flexShrink: 0,
              marginTop: '2px',
            }}
          />
        ) : (
          <div
            style={{
              width: '42px',
              height: '42px',
              borderRadius: '6px',
              backgroundColor: '#003087',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 900,
              fontSize: '0.9rem',
              letterSpacing: '0.5px',
              flexShrink: 0,
              marginTop: '2px',
            }}
          >
            SJ
          </div>
        )}
        <div style={{ minWidth: 0, flex: 1 }}>
          <div
            className="print-company-name"
            style={{
              fontSize: '0.82rem',
              fontWeight: 800,
              textTransform: 'uppercase',
              color: '#003087',
              lineHeight: 1.25,
              wordBreak: 'break-word',
            }}
          >
            {company.company_name || 'CÔNG TY CỔ PHẦN SEAJONG VIỆT NAM'}
          </div>
          <div
            className="print-company-branch"
            style={{
              fontSize: '0.71rem',
              fontWeight: 400,
              color: '#475569',
              marginTop: '3px',
              lineHeight: 1.35,
              wordBreak: 'break-word',
              overflowWrap: 'break-word',
              whiteSpace: 'normal',
            }}
          >
            Địa chỉ: {company.address || 'Sàn dịch vụ thương mại tầng 1, chung cư CT3, Khu nhà ở Cầu Diễn, Phường Phú Diễn, Thành Phố Hà Nội, Việt Nam'}
          </div>
          <div
            className="print-company-sub"
            style={{
              fontSize: '0.71rem',
              fontWeight: 400,
              color: '#64748b',
              marginTop: '2px',
              lineHeight: 1.35,
              wordBreak: 'break-word',
              overflowWrap: 'break-word',
              whiteSpace: 'normal',
            }}
          >
            ĐT: {company.phone || '0931339343 | 1900 633 862'} | Email: {company.email || 'contact@seajong.com'}
            {showTaxCode && company.tax_code ? ` | MST: ${company.tax_code}` : ''}
          </div>
        </div>
      </div>

      {showNationalMotto && (
        <div
          className="print-doc-header-right"
          style={{
            textAlign: 'center',
            flexShrink: 0,
            minWidth: '205px',
          }}
        >
          <div
            style={{
              fontSize: '0.74rem',
              fontWeight: 700,
              textTransform: 'uppercase',
              color: '#0f172a',
              lineHeight: 1.3,
            }}
          >
            CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
          </div>
          <div
            style={{
              fontSize: '0.74rem',
              fontWeight: 700,
              fontStyle: 'italic',
              color: '#0f172a',
              marginTop: '2px',
            }}
          >
            Độc lập - Tự do - Hạnh phúc
          </div>
          <div
            style={{
              width: '90px',
              height: '1px',
              backgroundColor: '#334155',
              margin: '4px auto 0',
            }}
          />
        </div>
      )}
    </div>
  );
};
