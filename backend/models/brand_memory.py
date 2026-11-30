from sqlalchemy import Column, String, Text, DateTime, ForeignKey
from sqlalchemy.sql import func
from sqlalchemy.orm import relationship
from backend.database import Base
import uuid
from datetime import datetime

class BrandMemoryItem(Base):
    __tablename__ = "brand_memory_items"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    brand_config_id = Column(String(36), ForeignKey("brand_configs.id"), index=True, nullable=False)
    content = Column(Text, nullable=False)
    category = Column(String(50), nullable=False, default="other")  # positioning|audience|product|preference|guardrail|other
    status = Column(String(20), nullable=False, default="pending")  # pending|approved|rejected
    source = Column(String(50), nullable=False, default="chat_extraction")  # future: manual
    source_project_id = Column(String(36), ForeignKey("projects.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    approved_at = Column(DateTime, nullable=True)
