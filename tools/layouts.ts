// Gera o job dos adapters (Photoshop + InDesign) a partir do diretriz.json e do catálogo.
//
// Uso: tsx tools/layouts.ts <campanha> <diretriz.json> <diretrizes|todos|id,id,...> <job.json>
//        [--inputs <dir no Mac>] [--saida <dir no Mac>]
// O job é autocontido (caminhos absolutos do Mac, px para o Photoshop, mm para o InDesign).
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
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
  type Paths,
} from '../packages/core/src/index.js';

export function buildJob(paths: Paths, slug: string, d: Diretriz, sel: string, saida: string, logoOverride?: string) {
  const cat = loadCatalog(paths);
  const camp = loadCampaign(paths, slug);
  const brand = loadBrand(paths, camp.brand);
  const kv = camp.kvs.find((k) => k.aprovado);
  if (!kv) throw new Error('nenhum KV aprovado em campaign.yaml (kvs[].aprovado)');
  const logoImpresso = logoOverride ?? (kv.logo_impresso ? resolve(paths.inputs, kv.logo_impresso) : null);
  const ids =
    sel === 'diretrizes'
      ? [...new Set(Object.values(cat.diretrizes))]
      : sel === 'todos'
        ? cat.formatos.map((f) => f.id)
        : sel.split(',');
  if (!Array.isArray(d.pranchetas) || !d.pranchetas.length) throw new Error('o PSD aprovado não contém pranchetas de referência');
  for (const prancheta of d.pranchetas) {
    if (!(prancheta.w > 0 && prancheta.h > 0) || !prancheta.elementos.length) {
      throw new Error(`Prancheta sem geometria ou camadas utilizáveis: ${prancheta.nome}`);
    }
  }
  const formatos = [...new Set(ids.map((id) => id.trim()))].map((id) => {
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
    if (f.faces === 2) avisos.push('frente e verso usam a mesma composição');
    if (f.area_conteudo || f.area_segura) avisos.push('área de conteúdo/segura declarada: ainda não aplicada pelo motor (usa a peça inteira)');
    if (f.unidade === 'px') {
      const l = retarget(d, { w: f.medida.w, h: f.medida.h }, { logoVisivel: kv.logo_vertical_visivel, fotoMax });
      if (f.frames?.length) avisos.push(`GIF com ${f.frames.length} frames no catálogo; a campanha não tem oferta/CTA: sai 1 frame (conceito)`);
      return {
        id: f.id,
        base,
        tipo: 'digital' as const,
        prancheta: l.prancheta,
        ab: l.origem.bbox_psd.slice(0, 2),
        wpx: f.medida.w,
        hpx: f.medida.h,
        res: f.video?.dpi ?? cat.regras.digital.ppi_metadado,
        bleedPx: 0,
        saidas: f.saidas,
        limite_bytes: f.limite_bytes ?? null,
        elementos: l.elementos.map((e) => ({ papel: e.papel, nome: e.nome, caminho: e.caminho, z: e.z, ab: e.ab, sx: e.sx, sy: e.sy, ox: r(e.ox), oy: r(e.oy) })),
        avisos: [...avisos, ...l.avisos],
      };
    }
    const g = printGeometry(f, cat);
    const l = retarget(d, { w: g.docMm.w, h: g.docMm.h, sangria: g.bleedDocMm, margem: g.safeDocMm }, { logoVisivel: kv.logo_vertical_visivel, fotoMax });
    const b = g.bleedDocMm;
    const texto = l.elementos.find((e) => e.papel === 'texto');
    const logo = l.elementos.find((e) => e.papel === 'logo');
    return {
      id: f.id,
      base,
      tipo: 'impresso' as const,
      prancheta: l.prancheta,
      ab: l.origem.bbox_psd.slice(0, 2),
      escala: docScale(f, cat),
      // link do Photoshop: caixa de sangria inteira a 300 ppi no documento, sem o texto (vivo no InDesign)
      wpx: Math.round((g.docMm.w + 2 * b) * MM_PX),
      hpx: Math.round((g.docMm.h + 2 * b) * MM_PX),
      res: PPI,
      bleedPx: r(b * MM_PX),
      saidas: ['psd'],
      ocultar: logoImpresso && logo ? ['texto', 'logo'] : ['texto'],
      elementos: l.elementos.map((e) => ({
        papel: e.papel,
        nome: e.nome,
        caminho: e.caminho,
        z: e.z,
        ab: e.ab,
        sx: e.sx * MM_PX,
        sy: e.sy * MM_PX,
        ox: r((e.ox + b) * MM_PX),
        oy: r((e.oy + b) * MM_PX),
      })),
      indesign: {
        docMm: g.docMm,
        bleedMm: b,
        faces: f.faces,
        // texto vivo: caixa em mm do documento + fator mm por px da prancheta (para o corpo do texto)
        texto: texto ? { caminho: texto.caminho, box: texto.box.map(r), mmPorPx: texto.sx } : null,
        logo: logo ? { box: logo.box.map(r) } : null,
        saidas: f.saidas,
      },
      avisos: [...avisos, ...l.avisos],
    };
  });

  const job = {
    campanha: slug,
    psd: resolve(paths.inputs, kv.arquivo),
    logo_impresso: logoImpresso,
    saida,
    fonte: brand.tipografia.familia,
    fonte_estilo: kv.fonte_estilo,
    swatches: ['azul', 'laranja'].flatMap((k) => {
      const cor = brand.cores[k];
      return cor ? [{ nome: cor.pantone ?? k, cmyk: cor.cmyk, rgb: cor.rgb }] : [];
    }),
    perfil_cmyk: 'Coated FOGRA39 (ISO 12647-2:2004)',
    pecas,
  };
  return job;
}

export function writeJob(jobPath: string, job: ReturnType<typeof buildJob>) {
  writeFileSync(jobPath, JSON.stringify(job));
  for (const p of job.pecas) {
    console.log(`${p.id} ← ${p.prancheta}  ${p.wpx}×${p.hpx}px${p.avisos.length ? '  ⚠ ' + p.avisos.join(' | ') : ''}`);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [slug, diretrizPath, sel, jobPath, ...rest] = process.argv.slice(2);
  if (!slug || !diretrizPath || !sel || !jobPath) {
    console.error('uso: tsx tools/layouts.ts <campanha> <diretriz.json> <diretrizes|todos|ids> <job.json> [--inputs dir] [--saida dir]');
    process.exit(1);
  }
  const options = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i];
    const value = rest[i + 1];
    if ((key !== '--inputs' && key !== '--saida') || !value) throw new Error(`opção inválida: ${key}`);
    options.set(key, resolve(value));
  }
  const paths = resolvePaths(process.env.DESDOBRADOR_ROOT);
  paths.inputs = options.get('--inputs') ?? (process.env.DESDOBRADOR_INPUTS ? paths.inputs : join(homedir(), 'Downloads'));
  const d = JSON.parse(readFileSync(diretrizPath, 'utf8')) as Diretriz;
  writeJob(jobPath, buildJob(paths, slug, d, sel, options.get('--saida') ?? join(homedir(), 'Downloads', 'desdobrador', 'outputs', slug)));
}
