"""Yahoo Finance helpers via yfinance — cached and slimmed for cost."""

from __future__ import annotations

import logging
import threading
import time
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import yfinance as yf

from app.finnhub import fetch_finnhub_info, finnhub_api_key

_log = logging.getLogger("lyveeinvest.yahoo")

# In-process TTL caches: cut repeat Yahoo calls (retries, re-opens, typing).
_TICKER_TTL_S = 120.0
_SEARCH_TTL_S = 60.0
_CHART_TTL_S = 120.0
_TICKER_CACHE_MAX = 128
_SEARCH_CACHE_MAX = 64
_CHART_CACHE_MAX = 96

_lock = threading.Lock()
_ticker_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_search_cache: dict[tuple[str, int], tuple[float, list[dict[str, Any]]]] = {}
_chart_cache: dict[tuple[str, str], tuple[float, dict[str, Any]]] = {}

# Period/interval wide enough to cover each lookback. Windows are clipped
# in _clip_chart_window so every range ends at now:
# 1D = last 24h, 1W = last week, 5Y = last 5 years, ALL = full history.
_CHART_RANGES: dict[str, tuple[str, str]] = {
    "1d": ("5d", "5m"),
    "1w": ("1mo", "5m"),
    "1m": ("3mo", "1d"),
    "3m": ("6mo", "1d"),
    "1y": ("2y", "1d"),
    "5y": ("10y", "1wk"),
    "all": ("max", "1wk"),
}

_MS_HOUR = 60 * 60 * 1000
_MS_DAY = 24 * _MS_HOUR
_ET = ZoneInfo("America/New_York")


def _chart_window_ms(range_key: str, now_ms: int) -> tuple[int | None, int | None]:
    """Inclusive start and exclusive end for a chart range. End None means now."""
    day = _MS_DAY
    if range_key == "1d":
        return now_ms - day, None
    if range_key == "1w":
        return now_ms - 7 * day, None
    if range_key == "1m":
        return now_ms - 30 * day, None
    if range_key == "3m":
        return now_ms - 90 * day, None
    if range_key == "1y":
        return now_ms - 365 * day, None
    if range_key == "5y":
        return now_ms - 5 * 365 * day, None
    # ALL is the full history through the latest bar.
    return None, None


def _clip_chart_window(
    points: list[dict[str, Any]], range_key: str, now_ms: int
) -> list[dict[str, Any]]:
    start_ms, end_ms = _chart_window_ms(range_key, now_ms)
    clipped: list[dict[str, Any]] = []
    for point in points:
        t_ms = int(point["t"])
        if start_ms is not None and t_ms < start_ms:
            continue
        if end_ms is not None and t_ms >= end_ms:
            continue
        clipped.append(point)
    return clipped


