/* MY HOME asset format v1. Nothing inside a package is executed. */
const packageDocument=new TextDecoder('utf-8',{fatal:true});
const packageMiB=1024*1024;
const packageLimits=new Map([
  ['manifest.json',16384],['model.glb',12*packageMiB],['cover.webp',packageMiB],['notes.txt',16384]
]);
const referencePath=/^reference\/[a-zA-Z0-9_-]{1,48}\.(png|jpg|jpeg|webp)$/;
const packageImageTypes={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'};

function packageRequire(condition,message='资产包 ZIP 损坏或包含不支持的条目。'){
  if(!condition) throw new Error(message);
}

const packageCrcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let bit=0;bit<8;bit++) i=(i>>>1)^((i&1)?0xedb88320:0);
  return i;
});

function packageCrc(bytes){
  let crc=0xffffffff;
  for(const byte of bytes) crc=(crc>>>8)^packageCrcTable[(crc^byte)&255];
  return (crc^0xffffffff)>>>0;
}

async function unzipFurniture(file){
  packageRequire(/\.myhomeasset$/i.test(file.name) && file.size>=22 && file.size<=24*packageMiB,
    '请选择 24 MiB 以内的 .myhomeasset 文件。');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const view=new DataView(bytes.buffer);
  const u16=i=>view.getUint16(i,true);
  const u32=i=>view.getUint32(i,true);
  const end=bytes.length-22; // v1 forbids ZIP archive comments and trailing bytes.
  packageRequire(u32(end)===0x06054b50 && !u32(end+4) && !u16(end+20));
  const count=u16(end+10), central=u32(end+16);
  packageRequire(count>=4 && count<=8 && count===u16(end+8) && central+u32(end+12)===end);
  let offset=central,total=0;
  const entries=new Map();
  for(let i=0;i<count;i++){
    packageRequire(offset+46<=end && u32(offset)===0x02014b50);
    const flags=u16(offset+8),method=u16(offset+10),crc=u32(offset+16),packed=u32(offset+20),size=u32(offset+24);
    const nameSize=u16(offset+28),start=u32(offset+42),next=offset+46+nameSize;
    const kind=u32(offset+38)>>>28;
    packageRequire(!(flags&~0x800) && [0,8].includes(method) && nameSize<=70 && next<=end &&
      !u32(offset+30) && !u16(offset+34) && (!kind || kind===8));
    const name=packageDocument.decode(bytes.subarray(offset+46,next));
    const limit=packageLimits.get(name) ?? (referencePath.test(name)?2*packageMiB:0);
    packageRequire(limit && size>0 && size<=limit && packed>0 && !entries.has(name), '资产包包含重复、超限或不支持的文件路径。');
    total+=size;
    packageRequire(total<=22*packageMiB);
    packageRequire(start+30+nameSize<=central && u32(start)===0x04034b50 &&
      u16(start+6)===flags && u16(start+8)===method && u32(start+14)===crc &&
      u32(start+18)===packed && u32(start+22)===size && u16(start+26)===nameSize && !u16(start+28));
    const data=start+30+nameSize;
    packageRequire(data+packed<=central && packageDocument.decode(bytes.subarray(start+30,data))===name);
    entries.set(name,{start,data,packed,size,method,crc});
    offset=next;
  }
  packageRequire(offset===end && [...packageLimits.keys()].every(name=>entries.has(name)), '资产包缺少必需文件。');
  let cursor=0;
  for(const entry of [...entries.values()].sort((a,b)=>a.start-b.start)){
    packageRequire(entry.start===cursor);
    cursor=entry.data+entry.packed;
  }
  packageRequire(cursor===central);
  const files=new Map();
  for(const [name,e] of entries){
    let data=bytes.subarray(e.data,e.data+e.packed);
    if(e.method===8){
      const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      data=new Uint8Array(e.size);
      let written=0;
      try{
        while(true){
          const {value,done}=await reader.read();
          if(done) break;
          packageRequire(written+value.length<=e.size,'资产包解压超过声明大小。');
          data.set(value,written);
          written+=value.length;
        }
        packageRequire(written===e.size);
      }finally{await reader.cancel().catch(()=>{});}
    }
    packageRequire(data.length===e.size && packageCrc(data)===e.crc,'资产包文件校验失败。');
    files.set(name,data);
  }
  return files;
}

