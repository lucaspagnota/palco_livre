'use client';

// "Baixar PDF": as músicas em folhas A4, como o Lucas monta no Word (margem de 1 cm, letra 13,
// duas colunas quando não cabe em uma). A fonte é a mesma monoespaçada do site, para o acorde
// continuar em cima da sílaba certa. Dá para mexer no texto direto na folha antes de baixar.
// O PDF sai pela impressão do navegador ("Salvar como PDF"), que usa a mesma fonte da tela.

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { layoutBlocks, readSource, type Row } from '@palco/cifra';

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

interface Folha {
  titulo?: MusicaPdf;
  colunas: Row[][];
  /** Colunas da folha (a última pode ter só uma preenchida). */
  n: 1 | 2;
  /** Letra apertada na horizontal (1 = normal). Todas as letras juntas, então o acorde continua no lugar. */
  escala: number;
  /** Posição da música na lista. */
  musica: number;
  /** Altura do título, em mm. */
  cabecalho: number;
}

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

function montar(m: MusicaPdf, musica: number, colunas: Colunas, fonte: number, margem: number, largo: Largura): Folha[] {
  const largura = 210 - 2 * margem;
  const altura = 297 - 2 * margem;
  const linha = fonte * ALTURA_LINHA * PT;
  const letraLarg = fonte * 0.6 * PT; // a largura de um caractere monoespaçado é 0,6 da letra
  const temInfo = !!(m.artista || m.tom || m.capo);
  const cabecalho = (CABECALHO.titulo * 1.25 + (temInfo ? CABECALHO.info * 1.3 : 0)) * PT + 4;
  const linhasFolha = Math.max(5, Math.floor(altura / linha));
  const linhasPrimeira = Math.max(5, Math.floor((altura - cabecalho) / linha));

  const linhas = readSource(m.letra);
  // Tablatura não quebra bem: se a mais comprida não couber numa coluna (nem apertada a 85%), a música fica em 1 coluna.
  const maiorTab = Math.max(0, ...linhas.filter(l => l.kind === 'tab').map(l => l.text.length));
  const cabeTabEm2 = maiorTab <= Math.floor((largura - ESPACO_COLUNAS) / 2 / (letraLarg * 0.85));
  const tentar = (n: 1 | 2): Folha[] => {
    const larguraCol = n === 1 ? largura : (largura - ESPACO_COLUNAS) / 2;
    let escala = largo === 'auto' ? 1 : largo / 100;
    if (largo === 'auto') {
      const maior = Math.max(1, ...linhas.map(l => l.text.length));
      escala = Math.max(0.85, Math.min(1, Math.floor((larguraCol / letraLarg / maior) * 100) / 100));
    }
    const cols = Math.floor(larguraCol / (letraLarg * escala));
    const blocos = layoutBlocks(m.letra, { cols, key: m.tom });
    const todas = distribuir(blocos, i => (i < n ? linhasPrimeira : linhasFolha));
    const folhas: Folha[] = [];
    for (let i = 0; i < todas.length; i += n) folhas.push({ titulo: i === 0 ? m : undefined, colunas: todas.slice(i, i + n), n, escala, cabecalho, musica });
    return folhas;
  };

  if (colunas !== 'auto') return tentar(colunas);
  const uma = tentar(1);
  if (uma.length === 1 || !cabeTabEm2) return uma;
  const duas = tentar(2);
  return duas.length <= uma.length ? duas : uma;
}

