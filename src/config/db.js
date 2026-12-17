import { MongoClient } from 'mongodb';
import { env } from './env.js';

let client = null;
let db = null;
let indexesEnsured = false;

export async function connectDb() {
  if (db && client) return { db, client };
  if (!env.mongodbUri) {
    throw new Error('MONGODB_URI is missing in environment configuration.');
  }

  const isServerless = Boolean(process.env.VERCEL);
  client = new MongoClient(env.mongodbUri, {
    maxPoolSize: isServerless ? 5 : 20,
    minPoolSize: isServerless ? 0 : 2,
    serverSelectionTimeoutMS: 8000,
    connectTimeoutMS: 8000,
  });

  await client.connect();
  db = client.db(env.mongodbDbName);

  // Skip blocking 13 index round-trips on serverless cold starts (indexes are created by seed / local boot)
  if (!isServerless && !indexesEnsured) {
    await ensureIndexes(db);
    indexesEnsured = true;
  }

  return { db, client };
}

export function getDb() {
  if (!db) {
    throw new Error('Database not initialized. Call connectDb() first.');
  }
  return db;
}

export function getClient() {
  if (!client) {
    throw new Error('MongoClient not initialized. Call connectDb() first.');
  }
  return client;
}

export function getCollections() {
  const database = getDb();
  return {
    users: database.collection('users'),
    doctors: database.collection('doctors'),
    departments: database.collection('departments'),
    slots: database.collection('slots'),
    appointments: database.collection('appointments'),
    payments: database.collection('payments'),
    reviews: database.collection('reviews'),
    supportTickets: database.collection('support_tickets'),
    aiLogs: database.collection('ai_triage_logs'),
  };
}

export async function ensureIndexes(database) {
  const doctors = database.collection('doctors');
  const departments = database.collection('departments');
  const slots = database.collection('slots');
  const appointments = database.collection('appointments');
  const payments = database.collection('payments');
  const reviews = database.collection('reviews');

  await Promise.all([
    doctors.createIndex({ userId: 1 }, { unique: true }),
    doctors.createIndex({ department: 1, city: 1, consultationFee: 1 }),
    doctors.createIndex({ isVerified: 1, verificationStatus: 1, averageRating: -1 }),
    departments.createIndex({ slug: 1 }, { unique: true }),
    slots.createIndex({ doctorId: 1, date: 1, startTime: 1, endTime: 1 }, { unique: true }),
    slots.createIndex({ doctorId: 1, date: 1, isActive: 1 }),
    appointments.createIndex(
      { doctorId: 1, date: 1, timeSlot: 1 },
      {
        unique: true,
        partialFilterExpression: {
          status: { $in: ['Confirmed', 'In-Progress'] },
        },
        name: 'unique_confirmed_doctor_slot',
      }
    ),
    appointments.createIndex({ patientId: 1, createdAt: -1 }),
    appointments.createIndex({ doctorId: 1, date: 1, status: 1 }),
    payments.createIndex({ transactionId: 1 }, { unique: true }),
    payments.createIndex({ appointmentId: 1 }),
    payments.createIndex({ patientId: 1, createdAt: -1 }),
    reviews.createIndex({ appointmentId: 1 }, { unique: true }),
    reviews.createIndex({ doctorId: 1, createdAt: -1 }),
  ]);
}
