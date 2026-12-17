import { Router } from 'express';
import { createAttendance, getAttendance, getAttendanceById, updateAttendance, deleteAttendance } from '../controllers/attendanceController';
import { authenticateJWT } from '../middlewares/auth';

const router = Router();

router.post('/', authenticateJWT, createAttendance);
router.get('/', authenticateJWT, getAttendance);
router.get('/:id', authenticateJWT, getAttendanceById);
router.put('/:id', authenticateJWT, updateAttendance);
router.delete('/:id', authenticateJWT, deleteAttendance);

export default router;