export function PdfCifra({ musicas, nome, aoFechar }: { musicas: MusicaPdf[]; nome: string; aoFechar: () => void }) {
  // A lista fica fixa enquanto a folha está aberta, para não desfazer o que foi editado nela.
  const [lista] = useState(musicas);
  const [colunas, setColunas] = useState<Colunas>('auto');
  // Colunas escolhidas só para uma música (no canto da primeira folha dela).
  const [porMusica, setPorMusica] = useState<Record<number, Colunas>>({});
  const [fonte, setFonte] = useState(13);
  const [margem, setMargem] = useState(10);
  const [largo, setLargo] = useState<Largura>('auto');
  const [gerando, setGerando] = useState(false);
  const folhasRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  // Muda quando a folha é montada de novo: o que foi editado à mão some.
  const [versao, setVersao] = useState(0);
  const editou = useRef(false);

  const folhas = useMemo(() => lista.flatMap((m, i) => montar(m, i, porMusica[i] ?? colunas, fonte, margem, largo)), [lista, colunas, porMusica, fonte, margem, largo]);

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

  function mudar(fn: () => void) {
    if (editou.current && !confirm('Mudar o layout monta a folha de novo e desfaz o que você escreveu nela. Continuar?')) return;
    editou.current = false;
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
      const linhaMm = fonte * ALTURA_LINHA * PT;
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
        const larguraCol = f.n === 1 ? largura : (largura - ESPACO_COLUNAS) / 2;
        doc.setFontSize(fonte);
        el.querySelectorAll('.pdf-coluna').forEach((col, j) => {
          const x = margem + j * (larguraCol + ESPACO_COLUNAS);
          // Cada linha é um <div>; o Enter dentro da folha cria outro <div> igual.
          const linhas = col.children.length ? [...col.children] : [col];
          linhas.forEach((l, k) => {
            const t = texto(l);
            if (!t) return;
            const negrito = ['chords', 'label', 'refrao'].some(c => l.classList.contains(c));
            doc.setFont('Mono', negrito ? 'bold' : 'normal').setTextColor(l.classList.contains('note') ? 85 : 0);
            doc.text(t, x, y + k * linhaMm + (linhaMm - fonte * PT) / 2, { baseline: 'top', horizontalScale: f.escala });
          });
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

  const linha = `${(fonte * ALTURA_LINHA).toFixed(2)}pt`;

  return createPortal(
    <div className="pdf-tela">
      <div className="pdf-barra">
        <b style={{ marginRight: 4 }}>PDF</b>
        <label>Colunas
          <select className="campo" value={String(colunas)} onChange={e => { const v = e.target.value; mudar(() => { setColunas(v === 'auto' ? 'auto' : (Number(v) as 1 | 2)); setPorMusica({}); }); }}>
            <option value="auto">Automático</option>
            <option value="1">1 coluna</option>
            <option value="2">2 colunas</option>
          </select>
        </label>
        <label>Letra
          <button type="button" className="btn escuro pq" onClick={() => mudar(() => setFonte(f => Math.max(8, f - 1)))} aria-label="Diminuir a letra">A−</button>
          <b style={{ minWidth: 22, textAlign: 'center' }}>{fonte}</b>
          <button type="button" className="btn escuro pq" onClick={() => mudar(() => setFonte(f => Math.min(20, f + 1)))} aria-label="Aumentar a letra">A+</button>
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
      <p className="pdf-dica">Clique no texto da folha para mudar o que quiser antes de baixar. <b>Largura</b> aperta as letras para a frase caber na coluna sem quebrar. No canto de cada música dá para escolher 1 ou 2 colunas só para ela.</p>
      <div className="pdf-folhas" ref={folhasRef} style={{ zoom } as React.CSSProperties} onInput={() => { editou.current = true; }}>
        {folhas.map((f, i) => (
          <div key={`${versao}-${i}`} className="pdf-folha" style={{ padding: `${margem}mm`, fontSize: `${fonte}pt`, lineHeight: linha }}>
            {f.titulo ? (
              <div className="pdf-controle" title="Colunas só desta música">
                {(['auto', 1, 2] as Colunas[]).map(c => (
                  <button key={c} type="button" className={(porMusica[f.musica] ?? colunas) === c ? 'ativo' : ''}
                    onClick={() => mudar(() => setPorMusica(p => ({ ...p, [f.musica]: c })))}>{c === 'auto' ? 'Auto' : c === 1 ? '1 coluna' : '2 colunas'}</button>
                ))}
              </div>
            ) : null}
            {f.titulo ? (
              <div className="pdf-cabeca" style={{ height: `${f.cabecalho}mm` }} contentEditable suppressContentEditableWarning spellCheck={false}>
                <div className="pdf-titulo" style={{ fontSize: `${CABECALHO.titulo}pt` }}>{f.titulo.titulo || 'Sem título'}</div>
                {f.titulo.artista || f.titulo.tom || f.titulo.capo ? (
                  <div className="pdf-info" style={{ fontSize: `${CABECALHO.info}pt` }}>
                    {[f.titulo.artista, f.titulo.tom ? `Tom: ${f.titulo.tom}` : '', f.titulo.capo ? `Capo ${f.titulo.capo}ª casa` : ''].filter(Boolean).join('   •   ')}
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="pdf-colunas" style={{ columnGap: `${ESPACO_COLUNAS}mm`, gridTemplateColumns: `repeat(${f.n}, minmax(0, 1fr))` }}>
              {f.colunas.map((c, j) => (
                <div key={j} style={{ minWidth: 0, overflow: 'hidden' }}>
                <div className="pdf-coluna" style={{ width: `${100 / f.escala}%`, transform: f.escala === 1 ? undefined : `scaleX(${f.escala})`, transformOrigin: '0 0' }} contentEditable suppressContentEditableWarning spellCheck={false}>
                  {c.map((r, k) => (
                    <div key={k} className={`pdf-l ${r.kind}${r.refrao ? ' refrao' : ''}`} style={{ height: linha }}>{r.text || ' '}</div>
                  ))}
                </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>,
    document.body,
  );
}
