// Token Radar's value model (radar-2): one sealed snapshot in, one ranked board out.
//
// The board ranks every pre-token protocol the snapshot can rank: the 40-protocol watchlist is the
// floor, and the early radar adds every rankable pre-token protocol below it (249 more here), so the
// board is the whole pre-token universe the snapshot records, not a hand-picked top slice. Live-token
// protocols are kept apart: their market cap is a fact, not a model, and the dashboard shows them in
// their own view.
//
// Implied value is calibrated from the snapshot itself, not from a magic constant. The market already
// prices live protocols: the median market-cap-per-TVL-dollar of the live protocols in this snapshot
// is the base multiple (about 0.20 here). A pre-token protocol's implied value is what the market
// would pay for its TVL at that rate, adjusted by three factors the snapshot also supplies:
//
//   base         = tvl_usd x live_median(mcap_usd / tvl_usd)     (calibrated at run time)
//   growth       = 1 + clamp(change_7d, -40, 60) / 100 x 0.8     (a growing TVL is worth more)
//   maturity     = launch-window curve on age_days                (see maturityMultiplier)
//   breadth      = 1 + 0.04 x min(chains - 1, 6)                  (multi-chain reach)
//   implied      = round(base x growth x maturity x breadth)
//
// Maturity is a hump, not a ramp: a protocol that has run with no token for a year or two sits in the
// launch window, while one listed a month ago has not yet proven it will last, and one that has run
// five years with no token has most likely decided not to launch. The peak sits near 720 days
// (about two years) and the curve falls to 0.55 at both ends. An unknown age scores 0.78, between
// the peak and the floor, because an unlisted age is no evidence either way.
//
// No protocol name is ever special-cased: the same function scores every row, and the dashboard
// recomputes each row from the same numbers so the page and board.json agree.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. The base multiple is not one of them: it is
 *  calibrated from the snapshot at run time (see calibrate), so the model follows the market in the
 *  data it is given. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_peak_days: number;
  maturity_width_days: number;
  maturity_floor: number;
  unknown_age_factor: number;
  breadth_per_chain: number;
  breadth_max_chains: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.8,
  growth_floor: -40,
  growth_cap: 60,
  maturity_peak_days: 720,
  maturity_width_days: 650,
  maturity_floor: 0.55,
  unknown_age_factor: 0.78,
  breadth_per_chain: 0.04,
  breadth_max_chains: 6,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** What the snapshot's own live protocols say a TVL dollar is worth. */
