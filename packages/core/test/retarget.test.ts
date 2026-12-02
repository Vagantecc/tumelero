import { describe, expect, it } from 'vitest';
import { escolherPrancheta, retarget, type Diretriz } from '../src/layout/retarget.js';

// Diretriz sintética no formato de tools/diretriz.py: H 16:9, V 9:16, ultra-H 5,7:1
const el = (papel: string, nome: string, bbox: number[], acompanha?: number) => ({ papel, nome, tipo: 'smartobject', caminho: [0], bbox, acompanha }) as any;
const d: Diretriz = {
  arquivo: 'kv.psd',
  pranchetas: [
    { indice: 0, nome: 'H', w: 4000, h: 2250, bbox_psd: [0, 0, 4000, 2250], elementos: [
      el('imagem', 'foto', [-0.01, -0.05, 1.01, 0.97]),
      el('faixa', 'bloco', [-0.15, 0.6, 1.23, 1.7]),
      el('fundo', 'bg', [-1.9, -2.2, 1.7, 2.5]),
      el('texto', 'conceito', [0.5, 0.72, 0.93, 0.82]),
      el('lettering', 'VERÃO', [0.07, 0.45, 0.48, 0.84]),
      el('apoio', 'brilho', [0.02, 0.42, 0.2, 0.69], 0),
      el('logo', 'logo', [0.28, 0.82, 0.46, 0.87]),
    ] },
    { indice: 1, nome: 'V', w: 2250, h: 4000, bbox_psd: [0, 0, 2250, 4000], elementos: [
      el('imagem', 'foto', [-0.28, 0.49, 1.43, 1.03]),
      el('logo', 'logo', [0.38, 0.29, 0.7, 0.32]),
      el('lettering', 'VERÃO', [0.16, 0.08, 0.87, 0.3]),
      el('texto', 'conceito', [0.12, 0.33, 0.88, 0.38]),
    ] },
    { indice: 2, nome: 'UH', w: 4000, h: 700, bbox_psd: [0, 0, 4000, 700], elementos: [
      el('imagem', 'foto', [-0.05, -0.1, 0.46, 1.53]),
      el('faixa', 'bloco', [0.34, -0.83, 1.75, 2.97]),
      el('lettering', 'VERÃO', [0.41, -0.02, 0.67, 0.74]),
      el('logo', 'logo', [0.5, 0.78, 0.63, 0.88]),
      el('texto', 'conceito', [0.73, 0.35, 0.96, 0.71]),
    ] },
  ],
};
const inside = (b: any, a: { w: number; h: number; margem: number }) =>
  b[0] >= a.margem - 1e-6 && b[1] >= a.margem - 1e-6 && b[2] <= a.w - a.margem + 1e-6 && b[3] <= a.h - a.margem + 1e-6;
const overlap = (a: any, b: any) => Math.min(a[2], b[2]) > Math.max(a[0], b[0]) && Math.min(a[3], b[3]) > Math.max(a[1], b[1]);
const by = (l: ReturnType<typeof retarget>, p: string) => l.elementos.find((e) => e.papel === p)!;

