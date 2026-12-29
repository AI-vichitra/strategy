import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from backend.services import competitor_service, slide_planner, social_links_service, tavily_service
from backend.schemas.brand import CompetitorConfirmed, extract_instagram_username
from web_scrapper.tavily_insta import get_insta_handle


@patch.dict(os.environ, {"TAVILY_API_KEY": "test"})
@patch.object(social_links_service, "_is_blocked_host", return_value=False)
class BrandSocialProfileTests(unittest.TestCase):
    def test_local_support_page_before_paid_fallback(self, _guard):
        from bs4 import BeautifulSoup
        home = BeautifulSoup('<a href="/contact"></a><a href="/in/support"></a>', "html.parser")
        links = ["instagram.com/accounts/login/", "linkedin.com/company/rivet-india",
                 "twitter.com/Rivet_India", "youtube.com/c/RivetIndiaOfficial", "facebook.com/RivetIndia"]
        support = BeautifulSoup("".join(f'<a href="https://{link}"></a>' for link in links), "html.parser")
        with patch.object(social_links_service, "_fetch_and_parse", side_effect=[home, support]) as fetch, \
                patch("tavily.TavilyClient") as client:
            profiles, source = social_links_service.discover_brand_profiles("https://rivet.test/in/", "Rivet", "india")
            fetch.assert_called_with("https://rivet.test/in/support")
            client.assert_not_called()
        self.assertEqual(source, "website")
        self.assertEqual(set(profiles), {"linkedin", "x", "youtube", "facebook"})

    def test_rendered_footer_prefers_local_profile(self, _guard):
        with patch.object(social_links_service, "_fetch_and_parse", return_value=None), \
                patch("backend.services.firecrawl_service.requests.post") as post:
            post.return_value.status_code = 200
            post.return_value.json.return_value = {"data": {"links": [
                "https://instagram.com/rivet", "https://instagram.com/rivetindia/?ref=test",
                "https://facebook.com/rivet_es", "https://x.com/rivet/status/1"]}}
            result = social_links_service.discover_brand_profiles("https://rivet.test", "Rivet", "india", "test")
            post.assert_called_once()
            self.assertFalse(post.call_args.kwargs["json"]["onlyMainContent"])
            self.assertEqual(result, ({"instagram": "https://instagram.com/rivetindia"}, "website"))

    def test_search_requires_profile_and_brand_domain(self, _guard):
        with patch.object(social_links_service, "_fetch_and_parse", return_value=None), \
                patch("backend.services.firecrawl_service.scrape_url_with_status", side_effect=TimeoutError), \
                patch("tavily.TavilyClient") as client:
            client.return_value.search.return_value = {"results": [
                {"url": "https://instagram.com/rivet", "content": "rivet.test.example"},
                {"url": "https://facebook.com/rivet", "title": "Rivet fans", "content": "rivet.test"},
                {"url": "https://x.com.evil.test/rivet", "content": "rivet.test"},
                {"url": "https://tiktok.com/@rivet", "content": "https://www.rivet.test/in/"}]}
            result = social_links_service.discover_brand_profiles("https://rivet.test", "Rivet", "india", "test")
            self.assertEqual(result, ({"tiktok": "https://tiktok.com/@rivet"}, "discovery"))
            client.return_value.search.side_effect = TimeoutError
            self.assertEqual(social_links_service.discover_brand_profiles("https://rivet.test", "Rivet", "india"), ({}, ""))


