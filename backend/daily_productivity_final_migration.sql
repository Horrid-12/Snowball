-- Adds a "final" marker to daily_productivity snapshots.
-- When a user clears their task list we lock in the score they had earned so
-- the day's heatmap/history value is not zeroed by the deletion-triggered
-- recompute (or any later task/habit mutation).

ALTER TABLE daily_productivity
    ADD COLUMN IF NOT EXISTS is_final BOOLEAN NOT NULL DEFAULT FALSE;
