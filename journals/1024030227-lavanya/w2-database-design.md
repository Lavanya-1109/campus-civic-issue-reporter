# Week 2 : Database Schema, ER Diagram and Seed Data

## Task

Designed the complete database layer that every later module builds on (schema-first approach).

## Work Done

+  Wrote `database/sql/schema.sql`: tables for departments, categories, users, issues, upvotes, notifications, status history and duplicate checks.
+  Added enum types for roles, issue status, priority, notification type and duplicate decision.
+  Added indexes for the duplicate check (`department_id, status`), (`building, floor`) and a trigram index on descriptions.
+  Drew the ER diagram (`database/ER_DIAGRAM.md`), wrote the data dictionary, seed data and the SQLAlchemy ORM models (`database/orm/models.py`).

## Relevant Context

Duplicate detection, escalation and notifications were not built yet, but their tables and fields had to exist so the rest of the team could build against a stable model.

## Key Observation

A unique constraint on (`issue_id`, `user_id`) in `upvotes` enforces one upvote per user at the database level, and a per-category `escalation_threshold` allows safety-critical categories to escalate sooner later on.

## Outcome

Schema, ER diagram, seed data and ORM models committed; the backend imports the ORM directly so the schema lives in one place.
