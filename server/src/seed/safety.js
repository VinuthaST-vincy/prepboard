/**
 * Guards for the seed script. Seed data has known passwords, so the script must never run against a
 * production database and must never touch a database you did not mean it to.
 */

/** "mongodb+srv://user:pass@cluster0.abc.mongodb.net/prepboard?x=1" -> "cluster0.abc.mongodb.net / prepboard" (credentials never shown). */
export function describeTarget(uri) {
  const rest = String(uri).replace(/^mongodb(\+srv)?:\/\//, '');
  const afterCreds = rest.includes('@') ? rest.slice(rest.lastIndexOf('@') + 1) : rest;
  const [hosts, pathAndQuery = ''] = afterCreds.split('/');
  const db = pathAndQuery.split('?')[0] || '(default db)';
  return `${hosts} / ${db}`;
}

/**
 * Throws a plain-English Error when seeding must not go ahead.
 *  - NODE_ENV=production            -> never
 *  - a database whose name says prod -> never
 *  - not confirmed with --yes       -> no (the caller prints the target first)
 */
export function assertSafeToSeed({ nodeEnv, uri, confirmed }) {
  if (nodeEnv === 'production') throw new Error('Refusing to seed: NODE_ENV is "production". Seed data has public passwords.');
  const target = describeTarget(uri);
  if (/prod/i.test(target)) throw new Error(`Refusing to seed: "${target}" looks like a production database.`);
  if (!confirmed) throw new Error(`This will write demo data to: ${target}\nRun again with --yes to confirm.`);
  return target;
}
