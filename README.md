# PSYCHIC WINNER — Manual Pro v4.0

Files (keep them together, rename them if you like but keep the names the same inside `index.html`):

| file | what it is |
|---|---|
| `psychic-winner-manual-pro.html` | the page |
| `psychic-winner-manual-pro.css` | the look |
| `psychic-winner-manual-pro.js` | the whole app |
| `sw.js` | tiny helper so phone notifications work (put it next to the HTML, same folder) |

**Your connection, Deriv OAuth and Cloudflare Worker code was not touched.**

---

## 1. The big picture

Everything runs on the same engine, so nothing disagrees with anything else:

1. **Manual trading** – RISE / FALL, CALL / PUT (vanilla), HIGHER / LOWER, MULTIPLIER buttons.
2. **Auto bot** – signals, reverse, auto-select market, risk guards, journal, USE DATA gate.
3. **Rules (new)** – you *write* a condition in plain words; the page watches and opens the trade.
4. **Tester (new)** – replays any rule on history with lag + slippage, then gives stats, insights, suggestions.
5. **Scan (new)** – tries many entry ideas × many contract setups on all markets and ranks them.
6. **Guard (new)** – sells trades early to protect profit / save the last cents of a losing trade. Works on *every* trade, including manual.
7. **Lab / Best setups** – unchanged.

Every trade from every source goes through the same door (`execute`), so the **PAPER / LIVE switch, risk guards, journal and guard** apply to all of them.

**Always test in the order:  ① history → ② paper → ③ live.**
A rule that looks great on history can still be luck. These are synthetic random markets with a built-in house edge (~5 % per trade). The tester tells you honestly when a result "could easily be luck".

---

## 2. Can it trade while I'm offline?

Honest answer:

* **Yes** while the page is **open, awake and online** – even if you're not looking at it.
* **No** if the phone locks and the browser freezes the tab, the page is closed, or the internet drops. A web page cannot run in the background by itself. Real 24/7 execution needs a server, and that would mean changing your connection pipeline, which we agreed not to do.

What the page does to help:

* **Keeps the screen awake** while anything is armed (wake lock).
* **Silent-audio keep-alive** (optional) – helps some phones keep the tab running.
* **Alerts** (tap *ENABLE ALERTS*): notification + vibration + beep when the page goes to the background, the internet drops, the Deriv link drops, the battery is low, or a rule fires/misses. A "leave this page?" warning appears if rules are armed.
* **Safety:** armed rules are **paused on reload while in LIVE** – you must tap ARM again, so a refresh never silently resumes real-money rules.
* Tip: plug the phone in, keep Chrome in the foreground, turn off battery saver.

The status pills at the top (RULES WATCHING · SCREEN AWAKE · ALERTS · DERIV LINKED · PAPER/LIVE) show the state at a glance.

---

## 3. The command language

