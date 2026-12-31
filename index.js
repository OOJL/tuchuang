import {bgmPrompt, replaceMusic} from './bgm.mjs';
import {VERSION, HOST, LEGACY_HOST, canonicalMediaUrl, isSticker, stickerRegexPlan, replaceStickerIds, normalize, validCategory, mergeCategories, parseLegacy, parseLinks, promptFor, matchCategory, stripCG, cleanProfile, parseId, MEDIA_TYPES, MEDIA_TAG, mediaType, mediaExt, mediaKey, mediaIdKey, mediaUrl, typedCategory, planCategoryBatch, GLOBAL_GALLERY_KEY, effectiveCategories, planGalleryTransfer, renameGalleryCategory} from './core.mjs';
import { readGallery, gallerySignature, hydrateGallery, persistGallery } from './card-gallery.mjs';
const KEY='st_cg_manager_v1';
const ctx=()=>globalThis.SillyTavern.getContext();
const toast=(msg,type='info')=>globalThis.toastr?.[type]?.(msg);
let panel, initialized=false, uploading=false;
const batchSelected=new Set(),batchUndo=new Map();
let batchScope=null,transferUndo=null;
const GLOBAL=GLOBAL_GALLERY_KEY;
let managementScope='local';
const selected=()=>{const c=ctx(); if(c.groupId) return null; const ch=c.characters?.[c.characterId];return ch?.avatar&&ch.avatar!=='none'?{key:`avatar:${ch.avatar}`,name:ch.name||c.name2}:null;};
function settings(){const s=ctx().extensionSettings; if(!s[KEY]||typeof s[KEY]!=='object')s[KEY]={};const v=s[KEY]; v.enabled??=true;v.inject??=true;v.strip??=true;v.recent??=20;v.reroll??=false;v.stickerFallback??=false;v.useGlobal??=true;v.profiles??={};return v;}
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
function globalProfile(create=false){
    const all=settings().profiles;
    if(!Object.hasOwn(all,GLOBAL)&&create)all[GLOBAL]={name:'全局图库',categories:[]};
    return Object.hasOwn(all,GLOBAL)?all[GLOBAL]:null;
}
function managedSelection(){return managementScope==='global'?{key:GLOBAL,name:'全局图库'}:selected();}
function managedProfile(create=false){return managementScope==='global'?globalProfile(create):profile(create);}
function activeProfile(){
    if(!selected())return null;
    const local=profile(),shared=settings().useGlobal?globalProfile():null;
    if(!shared?.categories?.length)return local;
    return {categories:effectiveCategories(local?.categories??[],shared.categories)};
}
function hydrateCurrentCard(){
    const ch=selected();if(!ch||cardJobs.has(ch.key))return;
    const all=settings().profiles,local=Object.hasOwn(all,ch.key)?all[ch.key]:null;
    const embedded=readGallery(ctx().characters?.[ctx().characterId]);
    const result=hydrateGallery(local,embedded,ch.name);
    if(result.changed){all[ch.key]=result.profile;ctx().saveSettingsDebounced();}
    if(result.conflict)cardErrors.set(ch.key,'角色卡与本地图库均有更新，已合并；请检查后手动同步。');
}
function save(){
    ctx().saveSettingsDebounced();
    refreshPrompt();
    globalThis.dispatchEvent?.(new Event('stcg:gallery-changed'));
}
function refreshCardStatus(){
    if(!panel)return;const ch=selected(),p=profile();
    $('card-auto').checked=Boolean(p?.cardAuto);
    const error=ch&&cardErrors.get(ch.key);
    const embedded=ch&&readGallery(ctx().characters?.[ctx().characterId]);
    const same=p&&embedded&&gallerySignature(p)===gallerySignature(embedded);
    $('card-status').textContent=error||(!p?'尚无图库':cardJobs.has(ch.key)?'正在写入并校验角色卡…':cardTimers.has(ch.key)?'等待自动同步…':same&&p.cardBase===gallerySignature(embedded)?'图库已同步至角色卡（导出时携带）':embedded?'角色卡有图库，本地可能有未同步更改':'图库暂存在本地；分享前请写入角色卡');
}
function scheduleCardSync(key){
    if(!key?.startsWith('avatar:'))return;
    const p=settings().profiles[key];if(!p?.cardAuto)return;
    if(cardTimers.has(key))clearTimeout(cardTimers.get(key));
    cardTimers.set(key,setTimeout(()=>{cardTimers.delete(key);syncCard(key).catch(e=>console.warn('[ST CG Manager] card sync failed',e));},700));
    refreshCardStatus();
}
function saveGallery(key=managedSelection()?.key){save();if(key)scheduleCardSync(key);refreshCardStatus();refreshRerollControls();}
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
    const p=profile(true),ch=selected();
    if(!p||!ch||managementScope!=='local')throw new Error('请在角色专属图库中同步角色卡');
    if(!confirm('将当前角色的完整图库索引写入角色卡？之后导出的角色卡会携带这些分类、图片 ID 和 BGM 地址。'))return;
    p.cardAuto=true;ctx().saveSettingsDebounced();await syncCard(ch.key);
}
function refreshPrompt(type){const s=settings(),p=activeProfile();const value=s.enabled&&s.inject&&p&&!['quiet','impersonate'].includes(type)?promptFor(p.categories):'';ctx().setExtensionPrompt(KEY,value,1,1,false,0);}
function $(id){return panel.querySelector(`#cg-${id}`);}
function currentType(){return mediaType($('media-type')?.value)??'CG';}
function currentCat(){const name=$('category')?.value;return managedProfile()?.categories.find(c=>mediaType(c.type)===currentType()&&c.name===name);}
function isMusic(){return currentType()==='BGM';}
function currentUnit(){return isMusic()?'首':'张';}
function previewText(){return isMusic()?'试听分类曲目':'显示前 12 张缩略图';}
function clearPreview(){
    for(const audio of $('preview').querySelectorAll('audio')){
        audio.pause();audio.removeAttribute('src');audio.load();
    }
    $('preview').replaceChildren();
    $('show-preview').textContent=previewText();
}
function showMusicPreview(c){
    if(!c?.ids.length)throw new Error('当前分类还没有曲目');
    const picker=document.createElement('select'),player=document.createElement('audio');
    picker.setAttribute('aria-label','选择试听曲目');
    player.controls=true;player.preload='none';
    for(const [idx,id] of c.ids.entries())picker.add(new Option((idx+1)+' · '+id,id));
    const select=()=>{player.pause();player.src=mediaUrl('BGM',picker.value);};
    picker.addEventListener('change',select);
    player.addEventListener('error',()=>{if(player.isConnected&&player.hasAttribute('src'))status('无法播放，请检查 MP3 地址');});
    $('preview').append(picker,player);
    select();$('show-preview').textContent='关闭试听';
}
let importScope='';
function refreshMediaPanel(){
    const music=isMusic(),sticker=isSticker(currentType()),sample=mediaUrl(currentType(),'abc123');
    $('sticker-fallback').checked=settings().stickerFallback;
    $('sticker-help').hidden=!sticker;
    $('replace-sticker-row').style.display=sticker?'':'none';
    $('upload-area').style.display=sticker?'none':'';
    const scope=JSON.stringify([managedSelection()?.key,currentType()]);
    if(scope!==importScope){
        $('legacy').value='';$('links').value='';$('bgm-file').value='';
        $('replace-music').checked=$('replace-stickers').checked=false;importScope=scope;
    }
    panel.classList.toggle('stcg-music',music);
    $('legacy').placeholder=music?'平时: abc123.mp3 def456.mp3\n夜晚 https://img.aibo.fyi/abc123.mp3':$('legacy').dataset.example;
    $('legacy-help').textContent=music?'每行填写「分类名 文件名或直链」。支持 Catbox 六位 ID、MP3 文件名、Aibo 或 Catbox 直链、旧 random 宏。可先载入 TXT，再确认导入。':$('legacy-help').dataset.example;
    $('ids-label').textContent=music?'曲目（每行一首，编辑后点保存分类）':'图片 ID（每行一条，可粘贴对应类型的 Aibo 或 Catbox 链接）';
    $('links-label').textContent=music?'追加 MP3 文件名、六位 ID 或直链':'批量追加 ID / Aibo 或 Catbox 链接';
    $('links').placeholder=music?'abc123.mp3':sample;
    if(sticker){
        $('legacy').placeholder='开心 '+sample+'\n委屈 '+mediaUrl(currentType(),'def456');
        $('legacy-help').textContent='每行填写「分类名 链接」，支持 Aibo 的 .'+mediaExt(currentType())+' 直链、六位 ID 和旧 Catbox 链接。只追加到现有分类时，可在下方直接粘贴链接。';
        $('ids-label').textContent='表情包 ID 或 Aibo 直链（每行一条）';
        $('links-label').textContent='批量追加 Aibo 表情包链接或六位 ID';
    }
    $('import-legacy').textContent=music&&$('replace-music').checked?'替换同名曲目列表':sticker&&$('replace-stickers').checked?'替换同名表情包列表':'解析并合并';
    $('copy-prompt').textContent=music?'复制 BGM 分类指令':'复制分类指令';
}
function importCategories(){
    const type=currentType(),out=parseLegacy($('legacy').value,type);
    if(!out.categories.length)throw new Error(out.warnings.slice(0,10).join('\n')||'没有发现有效分类');
    const replace=(isMusic()&&$('replace-music').checked)||(isSticker(type)&&$('replace-stickers').checked);
    if(replace&&out.warnings.length)throw new Error('列表有错误，未替换。\n'+out.warnings.slice(0,10).join('\n'));
    if(replace&&!confirm('替换列表中 '+out.categories.length+' 个 '+type+' 分类的'+(isMusic()?'曲目':'表情包 ID')+'？其他分类和别名保留。'))return;
    const p=ensure();
    p.categories=!replace?mergeCategories(p.categories,out.categories)
        :isMusic()?replaceMusic(p.categories,out.categories):replaceStickerIds(p.categories,out.categories,type);
    $('replace-stickers').checked=false;
    $('replace-music').checked=false;
    saveGallery();refreshUI(out.categories[0].name);
    const count=out.categories.reduce((n,c)=>n+c.ids.length,0);
    status('已处理 '+out.categories.length+' 类 · '+count+' '+currentUnit()+'，'+out.warnings.length+' 条警告\n'+out.warnings.slice(0,30).join('\n'));
}
// Expose a copy of this character's music only, including enabled global defaults.
globalThis.stCgManagerGetBgmV1=()=>{
    const ch=selected();
    if(!ch||!settings().enabled)return null;
    const rows=(activeProfile()?.categories??[]).filter(c=>c.type==='BGM');
    return {avatar:ch.key.slice(7),categories:rows.map(c=>({type:'BGM',name:c.name,aliases:[...c.aliases],ids:[...c.ids]}))};
};
function status(message){$('status').textContent=message;}
function refreshUI(preferred){if(!panel)return;const s=settings(),ch=managedSelection(),p=managedProfile();const prev=preferred??$('category').value;$('enabled').checked=s.enabled;$('inject').checked=s.inject;$('strip').checked=s.strip;$('reroll').checked=s.reroll;$('recent').value=s.recent;$('use-global').checked=s.useGlobal;$('scope').value=managementScope;$('card-share').hidden=managementScope==='global';$('character').textContent=ch?(managementScope==='global'?'全局图库 · 当前角色：'+(selected()?.name??'未选择'):ch.name):'请先打开单角色聊天（暂不支持群聊）';const categories=p?.categories??[];
    const audio=categories.filter(c=>c.type==='BGM').reduce((n,c)=>n+c.ids.length,0);
    $('count').textContent=`${categories.length} 类 · ${categories.reduce((n,c)=>n+c.ids.length,0)-audio} 张 · ${audio} 首`;
    refreshMediaPanel();
    const shown=categories.filter(c=>mediaType(c.type)===currentType());const sel=$('category');sel.replaceChildren();for(const c of shown){const o=document.createElement('option');o.value=c.name;o.textContent=`${c.name} (${c.ids.length})`;sel.append(o);}if(shown.some(c=>c.name===prev))sel.value=prev;refreshCategory();$('actions').disabled=!ch;refreshCardStatus();refreshBatch();
}
function refreshCategory(){const c=currentCat();$('rename-cat').disabled=!c||uploading;$('transfer-one').disabled=!c||uploading||!selected();$('transfer-one').textContent=managementScope==='global'?'移入当前角色专属图库':'移至全局图库';$('copy-one').disabled=!c||uploading||!selected();$('copy-one').textContent=managementScope==='global'?'复制到当前角色专属图库':'复制到全局图库';$('editname').value=c?.name??'';$('aliases').value=c?.aliases.join('、')??'';$('ids').value=c?.ids.join('\n')??'';clearPreview();$('upload').disabled=uploading||mediaExt(currentType())!=='png';}
function ensure(){const p=managedProfile(true);if(!p)throw new Error('请先选择一个单角色聊天或全局图库');return p;}
function guard(fn){return async(...args)=>{try{await fn(...args);}catch(e){console.error('[ST CG Manager]',e);status(String(e.message??e));toast(String(e.message??e),'error');}};}
function bind(id,event,fn){$(id).addEventListener(event,guard(fn));}
function download(obj,name){const url=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function addIds(name,ids,type=currentType()){const p=ensure();p.categories=mergeCategories(p.categories,[typedCategory(type,{name,ids,aliases:[]})]);saveGallery();refreshUI(name);}
function batchCategories(){
    const type=currentType();return (managedProfile()?.categories??[]).filter(c=>mediaType(c.type)===type);
}
function visibleBatchCategories(){
    const query=normalize($('batch-search').value).toLowerCase();
    return batchCategories().filter(c=>!query||[c.name,...c.aliases].some(x=>normalize(x).toLowerCase().includes(query)));
}
function refreshBatchControls(){
    $('transfer-one').disabled=uploading||!currentCat()||!selected();$('copy-one').disabled=$('transfer-one').disabled;$('rename-cat').disabled=uploading||!currentCat();
    const p=managedProfile(),ch=managedSelection();
    const chosen=batchCategories().filter(c=>batchSelected.has(c.name));
    const visible=visibleBatchCategories(),visibleSet=new Set(visible.map(c=>c.name));
    const hidden=chosen.filter(c=>!visibleSet.has(c.name)).length;
    $('batch-count').textContent=`已选 ${chosen.length} 类 · ${chosen.reduce((n,c)=>n+c.ids.length,0)} ${currentUnit()}${hidden?'（含 '+hidden+' 个筛选隐藏项）':''}；显示 ${visible.length} 类`;
    const target=mediaType($('batch-target').value);
    $('batch-delete').disabled=uploading||!chosen.length;
    $('batch-move').disabled=uploading||!chosen.length||isMusic()||!target||target===currentType();
    $('batch-all').disabled=!visible.length;
    $('batch-clear').disabled=!chosen.length;
    $('transfer-batch').disabled=uploading||!chosen.length||!selected();
    $('transfer-batch').textContent=managementScope==='global'?'批量移入当前角色':'批量移至全局';
    $('copy-batch').disabled=$('transfer-batch').disabled;
    $('copy-batch').textContent=managementScope==='global'?'批量复制到当前角色':'批量复制到全局';
    $('transfer-undo').disabled=uploading||!canUndoTransfer();
    const undo=ch&&batchUndo.get(ch.key);
    $('batch-undo').disabled=uploading||!undo||!p||p.categories!==undo.after;
}
function refreshBatch(){
    if(!panel||!$('batch-list'))return;
    const scope=JSON.stringify([managedSelection()?.key??null,selected()?.key??null,currentType()]);
    if(scope!==batchScope){batchScope=scope;batchSelected.clear();$('batch-search').value='';$('batch-target').value='';}
    const cats=batchCategories(),names=new Set(cats.map(c=>c.name));
    for(const name of batchSelected)if(!names.has(name))batchSelected.delete(name);
    for(const opt of $('batch-target').options)opt.disabled=opt.value===currentType();
    const list=$('batch-list');list.replaceChildren();
    for(const c of visibleBatchCategories()){
        const label=document.createElement('label'),box=document.createElement('input'),text=document.createElement('span');
        box.type='checkbox';box.checked=batchSelected.has(c.name);
        text.textContent=`${c.name} (${c.ids.length})`;label.append(box,text);list.append(label);
        box.addEventListener('change',()=>{if(box.checked)batchSelected.add(c.name);else batchSelected.delete(c.name);refreshBatchControls();});
    }
    if(!list.childElementCount){const empty=document.createElement('span');empty.textContent='当前筛选下没有分类';list.append(empty);}
    refreshBatchControls();
}
function executeBatch(move){
    if(uploading)throw new Error('请先等待图片上传结束');
    refreshBatch();const p=managedProfile(),ch=managedSelection(),source=currentType();
    if(!p||!ch)throw new Error('请选择已有图库的角色');
    const target=move?mediaType($('batch-target').value):null;
    if(move&&!target)throw new Error('请选择目标媒体类型');
    const result=planCategoryBatch(p.categories,source,[...batchSelected],target);
    const preview=result.names.slice(0,8).join('、')+(result.count>8?' 等':'');
    const detail=`${ch.name} · ${source}：${result.count} 类 / ${result.imageCount} ${currentUnit()}\n${preview}`;
    const mergeNote=result.conflicts.length?`\n目标类型中 ${result.conflicts.length} 个同名分类将合并并去重。`:'';
    const message=move?`将以下分类移动至 ${target}？\n${detail}${mergeNote}\n保留名称、别名与 ID。只改变媒体类型（.${mediaExt(source)} → .${mediaExt(target)}），不会转换或重新上传文件。`:`批量删除以下分类？\n${detail}\n仅删除所选图库中的索引，保留原文件和历史消息。`;
    if(!confirm(message))return;
    const before=structuredClone(p.categories);
    p.categories=result.categories;batchUndo.set(ch.key,{before,after:p.categories,source});
    batchSelected.clear();saveGallery(ch.key);
    if(move)$('media-type').value=target;
    refreshUI(move?result.names[0]:undefined);
    status(move?`已将 ${result.count} 类（${result.imageCount} ${currentUnit()}索引）移至 ${target}${result.conflicts.length?'，合并 '+result.conflicts.length+' 个同名分类':''}。`:`已删除 ${result.count} 类（${result.imageCount} ${currentUnit()}索引），原文件未删除。`);
}
function undoBatch(){
    const ch=managedSelection(),p=managedProfile(),undo=ch&&batchUndo.get(ch.key);
    if(uploading||!p||!undo||p.categories!==undo.after)throw new Error('没有可撤销的操作，或图库已被其他操作修改');
    if(!confirm('撤销当前角色的上一次批量操作，恢复操作前的图库？'))return;
    p.categories=undo.before;batchUndo.delete(ch.key);batchSelected.clear();
    $('media-type').value=undo.source;saveGallery(ch.key);refreshUI();status('已撤销上一次批量操作');
}
function canUndoTransfer(){
    if(!transferUndo)return false;
    const all=settings().profiles;
    return all[transferUndo.sourceKey]?.categories===transferUndo.afterSource&&all[transferUndo.targetKey]?.categories===transferUndo.afterTarget;
}
function transferCategories(names,{copy=false}={}){
    if(uploading)throw new Error('请先等待图片上传结束');
    const local=selected();if(!local)throw new Error('请先打开目标角色的单角色聊天');
    const fromGlobal=managementScope==='global',sourceKey=fromGlobal?GLOBAL:local.key,targetKey=fromGlobal?local.key:GLOBAL;
    const source=managedProfile();if(!source)throw new Error('请选择已有分类');
    const target=fromGlobal?profile():globalProfile();
    const result=planGalleryTransfer(source.categories,target?.categories??[],currentType(),names,{copy});
    const action=copy?'复制':'移动';
    const from=fromGlobal?'全局图库':local.name+' 专属图库',to=fromGlobal?local.name+' 专属图库':'全局图库';
    const note=result.conflicts.length?'\n目标已有 '+result.conflicts.length+' 个同名同类型分类，将合并去重。':'';
    if(!confirm(`将 ${result.count} 类 / ${result.imageCount} ${currentUnit()}索引从「${from}」${action}到「${to}」？\n${copy?'保留源图库的全部分类及索引，两边可独立编辑。':'源图库将移除所选分类。'}原文件不变。${note}`))return;
    const dest=target??(fromGlobal?profile(true):globalProfile(true));
    const beforeSource=source.categories,beforeTarget=dest.categories;
    if(!copy)source.categories=result.source;dest.categories=result.target;
    transferUndo={sourceKey,targetKey,beforeSource,beforeTarget,afterSource:source.categories,afterTarget:dest.categories,from,to,copy};
    batchSelected.clear();saveGallery(copy?targetKey:local.key);refreshUI();status(`已从 ${from} ${action} ${result.count} 类 / ${result.imageCount} ${currentUnit()}索引至 ${to}。${copy?' 源图库保留。':''}${result.conflicts.length?' 同名分类已合并。':''}`);
}
function undoTransfer(){
    if(uploading||!canUndoTransfer())throw new Error('没有可撤销的迁移，或源/目标图库已经被修改');
    const u=transferUndo;const action=u.copy?'复制':'迁移';if(!confirm(`撤销「${u.from} → ${u.to}」的上次${action}？`))return;
    const all=settings().profiles;if(!u.copy)all[u.sourceKey].categories=u.beforeSource;all[u.targetKey].categories=u.beforeTarget;transferUndo=null;
    batchSelected.clear();saveGallery(u.copy?u.targetKey:(u.sourceKey===GLOBAL?u.targetKey:u.sourceKey));refreshUI();status('已撤销上次跨图库'+action);
}
function renameSelected(){
    if(uploading)throw new Error('请先等待图片上传结束');
    const p=ensure(),old=currentCat();if(!old)throw new Error('请选择分类');
    const name=normalize($('editname').value);
    p.categories=renameGalleryCategory(p.categories,currentType(),old.name,name);
    saveGallery();refreshUI(name);status('分类已改名，旧名称保留为别名');
}
async function migrateStickerRules(){
    const c=ctx(),button=$('migrate-stickers'),notice=$('sticker-status');
    const character=selected()?c.characters[c.characterId]:null;
    const original=c.extensionSettings.regex;
    const global=stickerRegexPlan(original);
    const snapshot=JSON.stringify(original);
    const local=stickerRegexPlan(character?.data?.extensions?.regex_scripts);
    const total=global.names.length+local.names.length;
    if(!total){notice.textContent='未找到需要切换的 GF / JG 旧显示正则。';return;}
    const details=[...global.names.map(n=>'全局 · '+n),...local.names.map(n=>character.name+' · '+n)];
    if(!confirm('将以下显示正则中的表情包地址改为 img.aibo.fyi？保留样式和原 ID。全局规则会影响所有角色。\n\n'+details.join('\n')))return;
    button.disabled=true;
    try{
        if(local.names.length){
            if(typeof c.writeExtensionFieldBulk!=='function')throw new Error('当前酒馆不支持写入角色正则，请更新酒馆。');
            const result=await c.writeExtensionFieldBulk([character.avatar],'regex_scripts',local.updated);
            if(!result?.updated?.includes(character.avatar))throw new Error('角色正则保存失败，全局规则未修改。');
        }
        if(global.names.length){
            if(JSON.stringify(c.extensionSettings.regex)!==snapshot)throw new Error('全局正则已变化，请重新检查。');
            c.extensionSettings.regex=global.updated;
            c.saveSettingsDebounced();
        }
        notice.textContent='已切换 '+total+' 条表情包正则。重新打开聊天后生效。';
        toast(notice.textContent,'success');
    }finally{button.disabled=false;}
}
function createPanel(){if(panel)return;const target=document.querySelector('#extensions_settings2')??document.querySelector('#extensions_settings');if(!target){console.error('[ST CG Manager] settings container not found');return;}panel=document.createElement('div');panel.className='stcg-panel inline-drawer';panel.innerHTML=`
<details><summary><b>ST CG Manager · 插图库管理器 v0.6.1 · Aibo</b></summary>
<div class="stcg-body">
<div class="stcg-head"><strong id="cg-character"></strong><span id="cg-count"></span></div>
<div class="stcg-row"><label><input type="checkbox" id="cg-enabled">启用</label><label><input type="checkbox" id="cg-inject">自动注入分类</label><label><input type="checkbox" id="cg-strip">隐藏历史媒体标签</label></div>
<label><input type="checkbox" id="cg-reroll">显示插图旁的随机换图按钮</label>
<p class="stcg-help">开启后可对已有图片进行同分类换图（保留正文、其他插图和原有点击放大功能）。只有存在其他候选图片时才显示按钮。</p>
<div class="stcg-stickers">
<b>GF / JG 表情包 · img.aibo.fyi</b>
<label><input type="checkbox" id="cg-sticker-fallback">Aibo 加载失败时尝试同名 Catbox 文件</label>
<button type="button" class="menu_button" id="cg-migrate-stickers">将旧表情包正则切换到 Aibo</button>
<p class="stcg-help" id="cg-sticker-status" role="status">检查全局和当前角色的 GF、JG 显示正则，确认后只替换图床地址。</p>
</div>
<label>最近排重数量 <input type="number" id="cg-recent" min="0" max="200" step="1"></label>
<label>图库范围<select id="cg-scope"><option value="local">当前角色专属图库（局部）</option><option value="global">全局图库</option></select></label>
<label><input type="checkbox" id="cg-use-global">所有单角色聊天同时使用全局图库</label>
<p class="stcg-help">关闭此项时全局图库仅作为迁移中转区。同类型同名分类优先使用角色专属图库；全局索引不会随角色卡导出。</p>
<fieldset id="cg-actions"><legend>所选图库</legend>
<div class="stcg-card-share" id="cg-card-share"><b>角色卡共享图库与曲库</b><div id="cg-card-status" role="status" aria-live="polite"></div><label><input type="checkbox" id="cg-card-auto">修改图库后自动同步至角色卡</label><button type="button" class="menu_button" id="cg-embed-card">写入 / 同步图库至角色卡（分享）</button><p>同步成功后正常导出 PNG 或 JSON。其他安装新版插件的玩家打开角色即可自动读取图库，无需整理世界书。角色专属的图片和音乐索引会随卡分享，原文件仍存放在外部。</p></div><hr>
<label>媒体类型<select id="cg-media-type"><option value="CG">CG · 剧情 PNG</option><option value="图片">图片 · 朋友圈 PNG</option><option value="JG">JG · 静态 JPG</option><option value="GF">GF · 动态 GIF</option><option value="BGM">BGM · 背景音乐 MP3</option></select></label>
<p>选择媒体类型后导入对应列表；不同类型的同名分类相互独立。</p>
<label>批量导入分类列表<textarea id="cg-legacy" rows="5" placeholder="立绘abc123&#10;立绘def456&#10;微笑:{{random::微笑ghi789}}"></textarea></label>
<p id="cg-legacy-help" class="stcg-help">支持批量工具 category_links.txt（分类名 空格 直链）、每行一条“分类名称+六位ID”、旧 random 宏和带冒号的分类列表。同名分类自动合并去重。</p>
<label>从 TXT 载入列表<input type="file" id="cg-bgm-file" accept=".txt,text/plain"></label>
<label id="cg-replace-sticker-row"><input type="checkbox" id="cg-replace-stickers">替换同名表情包分类的旧 ID（默认追加去重）</label>
<div class="stcg-only-music">
<label><input id="cg-replace-music" type="checkbox">替换同名分类的曲目（默认追加去重）</label>
<p class="stcg-help">在状态栏中使用 &lt;BGM&gt;分类名&lt;/BGM&gt;，播放器按分类选曲。音乐只保存索引。</p>
</div>
<button type="button" class="menu_button" id="cg-import-legacy">解析并合并</button>
<hr><label>分类<select id="cg-category"></select></label>
<details class="stcg-batch"><summary><b>分类批量管理（删除 / 移动 / 复制）</b></summary>
<div class="stcg-batch-body">
<p class="stcg-help">仅管理所选图库及媒体类型。切换图库、角色或媒体类型时清空勾选。</p>
<input id="cg-batch-search" type="text" placeholder="搜索分类名称或别名">
<div class="stcg-row"><button type="button" class="menu_button" id="cg-batch-all">全选当前筛选</button><button type="button" class="menu_button" id="cg-batch-clear">取消全选</button></div>
<div id="cg-batch-list" class="stcg-batch-list"></div>
<div id="cg-batch-count" role="status" aria-live="polite"></div>
<label class="stcg-only-images">移动到媒体类型<select id="cg-batch-target"><option value="">请选择目标</option><option value="CG">CG · 剧情 PNG</option><option value="图片">图片 · 朋友圈 PNG</option><option value="JG">JG · 静态 JPG</option><option value="GF">GF · 动态 GIF</option></select></label>
<div class="stcg-row"><button type="button" class="menu_button stcg-only-images" id="cg-batch-move">批量移动</button><button type="button" class="menu_button" id="cg-batch-delete">批量删除</button></div>
<button type="button" class="menu_button" id="cg-batch-undo">撤销上次批量操作</button>
<div class="stcg-row"><button type="button" class="menu_button" id="cg-transfer-batch">批量跨图库移动</button><button type="button" class="menu_button" id="cg-copy-batch">批量复制到全局</button></div>
<p class="stcg-help">删除仅移除索引，保留原文件。撤销仅在本次页面会话且图库尚未被其他操作修改时可用。</p>
</div></details>
<div class="stcg-row"><input id="cg-newname" type="text" placeholder="新分类名称"><button type="button" class="menu_button" id="cg-create">创建分类</button></div>
<label>分类名称<input id="cg-editname" type="text"></label>
<button type="button" class="menu_button" id="cg-rename-cat">仅修改分类名称</button>
<div class="stcg-row"><button type="button" class="menu_button" id="cg-transfer-one">移至全局图库</button><button type="button" class="menu_button" id="cg-copy-one">复制到全局图库</button></div>
<button type="button" class="menu_button" id="cg-transfer-undo">撤销上次跨图库移动 / 复制</button>
<p class="stcg-help">复制保留源分类，移动则移除源分类。目标同名同类型分类合并去重；两边独立管理，只复制索引。</p>
<label>别名（用顿号、逗号或换行分隔）<textarea id="cg-aliases" rows="2"></textarea></label>
<label><span id="cg-ids-label"></span><textarea id="cg-ids" rows="6"></textarea></label>
<div class="stcg-row"><button type="button" class="menu_button" id="cg-save-cat">保存分类</button><button type="button" class="menu_button" id="cg-remove">删除分类</button><button type="button" class="menu_button" id="cg-show-preview">显示前 12 张缩略图</button></div>
<div id="cg-preview" class="stcg-preview"></div>
<label><span id="cg-links-label"></span><textarea id="cg-links" rows="3" placeholder="https://img.aibo.fyi/abc123.png"></textarea></label><button type="button" class="menu_button" id="cg-add">追加到当前分类</button>
<p class="stcg-help" id="cg-sticker-help">表情包用 Aibo 批量上传工具上传后，导入 category_links.txt 即可。</p>
<div id="cg-upload-area" class="stcg-only-images stcg-upload-area"><hr><b>上传（需安装可选服务端插件）</b><label>上传到<select id="cg-provider"><option value="r2">Aibo R2 · img.aibo.fyi</option><option value="catbox">Catbox（匿名）</option></select></label><p>选择 CG 或朋友圈图片分类后批量上传 PNG；JG/GF 请导入已有 Aibo 或 Catbox 链接。R2 须在服务端配置密钥。每张最大 20 MiB；只上传你主动选择的文件。</p><input id="cg-files" type="file" accept="image/png,.png" multiple><button type="button" class="menu_button" id="cg-upload">上传并归类</button></div>
<hr><b>备份与迁移</b><div class="stcg-row"><button type="button" class="menu_button" id="cg-export">导出当前图库</button><button type="button" class="menu_button" id="cg-export-all">导出全部图库</button></div>
<input id="cg-backup" type="file" accept=".json,application/json"><div class="stcg-row"><button type="button" class="menu_button" id="cg-import-backup">合并至所选图库</button><button type="button" class="menu_button" id="cg-import-all">恢复全部图库</button></div>
<button type="button" class="menu_button" id="cg-copy-prompt">复制分类指令</button>
<button type="button" class="menu_button" id="cg-repair-chat">处理当前聊天媒体标签 / 迁移旧 ID</button>
</fieldset><div id="cg-status" role="status" aria-live="polite"></div>
<p class="stcg-help">保留 CG、图片、JG、GF 四套显示正则，建议将图片域名统一改成 img.aibo.fyi。旧世界书图库迁移成功后，停用对应的旧 ID 列表。</p>
</div></details>`;target.append(panel);
    $('legacy').dataset.example=$('legacy').placeholder;
    $('legacy-help').dataset.example=$('legacy-help').textContent;
    bind('migrate-stickers','click',migrateStickerRules);
    bind('sticker-fallback','change',()=>{
        settings().stickerFallback=$('sticker-fallback').checked;
        ctx().saveSettingsDebounced();clearPreview();refreshRerollControls();
    });
    bind('replace-music','change',refreshMediaPanel);
    bind('replace-stickers','change',refreshMediaPanel);
    bind('bgm-file','change',async()=>{
        const f=$('bgm-file').files[0],scope=importScope;
        if(!f)return;
        const text=await f.text();
        if(scope!==importScope||f!==$('bgm-file').files[0])return;
        $('legacy').value=text;$('bgm-file').value='';
        status('已载入文件。请检查列表后点击导入按钮。');
    });
    for(const k of ['enabled','inject','strip','reroll'])bind(k,'change',()=>{settings()[k]=$(k).checked;save();refreshRerollControls();});
    bind('scope','change',()=>{managementScope=$('scope').value==='global'?'global':'local';refreshUI();});
    bind('use-global','change',()=>{settings().useGlobal=$('use-global').checked;save();refreshUI();refreshRerollControls();});
    bind('rename-cat','click',renameSelected);
    bind('transfer-one','click',()=>{const c=currentCat();if(!c)throw new Error('请先选择分类');transferCategories([c.name]);});
    bind('transfer-batch','click',()=>transferCategories([...batchSelected]));
    bind('copy-one','click',()=>{const c=currentCat();if(!c)throw new Error('请先选择分类');transferCategories([c.name],{copy:true});});
    bind('copy-batch','click',()=>transferCategories([...batchSelected],{copy:true}));
    bind('transfer-undo','click',undoTransfer);
    bind('embed-card','click',embedCurrentCard);
    bind('card-auto','change',()=>{if(managementScope!=='local'||!selected())return;const p=profile(true),key=selected().key;p.cardAuto=$('card-auto').checked;ctx().saveSettingsDebounced();if(p.cardAuto)scheduleCardSync(key);else if(cardTimers.has(key)){clearTimeout(cardTimers.get(key));cardTimers.delete(key);}refreshCardStatus();});
    bind('recent','change',()=>{settings().recent=Math.max(0,Math.min(200,Math.floor(Number($('recent').value)||0)));save();refreshUI();});
    bind('import-legacy','click',importCategories);
    bind('media-type','change',()=>refreshUI());
    bind('category','change',refreshCategory);
    bind('batch-search','input',refreshBatch);
    bind('batch-target','change',refreshBatchControls);
    bind('batch-all','click',()=>{for(const c of visibleBatchCategories())batchSelected.add(c.name);refreshBatch();});
    bind('batch-clear','click',()=>{batchSelected.clear();refreshBatch();});
    bind('batch-move','click',()=>executeBatch(true));
    bind('batch-delete','click',()=>executeBatch(false));
    bind('batch-undo','click',undoBatch);
    bind('create','click',()=>{const name=normalize($('newname').value);if(!validCategory(name))throw new Error('分类名称无效');addIds(name,[]);$('newname').value='';});
    bind('save-cat','click',()=>{if(uploading)throw new Error('请先等待图片上传结束');const p=ensure(),old=currentCat();if(!old)throw new Error('请先选择分类');const name=normalize($('editname').value);if(!validCategory(name))throw new Error('分类名称无效');if(name!==old.name&&p.categories.some(c=>mediaType(c.type)===currentType()&&c.name===name))throw new Error('同名分类已存在');const parsed=parseLinks($('ids').value,currentType());if(parsed.invalid.length)throw new Error(`无效链接或ID：${parsed.invalid.slice(0,5).join('、')}`);const aliases=$('aliases').value.split(/[、,，\n]+/).map(normalize).filter(Boolean);if(aliases.some(a=>!validCategory(a)))throw new Error('别名无效');p.categories=p.categories.map(c=>c===old?typedCategory(currentType(),{name,ids:parsed.ids,aliases:[...new Set([...aliases,...(name!==old.name?[old.name]:[])].filter(a=>a!==name))]}):c);saveGallery();refreshUI(name);status('分类已保存');});
    bind('remove','click',()=>{if(uploading)throw new Error('请先等待图片上传结束');const c=currentCat(),p=ensure();if(!c)return;if(!confirm(`仅删除本地分类「${c.name}」及其索引？保留源文件。`))return;p.categories=p.categories.filter(x=>x!==c);saveGallery();refreshUI();});
    bind('add','click',()=>{const c=currentCat();if(!c)throw new Error('请先选择分类');const out=parseLinks($('links').value,currentType());if(out.invalid.length)throw new Error(`存在无效媒体链接/ID：${out.invalid.slice(0,5).join('、')}`);addIds(c.name,out.ids);$('links').value='';status(`${isMusic()?'已合并曲目':'已合并图片'} · ${out.ids.length} ${currentUnit()}`);});
    bind('show-preview','click',()=>{const p=$('preview');if(p.childElementCount){clearPreview();return;}const c=currentCat();if(!c)return;if(isMusic())return showMusicPreview(c);for(const id of c.ids.slice(0,12)){const img=document.createElement('img');routeImage(img,mediaUrl(c.type,id));img.alt=id;img.title=id;img.loading='lazy';img.referrerPolicy='no-referrer';p.append(img);}$('show-preview').textContent='隐藏缩略图';});
    bind('export','click',()=>{const p=ensure();download({version:VERSION,name:p.name,categories:p.categories},'st-cg-gallery.json');});
    bind('export-all','click',()=>download({version:VERSION,profiles:settings().profiles},'st-cg-all.json'));
    bind('import-backup','click',async()=>{const f=$('backup').files[0];if(!f)throw new Error('请选择 JSON');const key=managedSelection()?.key,p=ensure();const data=JSON.parse(await f.text());const cleaned=cleanProfile(data);if(settings().profiles[key]!==p)throw new Error('目标图库已改变，请重新导入');p.categories=mergeCategories(p.categories,cleaned.categories);saveGallery(key);refreshUI();status('图库已合并');});
    bind('import-all','click',async()=>{const f=$('backup').files[0];if(!f)throw new Error('请选择 JSON');const data=JSON.parse(await f.text());if(data.version!==VERSION||!data.profiles||typeof data.profiles!=='object')throw new Error('不是完整图库备份');const validated=[];for(const [key,p] of Object.entries(data.profiles)){if(key!==GLOBAL&&!key.startsWith('avatar:'))continue;validated.push([key,{name:String(p.name??key),...cleanProfile(p)}]);}if(!confirm(`合并 ${validated.length} 个图库（角色专属及全局）？现有图片和音乐保留。`))return;const all=settings().profiles;for(const [key,p] of validated){const old=Object.hasOwn(all,key)?all[key]:null;all[key]={...old,name:p.name,categories:mergeCategories(old?.categories??[],p.categories)};scheduleCardSync(key);}save();refreshUI();status('所有图库已合并');});
    bind('copy-prompt','click',async()=>{const p=managementScope==='global'?ensure():(activeProfile()??ensure());await navigator.clipboard.writeText(isMusic()?bgmPrompt(p.categories):promptFor(p.categories));status('分类指令已复制');});
    bind('upload','click',uploadFiles);
    bind('repair-chat','click',repairChat);
    refreshUI();
}
async function uploadFiles(){if(uploading)return;const c=currentCat(),ch=managedSelection(),files=[...$('files').files];if(!c||!ch||!files.length||mediaExt(c.type)!=='png')throw new Error('请选择 PNG 分类和 PNG 文件');const r2=$('provider').value==='r2';if(!confirm(`将 ${files.length} 张图片上传至公开 ${r2?'img.aibo.fyi':'Catbox'} 链接，并归入「${c.name}」？`))return;uploading=true;$('upload').disabled=true;refreshBatchControls();const category=c.name,type=mediaType(c.type),key=ch.key;const errors=[];let success=0;
    try{for(const file of files){if(!/\.png$/i.test(file.name)||file.size>20*1024*1024){errors.push(`${file.name}: 非PNG或超过20MiB`);continue;}try{status(`上传 ${success+errors.length+1}/${files.length}：${file.name}`);const headers={...ctx().getRequestHeaders(),'Content-Type':'application/octet-stream','X-CG-Filename':encodeURIComponent(file.name)};const r=await fetch('/api/plugins/st-cg-upload/'+(r2?'r2':'upload'),{method:'POST',headers,body:file,credentials:'same-origin'});if(!r.ok)throw new Error(r.status===404?'未安装服务端插件或需更新服务端':`HTTP ${r.status} ${(await r.text()).slice(0,100)}`);const data=await r.json();const id=parseId(data.url,type);if(!id)throw new Error('上传返回了无效URL');const p=settings().profiles[key];if(!p)throw new Error('目标角色图库已移除；已上传：'+data.url);p.categories=mergeCategories(p.categories,[typedCategory(type,{name:category,ids:[id],aliases:[]})]);save();success++;}catch(e){errors.push(`${file.name}: ${e.message}`);if(String(e.message).includes('未安装服务端插件或需更新服务端'))break;}}}finally{uploading=false;$('upload').disabled=mediaExt(currentType())!=='png';if(success)scheduleCardSync(key);refreshUI();status(`成功 ${success}/${files.length}，错误 ${errors.length}\n${errors.join('\n')}`);}
}
// v0.2.1: CG selections belong to per-message/per-swipe metadata, not mes.
const META_KEY = 'st_cg_manager';
const TAG_RE = MEDIA_TAG;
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
    return meta.images.filter(x=>x && mediaType(x.type)!=='BGM' && mediaType(x.type) && validCategory(x.category) && /^[a-zA-Z0-9]{6}$/.test(String(x.id??''))).map(x=>typedCategory(x.type,{category:normalize(x.category),id:String(x.id)}));
}
function explicitTag(raw,categories,type='CG'){
    const q=normalize(raw);
    // A known six-letter category is a category, not a 六位图片 ID.
    if(matchCategory(categories,q,type))return null;
    if(isSticker(type)){
        const link=q.match(/^(?:(.+?)\s+)?(https:\/\/\S+|[a-zA-Z0-9]{6}\.(?:gif|jpg))$/i);
        if(link){
            const id=parseId(link[2],type);
            const category=link[1]??(type==='JG'?'表情包':'动图');
            return id&&validCategory(category)?{category,id}:null;
        }
    }
    const suffix=q.match(/^(.*?)([a-zA-Z0-9]{6})$/u);
    if(!suffix)return null;
    const prefix=normalize(suffix[1]),id=parseId(suffix[2],type);
    if(!id)return null;
    if(prefix){
        if(/[a-zA-Z0-9]$/.test(suffix[1]) || !validCategory(prefix))return null;
        return {category:prefix,id};
    }
    // Bare IDs are unambiguous if in the library or if they contain digits.
    if(type!=='CG'||categories.some(c=>mediaType(c.type)===type&&c.ids.includes(id))||/\d/.test(id))return {category:({CG:'插图','图片':'照片',JG:'表情包',GF:'动图'})[type],id};
    return null;
}
function categoryKey(categories,raw,type='CG'){return mediaKey(type,matchCategory(categories,raw,type)?.name??normalize(raw));}
export function reconcileCG(text,categories,{previous=[],recent=[],rng=Math.random}={}){
    const queues=new Map(),used=new Set(recent),images=[];
    const old=Array.isArray(previous)?previous:[];
    for(const item of old){
        if(!item || mediaType(item.type)==='BGM' || !mediaType(item.type) || !validCategory(item.category) || !/^[a-zA-Z0-9]{6}$/.test(String(item.id??'')))continue;
        const key=categoryKey(categories,item.category,mediaType(item.type));
        const queue=queues.get(key)??[];queue.push(item.id);queues.set(key,queue);
    }
    let cursor=0,body='',display='',migrated=0,selected=0;
    for(const m of String(text??'').matchAll(TAG_RE)){
        const type=mediaType(m[1]),raw=normalize(m[2]),category=matchCategory(categories,raw,type),legacy=explicitTag(raw,categories,type);
        let label=legacy?.category??raw;
        let id=legacy?.id??null;
        const key=categoryKey(categories,label,type),queue=queues.get(key);
        const previousId=queue?.shift();
        if(!id && previousId)id=previousId; // Preserve saved CGs even after library edits.
        if(!id && category?.ids.length){
            let pool=category.ids.filter(x=>!used.has(mediaIdKey(type,x)));if(!pool.length)pool=category.ids;
            id=pool[Math.min(pool.length-1,Math.max(0,Math.floor(rng()*pool.length)))];
            selected++;
        }
        let clean=m[0],shown=m[0];
        if(id && parseId(id,type) && validCategory(label)){
            if(legacy){clean=`<${type} ${label}>`;migrated++;}
            shown=`<${type} ${label} ${id}>`;
            images.push(typedCategory(type,{category:label,id}));used.add(mediaIdKey(type,id));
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
        const current=meta.length?meta.map(x=>mediaIdKey(x.type,x.id)):[...String(m.mes??'').matchAll(TAG_RE)].map(x=>{const type=mediaType(x[1]),id=explicitTag(x[2],categories,type)?.id;return id?mediaIdKey(type,id):null;}).filter(Boolean);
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

// Return exact, validated selections and their offsets in display_text. Compare
// body and display structure without choosing any additional images.
export function managedImageSlots(message){
    if(!message||message.is_user||message.is_system||typeof message.mes!=='string'||!ownsDisplay(message.extra))return [];
    const images=metaImages(message),rawMeta=message.extra[META_KEY];
    if(!images.length||images.length!==rawMeta.images?.length)return [];
    const body=message.mes,display=message.extra.display_text;
    const a=[...body.matchAll(TAG_RE)],b=[...display.matchAll(TAG_RE)];
    if(a.length!==b.length)return [];
    let ai=0,bi=0,slot=0;const out=[];
    for(let i=0;i<a.length;i++){
        const x=a[i],y=b[i];
        if(body.slice(ai,x.index)!==display.slice(bi,y.index))return [];
        const entry=images[slot],type=mediaType(x[1]);
        if(entry&&type===mediaType(entry.type)&&normalize(x[2])===entry.category&&y[0]===`<${type} ${entry.category} ${entry.id}>`){
            out.push({slot,entry,url:mediaUrl(type,entry.id),start:y.index,end:y.index+y[0].length});slot++;
        }else if(x[0]!==y[0])return [];
        ai=x.index+x[0].length;bi=y.index+y[0].length;
    }
    if(slot!==images.length||body.slice(ai)!==display.slice(bi))return [];
    return out;
}
function alternativePool(entry,categories){
    const type=mediaType(entry.type),category=matchCategory(categories,entry.category,type);
    return [...new Set((category?.ids??[]).map(id=>parseId(id,type)).filter(id=>id&&id!==entry.id))];
}
// Prefer avoiding recent images AND other selections in the same message, but
// always exclude the current image even if the preferred pool is exhausted.
export function planImageReroll(message,categories,slot,expectedUrl,{recent=[],rng=Math.random}={}){
    const slots=managedImageSlots(message),target=slots[slot];
    if(!Number.isInteger(slot)||!target||target.url!==expectedUrl)return null;
    const {entry,start,end}=target,type=mediaType(entry.type),alternatives=alternativePool(entry,categories);
    if(!alternatives.length)return null;
    const used=new Set(slots.filter(x=>x.slot!==slot).map(x=>x.url));
    const history=new Set(recent);
    const unused=alternatives.filter(id=>!used.has(mediaUrl(type,id)));
    const preferred=unused.filter(id=>!history.has(mediaIdKey(type,id)));
    const pool=preferred.length?preferred:unused.length?unused:alternatives.filter(id=>!history.has(mediaIdKey(type,id)));
    const finalPool=pool.length?pool:alternatives;
    const id=finalPool[Math.min(finalPool.length-1,Math.max(0,Math.floor(rng()*finalPool.length)))];
    if(!id)return null;
    const images=slots.map(x=>x.slot===slot?typedCategory(type,{category:entry.category,id}):x.entry);
    const oldDisplay=message.extra.display_text;
    const display=oldDisplay.slice(0,start)+`<${type} ${entry.category} ${id}>`+oldDisplay.slice(end);
    return {slot,oldUrl:target.url,newUrl:mediaUrl(type,id),display,meta:{version:2,swipe:activeSwipe(message),images,displayHash:fingerprint(display)}};
}
// Match visible images to message metadata by exact URL. When duplicates are
// present, only allow ordinal matching if counts and visible order agree and
// the duplicated URL belongs to the same category/type. Never guess a partial
// match or a mapping for reordered duplicate URLs from a custom frontend.
export function matchRenderedImageSlots(slots,urls){
    const saved=new Map(),visible=new Map(),result=new Map();
    for(const slot of slots){if(!slot.url)continue;const group=saved.get(slot.url)??[];group.push(slot);saved.set(slot.url,group);}
    for(let i=0;i<urls.length;i++){const url=urls[i];if(!saved.has(url))continue;const group=visible.get(url)??[];group.push(i);visible.set(url,group);}
    const shown=urls.filter(u=>saved.has(u));
    const ordered=shown.length===slots.length&&shown.every((u,i)=>u===slots[i].url);
    for(const [url,group] of saved){
        const indices=visible.get(url)??[];
        if(indices.length!==group.length)continue;
        if(group.length>1&&(!ordered||group.some(x=>mediaType(x.entry.type)!==mediaType(group[0].entry.type)||x.entry.category!==group[0].entry.category)))continue;
        for(let i=0;i<indices.length;i++)result.set(indices[i],group[i]);
    }
    return result;
}
// Only the exact native rendered IMG is changed. No messageFormatting,
// updateMessageBlock, chat reload or iframe access is used by this feature.
const rerollButtons=new WeakMap(),rerollBusy=new WeakSet(),rerollPending=new Set();
let rerollObserver=null,rerollRoot=null,rerollFrame=0,rerollGenerating=false;
function canReroll(){const s=settings();return s.enabled&&s.reroll&&!rerollGenerating;}
function imgUrl(img){
    if(img.closest('picture')||img.getAttribute('srcset'))return null;
    const src=img.getAttribute('src');
    return canonicalMediaUrl(src);
}
// One fallback per display. Old Catbox regex output and fallback URLs refer
// to the same logical slot. Do not restart the loop on our own DOM changes.
const routes=new WeakMap();
export function routeImage(img,url){
    if(!url || canonicalMediaUrl(url)!==url)return;
    const fallback=url.endsWith('.png') || Boolean(globalThis.SillyTavern?.getContext && settings().stickerFallback);
    const previous=routes.get(img);
    const legacy=LEGACY_HOST+url.slice(HOST.length);
    const current=img.getAttribute('src');
    if(previous?.url===url && previous.fallback===fallback && (current===url || (fallback && previous.failed && current===legacy)))return;
    if(previous)img.removeEventListener('error',previous.fail);
    const parentLink=img.closest?.('a');
    const anchor=parentLink?.querySelectorAll('img').length===1?parentLink:null;
    const state={url,failed:false,fallback};
    state.fail=()=>{
        if(!fallback || routes.get(img)!==state || img.getAttribute('src')!==url || state.failed)return;
        state.failed=true;
        img.referrerPolicy='no-referrer';
        if(anchor?.getAttribute('href')===url)anchor.setAttribute('href',legacy);
        img.src=legacy;
    };
    routes.set(img,state);
    if(anchor){
        const target=canonicalMediaUrl(anchor.getAttribute('href'));
        if(target && (target===url || target===previous?.url))anchor.setAttribute('href',url);
    }
    if(fallback)img.addEventListener('error',state.fail);
    if(current!==url)img.src=url;
    else if(img.complete && !img.naturalWidth)state.fail();
}
function imageBindings(mes,message){
    const text=mes.querySelector('.mes_text');if(!text||text.querySelector('.edit_textarea,#curEditTextarea'))return [];
    const images=[...text.querySelectorAll('img')],slots=managedImageSlots(message);
    return [...matchRenderedImageSlots(slots,images.map(imgUrl))].map(([i,slot])=>({img:images[i],slot}));
}
function rerollMessage(mes){
    if(!mes?.isConnected||!rerollRoot?.contains(mes))return;
    const c=ctx(),i=Number(mes.getAttribute('mesid')),m=c.chat[i],p=activeProfile(),ch=selected();
    const existing=[...mes.querySelectorAll('.stcg-reroll-button')];
    const keep=new Set();
    if(p&&ch&&m&&Number.isInteger(i)&&i>=0){
        for(const {img,slot} of imageBindings(mes,m)){
            routeImage(img,slot.url);
            if(!canReroll()||!alternativePool(slot.entry,p.categories).length)continue;
            const anchor=img.closest('a');if(anchor&&anchor.querySelectorAll('img').length!==1)continue;
            const after=anchor??img;
            let btn=after.nextElementSibling;
            if(!btn?.classList.contains('stcg-reroll-button')||rerollButtons.get(btn)?.img!==img){
                btn=document.createElement('button');btn.type='button';btn.className='stcg-reroll-button';btn.textContent='↻ 换图';
                btn.addEventListener('click',handleRerollClick);after.insertAdjacentElement('afterend',btn);
            }
            btn.title='在同一图库分类中随机换一张';btn.setAttribute('aria-label','随机换图：'+slot.entry.category);
            btn.disabled=rerollBusy.has(m);rerollButtons.set(btn,{img,slot:slot.slot,url:slot.url,message:m,key:ch.key});keep.add(btn);
        }
    }
    for(const btn of existing)if(!keep.has(btn))btn.remove();
}
function queueReroll(mes){
    if(mes)rerollPending.add(mes);
    if(rerollPending.size&&!rerollFrame)rerollFrame=requestAnimationFrame(()=>{
        rerollFrame=0;const batch=[...rerollPending];rerollPending.clear();for(const el of batch)rerollMessage(el);
    });
}
function refreshRerollControls(){
    if(typeof document==='undefined')return;
    const root=document.querySelector('#chat'),enabled=settings().enabled;
    if(!enabled||!root){rerollObserver?.disconnect();rerollRoot=null;rerollPending.clear();if(rerollFrame){cancelAnimationFrame(rerollFrame);rerollFrame=0;}document.querySelectorAll('#chat .stcg-reroll-button').forEach(b=>b.remove());return;}
    if(root!==rerollRoot){
        rerollObserver?.disconnect();rerollRoot=root;
        rerollObserver=new MutationObserver(records=>{
            for(const rec of records){
                const node=rec.target.nodeType===1?rec.target:rec.target.parentElement;
                if(node?.closest('.stcg-reroll-button'))continue;
                const mes=node?.closest('.mes[mesid]');if(mes)queueReroll(mes);
                for(const added of rec.addedNodes){if(added.nodeType!==1||added.classList.contains('stcg-reroll-button'))continue;if(added.matches('.mes[mesid]'))queueReroll(added);for(const child of added.querySelectorAll('.mes[mesid]'))queueReroll(child);}
            }
        });
        rerollObserver.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['src','srcset']});
    }
    for(const mes of root.querySelectorAll('.mes[mesid]'))queueReroll(mes);
}
async function handleRerollClick(event){
    event.preventDefault();event.stopPropagation();
    const btn=event.currentTarget,record=rerollButtons.get(btn),mes=btn.closest('.mes[mesid]');
    if(!record||!mes||!canReroll())return;
    const c=ctx(),i=Number(mes.getAttribute('mesid')),m=c.chat[i],ch=selected(),p=activeProfile();
    if(!m||m!==record.message||ch?.key!==record.key||!p||rerollBusy.has(m)||editorIsOpen(i)||typeof c.saveChat!=='function')return;
    const binding=imageBindings(mes,m).find(x=>x.img===record.img&&x.slot.slot===record.slot&&x.slot.url===record.url);
    if(!binding){queueReroll(mes);return;}
    const plan=planImageReroll(m,p.categories,record.slot,record.url,{recent:recentCGIds(c.chat.slice(0,i),settings().recent,p.categories)});
    if(!plan){queueReroll(mes);return;}
    const oldMeta=m.extra[META_KEY],oldDisplay=m.extra.display_text,swipe=activeSwipe(m);
    rerollBusy.add(m);btn.disabled=true;
    m.extra[META_KEY]=plan.meta;m.extra.display_text=plan.display;syncActiveSwipe(m);
    routeImage(record.img,plan.newUrl);
    try{await c.saveChat();}
    catch(e){
        // Roll back only this exact selection if no other operation replaced it.
        if(activeSwipe(m)===swipe&&m.extra?.[META_KEY]===plan.meta&&m.extra.display_text===plan.display){
            m.extra[META_KEY]=oldMeta;m.extra.display_text=oldDisplay;syncActiveSwipe(m);
            if(record.img.isConnected&&imgUrl(record.img)===plan.newUrl)routeImage(record.img,plan.oldUrl);
        }
        console.error('[ST CG Manager] reroll save failed',e);toast('换图保存失败，请重试','error');
    }finally{rerollBusy.delete(m);queueReroll(mes);}
}

function messageNode(index){
    if(typeof document==='undefined'||!Number.isInteger(index)||index<0)return null;
    return document.querySelector(`#chat .mes[mesid="${index}"]`);
}
function editorIsOpen(index){return Boolean(messageNode(index)?.querySelector('.edit_textarea, #curEditTextarea'));}
// A renderer such as TavernHelper can replace the native HTML code block with
// an iframe. Never destroy a rendered frontend just to restore media tags.
function frontendIsRendered(index){
    return Boolean(messageNode(index)?.querySelector('.mes_text iframe, .mes_text [data-iframe-id], .mes_text [data-iframe-name]'));
}
export function renderManaged(index){
    const c=ctx(),m=c.chat[index];
    if(!m||!ownsDisplay(m.extra)||editorIsOpen(index)||frontendIsRendered(index))return false;
    // Only call from the synchronous native-render phase of ST events, before
    // downstream renderers take ownership of the DOM. No timeout/retry redraws.
    try{c.updateMessageBlock(index,m);return true;}catch(e){console.debug('[ST CG Manager] render deferred',e);return false;}
}
function resolveMessage(index){
    const s=settings(),p=activeProfile(),c=ctx();
    if(!s.enabled||!p||index===null||index===undefined||index===''||!Number.isInteger(Number(index)))return {changed:false,count:0,conflict:false};
    const i=Number(index),m=c.chat[i];
    return applyCGMetadata(m,p.categories,{recent:recentCGIds(c.chat.slice(0,i),s.recent,p.categories)});
}
async function onReceived(index,type){
    const result=resolveMessage(index);
    if(result.conflict)console.warn('[ST CG Manager] skipped message with another extension display_text');
    if(result.changed&&type==='first_message')await ctx().saveChat();
}
function onEdited(index){resolveMessage(index);}
// ST 1.18.0 renders mes (not extra.display_text) on both edit-save and
// edit-cancel, then emits MESSAGE_UPDATED. Run FIRST in that very event:
// restore the native display once, so downstream HTML/iframe renderers see it.
// No late DOM writes, observers or repeated redraws.
export async function onUpdated(index){
    if(index===null||index===undefined||index==='')return;
    const i=Number(index);
    if(!Number.isInteger(i)||i<0||!settings().enabled||!activeProfile()||editorIsOpen(i))return;
    const result=resolveMessage(i);
    if(!result.conflict)renderManaged(i);
    if(result.changed)await ctx().saveChat();
}
export function onCharacterRendered(index){
    if(index===null||index===undefined||index==='')return;
    const i=Number(index);
    if(!Number.isInteger(i)||i<0||!settings().enabled||!activeProfile()||editorIsOpen(i))return;
    const result=resolveMessage(i);
    if(!result.conflict)renderManaged(i);
}
function onSwiped(index){
    if(!settings().enabled||!activeProfile()||index===null||index===undefined||index==='')return;
    const c=ctx(),i=Number(index),m=c.chat[i];
    if(!m||typeof m.mes!=='string'||m.mes==='...')return;
    const result=resolveMessage(i);
    if(!result.conflict&&result.changed)renderManaged(i);
}
async function restoreManaged({render=true}={}){
    if(!settings().enabled||!activeProfile())return;
    const c=ctx();let changed=false;
    for(let i=0;i<c.chat.length;i++){
        const m=c.chat[i];if(!m?.extra?.[META_KEY])continue;
        const r=resolveMessage(i);changed||=r.changed;
        // Native chat loading already honors display_text. Never redraw a
        // previously correct message, especially one with an HTML frontend.
        if(render&&r.changed&&!r.conflict)renderManaged(i);
    }
    if(changed)await c.saveChat();
}
async function repairChat(){
    if(!settings().enabled||!activeProfile())throw new Error('请先启用插件并选择已有图库的角色');
    if(!confirm('请先结束生成和消息编辑。将当前聊天中的 CG、图片、JG、GF 标签迁移到消息元数据，并补全未解析的分类？已有图片保留原 ID。'))return;
    const c=ctx();let count=0,changed=false,conflicts=0;
    for(let i=0;i<c.chat.length;i++){
        const r=resolveMessage(i);count+=r.count;changed||=r.changed;conflicts+=Number(r.conflict);
    }
    if(changed)await c.saveChat();
    // Use the real chat reload lifecycle instead of overwriting active frontends.
    // Explicit repair can also restore the view when metadata was already correct.
    if(typeof c.reloadCurrentChat==='function')await c.reloadCurrentChat();
    else if(c.eventTypes?.MESSAGE_UPDATED){for(let i=0;i<c.chat.length;i++){if(ownsDisplay(c.chat[i]?.extra))await c.eventSource.emit(c.eventTypes.MESSAGE_UPDATED,i);}}
    status(`处理 ${count} 个媒体标签${changed?'，聊天已保存':'，无新改动'}${conflicts?'；跳过 '+conflicts+' 条存在其他显示覆盖的消息':''}`);
}
// ST EventEmitter.makeFirst is available in 1.18.0 and ensures the native HTML
// is ready before third-party listeners replace HTML code blocks with iframes.
export function registerMediaRenderEvents(c,e){
    const first=(event,listener)=>{if(!event)return;if(typeof c.eventSource.makeFirst==='function')c.eventSource.makeFirst(event,listener);else c.eventSource.on(event,listener);};
    first(e.MESSAGE_RECEIVED,onReceived);
    first(e.MESSAGE_EDITED,onEdited);
    first(e.MESSAGE_UPDATED,onUpdated);
    first(e.MESSAGE_SWIPED,onSwiped);
    first(e.CHARACTER_MESSAGE_RENDERED,onCharacterRendered);
    first(e.CHAT_CHANGED,async()=>{hydrateCurrentCard();refreshUI();refreshPrompt();await restoreManaged();});
}
globalThis.stCgManagerPreparePromptV1=async function(chat,contextSize,abort,type){const s=settings();refreshPrompt(type);if(!s.enabled||!s.strip||!activeProfile())return;for(let i=0;i<chat.length;i++){const m=chat[i];if(!m||m.is_user||m.is_system||typeof m.mes!=='string')continue;const text=stripCG(m.mes);if(text!==m.mes)chat[i]={...m,mes:text};}};
function init(){
    if(initialized)return;initialized=true;
    const c=ctx(),e=c.eventTypes??c.event_types;
    hydrateCurrentCard();createPanel();
    registerMediaRenderEvents(c,e);
    if(e.CHARACTER_EDITED)c.eventSource.on(e.CHARACTER_EDITED,()=>{hydrateCurrentCard();refreshUI();refreshPrompt();});
    c.eventSource.on(e.GENERATION_STARTED,(type)=>{rerollGenerating=true;refreshPrompt(type);refreshRerollControls();});
    for(const event of [e.GENERATION_ENDED,e.GENERATION_STOPPED])if(event)c.eventSource.on(event,()=>{rerollGenerating=false;refreshRerollControls();});
    if(e.CHAT_CHANGED)c.eventSource.on(e.CHAT_CHANGED,()=>{rerollGenerating=false;refreshRerollControls();});
    for(const event of [e.CHARACTER_MESSAGE_RENDERED,e.MESSAGE_UPDATED,e.MESSAGE_SWIPED,e.MORE_MESSAGES_LOADED])if(event)c.eventSource.on(event,()=>refreshRerollControls());
    refreshRerollControls();
    refreshPrompt();restoreManaged({render:false}).catch(e=>console.error('[ST CG Manager] restore failed',e));
    console.log('[ST CG Manager] v0.6.1 ready');
}
function boot(){const c=ctx();const e=c.eventTypes??c.event_types;if(e.APP_READY)c.eventSource.on(e.APP_READY,init);else if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();}
if(globalThis.SillyTavern?.getContext)boot();else if(typeof globalThis.addEventListener==='function')globalThis.addEventListener('load',boot,{once:true});
