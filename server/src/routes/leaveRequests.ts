import { Router } from 'express';
import {
  createStaffRequest,
  getStaffRequests,
  getStaffRequestById,
  updateStaffRequest,
  deleteStaffRequest,
  getSupervisorTeam,
  checkSwapFeasibilityHandler,
} from '../controllers/leaveRequestsController';
import { authenticateJWT } from '../middlewares/auth';

const router = Router();

router.post('/', authenticateJWT, createStaffRequest);
router.post('/swap-feasibility', authenticateJWT, checkSwapFeasibilityHandler);
router.get('/', authenticateJWT, getStaffRequests);
router.get('/team', authenticateJWT, getSupervisorTeam);
router.get('/:id', authenticateJWT, getStaffRequestById);
router.put('/:id', authenticateJWT, updateStaffRequest);
router.delete('/:id', authenticateJWT, deleteStaffRequest);

export default router;
