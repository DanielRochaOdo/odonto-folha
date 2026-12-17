import { describe, expect, it } from 'vitest';
import { tabelas as t, type ConexaoFolha } from '@odontofolha/database';
import { criarRepositorioPostgres } from './operacional-postgres';

function ambiente() {
  const consultadas: unknown[] = [];
  const evento = { id: 'evento-sintetico', usuarioId: 'autor-sintetico', acao: 'TESTE',
    entidadeId: 'entidade-sintetica', ocorridoEm: new Date('2026-10-01T00:00:00Z') };
  const db = {
    select: () => {
      let tabela: unknown;
      const consulta = {
        from: (origem: unknown) => { tabela = origem; consultadas.push(origem); return consulta; },
        where: () => consulta, limit: () => consulta, orderBy: () => consulta, innerJoin: () => consulta,
        then: (resolver: (valor: unknown[]) => unknown) => Promise.resolve(resolver(
          tabela === t.competencias ? [{ ano: 2026, mes: 10, revisao: 1, fechadaEm: null,
            fechadaPor: null, fechadaComPendencias: false }]
            : tabela === t.auditoria ? [evento] : [],
        )),
      };
      return consulta;
    },
  };
  return { repositorio: criarRepositorioPostgres({ db } as unknown as ConexaoFolha), consultadas };
}

describe('Carregamento de competência sem banco real', () => {
  it('dispensa a leitura da auditoria nas telas e mantém o formato da competência', async () => {
    const a = ambiente();
    const estado = await a.repositorio.buscarCompetencia('mes-sintetico', { somenteLeitura: true });
    expect(a.consultadas).not.toContain(t.auditoria);
    expect(estado).toMatchObject({ revisao: 1, auditoria: [], competencia: { ano: 2026, mes: 10 } });
  });
  it('mantém a auditoria disponível nas operações de escrita', async () => {
    const a = ambiente();
    const estado = await a.repositorio.buscarCompetencia('mes-sintetico');
    expect(a.consultadas).toContain(t.auditoria);
    expect(estado?.auditoria).toEqual([{ id: 'evento-sintetico', autorId: 'autor-sintetico',
      acao: 'TESTE', entidadeId: 'entidade-sintetica', competencia: { ano: 2026, mes: 10 },
      ocorridoEm: '2026-10-01T00:00:00.000Z' }]);
  });
});
