import { GoogleGenAI } from '@google/genai';
import { getCollections } from '../config/db.js';
import { env } from '../config/env.js';

const SAFETY_DISCLAIMER =
  'MeridianMD AI Health Assistant provides preliminary triage guidance only and does not replace professional medical diagnosis, treatment, or emergency care. If you experience severe chest pain, difficulty breathing, sudden weakness, or heavy bleeding, call emergency services immediately.';

const SYMPTOM_FALLBACK_RULES = [
  {
    department: 'Cardiology',
    urgency: 'Prompt',
    keywords: ['chest', 'heart', 'palpitation', 'blood pressure', 'hypertension', 'shortness of breath', 'pulse', 'angina'],
    guidance:
      'Symptoms involving the chest, heart rhythm, or blood pressure warrant prompt evaluation by a Cardiologist. Avoid strenuous exertion until assessed; if chest pain radiates to the arm/jaw or causes severe breathlessness, seek emergency care immediately.',
    tips: ['Rest in a calm seated position and record your blood pressure if a monitor is available.', 'Note when symptoms start, how long they last, and any triggers.', 'Bring any prior ECG or medication list to your consultation.'],
  },
  {
    department: 'Neurology',
    urgency: 'Prompt',
    keywords: ['migraine', 'headache', 'dizzy', 'dizziness', 'seizure', 'numbness', 'tingling', 'nerve', 'vertigo', 'tremor', 'memory'],
    guidance:
      'Persistent headaches, dizziness, numbness, or nerve symptoms are best evaluated by a Neurologist to identify triggers and rule out underlying neurological causes.',
    tips: ['Keep a brief log of headache frequency, duration, and light/sound sensitivity.', 'Stay hydrated and avoid skipping meals or sudden caffeine withdrawal.', 'Seek emergency care immediately if a headache is sudden/thunderclap or paired with slurred speech.'],
  },
  {
    department: 'Pediatrics',
    urgency: 'Prompt',
    keywords: ['child', 'baby', 'infant', 'toddler', 'kid', 'son', 'daughter', 'pediatric', 'vaccine', 'newborn'],
    guidance:
      'For infant or childhood symptoms, consulting a Pediatrician ensures age-appropriate assessment, safe dosing, and proper hydration monitoring.',
    tips: ['Track temperature readings and fluid intake over the past 24 hours.', 'Keep your child comfortable and offer frequent small sips of fluids or ORS.', 'Bring vaccination records to the appointment.'],
  },
  {
    department: 'Dermatology',
    urgency: 'Routine',
    keywords: ['skin', 'rash', 'acne', 'eczema', 'itch', 'itching', 'allergy', 'hair loss', 'dandruff', 'hives', 'psoriasis', 'spot'],
    guidance:
      'Skin rashes, persistent itching, acne, or hair concerns can be accurately diagnosed by a Dermatologist—often effectively via either an In-Person clinic visit or an HD Online Video consultation.',
    tips: ['Avoid applying unprescribed steroid creams before your dermatologist examines the area.', 'Take clear daylight photos of the affected area if it fluctuates.', 'Note any new soaps, detergents, foods, or medications started recently.'],
  },
  {
    department: 'Orthopedics',
    urgency: 'Routine',
    keywords: ['joint', 'knee', 'back pain', 'spine', 'fracture', 'sprain', 'shoulder', 'bone', 'arthritis', 'ankle', 'neck pain', 'ligament'],
    guidance:
      'Joint stiffness, back or spine discomfort, and sports injuries should be evaluated by an Orthopedic specialist to protect mobility and prevent chronic strain.',
    tips: ['Avoid heavy lifting or high-impact activity until evaluated.', 'Apply gentle ice packs (15 mins) for acute swelling.', 'Bring any prior X-ray or MRI reports if available.'],
  },
];

function buildFallbackTriage(message) {
  const lower = message.toLowerCase();
  const emergencySignals = ['severe chest pain', 'cannot breathe', "can't breathe", 'unconscious', 'stroke', 'heavy bleeding', 'suicidal'];
  const isEmergency = emergencySignals.some((kw) => lower.includes(kw));

  const matched = SYMPTOM_FALLBACK_RULES.filter((rule) =>
    rule.keywords.some((kw) => lower.includes(kw))
  );

  if (matched.length > 0) {
    const primary = matched[0];
    const depts = Array.from(new Set(matched.map((m) => m.department)));
    return {
      reply: `Based on your symptoms, consulting a ${primary.department} specialist is recommended. ${primary.guidance}`,
      urgency: isEmergency ? 'Emergency' : primary.urgency,
      recommendedDepartments: depts,
      careTips: primary.tips,
      followUpQuestions: [
        'How long have you been experiencing these symptoms?',
        'Are you currently taking any regular medications or managing known conditions?',
      ],
      provider: 'clinical-fallback',
    };
  }

  return {
    reply:
      'Based on your description, starting with a General Medicine specialist is the safest first step. An internal medicine physician can assess your full symptom picture, order targeted diagnostics, and coordinate any specialist referral if needed.',
    urgency: isEmergency ? 'Emergency' : 'Routine',
    recommendedDepartments: ['General Medicine'],
    careTips: [
      'Write down your symptom timeline, temperature, and any current medications.',
      'Stay well hydrated and rest before your consultation.',
      'Book an Online Video visit for fast initial triage or an In-Person slot for physical examination.',
    ],
    followUpQuestions: [
      'When did these symptoms first begin, and have they worsened?',
      'Do you have fever, fatigue, or any chronic conditions like diabetes or hypertension?',
    ],
    provider: 'clinical-fallback',
  };
}

