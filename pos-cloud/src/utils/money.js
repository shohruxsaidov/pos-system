// Same rounding as backend/src/utils/money.js, so both sides agree on totals.

/** Round to whole cents, half away from zero. */
export function roundMoney(n) {
  const x = Number(n)
  if (!Number.isFinite(x)) return 0
  const cents = Number((x * 100).toPrecision(12)) // drops binary noise
  return (cents < 0 ? -Math.round(-cents) : Math.round(cents)) / 100
}

export function sumMoney(values) {
  return roundMoney(values.reduce((s, v) => s + (Number(v) || 0), 0))
}
