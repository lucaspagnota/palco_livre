'use client';

// "Baixar PDF": as músicas em folhas A4, como o Lucas monta no Word (margem de 1 cm, letra 13,
// duas colunas quando não cabe em uma). A fonte é a mesma monoespaçada do site, para o acorde
// continuar em cima da sílaba certa. Dá para mexer no texto direto na folha antes de baixar.
// O PDF sai pela impressão do navegador ("Salvar como PDF"), que usa a mesma fonte da tela.

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { expandTabs, isTabLine, layoutBlocks, readSource, type Row } from '@palco/cifra';

export interface MusicaPdf {
  titulo: string;
  artista?: string;
  tom?: string;
  capo?: number | null;
  letra: string;
}

type Colunas = 'auto' | 1 | 2;
/** Largura das letras em %: 'auto' aperta (até 85%) para a linha mais comprida caber na coluna. */
type Largura = 'auto' | number;

const PT = 25.4 / 72; // 1 pt em mm
const ALTURA_LINHA = 1.2; // altura da linha em relação à letra
const ESPACO_COLUNAS = 6; // mm entre as duas colunas
const CABECALHO = { titulo: 16, info: 11 }; // pt

/** Um trecho da folha, de cima para baixo: em 1 ou 2 colunas. */
interface Secao {
  n: 1 | 2;
  colunas: Row[][];
  /** Altura em linhas. */
  altura: number;
  /** Letra apertada na horizontal (1 = normal). Todas as letras juntas, então o acorde continua no lugar. */
  escala: number;
}

interface Folha {
  titulo?: MusicaPdf;
  secoes: Secao[];
  /** Posição da música na lista. */
  musica: number;
  /** Tamanho da letra desta música (pt). */
  fonte: number;
  /** Altura do título, em mm. */
  cabecalho: number;
}

/** Tablatura: 'auto' ocupa a largura toda só se não couber na coluna. */
type Tab = 'auto' | 'larga' | 'coluna';

/** Separa em colunas de alturas diferentes (a primeira coluna de cada música tem o título em cima). */
function distribuir(blocos: Row[][], capacidade: (i: number) => number): Row[][] {
  const pedacos = blocos.flatMap(b => {
    if (b.length <= capacidade(1)) return [b];
    const out: Row[][] = [];
    for (let i = 0; i < b.length; i++) {
      if (b[i].kind === 'chords' && b[i + 1]?.kind === 'lyric') { out.push([b[i], b[i + 1]]); i++; } else out.push([b[i]]);
    }
    return out;
  });
  const cols: Row[][] = [];
  let col: Row[] = [];
  const fechar = () => {
    // Título de parte sozinho no fim da coluna vai para a próxima.
    const leva: Row[] = [];
    while (col.length > 1 && (col[col.length - 1].kind === 'label' || col[col.length - 1].kind === 'blank')) {
      const r = col.pop()!;
      if (r.kind === 'label') leva.unshift(r);
    }
    cols.push(col);
    col = leva;
  };
  for (const b of pedacos) {
    if (b[0].kind === 'blank' && col.length === 0) continue;
    if (col.length + b.length > capacidade(cols.length) && col.length > 0) fechar();
    if (b[0].kind === 'blank' && col.length === 0) continue;
    col.push(...b);
  }
  if (col.length) cols.push(col);
  return cols.length ? cols : [[]];
}

/** Quebra o texto da música em trechos: tablaturas (com o título de parte logo antes, como "[Solo]") e o resto. */
function trechos(letra: string): { tab: boolean; texto: string }[] {
  const brutas = letra.split(/\r?\n/);
  const ehTab = brutas.map(l => isTabLine(expandTabs(l)));
  // O título de parte e linhas de acordes logo antes da tablatura vão junto com ela.
  for (let i = brutas.length - 1; i > 0; i--) {
    if (ehTab[i] && !ehTab[i - 1] && brutas[i - 1].trim() && /^\s*\[[^\]]+\]\s*$/.test(brutas[i - 1])) ehTab[i - 1] = true;
  }
  const out: { tab: boolean; texto: string }[] = [];
  brutas.forEach((l, i) => {
    const ultimo = out[out.length - 1];
    if (ultimo && ultimo.tab === ehTab[i]) ultimo.texto += '\n' + l;
    else out.push({ tab: ehTab[i], texto: l });
  });
  return out;
}

