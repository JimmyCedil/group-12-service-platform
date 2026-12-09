# Group 12 Service Platform

A service business management app for organizing customers, jobs, technicians,
invoices, and payments.

## Current Progress

The backend uses TypeScript, Express, Kysely, and PostgreSQL. The app includes
an owner/employee login screen and a small role-aware workspace, served from
`public/` at the same origin as the API. No separate frontend build is needed.

- Sign in, restore your session on refresh, and sign out.
- Owners can access customer records, all jobs, and assignment management APIs.
- Employees can view and update progress only on their assigned jobs.
- Employee accounts use the existing database role `technician`; the UI calls
  this role “Employee.” Inactive technicians cannot sign in or use an old session.
- Jobs are now stored in PostgreSQL so permissions use real assignment records.
- Owners can create and reschedule jobs; assigned employees see the saved
  schedule in their job list and details.
- Owners can add customers and view the customer directory from the workspace;
  customer access remains owner-only.
- Business owners can sign up for a private workspace and invite employees.
- Photo uploads, password reset, and invoice UI are not implemented.
- Owners can create administrator logins and manage employee accounts from the
  Team page. Administrators can create and deactivate employee accounts only;
  they cannot access owner-only business data. Deactivated employee accounts
  cannot sign in, and their job history is preserved.

## Tools

- Node.js 24
- TypeScript
- Express
- Kysely and PostgreSQL
- Docker Desktop for local PostgreSQL
- dotenv
- Vitest and Supertest
- ESLint

## Setup

### Requirements

- Node.js 24 and npm
- Git
- Docker Desktop

### 1. Download the project

```bash
git clone https://github.com/JimmyCedil/group-12-service-platform.git
cd group-12-service-platform
```

### 2. Install dependencies

```bash
npm ci
```

### 3. Set up environment variables

Copy the example configuration:

```bash
cp .env.example .env
```

The local configuration should contain:

```dotenv
PORT=3000
DATABASE_URL=postgres://service_platform:local_dev_password@localhost:5433/service_platform
```

These credentials are for local development only. Do not commit `.env`.

### 4. Start PostgreSQL

Open Docker Desktop and wait for its engine to start. Then run:

```bash
docker compose up -d
```

Check the database status:

```bash
docker compose ps
```

Wait until the database shows `healthy`. PostgreSQL uses port 5433
on your computer.

### 5. Create the database tables

```bash
npm run db:migrate
```

On the first run, a successful migration reports:

```text
001_initial_schema: Success
002_sessions: Success
003_job_instructions: Success
004_administrator_role: Success
```

### 6. Start the development server

```bash
npm run dev
```

Open http://localhost:3000/health in your browser. You should see:

```json
{
  "status": "ok",
  "message": "Service platform API is running"
}
```

Press Control + C in the terminal to stop the app.

### 7. Run the checks

Keep PostgreSQL running, then run:

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

The database tests create and remove temporary schemas without
clearing the app's tables.

### Stop the local database

```bash
docker compose stop
```

Start it again with `docker compose up -d`. Database data is preserved
in a Docker volume.

## Health Check

- **Method:** `GET`
- **Endpoint:** `/health`
- **Success response:** `200 OK`

Returns a JSON message indicating that the API is running.

## Business sign-up and employee invitations

Choose **Sign up as a business owner** on the login page. New businesses start
with an empty workspace. Owners can add a customer and a service before
scheduling their first job. Customers do not need a login.

Choose **Invite employee** in the owner dashboard, enter the employee email,
and share the generated link privately. The link expires after 48 hours and
works once, using the email entered by the owner. Employees choose their own
passwords and see only their assigned jobs. CrewLink does not send invitation
emails or verify business-owner email addresses.

Migration 004 keeps existing accounts and records together in the original
CrewLink workspace. Back up the hosted database before first deployment of this
migration. Startup applies it automatically. A database backup is required to
reverse it.

## Login and permissions (issue #4)

After starting PostgreSQL, apply migrations and create development accounts:

```bash
npm run db:migrate
```

Add `DEV_ACCOUNT_PASSWORD` (at least 12 characters) to your local `.env`, then run:

```bash
npm run db:seed:accounts
npm run dev
```

Open http://localhost:3000 and sign in as `owner@crewlink.test` or
`employee@crewlink.test`, using your chosen `DEV_ACCOUNT_PASSWORD`.
The seed runs in a transaction, never resets existing accounts, and refuses
production mode. There are no hardcoded default passwords. An employee must
have a linked, active technician record. No public sign-up endpoint is exposed.
Owners can create administrator logins from the Team page; administrators can
then sign in through the same login screen and manage employee accounts. Share
initial passwords securely. Deactivation revokes active sessions without
deleting the employee's job history.

The workspace uses HTML/CSS/JavaScript because this repository has no frontend
framework yet. It follows the navy/teal CrewLink reference, supports mobile
layouts, and can be replaced by a React frontend using the same API contract.

### API contract

All write requests require `Content-Type: application/json` (including logout).
Use the same origin as the frontend; cross-site writes are rejected. Browser
requests automatically include the HTTP-only session cookie; do not store
passwords or session tokens in localStorage. For a separate frontend during
future development, proxy API requests through its dev server rather than
opening cross-origin credential access.

