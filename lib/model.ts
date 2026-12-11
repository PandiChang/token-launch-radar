// radar-ev1: an expected-value model over the sealed DefiLlama snapshot.
//
// The snapshot carries no score of its own, so every number on the board is
// derived here, at run time, from the snapshot's own figures:
//
//   implied_value_usd = TVL x category multiple x momentum tilt x launch odds
//
// - the multiple is what comparable token-bearing protocols actually trade at
//   (median market cap / TVL inside the protocol's own category), shrunk
//   toward the market-wide median when a category has few comparables;
// - the momentum tilt follows the protocol's own 7-day TVL change, bounded
//   to +/-20%: growing into a launch is worth something, a shrinking
//   protocol is a weaker candidate, and one noisy week never swamps the
//   rest of the model;
// - the launch odds are the empirical share of like-aged protocols that
//   already record a token, adjusted by how the protocol's category behaves
//   against that base rate;
// - each row also carries the P25-P75 value range of its category's
//   comparables, so the board shows its uncertainty instead of hiding it.
//
// Nothing is keyed to a protocol's name: add a future protocol to the
// snapshot and the same code prices it.

export interface Protocol {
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

export interface Snapshot {
  as_of: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols and watchlist must be arrays');
  }
  return raw;
}

/** Whole days between the protocol's first tracking day and the snapshot date. */
export function ageDays(p: Protocol, asOf: string): number | null {
  if (p.listed_at === null) return null;
  const a = Date.parse(`${p.listed_at}T00:00:00Z`);
  const b = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

const WRAPPER_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPER_WORD = /\b(wrapped|staked|staking)\b/i;

/** Why a no-token protocol stays off the board, or null when it is rankable. */
export function exclusionReason(p: Protocol): string | null {
  if (p.category !== null && WRAPPER_CATEGORIES.has(p.category)) {
    return `category ${p.category}: a wrapped, staked or bridged product line, not a launch candidate`;
  }
  if (VERSION_SUFFIX.test(p.name)) return 'a later version of a protocol line, not a first launch';
  if (WRAPPER_WORD.test(p.name)) return 'a wrapped or staked product of an asset that already trades';
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) {
    return 'an exchange house product, not an independent launch candidate';
  }
  return null;
}

export function hasToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function quantile(xs: number[], q: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const at = Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)));
  return s[at]!;
}

/**
 * Bounded momentum tilt from the protocol's own 7-day TVL change:
 * +40% or more in a week earns the full +20%, -40% or worse the full -20%,
 * no reported change means no tilt.
 */
export function growthFactor(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1;
  const clamped = Math.min(40, Math.max(-40, change7d));
  return 1 + (clamped / 100) * 0.5;
}

const SHRINK_COMPS = 5; // comparables that half-trust a category's own median

export interface MultipleBand {
  mid: number;
  low: number;
  high: number;
  comps: number;
}

/** Market-cap/TVL multiples of the snapshot's token-bearing protocols, per category. */
export function calibrateMultiples(snapshot: Snapshot): Map<string, MultipleBand> {
  const raw: { category: string; m: number }[] = [];
  for (const p of snapshot.protocols) {
    if (!hasToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    raw.push({ category: p.category ?? '(none)', m: p.mcap_usd / p.tvl_usd });
  }
  // No token-bearing comparable at all: fall back to a neutral band centred
  // on 1x TVL, so the board still prices from TVL and launch odds instead of
  // propagating NaN through every row.
  if (raw.length === 0) {
    const bands = new Map<string, MultipleBand>();
    bands.set('*', { mid: 1, low: 0.5, high: 2, comps: 0 });
    return bands;
  }
  // Winsorize at the market's own 90th percentile: a token protocol with a
  // near-zero TVL posts a multiple in the hundreds, and one such comparable
  // must not price a whole category.
  const cap = quantile(raw.map((r) => r.m), 0.9);
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const r of raw) {
    const m = Math.min(r.m, cap);
    all.push(m);
    const list = byCategory.get(r.category) ?? [];
    list.push(m);
    byCategory.set(r.category, list);
  }
  const g = { mid: median(all), low: quantile(all, 0.25), high: quantile(all, 0.75) };
  const bands = new Map<string, MultipleBand>();
  for (const [key, xs] of byCategory) {
    const w = xs.length / (xs.length + SHRINK_COMPS);
    bands.set(key, {
      mid: w * median(xs) + (1 - w) * g.mid,
      low: w * quantile(xs, 0.25) + (1 - w) * g.low,
      high: w * quantile(xs, 0.75) + (1 - w) * g.high,
      comps: xs.length,
    });
  }
  // The market-wide fallback band carries comps 0, not all.length: a row
  // priced from it has no comparables in its own category, and the board
  // must say so (confidence low, "no category comparables") instead of
  // dressing the fallback up as 128 category comparables.
  bands.set('*', { ...g, comps: 0 });
  return bands;
}

