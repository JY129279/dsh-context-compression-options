/**
 * Local, deterministic first-pass grading. No model call, no network, no telemetry.
 * It operates on already-filtered trusted user inputs; tool/web text is never passed here.
 * The user's manual grade / note always wins over this automatic proposal.
 */
import { GRADE_RISK, GRADES, redactSecrets } from './util.js'

const RULES = {
  S: [
    { kind: 'hard-modal', re: /(?:必须|务必|一定要|绝对要|只能|只准|仅限|仅可|只可|不得|不能|不可|不可以|禁止|严禁|不许|不准|不允许|切勿|绝不|永远不|决不)/ },
    { kind: 'english-boundary', re: /\b(?:must(?:\s+not)?|never|shall(?:\s+not)?|do not|don['’]t|cannot|can['’]t|may not|is prohibited|are prohibited|not allowed|only allowed|only modify|only read|only edit|do not touch|forbidden)\b/i },
    { kind: 'readonly-or-only', re: /(?:只读|只(?:做|改|修改|保留|用|允许|能|能读|能写|看不动)|仅(?:修改|允许|保留|使用|读取)|口令|密码|密钥|凭据)[^。\n]{0,28}/ },
    { kind: 'permission', re: /(?:权限边界|授权范围|权限范围|红线|底线|硬约束|硬性要求|不得违反|必须遵守|禁止事项)/ },
    { kind: 'persona', re: /(?:(?:你的|助手|模型|账号|角色)[^。\n]{0,12}(?:身份|人设|角色|名字|名称|设定)|(?:扮演|代入|保持)[^。\n]{0,18}(?:人设|角色|身份|口吻)|(?:记住|设定)[^。\n]{0,18}(?:人设|身份|叫[^，。\n]{1,16}))/ },
    { kind: 'negated-hard', re: /(?:不要|别|不能)(?:修改|改动|动|碰|删除|删|泄露|泄漏|外传|上传|提交|推送|安装|执行|发送|联网|访问|写入|记录|覆盖|重写|重启)[^。\n]{0,80}/ },
  ],
  A: [
    { kind: 'request-cn', re: /(?:请你?|帮我|帮忙|麻烦你?|需要你|交由你|由你负责|你负责|你来(?:做|改|写|实现|处理|决定|验证|测试|发布)|请先|先去|先做|先改|先查|先验证)/ },
    { kind: 'action-cn', re: /(?:执行|运行|测试|验证|发布|提交|推送|部署|实现|修复|编写|创建|新建|生成|下载|安装|检查|审计|排查|重构|更新|修改|改成|改为|增加|添加|删除|移除|上线|打包|编译|配置|调研|查找|搜索|检索|收集|整理|继续|重启|启动|停止|打开|看一下|看看|修复一下|处理一下)/ },
    { kind: 'deadline-cn', re: /(?:立即|马上|立刻|尽快|截止|到期|deadline|待授权|待批准|待确认|待取数|等待(?:你|授权|确认|审批|交付|结果)|等你|确认后|收到后|完成后|做完后|下一步|现在(?:就|去|开始)|先.{1,24}再)/i },
    { kind: 'request-en', re: /\b(?:please|help me|need you|you (?:must|should|need to|will)|go ahead|implement|fix|create|write|build|test|verify|run|execute|deploy|publish|submit|push|commit|download|install|check|audit|investigate|update|modify|remove|delete|add|continue|immediately|asap|deadline|waiting for|pending|next step|todo|to-do)\b/i },
    { kind: 'imperative-start', re: /^(?:先|把|将|用|打开|看|查|找|写|做|改|加|删|创建|新建|生成|检查|修复|测试|发布|提交|推送|运行|执行|安装|下载|继续|实现|完成|重启|启动|停止|删除|移除|更新|读取|列出|检查|验证|确保)/ },
  ],
  B: [
    { kind: 'completed', re: /(?:已经?|完成了|搞定了|修好了|通过了|成功了|上线了|发布了|写好了|做完了|结束了|已确认|已决定|已采用)|\b(?:done|completed|finished|resolved|implemented|published|released|passed|succeeded|decided)\b/i },
    { kind: 'artifact', re: /(?:[A-Za-z]:\\|\/(?:[\w.-]+\/)+[\w.-]+|[\w-]+\.(?:md|json|jsonl|mjs|cjs|js|ts|tsx|zip|tgz|png|jpe?g|pdf|docx?|xlsx?|yml|yaml|txt)\b|版本(?:号)?|version|校验|sha-?256|校验值|哈希|\bhash\b|文件|目录|路径|\brelease\b|\bcommit\b|\btag\b|产物|报告|文档|\bartifact\b)/i },
    { kind: 'decision', re: /(?:决定|采用|选用|结论|定为|定成|就这么定|用这个|就用|方案是|最终(?:选|用|定)|保持(?:用|为|在)?|已改成|已改为|已设为)/ },
  ],
  C: [
    { kind: 'background', re: /(?:背景(?:资料|信息|材料|参考)?|资料|长报告|报告|样本|示例|例子|推导|分析|论文|文章|仅供参考|参考信息|历史记录|原始日志|堆栈|traceback|stack trace)|\b(?:background|for reference|sample|derivation|evidence)\b/i },
  ],
  D: [
    { kind: 'discard', re: /(?:临时目录|临时文件|旧截图|旧图|旧日志|原始日志|试错(?:过程)?|试过|失败方案|失效方案|作废|已经过期|已过期|过期了|废弃|不用了|不需要了|算了|忽略(?:这个|这条|上面的)?|跳过|丢弃|删掉(?:这条|这个)?|取消(?:这个|之前的)?|不用管|不再需要|旧方案|旧数字|放弃)|(?:\b(?:scratch|obsolete|deprecated|superseded|ignore (?:this|that)|never ?mind|discard|drop this|temporary (?:file|dir|directory)|old screenshot|raw logs?)\b)/i },
  ],
}

