import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';

export const hashPassword = (plain) => bcrypt.hash(plain, env.BCRYPT_COST);
export const comparePassword = (plain, hash) => bcrypt.compare(plain, hash);

let dummyHash;
/**
 * Spend the same CPU time as a real password check. Called when the email is unknown (or already
 * registered) so response time does not reveal whether an account exists.
 */
export async function burnPasswordCheck(plain) {
  dummyHash ??= await bcrypt.hash('prepboard-dummy-password', env.BCRYPT_COST);
  await bcrypt.compare(plain, dummyHash);
}
