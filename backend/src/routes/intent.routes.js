import { Router } from 'express';
import { receiveIntent } from '../controllers/intent.controller.js';

const router = Router();

router.post('/intent', receiveIntent);

export default router;
