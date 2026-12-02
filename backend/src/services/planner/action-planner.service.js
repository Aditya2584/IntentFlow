import { validateIntentStructure } from '../intent/intent.validator.js';
import { validateSemantics } from '../intent/semantic.validator.js';
import { validateActionPlan } from './action-plan.validator.js';
import { resolveQueryPlan } from './query-planner.service.js';

const DATA_OPERATION_TYPES = new Set(['group', 'aggregate', 'sort']);
const REPORT_OPERATION_TYPES = new Set(['generate_report', 'format_report']);

function createPlanningError(message, statusCode = 422, code = 'ACTION_PLANNING_REJECTED', details = null) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  if (details) error.details = details;
  return error;
}

function assertPlannableIntent(rawIntent, providedQueryPlan = null) {
  const zodResult = validateIntentStructure(rawIntent);
  if (!zodResult.valid) {
    throw createPlanningError(
      'Cannot plan actions for an intent that failed structural validation.',
      422,
      'ACTION_PLANNING_REJECTED',
      zodResult.errors
    );
  }

  let intent = zodResult.data;

  if (
    intent.clarification_needed ||
    intent.unsupported_requirements.length > 0 ||
    intent.intent === 'unsupported' ||
    intent.task_category === 'UNSUPPORTED'
  ) {
    throw createPlanningError(
      'Cannot plan actions for an ambiguous or unsupported intent.',
      422,
      'ACTION_PLANNING_REJECTED'
    );
  }

  let queryPlan = providedQueryPlan;
  let semanticResult = validateSemantics(intent, { queryPlan });

  if (!queryPlan && (intent.query_objective || !semanticResult.valid)) {
    const resolved = resolveQueryPlan({ intent, semanticResult });
    if (resolved.valid && resolved.queryPlan) {
      queryPlan = resolved.queryPlan;
      intent = resolved.intent;
      semanticResult = validateSemantics(intent, { queryPlan });
    }
  }

  if (!semanticResult.valid) {
    throw createPlanningError(
      'Cannot plan actions for an intent that failed semantic validation.',
      422,
      'ACTION_PLANNING_REJECTED',
      semanticResult.errors
    );
  }

  if (
    semanticResult.conflicts.length > 0 ||
    semanticResult.vagueDateFilters.length > 0 ||
    semanticResult.unsupportedRequirements.length > 0
  ) {
    throw createPlanningError(
      'Cannot plan actions while conflicts, vague date filters, or unsupported requirements exist.',
      422,
      'ACTION_PLANNING_REJECTED'
    );
  }

  return { intent, queryPlan };
}

function hasExplicitFormattingPreferences(formatting, reportFormat) {
  if (!formatting) return false;
  return Boolean(
    formatting.title_text ||
    formatting.title_color ||
    formatting.text_color ||
    (formatting.output_format && formatting.output_format !== reportFormat)
  );
}

function buildStep(stepIndex, action, description, inputs, dependsOn, outputKind) {
  const stepId = `step_${stepIndex}_${action}`;
  return {
    stepId,
    action,
    description,
    inputs,
    dependsOn,
    output: {
      ref: `${stepId}.output`,
      kind: outputKind,
    },
  };
}

