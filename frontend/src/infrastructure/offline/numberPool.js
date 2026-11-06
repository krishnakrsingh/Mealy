/**
 * Reserved number ranges for offline numbering (pure, no IndexedDB).
 *
 * The backend hands this terminal a range of invoice / order_token numbers
 * (`POST /sync/reserve-numbers`). Each offline sale consumes the next number
 * from the locally stored range so two terminals can never print the same
 * invoice number while offline.
 */

export const NUMBER_SERIES = Object.freeze(["invoice", "order_token", "receipt"]);

/**
 * Normalize a reserve-numbers response into a local pool record.
 * @param {object} reservation
 * @returns {object|null}
 */
export function toPoolRecord(reservation) {
  if (!reservation || !reservation.reservation_id) return null;
  const start = Number(reservation.start);
  const end = Number(reservation.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return {
    reservation_id: String(reservation.reservation_id),
    terminal_id: reservation.terminal_id || null,
    series: String(reservation.series || "invoice"),
    scope_id: reservation.scope_id || "",
    start,
    end,
    count: Number(reservation.count ?? end - start + 1),
    next: start,
    cached_at: Date.now(),
  };
}

/**
 * The next number of a pool, or null when it is exhausted.
 * @param {object} pool
 * @returns {number|null}
 */
export function peekNext(pool) {
  if (!pool) return null;
  const next = Number(pool.next ?? pool.start);
  const end = Number(pool.end);
  return Number.isFinite(next) && Number.isFinite(end) && next <= end ? next : null;
}

/**
 * Consume one number from a pool (returns a new pool with `next` advanced).
 * @param {object} pool
 * @returns {{pool:object|null, number:number|null}}
 */
export function consume(pool) {
  const number = peekNext(pool);
  if (number === null) return { pool, number: null };
  return { pool: { ...pool, next: number + 1 }, number };
}

/**
 * How many numbers are left in a pool.
 * @param {object} pool
 * @returns {number}
 */
export function remaining(pool) {
  const number = peekNext(pool);
  if (number === null) return 0;
  return Number(pool.end) - number + 1;
}

/**
 * Pick the pool to consume for a series: the first pool with numbers left,
 * oldest first.
 * @param {object[]} pools
 * @param {string} series
 * @returns {object|null}
 */
export function selectPool(pools, series) {
  const rows = [...(pools || [])]
    .filter((pool) => pool && pool.series === series && peekNext(pool) !== null)
    .sort((a, b) => Number(a.cached_at || 0) - Number(b.cached_at || 0));
  return rows[0] || null;
}

export function reservationIdFor(terminalId, series, date = new Date()) {
  const day = date instanceof Date ? date.toISOString().slice(0, 10) : String(date).slice(0, 10);
  return `${terminalId}:${series}:${day}`;
}

export default { NUMBER_SERIES, toPoolRecord, peekNext, consume, remaining, selectPool, reservationIdFor };
