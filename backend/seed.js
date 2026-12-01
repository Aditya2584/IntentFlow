import './src/config/env.js';
import { connectDB, disconnectDB } from './src/config/db.js';
import Customer from './src/models/Customer.js';
import Order from './src/models/Order.js';
import Payment from './src/models/Payment.js';

const BASE_DATE = new Date('2026-11-30T12:00:00.000Z');

function daysAgo(days, hourOffset = 0) {
  return new Date(BASE_DATE.getTime() - days * 24 * 60 * 60 * 1000 + hourOffset * 60 * 60 * 1000);
}

const CUSTOMERS_SEED = [
  { customerId: 'CUST-1001', name: 'Aarav Mehta', email: 'aarav.mehta@example.com', accountStatus: 'active', createdAt: daysAgo(90) },
  { customerId: 'CUST-1002', name: 'Diya Nair', email: 'diya.nair@example.com', accountStatus: 'active', createdAt: daysAgo(85) },
  { customerId: 'CUST-1003', name: 'Rohan Kulkarni', email: 'rohan.kulkarni@example.com', accountStatus: 'active', createdAt: daysAgo(82) },
  { customerId: 'CUST-1004', name: 'Ananya Iyer', email: 'ananya.iyer@example.com', accountStatus: 'active', createdAt: daysAgo(78) },
  { customerId: 'CUST-1005', name: 'Vikram Deshmukh', email: 'vikram.deshmukh@example.com', accountStatus: 'inactive', createdAt: daysAgo(75) },
  { customerId: 'CUST-1006', name: 'Sneha Chatterjee', email: 'sneha.chatterjee@example.com', accountStatus: 'active', createdAt: daysAgo(71) },
  { customerId: 'CUST-1007', name: 'Kabir Malhotra', email: 'kabir.malhotra@example.com', accountStatus: 'active', createdAt: daysAgo(68) },
  { customerId: 'CUST-1008', name: 'Meera Krishnan', email: 'meera.krishnan@example.com', accountStatus: 'suspended', createdAt: daysAgo(64) },
  { customerId: 'CUST-1009', name: 'Arjun Reddy', email: 'arjun.reddy@example.com', accountStatus: 'active', createdAt: daysAgo(60) },
  { customerId: 'CUST-1010', name: 'Pooja Verma', email: 'pooja.verma@example.com', accountStatus: 'active', createdAt: daysAgo(56) },
  { customerId: 'CUST-1011', name: 'Siddharth Joshi', email: 'siddharth.joshi@example.com', accountStatus: 'active', createdAt: daysAgo(52) },
  { customerId: 'CUST-1012', name: 'Neha Agarwal', email: 'neha.agarwal@example.com', accountStatus: 'inactive', createdAt: daysAgo(48) },
  { customerId: 'CUST-1013', name: 'Karan Kapoor', email: 'karan.kapoor@example.com', accountStatus: 'active', createdAt: daysAgo(44) },
  { customerId: 'CUST-1014', name: 'Ishita Sen', email: 'ishita.sen@example.com', accountStatus: 'active', createdAt: daysAgo(40) },
  { customerId: 'CUST-1015', name: 'Devansh Patel', email: 'devansh.patel@example.com', accountStatus: 'active', createdAt: daysAgo(35) },
  { customerId: 'CUST-1016', name: 'Riya Bansal', email: 'riya.bansal@example.com', accountStatus: 'suspended', createdAt: daysAgo(31) },
  { customerId: 'CUST-1017', name: 'Nikhil Rao', email: 'nikhil.rao@example.com', accountStatus: 'active', createdAt: daysAgo(27) },
  { customerId: 'CUST-1018', name: 'Tanvi Saxena', email: 'tanvi.saxena@example.com', accountStatus: 'active', createdAt: daysAgo(22) },
  { customerId: 'CUST-1019', name: 'Aditya Menon', email: 'aditya.menon@example.com', accountStatus: 'inactive', createdAt: daysAgo(18) },
  { customerId: 'CUST-1020', name: 'Kavya Subramanian', email: 'kavya.subramanian@example.com', accountStatus: 'active', createdAt: daysAgo(14) },
];

