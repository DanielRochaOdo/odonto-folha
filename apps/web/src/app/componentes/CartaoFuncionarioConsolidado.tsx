'use client';

import { PencilSquareIcon } from '@heroicons/react/24/outline';
import type { CampoDinamico, Consolidacao, Linha } from '../consolidacao';
import { formatarData } from '../datas';
import { atualizarMascaraComCursor, formatarCpf, mascaraFinal, prepararMascaraParaEdicao } from '../mascaras';

const dinheiro = (valor: number) => new Intl.NumberFormat('pt-BR',
  { style: 'currency', currency: 'BRL' }).format(valor);

type Props = {
  linha: Linha; consolidado: Consolidacao; editando: boolean; salvando: boolean;
  selecionado: boolean; aoSelecionar: (selecionado: boolean) => void;
  aoEditarValores: () => void; aoEditarVinculos: () => void;
  aoSalvar: (linha: Linha, campo: CampoDinamico, entrada: string) => Promise<void>;
};

export default function CartaoFuncionarioConsolidado({ linha, consolidado, editando,
  salvando, selecionado, aoSelecionar, aoEditarValores, aoEditarVinculos, aoSalvar }: Props) {
  const { funcionario } = linha;
  const camposIds = new Set(consolidado.vinculos.filter(v => v.funcionarioId === funcionario.id)
    .map(v => v.campoId));
  const atribuidos = consolidado.colunas.filter(c => camposIds.has(c.campoOrigemDesconto ?? c.id));
  const historicos = consolidado.colunas.filter(c => !camposIds.has(c.campoOrigemDesconto ?? c.id) &&
    linha.celulas[c.id]?.situacao === 'preenchido');
  const bloqueado = salvando || !!consolidado.fechadaEm;
  const grupos = [...new Set(atribuidos.map(campo => campo.grupoId))];

  function exibirCampo(campo: CampoDinamico, historico = false) {
    const celula = linha.celulas[campo.id];
    const valor = campo.campoOrigemDesconto
      ? String(consolidado.percentuaisDesconto[`${funcionario.id}:${campo.id}`] ?? '')
      : String(celula?.valor ?? '');
    const mascara = campo.campoOrigemDesconto ? 'percentual'
      : campo.tipo === 'moeda' || campo.tipo === 'percentual' ? campo.tipo : null;
    const valorExibido = campo.tipo === 'moeda' && typeof celula?.valor === 'number'
      ? dinheiro(celula.valor) : campo.tipo === 'data' ? formatarData(String(celula?.valor ?? ''))
        : campo.tipo === 'percentual' ? `${celula?.valor ?? ''}%` : String(celula?.valor ?? '');
    return <div className="campo-cartao-consolidado" key={campo.id}>
      {editando && !consolidado.fechadaEm && !historico ? <label>
        <span>{campo.nome}{campo.campoOrigemDesconto ? ' (%)' : ''}</span>
        <input key={`${consolidado.revisao}:${campo.id}`} className="editor-celula"
          aria-label={`${campo.grupoNome} · ${campo.nome}${campo.campoOrigemDesconto ? ' percentual' : ''} de ${funcionario.nome}`}
          type={campo.tipo === 'data' ? 'date' : campo.tipo === 'horario' ? 'time' : 'text'}
          inputMode={mascara ? 'decimal' : undefined}
          defaultValue={mascara ? mascaraFinal(valor, mascara) : valor} disabled={salvando}
          onFocus={evento => { if (mascara) prepararMascaraParaEdicao(evento.currentTarget); }}
          onChange={evento => { if (mascara) atualizarMascaraComCursor(evento.currentTarget, mascara); }}
          onBlur={evento => {
            const entrada = mascara ? mascaraFinal(evento.currentTarget.value, mascara) : evento.currentTarget.value;
            evento.currentTarget.value = entrada;
            void aoSalvar(linha, campo, entrada);
          }}
          onKeyDown={evento => {
            if (evento.key === 'Escape') {
              evento.currentTarget.value = mascara ? mascaraFinal(valor, mascara) : valor;
              evento.currentTarget.blur();
            }
            if (evento.key === 'Enter') evento.currentTarget.blur();
          }} />
      </label> : <>
        <span>{historico ? `${campo.grupoNome} · ${campo.nome}` : campo.nome}</span>
        {celula?.situacao === 'pendente' ? <strong className="pendente">Pendente</strong>
          : <strong>{valorExibido}</strong>}
      </>}
    </div>;
  }

  return <article className={`cartao-consolidado${editando ? ' em-edicao' : ''}`}
    aria-label={`Funcionário ${funcionario.nome}`}>
    <header className="cabecalho-cartao-consolidado">
      <input type="checkbox" aria-label={`Selecionar ${funcionario.nome}`}
        checked={selecionado} disabled={bloqueado}
        onChange={evento => aoSelecionar(evento.target.checked)} />
      <div>
        <h3>{funcionario.nome}</h3>
        <p>{consolidado.nomes.empresas[funcionario.empresaContratanteId] ?? 'Empresa não identificada'}
          {' · '}{consolidado.nomes.setores[funcionario.setorLotacaoId] ?? 'Setor não identificado'}</p>
      </div>
      <button type="button" className="botao-editar" disabled={bloqueado}
        aria-label={`Editar benefícios e comissões de ${funcionario.nome}`}
        title="Adicionar ou remover benefícios e comissões" aria-haspopup="dialog" onClick={aoEditarVinculos}>
        <PencilSquareIcon className="icone-inline" aria-hidden="true" />
      </button>
    </header>
    <details className="dados-cartao-consolidado">
      <summary>Dados cadastrais e salário</summary>
      <dl>
        <div><dt>Empresa de lotação</dt><dd>{consolidado.nomes.empresas[funcionario.empresaLotadoId] ?? 'Não identificada'}</dd></div>
        <div><dt>Cargo</dt><dd>{funcionario.cargo}</dd></div>
        <div><dt>CPF</dt><dd>{formatarCpf(funcionario.cpf)}</dd></div>
        <div><dt>Admissão</dt><dd>{formatarData(funcionario.admissao)}</dd></div>
        <div><dt>Salário contratual</dt><dd>{dinheiro(funcionario.salarioContratual)}</dd></div>
      </dl>
    </details>
    <div className="itens-cartao-consolidado">
      {grupos.map(grupoId => {
        const campos = atribuidos.filter(campo => campo.grupoId === grupoId);
        const grupo = campos[0];
        return <section key={grupoId} className="grupo-cartao-consolidado">
          <header><span>{grupo.origem === 'BENEFICIO' ? 'Benefício' : 'Comissão'}</span>
            <h4>{grupo.grupoNome}</h4></header>
          <div className="valores-cartao-consolidado">{campos.map(campo => exibirCampo(campo))}</div>
        </section>;
      })}
      {!atribuidos.length && <p className="vazio-cartao-consolidado">
        Nenhum benefício ou comissão atribuído nesta competência.
      </p>}
    </div>
    {historicos.length > 0 && <details className="historico-cartao-consolidado">
      <summary>Histórico de itens removidos ({historicos.length})</summary>
      <p>Estes lançamentos foram preservados e continuam compondo o total.</p>
      <div className="valores-cartao-consolidado">{historicos.map(campo => exibirCampo(campo, true))}</div>
    </details>}
    <footer className="rodape-cartao-consolidado">
      <div><span>Total aritmético</span><strong>{dinheiro(linha.totalAritmetico)}</strong>
        {linha.parcial && <span className="parcial">Parcial</span>}</div>
      {atribuidos.length > 0 && <button type="button" className="botao-secundario"
        disabled={bloqueado} aria-pressed={editando} onClick={aoEditarValores}>
        {editando ? 'Concluir edição' : 'Editar valores'}
      </button>}
    </footer>
  </article>;
}
