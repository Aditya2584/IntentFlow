import Order from '../models/Order.js';
import { fetchPaginated } from '../utils/pagination.js';

/**
 * GET /api/orders
 * Return a paginated list of orders with referenced customer details.
 */
export async function getOrders(req, res, next) {
  try {
    const result = await fetchPaginated({
      model: Order,
      queryParams: req.query,
      sort: { createdAt: -1, orderId: 1 },
      populate: [
        {
          path: 'customer',
          select: 'customerId name email accountStatus',
        },
      ],
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}
