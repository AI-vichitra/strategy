"""
Brand Memory Service
=====================
BM-A: extracts durable, brand-wide memory items (facts, decisions, audience
insights, stated preferences, recurring guardrails) from a brand's past chat
history, for later approval into brand_memory_items.

BM-B: retrieves approved items (get_approved_brand_memory) for injection
into generation (ai_service.build_system_prompt) and the checkpoint lookup
order (checkpoint_service.fill_checkpoints), via the two pure helpers
group_brand_memory_by_category and brand_memory_prompt_lines.

The one LLM call here mirrors checkpoint_service.py's / task_classifier_
service.py's completion-call pattern (SDK-safe, no temperature on Anthropic,
output_config.effort instead; temperature kept on the OpenAI-compatible
branch). Parsing uses its own _parse_memory_json rather than
slide_planner._extract_json directly: this service's system prompt asks for
a top-level JSON ARRAY, which _extract_json (built for its other callers'
OBJECT-shaped responses) mis-parses — _parse_memory_json tries the array
shape first and only falls back to _extract_json for the object case.

Never raises: a missing LLM key, a completion failure, or an unparseable
response all degrade extraction to an empty list, logging why — approval
must never be blocked by this.
"""

import difflib
import json
import logging
import os
import re
from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy.future import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.models.project import Project
from backend.models.brand_memory import BrandMemoryItem

logger = logging.getLogger(__name__)

_MAX_TOKENS = 1024
_TEMPERATURE = 0.2
_MAX_MESSAGES = 60
_MAX_MESSAGE_CHARS = 2000
_MAX_TRANSCRIPT_CHARS = 15000
_MAX_ITEMS = 12

_ALLOWED_CATEGORIES = ("positioning", "audience", "product", "preference", "guardrail", "other")

_SYSTEM_PROMPT = (
    "You extract DURABLE, BRAND-WIDE memory from a brand's past strategy chats — facts, "
    "decisions, audience insights, stated preferences, and recurring guardrails that should "
    "inform ALL future tasks for this brand. EXCLUDE anything task-specific, one-off, or "
    "ephemeral. Do NOT repeat items already known. Return ONLY JSON: an array of objects "
    "{\"content\": str, \"category\": one of positioning|audience|product|preference|guardrail|other}. "
    "Max 12 items. If nothing durable, return []."
)


def _build_user_prompt(known: List[str], transcript: str) -> str:
    parts = []
    if known:
        parts.append("ALREADY KNOWN — do not repeat:")
        parts.extend(f"- {k}" for k in known)
        parts.append("")
    parts.append("CHAT TRANSCRIPT:")
    parts.append(transcript)
    return "\n".join(parts)


# ── Model resolution: BRAND_MEMORY_PROVIDER / BRAND_MEMORY_MODEL ────────────
# Mirrors _resolve_checkpoint_provider_and_model's STRUCTURE (an explicit
# override pair, else fall through) — the fallback here is the same default
# checkpoint_service's own chain eventually lands on when nothing is
# configured: openai / gpt-6-luna.
def _resolve_brand_memory_provider_and_model():
    from backend.services.slide_planner import _provider_key_present

    provider = os.environ.get("BRAND_MEMORY_PROVIDER", "").strip().lower()
    model = os.environ.get("BRAND_MEMORY_MODEL", "").strip()
    if provider and model and _provider_key_present(provider):
        return provider, model

    return "openai", "gpt-6-luna"


