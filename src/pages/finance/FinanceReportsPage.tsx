import React from 'react';
import { StandardPage } from '../../components/layout/StandardPage';
import { FinancialReportsView } from '../departments/finance/FinancialReportsView';

export interface FinanceReportsPageProps {
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
}

export const FinanceReportsPage: React.FC<FinanceReportsPageProps> = ({ onShowToast }) => {
  return (
    <div className="finance-reports-page h-full">
      <StandardPage
        title="Hệ thống báo cáo tài chính"
        description="Báo cáo tình hình tài chính, kết quả hoạt động kinh doanh, lưu chuyển tiền tệ"
        icon="bi-file-earmark-bar-graph"
        color="blue"
        badge="TT 99/2025"
        tickerContext="finance"
        cardPadding="p-0"
        useCard={true}
      >
        <FinancialReportsView onShowToast={onShowToast} />
      </StandardPage>
    </div>
  );
};

export default FinanceReportsPage;
