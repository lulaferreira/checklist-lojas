-- =====================================================================
--  Atualização 07 — Aprovação de pagamentos
--  Perfis (administrador, lançador, aprovadora), cadastros (centros de custo,
--  contas contábeis, fornecedores), compromissos com rateio e parcelas,
--  esteira de aprovação, histórico e orçamento.
--  Como usar: Supabase > SQL Editor > New query > cole tudo > Run.
--  Pode ser executado mais de uma vez. Não apaga dados.
--  Os centros de custo e contas contábeis são carregados pelo arquivo
--  migracao-07b-plano-de-contas.sql (rode depois deste).
-- =====================================================================

-- ---------- Perfis de acesso ----------
create table if not exists public.pg_perfis (
  email  text primary key,
  nome   text,
  papel  text not null check (papel in ('admin','lancador','aprovador'))
);
insert into public.pg_perfis (email, nome, papel) values
  ('luiz.ferreira@portalnova.com.br',  'Luiz Ferreira',  'admin'),
  ('willian.rocha@portalnova.com.br',  'Willian Rocha',  'lancador'),
  ('mariana@portalnova.com.br',        'Mariana',        'aprovador')
on conflict (email) do update set papel = excluded.papel, nome = excluded.nome;

create or replace function public.pg_papel()
returns text language sql stable security definer set search_path = public as $$
  select papel from public.pg_perfis where lower(email) = lower(coalesce(auth.jwt() ->> 'email',''));
$$;
revoke all on function public.pg_papel() from public;
grant execute on function public.pg_papel() to authenticated;

-- ---------- Cadastros ----------
create table if not exists public.centros_custo (
  codigo     text primary key,
  descricao  text not null,
  observacao text,
  analitico  boolean not null default true,   -- só os de último nível aparecem no lançamento
  ativo      boolean not null default true
);
create table if not exists public.contas_contabeis (
  codigo     text primary key,
  descricao  text not null,
  observacao text,
  analitico  boolean not null default true,
  ativo      boolean not null default true
);
create table if not exists public.fornecedores (
  id            uuid primary key default gen_random_uuid(),
  criado_em     timestamptz not null default now(),
  criado_por    text,
  nome          text not null check (char_length(nome) between 2 and 200),
  tipo          text check (tipo in ('PF','PJ')),
  documento     text unique,                      -- CPF/CNPJ (com pontuação)
  endereco      text,
  banco         text,
  agencia       text,
  conta         text,
  tipo_conta    text,
  pix           text,
  documento_path text,                            -- cartão CNPJ / RG
  ativo         boolean not null default true
);

-- ---------- Compromissos ----------
create sequence if not exists public.compromissos_numero_seq;
create table if not exists public.compromissos (
  id              uuid primary key default gen_random_uuid(),
  numero          bigint not null default nextval('public.compromissos_numero_seq') unique,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  data_lancamento date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  lancado_por     uuid not null,
  lancado_por_email text not null,
  fornecedor_id   uuid not null references public.fornecedores(id),
  descricao       text not null check (char_length(descricao) between 3 and 2000),
  numero_nf       text,
  valor_total     numeric(14,2) not null check (valor_total > 0),
  forma_pagamento text check (forma_pagamento in ('PIX','Boleto','Transferência','Outro')),
  status          text not null default 'rascunho'
                  check (status in ('rascunho','aguardando','aprovado','reprovado','devolvido','pago')),
  motivo          text,                      -- motivo da reprovação / devolução
  decidido_por    text,
  decidido_em     timestamptz,
  enviado_em      timestamptz,
  nf_path         text,
  boleto_path     text,
  fotos_antes     text[] not null default '{}',
  fotos_depois    text[] not null default '{}'
);
create index if not exists compromissos_status_idx on public.compromissos (status);
create index if not exists compromissos_lancador_idx on public.compromissos (lancado_por);

