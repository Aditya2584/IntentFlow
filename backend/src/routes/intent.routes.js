import { Router } from 'express';
import { authenticatePrincipal } from '../middleware/auth.middleware.js';
import { receiveIntent } from '../controllers/intent.controller.js';

const router = Router();

router.post('/intent', authenticatePrincipal, receiveIntent);

export default router;
