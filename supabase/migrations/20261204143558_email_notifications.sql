-- Email notifications for transactions, sent through Resend.
--
--   1. A trigger on a transaction writes one row to private.notification_outbox.
--   2. After the transaction commits, pg_net pokes the "send-email" Edge
--      Function. A pg_cron sweep every 5 minutes does the same, for retries.
--   3. The function claims due rows, looks up the recipient's address here
--      (never in the browser), sends a Resend template, and records the result.
--
-- Events:
--   interest_offer     "Nyatakan Minat" on an offer      -> offer owner
--   interest_request   "Nyatakan Minat" on a request     -> request owner
--   offer_received     an offer is sent to a request     -> request owner
--   offer_decided      an offer is accepted or rejected  -> offer owner
--
-- Setup outside this migration (see docs/notifikasi-email.md): two Vault
-- secrets, email_worker_url and email_worker_secret. Without them nothing is
-- sent and rows simply wait in the outbox.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- Per-user preference and the token used by the unsubscribe link.
create table private.email_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  notify boolean not null default true,
  unsubscribe_token uuid not null unique default gen_random_uuid(),
  updated_at timestamptz not null default now()
);
alter table private.email_settings enable row level security;
revoke all on private.email_settings from public, anon, authenticated;

create table private.notification_outbox (
  id bigint generated always as identity primary key,
  kind text not null
    check (kind in ('interest_offer', 'interest_request', 'offer_received', 'offer_decided')),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  dedupe_key text not null unique,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  resend_id text,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index notification_outbox_due_idx
  on private.notification_outbox (status, next_attempt_at);
alter table private.notification_outbox enable row level security;
revoke all on private.notification_outbox from public, anon, authenticated;

-- Same title the directory shows: variety, product type, or seeded product.
create or replace function private.listing_title(d jsonb) returns text
language sql immutable set search_path = '' as $$
  select coalesce(
    nullif(btrim(d ->> 'variety'), ''),
    nullif(btrim(d ->> 'productType'), ''),
    nullif(btrim(d ->> 'product'), ''),
    nullif(btrim(d #>> '{request,product}'), ''),
    'Komoditas'
  )
$$;

-- Display name of a user: business name first, then full name.
create or replace function private.display_name(uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(btrim(p.business_name), ''), nullif(btrim(p.full_name), ''), 'Pengguna Desa Jarak')
  from public.profiles p where p.id = uid
$$;

-- Queues one email. Never raises: a mail problem must not undo a transaction.
create or replace function private.enqueue_email(
  p_kind text,
  p_recipient uuid,
  p_dedupe_key text,
  p_payload jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_recipient is null then
    return;
  end if;

  insert into private.email_settings (user_id) values (p_recipient)
    on conflict (user_id) do nothing;

  if not (select s.notify from private.email_settings s where s.user_id = p_recipient) then
    return;
  end if;

  insert into private.notification_outbox (kind, recipient_id, dedupe_key, payload)
    values (p_kind, p_recipient, p_dedupe_key, coalesce(p_payload, '{}'::jsonb))
    on conflict (dedupe_key) do nothing;
exception when others then
  raise warning 'enqueue_email(%) gagal: %', p_kind, sqlerrm;
end;
$$;

-- Asks the Edge Function to drain the outbox, if any row is due and the
-- Vault secrets exist. pg_net sends the request only after commit.
create or replace function private.kick_email_worker() returns void
language plpgsql security definer set search_path = '' as $$
declare
  worker_url text;
  worker_secret text;
begin
  if not exists (
    select 1 from private.notification_outbox
     where (status = 'pending' and next_attempt_at <= now())
        or (status = 'sending' and locked_at < now() - interval '10 minutes')
  ) then
    return;
  end if;

  select decrypted_secret into worker_url
    from vault.decrypted_secrets where name = 'email_worker_url';
  select decrypted_secret into worker_secret
    from vault.decrypted_secrets where name = 'email_worker_secret';
  if worker_url is null or worker_secret is null then
    return;
  end if;

  perform net.http_post(
    url := worker_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-worker-secret', worker_secret
    ),
    timeout_milliseconds := 10000
  );
exception when others then
  raise warning 'kick_email_worker gagal: %', sqlerrm;
end;
$$;

create or replace function private.after_outbox_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.kick_email_worker();
  return null;
end;
$$;

create trigger notification_outbox_kick
  after insert on private.notification_outbox
  for each statement execute function private.after_outbox_insert();

-- "Nyatakan Minat". Only the first interest per listing and user sends an
-- email; updating the buyer form later does not.
create or replace function private.notify_interest() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  target public.listings%rowtype;
begin
  select * into target from public.listings where id = new.listing_id;
  if not found or target.owner_id is null or target.owner_id = new.user_id then
    return new;
  end if;

  perform private.enqueue_email(
    case when target.kind = 'offer' then 'interest_offer' else 'interest_request' end,
    target.owner_id,
    'interest:' || new.listing_id || ':' || new.user_id::text,
    jsonb_build_object(
      'listing_title', private.listing_title(target.data),
      'interested_name', coalesce(
        nullif(btrim(new.details ->> 'buyerName'), ''),
        private.display_name(new.user_id)
      ),
      'details', new.details
    )
  );
  return new;
exception when others then
  raise warning 'notify_interest gagal: %', sqlerrm;
  return new;
end;
$$;

create trigger listing_interests_notify
  after insert on public.listing_interests
  for each row execute function private.notify_interest();

-- Offer sent to a request, and the buyer's decision on it.
create or replace function private.notify_offer_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  request public.listings%rowtype;
begin
  if new.kind <> 'offer' or new.request_id is null then
    return new;
  end if;

  select * into request from public.listings where id = new.request_id;
  if not found or request.owner_id is null then
    return new;
  end if;

  if new.status = 'sent'
     and (tg_op = 'INSERT' or old.status is distinct from 'sent') then
    perform private.enqueue_email(
      'offer_received',
      request.owner_id,
      'offer_received:' || new.id,
      jsonb_build_object(
        'offer_title', private.listing_title(new.data),
        'request_title', private.listing_title(request.data),
        'seller_name', coalesce(
          nullif(btrim(new.data ->> 'ownerName'), ''),
          private.display_name(new.owner_id)
        )
      )
    );
  elsif tg_op = 'UPDATE'
        and old.status = 'sent'
        and new.status in ('accepted', 'rejected') then
    perform private.enqueue_email(
      'offer_decided',
      new.owner_id,
      'offer_decided:' || new.id,
      jsonb_build_object(
        'decision', new.status,
        'offer_title', private.listing_title(new.data),
        'request_title', private.listing_title(request.data),
        'buyer_name', coalesce(
          nullif(btrim(request.data ->> 'ownerName'), ''),
          private.display_name(request.owner_id)
        )
      )
    );
  end if;
  return new;
exception when others then
  raise warning 'notify_offer_status gagal: %', sqlerrm;
  return new;
end;
$$;

create trigger listings_notify_offer_status
  after insert or update of status on public.listings
  for each row execute function private.notify_offer_status();

revoke execute on function private.listing_title(jsonb) from public, anon, authenticated;
revoke execute on function private.display_name(uuid) from public, anon, authenticated;
revoke execute on function private.enqueue_email(text, uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function private.kick_email_worker() from public, anon, authenticated;
revoke execute on function private.after_outbox_insert() from public, anon, authenticated;
revoke execute on function private.notify_interest() from public, anon, authenticated;
revoke execute on function private.notify_offer_status() from public, anon, authenticated;

-- Worker RPCs, callable only with the secret key (service_role).

-- Claims up to p_limit due rows. A row stuck in "sending" for 10 minutes
-- (a crashed run) is claimed again.
create or replace function public.claim_email_notifications(p_limit integer default 20)
returns table (
  id bigint,
  kind text,
  payload jsonb,
  attempts integer,
  email text,
  recipient_name text,
  notify boolean,
  unsubscribe_token uuid
)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with picked as (
    select o.id
      from private.notification_outbox o
     where (o.status = 'pending' and o.next_attempt_at <= now())
        or (o.status = 'sending' and o.locked_at < now() - interval '10 minutes')
     order by o.id
     limit greatest(1, least(coalesce(p_limit, 20), 50))
     for update skip locked
  ), claimed as (
    update private.notification_outbox o
       set status = 'sending', locked_at = now(), attempts = o.attempts + 1
      from picked
     where o.id = picked.id
    returning o.id, o.kind, o.payload, o.attempts, o.recipient_id
  )
  select c.id, c.kind, c.payload, c.attempts,
         u.email::text,
         coalesce(nullif(btrim(p.full_name), ''), 'Bapak/Ibu'),
         coalesce(s.notify, true) and u.email is not null and u.email_confirmed_at is not null,
         s.unsubscribe_token
    from claimed c
    join auth.users u on u.id = c.recipient_id
    left join public.profiles p on p.id = c.recipient_id
    left join private.email_settings s on s.user_id = c.recipient_id;
end;
$$;

-- Records the result of one send. "retry" backs off 2, 4, 8, 16 minutes and
-- gives up after 5 attempts.
create or replace function public.finish_email_notification(
  p_id bigint,
  p_outcome text,
  p_resend_id text default null,
  p_error text default null
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_outcome not in ('sent', 'retry', 'failed', 'skipped') then
    raise exception 'Hasil tidak valid: %', p_outcome using errcode = '22023';
  end if;

  update private.notification_outbox o
     set status = case
           when p_outcome = 'retry' and o.attempts >= 5 then 'failed'
           when p_outcome = 'retry' then 'pending'
           else p_outcome
         end,
         next_attempt_at = case
           when p_outcome = 'retry' then now() + make_interval(mins => power(2, o.attempts)::integer)
           else o.next_attempt_at
         end,
         locked_at = null,
         resend_id = coalesce(p_resend_id, o.resend_id),
         last_error = left(p_error, 1000),
         sent_at = case when p_outcome = 'sent' then now() else o.sent_at end
   where o.id = p_id and o.status = 'sending';
end;
$$;

revoke execute on function public.claim_email_notifications(integer) from public, anon, authenticated;
revoke execute on function public.finish_email_notification(bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.claim_email_notifications(integer) to service_role;
grant execute on function public.finish_email_notification(bigint, text, text, text) to service_role;

-- Preferences for users.

-- The unsubscribe link in every email; works without signing in.
create or replace function public.unsubscribe_email(p_token uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update private.email_settings
     set notify = false, updated_at = now()
   where unsubscribe_token = p_token;
  return found;
end;
$$;

create or replace function public.my_email_notifications() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select s.notify from private.email_settings s where s.user_id = auth.uid()),
    true
  )
$$;

create or replace function public.set_email_notifications(p_enabled boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Silakan masuk terlebih dahulu.' using errcode = '42501';
  end if;
  insert into private.email_settings (user_id, notify) values (auth.uid(), p_enabled)
    on conflict (user_id) do update set notify = excluded.notify, updated_at = now();
  return p_enabled;
end;
$$;

revoke execute on function public.unsubscribe_email(uuid) from public;
revoke execute on function public.my_email_notifications() from public, anon;
revoke execute on function public.set_email_notifications(boolean) from public, anon;
grant execute on function public.unsubscribe_email(uuid) to anon, authenticated;
grant execute on function public.my_email_notifications() to authenticated;
grant execute on function public.set_email_notifications(boolean) to authenticated;

-- Retry sweep. Cheap when the outbox is empty: kick_email_worker returns
-- before making any request.
select cron.schedule(
  'email-outbox-sweep',
  '*/5 * * * *',
  $$select private.kick_email_worker()$$
);
