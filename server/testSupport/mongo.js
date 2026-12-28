import { MongoMemoryServer } from 'mongodb-memory-server';

/**
 * Starts the throwaway in-memory MongoDB used by the *.flow.test.js files.
 *
 * The library's default start limit is 10 seconds. On the very first run (Windows especially) the
 * downloaded MongoDB program is unpacked and scanned by antivirus, which can take longer, and the
 * tests then fail with "Instance failed to start within 10000ms". 2 minutes is generous; a normal
 * start after the first run takes a second or two.
 */
export const startTestMongo = () => MongoMemoryServer.create({ instance: { launchTimeout: 120_000 } });
