"""Fetch latest prices and NAVs for the holdings and store them encrypted.

Logs of a public repository are public: print counts only, never symbols,
amounts or error messages that could contain a URL.
"""
import base64
import csv
import datetime as dt
import io
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0 Safari/537.36", "Accept": "*/*"}
ITERATIONS = 600000


def get(url, headers=None, data=None, method=None):
    request = urllib.request.Request(url, headers=headers or HEADERS, data=data, method=method)
    with urllib.request.urlopen(request, timeout=40) as response:
        return response.read()


# ---- encryption (same format as docs/js/crypto.js) ----
def _key(password, salt, iterations):
    return PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=iterations).derive(password.encode())


def decrypt(text, password):
    box = json.loads(text)
    raw = {k: base64.b64decode(box[k]) for k in ("salt", "iv", "ct")}
    return json.loads(AESGCM(_key(password, raw["salt"], box["iter"])).decrypt(raw["iv"], raw["ct"], None))


def encrypt(value, password):
    salt, iv = os.urandom(16), os.urandom(12)
    sealed = AESGCM(_key(password, salt, ITERATIONS)).encrypt(iv, json.dumps(value).encode(), None)
    b64 = lambda b: base64.b64encode(b).decode()
    return json.dumps({"v": 1, "iter": ITERATIONS, "salt": b64(salt), "iv": b64(iv), "ct": b64(sealed)})


# ---- files on the data branch ----
def api(path, body=None, method=None):
    headers = {"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}", "Accept": "application/vnd.github+json",
               "User-Agent": "portfolio-price-update"}
    url = f"https://api.github.com/repos/{os.environ['GITHUB_REPOSITORY']}{path}"
    return json.loads(get(url, headers, json.dumps(body).encode() if body else None, method))


def read_file(name):
    try:
        found = api(f"/contents/{name}?ref=data")
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None, None
        raise
    content = found.get("content") or api(f"/git/blobs/{found['sha']}")["content"]  # files over 1 MB come as blobs
    return base64.b64decode(content).decode(), found["sha"]


def write_file(name, text, sha):
    body = {"message": f"Update {name}", "content": base64.b64encode(text.encode()).decode(), "branch": "data"}
    if sha:
        body["sha"] = sha
    api(f"/contents/{name}", body, "PUT")


# ---- price sources ----
def nse_closing_file():
    """Latest official end-of-day file: (date, {symbol: (close, previous close)})."""
    today = dt.datetime.now(IST).date()
    for back in range(8):
        day = today - dt.timedelta(days=back)
        url = f"https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{day:%Y%m%d}_F_0000.csv.zip"
        try:
            archive = zipfile.ZipFile(io.BytesIO(get(url)))
        except Exception:
            continue
        rows = csv.DictReader(io.StringIO(archive.read(archive.namelist()[0]).decode()))
        prices = {}
        for row in rows:
            series = row["SctySrs"].strip()
            if series in ("EQ", "BE", "BZ", "SM", "ST") and (series == "EQ" or row["TckrSymb"] not in prices):
                prices[row["TckrSymb"]] = (float(row["ClsPric"]), float(row["PrvsClsgPric"]))
        return day.isoformat(), prices
    return None, {}


def yahoo(ticker):
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(ticker)}?range=5d&interval=1d"
    result = json.loads(get(url))["chart"]["result"][0]
    meta = result["meta"]
    day_of = lambda stamp: dt.datetime.fromtimestamp(stamp, IST).date().isoformat()
    date = day_of(meta["regularMarketTime"])
    closes = result["indicators"]["quote"][0].get("close", [])
    earlier = [c for t, c in zip(result.get("timestamp", []), closes) if c and day_of(t) < date]
    return {"price": round(meta["regularMarketPrice"], 2), "prevClose": round(earlier[-1], 2) if earlier else None,
            "high52": meta.get("fiftyTwoWeekHigh"), "date": date, "source": "Yahoo"}


def stock_quotes(symbols, previous):
    quotes, failed = {}, 0
    nse_date, nse = nse_closing_file()
    for symbol in symbols:
        quote = None
        try:
            quote = yahoo(symbol + ".NS")
        except Exception:
            pass
        # The official close wins once NSE has published it for the same or a later day.
        if symbol in nse and (quote is None or nse_date >= quote["date"]):
            close, before = nse[symbol]
            quote = {"price": close, "prevClose": before, "date": nse_date, "source": "NSE",
                     "high52": (quote or previous.get(symbol) or {}).get("high52")}
        if quote:
            quotes[symbol] = quote
        else:
            failed += 1
            if symbol in previous:
                quotes[symbol] = previous[symbol]
        time.sleep(0.2)
    return quotes, failed


def amfi_navs():
    for host in ("portal.amfiindia.com", "www.amfiindia.com"):
        try:
            lines = get(f"https://{host}/spages/NAVAll.txt").decode("utf-8", "replace").splitlines()
        except Exception:
            continue
        navs = {}
        for line in lines:
            parts = line.split(";")
            if len(parts) >= 6 and parts[0].isdigit():
                try:
                    date = dt.datetime.strptime(parts[-1].strip(), "%d-%b-%Y").date().isoformat()
                    navs[parts[0]] = (float(parts[-2]), date)
                except ValueError:
                    pass
        if navs:
            return navs
    return {}


def fund_navs(codes, previous):
    navs, failed = {}, 0
    official = amfi_navs() if codes else {}
    for code in codes:
        history = []
        try:
            data = json.loads(get(f"https://api.mfapi.in/mf/{int(code)}"))["data"][:2]
            history = [(float(d["nav"]), dt.datetime.strptime(d["date"], "%d-%m-%Y").date().isoformat()) for d in data]
        except Exception:
            pass
        if code in official and (not history or official[code][1] > history[0][1]):
            old = previous.get(code)
            if not history and old:
                history = [(old["nav"], old["date"])] if old["date"] < official[code][1] else []
            history = [official[code]] + history
        if history:
            navs[code] = {"nav": history[0][0], "date": history[0][1],
                          "prevNav": history[1][0] if len(history) > 1 else None}
        else:
            failed += 1
            if code in previous:
                navs[code] = previous[code]
    return navs, failed


def collect(symbols, codes, previous):
    quotes, quote_failures = stock_quotes(symbols, previous.get("quotes", {}))
    navs, nav_failures = fund_navs(codes, previous.get("navs", {}))
    indices = {}
    for name, ticker in (("Nifty 50", "^NSEI"), ("Sensex", "^BSESN")):
        try:
            indices[name] = yahoo(ticker)
        except Exception:
            if name in previous.get("indices", {}):
                indices[name] = previous["indices"][name]
    print(f"Stocks: {len(symbols) - quote_failures} of {len(symbols)} updated")
    print(f"Funds: {len(codes) - nav_failures} of {len(codes)} updated")
    print(f"Indices: {len(indices)} of 2")
    return {"updatedAt": dt.datetime.now(IST).isoformat(timespec="minutes"),
            "quotes": quotes, "navs": navs, "indices": indices}, quote_failures, nav_failures


# ---- relative strength against the Nifty 50, worked out from daily closing prices ----
WINDOWS = {"r1m": 21, "r3m": 63, "r6m": 126, "r9m": 189, "r12m": 252}


def history_closes(ticker):
    """Daily closes, oldest first, as a list of (date, close)."""
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(ticker)}?range=5y&interval=1d"
    result = json.loads(get(url))["chart"]["result"][0]
    day_of = lambda stamp: dt.datetime.fromtimestamp(stamp, IST).date().isoformat()
    closes = result["indicators"]["quote"][0].get("close", [])
    series = {}
    for stamp, close in zip(result.get("timestamp", []), closes):
        if close:
            series[day_of(stamp)] = float(close)
    return sorted(series.items())


def level_on(series, day):
    """The last close on or before a day (series sorted oldest first)."""
    found = None
    for d, close in series:
        if d > day:
            break
        found = close
    return found


def strength_of(series, nifty):
    """Returns, outperformance against the Nifty and trend figures for one stock, or None."""
    if len(series) < 64 or len(nifty) < 64:
        return None
    price = series[-1][1]
    out = {"price": round(price, 2), "date": series[-1][0]}
    nifty_now = nifty[-1][1]
    relative = {}
    for key, n in WINDOWS.items():
        if len(series) > n:
            then_day, then = series[-1 - n]
            base = level_on(nifty, then_day)
            out[key] = round(price / then - 1, 4)
            relative[key] = ((1 + out[key]) / (nifty_now / base) - 1) if base else None
        else:
            out[key] = None
            relative[key] = None
    for key, name in (("r3m", "rs3"), ("r6m", "rs6"), ("r12m", "rs12")):
        out[name] = round(relative[key], 4) if relative[key] is not None else None
    # Score: recent months count more. Needs at least six months of history.
    weights = {"r3m": 0.4, "r6m": 0.2, "r9m": 0.2, "r12m": 0.2}
    usable = {k: w for k, w in weights.items() if relative.get(k) is not None}
    out["score"] = round(sum(relative[k] * w for k, w in usable.items()) / sum(usable.values()), 4) if "r6m" in usable else None
    closes = [c for _, c in series]
    year = closes[-252:]
    out["high52"] = round(max(year), 2)
    out["from52"] = round(price / max(year) - 1, 4)
    out["dma50"] = round(sum(closes[-50:]) / len(closes[-50:]), 2) if len(closes) >= 50 else None
    out["dma200"] = round(sum(closes[-200:]) / 200, 2) if len(closes) >= 200 else None
    ratios = [c / level_on(nifty, d) for d, c in series[-252:] if level_on(nifty, d)]
    out["rsLine"] = None
    if len(ratios) >= 50:
        if ratios[-1] >= 0.97 * max(ratios):
            out["rsLine"] = "High"
        elif ratios[-1] > sum(ratios[-50:]) / 50:
            out["rsLine"] = "Rising"
        else:
            out["rsLine"] = "Falling"
    return out


def collect_strength(symbols, previous):
    """Strength figures for every symbol. A stock that fails keeps its last figures."""
    result = {"stocks": dict(previous.get("stocks", {}))}
    try:
        nifty = history_closes("^NSEI")
    except Exception:
        return previous, 0, len(symbols), {}, []
    now = {}
    for key, n in WINDOWS.items():
        if key in ("r1m", "r3m", "r6m", "r12m") and len(nifty) > n:
            now[key] = round(nifty[-1][1] / nifty[-1 - n][1] - 1, 4)
    result["index"] = now
    result["asOf"] = nifty[-1][0]
    done = failed = 0
    closes = {}
    for symbol in symbols:
        try:
            series = history_closes(symbol + ".NS")
            closes[symbol] = series
            found = strength_of(series, nifty)
        except Exception:
            found = None
        if found:
            result["stocks"][symbol] = found
            done += 1
        else:
            failed += 1
        time.sleep(0.3)
    return result, done, failed, closes, nifty


# ---- value over time: weekly closing prices, so the website can draw invested against value ----
def weekly_dates(calendar, start):
    """The last trading day of every week from start, taken from a sorted list of (date, close)."""
    last = {}
    for day, _ in calendar:
        if day >= start:
            year, week, _ = dt.date.fromisoformat(day).isocalendar()
            last[(year, week)] = day
    return sorted(last.values())


def levels(series, days):
    """For each day, the last close on or before it (None before the first close)."""
    out, i, last = [], 0, None
    for day in days:
        while i < len(series) and series[i][0] <= day:
            last = series[i][1]
            i += 1
        out.append(round(last, 4) if last is not None else None)
    return out


def fund_history(code):
    rows = json.loads(get(f"https://api.mfapi.in/mf/{int(code)}"))["data"]
    out = []
    for row in rows:
        d, m, y = row["date"].split("-")
        out.append((f"{y}-{m}-{d}", float(row["nav"])))
    return sorted(out)


def build_curve(ledger, closes, nifty, previous):
    starts = [lot["buyDate"] for lot in ledger["lots"] if lot.get("buyDate")]
    starts += [t["date"] for f in ledger["funds"] for t in f.get("txns", [])]
    if not nifty or not starts:
        return previous, 0
    earliest = max(min(starts), (dt.date.today() - dt.timedelta(days=365 * 5)).isoformat())
    days = weekly_dates(nifty, earliest)
    if not days:
        return previous, 0
    out = {"asOf": nifty[-1][0], "dates": days, "stocks": {s: levels(series, days) for s, series in closes.items()}, "funds": {}}
    for code in sorted({str(f["schemeCode"]) for f in ledger["funds"] if f.get("schemeCode") and f.get("txns")}):
        try:
            out["funds"][code] = levels(fund_history(code), days)
        except Exception:
            if code in previous.get("funds", {}) and previous.get("dates") == days:
                out["funds"][code] = previous["funds"][code]
        time.sleep(0.3)
    return out, len(out["stocks"]) + len(out["funds"])


# ---- daily history for the sector ranking ----
FUND_BUY = ("Purchase", "SIP", "Switch in")


def add_snapshot(history, ledger, prices):
    quotes = prices["quotes"]
    dates = [q["date"] for q in quotes.values() if q.get("date")]
    day = max(dates) if dates else dt.datetime.now(IST).date().isoformat()
    stocks = {}
    for lot in ledger["lots"]:
        q = quotes.get(lot["symbol"])
        if not q:
            continue
        reference = lot["price"] if q.get("date") and lot["buyDate"] >= q["date"] else q.get("prevClose")
        move = lot["qty"] * (q["price"] - reference) if reference else 0
        entry = stocks.setdefault(lot["symbol"], [0.0, 0.0])
        entry[0] += lot["qty"] * q["price"]
        entry[1] += move
    fund_value = fund_move = 0.0
    for fund in ledger["funds"]:
        nav = prices["navs"].get(str(fund.get("schemeCode")))
        txns = fund.get("txns") or []
        units = sum(t["units"] if t["type"] in FUND_BUY else -t["units"] for t in txns) if txns else fund.get("units")
        if nav and units:
            fund_value += units * nav["nav"]
            fund_move += units * (nav["nav"] - nav["prevNav"]) if nav.get("prevNav") else 0
    days = history.setdefault("days", {})
    days[day] = {"stocks": {k: [round(v[0]), round(v[1])] for k, v in stocks.items()}, "funds": [round(fund_value), round(fund_move)]}
    for old in sorted(days)[:-800]:
        del days[old]
    return day, len(stocks)


def selftest():
    """Check the real sources with sample symbols; touches no portfolio data."""
    prices, quote_failures, nav_failures = collect(["TCS", "WIPRO", "GOLDBEES"], ["122639"], {})
    print(json.dumps(prices, indent=1))
    strength, done, failed, closes, nifty = collect_strength(["TCS", "WIPRO"], {})
    print(f"Strength: {done} of {done + failed}")
    print(json.dumps({"index": strength.get("index"), "stocks": strength["stocks"]}, indent=1))
    days = weekly_dates(nifty, (dt.date.today() - dt.timedelta(days=730)).isoformat())
    tcs, fund = levels(closes["TCS"], days), levels(fund_history(122639), days)
    print(f"Chart history: {len(days)} weeks, TCS points {sum(v is not None for v in tcs)}, fund points {sum(v is not None for v in fund)}")
    curve_ok = len(days) > 90 and sum(v is not None for v in tcs) > 90 and sum(v is not None for v in fund) > 90
    ok = not quote_failures and not nav_failures and len(prices["indices"]) == 2 and done == 2 and strength["stocks"]["TCS"]["score"] is not None and curve_ok
    sys.exit(0 if ok else 1)


def main():
    if "--selftest" in sys.argv:
        selftest()
    password = os.environ.get("PORTFOLIO_PASSWORD")
    if not password:
        sys.exit("Add the PORTFOLIO_PASSWORD secret in the repository settings.")
    ledger_text, _ = read_file("ledger.enc")
    if ledger_text is None:
        print("No portfolio saved yet: nothing to update.")
        return
    try:
        ledger = decrypt(ledger_text, password)
    except Exception:
        sys.exit("The PORTFOLIO_PASSWORD secret does not match the website password.")

    def load(name, empty):
        text, sha = read_file(name)
        if not text:
            return empty, None
        try:
            return decrypt(text, password), sha
        except Exception:
            return empty, sha

    previous, prices_sha = load("prices.enc", {})
    strength_old, strength_sha = load("strength.enc", {})
    curve_old, curve_sha = load("curve.enc", {})
    history, history_sha = load("history.enc", {})
    symbols = sorted({lot["symbol"] for lot in ledger["lots"]})
    codes = sorted({str(f["schemeCode"]) for f in ledger["funds"] if f.get("schemeCode")})
    prices, quote_failures, _ = collect(symbols, codes, previous)
    if symbols and quote_failures == len(symbols):
        sys.exit("No stock price source answered; the old prices were kept.")
    write_file("prices.enc", encrypt(prices, password), prices_sha)
    try:
        strength, done, failed, closes, nifty = collect_strength(symbols, strength_old)
        print(f"Strength: {done} of {done + failed} updated")
        if done:
            write_file("strength.enc", encrypt(strength, password), strength_sha)
            curve, series_count = build_curve(ledger, closes, nifty, curve_old)
            if series_count:
                write_file("curve.enc", encrypt(curve, password), curve_sha)
            print(f"Chart history: {series_count} series")
    except Exception as error:
        print(f"Strength skipped: {type(error).__name__}")
    day, counted = add_snapshot(history, ledger, prices)
    write_file("history.enc", encrypt(history, password), history_sha)
    print(f"History: {len(history['days'])} days saved ({counted} stocks counted)")
    print("Saved.")


if __name__ == "__main__":
    main()
