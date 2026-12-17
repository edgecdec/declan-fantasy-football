/**
 * A token bucket for the Sleeper calls /history makes on the server.
 *
 * Sleeper asks for under 1000 calls a minute and blocks the IP past it, which would take every
 * server-side feature down with it. One cross-league view of a long-time player is ~1,700 calls
 * cold (75 league-seasons of ~22 each), and the box answers in ~30 ms, so unpaced it would make
 * them in well under a minute. The bucket holds the average to `perSecond` and lets a short burst
 * through, so a one-league view still loads at once.
 *
 * Takes queue in order, so two cold loads share the budget rather than doubling it.
 */
export type Pacer = { take(n: number): Promise<void> };

export function makePacer(
  perSecond: number,
  burst: number,
  clock: { now: () => number; sleep: (ms: number) => Promise<void> } = {
    now: () => Date.now(),
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  },
): Pacer {
  let tokens = burst;
  let at = clock.now();
  let queue: Promise<void> = Promise.resolve();
  const refill = () => {
    const now = clock.now();
    tokens = Math.min(burst, tokens + ((now - at) / 1000) * perSecond);
    at = now;
  };
  return {
    take(n: number): Promise<void> {
      const turn = queue.then(async () => {
        refill();
        // A take bigger than the bucket waits for a full one and goes into debt, which the next
        // take then waits out: the average holds either way.
        const need = Math.min(n, burst) - tokens;
        if (need > 0) {
          await clock.sleep(Math.ceil((need / perSecond) * 1000));
          refill();
        }
        tokens -= n;
      });
      queue = turn.catch(() => undefined);
      return turn;
    },
  };
}

/**
 * 12 a second is 720 a minute, which leaves room under Sleeper's 1000 for everything else the
 * server fetches at the same time (the play poller, other bot commands).
 */
export const sleeperPace = makePacer(12, 60);