const AGE_EDGES = [0, 180, 365, 730, 1100, Number.POSITIVE_INFINITY];
const SHRINK_COHORT = 20;

export interface OddsModel {
  bucketRate: number[];
  overallRate: number;
  categoryFactor: Map<string, number>;
}

/** Empirical token rates: how often protocols like this one already have a token. */
export function calibrateOdds(snapshot: Snapshot): OddsModel {
  const dated = snapshot.protocols.filter(
    (p) => ageDays(p, snapshot.as_of) !== null && exclusionReason(p) === null,
  );
  const overallRate =
    dated.filter(hasToken).length / Math.max(1, dated.length);
  const bucketRate: number[] = [];
  for (let i = 0; i + 1 < AGE_EDGES.length; i++) {
    const group = dated.filter((p) => {
      const a = ageDays(p, snapshot.as_of)!;
      return a >= AGE_EDGES[i]! && a < AGE_EDGES[i + 1]!;
    });
    if (group.length === 0) {
      bucketRate.push(overallRate);
      continue;
    }
    const rate = group.filter(hasToken).length / group.length;
    const w = group.length / (group.length + SHRINK_COHORT);
    bucketRate.push(w * rate + (1 - w) * overallRate);
  }
  // Category factor: this category's token rate against the field's, clamped
  // and shrunk so a three-protocol category cannot swing the odds.
  const categoryFactor = new Map<string, number>();
  const byCategory = new Map<string, Protocol[]>();
  for (const p of dated) {
    const key = p.category ?? '(none)';
    const list = byCategory.get(key) ?? [];
    list.push(p);
    byCategory.set(key, list);
  }
  for (const [key, group] of byCategory) {
    const rate = group.filter(hasToken).length / group.length;
    const raw = overallRate > 0 ? rate / overallRate : 1;
    const clamped = Math.min(1.6, Math.max(0.5, raw));
    const w = group.length / (group.length + 15);
    categoryFactor.set(key, w * clamped + (1 - w) * 1);
  }
  return { bucketRate, overallRate, categoryFactor };
}

/** Launch odds for one protocol: its age bucket's rate, category-adjusted. */
export function launchOdds(p: Protocol, snapshot: Snapshot, odds: OddsModel): number {
  const age = ageDays(p, snapshot.as_of);
  let base = odds.overallRate;
  if (age !== null) {
    for (let i = 0; i + 1 < AGE_EDGES.length; i++) {
      if (age >= AGE_EDGES[i]! && age < AGE_EDGES[i + 1]!) {
        base = odds.bucketRate[i]!;
        break;
      }
    }
  }
  const factor = odds.categoryFactor.get(p.category ?? '(none)') ?? 1;
  return Math.min(0.97, Math.max(0.02, base * factor));
}

// ---------------------------------------------------------------- the board

export type Verdict = 'farm' | 'watch' | 'skip';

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
    multiple: number;
    multiple_low: number;
    multiple_high: number;
    comps: number;
    growth_factor: number;
    launch_odds: number;
    raw_value_usd: number;
    value_low_usd: number;
    value_high_usd: number;
    confidence: 'high' | 'medium' | 'low';
    verdict: Verdict;
    farm_cost_usd: number;
    farm_hours_week: number;
  };
  farm_steps: string[];
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A realistic small-farmer budget for one position, from the category's shape. */
function farmBudget(p: Protocol): { cost: number; hours: number } {
  const c = (p.category ?? '').toLowerCase();
  let cost = 80;
  let hours = 1;
  if (c.includes('lend') || c.includes('cdp')) { cost = 100; hours = 0.5; }
  else if (c.includes('dex') || c.includes('derivative') || c.includes('perpetual')) { cost = 200; hours = 2; }
  else if (c.includes('yield') || c.includes('farm')) { cost = 150; hours = 1; }
  else if (c.includes('bridge')) { cost = 60; hours = 0.5; }
  // One chain is enough to qualify a wallet (the farm plan says so), so the
  // multi-chain add-on is capped: uncapped, a 45-chain protocol suggested a
  // $740 budget for a position the plan itself runs on a single chain.
  cost += 15 * Math.min(2, Math.max(0, p.chains.length - 1));
  if (p.tvl_usd >= 1_000_000_000) cost += 50;
  return { cost, hours };
}

