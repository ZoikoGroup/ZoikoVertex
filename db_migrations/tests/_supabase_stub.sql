-- Minimal Supabase-shaped stub so additive migrations can be validated on a
-- throwaway plain-Postgres database (NEVER a shared/production database).
-- Provides: auth.uid(), role "authenticated", and the platform tables/helpers
-- that 93_i18n_fx_foundation.sql depends on (shapes from 78_enable_rls_all_tables.sql).
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA public, auth TO authenticated;

CREATE TABLE IF NOT EXISTS public.workspaces (id uuid PRIMARY KEY, org_id uuid NULL, name text);
-- role is the user_role ENUM in the real schema (migration 83), not text: keep the stub faithful
-- so policies that treat it as text (e.g. upper(role)) fail here as they would in production.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_role') THEN
    CREATE TYPE public.user_role AS ENUM ('WORKSPACE_OWNER','ADMIN','MANAGER','CAMPAIGN_MANAGER','CREATOR','PUBLISHER','BRAND_REVIEWER',
      'REVIEWER','VALIDATOR','APPROVER','COMPLIANCE_REVIEWER','AGENT_OPERATOR','ANALYST','VIEWER','SUPERADMIN');
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.workspace_members (workspace_id uuid REFERENCES public.workspaces(id), user_id uuid, role public.user_role, UNIQUE (workspace_id, user_id));
CREATE TABLE IF NOT EXISTS public.users (id uuid PRIMARY KEY, is_superadmin boolean DEFAULT false);

CREATE OR REPLACE FUNCTION public._current_user_workspace_ids() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$
  SELECT workspace_id FROM public.workspace_members WHERE user_id = auth.uid();
$$;
CREATE OR REPLACE FUNCTION public._is_superadmin() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND is_superadmin = true);
$$;
