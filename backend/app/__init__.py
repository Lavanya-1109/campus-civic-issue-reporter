from pathlib import Path

import click
from flask import Flask, abort, redirect, send_from_directory

from app.config import Config
from app.errors import register_error_handlers
from app.extensions import cors, jwt

# Paths under front-end/ that are source or tooling, never pages to serve.
_FRONTEND_BLOCKED_PREFIXES = ("react/src", "react/node_modules", "react/package", "react/vite.config")


def create_app(config_object=Config):
    app = Flask(__name__, static_folder=None)
    app.config.from_object(config_object)
    config_object.validate(app.logger)

    cors.init_app(app)  # allow the frontend (different origin in dev) to call this API
    jwt.init_app(app)
    register_error_handlers(app)

    # Imported here (not at module top) so app.db's sys.path setup runs
    # after Flask config/env loading, and so a config error surfaces as a
    # normal exception instead of an import-time crash.
    from app.db import init_db

    init_db(app)

    from app.auth.routes import bp as auth_bp
    from app.departments.routes import bp as departments_bp
    from app.issues.routes import bp as issues_bp
    from app.notifications.routes import bp as notifications_bp
    from app.uploads.routes import bp as uploads_bp

    app.register_blueprint(auth_bp)
    app.register_blueprint(departments_bp)
    app.register_blueprint(issues_bp)
    app.register_blueprint(notifications_bp)
    app.register_blueprint(uploads_bp)

    @app.get("/api/health")
    def health():
        return {"status": "ok"}

    _register_frontend(app)
    _register_cli(app)
    return app


def _register_frontend(app):
    """Serves the static front-end from this same app, so the deployed site
    is a single origin (pages call /api/... relative to themselves). The
    login app must be built first (front-end/react/dist -- the Dockerfile
    does this)."""
    frontend_dir = Path(app.config["FRONTEND_DIR"]).resolve()
    if not frontend_dir.is_dir():
        app.logger.warning("FRONTEND_DIR %s not found; serving the API only.", frontend_dir)
        return

    @app.get("/")
    def frontend_index():
        return redirect("/react/dist/index.html")

    @app.get("/<path:path>")
    def frontend_file(path):
        # API routes are matched before this catch-all; an unknown /api/...
        # path should still be a JSON 404, not an attempt to read a file.
        if path.startswith("api/") or path.startswith(_FRONTEND_BLOCKED_PREFIXES):
            abort(404)
        if any(part.startswith(".") for part in Path(path).parts):
            abort(404)  # no dotfiles (.gitignore, .env, ...)
        if (frontend_dir / path).is_dir():
            if (frontend_dir / path / "index.html").is_file():
                return redirect(f"/{path.rstrip('/')}/index.html")
            abort(404)
        # send_from_directory refuses paths that escape frontend_dir.
        return send_from_directory(frontend_dir, path)


def _register_cli(app):
    @app.cli.command("set-password")
    @click.argument("email")
    @click.password_option()
    def set_password(email, password):
        """Set a user's password, e.g. for the seeded administrator and
        super-admin accounts (which can't sign up and are seeded with
        placeholder hashes). Run with DATABASE_URL pointing at the target DB:

            flask --app run set-password superadmin@thapar.edu
        """
        import bcrypt

        from app.db import User, db_session

        user = db_session.query(User).filter_by(email=email.strip().lower()).first()
        if user is None:
            raise click.ClickException(f"no user with email {email}")
        if len(password) < 8:
            raise click.ClickException("use at least 8 characters")
        user.password_hash = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
        db_session.commit()
        click.echo(f"Password updated for {user.email} ({user.role.value}).")

    @app.cli.command("check-db")
    def check_db():
        """Checks the connected database has what this backend expects."""
        from sqlalchemy import inspect, text

        from app.db import engine

        expected = {
            "departments", "categories", "users", "issues", "upvotes",
            "notifications", "status_history", "duplicate_checks",
        }
        with engine.connect() as conn:
            tables = set(inspect(conn).get_table_names())
            extensions = {row[0] for row in conn.execute(text("SELECT extname FROM pg_extension"))}
            counts = {
                t: conn.execute(text(f"SELECT count(*) FROM {t}")).scalar()  # noqa: S608 (fixed names)
                for t in sorted(expected & tables)
            }
            placeholder_users = conn.execute(
                text("SELECT email FROM users WHERE password_hash NOT LIKE '$2_$%' OR length(password_hash) <> 60 ORDER BY role, email")
            ).scalars().all() if "users" in tables else []

        missing = expected - tables
        click.echo(f"Tables present: {', '.join(sorted(expected & tables)) or 'none'}")
        click.echo("Row counts: " + ", ".join(f"{t}={n}" for t, n in counts.items()))
        for ext in ("pgcrypto", "pg_trgm"):
            click.echo(f"Extension {ext}: {'yes' if ext in extensions else 'MISSING'}")
        if placeholder_users:
            click.echo(
                f"{len(placeholder_users)} user(s) still have placeholder passwords and can't log in "
                "(use set-password): " + ", ".join(placeholder_users)
            )
        if missing:
            raise click.ClickException(f"missing tables: {', '.join(sorted(missing))} -- load database/sql/schema.sql")
        click.echo("Database looks good.")
