import { Router } from 'express';
import { createAllocation, getAllocationGroups, getAllocations, previewAllocationPayload } from '../controllers/allocationController';

const router = Router();

router.get('/groups', getAllocationGroups);
router.post('/payload', previewAllocationPayload);
router.post('/', createAllocation);
router.get('/', getAllocations);

export default router;
