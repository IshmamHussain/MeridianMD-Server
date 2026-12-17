import crypto from 'crypto';
import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { getCollections } from '../config/db.js';
import { env } from '../config/env.js';
import { verifyJWT } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { APPOINTMENT_STATUSES, PAYMENT_STATUSES } from '../utils/constants.js';

const router = Router();

function generateTransactionId() {
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `CS-TXN-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

function getSslBaseUrl() {
  return env.sslIsLive ? 'https://securepay.sslcommerz.com' : 'https://sandbox.sslcommerz.com';
}

function hasSslCredentials() {
  return Boolean(env.sslStoreId && env.sslStorePasswd);
}

function serializePayment(p) {
  return {
    id: String(p._id),
    transactionId: p.transactionId,
    valId: p.valId || null,
    appointmentId: p.appointmentId,
    bookingRef: p.bookingRef,
    patientId: p.patientId,
    patientName: p.patientName,
    patientEmail: p.patientEmail,
    doctorId: p.doctorId,
    doctorName: p.doctorName,
    department: p.department,
    amount: Number(p.amount || 0),
    currency: p.currency || 'BDT',
    gateway: p.gateway || 'SSLCommerz',
    cardType: p.cardType || 'SSLCommerz Sandbox',
    status: p.status,
    paidAt: p.paidAt || null,
    createdAt: p.createdAt,
  };
}

// POST /api/payments/sslcommerz/init — Initiates SSLCommerz Sandbox (or local Sandbox Simulator if credentials unset)
router.post('/sslcommerz/init', verifyJWT, async (req, res, next) => {
  try {
    const { appointmentId } = req.body || {};
    if (!appointmentId || !ObjectId.isValid(appointmentId)) {
      throw new HttpError(400, 'Valid appointmentId is required.', 'INVALID_APPOINTMENT_ID');
    }

    const { appointments, payments, slots } = getCollections();
    const appt = await appointments.findOne({ _id: new ObjectId(appointmentId) });
    if (!appt) {
      throw new HttpError(404, 'Appointment not found.', 'NOT_FOUND');
    }
    if (appt.patientId !== req.user.id && req.user.role !== 'admin') {
      throw new HttpError(403, 'You can only pay for your own appointments.', 'FORBIDDEN');
    }
    if (appt.paymentStatus === PAYMENT_STATUSES.PAID) {
      throw new HttpError(409, 'This appointment has already been paid.', 'ALREADY_PAID');
    }
    if (appt.status === APPOINTMENT_STATUSES.CANCELLED) {
      throw new HttpError(400, 'Cancelled appointments cannot be paid.', 'APPOINTMENT_CANCELLED');
    }

    // Re-verify Challenge 2 slot collision before charging payment
    const collision = await appointments.findOne({
      _id: { $ne: appt._id },
      doctorId: appt.doctorId,
      date: appt.date,
      timeSlot: appt.timeSlot,
      status: { $in: [APPOINTMENT_STATUSES.CONFIRMED, APPOINTMENT_STATUSES.IN_PROGRESS] },
    });
    if (collision) {
      throw new HttpError(
        409,
        'This consultation slot was just confirmed by another patient. Please choose another available slot.',
        'SLOT_COLLISION'
      );
    }

    if (ObjectId.isValid(appt.slotId)) {
      const slotDoc = await slots.findOne({ _id: new ObjectId(appt.slotId) });
      if (slotDoc?.isBooked) {
        throw new HttpError(409, 'This time slot is no longer available.', 'SLOT_COLLISION');
      }
    }

    const transactionId = generateTransactionId();
    const now = new Date();

    const paymentDoc = {
      transactionId,
      appointmentId: String(appt._id),
      bookingRef: appt.bookingRef,
      patientId: appt.patientId,
      patientName: appt.patientName,
      patientEmail: appt.patientEmail,
      doctorId: appt.doctorId,
      doctorName: appt.doctorName,
      department: appt.department,
      amount: Number(appt.fee),
      currency: 'BDT',
      gateway: hasSslCredentials() ? 'SSLCommerz' : 'SSLCommerz Sandbox Simulator',
      cardType: '',
      status: PAYMENT_STATUSES.UNPAID,
      valId: null,
      paidAt: null,
      createdAt: now,
      updatedAt: now,
    };

    await Promise.all([
      payments.insertOne(paymentDoc),
      appointments.updateOne(
        { _id: appt._id },
        { $set: { transactionId, updatedAt: now } }
      ),
    ]);

    // Live SSLCommerz Sandbox / Production Gateway when credentials are configured
    if (hasSslCredentials()) {
      const payload = new URLSearchParams({
        store_id: env.sslStoreId,
        store_passwd: env.sslStorePasswd,
        total_amount: String(appt.fee),
        currency: 'BDT',
        tran_id: transactionId,
        success_url: `${env.serverUrl}/api/payments/sslcommerz/success`,
        fail_url: `${env.serverUrl}/api/payments/sslcommerz/fail`,
        cancel_url: `${env.serverUrl}/api/payments/sslcommerz/cancel`,
        ipn_url: `${env.serverUrl}/api/payments/sslcommerz/ipn`,
        shipping_method: 'NO',
        product_name: `${appt.department} Consultation - ${appt.doctorName}`,
        product_category: 'Healthcare',
        product_profile: 'non-physical-goods',
        cus_name: appt.patientName || 'CareSync Patient',
        cus_email: appt.patientEmail || 'patient@caresync.com',
        cus_add1: appt.city || 'Dhaka',
        cus_city: appt.city || 'Dhaka',
        cus_postcode: '1212',
        cus_country: 'Bangladesh',
        cus_phone: appt.patientPhone || '01700000000',
        value_a: String(appt._id),
        value_b: appt.bookingRef,
      });

      const sslRes = await fetch(`${getSslBaseUrl()}/gwprocess/v4/api.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: payload.toString(),
      });
      const sslData = await sslRes.json();

      if (sslData?.status === 'SUCCESS' && sslData?.GatewayPageURL) {
        return res.json({
          success: true,
          mode: 'sslcommerz',
          transactionId,
          gatewayUrl: sslData.GatewayPageURL,
        });
      }

      throw new HttpError(
        502,
        sslData?.failedreason || 'SSLCommerz gateway initialization failed.',
        'SSLCOMMERZ_INIT_FAILED'
      );
    }

    // Graceful SSLCommerz Sandbox Simulator URL when SSLCOMMERZ_STORE_ID is unset
    const simulatorUrl = `${env.clientUrl}/payment/sandbox-gateway?tran_id=${encodeURIComponent(transactionId)}&appointmentId=${encodeURIComponent(String(appt._id))}`;
    return res.json({
      success: true,
      mode: 'simulator',
      transactionId,
      gatewayUrl: simulatorUrl,
    });
  } catch (error) {
    return next(error);
  }
});

