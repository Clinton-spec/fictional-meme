/* ================================================================
   PSYCHIC WINNER — MANUAL PRO  |  v4.0
   Chart-first manual terminal for 5-tick Rise/Fall.
   Entry tools (all computed on the TICK stream the contract settles on):
     EMA 21 cross · supply/demand zones · Stochastic RSI timing · Supertrend side
     + 5m/1m trend, volatility band, chop filter  → one 0-100 entry score.
   Login: Deriv OAuth 2.0 (Authorization Code + PKCE) so users show under
   "Connected applications" and your commission/markup flow applies.
   Speed: RISE + FALL quotes are pre-armed as live streams, so a click is
   one BUY round-trip (pointerdown, no click latency).
================================================================ */
"use strict";

/* ---------- CONFIG (sellers edit this block) ---------- */
const CFG = {
    APP_ID: "353LRdVIFF0qscPSnu5uM",                       // your registered Deriv App ID (= OAuth client_id). Empty = the login card asks for it.
    REDIRECT_URI: "https://clinton-spec.github.io/fictional-meme/",                 // "" = this page's own URL. Must match the URL registered with Deriv EXACTLY.
    SCOPE: "trade",                   // space-separated; only scopes your app is registered for
    AUTH_URL: "https://auth.deriv.com/oauth2/auth",
    TOKEN_URL: "https://auth.deriv.com/oauth2/token",
    TOKEN_PROXY: "https://pw-token.clintonpanashejochore.workers.dev/",                  // optional backend that forwards the code exchange (see token-proxy.js)
    REST: "https://api.derivws.com"
};

/* ---------- CONSTANTS ---------- */
const NAMES = {
    R_10: "Volatility 10", R_25: "Volatility 25", R_50: "Volatility 50", R_75: "Volatility 75", R_100: "Volatility 100",
    "1HZ10V": "Volatility 10 (1s)", "1HZ15V": "Volatility 15 (1s)", "1HZ25V": "Volatility 25 (1s)", "1HZ30V": "Volatility 30 (1s)",
    "1HZ50V": "Volatility 50 (1s)", "1HZ75V": "Volatility 75 (1s)", "1HZ90V": "Volatility 90 (1s)", "1HZ100V": "Volatility 100 (1s)"
};
const DEC = { R_10: 3, R_25: 3, R_50: 4, R_75: 4, R_100: 2, "1HZ10V": 2, "1HZ15V": 3, "1HZ25V": 2, "1HZ30V": 3, "1HZ50V": 2, "1HZ75V": 2, "1HZ90V": 3, "1HZ100V": 2 };
const SYMS = Object.keys(NAMES);
const NET = { hbMs: 8000, healthMs: 5000, deadMs: 20000, reconMs: 3000, reconMax: 30000 };
const MAX_TICKS = 5200, QUOTE_TTL = 4500, SLIP = 0.03;
const TFS = { TICK: 0, "5S": 5, "15S": 15, "30S": 30, "1M": 60, "5M": 300, "15M": 900, "20M": 1200, "30M": 1800, "1H": 3600, "4H": 14400 };
const SPAN = { TICK: 120, "5S": 420, "15S": 1200, "30S": 2400, "1M": 4800, "5M": 12000, "15M": 36000, "20M": 48000, "30M": 72000, "1H": 144000, "4H": 576000 };
let RF = { RISE: "CALL", FALL: "PUT" };   // verified against the proposal longcode and auto-corrected

const MAX_BARS = 9000;                                              // chart candle history (6× the old 1500)
const CHART_BARS = 9000;
const FACT = [["t5", "TRD"], ["t1", "SHT"], ["cross", "EMA"], ["x2", "EMA+ST"], ["zp", "ZONE▸"], ["srsi", "SRSI"], ["st", "ST"], ["zone", "ROOM"], ["vol", "VOL"], ["chop", "CHOP"], ["cb", "CB"], ["bb", "BB"]];
const FACT_LAB = Object.fromEntries(FACT), TRIGS = ["cross", "x2", "zp", "cb"];
const FACT_NAME = { t5: "Main trend agrees", t1: "Short trend agrees", cross: "EMA cross (price × EMA)", x2: "EMA + ST cross together", zp: "Zone play (break / entry)", srsi: "StochRSI turn", st: "Supertrend side agrees", zone: "Zone room (S/D clear ahead)", vol: "Volatility band", chop: "Not choppy", bb: "BB room (not entering at the far band)", cb: "CB signal (Burnacle, closed candle)" };

/* ---------- PERSISTENCE ---------- */
const ls = {
    get(k, f) { try { const v = localStorage.getItem(k); return v == null ? f : JSON.parse(v); } catch { return f; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } },
    del(k) { try { localStorage.removeItem(k); } catch { } }
};
const clone = o => JSON.parse(JSON.stringify(o));

/* ---------- INDICATOR PARAMS + SIGNAL PRESETS ---------- */
const P0 = { emaOn: true, ema: 21, zOn: true, zoneW: 1.5, zoneImp: 4, srOn: true, rsi: 14, stoch: 14, k: 3, d: 3, stOn: true, atr: 20, mul: 4, bbOn: true, bbN: 20, bbK: 2, marks: true };
const P = Object.assign({}, P0, ls.get("pw3-p", {}));
const PRESETS = {
    SAFE: { req: { t5: 1, t1: 1, cross: 1, srsi: 1, st: 1, zone: 1, vol: 1, chop: 1, x2: 0, zp: 0 }, z5Min: 1.2, z1Min: 0.6, holdMin: 3, crossMin: 0.2, crossWin: 2, maxFlips: 2, volCap: 1.6, volMin: 0.5, zoneRoom: 1, srLow: 30, minQ: 70 },
    BALANCED: { req: { t5: 1, t1: 1, cross: 1, srsi: 0, st: 0, zone: 1, vol: 1, chop: 1, x2: 0, zp: 0 }, z5Min: 1, z1Min: 0.5, holdMin: 3, crossMin: 0.15, crossWin: 2, maxFlips: 3, volCap: 1.8, volMin: 0.5, zoneRoom: 1, srLow: 30, minQ: 55 },
    FAST: { req: { t5: 1, t1: 0, cross: 1, srsi: 0, st: 0, zone: 0, vol: 1, chop: 0, x2: 0, zp: 0 }, z5Min: 0.8, z1Min: 0.3, holdMin: 2, crossMin: 0.1, crossWin: 3, maxFlips: 4, volCap: 2.2, volMin: 0.4, zoneRoom: 0.8, srLow: 35, minQ: 0 }
};
const SIGKEYS = ["z5Min", "z1Min", "holdMin", "crossMin", "crossWin", "dualWin", "zWin", "maxFlips", "volCap", "volMin", "zoneRoom", "srLow", "minQ"];
const SG = Object.assign({ preset: "BALANCED", ...clone(PRESETS.BALANCED), auto: false, sound: true, cooldown: 10, maxTrades: 0, takeProfit: 20, maxLoss: -20, minPayout: 1.8, rev: false, trigMode: "ALL", zpMode: "BOTH", dualWin: 10, zWin: 6, learn: "OFF", lMin: 30, lZ: 1, bbRoom: 0.85 }, ls.get("pw3-sg", {}));
const RG = Object.assign({ dLoss: 0, dProfit: 0, streak: 6, pause: 15, lossCool: 30, pct: 10 }, ls.get("pw3-rg", {}));
SG.req = Object.assign({}, PRESETS.BALANCED.req, SG.req); SG.auto = false;      // auto always starts OFF

/* ---------- STATE ---------- */
let A = ls.get("pw3-auth", null);            // { tok, exp }
const S = {
    ws: null, authed: false, connecting: false, byUser: false, attempt: 0, reconTimer: null, hb: null, health: null, lastMsg: 0,
    exec: ls.get("pw3-exec", "PAPER"), accounts: [], accountId: ls.get("pw3-acct", ""), acctType: "demo", cur: "USD", bal: 0, pending: new Map(), rid: 0,
    sym: null, ticks: [], subTick: null, gen: 0, pgen: 0,
    pp: { RISE: null, FALL: null }, ppSub: {}, armKey: "", armTimer: null, armLock: Promise.resolve(), armFails: 0, rfFixed: false,
    cons: [], paps: [], subCon: null, unconfirmedUntil: 0,
    rank: [], rankAt: 0, scanning: false, switching: false, want: null, busy: false, cool: 0, lastTick: 0, staleHits: 0,
    stake: Math.max(0.35, Number(ls.get("pw3-stake", 0.35)) || 0.35), dur: Math.min(10, Math.max(5, Number(ls.get("pw3-dur", 5)) || 5)),
    B: [], bgen: 0, qErr: "", bar: null, barP: null, hlCP: false, hlSwap: false, hlToggled: false, armBackoff: 0, barFailUntil: 0, unsup: {}, supOk: {}, strikeUse: {}, lastPL: null, multFix: "", pl: 0, wins: 0, losses: 0, trades: 0, autoTrades: 0, ratio: 1.9, marks: [], hist: [], res: null, zones: [], zN: 0, sigOk: false, sigCool: 0, execMs: null
};
const V = { tf: "TICK", span: SPAN.TICK, off: 0, ys: 1, cx: null, ema: true, zones: true, sr: true, st: true, bb: true };   // chart view
const D = { tool: "cursor", items: ls.get("pw3-draw", {}), tmp: null };                                           // drawings
let G = null, raf = 0, toastT = 0, flashT = 0, AC = null, rankTimer = 0;

/* ---------- HELPERS ---------- */
const $ = id => document.getElementById(id);
const set = (id, t) => { const e = $(id); if (e) e.textContent = t; };
const num = (v, f = 0) => { const n = Number(v); return Number.isFinite(n) ? n : f; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const round2 = v => Math.round(num(v) * 100) / 100;
const money = v => `${num(v) < 0 ? "-" : ""}$${Math.abs(num(v)).toFixed(2)}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dec = () => DEC[S.sym] ?? 2;
const wsOpen = () => Boolean(S.ws && S.ws.readyState === WebSocket.OPEN);
const ready = () => S.authed && wsOpen();
const lastOn = (arr, sym) => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i].sym === sym) return arr[i]; return null; };
Object.defineProperty(S, "contract", { get: () => lastOn(S.cons, S.sym), set() { } });      // the focused trade = latest one on the market you're viewing; ALL open trades (any market) live in S.cons / S.paps
Object.defineProperty(S, "paper", { get: () => lastOn(S.paps, S.sym), set() { } });
const lastQ = sym => { const T = sym === S.sym ? S.ticks : RW[sym]?.T; return T && T.length ? T[T.length - 1].q : undefined; };
const sigmaOf = sym => { const T = sym === S.sym ? S.ticks : RW[sym]?.T; return T && T.length > 20 ? (std(deltas(T.slice(-120))) || 1e-9) : 1e-9; };
const OPN = Object.assign({ max: 1 }, ls.get("pw3-open", {}));
const inTrade = () => S.cons.length + S.paps.length > 0;
const DUAL = Object.assign({ on: false }, ls.get("pw3-dual", {}));           // BOTH sides: one click opens Higher AND Lower together
const openRoom = () => Math.max(1, OPN.max) - (S.cons.length + S.paps.length);
const atCap = () => S.cons.length + S.paps.length >= Math.max(1, OPN.max);
const liveSave = () => ls.set("pw3-open-live", { acct: S.accountId || ls.get("pw3-acct", ""), list: S.cons.map(c => ({ id: c.id, dir: c.dir, opt: c.opt, src: c.src, stake: c.stake, payout: c.payout, entry: Number.isFinite(c.entry) ? c.entry : null, ee: Number.isFinite(c.ee) ? c.ee : null, tstart: c.tstart, secs: c.secs, exp: Number.isFinite(c.exp) ? c.exp : null, sym: c.sym, ctx: c.ctx, peak: c.peak })) });
const paperSave = () => ls.set("pw3-open-paper", S.paps);
const dropTrade = (arr, x) => { const i = arr.indexOf(x); if (i >= 0) arr.splice(i, 1); arr === S.cons ? liveSave() : paperSave(); rulesSync(); };
const stake = () => { const b = Math.max(0.35, round2(S.stake)); return RG.pct > 0 && S.bal > 0 ? Math.min(b, Math.max(0.35, Math.floor(S.bal * RG.pct) / 100)) : b; };
const dur = () => clamp(Math.floor(S.dur), 5, 10);
const std = a => {
    if (a.length < 2) return 0;
    const m = a.reduce((s, x) => s + x, 0) / a.length;
    return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};
const deltas = T => T.slice(1).map((t, i) => t.q - T[i].q);
const lb = (T, e) => { let a = 0, b = T.length; while (a < b) { const m = (a + b) >> 1; if (T[m].e < e) a = m + 1; else b = m; } return a; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ---------- TRADE OPTION: Rise/Fall (Call/Put) · Higher/Lower · Multiplier ---------- */
const KD_TYPES = ["RF", "VAN", "HL", "MULT"];
const KD = { type: "RF", unit: "t", dv: 5, eq: false, mult: 100, tp: 0, sl: 0, hl: { mode: "manual", barrier: 0.5, target: 1.9 }, van: { strike: 0 } };
const K = Object.assign({}, KD, ls.get("pw3-k", {})); K.hl = Object.assign({}, KD.hl, K.hl); K.van = Object.assign({}, KD.van, K.van);
if (!KD_TYPES.includes(K.type)) K.type = "RF";
if (ls.get("pw3-k", null) === null) K.dv = clamp(Math.floor(num(ls.get("pw3-dur", 5), 5)), 1, 10);
const AS = Object.assign({ cat: "high" }, ls.get("pw3-as", {}), { on: Boolean(ls.get("pw3-as", {}).on), t: 0, bad: 0, last: 0, busy: false });   // auto-select market (always starts OFF)
const CATS = {
    vhigh: ["VERY HIGH · 75+", s => s >= 75], high: ["HIGH · 56–74", s => s >= 56 && s < 75], med: ["MEDIUM · 50–55", s => s >= 50 && s < 56],
    low: ["LOW · 25–49", s => s >= 25 && s < 50], vlow: ["VERY LOW · under 25", s => s < 25]
};
const inCat = (s, c) => Boolean(CATS[c]?.[1](s));
const SIDES = { RF: ["RISE", "FALL"], VAN: ["CALL", "PUT"], HL: ["HIGHER", "LOWER"], MULT: ["UP", "DOWN"] };
const KSHORT = { RF: "R/F", VAN: "VAN", HL: "H/L", MULT: "MULT" };
const NOPAY = t => t === "MULT" || t === "VAN";            // no fixed payout: multiplier (TP/SL driven) and vanilla (payout per point)
const sideOf = (type, d) => SIDES[type || K.type][d === "RISE" ? 0 : 1];
const tickSec = () => (/^1HZ/.test(S.sym || "") ? 1 : 2);
const DLIM = { t: [1, 10], s: [15, 3599], m: [1, 1439], h: [1, 23], d: [1, 365] };
/* ---------- duration limits: asked from Deriv (contracts_for) per market, with typical values until they arrive ---------- */
const LIMS = {}, LIMP = {};                                   // LIMS[sym][type] = { t:[min,max] | null, s:[minSec,maxSec] | null }
const FALLBACK = { RF: { t: [1, 10], s: [15, 31536000] }, HL: { t: [1, 10], s: [15, 31536000] }, VAN: { t: null, s: [3600, 31536000] }, MULT: null };
const limOf = (type = K.type, sym = S.sym) => ((LIMS[sym] && LIMS[sym][type]) !== undefined ? LIMS[sym][type] : FALLBACK[type]) || null;
const limSrc = (type = K.type, sym = S.sym) => (LIMS[sym] && LIMS[sym][type] ? "from Deriv" : "typical — not loaded yet");
const UF = { s: 1, m: 60, h: 3600, d: 86400 };
function unitRange(type, unit, sym = S.sym) {                  // allowed [min,max] for one duration unit, or null when that unit is not offered
    const L = limOf(type, sym); if (!L) return null;
    if (unit === "t") return L.t || null;
    if (!L.s) return null;
    const lo = Math.max(1, Math.ceil(L.s[0] / UF[unit])), hi = Math.min(DLIM[unit][1], Math.floor(L.s[1] / UF[unit]));
    return hi >= lo ? [lo, hi] : null;
}
const noTicks = (type, sym = S.sym) => !unitRange(type, "t", sym);
const pDur = x => { const m = /^(\d+)([tsmhd])$/.exec(String(x || "").trim()); return m ? { v: Number(m[1]), u: m[2] } : null; };
const secOfDur = d => (d.u === "t" ? null : d.v * UF[d.u]);
function parseLimits(list) {                                   // contracts_for.available[] → { RF, HL, VAN }
    const out = { RF: { t: null, s: null }, HL: { t: null, s: null }, VAN: { t: null, s: null } };
    for (const c of list || []) {
        const ct = String(c.contract_type || ""), bc = String(c.barrier_category || "");
        const type = /^VANILLA/.test(ct) ? "VAN" : /^(CALL|PUT|CALLE|PUTE|HIGHER|LOWER)$/.test(ct) ? (bc === "euro_atm" ? "RF" : bc === "euro_non_atm" ? "HL" : null) : null;
        if (!type) continue; const a = pDur(c.min_contract_duration), b = pDur(c.max_contract_duration); if (!a || !b) continue;
        const o = out[type];
        if (c.expiry_type === "tick" || a.u === "t") { const r = [a.v, b.u === "t" ? b.v : 10]; o.t = o.t ? [Math.min(o.t[0], r[0]), Math.max(o.t[1], r[1])] : r; }
        else { const lo = secOfDur(a), hi = secOfDur(b) || lo; o.s = o.s ? [Math.min(o.s[0], lo), Math.max(o.s[1], hi)] : [lo, hi]; }
    }
    return out;
}
async function cfLoad(sym) {
    if (!sym || LIMS[sym] || LIMP[sym]) return; LIMP[sym] = true;
    try {
        const r = await sendWS({ contracts_for: sym }, { timeout: 8000, type: "contract limits" });
        const av = r && r.contracts_for && r.contracts_for.available; if (!Array.isArray(av) || !av.length) throw new Error("no contracts returned");
        const P = parseLimits(av), L = { MULT: null };
        /* Deriv's numbers only ever TIGHTEN the typical ones (a real minimum); they never switch a unit off — a reply I can't classify must not break the picker */
        for (const t of ["RF", "HL", "VAN"]) {
            const F = FALLBACK[t], p = P[t];
            L[t] = { t: F.t ? (p.t && p.t[0] >= 1 && p.t[0] <= 10 ? [p.t[0], Math.min(10, Math.max(p.t[0], p.t[1]))] : F.t) : null, s: p.s && p.s[0] >= 1 && p.s[0] <= (t === "VAN" ? 86400 : 3600) ? [p.s[0], F.s[1]] : F.s };      // a "daily" entry (1d) must never become the minimum for seconds
        }
        LIMS[sym] = L;
        const seen = {}; av.forEach(c => { seen[`${c.contract_type}/${c.barrier_category}/${c.expiry_type} ${c.min_contract_duration}→${c.max_contract_duration}`] = 1; }); log(`Deriv contracts_for ${sym}: ${Object.keys(seen).slice(0, 14).join(" | ")}`, "info");
        const show = t => { const l = L[t]; return l ? [l.t ? `${l.t[0]}–${l.t[1]}t` : "no ticks", l.s ? `${fmtSecs(l.s[0])}+` : ""].filter(Boolean).join(" · ") : "—"; };
        log(`Duration limits ${sym} (Deriv): Rise/Fall ${show("RF")} · Higher/Lower ${show("HL")} · Vanilla ${show("VAN")}`);
        if (sym === S.sym) { fixDur(true); renderDock(); }
    } catch (e) { log(`Duration limits for ${sym} not available (${e.message}) — using typical limits.`, "warn"); }
    finally { delete LIMP[sym]; }
}
const fmtSecs = n => (n >= 86400 ? `${n / 86400}d` : n >= 3600 ? `${n / 3600}h` : n >= 60 && n % 60 === 0 ? `${n / 60}m` : `${n}s`);
/* make the chosen duration legal for this option + market: unit offered? value inside min…max? returns true when it changed it */
function fixDur(say) {
    if (K.type === "MULT") return false;
    const was = durText(); let r = unitRange(K.type, K.unit);
    if (!r) {                                                                        // unit not offered → same time in the nearest offered unit
        const secs = Math.max(1, durSecs()); const order = ["d", "h", "m", "s"]; let pick = null;                  // biggest unit that keeps the exact same time
        for (const u of order) { const rr = unitRange(K.type, u); if (!rr || secs % UF[u]) continue; const v = secs / UF[u]; if (v >= rr[0] && v <= rr[1]) { pick = [u, v]; break; } }
        if (!pick) for (const u of ["s", "m", "h", "d"]) { const rr = unitRange(K.type, u); if (!rr) continue; pick = [u, clamp(Math.round(secs / UF[u]), rr[0], rr[1])]; break; }
        if (pick && pick[0] === "m" && pick[1] % 60 === 0 && unitRange(K.type, "h")) pick = ["h", pick[1] / 60];
        if (pick) { K.unit = pick[0]; K.dv = pick[1]; r = unitRange(K.type, K.unit); }
    }
    if (r) K.dv = clamp(Math.floor(num(K.dv, r[0])), r[0], r[1]);
    const ch = durText() !== was; if (ch) { ls.set("pw3-k", K); if (say) { log(`Duration ${was} isn't allowed for ${KSHORT[K.type]} on ${S.sym} — set to ${durText()}.`, "warn"); toast(`Duration set to ${durText()} (${KSHORT[K.type]} limit)`, 2800); } }
    return ch;
}
const DPRE = { t: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], s: [15, 30, 45, 60, 90, 120], m: [1, 2, 3, 5, 10, 15, 30, 60], h: [1, 2, 3, 4, 6, 8, 12], d: [1, 2, 3, 5, 7, 14, 30] };
const UNAME = { t: "Ticks", s: "Seconds", m: "Minutes", h: "Hours", d: "Days" };
const durSecs = (k = K) => (k.unit === "t" ? k.dv * tickSec() : k.unit === "s" ? k.dv : k.unit === "m" ? k.dv * 60 : k.unit === "d" ? k.dv * 86400 : k.dv * 3600);
const durText = (k = K) => (k.unit === "t" ? `${k.dv} tick${k.dv > 1 ? "s" : ""}` : `${k.dv}${k.unit}`);
// how many chart steps (ticks or candles) the contract spans: scales the zone-room test to the chart timeframe in use
const durSteps = () => { const tf = TFS[V.tf]; return K.type === "MULT" ? 10 : Math.max(1, durSecs() / (tf || tickSec())); };
const kLabel = () => (K.type === "MULT" ? `Multiplier ×${K.mult}` : K.type === "VAN" ? `Vanilla Call/Put · ${durText()} · strike ${strikeStr(S.strikeUse[S.sym] ?? K.van.strike)}` : `${K.type === "HL" ? "Higher/Lower" : K.eq ? "Rise/Fall (=)" : "Rise/Fall"} · ${durText()}`);
const optSnap = () => ({ type: K.type, unit: K.unit, dv: K.dv, mult: K.mult, tp: K.tp, sl: K.sl, eq: K.eq, strike: S.strikeUse[S.sym] ?? K.van.strike });
const MULTS = { 10: [400, 1000, 2000, 3000, 4000], 25: [160, 400, 800, 1200, 1600], 50: [80, 200, 400, 600, 800], 75: [50, 100, 200, 300, 500], 100: [40, 100, 200, 300, 500] };
function multList(sym) {
    const n = Number((/(\d+)/.exec(String(sym || "R_100").replace("1HZ", "")) || [])[1]) || 100;
    const k = Object.keys(MULTS).map(Number).reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a));
    return MULTS[k];
}
function snapMult() {
    const L = multList(S.sym); if (L.includes(K.mult)) return;
    K.mult = L.reduce((a, b) => (Math.abs(b - K.mult) < Math.abs(a - K.mult) ? b : a)); ls.set("pw3-k", K);
}
// Higher/Lower goes out as HIGHER/LOWER + barrier; if Deriv refuses that, the bot switches ONCE to CALL/PUT + barrier (and back) by itself
const HLT = () => { const b = S.hlCP ? { up: "CALL", dn: "PUT" } : { up: "HIGHER", dn: "LOWER" }; return S.hlSwap ? { up: b.dn, dn: b.up } : b; };
const decOf = sym => Math.min(DEC[sym] ?? 2, 4);
const strikeStr = (v, sym = S.sym) => `${v < 0 ? "-" : "+"}${Math.abs(v).toFixed(decOf(sym))}`;
const hasBarrier = lc => /\b(plus|minus)\b|barrier|than\s+[+-]?\d/i.test(String(lc || ""));   // a real Higher/Lower quote names its barrier; a plain Rise/Fall quote does not
const ukey = (sym, t = K.type) => `${t}|${sym}`;
const nearest = (list, v) => list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
const barStr = (up, o, sym = S.sym) => strikeStr(up ? o : -o, sym);
const barKey = () => `${S.sym}|${stake()}|${K.unit}${K.dv}|${K.hl.target}|${S.hlCP ? "L" : "H"}${S.hlSwap ? "S" : ""}`;
const curBar = () => (K.hl.mode === "payout" ? (S.bar && S.bar.key === barKey() ? S.bar.o : null) : num(K.hl.barrier, 0.5));
// ONE place that builds every proposal, for every contract family
function quoteReq(side, st, bar, sym = S.sym) {
    const up = side === "RISE", r = { proposal: 1, amount: st, basis: "stake", currency: S.cur, underlying_symbol: sym };
    if (K.type === "MULT") {
        r.contract_type = up ? "MULTUP" : "MULTDOWN"; r.multiplier = sym === S.sym ? K.mult : nearest(multList(sym), K.mult);
        const lo = {}; if (K.tp > 0) lo.take_profit = K.tp; if (K.sl > 0) lo.stop_loss = K.sl;
        if (Object.keys(lo).length) r.limit_order = lo;
    } else {
        r.duration = K.dv; r.duration_unit = K.unit;
        if (K.type === "HL") { r.contract_type = up ? HLT().up : HLT().dn; r.barrier = barStr(up, bar ?? curBar() ?? 0.5, sym); }
        else if (K.type === "VAN") { r.contract_type = up ? "VANILLALONGCALL" : "VANILLALONGPUT"; r.barrier = strikeStr(S.strikeUse[sym] ?? K.van.strike, sym); }
        else r.contract_type = RF[side] + (K.eq ? "E" : "");
    }
    return r;
}
const specKey = () => [S.sym, stake(), S.cur, K.type,
    K.type === "MULT" ? `${K.mult}|${K.tp}|${K.sl}` : `${K.unit}${K.dv}`,
    K.type === "VAN" ? `${S.strikeUse[S.sym] ?? K.van.strike}` : "",
    K.type === "HL" ? `${K.hl.mode === "manual" ? "m" + K.hl.barrier : "p" + K.hl.target}${S.hlCP ? "L" : ""}${S.hlSwap ? "S" : ""}` : K.type === "RF" ? `${K.eq ? 1 : 0}${RF.RISE}` : ""].join("|");

function log(msg, lvl = "info") {
    console.log(`[PW ${lvl}]`, msg);
    const box = $("logBox"); if (!box) return;
    const row = document.createElement("div"); row.className = lvl;
    const t = document.createElement("span"); t.className = "t"; t.textContent = new Date().toLocaleTimeString([], { hour12: false });
    const m = document.createElement("span"); m.textContent = msg;
    row.append(t, m); box.appendChild(row);
    while (box.childElementCount > 400) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
}
function toast(msg, ms = 2600, cls = "") {
    const e = $("toast"); if (!e) return;
    e.textContent = msg; e.className = `toast show ${cls}`; clearTimeout(toastT);
    if (ms > 0) toastT = setTimeout(() => e.classList.remove("show"), ms);
}
function flash(txt, cls) {
    const e = $("flash"); e.textContent = txt; e.className = `flash show ${cls}`; clearTimeout(flashT);
    flashT = setTimeout(() => e.classList.remove("show"), 2200);
}
function beep(f = 880) {
    if (!SG.sound) return;
    try {
        AC = AC || new (window.AudioContext || window.webkitAudioContext)();
        const o = AC.createOscillator(), g = AC.createGain(); o.frequency.value = f; g.gain.value = 0.05;
        o.connect(g); g.connect(AC.destination); o.start(); o.stop(AC.currentTime + 0.12);
    } catch { }
}

/* ================================================================
   OAUTH 2.0  (Authorization Code + PKCE)
================================================================ */
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const appId = () => String(CFG.APP_ID || ls.get("pw3-appid", "") || "").trim();
const redirectUri = () => CFG.REDIRECT_URI || (location.origin + location.pathname);
const tokenUrl = () => CFG.TOKEN_PROXY || String(ls.get("pw3-proxy", "") || "").trim() || CFG.TOKEN_URL;
const authValid = () => Boolean(A && A.tok && A.exp > Date.now() + 30000);

function loginMsg(t, ok = false) { const e = $("liMsg"); e.textContent = t || ""; e.className = `li-msg${ok ? " ok" : ""}`; }
function showLogin(msg) {
    $("loginCard").hidden = false;
    $("liAppWrap").hidden = Boolean(CFG.APP_ID);
    $("liApp").value = ls.get("pw3-appid", "") || "";
    $("liProxy").value = ls.get("pw3-proxy", "") || "";
    $("liRedirect").textContent = redirectUri();
    $("liFile").hidden = location.protocol !== "file:";
    $("logoutBtn").hidden = true;
    loginMsg(msg || "");
}
function hideLogin() { $("loginCard").hidden = true; $("logoutBtn").hidden = false; }
async function oauthLogin() {
    const typed = $("liApp").value.trim(); if (!CFG.APP_ID && typed) ls.set("pw3-appid", typed);
    const px = $("liProxy").value.trim(); if (px) ls.set("pw3-proxy", px); else ls.del("pw3-proxy");
    const id = appId();
    if (!id) return loginMsg("Enter your Deriv App ID first.");
    if (location.protocol === "file:") return loginMsg("OAuth needs this page served over http(s) — see the note below.");
    if (!window.crypto?.subtle) return loginMsg("Secure context required (https or localhost) for PKCE.");
    try {
        const v = b64u(crypto.getRandomValues(new Uint8Array(32)));
        const c = b64u(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)));
        const st = b64u(crypto.getRandomValues(new Uint8Array(16)));
        sessionStorage.setItem("pw3-pkce", JSON.stringify({ v, st, ru: redirectUri() }));
        const u = new URL(CFG.AUTH_URL);
        Object.entries({ response_type: "code", client_id: id, redirect_uri: redirectUri(), scope: CFG.SCOPE, state: st, code_challenge: c, code_challenge_method: "S256" })
            .forEach(([k, x]) => u.searchParams.set(k, x));
        location.assign(u.toString());
    } catch (e) { loginMsg(`Could not start login → ${e.message}`); }
}
async function oauthCallback() {
    const q = new URLSearchParams(location.search);
    if (!q.has("code") && !q.has("error")) return false;
    const code = q.get("code"), st = q.get("state"), err = q.get("error");
    history.replaceState(null, "", location.pathname + location.hash);
    let saved = null; try { saved = JSON.parse(sessionStorage.getItem("pw3-pkce") || "null"); } catch { }
    sessionStorage.removeItem("pw3-pkce");
    try {
        if (err) throw new Error(q.get("error_description") || err);
        if (!saved || saved.st !== st) throw new Error("Login state mismatch — please try again.");
        showLogin("Finishing sign-in…"); loginMsg("Finishing sign-in…", true);
        const body = new URLSearchParams({ grant_type: "authorization_code", client_id: appId(), code, redirect_uri: saved.ru, code_verifier: saved.v });
        let r;
        try { r = await fetch(tokenUrl(), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body }); }
        catch (e) { throw new Error("The browser blocked the token request (CORS). Deriv expects this exchange on a backend — run token-proxy.js and put its URL under Advanced."); }
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.access_token) throw new Error(d.error_description || d.error || `Token exchange failed (${r.status}).`);
        A = { tok: d.access_token, exp: Date.now() + num(d.expires_in, 3600) * 1000 }; ls.set("pw3-auth", A);
        log("Signed in with Deriv OAuth.", "win");
        return true;
    } catch (e) { showLogin(e.message); return false; }
}
function logout() {
    A = null; ls.del("pw3-auth"); closeSocket(); S.accounts = []; buildAcctSel();
    showLogin("Signed out."); log("Signed out.");
}

/* ================================================================
   INDICATORS (per tick, incremental)
================================================================ */
function calcInd(T, i) {
    const t = T[i], p = i ? T[i - 1] : null, q = t.q, kE = 2 / (Math.max(2, P.ema) + 1);
    t.m = p ? p.m + kE * (q - p.m) : q;                                                             // EMA
    const ch = p ? q - p.q : 0, g = ch > 0 ? ch : 0, l = ch < 0 ? -ch : 0, rl = Math.max(2, P.rsi);   // Wilder RSI
    if (!p) { t.ag = 0; t.al = 0; }
    else if (i < rl) { t.ag = (p.ag * (i - 1) + g) / i; t.al = (p.al * (i - 1) + l) / i; }
    else { t.ag = (p.ag * (rl - 1) + g) / rl; t.al = (p.al * (rl - 1) + l) / rl; }
    t.rsi = !p ? 50 : t.al === 0 ? (t.ag === 0 ? 50 : 100) : 100 - 100 / (1 + t.ag / t.al);
    let lo = t.rsi, hi = t.rsi;                                                                      // Stochastic of RSI
    for (let j = Math.max(0, i - Math.max(2, P.stoch) + 1); j < i; j++) { const v = T[j].rsi; if (v < lo) lo = v; if (v > hi) hi = v; }
    t.raw = hi > lo ? (t.rsi - lo) / (hi - lo) * 100 : 50;
    let s = 0, c = 0;
    for (let j = Math.max(0, i - Math.max(1, P.k) + 1); j <= i; j++) { s += T[j].raw; c++; }
    t.k = s / c; s = 0; c = 0;
    for (let j = Math.max(0, i - Math.max(1, P.d) + 1); j <= i; j++) { s += T[j].k; c++; }
    t.dd = s / c;
    const tr = p ? Math.abs(q - p.q) : 0, al = Math.max(2, P.atr);                                    // Supertrend (ATR of tick moves)
    t.atr = !p ? 0 : i < al ? (p.atr * (i - 1) + tr) / i : (p.atr * (al - 1) + tr) / al;
    const ub = q + P.mul * t.atr, lw = q - P.mul * t.atr;
    if (!p) { t.fub = ub; t.flb = lw; t.sdir = 1; }
    else {
        t.fub = (ub < p.fub || p.q > p.fub) ? ub : p.fub;
        t.flb = (lw > p.flb || p.q < p.flb) ? lw : p.flb;
        t.sdir = p.sdir === 1 ? (q < t.flb ? -1 : 1) : (q > t.fub ? 1 : -1);
    }
    t.st = t.sdir === 1 ? t.flb : t.fub;
    /* Bollinger Bands: SMA of the last N closes ± K × population standard deviation (the textbook definition) */
    const bn = Math.max(2, Math.round(P.bbN)); t.bv = i >= bn - 1;
    if (t.bv) {
        let sm = 0; for (let j = i - bn + 1; j <= i; j++) sm += T[j].q; const mu = sm / bn;
        let vr = 0; for (let j = i - bn + 1; j <= i; j++) { const dq = T[j].q - mu; vr += dq * dq; }
        const sd = Math.sqrt(vr / bn); t.bm = mu; t.bu = mu + P.bbK * sd; t.bl = mu - P.bbK * sd;
        t.bw = mu ? (t.bu - t.bl) / mu * 100 : 0;                                                      // bandwidth %
        t.bp = t.bu > t.bl ? (q - t.bl) / (t.bu - t.bl) : 0.5;                                          // %B: 0 = lower band, 1 = upper band
        let lowerN = 0, tot = 0; for (let j = Math.max(bn - 1, i - 120); j < i; j++) { tot++; if (T[j].bw < t.bw) lowerN++; }
        t.bwr = tot ? lowerN / tot : 0.5;                                                                // where today's width ranks against the last ~120 (0 = tightest)
    }
}
const buildInd = T => { for (let i = 0; i < T.length; i++) calcInd(T, i); };

/* ================================================================
   ANALYSIS  (trend · EMA cross · StochRSI · Supertrend · zones · vol · chop)
================================================================ */
// z = net move / (tick-σ · √ticks): how statistically significant the drift is
function frameStats(T, sec, minN = 10) {
    if (T.length < minN) return null;
    const f = T.slice(lb(T, T[T.length - 1].e - sec));
    if (f.length < minN) return null;
    const d = deltas(f), s = std(d);
    if (!s) return null;
    const net = f[f.length - 1].q - f[0].q;
    return { z: net / (s * Math.sqrt(d.length)), net, sigma: s };
}
/* Supply / demand: confirmed swing highs/lows followed by a sharp impulse away and never broken since */
function findZones(T) {
    const W = 8, N = T.length;
    if (N < W * 4) return [];
    const Ar = T.slice(Math.max(0, N - 1500)), n = Ar.length, sig = std(deltas(Ar.slice(-300)));
    if (!sig) return [];
    const imp = P.zoneImp * sig, wid = P.zoneW * sig, out = [];
    for (let i = W; i < n - W; i++) {
        const q = Ar[i].q; let hi = true, lo = true;
        for (let j = i - W; j <= i + W; j++) {
            if (j === i) continue;
            const v = Ar[j].q;
            if (v > q || (j < i && v === q)) hi = false;
            if (v < q || (j < i && v === q)) lo = false;
            if (!hi && !lo) break;
        }
        if (!hi && !lo) continue;
        const end = Math.min(n, i + W * 3); let ext = q, brk = false;
        if (hi) {
            for (let j = i + 1; j < end; j++) ext = Math.min(ext, Ar[j].q);
            for (let j = i + 1; j < n; j++) if (Ar[j].q > q + 0.25 * sig) { brk = true; break; }
            if (!brk && q - ext >= imp) out.push({ t: "S", hi: q, lo: q - wid, e0: Ar[i].e });
        } else {
            for (let j = i + 1; j < end; j++) ext = Math.max(ext, Ar[j].q);
            for (let j = i + 1; j < n; j++) if (Ar[j].q < q - 0.25 * sig) { brk = true; break; }
            if (!brk && ext - q >= imp) out.push({ t: "D", hi: q + wid, lo: q, e0: Ar[i].e });
        }
    }
    const px = Ar[n - 1].q;
    const pick = t => {
        const kept = [];
        out.filter(z => z.t === t).sort((a, b) => b.e0 - a.e0).forEach(z => { if (!kept.some(k => Math.abs(k.hi - z.hi) < wid)) kept.push(z); });
        return kept.sort((a, b) => Math.abs((a.t === "S" ? a.lo : a.hi) - px) - Math.abs((b.t === "S" ? b.lo : b.hi) - px)).slice(0, 3);
    };
    return [...pick("S"), ...pick("D")];
}
function zoneCheck(Z, dir, p, sig) {
    const need = sig * Math.sqrt(durSteps()) * SG.zoneRoom;
    const inDem = Z.some(z => z.t === "D" && p >= z.lo && p <= z.hi), inSup = Z.some(z => z.t === "S" && p >= z.lo && p <= z.hi);
    const side = dir > 0 ? "S" : "D";
    if (dir > 0 ? inSup : inDem) return { ok: false, txt: dir > 0 ? "in supply" : "in demand", d: 0 };
    let d = Infinity;
    for (const z of Z) if (z.t === side) { const x = dir > 0 ? z.lo - p : p - z.hi; if (x > 0) d = Math.min(d, x); }
    if (d < need) return { ok: false, txt: `${side === "S" ? "supply" : "demand"} ${(d / sig).toFixed(1)}σ`, d };
    const bonus = dir > 0 ? inDem : inSup;
    return { ok: true, bonus, txt: bonus ? (dir > 0 ? "in demand ✓" : "in supply ✓") : d === Infinity ? "clear" : `room ${(d / sig).toFixed(0)}σ`, d };
}
/* Zone play. Breaks: price closes through a zone (directly, or by a retest-bounce of the broken edge).
   Entries: price drops into a DEMAND zone (→ BUY) / rallies into a SUPPLY zone (→ SELL) the moment it is inside.
   Returns { 1: "why"|null, -1: "why"|null } (1 = buy side, -1 = sell side). */
function zonePlay(T, Z, sig) {
    const out = { 1: null, "-1": null }, n = T.length, W = SG.zWin, md = SG.zpMode; if (n < 50 || !Z.length) return out;
    const q = i => T[n - 1 - i].q;
    const crossUp = (lv, w) => { if (q(0) <= lv) return false; for (let i = 0; i < w && i + 1 < n; i++) if (q(i) > lv && q(i + 1) <= lv) return true; return false; };
    const crossDn = (lv, w) => { if (q(0) >= lv) return false; for (let i = 0; i < w && i + 1 < n; i++) if (q(i) < lv && q(i + 1) >= lv) return true; return false; };
    const lowest = w => { let m = Infinity; for (let i = 0; i < w; i++) m = Math.min(m, q(i)); return m; };
    const highest = w => { let m = -Infinity; for (let i = 0; i < w; i++) m = Math.max(m, q(i)); return m; };
    for (const z of Z) {
        const inz = q(0) >= z.lo && q(0) <= z.hi;
        if (z.t === "S") {
            if (md !== "ENTRY") {                                           // supply broken upward → BUY
                if (crossUp(z.hi, W)) out[1] = out[1] || "supply break ↑";
                else if (q(0) > z.hi + 0.1 * sig && q(0) > q(1) && crossUp(z.hi, 40) && lowest(W) <= z.hi + 0.4 * sig) out[1] = out[1] || "supply retest ↑";
            }
            if (md !== "BREAK" && inz) { for (let i = 1; i < 5 && i < n; i++) if (q(i) < z.lo) { out[-1] = out[-1] || "into supply ▼"; break; } }
        } else {
            if (md !== "ENTRY") {                                           // demand broken downward → SELL
                if (crossDn(z.lo, W)) out[-1] = out[-1] || "demand break ↓";
                else if (q(0) < z.lo - 0.1 * sig && q(0) < q(1) && crossDn(z.lo, 40) && highest(W) >= z.lo - 0.4 * sig) out[-1] = out[-1] || "demand retest ↓";
            }
            if (md !== "BREAK" && inz) { for (let i = 1; i < 5 && i < n; i++) if (q(i) > z.hi) { out[1] = out[1] || "into demand ▲"; break; } }
        }
    }
    return out;
}
/* Price crossed the EMA AND the Supertrend line the same way within `win` steps (the ST flips colour when price crosses it) */
function dualCross(T, dir, win) {
    const L = T.length - 1; let e = -1, s = -1;
    for (let i = 0; i < win && i + 1 <= L; i++) {
        const a = T[L - i], b = T[L - i - 1];
        if (e < 0 && dir * (a.q - a.m) > 0 && dir * (b.q - b.m) <= 0) e = i;
        if (s < 0 && a.sdir === dir && b.sdir === -dir) s = i;
    }
    return e >= 0 && s >= 0 && T[L].sdir === dir && dir * (T[L].q - T[L].m) > 0 ? { age: Math.max(e, s) } : null;
}
/* tfs = seconds per candle of the displayed timeframe (0 = tick chart). Everything below runs on THAT series. */
function analyze(T, Z, tfs = 0, both = false) {
    const n = T.length; if (n < 70) return null;
    const mn = tfs ? 6 : 10, f5 = frameStats(T, Math.max(300, 40 * tfs), mn), f1 = frameStats(T, Math.max(60, 10 * tfs), mn); if (!f5 || !f1) return null;
    const Dl = deltas(T.slice(-130)), sig = std(Dl.slice(-60)); if (!sig) return null;
    const vol = std(Dl.slice(-20)) / (std(Dl) || 1), trend = f5.z >= 0 ? 1 : -1, L = n - 1;
    const q = i => T[L - i].q, m = i => T[L - i].m, K_ = i => T[L - i].k, Dd = i => T[L - i].dd;
    const zpl = P.zOn ? zonePlay(T, Z, sig) : { 1: null, "-1": null };
    const cbx = SG.req.cb ? cbPick(T, tfs, L) : null;
    const volOk = vol <= SG.volCap && vol >= SG.volMin;
    let flips = 0; for (let i = 0; i < 30 && i + 1 <= L; i++) if ((q(i) > m(i)) !== (q(i + 1) > m(i + 1))) flips++;
    const evalDir = dir => {
        const side = i => dir * (q(i) - m(i));
        let age = -1;                                                         // EMA cross in this direction within the last crossWin steps
        for (let i = 0; i < SG.crossWin && i + 1 <= L; i++) if (side(i) > 0 && side(i + 1) <= 0) { age = i; break; }
        let hold = 0; if (age >= 0) for (let i = age + 1; i <= age + 12 && i <= L; i++) { if (side(i) <= 0) hold++; else break; }
        const strength = side(0), slope = dir * (m(0) - m(Math.min(5, L))), crossed = age >= 0 && side(0) > 0;
        let ext = dir > 0 ? 100 : 0, turn = false;                            // Stochastic RSI turn after a pullback into the low/high band
        for (let i = 0; i <= 10 && i <= L; i++) ext = dir > 0 ? Math.min(ext, K_(i)) : Math.max(ext, K_(i));
        for (let i = 0; i < 4 && i + 1 <= L; i++) if (dir * (K_(i) - Dd(i)) > 0 && dir * (K_(i + 1) - Dd(i + 1)) <= 0) { turn = true; break; }
        const inZone = dir > 0 ? ext <= SG.srLow : ext >= 100 - SG.srLow, srOk = turn && inZone;
        const stOk = T[L].sdir === dir;
        const zc = P.zOn ? zoneCheck(Z, dir, q(0), sig) : { ok: true, txt: "off" };
        const z5 = Math.abs(f5.z), t5ok = Math.sign(f5.z) === dir, t1ok = Math.sign(f1.z) === dir;
        const dc = dualCross(T, dir, SG.dualWin), zv = zpl[dir];
        const rows = [
            { id: "t5", pass: t5ok && z5 >= SG.z5Min, val: `${f5.z >= 0 ? "▲" : "▼"} z ${f5.z.toFixed(2)}`, w: 0.2, c: t5ok ? Math.min(z5 / 2.5, 1) : 0 },
            { id: "t1", pass: t1ok && Math.abs(f1.z) >= SG.z1Min, val: `z ${f1.z.toFixed(2)}`, w: 0.1, c: t1ok ? Math.min(Math.abs(f1.z) / 1.5, 1) : 0 },
            {
                id: "cross", pass: crossed && hold >= SG.holdMin && strength >= SG.crossMin * sig && slope >= 0,
                val: crossed ? `${age}t ago · ${hold}t ${dir > 0 ? "below" : "above"}` : side(0) > 0 ? "riding EMA" : "pullback", w: 0.16,
                c: crossed ? Math.min(1, 0.6 + strength / (sig * 0.8) * 0.4) : side(0) > 0 ? 0.45 : side(0) > -3 * sig ? 0.55 : 0.2
            },
            { id: "x2", off: !SG.req.x2, pass: Boolean(dc), val: dc ? `${dc.age} ago` : stOk ? "ST agrees" : "no cross", w: 0.14, c: dc ? 1 : stOk ? 0.4 : 0.1 },
            { id: "zp", off: !SG.req.zp || !P.zOn, pass: Boolean(zv), val: zv || "—", w: 0.14, c: zv ? 1 : 0.2 },
            { id: "srsi", off: !P.srOn, pass: !P.srOn || srOk, val: P.srOn ? `K ${K_(0).toFixed(0)}` : "off", w: 0.12, c: srOk ? 1 : inZone ? 0.55 : 0.25 },
            { id: "st", off: !P.stOn, pass: !P.stOn || stOk, val: P.stOn ? (T[L].sdir > 0 ? "▲ up" : "▼ down") : "off", w: 0.08, c: stOk ? 1 : 0 },
            { id: "zone", off: !P.zOn, pass: zc.ok, val: zc.txt, w: 0.1, c: zc.ok ? (zc.bonus ? 1 : 0.7) : 0 },
            { id: "vol", pass: volOk, val: vol.toFixed(2), w: 0.08, c: volOk ? (vol >= 0.7 && vol <= 1.4 ? 1 : 0.6) : 0 },
            { id: "cb", off: !SG.req.cb, pass: Boolean(cbx && cbx.sg && cbx.sg.dir === dir), val: cbx && cbx.sg ? `${CB_SET[cbx.sg.setup] || cbx.sg.setup} ${cbx.sg.score}${cbx.sg.dir === dir ? "" : " (other side)"}` : "—", w: 0.14, c: cbx && cbx.sg && cbx.sg.dir === dir ? 1 : 0.15 },
            { id: "bb", off: !SG.req.bb, pass: Boolean(T[L].bv) && (dir > 0 ? T[L].bp <= SG.bbRoom : T[L].bp >= 1 - SG.bbRoom), val: T[L].bv ? `%B ${T[L].bp.toFixed(2)}` : "—", w: 0.06, c: T[L].bv && (dir > 0 ? T[L].bp <= SG.bbRoom : T[L].bp >= 1 - SG.bbRoom) ? 1 : 0.2 },
            { id: "chop", pass: flips <= SG.maxFlips, val: `${flips} flips`, w: 0.08, c: flips <= 1 ? 1 : flips <= SG.maxFlips ? 0.6 : 0 }
        ];
        let sw = 0, sc = 0; rows.forEach(r => { if (!r.off) { sw += r.w; sc += r.w * r.c; } });
        const score = Math.round(100 * sc / (sw || 1)), act = rows.filter(r => !r.off);
        const tr = rows.filter(r => TRIGS.includes(r.id) && SG.req[r.id]);     // triggers = the entry EVENTS you ticked
        const trigOk = !tr.length || (SG.trigMode === "ANY" ? tr.some(r => r.pass) : tr.every(r => r.pass));
        const confOk = rows.every(r => TRIGS.includes(r.id) || r.off || !SG.req[r.id] || r.pass);
        const ok = trigOk && confOk && score >= SG.minQ;
        return {
            dir, f5, f1, sig, vol, rows, score, ok, passed: act.filter(r => r.pass).length, total: act.length, crossed, flips, k: K_(0), dd: Dd(0), sdir: T[L].sdir,
            zoneTxt: zc.txt, zoneOk: zc.ok, trig: rows.filter(r => TRIGS.includes(r.id) && !r.off && r.pass).map(r => r.id)
        };
    };
    const a = evalDir(trend), b = evalDir(-trend);
    if (both) return [a, b];
    return a.ok ? a : b.ok ? b : a;       // an event in either direction can fire; otherwise show the trend side
}

/* ================================================================
   WEBSOCKET CORE
================================================================ */
function sendWS(payload, { timeout = 10000, type = "request" } = {}) {
    if (!wsOpen()) return Promise.reject(new Error("WebSocket unavailable."));
    S.rid = S.rid >= 2147483000 ? 1 : S.rid + 1;
    const id = (payload.req_id = S.rid);
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { if (S.pending.delete(id)) reject(new Error(`${type} timed out.`)); }, timeout);
        S.pending.set(id, { resolve, reject, timer });
        try { S.ws.send(JSON.stringify(payload)); } catch (e) { clearTimeout(timer); S.pending.delete(id); reject(e); }
    });
}
function rejectAll(reason) { for (const p of S.pending.values()) { clearTimeout(p.timer); p.reject(new Error(reason)); } S.pending.clear(); }
function onMsg(raw) {
    S.lastMsg = Date.now();
    let m; try { m = JSON.parse(raw); } catch { return; }
    const p = S.pending.get(m.req_id);        // settle BEFORE routing: subscribe replies are also stream messages
    if (p) {
        clearTimeout(p.timer); S.pending.delete(m.req_id);
        m.error ? p.reject(Object.assign(new Error(m.error.message || "Deriv request failed."), { code: m.error.code })) : p.resolve(m);
    }
    if (m.error) return void log(`Deriv error [${m.error.code || "?"}] ${m.error.message || ""}`, "error");
    ({ tick: onTick, proposal: onProposal, proposal_open_contract: onContract, balance: onBalance })[m.msg_type]?.(m);
}
async function forget(id) { if (id && wsOpen()) try { await sendWS({ forget: id }, { timeout: 5000, type: "forget" }); } catch { } }
async function dropTick() { const id = S.subTick; S.subTick = null; await forget(id); }
function onBalance(m) {
    const b = num(m.balance?.balance, NaN);
    if (Number.isFinite(b)) S.bal = b;
    if (m.balance?.currency) S.cur = m.balance.currency;
    ui();
}

/* ================================================================
   MARKET DATA
================================================================ */
async function fetchHistory(sym, tries = 3, count = 600) {
    for (let i = 0; i < tries; i++) {
        try {
            const r = await sendWS({ ticks_history: sym, count, end: "latest", style: "ticks" }, { timeout: 15000, type: `history ${sym}` });
            const p = r.history?.prices || [], t = r.history?.times || [];
            return p.map((x, k) => ({ q: Number(x), e: Number(t[k]) })).filter(x => Number.isFinite(x.q) && Number.isFinite(x.e));
        } catch (e) { if (i === tries - 1 || !wsOpen()) throw e; await sleep(400 * (i + 1)); }
    }
}
/* ---------- chart series: ticks, or candles of the displayed timeframe (signals run on whichever is displayed) ---------- */
const series = () => (TFS[V.tf] ? S.B : S.ticks);
function barsFromTicks(T, tf) {
    const out = []; let cur = null;
    for (const t of T) {
        const b = Math.floor(t.e / tf) * tf;
        if (!cur || cur.e !== b) { if (cur) out.push(cur); cur = { e: b, o: t.q, h: t.q, l: t.q, c: t.q, q: t.q }; }
        else { if (t.q > cur.h) cur.h = t.q; if (t.q < cur.l) cur.l = t.q; cur.c = cur.q = t.q; }
    }
    if (cur) out.push(cur);
    return out;
}
async function prepBars() {
    const tf = TFS[V.tf], g = ++S.bgen, sym = S.sym;
    if (!tf) { S.B = []; return; }
    if (tf >= 60 && sym && wsOpen()) {                                       // Deriv serves candles natively (20m is built from 10m) → deep history
        try {
            const B = await candlesFor(sym, tf, CHART_BARS);
            if (g !== S.bgen || sym !== S.sym) return;
            if (B.length > 80) { S.B = B; return; }
        } catch (e) { log(`Candle history failed → ${e.message} (building from ticks)`, "warn"); }
    }
    if (g !== S.bgen) return;
    S.B = barsFromTicks(S.ticks, tf); buildInd(S.B); S.B.tfs = tf;
}
function updateBars(q, e) {
    const tf = TFS[V.tf], B = S.B; if (!tf || !B.length) return;
    const b = Math.floor(e / tf) * tf, last = B[B.length - 1];
    if (last.e === b) { if (q > last.h) last.h = q; if (q < last.l) last.l = q; last.c = last.q = q; calcInd(B, B.length - 1); }
    else if (b > last.e) { B.push({ e: b, o: q, h: q, l: q, c: q, q }); calcInd(B, B.length - 1); if (B.length > MAX_BARS) B.shift(); }
}
const analyzeNow = () => { const A = series(); return A.length >= 70 ? analyze(A.length > 900 ? A.slice(-900) : A, S.zones, TFS[V.tf]) : null; };
async function setTF(tf) {
    V.tf = tf; V.span = SPAN[tf]; V.off = 0; V.ys = 1;
    document.querySelectorAll("#tfBtns [data-tf]").forEach(x => x.classList.toggle("on", x.dataset.tf === tf));
    set("tfNote", tf === "TICK" ? "signals: ticks" : `signals: ${tf} candles`);
    S.B = []; redraw();
    await prepBars();
    S.zones = P.zOn ? findZones(series()) : []; S.zN = 0; reeval();
}

/* Serialised market switching: ONE switch at a time, latest request wins — chart, ranking and reconnects never clash */
async function useMarket(sym, force = false) {
    if (!sym || !ready() || S.busy) return false;
    if (S.switching) { S.want = { sym, force }; return false; }
    S.switching = true; manualUI();
    let ok = false;
    try { let job = { sym, force }; while (job) { S.want = null; ok = await loadMarket(job.sym, job.force); job = S.want; } }
    finally { S.switching = false; manualUI(); armSoon(); rulesSync(); contractUI(); }
    return ok;
}
async function loadMarket(sym, force) {
    if (!force && sym === S.sym && S.subTick) return true;
    const g = ++S.gen; S.lastTick = Date.now();
    await disarm(); await dropTick();
    let T = [];
    try { T = await fetchHistory(sym, 3, 5000); } catch (e) { log(`History ${sym} failed → ${e.message}`, "warn"); }
    if (g !== S.gen) return false;
    buildInd(T);
    S.ticks = T; S.sym = sym; S.marks = []; S.res = null; S.zN = 0; S.sigOk = false; D.tmp = null; V.off = 0; S.bar = null; S.qErr = "";
    if (TFS[V.tf]) { await prepBars(); if (g !== S.gen) return false; }
    S.zones = P.zOn ? findZones(series()) : [];
    S.res = analyzeNow();
    ls.set("pw3-sym", sym); if (fixDur(true)) renderDock(); cfLoad(sym);
    set("symName", `${sym} · ${NAMES[sym]}`);
    if (K.type === "MULT") { snapMult(); renderDock(); }
    try {
        const r = await sendWS({ ticks: sym, subscribe: 1 }, { timeout: 7000, type: `ticks ${sym}` });
        const id = r?.subscription?.id || null;
        if (g !== S.gen) { await forget(id); return false; }
        S.subTick = id; log(`Streaming ${sym} (${T.length} ticks loaded)`);
        renderRank(); renderHud(); redraw();
        return true;
    } catch (e) { log(`Tick subscription failed → ${e.message}`, "error"); return false; }
}
function onTick(m) {
    const t = m.tick;
    if (t && LB.live) labTick(t);
    if (t && t.symbol !== S.sym) ruleTickOther(t);
    if (!t || t.symbol !== S.sym) return;
    const q = Number(t.quote), e = Number(t.epoch);
    if (!Number.isFinite(q) || !Number.isFinite(e)) return;
    const T = S.ticks, last = T[T.length - 1];
    if (last && e <= last.e) return;
    T.push({ q, e }); calcInd(T, T.length - 1);
    if (T.length > MAX_TICKS) T.shift();
    updateBars(q, e);
    S.lastTick = Date.now(); S.staleHits = 0;
    if (P.zOn && ++S.zN % 5 === 1) S.zones = findZones(series());
    S.res = analyzeNow();
    if (S.paper) paperTick(q, e);
    if (SH.length) shadowTick(q, e);
    checkSignal(S.res);
    tfTick(S.sym, q, e); if (ruleLive()) rulesEval(S.sym, S.ticks, S.res);
    renderHud(); redraw();
}

/* ---------- scan + ranking ---------- */
async function scan(reason = "manual") {
    if (!ready() || S.scanning) return null;
    S.scanning = true; $("scanBtn").textContent = "SCANNING…"; $("scanBtn").disabled = true;
    try {
        log(`Scanning ${SYMS.length} markets (${reason})…`);
        const out = []; let i = 0;
        await Promise.all([0, 1, 2].map(async () => {
            while (i < SYMS.length) {
                const s = SYMS[i++];
                try {
                    const T = await fetchHistory(s, 2, 600); buildInd(T);
                    const a = analyze(T, P.zOn ? findZones(T) : []);
                    if (a) out.push({ sym: s, bias: a.dir > 0 ? "RISE" : "FALL", z5: a.f5.z, z1: a.f1.z, vol: a.vol, flips: a.flips, sdir: a.sdir, k: a.k, zone: a.zoneTxt, zoneOk: a.zoneOk, score: a.score, sigma: a.sig });
                } catch (e) { log(`${s} history failed → ${e.message}`, "warn"); }
            }
        }));
        out.sort((a, b) => b.score - a.score);
        S.rank = out; S.rankAt = Date.now(); renderRank();
        if (out[0]) log(`Best market → ${out[0].sym} ${out[0].bias} (score ${out[0].score})`);
        return out[0] || null;
    } finally { S.scanning = false; $("scanBtn").textContent = "SCAN"; $("scanBtn").disabled = false; }
}
function renderRank() {
    const b = $("rankRows"); if (!b) return;
    b.innerHTML = "";
    set("rankTime", S.rankAt ? new Date(S.rankAt).toLocaleTimeString([], { hour12: false }) : "not scanned");
    const ranked = new Set(S.rank.map(r => r.sym)), cell = (tr, v, cls = "") => { const td = document.createElement("td"); td.textContent = v; if (cls) td.className = cls; tr.appendChild(td); return td; };
    const rows = [...S.rank, ...SYMS.filter(s => !ranked.has(s)).map(s => ({ sym: s, none: true }))];
    rows.forEach((r, i) => {
        const tr = document.createElement("tr"); if (r.sym === S.sym) tr.className = "sel";
        cell(tr, r.none ? "·" : i + 1, "mut");
        const td = cell(tr, r.sym); const sm = document.createElement("small"); sm.textContent = NAMES[r.sym].replace("Volatility ", "V") + (S.unsup[ukey(r.sym)] ? " · ✕ option not offered" : ""); td.appendChild(sm); if (S.unsup[ukey(r.sym)]) { tr.classList.add("na"); tr.title = S.unsup[ukey(r.sym)].reason; }
        if (r.none) { for (let k = 0; k < 8; k++) cell(tr, "—", "mut"); }
        else {
            cell(tr, r.bias === "RISE" ? "▲ RISE" : "▼ FALL", r.bias === "RISE" ? "up" : "dn");
            cell(tr, r.z5.toFixed(2)); cell(tr, r.z1.toFixed(2));
            cell(tr, r.vol.toFixed(2), r.vol <= SG.volCap && r.vol >= SG.volMin ? "" : "am");
            cell(tr, String(r.flips), r.flips <= SG.maxFlips ? "" : "am");
            cell(tr, r.sdir > 0 ? "▲" : "▼", r.sdir > 0 ? "up" : "dn");
            cell(tr, r.k.toFixed(0));
            cell(tr, r.zone, r.zoneOk ? "" : "am");
            const sc = document.createElement("td"), w = document.createElement("div"); w.className = "sc";
            const bar = document.createElement("i"); bar.style.width = `${r.score * 0.7}px`; const v = document.createElement("b"); v.textContent = r.score;
            w.append(bar, v); sc.appendChild(w); tr.appendChild(sc);
        }
        tr.onclick = () => pickSymbol(r.sym);
        b.appendChild(tr);
    });
}
async function pickSymbol(sym) {
    if (S.busy) return void toast("Executing a trade — one moment.", 1800, "bad");
    if (!ready()) return void toast("Connect first.", 2000, "bad");
    $("rankP").hidden = true; clearInterval(rankTimer);
    const ok = await useMarket(sym);
    if (!ok && S.sym !== sym) log("Market switch queued / refused — try again if it did not change.", "warn");
}
function openRank() {
    const p = $("rankP"); p.hidden = !p.hidden; clearInterval(rankTimer);
    if (p.hidden) return;
    renderRank();
    if (ready() && Date.now() - S.rankAt > 60000) scan("ranking opened");
    rankTimer = setInterval(() => { if ($("rankAuto").checked && !p.hidden && ready() && !S.scanning) scan("refresh"); }, 60000);
}

/* ================================================================
   QUOTES (pre-armed for speed)
================================================================ */
function sideMatches(longcode, dir) {
    const L = String(longcode || "").toLowerCase(), up = /higher|rise|above/.test(L), dn = /lower|fall|below/.test(L);
    return up === dn ? null : dir === "RISE" ? up : dn;
}
function fixRF() {
    if (S.rfFixed) return;
    S.rfFixed = true; RF = { RISE: RF.FALL, FALL: RF.RISE };
    log(`Rise/Fall mapping corrected → RISE=${RF.RISE}, FALL=${RF.FALL}`, "warn"); armSoon();
}
function qErr(msg) { if (S.qErr !== msg) { S.qErr = msg; manualUI(); } }
function onProposal(m) {
    const p = m.proposal, pt = m.echo_req?.passthrough;
    if (!p || !pt || pt.g !== S.pgen) return;
    const side = pt.side;
    if (side !== "RISE" && side !== "FALL") return;
    if (!NOPAY(K.type)) {
        const sm = sideMatches(p.longcode, side);
        if (sm === false) {
            if (K.type === "RF") return void fixRF();
            if (K.type === "HL" && !S.hlSwap) { S.hlSwap = true; S.armKey = ""; log("Higher/Lower sides were swapped by the server — corrected.", "warn"); return void armSoon(60); }
            return void markUnsup("quote side does not match");
        }
        if (K.type === "HL" && !hasBarrier(p.longcode)) return void markUnsup("barrier ignored — the quote is a plain Rise/Fall");
    }
    const ask = Number(p.ask_price), payout = Number(p.payout);
    if (!p.id || !(ask > 0)) return;
    if (!NOPAY(K.type) && !(payout > 0)) return;                    // multiplier / vanilla have no fixed payout
    S.pp[side] = { id: String(p.id), ask, payout: payout > 0 ? payout : 0, ratio: payout > 0 ? payout / ask : 0, at: Date.now(), stake: num(m.echo_req.amount), dir: side, key: S.armKey };
    S.armFails = 0; S.qErr = ""; manualUI();
}
const fresh = (dir, st) => { const p = S.pp[dir]; return p && p.key === S.armKey && p.key === specKey() && Math.abs(p.stake - st) < 0.001 && Date.now() - p.at < (K.type === "MULT" ? 20000 : QUOTE_TTL) ? p : null; };
function armSoon(ms = 120) { clearTimeout(S.armTimer); S.armTimer = setTimeout(() => { S.armLock = S.armLock.then(syncArm).catch(() => { }); }, ms); }
async function disarm() {
    S.pgen++; const subs = Object.values(S.ppSub);
    S.ppSub = {}; S.pp = { RISE: null, FALL: null }; S.armKey = "";
    await Promise.all(subs.map(forget));
}
// quotes stay armed DURING a trade too, so the next entry after settlement is already one BUY round-trip away
const canArm = () => ready() && S.sym && S.subTick && !S.switching && !(S.busy && !inTrade());

/* Higher/Lower barrier from a TARGET PAYOUT: parallel probes bracket the payout curve, then a fine round interpolates it.
   Barrier distance is in price points (relative barrier), mirrored for the LOWER side. */
async function solveBar(st) {
    const sg = std(deltas(S.ticks.slice(-300))) || 0.5, steps = Math.max(1, durSecs() / tickSec()), base = sg * Math.sqrt(steps), T = K.hl.target;
    const rnd = v => +v.toFixed(Math.min(dec(), 4)); let firstErr = "";
    const run = async ms => (await Promise.all(ms.map(async mm => {
        const o = rnd(mm * base);
        try { const r = await sendWS(quoteReq("RISE", st, o), { timeout: 6000, type: "probe" }), a = Number(r.proposal?.ask_price), pay = Number(r.proposal?.payout); return a > 0 && pay > 0 ? { o, ratio: pay / a } : null; }
        catch (e) { firstErr = firstErr || e.message; return null; }
    }))).filter(Boolean).sort((a, b) => a.o - b.o);
    const interp = pts => {
        if (!pts.length) return null;
        if (T <= pts[0].ratio) return pts[0].o; if (T >= pts[pts.length - 1].ratio) return pts[pts.length - 1].o;
        for (let i = 1; i < pts.length; i++) if (T <= pts[i].ratio) { const a = pts[i - 1], b = pts[i], f = b.ratio === a.ratio ? 0 : (T - a.ratio) / (b.ratio - a.ratio); return a.o + f * (b.o - a.o); }
        return null;
    };
    const canary = await run([1]); if (!canary.length) throw new Error(firstErr || "Invalid barrier");
    const p1 = await run([-1.2, -0.5, -0.15, 0.15, 0.5, 1.8, 3.2]).then(a => [...a, ...canary].sort((x, y) => x.o - y.o));
    let o = interp(p1); if (o === null) throw new Error(firstErr || "no barrier quotes");
    const m1 = o / base, spread = Math.max(0.3, Math.abs(m1)), p2 = await run([-0.12, -0.06, 0.06, 0.12].map(k => m1 + k * spread));
    const o2 = interp([...p1, ...p2].sort((a, b) => a.o - b.o)); if (o2 !== null) o = o2;
    o = rnd(o); log(`Barrier for ${T.toFixed(2)}× payout on ${S.sym} → ${barStr(true, o)} / ${barStr(false, o)}`, "info");
    return o;
}
function ensureBar(st) {
    const key = barKey();
    if (S.bar && S.bar.key === key && Date.now() - S.bar.at < 120000) return Promise.resolve(S.bar.o);
    if (S.barP && S.barP.key === key) return S.barP.p;
    const p = solveBar(st).then(o => { S.bar = { key, o, at: Date.now() }; manualUI(); return o; }).finally(() => { if (S.barP && S.barP.key === key) S.barP = null; });
    S.barP = { key, p }; return p;
}
/* A market that cannot give this option (or gives something else) is remembered, shown as ✕ in the ranking and skipped by auto-select */
function markUnsup(reason, sym = S.sym) {
    const k = ukey(sym); if (!sym || S.unsup[k]) return;
    S.unsup[k] = { reason, at: Date.now() }; S.armKey = "";
    log(`${KSHORT[K.type]} not offered on ${sym} → ${reason}`, "warn"); qErr(`${kLabel().split(" · ")[0]} is not offered on ${sym} (${reason})`);
    renderRank(); if (AS.on && !S.busy) setTimeout(() => autoSelect("option not offered here"), 300);
}
async function symSupports(sym, sigma) {
    if (K.type === "RF" && !K.eq) return true;
    const key = ukey(sym), bad = S.unsup[key]; if (bad && Date.now() - bad.at < 600000) return false;
    if (S.supOk[key] && Date.now() - S.supOk[key] < 600000) return true;
    try {
        const bar = K.type === "HL" ? (K.hl.mode === "manual" ? num(K.hl.barrier, 0.5) : Math.max(1e-4, (sigma || 0.5) * Math.sqrt(Math.max(1, durSecs() / (/^1HZ/.test(sym) ? 1 : 2))))) : undefined;
        const r = await sendWS(quoteReq("RISE", stake(), bar, sym), { timeout: 6000, type: "support probe" });
        const p = r.proposal;
        if (!p?.id || !(Number(p.ask_price) > 0)) throw new Error("no quote");
        if (K.type === "HL" && (!hasBarrier(p.longcode) || sideMatches(p.longcode, "RISE") === false)) throw new Error("barrier ignored / sides swapped");
        S.supOk[key] = Date.now(); return true;
    } catch (e) {
        if (/timed out|closed|unavailable/i.test(e.message)) return true;          // network trouble is not a verdict on the market
        S.unsup[key] = { reason: e.message, at: Date.now() }; renderRank(); return false;
    }
}
function quoteError(e) {
    const msg = String(e.message || "");
    if (K.type === "HL" && !S.hlToggled && /contract.?type|not offered|invalid.*(type|contract)|invalid barrier/i.test(msg)) {
        S.hlToggled = true; S.hlCP = !S.hlCP; S.bar = null; S.armKey = ""; S.barFailUntil = 0;
        log(`Higher/Lower: switching to ${S.hlCP ? "CALL/PUT" : "HIGHER/LOWER"} + barrier (previous form was refused).`, "warn"); return armSoon(60);
    }
    if (K.type === "VAN" && /duration/i.test(msg)) qErr("Vanilla: this expiry is not offered — use 1 hour or longer");
    if (K.type === "VAN" && /barrier|strike/i.test(msg)) {          // Deriv lists the strikes it accepts → snap to the nearest for THIS market
        const nums = (msg.match(/[+-]\d+(?:\.\d+)?/g) || []).map(Number);
        if (nums.length >= 2) { const cur = S.strikeUse[S.sym] ?? K.van.strike, n = nearest(nums, cur); if (n !== cur) { S.strikeUse[S.sym] = n; log(`Vanilla strike adjusted for ${S.sym} → ${strikeStr(n)}`, "warn"); renderDock(); armSoon(60); return; } }
    }
    if (!/timed out|closed|unavailable|InvalidToken|RateLimit/i.test(msg) && /not (offered|available|supported)|offering|not valid for|invalid (underlying|symbol)|cannot be (traded|offered)|trading (is )?not/i.test(msg) && !/multiplier|barrier|strike|duration/i.test(msg)) return void markUnsup(msg.slice(0, 80));
    if (K.type === "MULT" && /multiplier/i.test(msg) && S.multFix !== msg) {          // Deriv lists the accepted multipliers in its error → snap to the nearest
        const nums = (msg.match(/\d{2,5}/g) || []).map(Number).filter(v => v !== K.mult);
        if (nums.length >= 2) { S.multFix = msg; K.mult = nums.reduce((a, b) => (Math.abs(b - K.mult) < Math.abs(a - K.mult) ? b : a)); ls.set("pw3-k", K); log(`Multiplier adjusted → ×${K.mult}`, "warn"); renderDock(); armSoon(60); }
    }
}
async function syncArm() {
    if (!canArm()) { if (S.armKey || Object.keys(S.ppSub).length) await disarm(); manualUI(); return; }
    if (Date.now() < S.armBackoff || (K.type === "HL" && K.hl.mode === "payout" && Date.now() < S.barFailUntil)) return;     // refused option: wait, do not hammer
    const st = stake(), key = specKey();
    if (key === S.armKey) return;
    await disarm();
    S.armKey = key; const g = ++S.pgen; let bar;
    if (K.type === "HL" && K.hl.mode === "payout") {
        manualUI();
        try { bar = await ensureBar(st); } catch (e) { if (g === S.pgen) { S.armKey = ""; qErr(`Barrier: ${e.message} — try another distance / payout target`); if (S.armFails++ < 2) log(`Barrier solve failed → ${e.message}`, "warn"); if (!S.hlToggled) quoteError(e); else S.barFailUntil = Date.now() + 30000; } return; }
        if (g !== S.pgen) return;
    }
    await Promise.all(["RISE", "FALL"].map(async side => {
        try {
            const r = await sendWS({ ...quoteReq(side, st, bar), subscribe: 1, passthrough: { side, g } }, { timeout: 7000, type: "quote" });
            const id = r.subscription?.id || null;
            if (g !== S.pgen) return void (await forget(id));
            S.ppSub[side] = id;
        } catch (e) {
            if (g === S.pgen) { S.armKey = ""; qErr(e.message); if (S.armFails++ < 3) log(`Quote ${side} unavailable → ${e.message}`, "warn"); if (S.armFails >= 3) S.armBackoff = Date.now() + 30000; quoteError(e); }
        }
    }));
    manualUI();
}
async function oneShot(dir, st, retry = true) {          // fallback: single quote when no fresh pre-armed one exists
    let bar; if (K.type === "HL" && K.hl.mode === "payout") bar = await ensureBar(st);
    const r = await sendWS(quoteReq(dir, st, bar), { timeout: 5000, type: "quote" });
    const p = r.proposal;
    if (!p?.id) throw new Error("Proposal ID missing.");
    if (K.type === "HL" && !hasBarrier(p.longcode)) throw new Error("This market quoted a plain Rise/Fall instead of Higher/Lower — not trading it.");
    if (!NOPAY(K.type) && sideMatches(p.longcode, dir) === false) {     // safety: never trade the opposite side
        if (!retry || K.type !== "RF") throw new Error("Contract side does not match the signal.");
        S.rfFixed = true; RF = { RISE: RF.FALL, FALL: RF.RISE };
        log(`Rise/Fall mapping corrected → RISE=${RF.RISE}, FALL=${RF.FALL}`, "warn");
        return oneShot(dir, st, false);
    }
    const ask = Number(p.ask_price), payout = Number(p.payout);
    if (!(ask > 0)) throw new Error("Invalid proposal price.");
    if (!NOPAY(K.type) && !(payout > 0)) throw new Error("Invalid proposal payout.");
    return { id: String(p.id), ask, payout: payout > 0 ? payout : 0, ratio: payout > 0 ? payout / ask : 0, at: Date.now(), stake: st, dir };
}

/* ================================================================
   EXECUTION  (manual click and auto entry share ONE gate; same path for every contract family)
================================================================ */
async function execute(dir, src, res) {
    if (S.busy || atCap() || S.switching || !ready() || !S.sym) return false;
    const rb = riskBlock(); if (rb) { toast(`Risk guard: ${rb}`, 3500, "bad"); log(`Blocked by risk guard · ${rb}`, "warn"); return false; }
    S.busy = true;
    const t0 = performance.now(), st = stake(), last = S.ticks[S.ticks.length - 1], opt = optSnap();
    manualUI();
    log(src === "rule" ? `RULE ${res?.rule?.name || ""} ${sideOf(opt.type, dir)} · ${kLabel()} · ${S.sym}` : src === "auto" ? `AUTO ${sideOf(opt.type, dir)} · ${kLabel()} · ${S.sym} · Q ${res.score}${SG.rev ? " · REVERSED" : ""}` : `MANUAL ${sideOf(opt.type, dir)} · ${kLabel()} · ${S.sym}`, "trade");
    try {
        if (st > S.bal * 0.95 && S.exec === "LIVE") throw new Error("Stake exceeds balance protection.");
        const p = fresh(dir, st) || await oneShot(dir, st);
        S.ctxNext = mkCtx(res, src); if (S.stake > st + 0.004) log(`Stake capped ${money(S.stake)} → ${money(st)} (max ${RG.pct}% of balance)`, "warn");
        S.pp[dir] = null;                                  // that quote id is consumed — the stream refills it within a second
        if (src === "auto" && !NOPAY(opt.type) && p.ratio < SG.minPayout - 0.005) {
            log(`Payout ${p.ratio.toFixed(2)}x below minimum — skipped.`, "warn");
            S.busy = false; S.cool = Date.now() + 3000; manualUI(); return false;
        }
        if (last) S.marks.push({ k: "buy", e: last.e, q: last.q, dir });
        if (S.exec === "PAPER") startPaper(dir, p, src, opt);
        else {
            try { await buy(p, src, opt); }
            catch (e) {
                if (S.unconfirmedUntil || /timed out|closed|unavailable/i.test(e.message)) throw e;
                log("Quote moved — retrying once on a fresh quote.", "warn");
                await buy(await oneShot(dir, st), src, opt);
            }
        }
        S.execMs = Math.round(performance.now() - t0); log(`Executed in ${S.execMs} ms`);
        if (!atCap()) { S.busy = false; S.cool = Date.now() + 700; S.sigOk = false; armSoon(); manualUI(); }       // room for more trades → free the gate again
        ui();
        return true;
    } catch (e) {
        log(`Execution failed → ${e.message}`, "error"); toast(`Not executed: ${e.message}`, 3000, "bad");
        if (!S.unconfirmedUntil) { S.busy = false; S.cool = Date.now() + 2000; }
        armSoon(); manualUI();
        return false;
    }
}
async function buy(p, src, opt) {
    log(`BUY ${sideOf(opt.type, p.dir)} · ${S.sym} · ${money(p.ask)}`, "trade");
    let r;
    try { r = await sendWS({ buy: p.id, price: Math.ceil(p.ask * (1 + SLIP) * 100) / 100, subscribe: 1 }, { timeout: 7000, type: "buy" }); }
    catch (e) {
        if (/timed out|closed|unavailable/i.test(e.message)) { S.unconfirmedUntil = Date.now() + 30000; log("BUY unconfirmed — trading paused 30s; check your Deriv statement.", "warn"); }
        throw e;
    }
    const id = Number(r.buy?.contract_id);
    if (!Number.isInteger(id) || id <= 0) throw new Error(`Invalid contract_id: ${r.buy?.contract_id}`);
    const t0 = num(r.buy.start_time) * 1000 || Date.now(), secs = opt.type === "MULT" ? 0 : durSecs(opt);
    const nc = {
        subFails: 0, id, dir: p.dir, opt, src, stake: num(r.buy.buy_price, p.ask), payout: num(r.buy.payout, p.payout), entry: NaN, ee: NaN, profit: 0, ticks: 0, status: "open", done: false,
        tstart: t0, secs, exp: secs ? t0 + secs * 1000 : NaN, sym: S.sym, ctx: S.ctxNext, sub: r.subscription?.id || null
    };
    S.cons.push(nc); liveSave(); rulesSync();        // contract stream requested inside the BUY itself
    S.ratio = nc.payout > 0 ? nc.payout / nc.stake : 0; S.trades++;
    log(`BUY ACCEPTED → contract ${id}`, "trade");
    contractUI(); ui();
}
async function subscribeContract(c) {
    c = c || S.contract; if (!c) return;
    const r = await sendWS({ proposal_open_contract: 1, contract_id: c.id, subscribe: 1 }, { timeout: 7000, type: "contract" });
    const id = r?.subscription?.id || null;
    if (!S.cons.includes(c)) await forget(id); else c.sub = id;
}
function onContract(m) {
    const k = m.proposal_open_contract, c = k && S.cons.find(x => x.id === Number(k.contract_id));
    if (!k || !c) return;
    const f = (v, d) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? d : Number(v));
    c.entry = f(k.entry_spot, c.entry); c.ee = f(k.entry_tick_time, c.ee); c.payout = f(k.payout, c.payout); c.stake = f(k.buy_price, c.stake);
    c.profit = f(k.profit, c.profit); c.status = k.status || c.status; c.bid = f(k.bid_price, c.bid);
    if (k.date_expiry) c.exp = Number(k.date_expiry) * 1000;
    if (k.date_start) c.tstart = Number(k.date_start) * 1000;
    c.ticks = Array.isArray(k.tick_stream) ? k.tick_stream.length : f(k.tick_count, c.ticks);
    try { guardLive(c, k); } catch (e) { log(`Guard error → ${e.message}`, "warn"); }
    contractUI(); redraw();
    const fin = Number(k.is_expired) === 1 || Number(k.is_sold) === 1 || ["won", "lost", "sold", "cancelled"].includes(String(k.status || "").toLowerCase());
    if (fin && !c.done) {
        c.done = true;
        const profit = f(k.profit, f(k.sell_price, 0) - f(k.buy_price, c.stake)), sub = c.sub;
        c.sub = null; dropTrade(S.cons, c); forget(sub);
        finish(profit, `CONTRACT ${c.id}`, c);
    }
}
/* close an open multiplier early (live: SELL at market · paper: settle at the current price) */
async function closeTrade(tr) {
    const c = tr && !tr.paper0 && S.cons.includes(tr) ? tr : (tr ? null : S.contract), p = tr && S.paps.includes(tr) ? tr : (tr ? null : S.paper);
    if (p && !c) { paperEnd(p, paperProfit(p), "PAPER CLOSE"); return; }
    if (!c || c.closing || c.done) return;
    c.closing = true; $("tcClose").disabled = true;
    try {
        const r = await sendWS({ sell: c.id, price: 0 }, { timeout: 6000, type: "sell" });
        const sf = num(r.sell?.sold_for, NaN); log(`SELL requested → ${money(sf)}`, "trade");
        setTimeout(() => {                                   // normally the contract stream reports is_sold first; this is the safety net
            if (S.cons.includes(c) && !c.done) {
                c.done = true; const sub = c.sub; c.sub = null; dropTrade(S.cons, c); forget(sub);
                finish(Number.isFinite(sf) ? sf - c.stake : c.profit, `CONTRACT ${c.id}`, c);
            }
        }, 2500);
    } catch (e) { c.closing = false; $("tcClose").disabled = false; toast(`Close failed: ${e.message}`, 3000, "bad"); log(`SELL failed → ${e.message}`, "error"); }
}
function startPaper(dir, p, src, opt) {
    const ob = opt.type === "HL" ? (curBar() ?? 0.5) : 0;
    const sgT = std(deltas(S.ticks.slice(-300))) || 0.5, ppp = p.ask / Math.max(1e-9, 0.4 * sgT * Math.sqrt(Math.max(1, durSecs(opt) / tickSec())));     // paper-only estimate of vanilla payout-per-point (ATM premium ≈ 0.4σ√T)
    const np = { dir, src, opt, stake: p.ask, payout: p.payout, entry: null, ee: NaN, n: 0, secs: opt.type === "MULT" ? 0 : durSecs(opt), b: dir === "RISE" ? ob : -ob, profit: 0, t0: Date.now(), ppp, ctx: S.ctxNext, sym: S.sym, minE: LABC.real ? Date.now() + labLag() : 0 };
    if (LABC.real && np.payout > np.stake) np.payout = round2(np.stake + (np.payout - np.stake) * (1 - Math.random() * 0.03));   // payout slippage
    np.lastE = S.ticks.length ? S.ticks[S.ticks.length - 1].e : 0; S.paps.push(np); paperSave(); rulesSync(); S.ratio = p.payout > 0 ? p.payout / p.ask : 0; S.trades++;
    log(`PAPER ${sideOf(opt.type, dir)} · ${kLabel()} · stake ${money(p.ask)}${p.payout ? ` · payout ${money(p.payout)}` : ""}`, "trade");
    contractUI(); ui();
}
function paperProfit(p) {                                                            // what a paper trade is worth right now (modelled sell price) — lets you close any paper trade
    if (p.entry === null || p.entry === undefined) return 0;                         // not started yet → stake back
    const k = p.opt.type, q = lastQ(p.sym);
    if (k === "MULT" || k === "VAN") return Number.isFinite(p.profit) ? p.profit : 0;
    if (q === undefined) return -p.stake;
    const left = p.opt.unit === "t" ? Math.max(0, p.opt.dv - p.n) * tickSecOf(p.sym) : Math.max(0, p.ee + p.secs - (p.lastE || p.ee)), r = Math.max(0.5, left / tickSecOf(p.sym)), dir = p.dir === "RISE" ? 1 : -1;
    const pw = Phi(dir * (q - (p.entry + p.b)) / (sigmaOf(p.sym) * Math.sqrt(r))); return round2(p.payout * pw * 0.97 - p.stake);
}
function paperEnd(x, profit, label) {
    if (!x || !S.paps.includes(x)) return; dropTrade(S.paps, x);
    finish(round2(profit), label, x);
}
function paperTick(q, e) { for (const p of [...S.paps]) if (p.sym === S.sym) paperOne(p, q, e); }
async function paperCatch(p) {                                                       // replay ticks missed while the link was down / the page was closed
    if (!p.lastE || !ready() || p.catching) return; p.catching = true;
    try {
        for (let k = 0; k < 6 && S.paps.includes(p); k++) {
            const r = await sendWS({ ticks_history: p.sym, start: Math.floor(p.lastE) + 1, end: "latest", count: 5000, style: "ticks" }, { timeout: 20000, type: `catch-up ${p.sym}` });
            const t = r.history?.times || [], pr = r.history?.prices || []; let fed = 0;
            for (let i = 0; i < t.length && S.paps.includes(p); i++) { const e = Number(t[i]); if (e > p.lastE) { paperOne(p, Number(pr[i]), e); fed++; } }
            if (t.length < 5000 || !fed) break;
        }
    } catch (e) { log(`Paper catch-up ${p.sym} failed → ${e.message}`, "warn"); } finally { p.catching = false; }
}
function paperOne(p, q, e) {
    if (e <= (p.lastE || 0)) return; p.lastE = e;
    if (p.entry === null) { if (p.minE && Date.now() < p.minE) return; p.entry = q; p.ee = e; p.n = 0; contractUI(); return; }      // entry spot = first tick after the (simulated) purchase lag      // entry spot = first tick AFTER purchase
    p.n++;
    if (p.opt.type === "MULT") {
        const pr = p.stake * p.opt.mult * (q - p.entry) / p.entry * (p.dir === "RISE" ? 1 : -1), tp = p.opt.tp, sl = p.opt.sl;
        p.profit = Math.max(pr, -p.stake);
        if (p.profit <= -p.stake + 1e-9) return paperEnd(p, -p.stake, "PAPER STOP-OUT");
        if (sl > 0 && p.profit <= -sl) return paperEnd(p, -sl, "PAPER STOP-LOSS");
        if (tp > 0 && p.profit >= tp) return paperEnd(p, tp, "PAPER TAKE-PROFIT");
        if (guardPaper(p, q, e)) return;
        return void contractUI();
    }
    if (p.opt.type === "VAN") {
        const sk = p.entry + (p.opt.strike || 0), inV = Math.max(0, (p.dir === "RISE" ? 1 : -1) * (q - sk));
        p.profit = round2(inV * p.ppp - p.stake);
        if (guardPaper(p, q, e)) return;
        if (e >= p.ee + p.secs) return paperEnd(p, p.profit, "PAPER");
        return void contractUI();
    }
    if (guardPaper(p, q, e)) return;
    contractUI();
    if (!(p.opt.unit === "t" ? p.n >= p.opt.dv : e >= p.ee + p.secs)) return;
    const win = p.dir === "RISE" ? q > p.entry + p.b : q < p.entry + p.b;                  // ties lose (barrier is relative to entry; 0 for Rise/Fall)
    paperEnd(p, win ? p.payout - p.stake : -p.stake, "PAPER");
}
function finish(profit, label, x) {
    S.pl += profit; S.lastPL = profit;
    const won = profit > 0, lost = profit < 0, src = x.src || "manual", kind = x.opt?.type || "RF";
    log(`${label} ${sideOf(kind, x.dir)} ${won ? "WIN" : lost ? "LOSS" : "FLAT"} · ${money(profit)}`, won ? "win" : lost ? "warn" : "info");
    if (won) S.wins++; if (lost) S.losses++;
    if (src === "auto") S.autoTrades++;
    const lt = S.ticks[S.ticks.length - 1]; if (lt) S.marks.push({ k: "res", e: lt.e, q: lt.q, res: won ? "W" : lost ? "L" : "=" });
    if (S.marks.length > 80) S.marks.splice(0, S.marks.length - 80);
    S.hist.unshift({ t: Date.now(), sym: x.sym || S.sym, dir: x.dir, kind, stake: x.stake, profit, src }); if (S.hist.length > 100) S.hist.pop();
    flash(`${won ? "WIN" : lost ? "LOSS" : "FLAT"} ${profit >= 0 ? "+" : ""}${money(profit)}`, won ? "win" : "loss"); beep(won ? 988 : 330);
    S.cool = Date.now() + (Math.max(0, SG.cooldown) + (lost ? RG.lossCool : 0)) * 1000; S.sigOk = false;
    if (x.ctx) jrAdd(x.ctx, won ? 1 : 0, profit, x.stake, S.exec === "LIVE" ? "L" : "P");
    S.busy = false; contractUI(true); ui(); renderTrades(); armSoon();
    if (SG.auto) {
        if (S.pl <= SG.maxLoss) autoOff("SESSION MAX LOSS");
        else if (S.pl >= SG.takeProfit) autoOff("SESSION TAKE PROFIT");
        else if (SG.maxTrades > 0 && S.autoTrades >= SG.maxTrades) autoOff("MAX AUTO TRADES");
    }
    riskAfter(profit);
    if (AS.on) setTimeout(() => autoSelect("after trade"), 1200);
}
/* ================================================================
   JOURNAL · SHADOW TESTS · DATA GATE · RISK GUARDS   (v3.2)
   - every closed trade (paper/live) is journaled with its setup
   - COLLECT: every signal is also shadow-tested (no stake) so data piles up fast
   - USE DATA: auto entries only fire for setups with a proven edge in the journal
   - risk guards: daily loss/profit, loss-streak pause, extra cooldown, stake cap
================================================================ */
const dayKey = () => new Date().toLocaleDateString("en-CA");
const DAYB = { d: "", pl: 0, n: 0, consec: 0, haltUntil: 0, why: "" };
const DAY = Object.assign({}, DAYB, ls.get("pw3-day", {}));
const dayRoll = () => { if (DAY.d !== dayKey()) { Object.assign(DAY, DAYB, { d: dayKey() }); ls.set("pw3-day", DAY); } };
const eod = () => { const d = new Date(); d.setHours(23, 59, 59, 999); return d.getTime(); };
const hhmm = t => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
function riskBlock() {
    dayRoll();
    if (Date.now() < DAY.haltUntil) return `${DAY.why} (until ${hhmm(DAY.haltUntil)})`;
    return "";
}
function riskAfter(profit) {                                  // called from finish()
    dayRoll();
    DAY.pl = round2(DAY.pl + profit); DAY.n++;
    if (profit > 0) DAY.consec = 0; else if (profit < 0) DAY.consec++;
    let why = "", until = 0;
    if (RG.dLoss > 0 && DAY.pl <= -RG.dLoss) { why = `Daily loss limit ${money(-RG.dLoss)} reached`; until = eod(); }
    else if (RG.dProfit > 0 && DAY.pl >= RG.dProfit) { why = `Daily profit target ${money(RG.dProfit)} reached`; until = eod(); }
    else if (RG.streak > 0 && DAY.consec >= RG.streak) { why = `${DAY.consec} losses in a row`; until = Date.now() + Math.max(1, RG.pause) * 60000; DAY.consec = 0; }
    if (why) {
        DAY.haltUntil = until; DAY.why = why;
        log(`RISK GUARD · ${why} — trading paused until ${hhmm(until)}`, "warn"); toast(`Risk guard: ${why}`, 4500, "bad");
        if (SG.auto) autoOff(why);
    }
    ls.set("pw3-day", DAY); renderLearn();
}

/* ---------- journal ---------- */
const JR = ls.get("pw3-journal", []);
let jrT = 0;
const jrSave = () => { clearTimeout(jrT); jrT = setTimeout(() => ls.set("pw3-journal", JR), 600); };
const durLabel = () => (K.type === "MULT" ? `x${K.mult}` : `${K.dv}${K.unit}`);
const bandOf = sc => Object.keys(CATS).find(c => inCat(sc, c)) || "-";
function mkCtx(res, src) {
    const r = res || S.res, trig = (r?.trig || []).slice().sort().join("+");
    const mr = S.rank.find(x => x.sym === S.sym);
    return { s: S.sym, k: K.type, d: durLabel(), f: V.tf, g: src === "manual" ? "manual" : (trig || "conf"), r: SG.rev ? 1 : 0, q: r?.score ?? 0, m: mr ? bandOf(mr.score) : "-", h: new Date().getHours() };
}
function jrAdd(c, win, profit, stk, x) {
    JR.push({ t: Date.now(), ...c, w: win, roi: stk > 0 ? profit / stk : 0, p: round2(profit), x });
    if (JR.length > 4000) JR.splice(0, JR.length - 4000);
    jrSave(); renderLearnSoon();
}
const sKey = r => `${r.k}|${r.d}|${r.f}|${r.g}${r.r ? "⇄" : ""}`;
function agg(rs) {
    const n = rs.length; if (!n) return { n: 0, w: 0, mean: 0, se: 0, wr: 0, lo: 0 };
    let w = 0, s = 0; rs.forEach(r => { w += r.w; s += r.roi; });
    const m = s / n; let v = 0; rs.forEach(r => { v += (r.roi - m) ** 2; });
    const se = n > 1 ? Math.sqrt(v / (n - 1)) / Math.sqrt(n) : 1;
    return { n, w, mean: m, se, wr: w / n, lo: m - SG.lZ * se };
}
const setupLabel = g => g.split("+").map(t => FACT_LAB[t.replace("⇄", "")] || t).join("+");
/* the gate: USE DATA only lets an auto entry through when its setup has a proven edge */
function learnGate(res) {
    if (SG.learn !== "USE") return { ok: true };
    const c = mkCtx(res, "auto"), kk = sKey(c);
    const here = agg(JR.filter(r => r.s === c.s && sKey(r) === kk)), all = agg(JR.filter(r => sKey(r) === kk));
    const st = here.n >= SG.lMin ? here : all.n >= SG.lMin * 2 ? all : null, where = st === here ? c.s : "all markets";
    if (!st) return { ok: false, why: `not enough data yet (${here.n} on ${c.s} / ${all.n} overall, need ${SG.lMin})` };
    const pct = `${Math.round(st.wr * 100)}% wins · ROI ${(st.mean * 100).toFixed(0)}% · ${st.n} trades on ${where}`;
    return st.lo > 0 ? { ok: true, why: `proven edge — ${pct}` } : { ok: false, why: `no proven edge — ${pct}` };
}
/* market order for auto-select */
function learnOrder(order) {
    if (LB.run) {
        const k = order.filter(r => labPick(r.sym)); if (k.length < order.length) log(`Lab: ${order.length - k.length} market(s) skipped — no proven strategy there.`, "info");
        k.sort((a, b) => labPick(b.sym).lo - labPick(a.sym).lo); const f = order[0];
        return f && f.sym === S.sym && k.includes(f) ? [f, ...k.filter(x => x !== f)] : k;
    }
    if (SG.learn === "OFF" || order.length < 2) return order;
    const dl = durLabel(), ed = r => agg(JR.filter(x => x.s === r.sym && x.k === K.type && x.d === dl && x.f === V.tf));
    const info = new Map(order.map(r => [r, ed(r)]));
    if (SG.learn === "USE") {
        const keep = order.filter(r => { const a = info.get(r); return !(a.n >= SG.lMin && a.mean < 0); });
        if (keep.length < order.length) log(`Data: ${order.length - keep.length} market(s) skipped — proven losing for this option.`, "info");
        return keep.sort((a, b) => info.get(b).lo * (info.get(b).n >= SG.lMin ? 1 : 0) - info.get(a).lo * (info.get(a).n >= SG.lMin ? 1 : 0));
    }
    const minN = Math.min(...order.map(r => info.get(r).n)), cur = order.find(r => r.sym === S.sym);
    const rest = order.filter(r => r !== cur).sort((a, b) => info.get(a).n - info.get(b).n);
    return cur && info.get(cur).n <= minN + 10 ? [cur, ...rest] : rest.concat(cur ? [cur] : []);
}

/* ---------- shadow tests (hypothetical trades on every signal — no stake) ---------- */
const SH = [];
function shadowAdd(dir, res) {
    if (SG.learn === "OFF" || !["RF", "HL"].includes(K.type) || SH.length >= 24 || !S.ticks.length) return;
    const opt = optSnap(), ob = K.type === "HL" ? (curBar() ?? 0.5) : 0;
    SH.push({ dir, sym: S.sym, ctx: mkCtx(res, "auto"), n: 0, entry: null, ee: 0, ticks: opt.unit === "t" ? opt.dv : 0, secs: durSecs(opt), b: dir === "RISE" ? ob : -ob, ratio: clamp(S.pp[dir]?.ratio || S.ratio || 1.9, 1.05, 3) });
}
function shadowTick(q, e) {
    for (let i = SH.length - 1; i >= 0; i--) {
        const x = SH[i];
        if (x.sym !== S.sym) { SH.splice(i, 1); continue; }
        if (x.entry === null) { x.entry = q; x.ee = e; continue; }
        x.n++;
        if (!(x.ticks ? x.n >= x.ticks : e >= x.ee + x.secs)) continue;
        SH.splice(i, 1);
        const tie = q === x.entry + x.b, win = !tie && (x.dir === "RISE" ? q > x.entry + x.b : q < x.entry + x.b);
        jrAdd(x.ctx, win ? 1 : 0, tie ? 0 : win ? x.ratio - 1 : -1, 1, "S");
    }
}

/* ---------- panel (injected into the drawer; no HTML changes needed) ---------- */
let lnT = 0;
const renderLearnSoon = () => { if (!lnT) lnT = setTimeout(() => { lnT = 0; renderLearn(); }, 800); };
function buildLearn() {
    const tabs = $("drTabs"), body = document.querySelector("#drawer .dr-b"); if (!tabs || !body || $("paneLearn")) return;
    const b = document.createElement("button"); b.dataset.tab = "learn"; b.textContent = "LEARN"; tabs.insertBefore(b, $("drClose"));
    const pb = document.createElement("button"); pb.dataset.pan = "learn"; pb.title = "Journal, learning and risk guards"; pb.textContent = "◈ DATA"; $("panBtns").appendChild(pb);
    const p = document.createElement("div"); p.className = "pane"; p.id = "paneLearn";
    const rg = (k, l, mx, st = 1) => `<label>${l}<input type="number" data-rg="${k}" min="0" max="${mx}" step="${st}"></label>`;
    p.innerHTML = `
      <div class="sub">RISK GUARDS</div>
      <div class="grid2">${rg("dLoss", "Daily loss limit $ (0=off)", 99999)}${rg("dProfit", "Daily profit target $ (0=off)", 99999)}${rg("streak", "Pause after N losses in a row (0=off)", 50)}${rg("pause", "Pause length (min)", 600)}${rg("lossCool", "Extra cooldown after a loss (s)", 600)}${rg("pct", "Max stake % of balance (0=off)", 100, 0.5)}</div>
      <div class="row"><span class="note" id="rgState" style="flex:1"></span><button id="rgReset" class="btn sm">RESET DAY / RESUME</button></div>
      <p class="note">Limits count both paper and live trades for today (resets at midnight). When one trips, auto entry stops and new trades are blocked until the time shown — or until you press RESET DAY / RESUME. The stake cap lowers your stake automatically when it is above the % of your balance.</p>
      <div class="sub">LEARNING</div>
      <label>Mode<select id="lnMode"><option value="OFF">OFF — just record my trades</option><option value="COLLECT">COLLECT — also shadow-test every signal</option><option value="USE">USE DATA — only auto-trade proven setups</option></select></label>
      <div class="grid2"><label>Min trades before trusting a setup<input type="number" data-ln="lMin" min="5" max="500" step="5"></label><label>Strictness (0 loose – 2 strict)<input type="number" data-ln="lZ" min="0" max="2" step="0.25"></label></div>
      <p class="note"><b>COLLECT</b>: every signal is also tested in the background (no stake) on Rise/Fall and Higher/Lower, so the journal fills quickly — best used on PAPER with auto + auto-select on. <b>USE DATA</b>: an auto entry only fires when its setup (option · duration · timeframe · trigger · reverse) has a proven positive return on this market, or across all markets once there is enough data. Unproven signals are still shadow-tested, so they can earn their place. With auto-select, markets proven losing are skipped.</p>
      <div class="row"><button id="lnExport" class="btn sm">EXPORT DATA</button><button id="lnClear" class="btn sm">CLEAR DATA</button></div>
      <div id="lnState" class="note"></div><div id="lnTables"></div>`;
    body.appendChild(p);
    p.addEventListener("change", ev => {
        const e = ev.target;
        if (e.id === "lnMode") { SG.learn = e.value; ls.set("pw3-sg", SG); log(`Learning mode → ${e.value}`, "trade"); toast(`Learning: ${e.value}`, 1800, "ok"); return renderLearn(); }
        if (e.dataset.rg) { RG[e.dataset.rg] = clamp(num(e.value, 0), num(e.min), num(e.max)); ls.set("pw3-rg", RG); armSoon(200); return renderLearn(); }
        if (e.dataset.ln) { SG[e.dataset.ln] = clamp(num(e.value, SG[e.dataset.ln]), num(e.min), num(e.max)); ls.set("pw3-sg", SG); return renderLearn(); }
    });
    $("rgReset").onclick = () => { Object.assign(DAY, DAYB, { d: dayKey() }); ls.set("pw3-day", DAY); log("Risk guard: day counters reset / trading resumed.", "info"); toast("Risk guards reset", 1800, "ok"); renderLearn(); };
    $("lnClear").onclick = () => { if (!confirm("Delete all journal data and shadow results?")) return; JR.length = 0; SH.length = 0; ls.set("pw3-journal", JR); renderLearn(); };
    $("lnExport").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(JR)], { type: "application/json" })); a.download = `PW-journal-${Date.now()}.json`; a.click(); URL.revokeObjectURL(a.href); };
}
function renderLearn() {
    const p = $("paneLearn"); if (!p) return;
    if (document.activeElement?.closest?.("#paneLearn") !== p || document.activeElement?.tagName !== "INPUT") {
        p.querySelectorAll("[data-rg]").forEach(e => { e.value = RG[e.dataset.rg]; });
        p.querySelectorAll("[data-ln]").forEach(e => { e.value = SG[e.dataset.ln]; });
    }
    $("lnMode").value = SG.learn;
    const rb = riskBlock();
    set("rgState", rb ? `⛔ ${rb}` : `Today: ${money(DAY.pl)} · ${DAY.n} trades · ${DAY.consec} loss streak`);
    const real = JR.filter(r => r.x !== "S").length;
    set("lnState", `${JR.length} records (${real} traded · ${JR.length - real} shadow) · ${SH.length} shadow tests running`);
    if (p.classList.contains("on") === false) return;
    const grp = (keyf, minN, lim) => { const m = new Map(); JR.forEach(r => { const k = keyf(r); (m.get(k) || m.set(k, []).get(k)).push(r); }); return [...m].map(([k, rs]) => ({ k, ...agg(rs) })).filter(a => a.n >= minN).sort((a, b) => b.lo - a.lo).slice(0, lim); };
    const verdict = a => (a.n < SG.lMin ? ["…", ""] : a.lo > 0 ? ["✓", "up"] : a.mean < 0 ? ["✕", "dn"] : ["?", ""]);
    const tbl = (title, rows, lab) => `<div class="sub">${title}</div><div class="tbl"><table><thead><tr><th></th><th>TRADES</th><th>WIN</th><th>ROI</th><th>EDGE</th></tr></thead><tbody>${rows.map(a => { const [v, c] = verdict(a); return `<tr style="cursor:default"><td>${esc(lab(a.k))}</td><td>${a.n}</td><td>${Math.round(a.wr * 100)}%</td><td class="${a.mean > 0 ? "up" : a.mean < 0 ? "dn" : ""}">${(a.mean * 100).toFixed(0)}%</td><td class="${c}">${v}</td></tr>`; }).join("") || `<tr><td colspan="5">no data yet</td></tr>`}</tbody></table></div>`;
    $("lnTables").innerHTML = tbl("BEST SETUPS (option · duration · timeframe · trigger)", grp(sKey, 3, 10), k => { const [a, b, c, d] = k.split("|"); return `${a} ${b} ${c} ${setupLabel(d)}`; })
        + tbl("MARKETS", grp(r => r.s, 3, 10), k => k)
        + tbl("HOUR OF DAY (your clock)", grp(r => r.h, 5, 8), k => `${String(k).padStart(2, "0")}:00`)
        + `<p class="note">ROI = average profit per $1 staked (shadow tests assume the quoted payout). ✓ = positive after the strictness margin with enough trades · ✕ = losing · … = too little data.</p>`;
}

/* ================================================================
   STRATEGY LAB  (v3.3)
   Replays recent history on all markets, then streams all markets live, and tests EVERY signal combination at once
   (3 presets × 4 trigger sets × 128 filter subsets × reverse on/off × 2 durations = 6144 strategies, plus a random-entry control).
   Trades are simulated like real ones: signal → network lag → entry on the first tick after the lag → settle after N ticks,
   payout slippage and occasional missed fills. Results are compared with the control and with luck, then RUN BEST SETUPS
   wires the proven strategy of each market into the signal requirements and trades it automatically.
================================================================ */
const LAB_PRE = ["SAFE", "BALANCED", "FAST"], LAB_TRG = [["cross"], ["x2"], ["zp"], ["cross", "x2", "zp"]], LAB_CONF = ["t5", "t1", "srsi", "st", "zone", "vol", "chop"], LAB_DUR = [5, 10];
const NSTR = 3 * 4 * 128 * 2 * 2, NSID = NSTR + 2;
const sdec = id => { const du = id % 2; let r = (id - du) / 2; const rev = r % 2; r = (r - rev) / 2; const cf = r % 128; r = (r - cf) / 128; const tg = r % 4; return { pre: (r - tg) / 4, tg, cf, rev, du }; };
const labName = sid => {
    if (sid >= NSTR) return `RANDOM CONTROL ${LAB_DUR[sid - NSTR]}t`;
    const d = sdec(sid), cf = LAB_CONF.filter((_, j) => (d.cf >> j) & 1).map(id => FACT_LAB[id]).join("+") || "no filters";
    return `${LAB_PRE[d.pre]} · ${["EMA", "EMA+ST", "ZONE▸", "ANY EVENT"][d.tg]}${d.rev ? " ⇄" : ""} · ${cf} · ${LAB_DUR[d.du]}t`;
};
const LABC = Object.assign({ mins: 120, lag: 400, ratio: 1.9, miss: 3, real: true, minN: 40, z: 1.5, force: false }, ls.get("pw3-lab", {}));
const LB = { on: false, live: false, phase: "idle", L: {}, hist: {}, fwd: {}, subs: {}, ws: null, t0: 0, tEnd: 0, prog: "", an: ls.get("pw3-labbest", null), tickN: 0, missed: 0, run: false, cur: null, snap: null, timer: 0, rT: 0 };
const mkStat = () => ({ n: new Float64Array(NSID), w: new Float64Array(NSID), s: new Float64Array(NSID), ss: new Float64Array(NSID) });
const mkL = () => ({ T: [], Z: [], cnt: 0, prev: new Uint8Array(NSID), busy: new Float64Array(NSID), pend: [] });
const erf = x => { const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + 0.3275911 * x); return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)); };
const Phi = x => 0.5 * (1 + erf(x / Math.SQRT2));
function labLag() { const b = Math.max(50, num(LABC.lag, 400)); let l = b * (0.7 + Math.random() * 0.6); if (Math.random() < 0.08) l += b; return l; }   // jitter + occasional spike

/* one tick for one market: settle pending simulated trades, then evaluate every strategy */
function labStep(L, tk, st, sym) {
    const T = L.T; T.push(tk); calcInd(T, T.length - 1); if (T.length > 1700) T.shift(); L.cnt++;
    for (let i = L.pend.length - 1; i >= 0; i--) {
        const g = L.pend[i];
        if (g.entry === null) { if (tk.e * 1000 >= g.t0 + g.lag) { g.entry = tk.q; g.n = 0; } continue; }   // entry spot = first tick after the lagged purchase
        if (++g.n < g.dur) continue;
        L.pend.splice(i, 1);
        const win = g.dir > 0 ? tk.q > g.entry : tk.q < g.entry, roi = win ? g.r - 1 : -1;                    // ties lose
        for (const id of g.ids) { st.n[id]++; if (win) st.w[id]++; st.s[id] += roi; st.ss[id] += roi * roi; }
    }
    if (T.length < 130) return;
    if (P.zOn && L.cnt % 5 === 1) L.Z = findZones(T);
    const tsec = /^1HZ/.test(sym) ? 1 : 2, cd = Math.ceil(Math.max(0, SG.cooldown) / tsec), slice = T.slice(-900), groups = {}, keep = {};
    SIGKEYS.forEach(k => { keep[k] = SG[k]; });
    const add = (sid, d, du) => { const k = `${d}|${du}`; (groups[k] || (groups[k] = { dir: d, du, ids: [] })).ids.push(sid); L.busy[sid] = L.cnt + LAB_DUR[du] + 2 + cd; };
    for (let pre = 0; pre < 3; pre++) {
        const pr = PRESETS[LAB_PRE[pre]]; SIGKEYS.forEach(k => { if (k in pr) SG[k] = pr[k]; });
        let r; try { r = analyze(slice, L.Z, 0, true); } finally { SIGKEYS.forEach(k => { SG[k] = keep[k]; }); }
        if (!r) continue;
        const ev = r.map(a => { const pm = {}; a.rows.forEach(x => { pm[x.id] = x.pass; }); let cf = 0; LAB_CONF.forEach((id, j) => { if (pm[id]) cf |= 1 << j; }); return { cf, tr: [pm.cross, pm.x2, pm.zp, pm.cross || pm.x2 || pm.zp], dir: a.dir }; });
        for (let tg = 0; tg < 4; tg++) for (let cf = 0; cf < 128; cf++) {
            const fa = ev[0].tr[tg] && (ev[0].cf & cf) === cf, fb = !fa && ev[1].tr[tg] && (ev[1].cf & cf) === cf, dir = fa ? ev[0].dir : fb ? ev[1].dir : 0, base = ((pre * 4 + tg) * 128 + cf) * 4;
            for (let k = 0; k < 4; k++) {
                const sid = base + k, was = L.prev[sid]; L.prev[sid] = dir ? 1 : 0;
                if (dir && !was && L.cnt >= L.busy[sid]) add(sid, (k >> 1) ? -dir : dir, k & 1);
            }
        }
    }
    for (let du = 0; du < 2; du++) { const sid = NSTR + du; if (L.cnt >= L.busy[sid] && Math.random() < 0.06) add(sid, Math.random() < 0.5 ? 1 : -1, du); }   // random-entry control
    for (const k in groups) {
        const g = groups[k];
        if (Math.random() * 100 < LABC.miss) { LB.missed++; continue; }                                         // requote / rejected fill
        L.pend.push({ dir: g.dir, dur: LAB_DUR[g.du], ids: g.ids, t0: tk.e * 1000, lag: labLag(), r: 1 + (num(LABC.ratio, 1.9) - 1) * (1 - Math.random() * 0.03), entry: null, n: 0 });
    }
}
function labTick(t) {
    const L = LB.L[t.symbol]; if (!L || !LB.fwd[t.symbol]) return;
    const q = Number(t.quote), e = Number(t.epoch); if (!Number.isFinite(q) || !Number.isFinite(e)) return;
    const last = L.T[L.T.length - 1]; if (last && e <= last.e) return;
    labStep(L, { q, e }, LB.fwd[t.symbol], t.symbol); LB.tickN++;
}
async function labSubscribe() {
    LB.ws = S.ws; LB.subs = {};
    for (const s of SYMS) {
        if (!LB.on || !LB.L[s]) continue;
        try { const r = await sendWS({ ticks: s, subscribe: 1 }, { timeout: 7000, type: `lab ticks ${s}` }); LB.subs[s] = r?.subscription?.id || null; } catch (e) { log(`Lab: ${s} stream failed → ${e.message}`, "warn"); }
        await sleep(120);
    }
}
async function labBacktest() {
    LB.phase = "history"; let i = 0, done = 0;
    const work = async () => {
        while (i < SYMS.length && LB.on) {
            const s = SYMS[i++];
            try {
                const H = await fetchHistory(s, 2, 5000), L = mkL(), st = LB.hist[s];
                for (let k = 0; k < H.length && LB.on; k++) { labStep(L, H[k], st, s); if (k % 250 === 249) { LB.prog = `replaying ${s} ${Math.round(k / H.length * 100)}%`; await sleep(0); } }
                const live = mkL(); live.T = L.T.slice(-1500); LB.L[s] = live;                              // live state starts primed with the last 1500 ticks
            } catch (e) { log(`Lab: ${s} history failed → ${e.message}`, "warn"); }
            done++; LB.prog = `history ${done}/${SYMS.length}`; labRender();
        }
    };
    await Promise.all([work(), work(), work()]);
}
async function labStart() {
    if (LB.on) return;
    if (!ready()) return void toast("Connect first.", 2000, "bad");
    if (LB.an && !confirm("Start a new lab run? The previous results will be replaced.")) return;
    LB.on = true; LB.live = false; LB.hist = {}; LB.fwd = {}; LB.L = {}; LB.tickN = 0; LB.missed = 0; LB.t0 = Date.now(); LB.tEnd = 0;
    SYMS.forEach(s => { LB.hist[s] = mkStat(); LB.fwd[s] = mkStat(); });
    log(`Lab started · ${SYMS.length} markets · ${NSTR} strategies`, "trade"); labUI();
    await labBacktest(); if (!LB.on) return;
    labCompute(); labRender();
    LB.live = true; LB.phase = "live"; LB.tEnd = LABC.mins > 0 ? Date.now() + LABC.mins * 60000 : 0;
    log(`Lab: history replayed (${Object.values(LB.hist).reduce((a, h) => a + h.n.reduce((x, y) => x + y, 0), 0)} simulated trades) — now streaming live.`, "info");
    await labSubscribe();
    clearInterval(LB.timer); LB.timer = setInterval(labTimer, 1000);
}
let labN = 0;
function labTimer() {
    if (!LB.on) return clearInterval(LB.timer);
    if (!ready()) { LB.subs = {}; return; }
    if (LB.ws !== S.ws && LB.live) { LB.ws = S.ws; labSubscribe(); }                                          // reconnected → resubscribe
    if (LB.tEnd && Date.now() >= LB.tEnd) return void labStop("time is up");
    if (++labN % 5 === 0) { labCompute(); labRender(); if (LB.run) labRunTick(); }
}
async function labStop(why = "stopped") {
    if (!LB.on) return; LB.on = false; LB.live = false; clearInterval(LB.timer);
    const ids = Object.values(LB.subs).filter(Boolean); LB.subs = {}; ids.forEach(forget);
    LB.phase = "idle"; labCompute(); labSave(); labRender(); labUI();
    log(`Lab ${why}. ${LB.an?.verdict || ""}`, "trade"); toast(`Lab ${why}`, 2500, "ok");
}

/* ---------- results ---------- */
function met(n, w, s, ss) {
    if (!n) return { n: 0, wr: 0, mean: 0, se: 1, lo: -1 };
    const m = s / n, v = n > 1 ? Math.max(0, (ss / n - m * m) * n / (n - 1)) : 1, se = Math.max(0.02, Math.sqrt(v / n));
    return { n, wr: w / n, mean: m, se, lo: m - LABC.z * se };
}
const labStatus = (h, f, nMin) => (f.n >= nMin && f.lo > 0 ? (h.n >= nMin / 2 && h.mean > 0 ? "OK" : "FWD") : f.n >= nMin && f.mean < 0 ? "BAD" : h.n >= nMin && h.lo > 0 ? "CAND" : "…");
const labPri = { OK: 3, FWD: 2, CAND: 1, "…": 0, BAD: -1 };
function labCompute() {
    const nMin = LABC.minN, nS = Math.max(15, Math.round(nMin / 2));
    const PF = mkStat(), PH = mkStat(), add = (A, B) => { for (let i = 0; i < NSID; i++) { A.n[i] += B.n[i]; A.w[i] += B.w[i]; A.s[i] += B.s[i]; A.ss[i] += B.ss[i]; } };
    SYMS.forEach(s => { if (LB.fwd[s]) { add(PF, LB.fwd[s]); add(PH, LB.hist[s]); } });
    const mf = (A, i) => met(A.n[i], A.w[i], A.s[i], A.ss[i]);
    const best = {}, rows = [];
    SYMS.forEach(s => {
        if (!LB.fwd[s]) return; let b = null;
        for (let i = 0; i < NSTR; i++) {
            const f = mf(LB.fwd[s], i), h = mf(LB.hist[s], i); if (!f.n && h.n < nS) continue;
            const stt = labStatus(h, f, nS), pr = labPri[stt], key = f.n >= nS ? f.lo : h.lo - 5;
            if (!b || pr > b.pr || (pr === b.pr && key > b.key)) b = { sid: i, status: stt, pr, key, f, h };
        }
        if (b) best[s] = { sid: b.sid, status: b.status, n: b.f.n, wr: b.f.wr, roi: b.f.mean, lo: b.f.lo, hn: b.h.n, hroi: b.h.mean };
    });
    let g = null, proven = 0, luck = 0, elig = 0;
    const ctlN = PF.n[NSTR] + PF.n[NSTR + 1], ctlS = PF.s[NSTR] + PF.s[NSTR + 1];
    const m0 = ctlN >= 50 ? ctlS / ctlN : 0.5 * (LABC.ratio - 1) - 0.5, dims = {};
    const dm = (k, f) => { const d = dims[k] || (dims[k] = { n: 0, s: 0, w: 0 }); d.n += f.n; d.s += f.mean * f.n; d.w += f.wr * f.n; };
    for (let i = 0; i < NSTR; i++) {
        const f = mf(PF, i), h = mf(PH, i); if (!f.n && h.n < nMin) continue;
        const stt = labStatus(h, f, nMin), pr = labPri[stt], key = f.n >= nMin ? f.lo : h.lo - 5;
        if (f.n >= nMin) {
            elig++; if (stt === "OK") proven++;
            if (h.n >= nMin / 2) luck += (1 - Phi(LABC.z + Math.abs(m0) / (0.97 / Math.sqrt(f.n)))) * (1 - Phi(Math.abs(m0) / (0.97 / Math.sqrt(h.n))));
        }
        if (!g || pr > g.pr || (pr === g.pr && key > g.key)) g = { sid: i, status: stt, pr, key, f, h };
        if (f.n) { const d = sdec(i); dm(`pre:${LAB_PRE[d.pre]}`, f); dm(`trg:${d.tg}`, f); dm(`rev:${d.rev}`, f); dm(`dur:${LAB_DUR[d.du]}`, f); LAB_CONF.forEach((id, j) => dm(`cf:${id}:${(d.cf >> j) & 1}`, f)); }
        rows.push({ sid: i, status: stt, pr, key, f, h });
    }
    rows.sort((a, b) => b.pr - a.pr || b.key - a.key);
    const beats = proven > 0 && proven > luck * 1.5 + 1;
    const verdict = !elig ? "Not enough live data yet." : proven === 0 ? `No strategy beats chance yet (${elig} tested with enough trades).` : beats ? `${proven} strategies beat chance (luck alone would give ≈${luck.toFixed(1)}).` : `${proven} strategies look proven, but ≈${luck.toFixed(1)} would be pure luck — treat as noise.`;
    LB.an = { at: Date.now(), best, global: g && g.pr >= 1 ? { sid: g.sid, status: g.status, n: g.f.n, wr: g.f.wr, roi: g.f.mean, lo: g.f.lo, hn: g.h.n, hroi: g.h.mean } : null, beats, proven, luck, elig, verdict, m0,
        ctl: { n: ctlN, roi: ctlN ? ctlS / ctlN : 0 }, top: rows.slice(0, 12), dims, simF: PF.n.reduce((a, b) => a + b, 0), simH: PH.n.reduce((a, b) => a + b, 0) };
}
function labSave() {
    if (!LB.an) return;
    const { at, best, global, beats, proven, luck, verdict, ctl } = LB.an; ls.set("pw3-labbest", { at, best, global, beats, proven, luck, verdict, ctl });
}
/* the strategy to use on a market (null = none proven → stay out) */
function labPick(sym) {
    const a = LB.an; if (!a || !a.best) return null;
    if (!a.beats && !LABC.force) return null;
    const ok = x => x && (x.status === "OK" || (LABC.force && ["FWD", "CAND"].includes(x.status)));
    const p = ok(a.best[sym]) ? a.best[sym] : ok(a.global) ? a.global : null;
    return p ? { ...p, lo: p.lo ?? p.roi } : null;
}
function labApply(sid) {
    const d = sdec(sid), pr = PRESETS[LAB_PRE[d.pre]];
    SIGKEYS.forEach(k => { if (k in pr) SG[k] = pr[k]; }); SG.minQ = 0;
    const req = {}; Object.keys(SG.req).forEach(k => { req[k] = 0; });
    (d.tg === 3 ? TRIGS : LAB_TRG[d.tg]).forEach(t => { req[t] = 1; }); LAB_CONF.forEach((id, j) => { if ((d.cf >> j) & 1) req[id] = 1; });
    SG.req = req; SG.trigMode = d.tg === 3 ? "ANY" : "ALL"; SG.rev = Boolean(d.rev); SG.preset = "CUSTOM";
    K.type = "RF"; K.unit = "t"; K.dv = LAB_DUR[d.du];
    ls.set("pw3-sg", SG); syncPSig(); kSave(true);
}
function labApplyFor(sym) {
    const pk = labPick(sym); if (!pk) return false;
    if (LB.cur === pk.sid && K.type === "RF") return true;
    if (inTrade() || S.busy) return LB.cur === pk.sid;
    labApply(pk.sid); LB.cur = pk.sid;
    log(`Lab · ${sym} → ${labName(pk.sid)} (${pk.n} live trades · ${Math.round(pk.wr * 100)}% wins · ROI ${(pk.roi * 100).toFixed(0)}%)`, "trade");
    return true;
}
function labRunTick() { if (LB.run && S.sym && !inTrade()) labApplyFor(S.sym); }
function labRun(on) {
    if (on === LB.run) return;
    if (on) {
        if (!LB.an) { toast("Run the lab first.", 2200, "bad"); labUI(); return; }
        if (!LB.an.beats && !LABC.force) { toast("Nothing beats chance yet — staying out. (You can override in the lab settings.)", 4000, "bad"); log(`Run best setups refused · ${LB.an.verdict}`, "warn"); labUI(); return; }
        LB.snap = { SG: JSON.parse(JSON.stringify(SG)), K: JSON.parse(JSON.stringify(K)), auto: SG.auto, as: AS.on };
        LB.run = true; LB.cur = null; log("RUN BEST SETUPS on — auto entry + auto-select, strategy chosen per market.", "trade");
        labApplyFor(S.sym || "");
        if (!AS.on) setAS(true); if (!SG.auto) setAuto(true);
        if (!SG.auto) return labRun(false);                                                                // real-account confirmation declined
    } else {
        LB.run = false; const s = LB.snap; LB.snap = null;
        if (s) { Object.assign(SG, s.SG, { auto: SG.auto }); Object.assign(K, s.K); ls.set("pw3-sg", SG); syncPSig(); kSave(true); if (SG.auto && !s.auto) setAuto(false); if (AS.on && !s.as) setAS(false); }
        log("Run best setups off — your previous settings are back.", "info");
    }
    labUI();
}

/* ---------- panel ---------- */
const labUI = () => { const g = $("labGo"); if (!g) return; g.disabled = LB.on; $("labStop").disabled = !LB.on; $("labRun").checked = LB.run; };
function buildLab() {
    const tabs = $("drTabs"), body = document.querySelector("#drawer .dr-b"); if (!tabs || !body || $("paneLab")) return;
    const b = document.createElement("button"); b.dataset.tab = "lab"; b.textContent = "LAB"; tabs.insertBefore(b, $("drClose"));
    const pb = document.createElement("button"); pb.dataset.pan = "lab"; pb.title = "Strategy lab — test every strategy, run the best"; pb.textContent = "⚗ LAB"; $("panBtns").appendChild(pb);
    const p = document.createElement("div"); p.className = "pane"; p.id = "paneLab";
    const nf2 = (k, l, mn, mx, st) => `<label>${l}<input type="number" data-lab="${k}" min="${mn}" max="${mx}" step="${st}"></label>`;
    p.innerHTML = `<div class="sub">STRATEGY LAB</div>
      <p class="note">Replays the last ~5000 ticks of all ${SYMS.length} markets, then streams them live and tests <b>${NSTR} strategy combinations at once</b> (3 presets · 4 trigger sets · every filter subset · reverse on/off · 5t / 10t) plus a random-entry control. Trades are simulated with lag, entry on the next tick, payout slippage and missed fills. It tests with your current threshold settings, on the tick chart, Rise/Fall.</p>
      <div class="grid2">${nf2("mins", "Live test length (min, 0 = until stopped)", 0, 2880, 10)}${nf2("lag", "Simulated lag (ms)", 50, 3000, 50)}${nf2("ratio", "Payout ×", 1.2, 2.5, 0.01)}${nf2("miss", "Missed fills %", 0, 30, 0.5)}${nf2("minN", "Min trades to trust a result", 10, 500, 10)}${nf2("z", "Strictness (0 loose – 3 strict)", 0, 3, 0.25)}</div>
      <label class="switch"><input type="checkbox" data-lab="real"><span></span> Realistic PAPER fills (lag + slippage in paper mode too)</label>
      <label class="switch"><input type="checkbox" data-lab="force"><span></span> Let RUN BEST trade top candidates even if nothing beats chance</label>
      <div class="row"><button id="labGo" class="btn pri" style="flex:1">START LAB</button><button id="labStop" class="btn" disabled>STOP</button></div>
      <label class="switch"><input type="checkbox" id="labRun"><span></span> RUN BEST SETUPS — auto-select markets, use each market's proven strategy</label>
      <div id="labState" class="note"></div><div id="labOut"></div>`;
    body.appendChild(p);
    p.addEventListener("change", ev => {
        const e = ev.target;
        if (e.id === "labRun") return labRun(e.checked);
        const k = e.dataset.lab; if (!k) return;
        LABC[k] = e.type === "checkbox" ? e.checked : clamp(num(e.value, LABC[k]), num(e.min, -1e9), num(e.max, 1e9)); ls.set("pw3-lab", LABC);
        if (LB.on || LB.an) { labCompute(); labRender(); }
    });
    $("labGo").onclick = labStart; $("labStop").onclick = () => labStop("stopped");
    p.querySelectorAll("[data-lab]").forEach(e => { if (e.type === "checkbox") e.checked = Boolean(LABC[e.dataset.lab]); else e.value = LABC[e.dataset.lab]; });
    labUI(); labRender();
}
function labRender() {
    const p = $("paneLab"); if (!p) return;
    const mins = LB.tEnd ? Math.max(0, Math.ceil((LB.tEnd - Date.now()) / 60000)) : 0;
    set("labState", LB.on ? (LB.phase === "history" ? `Replaying history · ${LB.prog}` : `Live · ${LB.tickN} ticks · ${LB.tEnd ? `${mins} min left` : "until stopped"} · ${LB.an ? LB.an.simF : 0} live trades simulated`) : LB.an ? `Last run ${new Date(LB.an.at).toLocaleString()} · ${LB.an.verdict}` : "No lab run yet.");
    if (!p.classList.contains("on")) return;
    const a = LB.an; if (!a) { $("labOut").innerHTML = ""; return; }
    const pc = v => `${(v * 100).toFixed(0)}%`, stl = { OK: ["✓ CONFIRMED", "up"], FWD: ["✓ live only", "up"], CAND: ["◔ candidate", ""], BAD: ["✕", "dn"], "…": ["…", ""] };
    const cell = (v, c = "") => `<td class="${c}">${esc(v)}</td>`;
    let h = `<div class="sub">VERDICT</div><p class="note"><b>${esc(a.verdict)}</b><br>Random-entry control: ${a.ctl ? `${a.ctl.n} trades · ROI ${pc(a.ctl.roi || 0)}` : "—"} (the house edge a coin-flip pays). ${a.simH ? `History: ${a.simH} simulated trades.` : ""}</p>`;
    if (a.top) {
        h += `<div class="sub">TOP STRATEGIES (all markets pooled)</div><div class="tbl"><table><thead><tr><th>STRATEGY</th><th>LIVE N</th><th>WIN</th><th>ROI</th><th>HIST</th><th></th></tr></thead><tbody>`
            + a.top.map(r => { const [t, c] = stl[r.status]; return `<tr style="cursor:default">${cell(labName(r.sid))}${cell(r.f.n)}${cell(pc(r.f.wr))}${cell(pc(r.f.mean), r.f.mean > 0 ? "up" : "dn")}${cell(r.h.n ? pc(r.h.mean) : "—", r.h.mean > 0 ? "up" : "dn")}${cell(t, c)}</tr>`; }).join("") + `</tbody></table></div>`;
    }
    h += `<div class="sub">BEST STRATEGY PER MARKET</div><div class="tbl"><table><thead><tr><th>MARKET</th><th>STRATEGY</th><th>N</th><th>WIN</th><th>ROI</th><th></th></tr></thead><tbody>`
        + SYMS.map(s => { const b = a.best?.[s]; if (!b) return `<tr style="cursor:default">${cell(s)}<td colspan="5">no data</td></tr>`; const [t, c] = stl[b.status]; return `<tr style="cursor:default">${cell(s)}${cell(labName(b.sid))}${cell(b.n)}${cell(pc(b.wr))}${cell(pc(b.roi), b.roi > 0 ? "up" : "dn")}${cell(t, c)}</tr>`; }).join("") + `</tbody></table></div>`;
    if (a.dims && Object.keys(a.dims).length) {
        const D = k => { const d = a.dims[k]; return d && d.n ? d.s / d.n : null; }, f = v => (v === null ? "—" : pc(v)), cl = v => (v === null ? "" : v > 0 ? "up" : "dn");
        const dr = (lab, w, wo) => `<tr style="cursor:default">${cell(lab)}${cell(f(w), cl(w))}${cell(wo === undefined ? "" : f(wo), wo === undefined ? "" : cl(wo))}${cell(wo === undefined || w === null || wo === null ? "" : `${w - wo >= 0 ? "+" : ""}${((w - wo) * 100).toFixed(0)}`, w !== null && wo !== null && w - wo > 0 ? "up" : "dn")}</tr>`;
        h += `<div class="sub">WHAT WORKS TOGETHER (live ROI, pooled)</div><div class="tbl"><table><thead><tr><th></th><th>WITH</th><th>WITHOUT</th><th>LIFT</th></tr></thead><tbody>`
            + LAB_CONF.map(id => dr(`Filter ${FACT_LAB[id]}`, D(`cf:${id}:1`), D(`cf:${id}:0`))).join("") + dr("Reverse signals", D("rev:1"), D("rev:0")) + dr("10-tick vs 5-tick", D("dur:10"), D("dur:5"))
            + ["EMA", "EMA+ST", "ZONE▸", "ANY EVENT"].map((n, i) => dr(`Trigger ${n}`, D(`trg:${i}`))).join("") + LAB_PRE.map(n => dr(`Preset ${n}`, D(`pre:${n}`))).join("") + `</tbody></table></div>`;
    }
    h += `<p class="note">ROI = average profit per $1 staked. CONFIRMED = positive in the history replay AND positive (after the strictness margin) over enough live trades. With thousands of strategies some always look good by luck — the verdict compares the number that look proven with what luck alone would produce. RUN BEST SETUPS only trades CONFIRMED strategies, and stays out when a market has none.</p>`;
    $("labOut").innerHTML = h;
}

/* ================================================================
   STRUCTURE ENGINE (v4.0) — swings HH/HL/LH/LL, liquidity sweeps, double top/bottom, BOS/CHoCH,
   supply/demand zone events, EMA touch/bounce.  Non-repainting: a swing is only confirmed `k` bars after it formed.
   The same code feeds live rules, the chart markers and the history tester.
================================================================ */
const STR = Object.assign({ hhll: true, sweep: true, dbl: true, bos: true, zone: true, marks: true }, ls.get("pw3-str", {}));
const strSave = () => ls.set("pw3-str", STR);
const atrOf = (T, i) => { let s = 0, c = 0; for (let j = Math.max(1, i - 19); j <= i; j++) { const a = T[j], h = a.h ?? a.q, l = a.l ?? a.q; s += Math.max(h - l, Math.abs(a.q - T[j - 1].q)); c++; } return c ? s / c : 0; };
function structAt(T, i, commit) {
    const st = T.st, k = st.k, t = T[i], q = t.q, hq = t.h ?? q, lq = t.l ?? q, pq = T[i - 1].q, ev = {};
    const u = (atrOf(T, i) * (T.tfs ? 1 : 2.5)) || 1e-9, tol = u * 0.35;
    if (commit && i >= 2 * k) {                                               // confirm the pivot k bars ago
        const j = i - k, p = T[j], ph = p.h ?? p.q, pl = p.l ?? p.q; let isH = true, isL = true;
        for (let m = j - k; m <= j + k; m++) {
            if (m === j) continue; const c = T[m], ch = c.h ?? c.q, cl = c.l ?? c.q;
            if (ch > ph || (m < j && ch === ph)) isH = false; if (cl < pl || (m < j && cl === pl)) isL = false; if (!isH && !isL) break;
        }
        if (isH) {
            const prev = st.sh[st.sh.length - 1], lab = prev ? (ph > prev.p ? "HH" : "LH") : "H", s = { a: p.a, p: ph, e: p.e, lab, sw: false, br: false };
            st.sh.push(s); if (st.sh.length > 8) st.sh.shift(); if (lab !== "H") ev[lab.toLowerCase()] = 1; st.mk.push({ e: p.e, p: ph, t: lab, up: 1 });
            if (prev && Math.abs(ph - prev.p) <= u * 0.5 && s.a - prev.a >= 3 * k) {      // double top: two equal highs with a real dip between
                const lows = st.sl.filter(x => x.a > prev.a && x.a < s.a);
                if (lows.length) { const nk = Math.min(...lows.map(x => x.p)); if (Math.min(ph, prev.p) - nk >= u * 1.2) { ev.dbl = -1; st.dbl = { d: -1, neck: nk, a: t.a, hi: Math.max(ph, prev.p) }; st.mk.push({ e: p.e, p: ph, t: "DT", up: 1 }); } }
            }
        }
        if (isL) {
            const prev = st.sl[st.sl.length - 1], lab = prev ? (pl > prev.p ? "HL" : "LL") : "L", s = { a: p.a, p: pl, e: p.e, lab, sw: false, br: false };
            st.sl.push(s); if (st.sl.length > 8) st.sl.shift(); if (lab !== "L") ev[lab.toLowerCase()] = 1; st.mk.push({ e: p.e, p: pl, t: lab, up: 0 });
            if (prev && Math.abs(pl - prev.p) <= u * 0.5 && s.a - prev.a >= 3 * k) {      // double bottom
                const his = st.sh.filter(x => x.a > prev.a && x.a < s.a);
                if (his.length) { const nk = Math.max(...his.map(x => x.p)); if (nk - Math.max(pl, prev.p) >= u * 1.2) { ev.dbl = 1; st.dbl = { d: 1, neck: nk, a: t.a, lo: Math.min(pl, prev.p) }; st.mk.push({ e: p.e, p: pl, t: "DB", up: 0 }); } }
            }
        }
        if (st.mk.length > 60) st.mk.splice(0, st.mk.length - 60);
    }
    if (st.dbl) {                                                             // neckline break = confirmed pattern; a break the wrong way cancels it
        const d = st.dbl;
        if (t.a - d.a > 30 * k) { if (commit) st.dbl = null; }
        else if (d.d > 0 && q > d.neck) { ev.dblc = 1; if (commit) st.dbl = null; }
        else if (d.d < 0 && q < d.neck) { ev.dblc = -1; if (commit) st.dbl = null; }
        else if (d.d > 0 && q < d.lo - u) { if (commit) st.dbl = null; } else if (d.d < 0 && q > d.hi + u) { if (commit) st.dbl = null; }
    }
    const sh = st.sh[st.sh.length - 1], sl = st.sl[st.sl.length - 1], m = T.tfs ? 1 : 10;
    let mx = hq, mn = lq; for (let j = Math.max(0, i - m + 1); j < i; j++) { const c = T[j]; if ((c.h ?? c.q) > mx) mx = c.h ?? c.q; if ((c.l ?? c.q) < mn) mn = c.l ?? c.q; }
    if (sh && !sh.sw && mx > sh.p && q < sh.p) { ev.sw = -1; if (commit) { sh.sw = true; st.mk.push({ e: t.e, p: sh.p, t: "SWEEP", up: 1 }); } }            // took the stops above, closed back below → bearish
    else if (sl && !sl.sw && mn < sl.p && q > sl.p) { ev.sw = 1; if (commit) { sl.sw = true; st.mk.push({ e: t.e, p: sl.p, t: "SWEEP", up: 0 }); } }
    if (sh && !sh.br && q > sh.p && pq <= sh.p) { if (st.tr < 0) ev.choch = 1; else ev.bos = 1; if (commit) { sh.br = true; st.tr = 1; st.mk.push({ e: t.e, p: sh.p, t: ev.choch ? "CHoCH" : "BOS", up: 1 }); } }
    else if (sl && !sl.br && q < sl.p && pq >= sl.p) { if (st.tr > 0) ev.choch = -1; else ev.bos = -1; if (commit) { sl.br = true; st.tr = -1; st.mk.push({ e: t.e, p: sl.p, t: ev.choch ? "CHoCH" : "BOS", up: 0 }); } }
    ev.tr = st.tr;
    /* zones */
    if (commit && STR.zone && i - st.zl >= 25) { st.z = findZones(T.slice(Math.max(0, i - 500), i + 1)); st.zl = i; }
    let zin = 0, zz = null;
    for (const z of st.z) if (q <= z.hi && q >= z.lo) { zin = z.t === "D" ? 1 : -1; zz = z; break; }
    ev.zin = zin; const pz = st.zin;
    if (zin && zin !== pz) { ev.zE = zin; if (commit) st.lz = zz; }
    if (!zin && pz && st.lz) { const z = st.lz; ev.zL = pz; if (q > z.hi) ev[pz > 0 ? "zB" : "zK"] = pz > 0 ? 1 : 1; else if (q < z.lo) ev[pz > 0 ? "zK" : "zB"] = -1; }    // zB: bounce (left the zone the way it should), zK: break
    if (commit) st.zin = zin;
    /* EMA: near / touch-and-bounce */
    if (t.m !== undefined && Number.isFinite(t.m)) {
        ev.near = Math.abs(q - t.m) <= tol ? 1 : 0;
        const w = T.tfs ? 1 : 6; let dmin = Infinity, dmax = -Infinity;
        for (let j = Math.max(1, i - w + 1); j <= i; j++) { const c = T[j]; if (!Number.isFinite(c.m)) continue; dmin = Math.min(dmin, (c.l ?? c.q) - c.m); dmax = Math.max(dmax, (c.h ?? c.q) - c.m); }
        const pe = T[i - 1].m;
        if (dmin <= tol && dmin >= -tol * 1.6 && q > t.m && q > pq && pq >= pe - tol * 1.6) ev.eb = 1;                         // dipped to (or slightly through) the EMA and bounced up
        else if (dmax >= -tol && dmax <= tol * 1.6 && q < t.m && q < pq && pq <= pe + tol * 1.6) ev.eb = -1;
    }
    t.sx = ev; if (commit) st.done = t.a;
}
function structSync(T) {
    if (!T || T.length < 40) return;
    if (!T.st) T.st = { k: T.tfs ? 3 : 8, cnt: 0, sh: [], sl: [], tr: 0, z: [], zl: -1e9, zin: 0, lz: null, dbl: null, mk: [], done: -1 };
    const st = T.st; for (let i = 0; i < T.length; i++) if (T[i].a === undefined) T[i].a = st.cnt++;
    let i = st.done + 1 - T[0].a; if (i < 1 || i > T.length) i = 1;
    const live = T.tfs > 0;
    for (; i < T.length; i++) structAt(T, i, !(live && i === T.length - 1));
    if (live && T[T.length - 1].a <= st.done + 1 && T.length > 1) structAt(T, T.length - 1, false);
}

/* ---------- candles of any timeframe (15m … 4h and the in-between ones) ---------- */
const TFC = {};                                                                    // `${sym}|${tf}` → bars
const GRAN = [60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400];
function groupBars(B, tf) {
    const out = []; let cur = null;
    for (const b of B) {
        const e = Math.floor(b.e / tf) * tf;
        if (!cur || cur.e !== e) { if (cur) out.push(cur); cur = { e, o: b.o, h: b.h, l: b.l, c: b.c, q: b.c }; } else { if (b.h > cur.h) cur.h = b.h; if (b.l < cur.l) cur.l = b.l; cur.c = cur.q = b.c; }
    }
    if (cur) out.push(cur); return out;
}
async function candlesFor(sym, tf, count) {
    const base = GRAN.includes(tf) ? tf : [...GRAN].reverse().find(g => tf % g === 0) || 60, mult = tf / base, need = Math.ceil(count * mult);
    let B = [], end = "latest";
    for (let pg = 0; pg < Math.ceil(need / 5000); pg++) {                                  // Deriv gives max 5000 candles per call → page backwards
        const want = Math.min(5000, need - B.length); let arr;
        try {
            const r = await sendWS({ ticks_history: sym, end, count: want, style: "candles", granularity: base }, { timeout: 25000, type: `candles ${sym}` });
            arr = (r.candles || []).map(c => ({ e: Number(c.epoch), o: Number(c.open), h: Number(c.high), l: Number(c.low), c: Number(c.close), q: Number(c.close) })).filter(b => Number.isFinite(b.q) && Number.isFinite(b.e));
        } catch (e) { if (!pg) throw e; break; }                                            // an older page failing just means less history
        if (!arr.length) break; arr.sort((x, y) => x.e - y.e);
        const before = B.length; B = arr.concat(B).sort((x, y) => x.e - y.e); B = B.filter((b, i) => !i || b.e > B[i - 1].e);
        if (arr.length < want || B.length === before || B.length >= need) break; end = arr[0].e - 1;
    }
    if (mult > 1) B = groupBars(B, tf);
    buildInd(B); B.tfs = tf; return B;
}
async function tfLoad(sym, tf) {
    const key = `${sym}|${tf}`, c = TFC[key]; if (c && (c.ready || c.loading)) return c.B;
    const o = TFC[key] = { B: [], ready: false, loading: true };
    try { o.B = await candlesFor(sym, tf, 700); o.ready = true; } catch (e) { log(`Candles ${sym} ${tfName(tf)} failed → ${e.message}`, "warn"); delete TFC[key]; } finally { o.loading = false; }
    return o.B;
}
const tfGet = (sym, tf) => { const c = TFC[`${sym}|${tf}`]; if (!c) { tfLoad(sym, tf); return null; } return c.ready ? c.B : null; };
function tfTick(sym, q, e) {
    for (const key in TFC) {
        const c = TFC[key]; if (!c.ready || !key.startsWith(sym + "|")) continue; const tf = Number(key.split("|")[1]), B = c.B, b = Math.floor(e / tf) * tf, last = B[B.length - 1];
        if (!last) continue;
        if (last.e === b) { if (q > last.h) last.h = q; if (q < last.l) last.l = q; last.c = last.q = q; calcInd(B, B.length - 1); }
        else if (b > last.e) { B.push({ e: b, o: q, h: q, l: q, c: q, q }); calcInd(B, B.length - 1); if (B.length > 1500) B.shift(); }
    }
}
const tfName = s => (s >= 3600 ? `${s / 3600}h` : s >= 60 ? `${s / 60}m` : `${s}s`);

/* ================================================================
   TRADE GUARD (v4.0) — profit-protect + loss-cut for EVERY trade (manual, auto, rule; live and paper)
   profit-protect: a winning trade that is retracing, running out of time or too close to its barrier is sold while it still pays
   loss-cut: a losing trade that has almost no chance left is sold while it still has some cents of value
================================================================ */
const GD = Object.assign({ pp: false, ppMin: 10, ppRetr: 35, ppLeft: 40, ppZ: 0.8, lc: false, lcMin: 0.1, lcP: 6, manual: true, paper: true }, ls.get("pw3-guard", {}));
const GS = Object.assign({ n: 0, ppN: 0, lcN: 0, got: 0 }, ls.get("pw3-guard-stats", {}));
const gdSave = () => ls.set("pw3-guard", GD);
function guardEval(x, v) {
    if (!(GD.pp || GD.lc) || !v.canSell || x.gSold) return null;
    if ((x.src === "manual") && !GD.manual) return null;
    x.peak = Math.max(x.peak ?? v.profit, v.profit);
    if (v.kind === "MULT") {
        if (GD.pp && v.profit > 0 && x.peak >= v.stake * GD.ppMin / 100 && v.profit <= x.peak * (1 - GD.ppRetr / 100)) return { k: "pp", why: `profit-protect · gave back ${GD.ppRetr}% of the +${money(x.peak)} peak` };
        return null;
    }
    if (!Number.isFinite(v.barrier) || !Number.isFinite(v.spot)) return null;
    const sg = sigmaOf(v.sym || S.sym), r = Math.max(0.5, v.r), s = sg * Math.sqrt(r), z = v.dir * (v.spot - v.barrier) / s;
    if (v.profit > 0 && GD.pp) {
        const retr = x.peak > 0 && v.profit <= x.peak * (1 - GD.ppRetr / 100), late = v.total > 0 && v.left / v.total <= GD.ppLeft / 100, close = z <= GD.ppZ;
        if (v.profit >= v.stake * GD.ppMin / 100 && late && (retr || close)) return { k: "pp", why: `profit-protect · ${retr ? `retracing from +${money(x.peak)}` : ""}${retr && close ? " and " : ""}${close ? `only ${Math.max(0, z).toFixed(1)}σ above the barrier` : ""} · ${Math.max(0, Math.round(v.left))}s left` };
    }
    if (v.profit < 0 && GD.lc && v.bid >= GD.lcMin) {
        const p = Phi(z);
        if (p * 100 <= GD.lcP) return { k: "lc", why: `loss-cut · only ${(p * 100).toFixed(1)}% chance left, ${money(v.bid)} still recoverable` };
    }
    return null;
}
function guardDo(x, g, doSell) {
    if (!g || x.gSold || Date.now() - (x.gT || 0) < 3000 || (x.gTry || 0) >= 3) return false;
    x.gT = Date.now(); x.gTry = (x.gTry || 0) + 1; x.gSold = true;
    log(`GUARD ${g.why}`, "trade"); toast(`Guard: ${g.why}`.slice(0, 90), 4000, "ok"); notify("Trade guard sold", g.why);
    GS.n++; if (g.k === "pp") GS.ppN++; else GS.lcN++; ls.set("pw3-guard-stats", GS);
    doSell(); return true;
}
function guardLive(c, k) {                                                         // called from onContract
    if (c.done || c.closing || !(GD.pp || GD.lc)) return;
    const kind = c.opt.type, spot = Number(k.current_spot), bid = Number(k.bid_price), br = Number(k.barrier), dir = c.dir === "RISE" ? 1 : -1;
    if (!Number.isFinite(bid) || !Number.isFinite(c.profit)) return;
    const left = Number.isFinite(c.exp) ? (c.exp - Date.now()) / 1000 : 0, r = c.opt.unit === "t" ? Math.max(0, c.opt.dv - c.ticks) : left / tickSecOf(c.sym);
    c.bid = bid; c.canSell = Number(k.is_valid_to_sell) === 1;
    const v = { sym: c.sym, kind, profit: c.profit, bid, stake: c.stake, spot, dir, barrier: kind === "RF" ? c.entry : br, left, total: c.secs || (c.opt.unit === "t" ? c.opt.dv * tickSec() : 0), r, canSell: c.canSell };
    if (c.opt.unit === "t" && kind !== "MULT") v.left = r * tickSecOf(c.sym);
    const g = guardEval(c, v); if (g) { c.gSold = false; guardDo(c, g, () => { c.gSold = true; closeTrade(c); }); }
}
function guardPaper(p, q, e) {                                                     // called from paperTick (model of the bid price)
    if (!(GD.pp || GD.lc) || !GD.paper || p.gSold) return false;
    const kind = p.opt.type, dir = p.dir === "RISE" ? 1 : -1;
    if (kind === "MULT") { const g = guardEval(p, { kind, profit: p.profit, stake: p.stake, canSell: true }); return g ? guardDo(p, g, () => paperEnd(p, p.profit, "PAPER GUARD")) : false; }
    const sg = sigmaOf(p.sym), left = p.opt.unit === "t" ? Math.max(0, p.opt.dv - p.n) * tickSecOf(p.sym) : Math.max(0, p.ee + p.secs - e), r = left / tickSecOf(p.sym);
    let bid, profit, barrier;
    if (kind === "VAN") { profit = p.profit; bid = Math.max(0, profit + p.stake); barrier = p.entry + (p.opt.strike || 0); }
    else { barrier = p.entry + p.b; const pw = Phi(dir * (q - barrier) / (sg * Math.sqrt(Math.max(0.5, r)))); bid = round2(p.payout * pw * 0.97); profit = round2(bid - p.stake); p.profit = profit; }
    const v = { sym: p.sym, kind, profit, bid, stake: p.stake, spot: q, dir, barrier, left, total: p.opt.unit === "t" ? p.opt.dv * tickSec() : p.secs, r, canSell: p.opt.unit !== "t" && left > 2 };   // tick contracts are not sellable on Deriv either
    const g = guardEval(p, v); return g ? guardDo(p, g, () => paperEnd(p, profit, "PAPER GUARD")) : false;
}
const guardLine = x => (!x || !(GD.pp || GD.lc) ? "" : `guard ${GD.pp ? "PP" : ""}${GD.pp && GD.lc ? "+" : ""}${GD.lc ? "LC" : ""} · peak ${x.peak !== undefined ? (x.peak >= 0 ? "+" : "") + money(x.peak) : "—"}${x.canSell === false || (x.opt && x.opt.unit === "t" && x.opt.type !== "MULT") ? " · can't be sold early" : ""}`);

/* ================================================================
   RULES — the PW command language (v4.0)
   WHEN <condition> [AND <condition>] [THEN <condition> …]  BUY|SELL <contract> [options]
   e.g.  when price drops to 665.6 buy higher payout 2.5x 5m stake 1
         when rsi < 15 buy call 1h
         when ema crosses down then ema crosses up buy rise 5t repeat
   A rule only WATCHES and OPENS a trade through the same execute() path as the manual buttons (risk guards, paper/live switch, journal).
================================================================ */
const RL = { n: 0, firing: false, ws: null, syncing: false, timer: 0, seq: 0 };
const RW = {};                                                                  // watch streams for markets other than the one on the chart
const RULES = ls.get("pw3-rules", []).map(r => ({ ...r, rs: {}, pend: 0 }));
RL.n = RULES.reduce((m, r) => Math.max(m, num(String(r.name).slice(1))), 0);
RULES.forEach(r => { if (r.on) r.status = "RESTORED"; });
const rulesSave = () => ls.set("pw3-rules", RULES.map(({ rs, pend, ...r }) => r));
const MKT_RE = /\b(r_\d{2,3}|1hz\d{2,3}v)\b/;
const DUR_RE = /(\d+(?:\.\d+)?)\s*(ticks?|t|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/;
const durOf = (n, u) => { const x = u[0] === "t" ? "t" : u.startsWith("s") ? "s" : u.startsWith("mi") || u === "m" ? "m" : u[0] === "h" ? "h" : "d"; return { unit: x, dv: Number(n) }; };
const NUM_OPS = [
    [/^(?:drops?|falls?|dips?|goes?|comes?)\s+(?:down\s+)?to$|^touch(?:es)?\s+down$/, "<=", 1],
    [/^(?:drops?|falls?|dips?|breaks?|goes?)\s+(?:down\s+)?(?:below|under|through)$|^crosses?\s+(?:down\s+)?(?:below|under|through)$|^crosses?\s+down$/, "<", 1],
    [/^(?:rises?|climbs?|goes?|comes?)\s+(?:up\s+)?to$|^reach(?:es)?$|^touch(?:es)?\s+up$/, ">=", 1],
    [/^(?:rises?|climbs?|breaks?|goes?)\s+(?:up\s+)?(?:above|over|through)$|^crosses?\s+(?:up\s+)?(?:above|over|through)$|^crosses?\s+up$/, ">", 1],
    [/^(?:>=|=>|at\s+least)$/, ">=", 0], [/^(?:<=|=<|at\s+most)$/, "<=", 0],
    [/^(?:>|(?:is\s+)?(?:above|over)|greater\s+than|more\s+than|higher\s+than)$/, ">", 0], [/^(?:<|(?:is\s+)?(?:below|under)|less\s+than|lower\s+than)$/, "<", 0],
    [/^(?:==?|equals?|at|touch(?:es)?|hits?)$/, "=", 1]
];
const hm = s => { const m = String(s).match(/^(\d{1,2})(?::(\d{2}))?$/); return m ? Number(m[1]) * 60 + Number(m[2] || 0) : NaN; };
const dirOf = w => (/^(up|upwards?|above|over|bull(?:ish)?|green|rising|buy|long|rise|higher|call)$/.test(w) ? 1 : /^(down|downwards?|below|under|bear(?:ish)?|red|falling|sell|short|fall|lower|put)$/.test(w) ? -1 : 0);

const SWL = { hh: "HH", "higher high": "HH", hl: "HL", "higher low": "HL", lh: "LH", "lower high": "LH", ll: "LL", "lower low": "LL" };
/* ================================================================
   CB — Clinton's Burnacle v2 (market-structure engine), integrated.
   Closed candles only. State lives on the candle array (T.cb) and each closed bar (bar.cbx).
================================================================ */
const CBE = (() => {
    const DEFAULTS = { pivot: 3, wallTol: 0.35, wallTouches: 3, boxLen: 16, impulse: 1.5, minScore: 65, minRR: 1.5, maxAge: 400 };
    const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
    const mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
    function createBurnacle(options = {}) {
        const cfg = { ...DEFAULTS, ...options };
        const C = [], zones = [], swings = [], ratios = [];
        let atr = 0, i = -1, trend = 0, lastHigh = null, lastLow = null, box = null, id = 0;
        const gk = c => 0.5 * Math.log(c.high / c.low) ** 2 - (2 * Math.LN2 - 1) * Math.log(c.close / c.open) ** 2;
        function volatility() {
            if (C.length < 100) return { state: 'WARMUP', percentile: 0.5, ratio: 1 };
            const v = n => Math.sqrt(Math.max(0, mean(C.slice(-n).map(gk))));
            const ratio = v(10) / (v(100) || 1e-12);
            const percentile = ratios.length ? ratios.filter(x => x < ratio).length / ratios.length : 0.5;
            ratios.push(ratio); if (ratios.length > 500) ratios.shift();
            const state = percentile > 0.95 ? 'EXTREME' : percentile > 0.75 ? 'EXPANSION' : percentile < 0.2 ? 'COMPRESSION' : 'NORMAL';
            return { state, percentile, ratio };
        }
        function character(q = 5, n = 100) {
            if (C.length <= n) return { vr: 1, label: 'UNCLEAR' };
            const p = C.slice(-n - 1).map(c => Math.log(c.close));
            const m = (p[n] - p[0]) / n;
            const variance = k => mean(p.slice(k).map((x, j) => (x - p[j] - k * m) ** 2));
            const vr = variance(q) / (q * variance(1) || 1e-12);
            return { vr, label: vr > 1.25 ? 'TRENDING' : vr < 0.75 ? 'MEAN_REVERTING' : 'UNCLEAR' };
        }
        function addZone(z) {
            const same = zones.find(o => !o.broken && o.kind === z.kind && z.bottom <= o.top && z.top >= o.bottom);
            if (same) return same;
            const zone = { id: ++id, born: i, touches: 0, inside: true, broken: false, ...z };
            zones.push(zone); return zone;
        }
        function findWall(s) {
            const tol = cfg.wallTol * atr;
            const hits = swings.filter(o => o.side === s.side && Math.abs(o.price - s.price) <= tol);
            if (hits.length < cfg.wallTouches) return;
            const prices = hits.map(h => h.price);
            const top = Math.max(...prices) + tol / 4, bottom = Math.min(...prices) - tol / 4;
            const first = hits[0].index;
            const crossed = C.slice(first - i - 1).some(c => s.side > 0 ? c.close > top : c.close < bottom);
            if (crossed) return;
            const z = addZone({ kind: s.side > 0 ? 'RESISTANCE_WALL' : 'SUPPORT_WALL', dir: -s.side, top, bottom, time: hits[0].time, base: 60 });
            z.touches = Math.max(z.touches, hits.length);
        }
        function consolidation(c, events) {
            if (box) {
                const out = c.close > box.top + 0.25 * atr ? 1 : c.close < box.bottom - 0.25 * atr ? -1 : 0;
                if (!out) return;
                events.push({ type: 'BOX_BREAKOUT', dir: out, zone: box }); box.broken = true; box = null; return;
            }
            if (C.length < cfg.boxLen + 1) return;
            const w = C.slice(-cfg.boxLen);
            const top = Math.max(...w.map(x => x.high)), bottom = Math.min(...w.map(x => x.low));
            const path = w.slice(1).reduce((s, x, j) => s + Math.abs(x.close - w[j].close), 0);
            const efficiency = Math.abs(w.at(-1).close - w[0].close) / (path || 1);
            if (efficiency < 0.25 && top - bottom < 0.8 * atr * Math.sqrt(cfg.boxLen)) box = addZone({ kind: 'CONSOLIDATION', dir: 0, top, bottom, time: w[0].time, base: 50 });
        }
        function update(c) {
            if (![c.open, c.high, c.low, c.close].every(x => Number.isFinite(x) && x > 0) || (C.length && c.time <= C.at(-1).time)) return null;
            const prev = C.at(-1);
            const tr = prev ? Math.max(c.high, prev.close) - Math.min(c.low, prev.close) : c.high - c.low;
            const prior = atr || tr || c.close * 1e-6;
            C.push(c); i++; if (C.length > 600) C.shift();
            atr = atr ? atr + (tr - atr) / 14 : prior;
            const events = [];
            const range = c.high - c.low || 1e-12;
            const upper = (c.high - Math.max(c.open, c.close)) / range, lower = (Math.min(c.open, c.close) - c.low) / range;
            const vol = volatility();
            const levels = [
                ...[lastHigh, lastLow].filter(Boolean).map(s => ({ side: s.side, price: s.price, ref: s })),
                ...zones.filter(z => !z.broken && z.kind !== 'SUPPLY' && z.kind !== 'DEMAND' && z.born < i).flatMap(z => [{ side: 1, price: z.top, ref: z }, { side: -1, price: z.bottom, ref: z }])
            ];
            for (const L of levels) {
                const poke = L.side > 0 ? c.high - L.price : L.price - c.low;
                const back = L.side * (c.close - L.price) < 0;
                const wick = L.side > 0 ? upper : lower;
                if (prev && L.side * (prev.close - L.price) < 0 && poke > 0.1 * prior && back && wick > 0.4 && !events.some(e => e.type === 'SWEEP' && e.dir === -L.side))
                    events.push({ type: 'SWEEP', dir: -L.side, level: L.price, extreme: L.side > 0 ? c.high : c.low, quality: clamp(0.5 * wick + 0.5 * poke / prior) });
            }
            for (const s of [lastHigh, lastLow]) {
                if (!s || s.used || s.side * (c.close - s.price) <= 0.25 * prior) continue;
                s.used = true;
                const type = trend === -s.side ? 'CHOCH' : 'BOS';
                const before = mean(C.slice(-25, -5).map(x => x.high - x.low)), now = mean(C.slice(-5).map(x => x.high - x.low));
                trend = s.side;
                events.push({ type, dir: s.side, level: s.price, volExpansion: now / (before || now || 1) });
            }
            if (C.length > 6) {
                const move = c.close - C.at(-4).close, dir = Math.sign(move);
                if (Math.abs(move) > cfg.impulse * prior * Math.sqrt(3)) {
                    const origin = C.slice(-7, -2).reverse().find(x => (x.close - x.open) * dir < 0);
                    if (origin) addZone({ kind: dir > 0 ? 'DEMAND' : 'SUPPLY', dir, top: origin.high, bottom: origin.low, time: origin.time, base: 100 * clamp(0.3 + Math.abs(move) / (6 * prior)) });
                }
            }
            for (const z of zones) {
                if (z.broken || z.born === i) continue;
                const inside = c.low <= z.top && c.high >= z.bottom;
                if (inside && !z.inside) z.touches++;
                z.inside = inside;
                if ((z.dir > 0 && c.close < z.bottom - 0.25 * atr) || (z.dir < 0 && c.close > z.top + 0.25 * atr)) { z.broken = true; events.push({ type: 'ZONE_BROKEN', dir: -z.dir, zone: z }); }
            }
            consolidation(c, events);
            const k = cfg.pivot;
            if (C.length >= 2 * k + 1) {
                const w = C.slice(-2 * k - 1), m = w[k];
                for (const side of [1, -1]) {
                    const key = side > 0 ? 'high' : 'low';
                    if (!w.every((x, j) => j === k || side * (m[key] - x[key]) > 0)) continue;
                    const s = { side, price: m[key], time: m.time, index: i - k };
                    swings.push(s); if (side > 0) lastHigh = s; else lastLow = s;
                    findWall(s);
                }
            }
            while (swings.length && i - swings[0].index > cfg.maxAge) swings.shift();
            for (let j = zones.length - 1; j >= 0; j--) {
                const z = zones[j];
                if (z.broken || i - z.born > cfg.maxAge) { if (z === box) box = null; zones.splice(j, 1); }
                else z.strength = z.base * 2 ** (-(i - z.born) / 200) * (z.kind.endsWith('WALL') ? Math.min(1.5, 1 + 0.1 * (z.touches - 3)) : 0.85 ** z.touches);
                if (z.strength > 100) z.strength = 100;
            }
            const ma21 = C.length >= 21 ? mean(C.slice(-21).map(x => x.close)) : null;
            const regime = character();
            const signal = C.length < 120 ? null : decide(c, events, { vol, regime, ma21, upper, lower });
            return { time: c.time, atr, ma21, trend, volatility: vol, regime, events, signal, zones: zones.map(z => ({ ...z })) };
        }
        function decide(c, events, x) {
            let best = null;
            for (const dir of [1, -1]) {
                const zone = zones.filter(z => z.dir === dir && z.born < i && c.low <= z.top + 0.2 * atr && c.high >= z.bottom - 0.2 * atr).sort((a, b) => b.strength - a.strength)[0];
                const sweep = events.find(e => e.type === 'SWEEP' && e.dir === dir);
                const brk = events.find(e => e.type === 'BOX_BREAKOUT' && e.dir === dir);
                const body = dir * (c.close - c.open) / (c.high - c.low || 1);
                const rejection = dir > 0 ? x.lower : x.upper;
                let setup, score, stopRef;
                if (sweep) { setup = 'SWEEP_REVERSAL'; score = 40 + 20 * sweep.quality; stopRef = sweep.extreme; }
                else if (brk && body > 0.5) { setup = 'BOX_BREAKOUT'; score = 45 + 15 * body; stopRef = (brk.zone.top + brk.zone.bottom) / 2; }
                else if (zone && rejection > 0.4 && body > 0) { setup = 'ZONE_REJECTION'; score = 35 + 20 * rejection; stopRef = dir > 0 ? zone.bottom : zone.top; }
                else continue;
                const reasons = [setup];
                const add = (ok, points, text) => { if (ok) { score += points; reasons.push(text); } };
                add(zone, 0.2 * (zone?.strength || 0), 'at ' + zone?.kind);
                add(trend === dir, 10, 'with structure'); add(trend === -dir, -10, 'against structure');
                add(x.ma21 && dir * (c.close - x.ma21) > 0, 5, 'right side of MA21');
                add(setup === 'BOX_BREAKOUT' && x.vol.ratio > 1.2, 10, 'volatility expanding');
                add(setup !== 'BOX_BREAKOUT' && x.regime.label === 'TRENDING' && trend === -dir, -10, 'fading a trend');
                add(x.vol.state === 'EXTREME', -10, 'extreme volatility');
                const entry = c.close, stop = stopRef - dir * 0.2 * atr, risk = dir * (entry - stop);
                if (risk <= 0) continue;
                const walls = zones.filter(z => z.dir === -dir).map(z => dir > 0 ? z.bottom : z.top).filter(p => dir * (p - entry) > 0).sort((a, b) => dir * (a - b));
                const target = walls[0] ?? entry + 2 * dir * risk;
                const rr = dir * (target - entry) / risk;
                score = Math.round(clamp(score, 0, 100));
                if (score >= cfg.minScore && rr >= cfg.minRR && (!best || score > best.score)) best = { dir, setup, score, entry, stop, target, rr, reasons };
            }
            return best;
        }
        return { update };
    }
    return { createBurnacle, DEFAULTS };
})();
const CBS = Object.assign({ show: true, minScore: 65, minRR: 1.5, pivot: 3 }, ls.get("pw3-cb", {}));
const cbSave = () => ls.set("pw3-cb", CBS);
const CB_SET = { SWEEP_REVERSAL: "sweep reversal", BOX_BREAKOUT: "box breakout", ZONE_REJECTION: "zone rejection" };
/* feed every CLOSED bar of a candle array (not the live, still-forming last one) into the engine; cheap when nothing new */
function cbSync(T) {
    if (!T || !T.tfs || T.length < 4) return;
    const key = `${CBS.minScore}|${CBS.minRR}|${CBS.pivot}`;
    if (!T.cb || T.cb.key !== key) T.cb = { key, eng: CBE.createBurnacle({ minScore: CBS.minScore, minRR: CBS.minRR, pivot: CBS.pivot }), lastE: -1, zones: [], marks: [], trend: 0 };
    const c = T.cb; let i = T.length - 2; while (i > 0 && T[i - 1].e > c.lastE) i--;
    for (; i <= T.length - 2; i++) {
        const b = T[i]; if (b.e <= c.lastE) continue; c.lastE = b.e;
        const o = c.eng.update({ time: b.e, open: b.o, high: b.h, low: b.l, close: b.c }); if (!o) continue;
        b.cbx = { ev: o.events.map(e => ({ t: e.type, d: e.dir })), sg: o.signal ? { dir: o.signal.dir, setup: o.signal.setup, score: o.signal.score, rr: o.signal.rr, entry: o.signal.entry, stop: o.signal.stop, target: o.signal.target } : null, tr: o.trend, rg: o.regime.label, vs: o.volatility.state };
        c.zones = o.zones; c.trend = o.trend;
        if (o.signal) { c.marks.push({ e: b.e, p: b.c, dir: o.signal.dir, score: o.signal.score, setup: o.signal.setup }); if (c.marks.length > 300) c.marks.shift(); }
    }
}
/* the candle array CB reads for the chart you are viewing (ticks chart → 1-minute candles) */
function cbSrc(sym = S.sym) { if (TFS[V.tf]) return S.B && S.B.length ? S.B : null; return tfGet(sym, 60); }
/* meter / auto-signal side: the last closed candle's CB reading for this analysis window */
function cbPick(T, tfs, L) {
    if (tfs > 0) { const B = cbSrc(); if (B && B.tfs === tfs) cbSync(B); return T[L - 1] ? T[L - 1].cbx || null : null; }
    if (Date.now() / 1000 - T[L].e > 120) return null;                                  // tick windows only mean something live
    const B = tfGet(S.sym, 60); if (!B) return null; cbSync(B);
    const want = Math.floor(T[L].e / 60) * 60 - 60; for (let i = B.length - 2; i >= 0 && i > B.length - 6; i--) if (B[i].e === want) return B[i].cbx || null;
    return null;
}

function parseCond(raw, prev) {
    if (/\s+or\s+/.test(raw)) {                                                   // "a or b"  →  either
        const cs = []; for (const part of raw.split(/\s+or\s+/)) { const r = parseCond(part, prev); if (r.err) return r; cs.push(r.c); }
        return { c: cs.length === 1 ? cs[0] : { k: "any", cs } };
    }
    let s = raw.trim().replace(/^(?:the|if|when|and)\s+/g, "").replace(/\s+/g, " ");
    if (!s) return { err: "empty condition" };
    let m;
    if ((m = s.match(/^(?:time\s+)?between\s+(\S+?)\s*(?:\.\.|to|-|and)\s*(\S+)$/))) { const a = hm(m[1]), b = hm(m[2]); return Number.isNaN(a) || Number.isNaN(b) ? { err: `bad time "${s}" (use 08:00..12:00)` } : { c: { k: "time", a, b } }; }
    if ((m = s.match(/^(?:time\s+)?(after|from|before|at)\s+(\S+)$/))) { const a = hm(m[2]); if (Number.isNaN(a)) return { err: `bad time "${s}"` }; return { c: m[1] === "before" ? { k: "time", a: 0, b: a } : m[1] === "at" ? { k: "time", a, b: a + 1 } : { k: "time", a, b: 24 * 60 } }; }
    if ((m = s.match(/^(?:the\s+)?(?:bot\s+)?signal(?:\s+(?:fires?|appears?|is\s+on))?(?:\s+(\w+))?$/))) return { c: { k: "signal", dir: m[1] ? dirOf(m[1]) : 0 } };
    if ((m = s.match(/^(?:the\s+)?(?:cb|burnacle)(?:'s)?\b\s*(.*)$/))) {
        const cbDir = w => /^(buy|up|upwards?|long|bull\w*|lows?|call|higher|rise)$/.test(w) ? 1 : /^(sell|down|downwards?|short|bear\w*|highs?|put|lower|fall)$/.test(w) ? -1 : 0;
        let r = m[1].replace(/^(?:(?:signal|setup|entry|says|shows|gives|fires?|detects?|sees?|has|is|with|reads?)\b\s*)+/, "").trim();
        const sc = r.match(/^(score|rr)\s*(>=|<=|>|<|=|above|below|over|under|at least)\s*(\d+(?:\.\d+)?)$/);
        if (sc) { const o = NUM_OPS.find(x => x[0].test(sc[2])); return { c: { k: "cb", w: sc[1], op: o[1], v: Number(sc[3]) } }; }
        const dm = r.match(/(?:^|\s)(buy|sell|up|down|upwards?|downwards?|long|short|bullish|bearish|lows?|highs?|call|put)$/), dir = dm ? cbDir(dm[1]) : 0, base = (dm ? r.slice(0, dm.index) : r).trim();
        let c = null;
        if (!base) c = { k: "cb", w: "sig", dir };
        else if (/^(?:liquidity\s+)?sweep\s+reversal$|^stop\s*-?\s*hunt\s+reversal$/.test(base)) c = { k: "cb", w: "set", set: "SWEEP_REVERSAL", dir };
        else if (/^(?:zone\s+)?rejection$|^zone\s+(?:reject\w*|bounce)$/.test(base)) c = { k: "cb", w: "set", set: "ZONE_REJECTION", dir };
        else if (/^box\s+breakout$|^breakout(?:\s+setup)?$/.test(base)) c = { k: "cb", w: "set", set: "BOX_BREAKOUT", dir };
        else if (/^(?:liquidity\s+)?(?:sweep|grab)$|^stop\s*-?\s*hunt$/.test(base)) c = { k: "cb", w: "ev", ev: "SWEEP", dir };
        else if (/^(?:box|range|consolidation)\s+(?:broken|breaks?(?:\s+out)?|breakout)$/.test(base)) c = { k: "cb", w: "ev", ev: "BOX_BREAKOUT", dir };
        else if (/^(?:bos|break\s+of\s+structure)$/.test(base)) c = { k: "cb", w: "ev", ev: "BOS", dir };
        else if (/^(?:choch|change\s+of\s+character)$/.test(base)) c = { k: "cb", w: "ev", ev: "CHOCH", dir };
        else if (/^zone\s+(?:broken|breaks?|break)$/.test(base)) c = { k: "cb", w: "ev", ev: "ZONE_BROKEN", dir };
        else if (base === "trend" && dir) c = { k: "cb", w: "trend", dir };
        else if (/^(?:structure|market structure)$/.test(base) && dir) c = { k: "cb", w: "trend", dir };
        else if (/^(trending|mean\s*-?\s*revert\w*|ranging|unclear)$/.test(base)) c = { k: "cb", w: "reg", v: /^trend/.test(base) ? "TRENDING" : /^unclear/.test(base) ? "UNCLEAR" : "MEAN_REVERTING" };
        else if (/^(?:volatility\s+)?(compress\w*|expan\w*|extreme|normal)$/.test(base)) c = { k: "cb", w: "vol", v: /compress/.test(base) ? "COMPRESSION" : /expan/.test(base) ? "EXPANSION" : /extreme/.test(base) ? "EXTREME" : "NORMAL" };
        if (!c || ((c.w === "sig" || c.w === "set" || c.w === "ev") && false)) return { err: `I can't read "${raw.trim()}" — try: cb buy · cb sell · cb sweep reversal buy · cb zone rejection sell · cb box breakout · cb bos up · cb choch down · cb trend up · cb score >= 75` };
        return { c };
    }
    if ((m = s.match(/^(?:(?:the\s+)?price|it)?\s*(?:is\s+)?(?:(crosses?|crossed|breaks?|closes?|moves?|goes?|touch(?:es)?|hits?|taps?|tags?)\s*)?(?:(down|downwards?|below|under|up|upwards?|above|over|outside)\s*)?(?:through\s+|the\s+|a\s+)*(upper|lower|middle|mid|top|bottom|basis|centre|center)\s*(?:bollinger\s*)?(?:band|bb|line)$/))) {
        const lv = /^(upper|top)$/.test(m[3]) ? "u" : /^(lower|bottom)$/.test(m[3]) ? "l" : "m", vb = m[1] || "", wd = m[2] || "";
        let dir = /^(up|upwards?|above|over|outside)$/.test(wd) ? 1 : /^(down|downwards?|below|under)$/.test(wd) ? -1 : 0;
        if (/^(touch|hit|tap|tag)/.test(vb)) return { c: { k: "bb", w: "lvl", m: "touch", lv, dir: lv === "u" ? 1 : lv === "l" ? -1 : 0 } };
        if (!dir && lv !== "m") dir = lv === "u" ? 1 : -1;
        if (!vb && !dir) return { err: `Say above or below: "price above the upper band".` };
        return { c: { k: "bb", w: "lvl", m: vb ? "edge" : "state", lv, dir } };
    }
    if ((m = s.match(/^(?:bb|bollinger(?:\s+bands?)?|(?:the\s+)?bands?)\s*(?:is\s+|are\s+)?(squeeze|squeezing|squeezed|tight|narrow|narrowing|contract\w*|expansion|expanding|expand\w*|wide|widening)$/))) return { c: { k: "bb", w: "sq", dir: /^(sq|tig|nar|con)/.test(m[1]) ? -1 : 1 } };
    if ((m = s.match(/^(?:(?:bb|bollinger(?:\s+bands?)?|bands?)\s*)?(width|bandwidth|%\s*b|percent\s*b)\s*(>=|<=|>|<|=|above|below|over|under|at least)\s*(-?\d+(?:\.\d+)?)$/))) { const o = NUM_OPS.find(x => x[0].test(m[2])); return { c: { k: "bb", w: /width/.test(m[1]) ? "bw" : "bp", op: o[1], v: Number(m[3]) } }; }
    s = s.replace(/\b(?:slightly|just|a\s+bit|a\s+little|briefly)\s+/g, "");
    if ((m = s.match(/^(?:price\s+)?(enters?|entered|taps?|touch(?:es)?|tests?|is\s+in|in|inside|leaves?|exits?|bounces?\s+(?:off|from)|rejects?(?:\s+(?:from|off))?|reacts?\s+(?:from|off)|breaks?(?:\s+(?:through|out\s+of))?|breaks?\s+out\s+of)\s+(?:the\s+|a\s+|an\s+|any\s+)?(supply|demand|sd|s\/d|zone)(?:\s+zone)?$/))) {
        const w = m[1], mm = /^(enter|tap|touch|test)/.test(w) ? "enter" : /^(is|in)/.test(w) ? "in" : /^(leave|exit)/.test(w) ? "leave" : /^(bounce|reject|react)/.test(w) ? "bounce" : "break";
        return { c: { k: "zone", m: mm, t: m[2] === "supply" ? "S" : m[2] === "demand" ? "D" : "any" } };
    }
    if ((m = s.match(/^(?:price\s+)?(?:(bounces?|rejects?|reacts?|holds?)(?:\s+(up|down))?\s+(?:off|from|at|on|near)\s+(?:close\s+to\s+|near\s+)?(?:the\s+)?ema(?:\s*\(?\d+\)?)?|(?:is\s+)?(?:near|close\s+to|around|at|touch(?:es)?|tests?|reach(?:es)?|hits?|taps?)\s+(?:the\s+)?ema(?:\s*\(?\d+\)?)?)$/))) {
        if (m[1]) return { c: { k: "emab", dir: m[2] ? dirOf(m[2]) : 0 } };
        return { c: { k: "near", m: /^(is\s+)?(near|close|around|at)\b/.test(s.replace(/^price\s+/, "")) ? "state" : "edge" } };
    }
    if ((m = s.match(/^(?:price\s+)?(?:crosses?|crossed|breaks?|flips?)\s+(?:through\s+|the\s+)*ema(?:\s*\(?\d+\)?)?$/))) return { c: { k: "ema", m: "edge", dir: 0 } };
    if ((m = s.match(/^(?:(?:price\s+)?(?:makes?|forms?|prints?|creates?|sets?)\s+)?(?:an?\s+|new\s+)*(hh|hl|lh|ll|higher\s+high|higher\s+low|lower\s+high|lower\s+low)(?:\s+(?:forms?|prints?|appears?|confirmed?))?$/))) return { c: { k: "swing", lab: SWL[m[1].replace(/\s+/g, " ")] } };
    if ((m = s.match(/^(?:the\s+)?(?:market\s+)?structure\s+(?:is\s+)?(bullish|bearish|up|down|uptrend|downtrend)$/))) return { c: { k: "struct", dir: /^(bull|up)/.test(m[1]) ? 1 : -1 } };
    if ((m = s.match(/^(?:an?\s+)?(bos|break\s+of\s+structure|choch|change\s+of\s+character)(?:\s+(up|down|bullish|bearish|upwards?|downwards?|buy|sell))?$/))) return { c: { k: /^(bos|break)/.test(m[1]) ? "bos" : "choch", dir: m[2] ? dirOf(m[2]) : 0 } };
    if ((m = s.match(/^(?:price\s+)?(?:(?:an?\s+)?(?:liquidity\s+)?(?:sweeps?|grabs?|hunts?|raids?|takes?(?:\s+out)?)|(?:an?\s+)?stop\s*-?\s*hunt)(?:\s+liquidity)?(?:\s+(?:of\s+)?(?:the\s+)?(highs?|lows?|buy\s*-?\s*side|sell\s*-?\s*side|up|down|bullish|bearish))?$/))) {
        const w = m[1] || ""; return { c: { k: "sweep", dir: !w ? 0 : /^(high|buy)/.test(w) ? -1 : /^(low|sell)/.test(w) ? 1 : dirOf(w) } };
    }
    if ((m = s.match(/^(?:price\s+)?(?:forms?\s+|makes?\s+|prints?\s+)?(?:an?\s+)?double\s+(bottom|top)(?:\s+(forms?|formed|confirmed?|confirms?|complete[ds]?|breaks?\s+(?:the\s+)?neckline))?$/))) return { c: { k: "dbl", d: m[1] === "bottom" ? 1 : -1, conf: Boolean(m[2] && /confirm|complete|neck/.test(m[2])) } };
    if ((m = s.match(/^(?:market\s+)?(?:score|quality|q)\s*(>=|<=|>|<|=|above|below|over|under|at least)\s*(\d+(?:\.\d+)?)$/))) { const o = NUM_OPS.find(x => x[0].test(m[1])); return { c: { k: "score", op: o[1], v: Number(m[2]) } }; }
    if ((m = s.match(/^(?:(?:the\s+)?trend\s+(?:is\s+)?|(?:an?\s+)?)(up|down|bullish|bearish|rising|falling|uptrend|downtrend)$/)) && /trend/.test(s)) return { c: { k: "trend", dir: /^up|bull|ris/.test(m[1]) ? 1 : -1 } };
    if ((m = s.match(/^(?:price\s+)?(?:crosses?|crossed|breaks?|closes?|moves?|goes?)\s*(?:(down|downwards?|below|under|up|upwards?|above|over)\s*)?(?:through\s+|the\s+)*(?:st|supertrend)(?:\s+line)?(?:\s+(down|downwards?|below|under|up|upwards?|above|over))?$/)) && (m[1] || m[2])) return { c: { k: "st", m: "edge", dir: /^(up|above|over)/.test(m[1] || m[2]) ? 1 : -1 } };
    if ((m = s.match(/^(?:st|supertrend)\s*(?:(flips?|turns?|crosses?|switches?)\s*(?:to\s*)?)?(?:is\s*)?(up|down|upwards?|downwards?|green|red|bullish|bearish)$/))) return { c: { k: "st", m: m[1] ? "edge" : "state", dir: dirOf(m[2]) } };
    if ((m = s.match(/^(?:(?:the\s+)?price\s+)?(?:crosses?|cross|breaks?|closes?|flips?)\s+(up|upwards?|above|over|down|downwards?|below|under)\s*(?:the\s+)?ema(?:\s*\(?\d+\)?)?$/)) || (m = s.match(/^ema(?:\s*\(?\d+\)?)?\s+(?:crosses?|crossed|flips?)\s+(up|upwards?|above|over|down|downwards?|below|under)$/))) return { c: { k: "ema", m: "edge", dir: dirOf(m[1]) } };
    if ((m = s.match(/^(?:the\s+)?price\s+(?:is\s+)?(above|over|below|under)\s+(?:the\s+)?ema(?:\s*\(?\d+\)?)?$/))) return { c: { k: "ema", m: "state", dir: dirOf(m[1]) } };
    if ((m = s.match(/^(?:then\s+)?(up|upwards?|down|downwards?)$/)) && prev && ["ema", "st"].includes(prev.k)) return { c: { ...prev, dir: dirOf(m[1]) } };
    if ((m = s.match(/^(?:(price|quote|spot|rsi|k|stoch(?:astic)?\s*rsi|stoch(?:astic)?|stochrsi)\b\s*(?:\(\s*\d+\s*\)|\d+(?=\s+[a-z<>=]))?\s*)?(.*?)\s*(-?\d+(?:\.\d+)?)$/))) {
        const subj = m[1] ? (/^(price|quote|spot)$/.test(m[1]) ? "price" : m[1] === "rsi" ? "rsi" : "k") : "price", op = m[2].trim();
        const o = NUM_OPS.find(x => x[0].test(op));
        if (!o) return { err: `I can't read "${raw.trim()}" — try: price drops to 665.6 · rsi < 15 · k crosses above 20` };
        return { c: { k: subj, op: o[1], edge: Boolean(o[2]), v: Number(m[3]) } };
    }
    return { err: `I can't read "${raw.trim()}". Try: price drops to 665.6 · rsi < 15 · ema crosses up · st flips down · trend up · signal buy · time between 08:00 and 12:00` };
}
/* one statement → spec  (or {err}) */
function parseRule(text0) {
    const notes = [], text = String(text0 || "").trim(); if (!text) return { err: "empty" };
    let t = " " + text.toLowerCase().replace(/[,;]+/g, " ").replace(/\s*[.]\s+/g, " ").replace(/\band\s+then\b/g, " then ").replace(/(?:→|->)/g, " then ").replace(/\s+/g, " ") + " ";
    const take = (re, fn) => { const m = t.match(re); if (m) { t = t.replace(m[0], " "); fn(m); } return m; };
    const spec = { tf: 0, needSt: false, steps: [], act: {}, repeat: false, cooldown: 60, maxDay: 0, expires: 0, sym: null, paper: false, now: false, within: 1800, needAn: false, needCb: false };
    take(/(?:\bon\s+)?\b(r_\d{2,3}|1hz\d{2,3}v)\b/, m => { spec.sym = m[1].toUpperCase(); });
    if (!spec.sym) take(/(?:\bon\s+)?\b(?:volatility|vol|v)\s*(\d{2,3})\s*(\(?\s*1s\s*\)?)?/, m => { spec.sym = m[2] ? `1HZ${m[1]}V` : `R_${m[1]}`; });
    t = t.replace(/\b(supply|demand)\s*(?:or|\/|and\/or)\s*(supply|demand)\b/g, "sd").replace(/\bs\/d\b/g, "sd");
    const TFOK = [60, 120, 180, 300, 600, 900, 1200, 1800, 3600, 7200, 14400]; let tfBad = "";
    const setTf = (n, u) => { const sec = Number(n) * (u[0] === "h" ? 3600 : 60); if (!TFOK.includes(sec)) tfBad = `Chart ${n}${u[0]} isn't available — use 1m 2m 3m 5m 10m 15m 20m 30m 1h 2h 4h.`; else spec.tf = sec; };
    take(/\b(?:on\s+)?(?:the\s+)?(?:tf|timeframe|time\s*frame|chart|candles?)\s*[:=]?\s*(\d+)\s*(m\w*|h\w*)\b/, m => setTf(m[1], m[2])) || take(/\b(?:on\s+)?(?:the\s+)?(\d+)\s*(m\w*|h\w*)\s*(?:chart|candles?|timeframe|tf)\b/, m => setTf(m[1], m[2]));
    if (tfBad) return { err: tfBad };
    take(/\b(?:paper|demo-only|simulat\w*)\b/, () => { spec.paper = true; });
    take(/\b(?:repeat(?:ing)?|every\s+time|always|keep\s+(?:on\s+)?trading)\b/, () => { spec.repeat = true; });
    take(/\b(?:once|one\s+time|just\s+once)\b/, () => { spec.repeat = false; });
    take(/\b(?:now|immediately|already)\b/, () => { spec.now = true; });
    take(/\bcool\s*-?down\s+(\d+)\s*(s|sec\w*|m|min\w*)\b/, m => { spec.cooldown = Number(m[1]) * (m[2][0] === "m" ? 60 : 1); });
    take(/\bmax(?:imum)?\s+(\d+)\s*(?:times?\s*)?(?:per|a|\/)\s*day\b|\b(\d+)\s*(?:times?\s*)?(?:per|a)\s*day\b/, m => { spec.maxDay = Number(m[1] || m[2]); });
    take(/\bexpires?\s+(?:in\s+)?(\d+(?:\.\d+)?)\s*(m\w*|h\w*|d\w*)\b/, m => { spec.expires = Number(m[1]) * (m[2][0] === "m" ? 60 : m[2][0] === "h" ? 3600 : 86400) * 1000; });
    take(/\buntil\s+(\d{1,2}:\d{2})\b/, m => { const mm = hm(m[1]); const d = new Date(); d.setHours(Math.floor(mm / 60), mm % 60, 0, 0); if (d.getTime() < Date.now()) d.setDate(d.getDate() + 1); spec.untilAt = d.getTime(); });
    take(/\bwithin\s+(\d+)\s*(s\w*|m\w*|h\w*)\b/, m => { spec.within = Number(m[1]) * (m[2][0] === "s" ? 1 : m[2][0] === "m" ? 60 : 3600); });
    t = t.replace(/\bbetween\s+(\S+)\s+and\s+(\S+)/g, "between $1..$2").replace(/\bafter\s+(\d)/g, "after $1");
    let am = null;                                                  // the action word — skip a "buy"/"sell" that belongs to a condition ("cb buy", "signal sell", "sweep reversal buy")
    { let last = null; for (const mm of t.matchAll(/\b(buy|sell|open|enter|place|trade)\b/g)) { const own = /^(?:buy|sell)$/.test(mm[1]) && /\b(?:cb|burnacle|signal|reversal|rejection|breakout|sweep|choch|bos|broken|trend|structure)\s+$/.test(t.slice(0, mm.index)); if (own) { last = last || mm; continue; } am = mm; break; } if (!am) am = last; }
    if (!am) return { err: "Missing the action — end the rule with BUY or SELL, e.g.  … buy rise 5t" };
    let cond = t.slice(0, am.index).replace(/\b(then|when|if|whenever|as soon as)\s*$/g, "").replace(/^\s*(when|if|whenever|as soon as)\b/, "").trim(), act = t.slice(am.index).trim();
    if (!cond) return { err: "Missing the WHEN part — e.g.  when rsi < 15 buy call 5m" };
    for (const part of cond.split(/\s+then\s+/).filter(Boolean)) {
        const step = []; let prev = null;
        for (const raw of part.split(/\s+(?:and|&&|&)\s+/).filter(Boolean)) {
            const r = parseCond(raw, spec.steps.length ? spec.steps[spec.steps.length - 1].slice(-1)[0] : prev); if (r.err) return { err: r.err };
            step.push(r.c); prev = r.c; if (["trend", "score", "signal"].includes(r.c.k)) spec.needAn = true; if (r.c.k === "cb" || (r.c.cs && r.c.cs.some(y => y.k === "cb"))) spec.needCb = true;
            if (["zone", "emab", "near", "swing", "struct", "bos", "choch", "sweep", "dbl"].includes(r.c.k) || (r.c.cs && r.c.cs.some(y => ["zone", "emab", "near", "swing", "struct", "bos", "choch", "sweep", "dbl"].includes(y.k)))) spec.needSt = true;
        }
        if (!step.length) return { err: "empty step" };
        const isEdge = c => c.k === "any" ? c.cs.some(isEdge) : (["price", "rsi", "k"].includes(c.k) && c.edge) || (c.k === "ema" && c.m === "edge") || (c.k === "st" && c.m === "edge") || (c.k === "zone" && c.m !== "in") || (c.k === "near" && c.m === "edge") || ["emab", "swing", "bos", "choch", "sweep", "dbl"].includes(c.k) || (c.k === "cb" && ["sig", "set", "ev"].includes(c.w)) || (c.k === "bb" && c.w === "lvl" && c.m !== "state");
        const ed = step.filter(isEdge);
        if (ed.length > 1) { step.filter(c => !isEdge(c)).length && spec.steps.push(step.filter(c => !isEdge(c))); ed.forEach(c => spec.steps.push([c])); notes.push("Two things that happen at an instant can't be true at the very same moment — I read them as a sequence: first … then …"); }
        else spec.steps.push(step);
    }
    const a = spec.act; let w = act.replace(/^(buy|sell|open|enter|place|trade)\b\s*(?:an?\s+|the\s+)?(buy|sell)?/, " ");
    const vm = act.match(/\b(buy|sell)\b/), verb2 = vm ? vm[1] : "", vd = verb2 === "sell" ? -1 : 1;
    const grab = (re, fn) => { const m = w.match(re); if (m) { w = w.replace(m[0], " "); fn(m); } return m; };
    grab(/\bstake(?:\s+of)?\s*\$?\s*(\d+(?:\.\d+)?)|\$\s*(\d+(?:\.\d+)?)/, m => { a.stake = Number(m[1] || m[2]); });
    grab(/\bpayout(?:\s+(?:of|target|at))?\s*(\d+(?:\.\d+)?)\s*x?|(\d+(?:\.\d+)?)\s*x?\s*(?:duration\s+)?payout/, m => { a.payout = Number(m[1] || m[2]); });
    grab(/\b(?:tp|take\s*-?\s*profit)\s*\$?\s*(\d+(?:\.\d+)?)/, m => { a.tp = Number(m[1]); });
    grab(/\b(?:sl|stop\s*-?\s*loss)\s*\$?\s*(\d+(?:\.\d+)?)/, m => { a.sl = Number(m[1]); });
    grab(/\bbarrier\s*([+-]?\d+(?:\.\d+)?)/, m => { a.barrier = Number(m[1]); });
    grab(/\bstrike\s*([+-]?\d+(?:\.\d+)?)/, m => { a.strike = Number(m[1]); });
    let tm = w.match(/\b(multiplier|multiply|mult|multup|multdown|vanilla|rise|fall|higher|lower|call|put)\b/), type = null, dir = 0;
    if (tm) {
        w = w.replace(tm[0], " "); const k = tm[1];
        type = /^(rise|fall)$/.test(k) ? "RF" : /^(higher|lower)$/.test(k) ? "HL" : /^(call|put|vanilla)$/.test(k) ? "VAN" : "MULT";
        dir = /^(rise|higher|call|multup)$/.test(k) ? 1 : /^(fall|lower|put|multdown)$/.test(k) ? -1 : 0;
        if (dir && dir !== vd && verb2) notes.push(`"${verb2}" and "${k}" disagree — I used ${k.toUpperCase()}.`);
    }
    const ud = w.match(/\b(up|down)\b/); if (ud) { w = w.replace(ud[0], " "); if (!dir) dir = ud[1] === "up" ? 1 : -1; }
    if (!type) { type = K.type; notes.push(`No contract named — using the dock's current one (${KSHORT[type] || type}).`); }
    if (!dir) { dir = vd; if (!verb2) notes.push("No BUY/SELL given — assuming BUY (up)."); }
    a.type = type; a.dir = dir;
    if (type === "MULT") { grab(/\b(?:x|mult(?:iplier)?)\s*(\d+)\b|\b(\d+)\s*x\b/, m => { a.mult = Number(m[1] || m[2]); }); }
    const dm = w.match(DUR_RE);
    if (dm) { a.dur = durOf(dm[1], dm[2]); w = w.replace(dm[0], " "); }
    if (type === "VAN" && (!a.dur || durSecs(a.dur) < 3600)) { if (a.dur) notes.push("Vanilla needs 1 hour or longer — set to 1h."); a.dur = { unit: "h", dv: 1 }; }
    if (noTicks(type) && a.dur?.unit === "t") { const m = unitRange(type, "s"); a.dur = { unit: "s", dv: Math.max(m ? m[0] : 15, a.dur.dv * tickSec()) }; notes.push(`${KSHORT[type]} on ${S.sym || "this market"} has no tick durations — converted to ${a.dur.dv}s.`); }
    if (a.dur && type !== "MULT") { const r = unitRange(type, a.dur.unit); if (r && a.dur.dv < r[0]) { notes.push(`Minimum ${KSHORT[type]} duration is ${r[0]}${a.dur.unit} — raised from ${a.dur.dv}${a.dur.unit}.`); a.dur.dv = r[0]; } else if (r && a.dur.dv > r[1]) { notes.push(`Maximum ${KSHORT[type]} duration is ${r[1]}${a.dur.unit} — lowered.`); a.dur.dv = r[1]; } else if (!r && a.dur.unit !== "t") { notes.push(`${KSHORT[type]} doesn't offer ${UNAME[a.dur.unit].toLowerCase()} here.`); } }
    if (type === "HL" && a.payout == null && a.barrier == null) notes.push("No payout/barrier given — using the dock's Higher/Lower setting.");
    if (a.payout != null && type !== "HL") notes.push(`"payout" only applies to Higher/Lower — ignored for ${KSHORT[type]}.`), delete a.payout;
    if (!spec.sym) { spec.sym = S.sym || "R_100"; notes.push(`No market given — using ${spec.sym} (the one on your chart).`); }
    if (!SYMS.includes(spec.sym)) return { err: `Unknown market ${spec.sym}.` };
    const left = w.replace(/\b(a|an|the|for|duration|expiry|exp|with|and|at|of|contract|option|order|position|trade|ticks?|on)\b/g, " ").replace(/\s+/g, " ").trim();
    if (left) notes.push(`Ignored: "${left}".`);
    if (spec.needCb && !spec.tf) { spec.tf = 60; notes.push("CB reads closed candles — no chart given, so I used the 1m chart (add e.g. \"15m chart\" to change it)."); }
    if (spec.tf && spec.within === 1800) spec.within = Math.max(1800, spec.tf * 12);
    if (spec.tf && a.dur && durSecs(a.dur) < spec.tf) notes.push(`Duration is shorter than one ${tfName(spec.tf)} candle — history tests round it up to 1 candle.`);
    if (spec.needSt && !(STR.zone && STR.hhll && STR.sweep && STR.dbl && STR.bos)) notes.push("Some structure detectors are switched OFF in the STRUCT settings — conditions using them will never fire.");
    if (spec.steps.length > 1) notes.push(`Sequence: ${spec.steps.length} steps in order, each within ${Math.round(spec.within / 60)} min of the last.`);
    return { spec, notes };
}
function parseRules(text) {
    const out = []; String(text || "").split(/\n+|;/).map(x => x.trim()).filter(Boolean).forEach(s => { const r = parseRule(s); out.push({ text: s, ...r }); });
    return out;
}
/* spec → plain English  and  spec → canonical command text */
const NP = { "<=": "drops to", "<": "falls below", ">=": "rises to", ">": "rises above", "=": "touches" }, NS = { "<=": "≤", "<": "<", ">=": "≥", ">": ">", "=": "=" };
const condText = c => ({
    price: () => `price ${c.edge ? NP[c.op] : NS[c.op]} ${c.v}`, rsi: () => `rsi ${c.edge ? NP[c.op].replace("drops to", "crosses below").replace("rises to", "crosses above").replace("falls below", "crosses below").replace("rises above", "crosses above") : NS[c.op]} ${c.v}`,
    k: () => `k ${c.edge ? NP[c.op].replace("drops to", "crosses below").replace("rises to", "crosses above").replace("falls below", "crosses below").replace("rises above", "crosses above") : NS[c.op]} ${c.v}`,
    ema: () => (c.m === "edge" ? (c.dir ? `price crosses ${c.dir > 0 ? "up" : "down"} ema` : "price crosses ema") : `price ${c.dir > 0 ? "above" : "below"} ema`), st: () => (c.m === "edge" ? `st flips ${c.dir > 0 ? "up" : "down"}` : `st ${c.dir > 0 ? "up" : "down"}`),
    trend: () => `trend ${c.dir > 0 ? "up" : "down"}`, score: () => `score ${NS[c.op]} ${c.v}`, signal: () => `signal${c.dir ? (c.dir > 0 ? " buy" : " sell") : ""}`,
    zone: () => `price ${{ enter: "enters", in: "is in", leave: "leaves", bounce: "bounces off", break: "breaks" }[c.m]} ${c.t === "any" ? "supply or demand" : c.t === "S" ? "supply" : "demand"} zone`,
    emab: () => `price bounces${c.dir ? (c.dir > 0 ? " up" : " down") : ""} off ema`, near: () => (c.m === "edge" ? "price touches ema" : "price near ema"),
    swing: () => `${c.lab.toLowerCase()} forms`, struct: () => `structure ${c.dir > 0 ? "bullish" : "bearish"}`, bos: () => `bos${c.dir ? (c.dir > 0 ? " up" : " down") : ""}`, choch: () => `choch${c.dir ? (c.dir > 0 ? " up" : " down") : ""}`,
    sweep: () => `liquidity sweep${c.dir ? (c.dir > 0 ? " lows" : " highs") : ""}`, dbl: () => `double ${c.d > 0 ? "bottom" : "top"} ${c.conf ? "confirmed" : "forms"}`, any: () => c.cs.map(condText).join(" or "),
    cb: () => { const D = c.dir ? (c.dir > 0 ? " buy" : " sell") : "", O = { "<=": "<=", "<": "<", ">=": ">=", ">": ">", "=": "=" }; return c.w === "sig" ? `cb${D || " signal"}` : c.w === "set" ? `cb ${CB_SET[c.set]}${D}` : c.w === "ev" ? `cb ${{ SWEEP: "sweep", BOX_BREAKOUT: "box broken", BOS: "bos", CHOCH: "choch", ZONE_BROKEN: "zone broken" }[c.ev]}${c.dir ? (c.dir > 0 ? " up" : " down") : ""}` : c.w === "trend" ? `cb trend ${c.dir > 0 ? "up" : "down"}` : c.w === "reg" ? `cb ${{ TRENDING: "trending", MEAN_REVERTING: "mean reverting", UNCLEAR: "unclear" }[c.v]}` : c.w === "vol" ? `cb ${c.v.toLowerCase()}` : `cb ${c.w} ${O[c.op]} ${c.v}`; },
    bb: () => { const LV = { u: "upper", l: "lower", m: "middle" }[c.lv]; return c.w === "lvl" ? (c.m === "touch" ? `price touches the ${LV} band` : c.m === "edge" ? `price crosses ${c.dir > 0 ? "above " : c.dir < 0 ? "below " : ""}the ${LV} band` : `price ${c.dir > 0 ? "above" : "below"} the ${LV} band`) : c.w === "sq" ? `bb ${c.dir < 0 ? "squeeze" : "expansion"}` : `bb ${c.w === "bw" ? "width" : "%b"} ${c.op} ${c.v}`; },
    time: () => `between ${String(Math.floor(c.a / 60)).padStart(2, "0")}:${String(c.a % 60).padStart(2, "0")} and ${String(Math.floor(c.b / 60) % 24).padStart(2, "0")}:${String(c.b % 60).padStart(2, "0")}`
}[c.k]());
const rdurText = d => (d ? `${d.dv}${d.unit}` : "");
function specToText(sp) {
    const a = sp.act, tw = { RF: a.dir > 0 ? "rise" : "fall", HL: a.dir > 0 ? "higher" : "lower", VAN: a.dir > 0 ? "call" : "put", MULT: a.dir > 0 ? "multiplier up" : "multiplier down" }[a.type];
    const parts = [`when ${sp.steps.map(st => st.map(condText).join(" and ")).join(" then ")}`, `${a.dir > 0 ? "buy" : "sell"} ${tw}`];
    if (a.type === "MULT" && a.mult) parts.push(`x${a.mult}`);
    if (a.payout != null) parts.push(`payout ${a.payout}x`); if (a.barrier != null) parts.push(`barrier ${a.barrier}`); if (a.strike != null) parts.push(`strike ${a.strike}`);
    if (a.dur) parts.push(rdurText(a.dur)); if (a.tp != null) parts.push(`tp ${a.tp}`); if (a.sl != null) parts.push(`sl ${a.sl}`); if (a.stake != null) parts.push(`stake ${a.stake}`);
    if (sp.repeat) parts.push("repeat"); if (sp.maxDay) parts.push(`max ${sp.maxDay} per day`); if (sp.paper) parts.push("paper");
    if (sp.tf) parts.push(`${tfName(sp.tf)} chart`); parts.push(`on ${sp.sym}`); return parts.join(" ");
}
function explainSpec(sp) {
    const a = sp.act, side = { RF: a.dir > 0 ? "RISE" : "FALL", HL: a.dir > 0 ? "HIGHER" : "LOWER", VAN: a.dir > 0 ? "CALL (vanilla)" : "PUT (vanilla)", MULT: a.dir > 0 ? "MULTIPLIER UP" : "MULTIPLIER DOWN" }[a.type];
    const when = sp.steps.map(st => st.map(condText).join(" AND ")).join("  →THEN→  ");
    const opts = [a.dur ? `for ${rdurText(a.dur)}` : "", a.payout != null ? `payout target ${a.payout}×` : "", a.barrier != null ? `barrier ${a.barrier}` : "", a.strike != null ? `strike ${a.strike}` : "", a.mult ? `×${a.mult}` : "",
        a.tp != null ? `take-profit $${a.tp}` : "", a.sl != null ? `stop-loss $${a.sl}` : "", a.stake != null ? `stake $${a.stake}` : "stake from the dock"].filter(Boolean).join(", ");
    return `WHEN ${when} → BUY ${side}${opts ? ` (${opts})` : ""} · on ${sp.sym}${sp.tf ? ` (${tfName(sp.tf)} candles)` : ""} · ${sp.repeat ? `repeats (cool-down ${sp.cooldown}s${sp.maxDay ? `, max ${sp.maxDay}/day` : ""})` : "fires once"}${sp.paper ? " · forced PAPER" : ""}${sp.expires ? ` · expires in ${Math.round(sp.expires / 60000)} min` : ""}${sp.untilAt ? ` · until ${hhmm(sp.untilAt)}` : ""}`;
}

/* ---------- evaluation (the same code runs live and on history) ---------- */
const minOfDay = e => { const d = new Date(e * 1000); return d.getHours() * 60 + d.getMinutes(); };
function cmpNum(c, v, pv) {
    if (!c.edge) { switch (c.op) { case "<": return v < c.v; case "<=": return v <= c.v; case ">": return v > c.v; case ">=": return v >= c.v; default: return Math.abs(v - c.v) < 1e-9; } }
    switch (c.op) { case "<=": return pv > c.v && v <= c.v; case "<": return pv >= c.v && v < c.v; case ">=": return pv < c.v && v >= c.v; case ">": return pv <= c.v && v > c.v; default: return pv !== v && (pv - c.v) * (v - c.v) <= 0; }
}
function evalCond(c, x, an) {
    switch (c.k) {
        case "price": return cmpNum(c, x.q, x.pq);
        case "rsi": return cmpNum(c, x.rsi, x.prsi);
        case "k": return cmpNum(c, x.k, x.pk);
        case "ema": return c.m === "edge" ? (!c.dir ? (x.pq <= x.pema && x.q > x.ema) || (x.pq >= x.pema && x.q < x.ema) : c.dir > 0 ? x.pq <= x.pema && x.q > x.ema : x.pq >= x.pema && x.q < x.ema) : (c.dir > 0 ? x.q > x.ema : x.q < x.ema);
        case "st": return c.m === "edge" ? x.psdir !== x.sdir && x.sdir === c.dir : x.sdir === c.dir;
        case "trend": return Boolean(an && an.f5) && (c.dir > 0 ? an.f5.z >= SG.z5Min : an.f5.z <= -SG.z5Min);
        case "score": return Boolean(an) && cmpNum({ op: c.op, v: c.v }, an.score, 0);
        case "signal": return Boolean(an && an.ok) && (!c.dir || an.dir === c.dir);
        case "zone": { if (!STR.zone) return false; const s = x.sx || {}, ty = c.t === "any" ? 0 : c.t === "D" ? 1 : -1, hit = z => z && (!ty || z === ty);
            return c.m === "in" ? hit(s.zin) : c.m === "enter" ? hit(s.zE) : c.m === "leave" ? hit(s.zL) : c.m === "bounce" ? hit(s.zB) : hit(s.zK && -s.zK); }
        case "emab": return Boolean(x.sx && x.sx.eb) && (!c.dir || x.sx.eb === c.dir);
        case "near": return c.m === "state" ? Boolean(x.sx && x.sx.near) : Boolean(x.sx && x.sx.near && !(x.psx && x.psx.near));
        case "swing": return STR.hhll && Boolean(x.sx && x.sx[c.lab.toLowerCase()]);
        case "struct": return STR.bos && Boolean(x.sx) && x.sx.tr === c.dir;
        case "bos": return STR.bos && Boolean(x.sx && x.sx.bos) && (!c.dir || x.sx.bos === c.dir);
        case "choch": return STR.bos && Boolean(x.sx && x.sx.choch) && (!c.dir || x.sx.choch === c.dir);
        case "sweep": return STR.sweep && Boolean(x.sx && x.sx.sw) && (!c.dir || x.sx.sw === c.dir);
        case "dbl": return STR.dbl && Boolean(x.sx) && (c.conf ? x.sx.dblc === c.d : x.sx.dbl === c.d);
        case "bb": { if (!x.bv) return false;
            if (c.w === "sq") return c.dir < 0 ? x.bwr <= 0.2 : x.bwr >= 0.8;
            if (c.w === "bw") return cmpNum({ op: c.op, v: c.v }, x.bw, 0);
            if (c.w === "bp") return cmpNum({ op: c.op, v: c.v }, x.bp, 0);
            const lv = x["b" + c.lv], plv = x["pb" + c.lv];
            if (c.m === "state") return c.dir > 0 ? x.q > lv : x.q < lv;
            if (c.m === "touch") return c.lv === "u" ? x.pq < plv && x.q >= lv : x.pq > plv && x.q <= lv;
            return c.dir > 0 ? x.pq <= plv && x.q > lv : c.dir < 0 ? x.pq >= plv && x.q < lv : (x.pq <= plv && x.q > lv) || (x.pq >= plv && x.q < lv); }
        case "cb": { const b = x.cb; if (!b) return false; const d = c.dir;
            switch (c.w) {
                case "sig": return Boolean(b.sg) && (!d || b.sg.dir === d);
                case "set": return Boolean(b.sg) && b.sg.setup === c.set && (!d || b.sg.dir === d);
                case "ev": return b.ev.some(e => e.t === c.ev && (!d || e.d === d));
                case "trend": return b.tr === c.dir; case "reg": return b.rg === c.v; case "vol": return b.vs === c.v;
                case "score": return Boolean(b.sg) && cmpNum({ op: c.op, v: c.v }, b.sg.score, 0);
                case "rr": return Boolean(b.sg) && cmpNum({ op: c.op, v: c.v }, b.sg.rr, 0);
                default: return false;
            } }
        case "any": return c.cs.some(y => evalCond(y, x, an));
        case "time": { const m = minOfDay(x.e); return c.a <= c.b ? m >= c.a && m < c.b : m >= c.a || m < c.b; }
        default: return false;
    }
}
const ctxAt = (T, i) => { const t = T[i], p = T[i - 1]; return { q: t.q, pq: p.q, ema: t.m, pema: p.m, rsi: t.rsi, prsi: p.rsi, k: t.k, pk: p.k, sdir: t.sdir, psdir: p.sdir, e: t.e, sx: t.sx, psx: p.sx, cb: p.cbx || null, bv: t.bv && p.bv, bu: t.bu, bm: t.bm, bl: t.bl, pbu: p.bu, pbm: p.bm, pbl: p.bl, bw: t.bw, bp: t.bp, bwr: t.bwr }; };
function stepRule(spec, rs, x, an, tms) {
    const steps = spec.steps;
    if (rs.i > 0 && tms - rs.t0 > spec.within * 1000) rs.i = 0;
    const truth = steps[rs.i || 0].every(c => evalCond(c, x, an));
    if (!rs.i) {
        if (rs.was === undefined) rs.was = spec.now ? false : truth;
        const edge = truth && !rs.was; rs.was = truth;
        if (!edge) return false;
        if (steps.length === 1) return true;
        rs.i = 1; rs.t0 = tms; return false;
    }
    if (!truth) return false;
    if (++rs.i >= steps.length) { rs.i = 0; rs.was = false; return true; }
    return false;
}
/* ---------- live watching ---------- */
const ruleLive = () => RULES.some(r => r.on);
function ruleStatus(r) { return r.status && !r.on ? r.status : !r.on ? "OFF" : r.pend ? "WAITING FOR FREE SLOT" : r.spec.steps.length > 1 ? `STEP ${(r.rs.i || 0) + 1} / ${r.spec.steps.length}` : "WATCHING"; }
function tfAn(B, tf) { const n = Date.now(); if (B.anAt && n - B.anAt < 3000) return B.an; B.anAt = n; if (SG.req.cb) cbSync(B); B.zz = findZones(B); B.an = B.length >= 70 ? analyze(B.slice(-900), B.zz, tf) : null; return B.an; }
function rulesEval(sym, T, an) {
    const now = Date.now();
    for (const r of RULES) {
        if (!r.on || r.spec.sym !== sym) continue;
        const sp = r.spec;
        if ((sp.expires && now > r.created + sp.expires) || (sp.untilAt && now > sp.untilAt)) { r.on = false; r.status = "EXPIRED"; log(`Rule ${r.name} expired.`, "info"); rulesSave(); renderRules(); continue; }
        let TT = T, aa = an;
        if (sp.tf) { TT = tfGet(sym, sp.tf); if (!TT) continue; aa = sp.needAn ? tfAn(TT, sp.tf) : null; }
        if (!TT || TT.length < 3) continue;
        if (sp.needSt) structSync(TT);
        if (sp.needCb) cbSync(TT);
        const x = ctxAt(TT, TT.length - 1);
        if (!stepRule(sp, r.rs, x, aa, now)) continue;
        const day = dayKey(); if (r.rs.day !== day) { r.rs.day = day; r.rs.dn = 0; }
        if (sp.maxDay && r.rs.dn >= sp.maxDay) continue;
        if (now - (r.rs.last || 0) < sp.cooldown * 1000) continue;
        log(`RULE ${r.name} triggered · ${condText(sp.steps[sp.steps.length - 1][0])}`, "trade"); r.pend = now; r.rs.dn = (r.rs.dn || 0) + 1;
    }
    rulePump();
}
function ruleTickOther(t) {
    const w = RW[t.symbol]; if (!w || !w.ready) return;
    const q = Number(t.quote), e = Number(t.epoch); if (!Number.isFinite(q) || !Number.isFinite(e)) return;
    const last = w.T[w.T.length - 1]; if (last && e <= last.e) return;
    w.T.push({ q, e }); calcInd(w.T, w.T.length - 1); if (w.T.length > 1500) w.T.shift(); tfTick(t.symbol, q, e);
    for (const p of [...S.paps]) if (p.sym === t.symbol) paperOne(p, q, e);
    let an = null;
    if (RULES.some(r => r.on && r.spec.sym === t.symbol && r.spec.needAn)) { if (P.zOn && ++w.zN % 5 === 1) w.Z = findZones(w.T); an = analyze(w.T.slice(-900), w.Z, 0); }
    rulesEval(t.symbol, w.T, an);
}
function rulePump() {
    if (RL.firing) return;
    for (const r of RULES) {
        if (!r.pend) continue;
        if (Date.now() - r.pend > 60000) { r.pend = 0; log(`Rule ${r.name} missed — the bot stayed busy for 60 s.`, "warn"); notify(`Rule ${r.name} missed`, "Bot was busy with another trade."); continue; }
        if (!ready() || (r.spec.sym === S.sym ? atCap() : inTrade()) || S.busy || S.switching) continue;
        ruleFire(r); break;
    }
}
function applyAct(a) {
    K.type = a.type;
    if (a.dur) { K.unit = a.dur.unit; K.dv = a.dur.dv; }
    if (a.type === "HL") { if (a.payout != null) K.hl = { ...K.hl, mode: "payout", target: a.payout }; else if (a.barrier != null) K.hl = { ...K.hl, mode: "manual", barrier: Math.abs(a.barrier) }; }
    if (a.type === "VAN") K.van = { ...K.van, strike: a.strike != null ? a.strike : K.van.strike };
    if (a.type === "MULT") { if (a.mult) K.mult = a.mult; if (a.tp != null) K.tp = a.tp; if (a.sl != null) K.sl = a.sl; }
    if (a.stake != null) S.stake = Math.max(0.35, round2(a.stake));
}
async function ruleFire(r) {
    if (RL.firing) return; RL.firing = true; const a = r.spec.act;
    let keep = null, ok = false, why = "";
    try {
        if (!ready()) throw new Error("not connected");
        if (r.spec.sym !== S.sym && !(await useMarket(r.spec.sym))) throw new Error(`could not switch to ${r.spec.sym}`);
        keep = { K: JSON.parse(JSON.stringify(K)), stake: S.stake, exec: S.exec };
        applyAct(a); if (r.spec.paper) S.exec = "PAPER";
        ok = await execute(a.dir > 0 ? "RISE" : "FALL", "rule", { score: 0, trig: [], rule: r });
        if (!ok) why = "execution refused (see log)";
    } catch (e) { why = e.message; }
    finally { if (keep) { Object.assign(K, keep.K); S.stake = keep.stake; S.exec = keep.exec; renderDock(); ui(); armSoon(200); } RL.firing = false; r.pend = 0; }
    r.stats = r.stats || { fires: 0, errs: 0 };
    if (ok) {
        r.stats.fires++; r.rs.last = Date.now(); r.stats.errs = 0;
        notify(`Rule ${r.name} fired`, explainSpec(r.spec).slice(0, 120)); toast(`Rule ${r.name} fired`, 2500, "ok");
        if (!r.spec.repeat) { r.on = false; r.status = "DONE"; }
    } else {
        r.stats.errs++; log(`Rule ${r.name} could not trade → ${why}`, "error");
        if (r.stats.errs >= 3) { r.on = false; r.status = "ERROR"; notify(`Rule ${r.name} stopped`, why); }
    }
    rulesSave(); renderRules(); rulesSync();
}
async function rulesSync() {
    if (!ready() || RL.syncing) return; RL.syncing = true;
    try {
        if (RL.ws !== S.ws) { RL.ws = S.ws; Object.values(RW).forEach(w => { w.id = null; w.ready = false; }); }
        RULES.forEach(r => { if (r.on && r.spec.tf) tfLoad(r.spec.sym, r.spec.tf); });
        const need = new Set([...RULES.filter(r => r.on && r.spec.sym !== S.sym).map(r => r.spec.sym), ...[...S.cons, ...S.paps].map(t => t.sym).filter(x => x && x !== S.sym)]);
        for (const s of Object.keys(RW)) if (!need.has(s)) { const w = RW[s]; delete RW[s]; if (w.id && w.id !== "x") forget(w.id); }
        for (const s of need) {
            const w = RW[s] || (RW[s] = { T: [], Z: [], zN: 0, id: null, ready: false });
            if (!w.ready) { const H = await fetchHistory(s, 2, 500); buildInd(H); w.T = H; w.ready = true; for (const p of [...S.paps]) if (p.sym === s) for (const t of H) paperOne(p, t.q, t.e); }
            if (!w.id) { const r = await sendWS({ ticks: s, subscribe: 1 }, { timeout: 7000, type: `rule ticks ${s}` }); w.id = r?.subscription?.id || "x"; }
        }
    } catch (e) { log(`Rules: watch stream failed → ${e.message}`, "warn"); } finally { RL.syncing = false; }
}
function ruleAdd(spec, text) {
    const r = { id: Date.now() + Math.random(), name: `R${++RL.n}`, text, spec, on: false, created: Date.now(), stats: { fires: 0, errs: 0 }, status: "", rs: {}, pend: 0 };
    RULES.push(r); return r;
}
function ruleArm(r, on) {
    if (on) {
        if (S.exec === "LIVE" && S.acctType === "real" && !confirm(`Arm rule ${r.name} with LIVE execution on a REAL account? It will place real trades without asking.`)) return renderRules();
        r.on = true; r.status = ""; r.rs = {}; r.pend = 0; r.created = Date.now();
        log(`Rule ${r.name} armed · ${explainSpec(r.spec)}`, "trade"); wakeSync(); rulesSync();
    } else { r.on = false; r.pend = 0; r.status = r.status === "DONE" ? "DONE" : ""; log(`Rule ${r.name} disarmed.`, "info"); }
    rulesSave(); renderRules(); watchRender();
}
function ruleDel(r) { const i = RULES.indexOf(r); if (i >= 0) RULES.splice(i, 1); rulesSave(); renderRules(); watchRender(); rulesSync(); }
function ruleStats(r) {
    const rs = JR.filter(x => x.g === `rule:${r.name}` && x.x !== "S"), w = rs.filter(x => x.w).length, pl = rs.reduce((s, x) => s + x.p, 0);
    return { n: rs.length, w, l: rs.length - w, pl: round2(pl) };
}


/* ================================================================
   TESTER — history · paper · live, insights + suggestions, and the scenario scan
   One simulator for every contract family (Rise/Fall, Higher/Lower, Vanilla, Multiplier) with lag, slippage and missed fills.
================================================================ */
const HC = {};                                                                          // history cache (last few markets only)
const tickSecOf = sym => (/^1HZ/.test(sym || "") ? 1 : 2);
const phi = x => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
const invPhi = p => { let lo = -7, hi = 7; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (Phi(m) < p) lo = m; else hi = m; } return (lo + hi) / 2; };
async function fetchLong(sym, want) {
    let all = [], end = "latest";
    for (let p = 0; p < Math.ceil(want / 5000); p++) {
        const r = await sendWS({ ticks_history: sym, count: 5000, end, style: "ticks" }, { timeout: 25000, type: `history ${sym}` });
        const pr = r.history?.prices || [], tm = r.history?.times || [], arr = pr.map((x, k) => ({ q: Number(x), e: Number(tm[k]) })).filter(x => Number.isFinite(x.q) && Number.isFinite(x.e));
        if (!arr.length) break; all = arr.concat(all); end = arr[0].e - 1;
    }
    all.sort((a, b) => a.e - b.e); const out = []; for (const t of all) if (!out.length || t.e > out[out.length - 1].e) out.push(t);
    return out;
}
async function histFor(sym, want) {
    const c = HC[sym]; if (c && c.n >= want && Date.now() - c.at < 600000) return c.T;
    const T = await fetchLong(sym, want); buildInd(T);
    const keys = Object.keys(HC); if (keys.length >= 3) delete HC[keys[0]];
    HC[sym] = { T, n: want, at: Date.now() }; return T;
}
const HT = {};
async function histTF(sym, tf, depth) {
    const key = `${sym}|${tf}`, c = HT[key]; if (c && Date.now() - c.at < 600000) return c.T;
    const T = await candlesFor(sym, tf, depth > 15000 ? 4000 : 2500); const ks = Object.keys(HT); if (ks.length >= 3) delete HT[ks[0]]; HT[key] = { T, at: Date.now() }; return T;
}
async function anSeries(T, tick) {
    const an = new Array(T.length).fill(null); let Z = [];
    for (let i = 130; i < T.length; i++) {
        if (P.zOn && i % 5 === 1) Z = findZones(T.slice(Math.max(0, i - 1500), i + 1));
        an[i] = analyze(T.slice(Math.max(0, i - 899), i + 1), Z, T.tfs || 0);
        if (i % 300 === 0) { await sleep(0); tick?.(i / T.length); }
    }
    return an;
}
const ticksOf = (d, tsec) => (d.unit === "t" ? d.dv : Math.max(1, Math.round(durSecs({ unit: d.unit, dv: d.dv }) / tsec)));
function simTrade(T, j, act, tsec) {
    const q0 = T[j].q, dir = act.dir, N = T.length, a0 = Math.max(1, j - 300);
    let s1 = 0, s2 = 0, c = 0; for (let i = a0 + 1; i <= j; i++) { const d = T[i].q - T[i - 1].q; s1 += d; s2 += d * d; c++; }
    const mu = s1 / Math.max(1, c), sig = Math.sqrt(Math.max(1e-12, s2 / Math.max(1, c) - mu * mu)), dd = act.dur || { unit: K.unit, dv: K.dv }, fS = 1 - Math.random() * 0.03;
    if (act.type === "MULT") {
        const mult = act.mult || K.mult, sl = act.sl != null ? act.sl : K.sl, tp = act.tp != null ? act.tp : K.tp, hold = act.dur ? ticksOf(dd, tsec) : 300;
        for (let k = 1; k <= hold; k++) {
            const idx = j + k; if (idx >= N) return null;
            const pr = mult * dir * (T[idx].q - q0) / q0;
            if (pr <= -1) return { p: -1, end: idx }; if (sl > 0 && pr <= -sl) return { p: -sl, end: idx }; if (tp > 0 && pr >= tp) return { p: tp, end: idx };
            if (k === hold) return { p: Math.max(pr, -1), end: idx };
        }
        return null;
    }
    const n = ticksOf(dd, tsec), idx = j + n; if (idx >= N) return null;
    const qT = T[idx].q, s = sig * Math.sqrt(n);
    if (act.type === "RF") return { p: dir * (qT - q0) > 0 ? (LABC.ratio - 1) * fS : -1, end: idx };
    if (act.type === "HL") {
        const po = act.payout != null ? act.payout : act.barrier == null && K.hl.mode === "payout" ? K.hl.target : null; let b, pay;
        if (po != null) { const P = clamp(0.95 / po, 0.03, 0.5); b = invPhi(1 - P) * s; pay = po; } else { b = Math.abs(act.barrier != null ? act.barrier : K.hl.barrier); pay = Math.min(15, 0.95 / clamp(Phi(-b / s), 0.02, 0.97)); }
        const win = dir > 0 ? qT > q0 + b : qT < q0 - b; return { p: win ? (pay - 1) * fS : -1, end: idx };
    }
    const strike = act.strikeS != null ? dir * act.strikeS * s : num(act.strike, 0), d = (dir > 0 ? -strike : strike) / s, C = s * (phi(d) + d * Phi(d)), ppp = 1 / Math.max(1e-9, C * 1.06);
    return { p: ppp * Math.max(0, dir * (qT - (q0 + strike))) - 1, end: idx };
}
/* replay rules over history; every fired signal becomes a lagged simulated trade */
function btRun(specs, sym, T, an) {
    if (specs.some(s => s.needSt)) structSync(T);
    if (specs.some(s => s.needCb)) cbSync(T);
    const N = T.length, tsec = T.tfs || tickSecOf(sym), rs = specs.map(() => ({})), busy = specs.map(() => 0), trades = [], cd = Math.ceil(Math.max(0, SG.cooldown) / tsec);
    for (let i = 130; i < N - 1; i++) {
        const x = ctxAt(T, i), a = an ? an[i] : null;
        for (let s = 0; s < specs.length; s++) {
            const sp = specs[s]; if (!stepRule(sp, rs[s], x, a, T[i].e * 1000) || i < busy[s]) continue;
            const lag = labLag(); let j = i + 1; while (j < N && T[j].e * 1000 < T[i].e * 1000 + lag) j++;
            if (j >= N || Math.random() * 100 < LABC.miss) continue;
            const r = simTrade(T, j, sp.act, tsec); if (!r) continue;
            busy[s] = r.end + 1 + cd; trades.push({ i, j, e: T[i].e, dir: sp.act.dir, p: r.p, sym, s });
        }
    }
    return trades;
}
const NULLM = -0.05;
function statsOf(tr) {
    const n = tr.length; if (!n) return { n: 0, w: 0, wr: 0, mean: 0, se: 1, lo: -1, net: 0, dd: 0, streak: 0, pf: 0, avgW: 0, avgL: 0, eq: [0], p: 1 };
    let w = 0, s = 0, ss = 0, eq = 0, peak = 0, dd = 0, streak = 0, cur = 0, gw = 0, gl = 0; const eqs = [0];
    for (const t of tr) {
        if (t.p > 0) { w++; gw += t.p; cur = 0; } else if (t.p < 0) { gl -= t.p; if (++cur > streak) streak = cur; } else cur = 0;
        s += t.p; ss += t.p * t.p; eq += t.p; eqs.push(eq); if (eq > peak) peak = eq; if (peak - eq > dd) dd = peak - eq;
    }
    const mean = s / n, v = n > 1 ? Math.max(0, (ss / n - mean * mean) * n / (n - 1)) : 1, se = Math.max(0.02, Math.sqrt(v / n));
    return { n, w, wr: w / n, mean, se, lo: mean - LABC.z * se, net: s, dd, streak, pf: gl ? gw / gl : gw ? 99 : 0, avgW: w ? gw / w : 0, avgL: n - w ? gl / (n - w) : 0, eq: eqs, p: 1 - Phi((mean - NULLM) / se) };
}
/* what the market looked like when each trade fired */
function featOf(T, i, dir) {
    const t = T[i], sl20 = T.slice(Math.max(0, i - 19), i + 1), sl130 = T.slice(Math.max(0, i - 129), i + 1);
    const vol = std(deltas(sl20)) / (std(deltas(sl130)) || 1), fz = frameStats(T.slice(Math.max(0, i - 900), i + 1), 300);
    return { hour: new Date(t.e * 1000).getHours(), vol: vol < 0.8 ? "calm" : vol > 1.3 ? "hot" : "normal", trend: !fz ? "?" : Math.sign(fz.z) === dir ? "with trend" : "against trend", rsi: t.rsi < 30 ? "RSI <30" : t.rsi < 45 ? "RSI 30–45" : t.rsi < 55 ? "RSI 45–55" : t.rsi < 70 ? "RSI 55–70" : "RSI >70", ema: dir * (t.q - t.m) > 0 ? "above/below EMA (with)" : "against EMA side", st: t.sdir === dir ? "ST agrees" : "ST disagrees", side: dir > 0 ? "up trades" : "down trades" };
}
function insightsOf(trades) {
    const out = [], st = statsOf(trades); if (trades.length < 12) return { bullets: ["Too few trades for reliable insights — use more history or a looser rule."], st };
    const dims = ["hour", "vol", "trend", "rsi", "ema", "st", "side", "sym"];
    for (const d of dims) {
        const g = new Map(); trades.forEach(t => { const k = d === "sym" ? t.sym : t.f?.[d]; if (k === undefined) return; (g.get(k) || g.set(k, []).get(k)).push(t); });
        if (g.size < 2) continue;
        for (const [k, rs] of g) {
            if (rs.length < 8) continue; const a = statsOf(rs), diff = a.mean - st.mean;
            if (Math.abs(diff) > 0.12) out.push({ score: Math.abs(diff) * Math.sqrt(rs.length), bad: diff < 0, txt: `${d === "hour" ? `${String(k).padStart(2, "0")}:00 hour` : k}: ROI ${(a.mean * 100).toFixed(0)}% over ${rs.length} trades (overall ${(st.mean * 100).toFixed(0)}%)` });
        }
    }
    out.sort((a, b) => b.score - a.score);
    const after = [0, 0], base = [0, 0]; trades.forEach((t, i) => { base[t.p < 0 ? 1 : 0]++; if (i && trades[i - 1].p < 0) after[t.p < 0 ? 1 : 0]++; });
    const bullets = out.slice(0, 7).map(o => `${o.bad ? "⚠ Loses" : "✓ Works"} — ${o.txt}`);
    if (after[0] + after[1] >= 10) bullets.push(`After a loss the next trade loses ${Math.round(after[1] / (after[0] + after[1]) * 100)}% of the time (overall ${Math.round(base[1] / trades.length * 100)}%).`);
    bullets.push(`Longest losing streak: ${st.streak} · biggest drawdown: ${st.dd.toFixed(1)} stakes.`);
    return { bullets, st };
}
function variantsOf(specs) {
    const out = [], clone = x => JSON.parse(JSON.stringify(x));
    const add = (label, fn) => { const c = clone(specs); c.forEach(fn); out.push({ label, specs: c }); };
    const cond = (label, mk) => add(label, sp => { sp.steps[sp.steps.length - 1].push(mk(sp.act.dir)); if (["trend", "score", "signal"].includes(sp.steps[sp.steps.length - 1].slice(-1)[0].k)) sp.needAn = true; });
    cond("only WITH the trend", d => ({ k: "trend", dir: d })); cond("only when price is on the trade's side of the EMA", d => ({ k: "ema", m: "state", dir: d }));
    cond("only when Supertrend agrees", d => ({ k: "st", m: "state", dir: d })); cond("not already overbought/oversold (RSI)", d => (d > 0 ? { k: "rsi", op: "<", edge: false, v: 65 } : { k: "rsi", op: ">", edge: false, v: 35 }));
    cond("only when the bot's score ≥ 55", () => ({ k: "score", op: ">=", v: 55 })); cond("only when the bot's score ≥ 70", () => ({ k: "score", op: ">=", v: 70 }));
    const dur = (f, l) => add(l, sp => { const d = sp.act.dur || { unit: K.unit, dv: K.dv }; sp.act.dur = { unit: d.unit, dv: Math.max(1, Math.round(d.dv * f)) }; });
    dur(2, "twice the duration"); dur(0.5, "half the duration");
    if (specs.some(s => s.act.type === "HL")) { add("payout target ×0.8", sp => { if (sp.act.payout) sp.act.payout = round2(sp.act.payout * 0.8); }); add("payout target ×1.3", sp => { if (sp.act.payout) sp.act.payout = round2(sp.act.payout * 1.3); }); }
    if (specs.some(s => s.act.type === "MULT")) { add("take-profit ×2", sp => { if (sp.act.tp) sp.act.tp = round2(sp.act.tp * 2); }); add("stop-loss ×0.6", sp => { if (sp.act.sl) sp.act.sl = round2(sp.act.sl * 0.6); }); }
    return out;
}
/* ---------- the tester ---------- */
const TS = { run: false, prog: "", res: null, stop: false };
async function testRun(text, allMarkets, depth) {
    if (TS.run) return; if (!ready()) return void toast("Connect first.", 2000, "bad");
    const ps = parseRules(text); if (!ps.length) return void toast("Type a rule first.", 2000, "bad");
    const bad = ps.find(p => p.err); if (bad) return void toast(bad.err.slice(0, 120), 4000, "bad");
    TS.run = true; TS.stop = false; TS.res = null; renderTest();
    try {
        const specs = ps.map(p => p.spec), syms = allMarkets ? SYMS.slice() : [...new Set(specs.map(s => s.sym))], trades = [], per = {}; let base = null, anRef = null, TT = null, k = 0;
        for (const sym of syms) {
            if (TS.stop) break;
            TS.prog = `loading ${sym} (${++k}/${syms.length})…`; renderTest();
            const tfs = [...new Set(specs.map(sp => sp.tf || 0))];
            for (const tf of tfs) {
                const T = tf ? await histTF(sym, tf, depth) : await histFor(sym, depth), gs = specs.map(sp => (allMarkets ? { ...sp, sym } : sp)).filter(sp => sp.sym === sym && (sp.tf || 0) === tf);
                if (!gs.length) continue;
                TS.prog = `analysing ${sym}${tf ? " " + tfName(tf) : ""}…`; renderTest();
                const an = await anSeries(T), tr = btRun(gs, sym, T, an);
                tr.forEach(t => { t.f = featOf(T, t.i, t.dir); }); trades.push(...tr); per[sym] = statsOf([...(per[sym]?.tr || []), ...tr]); per[sym].tr = tr;
                if (syms.length === 1 && tfs.length === 1) { base = gs; anRef = an; TT = T; }
            }
        }
        trades.sort((a, b) => a.e - b.e);
        const res = { text, specs, trades, st: statsOf(trades), per, ins: insightsOf(trades), sugg: [], depth, at: Date.now(), syms, ticks: syms.length === 1 && TT ? TT.length : 0 };
        if (base && trades.length >= 15) {
            TS.prog = "looking for improvements…"; renderTest();
            const tsec = tickSecOf(syms[0]), cand = [];
            for (const v of variantsOf(base)) { const tr = btRun(v.specs, syms[0], TT, anRef), a = statsOf(tr); if (a.n >= Math.max(12, res.st.n * 0.4) && a.mean - res.st.mean >= 0.02 && a.lo > res.st.lo) cand.push({ ...v, st: a }); }
            cand.sort((a, b) => b.st.lo - a.st.lo); res.sugg = cand.slice(0, 4).map(c => ({ label: c.label, st: c.st, text: c.specs.map(specToText).join("\n") }));
        }
        TS.res = res; log(`Test done · ${res.st.n} trades · win ${Math.round(res.st.wr * 100)}% · ROI ${(res.st.mean * 100).toFixed(1)}%`, "trade");
    } catch (e) { toast(`Test failed: ${e.message}`, 4000, "bad"); log(`Test failed → ${e.message}`, "error"); }
    finally { TS.run = false; TS.prog = ""; renderTest(); }
}
/* ---------- scenario scan: best entry idea × best contract setup, on every market ---------- */
const FAMS = [
    { id: "emaX", name: "EMA cross with the trend", bull: "price crosses up ema and trend up", bear: "price crosses down ema and trend down" },
    { id: "emaR", name: "EMA cross (any)", bull: "price crosses up ema", bear: "price crosses down ema" },
    { id: "rsi20", name: "RSI extremes 20 / 80 (fade)", bull: "rsi crosses below 20", bear: "rsi crosses above 80" },
    { id: "rsi30", name: "RSI 30 / 70 (fade)", bull: "rsi crosses below 30", bear: "rsi crosses above 70" },
    { id: "stF", name: "Supertrend flip", bull: "st flips up", bear: "st flips down" },
    { id: "kT", name: "StochRSI leaves the extreme", bull: "k crosses above 20", bear: "k crosses below 80" },
    { id: "dual", name: "EMA cross + Supertrend", bull: "price crosses up ema and st up", bear: "price crosses down ema and st down" },
    { id: "sig", name: "The bot's own signal", bull: "signal buy", bear: "signal sell" },
    { id: "zB", name: "Supply / demand zone bounce", bull: "price bounces off demand zone", bear: "price bounces off supply zone" },
    { id: "sw", name: "Liquidity sweep reversal", bull: "liquidity sweep lows", bear: "liquidity sweep highs" },
    { id: "dbl", name: "Double bottom / top confirmed", bull: "double bottom confirmed", bear: "double top confirmed" },
    { id: "ch", name: "Change of character (CHoCH)", bull: "choch up", bear: "choch down" },
    { id: "eb", name: "EMA bounce with the trend", bull: "price bounces up off ema and trend up", bear: "price bounces down off ema and trend down" }
];
const SCN = [
    ...["5t", "10t", "1m", "5m"].map(d => ({ type: "RF", dur: d })),
    ...[2.5, 4].flatMap(p => ["1m", "5m", "15m"].map(d => ({ type: "HL", dur: d, payout: p }))),
    ...[100, 200].flatMap(m => [[0.3, 0.3], [0.3, 0.6], [0.6, 0.6], [0.6, 1.2]].map(([sl, tp]) => ({ type: "MULT", mult: m, sl, tp, dur: "2m" }))),
    { type: "VAN", dur: "1h", strikeS: 0 }, { type: "VAN", dur: "1h", strikeS: 0.5 }
];
const scnLabel = c => c.type === "RF" ? `Rise/Fall ${c.dur}` : c.type === "HL" ? `Higher/Lower ${c.dur} @${c.payout}×` : c.type === "MULT" ? `Multiplier ×${c.mult} tp ${c.tp} / sl ${c.sl}` : `Vanilla ${c.dur} ${c.strikeS ? "OTM" : "ATM"}`;
const famSpecs = FAMS.map(f => [parseRule(`when ${f.bull} buy rise 5t on R_100`).spec, parseRule(`when ${f.bear} sell fall 5t on R_100`).spec]);
const SC = { run: false, res: null, prog: "", stop: false };
function scnAct(c, dir) { const a = { type: c.type, dir }; const m = c.dur && c.dur.match(/^(\d+)([tsmhd])$/); if (m) a.dur = { unit: m[2], dv: Number(m[1]) }; if (c.payout) a.payout = c.payout; if (c.mult) { a.mult = c.mult; a.tp = c.tp; a.sl = c.sl; } if (c.strikeS != null) a.strikeS = c.strikeS; return a; }
async function scanRun(allMarkets, depth) {
    if (SC.run) return; if (!ready()) return void toast("Connect first.", 2000, "bad");
    SC.run = true; SC.stop = false; SC.res = null; renderTest();
    try {
        const syms = allMarkets ? SYMS.slice() : [S.sym], NS_ = FAMS.length * SCN.length, A = { n: new Float64Array(NS_), w: new Float64Array(NS_), s: new Float64Array(NS_), ss: new Float64Array(NS_) }, per = {}, sigs = {};
        let k = 0;
        for (const sym of syms) {
            if (SC.stop) break; SC.prog = `${sym} (${++k}/${syms.length}) · loading`; renderTest();
            const T = await histFor(sym, depth), tsec = tickSecOf(sym); SC.prog = `${sym} (${k}/${syms.length}) · analysing`; renderTest();
            structSync(T); const an = await anSeries(T), cd = Math.ceil(Math.max(0, SG.cooldown) / tsec); per[sym] = { n: new Float64Array(NS_), s: new Float64Array(NS_) };
            { const d = deltas(T.slice(-400)); sigs[sym] = std(d); }
            FAMS.forEach((f, fi) => {
                const rs = [{}, {}], ev = [];
                for (let i = 130; i < T.length - 1; i++) { const x = ctxAt(T, i); for (let b = 0; b < 2; b++) if (stepRule(famSpecs[fi][b], rs[b], x, an[i], T[i].e * 1000)) ev.push({ i, dir: b ? -1 : 1 }); }
                SCN.forEach((c, ci) => {
                    let busy = 0; const id = fi * SCN.length + ci;
                    for (const e of ev) {
                        if (e.i < busy) continue;
                        const lag = labLag(); let j = e.i + 1; while (j < T.length && T[j].e * 1000 < T[e.i].e * 1000 + lag) j++;
                        if (j >= T.length || Math.random() * 100 < LABC.miss) continue;
                        const r = simTrade(T, j, scnAct(c, e.dir), tsec); if (!r) continue; busy = r.end + 1 + cd;
                        A.n[id]++; if (r.p > 0) A.w[id]++; A.s[id] += r.p; A.ss[id] += r.p * r.p; per[sym].n[id]++; per[sym].s[id] += r.p;
                    }
                });
            });
            await sleep(0);
        }
        const nMin = LABC.minN, rows = []; let elig = 0, proven = 0, luck = 0; const types = {};
        for (let id = 0; id < NS_; id++) {
            const n = A.n[id]; if (!n) continue; const fi = Math.floor(id / SCN.length), ci = id % SCN.length, c = SCN[ci];
            const mean = A.s[id] / n, v = n > 1 ? Math.max(0, (A.ss[id] / n - mean * mean) * n / (n - 1)) : 1, se = Math.max(0.02, Math.sqrt(v / n)), lo = mean - LABC.z * se;
            let bs = null, bm = -9; for (const sym of Object.keys(per)) { const pn = per[sym].n[id]; if (pn >= 10 && per[sym].s[id] / pn > bm) { bm = per[sym].s[id] / pn; bs = sym; } }
            const t = (types[c.type] = types[c.type] || { n: 0, s: 0 }); t.n += n; t.s += A.s[id];
            if (n >= nMin) { elig++; if (lo > 0) proven++; luck += 1 - Phi(LABC.z + Math.abs(NULLM) / se); }
            rows.push({ id, fam: FAMS[fi], scn: c, n, wr: A.w[id] / n, mean, lo, se, best: bs, bestRoi: bm });
        }
        rows.sort((a, b) => (b.n >= nMin ? b.lo : b.mean - 5) - (a.n >= nMin ? a.lo : a.mean - 5));
        const beats = proven > 0 && proven > luck * 1.5 + 1;
        SC.res = { rows, types, sigs, elig, proven, luck, beats, syms, depth, at: Date.now(), verdict: !elig ? "Too few trades per idea — scan more markets or more history." : proven === 0 ? `Nothing beats chance (${elig} ideas had enough trades).` : beats ? `${proven} ideas beat chance (luck alone would give ≈${luck.toFixed(1)}).` : `${proven} ideas look good but ≈${luck.toFixed(1)} would be luck — treat as noise.` };
        log(`Scenario scan done · ${SC.res.verdict}`, "trade");
    } catch (e) { toast(`Scan failed: ${e.message}`, 4000, "bad"); log(`Scan failed → ${e.message}`, "error"); }
    finally { SC.run = false; SC.prog = ""; renderTest(); }
}
function scanText(row, sym) {
    const c = row.scn, st = Math.max(0.35, S.stake), s = sym || row.best || S.sym, sg = (SC.res?.sigs?.[s] || 0.5), mk = d => {
        const w = d > 0 ? "buy" : "sell", cond = d > 0 ? row.fam.bull : row.fam.bear;
        const tail = c.type === "RF" ? `${d > 0 ? "rise" : "fall"} ${c.dur}` : c.type === "HL" ? `${d > 0 ? "higher" : "lower"} payout ${c.payout}x ${c.dur}` : c.type === "MULT" ? `multiplier ${d > 0 ? "up" : "down"} x${c.mult} tp ${round2(c.tp * st)} sl ${round2(c.sl * st)} ${c.dur}` : `${d > 0 ? "call" : "put"} ${c.dur}${c.strikeS ? ` strike ${d > 0 ? "+" : "-"}${round2(c.strikeS * sg * Math.sqrt(3600 / tickSecOf(s)))}` : ""}`;
        return `when ${cond} ${w} ${tail} repeat on ${s}`;
    };
    return `${mk(1)}\n${mk(-1)}`;
}


/* ================================================================
   WATCH LAYER — keep awake · notifications · "about to go offline" warnings
================================================================ */
const WK = { lock: null, on: ls.get("pw3-awake", true), notif: ls.get("pw3-notif", false), keep: ls.get("pw3-keep", false), audio: null, down: 0, downWarned: false, batAt: 0, tt: 0 };
const needAwake = () => ruleLive() || SG.auto || LB.on || LB.run || AS.on;
async function wakeSync() {
    try {
        if (WK.on && needAwake() && document.visibilityState === "visible" && "wakeLock" in navigator && !WK.lock) { WK.lock = await navigator.wakeLock.request("screen"); WK.lock.addEventListener("release", () => { WK.lock = null; watchRender(); }); }
        else if ((!WK.on || !needAwake()) && WK.lock) { const l = WK.lock; WK.lock = null; await l.release(); }
    } catch { }
    keepSync(); watchRender();
}
function keepSync() {
    const want = WK.keep && needAwake();
    if (want && !WK.audio) {
        const n = 8000, b = new Uint8Array(44 + n), dv = new DataView(b.buffer), w = (o, s) => [...s].forEach((c, i) => b[o + i] = c.charCodeAt(0));
        w(0, "RIFF"); dv.setUint32(4, 36 + n, true); w(8, "WAVEfmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 8000, true); dv.setUint32(28, 8000, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true); w(36, "data"); dv.setUint32(40, n, true); b.fill(128, 44);
        try { const a = new Audio(URL.createObjectURL(new Blob([b], { type: "audio/wav" }))); a.loop = true; a.play().then(() => { WK.audio = a; }).catch(() => { }); } catch { }
    } else if (!want && WK.audio) { try { WK.audio.pause(); } catch { } WK.audio = null; }
}
function flashTitle(t) {
    clearInterval(WK.tt); const base = "PSYCHIC WINNER — Manual Pro"; let k = 0;
    WK.tt = setInterval(() => { document.title = k++ % 2 ? base : `⚠ ${t}`; if (k > 12 || document.visibilityState === "visible") { clearInterval(WK.tt); document.title = base; } }, 900);
}
async function notify(title, body, tag) {
    try { navigator.vibrate?.([200, 100, 200]); } catch { } try { beep(660); } catch { } flashTitle(title);
    if (!WK.notif || !("Notification" in window) || Notification.permission !== "granted") return;
    try { const reg = await navigator.serviceWorker?.getRegistration?.(); if (reg?.showNotification) { await reg.showNotification(title, { body, tag: tag || title, renotify: true, vibrate: [200, 100, 200] }); return; } } catch { }
    try { new Notification(title, { body, tag: tag || title }); } catch { }
}
async function notifEnable() {
    if (!("Notification" in window)) return void toast("This browser has no notifications.", 3000, "bad");
    const p = await Notification.requestPermission(); WK.notif = p === "granted"; ls.set("pw3-notif", WK.notif);
    try { await navigator.serviceWorker?.register("sw.js"); } catch { }
    toast(WK.notif ? "Notifications on" : "Notifications blocked in the browser", 2500, WK.notif ? "ok" : "bad"); if (WK.notif) notify("Notifications are on", "You'll be warned before the page goes offline.", "test"); renderRules(); watchRender();
}
function batteryCheck() {
    if (!navigator.getBattery || !needAwake() || Date.now() - WK.batAt < 120000) return; WK.batAt = Date.now();
    navigator.getBattery().then(b => { if (!b.charging && b.level <= 0.15) notify(`Battery ${Math.round(b.level * 100)}%`, "Plug in — the phone will stop watching your rules when it dies.", "bat"); }).catch(() => { });
}
function watchDown() {
    if (!needAwake()) { WK.down = 0; return; }
    if (ready()) { if (WK.downWarned) notify("Reconnected to Deriv", "Watching again.", "up"); WK.down = 0; WK.downWarned = false; return; }
    if (!WK.down) WK.down = Date.now();
    if (!WK.downWarned && Date.now() - WK.down > 15000) { WK.downWarned = true; notify("Disconnected from Deriv", "Rules cannot trigger until the connection returns.", "down"); }
}
function rulesWatch() { rulesSync(); wakeSync(); batteryCheck(); watchDown(); rulePump(); renderRules(true); }
function watchBind() {
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") { if (needAwake()) notify("Page moved to the background", "Phones may pause it — reopen it and keep the screen on.", "bg"); } else wakeSync(); });
    window.addEventListener("pagehide", () => { if (needAwake()) notify("Page is closing", "Your rules stop watching until you reopen the page.", "bye"); });
    window.addEventListener("offline", () => { notify("You are offline", "Rules cannot trigger until the internet returns.", "off"); watchRender(); });
    window.addEventListener("online", () => { notify("Back online", "Reconnecting…", "on"); watchRender(); });
    window.addEventListener("beforeunload", ev => { if (RULES.some(r => r.on)) { ev.preventDefault(); ev.returnValue = ""; } });
    clearInterval(RL.timer); RL.timer = setInterval(rulesWatch, 5000);
}
function watchRender() {
    const el = $("watchBar"); if (!el) return;
    const armed = RULES.filter(r => r.on).length, offl = navigator.onLine === false;
    const pill = (c, t, ttl) => `<span class="wp ${c}" title="${esc(ttl || "")}">${t}</span>`;
    el.innerHTML = pill(armed ? "live" : "", `<i></i>${armed ? `${armed} RULE${armed > 1 ? "S" : ""} WATCHING` : "NO RULES ARMED"}`, "Tap to manage rules")
        + pill(WK.lock ? "ok" : needAwake() && WK.on ? "warn" : "", WK.lock ? "☀ SCREEN AWAKE" : WK.on ? "☀ AWAKE (when watching)" : "☀ AWAKE OFF", "Screen wake lock")
        + pill(WK.notif ? "ok" : "", WK.notif ? "🔔 ALERTS ON" : "🔔 ALERTS OFF", "Offline / fill notifications")
        + pill(offl ? "bad" : ready() ? "ok" : "warn", offl ? "NO INTERNET" : ready() ? "DERIV LINKED" : "NOT LINKED")
        + pill(S.exec === "LIVE" ? "bad" : "", S.exec === "LIVE" ? "LIVE MONEY" : "PAPER")
        + (SG.auto ? pill("warn", "⚡ AUTO") : "") + (LB.run ? pill("live", "★ BEST SETUPS") : "") + (LB.on ? pill("live", "⚗ LAB RUNNING") : "");
}

/* ================================================================
   RULES + TEST + SCAN panels, command bar
================================================================ */
const HELP = `<div class="help">
<p><b>Shape of a rule</b><br><code>WHEN</code> <i>something happens</i> <code>BUY</code>/<code>SELL</code> <i>contract</i> <i>options</i></p>
<p><b>Conditions</b> (join with <code>AND</code>; use <code>THEN</code> for events that must happen in order)</p>
<table><tbody>
<tr><td><code>price drops to 665.6</code></td><td>price falls to / through the level (once)</td></tr>
<tr><td><code>price rises to 670</code></td><td>price climbs to / through the level</td></tr>
<tr><td><code>price &lt; 660</code> · <code>&gt;=</code></td><td>state — true while price is there</td></tr>
<tr><td><code>rsi &lt; 15</code> · <code>rsi crosses below 20</code></td><td>RSI level / cross (chart's RSI setting)</td></tr>
<tr><td><code>k &lt; 10</code> · <code>k crosses above 20</code></td><td>StochRSI %K</td></tr>
<tr><td><code>cb buy</code> · <code>cb sell</code> · <code>cb signal</code></td><td><b>CB</b> (your Burnacle engine) gives an entry on the candle that just closed</td></tr>
<tr><td><code>cb sweep reversal buy</code> · <code>cb zone rejection sell</code> · <code>cb box breakout up</code></td><td>only that CB setup (direction optional)</td></tr>
<tr><td><code>cb sweep lows</code> · <code>cb bos up</code> · <code>cb choch down</code> · <code>cb zone broken</code> · <code>cb box broken</code></td><td>CB structure events on the closed candle</td></tr>
<tr><td><code>cb trend up</code> · <code>cb trending</code> · <code>cb mean reverting</code> · <code>cb compression</code> · <code>cb expansion</code></td><td>CB state (trend of structure, regime, volatility)</td></tr>
<tr><td><code>cb score &gt;= 75</code> · <code>cb rr &gt;= 2</code></td><td>quality of CB's current entry</td></tr>
<tr><td><code>ema crosses up</code> · <code>ema crosses down</code></td><td>price crosses the EMA line</td></tr>
<tr><td><code>price above ema</code></td><td>state: price is above the EMA</td></tr>
<tr><td><code>st flips up</code> · <code>st down</code></td><td>Supertrend flips / is on that side</td></tr>
<tr><td><code>trend up</code> · <code>trend down</code></td><td>main trend (z-score) agrees</td></tr>
<tr><td><code>signal</code> · <code>signal buy</code></td><td>the bot's own entry signal fires</td></tr>
<tr><td><code>score &gt;= 70</code></td><td>the market's 0-100 score</td></tr>
<tr><td><code>between 08:00 and 12:00</code></td><td>only inside this time window (your clock)</td></tr>
<tr><td colspan="2"><b>Structure &amp; zones</b></td></tr>
<tr><td><code>price enters demand zone</code> · <code>supply</code> · <code>supply or demand</code></td><td>price steps into a zone (also: <code>is in</code> · <code>leaves</code> · <code>bounces off</code> · <code>breaks</code>)</td></tr>
<tr><td><code>price bounces off ema</code> · <code>bounces up off ema</code></td><td>dips to (or slightly through) the EMA and turns away</td></tr>
<tr><td><code>price near ema</code> · <code>touches ema</code></td><td>within a small distance of the EMA</td></tr>
<tr><td><code>price crosses ema</code></td><td>crosses in either direction</td></tr>
<tr><td><code>hh forms</code> · <code>hl</code> · <code>lh</code> · <code>ll</code></td><td>a new higher-high / higher-low / lower-high / lower-low swing is confirmed</td></tr>
<tr><td><code>structure bullish</code> · <code>bearish</code></td><td>market structure state</td></tr>
<tr><td><code>bos up</code> · <code>choch down</code></td><td>break of structure (with the trend) · change of character (against it)</td></tr>
<tr><td><code>liquidity sweep lows</code> · <code>highs</code></td><td>wicks through the last swing and closes back inside (stop hunt)</td></tr>
<tr><td><code>double bottom forms</code> · <code>double top confirmed</code></td><td>two equal lows/highs · price then breaks the neckline</td></tr>
<tr><td><code>a OR b</code></td><td>either condition</td></tr>
<tr><td><code>15m chart</code> · <code>1h chart</code> · <code>4h chart</code></td><td>read the rule on those candles (1m 2m 3m 5m 10m 15m 20m 30m 1h 2h 4h)</td></tr>
</tbody></table>
<p><b>Contracts</b>: <code>rise</code> <code>fall</code> (Rise/Fall) · <code>higher</code> <code>lower</code> · <code>call</code> <code>put</code> (vanilla) · <code>multiplier up|down</code></p>
<p><b>Options</b>: <code>5t</code> <code>30s</code> <code>5m</code> <code>2h</code> · <code>stake 1</code> · <code>payout 2.5x</code> (Higher/Lower) · <code>barrier +0.5</code> · <code>strike +0.2</code> · <code>x100 tp 5 sl 3</code> (multiplier) · <code>on R_100</code> · <code>repeat</code> · <code>max 3 per day</code> · <code>cooldown 5m</code> · <code>expires 2h</code> · <code>until 18:00</code> · <code>paper</code> · <code>now</code></p>
<p><b>Zone &amp; structure examples</b><br>
<code>when price enters supply or demand zone and crosses ema buy higher payout 2.5x 15m</code><br>
<code>if price enters demand zone then bounces off close to ema or slightly crosses ema buy rise 5m</code><br>
<code>when double bottom confirmed buy call 1h 15m chart</code><br>
<code>when liquidity sweep lows then choch up buy rise 5m repeat</code></p>
<p><b>Examples</b><br>
<code>when price drops to 665.6 buy higher payout 2.5x 5m stake 1</code><br>
<code>when rsi &lt; 15 buy call 1h</code><br>
<code>when ema crosses down then ema crosses up buy rise 5t repeat</code><br>
<code>when price above ema and rsi crosses below 35 and trend up buy multiplier up x100 tp 5 sl 3</code></p></div>`;
const EXAMPLES = ["when price enters supply or demand zone and crosses ema buy higher payout 2.5x 15m", "if price enters demand zone then bounces off close to ema or slightly crosses ema buy rise 5m", "when double bottom confirmed buy call 1h 15m chart", "when liquidity sweep lows then choch up buy rise 5m", "when price drops to 665.6 buy higher payout 2.5x 5m", "when rsi < 15 buy call 1h", "when ema crosses down then ema crosses up buy rise 5t repeat", "when st flips up and trend up buy multiplier up x100 tp 5 sl 3 repeat", "when signal buy buy rise 5t repeat max 5 per day"];
function cmdPreview(text, el) {
    const t = text.trim(); if (!t) { el.innerHTML = ""; el.className = "cmd-hint"; return null; }
    const ps = parseRules(t), bad = ps.find(p => p.err);
    if (bad) { el.className = "cmd-hint bad"; el.textContent = `✗ ${bad.err}`; return null; }
    el.className = "cmd-hint ok"; el.innerHTML = ps.map(p => `<div>✓ ${esc(explainSpec(p.spec))}${p.notes.length ? `<small>${esc(p.notes.join(" "))}</small>` : ""}</div>`).join(""); return ps;
}
function cmdSubmit(text, arm) {
    const ps = cmdPreview(text, $("cmdHint")); if (!ps) return false;
    ps.forEach(p => { const r = ruleAdd(p.spec, p.text); if (arm) ruleArm(r, true); });
    rulesSave(); renderRules(); watchRender(); toast(`${ps.length} rule${ps.length > 1 ? "s" : ""} ${arm ? "armed" : "saved"}`, 2200, "ok"); return true;
}
function buildRulesUI() {
    const tabs = $("drTabs"), body = document.querySelector("#drawer .dr-b"), pb = $("panBtns"); if (!tabs || !body || $("paneRules")) return;
    const mk = (id, label, ttl, after) => { const b = document.createElement("button"); b.dataset.tab = id; b.textContent = label; tabs.insertBefore(b, $("drClose")); const q = document.createElement("button"); q.dataset.pan = id; q.title = ttl; q.textContent = ({ rules: "⌘ RULES", test: "◎ TEST", scan: "✦ SCAN" })[id]; pb.appendChild(q); const p = document.createElement("div"); p.className = "pane"; p.id = `pane${id[0].toUpperCase()}${id.slice(1)}`; body.appendChild(p); return p; };
    const pr = mk("rules", "RULES", "Command rules — watch & open trades"), pt = mk("test", "TEST", "Test a rule on history / paper / live"), ps = mk("scan", "SCAN", "Scan the best scenarios");
    pr.innerHTML = `<div class="sub">WATCHER</div>
      <label class="switch"><input type="checkbox" id="wkAwake"><span></span> Keep the screen awake while anything is armed</label>
      <label class="switch"><input type="checkbox" id="wkKeep"><span></span> Silent-audio keep-alive (helps some phones keep the tab running)</label>
      <div class="row"><button id="wkNotif" class="btn sm" style="flex:1">ENABLE ALERTS</button><button id="rlResume" class="btn sm">ARM ALL</button><button id="rlPause" class="btn sm">PAUSE ALL</button></div>
      <div class="row"><button id="rlExp" class="btn sm" style="flex:1" title="Download all saved strategies as a file">⬇ EXPORT STRATEGIES</button><button id="rlImp" class="btn sm" style="flex:1" title="Load strategies from a file">⬆ IMPORT</button><input type="file" id="rlFile" accept=".json,.txt" hidden></div>
      <p class="note">Strategies you SAVE are kept in this browser on this device. Export a backup file so they survive clearing site data or moving to another phone.</p>
      <p class="note">The page must stay <b>open, awake and online</b> to trade. Alerts warn you if it goes to the background, loses internet or battery gets low.</p>
      <div class="sub">NEW RULE</div>
      <textarea id="rlText" rows="3" spellcheck="false" autocapitalize="off" placeholder="when price drops to 665.6 buy higher payout 2.5x 5m"></textarea>
      <div class="chips" id="rlEx">${EXAMPLES.map(e => `<button class="ex" data-t="${esc(e)}">${esc(e.length > 44 ? e.slice(0, 42) + "…" : e)}</button>`).join("")}</div>
      <div class="cmd-hint" id="rlHint"></div>
      <div class="row"><button id="rlSave" class="btn sm" style="flex:1">SAVE</button><button id="rlArm" class="btn sm pri" style="flex:1">SAVE &amp; ARM</button><button id="rlTest" class="btn sm" style="flex:1">TEST IT</button></div>
      <div class="sub">YOUR RULES</div><div id="rlList"></div>
      <details><summary>LANGUAGE GUIDE</summary>${HELP}</details>`;
    pt.innerHTML = `<div class="sub">TEST A STRATEGY</div>
      <p class="note">Write a rule (or several, one per line), replay it on past ticks with simulated lag and slippage, and get stats, loss patterns and suggestions. Then move it to paper, then live.</p>
      <textarea id="tsText" rows="4" spellcheck="false" autocapitalize="off" placeholder="when rsi crosses below 20 buy call 1h&#10;when rsi crosses above 80 sell put 1h"></textarea>
      <div class="cmd-hint" id="tsHint"></div>
      <div class="grid2"><label>History depth<select id="tsDepth"><option value="5000">~5 000 ticks (1.4–2.8 h)</option><option value="15000" selected>~15 000 ticks (4–8 h)</option><option value="30000">~30 000 ticks (8–17 h)</option></select></label>
      <label class="switch" style="align-self:end"><input type="checkbox" id="tsAll"><span></span> run on ALL markets</label></div>
      <div class="row"><button id="tsGo" class="btn pri" style="flex:1">RUN HISTORY TEST</button><button id="tsStop" class="btn" hidden>STOP</button></div>
      <div id="tsOut"></div>`;
    ps.innerHTML = `<div class="sub">SCENARIO SCAN</div>
      <p class="note">Tries ${FAMS.length} entry ideas × ${SCN.length} contract setups (Rise/Fall, Higher/Lower, Multiplier, Vanilla) on history and ranks the best — then you can test or arm any of them.</p>
      <div class="grid2"><label>History depth<select id="scDepth"><option value="5000" selected>~5 000 ticks</option><option value="15000">~15 000 ticks</option></select></label>
      <label class="switch" style="align-self:end"><input type="checkbox" id="scAll" checked><span></span> all 13 markets</label></div>
      <div class="row"><button id="scGo" class="btn pri" style="flex:1">SCAN SCENARIOS</button><button id="scStop" class="btn" hidden>STOP</button></div>
      <div id="scOut"></div>`;
    // events
    const rt = $("rlText"); rt.addEventListener("input", () => cmdPreview(rt.value, $("rlHint")));
    $("rlEx").addEventListener("click", ev => { const b = ev.target.closest(".ex"); if (!b) return; rt.value = b.dataset.t; cmdPreview(rt.value, $("rlHint")); });
    $("rlSave").onclick = () => { if (cmdSubmit(rt.value, false)) { rt.value = ""; $("rlHint").innerHTML = ""; } };
    $("rlArm").onclick = () => { if (cmdSubmit(rt.value, true)) { rt.value = ""; $("rlHint").innerHTML = ""; } };
    $("rlTest").onclick = () => { $("tsText").value = rt.value; openDrawer("test"); cmdPreview($("tsText").value, $("tsHint")); if (cmdPreview(rt.value, $("rlHint"))) $("tsGo").click(); };
    $("wkAwake").checked = WK.on; $("wkKeep").checked = WK.keep;
    $("wkAwake").onchange = e => { WK.on = e.target.checked; ls.set("pw3-awake", WK.on); wakeSync(); }; $("wkKeep").onchange = e => { WK.keep = e.target.checked; ls.set("pw3-keep", WK.keep); wakeSync(); };
    $("rlExp").onclick = () => {
        const out = RULES.map(r => ({ name: r.name, text: r.text || specToText(r.spec) })); if (!out.length) return toast("No saved strategies yet.", 2000, "bad");
        const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: "psychic-winner", v: 1, strategies: out }, null, 1)], { type: "application/json" }));
        a.download = `psychic-winner-strategies-${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast(`Exported ${out.length} strategies`, 2200, "ok");
    };
    $("rlImp").onclick = () => $("rlFile").click();
    $("rlFile").onchange = async ev => {
        const f = ev.target.files[0]; ev.target.value = ""; if (!f) return;
        try {
            const txt = await f.text(); let list; try { const j = JSON.parse(txt); list = (j.strategies || j).map(x => (typeof x === "string" ? x : x.text)); } catch { list = txt.split(/\n/); }
            let n = 0, bad = 0; for (const line of list.map(x => String(x || "").trim()).filter(Boolean)) { const r = parseRule(line); if (r.err) { bad++; continue; } if (!RULES.some(q => (q.text || specToText(q.spec)) === line)) { ruleAdd(r.spec, line); n++; } }
            rulesSave(); renderRules(); toast(`Imported ${n} strategies${bad ? ` · ${bad} unreadable` : ""} (not armed)`, 3000, n ? "ok" : "bad");
        } catch (e) { toast(`Import failed: ${e.message}`, 3000, "bad"); }
    };
    $("wkNotif").onclick = notifEnable; $("rlResume").onclick = () => { RULES.forEach(r => { if (!r.on && !["DONE", "ERROR"].includes(r.status)) ruleArm(r, true); }); }; $("rlPause").onclick = () => { RULES.forEach(r => { if (r.on) ruleArm(r, false); }); };
    $("rlList").addEventListener("click", ev => {
        const b = ev.target.closest("[data-a]"), card = ev.target.closest(".rc"); if (!b || !card) return; const r = RULES.find(x => String(x.id) === card.dataset.id); if (!r) return;
        const a = b.dataset.a;
        if (a === "arm") ruleArm(r, !r.on); else if (a === "del") ruleDel(r); else if (a === "edit") { rt.value = r.text; cmdPreview(rt.value, $("rlHint")); ruleDel(r); } else if (a === "test") { $("tsText").value = specToText(r.spec); openDrawer("test"); cmdPreview($("tsText").value, $("tsHint")); }
    });
    const tt = $("tsText"); tt.addEventListener("input", () => cmdPreview(tt.value, $("tsHint")));
    $("tsGo").onclick = () => testRun(tt.value, $("tsAll").checked, Number($("tsDepth").value)); $("tsStop").onclick = () => { TS.stop = true; };
    $("scGo").onclick = () => scanRun($("scAll").checked, Number($("scDepth").value)); $("scStop").onclick = () => { SC.stop = true; };
    $("tsOut").addEventListener("click", ev => {
        const b = ev.target.closest("[data-a]"); if (!b || !TS.res) return; const a = b.dataset.a;
        if (a === "paper") ps2rules(TS.res.text, true, true); else if (a === "save") ps2rules(TS.res.text, false);
        else if (a === "apply") { tt.value = TS.res.sugg[Number(b.dataset.i)].text; cmdPreview(tt.value, $("tsHint")); $("tsGo").click(); }
    });
    $("scOut").addEventListener("click", ev => {
        const b = ev.target.closest("[data-a]"); if (!b || !SC.res) return; const row = SC.res.rows[Number(b.dataset.i)], txt = scanText(row);
        if (b.dataset.a === "test") { tt.value = txt; $("tsAll").checked = false; openDrawer("test"); cmdPreview(txt, $("tsHint")); $("tsGo").click(); }
        else ps2rules(txt, true, true);
    });
    // command bar
    const ci = $("cmdIn"); if (ci) {
        ci.addEventListener("input", () => cmdPreview(ci.value, $("cmdHint")));
        ci.addEventListener("keydown", ev => { if (ev.key === "Enter") { ev.preventDefault(); if (cmdSubmit(ci.value, true)) { ci.value = ""; $("cmdHint").innerHTML = ""; } } });
        $("cmdAdd").onclick = () => { if (cmdSubmit(ci.value, true)) { ci.value = ""; $("cmdHint").innerHTML = ""; } };
        $("cmdTest").onclick = () => { if (!cmdPreview(ci.value, $("cmdHint"))) return; tt.value = ci.value; openDrawer("test"); cmdPreview(tt.value, $("tsHint")); $("tsGo").click(); };
        $("cmdHelp").onclick = () => { openDrawer("rules"); const d = document.querySelector("#paneRules details"); if (d) d.open = true; };
        document.addEventListener("keydown", ev => { if (ev.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName)) { ev.preventDefault(); ci.focus(); } });
    }
    $("watchBar")?.addEventListener("click", () => openDrawer("rules"));
    renderRules(); renderTest(); watchRender();
}
function ps2rules(text, arm, paper) { const ps = parseRules(text); if (ps.some(p => p.err)) return toast("Fix the rule first.", 2000, "bad"); ps.forEach(p => { if (paper) p.spec.paper = true; const r = ruleAdd(p.spec, p.text); if (arm) ruleArm(r, true); }); rulesSave(); renderRules(); watchRender(); toast(`${ps.length} rule${ps.length > 1 ? "s" : ""} ${arm ? "armed in PAPER" : "saved"}`, 2500, "ok"); openDrawer("rules"); }
function renderRules(soft) {
    const el = $("rlList"); if (!el) return;
    if (soft && $("paneRules") && !$("paneRules").classList.contains("on")) { watchRender(); return; }
    $("wkNotif").textContent = WK.notif ? "ALERTS ON ✓" : "ENABLE ALERTS";
    if (!RULES.length) { el.innerHTML = `<p class="note">No rules yet. Tap an example above, or type in the ⌘ bar under the chart.</p>`; watchRender(); return; }
    el.innerHTML = RULES.map(r => {
        const sj = ruleStats(r), st = ruleStatus(r), cl = r.on ? "on" : /ERROR|EXPIRED/.test(st) ? "bad" : "";
        return `<div class="rc ${cl}" data-id="${r.id}"><div class="rc-h"><b>${esc(r.name)}</b><span class="rc-st">${esc(st)}</span><span class="rc-sym">${esc(r.spec.sym)}</span></div>
        <div class="rc-t">${esc(explainSpec(r.spec))}</div><div class="rc-s">fired ${r.stats?.fires || 0}× · trades ${sj.n} · W/L ${sj.w}/${sj.l} · P/L <b class="${sj.pl >= 0 ? "pos" : "neg"}">${money(sj.pl)}</b></div>
        <div class="rc-b"><button data-a="arm" class="btn sm ${r.on ? "" : "pri"}">${r.on ? "DISARM" : "ARM"}</button><button data-a="test" class="btn sm">TEST</button><button data-a="edit" class="btn sm">EDIT</button><button data-a="del" class="btn sm">✕</button></div></div>`;
    }).join(""); watchRender();
}
const pcs = v => `${(v * 100).toFixed(0)}%`;
function eqSvg(eq) {
    if (eq.length < 2) return ""; const W = 300, H = 70, mn = Math.min(0, ...eq), mx = Math.max(0, ...eq), sp = mx - mn || 1, y = v => H - 4 - (v - mn) / sp * (H - 8), x = i => i / (eq.length - 1) * W;
    const pts = eq.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" "), up = eq[eq.length - 1] >= 0;
    return `<svg viewBox="0 0 ${W} ${H}" class="eq" preserveAspectRatio="none"><line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" class="z"/><polyline points="${pts}" class="${up ? "u" : "d"}"/></svg>`;
}
function reportHtml(r) {
    const s = r.st, tile = (l, v, c = "") => `<div class="kt"><small>${l}</small><b class="${c}">${v}</b></div>`;
    const luck = s.n < 20 ? "too few trades to judge" : s.p < 0.05 ? `unlikely to be luck (p≈${s.p.toFixed(3)})` : `could easily be luck (p≈${s.p.toFixed(2)})`;
    let h = `<div class="sub">① HISTORY RESULT <span class="tag">${r.syms.length > 1 ? `${r.syms.length} markets` : r.syms[0]} · ${r.ticks ? `${r.ticks} ticks` : "pooled"}</span></div>
      <div class="kpis">${tile("TRADES", s.n)}${tile("WIN RATE", pcs(s.wr))}${tile("ROI / TRADE", `${(s.mean * 100).toFixed(1)}%`, s.mean > 0 ? "pos" : "neg")}${tile("NET (stakes)", `${s.net >= 0 ? "+" : ""}${s.net.toFixed(1)}`, s.net >= 0 ? "pos" : "neg")}
      ${tile("MAX DRAWDOWN", s.dd.toFixed(1))}${tile("WORST STREAK", s.streak)}${tile("PROFIT FACTOR", s.pf.toFixed(2))}${tile("AVG WIN / LOSS", `${s.avgW.toFixed(2)} / ${s.avgL.toFixed(2)}`)}</div>
      ${eqSvg(s.eq)}<p class="note">A coin-flip trader loses about 5% per trade on these contracts. This result is <b>${luck}</b>. History is in-sample — it proves nothing until paper and live agree.</p>
      <div class="ladder"><span class="on">① HISTORY ✓</span><span>② PAPER</span><span>③ LIVE</span></div>
      <div class="row"><button class="btn sm pri" data-a="paper" style="flex:1">ARM IN PAPER →</button><button class="btn sm" data-a="save" style="flex:1">SAVE AS RULES</button></div>`;
    if (r.ins?.bullets?.length) h += `<div class="sub">INSIGHTS — WHERE IT WINS AND LOSES</div><ul class="ins">${r.ins.bullets.map(b => `<li class="${b.startsWith("⚠") ? "bad" : b.startsWith("✓") ? "good" : ""}">${esc(b)}</li>`).join("")}</ul>`;
    if (r.sugg?.length) h += `<div class="sub">SUGGESTIONS (tested on the same history)</div>` + r.sugg.map((g, i) => `<div class="sg"><b>${esc(g.label)}</b><span>ROI ${(g.st.mean * 100).toFixed(1)}% · win ${pcs(g.st.wr)} · ${g.st.n} trades</span><button class="btn sm" data-a="apply" data-i="${i}">APPLY &amp; RE-TEST</button></div>`).join("") + `<p class="note">Suggestions are picked from the same history, so they look better than they are. Re-test on more history and confirm in paper.</p>`;
    else if (s.n >= 15) h += `<p class="note">No single tweak I tried improved this rule enough to recommend.</p>`;
    if (r.syms.length > 1) h += `<div class="sub">BY MARKET</div><div class="tbl"><table><thead><tr><th>MARKET</th><th>N</th><th>WIN</th><th>ROI</th></tr></thead><tbody>${r.syms.map(m => { const a = r.per[m]; return `<tr style="cursor:default"><td>${m}</td><td>${a.n}</td><td>${a.n ? pcs(a.wr) : "—"}</td><td class="${a.mean > 0 ? "up" : "dn"}">${a.n ? (a.mean * 100).toFixed(0) + "%" : "—"}</td></tr>`; }).join("")}</tbody></table></div>`;
    return h;
}
function scanHtml(r) {
    let h = `<div class="sub">VERDICT</div><p class="note"><b>${esc(r.verdict)}</b> ${r.syms.length} market${r.syms.length > 1 ? "s" : ""} · ${r.depth} ticks. A coin-flip loses ≈5% per trade; something must clearly beat that.</p>`;
    h += `<div class="sub">AVERAGE ROI BY CONTRACT FAMILY</div><div class="kpis">${Object.entries(r.types).map(([t, v]) => `<div class="kt"><small>${{ RF: "RISE/FALL", HL: "HIGHER/LOWER", MULT: "MULTIPLIER", VAN: "VANILLA" }[t]}</small><b class="${v.s / v.n > -0.03 ? "" : "neg"}">${(v.s / v.n * 100).toFixed(1)}%</b></div>`).join("")}</div>`;
    h += `<div class="sub">TOP IDEAS</div><div class="tbl"><table><thead><tr><th>ENTRY IDEA</th><th>CONTRACT</th><th>N</th><th>WIN</th><th>ROI</th><th>BEST MKT</th><th></th></tr></thead><tbody>`
        + r.rows.slice(0, 15).map((x, i) => `<tr style="cursor:default"><td>${esc(x.fam.name)}</td><td>${esc(scnLabel(x.scn))}</td><td>${x.n}</td><td>${pcs(x.wr)}</td><td class="${x.mean > 0 ? "up" : "dn"}">${(x.mean * 100).toFixed(0)}%${x.n >= LABC.minN && x.lo > 0 ? " ✓" : ""}</td><td>${x.best || "—"}</td><td><button class="btn sm" data-a="test" data-i="${i}">TEST</button> <button class="btn sm" data-a="add" data-i="${i}">PAPER</button></td></tr>`).join("") + `</tbody></table></div>
      <p class="note">✓ = positive after the strictness margin with enough trades. Every idea is tested on the same history, so some look good by luck — the verdict accounts for that. TEST re-runs it on deeper history with insights; PAPER arms it as live-watching rules in paper mode.</p>`;
    return h;
}
function renderTest() {
    const o = $("tsOut"); if (!o) return;
    $("tsGo").disabled = TS.run; $("tsStop").hidden = !TS.run; $("scGo").disabled = SC.run; $("scStop").hidden = !SC.run;
    o.innerHTML = TS.run ? `<div class="prog">⏳ ${esc(TS.prog)}</div>` : TS.res ? reportHtml(TS.res) : `<p class="note">Nothing tested yet.</p>`;
    $("scOut").innerHTML = SC.run ? `<div class="prog">⏳ ${esc(SC.prog)}</div>` : SC.res ? scanHtml(SC.res) : `<p class="note">No scan yet.</p>`;
}


/* ================================================================
   GUARD + STRUCTURE panel
================================================================ */
function buildGuardUI() {
    const tabs = $("drTabs"), body = document.querySelector("#drawer .dr-b"), pb = $("panBtns"); if (!tabs || !body || $("paneGuard")) return;
    const b = document.createElement("button"); b.dataset.tab = "guard"; b.textContent = "GUARD"; tabs.insertBefore(b, $("drClose"));
    const q = document.createElement("button"); q.dataset.pan = "guard"; q.title = "Trade guard & structure detectors"; q.textContent = "🛡 GUARD"; pb.appendChild(q);
    const p = document.createElement("div"); p.className = "pane"; p.id = "paneGuard"; body.appendChild(p);
    const sw = (id, t) => `<label class="switch"><input type="checkbox" id="${id}"><span></span> ${t}</label>`, nm = (id, t, st = 1) => `<label>${t}<input type="number" id="${id}" step="${st}" inputmode="decimal"></label>`;
    p.innerHTML = `<div class="sub">OPEN TRADES AT ONCE</div>
      <div class="grid2"><label>Max trades open together<input type="number" id="opMax" min="1" max="20" step="1" inputmode="numeric"></label></div>
      <p class="note">1 = one trade at a time (default). Higher lets manual clicks, the auto bot and rules open more trades while others are still running — on any market (switch markets freely; every open trade shows in the open-trades box). Every risk guard, the daily limits and the trade guard apply to each trade. More trades at once = more money at risk at the same moment.</p>
      <div class="sub">TRADE GUARD <span class="tag" id="gdTag"></span></div>
      <p class="note">Watches <b>every</b> open trade — manual, auto or rule — and sells early when it makes sense. Works only when Deriv allows an early sale for that contract (tick-duration Rise/Fall can't be sold).</p>
      ${sw("gdPp", "<b>PROFIT-PROTECT</b> — sell a winning trade that is retracing / running out of time / too close to its barrier")}
      <div class="grid2">${nm("gdMin", "Only if profit ≥ (% of stake)", 5)}${nm("gdRetr", "Retraced from peak by (%)", 5)}${nm("gdLeft", "Time left ≤ (% of duration)", 5)}${nm("gdZ", "Cushion to barrier ≤ (σ)", 0.1)}</div>
      ${sw("gdLc", "<b>LOSS-CUT</b> — sell a losing trade that has almost no chance left while it still has value")}
      <div class="grid2">${nm("gdLcMin", "Still worth at least ($)", 0.05)}${nm("gdLcP", "Win chance ≤ (%)", 1)}</div>
      ${sw("gdMan", "Apply to my manual trades too")}${sw("gdPaper", "Apply in PAPER (modelled bid price)")}
      <div class="kpis" id="gdStats"></div>
      <p class="note">Profit-protect fires only when the trade is in profit AND time is running out AND (retracing OR the price is within the cushion of the barrier). Multipliers: sells when profit falls back by the retrace % from its peak. Loss-cut estimates the chance of finishing on the winning side from recent volatility.</p>
      <div class="sub">STRUCTURE DETECTORS</div>
      <p class="note">Switch off whatever you don't want — conditions and chart labels using a disabled detector never fire.</p>
      ${sw("stHh", "HH / HL / LH / LL swing labels")}${sw("stSw", "Liquidity sweeps")}${sw("stDb", "Double top / double bottom")}${sw("stBos", "BOS / CHoCH / structure state")}${sw("stZn", "Supply &amp; demand zone events")}${sw("stMk", "Show labels on the chart")}
      <div class="sub">CB · BURNACLE <span class="tag" id="cbTag"></span></div>
      <p class="note">Your own market-structure engine, reading <b>closed candles only</b> (nothing repaints). Use it in rules (<code>when cb buy …</code>), as a signal trigger (tick <b>CB</b> in SIGNALS) and see its zones and entries on the chart.</p>
      ${sw("cbShow", "Show CB zones &amp; entries on the chart")}
      <div class="grid2">${nm("cbScore", "Min score (0–100)", 1)}${nm("cbRR", "Min reward : risk", 0.1)}${nm("cbPiv", "Swing pivot (candles each side)", 1)}</div>`;
    const bindSw = (id, o, k, fn) => { const e = $(id); e.checked = Boolean(o[k]); e.onchange = () => { o[k] = e.checked; fn(); guardRender(); redraw(); }; };
    const bindN = (id, k) => { const e = $(id); e.value = GD[k]; e.onchange = () => { const v = Number(e.value); if (Number.isFinite(v)) GD[k] = v; gdSave(); guardRender(); }; };
    bindSw("gdPp", GD, "pp", gdSave); bindSw("gdLc", GD, "lc", gdSave); bindSw("gdMan", GD, "manual", gdSave); bindSw("gdPaper", GD, "paper", gdSave);
    [["gdMin", "ppMin"], ["gdRetr", "ppRetr"], ["gdLeft", "ppLeft"], ["gdZ", "ppZ"], ["gdLcMin", "lcMin"], ["gdLcP", "lcP"]].forEach(([i, k]) => bindN(i, k));
    [["stHh", "hhll"], ["stSw", "sweep"], ["stDb", "dbl"], ["stBos", "bos"], ["stZn", "zone"], ["stMk", "marks"]].forEach(([i, k]) => bindSw(i, STR, k, strSave));
    bindSw("cbShow", CBS, "show", cbSave);
    [["cbScore", "minScore", 30, 100], ["cbRR", "minRR", 0.5, 10], ["cbPiv", "pivot", 1, 10]].forEach(([i, k, lo, hi]) => { const e = $(i); e.value = CBS[k]; e.onchange = () => { const v = Number(e.value); if (Number.isFinite(v)) CBS[k] = clamp(k === "pivot" ? Math.round(v) : v, lo, hi); e.value = CBS[k]; cbSave(); redraw(); sgChanged(false); }; });
    { const e = $("opMax"); e.value = OPN.max; e.onchange = () => { OPN.max = clamp(Math.round(Number(e.value)) || 1, 1, 20); e.value = OPN.max; ls.set("pw3-open", OPN); manualUI(); armSoon(150); contractUI(); mkMo(); }; }
    const mkMo = () => { let b = $("moBtn"); if (!b) { b = document.createElement("button"); b.id = "moBtn"; b.className = "mini"; b.title = "Max trades open at once (tap to cycle)"; b.onclick = () => { const o = [1, 2, 3, 5, 10]; OPN.max = o[(o.indexOf(OPN.max) + 1) % o.length] || 1; ls.set("pw3-open", OPN); $("opMax").value = OPN.max; manualUI(); armSoon(150); mkMo(); }; $("mDouble").after(b); } b.textContent = `${OPN.max}×open`; };
    mkMo();
    guardRender();
}
/* ================================================================
   OPEN TRADES BOX — every open trade on every market; click a row to jump to that market; minimise to a small pill
================================================================ */
let OTL = [];
function buildOpenBox() {
    const st = $("stage"); if (!st || $("otBox")) return;
    const d = document.createElement("div"); d.id = "otBox"; d.className = "otbox"; d.hidden = true;
    d.innerHTML = `<div class="ot-h" id="otH"><b id="otT">OPEN</b><span id="otPL"></span><button id="otAll" style="width:auto;padding:0 6px;font-size:10px" title="Close ALL paper trades now">✕P</button><button id="otMin" title="Minimise / expand">–</button></div><div class="ot-l" id="otList"></div>`;
    st.appendChild(d);
    $("otAll").onclick = ev => { ev.stopPropagation(); const n = S.paps.length; [...S.paps].forEach(p => paperEnd(p, paperProfit(p), "PAPER CLOSE")); if (n) toast(`Closed ${n} paper trade(s)`, 2000, "ok"); contractUI(); };
    $("otMin").onclick = ev => { ev.stopPropagation(); ls.set("pw3-otmin", !ls.get("pw3-otmin", false)); otRender(); };
    $("otList").onclick = ev => {
        const row = ev.target.closest("[data-i]"); if (!row) return; const t = OTL[Number(row.dataset.i)]; if (!t) return;
        if (ev.target.closest("[data-c]")) { closeTrade(t); return; }
        if (t.sym !== S.sym) { toast(`Going to ${t.sym}…`, 1400, "ok"); useMarket(t.sym); } else toast("Already on this market", 1000);
    };
}
function otRender() {
    const box = $("otBox"); if (!box) return;
    OTL = [...S.cons, ...S.paps]; const n = OTL.length; box.hidden = n === 0; if (!n) return;
    const min = ls.get("pw3-otmin", false); box.classList.toggle("min", min); $("otMin").textContent = min ? "+" : "–"; $("otAll").hidden = !S.paps.length;
    let sum = 0, any = false; const rows = OTL.map((t, i) => {
        const live = S.cons.includes(t), v = tradePL1(t), k = t.opt.type; if (v !== null && v !== undefined) { sum += v; any = true; }
        const left = k === "MULT" ? "×" + t.opt.mult : t.opt.unit === "t" ? `${Math.min(live ? t.ticks : t.n, t.opt.dv)}/${t.opt.dv}t` : fmtLeft((live ? (Number.isFinite(t.exp) ? t.exp : t.tstart + t.secs * 1000) : t.t0 + t.secs * 1000) - Date.now());
        const can = (live ? (NOPAY(k) || t.canSell) : true) && !t.closing;
        return `<div class="ot-r${t.sym === S.sym ? " cur" : ""}" data-i="${i}"><span class="${t.dir === "RISE" ? "pos" : "neg"}">${t.dir === "RISE" ? "▲" : "▼"}</span><b>${esc(t.sym)}</b><em>${esc(KSHORT[k] || k)} ${live ? "L" : "P"}</em><span class="pl ${v > 0 ? "pos" : v < 0 ? "neg" : ""}">${v === null || v === undefined ? "…" : (v >= 0 ? "+" : "") + money(v)}</span><small>${left}</small>${can ? `<button data-c title="Close now">✕</button>` : ""}</div>${GD.pp || GD.lc ? `<div class="ot-g">${esc(guardLine(t))}</div>` : ""}`;
    }).join("");
    $("otT").textContent = `${n} OPEN`; const pl = $("otPL"); pl.textContent = any ? `${sum >= 0 ? "+" : ""}${money(sum)}` : ""; pl.className = sum > 0 ? "pos" : sum < 0 ? "neg" : "";
    $("otList").innerHTML = min ? "" : rows;
}
function guardRender() {
    const t = $("gdTag"); if (!t) return;
    t.textContent = GD.pp || GD.lc ? `ON · ${GD.pp ? "profit-protect" : ""}${GD.pp && GD.lc ? " + " : ""}${GD.lc ? "loss-cut" : ""}` : "OFF";
    $("gdStats").innerHTML = `<div class="kt"><small>EARLY SALES</small><b>${GS.n}</b></div><div class="kt"><small>PROFIT-PROTECT</small><b>${GS.ppN}</b></div><div class="kt"><small>LOSS-CUT</small><b>${GS.lcN}</b></div>`;
}

function resetSession() {
    if (inTrade()) return void log("Cannot reset during an open trade.", "warn");
    Object.assign(S, { pl: 0, wins: 0, losses: 0, trades: 0, autoTrades: 0, hist: [], lastPL: null });
    log("Session reset."); ui(); renderTrades();
}

/* ================================================================
   SIGNALS + AUTO ENTRY + AUTO-SELECT MARKET
================================================================ */
function checkSignal(res) {
    const ok = Boolean(res?.ok), blocked = SG.auto && (atCap() || S.busy || S.switching || Date.now() < S.cool);
    if (ok && blocked) { S.sigOk = false; return; }          // auto can't act now: keep the edge so it fires when free
    const fire = ok && !S.sigOk && Date.now() > S.sigCool;
    S.sigOk = ok;
    if (!fire) return;
    const sig = res.dir > 0 ? "RISE" : "FALL", dir = SG.rev ? (sig === "RISE" ? "FALL" : "RISE") : sig, last = S.ticks[S.ticks.length - 1];
    S.sigCool = Date.now() + 3000;
    S.marks.push({ k: "sig", e: last.e, q: last.q, dir });
    const why = res.trig.length ? ` · ${res.trig.map(t => FACT_LAB[t]).join("+")}` : "";
    beep(dir === "RISE" ? 880 : 660);
    toast(`${sideOf(K.type, sig)} signal${SG.rev ? ` ⇄ ${sideOf(K.type, dir)}` : ""} · Q ${res.score}`, 2400, dir === "RISE" ? "ok" : "bad");
    log(`SIGNAL ${sideOf(K.type, sig)}${SG.rev ? ` → REVERSED → ${sideOf(K.type, dir)}` : ""} · ${S.sym} · ${V.tf} · Q ${res.score}${why}`, "trade");
    if (SG.auto && ready() && !atCap() && !S.busy && !S.switching && Date.now() > S.cool) {
        if (LB.run) {
            const b4 = LB.cur;
            if (!labApplyFor(S.sym)) { log(`Lab: no proven strategy on ${S.sym} — signal skipped.`, "info"); return; }
            if (LB.cur !== b4) return;                                         // strategy just switched; the next signal uses it
        }
        const g = learnGate(res);
        if (g.ok) { if (g.why) log(`Data gate · ${g.why}`, "info"); execute(dir, "auto", res); return; }
        log(`Skipped by data gate · ${g.why}`, "info");
    }
    shadowAdd(dir, res);
}
function setAuto(on) {
    if (on && S.exec === "LIVE" && S.acctType === "real" && !confirm(`AUTO ENTRY on a REAL account with LIVE execution (${kLabel()}): signals will place real trades. Enable?`)) { syncPSig(); return; }
    if (on) S.autoTrades = 0;
    SG.auto = on; ls.set("pw3-sg", SG); syncPSig(); ui();
    log(`Auto entry ${on ? "ON" : "OFF"}${on ? ` · ${kLabel()}` : ""}`, on ? "trade" : "info"); toast(`Auto entry ${on ? "ON" : "OFF"}`, 1800, on ? "ok" : "");
}
function autoOff(why) { SG.auto = false; ls.set("pw3-sg", SG); syncPSig(); ui(); log(`Auto entry stopped · ${why}`, "warn"); toast(`Auto stopped: ${why}`, 3500, "bad"); }
function sgChanged(custom = true) {
    if (custom) SG.preset = "CUSTOM";
    ls.set("pw3-sg", SG); syncPSig(); reeval();
}
function applyPreset(name) {
    if (PRESETS[name]) { const rq = SG.req; Object.assign(SG, clone(PRESETS[name])); SG.req = Object.assign({}, rq, SG.req); SG.preset = name; } else SG.preset = "CUSTOM";
    sgChanged(false);
}
function reeval() { S.res = analyzeNow(); S.sigOk = Boolean(S.res?.ok); renderHud(); renderRank(); redraw(); }
function applyParams() {
    ls.set("pw3-p", P);
    if (S.ticks.length) { buildInd(S.ticks); if (S.B.length) buildInd(S.B); S.zones = P.zOn ? findZones(series()) : []; }
    V.ema = P.emaOn; V.zones = P.zOn; V.sr = P.srOn; V.st = P.stOn; V.bb = P.bbOn;
    syncPInd(); reeval();
}
/* Auto-select: scan → keep/choose a market whose score is inside the chosen band. Never while a trade is open. */
async function autoSelect(reason) {
    clearTimeout(AS.t);
    if (!AS.on) return;
    const sched = ms => { clearTimeout(AS.t); AS.t = setTimeout(() => autoSelect("timer"), ms); };
    if (!ready() || S.busy || S.switching) return sched(8000);
    if (S.scanning || AS.busy) return sched(8000);
    AS.busy = true; AS.last = Date.now(); set("asState", "scanning…");
    try {
        await scan(`auto-select · ${reason}`);
        if (!AS.on || S.busy) return;
        const band = LB.run ? S.rank.slice() : S.rank.filter(r => inCat(r.score, AS.cat)), cur = band.find(r => r.sym === S.sym);
        const order = learnOrder(reason === "timer" && cur ? [cur, ...band.filter(x => x !== cur)] : band); let pick = null;
        for (const r of order) {                      // only markets that really offer the selected option
            if (!AS.on || S.busy) return;
            if (await symSupports(r.sym, r.sigma)) { pick = r; break; }
            log(`Auto-select: ${r.sym} skipped — ${kLabel().split(" · ")[0]} not offered there.`, "warn");
        }
        if (!AS.on || S.busy) return;
        if (LB.run && pick) labApplyFor(pick.sym);
        if (!pick) { log(`Auto-select: no market in ${CATS[AS.cat][0]} right now.`, "warn"); set("asState", "none in band"); }
        else if (pick.sym !== S.sym) {
            log(`Auto-select → ${pick.sym} (score ${pick.score}, ${CATS[AS.cat][0]})`, "trade");
            if (await useMarket(pick.sym)) toast(`Market → ${pick.sym} · score ${pick.score}`, 2200, "ok");
        } else set("asState", `${S.sym} ✓ ${pick.score}`);
    } finally { AS.busy = false; AS.bad = 0; if (AS.on) sched(60000); syncAS(); }
}
function setAS(on) {
    AS.on = on; ls.set("pw3-as", { cat: AS.cat, on }); clearTimeout(AS.t); syncAS();
    log(`Auto-select market ${on ? `ON · ${CATS[AS.cat][0]}` : "OFF"}`, on ? "trade" : "info");
    if (on) autoSelect("enabled");
}
function watchConditions() {                       // market conditions changed → current market left the chosen band
    if (!AS.on || !ready() || S.busy || S.switching || S.scanning || AS.busy || !S.sym || S.ticks.length < 120) return;
    const a = analyze(S.ticks.slice(-900), P.zOn ? findZones(S.ticks) : [], 0);
    if (!a) return;
    if (inCat(a.score, AS.cat)) { AS.bad = 0; return; }
    if (++AS.bad >= 3 && Date.now() - AS.last > 15000) { log(`Auto-select: ${S.sym} score ${a.score} left ${CATS[AS.cat][0]} — rescanning.`, "info"); AS.bad = 0; autoSelect("conditions changed"); }
}
function syncAS() {
    if ($("asOn")) $("asOn").checked = AS.on;
    if ($("asCat")) $("asCat").value = AS.cat;
    const c = $("asChip"); if (c) { c.textContent = AS.on ? `SELECT ${CATS[AS.cat][0].split(" · ")[0]}` : "SELECT OFF"; c.classList.toggle("on", AS.on); }
    if (!AS.on) set("asState", "");
}

/* ================================================================
   CONNECTION
================================================================ */
const restErr = (d, f) => (Array.isArray(d?.errors) && d.errors.length ? d.errors.map(e => e.message).join("; ") : d?.error?.message || d?.message || f);
async function rest(path, method) {
    const r = await fetch(CFG.REST + path, { method, headers: { Authorization: `Bearer ${A.tok}`, Accept: "application/json" } });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { const e = new Error("Session expired — please sign in again."); e.auth = true; throw e; }
    if (!r.ok) throw new Error(restErr(d, `Request failed (${r.status}).`));
    return d;
}
function link(state) {
    S.authed = state === "on";
    $("connDot").className = `dot ${state}`;
    set("connText", state === "on" ? "LIVE" : state === "mid" ? "…" : "OFFLINE");
    manualUI();
}
function buildAcctSel() {
    const s = $("acctSel"); s.innerHTML = "";
    S.accounts.forEach(a => { const o = document.createElement("option"); o.value = a.id; o.textContent = `${a.type.toUpperCase()} · ${a.id}`; s.appendChild(o); });
    if (S.accountId) s.value = S.accountId;
}
function openSocket(url) {
    return new Promise((resolve, reject) => {
        let done = false;
        const ws = new WebSocket(url); S.ws = ws;
        const timer = setTimeout(() => { if (!done) { done = true; try { ws.close(); } catch { } reject(new Error("WebSocket timed out.")); } }, 12000);
        ws.onopen = () => {
            if (done) return; done = true; clearTimeout(timer);
            S.lastMsg = Date.now(); S.attempt = 0; link("on"); log("Authenticated WebSocket connected.");
            clearInterval(S.hb); clearInterval(S.health);
            S.hb = setInterval(() => { if (wsOpen()) try { ws.send('{"ping":1}'); } catch { } }, NET.hbMs);
            S.health = setInterval(health, NET.healthMs);
            resolve(ws);
        };
        ws.onmessage = e => onMsg(e.data);
        ws.onerror = () => { if (!done) { done = true; clearTimeout(timer); reject(new Error("WebSocket error.")); } };
        ws.onclose = () => {
            clearTimeout(timer);
            if (ws !== S.ws) return;
            clearInterval(S.hb); clearInterval(S.health); rejectAll("WebSocket closed.");
            S.subTick = S.subCon = null; S.cons.forEach(c => { c.sub = null; }); S.ppSub = {}; S.pp = { RISE: null, FALL: null }; S.armKey = ""; link("off");
            if (S.byUser) return void log("Disconnected.");
            log("Link lost — reconnecting.", "error"); scheduleReconnect();
        };
    });
}
function health() {
    if (!S.authed) return;
    if (Date.now() - S.lastMsg > NET.deadMs) { log("No data from server — dropping dead socket.", "warn"); try { S.ws.close(); } catch { } return; }
    if (S.unconfirmedUntil && Date.now() > S.unconfirmedUntil && !inTrade()) { S.unconfirmedUntil = 0; S.busy = false; S.cool = 0; log("Trading resumed."); armSoon(); manualUI(); }
    S.cons.forEach(c => { if (!c.sub && !c.subTry) { c.subTry = true; subscribeContract(c).catch(() => { if (++c.subFails >= 8) { log(`Contract ${c.id} could not be retrieved from Deriv — dropped from the list (check your statement).`, "warn"); dropTrade(S.cons, c); contractUI(); } }).finally(() => { c.subTry = false; }); } });
    if (!S.armKey && canArm()) armSoon();
    if (K.type === "HL" && K.hl.mode === "payout" && S.bar && Date.now() - S.bar.at > 100000 && S.armKey && !S.busy) { S.armKey = ""; armSoon(); }   // keep the payout-derived barrier fresh
    if (S.sym && !S.busy && !S.switching && Date.now() - S.lastTick > 10000) {           // stale stream → resubscribe
        S.staleHits++; log(`Tick stream stale (${S.staleHits}) — resubscribing.`, "warn"); S.lastTick = Date.now();
        useMarket(S.sym, true);
    }
}
async function connect() {
    if (S.connecting || wsOpen()) return;
    if (!authValid()) return showLogin("Please sign in with Deriv.");
    S.connecting = true; S.byUser = false; link("mid"); hideLogin();
    try {
        log("Loading accounts…");
        let list = (await rest("/trading/v1/options/accounts", "GET")).data;
        list = (Array.isArray(list) ? list : list ? [list] : []).map(i => ({
            id: i.account_id || i.id || "", type: String(i.account_type || i.type || "demo").toLowerCase(), cur: i.currency || "USD", bal: num(i.balance)
        })).filter(i => i.id);
        if (!list.length) throw new Error("No Options accounts found on this login.");
        S.accounts = list;
        const a = list.find(i => i.id === S.accountId) || list.find(i => i.type === "demo") || list[0];
        Object.assign(S, { accountId: a.id, acctType: a.type, cur: a.cur, bal: a.bal }); ls.set("pw3-acct", a.id); buildAcctSel(); ui();
        const otp = await rest(`/trading/v1/options/accounts/${encodeURIComponent(a.id)}/otp`, "POST");
        if (!otp?.data?.url) throw new Error("WebSocket URL missing from OTP response.");
        await openSocket(otp.data.url);          // OTP is single-use: connect immediately
        S.connecting = false;
        try { await sendWS({ balance: 1, subscribe: 1 }, { timeout: 7000, type: "balance" }); } catch { }
        for (const c of [...S.cons]) { c.sub = null; await subscribeContract(c).catch(() => { }); }
        const first = S.sym || ls.get("pw3-sym", "") || "R_100";
        await useMarket(NAMES[first] ? first : "R_100", true);
        for (const p of [...S.paps]) await paperCatch(p);                               // paper trades keep running through a drop: replay the ticks we missed
        rulesSync(); if (S.cons.length + S.paps.length) log(`Link restored · ${S.cons.length} live + ${S.paps.length} paper trade(s) still tracked`, "info");
        if (AS.on) setTimeout(() => autoSelect("restored"), 2500);
        armSoon(0);
        if (!S.rank.length) scan("startup");
    } catch (e) {
        link("off"); log(`Connection failed → ${e.message}`, "error");
        if (e.auth) { A = null; ls.del("pw3-auth"); showLogin(e.message); }
        else { toast(`Connection failed: ${e.message}`, 4000, "bad"); S.connecting = false; scheduleReconnect(); }
    } finally { S.connecting = false; }
}
function scheduleReconnect() {
    if (S.byUser || S.reconTimer || S.connecting) return;
    S.attempt++;
    const d = Math.round(Math.min(NET.reconMax, NET.reconMs * 2 ** (S.attempt - 1)) * (0.8 + Math.random() * 0.4));
    log(`Reconnecting in ${Math.round(d / 1000)}s…`, "warn");
    S.reconTimer = setTimeout(() => { S.reconTimer = null; if (!S.byUser) connect(); }, d);
}
function closeSocket() {
    S.byUser = true; S.gen++; S.pgen++;
    clearTimeout(S.reconTimer); S.reconTimer = null;
    clearInterval(S.hb); clearInterval(S.health); rejectAll("Disconnected.");
    try { S.ws?.close(); } catch { }
    S.ws = null; S.subTick = S.subCon = null; S.ppSub = {}; S.pp = { RISE: null, FALL: null }; S.armKey = ""; S.sym = null; S.ticks = []; S.res = null;
    link("off"); renderHud(); redraw();
}
async function switchAccount(id) {
    const a = S.accounts.find(x => x.id === id); if (!a || id === S.accountId) return;
    if (S.cons.length || S.busy) { $("acctSel").value = S.accountId; return void toast("Close or finish your open LIVE trades before switching account.", 2600, "bad"); }
    if (a.type === "real" && S.exec === "LIVE" && !confirm("Switch to a REAL account while LIVE execution is on?")) { $("acctSel").value = S.accountId; return; }
    SG.auto && autoOff("ACCOUNT CHANGED");
    S.accountId = id; ls.set("pw3-acct", id);
    closeSocket(); S.byUser = false; await connect();
}
function setExec(v) {
    if (S.busy) return void toast("Executing a trade — one moment.", 1800, "bad");
    if (v === "LIVE" && S.acctType === "real" && !confirm("LIVE execution on a REAL account: trades will use real money. Enable?")) return;
    S.exec = v; ls.set("pw3-exec", v); if (v === "PAPER" && SG.auto) { /* paper auto is fine */ }
    ui(); log(`Execution → ${v}`); armSoon();
}

/* ================================================================
   UI
================================================================ */
function ui() {
    set("acctBal", S.bal > 0 ? money(S.bal) : "—");
    $("execBtns").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.id === (S.exec === "LIVE" ? "liveBtn" : "paperBtn")));
    document.querySelector(".acct").classList.toggle("real", S.acctType === "real" && S.exec === "LIVE");
    const pl = $("kPL"); pl.textContent = money(S.pl); pl.className = S.pl > 0 ? "pos" : S.pl < 0 ? "neg" : "";
    set("kWL", `${S.wins} / ${S.losses}`); set("kTrades", String(S.trades));
    const n = S.wins + S.losses;
    set("kWR", n ? `${(S.wins / n * 100).toFixed(1)}%` : "—"); set("kBE", S.ratio > 0 ? `breakeven ${(100 / S.ratio).toFixed(1)}%` : K.type === "VAN" ? "vanilla: payout per point" : "multiplier: TP/SL driven");
    set("kFill", S.execMs != null ? `${S.execMs} ms` : "—");
    showTradePL();
    $("autoTag").hidden = !SG.auto;
    const ac = $("autoChip"); ac.textContent = SG.auto ? "AUTO ON" : "AUTO OFF"; ac.classList.toggle("on", SG.auto);
    const rv = $("revChip"); rv.textContent = SG.rev ? "⇄ REVERSE ON" : "⇄ REVERSE OFF"; rv.classList.toggle("on", SG.rev);
    $("dStake").value !== String(S.stake) && document.activeElement !== $("dStake") && ($("dStake").value = S.stake);
    const db = $("durBtn"); if (db) db.innerHTML = `⏱ <b>${durText()}</b> ▾`;
    manualUI();
}
function tradePL() {
    const all = [...S.cons, ...S.paps]; if (all.length < 2) return tradePL1();
    let sum = 0, any = false; for (const t of all) { const v = tradePL1(t); if (v !== null) { sum += v; any = true; } } return any ? round2(sum) : null;
}
function tradePL1(tr) {
    const c = tr ? (S.cons.includes(tr) ? tr : null) : S.contract, p = tr ? (S.paps.includes(tr) ? tr : null) : S.paper;
    if (c) return c.profit;
    if (!p) return null;
    if (NOPAY(p.opt.type)) return p.entry === null ? 0 : p.profit;
    const q = lastQ(p.sym);
    if (p.entry === null || q === undefined) return null;
    const w = p.dir === "RISE" ? q > p.entry + p.b : q < p.entry + p.b;
    return w ? p.payout - p.stake : -p.stake;
}
function showTradePL() {                        // TRADE P/L (this trade, live) is kept apart from SESSION P/L (all closed trades)
    const live = tradePL(), v = live ?? S.lastPL, e = $("kTP");
    e.textContent = v === null || v === undefined ? "—" : `${v >= 0 ? "+" : ""}${money(v)}`;
    e.className = v > 0 ? "pos" : v < 0 ? "neg" : "";
    set("kTPl", live !== null ? "LIVE TRADE" : "LAST TRADE");
}
function manualUI() {
    const can = ready() && !atCap() && (!DUAL.on || openRoom() >= 2) && !S.busy && !S.switching && Boolean(S.sym && S.subTick);
    const solving = K.type === "HL" && K.hl.mode === "payout" && !S.pp.RISE && !S.pp.FALL && (S.barP || (S.armKey && !curBar()));
    [["RISE", "mRise", "▲"], ["FALL", "mFall", "▼"]].forEach(([d, id, ic]) => {
        const b = $(id); if (!b) return;
        const p = fresh(d, stake()); b.disabled = !can;
        const sp = b.querySelector("span"); if (sp) sp.textContent = `${ic} ${sideOf(K.type, d)}`;
        const em = b.querySelector("em");
        if (em) em.textContent = p ? (K.type === "MULT" ? `×${K.mult} · ${money(p.ask)}` : K.type === "VAN" ? `premium ${money(p.ask)}` : `${p.ratio.toFixed(2)}x · ${money(p.payout)}`) : solving ? "solving barrier…" : "—";
    });
    const st = $("mStatus");
    st.className = `mst${S.qErr ? " warn" : ""}`;
    st.textContent = !ready() ? "Connect to trade" : atCap() ? (OPN.max > 1 ? `${S.cons.length + S.paps.length}/${OPN.max} trades open` : "Trade running…") : DUAL.on && openRoom() < 2 ? `Both sides need 2 free slots (max ${OPN.max})` : S.switching ? "Switching market…" : S.busy ? "Executing…"
        : S.qErr ? `⚠ ${S.qErr}` : `${S.exec}${S.exec === "LIVE" ? ` · ${S.acctType.toUpperCase()}` : ""} · ${kLabel()} · ${S.sym || "—"}`;
    st.title = S.qErr || "";
    const br = $("barRead");
    if (br) br.textContent = K.type === "HL" ? (K.hl.mode === "payout" ? (S.bar && S.bar.key === barKey() ? `${barStr(true, S.bar.o)} / ${barStr(false, S.bar.o)}` : "…") : `${barStr(true, num(K.hl.barrier, 0.5))} / ${barStr(false, num(K.hl.barrier, 0.5))}`) : "";
}
function renderHud() {
    const T = S.ticks, n = T.length, r = S.res;
    if (n > 1) {
        const d = T[n - 1].q - T[n - 2].q;
        set("symPx", T[n - 1].q.toFixed(dec()));
        const e = $("symDx"); e.textContent = `${d >= 0 ? "▲" : "▼"} ${Math.abs(d).toFixed(dec())}`; e.style.color = d >= 0 ? "var(--up)" : "var(--dn)";
    } else { set("symPx", "—"); set("symDx", ""); }
    if (!V.cx) setRead(n ? n - 1 : -1);
    document.querySelectorAll("#meter .mc").forEach(b => {
        const id = b.dataset.f, row = r?.rows.find(x => x.id === id);
        b.className = `mc ${!row ? "" : row.off ? "off" : row.pass ? "ok" : "no"}${SG.req[id] ? " req" : ""}${TRIGS.includes(id) ? " trg" : ""}`;
        b.title = `${FACT_NAME[id]}${row ? ` — ${row.val}` : ""}\nclick: ${SG.req[id] ? "stop requiring" : "require"} for signals`;
    });
    if (r) {
        $("qBar").style.width = `${r.score}%`; set("qVal", `Q ${r.score}`);
        const h = $("hBias"); h.textContent = `${r.dir > 0 ? "▲ BUY" : "▼ SELL"} BIAS`; h.className = `chip ${r.dir > 0 ? "up" : "dn"}`;
        const b = $("sigBadge"), sg = r.dir > 0 ? "RISE" : "FALL", ex = SG.rev ? (r.dir > 0 ? "FALL" : "RISE") : sg;
        if (r.ok) { b.className = `badge ${ex === "RISE" ? "rise" : "fall"}`; b.textContent = `${sideOf(K.type, sg)} READY${SG.rev ? ` ⇄ ${sideOf(K.type, ex)}` : ""}`; }
        else { const near = r.passed >= r.total - 2; b.className = `badge${near ? " watch" : ""}`; b.textContent = near ? `FORMING ${r.passed}/${r.total}` : "WAITING"; }
    } else {
        $("qBar").style.width = "0"; set("qVal", "Q —"); $("hBias").textContent = "BIAS —"; $("hBias").className = "chip mut"; $("sigBadge").className = "badge"; $("sigBadge").textContent = "WAITING";
    }
}
function setRead(i) {
    const T = S.ticks, e = $("hRead"), tf = TFS[V.tf];
    if (i < 0 || i >= T.length) { e.textContent = "—"; return; }
    const t = T[i], d = new Date(t.e * 1000).toLocaleTimeString([], { hour12: false });
    let src = t, s = `${d}  ${t.q.toFixed(dec())}`;
    if (tf && S.B.length) { const j = clamp(lb(S.B, t.e + 1) - 1, 0, S.B.length - 1); src = S.B[j]; s += `  ·  O ${src.o.toFixed(dec())} H ${src.h.toFixed(dec())} L ${src.l.toFixed(dec())} C ${src.c.toFixed(dec())}`; }
    if (P.emaOn) s += `  ·  EMA${P.ema} ${src.m.toFixed(dec())}`;
    if (P.srOn) s += `  ·  K ${src.k.toFixed(0)} D ${src.dd.toFixed(0)}`;
    if (P.stOn) s += `  ·  ST ${src.sdir > 0 ? "▲" : "▼"}`;
    if (P.bbOn && src.bv) s += `  ·  BB ${src.bl.toFixed(dec())} / ${src.bm.toFixed(dec())} / ${src.bu.toFixed(dec())}  %B ${src.bp.toFixed(2)}`;
    e.textContent = s;
}
const fmtLeft = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)}h ${String(Math.floor(s % 3600 / 60)).padStart(2, "0")}m` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
function contractUI() {
    otRender();
    const c = S.contract, p = S.paper, x = c || p, card = $("tradeCard");
    if (!x) { card.hidden = true; showTradePL(); return; }
    const o = x.opt, kind = o.type;
    card.hidden = false; set("tcSide", `${x.dir === "RISE" ? "▲" : "▼"} ${sideOf(kind, x.dir)}${S.cons.length + S.paps.length > 1 ? ` (+${S.cons.length + S.paps.length - 1})` : ""}${kind === "MULT" ? ` ×${o.mult}` : kind === "VAN" ? ` @${strikeStr(o.strike || 0)}` : ""}`);
    let pct = 0, txt = "";
    if (kind === "MULT") { txt = `${o.tp > 0 ? "TP " + money(o.tp) : "TP off"} · ${o.sl > 0 ? "SL " + money(o.sl) : "SL off"}`; pct = 0; }
    else if (o.unit === "t") { const n = c ? c.ticks : p.n; txt = `${Math.min(n, o.dv)} / ${o.dv} ticks`; pct = n / o.dv * 100; }
    else {
        const start = c ? c.tstart : p.t0, end = c ? (Number.isFinite(c.exp) ? c.exp : c.tstart + c.secs * 1000) : p.t0 + p.secs * 1000;
        txt = `${fmtLeft(end - Date.now())} left`; pct = (Date.now() - start) / Math.max(1, end - start) * 100;
    }
    set("tcN", txt);
    const live = tradePL(), el = $("tcPL");
    if (live === null) { el.textContent = "entering…"; el.className = ""; }
    else { el.textContent = `${live >= 0 ? "+" : ""}${money(live)}`; el.className = live >= 0 ? "pos" : "neg"; }
    $("tcBar").style.width = `${clamp(pct, 0, 100)}%`;
    $("tcSide").className = x.dir === "RISE" ? "pos" : "neg";
    $("tcClose").hidden = !NOPAY(kind) && !(c && c.canSell); $("tcClose").disabled = Boolean(c && c.closing);
    const gl = $("tcGuard"); if (gl) gl.textContent = guardLine(x);
    showTradePL();
}
function renderTrades() {
    const b = $("tradeRows"); if (!b) return; b.innerHTML = "";
    S.hist.forEach(h => {
        const tr = document.createElement("tr"); tr.style.cursor = "default";
        [[new Date(h.t).toLocaleTimeString([], { hour12: false }), ""], [h.sym, ""], [`${h.dir === "RISE" ? "▲" : "▼"} ${KSHORT[h.kind] || ""}${h.src === "auto" ? " A" : ""}`, h.dir === "RISE" ? "up" : "dn"], [money(h.stake), ""], [`${h.profit >= 0 ? "+" : ""}${money(h.profit)}`, h.profit > 0 ? "up" : h.profit < 0 ? "dn" : ""]]
            .forEach(([v, c]) => { const td = document.createElement("td"); td.textContent = v; if (c) td.className = c; tr.appendChild(td); });
        b.appendChild(tr);
    });
}
function setStake(v) {
    S.stake = Math.max(0.35, round2(num(v, S.stake))); ls.set("pw3-stake", S.stake);
    $("dStake").value = S.stake; ui(); armSoon(250);
}
function manualTrade(dir) { if (DUAL.on) executeBoth(); else execute(dir, "manual"); }
/* BOTH SIDES — one press buys the Rise/Higher/Call AND the Fall/Lower/Put with the same stake, duration, barrier and payout, in the same instant.
   Both quotes come from the pre-armed streams (so no wait), both orders go out together, paper trades start on the same tick. */
async function executeBoth() {
    if (S.busy || S.switching || !ready() || !S.sym) return false;
    if (openRoom() < 2) { toast(`Both sides need 2 free slots — raise "max trades open" (now ${OPN.max})`, 3500, "bad"); return false; }
    const rb = riskBlock(); if (rb) { toast(`Risk guard: ${rb}`, 3500, "bad"); log(`Blocked by risk guard · ${rb}`, "warn"); return false; }
    S.busy = true;
    const t0 = performance.now(), st = stake(), last = S.ticks[S.ticks.length - 1], opt = optSnap(), dirs = ["RISE", "FALL"];
    manualUI();
    log(`MANUAL BOTH SIDES ${sideOf(opt.type, "RISE")} + ${sideOf(opt.type, "FALL")} · ${kLabel()} · ${S.sym} · stake ${money(st)} each`, "trade");
    try {
        if (S.exec === "LIVE" && st * 2 > S.bal * 0.95) throw new Error("Both stakes exceed balance protection.");
        const ps = await Promise.all(dirs.map(d => fresh(d, st) || oneShot(d, st)));
        S.ctxNext = mkCtx(undefined, "manual"); if (S.stake > st + 0.004) log(`Stake capped ${money(S.stake)} → ${money(st)} (max ${RG.pct}% of balance)`, "warn");
        dirs.forEach(d => { S.pp[d] = null; if (last) S.marks.push({ k: "buy", e: last.e, q: last.q, dir: d }); });
        if (S.exec === "PAPER") dirs.forEach((d, i) => startPaper(d, ps[i], "manual", opt));
        else {
            const rs = await Promise.allSettled(dirs.map((d, i) => buy(ps[i], "manual", opt).catch(async e => {
                if (S.unconfirmedUntil || /timed out|closed|unavailable/i.test(e.message)) throw e;
                log(`Quote moved (${sideOf(opt.type, d)}) — retrying once on a fresh quote.`, "warn");
                return buy(await oneShot(d, st), "manual", opt);
            })));
            const ok = rs.filter(r => r.status === "fulfilled").length;
            if (!ok) throw rs[0].reason;
            if (ok === 1) { const bad = rs.findIndex(r => r.status === "rejected"); toast(`Only one side opened — ${sideOf(opt.type, dirs[bad])} failed: ${rs[bad].reason.message}`, 4500, "bad"); log(`BOTH SIDES: ${sideOf(opt.type, dirs[bad])} failed → ${rs[bad].reason.message}`, "error"); }
        }
        S.execMs = Math.round(performance.now() - t0); log(`Both sides executed in ${S.execMs} ms`);
        if (!atCap()) { S.busy = false; S.cool = Date.now() + 700; S.sigOk = false; armSoon(); manualUI(); }
        ui(); return true;
    } catch (e) {
        log(`Execution failed → ${e.message}`, "error"); toast(`Not executed: ${e.message}`, 3000, "bad");
        if (!S.unconfirmedUntil) { S.busy = false; S.cool = Date.now() + 2000; }
        armSoon(); manualUI(); return false;
    }
}

/* ---------- trade-option dock: tabs + an option row that reshapes itself per contract family ---------- */
function kSave(structural) { ls.set("pw3-k", K); S.unsup = {}; S.supOk = {}; S.hlToggled = false; S.armFails = 0; S.armBackoff = 0; S.barFailUntil = 0; if (structural) renderDock(); ui(); armSoon(150); reeval(); }
function setKind(t) {
    if (t === K.type) return;
    if (S.busy) return void toast("Executing a trade — one moment.", 1800, "bad");
    K.type = t;
    fixDur(true);                                                                       // keep the same time where the new option allows it, otherwise the nearest legal duration
    S.hlToggled = false; S.armFails = 0; S.armBackoff = 0; S.barFailUntil = 0;                 // Higher/Lower and vanilla have no tick durations
    S.unsup = {}; S.supOk = {}; S.hlSwap = false;
    if (t === "MULT") snapMult();
    S.bar = null; S.qErr = ""; S.ratio = 1.9;
    if (SG.auto) autoOff("TRADE OPTION CHANGED — set its values, then start auto again");
    log(`Trade option → ${kLabel()}`); kSave(true);
}
function setDur(unit, v) {
    const r = unitRange(K.type, unit); if (!r) return void toast(`${KSHORT[K.type]} on ${S.sym} doesn't offer ${UNAME[unit].toLowerCase()}.`, 2600, "bad");
    const n = Math.floor(num(v, K.dv)); if (n < r[0] || n > r[1]) toast(`${UNAME[unit]}: allowed ${r[0]}–${r[1]} — set to ${clamp(n, r[0], r[1])}`, 2600);
    K.unit = unit; K.dv = clamp(n, r[0], r[1]); kSave(true); closeDurPop();
}
function renderDock() {
    $("kindTabs").querySelectorAll("[data-k]").forEach(b => b.classList.toggle("on", b.dataset.k === K.type));
    let h = "";
    if (K.type !== "MULT") h += `<button class="pill" id="durBtn" title="Trade duration — ticks, seconds, minutes, hours">⏱ <b>${durText()}</b> ▾</button>`;
    if (K.type === "RF") h += `<label class="chk eq" title="Equals wins too: CALLE / PUTE"><input type="checkbox" id="optEq"${K.eq ? " checked" : ""}> equals</label>`;
    if (K.type === "HL") {
        h += `<div class="seg" id="barMode"><button data-m="manual" class="${K.hl.mode === "manual" ? "on" : ""}" title="You set the barrier distance">BARRIER</button><button data-m="payout" class="${K.hl.mode === "payout" ? "on" : ""}" title="Barrier is calculated from your target payout for every market">PAYOUT</button></div>`;
        h += K.hl.mode === "manual"
            ? `<label class="ofld" title="Barrier distance from entry (price points). Higher uses +, Lower uses −. Negative = in-the-money.">± <input id="optBar" type="number" step="any" value="${K.hl.barrier}"></label>`
            : `<label class="ofld" title="Target payout multiple of your stake">× <input id="optTgt" type="number" step="0.05" min="1.05" max="10" value="${K.hl.target}"></label>`;
        h += `<span class="rd" id="barRead"></span>`;
    }
    if (K.type === "VAN") {
        h += `<label class="ofld" title="Strike distance from spot in price points (+ above, − below, 0 = at the money). Call pays above the strike, Put below.">STRIKE <input id="optStrike" type="number" step="any" value="${S.strikeUse[S.sym] ?? K.van.strike}"></label>`;
        h += `<span class="rd" id="barRead">vanilla: pays per point beyond the strike</span>`;
    }
    if (K.type === "MULT") {
        h += `<label class="ofld">× <select id="optMult">${multList(S.sym).map(m => `<option${m === K.mult ? " selected" : ""}>${m}</option>`).join("")}</select></label>`;
        h += `<label class="ofld tp">TP $ <input id="optTp" type="number" min="0" step="any" placeholder="off" value="${K.tp || ""}"></label>`;
        h += `<label class="ofld sl">SL $ <input id="optSl" type="number" min="0" step="any" placeholder="off" value="${K.sl || ""}"></label>`;
    }
    $("optRow").innerHTML = h; closeDurPop(); manualUI();
}
function closeDurPop() { $("durPop").hidden = true; }
function openDurPop(unit) {
    const pop = $("durPop"); unit = unit || K.unit; const UN = ["t", "s", "m", "h", "d"];
    const rng = u => unitRange(K.type, u);
    const tabs = UN.filter(u => u !== "d" || rng("d"));                                  // Ticks · Seconds · Minutes · Hours (+ Days where offered)
    if (!rng(unit)) unit = tabs.find(rng) || "s";
    const r = rng(unit), L = limOf(), tt = rng("t"), ss = rng("s");
    const lim = [L && L.t ? `${L.t[0]}–${L.t[1]} ticks` : "no ticks", L && L.s ? `${fmtSecs(L.s[0])} min` : ""].filter(Boolean).join(" · ");
    pop.innerHTML = `<div class="dp-t">${tabs.map(u => `<button data-u="${u}" class="${u === unit ? "on" : ""}${rng(u) ? "" : " off"}" ${rng(u) ? "" : 'style="opacity:.4"'}>${UNAME[u]}</button>`).join("")}</div>
      ${r ? `<div class="dp-g">${DPRE[unit].filter(v => v >= r[0] && v <= r[1]).map(v => `<button data-v="${v}" data-u="${unit}" class="${K.unit === unit && K.dv === v ? "on" : ""}">${v}</button>`).join("")}</div>
      <div class="dp-c"><input id="dpCustom" type="number" min="${r[0]}" max="${r[1]}" placeholder="${r[0]}–${r[1]} ${UNAME[unit].toLowerCase()}" inputmode="numeric"><button data-u="${unit}" id="dpSet">SET</button></div>`
        : `<div class="dp-n" style="padding:10px 6px;color:var(--mut)">${UNAME[unit]} are not offered for ${{ RF: "Rise/Fall", HL: "Higher/Lower", VAN: "Vanilla" }[K.type]} on ${S.sym}.</div>`}
      <div class="dp-n" style="font-size:11px;color:var(--mut);padding:6px 4px 0">${{ RF: "Rise/Fall", HL: "Higher/Lower", VAN: "Vanilla" }[K.type]} on ${S.sym} — <b>${lim}</b> <span style="opacity:.7">(${limSrc()})</span> · 1 tick ≈ ${tickSec()} s</div>`;
    pop.hidden = false;
}

/* ---------- drawer panels (generated from schemas) ---------- */
const PSCHEMA = [
    { g: "EMA LINE", on: "emaOn", f: [["ema", "Period", 3, 200, 1]] },
    { g: "SUPPLY / DEMAND ZONES", on: "zOn", f: [["zoneW", "Zone width σ", 0.3, 6, 0.1], ["zoneImp", "Impulse σ", 1, 12, 0.5]] },
    { g: "STOCHASTIC RSI", on: "srOn", f: [["rsi", "RSI length", 2, 50, 1], ["stoch", "Stoch length", 2, 50, 1], ["k", "%K smooth", 1, 10, 1], ["d", "%D smooth", 1, 10, 1]] },
    { g: "SUPERTREND (ST line)", on: "stOn", f: [["atr", "ATR length", 3, 100, 1], ["mul", "Multiplier", 1, 10, 0.5]] },
    { g: "BOLLINGER BANDS", on: "bbOn", f: [["bbN", "Period (SMA)", 2, 200, 1], ["bbK", "Std. deviations", 0.5, 5, 0.1]] }
];
const SSCHEMA = [["z5Min", "Main trend z ≥", 0.2, 4, 0.1], ["z1Min", "Short trend z ≥", 0, 3, 0.1], ["holdMin", "Steps held before cross", 1, 10, 1], ["crossMin", "Cross strength σ", 0, 2, 0.05],
["crossWin", "EMA cross window", 1, 6, 1], ["dualWin", "EMA+ST window", 3, 30, 1], ["zWin", "Zone break window", 2, 20, 1], ["maxFlips", "Max chop flips", 0, 12, 1], ["volCap", "Volatility ceiling", 1, 4, 0.1], ["volMin", "Volatility floor", 0.1, 1.5, 0.05],
["zoneRoom", "Zone room ×", 0, 4, 0.1], ["srLow", "StochRSI zone", 10, 45, 5], ["bbRoom", "BB room (max %B to buy)", 0.5, 1, 0.05], ["minQ", "Min score Q", 0, 100, 5]];
const AFIELDS = [["cooldown", "Cooldown (s)", 0, 600, 1], ["maxTrades", "Max auto trades (0=∞)", 0, 999, 1], ["takeProfit", "Session take profit $", 1, 99999, 1], ["maxLoss", "Session max loss $", -99999, -1, 1], ["minPayout", "Min payout ×", 1, 3, 0.01]];
const nf = (attr, f) => `<label>${f[1]}<input type="number" data-${attr}="${f[0]}" min="${f[2]}" max="${f[3]}" step="${f[4]}"></label>`;
const chkBox = id => `<label class="chk"><input type="checkbox" data-req="${id}"> ${FACT_NAME[id]}</label>`;
function buildPanes() {
    let h = `<p class="note">Indicators and signals run on the <b>chart timeframe you are viewing</b> (ticks or candles). The contract itself settles on the option you set under the chart.</p>`;
    PSCHEMA.forEach(s => { h += `<div class="ig"><label class="switch"><input type="checkbox" data-p="${s.on}"><span></span> ${s.g}</label><div class="grid2">${s.f.map(f => nf("p", f)).join("")}</div></div>`; });
    h += `<label class="switch"><input type="checkbox" data-p="marks"><span></span> Show signal / entry markers</label><button id="pReset" class="btn full">RESET INDICATORS</button>`;
    $("paneInd").innerHTML = h;
    $("paneInd").addEventListener("change", ev => {
        const e = ev.target, k = e.dataset.p; if (!k) return;
        P[k] = e.type === "checkbox" ? e.checked : clamp(num(e.value, P0[k]), num(e.min, -1e9), num(e.max, 1e9));
        applyParams();
    });
    $("pReset").onclick = () => { Object.assign(P, P0); applyParams(); };
    h = `<label>Preset<select id="sgPreset"><option>SAFE</option><option>BALANCED</option><option>FAST</option><option>CUSTOM</option></select></label>
      <label class="switch rev"><input type="checkbox" id="sgRev"><span></span> ⇄ REVERSE signals <small>buy signal opens a SELL, sell signal opens a BUY</small></label>
      <p class="note">A signal fires when its <b>trigger</b> event happens and every ticked <b>confirmation</b> passes. Tap the chips on the chart to tick / untick them too.</p>
      <div class="sub">TRIGGERS · the entry event</div><div class="reqs">${TRIGS.map(chkBox).join("")}</div>
      <label>Trigger logic<select data-sgs="trigMode"><option value="ALL">ALL ticked triggers together</option><option value="ANY">ANY one ticked trigger</option></select></label>
      <label>Zone-play mode<select data-sgs="zpMode"><option value="BOTH">Breaks + zone entries</option><option value="BREAK">Breaks (and retests) only</option><option value="ENTRY">Entering a zone only</option></select></label>
      <p class="note"><b>EMA</b> = price crosses the EMA in the trend direction. <b>EMA+ST</b> = price crosses the EMA <i>and</i> the ST line the same way (up → buy, down → sell). <b>ZONE▸</b> = supply/demand break, retest, or the moment price enters a zone.</p>
      <div class="sub">CONFIRMATIONS</div><div class="reqs">${FACT.filter(([id]) => !TRIGS.includes(id)).map(([id]) => chkBox(id)).join("")}</div>
      <div class="sub">THRESHOLDS</div><div class="grid2">${SSCHEMA.map(f => nf("sg", f)).join("")}</div>
      <div class="sub">AUTO ENTRY</div>
      <label class="switch"><input type="checkbox" id="sgAuto"><span></span> Auto-enter when a signal fires</label>
      <label class="switch"><input type="checkbox" data-sg="sound"><span></span> Sound alerts</label>
      <div class="grid2">${AFIELDS.map(f => nf("sg", f)).join("")}</div>
      <p class="note">Auto trades exactly the option set under the chart (Rise/Fall, Higher/Lower or Multiplier + its duration / barrier / TP / SL). Changing the option type stops auto; set its values and start auto again. Session limits above apply to the SESSION P/L.</p>`;
    $("paneSig").innerHTML = h;
    $("paneSig").addEventListener("change", ev => {
        const e = ev.target;
        if (e.id === "sgPreset") return applyPreset(e.value);
        if (e.id === "sgAuto") return setAuto(e.checked);
        if (e.id === "sgRev") { SG.rev = e.checked; return sgChanged(false); }
        if (e.dataset.sgs) { SG[e.dataset.sgs] = e.value; return sgChanged(false); }
        if (e.dataset.req) { SG.req[e.dataset.req] = e.checked ? 1 : 0; return sgChanged(); }
        const k = e.dataset.sg; if (!k) return;
        SG[k] = e.type === "checkbox" ? e.checked : clamp(num(e.value, SG[k]), num(e.min, -1e9), num(e.max, 1e9));
        sgChanged(SIGKEYS.includes(k));
    });
    syncPInd(); syncPSig();
}
function syncPInd() {
    document.querySelectorAll("#paneInd [data-p]").forEach(e => { const v = P[e.dataset.p]; if (e.type === "checkbox") e.checked = Boolean(v); else e.value = v; });
    [["tgEma", "emaOn"], ["tgZones", "zOn"], ["tgSr", "srOn"], ["tgSt", "stOn"], ["tgBb", "bbOn"]].forEach(([id, k]) => $(id) && $(id).classList.toggle("on", Boolean(P[k])));
    V.ema = P.emaOn; V.zones = P.zOn; V.sr = P.srOn; V.st = P.stOn; V.bb = P.bbOn;
}
function syncPSig() {
    $("sgPreset").value = SG.preset; $("sgAuto").checked = SG.auto; $("sgRev").checked = SG.rev;
    document.querySelectorAll("#paneSig [data-req]").forEach(e => { e.checked = Boolean(SG.req[e.dataset.req]); });
    document.querySelectorAll("#paneSig [data-sg]").forEach(e => { const v = SG[e.dataset.sg]; if (e.type === "checkbox") e.checked = Boolean(v); else e.value = v; });
    document.querySelectorAll("#paneSig [data-sgs]").forEach(e => { e.value = SG[e.dataset.sgs]; });
    $("autoTag").hidden = !SG.auto;
    const rv = $("revChip"); if (rv) { rv.textContent = SG.rev ? "⇄ REVERSE ON" : "⇄ REVERSE OFF"; rv.classList.toggle("on", SG.rev); }
}
function openDrawer(tab) {
    const d = $("drawer"), cur = d.dataset.tab;
    if (!d.hidden && cur === tab) { d.hidden = true; }
    else { d.hidden = false; d.dataset.tab = tab; }
    document.querySelectorAll("#drTabs [data-tab]").forEach(b => b.classList.toggle("on", !d.hidden && b.dataset.tab === tab));
    document.querySelectorAll(".pane").forEach(p => p.classList.toggle("on", !d.hidden && p.id === `pane${{ ind: "Ind", sig: "Sig", log: "Log", trades: "Trades", learn: "Learn", lab: "Lab", rules: "Rules", test: "Test", scan: "Scan", guard: "Guard" }[tab]}`));
    document.querySelectorAll("#panBtns [data-pan]").forEach(b => b.classList.toggle("on", !d.hidden && b.dataset.pan === tab));
    if (!d.hidden) $("rankP").hidden = true;
    if (tab === "learn") renderLearn();
    if (tab === "lab") labRender();
    if (tab === "rules") renderRules(); if (tab === "test" || tab === "scan") renderTest(); if (tab === "guard") guardRender();
    setTimeout(redraw, 30);
}
function buildMeter() {
    const m = $("meter"); m.innerHTML = "";
    FACT.forEach(([id, lab]) => { const b = document.createElement("button"); b.className = "mc"; b.dataset.f = id; b.innerHTML = `<i></i><span>${lab}</span>`; m.appendChild(b); });
    m.addEventListener("click", ev => { const b = ev.target.closest(".mc"); if (!b) return; const f = b.dataset.f; SG.req[f] = SG.req[f] ? 0 : 1; sgChanged(); });
}

/* ================================================================
   CHART
================================================================ */
function redraw() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); }
function buildCandles(T, tf, tL, tR) {
    const out = [], i0 = lb(T, Math.floor(tL / tf) * tf), i1 = Math.min(T.length, lb(T, tR + 1));
    let cur = null;
    for (let i = i0; i < i1; i++) {
        const t = T[i], b = Math.floor(t.e / tf) * tf;
        if (!cur || cur.t !== b) { if (cur) out.push(cur); cur = { t: b, o: t.q, h: t.q, l: t.q, c: t.q }; }
        else { if (t.q > cur.h) cur.h = t.q; if (t.q < cur.l) cur.l = t.q; cur.c = t.q; }
    }
    if (cur) out.push(cur);
    return out;
}
const zmax = () => { const T = series(); const sp = T && T.length > 2 ? T[T.length - 1].e - T[0].e : 0; return Math.max(60000, sp * 1.15); };
const NICE = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 28800];
function draw() {
    const cv = $("chart"); if (!cv) return;
    const rc = cv.getBoundingClientRect(); if (rc.width < 10 || rc.height < 10) return;
    const dpr = window.devicePixelRatio || 1, pw = Math.round(rc.width * dpr), ph = Math.round(rc.height * dpr);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = rc.width, H = rc.height; g.clearRect(0, 0, W, H);
    g.font = "600 11px ui-monospace,Menlo,Consolas,monospace";
    const T = S.ticks, tfs = TFS[V.tf], SR = tfs ? S.B : T, bo = tfs ? tfs / 2 : 0;
    if (tfs && T.length >= 3 && SR.length < 3) { g.fillStyle = "#8696b8"; g.fillText("Loading candles…", 60, H / 2); G = null; return; }
    if (T.length < 3) { g.fillStyle = "#8696b8"; g.fillText(ready() ? "Loading ticks…" : "Sign in / connect to stream a market.", 60, H / 2); G = null; return; }

    const L = 46, R = 74, Tp = W < 760 ? 78 : 50, B = 22, subOn = P.srOn && V.sr, subH = subOn ? Math.round((H - Tp - B) * 0.2) : 0, gap = subOn ? 8 : 0;
    const PW = W - L - R, PH = H - Tp - B - subH - gap, subTop = Tp + PH + gap;
    const last = T[T.length - 1].e, span = V.span, maxOff = Math.max(0, last - T[0].e - span * 0.25);
    V.off = clamp(V.off, 0, maxOff);
    const tR = last + span * 0.08 - V.off, tL = tR - span;
    const X = e => L + PW * (e - tL) / span;
    const i0 = Math.max(0, lb(SR, tL - bo) - 1), i1 = Math.min(SR.length, lb(SR, tR - bo) + 1), step = Math.max(1, Math.ceil((i1 - i0) / (PW * 1.2)));
    let lo = Infinity, hi = -Infinity, cds = null;
    if (tfs) { cds = []; for (let i = i0; i < i1; i++) { const b = SR[i]; cds.push({ t: b.e, o: b.o, h: b.h, l: b.l, c: b.c }); } cds.forEach(c => { if (c.l < lo) lo = c.l; if (c.h > hi) hi = c.h; }); }
    for (let i = i0; i < i1; i++) {
        const t = SR[i];
        if (!tfs) { if (t.q < lo) lo = t.q; if (t.q > hi) hi = t.q; }
        if (V.ema) { if (t.m < lo) lo = t.m; if (t.m > hi) hi = t.m; }
    }
    const ent = S.contract?.entry ?? S.paper?.entry;
    if (Number.isFinite(ent)) { lo = Math.min(lo, ent); hi = Math.max(hi, ent); }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = T[T.length - 1].q - 1; hi = lo + 2; }
    const pad = (hi - lo) * 0.14 || 1; lo -= pad; hi += pad;
    /* keep the live price well inside the chart (between 34% and 66% of the height) — never glued to the top/bottom edge, however low or high it sits in the visible range */
    { const lq = tfs ? SR[SR.length - 1].c : SR[SR.length - 1].q, BAND = 0.34;
        if (SR.length && last <= tR + 1 && Number.isFinite(lq) && hi > lo) { const f = (lq - lo) / (hi - lo); if (f > 1 - BAND) hi = lo + (lq - lo) / (1 - BAND); else if (f < BAND) lo = hi - (hi - lq) / (1 - BAND); } }
    if (V.ys !== 1) { const mid = (lo + hi) / 2, half = (hi - lo) / 2 * V.ys; lo = mid - half; hi = mid + half; }
    const Y = p => Tp + PH * (1 - (p - lo) / (hi - lo));
    G = { L, R, Tp, B, W, H, PW, PH, subTop, subH, tL, tR, lo, hi, span, X, Y, ex: x => tL + (x - L) / PW * span, py: y => lo + (1 - (y - Tp) / PH) * (hi - lo) };

    // grid + axes
    g.lineWidth = 1; g.strokeStyle = "rgba(120,150,210,.09)"; g.fillStyle = "#8696b8";
    for (let k = 0; k <= 5; k++) { const v = lo + (hi - lo) * k / 5, y = Y(v); g.beginPath(); g.moveTo(L, y); g.lineTo(W - R, y); g.stroke(); g.fillText(v.toFixed(dec()), W - R + 6, y + 4); }
    const stp = NICE.find(s => s >= span / 7) || 7200, fmt = { hour12: false, hour: "2-digit", minute: "2-digit", second: stp < 60 ? "2-digit" : undefined };
    for (let t = Math.ceil(tL / stp) * stp; t < tR; t += stp) {
        const x = X(t); if (x < L || x > W - R) continue;
        g.beginPath(); g.moveTo(x, Tp); g.lineTo(x, subTop + subH); g.stroke();
        g.fillText(new Date(t * 1000).toLocaleTimeString([], fmt), x - 16, H - 6);
    }

    g.save(); g.beginPath(); g.rect(L, Tp, PW, PH); g.clip();
    // supply / demand zones
    if (V.zones && P.zOn) S.zones.forEach(z => {
        const x0 = Math.max(L, X(z.e0)); if (x0 >= W - R) return;
        const y1 = Y(z.hi), y2 = Y(z.lo); if (y2 < Tp || y1 > Tp + PH) return;
        const sup = z.t === "S", c = sup ? "255,77,109" : "34,227,161";
        g.fillStyle = `rgba(${c},.13)`; g.fillRect(x0, y1, W - R - x0, y2 - y1);
        g.strokeStyle = `rgba(${c},.6)`; g.beginPath(); const ye = sup ? y1 : y2; g.moveTo(x0, ye); g.lineTo(W - R, ye); g.stroke();
        g.fillStyle = `rgba(${c},.95)`; g.fillText(sup ? "SUPPLY" : "DEMAND", x0 + 4, sup ? y1 + 11 : y2 - 4);
    });
    // trade tint + entry line
    const x = S.contract || S.paper;
    if (x && Number.isFinite(ent)) {
        const ye = Y(ent), xe = Number.isFinite(x.ee) ? clamp(X(x.ee), L, W - R) : L, rise = x.dir === "RISE";
        g.fillStyle = "rgba(34,227,161,.07)"; rise ? g.fillRect(xe, Tp, W - R - xe, ye - Tp) : g.fillRect(xe, ye, W - R - xe, Tp + PH - ye);
        g.fillStyle = "rgba(255,77,109,.07)"; rise ? g.fillRect(xe, ye, W - R - xe, Tp + PH - ye) : g.fillRect(xe, Tp, W - R - xe, ye - Tp);
        g.setLineDash([8, 5]); g.strokeStyle = "#22d3ee"; g.lineWidth = 1.2; g.beginPath(); g.moveTo(L, ye); g.lineTo(W - R, ye); g.stroke(); g.setLineDash([]);
        g.fillStyle = "#22d3ee"; g.fillText(`ENTRY · ${x.dir}`, L + 6, ye - 5);
    }
    // price series
    if (!tfs) {
        const cnt = i1 - i0;
        const grad = g.createLinearGradient(0, Tp, 0, Tp + PH); grad.addColorStop(0, "rgba(34,211,238,.26)"); grad.addColorStop(1, "rgba(34,211,238,0)");
        g.beginPath(); g.moveTo(X(T[i0].e), Tp + PH);
        for (let i = i0; i < i1; i += step) g.lineTo(X(T[i].e), Y(T[i].q));
        g.lineTo(X(T[i1 - 1].e), Y(T[i1 - 1].q)); g.lineTo(X(T[i1 - 1].e), Tp + PH); g.closePath(); g.fillStyle = grad; g.fill();
        g.lineWidth = 2.2; g.lineJoin = "round";
        if (cnt > 500) { g.strokeStyle = "#22d3ee"; g.beginPath(); for (let i = i0; i < i1; i += step) (i === i0 ? g.moveTo(X(T[i].e), Y(T[i].q)) : g.lineTo(X(T[i].e), Y(T[i].q))); g.stroke(); }
        else for (let i = i0 + 1; i < i1; i++) { g.strokeStyle = T[i].q >= T[i - 1].q ? "#22e3a1" : "#ff4d6d"; g.beginPath(); g.moveTo(X(T[i - 1].e), Y(T[i - 1].q)); g.lineTo(X(T[i].e), Y(T[i].q)); g.stroke(); }
    } else {
        const cw = Math.max(1, PW * tfs / span * 0.7);
        cds.forEach(c => {
            const cx = X(c.t + tfs / 2), col = c.c >= c.o ? "#22e3a1" : "#ff4d6d";
            g.strokeStyle = g.fillStyle = col; g.lineWidth = 1;
            g.beginPath(); g.moveTo(cx, Y(c.h)); g.lineTo(cx, Y(c.l)); g.stroke();
            const yo = Y(c.o), yc = Y(c.c); g.fillRect(cx - cw / 2, Math.min(yo, yc), cw, Math.max(1, Math.abs(yo - yc)));
        });
    }
    // Bollinger Bands (fill + upper / lower, dashed basis)
    if (V.bb && P.bbOn) {
        let a = -1; const pts = [];
        for (let i = i0; i < i1; i += step) { const t = SR[i]; if (t.bv) pts.push(t); }
        if (pts.length > 1) {
            g.beginPath(); pts.forEach((t, k) => (k ? g.lineTo(X(t.e + bo), Y(t.bu)) : g.moveTo(X(t.e + bo), Y(t.bu)))); for (let k = pts.length - 1; k >= 0; k--) g.lineTo(X(pts[k].e + bo), Y(pts[k].bl)); g.closePath();
            g.fillStyle = "rgba(56,189,248,.07)"; g.fill();
            g.lineWidth = 1.3; g.strokeStyle = "rgba(56,189,248,.85)"; [["bu"], ["bl"]].forEach(([k]) => { g.beginPath(); pts.forEach((t, n) => (n ? g.lineTo(X(t.e + bo), Y(t[k])) : g.moveTo(X(t.e + bo), Y(t[k])))); g.stroke(); });
            g.setLineDash([4, 4]); g.lineWidth = 1; g.strokeStyle = "rgba(56,189,248,.55)"; g.beginPath(); pts.forEach((t, n) => (n ? g.lineTo(X(t.e + bo), Y(t.bm)) : g.moveTo(X(t.e + bo), Y(t.bm)))); g.stroke(); g.setLineDash([]);
        }
    }
    // Supertrend (runs coloured by direction)
    if (V.st && P.stOn) {
        g.lineWidth = 1.6; let run = null;
        const flush = () => { if (run) { g.stroke(); run = null; } };
        for (let i = i0; i < i1; i += step) {
            const t = SR[i], px = X(t.e + bo), py = Y(t.st);
            if (!run || run.d !== t.sdir) { flush(); g.strokeStyle = t.sdir > 0 ? "rgba(34,227,161,.75)" : "rgba(255,77,109,.75)"; g.beginPath(); g.moveTo(px, py); run = { d: t.sdir }; }
            else g.lineTo(px, py);
        }
        flush();
    }
    // EMA (the exact line the strategy trades)
    if (V.ema && P.emaOn) {
        g.strokeStyle = "#c4b5fd"; g.lineWidth = 1.8; g.beginPath();
        for (let i = i0; i < i1; i += step) (i === i0 ? g.moveTo(X(SR[i].e + bo), Y(SR[i].m)) : g.lineTo(X(SR[i].e + bo), Y(SR[i].m)));
        g.stroke();
    }
    // drawings
    (D.items[S.sym] || []).forEach(d => drawItem(g, d, false));
    if (D.tmp) { const t = D.tmp, cur = t.cur || { x: X(t.e1), y: Y(t.p1) }; drawItem(g, { t: t.t, e1: t.e1, p1: t.p1, e2: G.ex(cur.x), p2: G.py(cur.y), ...dStyle() }, true); }
    // markers
    if (P.marks) S.marks.forEach(m => {
        const mx = X(m.e), my = Y(m.q); if (mx < L - 10 || mx > W - R + 10) return;
        if (m.k === "sig" || m.k === "buy") {
            const up = m.dir === "RISE", s = m.k === "buy" ? 1 : 0.8; g.fillStyle = g.strokeStyle = up ? "#22e3a1" : "#ff4d6d"; g.lineWidth = 1.6;
            g.beginPath(); g.moveTo(mx, up ? my + 5 : my - 5); g.lineTo(mx - 7 * s, up ? my + 17 : my - 17); g.lineTo(mx + 7 * s, up ? my + 17 : my - 17); g.closePath();
            m.k === "buy" ? g.fill() : g.stroke();
        } else {
            g.fillStyle = m.res === "W" ? "#22e3a1" : m.res === "L" ? "#ff4d6d" : "#8696b8";
            g.beginPath(); g.arc(mx, my, 8, 0, 7); g.fill(); g.fillStyle = "#04101f"; g.fillText(m.res, mx - 4, my + 4);
        }
    });
    if (STR.marks) { const SR2 = series(); if (SR2.length > 60) { structSync(SR2); const mk = SR2.st ? SR2.st.mk : []; g.font = "700 9px ui-monospace,Menlo,Consolas,monospace";
        const lastX = [-99, -99]; for (const m of mk) { const mx = X(m.e); if (mx < L - 10 || mx > W - R + 10) continue; if (!STR.hhll && /^(HH|HL|LH|LL)$/.test(m.t)) continue; if (!STR.sweep && m.t === "SWEEP") continue; if (!STR.dbl && /^D[BT]$/.test(m.t)) continue; if (!STR.bos && /^(BOS|CHoCH)$/.test(m.t)) continue;
            if (mx - lastX[m.up] < 26) continue; lastX[m.up] = mx;
            const my = Y(m.p); g.fillStyle = m.t === "SWEEP" ? "#a78bfa" : /^D[BT]$/.test(m.t) ? "#ffb84d" : /^(BOS|CHoCH)$/.test(m.t) ? "#38d6ff" : /^(HH|HL)$/.test(m.t) ? "#22e3a1" : "#ff7a90";
            g.fillText(m.t, mx - 8, m.up ? my - 5 : my + 12); } } }
    if (CBS.show) { const CBB = cbSrc(); if (CBB) { cbSync(CBB); const cc = CBB.cb; if (cc) {
        g.font = "700 9px ui-monospace,Menlo,Consolas,monospace"; const AB = { DEMAND: "DEM", SUPPLY: "SUP", SUPPORT_WALL: "S-WALL", RESISTANCE_WALL: "R-WALL", CONSOLIDATION: "BOX" };
        for (const z of cc.zones) { const x1 = Math.max(L, X(z.time)), y1 = Y(z.top), y2 = Y(z.bottom); if (!(x1 < W - R) || !Number.isFinite(y1) || !Number.isFinite(y2)) continue;
            const col = z.dir > 0 ? "34,227,161" : z.dir < 0 ? "255,77,109" : "150,170,210", hh = Math.max(2, y2 - y1);
            g.fillStyle = `rgba(${col},${z.kind.endsWith("WALL") ? 0.14 : 0.09})`; g.fillRect(x1, y1, W - R - x1, hh); g.strokeStyle = `rgba(${col},.5)`; g.setLineDash(z.kind === "CONSOLIDATION" ? [4, 3] : []); g.lineWidth = 1; g.strokeRect(x1, y1, W - R - x1, hh); g.setLineDash([]);
            g.fillStyle = `rgba(${col},.95)`; g.fillText(`CB ${AB[z.kind] || z.kind} ${Math.round(z.strength || 0)}`, x1 + 3, y1 + 10); }
        for (const m of cc.marks) { const mx = X(m.e), my = Y(m.p); if (mx < L - 10 || mx > W - R + 10 || !Number.isFinite(my)) continue; const up = m.dir > 0; g.fillStyle = up ? "#22e3a1" : "#ff4d6d";
            g.beginPath(); g.moveTo(mx, up ? my + 7 : my - 7); g.lineTo(mx - 6, up ? my + 18 : my - 18); g.lineTo(mx + 6, up ? my + 18 : my - 18); g.closePath(); g.fill(); g.fillText(`CB ${m.score}`, mx - 12, up ? my + 29 : my - 22); } } } }
    g.restore();

    // StochRSI sub-panel
    if (subOn) {
        const Y2 = v => subTop + subH * (1 - v / 100);
        g.fillStyle = "rgba(120,150,210,.05)"; g.fillRect(L, Y2(80), PW, Y2(20) - Y2(80));
        g.strokeStyle = "rgba(120,150,210,.18)"; g.setLineDash([3, 4]);
        [20, 50, 80].forEach(v => { g.beginPath(); g.moveTo(L, Y2(v)); g.lineTo(W - R, Y2(v)); g.stroke(); g.fillStyle = "#8696b8"; g.fillText(String(v), W - R + 6, Y2(v) + 4); });
        g.setLineDash([]); g.strokeStyle = "rgba(120,150,210,.25)"; g.strokeRect(L, subTop, PW, subH);
        g.save(); g.beginPath(); g.rect(L, subTop, PW, subH); g.clip(); g.lineWidth = 1.4;
        [["dd", "#fbbf24"], ["k", "#22d3ee"]].forEach(([key, col]) => {
            g.strokeStyle = col; g.beginPath();
            for (let i = i0; i < i1; i += step) (i === i0 ? g.moveTo(X(SR[i].e + bo), Y2(SR[i][key])) : g.lineTo(X(SR[i].e + bo), Y2(SR[i][key])));
            g.stroke();
        });
        g.restore(); g.fillStyle = "#8696b8"; g.fillText(`StochRSI ${P.rsi}·${P.stoch}·${P.k}·${P.d}`, L + 6, subTop + 12);
    }

    // live price line + tag + glow
    const lq = T[T.length - 1].q, ly = Y(lq), up = lq >= T[T.length - 2].q;
    if (ly >= Tp && ly <= Tp + PH) {
        g.setLineDash([2, 4]); g.strokeStyle = up ? "rgba(34,227,161,.7)" : "rgba(255,77,109,.7)"; g.beginPath(); g.moveTo(L, ly); g.lineTo(W - R, ly); g.stroke(); g.setLineDash([]);
        g.fillStyle = up ? "#22e3a1" : "#ff4d6d"; g.fillRect(W - R + 1, ly - 9, R - 2, 18);
        g.fillStyle = "#04101f"; g.fillText(lq.toFixed(dec()), W - R + 5, ly + 4);
        if (!tfs && X(T[T.length - 1].e) <= W - R) {
            g.shadowColor = "#22d3ee"; g.shadowBlur = 14; g.fillStyle = "#fff"; g.beginPath(); g.arc(X(T[T.length - 1].e), ly, 4.5, 0, 7); g.fill(); g.shadowBlur = 0;
        }
    }
    // crosshair
    if (V.cx && V.cx.x >= L && V.cx.x <= W - R && V.cx.y >= Tp && V.cx.y <= Tp + PH) {
        const { x: cx, y: cy } = V.cx; g.strokeStyle = "rgba(230,236,255,.35)"; g.setLineDash([4, 4]);
        g.beginPath(); g.moveTo(cx, Tp); g.lineTo(cx, subTop + subH); g.moveTo(L, cy); g.lineTo(W - R, cy); g.stroke(); g.setLineDash([]);
        g.fillStyle = "#e6ecff"; g.fillRect(W - R + 1, cy - 9, R - 2, 18); g.fillStyle = "#04101f"; g.fillText(G.py(cy).toFixed(dec()), W - R + 5, cy + 4);
        const et = G.ex(cx); g.fillStyle = "#e6ecff"; g.fillRect(cx - 28, H - B + 1, 56, 16); g.fillStyle = "#04101f";
        g.fillText(new Date(et * 1000).toLocaleTimeString([], { hour12: false }), cx - 25, H - 9);
    }
    if (V.off > 0) { g.fillStyle = "rgba(251,191,36,.95)"; g.fillText("◀ history — double-click or LIVE ▸ to return", L + 8, Tp + 14); }
    if (D.tool !== "cursor") { g.fillStyle = "rgba(34,211,238,.95)"; g.fillText(`DRAW: ${{ h: "horizontal line", v: "vertical line (time)", l: "trend ray (2 clicks)", r: "box (2 clicks)", m: "measure ticks · seconds · points (2 clicks)", f: "fib retracement (2 clicks)", p: "paint — tap a drawing", x: "eraser" }[D.tool]} · Esc to cancel`, L + 8, Tp + PH - 8); }
}
function rayEnd(x1, y1, x2, y2) {
    if (!G || x2 === x1) return [x2, y2];
    const xe = G.W - G.R, k = (y2 - y1) / (x2 - x1);
    return x2 > x1 ? [xe, y1 + k * (xe - x1)] : [x2, y2];
}
/* ---------- drawings: colours, styles, measuring (ticks · seconds · points) ---------- */
const PAL = ["#fbbf24", "#22d3ee", "#f0abfc", "#34d399", "#fb7185", "#60a5fa", "#fb923c", "#e5e7eb"];
const DST = Object.assign({ c: 0, w: 1.5, s: "solid" }, ls.get("pw3-drst", {}));
const dStyle = () => ({ c: PAL[DST.c % PAL.length], w: DST.w, s: DST.s });
const minDur = () => { const L = limOf(); return L ? { t: L.t ? L.t[0] : 0, s: L.s ? L.s[0] : 0 } : { t: 0, s: 0 }; };           // minimum contract length for the option you have selected
const FIBS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
function pill(g, x, y, text, col, right) {                                        // small rounded label with a dark readable text
    g.save(); g.font = "700 10px ui-monospace,Menlo,Consolas,monospace"; const w = g.measureText(text).width + 10, h = 16, x0 = right ? x - w : x, y0 = y - h / 2;
    g.fillStyle = rgba(col, 0.92); g.beginPath(); g.roundRect ? g.roundRect(x0, y0, w, h, 5) : g.rect(x0, y0, w, h); g.fill();
    g.fillStyle = "#06101c"; g.textBaseline = "middle"; g.fillText(text, x0 + 5, y0 + h / 2 + 0.5); g.restore();
}
function spanInfo(e1, e2) {                                                         // ticks + seconds between two moments, and how that compares with the option's minimum
    const secs = Math.abs(e2 - e1), ts = tickSec(), ticks = Math.round(secs / ts), m = minDur();
    const okT = m.t > 0 && ticks >= m.t, okS = m.s > 0 && secs >= m.s, mn = [m.t ? `${m.t}t` : "", m.s ? (m.s >= 3600 ? `${m.s / 3600}h` : `${m.s}s`) : ""].filter(Boolean).join(" / ") || "none";
    return { secs, ticks, txt: `${ticks}t · ${secs >= 120 ? fmtLeft(secs * 1000) : Math.round(secs) + "s"}`, min: `min ${mn}`, fits: m.t === 0 && m.s === 0 ? true : (okT || okS), mine: `${durLabel()}` };
}
const dPts = v => (Math.abs(v) >= 100 ? v.toFixed(2) : v.toFixed(Math.max(2, dec())));
function drawItem(g, d, prev) {
    const { X, Y, L, W, R, Tp, PH } = G, col = d.c || { h: "#fbbf24", l: "#f0abfc", r: "#22d3ee", v: "#fbbf24", m: "#34d399", f: "#f0abfc" }[d.t] || "#fbbf24";
    const dash = prev ? [4, 4] : d.s === "dash" ? [9, 5] : d.s === "dot" ? [2, 4] : [];
    g.lineWidth = d.w || 1.5; g.setLineDash(dash); g.strokeStyle = col; g.fillStyle = col; g.lineCap = "round";
    const last = S.ticks.length ? S.ticks[S.ticks.length - 1] : null;
    if (d.t === "h") {
        const y = Y(d.p); g.beginPath(); g.moveTo(L, y); g.lineTo(W - R, y); g.stroke(); g.setLineDash([]);
        const df = last ? d.p - last.q : null; pill(g, L + 6, y - 11, `${d.p.toFixed(dec())}${df === null ? "" : `  ${df >= 0 ? "+" : ""}${dPts(df)} from price`}`, col, false);
    } else if (d.t === "v") {
        const x = X(d.e); g.beginPath(); g.moveTo(x, Tp); g.lineTo(x, Tp + PH); g.stroke(); g.setLineDash([]);
        const dt = last ? d.e - last.e : 0, sp = spanInfo(0, dt);
        pill(g, x + 5, Tp + 12, `${new Date(d.e * 1000).toLocaleTimeString([], { hour12: false })}${last ? `  ${dt >= 0 ? "in" : ""} ${sp.txt}${dt < 0 ? " ago" : ""}` : ""}`, col, false);
    } else if (d.t === "l" || d.t === "m") {
        const x1 = X(d.e1), y1 = Y(d.p1), x2 = X(d.e2), y2 = Y(d.p2), up = d.p2 >= d.p1, c2 = d.t === "m" ? (up ? "#34d399" : "#fb7185") : col; g.strokeStyle = c2; g.fillStyle = c2;
        const [xe, ye] = d.t === "l" ? rayEnd(x1, y1, x2, y2) : [x2, y2];
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(xe, ye); g.stroke(); g.setLineDash([]);
        g.beginPath(); g.arc(x1, y1, 3.5, 0, 7); g.fill(); g.beginPath(); g.arc(x2, y2, 3.5, 0, 7); g.fill();
        if (d.t === "m") {                                                          // arrow head + full read-out
            const a = Math.atan2(y2 - y1, x2 - x1); g.beginPath(); g.moveTo(x2, y2); g.lineTo(x2 - 10 * Math.cos(a - 0.4), y2 - 10 * Math.sin(a - 0.4)); g.lineTo(x2 - 10 * Math.cos(a + 0.4), y2 - 10 * Math.sin(a + 0.4)); g.closePath(); g.fill();
            g.save(); g.strokeStyle = rgba(c2, 0.35); g.setLineDash([3, 4]); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y1); g.lineTo(x2, y2); g.stroke(); g.restore();
        }
        const dp = d.p2 - d.p1, sp = spanInfo(d.e1, d.e2), pc = d.p1 ? dp / d.p1 * 100 : 0, mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        pill(g, mx, my - 12, `${dp >= 0 ? "+" : ""}${dPts(dp)} (${pc >= 0 ? "+" : ""}${pc.toFixed(2)}%)`, c2, false);
        pill(g, mx, my + 6, `${sp.txt}`, c2, false);
        if (d.t === "m") pill(g, mx, my + 24, `${sp.min} ${sp.fits ? "✓" : "✗"} · yours ${sp.mine}`, sp.fits ? "#34d399" : "#fb7185", false);
    } else if (d.t === "r") {
        const x1 = X(d.e1), y1 = Y(d.p1), x2 = X(d.e2), y2 = Y(d.p2), x0 = Math.min(x1, x2), y0 = Math.min(y1, y2), w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
        const gr = g.createLinearGradient(0, y0, 0, y0 + h); gr.addColorStop(0, rgba(col, 0.2)); gr.addColorStop(1, rgba(col, 0.05)); g.fillStyle = gr; g.fillRect(x0, y0, w, h);
        g.strokeRect(x0, y0, w, h); g.setLineDash([]); g.fillStyle = col; [[x0, y0], [x0 + w, y0], [x0, y0 + h], [x0 + w, y0 + h]].forEach(([a, b]) => g.fillRect(a - 2.5, b - 2.5, 5, 5));
        g.save(); g.strokeStyle = rgba(col, 0.4); g.setLineDash([3, 5]); g.beginPath(); g.moveTo(x0, y0 + h / 2); g.lineTo(x0 + w, y0 + h / 2); g.stroke(); g.restore();   // midpoint
        const hp = Math.abs(d.p2 - d.p1), sp = spanInfo(d.e1, d.e2);
        pill(g, x0 + 4, y0 + 10, `${dPts(hp)} pts · ${sp.txt}`, col, false);
        if (h > 40) pill(g, x0 + 4, y0 + h - 10, `${sp.min} ${sp.fits ? "✓" : "✗"}`, sp.fits ? "#34d399" : "#fb7185", false);
    } else if (d.t === "f") {
        const x1 = X(d.e1), x2 = X(d.e2), xa = Math.min(x1, x2), xb = W - R, hi = Math.max(d.p1, d.p2), lo = Math.min(d.p1, d.p2), dir = d.p2 >= d.p1;
        const FC = ["#e5e7eb", "#fb7185", "#fb923c", "#fbbf24", "#34d399", "#22d3ee", "#e5e7eb"];
        const lv = FIBS.map((r, i) => ({ r, y: Y(dir ? d.p2 - (d.p2 - d.p1) * r : d.p2 + (d.p1 - d.p2) * r), p: dir ? d.p2 - (d.p2 - d.p1) * r : d.p2 + (d.p1 - d.p2) * r, c: FC[i] }));
        for (let i = 0; i < lv.length - 1; i++) { g.fillStyle = rgba(lv[i].c, 0.07); g.fillRect(xa, Math.min(lv[i].y, lv[i + 1].y), xb - xa, Math.abs(lv[i + 1].y - lv[i].y)); }
        g.lineWidth = 1; lv.forEach(l => { g.strokeStyle = rgba(l.c, 0.85); g.beginPath(); g.moveTo(xa, l.y); g.lineTo(xb, l.y); g.stroke(); pill(g, xb - 4, l.y, `${l.r} · ${l.p.toFixed(dec())}`, l.c, true); });
        g.setLineDash([3, 4]); g.strokeStyle = rgba(col, 0.6); g.beginPath(); g.moveTo(x1, Y(d.p1)); g.lineTo(x2, Y(d.p2)); g.stroke();
    }
    g.setLineDash([]);
}
function segDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, l = dx * dx + dy * dy || 1, t = clamp(((px - x1) * dx + (py - y1) * dy) / l, 0, 1);
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function hitItem(p) {
    const arr = D.items[S.sym] || [];
    for (let i = arr.length - 1; i >= 0; i--) {
        const d = arr[i];
        if (d.t === "h") { if (Math.abs(G.Y(d.p) - p.y) < 8) return i; continue; }
        if (d.t === "v") { if (Math.abs(G.X(d.e) - p.x) < 8) return i; continue; }
        const x1 = G.X(d.e1), y1 = G.Y(d.p1), x2 = G.X(d.e2), y2 = G.Y(d.p2);
        if (d.t === "f") { if (p.x >= Math.min(x1, x2) - 6 && p.y >= Math.min(y1, y2) - 6 && p.y <= Math.max(y1, y2) + 6) return i; }
        else if (d.t === "m") { if (segDist(p.x, p.y, x1, y1, x2, y2) < 9) return i; }
        else if (d.t === "r") { if (p.x >= Math.min(x1, x2) - 6 && p.x <= Math.max(x1, x2) + 6 && p.y >= Math.min(y1, y2) - 6 && p.y <= Math.max(y1, y2) + 6) return i; }
        else { const [xe, ye] = rayEnd(x1, y1, x2, y2); if (segDist(p.x, p.y, x1, y1, xe, ye) < 8) return i; }
    }
    return -1;
}
/* ---------- compact trade box: ½ · ×2 · BOTH SIDES · max-open live behind one ⋯ button ---------- */
function setupMore() {
    const row = document.querySelector(".stkrow"), mid = row && row.parentElement; if (!row) return;
    let dots = $("mMore"), menu = $("moreMenu");
    if (!dots) {
        mid.style.position = "relative";
        dots = document.createElement("button"); dots.id = "mMore"; dots.textContent = "⋯"; dots.title = "More: halve / double stake, BOTH SIDES, max trades open"; row.appendChild(dots);
        menu = document.createElement("div"); menu.id = "moreMenu"; menu.hidden = true; mid.appendChild(menu);
        dots.onclick = ev => { ev.stopPropagation(); menu.hidden = !menu.hidden; };
        document.addEventListener("pointerdown", ev => { if (!menu.hidden && !menu.contains(ev.target) && ev.target !== dots) menu.hidden = true; });
        new MutationObserver(() => adopt()).observe(mid, { childList: true, subtree: true });
        setInterval(() => dots.classList.toggle("act", Boolean(DUAL.on)), 500);
    }
    function adopt() {
        for (const id of ["mHalf", "mDouble", "mBoth", "moBtn"]) {
            const el = $(id); if (!el || (el.parentElement && el.parentElement.classList.contains("mm") && el.parentElement.dataset.for === id)) continue;
            const w = document.createElement("div"); w.className = "mm"; w.dataset.for = id; const lab = document.createElement("span"); lab.textContent = { mHalf: "Halve stake", mDouble: "Double stake", mBoth: "Both sides at once", moBtn: "Max trades open" }[id];
            menu.appendChild(w); w.appendChild(el); w.appendChild(lab);
            if (id === "mHalf" || id === "mDouble") el.addEventListener("click", () => { menu.hidden = true; });
        }
    }
    adopt();
}
function buildDrawUI() {
    const box = $("toolBtns"), clr = $("clrDraw"); if (!box || $("drCol")) return;
    box.style.cssText += ";display:grid;grid-template-columns:repeat(2,30px)";
    [["v", "┃", "Vertical line — shows the time and how many ticks / seconds away"], ["m", "⟷", "Measure — points, %, ticks, seconds and whether it meets the minimum contract length"], ["f", "≣", "Fib retracement (2 clicks)"], ["p", "🖌", "Paint — tap a drawing to give it the current colour / width / style"]].forEach(([t, ic, ti]) => {
        const b = document.createElement("button"); b.dataset.tool = t; b.textContent = ic; b.title = ti; box.insertBefore(b, clr);
    });
    const col = document.createElement("button"), sty = document.createElement("button"); col.id = "drCol"; sty.id = "drSty"; box.insertBefore(col, clr); box.insertBefore(sty, clr);
    const paint = () => { col.textContent = "●"; col.style.color = PAL[DST.c % PAL.length]; col.title = "Drawing colour — tap to change"; sty.textContent = DST.s === "solid" ? "━" : DST.s === "dash" ? "┅" : "┈"; sty.style.fontWeight = DST.w > 2 ? 900 : 500; sty.title = `Line style: ${DST.s}, ${DST.w > 2 ? "thick" : "thin"} — tap to change`; };
    col.onclick = () => { DST.c = (DST.c + 1) % PAL.length; ls.set("pw3-drst", DST); paint(); redraw(); };
    sty.onclick = () => { const o = [["solid", 1.5], ["solid", 3], ["dash", 1.5], ["dash", 3], ["dot", 1.5], ["dot", 3]], i = o.findIndex(x => x[0] === DST.s && x[1] === DST.w); [DST.s, DST.w] = o[(i + 1) % o.length]; ls.set("pw3-drst", DST); paint(); redraw(); };
    paint();
}
const saveDraw = () => ls.set("pw3-draw", D.items);
function setTool(t) {
    D.tool = t; D.tmp = null;
    document.querySelectorAll("#toolBtns [data-tool]").forEach(b => b.classList.toggle("on", b.dataset.tool === t));
    $("chart").style.cursor = t === "cursor" ? "crosshair" : t === "x" ? "not-allowed" : "copy";
    redraw();
}
function toolClick(p) {
    if (!G || !S.sym || p.y > G.Tp + G.PH || p.x < G.L || p.x > G.W - G.R) return;
    const e = G.ex(p.x), pr = G.py(p.y), arr = (D.items[S.sym] = D.items[S.sym] || []);
    if (D.tool === "x") { const i = hitItem(p); if (i >= 0) { arr.splice(i, 1); saveDraw(); } }
    else if (D.tool === "p") { const i = hitItem(p); if (i >= 0) { Object.assign(arr[i], dStyle()); saveDraw(); } }          // paint: give a drawing the current colour / width / style
    else if (D.tool === "h") { arr.push({ t: "h", p: pr, ...dStyle() }); saveDraw(); setTool("cursor"); }
    else if (D.tool === "v") { arr.push({ t: "v", e, ...dStyle() }); saveDraw(); setTool("cursor"); }
    else if (!D.tmp) D.tmp = { t: D.tool, e1: e, p1: pr, cur: p };
    else { arr.push({ t: D.tool, e1: D.tmp.e1, p1: D.tmp.p1, e2: e, p2: pr, ...dStyle() }); saveDraw(); setTool("cursor"); }
    redraw();
}
function wireChart() {
    const cv = $("chart"), ptr = new Map(); let pan = null, pinch = null, axis = null;
    const pos = ev => { const rc = cv.getBoundingClientRect(); return { x: ev.clientX - rc.left, y: ev.clientY - rc.top }; };
    cv.addEventListener("pointerdown", ev => {
        const p = pos(ev); try { cv.setPointerCapture(ev.pointerId); } catch { } ptr.set(ev.pointerId, p);
        if (D.tool !== "cursor") { if (ptr.size === 1) toolClick(p); return; }
        if (G && p.x > G.W - G.R && p.y < G.Tp + G.PH) { axis = { y: p.y, ys: V.ys }; return; }
        if (ptr.size === 2) { const [a, b] = [...ptr.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, span: V.span }; pan = null; }
        else pan = { x: p.x, off: V.off };
    });
    cv.addEventListener("pointermove", ev => {
        const p = pos(ev); if (ptr.has(ev.pointerId)) ptr.set(ev.pointerId, p);
        if (ev.pointerType === "mouse") {
            V.cx = p;
            if (G && p.x >= G.L && p.x <= G.W - G.R) { const T = S.ticks, i = clamp(lb(T, G.ex(p.x)), 0, T.length - 1); setRead(i); }
        }
        if (D.tmp) D.tmp.cur = p;
        if (axis) V.ys = clamp(axis.ys * Math.exp((axis.y - p.y) / 200), 0.3, 6);
        else if (D.tool === "cursor") {
            if (pinch && ptr.size >= 2) { const [a, b] = [...ptr.values()]; V.span = clamp(pinch.span * pinch.d / (Math.hypot(a.x - b.x, a.y - b.y) || 1), 20, zmax()); }
            else if (pan && G && ptr.size === 1) V.off = Math.max(0, pan.off + (p.x - pan.x) * V.span / G.PW);
        }
        redraw();
    });
    const up = ev => {
        ptr.delete(ev.pointerId); if (ptr.size < 2) pinch = null; axis = null;
        if (!ptr.size) pan = null; else if (ptr.size === 1) { const p = [...ptr.values()][0]; pan = { x: p.x, off: V.off }; }
    };
    cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
    cv.addEventListener("pointerleave", ev => { if (ev.pointerType === "mouse") { V.cx = null; setRead(S.ticks.length - 1); redraw(); } });
    cv.addEventListener("wheel", ev => {
        ev.preventDefault(); const p = pos(ev), f = ev.deltaY > 0 ? 1.12 : 0.89;
        if (G && p.x > G.W - G.R) V.ys = clamp(V.ys * f, 0.3, 6); else V.span = clamp(V.span * f, 20, zmax());
        redraw();
    }, { passive: false });
    cv.addEventListener("dblclick", ev => {
        if (D.tool !== "cursor") return;
        if (G && pos(ev).x > G.W - G.R) V.ys = 1; else { V.off = 0; V.span = SPAN[V.tf]; V.ys = 1; }
        redraw();
    });
    if (window.ResizeObserver) new ResizeObserver(() => redraw()).observe(cv.parentElement);
}
function toggleFS(force) {
    const box = $("chartBox"), on = force ?? !box.classList.contains("fs");
    box.classList.toggle("fs", on); document.body.classList.toggle("noscroll", on);
    $("fsBtn").textContent = on ? "✕ EXIT" : "⛶ FULL";
    if (on) { try { box.requestFullscreen?.()?.catch(() => { }); } catch { } }
    else if (document.fullscreenElement) { try { document.exitFullscreen?.()?.catch(() => { }); } catch { } }
    setTimeout(redraw, 60); setTimeout(redraw, 300);
}

/* ================================================================
   EVENTS / INIT
================================================================ */
function wire() {
    const on = (id, fn, ev = "click") => $(id)?.addEventListener(ev, fn);
    renderDock(); syncAS();
    buildMeter(); buildPanes(); buildLearn(); buildLab(); dayRoll(); renderLearn(); buildRulesUI(); buildGuardUI(); watchBind(); buildOpenBox();
    // login / account
    on("liGo", oauthLogin); on("logoutBtn", logout);
    on("liCopy", () => { try { navigator.clipboard.writeText(redirectUri()); loginMsg("Redirect URL copied.", true); } catch { loginMsg("Copy failed — select the URL manually."); } });
    on("acctSel", () => switchAccount($("acctSel").value), "change");
    on("paperBtn", () => setExec("PAPER")); on("liveBtn", () => setExec("LIVE"));
    // market ranking
    on("symBtn", ev => { ev.stopPropagation(); openRank(); });
    on("rankClose", () => { $("rankP").hidden = true; clearInterval(rankTimer); });
    on("scanBtn", () => scan("manual"));
    document.addEventListener("pointerdown", ev => { const p = $("rankP"); if (!p.hidden && !p.contains(ev.target) && !$("symBtn").contains(ev.target)) { p.hidden = true; clearInterval(rankTimer); } });
    // drawer
    document.querySelectorAll("#panBtns [data-pan]").forEach(b => b.addEventListener("click", () => openDrawer(b.dataset.pan)));
    document.querySelectorAll("#drTabs [data-tab]").forEach(b => b.addEventListener("click", () => { $("drawer").dataset.tab = ""; openDrawer(b.dataset.tab); }));
    on("drClose", () => { const d = $("drawer"); d.hidden = true; document.querySelectorAll("#panBtns [data-pan]").forEach(b => b.classList.remove("on")); setTimeout(redraw, 30); });
    on("clearLog", () => { $("logBox").innerHTML = ""; });
    on("exportLog", () => {
        const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([$("logBox").innerText], { type: "text/plain" }));
        a.download = `PW-ManualPro-log-${Date.now()}.txt`; a.click(); URL.revokeObjectURL(a.href);
    });
    on("resetBtn", resetSession);
    on("autoChip", () => setAuto(!SG.auto));
    // indicator quick toggles
    { const g = $("indBtns"); if (g && !$("tgBb")) { const b = document.createElement("button"); b.id = "tgBb"; b.title = "Bollinger Bands"; b.textContent = "BB"; g.appendChild(b); } }
    [["tgEma", "emaOn"], ["tgZones", "zOn"], ["tgSr", "srOn"], ["tgSt", "stOn"], ["tgBb", "bbOn"]].forEach(([id, k]) => on(id, () => { P[k] = !P[k]; applyParams(); }));
    // dock
    ["mRise", "mFall"].forEach(id => $(id).addEventListener("pointerdown", ev => { ev.preventDefault(); if (!$(id).disabled) manualTrade(id === "mRise" ? "RISE" : "FALL"); }));
    on("dStake", () => { const v = num($("dStake").value, 0); if (v >= 0.35) { S.stake = round2(v); armSoon(300); manualUI(); } }, "input");
    on("dStake", () => setStake($("dStake").value), "change");
    on("mMinus", () => setStake(S.stake <= 1 ? S.stake - 0.05 : S.stake - 0.5)); on("mPlus", () => setStake(S.stake < 1 ? S.stake + 0.05 : S.stake + 0.5));
    { const b = document.createElement("button"); b.id = "mBoth"; b.className = "mini"; b.textContent = "⇅"; $("mDouble").after(b);
        const paint = () => { b.classList.toggle("on", DUAL.on); b.style.cssText = DUAL.on ? "background:var(--acc,#2bd9ff);color:#00131a;font-weight:800" : ""; b.title = DUAL.on ? "BOTH SIDES is ON — one press opens Higher AND Lower together (tap to turn off)" : "BOTH SIDES — when on, one press opens Higher AND Lower together (tap to turn on)"; };
        paint(); b.onclick = () => { DUAL.on = !DUAL.on; ls.set("pw3-dual", DUAL); paint(); manualUI(); toast(DUAL.on ? "BOTH SIDES on — one press opens both" : "BOTH SIDES off", 1800); }; }
    on("mHalf", () => setStake(S.stake / 2)); on("mDouble", () => setStake(S.stake * 2));
    // trade option dock
    $("kindTabs").addEventListener("click", ev => { const b = ev.target.closest("[data-k]"); if (b) setKind(b.dataset.k); });
    $("optRow").addEventListener("click", ev => {
        if (ev.target.closest("#durBtn")) { $("durPop").hidden ? openDurPop() : closeDurPop(); return; }
        const m = ev.target.closest("#barMode [data-m]"); if (m && K.hl.mode !== m.dataset.m) { K.hl.mode = m.dataset.m; S.bar = null; kSave(true); }
    });
    $("optRow").addEventListener("change", ev => {
        const e = ev.target;
        if (e.id === "optEq") { K.eq = e.checked; kSave(false); }
        else if (e.id === "optBar") { K.hl.barrier = num(e.value, 0.5); kSave(false); }
        else if (e.id === "optStrike") { K.van.strike = num(e.value, 0); delete S.strikeUse[S.sym]; kSave(false); }
        else if (e.id === "optTgt") { K.hl.target = clamp(num(e.value, 1.9), 1.05, 10); e.value = K.hl.target; S.bar = null; kSave(false); }
        else if (e.id === "optMult") { K.mult = Number(e.value); kSave(false); }
        else if (e.id === "optTp") { K.tp = Math.max(0, num(e.value, 0)); kSave(false); }
        else if (e.id === "optSl") { K.sl = Math.max(0, num(e.value, 0)); kSave(false); }
    });
    $("durPop").addEventListener("click", ev => {
        const b = ev.target.closest("button"); if (!b) return;
        if (b.id === "dpSet") { const v = $("dpCustom").value; if (v !== "") setDur(b.dataset.u, v); return; }
        if (b.dataset.v) return setDur(b.dataset.u, b.dataset.v);
        if (b.dataset.u) openDurPop(b.dataset.u);
    });
    $("durPop").addEventListener("keydown", ev => { if (ev.key === "Enter") $("dpSet").click(); });
    document.addEventListener("pointerdown", ev => { const p = $("durPop"); if (!p.hidden && !p.contains(ev.target) && !ev.target.closest("#durBtn")) closeDurPop(); });
    on("tcClose", closeTrade);
    on("revChip", () => { SG.rev = !SG.rev; sgChanged(false); toast(`Reverse ${SG.rev ? "ON — signals open the opposite side" : "OFF"}`, 2000, SG.rev ? "ok" : ""); });
    on("asChip", () => setAS(!AS.on)); on("asOn", () => setAS($("asOn").checked));
    on("asCat", () => { AS.cat = $("asCat").value; ls.set("pw3-as", { cat: AS.cat, on: AS.on }); syncAS(); if (AS.on) autoSelect("category changed"); }, "change");
    // chart toolbar
    $("tfBtns").addEventListener("click", ev => {
        const b = ev.target.closest("[data-tf]"); if (!b) return;
        setTF(b.dataset.tf);
    });
    $("toolBtns").addEventListener("click", ev => {
        if (ev.target.id === "clrDraw") { if (S.sym && (D.items[S.sym] || []).length && confirm("Clear all drawings on this market?")) { D.items[S.sym] = []; saveDraw(); redraw(); } return; }
        const b = ev.target.closest("[data-tool]"); if (b) setTool(D.tool === b.dataset.tool && b.dataset.tool !== "cursor" ? "cursor" : b.dataset.tool);
    });
    on("zoomIn", () => { V.span = clamp(V.span * 0.7, 20, zmax()); redraw(); });
    on("zoomOut", () => { V.span = clamp(V.span * 1.7, 20, zmax()); redraw(); });
    { const zb = document.createElement("button"); zb.id = "zoomAll"; zb.textContent = "ALL"; zb.title = "Zoom out to ALL loaded history (see old zones vs. price now)"; zb.onclick = () => { V.off = 0; V.span = zmax(); V.ys = 1; redraw(); }; $("zoomOut").after(zb); }
    on("goLive", () => { V.off = 0; redraw(); });
    on("fsBtn", () => toggleFS());
    document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && $("chartBox").classList.contains("fs")) toggleFS(false); redraw(); });
    document.addEventListener("pointerdown", () => { try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); AC.resume?.(); } catch { } }, { once: true });
    document.addEventListener("keydown", ev => {
        if (/^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName) || ev.ctrlKey || ev.metaKey || ev.altKey) return;
        const k = ev.key;
        if (k === "Escape") {
            if (D.tmp || D.tool !== "cursor") setTool("cursor");
            else if (!$("rankP").hidden) $("rankP").hidden = true;
            else if (!$("drawer").hidden) $("drClose").click();
            else if ($("chartBox").classList.contains("fs")) toggleFS(false);
        }
        else if (k === "ArrowUp" || k === "r" || k === "R") { ev.preventDefault(); if (!$("mRise").disabled) manualTrade("RISE"); }
        else if (k === "ArrowDown" || k === "f" || k === "F") { ev.preventDefault(); if (!$("mFall").disabled) manualTrade("FALL"); }
        else if (k === "m" || k === "M") toggleFS();
    });
    window.addEventListener("resize", redraw);
    window.addEventListener("offline", () => log("Network offline.", "warn"));
    window.addEventListener("online", () => { log("Network back online."); if (!S.byUser && !S.authed && !S.connecting && authValid()) { clearTimeout(S.reconTimer); S.reconTimer = null; S.attempt = 0; connect(); } });
    window.addEventListener("unhandledrejection", e => {
        const m = e.reason?.message || String(e.reason);
        if (!/closed|timed out|Disconnected/i.test(m)) log(`Unhandled error → ${m}`, "error");
    });
    wireChart(); buildDrawUI(); setupMore(); setTool("cursor");
}
function restoreOpenTrades() {                                                       // trades that were open when the tab was closed come straight back
    const sv = ls.get("pw3-open-live", null);
    if (sv && sv.acct === ls.get("pw3-acct", "") && Array.isArray(sv.list)) for (const m of sv.list) if (m && m.id && !S.cons.some(c => c.id === m.id)) S.cons.push({ ...m, entry: m.entry ?? NaN, ee: m.ee ?? NaN, exp: m.exp ?? NaN, profit: 0, ticks: 0, status: "open", done: false, sub: null, subFails: 0, restored: true });
    for (const p of ls.get("pw3-open-paper", []) || []) if (p && p.opt && p.sym) S.paps.push({ ...p, ee: p.ee ?? NaN, catching: false });
    if (S.cons.length + S.paps.length) log(`Restored ${S.cons.length} live + ${S.paps.length} paper open trade(s) from the last session — reconnecting to follow them.`, "info");
    const n = RULES.filter(r => r.on).length; if (n) log(`Restored ${n} armed rule(s) from the last session.`, "info");
}
function forceReconnect(why) {                                                       // a frozen / half-dead socket (phone woke up, wifi switched) → rebuild at once
    if (S.byUser || S.connecting || !authValid()) return;
    log(`${why} — reconnecting now.`, "warn");
    const w = S.ws; S.ws = null; try { w && w.close(); } catch { }
    clearInterval(S.hb); clearInterval(S.health); rejectAll("WebSocket closed."); S.subTick = S.subCon = null; S.cons.forEach(c => { c.sub = null; }); S.ppSub = {}; S.pp = { RISE: null, FALL: null }; S.armKey = "";
    link("off"); clearTimeout(S.reconTimer); S.reconTimer = null; S.attempt = 0; connect();
}
function wakeCheck(why) { if (document.hidden || S.byUser || S.connecting || !authValid()) return; if (!wsOpen() || Date.now() - S.lastMsg > 10000) forceReconnect(why); }
async function boot() {
    restoreOpenTrades();
    wire(); ui(); contractUI(true); renderTrades(); renderHud(); link("off"); redraw();
    document.addEventListener("visibilitychange", () => wakeCheck("Page back in view"));
    window.addEventListener("focus", () => wakeCheck("Window focused")); window.addEventListener("pageshow", () => wakeCheck("Page restored"));
    setInterval(() => { if (!S.byUser && authValid() && !S.authed && !S.connecting && !S.reconTimer && navigator.onLine !== false) { log("Watchdog: link is down — retrying.", "warn"); scheduleReconnect(); } }, 4000);     // never gives up
    setInterval(() => { if (S.paps.length) paperSave(); }, 5000); window.addEventListener("pagehide", () => { try { paperSave(); liveSave(); } catch { } });
    set("ver", "v4.0"); setInterval(rulesWatch, 5000);
    setInterval(() => { if (inTrade()) contractUI(); }, 1000); setInterval(watchConditions, 5000);
    log("PSYCHIC WINNER Manual Pro ready. PAPER by default — switch to LIVE when you are ready.");
    log("Keys: R / ↑ = RISE · F / ↓ = FALL · M = full screen · Esc = cancel / close.");
    await oauthCallback();
    if (authValid()) connect();
    else if ($("loginCard").hidden) showLogin();
}
boot();
