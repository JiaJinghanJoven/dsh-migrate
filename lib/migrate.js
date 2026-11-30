/**
 * dsh-migrate — one-shot full migration for DeepSeek Harness.
 *
 * Package layout:
 *   manifest.json                     ← what this archive contains + source paths
 *   dsh/sessions/<projectKey>/<id>/   ← durable session logs (zstd JSONL)
 *   dsh/attachments/                  ← image / file attachments
 *   dsh/storages/workspace.json       ← workspace registry
 *   dsh/settings.yaml                 ← host settings (paths rewritten on import)
 *   dsh/profiles/<name>/…             ← package.json, cordis.patch.yml, created-plugins
 *   workspaces/<workspaceId>/…        ← optional: the files of each workspace
 *
 * Import rewrites the recorded home prefix (`/Users/jia` → the importing
 * user's home) in session directory names, inside every zstd session log,
 * in workspace.json and in profile `link:` dependencies. It never overwrites
 * an existing session; conflicts are skipped and reported.
 */
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import zlib from 'node:zlib'

const run = promisify(execFile)

export const SCHEMA = 1
export const ARCHIVE_PREFIX = 'dsh-migrate-'

export function defaultHome() {
  return process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
}

/**
 * DSH's session project-directory key for one cwd.
 * Mirrors @deepseek-ai/dsh-session-persistence-jsonl: separators (/ \ :) and
 * separator runs collapse to '-', [A-Za-z0-9._-] survive, every other UTF-16
 * code unit becomes ~XXXX, and the key is --<readable>-- (251 chars max).
 */
export function projectKey(cwd) {
  let readable = ''
  let separatorRun = false
  for (let i = 0; i < cwd.length; i += 1) {
    const ch = cwd[i]
    if (ch === '/' || ch === '\\' || ch === ':') {
      if (!separatorRun) readable += '-'
      separatorRun = true
    } else if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) {
      readable += ch
      separatorRun = false
    } else {
      readable += '~' + cwd.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')
      separatorRun = false
    }
  }
  return `--${(readable.replace(/^-+/, '') || 'root').slice(0, 251)}--`
}

/** Directory-name prefix shared by every session living under `home`. */
function projectKeyPrefixFor(home) {
  const key = projectKey(home)
  return `${key.slice(0, -2)}-`
}

/** Replace every occurrence of a byte string inside a Buffer. */
export function replaceInBuffer(buf, from, to) {
  if (from.length === 0) return buf
  const parts = []
  let start = 0
  for (;;) {
    const at = buf.indexOf(from, start)
    if (at === -1) break
    parts.push(buf.subarray(start, at), to)
    start = at + from.length
  }
  if (start === 0) return buf
  parts.push(buf.subarray(start))
  return Buffer.concat(parts)
}

/** Rewrite one project key directory name; keys outside the old home pass through. */
export function rewriteProjectKey(key, oldUserHome, newUserHome) {
  const prefix = projectKeyPrefixFor(oldUserHome)
  if (!key.startsWith(prefix)) return key
  return `${projectKeyPrefixFor(newUserHome)}${key.slice(prefix.length)}`
}

/**
 * Build the path mapper for one import. Same-OS imports swap the home prefix;
 * cross-OS imports also normalize separators to the target platform, so a
 * macOS /Users/jia/... path lands as C:\Users\bob\... on Windows.
 */
export function makeMapper({ oldHome, newHome, targetPlatform = process.platform }) {
  const sep = targetPlatform === 'win32' ? '\\' : '/'
  const normalize = (rest) => rest.replace(/[\\/]+/g, sep)
  const mapString = (value) => {
    if (typeof value !== 'string' || !oldHome || oldHome === '') return value
    const prefixed = value.match(/^(link:|file:)/i)
    if (prefixed && value.slice(prefixed[0].length).startsWith(oldHome)) {
      return prefixed[0] + newHome + normalize(value.slice(prefixed[0].length + oldHome.length))
    }
    if (value.startsWith(oldHome)) return newHome + normalize(value.slice(oldHome.length))
    if (!value.includes(oldHome)) return value
    return value.split(oldHome).join(newHome)
  }
  const mapValue = (value) => {
    if (Array.isArray(value)) return value.map(mapValue)
    if (value && typeof value === 'object') {
      const out = {}
      for (const [k, v] of Object.entries(value)) out[k] = mapValue(v)
      return out
    }
    return typeof value === 'string' ? mapString(value) : value
  }
  return { oldHome, newHome, sep, mapString, mapValue }
}

