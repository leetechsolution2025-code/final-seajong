import React, { useState } from 'react';
import { StandardPage } from '../../components/layout/StandardPage';
import { GeneralJournalView } from '../departments/finance/GeneralJournalView';
import type { TickerItem } from '../../components/layout/DynamicTicker';

export interface FinanceJournalPageProps {
  onShowToast?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
}

export const FinanceJournalPage: React.FC<FinanceJournalPageProps> = ({ onShowToast }) => {
  const [tickerNews, setTickerNews] = useState<TickerItem[]>([]);

  return (
    <div className="finance-journal-page h-full">
      <StandardPage
        title="Sổ nhật ký chung"
        description="Quản lý và ghi nhận toàn bộ các bút toán phát sinh trong kỳ theo mẫu số S03a-DN"
        icon="bi-journal-text"
        color="indigo"
        badge="MẪU S03a-DN"
        tickerContext="finance"
        customTickerNews={tickerNews.length > 0 ? tickerNews : undefined}
        cardPadding="p-0"
        useCard={true}
      >
        <GeneralJournalView onShowToast={onShowToast} onTickerNewsChange={setTickerNews} />
      </StandardPage>
    </div>
  );
};

export default FinanceJournalPage;