| Method | Endpoint                | Access and purpose                                                                                    |
| ------ | ----------------------- | ----------------------------------------------------------------------------------------------------- |
| POST   | `/auth/login`           | `{ "email": "...", "password": "..." }`; returns `{ user: { user_id, email, role } }`                 |
| GET    | `/auth/me`              | Current user, same response shape; 401 if signed out/expired                                          |
| POST   | `/auth/logout`          | Send `{}`; revokes the session and clears the cookie; 204                                             |
| GET    | `/customers`            | Owner only; customer directory                                                                        |
| GET    | `/customers/:id`        | Owner only; retrieves a specific customer by ID                                                       |
| POST   | `/customers`            | Owner only; creates a customer                                                                        |
| GET    | `/jobs`                 | Owners: all jobs. Employees: assigned jobs only                                                       |
| GET    | `/jobs/:id`             | Same access rules; inaccessible jobs return 404                                                       |
| POST   | `/jobs`                 | Owner only; creates a persistent scheduled job                                                         |
| PATCH  | `/jobs/:id`             | Owner: `{ "scheduled_at": "<ISO timestamp>" }` to reschedule. Status updates: employees may start or complete assigned jobs; owners may also set `requested` or `scheduled`. |
| GET    | `/technicians`          | Owner only; technician IDs for assignments                                                            |
| GET    | `/jobs/:id/assignments` | Owner only; current assignments                                                                       |
| PUT    | `/jobs/:id/assignments` | Owner only; `{ "technician_ids": [1, 2] }` replaces the whole assignment set; `[]` clears it          |

Rescheduling requires a valid ISO date/time with `Z` or an explicit UTC offset.
Only one update field is accepted per PATCH request, so callers cannot alter
ownership, assignments, or account roles through that endpoint.

Customer creation requires non-empty string fields: `first_name`, `last_name`,
`email`, `phone`, `street`, `city`, `state`, `zip_code`; email must be valid.
Job creation requires positive integer `customer_id`, `service_id`, plus
non-empty `title` and `description`. The customer and active service must exist.
Job creation also requires a complete service address:
`service_street`, `service_city`, `service_state`, and `service_zip_code`.
Legacy mixed-case request names such as `customer_ID` remain accepted, but
responses now use the database's **snake_case** field names and lowercase job
statuses. Phone numbers and ZIP codes are strings to preserve formatting.

### Security and deployment

Sessions expire after eight hours and survive server restarts. Only a SHA-256
hash of each random session token is stored in PostgreSQL. Passwords use salted
scrypt hashes. Logout revokes the server-side session, and login rotates it.
Incorrect credentials use a generic error. Login attempts are limited to ten
per IP in fifteen minutes, per application process; multi-instance deployments
need a shared rate limiter. Behind a proxy, configure trusted proxy handling
before relying on per-client IP throttling.

Production requires HTTPS, `NODE_ENV=production` (Secure cookies), and
`APP_ORIGIN` set to the public origin, for example `https://crewlink.example`.
Expired sessions are cleaned up on successful login. Password reset is not implemented.

### Verification

With a local PostgreSQL `DATABASE_URL` set, run:

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

Tests create isolated schemas and remove them afterward. They cover login,
logout/revocation, expired/forged sessions, role changes, inactive employees,
owner-only customers and assignments, job-ID guessing, disallowed update fields,
CSRF protections, rate limiting, and persistent jobs/customers.

Manual demo: sign in as owner, sign out, then sign in as employee. The employee
sees only My Jobs and no Customers navigation. Seeded employees initially have
no assigned jobs; assign a database job through the owner-only assignment API
before demonstrating status updates. No sample dashboard counts are fabricated.

## Commands

| Command              | Purpose                                |
| -------------------- | -------------------------------------- |
| `npm run dev`        | Run the server with automatic restarts |
| `npm run db:migrate` | Apply pending database migrations      |
| `npm run typecheck`  | Check TypeScript types                 |
| `npm run lint`       | Check coding issues                    |
| `npm test`           | Run automated tests                    |
| `npm run build`      | Compile TypeScript into `dist`         |
| `npm start`          | Run the compiled server after building |

## Project Structure

- `src/app.ts`: Express app factory, health endpoint, and route registration
- `src/server.ts`: Database migration and server startup
- `public/`: Login and role-aware workspace frontend
- `src/auth/`: Password hashing, sessions, and permission middleware
- `src/routes/`: Jobs and customer API routes
- `src/db/`: PostgreSQL connection, database types, and Kysely migrations
- `src/tests/`: Automated API and database tests
- `docs/architecture/`: ERD and design documents



## Owner job scheduling (issue #6)

Run `npm run db:migrate` before starting the updated app. Migration 003 adds optional job instructions without changing existing records.

Sign in as an owner, open Jobs, and choose **Create job**. Select an existing customer and active service, enter the title, description, date, time and complete address, then save. The customer address is filled automatically and can be changed for this job. Instructions are optional. The form shows the browser time zone; dates are sent with an explicit UTC offset and stored as timestamps. Saved jobs start as `scheduled` and their details appear immediately. Click a job title to reopen its details, then choose **Reschedule job** to edit its date and time. The saved schedule appears in owner and assigned employee job lists and details, including after reload.

Customers and active services must already exist in the database. Service administration and employee assignment UI are outside issue #6. Scheduling alone does not assign employees; their existing assignment permissions still apply.

`POST /jobs` requires customer_id, service_id, title, description, scheduled_at (ISO timestamp with Z or an offset), service_street, service_city, service_state and service_zip_code. It accepts optional instructions. `PATCH /jobs/:id` accepts `{ "scheduled_at": "<ISO timestamp>" }` for owner-only rescheduling. `GET /services` lists active service choices for owners.

This feature branch depends on PR #36. Merge that PR first, then retarget this feature PR to main.
