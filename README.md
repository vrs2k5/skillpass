# SkillPass — Certificate Issuance and Verification Platform

> **Project status:** Academic working prototype. Core certificate issuance, approval, eligibility, certificate lifecycle and partner verification workflows have been implemented and tested. Some production-scale requirements and failure scenarios remain incomplete. See [Known Limitations](#15-known-limitations).

## 1. Project Overview

SkillPass is a digital certificate issuance and verification platform designed for the fictional Navodaya Skills Mission.

The platform manages the complete certificate lifecycle, from training-centre candidate submission and eligibility evaluation to multi-level approval, certificate issuance, public verification, cancellation and replacement.

The system is designed around the following requirements:

- Support multiple training centres and courses.
- Validate candidate submissions through CSV uploads.
- Apply versioned, data-driven course eligibility rules.
- Provide district-level and state-level approval workflows.
- Support quality review for large batches.
- Issue unique certificates to approved candidates.
- Allow candidates and third parties to verify certificates.
- Notify candidates about certificate issuance.
- Support partner integrations through authenticated APIs and webhooks.
- Maintain audit records for important administrative actions.

## 2. Main Workflow

1. A Centre Admin uploads candidate information through a CSV file.
2. The API validates the uploaded records.
3. Candidate eligibility is evaluated using the applicable version of the course rules.
4. District Officers review the submitted batch.
5. Two distinct district approvals are required before the batch advances.
6. Large batches can enter the Quality Review stage.
7. State Admin performs the final approval or rejection.
8. Approved eligible candidates receive certificates.
9. Candidates can request corrections to certificate information.
10. Public users and partner systems can verify certificate authenticity.
11. Cancelled and replaced certificates are reflected in verification results.

## 3. Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React, TypeScript, Vite |
| Backend | Node.js, Express, TypeScript |
| Database | PostgreSQL |
| ORM | Prisma |
| Database migrations | Prisma Migrate |
| Queue processing | BullMQ |
| Queue and rate-limit infrastructure | Redis |
| Validation | Zod |
| Authentication | JWT |
| Password hashing | bcrypt |
| Containerized infrastructure | Docker Compose |

## 4. System Architecture

The current prototype consists of a React frontend, an Express API, PostgreSQL, Redis and a separate background worker.

```mermaid
flowchart TD
    A[Centre Admin] --> B[React Frontend]
    C[District Officer] --> B
    D[State Admin] --> B
    E[Candidate] --> B
    F[Partner Systems] --> G[Partner Verification API]

    B --> H[Express API]
    G --> H

    H --> I[(PostgreSQL)]
    H --> J[(Redis)]

    I --> K[Transactional Outbox]
    K --> L[BullMQ Worker]

    L --> M[WhatsApp Provider]
    L --> N[SMS Fallback]
    L --> O[Partner Webhooks]

    P[Public User] --> Q[Public Verification Endpoint]
    Q --> H
```

### Component responsibilities

**Frontend**
- Provides the user interface for the application.
- Supports administrative and certificate verification workflows.

**Backend API**
- Handles authentication and authorization.
- Validates incoming requests.
- Manages candidate submissions, eligibility, approvals and certificate operations.
- Exposes public and partner verification endpoints.

**PostgreSQL**
- Stores users, candidates, courses, rules, batches, approvals, certificates and audit information.
- Enforces important data-integrity constraints.

**Redis and BullMQ**
- Support asynchronous background processing.
- Support partner rate limiting.

**Background Worker**
- Processes outbox events and asynchronous notification jobs.
- Integrates with notification providers and partner webhook receivers.

> The current `docker-compose.yaml` starts PostgreSQL and Redis. The API, worker and frontend are started separately during local development.

## 5. Implemented Features

### Authentication and Authorization
- JWT-based authentication.
- Password hashing.
- Role-based authorization.
- Resource and district checks in relevant approval workflows.

### Candidate Management and CSV Upload
- Centre Admin candidate CSV upload.
- File and candidate validation.
- Eligibility evaluation.
- Batch creation and tracking.
- Validation designed to prevent partial candidate imports.

### Course Rule Management
- State Admin can view course rule versions.
- State Admin can create new course rule versions.
- Rules contain pass-mark and attendance requirements.
- Historical rule versions are preserved for batch evaluation.

### Eligibility Override
- State Admin can override candidate ineligibility.
- A reason is mandatory.
- The override is recorded in the audit history.
- Workflow state restrictions prevent inappropriate overrides.

### Approval Workflow
- District Officer decisions.
- Two distinct district approvals.
- District ownership checks.
- Quality-review decision endpoint.
- State Admin final approval.
- Transactional checks to protect approval transitions.

### Certificate Management
- Certificate issuance following final approval.
- Unique certificate identifiers.
- Database-level protection against duplicate valid certificates for the same candidate and course.
- Certificate cancellation.
- Candidate correction request workflow.
- Certificate replacement.
- Public verification of certificate status.

### Partner Integration
- Partner API-key authentication.
- Bulk verification of up to 1,000 certificate numbers per request.
- Partner-specific rate limiting.
- HMAC webhook signature verification.
- Verification responses avoid exposing unnecessary internal candidate information.

### Background Processing and Notifications
- Transactional outbox pattern.
- BullMQ background worker.
- WhatsApp notification integration.
- SMS fallback mechanism.
- Asynchronous processing of supported events.

### Auditability
Important administrative actions are recorded, including eligibility overrides, approval decisions and certificate lifecycle operations.

## 6. Repository Structure

```text
skillpass/
├── apps/
│   ├── api/
│   │   ├── prisma/
│   │   │   ├── migrations/
│   │   │   ├── schema.prisma
│   │   │   └── seed.ts
│   │   ├── scripts/
│   │   ├── src/
│   │   │   ├── middleware/
│   │   │   ├── routes/
│   │   │   ├── workers/
│   │   │   ├── lib/
│   │   │   ├── server.ts
│   │   │   └── worker.ts
│   │   └── tests/
│   └── verification/
│       └── src/
├── docs/
│   └── API.md
├── docker-compose.yaml
├── package.json
├── package-lock.json
├── README.md
└── DEPLOYMENT.md
```

## 7. Prerequisites

Install the following before running the application:

- Node.js 22 or a compatible current LTS version.
- npm.
- Docker Desktop.
- Git.

Verify installation:

```powershell
node --version
npm --version
docker --version
docker compose version
```

## 8. Local Installation and Setup

### Step 1: Clone the repository

```powershell
git clone https://github.com/vrs2k5/skillpass.git
cd skillpass
```

### Step 2: Start PostgreSQL and Redis

```powershell
docker compose up -d postgres redis
```

Verify the containers:

```powershell
docker compose ps
```

Wait until both services report healthy.

### Step 3: Install dependencies

```powershell
npm install
```

### Step 4: Configure environment variables

Create the file `apps/api/.env`.

Example development configuration:

```env
DATABASE_URL="postgresql://skillpass:skillpass_dev@localhost:5432/skillpass?schema=public"
REDIS_HOST=localhost
REDIS_PORT=6379
JWT_SECRET=replace-with-a-long-random-secret
JWT_EXPIRES_IN=8h
PORT=3000
NODE_ENV=development
```

Important:
- Use a strong randomly generated JWT secret.
- Configure notification-provider credentials separately if required.
- Never commit `.env` files, passwords, private keys or partner API keys.
- Do not use development credentials in production.

### Step 5: Apply database migrations

```powershell
npm run db:deploy
```

### Step 6: Seed development data

```powershell
npm run db:seed
```

The seed script creates demonstration users, a district, a training centre, a course and an initial course rule.

## 9. Running the Application

Run each process in a separate PowerShell terminal.

### Terminal 1: Backend API

```powershell
npm run dev:api
```

The API normally runs at:

`http://localhost:3000`

### Terminal 2: Background Worker

```powershell
npm run worker
```

### Terminal 3: Frontend

```powershell
npm run dev:web
```

The frontend normally runs at:

`http://localhost:5173`

### Health Checks

API liveness:

```http
GET /health
```

API readiness:

```http
GET /health/ready
```

## 10. Development and Testing

Run the automated tests:

```powershell
npm test
```

Build the API and frontend:

```powershell
npm run build
```

The following checks were completed during development:

- Six automated tests passed.
- API TypeScript build passed.
- Frontend TypeScript and Vite production build passed.
- Candidate CSV upload and eligibility workflow tested.
- Eligibility override tested.
- Two district approvals tested.
- State-level batch approval tested.
- Certificate issuance tested.
- Public certificate verification tested.
- Certificate cancellation tested.
- Certificate correction and replacement tested.
- Partner bulk verification tested with 1,000 entries.
- Partner request with 1,001 entries rejected.
- Partner rate-limit test passed.
- Webhook HMAC signature verification tested.
- Background notification delivery tested.

These tests demonstrate selected workflows. They do not constitute complete validation of every production failure scenario.

## 11. Demo Accounts

The database seed script creates local demonstration accounts.

| Role | Email | Password |
|---|---|---|
| Centre Admin | centre.admin@skillpass.local | SkillPass@123 |
| District Officer 1 | district.officer1@skillpass.local | DistrictOfficer@123 |
| District Officer 2 | district.officer2@skillpass.local | DistrictOfficer@123 |
| State Admin | state.admin@skillpass.local | StateAdmin@123 |
| Candidate | rahul@example.com | Candidate@123 |

**Security warning:** These are development-only credentials. Change them before any shared or production deployment. Do not reuse these passwords for real accounts.

## 12. API Overview

The API uses JSON requests and responses unless an endpoint explicitly accepts multipart form data.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/auth/login` | User login |
| POST | `/api/batches/upload` | Candidate CSV upload |
| POST | `/api/approvals/:batchId/district-decision` | District decision |
| POST | `/api/quality/:batchId/decision` | Quality-review decision |
| POST | `/api/state/:batchId/decision` | State final decision |
| GET | `/api/state/courses/:courseId/rules` | Read course rules |
| POST | `/api/state/courses/:courseId/rules` | Create course rule version |
| POST | `/api/state/candidates/:candidateId/eligibility-override` | Eligibility override |
| GET | `/api/verify/:certificateNumber` | Public certificate verification |
| POST | `/api/certificates/:certificateNumber/cancel` | Certificate cancellation |
| POST | `/api/candidates/corrections` | Candidate correction request |
| POST | `/api/partner/verify` | Partner bulk verification |

See [API Documentation](docs/API.md) for authentication, endpoint details, partner integration and error responses.

## 13. Security Considerations

- Keep secrets outside source control.
- Use HTTPS in deployed environments.
- Use strong JWT signing secrets.
- Hash passwords and partner API keys.
- Apply role-based and resource-level authorization.
- Validate all external inputs.
- Enforce file size and candidate-count limits.
- Apply partner-specific rate limits.
- Verify HMAC webhook signatures.
- Avoid returning unnecessary personal information.
- Maintain audit records for administrative operations.
- Use database constraints for critical certificate invariants.
- Rotate credentials if they are accidentally exposed.

The prototype has not undergone a complete independent security audit.

## 14. Design Decisions

### Versioned Course Rules

Course rules are versioned rather than overwritten. This preserves the rule version used when evaluating a historical batch.

### Database Constraints

Critical certificate uniqueness requirements are protected at the database level, reducing reliance on application-level checks alone.

### Transactional Approval Decisions

Approval transitions use database transactions and conditional updates to reduce duplicate or conflicting decisions.

### Transactional Outbox

The outbox pattern records events with business transactions so asynchronous processing can happen separately.

### Partner Isolation

Partner authentication and per-partner rate limiting help prevent one integration from consuming unlimited verification capacity.

### Public Verification

Public verification is designed to provide certificate authenticity and status without exposing internal application records.

## 15. Known Limitations

The current implementation is a functional prototype, not a complete production-ready distributed platform.

The following requirements remain incomplete or need additional validation:

- Fully independent service boundaries and database ownership.
- Complete officer handover, delegation and automatic escalation.
- Queue monitoring and automatic stuck-batch escalation.
- Complete candidate batch correction and resubmission workflow.
- Candidate PDF generation and QR-code integration.
- Live dashboard updates without refresh.
- Complete worker crash/restart recovery testing.
- Durable per-partner webhook delivery ledger and replay administration.
- Independent verification availability during approval-service outages.
- Rebuilding verification state from event history.
- Full automated concurrency and failure-injection tests.
- Complete production deployment automation.
- Full production observability and alerting.
- Load testing against all assignment-scale targets.

These limitations should be considered before production deployment.

## 16. Deployment Plan

The proposed production architecture, scaling strategy, failure handling, monitoring, backup and recovery plan are documented in [DEPLOYMENT.md](DEPLOYMENT.md).

The deployment document describes a target architecture. It does not claim that the current prototype has already been deployed or load-tested at the stated production scale.

## 17. AI Assistance

AI assistance was used during development for:
- Implementation guidance.
- Debugging and error resolution.
- Code review and workflow validation.
- Test planning.
- Documentation preparation.

Commands, builds, tests and selected end-to-end workflows were executed locally. The implementation should be evaluated based on the submitted code, demonstrated tests and documented limitations.

## 18. License

This repository is an academic project prototype.
