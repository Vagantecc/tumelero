// Adapter Photoshop (ExtendScript). Uso via packages/adapters/run.sh:
//   do javascript file "desdobrar.jsx" with arguments {"<job.json>", "<id,id|todos>"}
// Para cada peça do job (tools/layouts.ts): cria um documento, DUPLICA os layers originais do
// PSD aprovado (smart objects, estilos e texto continuam editáveis), aplica a transformação
// afim do motor (escala por eixo + posição) e salva PSD (+ PNG/JPG/GIF para os digitais).
// Também extrai os estilos do texto (fonte, corpo, cores por trecho) para o adapter do InDesign.
#target photoshop

var LOG = [];
function log(s) { LOG.push(s); }
function readJSON(p) { var f = new File(p); f.encoding = 'UTF-8'; f.open('r'); var t = f.read(); f.close(); return eval('(' + t + ')'); }
function writeText(p, t) { var f = new File(p); f.encoding = 'UTF-8'; if (!f.open('w')) throw new Error('Não foi possível gravar ' + p); f.write(t); f.close(); }
function q(s) { return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r') + '"'; }
function toJSON(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return q(v);
  var o = [], k;
  if (v instanceof Array) { for (k = 0; k < v.length; k++) o.push(toJSON(v[k])); return '[' + o.join(',') + ']'; }
  for (k in v) if (v.hasOwnProperty(k)) o.push(q(k) + ':' + toJSON(v[k]));
  return '{' + o.join(',') + '}';
}
function cT(s) { return charIDToTypeID(s); }
function sT(s) { return stringIDToTypeID(s); }

// caminho do psd-tools (índices de baixo para cima) → layer do DOM (de cima para baixo)
function layerAt(doc, caminho) {
  var node = doc;
  for (var i = 0; i < caminho.length; i++) {
    var list = node.layers;
    node = list[list.length - 1 - caminho[i]];
  }
  return node;
}
function bnds(l) {
  var b;
  try { b = l.boundsNoEffects; } catch (e) { b = l.bounds; }
  return [b[0].as('px'), b[1].as('px'), b[2].as('px'), b[3].as('px')];
}

// estilos do texto via Action Manager: trechos com fonte, corpo (px na prancheta) e cor
function textInfo(doc, layer) {
  doc.activeLayer = layer;
  var ref = new ActionReference();
  ref.putEnumerated(cT('Lyr '), cT('Ordn'), cT('Trgt'));
  var d = executeActionGet(ref), tk = d.getObjectValue(sT('textKey'));
  var yy = 1;
  if (tk.hasKey(sT('transform'))) yy = tk.getObjectValue(sT('transform')).getDouble(sT('yy'));
  var res = doc.resolution, k = yy * res / 72;
  var runs = [], list = tk.getList(sT('textStyleRange'));
  for (var i = 0; i < list.count; i++) {
    var r = list.getObjectValue(i), st = r.getObjectValue(sT('textStyle'));
    var run = { de: r.getInteger(sT('from')), ate: r.getInteger(sT('to')) };
    if (st.hasKey(sT('fontPostScriptName'))) run.fonte = st.getString(sT('fontPostScriptName'));
    if (st.hasKey(sT('size'))) run.px = st.getUnitDoubleValue(sT('size')) * k;
    if (st.hasKey(sT('impliedFontSize'))) run.px = st.getUnitDoubleValue(sT('impliedFontSize')) * res / 72;
    if (st.hasKey(sT('tracking'))) run.tracking = st.getInteger(sT('tracking'));
    if (st.hasKey(sT('leading')) && !(st.hasKey(sT('autoLeading')) && st.getBoolean(sT('autoLeading')))) run.leadingPx = st.getUnitDoubleValue(sT('leading')) * k;
    if (st.hasKey(sT('color'))) {
      var c = st.getObjectValue(sT('color'));
      try { run.rgb = [Math.round(c.getDouble(cT('Rd  '))), Math.round(c.getDouble(cT('Grn '))), Math.round(c.getDouble(cT('Bl  ')))]; } catch (e) {}
    }
    runs.push(run);
  }
  var align = 'left', ps = tk.getList(sT('paragraphStyleRange'));
  try {
    var a = typeIDToStringID(ps.getObjectValue(0).getObjectValue(sT('paragraphStyle')).getEnumerationValue(sT('align')));
    align = a;
  } catch (e) {}
  var caps = false;
  try { caps = layer.textItem.capitalization == TextCase.ALLCAPS; } catch (e) {}
  return { conteudo: tk.getString(sT('textKey')), trechos: runs, alinhamento: align, caixaAlta: caps };
}

// clipping mask no layer recém-duplicado (o DOM não aplica "grouped" em layer de outro documento)
function clip(doc, layer) {
  try { if (layer.grouped) return; } catch (e) {}
  doc.activeLayer = layer;
  var desc = new ActionDescriptor(), ref = new ActionReference();
  ref.putEnumerated(cT('Lyr '), cT('Ordn'), cT('Trgt'));
  desc.putReference(cT('null'), ref);
  try { executeAction(sT('groupEvent'), desc, DialogModes.NO); } catch (e) { log('clipping falhou em ' + layer.name + ': ' + e); }
}

function salvar(doc, pasta, base, p) {
  var psd = new PhotoshopSaveOptions();
  psd.layers = true; psd.embedColorProfile = true; psd.maximizeCompatibility = true;
  doc.saveAs(new File(pasta + '/' + base + '.psd'), psd, false, Extension.LOWERCASE);
  if (p.tipo != 'digital') return;
  var png = new PNGSaveOptions();
  doc.saveAs(new File(pasta + '/' + base + '.png'), png, true, Extension.LOWERCASE);
  for (var i = 0; i < p.saidas.length; i++) {
    var s = p.saidas[i];
    if (s == 'jpg') {
      var j = new JPEGSaveOptions(); j.quality = 10; j.embedColorProfile = true;
      doc.saveAs(new File(pasta + '/' + base + '.jpg'), j, true, Extension.LOWERCASE);
    } else if (s == 'gif') {
      var cores = [256, 128, 64, 32], f = new File(pasta + '/' + base + '.gif');
      for (var c = 0; c < cores.length; c++) {
        var o = new ExportOptionsSaveForWeb();
        o.format = SaveDocumentType.COMPUSERVEGIF; o.colors = cores[c]; o.dither = Dither.DIFFUSION;
        o.ditherAmount = 60; o.colorReduction = ColorReductionType.SELECTIVE; o.transparency = false;
        doc.exportDocument(f, ExportType.SAVEFORWEB, o);
        if (!p.limite_bytes || f.length <= p.limite_bytes) break;
      }
      if (p.limite_bytes && f.length > p.limite_bytes) throw new Error('GIF excede ' + p.limite_bytes + ' bytes');
      log(p.id + ': gif ' + f.length + ' bytes (' + o.colors + ' cores)');
    }
  }
}

function peca(src, job, p) {
  var pasta = job.saida + '/' + p.id;
  new Folder(pasta).create();
  var dst = app.documents.add(UnitValue(p.wpx, 'px'), UnitValue(p.hpx, 'px'), p.res, p.base, NewDocumentMode.RGB,
    DocumentFill.TRANSPARENT, 1, BitsPerChannelType.EIGHT, 'sRGB IEC61966-2.1');
  try {
    var els = p.elementos.slice(0).sort(function (a, b) { return a.z - b.z; });
    var texto = null;
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      app.activeDocument = src;
      var l = layerAt(src, e.caminho);
      var sb = bnds(l), grouped = false;
      try { grouped = l.grouped; } catch (x) {}
      if (e.papel == 'texto' && !texto) { texto = textInfo(src, l); }
      var d = l.duplicate(dst, ElementPlacement.PLACEATBEGINNING);
      app.activeDocument = dst;
      d = dst.layers[0];
      if (grouped && i > 0) clip(dst, d);
      d.resize(e.sx * 100, e.sy * 100, AnchorPosition.TOPLEFT);
      if (Math.abs(e.sx - 1) > 0.001 && d.typename == 'ArtLayer') {
        try {
          dst.activeLayer = d;
          var effectScale = new ActionDescriptor();
          effectScale.putUnitDouble(cT('Scl '), cT('#Prc'), Math.max(1, Math.min(1000, e.sx * 100)));
          executeAction(sT('scaleEffectsEvent'), effectScale, DialogModes.NO);
        } catch (noEffects) {}
      }
      var b = bnds(d);
      var ab = e.ab || p.ab, x = e.ox + (sb[0] - ab[0]) * e.sx, y = e.oy + (sb[1] - ab[1]) * e.sy;
      d.translate(UnitValue(x - b[0], 'px'), UnitValue(y - b[1], 'px'));
      d.name = '@' + e.papel + ' ' + e.nome;
      if (p.ocultar) for (var o = 0; o < p.ocultar.length; o++) if (p.ocultar[o] == e.papel) d.visible = false;
    }
    // remove a camada vazia criada com o documento
    var ult = dst.layers[dst.layers.length - 1];
    if (ult.typename == 'ArtLayer' && ult.bounds[2].as('px') - ult.bounds[0].as('px') == 0) ult.remove();
    if (texto) writeText(pasta + '/texto.json', toJSON(texto));
    salvar(dst, pasta, p.base, p);
  } finally {
    dst.close(SaveOptions.DONOTSAVECHANGES);
  }
  log(p.id + ': ok');
}

