import { sql, type ConexaoFolha } from '@odontofolha/database';

type Transacao = Parameters<Parameters<ConexaoFolha['db']['transaction']>[0]>[0];
type Alteracao = {
  tipo: 'base' | 'excecao';
  ids: string[];
  inicio: { ano: number; mes: number };
};

/**
 * A abertura copia a base para um total mensal. Substitui somente essas cópias
 * e suas sucessoras, na mesma transação que gravou as novas versões do catálogo.
 * Sem lançamento, a consolidação já consulta o catálogo diretamente.
 */
export async function sincronizarBeneficios(
  tx: Transacao, { tipo, ids, inicio }: Alteracao, autor: string,
) {
  if (!ids.length) return;
  const primeiroMes = inicio.ano * 12 + inicio.mes;
  // O chamador já serializou o catálogo. Bloquear antes de ler os lançamentos
  // impede que fechamento ou edição manual concorra com a substituição.
  const meses = await tx.execute(sql`
    SELECT id FROM competencias WHERE fechada_em IS NULL
      AND ano * 12 + mes ${tipo === 'base' ? sql`>=` : sql`=`} ${primeiroMes}
    ORDER BY ano, mes FOR UPDATE
  `);
  if (!meses.rows.length) return;
  const bloqueados = JSON.stringify(meses.rows.map(m => m.id));

  const versoes = sql`SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)`;
  const origem = tipo === 'excecao' ? sql`
    SELECT id, competencia_id, vinculo_id, campo_id, valor_numerico, valor_textual
    FROM excecoes_beneficio WHERE id IN (${versoes})
  ` : sql`
    SELECT b.id, m.id AS competencia_id, b.vinculo_id, b.campo_id, b.valor_numerico, b.valor_textual
    FROM bases_beneficio b JOIN competencias m ON m.ano * 12 + m.mes >= ${primeiroMes}
    WHERE b.id IN (${versoes}) AND m.fechada_em IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM bases_beneficio posterior
        WHERE posterior.vinculo_id = b.vinculo_id AND posterior.campo_id = b.campo_id
          AND posterior.ano_inicio * 12 + posterior.mes_inicio > ${primeiroMes}
          AND posterior.ano_inicio * 12 + posterior.mes_inicio <= m.ano * 12 + m.mes
      )
      AND NOT EXISTS (
        SELECT 1 FROM excecoes_beneficio e WHERE e.competencia_id = m.id
          AND e.vinculo_id = b.vinculo_id AND e.campo_id = b.campo_id
      )
  `;
  // Na abertura, mês e lançamento recebem o mesmo now() transacional.
  // A comparação no PostgreSQL conserva a precisão original dos instantes.
  await tx.execute(sql`
    WITH origem AS (${origem}), substituidos AS (
      UPDATE lancamentos_competencia l SET vigente = false
      FROM origem o
      JOIN competencias m ON m.id = o.competencia_id AND m.fechada_em IS NULL
      JOIN campos_dinamicos d ON d.id = o.campo_id AND d.ativo
      JOIN grupos_dinamicos g ON g.id = d.grupo_id AND g.ativo AND g.origem = 'BENEFICIO'
      JOIN campos_competencia cc ON cc.competencia_id = m.id AND cc.campo_id = d.id
      JOIN vinculos_campos_competencia v ON v.competencia_id = m.id AND v.ativo
        AND v.campo_id = d.id AND v.vinculo_id = o.vinculo_id
      JOIN celulas_competencia c ON c.competencia_id = m.id AND c.campo_id = d.id
        AND c.vinculo_id = o.vinculo_id
      WHERE l.celula_id = c.id AND l.vigente AND l.modo = 'total'
        AND m.id IN (SELECT value::uuid FROM jsonb_array_elements_text(${bloqueados}::jsonb))
        AND (l.valor_numerico, l.valor_textual) IS DISTINCT FROM (o.valor_numerico, o.valor_textual)
        AND NOT EXISTS (
          SELECT 1 FROM lancamentos_competencia outro
          WHERE outro.celula_id = c.id AND outro.vigente AND outro.id <> l.id
        )
        AND ((l.criado_em = m.criada_em AND l.autor_id = m.criada_por AND NOT EXISTS (
          SELECT 1 FROM auditoria manual WHERE manual.competencia_id = m.id
            AND manual.entidade_id = l.id::text AND manual.acao IN ('LANCAMENTO_CRIADO', 'LANCAMENTO_SUBSTITUIDO')
        )) OR EXISTS (
          SELECT 1 FROM auditoria a WHERE a.competencia_id = m.id
            AND a.entidade = 'LANCAMENTO_BENEFICIO' AND a.entidade_id = l.id::text
            AND a.acao = 'BENEFICIO_SINCRONIZADO'
        ))
      RETURNING l.id, l.celula_id, m.id AS competencia_id, o.id AS origem_id,
        o.valor_numerico, o.valor_textual
    ), novos AS (
      INSERT INTO lancamentos_competencia (celula_id, modo, valor_numerico, valor_textual, autor_id)
      SELECT celula_id, 'total', valor_numerico, valor_textual, ${autor} FROM substituidos
      RETURNING id, celula_id
    ), auditados AS (
      INSERT INTO auditoria (usuario_id, competencia_id, entidade, entidade_id, acao, detalhes)
      SELECT ${autor}, s.competencia_id, 'LANCAMENTO_BENEFICIO', n.id::text, 'BENEFICIO_SINCRONIZADO',
        jsonb_build_object('anteriorId', s.id, 'origemId', s.origem_id)
      FROM novos n JOIN substituidos s ON s.celula_id = n.celula_id
      RETURNING competencia_id
    )
    UPDATE competencias SET revisao = revisao + 1 WHERE id IN (SELECT competencia_id FROM auditados)
  `);
}
