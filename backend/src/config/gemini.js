import { GoogleGenAI } from '@google/genai';
import './env.js';

let cachedClient = null;
let cachedApiKey = null;

/**
 * Create a service error with an explicit HTTP status code.
 */
function createConfigError(message, statusCode = 503) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

/**
 * Return the configured GoogleGenAI client initialized from GEMINI_API_KEY.
 */
export function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    throw createConfigError('Gemini API is not configured: missing GEMINI_API_KEY.');
  }

  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({ apiKey });
    cachedApiKey = apiKey;
  }

  return cachedClient;
}

/**
 * Return the configured Gemini model name from GEMINI_MODEL.
 */
export function getGeminiModel() {
  const model = process.env.GEMINI_MODEL?.trim();

  if (!model) {
    throw createConfigError('Gemini model is not configured: missing GEMINI_MODEL.');
  }

  return model;
}
