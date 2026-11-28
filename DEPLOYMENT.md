# SkillPass — Production Deployment Plan

## 1. Purpose and scope

This document describes how SkillPass would be deployed and operated in production for the Navodaya Skills Mission.

Deployment is not part of the current prototype submission. The architecture below is a proposed production design, not a claim that the current implementation already runs as independently deployed services or has been load-tested at the target scale.

The production system must support:

- 200,000 registered users and approximately 20,000 daily active users.
- Around 800 batch approvals per peak hour.
- Approximately 60,000 certificate PDFs and 60,000 candidate notifications during that peak hour.
- 50 partner portals.
- Up to 2 million certificate verification lookups per day, including bursts.

The main design priority is that certificate verification remains available even if approval, notification or other operational services are unavailable.

## 2. Production architecture

### 2.1 High-level architecture

```mermaid
flowchart TB
    Users[Centres, Officers, Candidates]
    Partners[Employers and Partner Portals]
    CDN[CDN and WAF]
    Gateway[API Gateway and Load Balancer]

    Users --> CDN
    Partners --> Gateway
    CDN --> Gateway

    Gateway --> Auth[Identity and Access Service]
    Gateway --> Approval[Batch and Approval Service]
    Gateway --> Verify[Independent Verification Service]
    Gateway --> Partner[Partner API Service]
    Gateway --> Candidate[Candidate and Correction Service]

    Auth --> AuthDB[(Identity Database)]
    Approval --> ApprovalDB[(Approval Database)]
    Candidate --> CandidateDB[(Candidate Database)]
    Partner --> PartnerDB[(Partner and Subscription Database)]

    Approval --> Outbox[(Transactional Outbox)]
    Candidate --> Outbox
    Outbox --> Broker[Managed Message Broker]

    Broker --> Certificate[Certificate Generation Service]
    Broker --> Notification[Notification Service]
    Broker --> Webhook[Partner Webhook Delivery Service]
    Broker --> Projection[Verification Projection Consumer]

    Certificate --> ObjectStorage[(Private Object Storage)]
    Certificate --> CertificateDB[(Certificate Database)]
    Projection --> VerifyDB[(Verification Read Database)]

    Verify --> VerifyDB
    Partner --> VerifyDB

    Notification --> WhatsApp[WhatsApp Provider]
    Notification --> SMS[SMS Provider]
    Webhook --> Partners

    Approval --> Redis[(Redis Cache and Rate Limits)]
    Partner --> Redis

    AllServices[All Services]
    AllServices --> Monitoring[Central Logs, Metrics and Traces]
```

This is the proposed production topology. Each logical service would be independently deployable and own its operational data.

### 2.2 Service boundaries and responsibilities

| Service | Responsibility | Data ownership |
|---|---|---|
| Identity service | Login, JWTs, roles and permissions | Users and roles |
| Batch and approval service | Uploads, eligibility, rules, district and state decisions | Batches, rule versions, approvals and audit records |
| Candidate service | Candidate details and correction requests | Candidate records and correction requests |
| Certificate service | Certificate numbering, PDF generation, cancellation and replacement | Certificate records and metadata |
| Verification service | Public certificate lookup and QR verification | Independent verification read model |
| Partner API service | API-key authentication, bulk lookup and partner management | Partner accounts, keys and usage records |
| Notification service | WhatsApp delivery and SMS fallback | Notification jobs and delivery attempts |
| Webhook service | Signed partner event delivery and retries | Partner subscriptions and delivery ledger |

Services communicate through versioned events rather than depending on synchronous calls for slow work.

Each service owns its own database or database schema with clear ownership rules. Other services do not directly modify its tables.

For the initial production deployment, databases may share a managed PostgreSQL cluster to control cost, but service credentials and ownership must remain isolated. Separate clusters can be introduced as traffic and operational needs grow.

### 2.3 Event flow

A typical certificate issuance flow:

1. A centre uploads a candidate batch.
2. The batch service validates the complete file and evaluates candidates against a specific course-rule version.
3. District officers review the batch and provide the required approvals.
4. Large batches enter the quality review stage.
5. The state office makes the final decision.
6. The approval transaction writes its decision and an outbox event atomically.
7. An outbox publisher sends the event to the managed broker.
8. Certificate workers generate certificates and store PDFs in private object storage.
9. Verification projection consumers update the independent verification read model.
10. Notification workers send WhatsApp messages and fall back to SMS when necessary.
11. Partner webhook workers notify subscribed portals of relevant certificate changes.

