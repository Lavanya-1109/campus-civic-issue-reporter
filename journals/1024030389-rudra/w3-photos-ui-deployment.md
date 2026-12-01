# Week 3 : Cloudinary Uploads, Redesigned UI and Render Deployment

## Task

Added photo storage, redesigned the interface and deployed the application.

## Work Done

+  Integrated Cloudinary for issue photos, with file-type checks by magic bytes and an 8 MB limit.
+  Redesigned the dashboards and the reports feed.
+  Wrote the multi-stage `Dockerfile` and the `render.yaml` blueprint, and deployed to Render with the Supabase database.

## Relevant Context

Photos on the server's local disk would be lost on every redeploy on Render's free tier.

## Key Observation

Storing photos in Cloudinary keeps the server stateless, so it can redeploy at any time.

## Outcome

Application deployed and auto-deploying from `master`.
