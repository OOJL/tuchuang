import test from 'node:test';
import assert from 'node:assert/strict';
import {parseLegacy,parseLinks,mediaUrl,mergeCategories,matchCategory,promptFor,stripCG,planCategoryBatch,planGalleryTransfer,renameGalleryCategory,effectiveCategories,cleanProfile} from '../core.mjs';
import {audioId,replaceMusic} from '../bgm.mjs';
import {packGallery,readGallery,hydrateGallery,persistGallery,gallerySignature} from '../card-gallery.mjs';
import {reconcileCG} from '../index.js';
const parse=s=>parseLegacy(s,'BGM');
const music=parse('平时: abC123.mp3 abc002.mp3\n星空:{{AB1234.mp3}}').categories;
const mixed=mergeCategories(parseLegacy('平时img001').categories,music);
test('legacy macro and vocal sections roundtrip without merging same title',()=>{
    const out=parse('<Background Music>\n抚慰:{{random::abc111.mp3::abc112.mp3}}\n下面的是具有歌词的歌唱：\n抚慰:{{abc113.mp3}}\n</Background Music>');
    assert.deepEqual(out.warnings,[]);
    assert.equal(out.categories.length,2);
    assert.deepEqual(matchCategory(out.categories,'抚慰（纯音乐）','BGM').ids,['abc111.mp3','abc112.mp3']);
    assert.deepEqual(matchCategory(out.categories,'抚慰（人声）','BGM').ids,['abc113.mp3']);
});
test('bulk import keeps Aibo URLs distinct and deduplicates Catbox names',()=>{
    const out=parse('雨 夜 https://files.catbox.moe/abC123.mp3\n雨 夜:abC123,abC123.mp3\n雨 夜 https://img.aibo.fyi/abC123.mp3\n雨 夜abC123.mp3');
    assert.deepEqual(out.warnings,[]);
    assert.deepEqual(out.categories[0].ids,['abC123.mp3','https://img.aibo.fyi/abC123.mp3']);
    assert.equal(mediaUrl('BGM','abC123.mp3'),'https://files.catbox.moe/abC123.mp3');
    assert.equal(mediaUrl('BGM',out.categories[0].ids[1]),'https://img.aibo.fyi/abC123.mp3');
});
test('invalid audio links are rejected and never parsed as images',()=>{
    for(const t of ['abc123.png','https://evil.example/abc123.mp3','https://img.aibo.fyi/../abc123.mp3','https://files.catbox.moe/abc123.mp3?key=123','javascript:foo','https://img.aibo.fyi@evil.example/abc123.mp3']){
        assert.equal(audioId(t),null);assert.equal(parseLinks(t,'BGM').ids.length,0);
        assert.equal(parse('雨 '+t).categories.length,0);
    }
    assert.equal(parse('https://files.catbox.moe/abc123.mp3').categories.length,0);
});
test('prompt includes names alone and image lifecycle preserves BGM element',()=>{
    const p=promptFor(mixed);
    assert.match(p,/<BGM>分类名<\/BGM>/);assert.doesNotMatch(p,/img001|abC123|\.mp3|https:/);
    assert.doesNotMatch(promptFor(music),/<CG /);
    const s='<CG 平时><BGM>平时</BGM>';
    assert.equal(stripCG(s),'<BGM>平时</BGM>');
    assert.equal(reconcileCG(s,mixed).display,'<CG 平时 img001><BGM>平时</BGM>');
});
test('replace and rename preserve aliases, images and unrelated categories',()=>{
    const changed=renameGalleryCategory(mixed,'BGM','平时','日常');
    const r=replaceMusic(changed,parse('日常:abc888.mp3').categories);
    assert.deepEqual(matchCategory(r,'平时','BGM').ids,['abc888.mp3']);
    assert.deepEqual(matchCategory(r,'平时','CG').ids,['img001']);
    assert.equal(matchCategory(r,'星空','BGM').ids.length,1);
    assert.deepEqual(cleanProfile({categories:r}).categories,r);
    assert.throws(()=>planCategoryBatch(mixed,'BGM',['平时'],'CG'));
    assert.throws(()=>planCategoryBatch(mixed,'CG',['平时'],'BGM'));
});
test('global pool and local pool stay isolated on transfer',()=>{
    const src=parse('平时:abc922.mp3\n雨:abc333.mp3').categories;
    assert.deepEqual(matchCategory(effectiveCategories(mixed,src),'平时','BGM').ids,music[0].ids);
    const copy=planGalleryTransfer(src,mixed,'BGM',['雨'],{copy:true});
    assert.equal(copy.source.length,2);assert.equal(copy.target.length,4);
    assert.equal(planCategoryBatch(copy.target,'BGM',['雨']).categories.length,3);
});
test('card write, export verification, cold import and deletion',async()=>{
    let card={data:{extensions:{}}};
    const ctx={writeExtensionFieldBulk:async(avatars,k,v)=>{card.data.extensions[k]=v;return {updated:avatars}},getRequestHeaders:()=>({})};
    const sig=await persistGallery(ctx,'one.png',{categories:mixed},async()=>({ok:true,json:async()=>card}));
    assert.equal(sig,gallerySignature({categories:mixed}));
    const read=readGallery({json_data:JSON.stringify(card)});
    assert.deepEqual(read,packGallery({categories:mixed}));
    const local=hydrateGallery(null,read,'one').profile;
    local.categories=local.categories.filter(c=>c.type!=='BGM');
    assert.equal(hydrateGallery(local,read,'one').profile.categories.length,1);
    assert.equal(packGallery(local).version,1);
    await assert.rejects(persistGallery(ctx,'one.png',local,async()=>({ok:true,json:async()=>({})})),/does not match/);
});