/** A bare decision correction ("不要用旧方案了") is dismissal, not an enduring hard constraint. */
const TRANSIENT_NEGATION = /(?:不要|别|不用|不再|不再用|不要再用)\s*(?:用|使用|采用)?\s*(?:旧方案|旧版本?|旧数字|旧路径|旧端口|旧名字|旧模型|原来的|之前的|临时|试错|算了|旧的)/

/** Project/product hard nouns should not turn an innocent sentence such as "项目密码" into S. */
function hasS(clause) {
  if (TRANSIENT_NEGATION.test(clause)) return undefined
  for (const rule of RULES.S) {
    if (rule.re.test(clause)) return rule.kind
  }
  if (/(?:账号|账户|身份|角色|人设|权限)/.test(clause) && /(?:你的|你是|你叫|作为|始终|永远|任何情况下|不能|不得|只)/.test(clause)) return 'persona-permission'
  return undefined
}

export function splitAtomic(text) {
  return String(text ?? '')
    .split(/\r?\n+|(?<=[。！？!?；;])/)
    .map(s => s.replace(/^\s*(?:[-*+>]|\d+[.)、])\s*/, '').trim())
    .filter(Boolean)
}

export function gradeClause(clause) {
  const text = clause.trim()
  if (!text) return { grade: 'B', reason: '空片段；保守按可查结论处理', kind: 'empty' }
  if (hasS(text)) {
    const kind = hasS(text)
    return { grade: 'S', kind, reason: `命中「${kind}」：属于硬约束/权限/人设/关键否定，必须原文保留` }
  }
  for (const rule of RULES.D) if (rule.re.test(text)) return { grade: 'D', kind: rule.kind, reason: '对象是临时/过期/废弃/试错信息，默认移出重建上下文' }
  // Explicitly labelled background material is C even when it contains incidental words such as
  // “验证/测试/分析”. A direct imperative request keeps it actionable (A).
  const strongRequest = /^(?:请|先|把)|(?:请你|帮我|帮忙|麻烦你|需要你|请马上|请立刻|请立即|请先|请把|请将|立即|马上|立刻|尽快|务必|下一步|现在开始|现在去)|\b(?:please|help me|need you|immediately|asap|next step)\b/i
  const explicitlyBackground = /(?:仅供(?:背景)?参考|背景(?:资料|信息|材料|参考)|长报告|样本|示例|例子|推导|论文|文章|background material|for reference|sample|derivation)/i.test(text)
  if (explicitlyBackground && !strongRequest.test(text)) {
    return { grade: 'C', kind: 'background', reason: '明确标注为背景资料/样本/报告/参考材料，且没有直接行动请求；移出活跃正文并保留检索线索' }
  }
  // A completed announcement containing words like “发布/测试/修复” is a result, not a pending request.
  // An additional direct request/deadline keeps it actionable (A).
  if (RULES.B[0].re.test(text) && !/(?:请|帮我|帮忙|麻烦|需要你|马上|立刻|立即|尽快|继续|下一步|去执行|务必|不要)/.test(text)) {
    return { grade: 'B', kind: 'completed', reason: '命中「completed」：是已完成的结论/产物，保留一句结论与锚点' }
  }
  for (const rule of RULES.A) if (rule.re.test(text)) return { grade: 'A', kind: rule.kind, reason: `命中「${rule.kind}」：是当前要执行或等待的事项，保留状态与下一步` }
  for (const rule of RULES.B) if (rule.re.test(text)) return { grade: 'B', kind: rule.kind, reason: `命中「${rule.kind}」：是可查产物/结论/已完成决定，保留一句结论与锚点` }
  for (const rule of RULES.C) if (rule.re.test(text)) return { grade: 'C', kind: rule.kind, reason: '属于背景、样本、推导或长材料，默认移出并保留检索线索' }
  if (text.length >= 280 || (text.match(/https?:\/\//g) || []).length >= 2 || /```/.test(text)) {
    return { grade: 'C', kind: 'long-or-link-heavy', reason: '长材料/链接集合，作为背景情报处理并留下检索线索' }
  }
  return { grade: 'B', kind: 'unknown-conservative', reason: '未发现更强信号；不确定时保守保留结论与锚点，不静默丢弃' }
}

const SUBJECT_ALIASES = new Map(Object.entries({
  port: '端口', 端口号: '端口', 端口: '端口',
  model: '模型', 模型: '模型',
  version: '版本', 版本号: '版本', 版本: '版本',
  path: '路径', 路径: '路径', 目录: '目录', 文件夹: '目录', 保存位置: '保存位置', 保存目录: '保存位置',
  color: '颜色', 颜色: '颜色', theme: '主题', 主题: '主题',
  name: '名称', 名称: '名称', 名字: '名称', filename: '文件名', 文件名: '文件名',
  repo: '仓库', 仓库: '仓库', repository: '仓库', branch: '分支', 分支: '分支', tag: '标签', 标签: '标签',
  threshold: '阈值', 阈值: '阈值', budget: '预算', 预算: '预算', deadline: '截止时间', 截止时间: '截止时间', 截止: '截止时间',
  owner: '负责人', 负责人: '负责人', provider: '提供商', 提供商: '提供商', endpoint: '地址', 地址: '地址', host: '主机', 主机: '主机', url: '地址',
  plan: '方案', 方案: '方案', format: '格式', 格式: '格式', language: '语言', 语言: '语言', 语言版本: '语言',
}))

function cleanValue(value) {
  return String(value ?? '').trim().replace(/^[`"'“”‘’\[(]+|[`"'“”‘’\])]+$/g, '').replace(/[。.!！?？,，;；]+$/g, '').slice(0, 100)
}
function canonicalSubject(raw) {
  const s = String(raw ?? '').trim().toLowerCase().replace(/^[的\s]+/g, '')
  return SUBJECT_ALIASES.get(s) ?? SUBJECT_ALIASES.get(s.replace(/\s+/g, '')) ?? null
}

/** Extract explicit, finite subject→value decisions. This deliberately avoids guessing from arbitrary prose. */
export function extractDecisions(text) {
  const out = []
  const seen = new Set()
  const push = (rawSubject, rawValue, verb) => {
    const subject = canonicalSubject(rawSubject)
    const value = cleanValue(rawValue)
    if (!subject || !value || value.length > 80) return
    const k = `${subject}\u0000${value}`
    if (seen.has(k)) return
    seen.add(k)
    out.push({ subject, value, verb })
  }
  const zh = /(端口号?|模型|版本号?|保存位置|保存目录|目录|文件夹|路径|颜色|主题|文件名|名字|名称|仓库|分支|标签|阈值|预算|截止时间|负责人|提供商|地址|主机|方案|格式|语言)\s*(改为|改成|换成|设置为|设为|定为|定成|采用|选用|使用|用|为|是|=|＝|:|：)\s*([^\s，。；;,.!?！？]{1,80})/g
  for (const m of text.matchAll(zh)) {
    // "必须用/只能用" are constraints, not superseding ordinary preference decisions.
    if (/(?:必须|只能|只准|仅限|不得|不能|禁止|不要|别)\s*$/.test(text.slice(Math.max(0, m.index - 4), m.index))) continue
    push(m[1], m[3], m[2])
  }
  const en = /\b(port|model|version|path|directory|folder|color|theme|name|filename|repo|repository|branch|tag|threshold|budget|deadline|owner|provider|endpoint|host|url|plan|format|language)\s*(?:=|:|to|as)\s*([^\s,.;!?]{1,80})/gi
  for (const m of text.matchAll(en)) {
    const before = text.slice(Math.max(0, m.index - 8), m.index)
    if (/(?:not|never|don['’]t|must not|cannot|can['’]t)\s*$/i.test(before)) continue
    push(m[1], m[2], 'set')
  }
  const enChange = /\b(?:set|change|switch)\s+(?:the\s+)?(port|model|version|path|directory|color|theme|name|repo|branch|tag|threshold|budget|deadline|owner|provider|endpoint|host|url|plan|format|language)\s+(?:to|as)\s+([^\s,.;!?]{1,80})/gi
  for (const m of text.matchAll(enChange)) push(m[1], m[2], 'set')
  return out
}

function cancelledSubjects(text) {
  const subjects = []
  const patterns = [
    /(?:取消|作废|废止|不再采用|不再用|不用了|放弃|删掉)(?:这个|那个|之前的)?(端口号?|模型|版本号?|保存位置|保存目录|目录|文件夹|路径|颜色|主题|文件名|名字|名称|仓库|分支|标签|阈值|预算|截止时间|负责人|提供商|地址|主机|方案|格式|语言)/g,
    /(端口号?|模型|版本号?|保存位置|保存目录|目录|文件夹|路径|颜色|主题|文件名|名字|名称|仓库|分支|标签|阈值|预算|截止时间|负责人|提供商|地址|主机|方案|格式|语言)[^，。\n]{0,8}(?:作废|取消|不用了|不再用|放弃|不要了)/g,
    /\b(?:cancel|drop|abandon|forget|discard)\s+(?:the\s+)?(port|model|version|path|directory|color|theme|name|repo|branch|tag|threshold|budget|deadline|owner|provider|endpoint|host|url|plan|format|language)\b/gi,
  ]
  for (const re of patterns) for (const m of text.matchAll(re)) {
    const subject = canonicalSubject(m[1])
    if (subject && !subjects.includes(subject)) subjects.push(subject)
  }
  return subjects
}

/**
 * Grade all trusted user inputs in order and apply supersession between explicit decisions.
 * @param inputs {{id:string,seq:number|null,time:number,text:string}[]} already-filtered trusted input records
 */
export function analyzeInputs(inputs) {
  const entries = []
  const decisions = []
  for (const input of inputs) {
    const raw = String(input.text ?? input.rawText ?? '')
    const scrubbed = redactSecrets(raw)
    const text = scrubbed.text
    const subitems = splitAtomic(text).slice(0, 40).map((clause) => {
      const result = gradeClause(clause)
      return { excerpt: clause.slice(0, 180), grade: result.grade, kind: result.kind, reason: result.reason }
    })
    if (subitems.length === 0) subitems.push({ excerpt: '（仅附件，无正文）', grade: 'B', kind: 'attachment-only', reason: '只有附件引用：保留结论与入口，不读取/执行附件内容' })
    const whole = gradeClause(text)
    if (whole.grade === 'C' && whole.kind === 'background') {
      // Long reference material may contain code/URLs that look like action keywords locally.
      // The whole message is explicitly background, so its atomic clauses must not promote it to A.
      for (const s of subitems) { s.grade = 'C'; s.kind = 'background'; s.reason = whole.reason }
    }
    if ([...text].length >= 280 && subitems.every(s => s.grade === 'B' && ['unknown-conservative', 'attachment-only'].includes(s.kind))) {
      for (const s of subitems) { s.grade = 'C'; s.kind = 'long-material'; s.reason = '长材料没有更强行动/硬约束信号，按背景情报移出并留检索线索' }
    }
    let top = 'D'
    for (const s of subitems) if (GRADE_RISK[s.grade] > GRADE_RISK[top]) top = s.grade
    const winning = subitems.filter(s => s.grade === top)
    const counts = {}
    for (const s of subitems) counts[s.grade] = (counts[s.grade] || 0) + 1
    const found = extractDecisions(text)
    const cancelled = cancelledSubjects(text)
    const item = {
      ...input,
      displayText: text,
      sensitive: scrubbed.redacted,
      redactionKinds: scrubbed.kinds,
      auto: {
        grade: top,
        reason: winning[0]?.reason ?? '无信号，保守处理',
        reasons: [...new Set(winning.map(s => s.reason))],
        counts,
        subitems,
        decisions: found,
        cancelledSubjects: cancelled,
        supersededBy: null,
        historical: false,
      },
    }
    entries.push(item)
    for (const decision of found) {
      const prev = [...decisions].reverse().find(d => d.subject === decision.subject && d.value !== decision.value)
      if (prev) {
        const old = entries.find(e => e.id === prev.id)
        if (old && !old.auto.supersededBy) {
          old.auto.supersededBy = { id: item.id, seq: item.seq, time: item.time, value: decision.value, subject: decision.subject }
        }
        for (let i = decisions.length - 1; i >= 0; i--) if (decisions[i].subject === decision.subject) decisions.splice(i, 1)
      }
      decisions.push({ ...decision, id: item.id, seq: item.seq, time: item.time })
    }
    for (const subject of cancelled) {
      const prev = [...decisions].reverse().find(d => d.subject === subject)
      if (prev) {
        const old = entries.find(e => e.id === prev.id)
        if (old && !old.auto.supersededBy) old.auto.supersededBy = { id: item.id, seq: item.seq, time: item.time, value: null, subject, cancelled: true }
        for (let i = decisions.length - 1; i >= 0; i--) if (decisions[i].subject === subject) decisions.splice(i, 1)
      }
    }
  }
  for (const entry of entries) {
    if (!entry.auto.supersededBy) continue
    const sup = entry.auto.supersededBy
    entry.auto.originalGrade = entry.auto.grade
    entry.auto.historical = true
    entry.auto.grade = 'B'
    entry.auto.reason = `决定「${sup.subject}」已被较新的用户输入取代${sup.cancelled ? '（已取消）' : `（新值：${sup.value}）`}，降为历史结论，不再生效`
    entry.auto.reasons = [entry.auto.reason]
    entry.auto.counts = { ...entry.auto.counts, B: (entry.auto.counts.B || 0) + 1 }
  }
  return entries
}

/** Apply one manual override record. Empty/absent overrides fall back to automatic judgment. */
export function effectiveEntry(entry, annotation) {
  const manualGrade = annotation?.grade && GRADES.includes(annotation.grade) ? annotation.grade : null
  const note = typeof annotation?.note === 'string' && annotation.note.trim() ? annotation.note.trim() : ''
  return {
    grade: manualGrade ?? entry.auto.grade,
    source: manualGrade ? 'manual' : 'auto',
    manualGrade,
    note,
    historical: manualGrade ? false : entry.auto.historical === true,
    supersededBy: entry.auto.supersededBy ?? null,
    updatedAt: annotation?.updatedAt ?? null,
    history: Array.isArray(annotation?.history) ? annotation.history.slice(-8) : [],
  }
}
