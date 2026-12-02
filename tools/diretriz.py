# Extrai as peças-diretriz de um PSD aprovado: cada prancheta vira uma diretriz com os
# elementos classificados por papel (fundo, faixa, imagem, lettering, logo, texto, apoio),
# com caminho de layer (para o Photoshop duplicar o layer editável) e bbox relativo.
# Também salva um PNG por elemento, só para a prévia gerada fora do Photoshop.
#
# Papel: camada nomeada "@papel" (ex.: "@lettering", "@apoio:imagem") > correção em
# campaign.yaml (kvs[].papeis, por prancheta e nome de layer) > heurística.
#
# Uso: python3 tools/diretriz.py <arquivo.psd> <campanha> <linha>
# Saída: campaigns/<campanha>/_diretriz/<linha>/diretriz.json (+ PNGs dos elementos)
import argparse, json, os, unicodedata
from psd_tools import PSDImage
from PIL import Image

parser = argparse.ArgumentParser()
parser.add_argument('psd')
parser.add_argument('campanha')
parser.add_argument('linha')
parser.add_argument('--saida')
parser.add_argument('--sem-png', action='store_true', help='extrai somente a geometria e os papéis')
args = parser.parse_args()
psd_path, slug, linha = args.psd, args.campanha, args.linha
root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
out = args.saida or os.path.join(root, 'campaigns', slug, '_diretriz', linha)
os.makedirs(out, exist_ok=True)
psd = PSDImage.open(psd_path)

# correções da campanha (kvs[].papeis) para este PSD; pranchetas com diretriz: false são puladas
papeis, pular = {}, set()
try:
    cpath = os.path.join(root, 'campaigns', slug, 'campaign.yaml')
    try:
        import yaml
        camp = yaml.safe_load(open(cpath, encoding='utf-8'))
    except ImportError:  # sem PyYAML: aceita campaign.yaml escrito em JSON (JSON é YAML válido)
        camp = json.load(open(cpath, encoding='utf-8'))
    def nfc(text):
        return unicodedata.normalize('NFC', text)

    kvs = camp.get('kvs') or []
    filename = nfc(os.path.basename(psd_path))
    kv = next((item for item in kvs if nfc(os.path.basename(item.get('arquivo', ''))) == filename), None)
    if kv is None:
        kv = next((item for item in kvs if item.get('aprovado') and item.get('linha') == linha), None)
    if kv:
        papeis = {nfc(a): {nfc(k): v for k, v in (m or {}).items()} for a, m in (kv.get('papeis') or {}).items()}
        pular = {nfc(pr['nome']) for pr in kv.get('pranchetas') or [] if pr.get('diretriz') is False}
except ValueError:
    print('aviso: PyYAML ausente e campaign.yaml não é JSON: correções de papéis ignoradas (pip install pyyaml)')
except FileNotFoundError:
    pass


def tag(l, ov):
    """Papel explícito: "@papel" no nome do layer ou correção da campanha. None = heurística."""
    explicit = ''
    if l.name.startswith('@'):
        explicit = (l.name[1:].strip().split() or [''])[0].lower()
    explicit = explicit or ov.get(unicodedata.normalize('NFC', l.name), '')
    role, separator, follows = explicit.partition(':')
    role = {'conceito': 'texto', 'lettering-h': 'lettering', 'lettering-v': 'lettering'}.get(role, role)
    if role.startswith('apoio-'):
        role = 'apoio'
    if role in {'fundo', 'faixa', 'imagem', 'lettering', 'texto', 'logo', 'apoio', 'desce'}:
        return role + separator + follows
    return None


def area(b):
    return max(0, b[2] - b[0]) * max(0, b[3] - b[1])


def inter(a, b):
    return area((max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])))


def leaves(layer):
    if layer.is_group():
        for c in layer:
            if c.visible:
                yield from leaves(c)
    else:
        yield layer


