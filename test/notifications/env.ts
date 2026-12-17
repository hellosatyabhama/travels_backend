/**
 * Imported FIRST by every notification e2e suite: the application validates its environment at import time. All providers are in-memory mocks (nothing is ever sent),
 * the orchestrator and recovery TIMERS are off (tests drive them explicitly so results are deterministic), and queues use an isolated Redis prefix.
 */
process.env.NOTIFICATION_PUSH_PROVIDER = 'mock';
process.env.NOTIFICATION_EMAIL_PROVIDER = 'mock';
process.env.NOTIFICATION_SMS_PROVIDER = 'mock';
process.env.NOTIFICATION_WHATSAPP_PROVIDER = 'mock';
process.env.NOTIFICATION_MAX_ATTEMPTS = '3';
process.env.NOTIFICATION_BACKOFF_BASE_MS = '1000';
process.env.NOTIFICATION_BACKOFF_MAX_MS = '2000';
process.env.NOTIFICATION_PROVIDER_TIMEOUT_MS = '1000';
process.env.NOTIFICATION_SOCKET_ENABLED = 'true';
process.env.NOTIFICATION_SOCKET_REVALIDATE_SECONDS = '5';
process.env.QUEUE_PREFIX = 'sb-travels-e2e-notif';
