/**
 * Editing a post replaces its rounds. Q&A threads are attached to a round by the round's id, so the
 * ids must survive an edit: a client that sends a round WITH its existing `id` keeps that round's
 * identity (and therefore its comments); a round without an id (or with an unknown id) is new.
 * An id can be used once, so two incoming rounds cannot both claim the same existing round.
 *
 * Pure function, so it is unit-tested without a database.
 */
export function reuseRoundIds(existingRounds, incomingRounds) {
  const available = new Set((existingRounds ?? []).map((r) => String(r._id)));
  return incomingRounds.map(({ id, ...round }) => {
    const key = id?.toLowerCase();
    if (key && available.has(key)) {
      available.delete(key);
      return { ...round, _id: key };
    }
    return round;
  });
}
