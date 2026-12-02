import { z } from 'zod';

const ALLOWED_URL_PROTOCOLS = new Set(['http:', 'https:']);

export function isSupportedWebUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    return ALLOWED_URL_PROTOCOLS.has(parsed.protocol) && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export const safeWebUrlSchema = z
  .string()
  .trim()
  .min(1)
  .refine(isSupportedWebUrl, {
    message: 'URL must be a valid http:// or https:// web address.',
  });

export const browserTabMetadataSchema = z
  .object({
    domain: z.string().trim().min(1).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    contentType: z.string().trim().max(100).nullable().optional(),
    language: z.string().trim().max(32).nullable().optional(),
  })
  .strict();

export const browserTabSchema = z
  .object({
    tabId: z.string().trim().min(1),
    url: safeWebUrlSchema,
    title: z.string().trim().max(500).default(''),
    metadata: browserTabMetadataSchema.optional(),
    extractedContent: z.string().max(25000).nullable().optional(),
    userSelected: z.boolean().default(false),
    isActive: z.boolean().default(false),
  })
  .strict();

export const browserPermissionsSchema = z
  .object({
    origins: z.array(z.string().trim().min(1)).default([]),
    allowActiveTab: z.boolean().default(false),
    allowSelectedTabs: z.boolean().default(false),
    allowNewTabs: z.boolean().default(false),
  })
  .strict();

export const browserContextSchema = z
  .object({
    sessionId: z.string().trim().min(1),
    source: z.enum(['chrome_extension', 'manual', 'fixture']).default('chrome_extension'),
    timestamp: z.string().trim().min(1),
    grantedPermissions: browserPermissionsSchema,
    activeTab: browserTabSchema.nullable().default(null),
    selectedTabs: z.array(browserTabSchema).default([]),
  })
  .strict();