function mapOperationToActionStep(op, stepIndex, previousStepId) {
  if (op.type === 'group') {
    const granDesc = op.granularity ? ` by ${op.granularity}` : '';
    return buildStep(
      stepIndex,
      'group_data',
      `Group records by "${op.field}"${granDesc}`,
      {
        field: op.field,
        ...(op.granularity ? { granularity: op.granularity } : {}),
      },
      [previousStepId],
      'grouped_dataset'
    );
  }

  if (op.type === 'aggregate') {
    const targetDesc = op.field ? `"${op.field}"` : 'records';
    const aliasDesc = op.alias ? ` as "${op.alias}"` : '';
    return buildStep(
      stepIndex,
      'aggregate_data',
      `Compute ${op.aggregation} of ${targetDesc}${aliasDesc}`,
      {
        function: op.aggregation,
        field: op.field ?? null,
        alias: op.alias ?? null,
      },
      [previousStepId],
      'aggregated_dataset'
    );
  }

  if (op.type === 'sort') {
    const dirDesc = op.direction ? ` (${op.direction})` : '';
    const limitDesc = op.limit ? ` (top ${op.limit})` : '';
    return buildStep(
      stepIndex,
      'sort_data',
      `Sort records by "${op.field}"${dirDesc}${limitDesc}`,
      {
        field: op.field,
        direction: op.direction ?? null,
        ...(op.limit ? { limit: op.limit } : {}),
        ...(op.is_derived_metric ? { isDerivedMetric: true } : {}),
      },
      [previousStepId],
      'sorted_dataset'
    );
  }

  if (op.type === 'generate_report') {
    const formatLabel = op.format ? op.format.toUpperCase() : 'default';
    return buildStep(
      stepIndex,
      'generate_report',
      `Generate ${formatLabel} report`,
      { format: op.format ?? null },
      [previousStepId],
      'report_artifact'
    );
  }

  if (op.type === 'format_report') {
    const formatLabel = op.format ? op.format.toUpperCase() : 'report';
    return buildStep(
      stepIndex,
      'format_report',
      `Apply formatting preferences to ${formatLabel}`,
      {
        format: op.format ?? null,
        formatting: op.formatting ?? null,
      },
      [previousStepId],
      'formatted_report'
    );
  }

  throw createPlanningError(`Unsupported operation type "${op.type}" during action planning.`, 422);
}

function resolvePlanEntity(intent) {
  if (['payments', 'orders', 'customers'].includes(intent.entity)) {
    return intent.entity;
  }
  if (intent.task_category === 'CROSS_SOURCE_WORKFLOW' || intent.source_requirements?.requires_multiple_sources) {
    return 'cross_source';
  }
  if (
    ['browser', 'none'].includes(intent.entity) ||
    ['BROWSER_RESEARCH', 'BROWSER_NAVIGATION', 'BROWSER_INTERACTION', 'EXTERNAL_COMMUNICATION'].includes(intent.task_category)
  ) {
    return 'browser';
  }
  return 'none';
}

function resolvePlanIntent(intent) {
  if (intent.intent) return intent.intent;
  return 'query_data';
}

function isUnifiedBrowserOrCrossSource(intent, queryPlan = null) {
  if (intent.communication?.requested) return true;
  if (['browser_task', 'cross_source', 'external_communication'].includes(intent.intent)) return true;
  if (
    [
      'BROWSER_RESEARCH',
      'BROWSER_NAVIGATION',
      'BROWSER_INTERACTION',
      'CROSS_SOURCE_WORKFLOW',
      'EXTERNAL_COMMUNICATION',
    ].includes(intent.task_category)
  ) {
    return true;
  }

  const sr = intent.source_requirements;
  if (sr) {
    const needsBrowser =
      sr.requires_existing_tab ||
      sr.requires_selected_tabs ||
      sr.requires_new_tab ||
      sr.requires_web_search;
    if (needsBrowser) {
      return true;
    }
    if (sr.requires_multiple_sources && !queryPlan) {
      return true;
    }
  }

  return intent.operations.some((op) => op.type === 'compare' || op.type === 'correlate');
}

function extractComparisonCriteria(intent, extractionGoal) {
  const criteria = new Set();
  const hints = intent.browser_plan_hints || {};
  if (Array.isArray(hints.comparison_targets)) {
    for (const item of hints.comparison_targets) {
      if (typeof item === 'string' && item.trim() && !/^https?:\/\//i.test(item.trim())) {
        criteria.add(item.trim());
      }
    }
  }
  const text = String(extractionGoal || intent.interpretation_summary || '');
  const basedOnMatch =
    text.match(/(?:based on|criteria|focusing on|by)\s+([^.?!]+)/i) ||
    text.match(/(?:comparing|compare)\s+([^.?!]+)/i);
  if (basedOnMatch?.[1]) {
    const parts = basedOnMatch[1]
      .split(/,|\band\b|\bvs\.?\b/i)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2 && s.length <= 45 && !/^https?:\/\//i.test(s));
    for (const part of parts) {
      criteria.add(part);
    }
  }
  return Array.from(criteria).slice(0, 12);
}

