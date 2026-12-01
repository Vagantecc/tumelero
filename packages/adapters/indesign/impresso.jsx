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
function writeText(p, t) { var f = new File(p); f.encoding = 'UTF-8'; f.open('w'); f.write(t); f.close(); }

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
  // quebra antes do trecho de outra cor (ex.: "MUITAS OFERTAS." em amarelo), como no KV
  var txt = info.conteudo.replace(/\r\n|\n/g, '\r'), tr = info.trechos;
  if (tr.length > 1 && tr[1].rgb && tr[0].rgb && tr[1].rgb.join() != tr[0].rgb.join() && txt.charAt(tr[1].de - 1) == ' ')
    txt = txt.substring(0, tr[1].de - 1) + '\n' + txt.substring(tr[1].de);
  tf.contents = txt;
  tf.parentStory.hyphenation = false;
  tf.textFramePreferences.verticalJustification = VerticalJustification.CENTER_ALIGN;
  tf.textFramePreferences.insetSpacing = [0, 0, 0, 0];
  var pt = 72 / 25.4 * t.mmPorPx; // pt por px da prancheta
  var faltando = [];
  for (var i = 0; i < info.trechos.length; i++) {
    var r = info.trechos[i];
    if (r.ate <= r.de) continue;
    var est = estiloDe(r.fonte), f = fonte(job.fonte, est);
    if (!f) { faltando.push(est); f = fonte(job.fonte, 'Bold'); }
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
  // se não couber na caixa do motor, reduz o corpo (nunca abaixo de 60%)
  for (var n = 0; n < 20 && tf.overflows; n++) {
    var sz = tf.parentStory.characters.everyItem().pointSize;
    for (var k = 0; k < tf.parentStory.characters.length; k++) tf.parentStory.characters[k].pointSize = sz[k] * 0.97;
  }
  if (tf.overflows) log(p.id + ': ALERTA texto não coube na caixa');
  if (faltando.length) log(p.id + ': ALERTA estilo(s) ' + faltando.join(', ') + ' não ativos; usado Bold');
  return tf;
}

function peca(job, p) {
  var pasta = job.saida + '/' + p.id, g = p.indesign, B = g.bleedMm;
  var link = new File(pasta + '/' + p.base + '.psd');
  if (!link.exists) { log(p.id + ': ERRO link PSD ausente (rode o Photoshop antes)'); return; }
  var info = readJSON(pasta + '/texto.json');
  var doc = app.documents.add(false);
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
  try { doc.cmykProfile = job.perfil_cmyk; } catch (e) { log(p.id + ': ALERTA perfil ' + job.perfil_cmyk + ' não encontrado'); }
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
    if (g.texto && info) texto(doc, page, job, p, info);
  }
  var base = pasta + '/' + p.base;
  doc.save(new File(base + '.indd'));
  doc.exportFile(ExportFormat.INDESIGN_MARKUP, new File(base + '.idml'));
  var preset = app.pdfExportPresets.itemByName('[PDF/X-1a:2001]');
  with (app.pdfExportPreferences) { pageRange = PageRange.ALL_PAGES; useDocumentBleedWithPDF = true; }
  doc.exportFile(ExportFormat.PDF_TYPE, new File(base + '.pdf'), false, preset);
  with (app.pngExportPreferences) { exportResolution = 2000 / g.docMm.w * 25.4 > 300 ? 300 : 2000 / g.docMm.w * 25.4; pngExportRange = PNGExportRangeEnum.EXPORT_RANGE; pageString = '1'; transparentBackground = false; }
  doc.exportFile(ExportFormat.PNG_FORMAT, new File(base + '_previa.png'));
  var pac = new Folder(pasta + '/pacote');
  pac.create();
  doc.packageForPrint(pac, true, true, true, true, true, true, true, false, false);
  doc.close(SaveOptions.NO);
  log(p.id + ': ok');
}

(function main(args) {
  var job = readJSON(args[0]), sel = args.length > 1 ? args[1] : 'todos';
  app.scriptPreferences.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
  // Objektiv Mk3 precisa estar ativa: sem ela, para e avisa (não troca de fonte)
  if (!fonte(job.fonte, 'Bold') && !fonte(job.fonte, 'Regular')) {
    writeText(job.saida + '/indesign.log', 'ERRO: fonte ' + job.fonte + ' não está ativa no InDesign. Ative pelo Adobe Fonts e rode de novo.');
    return 'ERRO: fonte ' + job.fonte + ' não ativa';
  }
  for (var i = 0; i < job.pecas.length; i++) {
    var p = job.pecas[i];
    if (p.tipo != 'impresso') continue;
    if (sel != 'todos' && (',' + sel + ',').indexOf(',' + p.id + ',') < 0) continue;
    try { peca(job, p); } catch (x) { log(p.id + ': ERRO ' + x + ' (linha ' + x.line + ')'); }
  }
  app.scriptPreferences.userInteractionLevel = UserInteractionLevels.INTERACT_WITH_ALL;
  writeText(job.saida + '/indesign.log', LOG.join('\n'));
  return LOG.join('\n');
})(arguments);