async def _brand_memory_llm_completion(system_prompt: str, user_prompt: str) -> str:
    """One-shot, non-streaming completion for brand-memory extraction —
    identical dispatch shape to checkpoint_service._checkpoint_llm_completion
    (Anthropic vs. OpenAI-compatible branches, same unexpected-kwarg retry),
    driven by _resolve_brand_memory_provider_and_model's own env pair
    instead. Unlike checkpoint_service's version, this NEVER raises — any
    failure (primary and fallback) degrades to "" so extraction can treat it
    as "nothing durable found" instead of erroring out."""
    from backend.services.ai_service import _get_llm_provider
    from backend.services.slide_planner import (
        _PROVIDER_BASE_URLS, _UNEXPECTED_KWARG_RE, openai_completion_kwargs,
        llm_fallback_available, llm_fallback_completion,
    )

    provider, model = _resolve_brand_memory_provider_and_model()

    try:
        _, api_key = _get_llm_provider(provider)
        logger.info(f"[BrandMemory] resolved provider={provider} model={model}")

        if provider == "anthropic":
            import anthropic
            client = anthropic.Anthropic(api_key=api_key)
            kwargs = {
                "model": model,
                "max_tokens": _MAX_TOKENS,
                "system": system_prompt,
                "messages": [{"role": "user", "content": user_prompt}],
                # No temperature here — the Anthropic API rejects it on the
                # models this app targets; effort is the replacement knob. "low"
                # is enough for short, explicitly-stated-only extraction.
                "output_config": {"effort": "low"},
            }
            stripped = []
            while True:
                try:
                    resp = client.messages.create(**kwargs)
                    break
                except TypeError as exc:
                    m = _UNEXPECTED_KWARG_RE.search(str(exc))
                    if not m or m.group(1) not in kwargs:
                        raise
                    del kwargs[m.group(1)]
                    stripped.append(m.group(1))
            if stripped:
                logger.warning(f"[BrandMemory] retried anthropic call without unsupported kwarg(s): {', '.join(stripped)}")
            text = "".join(getattr(b, "text", "") for b in resp.content)
            logger.info(f"[BrandMemory] provider={provider} completion received, length={len(text)} chars")
            return text

        from openai import OpenAI
        client = OpenAI(api_key=api_key, base_url=_PROVIDER_BASE_URLS.get(provider))
        # Explicitly-stated-only extraction needs no deep reasoning — "low"
        # effort when the model is a gpt-5/6 reasoning model and the installed
        # SDK supports it; a no-op for every other model (see
        # openai_completion_kwargs).
        resp = client.chat.completions.create(**openai_completion_kwargs(
            model, [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ], _MAX_TOKENS, _TEMPERATURE, reasoning_effort="low",
        ))
        text = resp.choices[0].message.content or ""
        logger.info(f"[BrandMemory] provider={provider} completion received, length={len(text)} chars")
        return text
    except Exception as primary_exc:
        if not llm_fallback_available(provider):
            logger.warning(f"[BrandMemory] provider={provider} failed and no fallback available, returning empty: {primary_exc}")
            return ""
        try:
            text, fb_provider, fb_model = llm_fallback_completion(system_prompt, user_prompt, _MAX_TOKENS, _TEMPERATURE)
        except Exception as fallback_exc:
            logger.warning(f"[BrandMemory] primary provider={provider} failed ({primary_exc}); fallback also failed, returning empty: {fallback_exc}")
            return ""
        logger.warning(f"[BrandMemory] primary provider={provider} failed ({primary_exc}); fell back to provider={fb_provider} model={fb_model}")
        return text


async def _gather_brand_chat(db: AsyncSession, brand_config_id: str) -> str:
    """Collects the most recent chat turns across every project for this
    brand into one transcript, newest first, capped to _MAX_MESSAGES
    messages and _MAX_TRANSCRIPT_CHARS characters total. Returns "" if the
    brand has no chat history yet."""
    result = await db.execute(
        select(Project)
        .options(selectinload(Project.messages))
        .where(Project.brand_config_id == brand_config_id)
    )
    projects = result.scalars().all()

    all_messages = []
    for project in projects:
        all_messages.extend(project.messages or [])

    if not all_messages:
        return ""

    all_messages.sort(key=lambda m: m.created_at or datetime.min, reverse=True)
    recent = all_messages[:_MAX_MESSAGES]

    lines = [f"{(m.role or '').upper()}: {(m.content or '')[:_MAX_MESSAGE_CHARS]}" for m in recent]
    transcript = "\n".join(lines)
    if len(transcript) > _MAX_TRANSCRIPT_CHARS:
        transcript = transcript[:_MAX_TRANSCRIPT_CHARS]
    return transcript


