window.__ModuleLoader__.load({
  id: 'dsh-migrate',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const ID = 'dsh-migrate'
    const NS = 'dshMigrate'

    const en = {
      'section.label': 'Migration',
      title: 'One-shot migration',
      subtitle:
        'Pack sessions, attachments, plugin profiles and (optionally) workspace files into one archive, then restore it on another Mac — home paths are rewritten automatically.',
      'export.title': 'Export this machine',
      'export.workspaces': 'Include workspace files',
      'export.workspaces.hint':
        'Copies every registered workspace (node_modules excluded). Can be large — leave it off if you already sync those folders.',
      'export.button': 'Build migration archive',
      'export.busy': 'Packing… this can take a minute for large homes.',
      'export.done': 'Archive ready',
      'import.title': 'Import on the new machine',
      'import.path': 'Archive path',
      'import.plan': 'Preview',
      'import.apply': 'Apply import',
      'import.busy': 'Working…',
      'import.done': 'Import applied',
      'import.confirm': 'Existing sessions are never overwritten; conflicts are skipped.',
      'import.workspaces': 'Also restore workspace files',
      'import.workspaces.hint': 'Off by default. On Windows, symlinks and virtualenvs are skipped; existing files are never overwritten.',
      'archives.title': 'Existing archives',
      'archives.empty': 'No archives yet.',
      'col.name': 'File',
      'col.size': 'Size',
      'col.time': 'Created',
      'plan.mapping': 'Path mapping',
      'plan.sessions': 'Sessions',
      'plan.attachments': 'Attachments',
      'plan.workspaces': 'Workspaces',
      'plan.profiles': 'Profiles',
      'plan.warn': 'Notes',
      'plan.none': 'No preview yet.',
      'error': 'Request failed',
      'refresh': 'Refresh',
      'post': 'After import: reinstall plugin dependencies (pnpm --dir <profile> install), then restart DSH.',
    }

    const zh = {
      'section.label': '迁移助手',
      title: '一键完整迁移',
      subtitle:
        '把会话、附件、插件 profile 和（可选）工作区文件打成一个迁移包，在新 Mac 上一键还原；家目录路径会自动重写。',
      'export.title': '导出这台机器',
      'export.workspaces': '同时打包工作区文件',
      'export.workspaces.hint':
        '打包全部已登记工作区（排除 node_modules）。可能很大；如果这些目录本来就有云同步，可以不开。',
      'export.button': '生成迁移包',
      'export.busy': '正在打包… 数据多时需要一两分钟。',
      'export.done': '迁移包已生成',
      'import.title': '在新机器上导入',
      'import.path': '迁移包路径',
      'import.plan': '预览',
      'import.apply': '执行导入',
      'import.busy': '处理中…',
      'import.done': '导入完成',
      'import.confirm': '已存在的同名会话不会被覆盖，冲突会跳过。',
      'import.workspaces': '同时还原工作区文件',
      'import.workspaces.hint': '默认关闭。Windows 上会跳过符号链接和虚拟环境；同名文件不会被覆盖。',
      'archives.title': '已有迁移包',
      'archives.empty': '还没有迁移包。',
      'col.name': '文件',
      'col.size': '大小',
      'col.time': '生成时间',
      'plan.mapping': '路径映射',
      'plan.sessions': '会话',
      'plan.attachments': '附件',
      'plan.workspaces': '工作区',
      'plan.profiles': 'Profile',
      'plan.warn': '提示',
      'plan.none': '还没有预览。',
      'error': '请求失败',
      'refresh': '刷新',
      'post': '导入后：重新安装插件依赖（pnpm --dir <profile> install），然后重启 DSH。',
    }

    const s = {
      root: {
        boxSizing: 'border-box',
        padding: '20px 22px 28px',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
        lineHeight: 1.55,
        overflowY: 'auto',
        height: '100%',
      },
      h1: { fontSize: '16px', fontWeight: 600, margin: '0 0 6px' },
      sub: { color: 'var(--dsw-alias-label-tertiary)', margin: '0 0 18px', maxWidth: '640px' },
      card: {
        border: '0.5px solid var(--dsw-alias-border-l3)',
        borderRadius: 'var(--dsw-radius-lg, 8px)',
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '14px 16px',
        marginBottom: '14px',
      },
      cardTitle: { fontSize: '13px', fontWeight: 600, margin: '0 0 10px' },
      row: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
      label: { color: 'var(--dsw-alias-label-secondary)' },
      input: {
        flex: '1 1 320px',
        minWidth: '220px',
        boxSizing: 'border-box',
        padding: '6px 9px',
        borderRadius: '6px',
        border: '0.5px solid var(--dsw-alias-border-l3)',
        background: 'var(--dsw-alias-bg-layer-2, transparent)',
        color: 'inherit',
        font: 'inherit',
      },
      button: {
        padding: '6px 14px',
        borderRadius: '6px',
        border: '0.5px solid var(--dsw-alias-border-l3)',
        background: 'var(--dsw-alias-bg-layer-2, transparent)',
        color: 'inherit',
        font: 'inherit',
        cursor: 'pointer',
      },
      primary: {
        padding: '6px 14px',
        borderRadius: '6px',
        border: '0.5px solid transparent',
        background: '#4D6BFE',
        color: '#fff',
        font: 'inherit',
        cursor: 'pointer',
        opacity: 1,
      },
      hint: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '12px', margin: '6px 0 0' },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' },
      th: {
        textAlign: 'left',
        color: 'var(--dsw-alias-label-tertiary)',
        fontWeight: 500,
        padding: '4px 8px',
        borderBottom: '0.5px solid var(--dsw-alias-border-l3)',
      },
      td: { padding: '5px 8px', borderBottom: '0.5px solid var(--dsw-alias-border-l3)' },
      pre: {
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
        background: 'var(--dsw-alias-bg-layer-2, transparent)',
        border: '0.5px solid var(--dsw-alias-border-l3)',
        borderRadius: '6px',
        padding: '8px 10px',
        margin: '8px 0 0',
        fontSize: '12px',
      },
      ok: { color: 'var(--dsw-alias-label-success, #2f9e44)' },
      err: { color: 'var(--dsw-alias-label-danger, #e03131)' },
      warn: { color: 'var(--dsw-alias-label-warning, #f08c00)' },
      list: { margin: '6px 0 0', paddingLeft: '18px', color: 'var(--dsw-alias-label-secondary)' },
      kbd: {
        fontFamily: 'var(--dsw-font-markdown-code-block, monospace)',
        fontSize: '12px',
      },
    }

    function fmtSize(bytes) {
      const n = Number(bytes) || 0
      if (n < 1024) return `${n} B`
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
      if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
      return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
    }

    async function post(path, body) {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      const data = await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}` }))
      if (!data.ok) throw new Error(data.error || `HTTP ${response.status}`)
      return data
    }

    function Section({ t }) {
      const [archives, setArchives] = React.useState([])
      const [busy, setBusy] = React.useState('')
      const [error, setError] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const [includeWorkspaces, setIncludeWorkspaces] = React.useState(false)
      const [tarPath, setTarPath] = React.useState('')
      const [restoreWorkspaces, setRestoreWorkspaces] = React.useState(false)
      const [plan, setPlan] = React.useState(null)

      const loadArchives = React.useCallback(async () => {
        try {
          const response = await fetch('api/dsh-migrate/archives')
          const data = await response.json()
          if (!data.ok) throw new Error(data.error || `HTTP ${response.status}`)
          setArchives(Array.isArray(data.archives) ? data.archives : [])
          setTarPath((current) => current || data.archives?.[0]?.file || '')
        } catch (e) {
          setError(String(e.message || e))
        }
      }, [])

      React.useEffect(() => {
        loadArchives()
      }, [loadArchives])

      const onExport = async () => {
        setBusy('export')
        setError('')
        setNotice('')
        try {
          const data = await post('api/dsh-migrate/export', { includeWorkspaces })
          setNotice(`${t('export.done')}: ${data.file} (${fmtSize(data.size)})`)
          await loadArchives()
          setTarPath((current) => current || data.file)
        } catch (e) {
          setError(String(e.message || e))
        } finally {
          setBusy('')
        }
      }

      const onPlan = async () => {
        setBusy('plan')
        setError('')
        setNotice('')
        setPlan(null)
        try {
          const data = await post('api/dsh-migrate/import', { tarPath, dryRun: true, restoreWorkspaces })
          setPlan(data.plan)
        } catch (e) {
          setError(String(e.message || e))
        } finally {
          setBusy('')
        }
      }

      const onApply = async () => {
        setBusy('apply')
        setError('')
        setNotice('')
        try {
          const data = await post('api/dsh-migrate/import', { tarPath, dryRun: false, restoreWorkspaces })
          setPlan(data.plan)
          setNotice(t('import.done'))
        } catch (e) {
          setError(String(e.message || e))
        } finally {
          setBusy('')
        }
      }

      const rows = archives.map((a) =>
        h('tr', { key: a.file },
          h('td', { style: s.td }, a.name),
          h('td', { style: s.td }, fmtSize(a.size)),
          h('td', { style: s.td }, String(a.mtime).replace('T', ' ').slice(0, 19)),
        ),
      )

      const planView = plan
        ? h('div', null,
            plan.mapping
              ? h('p', { style: { margin: '8px 0 0' } },
                  h('span', { style: s.label }, `${t('plan.mapping')}: `),
                  h('span', { style: s.kbd }, `${plan.mapping.oldUserHome} → ${plan.mapping.newUserHome}`),
                )
              : null,
            h('p', { style: { margin: '4px 0 0' } },
              h('span', { style: s.label }, `${t('plan.sessions')}: `),
              `${plan.sessions?.add ?? 0} / ${plan.sessions?.total ?? 0}`,
              ` (skip ${plan.sessions?.skip ?? 0})`,
            ),
            h('p', { style: { margin: '4px 0 0' } },
              h('span', { style: s.label }, `${t('plan.attachments')}: `),
              String(plan.attachments ?? 0),
            ),
            h('p', { style: { margin: '4px 0 0' } },
              h('span', { style: s.label }, `${t('plan.workspaces')}: `),
              `${plan.workspaces?.restore ?? 0} (total ${plan.workspaces?.total ?? 0})`,
            ),
            h('p', { style: { margin: '4px 0 0' } },
              h('span', { style: s.label }, `${t('plan.profiles')}: `),
              (plan.profiles || []).join(', ') || '-',
            ),
            (plan.warnings || []).length > 0
              ? h('div', null,
                  h('p', { style: { margin: '8px 0 0', color: 'var(--dsw-alias-label-warning, #f08c00)' } }, t('plan.warn')),
                  h('ul', { style: s.list }, (plan.warnings || []).map((w, i) => h('li', { key: i }, w))),
                )
              : null,
          )
        : h('p', { style: s.hint }, t('plan.none'))

      return h('div', { style: s.root, 'data-dsh-migrate': true },
        h('h1', { style: s.h1 }, t('title')),
        h('p', { style: s.sub }, t('subtitle')),

        h('section', { style: s.card },
          h('h2', { style: s.cardTitle }, t('export.title')),
          h('div', { style: s.row },
            h('label', { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
              h('input', {
                type: 'checkbox',
                checked: includeWorkspaces,
                onChange: (e) => setIncludeWorkspaces(e.target.checked),
              }),
              h('span', null, t('export.workspaces')),
            ),
            h('button', {
              type: 'button',
              style: s.primary,
              disabled: busy !== '',
              onClick: onExport,
            }, busy === 'export' ? t('export.busy') : t('export.button')),
          ),
          h('p', { style: s.hint }, t('export.workspaces.hint')),
        ),

        h('section', { style: s.card },
          h('h2', { style: s.cardTitle }, t('import.title')),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' } },
            h('input', {
              type: 'checkbox',
              checked: restoreWorkspaces,
              onChange: (e) => setRestoreWorkspaces(e.target.checked),
            }),
            h('span', null, t('import.workspaces')),
          ),
          h('p', { style: s.hint }, t('import.workspaces.hint')),
          h('div', { style: s.row },
            h('input', {
              style: s.input,
              value: tarPath,
              placeholder: '~/.dsh/migrate/dsh-migrate-….tar.gz',
              onChange: (e) => setTarPath(e.target.value),
            }),
            h('button', { type: 'button', style: s.button, disabled: busy !== '', onClick: onPlan },
              busy === 'plan' ? t('import.busy') : t('import.plan')),
            h('button', {
              type: 'button',
              style: s.primary,
              disabled: busy !== '' || !plan,
              onClick: onApply,
            }, busy === 'apply' ? t('import.busy') : t('import.apply')),
          ),
          h('p', { style: s.hint }, t('import.confirm')),
          planView,
        ),

        notice ? h('p', { style: s.ok }, notice) : null,
        error ? h('p', { style: s.err }, `${t('error')}: ${error}`) : null,

        h('section', { style: s.card },
          h('div', { style: s.row },
            h('h2', { style: { ...s.cardTitle, margin: 0, flex: 1 } }, t('archives.title')),
            h('button', { type: 'button', style: s.button, onClick: loadArchives }, t('refresh')),
          ),
          archives.length === 0
            ? h('p', { style: s.hint }, t('archives.empty'))
            : h('table', { style: s.table },
                h('thead', null,
                  h('tr', null,
                    h('th', { style: s.th }, t('col.name')),
                    h('th', { style: s.th }, t('col.size')),
                    h('th', { style: s.th }, t('col.time')),
                  ),
                ),
                h('tbody', null, rows),
              ),
        ),

        h('p', { style: s.hint }, t('post')),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), `${ID}: dictionaries`)
        ctx.effect(
          () =>
            ctx.slots.inject('settings.section', () =>
              ctx.slots.register(
                {
                  name: 'settings.section',
                  id: ID,
                  order: 61,
                  label: () => t('section.label'),
                  locale: NS,
                  inject: () => ({ t }),
                },
                Section,
              ),
            ),
          `${ID}: settings section`,
        )
      },
    }
  },
})
