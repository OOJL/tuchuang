import test from 'node:test';
import assert from 'node:assert/strict';
import {HOST,LEGACY_HOST,canonicalMediaUrl,mediaUrl,parseLegacy,parseId,parseLinks} from '../core.mjs';
import {applyCGMetadata,managedImageSlots,matchRenderedImageSlots,planImageReroll,routeImage} from '../index.js';
import {packGallery,unpackGallery} from '../card-gallery.mjs';
import {pngRequest,uploadPNG} from '../server-plugin/r2.mjs';

for(const [type,ext] of Object.entries({CG:'png',图片:'png',JG:'jpg',GF:'gif'})){
    test(type+' preserves mixed-case IDs from both hosts',()=>{
        const key='abC123.'+ext;
        assert.equal(mediaUrl(type,'abC123'),'https://img.aibo.fyi/'+key);
        assert.deepEqual(parseLinks(HOST+key+' '+LEGACY_HOST+key,type),{ids:['abC123'],invalid:[]});
        assert.equal(canonicalMediaUrl(LEGACY_HOST+key),HOST+key);
    });
}
test('no arbitrary origins or paths',()=>{
    for(const url of [HOST+'坐 (12).png',HOST+'abc123.png?x',HOST+'a/../abc123.png','https://img.aibo.fyi.evil/abc123.png',HOST+'short.png','https://x@img.aibo.fyi/abc123.png']){
        assert.equal(parseId(url),null);assert.equal(canonicalMediaUrl(url),null);
    }
});
test('batch exports, card round trip, display, reroll and history',()=>{
    const a=parseLegacy('日常 笑aB1234\n日常 笑def456');
    const b=parseLegacy('日常 笑 '+HOST+'aB1234.png\n日常 笑 '+LEGACY_HOST+'def456.png');
    assert.deepEqual(a,b);
    const {categories}=unpackGallery(packGallery(a));
    assert.deepEqual(categories[0].ids,['aB1234','def456']);
    const m={mes:'test <CG 日常 笑>'};
    applyCGMetadata(m,categories,{rng:()=>0});
    const slots=managedImageSlots(m);
    assert.equal(slots[0].url,HOST+'aB1234.png');
    assert.equal(matchRenderedImageSlots(slots,[null,canonicalMediaUrl(LEGACY_HOST+'aB1234.png')]).get(1),slots[0]);
    const plan=planImageReroll(m,categories,0,slots[0].url);
    assert.equal(plan.newUrl,HOST+'def456.png');
    assert.equal(m.mes,'test <CG 日常 笑>');
    assert.equal(applyCGMetadata(m,categories).changed,false);
});
test('old regex goes to Aibo, one fallback, no loop and new selection resets',()=>{
    const img=Object.assign(new EventTarget(),{src:LEGACY_HOST+'abc123.png',getAttribute(){return this.src}});
    const url=HOST+'abc123.png';
    routeImage(img,url);assert.equal(img.src,url);
    img.dispatchEvent(new Event('error'));routeImage(img,url);
    assert.equal(img.src,LEGACY_HOST+'abc123.png');
    img.dispatchEvent(new Event('error'));assert.equal(img.src,LEGACY_HOST+'abc123.png');
    routeImage(img,HOST+'def456.png');assert.equal(img.src,HOST+'def456.png');
});
const env={R2_ACCOUNT_ID:'a'.repeat(32),R2_ACCESS_KEY_ID:'TESTKEY',R2_SECRET_ACCESS_KEY:'testSecret'};
test('server PUT matches independent botocore signature',()=>{
    const req=pngRequest(Buffer.from('image-data'),'abc123',env,new Date('2026-02-03T04:05:06Z'));
    assert.ok(req.headers.Authorization.endsWith('Signature=ece33635e6e0aaa45e48b5879c6b6fc1aae29af6a528c84ce97bf18d32b64d6d'));
});
test('server retries conflicts only',async()=>{
    let calls=0;
    const send=async(url,opts)=>{
        assert.equal(opts.headers['If-None-Match'],'*');
        assert.equal(opts.redirect,'error');
        return {status:calls++===0?412:200};
    };
    assert.equal(await uploadPNG(Buffer.from('example'),env,send,()=>['abc123','def456'][calls]),HOST+'def456.png');
    await assert.rejects(uploadPNG(Buffer.from('example'),env,async()=>({status:403})));
});
