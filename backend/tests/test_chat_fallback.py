import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from backend.services import ai_service


class TestClaudeFallback(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            "COMPETITOR_ANALYSIS": "advanced",
            "ADVANCED_PROVIDER": "anthropic",
            "ANTHROPIC_API_KEY": "test-claude",
            "OPENAI_API_KEY": "test-openai",
            "GROQ_API_KEY": "test-groq",
        }))
        self.enterContext(patch.object(ai_service, "_get_or_build_index", return_value=None))
        self.enterContext(patch.object(ai_service, "build_system_prompt", return_value="test prompt"))
        self.project = SimpleNamespace(
            id="project", brand_config_id="brand", agent_type="StratAI", questionnaire_answers=None,
            research_json=None, competitor_details="[]", title="Sample", llm_provider=None,
        )
        self.db = Mock(commit=AsyncMock(), execute=AsyncMock(side_effect=[
            Mock(scalar_one_or_none=Mock(return_value=self.project)),
            Mock(scalar_one_or_none=Mock(return_value=None)),
            Mock(scalar=Mock(return_value=4)),
        ]))
        self.claude = self.enterContext(patch("anthropic.Anthropic")).return_value.messages.stream
        self.stream = self.claude.return_value.__enter__.return_value
        self.stream.text_stream = ["Claude reply"]
        self.stream.get_final_message.return_value.stop_reason = "end_turn"
        self.openai = self.enterContext(patch("openai.OpenAI")).return_value.chat.completions.create
        choice = SimpleNamespace(delta=SimpleNamespace(content="OpenAI reply"), finish_reason="stop")
        self.openai.return_value = [SimpleNamespace(choices=[choice])]

    async def generate(self):
        events = ai_service.stream_chat([{"role": "user", "content": "Compare rivals"}], "project", self.db)
        return [json.loads(event.removeprefix("data: ")) async for event in events]

    async def test_success_uses_only_claude(self):
        await self.generate()
        self.openai.assert_not_called()
        self.assertEqual(self.project.llm_provider, "anthropic")

    async def test_low_credit_switches_to_openai(self):
        self.claude.side_effect = RuntimeError("credit balance too low")
        await self.generate()
        self.openai.assert_called_once()
        self.assertEqual(self.project.llm_provider, "openai")

    async def test_interrupted_stream_replaces_partial_reply(self):
        def interrupted():
            yield "Partial reply"
            raise TimeoutError()

        self.stream.text_stream = interrupted()
        events = await self.generate()
        replies = [event.get("content", event["type"]) for event in events if event["type"] != "stage"]
        self.assertEqual(replies, ["Partial reply", "reset", "OpenAI reply"])
        self.assertEqual(self.db.add.call_args.args[0].content, "OpenAI reply")
        self.assertEqual(self.project.llm_provider, "openai")

    async def test_empty_response_retries(self):
        self.stream.text_stream = []
        await self.generate()
        self.openai.assert_called_once()

    async def test_limit_retries(self):
        self.stream.get_final_message.return_value.stop_reason = "max_tokens"
        await self.generate()
        self.assertEqual(self.db.add.call_args.args[0].content, "OpenAI reply")

    async def test_both_providers_fail_without_saving(self):
        self.claude.side_effect = TypeError("unsupported argument")
        self.openai.side_effect = TimeoutError()
        events = await self.generate()
        self.assertEqual(events[-1]["type"], "error")
        self.openai.assert_called_once()
        self.db.add.assert_not_called()
