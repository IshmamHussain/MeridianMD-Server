import { betterAuth } from 'better-auth';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { jwt } from 'better-auth/plugins';
import { env } from './env.js';

let authInstance = null;

export function initAuth(db, client) {
  if (authInstance) return authInstance;

  const socialProviders = {};
  if (env.googleClientId && env.googleClientSecret) {
    socialProviders.google = {
      clientId: env.googleClientId,
      clientSecret: env.googleClientSecret,
    };
  }

  authInstance = betterAuth({
    secret: env.betterAuthSecret,
    baseURL: env.betterAuthUrl,
    trustedOrigins: env.trustedOrigins,
    database: mongodbAdapter(db, { client }),
    user: {
      modelName: 'users',
      additionalFields: {
        role: {
          type: 'string',
          required: false,
          defaultValue: 'user',
          input: true,
        },
        isSuspended: {
          type: 'boolean',
          required: false,
          defaultValue: false,
          input: false,
        },
        phone: {
          type: 'string',
          required: false,
          defaultValue: '',
          input: true,
        },
        bio: {
          type: 'string',
          required: false,
          defaultValue: '',
          input: true,
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
      maxPasswordLength: 128,
      autoSignIn: true,
    },
    socialProviders,
    plugins: [
      jwt({
        jwks: {
          keyPairConfig: {
            alg: 'EdDSA',
          },
        },
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            // Only allow 'user' (Patient) or 'operator' (Doctor/Clinic) during public registration.
            // Admin accounts can never be self-assigned.
            const safeRole = user.role === 'operator' ? 'operator' : 'user';
            return {
              data: {
                ...user,
                role: safeRole,
                isSuspended: false,
                phone: user.phone || '',
                bio: user.bio || '',
                savedDoctors: [],
              },
            };
          },
        },
      },
    },
    advanced: {
      defaultCookieAttributes: {
        sameSite: env.isProd ? 'none' : 'lax',
        secure: env.isProd,
        httpOnly: true,
        path: '/',
      },
      useSecureCookies: env.isProd,
    },
  });

  return authInstance;
}

export function getAuth() {
  if (!authInstance) {
    throw new Error('BetterAuth has not been initialized. Call initAuth(db, client) first.');
  }
  return authInstance;
}
