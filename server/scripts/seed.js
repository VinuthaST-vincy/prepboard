// Usage (from the server folder):
//   npm run seed -- --yes          create the demo data (replaces any previous demo data)
//   npm run seed:clear -- --yes    remove the demo data
// Without --yes it only shows which database it would touch, then stops.
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { describeTarget, assertSafeToSeed } from '../src/seed/safety.js';
import { runSeed, clearSeed } from '../src/seed/seeder.js';
import { SEED_PASSWORD, USERS, seedEmail } from '../src/seed/data.js';

const args = new Set(process.argv.slice(2));
const clearOnly = args.has('--clear');

try {
  assertSafeToSeed({ nodeEnv: env.NODE_ENV, uri: env.MONGO_URI, confirmed: args.has('--yes') });
} catch (err) {
  console.error(`\n${err.message}\n`);
  process.exit(1);
}

console.log(`\nTarget: ${describeTarget(env.MONGO_URI)}`);
await mongoose.connect(env.MONGO_URI, { serverSelectionTimeoutMS: 10_000 });
try {
  if (clearOnly) {
    console.log(`Removed ${await clearSeed()} demo account(s) and everything attached to them.\n`);
  } else {
    const r = await runSeed();
    console.log(`Done: ${r.users} accounts, ${r.posts} posts, ${r.comments} comments and replies, ${r.helpfulVotes} helpful votes.`);
    console.log(`\nLog in with any of these (password: ${SEED_PASSWORD}):`);
    for (const u of USERS) console.log(`  ${seedEmail(u.key)}  ${u.role ?? 'student'}`);
    console.log('');
  }
} finally {
  await mongoose.disconnect();
}
