import asyncio
import logging
from contextlib import aclosing
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from starlette.types import Receive, Scope, Send
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel
from typing import List, Optional

from backend.dependencies import get_db, get_current_user
from backend.models.user import User
from backend.services import registry_service

router = APIRouter()
logger = logging.getLogger(__name__)


from backend.schemas.chat import ChatRequest, ChatMessage

# Scope explicit Stop to the authenticated owner and one generation, never
# the entire project. Disconnect monitoring also covers clients without an ID.
_active: dict[tuple[str, UUID], asyncio.Event] = {}


@router.post("/stop/{generation_id}")
async def stop_chat(generation_id: UUID, current_user: User = Depends(get_current_user)):
    stop = _active.get((str(current_user.id), generation_id))
    if stop is not None:
        stop.set()
        logger.info("Stop requested for generation %s", generation_id)
    return {"stopped": stop is not None}


class ChatStreamResponse(StreamingResponse):
    """Watch for Stop even while the provider is idle between tokens."""

    def __init__(self, content, *, key=None, **kwargs):
        super().__init__(content, **kwargs)
        self.key = key

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        stop = asyncio.Event()
        if self.key:
            if self.key in _active:
                raise HTTPException(status_code=409, detail="Generation already running")
            _active[self.key] = stop
        try:
            await self._stream(receive, send, stop)
        finally:
            if self.key:
                _active.pop(self.key, None)

    async def _stream(self, receive: Receive, send: Send, stop: asyncio.Event) -> None:
        # ASGI 2.4 can otherwise detect disconnects only on the next send.
        async with aclosing(self.body_iterator):
            disconnect = asyncio.create_task(self.listen_for_disconnect(receive))
            generation = asyncio.create_task(self.stream_response(send))
            requested = asyncio.create_task(stop.wait())
            tasks = (disconnect, generation, requested)
            try:
                await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                if generation.done():
                    generation.result()
                elif disconnect.done():
                    disconnect.result()
                    logger.info("Chat client disconnected, cancelling generation")
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
            if stop.is_set() and generation.cancelled():
                logger.info("Cancelled chat generation %s", self.key[1])
                try:
                    await send({"type": "http.response.body", "body": b"", "more_body": False})
                except OSError:
                    pass  # Browser also closed the response.
        if self.background is not None:
            await self.background()

# ── GET /api/chat/questions/{title} — agent questionnaire ────────────────────
@router.get("/questions/{title}")
async def get_questions(
    title: str,
    current_user: User = Depends(get_current_user),
):
    """Returns pre-defined onboarding questions for a given agent type."""
    questions = registry_service.get_questions(title) or [
        {"id": "q1", "text": f"What is your primary goal for the {title} initiative?"},
        {"id": "q2", "text": "What timeline and budget constraints should we consider?"},
    ]
    return {"questions": questions}


# ── GET /api/chat/providers — which LLM providers are usable + real models ───
@router.get("/providers")
async def get_providers(
    current_user: User = Depends(get_current_user),
):
    """
    Log-safe provider availability for the model selector: per provider an id,
    display name, whether a key is configured (BOOLEAN only — never any key
    value, prefix, or length), and the model name that would actually run.
    Also reports the report mode and, in advanced mode, the config-pinned
    provider (so the UI can show that a manual selection won't apply).
    """
    from backend.services.ai_service import get_provider_availability
    return get_provider_availability()


# ── POST /api/chat/ — RAG-powered streaming chat ─────────────────────────────
@router.post("/")
async def chat_stream(
    req: ChatRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Streams an AI response as Server-Sent Events (SSE).
    Uses RAG over the brand's docs/ knowledge base.
    """
    from backend.services.ai_service import stream_chat
    from backend.utils.permissions import has_project_access
    from backend.models.project import Project
    from sqlalchemy.future import select

    proj_res = await db.execute(select(Project).where(Project.id == req.project_id))
    project = proj_res.scalars().first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if not await has_project_access(project, current_user, db):
        raise HTTPException(status_code=403, detail="Not authorized to access this project")

    messages = [{"role": m.role, "content": m.content} for m in req.messages]

    return ChatStreamResponse(
        stream_chat(
            messages=messages,
            project_id=req.project_id,
            db=db,
            provider=req.provider,
        ),
        key=(str(current_user.id), req.generation_id) if req.generation_id else None,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )
