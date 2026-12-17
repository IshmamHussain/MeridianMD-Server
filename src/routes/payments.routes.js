import crypto from 'crypto';
import { Router } from 'express';
import { ObjectId } from 'mongodb';
import Stripe from 'stripe';
import { getCollections } from '../config/db.js';
import { env } from '../config/env.js';
import { verifyJWT } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { APPOINTMENT_STATUSES, PAYMENT_STATUSES } from '../utils/constants.js';

const router = Router();

let stripeInstance = null;
function getStripe() {
  if (!env.stripeSecretKey) {
    throw new HttpError(503, 'Stripe is not configured. Add STRIPE_SECRET_KEY in server environment.', 'STRIPE_UNCONFIGURED');
  }
  if (!stripeInstance) {
    stripeInstance = new Stripe(env.stripeSecretKey);
  }
  return stripeInstance;
}

function generateTransactionId(prefix = 'MMD-TXN') {
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${rand}`;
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
    stripeSessionId: p.stripeSessionId || null,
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
    gateway: p.gateway || 'Stripe',
    cardType: p.cardType || 'Stripe Checkout',
    status: p.status,
    paidAt: p.paidAt || null,
    createdAt: p.createdAt,
  };
}

async function validatePayableAppointment(appointmentId, user) {
  if (!appointmentId || !ObjectId.isValid(appointmentId)) {
    throw new HttpError(400, 'Valid appointmentId is required.', 'INVALID_APPOINTMENT_ID');
  }

  const { appointments, slots } = getCollections();
  const appt = await appointments.findOne({ _id: new ObjectId(appointmentId) });
  if (!appt) {
    throw new HttpError(404, 'Appointment not found.', 'NOT_FOUND');
  }
  if (appt.patientId !== user.id && user.role !== 'admin') {
    throw new HttpError(403, 'You can only pay for your own appointments.', 'FORBIDDEN');
  }
  if (appt.paymentStatus === PAYMENT_STATUSES.PAID) {
    throw new HttpError(409, 'This appointment has already been paid.', 'ALREADY_PAID');
  }
  if (appt.status === APPOINTMENT_STATUSES.CANCELLED) {
    throw new HttpError(400, 'Cancelled appointments cannot be paid.', 'APPOINTMENT_CANCELLED');
  }

  // Challenge 2: Re-verify no confirmed slot collision before charging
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
      'This consultation slot was just confirmed by another patient. Please pick another time slot.',
      'SLOT_COLLISION'
    );
  }

  if (ObjectId.isValid(appt.slotId)) {
    const slotDoc = await slots.findOne({ _id: new ObjectId(appt.slotId) });
    if (slotDoc?.isBooked) {
      throw new HttpError(409, 'This time slot is no longer available.', 'SLOT_COLLISION');
    }
  }

  return appt;
}

async function finalizeSuccessfulPayment({ tranId, stripeSessionId, valId, cardType, bankTranId }) {
  const { payments, appointments, slots, doctors } = getCollections();
  const query = stripeSessionId
    ? { $or: [{ stripeSessionId }, ...(tranId ? [{ transactionId: tranId }] : [])] }
    : { transactionId: tranId };

  const payment = await payments.findOne(query);
  if (!payment) {
    throw new HttpError(404, 'Transaction record not found.', 'TXN_NOT_FOUND');
  }

  if (payment.status === PAYMENT_STATUSES.PAID) {
    return { payment, alreadyPaid: true };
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
          valId: valId || stripeSessionId || `VAL-${payment.transactionId.slice(-6)}`,
          cardType: cardType || 'Stripe Card',
          bankTranId: bankTranId || `BNK-${payment.transactionId.slice(-8)}`,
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
          transactionId: payment.transactionId,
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

// ---------------------------------------------------------------------------
// STRIPE CHECKOUT + WEBHOOK + SERVER-VERIFIED SESSION STATUS
// ---------------------------------------------------------------------------

export async function stripeWebhookHandler(req, res) {
  try {
    const stripe = getStripe();
    const signature = req.headers['stripe-signature'];

    if (!signature || !env.stripeWebhookSecret) {
      return res.status(400).json({ success: false, message: 'Missing Stripe signature or webhook secret.' });
    }

    let event;
    try {
      event = stripe.webhooks.constructEvent(req.body, signature, env.stripeWebhookSecret);
    } catch (err) {
      console.error('[MeridianMD Stripe Webhook] Verification failed:', err.message);
      return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    const { payments } = getCollections();

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      if (session.payment_status === 'paid') {
        await finalizeSuccessfulPayment({
          stripeSessionId: session.id,
          tranId: session.metadata?.transactionId,
          valId: typeof session.payment_intent === 'string' ? session.payment_intent : session.id,
          cardType: 'Stripe Card Checkout',
        });
      }
    } else if (
      event.type === 'checkout.session.async_payment_failed' ||
      event.type === 'checkout.session.expired'
    ) {
      const session = event.data.object;
      await payments.updateOne(
        { stripeSessionId: session.id, status: { $ne: PAYMENT_STATUSES.PAID } },
        { $set: { status: PAYMENT_STATUSES.FAILED, updatedAt: new Date() } }
      );
    }

    return res.status(200).json({ received: true });
  } catch (error) {
    console.error('[MeridianMD Stripe Webhook] Error:', error.message);
    return res.status(500).json({ success: false, message: 'Webhook handler error.' });
  }
}

// POST /api/payments/stripe/create-checkout-session (and alias /create-checkout-session)
async function createStripeCheckoutHandler(req, res, next) {
  try {
    const { appointmentId } = req.body || {};
    const appt = await validatePayableAppointment(appointmentId, req.user);
    const stripe = getStripe();

    const transactionId = generateTransactionId('MMD-STR');
    const amountMinor = Math.round(Number(appt.fee) * 100);

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer_email: appt.patientEmail || req.user.email,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'bdt',
            unit_amount: amountMinor,
            product_data: {
              name: `${appt.department} Consultation — ${appt.doctorName}`,
              description: `${appt.clinicName} · ${appt.date} (${appt.timeSlot}) · ${appt.mode}`,
              images: appt.doctorImage ? [appt.doctorImage] : [],
            },
          },
        },
      ],
      metadata: {
        appointmentId: String(appt._id),
        bookingRef: appt.bookingRef,
        patientId: appt.patientId,
        transactionId,
      },
      success_url: `${env.clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}&ref=${encodeURIComponent(appt.bookingRef)}`,
      cancel_url: `${env.clientUrl}/payment/cancel?tran_id=${encodeURIComponent(transactionId)}`,
    });

    const now = new Date();
    const { payments, appointments } = getCollections();

    await Promise.all([
      payments.insertOne({
        transactionId,
        stripeSessionId: session.id,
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
        gateway: 'Stripe',
        cardType: 'Stripe Card Checkout',
        status: PAYMENT_STATUSES.UNPAID,
        valId: null,
        paidAt: null,
        createdAt: now,
        updatedAt: now,
      }),
      appointments.updateOne(
        { _id: appt._id },
        { $set: { transactionId, updatedAt: now } }
      ),
    ]);

    return res.json({
      success: true,
      mode: 'stripe',
      transactionId,
      sessionId: session.id,
      gatewayUrl: session.url,
      url: session.url,
    });
  } catch (error) {
    return next(error);
  }
}

router.post('/stripe/create-checkout-session', verifyJWT, createStripeCheckoutHandler);
router.post('/create-checkout-session', verifyJWT, createStripeCheckoutHandler);

// GET /api/payments/stripe/verify-session/:sessionId — Verifies directly with Stripe API & confirms booking
router.get('/stripe/verify-session/:sessionId', verifyJWT, async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    if (!sessionId || !sessionId.startsWith('cs_')) {
      throw new HttpError(400, 'Invalid Stripe session ID.', 'INVALID_SESSION_ID');
    }

    const stripe = getStripe();
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    const { payments, appointments } = getCollections();
    let payment = await payments.findOne({ stripeSessionId: sessionId });
    if (!payment) {
      throw new HttpError(404, 'Payment record not found for this checkout session.', 'TXN_NOT_FOUND');
    }

    if (req.user.role !== 'admin' && payment.patientId !== req.user.id) {
      throw new HttpError(403, 'You do not have access to this checkout session.', 'FORBIDDEN');
    }

    if (session.payment_status === 'paid' && payment.status !== PAYMENT_STATUSES.PAID) {
      const finalized = await finalizeSuccessfulPayment({
        stripeSessionId: session.id,
        tranId: payment.transactionId,
        valId: typeof session.payment_intent === 'string' ? session.payment_intent : session.id,
        cardType: 'Stripe Card Checkout',
      });
      payment = finalized.payment;
    }

    const appt = ObjectId.isValid(payment.appointmentId)
      ? await appointments.findOne({ _id: new ObjectId(payment.appointmentId) })
      : null;

    res.set('Cache-Control', 'no-store');
    return res.json({
      success: true,
      verified: payment.status === PAYMENT_STATUSES.PAID,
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

// ---------------------------------------------------------------------------
// SSLCOMMERZ SANDBOX SUPPORT (Preserved alongside Stripe)
// ---------------------------------------------------------------------------

router.post('/sslcommerz/init', verifyJWT, async (req, res, next) => {
  try {
    // If Stripe is configured and SSLCommerz store ID is unset, transparently route through live Stripe Checkout
    if (!hasSslCredentials() && env.stripeSecretKey) {
      return createStripeCheckoutHandler(req, res, next);
    }

    const { appointmentId } = req.body || {};
    const appt = await validatePayableAppointment(appointmentId, req.user);
    const transactionId = generateTransactionId('MMD-SSL');
    const now = new Date();
    const { payments, appointments } = getCollections();

    await Promise.all([
      payments.insertOne({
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
        gateway: 'SSLCommerz',
        cardType: '',
        status: PAYMENT_STATUSES.UNPAID,
        valId: null,
        paidAt: null,
        createdAt: now,
        updatedAt: now,
      }),
      appointments.updateOne({ _id: appt._id }, { $set: { transactionId, updatedAt: now } }),
    ]);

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
      cus_name: appt.patientName || 'MeridianMD Patient',
      cus_email: appt.patientEmail || 'patient@meridianmd.health',
      cus_add1: appt.city || 'Dhaka',
      cus_city: appt.city || 'Dhaka',
      cus_postcode: '1212',
      cus_country: 'Bangladesh',
      cus_phone: appt.patientPhone || '01700000000',
    });

    const sslRes = await fetch(`${getSslBaseUrl()}/gwprocess/v4/api.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: payload.toString(),
    });
    const sslData = await sslRes.json();

    if (sslData?.status === 'SUCCESS' && sslData?.GatewayPageURL) {
      return res.json({ success: true, mode: 'sslcommerz', transactionId, gatewayUrl: sslData.GatewayPageURL });
    }
    throw new HttpError(502, sslData?.failedreason || 'SSLCommerz initialization failed.', 'SSLCOMMERZ_INIT_FAILED');
  } catch (error) {
    return next(error);
  }
});

