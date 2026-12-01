// Motor de retarget: leva os elementos de uma prancheta aprovada (diretriz.json, gerado por
// tools/diretriz.py) para um formato-alvo de qualquer proporção.
//
// Regras:
// - escolhe a prancheta de proporção mais próxima (distância em log da razão L/A);
// - fundo: cover na caixa de sangria;
// - faixa: estica na largura (sangria a sangria); na altura, escala uniforme k; a borda que fica
//   dentro da peça mantém a distância original × k até a borda da peça mais próxima;
// - imagem: escala uniforme; se sangra na prancheta, cresce o necessário para continuar sangrando;
// - lettering, texto, logo: escala uniforme k = min(w/W, h/H), âncora pela posição (terço
//   inicial/central/final em cada eixo), dentro da área segura; sobreposições que não existiam
//   no aprovado são desfeitas movendo o de menor prioridade (lettering > texto > logo);
// - apoio: segue a transformação do elemento que acompanha.
// Cada colocação é afim por eixo (x' = ox + x·sx), em unidades do alvo, com x em px da prancheta.

export type Papel = 'fundo' | 'faixa' | 'imagem' | 'lettering' | 'texto' | 'logo' | 'apoio';
type Box = [number, number, number, number];

export interface DiretrizElemento {
  papel: Papel;
  nome: string;
  tipo: string;
  caminho: number[];
  /** relativo à prancheta (0–1; pode passar das bordas) */
  bbox: Box;
  acompanha?: number;
}
export interface DiretrizPrancheta {
  indice: number;
  nome: string;
  w: number;
  h: number;
  bbox_psd: Box;
  elementos: DiretrizElemento[];
}
export interface Diretriz {
  arquivo: string;
  pranchetas: DiretrizPrancheta[];
}

export interface Alvo {
  w: number;
  h: number;
  /** sangria (mesma unidade de w/h) */
  sangria?: number;
  /** margem de segurança a partir do corte; omitida = a margem do próprio aprovado, escalada */
  margem?: number;
}

export interface Opcoes {
  /** o logo deve ficar visível mesmo se no aprovado estava encoberto (cliente, 01/12) */
  logoVisivel?: boolean;
}

export interface Colocacao {
  i: number;
  papel: Papel;
  nome: string;
  caminho: number[];
  /** x' = ox + x·sx, com x em px relativos à prancheta de origem */
  sx: number;
  sy: number;
  ox: number;
  oy: number;
  /** caixa resultante, em unidades do alvo, origem no corte (negativo = sangria) */
  box: Box;
  z: number;
}

export interface Layout {
  prancheta: string;
  indice: number;
  origem: { w: number; h: number; bbox_psd: Box };
  alvo: Required<Alvo>;
  k: number;
  elementos: Colocacao[];
  avisos: string[];
}

const PRIORIDADE: Papel[] = ['lettering', 'texto', 'logo'];
const EPS = 0.005;

export function escolherPrancheta(d: Diretriz, w: number, h: number): DiretrizPrancheta {
  const r = Math.log(w / h);
  return d.pranchetas.reduce((a, b) => (Math.abs(Math.log(b.w / b.h) - r) < Math.abs(Math.log(a.w / a.h) - r) ? b : a));
}

const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const inter = (a: Box, b: Box): number =>
  area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);

/** Posição de um eixo para escala uniforme s: [início] ancorado pelo terço onde está o centro. */
function ancorar(a0: number, a1: number, S: number, t: number, s: number): number {
  const c = (a0 + a1) / 2 / S;
  if (c < 1 / 3) return (a0 / S) * t - a0 * s;
  if (c > 2 / 3) return (a1 / S) * t - a1 * s;
  return c * t - ((a0 + a1) / 2) * s;
}

/** Borda interna: presa à borda da peça mais próxima, à distância original × k. */
const borda = (a: number, S: number, t: number, k: number) => (a <= S / 2 ? a * k : t - (S - a) * k);

/** Eixo de um elemento que pode sangrar: devolve [o, s] com x' = o + x·s. */
function eixoSangrando(a0: number, a1: number, S: number, t: number, b: number, s: number, k = s): [number, number] {
  const ini = a0 <= EPS * S;
  const fim = a1 >= (1 - EPS) * S;
  if (ini && fim) {
    const s2 = Math.max(s, (t + 2 * b) / S);
    return [t / 2 - (S / 2) * s2, s2];
  }
  // a sobra além da borda (formas rotacionadas, ondas) é preservada × k, não só o bbox
  if (ini) {
    const e = borda(a1, S, t, k);
    const s2 = Math.max(s, (e + b - a0 * k) / (a1 - a0));
    return [e - a1 * s2, s2];
  }
  if (fim) {
    const e = borda(a0, S, t, k);
    const s2 = Math.max(s, (t + b + (a1 - S) * k - e) / (a1 - a0));
    return [e - a0 * s2, s2];
  }
  return [ancorar(a0, a1, S, t, s), s];
}

