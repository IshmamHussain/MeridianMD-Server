export const ROLES = Object.freeze({
  ADMIN: 'admin',
  OPERATOR: 'operator',
  USER: 'user',
});

export const APPOINTMENT_STATUSES = Object.freeze({
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  IN_PROGRESS: 'In-Progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
});

export const PAYMENT_STATUSES = Object.freeze({
  UNPAID: 'Unpaid',
  PAID: 'Paid',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  REFUNDED: 'Refunded',
});

export const CONSULTATION_MODES = Object.freeze(['In-Person', 'Online']);

export const DEFAULT_DEPARTMENTS = [
  {
    slug: 'cardiology',
    name: 'Cardiology',
    tagline: 'Heart rhythm, hypertension, preventive cardiac care & diagnostics',
    description: 'Comprehensive cardiovascular evaluation, ECG & echocardiography interpretation, chest pain triage, and long-term hypertension management.',
    icon: 'HeartPulse',
    accent: '#B94A48',
  },
  {
    slug: 'neurology',
    name: 'Neurology',
    tagline: 'Migraine, stroke recovery, epilepsy & peripheral nerve care',
    description: 'Specialist neurological consultations covering chronic headaches, sleep disorders, neuropathy, movement disorders, and neuro-rehabilitation.',
    icon: 'Brain',
    accent: '#0E3F3B',
  },
  {
    slug: 'pediatrics',
    name: 'Pediatrics',
    tagline: 'Newborn wellness, immunizations, childhood fever & growth care',
    description: 'Compassionate child healthcare from infancy through adolescence, including vaccination schedules, respiratory infections, and developmental milestones.',
    icon: 'Baby',
    accent: '#2A7B6F',
  },
  {
    slug: 'dermatology',
    name: 'Dermatology',
    tagline: 'Clinical skin care, eczema, acne, allergy & trichology',
    description: 'Evidence-based diagnosis and treatment for dermatological conditions, allergic reactions, hair loss, and preventive skin screenings.',
    icon: 'Sparkles',
    accent: '#B86B35',
  },
  {
    slug: 'orthopedics',
    name: 'Orthopedics',
    tagline: 'Joint care, sports injuries, spine alignment & fracture recovery',
    description: 'Musculoskeletal evaluations, arthritis therapy, ligament and sports trauma rehabilitation, and non-surgical spine care.',
    icon: 'Bone',
    accent: '#4F6460',
  },
  {
    slug: 'general-medicine',
    name: 'General Medicine',
    tagline: 'Primary diagnostics, chronic diabetes, thyroid & internal medicine',
    description: 'First-line internal medicine specialists managing multi-system symptoms, metabolic health, preventive screenings, and specialist referrals.',
    icon: 'Stethoscope',
    accent: '#1E5B55',
  },
];