const PRODUCT_CATALOG = [
  { productName: 'WebIntentOS Pro Seat', unitPrice: 2499 },
  { productName: 'Workflow Automation Pack (10k runs)', unitPrice: 4999 },
  { productName: 'API Connector Add-on', unitPrice: 1499 },
  { productName: 'Enterprise Audit Log Storage', unitPrice: 3299 },
  { productName: 'Priority Support Plan', unitPrice: 5999 },
  { productName: 'Dedicated Webhook Relay', unitPrice: 1999 },
  { productName: 'Custom Risk Policy Engine', unitPrice: 7499 },
  { productName: 'Team Workspace Bundle', unitPrice: 8999 },
];

const ORDER_SPECS = [
  { orderId: 'ORD-2001', customerId: 'CUST-1001', status: 'completed', daysAgo: 29, itemIndices: [[0, 2], [2, 1]] },
  { orderId: 'ORD-2002', customerId: 'CUST-1002', status: 'completed', daysAgo: 28, itemIndices: [[1, 1]] },
  { orderId: 'ORD-2003', customerId: 'CUST-1003', status: 'completed', daysAgo: 27, itemIndices: [[3, 1], [5, 2]] },
  { orderId: 'ORD-2004', customerId: 'CUST-1004', status: 'processing', daysAgo: 26, itemIndices: [[4, 1]] },
  { orderId: 'ORD-2005', customerId: 'CUST-1001', status: 'completed', daysAgo: 25, itemIndices: [[7, 1]] },
  { orderId: 'ORD-2006', customerId: 'CUST-1006', status: 'cancelled', daysAgo: 24, itemIndices: [[0, 3]] },
  { orderId: 'ORD-2007', customerId: 'CUST-1007', status: 'completed', daysAgo: 23, itemIndices: [[6, 1], [2, 2]] },
  { orderId: 'ORD-2008', customerId: 'CUST-1009', status: 'pending', daysAgo: 22, itemIndices: [[1, 2]] },
  { orderId: 'ORD-2009', customerId: 'CUST-1010', status: 'completed', daysAgo: 21, itemIndices: [[0, 1], [3, 1]] },
  { orderId: 'ORD-2010', customerId: 'CUST-1002', status: 'processing', daysAgo: 20, itemIndices: [[5, 3]] },
  { orderId: 'ORD-2011', customerId: 'CUST-1011', status: 'completed', daysAgo: 19, itemIndices: [[4, 1], [0, 1]] },
  { orderId: 'ORD-2012', customerId: 'CUST-1013', status: 'completed', daysAgo: 18, itemIndices: [[7, 1], [2, 1]] },
  { orderId: 'ORD-2013', customerId: 'CUST-1014', status: 'pending', daysAgo: 17, itemIndices: [[3, 2]] },
  { orderId: 'ORD-2014', customerId: 'CUST-1015', status: 'completed', daysAgo: 16, itemIndices: [[1, 1], [5, 1]] },
  { orderId: 'ORD-2015', customerId: 'CUST-1003', status: 'cancelled', daysAgo: 15, itemIndices: [[6, 1]] },
  { orderId: 'ORD-2016', customerId: 'CUST-1017', status: 'completed', daysAgo: 14, itemIndices: [[0, 4]] },
  { orderId: 'ORD-2017', customerId: 'CUST-1018', status: 'processing', daysAgo: 13, itemIndices: [[2, 3], [5, 1]] },
  { orderId: 'ORD-2018', customerId: 'CUST-1020', status: 'completed', daysAgo: 12, itemIndices: [[7, 2]] },
  { orderId: 'ORD-2019', customerId: 'CUST-1004', status: 'completed', daysAgo: 11, itemIndices: [[1, 1], [0, 2]] },
  { orderId: 'ORD-2020', customerId: 'CUST-1005', status: 'cancelled', daysAgo: 10, itemIndices: [[2, 2]] },
  { orderId: 'ORD-2021', customerId: 'CUST-1006', status: 'completed', daysAgo: 9, itemIndices: [[4, 1], [3, 1]] },
  { orderId: 'ORD-2022', customerId: 'CUST-1007', status: 'pending', daysAgo: 8, itemIndices: [[6, 1]] },
  { orderId: 'ORD-2023', customerId: 'CUST-1008', status: 'cancelled', daysAgo: 8, itemIndices: [[0, 1]] },
  { orderId: 'ORD-2024', customerId: 'CUST-1009', status: 'completed', daysAgo: 7, itemIndices: [[5, 2], [2, 1]] },
  { orderId: 'ORD-2025', customerId: 'CUST-1010', status: 'processing', daysAgo: 6, itemIndices: [[7, 1]] },
  { orderId: 'ORD-2026', customerId: 'CUST-1012', status: 'pending', daysAgo: 5, itemIndices: [[0, 2]] },
  { orderId: 'ORD-2027', customerId: 'CUST-1015', status: 'completed', daysAgo: 4, itemIndices: [[3, 1], [4, 1]] },
  { orderId: 'ORD-2028', customerId: 'CUST-1016', status: 'cancelled', daysAgo: 3, itemIndices: [[1, 1]] },
  { orderId: 'ORD-2029', customerId: 'CUST-1019', status: 'pending', daysAgo: 2, itemIndices: [[5, 2]] },
  { orderId: 'ORD-2030', customerId: 'CUST-1020', status: 'processing', daysAgo: 1, itemIndices: [[6, 1], [0, 1]] },
];

