import {
  pgTable, uuid, text, varchar, boolean, integer, bigint, timestamp,
  date, numeric, jsonb, primaryKey, uniqueIndex, index, check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/** Esquema do domínio. Better Auth gera suas tabelas separadamente. */
export const empresas = pgTable('empresas', {
  id: uuid('id').defaultRandom().primaryKey(),
  nome: text('nome').notNull().unique(),
  ativa: boolean('ativa').notNull().default(true),
  criadaEm: timestamp('criada_em', { withTimezone: true }).notNull().defaultNow(),
});
export const setores = pgTable('setores', {
  id: uuid('id').defaultRandom().primaryKey(),
  nome: text('nome').notNull().unique(),
  ativo: boolean('ativo').notNull().default(true),
});
export const centrosCusto = pgTable('centros_custo', {
  id: uuid('id').defaultRandom().primaryKey(),
  nome: text('nome').notNull().unique(),
  ativo: boolean('ativo').notNull().default(true),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});
export const pessoas = pgTable('pessoas', {
  id: uuid('id').defaultRandom().primaryKey(),
  cpf: varchar('cpf', { length: 11 }).notNull().unique(),
  nome: text('nome').notNull(),
  criadaEm: timestamp('criada_em', { withTimezone: true }).notNull().defaultNow(),
}, () => [check('pessoas_cpf_formato', sql.raw("cpf ~ '^[0-9]{11}$'"))]);
export const vinculosEmpregaticios = pgTable('vinculos_empregaticios', {
  id: uuid('id').defaultRandom().primaryKey(),
  pessoaId: uuid('pessoa_id').notNull().references(() => pessoas.id),
  empresaContratanteId: uuid('empresa_contratante_id').notNull().references(() => empresas.id),
  empresaLotadoId: uuid('empresa_lotado_id').notNull().references(() => empresas.id),
  setorLotacaoId: uuid('setor_lotacao_id').notNull().references(() => setores.id),
  cargo: text('cargo').notNull(),
  admissao: date('admissao').notNull(),
  salarioContratual: numeric('salario_contratual', { precision: 18, scale: 2 }).notNull(),
  ativo: boolean('ativo').notNull().default(true),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('vinculos_pessoa_idx').on(t.pessoaId),
  check('vinculos_salario_valido', sql.raw('salario_contratual >= 0')),
  uniqueIndex('vinculo_ativo_pessoa_unico').on(t.pessoaId).where(sql`${t.ativo} = true`)]);
export const movimentacoesVinculo = pgTable('movimentacoes_vinculo', {
  id: uuid('id').defaultRandom().primaryKey(),
  vinculoId: uuid('vinculo_id').notNull().references(() => vinculosEmpregaticios.id),
  anoVigencia: integer('ano_vigencia').notNull(),
  mesVigencia: integer('mes_vigencia').notNull(),
  empresaContratanteId: uuid('empresa_contratante_id').notNull().references(() => empresas.id),
  empresaLotadoId: uuid('empresa_lotado_id').notNull().references(() => empresas.id),
  setorLotacaoId: uuid('setor_lotacao_id').notNull().references(() => setores.id),
  cargo: text('cargo').notNull(),
  salarioContratual: numeric('salario_contratual', { precision: 18, scale: 2 }).notNull(),
  autorId: text('autor_id').notNull(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('movimentacoes_vigencia_idx').on(t.vinculoId, t.anoVigencia, t.mesVigencia)]);
export const competencias = pgTable('competencias', {
  id: uuid('id').defaultRandom().primaryKey(),
  ano: integer('ano').notNull(),
  mes: integer('mes').notNull(),
  revisao: bigint('revisao', { mode: 'number' }).notNull().default(0),
  criadaEm: timestamp('criada_em', { withTimezone: true }).notNull().defaultNow(),
  criadaPor: text('criada_por').notNull(),
  fechadaEm: timestamp('fechada_em', { withTimezone: true }),
  fechadaPor: text('fechada_por'),
  fechadaComPendencias: boolean('fechada_com_pendencias').notNull().default(false),
}, t => [uniqueIndex('competencias_ano_mes').on(t.ano, t.mes),
  check('competencias_mes_valido', sql.raw('mes BETWEEN 1 AND 12'))]);
export const funcionariosCompetencia = pgTable('funcionarios_competencia', {
  competenciaId: uuid('competencia_id').notNull().references(() => competencias.id),
  vinculoId: uuid('vinculo_id').notNull().references(() => vinculosEmpregaticios.id),
  empresaContratanteId: uuid('empresa_contratante_id').notNull().references(() => empresas.id),
  empresaLotadoId: uuid('empresa_lotado_id').notNull().references(() => empresas.id),
  setorLotacaoId: uuid('setor_lotacao_id').notNull().references(() => setores.id),
  cpf: varchar('cpf', { length: 11 }).notNull(),
  nome: text('nome').notNull(),
  cargo: text('cargo').notNull(),
  admissao: date('admissao').notNull(),
  salarioContratual: numeric('salario_contratual', { precision: 18, scale: 2 }).notNull(),
}, t => [primaryKey({ columns: [t.competenciaId, t.vinculoId] })]);
export const gruposDinamicos = pgTable('grupos_dinamicos', {
  id: uuid('id').defaultRandom().primaryKey(),
  nome: text('nome').notNull(),
  origem: text('origem', { enum: ['BENEFICIO', 'COMISSAO'] }).notNull(),
  responsavel: text('responsavel').notNull().default('NENHUM'),
  centroCustoId: uuid('centro_custo_id').references(() => centrosCusto.id),
  ativo: boolean('ativo').notNull().default(true),
});
/**
 * Associação permanente do vínculo empregatício à configuração do grupo.
 * Independe da existência de competências e não altera snapshots históricos.
 */
export const vinculosGrupos = pgTable('vinculos_grupos', {
  grupoId: uuid('grupo_id').notNull().references(() => gruposDinamicos.id),
  vinculoId: uuid('vinculo_id').notNull().references(() => vinculosEmpregaticios.id),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.grupoId, t.vinculoId] }),
  index('vinculos_grupos_funcionario_idx').on(t.vinculoId)]);

