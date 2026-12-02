// Adapter InDesign (ExtendScript) para os impressos em escala 1:10. Uso via packages/adapters/run.sh:
//   do script file "impresso.jsx" language javascript with arguments {"<job.json>", "<ids|todos>"}
// Pré-requisito: o adapter do Photoshop já gerou o link PSD (300 ppi no documento) e o
// texto.json de cada peça. Monta o documento no tamanho 1:10 com sangria, coloca o PSD como
// link, recria o conceito como texto vivo em Objektiv Mk3, cria os swatches Pantone como cor
// de processo com o CMYK do MIV, salva INDD e exporta PDF/X-1a, IDML, prévia PNG e pacote.
#targetengine 'desdobrador'

var LOG = [];
function log(s) { LOG.push(s); }
function readJSON(p) { var f = new File(p); f.encoding = 'UTF-8'; if (!f.open('r')) return null; var t = f.read(); f.close(); return eval('(' + t + ')'); }
function writeText(p, t) { var f = new File(p); f.encoding = 'UTF-8'; if (!f.open('w')) throw new Error('Não foi possível gravar ' + p); f.write(t); f.close(); }

function fonte(family, estilo) {
  var f = app.fonts.itemByName(family + '\t' + estilo);
  return f.isValid && f.status == FontStatus.INSTALLED ? f : null;
}
// PostScript "ObjektivMk3-Bold" → estilo "Bold"; "ObjektivMk3-MediumItalic" → "Medium Italic"
function estiloDe(ps) {
  var s = String(ps || '').split('-').pop() || 'Regular';
  return s.replace(/([a-z])([A-Z])/g, '$1 $2');
}

function cor(doc, rgb, job) {
  if (!rgb) return doc.swatches.itemByName('Black');
  if (rgb[0] > 245 && rgb[1] > 245 && rgb[2] > 245) return doc.swatches.itemByName('Paper');
  for (var i = 0; i < job.swatches.length; i++) {
    var s = job.swatches[i].rgb;
    if (Math.abs(s[0] - rgb[0]) + Math.abs(s[1] - rgb[1]) + Math.abs(s[2] - rgb[2]) < 30) return doc.colors.itemByName(job.swatches[i].nome);
  }
  // cor de campanha fora do MIV (ex.: amarelo do KV): RGB do PSD, convertida para FOGRA39 no PDF/X-1a
  var nome = 'KV ' + rgb.join('-'), c = doc.colors.itemByName(nome);
  if (!c.isValid) c = doc.colors.add({ name: nome, model: ColorModel.PROCESS, space: ColorSpace.RGB, colorValue: rgb });
  return c;
}

function texto(doc, page, job, p, info) {
  var t = p.indesign.texto, b = t.box;
  var tf = page.textFrames.add({ geometricBounds: [b[1], b[0], b[3], b[2]], label: '@texto' });
  tf.contents = info.conteudo.replace(/\r\n|\n/g, '\r');
  tf.parentStory.hyphenation = false;
  tf.textFramePreferences.verticalJustification = VerticalJustification.CENTER_ALIGN;
  tf.textFramePreferences.insetSpacing = [0, 0, 0, 0];
  var pt = 72 / 25.4 * t.mmPorPx; // pt por px da prancheta
  var count = tf.parentStory.characters.length;
  for (var i = 0; i < info.trechos.length; i++) {
    var r = info.trechos[i];
    if (r.ate <= r.de || r.de >= count) continue;
    var est = estiloDe(r.fonte), f = fonte(job.fonte, est);
    if (!f) throw new Error('Ative ' + job.fonte + ' ' + est + ' no InDesign.');
    var cs = tf.parentStory.characters.itemByRange(r.de, Math.min(r.ate, tf.parentStory.characters.length) - 1);
    cs.appliedFont = f;
    if (r.px) cs.pointSize = r.px * pt;
    if (r.leadingPx) cs.leading = r.leadingPx * pt;
    if (r.tracking != null) cs.tracking = r.tracking;
    cs.fillColor = cor(doc, r.rgb, job);
    if (info.caixaAlta) cs.capitalization = Capitalization.ALL_CAPS;
  }
  var al = { left: Justification.LEFT_ALIGN, center: Justification.CENTER_ALIGN, right: Justification.RIGHT_ALIGN };
  tf.parentStory.justification = al[info.alinhamento] || Justification.LEFT_ALIGN;
  for (var n = 0; n < 16 && tf.overflows; n++) {
    for (var k = 0; k < count; k++) {
      var ch = tf.parentStory.characters[k];
      ch.pointSize = ch.pointSize * 0.97;
      if (typeof ch.leading == 'number') ch.leading = ch.leading * 0.97;
    }
  }
  if (tf.overflows) throw new Error('Conceito excede a caixa de texto. Ajuste a composição.');
  return tf;
}

function configurePdf(target, job) {
  target.pdfDestinationProfile = job.perfil_cmyk;
  target.pdfXProfile = job.perfil_cmyk;
  target.useDocumentBleedWithPDF = true;
  target.exportAsSinglePages = false;
}

