import { describe, expect, it, vi } from 'vitest';
import { criarRotasConfiguracao } from './configuracao';
import type { SessaoOperacional } from './operacionais';

const funcionarioId = '00000000-0000-4000-8000-000000000001';
const grupoId = '00000000-0000-4000-8000-000000000002';
const competenciaId = '00000000-0000-4000-8000-000000000003';
const caminho = `/api/configuracao/funcionarios/${funcionarioId}/grupos/${grupoId}`;
const dados = { competenciaId, vinculado: true, versaoEsperada: 7 };
const dp: SessaoOperacional = { usuarioId: 'dp-teste', perfil: 'DP', centrosCustoIds: [] };

function ambiente(sessao: SessaoOperacional | null = dp) {
  const salvar = vi.fn().mockResolvedValue({ revisao: 8, vinculado: true, camposAplicaveis: 2 });
  const configuracao = { definirGrupoNoConsolidado: salvar } as unknown as
    Parameters<typeof criarRotasConfiguracao>[0]['configuracao'];
  const app = criarRotasConfiguracao({ autenticar: async () => sessao, configuracao });
  const enviar = (corpo: unknown = dados, url = caminho) => app.request(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
  });
  return { salvar, enviar };
}

describe('Vínculos pelo Consolidado: fronteira autenticada, sem banco real', () => {
  it('recusa acesso sem sessão e perfil de centro de custo', async () => {
    for (const [sessao, status] of [[null, 401], [{ ...dp, perfil: 'CENTRO_CUSTO' }, 403]] as const) {
      const a = ambiente(sessao);
      expect((await a.enviar()).status).toBe(status);
      expect(a.salvar).not.toHaveBeenCalled();
    }
  });
  it.each(['ADMIN', 'DP'] as const)('permite %s e usa o autor da sessão', async perfil => {
    const a = ambiente({ ...dp, perfil });
    const resposta = await a.enviar();
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toMatchObject({ revisao: 8, camposAplicaveis: 2 });
    expect(a.salvar).toHaveBeenCalledExactlyOnceWith({ ...dados, funcionarioId, grupoId }, dp.usuarioId);
  });
  it('valida identificadores, revisão e rejeita campos extras', async () => {
    const a = ambiente();
    for (const corpo of [{ ...dados, versaoEsperada: -1 }, { ...dados, vinculado: 'sim' },
      { ...dados, autor: 'outro' }, { ...dados, competenciaId: 'invalido' }]) {
      expect((await a.enviar(corpo)).status).toBe(400);
    }
    expect((await a.enviar(dados, caminho.replace(grupoId, 'invalido'))).status).toBe(400);
    expect(a.salvar).not.toHaveBeenCalled();
  });
  it.each([
    ['Conflito: atualize o Consolidado antes de alterar os vínculos.', 409],
    ['Reabra a competência antes de alterar os vínculos.', 400],
    ['Funcionário não encontrado nesta competência.', 404],
  ])('retorna a falha controlada: %s', async (mensagem, status) => {
    const a = ambiente();
    a.salvar.mockRejectedValue(new Error(String(mensagem)));
    expect((await a.enviar()).status).toBe(status);
  });
  it('não expõe detalhes internos de uma falha de persistência', async () => {
    const a = ambiente();
    a.salvar.mockRejectedValue(new Error('detalhe interno sintético'));
    const resposta = await a.enviar({ ...dados, vinculado: false });
    expect(resposta.status).toBe(500);
    expect(await resposta.text()).not.toContain('detalhe interno');
  });
});