const PAYMENT_SPECS = [
  // Initial payments across the 30 orders (with realistic failures, pending, and successes)
  { transactionId: 'TXN-3001', orderId: 'ORD-2001', status: 'successful', paymentMethod: 'UPI', bankName: 'HDFC Bank', failureReason: null, daysAgo: 29, hour: 1 },
  { transactionId: 'TXN-3002', orderId: 'ORD-2002', status: 'failed', paymentMethod: 'net_banking', bankName: 'State Bank of India', failureReason: 'Bank gateway timeout', daysAgo: 28, hour: 1 },
  { transactionId: 'TXN-3003', orderId: 'ORD-2002', status: 'successful', paymentMethod: 'UPI', bankName: 'ICICI Bank', failureReason: null, daysAgo: 28, hour: 3 },
  { transactionId: 'TXN-3004', orderId: 'ORD-2003', status: 'successful', paymentMethod: 'card', bankName: 'Axis Bank', failureReason: null, daysAgo: 27, hour: 2 },
  { transactionId: 'TXN-3005', orderId: 'ORD-2004', status: 'pending', paymentMethod: 'net_banking', bankName: 'State Bank of India', failureReason: null, daysAgo: 26, hour: 1 },
  { transactionId: 'TXN-3006', orderId: 'ORD-2005', status: 'failed', paymentMethod: 'card', bankName: 'HDFC Bank', failureReason: '3DS authentication failed', daysAgo: 25, hour: 1 },
  { transactionId: 'TXN-3007', orderId: 'ORD-2005', status: 'successful', paymentMethod: 'card', bankName: 'HDFC Bank', failureReason: null, daysAgo: 25, hour: 2 },
  { transactionId: 'TXN-3008', orderId: 'ORD-2006', status: 'failed', paymentMethod: 'UPI', bankName: 'Kotak Mahindra Bank', failureReason: 'UPI PIN verification failed', daysAgo: 24, hour: 1 },
  { transactionId: 'TXN-3009', orderId: 'ORD-2007', status: 'successful', paymentMethod: 'net_banking', bankName: 'ICICI Bank', failureReason: null, daysAgo: 23, hour: 2 },
  { transactionId: 'TXN-3010', orderId: 'ORD-2008', status: 'failed', paymentMethod: 'UPI', bankName: 'State Bank of India', failureReason: 'Beneficiary bank offline', daysAgo: 22, hour: 1 },
  { transactionId: 'TXN-3011', orderId: 'ORD-2008', status: 'pending', paymentMethod: 'UPI', bankName: 'State Bank of India', failureReason: null, daysAgo: 22, hour: 4 },
  { transactionId: 'TXN-3012', orderId: 'ORD-2009', status: 'successful', paymentMethod: 'wallet', bankName: null, failureReason: null, daysAgo: 21, hour: 1 },
  { transactionId: 'TXN-3013', orderId: 'ORD-2010', status: 'pending', paymentMethod: 'net_banking', bankName: 'Axis Bank', failureReason: null, daysAgo: 20, hour: 2 },
  { transactionId: 'TXN-3014', orderId: 'ORD-2011', status: 'failed', paymentMethod: 'card', bankName: 'Yes Bank', failureReason: 'Issuer bank declined', daysAgo: 19, hour: 1 },
  { transactionId: 'TXN-3015', orderId: 'ORD-2011', status: 'successful', paymentMethod: 'UPI', bankName: 'HDFC Bank', failureReason: null, daysAgo: 19, hour: 2 },
  { transactionId: 'TXN-3016', orderId: 'ORD-2012', status: 'successful', paymentMethod: 'card', bankName: 'ICICI Bank', failureReason: null, daysAgo: 18, hour: 1 },
  { transactionId: 'TXN-3017', orderId: 'ORD-2013', status: 'failed', paymentMethod: 'wallet', bankName: null, failureReason: 'Insufficient funds', daysAgo: 17, hour: 1 },
  { transactionId: 'TXN-3018', orderId: 'ORD-2013', status: 'pending', paymentMethod: 'UPI', bankName: 'Kotak Mahindra Bank', failureReason: null, daysAgo: 17, hour: 3 },
  { transactionId: 'TXN-3019', orderId: 'ORD-2014', status: 'successful', paymentMethod: 'UPI', bankName: 'Axis Bank', failureReason: null, daysAgo: 16, hour: 2 },
  { transactionId: 'TXN-3020', orderId: 'ORD-2015', status: 'failed', paymentMethod: 'net_banking', bankName: 'State Bank of India', failureReason: 'Bank gateway timeout', daysAgo: 15, hour: 1 },
  { transactionId: 'TXN-3021', orderId: 'ORD-2015', status: 'failed', paymentMethod: 'card', bankName: 'State Bank of India', failureReason: 'Daily transaction limit exceeded', daysAgo: 15, hour: 2 },
  { transactionId: 'TXN-3022', orderId: 'ORD-2016', status: 'successful', paymentMethod: 'UPI', bankName: 'HDFC Bank', failureReason: null, daysAgo: 14, hour: 1 },
  { transactionId: 'TXN-3023', orderId: 'ORD-2017', status: 'pending', paymentMethod: 'wallet', bankName: 'HDFC Bank', failureReason: null, daysAgo: 13, hour: 2 },
  { transactionId: 'TXN-3024', orderId: 'ORD-2018', status: 'failed', paymentMethod: 'net_banking', bankName: 'ICICI Bank', failureReason: 'Session expired at bank portal', daysAgo: 12, hour: 1 },
  { transactionId: 'TXN-3025', orderId: 'ORD-2018', status: 'successful', paymentMethod: 'net_banking', bankName: 'ICICI Bank', failureReason: null, daysAgo: 12, hour: 2 },
  { transactionId: 'TXN-3026', orderId: 'ORD-2019', status: 'successful', paymentMethod: 'card', bankName: 'Kotak Mahindra Bank', failureReason: null, daysAgo: 11, hour: 1 },
  { transactionId: 'TXN-3027', orderId: 'ORD-2020', status: 'failed', paymentMethod: 'UPI', bankName: 'Yes Bank', failureReason: 'Beneficiary bank offline', daysAgo: 10, hour: 1 },
  { transactionId: 'TXN-3028', orderId: 'ORD-2021', status: 'successful', paymentMethod: 'net_banking', bankName: 'HDFC Bank', failureReason: null, daysAgo: 9, hour: 2 },
  { transactionId: 'TXN-3029', orderId: 'ORD-2022', status: 'failed', paymentMethod: 'UPI', bankName: 'State Bank of India', failureReason: 'Bank gateway timeout', daysAgo: 8, hour: 1 },
  { transactionId: 'TXN-3030', orderId: 'ORD-2022', status: 'pending', paymentMethod: 'card', bankName: 'Axis Bank', failureReason: null, daysAgo: 8, hour: 3 },
  { transactionId: 'TXN-3031', orderId: 'ORD-2023', status: 'failed', paymentMethod: 'card', bankName: 'HDFC Bank', failureReason: 'Account suspended by risk policy', daysAgo: 8, hour: 2 },
  { transactionId: 'TXN-3032', orderId: 'ORD-2024', status: 'successful', paymentMethod: 'UPI', bankName: 'ICICI Bank', failureReason: null, daysAgo: 7, hour: 1 },
  { transactionId: 'TXN-3033', orderId: 'ORD-2025', status: 'successful', paymentMethod: 'wallet', bankName: null, failureReason: null, daysAgo: 6, hour: 1 },
  { transactionId: 'TXN-3034', orderId: 'ORD-2026', status: 'failed', paymentMethod: 'UPI', bankName: 'State Bank of India', failureReason: 'UPI PIN verification failed', daysAgo: 5, hour: 1 },
  { transactionId: 'TXN-3035', orderId: 'ORD-2027', status: 'successful', paymentMethod: 'card', bankName: 'Axis Bank', failureReason: null, daysAgo: 4, hour: 1 },
  { transactionId: 'TXN-3036', orderId: 'ORD-2028', status: 'failed', paymentMethod: 'net_banking', bankName: 'Yes Bank', failureReason: 'Issuer bank declined', daysAgo: 3, hour: 1 },
  { transactionId: 'TXN-3037', orderId: 'ORD-2029', status: 'pending', paymentMethod: 'UPI', bankName: 'Kotak Mahindra Bank', failureReason: null, daysAgo: 2, hour: 1 },
  { transactionId: 'TXN-3038', orderId: 'ORD-2030', status: 'failed', paymentMethod: 'net_banking', bankName: 'State Bank of India', failureReason: 'Bank gateway timeout', daysAgo: 1, hour: 1 },
  { transactionId: 'TXN-3039', orderId: 'ORD-2030', status: 'pending', paymentMethod: 'UPI', bankName: 'HDFC Bank', failureReason: null, daysAgo: 1, hour: 2 },
  // Additional multi-transaction records for existing customers & orders (total = 50 payments)
  { transactionId: 'TXN-3040', orderId: 'ORD-2001', status: 'failed', paymentMethod: 'card', bankName: 'HDFC Bank', failureReason: '3DS authentication failed', daysAgo: 29, hour: 0 },
  { transactionId: 'TXN-3041', orderId: 'ORD-2003', status: 'failed', paymentMethod: 'UPI', bankName: 'Axis Bank', failureReason: 'Insufficient funds', daysAgo: 27, hour: 0 },
  { transactionId: 'TXN-3042', orderId: 'ORD-2007', status: 'failed', paymentMethod: 'net_banking', bankName: 'State Bank of India', failureReason: 'Bank gateway timeout', daysAgo: 23, hour: 0 },
  { transactionId: 'TXN-3043', orderId: 'ORD-2009', status: 'successful', paymentMethod: 'UPI', bankName: 'Kotak Mahindra Bank', failureReason: null, daysAgo: 21, hour: 3 },
  { transactionId: 'TXN-3044', orderId: 'ORD-2012', status: 'failed', paymentMethod: 'wallet', bankName: null, failureReason: 'Daily transaction limit exceeded', daysAgo: 18, hour: 0 },
  { transactionId: 'TXN-3045', orderId: 'ORD-2014', status: 'successful', paymentMethod: 'card', bankName: 'Axis Bank', failureReason: null, daysAgo: 16, hour: 4 },
  { transactionId: 'TXN-3046', orderId: 'ORD-2016', status: 'successful', paymentMethod: 'net_banking', bankName: 'HDFC Bank', failureReason: null, daysAgo: 14, hour: 3 },
  { transactionId: 'TXN-3047', orderId: 'ORD-2019', status: 'successful', paymentMethod: 'UPI', bankName: 'Kotak Mahindra Bank', failureReason: null, daysAgo: 11, hour: 3 },
  { transactionId: 'TXN-3048', orderId: 'ORD-2021', status: 'failed', paymentMethod: 'UPI', bankName: 'State Bank of India', failureReason: 'Beneficiary bank offline', daysAgo: 9, hour: 0 },
  { transactionId: 'TXN-3049', orderId: 'ORD-2024', status: 'successful', paymentMethod: 'wallet', bankName: 'ICICI Bank', failureReason: null, daysAgo: 7, hour: 3 },
  { transactionId: 'TXN-3050', orderId: 'ORD-2027', status: 'successful', paymentMethod: 'UPI', bankName: 'Axis Bank', failureReason: null, daysAgo: 4, hour: 3 },
];