function validateFurnitureManifest(value){
  const short=(v,max)=>typeof v==='string' && v.trim().length>0 && v.length<=max;
  packageRequire(value?.format==='myhome-furniture' && value.formatVersion===1,'不支持的家具资产格式版本。');
  const {id,version,name,category,dimensions,color,material,confidence,source,coordinates}=value;
  packageRequire(typeof id==='string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id) &&
    Number.isSafeInteger(version) && version>0 && version<=999999 && short(name,80) && short(category,40) &&
    /^#[\da-f]{6}$/i.test(color) && short(material,120) && short(source,400) &&
    ['confirmed','estimated','mixed'].includes(confidence),'家具清单字段无效。');
  packageRequire(dimensions?.unit==='cm' && ['width','depth','height'].every(key=>
    Number.isFinite(dimensions[key]) && dimensions[key]>=.1 && dimensions[key]<=10000),'家具尺寸必须使用厘米。');
  packageRequire(coordinates?.unit==='m' && coordinates.up==='+Y' && coordinates.front==='+Z' &&
    coordinates.bottom===0,'模型应使用米制、+Y 向上、+Z 向前、底部为 0。');
  return {formatVersion:1,id,version,name,category,dimensions:{width:dimensions.width,depth:dimensions.depth,height:dimensions.height},
    color,material,source,confidence};
}

function furniturePackageState(assets,pack,fingerprint){
  const versions=assets.filter(asset=>asset.packageInfo?.id===pack.id).map(asset=>asset.packageInfo);
  const matching=versions.find(info=>info.version===pack.version);
  if(matching) return matching.fingerprint===fingerprint?'duplicate':'conflict';
  if(versions.some(info=>info.version>pack.version)) return 'older';
  return versions.length?'update':'new';
}

function checkPackageImage(bytes,type,limit){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let width,height;
  if(type==='image/png' && bytes.length>=24){
    width=view.getUint32(16); height=view.getUint32(20);
  }else if(type==='image/webp' && bytes.length>=30){
    const tag=String.fromCharCode(...bytes.subarray(12,16));
    const u24=i=>bytes[i]+256*bytes[i+1]+65536*bytes[i+2];
    if(tag==='VP8X'){
      packageRequire(!(bytes[20]&2),'资产包图片须为静态图。');
      width=1+u24(24); height=1+u24(27);
    }else if(tag==='VP8L' && bytes[20]===0x2f){
      const packed=view.getUint32(21,true);
      width=1+(packed&0x3fff); height=1+((packed>>>14)&0x3fff);
    }else if(tag==='VP8 ' && bytes[23]===0x9d && bytes[24]===1 && bytes[25]===0x2a){
      width=view.getUint16(26,true)&0x3fff; height=view.getUint16(28,true)&0x3fff;
    }
  }else if(type==='image/jpeg'){
    for(let i=2;i+4<=bytes.length && bytes[i]===0xff;){
      while(bytes[i]===0xff && i<bytes.length) i++;
      const marker=bytes[i++];
      if(marker===0xda || marker===0xd9 || i+2>bytes.length) break;
      const length=view.getUint16(i);
      if(length<2 || i+length>bytes.length) break;
      if([0xc0,0xc1,0xc2].includes(marker) && length>=7){
        height=view.getUint16(i+3); width=view.getUint16(i+5); break;
      }
      i+=length;
    }
  }
  packageRequire(width>0 && height>0 && Math.max(width,height)<=limit,
    '资产包图片格式无效或像素过大。');
  return width*height;
}

