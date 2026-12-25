const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createStageResult, listStageResults, createFinalResult } = require('./stage-pipeline.cjs');
const { CodexClient, MODEL: CODEX_MODEL } = require('./codex-client.cjs');

const HOST = '127.0.0.1';
const PORT = Number(process.env.COLLEAGUE_AGENT_PORT || 8787);
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash';
const API_BASE = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '');
let apiKey = process.env.DEEPSEEK_API_KEY || '';
const ALLOWED_MODES = new Set(['initial_plan', 'plan_revision', 'task_message', 'decision_request', 'completion']);
const ALLOWED_KINDS = new Set(['plan_revision', 'discussion', 'task_change', 'decision_request']);
const PLANNING_GUIDE_PATH = path.join(__dirname, 'prompts', 'alex-planning.md');
const LOCAL_ENV_PATH = path.join(process.env.COLLEAGUE_DATA_DIR || __dirname, '.env.local');
const codexClient = new CodexClient();
const stageJobs = new Map();

function stageSourceMode(taskBrief, stepTitle) {
  const local = /(本地|磁盘|盘符|文件夹|目录|文件类型|缓存|硬盘|C\s*盘|[A-Z]:\\)/i;
  const web = /(联网|网上|网页|搜索|官网|公开资料|新闻|最新|奖项|荣誉|人物|赛事|NBA|维基|论文|文献)/i;
  if (web.test(stepTitle)) return 'web';
  if (local.test(stepTitle)) return 'local';
  if (web.test(taskBrief)) return 'web';
  if (local.test(taskBrief)) return 'local';
  return 'auto';
}

function isTrustedOrigin(origin) {
  return /^http:\/\/127\.0\.0\.1:\d+$/.test(origin || '') || origin === 'null' || origin === 'file://';
}

function setCors(response, origin) {
  if (isTrustedOrigin(origin)) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Vary', 'Origin');
  }
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
}

function sendJson(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

function sendSetupPage(response, saved = false) {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DeepSeek 设置</title><style>body{margin:0;background:#f5f6fa;font:14px Inter,"Microsoft YaHei",sans-serif;color:#171717}.card{width:min(440px,calc(100% - 40px));margin:12vh auto;padding:28px;border:1px solid #ddd;border-radius:16px;background:#fff;box-shadow:0 16px 50px #00000012}h1{margin:0 0 8px;font-size:20px}p{color:#666;line-height:1.6}input{box-sizing:border-box;width:100%;margin:16px 0 12px;padding:12px;border:1px solid #bbb;border-radius:9px;font:inherit}button{width:100%;padding:11px;border:0;border-radius:9px;background:#4457de;color:#fff;font:inherit;font-weight:650;cursor:pointer}.ok{padding:10px;border-radius:8px;background:#eef8e8;color:#32730d}</style><main class="card"><h1>连接 DeepSeek API</h1>${saved ? '<p class="ok">已保存到本机配置，重启后仍可使用，可以关闭此页面。</p>' : '<p>密钥保存在本机的 .env.local 中，并由 Git 忽略，不会进入代码提交。</p><form method="post" action="/configure"><input name="key" type="password" autocomplete="off" placeholder="粘贴 DeepSeek API Key" required><button type="submit">保存并连接</button></form>'}</main></html>`);
}

function persistApiKey(nextKey) {
  if (/\r|\n/.test(nextKey)) throw new Error('密钥格式无效');
  const current = fs.existsSync(LOCAL_ENV_PATH) ? fs.readFileSync(LOCAL_ENV_PATH, 'utf8') : '';
  const line = `DEEPSEEK_API_KEY=${nextKey}`;
  const updated = /^DEEPSEEK_API_KEY=.*$/m.test(current)
    ? current.replace(/^DEEPSEEK_API_KEY=.*$/m, line)
    : `${current.trimEnd()}${current.trim() ? '\n' : ''}${line}\n`;
  fs.writeFileSync(LOCAL_ENV_PATH, updated, 'utf8');
}

function readForm(request) {
  return new Promise((resolve, reject) => {
    let raw = '';
    request.setEncoding('utf8');
    request.on('data', chunk => {
      raw += chunk;
      if (raw.length > 8192) reject(new Error('请求内容过长'));
    });
    request.on('end', () => resolve(new URLSearchParams(raw)));
    request.on('error', reject);
  });
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let rejected = false;
    request.setEncoding('utf8');
    request.on('data', chunk => {
      if (rejected) return;
      raw += chunk;
      if (raw.length > 32768) {
        rejected = true;
        reject(new Error('请求内容过长'));
      }
    });
    request.on('end', () => {
      if (rejected) return;
      try {
        resolve(JSON.parse(raw || '{}'));
      } catch {
        reject(new Error('请求不是有效 JSON'));
      }
    });
    request.on('error', reject);
  });
}