function buildOrderPayload(spec, customerMap) {
  const customerDoc = customerMap.get(spec.customerId);
  if (!customerDoc) {
    throw new Error(`Unknown customerId in order seed: ${spec.customerId}`);
  }

  const items = spec.itemIndices.map(([catalogIdx, quantity]) => {
    const product = PRODUCT_CATALOG[catalogIdx];
    return {
      productName: product.productName,
      quantity,
      unitPrice: product.unitPrice,
    };
  });

  const totalAmount = items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);

  return {
    orderId: spec.orderId,
    customer: customerDoc._id,
    items,
    totalAmount,
    status: spec.status,
    createdAt: daysAgo(spec.daysAgo),
  };
}

function buildPaymentPayload(spec, orderMap) {
  const orderDoc = orderMap.get(spec.orderId);
  if (!orderDoc) {
    throw new Error(`Unknown orderId in payment seed: ${spec.orderId}`);
  }

  return {
    transactionId: spec.transactionId,
    customer: orderDoc.customer,
    order: orderDoc._id,
    amount: orderDoc.totalAmount,
    currency: 'INR',
    status: spec.status,
    paymentMethod: spec.paymentMethod,
    bankName: spec.bankName,
    failureReason: spec.failureReason,
    transactionDate: daysAgo(spec.daysAgo, spec.hour),
  };
}

