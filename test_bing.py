import urllib.request
import urllib.parse
import re

def get_bing_image(name):
    query = urllib.parse.quote(f"{name} IPL 2024")
    url = f"https://www.bing.com/images/search?q={query}"
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'})
    try:
        html = urllib.request.urlopen(req).read().decode('utf-8')
        match = re.search(r'murl&quot;:&quot;(https?://[^&]+)&quot;', html)
        if match:
            return match.group(1)
        # Try finding any image url that looks like a photo
        match2 = re.search(r'src="(https://tse\d\.mm\.bing\.net/th\?id=[^"]+)"', html)
        if match2:
            return match2.group(1)
    except Exception as e:
        print(e)
    return None

print(get_bing_image("Nehal Wadhera"))