Important events include:

- `BatchSubmitted`
- `DistrictApprovalRecorded`
- `QualityReviewCompleted`
- `BatchApproved`
- `BatchRejected`
- `CertificateIssued`
- `CertificateCancelled`
- `CertificateReplaced`
- `CorrectionRequested`
- `CorrectionApproved`
- `NotificationDeliveryUpdated`

Events should include an event ID, event type, schema version, aggregate ID, occurrence time and correlation ID.

Consumers must be idempotent. They should record processed event IDs, enforce valid state transitions and safely handle duplicate, delayed and out-of-order messages.

## 3. Hosting and infrastructure

The following is a proposed cloud deployment. AWS Mumbai is one possible hosting choice; an equivalent Indian cloud region can be used if it meets availability, compliance, latency and cost requirements.

| Component | Proposed hosting | Reason |
|---|---|---|
| Frontend | Static hosting behind CloudFront CDN | Fast delivery and reduced API traffic |
| WAF and API entry | AWS WAF and Application Load Balancer or API Gateway | Request filtering, TLS and routing |
| Application services | ECS Fargate containers | Independent deployment and horizontal scaling |
| PostgreSQL | Amazon RDS for PostgreSQL, Multi-AZ | Managed backups, failover and durable transactions |
| Redis | Amazon ElastiCache for Redis | Rate limits, caching and temporary coordination |
| Event broker | Amazon MSK or Amazon SQS with appropriate queue design | Durable asynchronous processing |
| PDF storage | Private Amazon S3 buckets | Durable, scalable certificate storage |
| Secrets | AWS Secrets Manager and IAM roles | Centralized secret management |
| Monitoring | CloudWatch and OpenTelemetry-compatible tracing | Logs, metrics and distributed traces |

The final broker choice should be made after evaluating ordering requirements, throughput, retry handling and operational complexity. SQS is simpler for many queue workloads; Kafka-compatible infrastructure is useful when durable event streams and replay are central requirements.

All external traffic uses HTTPS. Internal services communicate through private networking and authenticated service identities.

## 4. Scaling and peak capacity

### 4.1 Expected traffic

The stated verification volume gives:

- 2,000,000 lookups per day.
- Approximately 23 lookups per second on average.
- Traffic may be much higher during results-day bursts.

The peak issuance workload gives:

- 800 approved batches per hour.
- Approximately 60,000 PDFs per hour.
- Approximately 60,000 messages per hour.
- Approximately 16.7 PDF generations and 16.7 message attempts per second on average during that peak hour.

These are planning averages, not guaranteed capacity measurements. Load testing must determine the actual safe operating limits and burst capacity.

### 4.2 Horizontal scaling

The following components should scale horizontally:

- API services: add stateless container instances behind the load balancer.
- Verification service: add instances independently from approval services.
- PDF workers: increase worker count according to queue depth and PDF generation latency.
- Notification workers: scale according to pending messages and provider response times.
- Webhook workers: scale independently so a slow partner cannot block other partners.
- Event consumers: increase consumer instances while preserving per-aggregate ordering where required.

### 4.3 Throughput bottlenecks

Likely bottlenecks include:

- PostgreSQL write throughput and connection limits.
- PDF generation CPU and memory.
- Object storage upload latency.
- WhatsApp and SMS provider throughput limits.
- Broker partition or queue throughput.
- Verification database read capacity.

Use connection pooling, appropriate indexes, bounded worker concurrency and back-pressure.

Avoid creating one database connection per incoming request. Use a managed connection pool such as RDS Proxy where appropriate.

### 4.4 Clearing the backlog

Workers should process bounded batches of jobs rather than loading an unlimited number into memory.

Autoscaling should consider:

- Queue depth.
- Age of the oldest message.
- Processing time per job.
- Provider error rate.
- CPU and memory utilization.

During results day, pre-scale PDF and notification workers before the expected peak. Continue processing after the peak until queue age returns to normal.

Do not increase worker concurrency without considering provider quotas and database capacity.

## 5. Failure handling and recovery