function planBrowserSteps(intent, browserContext, startIndex) {
  const steps = [];
  let idx = startIndex;
  const sr = intent.source_requirements || {};
  const hints = intent.browser_plan_hints || {};
  const extractionGoal = hints.extraction_goal || intent.interpretation_summary;
  const producerStepIds = [];

  const normalizeUrl = (u) => {
    try {
      const p = new URL(u.trim());
      p.hash = '';
      if (p.pathname !== '/' && p.pathname.endsWith('/')) p.pathname = p.pathname.slice(0, -1);
      return p.href;
    } catch {
      return u.trim();
    }
  };

  const tabNormalizedUrls = new Set(
    [
      browserContext?.activeTab?.url,
      ...(Array.isArray(browserContext?.selectedTabs) ? browserContext.selectedTabs.map((t) => t.url) : []),
    ]
      .filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))
      .map(normalizeUrl)
  );

  const uniqueExplicitUrls = Array.from(
    new Set(
      [
        ...(Array.isArray(hints.target_urls) ? hints.target_urls : []),
        ...(Array.isArray(browserContext?.explicitUrls) ? browserContext.explicitUrls : []),
      ]
        .filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))
        .map((u) => u.trim())
    )
  );
  const additionalExplicitUrls = uniqueExplicitUrls.filter((u) => !tabNormalizedUrls.has(normalizeUrl(u)));
  const selectedTabsCount = browserContext?.selectedTabs?.length || 0;
  const hasActiveTab = Boolean(browserContext?.activeTab);
  const totalUniqueSources = additionalExplicitUrls.length + tabNormalizedUrls.size;

  const isMultiUrlResearch =
    !sr.requires_web_search &&
    !sr.requires_new_tab &&
    !hints.interaction_actions?.includes('click') &&
    !hints.interaction_actions?.includes('filter') &&
    (!sr.requires_existing_tab || !hints.interaction_actions?.includes('navigate')) &&
    (uniqueExplicitUrls.length >= 2 ||
      (additionalExplicitUrls.length >= 1 && (sr.requires_existing_tab || hasActiveTab || selectedTabsCount >= 1)) ||
      (selectedTabsCount >= 2 && !sr.requires_web_search) ||
      (sr.requires_multiple_sources && totalUniqueSources >= 2));

  if (isMultiUrlResearch) {
    const criteria = extractComparisonCriteria(intent, extractionGoal);
    const sourcesStep = buildStep(
      idx++,
      'get_multiple_sources',
      `Collect and validate ${Math.max(2, totalUniqueSources)} research sources`,
      {
        urls: uniqueExplicitUrls,
        includeActiveTab: Boolean(sr.requires_existing_tab || hasActiveTab),
        includeSelectedTabs: selectedTabsCount > 0,
      },
      [],
      'browser_tab_list'
    );
    steps.push(sourcesStep);

    const readStep = buildStep(
      idx++,
      'read_multiple_pages',
      'Extract readable content independently from each source',
      {
        maxCharsPerSource: 10000,
        concurrency: 3,
        timeoutMs: 10000,
      },
      [sourcesStep.stepId],
      'extracted_content'
    );
    steps.push(readStep);

    const extractStep = buildStep(
      idx++,
      'extract_structured_information',
      `Extract source-attributed structured attributes (${extractionGoal})`,
      {
        criteria,
        objective: extractionGoal,
      },
      [readStep.stepId],
      'extracted_content'
    );
    steps.push(extractStep);

    const wantsCompare =
      intent.operations.some((op) => op.type === 'compare') ||
      intent.expected_result_type === 'comparison' ||
      /\b(compare|comparison|versus|vs\.?|differences?)\b/i.test(`${extractionGoal} ${intent.interpretation_summary}`);

    if (wantsCompare) {
      const compareStep = buildStep(
        idx++,
        'compare_sources',
        'Compare extracted attributes, differences, missing info, and conflicts across sources',
        {
          criteria,
          objective: extractionGoal,
          recommend: /\b(recommend|best|which\s+should|better)\b/i.test(
            `${extractionGoal} ${intent.interpretation_summary}`
          ),
        },
        [extractStep.stepId],
        'comparison_result'
      );
      steps.push(compareStep);
      producerStepIds.push(compareStep.stepId);
    } else {
      producerStepIds.push(extractStep.stepId);
    }

    return { steps, nextIndex: idx, producerStepIds };
  }

  // Milestone 15: Autonomous web search + controlled tab navigation + M14 extraction/comparison
  const isAutonomousWebResearch =
    intent.task_category === 'BROWSER_RESEARCH' &&
    !sr.requires_backend_data &&
    !intent.communication?.requested &&
    selectedTabsCount === 0 &&
    !hints.interaction_actions?.includes('click') &&
    !hints.interaction_actions?.includes('filter') &&
    (!sr.requires_existing_tab || !hints.interaction_actions?.includes('navigate')) &&
    (sr.requires_web_search || (hints.search_queries?.length || 0) > 0) &&
    uniqueExplicitUrls.length === 0;

  if (isAutonomousWebResearch) {
    const query = hints.search_queries?.[0] || intent.interpretation_summary;
    const criteria = extractComparisonCriteria(intent, extractionGoal);
    const wantsCompare =
      intent.operations.some((op) => op.type === 'compare') ||
      intent.expected_result_type === 'comparison' ||
      /\b(compare|comparison|versus|vs\.?|alternatives?|differences?)\b/i.test(
        `${extractionGoal} ${intent.interpretation_summary}`
      );
    const preferOfficialDocs = /\b(official|documentation|docs|react|mongodb|nextjs|nodejs|python|mdn|api|reference|guide)\b/i.test(
      `${query} ${extractionGoal} ${intent.interpretation_summary}`
    );
    const needsFreshInfo = /\b(recent|latest|current|new|2025|2026|developments|news|trends)\b/i.test(
      `${query} ${extractionGoal} ${intent.interpretation_summary}`
    );
    const maxResults =
      typeof hints.comparison_targets === 'number' && hints.comparison_targets > 0
        ? Math.min(5, hints.comparison_targets + (hasActiveTab ? 0 : 1))
        : wantsCompare
          ? 3
          : 3;

    const searchStep = buildStep(
      idx++,
      'search_web',
      `Search public web for: "${query}"`,
      {
        query,
        maxResults,
        preferOfficialDocs,
        needsFreshInfo,
      },
      [],
      'search_results'
    );
    steps.push(searchStep);

    const openUrlStep = buildStep(
      idx++,
      'open_url',
      'Open discovered search result URLs in controlled workflow tabs',
      {
        url: null,
        purpose: extractionGoal,
        active: false,
        includeActiveTab: Boolean(sr.requires_existing_tab),
      },
      [searchStep.stepId],
      'browser_tab_list'
    );
    steps.push(openUrlStep);

    const readStep = buildStep(
      idx++,
      'read_multiple_pages',
      'Extract readable content independently from discovered pages',
      {
        maxCharsPerSource: 10000,
        concurrency: 3,
        timeoutMs: 10000,
      },
      [openUrlStep.stepId],
      'extracted_content'
    );
    steps.push(readStep);

    const extractStep = buildStep(
      idx++,
      'extract_structured_information',
      `Extract structured source-attributed information (${extractionGoal})`,
      {
        criteria,
        objective: extractionGoal,
      },
      [readStep.stepId],
      'extracted_content'
    );
    steps.push(extractStep);

    if (wantsCompare) {
      const compareStep = buildStep(
        idx++,
        'compare_sources',
        'Compare extracted attributes, differences, missing info, and conflicts across discovered sources',
        {
          criteria,
          objective: extractionGoal,
          recommend: /\b(recommend|best|which\s+should|better)\b/i.test(
            `${extractionGoal} ${intent.interpretation_summary}`
          ),
        },
        [extractStep.stepId],
        'comparison_result'
      );
      steps.push(compareStep);
      producerStepIds.push(compareStep.stepId);
    } else {
      producerStepIds.push(extractStep.stepId);
    }

    return { steps, nextIndex: idx, producerStepIds };
  }

  // 1. Existing tab(s) branch
  if (sr.requires_selected_tabs || selectedTabsCount >= 2) {
    const selectedStep = buildStep(
      idx++,
      'get_selected_tabs',
      `Retrieve ${Math.max(1, selectedTabsCount)} user-selected browser tab(s)`,
      { minCount: Math.max(1, selectedTabsCount) },
      [],
      'browser_tab_list'
    );
    steps.push(selectedStep);

    const extractStep = buildStep(
      idx++,
      'extract_content',
      `Extract structured details from selected tabs (${extractionGoal})`,
      { extractionGoal, selectors: [] },
      [selectedStep.stepId],
      'extracted_content'
    );
    steps.push(extractStep);
    producerStepIds.push(extractStep.stepId);
  } else if (sr.requires_existing_tab || browserContext?.activeTab) {
    const activeTabStep = buildStep(
      idx++,
      'get_active_tab',
      'Inspect active permitted browser tab',
      { includeMetadata: true },
      [],
      'browser_tab'
    );
    steps.push(activeTabStep);

    let lastExistingStepId = activeTabStep.stepId;

    if (hints.interaction_actions?.includes('filter')) {
      const filterStep = buildStep(
        idx++,
        'filter_page',
        'Apply reversible page filter on active tab',
        { criteria: extractionGoal, selector: null },
        [lastExistingStepId],
        'page_content'
      );
      steps.push(filterStep);
      lastExistingStepId = filterStep.stepId;
    }

    if (hints.interaction_actions?.includes('click')) {
      const clickStep = buildStep(
        idx++,
        'click_element',
        'Click requested page element (consequential interaction)',
        { targetDescription: extractionGoal, selector: null, isConsequential: true },
        [lastExistingStepId],
        'interaction_result'
      );
      steps.push(clickStep);
      lastExistingStepId = clickStep.stepId;
    } else if (intent.communication?.requested && intent.communication.include_active_url && !intent.communication.include_summary) {
      const metaStep = buildStep(
        idx++,
        'get_page_metadata',
        'Read active webpage URL and title metadata',
        {},
        [lastExistingStepId],
        'page_metadata'
      );
      steps.push(metaStep);
      producerStepIds.push(metaStep.stepId);
    } else if (
      /\b(selected\s+text|highlighted|selection)\b/i.test(extractionGoal || '') &&
      browserContext?.activeTab?.metadata?.selectedText
    ) {
      const selectionStep = buildStep(
        idx++,
        'get_selected_text',
        'Extract user-highlighted text selection from active webpage',
        { maxChars: 4000 },
        [lastExistingStepId],
        'extracted_content'
      );
      steps.push(selectionStep);
      producerStepIds.push(selectionStep.stepId);
    } else if (intent.expected_result_type === 'page_summary' && !sr.requires_multiple_sources) {
      const readStep = buildStep(
        idx++,
        'read_page',
        'Read visible content from active webpage',
        { maxChars: 12000 },
        [lastExistingStepId],
        'page_content'
      );
      steps.push(readStep);
      producerStepIds.push(readStep.stepId);
    } else if (!hints.interaction_actions?.includes('filter')) {
      const extractStep = buildStep(
        idx++,
        'extract_content',
        `Extract structured content from active tab (${extractionGoal})`,
        { extractionGoal, selectors: [] },
        [lastExistingStepId],
        'extracted_content'
      );
      steps.push(extractStep);
      producerStepIds.push(extractStep.stepId);
    } else {
      producerStepIds.push(lastExistingStepId);
    }
  }

  // 2. Autonomous new tab / public web search branch
  if (sr.requires_web_search || sr.requires_new_tab || (additionalExplicitUrls.length > 0 && !sr.requires_existing_tab)) {
    let navProducerId = null;

    if (sr.requires_web_search || (hints.search_queries?.length > 0)) {
      const query = hints.search_queries?.[0] || intent.interpretation_summary;
      const searchStep = buildStep(
        idx++,
        'search_web',
        `Search public web for: "${query}"`,
        { query, maxResults: 5 },
        [],
        'search_results'
      );
      steps.push(searchStep);
      navProducerId = searchStep.stepId;
    }

    const explicitUrl = additionalExplicitUrls[0] || null;
    if (sr.requires_new_tab || explicitUrl || navProducerId) {
      const openTabStep = buildStep(
        idx++,
        'open_tab',
        'Open a new browser tab for target research',
        { url: explicitUrl, purpose: extractionGoal, active: true },
        navProducerId ? [navProducerId] : [],
        'browser_tab'
      );
      steps.push(openTabStep);

      const navStep = buildStep(
        idx++,
        'navigate',
        explicitUrl ? `Navigate new tab to ${explicitUrl}` : 'Navigate new tab to selected search result',
        { url: explicitUrl, targetDescription: extractionGoal },
        [openTabStep.stepId],
        'navigation_result'
      );
      steps.push(navStep);

      const extractNewTabStep = buildStep(
        idx++,
        'extract_content',
        `Extract details from newly navigated webpage (${extractionGoal})`,
        { extractionGoal, selectors: [] },
        [navStep.stepId],
        'extracted_content'
      );
      steps.push(extractNewTabStep);
      producerStepIds.push(extractNewTabStep.stepId);
    }
  }

  return { steps, nextIndex: idx, producerStepIds };
}