async function finalizeSuccessfulPayment({ tranId, valId, cardType, bankTranId }) {
  const { payments, appointments, slots, doctors } = getCollections();
  const payment = await payments.findOne({ transactionId: tranId });
  if (!payment) {
    throw new HttpError(404, 'Transaction record not found.', 'TXN_NOT_FOUND');
  }

  if (payment.status === PAYMENT_STATUSES.PAID) {
    return { payment, alreadyPaid: true };
  }

  // Validate with SSLCommerz validation server if live credentials & valId exist
  if (hasSslCredentials() && valId) {
    const valUrl = `${getSslBaseUrl()}/validator/api/validationserverAPI.php?val_id=${encodeURIComponent(valId)}&store_id=${encodeURIComponent(env.sslStoreId)}&store_passwd=${encodeURIComponent(env.sslStorePasswd)}&format=json`;
    const valRes = await fetch(valUrl);
    const valData = await valRes.json();
    if (!['VALID', 'VALIDATED'].includes(valData?.status)) {
      throw new HttpError(400, 'SSLCommerz payment validation failed.', 'VALIDATION_FAILED');
    }
  }

  const appt = ObjectId.isValid(payment.appointmentId)
    ? await appointments.findOne({ _id: new ObjectId(payment.appointmentId) })
    : null;

  if (!appt) {
    throw new HttpError(404, 'Associated appointment not found.', 'APPOINTMENT_NOT_FOUND');
  }

  const now = new Date();
  const updateOps = [
    payments.updateOne(
      { _id: payment._id },
      {
        $set: {
          status: PAYMENT_STATUSES.PAID,
          valId: valId || `SANDBOX-VAL-${tranId.slice(-6)}`,
          cardType: cardType || 'VISA-SSLCommerz',
          bankTranId: bankTranId || `BNK-${tranId.slice(-8)}`,
          paidAt: now,
          updatedAt: now,
        },
      }
    ),
    appointments.updateOne(
      { _id: appt._id },
      {
        $set: {
          status: APPOINTMENT_STATUSES.CONFIRMED,
          paymentStatus: PAYMENT_STATUSES.PAID,
          transactionId: tranId,
          updatedAt: now,
        },
      }
    ),
  ];

  if (ObjectId.isValid(appt.slotId)) {
    updateOps.push(
      slots.updateOne({ _id: new ObjectId(appt.slotId) }, { $set: { isBooked: true, updatedAt: now } })
    );
  }
  if (ObjectId.isValid(appt.doctorId)) {
    updateOps.push(
      doctors.updateOne({ _id: new ObjectId(appt.doctorId) }, { $inc: { totalConsultations: 1 } })
    );
  }

  await Promise.all(updateOps);
  const updatedPayment = await payments.findOne({ _id: payment._id });
  return { payment: updatedPayment, alreadyPaid: false };
}

