const U='https://participant-supercomp.bucis.org/api/competition/mcp';
const H={'Authorization':'Bearer vd_aQn911-GWq_BZrnDEqpV0beKAAT_tjS_zfnm8_eHm_k','Content-Type':'application/json','Accept':'application/json, text/event-stream'};
let id=0;
async function rpc(method,params){const r=await fetch(U,{method:'POST',headers:H,body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})});const t=await r.text();const line=t.split('\n').find(l=>l.startsWith('data:'));return JSON.parse(line?line.slice(5):t);}
await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'fd',version:'1'}});
const call=async(name,args)=>{const r=await rpc('tools/call',{name,arguments:args});return (r.result?.content??[]).map(c=>c.text).join('\n')||JSON.stringify(r.error??r);};
const idx=await call('docs_read',{page_id:'index'});
console.log(idx.split('\n').filter(l=>/m4|m5|mission 4|mission 5/i.test(l)).join('\n'));
console.log('\nSTATUS', await call('mission_status',{}));
for (const p of process.argv.slice(2)) console.log(`\n===== PAGE ${p} =====\n`+await call('docs_read',{page_id:p}));
