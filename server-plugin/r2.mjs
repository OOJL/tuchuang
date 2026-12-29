import {createHash, createHmac, randomInt} from 'node:crypto';

const alphabet='abcdefghijklmnopqrstuvwxyz0123456789';
const randomId=()=>Array.from({length:6},()=>alphabet[randomInt(36)]).join('');
const sha=data=>createHash('sha256').update(data).digest('hex');
const hmac=(key,data)=>createHmac('sha256',key).update(data).digest();

export function pngRequest(body,id,env,now){
    const {R2_ACCOUNT_ID:account,R2_ACCESS_KEY_ID:key,R2_SECRET_ACCESS_KEY:secret}=env;
    if(!/^[a-f0-9]{32}$/.test(account??'') || !/^[a-zA-Z0-9]+$/.test(key??'') || !secret)
        throw new Error('Missing R2 configuration');
    if(!/^[a-z0-9]{6}$/.test(id))throw new Error('Invalid ID');
    const host=account+'.r2.cloudflarestorage.com',path='/aibo/'+id+'.png';
    const stamp=now.toISOString().replace(/[-:]|\.\d{3}/g,''),date=stamp.slice(0,8);
    const scope=date+'/auto/s3/aws4_request',digest=sha(body);
    const signed='host;if-none-match;x-amz-content-sha256;x-amz-date';
    const canonical=['PUT',path,'','host:'+host,'if-none-match:*','x-amz-content-sha256:'+digest,'x-amz-date:'+stamp,'',signed,digest].join('\n');
    const signingKey=[date,'auto','s3','aws4_request'].reduce(hmac,'AWS4'+secret);
    const signature=hmac(signingKey,['AWS4-HMAC-SHA256',stamp,scope,sha(canonical)].join('\n')).toString('hex');
    return {url:'https://'+host+path,headers:{
        'Content-Type':'image/png','If-None-Match':'*','X-Amz-Date':stamp,'X-Amz-Content-Sha256':digest,
        Authorization:'AWS4-HMAC-SHA256 Credential='+key+'/'+scope+', SignedHeaders='+signed+', Signature='+signature
    }};
}

export async function uploadPNG(body,env,send=fetch,generate=randomId){
    for(let n=0;n<10;n++){
        const id=generate();
        const {url,headers}=pngRequest(body,id,env,new Date());
        const response=await send(url,{method:'PUT',headers,body,redirect:'error',signal:AbortSignal.timeout(120000)});
        await response.body?.cancel();
        if(response.status===200)return 'https://img.aibo.fyi/'+id+'.png';
        if(response.status!==412)throw new Error('R2 upload failed');
    }
    throw new Error('ID collision limit');
}