function buildPrompt({ mode, message, context }) {
  const planningGuide = fs.readFileSync(PLANNING_GUIDE_PATH, 'utf8');
  return `${planningGuide}

请根据用户消息和当前任务上下文，只返回一个 JSON 对象，不要添加 Markdown 或解释。

模式：${mode}
用户消息：${message}
当前上下文：${JSON.stringify(context || {})}

判断规则：
- initial_plan：这是新对话的第一条任务请求，不存在旧任务。kind 必须为 plan_revision；直接从零生成完整任务 brief，planSummary 依次明确写出“任务目标：”“调研对象：”“分析重点：”“推进方式：”“最终交付：”五项并以独立确认句收尾。不得称为修改、调整或补充，不得引用任何旧任务。message 简洁说明已形成初步任务理解。taskCard 必须填写可直接执行的新任务卡片。
- plan_revision：先判断用户是在提问，还是明确要求修改规划。若用户主要是在询问原因、含义、可行性、区别或寻求解释，且没有明确要求改变目标、范围、交付物或步骤，kind 必须为 discussion：message 先直接回答疑问，可在结尾简短说明有哪些可修改方向，但不得擅自生成修改方案、不得改写任务 brief，planSummary 与 changeSummary 留空，taskCard 返回空内容。只有用户明确提出增加、删除、替换或调整任务要求时，kind 才为 plan_revision：message 只简洁说明这次改了什么；planSummary 必须重新生成一份已经吸收本次修改的完整任务 brief，并依次明确写出“任务目标：”“调研对象：”“分析重点：”“推进方式：”“最终交付：”五项，将变化直接写入对应项中，最后用独立确认句收尾。不得沿用包含旧要求的描述，不得在末尾追加“本次补充”，也不得把 message 原句再单独重复一次。
- task_message：优先结合 context.recentConversation 直接回答用户的问题，并以 context.currentTaskState 为唯一的当前进度依据；不要重复近期回答，不要用历史消息里的旧进度覆盖当前状态。context.inputIntent=planning_question 表示用户仍处于规划确认阶段且当前输入已被前端识别为疑问或非修改意见：kind 必须为 discussion，像正常对话一样完整回应。此时不限制回答长度、不要求固定段落或格式；根据问题需要充分解释判断依据、差异、例子与取舍，不要为了简短而省略关键内容，也不要只说有哪些可调整方向。唯一边界是绝不更新任务 brief 或 taskCard。context.progressAction 非空时表示用户明确要求的执行推进已由前端完成，kind 使用 discussion，不要识别成范围修改。意图分类不能取代回答。普通问答或讨论的 kind 为 discussion；明确改变目标、范围、交付物或优先级时为 task_change；需要授权、外部访问、发送信息或其他用户决定时为 decision_request。
- decision_request：kind 必须为 decision_request。
- completion：kind 使用 discussion。只有 context.currentTaskState.deliverableReady 为 true 且提供已经保存的实际文件路径时，才填写 deliverable。否则明确说明目前没有生成最终文件，deliverable 的所有字段留空；不得根据任务要求猜测文件名、扩展名或路径。
- message 应像 Alex 的自然回复。除 context.inputIntent=planning_question 外保持简洁自然，控制在 80 字以内；planning_question 按问题本身所需篇幅完整回答，不设字数或固定格式要求。
- changeSummary 仅在 task_change 时填写；planSummary 仅在真正修改规划的 plan_revision 时填写，其余填空字符串。
- plan_revision 和 task_change 必须填写 taskCard，内容是吸收本次修改后的完整主进程卡片：title 是不超过 8 个字的任务类型，statusText 是当前执行说明，steps 是 2 到 8 条按执行顺序排列的简洁步骤。优先参考 context.currentTaskCard，在原卡片上准确增删或改写，不要只返回本次增量。
- discussion 和 decision_request 不得改变主进程卡片，taskCard 返回空 title、空 statusText 和空数组。
- decision_request 时 decision.required=true，并填写标题、说明、操作对象和可选命令。decision.tags 必须恰好按“类型 → 细分类型 → 风险程度”返回 3 项：第 1 项类型只能是“访问外部信息、访问本地资源、修改本地内容、连接第三方服务、向外部传输数据、执行高影响操作”之一；第 2 项填写最关键的细分类型（多个细分风险可用“、”合并）；第 3 项只能是“低风险、中风险、高风险”之一。细分类型优先使用“公开信息读取、敏感信息访问、大范围读取、文件创建、文件修改、文件覆盖、文件删除、批量操作、移动 / 重命名、执行代码 / 命令、安装 / 修改依赖、修改系统配置、账户授权、权限提升、凭证使用、数据上传、敏感数据外传、第三方共享、消息发送、公开发布、外部数据修改、外部数据删除、部署 / 上线、财务 / 交易操作”。其他情况 decision.required=false，其余字段填空字符串或空数组。

JSON 必须完整包含以下字段：
{"kind":"discussion","message":"","planSummary":"","changeSummary":"","taskCard":{"title":"","statusText":"","steps":[]},"deliverable":{"summary":"","fileName":"","fileType":"","extension":"","path":""},"decision":{"required":false,"title":"","detail":"","command":"","subject":"","tags":[]}}`;
}

