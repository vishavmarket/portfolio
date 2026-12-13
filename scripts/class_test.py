"""Study Screener's category pages for four-tier names. Sample companies only."""
import re
import urllib.parse
import urllib.request

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"}
get = lambda url: urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30).read().decode("utf-8", "replace")
clean = lambda s: re.sub(r"\s+", " ", s.replace("&amp;", "&")).strip()
for symbol in ("M&M", "SBIN", "SUNPHARMA", "ASTEC"):
    page = get(f"https://www.screener.in/company/{urllib.parse.quote(symbol)}/")
    peers = re.findall(r'<a[^>]*href="(/market/[^"]*)"[^>]*title="([^"]*)"[^>]*>([^<]*)</a>', page)
    print(f"| {symbol} | company page links {[(h, t, clean(n)) for h, t, n in peers]}")
    if peers:
        industry_page = get(f"https://www.screener.in{peers[0][0]}")
        crumbs = [(h, clean(n)) for h, n in re.findall(r'<a[^>]*href="(/market/[^"]*)"[^>]*>([^<]*)</a>', industry_page)]
        h1 = [clean(h) for h in re.findall(r"<h1[^>]*>(.*?)</h1>", industry_page, re.S)]
        print(f"|   industry page h1 {h1} links {crumbs[:6]}")
