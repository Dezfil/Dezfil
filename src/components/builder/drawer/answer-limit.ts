/**
 * How long a request behind Run may stay without an answer before it is given
 * up. A line can hang without breaking, and nothing else would end the wait.
 *
 * It is longer than the server can take, because giving up is no way to stop
 * it. Before it answers, the server reads the inputs, and each reading is held
 * to the instance's time limit for a query. A reading that lost its engine to
 * another query is run again, and ends within three such limits.
 */

/** The most readings one request takes, one after another: starting a run
 * that joins by a key or looks for hot spots. Adding the step and making the
 * layer take fewer. */
export const READINGS = 5;
const LIMITS_A_READING = 3;
/** For the way there and back, and what is written in between. */
const MARGIN_MS = 30_000;

export const answerLimitMs = (queryLimitMs: number): number => READINGS * LIMITS_A_READING * queryLimitMs + MARGIN_MS;
