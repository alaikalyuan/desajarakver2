-- Chat straight from the dashboards, not only from the directory.
--
-- Until now only a visitor could open a chat about a listing. This adds
-- start_deal_conversation for two more cases:
--   A. A listing's owner opens a chat with someone who pressed
--      "Nyatakan Minat" on that listing (the "orang tertarik" list).
--   B. A buyer opens a chat with the seller of an offer sent to one of the
--      buyer's requests. That offer is not published (it is "sent",
--      "accepted", ...), so start_conversation refuses it.
-- Both reuse the existing conversation for the pair when there is one: the
-- key stays (listing_id, starter_id), with the starter being the
-- non-owner of the listing the chat is about.
--
-- opened_by records who opened the chat (null on older rows = the starter).
-- An empty chat is listed only for the person who opened it, so an owner
-- who opens a chat but writes nothing does not leave an empty chat in the
-- other person's list. The 20-new-chats-a-day limit now counts the chats a
-- user opened, not the ones where they happen to be the starter.

alter table public.conversations
  add column opened_by uuid references auth.users(id) on delete set null;

-- my_listing_interests gains user_id, so the owner can open a chat with the
-- person. Only the listing's owner receives it.
drop function public.my_listing_interests();

create or replace function public.my_listing_interests()
returns table (
  listing_id text,
  user_id uuid,
  full_name text,
  business_name text,
  phone text,
  created_at timestamptz,
  details jsonb
)
language sql stable security definer set search_path = '' as $$
  select i.listing_id, i.user_id, p.full_name, p.business_name, p.phone, i.created_at, i.details
  from public.listing_interests i
  join public.listings l on l.id = i.listing_id and l.owner_id = auth.uid()
  join public.profiles p on p.id = i.user_id
  order by i.created_at desc
$$;
revoke execute on function public.my_listing_interests() from public, anon;
grant execute on function public.my_listing_interests() to authenticated;

-- Shared by both start functions: at most 20 new chats opened per user per
-- 24 hours. Call it with the advisory lock held.
create or replace function private.check_chat_quota(p_uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  recent integer;
begin
  select count(*) into recent from public.conversations
   where coalesce(opened_by, starter_id) = p_uid
     and created_at > now() - interval '1 day';
  if recent >= 20 then
    raise exception 'Anda sudah memulai 20 percakapan baru dalam 24 jam terakhir. Coba lagi besok.'
      using errcode = '54000';
  end if;
end;
$$;
revoke execute on function private.check_chat_quota(uuid) from public, anon, authenticated;

-- Same as before, except the quota counts chats the caller opened and the
-- new row records opened_by.
create or replace function public.start_conversation(p_listing_id text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  target public.listings%rowtype;
  existing uuid;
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
  perform private.check_chat_quota(uid);

  insert into public.conversations (listing_id, listing_kind, listing_title, starter_id, owner_id, opened_by)
  values (p_listing_id, target.kind, private.listing_title(target.data), uid, target.owner_id, uid)
  on conflict (listing_id, starter_id) do nothing
  returning id into existing;

  if existing is null then
    select id into existing from public.conversations
     where listing_id = p_listing_id and starter_id = uid;
  end if;
  return existing;
end;
$$;

-- Opens (or returns) a chat from a dashboard:
--   p_user_id given: the caller owns p_listing_id and p_user_id pressed
--     "Nyatakan Minat" on it (case A).
--   p_user_id null: p_listing_id is an offer sent to one of the caller's
--     requests; the chat is with the offer's owner (case B).
create or replace function public.start_deal_conversation(p_listing_id text, p_user_id uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  target public.listings%rowtype;
  v_starter uuid;
  v_owner uuid;
  existing uuid;
begin
  if uid is null then
    raise exception 'Silakan masuk terlebih dahulu.' using errcode = '42501';
  end if;

  select * into target from public.listings where id = p_listing_id;
  if not found then
    raise exception 'Listing ini tidak tersedia lagi.' using errcode = 'P0002';
  end if;

  if p_user_id is not null then
    if target.owner_id is distinct from uid
       or not exists (select 1 from public.listing_interests i
                       where i.listing_id = p_listing_id and i.user_id = p_user_id) then
      raise exception 'Chat hanya bisa dibuka dengan orang yang menyatakan minat pada listing Anda.'
        using errcode = '42501';
    end if;
    v_starter := p_user_id;
    v_owner := uid;
  else
    if target.kind <> 'offer'
       or target.status not in ('sent', 'accepted', 'rejected', 'completed')
       or not exists (select 1 from public.listings r
                       where r.id = target.request_id and r.owner_id = uid) then
      raise exception 'Chat hanya bisa dibuka dengan penjual yang mengirim penawaran ke permintaan Anda.'
        using errcode = '42501';
    end if;
    if target.owner_id is null then
      raise exception 'Penawaran ini belum memiliki akun pemilik, jadi belum bisa dihubungi lewat chat.'
        using errcode = 'P0002';
    end if;
    v_starter := uid;
    v_owner := target.owner_id;
  end if;

  if v_starter = v_owner then
    raise exception 'Ini listing Anda sendiri.' using errcode = '22023';
  end if;

  select id into existing from public.conversations
   where listing_id = p_listing_id and starter_id = v_starter;
  if found then
    return existing;
  end if;

  perform pg_advisory_xact_lock(hashtext('chat-start:' || uid::text));
  perform private.check_chat_quota(uid);

  insert into public.conversations (listing_id, listing_kind, listing_title, starter_id, owner_id, opened_by)
  values (p_listing_id, target.kind, private.listing_title(target.data), v_starter, v_owner, uid)
  on conflict (listing_id, starter_id) do nothing
  returning id into existing;

  if existing is null then
    select id into existing from public.conversations
     where listing_id = p_listing_id and starter_id = v_starter;
  end if;
  return existing;
end;
$$;
revoke execute on function public.start_deal_conversation(text, uuid) from public, anon;
grant execute on function public.start_deal_conversation(text, uuid) to authenticated;

-- Same columns as before. A chat with messages is listed for both people;
-- an empty one only for the person who opened it.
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
  where (select auth.uid()) in (c.starter_id, c.owner_id)
    and (c.last_message_at is not null
         or coalesce(c.opened_by, c.starter_id) = (select auth.uid()))
  order by coalesce(c.last_message_at, c.created_at) desc
$$;
