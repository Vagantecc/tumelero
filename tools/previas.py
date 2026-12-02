"""Monta uma prancha de revisão a partir dos PNGs exportados pela Adobe."""
import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw

parser = argparse.ArgumentParser()
parser.add_argument('job', type=Path)
parser.add_argument('saida', type=Path)
args = parser.parse_args()
job = json.loads(args.job.read_text(encoding='utf-8'))
pieces = job['pecas']
columns = min(2, len(pieces))
rows = (len(pieces) + columns - 1) // columns
width = 1400
margin = 24
cell_width = (width - margin * (columns + 1)) // columns
cell_height = min(440, (1400 - margin * (rows + 1)) // rows)
board = Image.new('RGB', (width, margin + rows * (cell_height + margin)), '#e9e9e9')
draw = ImageDraw.Draw(board)

for index, piece in enumerate(pieces):
    x = margin + index % columns * (cell_width + margin)
    y = margin + index // columns * (cell_height + margin)
    draw.rectangle((x, y, x + cell_width, y + cell_height), fill='white')
    draw.text((x + 12, y + 9), piece['id'], fill='#242424')
    suffix = '_previa.png' if piece['tipo'] == 'impresso' else '.png'
    preview = Path(job['saida']) / piece['id'] / (piece['base'] + suffix)
    with Image.open(preview) as source:
        tile = source.convert('RGBA')
        tile.thumbnail((cell_width - 24, cell_height - 36), Image.Resampling.LANCZOS)
        board.paste(tile, (x + (cell_width - tile.width) // 2, y + 24 + (cell_height - 24 - tile.height) // 2), tile)

board.save(args.saida, quality=92, optimize=True)
