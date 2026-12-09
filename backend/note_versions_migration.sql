-- Version history for notes/documents, synced across devices.
-- Snapshots are written by the app at most once every 5 minutes per item and
-- trimmed to the newest 20 per note (the API enforces the trim).

create table if not exists public.note_versions (
    user_id integer not null references public.users(id) on delete cascade,
    version_id text not null,
    note_id text not null,
    title text not null default '',
    content text not null,
    created_at timestamptz not null default now(),
    primary key (user_id, version_id)
);

create index if not exists note_versions_note_idx
on public.note_versions (user_id, note_id, created_at desc);

alter table if exists public.note_versions enable row level security;

-- Same JWT contract as the other user-scoped tables: the Snowball token's
-- `id` claim is the integer user id.
drop policy if exists note_versions_user_policy on public.note_versions;
create policy note_versions_user_policy on public.note_versions
    for all
    using (current_setting('request.jwt.claims', true)::json->>'id' = user_id::text)
    with check (current_setting('request.jwt.claims', true)::json->>'id' = user_id::text);
