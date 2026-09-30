import urllib.request
import urllib.parse
import re

def get_cricinfo_image(name):
    query = urllib.parse.quote(name)
    url = f"https://search.espncricinfo.com/ci/content/site/search.html?search={query}"
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'})
    try:
        html = urllib.request.urlopen(req).read().decode('utf-8')
        # Look for <img src="https://img1.hscicdn.com/image/upload/...
        match = re.search(r'src="(https://img1\.hscicdn\.com/image/upload/[^"]+)"', html)
        if match:
            return match.group(1)
    except Exception as e:
        print(f"Error: {e}")
    return None

print(get_cricinfo_image("Nehal Wadhera"))
print(get_cricinfo_image("Tristan Stubbs"))
