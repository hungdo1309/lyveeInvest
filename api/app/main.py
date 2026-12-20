"""Lyvee Invest API — Yahoo snapshot + rule-based scores (no AI, no DB)."""

from __future__ import annotations

import asyncio
import os
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app.scoring import (
    asymmetry_score,
    horizon_composites,
    risk_score,
    valuation_score,
)
from app.yahoo import (
    fetch_chart_history,
    fetch_portfolio_history,
    fetch_ticker_payload,
    normalize_ticker,
    search_tickers,
)

class PortfolioChartHolding(BaseModel):
    symbol: str = Field(min_length=1, max_length=12)
    shares: float = Field(gt=0, le=1_000_000_000)


class PortfolioChartRequest(BaseModel):
    holdings: list[PortfolioChartHolding] = Field(min_length=1, max_length=40)
    range: str = "1d"
    refresh: bool = False


app = FastAPI(title="Lyvee Invest API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health() -> dict[str, str]:
    from app.finnhub import finnhub_api_key

    return {
        "status": "ok",
        "finnhub": "configured" if finnhub_api_key() else "missing",
    }


def _optional_positive_int(raw: str | None) -> int | None:
    if raw is None:
        return None
    trimmed = raw.strip()
    if not trimmed:
        return None
    try:
        value = int(trimmed, 10)
    except ValueError:
        return None
    return value if value > 0 else None


@app.get("/api/app-update")
async def app_update() -> dict[str, Any]:
    """
    Force-update thresholds for the mobile app (same idea as LyVee).

    Set any of these env vars on the API host when you need to block old builds:
      MIN_ANDROID_VERSION_CODE, MIN_IOS_BUILD_NUMBER, MIN_APP_VERSION,
      FORCE_UPDATE_MESSAGE, IOS_APP_STORE_ID

    Unset / empty / 0 = that check is skipped. Clients fail open if this
    endpoint errors or returns empty thresholds.
    """
    min_app_version = (os.getenv("MIN_APP_VERSION") or "").strip() or None
    message = (os.getenv("FORCE_UPDATE_MESSAGE") or "").strip() or None
    ios_app_store_id = (os.getenv("IOS_APP_STORE_ID") or "").strip() or None
    return {
        "minAndroidVersionCode": _optional_positive_int(
            os.getenv("MIN_ANDROID_VERSION_CODE")
        ),
        "minIosBuildNumber": _optional_positive_int(
            os.getenv("MIN_IOS_BUILD_NUMBER")
        ),
        "minAppVersion": min_app_version,
        "message": message,
        "iosAppStoreId": ios_app_store_id,
    }


@app.get("/api/search")
async def search(
    q: str = Query(..., min_length=2, description="Ticker or company name"),
    limit: int = Query(10, ge=1, le=25),
) -> dict[str, Any]:
    results = await asyncio.to_thread(search_tickers, q, limit)
    return {"query": q.strip(), "results": results}


@app.get("/api/snapshot")
async def snapshot(ticker: str = Query(..., min_length=1)) -> dict[str, Any]:
    symbol = normalize_ticker(ticker)
    try:
        payload = await asyncio.to_thread(fetch_ticker_payload, symbol)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=502,
            detail=(
                "Market data temporarily unavailable "
                f"({type(exc).__name__}). Try again shortly."
            ),
        ) from exc
    if not payload.get("ok"):
        raise HTTPException(status_code=404, detail=payload.get("error", "Not found"))
    return {
        "ticker": payload["ticker"],
        "snapshot": payload["snapshot"],
    }


@app.get("/api/analyze")
async def analyze(
    ticker: str = Query(..., min_length=1),
    refresh: bool = Query(False, description="Skip in-memory Yahoo cache"),
) -> dict[str, Any]:
    """Fetch Yahoo data and return snapshot + ASYM / VAL / RISK + composite."""
    symbol = normalize_ticker(ticker)
    try:
        payload = await asyncio.to_thread(
            fetch_ticker_payload, symbol, bypass_cache=refresh
        )
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=502,
            detail=(
                "Market data temporarily unavailable "
                f"({type(exc).__name__}). Try again shortly."
            ),
        ) from exc
    if not payload.get("ok"):
        raise HTTPException(status_code=404, detail=payload.get("error", "Not found"))

    info = payload["raw"]
    try:
        asym = asymmetry_score(info)
        val = valuation_score(info)
        risk = risk_score(info)
        composite = horizon_composites(asym, val, risk)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=500,
            detail=f"Scoring failed ({type(exc).__name__}).",
        ) from exc

    out: dict[str, Any] = {
        "ticker": payload["ticker"],
        "snapshot": payload["snapshot"],
        "scores": {
            "asymmetry": asym,
            "valuation": val,
            "risk": risk,
        },
        "composite": composite,
    }
    if payload.get("warning"):
        out["warning"] = payload["warning"]
    if payload.get("yahoo_diag"):
        out["yahoo_diag"] = payload["yahoo_diag"]
    raw = payload.get("raw") or {}
    if raw.get("_source"):
        out["source"] = raw["_source"]
    return out


@app.get("/api/chart")
async def chart(
    ticker: str = Query(..., min_length=1),
    range_key: str = Query(
        "1m",
        alias="range",
        description="1d | 1w | 1m | 3m | 1y | 5y | all",
    ),
    refresh: bool = Query(False, description="Skip in-memory Yahoo chart cache"),
) -> dict[str, Any]:
    """Close-price history for the ticker page chart."""
    symbol = normalize_ticker(ticker)
    payload = await asyncio.to_thread(
        fetch_chart_history, symbol, range_key, bypass_cache=refresh
    )
    if not payload.get("ok"):
        raise HTTPException(status_code=404, detail=payload.get("error", "Not found"))
    return {
        "ticker": payload["ticker"],
        "range": payload["range"],
        "currency": payload.get("currency", "USD"),
        "points": payload["points"],
        "first": payload["first"],
        "last": payload["last"],
        "change": payload["change"],
        "change_pct": payload["change_pct"],
    }


@app.post("/api/portfolio-chart")
async def portfolio_chart(body: PortfolioChartRequest) -> dict[str, Any]:
    """Total value of the current share counts over a chart range."""
    holdings = [row.model_dump() for row in body.holdings]
    payload = await asyncio.to_thread(
        fetch_portfolio_history,
        holdings,
        body.range,
        bypass_cache=body.refresh,
    )
    if not payload.get("ok"):
        raise HTTPException(status_code=404, detail=payload.get("error", "Not found"))
    return {
        "ticker": "PORTFOLIO",
        "range": payload["range"],
        "currency": payload.get("currency", "USD"),
        "points": payload["points"],
        "first": payload["first"],
        "last": payload["last"],
        "change": payload["change"],
        "change_pct": payload["change_pct"],
    }