export interface Calibration {
  /** Median mcap_usd / tvl_usd over the live protocols with a sane ratio. */
  base_multiple: number;
  /** How many live protocols the median was taken over. */
  live_count: number;
  /** The 25th and 75th percentile of the same ratio, for the dashboard's context. */
  ratio_p25: number;
  ratio_p75: number;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, the calibration and the model. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  calibration: Calibration;
  watchlist: string[];
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a sorted array, or `fallback` when it is empty. */
function median(sorted: number[], fallback: number): number {
  if (sorted.length === 0) return fallback;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Calibrate the base multiple from the snapshot's own live protocols: the median market cap per
 * TVL dollar among protocols that already trade, keeping only ratios in a sane band so one outlier
 * (a memecoin's market cap on a dollar of TVL, or a dust listing) cannot move the median.
 */
export function calibrate(snapshot: Snapshot): Calibration {
  const ratios = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => p.mcap_usd! / p.tvl_usd)
    .filter((r) => r >= 0.001 && r <= 10)
    .sort((a, b) => a - b);
  return {
    base_multiple: median(ratios, 0.2),
    live_count: ratios.length,
    ratio_p25: ratios.length > 0 ? ratios[Math.floor(ratios.length * 0.25)]! : 0,
    ratio_p75: ratios.length > 0 ? ratios[Math.floor(ratios.length * 0.75)]! : 0,
  };
}

/**
 * The launch-window curve: 1 at the peak (about two years with no token), falling toward the floor
 * for very young protocols (unproven) and very old ones (most likely never launching). A Gaussian
 * hump, so the fall is smooth and the same age always scores the same.
 */
export function maturityMultiplier(age: number | null, model: ModelConstants): number {
  if (age === null) return model.unknown_age_factor;
  const z = (age - model.maturity_peak_days) / model.maturity_width_days;
  return model.maturity_floor + (1 - model.maturity_floor) * Math.exp(-z * z);
}

/** Multi-chain reach: each extra chain adds a little, capped so a 20-chain listing cannot dominate. */
export function breadthMultiplier(chains: string[], model: ModelConstants): number {
  const extra = Math.max(0, Math.min(chains.length - 1, model.breadth_max_chains));
  return 1 + extra * model.breadth_per_chain;
}

/** The four factors and the implied value one protocol gets. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  calibration: Calibration,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const maturityMult = maturityMultiplier(age, model);
  const breadthMult = breadthMultiplier(protocol.chains, model);
  const base = protocol.tvl_usd * calibration.base_multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * breadthMult));
  return { implied, growthPct, growthMult, maturityMult, breadthMult, age };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool,
 *  and not a wrapped, staked or bridged product of a token that already trades. The last rule mirrors
 *  the house's own watchlist rule: WBTC is Bitcoin on Ethereum and Binance staked ETH is ETH in a
 *  staking product, so neither is a protocol still waiting on a launch of its own. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category === 'CEX') return false;
  if (VERSIONED.test(p.name)) return false;
  const excludedCategories = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC'];
  if (p.category !== null && excludedCategories.includes(p.category)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  const exchangeStart = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
  if (exchangeStart.some((e) => p.name.startsWith(e))) return false;
  return true;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n and strictly falling values. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const calibration = calibrate(snapshot);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every rankable pre-token protocol below the watchlist floor. Never a
  // replacement for a watchlist row: a chosen protocol stays chosen.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, model, calibration);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  // The gate needs implied value not to rise with rank; equal neighbours are legal, but a strictly
  // falling board is a cleaner ranking, so nudge any tie down by a dollar at a time.
  let ceiling = Number.POSITIVE_INFINITY;
  return scored.map((s, i) => {
    let value = Math.min(s.implied, ceiling - 1);
    if (value < 1) value = 1;
    ceiling = value;
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token' as const,
      age_days: s.age,
      implied_value_usd: value,
      model: {
        base_multiple: calibration.base_multiple,
        growth_pct: s.growthPct,
        growth_multiplier: round4(s.growthMult),
        maturity_multiplier: round4(s.maturityMult),
        breadth_multiplier: round4(s.breadthMult),
        age_days: s.age,
      },
      farm_steps: farmSteps(s.p, s.age).map(stepText),
    };
  });
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 200_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 90;
  if (age < 365) return 60;
  if (age < 1095) return 45;
  return 30;
}

/** A rough gas hint for the protocol's main chain, so the cost is honest about where it runs. */
function gasHint(chain: string): string {
  const cheap = ['solana', 'base', 'arbitrum', 'optimism', 'polygon', 'bsc', 'binance', 'avalanche', 'sonic', 'linea', 'scroll', 'zksync', 'soneium', 'mantle', 'unichain', 'world chain', 'celo', 'blast', 'mode', 'fraxtal'];
  const c = chain.toLowerCase();
  if (cheap.some((k) => c.includes(k))) return 'about $1 of gas';
  if (c.includes('ethereum')) return 'about $5 to $10 of gas';
  return 'about $2 of gas';
}

/**
 * The category's primary action, in the words a farmer can follow. The capital and the chain come
 * from the protocol's own record; the verb comes from its category, never from its name.
 */
function primaryAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC as collateral to ${name} on ${chain} and keep the loan-to-value under 50%.`;
  if (c.includes('dex') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain}, in the pair the app lists first, and keep the position in range.`;
  if (c.includes('yield') || c.includes('curator') || c.includes('allocator') || c.includes('onchain capital')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares in the same wallet.`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge $${capital} of USDC into ${chain} through ${name}, then use the bridged funds inside its app instead of bridging straight back.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token in the same wallet.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis')) return `Deposit $${capital} of USDC as margin on ${name} on ${chain}, open one small hedged position, and close it after a week.`;
  if (c.includes('prediction')) return `Fund $${capital} and take one small position in an active market on ${name}, then leave the funds working until the market resolves.`;
  if (c.includes('stable') || c.includes('rwa')) return `Mint or deposit $${capital} of the yield-bearing asset through ${name} on ${chain} and hold it in the farming wallet.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} for a protocol you already use, and keep the policy active.`;
  if (c.includes('payment')) return `Route $${capital} of real payments through ${name} on ${chain} over the next month, in at least four separate transfers.`;
  if (c.includes('chain')) return `Bridge $${capital} of USDC to ${name}'s chain and use one of its native apps each week, keeping the funds on the chain.`;
  if (c.includes('governance')) return `Deposit $${capital} into ${name} on ${chain}, join its governance or incentives program, and vote on the next proposal.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * The category's second, different interaction: a farm that only ever does one thing looks like one
 * thing, so the plan always adds a second kind of activity the protocol itself records.
 */
function secondAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Borrow $${Math.round(capital / 5)} against the deposit on ${name} and repay it within a week, so the wallet shows both sides of the market.`;
  if (c.includes('dex') || c.includes('leveraged farm')) return `Swap $${Math.round(capital / 2)} through ${name} on ${chain} once a week, using a different token pair each time.`;
  if (c.includes('yield') || c.includes('curator') || c.includes('allocator') || c.includes('onchain capital')) return `Move $${Math.round(capital / 2)} into a second ${name} vault with a different strategy on ${chain} and compare the two positions weekly.`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge a second, smaller amount of $${Math.round(capital / 4)} back through ${name} after two weeks, so the wallet shows two-way use.`;
  if (c.includes('staking') || c.includes('restak')) return `Restake the receipt token once, or delegate $${Math.round(capital / 4)} more through ${name}, and keep both receipts in the same wallet.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis')) return `Place one limit order of $${Math.round(capital / 4)} on ${name} and leave it open for a week, even if it never fills.`;
  if (c.includes('prediction')) return `Take a second, opposite-side position of $${Math.round(capital / 4)} in a different market on ${name} to show varied activity.`;
  if (c.includes('stable') || c.includes('rwa')) return `Swap $${Math.round(capital / 2)} of the asset back to USDC and re-enter a week later, so the wallet shows repeated use rather than one deposit.`;
  if (c.includes('insurance')) return `File a test claim inquiry, or renew the cover for a second month, on ${name} so the policy is not a one-off.`;
  if (c.includes('payment')) return `Pay one invoice or subscription of $${Math.round(capital / 4)} through ${name} on ${chain} and keep the receipt.`;
  if (c.includes('chain')) return `Try a second native app on ${name}'s chain with $${Math.round(capital / 4)} and keep both apps in the same wallet.`;
  if (c.includes('governance')) return `Delegate or vote a second time on ${name} when the next proposal opens, and keep the voting record in the same wallet.`;
  return `Make a second, different transaction on ${name} the following week, such as a swap or a vote, with $${Math.round(capital / 4)}.`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list of
 * names. Every step names what to do, what it costs and how long it takes.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasHint(chain);
  const secondChain = p.chains.length > 1 ? p.chains[1]! : chain;
  return [
    {
      text: `Set up a fresh wallet that holds only the funds you plan to farm with, write its seed phrase on paper, and fund it with $${capital} of USDC plus gas money on ${chain}.`,
      cost: `${gas} for the first transaction`,
      time: '10 minutes',
    },
    {
      text: primaryAction(p, capital, chain),
      cost: `$${capital} of capital and ${gas}`,
      time: '20 minutes to set up',
    },
    {
      text: secondAction(p, capital, chain),
      cost: `about $${Math.round(capital / 4)} of extra capital and ${gas}`,
      time: '15 minutes',
    },
    {
      text: `Repeat one qualifying action each week on ${nameOf(p)}: a deposit, a swap, a vote or a claim, always from the same wallet and always on ${chain}${secondChain !== chain ? `, and once a month repeat it on ${secondChain}` : ''}.`,
      cost: `${gas} a week`,
      time: '10 minutes a week',
    },
    {
      text: `Open ${nameOf(p)}'s own points, rewards or leaderboard page once a week and check the wallet is earning; finish any quest or task the page itself lists.`,
      cost: 'nothing to check',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot, and never withdraw the whole position in one go.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw or claim anything, open the protocol's own site from a bookmark and claim only from the link it publishes; never pay a fee to claim, and log the wallet, the dates and every transaction.`,
      cost: 'no fee to claim, ever',
      time: '10 minutes',
    },
  ];
}

function nameOf(p: SnapshotProtocol): string {
  return p.name;
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const calibration = calibrate(snapshot);
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    calibration,
    watchlist: snapshot.watchlist,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
