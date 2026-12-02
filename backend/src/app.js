import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import healthRoutes from './routes/health.routes.js';
import customerRoutes from './routes/customer.routes.js';
import orderRoutes from './routes/order.routes.js';
import paymentRoutes from './routes/payment.routes.js';
import intentRoutes from './routes/intent.routes.js';
import approvalRoutes from './routes/approval.routes.js';
import { notFoundHandler, errorHandler } from './middleware/error.middleware.js';

const app = express();

app.use(
  cors({
    origin: env.frontendUrl,
    credentials: true,
  })
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use('/api', healthRoutes);
app.use('/api', customerRoutes);
app.use('/api', orderRoutes);
app.use('/api', paymentRoutes);
app.use('/api', intentRoutes);
app.use('/api', approvalRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
