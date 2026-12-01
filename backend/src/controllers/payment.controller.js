import Payment from '../models/Payment.js';
import { fetchPaginated } from '../utils/pagination.js';

/**
 * GET /api/payments
 * Return a paginated list of payments with referenced customer and order details.
 */
export async function getPayments(req, res, next) {
  try {
    const result = await fetchPaginated({
      model: Payment,
      queryParams: req.query,
      sort: { transactionDate: -1, transactionId: 1 },
      populate: [
        {
          path: 'customer',
          select: 'customerId name email accountStatus',
        },
        {
          path: 'order',
          select: 'orderId totalAmount status',
        },
      ],
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}