create table if not exists public.compromisso_rateio (
  id             bigint generated always as identity primary key,
  compromisso_id uuid not null references public.compromissos(id) on delete cascade,
  centro_custo   text not null references public.centros_custo(codigo) on update cascade,
  conta_contabil text not null references public.contas_contabeis(codigo) on update cascade,
  valor          numeric(14,2) not null check (valor > 0)
);
create index if not exists rateio_comp_idx on public.compromisso_rateio (compromisso_id);

create table if not exists public.compromisso_parcelas (
  id               bigint generated always as identity primary key,
  compromisso_id   uuid not null references public.compromissos(id) on delete cascade,
  numero           integer not null,
  vencimento       date not null,
  valor            numeric(14,2) not null check (valor > 0),
  pago             boolean not null default false,
  pago_em          date,
  comprovante_path text
);
create index if not exists parcelas_comp_idx on public.compromisso_parcelas (compromisso_id);
create index if not exists parcelas_venc_idx on public.compromisso_parcelas (vencimento);

create table if not exists public.compromisso_historico (
  id             bigint generated always as identity primary key,
  compromisso_id uuid not null references public.compromissos(id) on delete cascade,
  em             timestamptz not null default now(),
  por            text,
  acao           text not null,
  detalhe        text
);
create index if not exists historico_comp_idx on public.compromisso_historico (compromisso_id, em);

-- ---------- Orçamento (conta contábil x mês; centro de custo opcional) ----------
create table if not exists public.orcamentos (
  id             bigint generated always as identity primary key,
  ano            integer not null check (ano between 2020 and 2100),
  mes            integer not null check (mes between 1 and 12),
  conta_contabil text not null references public.contas_contabeis(codigo) on update cascade,
  centro_custo   text references public.centros_custo(codigo) on update cascade,
  valor          numeric(14,2) not null default 0 check (valor >= 0)
);
create unique index if not exists orcamentos_uni on public.orcamentos (ano, mes, conta_contabil, coalesce(centro_custo,''));

-- =====================================================================
--  Segurança: leitura por perfil; gravação de compromissos só pelas funções abaixo
-- =====================================================================
alter table public.pg_perfis              enable row level security;
alter table public.centros_custo          enable row level security;
alter table public.contas_contabeis       enable row level security;
alter table public.fornecedores           enable row level security;
alter table public.compromissos           enable row level security;
alter table public.compromisso_rateio     enable row level security;
alter table public.compromisso_parcelas   enable row level security;
alter table public.compromisso_historico  enable row level security;
alter table public.orcamentos             enable row level security;

-- quem pode ver um compromisso
create or replace function public.pg_pode_ver(c public.compromissos)
returns boolean language sql stable security definer set search_path = public as $$
  select case public.pg_papel()
    when 'admin'     then true
    when 'aprovador' then c.status <> 'rascunho'
    when 'lancador'  then c.lancado_por = auth.uid()
    else false end;
$$;
grant execute on function public.pg_pode_ver(public.compromissos) to authenticated;

do $$
declare t text;
begin
  -- limpa políticas antigas destas tabelas
  for t in select unnest(array['pg_perfis','centros_custo','contas_contabeis','fornecedores','compromissos','compromisso_rateio','compromisso_parcelas','compromisso_historico','orcamentos']) loop
    execute format('drop policy if exists "%1$s: leitura" on public.%1$I', t);
    execute format('drop policy if exists "%1$s: admin grava" on public.%1$I', t);
  end loop;
end $$;

create policy "pg_perfis: leitura" on public.pg_perfis for select to authenticated
  using (lower(email) = lower(coalesce(auth.jwt() ->> 'email','')) or public.pg_papel() = 'admin');

create policy "centros_custo: leitura" on public.centros_custo for select to authenticated using (public.pg_papel() is not null);
create policy "centros_custo: admin grava" on public.centros_custo for all to authenticated using (public.pg_papel() = 'admin') with check (public.pg_papel() = 'admin');
create policy "contas_contabeis: leitura" on public.contas_contabeis for select to authenticated using (public.pg_papel() is not null);
create policy "contas_contabeis: admin grava" on public.contas_contabeis for all to authenticated using (public.pg_papel() = 'admin') with check (public.pg_papel() = 'admin');