class InstagramDiscoveryTests(unittest.TestCase):
    def test_invalid_profiles_and_manual_input(self):
        for path in ("popular", "popular/phones", "explore", "reel/123", "p/123",
                     "accounts/login", "stories/name", "a..b", "name.", "x" * 31):
            self.assertEqual(extract_instagram_username("https://instagram.com/" + path), "")
        for host in ("notinstagram.com", "instagram.com.example.org", "instagram.com@evil.example"):
            self.assertEqual(extract_instagram_username(f"https://{host}/rivet"), "")
        self.assertEqual(CompetitorConfirmed(name="Test", handle="@Custom.Name").handle, "custom.name")
        self.assertEqual(CompetitorConfirmed(name="Test", handle="").handle, "")
        with self.assertRaises(ValueError):
            CompetitorConfirmed(name="Test", handle="popular")

    def test_official_site_profile_ignores_navigation_and_reuses_page(self):
        from bs4 import BeautifulSoup
        soup = BeautifulSoup('<title>Rivet</title><a href="https://instagram.com/popular/"></a>'
                             '<a href="//www.instagram.com/Rivet.Global/?utm_source=test"></a>', "html.parser")
        url = "https://rivet.example"
        with patch.object(competitor_service, "_PAGE_FETCH_CACHE", {}), patch.object(
                social_links_service, "_fetch_and_parse", return_value=soup) as fetch:
            fields = competitor_service._fetch_page_fields(url)
            handle = get_insta_handle("Rivet", url, website_profile=fields["instagram"])
            self.assertEqual(handle, "rivet.global")
            fetch.assert_called_once_with(url)

    def test_search_requires_profile_name_and_domain_evidence(self):
        results = [
            {"url": "https://instagram.com/popular/rivet", "title": "Rivet", "content": "rivet.example"},
            {"url": "https://instagram.com/unrelated/", "title": "Other", "content": "rivet.example"},
            {"url": "https://instagram.com/rivet/", "title": "Rivet", "content": "rivet.example.evil"},
        ]
        client = SimpleNamespace(search=lambda **kwargs: {"results": results})
        def lookup():
            return get_insta_handle("Rivet", "https://www.rivet.example", client,
                                    website_profile="https://instagram.com/rivetfans/")
        self.assertEqual(lookup(), "")
        results.append({"url": "https://instagram.com/rv.co/", "title": "Rivet (@rv.co)", "content": "https://rivet.example/"})
        self.assertEqual(lookup(), "rv.co")
        results.append({**results[-1], "url": "https://instagram.com/rv.other/"})
        self.assertEqual(lookup(), "")

    def test_no_guesses_when_urls_missing_or_site_identity_uncertain(self):
        result = {"status": "ok", "candidates": [
            {"name": "NoSite", "website_url": "", "verified": False, "identity_status": "no_url"},
            {"name": "Unknown", "website_url": "https://unknown.example", "verified": True,
             "identity_status": "none", "instagram_profile": "https://instagram.com/unknown/"},
            {"name": "Rivet", "website_url": "https://rivet.example", "verified": True,
             "identity_status": "confirmed", "instagram_profile": "https://instagram.com/rivet.global/"},
        ]}
        with patch.dict(os.environ, {"COMPETITOR_LLM_RESOLVER": "1", "TAVILY_API_KEY": ""}), patch.object(
                competitor_service, "discover_and_resolve", return_value=result), patch.object(
                social_links_service, "extract_social_links", return_value={"instagram": "https://instagram.com/popular/"}):
            data = tavily_service.search_competitors("Sample", "Watches", "https://sample.example")
        self.assertEqual(data["brand_handle"], "")
        self.assertEqual([item["handle"] for item in data["candidates"]], ["", "", "rivet.global"])
        self.assertEqual(data["candidates"][0]["source"], "tavily_llm")


