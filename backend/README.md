# Civic Issue Reporter — Backend

Flask + JWT + SQLAlchemy API on top of the `database/` package (schema,
seed data, and ORM models designed by the database team). This folder
expects to sit at the repo root **alongside** `database/` and
`front-end/`:

```
<repo root>/
├── backend/     <- this folder
├── database/    <- schema.sql, seed.sql, orm/models.py, orm/database.py
└── front-end/
```

`app/db.py` imports `models.py`/`database.py` straight out of
`database/orm/` (via a relative path) rather than copying them, so the
schema stays defined in exactly one place. If you keep a different repo
layout, set `DATABASE_ORM_PATH` in `.env` to wherever `database/orm`
lives.

Duplicate detection lives in `app/issues/duplicates.py` — see
"Duplicate detection" below.

## Setup

Requires Python 3.12 and a Postgres instance with the schema + seed data
already loaded — see `database/README.md` for that part (docker-compose
is the easiest route). Once that's up:

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate        # .venv\Scripts\activate on Windows
pip install -r requirements.txt
pip install -r ../database/orm/requirements.txt

cp .env.example .env             # edit DATABASE_URL/JWT_SECRET_KEY if needed
(cd ../front-end/react && npm ci && npm run build)   # builds the login page
python run.py                    # http://localhost:5000
```

Open **http://localhost:5000** — the backend serves the whole website
(`front-end/`) as well as the API, so there's no separate static server
and no API URL to configure. `GET /api/health` should return
`{"status": "ok"}`.

### Admin accounts

Administrators and super-admins can't sign up, and `seed.sql` gives every
seeded user a placeholder password that can't log in. Set real ones
(against whichever database `DATABASE_URL` points to):

```bash
flask --app run check-db                                  # schema + which users can't log in
flask --app run set-password superadmin@thapar.edu        # prompts for the password
```

## Auth

- `POST /api/auth/signup` — `{name, email, password, role}`. `role` must
  be `student` or `faculty` — administrator/super_admin accounts are
  provisioned directly in the database (see `database/sql/seed.sql`),
  not self-service, since an administrator's department assignment is a
  deployment decision, not something a signup form should hand out.
- `POST /api/auth/login` — `{email, password}` → `{token, user}`.
- `GET /api/auth/me` — current user, from the `Authorization: Bearer
  <token>` header.

Every other route requires that same header. The JWT carries `role` and
`department_id` as claims, and every route re-checks them server-side —
nothing on the frontend is trusted for authorization.

## Endpoints

| Method & path | Who | Notes |
|---|---|---|
| `GET /api/departments` | anyone authenticated | |
| `GET /api/categories` | anyone authenticated | includes `default_department_id`, `escalation_threshold` |
| `GET /api/issues` | anyone authenticated | `?status=`, `?department_id=`, `?category_id=`, `?mine=true`. An `administrator`'s `department_id` filter is always forced to their own department, regardless of the query string. Each issue includes `next_status` (the one legal value a `PATCH .../status` could move it to next, or `null` if already `finished`) and `upvoted_by_me` (only meaningful for student/faculty callers) so the frontend doesn't have to guess either one. |
| `GET /api/issues/<id>` | anyone authenticated | 404 (not 403) if an `administrator` requests an issue outside their department — doesn't confirm it exists |
| `POST /api/issues/check-duplicates` | student, faculty | Same body as `POST /api/issues`. Read-only: returns `{duplicates: [{similarity_score, issue}, ...]}` (best first, max 3). The frontend calls this before uploading the photo. |
| `POST /api/issues` | student, faculty | `category_id` required; `department_id` optional (manual override — sets `was_department_overridden`); `photo_url` optional, must be a URL returned by `POST /api/uploads`. If likely duplicates exist, responds **409** with `{error, duplicates}` unless the body has `confirm_not_duplicate: true` — in which case each shown candidate is logged to `duplicate_checks` as `filed_as_new`. |
| `PATCH /api/issues/<id>/status` | administrator (own dept only), super_admin | `{status}`, one step at a time: `reported → ongoing → finished` |
| `POST /api/issues/<id>/upvote` | student, faculty | optional body `{duplicate_of: {title, description, area_room}}` when upvoting from the duplicate prompt — logs an `upvoted` row to `duplicate_checks` (score recomputed server-side). One per user (DB-enforced, and a race that slips past the app-level check still gets a clean 409 from the DB's own unique constraint rather than a 500); crosses `escalation_threshold` → issue flips to `priority: high` and every super_admin gets a notification, all in one transaction |
| `DELETE /api/issues/<id>/upvote` | student, faculty | removing an upvote never de-escalates `priority` back down |
| `GET /api/issues/<id>/history` | anyone authenticated | status timeline (`status_history`, oldest first) with who made each change; same visibility rule as `GET /api/issues/<id>` |
| `GET /api/notifications` | anyone authenticated | `{notifications, unread_count}`, newest first. `?unread=true`, `?type=`, `?limit=` (default 30, max 100). Each item carries a small `issue` summary (title, status, priority, department) |
| `GET /api/notifications/summary` | anyone authenticated | `{unread_count, latest_at}` — the cheap endpoint the frontend polls (no websockets); it fetches the list only when this changes |
| `PATCH /api/notifications/<id>/read` · `/unread` | anyone authenticated | must own the notification (404 otherwise) |
| `POST /api/notifications/read-all` | anyone authenticated | marks all of your notifications read |
| `DELETE /api/notifications/<id>` | anyone authenticated | dismiss one |
| `DELETE /api/notifications` | anyone authenticated | clear all of your *read* notifications |
| `POST /api/uploads` | student, faculty | multipart `photo` field → `{url}`. PNG/JPEG/WEBP/HEIC up to 8 MB; the real type is checked from the file's magic bytes, not just its extension (413 if too large). Saves to local disk (`UPLOAD_FOLDER`) as a stand-in for Cloudinary/S3, which hasn't been decided yet — swapping it out later only touches `app/uploads/routes.py` |
| `GET /api/uploads/<filename>` | public | serves a locally stored photo |

## Notifications

The report's four event types, generated in `app/notifications/service.py`
inside the same transaction as the event that caused them:

| Type | Sent to | When |
|---|---|---|
| `new_report` | the owning department's administrator(s) — or every super_admin if that department has no administrator yet | an issue is filed |
| `status_change` | the reporter, plus everyone who upvoted the issue | `reported → ongoing → finished` |
| `upvote_activity` | the reporter | someone upvotes their report (while an upvote notice is unread it's updated in place with the new count rather than stacking one per vote), or someone hit the duplicate prompt and upvoted it instead of filing a duplicate |
| `escalation` | every super_admin, plus the owning department's administrator(s) and the reporter | the upvote count crosses the category's `escalation_threshold` |

Nobody is notified about their own action (e.g. upvoting your own report).
The UI (bell in the shared header, `assets/shared.js`) polls
`/summary` every 15 s (60 s while the tab is hidden), shows toasts for new
items, puts the unread count in the tab title, opens an issue detail view
with its status timeline on click, and can optionally raise desktop
alerts while the tab is in the background.

## Duplicate detection

Runs at submission time, following the three-signal heuristic in the
project report (Module 1):

1. **Department** and **building + floor** (case-insensitive exact) are hard
   filters, and only open issues (`status != finished`) are compared — the
   "bucket" query, served by `idx_issues_dept_status` / `idx_issues_location`.
2. Within the bucket, each candidate gets a blended score:
   `0.7 × TF-IDF cosine(title + description) + 0.3 × fuzzy(area/room)`.
   Conflicting room numbers ("Room 204" vs "Room 206") exclude a candidate.
   An identical room with unrelated text scores at most 0.3, so location
   alone never flags a duplicate.
3. Candidates scoring ≥ `DUPLICATE_SIMILARITY_THRESHOLD` (default `0.45`,
   set in `.env`) are shown to the reporter, who chooses to upvote one or
   file anyway. Nothing is ever auto-merged or rejected.

Every decision is logged to `duplicate_checks`, which is what the
"duplicate-detection precision" metric is computed from:

```sql
SELECT decision, count(*) FROM duplicate_checks GROUP BY decision;
```

## Tests

`tests/` holds a pytest suite: unit tests for the duplicate-scoring
functions (no database needed) and end-to-end API tests that mirror test
cases TC-01 to TC-19 in the project report.

```bash
pip install -r requirements-dev.txt
pytest                      # scoring unit tests only; API tests are skipped
```

The API tests need a **throwaway** Postgres database, because every run
drops its `public` schema and reloads `schema.sql` + `seed.sql`. Never
point it at Supabase (the suite refuses hosted URLs):

```bash
createdb civic_test
export TEST_DATABASE_URL=postgresql+psycopg2://civic_user:civic_pass@localhost:5432/civic_test
pytest -v
```

## Photo storage (Cloudinary)

With `CLOUDINARY_URL` set, `POST /api/uploads` stores photos on Cloudinary
(folder `CLOUDINARY_FOLDER`), resized to ≤1600px and re-encoded so camera
metadata such as GPS location is dropped, and returns an `f_auto,q_auto`
delivery URL. `POST /api/issues` only accepts photo URLs from *our* cloud
and folder (or local `/api/uploads/...` paths). Without `CLOUDINARY_URL`,
photos go to `UPLOAD_FOLDER` on local disk — development only, since hosts
like Render wipe the disk on every deploy.

## Deploying (Render + Supabase + Cloudinary)

The repo root has a `Dockerfile` (builds the React login page, then runs
this app under gunicorn, serving API + site from one URL) and a
`render.yaml` Blueprint.

1. **Cloudinary:** create a free account → Dashboard → API Keys → copy the
   `CLOUDINARY_URL` (`cloudinary://<key>:<secret>@<cloud_name>`).
2. **Database:** use the Supabase connection string (Project → Connect →
   Session pooler), as `postgresql+psycopg2://...?sslmode=require`. Check it
   and set admin passwords from your machine:
   `DATABASE_URL=... flask --app run check-db`, then `set-password`.
3. **Render:** push this repo to GitHub → Render dashboard → **New →
   Blueprint** → select the repo. Enter `DATABASE_URL` and `CLOUDINARY_URL`
   when prompted (`JWT_SECRET_KEY` is generated for you). Every push to the
   default branch redeploys.
4. Open `https://<service>.onrender.com`. Free instances sleep after ~15
   minutes idle; the first request after that takes ~30–60 s.

## What's deliberately not here yet

- Refresh tokens — access tokens are short-lived (1 hour by default,
  `JWT_ACCESS_TOKEN_EXPIRES_MINUTES` in `.env`) with no refresh flow,
  which is fine for a course-project demo.