function checkPackageModel(buffer){
  const view=new DataView(buffer);
  const jsonLength=view.getUint32(12,true), end=20+jsonLength;
  packageRequire(end+8<=buffer.byteLength && view.getUint32(end+4,true)===0x004e4942 &&
    end+8+view.getUint32(end,true)===buffer.byteLength,'GLB 二进制块无效。');
  const json=JSON.parse(packageDocument.decode(new Uint8Array(buffer,20,jsonLength)));
  const nodes=json.nodes??[], meshes=json.meshes??[];
  const buffers=json.buffers??[], views=json.bufferViews??[];
  const binLength=view.getUint32(end,true);
  const nonnegative=n=>Number.isSafeInteger(n) && n>=0;
  packageRequire(buffers.length===1 && nonnegative(buffers[0].byteLength) &&
    binLength-buffers[0].byteLength>=0 && binLength-buffers[0].byteLength<=3 &&
    views.length<=5000 && views.every(v=>v.buffer===0 && nonnegative(v.byteOffset??0) &&
      nonnegative(v.byteLength) && (v.byteOffset??0)+v.byteLength<=buffers[0].byteLength),'GLB 内嵌资源范围无效。');
  const parents=new Set(), active=new Set(), done=new Set();
  for(const node of nodes){
    packageRequire(!node.extensions && (node.mesh===undefined ||
      (nonnegative(node.mesh) && node.mesh<meshes.length)),'GLB 存在不支持的节点。');
    for(const child of node.children??[]){
      packageRequire(nonnegative(child) && child<nodes.length && !parents.has(child),'GLB 节点关系无效。');
      parents.add(child);
    }
  }
  function visit(index){
    packageRequire(!active.has(index),'GLB 节点包含循环。');
    if(done.has(index)) return;
    active.add(index);
    for(const child of nodes[index].children??[]) visit(child);
    active.delete(index);
    done.add(index);
  }
  nodes.forEach((_,index)=>visit(index));
  packageRequire((json.scenes??[]).length===1 && (json.scene??0)===0 &&
    Array.isArray(json.scenes[0].nodes) && new Set(json.scenes[0].nodes).size===json.scenes[0].nodes.length &&
    json.scenes[0].nodes.every(index=>nonnegative(index) && index<nodes.length && !parents.has(index)),
    '资产包 GLB 应包含一个有效静态场景。');
  const accessors=json.accessors??[];
  packageRequire(accessors.length<=5000 && accessors.every(a=>!a.sparse &&
    nonnegative(a.count) && a.count<=450000),'GLB 使用不支持的访问器。');
  let pixels=0;
  for(const image of json.images??[]){
    packageRequire(nonnegative(image.bufferView) && image.bufferView<views.length &&
      ['image/png','image/jpeg','image/webp'].includes(image.mimeType),'GLB 内嵌贴图格式不支持。');
    const source=views[image.bufferView];
    pixels+=checkPackageImage(new Uint8Array(buffer,end+8+(source.byteOffset??0),source.byteLength),image.mimeType,2048);
    packageRequire(pixels<=8*packageMiB,'GLB 内嵌贴图总像素过大。');
  }
}

