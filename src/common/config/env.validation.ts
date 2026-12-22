import * as Joi from 'joi';

/**
 * Joi schema that validates required environment variables at startup.
 * Pass this to ConfigModule.forRoot({ validationSchema }) so the app
 * refuses to boot when critical env vars are missing or malformed.
 */
export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),

  PORT: Joi.number().port().default(3000),

  DATABASE_URL: Joi.string().uri().required(),

  JWT_SECRET: Joi.string().min(32).required(),

  JWT_REFRESH_SECRET: Joi.string().min(32).required(),

  ALLOWED_ORIGINS: Joi.string().default('http://localhost:3000'),

  // Stellar — secret key required in production so reward/certificate signing works
  STELLAR_BACKEND_SECRET: Joi.string().min(1).when('NODE_ENV', {
    is: 'production',
    then: Joi.required(),
  }),

  // Contract addresses — required in production so Stellar interactions don't
  // fail at runtime with cryptic errors.  .min(1) ensures empty strings are
  // rejected, not just missing keys.
  CONTRACT_CERTIFICATES: Joi.string().min(1).when('NODE_ENV', {
    is: 'production',
    then: Joi.required(),
  }),

  CONTRACT_REWARD: Joi.string().min(1).when('NODE_ENV', {
    is: 'production',
    then: Joi.required(),
  }),

  CONTRACT_ESCROW: Joi.string().min(1).when('NODE_ENV', {
    is: 'production',
    then: Joi.required(),
  }),

  CONTRACT_CHV_TOKEN: Joi.string().min(1).when('NODE_ENV', {
    is: 'production',
    then: Joi.required(),
  }),

  CONTRACT_COURSE_REGISTRY: Joi.string().min(1).when('NODE_ENV', {
    is: 'production',
    then: Joi.required(),
  }),

  // ─── Email ──────────────────────────────────────────────────────────────────
  SMTP_HOST: Joi.string().optional(),
  SMTP_PORT: Joi.number().port().default(587).optional(),
  SMTP_SECURE: Joi.boolean().default(false).optional(),

  // Application base URL used for verification / reset links in emails
  BASE_URL: Joi.string().uri().default('http://localhost:3000'),

  // ─── Audit logging ──────────────────────────────────────────────────────────
  // Dedicated HMAC key for audit-entry integrity hashes. Optional: when unset
  // the service falls back to JWT_SECRET, which keeps existing deployments
  // working. Setting it is strongly recommended in production — sharing the key
  // with JWT_SECRET means rotating that secret silently invalidates the
  // integrity hash of every historical audit entry. AuditService logs a warning
  // at startup when it is missing in production.
  AUDIT_HMAC_SECRET: Joi.string().min(32).optional(),

  // When true, a failed audit write also fails the mutation being audited.
  AUDIT_LOG_FAIL_CLOSED: Joi.boolean().default(false),

  // ─── Scholarships ───────────────────────────────────────────────────────────
  // Base64-encoded 32-byte key used to encrypt milestone evidence payloads at
  // rest (AES-256-GCM). Required in production; development falls back to a key
  // derived from JWT_SECRET and logs a warning.
  SCHOLARSHIP_EVIDENCE_ENCRYPTION_KEY: Joi.string()
    .base64()
    .min(44)
    .when('NODE_ENV', { is: 'production', then: Joi.required() }),
  // Stored beside every ciphertext so a key rotation can be detected.
  SCHOLARSHIP_EVIDENCE_ENCRYPTION_KEY_ID: Joi.string()
    .pattern(/^[A-Za-z0-9._-]{1,32}$/)
    .default('v1'),

  // ─── Uploads: quarantine, scanning and quotas ───────────────────────────────
  // Storage root for uploaded files. Must be outside any web-served directory.
  UPLOAD_STORAGE_ROOT: Joi.string().default('var/uploads'),
  UPLOAD_MAX_FILE_BYTES: Joi.number().integer().positive().default(5242880),
  UPLOAD_QUOTA_MAX_BYTES: Joi.number().integer().positive().default(104857600),
  UPLOAD_QUOTA_MAX_FILES: Joi.number().integer().positive().default(20),
  UPLOAD_QUOTA_WINDOW_MS: Joi.number().integer().positive().default(86400000),
  // Retain infected samples under `infected/` instead of deleting them.
  UPLOAD_RETAIN_INFECTED: Joi.boolean().default(false),

  MALWARE_SCAN_PROVIDER: Joi.string()
    .valid('builtin', 'clamav')
    .default('builtin'),
  MALWARE_SCAN_HOST: Joi.string().default('127.0.0.1'),
  MALWARE_SCAN_PORT: Joi.number().port().default(3310),
  MALWARE_SCAN_TIMEOUT_MS: Joi.number().integer().positive().default(30000),

  // ─── Mentorship matching ────────────────────────────────────────────────────
  // Comma-separated participant roles that must approve before activation.
  MENTORSHIP_REQUIRED_APPROVALS: Joi.string()
    .pattern(/^(mentor|mentee)(,(mentor|mentee))*$/)
    .default('mentor,mentee'),
  MENTORSHIP_PROPOSAL_TTL_HOURS: Joi.number().integer().positive().default(72),
  MENTORSHIP_PROPOSAL_MAX_TTL_HOURS: Joi.number()
    .integer()
    .positive()
    .default(720),
  MENTORSHIP_SWEEP_CRON: Joi.string().default('0 */5 * * * *'),
  // Key IDs in stored envelopes allow old keys to remain read-only during
  // rotation while the active key is used for all new mentorship fields.
  MENTORSHIP_FIELD_ENCRYPTION_KEYS: Joi.string()
    .custom((value, helpers) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(value) as unknown;
      } catch {
        return helpers.error('any.invalid');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return helpers.error('any.invalid');
      }
      const keys = parsed as Record<string, unknown>;
      if (
        Object.keys(keys).length === 0 ||
        Object.entries(keys).some(([id, encoded]) => {
          if (
            !/^[A-Za-z0-9._-]{1,32}$/.test(id) ||
            typeof encoded !== 'string'
          ) {
            return true;
          }
          const bytes = Buffer.from(encoded, 'base64');
          return bytes.length !== 32 || bytes.toString('base64') !== encoded;
        })
      ) {
        return helpers.error('any.invalid');
      }
      return value;
    })
    .when('NODE_ENV', { is: 'production', then: Joi.required() }),
  MENTORSHIP_FIELD_ENCRYPTION_ACTIVE_KEY_ID: Joi.string()
    .pattern(/^[A-Za-z0-9._-]{1,32}$/)
    .default('v1'),
  CAREER_REFERENCE_ENCRYPTION_KEY: Joi.string()
    .empty('')
    .base64()
    .custom((value, helpers) => {
      const key = Buffer.from(value, 'base64');
      return key.length === 32 && key.toString('base64') === value
        ? value
        : helpers.error('any.invalid');
    })
    .when('NODE_ENV', { is: 'production', then: Joi.required() }),
  CAREER_REFERENCE_INTENT_SECRET: Joi.string()
    .empty('')
    .min(32)
    .when('NODE_ENV', { is: 'production', then: Joi.required() }),
  CAREER_REFERENCE_PUBLIC_URL: Joi.string()
    .uri()
    .empty('')
    .when('NODE_ENV', { is: 'production', then: Joi.required() }),
  // ─── Scholarship disbursements ──────────────────────────────────────────────
  // Secret key of the treasury account that signs scholarship payouts. Optional:
  // when unset the executor refuses to run, so payouts fail closed.
  SCHOLARSHIP_TREASURY_SECRET: Joi.string()
    .pattern(/^S[A-Z2-7]{55}$/)
    .optional(),
  // Shared secret that automation presents in `X-Automation-Token` to trigger
  // runs over HTTP. When unset the automation endpoints are disabled.
  SCHOLARSHIP_AUTOMATION_TOKEN: Joi.string().min(32).optional(),
  // In-process cron for execution and reconciliation. Off by default.
  SCHOLARSHIP_DISBURSEMENT_CRON_ENABLED: Joi.boolean().default(false),
  SCHOLARSHIP_REQUIRED_CONFIRMATIONS: Joi.number()
    .integer()
    .min(1)
    .max(100)
    .default(1),
  SCHOLARSHIP_BATCH_SIZE: Joi.number().integer().min(1).max(100).default(25),
  SCHOLARSHIP_SUBMISSION_TIMEOUT_SECONDS: Joi.number()
    .integer()
    .min(30)
    .max(3600)
    .default(180),
  SCHOLARSHIP_EXPIRY_GRACE_SECONDS: Joi.number()
    .integer()
    .min(0)
    .max(3600)
    .default(60),
  SCHOLARSHIP_BASE_FEE_STROOPS: Joi.number()
    .integer()
    .min(100)
    .max(1000000)
    .default(100),
  SCHOLARSHIP_LEASE_SECONDS: Joi.number()
    .integer()
    .min(30)
    .max(3600)
    .default(300),
  SCHOLARSHIP_WALLET_CHALLENGE_TTL_SECONDS: Joi.number()
    .integer()
    .min(60)
    .max(3600)
    .default(600),
  SCHOLARSHIP_WALLET_CHALLENGE_MAX_ATTEMPTS: Joi.number()
    .integer()
    .min(1)
    .max(10)
    .default(5),
  // ─── Webhook security ─────────────────────────────────────────────────────
  // Shared secret for verifying incoming webhook HMAC-SHA256 signatures.
  WEBHOOK_SECRET: Joi.string().min(16).optional(),

  // Maximum age of a webhook timestamp before it is rejected (default 5 min).
  WEBHOOK_TIMESTAMP_TOLERANCE_MS: Joi.number()
    .integer()
    .positive()
    .default(300000),
  // ─── Mentorship capability (MENTOR-002) ───────────────────────────────────
  // Safe defaults: the capability and its payments are OFF until enabled.
  MENTORSHIP_ENABLED: Joi.boolean().default(false),
  MENTORSHIP_PAYMENTS_ENABLED: Joi.boolean().default(false),
  MENTORSHIP_MAX_ACTIVE_MENTEES_PER_MENTOR: Joi.number()
    .integer()
    .min(1)
    .max(100)
    .default(10),
  MENTORSHIP_MAX_ACTIVE_ENGAGEMENTS_PER_MENTEE: Joi.number()
    .integer()
    .min(1)
    .max(20)
    .default(3),
  // Comma-separated asset codes, e.g. "USDC,XLM".
  MENTORSHIP_SUPPORTED_CURRENCIES: Joi.string()
    .pattern(/^[A-Z0-9]{2,12}(,[A-Z0-9]{2,12})*$/)
    .default('USDC,XLM'),
  MENTORSHIP_SESSION_MIN_MINUTES: Joi.number()
    .integer()
    .min(5)
    .max(240)
    .default(15),
  MENTORSHIP_SESSION_MAX_MINUTES: Joi.number()
    .integer()
    .min(Joi.ref('MENTORSHIP_SESSION_MIN_MINUTES'))
    .max(480)
    .default(120),
  MENTORSHIP_FREE_CANCELLATION_HOURS: Joi.number()
    .integer()
    .min(0)
    .max(168)
    .default(24),
  MENTORSHIP_EVIDENCE_MAX_FILES: Joi.number()
    .integer()
    .min(1)
    .max(20)
    .default(5),
  MENTORSHIP_EVIDENCE_MAX_MB: Joi.number().integer().min(1).max(50).default(10),
  MENTORSHIP_EVIDENCE_RETENTION_DAYS: Joi.number()
    .integer()
    .min(30)
    .max(3650)
    .default(365),
  // Operations dashboards (MENTOR-114/115/116)
  MENTORSHIP_ANALYTICS_SUPPRESSION_THRESHOLD: Joi.number()
    .integer()
    .min(2)
    .default(5),
  MENTORSHIP_OPS_FRESHNESS_MINUTES: Joi.number().integer().min(1).default(30),
  MENTORSHIP_OPS_CRON: Joi.string().default('*/15 * * * *'),
  MENTORSHIP_OPS_JOBS_DISABLED: Joi.boolean().default(false),
  // Project workspace private-note encryption (CAPSTONE-067)
  PROJECT_NOTES_ENCRYPTION_KEY: Joi.string().min(32).optional(),
  PROJECT_NOTES_ENCRYPTION_KEY_ID: Joi.string().max(64).default('v1'),
}).custom((value, helpers) => {
  const configured = value.MENTORSHIP_FIELD_ENCRYPTION_KEYS as
    | string
    | undefined;
  if (configured) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(configured) as unknown;
    } catch {
      return helpers.error('any.invalid');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return helpers.error('any.invalid');
    }
    const keys = parsed as Record<string, unknown>;
    if (!Object.hasOwn(keys, value.MENTORSHIP_FIELD_ENCRYPTION_ACTIVE_KEY_ID)) {
      return helpers.error('any.invalid');
    }
  }
  return value;
});

/**
 * Validates a plain env object against the schema and returns the coerced
 * values. Throws a descriptive error on the first violation.
 */
export function validateEnv(
  env: Record<string, unknown>,
): Record<string, unknown> {
  const result = envValidationSchema.validate(env, {
    abortEarly: true,
    allowUnknown: true,
    stripUnknown: false,
  }) as { error?: Error; value: Record<string, unknown> };

  if (result.error) {
    throw new Error(`Environment validation failed: ${result.error.message}`);
  }

  return result.value as Record<string, unknown>;
}
