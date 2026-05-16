-- Migration 068 — Indexes for admin suspicious activity detection
-- These support fast aggregation queries on login_history and messages

create index if not exists idx_login_history_ip
  on public.login_history (ip_address, created_at desc);

create index if not exists idx_login_history_device
  on public.login_history (device_hash, created_at desc);

create index if not exists idx_messages_sender_created
  on public.messages (sender_id, created_at desc);

create index if not exists idx_group_messages_user_created
  on public.group_messages (user_id, created_at desc);

create index if not exists idx_admin_actions_action
  on public.admin_actions (action, created_at desc);

create index if not exists idx_admin_actions_admin
  on public.admin_actions (admin_id, created_at desc);
