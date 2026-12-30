begin;

-- A payment whose sale was taken back is settled once.
--
-- What a buyer paid for a sale that is no more counts nowhere until the owner says what it
-- is: an income all the same, for the sale the animal has now, or nothing, as the money was
-- given back (0025). That is written as a new row, for what a row was paid for never
-- changes. Two phones of the owner could each say it without a connection, and both of
-- their rows stood: one payment of 20,000 was 40,000.
--
-- From here on the answer names the payment it takes the place of, and every phone works
-- out the same id for it: two people who say the same have written one row, and two who say
-- something else are asked. The payment goes in the moment the answer is written, never
-- before and never after. That the money was given back is an answer as well: a row that is
-- deleted from its first day on.

alter table public.finance_entries
  add constraint finance_entries_id_farm_key unique (id, farm_id),
  add column replaces_id uuid,
  add constraint finance_entries_replaces_fkey
    foreign key (replaces_id, farm_id) references public.finance_entries (id, farm_id) on delete cascade,
  add constraint finance_entries_replaces_check check (replaces_id is null or (replaces_id <> id and kind = 'income'));
-- One answer for a payment, whatever becomes of it: its own row is corrected after that.
create unique index finance_entries_replaces_key on public.finance_entries (replaces_id) where replaces_id is not null;
-- An app of before this says nothing of it. Nothing said is not the same as "none": what it
-- then writes is looked at below. No row that is here changes.
alter table public.finance_entries alter column replaces_id set default '00000000-0000-0000-0000-000000000000';

-- Whether these are the terms of the sale that an animal has now (see 0025, private.money_owed).
create function private.are_standing_terms(terms uuid, for_farm uuid, for_sheep uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.sheep s join public.sheep_prices p on p.sheep_id = s.id and p.farm_id = s.farm_id
    where s.id = for_sheep and s.farm_id = for_farm and s.deleted_at is null and s.status = 'sold'
      and p.deleted_at is null and p.sale_price is not null and p.sale_id = s.sale_id
      and (p.sale_terms::jsonb ->> 'sale')::uuid = s.sale_id and (p.sale_terms::jsonb ->> 'id')::uuid = terms)
$$;

create function private.settle_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  nothing_said constant uuid := '00000000-0000-0000-0000-000000000000';
  is_new constant boolean := tg_op = 'INSERT';
  payment public.finance_entries;
begin
  -- Anybody but the owner of the farm is refused by the rules of the table: they learn nothing here.
  if auth.uid() is not null and not private.is_farm_owner(new.farm_id) then
    new.replaces_id := case when is_new then nullif(new.replaces_id, nothing_said) else old.replaces_id end;
    return new;
  end if;

  if not is_new then
    -- What it takes the place of is said once.
    new.replaces_id := old.replaces_id;
    -- Someone who corrects a payment that was settled in the meantime does not bring it back
    -- beside its answer, nor against the answer that the money was given back.
    if old.deleted_at is not null and new.deleted_at is null and exists (select 1 from public.finance_entries a where a.replaces_id = new.id) then
      raise exception 'the payment was settled' using errcode = '23514';
    end if;
  elsif new.replaces_id = nothing_said then
    new.replaces_id := null;
    if new.kind = 'income' and new.sheep_id is not null and new.deleted_at is null
        and num_nonnulls(new.health_record_id, new.upkeep_record_id, new.upkeep_item_id) = 0 then
      -- An app of before this settles a payment in two steps: it takes the payment back, and
      -- writes an income with the same animal, amount, day and notes. Such a row is the
      -- answer to that payment. When the payment has one already, this would count it twice.
      select p.* into payment from public.finance_entries p
      where p.farm_id = new.farm_id and p.sheep_id = new.sheep_id and p.sale_terms_id is not null and p.deleted_at is not null
        and p.sale_terms_id is distinct from new.sale_terms_id and p.id <> new.id
        and p.amount = new.amount and p.entered_on = new.entered_on and p.notes is not distinct from new.notes
      order by exists (select 1 from public.finance_entries a where a.replaces_id = p.id and a.id <> new.id), p.deleted_at desc limit 1
      for update;
      if found then
        if exists (select 1 from public.finance_entries a where a.replaces_id = payment.id and a.id <> new.id) then
          raise exception 'the payment was settled' using errcode = '23514';
        end if;
        new.replaces_id := payment.id;
      end if;
    end if;
    return new;
  end if;

  if new.replaces_id is null then
    return new;
  end if;
  if is_new or new.deleted_at is distinct from old.deleted_at then
    -- Whoever comes second waits here for the first one.
    select * into payment from public.finance_entries p where p.id = new.replaces_id and p.farm_id = new.farm_id for update;
    if not found or payment.sale_terms_id is null then
      raise exception 'unknown payment' using errcode = '23503';
    end if;
    -- Sent twice, or said on another phone of the owner as well: nothing is written, and the phone reads what is there.
    if is_new and exists (select 1 from public.finance_entries a where a.id = new.id) then
      return new;
    end if;
    if payment.deleted_at is not null then
      if is_new then
        raise exception 'the payment was settled' using errcode = '23514';
      end if;
    else
      -- The phone had not read the sale yet, or the farm did not take back what it took back.
      perform 1 from public.sheep s where s.id = payment.sheep_id and s.farm_id = payment.farm_id for share;
      if private.are_standing_terms(payment.sale_terms_id, payment.farm_id, payment.sheep_id) then
        raise exception 'the sale of the payment stands' using errcode = '23514';
      end if;
      if new.amount <> payment.amount or new.entered_on is distinct from payment.entered_on or new.sheep_id is distinct from payment.sheep_id then
        raise exception 'the payment was corrected since' using errcode = '23514';
      end if;
      update public.finance_entries p set deleted_at = now() where p.id = payment.id;
    end if;
  end if;
  if new.sale_terms_id is not null and new.deleted_at is null
      and (is_new or old.deleted_at is not null or new.sale_terms_id is distinct from old.sale_terms_id)
      and not private.are_standing_terms(new.sale_terms_id, new.farm_id, new.sheep_id) then
    raise exception 'the payment is for no sale that stands' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function private.are_standing_terms(uuid, uuid, uuid), private.settle_payment() from public, anon, authenticated, service_role;
create trigger settle_payment before insert or update on public.finance_entries
  for each row execute function private.settle_payment();

commit;
