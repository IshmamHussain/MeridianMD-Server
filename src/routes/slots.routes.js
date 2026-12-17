import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { getCollections } from '../config/db.js';
import { requireRole, verifyJWT } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { createSlotSchema, toMinutes, updateSlotSchema } from '../utils/validators.js';

const router = Router();

function serializeSlot(s) {
  return {
    id: String(s._id),
    doctorId: s.doctorId,
    doctorUserId: s.doctorUserId,
    doctorName: s.doctorName,
    clinicName: s.clinicName,
    department: s.department,
    date: s.date,
    startTime: s.startTime,
    endTime: s.endTime,
    timeSlot: `${s.startTime} - ${s.endTime}`,
    fee: Number(s.fee),
    mode: s.mode,
    locationNote: s.locationNote || '',
    isBooked: Boolean(s.isBooked),
    isActive: Boolean(s.isActive),
    createdAt: s.createdAt,
  };
}

async function hasOverlappingSlot(slots, doctorId, date, startTime, endTime, excludeId = null) {
  const newStart = toMinutes(startTime);
  const newEnd = toMinutes(endTime);
  const query = { doctorId, date, isActive: true };
  if (excludeId) {
    query._id = { $ne: new ObjectId(excludeId) };
  }
  const sameDaySlots = await slots.find(query, { projection: { startTime: 1, endTime: 1 } }).toArray();
  return sameDaySlots.some((slot) => {
    const existStart = toMinutes(slot.startTime);
    const existEnd = toMinutes(slot.endTime);
    return newStart < existEnd && newEnd > existStart;
  });
}

// GET /api/slots — Public/authenticated lookup of available slots for a specialist
router.get('/', async (req, res, next) => {
  try {
    const { slots } = getCollections();
    const { doctorId, date, mode } = req.query;
    const today = new Date().toISOString().slice(0, 10);

    const filter = { isActive: true };
    if (doctorId) filter.doctorId = String(doctorId);
    if (date) {
      filter.date = String(date);
    } else {
      filter.date = { $gte: today };
    }
    if (mode && (mode === 'In-Person' || mode === 'Online')) {
      filter.mode = mode;
    }

    const items = await slots.find(filter).sort({ date: 1, startTime: 1 }).limit(100).toArray();
    return res.json({ success: true, slots: items.map(serializeSlot) });
  } catch (error) {
    return next(error);
  }
});

// GET /api/slots/mine — Specialist/Operator fetches all of their schedule slots
router.get('/mine', verifyJWT, requireRole('operator', 'admin'), async (req, res, next) => {
  try {
    const { slots } = getCollections();
    if (!req.doctor) {
      return res.json({ success: true, slots: [], requiresProfile: true });
    }
    const items = await slots
      .find({ doctorId: String(req.doctor._id) })
      .sort({ date: 1, startTime: 1 })
      .limit(200)
      .toArray();
    return res.json({ success: true, slots: items.map(serializeSlot), requiresProfile: false });
  } catch (error) {
    return next(error);
  }
});

// POST /api/slots — Create availability slot (doctorId, doctorName, clinicName auto-injected from active token/session)
router.post('/', verifyJWT, requireRole('operator'), async (req, res, next) => {
  try {
    if (!req.doctor) {
      throw new HttpError(
        400,
        'Please complete your Specialist Profile before publishing availability slots.',
        'PROFILE_REQUIRED'
      );
    }

    const parsed = createSlotSchema.parse(req.body);
    const { slots } = getCollections();
    const doctorId = String(req.doctor._id);

    const overlaps = await hasOverlappingSlot(slots, doctorId, parsed.date, parsed.startTime, parsed.endTime);
    if (overlaps) {
      throw new HttpError(
        409,
        `Time slot ${parsed.startTime}–${parsed.endTime} on ${parsed.date} overlaps with an existing slot in your schedule.`,
        'SLOT_OVERLAP'
      );
    }

    const now = new Date();
    const doc = {
      doctorId,
      doctorUserId: req.user.id,
      doctorName: req.doctor.name || req.user.name,
      clinicName: req.doctor.clinicName,
      department: req.doctor.department,
      date: parsed.date,
      startTime: parsed.startTime,
      endTime: parsed.endTime,
      fee: parsed.fee,
      mode: parsed.mode,
      locationNote: parsed.locationNote || req.doctor.clinicName,
      isBooked: false,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    const result = await slots.insertOne(doc);
    return res.status(201).json({
      success: true,
      message: 'Consultation slot published to your schedule.',
      slot: serializeSlot({ ...doc, _id: result.insertedId }),
    });
  } catch (error) {
    return next(error);
  }
});

// PATCH /api/slots/:id — Edit an unbooked slot
router.patch('/:id', verifyJWT, requireRole('operator', 'admin'), async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      throw new HttpError(400, 'Invalid slot ID.', 'INVALID_ID');
    }

    const parsed = updateSlotSchema.parse(req.body);
    const { slots } = getCollections();
    const existing = await slots.findOne({ _id: new ObjectId(id) });

    if (!existing) {
      throw new HttpError(404, 'Slot not found.', 'SLOT_NOT_FOUND');
    }

    if (req.user.role === 'operator' && existing.doctorUserId !== req.user.id) {
      throw new HttpError(403, 'You can only edit your own schedule slots.', 'FORBIDDEN');
    }

    if (existing.isBooked) {
      throw new HttpError(409, 'Booked slots cannot be modified once confirmed.', 'SLOT_BOOKED');
    }

    const nextDate = parsed.date || existing.date;
    const nextStart = parsed.startTime || existing.startTime;
    const nextEnd = parsed.endTime || existing.endTime;

    if (toMinutes(nextEnd) <= toMinutes(nextStart)) {
      throw new HttpError(400, 'End time must be later than start time.', 'INVALID_TIME_RANGE');
    }

    const overlaps = await hasOverlappingSlot(slots, existing.doctorId, nextDate, nextStart, nextEnd, id);
    if (overlaps) {
      throw new HttpError(
        409,
        `Updated slot ${nextStart}–${nextEnd} on ${nextDate} overlaps with another slot.`,
        'SLOT_OVERLAP'
      );
    }

    await slots.updateOne(
      { _id: existing._id },
      {
        $set: {
          ...parsed,
          updatedAt: new Date(),
        },
      }
    );

    const updated = await slots.findOne({ _id: existing._id });
    return res.json({
      success: true,
      message: 'Consultation slot updated.',
      slot: serializeSlot(updated),
    });
  } catch (error) {
    return next(error);
  }
});

// DELETE /api/slots/:id — Remove an unbooked slot
router.delete('/:id', verifyJWT, requireRole('operator', 'admin'), async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      throw new HttpError(400, 'Invalid slot ID.', 'INVALID_ID');
    }

    const { slots, appointments } = getCollections();
    const existing = await slots.findOne({ _id: new ObjectId(id) });
    if (!existing) {
      throw new HttpError(404, 'Slot not found.', 'SLOT_NOT_FOUND');
    }

    if (req.user.role === 'operator' && existing.doctorUserId !== req.user.id) {
      throw new HttpError(403, 'You can only remove your own schedule slots.', 'FORBIDDEN');
    }

    const activeBooking = await appointments.findOne({
      slotId: id,
      status: { $in: ['Confirmed', 'In-Progress'] },
    });
    if (activeBooking || existing.isBooked) {
      throw new HttpError(409, 'Cannot delete a slot with an active confirmed appointment.', 'SLOT_BOOKED');
    }

    await slots.deleteOne({ _id: existing._id });
    return res.json({
      success: true,
      message: 'Consultation slot removed.',
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
