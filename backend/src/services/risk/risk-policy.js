/**
 * Deterministic Risk & Data Sensitivity Policy for IntentFlow.
 * Field classifications are derived directly from the Customer, Order, and Payment Mongoose schemas.
 */

export const ASSESSMENT_POLICY_VERSION = '1.0';

export const RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

export const DATA_SENSITIVITY_LEVELS = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'];

export const SENSITIVITY_RANK = {
  PUBLIC: 0,
  INTERNAL: 1,
  CONFIDENTIAL: 2,
  RESTRICTED: 3,
};

/**
 * Risk-level score thresholds (0–100 scale):
 * - 0–24   (LOW):      Narrow, non-destructive or low-sensitivity internal operations.
 * - 25–54  (MEDIUM):   Controlled access/processing of internal or confidential data within the app boundary.
 * - 55–79  (HIGH):     Portable exports of confidential data or single-step external sharing requiring safeguards.
 * - 80–100 (CRITICAL): Reserved for workflows involving RESTRICTED data, unverified/missing recipients,
 *                      or compounding high-risk stages (e.g., confidential bulk export combined with
 *                      unconfigured external delivery) where strict approval and verification are mandatory.
 */
export const RISK_THRESHOLDS = [
  { minScore: 80, level: 'CRITICAL' },
  { minScore: 55, level: 'HIGH' },
  { minScore: 25, level: 'MEDIUM' },
  { minScore: 0, level: 'LOW' },
];

/**
 * Policy-driven field and entity data classification based on Customer, Order, and Payment schemas.
 * Extensible: add new entities or fields here without modifying the scoring engine.
 */
export const DATA_CLASSIFICATION_POLICY = {
  customers: {
    entityBaselineSensitivity: 'CONFIDENTIAL',
    baselineReason: 'Customer records contain personal identity and contact information (name, email).',
    fields: {
      _id: { sensitivity: 'INTERNAL', reason: 'Internal MongoDB document identifier.' },
      customerId: { sensitivity: 'INTERNAL', reason: 'Internal business customer identifier.' },
      name: { sensitivity: 'CONFIDENTIAL', reason: 'Customer full name is personal identifying information.' },
      email: { sensitivity: 'CONFIDENTIAL', reason: 'Customer email address is personal contact information.' },
      accountStatus: { sensitivity: 'INTERNAL', reason: 'Operational account lifecycle status.' },
      createdAt: { sensitivity: 'INTERNAL', reason: 'Internal account creation timestamp.' },
      updatedAt: { sensitivity: 'INTERNAL', reason: 'Internal record update timestamp.' },
    },
  },
  orders: {
    entityBaselineSensitivity: 'CONFIDENTIAL',
    baselineReason: 'Order records link customers to commercial purchase amounts and pricing details.',
    fields: {
      _id: { sensitivity: 'INTERNAL', reason: 'Internal MongoDB document identifier.' },
      orderId: { sensitivity: 'INTERNAL', reason: 'Internal business order identifier.' },
      customer: { sensitivity: 'CONFIDENTIAL', reason: 'Reference linking the order to an identifiable customer.' },
      items: { sensitivity: 'CONFIDENTIAL', reason: 'Order line items include commercial unit pricing.' },
      'items.productName': { sensitivity: 'INTERNAL', reason: 'Product name purchased in an order.' },
      'items.quantity': { sensitivity: 'INTERNAL', reason: 'Line-item quantity ordered.' },
      'items.unitPrice': { sensitivity: 'CONFIDENTIAL', reason: 'Commercial unit pricing information.' },
      totalAmount: { sensitivity: 'CONFIDENTIAL', reason: 'Total financial order value.' },
      status: { sensitivity: 'INTERNAL', reason: 'Operational order fulfillment status.' },
      createdAt: { sensitivity: 'INTERNAL', reason: 'Internal order creation timestamp.' },
      updatedAt: { sensitivity: 'INTERNAL', reason: 'Internal record update timestamp.' },
    },
  },
  payments: {
    entityBaselineSensitivity: 'CONFIDENTIAL',
    baselineReason: 'Payment records contain financial amounts, banking institutions, and customer/order references.',
    fields: {
      _id: { sensitivity: 'INTERNAL', reason: 'Internal MongoDB document identifier.' },
      transactionId: { sensitivity: 'INTERNAL', reason: 'Internal payment transaction identifier.' },
      customer: { sensitivity: 'CONFIDENTIAL', reason: 'Reference linking the payment to an identifiable customer.' },
      order: { sensitivity: 'INTERNAL', reason: 'Internal reference to the associated order.' },
      amount: { sensitivity: 'CONFIDENTIAL', reason: 'Financial transaction amount.' },
      currency: { sensitivity: 'PUBLIC', reason: 'Standard currency code (e.g., INR).' },
      status: { sensitivity: 'INTERNAL', reason: 'Operational payment settlement status.' },
      paymentMethod: { sensitivity: 'INTERNAL', reason: 'Payment rail category (UPI, card, net_banking, wallet).' },
      bankName: { sensitivity: 'CONFIDENTIAL', reason: 'Customer banking institution information.' },
      failureReason: { sensitivity: 'INTERNAL', reason: 'Operational gateway or bank failure diagnostic reason.' },
      transactionDate: { sensitivity: 'INTERNAL', reason: 'Transaction execution timestamp.' },
      createdAt: { sensitivity: 'INTERNAL', reason: 'Internal record creation timestamp.' },
      updatedAt: { sensitivity: 'INTERNAL', reason: 'Internal record update timestamp.' },
    },
  },
  browser: {
    entityBaselineSensitivity: 'INTERNAL',
    baselineReason: 'Browser webpage context is treated as untrusted user-selected page content.',
    fields: {},
  },
  cross_source: {
    entityBaselineSensitivity: 'CONFIDENTIAL',
    baselineReason: 'Cross-source workflows combine authorized business records with browser context.',
    fields: {},
  },
  none: {
    entityBaselineSensitivity: 'INTERNAL',
    baselineReason: 'General workflow without direct database record exposure.',
    fields: {},
  },
};

