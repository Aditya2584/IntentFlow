# IntentFlow

IntentFlow is an intent-driven workflow automation web application built for **SNH'26 — Problem Statement 5 (WebIntentOS)**.

## Technology Stack

- **Backend:** Node.js, Express.js (ES Modules), Mongoose (MongoDB Atlas), Google Gen AI SDK (`@google/genai`), Zod, dotenv, cors, nodemon
- **Chrome Extension (Side Panel):** Chrome Extension Manifest V3 (`sidePanel`, `storage`), React, Tailwind CSS, Vite
- **Frontend:** Reserved under `frontend/`

## Project Structure

```text
IntentFlow/
├── backend/
│   ├── src/
│   │   ├── config/
│   │   │   ├── db.js
│   │   │   ├── dev-auth.js
│   │   │   ├── env.js
│   │   │   └── gemini.js
│   │   ├── controllers/
│   │   │   ├── approval.controller.js
│   │   │   ├── customer.controller.js
│   │   │   ├── health.controller.js
│   │   │   ├── intent.controller.js
│   │   │   ├── order.controller.js
│   │   │   ├── payment.controller.js
│   │   │   └── workflow.controller.js
│   │   ├── models/
│   │   │   ├── ApprovalRequest.js
│   │   │   ├── AuditLog.js
│   │   │   ├── Customer.js
│   │   │   ├── Order.js
│   │   │   ├── Payment.js
│   │   │   └── Workflow.js
│   │   ├── routes/
│   │   │   ├── approval.routes.js
│   │   │   ├── customer.routes.js
│   │   │   ├── health.routes.js
│   │   │   ├── intent.routes.js
│   │   │   ├── order.routes.js
│   │   │   ├── payment.routes.js
│   │   │   └── workflow.routes.js
│   │   ├── middleware/
│   │   │   ├── auth.middleware.js
│   │   │   └── error.middleware.js
│   │   ├── services/
│   │   │   ├── approval/
│   │   │   │   ├── approval-policy.js
│   │   │   │   ├── approval.schema.js
│   │   │   │   ├── approval.service.js
│   │   │   │   └── approval.validator.js
│   │   │   ├── audit/
│   │   │   │   └── audit.service.js
│   │   │   ├── authorization/
│   │   │   │   ├── permission-policy.js
│   │   │   │   ├── permission.schema.js
│   │   │   │   ├── permission.service.js
│   │   │   │   └── permission.validator.js
│   │   │   ├── browser/
│   │   │   │   ├── browser-context.schema.js
│   │   │   │   └── browser-context.validator.js
│   │   │   ├── intent/
│   │   │   │   ├── ambiguity.service.js
│   │   │   │   ├── intent.prompt.js
│   │   │   │   ├── intent.schema.js
│   │   │   │   ├── intent.service.js
│   │   │   │   ├── intent.validator.js
│   │   │   │   └── semantic.validator.js
│   │   │   ├── planner/
│   │   │   │   ├── action-plan.schema.js
│   │   │   │   ├── action-plan.validator.js
│   │   │   │   ├── action-planner.service.js
│   │   │   │   └── query-planner.service.js
│   │   │   ├── risk/
│   │   │   │   ├── risk-assessment.service.js
│   │   │   │   ├── risk-policy.js
│   │   │   │   ├── risk.schema.js
│   │   │   │   └── risk.validator.js
│   │   │   ├── schema/
│   │   │   │   └── schema-registry.js
│   │   │   ├── workflow/
│   │   │   │   ├── tool-registry.js
│   │   │   │   ├── workflow-builder.service.js
│   │   │   │   ├── workflow.schema.js
│   │   │   │   └── workflow.validator.js
│   │   │   └── integrations/
│   │   ├── utils/
│   │   │   └── pagination.js
│   │   └── app.js
│   ├── tests/
│   │   ├── action-planner.test.js
│   │   ├── milestone12-evaluation.test.js
│   │   ├── milestone12-reliability.test.js
│   │   ├── milestone13-browser-context.test.js
│   │   ├── permission-approval.test.js
│   │   ├── risk-assessment.test.js
│   │   ├── unified-browser-architecture.test.js
│   │   └── workflow-builder.test.js
│   ├── .env.example
│   ├── package.json
│   ├── seed.js
│   └── server.js
├── extension/
│   ├── public/
│   │   ├── icons/
│   │   │   ├── icon16.png
│   │   │   ├── icon48.png
│   │   │   └── icon128.png
│   │   ├── background.js
│   │   └── manifest.json
│   ├── src/
│   │   ├── components/
│   │   │   ├── BrowserContextBar.jsx
│   │   │   ├── CommandComposer.jsx
│   │   │   ├── HeaderBar.jsx
│   │   │   ├── ResponsePanel.jsx
│   │   │   └── SettingsDrawer.jsx
│   │   ├── services/
│   │   │   ├── apiClient.js
│   │   │   ├── browserContext.js
│   │   │   └── storage.js
│   │   ├── App.jsx
│   │   ├── constants.js
│   │   ├── index.css
│   │   └── main.jsx
│   ├── tests/
│   │   └── extension.test.js
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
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

## Running & Loading the Chrome Extension

1. Install dependencies, run tests, and build the Manifest V3 bundle:

   ```bash
   cd extension
   npm install
   npm test
   npm run build
   ```

2. Open Google Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select `extension/dist`.
5. Click the **IntentFlow** toolbar icon to open the Chrome Side Panel.
6. Ensure the backend server is running (`cd backend && npm run dev`) so the header badge transitions to **Connected**. Use the settings icon in the side panel header to customize the backend base URL (`http://localhost:5000` by default) or switch local development identities (`Authorization: Bearer dev:<id>`).
