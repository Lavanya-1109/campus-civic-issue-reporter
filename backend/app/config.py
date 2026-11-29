import os
from datetime import timedelta
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

_DEV_JWT_SECRET = "change-this-dev-secret"
_REPO_ROOT = Path(__file__).resolve().parents[2]


class Config:
    # "production" on the deployed host (render.yaml sets it). Turns on the
    # startup checks in validate() below.
    APP_ENV = os.getenv("APP_ENV", "development")

    DATABASE_URL = os.getenv(
        "DATABASE_URL",
        "postgresql+psycopg2://civic_user:civic_pass@localhost:5432/civic_issue_reporter",
    )
    JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY", _DEV_JWT_SECRET)
    JWT_ACCESS_TOKEN_EXPIRES = timedelta(
        minutes=int(os.getenv("JWT_ACCESS_TOKEN_EXPIRES_MINUTES", "60"))
    )
    UPLOAD_FOLDER = os.getenv("UPLOAD_FOLDER", "uploads")
    MAX_CONTENT_LENGTH = 8 * 1024 * 1024  # 8 MB, generous for a single issue photo

    # Photo storage: set CLOUDINARY_URL (cloudinary://<key>:<secret>@<cloud>,
    # from the Cloudinary dashboard) to store photos there instead of on
    # local disk -- see app/uploads/routes.py.
    CLOUDINARY_URL = os.getenv("CLOUDINARY_URL", "")
    CLOUDINARY_FOLDER = os.getenv("CLOUDINARY_FOLDER", "civic-issue-reporter")

    # The static front-end (front-end/ in the repo) is served by this same
    # app, so the deployed site is one origin: no CORS, no API URL to
    # configure in the pages.
    FRONTEND_DIR = os.getenv("FRONTEND_DIR", str(_REPO_ROOT / "front-end"))

    # Blended location+text score (0-1) at or above which an open issue is
    # surfaced as a likely duplicate -- see app/issues/duplicates.py. Lower
    # catches more duplicates but nags reporters more; tune once real
    # reports exist (report: "description-similarity threshold under tuning").
    DUPLICATE_SIMILARITY_THRESHOLD = float(os.getenv("DUPLICATE_SIMILARITY_THRESHOLD", "0.45"))

    @classmethod
    def validate(cls, logger):
        """Fail fast on settings that would make a production deploy insecure
        or silently lose data."""
        if cls.APP_ENV != "production":
            return
        if cls.JWT_SECRET_KEY == _DEV_JWT_SECRET or len(cls.JWT_SECRET_KEY) < 32:
            raise RuntimeError(
                "JWT_SECRET_KEY must be set to a random value of at least 32 "
                "characters in production (anyone who knows the dev default "
                "can forge a login as any user)."
            )
        if not cls.CLOUDINARY_URL:
            logger.warning(
                "CLOUDINARY_URL is not set: photos are stored on local disk, "
                "which most hosts (including Render) wipe on every deploy/restart."
            )