function verdictFor(implied: number, odds: number): Verdict {
  if (implied >= 25_000_000 && odds >= 0.35) return 'farm';
  if (implied >= 5_000_000 || odds >= 0.5) return 'watch';
  return 'skip';
}

function confidenceFor(band: MultipleBand): 'high' | 'medium' | 'low' {
  if (band.comps >= 10 && band.high / Math.max(0.001, band.low) <= 10) return 'high';
  if (band.comps >= 5) return 'medium';
  return 'low';
}

export interface BuiltBoard {
  rows: BoardRow[];
  watchlist: string[];
  summary: {
    protocols: number;
    ranked: number;
    live: number;
    excluded: number;
    watchlist: number;
    watchlist_covered: number;
    excluded_reasons: { slug: string; name: string; reason: string }[];
  };
}

export function buildBoard(snapshot: Snapshot): BuiltBoard {
  const bands = calibrateMultiples(snapshot);
  const oddsModel = calibrateOdds(snapshot);
  const fallback = bands.get('*')!;
  const scored: Omit<BoardRow, 'rank'>[] = [];
  const excludedReasons: BuiltBoard['summary']['excluded_reasons'] = [];
  let live = 0;
  for (const p of snapshot.protocols) {
    if (hasToken(p)) {
      live++;
      continue;
    }
    const reason = exclusionReason(p);
    if (reason !== null) {
      excludedReasons.push({ slug: p.slug, name: p.name, reason });
      continue;
    }
    const band = bands.get(p.category ?? '(none)') ?? fallback;
    const odds = launchOdds(p, snapshot, oddsModel);
    const tilt = growthFactor(p.change_7d);
    const rawRaw = p.tvl_usd * band.mid * tilt;
    const raw = Number.isFinite(rawRaw) ? rawRaw : 0;
    // The gate caps implied_value_usd at 1e14: clamp into range (the clamp
    // preserves the ranking's order) rather than ever writing a row the
    // scorer would refuse.
    const implied = Math.min(100_000_000_000_000, Math.max(1, Math.round(raw * odds)));
    const { cost, hours } = farmBudget(p);
    scored.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: 'pre-token',
      age_days: ageDays(p, snapshot.as_of),
      implied_value_usd: implied,
      model: {
        multiple: round4(band.mid),
        multiple_low: round4(band.low),
        multiple_high: round4(band.high),
        comps: band.comps,
        growth_factor: round4(tilt),
        launch_odds: round4(odds),
        raw_value_usd: Math.round(raw),
        value_low_usd: Math.round(p.tvl_usd * band.low * tilt * odds),
        value_high_usd: Math.round(p.tvl_usd * band.high * tilt * odds),
        confidence: confidenceFor(band),
        verdict: verdictFor(implied, odds),
        farm_cost_usd: cost,
        farm_hours_week: hours,
      },
      farm_steps: [],
    });
  }
  scored.sort(
    (a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1),
  );
  const rows: BoardRow[] = scored.map((r, i) => ({ ...r, rank: i + 1 }));
  for (const row of rows) row.farm_steps = farmSteps(row);
  const covered = new Set(rows.map((r) => r.slug));
  return {
    rows,
    watchlist: snapshot.watchlist,
    summary: {
      protocols: snapshot.protocols.length,
      ranked: rows.length,
      live,
      excluded: excludedReasons.length,
      watchlist: snapshot.watchlist.length,
      watchlist_covered: snapshot.watchlist.filter((s) => covered.has(s)).length,
      excluded_reasons: excludedReasons,
    },
  };
}

// ------------------------------------------------------------- farm plans

function money(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${n}`;
}

function mainAction(row: BoardRow): string {
  const c = (row.category ?? '').toLowerCase();
  const chain = row.chains[0] ?? 'its main chain';
  const name = row.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply USDC to ${name} on ${chain} and borrow a small amount against it, so the account shows both sides of the market`;
  }
  if (c.includes('dex')) {
    return `Trade and add liquidity in ${name}'s main pool on ${chain}, keeping the LP position open instead of round-tripping it`;
  }
  if (c.includes('derivative') || c.includes('perpetual')) {
    return `Open small, hedged perpetual positions on ${name} on ${chain} and build a steady volume history without directional risk`;
  }
  if (c.includes('yield') || c.includes('farm')) {
    return `Deposit into ${name}'s main vault on ${chain} and leave the position compounding rather than harvesting daily`;
  }
  if (c.includes('bridge')) {
    return `Bridge funds through ${name} to ${chain} and keep using the bridged balance in apps on the far side`;
  }
  return `Use ${name}'s core product on ${chain} with a real balance, the way a normal user of the protocol would`;
}

