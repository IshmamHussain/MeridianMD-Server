import { Router } from 'express';
import { getCollections } from '../config/db.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { runHealthTriage } from '../services/ai.service.js';
import { aiTriageSchema } from '../utils/validators.js';

const router = Router();
const aiLimiter = createRateLimiter({ windowMs: 60_000, max: 25, keyPrefix: 'ai-triage' });

// POST /api/ai/triage — CareSync AI Health Assistant
router.post('/triage', aiLimiter, async (req, res, next) => {
  try {
    const parsed = aiTriageSchema.parse(req.body);
    const result = await runHealthTriage(parsed);

    // Log anonymized triage department metrics asynchronously (non-blocking)
    const { aiLogs } = getCollections();
    aiLogs
      .insertOne({
        recommendedDepartments: result.recommendedDepartments,
        urgency: result.urgency,
        provider: result.provider,
        createdAt: new Date(),
      })
      .catch(() => {});

    return res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
