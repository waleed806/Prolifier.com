-- Add show_connections privacy setting to profiles
alter table profiles
  add column if not exists show_connections boolean not null default true;
