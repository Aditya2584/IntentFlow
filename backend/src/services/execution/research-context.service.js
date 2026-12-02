const ENTITY_SYNONYM_GROUPS = [
  {
    canonical: 'smartphones',
    triggers: ['smartphone', 'smartphones', 'phone', 'phones', 'mobile', 'mobiles', '5g phone', 'android phone'],
    synonyms: [
      'smartphone', 'smartphones', 'android', 'ios', 'iphone', '5g', 'snapdragon', 'dimensity',
      'exynos', 'mediatek', 'amoled', 'oled', 'mah', 'gb ram', 'refresh rate', 'hz',
      'iqoo', 'poco', 'realme', 'redmi', 'xiaomi', 'oneplus', 'samsung', 'galaxy', 'motorola', 'nothing', 'pixel', 'vivo', 'oppo',
    ],
    weakGenericTerms: ['phone', 'phones', 'mobile', 'mobiles'],
    antiProductDomains: ['en.wikipedia.org'],
  },
  {
    canonical: 'laptops',
    triggers: ['laptop', 'laptops', 'notebook', 'notebooks', 'ultrabook', 'macbook'],
    synonyms: ['laptop', 'laptops', 'notebook', 'ultrabook', 'macbook', 'thinkpad', 'ryzen', 'intel core', 'ram', 'ssd'],
    weakGenericTerms: [],
    antiProductDomains: [],
  },
  {
    canonical: 'smartwatches',
    triggers: ['smartwatch', 'smartwatches', 'watch', 'watches', 'wearable'],
    synonyms: ['smartwatch', 'smartwatches', 'watch', 'watches', 'gps', 'amoled', 'fitness', 'battery', 'wear os', 'watchos'],
    weakGenericTerms: [],
    antiProductDomains: [],
  },
  {
    canonical: 'saas',
    triggers: ['saas', 'pricing', 'plans', 'subscription', 'project management', 'email marketing', 'notion'],
    synonyms: ['pricing', 'plan', 'plans', 'tier', 'free', 'month', 'user', 'workspace', 'pro', 'enterprise'],
    weakGenericTerms: [],
    antiProductDomains: [],
  },
];

const RETRO_OR_NON_PRODUCT_PATTERNS = [
  /\bvinyl\s+record\b/i,
  /\bphone[-\s]?in\s+gam(?:e|ing)\b/i,
  /\bretro\s+gam(?:e|ing)\b/i,
  /\barcade\s+history\b/i,
  /\bcommodore\b/i,
  /\bamiga\b/i,
  /\batari\b/i,
  /\brotary\s+phone\b/i,
  /\blandline\b/i,
  /\bpayphone\b/i,
  /\b19[6-9]\d\b/,
];

function userExplicitlyRequestedHistorical(command = '') {
  return /\b(retro|vintage|history|historical|classic|archive|old|19[6-9]\d|200\d|201\d)\b/i.test(String(command || ''));
}

function detectOutdatedYear(text = '', minCurrentYear = 2023) {
  const matches = String(text || '').match(/\b(20[0-2]\d)\b/g) || [];
  const years = matches.map((y) => Number.parseInt(y, 10)).filter((y) => y >= 2000 && y <= 2030);
  if (years.length === 0) return null;
  const maxYear = Math.max(...years);
  return maxYear < minCurrentYear ? maxYear : null;
}

function parseNumericConstraint(command) {
  const text = String(command || '');
  const underMatch = text.match(/\b(?:under|below|less\s+than|max(?:imum)?|within|upto|up\s+to)\s*(?:₹|rs\.?|inr|\$)?\s*(\d+(?:,\d+)*(?:\.\d+)?)\s*(k)?\b/i);
  if (!underMatch) return null;

  let value = Number.parseFloat(underMatch[1].replace(/,/g, ''));
  if (Number.isNaN(value)) return null;
  if (underMatch[2]?.toLowerCase() === 'k') {
    value *= 1000;
  }
  const currency = /\$|usd/i.test(underMatch[0]) ? 'USD' : 'INR';
  return {
    type: 'max_price',
    value,
    currency,
    raw: underMatch[0].trim(),
  };
}

