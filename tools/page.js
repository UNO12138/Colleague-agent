(() => {
  const $ = id => document.getElementById(id);
  const icons = '../assets/connections/';
  const image = name => '<img alt="" src="' + icons + name + '.svg">';
  const colors = ['#7c6de4','#ef7324','#00a370','#00a9a2','#009bca','#ed52a6'];
  // Sample usage in millions. Multiple agents can use the same model.
  const usage = [
    ['Codex', 65, 20, {'Codex-GPT-6.3 Sol':409,'Codex-GPT-6.3 Astra':132}],
    ['Claude', 35, 16, {'Claude-opus-5':190,'Claude-opus-4-8':95}],
    ['Antigravity', 21, 18, {'Gemini Neon':171}],
    ['OpenClaw', 18, 15, {'Claude-opus-5':74,'Gemini Neon':14,'GPT-6.1 Terra':54}],
    ['Deepseek Harness', 16, 17, {'DeepSeek V4':128}],
    ['Hermes Agent', 7, 14, {'Qwen 3':53}]
  ].map(([name,chats,cache,models],i) => ({
    name,chats,cache,models,color:colors[i],amount:Object.values(models).reduce((a,b)=>a+b,0)
  }));
  const sum = (rows,fn) => rows.reduce((n,row)=>n+fn(row),0);
  const amount = n => n >= 1000 ? (n/1000).toFixed(2)+'B' : +n.toFixed(1)+'M';
  const percent = n => +n.toFixed(1)+'%';
  const all = sum(usage,a=>a.amount);
  // Assistance is measured across the full 30-day window, independent of agent selection.
  const assisted = 132;
  const ratio = assisted * 100 / all;
  $('assisted').textContent = amount(assisted);
  $('primary').textContent = percent(100-ratio);
  $('share').textContent = $('percent').textContent = percent(ratio);
  $('arc').setAttribute('stroke-dasharray',ratio+' 100');

  const modelNames = [...new Set(usage.flatMap(a=>Object.keys(a.models)))];
  const filter = $('filter'), filterMenu = $('filterMenu');
  for (const [index, name] of ['所有智能体', ...usage.map(a=>a.name)].entries()) {
    const item = document.createElement('button');
    item.textContent = name;
    item.value = index ? String(index-1) : '';
    item.setAttribute('role','menuitemradio');
    item.onclick = ()=>{
      selectAgent(item.value);
      filterMenu.hidePopover();
      filter.focus({preventScroll:true});
    };
    filterMenu.append(item);
  }
  function selectAgent(value) {
    filter.value = value;
    for (const item of filterMenu.children) {
      const selected = item.value === value;
      if (selected) filter.textContent = item.textContent;
      item.classList.toggle('selected',selected);
      item.setAttribute('aria-checked',String(selected));
    }
    renderUsage();
  }
  usage.forEach((a,i)=>{
    const tip = a.name+' · '+amount(a.amount)+' · '+percent(a.amount/all*100);
    const attrs = `data-index="${i}" aria-label="${tip}"`;
    $('segments').insertAdjacentHTML('beforeend',`<button ${attrs} data-percent="${percent(a.amount/all*100)}" style="--tone:${a.color};--weight:${a.amount}"></button>`);
    $('keys').insertAdjacentHTML('beforeend',`<button ${attrs} title="${tip}" style="--tone:${a.color}"><i></i><span>${a.name}</span></button>`);
  });
  let modelFade, lastPreview;
  function updateBreakdown(html) {
    const list = $('models');
    const opacity = getComputedStyle(list).opacity;
    modelFade?.cancel();
    function replace() {
      list.innerHTML = html;
      list.scrollTop = 0;
    }
    if (!list.childElementCount || !list.offsetWidth || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      replace();
      return;
    }
    modelFade = list.animate([{opacity}, {opacity:0}], {duration:95, fill:'forwards'});
    modelFade.onfinish = event => {
      if (event.target !== modelFade) return;
      modelFade.cancel();
      replace();
      modelFade = list.animate([{opacity:0}, {opacity:1}], {duration:145, easing:'ease-out'});
    };
  }
  function renderUsage(preview = $('filter').value) {
    const rows = preview === '' ? usage : [usage[preview]];
    const total = sum(rows,a=>a.amount);
    $('total').textContent = amount(total);
    const scope = $('filter').value ? [usage[$('filter').value]] : usage;
    const tokens = sum(scope,a=>a.amount);
    $('tokens').textContent = amount(tokens);
    $('cache').textContent = Math.round(sum(scope,a=>a.cache*a.amount)/tokens)+'%';
    $('chats').textContent = sum(scope,a=>a.chats);
    document.querySelectorAll('[data-index]').forEach(button=>{
      const active = button.dataset.index === preview;
      button.setAttribute('aria-pressed', String(active));
      if (button.parentElement.id === 'segments') button.style.opacity = preview && !active ? .4 : 1;
    });
    if (lastPreview === preview) return;
    lastPreview = preview;
    const models = modelNames.map(name=>({
      name, value:sum(rows,a=>a.models[name]||0),
      color:usage.reduce((best,a)=>(a.models[name]||0)>(best.models[name]||0)?a:best).color
    })).filter(m=>m.value).sort((a,b)=>b.value-a.value);
    updateBreakdown(models.map(m=>{
      const part = percent(m.value/all*100);
      return `<div class="model" style="--tone:${m.color};--part:${part}"><i></i><span title="${m.name}">${m.name}</span>${amount(m.value)}<em></em>${part}</div>`;
    }).join(''));
  }
  document.querySelectorAll('[data-index]').forEach(button=>{
    const id=button.dataset.index;
    button.onmouseenter=()=>renderUsage(id);
    button.onmouseleave=()=>renderUsage();
    button.onclick=()=>{
      selectAgent(filter.value===id?'':id);
    };
  });
  const slider=$('intensity');
  slider.oninput=()=>{
    const label=['轻度','较轻','适中','较强','深度'][slider.value];
    document.querySelector('output').value=label;
    slider.setAttribute('aria-valuetext',label);
    const progress = slider.valueAsNumber / Number(slider.max);
    const bar = slider.parentElement;
    bar.style.setProperty('--fill', `calc(${progress*100}% + ${14*(1-progress)}px)`);
    bar.querySelectorAll('i').forEach((tick,i)=>tick.classList.toggle('current',i===slider.valueAsNumber));
  };
  slider.oninput();
  selectAgent('');

  const local = [
    ['codex','Codex',0,'OpenAI'],['code','Claude Code',1,'Anthropic'],
    ['antigravity','Antigravity',2,'Google'],['openclaw','OpenClaw',3],
    ['deepseek','DeepSeek Harness',4],['hermes','Hermes Agent',5],
    ['cursor','Cursor',0],['claude','Claude',1,'Anthropic'],['qwen','Qwen',4],
    ['grokbot','grokbot',2],['workbuddy','Workbuddy',0],['kimi','Kimi',5]
  ].map(([id,name,color,vendor],i)=>({id,name,color:colors[color],vendor:vendor||name,
    added:i<6,ready:i===1,models:i<6?Object.keys(usage[i].models):[name],auto:false}));
  const api = [
    {...local[0],name:'OpenAI',models:['GPT-6.2 Sol','GPT-6.2 Astra','GPT-6.1 Terra']},
    {...local[1],name:'Anthropic'}, {...local[4],name:'DeepSeek'},
    ...local.slice(6).map(a=>({...a}))
  ];
  const assistant = $('assistant'), menu = $('modelMenu');
  const codexModels = ['GPT-6.2 Sol','GPT-6.2 Astra','GPT-6.1 Terra','GPT-6.1 Sol','GPT-6 Astra','GPT-6 Sol','GPT-6 Luna'];
  let selectedModel = 'codex:GPT-6 Luna';
  function buildMenu() {
    menu.replaceChildren();
    for (const agent of local.filter(a=>a.added)) {
      const group = document.createElement('section');
      const name = agent.name;
      group.innerHTML = `<div class="model-heading"><strong>${name}</strong>
        <span class="agent-state" data-state="${agent.ready?'running':'stopped'}">${agent.ready?'已连接':'未运行'}</span></div>`;
      const names = agent.id==='codex' ? [...codexModels,...agent.models] : agent.models;
      for (const model of ['默认',...names]) {
        const id = agent.id+':'+model;
        const button = document.createElement('button');
        button.className = 'model-option';
        button.textContent = model;
        button.setAttribute('role','menuitemradio');
        button.setAttribute('aria-checked',String(id===selectedModel));
        button.classList.toggle('selected',id===selectedModel);
        button.onclick = ()=>{
          selectedModel = id;
          assistant.querySelector('span').textContent = model.startsWith(name) ? model : name+'-'+model;
          menu.hidePopover();
          assistant.focus({preventScroll:true});
        };
        group.append(button);
      }
      menu.append(group);
    }
    if (!menu.childElementCount) menu.textContent='暂无已接入的智能体';
  }
  function bindDropdown(trigger, popup, prepare) {
    function position() {
      const r = trigger.getBoundingClientRect();
      const top = r.bottom+6;
      if (popup.id==='defaultModelMenu') popup.style.width=r.width+'px';
      popup.style.maxHeight = Math.min(269, Math.max(0, innerHeight-top-12))+'px';
      popup.style.right = Math.max(12,document.documentElement.clientWidth-r.right)+'px';
      popup.style.maxWidth = Math.max(0,r.right-12)+'px';
      popup.style.top = top+'px';
    }
    function placeMenu() {
      if (popup.matches(':popover-open')) position();
    }
    popup.onbeforetoggle = e=>{
      if (e.newState==='open') {
        prepare?.();
        position();
      }
    };
    popup.ontoggle = ()=>{
      if (!popup.matches(':popover-open')) return;
      placeMenu();
      popup.scrollTop=0;
      const selected = popup.querySelector('.selected') || popup.querySelector('button');
      selected?.focus({preventScroll:true});
      if (selected && selected.offsetTop+selected.offsetHeight > popup.clientHeight) {
        popup.scrollTop = selected.offsetTop-popup.clientHeight/2;
      }
    };
    window.addEventListener('resize',placeMenu);
    document.addEventListener('scroll',placeMenu,true);
    trigger.onkeydown = e=>{
      if (e.key==='ArrowDown') {
        e.preventDefault();
        popup.showPopover();
      }
    };
    popup.onkeydown = e=>{
      const items=[...popup.querySelectorAll('button')];
      const i=items.indexOf(document.activeElement);
      const next={ArrowDown:i+1,ArrowUp:i-1,Home:0,End:items.length-1}[e.key];
      if (typeof next==='number' && items.length) {
        e.preventDefault();
        items[(next+items.length)%items.length].focus();
      }
    };
  }
  bindDropdown(assistant,menu,buildMenu);
  bindDropdown(filter,filterMenu);
  const defaultModel = $('model'), defaultMenu = $('defaultModelMenu');
  bindDropdown(defaultModel,defaultMenu,()=>{
    defaultMenu.replaceChildren(...current.models.map(name=>{
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = name;
      item.setAttribute('role','menuitemradio');
      item.setAttribute('aria-checked',String(name===defaultModel.value));
      item.classList.toggle('selected',name===defaultModel.value);
      item.onclick = ()=>{
        defaultModel.textContent = defaultModel.value = name;
        defaultMenu.hidePopover();
        defaultModel.focus({preventScroll:true});
      };
      return item;
    }));
  });
  let tab='local', preferred=local[0], current, toastTimer;
  const logo=(a,big=false)=>`<span class="logo" style="--tone:${a.color}">${a.id==='antigravity'?'<span class="antigravity"></span>':image(big&&a.id==='codex'?'large':a.id)}</span>`;
  const gear = image('settings')+'设置';
  function card(a) {
    const label = a.ready?'已同步':'已接入，未运行';
    const action = a.added?gear:tab==='api'?'＋ 添加':'连接';
    return `<article class="agent">${logo(a)}<div class="identity"><span title="${a.name}">${a.name}${a===preferred?' · 默认':''}</span>
      ${a.added?`<small class="${a.ready?'ready':''}">${label}</small>`:''}</div>
      <button class="${a.added?'manage':''}" data-id="${a.id}" aria-label="${a.added?'设置':tab==='api'?'添加':'连接'} ${a.name}">${action}</button></article>`;
  }
  function provider(a) {
    return `<div class="provider"><span class="line">${logo(a)}${a.name}</span><span>${a.models.join('，')}</span>
      <button data-id="${a.id}" aria-label="设置 ${a.name}">${gear}</button></div>`;
  }
  const collection=()=>tab==='local'?local:api;
  function render() {
    const q=$('agentSearch').value.trim().toLowerCase();
    const shown=collection().filter(a=>[a.name,a.vendor,a.id,...a.models].join(' ').toLowerCase().includes(q));
    const added=shown.filter(a=>a.added), others=shown.filter(a=>!a.added);
    const grid=items=>'<div class="cards">'+items.map(card).join('')+'</div>';
    let content='';
    if(added.length) content=tab==='local'?grid(added):
      '<div class="provider"><span>提供商</span><span>模型</span><span>操作</span></div>'+added.map(provider).join('');
    if(others.length) content+='<div class="section-title"><h2>'+(tab==='local'?'未接入</h2>':'添加模型</h2><p>配置 API key 添加更多可用模型</p>')+'</div>'+grid(others);
    $('agentList').innerHTML=content||'<p>没有找到匹配的智能体或提供商</p>';
    $('temporary').hidden=tab!=='api'||!('deepseek 临时 api'.includes(q));
  }
  document.querySelectorAll('[data-tab]').forEach(button=>button.onclick=()=>{
    tab=button.dataset.tab;
    document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
    render();
  });
  $('agentSearch').oninput=render;
  function showToast(message) {
    clearTimeout(toastTimer);
    $('toast').hidden=false;
    $('toast').textContent=message;
    toastTimer=setTimeout(()=>$('toast').hidden=true,3200);
  }
  const dialog=document.querySelector('dialog');
  const server='http://127.0.0.1:8787';
  const hosted=location.hostname.endsWith('github.io');
  async function status(a,refresh=false) {
    if(hosted) {
      a.account='预设演示';
      if(current===a) $('accountText').textContent=a.account;
      return;
    }
    const codex=a===local[0];
    try {
      const response=await fetch(server+(codex?'/codex/status'+(refresh?'?refresh=1':''):'/health'));
      if(!response.ok) throw Error();
      const data=await response.json();
      a.ready=Boolean(codex?data.connected:data.configured);
      a.account=codex?(data.account||data.error||(a.ready?'本地服务已启动':'请在终端执行 codex login')):(a.ready?'接口密钥已保存在本机':'尚未配置接口密钥');
    } catch { a.ready=false; a.account='本地服务未启动' }
    if(current===a) $('accountText').textContent=a.account;
    render();
  }
  function showSettings(a) {
    current=a;
    const isApi=tab==='api', deep=a.id==='deepseek';
    $('dialogTitle').textContent=a.name;
    $('dialogLogo').innerHTML=logo(a,true);
    $('vendor').textContent=isApi?'':a.vendor;
    $('account').hidden=$('startup').hidden=isApi;
    $('accountText').textContent=a.account||(a.ready?'已同步':'未运行');
    $('preferred').checked=a===preferred;
    $('auto').checked=a.auto;
    $('keyBox').hidden=!isApi&&!deep;
    $('key').type='password';
    $('key').value='';
    $('key').disabled=hosted||(isApi&&!deep);
    $('key').placeholder=deep?'请输入API Key':'界面预览，暂未接入';
    $('notice').textContent=deep?(hosted?'请在 API 页下方展开「临时 API · DeepSeek」配置密钥':'保存密钥将更新本机 DeepSeek 配置'):isApi?'仅预览设置，尚未接入此提供商':'';
    $('disconnect').hidden=!a.added;
    $('save').textContent=a.added?'保存':isApi?'添加':'连接';
    defaultModel.textContent=defaultModel.value=a.model||a.models[0];
    dialog.showModal();
  }
  $('agentList').onclick=e=>{
    const button=e.target.closest('[data-id]');
    if(button) showSettings(collection().find(a=>a.id===button.dataset.id));
  };
  $('close').onclick=()=>dialog.close();
  dialog.onclose=()=>{ $('key').value=''; current=null };
  dialog.onclick=e=>{if(e.target===dialog&&e.target.closest('form')===null){
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
  }};
  $('reveal').onclick=()=>{
    $('key').type=$('key').type==='password'?'text':'password';
    $('reveal').setAttribute('aria-label',$('key').type==='text'?'隐藏密钥':'显示密钥');
  };
  $('reconnect').onclick=async()=>{
    const a=current;
    if(a===local[0]||a===local[4]) {
      $('accountText').textContent='检查中…';
      await status(a,true);
    } else $('accountText').textContent='尚未接入本地服务';
  };
  $('disconnect').onclick=()=>{
    current.added=false;
    if(preferred===current)preferred=null;
    dialog.close();render();showToast('已从列表移除，未更改本机账户或密钥');
  };
  $('settings').onsubmit=async e=>{
    e.preventDefault();
    const a=current,key=$('key').value.trim();
    if(!hosted&&key&&a.id==='deepseek'){
      $('save').disabled=true;
      try {
        const response=await fetch(server+'/configure',{method:'POST',body:new URLSearchParams({key})});
        if(!response.ok)throw Error((await response.json().catch(()=>({}))).error||'保存失败');
        await status(local[4]);
      } catch(error) {
        if(current===a)$('notice').textContent=error.message;
        return;
      } finally { $('save').disabled=false }
      if(current!==a)return;
    }
    if($('preferred').checked)preferred=a;
    else if(preferred===a)preferred=null;
    a.added=true;a.auto=$('auto').checked;a.model=$('model').value;
    dialog.close();render();showToast(key?'密钥已保存到本机':'设置已在当前页面更新，仅用于演示');
  };
  const temporaryApi=window.top.temporaryAiApi;
  const temporaryStatus=document.getElementById('temporaryApiStatus');
  function syncTemporaryStatus(){temporaryStatus.textContent=temporaryApi.ready()?'已连接 · 刷新页面后自动清除':'尚未连接'}
  document.getElementById('temporaryApiKeyForm').addEventListener('submit',event=>{
    event.preventDefault();
    const input=document.getElementById('temporaryApiKey');
    temporaryApi.setKey(input.value);
    input.value='';
    syncTemporaryStatus();
    showToast('临时 API 已连接');
  });
  document.getElementById('clearTemporaryApi').addEventListener('click',()=>{temporaryApi.clear();syncTemporaryStatus();showToast('临时密钥已清除')});
  document.getElementById('temporaryApiAskForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const output=document.getElementById('temporaryApiAnswer');
    const button=event.currentTarget.querySelector('button[type="submit"]');
    const question=document.getElementById('temporaryApiQuestion').value.trim();
    if(!question)return;
    button.disabled=true;output.textContent='正在获取回答…';
    try{const answer=await temporaryApi.ask(question);output.textContent=answer.message||'API 未返回回答'}
    catch(error){output.textContent=error.message||'请求失败'}
    finally{button.disabled=false}
  });
  syncTemporaryStatus();
  render();
  status(local[0]);
  status(local[4]);
})();
