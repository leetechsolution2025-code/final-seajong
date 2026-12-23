import React from 'react';
import { StandardPage } from '../../components/layout/StandardPage';
import { FinanceOverviewView } from '../departments/finance/FinanceOverviewView';
import { useToast } from '../../components/ui/Toast';

export interface FinanceOverviewPageProps {
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
  onNavigate?: (navId: string) => void;
}

export const FinanceOverviewPage: React.FC<FinanceOverviewPageProps> = ({
  onShowToast,
  onNavigate,
}) => {
  const toastCtx = useToast();
  const handleShowToast = (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    message: string
  ) => {
    if (onShowToast) onShowToast(type, title, message);
    else toastCtx[type]?.(title, message);
  };

  return (
    <div className="finance-overview-page h-full">
      <StandardPage
        title="Tổng quan Tài chính – Kế toán"
        description="Trung tâm điều hành dòng tiền, giám sát quỹ tiền mặt, ngân hàng, công nợ và lệnh chi tiền"
        icon="bi-speedometer2"
        color="blue"
        badge="ĐIỀU HÀNH DÒNG TIỀN"
        tickerContext="finance"
        cardPadding="p-0"
        useCard={true}
      >
        <FinanceOverviewView
          onShowToast={handleShowToast}
          onNavigate={onNavigate}
        />
      </StandardPage>
    </div>
  );
};

export default FinanceOverviewPage;
