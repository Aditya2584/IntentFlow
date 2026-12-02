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
 * Analyze validated intent, semantic findings, and optional browser context for
 * ambiguities, missing browser tabs/recipients, conflicts, and unsupported requirements.
 */
export function analyzeAmbiguity({ command, intent, semanticResult, browserContext = null }) {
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

  // 2. Vague date filters or vague time phrasing without a concrete date filter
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

  // 4. Browser context availability checks when existing tab(s) are required
  const sourceReqs = intent.source_requirements;
  const hasActiveTab = Boolean(browserContext?.activeTab);
  const selectedTabCount = browserContext?.selectedTabs?.length || 0;
  const hasExplicitUrls =
    Boolean(intent.browser_plan_hints?.target_urls?.length) ||
    Boolean(browserContext?.explicitUrls?.length) ||
    Boolean(browserContext?.sources?.length);
  const hasSearchQueries = Boolean(intent.browser_plan_hints?.search_queries?.length);

  if (sourceReqs?.requires_selected_tabs && selectedTabCount === 0 && !hasActiveTab && !hasExplicitUrls && !hasSearchQueries) {
    addReasonAndQuestion(
      reasons,
      questions,
      'This command requires user-selected browser tabs, but no selected tabs were provided.',
      'Please select the browser tabs you want to include, or provide the webpage URLs.'
    );
  } else if (sourceReqs?.requires_existing_tab && !hasActiveTab && selectedTabCount === 0 && !hasExplicitUrls) {
    const availabilityStatus = browserContext?.availability?.status;
    const availabilityReason = browserContext?.availability?.reason;

    if (availabilityStatus === 'restricted') {
      addReasonAndQuestion(
        reasons,
        questions,
        availabilityReason || 'The current Chrome page is restricted by browser security policy.',
        'This active browser page is restricted and cannot be inspected. Please switch to an accessible webpage tab or paste its URL.'
      );
    } else if (availabilityStatus === 'permission_required') {
      addReasonAndQuestion(
        reasons,
        questions,
        availabilityReason || 'Permission is required to read the active browser tab.',
        'Please grant active-tab access in the IntentFlow side panel or paste the webpage URL.'
      );
    } else if (availabilityStatus === 'unavailable') {
      addReasonAndQuestion(
        reasons,
        questions,
        availabilityReason || 'No active accessible webpage tab was detected.',
        'No accessible webpage tab is currently active. Please open a webpage or paste its URL.'
      );
    } else {
      addReasonAndQuestion(
        reasons,
        questions,
        'This command references the current webpage or tab, but no active or selected browser tab context is available.',
        'Please open or select the webpage tab you are referring to, or paste its URL.'
      );
    }
  }

  // 5. Report delivery destination or recipient checks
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

  // 6. External communication recipient checks (e.g. "Email me a summary of this webpage")
  const comm = intent.communication;
  if (comm?.requested) {
    if (comm.channel === 'email' && !EMAIL_REGEX.test(comm.recipient?.trim() || '')) {
      addReasonAndQuestion(
        reasons,
        questions,
        'Email communication was requested without a valid recipient email address.',
        'Please provide the recipient email address for the email.'
      );
    } else if (comm.channel === 'slack' && !comm.recipient?.trim()) {
      addReasonAndQuestion(
        reasons,
        questions,
        'Slack communication was requested without specifying a target channel or user.',
        'Which Slack channel or user should receive this message?'
      );
    }
  }

  // 7. Ambiguous ranking or business metric check (e.g. "Show top customers" with no metric)
  const obj = intent.query_objective;
  const hasRankingPhrasing = /\b(top\s+\w+|best\s+(customers|orders|payments)|most\s+valuable)\b/i.test(command || '');
  const hasExplicitDataOp = intent.operations.some((op) => ['sort', 'group', 'aggregate'].includes(op.type));
  if (
    ((obj && (obj.limit !== null || obj.sort_direction !== null) && !obj.metric && !obj.relationship_filter) ||
      hasRankingPhrasing) &&
    !obj?.metric &&
    !obj?.relationship_filter &&
    !hasExplicitDataOp &&
    !intent.clarification_needed
  ) {
    addReasonAndQuestion(
      reasons,
      questions,
      'Business ranking metric is ambiguous (no comparison or aggregation criterion was provided).',
      'Which metric should be used to rank results (for example, total spending, number of orders, or payment volume)?'
    );
  }

  // 8. Preserve genuine model-detected clarification if no rule above already produced a question
  if (intent.clarification_needed && intent.clarification_question?.trim()) {
    const modelQuestion = intent.clarification_question.trim();
    const isUnsupportedOnly =
      semanticResult.unsupportedRequirements.length > 0 &&
      reasons.length === 0 &&
      delivery.destination === 'other';

    // Do not block cross-source investigations merely because extra browser evidence may be optional
    const isOptionalCrossSourceNote =
      intent.task_category === 'CROSS_SOURCE_WORKFLOW' &&
      sourceReqs?.requires_backend_data &&
      questions.length === 0 &&
      intent.missing_information?.length === 0;

    if (!isUnsupportedOnly && !isOptionalCrossSourceNote && questions.length === 0) {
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

  if (
    unsupportedRequirements.length > 0 ||
    intent.intent === 'unsupported' ||
    intent.task_category === 'UNSUPPORTED'
  ) {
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
