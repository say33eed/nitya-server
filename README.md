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
- **Admin workspace:** Dynamic marketplace statistics, all-user management, role changes, account blocking, manager activation and deactivation, payment transaction filtering and profile management.
- **Authentication:** Better Auth, email/password and Google sign-in, password recovery, session-bound JWTs and role-based authorization.
- **User experience:** Responsive layouts, light and dark themes, consistent product cards, charts, loading indicators, skeletons, contextual empty states and custom error pages.

## Roles and permissions

| Role          | Permissions                                                                                                                |
| ------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Customer      | Manage own cart, checkout, order history and profile                                                                       |
| Store manager | Manage assigned store inventory, orders and analytics after approval                                                       |
| Admin         | View marketplace analytics, all users and payments; change non-admin roles, block or unblock accounts and approve managers |

Existing administrator accounts are protected from modification through the dashboard. Products and cart items support create, read, update and delete operations with server-side ownership checks.

## Authentication and token storage

Better Auth handles email/password and Google authentication and database-backed sessions. The Express server issues a session-bound HS256 JWT with a 15-minute lifetime, using `jose` and a signing key derived from `BETTER_AUTH_SECRET`. The `nitya_access` cookie is HttpOnly, SameSite=Lax and Secure in production. HttpOnly prevents ordinary browser JavaScript from reading the cookie; it is not stored in localStorage. The same-origin Next.js proxy can exchange an authenticated session for an access token when the cookie is absent. Protected business APIs verify the JWT signature, issuer, audience, expiry and session identity, then check current account status and role. Expired or invalid cookies that remain present may require signing in again. Auth endpoints and gateway callbacks use their own authentication or verification mechanisms.

## Design decision and business rules

A same-origin API proxy keeps browser authentication on the frontend origin while the Express API is deployed separately. Session-bound JWTs retain immediate session revocation and fresh permissions instead of trusting stale role claims. Checkout calculates prices on the server, reserves stock using MongoDB transactions and validates SSLCommerz payments on the server before confirming online payment. Store managers are restricted to their assigned store.

## Demo access

Admin login: dedicated demo credentials are supplied privately to the reviewer with the submission. Use the login page on the live website. No real payment is needed; online checkout uses SSLCommerz sandbox mode.

## Architecture

The Next.js client communicates with the Express API through a same-origin proxy. MongoDB stores application data and supports aggregation-based dashboard analytics. Authentication and authorization are enforced on the server. Cloudinary hosts product images, Gmail API supports password recovery, and Gemini requests are handled by the backend. Secrets are configured through environment variables rather than exposed to browsers.

## Server npm packages

| Package                                                 | Purpose                              |
| ------------------------------------------------------- | ------------------------------------ |
| `express`                                               | HTTP API and middleware              |
| `mongodb`                                               | Database driver and aggregation      |
| `better-auth`                                           | Authentication and sessions          |
| `jose`                                                  | JWT signing and verification         |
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
