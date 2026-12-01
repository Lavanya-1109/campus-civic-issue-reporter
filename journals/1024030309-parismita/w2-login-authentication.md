# Week 2 : Login Front End and Authentication Logic

## Task

Built the login and sign-up experience and the authentication logic behind it.

## Work Done

+  Built the front end of the login and sign-up pages.
+  Implemented the authentication logic: sign-up for students and faculty only, login returning a JWT, and redirecting each role to its own dashboard.
+  Ensured administrator and super-admin accounts cannot be created through sign-up.

## Relevant Context

Four roles share one login page, but each must land on a different dashboard and see different data.

## Key Observation

The role travels inside the JWT, but the server re-checks it on every request, so nothing on the front end is trusted for authorization.

## Outcome

Working login and sign-up flow integrated with the backend.
