# Lyvee Invest

Phone app for quick, **rule-based** stock snapshots and an on-device portfolio. No AI. No accounts. Holdings stay on the phone (SQLite); the API has no user database.

## Stack

| Layer | Tech |
|---|---|
| Mobile | Expo (React Native) |
| API | FastAPI |
| Data | yfinance (Yahoo Finance) first; Finnhub only for fields Yahoo cannot return |

## What it shows

1. Live snapshot (price, 52W range, market cap, fwd P/E, rev growth, sector)
2. Three formula scores: **ASYM**, **VAL**, **RISK**
3. Composite verdict: `(ASYM + VAL + (10 - RISK)) / 3`
4. On-device portfolio: pie or total-value chart, letter grade, sector exposure, holdings list with sort/search, CSV backup

## Run locally

### 1. API

```bash
cd /c/Users/hungd/Projects/lyveeInvest/api
python -m venv .venv
source .venv/Scripts/activate   # Git Bash
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8001
```

Health check: http://localhost:8001/api/health  
Example: http://localhost:8001/api/analyze?ticker=AAPL

### 2. Mobile

```bash
cd /c/Users/hungd/Projects/lyveeInvest/mobile
npm install
npx expo start --tunnel --clear
```

- iOS simulator: API defaults to `http://localhost:8001`
- Android emulator: API defaults to `http://10.0.2.2:8001`
- Physical phone (Expo Go): set your PC's LAN IP in `mobile/.env` (or the shell):

```bash
# Windows PowerShell example — use your machine's Wi‑Fi IP
$env:EXPO_PUBLIC_API_URL="http://192.168.x.x:8001"
npx expo start --tunnel --clear
```

Or create `mobile/.env` from `.env.example` with the same URL.

Phone and PC must be on the same Wi‑Fi. Tunnel mode only helps Metro; the API still needs a reachable LAN URL.

## Project layout

```
api/          FastAPI + Finnhub/yfinance + scoring
mobile/       Expo app (snapshots + local portfolio)
```

## Deploy API for testing (Render free)

1. Push this repo to GitHub (already: `hungdo1309/lyveeInvest`).
2. Render → **New Web Service** → connect the repo.
3. Settings:
   - **Root Directory:** `api`
   - **Runtime:** Docker (uses `api/Dockerfile`)
   - **Instance:** Free
   - **Health check path:** `/api/health`
   - **Env var (recommended):** `FINNHUB_API_KEY` = free key from [finnhub.io](https://finnhub.io) — fallback only when Yahoo cannot return a needed quote or fundamental
   - **Force update (optional):** set any of `MIN_ANDROID_VERSION_CODE`, `MIN_IOS_BUILD_NUMBER`, `MIN_APP_VERSION`, `FORCE_UPDATE_MESSAGE`, `IOS_APP_STORE_ID` — the app reads `/api/app-update` on launch and blocks older store builds (same pattern as LyVee). Leave unset to skip.
4. After deploy, open `https://YOUR-SERVICE.onrender.com/api/health` (should show `"finnhub":"configured"` when the key is set).
5. Point the phone at it in `mobile/.env`:

```bash
EXPO_PUBLIC_API_URL=https://YOUR-SERVICE.onrender.com
```

Then `cd mobile && npx expo start --tunnel --clear` and open in Expo Go.

Free services sleep after ~15 minutes idle; the next request can take about a minute to wake.

## iOS App Store (EAS)

From `mobile/` (Expo account `justhung`, bundle `com.lyveeinvest.app`):

```bash
eas build -p ios --profile production
eas submit -p ios --latest
```

Production builds bake in `EXPO_PUBLIC_API_URL=https://lyveeinvest.onrender.com` via `eas.json`. App version is `1.0.0` in `app.json`. You still need a public Privacy Policy URL before App Review.

## Cost & performance notes

- On resume the app pings `/api/health` once so a slept host can start waking before the next user request. No interval keep-alive, to spare free instance hours
- API caches Yahoo ticker payloads (~2 min), search (~1 min), and charts (~2 min) in memory
- Search requests news/lists are disabled; complementary PEG fetch skipped
- Mobile aborts stale fetches, debounces search (450 ms, min 2 chars), and caches recent results
- Portfolio holdings stay on-device (SQLite); CSV export/import for backup
- Force update: `/api/app-update` + full-screen gate (fail-open if the API is unreachable)
- Header uses a small `logo-96.png` instead of the full 1024 app icon

Bundle ID: `com.lyveeinvest.app` (change before store submit if needed).
