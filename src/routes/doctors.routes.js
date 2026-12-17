import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { getCollections } from '../config/db.js';
import { requireRole, verifyJWT } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { cdnCache, getCached, invalidateCache, setCached } from '../utils/cache.js';
import { doctorProfileSchema } from '../utils/validators.js';

const router = Router();

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function serializeDoctor(doc) {
  return {
    id: String(doc._id),
    userId: doc.userId,
    name: doc.name,
    email: doc.email,
    image: doc.image || '',
    department: doc.department,
    departmentSlug: doc.departmentSlug || doc.department?.toLowerCase().replace(/\s+/g, '-'),
    specialtyTitle: doc.specialtyTitle,
    clinicName: doc.clinicName,
    city: doc.city,
    address: doc.address,
    consultationFee: Number(doc.consultationFee || 0),
    experienceYears: Number(doc.experienceYears || 0),
    qualifications: doc.qualifications || '',
    licenseNumber: doc.licenseNumber || '',
    licenseDocumentUrl: doc.licenseDocumentUrl || '',
    bio: doc.bio || '',
    languages: Array.isArray(doc.languages) ? doc.languages : ['English', 'Bengali'],
    consultationModes: Array.isArray(doc.consultationModes) ? doc.consultationModes : ['In-Person', 'Online'],
    isVerified: Boolean(doc.isVerified),
    verificationStatus: doc.verificationStatus || 'Pending',
    isSuspended: Boolean(doc.isSuspended),
    averageRating: Number((doc.averageRating || 0).toFixed(2)),
    reviewCount: Number(doc.reviewCount || 0),
    totalConsultations: Number(doc.totalConsultations || 0),
    featured: Boolean(doc.featured),
    createdAt: doc.createdAt,
  };
}

// GET /api/doctors/departments — Dynamic departments with live specialist counts (Edge CDN + TTL cached)
router.get('/departments', cdnCache(300, 600, 30), async (_req, res, next) => {
  try {
    const cached = getCached('public:departments');
    if (cached) {
      return res.json({ success: true, departments: cached });
    }

    const { departments, doctors } = getCollections();

    const [deptList, counts] = await Promise.all([
      departments
        .find({}, { projection: { slug: 1, name: 1, tagline: 1, description: 1, icon: 1, accent: 1 } })
        .sort({ name: 1 })
        .toArray(),
      doctors
        .aggregate([
          { $match: { isVerified: true, isSuspended: { $ne: true } } },
          {
            $group: {
              _id: '$department',
              doctorCount: { $sum: 1 },
              minFee: { $min: '$consultationFee' },
              avgRating: { $avg: '$averageRating' },
            },
          },
        ])
        .toArray(),
    ]);

    const countMap = new Map(counts.map((c) => [c._id, c]));

    const items = deptList.map((dept) => {
      const stats = countMap.get(dept.name);
      return {
        id: String(dept._id),
        slug: dept.slug,
        name: dept.name,
        tagline: dept.tagline,
        description: dept.description,
        icon: dept.icon,
        accent: dept.accent,
        doctorCount: stats?.doctorCount || 0,
        minFee: stats?.minFee || 0,
        avgRating: stats?.avgRating ? Number(stats.avgRating.toFixed(1)) : 4.8,
      };
    });

    setCached('public:departments', items, 120_000);
    return res.json({ success: true, departments: items });
  } catch (error) {
    return next(error);
  }
});

// GET /api/doctors/cities — Distinct cities & partner clinics (Edge CDN + TTL cached)
router.get('/cities', cdnCache(300, 600, 30), async (_req, res, next) => {
  try {
    const cached = getCached('public:cities');
    if (cached) {
      return res.json({ success: true, ...cached });
    }

    const { doctors } = getCollections();
    const [cities, clinics] = await Promise.all([
      doctors.distinct('city', { isVerified: true, isSuspended: { $ne: true } }),
      doctors
        .aggregate([
          { $match: { isVerified: true, isSuspended: { $ne: true } } },
          {
            $group: {
              _id: '$clinicName',
              city: { $first: '$city' },
              address: { $first: '$address' },
              departments: { $addToSet: '$department' },
              specialistCount: { $sum: 1 },
            },
          },
          { $sort: { specialistCount: -1 } },
        ])
        .toArray(),
    ]);

    const payload = {
      cities: cities.filter(Boolean).sort(),
      clinics: clinics.map((c) => ({
        name: c._id,
        city: c.city,
        address: c.address,
        departments: c.departments,
        specialistCount: c.specialistCount,
      })),
    };

    setCached('public:cities', payload, 120_000);
    return res.json({ success: true, ...payload });
  } catch (error) {
    return next(error);
  }
});

// GET /api/doctors/me/profile — Operator fetches their own doctor profile
router.get('/me/profile', verifyJWT, requireRole('operator', 'admin'), async (req, res, next) => {
  try {
    const { doctors } = getCollections();
    const doc = await doctors.findOne({ userId: req.user.id });
    return res.json({
      success: true,
      doctor: doc ? serializeDoctor(doc) : null,
    });
  } catch (error) {
    return next(error);
  }
});