(function main() {
  var job = readJSON(arguments.length ? arguments[0] : $.getenv('DESDOBRADOR_JOB'));
  var sel = arguments.length > 1 ? arguments[1] : 'todos';
  var oldUnits = app.preferences.rulerUnits, oldDialogs = app.displayDialogs;
  var previous = app.documents.length ? app.activeDocument : null;
  var src = null, sourceLayer = null, opened = false, file = new File(job.psd);
  try {
    app.preferences.rulerUnits = Units.PIXELS;
    app.displayDialogs = DialogModes.NO;
    new Folder(job.saida).create();
    for (var i = 0; i < app.documents.length; i++) {
      try {
        if (app.documents[i].fullName.fsName == file.fsName) { src = app.documents[i]; break; }
      } catch (unsaved) {}
    }
    if (!src) { src = app.open(file); opened = true; }
    sourceLayer = src.activeLayer;
    for (var j = 0; j < job.pecas.length; j++) {
      var p = job.pecas[j];
      if (sel != 'todos' && (',' + sel + ',').indexOf(',' + p.id + ',') < 0) continue;
      try { peca(src, job, p); } catch (x) { log(p.id + ': ERRO ' + x + ' (linha ' + x.line + ')'); }
    }
  } catch (x) {
    log('ERRO: ' + x);
  } finally {
    if (src) {
      app.activeDocument = src;
      if (opened) src.close(SaveOptions.DONOTSAVECHANGES);
      else if (sourceLayer) src.activeLayer = sourceLayer;
    }
    if (previous) app.activeDocument = previous;
    app.preferences.rulerUnits = oldUnits;
    app.displayDialogs = oldDialogs;
    writeText(job.saida + '/photoshop.log', LOG.join('\n'));
  }
  return LOG.join('\n');
}).apply(null, arguments);
