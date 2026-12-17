
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,mkdtemp,link,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkShippedAtlas} from '../sprites/shipped.mjs';
const fixture={"lossy": "UklGRkgAAABXRUJQVlA4IDwAAAAwAwCdASoNABEAPm0cmUmkISMhmACADYlnAJ0AIbuf/YQAAP78z+ZTvRxTNOlo/+A0TtLgAhEPZ5+m2AA=", "lossless": "UklGRioAAABXRUJQVlA4TB0AAAAvDAAEAA8wSAM0UPMfeCDMNqrB/GXvfwYR/Q9YDwA=", "alpha": "UklGRmIAAABXRUJQVlA4WAoAAAAQAAAADAAAEAAAQUxQSBYAAAABDzBbERGCMNuoBvOXvf8ZRPQ/YD0AVlA4ICYAAABwAQCdASoNABEAAUAmJZwCo9GCUgD+9L7NV3pKy5YH+R1QgAAAAA==", "png": "iVBORw0KGgoAAAANSUhEUgAAAA0AAAARCAYAAAAG/yacAAAAKElEQVR4nGNgoBdgZGBgYHDwCIgmVsOBHRuWMpFj06imUU0DpYksAAAJKAQckekt+gAAAABJRU5ErkJggg=="};
async function setup(t){
 const d=await mkdtemp(join(tmpdir(),'mm-ship-'));t.after(()=>rm(d,{recursive:true,force:true}));
 const entries=Object.entries(fixture).map(([id,b])=>[id+(id==='png'?'.png':'.webp'),Buffer.from(b,'base64')]);
 for(const [f,b] of entries)await writeFile(join(d,f),b);
 const file=join(d,'ship.json'),pack=(list=entries.map(([f])=>f))=>writeFile(file,JSON.stringify({textures:list}));
 return {d,entries,file,pack};
}
test('shipped atlas reads PNG and actual lossy, lossless and alpha WebP envelopes',async t=>{
 const {entries,file,pack}=await setup(t);await pack();
 const got=await checkShippedAtlas(file,{maxSheetSide:17});
 assert.equal(got.bytes,entries.reduce((n,[,b])=>n+b.length,0));
 assert.equal(got.decodedRGBABytes,13*17*4*4);
 assert.deepEqual(got.textures.map(t=>[t.width,t.height]),Array(4).fill([13,17]));
 await assert.rejects(()=>checkShippedAtlas(file,{maxDecodedRGBABytes:100}),e=>e.diagnostics[0].measured===13*17*4*4);
});
test('shipped atlas rejects aliases, traversal, truncation and animated headers',async t=>{
 const {d,entries,file,pack}=await setup(t);
 const bad=async list=>{await pack(list);await assert.rejects(()=>checkShippedAtlas(file),e=>e.diagnostics[0].code==='NPC_SHIP');};
 await bad(['../escaped.webp']);
 await link(join(d,'lossy.webp'),join(d,'alias.webp'));
 await bad(['lossy.webp','alias.webp']);
 await writeFile(join(d,'trunc.webp'),entries[0][1].subarray(0,-1));
 await bad(['trunc.webp']);
 const a=Buffer.from(entries[2][1]);assert.equal(a.toString('ascii',12,16),'VP8X');a[20]|=2;
 await writeFile(join(d,'animated.webp'),a);await bad(['animated.webp']);
});