/**
 * Decompress → map every JSON string that mentions the old home → recompress.
 * Lines with no mention are copied verbatim, so untouched history keeps its
 * exact byte formatting.
 */
const ZSTD_MAGIC = 0xfd2fb528

/**
 * Locate complete Zstandard frames the way DSH's own reader does. A session
 * artifact is a concatenation of independently compressed frames (one per
 * durable batch), so a one-shot zstdDecompressSync would only return the first
 * frame and silently drop the rest of the conversation.
 */
export function scanZstdFrames(buffer) {
  const frames = []
  let offset = 0
  while (offset < buffer.length) {
    const start = offset
    if (buffer.length - offset < 4) return { frames, tornStart: start }
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) return { frames, tornStart: start }
    offset += 4
    if (offset === buffer.length) return { frames, tornStart: start }
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    if ((descriptor & 24) !== 0) return { frames, tornStart: start }
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 32) !== 0
    const checksum = (descriptor & 4) !== 0
    const dictionaryFlag = descriptor & 3
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    if (buffer.length - offset < remainingHeaderBytes) return { frames, tornStart: start }
    offset += remainingHeaderBytes
    for (;;) {
      if (buffer.length - offset < 3) return { frames, tornStart: start }
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 3
      const blockSize = blockHeader >>> 3
      if (blockType === 3) return { frames, tornStart: start }
      const payloadBytes = blockType === 1 ? 1 : blockSize
      if (buffer.length - offset < payloadBytes) return { frames, tornStart: start }
      offset += payloadBytes
      if (lastBlock) break
    }
    if (checksum) {
      if (buffer.length - offset < 4) return { frames, tornStart: start }
      offset += 4
    }
    frames.push({ start, end: offset })
  }
  return { frames }
}

/** Decode every complete frame; a torn tail is dropped (DSH repairs it on open). */
export function decodeSessionLog(buffer) {
  const { frames, tornStart } = scanZstdFrames(buffer)
  const parts = frames.map((frame) => zlib.zstdDecompressSync(buffer.subarray(frame.start, frame.end)))
  return { plain: Buffer.concat(parts), frames: frames.length, torn: tornStart !== undefined }
}

export function rewriteSessionLog(buffer, mapper) {
  // Nothing to remap: copy the artifact byte for byte.
  if (!mapper.oldHome || mapper.oldHome === mapper.newHome) return buffer
  const { plain } = decodeSessionLog(buffer)
  const text = plain.toString('utf8')
  // Windows homes contain backslashes, which JSON escapes inside the log; look
  // for both the raw and the escaped spelling before parsing a line.
  const escapedHome = mapper.oldHome ? JSON.stringify(mapper.oldHome).slice(1, -1) : ''
  const hit = mapper.oldHome
    ? text.includes(mapper.oldHome) || (escapedHome !== '' && text.includes(escapedHome))
    : false
  if (!hit) return buffer
  const lines = text.split('\n')
  const out = lines.map((line) => {
    if (line === '') return line
    const lineHit = line.includes(mapper.oldHome) || (escapedHome !== '' && line.includes(escapedHome))
    if (!lineHit) return line
    try {
      return JSON.stringify(mapper.mapValue(JSON.parse(line)))
    } catch {
      return line.split(mapper.oldHome).join(mapper.newHome)
    }
  })
  return zlib.zstdCompressSync(Buffer.from(out.join('\n'), 'utf8'), {
    params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 },
  })
}

function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function exists(p) {
  try {
    await fsp.lstat(p)
    return true
  } catch {
    return false
  }
}

async function readJson(p) {
  return JSON.parse(await fsp.readFile(p, 'utf8'))
}

async function sha256File(p) {
  const hash = crypto.createHash('sha256')
  const stream = fs.createReadStream(p)
  for await (const chunk of stream) hash.update(chunk)
  return hash.digest('hex')
}