function parseJsonObject(text) {
  const cleaned = text
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

export async function runHealthTriage({ message, history = [] }) {
  const { departments, doctors, slots } = getCollections();

  const availableDepts = await departments.find({}, { projection: { name: 1 } }).toArray();
  const deptNames = availableDepts.map((d) => d.name);

  let triage = null;

  if (env.geminiApiKey) {
    const candidateModels = Array.from(
      new Set([env.geminiModel, 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'].filter(Boolean))
    );
    const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });
    const historyBlock = history
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'Patient' : 'CareSync AI'}: ${m.content}`)
      .join('\n');

    const prompt = `You are MeridianMD AI Health Assistant, a calm, empathetic clinical triage guide for the MeridianMD Telehealth platform.
Available medical departments on MeridianMD: ${deptNames.join(', ')}.

${historyBlock ? `Recent conversation:\n${historyBlock}\n` : ''}Patient message: "${message}"

Respond ONLY with a valid JSON object (no markdown fences) matching this exact schema:
{
  "reply": "Clear, empathetic 2-4 sentence triage guidance naming the recommended medical department(s), never giving a definitive diagnosis or prescribing controlled drugs.",
  "urgency": "Routine" | "Prompt" | "Emergency",
  "recommendedDepartments": ["1 to 2 exact department names from the available list above"],
  "careTips": ["2 to 3 safe, practical preparation or self-care steps before the consultation"],
  "followUpQuestions": ["2 brief clarifying questions the patient can share with their doctor"]
}`;

    for (const modelName of candidateModels) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: prompt,
        });

        const rawText = response?.text || '';
        const parsed = parseJsonObject(rawText);

        if (parsed && typeof parsed.reply === 'string' && Array.isArray(parsed.recommendedDepartments)) {
          const validDepts = parsed.recommendedDepartments.filter((d) =>
            deptNames.some((n) => n.toLowerCase() === String(d).toLowerCase())
          );
          triage = {
            reply: parsed.reply.trim(),
            urgency: ['Routine', 'Prompt', 'Emergency'].includes(parsed.urgency) ? parsed.urgency : 'Routine',
            recommendedDepartments: validDepts.length ? validDepts : ['General Medicine'],
            careTips: Array.isArray(parsed.careTips) ? parsed.careTips.slice(0, 4) : [],
            followUpQuestions: Array.isArray(parsed.followUpQuestions) ? parsed.followUpQuestions.slice(0, 3) : [],
            provider: `gemini:${modelName}`,
          };
          break;
        }
      } catch (err) {
        console.warn(`[CareSync AI] Gemini model ${modelName} failed:`, err?.message || err);
      }
    }
  }

  if (!triage) {
    triage = buildFallbackTriage(message);
  }

  // Match recommended departments to live verified specialists on MeridianMD
  const deptRegexes = triage.recommendedDepartments.map((d) => new RegExp(`^${d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'));
  let matchedDoctors = await doctors
    .find(
      {
        isVerified: true,
        isSuspended: { $ne: true },
        department: { $in: deptRegexes },
      },
      {
        projection: {
          name: 1,
          image: 1,
          department: 1,
          specialtyTitle: 1,
          clinicName: 1,
          city: 1,
          consultationFee: 1,
          averageRating: 1,
          reviewCount: 1,
          experienceYears: 1,
          consultationModes: 1,
        },
      }
    )
    .sort({ averageRating: -1, reviewCount: -1 })
    .limit(4)
    .toArray();

  if (matchedDoctors.length === 0) {
    matchedDoctors = await doctors
      .find({ isVerified: true, isSuspended: { $ne: true } })
      .sort({ averageRating: -1 })
      .limit(3)
      .toArray();
  }

  const today = new Date().toISOString().slice(0, 10);
  const doctorIds = matchedDoctors.map((d) => String(d._id));
  const earliestSlots = doctorIds.length
    ? await slots
        .aggregate([
          {
            $match: {
              doctorId: { $in: doctorIds },
              date: { $gte: today },
              isActive: true,
              isBooked: { $ne: true },
            },
          },
          { $sort: { date: 1, startTime: 1 } },
          { $group: { _id: '$doctorId', slot: { $first: '$$ROOT' } } },
        ])
        .toArray()
    : [];

  const slotMap = new Map(earliestSlots.map((s) => [s._id, s.slot]));

  const recommendedSpecialists = matchedDoctors.map((doc) => {
    const nextSlot = slotMap.get(String(doc._id));
    return {
      id: String(doc._id),
      name: doc.name,
      image: doc.image || '',
      department: doc.department,
      specialtyTitle: doc.specialtyTitle,
      clinicName: doc.clinicName,
      city: doc.city,
      consultationFee: Number(doc.consultationFee || 0),
      averageRating: Number((doc.averageRating || 0).toFixed(1)),
      reviewCount: Number(doc.reviewCount || 0),
      experienceYears: Number(doc.experienceYears || 0),
      consultationModes: doc.consultationModes || ['In-Person', 'Online'],
      nextAvailableSlot: nextSlot
        ? {
            id: String(nextSlot._id),
            date: nextSlot.date,
            startTime: nextSlot.startTime,
            endTime: nextSlot.endTime,
            mode: nextSlot.mode,
          }
        : null,
    };
  });

  return {
    ...triage,
    recommendedSpecialists,
    disclaimer: SAFETY_DISCLAIMER,
  };
}
