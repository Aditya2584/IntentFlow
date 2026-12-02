import { Router } from 'express';
import { authenticatePrincipal } from '../middleware/auth.middleware.js';
import { receiveIntent, cancelIntentExecution } from '../controllers/intent.controller.js';

const router = Router();

router.post('/intent', authenticatePrincipal, receiveIntent);
router.post('/intent/cancel', authenticatePrincipal, cancelIntentExecution);

export default router;
