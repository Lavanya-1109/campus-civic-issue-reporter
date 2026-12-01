# Week 4 : Notifications and Escalation Feedback Loop

## Task

Completed the notification system so users always hear back about their reports.

## Work Done

+  Implemented four notification types: new report, status change, upvote activity and escalation.
+  Created notifications in the same database transaction as the event that causes them.
+  Added the notification bell with polling every 15 s (60 s when the tab is hidden), toasts and an issue detail view with its status timeline.

## Relevant Context

Without feedback, reporters had no way to know their issue was being handled.

## Key Observation

Polling a small `/summary` endpoint keeps the system simple without WebSockets, at the cost of up to 15 s delay.

## Outcome

Closed feedback loop working; escalation alerts reach the super-admin at the threshold.
