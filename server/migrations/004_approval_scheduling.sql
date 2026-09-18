-- Scheduled publishing.
--
-- An approval can now carry the moment it should go out. The owner approves
-- once; the orchestrator publishes when the time arrives, so nothing waits on
-- them being at a screen.
--
-- Additive and idempotent, on the same terms as 002: an approval with no
-- scheduled_for behaves exactly as before (publish on approval).
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ;

-- The scheduler's only query: approved, scheduled, and due. Partial because
-- the vast majority of rows are neither approved nor scheduled, and this index
-- is read every orchestrator tick.
CREATE INDEX IF NOT EXISTS approvals_due_idx
  ON approvals (scheduled_for)
  WHERE status = 'approved' AND scheduled_for IS NOT NULL;
