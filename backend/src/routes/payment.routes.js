import { Router } from 'express';
import { getPayments } from '../controllers/payment.controller.js';

const router = Router();

router.get('/payments', getPayments);

export default router;
