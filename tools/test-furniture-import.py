"""Chromium regression using routed repository files, independent of hosting and sign-in."""
import io
import json
import mimetypes
from pathlib import Path
import re
import tempfile
import zipfile
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[1]
example=sorted((root/'examples').glob('*.myhomeasset'))
base='https://myhome-v585-test.invalid/'
out=Path('/tmp/myhome-v585-qa')
out.mkdir(exist_ok=True)
mimetypes.add_type('text/javascript','.mjs')

def repack(source, target, mutate):
    with zipfile.ZipFile(source) as z:
        entries={n:z.read(n) for n in z.namelist()}
    mutate(entries)
    with zipfile.ZipFile(target,'w',compression=zipfile.ZIP_DEFLATED) as z:
        for name,data in entries.items(): z.writestr(name,data)

def new_version(entries):
    m=json.loads(entries['manifest.json'])
    m['version']=2
    entries['manifest.json']=json.dumps(m).encode()
    entries['reference/structure.webp']=entries['cover.webp']

def setup(browser,mobile=False):
    ctx=browser.new_context(viewport={'width':390 if mobile else 1280,'height':844},is_mobile=mobile,has_touch=mobile)
    def serve(route):
        name=route.request.url.removeprefix(base) or 'index.html'
        file=root/name
        if file.is_file():route.fulfill(path=file,content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream')
        else:route.fulfill(status=404)
    ctx.route(base+'**',serve)
    page=ctx.new_page()
    page.on('pageerror',lambda e:print('PAGE ERROR',e))
    page.goto(base)
    expect(page.locator('#openLibrary')).to_be_enabled(timeout=15000)
    page.locator('#openLibrary').click()
    expect(page.locator('#importFurniture')).to_be_enabled()
    return ctx,page

def stage(page,files):
    page.locator('#importFurniture').click()
    page.locator('#packageFiles').set_input_files([str(f) for f in files])
    expect(page.locator('#packageStatus')).to_contain_text('核对',timeout=30000)

def confirm(page,n):
    expect(page.locator('#confirmPackages')).to_have_text(f'保存 {n} 项家具')
    page.locator('#confirmPackages').click()
    expect(page.locator('#packageDialog')).not_to_be_visible()
    expect(page.locator('#assetNotice')).to_have_text(f'已导入 {n} 项家具。')

def inventory(page):
    return page.evaluate("assetStore('readonly',s=>s.getAll()).then(a=>a.map(x=>[x.id,x.glb?.revision,x.photo?.size,Object.keys(x.references??{})]))")

with tempfile.TemporaryDirectory() as temp,sync_playwright() as p:
    tmp=Path(temp)
    version=tmp/'mirror-v2.myhomeasset'
    repack(example[0],version,new_version)
    invalid=tmp/'unsafe-path.myhomeasset'
    repack(example[0],invalid,lambda x:x.update({'../bad.txt':b'test'}))
    badmodel=tmp/'broken-glb.myhomeasset'
    repack(example[0],badmodel,lambda x:x.update({'model.glb':b'bad'}))
    badversion=tmp/'version-99.myhomeasset'
    repack(example[0],badversion,lambda x:x.update({'manifest.json':x['manifest.json'].replace(b'"formatVersion": 1',b'"formatVersion": 99')}))
    short=tmp/'truncated.myhomeasset'
    short.write_bytes(example[0].read_bytes()[:-10])
    browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--enable-unsafe-swiftshader'])
    ctx,page=setup(browser)
    stage(page,[example[0]])
    page.get_by_role('button',name='预览 3D').click()
    expect(page.locator('#package3D canvas')).to_be_visible(timeout=15000)
    page.get_by_role('button',name='旋转预览').click()
    page.screenshot(path=str(out/'mirror-confirm.png'))
    confirm(page,1)
    stage(page,example)
    expect(page.locator('#packageResults')).to_contain_text('已导入，跳过')
    page.screenshot(path=str(out/'batch.png'))
    confirm(page,4)
    assert len(inventory(page))==5
    stage(page,[invalid,short,badmodel,badversion])
    expect(page.locator('#confirmPackages')).to_be_disabled()
    assert len(inventory(page))==5
    expect(page.locator('#packageResults')).to_contain_text('文件路径')
    expect(page.locator('#packageResults')).to_contain_text('不支持的家具资产格式版本')
    page.locator('#closePackages').click()
    page.locator('#openRoom').click()
    page.evaluate("document.querySelector('#room').value='studio'; document.querySelector('#room').dispatchEvent(new Event('change'))")
    page.locator('#openLibrary').click()
    page.get_by_role('button',name='加入房间：落地镜',exact=True).click()
    expect(page.locator('#assetList')).not_to_be_visible()
    page.evaluate("""()=>{const item=furniture(current).find(item=>item.assetId==='pack-floor-mirror-v1');setPosition(item,current,180,105);save();}""")
    before=page.evaluate("JSON.stringify(data)")
    assert 'pack-floor-mirror-v1' in before
    page.locator('#openLibrary').click()
    stage(page,[version])
    expect(page.locator('#packageResults')).to_contain_text('原有摆放保留')
    confirm(page,1)
    assert page.evaluate("JSON.stringify(data)")==before
    page.reload()
    expect(page.locator('#importFurniture')).to_be_enabled()
    assert len(inventory(page))==6 and page.evaluate("JSON.stringify(data)")==before
    page.locator('#openRoom').click()
    page.evaluate("document.querySelector('#room').value='studio'; document.querySelector('#room').dispatchEvent(new Event('change'))")
    page.get_by_role("button",name="3D 示意",exact=True).click()
    expect(page.locator("#three canvas")).to_be_visible(timeout=15000)
    page.wait_for_function("modelCache.has('pack-floor-mirror-v1')",timeout=15000)
    mirror=page.evaluate("""async()=>{const r=await modelCache.get('pack-floor-mirror-v1').promise;
      let result; r.root.traverse(n=>{if(n.material?.name==='Neutral reflective glass')result=[n.material.metalness,n.material.roughness]});return result;}""")
    assert mirror and abs(mirror[0]-.92)<.01 and abs(mirror[1]-.16)<.01,mirror
    page.wait_for_timeout(400)
    page.screenshot(path=str(out/'mirror-room.png'))
    backup=tmp/'backup.json'
    raw=page.evaluate("async()=>await (await encodeBackup({layouts:data,assets:await assetStore('readonly',s=>s.getAll())})).text()")
    backup.write_text(raw)
    restored,other=setup(browser)
    other.locator('#backupFile').set_input_files(str(backup))
    expect(other.locator('#restoreDialog')).to_be_visible(timeout=30000)
    other.locator('#confirmRestore').click()
    expect(other.locator('#restoreDialog')).not_to_be_visible(timeout=30000)
    assert inventory(page)==inventory(other)
    assert other.evaluate("JSON.stringify(data)")==before
    print('PASS desktop: single, batch, duplicate, invalid ZIP/GLB/schema, room placement, V2 isolation, reload, mirror material, backup/restore')
    ctx.close();restored.close()
    touch,mobile=setup(browser,True)
    mobile.locator('#importFurniture').tap()
    mobile.locator('#packageFiles').set_input_files(str(example[1]))
    expect(mobile.locator('#confirmPackages')).to_be_enabled(timeout=15000)
    mobile.screenshot(path=str(out/'mobile.png'))
    mobile.locator('#confirmPackages').tap()
    expect(mobile.locator('#assetNotice')).to_have_text('已导入 1 项家具。')
    # Exercise actual drag/drop dispatch using a browser File in the drop payload.
    import base64
    payload=base64.b64encode(example[2].read_bytes()).decode()
    mobile.evaluate("""([encoded,name])=>{
      const dataTransfer=new DataTransfer();
      dataTransfer.items.add(new File([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],name));
      document.querySelector('.furniture-library').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
    }""",[payload,example[2].name])
    expect(mobile.locator('#confirmPackages')).to_be_enabled(timeout=15000)
    confirm(mobile,1)
    print('PASS 390px touch: modal, file picker, save and drop event')
    touch.close()