create policy "fornecedores: leitura" on public.fornecedores for select to authenticated using (public.pg_papel() is not null);
create policy "fornecedores: admin grava" on public.fornecedores for all to authenticated using (public.pg_papel() = 'admin') with check (public.pg_papel() = 'admin');
drop policy if exists "fornecedores: lancador cadastra" on public.fornecedores;
create policy "fornecedores: lancador cadastra" on public.fornecedores for insert to authenticated with check (public.pg_papel() = 'lancador');

create policy "compromissos: leitura" on public.compromissos for select to authenticated using (public.pg_pode_ver(compromissos));
create policy "compromisso_rateio: leitura" on public.compromisso_rateio for select to authenticated
  using (exists (select 1 from public.compromissos c where c.id = compromisso_id and public.pg_pode_ver(c)));
create policy "compromisso_parcelas: leitura" on public.compromisso_parcelas for select to authenticated
  using (exists (select 1 from public.compromissos c where c.id = compromisso_id and public.pg_pode_ver(c)));
create policy "compromisso_historico: leitura" on public.compromisso_historico for select to authenticated
  using (exists (select 1 from public.compromissos c where c.id = compromisso_id and public.pg_pode_ver(c)));

create policy "orcamentos: leitura" on public.orcamentos for select to authenticated using (public.pg_papel() = 'admin');
create policy "orcamentos: admin grava" on public.orcamentos for all to authenticated using (public.pg_papel() = 'admin') with check (public.pg_papel() = 'admin');

grant select on public.pg_perfis, public.centros_custo, public.contas_contabeis, public.fornecedores,
  public.compromissos, public.compromisso_rateio, public.compromisso_parcelas, public.compromisso_historico, public.orcamentos to authenticated;
grant insert, update, delete on public.centros_custo, public.contas_contabeis, public.fornecedores, public.orcamentos to authenticated;
revoke insert, update, delete on public.compromissos, public.compromisso_rateio, public.compromisso_parcelas, public.compromisso_historico from authenticated, anon;

-- =====================================================================
--  Funções do fluxo
-- =====================================================================