def _latest_session_points(points: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not points:
        return []
    session_date = datetime.fromtimestamp(int(points[-1]["t"]) / 1000, _ET).date()
    session: list[dict[str, Any]] = []
    for point in points:
        point_date = datetime.fromtimestamp(int(point["t"]) / 1000, _ET).date()
        if point_date == session_date:
            session.append(point)
    return session


def normalize_ticker(raw: str) -> str:
    cleaned = "".join(ch for ch in raw.upper().strip() if ch.isalnum() or ch in ".-")
    return cleaned


def _cache_get(cache: dict, key: Any, ttl: float) -> Any | None:
    entry = cache.get(key)
    if entry is None:
        return None
    expires_at, value = entry
    if time.monotonic() >= expires_at:
        cache.pop(key, None)
        return None
    return value


def _cache_set(cache: dict, key: Any, value: Any, ttl: float, max_size: int) -> None:
    now = time.monotonic()
    if len(cache) >= max_size:
        # Drop expired first, then oldest by expiry
        expired = [k for k, (exp, _) in cache.items() if now >= exp]
        for k in expired:
            cache.pop(k, None)
        while len(cache) >= max_size:
            oldest_key = min(cache.items(), key=lambda item: item[1][0])[0]
            cache.pop(oldest_key, None)
    cache[key] = (now + ttl, value)


def search_tickers(query: str, limit: int = 10) -> list[dict[str, Any]]:
    q = query.strip()
    if len(q) < 1:
        return []

    cache_key = (q.lower(), limit)
    with _lock:
        cached = _cache_get(_search_cache, cache_key, _SEARCH_TTL_S)
        if cached is not None:
            return [dict(row) for row in cached]

    try:
        # Skip news/lists/recommended — quotes only (less Yahoo payload + latency)
        result = yf.Search(
            q,
            max_results=limit,
            news_count=0,
            lists_count=0,
            include_cb=False,
            recommended=0,
        )
        quotes = result.quotes or []
    except Exception:
        return []

    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in quotes:
        symbol = (row.get("symbol") or "").strip().upper()
        if not symbol or symbol in seen:
            continue
        quote_type = (row.get("quoteType") or row.get("typeDisp") or "").upper()
        if quote_type and quote_type not in {
            "EQUITY",
            "ETF",
            "MUTUALFUND",
            "INDEX",
            "ECNQUOTE",
        }:
            if quote_type in {"OPTION", "FUTURE", "CURRENCY", "CRYPTOCURRENCY"}:
                continue

        seen.add(symbol)
        name = row.get("longname") or row.get("shortname") or symbol
        out.append(
            {
                "symbol": symbol,
                "name": name,
                "exchange": row.get("exchDisp") or row.get("exchange"),
                "type": row.get("typeDisp") or row.get("quoteType"),
                "sector": row.get("sectorDisp") or row.get("sector"),
            }
        )
        if len(out) >= limit:
            break

    if out:
        with _lock:
            _cache_set(_search_cache, cache_key, out, _SEARCH_TTL_S, _SEARCH_CACHE_MAX)
    return [dict(row) for row in out]


def _f(info: dict[str, Any], *keys: str) -> float | None:
    for key in keys:
        value = info.get(key)
        if value is None:
            continue
        try:
            number = float(value)
        except (TypeError, ValueError):
            continue
        if number == number:
            return number
    return None


def _format_market_cap(value: float | None) -> str | None:
    if value is None:
        return None
    abs_v = abs(value)
    if abs_v >= 1e12:
        return f"${value / 1e12:.2f}T"
    if abs_v >= 1e9:
        return f"${value / 1e9:.2f}B"
    if abs_v >= 1e6:
        return f"${value / 1e6:.2f}M"
    return f"${value:,.0f}"


def _slim_info(info: dict[str, Any]) -> dict[str, Any]:
    """Drop bulky unused Yahoo fields before caching / scoring."""
    slim = dict(info)
    slim.pop("companyOfficers", None)
    slim.pop("longBusinessSummary", None)
    return slim


def _fast_info_dict(stock: yf.Ticker) -> dict[str, Any]:
    """Best-effort map of fast_info → quote-like keys (when .info is blocked)."""
    out: dict[str, Any] = {}
    try:
        fi = stock.fast_info
    except Exception:
        return out
    mapping = {
        "lastPrice": "regularMarketPrice",
        "previousClose": "previousClose",
        "yearLow": "fiftyTwoWeekLow",
        "yearHigh": "fiftyTwoWeekHigh",
        "marketCap": "marketCap",
        "currency": "currency",
        "fiftyDayAverage": "fiftyDayAverage",
        "twoHundredDayAverage": "twoHundredDayAverage",
    }
    for src, dest in mapping.items():
        try:
            val = fi[src] if not isinstance(fi, dict) else fi.get(src)
        except Exception:
            try:
                val = getattr(fi, src, None)
            except Exception:
                val = None
        if val is not None:
            out[dest] = val
    return out


def _history_fallback(stock: yf.Ticker) -> dict[str, Any]:
    """Price + rough 52W range from history when quote APIs fail (common on cloud IPs)."""
    out: dict[str, Any] = {}
    try:
        year = stock.history(period="1y", interval="1d", auto_adjust=True)
    except Exception:
        year = None
    if year is not None and not year.empty and "Close" in year.columns:
        closes = year["Close"].dropna()
        if not closes.empty:
            out["regularMarketPrice"] = float(closes.iloc[-1])
            out["fiftyTwoWeekLow"] = float(closes.min())
            out["fiftyTwoWeekHigh"] = float(closes.max())
            if len(closes) > 1:
                out["previousClose"] = float(closes.iloc[-2])
    return out


def _diagnose_yahoo_error(exc: BaseException) -> dict[str, Any]:
    """Extract status/body/headers from Yahoo HTTP failures for Render logs."""
    diag: dict[str, Any] = {
        "type": type(exc).__name__,
        "message": str(exc)[:500],
    }
    resp = getattr(exc, "response", None)
    if resp is None and getattr(exc, "args", None) and len(exc.args) >= 3:
        # curl_cffi: HTTPError(msg, code, response)
        resp = exc.args[2]
    if resp is None:
        return diag

    diag["status"] = getattr(resp, "status_code", None)
    diag["reason"] = getattr(resp, "reason", None) or None
    try:
        text = getattr(resp, "text", None)
        if text is None and hasattr(resp, "content"):
            raw = resp.content
            text = raw.decode("utf-8", errors="replace") if isinstance(raw, bytes) else str(raw)
        diag["body"] = (text or "")[:1200]
    except Exception as body_exc:  # noqa: BLE001
        diag["body_error"] = f"{type(body_exc).__name__}: {body_exc}"
    try:
        headers = getattr(resp, "headers", None) or {}
        # Keep a small allowlist — useful for crumb/cookie/block hints.
        interesting = (
            "www-authenticate",
            "x-envoy-upstream-service-time",
            "x-request-id",
            "content-type",
            "content-length",
            "set-cookie",
            "cache-control",
        )
        slim: dict[str, str] = {}
        for key, val in headers.items():
            lk = str(key).lower()
            if lk in interesting or lk.startswith("x-yahoo") or lk.startswith("x-request"):
                slim[str(key)] = str(val)[:200]
        if slim:
            diag["headers"] = slim
    except Exception as hdr_exc:  # noqa: BLE001
        diag["headers_error"] = f"{type(hdr_exc).__name__}: {hdr_exc}"
    return diag


def _load_ticker_info(
    stock: yf.Ticker,
) -> tuple[dict[str, Any], str | None, dict[str, Any] | None]:
    """
    Load quote fields for scoring/snapshot.
    Returns (info, warning, yahoo_diag). Warning set when degraded fallbacks used.
    """
    warning: str | None = None
    diag: dict[str, Any] | None = None
    info: dict[str, Any] = {}

    try:
        raw = stock.info or {}
        if isinstance(raw, dict) and raw:
            info = _slim_info(raw)
    except Exception as exc:  # noqa: BLE001
        info = {}
        diag = _diagnose_yahoo_error(exc)
        _log.warning("Yahoo stock.info failed: %s", diag)

    price = _f(info, "currentPrice", "regularMarketPrice", "previousClose")
    if price is None or (
        not info.get("shortName") and not info.get("longName")
    ):
        # Cloud hosts (e.g. Render free) often get Yahoo quote/crumb failures
        # while history still works — fill gaps instead of 500'ing.
        warning = "yahoo_degraded"
        if diag is None:
            diag = {
                "type": "EmptyInfo",
                "message": "stock.info returned no usable quote fields",
            }
            _log.warning("Yahoo stock.info empty/unusable: %s", diag)
        for extra in (_fast_info_dict(stock), _history_fallback(stock)):
            for key, val in extra.items():
                if key not in info or info.get(key) in (None, "", 0):
                    info[key] = val
        if not info.get("symbol"):
            info["symbol"] = stock.ticker

    return info, warning, diag


# Snapshot + scoring fields. Finnhub is consulted only when Yahoo left one empty.
_NEEDED_NUMERIC_KEYS = (
    "fiftyTwoWeekLow",
    "fiftyTwoWeekHigh",
    "marketCap",
    "forwardPE",
    "trailingPE",
    "revenueGrowth",
    "targetMeanPrice",
    "beta",
    "priceToBook",
    "priceToSalesTrailing12Months",
    "pegRatio",
    "enterpriseToEbitda",
    "twoHundredDayAverage",
    "fiftyDayAverage",
    "shortPercentOfFloat",
    "profitMargins",
    "debtToEquity",
    "currentRatio",
    "payoutRatio",
)


def _blank(value: Any) -> bool:
    if value is None or value == "":
        return True
    return isinstance(value, float) and value != value


def _has_price(info: dict[str, Any]) -> bool:
    return _f(info, "currentPrice", "regularMarketPrice", "previousClose") is not None


def _has_name(info: dict[str, Any]) -> bool:
    return bool(info.get("shortName") or info.get("longName"))


def _yahoo_missing_needed(info: dict[str, Any]) -> bool:
    """True when Yahoo did not return a field the snapshot or scores use."""
    if not _has_price(info) or not _has_name(info):
        return True
    if _f(info, "trailingAnnualDividendYield", "dividendYield") is None:
        return True
    if _blank(info.get("sector")) or _blank(info.get("industry")):
        return True
    return any(_f(info, key) is None for key in _NEEDED_NUMERIC_KEYS)


def _fill_missing(info: dict[str, Any], extra: dict[str, Any]) -> bool:
    """Copy Finnhub values only into keys Yahoo left empty. Returns True if anything changed."""
    filled = False
    yahoo_has_price = _has_price(info)
    yahoo_has_name = _has_name(info)
    yahoo_has_yield = _f(info, "trailingAnnualDividendYield", "dividendYield") is not None
    price_keys = {"currentPrice", "regularMarketPrice", "previousClose"}
    name_keys = {"shortName", "longName"}
    yield_keys = {"trailingAnnualDividendYield", "dividendYield"}
    for key, value in extra.items():
        if key == "_source" or _blank(value):
            continue
        # Keep Yahoo's quote even when it used a sibling field name.
        if key in price_keys and yahoo_has_price:
            continue
        if key in name_keys and yahoo_has_name:
            continue
        if key in yield_keys and yahoo_has_yield:
            continue
        if _blank(info.get(key)):
            info[key] = value
            filled = True
    return filled


def fetch_ticker_payload(ticker: str, *, bypass_cache: bool = False) -> dict[str, Any]:
    symbol = normalize_ticker(ticker)
    if not symbol:
        return {"ok": False, "error": "Enter a ticker symbol.", "ticker": ticker}

    if not bypass_cache:
        with _lock:
            cached = _cache_get(_ticker_cache, symbol, _TICKER_TTL_S)
            if cached is not None:
                return cached

    warning: str | None = None
    yahoo_diag: dict[str, Any] | None = None
    info: dict[str, Any] = {}

    # Yahoo first. History/fast_info inside _load_ticker_info still count as Yahoo.
    stock = yf.Ticker(symbol)
    # Skip complementary timeseries fetch (trailingPegRatio). Scoring uses pegRatio.
    try:
        stock._quote._already_fetched_complementary = True  # type: ignore[attr-defined]
    except Exception:
        pass

    try:
        info, warning, yahoo_diag = _load_ticker_info(stock)
        info = _slim_info(info)
    except Exception as exc:  # noqa: BLE001 — Finnhub can still fill a failed Yahoo pull
        yahoo_diag = _diagnose_yahoo_error(exc)
        warning = "yahoo_degraded"
        _log.warning("Yahoo fetch_ticker_payload failed: %s", yahoo_diag)
        info = {}

    yahoo_usable = _has_price(info) or _has_name(info)

    # Finnhub only for gaps Yahoo could not fill.
    if finnhub_api_key() and _yahoo_missing_needed(info):
        try:
            fh = fetch_finnhub_info(symbol)
        except Exception as exc:  # noqa: BLE001
            _log.warning("Finnhub fetch failed: %s: %s", type(exc).__name__, exc)
            fh = None
        if fh and _fill_missing(info, fh):
            info["_source"] = "yahoo+finnhub" if yahoo_usable else "finnhub"
        elif yahoo_usable:
            info["_source"] = "yahoo"
    elif yahoo_usable:
        info["_source"] = "yahoo"

    price = _f(info, "currentPrice", "regularMarketPrice", "previousClose")
    name = info.get("shortName") or info.get("longName")
    if price is None and not name and yahoo_diag and not finnhub_api_key():
        return {
            "ok": False,
            "error": (
                "Market data temporarily unavailable from the host. "
                "Try again in a minute."
            ),
            "ticker": symbol,
            "yahoo_diag": yahoo_diag,
        }
    if price is None and not name and not info.get("symbol"):
        hint = (
            "Set FINNHUB_API_KEY on the API host, or try again later."
            if not finnhub_api_key()
            else "Check the ticker and try again."
        )
        return {
            "ok": False,
            "error": f"No data for “{symbol}”. {hint}",
            "ticker": symbol,
        }

    low = _f(info, "fiftyTwoWeekLow")
    high = _f(info, "fiftyTwoWeekHigh")
    pct_of_range = None
    range_half: str | None = None
    if price is not None and low is not None and high is not None and high > low:
        pct_of_range = (price - low) / (high - low) * 100
        range_half = "upper" if pct_of_range >= 50 else "lower"

    fwd_pe = _f(info, "forwardPE")
    rev_growth = _f(info, "revenueGrowth")
    market_cap = _f(info, "marketCap")
    trailing_yield = _f(info, "trailingAnnualDividendYield")
    quote_yield = _f(info, "dividendYield")
    if trailing_yield is not None:
        dividend_yield_pct = trailing_yield * 100 if trailing_yield <= 1 else trailing_yield
    elif quote_yield is not None:
        dividend_yield_pct = quote_yield
    else:
        dividend_yield_pct = None

    snapshot = {
        "price": price,
        "price_display": f"${price:,.2f}" if price is not None else None,
        "fifty_two_week_low": low,
        "fifty_two_week_high": high,
        "fifty_two_week_range_display": (
            f"${low:,.2f} - ${high:,.2f}" if low is not None and high is not None else None
        ),
        "pct_of_range": pct_of_range,
        "range_half": range_half,
        "market_cap": market_cap,
        "market_cap_display": _format_market_cap(market_cap),
        "forward_pe": fwd_pe,
        "forward_pe_display": f"{fwd_pe:.1f}" if fwd_pe is not None else None,
        "revenue_growth": rev_growth,
        "revenue_growth_display": (
            f"{rev_growth * 100:+.1f}%" if rev_growth is not None else None
        ),
        "dividend_yield": dividend_yield_pct,
        "dividend_yield_display": (
            f"{dividend_yield_pct:.2f}%" if dividend_yield_pct is not None else None
        ),
        "sector": info.get("sector"),
        "industry": info.get("industry"),
        "sector_industry_display": " / ".join(
            part for part in [info.get("sector"), info.get("industry")] if part
        )
        or None,
        "name": name,
        "currency": info.get("currency") or "USD",
        "target_mean_price": _f(info, "targetMeanPrice"),
        "beta": _f(info, "beta"),
        "trailing_pe": _f(info, "trailingPE"),
        "price_to_book": _f(info, "priceToBook"),
        "price_to_sales": _f(info, "priceToSalesTrailing12Months"),
    }

    payload = {
        "ok": True,
        "ticker": symbol,
        "snapshot": snapshot,
        "raw": info,
        "warning": warning,
        "yahoo_diag": yahoo_diag,
    }

    with _lock:
        _cache_set(_ticker_cache, symbol, payload, _TICKER_TTL_S, _TICKER_CACHE_MAX)
    return payload


def fetch_chart_history(
    ticker: str,
    range_key: str = "1m",
    *,
    bypass_cache: bool = False,
) -> dict[str, Any]:
    """Return close-price series for a simple sparkline-style chart."""
    symbol = normalize_ticker(ticker)
    if not symbol:
        return {"ok": False, "error": "Enter a ticker symbol.", "ticker": ticker}

    key = range_key.strip().lower()
    if key not in _CHART_RANGES:
        return {
            "ok": False,
            "error": f"Unsupported range “{range_key}”.",
            "ticker": symbol,
        }

    cache_key = (symbol, key)
    if not bypass_cache:
        with _lock:
            cached = _cache_get(_chart_cache, cache_key, _CHART_TTL_S)
            if cached is not None:
                return cached

    period, interval = _CHART_RANGES[key]
    # Intraday ranges include pre/post so 1D keeps moving after the regular close.
    # Yahoo's extended tape is not a full 23-hour session for every name.
    include_prepost = interval in {"5m", "30m", "15m", "60m", "1h", "90m"}
    stock = yf.Ticker(symbol)
    try:
        frame = stock.history(
            period=period,
            interval=interval,
            auto_adjust=True,
            prepost=include_prepost,
        )
    except Exception as exc:  # noqa: BLE001 — surface Yahoo failures cleanly
        return {
            "ok": False,
            "error": f"Could not load chart data ({exc}).",
            "ticker": symbol,
        }

    if frame is None or frame.empty or "Close" not in frame.columns:
        return {
            "ok": False,
            "error": f"No chart data for “{symbol}”.",
            "ticker": symbol,
        }

    points: list[dict[str, Any]] = []
    for ts, row in frame.iterrows():
        close = row.get("Close")
        try:
            price = float(close)
        except (TypeError, ValueError):
            continue
        if price != price:  # NaN
            continue
        # pandas Timestamp → ms epoch
        try:
            t_ms = int(ts.timestamp() * 1000)
        except Exception:
            continue
        points.append({"t": t_ms, "close": round(price, 4)})

    raw_points = points
    points = _clip_chart_window(raw_points, key, int(time.time() * 1000))
    if key == "1d" and len(points) < 2:
        points = _latest_session_points(raw_points)

    if len(points) < 2:
        return {
            "ok": False,
            "error": f"Not enough chart points for “{symbol}”.",
            "ticker": symbol,
        }

    first = points[0]["close"]
    last = points[-1]["close"]
    change = last - first
    change_pct = (change / first * 100.0) if first else 0.0

    payload = {
        "ok": True,
        "ticker": symbol,
        "range": key,
        "currency": "USD",
        "points": points,
        "first": first,
        "last": last,
        "change": round(change, 4),
        "change_pct": round(change_pct, 4),
    }
    with _lock:
        _cache_set(_chart_cache, cache_key, payload, _CHART_TTL_S, _CHART_CACHE_MAX)
    return payload


def fetch_portfolio_history(
    holdings: list[dict[str, Any]],
    range_key: str = "1d",
    *,
    bypass_cache: bool = False,
) -> dict[str, Any]:
    """Sum current shares times each holding's own chart for this range.

    Dates stay on the individual ticker bars. The value at each bar is the
    portfolio total, carrying the last price forward when one symbol skips a bar.
    """
    merged: dict[str, float] = {}
    for row in holdings:
        symbol = normalize_ticker(str(row.get("symbol") or ""))
        try:
            shares = float(row.get("shares"))
        except (TypeError, ValueError):
            continue
        if not symbol or shares <= 0:
            continue
        merged[symbol] = merged.get(symbol, 0.0) + shares

    legs = sorted(merged.items())
    if not legs:
        return {"ok": False, "error": "Add a holding to chart portfolio value."}

    key = range_key.strip().lower()
    if key not in _CHART_RANGES:
        return {"ok": False, "error": f"Unsupported range “{range_key}”."}

    signature = ",".join(f"{symbol}:{shares:.6f}" for symbol, shares in legs)
    cache_key = (f"portfolio:{signature}", key)
    if not bypass_cache:
        with _lock:
            cached = _cache_get(_chart_cache, cache_key, _CHART_TTL_S)
            if cached is not None:
                return cached

    from concurrent.futures import ThreadPoolExecutor

    def _one(leg: tuple[str, float]) -> tuple[str, float, dict[str, Any]]:
        symbol, shares = leg
        return symbol, shares, fetch_chart_history(symbol, key, bypass_cache=bypass_cache)

    with ThreadPoolExecutor(max_workers=min(4, len(legs))) as pool:
        loaded = list(pool.map(_one, legs))

    prepared: list[tuple[float, dict[int, float]]] = []
    missing: list[str] = []
    for symbol, shares, payload in loaded:
        if not payload.get("ok"):
            missing.append(symbol)
            continue
        series: dict[int, float] = {}
        for point in payload.get("points") or []:
            try:
                t_ms = int(point["t"])
                price = float(point["close"])
            except (TypeError, ValueError, KeyError):
                continue
            if price == price:
                series[t_ms] = price
        if not series:
            missing.append(symbol)
            continue
        prepared.append((shares, series))

    if not prepared:
        return {
            "ok": False,
            "error": "No chart data for these holdings.",
            "missing": missing,
        }

    timestamps = sorted({t_ms for _, series in prepared for t_ms in series})
    ordered = [sorted(series) for _, series in prepared]
    cursor = [0] * len(prepared)
    last_price: list[float | None] = [None] * len(prepared)
    points: list[dict[str, Any]] = []
    for t_ms in timestamps:
        total = 0.0
        priced = False
        for index, (shares, series) in enumerate(prepared):
            times = ordered[index]
            while cursor[index] < len(times) and times[cursor[index]] <= t_ms:
                last_price[index] = series[times[cursor[index]]]
                cursor[index] += 1
            if last_price[index] is None:
                continue
            priced = True
            total += shares * last_price[index]
        if not priced:
            continue
        points.append({"t": t_ms, "close": round(total, 2)})

    if len(points) < 2:
        return {
            "ok": False,
            "error": "Not enough history to chart this portfolio yet.",
            "missing": missing,
        }

    first = points[0]["close"]
    last = points[-1]["close"]
    change = last - first
    change_pct = (change / first * 100.0) if first else 0.0
    payload = {
        "ok": True,
        "range": key,
        "currency": "USD",
        "points": points,
        "first": first,
        "last": last,
        "change": round(change, 2),
        "change_pct": round(change_pct, 4),
        "missing": missing,
    }
    with _lock:
        _cache_set(_chart_cache, cache_key, payload, _CHART_TTL_S, _CHART_CACHE_MAX)
    return payload