const escalaPara = (largo: Largura, larguraMm: number, letraLarg: number, maior: number) =>
  largo === 'auto' ? Math.max(0.85, Math.min(1, Math.floor((larguraMm / letraLarg / Math.max(1, maior)) * 100) / 100)) : largo / 100;

function montar(m: MusicaPdf, musica: number, colunas: Colunas, tab: Tab, fonte: number, margem: number, largo: Largura): Folha[] {
  const largura = 210 - 2 * margem;
  const altura = 297 - 2 * margem;
  const linha = fonte * ALTURA_LINHA * PT;
  const letraLarg = fonte * 0.6 * PT; // a largura de um caractere monoespaçado é 0,6 da letra
  const temInfo = !!(m.artista || m.tom || m.capo);
  // Sem título em cima: o nome e o tom já vêm escritos na própria letra, como no Word do Lucas.
  const cabecalho = 0;
  void temInfo;
  const linhasFolha = Math.max(5, Math.floor(altura / linha));
  const linhasPrimeira = Math.max(5, Math.floor((altura - cabecalho) / linha));
  const larguraCol = (largura - ESPACO_COLUNAS) / 2;

  const partes = trechos(m.letra);
  const maiorDe = (tabs: boolean | null) => Math.max(0, ...partes.filter(p => tabs === null || p.tab === tabs).flatMap(p => readSource(p.texto).map(l => l.text.length)));
  const tabCabeNaColuna = maiorDe(true) <= Math.floor(larguraCol / (letraLarg * 0.85));
  const tabLarga = tab === 'larga' || (tab === 'auto' && !tabCabeNaColuna);

  const tentar = (n: 1 | 2): Folha[] => {
    const escala1 = escalaPara(largo, largura, letraLarg, n === 1 ? maiorDe(null) : maiorDe(true));
    const escala2 = escalaPara(largo, larguraCol, letraLarg, tabLarga ? maiorDe(false) : maiorDe(null));
    // Trechos seguidos com a mesma largura: [larga?, blocos].
    const grupos: { larga: boolean; blocos: Row[][] }[] = [];
    const juntar = (larga: boolean, texto: string) => {
      const blocos = layoutBlocks(texto, { cols: Math.floor((larga ? largura : larguraCol) / (letraLarg * (larga ? escala1 : escala2))), key: m.tom });
      const ultimo = grupos[grupos.length - 1];
      if (ultimo && ultimo.larga === larga) ultimo.blocos.push(...blocos);
      else grupos.push({ larga, blocos });
    };
    if (n === 1 || !tabLarga) juntar(n === 1, m.letra);
    else {
      // Do começo até a primeira tablatura (nome, tom, introdução) fica um embaixo do outro, na largura toda.
      const primeiraTab = partes.findIndex(p => p.tab);
      partes.forEach((p, i) => juntar(p.tab || i < primeiraTab, p.texto));
    }

    const folhas: Folha[] = [{ titulo: m, secoes: [], musica, cabecalho, fonte }];
    let usadas = 0;
    const capacidade = () => (folhas.length === 1 ? linhasPrimeira : linhasFolha);
    const novaFolha = () => { folhas.push({ secoes: [], musica, cabecalho, fonte }); usadas = 0; };
    const vazio = (b: Row[][]) => b.every(x => x.every(r => r.kind === 'blank'));

    grupos.forEach((g, gi) => {
      let blocos = g.blocos;
      const ultimoGrupo = gi === grupos.length - 1;
      while (blocos.length && !vazio(blocos)) {
        const resta = capacidade() - usadas;
        if (resta < 3) { novaFolha(); continue; }
        const nCols = g.larga ? 1 : 2;
        const cols = distribuir(blocos, () => resta);
        if (cols.length <= nCols) {
          let final = cols;
          // Antes de uma tablatura larga, as duas colunas ficam equilibradas, para ler na ordem.
          if (nCols === 2 && !ultimoGrupo) {
            const total = cols.reduce((a, c) => a + c.length, 0);
            for (let h = Math.ceil(total / 2); h <= resta; h++) {
              const t = distribuir(blocos, () => h);
              if (t.length <= 2) { final = t; break; }
            }
          }
          const alt = Math.max(...final.map(c => c.length));
          folhas[folhas.length - 1].secoes.push({ n: nCols, colunas: final, altura: alt, escala: g.larga ? escala1 : escala2 });
          usadas += alt + (ultimoGrupo ? 0 : 1);
          break;
        }
        if (usadas > 0 && cols[0].length < Math.min(4, resta)) { novaFolha(); continue; }
        folhas[folhas.length - 1].secoes.push({ n: nCols, colunas: cols.slice(0, nCols), altura: resta, escala: g.larga ? escala1 : escala2 });
        blocos = cols.slice(nCols);
        novaFolha();
      }
    });
    return folhas.filter((f, i) => i === 0 || f.secoes.length);
  };

  if (colunas !== 'auto') return tentar(colunas);
  const uma = tentar(1);
  if (uma.length === 1) return uma;
  const duas = tentar(2);
  return duas.length <= uma.length ? duas : uma;
}

