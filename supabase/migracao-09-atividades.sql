-- =====================================================================
--  Atualização 09 — Gestão de atividades (exclusivo Luiz e Willian)
--  Tabelas: atv_membros, atividades, atividade_eventos; bucket "atividades".
--  Regras: só membros veem/editam; só o gestor conclui, cancela e exclui.
--  E-mails: tarefa nova para o responsável e pedido de validação para o gestor
--  (Edge Function "notificar-atividades", conta facilities@).
--  Pode ser executado mais de uma vez.
-- =====================================================================
create table if not exists public.atv_membros (
  email text primary key,
  nome  text not null,
  papel text not null check (papel in ('gestor','membro'))
);
insert into public.atv_membros (email, nome, papel) values
  ('luiz.ferreira@portalnova.com.br','Luiz Ferreira','gestor'),
  ('willian.rocha@portalnova.com.br','Willian Rocha','membro')
on conflict (email) do nothing;
alter table public.atv_membros enable row level security;

create or replace function public.atv_papel() returns text
language sql stable security definer set search_path = public as $$
  select papel from public.atv_membros where lower(email) = lower(coalesce(auth.jwt()->>'email',''));
$$;
grant execute on function public.atv_papel() to authenticated;

drop policy if exists atv_membros_ver on public.atv_membros;
create policy atv_membros_ver on public.atv_membros for select to authenticated using (public.atv_papel() is not null);

create table if not exists public.atividades (
  id uuid primary key default gen_random_uuid(),
  numero integer generated always as identity unique,
  responsavel text not null references public.atv_membros(email),
  tipo text not null,
  titulo text not null check (length(trim(titulo)) >= 3),
  descricao text,
  loja text,
  prioridade text not null default 'media' check (prioridade in ('alta','media','baixa')),
  status text not null default 'a_fazer' check (status in ('a_fazer','em_andamento','aguardando_terceiro','aguardando_validacao','concluida','cancelada')),
  prazo date,
  concluida_em date,
  subtarefas jsonb not null default '[]'::jsonb,
  criado_por text not null default coalesce(auth.jwt()->>'email',''),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create table if not exists public.atividade_eventos (
  id bigint generated always as identity primary key,
  atividade_id uuid not null references public.atividades(id) on delete cascade,
  por text not null default coalesce(auth.jwt()->>'email',''),
  tipo text not null default 'nota' check (tipo in ('nota','sistema')),
  texto text,
  anexos text[] not null default '{}',
  em timestamptz not null default now()
);
create index if not exists atividade_eventos_atv on public.atividade_eventos(atividade_id, em desc);
alter table public.atividades enable row level security;
alter table public.atividade_eventos enable row level security;

drop policy if exists atv_sel on public.atividades;
drop policy if exists atv_ins on public.atividades;
drop policy if exists atv_upd on public.atividades;
drop policy if exists atv_del on public.atividades;
create policy atv_sel on public.atividades for select to authenticated using (public.atv_papel() is not null);
create policy atv_ins on public.atividades for insert to authenticated with check (public.atv_papel() is not null);
create policy atv_upd on public.atividades for update to authenticated using (public.atv_papel() is not null) with check (public.atv_papel() is not null);
create policy atv_del on public.atividades for delete to authenticated using (public.atv_papel() = 'gestor');

drop policy if exists atve_sel on public.atividade_eventos;
drop policy if exists atve_ins on public.atividade_eventos;
create policy atve_sel on public.atividade_eventos for select to authenticated using (public.atv_papel() is not null);
create policy atve_ins on public.atividade_eventos for insert to authenticated with check (public.atv_papel() is not null and tipo = 'nota');

-- Regras de negócio
create or replace function public.atv_antes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.criado_por := coalesce(auth.jwt()->>'email', new.criado_por);
    if new.status in ('concluida','cancelada') and coalesce(public.atv_papel(),'') <> 'gestor' then raise exception 'SO_GESTOR_CONCLUI'; end if;
  else
    new.numero := old.numero; new.criado_por := old.criado_por; new.criado_em := old.criado_em;
    if new.status is distinct from old.status and (new.status in ('concluida','cancelada') or old.status in ('concluida','cancelada'))
       and coalesce(public.atv_papel(),'') <> 'gestor' then
      raise exception 'SO_GESTOR_CONCLUI';
    end if;
  end if;
  new.concluida_em := case when new.status = 'concluida' then coalesce(case when tg_op='UPDATE' then old.concluida_em end, current_date) else null end;
  new.atualizado_em := now();
  return new;
end $$;
drop trigger if exists atividades_antes on public.atividades;
create trigger atividades_antes before insert or update on public.atividades for each row execute function public.atv_antes();

create or replace function public.atv_nome(e text) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select split_part(nome,' ',1) from public.atv_membros where lower(email)=lower(e)), split_part(e,'@',1));
$$;