Type in the **⌘ bar** under the toolbar (press `/` to jump to it) or in the **RULES** tab. The page shows how it understood you *before* you arm it (green = understood, amber notes = assumptions it made, red = can't read).

```
WHEN <condition> [AND <condition>] [THEN <condition> …]   BUY|SELL <contract> [options]
```

* **AND** = both must be true at the same time.
* **THEN** = in order, one after the other (each step within 30 min of the last, or `within 5m`).
* **OR** = either one.
* Two things that happen at an *instant* (like "enters zone" and "crosses EMA") can't be true at the exact same moment, so `A and B` is automatically read as `A then B`.
* Upper/lower case, commas and filler words (`the`, `a`, `open`, `price`) don't matter.

### 3.1 Conditions

**Price & indicators**

| you write | meaning |
|---|---|
| `price drops to 665.6` | price falls to / through 665.6 (fires once when it gets there) |
| `price rises to 670` / `price falls below 660` | same idea upward / "through" |
| `price < 660`, `price >= 670` | **state** – true the whole time price is there |
| `rsi < 15`, `rsi drops to 15`, `rsi crosses below 20` | RSI (uses the RSI length in settings) |
| `k < 10`, `k crosses above 20` | StochRSI %K |
| `ema crosses up`, `price crosses down ema`, `price crosses ema` | price crosses the EMA line |
| `price above ema` | state |
| `st flips up`, `st down` | Supertrend flip / state |
| `trend up` | the bot's main-trend reading agrees |
| `signal`, `signal buy` | the bot's own entry signal fires |
| `score >= 70` | the market's 0–100 score |
| `between 08:00 and 12:00` | only in this time window (your clock) |

**Supply / demand zones** (the zones drawn on your chart)

| you write | meaning |
|---|---|
| `price enters demand zone` / `supply zone` / `supply or demand zone` | steps into a zone |
| `price is in demand zone` | state: currently inside |
| `price leaves supply zone` | steps out |
| `price bounces off demand zone` | leaves a zone the way it should (up from demand, down from supply) |
| `price breaks supply zone` | leaves through the far side |

**EMA touch / bounce**

| you write | meaning |
|---|---|
| `price bounces off ema` / `bounces up off ema` / `bounces down off ema` | dips to (or slightly through) the EMA and turns away |
| `price near ema`, `price touches ema` | within a small distance of the EMA (state / the moment it arrives) |
| `slightly crosses ema` | same as `crosses ema` ("slightly" is ignored) |

**Market structure** (can each be switched off – see §6)

| you write | meaning |
|---|---|
| `hh forms`, `hl`, `lh`, `ll` | a new higher-high / higher-low / lower-high / lower-low swing is **confirmed** |
| `structure bullish` / `bearish` | the current structure state |
| `bos up`, `bos down` | break of structure – price closes through the last swing **with** the trend |
| `choch up`, `choch down` | change of character – break **against** the previous trend (first sign of a reversal) |
| `liquidity sweep lows` | wicks under the last swing low and closes back above (stop hunt → bullish) |
| `liquidity sweep highs` | wicks over the last swing high and closes back below (bearish) |
| `double bottom forms` / `double top forms` | two equal lows/highs with a real move between |
| `double bottom confirmed` | …and price then breaks the neckline (safer, later) |

> Swings are confirmed a few candles **after** they form (that's how real swings are detected – nothing repaints). So `hh forms` fires slightly after the high.

### 3.2 Chart (timeframe)

Add `15m chart`, `1h chart`, `4h chart` (or `timeframe 15m`) anywhere in the sentence. Allowed: **1m 2m 3m 5m 10m 15m 20m 30m 1h 2h 4h**. Without it a rule reads live ticks.
The chart buttons also got **15m, 20m, 30m, 1h, 4h**.
*Duration* and *chart* are different things: `buy call 1h 15m chart` = read 15-minute candles, hold the trade for 1 hour.

### 3.3 The action

`BUY` / `SELL` + contract: `rise`, `fall` · `higher`, `lower` · `call`, `put` (vanilla) · `multiplier up`, `multiplier down`
(BUY = up, SELL = down. If the word and the contract disagree, the contract word wins and you're told.)

### 3.4 Options (any order)

| option | example |
|---|---|
| duration | `5t` `30s` `5m` `1h` `2d` · `duration 5 min` |
| stake | `stake 1` or `$1` |
| payout (Higher/Lower) | `payout 2.5x` – the bot finds the barrier that pays about 2.5× |
| barrier / strike | `barrier +0.5` · `strike +0.2` |
| multiplier | `x100 tp 5 sl 3` |
| market | `on R_100`, `on 1HZ50V`, `on volatility 75 (1s)` |
| repeat | `repeat` (default = fires once) · `cooldown 5m` · `max 3 per day` |
| lifetime | `expires 2h` · `until 18:00` |
| force simulation | `paper` – this rule always trades in paper even if you're LIVE |
| start already true | `now` – don't wait for the condition to become newly true |

Things that don't exist are fixed for you and you're told: vanilla needs ≥ 1 h; multipliers/vanillas have no tick durations; payout only applies to Higher/Lower.

### 3.5 Examples

```
when price drops to 665.6 buy higher payout 2.5x 5m stake 1
when rsi < 15 buy call 1h
when ema crosses down then ema crosses up buy rise 5t repeat
when price enters supply or demand zone and crosses ema buy higher payout 2.5x 5m
if price enters demand zone and then bounces off close to ema or slightly crosses ema buy rise 5m
when double bottom confirmed buy call 1h 15m chart
when liquidity sweep lows then choch up buy rise 5m repeat max 3 per day
when hh forms and liquidity sweep highs sell fall 1m
when structure bullish and price bounces up off ema buy multiplier up x100 tp 5 sl 3 on R_75
when signal buy buy rise 5t repeat cooldown 2m between 08:00 and 12:00
```

---

## 4. Tabs

* **⌘ RULES** – write, save, arm / disarm, edit, test. Each card shows status (WATCHING / STEP 2 of 3 / DONE / EXPIRED), fire count and its own paper/live P&L. *ARM ALL* / *PAUSE ALL*.
* **◎ TEST** – history test for one or several rules (one per line). Pick depth, or *all markets*. You get:
  * **Result:** trades, win rate, ROI per trade, profit factor, drawdown, worst losing streak, equity curve, and a plain "luck" check.
  * **Insights:** which hours, volatility, trend position, RSI zone, EMA side, Supertrend side win or lose. Also what happens after a loss.
  * **Suggestions:** variations (with the trend, with Supertrend, longer/shorter duration, other payout, tighter TP/SL…) re-tested on the same history, only shown if clearly better. *They are tested on the data they were found on, so treat them as ideas, not proof.*
  * Buttons: **ARM IN PAPER →** · **SAVE AS RULES**.
  * Simulation includes entry lag, missed fills and payout slippage (set in the LAB/realism settings).
* **✦ SCAN** – tries 14 entry ideas (EMA cross, RSI fades, Supertrend flip, StochRSI, zone bounce, liquidity sweep, double top/bottom, CHoCH, EMA bounce, the bot's own signal …) × 20 contract setups (Rise/Fall, Higher/Lower, Multiplier, Vanilla) across the markets. The verdict compares how many ideas look good with how many would look good **by pure luck** with that many tries.
* **🛡 GUARD** – trade guard and structure switches (next sections).
* Existing: SET, SIGNAL, LOG, TRADES, DATA (journal / USE DATA), LAB.

---

## 5. Trade guard

Open **🛡 GUARD**. Everything is **off by default**. It watches the open trade (live from Deriv's data; in paper it uses a modelled sell price) and sells early.

**PROFIT-PROTECT** – sells when the trade is **in profit** and **time is running out** and **either**
* the profit has **retraced** by *X %* from its peak, **or**
* the price is within *Z* "σ" of the barrier (about to become a loser).

Settings: min profit (% of stake) · retrace from peak (%) · time left (% of duration) · cushion (σ).
For **multipliers** (no barrier or clock) it simply sells when profit falls back *X %* from its peak.

**LOSS-CUT** – sells a **losing** trade when the chance of finishing profitable is ≤ *P %* **and** it's still worth at least *$* (e.g. 10 ¢), so you keep the leftover instead of losing the full stake.

Notes
* "Apply to my manual trades too" – on by default, so it's a real safety net for manual trading.
* Deriv only lets some contracts be sold early (**tick-duration Rise/Fall cannot**). The trade card shows "can't be sold early" when that's the case and the guard stays out of the way.
* The sell happens at the market bid price – it may be a few cents different from what you saw.
* Selling early gives up the chance of the trade recovering. Over many trades it protects against big give-backs but it is **not** a way to beat the house edge.
* The trade card shows the live **peak profit** and the guard status. Counters (early sales, profit-protects, loss-cuts) are kept in the GUARD tab.

---

## 6. Structure switches

In **🛡 GUARD → STRUCTURE DETECTORS** you can disable: HH/HL/LH/LL labels · liquidity sweeps · double top/bottom · BOS/CHoCH/structure state · supply & demand zone events · chart labels. A rule that uses a disabled detector never fires (the editor warns you).

Chart labels: `HH HL LH LL` (swing points), `SWEEP`, `DB` / `DT`, `BOS`, `CHoCH`. They appear on whatever timeframe you are viewing.

---

## 7. Watcher checklist (phone)

1. Open the page, connect, switch to the market you want.
2. Arm your rules (check the green explanation first).
3. Tap **ENABLE ALERTS** once and allow notifications.
4. Keep the phone charging, screen on, browser in the foreground.
5. Upload `sw.js` in the same folder as the HTML – without it, notifications still work while the tab is open but not from the background.

---

## 8. Honest limits

* A rule can only act while the page is running.
* Markets here are random-walk synthetics; no pattern gives a guaranteed edge. History tests are in-sample. The paper step exists to catch what history can't.
* Candle tests use candle closes, so durations shorter than one candle are rounded up to one candle.
* Zone / swing detection is an interpretation (settings: zone width and impulse in ⚙ SET). Two traders can draw different zones.
* Selling early (guard) depends on Deriv offering a sell price at that moment.

---

## 9. Version history

* **v4.0** – command language (zones, EMA bounce, HH/HL/LH/LL, sweeps, double top/bottom, BOS/CHoCH, OR, timeframe), rules watcher, wake lock + notifications, history tester with insights/suggestions, scenario scan, trade guard, timeframes 15m–4h, new UI.
* v3.3 – Strategy Lab · v3.2 – journal, shadow tests, risk guards · v3.1 – dual cross, reverse, zone play, Higher/Lower, Multiplier, Vanilla.

---

## Added since v4.0

**Several trades at once, on any market.** Set *Max trades open together* in GUARD (or tap the `N×open` button). Markets are never locked. The **open-trades box** (left of the chart, minimise with –) lists every open trade on every market; tap a row to jump to that market, ✕ closes it, ✕P closes all paper trades.

**Survives reloads and drops.** Armed rules, AUTO and open trades (live and paper) are saved and restored when you reopen the tab. If the connection drops the app retries until it is back, then re-subscribes and resumes. Your last execution mode (PAPER/LIVE) and account are reloaded as you left them; nothing switches them on its own — TEST ▸ *ARM IN PAPER* now marks only that rule as paper.

**Strategies.** RULES ▸ EXPORT / IMPORT saves all strategies to a file and back.

**CB — Burnacle.** Your market-structure engine, reading closed candles only.
- Rules: `cb buy` · `cb sell` · `cb signal` · `cb sweep reversal buy` · `cb zone rejection sell` · `cb box breakout up` · events `cb sweep lows` · `cb bos up` · `cb choch down` · `cb zone broken` · `cb box broken` · state `cb trend up` · `cb trending` · `cb mean reverting` · `cb compression` / `expansion` / `extreme` · quality `cb score >= 75` · `cb rr >= 2`.
- Example: `when cb sweep reversal buy and rsi < 35 buy higher 10m payout 2.75x 15m chart`.
- No chart given → the 1m chart is used. A CB entry fires on the candle that just closed.
- Signals: tick **CB** in SIGNALS (it is a trigger) or tap the CB chip on the chart; the meter then needs a CB entry on the same side.
- Chart: CB zones (DEM, SUP, S-WALL, R-WALL, BOX) and entry arrows (GUARD ▸ CB to hide). Min score, min R:R and pivot are in GUARD ▸ CB.
- SCAN does not include CB (it runs on tick history); test CB rules in TEST on a candle chart.

**BOTH SIDES (⇅ button, next to ×2).** When ticked, pressing RISE/HIGHER/CALL *or* FALL/LOWER/PUT (button or R/F keys) opens **both** at the same instant, each with your stake, duration, barrier/payout and multiplier settings. It needs 2 free slots in "max trades open" and the risk guards still apply. Works in PAPER and LIVE; the choice is remembered. Auto-bot and rules are not affected.

**Drawing tools (upgraded).** ━ horizontal line (price + distance from the live price) · ┃ vertical line (time, and how many ticks / seconds from now) · ╱ trend ray · ▭ box (height in points, width in ticks + seconds) · ⟷ **measure** (points, %, ticks, seconds, and whether the span meets the option's minimum contract length ✓/✗, next to your chosen duration) · ≣ fib retracement · 🖌 paint (re-colour a drawing) · ⌫ eraser. Tap **●** to change colour (8 colours) and **━** to cycle line style/thickness; both are remembered. Minimum lengths come from Deriv itself (see below).

**Durations & minimums (precise).** The duration picker (⏱) now always has **Ticks · Seconds · Minutes · Hours · Days** tabs. On every market the app asks Deriv (`contracts_for`) for the real minimum and maximum of Rise/Fall, Higher/Lower and Vanilla and shows them at the bottom of the picker ("5–10 ticks · 15s min (from Deriv)"). Anything outside the limits is corrected before it is sent (typing 3 ticks where 5 is the minimum gives 5), a unit that isn't offered is greyed out, and switching option or market keeps the same time when legal (or the nearest legal duration). Rules get the same check ("buy higher 7 ticks" works where ticks are offered; otherwise it is converted and you are told). If Deriv's answer hasn't arrived yet the picker says "typical — not loaded yet".

**Bollinger Bands (BB).** Textbook definition: SMA of the last N closes ± K × population standard deviation (default 20, 2). Works on ticks and on every candle timeframe. Tap **BB** on the chart bar to show/hide; period and standard deviations are under SET ▸ indicators (BOLLINGER BANDS). The chart read-out shows lower / middle / upper and %B.
- Rules: `price above the upper band` · `price below the lower band` · `price crosses above the upper band` · `price crosses below the lower band` · `price crosses down through the upper band` (back inside) · `price touches the lower band` · `price crosses the middle band` · `bb squeeze` (width in the tightest 20% of the last ~120) · `bb expansion` · `bb width < 0.3` (% of price) · `%b < 0.1` (0 = lower band, 1 = upper band). Example: `when price touches the lower band and rsi < 30 buy rise 5 ticks` or `when bb squeeze then price crosses above the upper band buy higher 10m 15m chart`.
- Signals: **BB** is an optional confirmation (SIGNAL tab): a buy needs %B ≤ *BB room* (default 0.85), a sell needs %B ≥ 1 − room, so entries aren't taken at the far band.

**Compact trade box + more chart.** The manual box is about 40% shorter. Stake (− / amount / +), duration, payout and RISE / FALL are always visible; **½ · ×2 · ⇅ BOTH SIDES · max-open** are behind the **⋯** button next to the stake (it shows a green dot while BOTH SIDES is on). The live price is now kept in the middle band of the chart (between about 34% and 66% of its height) so it is never stuck to the top or bottom edge. The chart loads 6× more candle history (up to 9 000 candles per timeframe, fetched in pages as far back as Deriv has them).
