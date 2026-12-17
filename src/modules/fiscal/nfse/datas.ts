/**
 * Formatação de datas dos documentos fiscais sempre no horário de Brasília.
 *
 * O PDF/cupom é gerado no servidor (Vercel, em UTC). Usar getHours()/getDate()
 * imprimia a emissão 3 horas adiantada e, após 21h, com a data do dia seguinte.
 */
const TZ = 'America/Sao_Paulo';

const partsFmt = new Intl.DateTimeFormat('pt-BR', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function partes(d: Date) {
  const p: Record<string, string> = {};
  for (const { type, value } of partsFmt.formatToParts(d)) p[type] = value;
  return p;
}

function valida(d: Date | undefined | null): d is Date {
  return !!d && !Number.isNaN(d.getTime());
}

/** dd/mm/aaaa no horário de Brasília. */
export function fmtDataBr(d: Date | undefined | null): string {
  if (!valida(d)) return '—';
  const p = partes(d);
  return `${p.day}/${p.month}/${p.year}`;
}

/** dd/mm/aaaa hh:mm:ss no horário de Brasília. */
export function fmtDataHoraBr(d: Date | undefined | null): string {
  if (!valida(d)) return '—';
  const p = partes(d);
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}:${p.second}`;
}

/** Ano no horário de Brasília. */
export function anoBr(d: Date): number {
  return Number(partes(d).year);
}