export const camposDinamicos = pgTable('campos_dinamicos', {
  id: uuid('id').defaultRandom().primaryKey(),
  grupoId: uuid('grupo_id').notNull().references(() => gruposDinamicos.id),
  nome: text('nome').notNull(),
  tipo: text('tipo', { enum: ['moeda', 'percentual', 'data', 'horario'] }).notNull(),
  classificacao: text('classificacao', { enum: ['provento', 'desconto', 'informativo'] }).notNull(),
  ordemGlobal: bigint('ordem_global', { mode: 'number' }).generatedAlwaysAsIdentity().notNull().unique(),
  anoCriacao: integer('ano_criacao').notNull(),
  mesCriacao: integer('mes_criacao').notNull(),
  ativo: boolean('ativo').notNull().default(true),
});
export const camposCompetencia = pgTable('campos_competencia', {
  competenciaId: uuid('competencia_id').notNull().references(() => competencias.id),
  campoId: uuid('campo_id').notNull().references(() => camposDinamicos.id),
  visivelHistorico: boolean('visivel_historico').notNull().default(true),
  edicaoBloqueada: boolean('edicao_bloqueada').notNull().default(false),
}, t => [primaryKey({ columns: [t.competenciaId, t.campoId] })]);
export const vinculosCamposCompetencia = pgTable('vinculos_campos_competencia', {
  competenciaId: uuid('competencia_id').notNull().references(() => competencias.id),
  vinculoId: uuid('vinculo_id').notNull().references(() => vinculosEmpregaticios.id),
  campoId: uuid('campo_id').notNull().references(() => camposDinamicos.id),
  ativo: boolean('ativo').notNull().default(true),
}, t => [primaryKey({ columns: [t.competenciaId, t.vinculoId, t.campoId] })]);
export const celulasCompetencia = pgTable('celulas_competencia', {
  id: uuid('id').defaultRandom().primaryKey(),
  competenciaId: uuid('competencia_id').notNull().references(() => competencias.id),
  vinculoId: uuid('vinculo_id').notNull().references(() => vinculosEmpregaticios.id),
  campoId: uuid('campo_id').notNull().references(() => camposDinamicos.id),
  modo: text('modo', { enum: ['total', 'parcela'] }),
  versao: bigint('versao', { mode: 'number' }).notNull().default(0),
}, t => [uniqueIndex('celulas_uma_por_funcionario').on(t.competenciaId, t.vinculoId, t.campoId)]);
export const lancamentosCompetencia = pgTable('lancamentos_competencia', {
  id: uuid('id').defaultRandom().primaryKey(),
  celulaId: uuid('celula_id').notNull().references(() => celulasCompetencia.id),
  modo: text('modo', { enum: ['total', 'parcela'] }).notNull(),
  valorNumerico: numeric('valor_numerico', { precision: 18, scale: 4 }),
  valorTextual: text('valor_textual'),
  vigente: boolean('vigente').notNull().default(true),
  autorId: text('autor_id').notNull(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('lancamentos_celula_idx').on(t.celulaId, t.vigente),
  check('lancamentos_um_valor', sql.raw('num_nonnulls(valor_numerico, valor_textual) = 1'))]);
export const basesBeneficio = pgTable('bases_beneficio', {
  id: uuid('id').defaultRandom().primaryKey(),
  vinculoId: uuid('vinculo_id').notNull().references(() => vinculosEmpregaticios.id),
  campoId: uuid('campo_id').notNull().references(() => camposDinamicos.id),
  anoInicio: integer('ano_inicio').notNull(),
  mesInicio: integer('mes_inicio').notNull(),
  valorNumerico: numeric('valor_numerico', { precision: 18, scale: 4 }),
  valorTextual: text('valor_textual'),
  autorId: text('autor_id').notNull(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('bases_beneficio_vigencia_idx').on(t.vinculoId, t.campoId, t.anoInicio, t.mesInicio)]);
export const excecoesBeneficio = pgTable('excecoes_beneficio', {
  id: uuid('id').defaultRandom().primaryKey(),
  competenciaId: uuid('competencia_id').notNull().references(() => competencias.id),
  vinculoId: uuid('vinculo_id').notNull().references(() => vinculosEmpregaticios.id),
  campoId: uuid('campo_id').notNull().references(() => camposDinamicos.id),
  valorNumerico: numeric('valor_numerico', { precision: 18, scale: 4 }),
  valorTextual: text('valor_textual'),
  autorId: text('autor_id').notNull(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('excecoes_beneficio_competencia_idx').on(t.competenciaId, t.vinculoId, t.campoId)]);
/** Regras versionadas: cada alteração só passa a valer a partir da competência informada. */
export const regrasDescontoBeneficio = pgTable('regras_desconto_beneficio', {
  id: uuid('id').defaultRandom().primaryKey(),
  campoOrigemId: uuid('campo_origem_id').notNull().references(() => camposDinamicos.id),
  campoDescontoId: uuid('campo_desconto_id').notNull(),
  nomeColuna: text('nome_coluna').notNull(),
  percentualPadrao: numeric('percentual_padrao', { precision: 9, scale: 4 }).notNull(),
  anoInicio: integer('ano_inicio').notNull(),
  mesInicio: integer('mes_inicio').notNull(),
  ativo: boolean('ativo').notNull(),
  autorId: text('autor_id').notNull(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('regras_desconto_beneficio_vigencia_idx')
  .on(t.campoOrigemId, t.anoInicio, t.mesInicio),
  check('regras_desconto_beneficio_percentual_valido', sql.raw('percentual_padrao BETWEEN 0 AND 100')),
  check('regras_desconto_beneficio_mes_valido', sql.raw('mes_inicio BETWEEN 1 AND 12'))]);
/** Percentuais individuais recorrentes, também append-only e com vigência própria. */
export const percentuaisDescontoBeneficio = pgTable('percentuais_desconto_beneficio', {
  id: uuid('id').defaultRandom().primaryKey(),
  campoOrigemId: uuid('campo_origem_id').notNull().references(() => camposDinamicos.id),
  vinculoId: uuid('vinculo_id').notNull().references(() => vinculosEmpregaticios.id),
  percentual: numeric('percentual', { precision: 9, scale: 4 }).notNull(),
  anoInicio: integer('ano_inicio').notNull(),
  mesInicio: integer('mes_inicio').notNull(),
  autorId: text('autor_id').notNull(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('percentuais_desconto_beneficio_vigencia_idx')
  .on(t.campoOrigemId, t.vinculoId, t.anoInicio, t.mesInicio),
  check('percentuais_desconto_beneficio_percentual_valido', sql.raw('percentual BETWEEN 0 AND 100')),
  check('percentuais_desconto_beneficio_mes_valido', sql.raw('mes_inicio BETWEEN 1 AND 12'))]);
export const enviosComissoes = pgTable('envios_comissoes', {
  competenciaId: uuid('competencia_id').notNull().references(() => competencias.id),
  grupoId: uuid('grupo_id').notNull().references(() => gruposDinamicos.id),
  responsavel: text('responsavel').notNull(),
  centroCustoId: uuid('centro_custo_id').references(() => centrosCusto.id),
  concluido: boolean('concluido').notNull().default(false),
  concluidoEm: timestamp('concluido_em', { withTimezone: true }),
  concluidoPor: text('concluido_por'),
}, t => [primaryKey({ columns: [t.competenciaId, t.grupoId] })]);
export const usuariosPerfis = pgTable('usuarios_perfis', {
  usuarioId: text('usuario_id').primaryKey(),
  perfil: text('perfil', { enum: ['ADMIN', 'DP', 'CENTRO_CUSTO'] }).notNull(),
  centroCustoId: uuid('centro_custo_id').references(() => centrosCusto.id),
  ativo: boolean('ativo').notNull().default(true),
}, t => [index('usuarios_perfis_centro_idx').on(t.centroCustoId)]);
export const usuariosEmpresas = pgTable('usuarios_empresas', {
  usuarioId: text('usuario_id').notNull().references(() => usuariosPerfis.usuarioId),
  empresaId: uuid('empresa_id').notNull().references(() => empresas.id),
}, t => [primaryKey({ columns: [t.usuarioId, t.empresaId] })]);
export const auditoria = pgTable('auditoria', {
  id: uuid('id').defaultRandom().primaryKey(),
  usuarioId: text('usuario_id').notNull(),
  competenciaId: uuid('competencia_id').references(() => competencias.id),
  entidade: text('entidade').notNull(),
  entidadeId: text('entidade_id').notNull(),
  acao: text('acao').notNull(),
  detalhes: jsonb('detalhes').notNull().default(sql.raw("'{}'::jsonb")),
  ocorridoEm: timestamp('ocorrido_em', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('auditoria_competencia_idx').on(t.competenciaId, t.ocorridoEm)]);

/** Identidade estável; nome, percentual e bases pertencem às versões por competência. */
export const encargos = pgTable('encargos', {
  id: uuid('id').primaryKey(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});
export const regrasEncargo = pgTable('regras_encargo', {
  id: uuid('id').defaultRandom().primaryKey(),
  encargoId: uuid('encargo_id').notNull().references(() => encargos.id),
  nome: text('nome').notNull(),
  percentual: numeric('percentual', { precision: 12, scale: 4 }).notNull(),
  anoInicio: integer('ano_inicio').notNull(),
  mesInicio: integer('mes_inicio').notNull(),
  ativo: boolean('ativo').notNull(),
  revisao: bigint('revisao', { mode: 'number' }).notNull().unique(),
  autorId: text('autor_id').notNull(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('regras_encargo_vigencia_idx').on(t.encargoId, t.anoInicio, t.mesInicio),
  check('regras_encargo_percentual_valido', sql.raw('percentual >= 0')),
  check('regras_encargo_vigencia_valida', sql.raw('ano_inicio BETWEEN 2000 AND 2200 AND mes_inicio BETWEEN 1 AND 12'))]);
export const basesEncargo = pgTable('bases_encargo', {
  id: uuid('id').defaultRandom().primaryKey(),
  regraId: uuid('regra_id').notNull().references(() => regrasEncargo.id),
  grupoId: uuid('grupo_id').references(() => gruposDinamicos.id),
  encargoBaseId: uuid('encargo_base_id').references(() => encargos.id),
}, t => [uniqueIndex('bases_encargo_grupo_unico').on(t.regraId, t.grupoId),
  uniqueIndex('bases_encargo_encargo_unico').on(t.regraId, t.encargoBaseId),
  check('bases_encargo_uma_origem', sql.raw('num_nonnulls(grupo_id, encargo_base_id) = 1'))]);
export const principaisGrupo = pgTable('principais_grupo', {
  id: uuid('id').defaultRandom().primaryKey(),
  grupoId: uuid('grupo_id').notNull().references(() => gruposDinamicos.id),
  campoId: uuid('campo_id').notNull().references(() => camposDinamicos.id),
  anoInicio: integer('ano_inicio').notNull(),
  mesInicio: integer('mes_inicio').notNull(),
  revisao: bigint('revisao', { mode: 'number' }).notNull().unique(),
  autorId: text('autor_id').notNull(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('principais_grupo_vigencia_idx').on(t.grupoId, t.anoInicio, t.mesInicio),
  check('principais_grupo_vigencia_valida', sql.raw('ano_inicio BETWEEN 2000 AND 2200 AND mes_inicio BETWEEN 1 AND 12'))]);
