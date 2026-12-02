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

export const browserHeadingSchema = z
  .object({
    level: z.enum(['h1', 'h2', 'h3', 'h4']),
    text: z.string().trim().min(1).max(300),
  })
  .strict();

export const browserLinkSchema = z
  .object({
    text: z.string().trim().min(1).max(200),
    url: safeWebUrlSchema,
  })
  .strict();

export const browserTabMetadataSchema = z
  .object({
    domain: z.string().trim().min(1).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    contentType: z.string().trim().max(100).nullable().optional(),
    language: z.string().trim().max(32).nullable().optional(),
    canonicalUrl: safeWebUrlSchema.nullable().optional(),
    headings: z.array(browserHeadingSchema).max(40).optional(),
    selectedText: z.string().trim().max(4000).nullable().optional(),
    links: z.array(browserLinkSchema).max(30).optional(),
    structuredData: z.record(z.string(), z.unknown()).optional(),
    contentSizeBytes: z.number().int().min(0).max(200000).optional(),
    extractionStatus: z
      .enum(['extracted', 'metadata_only', 'restricted', 'failed', 'not_requested'])
      .optional(),
    extractionError: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export const browserTabSchema = z
  .object({
    tabId: z.string().trim().min(1),
    url: safeWebUrlSchema,
    title: z.string().trim().max(500).default(''),
    windowId: z.number().int().optional(),
    status: z.enum(['loading', 'complete']).optional(),
    favIconUrl: safeWebUrlSchema.nullable().optional(),
    accessStatus: z
      .enum(['accessible', 'restricted', 'permission_required', 'unavailable'])
      .optional(),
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
    extractionPermitted: z.boolean().optional(),
  })
  .strict();

export const browserAvailabilitySchema = z
  .object({
    status: z.enum(['accessible', 'restricted', 'permission_required', 'unavailable', 'not_required']),
    reason: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export const browserContextSchema = z
  .object({
    sessionId: z.string().trim().min(1),
    source: z.enum(['chrome_extension', 'manual', 'fixture']).default('chrome_extension'),
    timestamp: z.string().trim().min(1),
    availability: browserAvailabilitySchema.optional(),
    grantedPermissions: browserPermissionsSchema,
    activeTab: browserTabSchema.nullable().default(null),
    selectedTabs: z.array(browserTabSchema).default([]),
    explicitUrls: z.array(safeWebUrlSchema).max(20).optional(),
    sources: z.array(browserTabSchema).max(20).optional(),
  })
  .strict();