/** Directories never copied when snapshotting a workspace's files. */
const WORKSPACE_SKIP = new Set(['node_modules', '__pycache__', '.DS_Store'])
const WORKSPACE_SKIP_PREFIXES = ['.venv', 'venv/']
const WORKSPACE_SKIP_NAMES = ['.DS_Store']
function skipWorkspaceEntry(name) {
  return WORKSPACE_SKIP.has(name) || WORKSPACE_SKIP_PREFIXES.some((prefix) => name.startsWith(prefix))
}

async function copyTree(src, dst, { skip = WORKSPACE_SKIP, onSkip, skipExisting = false, onSkipExisting } = {}) {
  const stat = await fsp.lstat(src)
  if (stat.isSymbolicLink()) {
    // Windows cannot create symlinks without privilege; copy the pointed-to
    // file instead, and skip links that point nowhere or to directories.
    try {
      const real = await fsp.realpath(src)
      const targetStat = await fsp.stat(real)
      if (targetStat.isFile()) {
        await fsp.mkdir(path.dirname(dst), { recursive: true })
        await fsp.copyFile(real, dst)
        return
      }
    } catch {
      /* broken or directory link */
    }
    onSkip?.(src)
    return
  }
  if (stat.isDirectory()) {
    await fsp.mkdir(dst, { recursive: true })
    for (const entry of await fsp.readdir(src, { withFileTypes: true })) {
      if (skipWorkspaceEntry(entry.name) || WORKSPACE_SKIP_NAMES.includes(entry.name)) {
        onSkip?.(path.join(src, entry.name))
        continue
      }
      await copyTree(path.join(src, entry.name), path.join(dst, entry.name), { skip, onSkip, skipExisting, onSkipExisting })
    }
    return
  }
  if (!stat.isFile()) return
  if (skipExisting && (await exists(dst))) {
    onSkipExisting?.(dst)
    return
  }
  await fsp.mkdir(path.dirname(dst), { recursive: true })
  await fsp.copyFile(src, dst)
  await fsp.chmod(dst, stat.mode & 0o777)
}

async function listProfileNames(home) {
  const dir = path.join(home, 'profiles')
  if (!(await exists(dir))) return []
  const names = []
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    if (entry.name.includes('.backup-')) continue
    if (
      (await exists(path.join(dir, entry.name, 'package.json'))) &&
      (await exists(path.join(dir, entry.name, 'cordis.patch.yml')))
    ) names.push(entry.name)
  }
  return names
}

async function countDirs(dir) {
  if (!(await exists(dir))) return 0
  const entries = await fsp.readdir(dir, { withFileTypes: true })
  return entries.filter((e) => e.isDirectory()).length
}

/** Session logs live at <sessions>/<projectKey>/<sessionId>/. */
async function countSessionDirs(dir) {
  if (!(await exists(dir))) return 0
  let n = 0
  for (const project of await fsp.readdir(dir, { withFileTypes: true })) {
    if (!project.isDirectory()) continue
    for (const session of await fsp.readdir(path.join(dir, project.name), { withFileTypes: true })) {
      if (session.isDirectory()) n += 1
    }
  }
  return n
}

async function countFiles(dir) {
  if (!(await exists(dir))) return 0
  let n = 0
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) n += await countFiles(path.join(dir, entry.name))
    else if (entry.isFile()) n += 1
  }
  return n
}

/**
 * Build a migration archive.
 * @returns {Promise<{file:string,size:number,manifest:object,warnings:string[]}>}
 */
