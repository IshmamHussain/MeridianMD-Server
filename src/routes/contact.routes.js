import crypto from 'crypto';
import { Router } from 'express';
import { getCollections } from '../config/db.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { contactTicketSchema } from '../utils/validators.js';

const router = Router();
const contactLimiter = createRateLimiter({ windowMs: 60_000, max: 10, keyPrefix: 'contact' });

// POST /api/contact — Submit support ticket from Contact page
router.post('/', contactLimiter, async (req, res, next) => {
  try {
    const parsed = contactTicketSchema.parse(req.body);
    const { supportTickets } = getCollections();
    const ticketRef = `CS-SUP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const doc = {
      ticketRef,
      ...parsed,
      status: 'Open',
      createdAt: new Date(),
    };

    await supportTickets.insertOne(doc);
    return res.status(201).json({
      success: true,
      ticketRef,
      message: `Support ticket ${ticketRef} received. Our patient care team responds within 2 business hours.`,
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
