import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from backend.services import competitor_service, slide_planner, social_links_service, tavily_service
from backend.schemas.brand import CompetitorConfirmed, extract_instagram_username
from web_scrapper.tavily_insta import get_insta_handle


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
