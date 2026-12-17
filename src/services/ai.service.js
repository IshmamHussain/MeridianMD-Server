import { GoogleGenAI } from '@google/genai';
import { getCollections } from '../config/db.js';
import { env } from '../config/env.js';

const SAFETY_DISCLAIMER =
  'MeridianMD AI Health Assistant offers warm preliminary guidance and department navigation, not a medical diagnosis or emergency care. For severe chest pain, breathing trouble, sudden weakness, or heavy bleeding, call 999 or visit the nearest emergency room right away.';

const SYMPTOM_FALLBACK_RULES = [
  {
    department: 'Cardiology',
    urgency: 'Prompt',
    keywords: ['chest', 'heart', 'palpitation', 'blood pressure', 'hypertension', 'shortness of breath', 'pulse', 'angina'],
    guidance:
      'Anything involving chest discomfort, palpitations, or elevated blood pressure deserves attentive care from a Cardiologist. Take a moment to rest comfortably, and if pain feels crushing, radiates to your arm or jaw, or makes breathing hard, please go to emergency care immediately.',
    tips: [
      'Sit calmly, breathe slowly, and note your blood pressure or pulse if you have a monitor.',
      'Jot down when the sensation started, how long it lasted, and whether exertion or caffeine triggered it.',
      'Bring any recent ECGs or blood pressure logs to your consultation.',
    ],
    followUps: [
      'It happens mostly when I exert myself',
      'What red-flag symptoms mean urgent care?',
      'Can I book an online Cardiology review?',
    ],
  },
  {
    department: 'Neurology',
    urgency: 'Prompt',
    keywords: ['migraine', 'headache', 'dizzy', 'dizziness', 'seizure', 'numbness', 'tingling', 'nerve', 'vertigo', 'tremor', 'memory'],
    guidance:
      'Frequent headaches, migraines, dizziness, or nerve tingling can really drain your week. A Neurologist can help uncover your triggers—whether screen strain, sleep shifts, or vascular patterns—and build a targeted prevention plan.',
    tips: [
      'Keep a quick note of headache timing, light/sound sensitivity, and sleep hours over the last week.',
      'Drink steady water and avoid skipping meals or sudden caffeine drops.',
      'Seek immediate urgent care if a headache hits suddenly like a thunderclap or affects vision or speech.',
    ],
    followUps: [
      'These headaches happen 2–3 times a week',
      'Bright screens definitely make it worse',
      'How can I prepare for a Neurology visit?',
    ],
  },
  {
    department: 'Pediatrics',
    urgency: 'Prompt',
    keywords: ['child', 'baby', 'infant', 'toddler', 'kid', 'son', 'daughter', 'pediatric', 'vaccine', 'newborn'],
    guidance:
      'It is always stressful when a little one is under the weather. A Pediatrician can evaluate age-specific causes safely and give you clear dosing, hydration, and comfort guidance tailored to your child.',
    tips: [
      'Track temperature readings, wet diapers or bathroom trips, and fluid intake over the past 24 hours.',
      'Offer frequent small sips of water, milk, or oral rehydration solution to keep hydration steady.',
      'Have your child’s immunization card handy for the visit.',
    ],
    followUps: [
      'They have a mild fever since yesterday',
      'What hydration signs should I watch closely?',
      'Can we do an online Pediatric video visit?',
    ],
  },
  {
    department: 'Dermatology',
    urgency: 'Routine',
    keywords: ['skin', 'rash', 'acne', 'eczema', 'itch', 'itching', 'allergy', 'hair loss', 'dandruff', 'hives', 'psoriasis', 'spot'],
    guidance:
      'Persistent rashes, itching, flare-ups, or hair concerns are super frustrating—and a Dermatologist can usually pinpoint what is going on quickly, often even through an HD Online Video visit.',
    tips: [
      'Hold off on unprescribed steroid creams so your dermatologist can see the skin clearly.',
      'Snap a sharp daylight photo in case the redness fades before your appointment.',
      'Note any new skincare products, detergents, foods, or medicines started recently.',
    ],
    followUps: [
      'It feels dry, itchy, and slightly red',
      'Can a Dermatologist diagnose this on video?',
      'What gentle skincare helps in the meantime?',
    ],
  },
  {
    department: 'Orthopedics',
    urgency: 'Routine',
    keywords: ['joint', 'knee', 'back pain', 'spine', 'fracture', 'sprain', 'shoulder', 'bone', 'arthritis', 'ankle', 'neck pain', 'ligament'],
    guidance:
      'Joint soreness, back stiffness, or sports injuries are best evaluated early by an Orthopedic specialist so you can protect mobility and recover cleanly without long-term strain.',
    tips: [
      'Ease off heavy lifting or high-impact workouts until a specialist checks the joint.',
      'For fresh swelling, gentle 15-minute cold packs can help calm inflammation.',
      'Bring any prior X-ray or MRI reports if you have them.',
    ],
    followUps: [
      'It started after a workout earlier this week',
      'Should I use ice or heat before my visit?',
      'Which Orthopedic specialist has the earliest slot?',
    ],
  },
];

