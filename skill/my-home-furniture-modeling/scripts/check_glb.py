#!/usr/bin/env python3
"""Check portable static GLB file constraints. Optional geometry check needs trimesh."""
import argparse
import json
import struct
from pathlib import Path

EXT = set('KHR_materials_unlit KHR_texture_transform KHR_mesh_quantization '
          'KHR_materials_clearcoat KHR_materials_sheen KHR_materials_specular '
          'KHR_materials_ior KHR_materials_transmission KHR_materials_volume '
          'KHR_materials_emissive_strength'.split())

def require(condition, label):
    if not condition:
        raise ValueError(label)

def check(path):
    b = path.read_bytes()
    require(28 <= len(b) <= 12*1024**2, 'GLB 文件大小非法或超过 12 MiB')
    magic, version, size = struct.unpack_from('<4sII', b)
    require((magic, version, size) == (b'glTF', 2, len(b)), 'GLB 2.0 文件头损坏')
    offset, chunks = 12, {}
    while offset < size:
        require(offset + 8 <= size, '截断的 GLB 块头')
        n, kind = struct.unpack_from('<I4s', b, offset)
        offset += 8
        require(n % 4 == 0 and offset+n <= size and kind not in chunks, 'GLB 块损坏')
        chunks[kind] = b[offset:offset+n]
        offset += n
    require(list(chunks) == [b'JSON', b'BIN\0'], 'GLB 缺少内嵌模型数据')
    j = json.loads(chunks[b'JSON'])
    require(j['asset']['version'] == '2.0', '模型清单版本非法')
    require(not any(j.get(key) for key in ('cameras','skins','animations')), '需要静态模型')
    require(set(j.get('extensionsUsed', []) + j.get('extensionsRequired', [])) <= EXT, '不兼容扩展')
    buffers, images = j.get('buffers', []), j.get('images', [])
    require(not any('uri' in x for x in buffers+images), '只接受内嵌资源')
    require(len(buffers) == 1 and 0 <= len(chunks[b'BIN\0'])-buffers[0]['byteLength'] <= 3, '二进制长度错误')
    p = [p for m in j.get('meshes', []) for p in m['primitives']]
    require(1 <= len(p) <= 500 and len(j.get('nodes', [])) <= 500 and len(images) <= 16, '超出资源限制')
    tris = 0
    for part in p:
        require(part.get('mode',4)==4 and not part.get('targets'), '需要静态三角网格')
        i = part['attributes']['POSITION']
        v = j['accessors'][i]['count']
        n = j['accessors'][part.get('indices',i)]['count']
        require(type(v) is int and type(n) is int and 3 <= v <= 450000 and n >= 3 and n % 3 == 0, '顶点或索引数量非法')
        tris += n//3
    require(tris <= 150000, '超过 150000 三角面')
    return dict(bytes=size, triangles=tris, primitives=len(p), nodes=len(j['nodes']), images=len(images))

def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('glb',type=Path)
    cli.add_argument('--bounds',action='store_true',help='检查实际网格与最低点')
    args=cli.parse_args()
    try:
        result=check(args.glb)
        if args.bounds:
            import numpy as np
            import trimesh
            geometry=trimesh.load_scene(args.glb).to_geometry()
            require(np.isfinite(geometry.vertices).all() and min(geometry.extents)>0, '实际几何无效')
            result['size_m_width_depth_height']=geometry.extents[[0,2,1]].round(4).tolist()
            result['min_y_m']=round(float(geometry.bounds[0,1]),5)
        print(json.dumps(result,ensure_ascii=False))
    except (ValueError, TypeError, IndexError, KeyError, ImportError, OSError) as exc:
        cli.exit(1,f'{args.glb}: {exc}\n')

if __name__=='__main__':
    main()
