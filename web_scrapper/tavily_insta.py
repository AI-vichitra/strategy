import os
import sys
import re
from dotenv import load_dotenv
from tavily import TavilyClient

from urllib.parse import urlsplit


def get_insta_handle(brand_name, brand_url, client=None, *, website_profile=None):
    """Require a matching profile linked by the site or a profile citing its domain."""
    from backend.schemas.brand import extract_instagram_username
    from backend.services.social_links_service import extract_social_links

    if not brand_url or not brand_name:
        return ""
    try:
        host = (urlsplit(brand_url if "://" in brand_url else "//" + brand_url).hostname or "").lower().removeprefix("www.")
    except ValueError:
        return ""
    if "." not in host or host == "instagram.com" or host.endswith(".instagram.com"):
        return ""

    def compact(value):
        return re.sub(r"[^a-z0-9]", "", value.lower())

    name = compact(brand_name)
    if not name:
        return ""
    if website_profile is None:
        website_profile = extract_social_links(brand_url).get("instagram", "")
    handle = extract_instagram_username(website_profile)
    # A website can link to an agency or a creator as well as its own account.
    if handle and re.fullmatch(r"(?:the|official)?" + re.escape(name) + r"(?:official|global|india|in|us|uk|hq)?", compact(handle)):
        return handle

    if client is None:
        key = os.getenv("TAVILY_API_KEY")
        if not key:
            return ""
        client = TavilyClient(api_key=key)
    try:
        response = client.search(
            query=f'"{brand_name}" "{host}" site:instagram.com',
            search_depth="basic", max_results=5, include_answer=False, timeout=5,
        )
        matches = set()
        for result in response.get("results", []):
            url = result.get("url") or ""
            if not url.lower().startswith(("https://", "http://")):
                continue
            candidate = extract_instagram_username(url)
            title = (result.get("title") or "").split("(@", 1)[0]
            bio = result.get("content") or ""
            if (candidate and re.search(r"(?<!\w)" + re.escape(brand_name.strip()) + r"(?!\w)", title, re.I)
                    and not re.search(r"\b(?:fan|fans|fanpage|parody|unofficial)\b", title + " " + bio, re.I)
                    and re.search(r"(?<![\w.@-])(?:www\.)?" + re.escape(host) + r"(?![\w.-])", bio, re.I)):
                matches.add(candidate)
        return matches.pop() if len(matches) == 1 else ""
    except Exception:
        return ""


if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    if len(sys.argv) < 3 or len(sys.argv) % 2 == 0:
        print("Usage: python tavily_insta.py <Brand1> <URL1> [<Brand2> <URL2> ...]")
        sys.exit(1)
        
    script_dir = os.path.dirname(os.path.abspath(__file__))
    base_dir = os.path.dirname(script_dir)
    load_dotenv(os.path.join(base_dir, "backend", ".env"))
    
    api_key = os.getenv("TAVILY_API_KEY")
    if not api_key:
        print("Error: TAVILY_API_KEY not found in .env!")
        sys.exit(1)

    client = TavilyClient(api_key=api_key)
    
    # Process pairs of brand names and URLs
    args = sys.argv[1:]
    pairs = [(args[i], args[i+1]) for i in range(0, len(args), 2)]
    
    print(f"Fetching Instagram handles for {len(pairs)} brand(s)...\n")
    
    for brand, url in pairs:
        print(f"[{brand}] ({url}) -> ", end="", flush=True)
        handle = get_insta_handle(brand, url, client)
        print(handle)