// SSLCommerz /success callback (handles both form POST from SSLCommerz and simulator POST/GET)
async function handleSuccessCallback(req, res) {
  const tranId = req.body?.tran_id || req.query?.tran_id;
  const valId = req.body?.val_id || req.query?.val_id;
  const cardType = req.body?.card_type || req.query?.card_type || 'bKash / Visa Sandbox';
  const bankTranId = req.body?.bank_tran_id || req.query?.bank_tran_id;
  const wantsJson = req.headers.accept?.includes('application/json') && req.query?.response === 'json';

  if (!tranId) {
    if (wantsJson) return res.status(400).json({ success: false, message: 'Missing transaction ID.' });
    return res.redirect(`${env.clientUrl}/payment/fail?reason=missing_tran_id`);
  }

  try {
    const { payment } = await finalizeSuccessfulPayment({ tranId, valId, cardType, bankTranId });
    if (wantsJson) {
      return res.json({
        success: true,
        message: 'Payment verified and appointment confirmed.',
        payment: serializePayment(payment),
        redirectUrl: `/payment/success?tran_id=${encodeURIComponent(tranId)}&ref=${encodeURIComponent(payment.bookingRef)}`,
      });
    }
    return res.redirect(
      `${env.clientUrl}/payment/success?tran_id=${encodeURIComponent(tranId)}&ref=${encodeURIComponent(payment.bookingRef)}`
    );
  } catch (err) {
    console.error('[SSLCommerz Success Callback Error]', err);
    if (wantsJson) {
      return res.status(err.statusCode || 409).json({
        success: false,
        message: err.message || 'Payment verification failed.',
      });
    }
    return res.redirect(`${env.clientUrl}/payment/fail?tran_id=${encodeURIComponent(tranId)}&reason=verification_error`);
  }
}

async function handleFailCallback(req, res) {
  const tranId = req.body?.tran_id || req.query?.tran_id;
  const wantsJson = req.headers.accept?.includes('application/json') && req.query?.response === 'json';

  if (tranId) {
    const { payments } = getCollections();
    await payments.updateOne(
      { transactionId: tranId, status: { $ne: PAYMENT_STATUSES.PAID } },
      { $set: { status: PAYMENT_STATUSES.FAILED, updatedAt: new Date() } }
    );
  }

  if (wantsJson) {
    return res.json({
      success: true,
      redirectUrl: `/payment/fail?tran_id=${encodeURIComponent(tranId || '')}`,
    });
  }
  return res.redirect(`${env.clientUrl}/payment/fail?tran_id=${encodeURIComponent(tranId || '')}`);
}

