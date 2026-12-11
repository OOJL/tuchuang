export const VERSION = 1;
export const HOST = 'https://files.catbox.moe/';
export const CG = /<CG\s+([^<>\r\n]+)>/gi;
const ID = /^[a-zA-Z0-9]{6}$/;
export function normalize(s) { return String(s ?? '').normalize('NFKC').trim().replace(/\s+/g, ' '); }
export function validCategory(s) {
    s = normalize(s);
    return s.length > 0 && s.length <= 100 && !/[<>\r\n{}\x00-\x1f\x7f]/.test(s);
}
export function parseId(value) {
    const s = String(value ?? '').trim();
    if (/^https?:\/\//i.test(s)) {
        try {
            const u = new URL(s);
            if (u.protocol !== 'https:' || u.hostname !== 'files.catbox.moe' || u.port || u.username || u.password || u.search || u.hash) return null;
            return u.pathname.match(/^\/([a-zA-Z0-9]{6})\.png$/i)?.[1] ?? null;
        } catch { return null; }
    }
    if (ID.test(s)) return s;
    return s.match(/^([a-zA-Z0-9]{6})\.png$/i)?.[1] ?? null;
}
function legacyId(token) {
    const s = token.trim();
    if (!s) return null;
    const direct = parseId(s);
    if (direct) return {id:direct, alias:''};
    const m = s.match(/^(.+?)([a-zA-Z0-9]{6})$/u);
    if (!m || !validCategory(m[1]) || /[\/:\\.]/.test(m[1])) return null;
    return {id:m[2],alias:normalize(m[1])};
}
export function mergeCategories(left, right) {
    const map = new Map();
    for (const c of [...left,...right]) {
        const name = normalize(c.name);
        if (!validCategory(name)) continue;
        const item = map.get(name) ?? {name,ids:[],aliases:[]};
        item.ids = [...new Set([...item.ids,...(Array.isArray(c.ids)?c.ids.map(parseId).filter(Boolean):[])])];
        item.aliases = [...new Set([...item.aliases,...(Array.isArray(c.aliases)?c.aliases.map(normalize).filter(x=>validCategory(x)&&x!==name):[])])];
        map.set(name,item);
    }
    return [...map.values()];
}
export function parseLegacy(text) {
    const categories = [], warnings = [];
    for (const [i,raw] of String(text).split(/\r?\n/).entries()) {
        const line = raw.trim();
        if (!line) continue;
        const at = line.search(/[:：]/);
        if (at < 1) { warnings.push(`第 ${i+1} 行：缺少分类冒号`); continue; }
        const name = normalize(line.slice(0,at));
        if (!validCategory(name)) { warnings.push(`第 ${i+1} 行：分类名无效`); continue; }
        const body = line.slice(at+1);
        const macros = [...body.matchAll(/\{\{\s*(?:random|pick|roll)\s*::([\s\S]*?)\}\}/gi)];
        const tokens = macros.length ? macros.flatMap(m=>m[1].split('::')) : body.split(/[\s,，、;；]+/);
        const item={name,ids:[],aliases:[]};
        for (const token of tokens) {
            if (!token.trim()) continue;
            const entry=legacyId(token);
            if (!entry) { warnings.push(`第 ${i+1} 行：跳过无法识别的 PNG ID：${token.trim().slice(0,100)}`); continue; }
            item.ids.push(entry.id);
            if (entry.alias && entry.alias!==name) item.aliases.push(entry.alias);
        }
        if (item.ids.length) categories.push(item);
        else warnings.push(`第 ${i+1} 行：没有有效图片`);
    }
    return {categories:mergeCategories([],categories),warnings};
}
export function parseLinks(text) {
    const ids=[],invalid=[];
    for (const t of String(text).split(/[\s,，、;；]+/).filter(Boolean)) {
        const id=parseId(t); if (id) ids.push(id); else invalid.push(t);
    }
    return {ids:[...new Set(ids)],invalid};
}
export function matchCategory(categories, raw) {
    const q=normalize(raw);
    const exact=categories.find(c=>c.name===q);
    if(exact) return exact;
    const alias=categories.filter(c=>c.aliases.includes(q));
    return alias.length===1?alias[0]:null;
}
export function promptFor(categories) {
    const names=categories.filter(c=>c.ids.length).map(c=>c.name);
    if(!names.length) return '';
    return '插图规则：在剧情合适的位置输出 <CG 分类名称>。仅使用下列分类名称，不添加图片ID、URL或其他字符；同一段落按需插图。\n可用分类：'+names.join('、');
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
export function stripCG(text){return String(text).replace(CG,'');}
export function cleanProfile(value) {
    if(!value || !Array.isArray(value.categories)) throw new Error('无效的图库：缺少 categories 数组');
    return {categories:mergeCategories([],value.categories.filter(c=>c&&typeof c==='object'))};
}