export async function exportArchive({ home = defaultHome(), userHome = os.homedir(), includeWorkspaces = false, log = () => {} } = {}) {
  const warnings = []
  const outDir = path.join(home, 'migrate')
  const staging = path.join(outDir, `.staging-${crypto.randomUUID()}`)
  const file = path.join(outDir, `${ARCHIVE_PREFIX}${stamp()}.tar.gz`)
  await fsp.mkdir(outDir, { recursive: true })

  const manifest = {
    schema: SCHEMA,
    createdAt: new Date().toISOString(),
    source: {
      home,
      userHome,
      platform: process.platform,
      arch: process.arch,
      dshVersion: process.env.DSH_CLIENT_VERSION ?? null,
    },
    includeWorkspaces: Boolean(includeWorkspaces),
    sections: {},
    workspaces: [],
    warnings: [],
  }

  try {
    // ---- DSH state -------------------------------------------------------
    const sessionsDir = path.join(home, 'sessions')
    if (await exists(sessionsDir)) {
      log('复制会话日志…')
      await copyTree(sessionsDir, path.join(staging, 'dsh', 'sessions'), { onSkip: () => {} })
      manifest.sections.sessions = await countSessionDirs(sessionsDir)
    }

    const attachmentsDir = path.join(home, 'attachments')
    if (await exists(attachmentsDir)) {
      log('复制附件…')
      await copyTree(attachmentsDir, path.join(staging, 'dsh', 'attachments'))
      manifest.sections.attachments = await countFiles(attachmentsDir)
    }

    const workspaceFile = path.join(home, 'storages', 'workspace.json')
    if (await exists(workspaceFile)) {
      await fsp.mkdir(path.join(staging, 'dsh', 'storages'), { recursive: true })
      await fsp.copyFile(workspaceFile, path.join(staging, 'dsh', 'storages', 'workspace.json'))
      const parsed = await readJson(workspaceFile)
      const table = parsed?.tables?.workspaces ?? {}
      manifest.workspaces = Object.entries(table).map(([id, value]) => ({
        id,
        path: value?.path ?? '',
        title: value?.title ?? '',
      }))
      manifest.sections.workspaces = manifest.workspaces.length
    }

    for (const name of ['settings.yaml', 'settings.yml']) {
      const src = path.join(home, name)
      if (await exists(src)) {
        await fsp.copyFile(src, path.join(staging, 'dsh', name))
        manifest.sections.settings = name
        break
      }
    }

    const profiles = await listProfileNames(home)
    manifest.sections.profiles = profiles
    for (const name of profiles) {
      const src = path.join(home, 'profiles', name)
      const dst = path.join(staging, 'dsh', 'profiles', name)
      for (const rel of ['package.json', 'cordis.patch.yml', 'cordis.yml', 'pnpm-workspace.yaml']) {
        const from = path.join(src, rel)
        if (await exists(from)) {
          await fsp.mkdir(path.dirname(path.join(dst, rel)), { recursive: true })
          await fsp.copyFile(from, path.join(dst, rel))
        }
      }
      const created = path.join(src, 'created-plugins')
      if (await exists(created)) {
        log(`复制本地插件（${name}）…`)
        await copyTree(created, path.join(dst, 'created-plugins'))
      }
    }

    // ---- optional workspace files ---------------------------------------
    if (includeWorkspaces && manifest.workspaces.length > 0) {
      const skipped = []
      for (const workspace of manifest.workspaces) {
        if (!workspace.path || !(await exists(workspace.path))) {
          warnings.push(`工作区不存在，已跳过：${workspace.path}`)
          continue
        }
        log(`复制工作区文件：${workspace.title || workspace.path}`)
        await copyTree(
          workspace.path,
          path.join(staging, 'workspaces', workspace.id),
          { onSkip: (p) => skipped.push(p) },
        )
      }
      if (skipped.length > 0) {
        warnings.push(`工作区里跳过了 ${skipped.length} 个 node_modules/.DS_Store 条目（重新安装依赖即可）`)
      }
    }

    manifest.warnings = warnings
    await fsp.writeFile(path.join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')

    log('打包…')
    await run('tar', ['-czf', file, '-C', staging, '.'])
    const stat = await fsp.stat(file)
    const digest = await sha256File(file)

    return { file, size: stat.size, manifest, warnings, sha256: digest }
  } finally {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => {})
  }
}

/** List archives already produced in this home. */
export async function listArchives(home = defaultHome()) {
  const dir = path.join(home, 'migrate')
  if (!(await exists(dir))) return []
  const out = []
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.tar.gz')) continue
    const p = path.join(dir, entry.name)
    const stat = await fsp.stat(p)
    out.push({ file: p, name: entry.name, size: stat.size, mtime: stat.mtime.toISOString() })
  }
  return out.sort((a, b) => b.mtime.localeCompare(a.mtime))
}

