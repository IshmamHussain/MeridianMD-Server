# MeridianMD Server — Telehealth & Specialist Care Booking API

Express.js 5 + MongoDB Atlas backend powering **MeridianMD** (Assignment-10_CAT_0001), featuring BetterAuth + JWT RBAC middleware, atomic slot collision prevention, MongoDB aggregation analytics, SSLCommerz Sandbox payments, Google Gemini AI Health Assistant triage, and ImgBB uploads.

## Live & Demo Links
- **Frontend Repository:** https://github.com/IshmamHussain/MeridianMD-Client
- **Server Repository:** https://github.com/IshmamHussain/MeridianMD-Server
- **Live Site:** https://caresync-health.vercel.app

## Demo Credentials (Seeded via `npm run seed`)
| Role | Email | Password |
|---|---|---|
| **Admin** | `admin@caresync.com` | `Admin@1234` |
| **Specialist / Operator** | `doctor@caresync.com` | `Doctor@1234` |
| **Patient / User** | `patient@caresync.com` | `Patient@1234` |

## Key Technical Architecture
1. **Challenge 1 — MongoDB Aggregation Pipeline (`GET /api/analytics/operator`):** Uses `$match`, `$group`, and `$project` to calculate total paid revenue, monthly appointment volume, consultation mode breakdown, and average patient ratings per specialist (plus global Admin analytics at `GET /api/analytics/admin`).
2. **Challenge 2 — Slot Collision & Double-Booking Prevention (`POST /api/appointments` & `POST /api/slots`):** Pre-validates overlapping specialist slot ranges and enforces an atomic partial unique index (`unique_confirmed_doctor_slot`) on `(doctorId, date, timeSlot)` for `Confirmed` / `In-Progress` bookings.
3. **Challenge 3 — Role-Based Token Middleware:** `verifyJWT` and `requireRole('admin' | 'operator' | 'user')` secure `/api/appointments`, `/api/slots`, `/api/analytics/*`, and `/api/admin/*`, returning strict `401` / `403` statuses.
4. **Challenge 4 — Compound Search, Filtering & Pagination (`GET /api/doctors`):** Multi-field filtering (`search`, `department`, `location`/`city`, `minFee`, `maxFee`, `mode`), multi-mode sorting, and server-side `.skip()` / `.limit()` pagination.
5. **Payments (Stripe Checkout & Webhooks + SSLCommerz):** `/api/payments/stripe/create-checkout-session`, `/api/payments/stripe/verify-session/:sessionId`, and raw-body verified `/api/payments/stripe/webhook` (plus SSLCommerz Sandbox routes) with MongoDB transaction audit persistence.
6. **Deployment Ready:** Runs natively on Render (`npm start`) or serverless on Vercel (`api/index.js` + `vercel.json`).
6. **AI Health Assistant (`POST /api/ai/triage`):** Google Gemini API triage guidance paired with live verified specialist recommendations queried from MongoDB and mandatory clinical safety disclaimers.

## Local Setup
```bash
npm install
cp .env.example .env
# Populate MONGODB_URI, GEMINI_API_KEY, IMGBB_API_KEY, Google OAuth & SSLCommerz Sandbox keys
npm run seed
npm run dev
```