function peca(job, p, preset) {
  var pasta = job.saida + '/' + p.id, g = p.indesign, B = g.bleedMm;
  var link = new File(pasta + '/' + p.base + '.psd');
  if (!link.exists) throw new Error('Link PSD ausente (rode o Photoshop antes).');
  var info = readJSON(pasta + '/texto.json');
  if (g.texto && !info) throw new Error('Dados do texto vivo ausentes.');
  var doc = app.documents.add(false);
  try {
    doc.viewPreferences.horizontalMeasurementUnits = MeasurementUnits.MILLIMETERS;
    doc.viewPreferences.verticalMeasurementUnits = MeasurementUnits.MILLIMETERS;
    doc.viewPreferences.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
    doc.zeroPoint = [0, 0];
    with (doc.documentPreferences) {
      facingPages = false; pagesPerDocument = g.faces || 1;
      pageWidth = g.docMm.w + 'mm'; pageHeight = g.docMm.h + 'mm';
      documentBleedUniformSize = true; documentBleedTopOffset = B + 'mm';
    }
    doc.marginPreferences.properties = { top: 0, left: 0, bottom: 0, right: 0 };
    doc.cmykProfile = job.perfil_cmyk;
    try { doc.rgbProfile = 'sRGB IEC61966-2.1'; } catch (e) {}
    for (var s = 0; s < job.swatches.length; s++) {
      var sw = job.swatches[s];
      if (!doc.colors.itemByName(sw.nome).isValid) doc.colors.add({ name: sw.nome, model: ColorModel.PROCESS, space: ColorSpace.CMYK, colorValue: sw.cmyk });
    }
    for (var pg = 0; pg < doc.pages.length; pg++) {
      var page = doc.pages[pg];
      var fr = page.rectangles.add({ geometricBounds: [-B, -B, g.docMm.h + B, g.docMm.w + B], label: '@arte', strokeWeight: 0 });
      fr.place(link);
      fr.fit(FitOptions.CONTENT_TO_FRAME);
      if (g.texto) texto(doc, page, job, p, info);
      if (g.logo && job.logo_impresso) {
        var b = g.logo.box;
        var logo = page.rectangles.add({ geometricBounds: [b[1], b[0], b[3], b[2]], label: '@logo vetorial', strokeWeight: 0 });
        app.pdfPlacePreferences.pdfCrop = PDFCrop.CROP_CONTENT_VISIBLE_LAYERS;
      app.pdfPlacePreferences.pageNumber = 1;
      logo.place(new File(job.logo_impresso));
        logo.fit(FitOptions.PROPORTIONALLY);
        logo.fit(FitOptions.CENTER_CONTENT);
      }
    }
    var base = pasta + '/' + p.base;
    doc.save(new File(base + '.indd'));
    doc.exportFile(ExportFormat.INDESIGN_MARKUP, new File(base + '.idml'));
    app.pdfExportPreferences.pageRange = PageRange.ALL_PAGES;
    doc.exportFile(ExportFormat.PDF_TYPE, new File(base + '.pdf'), false, preset);
    with (app.pngExportPreferences) {
      exportResolution = Math.min(2400, Math.ceil(2000 * 25.4 / Math.max(g.docMm.w, g.docMm.h)));
      pngExportRange = PNGExportRangeEnum.EXPORT_RANGE;
      pageString = '+1';
      transparentBackground = false;
      useDocumentBleeds = false;
      antiAlias = true;
    }
    var preview = new File(base + '_previa.png');
    doc.exportFile(ExportFormat.PNG_FORMAT, preview);
    if (!preview.exists) {
      var exports = new Folder(pasta).getFiles(p.base + '_previa*.png');
      if (exports.length != 1 || !exports[0].rename(p.base + '_previa.png')) {
        throw new Error('O InDesign não exportou a prévia da primeira página.');
      }
    }
    var pac = new Folder(pasta + '/pacote');
    pac.create();
    if (!doc.packageForPrint(pac, true, true, true, true, true, false, true)) throw new Error('Não foi possível empacotar a peça.');
  } finally {
    doc.close(SaveOptions.NO);
  }
  log(p.id + ': ok');
}

(function main(args) {
  var job = readJSON(args[0]), sel = args.length > 1 ? args[1] : 'todos';
  var interaction = app.scriptPreferences.userInteractionLevel;
  var pdfRange = app.pdfExportPreferences.pageRange;
  var png = app.pngExportPreferences.properties;
  var crop = app.pdfPlacePreferences.pdfCrop, pageNumber = app.pdfPlacePreferences.pageNumber;
  var preset = null;
  try {
    app.scriptPreferences.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
    if (!fonte(job.fonte, job.fonte_estilo || 'Regular')) {
      throw new Error('Ative ' + job.fonte + ' ' + (job.fonte_estilo || 'Regular') + ' no InDesign.');
    }
    var original = app.pdfExportPresets.itemByName('[PDF/X-1a:2001]');
    if (!original.isValid) throw new Error('Predefinição PDF/X-1a:2001 indisponível.');
    preset = original.duplicate();
    configurePdf(preset, job);
    if (sel == 'preflight') {
      log('preflight: ok');
    } else {
      for (var i = 0; i < job.pecas.length; i++) {
        var p = job.pecas[i];
        if (p.tipo != 'impresso') continue;
        if (sel != 'todos' && (',' + sel + ',').indexOf(',' + p.id + ',') < 0) continue;
        try { peca(job, p, preset); } catch (x) { log(p.id + ': ERRO ' + x + ' (linha ' + x.line + ')'); }
      }
    }
  } catch (x) {
    log('ERRO: ' + x);
  } finally {
    if (preset && preset.isValid) preset.remove();
    app.pdfExportPreferences.pageRange = pdfRange;
    app.pngExportPreferences.properties = png;
    app.pdfPlacePreferences.pdfCrop = crop;
    app.pdfPlacePreferences.pageNumber = pageNumber;
    app.scriptPreferences.userInteractionLevel = interaction;
    writeText(job.saida + '/indesign.log', LOG.join('\n'));
  }
  return LOG.join('\n');
})(arguments);