async function handleSslSuccess(req, res) {
  const tranId = req.body?.tran_id || req.query?.tran_id;
  const valId = req.body?.val_id || req.query?.val_id;
  const cardType = req.body?.card_type || req.query?.card_type || 'SSLCommerz';
  const bankTranId = req.body?.bank_tran_id || req.query?.bank_tran_id;
  if (!tranId) return res.redirect(`${env.clientUrl}/payment/fail?reason=missing_tran_id`);
  try {
    const { payment } = await finalizeSuccessfulPayment({ tranId, valId, cardType, bankTranId });
    return res.redirect(
      `${env.clientUrl}/payment/success?tran_id=${encodeURIComponent(tranId)}&ref=${encodeURIComponent(payment.bookingRef)}`
    );
  } catch {
    return res.redirect(`${env.clientUrl}/payment/fail?tran_id=${encodeURIComponent(tranId)}`);
  }
}

async function handleSslFail(req, res) {
  const tranId = req.body?.tran_id || req.query?.tran_id;
  if (tranId) {
    const { payments } = getCollections();
    await payments.updateOne(
      { transactionId: tranId, status: { $ne: PAYMENT_STATUSES.PAID } },
      { $set: { status: PAYMENT_STATUSES.FAILED, updatedAt: new Date() } }
    );
  }
  return res.redirect(`${env.clientUrl}/payment/fail?tran_id=${encodeURIComponent(tranId || '')}`);
}

