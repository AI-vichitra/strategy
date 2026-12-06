"""
Blueprint service — loads report section templates and builds
structured prompts for the LLM so reports follow a consistent
section layout per agent type.
"""

import os
import re
import json
from functools import lru_cache
from typing import Any, Dict, List, Optional

_CONFIG_PATH = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "config", "report_blueprints.json"
)


@lru_cache(maxsize=1)
def load_blueprints() -> Dict[str, Any]:
    """Loads and caches report_blueprints.json for the lifetime of the process."""
    with open(_CONFIG_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def _normalize_agent_key(agent_key: str) -> str:
    """
    agent_type arrives in whichever format the caller has on hand — the registry's
    hyphenated id ("brand-positioning"), the display title build_system_prompt
    actually receives ("Brand Positioning"), or snake_case ("brand_positioning").
    Lowercasing and collapsing spaces/underscores to hyphens maps all three onto
    the hyphenated keys report_blueprints.json's agent_blueprints is keyed by.
    """
    return re.sub(r"[\s_]+", "-", agent_key.strip().lower())


def get_blueprint_for_agent(agent_key: str, selected_keys: Optional[List[str]] = None) -> List[Dict[str, Any]]:
    """
    Returns the merged, order-sorted list of section dicts for agent_key:
    common_sections + (that agent's type_specific_sections, or
    default_blueprint's if agent_key isn't recognized).

    selected_keys: when None (default), returns the full merged list,
    unchanged from before this param existed. When a list (the Step 4
    output selection's section_keys — possibly empty), common_sections are
    ALWAYS included regardless of selection, and type_specific_sections are
    filtered to only those whose "key" is in selected_keys — an empty
    selected_keys is valid and yields common_sections only, never an empty
    report.
    """
    blueprints = load_blueprints()
    normalized = _normalize_agent_key(agent_key)

    agent_blueprint = blueprints["agent_blueprints"].get(normalized)
    type_specific = (
        agent_blueprint["type_specific_sections"]
        if agent_blueprint is not None
        else blueprints["default_blueprint"]["type_specific_sections"]
    )

    if selected_keys is not None:
        type_specific = [s for s in type_specific if s["key"] in selected_keys]

    merged = list(blueprints["common_sections"]) + list(type_specific)
    return sorted(merged, key=lambda section: section["order"])


def get_type_specific_sections(agent_key: str) -> List[Dict[str, Any]]:
    """The Step 4 catalog: ONLY agent_key's type_specific_sections (never
    common_sections — those are always-on and not part of the selectable
    catalog), as [{"key", "title", "description"}]. Unknown agent_key falls
    back to default_blueprint's type_specific_sections (or [] if it has
    none), same resolution as get_blueprint_for_agent. Never raises."""
    blueprints = load_blueprints()
    normalized = _normalize_agent_key(agent_key)

    agent_blueprint = blueprints["agent_blueprints"].get(normalized)
    type_specific = (
        agent_blueprint["type_specific_sections"]
        if agent_blueprint is not None
        else blueprints["default_blueprint"].get("type_specific_sections", [])
    )

    return [
        {"key": s["key"], "title": s["title"], "description": s.get("description", "")}
        for s in type_specific
    ]


def build_section_prompt(agent_key: str, selected_keys: Optional[List[str]] = None) -> str:
    """Formats the agent's blueprint into a section-structure prompt block."""
    sections = get_blueprint_for_agent(agent_key, selected_keys=selected_keys)

    lines = ["## REPORT STRUCTURE — Follow this exact section order:", ""]
    for section in sections:
        lines.append(f"### {section['title']}")
        subsections = section.get("subsections")
        if subsections:
            lines.append(f"Subsections: {' | '.join(subsections)}")
        lines.append(f"Content: {section['content_guidance']}")
        lines.append(
            "Recommendation: End this section with 1-3 sentences under a '**Recommendation:**' line, tying its "
            "analysis to one concrete, specific action for THIS brand — grounded in what the section just covered, "
            "not a generic best-practice statement that could apply to any brand."
        )
        lines.append("")

    lines.extend([
        "CRITICAL FORMATTING RULES:",
        "- Use ### (H3) for each main section heading — the system parses these as report sections",
        "- Use #### (H4) for subsections within each section",
        "- Include markdown TABLEs where the content guidance specifies tables",
        "- Maintain the exact section order above — do not skip, merge, or reorder sections",
        '- Every section must have substantive, detailed content — no placeholders or "to be completed" text',
        "- Keep section titles EXACTLY as specified above (the section editor relies on consistent H3 titles)",
        "- Match each section's depth to how much the evidence actually supports: wherever the research contains a "
        "specific figure, date, named project, rating, or incident relevant to that section, cite it explicitly "
        "instead of a generic paraphrase — do not compress a specific fact into vague language, and do not pad a "
        "section with generic filler when the evidence has nothing specific to add. This does not override any "
        "explicit item-count limit a section's own content guidance specifies (e.g. a SWOT quadrant or a fixed-size "
        "action plan) — within that limit, prefer the most specific available fact over a generic one.",
    ])

    return "\n".join(lines)
