/** Same as env.ts, but the PUSH worker is running against a real, isolated Redis prefix (never FLUSHALL/FLUSHDB: only this suite's own keys are touched). */
import './env';
process.env.NOTIFICATION_PUSH_WORKER_ENABLED = 'true';
process.env.QUEUE_PREFIX = `sb-travels-e2e-notif-q${process.pid}`;
