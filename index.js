/**
 * Host half of dsh-migrate: three authenticated routes that drive the
 * migration engine in ./lib/migrate.js.
 *
 * Routes (all relative to the Web GUI origin):
 *   GET  /api/dsh-migrate/archives   list existing archives
 *   POST /api/dsh-migrate/export     build one archive
 *   POST /api/dsh-migrate/import     plan or apply an import
 */
import { defaultHome, exportArchive, importArchive, listArchives } from './lib/migrate.js'

export const inject = ['connection']

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function errorMessage(error) {
  return String(error?.message ?? error)
}

export function apply(ctx) {
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: '/api/dsh-migrate/archives',
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: async () => {
          try {
            return json({ ok: true, home: defaultHome(), archives: await listArchives() })
          } catch (error) {
            return json({ ok: false, error: errorMessage(error) }, 500)
          }
        },
      }),
    'dsh-migrate: archives route',
  )

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: '/api/dsh-migrate/export',
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          let body = {}
          try {
            body = await request.json()
          } catch {
            /* empty body is fine */
          }
          try {
            const result = await exportArchive({
              includeWorkspaces: Boolean(body?.includeWorkspaces),
            })
            return json({ ok: true, ...result })
          } catch (error) {
            return json({ ok: false, error: errorMessage(error) }, 500)
          }
        },
      }),
    'dsh-migrate: export route',
  )

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: '/api/dsh-migrate/import',
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          let body = {}
          try {
            body = await request.json()
          } catch {
            return json({ ok: false, error: '请求体不是合法 JSON' }, 400)
          }
          if (typeof body?.tarPath !== 'string' || body.tarPath.trim() === '') {
            return json({ ok: false, error: '缺少迁移包路径 tarPath' }, 400)
          }
          try {
            const plan = await importArchive({
              tarPath: body.tarPath.trim(),
              restoreWorkspaces: Boolean(body.restoreWorkspaces),
              dryRun: Boolean(body.dryRun),
            })
            return json({ ok: true, plan })
          } catch (error) {
            return json({ ok: false, error: errorMessage(error) }, 500)
          }
        },
      }),
    'dsh-migrate: import route',
  )
}