function parseExpectedCount(command, intent) {
  if (typeof intent?.browser_plan_hints?.comparison_targets === 'number' && intent.browser_plan_hints.comparison_targets > 0) {
    return intent.browser_plan_hints.comparison_targets;
  }
  const text = String(command || '');
  const wordMap = { two: 2, three: 3, four: 4, five: 5 };
  const numMatch = text.match(/\b(\d+|two|three|four|five)\s+(?:phones|smartphones|laptops|watches|smartwatches|products|tools|platforms|articles|alternatives|options|items)\b/i);
  if (numMatch) {
    const raw = numMatch[1].toLowerCase();
    return wordMap[raw] || Number.parseInt(raw, 10) || null;
  }
  return null;
}

function detectTargetEntities(command, intent) {
  const text = `${command || ''} ${intent?.interpretation_summary || ''}`.toLowerCase();
  const matchedGroups = [];

  for (const group of ENTITY_SYNONYM_GROUPS) {
    if (group.triggers.some((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text))) {
      matchedGroups.push(group);
    }
  }

  return matchedGroups;
}

/**
 * Build a persistent, immutable research context from the original user command and validated intent
 * so every downstream execution stage preserves the user's actual objective, entities, and constraints.
 */
export function buildResearchContext({ command = '', intent = null, criteria = [] } = {}) {
  const entityGroups = detectTargetEntities(command, intent);
  const numericConstraint = parseNumericConstraint(command);
  const expectedCount = parseExpectedCount(command, intent);
  const isIndia = /\b(india|indian|inr|₹|rs\.?)\b/i.test(command) || numericConstraint?.currency === 'INR';

  const requiredAttributes = Array.from(
    new Set([
      ...(Array.isArray(criteria) ? criteria : []),
      ...(numericConstraint ? ['price'] : []),
      ...(/\bgaming\b/i.test(command) ? ['gaming performance'] : []),
      ...(/\bprogramming|coding|development\b/i.test(command) ? ['programming performance'] : []),
    ])
  );

  const preferOfficialDocs = /\b(official|documentation|docs|react|mongodb|nextjs|nodejs|python|mdn|api|reference|guide)\b/i.test(
    `${command} ${intent?.interpretation_summary || ''}`
  );
  const needsFreshInfo = /\b(recent|latest|current|new|2025|2026|developments|news|trends|version)\b/i.test(
    `${command} ${intent?.interpretation_summary || ''}`
  );
  const allowsHistorical = userExplicitlyRequestedHistorical(command);
  const commercialProductCategories = ['smartphones', 'laptops', 'smartwatches'];
  const requiresCurrentModels =
    !allowsHistorical &&
    entityGroups.some((g) => commercialProductCategories.includes(g.canonical));

  const category = entityGroups[0]?.canonical || null;
  const market = isIndia ? 'India' : null;
  const comparisonPurpose = /\bgaming\b/i.test(command)
    ? 'gaming performance'
    : /\bprogramming|coding|development\b/i.test(command)
      ? 'programming performance'
      : intent?.interpretation_summary || String(command || '').trim();

  return Object.freeze({
    originalCommand: String(command || '').trim(),
    objective: intent?.interpretation_summary || String(command || '').trim(),
    category,
    market,
    maxPrice: numericConstraint?.value ?? null,
    currency: numericConstraint?.currency ?? null,
    requiredQuantity: expectedCount,
    comparisonPurpose,
    targetEntities: entityGroups.map((g) => g.canonical),
    entitySynonyms: Array.from(new Set(entityGroups.flatMap((g) => g.synonyms))),
    weakGenericTerms: Array.from(new Set(entityGroups.flatMap((g) => g.weakGenericTerms || []))),
    antiProductDomains: Array.from(new Set(entityGroups.flatMap((g) => g.antiProductDomains))),
    requiredAttributes,
    numericConstraints: numericConstraint ? [numericConstraint] : [],
    geographicConstraints: isIndia ? ['India'] : [],
    expectedCount,
    outputFormat: intent?.expected_result_type || 'page_summary',
    preferOfficialDocs,
    needsFreshInfo,
    requiresCurrentModels,
    allowsHistorical,
  });
}

/**
 * Evaluate whether a text + title + URL is genuinely relevant to the persistent researchContext.
 * Rejects unrelated encyclopedia/entertainment/retro/outdated hits when the user requested specific entities.
 */
