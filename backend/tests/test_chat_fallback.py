import asyncio
import json
import os
import unittest
from threading import Event
from uuid import uuid4
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, Mock, patch

from backend.services import ai_service
from backend.routers.chat import ChatStreamResponse, stop_chat


async def chunks(*items):
    for item in items:
        yield item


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
        self.claude = self.enterContext(patch("anthropic.AsyncAnthropic")).return_value.messages.stream
        self.stream = self.claude.return_value.__aenter__.return_value
        self.stream.text_stream = chunks("Claude reply")
        self.stream.get_final_message = AsyncMock()
        self.stream.get_final_message.return_value.stop_reason = "end_turn"
        client = self.enterContext(patch("openai.AsyncOpenAI")).return_value
        self.openai = client.chat.completions.create = AsyncMock(return_value=MagicMock())
        choice = SimpleNamespace(delta=SimpleNamespace(content="OpenAI reply"), finish_reason="stop")
        self.openai.return_value.__aiter__.return_value = [SimpleNamespace(choices=[choice])]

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
        async def interrupted():
            yield "Partial reply"
            raise TimeoutError()

        self.stream.text_stream = interrupted()
        events = await self.generate()
        replies = [event.get("content", event["type"]) for event in events if event["type"] != "stage"]
        self.assertEqual(replies, ["Partial reply", "reset", "OpenAI reply"])
        self.assertEqual(self.db.add.call_args.args[0].content, "OpenAI reply")
        self.assertEqual(self.project.llm_provider, "openai")

    async def test_empty_response_retries(self):
        self.stream.text_stream = chunks()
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

    async def disconnect_while_waiting(self, waiting):
        async def receive():
            await waiting.wait()
            return {"type": "http.disconnect"}

        events = ai_service.stream_chat([{"role": "user", "content": "Compare rivals"}], "project", self.db)
        response = ChatStreamResponse(events)
        await asyncio.wait_for(response(
            {"type": "http", "asgi": {"spec_version": "2.4"}}, receive, AsyncMock()
        ), timeout=3)
        self.db.add.assert_not_called()
        self.db.commit.assert_not_awaited()

    async def test_stop_during_claude_closes_stream_without_fallback(self):
        waiting = asyncio.Event()

        async def stalled():
            yield "Partial"
            waiting.set()
            await asyncio.Event().wait()

        self.stream.text_stream = stalled()
        await self.disconnect_while_waiting(waiting)
        self.claude.return_value.__aexit__.assert_awaited_once()
        self.openai.assert_not_called()

    async def test_stop_during_fallback_closes_openai(self):
        waiting = asyncio.Event()
        self.claude.side_effect = RuntimeError("credit balance too low")

        async def stalled():
            waiting.set()
            await asyncio.Event().wait()
            yield None

        self.openai.return_value.__aiter__.side_effect = stalled
        await self.disconnect_while_waiting(waiting)
        self.openai.return_value.__aexit__.assert_awaited_once()

    async def test_explicit_stop_during_retrieval_without_disconnect(self):
        owner = SimpleNamespace(id="owner")
        generation_id = uuid4()
        started, release, finished = Event(), Event(), Event()

        def embedding(**kwargs):
            started.set()
            release.wait(5)
            return SimpleNamespace(data=[SimpleNamespace(index=0, embedding=[1.0])])

        def index(*args, stopped):
            try:
                ai_service._embed_texts(["one", "two"], stopped=stopped)
            finally:
                finished.set()

        with patch.object(ai_service, "_get_or_build_index", index), \
             patch.object(ai_service, "_EMBED_API_BATCH_SIZE", 1), \
             patch("openai.OpenAI") as client:
            create = client.return_value.embeddings.create
            create.side_effect = embedding
            events = ai_service.stream_chat([{"role": "user", "content": "Test"}], "project", self.db)
            response = ChatStreamResponse(events, key=(owner.id, generation_id))
            task = asyncio.create_task(response({"type": "http"}, asyncio.Event().wait, AsyncMock()))
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 5))
                other = await stop_chat(generation_id, SimpleNamespace(id="other"))
                self.assertFalse(other["stopped"])
                self.assertTrue((await stop_chat(generation_id, owner))["stopped"])
                await asyncio.wait_for(task, 2)
                self.assertFalse((await stop_chat(generation_id, owner))["stopped"])
            finally:
                release.set()
                self.assertTrue(await asyncio.to_thread(finished.wait, 3))
            create.assert_called_once()
            self.claude.assert_not_called()
            self.openai.assert_not_called()
            self.db.add.assert_not_called()
