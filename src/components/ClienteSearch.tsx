'use client';

import { useEffect, useRef, useState } from 'react';
import { FiSearch } from 'react-icons/fi';
import { supabase } from '@/lib/supabaseClient';

export interface ClienteBuscado {
  id: string;
  nome: string | null;
  telefone?: string | null;
  celular?: string | null;
  email?: string | null;
  documento?: string | null;
  rua?: string | null;
  numero?: string | null;
  complemento?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  estado?: string | null;
  cep?: string | null;
}

export function montarEnderecoCliente(c: ClienteBuscado): string {
  return [
    [c.rua, c.numero].filter(Boolean).join(', '),
    c.complemento,
    c.bairro,
    [c.cidade, c.estado].filter(Boolean).join(' - '),
    c.cep ? `CEP ${c.cep}` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

function filtroBusca(termo: string): string {
  // Aspas e barras quebrariam o filtro .or() do PostgREST
  const limpo = termo.replace(/["\\]/g, '');
  const filtros = ['nome', 'email', 'telefone', 'celular', 'documento'].map(
    (coluna) => `${coluna}.ilike."%${limpo}%"`
  );
  // Só números: acha telefone e CPF/CNPJ gravados com ou sem pontuação
  const digitos = limpo.replace(/\D/g, '');
  if (digitos.length >= 4 && !/\p{L}/u.test(limpo)) {
    const padrao = `%${digitos.split('').join('%')}%`;
    filtros.push(...['telefone', 'celular', 'documento'].map((coluna) => `${coluna}.ilike."${padrao}"`));
  }
  return filtros.join(',');
}

export default function ClienteSearch({
  empresaId,
  onSelect,
}: {
  empresaId?: string;
  onSelect: (cliente: ClienteBuscado) => void;
}) {
  const [termo, setTermo] = useState('');
  const [resultados, setResultados] = useState<ClienteBuscado[]>([]);
  const [aberto, setAberto] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const [falhou, setFalhou] = useState(false);
  const caixaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fecharFora = (event: MouseEvent) => {
      if (!caixaRef.current?.contains(event.target as Node)) setAberto(false);
    };
    document.addEventListener('mousedown', fecharFora);
    return () => document.removeEventListener('mousedown', fecharFora);
  }, []);

  useEffect(() => {
    const texto = termo.trim();
    setResultados([]);
    setFalhou(false);
    if (!empresaId || texto.length < 2) {
      setBuscando(false);
      return;
    }

    let cancelado = false;
    setBuscando(true);
    const timer = setTimeout(async () => {
      const { data, error } = await supabase
        .from('clientes')
        .select('*')
        .eq('empresa_id', empresaId)
        .or(filtroBusca(texto))
        .order('nome')
        .limit(10);
      if (cancelado) return;
      if (error) console.warn('Erro ao buscar clientes:', error.message);
      setFalhou(!!error);
      setResultados((data as ClienteBuscado[]) || []);
      setBuscando(false);
    }, 300);

    return () => {
      cancelado = true;
      clearTimeout(timer);
    };
  }, [termo, empresaId]);

  const selecionar = (cliente: ClienteBuscado) => {
    onSelect(cliente);
    setTermo('');
    setAberto(false);
  };

  return (
    <div className="relative" ref={caixaRef}>
      <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
      <input
        value={termo}
        onChange={(e) => {
          setTermo(e.target.value);
          setAberto(true);
        }}
        onFocus={() => setAberto(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setAberto(false);
        }}
        aria-label="Buscar cliente cadastrado"
        placeholder="Buscar cliente por nome, telefone ou CPF…"
        className="w-full rounded-lg border border-gray-300 dark:border-zinc-600 bg-white dark:bg-zinc-950 pl-9 pr-3 py-2 text-sm"
      />
      {aberto && termo.trim().length >= 2 && (
        <div className="absolute z-20 mt-1 w-full max-h-64 overflow-y-auto rounded-lg border border-gray-200 dark:border-zinc-600 bg-white dark:bg-zinc-900 shadow-lg">
          {resultados.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => selecionar(c)}
              className="block w-full text-left px-3 py-2 hover:bg-blue-50 dark:hover:bg-zinc-800"
            >
              <div className="text-sm font-medium text-gray-900 dark:text-zinc-100">{c.nome || 'Sem nome'}</div>
              <div className="text-xs text-gray-500 dark:text-zinc-400">
                {[c.celular || c.telefone, c.documento].filter(Boolean).join(' · ')}
              </div>
            </button>
          ))}
          {resultados.length === 0 && (
            <div className="px-3 py-2 text-sm text-gray-500 dark:text-zinc-400">
              {buscando ? 'Buscando…' : falhou ? 'Não foi possível buscar. Tente de novo.' : 'Nenhum cliente encontrado'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