| Failure | Expected behaviour and recovery |
|---|---|
| API container crashes | Load balancer removes unhealthy instance; other instances continue serving requests. |
| Approval service is unavailable | New approvals pause. Previously committed decisions remain durable. Public verification continues through its independent read service. |
| Worker crashes during PDF generation | Unacknowledged jobs are retried. Idempotency checks prevent duplicate certificate records and duplicate issuance. |
| Broker outage | Transactional outbox records remain in the database. Publishers resume after broker recovery. Alert operators if outbox age increases. |
| Redis restarts | Rate-limit and cache state may need recovery. Durable certificate and approval records remain in PostgreSQL. Apply conservative fallback limits if Redis is unavailable. |
| WhatsApp provider outage | Retry transient failures with exponential backoff. After the configured failure threshold, try SMS. Record every attempt. |
| SMS provider outage | Retain pending notifications and retry later. Do not mark failed delivery as successful. |
| WhatsApp and SMS both fail | Keep the notification pending or failed with a visible operational status. Alert operators and allow safe retry. |
| Partner webhook endpoint is offline for a day | Keep delivery records, retry with backoff and retain failed events in a dead-letter queue. Replay after the partner recovers. |
| Slow database | Apply query timeouts, connection pooling and back-pressure. Alert on latency and pool saturation. Do not silently accept uncommitted decisions. |
| Object storage unavailable | Retain certificate generation jobs and retry uploads. Do not mark a PDF as available until its upload is confirmed. |
| Verification database unavailable | Fail safely and alert operators. Do not report an unverified certificate as genuine. Restore or rebuild the projection from the durable event history. |

### 5.1 Delivery guarantees

The system should use at-least-once event delivery with idempotent consumers rather than assuming that messages are delivered exactly once.

Important safeguards:

- Write business changes and outbox events in one database transaction.
- Give every event a globally unique ID.
- Record processed event IDs at each consumer.
- Use unique constraints for certificate numbers.
- Enforce at most one valid certificate per candidate and course.
- Use conditional state transitions for approval decisions.
- Retry transient errors with exponential backoff and jitter.
- Send repeatedly failing jobs to a dead-letter queue.
- Provide a controlled replay process with audit records.

An operator must be able to identify the event, its attempts, its consumer and its final state.

## 6. Verification availability and rebuildability

Verification is the highest-priority read path because employers and candidates must be able to check certificates during an approval-system outage.

The verification service should:

- Run independently from the approval service.
- Read from its own indexed verification database.
- Avoid synchronous dependencies on batch approval or notification services.
- Cache appropriate lookup results for short periods.
- Invalidate or update cache entries when a certificate is cancelled or replaced.
- Return clear states such as `VALID`, `CANCELLED`, `REPLACED` and `NOT_FOUND`.

A cached `VALID` result must never remain authoritative after cancellation or replacement. Use event-driven invalidation and a strict cache lifetime. For high-risk status transitions, consult the authoritative verification record rather than trusting a stale cache.

The verification database is a rebuildable projection, not the only source of truth.

To rebuild it:

1. Restore the durable event history and required source records.
2. Create a fresh verification database.
3. Replay certificate issuance, cancellation and replacement events in order.
4. Make consumers idempotent so replay does not create duplicate records.
5. Compare record counts and status checks against the expected source state.
6. Switch verification traffic to the rebuilt projection only after validation.

The event archive must be retained, backed up and protected from unauthorized modification.

## 7. Partner API protection

There may be approximately 50 partner portals, each with different traffic patterns.

Security controls:

- Generate a unique API key for each partner.
- Store only a cryptographic hash of API keys.
- Support key rotation, expiry and immediate revocation.
- Require HTTPS.
- Authenticate each request before processing it.
- Apply rate limits independently per partner.
- Enforce a maximum bulk request size of 1,000 certificate numbers.
- Validate input formats and reject malformed requests.
- Return only the minimum verification data required.
- Avoid returning candidate phone numbers, email addresses or other unnecessary personal information.

Use Redis-backed token-bucket or sliding-window limits, with per-partner configuration.

A partner exceeding its allowance should receive HTTP 429 and an appropriate retry indication. One partner's traffic must not consume the entire verification capacity.

Additional protection:

- Apply an overall service capacity limit.
- Use request timeouts and bounded concurrency.
- Monitor unusually high failure or lookup rates.
- Alert on repeated invalid requests.
- Keep partner usage records for auditing and billing analysis if required.