def render(layer, ab_bbox):
    """PNG do elemento na resolução da prancheta. Simula MULTIPLY (sombra) e SCREEN (brilho),
    que sobre fundo transparente sairiam brancos/pretos na composição isolada."""
    W, H = ab_bbox[2] - ab_bbox[0], ab_bbox[3] - ab_bbox[1]
    canvas = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    for lf in leaves(layer):
        try:
            im = lf.composite()
        except Exception:
            continue
        if im is None:
            continue
        im = im.convert('RGBA')
        mode = str(lf.blend_mode).split('.')[-1]
        if mode == 'MULTIPLY':
            r, g, b, a = im.split()
            lum = Image.merge('RGB', (r, g, b)).convert('L')
            alpha = Image.eval(lum, lambda v: 255 - v)
            alpha = Image.composite(alpha, Image.new('L', im.size, 0), a)
            im = Image.merge('RGBA', (*Image.new('RGB', im.size, (0, 0, 0)).split(), alpha))
        elif mode == 'SCREEN':
            r, g, b, a = im.split()
            alpha = Image.merge('RGB', (r, g, b)).convert('L')
            alpha = Image.composite(alpha, Image.new('L', im.size, 0), a)
            im = Image.merge('RGBA', (r, g, b, alpha))
        if lf.opacity < 255:
            im.putalpha(im.getchannel('A').point(lambda v: v * lf.opacity // 255))
        x, y = lf.bbox[0] - ab_bbox[0], lf.bbox[1] - ab_bbox[1]
        layer_canvas = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        layer_canvas.paste(im, (x, y), im)
        canvas = Image.alpha_composite(canvas, layer_canvas)
    return canvas


def is_bg_group(g):
    return all(l.kind in ('pixel', 'solidcolorfill', 'shape', 'gradientfill') for l in leaves(g))


def elements(container, ab, path, ov):
    """Unidades de layout: desce em grupos 'envelope' grandes; mantém grupos pequenos inteiros."""
    A = area(ab.bbox)
    for i, l in enumerate(container):
        p = path + [i]
        if not l.visible or area(l.bbox) == 0:
            continue
        a = inter(l.bbox, ab.bbox) / A
        t = tag(l, ov)
        if l.is_group() and t == 'desce':
            yield from elements(l, ab, p, ov)
        elif t is None and l.is_group() and not l.has_mask() and not l.has_vector_mask() and not is_bg_group(l) and a > 0.4 and len(list(l)) > 1:
            yield from elements(l, ab, p, ov)
        else:
            yield l, p


def classify(l, ab):
    W, H = ab.width, ab.height
    b = l.bbox
    vis = (max(b[0], ab.bbox[0]), max(b[1], ab.bbox[1]), min(b[2], ab.bbox[2]), min(b[3], ab.bbox[3]))
    w, h = vis[2] - vis[0], vis[3] - vis[1]
    a = area(vis) / (W * H)
    asp = w / max(h, 1)
    kinds = {lf.kind for lf in leaves(l)}
    names = ' '.join(lf.name for lf in leaves(l)).lower()
    if l.kind == 'type':
        return 'texto'
    if a >= 0.85 or (l.is_group() and is_bg_group(l) and a > 0.5):
        return 'fundo'
    if w >= 0.95 * W and h <= 0.6 * H:
        return 'faixa'
    if kinds <= {'shape', 'solidcolorfill', 'gradientfill'} and a >= 0.15:
        return 'faixa'
    if 5 <= asp <= 9 and a < 0.05 and 'smartobject' in kinds:
        return 'logo'
    if 'vetor' in names or 'vector' in names or 'wordmark' in names:
        return 'lettering'
    if a >= 0.15:
        return 'imagem'
    return 'apoio'


result = {'arquivo': os.path.basename(psd_path), 'linha': linha, 'pranchetas': []}
for ai, ab in enumerate(psd):
    if ab.kind != 'artboard' or not ab.visible or unicodedata.normalize('NFC', ab.name) in pular:
        continue
    W, H = ab.width, ab.height
    ov = papeis.get(unicodedata.normalize('NFC', ab.name), {})
    els = []
    for l, p in elements(ab, ab, [ai], ov):
        t = tag(l, ov)
        role, segue = (t.split(':') + [None])[:2] if t else (classify(l, ab), None)
        b = l.bbox
        els.append({'papel': role, 'nome': l.name, 'tipo': l.kind, 'caminho': p, 'origem': 'tag' if t else 'heuristica',
                    '_segue': segue,
                    'bbox': [(b[0] - ab.left) / W, (b[1] - ab.top) / H, (b[2] - ab.left) / W, (b[3] - ab.top) / H],
                    'blend': str(l.blend_mode).split('.')[-1]})
    # lettering: o maior vetor; os outros vetores viram apoio
    lets = [e for e in els if e['papel'] == 'lettering' and e['origem'] == 'heuristica']
    if lets:
        main = max(lets, key=lambda e: (e['bbox'][2] - e['bbox'][0]) * (e['bbox'][3] - e['bbox'][1]))
        for e in lets:
            if e is not main:
                e['papel'] = 'apoio'
    # elementos de apoio sobrepostos (≥ 50%) ao lettering ou à imagem acompanham esse elemento
    for e in els:
        segue = e.pop('_segue')
        if e['papel'] != 'apoio':
            continue
        if segue:
            alvo = [k for k, o in enumerate(els) if o['papel'] == segue]
            if alvo:
                e['acompanha'] = alvo[0]
            continue
        for o in els:
            if o is e or o['papel'] not in ('lettering', 'imagem'):
                continue
            ae = area(e['bbox'])
            if ae and area(o['bbox']) > ae and inter(e['bbox'], o['bbox']) / ae >= 0.5:
                e['acompanha'] = els.index(o)
                break
    # PNGs para a prévia
    if not args.sem_png:
        pdir = os.path.join(out, f'p{ai}')
        os.makedirs(pdir, exist_ok=True)
        for k, e in enumerate(els):
            layer = psd
            for idx in e['caminho']:
                layer = list(layer)[idx]
            render(layer, ab.bbox).save(os.path.join(pdir, f'e{k}.png'))
            e['png'] = f'p{ai}/e{k}.png'
    result['pranchetas'].append({'indice': ai, 'nome': ab.name, 'w': W, 'h': H, 'bbox_psd': list(ab.bbox), 'elementos': els})
    print(f'prancheta {ai} "{ab.name}" {W}x{H}: ' + ', '.join(f"{e['papel']}" + (f"→{e['acompanha']}" if 'acompanha' in e else '') for e in els))

with open(os.path.join(out, 'diretriz.json'), 'w', encoding='utf-8') as file:
    json.dump(result, file, ensure_ascii=False, indent=1)
