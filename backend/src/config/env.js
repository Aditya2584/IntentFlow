import dotenv from 'dotenv';

dotenv.config();

/**
 * Centralized environment configuration for the IntentFlow backend.
 */
export const env = {
  port: Number(process.env.PORT) || 5000,
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  nodeEnv: process.env.NODE_ENV || 'development',
};
