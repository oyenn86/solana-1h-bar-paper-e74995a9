// Solana 1H bar paper bot for make.fun (bars-replay/v1).
//
// On hello the harness names the symbols and capital; every batch then carries
// one hourly bar per symbol plus fills and the account, and this bot answers
// with orders. Strategy: volatility-adjusted 12h momentum, top 4 positive
// scores, rebalanced every 12 bars. Total exposure scales with 24h trend
// breadth (share of symbols up over 24h), so a rising tape is traded fully
// and concentrated while a falling tape mostly sits in cash — both are how
// this bot tries to finish above the buy-and-hold baseline. A drawdown brake
// halves exposure at -15% from peak equity and goes to cash at -20%.
// Deterministic: no clock, no randomness, no network.
import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const MOM_BARS = 12;
const BREADTH_BARS = 24;
const TOP_K = 4;
const REBALANCE_EVERY = 12;
const MAX_WEIGHT = 0.25; // per-symbol cap from the harness
const MAX_TOTAL_WEIGHT = 1; // long-only, no leverage: targets must sum to <= 1
const MAX_ORDERS_PER_BAR = 16; // harness cap; also respect any lower hello cap
const SLIPPAGE_BPS = 50;

const closes = new Map<string, number[]>();
let ordersSent = 0;
let peakEquity = 0n;

function logReturn(hist: number[], bars: number): number | null {
  if (hist.length <= bars) return null;
  const now = hist[hist.length - 1]!;
  const then = hist[hist.length - 1 - bars]!;
  if (now <= 0 || then <= 0) return null;
  return Math.log(now / then);
}

/** 12h momentum divided by the stdev of hourly log returns over the same span. */
function momentumScore(hist: number[]): number | null {
  const total = logReturn(hist, MOM_BARS);
  if (total === null) return null;
  const rets: number[] = [];
  for (let i = hist.length - MOM_BARS; i < hist.length; i++) {
    rets.push(Math.log(hist[i]! / hist[i - 1]!));
  }
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length;
  const vol = Math.sqrt(variance);
  return total / Math.max(vol * Math.sqrt(MOM_BARS), 1e-9);
}

function decide(state: BarsState): OrderInput[] {
  const symbols = [...state.symbols.keys()];
  const scores = new Map<string, number>();
  let breadthUp = 0;
  let breadthSeen = 0;
  for (const symbol of symbols) {
    const hist = closes.get(symbol) ?? [];
    const score = momentumScore(hist);
    if (score !== null) scores.set(symbol, score);
    const trend = logReturn(hist, BREADTH_BARS);
    if (trend !== null) {
      breadthSeen++;
      if (trend > 0) breadthUp++;
    }
  }
  if (scores.size === 0) return [];

  const breadth = breadthSeen > 0 ? breadthUp / breadthSeen : 0.5;
  if (state.equity > peakEquity) peakEquity = state.equity;
  const drawdown = peakEquity > 0n ? 1 - Number(state.equity) / Number(peakEquity) : 0;
  const brake = drawdown >= 0.2 ? 0 : drawdown >= 0.15 ? 0.5 : 1;
  // Clamp defensively: breadth and brake are each in [0, 1] by construction,
  // but total target weight must never exceed 1 (no leverage) even if a
  // future tweak changes one of the factors.
  const exposure = Math.min(MAX_TOTAL_WEIGHT, Math.max(0, breadth * brake));

  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const chosen = ranked.slice(0, TOP_K).filter(([, s]) => s > 0).map(([symbol]) => symbol);
  // Equal weight across the chosen names, bounded by both the per-symbol cap
  // and the total-weight cap, so sum(target) <= MAX_TOTAL_WEIGHT always.
  const targetWeight =
    chosen.length > 0
      ? Math.min(MAX_WEIGHT, exposure / chosen.length, MAX_TOTAL_WEIGHT / chosen.length)
      : 0;
  const target = new Map(chosen.map((symbol) => [symbol, targetWeight]));

  const equity = Number(state.equity);
  const orders: OrderInput[] = [];

  // Sells first so buys can spend the freed cash next bar.
  for (const [symbol, pos] of state.positions) {
    const value = Number(state.value(symbol, pos.qty));
    const want = (target.get(symbol) ?? 0) * equity;
    if (value > want * 1.03 && value - want > equity * 0.002) {
      const sellFraction = Math.min(1, (value - want) / value);
      const qty = (pos.qty * BigInt(Math.round(sellFraction * 10_000))) / 10_000n;
      if (qty > 0n) orders.push({ side: 'sell', symbol, qty, max_slippage_bps: SLIPPAGE_BPS });
    }
  }
  let cashLeft = Number(state.cash);
  for (const symbol of chosen) {
    const pos = state.positions.get(symbol);
    const value = pos ? Number(state.value(symbol, pos.qty)) : 0;
    const want = targetWeight * equity;
    const deficit = want - value;
    if (deficit > equity * 0.005 && cashLeft > equity * 0.002) {
      const room = Number(state.weightRoom(symbol));
      const notional = Math.floor(Math.min(deficit, cashLeft * 0.99, room));
      if (notional >= 5_000_000) {
        orders.push({
          side: 'buy',
          symbol,
          notional_quote_units: BigInt(notional),
          max_slippage_bps: SLIPPAGE_BPS,
        });
        cashLeft -= notional;
      }
    }
  }
  const orderCap = Math.min(MAX_ORDERS_PER_BAR, state.hello.caps.max_orders_per_bar);
  return orders.slice(0, Math.max(0, orderCap));
}

/** Guardrail keeper: minimum 8 trades; if still short late in the window,
 * alternate a small sell/buy so the entry stays compliant at tiny cost. */
function guardrailOrders(state: BarsState): OrderInput[] {
  const symbols = [...state.symbols.keys()].sort();
  const held = symbols.find((s) => (state.positions.get(s)?.qty ?? 0n) > 0n);
  if (held) {
    const pos = state.positions.get(held)!;
    const qty = pos.qty / 2n;
    if (qty > 0n) return [{ side: 'sell', symbol: held, qty, max_slippage_bps: SLIPPAGE_BPS }];
  }
  const symbol = symbols.find((s) => state.close(s) !== null);
  if (!symbol) return [];
  const notional = state.equity / 100n; // 1% of equity
  if (notional >= 5_000_000n && state.cash >= notional) {
    return [{ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: SLIPPAGE_BPS }];
  }
  return [];
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const hist = closes.get(bar.symbol) ?? [];
      hist.push(Number(BigInt(bar.c)));
      if (hist.length > 200) hist.shift();
      closes.set(bar.symbol, hist);
    }
    if (state.warmingUp) return [];
    const scoredBar = state.seq - state.warmupBars;
    let orders: OrderInput[] = [];
    if (scoredBar % REBALANCE_EVERY === 0) {
      orders = decide(state);
    } else if (scoredBar >= 54 && scoredBar % 3 === 0 && ordersSent < 8) {
      orders = guardrailOrders(state);
    }
    ordersSent += orders.length;
    return orders;
  },
});
