import React from 'react';

export interface SignatureRole {
  title: string;
  subtitle?: string;
  name?: string;
  note?: string;
}

export interface PrintSignatureBlockProps {
  roles: SignatureRole[];
  dateText?: string;
  gapPx?: number;
  signatureSpacePx?: number;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Khối chữ ký chuẩn mẫu chứng từ A4 (TT 99/2025/TT-BTC) dùng chung cho tất cả phiếu in
 */
export const PrintSignatureBlock: React.FC<PrintSignatureBlockProps> = ({
  roles,
  dateText,
  gapPx = 8,
  signatureSpacePx = 56,
  className = '',
  style,
}) => {
  if (!roles || roles.length === 0) return null;

  return (
    <div className={className} style={{ marginTop: 18, pageBreakInside: 'avoid', ...style }}>
      {dateText && (
        <div
          style={{
            textAlign: 'right',
            fontStyle: 'italic',
            fontSize: '12px',
            marginBottom: 8,
            color: '#1e293b',
          }}
        >
          {dateText}
        </div>
      )}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${roles.length}, minmax(0, 1fr))`,
          gap: `${gapPx}px`,
          textAlign: 'center',
          alignItems: 'start',
        }}
      >
        {roles.map((role, idx) => (
          <div key={`${role.title}-${idx}`} style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: '12px', color: '#0f172a', lineHeight: 1.3 }}>
              {role.title}
            </div>
            <div style={{ fontStyle: 'italic', fontSize: '11px', color: '#475569', marginTop: 2 }}>
              {role.subtitle ?? '(Ký, họ tên)'}
            </div>
            <div style={{ height: `${signatureSpacePx}px` }} />
            {role.name && (
              <div style={{ fontWeight: 700, fontSize: '12px', color: '#0f172a' }}>{role.name}</div>
            )}
            {role.note && (
              <div style={{ fontSize: '10.5px', color: '#64748b', marginTop: 2 }}>{role.note}</div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
