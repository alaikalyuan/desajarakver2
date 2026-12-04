-- One-on-one chat about a listing, like a marketplace chat.
--
-- A signed-in user who does not own a listing starts a conversation about it
-- (start_conversation). Only the two people in a conversation can read it or
-- write to it; nobody else, the listing's other visitors included, sees it.
-- Clients never write to conversations directly; messages are insert-only.
-- The other party is shown by display name only: chat does not reveal phone
-- or email, so it does not bypass the "Nyatakan Minat" contact gate.

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  -- Kept when the listing is deleted, so the chat history survives.
  listing_id text references public.listings(id) on delete set null,
  listing_kind text not null check (listing_kind in ('request', 'offer')),
  listing_title text not null,
  -- starter: the visitor who opened the chat; owner: the listing's owner.
  starter_id uuid not null references auth.users(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_message_at timestamptz,
  last_message_preview text,
  last_sender_id uuid,
  starter_read_at timestamptz not null default now(),
  owner_read_at timestamptz not null default now(),
  constraint conversations_two_people check (starter_id <> owner_id)
);
create unique index conversations_listing_starter_key
  on public.conversations (listing_id, starter_id);
create index conversations_starter_idx on public.conversations (starter_id, created_at);
create index conversations_owner_idx on public.conversations (owner_id);

create table public.messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index messages_conversation_idx on public.messages (conversation_id, id);
create index messages_sender_created_idx on public.messages (sender_id, created_at);

-- True when the caller is one of the two people in the conversation.
create or replace function private.is_conversation_member(p_conversation_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.conversations c
    where c.id = p_conversation_id
      and (select auth.uid()) in (c.starter_id, c.owner_id)
  )
$$;
revoke execute on function private.is_conversation_member(uuid) from public, anon;
grant execute on function private.is_conversation_member(uuid) to authenticated;

alter table public.conversations enable row level security;
revoke all on public.conversations from anon, authenticated;
grant select on public.conversations to authenticated;
create policy "percakapan dibaca kedua pihak" on public.conversations
  for select to authenticated
  using ((select auth.uid()) in (starter_id, owner_id));

alter table public.messages enable row level security;
revoke all on public.messages from anon, authenticated;
grant select on public.messages to authenticated;
-- sender_id and created_at are not insertable: they come from the defaults.
grant insert (conversation_id, body) on public.messages to authenticated;
create policy "pesan dibaca kedua pihak" on public.messages
  for select to authenticated
  using (private.is_conversation_member(conversation_id));
create policy "pesan dikirim kedua pihak" on public.messages
  for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
  );

-- Trims the text, fixes the time, and limits each sender to 20 messages a
-- minute.
create or replace function private.before_message_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  recent integer;
begin
  new.body := btrim(new.body);
  new.created_at := now();
  if new.body = '' then
    raise exception 'Pesan tidak boleh kosong.' using errcode = '23514';
  end if;

  perform pg_advisory_xact_lock(hashtext('chat-send:' || new.sender_id::text));
  select count(*) into recent from public.messages
   where sender_id = new.sender_id and created_at > now() - interval '1 minute';
  if recent >= 20 then
    raise exception 'Terlalu banyak pesan dalam satu menit. Tunggu sebentar lalu coba lagi.'
      using errcode = '54000';
  end if;
  return new;
end;
$$;
revoke execute on function private.before_message_insert() from public, anon, authenticated;

create trigger messages_before_insert
  before insert on public.messages
  for each row execute function private.before_message_insert();

-- Keeps the conversation list ordered and marks the sender's side as read.
create or replace function private.after_message_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.conversations c
     set last_message_at = new.created_at,
         last_message_preview = left(new.body, 140),
         last_sender_id = new.sender_id,
         starter_read_at = case when c.starter_id = new.sender_id then new.created_at else c.starter_read_at end,
         owner_read_at = case when c.owner_id = new.sender_id then new.created_at else c.owner_read_at end
   where c.id = new.conversation_id;
  return new;
end;
$$;
revoke execute on function private.after_message_insert() from public, anon, authenticated;

create trigger messages_after_insert
  after insert on public.messages
  for each row execute function private.after_message_insert();

