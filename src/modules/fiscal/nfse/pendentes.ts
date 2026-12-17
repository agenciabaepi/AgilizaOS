import type { SupabaseClient } from '@supabase/supabase-js';
import { TipoAmbiente } from 'open-nfse';
import { createFiscalNfseClient } from './client';

/**
 * Reenvio das NFS-e e cancelamentos que ficaram pendentes por falha transitória
 * da SEFIN (timeout, 5xx). A lib guarda cada pendência em `fiscal_nfse_pending`
 * e `replayPendingEvents()` reenvia — antes de reemitir, ela consulta a Receita
 * para ver se a DPS já virou NFS-e, evitando nota duplicada.
 *
 * Aqui gravamos o resultado: nota autorizada vira linha em `fiscal_nfse`;
 * cancelamento aceito marca a nota como cancelada.
 */

export type ResumoPendencias = {
  verificadas: number;
  autorizadas: number;
  canceladas: number;
  rejeitadas: number;
  aindaPendentes: number;
};

const VAZIO: ResumoPendencias = {
  verificadas: 0,
  autorizadas: 0,
  canceladas: 0,
  rejeitadas: 0,
  aindaPendentes: 0,
};

type Doc = { CPF?: string; CNPJ?: string } | undefined;

function docDe(id: Doc): string | null {
  return id?.CNPJ || id?.CPF || null;
}

function tipoAmbienteNumero(t: unknown): 1 | 2 {
  return t === TipoAmbiente.Producao || t === 'PRODUCAO' || Number(t) === 1 ? 1 : 2;
}

/** Acha a O.S. pelo "O.S. nº N" que a emissão por O.S. coloca na descrição. */
async function ordemDaDescricao(
  admin: SupabaseClient,
  empresaId: string,
  descricao: string | null
): Promise<string | null> {
  const m = descricao?.match(/O\.S\. nº (\d+)/);
  if (!m) return null;
  const { data } = await admin
    .from('ordens_servico')
    .select('id')
    .eq('empresa_id', empresaId)
    .eq('numero_os', Number(m[1]))
    .maybeSingle();
  return data?.id ?? null;
}

async function salvarAutorizada(
  admin: SupabaseClient,
  empresaId: string,
  emission: {
    chaveAcesso: string;
    idDps: string;
    xmlNfse: string;
    tipoAmbiente?: unknown;
    dataHoraProcessamento?: Date;
    nfse?: unknown;
  }
) {
  const inf = (emission.nfse as { infNFSe?: any } | undefined)?.infNFSe;
  const dps = inf?.DPS?.infDPS;
  const descricao: string | null = dps?.serv?.cServ?.xDescServ ?? null;
  const vServ = Number(dps?.valores?.vServPrest?.vServ);
  const vLiq = Number(inf?.valores?.vLiq);

  await admin.from('fiscal_nfse').upsert(
    {
      empresa_id: empresaId,
      chave_acesso: emission.chaveAcesso,
      id_dps: String(emission.idDps).slice(0, 60),
      numero_nfse: inf?.nNFSe ? String(inf.nNFSe) : null,
      status: 'autorizada',
      tipo_ambiente: tipoAmbienteNumero(emission.tipoAmbiente),
      xml_nfse: emission.xmlNfse,
      valor_servico: Number.isFinite(vServ) ? vServ : null,
      valor_liquido: Number.isFinite(vLiq) ? vLiq : Number.isFinite(vServ) ? vServ : null,
      tomador_documento: docDe(dps?.toma?.identificador),
      tomador_nome: dps?.toma?.xNome ?? null,
      descricao_servico: descricao,
      c_trib_nac: dps?.serv?.cServ?.cTribNac ?? null,
      dh_proc: (emission.dataHoraProcessamento ?? new Date()).toISOString(),
      serie_dps: dps?.serie ? String(dps.serie) : null,
      ordem_servico_id: await ordemDaDescricao(admin, empresaId, descricao),
    },
    { onConflict: 'empresa_id,id_dps', ignoreDuplicates: true }
  );
}

/**
 * Processa as pendências de uma empresa. Nunca lança: falhas aqui não podem
 * impedir a emissão ou a listagem que a chamou.
 */
export async function processarPendenciasNfse(
  admin: SupabaseClient,
  empresaId: string
): Promise<ResumoPendencias> {
  const resumo = { ...VAZIO };
  try {
    const { data: pend, error } = await admin
      .from('fiscal_nfse_pending')
      .select('id, kind, chave_nfse, ndps')
      .eq('empresa_id', empresaId);
    if (error || !pend?.length) return resumo;

    const porId = new Map(pend.map((p) => [String(p.id), p]));
    resumo.verificadas = pend.length;

    const bundle = await createFiscalNfseClient(admin, empresaId);
    try {
      const itens = await bundle.client.replayPendingEvents();
      for (const item of itens) {
        const original = porId.get(item.id);

        if (item.status === 'success_emission') {
          await salvarAutorizada(admin, empresaId, item.emission);
          resumo.autorizadas++;
        } else if (item.status === 'success_emission_unreadable') {
          const e = item.error as unknown as {
            chaveAcesso?: string;
            idDps?: string;
            xmlNfse?: string;
          };
          if (e.chaveAcesso && e.idDps && e.xmlNfse) {
            await salvarAutorizada(admin, empresaId, {
              chaveAcesso: e.chaveAcesso,
              idDps: e.idDps,
              xmlNfse: e.xmlNfse,
              tipoAmbiente: bundle.config.ambiente === 'producao' ? 1 : 2,
            });
          }
          resumo.autorizadas++;
        } else if (item.status === 'success') {
          // Evento aceito: hoje o único evento enviado é o cancelamento
          const chave = original?.chave_nfse ? String(original.chave_nfse) : null;
          if (chave && original?.kind !== 'emission') {
            await admin
              .from('fiscal_nfse')
              .update({ status: 'cancelada', updated_at: new Date().toISOString() })
              .eq('empresa_id', empresaId)
              .eq('chave_acesso', chave);
            resumo.canceladas++;
          }
        } else if (item.status === 'still_pending') {
          resumo.aindaPendentes++;
        } else {
          const err = (item as { error?: { codigo?: string; descricao?: string; message?: string } })
            .error;
          await admin.from('fiscal_nfse_rejeicoes').insert({
            empresa_id: empresaId,
            codigo: err?.codigo ?? 'REENVIO',
            descricao:
              err?.descricao ||
              err?.message ||
              'Pendência descartada após reenvio (rejeição permanente).',
            mensagens: null,
            payload_resumo: { pendencia: item.id, ndps: original?.ndps ?? null },
          });
          resumo.rejeitadas++;
        }
      }
    } finally {
      await bundle.close();
    }
  } catch (err) {
    console.error('fiscal: falha ao processar pendências de NFS-e', empresaId, err);
  }
  return resumo;
}
