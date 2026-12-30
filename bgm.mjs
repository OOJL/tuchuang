// Keep audio origins distinct. Bare six-character filenames belong to Catbox.
const CATBOX = 'https://files.catbox.moe/';
const AIBO = 'https://img.aibo.fyi/';
export function audioId(value) {
    const token=String(value??'').trim();
    if(token.startsWith(AIBO)) {
        const key=token.slice(AIBO.length);
        return /^[a-z0-9_-][a-z0-9_.-]{0,127}\.mp3$/i.test(key) ? token : null;
    }
    if(token.startsWith(CATBOX)&&!token.toLowerCase().endsWith('.mp3'))return null;
    const key=token.startsWith(CATBOX)?token.slice(CATBOX.length):token;
    const m=key.match(/^([a-z0-9]{6})(?:\.mp3)?$/i);
    return m ? m[1]+'.mp3' : null;
}
export function audioUrl(value) {
    const id=audioId(value);
    return id && (id.startsWith(AIBO)?id:CATBOX+id);
}
export function bgmLabel(name) {
    return name.replace(/^抚慰\((纯音乐|人声)\)$/,'抚慰（$1）');
}
export function bgmPrompt(categories) {
    const names=categories.filter(c=>c.type==='BGM' && c.ids.length).map(c=>bgmLabel(c.name));
    if(!names.length)return '';
    return 'BGM：按场景选择下列一个完整分类名，写入状态栏 <BGM>分类名</BGM>，不要输出文件名、链接或随机宏。\n可用分类：'+names.join('、');
}
export function audioList(text) {
    const ids=new Set(), invalid=[];
    const expanded=String(text).replace(/\{\{\s*(?:(?:random|pick)\s*::)?([^{}]+)\}\}/gi,(_,body)=>' '+body.split('::').join(' ')+' ');
    for(const token of expanded.split(/[\s,，、;；|]+/).filter(Boolean)){
        const id=audioId(token);
        if(id)ids.add(id);else invalid.push(token);
    }
    return {ids:[...ids],invalid};
}
export function parseMusic(text,normalize,validCategory) {
    const rows=String(text).split(/\r?\n/);
    const groups=new Map(),warnings=[];
    const vocalHeader=/^(?:下面的是具有歌词的歌唱|人声歌曲|具有歌词的歌唱|歌曲|人声)\s*[:：]?$/;
    const heading=line=>line.trim().replace(/^[【\[]|[】\]]$/g,'');
    const splitComfort=rows.some(row=>vocalHeader.test(heading(row)));
    let vocal=false;
    for(const [i,row] of rows.entries()) {
        const line=row.trim(), title=heading(row);
        if(!line||/^<\/?Background Music>$/i.test(line)||line.startsWith('#'))continue;
        if(vocalHeader.test(title)){vocal=true;continue;}
        if(/^纯音乐[:：]?$/.test(title)){vocal=false;continue;}
        const warn=msg=>warnings.push('第 '+(i+1)+' 行：'+msg);
        // Accept "分类:列表", "分类 URL", tab-separated columns, and 分类abc123.mp3.
        let pair=line.match(/^([^:：]+?)\s*[:：]\s*(.+)$/);
        if(!pair||/https?$/i.test(pair[1])||/\{\{/.test(pair[1]))
            pair=line.match(/^(.+?)\s+((?:https?:\/\/|\{\{|[a-z0-9]{6}(?:\.mp3)?(?:[\s,，、;；]|$)).*)$/i);
        if(!pair&&!audioId(line)&&!/[.:：]/.test(line.replace(/\.mp3$/i,'')))
            pair=line.match(/^(.+?)([a-z0-9]{6}(?:\.mp3)?)$/i);
        if(!pair||/^https?$/i.test(pair[1])||/^https?:\/\//i.test(line)){warn('请填写分类和 MP3 文件名或直链');continue;}
        let name=normalize(pair[1]);
        if(name==='抚慰'&&splitComfort)name=vocal?'抚慰(人声)':'抚慰(纯音乐)';
        if(!validCategory(name)||/https?:|\.mp3$/i.test(name)){warn('分类名无效');continue;}
        const {ids,invalid}=audioList(pair[2]);
        if(invalid.length)warn('跳过 '+invalid.length+' 个无效音乐地址或文件名');
        if(!ids.length){if(!invalid.length)warn('分类内没有曲目');continue;}
        if(!groups.has(name))groups.set(name,new Set());
        for(const id of ids)groups.get(name).add(id);
    }
    return {categories:Array.from(groups,([name,ids])=>({name,type:'BGM',ids:[...ids],aliases:[]})),warnings};
}

// Replace only named pools. Retain aliases and unrelated media.
export function replaceMusic(categories,incoming) {
    const changes=new Map(incoming.filter(c=>c.type==='BGM'&&c.ids.length).map(c=>[c.name,c]));
    const result=categories.map(c=>{
        if(c.type!=='BGM'||!changes.has(c.name))return c;
        const next=changes.get(c.name);
        changes.delete(c.name);
        return {...c,ids:[...next.ids]};
    });
    return result.concat([...changes.values()]);
}