-- Opens (or returns) the caller's conversation about a listing. A new
-- conversation needs a published listing with an owner who is not the
-- caller; each user may start 20 new conversations per 24 hours.
create or replace function public.start_conversation(p_listing_id text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  target public.listings%rowtype;
  existing uuid;
  recent integer;
begin
  if uid is null then
    raise exception 'Silakan masuk terlebih dahulu.' using errcode = '42501';
  end if;

  select * into target from public.listings where id = p_listing_id;
  if not found then
    raise exception 'Listing ini tidak tersedia lagi.' using errcode = 'P0002';
  end if;
  if target.owner_id is null then
    raise exception 'Listing ini belum memiliki akun pemilik, jadi belum bisa dihubungi lewat chat.'
      using errcode = 'P0002';
  end if;
  if target.owner_id = uid then
    raise exception 'Ini listing Anda sendiri.' using errcode = '22023';
  end if;

  select id into existing from public.conversations
   where listing_id = p_listing_id and starter_id = uid;
  if found then
    return existing;
  end if;

  if target.status <> 'published' then
    raise exception 'Listing ini tidak tersedia lagi.' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtext('chat-start:' || uid::text));
  select count(*) into recent from public.conversations
   where starter_id = uid and created_at > now() - interval '1 day';
  if recent >= 20 then
    raise exception 'Anda sudah memulai 20 percakapan baru dalam 24 jam terakhir. Coba lagi besok.'
      using errcode = '54000';
  end if;

  insert into public.conversations (listing_id, listing_kind, listing_title, starter_id, owner_id)
  values (p_listing_id, target.kind, private.listing_title(target.data), uid, target.owner_id)
  on conflict (listing_id, starter_id) do nothing
  returning id into existing;

  if existing is null then
    select id into existing from public.conversations
     where listing_id = p_listing_id and starter_id = uid;
  end if;
  return existing;
end;
$$;

-- The caller's conversations, newest first. The owner only sees a
-- conversation once the starter has written something.
create or replace function public.my_conversations()
returns table (
  id uuid,
  listing_id text,
  listing_kind text,
  listing_title text,
  listing_open boolean,
  other_name text,
  i_am_owner boolean,
  created_at timestamptz,
  last_message_at timestamptz,
  last_message_preview text,
  last_from_me boolean,
  unread integer
)
language sql stable security definer set search_path = '' as $$
  select
    c.id,
    c.listing_id,
    c.listing_kind,
    c.listing_title,
    coalesce(l.status = 'published', false),
    coalesce(
      private.display_name(case when c.owner_id = (select auth.uid()) then c.starter_id else c.owner_id end),
      'Pengguna Desa Jarak'
    ),
    c.owner_id = (select auth.uid()),
    c.created_at,
    c.last_message_at,
    c.last_message_preview,
    c.last_sender_id = (select auth.uid()),
    (select count(*)::integer from public.messages m
      where m.conversation_id = c.id
        and m.sender_id <> (select auth.uid())
        and m.created_at > case when c.owner_id = (select auth.uid())
                                then c.owner_read_at else c.starter_read_at end)
  from public.conversations c
  left join public.listings l on l.id = c.listing_id
  where c.starter_id = (select auth.uid())
     or (c.owner_id = (select auth.uid()) and c.last_message_at is not null)
  order by coalesce(c.last_message_at, c.created_at) desc
$$;

-- Unread messages across all of the caller's conversations (navbar badge).
create or replace function public.unread_message_count() returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  where (select auth.uid()) in (c.starter_id, c.owner_id)
    and m.sender_id <> (select auth.uid())
    and m.created_at > case when c.owner_id = (select auth.uid())
                            then c.owner_read_at else c.starter_read_at end
$$;

-- Marks the caller's side of a conversation as read.
create or replace function public.mark_conversation_read(p_conversation_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.conversations c
     set starter_read_at = case when c.starter_id = (select auth.uid()) then now() else c.starter_read_at end,
         owner_read_at = case when c.owner_id = (select auth.uid()) then now() else c.owner_read_at end
   where c.id = p_conversation_id
     and (select auth.uid()) in (c.starter_id, c.owner_id)
$$;

revoke execute on function public.start_conversation(text) from public, anon;
revoke execute on function public.my_conversations() from public, anon;
revoke execute on function public.unread_message_count() from public, anon;
revoke execute on function public.mark_conversation_read(uuid) from public, anon;
grant execute on function public.start_conversation(text) to authenticated;
grant execute on function public.my_conversations() to authenticated;
grant execute on function public.unread_message_count() to authenticated;
grant execute on function public.mark_conversation_read(uuid) to authenticated;

-- New messages reach the open chat without a refresh. Realtime applies the
-- select policy above, so each user only receives their own conversations.
alter publication supabase_realtime add table public.messages;
