const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;

function parsePositiveInt(rawValue, fallback, fieldName) {
  if (rawValue === undefined || rawValue === '') {
    return fallback;
  }

  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed < 1) {
    const error = new Error(`Invalid "${fieldName}" query parameter. Must be a positive integer.`);
    error.statusCode = 400;
    throw error;
  }

  return parsed;
}

/**
 * Parse and validate page & limit query parameters.
 */
export function parsePaginationParams(query = {}) {
  const page = parsePositiveInt(query.page, DEFAULT_PAGE, 'page');
  const requestedLimit = parsePositiveInt(query.limit, DEFAULT_LIMIT, 'limit');
  const limit = Math.min(requestedLimit, MAX_LIMIT);

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}

/**
 * Execute a paginated Mongoose query and return a consistent JSON payload.
 */
export async function fetchPaginated({
  model,
  queryParams = {},
  filter = {},
  select = '-__v -updatedAt',
  sort = { createdAt: -1 },
  populate = [],
}) {
  const { page, limit, skip } = parsePaginationParams(queryParams);

  let dbQuery = model.find(filter).select(select).sort(sort).skip(skip).limit(limit);

  for (const populateOption of populate) {
    dbQuery = dbQuery.populate(populateOption);
  }

  const [data, total] = await Promise.all([
    dbQuery.lean(),
    model.countDocuments(filter),
  ]);

  const totalPages = Math.ceil(total / limit);

  return {
    status: 'success',
    data,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
  };
}
