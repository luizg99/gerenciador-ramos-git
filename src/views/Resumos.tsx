import { useEffect, useState } from 'react';
import { MODELOS } from '../models/resumos/modelos';
import { percentual } from '../models/resumos/tela';
import { MODELO_PADRAO, type OpcoesProcessar, type Progresso, type ResultadoLote } from '../models/resumos/tipos';

type Aviso = { tipo: 'ok' | 'erro'; texto: string };
type Edicao = { key: string; titulo_curto: string; problema: string; solucao_entregue: string; impacto_negocio: string };
const limpar = (erro: unknown) => (erro as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

// Tela escondida (ver acesso restrito): lê as chaves, processa o lote no processo principal e exporta o ZIP para a IA dos slides.
export function Resumos() {
  const [texto, setTexto] = useState('');
  const [chaves, setChaves] = useState<{ key: string; marcada: boolean }[]>([]);
  const [modelo, setModelo] = useState<string>(() => { const salvo = localStorage.getItem('resumos-modelo'); return MODELOS.some(m => m.id === salvo) ? salvo! : MODELO_PADRAO; });
  const escolherModelo = (id: string) => { setModelo(id); localStorage.setItem('resumos-modelo', id); };
  const [ignorar, setIgnorar] = useState(true);
  const [resultado, setResultado] = useState<ResultadoLote | null>(null);
  const [progresso, setProgresso] = useState<Progresso | null>(null);
  const [trabalhando, setTrabalhando] = useState(false);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [edicao, setEdicao] = useState<Edicao | null>(null);
  useEffect(() => window.gitManager.onResumosProgresso(setProgresso), []);

  const definirChaves = (novas: string[]) => {
    setChaves(novas.map(key => ({ key, marcada: true })));
    setAviso(novas.length ? { tipo: 'ok', texto: `${novas.length} ${novas.length === 1 ? 'chave encontrada' : 'chaves encontradas'}. Confirme ou remova antes de processar.` } : { tipo: 'erro', texto: 'Nenhuma chave DDVENDAS encontrada.' });
  };
  const executar = async (acao: () => Promise<void>) => {
    setTrabalhando(true); setAviso(null);
    try { await acao(); } catch (erro) { setAviso({ tipo: 'erro', texto: limpar(erro) }); } finally { setTrabalhando(false); }
  };
  const escolherArquivo = () => executar(async () => { const { chaves: achadas } = await window.gitManager.resumosEscolherArquivo(); if (achadas.length) definirChaves(achadas); });
  const usarTexto = () => executar(async () => definirChaves((await window.gitManager.resumosExtrairTexto(texto)).chaves));
  const marcadas = chaves.filter(c => c.marcada).map(c => c.key);
  const processar = (extra: Partial<OpcoesProcessar> = {}) => executar(async () => {
    setProgresso({ total: marcadas.length, feitas: 0, erros: 0, atual: [] }); setEdicao(null);
    const lote = await window.gitManager.resumosProcessar({ chaves: marcadas, ignorarRegressivo: ignorar, reprocessar: false, modelo: modelo.trim() || MODELO_PADRAO, ...extra });
    setResultado(lote);
    setAviso({ tipo: lote.erros.length ? 'erro' : 'ok', texto: `${lote.resumos.length} ${lote.resumos.length === 1 ? 'resumo gerado' : 'resumos gerados'}${lote.erros.length ? `, ${lote.erros.length} com erro` : ''}${lote.ignoradas.length ? `, ${lote.ignoradas.length} ignorada(s) (Regressivo)` : ''}.` });
  });
  const salvarEdicao = () => executar(async () => {
    if (!edicao) return;
    const { key, ...campos } = edicao;
    const editado = await window.gitManager.resumosEditar(key, campos);
    setResultado(atual => atual && { ...atual, resumos: atual.resumos.map(r => r.key === key ? editado : r) });
    setEdicao(null);
  });
  const exportar = () => executar(async () => { const destino = await window.gitManager.resumosExportar(); if (destino) setAviso({ tipo: 'ok', texto: `ZIP salvo em ${destino}.` }); });
  const processando = trabalhando;

  return <section className="card switch-card resumos">
    <div className="resumos-bloco">
      <h2>Issues</h2>
      <p className="hint">Carregue um PDF, CSV ou TXT exportado do Jira, ou cole o texto (inclusive a linha "issueKey in (…)"). Só as chaves DDVENDAS são usadas.</p>
      <textarea aria-label="Texto com as issues" rows={4} value={texto} onChange={e => setTexto(e.target.value)} placeholder="Cole aqui o texto com as chaves DDVENDAS-…" disabled={processando}/>
      <div className="resumos-acoes">
        <button type="button" disabled={processando} onClick={() => void escolherArquivo()}>Escolher arquivo (PDF, CSV ou TXT)</button>
        <button type="button" disabled={processando || !texto.trim()} onClick={() => void usarTexto()}>Usar texto colado</button>
      </div>
    </div>
    {chaves.length > 0 && <div className="resumos-bloco">
      <h2>Chaves ({marcadas.length}/{chaves.length})</h2>
      <div className="resumos-chaves">{chaves.map(c => <label key={c.key} className="manual-check"><input type="checkbox" checked={c.marcada} disabled={processando} onChange={e => setChaves(atual => atual.map(x => x.key === c.key ? { ...x, marcada: e.target.checked } : x))}/>{c.key}</label>)}</div>
      <div className="resumos-opcoes">
        <label className="field">Modelo<select value={modelo} disabled={processando} onChange={e => escolherModelo(e.target.value)}>{MODELOS.map(m => <option key={m.id} value={m.id}>{m.nome} (US$ {m.entradaUsd}/{m.saidaUsd} por milhão de tokens)</option>)}</select></label>
        <label className="manual-check"><input type="checkbox" checked={ignorar} disabled={processando} onChange={e => setIgnorar(e.target.checked)}/>Ignorar issues "Regressivo"</label>
      </div>
      <div className="resumos-acoes">
        <button type="button" className="primary" disabled={processando || !marcadas.length} onClick={() => void processar()}>{processando ? 'Processando…' : `Processar ${marcadas.length} ${marcadas.length === 1 ? 'issue' : 'issues'}`}</button>
        {resultado && <button type="button" disabled={processando || !marcadas.length} onClick={() => void processar({ reprocessar: true })}>Reprocessar todas</button>}
      </div>
    </div>}
    {progresso && processando && <div className="resumos-progresso" role="status" aria-live="polite">
      <div className="resumos-barra" aria-hidden="true"><span style={{ width: `${percentual(progresso)}%` }}/></div>
      <p className="hint">{progresso.feitas}/{progresso.total} concluídas{progresso.erros ? ` · ${progresso.erros} com erro` : ''}{progresso.atual.length ? ` · em andamento: ${progresso.atual.join(', ')}` : ''}</p>
    </div>}
    {aviso && <p className={aviso.tipo === 'erro' ? 'inline-warning' : 'hint'} role={aviso.tipo === 'erro' ? 'alert' : 'status'}>{aviso.texto}</p>}
    {resultado && <div className="resumos-bloco">
      <h2>Resumos ({resultado.resumos.length})</h2>
      {resultado.uso && <p className="hint resumos-uso" role="status">
        {resultado.uso.chamadas === 0 ? 'Nenhuma chamada à Anthropic neste lote (tudo veio do cache): custo zero.' : <>
          Uso medido: {resultado.uso.chamadas} {resultado.uso.chamadas === 1 ? 'chamada' : 'chamadas'} · {resultado.uso.entrada.toLocaleString('pt-BR')} tokens de entrada · {resultado.uso.saida.toLocaleString('pt-BR')} de saída
          {resultado.uso.cacheEscrita + resultado.uso.cacheLeitura > 0 ? ` · cache: ${resultado.uso.cacheEscrita.toLocaleString('pt-BR')} gravados, ${resultado.uso.cacheLeitura.toLocaleString('pt-BR')} lidos` : ''}
          {resultado.uso.custoUsd === null ? ' · custo: preço do modelo desconhecido.' : ` · custo estimado US$ ${resultado.uso.custoUsd.toFixed(4)} (${resultado.uso.modelo}, pela tabela de preços; issues do cache não custam)`}.</>}
      </p>}
      {resultado.resumos.map(r => edicao?.key === r.key
        ? <div key={r.key} className="resumos-item editando">
          <strong>{r.key}</strong>
          <label className="field">Título curto ({edicao.titulo_curto.length}/90)<input value={edicao.titulo_curto} maxLength={90} onChange={e => setEdicao({ ...edicao, titulo_curto: e.target.value })}/></label>
          <label className="field">Problema<textarea rows={2} value={edicao.problema} onChange={e => setEdicao({ ...edicao, problema: e.target.value })}/></label>
          <label className="field">Solução entregue<textarea rows={3} value={edicao.solucao_entregue} onChange={e => setEdicao({ ...edicao, solucao_entregue: e.target.value })}/></label>
          <label className="field">Impacto no negócio <small>opcional</small><textarea rows={2} value={edicao.impacto_negocio} onChange={e => setEdicao({ ...edicao, impacto_negocio: e.target.value })}/></label>
          <div className="resumos-acoes"><button type="button" className="primary" disabled={trabalhando} onClick={() => void salvarEdicao()}>Salvar edição</button><button type="button" disabled={trabalhando} onClick={() => setEdicao(null)}>Cancelar</button></div>
        </div>
        : <div key={r.key} className="resumos-item">
          <div className="resumos-item-topo"><strong>{r.key}</strong><span className="hint">Rotina {r.rotina_principal} · {r.tipo} · confiança {r.confianca}</span></div>
          <p><b>{r.titulo_curto}</b></p>
          <p>{r.problema}</p>
          <p>{r.solucao_entregue}</p>
          {r.impacto_negocio && <p className="hint">{r.impacto_negocio}</p>}
          {r.observacoes && <p className="inline-warning">{r.observacoes}</p>}
          <div className="resumos-acoes">
            <button type="button" disabled={trabalhando} onClick={() => setEdicao({ key: r.key, titulo_curto: r.titulo_curto, problema: r.problema, solucao_entregue: r.solucao_entregue, impacto_negocio: r.impacto_negocio ?? '' })}>Editar</button>
            <button type="button" disabled={trabalhando} onClick={() => void processar({ reprocessarChaves: [r.key] })}>Reprocessar</button>
          </div>
        </div>)}
      {resultado.erros.length > 0 && <div className="resumos-erros"><h3>Com erro ({resultado.erros.length})</h3>{resultado.erros.map(e => <p key={e.key} className="row-error"><b>{e.key}</b>: {e.mensagem}</p>)}</div>}
      <div className="card-actions"><button type="button" className="primary" disabled={trabalhando || !resultado.resumos.length} onClick={() => void exportar()}>Exportar resumos para IA</button></div>
    </div>}
  </section>;
}
