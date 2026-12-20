import express from 'express';
import accountingLedgerReportRouter from './routes/accountingLedgerReportRouter.js';
import taxInvoiceRouter, { calculatePit2026 } from './routes/taxInvoiceRouter.js';

export { calculatePit2026 };

const router = express.Router();
router.use(accountingLedgerReportRouter);
router.use(taxInvoiceRouter);

export default router;