function errorDetail(error) {
  const stderr = String(error?.stderr ?? '').trim()
  const text = stderr !== '' ? stderr : String(error?.message ?? error)
  return text.split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 300)
}

/** Extract selected archive members, tolerating entries Windows cannot write. */
async function extractMembers(tarPath, target, members) {
  try {
    await run('tar', ['-xzf', tarPath, '-C', target, ...members])
    return { warnings: [] }
  } catch (error) {
    const detail = errorDetail(error)
    return { warnings: detail ? [detail] : [], error: detail ? `（${detail}）` : '' }
  }
}

async function extract(tarPath, target, { excludeWorkspaces = false } = {}) {
  await fsp.mkdir(target, { recursive: true })
  const args = ['-xzf', tarPath, '-C', target]
  if (excludeWorkspaces) args.push('--exclude', './workspaces/*')
  try {
    await run('tar', args)
    return []
  } catch (error) {
    // Windows tar exits non-zero for entries it cannot write (symlinks,
    // unrepresentable names) even when everything else extracted. Accept the
    // result when the archive header is there and report what was skipped.
    if (!(await exists(path.join(target, 'manifest.json')))) throw error
    const stderr = String(error?.stderr ?? error?.message ?? '')
    const skipped = (stderr.match(/Can't create|skipping|Failed to extract/gi) ?? []).length
    return [
      skipped > 0
        ? `解包时 ${skipped} 个条目被跳过（Windows 不支持的链接或文件名），其余已写入`
        : '解包报告了警告，已按可用部分继续',
    ]
  }
}

function isArchiveName(name) {
  return typeof name === 'string' && name.endsWith('.tar.gz')
}

/** Read only the manifest of an archive (extracts to a temp dir first). */
export async function readArchive(tarPath) {
  if (!isArchiveName(tarPath)) throw new Error('请选择 .tar.gz 迁移包')
  const tmp = path.join(os.tmpdir(), `dsh-migrate-read-${crypto.randomUUID()}`)
  try {
    await extract(tarPath, tmp)
    const manifestPath = path.join(tmp, 'manifest.json')
    if (!(await exists(manifestPath))) throw new Error('包里没有 manifest.json，可能不是本插件生成的迁移包')
    const manifest = await readJson(manifestPath)
    const sessions = await countDirs(path.join(tmp, 'dsh', 'sessions'))
    const workspaces = await countDirs(path.join(tmp, 'workspaces'))
    return { manifest, sessions, workspaces }
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Plan or apply an import.
 * @param {{tarPath:string, home?:string, dryRun?:boolean, log?:Function}} options
 */
export async function importArchive({ tarPath, home = defaultHome(), newUserHome = os.homedir(), targetPlatform = process.platform, restoreWorkspaces = false, dryRun = false, log = () => {} } = {}) {
  if (!isArchiveName(tarPath)) throw new Error('请选择 .tar.gz 迁移包')
  if (!(await exists(tarPath))) throw new Error(`迁移包不存在：${tarPath}`)

  const tmp = path.join(home, 'migrate', `.import-${crypto.randomUUID()}`)
  const plan = {
    manifest: null,
    mapping: null,
    sessions: { total: 0, add: 0, skip: 0 },
    attachments: 0,
    workspaces: { total: 0, restore: 0 },
    profiles: [],
    warnings: [],
    applied: false,
  }

  try {
    log('解包…')
    // Workspace trees can contain symlinks a Windows host cannot create, so
    // they are extracted only when the caller explicitly asks for them.
    const extractWarnings = await extract(tarPath, tmp, { excludeWorkspaces: !restoreWorkspaces })
    plan.warnings.push(...extractWarnings)
    const manifestPath = path.join(tmp, 'manifest.json')
    if (!(await exists(manifestPath))) throw new Error('包里没有 manifest.json')
    const manifest = await readJson(manifestPath)
    plan.manifest = manifest

    const oldUserHome = manifest?.source?.userHome ?? ''
    const sourcePlatform = manifest?.source?.platform ?? process.platform
    const mapper = makeMapper({ oldHome: oldUserHome, newHome: newUserHome, targetPlatform })
    plan.mapping = {
      oldUserHome,
      newUserHome,
      changed: oldUserHome !== newUserHome,
      sourcePlatform,
      targetPlatform,
      crossPlatform: sourcePlatform !== targetPlatform,
    }

    // ---- sessions --------------------------------------------------------
    const srcSessions = path.join(tmp, 'dsh', 'sessions')
    const dstSessions = path.join(home, 'sessions')
    if (await exists(srcSessions)) {
      const projects = await fsp.readdir(srcSessions, { withFileTypes: true })
      const homePrefix = projectKeyPrefixFor(oldUserHome)
      plan.unmappedProjects = 0
      for (const project of projects) {
        if (!project.isDirectory()) continue
        if (!project.name.startsWith(homePrefix)) plan.unmappedProjects += 1
        const newKey = rewriteProjectKey(project.name, oldUserHome, newUserHome)
        const srcProject = path.join(srcSessions, project.name)
        for (const session of await fsp.readdir(srcProject, { withFileTypes: true })) {
          if (!session.isDirectory()) continue
          plan.sessions.total += 1
          const dst = path.join(dstSessions, newKey, session.name)
          if (await exists(dst)) {
            plan.sessions.skip += 1
            continue
          }
          plan.sessions.add += 1
        }
      }
      // attachment / workspace copies need the collected lists only when applying
    }

    // ---- attachments -----------------------------------------------------
    const srcAttachments = path.join(tmp, 'dsh', 'attachments')
    if (await exists(srcAttachments)) {
      plan.attachments = await countFiles(srcAttachments)
    }

    // ---- workspaces ------------------------------------------------------
    let workspaceTable = null
    const srcWorkspaceFile = path.join(tmp, 'dsh', 'storages', 'workspace.json')
    if (await exists(srcWorkspaceFile)) {
      workspaceTable = await readJson(srcWorkspaceFile)
      const table = workspaceTable?.tables?.workspaces ?? {}
      plan.workspaces.total = Object.keys(table).length
    }
    plan.workspaceRestoreRequested = Boolean(restoreWorkspaces && manifest.includeWorkspaces)
    if (plan.workspaceRestoreRequested) {
      log('解包工作区文件…')
      const result = await extractMembers(tarPath, tmp, ['./workspaces'])
      const extracted = path.join(tmp, 'workspaces')
      if (await exists(extracted)) {
        plan.workspaces.restore = await countDirs(extracted)
        if (result.warnings.length > 0) {
          plan.warnings.push(`工作区文件已部分解包：${result.warnings[0]}`)
        }
      } else {
        plan.warnings.push(`工作区文件解包失败，已跳过工作区还原；会话与附件不受影响。${result.error}`)
      }
    }

    plan.profiles = (manifest?.sections?.profiles ?? []).filter((n) => typeof n === 'string')

    if (dryRun) {
      plan.warnings = collectImportWarnings(plan, manifest)
      return plan
    }

    // ---- apply -----------------------------------------------------------
    if (plan.sessions.add > 0) {
      log('写入会话日志…')
      for (const project of await fsp.readdir(srcSessions, { withFileTypes: true })) {
        if (!project.isDirectory()) continue
        const newKey = rewriteProjectKey(project.name, oldUserHome, newUserHome)
        const srcProject = path.join(srcSessions, project.name)
        for (const session of await fsp.readdir(srcProject, { withFileTypes: true })) {
          if (!session.isDirectory()) continue
          const src = path.join(srcProject, session.name)
          const dst = path.join(dstSessions, newKey, session.name)
          if (await exists(dst)) continue
          await fsp.mkdir(dst, { recursive: true })
          for (const file of await fsp.readdir(src, { withFileTypes: true })) {
            if (!file.isFile()) continue
            const from = path.join(src, file.name)
            const to = path.join(dst, file.name)
            if (file.name.endsWith('.zstd') || file.name.endsWith('.jsonl.zstd')) {
              const buffer = await fsp.readFile(from)
              try {
                await fsp.writeFile(to, rewriteSessionLog(buffer, mapper))
              } catch {
                plan.warnings.push(`会话日志未重写（保持原样）：${path.basename(session.name)}`)
                await fsp.copyFile(from, to)
              }
            } else if (file.name !== 'session.lock') {
              await fsp.copyFile(from, to)
            }
          }
        }
      }
    }

    if (plan.attachments > 0 && (await exists(srcAttachments))) {
      log('写入附件…')
      const dstAttachments = path.join(home, 'attachments')
      await fsp.mkdir(dstAttachments, { recursive: true })
      for (const entry of await fsp.readdir(srcAttachments, { withFileTypes: true })) {
        const from = path.join(srcAttachments, entry.name)
        const to = path.join(dstAttachments, entry.name)
        if (await exists(to)) continue
        if (entry.isDirectory()) await copyTree(from, to)
        else if (entry.isFile()) await fsp.copyFile(from, to)
      }
    }

    if (workspaceTable) {
      log('合并工作区注册…')
      const dstFile = path.join(home, 'storages', 'workspace.json')
      await fsp.mkdir(path.dirname(dstFile), { recursive: true })
      const current = (await exists(dstFile)) ? await readJson(dstFile) : null
      const merged = mergeWorkspaces(current, workspaceTable, mapper)
      if (current) {
        await fsp.copyFile(dstFile, `${dstFile}.bak-${stamp()}`)
      }
      await fsp.writeFile(dstFile, JSON.stringify(merged, null, 2), 'utf8')
    }

    // ---- profiles --------------------------------------------------------
    if (plan.profiles.length > 0) {
      log('还原 profile 配置…')
      for (const name of plan.profiles) {
        const src = path.join(tmp, 'dsh', 'profiles', name)
        const dst = path.join(home, 'profiles', name)
        if (!(await exists(src))) continue
        await fsp.mkdir(dst, { recursive: true })
        for (const rel of ['package.json', 'cordis.patch.yml', 'cordis.yml', 'pnpm-workspace.yaml']) {
          const from = path.join(src, rel)
          if (!(await exists(from))) continue
          const to = path.join(dst, rel)
          if (await exists(to)) await fsp.copyFile(to, `${to}.bak-${stamp()}`)
          const text = await fsp.readFile(from, 'utf8')
          await fsp.writeFile(to, rel.endsWith('.json') ? mapJsonText(text, mapper) : mapTextPaths(text, mapper), 'utf8')
        }
        const createdSrc = path.join(src, 'created-plugins')
        if (await exists(createdSrc)) {
          for (const entry of await fsp.readdir(createdSrc, { withFileTypes: true })) {
            const from = path.join(createdSrc, entry.name)
            const to = path.join(dst, 'created-plugins', entry.name)
            if (await exists(to)) continue
            await copyTree(from, to)
          }
        }
      }
    }

    const srcSettings = path.join(tmp, 'dsh', 'settings.yaml')
    if (await exists(srcSettings)) {
      const dstSettings = path.join(home, 'settings.yaml')
      const text = await fsp.readFile(srcSettings, 'utf8')
      if (await exists(dstSettings)) await fsp.copyFile(dstSettings, `${dstSettings}.bak-${stamp()}`)
      await fsp.mkdir(path.dirname(dstSettings), { recursive: true })
      await fsp.writeFile(dstSettings, mapTextPaths(text, mapper), 'utf8')
    }

    if (plan.workspaces.restore > 0) {
      log('还原工作区文件…')
      const srcWorkspaces = path.join(tmp, 'workspaces')
      const byId = new Map((plan.manifest.workspaces ?? []).map((w) => [w.id, w]))
      for (const id of await fsp.readdir(srcWorkspaces)) {
        const entry = byId.get(id)
        if (!entry?.path) continue
        const targetPath = mapper.mapString(entry.path)
        let kept = 0
        await copyTree(path.join(srcWorkspaces, id), targetPath, {
          skipExisting: true,
          onSkipExisting: () => {
            kept += 1
          },
        })
        if (kept > 0) {
          plan.warnings.push(`工作区 ${entry.title || entry.path}：${kept} 个同名文件已存在，已保留本机版本`)
        }
        plan.workspaces.restored = (plan.workspaces.restored ?? 0) + 1
      }
    }

    plan.applied = true
    plan.warnings = collectImportWarnings(plan, manifest)
    return plan
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
}

function replacePrefix(value, from, to) {
  if (typeof value !== 'string' || !from) return value
  return value.startsWith(from) ? `${to}${value.slice(from.length)}` : value
}

function replaceTextPrefix(text, from, to) {
  if (typeof text !== 'string' || !from || from === to) return text
  return text.split(from).join(to)
}

/** Map path occurrences inside free text (YAML, patches) through the mapper. */
function mapTextPaths(text, mapper) {
  if (typeof text !== 'string' || !mapper.oldHome) return text
  const escaped = mapper.oldHome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`${escaped}[^\\s'"]*`, 'g')
  return text.replace(pattern, (match) => mapper.mapString(match))
}

/** Map a JSON document structurally so Windows paths stay valid JSON. */
function mapJsonText(text, mapper) {
  try {
    const value = JSON.parse(text)
    return JSON.stringify(mapper.mapValue(value), null, 2)
  } catch {
    return mapTextPaths(text, mapper)
  }
}

function normalizeWorkspacePath(value) {
  return String(value ?? '')
    .replace(/[\\/]+/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase()
}

function mergeWorkspaces(current, incoming, mapper) {
  const base = current ?? { unit: incoming?.unit ?? { name: 'workspace', version: 2 }, global: {}, tables: { workspaces: {} } }
  base.global ??= {}
  base.tables ??= { workspaces: {} }
  base.tables.workspaces ??= {}

  const incomingTable = incoming?.tables?.workspaces ?? {}
  const ids = new Set([...(base.global.workspaceIds ?? [])])
  // A machine that already opened the same folder has its own workspace id.
  // Match by path so the imported registry merges instead of duplicating it.
  const byPath = new Map()
  for (const [id, workspace] of Object.entries(base.tables.workspaces)) {
    byPath.set(normalizeWorkspacePath(workspace?.path), id)
  }
  for (const [id, value] of Object.entries(incomingTable)) {
    const mapped = mapper.mapValue(value)
    const existingId = byPath.get(normalizeWorkspacePath(mapped?.path))
    const targetId = existingId ?? (base.tables.workspaces[id] ? id : undefined)
    if (targetId !== undefined) {
      const existing = base.tables.workspaces[targetId]
      base.tables.workspaces[targetId] = {
        ...existing,
        sessionIds: Array.from(new Set([...(existing.sessionIds ?? []), ...(mapped.sessionIds ?? [])])),
      }
      continue
    }
    base.tables.workspaces[id] = mapped
    byPath.set(normalizeWorkspacePath(mapped?.path), id)
    ids.add(id)
  }
  base.global.workspaceIds = [...ids]
  if (!base.global.defaultWorkspaceId && incoming?.global?.defaultWorkspaceId) {
    base.global.defaultWorkspaceId = incoming.global.defaultWorkspaceId
  }
  return base
}

function collectImportWarnings(plan, manifest) {
  const warnings = [...(plan.warnings ?? [])]
  if (plan.mapping?.changed) {
    warnings.push(`路径将重写：${plan.mapping.oldUserHome} → ${plan.mapping.newUserHome}`)
  }
  if (plan.sessions.skip > 0) warnings.push(`已存在同名会话将跳过：${plan.sessions.skip} 条`)
  if (plan.unmappedProjects > 0) {
    warnings.push(`有 ${plan.unmappedProjects} 个会话目录不在旧家目录下，路径无法自动映射，保持原样`)
  }
  if ((plan.workspaces?.restore ?? 0) > 0) {
    warnings.push('将还原工作区文件：同名文件跳过，只补本机没有的文件')
  } else if (manifest?.includeWorkspaces && plan.workspaceRestoreRequested) {
    warnings.push('已勾选还原工作区文件，但解包失败：本次不改动任何项目文件，会话与附件照常导入')
  } else if (manifest?.includeWorkspaces) {
    warnings.push('包里含工作区文件，但未勾选「同时还原工作区文件」，本次不改动任何项目文件')
  }
  if ((manifest?.sections?.profiles ?? []).length > 0) {
    warnings.push('导入后需要重新安装插件依赖：pnpm --dir <profile> install（或重启 DSH 后由插件页重装）')
  }
  return warnings
}
