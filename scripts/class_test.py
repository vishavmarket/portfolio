"""Check that Screener's category pages give the names of the top two tiers. Sample codes only."""
import re
import sys
import urllib.request

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"}
for path in ("IN08/", "IN08/IN0801/", "IN04/", "IN04/IN0401/", "IN04/IN0401/IN040105/"):
    page = urllib.request.urlopen(urllib.request.Request(f"https://www.screener.in/market/{path}", headers=UA), timeout=30).read().decode("utf-8", "replace")
    title = re.search(r"<title>([^<]*)</title>", page)
    heads = [re.sub(r"\s+", " ", h).strip() for h in re.findall(r"<h1[^>]*>(.*?)</h1>", page, re.S)]
    crumbs = [re.sub(r"\s+", " ", c).strip() for c in re.findall(r'<a[^>]*href="/market/[^"]*"[^>]*>([^<]*)</a>', page)][:4]
    print(f"| {path} | title {title and title.group(1).strip()!r} | h1 {heads[:2]} | links {crumbs}")
