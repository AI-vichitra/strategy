from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from backend.dependencies import get_db, get_current_user
from backend.models.user import User
from backend.models.brand import BrandConfig
from backend.models.brand_memory import BrandMemoryItem
from backend.services.brand_memory_service import extract_brand_memory

router = APIRouter()


class BrandMemoryItemResponse(BaseModel):
    id: str
    brand_config_id: str
    content: str
    category: str
    status: str
    source: str
    source_project_id: Optional[str] = None
    created_at: datetime
    approved_at: Optional[datetime] = None

    class Config:
        from_attributes = True


async def _owned_brand(db: AsyncSession, brand_id: str, current_user: User) -> BrandConfig:
    result = await db.execute(
        select(BrandConfig).where(BrandConfig.id == brand_id, BrandConfig.user_id == current_user.id)
    )
    brand = result.scalars().first()
    if not brand:
        raise HTTPException(status_code=404, detail="Brand not found")
    return brand


async def _owned_item(db: AsyncSession, brand_id: str, item_id: str) -> BrandMemoryItem:
    result = await db.execute(
        select(BrandMemoryItem).where(BrandMemoryItem.id == item_id, BrandMemoryItem.brand_config_id == brand_id)
    )
    item = result.scalars().first()
    if not item:
        raise HTTPException(status_code=404, detail="Brand memory item not found")
    return item


# ── POST /api/brands/{brand_id}/memory/extract — run BM-A extraction ────────
@router.post("/extract")
async def extract_memory(
    brand_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await _owned_brand(db, brand_id, current_user)
    items = await extract_brand_memory(db, brand_id)
    serialized = [BrandMemoryItemResponse.model_validate(item) for item in items]
    return {"created": serialized, "count": len(serialized)}


# ── GET /api/brands/{brand_id}/memory — list memory items ───────────────────
@router.get("", response_model=List[BrandMemoryItemResponse])
async def list_memory(
    brand_id: str,
    status: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await _owned_brand(db, brand_id, current_user)
    query = select(BrandMemoryItem).where(BrandMemoryItem.brand_config_id == brand_id)
    if status:
        query = query.where(BrandMemoryItem.status == status)
    query = query.order_by(BrandMemoryItem.created_at.desc())
    result = await db.execute(query)
    return result.scalars().all()


# ── POST /api/brands/{brand_id}/memory/{item_id}/approve ────────────────────
@router.post("/{item_id}/approve", response_model=BrandMemoryItemResponse)
async def approve_memory_item(
    brand_id: str,
    item_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await _owned_brand(db, brand_id, current_user)
    item = await _owned_item(db, brand_id, item_id)
    item.status = "approved"
    item.approved_at = datetime.utcnow()
    await db.commit()
    await db.refresh(item)
    return item


# ── POST /api/brands/{brand_id}/memory/{item_id}/reject ─────────────────────
@router.post("/{item_id}/reject", response_model=BrandMemoryItemResponse)
async def reject_memory_item(
    brand_id: str,
    item_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await _owned_brand(db, brand_id, current_user)
    item = await _owned_item(db, brand_id, item_id)
    item.status = "rejected"
    await db.commit()
    await db.refresh(item)
    return item
