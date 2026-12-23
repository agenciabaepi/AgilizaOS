/** Consultas da lista de Ordens de Serviço: tudo em paralelo, com limite por requisição. */
import { supabase } from '@/lib/supabaseClient';

const PRIMEIRA_PAGINA_OS = 150;
const TAMANHO_PAGINA = 1000;
const LIMITE_MS = 20000;

type Resposta = { data: any; error: any; count?: number | null };

/** Uma requisição travada é abandonada após o limite e repetida uma vez. */
async function executar(consulta: () => PromiseLike<Resposta>, tentativas = 2): Promise<Resposta> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const resposta = await Promise.race([
      consulta(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Query timeout')), LIMITE_MS);
      }),
    ]);
    if (resposta.error) throw resposta.error;
    return resposta;
  } catch (error: any) {
    // Coluna inexistente não se resolve repetindo
    if (tentativas <= 1 || error?.code === '42703') throw error;
    return executar(consulta, tentativas - 1);
  } finally {
    clearTimeout(timer);
  }
}

/** Busca a 1ª página com contagem e as restantes em paralelo. */
async function buscarTodas(
  pagina: (de: number, ate: number, contar: boolean) => PromiseLike<Resposta>,
  tamanhoPrimeira: number,
  onPrimeira?: (linhas: any[]) => void
): Promise<any[]> {
  const primeira = await executar(() => pagina(0, tamanhoPrimeira - 1, true));
  const linhas: any[] = primeira.data || [];
  const total = primeira.count ?? linhas.length;
  if (linhas.length >= total) return linhas;
  onPrimeira?.(linhas);

  const inicios: number[] = [];
  for (let de = linhas.length; de < total; de += TAMANHO_PAGINA) inicios.push(de);
  const restantes = await Promise.all(
    inicios.map((de) => executar(() => pagina(de, de + TAMANHO_PAGINA - 1, false)))
  );

  // Uma OS criada entre as requisições desloca as páginas: remove repetidas
  const porId = new Map<string, any>();
  for (const linha of linhas.concat(...restantes.map((r) => r.data || []))) porId.set(linha.id, linha);
  return Array.from(porId.values());
}

const COLUNAS_OS = `
  id, numero_os, cliente_id, categoria, marca, modelo, status, status_tecnico, created_at,
  tecnico_id, data_entrega, prazo_entrega, valor_faturado, valor_peca, valor_servico,
  qtd_peca, qtd_servico, desconto, servico, tipo, observacao, problema_relatado, atendente,
  atendente_id, cliente_recusou, vencimento_garantia, aparelho_imagem_url,
  clientes:cliente_id(nome, telefone, email)
`;

export async function carregarOrdens(empresaId: string, onPrimeira?: (linhas: any[]) => void) {
  const buscar = (colunas: string) =>
    buscarTodas(
      (de, ate, contar) =>
        supabase
          .from('ordens_servico')
          .select(colunas, contar ? { count: 'exact' } : undefined)
          .eq('empresa_id', empresaId)
          .order('created_at', { ascending: false })
          .order('id')
          .range(de, ate),
      PRIMEIRA_PAGINA_OS,
      onPrimeira
    );

  try {
    return await buscar(`${COLUNAS_OS}, aparelho_sem_conserto`);
  } catch (error: any) {
    // Bancos antigos sem a coluna
    if (!String(error?.message || '').includes('aparelho_sem_conserto')) throw error;
    return buscar(COLUNAS_OS);
  }
}

export async function carregarVendas(empresaId: string): Promise<any[]> {
  const { data } = await executar(() =>
    supabase
      .from('vendas')
      .select('id, cliente_id, forma_pagamento, total, status, observacoes, data_venda')
      .eq('empresa_id', empresaId)
      .order('data_venda', { ascending: false })
      .limit(2000)
  );
  return data || [];
}

export function carregarContasDeOs(empresaId: string) {
  return buscarTodas(
    (de, ate, contar) =>
      supabase
        .from('contas_pagar')
        .select('id, os_id, valor', contar ? { count: 'exact' } : undefined)
        .eq('empresa_id', empresaId)
        .not('os_id', 'is', null)
        .order('id')
        .range(de, ate),
    TAMANHO_PAGINA
  );
}

export async function carregarUsuarios(empresaId: string): Promise<any[]> {
  const { data } = await executar(() =>
    supabase.from('usuarios').select('id, nome, foto_url, auth_user_id').eq('empresa_id', empresaId)
  );
  return data || [];
}

/** Técnicos que não pertencem à lista da empresa (cadastros antigos). */
export async function carregarUsuariosPorId(ids: string[]): Promise<any[]> {
  if (ids.length === 0) return [];
  const lista = ids.join(',');
  const { data } = await executar(() =>
    supabase.from('usuarios').select('id, nome, auth_user_id').or(`id.in.(${lista}),auth_user_id.in.(${lista})`)
  );
  return data || [];
}
