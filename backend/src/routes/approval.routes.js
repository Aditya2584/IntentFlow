import { Router } from 'express';
import { authenticatePrincipal } from '../middleware/auth.middleware.js';
import {
  approveRequest,
  createApproval,
  getApprovalStatus,
  listApprovals,
  rejectRequest,
} from '../controllers/approval.controller.js';

const router = Router();

router.use('/approvals', authenticatePrincipal);

router.post('/approvals', createApproval);
router.get('/approvals', listApprovals);
router.get('/approvals/:requestId', getApprovalStatus);
router.post('/approvals/:requestId/approve', approveRequest);
router.post('/approvals/:requestId/reject', rejectRequest);

export default router;