describe('retarget', () => {
  it('escolhe a prancheta de proporção mais próxima', () => {
    expect(escolherPrancheta(d, 800, 80).nome).toBe('UH');
    expect(escolherPrancheta(d, 420, 130).nome).toBe('UH');
    expect(escolherPrancheta(d, 100, 120).nome).toBe('V');
    expect(escolherPrancheta(d, 300, 600).nome).toBe('V');
    expect(escolherPrancheta(d, 970, 250).nome).toBe('UH');
    expect(escolherPrancheta(d, 300, 250).nome).toBe('H');
  });

  it.each([
    [800, 80, 3, 5],
    [420, 130, 3, 5],
    [100, 120, 0.5, 1],
    [300, 600, 0, undefined],
    [300, 250, 0, undefined],
  ])('alvo %sx%s: fundo/faixas/foto cobrem a sangria, textos na área segura sem sobreposição', (w, h, sangria, margem) => {
    const l = retarget(d, { w, h, sangria, margem }, { logoVisivel: true });
    const b = l.alvo.sangria;
    for (const e of l.elementos) {
      if (e.papel === 'fundo') expect(e.box[0] <= -b && e.box[1] <= -b && e.box[2] >= w + b && e.box[3] >= h + b).toBe(true);
      if (['lettering', 'texto', 'logo'].includes(e.papel)) expect(inside(e.box, l.alvo)).toBe(true);
    }
    const [L, T, G] = ['lettering', 'texto', 'logo'].map((p) => by(l, p).box);
    expect(overlap(T, L)).toBe(false);
    expect(overlap(G, L)).toBe(false);
    expect(overlap(G, T)).toBe(false);
    expect(l.avisos.filter((a) => a.includes('sobrepõe'))).toEqual([]);
  });

  it('escala uniforme em lettering/texto/logo; faixa esticada na largura', () => {
    const l = retarget(d, { w: 800, h: 80, sangria: 3, margem: 5 });
    for (const p of ['lettering', 'texto', 'logo']) expect(by(l, p).sx).toBeCloseTo(by(l, p).sy, 9);
    const f = by(l, 'faixa');
    expect(f.box[2]).toBeGreaterThanOrEqual(803);
    expect(f.box[1] <= -3 && f.box[3] >= 83).toBe(true);
  });

  it('foto no canto: imagem ultra-H continua sangrando à esquerda, em cima e embaixo', () => {
    const l = retarget(d, { w: 800, h: 80, sangria: 3, margem: 5 });
    const f = by(l, 'imagem').box;
    expect(f[0]).toBeLessThanOrEqual(-3);
    expect(f[1]).toBeLessThanOrEqual(-3);
    expect(f[3]).toBeGreaterThanOrEqual(83);
    expect(f[2]).toBeLessThan(400); // canto, não a peça toda
    // o bloco começa antes de a foto acabar (sem buraco entre os dois)
    expect(by(l, 'faixa').box[0]).toBeLessThan(f[2]);
  });

  it('zonas: foto, divisória presa à borda da foto e conteúdo sem sobrepor a foto', () => {
    const l = retarget(d, { w: 420, h: 130, sangria: 3, margem: 5 });
    const foto = by(l, 'imagem').box;
    for (const p of ['lettering', 'texto', 'logo']) expect(by(l, p).box[0]).toBeGreaterThanOrEqual(by(l, 'faixa').box[0]);
    // bloco começa antes de a foto acabar
    expect(by(l, 'faixa').box[0]).toBeLessThan(foto[2]);
  });

  it('alinha a borda interna da foto à divisória com sangria e largura limitada', () => {
    const ultra = d.pranchetas[2]!;
    const divider = { ...el('apoio', 'divisória', [0.43, -0.1, 0.49, 1.1], 0), origem: 'tag' };
    const source = { ...d, pranchetas: [...d.pranchetas.slice(0, 2), { ...ultra, elementos: [...ultra.elementos, divider] }] };
    const layout = retarget(source, { w: 800, h: 80, sangria: 3, margem: 5 }, { fotoMax: 0.12 });
    const photo = by(layout, 'imagem');
    const wave = layout.elementos.find((element) => element.nome === 'divisória')!;
    const seam = 0.46 * ultra.w;
    expect(wave.ox + seam * wave.sx).toBeCloseTo(photo.ox + seam * photo.sx, 8);
    expect(photo.box[0]).toBeLessThanOrEqual(-3);
  });

  it('mantém o apoio explícito com seu elemento, mesmo sobre o lettering', () => {
    const source = { ...d, pranchetas: d.pranchetas.map((board) => ({
      ...board,
      elementos: board.elementos.map((element) => element.nome === 'brilho'
        ? { ...element, origem: 'tag' as const }
        : element),
    })) };
    const layout = retarget(source, { w: 300, h: 250 });
    const support = layout.elementos.find((element) => element.nome === 'brilho')!;
    expect(support.sx).toBe(by(layout, 'imagem').sx);
    expect(support.ox).toBe(by(layout, 'imagem').ox);
  });

  it('apoio acompanha o lettering quando está sobre ele', () => {
    const l = retarget(d, { w: 300, h: 250 });
    const br = l.elementos.find((e) => e.nome === 'brilho')!;
    const le = by(l, 'lettering');
    expect(br.sx).toBe(le.sx);
    expect(br.ox).toBe(le.ox);
  });

  it('logo encoberto no aprovado fica visível com logoVisivel', () => {
    const l = retarget(d, { w: 300, h: 600 }, { logoVisivel: true });
    expect(overlap(by(l, 'logo').box, by(l, 'lettering').box)).toBe(false);
    expect(by(l, 'logo').z).toBe(Math.max(...l.elementos.map((e) => e.z)));
  });
});
