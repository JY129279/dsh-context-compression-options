/* 上下文压缩选项 — DSH 0.4 Client plugin. Plain ModuleLoader factory (no Harness private imports). */
window.__ModuleLoader__.load({
  id: 'dsh-context-compression-options',
  factory(require) {
    'use strict'
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useReducer, useCallback, useMemo } = React
    const PACKAGE = 'dsh-context-compression-options'
    const NS = 'context-compression-options'
    const API = '/api/context-compression-options'
    const TITLE = '上下文压缩选项'
    const GRADES = ['S', 'A', 'B', 'C', 'D']
    const LABEL_OPACITY_KEY = 'dsh-context-compression-options.label-opacity'
    const LABEL_OPACITY_MIN = 20
    const LABEL_OPACITY_MAX = 100
    const LABEL_OPACITY_DEFAULT = 100
    /** Accept only the slider's own numeric range; corrupt or out-of-range storage falls back safely. */
    function clampLabelOpacity(value) {
      if (value === null || value === undefined || value === '') return LABEL_OPACITY_DEFAULT
      const number = Number(value)
      if (!Number.isFinite(number)) return LABEL_OPACITY_DEFAULT
      return Math.min(LABEL_OPACITY_MAX, Math.max(LABEL_OPACITY_MIN, Math.round(number)))
    }
    function readLabelOpacity(storage) {
      try { return clampLabelOpacity(storage?.getItem(LABEL_OPACITY_KEY)) } catch { return LABEL_OPACITY_DEFAULT }
    }
    function persistLabelOpacity(storage, value) {
      try { storage?.setItem(LABEL_OPACITY_KEY, String(clampLabelOpacity(value))) } catch {}
    }
    function browserLabelStorage() {
      try { return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null } catch { return null }
    }
    // One local preference shared by every grade card in every conversation on this machine.
    const labelOpacity = createStore(readLabelOpacity(browserLabelStorage()))
    function setLabelOpacity(value) {
      const next = clampLabelOpacity(value)
      persistLabelOpacity(browserLabelStorage(), next)
      labelOpacity.set(next)
      return next
    }
    const GRADE_HELP = {
      S: '必须留下 · 原文逐字',
      A: '当前要行动 · 原文摘录 + 用户备注',
      B: '可查产物 · 一句结论 + 归档位置',
      C: '背景情报 · 移出正文留线索',
      D: '不保留 · 不进重建上下文',
    }
    // Hover-card wording. "level" is an ordinal tier (not a measured compression ratio).
    const GRADE_RETENTION = {
      S: { level: 5, label: '原文级', summary: '逐字保留', detail: '完整原文直通重建卡，不改写、不摘要；这是最高保留程度。' },
      A: { level: 4, label: '原文摘录级', summary: '原文摘录 + 用户备注', detail: '保留当前行动的原文摘录（最多 1200 字符，超出截短）与用户备注；不自动推断状态、触发条件、下一步或负责人。归档位置是插件回查会话日志的标记，不是模型可直接打开的文件。' },
      B: { level: 3, label: '结论级', summary: '一句结论 + 归档位置', detail: '有效 B 写一句结论（最多 180 字符）、可选备注（最多 400 字符）和归档位置；历史 B 只留降级结论（最多 140 字符）和归档位置。属可选项，预算不足会省略。' },
      C: { level: 2, label: '线索级', summary: '短线索 + 归档位置', detail: '移出活跃正文，只留最多 72 字符的检索线索和归档位置；需要时由插件回到原始会话日志定位。属可选项，预算不足会省略。' },
      D: { level: 0, label: '不保留', summary: '0 字符写入重建卡', detail: '不进入重建上下文，只记录已排除的条数；原始 DSH 会话日志和独立存档不会因此被删除。' },
    }

    const zh = {
      tabTitle: '上下文压缩选项', subtitle: '本地优先 · 按丢失后的损失排序 · 不是模型摘要',
      ranking: '重要等级榜', archive: '压缩前存档', refresh: '刷新', refreshNow: '立即刷新',
      autoUpdate: '实时追加', loading: '正在读取会话日志…', empty: '该会话还没有来自用户的输入。',
      boardNote: '一行一条可信用户输入（要求、追问、纠正、排队输入、附件消息）。助手回复、工具结果、系统提示与其他代理消息不列入。',
      auto: '自动', manual: '手动', effective: '生效', expand: '展开选项', collapse: '收起选项', locate: '定位该输入并转跳到该轮对话',
      labelOpacity: '黑色蒙版不透明度', labelOpacityHint: '拖动即可实时调整所有等级悬停标签的纯黑蒙版：只改变背景透出程度，文字保持不透明；100% 为纯黑不透明，数值越小越透，设置自动保存在本机。', labelOpacityValue: '黑色蒙版不透明度 {value}%', resetOpacity: '恢复默认', labelOpacityResetHint: '恢复为 100%（纯黑不透明）', labelOpacityDefaultHint: '当前已是默认 100%（纯黑不透明）',
      autoGrade: '自动定级', reason: '理由', subitems: '细分条目', note: '手动备注（可选）', notePlaceholder: '可补充负责人、截止时间或定级理由；留空沿用自动。',
      saveNote: '保存备注', saved: '已保存', saving: '保存中…', resetAuto: '恢复自动判定', autoFallback: '留空沿用自动判定',
      manualHint: '修改即时保存并保留时间；只影响下一次压缩重建，不追溯改写已经生成的摘要或恢复卡。', updatedAt: '最近改动', never: '尚未手动改动',
      queued: '排队中', active: '活跃原文', compacted: '已被压缩 · 卡片中仍生效', rolledBack: '已回退 · 不再进入模型', sensitive: '已脱敏显示',
      anchor: '稳定消息身份', seq: '序号', emptyArchive: '该会话还没有插件冻结的压缩前快照。下一次压缩真正执行前会先在这里留档。',
      archiveNote: '这里只列本插件实际冻结、独立校验的副本。原生压缩快照不会冒充可回退；查看存档不会自动续期。', checksum: 'SHA-256', size: '大小', messages: '活跃消息数', expires: '到期时间', versionSeq: '序号', created: '冻结时间', kind: '类型', outcome: '状态', viewRaw: '只读查看原文', download: '下载原件', extend: '延期', days: '天', rollback: '原地回退', expired: '已到期', due: '即将到期', notRecoverable: '仅只读（不可回退）', verifyOk: '校验通过', verifyBad: '校验异常', freeDays: '自定义延期天数', close: '关闭',
      rollbackTitle: '确认原地回退', rollbackTo: '恢复到时点', afterRecords: '以下记录不再进入模型上下文，但原始记录仍保留可见：', inputs: '用户输入', replies: '助手回复', toolCalls: '工具调用', toolResults: '工具结果', other: '其他记录', warning: '警告：外部副作用（写文件、执行命令、发送消息、Git 提交、发布等）不会撤销；不会自动重跑任务或重发被移出的输入。回退前会再冻结当前状态为安全副本，失败保持原状态；同一会话身份、标题、工作区不变，不新建分支，原始追加日志不改写。',
      cancel: '取消', confirmRollback: '确认回退（先冻结安全副本）', rollingBack: '回退中…', rollbackDone: '已回退，安全副本已保留。', rollbackBlocked: '当前不可回退', blocked: '禁止回退',
      cleanTitle: '清理到期快照副本', cleanBody: '只删除本插件的外置快照副本和回退索引；不会删除原始会话、已回到会话的上下文或其他快照。', confirmClean: '确认清理副本',
      deleteAll: '删除全部备份', deleteAllTitle: '删除全部过往备份', deleteAllConfirm: '确认删除全部备份', deleting: '删除中…',
      deleteAllSessionBody: '将删除当前对话的全部外置快照副本和索引记录，包括未到期、仍可回退的备份。原始 DSH 会话日志和当前上下文不会删除；删除后无法再查看或回退这些快照。',
      deleteAllAllBody: '将删除本插件全部对话的外置快照副本和索引记录，包括未到期、仍可回退的备份。原始 DSH 会话日志和当前上下文不会删除；删除后无法再查看或回退这些快照。',
      deleteAllDone: '已删除 {count} 份过往备份；原始会话与当前上下文未受影响。',
      deleteAllPartial: '已删除 {count} 份，仍有 {failed} 份未删除；请刷新列表后重试。',
      deleteAllCount: '将删除 {count} 份快照副本。',
      noticeTitle: '快照到期提醒', noticeExpired: '已到期（应用关闭期间错过的提醒也在这里列出）', noticeDue: '即将到期', remindHint: '请选择延期或清理；到期不会静默删除。查看和回退不会自动续期。', extendExpiredAll: '到期项全部延期', cleanExpiredAll: '清理全部到期项', snooze: '稍后提醒（24 小时）', snoozeNeed: '已到期项请选择延期或清理。', extendFailed: '操作失败', noticeReturn: '查看存档',
      backToBoard: '返回重要等级榜', locating: '正在切回对话、加载历史并定位…', locateOk: '已将该输入滚动到可见位置并短暂高亮。', locateUnavailable: '该输入仍在排队，尚未进入正式对话视图，暂时无法定位。', locateCompacted: '原始记录仍在，但该输入不在当前对话的活跃视图（已被压缩或回退），无法高亮。', locateFailed: '定位失败：所需历史未能渲染；原始记录未受影响。', locateOffscreen: '定位未完成：找到了该输入，但对话视图未能把它滚入可见区域；原始记录未受影响。', locatorHeading: '输入定位', keepState: '返回后保留榜单子页、展开项和滚动位置。',
      version: '版本', checkUpdate: '检查更新', checkingUpdate: '检查中…', updateAvailable: '立即热更新', downloadingUpdate: '下载校验中…', updatingNow: '正在热更新…', upToDate: '已是最新版本', updateDone: '已热更新，无需重启', updateRestart: '重启后生效', updateFailed: '更新未完成', updateDisabled: '热更新未启用', hotUpdateTitle: '热更新', hotUpdateDesc: '从本项目的官方 GitHub Release 获取稳定版：核对 SHA-256 与包身份，再由 DSH 官方插件管理器和 HMR 加载新版。更新不删除会话、标注或快照，也不改动手动快照目录设置。', updateFound: '发现新版本，可点击「立即热更新」。', updateChecking: '正在查询官方 GitHub Release…', updateQueued: '已开始后台下载校验；通过后会自动热更新，请保持 DSH 运行。',
      settingsTitle: '上下文压缩选项 · 设置', settingsDesc: '管理本插件外置快照的保存位置、默认保存期与提前提醒。这里的快照不是 DSH 原生压缩存档。', currentPath: '当前生效的绝对路径', writable: '可写', notWritable: '不可写', changePath: '修改快照文件保存位置', directoryMode: '修改目录时如何处理旧快照', keepOld: '保留旧目录引用：旧快照继续从旧绝对路径读取，仅新快照写入新目录', migrate: '迁移现有快照：逐份校验复制到新目录并更新引用，旧目录副本保留为备份，不删除', defaultDays: '新快照默认保存天数', leadHours: '到期前提前提醒（小时）', saveSettings: '验证并保存设置', settingsSaved: '设置已保存并持久化；重启后生效。', settingsFailed: '保存失败，原设置与旧引用保持不变：', pathHint: '目录必须为绝对路径；修改时会在新目录真实写入探针，验证失败保留原设置。', settingsNote: '插件状态位于 DSH_HOME 内，不写主 profile 的 cordis.patch.yml，不保存任何 API 密钥。', resetDefaultPath: '填入默认目录', invalidDays: '保存天数须为 1–3650 的整数', invalidLead: '提前提醒须为 1–720 小时', autoEnabled: '自动压缩后端', on: '已接管', off: '手动',
      memoryOnly: '以下内容仅本地显示，快照与榜单中的密钥样式值已脱敏。', status: '最近一次压缩决策', noStatus: '尚无压缩决策；触发条件满足或手动 /compact 时才会冻结并接管。', budget: '重建预算', tail: '近期原文尾窗', sourceTokens: '被替换范围', cardTokens: '重建卡估算', mode: '模式',
      backendLabel: '根压缩服务',
    }
    const en = { tabTitle: 'Context compression options', ranking: 'Priority board', archive: 'Pre-compression archive', refresh: 'Refresh', refreshNow: 'Refresh now', auto: 'Auto', manual: 'Manual', expand: 'Expand options', collapse: 'Collapse options', locate: 'Locate this input in the conversation', note: 'Manual note (optional)', saveNote: 'Save note', resetAuto: 'Restore automatic grading', close: 'Close', cancel: 'Cancel', rollback: 'Rollback in place', deleteAll: 'Delete all backups', deleteAllTitle: 'Delete all past backups', deleteAllConfirm: 'Delete all backups', deleting: 'Deleting…', deleteAllSessionBody: 'Deletes every external snapshot and index entry for this conversation, including unexpired recoverable backups. DSH session logs and the current context stay untouched; deleted snapshots can no longer be viewed or rolled back.', deleteAllAllBody: 'Deletes every external snapshot and index entry for all conversations, including unexpired recoverable backups. DSH session logs and the current context stay untouched; deleted snapshots can no longer be viewed or rolled back.', deleteAllDone: 'Deleted {count} past backups; the original session and current context are untouched.', deleteAllPartial: 'Deleted {count}; {failed} could not be deleted. Refresh the list and retry.', deleteAllCount: '{count} snapshot copies will be deleted.', settingsTitle: 'Context compression options · Settings', checkUpdate: 'Check for updates', updateAvailable: 'Install update now', updatingNow: 'Updating…', updateDone: 'Updated — no restart needed', updateRestart: 'Restart required', updateFailed: 'Update not completed', hotUpdateTitle: 'Hot update', hotUpdateDesc: 'Checks the official GitHub Release, verifies SHA-256 and package identity, then asks DSH Plugin Manager and HMR to load the new version without restarting.', labelOpacity: 'Black mask opacity', labelOpacityValue: 'Black mask opacity {value}%', resetOpacity: 'Reset', labelOpacityResetHint: 'Restore to 100% (solid black)', labelOpacityDefaultHint: 'Already at the default 100% (solid black)', labelOpacityHint: 'Drag to adjust the pure-black backdrop mask on every grade hover label. Only the background transparency changes; text stays opaque. 100% is solid black; lower values reveal more underneath. Saved locally.' }
    const tr = (key) => (zh[key] ?? en[key] ?? key)

    function createStore(value) {
      let state = value
      const listeners = new Set()
      return {
        get: () => state,
        set(next) { state = typeof next === 'function' ? next(state) : next; for (const fn of [...listeners]) fn() },
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
      }
    }
    function useSync(store) {
      const [, force] = useReducer(x => x + 1, 0)
      useEffect(() => store.subscribe(force), [store])
      return store.get()
    }
    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
    const fmtTime = (ms) => { try { return new Date(ms).toLocaleString('zh-CN', { hour12: false }) } catch { return String(ms) } }
    const shortTime = (ms) => { try { return new Date(ms).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) } catch { return '' } }
    const bytes = (n) => { if (!Number.isFinite(n)) return '—'; if (n < 1024) return `${n} B`; if (n < 1048576) return `${(n / 1024).toFixed(1)} KiB`; return `${(n / 1048576).toFixed(2)} MiB` }
    const shortHash = (s) => s ? `${s.slice(0, 12)}…${s.slice(-8)}` : '—'
    function errText(error) { return error?.message || String(error) }

    async function api(path, options = {}) {
      const response = await fetch(API + path, {
        method: options.method ?? 'GET', credentials: 'same-origin', cache: 'no-store',
        headers: options.body === undefined ? undefined : { 'content-type': 'application/json' },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      })
      let value
      try { value = await response.json() } catch { throw Object.assign(new Error(`Host API HTTP ${response.status}：非 JSON 响应`), { code: `HTTP_${response.status}` }) }
      if (!response.ok || value?.ok === false) {
        const error = new Error(value?.error?.message ?? `HTTP ${response.status}`)
        error.code = value?.error?.code ?? `HTTP_${response.status}`
        error.details = value?.error?.details ?? null
        throw error
      }
      return value
    }

    /** Locate checks use the real scrollport geometry, never the optimistic click state. */
    function findScrollParent(element, doc = document) {
      const view = doc?.defaultView || window
      for (let node = element?.parentElement; node && node !== doc?.body && node !== doc?.documentElement; node = node.parentElement) {
        try {
          const style = view.getComputedStyle(node)
          if (/(auto|scroll|overlay)/.test(style.overflowY || '') && node.scrollHeight > node.clientHeight + 1) return node
        } catch {}
      }
      return null
    }
    function messageVisibleInViewport(target, scroller, win = window) {
      try {
        if (!target?.isConnected) return false
        const r = target.getBoundingClientRect()
        if (!(r.height > 1 && r.width > 1)) return false
        const s = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: win.innerHeight || Infinity, height: win.innerHeight || Infinity }
        const overlap = Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top)
        const needed = Math.min(r.height, s.height || r.height) * 0.75
        return overlap >= needed && r.bottom > 0 && r.top < (win.innerHeight || Infinity)
      } catch { return false }
    }
    function nextPaint(win = window) {
      return new Promise(resolve => {
        try { if (typeof win.requestAnimationFrame === 'function') { win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)); return } } catch {}
        setTimeout(resolve, 32)
      })
    }
    /**
     * DSH Chat owns bottom-follow and may override a programmatic scroll while it still follows
     * the tail. Send the same wheel intent a reader would, then position the native scrollport
     * and require the real target rectangle to overlap its viewport before reporting success.
     */
    async function revealLocatedMessage(target, { win = window, doc = document } = {}) {
      const scroller = findScrollParent(target, doc)
      if (!scroller) return { visible: messageVisibleInViewport(target, null, win), method: 'no-scroller' }
      let attempts = 0
      for (; attempts < 6; attempts++) {
        if (messageVisibleInViewport(target, scroller, win)) return { visible: true, method: attempts === 0 ? 'already-visible' : 'scrolled', attempts }
        const s = scroller.getBoundingClientRect()
        const r = target.getBoundingClientRect()
        try {
          const Wheel = win.WheelEvent || win.MouseEvent
          if (typeof Wheel === 'function') scroller.dispatchEvent(new Wheel('wheel', { bubbles: true, cancelable: true, deltaY: r.top < s.top ? -120 : 120, deltaMode: 0 }))
        } catch {}
        const delta = r.top + r.height / 2 - (s.top + s.height / 2)
        const before = scroller.scrollTop
        scroller.scrollTop = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, before + delta))
        await nextPaint(win)
        if (messageVisibleInViewport(target, scroller, win)) return { visible: true, method: 'scrolled', attempts: attempts + 1 }
      }
      return { visible: false, method: 'not-visible', attempts, scroller }
    }

    const overlay = createStore({ notices: { expired: [], due: [], count: 0 }, locator: null })
    async function reloadNotices() {
      try { const n = await api('/notices'); overlay.set(s => ({ ...s, notices: n })); return n } catch { return null }
    }
    function setLocator(value) { overlay.set(s => ({ ...s, locator: value })) }

    const CSS = `
.cco-root{height:100%;overflow:auto;box-sizing:border-box;padding:22px 28px 64px;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:14px;line-height:1.55}
.cco-inner{max-width:1160px;margin:0 auto}
.cco-title{margin:0 0 4px;font-size:22px;line-height:1.3;font-weight:650;letter-spacing:.01em}
.cco-sub{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px}
.cco-head{display:flex;gap:16px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;margin-bottom:16px}
.cco-chips{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.cco-chip{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);font-size:12px;line-height:1.6;white-space:nowrap;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.cco-chip.gS{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,var(--dsw-alias-bg-layer-1))}
.cco-chip.gA{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-layer-1))}
.cco-chip.gB{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 9%,var(--dsw-alias-bg-layer-1))}
.cco-chip.gC{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 9%,var(--dsw-alias-bg-layer-1))}
.cco-chip.gD{color:var(--dsw-alias-label-caption);background:var(--dsw-alias-bg-layer-2)}
.cco-chip.queued{color:var(--dsw-alias-state-warn-primary)}
.cco-chip.manual{color:var(--dsw-alias-brand-primary)}
.cco-chip.bad{color:var(--dsw-alias-state-error-primary)}
.cco-grade-wrap{position:relative;display:inline-flex}
.cco-grade-trigger{font:inherit;font-size:12px;line-height:1.6;cursor:help;appearance:none;transition:box-shadow .12s ease,filter .12s ease}
.cco-grade-trigger:hover,.cco-grade-trigger[aria-expanded="true"]{filter:brightness(1.04);box-shadow:0 0 0 2px color-mix(in srgb,currentColor 21%,transparent)}
.cco-grade-trigger:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.cco-grade-pop{display:none;position:absolute;z-index:9400;top:100%;left:0;width:min(540px,calc(100vw - 48px));padding-top:8px;box-sizing:border-box;text-align:left;white-space:normal;cursor:auto}
.cco-grade-wrap.open .cco-grade-pop{display:block}
.cco-grade-card{--cco-ret-accent:var(--dsw-alias-label-secondary);--dsw-alias-label-primary:#f5f7fb;--dsw-alias-label-secondary:#c9d1dd;--dsw-alias-label-caption:#a8b3c4;--dsw-alias-border-l1:rgba(255,255,255,.2);--dsw-alias-border-l2:rgba(255,255,255,.32);--dsw-alias-bg-layer-1:rgba(255,255,255,.065);--dsw-alias-bg-layer-2:rgba(255,255,255,.1);--dsw-alias-brand-primary:#8ab4ff;--dsw-alias-state-error-primary:#ff9b9b;--dsw-alias-state-success-primary:#6fdcb0;--dsw-alias-state-warn-primary:#ffc46b;max-height:min(520px,calc(100vh - 170px));overflow:auto;overscroll-behavior:contain;background-color:#000;background-color:rgba(0,0,0,var(--cco-mask-opacity,1));color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;padding:14px 15px;box-shadow:0 14px 42px color-mix(in srgb,var(--dsw-alias-label-primary) 17%,transparent);font-size:13px;line-height:1.55;font-weight:400;opacity:1;transition:background-color .08s linear}
.cco-label-style{display:flex;align-items:center;gap:5px 8px;flex-wrap:wrap;margin:-2px 0 10px;padding:0 0 8px;border-bottom:1px dashed var(--dsw-alias-border-l1);font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.cco-label-style-name{font-weight:600;white-space:nowrap}
.cco-label-style input[type=range]{appearance:auto;flex:1 1 120px;min-width:100px;height:18px;margin:0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.cco-label-style input[type=range]:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:4px}
.cco-label-style-value{min-width:3.1em;text-align:right;font-weight:650;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.cco-label-style-reset{appearance:none;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:11.5px;line-height:1.5;padding:1px 4px;border-radius:5px;cursor:pointer;white-space:nowrap}
.cco-label-style-reset:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);text-decoration:underline}
.cco-label-style-reset:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.cco-label-style-reset:disabled{color:var(--dsw-alias-label-caption);cursor:default}
.cco-grade-card.gS{--cco-ret-accent:var(--dsw-alias-state-error-primary)}
.cco-grade-card.gA{--cco-ret-accent:var(--dsw-alias-brand-primary)}
.cco-grade-card.gB{--cco-ret-accent:var(--dsw-alias-state-success-primary)}
.cco-grade-card.gC{--cco-ret-accent:var(--dsw-alias-state-warn-primary)}
.cco-grade-card.gD{--cco-ret-accent:var(--dsw-alias-label-caption)}
.cco-ret-head{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;margin-bottom:7px}
.cco-ret-title{font-weight:650;font-size:14px;color:var(--cco-ret-accent)}
.cco-ret-total{font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.cco-ret-degree{display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary)}
.cco-ret-meter{display:inline-flex;gap:3px;align-items:center}
.cco-ret-meter i{display:inline-block;width:15px;height:6px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);box-sizing:border-box}
.cco-ret-meter i.on{background:var(--cco-ret-accent);border-color:var(--cco-ret-accent)}
.cco-ret-level{font-weight:650;color:var(--cco-ret-accent)}
.cco-ret-desc{margin:5px 0 10px;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.6}
.cco-ret-summary{display:flex;align-items:center;gap:5px 10px;flex-wrap:wrap;margin:0 0 9px;padding:6px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-size:12px;color:var(--dsw-alias-label-secondary);font-weight:500}
.cco-ret-summary strong{color:var(--dsw-alias-label-primary);font-weight:650}
.cco-ret-warn{color:var(--dsw-alias-state-warn-primary)}
.cco-ret-list{display:grid;gap:8px}
.cco-ret-item{min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:8px 10px 9px;background:var(--dsw-alias-bg-layer-1)}
.cco-ret-item.omitted,.cco-ret-item.excluded{border-style:dashed;background:var(--dsw-alias-bg-layer-2)}
.cco-ret-item-head{display:flex;align-items:center;justify-content:space-between;gap:6px 10px;flex-wrap:wrap;margin-bottom:5px;font-size:11.5px;color:var(--dsw-alias-label-caption)}
.cco-ret-item-id{font-weight:600;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.cco-ret-badge{padding:0 6px;border-radius:999px;border:1px solid color-mix(in srgb,var(--cco-ret-accent) 38%,var(--dsw-alias-border-l1));color:var(--cco-ret-accent);background:color-mix(in srgb,var(--cco-ret-accent) 8%,var(--dsw-alias-bg-layer-1));font-size:11px;line-height:1.65;white-space:nowrap}
.cco-ret-item.omitted .cco-ret-badge,.cco-ret-item.excluded .cco-ret-badge{color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.cco-ret-text{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;font:inherit;font-size:13px;line-height:1.65;color:var(--dsw-alias-label-primary)}
.cco-ret-note{margin-top:6px;padding-top:6px;border-top:1px dashed var(--dsw-alias-border-l1);white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary);font-size:12px}
.cco-ret-redact{margin-top:6px;color:var(--dsw-alias-state-warn-primary);font-size:11.5px}
.cco-ret-empty{color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.6}
.cco-ret-ident{margin-top:5px;color:var(--dsw-alias-label-caption);font-size:12px;line-height:1.55;overflow-wrap:anywhere}
.cco-ret-anchor{margin-top:4px;color:var(--dsw-alias-label-caption);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;overflow-wrap:anywhere}
.cco-ret-none{margin:2px 0 0;color:var(--dsw-alias-label-secondary);font-size:12.5px;font-style:italic}
.cco-ret-foot{margin-top:10px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.65}
.cco-ret-foot.bad{color:var(--dsw-alias-state-error-primary)}
.cco-subtabs{display:flex;gap:4px;border-bottom:1px solid var(--dsw-alias-border-l1);margin:0 0 14px}
.cco-subtab{appearance:none;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-weight:550;padding:9px 14px 10px;cursor:pointer;border-radius:8px 8px 0 0}
.cco-subtab:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.cco-subtab.active{color:var(--dsw-alias-brand-primary);border-bottom-color:var(--dsw-alias-brand-primary)}
.cco-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.35;padding:6px 11px;border-radius:8px;cursor:pointer;white-space:nowrap;text-decoration:none;box-sizing:border-box}
.cco-btn:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.cco-btn:disabled{opacity:.48;cursor:not-allowed}
.cco-btn.primary{background:#2563eb;border-color:#2563eb;color:#ffffff;font-weight:600}
.cco-btn.primary:hover{border-color:#1d4ed8;background:#1d4ed8;color:#ffffff}
.cco-btn.danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,var(--dsw-alias-border-l1))}
.cco-btn.sm{font-size:12px;padding:4px 8px;border-radius:7px}
.cco-select{appearance:auto;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:8px;padding:6px 7px;font:inherit;font-size:12px;line-height:1.35;max-width:158px;min-width:108px;cursor:pointer}
.cco-input,.cco-textarea{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border-radius:8px;padding:8px 10px;font:inherit;font-size:13px;box-sizing:border-box}
.cco-input:focus,.cco-textarea:focus,.cco-btn:focus-visible,.cco-select:focus-visible,.cco-subtab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.cco-textarea{width:100%;min-height:64px;resize:vertical;line-height:1.5}
.cco-banner{padding:10px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:13px;margin:0 0 12px}
.cco-banner.error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,var(--dsw-alias-border-l1));color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,var(--dsw-alias-bg-layer-1))}
.cco-banner.ok{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 45%,var(--dsw-alias-border-l1));color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 8%,var(--dsw-alias-bg-layer-1))}
.cco-banner.warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 45%,var(--dsw-alias-border-l1));color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 8%,var(--dsw-alias-bg-layer-1))}
.cco-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 12px}
.cco-toolbar .cco-spacer{flex:1}
.cco-list{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}
.cco-row{border-bottom:1px solid var(--dsw-alias-border-l1);min-width:0}
.cco-row:last-child{border-bottom:0}
.cco-row-top{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:center;padding:11px 13px;min-width:0}
.cco-row-main{min-width:0;cursor:pointer}
.cco-row-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:5px;font-size:11.5px;color:var(--dsw-alias-label-caption)}
.cco-row-num{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);font-weight:600}
.cco-row-preview{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;line-height:1.55;max-height:3.1em;color:var(--dsw-alias-label-primary);font-size:13.5px;min-width:0}
.cco-row-preview.placeholder{color:var(--dsw-alias-label-caption);font-style:italic}
.cco-row-controls{display:flex;align-items:center;justify-content:flex-end;gap:7px;flex:0 0 auto}
.cco-expanded{border-top:1px dashed var(--dsw-alias-border-l1);padding:14px 16px 16px;background:var(--dsw-alias-bg-base);min-width:0}
.cco-section-label{font-size:11.5px;letter-spacing:.06em;text-transform:uppercase;color:var(--dsw-alias-label-caption);font-weight:650;margin:0 0 5px}
.cco-fulltext{margin:0 0 14px;padding:11px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;font:inherit;font-size:13px;line-height:1.65;max-height:340px;overflow:auto}
.cco-subitems{display:grid;gap:6px;margin:0 0 14px}
.cco-subitem{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px;align-items:start;padding:7px 9px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1)}
.cco-subitem .ex{min-width:0;overflow-wrap:anywhere;font-size:12.5px;color:var(--dsw-alias-label-primary)}
.cco-subitem .why{display:block;color:var(--dsw-alias-label-secondary);font-size:12px;margin-top:2px}
.cco-inline{display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap;margin:12px 0 0}
.cco-hint{font-size:12px;color:var(--dsw-alias-label-secondary);margin:8px 0 0}
.cco-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(185px,1fr));gap:10px 18px}
.cco-kv{min-width:0}.cco-kv .k{font-size:11.5px;color:var(--dsw-alias-label-caption);display:block;margin-bottom:2px}.cco-kv .v{font-size:13px;overflow-wrap:anywhere}
.cco-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
.cco-card{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:14px 16px;margin-bottom:11px;min-width:0}
.cco-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:10px}
.cco-card-title{font-weight:650;font-size:14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cco-card-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;align-items:center}
.cco-status-dot{width:8px;height:8px;border-radius:50%;display:inline-block;background:var(--dsw-alias-state-success-primary)}
.cco-status-dot.bad{background:var(--dsw-alias-state-error-primary)}
.cco-full-json{white-space:pre-wrap;overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.55;margin:0;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:12px;max-height:420px;overflow:auto}
.cco-modal-backdrop{position:fixed;inset:0;z-index:10050;display:flex;align-items:center;justify-content:center;padding:24px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 52%,transparent);backdrop-filter:blur(3px);box-sizing:border-box}
.cco-modal{width:min(760px,100%);max-height:calc(100vh - 48px);overflow:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:16px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:0 18px 60px color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent);padding:20px 22px;box-sizing:border-box}
.cco-modal.wide{width:min(980px,100%)}
.cco-modal h3{margin:0 0 6px;font-size:17px;line-height:1.35}.cco-modal h4{margin:14px 0 6px;font-size:13px}
.cco-modal p{margin:6px 0;color:var(--dsw-alias-label-secondary);font-size:13px}.cco-modal-actions{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:16px}
.cco-notice-item{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:10px 12px;margin:7px 0;background:var(--dsw-alias-bg-base)}
.cco-locator{position:fixed;z-index:9200;right:24px;bottom:28px;display:flex;align-items:center;gap:12px;max-width:min(620px,calc(100vw - 48px));padding:10px 12px 10px 15px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:0 10px 36px color-mix(in srgb,var(--dsw-alias-label-primary) 15%,transparent);font-size:13px;box-sizing:border-box}
.cco-locator .msg{min-width:0;overflow-wrap:anywhere}.cco-locator .msg.bad{color:var(--dsw-alias-state-error-primary)}.cco-locator .msg.ok{color:var(--dsw-alias-state-success-primary)}
.cco-settings{padding:4px 0 14px;color:var(--dsw-alias-label-primary);min-width:0}
.cco-settings h3{margin:0 0 6px;font-size:16px}.cco-settings p{margin:5px 0;color:var(--dsw-alias-label-secondary);font-size:13px}
.cco-settings-row{margin:12px 0;display:grid;gap:5px}.cco-settings-row>label{font-size:13px;font-weight:600}.cco-settings input[type=text],.cco-settings input[type=number]{width:100%;max-width:620px}.cco-settings select{max-width:100%;width:min(620px,100%);min-width:0}
.cco-stack{display:flex;flex-direction:column;gap:8px;align-items:flex-start}
[data-cco-locate-highlight="on"]{outline:3px solid var(--dsw-alias-brand-primary)!important;outline-offset:4px!important;border-radius:10px!important;animation:cco-locate-pulse 1s ease-in-out 3!important}
@keyframes cco-locate-pulse{0%,100%{box-shadow:0 0 0 0 color-mix(in srgb,var(--dsw-alias-brand-primary) 0%,transparent)}45%{box-shadow:0 0 0 6px color-mix(in srgb,var(--dsw-alias-brand-primary) 24%,transparent)}}
@media (max-width:620px){.cco-root{padding:16px 14px 56px}.cco-row-top{grid-template-columns:minmax(0,1fr);gap:8px}.cco-row-controls{justify-content:flex-start;flex-wrap:wrap}.cco-select{min-width:125px}.cco-locator{right:12px;bottom:16px;max-width:calc(100vw - 24px)}}
`

    function clipPreview(text, max = 140) {
      const chars = [...String(text ?? '')]
      return chars.length > max ? `${chars.slice(0, max).join('')}…` : chars.join('')
    }

    /**
     * Summary chip with a hover/focus retention card. The card explains both the ordinal
     * retention level and the concrete text that the next priority rebuild is projected to keep.
     */
    function GradeSummary({ grade, count, retention, rows = [] }) {
      const opacity = useSync(labelOpacity)
      const [open, setOpen] = useState(false)
      const [offset, setOffset] = useState(null)
      const timer = useRef(null)
      const triggerRef = useRef(null)
      useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
      const place = useCallback(() => {
        try {
          const r = triggerRef.current?.getBoundingClientRect()
          if (!r || !Number.isFinite(window.innerWidth)) return
          // Center under the chip, then clamp the whole card inside the viewport. The offset is
          // relative to the chip wrapper, so it still follows the toolbar at any pane width.
          const width = Math.min(540, Math.max(0, window.innerWidth - 48))
          const margin = Math.min(16, Math.max(0, (window.innerWidth - width) / 2))
          const left = Math.max(margin, Math.min(r.left + r.width / 2 - width / 2, window.innerWidth - margin - width))
          setOffset(Math.round(left - r.left))
        } catch {}
      }, [])
      const show = useCallback(() => {
        if (timer.current) { clearTimeout(timer.current); timer.current = null }
        place()
        setOpen(true)
      }, [place])
      useEffect(() => {
        if (!open) return undefined
        window.addEventListener('resize', place)
        return () => window.removeEventListener('resize', place)
      }, [open, place])
      const hideNow = useCallback(() => {
        if (timer.current) { clearTimeout(timer.current); timer.current = null }
        setOpen(false)
      }, [])
      const hideSoon = useCallback(() => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => { timer.current = null; setOpen(false) }, 120)
      }, [])

      const info = GRADE_RETENTION[grade]
      const available = retention?.available === true && Array.isArray(retention.items)
      const items = available ? retention.items.filter(item => item.grade === grade) : []
      const rowsById = new Map(rows.map(row => [row.id, row]))
      const written = items.filter(item => item.included === true).length
      const omitted = items.filter(item => ['B', 'B-history', 'C'].includes(item.bucket) && !item.included).length
      const rolledBack = items.filter(item => item.bucket === 'excluded').length
      const stateLabel = (item) => {
        if (item.bucket === 'excluded') return '不写入 · 已回退'
        if (item.bucket === 'S') return '写入 · 原文逐字'
        if (item.bucket === 'A') return '写入 · 原文摘录 + 用户备注'
        if (item.bucket === 'B') return item.included ? '写入 · 有效结论' : '省略 · 预算不足'
        if (item.bucket === 'B-history') return item.included ? '写入 · 历史降级结论' : '省略 · 预算不足'
        if (item.bucket === 'C') return item.included ? '写入 · 检索线索' : '省略 · 预算不足'
        return '不写入 · 已排除'
      }
      const itemClass = (item) => item.bucket === 'excluded' ? ' excluded' : (!item.included && item.bucket !== 'D' ? ' omitted' : '')
      const anchorLine = (item) => item.anchor ? h('div', { className: 'cco-ret-anchor' }, `归档位置（供插件回查日志）：${item.anchor}`) : null
      const renderItem = (item) => {
        const row = rowsById.get(item.id)
        const index = Number.isInteger(item.rowIndex) && item.rowIndex >= 0 ? item.rowIndex : -1
        const where = item.queued ? '排队输入' : item.seq !== null && item.seq !== undefined ? `事件 #${item.seq}` : '会话输入'
        const head = h('div', { className: 'cco-ret-item-head' },
          h('span', { className: 'cco-ret-item-id' }, `${index >= 0 ? `#${index + 1} · ` : ''}${where}`),
          h('span', { className: 'cco-ret-badge' }, stateLabel(item)),
        )
        if (item.bucket === 'excluded') return h('div', { key: item.id, className: 'cco-ret-item excluded', 'data-cco-retention-item': item.id },
          head,
          h('div', { className: 'cco-ret-empty' }, '这条输入已因原地回退退出逻辑时间线，不参与下次重建，也不写入重建卡。'),
          row?.text ? h('div', { className: 'cco-ret-ident' }, `对应原始输入（仅用于识别）：${clipPreview(row.text, 140)}`) : null,
        )
        if (item.bucket === 'D') return h('div', { key: item.id, className: 'cco-ret-item', 'data-cco-retention-item': item.id },
          head,
          h('div', { className: 'cco-ret-empty' }, '不写入重建卡，保留 0 个原文字符。原始输入仍在 DSH 原始日志和外置快照中，可由插件按归档位置回查。'),
          item.identifyText ? h('div', { className: 'cco-ret-ident' }, `对应原始输入（仅用于识别）：${item.identifyText}`) : null,
          anchorLine(item),
        )
        if (!item.included) return h('div', { key: item.id, className: 'cco-ret-item omitted', 'data-cco-retention-item': item.id },
          head,
          h('div', { className: 'cco-ret-empty' }, '本次重建不写入这条可选内容：预算不足以容纳它。原文没有被删除，可由插件按归档位置回查。'),
          anchorLine(item),
        )
        return h('div', { key: item.id, className: 'cco-ret-item', 'data-cco-retention-item': item.id },
          head,
          h('pre', { className: 'cco-ret-text' }, item.retainedText || '（无正文）'),
          item.bucket === 'S' && item.note ? h('div', { className: 'cco-ret-note' }, `用户备注（随卡保留，不替换原文）：${item.note}`) : null,
          item.bucket === 'S' && item.redacted ? h('div', { className: 'cco-ret-redact' }, '界面按脱敏文本显示；S 级重建卡仍直通原始输入，逐字保留。') : null,
          item.bucket !== 'S' ? anchorLine(item) : null,
        )
      }
      const summaryBits = []
      if (available) {
        summaryBits.push(h('span', { key: 'write' }, h('strong', null, grade === 'D' ? 0 : written), ' 条写入重建卡'))
        if (omitted > 0) summaryBits.push(h('span', { key: 'omit', className: 'cco-ret-warn' }, `${omitted} 条因预算省略`))
        if (rolledBack > 0) summaryBits.push(h('span', { key: 'rollback' }, `${rolledBack} 条已回退，不参与`))
      }

      return h('span', {
        className: `cco-grade-wrap${open ? ' open' : ''}`,
        onMouseEnter: show, onMouseLeave: hideSoon,
        onFocus: show,
        onBlur: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) hideNow() },
        onKeyDown: (event) => { if (event.key === 'Escape') { event.stopPropagation(); hideNow() } },
      },
        h('button', {
          ref: triggerRef, type: 'button', className: `cco-chip cco-grade-trigger g${grade}`,
          'aria-expanded': open ? 'true' : 'false', 'aria-controls': `cco-grade-pop-${grade}`,
          'aria-label': `${grade} 级共 ${count} 条；悬停或聚焦查看实际保留内容与程度`,
          onClick: show,
        }, `${grade} ${count}`),
        h('span', { className: 'cco-grade-pop', style: offset === null ? undefined : { left: `${offset}px` } },
          h('div', { className: `cco-grade-card g${grade}`, id: `cco-grade-pop-${grade}`, role: 'region', tabIndex: 0, 'aria-label': `${grade} 级保留内容预览`, style: { '--cco-mask-opacity': String(opacity / LABEL_OPACITY_MAX) } },
            h('div', { className: 'cco-label-style', role: 'group', 'aria-label': tr('labelOpacity') },
              h('label', { className: 'cco-label-style-name', htmlFor: `cco-label-opacity-${grade}`, title: tr('labelOpacityHint') }, tr('labelOpacity')),
              h('input', {
                id: `cco-label-opacity-${grade}`, type: 'range', min: LABEL_OPACITY_MIN, max: LABEL_OPACITY_MAX, step: 1,
                value: opacity, 'aria-label': tr('labelOpacityValue').replace('{value}', String(opacity)), 'aria-valuetext': `${opacity}%`,
                title: tr('labelOpacityHint'), onChange: event => { setLabelOpacity(event.target.value) },
              }),
              h('span', { className: 'cco-label-style-value', 'aria-hidden': 'true' }, `${opacity}%`),
              h('button', {
                type: 'button', className: 'cco-label-style-reset', disabled: opacity === LABEL_OPACITY_DEFAULT,
                title: opacity === LABEL_OPACITY_DEFAULT ? tr('labelOpacityDefaultHint') : tr('labelOpacityResetHint'),
                onClick: () => { setLabelOpacity(LABEL_OPACITY_DEFAULT) },
              }, tr('resetOpacity')),
            ),
            h('div', { className: 'cco-ret-head' },
              h('span', { className: 'cco-ret-title' }, `${grade} 级 · ${info.summary}（脱敏预估）`),
              h('span', { className: 'cco-ret-total' }, `榜单 ${count} 条`),
            ),
            h('div', { className: 'cco-ret-degree' },
              h('span', null, '保留程度'),
              h('span', { className: 'cco-ret-meter', 'aria-hidden': 'true' }, [1, 2, 3, 4, 5].map(n => h('i', { key: n, className: n <= info.level ? 'on' : '' }))),
              h('span', { className: 'cco-ret-level' }, `${info.level}/5 档 · ${info.label}`),
            ),
            h('div', { className: 'cco-ret-desc' }, info.detail),
            available ? h('div', { className: 'cco-ret-summary' }, summaryBits) : null,
            available && items.length ? h('div', { className: 'cco-ret-list' }, items.map(renderItem))
              : h('div', { className: 'cco-ret-none' }, available ? `当前榜单没有 ${grade} 级输入。` : '当前没有可用的重建预览。'),
            available
              ? h('div', { className: 'cco-ret-foot' }, `这是按当前榜单、标注和重建预算计算的脱敏预估，不是对下次模型实际所见内容的保证；实际重建以当时的原文、标注、预算与完整性校验为准。当前估算约 ${retention.tokens} / ${retention.budgetTokens} tokens。已生成的旧重建卡不会随之后手动改级而追溯变化。`)
              : h('div', { className: `cco-ret-foot${retention?.code === 'BUDGET_CONFLICT' || retention?.code === 'INTEGRITY_FAILED' ? ' bad' : ''}` },
                retention?.message
                  ? (retention.code === 'BUDGET_CONFLICT' || retention.code === 'INTEGRITY_FAILED'
                    ? `当前无法重建：${retention.message} 此时不会接管或替换原上下文，原上下文保持不变。`
                    : `暂时无法生成保留预览：${retention.message}`)
                  : '尚未读取到保留预览数据；请刷新榜单。'),
          ),
        ),
      )
    }

    function GradeChip({ grade, children }) { return h('span', { className: `cco-chip g${grade}` }, children ?? grade) }
    function Btn({ children, onClick, disabled, kind, title, type = 'button', ...rest }) {
      return h('button', { type, className: `cco-btn${kind ? ` ${kind}` : ''}`, onClick, disabled, title, ...rest }, children)
    }
    function Banner({ kind, children }) { return h('div', { className: `cco-banner${kind ? ` ${kind}` : ''}`, role: kind === 'error' ? 'alert' : 'status' }, children) }

    function UpdateControls({ update, busy, onCheck, onInstall }) {
      if (!update || !update.enabled) return null
      const running = Boolean(busy || update.busy)
      const status = update.status
      const chip = status === 'updated' ? h('span', { className: 'cco-chip gB', title: update.message }, `${tr('updateDone')} · v${update.targetVersion || update.currentVersion}`)
        : status === 'restart-required' ? h('span', { className: 'cco-chip gC', title: update.message }, `${tr('updateRestart')} · v${update.targetVersion}`)
          : status === 'failed' ? h('span', { className: 'cco-chip bad', title: update.message }, tr('updateFailed'))
            : running ? h('span', { className: 'cco-chip gA' }, update.busyLabel || (busy ? tr('checkingUpdate') : tr('updatingNow'))) : null
      const label = update.available ? (running ? (update.busyLabel || tr('updatingNow')) : `${tr('updateAvailable')} v${update.latestVersion}`)
        : (running ? tr('checkingUpdate') : tr('checkUpdate'))
      return h(React.Fragment, null,
        chip,
        h(Btn, { kind: update.available ? 'sm primary' : 'sm', disabled: running, onClick: update.available ? onInstall : onCheck, title: tr('hotUpdateDesc') }, label),
      )
    }

    function RowEditor(props) {
      const { row, board, onPatch, onLocate, onToast } = props
      const [note, setNote] = useState(row.effective.note || '')
      const [saving, setSaving] = useState(null)
      const [savedAt, setSavedAt] = useState(row.effective.updatedAt || null)
      const timer = useRef(null)
      const editing = useRef(false)
      const lastSent = useRef(row.effective.note || '')
      useEffect(() => {
        if (!editing.current) setNote(row.effective.note || '')
        lastSent.current = row.effective.note || ''
        if (!editing.current) setSavedAt(row.effective.updatedAt || null)
      }, [row.effective.note, row.effective.updatedAt])
      useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
      const commitNote = useCallback(async (value) => {
        if (timer.current) { clearTimeout(timer.current); timer.current = null }
        if (value === lastSent.current) { editing.current = false; return }
        setSaving('note')
        try {
          const result = await onPatch(row.id, { note: value })
          lastSent.current = result?.annotation?.note || ''
          editing.current = false
          setSavedAt(result?.annotation?.updatedAt || new Date().toISOString())
          setSaving(null)
        } catch (error) { setSaving(null); onToast(errText(error), true) }
      }, [row.id, onPatch, onToast])
      const changeNote = (value) => {
        editing.current = true
        setNote(value)
        setSaving('note-pending')
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => { void commitNote(value) }, 650)
      }
      const grades = ['S', 'A', 'B', 'C', 'D']
      return h('div', { className: 'cco-expanded' },
        h('div', { className: 'cco-section-label' }, '完整原文（已脱敏显示）'),
        h('pre', { className: 'cco-fulltext' }, row.text || '（无正文）'),
        row.attachments?.length ? h('div', { className: 'cco-hint' }, `附件引用：${row.attachments.map(a => `${a.kind === 'image' ? '图片' : '文件'} ${a.name}${a.bytes ? `（${a.bytes} bytes）` : ''}`).join('；')}（仅引用，不嵌入字节）`) : null,
        h('div', { className: 'cco-grid', style: { marginBottom: 12 } },
          h('div', { className: 'cco-kv' }, h('span', { className: 'k' }, tr('seq') + ' / ' + tr('anchor')), h('span', { className: 'v cco-mono' }, `#${row.seq ?? 'queued'} · ${row.id}`)),
          h('div', { className: 'cco-kv' }, h('span', { className: 'k' }, tr('updatedAt')), h('span', { className: 'v' }, savedAt ? fmtTime(Date.parse(savedAt) || savedAt) : tr('never'))),
          h('div', { className: 'cco-kv' }, h('span', { className: 'k' }, tr('effective')), h('span', { className: 'v' }, `${row.effective.grade} · ${row.effective.source === 'manual' ? tr('manual') : tr('auto')}${row.effective.historical ? ' · 已取代（历史）' : ''}`)),
        ),
        h('div', { className: 'cco-section-label' }, tr('autoGrade') + ' · 自动初判理由'),
        h('div', { style: { marginBottom: 12 } },
          h(GradeChip, { grade: row.auto.grade }, `${row.auto.grade} · ${row.auto.reason}`),
          row.auto.historical ? h('div', { className: 'cco-hint' }, `原自动等级 ${row.auto.originalGrade} 已因后续用户输入降为历史 B；不再作为当前生效决定。`) : null,
        ),
        h('div', { className: 'cco-section-label' }, tr('subitems') + '（可选；自动细分）'),
        h('div', { className: 'cco-subitems' }, (row.auto.subitems || []).map((s, i) => h('div', { key: i, className: 'cco-subitem' },
          h(GradeChip, { grade: s.grade }),
          h('div', { className: 'ex' }, s.excerpt, h('span', { className: 'why' }, s.reason)),
        ))),
        h('div', { className: 'cco-section-label' }, '手动纠正（可选，留空沿用自动判定）'),
        h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 } },
          h('label', { htmlFor: `cco-grade-${row.id}` }, '生效等级'),
          h('select', { id: `cco-grade-${row.id}`, className: 'cco-select', disabled: saving !== null, value: row.effective.manualGrade || '', onChange: async (event) => {
            const value = event.target.value
            setSaving('grade')
            try {
              const result = await onPatch(row.id, { grade: value || null })
              setSavedAt(result?.annotation?.updatedAt || new Date().toISOString())
              onToast(value ? `已手额定为 ${value}，仅影响下一次压缩重建。` : '已清除手定等级，沿用自动判定。')
            } catch (error) { onToast(errText(error), true) } finally { setSaving(null) }
          } },
            h('option', { value: '' }, `自动（当前 ${row.auto.grade}）`),
            grades.map(g => h('option', { key: g, value: g }, `${g} · ${GRADE_HELP[g]}`)),
          ),
          saving === 'grade' ? h('span', { className: 'cco-hint' }, tr('saving')) : null,
        ),
        h('label', { htmlFor: `cco-note-${row.id}`, className: 'cco-section-label', style: { display: 'block' } }, tr('note')),
        h('textarea', { id: `cco-note-${row.id}`, className: 'cco-textarea', maxLength: 2000, placeholder: tr('notePlaceholder'), value: note, onChange: e => changeNote(e.target.value), onBlur: () => { if (editing.current) void commitNote(note) } }),
        h('div', { className: 'cco-inline' },
          h(Btn, { kind: 'sm', disabled: saving !== null || note === lastSent.current, onClick: () => void commitNote(note) }, tr('saveNote')),
          h(Btn, { kind: 'sm', disabled: saving !== null || (!row.effective.manualGrade && !row.effective.note), onClick: async () => {
            setSaving('reset')
            try { const result = await onPatch(row.id, { resetAuto: true }); editing.current = false; setNote(''); lastSent.current = ''; setSavedAt(result?.annotation?.updatedAt || new Date().toISOString()); onToast('已恢复自动判定与自动理由。') } catch (error) { onToast(errText(error), true) } finally { setSaving(null) }
          } }, tr('resetAuto')),
          h('span', { className: 'cco-hint', style: { margin: 0 } }, saving === 'note' || saving === 'note-pending' ? tr('saving') : saving === 'note-pending' ? tr('saving') : (row.effective.updatedAt ? `${tr('updatedAt')}：${fmtTime(Date.parse(row.effective.updatedAt) || row.effective.updatedAt)}` : '')),
        ),
        h('div', { className: 'cco-hint' }, tr('manualHint')),
      )
    }

    function Row(props) {
      const { row, index, board, ui, onPatch, onLocate, onToast } = props
      const open = ui.expanded.has(row.id)
      const toggle = () => { if (ui.expanded.has(row.id)) ui.expanded.delete(row.id); else ui.expanded.add(row.id); props.force() }
      const statusLabel = row.contextStatus === 'queued' ? tr('queued') : row.contextStatus === 'rolled-back' ? tr('rolledBack') : row.contextStatus === 'compacted' ? tr('compacted') : '活跃原文'
      const statusClass = row.contextStatus === 'rolled-back' ? 'bad' : row.contextStatus === 'queued' ? 'queued' : row.contextStatus === 'compacted' ? 'gC' : 'gB'
      return h('div', { className: 'cco-row', 'data-cco-row': row.id, 'data-cco-seq': row.seq ?? '' },
        h('div', { className: 'cco-row-top' },
          h('div', { className: 'cco-row-main', onClick: toggle, title: open ? tr('collapse') : tr('expand') },
            h('div', { className: 'cco-row-meta' },
              h('span', { className: 'cco-row-num' }, `#${index + 1}`),
              h('span', null, row.queued ? '排队输入' : `事件 #${row.seq}`),
              h('span', null, fmtTime(row.time)),
              h(GradeChip, { grade: row.effective.grade }, `${row.effective.grade}${row.effective.source === 'manual' ? ' · 手动' : ' · 自动'}`),
              row.effective.historical ? h('span', { className: 'cco-chip gC' }, '历史 · 已被取代') : null,
              h('span', { className: `cco-chip ${statusClass}` }, statusLabel),
              row.sensitive ? h('span', { className: 'cco-chip' }, tr('sensitive')) : null,
            ),
            h('div', { className: `cco-row-preview${row.text ? '' : ' placeholder'}` }, row.text || '（仅附件，无正文）'),
          ),
          h('div', { className: 'cco-row-controls' },
            h('select', { className: 'cco-select', 'aria-label': `为第 ${index + 1} 条输入选择等级`, value: row.effective.manualGrade || '', onChange: async (event) => {
              const value = event.target.value
              try { await onPatch(row.id, { grade: value || null }); onToast(value ? `已手额定为 ${value}；仅影响下一次压缩。` : '已恢复自动判定。') } catch (error) { onToast(errText(error), true) }
            } },
              h('option', { value: '' }, `自动（${row.auto.grade}）`),
              GRADES.map(g => h('option', { key: g, value: g }, `${tr('manual')} ${g}`)),
            ),
            h('button', { type: 'button', className: 'cco-btn sm', onClick: () => onLocate(row), title: tr('locate'), 'aria-label': tr('locate') }, '定位'),
            h('button', { type: 'button', className: 'cco-btn sm', onClick: toggle, 'aria-expanded': open ? 'true' : 'false' }, open ? '收起' : '展开'),
          ),
        ),
        open ? h(RowEditor, { row, board, onPatch, onLocate, onToast }) : null,
      )
    }

    function NoticeModal({ notices, onAction, onClose }) {
      const [days, setDays] = useState(7)
      const [busy, setBusy] = useState(false)
      const [confirmAll, setConfirmAll] = useState(false)
      const [allCount, setAllCount] = useState(null)
      const [allBusy, setAllBusy] = useState(false)
      const [allError, setAllError] = useState(null)
      const expired = notices.expired || [], due = notices.due || []
      if (!expired.length && !due.length) return null
      const run = async (fn) => { setBusy(true); try { await fn() } finally { setBusy(false) } }
      const askDeleteAll = async () => {
        setAllBusy(true); setAllError(null)
        try { const data = await api('/snapshots'); setAllCount((data.snapshots || []).length); setConfirmAll(true) }
        catch (e) { setAllError(errText(e)) }
        finally { setAllBusy(false) }
      }
      const confirmDeleteAll = async () => {
        setAllBusy(true); setAllError(null)
        try {
          const result = await onAction('delete-all-past', null)
          if (result?.ok === false) { setAllError(result.error?.message || tr('extendFailed')); return }
          setConfirmAll(false)
        } finally { setAllBusy(false) }
      }
      if (confirmAll) return h('div', { className: 'cco-modal-backdrop' },
        h('div', { className: 'cco-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('deleteAllTitle') },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
            h('h3', { style: { margin: 0 } }, tr('deleteAllTitle')),
            h(Btn, { kind: 'sm', onClick: onClose }, tr('close'))),
          h('p', null, tr('deleteAllCount').replace('{count}', String(allCount ?? 0))),
          h(Banner, { kind: 'warn' }, tr('deleteAllAllBody')),
          allError ? h(Banner, { kind: 'error' }, allError) : null,
          h('div', { className: 'cco-modal-actions' },
            h(Btn, { disabled: allBusy, onClick: () => { setConfirmAll(false); setAllError(null) } }, tr('cancel')),
            h(Btn, { kind: 'danger', disabled: allBusy || !allCount, onClick: () => { void confirmDeleteAll() } }, allBusy ? tr('deleting') : tr('deleteAllConfirm')))))
      const item = (s, isExpired) => h('div', { key: s.id, className: 'cco-notice-item' },
        h('div', { style: { minWidth: 0 } },
          h('div', { style: { fontWeight: 600 } }, `#${s.sequence} · ${s.kind === 'safety-rollback' ? '回退前安全副本' : '压缩前快照'} · ${s.id}`),
          h('div', { className: 'cco-hint', style: { margin: '3px 0 0' } }, `会话 ${s.sessionId} · 冻结 ${fmtTime(s.createdAt)} · 到期 ${fmtTime(s.expiresAt)} · ${bytes(s.sizeBytes)}`),
        ),
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          h(Btn, { kind: 'sm primary', disabled: busy, onClick: () => run(() => onAction('extend', s.id, days)) }, `延期 ${days} 天`),
          isExpired
            ? h(Btn, { kind: 'sm danger', disabled: busy, onClick: () => run(() => onAction('delete', s.id)) }, '清理副本')
            : h(Btn, { kind: 'sm', disabled: busy, onClick: () => run(() => onAction('snooze', s.id)) }, tr('snooze')),
        ),
      )
      return h('div', { className: 'cco-modal-backdrop' },
        h('div', { className: 'cco-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('noticeTitle') },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
            h('h3', { style: { margin: 0 } }, tr('noticeTitle')),
            h(Btn, { kind: 'sm', onClick: onClose }, tr('close'))),
          h('p', null, tr('remindHint')),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '10px 0' } },
            h('label', { htmlFor: 'cco-notice-days' }, tr('freeDays')), h('input', { id: 'cco-notice-days', className: 'cco-input', type: 'number', min: 1, max: 3650, value: days, style: { width: 88 }, onChange: e => setDays(Math.max(1, Math.min(3650, Number(e.target.value) || 1))) }),
            expired.length > 1 ? h(Btn, { kind: 'sm primary', disabled: busy, onClick: () => run(() => onAction('extend-all', null, days)) }, tr('extendExpiredAll')) : null,
            expired.length > 0 ? h(Btn, { kind: 'sm danger', disabled: busy, onClick: () => run(() => onAction('delete-all', null)) }, tr('cleanExpiredAll')) : null,
            h(Btn, { kind: 'sm danger', disabled: busy || allBusy, title: tr('deleteAllTitle'), onClick: () => { void askDeleteAll() } }, tr('deleteAll')),
            h(Btn, { kind: 'sm', disabled: busy, onClick: () => onAction('archive') }, tr('noticeReturn')),
          ),
          allError ? h(Banner, { kind: 'error' }, allError) : null,
          expired.length ? h(React.Fragment, null, h('h4', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, tr('noticeExpired')), expired.map(s => item(s, true))) : null,
          due.length ? h(React.Fragment, null, h('h4', { style: { color: 'var(--dsw-alias-state-warn-primary)' } }, tr('noticeDue')), due.map(s => item(s, false))) : null,
          h('div', { className: 'cco-hint' }, '到期只影响本插件外置副本；原始会话与已经回到会话的上下文不会被删除。'),
        ),
      )
    }

    function LocatorOverlay({ store, onReturn }) {
      const state = useSync(store)
      const loc = state.locator
      if (!loc?.active) return null
      const cls = loc.status === 'success' ? 'ok' : loc.status === 'failure' ? 'bad' : ''
      return h('div', { className: 'cco-locator', role: 'status', 'aria-live': 'polite' },
        h('div', { className: 'msg ' + cls }, h('strong', null, tr('locatorHeading') + '：'), loc.text),
        h('button', { type: 'button', className: 'cco-btn sm primary', onClick: () => onReturn(loc.sessionId) }, tr('backToBoard')),
      )
    }

    function OverlayHost({ onReturn, onAction }) {
      // This host owns the overlay store subscription so both the locator bar and the
      // merged expiry dialog re-render when the background poller receives new notices.
      const state = useSync(overlay)
      const signature = noticeSignature(state.notices)
      const [dismissed, setDismissed] = useState('')
      return h(React.Fragment, null,
        h(LocatorOverlay, { store: overlay, onReturn }),
        signature && signature !== dismissed
          ? h(NoticeModal, { notices: state.notices, onAction, onClose: () => setDismissed(signature) })
          : null,
      )
    }

    function noticeSignature(notices) {
      const expired = notices?.expired || [], due = notices?.due || []
      if (!expired.length && !due.length) return ''
      return [
        ...expired.map(s => `expired:${s.id}`),
        ...due.map(s => `due:${s.id}`),
      ].sort().join('|')
    }

    function StatusToast({ toast }) {
      return toast ? h(Banner, { kind: toast.error ? 'error' : 'ok' }, toast.text) : null
    }

    function ArchiveView({ sessionId, snapshots, archiveDays, setArchiveDays, onRefresh, onDeleteAll, onView, onRollback, onExtend, onClean, busyId }) {
      return h(React.Fragment, null,
        h('div', { className: 'cco-toolbar' },
          h('span', { className: 'cco-hint', style: { margin: 0 } }, tr('archiveNote')),
          h('span', { className: 'cco-spacer' }),
          h('label', { htmlFor: 'cco-archive-days', className: 'cco-hint', style: { margin: 0 } }, tr('freeDays')),
          h('input', { id: 'cco-archive-days', className: 'cco-input', type: 'number', min: 1, max: 3650, value: archiveDays, style: { width: 76 }, onChange: e => setArchiveDays(Math.max(1, Math.min(3650, Number(e.target.value) || 1))) }),
          snapshots.length > 0 ? h(Btn, { kind: 'sm danger', disabled: busyId === '*', onClick: onDeleteAll, title: tr('deleteAllTitle') }, tr('deleteAll')) : null,
          h(Btn, { kind: 'sm', onClick: onRefresh }, tr('refresh')),
        ),
        snapshots.length === 0 ? h('div', { className: 'cco-banner' }, tr('emptyArchive')) : snapshots.map(s => h('div', { key: s.id, className: 'cco-card', 'data-cco-snapshot': s.id },
          h('div', { className: 'cco-card-head' },
            h('div', { className: 'cco-card-title' }, h('span', null, `#${s.sequence} · ${s.id}`),
              h('span', { className: `cco-chip ${s.verification === 'ok' ? 'gB' : 'bad'}` }, s.verification === 'ok' ? tr('verifyOk') : tr('verifyBad')),
              s.expired ? h('span', { className: 'cco-chip bad' }, tr('expired')) : (s.dueForReminder ? h('span', { className: 'cco-chip gC' }, tr('due')) : null),
              s.redacted ? h('span', { className: 'cco-chip gC' }, '含脱敏 · 只读') : null,
              s.outcome && s.outcome !== 'frozen' && s.outcome !== 'committed' ? h('span', { className: 'cco-chip' }, s.outcome) : null,
              s.rollbackAvailable ? null : h('span', { className: 'cco-chip bad' }, tr('notRecoverable')),
            ),
            h('div', { className: 'cco-chips' }, h('span', { className: 'cco-chip' }, s.kind === 'safety-rollback' ? '回退前安全副本' : s.trigger === 'manual' ? '手动压缩前' : s.trigger === 'context-overflow' ? '溢出恢复前' : '自动压缩前')),
          ),
          h('div', { className: 'cco-grid' },
            h('div', { className: 'cco-kv' }, h('span', { className: 'k' }, tr('created')), h('span', { className: 'v' }, fmtTime(s.createdAt))),
            h('div', { className: 'cco-kv' }, h('span', { className: 'k' }, tr('expires')), h('span', { className: 'v' }, fmtTime(s.expiresAt))),
            h('div', { className: 'cco-kv' }, h('span', { className: 'k' }, tr('messages')), h('span', { className: 'v' }, s.messageCount)),
            h('div', { className: 'cco-kv' }, h('span', { className: 'k' }, tr('size')), h('span', { className: 'v' }, bytes(s.sizeBytes))),
            h('div', { className: 'cco-kv' }, h('span', { className: 'k' }, tr('versionSeq')), h('span', { className: 'v' }, `v${s.schemaVersion} · #${s.sequence}`)),
            h('div', { className: 'cco-kv', style: { gridColumn: '1 / -1' } }, h('span', { className: 'k' }, tr('checksum')), h('span', { className: 'v cco-mono', title: s.sha256 }, shortHash(s.sha256))),
          ),
          s.verificationError ? h(Banner, { kind: 'error' }, s.verificationError) : null,
          s.compactionId ? h('div', { className: 'cco-hint' }, `compactionId ${s.compactionId} · ${s.path}`) : h('div', { className: 'cco-hint' }, s.path),
          h('div', { className: 'cco-card-actions' },
            h(Btn, { kind: 'sm', disabled: busyId === s.id, onClick: () => onView(s.id) }, tr('viewRaw')),
            h('a', { className: 'cco-btn sm', href: `${API}/snapshot/download?id=${encodeURIComponent(s.id)}`, download: `${s.id}.json` }, tr('download')),
            h(Btn, { kind: 'sm', disabled: busyId === s.id, onClick: () => onExtend(s.id, archiveDays) }, `${tr('extend')} ${archiveDays} ${tr('days')}`),
            h(Btn, { kind: 'sm primary', disabled: busyId === s.id || !s.rollbackAvailable, title: s.rollbackAvailable ? '' : s.rollbackBlockedReason, onClick: () => onRollback(s) }, tr('rollback')),
            s.expired ? h(Btn, { kind: 'sm danger', disabled: busyId === s.id, onClick: () => onClean(s) }, '清理到期副本') : null,
          ),
        )),
      )
    }

    function View(props) {
      const { sessionId, ccoUi: ui, ccoLoadThrough } = props
      const [board, setBoard] = useState(null)
      const [snapshots, setSnapshots] = useState([])
      const [error, setError] = useState(null)
      const [loading, setLoading] = useState(true)
      const [tab, setTab] = useState(ui.subtab || 'ranking')
      const [toast, setToast] = useState(null)
      const [archiveDays, setArchiveDays] = useState(7)
      const [busyId, setBusyId] = useState(null)
      const [viewing, setViewing] = useState(null)
      const [preview, setPreview] = useState(null)
      const [cleanTarget, setCleanTarget] = useState(null)
      const [deleteAllOpen, setDeleteAllOpen] = useState(false)
      const [updateInfo, setUpdateInfo] = useState(null)
      const [updateBusy, setUpdateBusy] = useState(false)
      const [, force] = useReducer(x => x + 1, 0)
      const rootRef = useRef(null)
      const toastTimer = useRef(null)
      const showToast = useCallback((text, isError = false, snap = false) => {
        setToast({ text, error: isError, snap })
        if (toastTimer.current) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToast(null), 6500)
      }, [])
      useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current) }, [])
      const loadBoard = useCallback(async () => {
        try { const data = await api(`/board?sessionId=${encodeURIComponent(sessionId)}`); setBoard(data.board); setError(null) } catch (e) { setError(errText(e)) } finally { setLoading(false) }
      }, [sessionId])
      const loadSnapshots = useCallback(async () => {
        try { const data = await api(`/snapshots?sessionId=${encodeURIComponent(sessionId)}`); setSnapshots(data.snapshots || []) } catch (e) { showToast(errText(e), true, true) }
      }, [sessionId, showToast])
      const loadUpdate = useCallback(async () => {
        try { const data = await api('/update/status'); setUpdateInfo(data.update) } catch {}
      }, [])
      const checkUpdate = useCallback(async () => {
        setUpdateBusy(true); showToast(tr('updateChecking'))
        try {
          const data = await api('/update/check', { method: 'POST', body: {} })
          setUpdateInfo(data.update)
          if (data.update.available) showToast(`${data.update.message}${tr('updateFound')}`, false, true)
          else if (data.update.status === 'up-to-date') showToast(data.update.message, false, true)
          else showToast(data.update.message || tr('updateFailed'), true, true)
        } catch (e) { showToast(`${tr('updateFailed')}：${errText(e)}`, true, true); await loadUpdate() } finally { setUpdateBusy(false) }
      }, [loadUpdate, showToast])
      const installUpdate = useCallback(async () => {
        setUpdateBusy(true)
        try {
          const data = await api('/update/install', { method: 'POST', body: {} })
          setUpdateInfo(data.update); showToast(tr('updateQueued'), false, true)
        } catch (e) { showToast(`${tr('updateFailed')}：${errText(e)}`, true, true); await loadUpdate() } finally { setUpdateBusy(false) }
      }, [loadUpdate, showToast])
      useEffect(() => {
        setLocator(null)
        setLoading(true); setBoard(null); setError(null)
        void loadBoard(); void loadSnapshots(); void loadUpdate()
        const a = setInterval(() => { if (document.visibilityState !== 'hidden') void loadBoard() }, 1500)
        const b = setInterval(() => { if (document.visibilityState !== 'hidden') void loadSnapshots() }, 8000)
        const u = setInterval(() => { if (document.visibilityState !== 'hidden') void loadUpdate() }, 3000)
        return () => { clearInterval(a); clearInterval(b); clearInterval(u) }
      }, [sessionId, loadBoard, loadSnapshots, loadUpdate])
      useEffect(() => { if (rootRef.current && ui.scrollTop) { try { rootRef.current.scrollTop = ui.scrollTop } catch {} } }, [sessionId])
      const switchSubtab = (next) => { ui.subtab = next; setTab(next); if (next === 'archive') { void loadSnapshots(); void reloadNotices() } }
      const onPatch = useCallback(async (id, patch) => {
        const data = await api('/annotation', { method: 'POST', body: { sessionId, id, patch } })
        await loadBoard(); void loadSnapshots()
        return data
      }, [sessionId, loadBoard, loadSnapshots])
      const onLocate = useCallback(async (row) => {
        ui.scrollTop = rootRef.current?.scrollTop || 0
        const chatTab = [...document.querySelectorAll('[data-conversation-tabs] [role="tab"]')].find(el => ['对话', 'Chat', 'Chats'].includes(el.textContent.trim())) ?? document.querySelector('[data-conversation-tabs] [role="tab"]')
        if (chatTab) chatTab.click()
        setLocator({ active: true, sessionId, messageId: row.id, seq: row.seq, status: 'loading', text: tr('locating') })
        if (row.queued || row.seq === null || row.seq === undefined) { setLocator({ active: true, sessionId, messageId: row.id, seq: null, status: 'failure', text: tr('locateUnavailable') }); return }
        try {
          if (typeof ccoLoadThrough !== 'function') throw new Error('会话历史分页接口不可用')
          await ccoLoadThrough(row.seq)
          // conversationContextKey(definition.kind, id): Chat's human input definition is
          // kind "input-message" (13 chars) with the durable user/message id. Older aliases
          // are kept only as harmless fallbacks for compatible DSH builds.
          const candidates = [`13:input-message${row.id}`, `4:user${row.id}`, `8:steering${row.id}`]
          let target = null
          for (let attempt = 0; attempt < 60 && !target; attempt++) {
            await sleep(attempt === 0 ? 180 : 120)
            for (const el of document.querySelectorAll('[data-chat-node-key]')) {
              if (candidates.includes(el.getAttribute('data-chat-node-key'))) { target = el; break }
            }
          }
          if (!target) { setLocator({ active: true, sessionId, messageId: row.id, seq: row.seq, status: 'failure', text: tr('locateCompacted') }); return }
          const landing = await revealLocatedMessage(target)
          if (!landing.visible) { setLocator({ active: true, sessionId, messageId: row.id, seq: row.seq, status: 'failure', text: tr('locateOffscreen') }); return }
          target.setAttribute('data-cco-locate-highlight', 'on')
          setTimeout(() => { try { target.removeAttribute('data-cco-locate-highlight') } catch {} }, 3600)
          setLocator({ active: true, sessionId, messageId: row.id, seq: row.seq, status: 'success', text: `${tr('locateOk')} 事件 #${row.seq} · ${String(row.id).slice(0, 8)}…` })
        } catch (e) { setLocator({ active: true, sessionId, messageId: row.id, seq: row.seq, status: 'failure', text: `${tr('locateFailed')} ${errText(e)}` }) }
      }, [sessionId, ui, ccoLoadThrough])
      const archiveAction = useCallback(async (fn, id, okMessage) => {
        setBusyId(id || '*'); setToast(null)
        try { const result = await fn(); await Promise.all([loadSnapshots(), loadBoard(), reloadNotices()]); showToast(typeof okMessage === 'function' ? okMessage(result) : okMessage, false, true); return result } catch (e) { showToast(`${tr('extendFailed')}：${errText(e)}`, true, true); return null } finally { setBusyId(null) }
      }, [loadSnapshots, loadBoard, showToast])
      const onExtend = (id, days) => archiveAction(() => api('/snapshot/extend', { method: 'POST', body: { id, days } }), id, r => `已延期 ${days} 天（新到期：${fmtTime(r.snapshot.expiresAt)}）；查看/回退不会自动续期。`)
      const onClean = (s) => setCleanTarget(s)
      const doClean = async () => {
        if (!cleanTarget) return
        const target = cleanTarget; setCleanTarget(null)
        await archiveAction(() => api('/snapshot/delete', { method: 'POST', body: { id: target.id, onlyIfExpired: true } }), target.id, `已清理到期快照副本 #${target.sequence}；原始会话与其他快照未受影响。`)
      }
      const doDeleteAll = async () => {
        setDeleteAllOpen(false)
        await archiveAction(
          () => api('/snapshots/delete', { method: 'POST', body: { sessionId, confirm: true } }),
          '*',
          r => tr('deleteAllDone').replace('{count}', String(r.deletedCount ?? 0))
            + (r.complete === false ? ` ${tr('deleteAllPartial').replace('{count}', String(r.deletedCount ?? 0)).replace('{failed}', String(r.failed?.length ?? 0))}` : ''),
        )
      }
      const onView = async (id) => {
        setBusyId(id)
        try { const data = await api(`/snapshot?id=${encodeURIComponent(id)}`); setViewing(data.snapshot) } catch (e) { showToast(errText(e), true, true) } finally { setBusyId(null) }
      }
      const onRollback = async (s) => {
        setBusyId(s.id)
        try { const data = await api('/rollback/preview', { method: 'POST', body: { sessionId, snapshotId: s.id } }); setPreview(data.preview) } catch (e) { showToast(errText(e), true, true) } finally { setBusyId(null) }
      }
      const confirmRollback = async () => {
        if (!preview) return
        setBusyId(preview.snapshotId)
        try {
          const data = await api('/rollback', { method: 'POST', body: { sessionId, snapshotId: preview.snapshotId, confirm: true, expectedSeq: preview.currentSeq } })
          setPreview(null)
          await Promise.all([loadSnapshots(), loadBoard(), reloadNotices()])
          showToast(`回退完成：恢复到 #${preview.target.sequence}；安全副本 ${data.safetySnapshotId} 已保留。原始日志未改写，外部副作用未撤销。`, false, true)
        } catch (e) { setPreview(null); showToast(`${tr('rollback')}失败（原状态保留）：${errText(e)}`, true, true); await Promise.all([loadBoard(), loadSnapshots()]) } finally { setBusyId(null) }
      }
      const counts = board?.counts
      return h('div', { className: 'cco-root', ref: rootRef, onScroll: () => { ui.scrollTop = rootRef.current?.scrollTop || 0 } },
        h('div', { className: 'cco-inner' },
          h('div', { className: 'cco-head' },
            h('div', null, h('h1', { className: 'cco-title' }, TITLE), h('p', { className: 'cco-sub' }, tr('subtitle'))),
            h('div', { className: 'cco-chips' },
              board?.engine?.activeBackend ? h('span', { className: 'cco-chip gB' }, h('span', { className: 'cco-status-dot' }), `${tr('backendLabel')}：${tr('on')}`) : h('span', { className: 'cco-chip' }, tr('backendLabel')),
              board?.engine ? h('span', { className: 'cco-chip' }, `${tr('memoryOnly')}`) : null,
              updateInfo ? h('span', { className: 'cco-chip', title: tr('hotUpdateTitle') }, `v${updateInfo.currentVersion}`) : null,
              h(UpdateControls, { update: updateInfo, busy: updateBusy, onCheck: checkUpdate, onInstall: installUpdate }),
            ),
          ),
          error ? h(Banner, { kind: 'error' }, `读取榜单失败：${error}`) : null,
          h(StatusToast, { toast }),
          updateInfo?.status === 'failed' ? h(Banner, { kind: 'error' }, updateInfo.message) : null,
          updateInfo?.status === 'available' ? h(Banner, { kind: 'ok' }, `${updateInfo.message}${tr('updateFound')}`) : null,
          updateInfo?.status === 'updated' ? h(Banner, { kind: 'ok' }, updateInfo.message) : null,
          updateInfo?.status === 'restart-required' ? h(Banner, { kind: 'warn' }, updateInfo.message) : null,
          h('div', { className: 'cco-subtabs', role: 'tablist', 'aria-label': TITLE },
            h('button', { type: 'button', role: 'tab', className: `cco-subtab${tab === 'ranking' ? ' active' : ''}`, 'aria-selected': tab === 'ranking' ? 'true' : 'false', onClick: () => switchSubtab('ranking') }, tr('ranking'), counts ? ` · ${counts.total}` : ''),
            h('button', { type: 'button', role: 'tab', className: `cco-subtab${tab === 'archive' ? ' active' : ''}`, 'aria-selected': tab === 'archive' ? 'true' : 'false', onClick: () => switchSubtab('archive') }, tr('archive'), snapshots.length ? ` · ${snapshots.length}` : ''),
          ),
          tab === 'ranking' ? h(React.Fragment, null,
            h('div', { className: 'cco-toolbar' },
              h('span', { className: 'cco-hint', style: { margin: 0, flex: '1 1 340px' } }, tr('boardNote')),
              counts ? h('div', { className: 'cco-chips' }, GRADES.map(g => h(GradeSummary, { key: g, grade: g, count: counts[g], retention: board.retention, rows: board.rows }))) : null,
              h(Btn, { kind: 'sm', onClick: () => { void loadBoard(); void loadSnapshots(); void reloadNotices() } }, tr('refresh')),
            ),
            board?.lastEngine ? h('div', { className: `cco-banner${board.lastEngine.status === 'blocked' || board.lastEngine.status === 'error' ? ' warn' : ''}`, style: { display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' } },
              h('strong', null, `${tr('status')}：`), h('span', null, `${board.lastEngine.status} · ${board.lastEngine.code}`), h('span', null, board.lastEngine.message),
              board.lastEngine.stats ? h('span', { className: 'cco-hint', style: { margin: 0 } }, `S=${board.lastEngine.stats.S} A=${board.lastEngine.stats.A} B=${board.lastEngine.stats.Bwritten}/${board.lastEngine.stats.B} C=${board.lastEngine.stats.C} D=${board.lastEngine.stats.D} · ${tr('cardTokens')} ${board.lastEngine.estimatedCardTokens ?? '—'} · ${tr('budget')} ${board.engine.rebuildBudgetTokens}`) : null,
            ) : null,
            loading && !board ? h('div', { className: 'cco-banner' }, tr('loading')) : null,
            board && board.rows.length === 0 ? h('div', { className: 'cco-banner' }, tr('empty')) : null,
            board && board.rows.length > 0 ? h('div', { className: 'cco-list', role: 'list', 'aria-label': tr('ranking') }, board.rows.map((row, index) => h(Row, { key: row.id, row, index, board, ui, force, onPatch, onLocate, onToast: showToast }))) : null,
            board ? h('div', { className: 'cco-hint' }, `最近刷新 ${fmtTime(board.generatedAt)} · 整个原始会话中 ${board.rows.length} 条用户输入；当前逻辑时间线参与者 ${board.activeForRebuildCount} 条。新输入约 1.5 秒内实时追加。`) : null,
          ) : h(ArchiveView, { sessionId, snapshots, archiveDays, setArchiveDays, onRefresh: () => { void loadSnapshots(); void loadBoard() }, onDeleteAll: () => setDeleteAllOpen(true), onView, onRollback, onExtend, onClean, busyId }),
        ),
        viewing ? h('div', { className: 'cco-modal-backdrop' },
          h('div', { className: 'cco-modal wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': '只读查看快照原文' },
            h('div', { className: 'cco-card-head' }, h('h3', null, `快照原文 · #${viewing.sequence} · ${viewing.id}`), h(Btn, { kind: 'sm', onClick: () => setViewing(null) }, tr('close'))),
            h('p', null, `只读查看。冻结 ${fmtTime(viewing.createdAt)}；到期 ${fmtTime(viewing.expiresAt)}；${bytes(viewing.sizeBytes)}；SHA-256 ${viewing.sha256}。查看不会续期。`),
            h('pre', { className: 'cco-full-json', tabIndex: 0 }, JSON.stringify(viewing.snapshot, null, 2)),
          ),
        ) : null,
        preview ? h('div', { className: 'cco-modal-backdrop' },
          h('div', { className: 'cco-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('rollbackTitle') },
            h('h3', null, tr('rollbackTitle')),
            preview.allowed ? null : h(Banner, { kind: 'error' }, `${tr('rollbackBlocked')}：${preview.blocker}`),
            h('div', { className: 'cco-grid', style: { marginTop: 10 } },
              h('div', { className: 'cco-kv' }, h('span', { className: 'k' }, tr('rollbackTo')), h('span', { className: 'v' }, `快照 #${preview.target.sequence} · ${fmtTime(preview.target.createdAt)}（事件 seq ${preview.target.targetSeq}）`)),
              h('div', { className: 'cco-kv' }, h('span', { className: 'k' }, '快照校验'), h('span', { className: 'v cco-mono' }, shortHash(preview.target.sha256))),
              h('div', { className: 'cco-kv' }, h('span', { className: 'k' }, '同一会话'), h('span', { className: 'v' }, preview.sessionId)),
            ),
            h('h4', null, tr('afterRecords')),
            h('div', { className: 'cco-chips' },
              h('span', { className: 'cco-chip' }, `${tr('inputs')} ${preview.willRemoveFromModel.inputs}`), h('span', { className: 'cco-chip' }, `${tr('replies')} ${preview.willRemoveFromModel.assistantReplies}`), h('span', { className: 'cco-chip' }, `${tr('toolCalls')} ${preview.willRemoveFromModel.toolCalls}`), h('span', { className: 'cco-chip' }, `${tr('toolResults')} ${preview.willRemoveFromModel.toolResults}`), h('span', { className: 'cco-chip' }, `${tr('other')} ${preview.willRemoveFromModel.otherRecords}`),
            ),
            h(Banner, { kind: 'warn' }, preview.warning),
            h('p', null, '确认后会先冻结当前状态为独立安全副本；随后在同一会话追加一个恢复型替换。恢复卡以角色标注转录快照内容，不声称复活原先多条原生角色消息。失败保持原状态。'),
            h('div', { className: 'cco-modal-actions' }, h(Btn, { onClick: () => setPreview(null) }, tr('cancel')), h(Btn, { kind: 'primary', disabled: !preview.allowed || busyId === preview.snapshotId, onClick: confirmRollback }, busyId === preview.snapshotId ? tr('rollingBack') : tr('confirmRollback'))),
          ),
        ) : null,
        cleanTarget ? h('div', { className: 'cco-modal-backdrop' },
          h('div', { className: 'cco-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('cleanTitle') },
            h('h3', null, tr('cleanTitle')), h('p', null, `将要清理：#${cleanTarget.sequence} · ${cleanTarget.id}`), h(Banner, { kind: 'warn' }, tr('cleanBody')),
            h('div', { className: 'cco-modal-actions' }, h(Btn, { onClick: () => setCleanTarget(null) }, tr('cancel')), h(Btn, { kind: 'danger', onClick: doClean }, tr('confirmClean'))),
          ),
        ) : null,
        deleteAllOpen ? h('div', { className: 'cco-modal-backdrop' },
          h('div', { className: 'cco-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('deleteAllTitle') },
            h('h3', null, tr('deleteAllTitle')),
            h('p', null, tr('deleteAllCount').replace('{count}', String(snapshots.length))),
            h(Banner, { kind: 'warn' }, tr('deleteAllSessionBody')),
            h('div', { className: 'cco-modal-actions' },
              h(Btn, { onClick: () => setDeleteAllOpen(false) }, tr('cancel')),
              h(Btn, { kind: 'danger', disabled: busyId === '*', onClick: doDeleteAll }, busyId === '*' ? tr('deleting') : tr('deleteAllConfirm')))),
        ) : null,
      )
    }

    function SettingsPage() {
      const [settings, setSettings] = useState(null)
      const [path, setPath] = useState('')
      const [mode, setMode] = useState('keep')
      const [days, setDays] = useState(7)
      const [hours, setHours] = useState(24)
      const [busy, setBusy] = useState(false)
      const [message, setMessage] = useState(null)
      const load = useCallback(async () => {
        try { const d = await api('/settings'); setSettings(d.settings); setPath(d.settings.snapshotDirectory); setDays(d.settings.defaultRetentionDays); setHours(d.settings.reminderLeadHours) } catch (e) { setMessage({ error: true, text: errText(e) }) }
      }, [])
      useEffect(() => { void load() }, [load])
      const save = async () => {
        if (!Number.isInteger(Number(days)) || Number(days) < 1 || Number(days) > 3650) { setMessage({ error: true, text: tr('invalidDays') }); return }
        if (!Number.isFinite(Number(hours)) || Number(hours) < 1 || Number(hours) > 720) { setMessage({ error: true, text: tr('invalidLead') }); return }
        setBusy(true); setMessage(null)
        try {
          const d = await api('/settings', { method: 'POST', body: { snapshotDirectory: path, directoryMode: mode, defaultRetentionDays: Number(days), reminderLeadHours: Number(hours) } })
          setSettings(d.settings); setPath(d.settings.snapshotDirectory); setMessage({ error: false, text: `${tr('settingsSaved')} ${d.message || ''}` })
          void reloadNotices()
        } catch (e) { setMessage({ error: true, text: `${tr('settingsFailed')}${errText(e)}` }); try { const d = await api('/settings'); setSettings(d.settings) } catch {} } finally { setBusy(false) }
      }
      if (!settings) return h('div', { className: 'cco-settings' }, h('p', null, message?.text || tr('loading')))
      return h('div', { className: 'cco-settings' },
        h('h3', null, tr('settingsTitle')),
        h('p', null, tr('settingsDesc')),
        h('div', { className: 'cco-card' },
          h('div', { className: 'cco-kv' }, h('span', { className: 'k' }, tr('currentPath')), h('span', { className: 'v cco-mono' }, settings.snapshotDirectory)),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 } }, h('span', { className: `cco-status-dot${settings.writable ? '' : ' bad'}` }), h('span', { style: { color: settings.writable ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)' } }, settings.writable ? tr('writable') : `${tr('notWritable')}：${settings.error || ''}`)),
          h('div', { className: 'cco-hint' }, `元数据索引 ${settings.indexFile} · 插件 v${settings.pluginVersion}`),
        ),
        h('div', { className: 'cco-settings-row' }, h('label', { htmlFor: 'cco-set-path' }, tr('changePath')), h('input', { id: 'cco-set-path', type: 'text', className: 'cco-input cco-mono', value: path, onChange: e => setPath(e.target.value), spellCheck: false }), h('div', { className: 'cco-hint' }, tr('pathHint')), h('div', null, h(Btn, { kind: 'sm', disabled: busy, onClick: () => setPath(settings.defaultDirectory) }, tr('resetDefaultPath')))),
        h('div', { className: 'cco-settings-row' }, h('label', { htmlFor: 'cco-set-mode' }, tr('directoryMode')), h('select', { id: 'cco-set-mode', className: 'cco-select', value: mode, onChange: e => setMode(e.target.value) }, h('option', { value: 'keep' }, tr('keepOld')), h('option', { value: 'migrate' }, tr('migrate'))), h('div', { className: 'cco-hint' }, '若路径未改变，不会迁移或改写任何旧引用。迁移采用校验复制，不删除旧目录。')),
        h('div', { className: 'cco-grid' },
          h('div', { className: 'cco-settings-row' }, h('label', { htmlFor: 'cco-set-days' }, tr('defaultDays')), h('input', { id: 'cco-set-days', type: 'number', min: 1, max: 3650, className: 'cco-input', value: days, onChange: e => setDays(Number(e.target.value)) })),
          h('div', { className: 'cco-settings-row' }, h('label', { htmlFor: 'cco-set-hours' }, tr('leadHours')), h('input', { id: 'cco-set-hours', type: 'number', min: 1, max: 720, className: 'cco-input', value: hours, onChange: e => setHours(Number(e.target.value)) })),
        ),
        message ? h(Banner, { kind: message.error ? 'error' : 'ok' }, message.text) : null,
        h('div', { className: 'cco-card-actions' }, h(Btn, { kind: 'primary', disabled: busy, onClick: save }, busy ? tr('saving') : tr('saveSettings'))),
        h('p', null, tr('settingsNote')),
      )
    }

    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'cco.locale')
      ctx.effect(() => {
        const style = document.createElement('style')
        style.setAttribute('data-cco-style', '')
        style.textContent = CSS
        document.head.appendChild(style)
        return () => { try { style.remove() } catch {} }
      }, 'cco.styles')
      const uiState = new Map()
      const uiFor = (sessionId) => { if (!uiState.has(sessionId)) uiState.set(sessionId, { subtab: 'ranking', expanded: new Set(), scrollTop: 0 }); return uiState.get(sessionId) }
      const findTab = (labels) => {
        const all = [...document.querySelectorAll('[data-conversation-tabs] [role="tab"], [role="menuitem"], [role="menu"] [role="menuitem"]')]
        return all.find(el => labels.includes(el.textContent.trim()))
      }
      const openOurTab = (sessionId) => {
        const target = findTab([TITLE, tr('tabTitle'), 'Context compression options'])
        if (target) { target.click(); return true }
        const candidates = [...document.querySelectorAll('button[aria-haspopup], button[aria-expanded]')]
        const more = candidates.find(el => /more|更多/i.test((el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('title') || '') + ' ' + el.textContent))
        if (more) {
          more.click()
          setTimeout(() => { const item = findTab([TITLE, tr('tabTitle'), 'Context compression options']); if (item) item.click() }, 60)
          return true
        }
        return false
      }
      ctx.effect(() => ctx.slots.inject('conversation.view', () => ctx.slots.register({
        name: 'conversation.view', id: 'context-compression-options', order: 60, locale: NS, label: () => t('tabTitle'),
        inject: (sessionId) => ({
          ccoUi: uiFor(sessionId),
          ccoLoadThrough: async (seq) => {
            const binding = ctx.sessions.binding(sessionId)
            if (typeof binding?.session?.loadThrough !== 'function') throw new Error('会话历史分页接口不可用')
            return binding.session.loadThrough(seq)
          },
        }),
      }, View)), 'cco.tab')
      const onReminderAction = async (action, id, days) => {
        const state = overlay.get()
        try {
          if (action === 'extend') await api('/snapshot/extend', { method: 'POST', body: { id, days } })
          else if (action === 'snooze') await api('/snapshot/snooze', { method: 'POST', body: { id, hours: 24 } })
          else if (action === 'delete') await api('/snapshot/delete', { method: 'POST', body: { id, onlyIfExpired: true } })
          else if (action === 'extend-all') { for (const s of state.notices.expired || []) await api('/snapshot/extend', { method: 'POST', body: { id: s.id, days } }) }
          else if (action === 'delete-all') { for (const s of state.notices.expired || []) await api('/snapshot/delete', { method: 'POST', body: { id: s.id, onlyIfExpired: true } }) }
          else if (action === 'delete-all-past') {
            const result = await api('/snapshots/delete', { method: 'POST', body: { confirm: true } })
            await reloadNotices()
            return result
          }
          else if (action === 'archive') { await reloadNotices(); const sid = (state.notices.expired?.[0] || state.notices.due?.[0])?.sessionId; if (sid) openOurTab(sid); return }
          await reloadNotices()
          return { ok: true }
        } catch (e) {
          await reloadNotices()
          try { console.warn('[context-compression-options] reminder action failed:', errText(e)) } catch {}
          return { ok: false, error: { message: errText(e) } }
        }
      }
      const OverlayEntry = () => h(OverlayHost, { onReturn: openOurTab, onAction: onReminderAction })
      ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay', id: 'context-compression-options-overlay', order: 90,
      }, OverlayEntry)), 'cco.overlay')
      ctx.effect(() => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ name: 'plugins.bundle.config', key: PACKAGE, locale: NS }, SettingsPage)), 'cco.settings')
      ctx.effect(() => {
        const first = setTimeout(() => { void reloadNotices() }, 900)
        const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void reloadNotices() }, 20000)
        return () => { clearTimeout(first); clearInterval(timer) }
      }, 'cco.reminders')
    }

    return {
      inject: ['slots', 'locale', 'sessions'],
      apply,
      _internals: { zh, en, CSS, View, Row, RowEditor, GradeSummary, UpdateControls, ArchiveView, StatusToast, NoticeModal, LocatorOverlay, SettingsPage, api, overlay, reloadNotices, createStore, noticeSignature, revealLocatedMessage, messageVisibleInViewport, labelOpacity, setLabelOpacity, clampLabelOpacity, readLabelOpacity, persistLabelOpacity, LABEL_OPACITY_KEY, LABEL_OPACITY_MIN, LABEL_OPACITY_MAX, LABEL_OPACITY_DEFAULT },
    }
  },
})
