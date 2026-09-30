import urllib.request
import urllib.parse
import json
import time

def get_wiki_search_image(name):
    query = urllib.parse.quote(f"{name} cricketer")
    url = f"https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch={query}&gsrlimit=1&prop=pageimages&format=json&pithumbsize=500"
    req = urllib.request.Request(url, headers={'User-Agent': 'AuctionBot/1.0'})
    try:
        resp = urllib.request.urlopen(req)
        data = json.loads(resp.read())
        pages = data.get('query', {}).get('pages', {})
        for page_id in pages:
            if 'thumbnail' in pages[page_id]:
                return pages[page_id]['thumbnail']['source']
    except Exception as e:
        print(e)
    return None

print(get_wiki_search_image("Atharva Ankolekar"))
print(get_wiki_search_image("Tristan Stubbs"))
print(get_wiki_search_image("Nehal Wadhera"))
