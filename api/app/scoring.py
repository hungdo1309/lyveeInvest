"""Rule-based ASYM / VAL / RISK scores from Yahoo quote fields.

Each pillar exposes short-term and long-term scores (0–10) so a ticker can
look attractive to hold without looking like a near-term setup (or vice versa).
"""

from __future__ import annotations

from typing import Any


def _f(info: dict[str, Any], *keys: str) -> float | None:
    for key in keys:
        value = info.get(key)
        if value is None:
            continue
        try:
            number = float(value)
        except (TypeError, ValueError):
            continue
        if number == number:  # not NaN
            return number
    return None


def _clamp(value: float, low: float = 0.0, high: float = 10.0) -> float:
    return max(low, min(high, value))


def _round1(value: float) -> float:
    return round(value, 1)


def _avg(values: list[float], default: float = 5.0) -> float:
    if not values:
        return default
    return _round1(sum(values) / len(values))


def _horizon_pair(short: float, long: float) -> dict[str, float]:
    return {
        "short_term": short,
        "long_term": long,
        "score": _round1((short + long) / 2),
    }


def _metric(
    label: str,
    value: str,
    horizons: list[str],
    component: float | None = None,
) -> dict[str, Any]:
    row: dict[str, Any] = {
        "label": label,
        "value": value,
        "horizons": horizons,
    }
    if component is not None:
        row["component"] = _round1(component)
    return row


def _yield_pct(info: dict[str, Any]) -> float | None:
    trailing = _f(info, "trailingAnnualDividendYield")
    if trailing is not None:
        return trailing * 100 if trailing <= 1 else trailing
    raw = _f(info, "dividendYield")
    if raw is None:
        return None
    return raw


def _payout_pct(info: dict[str, Any]) -> float | None:
    raw = _f(info, "payoutRatio")
    if raw is None:
        return None
    return raw * 100 if raw <= 1.5 else raw


def asymmetry_score(info: dict[str, Any]) -> dict[str, Any]:
    price = _f(info, "currentPrice", "regularMarketPrice", "previousClose")
    low = _f(info, "fiftyTwoWeekLow")
    high = _f(info, "fiftyTwoWeekHigh")
    target = _f(info, "targetMeanPrice")
    ma200 = _f(info, "twoHundredDayAverage")

    metrics: list[dict[str, Any]] = []
    short_parts: list[float] = []
    long_parts: list[float] = []

    pct_of_range: float | None = None
    if price is not None and low is not None and high is not None and high > low:
        pct_of_range = (price - low) / (high - low) * 100
        range_short = _clamp(10 - pct_of_range / 10)
        range_long = _clamp(6.5 - (pct_of_range - 50) / 20)
        short_parts.append(range_short)
        long_parts.append(range_long)
        metrics.append(
            _metric(
                "52W range position",
                f"{pct_of_range:.0f}% of range",
                ["short", "long"],
                _round1((range_short + range_long) / 2),
            )
        )

    upside_pct: float | None = None
    if price is not None and target is not None and price > 0:
        upside_pct = (target - price) / price * 100
        target_long = _clamp(5 + upside_pct / 8)
        target_short = _clamp(5 + upside_pct / 12)
        long_parts.append(target_long)
        short_parts.append(target_short)
        metrics.append(
            _metric(
                "Upside to analyst target",
                f"{upside_pct:+.1f}%",
                ["short", "long"],
                _round1((target_short + target_long) / 2),
            )
        )

    if price is not None and ma200 is not None and ma200 > 0:
        vs_ma = (price - ma200) / ma200 * 100
        ma_score = _clamp(5 - vs_ma / 6)
        short_parts.append(ma_score)
        metrics.append(
            _metric(
                "vs 200-day average",
                f"{vs_ma:+.1f}%",
                ["short"],
                ma_score,
            )
        )

    horizons = _horizon_pair(_avg(short_parts), _avg(long_parts))
    return {
        **horizons,
        "label": "ASYM",
        "title": "Asymmetry",
        "description": (
            "Short-term leans on range + trend; long-term leans on analyst upside "
            "and where price sits in the yearly range."
        ),
        "metrics": metrics,
        "why": (
            "Higher short-term when price is washed out vs the 52-week range / 200-day. "
            "Higher long-term when there is meaningful upside to the mean analyst target."
        ),
        "pct_of_range": pct_of_range,
        "upside_to_target_pct": upside_pct,
    }