async function decodeFurniturePackage(file){
  const files=await unzipFurniture(file);
  const pack=validateFurnitureManifest(JSON.parse(packageDocument.decode(files.get('manifest.json'))));
  const notes=packageDocument.decode(files.get('notes.txt')).trim();
  packageRequire(notes,'建模说明为空。');
  const references={};
  let photo;
  for(const [path,bytes] of files){
    if(path!=='cover.webp' && !referencePath.test(path)) continue;
    const type=packageImageTypes[path.split('.').at(-1)];
    const signature=String.fromCharCode(...bytes.subarray(0,12));
    packageRequire(type==='image/webp'?signature.startsWith('RIFF') && signature.slice(8)==='WEBP':
      type==='image/png'?signature.startsWith('\x89PNG\r\n\x1a\n'):signature.startsWith('\xff\xd8\xff'),
      '资产包图片类型与文件名不符。');
    checkPackageImage(bytes,type,path==='cover.webp'?1024:2048);
    const image=new Blob([bytes],{type});
    let bitmap;
    try{
      bitmap=await createImageBitmap(image);
      packageRequire(Math.max(bitmap.width,bitmap.height)<=(path==='cover.webp'?1024:2048),'资产包图片像素过大。');
    }finally{bitmap?.close();}
    if(path==='cover.webp') photo=image;
    else references[path]=image;
  }
  const fileBlob=new Blob([files.get('model.glb')],{type:'model/gltf-binary'});
  checkPackageModel(await glbData(fileBlob));
  const resource=await parseImported(fileBlob);
  try{
    const box=resource.bounds.get(0);
    const size=box.getSize(new resource.THREE.Vector3());
    const dimensions=[pack.dimensions.width,pack.dimensions.height,pack.dimensions.depth];
    packageRequire(Math.abs(box.min.y)<=.005 && size.toArray().every((m,i)=>
      Math.abs(m*100-dimensions[i])<=Math.max(1.5,dimensions[i]*.06)),
      'GLB 与清单尺寸不匹配，或底部未对齐。');
  }finally{releaseImported(resource.root);}
  // Fingerprint verified contents independent of ZIP compression, order and timestamps.
  const hashParts=await Promise.all([...files.keys()].sort().map(async path=>
    [path,[...new Uint8Array(await crypto.subtle.digest('SHA-256',files.get(path)))]]));
  const fingerprint=await checksum(JSON.stringify(hashParts));
  return {id:'pack-'+pack.id+'-v'+pack.version,name:pack.name,category:pack.category,
    ...pack.dimensions,color:pack.color,purchase:'已购买',photo,references,
    packageInfo:{...pack,notes,fingerprint},glb:{file:fileBlob,name:'model.glb',
      revision:'pack-'+fingerprint,calibration:{...defaultCalibration}}};
}

const packageDialog=$('packageDialog');
const packageLabels={new:'新增',update:'新版并存，原有摆放保留',duplicate:'已导入，跳过',
  conflict:'同一版本的内容不同，跳过',older:'已有更高版本，跳过'};
let pendingPackages=[],packageErrors=[],packageBusy=false;
const packageUrls=[];
let package3D=null,packagePreviewSequence=0;
function clearPackagePreview(){
  ++packagePreviewSequence;
  if(package3D){
    releaseImported(package3D.resource.root);
    package3D.renderer.dispose();
    package3D.renderer.forceContextLoss();
    package3D=null;
  }
  $('package3D').replaceChildren();
}
async function previewPackage(asset){
  clearPackagePreview();
  const sequence=packagePreviewSequence;
  const container=$('package3D');
  container.textContent='正在加载 3D 预览…';
  let resource,renderer;
  try{
    resource=await parseImported(asset.glb.file);
    if(sequence!==packagePreviewSequence){releaseImported(resource.root);return;}
    const {THREE}=resource;
    renderer=new THREE.WebGLRenderer({antialias:true});
    const width=Math.max(220,container.clientWidth);
    renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));
    renderer.setSize(width,190);
    renderer.outputColorSpace=THREE.SRGBColorSpace;
    renderer.toneMapping=THREE.ACESFilmicToneMapping;
    const target=[asset.width,asset.height,asset.depth].map(n=>n/100);
    const fitted=fittedModel(resource,asset.glb.calibration,target);
    const stage=new THREE.Scene();
    stage.background=new THREE.Color('#f4f4f4');
    stage.add(fitted.mount,new THREE.HemisphereLight(0xffffff,0xa9a9a9,2));
    const light=new THREE.DirectionalLight(0xffffff,2.2);
    light.position.set(3,5,4); stage.add(light);
    const span=Math.max(...target);
    const eye=new THREE.PerspectiveCamera(36,width/190,.001,Math.max(40,span*10));
    let angle=.55;
    function render(){
      eye.position.set(Math.sin(angle)*span*1.9,span*1.1,Math.cos(angle)*span*1.9);
      eye.lookAt(0,fitted.shown[1]/2,0);
      renderer.render(stage,eye);
    }
    const turn=document.createElement('button');
    turn.type='button'; turn.textContent='旋转预览';
    turn.onclick=()=>{angle+=Math.PI/4;render();};
    render();
    container.replaceChildren(renderer.domElement,turn);
    package3D={resource,renderer};
  }catch(error){
    if(resource) releaseImported(resource.root);
    renderer?.dispose(); renderer?.forceContextLoss();
    if(sequence===packagePreviewSequence) container.textContent='无法显示预览：'+error.message;
  }
}


