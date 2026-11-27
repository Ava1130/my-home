#!/usr/bin/env python3
"""Build a v1 .myhomeasset from reviewed source files without external services."""
import argparse
import json
import re
import zipfile
from pathlib import Path

MIB = 1024**2

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ['manifest', 'model', 'cover', 'notes', 'output']:
        parser.add_argument(arg, type=Path)
    parser.add_argument('--reference', action='append', default=[], type=Path)
    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_text())
    if manifest.get('format') != 'myhome-furniture' or manifest.get('formatVersion') != 1:
        parser.error('Expected a MY HOME format v1 manifest.')
    if args.output.suffix != '.myhomeasset' or len(args.reference) > 4:
        parser.error('Use .myhomeasset output and up to four references.')
    entries = [
        ('manifest.json', args.manifest, 16384),
        ('model.glb', args.model, 12*MIB),
        ('cover.webp', args.cover, MIB),
        ('notes.txt', args.notes, 16384),
    ]
    for ref in args.reference:
        if not re.fullmatch(r'[a-zA-Z0-9_-]{1,48}\.(png|jpg|jpeg|webp)', ref.name):
            parser.error('Reference name must be ASCII and end in PNG, JPEG or WebP suffix.')
        entries.append(('reference/'+ref.name, ref, 2*MIB))
    sizes = [path.stat().st_size for _, path, _ in entries]
    if len({name for name, _, _ in entries}) != len(entries) or any(not 0 < size <= limit for size, (_, _, limit) in zip(sizes, entries)) or sum(sizes)>22*MIB:
        parser.error('Package has an empty, oversized, or duplicate entry.')
    if args.model.read_bytes()[:4] != b'glTF' or args.cover.read_bytes()[8:12] != b'WEBP':
        parser.error('Expected GLB and WebP signatures.')
    # Exclusive mode keeps prior handoff versions available.
    with zipfile.ZipFile(args.output, 'x', compression=zipfile.ZIP_DEFLATED, allowZip64=False) as out:
        for name, path, _ in entries:
            out.writestr(name,path.read_bytes())

if __name__ == '__main__':
    main()
