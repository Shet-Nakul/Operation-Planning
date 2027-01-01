import { Router } from 'express';
import { createSurgery, getSurgeries, getSurgeryById, updateSurgery, deleteSurgery } from '../controllers/surgeriesController';
import { authenticateJWT } from '../middlewares/auth';
import { intIdParam } from '../middlewares/intIdParam';

const router = Router();
router.param('id', intIdParam);

router.post('/', authenticateJWT, createSurgery);
router.get('/', authenticateJWT, getSurgeries);
router.get('/:id', authenticateJWT, getSurgeryById);
router.put('/:id', authenticateJWT, updateSurgery);
router.delete('/:id', authenticateJWT, deleteSurgery);

export default router;