function clearPackageUrls(){
  packageUrls.splice(0).forEach(url=>URL.revokeObjectURL(url));
}
function displayPackages(assets){
  clearPackageUrls();
  clearPackagePreview();
  const seen=[...assets];
  const rows=[];
  for(const asset of pendingPackages){
    const info=asset.packageInfo;
    const status=furniturePackageState(seen,info,info.fingerprint);
    const eligible=['new','update'].includes(status);
    if(eligible) seen.push(asset);
    const row=document.createElement('article');
    row.className='package-row';
    const img=document.createElement('img');
    img.alt='';
    img.src=URL.createObjectURL(asset.photo);
    packageUrls.push(img.src);
    const detail=document.createElement('div');
    const title=document.createElement('strong');
    title.textContent=asset.name+' · V'+info.version;
    const meta=document.createElement('p');
    meta.textContent=[asset.width,asset.depth,asset.height].join(' × ')+' cm · '+asset.category+' · '+info.material+' · '+asset.color;
    const provenance=document.createElement('details');
    const summary=document.createElement('summary');
    summary.textContent='尺寸与来源 · '+{confirmed:'已确认',estimated:'估算',mixed:'部分估算'}[info.confidence];
    const notes=document.createElement('p');
    notes.textContent=info.source+'\n'+info.notes;
    provenance.append(summary,notes);
    const statusLine=document.createElement('small');
    statusLine.textContent=packageLabels[status];
    const view=document.createElement('button');
    view.type='button'; view.textContent='预览 3D'; view.onclick=()=>previewPackage(asset);
    detail.append(title,meta,statusLine,provenance,view);
    row.append(img,detail);
    rows.push(row);
  }
  for(const message of packageErrors){
    const row=document.createElement('p');
    row.textContent=message;
    rows.push(row);
  }
  $('packageResults').replaceChildren(...rows);
  $('confirmPackages').disabled=!pendingPackages.length || seen.length===assets.length;
  $('confirmPackages').textContent='保存 '+(seen.length-assets.length)+' 项家具';
}