### 7.1 Signed webhooks

Webhook payloads should be signed using HMAC-SHA256 with a secret unique to each partner subscription.

The signature should cover the exact transmitted payload bytes. Include a timestamp and event ID so the receiver can detect replay attempts.

Partners should:

1. Read the exact raw request body.
2. Calculate the HMAC-SHA256 signature using their shared secret.
3. Compare the calculated signature with the received signature using a constant-time comparison.
4. Reject invalid signatures.
5. Reject stale timestamps according to the agreed replay window.
6. Record processed event IDs to prevent duplicate processing.

Webhook delivery must use a durable delivery ledger with attempt count, last response, next retry time and final status.

A partner that is offline must not block delivery to other partners. Failed deliveries should be retried and eventually moved to a dead-letter queue for controlled replay.

## 8. Certificate PDF storage and access control

Store generated PDF files in private object storage, not in a publicly readable bucket.

Each certificate should have:

- A unique certificate number.
- A record of its candidate and course.
- Its applicable rule version.
- Its issuance time and status.
- A secure storage object key.
- A reference to any replaced certificate.

Access controls:

- Public verification returns status and limited certificate details, not unrestricted file access.
- Candidate downloads require authenticated ownership checks.
- Authorized officers can access files only within their permitted scope.
- Use short-lived pre-signed URLs for downloads.
- Do not expose raw storage credentials or permanent public object URLs.
- Encrypt stored files and backups.
- Log sensitive file access.

QR codes should contain a verification URL and certificate identifier, not private candidate information.

When a certificate is cancelled or replaced, the verification service must reflect the change even if the original PDF still exists in storage.

## 9. Security and privacy

Production security requirements:

- Use TLS for all external traffic and authenticated internal service communication.
- Store secrets in a managed secrets service.
- Never commit production passwords, JWT signing secrets, API keys or private keys.
- Hash user passwords using bcrypt or an appropriately configured modern password-hashing algorithm.
- Use short-lived access tokens and a documented token revocation strategy.
- Enforce role-based and resource-level authorization.
- Validate all incoming data.
- Apply upload size and row-count limits.
- Use parameterized database access through the ORM.
- Protect against brute-force login attempts.
- Rotate partner keys and webhook secrets.
- Maintain tamper-resistant audit records.
- Minimize personal information returned by public and partner APIs.
- Define data retention, deletion and backup policies.
- Restrict production database and object-storage access by IAM role.

Administrative overrides and certificate cancellations must require a reason and produce an auditable record of the actor and time.

## 10. Monitoring, logging and alerting

Every service should emit structured logs with:

- Timestamp.
- Service name and version.
- Request ID.
- Correlation ID.
- Event ID where applicable.
- Batch ID or certificate ID where safe.
- Outcome and error category.
- Processing duration.

Do not log passwords, bearer tokens, API keys, webhook secrets or unnecessary candidate personal information.

### 10.1 Important metrics

| Area | Metrics |
|---|---|
| API | Request rate, error rate, latency percentiles and active instances |
| Database | Query latency, connections, locks, CPU, storage and replication lag |
| Broker | Queue depth, oldest message age, consumer lag and dead-letter count |
| Certificates | Generation rate, failed jobs and pending PDFs |
| Notifications | WhatsApp success rate, SMS fallback rate, delivery latency and retries |
| Webhooks | Delivery success rate, partner response latency and retry backlog |
| Verification | Lookup rate, latency, errors, cache hit rate and projection lag |
| Security | Failed logins, invalid API keys, rate-limit violations and unusual access |

### 10.2 Alerts

Create alerts for:

- Verification availability or latency falling outside the service objective.
- A growing approval or certificate-generation backlog.
- Outbox events waiting too long for publication.
- Dead-letter queue growth.
- High WhatsApp or SMS failure rates.
- Partner webhook delivery backlog.
- Database connection exhaustion or elevated query latency.
- Failed backups.
- Unexpected certificate-state inconsistencies.

Dashboards should allow an operator to trace a batch from upload through approvals, issuance, notification and verification.

## 11. Backups and disaster recovery

Use automated PostgreSQL backups and point-in-time recovery.

Recommended controls:

- Multi-AZ database deployment.
- Encrypted automated backups.
- Regular object-storage versioning and lifecycle policies.
- Separate backup access permissions.
- Periodic restore tests.
- Durable event retention.
- Documented database and verification-projection rebuild procedures.

