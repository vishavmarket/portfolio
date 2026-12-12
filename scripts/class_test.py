"""Check which source can tell the four-tier industry of a company from GitHub's servers.
Sample companies only; the public log shows nothing about your holdings."""
import http.cookiejar
import json
import re
import sys
import urllib.request

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9"}
SAMPLE = ["TCS", "WIPRO", "CUPID"]


def nse():
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    opener.addheaders = list(UA.items())
    opener.open("https://www.nseindia.com/", timeout=30).read()
    out = []
    for symbol in SAMPLE:
        request = urllib.request.Request(f"https://www.nseindia.com/api/quote-equity?symbol={symbol}",
                                         headers={**UA, "Accept": "application/json", "Referer": f"https://www.nseindia.com/get-quotes/equity?symbol={symbol}"})
        data = json.loads(opener.open(request, timeout=30).read())
        info = data.get("industryInfo", {})
        out.append(f"{symbol}: {info.get('macro')} > {info.get('sector')} > {info.get('industry')} > {info.get('basicIndustry')} | name {data.get('info', {}).get('companyName')}")
    return "; ".join(out)


def screener():
    out = []
    for symbol in SAMPLE:
        request = urllib.request.Request(f"https://www.screener.in/company/{symbol}/", headers=UA)
        page = urllib.request.urlopen(request, timeout=30).read().decode("utf-8", "replace")
        tiers = re.findall(r'<a href="/market/[^"]+"[^>]*title="([^"]+)"[^>]*>([^<]+)</a>', page)
        out.append(f"{symbol}: {tiers[:6]} len={len(page)}")
    return "; ".join(out)


ok = False
for name, check in (("NSE quote API", nse), ("Screener pages", screener)):
    try:
        print(f"| {name} | OK | {check()[:600]}")
        ok = True
    except Exception as error:
        print(f"| {name} | FAILED | {type(error).__name__}: {str(error)[:200]}")
sys.exit(0 if ok else 1)
