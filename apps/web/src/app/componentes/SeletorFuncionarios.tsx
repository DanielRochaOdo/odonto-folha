'use client';

import { useId, type Dispatch, type SetStateAction } from 'react';

export type FuncionarioSelecionavel = {
  id: string; nome: string; ativo: boolean;
  empresaContratanteId: string; setorLotacaoId: string;
};
export type OpcaoCadastroFuncionario = { id: string; nome: string };
export type FiltrosFuncionarios = {
  busca: string; empresaContratanteId: string; setorLotacaoId: string;
};
export const filtrosFuncionariosVazios: FiltrosFuncionarios = {
  busca: '', empresaContratanteId: '', setorLotacaoId: '',
};

type Propriedades = {
  funcionarios: FuncionarioSelecionavel[];
  empresas: OpcaoCadastroFuncionario[];
  setores: OpcaoCadastroFuncionario[];
  filtros: FiltrosFuncionarios;
  aoFiltrar: (filtros: FiltrosFuncionarios) => void;
  selecionados: string[];
  aoSelecionar: Dispatch<SetStateAction<string[]>>;
  desativado: boolean;
  focoInicial?: boolean;
  classeLista?: string;
};

export default function SeletorFuncionarios({ funcionarios, empresas, setores,
  filtros, aoFiltrar, selecionados, aoSelecionar, desativado,
  focoInicial = false, classeLista = '' }: Propriedades) {
  const id = useId();
  const busca = filtros.busca.trim().toLocaleLowerCase('pt-BR');
  const filtrados = funcionarios.filter(funcionario =>
    (!filtros.empresaContratanteId || funcionario.empresaContratanteId === filtros.empresaContratanteId) &&
    (!filtros.setorLotacaoId || funcionario.setorLotacaoId === filtros.setorLotacaoId) &&
    funcionario.nome.toLocaleLowerCase('pt-BR').includes(busca));
  const idsFiltrados = new Set(filtrados.map(funcionario => funcionario.id));
  const idsSelecionados = new Set(selecionados);
  const selecionadosVisiveis = filtrados.filter(funcionario => idsSelecionados.has(funcionario.id)).length;
  const selecionadosOcultos = selecionados.length - selecionadosVisiveis;
  const empresasPorId = new Map(empresas.map(empresa => [empresa.id, empresa.nome]));
  const setoresPorId = new Map(setores.map(setor => [setor.id, setor.nome]));

  return (
    <div className="config-seletor-funcionarios">
      <div className="config-campos-form config-filtros-funcionarios">
        <label htmlFor={id + '-empresa'}>Empresa contratante
          <select id={id + '-empresa'} value={filtros.empresaContratanteId} disabled={desativado}
            onChange={evento => aoFiltrar({ ...filtros, empresaContratanteId: evento.target.value })}>
            <option value="">Todas as empresas</option>
            {empresas.map(empresa => <option key={empresa.id} value={empresa.id}>{empresa.nome}</option>)}
          </select>
        </label>
        <label htmlFor={id + '-setor'}>Setor de lotação
          <select id={id + '-setor'} value={filtros.setorLotacaoId} disabled={desativado}
            onChange={evento => aoFiltrar({ ...filtros, setorLotacaoId: evento.target.value })}>
            <option value="">Todos os setores</option>
            {setores.map(setor => <option key={setor.id} value={setor.id}>{setor.nome}</option>)}
          </select>
        </label>
        <label htmlFor={id + '-busca'}>Buscar funcionário
          <input id={id + '-busca'} type="search" autoFocus={focoInicial} autoComplete="off"
            value={filtros.busca} disabled={desativado} placeholder="Digite o nome"
            onChange={evento => aoFiltrar({ ...filtros, busca: evento.target.value })} />
        </label>
      </div>
      <div className="config-selecao-todos">
        <span role="status">
          {filtrados.length} resultado(s) · {selecionados.length} selecionado(s)
          {selecionadosOcultos > 0 && <small className="config-selecionados-ocultos">
            {selecionadosOcultos} selecionado(s) fora dos filtros atuais
          </small>}
        </span>
        <button type="button" className="botao-secundario"
          disabled={desativado || selecionadosVisiveis === filtrados.length}
          onClick={() => aoSelecionar(atual => [...new Set([...atual, ...idsFiltrados])])}>
          Marcar todos os resultados
        </button>
        <button type="button" className="botao-secundario"
          disabled={desativado || selecionadosVisiveis === 0}
          onClick={() => aoSelecionar(atual => atual.filter(funcionarioId => !idsFiltrados.has(funcionarioId)))}>
          Desmarcar resultados
        </button>
        <button type="button" className="botao-secundario" disabled={desativado || selecionados.length === 0}
          onClick={() => aoSelecionar([])}>Limpar seleção</button>
      </div>
      <div className={'config-checklist ' + classeLista} role="group" aria-label="Selecionar funcionários">
        {filtrados.map(funcionario => (
          <label key={funcionario.id} className="config-item-funcionario">
            <input type="checkbox" checked={idsSelecionados.has(funcionario.id)} disabled={desativado}
              onChange={evento => {
                const marcado = evento.target.checked;
                aoSelecionar(atual => marcado ? [...new Set([...atual, funcionario.id])]
                  : atual.filter(funcionarioId => funcionarioId !== funcionario.id));
              }} />
            <span>{funcionario.nome}{funcionario.ativo ? '' : ' (inativo)'}
              <small>{empresasPorId.get(funcionario.empresaContratanteId) ?? 'Empresa não identificada'}
                {' · '}{setoresPorId.get(funcionario.setorLotacaoId) ?? 'Setor não identificado'}</small>
            </span>
          </label>
        ))}
        {filtrados.length === 0 && <p className="config-sem-vinculos">
          Nenhum funcionário disponível com os filtros informados.
        </p>}
      </div>
    </div>
  );
}
