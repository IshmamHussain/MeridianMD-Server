import { ObjectId } from 'mongodb';
import { getAuth, initAuth } from './config/auth.js';
import { connectDb, getCollections } from './config/db.js';
import { env } from './config/env.js';
import { DEFAULT_DEPARTMENTS } from './utils/constants.js';

function addDaysISO(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function pastMonthDate(monthsAgo, day = 14) {
  const d = new Date();
  d.setMonth(d.getMonth() - monthsAgo);
  d.setDate(day);
  return d.toISOString().slice(0, 10);
}

async function ensureBetterAuthUser({ name, email, password, role, image = '', phone = '', bio = '' }) {
  const { users } = getCollections();
  const existing = await users.findOne({ email: email.toLowerCase() });
  if (existing) {
    await users.updateOne(
      { _id: existing._id },
      { $set: { role, name, image: image || existing.image, phone: phone || existing.phone, bio: bio || existing.bio, isSuspended: false } }
    );
    return users.findOne({ _id: existing._id });
  }

  const auth = getAuth();
  await auth.api.signUpEmail({
    body: {
      name,
      email: email.toLowerCase(),
      password,
      image,
      role: role === 'operator' ? 'operator' : 'user',
      phone,
      bio,
    },
  });

  const created = await users.findOne({ email: email.toLowerCase() });
  if (created && role === 'admin') {
    await users.updateOne({ _id: created._id }, { $set: { role: 'admin', isSuspended: false } });
    return users.findOne({ _id: created._id });
  }
  return created;
}

const LICENSE_DOC_SAMPLE =
  'https://images.unsplash.com/photo-1589829545856-d10d557cf95f?auto=format&fit=crop&w=1000&q=80';

const SEED_DOCTORS = [
  {
    name: 'Dr. Farhana Rahman',
    email: 'doctor@caresync.com',
    password: 'Doctor@1234',
    phone: '+880 1711-402810',
    image: 'https://images.unsplash.com/photo-1559839734-2b71ea197ec2?auto=format&fit=crop&w=640&q=80',
    department: 'Cardiology',
    specialtyTitle: 'Senior Consultant, Interventional Cardiology',
    clinicName: 'Gulshan Cardiac Sanctuary',
    city: 'Dhaka',
    address: 'House 42, Road 71, Gulshan-2, Dhaka 1212',
    consultationFee: 1800,
    experienceYears: 14,
    qualifications: 'MBBS, MD (Cardiology), FCPS, FACC',
    licenseNumber: 'BMDC-A-48219',
    licenseDocumentUrl: LICENSE_DOC_SAMPLE,
    bio: 'Specialist in preventive cardiology, complex hypertension, arrhythmia evaluation, and non-invasive cardiac imaging with 14 years of tertiary hospital experience.',
    languages: ['English', 'Bengali'],
    consultationModes: ['In-Person', 'Online'],
    isVerified: true,
    verificationStatus: 'Approved',
    featured: true,
    averageRating: 4.94,
    reviewCount: 4,
    totalConsultations: 620,
  },
  {
    name: 'Dr. Tanvir Ahmed Chowdhury',
    email: 'tanvir.neuro@caresync.com',
    password: 'Doctor@1234',
    phone: '+880 1712-991044',
    image: 'https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?auto=format&fit=crop&w=640&q=80',
    department: 'Neurology',
    specialtyTitle: 'Consultant Neurologist & Headache Specialist',
    clinicName: 'Banani Neuro & Spine Center',
    city: 'Dhaka',
    address: 'Plot 19, Kemal Ataturk Avenue, Banani, Dhaka 1213',
    consultationFee: 1600,
    experienceYears: 12,
    qualifications: 'MBBS, FCPS (Medicine), MD (Neurology)',
    licenseNumber: 'BMDC-A-51904',
    licenseDocumentUrl: LICENSE_DOC_SAMPLE,
    bio: 'Focused on chronic migraine prophylaxis, neuropathic pain, post-stroke neurorehabilitation, and evidence-based sleep disorder management.',
    languages: ['English', 'Bengali'],
    consultationModes: ['In-Person', 'Online'],
    isVerified: true,
    verificationStatus: 'Approved',
    featured: true,
    averageRating: 4.9,
    reviewCount: 2,
    totalConsultations: 485,
  },
  {
    name: 'Dr. Nusrat Jahan Siddiqui',
    email: 'nusrat.pediatrics@caresync.com',
    password: 'Doctor@1234',
    phone: '+880 1713-664201',
    image: 'https://images.unsplash.com/photo-1594824476967-48c8b964273f?auto=format&fit=crop&w=640&q=80',
    department: 'Pediatrics',
    specialtyTitle: 'Lead Pediatrician & Neonatology Consultant',
    clinicName: 'Dhanmondi Child Wellness Pavilion',
    city: 'Dhaka',
    address: 'House 14/A, Satmasjid Road, Dhanmondi, Dhaka 1209',
    consultationFee: 1200,
    experienceYears: 11,
    qualifications: 'MBBS, DCH, FCPS (Pediatrics)',
    licenseNumber: 'BMDC-A-54772',
    licenseDocumentUrl: LICENSE_DOC_SAMPLE,
    bio: 'Dedicated to newborn development, childhood respiratory care, immunization planning, and calm parent-first telehealth consultations.',
    languages: ['English', 'Bengali'],
    consultationModes: ['In-Person', 'Online'],
    isVerified: true,
    verificationStatus: 'Approved',
    featured: true,
    averageRating: 4.96,
    reviewCount: 2,
    totalConsultations: 740,
  },
  {
    name: 'Dr. Mehreen Karim',
    email: 'mehreen.derm@caresync.com',
    password: 'Doctor@1234',
    phone: '+880 1714-882190',
    image: 'https://images.unsplash.com/photo-1651008376811-b90baee60c1f?auto=format&fit=crop&w=640&q=80',
    department: 'Dermatology',
    specialtyTitle: 'Clinical Dermatologist & Aesthetic Physician',
    clinicName: 'Chattogram Bay Skin Institute',
    city: 'Chattogram',
    address: 'Level 4, East Nasirabad Medical Plaza, Chattogram 4000',
    consultationFee: 1400,
    experienceYears: 9,
    qualifications: 'MBBS, DDV, FCPS (Dermatology & Venereology)',
    licenseNumber: 'BMDC-A-61203',
    licenseDocumentUrl: LICENSE_DOC_SAMPLE,
    bio: 'Treats chronic eczema, adult acne, autoimmune skin disorders, and clinical trichology with gentle, barrier-first dermatological protocols.',
    languages: ['English', 'Bengali'],
    consultationModes: ['In-Person', 'Online'],
    isVerified: true,
    verificationStatus: 'Approved',
    featured: true,
    averageRating: 4.88,
    reviewCount: 2,
    totalConsultations: 390,
  },
  {
    name: 'Dr. Mahmudul Hasan Khan',
    email: 'mahmudul.ortho@caresync.com',
    password: 'Doctor@1234',
    phone: '+880 1715-309412',
    image: 'https://images.unsplash.com/photo-1622253692010-333f2da6031d?auto=format&fit=crop&w=640&q=80',
    department: 'Orthopedics',
    specialtyTitle: 'Consultant Orthopedic & Sports Injury Surgeon',
    clinicName: 'Uttara Mobility & Spine Clinic',
    city: 'Dhaka',
    address: 'Sector 7, Sonargaon Janapath, Uttara, Dhaka 1230',
    consultationFee: 1500,
    experienceYears: 15,
    qualifications: 'MBBS, MS (Orthopedic Surgery), AO Fellow',
    licenseNumber: 'BMDC-A-43811',
    licenseDocumentUrl: LICENSE_DOC_SAMPLE,
    bio: 'Specializes in ACL/meniscus rehabilitation, conservative lumbar disc care, osteoarthritis joint preservation, and sports biomechanics.',
    languages: ['English', 'Bengali'],
    consultationModes: ['In-Person', 'Online'],
    isVerified: true,
    verificationStatus: 'Approved',
    featured: true,
    averageRating: 4.85,
    reviewCount: 1,
    totalConsultations: 510,
  },
  {
    name: 'Dr. Rafiqul Islam Bhuiyan',
    email: 'rafiqul.medicine@caresync.com',
    password: 'Doctor@1234',
    phone: '+880 1716-554019',
    image: 'https://images.unsplash.com/photo-1537368910025-700350fe46c7?auto=format&fit=crop&w=640&q=80',
    department: 'General Medicine',
    specialtyTitle: 'Professor of Internal Medicine & Metabolic Health',
    clinicName: 'Sylhet Meridian Medical Center',
    city: 'Sylhet',
    address: 'Zindabazar Health Arcade, Sylhet 3100',
    consultationFee: 1000,
    experienceYears: 18,
    qualifications: 'MBBS, FCPS (Internal Medicine), MRCP (UK)',
    licenseNumber: 'BMDC-A-37920',
    licenseDocumentUrl: LICENSE_DOC_SAMPLE,
    bio: 'Comprehensive internal medicine physician overseeing diabetes remission plans, thyroid disorders, unexplained fevers, and preventive annual panels.',
    languages: ['English', 'Bengali'],
    consultationModes: ['In-Person', 'Online'],
    isVerified: true,
    verificationStatus: 'Approved',
    featured: true,
    averageRating: 4.92,
    reviewCount: 1,
    totalConsultations: 920,
  },
  {
    name: 'Dr. Samira Tasnim Haque',
    email: 'samira.cardio@caresync.com',
    password: 'Doctor@1234',
    phone: '+880 1717-223980',
    image: 'https://images.unsplash.com/photo-1614608682850-e0d6ed316d47?auto=format&fit=crop&w=640&q=80',
    department: 'Cardiology',
    specialtyTitle: 'Consultant Clinical Cardiologist & Echo Specialist',
    clinicName: 'Chattogram Bay Skin Institute',
    city: 'Chattogram',
    address: 'Panchlaish Medical Avenue, Chattogram 4203',
    consultationFee: 1500,
    experienceYears: 10,
    qualifications: 'MBBS, MD (Cardiology)',
    licenseNumber: 'BMDC-A-59441',
    licenseDocumentUrl: LICENSE_DOC_SAMPLE,
    bio: 'Specializes in women’s cardiovascular health, pregnancy-related hypertension, lipid optimization, and preventive cardiac tele-monitoring.',
    languages: ['English', 'Bengali'],
    consultationModes: ['Online', 'In-Person'],
    isVerified: true,
    verificationStatus: 'Approved',
    featured: false,
    averageRating: 4.87,
    reviewCount: 1,
    totalConsultations: 315,
  },
  {
    name: 'Dr. Rezwanul Kabir',
    email: 'rezwan.medicine@caresync.com',
    password: 'Doctor@1234',
    phone: '+880 1718-773120',
    image: 'https://images.unsplash.com/photo-1582750433449-648ed127bb54?auto=format&fit=crop&w=640&q=80',
    department: 'General Medicine',
    specialtyTitle: 'Internal Medicine & Infectious Disease Specialist',
    clinicName: 'Gulshan Cardiac Sanctuary',
    city: 'Dhaka',
    address: 'House 42, Road 71, Gulshan-2, Dhaka 1212',
    consultationFee: 900,
    experienceYears: 8,
    qualifications: 'MBBS, MD (Internal Medicine)',
    licenseNumber: 'BMDC-A-64102',
    licenseDocumentUrl: LICENSE_DOC_SAMPLE,
    bio: 'Provides rapid telehealth diagnostics for viral syndromes, respiratory infections, gastrointestinal care, and structured chronic disease follow-up.',
    languages: ['English', 'Bengali'],
    consultationModes: ['Online', 'In-Person'],
    isVerified: true,
    verificationStatus: 'Approved',
    featured: false,
    averageRating: 4.82,
    reviewCount: 1,
    totalConsultations: 280,
  },
  {
    name: 'Dr. Anika Tabassum',
    email: 'anika.neuro.pending@caresync.com',
    password: 'Doctor@1234',
    phone: '+880 1719-119023',
    image: 'https://images.unsplash.com/photo-1643297654416-05795d62e39c?auto=format&fit=crop&w=640&q=80',
    department: 'Neurology',
    specialtyTitle: 'Associate Consultant, Clinical Neurology',
    clinicName: 'Rajshahi Neuro Diagnostics',
    city: 'Rajshahi',
    address: 'Laxmipur Medical Road, Rajshahi 6000',
    consultationFee: 1100,
    experienceYears: 6,
    qualifications: 'MBBS, MD (Neurology)',
    licenseNumber: 'BMDC-A-71830',
    licenseDocumentUrl: LICENSE_DOC_SAMPLE,
    bio: 'Applicant specialist focusing on epilepsy clinics, EEG interpretation, and peripheral neuropathy management.',
    languages: ['English', 'Bengali'],
    consultationModes: ['Online', 'In-Person'],
    isVerified: false,
    verificationStatus: 'Pending',
    featured: false,
    averageRating: 0,
    reviewCount: 0,
    totalConsultations: 0,
  },
  {
    name: 'Dr. Kamrul Ahsan',
    email: 'kamrul.ortho.pending@caresync.com',
    password: 'Doctor@1234',
    phone: '+880 1719-442190',
    image: 'https://images.unsplash.com/photo-1618498082410-b4aa22193b38?auto=format&fit=crop&w=640&q=80',
    department: 'Orthopedics',
    specialtyTitle: 'Orthopedic Trauma & Joint Replacement Specialist',
    clinicName: 'Sylhet Meridian Medical Center',
    city: 'Sylhet',
    address: 'Zindabazar Health Arcade, Sylhet 3100',
    consultationFee: 1300,
    experienceYears: 7,
    qualifications: 'MBBS, D-Ortho, MS (Orthopedics)',
    licenseNumber: 'BMDC-A-69304',
    licenseDocumentUrl: LICENSE_DOC_SAMPLE,
    bio: 'Applicant specialist in knee arthroplasty, shoulder impingement rehab, and musculoskeletal ultrasound.',
    languages: ['English', 'Bengali'],
    consultationModes: ['In-Person'],
    isVerified: false,
    verificationStatus: 'Pending',
    featured: false,
    averageRating: 0,
    reviewCount: 0,
    totalConsultations: 0,
  },
];

async function runSeed() {
  const { db, client } = await connectDb();
  initAuth(db, client);
  const { users, doctors, departments, slots, appointments, payments, reviews } = getCollections();

  console.log('[CareSync Seed] Seeding departments...');
  for (const dept of DEFAULT_DEPARTMENTS) {
    await departments.updateOne(
      { slug: dept.slug },
      { $setOnInsert: { ...dept, createdAt: new Date() } },
      { upsert: true }
    );
  }

  console.log('[CareSync Seed] Seeding Admin & Demo Patient...');
  await ensureBetterAuthUser({
    name: env.seedAdminName,
    email: env.seedAdminEmail,
    password: env.seedAdminPassword,
    role: 'admin',
    phone: '+880 1700-100200',
    bio: 'Chief Clinical Operations Administrator at CareSync Health.',
    image: 'https://images.unsplash.com/photo-1560250097-0b93528c311a?auto=format&fit=crop&w=400&q=80',
  });

  const patientUser = await ensureBetterAuthUser({
    name: 'Arafat Hossain',
    email: 'patient@caresync.com',
    password: 'Patient@1234',
    role: 'user',
    phone: '+880 1722-558899',
    bio: 'Software engineer based in Dhaka managing preventive health checkups through CareSync.',
    image: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=400&q=80',
  });

  const patient2 = await ensureBetterAuthUser({
    name: 'Maliha Rahman',
    email: 'maliha.patient@caresync.com',
    password: 'Patient@1234',
    role: 'user',
    phone: '+880 1722-661144',
    bio: 'Architect and parent of two using CareSync for pediatrics and dermatology visits.',
    image: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?auto=format&fit=crop&w=400&q=80',
  });

  console.log('[CareSync Seed] Seeding Specialists & Clinics...');
  const seededDoctorRecords = [];

  for (const docSpec of SEED_DOCTORS) {
    const userDoc = await ensureBetterAuthUser({
      name: docSpec.name,
      email: docSpec.email,
      password: docSpec.password,
      role: 'operator',
      phone: docSpec.phone,
      bio: docSpec.bio,
      image: docSpec.image,
    });

    const userId = String(userDoc._id);
    const departmentSlug = docSpec.department.toLowerCase().replace(/\s+/g, '-');

    const existingDoctor = await doctors.findOne({ userId });
    if (existingDoctor) {
      seededDoctorRecords.push(existingDoctor);
      continue;
    }

    const insertDoc = {
      userId,
      name: docSpec.name,
      email: docSpec.email,
      image: docSpec.image,
      department: docSpec.department,
      departmentSlug,
      specialtyTitle: docSpec.specialtyTitle,
      clinicName: docSpec.clinicName,
      city: docSpec.city,
      address: docSpec.address,
      consultationFee: docSpec.consultationFee,
      experienceYears: docSpec.experienceYears,
      qualifications: docSpec.qualifications,
      licenseNumber: docSpec.licenseNumber,
      licenseDocumentUrl: docSpec.licenseDocumentUrl,
      bio: docSpec.bio,
      languages: docSpec.languages,
      consultationModes: docSpec.consultationModes,
      isVerified: docSpec.isVerified,
      verificationStatus: docSpec.verificationStatus,
      isSuspended: false,
      featured: docSpec.featured,
      averageRating: docSpec.averageRating,
      reviewCount: docSpec.reviewCount,
      totalConsultations: docSpec.totalConsultations,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const res = await doctors.insertOne(insertDoc);
    seededDoctorRecords.push({ ...insertDoc, _id: res.insertedId });
  }

  // Save 2 favorite doctors to the demo patient's wishlist
  if (seededDoctorRecords.length >= 2) {
    await users.updateOne(
      { _id: patientUser._id },
      { $addToSet: { savedDoctors: { $each: [String(seededDoctorRecords[0]._id), String(seededDoctorRecords[2]._id)] } } }
    );
  }

  console.log('[CareSync Seed] Seeding upcoming consultation slots...');
  const slotTemplates = [
    { startTime: '09:30', endTime: '10:00', mode: 'Online' },
    { startTime: '11:00', endTime: '11:30', mode: 'In-Person' },
    { startTime: '15:00', endTime: '15:30', mode: 'In-Person' },
    { startTime: '18:30', endTime: '19:00', mode: 'Online' },
  ];

  for (const doc of seededDoctorRecords.filter((d) => d.isVerified)) {
    const doctorId = String(doc._id);
    for (let offset = 0; offset <= 6; offset += 1) {
      const dateStr = addDaysISO(offset);
      for (const tpl of slotTemplates) {
        const exists = await slots.findOne({
          doctorId,
          date: dateStr,
          startTime: tpl.startTime,
          endTime: tpl.endTime,
        });
        if (!exists) {
          await slots.insertOne({
            doctorId,
            doctorUserId: doc.userId,
            doctorName: doc.name,
            clinicName: doc.clinicName,
            department: doc.department,
            date: dateStr,
            startTime: tpl.startTime,
            endTime: tpl.endTime,
            fee: doc.consultationFee,
            mode: tpl.mode,
            locationNote: tpl.mode === 'Online' ? 'CareSync HD Video Room' : doc.clinicName,
            isBooked: false,
            isActive: true,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
      }
    }
  }

  // Seed rich historical + upcoming appointments, payments, prescriptions, and reviews if none exist yet
  const existingAppts = await appointments.countDocuments({});
  if (existingAppts === 0 && seededDoctorRecords.length >= 6) {
    console.log('[CareSync Seed] Seeding historical & upcoming appointments, prescriptions, payments, and reviews...');
    const [farhana, tanvir, nusrat, mehreen, mahmudul, rafiqul] = seededDoctorRecords;

    const sampleBookings = [
      {
        bookingRef: 'CS-BK-260914-A101',
        doctor: farhana,
        patient: patientUser,
        date: pastMonthDate(3, 12),
        startTime: '11:00',
        endTime: '11:30',
        mode: 'In-Person',
        status: 'Completed',
        paymentStatus: 'Paid',
        attended: true,
        symptoms: 'Intermittent resting palpitations after high caffeine intake and elevated systolic readings (138/88).',
        medicalHistory: 'Family history of mild hypertension; no known drug allergies.',
        prescription: {
          rxId: 'RX-260914-A101',
          diagnosis: 'Stage 1 Essential Hypertension with Benign Sinus Tachycardia',
          medications: [
            {
              name: 'Amlodipine 5mg',
              dosage: '1 tablet',
              frequency: 'Once daily (morning)',
              duration: '30 days',
              instructions: 'Take after breakfast; log blood pressure twice weekly.',
            },
            {
              name: 'Magnesium Glycinate 200mg',
              dosage: '1 capsule',
              frequency: 'Once daily at bedtime',
              duration: '30 days',
              instructions: 'Supports sleep quality and vascular relaxation.',
            },
          ],
          consultationNotes:
            '12-lead ECG normal sinus rhythm. Advised reducing daily caffeine below 150mg, 30-minute brisk walk 5x/week, and lipid profile prior to follow-up.',
          followUpDate: pastMonthDate(2, 12),
          issuedBy: farhana.name,
          licenseNumber: farhana.licenseNumber,
          issuedAt: new Date(pastMonthDate(3, 12)).toISOString(),
        },
        review: {
          rating: 5,
          comment:
            'Dr. Farhana explained my ECG line by line without rushing. Having the digital prescription and receipt right in CareSync made follow-up effortless.',
        },
      },
      {
        bookingRef: 'CS-BK-261018-B204',
        doctor: farhana,
        patient: patient2,
        date: pastMonthDate(2, 18),
        startTime: '18:30',
        endTime: '19:00',
        mode: 'Online',
        status: 'Completed',
        paymentStatus: 'Paid',
        attended: true,
        symptoms: 'Annual preventive cardiac screening review and cholesterol panel interpretation.',
        medicalHistory: 'Mildly elevated LDL (142 mg/dL).',
        prescription: {
          rxId: 'RX-261018-B204',
          diagnosis: 'Borderline Hyperlipidemia — Preventive Lifestyle Management',
          medications: [
            {
              name: 'Omega-3 EPA/DHA 1000mg',
              dosage: '1 softgel',
              frequency: 'Once daily with dinner',
              duration: '60 days',
              instructions: 'Combine with Mediterranean-style fiber-rich diet.',
            },
          ],
          consultationNotes: 'No statin needed currently. Repeat fasting lipid panel in 3 months.',
          followUpDate: addDaysISO(21),
          issuedBy: farhana.name,
          licenseNumber: farhana.licenseNumber,
          issuedAt: new Date(pastMonthDate(2, 18)).toISOString(),
        },
        review: {
          rating: 5,
          comment:
            'The online video consultation started right on time and saved me two hours of Dhaka traffic. Clear, empathetic advice.',
        },
      },
      {
        bookingRef: 'CS-BK-261110-C309',
        doctor: tanvir,
        patient: patientUser,
        date: pastMonthDate(1, 10),
        startTime: '09:30',
        endTime: '10:00',
        mode: 'Online',
        status: 'Completed',
        paymentStatus: 'Paid',
        attended: true,
        symptoms: 'Recurring right-sided throbbing migraines with screen glare sensitivity twice a week.',
        medicalHistory: 'Long coding hours; occasional neck tension.',
        prescription: {
          rxId: 'RX-261110-C309',
          diagnosis: 'Episodic Migraine without Aura',
          medications: [
            {
              name: 'Sumatriptan 50mg',
              dosage: '1 tablet',
              frequency: 'At onset of migraine (max 2/week)',
              duration: 'As needed',
              instructions: 'Take early at headache onset with water.',
            },
            {
              name: 'Riboflavin (Vitamin B2) 400mg',
              dosage: '1 tablet',
              frequency: 'Once daily',
              duration: '60 days',
              instructions: 'Preventive nutritional support for migraine frequency.',
            },
          ],
          consultationNotes: 'Recommended ergonomic monitor height, 20-20-20 visual breaks, and hydration target of 2.5L daily.',
          followUpDate: addDaysISO(18),
          issuedBy: tanvir.name,
          licenseNumber: tanvir.licenseNumber,
          issuedAt: new Date(pastMonthDate(1, 10)).toISOString(),
        },
        review: {
          rating: 5,
          comment:
            'Dr. Tanvir pinpointed my migraine triggers immediately. My weekly headaches dropped to almost zero within three weeks.',
        },
      },
      {
        bookingRef: 'CS-BK-261124-D412',
        doctor: nusrat,
        patient: patient2,
        date: pastMonthDate(1, 22),
        startTime: '15:00',
        endTime: '15:30',
        mode: 'In-Person',
        status: 'Completed',
        paymentStatus: 'Paid',
        attended: true,
        symptoms: '4-year-old seasonal cough and routine influenza immunization review.',
        medicalHistory: 'Up to date on EPI schedule; mild dust allergy.',
        prescription: null,
        review: {
          rating: 5,
          comment:
            'So gentle with my son! The Dhanmondi clinic had zero wait time because our CareSync slot was confirmed.',
        },
      },
      {
        bookingRef: 'CS-BK-261202-E515',
        doctor: mehreen,
        patient: patient2,
        date: pastMonthDate(0, Math.max(1, new Date().getDate() - 4)),
        startTime: '18:30',
        endTime: '19:00',
        mode: 'Online',
        status: 'Completed',
        paymentStatus: 'Paid',
        attended: true,
        symptoms: 'Dry winter eczema flare along forearms with mild itching.',
        medicalHistory: 'Sensitive skin since childhood.',
        prescription: null,
        review: {
          rating: 5,
          comment:
            'Clear skincare plan with fragrance-free barrier repair routine. Saw visible improvement in five days.',
        },
      },
      {
        bookingRef: 'CS-BK-261205-F618',
        doctor: mahmudul,
        patient: patientUser,
        date: pastMonthDate(0, Math.max(1, new Date().getDate() - 2)),
        startTime: '15:00',
        endTime: '15:30',
        mode: 'In-Person',
        status: 'Completed',
        paymentStatus: 'Paid',
        attended: true,
        symptoms: 'Mild right knee soreness after weekend 10K run.',
        medicalHistory: 'No previous ligament injuries.',
        prescription: null,
        review: {
          rating: 4,
          comment: 'Thorough biomechanical exam and practical patellar strengthening exercises.',
        },
      },
      // Upcoming Confirmed Appointment for Demo Patient & Dr. Farhana (Operator)
      {
        bookingRef: 'CS-BK-261219-G721',
        doctor: farhana,
        patient: patientUser,
        date: addDaysISO(1),
        startTime: '11:00',
        endTime: '11:30',
        mode: 'In-Person',
        status: 'Confirmed',
        paymentStatus: 'Paid',
        attended: false,
        symptoms: 'Follow-up blood pressure log review and lipid panel evaluation.',
        medicalHistory: 'Currently on Amlodipine 5mg daily; average BP now 122/78.',
        prescription: null,
        review: null,
      },
      // Upcoming Confirmed Online Consultation for Dr. Farhana Queue
      {
        bookingRef: 'CS-BK-261219-H822',
        doctor: farhana,
        patient: patient2,
        date: addDaysISO(1),
        startTime: '18:30',
        endTime: '19:00',
        mode: 'Online',
        status: 'Confirmed',
        paymentStatus: 'Paid',
        attended: false,
        symptoms: '3-month fasting lipid panel follow-up and resting heart rate check.',
        medicalHistory: 'Taking Omega-3 daily; exercising 4x/week.',
        prescription: null,
        review: null,
      },
      // Pending Unpaid Appointment for Demo Patient (can test Pay Now or Cancel!)
      {
        bookingRef: 'CS-BK-261221-J930',
        doctor: rafiqul,
        patient: patientUser,
        date: addDaysISO(3),
        startTime: '09:30',
        endTime: '10:00',
        mode: 'Online',
        status: 'Pending',
        paymentStatus: 'Unpaid',
        attended: false,
        symptoms: 'Annual metabolic blood panel review and Vitamin D dosage check.',
        medicalHistory: 'Mild Vitamin D insufficiency noted last year.',
        prescription: null,
        review: null,
      },
    ];

    for (const item of sampleBookings) {
      const doctorId = String(item.doctor._id);
      const timeSlot = `${item.startTime} - ${item.endTime}`;
      const matchedSlot = await slots.findOne({
        doctorId,
        date: item.date,
        startTime: item.startTime,
      });

      const tranId = item.paymentStatus === 'Paid' ? `CS-TXN-${item.bookingRef.replace('CS-BK-', '')}` : null;
      const apptDoc = {
        bookingRef: item.bookingRef,
        slotId: matchedSlot ? String(matchedSlot._id) : `hist-${item.bookingRef}`,
        doctorId,
        doctorUserId: item.doctor.userId,
        doctorName: item.doctor.name,
        doctorImage: item.doctor.image,
        doctorLicenseNumber: item.doctor.licenseNumber,
        department: item.doctor.department,
        clinicName: item.doctor.clinicName,
        city: item.doctor.city,
        patientId: String(item.patient._id),
        patientName: item.patient.name,
        patientEmail: item.patient.email,
        patientPhone: item.patient.phone || '+880 1700-000000',
        patientImage: item.patient.image || '',
        date: item.date,
        startTime: item.startTime,
        endTime: item.endTime,
        timeSlot,
        mode: item.mode,
        fee: item.doctor.consultationFee,
        symptoms: item.symptoms,
        medicalHistory: item.medicalHistory,
        status: item.status,
        paymentStatus: item.paymentStatus,
        transactionId: tranId,
        attended: item.attended,
        meetingLink: item.mode === 'Online' ? `https://meet.caresync.health/room/${item.bookingRef.toLowerCase()}` : null,
        prescription: item.prescription,
        hasReview: Boolean(item.review),
        createdAt: new Date(item.date),
        updatedAt: new Date(),
      };

      const apptRes = await appointments.insertOne(apptDoc);

      if (matchedSlot && item.status === 'Confirmed') {
        await slots.updateOne({ _id: matchedSlot._id }, { $set: { isBooked: true } });
      }

      if (tranId) {
        await payments.insertOne({
          transactionId: tranId,
          valId: `SSL-VAL-${item.bookingRef.slice(-4)}`,
          appointmentId: String(apptRes.insertedId),
          bookingRef: item.bookingRef,
          patientId: String(item.patient._id),
          patientName: item.patient.name,
          patientEmail: item.patient.email,
          doctorId,
          doctorName: item.doctor.name,
          department: item.doctor.department,
          amount: item.doctor.consultationFee,
          currency: 'BDT',
          gateway: 'SSLCommerz',
          cardType: item.mode === 'Online' ? 'bKash-SSLCommerz' : 'VISA-SSLCommerz',
          status: 'Paid',
          paidAt: new Date(item.date),
          createdAt: new Date(item.date),
          updatedAt: new Date(),
        });
      }

      if (item.review) {
        await reviews.insertOne({
          appointmentId: String(apptRes.insertedId),
          doctorId,
          patientId: String(item.patient._id),
          patientName: item.patient.name,
          patientImage: item.patient.image || '',
          rating: item.review.rating,
          comment: item.review.comment,
          createdAt: new Date(item.date),
        });
      }
    }
  }

  console.log('[CareSync Seed] Complete!');
  console.log('  Admin:    admin@caresync.com / Admin@1234');
  console.log('  Operator: doctor@caresync.com / Doctor@1234');
  console.log('  Patient:  patient@caresync.com / Patient@1234');
  await client.close();
}

runSeed().catch((err) => {
  console.error('[CareSync Seed] Error:', err);
  process.exit(1);
});