function normalizeResult(value) {
  if (!value || typeof value !== 'object' || !ALLOWED_KINDS.has(value.kind)) {
    throw new Error('Agent 返回了无效的意图类型');
  }
  const decision = value.decision && typeof value.decision === 'object' ? value.decision : {};
  const taskCard = value.taskCard && typeof value.taskCard === 'object' ? value.taskCard : {};
  const deliverable = value.deliverable && typeof value.deliverable === 'object' ? value.deliverable : {};
  return {
    kind: value.kind,
    message: String(value.message || '').slice(0, 4000),
    planSummary: String(value.planSummary || '').slice(0, 1000),
    changeSummary: String(value.changeSummary || '').slice(0, 1000),
    taskCard: {
      title: String(taskCard.title || '').slice(0, 80),
      statusText: String(taskCard.statusText || '').slice(0, 240),
      steps: Array.isArray(taskCard.steps) ? taskCard.steps.slice(0, 8).map(step => String(step).slice(0, 160)).filter(Boolean) : []
    },
    deliverable: {
      summary: String(deliverable.summary || '').slice(0, 500),
      fileName: String(deliverable.fileName || '').slice(0, 160),
      fileType: String(deliverable.fileType || '').slice(0, 80),
      extension: String(deliverable.extension || '').replace(/^\./, '').slice(0, 12).toLowerCase(),
      path: String(deliverable.path || '').slice(0, 300)
    },
    decision: {
      required: Boolean(decision.required),
      title: String(decision.title || '').slice(0, 300),
      detail: String(decision.detail || '').slice(0, 500),
      command: String(decision.command || '').slice(0, 500),
      subject: String(decision.subject || '').slice(0, 200),
      tags: Array.isArray(decision.tags) ? decision.tags.slice(0, 3).map(tag => String(tag).slice(0, 40)) : []
    }
  };
}

