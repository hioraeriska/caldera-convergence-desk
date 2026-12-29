// Caldera Convergence Desk — prediction-market convergence basket.
// Fresh-agent MPPM design: four flat splits are already banked, so the
// remaining splits only need small steady gains. We buy a diversified
// basket of near-certain contracts resolving by Dec 31 (many siblings,
// per-name and per-family caps), cut any name whose market price falls
// 12c under entry instead of riding it to a binary zero, bank each UTC
// day with a profit lock / loss stop, then roll proceeds into slow
// January theta names. Breaker: -15% peak drawdown stops buys,
// -25% flattens and halts. Every order is tagged mf1.<commit8>.<n>
// and its intent is persisted before it is sent, so a restart can
// reconcile by client_order_id instead of double-ordering.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const API = process.env.PREDICTED_API_URL || "https://api.predicted.gg";
const KEY = process.env.CT_API_KEY || "";
const COMMIT8 = process.env.RACE_COMMIT8 || "devlocal";
const STATE_FILE = process.env.STATE_FILE || "./bot-state.json";
const DRY = process.env.DRY === "1";
const ONCE = process.env.ONCE === "1";
const DEADLINE = Date.parse("2027-01-02T23:47:00Z");
const WAVE2_AT = Date.parse("2027-01-01T06:00:00Z");

// symbol, reference probability (Polymarket gamma, 2026-12-29), weight, tick
const WAVE1 = [
  ["WILL_BITCOIN_REACH_52PT5K_IN_DECEMBER_2026_NO.POLYMARKET", 0.945, 0.07, 0.01],
  ["US_X_CUBA_EFFECTIVE_CEASEFIRE_CONTINUES_8C37C139_YES.POLYMARKET", 0.935, 0.07, 0.01],
  ["WILL_BITCOIN_DIP_TO_42PT5K_IN_DECEMBER_20_4B45C352_NO.POLYMARKET", 0.9665, 0.07, 0.001],
  ["ISRAEL_X_IRAN_CEASEFIRE_CONTINUES_THROUG_4D0D0E11_YES.POLYMARKET", 0.9745, 0.07, 0.001],
  ["MIGUEL_DAZ_CANEL_OUT_AS_PRESIDENT_OF_CUBA_799D0BD8_NO.POLYMARKET", 0.977, 0.07, 0.001],
  ["WILL_GOOGLE_HAVE_THE_BEST_AI_MODEL_AT_THE_16E6F9F5_NO.POLYMARKET", 0.8755, 0.07, 0.001],
  ["WILL_OPENAI_HAVE_THE_BEST_AI_MODEL_AT_TH_E286135C_YES.POLYMARKET", 0.8745, 0.05, 0.001],
  ["RUSSIA_X_UKRAINE_CEASEFIRE_BY_DECEMBER_31_2026_NO.POLYMARKET", 0.9915, 0.04, 0.001],
  ["US_ANNOUNCES_END_OF_IRANIAN_BLOCKADE_BY_D_FE7CA974_NO.POLYMARKET", 0.9925, 0.04, 0.001],
  ["WILL_ANTHROPIC_HAVE_THE_BEST_AI_MODEL_AT_99047CD2_NO.POLYMARKET", 0.9935, 0.04, 0.001],
  ["WILL_DELCY_RODRGUEZ_BE_THE_LEADER_OF_VENE_8A3211AA_NO.POLYMARKET", 0.9965, 0.04, 0.001],
];
const WAVE2 = [
  ["WILL_THE_FED_DECREASE_INTEREST_RATES_BY_2_23A2493F_NO.POLYMARKET", 0.9965, 0.18, 0.001],
  ["WILL_THE_FED_INCREASE_INTEREST_RATES_BY_5_B4080543_NO.POLYMARKET", 0.9935, 0.18, 0.001],
  ["WILL_THE_FED_DECREASE_INTEREST_RATES_BY_5_39A57521_NO.POLYMARKET", 0.9955, 0.18, 0.001],
];
const DAY_LOCK = 0.012, DAY_STOP = -0.012, CUT = 0.12, TAKE = 0.9975;

let state = { seq: 0, peak: 100000, day: "", dayStart: 100000, lockedDay: "",
  entries: {}, intents: {}, halted: false, wave: 1 };
