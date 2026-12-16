/** Imported FIRST by every tracking e2e suite: the application reads and validates its environment at import time. Tracking is OFF by default everywhere else. */
process.env.TRACKING_ENABLED = 'true';
process.env.TRACKING_INGEST_REQUESTS_PER_MINUTE = '600';
process.env.TRACKING_SOCKET_REVALIDATE_SECONDS = '5';
process.env.TRACKING_STALE_AFTER_SECONDS = '60';
