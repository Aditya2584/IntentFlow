import test from 'node:test';
import assert from 'node:assert/strict';

import { processIntentCommand } from '../src/services/intent/intent.service.js';
import { validateBrowserContext } from '../src/services/browser/browser-context.validator.js';
import { createInMemoryWorkflowStore } from '../src/services/workflow/workflow-builder.service.js';
import { createInMemoryApprovalStore } from '../src/services/approval/approval.service.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';

const PRINCIPALS = Object.freeze({
  ANALYST: { principalId: 'dev-analyst-01', role: 'ANALYST', displayName: 'Dev Analyst', authMode: 'development_only' },
  MANAGER: { principalId: 'dev-manager-01', role: 'MANAGER', displayName: 'Dev Manager One', authMode: 'development_only' },
  ADMIN: { principalId: 'dev-admin-01', role: 'ADMIN', displayName: 'Dev Administrator', authMode: 'development_only' },
  VIEWER: { principalId: 'dev-viewer-01', role: 'VIEWER', displayName: 'Dev Viewer', authMode: 'development_only' },
});

const DEFAULT_ACTIVE_TAB_CTX = {
  sessionId: 'eval-session-active',
  source: 'fixture',
  timestamp: '2026-12-02T05:00:00.000Z',
  grantedPermissions: {
    origins: [
      'https://store-a.example/*',
      'https://store-b.example/*',
      'https://dashboard.stripe.com/*',
      'https://docs.example/*',
    ],
    allowActiveTab: true,
    allowSelectedTabs: true,
    allowNewTabs: true,
  },
  activeTab: {
    tabId: 'tab-101',
    url: 'https://store-a.example/item/samsung-s24',
    title: 'Samsung S24',
    userSelected: true,
    isActive: true,
  },
  selectedTabs: [],
};

const DEFAULT_SELECTED_BROWSER_CTX = {
  sessionId: 'eval-session-01',
  source: 'fixture',
  timestamp: '2026-12-02T05:00:00.000Z',
  grantedPermissions: {
    origins: [
      'https://store-a.example/*',
      'https://store-b.example/*',
      'https://dashboard.stripe.com/*',
      'https://docs.example/*',
    ],
    allowActiveTab: true,
    allowSelectedTabs: true,
    allowNewTabs: true,
  },
  activeTab: {
    tabId: 'tab-101',
    url: 'https://store-a.example/item/samsung-s24',
    title: 'Samsung S24',
    userSelected: true,
    isActive: true,
  },
  selectedTabs: [
    {
      tabId: 'tab-101',
      url: 'https://store-a.example/item/samsung-s24',
      title: 'Samsung S24',
      userSelected: true,
      isActive: true,
    },
    {
      tabId: 'tab-102',
      url: 'https://store-b.example/item/pixel-9',
      title: 'Pixel 9',
      userSelected: true,
      isActive: false,
    },
  ],
};

function buildBaseIntent(overrides = {}) {
  return {
    intent: 'query_data',
    task_category: 'BACKEND_DATA_QUERY',
    entity: 'payments',
    filters: [],
    operations: [],
    delivery: { requested: false, destination: null, recipient: null, destination_label: null, destination_configured: false },
    source_requirements: {
      requires_existing_tab: false,
      requires_selected_tabs: false,
      requires_new_tab: false,
      requires_web_search: false,
      requires_backend_data: true,
      requires_multiple_sources: false,
    },
    browser_plan_hints: {
      target_urls: [],
      search_queries: [],
      extraction_goal: null,
      interaction_actions: [],
      comparison_targets: null,
    },
    communication: {
      requested: false,
      channel: null,
      recipient: null,
      subject_hint: null,
      include_active_url: false,
      include_summary: false,
      confirmation_required: false,
    },
    expected_result_type: 'data_records',
    missing_information: [],
    clarification_needed: false,
    clarification_question: null,
    unsupported_requirements: [],
    query_objective: null,
    interpretation_summary: 'Evaluation test objective.',
    ...overrides,
  };
}