class WebsiteResolutionTests(unittest.TestCase):
    def setUp(self):
        import httpx
        self.pages = {}
        self.cache = {}
        self.enterContext(patch.dict(os.environ, {"TAVILY_API_KEY": "test"}))
        self.enterContext(patch.object(competitor_service, "_PAGE_FETCH_CACHE", {}))
        self.enterContext(patch.object(competitor_service, "_load_url_cache", return_value=self.cache))
        self.save = self.enterContext(patch.object(competitor_service, "_save_url_cache"))
        self.enterContext(patch("backend.services.ai_service._get_llm_provider", return_value=("openai", "test")))
        self.enterContext(patch.object(slide_planner, "_default_llm_completion", return_value='[{"name":"Rivet"}]'))
        self.search = self.enterContext(patch("tavily.TavilyClient")).return_value.search
        self.enterContext(patch.object(social_links_service, "_is_blocked_host",
                                       side_effect=lambda host: host == "localhost"))
        client = httpx.Client

        def respond(request):
            page = self.pages.get(str(request.url).rstrip("/"))
            if isinstance(page, int):
                return httpx.Response(page)
            if not page:
                return httpx.Response(404)
            if page.startswith("https://"):
                return httpx.Response(301, headers={"Location": page})
            return httpx.Response(200, text=page)

        self.enterContext(patch.object(httpx, "Client", side_effect=lambda **kw:
                                       client(transport=httpx.MockTransport(respond), **kw)))

    def resolve(self, *urls, firecrawl_key=None):
        self.search.side_effect = [url if isinstance(url, Exception) else
                                   {"results": [{"title": "Rivet smartphones", "url": url}] if url else []}
                                   for url in urls]
        return competitor_service.resolve_competitors(
            [{"title": "Rivet smartphones", "url": "https://article.example"}],
            "Sample", "Smartphones", "India", None, None, target_market={"region": "India"},
            product_focus="consumer smartphones", firecrawl_key=firecrawl_key,
        )[0]

    def test_abbreviated_domain_and_scoped_cache(self):
        self.pages["https://rv.example/in"] = '<meta property="og:site_name" content="Rivet India"><p>Smartphones in India</p>'
        result = self.resolve("", "https://rv.example/in/?tracking=true")
        self.assertEqual(result["website_url"], "https://rv.example/in")
        self.assertEqual(result["identity_status"], "confirmed")
        self.assertEqual(result["geo_evidence"], ["india"])
        self.assertEqual(self.search.call_count, 2)
        self.assertIn("India", self.search.call_args.kwargs["query"])
        self.assertIn("rivet:consumersmartphones:india", self.cache)
        self.search.reset_mock()
        self.assertEqual(self.resolve()["website_url"], result["website_url"])
        self.search.assert_not_called()

    def test_redirect_to_regional_store_without_retry(self):
        self.pages["https://rivet.example"] = "https://store.rivet.example/in/"
        self.pages["https://store.rivet.example/in"] = "<title>Rivet Store</title><p>India smartphones</p>"
        self.assertEqual(self.resolve("https://rivet.example")["website_url"], "https://store.rivet.example/in")
        self.search.assert_called_once()

    def test_short_domain_with_phone_synonym(self):
        url = "https://rv.example/in/store"
        self.pages[url] = '<meta property="og:site_name" content="Rivet India"><title>Rivet Official Store</title><p>Phones</p>'
        self.assertEqual(self.resolve(url)["website_url"], url)

    def test_brand_last_in_regional_title(self):
        self.pages["https://rivet.example"] = "https://www.rivet.in"
        self.pages["https://www.rivet.in"] = "<title>Latest Android Phones | Rivet IN</title>"
        item = self.resolve("https://rivet.example")
        self.assertEqual(item["website_url"], "https://www.rivet.in")
        self.assertEqual(item["identity_status"], "confirmed")

    def test_render_once_for_503_and_reuse_for_verification(self):
        url = "https://rivetmobiles.example"
        self.pages[url] = 503
        with patch("backend.services.firecrawl_service.requests.post") as post:
            post.return_value.status_code = 200
            post.return_value.json.return_value = {"data": {
                "markdown": "# Rivet Mobiles\nExplore our latest phones in India",
                "metadata": {"statusCode": 200, "title": "Rivet Mobiles", "url": url},
            }}
            item = self.resolve(url, firecrawl_key="test")
            self.assertEqual(item["website_url"], url)
            checked = competitor_service.verify_competitors([item], firecrawl_key="test")
            self.assertTrue(checked[0]["verified"])
            self.assertNotIn("_rendered_url", checked[0])
            post.assert_called_once()
            self.assertEqual(post.call_args.kwargs["timeout"], 12)

    def test_render_rate_limit_is_bounded_and_does_not_invent_url(self):
        url = "https://rivet.example"
        self.pages[url] = 503
        with patch("backend.services.firecrawl_service.requests.post") as post:
            post.return_value.status_code = 429
            item = self.resolve(url, url, firecrawl_key="test")
            self.assertEqual(item["website_url"], "")
            post.assert_called_once()
            self.save.assert_not_called()

    def test_legacy_cache_rejects_wrong_market_and_recovers(self):
        self.cache["rivet"] = {"name": "Rivet", "url": "https://rivet.example"}
        self.pages["https://rivet.example"] = "<title>Rivet Dubai</title>"
        self.pages["https://rivet.in"] = "<title>Rivet India</title><p>Smartphones</p>"
        result = self.resolve("https://rivet.in")
        self.assertEqual(result["website_url"], "https://rivet.in")
        self.search.assert_called_once()

    def test_timeout_is_bounded_and_preserves_manual_entry(self):
        result = self.resolve(TimeoutError(), TimeoutError())
        self.assertEqual(self.search.call_count, 2)
        self.assertTrue(all(c.kwargs["timeout"] == 7 for c in self.search.call_args_list))
        self.assertEqual(result["website_url"], "")
        self.assertEqual(result["identity_status"], "no_url")
        self.save.assert_not_called()

    def test_parent_site_requires_branded_path_and_heading(self):
        url = "https://parent.example/in/rivet"
        self.pages[url] = '<meta property="og:site_name" content="Parent"><title>Official Rivet smartphones</title><h1>Rivet</h1>'
        self.assertEqual(self.resolve(url)["website_url"], url)
        self.search.assert_called_once()

    def test_unrelated_sites_remain_blank_and_uncached(self):
        self.pages["https://publisher.example"] = "<title>Rivet</title><p>Smartphones in India</p>"
        self.pages["https://rv.example"] = '<meta property="og:site_name" content="Rivet"><p>Smartphones in Dubai</p>'
        result = self.resolve(*self.pages)
        self.assertEqual(result["website_url"], "")
        self.assertEqual(result["identity_status"], "no_url")
        self.assertEqual(self.search.call_count, 2)
        self.save.assert_not_called()

    def test_no_product_evidence_or_blocked_redirect(self):
        self.pages["https://rivet.example"] = "https://localhost/private"
        self.pages["https://rv.example"] = '<meta property="og:site_name" content="Rivet"><p>Furniture</p>'
        self.assertEqual(self.resolve(*self.pages)["website_url"], "")
        self.save.assert_not_called()


class DiscoveryFallbackTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            "SLIDE_PLANNER_PROVIDER": "anthropic",
            "SLIDE_PLANNER_MODEL": "claude-test",
            "ANTHROPIC_API_KEY": "test-claude",
            "OPENAI_API_KEY": "test-openai",
            "LLM_FALLBACK_PROVIDER": "openai",
            "LLM_FALLBACK_MODEL": "gpt-6.2-sol",
            "TAVILY_API_KEY": "",
        }))
        self.claude = self.enterContext(patch("anthropic.Anthropic")).return_value.messages.create
        self.openai = self.enterContext(patch("openai.OpenAI")).return_value.chat.completions.create
        message = SimpleNamespace(content='[{"name": "Rivet"}]')
        self.openai.return_value = SimpleNamespace(choices=[SimpleNamespace(message=message)])

    def test_low_credit_recovers_competitor_list(self):
        self.claude.side_effect = RuntimeError("credit balance too low")
        with patch.object(competitor_service, "_load_url_cache", return_value={}):
            candidates = competitor_service.resolve_competitors(
                [{"title": "Rivet watches", "url": "https://example.org/watches"}],
                "Sample", "Watches", "India", None, None,
            )
        self.assertEqual([item["name"] for item in candidates], ["Rivet"])
        self.openai.assert_called_once()
        request = self.openai.call_args.kwargs
        self.assertEqual(request["max_completion_tokens"], 4096)
        self.assertEqual(request["messages"][1], self.claude.call_args.kwargs["messages"][0])

    def test_success_stays_on_claude(self):
        self.claude.return_value.content = [SimpleNamespace(text="ok")]
        self.assertEqual(slide_planner._default_llm_completion("system", "prompt"), "ok")
        self.openai.assert_not_called()

    def test_empty_claude_and_failed_retry_propagate_error(self):
        self.claude.return_value.content = []
        self.openai.side_effect = TimeoutError()
        with self.assertRaises(TimeoutError):
            slide_planner._default_llm_completion("system", "prompt")
        self.openai.assert_called_once()
