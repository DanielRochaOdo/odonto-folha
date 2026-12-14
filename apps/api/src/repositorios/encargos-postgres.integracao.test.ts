import { describe, expect, it } from 'vitest';
import { criarConexao, eq, tabelas, type ConexaoFolha } from '@odontofolha/database';
import { criarEncargosPostgres } from './encargos-postgres';
import { criarConfiguracaoPostgres } from './configuracao-postgres';

/** Execução opt-in; somente homologação verificada, sempre com rollback externo. */
describe.skipIf(process.env.TESTAR_ENCARGOS_HOMOLOGACAO !== '1')('Persistência real de encargos em homologação', () => {
  it('salva, recarrega, protege principal, rejeita conflitos/ciclos e reverte todos os registros fictícios', async () => {
    const url = process.env.DIRECT_URL;
    if (!url || process.env.MIGRATION_TARGET !== 'development' ||
      !process.env.ENCARGOS_HOST_VERIFICADO || new URL(url).hostname !== process.env.ENCARGOS_HOST_VERIFICADO)
      throw new Error('Destino de homologação não verificado.');
    const conexao = criarConexao(url), t = tabelas;
    const grupoId = crypto.randomUUID(), campoId = crypto.randomUUID(), encargoId = crypto.randomUUID();
    const inicio = { ano: 2199, mes: 1 }, autor = 'teste-encargos-sintetico';
    const rollback = new Error('ROLLBACK_DO_TESTE');
    try {
      await expect(conexao.db.transaction(async tx => {
        await tx.insert(t.gruposDinamicos).values({ id: grupoId, nome: 'Grupo fictício de validação', origem: 'BENEFICIO' });
        await tx.insert(t.camposDinamicos).values({ id: campoId, grupoId,
          nome: 'Valor principal fictício', tipo: 'moeda', classificacao: 'provento', anoCriacao: 2199, mesCriacao: 1 });
        // O repositório recebe a transação externa; suas transações usam SAVEPOINT.
        const conexaoTeste = { ...conexao, db: tx as unknown as ConexaoFolha['db'] };
        const repositorio = criarEncargosPostgres(conexaoTeste);
        const catalogo = await repositorio.carregar();
        const dados = { id: encargoId, nome: 'ECG fictício', percentual: 10, inicio, ativo: true,
          bases: [{ tipo: 'grupo' as const, grupoId }], versaoEsperada: catalogo.versao };
        const salvo = await repositorio.salvar(dados, autor);
        expect(salvo.versao).toBe(catalogo.versao + 2);
        const depois = await repositorio.carregar();
        expect(depois.principais.find(item => item.grupoId === grupoId)?.campoId).toBe(campoId);
        expect(depois.regras.find(item => item.encargoId === encargoId)?.percentual).toBe(10);
        await expect(repositorio.salvar(dados, autor)).rejects.toMatchObject({ status: 409 });
        await expect(repositorio.salvar({ ...dados, versaoEsperada: depois.versao,
          bases: [{ tipo: 'encargo', encargoId }] }, autor)).rejects.toThrow(/depender de si/);
        expect((await repositorio.carregar()).versao).toBe(depois.versao);
        await expect(criarConfiguracaoPostgres(conexaoTeste).editarCampo(campoId, {
          nome: 'Valor principal fictício', tipo: 'data', classificacao: 'informativo', ano: 2199, mes: 1,
        }, autor)).rejects.toThrow(/principal/);
        await repositorio.salvar({ ...dados, versaoEsperada: depois.versao, percentual: 20,
          inicio: { ano: 2199, mes: 2 } }, autor);
        const historico = (await repositorio.carregar()).regras.filter(item => item.encargoId === encargoId);
        expect(historico.map(item => item.percentual)).toEqual([10, 20]);
        const auditoria = await tx.select({ acao: t.auditoria.acao }).from(t.auditoria)
          .where(eq(t.auditoria.entidadeId, encargoId));
        expect(auditoria).toHaveLength(2);
        throw rollback;
      })).rejects.toBe(rollback);
      expect(await conexao.db.select({ id: t.gruposDinamicos.id }).from(t.gruposDinamicos)
        .where(eq(t.gruposDinamicos.id, grupoId))).toEqual([]);
      expect(await conexao.db.select({ id: t.encargos.id }).from(t.encargos)
        .where(eq(t.encargos.id, encargoId))).toEqual([]);
    } finally { await conexao.pool.end(); }
  }, 60000);
});
