'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { campoPrincipalEncargo, competenciaEncargo, mesEncargoAtual, requisicaoEncargos,
  type CampoEncargo, type CatalogoEncargos } from '../encargos';

export default function CampoPrincipal({ grupoId, campos, aoSincronizar }: {
  grupoId: string; campos: CampoEncargo[]; aoSincronizar: () => Promise<void>;
}) {
  const [catalogo, setCatalogo] = useState<CatalogoEncargos | null>(null);
  const [aberto, setAberto] = useState(false), [ocupado, setOcupado] = useState(false);
  const [mes, setMes] = useState(mesEncargoAtual), [campoId, setCampoId] = useState('');
  const [erro, setErro] = useState(''), [aviso, setAviso] = useState('');
  useEffect(() => {
    let ativo = true;
    requisicaoEncargos<CatalogoEncargos>('catalogo').then(dados => { if (ativo) setCatalogo(dados); })
      .catch(() => { if (ativo) setErro('Não foi possível consultar o campo principal.'); });
    return () => { ativo = false; };
  }, []);
  const principal = catalogo ? campoPrincipalEncargo(grupoId, campos, catalogo, mes) : undefined;
  async function salvar(evento: FormEvent) {
    evento.preventDefault(); if (!catalogo || ocupado) return;
    setOcupado(true); setErro(''); setAviso('');
    try {
      await requisicaoEncargos('principais', { grupoId, campoId, inicio: competenciaEncargo(mes),
        versaoEsperada: catalogo.versao });
      setAberto(false); setAviso('Campo principal salvo.');
      try { setCatalogo(await requisicaoEncargos<CatalogoEncargos>('catalogo')); await aoSincronizar(); }
      catch { setErro('O campo principal foi salvo. Atualize a tela para conferir os dados.'); }
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível salvar o campo principal.'); }
    finally { setOcupado(false); }
  }
  return <section className="config-principal-grupo" aria-label="Campo principal para encargos">
    <div><strong>Valor principal para encargos</strong>
      <p>{catalogo ? principal?.nome ?? 'Defina qual campo monetário será usado pelos encargos.' : 'Consultando campo principal…'}</p></div>
    <button type="button" className="botao-secundario" disabled={!catalogo || ocupado}
      aria-expanded={aberto} onClick={() => { setCampoId(principal?.id ?? ''); setAberto(!aberto); setErro(''); }}>
      {aberto ? 'Cancelar' : 'Definir campo principal'}</button>
    {aberto && <form className="config-campos-form" onSubmit={salvar}>
      <label>Campo monetário principal<select required value={campoId} disabled={ocupado}
        onChange={evento => setCampoId(evento.target.value)}>
        <option value="">Selecione um campo</option>
        {campos.filter(campo => campo.grupoId === grupoId && campo.ativo && campo.tipo === 'moeda')
          .map(campo => <option key={campo.id} value={campo.id}>{campo.nome}</option>)}
      </select></label>
      <label>A partir da competência<input type="month" required min="2000-01" max="2200-12"
        value={mes} disabled={ocupado} onChange={evento => setMes(evento.target.value)} /></label>
      <button className="acao-principal" disabled={ocupado} type="submit">{ocupado ? 'Salvando…' : 'Salvar campo principal'}</button>
    </form>}
    {erro && <p role="alert" className="erro">{erro}</p>}
    {aviso && <p role="status" className="feedback">{aviso}</p>}
  </section>;
}
