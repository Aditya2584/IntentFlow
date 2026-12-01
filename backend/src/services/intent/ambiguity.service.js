const VAGUE_TIME_REGEX = /\b(recent|recently|lately|a while ago|sometime)\b/i;
const VAGUE_AMOUNT_REGEX = /\b(high[- ]value|low[- ]value|large|big|small|expensive|cheap|significant)\b/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DATE_FIELDS = new Set(['transactionDate', 'createdAt', 'updatedAt']);
const AMOUNT_FIELDS = new Set(['amount', 'totalAmount', 'items.unitPrice']);

function addReasonAndQuestion(reasons, questions, reason, question) {
  if (reason && !reasons.includes(reason)) {
    reasons.push(reason);
  }
  if (question && !questions.includes(question)) {
    questions.push(question);
  }
}

/**
 * Analyze validated intent and semantic findings for ambiguities, conflicts,
 * missing delivery details, and unsupported requirements.
 */
export function analyzeAmbiguity({ command, intent, semanticResult }) {
  const reasons = [];
  const questions = [];

  // 1. Conflicting filter conditions from semantic validator (e.g., status = failed AND successful)
  for (const conflict of semanticResult.conflicts) {
    if (conflict.type === 'conflicting_equals' && Array.isArray(conflict.values)) {
      addReasonAndQuestion(
        reasons,
        questions,
        conflict.message,
        `Your request has conflicting conditions on "${conflict.field}" (${conflict.values.join(' vs ')}). Which value should be applied?`
      );
    } else {
      addReasonAndQuestion(
        reasons,
        questions,
        conflict.message,
        `Your request contains conflicting conditions on "${conflict.field}". Please clarify the intended filter.`
      );
    }
  }

  // 2. Vague date filters flagged by semantic validation or vague time phrasing without a concrete date filter
  const hasConcreteDateFilter =
    semanticResult.vagueDateFilters.length === 0 &&
    intent.filters.some((f) => DATE_FIELDS.has(f.field));

  if (semanticResult.vagueDateFilters.length > 0 || (VAGUE_TIME_REGEX.test(command) && !hasConcreteDateFilter)) {
    addReasonAndQuestion(
      reasons,
      questions,
      'Timeframe is ambiguous (for example, "recent" has no defined date range).',
      'What specific date range or timeframe should be used (for example, last 24 hours, last 7 days, or specific dates)?'
    );
  }

  // 3. Vague value/amount wording without an explicit numeric threshold filter
  const hasNumericAmountFilter = intent.filters.some(
    (f) => AMOUNT_FIELDS.has(f.field) && (typeof f.value === 'number' || Array.isArray(f.value))
  );

  if (VAGUE_AMOUNT_REGEX.test(command) && !hasNumericAmountFilter) {
    addReasonAndQuestion(
      reasons,
      questions,
      'Amount threshold is ambiguous (no numeric threshold provided).',
      'What specific numeric amount threshold should be applied (for example, greater than 5000 INR)?'
    );
  }

  // 4. Delivery destination or recipient checks
  const { delivery } = intent;
  if (delivery.requested) {
    if (!delivery.destination) {
      addReasonAndQuestion(
        reasons,
        questions,
        'Delivery was requested without specifying a destination.',
        'Where should the report be delivered (for example, download or email)?'
      );
    } else if (delivery.destination === 'email') {
      const recipient = delivery.recipient?.trim() || '';
      if (!EMAIL_REGEX.test(recipient)) {
        const targetLabel = delivery.destination_label ? ` for "${delivery.destination_label}"` : '';
        addReasonAndQuestion(
          reasons,
          questions,
          'Email delivery was requested without a valid recipient email address.',
          `Please provide the recipient's email address${targetLabel}.`
        );
      }
    } else if (delivery.destination === 'slack' && !delivery.recipient?.trim()) {
      addReasonAndQuestion(
        reasons,
        questions,
        'Slack delivery was requested without specifying a target channel or recipient.',
        'Which Slack channel or user should receive the report?'
      );
    }
  }

  // 5. Preserve genuine model-detected clarification if no rule above already produced a question
  if (intent.clarification_needed && intent.clarification_question?.trim()) {
    const modelQuestion = intent.clarification_question.trim();
    const isUnsupportedOnly =
      semanticResult.unsupportedRequirements.length > 0 &&
      reasons.length === 0 &&
      delivery.destination === 'other';

    if (!isUnsupportedOnly && questions.length === 0) {
      addReasonAndQuestion(
        reasons,
        questions,
        'Additional clarification is needed to fulfill the request accurately.',
        modelQuestion
      );
    }
  }

  const clarificationNeeded = questions.length > 0;
  const unsupportedRequirements = semanticResult.unsupportedRequirements;

  const resolvedIntent = {
    ...intent,
    clarification_needed: clarificationNeeded,
    clarification_question: clarificationNeeded ? questions.join(' ') : null,
    unsupported_requirements: unsupportedRequirements,
  };

  if (clarificationNeeded) {
    return {
      outcome: 'clarification_required',
      clarificationNeeded: true,
      clarificationQuestion: resolvedIntent.clarification_question,
      reasons,
      unsupportedRequirements,
      resolvedIntent,
    };
  }

  if (unsupportedRequirements.length > 0 || intent.intent === 'unsupported') {
    return {
      outcome: 'unsupported',
      clarificationNeeded: false,
      clarificationQuestion: null,
      reasons: [],
      unsupportedRequirements:
        unsupportedRequirements.length > 0
          ? unsupportedRequirements
          : ['The requested action is not currently supported.'],
      resolvedIntent,
    };
  }

  return {
    outcome: 'valid',
    clarificationNeeded: false,
    clarificationQuestion: null,
    reasons: [],
    unsupportedRequirements: [],
    resolvedIntent,
  };
}
