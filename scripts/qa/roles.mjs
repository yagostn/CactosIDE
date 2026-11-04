// Homologa papéis OWNER/ADMIN/DEVELOPER/VIEWER no app Tauri real, chamando os MESMOS comandos Tauri da interface
// (com os gates de produção) sobre projetos/conexões TEMPORÁRIOS semeados no banco do app de QA.
import { ev } from './bootstrap.mjs';
const out = await ev(
  `
const inv=(c,a)=>window.__TAURI_INTERNALS__.invoke(c,a);
const att=async(f)=>{try{await f(); return 'permitido'}catch(e){const m=String(e); if(m.includes('Could not resolve')) return 'permitido (falhou depois do gate: host inexistente)'; return m.includes('papel')||m.includes('Permissão')||m.includes('permiss')||m.includes('não permite')||m.includes('Workspace')||m.includes('negad')?'NEGADO':'permitido* ('+m.slice(0,50)+')'}};
const orgs=[['o','OWNER'],['a','ADMIN'],['d','DEVELOPER'],['v','VIEWER']];
const sync=(extra)=>inv('tenancy_sync',{workspaces:orgs.map(([id,role])=>({id,kind:'organization',name:'Org '+role,role:extra?.[id]??role}))});
await sync();
const dirOf={o:'owner',a:'admin',d:'dev',v:'viewer'}; const res={};
for (const [id,role] of orgs) {
  await sync();
  const p='/private/tmp/qa-role-'+dirOf[id];
  res[role]={
    ler: await att(()=>inv('list_directory',{projectPath:p,relativePath:''})),
    escrever: await att(()=>inv('write_file',{projectPath:p,relativePath:'novo.txt',content:'qa',expectedContent:null})),
    iniciarAgente: await att(()=>inv('orch_task_create',{projectPath:p,input:{title:'t',description:'',assignee:'codex',sandbox:'read-only'}})),
    configurarOrquestracao: await att(()=>inv('orch_settings_set',{projectPath:p,settings:{maxConcurrent:2,maxPerAgent:1,autoDispatch:false,autoAssign:false,autoFallback:false}})),
    perfilDoWorkspace: await att(()=>inv('profile_set',{tenantId:'org:'+id,profile:{allowedAgents:[],maxConcurrency:null,requireApprovalForSensitive:true,restrictedDirs:[]}})),
    contextoDoWorkspace: await att(()=>inv('workspace_memory_save',{tenantId:'org:'+id,input:{kind:'convention',title:'QA',content:'x',tags:[]}})),
  };
}
// Conexões SSH: a do VIEWER não pode ser usada; a do DEV pode ser usada por projeto do DEV mas NÃO por projeto de outro Workspace.
res.ssh = {
  testarConexaoDeViewer: await att(()=>inv('test_ssh_connection',{connectionId:'ssh-v'})),
  testarConexaoDeDev: await att(()=>inv('test_ssh_connection',{connectionId:'ssh-d'})),
};
// Troca de Workspace e listagem filtrada por Workspace.
const lista={};
for (const id of ['personal','org:d','org:v']) { await sync(); await inv('tenancy_set_active',{tenantId:id}); lista[id]={projetos:(await inv('list_projects')).map(p=>p.name), ssh:(await inv('list_ssh_connections')).map(c=>c.name)}; }
await sync(); await inv('tenancy_set_active',{tenantId:'personal'});
res.troca=lista;
// Revogação durante a sessão: DEV vira VIEWER → escrita passa a ser negada; depois sai da organização → leitura também.
await sync(); const antes=await att(()=>inv('write_file',{projectPath:'/private/tmp/qa-role-dev',relativePath:'antes.txt',content:'a',expectedContent:null}));
await sync({d:'VIEWER'});
const rebaixado={escrever:await att(()=>inv('write_file',{projectPath:'/private/tmp/qa-role-dev',relativePath:'depois.txt',content:'b',expectedContent:null})), ler:await att(()=>inv('list_directory',{projectPath:'/private/tmp/qa-role-dev',relativePath:''}))};
await inv('tenancy_sync',{workspaces:orgs.filter(([id])=>id!=='d').map(([id,role])=>({id,kind:'organization',name:'Org '+role,role}))});
const removido={ler:await att(()=>inv('list_directory',{projectPath:'/private/tmp/qa-role-dev',relativePath:''})), listaDoAtivo:(await inv('tenancy_list')).map(t=>t.id)};
res.revogacao={antes,rebaixado,removido};
return res;`,
  120000,
);
console.log(JSON.stringify(out, null, 1));
