import { z } from 'zod';

export const passwordPolicySchema = z
  .string()
  .min(6, 'Password must be at least 6 characters long.')
  .max(128, 'Password must be 128 characters or fewer.')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter.')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter.');

export const timeHHMMSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Time must be in HH:mm 24-hour format.');

export const dateYYYYMMDDSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.');

export function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export const createSlotSchema = z
  .object({
    date: dateYYYYMMDDSchema,
    startTime: timeHHMMSchema,
    endTime: timeHHMMSchema,
    fee: z.coerce.number().min(100, 'Consultation fee must be at least 100 BDT.').max(50000),
    mode: z.enum(['In-Person', 'Online']),
    locationNote: z.string().trim().max(180).optional().default(''),
  })
  .refine((data) => toMinutes(data.endTime) > toMinutes(data.startTime), {
    message: 'End time must be later than start time.',
    path: ['endTime'],
  });

export const updateSlotSchema = z
  .object({
    date: dateYYYYMMDDSchema.optional(),
    startTime: timeHHMMSchema.optional(),
    endTime: timeHHMMSchema.optional(),
    fee: z.coerce.number().min(100).max(50000).optional(),
    mode: z.enum(['In-Person', 'Online']).optional(),
    locationNote: z.string().trim().max(180).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (data) => {
      if (data.startTime && data.endTime) {
        return toMinutes(data.endTime) > toMinutes(data.startTime);
      }
      return true;
    },
    { message: 'End time must be later than start time.', path: ['endTime'] }
  );

export const createAppointmentSchema = z.object({
  slotId: z.string().trim().min(1, 'Please select a valid consultation slot.'),
  symptoms: z.string().trim().min(3, 'Please briefly describe your symptoms or visit reason.').max(1200),
  medicalHistory: z.string().trim().max(1500).optional().default(''),
  patientPhone: z.string().trim().max(30).optional().default(''),
});

export const prescriptionSchema = z.object({
  diagnosis: z.string().trim().min(2, 'Diagnosis is required.').max(400),
  medications: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        dosage: z.string().trim().min(1),
        frequency: z.string().trim().min(1),
        duration: z.string().trim().min(1),
        instructions: z.string().trim().max(240).optional().default(''),
      })
    )
    .min(1, 'Add at least one medication or care directive.'),
  consultationNotes: z.string().trim().max(2000).optional().default(''),
  followUpDate: z.string().trim().max(40).optional().default(''),
});

export const reviewSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().min(4, 'Please share a brief note about your consultation.').max(800),
});

export const doctorProfileSchema = z.object({
  department: z.string().trim().min(2).max(80),
  specialtyTitle: z.string().trim().min(2).max(120),
  clinicName: z.string().trim().min(2).max(140),
  city: z.string().trim().min(2).max(80),
  address: z.string().trim().min(4).max(240),
  consultationFee: z.coerce.number().min(100).max(50000),
  experienceYears: z.coerce.number().int().min(0).max(60),
  qualifications: z.string().trim().min(2).max(220),
  licenseNumber: z.string().trim().min(3).max(80),
  licenseDocumentUrl: z.string().trim().max(500).optional().default(''),
  bio: z.string().trim().min(10).max(1500),
  languages: z.array(z.string().trim().min(1)).max(8).optional().default(['English', 'Bengali']),
  consultationModes: z.array(z.enum(['In-Person', 'Online'])).min(1).optional().default(['In-Person', 'Online']),
});

export const contactTicketSchema = z.object({
  name: z.string().trim().min(2, 'Name is required.').max(120),
  email: z.string().trim().email('Please provide a valid email address.'),
  subject: z.string().trim().min(3, 'Subject is required.').max(160),
  message: z.string().trim().min(10, 'Message must be at least 10 characters.').max(2000),
  priority: z.enum(['Standard', 'Urgent']).optional().default('Standard'),
});

export const aiTriageSchema = z.object({
  message: z.string().trim().min(2, 'Please describe your symptoms or health question.').max(1500),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(2000),
      })
    )
    .max(12)
    .optional()
    .default([]),
});
