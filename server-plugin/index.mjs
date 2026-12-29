import {uploadPNG} from './r2.mjs';
import express from 'express';
export const info={id:'st-cg-upload',name:'ST CG Manager uploader',description:'Optional Aibo R2 or Catbox PNG uploader'};
const endpoint='https://catbox.moe/user/api.php';
const png=Buffer.from([137,80,78,71,13,10,26,10]);
let active=0;
export async function init(router){
    router.post(['/upload','/r2'],(req,res,next)=>{
        if(!req.user)return res.status(401).json({error:'SillyTavern login required'});
        if(active>=2)return res.status(429).json({error:'Upload queue busy'});
        active++;let released=false;const release=()=>{if(!released){released=true;active--;}};res.once('finish',release);res.once('close',release);next();
    },express.raw({type:'application/octet-stream',limit:'20mb'}),async(req,res)=>{
        if(!Buffer.isBuffer(req.body)||req.body.length<8||!req.body.subarray(0,8).equals(png))return res.status(400).json({error:'PNG required'});
        if(!/^\/upload\/?$/i.test(req.path)){
            // Never expose server credentials or allow other Tavern users to spend the owner's quota.
            const owner=process.env.ST_CG_R2_USER;
            if(!owner || req.user?.profile?.handle!==owner)return res.status(403).json({error:'R2 disabled or user not authorized'});
            try{return res.json({url:await uploadPNG(req.body,process.env)});}
            catch{return res.status(502).json({error:'Check R2 credentials, bucket and connection'});}
        }
        let filename='image.png';try{const decoded=decodeURIComponent(String(req.get('X-CG-Filename')||''));filename=decoded.split(/[\\/]/).pop().replace(/[^a-zA-Z0-9_.-]/g,'_').slice(-100)||'image.png';if(!/\.png$/i.test(filename))filename+='.png';}catch{}
        try{const form=new FormData();form.append('reqtype','fileupload');form.append('fileToUpload',new Blob([req.body],{type:'image/png'}),filename);const response=await fetch(endpoint,{method:'POST',body:form,redirect:'error',signal:AbortSignal.timeout(120000)});const text=(await response.text()).trim();if(!response.ok||!/^https:\/\/files\.catbox\.moe\/[a-zA-Z0-9]{6}\.png$/i.test(text))return res.status(502).json({error:'Catbox did not return a PNG URL',status:response.status,detail:text.slice(0,150)});return res.json({url:text});}catch(e){return res.status(502).json({error:'Catbox upload failed',detail:String(e.message).slice(0,150)});}
    });
}
