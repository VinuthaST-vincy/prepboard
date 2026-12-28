import { z } from 'zod';
import { text, objectIdString } from './common.js';
import { COMMENT_LIMITS } from '../models/Comment.js';

// Same rule as posts: no .default() here (see post.validators.js). Defaults live in the model.

const body = text(COMMENT_LIMITS.bodyMax, { min: COMMENT_LIMITS.bodyMin, label: 'Comment' });

// strictObject: byPostAuthor, status, author, post... can never be sent by a client.
export const createCommentSchema = z
  .strictObject({
    body,
    roundId: objectIdString.optional(), // which round this question is about (omit = about the whole post)
    parentId: objectIdString.optional(), // set when replying to a comment
    isAnonymous: z.boolean().optional(),
  })
  .refine((c) => !(c.parentId && c.roundId), {
    message: 'A reply belongs to its parent comment\'s round; do not send roundId with parentId',
    path: ['roundId'],
  });

export const updateCommentSchema = z.strictObject({ body });

export const commentListQuerySchema = z.object({
  roundId: objectIdString.optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
