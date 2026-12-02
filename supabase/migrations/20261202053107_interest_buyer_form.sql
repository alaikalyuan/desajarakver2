-- "Nyatakan Minat" on an offer now carries a short buyer form: how much the
-- buyer needs, when, where to deliver, and a note. The seller reads it on
-- their dashboard. Interest on a request keeps working without details.

alter table public.listing_interests
  add column details jsonb not null default '{}'::jsonb;

drop function public.express_interest(text);

-- Records interest (max 10 new listings per user per 24 hours) and returns
-- the listing's contact. Repeat calls on the same listing are free and
-- replace the saved details when new ones are given.
create or replace function public.express_interest(
  p_listing_id text,
  p_details jsonb default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  target public.listings%rowtype;
  recent integer;
  clean jsonb := '{}'::jsonb;
  result jsonb;
begin
  if uid is null then
    raise exception 'Silakan masuk terlebih dahulu.' using errcode = '42501';
  end if;

  select * into target from public.listings where id = p_listing_id;
  if not found or (target.status <> 'published' and target.owner_id is distinct from uid) then
    raise exception 'Listing ini tidak tersedia lagi.' using errcode = 'P0002';
  end if;

  -- Keep only the known fields, as short trimmed text.
  if p_details is not null and jsonb_typeof(p_details) = 'object' then
    select coalesce(jsonb_object_agg(k, left(btrim(p_details ->> k), 500)), '{}'::jsonb)
      into clean
      from unnest(array['buyerName', 'quantity', 'neededDate', 'deliveryLocation', 'note']) as k
     where coalesce(btrim(p_details ->> k), '') <> '';
  end if;

  if target.owner_id is distinct from uid then
    if not exists (select 1 from public.listing_interests
                   where listing_id = p_listing_id and user_id = uid) then
      perform pg_advisory_xact_lock(hashtext('interest:' || uid::text));
      select count(*) into recent from public.listing_interests
        where user_id = uid and created_at > now() - interval '1 day';
      if recent >= 10 then
        raise exception 'Anda sudah menyatakan minat pada 10 listing dalam 24 jam terakhir. Coba lagi besok.'
          using errcode = '54000';
      end if;
      insert into public.listing_interests (listing_id, user_id, details)
        values (p_listing_id, uid, clean);
    elsif clean <> '{}'::jsonb then
      update public.listing_interests set details = clean
       where listing_id = p_listing_id and user_id = uid;
    end if;
  end if;

  select contact into result from public.listing_contacts where listing_id = p_listing_id;
  return coalesce(result, '{}'::jsonb);
end;
$$;
revoke execute on function public.express_interest(text, jsonb) from public, anon;
grant execute on function public.express_interest(text, jsonb) to authenticated;

drop function public.my_listing_interests();

create or replace function public.my_listing_interests()
returns table (
  listing_id text,
  full_name text,
  business_name text,
  phone text,
  created_at timestamptz,
  details jsonb
)
language sql stable security definer set search_path = '' as $$
  select i.listing_id, p.full_name, p.business_name, p.phone, i.created_at, i.details
  from public.listing_interests i
  join public.listings l on l.id = i.listing_id and l.owner_id = auth.uid()
  join public.profiles p on p.id = i.user_id
  order by i.created_at desc
$$;
revoke execute on function public.my_listing_interests() from public, anon;
grant execute on function public.my_listing_interests() to authenticated;
