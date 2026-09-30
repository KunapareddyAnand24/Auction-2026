import urllib.request
import urllib.parse
import re

def get_ddg_image(name):
    query = urllib.parse.quote(f"{name} IPL profile")
    url = f"https://html.duckduckgo.com/html/?q={query}"
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'})
    try:
        html = urllib.request.urlopen(req).read().decode('utf-8')
        # DDG HTML search might have image thumbnails for Wikipedia links
        match = re.search(r'<img[^>]+src="//([^"]+)"', html)
        if match:
            return "https://" + match.group(1)
    except Exception as e:
        print(e)
    return None

print(get_ddg_image("Nehal Wadhera"))
print(get_ddg_image("Tristan Stubbs"))
