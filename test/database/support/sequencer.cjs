/**
 * Runs the pristine-seed assertions first and everything else in alphabetical order. Several suites legitimately COMMIT their fixtures
 * (concurrency tests need real parallel connections) and that can activate a seeded category, so the test that checks the untouched seed data
 * must not depend on jest's timing-based reordering. No assertion is relaxed: this only makes the order deterministic.
 */
const Sequencer = require('@jest/test-sequencer').default;

class SeedFirstSequencer extends Sequencer {
  sort(tests) {
    const rank = (t) => (/fleet-seeds-outbox\.db-spec\.ts$/.test(t.path) ? 0 : 1);
    return Array.from(tests).sort((a, b) => rank(a) - rank(b) || (a.path < b.path ? -1 : 1));
  }
}
module.exports = SeedFirstSequencer;