function buildFallbackTriage(message) {
  const lower = message.trim().toLowerCase();

  // Handle warm greetings & casual conversation naturally (never forced symptom copy)
  const greetingRx = /^(hi|hello|hey|yo|hii+|heyy+|salam|assalamu\s*alaikum|good\s*(morning|afternoon|evening)|how\s*are\s*you|what\s*can\s*you\s*do|who\s*are\s*you)[\s!?.]*$/i;
  if (greetingRx.test(lower)) {
    return {
      reply:
        'Hey there! Welcome to MeridianMD. I’m here to listen, talk through whatever symptoms or health questions are on your mind, and help connect you with the right verified specialist when you’re ready.\n\nWhat brings you in today—are you checking on a specific symptom, looking for a preventive checkup, or just exploring how consultations work?',
      urgency: null,
      recommendedDepartments: [],
      careTips: [],
      followUpQuestions: [
        'I have a symptom I want to check',
        'I want to book a routine preventive checkup',
        'Which specialties are available for Online Video?',
      ],
      provider: 'guided-fallback',
    };
  }

  if (/^(thanks|thank\s*you|thx|appreciate|ok|okay|got\s*it)[\s!?.]*$/i.test(lower)) {
    return {
      reply:
        'You’re very welcome! Take care of yourself, and feel free to ask anytime if new questions pop up—or tap any matched specialist card to lock in a video or clinic slot whenever you’re ready.',
      urgency: null,
      recommendedDepartments: [],
      careTips: [],
      followUpQuestions: ['Tell me how to prepare for an Online Video consultation', 'Show me General Medicine specialists'],
      provider: 'guided-fallback',
    };
  }

  const emergencySignals = ['severe chest pain', 'cannot breathe', "can't breathe", 'unconscious', 'stroke', 'heavy bleeding', 'suicidal'];
  const isEmergency = emergencySignals.some((kw) => lower.includes(kw));

  const matched = SYMPTOM_FALLBACK_RULES.filter((rule) =>
    rule.keywords.some((kw) => lower.includes(kw))
  );

  if (matched.length > 0) {
    const primary = matched[0];
    const depts = Array.from(new Set(matched.map((m) => m.department)));
    return {
      reply: `${primary.guidance}\n\nI’ve pulled up verified ${primary.department} specialists on MeridianMD with open slots so you can book a Video or In-Person visit whenever you’d like.`,
      urgency: isEmergency ? 'Emergency' : primary.urgency,
      recommendedDepartments: depts,
      careTips: primary.tips,
      followUpQuestions: primary.followUps,
      provider: 'guided-fallback',
    };
  }

  return {
    reply:
      'Thanks for sharing that with me. Since those symptoms can overlap across a few everyday causes, starting with a General Medicine specialist is usually the smartest and calmest first step—they can look at the full picture, guide any basic lab checks, and coordinate a focused specialist if needed.\n\nIf you’d like to tell me a bit more about how long it’s been going on or anything else you’ve noticed, I can narrow this down even further.',
    urgency: isEmergency ? 'Emergency' : 'Routine',
    recommendedDepartments: ['General Medicine'],
    careTips: [
      'Note when you first noticed the symptoms and whether anything relieves or worsens them.',
      'Keep a quick list of any regular medicines or supplements you take.',
      'Stay well hydrated and rest until your visit.',
    ],
    followUpQuestions: [
      'It started a couple of days ago',
      'What warning signs should I watch for?',
      'Can I book a same-day Video consultation?',
    ],
    provider: 'guided-fallback',
  };
}

function parseJsonObject(text) {
  if (!text) return null;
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

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`Gemini timeout after ${ms}ms`)), ms)),
  ]);
}