def valuation_score(info: dict[str, Any]) -> dict[str, Any]:
    forward_pe = _f(info, "forwardPE")
    trailing_pe = _f(info, "trailingPE")
    peg = _f(info, "pegRatio")
    ps = _f(info, "priceToSalesTrailing12Months")
    pb = _f(info, "priceToBook")
    ev_ebitda = _f(info, "enterpriseToEbitda")
    rev_growth = _f(info, "revenueGrowth")
    div_yield = _yield_pct(info)

    metrics: list[dict[str, Any]] = []
    short_parts: list[float] = []
    long_parts: list[float] = []

    pe = forward_pe if forward_pe is not None else trailing_pe
    pe_label = "Forward P/E" if forward_pe is not None else "Trailing P/E"
    if pe is not None and pe > 0:
        pe_score = _clamp(12 - pe / 4)
        short_parts.append(pe_score)
        long_parts.append(pe_score)
        metrics.append(_metric(pe_label, f"{pe:.1f}", ["short", "long"], pe_score))

    if peg is not None and peg > 0:
        peg_score = _clamp(11 - peg * 4)
        peg_long = _clamp(peg_score * 0.85 + 1)
        short_parts.append(peg_score)
        long_parts.append(peg_long)
        metrics.append(
            _metric(
                "PEG ratio",
                f"{peg:.2f}",
                ["short", "long"],
                _round1((peg_score + peg_long) / 2),
            )
        )

    if ps is not None and ps > 0:
        ps_score = _clamp(10 - ps / 1.5)
        long_parts.append(ps_score)
        metrics.append(_metric("P/S (TTM)", f"{ps:.1f}", ["long"], ps_score))

    if pb is not None and pb > 0:
        pb_score = _clamp(10 - pb / 1.2)
        long_parts.append(pb_score)
        metrics.append(_metric("P/B", f"{pb:.1f}", ["long"], pb_score))

    if ev_ebitda is not None and ev_ebitda > 0:
        ev_score = _clamp(11 - ev_ebitda / 3)
        ev_short = _clamp(ev_score * 0.9 + 0.5)
        long_parts.append(ev_score)
        short_parts.append(ev_short)
        metrics.append(
            _metric(
                "EV/EBITDA",
                f"{ev_ebitda:.1f}",
                ["short", "long"],
                _round1((ev_short + ev_score) / 2),
            )
        )

    if div_yield is not None and div_yield > 0.05:
        capped = min(div_yield, 5.0)
        yield_score = _clamp(3 + capped * 1.4)
        long_parts.append(yield_score)
        metrics.append(
            _metric("Dividend yield", f"{div_yield:.2f}%", ["long"], yield_score)
        )

    if rev_growth is not None:
        growth_pct = rev_growth * 100
        growth_short = _clamp(5 + growth_pct / 8)
        growth_long = _clamp(5 + growth_pct / 10)
        short_parts.append(growth_short)
        long_parts.append(growth_long)
        metrics.append(
            _metric(
                "Revenue growth YoY",
                f"{growth_pct:+.1f}%",
                ["short", "long"],
                _round1((growth_short + growth_long) / 2),
            )
        )

    if not short_parts and long_parts:
        short_parts = list(long_parts)
    if not long_parts and short_parts:
        long_parts = list(short_parts)

    horizons = _horizon_pair(_avg(short_parts), _avg(long_parts))
    return {
        **horizons,
        "label": "VAL",
        "title": "Valuation",
        "description": (
            "Short-term emphasizes P/E, PEG, and growth payback; long-term adds "
            "asset/cash-flow multiples and yield."
        ),
        "metrics": metrics,
        "why": (
            "Cheaper near-term earnings multiples lift short-term valuation. "
            "Broader cheapness (P/S, P/B, EV/EBITDA, capped yield) lifts long-term."
        ),
    }


