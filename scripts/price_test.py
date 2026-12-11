"""Check which free price sources answer from GitHub's servers.

Uses sample symbols only: logs in a public repository are visible to anyone.
"""
import csv
import datetime as dt
import io
import json
import os
import sys
import urllib.parse
import urllib.request
import zipfile

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/126.0 Safari/537.36",
    "Accept": "*/*",
}
SYMBOLS = ["TCS", "WIPRO", "GOLDBEES"]
TODAY = dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30))).date()


def get(url):
    request = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(request, timeout=40) as response:
        return response.read()


def nse_closing_file():
    """NSE end-of-day file; walks back over weekends and holidays."""
    last_error = None
    for back in range(8):
        day = TODAY - dt.timedelta(days=back)
        url = ("https://nsearchives.nseindia.com/content/cm/"
               f"BhavCopy_NSE_CM_0_0_0_{day:%Y%m%d}_F_0000.csv.zip")
        try:
            archive = zipfile.ZipFile(io.BytesIO(get(url)))
        except Exception as error:
            last_error = error
            continue
        text = archive.read(archive.namelist()[0]).decode()
        close = {row["TckrSymb"]: row["ClsPric"]
                 for row in csv.DictReader(io.StringIO(text))
                 if row["TckrSymb"] in SYMBOLS}
        if len(close) != len(SYMBOLS):
            raise ValueError(f"file for {day} lacks some symbols: {close}")
        return f"{day}: {close}"
    raise RuntimeError(f"no file in the last 8 days ({last_error})")


def yahoo():
    """Unofficial source: latest price, 52-week high and the two indices."""
    found = []
    for symbol in [s + ".NS" for s in SYMBOLS] + ["^NSEI", "^BSESN"]:
        url = ("https://query1.finance.yahoo.com/v8/finance/chart/"
               f"{urllib.parse.quote(symbol)}?range=5d&interval=1d")
        meta = json.loads(get(url))["chart"]["result"][0]["meta"]
        found.append(f"{symbol} {meta['regularMarketPrice']} "
                     f"(52w high {meta.get('fiftyTwoWeekHigh', 'n/a')})")
    return "; ".join(found)


def amfi():
    """Official daily NAV file for all mutual fund schemes."""
    last_error = None
    for host in ("portal.amfiindia.com", "www.amfiindia.com"):
        try:
            lines = get(f"https://{host}/spages/NAVAll.txt").decode("utf-8", "replace").splitlines()
        except Exception as error:
            last_error = error
            continue
        schemes = [line for line in lines if line.count(";") >= 5 and line[:1].isdigit()]
        if len(schemes) < 1000:
            last_error = ValueError(f"only {len(schemes)} schemes from {host}")
            continue
        return f"{len(schemes)} schemes from {host}; sample date {schemes[0].split(';')[-1].strip()}"
    raise RuntimeError(last_error)


def mfapi():
    """Unofficial source with NAV history, used for XIRR and past dates."""
    data = json.loads(get("https://api.mfapi.in/mf/122639"))
    latest = data["data"][0]
    return f"{data['meta']['scheme_name']}: {latest['nav']} on {latest['date']}"


def main():
    checks = [("stocks", "NSE closing file (official)", nse_closing_file),
              ("stocks", "Yahoo Finance (unofficial)", yahoo),
              ("funds", "AMFI NAV file (official)", amfi),
              ("funds", "mfapi.in (unofficial)", mfapi)]
    working = set()
    report = ["## Price source test", "", "| Source | Result | Detail |", "|---|---|---|"]
    for kind, name, check in checks:
        try:
            detail, status = check(), "OK"
            working.add(kind)
        except Exception as error:
            detail, status = f"{type(error).__name__}: {error}", "FAILED"
        report.append(f"| {name} | {status} | {detail.replace('|', '/')[:400]} |")
    text = "\n".join(report)
    print(text)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write(text + "\n")
    # Pass only if at least one stock source and one fund source answered.
    sys.exit(0 if working == {"stocks", "funds"} else 1)


if __name__ == "__main__":
    main()
