import crypto from 'crypto';
import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { getCollections } from '../config/db.js';
import { requireRole, verifyJWT } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { APPOINTMENT_STATUSES, PAYMENT_STATUSES } from '../utils/constants.js';
import { createAppointmentSchema, prescriptionSchema, reviewSchema } from '../utils/validators.js';

const router = Router();

function generateBookingRef() {
  const random = crypto.randomBytes(3).toString('hex').toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `CS-BK-${stamp}-${random}`;
}

function serializeAppointment(a) {
  return {
    id: String(a._id),
    bookingRef: a.bookingRef,
    slotId: a.slotId,
    doctorId: a.doctorId,
    doctorUserId: a.doctorUserId,
    doctorName: a.doctorName,
    doctorImage: a.doctorImage || '',
    doctorLicenseNumber: a.doctorLicenseNumber || '',
    department: a.department,
    clinicName: a.clinicName,
    city: a.city || '',
    patientId: a.patientId,
    patientName: a.patientName,
    patientEmail: a.patientEmail,
    patientPhone: a.patientPhone || '',
    patientImage: a.patientImage || '',
    date: a.date,
    startTime: a.startTime,
    endTime: a.endTime,
    timeSlot: a.timeSlot,
    mode: a.mode,
    fee: Number(a.fee || 0),
    symptoms: a.symptoms || '',
    medicalHistory: a.medicalHistory || '',
    status: a.status,
    paymentStatus: a.paymentStatus,
    transactionId: a.transactionId || null,
    attended: Boolean(a.attended),
    meetingLink: a.meetingLink || null,
    prescription: a.prescription || null,
    hasReview: Boolean(a.hasReview),
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

// POST /api/appointments — Challenge 2: Slot Collision & Double-Booking Prevention
router.post('/', verifyJWT, requireRole('user', 'admin'), async (req, res, next) => {
  try {
    const parsed = createAppointmentSchema.parse(req.body);
    if (!ObjectId.isValid(parsed.slotId)) {
      throw new HttpError(400, 'Invalid consultation slot ID.', 'INVALID_SLOT_ID');
    }

    const { slots, doctors, appointments } = getCollections();
    const slot = await slots.findOne({ _id: new ObjectId(parsed.slotId) });

    if (!slot || !slot.isActive) {
      throw new HttpError(404, 'Selected consultation slot is no longer available.', 'SLOT_NOT_FOUND');
    }

    const timeSlot = `${slot.startTime} - ${slot.endTime}`;

    // Verify doctor/date/timeSlot is not already booked with Confirmed or In-Progress status
    const [doctor, collidingConfirmed, duplicatePending] = await Promise.all([
      doctors.findOne({ _id: new ObjectId(slot.doctorId) }),
      appointments.findOne({
        doctorId: slot.doctorId,
        date: slot.date,
        timeSlot,
        status: { $in: [APPOINTMENT_STATUSES.CONFIRMED, APPOINTMENT_STATUSES.IN_PROGRESS] },
      }),
      appointments.findOne({
        slotId: String(slot._id),
        patientId: req.user.id,
        status: APPOINTMENT_STATUSES.PENDING,
      }),
    ]);

    if (!doctor || !doctor.isVerified || doctor.isSuspended) {
      throw new HttpError(400, 'This specialist is currently unavailable for booking.', 'DOCTOR_UNAVAILABLE');
    }

    if (slot.isBooked || collidingConfirmed) {
      throw new HttpError(
        409,
        `Slot collision detected: ${doctor.name} already has a confirmed booking on ${slot.date} at ${timeSlot}. Please pick another time slot.`,
        'SLOT_COLLISION'
      );
    }

    if (duplicatePending) {
      return res.json({
        success: true,
        message: 'You already have a pending booking for this slot. Proceed to payment to confirm.',
        appointment: serializeAppointment(duplicatePending),
      });
    }

    const now = new Date();
    const bookingRef = generateBookingRef();
    const meetingLink =
      slot.mode === 'Online'
        ? `https://meet.caresync.health/room/${bookingRef.toLowerCase()}`
        : null;

    const newAppointment = {
      bookingRef,
      slotId: String(slot._id),
      doctorId: String(doctor._id),
      doctorUserId: doctor.userId,
      doctorName: doctor.name,
      doctorImage: doctor.image || '',
      doctorLicenseNumber: doctor.licenseNumber || '',
      department: doctor.department,
      clinicName: doctor.clinicName,
      city: doctor.city || '',
      patientId: req.user.id,
      patientName: req.user.name,
      patientEmail: req.user.email,
      patientPhone: parsed.patientPhone || req.user.phone || '',
      patientImage: req.user.image || '',
      date: slot.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
      timeSlot,
      mode: slot.mode,
      fee: Number(slot.fee),
      symptoms: parsed.symptoms,
      medicalHistory: parsed.medicalHistory || '',
      status: APPOINTMENT_STATUSES.PENDING,
      paymentStatus: PAYMENT_STATUSES.UNPAID,
      transactionId: null,
      attended: false,
      meetingLink,
      prescription: null,
      hasReview: false,
      createdAt: now,
      updatedAt: now,
    };

    const result = await appointments.insertOne(newAppointment);
    return res.status(201).json({
      success: true,
      message: 'Appointment reserved. Complete payment to confirm your slot.',
      appointment: serializeAppointment({ ...newAppointment, _id: result.insertedId }),
    });
  } catch (error) {
    return next(error);
  }
});

// GET /api/appointments — Role-scoped appointments list
router.get('/', verifyJWT, async (req, res, next) => {
  try {
    const { appointments } = getCollections();
    const { status, scope } = req.query;

    const filter = {};
    if (req.user.role === 'user') {
      filter.patientId = req.user.id;
    } else if (req.user.role === 'operator') {
      if (scope === 'patient') {
        filter.patientId = req.user.id;
      } else if (req.doctor) {
        filter.doctorId = String(req.doctor._id);
      } else {
        filter.doctorUserId = req.user.id;
      }
    }

    if (status && status !== 'all') {
      filter.status = String(status);
    }

    const items = await appointments
      .find(filter)
      .sort({ date: -1, startTime: -1, createdAt: -1 })
      .limit(200)
      .toArray();

    return res.json({
      success: true,
      appointments: items.map(serializeAppointment),
    });
  } catch (error) {
    return next(error);
  }
});

// GET /api/appointments/:id — Single appointment details for invoice or clinical review
router.get('/:id', verifyJWT, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      throw new HttpError(400, 'Invalid appointment ID.', 'INVALID_ID');
    }

    const { appointments } = getCollections();
    const appt = await appointments.findOne({ _id: new ObjectId(id) });
    if (!appt) {
      throw new HttpError(404, 'Appointment not found.', 'NOT_FOUND');
    }

    const isOwner = appt.patientId === req.user.id;
    const isDoctor = appt.doctorUserId === req.user.id;
    if (!isOwner && !isDoctor && req.user.role !== 'admin') {
      throw new HttpError(403, 'You do not have permission to view this appointment.', 'FORBIDDEN');
    }

    return res.json({
      success: true,
      appointment: serializeAppointment(appt),
    });
  } catch (error) {
    return next(error);
  }
});