export function PdfCifra({ musicas, nome, aoFechar }: { musicas: MusicaPdf[]; nome: string; aoFechar: () => void }) {
  // A lista fica fixa enquanto a folha está aberta, para não desfazer o que foi editado nela.
  const [lista] = useState(musicas);
  const [colunas, setColunas] = useState<Colunas>('auto');
  // Colunas escolhidas só para uma música (no canto da primeira folha dela).
  const [porMusica, setPorMusica] = useState<Record<number, Colunas>>({});
  const [tabs, setTabs] = useState<Record<number, Tab>>({});
  const [fontes, setFontes] = useState<Record<number, number>>({});
  const temTab = useMemo(() => lista.map(m => trechos(m.letra).some(p => p.tab)), [lista]);
  const [fonte, setFonte] = useState(13);
  const [margem, setMargem] = useState(10);
  const [largo, setLargo] = useState<Largura>(100);
  const [gerando, setGerando] = useState(false);
  const folhasRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  // Muda quando a folha é montada de novo: o que foi editado à mão some.
  const [versao, setVersao] = useState(0);
  const editou = useRef(false);

  const folhas = useMemo(() => lista.flatMap((m, i) => montar(m, i, porMusica[i] ?? colunas, tabs[i] ?? 'auto', fontes[i] ?? fonte, margem, largo)), [lista, colunas, porMusica, tabs, fontes, fonte, margem, largo]);

  useEffect(() => {
    const ajustar = () => setZoom(Math.min(1, (window.innerWidth - 32) / (210 / PT / 0.75)));
    ajustar();
    window.addEventListener('resize', ajustar);
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') fechar(); };
    window.addEventListener('keydown', tecla);
    document.body.classList.add('com-pdf');
    return () => {
      window.removeEventListener('resize', ajustar);
      window.removeEventListener('keydown', tecla);
      document.body.classList.remove('com-pdf');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Depois de mudar algo, a tela fica na mesma música (não volta para o começo).
  const telaRef = useRef<HTMLDivElement>(null);
  const ancora = useRef<{ musica?: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const tela = telaRef.current;
    const a = ancora.current;
    if (!tela || !a) return;
    ancora.current = null;
    const el = a.musica !== undefined ? tela.querySelector(`[data-musica="${a.musica}"]`) : null;
    if (el) tela.scrollTop += el.getBoundingClientRect().top - a.top;
    else tela.scrollTop = a.top;
  });

  function mudar(fn: () => void, musica?: number) {
    if (editou.current && !confirm('Mudar o layout monta a folha de novo e desfaz o que você escreveu nela. Continuar?')) return;
    editou.current = false;
    const el = musica !== undefined ? telaRef.current?.querySelector(`[data-musica="${musica}"]`) : null;
    ancora.current = el ? { musica, top: el.getBoundingClientRect().top } : { top: telaRef.current?.scrollTop ?? 0 };
    fn();
    setVersao(v => v + 1);
  }

  function fechar() {
    if (editou.current && !confirm('Fechar sem baixar? O que você mudou na folha não fica salvo na música.')) return;
    aoFechar();
  }

  /** O arquivo PDF de verdade, com o que está nas folhas (inclusive o que foi editado nelas). */
  async function baixar() {
    setGerando(true);
    try {
      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({ unit: 'mm', format: 'a4' });
      const fonteArq = async (arq: string) => {
        const b = new Uint8Array(await (await fetch('/fontes/' + arq)).arrayBuffer());
        let bin = '';
        for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
        doc.addFileToVFS(arq, btoa(bin));
      };
      await Promise.all([fonteArq('RobotoMono-Regular.ttf'), fonteArq('RobotoMono-Bold.ttf')]);
      doc.addFont('RobotoMono-Regular.ttf', 'Mono', 'normal');
      doc.addFont('RobotoMono-Bold.ttf', 'Mono', 'bold');
      const largura = 210 - 2 * margem;
      const texto = (el: Element | null) => (el?.textContent ?? '').replace(/\u00a0/g, ' ').replace(/\s+$/, '');
      const elFolhas = folhasRef.current?.querySelectorAll('.pdf-folha') ?? [];
      elFolhas.forEach((el, i) => {
        const f = folhas[i];
        if (!f) return;
        if (i > 0) doc.addPage();
        let y = margem;
        const cab = el.querySelector('.pdf-cabeca');
        if (cab) {
          doc.setFont('helvetica', 'bold').setFontSize(CABECALHO.titulo).setTextColor(0);
          doc.text(texto(cab.querySelector('.pdf-titulo')), 105, y, { align: 'center', baseline: 'top' });
          const info = texto(cab.querySelector('.pdf-info'));
          if (info) doc.setFont('helvetica', 'normal').setFontSize(CABECALHO.info).text(info, 105, y + CABECALHO.titulo * 1.25 * PT, { align: 'center', baseline: 'top' });
          y += f.cabecalho;
        }
        const fonteF = f.fonte;
        const linhaMm = fonteF * ALTURA_LINHA * PT;
        doc.setFontSize(fonteF);
        el.querySelectorAll('.pdf-secao').forEach((sec, si) => {
          const secao = f.secoes[si];
          if (!secao) return;
          const larguraCol = secao.n === 1 ? largura : (largura - ESPACO_COLUNAS) / 2;
          sec.querySelectorAll('.pdf-coluna').forEach((col, j) => {
            const x = margem + j * (larguraCol + ESPACO_COLUNAS);
            // Cada linha é um <div>; o Enter dentro da folha cria outro <div> igual.
            const linhas = col.children.length ? [...col.children] : [col];
            linhas.forEach((l, k) => {
              const t = texto(l);
              if (!t) return;
              const negrito = ['chords', 'label', 'refrao'].some(c => l.classList.contains(c));
              doc.setFont('Mono', negrito ? 'bold' : 'normal').setTextColor(l.classList.contains('note') ? 85 : 0);
              // Acordes mais grossos ainda: o negrito com um contorno em volta, para destacar da letra.
              const acorde = l.classList.contains('chords');
              if (acorde) doc.setDrawColor(0).setLineWidth(fonteF * 0.018);
              doc.text(t, x, y + k * linhaMm + (linhaMm - fonteF * PT) / 2, { baseline: 'top', horizontalScale: secao.escala, renderingMode: acorde ? 'fillThenStroke' : 'fill' });
            });
          });
          y += (secao.altura + 1) * linhaMm;
        });
      });
      doc.save((nome.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Palco Livre') + '.pdf');
      editou.current = false;
    } catch {
      alert('Não deu para montar o PDF. Tente o botão Imprimir e escolha "Salvar como PDF".');
    } finally {
      setGerando(false);
    }
  }

  function imprimir() {
    // O nome do arquivo PDF vem do título da página.
    const antes = document.title;
    document.title = nome.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Palco Livre';
    const voltar = () => { document.title = antes; window.removeEventListener('afterprint', voltar); };
    window.addEventListener('afterprint', voltar);
    window.print();
  }


  return createPortal(
    <div className="pdf-tela" ref={telaRef}>
      <div className="pdf-barra">
        <b style={{ marginRight: 4 }}>PDF</b>
        <label>Colunas
          <select className="campo" value={String(colunas)} onChange={e => { const v = e.target.value; mudar(() => { setColunas(v === 'auto' ? 'auto' : (Number(v) as 1 | 2)); setPorMusica({}); setTabs({}); setFontes({}); }); }}>
            <option value="auto">Automático</option>
            <option value="1">1 coluna</option>
            <option value="2">2 colunas</option>
          </select>
        </label>
        <label>Letra
          <button type="button" className="btn escuro pq" onClick={() => mudar(() => { setFonte(f => Math.max(8, f - 1)); setFontes({}); })} aria-label="Diminuir a letra">A−</button>
          <b style={{ minWidth: 22, textAlign: 'center' }}>{fonte}</b>
          <button type="button" className="btn escuro pq" onClick={() => mudar(() => { setFonte(f => Math.min(20, f + 1)); setFontes({}); })} aria-label="Aumentar a letra">A+</button>
        </label>
        <label>Margem
          <select className="campo" value={margem} onChange={e => { const v = Number(e.target.value); mudar(() => setMargem(v)); }}>
            <option value={10}>1 cm</option>
            <option value={5}>0,5 cm</option>
            <option value={3}>0,3 cm</option>
          </select>
        </label>
        <label>Largura
          <select className="campo" value={String(largo)} onChange={e => { const v = e.target.value; mudar(() => setLargo(v === 'auto' ? 'auto' : Number(v))); }}>
            <option value="auto">Automática</option>
            <option value="100">100%</option>
            <option value="90">90%</option>
            <option value="85">85%</option>
            <option value="80">80%</option>
          </select>
        </label>
        <span className="pdf-paginas">{folhas.length} {folhas.length === 1 ? 'página' : 'páginas'}</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn azul" onClick={baixar} disabled={gerando}>{gerando ? 'Gerando…' : 'Baixar PDF'}</button>
        <button type="button" className="btn ciano" onClick={imprimir}>Imprimir</button>
        <button type="button" className="btn escuro" onClick={fechar}>Fechar</button>
      </div>
      <p className="pdf-dica">Clique no texto da folha para mudar o que quiser antes de baixar. <b>Largura</b> aperta as letras para a frase caber na coluna sem quebrar. Em cima de cada música dá para mudar só nela as colunas, a tablatura e o tamanho da letra.</p>
      <div className="pdf-folhas" ref={folhasRef} style={{ zoom } as React.CSSProperties} onInput={() => { editou.current = true; }}>
        {folhas.map((f, i) => (
          <Fragment key={`${versao}-${i}`}>
          {f.titulo ? (
            <div className="pdf-controle" data-musica={f.musica}>
              <div><span>Colunas</span>
                {(['auto', 1, 2] as Colunas[]).map(c => (
                  <button key={c} type="button" className={(porMusica[f.musica] ?? colunas) === c ? 'ativo' : ''}
                    onClick={() => mudar(() => setPorMusica(p => ({ ...p, [f.musica]: c })), f.musica)}>{c === 'auto' ? 'Auto' : c === 1 ? '1 coluna' : '2 colunas'}</button>
                ))}
              </div>
              {temTab[f.musica] ? (
                <div><span>Tablatura</span>
                  {(['auto', 'larga', 'coluna'] as Tab[]).map(t => (
                    <button key={t} type="button" className={(tabs[f.musica] ?? 'auto') === t ? 'ativo' : ''}
                      onClick={() => mudar(() => setTabs(p => ({ ...p, [f.musica]: t })), f.musica)}>{t === 'auto' ? 'Auto' : t === 'larga' ? 'Largura toda' : 'Na coluna'}</button>
                  ))}
                </div>
              ) : null}
              <div><span>Letra</span>
                <button type="button" aria-label="Diminuir a letra desta música" onClick={() => mudar(() => setFontes(p => ({ ...p, [f.musica]: Math.max(8, f.fonte - 1) })), f.musica)}>A−</button>
                <b>{f.fonte}</b>
                <button type="button" aria-label="Aumentar a letra desta música" onClick={() => mudar(() => setFontes(p => ({ ...p, [f.musica]: Math.min(20, f.fonte + 1) })), f.musica)}>A+</button>
              </div>
            </div>
          ) : null}
          <div className="pdf-folha" style={{ padding: `${margem}mm`, fontSize: `${f.fonte}pt`, lineHeight: `${(f.fonte * ALTURA_LINHA).toFixed(2)}pt` }}>
            {f.secoes.map((sec, si) => (
              <div key={si} className="pdf-secao" style={{ height: `calc(${(f.fonte * ALTURA_LINHA).toFixed(2)}pt * ${sec.altura})`, marginBottom: `${(f.fonte * ALTURA_LINHA).toFixed(2)}pt`, columnGap: `${ESPACO_COLUNAS}mm`, gridTemplateColumns: `repeat(${sec.n}, minmax(0, 1fr))` }}>
                {sec.colunas.map((c, j) => (
                  <div key={j} style={{ minWidth: 0, overflow: 'hidden' }}>
                    <div className="pdf-coluna" style={{ width: `${100 / sec.escala}%`, transform: sec.escala === 1 ? undefined : `scaleX(${sec.escala})`, transformOrigin: '0 0' }} contentEditable suppressContentEditableWarning spellCheck={false}>
                      {c.map((r, k) => (
                        <div key={k} className={`pdf-l ${r.kind}${r.refrao ? ' refrao' : ''}`} style={{ height: `${(f.fonte * ALTURA_LINHA).toFixed(2)}pt` }}>{r.text || '\u00a0'}</div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
          </Fragment>
        ))}
      </div>
    </div>,
    document.body,
  );
}
