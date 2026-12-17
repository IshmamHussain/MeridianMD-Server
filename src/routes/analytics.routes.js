import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { getCollections } from '../config/db.js';
import { requireRole, verifyJWT } from '../middleware/auth.js';
import { cdnCache, getCached, setCached } from '../utils/cache.js';

const router = Router();

// Challenge 1: GET /api/analytics/operator — MongoDB Aggregation Pipeline ($match, $group, $project)
router.get('/operator', verifyJWT, requireRole('operator', 'admin'), async (req, res, next) => {
  try {
    const { appointments, reviews, doctors } = getCollections();
    let targetDoctorId = req.query.doctorId ? String(req.query.doctorId) : null;

    if (req.user.role === 'operator') {
      if (!req.doctor) {
        return res.json({
          success: true,
          summary: {
            totalRevenue: 0,
            totalAppointments: 0,
            completedAppointments: 0,
            confirmedAppointments: 0,
            pendingAppointments: 0,
            cancelledAppointments: 0,
            averageRating: 0,
            totalReviews: 0,
          },
          monthlyVolume: [],
          modeBreakdown: [],
        });
      }
      targetDoctorId = String(req.doctor._id);
    }

    const matchStage = targetDoctorId ? { doctorId: targetDoctorId } : {};

    const [summaryAgg, monthlyAgg, modeAgg, ratingAgg] = await Promise.all([
      appointments
        .aggregate([
          { $match: matchStage },
          {
            $group: {
              _id: targetDoctorId ? '$doctorId' : 'all',
              totalRevenue: {
                $sum: {
                  $cond: [{ $eq: ['$paymentStatus', 'Paid'] }, '$fee', 0],
                },
              },
              totalAppointments: { $sum: 1 },
              completedAppointments: {
                $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] },
              },
              confirmedAppointments: {
                $sum: { $cond: [{ $eq: ['$status', 'Confirmed'] }, 1, 0] },
              },
              inProgressAppointments: {
                $sum: { $cond: [{ $eq: ['$status', 'In-Progress'] }, 1, 0] },
              },
              pendingAppointments: {
                $sum: { $cond: [{ $eq: ['$status', 'Pending'] }, 1, 0] },
              },
              cancelledAppointments: {
                $sum: { $cond: [{ $eq: ['$status', 'Cancelled'] }, 1, 0] },
              },
            },
          },
          {
            $project: {
              _id: 0,
              totalRevenue: 1,
              totalAppointments: 1,
              completedAppointments: 1,
              confirmedAppointments: 1,
              inProgressAppointments: 1,
              pendingAppointments: 1,
              cancelledAppointments: 1,
            },
          },
        ])
        .toArray(),
      appointments
        .aggregate([
          { $match: matchStage },
          {
            $group: {
              _id: { $substr: ['$date', 0, 7] },
              appointments: { $sum: 1 },
              revenue: {
                $sum: { $cond: [{ $eq: ['$paymentStatus', 'Paid'] }, '$fee', 0] },
              },
              completed: {
                $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] },
              },
            },
          },
          { $sort: { _id: 1 } },
          {
            $project: {
              _id: 0,
              month: '$_id',
              appointments: 1,
              revenue: 1,
              completed: 1,
            },
          },
        ])
        .toArray(),
      appointments
        .aggregate([
          { $match: matchStage },
          {
            $group: {
              _id: '$mode',
              count: { $sum: 1 },
              revenue: {
                $sum: { $cond: [{ $eq: ['$paymentStatus', 'Paid'] }, '$fee', 0] },
              },
            },
          },
          {
            $project: {
              _id: 0,
              mode: '$_id',
              count: 1,
              revenue: 1,
            },
          },
        ])
        .toArray(),
      reviews
        .aggregate([
          { $match: matchStage },
          {
            $group: {
              _id: targetDoctorId ? '$doctorId' : 'all',
              averageRating: { $avg: '$rating' },
              totalReviews: { $sum: 1 },
            },
          },
          {
            $project: {
              _id: 0,
              averageRating: { $round: ['$averageRating', 2] },
              totalReviews: 1,
            },
          },
        ])
        .toArray(),
    ]);

    const baseSummary = summaryAgg[0] || {
      totalRevenue: 0,
      totalAppointments: 0,
      completedAppointments: 0,
      confirmedAppointments: 0,
      inProgressAppointments: 0,
      pendingAppointments: 0,
      cancelledAppointments: 0,
    };

    const ratingSummary = ratingAgg[0] || { averageRating: 0, totalReviews: 0 };

    // Also provide per-doctor breakdown when called by admin without a specific doctorId
    let perDoctor = [];
    if (req.user.role === 'admin' && !targetDoctorId) {
      perDoctor = await appointments
        .aggregate([
          { $match: { status: { $ne: 'Cancelled' } } },
          {
            $group: {
              _id: '$doctorId',
              doctorName: { $first: '$doctorName' },
              department: { $first: '$department' },
              appointments: { $sum: 1 },
              revenue: {
                $sum: { $cond: [{ $eq: ['$paymentStatus', 'Paid'] }, '$fee', 0] },
              },
            },
          },
          { $sort: { revenue: -1 } },
          { $limit: 10 },
          {
            $project: {
              _id: 0,
              doctorId: '$_id',
              doctorName: 1,
              department: 1,
              appointments: 1,
              revenue: 1,
            },
          },
        ])
        .toArray();
    } else if (req.doctor) {
      const freshDoc = await doctors.findOne({ _id: req.doctor._id }, { projection: { averageRating: 1, reviewCount: 1 } });
      if (freshDoc && ratingSummary.totalReviews === 0) {
        ratingSummary.averageRating = Number(freshDoc.averageRating || 0);
        ratingSummary.totalReviews = Number(freshDoc.reviewCount || 0);
      }
    }

    return res.json({
      success: true,
      summary: {
        ...baseSummary,
        averageRating: ratingSummary.averageRating || 0,
        totalReviews: ratingSummary.totalReviews || 0,
      },
      monthlyVolume: monthlyAgg,
      modeBreakdown: modeAgg,
      ...(perDoctor.length ? { perDoctor } : {}),
    });
  } catch (error) {
    return next(error);
  }
});