// PATCH /api/appointments/:id/cancel — Patient cancels pending appointment
router.patch('/:id/cancel', verifyJWT, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      throw new HttpError(400, 'Invalid appointment ID.', 'INVALID_ID');
    }

    const { appointments, slots } = getCollections();
    const appt = await appointments.findOne({ _id: new ObjectId(id) });
    if (!appt) {
      throw new HttpError(404, 'Appointment not found.', 'NOT_FOUND');
    }

    if (req.user.role !== 'admin' && appt.patientId !== req.user.id) {
      throw new HttpError(403, 'You can only cancel your own appointments.', 'FORBIDDEN');
    }

    if (appt.status !== APPOINTMENT_STATUSES.PENDING && req.user.role !== 'admin') {
      throw new HttpError(
        400,
        'Only pending appointments can be cancelled directly. Please contact clinic support for confirmed bookings.',
        'CANNOT_CANCEL'
      );
    }

    const now = new Date();
    const ops = [
      appointments.updateOne(
        { _id: appt._id },
        { $set: { status: APPOINTMENT_STATUSES.CANCELLED, updatedAt: now } }
      ),
    ];

    if (ObjectId.isValid(appt.slotId) && appt.status === APPOINTMENT_STATUSES.CONFIRMED) {
      ops.push(slots.updateOne({ _id: new ObjectId(appt.slotId) }, { $set: { isBooked: false, updatedAt: now } }));
    }

    await Promise.all(ops);
    const updated = await appointments.findOne({ _id: appt._id });

    return res.json({
      success: true,
      message: 'Appointment cancelled successfully.',
      appointment: serializeAppointment(updated),
    });
  } catch (error) {
    return next(error);
  }
});

