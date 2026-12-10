# App Store Connect — LyveeInvest listing draft

Copy/paste into App Store Connect for version **1.0.0**. Update URLs after you publish public Google Docs for Privacy (and Support if needed).

---

## App information

| Field | Value |
|--------|--------|
| Name | LyveeInvest (or LyveeInvest Analyzer if Name is taken) |
| Subtitle (≤30 chars) | Rule-based stock snapshots |
| Bundle ID | com.lyveeinvest.app |
| Primary language | English (U.S.) |
| Category | Finance |
| Secondary | Productivity (optional) |
| Content rights | Does not contain third-party content you don’t have rights to |
| Age rating | 4+ (see questionnaire below) |
| Price | Free |
| In-App Purchases | None |

**Subtitle alternatives (≤30):** `Quick ticker scores` · `Finnhub & Yahoo scores`

---

## Promotional text (170 chars, editable anytime)

```
Search any ticker for live market data (Finnhub & Yahoo Finance), transparent ASYM / VAL / RISK scores, a price chart, and an on-device portfolio—no account required.
```

---

## Description

```
Open a ticker. Get a clear, rule-based read in seconds—live market data, three plain scores, a chart you can scrub, and a portfolio that stays on your phone.

LyveeInvest is built for people who want signal without an account, without AI essays, and without guessing what a black-box “score” means. Every number follows a formula you can open in Help.

WHAT YOU GET ON A TICKER
• Live snapshot via Finnhub & Yahoo Finance—price, 52-week range, market cap, forward P/E, revenue growth, sector, and more
• Three scores from 0–10: ASYM (setup), VAL (value), RISK (risk)
• Short-term and long-term views, then one composite verdict so you can compare names quickly
• A price chart with ranges from 1 day to full history—drag to see price at a point in time

YOUR HOLDINGS, ON DEVICE
• Add positions from a ticker page or the portfolio screen
• See value, sector mix, and exposure at a glance
• Export or import a simple CSV (symbol, name, shares) when you switch phones
• No login and no cloud portfolio—your list stays on the device

WHY IT’S DIFFERENT
• Rules you can inspect, not generated prose
• Fast path: search → scores → chart → optional add to holdings
• Free to use for personal research

Not investment advice. Scores are mechanical formulas on public market data. Markets move; always do your own research.
```

---

## Keywords (≤100 characters, comma-separated)

```
stocks,ticker,finance,investing,portfolio,yahoo,analysis,pe,valuation,risk,chart,holdings
```

(Paste into ASC and trim if the counter goes over 100.)

---

## What’s New (1.0.0)

```
Welcome to LyveeInvest 1.0—search tickers, see rule-based scores and charts, and track holdings on your device.
```

---

## Support & URLs

| Field | Value |
|--------|--------|
| Support URL | Publish [`docs/support.md`](support.md) as a public Google Doc (https) |
| Marketing URL | Optional — leave blank |
| Privacy Policy URL | Publish [`docs/privacy-policy.md`](privacy-policy.md) as a public Google Doc (https) |
| Copyright | `2026 Hung Do` (or your legal name) |

### How to get the https URLs (private GitHub won’t work as a public link)

1. Open [`docs/privacy-policy.md`](privacy-policy.md) and [`docs/support.md`](support.md).
2. Create two Google Docs → paste the content (title each clearly).
3. **Share** → General access → **Anyone with the link** → Viewer.
4. Copy each link into App Store Connect (Privacy Policy URL / Support URL).

---

## App Privacy (nutrition labels) — typical answers for this app

LyveeInvest has **no accounts**. Be accurate; adjust if you later add analytics.

| Data type | Collect? | Linked to user? | Used for tracking? | Notes |
|-----------|----------|-----------------|--------------------|-------|
| Contact Info | No | — | — | |
| Health / Financial Info (purchases) | No | — | — | Portfolio is on-device only |
| Location | No | — | — | |
| Sensitive Info | No | — | — | |
| Contacts / User Content | No* | — | — | *Holdings stay on device; usually declare “not collected” by you as developer if never leave the device. If ASC asks about data that never leaves the device, follow Apple’s latest “Data Not Collected” guidance. |
| Identifiers / Usage / Diagnostics | No (unless you add analytics later) | — | — | |

Practical ASC choice many solo apps use with no analytics SDK: **Data Not Collected** — only if true for everything Apple lists. If ticker queries to your API count as “Product Interaction” / “Other Usage Data,” declare that as collected, **not** linked to identity, **not** used for tracking, purpose: App Functionality.

---

## Age rating questionnaire (typical)

- Unrestricted web browsing: **No**
- Gambling / contests: **No**
- Mature / horror / violence / weapons: **No**
- Medical / drugs / alcohol / tobacco: **No**
- Profanity / mature themes: **No**
- Expected rating: **4+**

Finance content alone does not force a higher rating when there’s no gambling.

---

## App Review Information

| Field | Suggested |
|--------|-----------|
| Sign-in required? | **No** |
| Demo account | Leave blank |
| Contact phone | Your real phone |
| Contact email | lyveelabs@gmail.com |
| Notes | “No account. On launch, search a ticker (e.g. AAPL), open results for chart + scores. Portfolio is optional under Portfolio; holdings stay on device. First load after idle may take up to ~1 minute while the free API wakes. Not investment advice.” |

---

## Screenshots (prepare ahead)

Capture on a 6.7" iPhone (or Asc required sizes), dark UI:

1. Search / empty or results header  
2. Company + chart with range tabs  
3. Score cards (ASYM / VAL / RISK)  
4. Verdict  
5. Portfolio overview (donut / holdings)  

---

## Before Submit for Review checklist

- [ ] Privacy Policy URL live (https)  
- [ ] Support URL live (https)  
- [ ] Screenshots uploaded for 1.0.0  
- [ ] Build **1.0.0** selected (not TestFlight-only 0.2.0)  
- [ ] Export compliance: uses standard encryption only → **No** (matches `ITSAppUsesNonExemptEncryption: false`)  
- [ ] Content rights / advertising ID: no tracking ads  