async function handleSslCancel(req, res) {
  const tranId = req.body?.tran_id || req.query?.tran_id;
  if (tranId) {
    const { payments } = getCollections();
    await payments.updateOne(
      { transactionId: tranId, status: { $ne: PAYMENT_STATUSES.PAID } },
      { $set: { status: PAYMENT_STATUSES.CANCELLED, updatedAt: new Date() } }
    );
  }
  return res.redirect(`${env.clientUrl}/payment/cancel?tran_id=${encodeURIComponent(tranId || '')}`);
}

router.post('/sslcommerz/success', handleSslSuccess);
router.get('/sslcommerz/success', handleSslSuccess);
router.post('/sslcommerz/fail', handleSslFail);
router.get('/sslcommerz/fail', handleSslFail);
router.post('/sslcommerz/cancel', handleSslCancel);
router.get('/sslcommerz/cancel', handleSslCancel);

// GET /api/payments/history — Authenticated patient's payment history
router.get('/history', verifyJWT, async (req, res, next) => {
  try {
    const { payments } = getCollections();
    const filter = req.user.role === 'admin' ? {} : { patientId: req.user.id };
    const items = await payments.find(filter).sort({ createdAt: -1 }).limit(100).toArray();
    return res.json({ success: true, payments: items.map(serializePayment) });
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
