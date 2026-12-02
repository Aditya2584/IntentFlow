import { Router } from 'express';
import { authenticatePrincipal } from '../middleware/auth.middleware.js';
import {
  constructFromApproval,
  getWorkflow,
  getWorkflows,
} from '../controllers/workflow.controller.js';

const router = Router();

router.use('/workflows', authenticatePrincipal);

router.get('/workflows', getWorkflows);
router.get('/workflows/:workflowId', getWorkflow);
router.post('/workflows/from-approval/:requestId', constructFromApproval);

export default router;
