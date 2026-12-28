// Runs the API against a LOCAL MongoDB instead of Atlas, for development.
//   npm run dev:local
// It reuses the MongoDB program that the flow tests already downloaded, keeps its data in the
// server/.local-db folder (so accounts and posts survive restarts), and listens on port 27018 so it
// never clashes with a MongoDB you may have installed yourself. Nothing here touches Atlas.
// To start over with an empty database: stop it, then delete the .local-db folder.
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MongoMemoryServer } from 'mongodb-memory-server';

if (process.env.NODE_ENV === 'production') {
  console.error('dev:local is for development only.');
  process.exit(1);
}

const dbPath = fileURLToPath(new URL('../.local-db/', import.meta.url));
const PORT = 27018;
mkdirSync(dbPath, { recursive: true });

let mongod;
try {
  console.log('Starting the local database (the first run unpacks MongoDB and can take a minute)...');
  mongod = await MongoMemoryServer.create({
    instance: { dbPath, port: PORT, storageEngine: 'wiredTiger', launchTimeout: 120_000 },
  });
} catch (err) {
  console.error(`\nCould not start the local database: ${err?.message ?? err}`);
  if (/port|EADDRINUSE/i.test(String(err?.message))) console.error(`Port ${PORT} is already in use: an earlier run is still open. Close its PowerShell window and try again.\n`);
  process.exit(1);
}

// The server reads MONGO_URI when it starts; a value set here wins over the one in .env.
process.env.MONGO_URI = mongod.getUri('prepboard-dev');
console.log(`Local database ready (data kept in ${dbPath})\n`);

// When the server exits (Ctrl+C), stop the database too, so no MongoDB process is left running.
process.on('exit', () => mongod.instanceInfo?.instance?.mongodProcess?.kill());

await import('../src/server.js');