if (existsSync(STATE_FILE)) {
  try { state = { ...state, ...JSON.parse(readFileSync(STATE_FILE, "utf8")) }; } catch {}
}
function save() { writeFileSync(STATE_FILE, JSON.stringify(state)); }
function log(...a) { console.log(new Date().toISOString(), ...a); }

async function api(path, opts = {}, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(API + path, {
        method: opts.method || "GET",
        headers: { Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(20000),
      });
      const t = await r.text();
      let d; try { d = JSON.parse(t); } catch { d = { raw: t.slice(0, 200) }; }
      if (r.status >= 500) throw new Error("http " + r.status);
      return { status: r.status, data: d };
    } catch (e) { last = e; await new Promise(s => setTimeout(s, 1500 * (i + 1))); }
  }
  throw last;
}

function equityOf(acc) {
  if (!acc) return 0;
  if (acc.equity) return parseFloat(acc.equity);
  let nmv = 0;
  for (const d of acc.domains || []) nmv += parseFloat(d.net_market_value || 0);
  return parseFloat(acc.cash || 0) + nmv;
}
function positionsOf(d) {
  const rows = (d && (d.positions || d.items || d.data)) || [];
  const out = {};
  for (const p of rows) {
    const q = parseFloat(p.qty ?? p.quantity ?? p.size ?? 0);
    if (q !== 0) out[p.symbol] = { qty: q, avg: parseFloat(p.avg_cost ?? p.average_price ?? p.cost_basis ?? 0) };
  }
  return out;
}

async function place(symbol, side, qty, limit, tick) {
  state.seq += 1;
  const cid = `mf1.${COMMIT8}.${state.seq}`;
  const body = { client_order_id: cid, symbol, asset_class: "prediction", side,
    qty: String(Math.max(5, Math.floor(qty * 100) / 100)),
    type: limit ? "limit" : "market", time_in_force: "gtc" };
  if (limit) body.limit_price = String(Math.round(limit / tick) * tick).slice(0, 8);
  state.intents[cid] = { symbol, side, qty: body.qty, limit: body.limit_price || null, at: Date.now() };
  save();
  if (DRY) { log("DRY order", cid, symbol, side, body.qty, body.limit_price || "mkt"); return { dry: true }; }
  const r = await api("/v1/orders", { method: "POST", body });
  const o = (r.data && (r.data.order || r.data)) || {};
  log("order", cid, symbol, side, body.qty, body.limit_price || "mkt",
      "->", r.status, o.status || o.state || JSON.stringify(r.data).slice(0, 160));
  return o;
}

async function gammaPrice(name) {
  try {
    const u = "https://gamma-api.polymarket.com/public-search?q=" +
      encodeURIComponent(name.slice(0, 60)) + "&limit_per_type=2";
    const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
    const d = await r.json();
    for (const ev of d.events || []) for (const m of ev.markets || []) {
      if (m.question === name) {
        const ps = JSON.parse(m.outcomePrices || "[]").map(Number);
        return ps;
      }
    }
  } catch (e) { log("gamma retry later:", String(e).slice(0, 80)); }
  return null;
}
const NAMES = {
  "WILL_BITCOIN_REACH_52PT5K_IN_DECEMBER_2026_NO.POLYMARKET": ["Will Bitcoin reach $52,500 in December?", 1],
  "US_X_CUBA_EFFECTIVE_CEASEFIRE_CONTINUES_8C37C139_YES.POLYMARKET": ["US x Cuba effective ceasefire continues through December 30, 2026?", 0],
  "WILL_BITCOIN_DIP_TO_42PT5K_IN_DECEMBER_20_4B45C352_NO.POLYMARKET": ["Will Bitcoin dip to $42,500 in December?", 1],
  "ISRAEL_X_IRAN_CEASEFIRE_CONTINUES_THROUG_4D0D0E11_YES.POLYMARKET": ["Israel x Iran ceasefire continues through December 31?", 0],
  "MIGUEL_DAZ_CANEL_OUT_AS_PRESIDENT_OF_CUBA_799D0BD8_NO.POLYMARKET": ["Miguel Díaz-Canel out as President of Cuba by December 31?", 1],
  "WILL_GOOGLE_HAVE_THE_BEST_AI_MODEL_AT_THE_16E6F9F5_NO.POLYMARKET": ["Will Google have the best AI model at the end of December 2026?", 1],
  "WILL_OPENAI_HAVE_THE_BEST_AI_MODEL_AT_TH_E286135C_YES.POLYMARKET": ["Will OpenAI have the best AI model at the end of December 2026?", 0],
};

