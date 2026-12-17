import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { processarPendenciasNfse, type ResumoPendencias } from '@/modules/fiscal';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'gru1';
export const maxDuration = 120;

const MAX_EMPRESAS = 30;

function authorizeCron(req: NextRequest): boolean {
  const auth = req.headers.get('authorization') || '';
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (cronSecret && auth === `Bearer ${cronSecret}`) return true;

  const tokenHeader = req.headers.get('x-internal-token');
  const internal = process.env.INTERNAL_ADMIN_TOKEN?.trim();
  if (internal && tokenHeader === internal) return true;

  if (req.headers.get('x-vercel-cron') === '1') return true;

  return false;
}

/**
 * Reenvia NFS-e e cancelamentos que ficaram pendentes por falha transitória
 * da SEFIN. Além deste cron diário, as pendências de cada empresa também são
 * processadas ao abrir a lista de NFS-e e antes de cada nova emissão.
 */
export async function GET(req: NextRequest) {
  if (!authorizeCron(req)) {
    return NextResponse.json({ error: 'Não autorizado' }, { status: 401 });
  }

  const admin = getSupabaseAdmin();
  const { data, error } = await admin.from('fiscal_nfse_pending').select('empresa_id');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const empresas = [...new Set((data ?? []).map((r) => String(r.empresa_id)))].slice(
    0,
    MAX_EMPRESAS
  );

  const resultados: Record<string, ResumoPendencias> = {};
  for (const empresaId of empresas) {
    resultados[empresaId] = await processarPendenciasNfse(admin, empresaId);
  }

  return NextResponse.json({ ok: true, empresas: empresas.length, resultados });
}
