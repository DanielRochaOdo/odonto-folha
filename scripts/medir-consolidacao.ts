import { performance } from 'node:perf_hooks';
import type { CampoDinamico, Funcionario } from '../packages/contracts/src/index';
import { abrirCompetencia } from '../apps/api/src/dominio/competencias';
import { catalogoVazio, consolidarComBeneficios } from '../apps/api/src/dominio/beneficios';

// Medição local com dados exclusivamente sintéticos. Não conecta ao banco.
// Executar: pnpm --filter @odontofolha/api exec tsx ../../scripts/medir-consolidacao.ts
const competencia = { ano: 2026, mes: 10 };
for (const quantidade of [100, 500, 1000]) {
  const funcionarios: Funcionario[] = Array.from({ length: quantidade }, (_, i) => ({
    id: `pessoa-${i}`, nome: `Pessoa sintética ${i}`, cpf: '00000000000',
    cargo: 'Cargo sintético', admissao: '2026-01-01', salarioContratual: 1000,
    empresaContratanteId: 'empresa-teste', empresaLotadoId: 'empresa-teste',
    setorLotacaoId: 'setor-teste', ativo: true,
  }));
  const campos: CampoDinamico[] = Array.from({ length: 20 }, (_, i) => ({
    id: `campo-${i}`, grupoId: `grupo-${i}`, grupoNome: `Grupo sintético ${i}`,
    nome: `Campo sintético ${i}`, origem: 'BENEFICIO', tipo: 'moeda',
    classificacao: 'provento', ordemGlobal: i, criadoEm: competencia,
  }));
  const vinculos = funcionarios.flatMap(f => campos.map(c => ({
    funcionarioId: f.id, campoId: c.id,
  })));
  const estado = abrirCompetencia({ competencia, funcionarios, campos, vinculos, gruposComissao: [] });
  const catalogo = catalogoVazio();
  catalogo.bases = vinculos.flatMap((v, i) => [1, 5, 10].map(mes => ({
    ...v, id: `base-${i}-${mes}`, inicio: { ano: 2026, mes }, valor: mes,
    criadaEm: '2026-01-01T00:00:00.000Z', autorId: 'autor-sintetico',
  })));
  const ativos = new Set(funcionarios.map(f => f.id));
  const duracoes: number[] = [];
  for (let repeticao = 0; repeticao < 4; repeticao++) {
    const inicio = performance.now();
    const resultado = consolidarComBeneficios(estado, catalogo, ativos);
    const duracao = performance.now() - inicio;
    if (resultado.abas[0]?.totalAritmetico !== quantidade * 1200)
      throw new Error('Resultado sintético inesperado');
    if (repeticao > 0) duracoes.push(duracao);
  }
  duracoes.sort((a, b) => a - b);
  console.log(JSON.stringify({ funcionarios: quantidade, campos: campos.length,
    versoes: catalogo.bases.length, medianaMs: Number(duracoes[1].toFixed(2)) }));
}
