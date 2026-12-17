import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { getCollections } from '../config/db.js';
import { requireRole, verifyJWT } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { invalidateCache } from '../utils/cache.js';

const router = Router();

// All routes in this router require Admin role (Challenge 3)
router.use(verifyJWT, requireRole('admin'));

// GET /api/admin/doctors — All doctor applications & verified specialists
router.get('/doctors', async (req, res, next) => {
  try {
    const { doctors } = getCollections();
    const { status = 'all', search = '' } = req.query;
    const filter = {};
    if (status && status !== 'all') {
      filter.verificationStatus = String(status);
    }
    if (search) {
      const rx = new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: rx }, { email: rx }, { department: rx }, { clinicName: rx }, { licenseNumber: rx }];
    }

    const items = await doctors.find(filter).sort({ createdAt: -1 }).limit(200).toArray();
    return res.json({
      success: true,
      doctors: items.map((d) => ({
        id: String(d._id),
        userId: d.userId,
        name: d.name,
        email: d.email,
        image: d.image || '',
        department: d.department,
        specialtyTitle: d.specialtyTitle,
        clinicName: d.clinicName,
        city: d.city,
        consultationFee: Number(d.consultationFee || 0),
        experienceYears: Number(d.experienceYears || 0),
        qualifications: d.qualifications || '',
        licenseNumber: d.licenseNumber || '',
        licenseDocumentUrl: d.licenseDocumentUrl || '',
        isVerified: Boolean(d.isVerified),
        verificationStatus: d.verificationStatus || 'Pending',
        isSuspended: Boolean(d.isSuspended),
        featured: Boolean(d.featured),
        averageRating: Number((d.averageRating || 0).toFixed(2)),
        reviewCount: Number(d.reviewCount || 0),
        createdAt: d.createdAt,
      })),
    });
  } catch (error) {
    return next(error);
  }
});

// PATCH /api/admin/doctors/:id/verify — Approve/Reject application, toggle verification badge or featured status
router.patch('/doctors/:id/verify', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      throw new HttpError(400, 'Invalid doctor ID.', 'INVALID_ID');
    }

    const { verificationStatus, isVerified, featured } = req.body || {};
    const { doctors } = getCollections();
    const existing = await doctors.findOne({ _id: new ObjectId(id) });
    if (!existing) {
      throw new HttpError(404, 'Doctor profile not found.', 'NOT_FOUND');
    }

    const updates = { updatedAt: new Date() };
    if (verificationStatus && ['Approved', 'Rejected', 'Pending'].includes(verificationStatus)) {
      updates.verificationStatus = verificationStatus;
      updates.isVerified = verificationStatus === 'Approved';
    }
    if (typeof isVerified === 'boolean') {
      updates.isVerified = isVerified;
      if (isVerified && !updates.verificationStatus) {
        updates.verificationStatus = 'Approved';
      }
    }
    if (typeof featured === 'boolean') {
      updates.featured = featured;
    }

    await doctors.updateOne({ _id: existing._id }, { $set: updates });
    invalidateCache('public:');
    const updated = await doctors.findOne({ _id: existing._id });

    return res.json({
      success: true,
      message: `Specialist verification updated (${updated.verificationStatus}).`,
      doctor: {
        id: String(updated._id),
        isVerified: Boolean(updated.isVerified),
        verificationStatus: updated.verificationStatus,
        featured: Boolean(updated.featured),
      },
    });
  } catch (error) {
    return next(error);
  }
});

// PATCH /api/admin/doctors/:id/suspend — Suspend or reactivate a doctor account
router.patch('/doctors/:id/suspend', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      throw new HttpError(400, 'Invalid doctor ID.', 'INVALID_ID');
    }

    const { isSuspended } = req.body || {};
    if (typeof isSuspended !== 'boolean') {
      throw new HttpError(400, 'isSuspended boolean is required.', 'VALIDATION_ERROR');
    }

    const { doctors, users } = getCollections();
    const doc = await doctors.findOne({ _id: new ObjectId(id) });
    if (!doc) {
      throw new HttpError(404, 'Doctor not found.', 'NOT_FOUND');
    }

    const now = new Date();
    const userFilter = ObjectId.isValid(doc.userId)
      ? { $or: [{ _id: new ObjectId(doc.userId) }, { id: doc.userId }] }
      : { $or: [{ _id: doc.userId }, { id: doc.userId }] };

    await Promise.all([
      doctors.updateOne({ _id: doc._id }, { $set: { isSuspended, updatedAt: now } }),
      users.updateOne(userFilter, { $set: { isSuspended, updatedAt: now } }),
    ]);

    return res.json({
      success: true,
      message: isSuspended ? 'Specialist account suspended.' : 'Specialist account reactivated.',
      isSuspended,
    });
  } catch (error) {
    return next(error);
  }
});

