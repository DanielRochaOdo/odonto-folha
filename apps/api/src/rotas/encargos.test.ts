import { describe, expect, it, vi } from 'vitest';
import { criarRotasEncargos } from './encargos';
import { ErroEncargo } from '../dominio/encargos';
import type { SessaoOperacional } from './operacionais';

const id = '10000000-0000-4000-8000-000000000001';
const grupoId = '10000000-0000-4000-8000-000000000002';
const campoId = '10000000-0000-4000-8000-000000000003';
const dp: SessaoOperacional = { usuarioId: 'autor-sintetico', perfil: 'DP', centrosCustoIds: [] };
const regra = { id, nome: 'ECG', percentual: 10, inicio: { ano: 2026, mes: 12 },
  ativo: true, bases: [{ tipo: 'grupo', grupoId }], versaoEsperada: 0 };
function ambiente(sessao: SessaoOperacional | null = dp) {
  const encargos = { carregar: vi.fn(async () => ({ versao: 0, regras: [], principais: [] })),
    salvar: vi.fn(async () => ({ id, versao: 1 })), salvarPrincipal: vi.fn(async () => ({ versao: 1 })) };
  return { app: criarRotasEncargos({ autenticar: async () => sessao, encargos }), encargos };
}
const postagem = (body: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
describe('Rotas de encargos', () => {
  it.each([null, { ...dp, perfil: 'CENTRO_CUSTO' as const, centrosCustoIds: ['centro'] }])(
    'nega leitura e escrita fora dos perfis autorizados', async sessao => {
      const { app, encargos } = ambiente(sessao);
      const status = sessao ? 403 : 401;
      expect((await app.request('/api/encargos/catalogo')).status).toBe(status);
      expect((await app.request('/api/encargos/regras', postagem(regra))).status).toBe(status);
      expect((await app.request('/api/encargos/principais', postagem({}))).status).toBe(status);
      expect(encargos.carregar).not.toHaveBeenCalled(); expect(encargos.salvar).not.toHaveBeenCalled();
    });
  it('valida as entradas e usa o autor autenticado', async () => {
    const { app, encargos } = ambiente();
    expect((await app.request('/api/encargos/regras', postagem(regra))).status).toBe(200);
    expect(encargos.salvar).toHaveBeenCalledWith(regra, dp.usuarioId);
    expect((await app.request('/api/encargos/principais', postagem({ grupoId, campoId,
      inicio: regra.inicio, versaoEsperada: 0 }))).status).toBe(200);
    for (const invalido of [{ ...regra, percentual: -1 }, { ...regra, percentual: 1.12345 },
      { ...regra, bases: [] }, { ...regra, bases: [...regra.bases, ...regra.bases] },
      { ...regra, classificacao: 'desconto' }, { ...regra, autorId: 'forjado' }]) {
      expect((await app.request('/api/encargos/regras', postagem(invalido))).status).toBe(400);
    }
    expect(encargos.salvar).toHaveBeenCalledTimes(1);
  });
  it('informa conflitos sem expor mensagens internas do banco', async () => {
    const { app, encargos } = ambiente();
    encargos.salvar.mockRejectedValueOnce(new ErroEncargo('Atualize os dados.', 409));
    expect((await app.request('/api/encargos/regras', postagem(regra))).status).toBe(409);
    encargos.salvar.mockRejectedValueOnce(new Error('informacao-interna-sintetica'));
    const resposta = await app.request('/api/encargos/regras', postagem(regra));
    expect(resposta.status).toBe(500);
    expect(await resposta.text()).not.toContain('informacao-interna');
  });
});
