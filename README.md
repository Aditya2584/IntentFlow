# IntentFlow

IntentFlow is an intent-driven workflow automation web application built for **SNH'26 — Problem Statement 5 (WebIntentOS)**.

## Technology Stack

- **Backend:** Node.js, Express.js (ES Modules), Mongoose (MongoDB Atlas), Google Gen AI SDK (`@google/genai`), Zod, dotenv, cors, nodemon
- **Frontend:** Planned under `frontend/`

## Project Structure

```text
IntentFlow/
├── backend/
│   ├── src/
│   │   ├── config/
│   │   │   ├── db.js
│   │   │   ├── env.js
│   │   │   └── gemini.js
│   │   ├── controllers/
│   │   │   ├── customer.controller.js
│   │   │   ├── health.controller.js
│   │   │   ├── intent.controller.js
│   │   │   ├── order.controller.js
│   │   │   └── payment.controller.js
│   │   ├── models/
│   │   │   ├── Customer.js
│   │   │   ├── Order.js
│   │   │   └── Payment.js
│   │   ├── routes/
│   │   │   ├── customer.routes.js
│   │   │   ├── health.routes.js
│   │   │   ├── intent.routes.js
│   │   │   ├── order.routes.js
│   │   │   └── payment.routes.js
│   │   ├── middleware/
│   │   │   └── error.middleware.js
│   │   ├── services/
│   │   │   ├── intent/
│   │   │   │   ├── ambiguity.service.js
│   │   │   │   ├── intent.prompt.js
│   │   │   │   ├── intent.schema.js
│   │   │   │   ├── intent.service.js
│   │   │   │   ├── intent.validator.js
│   │   │   │   └── semantic.validator.js
│   │   │   ├── planner/
│   │   │   ├── risk/
│   │   │   ├── workflow/
│   │   │   └── integrations/
│   │   ├── utils/
│   │   │   └── pagination.js
│   │   └── app.js
│   ├── .env.example
│   ├── package.json
│   ├── seed.js
│   └── server.js
├── frontend/
├── .gitignore
└── README.md
```

## Database & Sample Data

- **Database:** MongoDB Atlas (`intentflow_company`)
- **Models:**
  - `Customer`: `customerId`, `name`, `email`, `accountStatus`, `createdAt`
  - `Order`: `orderId`, `customer` (ref `Customer`), `items`, `totalAmount`, `status`, `createdAt`
  - `Payment`: `transactionId`, `customer` (ref `Customer`), `order` (ref `Order`), `amount`, `currency`, `status`, `paymentMethod`, `bankName`, `failureReason`, `transactionDate`

### Seeding and Resetting the Sample Database

The seed script populates **20 customers**, **30 orders**, and **50 payments** using synthetic company data.

- **Seed / Update idempotently (safe to run repeatedly without creating duplicates):**

  ```bash
  cd backend
  npm run seed
  ```

- **Reset all three collections and reseed from scratch:**

  ```bash
  cd backend
  npm run seed:reset
  ```

## Running the Backend

1. Navigate to the backend directory and install dependencies:

   ```bash
   cd backend
   npm install
   ```

2. Create a `.env` file from `.env.example` and configure `MONGODB_URI`, `GEMINI_API_KEY`, and `GEMINI_MODEL`:

   ```bash
   cp .env.example .env
   ```

3. Seed the database:

   ```bash
   npm run seed
   ```

4. Start the backend in development mode:

   ```bash
   npm run dev
   ```

5. Available endpoints:
   - `GET /api/health`
   - `GET /api/customers?page=1&limit=10`
   - `GET /api/orders?page=1&limit=10`
   - `GET /api/payments?page=1&limit=10`
   - `POST /api/intent` (`{ "command": "..." }`)