async function upsertMany(Model, items, keyField) {
  await Promise.all(
    items.map((item) =>
      Model.findOneAndUpdate(
        { [keyField]: item[keyField] },
        { $set: item },
        { upsert: true, runValidators: true, setDefaultsOnInsert: true }
      )
    )
  );
}

async function seedDatabase({ reset = false } = {}) {
  await connectDB();

  await Promise.all([Customer.syncIndexes(), Order.syncIndexes(), Payment.syncIndexes()]);

  if (reset) {
    await Payment.deleteMany({});
    await Order.deleteMany({});
    await Customer.deleteMany({});
    console.log('Existing collections cleared (--reset).');
  }

  // 1. Upsert 20 customers without creating duplicates on repeated runs
  await upsertMany(Customer, CUSTOMERS_SEED, 'customerId');

  const customers = await Customer.find({
    customerId: { $in: CUSTOMERS_SEED.map((c) => c.customerId) },
  }).lean();
  const customerMap = new Map(customers.map((c) => [c.customerId, c]));

  // 2. Upsert 30 orders referencing actual Customer documents
  const orderPayloads = ORDER_SPECS.map((spec) => buildOrderPayload(spec, customerMap));
  await upsertMany(Order, orderPayloads, 'orderId');

  const orders = await Order.find({
    orderId: { $in: ORDER_SPECS.map((o) => o.orderId) },
  }).lean();
  const orderMap = new Map(orders.map((o) => [o.orderId, o]));

  // 3. Upsert 50 payments referencing actual Order and Customer documents
  const paymentPayloads = PAYMENT_SPECS.map((spec) => buildPaymentPayload(spec, orderMap));
  await upsertMany(Payment, paymentPayloads, 'transactionId');

  const [customerCount, orderCount, paymentCount] = await Promise.all([
    Customer.countDocuments(),
    Order.countDocuments(),
    Payment.countDocuments(),
  ]);

  console.log('Seed completed successfully:');
  console.log(`- Customers: ${customerCount}`);
  console.log(`- Orders:    ${orderCount}`);
  console.log(`- Payments:  ${paymentCount}`);
}

const isReset = process.argv.includes('--reset');

seedDatabase({ reset: isReset })
  .then(async () => {
    await disconnectDB();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error('Seed failed:', error.message);
    await disconnectDB();
    process.exit(1);
  });