async def _existing_contents(db: AsyncSession, brand_config_id: str) -> List[str]:
    """The content of every pending/approved memory item for this brand —
    passed to the LLM so it doesn't re-extract what's already known."""
    result = await db.execute(
        select(BrandMemoryItem.content)
        .where(BrandMemoryItem.brand_config_id == brand_config_id)
        .where(BrandMemoryItem.status.in_(["pending", "approved"]))
    )
    return [row[0] for row in result.all()]


_RETRIEVAL_MAX_ITEMS = 30
_RETRIEVAL_MAX_CHARS = 3000


async def get_approved_brand_memory(db: AsyncSession, brand_config_id: Optional[str]) -> List[Dict[str, Any]]:
    """Approved memory items for a brand, oldest first, for injection into
    generation and the checkpoint lookup order (BM-B). Capped at
    _RETRIEVAL_MAX_ITEMS items or _RETRIEVAL_MAX_CHARS of cumulative content,
    whichever comes first. Never raises — a missing brand_config_id or any
    DB error degrades to []."""
    if not brand_config_id:
        return []
    try:
        result = await db.execute(
            select(BrandMemoryItem)
            .where(BrandMemoryItem.brand_config_id == brand_config_id)
            .where(BrandMemoryItem.status == "approved")
            .order_by(BrandMemoryItem.created_at.asc())
        )
        items: List[Dict[str, Any]] = []
        total_chars = 0
        for row in result.scalars().all():
            if len(items) >= _RETRIEVAL_MAX_ITEMS or total_chars > _RETRIEVAL_MAX_CHARS:
                break
            items.append({"content": row.content, "category": row.category})
            total_chars += len(row.content or "")
        return items
    except Exception as e:
        logger.warning(f"[BrandMemory] failed to retrieve approved items for brand {brand_config_id}: {e}")
        return []


def group_brand_memory_by_category(items: List[Dict[str, Any]]) -> Dict[str, List[str]]:
    """Groups {"content", "category"} items into {category: [content, ...]}
    for the checkpoint lookup order to consult by category."""
    grouped: Dict[str, List[str]] = {}
    for item in items or []:
        category = item.get("category") or "other"
        content = item.get("content")
        if not content:
            continue
        grouped.setdefault(category, []).append(content)
    return grouped


def brand_memory_prompt_lines(items: List[Dict[str, Any]]) -> List[str]:
    """Formats approved memory items as prompt lines, keeping
    build_system_prompt itself dumb about BrandMemoryItem's shape."""
    return [f"- [{item.get('category') or 'other'}] {item.get('content')}" for item in (items or []) if item.get("content")]


def _parse_memory_json(raw: str) -> list:
    """Parses this service's own LLM response into a bare list of candidate
    items. slide_planner._extract_json was built for its ORIGINAL callers'
    OBJECT-shaped responses (checkpoint_service/task_classifier_service both
    ask for a top-level {...}) — it only scans for a leading '{', so handed
    this service's own system-prompt-mandated top-level ARRAY response
    ([{...}, {...}, ...]), it finds the first element's '{' and silently
    returns just that one object, dropping every other item. This local
    helper tries the array shape first and only falls back to
    slide_planner._extract_json for the (unexpected but still handled)
    object-shaped case. Never raises — any failure degrades to []."""
    if not raw or not raw.strip():
        return []
    text = raw.strip()

    # Strip a leading ```/```json fence line, and a trailing ``` fence if
    # present — independently, so a response truncated before its closing
    # fence still gets the leading fence stripped.
    if text.startswith("```"):
        first_newline = text.find("\n")
        text = text[first_newline + 1:] if first_newline != -1 else text[3:]
        text = text.strip()
        if text.endswith("```"):
            text = text[:-3].strip()

    data = None
    try:
        data = json.loads(text)
    except Exception:
        data = None

    if data is None:
        # Scan for the outermost top-level JSON ARRAY (the shape this
        # service's own prompt asks for), bracket-counting with string-state
        # tracking so a ']' inside a quoted value never closes it early.
        start = text.find("[")
        if start != -1:
            depth = 0
            in_string = False
            escape = False
            for i in range(start, len(text)):
                ch = text[i]
                if in_string:
                    if escape:
                        escape = False
                    elif ch == "\\":
                        escape = True
                    elif ch == '"':
                        in_string = False
                    continue
                if ch == '"':
                    in_string = True
                elif ch == "[":
                    depth += 1
                elif ch == "]":
                    depth -= 1
                    if depth == 0:
                        try:
                            data = json.loads(text[start:i + 1])
                        except Exception:
                            data = None
                        break

    if data is None:
        try:
            from backend.services.slide_planner import _extract_json
            data = _extract_json(text)
        except Exception:
            data = None

    if isinstance(data, list):
        return data
    if isinstance(data, dict) and isinstance(data.get("items"), list):
        return data["items"]
    if isinstance(data, dict) and "content" in data:
        return [data]
    return []