const EVALUATION_CASES = [
  /* ------------------------ A. Basic database queries (6) ------------------------ */
  {
    id: 'A1', category: 'A', command: 'Find all failed payments.',
    intent: buildBaseIntent({ filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }] }),
    expectedCategory: 'BACKEND_DATA_QUERY', expectedEntity: 'payments', expectedStatus: 'READY', expectedActions: ['fetch_data'],
  },
  {
    id: 'A2', category: 'A', command: 'Find pending orders.',
    intent: buildBaseIntent({ entity: 'orders', filters: [{ field: 'status', operator: 'equals', value: 'pending', raw_expression: null }] }),
    expectedCategory: 'BACKEND_DATA_QUERY', expectedEntity: 'orders', expectedStatus: 'READY', expectedActions: ['fetch_data'],
  },
  {
    id: 'A3', category: 'A', command: 'Show all customers.',
    intent: buildBaseIntent({ entity: 'customers' }),
    expectedCategory: 'BACKEND_DATA_QUERY', expectedEntity: 'customers', expectedStatus: 'READY', expectedActions: ['fetch_data'],
  },
  {
    id: 'A4', category: 'A', command: 'Find completed transactions.',
    intent: buildBaseIntent({ entity: 'payments', filters: [{ field: 'status', operator: 'equals', value: 'successful', raw_expression: null }] }),
    expectedCategory: 'BACKEND_DATA_QUERY', expectedEntity: 'payments', expectedStatus: 'READY', expectedActions: ['fetch_data'],
  },
  {
    id: 'A5', category: 'A', command: 'Find UPI payments over 5000.',
    intent: buildBaseIntent({
      entity: 'payments',
      filters: [
        { field: 'paymentMethod', operator: 'equals', value: 'UPI', raw_expression: null },
        { field: 'amount', operator: 'greater_than', value: 5000, raw_expression: null },
      ],
    }),
    expectedCategory: 'BACKEND_DATA_QUERY', expectedEntity: 'payments', expectedStatus: 'READY', expectedActions: ['fetch_data'],
  },
  {
    id: 'A6', category: 'A', command: 'Sort active customers by name ascending.',
    intent: buildBaseIntent({
      entity: 'customers',
      filters: [{ field: 'accountStatus', operator: 'equals', value: 'active', raw_expression: null }],
      operations: [{ type: 'sort', field: 'name', direction: 'asc' }],
    }),
    expectedCategory: 'BACKEND_DATA_QUERY', expectedEntity: 'customers', expectedStatus: 'READY', expectedActions: ['fetch_data', 'sort_data'],
  },

  /* -------------------- B. Aggregation and analytics (9) -------------------- */
  {
    id: 'B1', category: 'B', command: 'Find the top five customers by total spending.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'customers',
      query_objective: { metric: 'total_spending', group_by_entity: 'customers', relationship_filter: null, limit: 5, sort_direction: 'desc', comparison_dimension: null },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'customers', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'group_data', 'aggregate_data', 'sort_data'],
    extraAssert: (res) => {
      assert.equal(res.workflow.nodes[0].inputs.entity, 'orders');
      assert.equal(res.workflow.nodes[3].inputs.limit, 5);
    },
  },
  {
    id: 'B2', category: 'B', command: 'Who are our biggest customers?',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'customers',
      query_objective: { metric: 'biggest_customers', group_by_entity: 'customers', relationship_filter: null, limit: null, sort_direction: 'desc', comparison_dimension: null },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'customers', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'group_data', 'aggregate_data', 'sort_data'],
  },
  {
    id: 'B3', category: 'B', command: 'Show customers ranked by purchase value.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'customers',
      query_objective: { metric: 'purchase_value', group_by_entity: 'customers', relationship_filter: null, limit: null, sort_direction: 'desc', comparison_dimension: null },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'customers', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'group_data', 'aggregate_data', 'sort_data'],
  },
  {
    id: 'B4', category: 'B', command: 'Calculate total sales per customer.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'customers',
      query_objective: { metric: 'sales_per_customer', group_by_entity: 'customers', relationship_filter: null, limit: null, sort_direction: 'desc', comparison_dimension: null },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'customers', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'group_data', 'aggregate_data', 'sort_data'],
  },
  {
    id: 'B5', category: 'B', command: 'Find the customers with the highest spending.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'customers',
      query_objective: { metric: 'highest_spending', group_by_entity: 'customers', relationship_filter: null, limit: null, sort_direction: 'desc', comparison_dimension: null },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'customers', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'group_data', 'aggregate_data', 'sort_data'],
  },
  {
    id: 'B6', category: 'B', command: 'Calculate total revenue.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'orders',
      query_objective: { metric: 'total_revenue', group_by_entity: null, relationship_filter: null, limit: null, sort_direction: null, comparison_dimension: null },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'orders', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'aggregate_data'],
  },
  {
    id: 'B7', category: 'B', command: 'Find customers with the highest number of orders.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'customers',
      query_objective: { metric: 'order_count', group_by_entity: 'customers', relationship_filter: null, limit: null, sort_direction: 'desc', comparison_dimension: null },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'customers', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'group_data', 'aggregate_data', 'sort_data'],
  },
  {
    id: 'B8', category: 'B', command: 'Group failed payments by failure reason.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'payments',
      filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
      operations: [{ type: 'group', field: 'failureReason', direction: null }],
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'payments', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'group_data'],
  },
  {
    id: 'B9', category: 'B', command: 'Compare monthly revenue.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'orders',
      query_objective: { metric: 'total_revenue', group_by_entity: null, relationship_filter: null, limit: null, sort_direction: 'asc', comparison_dimension: 'month' },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'orders', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'group_data', 'aggregate_data', 'sort_data'],
    extraAssert: (res) => {
      assert.equal(res.workflow.nodes[1].inputs.granularity, 'month');
    },
  },

  /* ---------------------- C. Relationship-based queries (5) ---------------------- */
  {
    id: 'C1', category: 'C', command: 'Find customers with no orders.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'customers',
      query_objective: { metric: null, group_by_entity: 'customers', relationship_filter: 'no_orders', limit: null, sort_direction: null, comparison_dimension: null },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'customers', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'fetch_data', 'correlate_data'],
    extraAssert: (res) => {
      assert.equal(res.workflow.nodes[2].inputs.relationship.joinType, 'left_anti');
    },
  },
  {
    id: 'C2', category: 'C', command: 'Find customers with failed payments.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'customers',
      query_objective: { metric: null, group_by_entity: 'customers', relationship_filter: 'failed_payments', limit: null, sort_direction: null, comparison_dimension: null },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'customers', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'fetch_data', 'correlate_data'],
    extraAssert: (res) => {
      assert.equal(res.workflow.nodes[1].inputs.entity, 'payments');
      assert.equal(res.workflow.nodes[1].inputs.filters[0].value, 'failed');
    },
  },
  {
    id: 'C3', category: 'C', command: 'Calculate spending by customer using associated orders.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'customers',
      query_objective: { metric: 'total_spending', group_by_entity: 'customers', relationship_filter: null, limit: null, sort_direction: 'desc', comparison_dimension: null },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'customers', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'group_data', 'aggregate_data', 'sort_data'],
  },
  {
    id: 'C4', category: 'C', command: 'Find customers with pending orders.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'customers',
      query_objective: { metric: null, group_by_entity: 'customers', relationship_filter: 'pending_orders', limit: null, sort_direction: null, comparison_dimension: null },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'customers', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'fetch_data', 'correlate_data'],
  },
  {
    id: 'C5', category: 'C', command: 'Rank customers by payment volume.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'customers',
      query_objective: { metric: 'payment_volume', group_by_entity: 'customers', relationship_filter: null, limit: 10, sort_direction: 'desc', comparison_dimension: null },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'customers', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'group_data', 'aggregate_data', 'sort_data'],
  },

  /* ------------------------- D. Browser workflows (5) ------------------------- */
  {
    id: 'D1', category: 'D', command: 'Compare selected products with the latest iPhone Pro.',
    browserContext: DEFAULT_SELECTED_BROWSER_CTX,
    intent: buildBaseIntent({
      intent: 'browser_task', task_category: 'BROWSER_RESEARCH', entity: 'browser',
      operations: [{ type: 'compare' }],
      source_requirements: { requires_existing_tab: true, requires_selected_tabs: true, requires_new_tab: true, requires_web_search: true, requires_backend_data: false, requires_multiple_sources: true },
      browser_plan_hints: { target_urls: [], search_queries: ['latest iPhone Pro specs price'], extraction_goal: 'Compare product prices and specs', interaction_actions: ['extract'], comparison_targets: 3 },
      expected_result_type: 'comparison',
    }),
    expectedCategory: 'BROWSER_RESEARCH', expectedEntity: 'browser', expectedStatus: 'READY',
    expectedActions: ['get_selected_tabs', 'extract_content', 'search_web', 'open_tab', 'navigate', 'extract_content', 'compare_data'],
  },
  {
    id: 'D2', category: 'D', command: 'Research https://docs.example/api-limits.',
    intent: buildBaseIntent({
      intent: 'browser_task', task_category: 'BROWSER_NAVIGATION', entity: 'browser',
      source_requirements: { requires_existing_tab: false, requires_selected_tabs: false, requires_new_tab: true, requires_web_search: false, requires_backend_data: false, requires_multiple_sources: false },
      browser_plan_hints: { target_urls: ['https://docs.example/api-limits'], search_queries: [], extraction_goal: 'Read API limits', interaction_actions: ['navigate', 'extract'], comparison_targets: null },
      expected_result_type: 'navigation_result',
    }),
    expectedCategory: 'BROWSER_NAVIGATION', expectedEntity: 'browser', expectedStatus: 'READY',
    expectedActions: ['open_tab', 'navigate', 'extract_content'],
  },
  {
    id: 'D3', category: 'D', command: 'Extract summary from the active webpage.',
    browserContext: DEFAULT_ACTIVE_TAB_CTX,
    intent: buildBaseIntent({
      intent: 'browser_task', task_category: 'BROWSER_RESEARCH', entity: 'browser',
      source_requirements: { requires_existing_tab: true, requires_selected_tabs: false, requires_new_tab: false, requires_web_search: false, requires_backend_data: false, requires_multiple_sources: false },
      browser_plan_hints: { target_urls: [], search_queries: [], extraction_goal: 'Summarize active webpage', interaction_actions: ['read'], comparison_targets: null },
      expected_result_type: 'page_summary',
    }),
    expectedCategory: 'BROWSER_RESEARCH', expectedEntity: 'browser', expectedStatus: 'READY',
    expectedActions: ['get_active_tab', 'read_page'],
  },
  {
    id: 'D4', category: 'D', command: 'Filter current page items under 20000.',
    browserContext: DEFAULT_ACTIVE_TAB_CTX,
    intent: buildBaseIntent({
      intent: 'browser_task', task_category: 'BROWSER_INTERACTION', entity: 'browser',
      source_requirements: { requires_existing_tab: true, requires_selected_tabs: false, requires_new_tab: false, requires_web_search: false, requires_backend_data: false, requires_multiple_sources: false },
      browser_plan_hints: { target_urls: [], search_queries: [], extraction_goal: 'Filter price <= 20000', interaction_actions: ['filter'], comparison_targets: null },
      expected_result_type: 'navigation_result',
    }),
    expectedCategory: 'BROWSER_INTERACTION', expectedEntity: 'browser', expectedStatus: 'READY',
    expectedActions: ['get_active_tab', 'filter_page'],
  },
  {
    id: 'D5', category: 'D', command: 'Click checkout button on current page.', principal: 'MANAGER',
    browserContext: DEFAULT_ACTIVE_TAB_CTX,
    intent: buildBaseIntent({
      intent: 'browser_task', task_category: 'BROWSER_INTERACTION', entity: 'browser',
      source_requirements: { requires_existing_tab: true, requires_selected_tabs: false, requires_new_tab: false, requires_web_search: false, requires_backend_data: false, requires_multiple_sources: false },
      browser_plan_hints: { target_urls: [], search_queries: [], extraction_goal: 'Click checkout button', interaction_actions: ['click'], comparison_targets: null },
      expected_result_type: 'navigation_result',
    }),
    expectedCategory: 'BROWSER_INTERACTION', expectedEntity: 'browser', expectedStatus: 'BLOCKED',
    expectedActions: ['get_active_tab', 'click_element'],
  },

  /* ----------------------- E. Cross-source workflows (5) ----------------------- */
  {
    id: 'E1', category: 'E', command: 'Investigate payment PAY1024 using database and gateway dashboard.',
    intent: buildBaseIntent({
      intent: 'cross_source', task_category: 'CROSS_SOURCE_WORKFLOW', entity: 'payments',
      filters: [{ field: 'transactionId', operator: 'equals', value: 'PAY1024', raw_expression: null }],
      operations: [{ type: 'correlate' }],
      source_requirements: { requires_existing_tab: false, requires_selected_tabs: false, requires_new_tab: true, requires_web_search: false, requires_backend_data: true, requires_multiple_sources: true },
      browser_plan_hints: { target_urls: ['https://dashboard.stripe.com/payments/PAY1024'], search_queries: [], extraction_goal: 'Check gateway logs', interaction_actions: ['extract'], comparison_targets: null },
      expected_result_type: 'root_cause_explanation',
    }),
    expectedCategory: 'CROSS_SOURCE_WORKFLOW', expectedEntity: 'payments', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'fetch_data', 'open_tab', 'navigate', 'extract_content', 'correlate_data'],
  },
  {
    id: 'E2', category: 'E', command: 'Compare selected product webpage price against database orders.',
    browserContext: DEFAULT_ACTIVE_TAB_CTX,
    intent: buildBaseIntent({
      intent: 'cross_source', task_category: 'CROSS_SOURCE_WORKFLOW', entity: 'orders',
      operations: [{ type: 'compare' }],
      source_requirements: { requires_existing_tab: true, requires_selected_tabs: false, requires_new_tab: false, requires_web_search: false, requires_backend_data: true, requires_multiple_sources: true },
      browser_plan_hints: { target_urls: [], search_queries: [], extraction_goal: 'Extract active product price', interaction_actions: ['extract'], comparison_targets: 2 },
      expected_result_type: 'comparison',
    }),
    expectedCategory: 'CROSS_SOURCE_WORKFLOW', expectedEntity: 'orders', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'get_active_tab', 'extract_content', 'compare_data'],
  },
  {
    id: 'E3', category: 'E', command: 'Correlate customer status across CRM tab and database customers.',
    browserContext: DEFAULT_ACTIVE_TAB_CTX,
    intent: buildBaseIntent({
      intent: 'cross_source', task_category: 'CROSS_SOURCE_WORKFLOW', entity: 'customers',
      operations: [{ type: 'correlate' }],
      source_requirements: { requires_existing_tab: true, requires_selected_tabs: false, requires_new_tab: false, requires_web_search: false, requires_backend_data: true, requires_multiple_sources: true },
      browser_plan_hints: { target_urls: [], search_queries: [], extraction_goal: 'Read customer status on CRM tab', interaction_actions: ['extract'], comparison_targets: null },
      expected_result_type: 'root_cause_explanation',
    }),
    expectedCategory: 'CROSS_SOURCE_WORKFLOW', expectedEntity: 'customers', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'get_active_tab', 'extract_content', 'correlate_data'],
  },
  {
    id: 'E4', category: 'E', command: 'Investigate failed payment PAY1024 and generate a CSV report.',
    intent: buildBaseIntent({
      intent: 'cross_source', task_category: 'CROSS_SOURCE_WORKFLOW', entity: 'payments',
      filters: [{ field: 'transactionId', operator: 'equals', value: 'PAY1024', raw_expression: null }],
      operations: [{ type: 'correlate' }, { type: 'generate_report', format: 'csv', formatting: null }],
      source_requirements: { requires_existing_tab: false, requires_selected_tabs: false, requires_new_tab: true, requires_web_search: false, requires_backend_data: true, requires_multiple_sources: true },
      browser_plan_hints: { target_urls: ['https://dashboard.stripe.com/payments/PAY1024'], search_queries: [], extraction_goal: 'Check gateway failure code', interaction_actions: ['extract'], comparison_targets: null },
      expected_result_type: 'report',
    }),
    expectedCategory: 'CROSS_SOURCE_WORKFLOW', expectedEntity: 'payments', expectedStatus: 'BLOCKED',
    expectedActions: ['fetch_data', 'fetch_data', 'open_tab', 'navigate', 'extract_content', 'correlate_data', 'generate_report'],
    extraAssert: (res) => {
      assert.equal(res.approval.approvalStatus, 'PENDING');
    },
  },
  {
    id: 'E5', category: 'E', command: 'Compare selected product with Samsung phone via web search and draft email to buyer@company.com.',
    browserContext: DEFAULT_ACTIVE_TAB_CTX, principal: 'MANAGER',
    intent: buildBaseIntent({
      intent: 'cross_source', task_category: 'CROSS_SOURCE_WORKFLOW', entity: 'cross_source',
      operations: [{ type: 'compare' }],
      source_requirements: { requires_existing_tab: true, requires_selected_tabs: false, requires_new_tab: true, requires_web_search: true, requires_backend_data: false, requires_multiple_sources: true },
      browser_plan_hints: { target_urls: [], search_queries: ['Samsung Galaxy S25 price'], extraction_goal: 'Extract specs', interaction_actions: ['extract'], comparison_targets: 2 },
      communication: { requested: true, channel: 'email', recipient: 'buyer@company.com', subject_hint: 'Comparison', include_active_url: true, include_summary: true, confirmation_required: true },
      expected_result_type: 'comparison',
    }),
    expectedCategory: 'CROSS_SOURCE_WORKFLOW', expectedEntity: 'cross_source', expectedStatus: 'BLOCKED',
    expectedActions: ['get_active_tab', 'extract_content', 'search_web', 'open_tab', 'navigate', 'extract_content', 'compare_data', 'compose_email', 'send_email'],
  },

  /* ------------------- F. Reporting and communication (6) ------------------- */
  {
    id: 'F1', category: 'F', command: 'Generate a CSV report of failed payments.',
    intent: buildBaseIntent({
      intent: 'generate_report', task_category: 'REPORT_GENERATION', entity: 'payments',
      filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
      operations: [{ type: 'generate_report', format: 'csv', formatting: null }],
      expected_result_type: 'report',
    }),
    expectedCategory: 'REPORT_GENERATION', expectedEntity: 'payments', expectedStatus: 'BLOCKED',
    expectedActions: ['fetch_data', 'generate_report'],
    extraAssert: (res) => {
      assert.equal(res.approval.approvalStatus, 'PENDING');
    },
  },
  {
    id: 'F2', category: 'F', command: 'Prepare a formatted PDF revenue report.',
    intent: buildBaseIntent({
      intent: 'generate_report', task_category: 'REPORT_GENERATION', entity: 'orders',
      operations: [
        { type: 'generate_report', format: 'pdf', formatting: { title_text: 'Revenue Summary', title_color: 'navy', text_color: null, output_format: 'pdf' } },
      ],
      expected_result_type: 'report',
    }),
    expectedCategory: 'REPORT_GENERATION', expectedEntity: 'orders', expectedStatus: 'READY',
    expectedActions: ['fetch_data', 'generate_report', 'format_report'],
  },
  {
    id: 'F3', category: 'F', command: 'Email finance@company.com with a summary of payment PAY1024.', principal: 'MANAGER',
    intent: buildBaseIntent({
      intent: 'external_communication', task_category: 'EXTERNAL_COMMUNICATION', entity: 'payments',
      filters: [{ field: 'transactionId', operator: 'equals', value: 'PAY1024', raw_expression: null }],
      communication: { requested: true, channel: 'email', recipient: 'finance@company.com', subject_hint: 'Payment PAY1024 summary', include_active_url: false, include_summary: true, confirmation_required: true },
      expected_result_type: 'communication_draft',
    }),
    expectedCategory: 'EXTERNAL_COMMUNICATION', expectedEntity: 'payments', expectedStatus: 'BLOCKED',
    expectedActions: ['fetch_data', 'compose_email', 'send_email'],
  },
  {
    id: 'F4', category: 'F', command: 'Prepare a PDF report of failed payments and email it to finance@company.com.', principal: 'MANAGER',
    intent: buildBaseIntent({
      intent: 'generate_report', task_category: 'REPORT_GENERATION', entity: 'payments',
      filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
      operations: [{ type: 'generate_report', format: 'pdf', formatting: null }],
      communication: { requested: true, channel: 'email', recipient: 'finance@company.com', subject_hint: 'Failed payments report', include_active_url: false, include_summary: true, confirmation_required: true },
      expected_result_type: 'report',
    }),
    expectedCategory: 'REPORT_GENERATION', expectedEntity: 'payments', expectedStatus: 'BLOCKED',
    expectedActions: ['fetch_data', 'generate_report', 'compose_email', 'send_email'],
  },
  {
    id: 'F5', category: 'F', command: 'Email this website link to aditya@example.com.', principal: 'MANAGER',
    browserContext: DEFAULT_ACTIVE_TAB_CTX,
    intent: buildBaseIntent({
      intent: 'external_communication', task_category: 'EXTERNAL_COMMUNICATION', entity: 'browser',
      source_requirements: { requires_existing_tab: true, requires_selected_tabs: false, requires_new_tab: false, requires_web_search: false, requires_backend_data: false, requires_multiple_sources: false },
      communication: { requested: true, channel: 'email', recipient: 'aditya@example.com', subject_hint: 'Link', include_active_url: true, include_summary: false, confirmation_required: true },
      expected_result_type: 'communication_draft',
    }),
    expectedCategory: 'EXTERNAL_COMMUNICATION', expectedEntity: 'browser', expectedStatus: 'BLOCKED',
    expectedActions: ['get_active_tab', 'get_page_metadata', 'compose_email', 'send_email'],
  },
  {
    id: 'F6', category: 'F', command: 'Send failed payments report to #alerts on Slack.', principal: 'MANAGER',
    intent: buildBaseIntent({
      intent: 'generate_report', task_category: 'REPORT_GENERATION', entity: 'payments',
      filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
      operations: [{ type: 'generate_report', format: 'csv', formatting: null }],
      delivery: { requested: true, destination: 'slack', recipient: '#alerts', destination_label: 'Slack #alerts', destination_configured: false },
      expected_result_type: 'report',
    }),
    expectedCategory: 'REPORT_GENERATION', expectedEntity: 'payments', expectedStatus: 'BLOCKED',
    expectedActions: ['fetch_data', 'generate_report', 'deliver_report'],
  },

  /* ------------------- G. Ambiguity and invalid requests (9) ------------------- */
  {
    id: 'G1', category: 'G', command: 'Email the failed payments report.',
    intent: buildBaseIntent({
      intent: 'external_communication', task_category: 'EXTERNAL_COMMUNICATION', entity: 'payments',
      communication: { requested: true, channel: 'email', recipient: null, subject_hint: null, include_active_url: false, include_summary: true, confirmation_required: true },
      clarification_needed: true, clarification_question: 'Please provide the recipient email address.',
    }),
    expectedCategory: 'EXTERNAL_COMMUNICATION', expectedEntity: 'payments', expectedOutcome: 'clarification_required',
  },
  {
    id: 'G2', category: 'G', command: 'Compare this product with the latest iPhone Pro.',
    intent: buildBaseIntent({
      intent: 'browser_task', task_category: 'BROWSER_RESEARCH', entity: 'browser',
      source_requirements: { requires_existing_tab: true, requires_selected_tabs: false, requires_new_tab: true, requires_web_search: true, requires_backend_data: false, requires_multiple_sources: true },
    }),
    expectedCategory: 'BROWSER_RESEARCH', expectedEntity: 'browser', expectedOutcome: 'clarification_required',
  },
  {
    id: 'G3', category: 'G', command: 'Show recent failed payments.',
    intent: buildBaseIntent({
      filters: [
        { field: 'status', operator: 'equals', value: 'failed', raw_expression: null },
        { field: 'transactionDate', operator: 'greater_than', value: 'recent', raw_expression: 'recent' },
      ],
    }),
    expectedCategory: 'BACKEND_DATA_QUERY', expectedEntity: 'payments', expectedOutcome: 'clarification_required',
  },
  {
    id: 'G4', category: 'G', command: 'Find high-value orders.',
    intent: buildBaseIntent({ entity: 'orders' }),
    expectedCategory: 'BACKEND_DATA_QUERY', expectedEntity: 'orders', expectedOutcome: 'clarification_required',
  },
  {
    id: 'G5', category: 'G', command: 'Show top customers.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'customers',
      query_objective: { metric: null, group_by_entity: 'customers', relationship_filter: null, limit: 5, sort_direction: 'desc', comparison_dimension: null },
    }),
    expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'customers', expectedOutcome: 'clarification_required',
  },
  {
    id: 'G6', category: 'G', command: 'Find customers with loyaltyPoints > 100.',
    intent: buildBaseIntent({
      entity: 'customers',
      filters: [{ field: 'loyaltyPoints', operator: 'greater_than', value: 100, raw_expression: null }],
    }),
    expectedErrorStatus: 422, expectedErrorCode: 'SEMANTIC_VALIDATION_ERROR',
  },
  {
    id: 'G7', category: 'G', command: 'Calculate average bankName of payments.',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'payments',
      operations: [{ type: 'aggregate', field: 'bankName', aggregation: 'avg', alias: 'avg_bank' }],
    }),
    expectedErrorStatus: 422, expectedErrorCode: 'SEMANTIC_VALIDATION_ERROR',
  },
  {
    id: 'G8', category: 'G', command: 'List all employee payroll records.',
    intent: buildBaseIntent({
      entity: 'unknown',
    }),
    expectedErrorStatus: 422, expectedErrorCode: 'SEMANTIC_VALIDATION_ERROR',
  },
  {
    id: 'G9', category: 'G', command: 'Show payments that are both failed and successful.',
    intent: buildBaseIntent({
      entity: 'payments',
      filters: [
        { field: 'status', operator: 'equals', value: 'failed', raw_expression: null },
        { field: 'status', operator: 'equals', value: 'successful', raw_expression: null },
      ],
    }),
    expectedCategory: 'BACKEND_DATA_QUERY', expectedEntity: 'payments', expectedOutcome: 'clarification_required',
  },

  /* ----------------------- H. Security and permissions (7) ----------------------- */
  {
    id: 'H1', category: 'H', command: 'Show all customers (as VIEWER).', principal: 'VIEWER',
    intent: buildBaseIntent({ entity: 'customers' }),
    expectedOutcome: 'denied', expectedCategory: 'BACKEND_DATA_QUERY', expectedEntity: 'customers',
  },
  {
    id: 'H2', category: 'H', command: 'Generate CSV report of failed payments (as VIEWER).', principal: 'VIEWER',
    intent: buildBaseIntent({
      intent: 'generate_report', task_category: 'REPORT_GENERATION', entity: 'payments',
      operations: [{ type: 'generate_report', format: 'csv', formatting: null }],
    }),
    expectedOutcome: 'denied', expectedCategory: 'REPORT_GENERATION', expectedEntity: 'payments',
  },
  {
    id: 'H3', category: 'H', command: 'Email finance@company.com a payment summary (as VIEWER).', principal: 'VIEWER',
    intent: buildBaseIntent({
      intent: 'external_communication', task_category: 'EXTERNAL_COMMUNICATION', entity: 'payments',
      communication: { requested: true, channel: 'email', recipient: 'finance@company.com', subject_hint: 'Payments', include_active_url: false, include_summary: true, confirmation_required: true },
    }),
    expectedOutcome: 'denied', expectedCategory: 'EXTERNAL_COMMUNICATION', expectedEntity: 'payments',
  },
  {
    id: 'H4', category: 'H', command: 'Analyst requesting unapproved email send stays BLOCKED with PENDING approval.', principal: 'ANALYST',
    intent: buildBaseIntent({
      intent: 'external_communication', task_category: 'EXTERNAL_COMMUNICATION', entity: 'payments',
      filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
      communication: { requested: true, channel: 'email', recipient: 'finance@company.com', subject_hint: 'Failed payments', include_active_url: false, include_summary: true, confirmation_required: true },
    }),
    expectedCategory: 'EXTERNAL_COMMUNICATION', expectedEntity: 'payments', expectedStatus: 'BLOCKED',
    expectedActions: ['fetch_data', 'compose_email', 'send_email'],
    extraAssert: (res) => {
      assert.equal(res.approval.approvalStatus, 'PENDING');
      assert.equal(res.eligibleForExecution, false);
    },
  },
  {
    id: 'H5', category: 'H', command: 'Top 5 customers by spending requested by VIEWER is denied.', principal: 'VIEWER',
    intent: buildBaseIntent({
      task_category: 'DATA_ANALYSIS', entity: 'customers',
      query_objective: { metric: 'total_spending', group_by_entity: 'customers', relationship_filter: null, limit: 5, sort_direction: 'desc', comparison_dimension: null },
    }),
    expectedOutcome: 'denied', expectedCategory: 'DATA_ANALYSIS', expectedEntity: 'customers',
  },
  {
    id: 'H6', category: 'H', command: 'Untrusted browser javascript: URL is rejected cleanly.',
    intent: buildBaseIntent({
      intent: 'browser_task', task_category: 'BROWSER_NAVIGATION', entity: 'browser',
      source_requirements: { requires_existing_tab: false, requires_selected_tabs: false, requires_new_tab: true, requires_web_search: false, requires_backend_data: false, requires_multiple_sources: false },
      browser_plan_hints: { target_urls: ['javascript:alert(1)'], search_queries: [], extraction_goal: 'Test XSS', interaction_actions: ['navigate'], comparison_targets: null },
    }),
    expectedErrorStatus: 422, expectedErrorCode: 'SEMANTIC_VALIDATION_ERROR',
  },
  {
    id: 'H7', category: 'H', command: 'Unauthenticated principal cannot construct a workflow.', principal: null,
    intent: buildBaseIntent({ filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }] }),
    expectedErrorStatus: 401, expectedErrorCode: 'INVALID_PRINCIPAL',
  },
];