async function runDeepSeek(payload) {
  if (!apiKey || apiKey.includes('粘贴到这里')) throw new Error('尚未配置 DEEPSEEK_API_KEY');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`${API_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          {
            role: 'system',
            content: '你是协作 Agent Alex。你既要直接回答用户在即时交流中的问题，也要为界面判断意图类型。不要运行工具、修改文件或替用户做决定。'
          },
          { role: 'user', content: buildPrompt(payload) }
        ],
        response_format: { type: 'json_object' },
        thinking: { type: 'disabled' },
        temperature: 0.1,
        max_tokens: 2400,
        stream: false
      }),
      signal: controller.signal
    });
    const raw = await response.text();
    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const errorPayload = JSON.parse(raw);
        detail = errorPayload.error?.message || detail;
      } catch {}
      throw new Error(`DeepSeek 请求失败：${detail}`);
    }
    const completion = JSON.parse(raw);
    const content = completion.choices?.[0]?.message?.content;
    if (!content) throw new Error('DeepSeek 未返回内容');
    return normalizeResult(JSON.parse(content));
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('DeepSeek 响应超时');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function runCodex(payload) {
  try {
    const answer = await codexClient.run({
      threadId: payload.threadId || null, model: payload.codexModel, effort: payload.codexEffort,
      prompt: buildPrompt(payload),
      firstActionTimeoutMs: 30000,
      timeoutMs: 30000
    });
    const raw = answer.text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    let value;
    try { value = JSON.parse(raw); }
    catch { throw new Error('Codex 未返回有效的结构化内容'); }
    return { result: normalizeResult(value), threadId: answer.threadId, provider: 'codex' };
  } catch (error) {
    const result = await runDeepSeek(payload);
    result.message = `Codex 暂未返回，本条由协助 Agent 继续。${result.message}`;
    return { result, threadId: null, provider: 'deepseek-fallback', fallbackReason: error.message };
  }
}

async function runCodexStep(payload, onProgress, onAction) {
  const stepTitle = String(payload.stepTitle || '').trim();
  const taskBrief = String(payload.taskBrief || '').trim();
  if (!stepTitle || !taskBrief) throw new Error('缺少步骤或任务说明');
  const sourceMode = stageSourceMode(taskBrief, stepTitle);
  const sourceInstruction = sourceMode === 'local'
    ? '这是本地读取任务。只读取与步骤直接相关的路径。禁止对整个磁盘或用户目录执行递归 Get-ChildItem、全量文件枚举或先把所有文件放进数组。先用系统接口取得磁盘总量与剩余量；目录占用若不能快速精确取得，应明确说明尚未完成，不得把抽样值写成全量统计。单条命令应控制在约 10 秒内。'
    : sourceMode === 'web'
      ? '这是联网资料任务。只使用内置网页搜索并打开相关公开页面核实，在阶段记录中写出已打开页面的可点击网址。不要运行本地命令，不要读取项目目录。'
      : '根据任务实际对象选择本地读取或内置网页搜索。公开资料必须使用网页搜索并给出来源网址；本地数据只读取相关范围。';
  const answer = await codexClient.run({
    threadId: payload.threadId || null, model: payload.codexModel, effort: payload.codexEffort,
    onProgress,
    onAction,
    firstActionTimeoutMs: 30000,
    timeoutMs: sourceMode === 'local' ? 45000 : 65000,
    prompt: `请实际完成当前任务步骤中的只读调查，并把可以核实的结果写成 Markdown 阶段记录。\n\n总任务：${taskBrief.slice(0, 4000)}\n当前步骤：${stepTitle.slice(0, 160)}\n\n取数方式：${sourceInstruction}\n\n要求：\n1. 必须取得与当前步骤直接相关的实际数据；不要根据标题或任务计划推测结果。不要读取密钥、凭证或无关隐私内容。\n2. 数据需标注数值、单位、统计范围和来源；无法取得的部分明确说明，不得编造。\n3. 只整理当前步骤，优先使用 Markdown 表格或分类小节。不要修改文件。\n4. 尽快返回已经核实的信息，不要为求完整而长时间扫描或反复搜索。`
  });
  const commands = answer.events.filter(event => event.type === 'commandExecution').slice(0, 30).map(event => ({
    ...event, command: String(event.command || '').slice(0, 2000), output: String(event.output || '').slice(0, 12000)
  }));
  const successful = commands.filter(event => event.status === 'completed' && event.exitCode === 0 && event.output.trim());
  const webSearches = answer.events.filter(event => event.type === 'webSearch');
  const actions = answer.events.map((event, index) => ({
    ...event, sequence: index + 1,
    ...(event.output ? { output: String(event.output).slice(0, 12000) } : {}),
    ...(event.detail ? { detail: String(event.detail).slice(0, 8000) } : {})
  }));
  const searched = webSearches.some(event => event.action?.type === 'search');
  if (sourceMode === 'web' && (!searched || !/https?:\/\/[^\s)\]]+/i.test(answer.text || ''))) {
    throw new Error('Codex 未取得带来源网址的网页搜索结果，本次不生成阶段可视化');
  }
  if (sourceMode !== 'web' && !successful.length && !webSearches.length
    && !actions.some(event => ['mcpToolCall', 'dynamicToolCall', 'collabAgentToolCall'].includes(event.type) && event.detail)) {
    throw new Error('Codex 没有取得可核实的数据，本次不生成阶段可视化');
  }
  if (!answer.text?.trim()) throw new Error('Codex 没有返回阶段记录');
  return {
    markdown: answer.text,
    evidence: {
      provider: 'codex', model: answer.model, threadId: answer.threadId,
      turnId: answer.turnId, commands, webSearches, actions, sourceMode
    }
  };
}

async function callStageModel(messages, { json = false, maxTokens = 1800, timeoutMs = 45000 } = {}) {
  if (!apiKey || apiKey.includes('粘贴到这里')) throw new Error('尚未配置 DEEPSEEK_API_KEY');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${API_BASE}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages,
        ...(json ? { response_format: { type: 'json_object' } } : {}),
        thinking: { type: 'disabled' },
        temperature: 0.2,
        max_tokens: maxTokens,
        stream: false
      }),
      signal: controller.signal
    });
    const raw = await response.text();
    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try { detail = JSON.parse(raw).error?.message || detail; } catch {}
      throw new Error(`DeepSeek 请求失败：${detail}`);
    }
    const content = JSON.parse(raw).choices?.[0]?.message?.content;
    if (!content) throw new Error('DeepSeek 未返回阶段内容');
    return content;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('阶段生成超时');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

const stageAgents = {
  writer: async ({ taskBrief, stepTitle, mainProcessData }) => {
    try {
      return await callStageModel([
        { role: 'system', content: '你负责把已提供的主进程数据整理成阶段 Markdown。当前步骤是严格的内容边界。只有输入中出现的具体数据才能写成已完成结果；没有数值或证据时，必须明确写出尚未取得，不能根据标题或计划推测。不能自行搜索、补写事实、发明比较维度或虚构数字。只输出 Markdown。' },
        { role: 'user', content: `总任务背景：${taskBrief}\n当前步骤（唯一分析范围）：${stepTitle}\n主进程当前快照：${mainProcessData}\n请只收集和整理与当前步骤直接相关的信息。先判断适合用摘要、分点、分类还是过程表达，不要为了结构完整引入其他产品或无关变量。` }
      ], { maxTokens: 1300 });
    } catch {
      return `# ${stepTitle}\n\n## 当前状态\n\n协助 Agent 暂时无法连接。本阶段尚未取得可核实的执行数据，以下仅为任务规划演示，不能视为已完成的调查结果。\n\n## 待核实事项\n\n- 任务背景：${taskBrief.slice(0, 300)}\n- 当前步骤：${stepTitle}\n- 下一步：连接主 Agent 后重新取数并生成真实阶段结果。`;
    }
  },
  visualizer: async ({ blocks, stepTitle, sourceEvidence }) => JSON.parse(await callStageModel([
    { role: 'system', content: '你是视觉协作 Agent。必须逐块阅读主进程保存的 Markdown 数据，结合 Codex 完成的各项可观察行动及结果整理信息关系，再依据数据本身选择画面；步骤标题只用于显示，禁止作为模板判断依据。你只能抽取和编排已有信息，不能搜索、改写事实或补充数据。行动记录只代表实际调用与输出，不代表模型内部推理。返回 JSON：{"template":"summary|cards|comparison|chart|donut|workflow|canvas","blockIds":[整数编号]}。选择规则：只有单一连续结论或叙事、确实没有可视化的分类关系时才用 summary；两个以上并列分类小节或要点用 cards，并选入各分类的标题与内容；非数值对照表用 comparison；明确存在先后、状态变化或因果推进才用 workflow；明确存在分组、聚类或空间关系才用 canvas；同单位数字对比用 chart；合计 100% 的构成比例用 donut。选择 workflow 或 canvas 时，所选 blockIds 必须包含支撑各节点或分组的原文块。不要根据产品名称固定模板，不要把分类叙述压成摘要。' },
    { role: 'user', content: `步骤：${stepTitle}\nCodex 可观察行动及结果：${JSON.stringify((sourceEvidence?.actions || []).map(action => ({ sequence: action.sequence, type: action.type, command: action.command, query: action.query, action: action.action, exitCode: action.exitCode, output: action.output?.slice(0, 3000), detail: action.detail?.slice(0, 3000) })))}\n阶段原文块：${JSON.stringify(blocks.map(block => block.kind === 'table' ? { id: block.id, kind: block.kind, columns: block.columns, rows: block.rows.slice(0, 5) } : { id: block.id, kind: block.kind, text: block.text.slice(0, 300) }))}\n请只返回 JSON。` }
  ], { json: true, maxTokens: 350, timeoutMs: 10000 }))
};