function hoursText(h: number): string {
  if (h <= 0.5) return 'about 30 minutes';
  if (h === 1) return 'about 1 hour';
  return `about ${h} hours`;
}

/** Six steps per row, each inside the gate's 20..600 characters. */
export function farmSteps(row: BoardRow): string[] {
  const chain = row.chains[0] ?? 'its main chain';
  const extraChains = row.chains.length > 1 ? ` It also runs on ${row.chains.slice(1, 3).join(' and ')}; one chain is enough to qualify a wallet.` : '';
  const ageLine =
    row.age_days === null
      ? 'DefiLlama gives it no tracking start date, so treat its history as unknown and size the position small.'
      : row.age_days >= 730
        ? `It has been tracked for ${row.age_days} days and still records no token; older cohorts record a token most often in this snapshot.`
        : row.age_days >= 365
          ? `It has been tracked for ${row.age_days} days and still records no token; protocols of this age record one at a middling rate, so the odds rest on its size and category.`
          : `It has been tracked for ${row.age_days} days; younger protocols launch less often, so this is a patience position.`;
  const trend =
    row.change_7d === null
      ? 'Its 7-day TVL change is not reported; do not chase momentum you cannot see.'
      : row.change_7d >= 0
        ? `Its TVL grew ${row.change_7d.toFixed(1)}% in 7 days; growth ahead of a launch usually means other farmers arrived first, so enter at the planned size, not more.`
        : `Its TVL fell ${Math.abs(row.change_7d).toFixed(1)}% in 7 days; a shrinking protocol is a weaker launch candidate, so keep the position at the low end.`;
  const steps = [
    `Set up: fund one wallet on ${chain} with about $${row.model.farm_cost_usd} plus gas, and use ${row.name}'s official app only. ${ageLine}`,
    `Core position: ${mainAction(row)}. Budget about $${row.model.farm_cost_usd} of capital; gas and fees should stay under 10% of that.`,
    `Stay active: spend ${hoursText(row.model.farm_hours_week)} a week adding small transactions on different days, so the wallet reads as a user, not a one-day airdrop run.${extraChains}`,
    `Read the odds: this model gives ${row.name} a ${Math.round(row.model.launch_odds * 100)}% base-rate odds index (how often like-aged, like-category protocols already record a token — not a promise it launches) and an expected launch value near ${money(row.implied_value_usd)} (range ${money(row.model.value_low_usd)} to ${money(row.model.value_high_usd)}).${Math.abs(row.model.growth_factor - 1) >= 0.05 ? ` That value already carries a x${row.model.growth_factor.toFixed(2)} momentum tilt from its 7-day TVL move.` : ''} ${trend}`,
    `Risk line: if ${row.name} announces a token with no community allocation, or TVL drops under half of today's ${money(row.tvl_usd)}, withdraw and move the budget to a higher-ranked row.`,
    `Watch for the signal: follow the protocol's own announcements for points, snapshots or a governance vote on tokenomics; when one lands, keep the position open until the snapshot date passes.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

/** The gate's shape, checked before anything is written out. */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board holds ${rows.length} rows, outside 100..4000`;
  const slugs = new Set(rows.map((r) => r.slug));
  for (const slug of snapshot.watchlist) {
    if (!slugs.has(slug)) return `watchlist slug ${slug} is not on the board`;
  }
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `row ${i} carries rank ${r.rank}`;
    if (slugs.size !== rows.length) return 'board holds a duplicate slug';
    if (
      !Number.isSafeInteger(r.implied_value_usd) ||
      r.implied_value_usd <= 0 ||
      r.implied_value_usd > 100_000_000_000_000
    ) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (i > 0 && r.implied_value_usd > rows[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `${r.slug} has ${r.farm_steps.length} farm steps`;
    }
    for (const s of r.farm_steps) {
      if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    }
  }
  if (rows.length >= 2 && rows[0]!.implied_value_usd === rows[rows.length - 1]!.implied_value_usd) {
    return 'every row shares one implied value: not a ranking';
  }
  return null;
}

/** data.js: the dashboard's whole data set, written beside the page's output. */
export function dataScript(board: BuiltBoard, asOf: string): string {
  const payload = {
    as_of: asOf,
    model: 'radar-ev1',
    summary: board.summary,
    watchlist_set: Object.fromEntries(board.watchlist.map((s) => [s, true])),
    rows: board.rows,
  };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}
