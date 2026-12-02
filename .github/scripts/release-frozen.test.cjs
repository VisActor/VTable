const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { basename, join } = require('node:path');
const { tmpdir } = require('node:os');
const { releaseContext, applyReleaseNotes, prepare, verify, publishPackages, finalize, main } = require('./release-frozen.cjs');
const expected = require('./release-packages.json');

const repo='VisActor/VTable';
const integrity=bytes=>'sha512-'+createHash('sha512').update(bytes).digest('base64');

function sourceFixture(t, version) {
  const dir=mkdtempSync(join(tmpdir(),'release-frozen-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const root=join(dir,'source'),out=join(dir,'artifacts'), pack=join(dir,'pack');
  mkdirSync(root);
  mkdirSync(join(pack,'package'),{recursive:true});
  const run=(command,args,options={})=>execFileSync(command,args,{cwd:root,encoding:'utf8',stdio:'pipe',
    ...options,...(command==='git'&&args.includes('commit')&&{stdio:'pipe'})});
  run('git',['init','--quiet']);
  run('git',['config','user.name','fixture']);
  run('git',['config','user.email','fixture@example.invalid']);
  const config={projects:expected.map(pkg=>({packageName:pkg.name,projectFolder:pkg.folder,shouldPublish:true}))};
  writeFileSync(join(root,'rush.json'),JSON.stringify(config));
  writeFileSync(join(root,'version'),'original\n');
  for(const lang of ['en','zh']){
    const directory=join(root,'docs/assets/changelog',lang);
    mkdirSync(directory,{recursive:true});
    writeFileSync(join(directory,'release.md'),'# v1.26.8\n\n- '+(lang==='en'?'Old text':'旧版本正文')+'\n');
  }
  run('git',['add','.']);
  run('git',['commit','-m','original']);
  const sourceSha=run('git',['rev-parse','HEAD']).trim();
  const bump=()=>writeFileSync(join(root,'version'),version+'\n');
  const packRelease=(command,args,options)=>{
    if(command!=='pnpm')return run(command,args,options);
    const pkg=expected.find(package=>join(root,package.folder)===options.cwd);
    assert(pkg);
    writeFileSync(join(pack,'package/package.json'),JSON.stringify({name:pkg.name,version}));
    run('tar',['-czf',join(out,pkg.name.slice(1).replace('/','-')+'-'+version+'.tgz'),'-C',pack,'package/package.json']);
  };
  const type=version.includes('-alpha.')?'pre-release':'release';
  const ref='refs/heads/'+type+'/'+version;
  const env={GITHUB_REPOSITORY:repo,GITHUB_EVENT_NAME:'push',GITHUB_REF:ref,GITHUB_SHA:sourceSha,
    GITHUB_RUN_ID:'77',GITHUB_RUN_ATTEMPT:'1',RELEASE_ARTIFACT_DIR:out};
  return {dir,root,out,run,env,sourceSha,bump,packRelease};
}

function fixture(t,version) {
  const {root,out,run,env,sourceSha,bump,packRelease}=sourceFixture(t,version);
  const context=releaseContext(env);
  bump();
  if(context.tag==='latest'){
    const sections={en:'# v'+version+'\n\n- Preserve SVG labels',zh:'# v'+version+'\n\n- 保留 SVG 标签'};
    const sha256=Object.fromEntries(Object.entries(sections).map(([lang,body])=>[lang,createHash('sha256').update(body).digest('hex')]));
    const notes={schema:1,repository:repo,version,sourceSha,sections,sha256,jobDigest:'d'.repeat(64)};
    const addNotes=body=>{
      const blob=run('git',['hash-object','-w','--stdin'],{input:JSON.stringify(body)}).trim();
      const tree=run('git',['mktree'],{input:'100644 blob '+blob+'\trelease-notes.json\n'}).trim();
      return run('git',['commit-tree',tree,'-p',sourceSha,'-m','Frozen notes']).trim();
    };
    const noteRef='refs/heads/bot-release-notes/'+version+'-'+sourceSha;
    const notesRun=(command,args,options)=>{
      if(command==='gh')return JSON.stringify(['creation','update','deletion'].map(type=>({type})));
      return run(command,args,options);
    };
    run('git',['remote','add','origin',root]);
    assert.throws(()=>applyReleaseNotes(context,out,notesRun,root,'untrusted'),/发布 App/);
    assert.throws(()=>applyReleaseNotes(context,out,notesRun,root,'release-alpha-app[bot]'),/find remote ref/);
    run('git',['update-ref',noteRef,addNotes({...notes,sections:{...sections,zh:'# v'+version+'\n\n- 已被改动'}})]);
    assert.throws(()=>applyReleaseNotes(context,out,notesRun,root,'release-alpha-app[bot]'),/摘要无效/);
    run('git',['update-ref',noteRef,addNotes(notes)]);
    applyReleaseNotes(context,out,notesRun,root,'release-alpha-app[bot]');
    applyReleaseNotes(context,out,notesRun,root,'release-alpha-app[bot]');
    for(const lang of ['en','zh']){
      const generated=readFileSync(join(root,'docs/assets/changelog',lang,'release.md'),'utf8');
      assert.equal(generated.split('\n\n# v1.26.8')[0],sections[lang]);
    }
  }
  prepare(context,out,packRelease,root);
  return {out,run,root,context,manifest:verify(context,out,run)};
}

// 人工入口用真实 Git 记录构造 push 和日志父提交，npm 与环境审批用回执替身。
function manualFixture(t,{extra=false,badDigest=false,stale=false,omit=false}={}) {
  const version='1.26.9';
  const {dir,root,out,run,env,sourceSha,bump,packRelease}=sourceFixture(t,version);
  const file='.github/release-notes/'+version+'.json';
  const sections={en:'# v'+version+'\n\n- Preserve SVG labels',zh:'# v'+version+'\n\n- 保留 SVG 标签'};
  const sha256=Object.fromEntries(Object.entries(sections).map(([lang,text])=>[lang,createHash('sha256').update(text).digest('hex')]));
  const notes={schema:1,repository:repo,sourceSha:stale?'a'.repeat(40):sourceSha,version,sections,
    sha256:badDigest?{...sha256,en:'0'.repeat(64)}:sha256};
  const raw=JSON.stringify(notes)+'\n';
  if(!omit){
    mkdirSync(join(root,'.github/release-notes'),{recursive:true});
    writeFileSync(join(root,file),raw);
    if(extra)bump();
    run('git',['add','.']);
    run('git',['commit','-m','Reviewed manual notes']);
  }
  Object.assign(env,{GITHUB_SHA:run('git',['rev-parse','HEAD']).trim(),GITHUB_ACTOR:'maintainer',GITHUB_EVENT_PATH:join(dir,'push.json')});
  const event={ref:env.GITHUB_REF,after:env.GITHUB_SHA,created:true,repository:{full_name:repo},sender:{login:'maintainer',type:'User'}};
  writeFileSync(env.GITHUB_EVENT_PATH,JSON.stringify(event));
  const invoke=(phase,options={})=>main({phase,root,execute:packRelease,...options,env:{...env,...options.env}});
  return {root,out,run,env,event,invoke,bump,file,sections,sha256,raw};
}

test('人工正式版从冻结日志生成原包，恢复只发布缺包并回读相同双语摘要',async t=>{
  const {root,out,run,env,invoke,bump,file,sections,sha256,raw}=manualFixture(t);
  await invoke('notes');
  for (const [lang,section] of Object.entries(sections))
    assert.equal(readFileSync(join(root,'docs/assets/changelog',lang,'release.md'),'utf8').split('\n\n# v1.26.8')[0],section);
  assert.equal(run('git',['status','--short','--',file]).trim(),'D '+file);
  bump();
  await invoke('prepare');
  const manifest=JSON.parse(readFileSync(join(out,'manifest.json'),'utf8'));
  assert.deepEqual(manifest.changelog,{source:'manual',inputDigest:createHash('sha256').update(raw).digest('hex'),sha256});
  assert.equal(manifest.sourceSha,env.GITHUB_SHA);
  assert.equal(manifest.packages.length,11);
  assert.equal(run('git',['ls-tree',manifest.releaseSha,'--',file]),'');
  const mirror=registry(manifest,manifest.packages.slice(0,10),false);
  const apply=(command,args,options)=>command==='npm'?mirror.publish(command,args):run(command,args,options);
  const recovery={GITHUB_RUN_ATTEMPT:'2',GITHUB_TRIGGERING_ACTOR:'operator',GH_TOKEN:'fixture'};
  const fetchAPI=url=>String(url).endsWith('/approvals')?Response.json([{state:'approved',user:{login:'reviewer'},
    environments:[{id:27713480379,name:'vtable-release-recovery'}]}]):mirror.fetchAPI(url);
  await assert.rejects(()=>invoke('notes',{env:recovery}),/恢复 attempt/);
  await assert.rejects(()=>invoke('prepare',{env:recovery}),/不能重建/);
  await invoke('publish',{env:recovery,execute:apply,fetchAPI});
  assert.deepEqual(mirror.calls,[manifest.packages.at(-1).name]);
  const changed={...manifest,changelog:{...manifest.changelog,inputDigest:'0'.repeat(64)}};
  writeFileSync(join(out,'manifest.json'),JSON.stringify(changed));
  await assert.rejects(()=>invoke('publish',{env:recovery,execute:apply,fetchAPI}),/冻结双语日志不符/);
  assert.equal(mirror.calls.length,1);
});

test('人工日志缺失、源提交变化、夹带源码和摘要篡改均在发包前拦截',async t=>{
  for(const [input,error] of [[{omit:true},/缺少人工发布双语日志/],[{stale:true},/直接基于/],
    [{extra:true},/只新增日志/],[{badDigest:true},/摘要无效/]]){
    const {invoke}=manualFixture(t,input);
    await assert.rejects(()=>invoke('notes'),error);
  }
});

test('未授权的 Bot 身份被拒，发布 App 缺少受保护输入时不会使用人工文件',async t=>{
  const {root,run,env,event,invoke}=manualFixture(t);
  writeFileSync(env.GITHUB_EVENT_PATH,JSON.stringify({...event,created:false}));
  await assert.rejects(()=>invoke('notes'),/必须创建新发版分支/);
  writeFileSync(env.GITHUB_EVENT_PATH,JSON.stringify({...event,sender:{login:'other[bot]',type:'Bot'}}));
  await assert.rejects(()=>invoke('notes',{env:{GITHUB_ACTOR:'other[bot]'}}),/人工发布身份/);
  run('git',['remote','add','origin',root]);
  const execute=(command,args,options)=>command==='gh'?JSON.stringify(['creation','update','deletion'].map(type=>({type}))):run(command,args,options);
  await assert.rejects(()=>invoke('notes',{env:{GITHUB_ACTOR:'release-alpha-app[bot]'},execute}),/find remote ref/);
});

test('人工与 Bot 争用同一版本时，后到的一方无法推进发布分支或留下日志引用',t=>{
  const {root,run,raw,env}=manualFixture(t);
  const repoPath=join(root,'../remote.git');
  run('git',['init','--bare','--quiet',repoPath]);
  run('git',['remote','add','origin',repoPath]);
  const humanSha=env.GITHUB_SHA,botSha=run('git',['rev-parse','HEAD^']).trim();
  const blob=run('git',['hash-object','-w','--stdin'],{input:raw}).trim();
  const tree=run('git',['mktree'],{input:'100644 blob '+blob+'\trelease-notes.json\n'}).trim();
  const noteSha=run('git',['commit-tree',tree,'-p',botSha,'-m','Bot notes']).trim();
  const noteRef='refs/heads/bot-release-notes/1.26.9-'+botSha, humanRef=env.GITHUB_REF;
  const human=['push','--force-with-lease='+humanRef+':','origin',humanSha+':'+humanRef];
  const bot=['push','--atomic','--force-with-lease='+humanRef+':','--force-with-lease='+noteRef+':',
    'origin',botSha+':'+humanRef,noteSha+':'+noteRef];
  run('git',human);
  assert.throws(()=>run('git',bot),/stale info/);
  assert.equal(run('git',['ls-remote','--refs','origin',noteRef]),'');
  run('git',['push','origin',':'+humanRef]);
  run('git',bot);
  assert.throws(()=>run('git',human),/stale info/);
  assert.equal(run('git',['ls-remote','--refs','origin',humanRef]).trim(),botSha+'\t'+humanRef);
});

// 模拟 registry，以冻结包为准线来记录每次实际提交。
function registry(manifest, preexisting, loseReply=true) {
  const stored=new Map(preexisting.map(pkg=>[pkg.name,pkg.integrity]));
  const calls=[];
  const fetchAPI=async input=>{
    const [segment,version]=new URL(input).pathname.slice(1).split('/');
    const name=decodeURIComponent(segment),digest=stored.get(name);
    if(version)return digest?Response.json({name,version,dist:{integrity:digest}}):new Response(null,{status:404});
    const tags={latest:'1.26.8',...(digest&&{[manifest.tag]:manifest.version})};
    return Response.json({name,'dist-tags':tags,versions:digest?{[manifest.version]:{}}:{}});
  };
  const publish=(command,args)=>{
    assert.equal(command,'npm');
    assert.equal(args[0],'publish');
    assert.equal(args[args.indexOf('--tag')+1],manifest.tag);
    const pkg=manifest.packages.find(item=>item.file===basename(args[1]));
    assert(pkg);
    assert.equal(stored.has(pkg.name),false);
    const digest=integrity(readFileSync(args[1]));
    assert.equal(digest,pkg.integrity);
    calls.push(pkg.name);
    stored.set(pkg.name,digest);
    if(loseReply&&calls.length===1)throw new Error('registry accepted, reply lost');
  };
  return {stored,calls,fetchAPI,publish};
}

for(const version of ['1.26.9','1.26.9-alpha.1']){
  test('冻结 '+version+' 原 11 包，恢复仅补缺包并保留原提交',async t=>{
    const {out,run,context,manifest}=fixture(t,version);
    assert.deepEqual(verify(context,out,run),manifest);
    const mirror=registry(manifest,manifest.packages.slice(0,7),manifest.tag==='latest');
    const old=registry(manifest,manifest.packages.slice(0,7));
    const delayed=manifest.packages[7].name;
    let elapsed=0;
    const fetchAPI=async url=>{
      const [pkg,exact]=new URL(url).pathname.slice(1).split('/');
      if(decodeURIComponent(pkg)!==delayed||!mirror.calls.length)return mirror.fetchAPI(url);
      if(elapsed===0)return new Response(null,{status:503});
      if(elapsed<30_000)return old.fetchAPI(url);
      const response=await mirror.fetchAPI(url);
      if(exact||elapsed>=55_000)return response;
      const meta=await response.json();
      meta['dist-tags']=(await (await old.fetchAPI(url)).json())['dist-tags'];
      return Response.json(meta);
    };
    await publishPackages(manifest,out,mirror.publish,fetchAPI,async ms=>{elapsed+=ms;},()=>elapsed);
    assert.equal(elapsed,55_000);
    assert.deepEqual(mirror.calls,manifest.packages.slice(7).map(pkg=>pkg.name));
    await publishPackages(manifest,out,mirror.publish,mirror.fetchAPI);
    assert.equal(mirror.calls.length,4);
    const item=join(out,manifest.packages[0].file);
    writeFileSync(item,'bad');
    assert.throws(()=>verify(context,out,run));
  });
}

test('包已在目录出现但精确版本暂不可见，只等待原包',async t=>{
  const {out,manifest}=fixture(t,'1.26.9-alpha.1');
  const mirror=registry(manifest,manifest.packages);
  const first=manifest.packages[0].name;
  const stale=registry(manifest,[]);
  let elapsed=0;
  const fetchAPI=async url=>{
    if(url.endsWith(encodeURIComponent(first)+'/'+manifest.version)&&elapsed===0)
      return new Response(null,{status:503});
    if(url.includes(encodeURIComponent(first))&&elapsed<35_000)return elapsed===0?mirror.fetchAPI(url):stale.fetchAPI(url);
    return mirror.fetchAPI(url);
  };
  await publishPackages(manifest,out,mirror.publish,fetchAPI,async ms=>{elapsed+=ms;},()=>elapsed);
  assert.equal(elapsed,35_000);
  assert.deepEqual(mirror.calls,[]);
});

test('同一次运行已核实的包后来返回 404，也不重复提交',async t=>{
  const {out,manifest}=fixture(t,'1.26.9');
  const mirror=registry(manifest,manifest.packages);
  const stale=registry(manifest,[]);
  const path=encodeURIComponent(manifest.packages[0].name);
  let elapsed=0,reads=0;
  const fetchAPI=async url=>{
    if(new URL(url).pathname.split('/')[1]===path&&++reads>2&&elapsed<5000)return stale.fetchAPI(url);
    return mirror.fetchAPI(url);
  };
  await publishPackages(manifest,out,mirror.publish,fetchAPI,async ms=>{elapsed+=ms;},()=>elapsed);
  assert.equal(elapsed,5000);
  assert.deepEqual(mirror.calls,[]);
});

test('模拟 alpha.3：第三个包超过 5 分钟才可见，仍完成全批 11 个包',async t=>{
  const {out,manifest}=fixture(t,'1.26.9-alpha.3');
  const mirror=registry(manifest,[],false);
  const stale=registry(manifest,[]);
  const delayed='@visactor/vtable', submittedAt=new Map();
  let elapsed=0;
  const publish=(...args)=>{
    mirror.publish(...args);
    submittedAt.set(mirror.calls.at(-1),elapsed);
  };
  const fetchAPI=async url=>{
    const [path,version]=new URL(url).pathname.slice(1).split('/');
    const name=decodeURIComponent(path), age=elapsed-(submittedAt.get(name)??Infinity);
    if(age<(name===delayed?310_000:90_000))return stale.fetchAPI(url);
    const response=await mirror.fetchAPI(url);
    if(name!==delayed||version||age>=330_000)return response;
    const meta=await response.json();
    meta['dist-tags']=(await (await stale.fetchAPI(url)).json())['dist-tags'];
    return Response.json(meta);
  };
  await publishPackages(manifest,out,publish,fetchAPI,async ms=>{elapsed+=ms;},()=>elapsed);
  assert.equal(elapsed,330_000);
  assert.deepEqual(mirror.calls,manifest.packages.map(pkg=>pkg.name));
  assert.deepEqual(new Set(submittedAt.values()),new Set([0]));
});

test('共享等待窗口耗尽只报告未核对的包，已受理的包均只提交一次',async t=>{
  const {out,manifest}=fixture(t,'1.26.9-alpha.3');
  const mirror=registry(manifest,[],false);
  const invisible=registry(manifest,[]);
  const remaining=manifest.packages.slice(-2).map(pkg=>pkg.name);
  let elapsed=0;
  const fetchAPI=url=>remaining.includes(decodeURIComponent(new URL(url).pathname.split('/')[1]))
    ?invisible.fetchAPI(url):mirror.fetchAPI(url);
  await assert.rejects(publishPackages(manifest,out,mirror.publish,fetchAPI,async ms=>{elapsed+=ms;},()=>elapsed),
    {message:'npm 发布结果待核对 '+remaining.join('、')});
  assert.equal(elapsed,28*60_000);
  assert.deepEqual(mirror.calls,manifest.packages.map(pkg=>pkg.name));
});

test('npm 明确拒绝时原地报出包名和错误码，不等待、不继续提交',async t=>{
  const {out,manifest}=fixture(t,'1.26.9-alpha.3');
  const mirror=registry(manifest,[]);
  for(const code of ['E403','E401','ENEEDAUTH','EOTP','E429']){
    let attempts=0;
    const publish=(_command,args,options)=>{
      attempts++;
      assert.ok(args.includes('--json'));
      assert.equal(options.stdio[1],'pipe');
      throw Object.assign(new Error('npm 已退出'),{status:1,
        stdout:JSON.stringify({error:{code,summary:'registry denied',detail:'fixture-only detail'}})});
    };
    await assert.rejects(publishPackages(manifest,out,publish,mirror.fetchAPI,
      ()=>assert.fail('明确拒绝不应等待')),{message:'npm 拒绝发布 '+manifest.packages[0].name+' ('+code+')'});
    assert.equal(attempts,1);
  }
});

test('npm 返回同版本已存在时仍核对原包，确认摘要后继续',async t=>{
  const {out,manifest}=fixture(t,'1.26.9-alpha.3');
  const mirror=registry(manifest,[],false);
  const [first]=manifest.packages;
  let elapsed=0;
  const publish=(...args)=>{
    mirror.publish(...args);
    if(mirror.calls.length===1)throw Object.assign(new Error('npm 已退出'),{status:1,
      stdout:JSON.stringify({error:{code:'E403',summary:'You cannot publish over the previously published versions: '+manifest.version}})});
    assert.equal(elapsed,15_000);
  };
  const fetchAPI=async url=>url.endsWith(encodeURIComponent(first.name)+'/'+manifest.version)&&elapsed<15_000
    ?new Response(null,{status:404}):mirror.fetchAPI(url);
  await publishPackages(manifest,out,publish,fetchAPI,async ms=>{elapsed+=ms;},()=>elapsed);
  assert.deepEqual(mirror.calls,manifest.packages.map(pkg=>pkg.name));
});

test('提交响应不明且一直不可见，只回读原包并阻断后续写入',async t=>{
  const {out,manifest}=fixture(t,'1.26.9-alpha.3');
  const mirror=registry(manifest,[]);
  const invisible=registry(manifest,[]);
  let elapsed=0;
  const [first]=manifest.packages;
  await assert.rejects(publishPackages(manifest,out,mirror.publish,invisible.fetchAPI,
    async ms=>{elapsed+=ms;},()=>elapsed),{message:'npm 发布结果待核对 '+first.name});
  assert.equal(elapsed,28*60_000);
  assert.deepEqual(mirror.calls,[first.name]);
});

test('全批收尾前重新核对等待期间发生的标签变化',async t=>{
  const {out,manifest}=fixture(t,'1.26.9-alpha.3');
  const mirror=registry(manifest,[],false);
  const stale=registry(manifest,[]);
  const first=manifest.packages[0].name,last=manifest.packages.at(-1).name;
  let elapsed=0;
  const fetchAPI=async url=>{
    const [path,exact]=new URL(url).pathname.slice(1).split('/');
    const name=decodeURIComponent(path);
    if(name===last&&elapsed<310_000)return stale.fetchAPI(url);
    const response=await mirror.fetchAPI(url);
    if(name!==first||exact||elapsed<310_000)return response;
    const meta=await response.json();
    meta['dist-tags'].alpha='1.26.9-alpha.4';
    return Response.json(meta);
  };
  await assert.rejects(publishPackages(manifest,out,mirror.publish,fetchAPI,async ms=>{elapsed+=ms;},()=>elapsed),
    {message:'npm 目标标签不能后退 '+first});
  assert.equal(elapsed,310_000);
  assert.equal(mirror.calls.length,11);
});

test('目标标签已前进时停止，保留原发布包',async t=>{
  const {out,manifest}=fixture(t,'1.26.9-alpha.1');
  const mirror=registry(manifest,manifest.packages);
  const conflict=manifest.packages.at(-1).name;
  const fetchAPI=async url=>{
    const response=await mirror.fetchAPI(url);
    if(!url.endsWith('/'+encodeURIComponent(conflict)))return response;
    const meta=await response.json();
    meta['dist-tags'].alpha='1.26.9-alpha.2';
    return Response.json(meta);
  };
  await assert.rejects(publishPackages(manifest,out,mirror.publish,fetchAPI),/目标标签不能后退/);
  assert.deepEqual(mirror.calls,[]);
});

test('原包冲突在补写其他包前阻断，收尾只推一次并回读已合入 PR',async t=>{
  const {out,manifest}=fixture(t,'1.26.9');
  const mirror=registry(manifest,[manifest.packages.at(-1)]);
  mirror.stored.set(manifest.packages.at(-1).name,'incorrect');
  await assert.rejects(publishPackages(manifest,out,mirror.publish,mirror.fetchAPI),/原字节冲突/);
  assert.deepEqual(mirror.calls,[]);
  let head=manifest.sourceSha,prHead;
  let pr=false,pushes=0,creations=0;
  const platform=(command,args)=>{
    if(args[0]==='ls-remote')return head?head+'\t'+manifest.ref:'';
    if(args.includes('push')){
      assert(args.includes('--force-with-lease='+manifest.ref+':'+manifest.sourceSha));
      head=manifest.releaseSha;pushes++;return '';
    }
    assert.equal(command,'gh');
    if(args[1]==='list')return JSON.stringify(pr?[{headRefOid:prHead,state:'MERGED',author:{login:'app/github-actions'}}]:[]);
    pr=true;prHead=head;creations++;return '';
  };
  finalize(manifest,platform);
  finalize(manifest,platform);
  head=null;
  finalize(manifest,platform);
  pr=false;
  assert.throws(()=>finalize(manifest,platform),/没有已合入的原产品 PR/);
  assert.equal(pushes,1);
  assert.equal(creations,1);
});

test('恢复仅用 Actions 读权限核验原 run，拒绝无审批、自审和重建的同名环境',async()=>{
  const {verifyRecovery}=require('./release-frozen.cjs');
  const env={GITHUB_RUN_ATTEMPT:'2',GITHUB_RUN_ID:'77',GITHUB_TRIGGERING_ACTOR:'maintainer',GH_TOKEN:'fixture'};
  const environment={id:27713480379,name:'vtable-release-recovery'};
  let reviews=[];
  const api=async url=>{
    assert.equal(url,'https://api.github.com/repos/VisActor/VTable/actions/runs/77/approvals');
    return Response.json(reviews);
  };
  await assert.rejects(verifyRecovery(env,api),/审核回执/);
  reviews=[{state:'approved',user:{login:'MAINTAINER'},environments:[environment]}];
  await assert.rejects(verifyRecovery(env,api),/审核回执/);
  reviews[0].user.login='reviewer';
  reviews[0].environments=[{...environment,id:1}];
  await assert.rejects(verifyRecovery(env,api),/审核回执/);
  reviews[0].environments=[environment];
  await verifyRecovery(env,api);
  await verifyRecovery({...env,GITHUB_RUN_ATTEMPT:'1'},()=>assert.fail('首次运行无需回读恢复审核'));
});
