-- Explicit RLS policies for group_bans.
-- Table already has RLS enabled (023_group_bans.sql) but had no policies,
-- meaning all client-side queries silently returned empty rows.
-- Backend continues to use the service role key which bypasses RLS entirely.

-- Group owners and admins can read bans for their own groups
CREATE POLICY "group_bans_select_owner"
  ON group_bans FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM group_members
      WHERE group_members.group_id = group_bans.group_id
        AND group_members.user_id = auth.uid()
        AND group_members.role IN ('owner', 'admin')
    )
  );

-- A user can check whether they themselves are banned from a group
-- (needed client-side to show a meaningful error instead of a silent empty state)
CREATE POLICY "group_bans_select_self"
  ON group_bans FOR SELECT
  USING (user_id = auth.uid());

-- Only the service role (backend) can insert, update, or delete bans.
-- No client-side write policies — all mutations go through the backend API.