const caixa = (c: { sx: number; sy: number; ox: number; oy: number }, px: Box): Box => [
  c.ox + px[0] * c.sx,
  c.oy + px[1] * c.sy,
  c.ox + px[2] * c.sx,
  c.oy + px[3] * c.sy,
];

/** Escala uma colocação uniforme em torno do centro da sua caixa. */
function escalar(c: Colocacao, px: Box, f: number) {
  const [cx, cy] = [(c.box[0] + c.box[2]) / 2, (c.box[1] + c.box[3]) / 2];
  c.sx *= f;
  c.sy *= f;
  c.ox = cx - ((px[0] + px[2]) / 2) * c.sx;
  c.oy = cy - ((px[1] + px[3]) / 2) * c.sy;
  c.box = caixa(c, px);
}
function mover(c: Colocacao, dx: number, dy: number) {
  c.ox += dx;
  c.oy += dy;
  c.box = [c.box[0] + dx, c.box[1] + dy, c.box[2] + dx, c.box[3] + dy];
}

/** Margem implícita do aprovado: menor distância dos textos/logo/lettering às bordas. */
function margemAprovado(p: DiretrizPrancheta): number {
  let m = Infinity;
  for (const e of p.elementos) {
    if (!PRIORIDADE.includes(e.papel)) continue;
    const [x0, y0, x1, y1] = e.bbox;
    m = Math.min(m, x0 * p.w, y0 * p.h, (1 - x1) * p.w, (1 - y1) * p.h);
  }
  return Number.isFinite(m) ? Math.max(0, m) : 0;
}

