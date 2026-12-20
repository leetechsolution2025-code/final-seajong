import express from 'express';
import {
  db,
  getAdaptiveYScaleMax,
  readVietnameseCurrency,
  numberToVietnameseWords,
} from './financeCore.js';
import financeCashDebtRouter from './routes/financeCashDebtRouter.js';
import financeJournalRouter from './routes/financeJournalRouter.js';
import financePaymentAdvanceRouter from './routes/financePaymentAdvanceRouter.js';

export {
  db,
  getAdaptiveYScaleMax,
  readVietnameseCurrency,
  numberToVietnameseWords,
};

const router = express.Router();
router.use(financeCashDebtRouter);
router.use(financeJournalRouter);
router.use(financePaymentAdvanceRouter);

export default router;