Proposed initial recovery objectives, to be validated with programme owners:

- Recovery Point Objective (RPO): 5 minutes for critical transactional data.
- Recovery Time Objective (RTO): 60 minutes for core operations.
- Verification recovery should be prioritized and independently tested.

These are proposed targets, not demonstrated guarantees.

## 12. Rough monthly cost estimate

The following is an initial planning allowance in Indian rupees for a modest production deployment in an Indian cloud region. It is not a provider quote.

| Cost area | Indicative monthly range |
|---|---:|
| Container compute and load balancing | ₹35,000–₹90,000 |
| Managed PostgreSQL and backups | ₹25,000–₹65,000 |
| Redis | ₹8,000–₹25,000 |
| Message broker and event processing | ₹10,000–₹35,000 |
| Object storage and data transfer | ₹5,000–₹25,000 |
| CDN, WAF and API protection | ₹5,000–₹20,000 |
| Logs, metrics and monitoring | ₹8,000–₹25,000 |
| Secrets, networking and miscellaneous infrastructure | ₹5,000–₹15,000 |
| **Indicative infrastructure total** | **₹1,01,000–₹3,00,000** |

This estimate excludes or may materially understate:

- WhatsApp business conversation charges.
- SMS provider charges.
- High-volume internet egress.
- Taxes.
- Support contracts.
- Engineering and operations staffing.
- Unexpected results-day capacity requirements.

Actual cost depends on provider, region, instance sizing, retention, traffic bursts, storage volume, PDF size and notification pricing.

### Cost trade-offs

- Managed PostgreSQL costs more than self-hosting but reduces operational risk.
- A managed broker reduces maintenance effort; broker selection should match replay and ordering requirements.
- Object storage is cheaper and more durable than storing large PDFs directly in database rows.
- Autoscaling reduces idle compute cost but requires load testing and safe scaling limits.
- Retaining detailed logs indefinitely is expensive; use retention policies while preserving legally and operationally required audit records.

Before production, obtain provider-specific pricing and run a capacity test using realistic batch sizes and PDF files.

## 13. Deployment and release strategy

Use separate development, staging and production environments.

Recommended release process:

1. Run automated tests and TypeScript builds in CI.
2. Build versioned container images.
3. Scan dependencies and container images for known vulnerabilities.
4. Apply database migrations through a controlled release job.
5. Deploy compatible service versions.
6. Run health and smoke tests.
7. Monitor errors and latency.
8. Roll back the application release if necessary.

Database migrations should follow an expand-and-contract approach so older and newer application versions can coexist during a rolling deployment.

Use infrastructure as code for repeatable environments. Store environment-specific configuration and secrets outside the source repository.

## 14. Implementation roadmap

The current prototype already demonstrates important parts of the workflow, including CSV processing, versioned rules, approval stages, certificate issuance, public verification, partner bulk verification, rate limiting, an outbox and background notification processing.

The following work remains necessary before the production architecture described here can be considered complete:

| Priority | Work item |
|---|---|
| P0 | Separate verification into an independently deployable service with independent data ownership. |
| P0 | Complete durable event delivery, idempotent consumers and replay procedures. |
| P0 | Add automated worker-crash, duplicate-event and concurrent-approval tests. |
| P0 | Add durable partner webhook delivery tracking, retries and replay. |
| P1 | Implement officer handover, queue management and escalation. |
| P1 | Complete PDF generation, private storage and authenticated candidate downloads. |
| P1 | Add live updates for batch and approval status. |
| P1 | Add independent service deployment and container health checks. |
| P1 | Add verification projection rebuild and consistency tests. |
| P2 | Add load testing for 2 million daily lookups and results-day issuance. |
| P2 | Add centralized observability, operational dashboards and tested disaster recovery. |

## 15. Production readiness statement

The submitted implementation is an academic prototype, not a production-ready deployment.

It demonstrates key business workflows and several important safeguards, but the independent service boundaries, high-availability verification architecture, full failure recovery, production security review and target-scale load tests described above remain future work.

The deployment plan deliberately distinguishes demonstrated behaviour from proposed production capabilities. Production readiness should be claimed only after the relevant automated tests, operational exercises, security review and load tests have passed.

