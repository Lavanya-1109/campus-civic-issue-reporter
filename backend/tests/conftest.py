"""
Shared pytest fixtures.

The API tests need a PostgreSQL database that they are allowed to WIPE:
every test session drops the `public` schema and reloads
database/sql/schema.sql + seed.sql. Point TEST_DATABASE_URL at a
throwaway database (never Supabase / production):

    export TEST_DATABASE_URL=postgresql+psycopg2://civic_user:civic_pass@localhost:5432/civic_test
    pytest

Without TEST_DATABASE_URL the API tests are skipped and only the pure
duplicate-scoring unit tests run.
"""

import os
import uuid
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
TEST_DB_URL = os.getenv("TEST_DATABASE_URL", "")
TEST_PASSWORD = "Test-Passw0rd!"

# The ORM creates its engine from DATABASE_URL at import time, so this must
# be set before anything under app/ is imported. Without a test database we
# still point it somewhere harmless: importing never connects.
os.environ["DATABASE_URL"] = TEST_DB_URL or "postgresql+psycopg2://unused@localhost:1/unused"
os.environ["APP_ENV"] = "development"
os.environ["CLOUDINARY_URL"] = ""
os.environ["JWT_SECRET_KEY"] = "test-only-secret-key-that-is-long-enough-for-hs256"

# Seed data ids (database/sql/seed.sql)
CATEGORY = {
    "electrical": "c0000000-0000-0000-0000-000000000001",
    "plumbing": "c0000000-0000-0000-0000-000000000002",
    "structural": "c0000000-0000-0000-0000-000000000003",
}
DEPARTMENT = {
    "electrical": "d0000000-0000-0000-0000-000000000001",
    "plumbing": "d0000000-0000-0000-0000-000000000002",
    "hostel": "d0000000-0000-0000-0000-000000000004",
}
STUDENTS = [
    "averma_be23@thapar.edu",
    "pnair_be23@thapar.edu",
    "kmehta_be24@thapar.edu",
    "skaur_be24@thapar.edu",
    "rkumar@thapar.edu",  # faculty
    "asingh@thapar.edu",  # faculty
]


def _refuse_unsafe_url(url):
    lowered = url.lower()
    if "supabase" in lowered or "render.com" in lowered:
        pytest.exit("TEST_DATABASE_URL looks like a hosted database; refusing to wipe it.", 2)


def _reset_database(url):
    import bcrypt
    import psycopg2

    _refuse_unsafe_url(url)
    dsn = url.replace("postgresql+psycopg2://", "postgresql://")
    conn = psycopg2.connect(dsn)
    conn.autocommit = True
    with conn.cursor() as cur:
        cur.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
        cur.execute((REPO_ROOT / "database/sql/schema.sql").read_text())
        cur.execute((REPO_ROOT / "database/sql/seed.sql").read_text())
        hashed = bcrypt.hashpw(TEST_PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode()
        cur.execute("UPDATE users SET password_hash = %s", (hashed,))
    conn.close()


@pytest.fixture(scope="session")
def app():
    if not TEST_DB_URL:
        pytest.skip("TEST_DATABASE_URL not set; skipping API tests")
    _reset_database(TEST_DB_URL)
    from app import create_app

    application = create_app()
    application.config.update(TESTING=True)
    return application


@pytest.fixture()
def client(app):
    return app.test_client()


@pytest.fixture()
def login(client):
    """login("superadmin@thapar.edu") -> Authorization headers."""

    def _login(email, password=TEST_PASSWORD):
        res = client.post("/api/auth/login", json={"email": email, "password": password})
        assert res.status_code == 200, res.get_json()
        return {"Authorization": f"Bearer {res.get_json()['token']}"}

    return _login


@pytest.fixture()
def new_report():
    """A report at a location no other test uses, so tests never collide
    in duplicate detection."""

    def _make(**overrides):
        report = {
            "title": "Water cooler leaking",
            "description": "Water cooler near the stairs is leaking and the floor is slippery",
            "category_id": CATEGORY["plumbing"],
            "building": f"Test Block {uuid.uuid4().hex[:8]}",
            "floor": "2",
            "area_room": "Near staircase",
        }
        report.update(overrides)
        return report

    return _make
