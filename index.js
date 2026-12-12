import {VERSION, HOST, normalize, validCategory, mergeCategories, parseLegacy, parseLinks, promptFor, matchCategory, stripCG, cleanProfile, parseId} from './core.mjs';
import { readGallery, gallerySignature, hydrateGallery, persistGallery } from './card-gallery.mjs';
const KEY='st_cg_manager_v1';
const ctx=()=>globalThis.SillyTavern.getContext();
const toast=(msg,type='info')=>globalThis.toastr?.[type]?.(msg);
let panel, initialized=false, uploading=false;
const selected=()=>{const c=ctx(); if(c.groupId) return null; const ch=c.characters?.[c.characterId];return ch?.avatar&&ch.avatar!=='none'?{key:`avatar:${ch.avatar}`,name:ch.name||c.name2}:null;};
function settings(){const s=ctx().extensionSettings; if(!s[KEY]||typeof s[KEY]!=='object')s[KEY]={};const v=s[KEY]; v.enabled??=true;v.inject??=true;v.strip??=true;v.recent??=20;v.profiles??={};return v;}
const cardJobs=new Map(),cardTimers=new Map(),cardErrors=new Map();
function profile(create=false){
    const ch=selected();if(!ch)return null;const p=settings().profiles;
    if(!Object.hasOwn(p,ch.key)){
        const embedded=readGallery(ctx().characters?.[ctx().characterId]);
        if(embedded){p[ch.key]=hydrateGallery(null,embedded,ch.name).profile;ctx().saveSettingsDebounced?.();}
        else if(create)p[ch.key]={name:ch.name,categories:[]};
    }
    return Object.hasOwn(p,ch.key)?p[ch.key]:null;
}
function hydrateCurrentCard(){
    const ch=selected();if(!ch||cardJobs.has(ch.key))return;
    const all=settings().profiles,local=Object.hasOwn(all,ch.key)?all[ch.key]:null;
    const embedded=readGallery(ctx().characters?.[ctx().characterId]);
    const result=hydrateGallery(local,embedded,ch.name);
    if(result.changed){all[ch.key]=result.profile;ctx().saveSettingsDebounced();}
    if(result.conflict)cardErrors.set(ch.key,'角色卡与本地图库均有更新，已合并；请检查后手动同步。');
}
function save(){ctx().saveSettingsDebounced();refreshPrompt();}
function refreshCardStatus(){
    if(!panel)return;const ch=selected(),p=profile();
    $('card-auto').checked=Boolean(p?.cardAuto);
    const error=ch&&cardErrors.get(ch.key);
    const embedded=ch&&readGallery(ctx().characters?.[ctx().characterId]);
    const same=p&&embedded&&gallerySignature(p)===gallerySignature(embedded);
    $('card-status').textContent=error||(!p?'尚无图库':cardJobs.has(ch.key)?'正在写入并校验角色卡…':cardTimers.has(ch.key)?'等待自动同步…':same&&p.cardBase===gallerySignature(embedded)?'图库已同步至角色卡（导出时携带）':embedded?'角色卡有图库，本地可能有未同步更改':'图库暂存在本地；分享前请写入角色卡');
}
function scheduleCardSync(key){
    const p=settings().profiles[key];if(!p?.cardAuto)return;
    if(cardTimers.has(key))clearTimeout(cardTimers.get(key));
    cardTimers.set(key,setTimeout(()=>{cardTimers.delete(key);syncCard(key).catch(e=>console.warn('[ST CG Manager] card sync failed',e));},700));
    refreshCardStatus();
}
function saveGallery(key=selected()?.key){save();if(key)scheduleCardSync(key);refreshCardStatus();}
async function syncCard(key=selected()?.key){
    if(!key||!key.startsWith('avatar:'))throw new Error('请选择角色');
    if(cardTimers.has(key)){clearTimeout(cardTimers.get(key));cardTimers.delete(key);}
    if(cardJobs.has(key)){await cardJobs.get(key);return syncCard(key);}
    const p=settings().profiles[key];if(!p)throw new Error('没有可同步的图库');
    const avatar=key.slice(7),snapshot={categories:structuredClone(p.categories)};
    cardErrors.delete(key);
    const job=Promise.resolve().then(()=>persistGallery(ctx(),avatar,snapshot));cardJobs.set(key,job);refreshCardStatus();
    try{
        const base=await job;const current=settings().profiles[key];
        if(current){current.cardBase=base;ctx().saveSettingsDebounced();}
        if(current?.cardAuto&&gallerySignature(current)!==base)scheduleCardSync(key);
        if(selected()?.key===key)status('角色卡图库已写入，并通过导出数据校验。现在可以导出角色卡。');
    }catch(e){cardErrors.set(key,'写入或校验失败：'+String(e.message??e));if(selected()?.key===key)toast('角色卡图库同步失败','error');throw e;}
    finally{cardJobs.delete(key);refreshCardStatus();}
}
async function embedCurrentCard(){
    const p=ensure(),ch=selected();
    if(!confirm('将当前角色的完整图库索引写入角色卡？之后导出的角色卡会携带这些分类和 Catbox ID。'))return;
    p.cardAuto=true;ctx().saveSettingsDebounced();await syncCard(ch.key);
}
function refreshPrompt(type){const s=settings(),p=profile();const value=s.enabled&&s.inject&&p&&!['quiet','impersonate'].includes(type)?promptFor(p.categories):'';ctx().setExtensionPrompt(KEY,value,1,1,false,0);}
function $(id){return panel.querySelector(`#cg-${id}`);}
function currentCat(){const name=$('category')?.value;return profile()?.categories.find(c=>c.name===name);}
function status(message){$('status').textContent=message;}
function refreshUI(preferred){if(!panel)return;const s=settings(),ch=selected(),p=profile();const prev=preferred??$('category').value;$('enabled').checked=s.enabled;$('inject').checked=s.inject;$('strip').checked=s.strip;$('recent').value=s.recent;$('character').textContent=ch?ch.name:'请先打开单角色聊天（暂不支持群聊）';const categories=p?.categories??[];$('count').textContent=`${categories.length} 类 · ${categories.reduce((n,c)=>n+c.ids.length,0)} 张`;
    const sel=$('category');sel.replaceChildren();for(const c of categories){const o=document.createElement('option');o.value=c.name;o.textContent=`${c.name} (${c.ids.length})`;sel.append(o);}if(categories.some(c=>c.name===prev))sel.value=prev;refreshCategory();$('actions').disabled=!ch;refreshCardStatus();
}
function refreshCategory(){const c=currentCat();$('editname').value=c?.name??'';$('aliases').value=c?.aliases.join('、')??'';$('ids').value=c?.ids.join('\n')??'';$('preview').replaceChildren();$('show-preview').textContent='显示前 12 张缩略图';}
function ensure(){const p=profile(true);if(!p)throw new Error('请先选择一个单角色聊天');return p;}
function guard(fn){return async(...args)=>{try{await fn(...args);}catch(e){console.error('[ST CG Manager]',e);status(String(e.message??e));toast(String(e.message??e),'error');}};}
function bind(id,event,fn){$(id).addEventListener(event,guard(fn));}
function download(obj,name){const url=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function addIds(name,ids){const p=ensure();p.categories=mergeCategories(p.categories,[{name,ids,aliases:[]}]);saveGallery();refreshUI(name);}
function createPanel(){if(panel)return;const target=document.querySelector('#extensions_settings2')??document.querySelector('#extensions_settings');if(!target){console.error('[ST CG Manager] settings container not found');return;}panel=document.createElement('div');panel.className='stcg-panel inline-drawer';panel.innerHTML=`
<details><summary><b>ST CG Manager · 插图库管理器 v0.3.0</b></summary>
<div class="stcg-body">
<div class="stcg-head"><strong id="cg-character"></strong><span id="cg-count"></span></div>
<div class="stcg-row"><label><input type="checkbox" id="cg-enabled">启用</label><label><input type="checkbox" id="cg-inject">自动注入分类</label><label><input type="checkbox" id="cg-strip">隐藏历史 CG 标签</label></div>
<label>最近排重数量 <input type="number" id="cg-recent" min="0" max="200" step="1"></label>
<fieldset id="cg-actions"><legend>当前角色图库</legend>
<div class="stcg-card-share"><b>角色卡共享图库</b><div id="cg-card-status" role="status" aria-live="polite"></div><label><input type="checkbox" id="cg-card-auto">修改图库后自动同步至角色卡</label><button type="button" class="menu_button" id="cg-embed-card">写入 / 同步图库至角色卡（分享）</button><p>同步成功后正常导出 PNG 或 JSON。其他安装新版插件的玩家打开角色即可自动读取图库，无需整理世界书。索引会随角色卡分享。</p></div><hr>
<label>已有 random 列表<textarea id="cg-legacy" rows="5" placeholder="立绘:{{random::立绘abc123::立绘def456}}"></textarea></label>
<button type="button" class="menu_button" id="cg-import-legacy">解析并合并</button>
<hr><label>分类<select id="cg-category"></select></label>
<div class="stcg-row"><input id="cg-newname" type="text" placeholder="新分类名称"><button type="button" class="menu_button" id="cg-create">创建分类</button></div>
<label>分类名称<input id="cg-editname" type="text"></label>
<label>别名（用顿号、逗号或换行分隔）<textarea id="cg-aliases" rows="2"></textarea></label>
<label>图片 ID（每行一条，可粘贴 PNG 链接）<textarea id="cg-ids" rows="6"></textarea></label>
<div class="stcg-row"><button type="button" class="menu_button" id="cg-save-cat">保存分类</button><button type="button" class="menu_button" id="cg-remove">删除分类</button><button type="button" class="menu_button" id="cg-show-preview">显示前 12 张缩略图</button></div>
<div id="cg-preview" class="stcg-preview"></div>
<label>批量追加 ID / Catbox PNG 链接<textarea id="cg-links" rows="3" placeholder="https://files.catbox.moe/abc123.png"></textarea></label><button type="button" class="menu_button" id="cg-add">追加到当前分类</button>
<hr><b>Catbox 上传（需安装可选服务端插件）</b><p>选择当前分类后批量上传 PNG。默认匿名，每张最大 20 MiB；只上传你主动选择的文件。</p><input id="cg-files" type="file" accept="image/png,.png" multiple><button type="button" class="menu_button" id="cg-upload">上传并归类</button>
<hr><b>备份与迁移</b><div class="stcg-row"><button type="button" class="menu_button" id="cg-export">导出当前图库</button><button type="button" class="menu_button" id="cg-export-all">导出全部图库</button></div>
<input id="cg-backup" type="file" accept=".json,application/json"><div class="stcg-row"><button type="button" class="menu_button" id="cg-import-backup">合并至当前角色</button><button type="button" class="menu_button" id="cg-import-all">恢复全部角色</button></div>
<button type="button" class="menu_button" id="cg-copy-prompt">复制分类指令</button>
<button type="button" class="menu_button" id="cg-repair-chat">处理当前聊天未解析 CG / 迁移旧 ID</button>
</fieldset><div id="cg-status" role="status" aria-live="polite"></div>
<p class="stcg-help">保留原有 Catbox 显示正则；建议将匹配改为 /&lt;CG\\s+[^&gt;\\r\\n]*?([a-zA-Z0-9]{6})\\s*&gt;/g。旧世界书图库迁移成功后，停用旧插图 ID 列表。</p>
</div></details>`;target.append(panel);
    for(const k of ['enabled','inject','strip'])bind(k,'change',()=>{settings()[k]=$(k).checked;save();});
    bind('embed-card','click',embedCurrentCard);
    bind('card-auto','change',()=>{const p=ensure(),key=selected().key;p.cardAuto=$('card-auto').checked;ctx().saveSettingsDebounced();if(p.cardAuto)scheduleCardSync(key);else if(cardTimers.has(key)){clearTimeout(cardTimers.get(key));cardTimers.delete(key);}refreshCardStatus();});
    bind('recent','change',()=>{settings().recent=Math.max(0,Math.min(200,Math.floor(Number($('recent').value)||0)));save();refreshUI();});
    bind('import-legacy','click',()=>{const p=ensure();const out=parseLegacy($('legacy').value);if(!out.categories.length)throw new Error(out.warnings.slice(0,10).join('\n')||'没有发现有效分类');p.categories=mergeCategories(p.categories,out.categories);saveGallery();refreshUI();status(`导入 ${out.categories.length} 类；${out.warnings.length} 条警告\n${out.warnings.slice(0,30).join('\n')}`);});
    bind('category','change',refreshCategory);
    bind('create','click',()=>{const name=normalize($('newname').value);if(!validCategory(name))throw new Error('分类名称无效');addIds(name,[]);$('newname').value='';});
    bind('save-cat','click',()=>{const p=ensure(),old=currentCat();if(!old)throw new Error('请先选择分类');const name=normalize($('editname').value);if(!validCategory(name))throw new Error('分类名称无效');if(name!==old.name&&p.categories.some(c=>c.name===name))throw new Error('同名分类已存在');const parsed=parseLinks($('ids').value);if(parsed.invalid.length)throw new Error(`无效链接或ID：${parsed.invalid.slice(0,5).join('、')}`);const aliases=$('aliases').value.split(/[、,，\n]+/).map(normalize).filter(Boolean);if(aliases.some(a=>!validCategory(a)))throw new Error('别名无效');p.categories=p.categories.map(c=>c===old?{name,ids:parsed.ids,aliases:[...new Set(aliases.filter(a=>a!==name))]}:c);saveGallery();refreshUI(name);status('分类已保存');});
    bind('remove','click',()=>{const c=currentCat(),p=ensure();if(!c)return;if(!confirm(`仅删除本地分类「${c.name}」及其索引？猫箱图片不删除。`))return;p.categories=p.categories.filter(x=>x!==c);saveGallery();refreshUI();});
    bind('add','click',()=>{const c=currentCat();if(!c)throw new Error('请先选择分类');const out=parseLinks($('links').value);if(out.invalid.length)throw new Error(`存在无效 PNG 链接/ID：${out.invalid.slice(0,5).join('、')}`);addIds(c.name,out.ids);$('links').value='';status(`已合并 ${out.ids.length} 个 ID`);});
    bind('show-preview','click',()=>{const p=$('preview');if(p.childElementCount){p.replaceChildren();$('show-preview').textContent='显示前 12 张缩略图';return;}const c=currentCat();if(!c)return;for(const id of c.ids.slice(0,12)){const img=document.createElement('img');img.src=HOST+id+'.png';img.alt=id;img.title=id;img.loading='lazy';img.referrerPolicy='no-referrer';p.append(img);}$('show-preview').textContent='隐藏缩略图';});
    bind('export','click',()=>{const p=ensure();download({version:VERSION,name:p.name,categories:p.categories},'st-cg-gallery.json');});
    bind('export-all','click',()=>download({version:VERSION,profiles:settings().profiles},'st-cg-all.json'));
    bind('import-backup','click',async()=>{const f=$('backup').files[0];if(!f)throw new Error('请选择 JSON');const data=JSON.parse(await f.text());const cleaned=cleanProfile(data),p=ensure();p.categories=mergeCategories(p.categories,cleaned.categories);saveGallery();refreshUI();status('图库已合并');});
    bind('import-all','click',async()=>{const f=$('backup').files[0];if(!f)throw new Error('请选择 JSON');const data=JSON.parse(await f.text());if(data.version!==VERSION||!data.profiles||typeof data.profiles!=='object')throw new Error('不是完整图库备份');const validated=[];for(const [key,p] of Object.entries(data.profiles)){if(!key.startsWith('avatar:'))continue;validated.push([key,{name:String(p.name??key),...cleanProfile(p)}]);}if(!confirm(`合并 ${validated.length} 个角色的图库？现有图片保留。`))return;const all=settings().profiles;for(const [key,p] of validated){const old=Object.hasOwn(all,key)?all[key]:null;all[key]={...old,name:p.name,categories:mergeCategories(old?.categories??[],p.categories)};scheduleCardSync(key);}save();refreshUI();status('所有图库已合并');});
    bind('copy-prompt','click',async()=>{const p=ensure();await navigator.clipboard.writeText(promptFor(p.categories));status('分类指令已复制');});
    bind('upload','click',uploadFiles);
    bind('repair-chat','click',repairChat);
    refreshUI();
}
async function uploadFiles(){if(uploading)return;const c=currentCat(),ch=selected(),files=[...$('files').files];if(!c||!ch||!files.length)throw new Error('请选择分类和 PNG 文件');if(!confirm(`将 ${files.length} 张图片上传至公开 Catbox 链接，并归入「${c.name}」？`))return;uploading=true;$('upload').disabled=true;const category=c.name,key=ch.key;const errors=[];let success=0;
    try{for(const file of files){if(!/\.png$/i.test(file.name)||file.size>20*1024*1024){errors.push(`${file.name}: 非PNG或超过20MiB`);continue;}try{status(`上传 ${success+errors.length+1}/${files.length}：${file.name}`);const headers={...ctx().getRequestHeaders(),'Content-Type':'application/octet-stream','X-CG-Filename':encodeURIComponent(file.name)};const r=await fetch('/api/plugins/st-cg-upload/upload',{method:'POST',headers,body:file,credentials:'same-origin'});if(!r.ok)throw new Error(r.status===404?'未安装服务端插件':`HTTP ${r.status} ${(await r.text()).slice(0,100)}`);const data=await r.json();const id=parseId(data.url);if(!id)throw new Error('上传返回了无效URL');const p=settings().profiles[key];if(!p)throw new Error('目标角色图库已移除；已上传：'+data.url);p.categories=mergeCategories(p.categories,[{name:category,ids:[id],aliases:[]}]);save();success++;}catch(e){errors.push(`${file.name}: ${e.message}`);if(String(e.message).includes('未安装服务端插件'))break;}}}finally{uploading=false;$('upload').disabled=false;if(success)scheduleCardSync(key);refreshUI();status(`成功 ${success}/${files.length}，错误 ${errors.length}\n${errors.join('\n')}`);}
}
// v0.2.1: CG selections belong to per-message/per-swipe metadata, not mes.
const META_KEY = 'st_cg_manager';
const TAG_RE = /<CG\s+([^<>\r\n]+)>/gi;
const activeSwipe = m => Number.isInteger(m?.swipe_id) && m.swipe_id >= 0 ? m.swipe_id : 0;
function fingerprint(text) {
    // Ownership marker for the native display_text field, not a security hash.
    let a=2166136261, b=0x9e3779b9;
    for(let i=0;i<text.length;i++){const v=text.charCodeAt(i);a=Math.imul(a^v,16777619);b=Math.imul(b+v,1597334677);}
    return `${text.length}:${a>>>0}:${b>>>0}`;
}
function ownsDisplay(extra) {
    return typeof extra?.display_text==='string' && extra?.[META_KEY]?.displayHash===fingerprint(extra.display_text);
}
function foreignDisplay(extra) {
    return typeof extra?.display_text==='string' && extra.display_text.length>0 && !ownsDisplay(extra);
}
function metaImages(message) {
    const meta=message?.extra?.[META_KEY];
    if(!meta || meta.version!==2 || meta.swipe!==activeSwipe(message) || !Array.isArray(meta.images))return [];
    return meta.images.filter(x=>x && validCategory(x.category) && /^[a-zA-Z0-9]{6}$/.test(String(x.id??''))).map(x=>({category:normalize(x.category),id:String(x.id)}));
}
function explicitTag(raw,categories){
    const q=normalize(raw);
    // A known six-letter category is a category, not a Catbox ID.
    if(matchCategory(categories,q))return null;
    const suffix=q.match(/^(.*?)([a-zA-Z0-9]{6})$/u);
    if(!suffix)return null;
    const prefix=normalize(suffix[1]),id=parseId(suffix[2]);
    if(!id)return null;
    if(prefix){
        if(/[a-zA-Z0-9]$/.test(suffix[1]) || !validCategory(prefix))return null;
        return {category:prefix,id};
    }
    // Bare IDs are unambiguous if in the library or if they contain digits.
    if(categories.some(c=>c.ids.includes(id))||/\d/.test(id))return {category:'插图',id};
    return null;
}
function categoryKey(categories,raw){return matchCategory(categories,raw)?.name??normalize(raw);}
export function reconcileCG(text,categories,{previous=[],recent=[],rng=Math.random}={}){
    const queues=new Map(),used=new Set(recent),images=[];
    const old=Array.isArray(previous)?previous:[];
    for(const item of old){
        if(!item || !validCategory(item.category) || !/^[a-zA-Z0-9]{6}$/.test(String(item.id??'')))continue;
        const key=categoryKey(categories,item.category);
        const queue=queues.get(key)??[];queue.push(item.id);queues.set(key,queue);
    }
    let cursor=0,body='',display='',migrated=0,selected=0;
    for(const m of String(text??'').matchAll(TAG_RE)){
        const raw=normalize(m[1]),category=matchCategory(categories,raw),legacy=explicitTag(raw,categories);
        let label=legacy?.category??raw;
        let id=legacy?.id??null;
        const key=categoryKey(categories,label),queue=queues.get(key);
        const previousId=queue?.shift();
        if(!id && previousId)id=previousId; // Preserve saved CGs even after library edits.
        if(!id && category?.ids.length){
            let pool=category.ids.filter(x=>!used.has(x));if(!pool.length)pool=category.ids;
            id=pool[Math.min(pool.length-1,Math.max(0,Math.floor(rng()*pool.length)))];
            selected++;
        }
        let clean=m[0],shown=m[0];
        if(id && parseId(id) && validCategory(label)){
            if(legacy){clean=`<CG ${label}>`;migrated++;}
            shown=`<CG ${label} ${id}>`;
            images.push({category:label,id});used.add(id);
        }
        body+=String(text).slice(cursor,m.index)+clean;
        display+=String(text).slice(cursor,m.index)+shown;
        cursor=m.index+m[0].length;
    }
    body+=String(text??'').slice(cursor);display+=String(text??'').slice(cursor);
    return {body,display,images,migrated,selected};
}
export function recentCGIds(messages,limit=20,categories=[]){
    const ids=[];
    for(let i=messages.length-1;i>=0 && ids.length<limit;i--){
        const m=messages[i];if(!m||m.is_user||m.is_system)continue;
        const meta=metaImages(m);
        const current=meta.length?meta.map(x=>x.id):[...String(m.mes??'').matchAll(TAG_RE)].map(x=>explicitTag(x[1],categories)?.id).filter(Boolean);
        for(let j=current.length-1;j>=0&&ids.length<limit;j--)ids.push(current[j]);
    }
    return ids;
}
function syncActiveSwipe(message){
    const i=message.swipe_id;
    if(!Number.isInteger(i)||i<0)return;
    if(Array.isArray(message.swipes)&&typeof message.swipes[i]==='string')message.swipes[i]=message.mes;
    const info=message.swipe_info?.[i];
    if(!info||typeof info!=='object')return;
    info.extra??={};
    const owned=ownsDisplay(info.extra);
    for(const key of [META_KEY,'display_text']){
        if(Object.hasOwn(message.extra??{},key))info.extra[key]=structuredClone(message.extra[key]);
        else if(key===META_KEY||owned)delete info.extra[key];
    }
}
// Keep the native display override separate from the editable/prompt text.
export function applyCGMetadata(message,categories,{recent=[],rng=Math.random}={}){
    if(!message||message.is_user||message.is_system||typeof message.mes!=='string')return {changed:false,count:0,conflict:false};
    const extra=message.extra??{};
    const old=extra[META_KEY];
    if(foreignDisplay(extra))return {changed:false,count:0,conflict:true};
    const out=reconcileCG(message.mes,categories,{previous:metaImages(message),recent,rng});
    const hasImages=out.images.length>0;
    const meta=hasImages?{version:2,swipe:activeSwipe(message),images:out.images,displayHash:fingerprint(out.display)}:null;
    const changed=message.mes!==out.body||JSON.stringify(old??null)!==JSON.stringify(meta)||(hasImages?extra.display_text!==out.display:ownsDisplay(extra));
    if(!changed)return {changed:false,count:0,conflict:false};
    const own=ownsDisplay(extra);
    if(message.mes!==out.body){message.mes=out.body;delete extra.token_count;}
    if(meta){extra[META_KEY]=meta;extra.display_text=out.display;message.extra=extra;}
    else if(message.extra){if(own)delete extra.display_text;delete extra[META_KEY];}
    syncActiveSwipe(message);
    return {changed:true,count:out.migrated+out.selected,conflict:false};
}
function messageNode(index){
    if(typeof document==='undefined'||!Number.isInteger(index)||index<0)return null;
    return document.querySelector(`#chat .mes[mesid="${index}"]`);
}
function editorIsOpen(index){return Boolean(messageNode(index)?.querySelector('.edit_textarea, #curEditTextarea'));}
function renderManaged(index){
    const c=ctx(),m=c.chat[index];
    if(!m||!ownsDisplay(m.extra)||editorIsOpen(index))return;
    try{c.updateMessageBlock(index,m);}catch(e){console.debug('[ST CG Manager] render deferred',e);}
}
function resolveMessage(index,{render=true}={}){
    const s=settings(),p=profile(),c=ctx();
    if(!s.enabled||!p||index===null||index===undefined||index===''||!Number.isInteger(Number(index)))return {changed:false,count:0,conflict:false};
    const i=Number(index),m=c.chat[i];
    const result=applyCGMetadata(m,p.categories,{recent:recentCGIds(c.chat.slice(0,i),s.recent,p.categories)});
    if(render && result.changed && m){
        try{c.updateMessageBlock(i,m);}catch(e){console.debug('[ST CG Manager] render deferred',e);}
    }
    return result;
}
async function onReceived(index,type){
    const result=resolveMessage(index);
    if(result.conflict)console.warn('[ST CG Manager] skipped message with another extension display_text');
    if(result.changed&&type==='first_message')await ctx().saveChat();
}
function onEdited(index){resolveMessage(index,{render:false});}
// MESSAGE_UPDATED is emitted before ST and other extensions have necessarily
// finished closing the editor. Rebuild the display after that lifecycle settles.
// The message identity check prevents a pending callback from touching another chat.
const pendingRenders=new WeakMap();
function missingManagedImages(index,message){
    const node=messageNode(index),images=metaImages(message);
    if(!node||!images.length)return false;
    const urls=new Set([...node.querySelectorAll('.mes_text img[src]')].map(img=>img.getAttribute('src')));
    return images.some(item=>!urls.has(HOST+item.id+'.png'));
}
export function queueManagedRender(index,{delay=60,retryDelay=180}={}){
    if(index===null||index===undefined||index==='')return false;
    const i=Number(index),c=ctx(),m=c.chat[i],role=selected()?.key;
    if(!Number.isInteger(i)||i<0||!settings().enabled||!profile()||!m||m.is_user||m.is_system||typeof m.mes!=='string')return false;
    if(!m.extra?.[META_KEY]&&!/<CG\s+[^<>\r\n]+>/i.test(m.mes))return false;
    const previous=pendingRenders.get(m);if(previous)clearTimeout(previous);
    const stillCurrent=()=>ctx().chat[i]===m&&selected()?.key===role&&settings().enabled&&!!profile()&&!editorIsOpen(i);
    const timer=setTimeout(async()=>{
        if(pendingRenders.get(m)!==timer)return;
        pendingRenders.delete(m);
        if(!stillCurrent())return;
        try{
            // Reconcile using the stored selections if the native override was lost.
            // This does not reroll already chosen images or change a foreign override.
            const result=resolveMessage(i,{render:false});
            renderManaged(i);
            if(result.changed)await ctx().saveChat();
            // One bounded retry if another late DOM refresh replaced the rendered CG.
            if(retryDelay>=0&&stillCurrent()&&ownsDisplay(m.extra)){
                const retry=setTimeout(()=>{
                    if(pendingRenders.get(m)!==retry)return;
                    pendingRenders.delete(m);
                    if(stillCurrent()&&missingManagedImages(i,m))renderManaged(i);
                },retryDelay);
                if(!pendingRenders.has(m))pendingRenders.set(m,retry);else clearTimeout(retry);
            }
        }catch(e){console.warn('[ST CG Manager] deferred render failed',e);}
    },delay);
    pendingRenders.set(m,timer);
    return true;
}
function onUpdated(index){queueManagedRender(index);}
// Fallback for editor-close paths that do not emit MESSAGE_UPDATED, including
// external editor extensions. Observe removal of the editor only, not ordinary
// message rendering, to avoid feedback loops and rerenders on every token.
let editorObserver;
function watchEditorClose(){
    if(editorObserver||typeof MutationObserver==='undefined'||typeof document==='undefined')return;
    const root=document.querySelector('#chat');if(!root)return;
    editorObserver=new MutationObserver(records=>{
        const indices=new Set();
        for(const record of records){
            if(record.type!=='childList'||!record.removedNodes.length)continue;
            const target=record.target;
            const block=target.nodeType===1?target.closest('.mes[mesid]'):null;
            if(!block||!root.contains(block))continue;
            for(const removed of record.removedNodes){
                if(removed.nodeType===1&&(removed.matches('.edit_textarea, #curEditTextarea')||removed.querySelector('.edit_textarea, #curEditTextarea'))){
                    const index=Number(block.getAttribute('mesid'));
                    if(Number.isInteger(index)&&index>=0)indices.add(index);
                }
            }
        }
        for(const i of indices)if(!editorIsOpen(i))queueManagedRender(i);
    });
    editorObserver.observe(root,{childList:true,subtree:true});
}
function onSwiped(index){
    if(!settings().enabled||!profile())return;
    const c=ctx(),i=Number(index),m=c.chat[i];
    if(!m||typeof m.mes!=='string'||m.mes==='...')return;
    resolveMessage(i);renderManaged(i);
}
async function restoreManaged(){
    if(!settings().enabled||!profile())return;
    const c=ctx();let changed=false;
    for(let i=0;i<c.chat.length;i++){
        const m=c.chat[i];if(!m?.extra?.[META_KEY])continue;
        const r=resolveMessage(i);changed||=r.changed;renderManaged(i);
    }
    if(changed)await c.saveChat();
}
async function repairChat(){
    if(!settings().enabled||!profile())throw new Error('请先启用插件并选择已有图库的角色');
    if(!confirm('请先结束生成和消息编辑。将当前聊天中的 CG 标签迁移到消息元数据，并补全未解析的分类？已有图片保留原 ID。'))return;
    const c=ctx();let count=0,changed=false,conflicts=0;
    for(let i=0;i<c.chat.length;i++){
        const r=resolveMessage(i);count+=r.count;changed||=r.changed;conflicts+=Number(r.conflict);
        renderManaged(i);
    }
    if(changed)await c.saveChat();
    status(`处理 ${count} 个 CG 标签${changed?'，聊天已保存':'，无新改动'}${conflicts?'；跳过 '+conflicts+' 条存在其他显示覆盖的消息':''}`);
}
globalThis.stCgManagerPreparePromptV1=async function(chat,contextSize,abort,type){const s=settings();refreshPrompt(type);if(!s.enabled||!s.strip||!profile())return;for(let i=0;i<chat.length;i++){const m=chat[i];if(!m||m.is_user||m.is_system||typeof m.mes!=='string')continue;const text=stripCG(m.mes);if(text!==m.mes)chat[i]={...m,mes:text};}};
function init(){
    if(initialized)return;initialized=true;
    const c=ctx(),e=c.eventTypes??c.event_types;
    hydrateCurrentCard();createPanel();
    c.eventSource.on(e.CHAT_CHANGED,async()=>{hydrateCurrentCard();refreshUI();refreshPrompt();watchEditorClose();await restoreManaged();});
    if(e.CHARACTER_EDITED)c.eventSource.on(e.CHARACTER_EDITED,()=>{hydrateCurrentCard();refreshUI();refreshPrompt();});
    c.eventSource.on(e.GENERATION_STARTED,(type)=>refreshPrompt(type));
    c.eventSource.on(e.MESSAGE_RECEIVED,onReceived);
    if(e.MESSAGE_EDITED)c.eventSource.on(e.MESSAGE_EDITED,onEdited);
    if(e.MESSAGE_UPDATED)c.eventSource.on(e.MESSAGE_UPDATED,onUpdated);
    if(e.MESSAGE_SWIPED)c.eventSource.on(e.MESSAGE_SWIPED,onSwiped);
    if(e.CHARACTER_MESSAGE_RENDERED)c.eventSource.on(e.CHARACTER_MESSAGE_RENDERED,index=>queueManagedRender(index));
    watchEditorClose();refreshPrompt();restoreManaged().catch(e=>console.error('[ST CG Manager] restore failed',e));
    console.log('[ST CG Manager] v0.3.0 ready');
}
function boot(){const c=ctx();const e=c.eventTypes??c.event_types;if(e.APP_READY)c.eventSource.on(e.APP_READY,init);else if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();}
if(globalThis.SillyTavern?.getContext)boot();else if(typeof globalThis.addEventListener==='function')globalThis.addEventListener('load',boot,{once:true});
