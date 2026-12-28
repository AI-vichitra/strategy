import asyncio
import os
import sys
import uuid

root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if root_dir not in sys.path:
    sys.path.insert(0, root_dir)

from httpx import AsyncClient, ASGITransport
from backend.main import app
from backend.database import SessionLocal
from backend.models.user import User
from backend.models.brand import BrandConfig
from backend.routers.auth import hash_password, create_access_token


def test_chat_and_brand_rename_isolation():
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from backend.database import Base
    from backend.models.project import Project
    from backend.routers.brand import update_brand
    from backend.routers.projects import update_project
    from backend.schemas.project import ProjectUpdate

    async def check():
        engine = create_async_engine("sqlite+aiosqlite:///:memory:")
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        try:
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
            async with sessions() as db:
                owner = User(id="owner", email="owner@example.invalid", password_hash="unused")
                brand = BrandConfig(id="brand", user_id=owner.id, brand_name="Original",
                                    category="Technology", website_url="https://example.invalid")
                db.add_all([owner, brand])
                for chat_id in ("first", "second"):
                    db.add(Project(id=chat_id, user_id=owner.id, brand_config_id=brand.id,
                                   agent_type="Analysis", title=chat_id))
                await db.commit()
                await update_project("first", ProjectUpdate(title="Research"), db, owner)
            async with sessions() as db:
                assert (await db.get(BrandConfig, "brand")).brand_name == "Original"
                assert (await db.get(Project, "first")).title == "Research"
                assert (await db.get(Project, "second")).title == "second"
                await update_brand("brand", {"brand_name": "Renamed"}, db, owner)
            async with sessions() as db:
                assert (await db.get(BrandConfig, "brand")).brand_name == "Renamed"
                assert (await db.get(Project, "first")).title == "Research"
                assert (await db.get(Project, "second")).title == "second"
        finally:
            await engine.dispose()

    asyncio.run(check())

async def test_fixes():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Test unauthenticated GET /api/connectors
        res = await client.get("/api/connectors")
        assert res.status_code == 200, f"Expected 200, got {res.status_code}: {res.text}"
        assert res.json() == []
        print("✓ GET /api/connectors unauthenticated returned [] (200 OK)")

        # Create test user
        email = f"test_{uuid.uuid4().hex[:6]}@agency.com"
        token = create_access_token(data={"sub": email})
        headers = {"Authorization": f"Bearer {token}"}
        
        async with SessionLocal() as db:
            u = User(id=str(uuid.uuid4()), email=email, password_hash=hash_password("pass123"), role="admin")
            b = BrandConfig(id=str(uuid.uuid4()), user_id=u.id, brand_name="Test Brand", category="Technology", website_url="https://test.com")
            db.add_all([u, b])
            await db.commit()
            brand_id = b.id

        # 2. Test GET /api/projects/{brand_config_id}/reports
        res = await client.get(f"/api/projects/{brand_id}/reports", headers=headers)
        assert res.status_code == 200, f"Expected 200, got {res.status_code}: {res.text}"
        assert res.json() == []
        print("✓ GET /api/projects/{brand_id}/reports returned [] (200 OK)")

        # 3. Test GET /api/projects/{deleted_id}/reports
        fake_id = str(uuid.uuid4())
        res = await client.get(f"/api/projects/{fake_id}/reports", headers=headers)
        assert res.status_code == 200, f"Expected 200, got {res.status_code}: {res.text}"
        assert res.json() == []
        print("✓ GET /api/projects/{deleted_id}/reports returned [] (200 OK)")

        # 4. Test POST /api/teams/invitations/accept with invalid or already accepted token
        res = await client.post("/api/teams/invitations/accept", json={"invite_token": "already_claimed_token"}, headers=headers)
        assert res.status_code == 200, f"Expected 200, got {res.status_code}: {res.text}"
        assert res.json()["status"] == "success"
        print("✓ POST /api/teams/invitations/accept returned 200 OK idempotently")

    print("\nALL VERIFICATION TESTS PASSED SUCCESSFULLY!")

if __name__ == "__main__":
    asyncio.run(test_fixes())
