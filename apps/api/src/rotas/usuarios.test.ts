import { describe, expect, it, vi } from 'vitest';
import type { ConexaoFolha } from '@odontofolha/database';
import { criarRotasUsuarios } from './usuarios';
import type { SessaoOperacional } from './operacionais';

describe('Autenticação na listagem de usuários', () => {
  it('consulta a sessão uma vez e mantém o controle de perfil', async () => {
    const autenticar = vi.fn<() => Promise<SessaoOperacional | null>>(async () => ({
      usuarioId: 'gestor-sintetico', perfil: 'DP', centrosCustoIds: [],
    }));
    const query = vi.fn(async () => ({ rows: [] }));
    const app = criarRotasUsuarios({ autenticar, pool: { query } as unknown as ConexaoFolha['pool'] });
    expect((await app.request('/api/usuarios')).status).toBe(200);
    expect(autenticar).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledTimes(1);
    autenticar.mockResolvedValue({ usuarioId: 'setor-sintetico', perfil: 'CENTRO_CUSTO', centrosCustoIds: [] });
    expect((await app.request('/api/usuarios')).status).toBe(403);
    autenticar.mockResolvedValue(null);
    expect((await app.request('/api/usuarios', { method: 'POST' })).status).toBe(401);
    expect((await app.request('/api/usuarios/id', { method: 'PATCH' })).status).toBe(401);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