export async function runHealthTriage({ message, history = [] }) {
  const { departments, doctors, slots } = getCollections();

  const availableDepts = await departments.find({}, { projection: { name: 1 } }).toArray();
  const deptNames = availableDepts.map((d) => d.name);

  let triage = null;

  if (env.geminiApiKey) {
    // Fast, reliable Gemini models prioritized by live latency (2.5s avg) — prevents serverless timeouts & 503 stalls
    const candidateModels = Array.from(
      new Set(
        [
          env.geminiModel === 'gemini-3.5-flash-lite' ? 'gemini-3.1-flash-lite' : env.geminiModel,
          'gemini-3.1-flash-lite',
          'gemini-3-flash-preview',
          'gemini-flash-lite-latest',
        ].filter(Boolean)
      )
    );

    const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });
    const historyBlock = history
      .slice(-8)
      .map((m) => `${m.role === 'user' ? 'Patient' : 'MeridianMD AI'}: ${m.content}`)
      .join('\n');

    const prompt = `You are MeridianMD AI Health Assistant — a warm, attentive, conversational, genuinely human-sounding telehealth care navigator for MeridianMD.

Available medical departments on MeridianMD: ${deptNames.join(', ')}.

Conversation style rules:
1. NEVER sound robotic or start replies with repetitive clichés like "Based on your description..." or "Based on your symptoms...". Speak naturally, empathetically, and thoughtfully—like a caring, sharp clinician-navigator chatting 1-on-1.
2. If the user is greeting you ("hello", "hi", "hey", "how are you", "thanks") or asking a general question about MeridianMD without mentioning symptoms:
   - Respond warmly and conversationally! Invite them to share what's on their mind.
   - Set "urgency" to null, "recommendedDepartments" to [], and "careTips" to [].
   - Provide 2-3 clickable "followUpQuestions" written STRICTLY in FIRST PERSON as the PATIENT speaking to you (e.g., "I have a symptom I'd like to check", "How do online video visits work?", "I'm looking for a routine checkup").
3. If the user describes symptoms, discomfort, or a medical concern:
   - Acknowledge how they feel with warmth, discuss possible everyday or clinical factors clearly (without giving a definitive diagnosis or prescribing controlled medications), explain naturally why a specific MeridianMD department is a great fit, and give 2-3 practical, tailored self-care / preparation tips.
   - Set "urgency" to "Routine", "Prompt", or "Emergency" (use "Emergency" for red-flag symptoms like severe chest pain, trouble breathing, stroke signs, fainting, severe bleeding).
   - Pick 1-2 exact department names from the available list above in "recommendedDepartments".
   - Write 2-3 clickable "followUpQuestions" written STRICTLY in FIRST PERSON from the PATIENT's perspective—things the patient might reply or ask you next!
     - NEVER write AI-to-patient questions like "How long have you been feeling this way?" or "Can I help you book an appointment?".
     - ALWAYS write patient-to-AI replies/questions like "It started 3 days ago", "What red-flag signs should I watch for?", "Can I consult a specialist online via video?", or "How should I prepare for my appointment?".

${historyBlock ? `Conversation so far:\n${historyBlock}\n` : ''}Latest user message: "${message}"

Return ONLY a valid JSON object matching this schema:
{
  "reply": "Warm, natural, meaningful conversational response (use short paragraphs with \\n\\n for readability when helpful)",
  "urgency": null | "Routine" | "Prompt" | "Emergency",
  "recommendedDepartments": [],
  "careTips": [],
  "followUpQuestions": []
}`;

    for (const modelName of candidateModels) {
      try {
        const response = await withTimeout(
          ai.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
              temperature: 0.75,
            },
          }),
          7000
        );

        const rawText = response?.text || '';
        const parsed = parseJsonObject(rawText);

        if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim()) {
          const rawDepts = Array.isArray(parsed.recommendedDepartments) ? parsed.recommendedDepartments : [];
          const validDepts = rawDepts
            .map((d) => deptNames.find((n) => n.toLowerCase() === String(d).toLowerCase()))
            .filter(Boolean);

          const validUrgency = ['Routine', 'Prompt', 'Emergency'].includes(parsed.urgency) ? parsed.urgency : null;

          triage = {
            reply: parsed.reply.trim(),
            urgency: validDepts.length > 0 ? validUrgency || 'Routine' : validUrgency,
            recommendedDepartments: Array.from(new Set(validDepts)),
            careTips: Array.isArray(parsed.careTips) ? parsed.careTips.filter(Boolean).slice(0, 4) : [],
            followUpQuestions: Array.isArray(parsed.followUpQuestions)
              ? parsed.followUpQuestions.filter(Boolean).slice(0, 3)
              : [],
            provider: `gemini:${modelName}`,
          };
          break;
        }
      } catch (err) {
        console.warn(`[MeridianMD AI] Model ${modelName} skipped:`, err?.message || err);
      }
    }
  }

  if (!triage) {
    triage = buildFallbackTriage(message);
  }

  // Only match & return live doctors when clinical departments are actually recommended
  let recommendedSpecialists = [];
  if (triage.recommendedDepartments.length > 0) {
    const deptRegexes = triage.recommendedDepartments.map(
      (d) => new RegExp(`^${d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
    );

    const matchedDoctors = await doctors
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

    recommendedSpecialists = matchedDoctors.map((doc) => {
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
  }

  return {
    ...triage,
    recommendedSpecialists,
    disclaimer: SAFETY_DISCLAIMER,
  };
}
