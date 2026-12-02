import crypto from 'node:crypto';
import mongoose from 'mongoose';
import AuditLog from '../../models/AuditLog.js';

const SENSITIVE_KEY_PATTERN = /(api[-_]?key|password|token|secret|authorization|credential)/i;

function sanitizeMetadata(value) {
  if (!value || typeof value !== 'object') {
    return {};
  }

  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === 'object' && item !== null ? sanitizeMetadata(item) : item));
  }

  const sanitized = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      continue;
    }
    sanitized[key] = typeof val === 'object' && val !== null ? sanitizeMetadata(val) : val;
  }
  return sanitized;
}

/**
 * Create an in-memory audit store useful for isolated unit tests when MongoDB is not connected.
 */
export function createInMemoryAuditStore() {
  const records = [];
  return {
    async create(entry) {
      records.push(entry);
      return entry;
    },
    getRecords() {
      return [...records];
    },
  };
}

/**
 * Record a security or approval audit event.
 * Uses MongoDB AuditLog when connected unless a custom auditStore is provided.
 */
export async function recordAuditEvent(
  { actorId, actorRole = null, eventType, targetId, targetType, reason, result, metadata = {} },
  { auditStore = null } = {}
) {
  const entry = {
    eventId: `AUD-${crypto.randomUUID()}`,
    actorId: actorId || 'anonymous',
    actorRole: actorRole || null,
    eventType,
    targetId,
    targetType,
    reason,
    result,
    metadata: sanitizeMetadata(metadata),
    timestamp: new Date(),
  };

  if (auditStore) {
    return auditStore.create(entry);
  }

  if (mongoose.connection.readyState === 1) {
    return AuditLog.create(entry);
  }

  return entry;
}
