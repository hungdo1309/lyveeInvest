"""Finnhub quote + fundamentals mapped to Yahoo-like keys for scoring."""

from __future__ import annotations

import json
import logging
import os
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Any

_log = logging.getLogger("lyveeinvest.finnhub")
_BASE = "https://finnhub.io/api/v1"
_TIMEOUT_S = 12.0


def finnhub_api_key() -> str | None:
    key = (os.environ.get("FINNHUB_API_KEY") or "").strip()
    return key or None


def _get_json(path: str, params: dict[str, str]) -> dict[str, Any] | None:
    key = finnhub_api_key()
    if not key:
        return None
    query = urllib.parse.urlencode({**params, "token": key})
    url = f"{_BASE}{path}?{query}"
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "LyveeInvest/1.0", "Accept": "application/json"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=_TIMEOUT_S) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            data = json.loads(raw) if raw else {}
            return data if isinstance(data, dict) else None
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read().decode("utf-8", errors="replace")[:300]
        except Exception:
            pass
        _log.warning("Finnhub %s HTTP %s: %s", path, exc.code, body)
        return None
    except Exception as exc:  # noqa: BLE001
        _log.warning("Finnhub %s failed: %s: %s", path, type(exc).__name__, exc)
        return None


def _num(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number:  # NaN
        return None
    return number


def _ratio_from_pct_or_decimal(value: Any) -> float | None:
    """Yahoo-style ratio: accept Finnhub percent (25.3) or decimal (0.253)."""
    number = _num(value)
    if number is None:
        return None
    if abs(number) > 1.0:
        return number / 100.0
    return number


def _yield_as_percent(value: Any) -> float | None:
    """Store dividend yield as percent points (e.g. 0.45 for 0.45%)."""
    number = _num(value)
    if number is None:
        return None
    # Rare Finnhub decimals like 0.0045 → 0.45%
    if 0 < abs(number) < 0.05:
        return number * 100.0
    return number


def fetch_finnhub_info(symbol: str) -> dict[str, Any] | None:
    """
    Pull quote + profile + metrics (+ price target) and map to Yahoo-like keys.
    Returns None if no API key or quote price is missing.
    """
    if not finnhub_api_key():
        return None

    sym = symbol.strip().upper()
    if not sym:
        return None

    with ThreadPoolExecutor(max_workers=4) as pool:
        fut_quote = pool.submit(_get_json, "/quote", {"symbol": sym})
        fut_profile = pool.submit(_get_json, "/stock/profile2", {"symbol": sym})
        fut_metric = pool.submit(
            _get_json, "/stock/metric", {"symbol": sym, "metric": "all"}
        )
        fut_target = pool.submit(_get_json, "/stock/price-target", {"symbol": sym})
        quote = fut_quote.result() or {}
        profile = fut_profile.result() or {}
        metric_wrap = fut_metric.result() or {}
        target = fut_target.result() or {}

    metric = metric_wrap.get("metric") if isinstance(metric_wrap, dict) else None
    if not isinstance(metric, dict):
        metric = {}

    price = _num(quote.get("c"))
    prev = _num(quote.get("pc"))
    if price is None or price <= 0:
        # Market closed / bad symbol — try previous close.
        price = prev
    if price is None or price <= 0:
        _log.warning("Finnhub quote missing price for %s: %s", sym, quote)
        return None

    mcap_millions = _num(profile.get("marketCapitalization"))
    market_cap = mcap_millions * 1_000_000.0 if mcap_millions is not None else None

    name = profile.get("name")
    info: dict[str, Any] = {
        "symbol": sym,
        "shortName": name,
        "longName": name,
        "sector": profile.get("finnhubIndustry") or profile.get("sector"),
        "industry": profile.get("finnhubIndustry") or profile.get("industry"),
        "currency": profile.get("currency") or "USD",
        "currentPrice": price,
        "regularMarketPrice": price,
        "previousClose": prev,
        "marketCap": market_cap,
        "fiftyTwoWeekHigh": _num(metric.get("52WeekHigh")),
        "fiftyTwoWeekLow": _num(metric.get("52WeekLow")),
        "trailingPE": _num(
            metric.get("peNormalizedAnnual")
            or metric.get("peTTM")
            or metric.get("peBasicExclExtraTTM")
        ),
        "forwardPE": _num(metric.get("forwardPE") or metric.get("peExclExtraAnnual")),
        "pegRatio": _num(metric.get("pegRatio") or metric.get("pegTTM")),
        "priceToSalesTrailing12Months": _num(
            metric.get("psTTM") or metric.get("psAnnual")
        ),
        "priceToBook": _num(metric.get("pbAnnual") or metric.get("pbQuarterly")),
        "enterpriseToEbitda": _num(
            metric.get("enterpriseValueEbitdaTTM")
            or metric.get("enterpriseValueEbitdaAnnual")
        ),
        "revenueGrowth": _ratio_from_pct_or_decimal(
            metric.get("revenueGrowthTTMYoy")
            or metric.get("revenueGrowthQuarterlyYoy")
        ),
        "beta": _num(metric.get("beta")),
        "twoHundredDayAverage": _num(
            metric.get("200DayMA") or metric.get("priceAvg200")
        ),
        "fiftyDayAverage": _num(metric.get("50DayMA") or metric.get("priceAvg50")),
        "profitMargins": _ratio_from_pct_or_decimal(
            metric.get("netProfitMarginTTM") or metric.get("netMargin")
        ),
        "debtToEquity": _num(
            metric.get("totalDebt/totalEquityAnnual")
            or metric.get("totalDebtToEquityAnnual")
        ),
        "currentRatio": _num(
            metric.get("currentRatioAnnual") or metric.get("currentRatioQuarterly")
        ),
        "payoutRatio": _ratio_from_pct_or_decimal(
            metric.get("payoutRatioTTM") or metric.get("payoutRatioAnnual")
        ),
        "dividendYield": _yield_as_percent(
            metric.get("dividendYieldIndicatedAnnual")
            or metric.get("currentDividendYieldTTM")
        ),
        "trailingAnnualDividendYield": None,
        "shortPercentOfFloat": _ratio_from_pct_or_decimal(
            metric.get("shortPercentOutstanding")
            or metric.get("shortInterestPercent")
        ),
        "targetMeanPrice": _num(target.get("targetMean") or target.get("targetMedian")),
        "_source": "finnhub",
    }

    # Prefer decimal yield for Yahoo-compatible trailing field when we have percent.
    dy = info.get("dividendYield")
    if isinstance(dy, (int, float)):
        info["trailingAnnualDividendYield"] = float(dy) / 100.0

    # Drop nulls so slim/merge logic stays clean.
    return {k: v for k, v in info.items() if v is not None}
