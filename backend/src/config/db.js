import mongoose from 'mongoose';

const DB_NAME = 'intentflow_company';

mongoose.connection.on('error', (error) => {
  console.error('MongoDB connection error:', error.message);
});

mongoose.connection.on('disconnected', () => {
  console.warn('MongoDB disconnected.');
});

/**
 * Connect to MongoDB Atlas using MONGODB_URI from the environment.
 * Exits or throws if the connection cannot be established.
 */
export async function connectDB() {
  const mongoUri = process.env.MONGODB_URI;

  if (!mongoUri || !mongoUri.trim()) {
    throw new Error('MONGODB_URI is not defined in environment variables.');
  }

  const connection = await mongoose.connect(mongoUri, {
    dbName: DB_NAME,
    serverSelectionTimeoutMS: 10000,
  });

  console.log(`MongoDB connected: database "${connection.connection.name}"`);
  return connection;
}

/**
 * Gracefully close the active MongoDB connection.
 */
export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