def _dedup_items(items: List[Dict[str, Any]], threshold: float = 0.85) -> List[Dict[str, Any]]:
    """Drops near-duplicate items within a single extraction run (same LLM
    call restating a point two ways), keeping the first occurrence and
    original order. Near-duplicate = whitespace/case-normalized content
    similarity >= threshold via difflib.SequenceMatcher, or exact
    normalized equality. Never raises — any failure returns items
    unchanged rather than risk losing valid extracted items."""
    try:
        kept: List[Dict[str, Any]] = []
        kept_keys: List[str] = []
        for item in items or []:
            key = " ".join((item.get("content") or "").lower().split())
            if not key:
                continue
            is_dup = False
            for existing_key in kept_keys:
                if key == existing_key or difflib.SequenceMatcher(None, key, existing_key).ratio() >= threshold:
                    is_dup = True
                    break
            if not is_dup:
                kept.append(item)
                kept_keys.append(key)
        return kept
    except Exception:
        return items


def _coerce_items(parsed: Any) -> List[Dict[str, Any]]:
    if isinstance(parsed, dict):
        parsed = parsed.get("items", [])
    if not isinstance(parsed, list):
        return []
    valid = []
    for entry in parsed[:_MAX_ITEMS]:
        if not isinstance(entry, dict):
            continue
        content = entry.get("content")
        if not isinstance(content, str) or not content.strip():
            continue
        category = entry.get("category")
        if category not in _ALLOWED_CATEGORIES:
            category = "other"
        valid.append({"content": content.strip(), "category": category})
    return valid


async def extract_brand_memory(db: AsyncSession, brand_config_id: str) -> List[BrandMemoryItem]:
    """Runs the full BM-A extraction pass for a brand: gathers chat history,
    calls the LLM for durable items not already known, and persists any
    valid results as pending BrandMemoryItem rows. Never raises — any
    failure along the way (no chat history, LLM failure, unparseable
    response, DB error) degrades to an empty list."""
    transcript = await _gather_brand_chat(db, brand_config_id)
    if not transcript:
        return []

    known = await _existing_contents(db, brand_config_id)
    user_prompt = _build_user_prompt(known, transcript)

    raw = await _brand_memory_llm_completion(_SYSTEM_PROMPT, user_prompt)
    if not raw:
        return []

    try:
        parsed = _parse_memory_json(raw)
    except Exception as e:
        logger.warning(f"[BrandMemory] extraction response unparseable, treating as no items: {e}")
        return []

    valid_items = _coerce_items(parsed)
    if not valid_items:
        return []

    valid_items = _dedup_items(valid_items)

    created: List[BrandMemoryItem] = []
    try:
        for entry in valid_items:
            item = BrandMemoryItem(
                brand_config_id=brand_config_id,
                content=entry["content"],
                category=entry["category"],
                status="pending",
                source="chat_extraction",
            )
            db.add(item)
            created.append(item)
        await db.commit()
        for item in created:
            await db.refresh(item)
    except Exception as e:
        logger.warning(f"[BrandMemory] failed to save extracted items, rolling back: {e}")
        await db.rollback()
        return []

    return created