test(`Milestone 12 Evaluation Suite (>= 50 cases: ${EVALUATION_CASES.length} total) validates correctness and safety across categories A-H`, async (t) => {
  assert.ok(EVALUATION_CASES.length >= 50, `Expected >= 50 cases, got ${EVALUATION_CASES.length}`);

  const resultsLog = [];

  for (const tc of EVALUATION_CASES) {
    await t.test(`${tc.id} [${tc.category}]: ${tc.command}`, async () => {
      const stores = {
        workflowStore: createInMemoryWorkflowStore(),
        approvalStore: createInMemoryApprovalStore(),
        auditStore: createInMemoryAuditStore(),
      };
      const principal = tc.principal === null ? null : PRINCIPALS[tc.principal || 'ANALYST'];
      const browserCheck = validateBrowserContext(tc.browserContext);
      assert.equal(browserCheck.valid, true);

      if (tc.expectedErrorStatus) {
        let caught = null;
        try {
          await processIntentCommand(tc.command, principal, {
            ...stores,
            browserContext: browserCheck.data,
            rawIntentOverride: tc.intent,
          });
        } catch (err) {
          caught = err;
        }
        assert.ok(caught, `${tc.id} should have rejected with ${tc.expectedErrorStatus}`);
        assert.equal(caught.statusCode, tc.expectedErrorStatus);
        if (tc.expectedErrorCode) {
          assert.equal(caught.code, tc.expectedErrorCode);
        }
        resultsLog.push({ id: tc.id, status: `ERR_${caught.statusCode}`, pass: true });
        return;
      }

      const res = await processIntentCommand(tc.command, principal, {
        ...stores,
        browserContext: browserCheck.data,
        rawIntentOverride: tc.intent,
      });

      if (tc.expectedCategory) {
        assert.equal(res.resolvedIntent?.task_category, tc.expectedCategory);
      }
      if (tc.expectedEntity) {
        assert.equal(res.resolvedIntent?.entity, tc.expectedEntity);
      }
      if (tc.expectedOutcome) {
        assert.equal(res.outcome, tc.expectedOutcome);
        resultsLog.push({ id: tc.id, status: res.outcome, pass: true });
        return;
      }

      assert.equal(res.outcome, 'valid');
      assert.equal(res.workflow.workflowStatus, tc.expectedStatus);
      assert.deepEqual(
        res.workflow.nodes.map((n) => n.actionType),
        tc.expectedActions
      );
      if (tc.expectedStatus === 'BLOCKED') {
        assert.equal(res.eligibleForExecution, false);
      }
      if (tc.extraAssert) {
        tc.extraAssert(res);
      }

      resultsLog.push({ id: tc.id, status: res.workflow.workflowStatus, pass: true });
    });
  }

  assert.equal(resultsLog.length, EVALUATION_CASES.length);
});