// GET /api/admin/users — Manage platform users & roles
router.get('/users', async (req, res, next) => {
  try {
    const { users } = getCollections();
    const { role = 'all', search = '' } = req.query;
    const filter = {};
    if (role && role !== 'all') filter.role = String(role);
    if (search) {
      const rx = new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: rx }, { email: rx }];
    }

    const list = await users
      .find(filter, {
        projection: {
          name: 1,
          email: 1,
          image: 1,
          role: 1,
          phone: 1,
          isSuspended: 1,
          createdAt: 1,
        },
      })
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();

    return res.json({
      success: true,
      users: list.map((u) => ({
        id: String(u._id),
        name: u.name || '',
        email: u.email || '',
        image: u.image || '',
        role: u.role || 'user',
        phone: u.phone || '',
        isSuspended: Boolean(u.isSuspended),
        createdAt: u.createdAt,
      })),
    });
  } catch (error) {
    return next(error);
  }
});

// PATCH /api/admin/users/:id/role — Update user role or suspension
router.patch('/users/:id/role', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { role, isSuspended } = req.body || {};

    if (id === req.user.id) {
      throw new HttpError(400, 'You cannot change your own admin role or suspend yourself.', 'SELF_MODIFICATION');
    }

    const updates = { updatedAt: new Date() };
    if (role !== undefined) {
      if (!['user', 'operator', 'admin'].includes(role)) {
        throw new HttpError(400, 'Invalid role. Allowed: user, operator, admin.', 'INVALID_ROLE');
      }
      updates.role = role;
    }
    if (typeof isSuspended === 'boolean') {
      updates.isSuspended = isSuspended;
    }

    const { users, doctors } = getCollections();
    const filter = ObjectId.isValid(id)
      ? { $or: [{ _id: new ObjectId(id) }, { id }] }
      : { $or: [{ _id: id }, { id }] };

    const result = await users.updateOne(filter, { $set: updates });
    if (result.matchedCount === 0) {
      throw new HttpError(404, 'User not found.', 'NOT_FOUND');
    }

    if (typeof isSuspended === 'boolean') {
      await doctors.updateOne({ userId: id }, { $set: { isSuspended, updatedAt: new Date() } });
    }

    return res.json({
      success: true,
      message: 'User account updated successfully.',
    });
  } catch (error) {
    return next(error);
  }
});

// Department management
router.get('/departments', async (_req, res, next) => {
  try {
    const { departments } = getCollections();
    const items = await departments.find({}).sort({ name: 1 }).toArray();
    return res.json({
      success: true,
      departments: items.map((d) => ({ id: String(d._id), ...d })),
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/departments', async (req, res, next) => {
  try {
    const { name, tagline = '', description = '', icon = 'Stethoscope', accent = '#0E3F3B' } = req.body || {};
    if (!name || String(name).trim().length < 2) {
      throw new HttpError(400, 'Department name is required.', 'VALIDATION_ERROR');
    }
    const cleanName = String(name).trim();
    const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const { departments } = getCollections();

    const doc = {
      slug,
      name: cleanName,
      tagline: String(tagline).trim() || `Specialized ${cleanName} diagnostics & care`,
      description: String(description).trim() || `Verified ${cleanName} consultations available online and in-clinic.`,
      icon,
      accent,
      createdAt: new Date(),
    };
    const result = await departments.insertOne(doc);
    invalidateCache('public:');
    return res.status(201).json({
      success: true,
      message: `Department "${cleanName}" added.`,
      department: { id: String(result.insertedId), ...doc },
    });
  } catch (error) {
    return next(error);
  }
});

router.delete('/departments/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      throw new HttpError(400, 'Invalid department ID.', 'INVALID_ID');
    }
    const { departments } = getCollections();
    await departments.deleteOne({ _id: new ObjectId(id) });
    invalidateCache('public:');
    return res.json({ success: true, message: 'Department removed.' });
  } catch (error) {
    return next(error);
  }
});

// GET /api/admin/transactions — Full payment audit log
router.get('/transactions', async (req, res, next) => {
  try {
    const { payments } = getCollections();
    const { status = 'all', search = '' } = req.query;
    const filter = {};
    if (status && status !== 'all') filter.status = String(status);
    if (search) {
      const rx = new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [
        { transactionId: rx },
        { bookingRef: rx },
        { patientName: rx },
        { doctorName: rx },
        { department: rx },
      ];
    }

    const items = await payments.find(filter).sort({ createdAt: -1 }).limit(200).toArray();
    return res.json({
      success: true,
      transactions: items.map((p) => ({
        id: String(p._id),
        transactionId: p.transactionId,
        bookingRef: p.bookingRef,
        patientName: p.patientName,
        patientEmail: p.patientEmail,
        doctorName: p.doctorName,
        department: p.department,
        amount: Number(p.amount || 0),
        currency: p.currency || 'BDT',
        gateway: p.gateway || 'Stripe',
        cardType: p.cardType || '',
        status: p.status,
        paidAt: p.paidAt || null,
        createdAt: p.createdAt,
      })),
    });
  } catch (error) {
    return next(error);
  }
});

// GET /api/admin/tickets — Support tickets submitted via Contact page
router.get('/tickets', async (_req, res, next) => {
  try {
    const { supportTickets } = getCollections();
    const items = await supportTickets.find({}).sort({ createdAt: -1 }).limit(100).toArray();
    return res.json({
      success: true,
      tickets: items.map((t) => ({ id: String(t._id), ...t })),
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
