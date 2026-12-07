#!/usr/bin/env python3
"""Assemble une version standalone single-file de l'app (CSS + JS inline)."""
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'ai-video-studio'
OUT = ROOT / 'download'
OUT.mkdir(parents=True, exist_ok=True)

html = (SRC / 'index.html').read_text(encoding='utf-8')
css = (SRC / 'styles.css').read_text(encoding='utf-8')
js = (SRC / 'app.js').read_text(encoding='utf-8')

html = html.replace('<link rel="stylesheet" href="styles.css">',
                    '<style>\n' + css + '\n</style>')
html = html.replace('<script src="app.js"></script>',
                     '<script>\n' + js + '\n</script>')

target = OUT / 'ai-video-studio-standalone.html'
target.write_text(html, encoding='utf-8')
print('standalone écrit:', target, f'({target.stat().st_size/1024:.0f} Ko)')