async function handleCancelCallback(req, res) {
  const tranId = req.body?.tran_id || req.query?.tran_id;
  const wantsJson = req.headers.accept?.includes('application/json') && req.query?.response === 'json';

  if (tranId) {
    const { payments } = getCollections();
    await payments.updateOne(
      { transactionId: tranId, status: { $ne: PAYMENT_STATUSES.PAID } },
      { $set: { status: PAYMENT_STATUSES.CANCELLED, updatedAt: new Date() } }
    );
  }

  if (wantsJson) {
    return res.json({
      success: true,
      redirectUrl: `/payment/cancel?tran_id=${encodeURIComponent(tranId || '')}`,
    });
  }
  return res.redirect(`${env.clientUrl}/payment/cancel?tran_id=${encodeURIComponent(tranId || '')}`);
}

router.post('/sslcommerz/success', handleSuccessCallback);
router.get('/sslcommerz/success', handleSuccessCallback);
router.post('/sslcommerz/fail', handleFailCallback);
router.get('/sslcommerz/fail', handleFailCallback);
router.post('/sslcommerz/cancel', handleCancelCallback);
router.get('/sslcommerz/cancel', handleCancelCallback);

router.post('/sslcommerz/ipn', async (req, res) => {
  try {
    const { tran_id: tranId, val_id: valId, status, card_type: cardType, bank_tran_id: bankTranId } = req.body || {};
    if (tranId && (status === 'VALID' || status === 'VALIDATED')) {
      await finalizeSuccessfulPayment({ tranId, valId, cardType, bankTranId });
    }
    return res.status(200).json({ received: true });
  } catch (err) {
    console.error('[SSLCommerz IPN Error]', err);
    return res.status(200).json({ received: true });
  }
});

// GET /api/payments/history — Authenticated patient's payment history
router.get('/history', verifyJWT, async (req, res, next) => {
  try {
    const { payments } = getCollections();
    const filter = req.user.role === 'admin' ? {} : { patientId: req.user.id };
    const items = await payments.find(filter).sort({ createdAt: -1 }).limit(100).toArray();
    return res.json({
      success: true,
      payments: items.map(serializePayment),
    });
  } catch (error) {
    return next(error);
  }
});

// GET /api/payments/transaction/:tranId — Receipt & transaction lookup
router.get('/transaction/:tranId', verifyJWT, async (req, res, next) => {
  try {
    const { tranId } = req.params;
    const { payments, appointments } = getCollections();
    const payment = await payments.findOne({ transactionId: tranId });
    if (!payment) {
      throw new HttpError(404, 'Transaction not found.', 'TXN_NOT_FOUND');
    }

    if (req.user.role !== 'admin' && payment.patientId !== req.user.id) {
      throw new HttpError(403, 'You do not have access to this payment record.', 'FORBIDDEN');
    }

    const appt = ObjectId.isValid(payment.appointmentId)
      ? await appointments.findOne({ _id: new ObjectId(payment.appointmentId) })
      : null;

    return res.json({
      success: true,
      payment: serializePayment(payment),
      appointment: appt
        ? {
            id: String(appt._id),
            bookingRef: appt.bookingRef,
            doctorName: appt.doctorName,
            doctorLicenseNumber: appt.doctorLicenseNumber || '',
            department: appt.department,
            clinicName: appt.clinicName,
            city: appt.city || '',
            patientName: appt.patientName,
            patientEmail: appt.patientEmail,
            patientPhone: appt.patientPhone || '',
            date: appt.date,
            timeSlot: appt.timeSlot,
            mode: appt.mode,
            fee: Number(appt.fee),
            status: appt.status,
            paymentStatus: appt.paymentStatus,
            meetingLink: appt.meetingLink || null,
          }
        : null,
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
