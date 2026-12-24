export const ATR_LENGTH = 14;

const cache = new WeakMap<object, number[]>();

/** Wilder's ATR per bar, seeded with the mean of the first `ATR_LENGTH` true ranges (NaN before that). `key` memoises the result. */
export function atrSeries(key: object, n: number, high: (i: number) => number, low: (i: number) => number, close: (i: number) => number): number[] {
  const hit = cache.get(key);
  if (hit) return hit;
  const out: number[] = new Array(n).fill(NaN);
  let sum = 0;
  let prev = NaN;
  for (let i = 0; i < n; i++) {
    const h = high(i), l = low(i);
    const tr = i === 0 ? h - l : Math.max(h - l, Math.abs(h - close(i - 1)), Math.abs(l - close(i - 1)));
    if (i < ATR_LENGTH) {
      sum += tr;
      if (i === ATR_LENGTH - 1) prev = out[i] = sum / ATR_LENGTH;
    } else prev = out[i] = (prev * (ATR_LENGTH - 1) + tr) / ATR_LENGTH;
  }
  cache.set(key, out);
  return out;
}

type Ohlc = { high: number; low: number; close: number };
export const atrOfBars = (bars: Ohlc[]) => atrSeries(bars, bars.length, (i) => bars[i].high, (i) => bars[i].low, (i) => bars[i].close);
export const atrOfMini = (b: { h: number[]; l: number[]; c: number[] }) => atrSeries(b, b.c.length, (i) => b.h[i], (i) => b.l[i], (i) => b.c[i]);

/** "49.63 (4.93%)": the ATR in rupees and as % of the close, or null while there is too little history. */
export function fmtAtr(atr: number | undefined, close: number | null | undefined): string | null {
  if (atr == null || !Number.isFinite(atr) || !close) return null;
  return `${atr.toFixed(2)} (${((atr / close) * 100).toFixed(2)}%)`;
}