export const SENSITIVITY_SCORE_WEIGHTS = {
  PUBLIC: 0,
  INTERNAL: 12,
  CONFIDENTIAL: 25,
  RESTRICTED: 45,
};

export const DELIVERY_DESTINATION_POLICY = {
  download: {
    boundary: 'internal_session',
    baseScore: 12,
    description: 'User-initiated local download within the authenticated application session.',
  },
  email: {
    boundary: 'external',
    baseScore: 35,
    description: 'External email delivery sends data outside the application boundary.',
  },
  google_drive: {
    boundary: 'external',
    baseScore: 35,
    description: 'External Google Drive upload shares data with a third-party cloud storage service.',
  },
  slack: {
    boundary: 'external',
    baseScore: 35,
    description: 'External Slack delivery transmits data to an external messaging workspace.',
  },
  other: {
    boundary: 'external_unverified',
    baseScore: 45,
    description: 'Unverified external destination outside known integration boundaries.',
  },
};

export const MITIGATION_CATALOGUE = {
  RESTRICT_ACCESS: 'Restrict access to authorised users.',
  MINIMISE_FIELDS: 'Minimise the fields included in a report.',
  MASK_CUSTOMER_INFO: 'Mask sensitive customer information.',
  APPLY_FILTERS: 'Narrow query scope with explicit filters where possible.',
  VERIFY_RECIPIENT: 'Verify recipient identity.',
  REQUIRE_APPROVAL_EXTERNAL: 'Require approval before external data sharing.',
  PREFER_INTERNAL_DESTINATION: 'Prefer an internal destination when appropriate.',
  CONFIGURE_DESTINATION: 'Verify and configure the delivery destination integration before execution.',
};

export function mapScoreToRiskLevel(score) {
  for (const band of RISK_THRESHOLDS) {
    if (score >= band.minScore) {
      return band.level;
    }
  }
  return 'LOW';
}

export function maxSensitivity(levelA, levelB) {
  return SENSITIVITY_RANK[levelA] >= SENSITIVITY_RANK[levelB] ? levelA : levelB;
}

export function getFieldClassification(entity, field) {
  const entityPolicy = DATA_CLASSIFICATION_POLICY[entity];
  if (!entityPolicy) {
    return { sensitivity: 'CONFIDENTIAL', reason: `Default conservative classification for unknown entity "${entity}".` };
  }

  if (field && entityPolicy.fields[field]) {
    return entityPolicy.fields[field];
  }

  return {
    sensitivity: entityPolicy.entityBaselineSensitivity,
    reason: entityPolicy.baselineReason,
  };
}