-- Histórico automático + e-mails
insert into public.config_privada (chave, valor)
  values ('notificar_atividades_segredo', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
  on conflict (chave) do nothing;

create or replace function public.atv_depois() returns trigger
language plpgsql security definer set search_path = public as $$
declare quem text := coalesce(auth.jwt()->>'email', 'sistema'); seg text; ev text;
  rot jsonb := '{"a_fazer":"A fazer","em_andamento":"Em andamento","aguardando_terceiro":"Aguardando terceiro","aguardando_validacao":"Aguardando validação","concluida":"Concluída","cancelada":"Cancelada"}';
begin
  if tg_op = 'INSERT' then
    insert into atividade_eventos (atividade_id, por, tipo, texto) values (new.id, quem, 'sistema', 'criou a atividade' || case when new.responsavel <> quem then ' para ' || atv_nome(new.responsavel) else '' end);
    if new.responsavel <> quem then ev := 'nova'; end if;
  else
    if new.status is distinct from old.status then
      insert into atividade_eventos (atividade_id, por, tipo, texto) values (new.id, quem, 'sistema', 'mudou o status para ' || (rot->>new.status));
      if new.status = 'aguardando_validacao' then ev := 'validacao'; end if;
      if new.status in ('concluida','em_andamento') and old.status = 'aguardando_validacao' and new.responsavel <> quem then ev := case when new.status='concluida' then 'validada' else 'retornada' end; end if;
    end if;
    if new.responsavel is distinct from old.responsavel then
      insert into atividade_eventos (atividade_id, por, tipo, texto) values (new.id, quem, 'sistema', 'passou a atividade para ' || atv_nome(new.responsavel));
      if new.responsavel <> quem then ev := 'nova'; end if;
    end if;
    if new.prazo is distinct from old.prazo then
      insert into atividade_eventos (atividade_id, por, tipo, texto) values (new.id, quem, 'sistema', 'alterou o prazo para ' || coalesce(to_char(new.prazo,'DD/MM/YYYY'),'sem prazo'));
    end if;
  end if;
  if ev is not null then
    begin
      select valor into seg from config_privada where chave = 'notificar_atividades_segredo';
      perform net.http_post(url := 'https://faabliorzfeaqhqlnogo.supabase.co/functions/v1/notificar-atividades',
        body := jsonb_build_object('id', new.id, 'evento', ev, 'por', quem),
        headers := jsonb_build_object('Content-Type','application/json','x-webhook-secret', seg), timeout_milliseconds := 30000);
    exception when others then raise warning 'notificar-atividades: %', sqlerrm;
    end;
  end if;
  return new;
end $$;
revoke all on function public.atv_depois() from public, anon, authenticated;
drop trigger if exists atividades_depois on public.atividades;
create trigger atividades_depois after insert or update on public.atividades for each row execute function public.atv_depois();

create or replace function public.atve_antes() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.jwt() is not null and auth.jwt()->>'email' is not null then new.por := auth.jwt()->>'email'; end if;
  new.em := now(); return new;
end $$;
drop trigger if exists atividade_eventos_antes on public.atividade_eventos;
create trigger atividade_eventos_antes before insert on public.atividade_eventos for each row execute function public.atve_antes();

-- Fotos e arquivos
insert into storage.buckets (id, name, public) values ('atividades','atividades', false) on conflict (id) do nothing;
drop policy if exists atv_arq_sel on storage.objects;
drop policy if exists atv_arq_ins on storage.objects;
create policy atv_arq_sel on storage.objects for select to authenticated using (bucket_id = 'atividades' and public.atv_papel() is not null);
create policy atv_arq_ins on storage.objects for insert to authenticated with check (bucket_id = 'atividades' and public.atv_papel() is not null);