async function stageFurniturePackages(files){
  if(!assetDatabase || $('importFurniture').disabled || packageBusy) return;
  packageBusy=true;
  if(!packageDialog.open) packageDialog.showModal();
  $('confirmPackages').disabled=true;
  $('packageStatus').textContent='正在读取和校验…';
  pendingPackages=[]; packageErrors=[];
  try{
    packageRequire(files.length<=12 && files.reduce((sum,file)=>sum+file.size,0)<=48*packageMiB,
      '每批最多 12 件，文件合计最多 48 MiB。');
    const candidates=[];
    for(const file of files){
      try{candidates.push(await decodeFurniturePackage(file));}
      catch(error){packageErrors.push(file.name+' · '+error.message);}
    }
    // Only the highest version per ID is staged when files arrive together.
    const highest=new Map();
    for(const asset of candidates){
      const {id,version}=asset.packageInfo;
      highest.set(id,Math.max(version,highest.get(id)??0));
    }
    pendingPackages=candidates.filter(asset=>{
      const info=asset.packageInfo;
      if(highest.get(info.id)===info.version) return true;
      packageErrors.push(asset.name+' V'+info.version+' · 批次内已有更高版本。');
      return false;
    });
    const clashes=new Map();
    for(const asset of pendingPackages){
      if(!clashes.has(asset.id)) clashes.set(asset.id,new Set());
      clashes.get(asset.id).add(asset.packageInfo.fingerprint);
    }
    pendingPackages=pendingPackages.filter(asset=>{
      if(clashes.get(asset.id).size===1) return true;
      packageErrors.push(asset.name+' · 批次内同版本内容冲突。');
      return false;
    });
  }catch(error){packageErrors.push(error.message);}
  try{
    displayPackages(await assetStore('readonly',store=>store.getAll()));
    $('packageStatus').textContent=packageErrors.length?'请核对文件提示。可保存通过校验的项目。':'请核对封面、尺寸与版本，确认后保存到本机。';
  }catch{$('packageStatus').textContent='无法读取本机家具库。';}
  finally{packageBusy=false;}
}

async function commitFurniturePackages(){
  if(packageBusy || $('confirmPackages').disabled) return;
  packageBusy=true;
  $('confirmPackages').disabled=true;
  try{
    // Recheck within the same read/write transaction. add() guarantees no overwrite.
    const count=await withWriteLock(()=>new Promise((resolve,reject)=>{
      const tx=assetDatabase.transaction('furniture','readwrite');
      const store=tx.objectStore('furniture');
      let written=0;
      store.getAll().onsuccess=event=>{
        const seen=event.target.result;
        for(const asset of pendingPackages){
          const info=asset.packageInfo;
          if(!['new','update'].includes(furniturePackageState(seen,info,info.fingerprint))) continue;
          store.add({...asset,editStamp:crypto.randomUUID()});
          seen.push(asset);
          written++;
        }
      };
      tx.oncomplete=()=>resolve(written);
      tx.onabort=()=>reject(tx.error ?? new Error('写入已取消。'));
    }));
    packageDialog.close();
    assetChannel?.postMessage('changed');
    const message=count?'已导入 '+count+' 项家具。':'家具库已有对应版本，本次未新增。';
    $('assetNotice').textContent=message;
    await showAssets().catch(()=>{$('assetNotice').textContent=message+' 刷新后可查看家具库。';});
  }catch(error){
    $('packageStatus').textContent='本批写入失败，原有数据已保留。'+error.message;
    $('confirmPackages').disabled=false;
  }finally{packageBusy=false;}
}

$('importFurniture').onclick=()=>packageDialog.showModal();
$('choosePackages').onclick=()=>$('packageFiles').click();
$('packageFiles').onchange=event=>{
  const files=[...event.target.files];
  event.target.value='';
  if(files.length) stageFurniturePackages(files);
};
$('closePackages').onclick=()=>{if(!packageBusy) packageDialog.close();};
$('confirmPackages').onclick=commitFurniturePackages;
packageDialog.addEventListener('cancel',event=>{if(packageBusy)event.preventDefault();});
packageDialog.addEventListener('close',()=>{
  clearPackageUrls();
  clearPackagePreview();
  pendingPackages=[]; packageErrors=[];
  $('packageResults').replaceChildren();
  $('packageStatus').textContent='';
  $('confirmPackages').disabled=true;
});
for(const target of [packageDialog,document.querySelector('.furniture-library')]){
  target.addEventListener('dragover',event=>{if(event.dataTransfer.types.includes('Files'))event.preventDefault();});
  target.addEventListener('drop',event=>{
    if(!event.dataTransfer.files.length)return;
    event.preventDefault();
    stageFurniturePackages([...event.dataTransfer.files]);
  });
}
