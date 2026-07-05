-- Run this once in the Supabase Dashboard -> SQL Editor.
-- profiles.role is backed by the Postgres enum `user_role`. The app now
-- supports a "custom" role (an employee whose access is driven entirely by
-- their individually granted `permissions`, with no built-in role access) --
-- this value must exist in the enum before any profile can be saved with it.

alter type user_role add value if not exists 'custom';
