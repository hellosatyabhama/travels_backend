const Sequencer = require('@jest/test-sequencer').default;
/** Runs the given files in command-line order (used to reproduce shared-database interference deterministically). */
module.exports = class extends Sequencer { sort(tests) { return Array.from(tests); } };
