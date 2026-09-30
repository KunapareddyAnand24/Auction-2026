import re
import json
import urllib.request
import urllib.parse
import time

FILE_PATH = "src/data/playersData.js"

with open(FILE_PATH, "r", encoding="utf-8") as f:
    content = f.read()

# Update mk function to handle direct http URLs
if "imgKey.startsWith('http')" not in content:
    content = content.replace(
        "image: img[imgKey],",
        "image: imgKey.startsWith('http') ? imgKey : img[imgKey],"
    )

def get_wiki_image(name):
    search_name = name.strip()
    url = f"https://en.wikipedia.org/w/api.php?action=query&titles={urllib.parse.quote(search_name)}&prop=pageimages&format=json&pithumbsize=500"
    req = urllib.request.Request(url, headers={'User-Agent': 'AuctionBot/1.0'})
    try:
        resp = urllib.request.urlopen(req)
        data = json.loads(resp.read())
        pages = data['query']['pages']
        for page_id in pages:
            if 'thumbnail' in pages[page_id]:
                return pages[page_id]['thumbnail']['source']
    except Exception as e:
        pass
    return None

# Fixed regex
pattern = r"(mk\(\s*\d+\s*,\s*'([^']+)'\s*,\s*(?:[^,]+,\s*){5})(['\"][^'\"]+['\"])"

def replace_img(match):
    prefix = match.group(1)
    name = match.group(2).strip()
    old_img = match.group(3)
    
    if old_img.startswith("'http"):
        return match.group(0)
        
    print(f"Fetching image for {name}...")
    img_url = get_wiki_image(name)
    time.sleep(0.1)
    
    if img_url:
        print(f"Found: {img_url}")
        return f"{prefix}'{img_url}'"
    else:
        print(f"Not found for {name}")
        return match.group(0)

new_content = re.sub(pattern, replace_img, content)

with open(FILE_PATH, "w", encoding="utf-8") as f:
    f.write(new_content)

print("Done updating images!")