/**
 * Deterministically convert a validated, unambiguous, supported intent into an ordered action plan.
 */
export function planActions(validatedIntent, options = {}) {
  const { intent, queryPlan } = assertPlannableIntent(validatedIntent, options.queryPlan || null);
  const browserContext = options.browserContext || null;

  const steps = [];
  let stepIndex = 1;
  const unifiedMode = isUnifiedBrowserOrCrossSource(intent, queryPlan);

  const sourceProducerIds = [];

  if (!unifiedMode) {
    if (queryPlan?.mode === 'relationship_filter') {
      const targetFetchStep = buildStep(
        stepIndex++,
        'fetch_data',
        queryPlan.primaryFilters.length > 0
          ? `Fetch ${queryPlan.targetEntity} records matching ${queryPlan.primaryFilters.length} filter condition(s)`
          : `Fetch ${queryPlan.targetEntity} records`,
        {
          entity: queryPlan.targetEntity,
          filters: queryPlan.primaryFilters.map((f) => ({ ...f })),
        },
        [],
        'dataset'
      );
      steps.push(targetFetchStep);

      const relatedFetchStep = buildStep(
        stepIndex++,
        'fetch_data',
        queryPlan.relatedFilters.length > 0
          ? `Fetch related ${queryPlan.relatedEntity} records matching ${queryPlan.relatedFilters.length} filter condition(s)`
          : `Fetch related ${queryPlan.relatedEntity} records for relationship correlation`,
        {
          entity: queryPlan.relatedEntity,
          filters: queryPlan.relatedFilters.map((f) => ({ ...f })),
        },
        [],
        'dataset'
      );
      steps.push(relatedFetchStep);

      const correlateStep = buildStep(
        stepIndex++,
        'correlate_data',
        `Correlate ${queryPlan.targetEntity} with ${queryPlan.relatedEntity} via ${queryPlan.relationship.foreignKey} (${queryPlan.relationship.joinType})`,
        {
          objective: intent.interpretation_summary,
          targetIdentifier: null,
          relationship: { ...queryPlan.relationship },
        },
        [targetFetchStep.stepId, relatedFetchStep.stepId],
        'investigation_summary'
      );
      steps.push(correlateStep);

      let previousStepId = correlateStep.stepId;
      const reportOps = intent.operations.filter((op) => REPORT_OPERATION_TYPES.has(op.type));
      for (const op of reportOps) {
        const step = mapOperationToActionStep(op, stepIndex++, previousStepId);
        steps.push(step);
        previousStepId = step.stepId;
      }

      if (intent.delivery.requested) {
        const destLabel = intent.delivery.destination || 'unspecified destination';
        steps.push(
          buildStep(
            stepIndex++,
            'deliver_report',
            `Prepare report delivery via ${destLabel}`,
            {
              destination: intent.delivery.destination ?? null,
              recipient: intent.delivery.recipient ?? null,
              destinationLabel: intent.delivery.destination_label ?? null,
              configurationRequired: !intent.delivery.destination_configured,
            },
            [previousStepId],
            'delivery_request'
          )
        );
      }
    } else {
      const fetchEntity = queryPlan?.sourceEntity || intent.entity;
      const fetchFilters = queryPlan?.primaryFilters || intent.filters;
      const filterCount = fetchFilters.length;
      const fetchDescription =
        filterCount > 0
          ? `Fetch ${fetchEntity} records matching ${filterCount} filter condition(s)`
          : `Fetch all ${fetchEntity} records`;

      const fetchStep = buildStep(
        stepIndex++,
        'fetch_data',
        fetchDescription,
        {
          entity: fetchEntity,
          filters: fetchFilters.map((filter) => ({ ...filter })),
        },
        [],
        'dataset'
      );
      steps.push(fetchStep);

      let previousStepId = fetchStep.stepId;

      const opsToPlan = queryPlan?.operations || intent.operations;
      const dataOps = opsToPlan.filter((op) => DATA_OPERATION_TYPES.has(op.type));
      const reportOps = opsToPlan.filter((op) => REPORT_OPERATION_TYPES.has(op.type));
      const hasExplicitFormatOp = reportOps.some((op) => op.type === 'format_report');

      for (const op of dataOps) {
        const step = mapOperationToActionStep(op, stepIndex++, previousStepId);
        steps.push(step);
        previousStepId = step.stepId;
      }

      for (const op of reportOps) {
        const step = mapOperationToActionStep(op, stepIndex++, previousStepId);
        steps.push(step);
        previousStepId = step.stepId;

        if (
          op.type === 'generate_report' &&
          !hasExplicitFormatOp &&
          hasExplicitFormattingPreferences(op.formatting, op.format)
        ) {
          const formatStep = buildStep(
            stepIndex++,
            'format_report',
            'Apply requested report formatting preferences',
            {
              format: op.format ?? op.formatting.output_format ?? null,
              formatting: op.formatting,
            },
            [previousStepId],
            'formatted_report'
          );
          steps.push(formatStep);
          previousStepId = formatStep.stepId;
        }
      }

      if (intent.delivery.requested) {
        const destLabel = intent.delivery.destination || 'unspecified destination';
        const deliverStep = buildStep(
          stepIndex++,
          'deliver_report',
          `Prepare report delivery via ${destLabel}`,
          {
            destination: intent.delivery.destination ?? null,
            recipient: intent.delivery.recipient ?? null,
            destinationLabel: intent.delivery.destination_label ?? null,
            configurationRequired: !intent.delivery.destination_configured,
          },
          [previousStepId],
          'delivery_request'
        );
        steps.push(deliverStep);
      }
    }
  } else {
    // Unified Browser / Cross-Source / Communication planning
    const sr = intent.source_requirements || {};
    const inferredBackendEntity = ['payments', 'orders', 'customers'].includes(intent.entity)
      ? intent.entity
      : sr.requires_backend_data || intent.task_category === 'CROSS_SOURCE_WORKFLOW'
        ? /\border\b/i.test(intent.interpretation_summary) && !/\bpayment\b/i.test(intent.interpretation_summary)
          ? 'orders'
          : /\bcustomer\b/i.test(intent.interpretation_summary) && !/\bpayment\b/i.test(intent.interpretation_summary)
            ? 'customers'
            : 'payments'
        : null;

    const needsBackendFetch = Boolean(
      inferredBackendEntity && (sr.requires_backend_data || ['payments', 'orders', 'customers'].includes(intent.entity))
    );

    if (needsBackendFetch) {
      if (queryPlan?.mode === 'derived_metric') {
        const fetchStep = buildStep(
          stepIndex++,
          'fetch_data',
          queryPlan.primaryFilters.length > 0
            ? `Fetch ${queryPlan.sourceEntity} records matching ${queryPlan.primaryFilters.length} filter condition(s)`
            : `Fetch ${queryPlan.sourceEntity} records`,
          {
            entity: queryPlan.sourceEntity,
            filters: queryPlan.primaryFilters.map((f) => ({ ...f })),
          },
          [],
          'dataset'
        );
        steps.push(fetchStep);
        let analyticsTailId = fetchStep.stepId;
        for (const op of queryPlan.operations.filter((o) => DATA_OPERATION_TYPES.has(o.type))) {
          const step = mapOperationToActionStep(op, stepIndex++, analyticsTailId);
          steps.push(step);
          analyticsTailId = step.stepId;
        }
        sourceProducerIds.push(analyticsTailId);
      } else {
        const fetchStep = buildStep(
          stepIndex++,
          'fetch_data',
          intent.filters.length > 0
            ? `Fetch ${inferredBackendEntity} records matching ${intent.filters.length} filter condition(s)`
            : `Fetch ${inferredBackendEntity} records`,
          {
            entity: inferredBackendEntity,
            filters: intent.filters.map((f) => ({ ...f })),
          },
          [],
          'dataset'
        );
        steps.push(fetchStep);
        sourceProducerIds.push(fetchStep.stepId);
      }

      // For cross-source payment investigation, also include related orders fetch if relevant
      if (
        inferredBackendEntity === 'payments' &&
        (intent.task_category === 'CROSS_SOURCE_WORKFLOW' ||
          intent.operations.some((op) => op.type === 'correlate') ||
          intent.expected_result_type === 'root_cause_explanation')
      ) {
        const relatedOrderFetch = buildStep(
          stepIndex++,
          'fetch_data',
          'Fetch related order records for payment correlation',
          {
            entity: 'orders',
            filters: [],
          },
          [],
          'dataset'
        );
        steps.push(relatedOrderFetch);
        sourceProducerIds.push(relatedOrderFetch.stepId);
      }
    }

    const browserPlan = planBrowserSteps(intent, browserContext, stepIndex);
    steps.push(...browserPlan.steps);
    stepIndex = browserPlan.nextIndex;
    sourceProducerIds.push(...browserPlan.producerStepIds);

    let previousStepId = sourceProducerIds[sourceProducerIds.length - 1] || null;

    // Cross-source / multi-source comparison or correlation
    const wantsCompare =
      intent.operations.some((op) => op.type === 'compare') ||
      intent.expected_result_type === 'comparison';
    const wantsCorrelate =
      intent.operations.some((op) => op.type === 'correlate') ||
      intent.expected_result_type === 'root_cause_explanation';

    if (wantsCompare && sourceProducerIds.length >= 2) {
      const compareStep = buildStep(
        stepIndex++,
        'compare_data',
        `Compare data across ${sourceProducerIds.length} extracted sources`,
        {
          comparisonDimensions: [],
          objective: intent.interpretation_summary,
        },
        [...sourceProducerIds],
        'comparison_result'
      );
      steps.push(compareStep);
      previousStepId = compareStep.stepId;
    } else if (wantsCorrelate && sourceProducerIds.length >= 1) {
      const idFilter = intent.filters.find((f) => ['transactionId', 'orderId', 'customerId'].includes(f.field));
      const correlateStep = buildStep(
        stepIndex++,
        'correlate_data',
        'Correlate available backend and browser evidence into root-cause summary',
        {
          objective: intent.interpretation_summary,
          targetIdentifier: idFilter ? String(idFilter.value) : null,
        },
        [...sourceProducerIds],
        'investigation_summary'
      );
      steps.push(correlateStep);
      previousStepId = correlateStep.stepId;
    }

    // Optional report generation on unified result
    const reportOps = intent.operations.filter((op) => REPORT_OPERATION_TYPES.has(op.type));
    for (const op of reportOps) {
      if (!previousStepId) break;
      const step = mapOperationToActionStep(op, stepIndex++, previousStepId);
      steps.push(step);
      previousStepId = step.stepId;
    }

    // Communication actions (draft + blocked external send)
    const comm = intent.communication;
    if (comm?.requested) {
      if (comm.channel === 'email') {
        const composeStep = buildStep(
          stepIndex++,
          'compose_email',
          `Prepare email draft for ${comm.recipient}`,
          {
            recipient: comm.recipient,
            subject: comm.subject_hint || intent.interpretation_summary.slice(0, 120),
            bodyHint: intent.interpretation_summary,
            includeSourceUrl: Boolean(comm.include_active_url),
            attachmentLabels: [],
          },
          previousStepId ? [previousStepId] : [],
          'email_draft'
        );
        steps.push(composeStep);
        previousStepId = composeStep.stepId;

        const sendStep = buildStep(
          stepIndex++,
          'send_email',
          `Send email to ${comm.recipient} (requires confirmation and configured provider)`,
          {
            recipient: comm.recipient,
            confirmationRequired: true,
            providerConfigured: false,
          },
          [composeStep.stepId],
          'communication_receipt'
        );
        steps.push(sendStep);
        previousStepId = sendStep.stepId;
      } else if (comm.channel === 'slack' && previousStepId) {
        const slackStep = buildStep(
          stepIndex++,
          'send_slack_message',
          `Post summary to Slack (${comm.recipient || 'channel'})`,
          {
            channel: comm.recipient || 'unspecified-channel',
            confirmationRequired: true,
            providerConfigured: false,
          },
          [previousStepId],
          'communication_receipt'
        );
        steps.push(slackStep);
        previousStepId = slackStep.stepId;
      }
    }
  }

  const rawPlan = {
    planVersion: '1.0',
    intent: resolvePlanIntent(intent),
    entity: resolvePlanEntity(intent),
    totalSteps: steps.length,
    steps,
    summary: intent.interpretation_summary,
  };

  const validation = validateActionPlan(rawPlan);
  if (!validation.valid) {
    throw createPlanningError(
      'Generated action plan failed validation.',
      500,
      'INVALID_ACTION_PLAN',
      validation.errors
    );
  }

  return validation.data;
}
