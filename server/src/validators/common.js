import { z } from 'zod';
import { normalizeText } from '../utils/text.js';

/** Clean (trim, strip control/invisible characters), then check the length of the CLEANED text. */
export const text = (max, { min = 0, label = 'This field' } = {}) =>
  z
    .string()
    .transform(normalizeText)
    .pipe(
      z
        .string()
        .min(min, min > 0 ? `${label} must be at least ${min} characters` : undefined)
        .max(max, `${label} must be at most ${max} characters`),
    );

/** A MongoDB ObjectId as a 24-character hex string. */
export const objectIdString = z.string().regex(/^[0-9a-f]{24}$/i, 'Invalid id');
