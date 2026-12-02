// Gera o job dos adapters (Photoshop + InDesign) a partir do diretriz.json e do catálogo.
//
// Uso: tsx tools/layouts.ts <campanha> <diretriz.json> <diretrizes|todos|id,id,...> <job.json>
//        [--inputs <dir no Mac>] [--saida <dir no Mac>]
// O job é autocontido (caminhos absolutos do Mac, px para o Photoshop, mm para o InDesign).
import { readFileSync, writeFileSync } from 'node:fs';
import {
  docScale,
  loadBrand,
  loadCampaign,
  loadCatalog,
  outputName,
  printGeometry,
  resolvePaths,
  retarget,
  type Diretriz,
  type Format,
} from '../packages/core/src/index.js';

const [slug, diretrizPath, sel, jobPath, ...rest] = process.argv.slice(2);
if (!slug || !diretrizPath || !sel || !jobPath) {
  console.error('uso: tsx tools/layouts.ts <campanha> <diretriz.json> <diretrizes|todos|ids> <job.json> [--inputs dir] [--saida dir]');
  process.exit(1);
}
const opt = (k: string, d: string) => {
  const i = rest.indexOf(k);
  return i >= 0 && rest[i + 1] ? rest[i + 1]! : d;
};
const inputs = opt('--inputs', process.env.DESDOBRADOR_INPUTS ?? '/Users/serafini/Downloads');
const saida = opt('--saida', '/Users/serafini/Downloads/desdobrador/outputs/' + slug);

const paths = resolvePaths();
const cat = loadCatalog(paths);
const camp = loadCampaign(paths, slug);
const brand = loadBrand(paths, camp.brand);
const kv = camp.kvs.find((k) => k.aprovado);
if (!kv) throw new Error('nenhum KV aprovado em campaign.yaml (kvs[].aprovado)');
const d = JSON.parse(readFileSync(diretrizPath, 'utf8')) as Diretriz;

const ids =
  sel === 'diretrizes'
    ? [...new Set(Object.values(cat.diretrizes))]
    : sel === 'todos'
      ? cat.formatos.map((f) => f.id)
      : sel.split(',');
const formatos = ids.map((id) => {
  const f = cat.formatos.find((x) => x.id === id);
  if (!f) throw new Error(`formato desconhecido: ${id}`);
  return f;
});

const PPI = cat.regras.ppi_documento?.ideal ?? 300;
const MM_PX = PPI / 25.4;
const r = (n: number) => Math.round(n * 1000) / 1000;

const pecas = formatos.map((f: Format) => {
  const nome = (ext: string) =>
    outputName({ prefix: brand.prefixo_arquivo, campaign: camp.nome, phase: camp.phases[0]!, format: f, catalog: cat, version: 1, ext });
  const base = nome('x').replace(/\.x$/, '');
  const avisos: string[] = [];
  const fotoMax = camp.regras_composicao.find((r) => r.formatos.includes(f.id))?.foto_largura;
  if (f.area_conteudo || f.area_segura) avisos.push('área de conteúdo/segura declarada: ainda não aplicada pelo motor (usa a peça inteira)');
  if (f.unidade === 'px') {
    const l = retarget(d, { w: f.medida.w, h: f.medida.h }, { logoVisivel: kv.logo_vertical_visivel, fotoMax });
    if (f.frames?.length) avisos.push(`GIF com ${f.frames.length} frames no catálogo; a campanha não tem oferta/CTA: sai 1 frame (conceito)`);
    return {
      id: f.id,
      base,
      tipo: 'digital',
      prancheta: l.prancheta,
      ab: l.origem.bbox_psd.slice(0, 2),
      wpx: f.medida.w,
      hpx: f.medida.h,
      res: cat.regras.digital?.ppi_metadado ?? 72,
      bleedPx: 0,
      saidas: f.saidas,
      limite_bytes: f.limite_bytes ?? null,
      elementos: l.elementos.map((e) => ({ papel: e.papel, nome: e.nome, caminho: e.caminho, z: e.z, ab: e.ab, sx: r(e.sx), sy: r(e.sy), ox: r(e.ox), oy: r(e.oy) })),
      avisos: [...avisos, ...l.avisos],
    };
  }
  const g = printGeometry(f, cat);
  const l = retarget(d, { w: g.docMm.w, h: g.docMm.h, sangria: g.bleedDocMm, margem: g.safeDocMm }, { logoVisivel: kv.logo_vertical_visivel, fotoMax });
  const b = g.bleedDocMm;
  const texto = l.elementos.find((e) => e.papel === 'texto');
  return {
    id: f.id,
    base,
    tipo: 'impresso',
    prancheta: l.prancheta,
    ab: l.origem.bbox_psd.slice(0, 2),
    escala: docScale(f, cat),
    // link do Photoshop: caixa de sangria inteira a 300 ppi no documento, sem o texto (vivo no InDesign)
    wpx: Math.round((g.docMm.w + 2 * b) * MM_PX),
    hpx: Math.round((g.docMm.h + 2 * b) * MM_PX),
    res: PPI,
    bleedPx: r(b * MM_PX),
    saidas: ['psd'],
    ocultar: ['texto'],
    elementos: l.elementos.map((e) => ({
      papel: e.papel,
      nome: e.nome,
      caminho: e.caminho,
      z: e.z,
      ab: e.ab,
      sx: r(e.sx * MM_PX),
      sy: r(e.sy * MM_PX),
      ox: r((e.ox + b) * MM_PX),
      oy: r((e.oy + b) * MM_PX),
    })),
    indesign: {
      docMm: g.docMm,
      bleedMm: b,
      faces: f.faces,
      // texto vivo: caixa em mm do documento + fator mm por px da prancheta (para o corpo do texto)
      texto: texto ? { caminho: texto.caminho, box: texto.box.map(r), mmPorPx: r(texto.sx) } : null,
      saidas: f.saidas,
    },
    avisos: [...avisos, ...l.avisos],
  };
});

const cor = (k: keyof typeof brand.cores) => brand.cores[k];
const job = {
  campanha: slug,
  psd: `${inputs}/${kv.arquivo}`,
  saida,
  fonte: brand.tipografia.familia,
  swatches: (['azul', 'laranja'] as const).map((k) => ({ nome: cor(k).pantone ?? k, cmyk: cor(k).cmyk, rgb: cor(k).rgb })),
  perfil_cmyk: 'Coated FOGRA39 (ISO 12647-2:2004)',
  pecas,
};
writeFileSync(jobPath, JSON.stringify(job));
for (const p of pecas) console.log(`${p.id} ← ${p.prancheta}  ${p.wpx}×${p.hpx}px  ${p.base}${p.avisos.length ? '  ⚠ ' + p.avisos.join(' | ') : ''}`);
