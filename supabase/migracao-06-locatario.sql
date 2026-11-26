-- =====================================================================
--  Atualização 06 — Locatário (titular do contrato) nos contratos
--  Titularidade (NOVAR / pessoa física / outra empresa), nome, CPF/CNPJ e endereço.
--  Como usar: Supabase > SQL Editor > New query > cole tudo > Run.
--  Pode ser executado mais de uma vez. Não apaga dados.
-- =====================================================================
alter table public.contratos add column if not exists locatario_tipo      text;
alter table public.contratos add column if not exists locatario_nome      text;
alter table public.contratos add column if not exists locatario_documento text;
alter table public.contratos add column if not exists locatario_endereco  text;

alter table public.contratos drop constraint if exists contratos_locatario_tipo_check;
alter table public.contratos add constraint contratos_locatario_tipo_check
  check (locatario_tipo is null or locatario_tipo in ('novar','pf','outra_empresa'));
