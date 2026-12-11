import { describe, expect, it, vi } from 'vitest';
import { abrirCompetencia } from '../dominio/competencias';
import { criarRotasSetor } from './setor';
import type { DependenciasOperacionais, SessaoOperacional } from './operacionais';

function ambiente(sessao: SessaoOperacional | null) {
  const estado = abrirCompetencia({ competencia: { ano: 2026, mes: 10 },
    funcionarios: [], campos: ['permitido', 'restrito'].map(grupoId => ({
      id: `campo-${grupoId}`, grupoId, grupoNome: 'Comissão sintética', nome: 'Valor',
      origem: 'COMISSAO' as const, tipo: 'moeda' as const, classificacao: 'provento' as const,
      ordemGlobal: 1, criadoEm: { ano: 2026, mes: 1 },
    })), vinculos: [], gruposComissao: [
      { grupoId: 'permitido', responsavel: 'Setor sintético', centroCustoId: 'centro-1' },
      { grupoId: 'restrito', responsavel: 'Outro setor sintético', centroCustoId: 'centro-2' },
    ] });
  const lista = Array.from({ length: 5 }, (_, i) => ({ id: String(i),
    ano: 2026, mes: 10 - i, revisao: 0, fechadaEm: null, fechadaComPendencias: false }));
  const deps: Pick<DependenciasOperacionais, 'autenticar' | 'listarCompetencias' | 'buscarCompetencia'> = {
    autenticar: async () => sessao,
    listarCompetencias: vi.fn(async () => lista),
    buscarCompetencia: vi.fn(async () => estado),
  };
  return { deps, estado, app: criarRotasSetor(deps) };
}

describe('Leitura das comissões do setor', () => {
  it('nega acesso sem sessão antes de consultar competências', async () => {
    const a = ambiente(null);
    expect((await a.app.request('/api/setor/competencias')).status).toBe(401);
    expect(a.deps.listarCompetencias).not.toHaveBeenCalled();
  });
  it('limita a concorrência, preserva a ordem e retorna somente o centro autorizado', async () => {
    const a = ambiente({ usuarioId: 'usuario-sintetico', perfil: 'CENTRO_CUSTO', centrosCustoIds: ['centro-1'] });
    let liberar!: () => void;
    const espera = new Promise<void>(resolve => { liberar = resolve; });
    let simultaneas = 0, maximo = 0;
    vi.mocked(a.deps.buscarCompetencia).mockImplementation(async () => {
      simultaneas++;
      maximo = Math.max(maximo, simultaneas);
      await espera;
      simultaneas--;
      return a.estado;
    });
    const pendente = a.app.request('/api/setor/competencias');
    try {
      await vi.waitFor(() => expect(a.deps.buscarCompetencia).toHaveBeenCalledTimes(3));
    } finally { liberar(); }
    const resposta = await pendente;
    const corpo = await resposta.json();
    expect(resposta.status).toBe(200);
    expect(maximo).toBe(3);
    expect(corpo.competencias.map((item: { id: string }) => item.id)).toEqual(['0', '1', '2', '3', '4']);
    expect(corpo.competencias.every((item: { grupos: { id: string }[] }) =>
      item.grupos.length === 1 && item.grupos[0].id === 'permitido')).toBe(true);
    expect(a.deps.buscarCompetencia).toHaveBeenCalledWith('0', { somenteLeitura: true });
    expect(resposta.headers.get('Cache-Control')).toBe('no-store');
  });
});
