"""Recreate release example packages from the Furniture Modeling Skill files."""
from pathlib import Path
import json
import subprocess
import sys
import tempfile
from PIL import Image

root=Path(__file__).resolve().parents[1]
work=Path(sys.argv[1])
fixtures=work/'my-home-furniture-modeling/tests/outputs'
ladder=work/'white-rack-v2'
items=[
    ('white-wall-ladder','白色肋木架',2,'其他',70,42,230,'#f1eee9','白色哑光涂装木材','mixed',
     '肋木架 V2 用户实拍；沿用 70 cm 主体外宽及 230 cm 高，进深、板厚和五金估算。',
     ladder/'white-wall-ladder-v2.glb',ladder/'p2-angle.jpg'),
    ('wood-frame-sofa','木框软体沙发',1,'座椅与沙发',169.8,74.48,79.43,'#b3a48e','染色木材与织物','estimated',
     '公开沙发商品图；候选尺寸取该测试模型包围盒，软包和背面细节待复测。',fixtures/'sofa/sofa.glb',fixtures/'sofa/cover.jpg'),
    ('organic-side-table','异形边几',1,'桌几',52.24,43.55,60.59,'#9a6638','暖色木材','estimated',
     '公开边几商品图；候选尺寸由样件推断，真实厚度与连接方式待确认。',fixtures/'table/table.glb',fixtures/'table/cover.jpg'),
    ('floor-mirror','落地镜',1,'镜子与装饰',48,39.99,158.15,'#e4e4df','镜面玻璃与浅色金属','mixed',
     '公开落地镜商品图；宽采用标称 48 cm，模型高度、进深与倾角为估算。',fixtures/'mirror/mirror.glb',fixtures/'mirror/cover.jpg'),
    ('four-cubby-cabinet','四格开放柜',1,'收纳',77,39,77,'#eae8e2','白色哑光饰面','estimated',
     '公开四格柜商品图；采用样件标称尺寸，板厚、五金与实际摆放待确认。',fixtures/'cabinet/cabinet.glb',fixtures/'cabinet/cover.jpg'),
]
with tempfile.TemporaryDirectory() as directory:
    scratch=Path(directory)
    for id,name,version,category,w,d,h,color,material,confidence,notes,model,cover in items:
        manifest=dict(format='myhome-furniture',formatVersion=1,id=id,version=version,name=name,category=category,
          dimensions=dict(unit='cm',width=w,depth=d,height=h),color=color,material=material,confidence=confidence,
          source=notes,coordinates=dict(unit='m',up='+Y',front='+Z',bottom=0))
        (scratch/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False))
        (scratch/'notes.txt').write_text(notes)
        img=Image.open(cover).convert('RGB')
        img.thumbnail((640,640))
        img.save(scratch/'cover.webp',quality=90)
        subprocess.run([sys.executable,root/'tools/pack-furniture.py',scratch/'manifest.json',model,
           scratch/'cover.webp',scratch/'notes.txt',root/'examples'/f'{id}-v{version}.myhomeasset'],check=True)
