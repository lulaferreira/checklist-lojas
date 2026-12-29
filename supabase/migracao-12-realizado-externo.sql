-- Migração 12: lançamentos de realizado vindos de fora do sistema de pagamentos
-- (ex.: faxina paga pelo financeiro). Somam ao realizado do módulo Orçamento.
-- Só o Luiz (admin) importa, vê e exclui.
create table if not exists public.orc_realizado_externo (
  id bigint generated always as identity primary key,
  lote uuid not null,
  arquivo text,
  ano int not null check (ano between 2020 and 2100),
  mes int not null check (mes between 1 and 12),
  conta_contabil text not null references public.contas_contabeis(codigo) on update cascade,
  centro_custo text not null references public.centros_custo(codigo) on update cascade,
  valor numeric(14,2) not null check (valor > 0),
  descricao text,
  fornecedor text,
  importado_por text not null default (auth.jwt() ->> 'email'),
  importado_em timestamptz not null default now()
);
create index if not exists orc_realizado_externo_ano on public.orc_realizado_externo (ano, conta_contabil);
alter table public.orc_realizado_externo enable row level security;
drop policy if exists "realizado externo: só Luiz" on public.orc_realizado_externo;
create policy "realizado externo: só Luiz" on public.orc_realizado_externo for all to authenticated
  using (public.pg_papel() = 'admin' and lower(auth.jwt() ->> 'email') = 'luiz.ferreira@portalnova.com.br')
  with check (public.pg_papel() = 'admin' and lower(auth.jwt() ->> 'email') = 'luiz.ferreira@portalnova.com.br');
grant select, insert, delete on public.orc_realizado_externo to authenticated;