// PATCH /api/appointments/:id/status — Operator updates consultation progress & attendance
router.patch('/:id/status', verifyJWT, requireRole('operator', 'admin'), async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      throw new HttpError(400, 'Invalid appointment ID.', 'INVALID_ID');
    }

    const { status, attended } = req.body || {};
    const validStatuses = Object.values(APPOINTMENT_STATUSES);
    if (status && !validStatuses.includes(status)) {
      throw new HttpError(400, `Invalid status. Allowed: ${validStatuses.join(', ')}`, 'INVALID_STATUS');
    }

    const { appointments, slots } = getCollections();
    const appt = await appointments.findOne({ _id: new ObjectId(id) });
    if (!appt) {
      throw new HttpError(404, 'Appointment not found.', 'NOT_FOUND');
    }

    if (req.user.role === 'operator' && appt.doctorUserId !== req.user.id) {
      throw new HttpError(403, 'You can only manage your own patient queue.', 'FORBIDDEN');
    }

    // If promoting to Confirmed, verify no other Confirmed/In-Progress booking exists for this doctor/date/timeSlot
    if (status === APPOINTMENT_STATUSES.CONFIRMED || status === APPOINTMENT_STATUSES.IN_PROGRESS) {
      const collision = await appointments.findOne({
        _id: { $ne: appt._id },
        doctorId: appt.doctorId,
        date: appt.date,
        timeSlot: appt.timeSlot,
        status: { $in: [APPOINTMENT_STATUSES.CONFIRMED, APPOINTMENT_STATUSES.IN_PROGRESS] },
      });
      if (collision) {
        throw new HttpError(409, 'Another appointment is already confirmed for this time slot.', 'SLOT_COLLISION');
      }
    }

    const updates = { updatedAt: new Date() };
    if (status) updates.status = status;
    if (typeof attended === 'boolean') updates.attended = attended;
    if (status === APPOINTMENT_STATUSES.IN_PROGRESS || status === APPOINTMENT_STATUSES.COMPLETED) {
      updates.attended = true;
    }

    const ops = [appointments.updateOne({ _id: appt._id }, { $set: updates })];
    if (status === APPOINTMENT_STATUSES.CANCELLED && ObjectId.isValid(appt.slotId)) {
      ops.push(
        slots.updateOne({ _id: new ObjectId(appt.slotId) }, { $set: { isBooked: false, updatedAt: new Date() } })
      );
    }

    await Promise.all(ops);
    const updated = await appointments.findOne({ _id: appt._id });

    return res.json({
      success: true,
      message: `Appointment updated${status ? ` to ${status}` : ''}.`,
      appointment: serializeAppointment(updated),
    });
  } catch (error) {
    return next(error);
  }
});