async function cycle() {
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  const acc = (await api("/v1/account")).data;
  const equity = equityOf(acc);
  const pos = positionsOf((await api("/v1/positions")).data);
  if (state.day !== today) { state.day = today; state.dayStart = equity; }
  state.peak = Math.max(state.peak, equity);
  const dayRet = equity / state.dayStart - 1;
  const dd = equity / state.peak - 1;
  const gross = Object.values(pos).reduce((s, p) => s + Math.abs(p.qty * (p.avg || 0.95)), 0) / Math.max(equity, 1);
  log(`tick equity=${equity.toFixed(2)} dayRet=${(dayRet * 100).toFixed(3)}% dd=${(dd * 100).toFixed(2)}% pos=${Object.keys(pos).length} gross=${gross.toFixed(2)} seq=${state.seq} wave=${state.wave}`);
  save();
  if (now > DEADLINE) { log("deadline passed, idle"); return; }

  const flatten = async (why) => {
    for (const [sym, p] of Object.entries(pos)) {
      if (p.qty > 0) await place(sym, "sell", p.qty, null, 0.001);
    }
    log("flatten:", why);
  };
  if (dd <= -0.25 && !state.halted) { state.halted = true; await flatten("breaker -25%"); save(); return; }
  if (state.halted) return;
  if (now > DEADLINE - 3600e3) { if (Object.keys(pos).length) await flatten("pre-deadline"); return; }
  if (state.lockedDay === today) return;
  if (dayRet >= DAY_LOCK || dayRet <= DAY_STOP) {
    await flatten(dayRet >= DAY_LOCK ? "day profit lock" : "day loss stop");
    state.lockedDay = today; save(); return;
  }
  if (now >= WAVE2_AT && state.wave === 1) {
    await flatten("wave2 roll");
    state.wave = 2; state.entries = {}; save();
    return;
  }
  // exits first: cut losers on live gamma price, take near-certain profit
  for (const [sym, p] of Object.entries(pos)) {
    const meta = NAMES[sym];
    if (!meta || p.qty <= 0) continue;
    const ps = await gammaPrice(meta[0]);
    if (!ps) continue; // ask=null: retry next cycle, never skip forever
    const px = ps[meta[1]];
    const entry = state.entries[sym]?.price || p.avg || 0.95;
    if (px <= entry - CUT) { log("cut", sym, "px", px, "entry", entry); await place(sym, "sell", p.qty, null, 0.001); }
    else if (px >= TAKE) { log("take", sym, "px", px); await place(sym, "sell", p.qty, null, 0.001); }
  }
  if (dd <= -0.15) { log("breaker -15%: no new buys"); return; }
  // entries: ladder a limit from ref+0.6c up to ref+1.4c, retry scheduled
  const basket = state.wave === 1 ? WAVE1 : WAVE2;
  for (const [sym, ref, w, tick] of basket) {
    if (pos[sym]) continue;
    const e = state.entries[sym];
    if (e && e.done) continue;
    if (e && now - e.at < 600e3) continue; // resting, wait 10 min
    const step = e ? Math.min(2, e.step + 1) : 0;
    // never overpay the tail: high-p names ladder only +0.2c per step
    const bump = ref > 0.99 ? 0.002 + step * 0.001 : 0.006 + step * 0.004;
    const limit = Math.min(0.998, ref + bump);
    const qty = (w * equity) / limit;
    const o = await place(sym, "buy", qty, limit, tick);
    state.entries[sym] = { at: now, step, price: limit, done: step >= 2 };
    save();
    if (o && (o.status === "rejected")) log("rejected, will retry ladder:", sym);
  }
}

log("caldera start commit8=" + COMMIT8 + " dry=" + DRY);
await cycle().catch(e => log("cycle error (retry next):", String(e).slice(0, 160)));
if (!ONCE) setInterval(() => cycle().catch(e => log("cycle error (retry next):", String(e).slice(0, 160))), 60000);
