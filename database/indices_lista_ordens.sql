-- Índices para a página de Ordens de Serviço. Seguro rodar mais de uma vez.
-- Rodar no SQL Editor do Supabase.
CREATE INDEX IF NOT EXISTS idx_os_empresa_created ON public.ordens_servico (empresa_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vendas_empresa_data ON public.vendas (empresa_id, data_venda DESC);
CREATE INDEX IF NOT EXISTS idx_contas_pagar_empresa_os ON public.contas_pagar (empresa_id, os_id) WHERE os_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_usuarios_empresa ON public.usuarios (empresa_id);