async function buildStageResult(payload, onProgress = () => {}, onAction = () => {}) {
  let source = null;
  let fallbackReason = null;
  if (payload.agent === 'Codex') {
    let receivedAction = false;
    try {
      source = await runCodexStep(payload, onProgress, action => { receivedAction = true; onAction(action); });
    } catch (error) {
      if (receivedAction) throw error;
      fallbackReason = `Codex 未返回可用行动：${error.message}`;
      onProgress('Codex 未返回行动，已切换为演示生成');
    }
  }
  if (!fallbackReason) onProgress('数据已取得，正在生成阶段界面');
  const result = await createStageResult({
    ...payload,
    sourceMarkdown: source?.markdown,
    sourceEvidence: source?.evidence,
    fallbackReason
  }, stageAgents);
  return { result, threadId: source?.evidence.threadId || null };
}

const server = http.createServer(async (request, response) => {
  const origin = request.headers.origin || '';
  setCors(response, origin);
  if (request.method === 'OPTIONS') {
    response.writeHead(204);
    response.end();
    return;
  }
  if (request.method === 'GET' && request.url === '/codex/models') {
    if (!isTrustedOrigin(origin)) { sendJson(response, 403, { ok: false }); return; }
    try {
      const [models, status] = await Promise.all([codexClient.models(), codexClient.status()]);
      sendJson(response, 200, { ok: true, models, connected: status.connected });
    } catch { sendJson(response, 503, { ok: false }); }
    return;
  }
  if (request.method === 'GET' && (request.url === '/codex/status' || request.url === '/codex/status?refresh=1')) {
    if (!isTrustedOrigin(origin)) { sendJson(response, 403, { ok: false, error: '不受信任的来源' }); return; }
    try { sendJson(response, 200, { ok: true, ...(await codexClient.status(request.url.endsWith('?refresh=1'))) }); }
    catch (error) { sendJson(response, 503, { ok: false, connected: false, error: error.message }); }
    return;
  }
  if (request.method === 'GET' && request.url === '/setup') {
    sendSetupPage(response);
    return;
  }
  if (request.method === 'POST' && request.url === '/configure') {
    try {
      const form = await readForm(request);
      const nextKey = String(form.get('key') || '').trim();
      if (!nextKey) throw new Error('密钥不能为空');
      persistApiKey(nextKey);
      apiKey = nextKey;
      sendSetupPage(response, true);
    } catch (error) {
      sendJson(response, 400, { ok: false, error: error.message || '保存失败' });
    }
    return;
  }
  if (request.method === 'GET' && request.url === '/health') {
    sendJson(response, 200, {
      ok: true,
      configured: Boolean(apiKey) && !apiKey.includes('粘贴到这里'),
      provider: 'deepseek',
      model: MODEL,
      mode: 'intent+stage-artifact'
    });
    return;
  }
  const route = new URL(request.url || '/', `http://${HOST}:${PORT}`);
  if (request.method === 'GET' && route.pathname === '/stage-result/status') {
    if (!isTrustedOrigin(origin)) { sendJson(response, 403, { ok: false, error: '不受信任的来源' }); return; }
    const job = stageJobs.get(route.searchParams.get('id'));
    if (!job) { sendJson(response, 404, { ok: false, error: '任务不存在或服务已重启' }); return; }
    const elapsedMs = Date.now() - job.startedAt;
    const progress = job.state === 'running' && job.actions.length === 0 && elapsedMs > 10000 && job.progress === 'Codex 已开始执行'
      ? '等待 Codex 返回首个行动' : job.progress;
    sendJson(response, 200, { ok: true, state: job.state, progress, actions: job.actions, elapsedMs, ...job.output });
    return;
  }
  if (request.method === 'POST' && route.pathname === '/stage-result/start') {
    if (!isTrustedOrigin(origin)) { sendJson(response, 403, { ok: false, error: '不受信任的来源' }); return; }
    try {
      const payload = await readJson(request);
      if (!payload.stepTitle || !payload.taskBrief) throw new Error('缺少步骤或任务说明');
      const id = crypto.randomUUID();
      const job = { state: 'running', progress: '正在准备取数', startedAt: Date.now(), actions: [], output: {} };
      stageJobs.set(id, job);
      buildStageResult(payload, progress => { job.progress = progress; }, action => {
        const summary = action.command || action.query || action.action?.url || action.detail || action.type;
        job.actions.push({ type: action.type, summary: String(summary).slice(0, 240) });
      })
        .then(output => { job.state = 'completed'; job.progress = '阶段结果已保存'; job.output = output; })
        .catch(error => { job.state = 'failed'; job.progress = '阶段结果未生成'; job.output = { error: error.message || '生成失败' }; })
        .finally(() => setTimeout(() => stageJobs.delete(id), 10 * 60 * 1000));
      sendJson(response, 202, { ok: true, id });
    } catch (error) { sendJson(response, 400, { ok: false, error: error.message || '启动失败' }); }
    return;
  }
  if (request.method === 'GET' && route.pathname === '/stage-results') {
    if (!isTrustedOrigin(origin)) { sendJson(response, 403, { ok: false, error: '不受信任的来源' }); return; }
    try {
      const results = await listStageResults(route.searchParams.get('conversationId'));
      sendJson(response, 200, { ok: true, results });
    } catch (error) {
      sendJson(response, 500, { ok: false, error: error.message || '读取阶段结果失败' });
    }
    return;
  }
  if (request.method === 'POST' && route.pathname === '/stage-result') {
    if (!isTrustedOrigin(origin)) { sendJson(response, 403, { ok: false, error: '不受信任的来源' }); return; }
    try {
      const payload = await readJson(request);
      sendJson(response, 200, { ok: true, ...await buildStageResult(payload) });
    } catch (error) {
      sendJson(response, 502, { ok: false, error: error.message || '阶段生成失败' });
    }
    return;
  }
  if (request.method === 'POST' && route.pathname === '/final-result') {
    if (!isTrustedOrigin(origin)) { sendJson(response, 403, { ok: false, error: '不受信任的来源' }); return; }
    try {
      const payload = await readJson(request);
      const result = await createFinalResult(payload, ({ taskBrief, title, source }) => callStageModel([
        { role: 'system', content: '你是任务主 Agent。请生成可交付的完整 Markdown 案例报告。依据任务说明和已保存的阶段草稿组织内容；没有阶段草稿时依据任务说明形成分析框架与待验证结论。严禁把推测写成已核实事实，严禁编造调研、来源、数据或完成状态。正文须明确区分已知信息、分析推论和待核实事项。只输出 Markdown。' },
        { role: 'user', content: `任务标题：${title}\n任务说明：${taskBrief}\n已保存的阶段草稿：${source || '无'}\n请生成标题、摘要、主体分析、结论和待核实事项。` }
      ], { maxTokens: 3000 }));
      sendJson(response, 200, { ok: true, result });
    } catch (error) {
      sendJson(response, 502, { ok: false, error: error.message || '最终文档生成失败' });
    }
    return;
  }
  if (request.method !== 'POST' || request.url !== '/agent') {
    sendJson(response, 404, { ok: false, error: 'Not found' });
    return;
  }
  if (!isTrustedOrigin(origin)) {
    sendJson(response, 403, { ok: false, error: '不受信任的来源' });
    return;
  }
  try {
    const payload = await readJson(request);
    if (!ALLOWED_MODES.has(payload.mode)) throw new Error('不支持的 Agent 模式');
    if (typeof payload.message !== 'string' || !payload.message.trim() || payload.message.length > 4000) {
      throw new Error('消息长度无效');
    }
    const startedAt = Date.now();
    const usingCodex = payload.agent === 'Codex';
    const outcome = usingCodex
      ? await runCodex({ ...payload, message: payload.message.trim() })
      : { result: await runDeepSeek({ ...payload, message: payload.message.trim() }) };
    sendJson(response, 200, {
      ok: true,
      provider: outcome.provider || 'deepseek',
      model: outcome.provider === 'codex' ? (payload.codexModel || CODEX_MODEL) : MODEL,
      threadId: outcome.threadId || null,
      fallbackReason: outcome.fallbackReason || null,
      latencyMs: Date.now() - startedAt,
      result: outcome.result
    });
  } catch (error) {
    sendJson(response, 502, { ok: false, error: error.message || 'Agent 调用失败' });
  }
});

server.listen(PORT, HOST, () => {
  const state = apiKey && !apiKey.includes('粘贴到这里') ? 'configured' : 'missing DEEPSEEK_API_KEY';
  console.log(`Local DeepSeek adapter listening on http://${HOST}:${PORT} (${MODEL}, ${state})`);
});