// PUT /api/doctors/me/profile — Operator creates or updates their specialist profile & license
router.put('/me/profile', verifyJWT, requireRole('operator', 'admin'), async (req, res, next) => {
  try {
    const parsed = doctorProfileSchema.parse(req.body);
    const { doctors } = getCollections();
    const existing = await doctors.findOne({ userId: req.user.id });
    const now = new Date();
    const departmentSlug = parsed.department.toLowerCase().replace(/\s+/g, '-');

    if (existing) {
      await doctors.updateOne(
        { _id: existing._id },
        {
          $set: {
            ...parsed,
            departmentSlug,
            name: req.user.name,
            email: req.user.email,
            image: req.user.image || existing.image,
            updatedAt: now,
          },
        }
      );
      const updated = await doctors.findOne({ _id: existing._id });
      invalidateCache('public:');
      return res.json({
        success: true,
        message: 'Specialist profile updated successfully.',
        doctor: serializeDoctor(updated),
      });
    }

    const insertDoc = {
      userId: req.user.id,
      name: req.user.name,
      email: req.user.email,
      image: req.user.image || '',
      ...parsed,
      departmentSlug,
      isVerified: false,
      verificationStatus: 'Pending',
      isSuspended: false,
      averageRating: 0,
      reviewCount: 0,
      totalConsultations: 0,
      featured: false,
      createdAt: now,
      updatedAt: now,
    };

    const result = await doctors.insertOne(insertDoc);
    return res.status(201).json({
      success: true,
      message: 'Specialist profile submitted for admin verification.',
      doctor: serializeDoctor({ ...insertDoc, _id: result.insertedId }),
    });
  } catch (error) {
    return next(error);
  }
});

// Challenge 4: GET /api/doctors — Compound multi-field filtering, sorting, and server-side .skip()/.limit() pagination
router.get('/', cdnCache(45, 180, 10), async (req, res, next) => {
  try {
    const { doctors, slots } = getCollections();
    const {
      search = '',
      department = '',
      location = '',
      city = '',
      minFee,
      maxFee,
      mode = '',
      featured,
      sort = 'rating_desc',
      page = '1',
      limit = '9',
    } = req.query;

    const filter = {
      isVerified: true,
      isSuspended: { $ne: true },
    };

    if (department && department !== 'all') {
      const deptRegex = new RegExp(`^${escapeRegex(String(department).trim())}$`, 'i');
      filter.$or = [{ department: deptRegex }, { departmentSlug: String(department).trim().toLowerCase() }];
    }

    const locQuery = String(location || city || '').trim();
    if (locQuery && locQuery.toLowerCase() !== 'all') {
      const locRegex = new RegExp(escapeRegex(locQuery), 'i');
      filter.$and = filter.$and || [];
      filter.$and.push({
        $or: [{ city: locRegex }, { address: locRegex }, { clinicName: locRegex }],
      });
    }

    const minFeeNum = minFee !== undefined && minFee !== '' ? Number(minFee) : null;
    const maxFeeNum = maxFee !== undefined && maxFee !== '' ? Number(maxFee) : null;
    if ((minFeeNum !== null && !Number.isNaN(minFeeNum)) || (maxFeeNum !== null && !Number.isNaN(maxFeeNum))) {
      filter.consultationFee = {};
      if (minFeeNum !== null && !Number.isNaN(minFeeNum)) filter.consultationFee.$gte = minFeeNum;
      if (maxFeeNum !== null && !Number.isNaN(maxFeeNum)) filter.consultationFee.$lte = maxFeeNum;
    }

    if (mode && (mode === 'In-Person' || mode === 'Online')) {
      filter.consultationModes = mode;
    }

    if (featured === 'true') {
      filter.featured = true;
    }

    const searchTrim = String(search || '').trim();
    if (searchTrim) {
      const rx = new RegExp(escapeRegex(searchTrim), 'i');
      filter.$and = filter.$and || [];
      filter.$and.push({
        $or: [
          { name: rx },
          { department: rx },
          { specialtyTitle: rx },
          { clinicName: rx },
          { city: rx },
          { qualifications: rx },
          { bio: rx },
        ],
      });
    }

    const sortMap = {
      rating_desc: { averageRating: -1, reviewCount: -1 },
      fee_asc: { consultationFee: 1, averageRating: -1 },
      fee_desc: { consultationFee: -1, averageRating: -1 },
      experience_desc: { experienceYears: -1, averageRating: -1 },
      newest: { createdAt: -1 },
    };
    const sortSpec = sortMap[String(sort)] || sortMap.rating_desc;

    const pageNum = Math.max(1, parseInt(String(page), 10) || 1);
    const limitNum = Math.min(24, Math.max(1, parseInt(String(limit), 10) || 9));
    const skipNum = (pageNum - 1) * limitNum;

    const today = new Date().toISOString().slice(0, 10);

    const [total, rawDoctors] = await Promise.all([
      doctors.countDocuments(filter),
      doctors
        .find(filter, {
          projection: {
            userId: 1,
            name: 1,
            email: 1,
            image: 1,
            department: 1,
            departmentSlug: 1,
            specialtyTitle: 1,
            clinicName: 1,
            city: 1,
            address: 1,
            consultationFee: 1,
            experienceYears: 1,
            qualifications: 1,
            licenseNumber: 1,
            bio: 1,
            languages: 1,
            consultationModes: 1,
            isVerified: 1,
            verificationStatus: 1,
            averageRating: 1,
            reviewCount: 1,
            totalConsultations: 1,
            featured: 1,
            createdAt: 1,
          },
        })
        .sort(sortSpec)
        .skip(skipNum)
        .limit(limitNum)
        .toArray(),
    ]);

    // Fetch earliest available slot for each listed doctor in one batched query
    const doctorIds = rawDoctors.map((d) => String(d._id));
    const nextSlots = doctorIds.length
      ? await slots
          .aggregate([
            {
              $match: {
                doctorId: { $in: doctorIds },
                date: { $gte: today },
                isActive: true,
                isBooked: { $ne: true },
              },
            },
            { $sort: { date: 1, startTime: 1 } },
            {
              $group: {
                _id: '$doctorId',
                nextSlot: { $first: '$$ROOT' },
                availableCount: { $sum: 1 },
              },
            },
          ])
          .toArray()
      : [];

    const slotMap = new Map(nextSlots.map((entry) => [entry._id, entry]));

    const items = rawDoctors.map((doc) => {
      const slotInfo = slotMap.get(String(doc._id));
      return {
        ...serializeDoctor(doc),
        availableSlotsCount: slotInfo?.availableCount || 0,
        nextAvailableSlot: slotInfo?.nextSlot
          ? {
              id: String(slotInfo.nextSlot._id),
              date: slotInfo.nextSlot.date,
              startTime: slotInfo.nextSlot.startTime,
              endTime: slotInfo.nextSlot.endTime,
              mode: slotInfo.nextSlot.mode,
              fee: slotInfo.nextSlot.fee,
            }
          : null,
      };
    });

    return res.json({
      success: true,
      doctors: items,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.max(1, Math.ceil(total / limitNum)),
      },
    });
  } catch (error) {
    return next(error);
  }
});

