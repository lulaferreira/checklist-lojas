-- =====================================================================
--  Atualização 08 — E-mails automáticos do módulo de pagamentos
--  Quando o status de um compromisso muda, o banco chama a Edge Function
--  "notificar-pagamentos", que envia o e-mail pela conta Microsoft 365
--  facilities@portalnova.com.br. Não altera dados existentes.
--  Pode ser executado mais de uma vez.
-- =====================================================================
create extension if not exists pg_net with schema extensions;

-- Configurações internas (ninguém do site consegue ler: RLS ligado e sem políticas)
create table if not exists public.config_privada (
  chave text primary key,
  valor text not null
);
alter table public.config_privada enable row level security;
revoke all on public.config_privada from anon, authenticated;
insert into public.config_privada (chave, valor)
  values ('notificar_pagamentos_segredo', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
  on conflict (chave) do nothing;

create or replace function public.pg_notificar_email()
returns trigger language plpgsql security definer set search_path = public as $$
declare ev text; seg text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  ev := case new.status when 'aguardando' then 'enviado' when 'aprovado' then 'aprovado'
                        when 'devolvido' then 'devolvido' when 'reprovado' then 'reprovado' end;
  if ev is null then return new; end if;
  -- "aprovado" só quando vem da aprovação (não quando uma parcela paga é desmarcada)
  if ev in ('aprovado','devolvido','reprovado') and (tg_op = 'INSERT' or old.status <> 'aguardando') then return new; end if;
  select valor into seg from public.config_privada where chave = 'notificar_pagamentos_segredo';
  perform net.http_post(
    url := 'https://faabliorzfeaqhqlnogo.supabase.co/functions/v1/notificar-pagamentos',
    body := jsonb_build_object('id', new.id, 'evento', ev),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', seg),
    timeout_milliseconds := 60000);
  return new;
exception when others then
  raise warning 'notificar-pagamentos: %', sqlerrm;  -- nunca impede o lançamento/aprovação
  return new;
end $$;
revoke all on function public.pg_notificar_email() from public, anon, authenticated;

drop trigger if exists compromissos_email on public.compromissos;
create trigger compromissos_email
  after insert or update of status on public.compromissos
  for each row execute function public.pg_notificar_email();
