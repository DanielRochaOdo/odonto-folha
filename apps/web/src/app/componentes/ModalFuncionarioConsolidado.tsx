'use client';

import { useEffect, useRef, useState } from 'react';
import { PencilSquareIcon, XMarkIcon } from '@heroicons/react/24/outline';
import type { CampoDinamico, Consolidacao, Linha } from '../consolidacao';
import { formatarData } from '../datas';
import { atualizarMascaraComCursor, formatarCpf, mascaraFinal, prepararMascaraParaEdicao } from '../mascaras';
import EditorVinculosFuncionario from './EditorVinculosFuncionario';

const dinheiro = (valor: number) => new Intl.NumberFormat('pt-BR',
  { style: 'currency', currency: 'BRL' }).format(valor);

type Props = {
  linha: Linha; consolidado: Consolidacao; competenciaId: string;
  salvando: boolean; erro: string; feedback: string;
  aoSalvar: (linha: Linha, campo: CampoDinamico, entrada: string) => Promise<void>;
  aoAtualizar: () => Promise<void>; aoFechar: () => void;
};

export default function ModalFuncionarioConsolidado({ linha, consolidado, competenciaId,
  salvando, erro, feedback, aoSalvar, aoAtualizar, aoFechar }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const botaoVinculos = useRef<HTMLButtonElement>(null);
  const operacaoVinculos = useRef(false);
  const [vinculosOcupados, setVinculosOcupados] = useState(false);
  const [editando, setEditando] = useState(false);
  const [editandoVinculos, setEditandoVinculos] = useState(false);
  const { funcionario } = linha;
  const camposIds = new Set(consolidado.vinculos.filter(v => v.funcionarioId === funcionario.id).map(v => v.campoId));
  const atribuidos = consolidado.colunas.filter(c => camposIds.has(c.campoOrigemDesconto ?? c.id));
  const historicos = consolidado.colunas.filter(c => !camposIds.has(c.campoOrigemDesconto ?? c.id) &&
    linha.celulas[c.id]?.situacao === 'preenchido');
  const grupos = [...new Set(atribuidos.map(campo => campo.grupoId))];
  const bloqueado = salvando || vinculosOcupados;

  useEffect(() => {
    const gatilho = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const elemento = dialogo.current;
    elemento?.showModal();
    return () => { elemento?.close(); gatilho?.focus(); };
  }, []);

  function voltarAosDetalhes() {
    setEditandoVinculos(false);
    botaoVinculos.current?.focus();
  }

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
              evento.preventDefault(); evento.stopPropagation();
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

  return <dialog ref={dialogo} className="config-modal modal-funcionario-consolidado"
    aria-labelledby="titulo-funcionario-consolidado" aria-describedby="descricao-funcionario-consolidado"
    onCancel={evento => {
      evento.preventDefault();
      if (salvando || operacaoVinculos.current) return;
      if (editandoVinculos) voltarAosDetalhes(); else aoFechar();
    }}>
    <header className="cabecalho-modal-funcionario">
      <div><span className="sobre">Funcionário</span>
        <h3 id="titulo-funcionario-consolidado">{funcionario.nome}</h3>
        <p id="descricao-funcionario-consolidado">Competência {String(consolidado.competencia.mes).padStart(2, '0')}/{consolidado.competencia.ano}
          {' · '}{consolidado.fechadaEm ? 'Fechada · somente consulta' : 'Aberta'}</p>
      </div>
      <button autoFocus type="button" className="config-modal-fechar" disabled={bloqueado}
        aria-label="Fechar detalhes do funcionário" onClick={aoFechar}>
        <XMarkIcon className="icone-inline" aria-hidden="true" />
      </button>
    </header>
    <div className="corpo-modal-funcionario">
      <div className="acoes-modal-funcionario">
        <button ref={botaoVinculos} type="button" className="botao-secundario"
          disabled={bloqueado || !!consolidado.fechadaEm} aria-expanded={editandoVinculos}
          onClick={() => { setEditando(false); setEditandoVinculos(atual => !atual); }}>
          <PencilSquareIcon className="icone-inline" aria-hidden="true" />
          {editandoVinculos ? 'Voltar aos detalhes' : 'Editar benefícios e comissões'}
        </button>
        {!editandoVinculos && atribuidos.length > 0 && <button type="button" className="botao-secundario"
          disabled={bloqueado || !!consolidado.fechadaEm} aria-pressed={editando}
          onClick={() => setEditando(atual => !atual)}>{editando ? 'Concluir edição de valores' : 'Editar valores'}</button>}
      </div>
      {editandoVinculos ? <EditorVinculosFuncionario funcionario={funcionario} competenciaId={competenciaId}
        consolidado={consolidado} aoFechar={voltarAosDetalhes} aoAtualizar={aoAtualizar}
        aoOcupar={ocupado => { operacaoVinculos.current = ocupado; setVinculosOcupados(ocupado); }} /> : <>
        {erro && <p role="alert" className="erro">{erro}</p>}
        {feedback && <p role="status" className="feedback">{feedback}</p>}
        {editando && <p className="ajuda-modal-funcionario">Os valores são salvos ao sair de cada campo.</p>}
        <section className="cadastro-modal-funcionario" aria-label="Dados cadastrais">
          <h4>Dados cadastrais</h4>
          <dl>
            <div><dt>Empresa contratante</dt><dd>{consolidado.nomes.empresas[funcionario.empresaContratanteId] ?? 'Não identificada'}</dd></div>
            <div><dt>Empresa de lotação</dt><dd>{consolidado.nomes.empresas[funcionario.empresaLotadoId] ?? 'Não identificada'}</dd></div>
            <div><dt>Setor de lotação</dt><dd>{consolidado.nomes.setores[funcionario.setorLotacaoId] ?? 'Não identificado'}</dd></div>
            <div><dt>Cargo</dt><dd>{funcionario.cargo}</dd></div>
            <div><dt>CPF</dt><dd>{formatarCpf(funcionario.cpf)}</dd></div>
            <div><dt>Admissão</dt><dd>{formatarData(funcionario.admissao)}</dd></div>
            <div><dt>Salário contratual</dt><dd>{dinheiro(funcionario.salarioContratual)}</dd></div>
          </dl>
        </section>
        <section aria-label="Benefícios e comissões atribuídos">
          <h4>Benefícios e comissões</h4>
          <div className="grupos-modal-funcionario">{grupos.map(grupoId => {
            const campos = atribuidos.filter(campo => campo.grupoId === grupoId);
            const grupo = campos[0];
            return <section key={grupoId} className="grupo-cartao-consolidado">
              <header><span>{grupo.origem === 'BENEFICIO' ? 'Benefício' : 'Comissão'}</span>
                <h5>{grupo.grupoNome}</h5></header>
              <div className="valores-cartao-consolidado">{campos.map(campo => exibirCampo(campo))}</div>
            </section>;
          })}</div>
          {!atribuidos.length && <p className="vazio-cartao-consolidado">Nenhum benefício ou comissão atribuído nesta competência.</p>}
        </section>
        {consolidado.encargos.length > 0 && <section aria-label="Encargos calculados">
          <h4>Encargos</h4>
          <div className="valores-cartao-consolidado">{consolidado.encargos.map(encargo => {
            const resultado = linha.encargos[encargo.id];
            return <div className="campo-cartao-consolidado" key={encargo.id}>
              <span>{encargo.nome} · {encargo.percentual.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%</span>
              <strong>{typeof resultado?.valor === 'number' ? dinheiro(resultado.valor)
                : resultado?.situacao === 'pendente' ? 'Pendente' : 'Não aplicável'}</strong>
              {resultado?.situacao === 'pendente' && typeof resultado.valor === 'number' &&
                <small className="parcial">Parcial</small>}
              {resultado?.base !== null && resultado?.base !== undefined && <small>Base: {dinheiro(resultado.base)}</small>}
            </div>;
          })}</div>
        </section>}
        {historicos.length > 0 && <details className="historico-cartao-consolidado">
          <summary>Histórico de itens removidos ({historicos.length})</summary>
          <p>Estes lançamentos foram preservados e continuam compondo o total.</p>
          <div className="valores-cartao-consolidado">{historicos.map(campo => exibirCampo(campo, true))}</div>
        </details>}
      </>}
    </div>
    <footer className="rodape-modal-funcionario">
      <div><span>Total aritmético</span><strong>{dinheiro(linha.totalAritmetico)}</strong>
        {linha.parcial && <span className="parcial">Parcial</span>}</div>
      <div><span>Custo funcionário</span><strong>{dinheiro(linha.custoFuncionario)}</strong>
        {linha.custoParcial && <span className="parcial">Parcial</span>}</div>
      <button type="button" className="botao-secundario" disabled={bloqueado} onClick={aoFechar}>Fechar</button>
    </footer>
  </dialog>;
}
