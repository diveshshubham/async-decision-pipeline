-- Allow safe upserts into core.jobs from workers by unique job identity.
-- BullMQ job ids are unique per queue; we use (queue, bullmq_job_id) as the natural key.
--
-- NOTE: docker-compose in this repo persists the postgres volume across runs, so older
-- runs may have inserted duplicates before this constraint existed. Deduplicate first
-- to keep migrations idempotent.
WITH ranked AS (
  SELECT
    ctid,
    ROW_NUMBER() OVER (
      PARTITION BY queue, bullmq_job_id
      ORDER BY updated_at DESC, created_at DESC
    ) AS rn
  FROM core.jobs
)
DELETE FROM core.jobs j
USING ranked r
WHERE j.ctid = r.ctid
  AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_core_jobs_queue_bullmq_job_id
ON core.jobs(queue, bullmq_job_id);

