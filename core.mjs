import {audioId, audioUrl, audioList, parseMusic, bgmPrompt} from './bgm.mjs';
export const VERSION = 1;
export const HOST = 'https://img.aibo.fyi/';
export const LEGACY_HOST = 'https://files.catbox.moe/';
export function canonicalMediaUrl(src) {
    if(typeof src!=='string') return null;
    const base=[HOST,LEGACY_HOST].find(h=>src.startsWith(h));
    const key=base && src.slice(base.length);
    return key && /^[A-Za-z0-9]{6}\.(png|jpg|gif)$/.test(key) ? HOST+key : null;
}
export const CG = /<CG\s+([^<>\r\n]+)>/gi;
export const MEDIA_TYPES = Object.freeze(['CG','图片','JG','GF','BGM']);
export const MEDIA_TAG = /<(CG|图片|JG|GF)[ \t]*([^<>\r\n]+)>/gi;
export function mediaType(value) { return value == null ? 'CG' : MEDIA_TYPES.includes(String(value).toUpperCase()) ? String(value).toUpperCase() : null; }
export function mediaExt(type='CG') { return ({CG:'png','图片':'png',JG:'jpg',GF:'gif',BGM:'mp3'})[mediaType(type)] ?? null; }
export function isSticker(type) { return ['JG','GF'].includes(mediaType(type)); }
// Re-uploaded stickers can get new IDs. Replace only explicitly imported pools.
export function replaceStickerIds(categories,incoming,type) {
    if(!isSticker(type) || !incoming.length || incoming.some(c=>c.type!==type || !c.ids.length))
        throw new Error('请选择相同类型的表情包列表');
    const changes=new Map(incoming.map(c=>[c.name,c]));
    const result=categories.map(c=>{
        if(c.type!==type || !changes.has(c.name))return c;
        const next=changes.get(c.name);
        changes.delete(c.name);
        return {...c,ids:[...next.ids],aliases:[...new Set([...c.aliases,...next.aliases])]};
    });
    return result.concat([...changes.values()]);
}
// Only rewrite the captured image URL of a dedicated GF/JG display rule.
// Never evaluate user regexes or replace arbitrary links inside the template.
export function stickerRegexPlan(scripts) {
    const names=[];
    const updated=(Array.isArray(scripts)?scripts:[]).map(rule=>{
        if(!rule?.markdownOnly || rule.promptOnly || typeof rule.replaceString!=='string')return rule;
        const type=String(rule.findRegex).match(/^\/?\^?<(GF|JG)(?=[\s\[\\(>])/i)?.[1];
        if(!type)return rule;
        const replaceString=rule.replaceString.replace(
            /(\b(?:src|href)\s*=\s*["'])https:\/\/files\.catbox\.moe\/(\$\d+\.(gif|jpg))(?=["'])/gi,
            (all,attr,key,ext)=>ext===mediaExt(type)?attr+HOST+key:all);
        if(replaceString===rule.replaceString)return rule;
        names.push(rule.scriptName||type);
        return {...rule,replaceString};
    });
    return {updated,names};
}
export function typedCategory(type, fields) { const t=mediaType(type); return t==='CG'?{...fields}:{...fields,type:t}; }
export function mediaKey(type,name) { return `${mediaType(type)}:${name}`; }
export function mediaIdKey(type,id) { return mediaType(type)==='CG'?id:mediaKey(type,id); }
export function mediaUrl(type,id) { if(mediaType(type)==='BGM')return audioUrl(id); const ext=mediaExt(type); return ext && /^[a-zA-Z0-9]{6}$/.test(String(id)) ? HOST+id+'.'+ext : null; }
const ID = /^[a-zA-Z0-9]{6}$/;
export function normalize(s) { return String(s ?? '').normalize('NFKC').trim().replace(/\s+/g, ' '); }
export function validCategory(s) {
    s = normalize(s);
    return s.length > 0 && s.length <= 100 && !/[<>\r\n{}\x00-\x1f\x7f]/.test(s);
}
export function parseId(value,type='CG') {
    if(mediaType(type)==='BGM')return audioId(value);
    const ext=mediaExt(type); if(!ext)return null;
    const s = String(value ?? '').trim();
    if (/^https?:\/\//i.test(s)) {
        const url=canonicalMediaUrl(s);
        return url?.endsWith('.'+ext) ? url.slice(HOST.length,HOST.length+6) : null;
    }
    if (ID.test(s)) return s;
    return s.match(new RegExp('^([a-zA-Z0-9]{6})\\.'+ext+'$','i'))?.[1] ?? null;
}
function legacyId(token,type) {
    const s = token.trim();
    if (!s) return null;
    const direct = parseId(s,type);
    if (direct) return {id:direct, alias:''};
    const m = s.match(/^(.+?)([a-zA-Z0-9]{6})$/u);
    if (!m || !validCategory(m[1]) || /[\/:\\.]/.test(m[1])) return null;
    return {id:m[2],alias:normalize(m[1])};
}
export function mergeCategories(left, right) {
    const map = new Map();
    for (const c of [...left,...right]) {
        const name = normalize(c?.name),type=mediaType(c?.type);
        if (!validCategory(name)||!type) continue;
        const key=mediaKey(type,name);
        const item = map.get(key) ?? typedCategory(type,{name,ids:[],aliases:[]});
        item.ids = [...new Set([...item.ids,...(Array.isArray(c.ids)?c.ids.map(x=>parseId(x,type)).filter(Boolean):[])])];
        item.aliases = [...new Set([...item.aliases,...(Array.isArray(c.aliases)?c.aliases.map(normalize).filter(x=>validCategory(x)&&x!==name):[])])];
        map.set(key,item);
    }
    return [...map.values()];
}
export function parseLegacy(text,type='CG') {
    type=mediaType(type); if(!type)throw new Error('Unknown media type');
    if(type==='BGM')return parseMusic(text,normalize,validCategory);
    // Accumulate each classification once, including flat exports with one ID
    // per line. This preserves order without repeatedly copying large ID lists.
    const categories = new Map(), warnings = [];
    const append = item => {
        const previous = categories.get(item.name);
        if (!previous) { categories.set(item.name,item); return; }
        for (const id of item.ids) previous.ids.push(id);
        for (const alias of item.aliases) previous.aliases.push(alias);
    };
    for (const [i,raw] of String(text).split(/\r?\n/).entries()) {
        const line = raw.trim();
        if (!line || /^\[[^\]\r\n]+\]$/.test(line)) continue;
        // Batch Manager category_links.txt, including category names with spaces.
        const pair=line.match(/^([^:：]+?)(https?:\/\/.+)$/i);
        if(pair){
            const {ids,invalid}=parseLinks(pair[2],type),name=normalize(pair[1]);
            if(ids.length && validCategory(name))append(typedCategory(type,{name,ids,aliases:[]}));
            if(invalid.length || !ids.length || !validCategory(name))warnings.push('第 ' + (i+1) + ' 行：已跳过无效分类或不符合所选类型的图片地址');
            continue;
        }
        const at = line.search(/[:：]/);
        if (at < 1) {
            // Flat list: category name immediately followed by a six-character
            // Catbox ID (an optional space before the ID is also accepted).
            // A bare ID or URL has no category, so do not invent one.
            const entry=at===-1 ? legacyId(line,type) : null;
            if (entry?.alias) {
                append(typedCategory(type,{name:entry.alias,ids:[entry.id],aliases:[]}));
            } else {
                warnings.push(`第 ${i+1} 行：缺少分类冒号，或无法识别分类名称+六位ID`);
            }
            continue;
        }
        const name = normalize(line.slice(0,at));
        if (!validCategory(name)) { warnings.push(`第 ${i+1} 行：分类名无效`); continue; }
        const body = line.slice(at+1);
        const macros = [...body.matchAll(/\{\{\s*(?:random|pick|roll)\s*::([\s\S]*?)\}\}/gi)];
        const tokens = macros.length ? macros.flatMap(m=>m[1].split('::')) : body.split(/[\s,，、;；]+/);
        const item=typedCategory(type,{name,ids:[],aliases:[]});
        for (const token of tokens) {
            if (!token.trim()) continue;
            const entry=legacyId(token,type);
            if (!entry) { warnings.push(`第 ${i+1} 行：跳过无法识别的媒体 ID：${token.trim().slice(0,100)}`); continue; }
            item.ids.push(entry.id);
            if (entry.alias && entry.alias!==name) item.aliases.push(entry.alias);
        }
        if (item.ids.length) append(item);
        else warnings.push(`第 ${i+1} 行：没有有效图片`);
    }
    return {categories:mergeCategories([], [...categories.values()]),warnings};
}
export function parseLinks(text,type='CG') {
    if(mediaType(type)==='BGM')return audioList(text);
    const ids=[],invalid=[];
    for (const t of String(text).split(/[\s,，、;；]+/).filter(Boolean)) {
        const id=parseId(t,type); if (id) ids.push(id); else invalid.push(t);
    }
    return {ids:[...new Set(ids)],invalid};
}
export function matchCategory(categories, raw,type='CG') {
    type=mediaType(type);
    if(!type)return null;
    categories=categories.filter(c=>mediaType(c.type)===type);
    const q=normalize(raw);
    const exact=categories.find(c=>c.name===q);
    if(exact) return exact;
    const alias=categories.filter(c=>c.aliases.includes(q));
    return alias.length===1?alias[0]:null;
}
export function promptFor(categories) {
    const lines=[];
    for(const type of MEDIA_TYPES){
        if(type==='BGM')continue;
        const names=categories.filter(c=>mediaType(c.type)===type && c.ids.length).map(c=>c.name);
        if(names.length)lines.push(type+' 可用分类：'+names.join('、'));
    }
    const music=bgmPrompt(categories);
    if(!lines.length)return music;
    return '媒体规则：仅使用下列对应类型的分类名称，不输出图片ID、URL或文件名。格式为 <CG 分类名称>（剧情）、<图片 分类名称>（朋友圈照片）、<JG 分类名称>（静态表情包）、<GF 分类名称>（动态表情包）。JG、GF及朋友圈照片用于相应的网络交流场景。'+ '\n'+lines.join('\n')+(music?'\n'+music:'');
}
export function historyIds(messages, limit=20) {
    const ids=[];
    for(let i=messages.length-1;i>=0 && ids.length<limit;i--) {
        for(const m of [...String(messages[i]?.mes??'').matchAll(CG)].reverse()) {
            const id=m[1].match(/([a-zA-Z0-9]{6})\s*$/)?.[1];
            if(id) ids.push(id);
            if(ids.length>=limit) break;
        }
    }
    return ids;
}
export function resolveCG(text,categories,{recent=[],rng=Math.random}={}) {
    const used=new Set(recent),chosen=[],unknown=[];
    const result=String(text).replace(CG,(whole,raw)=>{
        const query=normalize(raw);
        let category=matchCategory(categories,query);
        if(!category) {
            // A legacy tag with an existing six-character suffix is kept intact.
            // A category-only tag must match a category/unique alias exactly.
            const suffix=query.match(/^(.*?)([a-zA-Z0-9]{6})$/);
            if(suffix && (!suffix[1] || /[^a-zA-Z0-9]$/.test(suffix[1]))) {
                return whole;
            }
            unknown.push(query);
            return whole;
        }
        if(!category.ids.length) { unknown.push(query); return whole; }
        let pool=category.ids.filter(id=>!used.has(id));
        if(!pool.length) pool=category.ids;
        const index=Math.min(pool.length-1,Math.max(0,Math.floor(rng()*pool.length)));
        const id=pool[index];
        used.add(id);chosen.push({category:category.name,id});
        return `<CG ${category.name} ${id}>`;
    });
    return {text:result,chosen,unknown};
}
export function stripCG(text){return String(text).replace(MEDIA_TAG,'');}
export function cleanProfile(value) {
    if(!value || !Array.isArray(value.categories)) throw new Error('无效的图库：缺少 categories 数组');
    return {categories:mergeCategories([],value.categories.filter(c=>c&&typeof c==='object'))};
}

// Batch operations are scoped to an exact source media type in one profile.
// Bare Catbox IDs are preserved: moving corrects their lookup type, not the file.
export function planCategoryBatch(categories, sourceType, names, targetType = null) {
    const source = mediaType(sourceType);
    const target = targetType === null ? null : mediaType(targetType);
    if (!source || (targetType !== null && !target)) throw new Error('媒体类型无效');
    if(target!==null && ((source==='BGM')!==(target==='BGM')))throw new Error('音乐与图片不能互转');
    if (target === source) throw new Error('目标类型不能与原类型相同');
    if (!Array.isArray(categories) || !Array.isArray(names) || !names.length) throw new Error('请至少勾选一个分类');
    if (names.some(name => typeof name !== 'string')) throw new Error('分类名称无效');
    const wanted = new Set(names);
    const chosen = categories.filter(c => mediaType(c.type) === source && wanted.has(c.name));
    if (chosen.length !== wanted.size) throw new Error('部分分类已经改变，请重新勾选');
    const kept = categories.filter(c => !(mediaType(c.type) === source && wanted.has(c.name)));
    const conflicts = target === null ? [] : chosen.filter(c => kept.some(k => mediaType(k.type) === target && k.name === c.name)).map(c => c.name);
    const moved = target === null ? [] : chosen.map(c => typedCategory(target, {name:c.name, ids:[...c.ids], aliases:[...c.aliases]}));
    return {
        categories: target === null ? kept : mergeCategories(kept, moved),
        count: chosen.length,
        imageCount: chosen.reduce((n,c)=>n+c.ids.length,0),
        conflicts,
        names: chosen.map(c=>c.name),
    };
}

// Global and character-specific pools stay separate on disk. An exact local
// name/type takes precedence for generation, rather than mixing character art.
export const GLOBAL_GALLERY_KEY = 'global:shared';
export function effectiveCategories(local=[],shared=[],useShared=true) {
    if(!useShared||!shared.length)return local;
    const keys=new Set(local.map(c=>mediaKey(c.type,c.name)));
    return [...local,...shared.filter(c=>!keys.has(mediaKey(c.type,c.name)))];
}

// Pure transfer plan: validate before changing either gallery. Copy retains source identity.
export function planGalleryTransfer(source,target,type,names,{copy=false}={}) {
    const removed=planCategoryBatch(source,type,names);
    const wanted=new Set(removed.names);
    const chosen=source.filter(c=>mediaType(c.type)===mediaType(type)&&wanted.has(c.name));
    const conflicts=chosen.filter(c=>target.some(t=>mediaType(t.type)===mediaType(c.type)&&t.name===c.name)).map(c=>c.name);
    const remaining=copy?source:removed.categories;
    return {...removed,categories:remaining,source:remaining,target:mergeCategories(target,chosen),conflicts};
}

export function renameGalleryCategory(categories,type,oldName,newName,{keepAlias=true}={}) {
    type=mediaType(type);newName=normalize(newName);
    if(!type||!validCategory(newName))throw new Error('分类名称无效');
    const old=categories.find(c=>mediaType(c.type)===type&&c.name===oldName);
    if(!old)throw new Error('请先选择分类');
    if(newName!==oldName&&categories.some(c=>mediaType(c.type)===type&&c.name===newName))throw new Error('同名分类已存在，请先选择其他名称');
    if(newName===oldName)return categories;
    return categories.map(c=>c===old?typedCategory(type,{name:newName,ids:[...old.ids],aliases:[...new Set([...old.aliases,...(keepAlias?[oldName]:[])].filter(a=>a!==newName))]}):c);
}
