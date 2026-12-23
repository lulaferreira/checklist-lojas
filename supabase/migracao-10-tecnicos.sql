-- =====================================================================
--  Atualização 10 — Técnicos e ordens de serviço do plano de ação
--  Cada técnico tem um link pessoal (token) + PIN (4 últimos dígitos do celular).
--  O técnico NÃO tem login: o painel dele (tecnico.html) fala só com a
--  Edge Function "tecnico", que valida token + PIN e usa a chave de serviço.
--  Administradores (tabela admins) cadastram técnicos, direcionam itens,
--  conferem e aprovam. Pode ser executado mais de uma vez.
-- =====================================================================
create table if not exists public.tecnicos (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  celular text not null,
  regiao text,
  ativo boolean not null default true,
  token text not null unique default encode(extensions.gen_random_bytes(24), 'hex'),
  pin_falhas integer not null default 0,
  bloqueado_ate timestamptz,
  criado_em timestamptz not null default now()
);
alter table public.tecnicos enable row level security;
drop policy if exists tec_admin on public.tecnicos;
create policy tec_admin on public.tecnicos for all to authenticated using (public.is_admin()) with check (public.is_admin());

create table if not exists public.os_tecnico (
  id uuid primary key default gen_random_uuid(),
  checklist_id uuid not null references public.checklists(id) on delete cascade,
  item text not null,
  loja text not null,
  item_texto text not null,
  obs_vistoria text,
  urgencia text,
  fotos_vistoria text[] not null default '{}',
  tecnico_id uuid not null references public.tecnicos(id),
  orientacao text,
  prazo date,
  status text not null default 'enviado' check (status in ('enviado','visualizado','problema','conferencia','devolvido','aprovado','cancelado')),
  novo boolean not null default true,
  enviado_em timestamptz not null default now(),
  enviado_por text default coalesce(auth.jwt()->>'email',''),
  visualizado_em timestamptz,
  problema_tipo text,
  problema_texto text,
  problema_em timestamptz,
  concluido_em timestamptz,
  valor_informado numeric(14,2) check (valor_informado is null or valor_informado >= 0),
  observacao text,
  fotos text[] not null default '{}',
  motivo_devolucao text,
  decidido_em timestamptz,
  decidido_por text,
  valor_aprovado numeric(14,2)
);
create unique index if not exists os_tecnico_ativa on public.os_tecnico(checklist_id, item) where status not in ('aprovado','cancelado');
create index if not exists os_tecnico_tec on public.os_tecnico(tecnico_id, status);
alter table public.os_tecnico enable row level security;
drop policy if exists os_admin on public.os_tecnico;
create policy os_admin on public.os_tecnico for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Fotos do serviço enviadas pelos técnicos (upload por URL assinada gerada na Edge Function)
insert into storage.buckets (id, name, public) values ('servicos','servicos', false) on conflict (id) do nothing;
drop policy if exists servicos_admin_sel on storage.objects;
create policy servicos_admin_sel on storage.objects for select to authenticated using (bucket_id = 'servicos' and public.is_admin());

-- Técnicos da equipe (sem senha: acesso por link pessoal + PIN)
insert into public.tecnicos (nome, celular, regiao)
select v.nome, v.celular, v.regiao from (values
  ('Adriano Oliveira','11958819250','SP'), ('Mauricio Gaspar','11991718498','SP'), ('Cleyton Rocha','81996297486','PE'),
  ('Wellington Lopes','81988221178','PE'), ('Henrique Almeida','81984658841','PE'), ('Fernando Almeida','81996521733','PE'),
  ('Samuel Santos','81992650569','PE'), ('Julio Btuar','81965455409','PE'), ('Thiago Ribeiro','81996189892','PE'),
  ('Anderson Lima','81996791998','PE'), ('Ronaldo Serralheiro','81999346730','PE'), ('Alex Leite','81987225078','PE'),
  ('Ricardo Soares','81995995536','PE'), ('Lucas Lima','81984277109','PE')
) as v(nome, celular, regiao)
where not exists (select 1 from public.tecnicos t where t.nome = v.nome);
