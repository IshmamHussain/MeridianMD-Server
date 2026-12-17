import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { getCollections } from '../config/db.js';
import { verifyJWT } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';

const router = Router();

router.use(verifyJWT);

// GET /api/profile — Current user's full profile
router.get('/', async (req, res) => {
  return res.json({
    success: true,
    profile: {
      id: req.user.id,
      name: req.user.name,
      email: req.user.email,
      image: req.user.image,
      phone: req.user.phone,
      bio: req.user.bio,
      role: req.user.role,
      savedDoctors: req.user.savedDoctors || [],
    },
  });
});

// PATCH /api/profile — Update personal info, phone, bio, avatar URL
router.patch('/', async (req, res, next) => {
  try {
    const { name, phone, bio, image } = req.body || {};
    const updates = { updatedAt: new Date() };

    if (typeof name === 'string' && name.trim().length >= 2) {
      updates.name = name.trim().slice(0, 120);
    }
    if (typeof phone === 'string') {
      updates.phone = phone.trim().slice(0, 30);
    }
    if (typeof bio === 'string') {
      updates.bio = bio.trim().slice(0, 800);
    }
    if (typeof image === 'string') {
      updates.image = image.trim().slice(0, 600);
    }

    const { users, doctors } = getCollections();
    await users.updateOne({ _id: req.user.objectId }, { $set: updates });

    // Keep linked doctor profile name/avatar synchronized if operator
    if (req.user.role === 'operator' && (updates.name || updates.image)) {
      const doctorSync = {};
      if (updates.name) doctorSync.name = updates.name;
      if (updates.image) doctorSync.image = updates.image;
      await doctors.updateOne({ userId: req.user.id }, { $set: doctorSync });
    }

    const updated = await users.findOne(
      { _id: req.user.objectId },
      { projection: { name: 1, email: 1, image: 1, phone: 1, bio: 1, role: 1, savedDoctors: 1 } }
    );

    return res.json({
      success: true,
      message: 'Profile updated successfully.',
      profile: {
        id: String(updated._id),
        name: updated.name || '',
        email: updated.email || '',
        image: updated.image || '',
        phone: updated.phone || '',
        bio: updated.bio || '',
        role: updated.role || 'user',
        savedDoctors: updated.savedDoctors || [],
      },
    });
  } catch (error) {
    return next(error);
  }
});

// GET /api/profile/saved-doctors — Distinction: Saved Specialists / Wishlist
router.get('/saved-doctors', async (req, res, next) => {
  try {
    const savedIds = (req.user.savedDoctors || []).filter((id) => ObjectId.isValid(id));
    if (savedIds.length === 0) {
      return res.json({ success: true, doctors: [] });
    }

    const { doctors } = getCollections();
    const list = await doctors
      .find(
        { _id: { $in: savedIds.map((id) => new ObjectId(id)) }, isSuspended: { $ne: true } },
        {
          projection: {
            name: 1,
            image: 1,
            department: 1,
            specialtyTitle: 1,
            clinicName: 1,
            city: 1,
            consultationFee: 1,
            averageRating: 1,
            reviewCount: 1,
            experienceYears: 1,
            consultationModes: 1,
            isVerified: 1,
          },
        }
      )
      .toArray();

    return res.json({
      success: true,
      doctors: list.map((d) => ({
        id: String(d._id),
        name: d.name,
        image: d.image || '',
        department: d.department,
        specialtyTitle: d.specialtyTitle,
        clinicName: d.clinicName,
        city: d.city,
        consultationFee: Number(d.consultationFee || 0),
        averageRating: Number((d.averageRating || 0).toFixed(1)),
        reviewCount: Number(d.reviewCount || 0),
        experienceYears: Number(d.experienceYears || 0),
        consultationModes: d.consultationModes || ['In-Person', 'Online'],
        isVerified: Boolean(d.isVerified),
      })),
    });
  } catch (error) {
    return next(error);
  }
});

// POST /api/profile/saved-doctors/:doctorId — Toggle bookmark in Saved Specialists wishlist
router.post('/saved-doctors/:doctorId', async (req, res, next) => {
  try {
    const { doctorId } = req.params;
    if (!ObjectId.isValid(doctorId)) {
      throw new HttpError(400, 'Invalid specialist ID.', 'INVALID_ID');
    }

    const { users } = getCollections();
    const current = Array.isArray(req.user.savedDoctors) ? req.user.savedDoctors : [];
    const exists = current.includes(doctorId);

    await users.updateOne(
      { _id: req.user.objectId },
      exists
        ? { $pull: { savedDoctors: doctorId }, $set: { updatedAt: new Date() } }
        : { $addToSet: { savedDoctors: doctorId }, $set: { updatedAt: new Date() } }
    );

    const nextSaved = exists ? current.filter((id) => id !== doctorId) : [...current, doctorId];

    return res.json({
      success: true,
      saved: !exists,
      savedDoctors: nextSaved,
      message: exists ? 'Removed from saved specialists.' : 'Saved specialist to your wishlist.',
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