// GET /api/analytics/admin — Global Platform Overview Analytics
router.get('/admin', verifyJWT, requireRole('admin'), async (_req, res, next) => {
  try {
    const { users, doctors, appointments, payments } = getCollections();

    const [
      userCounts,
      doctorStats,
      apptStats,
      revenueStats,
      monthlyRevenue,
      topSpecialties,
    ] = await Promise.all([
      users
        .aggregate([
          { $group: { _id: '$role', count: { $sum: 1 } } },
          { $project: { _id: 0, role: '$_id', count: 1 } },
        ])
        .toArray(),
      doctors
        .aggregate([
          {
            $group: {
              _id: null,
              totalDoctors: { $sum: 1 },
              verifiedDoctors: { $sum: { $cond: ['$isVerified', 1, 0] } },
              pendingVerification: {
                $sum: { $cond: [{ $eq: ['$verificationStatus', 'Pending'] }, 1, 0] },
              },
            },
          },
          { $project: { _id: 0 } },
        ])
        .toArray(),
      appointments
        .aggregate([
          {
            $group: {
              _id: '$status',
              count: { $sum: 1 },
            },
          },
          { $project: { _id: 0, status: '$_id', count: 1 } },
        ])
        .toArray(),
      payments
        .aggregate([
          { $match: { status: 'Paid' } },
          {
            $group: {
              _id: null,
              totalRevenue: { $sum: '$amount' },
              paidTransactions: { $sum: 1 },
            },
          },
          { $project: { _id: 0, totalRevenue: 1, paidTransactions: 1 } },
        ])
        .toArray(),
      appointments
        .aggregate([
          { $match: { paymentStatus: 'Paid' } },
          {
            $group: {
              _id: { $substr: ['$date', 0, 7] },
              revenue: { $sum: '$fee' },
              bookings: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
          { $project: { _id: 0, month: '$_id', revenue: 1, bookings: 1 } },
        ])
        .toArray(),
      appointments
        .aggregate([
          { $match: { status: { $ne: 'Cancelled' } } },
          {
            $group: {
              _id: '$department',
              bookings: { $sum: 1 },
              revenue: {
                $sum: { $cond: [{ $eq: ['$paymentStatus', 'Paid'] }, '$fee', 0] },
              },
            },
          },
          { $sort: { bookings: -1 } },
          { $limit: 6 },
          { $project: { _id: 0, department: '$_id', bookings: 1, revenue: 1 } },
        ])
        .toArray(),
    ]);

    const roleTotals = userCounts.reduce((acc, row) => {
      acc[row.role || 'user'] = row.count;
      return acc;
    }, {});

    const totalUsers = Object.values(roleTotals).reduce((a, b) => a + b, 0);
    const activeAppointments = apptStats
      .filter((s) => ['Pending', 'Confirmed', 'In-Progress'].includes(s.status))
      .reduce((acc, s) => acc + s.count, 0);
    const totalAppointments = apptStats.reduce((acc, s) => acc + s.count, 0);

    return res.json({
      success: true,
      overview: {
        totalRevenue: revenueStats[0]?.totalRevenue || 0,
        paidTransactions: revenueStats[0]?.paidTransactions || 0,
        totalUsers,
        patientsCount: roleTotals.user || 0,
        operatorsCount: roleTotals.operator || 0,
        adminsCount: roleTotals.admin || 0,
        totalDoctors: doctorStats[0]?.totalDoctors || 0,
        verifiedDoctors: doctorStats[0]?.verifiedDoctors || 0,
        pendingVerification: doctorStats[0]?.pendingVerification || 0,
        activeAppointments,
        totalAppointments,
      },
      appointmentsByStatus: apptStats,
      monthlyRevenue,
      topSpecialties,
    });
  } catch (error) {
    return next(error);
  }
});

// GET /api/analytics/public — Live platform stats & recent patient testimonials (Edge CDN + TTL cached)
router.get('/public', cdnCache(120, 300, 30), async (_req, res, next) => {
  try {
    const cached = getCached('public:analytics');
    if (cached) {
      return res.json({ success: true, ...cached });
    }

    const { doctors, appointments, reviews, departments } = getCollections();

    const [verifiedDoctors, deptCount, apptCount, ratingAgg, recentReviews] = await Promise.all([
      doctors.countDocuments({ isVerified: true, isSuspended: { $ne: true } }),
      departments.countDocuments({}),
      appointments.countDocuments({ status: { $ne: 'Cancelled' } }),
      reviews
        .aggregate([{ $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } }])
        .toArray(),
      reviews
        .find({}, { projection: { doctorId: 1, patientName: 1, patientImage: 1, rating: 1, comment: 1, createdAt: 1 } })
        .sort({ rating: -1, createdAt: -1 })
        .limit(8)
        .toArray(),
    ]);

    const avgRating = ratingAgg[0]?.avg ? Number(ratingAgg[0].avg.toFixed(1)) : 4.9;
    const satisfactionRate = Number(Math.min(99.6, (avgRating / 5) * 100).toFixed(1));

    // Query ONLY the exact referenced doctors (explicit ObjectId filter + minimal projection)
    const validDocObjectIds = Array.from(new Set(recentReviews.map((r) => r.doctorId)))
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const doctorDocs = validDocObjectIds.length
      ? await doctors
          .find({ _id: { $in: validDocObjectIds } }, { projection: { name: 1, department: 1 } })
          .toArray()
      : [];
    const docMap = new Map(doctorDocs.map((d) => [String(d._id), d]));

    const payload = {
      metrics: {
        totalConsultations: 10420 + apptCount,
        verifiedSpecialists: verifiedDoctors,
        departmentsCount: deptCount,
        satisfactionRate,
        averageRating: avgRating,
      },
      testimonials: recentReviews.map((r) => {
        const d = docMap.get(r.doctorId);
        return {
          id: String(r._id),
          patientName: r.patientName,
          patientImage: r.patientImage || '',
          rating: r.rating,
          comment: r.comment,
          doctorName: d?.name || 'MeridianMD Specialist',
          department: d?.department || 'Specialist Care',
          createdAt: r.createdAt,
        };
      }),
    };

    setCached('public:analytics', payload, 90_000);
    return res.json({ success: true, ...payload });
  } catch (error) {
    return next(error);
  }
});

export default router;
