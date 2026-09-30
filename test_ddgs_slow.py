import time
from duckduckgo_search import DDGS
import warnings
warnings.filterwarnings('ignore', category=RuntimeWarning)

def get_image(name):
    try:
        ddgs = DDGS()
        results = ddgs.images(f"{name} cricketer", max_results=1, type_image="photo")
        if results:
            return results[0]['image']
    except Exception as e:
        print(f"Error for {name}: {e}")
    return None

print("Atharva Ankolekar:", get_image("Atharva Ankolekar"))
time.sleep(3)
print("Tristan Stubbs:", get_image("Tristan Stubbs"))
time.sleep(3)
print("Nehal Wadhera:", get_image("Nehal Wadhera"))
