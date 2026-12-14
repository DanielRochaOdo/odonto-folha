import { Hono } from 'hono';
import { salvarEncargoSchema, salvarPrincipalSchema } from '@odontofolha/contracts';
import { ErroEncargo } from '../dominio/encargos';
import type { criarEncargosPostgres } from '../repositorios/encargos-postgres';
import type { DependenciasOperacionais, SessaoOperacional } from './operacionais';

export function criarRotasEncargos(deps: Pick<DependenciasOperacionais, 'autenticar'> & {
  encargos: ReturnType<typeof criarEncargosPostgres>;
}) {
  const app = new Hono<{ Variables: { sessao: SessaoOperacional } }>().basePath('/api');
  app.use('/encargos/*', async (c, next) => {
    const sessao = await deps.autenticar(c.req.raw.headers);
    if (!sessao) return c.json({ erro: 'Sessão necessária.' }, 401);
    if (sessao.perfil !== 'ADMIN' && sessao.perfil !== 'DP')
      return c.json({ erro: 'Somente DP/ADMIN pode configurar encargos.' }, 403);
    c.set('sessao', sessao); c.header('Cache-Control', 'no-store');
    await next();
  });
  app.onError((erro, c) => erro instanceof ErroEncargo
    ? c.json({ erro: erro.message }, erro.status)
    : c.json({ erro: 'Não foi possível concluir a operação de encargos.' }, 500));
  app.get('/encargos/catalogo', async c => c.json(await deps.encargos.carregar()));
  app.post('/encargos/regras', async c => {
    const dados = salvarEncargoSchema.safeParse(await c.req.json().catch(() => null));
    if (!dados.success) return c.json({ erro: 'Confira o nome, percentual, base e vigência do encargo.' }, 400);
    return c.json(await deps.encargos.salvar(dados.data, c.get('sessao').usuarioId));
  });
  app.post('/encargos/principais', async c => {
    const dados = salvarPrincipalSchema.safeParse(await c.req.json().catch(() => null));
    if (!dados.success) return c.json({ erro: 'Confira o campo principal e a vigência.' }, 400);
    return c.json(await deps.encargos.salvarPrincipal(dados.data, c.get('sessao').usuarioId));
  });
  return app;
}
