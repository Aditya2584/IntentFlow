import Customer from '../models/Customer.js';
import { fetchPaginated } from '../utils/pagination.js';

/**
 * GET /api/customers
 * Return a paginated list of customers.
 */
export async function getCustomers(req, res, next) {
  try {
    const result = await fetchPaginated({
      model: Customer,
      queryParams: req.query,
      sort: { customerId: 1 },
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}
