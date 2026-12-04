-- Email for chat messages left unread.
--
-- Every 5 minutes, pg_cron looks for conversation sides whose oldest unread
-- message is more than 10 minutes old and queues one "new_message" email
-- through the existing outbox (see 20261204143558_email_notifications.sql).
--
--   * One email per unread streak: the dedupe key holds the first unread
--     message, so opening the chat and getting new messages later starts a
--     new streak.
--   * At most one chat email per conversation and recipient per hour.
--   * Messages older than 3 days are ignored, so nobody gets mail about an
--     old conversation they chose not to open.
--   * The unsubscribe setting applies, as for every other email.

alter table private.notification_outbox drop constraint notification_outbox_kind_check;
alter table private.notification_outbox add constraint notification_outbox_kind_check
  check (kind in ('interest_offer', 'interest_request', 'offer_received', 'offer_decided', 'new_message'));

create index if not exists notification_outbox_recipient_kind_idx
  on private.notification_outbox (recipient_id, kind, created_at);

create or replace function private.enqueue_chat_emails() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  queued integer := 0;
begin
  for r in
    with sides as (
      select c.id as conversation_id, c.listing_title,
             c.owner_id as recipient_id, c.starter_id as sender_id, c.owner_read_at as read_at
        from public.conversations c
      union all
      select c.id, c.listing_title, c.starter_id, c.owner_id, c.starter_read_at
        from public.conversations c
    )
    select s.conversation_id, s.listing_title, s.recipient_id, s.sender_id,
           min(m.id) as first_unread_id,
           max(m.id) as last_unread_id,
           count(*)::integer as unread
      from sides s
      join public.messages m
        on m.conversation_id = s.conversation_id
       and m.sender_id = s.sender_id
       and m.created_at > s.read_at
       and m.created_at > now() - interval '3 days'
     group by s.conversation_id, s.listing_title, s.recipient_id, s.sender_id
    having min(m.created_at) <= now() - interval '10 minutes'
  loop
    if exists (
      select 1 from private.notification_outbox o
       where o.recipient_id = r.recipient_id
         and o.kind = 'new_message'
         and o.payload ->> 'conversation_id' = r.conversation_id::text
         and o.created_at > now() - interval '1 hour'
    ) then
      continue;
    end if;

    perform private.enqueue_email(
      'new_message',
      r.recipient_id,
      'chat:' || r.conversation_id || ':' || r.recipient_id || ':' || r.first_unread_id,
      jsonb_build_object(
        'conversation_id', r.conversation_id,
        'listing_title', r.listing_title,
        'sender_name', private.display_name(r.sender_id),
        'unread', r.unread,
        'preview', (select left(m.body, 140) from public.messages m where m.id = r.last_unread_id)
      )
    );
    queued := queued + 1;
  end loop;
  return queued;
exception when others then
  raise warning 'enqueue_chat_emails gagal: %', sqlerrm;
  return queued;
end;
$$;
revoke execute on function private.enqueue_chat_emails() from public, anon, authenticated;

select cron.schedule(
  'chat-unread-emails',
  '*/5 * * * *',
  $$select private.enqueue_chat_emails()$$
);
