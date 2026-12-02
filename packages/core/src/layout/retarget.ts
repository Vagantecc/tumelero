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
  origem?: 'tag' | 'heuristica';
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
  /** fração máxima do eixo ocupada pela foto (campaign.yaml → regras_composicao.foto_largura) */
  fotoMax?: number;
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
  /** origem (px no PSD) da prancheta de onde o layer vem */
  ab: [number, number];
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
  const z = retargetZonas(d, p, alvoIn, op);
  if (z) return z;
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
    if (e.papel !== 'apoio' || e.origem === 'tag') return;
    const let_ = els.findIndex((o) => o.papel === 'lettering');
    if (let_ >= 0 && let_ !== e.acompanha && area(px[i]!) && inter(px[i]!, px[let_]!) / area(px[i]!) >= 0.5) e.acompanha = let_;
  });

  const col: (Colocacao | null)[] = els.map(() => null);
  const base = (i: number, sx: number, sy: number, ox: number, oy: number): Colocacao => {
    const c = { i, papel: els[i]!.papel, nome: els[i]!.nome, caminho: els[i]!.caminho, sx, sy, ox, oy, box: [0, 0, 0, 0] as Box, z: i, ab: [p.bbox_psd[0], p.bbox_psd[1]] as [number, number] };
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

// ---------------------------------------------------------------------------------------------
// Pranchetas divididas (foto num lado, divisória, bloco azul + conteúdo no outro): vertical e
// ultra-horizontal do KV. Layout por zonas:
//  - zona da foto: comprimento que preserva a proporção da área de foto do aprovado (limitado à
//    fração do aprovado e a fotoMax); foto em cover, centralizada;
//  - divisória (onda/barra) e bloco: presos à borda interna da foto, escala do eixo cruzado;
//  - zona de conteúdo: lettering/texto/logo em grupos rígidos (lockups do aprovado), com o arranjo
//    da prancheta cujo conteúdo tem proporção mais parecida com a zona; espaço distribuído.

type Eixo = 0 | 1;
const lo = (b: Box, a: Eixo) => b[a];
const hi = (b: Box, a: Eixo) => b[a + 2]!;
const CONTEUDO: Papel[] = ['lettering', 'texto', 'logo'];

function pxBox(p: DiretrizPrancheta, e: DiretrizElemento): Box {
  return [e.bbox[0] * p.w, e.bbox[1] * p.h, e.bbox[2] * p.w, e.bbox[3] * p.h];
}
const uniao = (bs: Box[]): Box => [
  Math.min(...bs.map((b) => b[0])),
  Math.min(...bs.map((b) => b[1])),
  Math.max(...bs.map((b) => b[2])),
  Math.max(...bs.map((b) => b[3])),
];

/** Conteúdo de uma prancheta: elementos + caixas (logo encoberto realocado abaixo do texto). */
function conteudo(p: DiretrizPrancheta, op: Opcoes) {
  const idx = p.elementos.map((e, i) => i).filter((i) => CONTEUDO.includes(p.elementos[i]!.papel));
  const let_ = p.elementos.findIndex((e) => e.papel === 'lettering');
  // apoios que acompanham o lettering (brilho) entram no grupo dele
  p.elementos.forEach((e, i) => {
    if (e.papel !== 'apoio' || let_ < 0) return;
    const b = pxBox(p, e);
    if (e.acompanha === let_ || (e.origem !== 'tag' && area(b) && inter(b, pxBox(p, p.elementos[let_]!)) / area(b) >= 0.5)) idx.push(i);
  });
  const caixas = new Map<number, Box>(idx.map((i) => [i, pxBox(p, p.elementos[i]!)]));
  const logo = idx.find((i) => p.elementos[i]!.papel === 'logo');
  const texto = idx.find((i) => p.elementos[i]!.papel === 'texto');
  if (op.logoVisivel && logo != null && let_ >= 0 && texto != null && inter(caixas.get(logo)!, caixas.get(let_)!) > 0) {
    const L = caixas.get(logo)!, T = caixas.get(texto)!;
    const lw = L[2] - L[0], lh = L[3] - L[1], cx = (T[0] + T[2]) / 2, y = T[3] + 0.8 * lh;
    caixas.set(logo, [cx - lw / 2, y, cx + lw / 2, y + lh]);
  }
  return { p, idx, caixas, bbox: uniao([...caixas.values()]) };
}

/** Grupos rígidos ao longo do eixo: elementos que se sobrepõem nesse eixo andam juntos. */
function grupos(c: ReturnType<typeof conteudo>, a: Eixo): number[][] {
  const ord = [...c.idx].sort((x, y) => lo(c.caixas.get(x)!, a) - lo(c.caixas.get(y)!, a));
  const gs: { fim: number; m: number[] }[] = [];
  for (const i of ord) {
    const b = c.caixas.get(i)!;
    const g = gs[gs.length - 1];
    if (g && lo(b, a) < g.fim) {
      g.m.push(i);
      g.fim = Math.max(g.fim, hi(b, a));
    } else gs.push({ fim: hi(b, a), m: [i] });
  }
  return gs.map((g) => g.m);
}

function retargetZonas(d: Diretriz, p: DiretrizPrancheta, alvoIn: Alvo, op: Opcoes): Layout | null {
  const imgI = p.elementos.findIndex((e) => e.papel === 'imagem');
  if (imgI < 0) return null;
  const img = pxBox(p, p.elementos[imgI]!);
  const S: [number, number] = [p.w, p.h];
  const cobre = (b: Box, a: Eixo) => lo(b, a) <= EPS * S[a] && hi(b, a) >= (1 - EPS) * S[a];
  // eixo da divisão: a foto cobre o eixo cruzado inteiro e só parte deste
  const A: Eixo | null = cobre(img, 1) && !cobre(img, 0) ? 0 : cobre(img, 0) && !cobre(img, 1) ? 1 : null;
  if (A == null) return null;
  const C = (1 - A) as Eixo;
  const { w, h } = alvoIn;
  const T: [number, number] = [w, h];
  const b = alvoIn.sangria ?? 0;
  const k = Math.min(w / p.w, h / p.h);
  const m = alvoIn.margem ?? margemAprovado(p) * k;
  const fotoNoFim = hi(img, A) >= (1 - EPS) * S[A];
  const ep = fotoNoFim ? lo(img, A) : hi(img, A); // borda interna da foto (px)
  const Plen = fotoNoFim ? S[A] - ep : ep;
  let Lp = Math.min((Plen * T[C]) / S[C], (Plen / S[A]) * T[A]);
  if (op.fotoMax) Lp = Math.min(Lp, op.fotoMax * T[A]);
  const epT = fotoNoFim ? T[A] - Lp : Lp;
  const sc = (T[C] + 2 * b) / S[C]; // escala do eixo cruzado (divisória, bloco)
  const avisos: string[] = [];
  const out: Colocacao[] = [];
  const ab = (q: DiretrizPrancheta): [number, number] => [q.bbox_psd[0], q.bbox_psd[1]];
  const put = (q: DiretrizPrancheta, i: number, sA: number, oA: number, sC: number, oC: number, z: number) => {
    const e = q.elementos[i]!;
    const [sx, sy, ox, oy] = A === 0 ? [sA, sC, oA, oC] : [sC, sA, oC, oA];
    const c: Colocacao = { i, papel: e.papel, nome: e.nome, caminho: e.caminho, sx, sy, ox, oy, box: [0, 0, 0, 0], z, ab: ab(q) };
    c.box = caixa(c, pxBox(q, e));
    out.push(c);
    return c;
  };
  const cruzCentro = (s: number) => T[C] / 2 - (S[C] / 2) * s;
  const preso = (s: number) => epT - ep * s; // oA que leva ep → epT

  // foto: cover da zona (com sangria nos lados externos), centralizada
  const zA: [number, number] = fotoNoFim ? [epT, T[A] + b] : [-b, epT];
  const rA: [number, number] = fotoNoFim ? [ep, S[A]] : [0, ep];
  const sp = Math.max((zA[1] - zA[0]) / (rA[1] - rA[0]), (T[C] + 2 * b) / S[C]);
  put(p, imgI, sp, preso(sp), sp, cruzCentro(sp), imgI);

  const cont0 = conteudo(p, op);
  const doConteudo = (bx: Box) => (fotoNoFim ? lo(bx, A) <= 0 + EPS * S[A] : hi(bx, A) >= (1 - EPS) * S[A]);
  let bloco: Colocacao | null = null;
  const segue = (q: Colocacao, i: number) => {
    const c = put(p, i, 1, 0, 1, 0, i);
    Object.assign(c, { sx: q.sx, sy: q.sy, ox: q.ox, oy: q.oy });
    c.box = caixa(c, pxBox(p, p.elementos[i]!));
  };
  const apoios: number[] = [];
  p.elementos.forEach((e, i) => {
    if (i === imgI || cont0.idx.includes(i)) return; // conteúdo (e brilho do lettering) vai por grupos
    const bx = pxBox(p, e);
    if (e.papel === 'apoio' && e.acompanha != null) return void apoios.push(i);
    if (e.papel === 'fundo') {
      const s = Math.max((w + 2 * b) / p.w, (h + 2 * b) / p.h);
      put(p, i, s, T[A] / 2 - (S[A] / 2) * s, s, cruzCentro(s), i);
      return;
    }
    const atravessa = lo(bx, A) < ep && hi(bx, A) > ep && cobre(bx, C);
    if (e.papel === 'faixa' && atravessa && doConteudo(bx)) {
      // bloco: borda presa à foto, estica até a sangria do lado do conteúdo
      const borda = fotoNoFim ? hi(bx, A) : lo(bx, A);
      const alvoBorda = epT + (borda - ep) * sc;
      const far = fotoNoFim ? -b : T[A] + b;
      // a parte do bloco visível no aprovado (da borda até o fim da prancheta) tem de cobrir a peça:
      // além dela, o retângulo rotacionado desce e descobriria o canto
      const visivel = fotoNoFim ? borda : S[A] - borda;
      const sA = Math.max(sc, (Math.abs(far - alvoBorda) / visivel) * 1.02);
      const sC = Math.max(sc, sA); // retângulo rotacionado: não descobrir cantos
      bloco = put(p, i, sA, alvoBorda - borda * sA, sC, cruzCentro(sC), i);
      return;
    }
    if (atravessa || e.papel === 'faixa' || e.papel === 'apoio') {
      // divisória (onda / barra ondulada): uniforme, presa à borda da foto
      put(p, i, sc, preso(sc), sc, cruzCentro(sc), i);
    }
  });
  // apoios: os que acompanham o fundo vivem recortados dentro do bloco (vinheta) → seguem o bloco;
  // os demais seguem o elemento que acompanham (a barra ondulada segue a foto)
  for (const i of apoios) {
    const e = p.elementos[i]!;
    const alvoEl = p.elementos[e.acompanha!]!;
    const alvo = alvoEl.papel === 'fundo' && bloco ? bloco : out.find((o) => o.i === e.acompanha && o.ab[0] === p.bbox_psd[0]);
    const bx = pxBox(p, e);
    const atravessa = lo(bx, A) < ep && hi(bx, A) > ep && cobre(bx, C);
    if (alvoEl.papel === 'imagem' && atravessa) {
      put(p, i, sc, preso(sc), sc, cruzCentro(sc), i); // divisória presa à borda da foto
    } else if (alvo) segue(alvo, i);
  }
  out.sort((x, y) => x.z - y.z);

  // zona de conteúdo: do lado oposto da foto até o limite do conteúdo no aprovado, mapeado pela divisória
  const limiteSrc = fotoNoFim ? hi(cont0.bbox, A) : lo(cont0.bbox, A);
  let limite = epT + (limiteSrc - ep) * sc;
  limite = fotoNoFim ? Math.min(limite, T[A] - m) : Math.max(limite, m);
  const Z: Box = A === 0 ? [limite, m, T[0] - m, T[1] - m] : [m, m, T[0] - m, limite];
  if (!fotoNoFim && A === 1) Z[1] = limite;
  if (fotoNoFim && A === 0) [Z[0], Z[2]] = [m, limite];
  const zw = Z[2] - Z[0], zh = Z[3] - Z[1];
  if (zw <= 0 || zh <= 0) return null;

  // arranjo: prancheta cujo conteúdo tem a proporção mais parecida com a zona
  const opcoes = d.pranchetas.map((q) => conteudo(q, op)).filter((c) => c.idx.some((i) => c.p.elementos[i]!.papel === 'lettering'));
  const asp = (bx: Box) => (bx[2] - bx[0]) / (bx[3] - bx[1]);
  if (!opcoes.length) return null;
  const cc = opcoes.reduce((x, y) => (Math.abs(Math.log(asp(y.bbox) / (zw / zh))) < Math.abs(Math.log(asp(x.bbox) / (zw / zh))) ? y : x));
  const ga: Eixo = asp(cc.bbox) >= 1 ? 0 : 1;
  const gs = grupos(cc, ga);
  const gb = gs.map((g) => uniao(g.map((i) => cc.caixas.get(i)!)));
  const cw = cc.bbox[2] - cc.bbox[0], ch = cc.bbox[3] - cc.bbox[1];
  // escala: cabe na zona; o espaço que sobra no eixo dos grupos vira respiro distribuído
  const distancias = gb.slice(1).map((box, index) => {
    const previous = gb[index]!;
    const space = lo(box, ga) - hi(previous, ga);
    const smallerHeight = Math.min(box[3] - box[1], previous[3] - previous[1]);
    return Math.max(space, smallerHeight / 2);
  });
  const zlen = ga === 0 ? zw : zh;
  const naturalLength = gb.reduce((total, box) => total + hi(box, ga) - lo(box, ga), 0);
  const reserved = distancias.reduce((total, space) => total + space, 0);
  const s = Math.min(zw / cw, zh / ch, zlen / (naturalLength + reserved));
  const folga = Math.max(0, zlen - (naturalLength + reserved) * s);
  const gap = folga / (gs.length + 1);
  let cur = (ga === 0 ? Z[0] : Z[1]) + gap;
  const zc0 = ga === 0 ? Z[1] : Z[0], zc1 = ga === 0 ? Z[3] : Z[2];
  const ga2 = (1 - ga) as Eixo;
  gs.forEach((g, j) => {
    const B = gb[j]!;
    if (j > 0) cur += distancias[j - 1]! * s;
    const oG = cur - lo(B, ga) * s;
    const oX = (zc0 + zc1) / 2 - ((lo(B, ga2) + hi(B, ga2)) / 2) * s;
    for (const i of g) {
      const e = cc.p.elementos[i]!;
      const real = pxBox(cc.p, e);
      const virt = cc.caixas.get(i)!; // caixa (eventualmente realocada) no espaço da prancheta
      const [dx, dy] = [virt[0] - real[0], virt[1] - real[1]];
      const [sx, sy] = [s, s];
      const ox = (ga === 0 ? oG : oX) + dx * s;
      const oy = (ga === 0 ? oX : oG) + dy * s;
      const c: Colocacao = { i, papel: e.papel, nome: e.nome, caminho: e.caminho, sx, sy, ox, oy, box: [0, 0, 0, 0], z: 1000 + i, ab: ab(cc.p) };
      c.box = caixa(c, real);
      if (e.papel === 'logo' && op.logoVisivel) c.z = 2000;
      out.push(c);
    }
    cur += (hi(B, ga) - lo(B, ga)) * s + gap;
  });
  if (cc.p !== p) avisos.push(`arranjo do conteúdo vindo da prancheta ${cc.p.nome}`);
  return { prancheta: p.nome, indice: p.indice, origem: { w: p.w, h: p.h, bbox_psd: p.bbox_psd }, alvo: { w, h, sangria: b, margem: m }, k, elementos: out, avisos };
}
