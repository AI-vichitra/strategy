import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from backend.services import competitor_service, slide_planner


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