def risk_score(info: dict[str, Any]) -> dict[str, Any]:
    beta = _f(info, "beta")
    short_pct = _f(info, "shortPercentOfFloat")
    profit_margin = _f(info, "profitMargins")
    debt_to_equity = _f(info, "debtToEquity")
    current_ratio = _f(info, "currentRatio")
    payout = _payout_pct(info)
    div_yield = _yield_pct(info)

    metrics: list[dict[str, Any]] = []
    short_parts: list[float] = []
    long_parts: list[float] = []

    if beta is not None:
        beta_score = _clamp(beta * 4.5)
        short_parts.append(beta_score)
        metrics.append(_metric("Beta", f"{beta:.2f}", ["short"], beta_score))

    if short_pct is not None:
        pct = short_pct * 100 if short_pct <= 1 else short_pct
        short_score = _clamp(pct / 2)
        short_parts.append(short_score)
        metrics.append(
            _metric("Short % of float", f"{pct:.1f}%", ["short"], short_score)
        )

    if profit_margin is not None:
        if profit_margin < 0:
            margin_score = 8.0
        elif profit_margin < 0.05:
            margin_score = 6.0
        else:
            margin_score = 3.5
        long_parts.append(margin_score)
        metrics.append(
            _metric(
                "Profit margin",
                f"{profit_margin * 100:.1f}%",
                ["long"],
                margin_score,
            )
        )

    if debt_to_equity is not None:
        de = debt_to_equity / 100 if debt_to_equity > 10 else debt_to_equity
        de_score = _clamp(de * 2.5)
        long_parts.append(de_score)
        metrics.append(_metric("Debt / equity", f"{de:.2f}", ["long"], de_score))

    if current_ratio is not None:
        if current_ratio < 1:
            cr_score = 7.5
        elif current_ratio < 1.5:
            cr_score = 5.0
        else:
            cr_score = 3.0
        short_parts.append(cr_score)
        long_parts.append(cr_score)
        metrics.append(
            _metric("Current ratio", f"{current_ratio:.2f}", ["short", "long"], cr_score)
        )

    if payout is not None:
        if payout >= 100:
            payout_score = 8.5
        elif payout >= 80:
            payout_score = 7.0
        elif payout >= 60:
            payout_score = 5.0
        elif payout >= 0:
            payout_score = 3.0
        else:
            payout_score = 5.0
        long_parts.append(payout_score)
        metrics.append(
            _metric("Payout ratio", f"{payout:.0f}%", ["long"], payout_score)
        )

    if div_yield is not None and div_yield >= 6:
        distress = 8.0 if div_yield >= 8 else 6.5
        long_parts.append(distress)
        short_parts.append(_clamp(distress - 0.5))
        metrics.append(
            _metric(
                "Dividend yield",
                f"{div_yield:.2f}%",
                ["short", "long"],
                distress,
            )
        )

    if not short_parts and long_parts:
        short_parts = list(long_parts)
    if not long_parts and short_parts:
        long_parts = list(short_parts)

    horizons = _horizon_pair(_avg(short_parts), _avg(long_parts))
    return {
        **horizons,
        "label": "RISK",
        "title": "Risk",
        "description": (
            "Short-term risk leans on volatility and positioning; long-term on "
            "leverage, profitability, and payout sustainability. Higher = worse."
        ),
        "metrics": metrics,
        "why": (
            "Beta and short interest drive the short-term risk read. "
            "Margins, debt, payout, and extreme yields drive the long-term read."
        ),
    }


def _verdict_from_composite(composite: float) -> tuple[str, str]:
    if composite >= 8:
        return "STRONG BUY", "Skew favors upside across asymmetry, value, and risk."
    if composite >= 6.5:
        return "BUY", "Setup looks constructive on the rule-based composite."
    if composite >= 5:
        return "HOLD", "Mixed signals — no clear edge from these metrics alone."
    if composite >= 3.5:
        return "AVOID", "Risk and/or valuation outweigh the asymmetry case."
    return "STRONG AVOID", "Metrics stack against a favorable risk/reward."


def composite_from_scores(asym: float, val: float, risk: float) -> dict[str, Any]:
    composite = _round1((asym + val + (10 - risk)) / 3)
    verdict, blurb = _verdict_from_composite(composite)
    return {
        "score": composite,
        "verdict": verdict,
        "blurb": blurb,
        "formula": "(ASYM + VAL + (10 - RISK)) / 3",
    }


def horizon_composites(
    asym: dict[str, Any],
    val: dict[str, Any],
    risk: dict[str, Any],
) -> dict[str, Any]:
    short = composite_from_scores(
        asym["short_term"], val["short_term"], risk["short_term"]
    )
    long = composite_from_scores(
        asym["long_term"], val["long_term"], risk["long_term"]
    )
    overall = composite_from_scores(asym["score"], val["score"], risk["score"])
    short["blurb"] = "Near-term setup from range, trend, multiples, and trading risk."
    long["blurb"] = "Hold-oriented read from valuation quality and structural risk."
    return {
        **overall,
        "short_term": short,
        "long_term": long,
        "formula": (
            "Short & long each use (ASYM + VAL + (10 - RISK)) / 3 "
            "with horizon-specific pillar scores"
        ),
    }