export function assessTextAgainstResearchContext({ title = '', url = '', text = '', publishedAt = null }, researchContext) {
  if (!researchContext) {
    return {
      relevant: true,
      score: 60,
      matchedEntities: [],
      reason: null,
      checks: { concernsEntity: true, currentOrRelevant: true },
    };
  }

  const combined = `${title} ${url} ${text}`.toLowerCase();
  const titleUrl = `${title} ${url}`.toLowerCase();

  if (researchContext.targetEntities?.length > 0) {
    let host = '';
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      host = '';
    }

    if (!researchContext.allowsHistorical) {
      const retroHit = RETRO_OR_NON_PRODUCT_PATTERNS.find((re) => re.test(combined));
      if (retroHit) {
        return {
          relevant: false,
          score: 0,
          matchedEntities: [],
          reason: `Rejected retro or non-product article matching "${retroHit.source}".`,
          checks: { concernsEntity: false, currentOrRelevant: false },
        };
      }

      if (researchContext.requiresCurrentModels) {
        const pubYear = publishedAt ? Number.parseInt(String(publishedAt).slice(0, 4), 10) : null;
        if (pubYear && pubYear < 2022) {
          return {
            relevant: false,
            score: 0,
            matchedEntities: [],
            reason: `Outdated source from ${pubYear} is not valid for current ${researchContext.category || 'product'} recommendations.`,
            checks: { concernsEntity: true, currentOrRelevant: false },
          };
        }
        const titleOrUrlOutdatedYear = detectOutdatedYear(`${title} ${url}`, 2022);
        if (titleOrUrlOutdatedYear) {
          return {
            relevant: false,
            score: 0,
            matchedEntities: [],
            reason: `Outdated article (${titleOrUrlOutdatedYear}) is not relevant to current ${researchContext.category || 'product'} budget recommendations.`,
            checks: { concernsEntity: true, currentOrRelevant: false },
          };
        }
      }
    }

    const synonyms = researchContext.entitySynonyms || [];
    const matchedEntities = synonyms.filter((syn) =>
      new RegExp(`\\b${syn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(combined)
    );

    const weakTerms = new Set(researchContext.weakGenericTerms || []);
    const strongMatches = matchedEntities.filter((m) => !weakTerms.has(m));
    const hasTitleOrUrlEntity =
      researchContext.targetEntities.some((ent) => titleUrl.includes(ent.replace(/s$/, ''))) ||
      strongMatches.some((m) => titleUrl.includes(m));

    if (researchContext.antiProductDomains?.includes(host) && !hasTitleOrUrlEntity) {
      return {
        relevant: false,
        score: 0,
        matchedEntities,
        reason: `Source (${host}) is not a relevant ${researchContext.targetEntities.join('/')} source.`,
        checks: { concernsEntity: false, currentOrRelevant: true },
      };
    }

    if (matchedEntities.length === 0) {
      return {
        relevant: false,
        score: 0,
        matchedEntities: [],
        reason: `Page does not mention target entity (${researchContext.targetEntities.join(', ')}).`,
        checks: { concernsEntity: false, currentOrRelevant: true },
      };
    }

    // Do not accept bare generic mentions like "phone" without any smartphone model/spec context
    if (
      researchContext.category === 'smartphones' &&
      strongMatches.length === 0 &&
      !/\b(smartphone|smartphones|5g|android|iphone|snapdragon|dimensity|amoled|mah|gb\s*ram|processor|hz)\b/i.test(combined)
    ) {
      return {
        relevant: false,
        score: 10,
        matchedEntities,
        reason: 'Source mentions generic "phone" keyword without smartphone product specifications or models.',
        checks: { concernsEntity: false, currentOrRelevant: true },
      };
    }

    const purposeSignal =
      researchContext.comparisonPurpose === 'gaming performance'
        ? /\b(gaming|fps|bgmi|pubg|cod|genshin|gpu|snapdragon|dimensity|thermal|cooling|refresh\s*rate|hz|benchmark|antutu|geekbench)\b/i.test(combined)
        : true;

    const score = Math.min(
      100,
      strongMatches.length * 22 +
        (hasTitleOrUrlEntity ? 35 : 0) +
        (purposeSignal ? 10 : 0)
    );
    if (score < 20) {
      return {
        relevant: false,
        score,
        matchedEntities,
        reason: `Insufficient evidence for target entity (${researchContext.targetEntities.join(', ')}).`,
        checks: { concernsEntity: false, currentOrRelevant: true },
      };
    }

    return {
      relevant: true,
      score,
      matchedEntities,
      reason: null,
      checks: {
        concernsEntity: true,
        currentOrRelevant: true,
        hasPurposeSignal: purposeSignal,
      },
    };
  }

  return {
    relevant: true,
    score: 60,
    matchedEntities: [],
    reason: null,
    checks: { concernsEntity: true, currentOrRelevant: true },
  };
}
