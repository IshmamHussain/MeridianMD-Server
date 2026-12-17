import { Router } from 'express';
import {
  findDoctorByUserId,
  getSessionUserFromRequest,
  issueAccessToken,
  verifyJWT,
} from '../middleware/auth.js';

const router = Router();

function serializeUser(userDoc, doctorDoc = null) {
  return {
    id: String(userDoc._id || userDoc.id),
    name: userDoc.name || '',
    email: userDoc.email || '',
    image: userDoc.image || '',
    phone: userDoc.phone || '',
    bio: userDoc.bio || '',
    role: userDoc.role === 'admin' ? 'admin' : userDoc.role === 'operator' ? 'operator' : 'user',
    isSuspended: Boolean(userDoc.isSuspended),
    savedDoctors: Array.isArray(userDoc.savedDoctors) ? userDoc.savedDoctors : [],
    doctorProfile: doctorDoc
      ? {
          id: String(doctorDoc._id),
          department: doctorDoc.department,
          specialtyTitle: doctorDoc.specialtyTitle,
          clinicName: doctorDoc.clinicName,
          city: doctorDoc.city,
          consultationFee: doctorDoc.consultationFee,
          isVerified: Boolean(doctorDoc.isVerified),
          verificationStatus: doctorDoc.verificationStatus || 'Pending',
          licenseNumber: doctorDoc.licenseNumber || '',
        }
      : null,
  };
}

// Exchanges an active BetterAuth session cookie for an Express API JWT + hydrated profile
router.post('/exchange', async (req, res, next) => {
  try {
    const userDoc = await getSessionUserFromRequest(req);
    if (!userDoc) {
      return res.status(401).json({
        success: false,
        code: 'NO_ACTIVE_SESSION',
        message: 'No active authentication session found.',
      });
    }

    if (userDoc.isSuspended) {
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_SUSPENDED',
        message: 'Your CareSync account has been suspended. Please contact support.',
      });
    }

    const doctorDoc = userDoc.role === 'operator' ? await findDoctorByUserId(userDoc._id) : null;
    const token = issueAccessToken(userDoc, doctorDoc);

    return res.json({
      success: true,
      token,
      user: serializeUser(userDoc, doctorDoc),
    });
  } catch (error) {
    return next(error);
  }
});

// Returns the currently authenticated user using Bearer JWT
router.get('/me', verifyJWT, async (req, res) => {
  return res.json({
    success: true,
    user: serializeUser(req.user, req.doctor || null),
  });
});

export default router;