export function retarget(d: Diretriz, alvoIn: Alvo, op: Opcoes = {}): Layout {
  const p = escolherPrancheta(d, alvoIn.w, alvoIn.h);
  const { w, h } = alvoIn;
  const W = p.w;
  const H = p.h;
  const b = alvoIn.sangria ?? 0;
  const k = Math.min(w / W, h / H);
  const m = alvoIn.margem ?? margemAprovado(p) * k;
  const alvo = { w, h, sangria: b, margem: m };
  const avisos: string[] = [];
  const px = p.elementos.map((e) => [e.bbox[0] * W, e.bbox[1] * H, e.bbox[2] * W, e.bbox[3] * H] as Box);

  // brilho/sombra sobre o lettering acompanham o lettering, não a foto que está por baixo
  const els = p.elementos.map((e) => ({ ...e }));
  els.forEach((e, i) => {
    if (e.papel !== 'apoio') return;
    const let_ = els.findIndex((o) => o.papel === 'lettering');
    if (let_ >= 0 && let_ !== e.acompanha && area(px[i]!) && inter(px[i]!, px[let_]!) / area(px[i]!) >= 0.5) e.acompanha = let_;
  });

  const col: (Colocacao | null)[] = els.map(() => null);
  const base = (i: number, sx: number, sy: number, ox: number, oy: number): Colocacao => {
    const c = { i, papel: els[i]!.papel, nome: els[i]!.nome, caminho: els[i]!.caminho, sx, sy, ox, oy, box: [0, 0, 0, 0] as Box, z: i };
    c.box = caixa(c, px[i]!);
    return c;
  };

  els.forEach((e, i) => {
    const [a0, b0, a1, b1] = px[i]!;
    if (e.papel === 'fundo') {
      const s = Math.max((w + 2 * b) / W, (h + 2 * b) / H);
      col[i] = base(i, s, s, w / 2 - (W / 2) * s, h / 2 - (H / 2) * s);
    } else if (e.papel === 'faixa') {
      // largura: estica até as sangrias que já tocava; borda interna (bloco que começa no meio) ancorada
      let [ox, sx] = eixoSangrando(a0, a1, W, w, b, k);
      let [oy, sy] = eixoSangrando(b0, b1, H, h, b, k);
      // atravessa um eixo inteiro (ex.: retângulo rotacionado): nesse eixo usa a maior escala,
      // para o esticamento do outro eixo não descobrir os cantos
      if (b0 <= 0 && b1 >= H && sx > sy) [oy, sy] = [h / 2 - (H / 2) * sx, sx];
      if (a0 <= 0 && a1 >= W && sy > sx) [ox, sx] = [w / 2 - (W / 2) * sy, sy];
      col[i] = base(i, sx, sy, ox, oy);
    } else if (e.papel === 'imagem') {
      // escala única que satisfaz a sangria nos dois eixos
      const [, sxx] = eixoSangrando(a0, a1, W, w, b, k);
      const [, syy] = eixoSangrando(b0, b1, H, h, b, k);
      const s = Math.max(sxx, syy);
      const [ox] = eixoSangrando(a0, a1, W, w, b, s, k);
      const [oy] = eixoSangrando(b0, b1, H, h, b, s, k);
      col[i] = base(i, s, s, ox, oy);
    } else if (e.papel !== 'apoio') {
      col[i] = base(i, k, k, ancorar(a0, a1, W, w, k), ancorar(b0, b1, H, h, k));
    }
  });

  // área segura + hierarquia
  const seg: Box = [m, m, w - m, h - m];
  const ordem = els
    .map((e, i) => i)
    .filter((i) => PRIORIDADE.includes(els[i]!.papel))
    .sort((a, c) => PRIORIDADE.indexOf(els[a]!.papel) - PRIORIDADE.indexOf(els[c]!.papel));
  const caber = (c: Colocacao) => {
    const f = Math.min(1, (seg[2] - seg[0]) / (c.box[2] - c.box[0]), (seg[3] - seg[1]) / (c.box[3] - c.box[1]));
    if (f < 1) escalar(c, px[c.i]!, f);
    mover(
      c,
      Math.max(0, seg[0] - c.box[0]) - Math.max(0, c.box[2] - seg[2]),
      Math.max(0, seg[1] - c.box[1]) - Math.max(0, c.box[3] - seg[3]),
    );
  };
  const feitos: number[] = [];
  for (const i of ordem) {
    const c = col[i]!;
    caber(c);
    const conflitos = () =>
      feitos.filter((j) => {
        const sobrepoe = inter(c.box, col[j]!.box) > 0;
        const noAprovado = inter(px[i]!, px[j]!) > 0 && !(op.logoVisivel && els[i]!.papel === 'logo');
        return sobrepoe && !noAprovado;
      });
    for (let tent = 0; tent < 12 && conflitos().length; tent++) {
      const j = conflitos()[0]!;
      const o = col[j]!.box;
      const gap = 0.5 * Math.min(c.box[3] - c.box[1], o[3] - o[1]);
      // menor deslocamento que tira da frente, ficando na área segura
      const opcoes: [number, number][] = [
        [0, o[3] + gap - c.box[1]],
        [0, o[1] - gap - c.box[3]],
        [o[2] + gap - c.box[0], 0],
        [o[0] - gap - c.box[2], 0],
      ];
      const cabe = (dx: number, dy: number) =>
        c.box[0] + dx >= seg[0] - 1e-9 && c.box[2] + dx <= seg[2] + 1e-9 && c.box[1] + dy >= seg[1] - 1e-9 && c.box[3] + dy <= seg[3] + 1e-9;
      const validas = opcoes.filter(([dx, dy]) => cabe(dx, dy)).sort((a, z) => Math.hypot(...a) - Math.hypot(...z));
      const livre = validas.find(([dx, dy]) => {
        const bx: Box = [c.box[0] + dx, c.box[1] + dy, c.box[2] + dx, c.box[3] + dy];
        return feitos.every((q) => inter(bx, col[q]!.box) === 0);
      });
      if (livre) mover(c, livre[0], livre[1]);
      else escalar(c, px[i]!, 0.9);
    }
    if (conflitos().length) avisos.push(`${els[i]!.papel} "${els[i]!.nome}" ainda sobrepõe ${conflitos().map((j) => els[j]!.papel).join(', ')}`);
    feitos.push(i);
  }

  // apoios seguem o elemento que acompanham (ou ficam proporcionais à peça)
  els.forEach((e, i) => {
    if (e.papel !== 'apoio') return;
    const alvoCol = e.acompanha != null ? col[e.acompanha] : null;
    if (alvoCol) col[i] = base(i, alvoCol.sx, alvoCol.sy, alvoCol.ox, alvoCol.oy);
    else col[i] = base(i, k, k, ancorar(px[i]![0], px[i]![2], W, w, k), ancorar(px[i]![1], px[i]![3], H, h, k));
  });

  const out = col as Colocacao[];
  if (op.logoVisivel) {
    // o logo vai para o topo da pilha
    const top = out.length;
    out.forEach((c) => c.papel === 'logo' && (c.z = top));
  }
  return { prancheta: p.nome, indice: p.indice, origem: { w: W, h: H, bbox_psd: p.bbox_psd }, alvo, k, elementos: out, avisos };
}