// GET /api/doctors/:id — Specialist details with upcoming available slots and patient reviews
router.get('/:id', cdnCache(15, 60, 5), async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      throw new HttpError(400, 'Invalid specialist ID.', 'INVALID_ID');
    }

    const { doctors, slots, reviews } = getCollections();
    const today = new Date().toISOString().slice(0, 10);

    const [doc, upcomingSlots, doctorReviews] = await Promise.all([
      doctors.findOne(
        { _id: new ObjectId(id) },
        {
          projection: {
            userId: 1,
            name: 1,
            image: 1,
            department: 1,
            departmentSlug: 1,
            specialtyTitle: 1,
            clinicName: 1,
            city: 1,
            address: 1,
            consultationFee: 1,
            experienceYears: 1,
            qualifications: 1,
            licenseNumber: 1,
            bio: 1,
            languages: 1,
            consultationModes: 1,
            isVerified: 1,
            verificationStatus: 1,
            averageRating: 1,
            reviewCount: 1,
            totalConsultations: 1,
            featured: 1,
            createdAt: 1,
          },
        }
      ),
      slots
        .find(
          { doctorId: id, date: { $gte: today }, isActive: true },
          { projection: { doctorId: 1, date: 1, startTime: 1, endTime: 1, fee: 1, mode: 1, locationNote: 1, isBooked: 1 } }
        )
        .sort({ date: 1, startTime: 1 })
        .limit(60)
        .toArray(),
      reviews
        .find(
          { doctorId: id },
          { projection: { patientName: 1, patientImage: 1, rating: 1, comment: 1, createdAt: 1 } }
        )
        .sort({ createdAt: -1 })
        .limit(20)
        .toArray(),
    ]);

    if (!doc) {
      throw new HttpError(404, 'Specialist not found.', 'DOCTOR_NOT_FOUND');
    }

    return res.json({
      success: true,
      doctor: serializeDoctor(doc),
      slots: upcomingSlots.map((s) => ({
        id: String(s._id),
        doctorId: s.doctorId,
        date: s.date,
        startTime: s.startTime,
        endTime: s.endTime,
        timeSlot: `${s.startTime} - ${s.endTime}`,
        fee: Number(s.fee),
        mode: s.mode,
        locationNote: s.locationNote || '',
        isBooked: Boolean(s.isBooked),
      })),
      reviews: doctorReviews.map((r) => ({
        id: String(r._id),
        patientName: r.patientName,
        patientImage: r.patientImage || '',
        rating: r.rating,
        comment: r.comment,
        createdAt: r.createdAt,
      })),
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
