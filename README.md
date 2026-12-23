# nitya — Smart Grocery Marketplace

**Everyday needs, simplified.**

nitya is a full-stack grocery marketplace and delivery platform designed to make everyday shopping easier while giving store managers tools to manage inventory and orders, and administrators a clear view of marketplace operations.

## Live project

- Website: [nitya-client.vercel.app](https://nitya-client.vercel.app)
- API: [nitya-server-j0gx.onrender.com](https://nitya-server-j0gx.onrender.com)
- Client repository: [nitya-client](https://github.com/say33eed/nitya-client)
- Server repository: [nitya-server](https://github.com/say33eed/nitya-server)

## Key features

- **Marketplace:** Featured products, special offers, category browsing, advanced search, filtering, sorting, pagination and detailed product views.
- **Smart shopping:** Smart Basket recommendations and a catalogue-aware Google Gemini assistant for meal ideas, weekly shopping lists, alternatives and quantity guidance.
- **Customer workspace:** Live cart totals, delivery information, checkout, order tracking, cancellation and profile management.
- **Payments:** Cash on delivery and SSLCommerz sandbox checkout, with payment callbacks and transaction records.
- **Store manager workspace:** Store-scoped inventory, image uploads, product creation, editing and deletion, order management and sales analytics.
- **Admin workspace:** Dynamic marketplace statistics, manager activation and deactivation, payment transaction filtering and profile management.
- **Authentication:** Better Auth, email/password and Google sign-in, password recovery and role-based authorization.
- **User experience:** Responsive layouts, light and dark themes, consistent product cards, charts, loading indicators, skeletons, contextual empty states and custom error pages.

## Architecture

The Next.js client communicates with the Express API through a same-origin proxy. MongoDB stores application data and supports aggregation-based dashboard analytics. Authentication and authorization are enforced on the server. Cloudinary hosts product images, Gmail API supports password recovery, and Gemini requests are handled by the backend. Secrets are configured through environment variables rather than exposed to browsers.

## Server npm packages

| Package                                                 | Purpose                              |
| ------------------------------------------------------- | ------------------------------------ |
| `express`                                               | HTTP API and middleware              |
| `mongodb`                                               | Database driver and aggregation      |
| `better-auth`                                           | Authentication and sessions          |
| `zod`                                                   | Configuration and request validation |
| `typescript`, `@types/node`, `@types/express`           | Type checking                        |
| `eslint`, `@eslint/js`, `typescript-eslint`, `prettier` | Code quality and formatting          |
| `vitest`                                                | Testing tools                        |

## Local development

Requires Node.js 24.x, npm 11 or later and a MongoDB database.

```bash
git clone https://github.com/say33eed/nitya-server.git
cd nitya-server
npm ci
```

Create `.env` from `.env.example` and configure the relevant service credentials.

| Environment variables                                                                 | Purpose                                 |
| ------------------------------------------------------------------------------------- | --------------------------------------- |
| `HOST`, `PORT`                                                                        | Local server address (`127.0.0.1:4000`) |
| `MONGODB_URI`, `MONGODB_DB`                                                           | Database connection                     |
| `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`                                               | Authentication origin and secret        |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`                                            | Google sign-in                          |
| `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `GMAIL_SENDER_EMAIL` | Password recovery                       |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`                | Product image hosting                   |
| `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`                                    | Sandbox payment gateway                 |
| `GEMINI_API_KEY`, `GEMINI_MODEL`                                                      | Grocery assistant                       |

Set `BETTER_AUTH_URL=http://localhost:3000` for local development. Configure the Google OAuth callback at `/api/auth/callback/google` on the client origin. Never commit actual credentials.

```bash
npm run dev
```

```bash
npm run lint
npm run build
```

The server is deployed on Render. In production, configure `HOST=0.0.0.0`, the hosting environment's port, and `BETTER_AUTH_URL` with the deployed client origin. Payment integration uses sandbox credentials; no real payment is required for demonstration.
