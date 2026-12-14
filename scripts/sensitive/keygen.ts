/**
 * Prints fresh random keys for the sensitive-identifier keyring. Run it on a trusted machine, copy the output straight into your
 * secret store / environment file, and do not paste it into tickets or chat. Nothing is written to disk and nothing is sent anywhere.
 *
 *   npm run sensitive:keygen
 */
import { randomBytes } from 'node:crypto';

const k = () => randomBytes(32).toString('base64url');
process.stdout.write(
  `# SB Travels sensitive-data keys (generated ${new Date().toISOString().slice(0, 10)}). Keep secret; back them up with the database backups.\n` +
  `SENSITIVE_DATA_KEY=${k()}\nSENSITIVE_DATA_KEY_VERSION=1\nSENSITIVE_BLIND_INDEX_KEY=${k()}\n`,
);
