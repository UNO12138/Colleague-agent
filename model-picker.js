// One picker per document, shared by the welcome form and conversation composer.
window.createModelPicker = function ({base, prompt, hostDocument, projectMenu, projectSelector,
    upward = false, assetBase = "./assets/", initial = {}, preset = false, onChange = () => {}}) {
  const mount = document.getElementById('modelPicker');
  mount.innerHTML = `
        <button class="selector has-selection" id="agentSelector" aria-controls="agentMenu" type="button" aria-expanded="false">
          <i class="agent-dot" aria-hidden="true"></i>
          <span id="agentSelectorLabel">Codex · GPT-5.6 Luna</span>
          <span id="selectorEffort">低</span>
        </button>
        <div class="menu" id="agentMenu" hidden>
          <button type="button" class="choose-model" aria-controls="modelMenu">
            <span id="currentModel">GPT-5.6 Luna</span><span id="currentEffort">低</span>
            <img src="${assetBase}alex/model-next.svg" width="20" height="20" alt="">
          </button>
          <div class="effort-row"><output for="effortLevel" id="effortLabel">低</output><img src="${assetBase}alex/effort.svg" alt="" width="20" height="20"></div>
          <div class="effort-bar">
            <i></i><i></i><i></i><i></i><i></i>
            <input type="range" id="effortLevel" min="0" max="4" step="1" value="0" aria-label="推理强度">
          </div>
        </div>
        <div class="menu" id="modelMenu" aria-label="按 Agent 选择模型" hidden></div>`;
  const agentSelector = document.getElementById('agentSelector');
  const agentMenu = document.getElementById('agentMenu');
  const hosted = location.hostname.endsWith('github.io');
  const temporaryOnly = hosted && !preset;
  let selectedAgent = temporaryOnly ? '临时 API' : 'Codex';
  const modelMenu = document.getElementById('modelMenu');

  const chooseModel = agentMenu.querySelector('.choose-model');
  const strength = document.getElementById('effortLevel');
  const effortIds = ['low','medium','high','xhigh','max'];
  const effortLabels = ['低','中','高','极高','最高'];
  const stateLabels = {running:'已运行', stopped:'未启动', fault:'故障', pending:'检查中', demo:'预设演示'};
  const states = new Map([['Codex','pending'], ['DeepSeek Harness','pending']]);
  const deepseekModels = [
    {id:'deepseek-flash', name:'DeepSeek Flash'},
    {id:'deepseek-v4-pro', name:'DeepSeek V4 Pro'}
  ];
  const catalog = new Map([
    ['Codex', []],
    ['Kimi Code', [{id:'kimi-k2.5',name:'Kimi K2.5'}, {id:'kimi-k2-thinking',name:'Kimi K2 Thinking'}]],
    ['DeepSeek Harness', [...deepseekModels]],
    ['临时 API', deepseekModels],
    ['Claude Code', [{id:'claude-opus-4-6',name:'Claude Opus 4.6'}, {id:'claude-sonnet-4-6',name:'Claude Sonnet 4.6'}, {id:'claude-haiku-4-5',name:'Claude Haiku 4.5'}]]
  ]);
  let configuredModel = '';
  function syncAgentStates() {
    const temporary = hostDocument?.defaultView?.temporaryAiApi;
    states.set('临时 API', temporary?.ready() ? 'running' : 'stopped');
    function setBadge(badge, agent) {
      const state = states.get(agent) || 'stopped';
      badge.dataset.state = state;
      badge.textContent = stateLabels[state];
    }
    for (const group of modelMenu.querySelectorAll('[data-group]')) {
      setBadge(group.querySelector('.agent-state'), group.dataset.group);
    }
    const state = states.get(selectedAgent) || 'stopped';
    agentSelector.dataset.state = state;
    agentSelector.title = selectedAgent + ' · ' + stateLabels[state];
    agentSelector.setAttribute('aria-controls', selectedAgent === 'Codex' ? 'agentMenu' : 'modelMenu');
  }
  const defaultModel = {id:'gpt-5.6-luna', name:'GPT-5.6 Luna', efforts:effortIds};
  let models = [defaultModel];
  let model = temporaryOnly ? deepseekModels[0] : defaultModel;
  if (hosted && preset) states.set('Codex','demo');
  let levels = effortIds;
  if (!hosted && catalog.has(initial.agent)) selectedAgent = initial.agent;
  const savedId = initial.modelId || initial.codexModel;
  const entries = catalog.get(selectedAgent);
  model = entries.find(entry => entry.id === savedId) ||
    (savedId ? {id:savedId, name:initial.modelLabel || initial.codexModelName || savedId} : entries[0] || model);
  strength.value = String(Math.max(0, levels.indexOf(initial.codexEffort)));
  function setLevels(entry) {
    const previous = levels[strength.valueAsNumber];
    levels = effortIds.filter(id => entry.efforts.includes(id));
    strength.max = String(levels.length-1);
    strength.value = String(Math.max(0,levels.indexOf(previous)));
  }
  function updateSelection() {
    const index = strength.valueAsNumber;
    const label = effortLabels[effortIds.indexOf(levels[index])];
    document.getElementById('effortLabel').textContent = label;
    strength.setAttribute('aria-valuetext',label);
    const ratio = index / Math.max(1,levels.length - 1);
    strength.parentElement.style.setProperty('--fill', 'calc(' + ratio * 100 + '% + ' + (14 * (1-ratio)) + 'px)');
    strength.parentElement.querySelectorAll('i').forEach((tick,i) => {
      tick.hidden = i >= levels.length;
      tick.classList.toggle('current',i===index);
    });
    document.getElementById('currentModel').textContent = model.name;
    document.getElementById('currentEffort').textContent = label;
    const selectorEffort = document.getElementById('selectorEffort');
    selectorEffort.hidden = selectedAgent !== 'Codex';
    selectorEffort.textContent = label;
    document.getElementById('agentSelectorLabel').textContent = selectedAgent + ' · ' + model.name;
    syncAgentStates();
    for (const item of modelMenu.querySelectorAll('button')) {
      const active = item.dataset.agent === selectedAgent && item.dataset.model === model.id;
      item.classList.toggle('selected',active);
      item.setAttribute('aria-pressed',String(active));
    }
  }
  function renderModels() {
    catalog.set('Codex', models);
    const groups = [];
    for (const [agent, entries] of catalog) {
      if (temporaryOnly && agent !== '临时 API') continue;
      const group = document.createElement('section');
      group.dataset.group = agent;
      group.setAttribute('aria-label',agent);
      const heading = document.createElement('div');
      heading.className = 'model-heading';
      const title = document.createElement('strong');
      title.textContent = agent === '临时 API' ? '临时 API · DeepSeek' : agent;
      const badge = document.createElement('small');
      badge.className = 'agent-state';
      heading.append(title,badge);
      group.append(heading);
      const list = document.createElement('div');
      if (agent === 'Codex') {
        list.id = 'modelChoices';
        badge.id = 'modelConnection';
      }
      for (const entry of entries) {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'model-option';
        option.dataset.agent = agent;
        option.dataset.model = entry.id;
        option.textContent = entry.name;
        list.append(option);
      }
      group.append(list);
      groups.push(group);
    }
    const focused = modelMenu.contains(document.activeElement) ? document.activeElement.dataset : null;
    modelMenu.replaceChildren(...groups);
    updateSelection();
    if (focused) [...modelMenu.querySelectorAll('button')].find(item =>
      item.dataset.model === focused.model && item.dataset.agent === focused.agent)?.focus({preventScroll:true});
  }
  strength.addEventListener('input', () => { updateSelection(); onChange(selection()); });
  renderModels();
  if (!hosted) {
    fetch(base + '/health', {signal:AbortSignal.timeout(5000)})
      .then(response => response.json())
      .then(data => {
        states.set('DeepSeek Harness', !data.ok ? 'fault' : data.configured ? 'running' : 'stopped');
        configuredModel = data.model || '';
        const entries = catalog.get('DeepSeek Harness');
        if (configuredModel === 'deepseek-v4-flash') entries[0] = {id:configuredModel,name:'DeepSeek V4 Flash'};
        else if (configuredModel && !entries.some(entry => entry.id === configuredModel)) {
          entries.unshift({id:configuredModel,name:configuredModel});
        }
        renderModels();
      })
      .catch(() => states.set('DeepSeek Harness','fault'))
      .finally(syncAgentStates);
    fetch(base + '/codex/models', {signal:AbortSignal.timeout(15000)}).then(response => response.json()).then(data => {
      if (!data.models?.length) throw new Error();
      models = data.models.filter(entry => entry.efforts.some(id => effortIds.includes(id)));
      const current = models.find(entry => entry.id === model.id);
      if (selectedAgent === 'Codex' && current) setLevels(current);
      states.set('Codex', data.connected ? 'running' : 'stopped');
      renderModels();
    }).catch(() => {
      states.set('Codex','fault');
      syncAgentStates();
    });
  }
  const scrollbars = new Map();
  for (const menu of [modelMenu,projectMenu].filter(Boolean)) {
    const track = document.createElement('div');
    track.className = 'menu-track';
    track.setAttribute('aria-hidden','true');
    const thumb = document.createElement('div');
    track.append(thumb);
    menu.after(track);
    let travel = 0, overflow = 0, startY = 0, startScroll = 0;
    function positionThumb() {
      thumb.style.transform = 'translateY(' + (overflow ? menu.scrollTop * travel / overflow : 0) + 'px)';
    }
    function measure() {
      overflow = menu.scrollHeight - menu.clientHeight;
      track.hidden = menu.hidden || overflow <= 0;
      if (track.hidden) return;
      const inset = menu === modelMenu ? 10 : 6;
      const height = menu.clientHeight - 2 * inset;
      const size = Math.max(24, height * menu.clientHeight / menu.scrollHeight);
      travel = height - size;
      Object.assign(track.style, {
        top: (menu.offsetTop + menu.clientTop + inset) + 'px',
        left: (menu.offsetLeft + menu.offsetWidth - 12) + 'px',
        height: height + 'px'
      });
      thumb.style.height = size + 'px';
      positionThumb();
    }
    track.onpointerdown = event => {
      if (event.button !== 0 || !travel) return;
      event.preventDefault();
      track.setPointerCapture(event.pointerId);
      if (event.target === track) {
        menu.scrollTop = (event.offsetY - thumb.offsetHeight/2) * overflow / travel;
      }
      startScroll = menu.scrollTop;
      startY = event.clientY;
    };
    track.onpointermove = event => {
      if (track.hasPointerCapture(event.pointerId) && travel) {
        menu.scrollTop = startScroll + (event.clientY-startY) * overflow / travel;
      }
    };
    track.addEventListener('wheel', event => {
      event.preventDefault();
      menu.scrollTop += event.deltaY * (event.deltaMode === 1 ? 20 : 1);
    }, {passive:false});
    menu.addEventListener('scroll',positionThumb,{passive:true});
    new ResizeObserver(measure).observe(menu);
    new MutationObserver(measure).observe(menu,{childList:true,subtree:true});
    scrollbars.set(menu,measure);
    measure();
  }
  function closeMenus() {
    if (projectMenu) projectMenu.hidden = true;
    agentMenu.hidden = modelMenu.hidden = true;
    for (const measure of scrollbars.values()) measure();
    projectSelector?.setAttribute('aria-expanded', 'false');
    agentSelector.setAttribute('aria-expanded', 'false');
  }

  function toggleMenu(trigger, menu) {
    const opening = menu.hidden;
    closeMenus();
    if (!opening) return;
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    const rect = trigger.getBoundingClientRect();
    const below = innerHeight - rect.bottom - 24;
    const bounds = trigger.closest('.chat-view')?.getBoundingClientRect();
    const header = bounds && document.querySelector('.workspace-header');
    const above = rect.top - (header?.getBoundingClientRect().bottom || bounds?.top || 0) - 16;
    const flip = upward || (below < menu.scrollHeight && above > below);
    menu.classList.toggle('above', flip);
    const available = Math.max(64, flip ? above : below);
    menu.style.maxHeight = Math.min(available, menu === modelMenu ? 300 : 340) + 'px';
    menu.style.maxWidth = Math.max(0, (bounds?.width || innerWidth) - 24) + 'px';
    const rightLimit = (bounds?.right || innerWidth) - menu.offsetWidth - 12;
    menu.style.left = Math.min(0, rightLimit - rect.left) + 'px';
    if (menu === modelMenu) {
      syncAgentStates();
      const selected = menu.querySelector('.selected');
      if (selected) {
        const top = selected.offsetTop;
        const bottom = top + selected.offsetHeight;
        if (top < menu.scrollTop) menu.scrollTop = top;
        else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
      }
    }
    scrollbars.get(menu)?.();
  }

  chooseModel.onclick = () => {
    toggleMenu(agentSelector, modelMenu);
    modelMenu.querySelector('.selected')?.focus({preventScroll:true});
  };
  function targetMenu(trigger) {
    if (trigger === projectSelector) return projectMenu;
    return selectedAgent === 'Codex' ? agentMenu : modelMenu;
  }
  for (const trigger of [projectSelector, agentSelector].filter(Boolean)) {
    trigger.addEventListener('click', () => {
      if (trigger.getAttribute('aria-expanded') === 'true') closeMenus();
      else toggleMenu(trigger, targetMenu(trigger));
    });
    trigger.parentElement.addEventListener('keydown', event => {
      event.stopPropagation();
      const menu = trigger === agentSelector && !modelMenu.hidden ? modelMenu : targetMenu(trigger);
      if (event.key === 'Escape' && !menu.hidden) {
        event.preventDefault();
        closeMenus();
        trigger.focus();
      } else if (event.target !== strength && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault();
        if (menu.hidden) toggleMenu(trigger, menu);
        const choices = [...menu.querySelectorAll('button:not([hidden])')];
        const index = choices.indexOf(document.activeElement);
        const next = event.key === 'ArrowDown' ? index + 1 : (index < 0 ? choices.length : index) - 1;
        choices[(next + choices.length) % choices.length]?.focus();
      }
    });
  }
  for (const name of ['pointerdown', 'focusin']) {
    document.addEventListener(name, event => {
      if (!event.target.closest('.select-wrap')) closeMenus();
    });
  }
  window.addEventListener('blur', closeMenus);
  window.addEventListener('resize', closeMenus);
  modelMenu.addEventListener('click',event => {
    const button = event.target.closest('button');
    if (!button) return;
    selectedAgent = button.dataset.agent;
    model = catalog.get(selectedAgent).find(entry => entry.id === button.dataset.model);
    if (selectedAgent === 'Codex') {
      setLevels(model);
      updateSelection();
      toggleMenu(agentSelector, agentMenu);
      chooseModel.focus();
    } else {
      updateSelection();
      closeMenus();
      prompt.focus();
    }
    onChange(selection());
  });

  function selection() {
    return {agent:selectedAgent,modelId:model.id,modelLabel:model.name,...(selectedAgent==='Codex'?{codexModel:model.id,codexModelName:model.name,codexEffort:levels[strength.valueAsNumber]}:{})};
  }
  function unavailableReason() {
    if (selectedAgent === 'DeepSeek Harness' && model.id !== configuredModel) {
      return '本地接口当前未配置 ' + model.name;
    }
    if (!['Codex','临时 API','DeepSeek Harness'].includes(selectedAgent)) {
      return selectedAgent + ' 尚未接入，当前仅可预选模型';
    }
    return '';
  }
  return {selection, unavailableReason, closeMenus};
};