// POST /api/appointments/:id/prescription — Operator issues digital prescription & clinical notes
router.post('/:id/prescription', verifyJWT, requireRole('operator', 'admin'), async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      throw new HttpError(400, 'Invalid appointment ID.', 'INVALID_ID');
    }

    const parsed = prescriptionSchema.parse(req.body);
    const { appointments } = getCollections();
    const appt = await appointments.findOne({ _id: new ObjectId(id) });

    if (!appt) {
      throw new HttpError(404, 'Appointment not found.', 'NOT_FOUND');
    }

    if (req.user.role === 'operator' && appt.doctorUserId !== req.user.id) {
      throw new HttpError(403, 'You can only issue prescriptions for your own patients.', 'FORBIDDEN');
    }

    const now = new Date();
    const prescription = {
      rxId: `RX-${appt.bookingRef.replace('CS-BK-', '')}`,
      diagnosis: parsed.diagnosis,
      medications: parsed.medications,
      consultationNotes: parsed.consultationNotes || '',
      followUpDate: parsed.followUpDate || '',
      issuedBy: appt.doctorName,
      licenseNumber: appt.doctorLicenseNumber || '',
      issuedAt: now.toISOString(),
    };

    const nextStatus =
      appt.status === APPOINTMENT_STATUSES.CONFIRMED || appt.status === APPOINTMENT_STATUSES.IN_PROGRESS
        ? APPOINTMENT_STATUSES.COMPLETED
        : appt.status;

    await appointments.updateOne(
      { _id: appt._id },
      {
        $set: {
          prescription,
          status: nextStatus,
          attended: true,
          updatedAt: now,
        },
      }
    );

    const updated = await appointments.findOne({ _id: appt._id });
    return res.json({
      success: true,
      message: 'Digital prescription issued and attached to patient record.',
      appointment: serializeAppointment(updated),
    });
  } catch (error) {
    return next(error);
  }
});

// POST /api/appointments/:id/review — Patient rates completed consultation
router.post('/:id/review', verifyJWT, requireRole('user', 'admin'), async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      throw new HttpError(400, 'Invalid appointment ID.', 'INVALID_ID');
    }

    const parsed = reviewSchema.parse(req.body);
    const { appointments, reviews, doctors } = getCollections();
    const appt = await appointments.findOne({ _id: new ObjectId(id) });

    if (!appt) {
      throw new HttpError(404, 'Appointment not found.', 'NOT_FOUND');
    }
    if (appt.patientId !== req.user.id && req.user.role !== 'admin') {
      throw new HttpError(403, 'You can only review your own completed consultations.', 'FORBIDDEN');
    }
    if (appt.status !== APPOINTMENT_STATUSES.COMPLETED) {
      throw new HttpError(400, 'Reviews can be submitted once the consultation is completed.', 'NOT_COMPLETED');
    }
    if (appt.hasReview) {
      throw new HttpError(409, 'You have already reviewed this consultation.', 'ALREADY_REVIEWED');
    }

    const now = new Date();
    await Promise.all([
      reviews.insertOne({
        appointmentId: String(appt._id),
        doctorId: appt.doctorId,
        patientId: req.user.id,
        patientName: req.user.name,
        patientImage: req.user.image || '',
        rating: parsed.rating,
        comment: parsed.comment,
        createdAt: now,
      }),
      appointments.updateOne({ _id: appt._id }, { $set: { hasReview: true, updatedAt: now } }),
    ]);

    // Recalculate doctor's live average rating via MongoDB aggregation
    const agg = await reviews
      .aggregate([
        { $match: { doctorId: appt.doctorId } },
        {
          $group: {
            _id: '$doctorId',
            avgRating: { $avg: '$rating' },
            count: { $sum: 1 },
          },
        },
      ])
      .toArray();

    if (agg[0] && ObjectId.isValid(appt.doctorId)) {
      await doctors.updateOne(
        { _id: new ObjectId(appt.doctorId) },
        {
          $set: {
            averageRating: Number(agg[0].avgRating.toFixed(2)),
            reviewCount: agg[0].count,
          },
        }
      );
    }

    return res.status(201).json({
      success: true,
      message: 'Thank you for rating your consultation.',
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