-- Salva (cria ou edita) um compromisso com rateio e parcelas, de uma vez.
-- p: { id?, fornecedor_id, descricao, numero_nf, valor_total, forma_pagamento,
--      nf_path, boleto_path, fotos_antes[], fotos_depois[],
--      rateio:[{centro_custo, conta_contabil, valor}], parcelas:[{vencimento, valor}],
--      enviar: bool (true = mandar para aprovação), confirmar_duplicada: bool }
create or replace function public.pg_salvar_compromisso(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  papel text := public.pg_papel();
  quem  text := coalesce(auth.jwt() ->> 'email','');
  cid   uuid := nullif(p->>'id','')::uuid;
  atual public.compromissos;
  total numeric(14,2) := round((p->>'valor_total')::numeric, 2);
  soma_r numeric(14,2); soma_p numeric(14,2);
  enviar boolean := coalesce((p->>'enviar')::boolean, false);
  novo_status text; acao text; r jsonb; i int := 0;
begin
  if papel not in ('admin','lancador') then raise exception 'SEM_PERMISSAO' using errcode = '42501'; end if;
  if total is null or total <= 0 then raise exception 'VALOR_INVALIDO'; end if;
  if jsonb_array_length(coalesce(p->'rateio','[]')) = 0 then raise exception 'RATEIO_VAZIO'; end if;
  if jsonb_array_length(coalesce(p->'parcelas','[]')) = 0 then raise exception 'PARCELAS_VAZIAS'; end if;
  select coalesce(sum(round((x->>'valor')::numeric,2)),0) into soma_r from jsonb_array_elements(p->'rateio') x;
  select coalesce(sum(round((x->>'valor')::numeric,2)),0) into soma_p from jsonb_array_elements(p->'parcelas') x;
  if soma_r <> total then raise exception 'RATEIO_DIFERENTE: rateio soma % e o total é %', soma_r, total; end if;
  if soma_p <> total then raise exception 'PARCELAS_DIFERENTES: parcelas somam % e o total é %', soma_p, total; end if;
  if exists (select 1 from jsonb_array_elements(p->'rateio') x
             where not exists (select 1 from centros_custo c where c.codigo = x->>'centro_custo' and c.analitico and c.ativo)
                or not exists (select 1 from contas_contabeis k where k.codigo = x->>'conta_contabil' and k.analitico and k.ativo)) then
    raise exception 'RATEIO_INVALIDO';
  end if;

  -- NF duplicada (mesmo fornecedor e número), exceto reprovados
  if nullif(trim(p->>'numero_nf'),'') is not null and not coalesce((p->>'confirmar_duplicada')::boolean,false) and exists (
       select 1 from compromissos c where c.fornecedor_id = (p->>'fornecedor_id')::uuid
         and lower(trim(c.numero_nf)) = lower(trim(p->>'numero_nf')) and c.status <> 'reprovado'
         and (cid is null or c.id <> cid)) then
    raise exception 'NF_DUPLICADA';
  end if;

  if cid is not null then
    select * into atual from compromissos where id = cid for update;
    if not found then raise exception 'NAO_ENCONTRADO'; end if;
    if papel = 'lancador' then
      if atual.lancado_por <> auth.uid() then raise exception 'SEM_PERMISSAO' using errcode = '42501'; end if;
      if atual.status in ('aprovado','pago') then raise exception 'JA_APROVADO'; end if;
    end if;
    if atual.status = 'pago' then raise exception 'JA_PAGO'; end if;
    if exists (select 1 from compromisso_parcelas where compromisso_id = cid and pago) then raise exception 'TEM_PARCELA_PAGA'; end if;
  end if;

  novo_status := case when enviar then 'aguardando'
                      when cid is null then 'rascunho'
                      when atual.status = 'aprovado' then 'aguardando'   -- editou depois de aprovado: volta para aprovação
                      else atual.status end;

  if cid is null then
    insert into compromissos (lancado_por, lancado_por_email, fornecedor_id, descricao, numero_nf, valor_total, forma_pagamento,
                              status, enviado_em, nf_path, boleto_path, fotos_antes, fotos_depois)
    values (auth.uid(), quem, (p->>'fornecedor_id')::uuid, trim(p->>'descricao'), nullif(trim(p->>'numero_nf'),''), total, nullif(p->>'forma_pagamento',''),
            novo_status, case when novo_status='aguardando' then now() end, nullif(p->>'nf_path',''), nullif(p->>'boleto_path',''),
            coalesce(array(select jsonb_array_elements_text(p->'fotos_antes')), '{}'), coalesce(array(select jsonb_array_elements_text(p->'fotos_depois')), '{}'))
    returning id into cid;
    acao := case when novo_status='aguardando' then 'Lançado e enviado para aprovação' else 'Lançado como rascunho' end;
  else
    update compromissos set fornecedor_id = (p->>'fornecedor_id')::uuid, descricao = trim(p->>'descricao'), numero_nf = nullif(trim(p->>'numero_nf'),''),
      valor_total = total, forma_pagamento = nullif(p->>'forma_pagamento',''), nf_path = nullif(p->>'nf_path',''), boleto_path = nullif(p->>'boleto_path',''),
      fotos_antes = coalesce(array(select jsonb_array_elements_text(p->'fotos_antes')), '{}'),
      fotos_depois = coalesce(array(select jsonb_array_elements_text(p->'fotos_depois')), '{}'),
      status = novo_status, atualizado_em = now(),
      enviado_em = case when novo_status='aguardando' and atual.status <> 'aguardando' then now() else enviado_em end,
      decidido_por = case when novo_status='aguardando' and atual.status in ('aprovado','reprovado','devolvido') then null else decidido_por end,
      decidido_em  = case when novo_status='aguardando' and atual.status in ('aprovado','reprovado','devolvido') then null else decidido_em end
    where id = cid;
    acao := case when atual.status = 'aprovado' then 'Editado após aprovação: voltou para aprovação'
                 when novo_status='aguardando' and atual.status <> 'aguardando' then 'Editado e enviado para aprovação'
                 else 'Editado' end;
    delete from compromisso_rateio where compromisso_id = cid;
    delete from compromisso_parcelas where compromisso_id = cid;
  end if;

  insert into compromisso_rateio (compromisso_id, centro_custo, conta_contabil, valor)
    select cid, x->>'centro_custo', x->>'conta_contabil', round((x->>'valor')::numeric,2) from jsonb_array_elements(p->'rateio') x;
  for r in select * from jsonb_array_elements(p->'parcelas') loop
    i := i + 1;
    insert into compromisso_parcelas (compromisso_id, numero, vencimento, valor) values (cid, i, (r->>'vencimento')::date, round((r->>'valor')::numeric,2));
  end loop;
  insert into compromisso_historico (compromisso_id, por, acao) values (cid, quem, acao);
  return cid;
end $$;

-- Aprovar / reprovar / devolver (um ou vários) — somente a aprovadora
create or replace function public.pg_decidir(ids uuid[], decisao text, motivo text default null)
returns integer language plpgsql security definer set search_path = public as $$
declare quem text := coalesce(auth.jwt() ->> 'email',''); n int; novo text;
begin
  if public.pg_papel() <> 'aprovador' or public.pg_papel() is null then raise exception 'SEM_PERMISSAO' using errcode = '42501'; end if;
  novo := case decisao when 'aprovar' then 'aprovado' when 'reprovar' then 'reprovado' when 'devolver' then 'devolvido' end;
  if novo is null then raise exception 'DECISAO_INVALIDA'; end if;
  if novo <> 'aprovado' and coalesce(trim(pg_decidir.motivo),'') = '' then raise exception 'MOTIVO_OBRIGATORIO'; end if;
  with alvo as (
    update compromissos set status = novo, motivo = case when novo='aprovado' then null else trim(pg_decidir.motivo) end,
      decidido_por = quem, decidido_em = now(), atualizado_em = now()
    where id = any(ids) and status = 'aguardando' returning id)
  insert into compromisso_historico (compromisso_id, por, acao, detalhe)
    select id, quem, case novo when 'aprovado' then 'Aprovado' when 'reprovado' then 'Reprovado' else 'Devolvido para ajuste' end, nullif(trim(pg_decidir.motivo),'') from alvo;
  get diagnostics n = row_count;
  return n;
end $$;

-- Voltar para rascunho (quem lançou ou o administrador), enquanto aguarda aprovação
create or replace function public.pg_recolher(cid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c compromissos; papel text := public.pg_papel();
begin
  select * into c from compromissos where id = cid for update;
  if not found then raise exception 'NAO_ENCONTRADO'; end if;
  if not (papel = 'admin' or (papel = 'lancador' and c.lancado_por = auth.uid())) then raise exception 'SEM_PERMISSAO' using errcode = '42501'; end if;
  if c.status <> 'aguardando' then raise exception 'STATUS_INVALIDO'; end if;
  update compromissos set status = 'rascunho', atualizado_em = now() where id = cid;
  insert into compromisso_historico (compromisso_id, por, acao) values (cid, auth.jwt() ->> 'email', 'Recolhido para rascunho');
end $$;

-- Excluir: administrador (qualquer um sem parcela paga) ou lançador (o próprio, se rascunho/devolvido/reprovado)
create or replace function public.pg_excluir(cid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c compromissos; papel text := public.pg_papel();
begin
  select * into c from compromissos where id = cid for update;
  if not found then raise exception 'NAO_ENCONTRADO'; end if;
  if papel = 'admin' then null;
  elsif papel = 'lancador' and c.lancado_por = auth.uid() and c.status in ('rascunho','devolvido','reprovado') then null;
  else raise exception 'SEM_PERMISSAO' using errcode = '42501'; end if;
  if exists (select 1 from compromisso_parcelas where compromisso_id = cid and pago) then raise exception 'TEM_PARCELA_PAGA'; end if;
  delete from compromissos where id = cid;
end $$;

-- Marcar parcela como paga / não paga (administrador). Quando todas pagas, o compromisso vira "pago".
create or replace function public.pg_marcar_pago(parcela bigint, pago boolean, data_pagamento date default null, comprovante text default null)
returns void language plpgsql security definer set search_path = public as $$
declare cid uuid; st text;
begin
  if public.pg_papel() <> 'admin' or public.pg_papel() is null then raise exception 'SEM_PERMISSAO' using errcode = '42501'; end if;
  select p.compromisso_id, c.status into cid, st from compromisso_parcelas p join compromissos c on c.id = p.compromisso_id where p.id = parcela;
  if cid is null then raise exception 'NAO_ENCONTRADO'; end if;
  if st not in ('aprovado','pago') then raise exception 'NAO_APROVADO'; end if;
  update compromisso_parcelas set pago = pg_marcar_pago.pago,
    pago_em = case when pg_marcar_pago.pago then coalesce(data_pagamento, (now() at time zone 'America/Sao_Paulo')::date) end,
    comprovante_path = case when pg_marcar_pago.pago then coalesce(comprovante, comprovante_path) end
  where id = parcela;
  update compromissos set status = case when not exists (select 1 from compromisso_parcelas where compromisso_id = cid and not compromisso_parcelas.pago) then 'pago' else 'aprovado' end,
    atualizado_em = now() where id = cid;
  insert into compromisso_historico (compromisso_id, por, acao, detalhe)
    values (cid, auth.jwt() ->> 'email', case when pago then 'Parcela marcada como paga' else 'Parcela desmarcada como paga' end,
            (select 'Parcela ' || numero || ' · venc. ' || to_char(vencimento,'DD/MM/YYYY') from compromisso_parcelas where id = parcela));
end $$;

revoke all on function public.pg_salvar_compromisso(jsonb), public.pg_decidir(uuid[], text, text), public.pg_recolher(uuid),
  public.pg_excluir(uuid), public.pg_marcar_pago(bigint, boolean, date, text) from public;
grant execute on function public.pg_salvar_compromisso(jsonb), public.pg_decidir(uuid[], text, text), public.pg_recolher(uuid),
  public.pg_excluir(uuid), public.pg_marcar_pago(bigint, boolean, date, text) to authenticated;

-- =====================================================================
--  Arquivos (NF, boleto, fotos, comprovantes, documentos de fornecedor)
--  Caminhos: <id do usuário>/... para anexos de compromissos; fornecedores/... para documentos de fornecedor
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pagamentos', 'pagamentos', false, 26214400, array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = 26214400,
  allowed_mime_types = array['application/pdf','image/jpeg','image/png','image/webp'];

drop policy if exists "pagamentos: envio" on storage.objects;
create policy "pagamentos: envio" on storage.objects for insert to authenticated
  with check (bucket_id = 'pagamentos' and (
    public.pg_papel() = 'admin'
    or (public.pg_papel() = 'lancador' and ((storage.foldername(name))[1] = auth.uid()::text or (storage.foldername(name))[1] = 'fornecedores'))));

drop policy if exists "pagamentos: leitura" on storage.objects;
create policy "pagamentos: leitura" on storage.objects for select to authenticated
  using (bucket_id = 'pagamentos' and (
    public.pg_papel() in ('admin','aprovador')
    or (public.pg_papel() = 'lancador' and ((storage.foldername(name))[1] = auth.uid()::text or (storage.foldername(name))[1] = 'fornecedores'))));

drop policy if exists "pagamentos: admin altera" on storage.objects;
create policy "pagamentos: admin altera" on storage.objects for delete to authenticated
  using (bucket_id = 'pagamentos' and public.pg_papel() = 'admin');
