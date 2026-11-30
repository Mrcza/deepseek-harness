/**
 * 3B健康 · 飞书图片投递：把日报 JPEG 或一句话提醒通过 lark-cli 发到指定飞书会话。
 *
 * 配置 runtime/dsh-feishu-delivery.json：
 *   {"enabled":true,"chatId":"ou_..."}   # chatId 可以是用户 open_id(ou_) 或群 chat_id(oc_)
 * 也可用 DSH_FEISHU_CHAT_ID / DSH_FEISHU_AS 覆盖。凭据由 lark-cli 自己的配置与钥匙串管理，本模块不接触。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 投递配置文件在插件 runtime 目录中的文件名。 */
export const FEISHU_CONFIG_FILENAME = 'dsh-feishu-delivery.json'

/**
 * 读取飞书投递配置；文件缺失或 enabled 不为 true 时返回 null。
 * @param {string} runtimeDir 插件 runtime 目录
 * @returns {{ chatId: string, as: 'bot' | 'user' } | null} 规范化后的投递目标
 */
export function readFeishuConfig(runtimeDir) {
  const file = join(runtimeDir, FEISHU_CONFIG_FILENAME)
  let data = null
  if (existsSync(file)) {
    try {
      data = JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
      throw new Error('飞书投递配置解析失败：' + file + '：' + error.message)
    }
  }
  const chatId = String(process.env.DSH_FEISHU_CHAT_ID || (data && data.chatId) || '').trim()
  const enabled = process.env.DSH_FEISHU_CHAT_ID ? true : Boolean(data && data.enabled === true)
  if (!enabled || chatId === '') return null
  if (!/^(ou|oc)_[A-Za-z0-9]+$/.test(chatId)) {
    throw new Error('飞书投递目标必须是 ou_（用户）或 oc_（会话）开头的 id，当前为：' + chatId)
  }
  const as = String(process.env.DSH_FEISHU_AS || (data && data.as) || 'bot').toLowerCase() === 'user' ? 'user' : 'bot'
  return { chatId, as }
}

/**
 * 定位 lark-cli 可执行文件：显式覆盖 > DSH 检出的 pnpm 依赖 > PATH。
 * @param {string} dshRoot DSH 检出根目录
 * @returns {string} 可执行文件绝对路径
 */
export function resolveLarkCli(dshRoot) {
  const override = process.env.DSH_LARK_CLI
  if (override && existsSync(override)) return override
  const store = join(dshRoot, 'node_modules', '.pnpm')
  if (existsSync(store)) {
    const candidates = readdirSync(store)
      .filter((name) => name.startsWith('@larksuite+cli@'))
      .map((name) => join(store, name, 'node_modules', '@larksuite', 'cli', 'bin', 'lark-cli'))
      .filter((path) => existsSync(path))
      .sort()
    if (candidates.length) return candidates[candidates.length - 1]
  }
  const fromPath = ['/opt/homebrew/bin/lark-cli', '/usr/local/bin/lark-cli', join(homedir(), '.local', 'bin', 'lark-cli')]
    .find((path) => existsSync(path))
  if (fromPath) return fromPath
  throw new Error('未找到 lark-cli：设置 DSH_LARK_CLI 指向可执行文件，或把 lark-cli 装到 PATH')
}

/**
 * 构造一次 im +messages-send 调用的参数数组（不含可执行文件本身）。
 * @param {{ chatId: string, as: string }} target 投递目标
 * @param {{ text?: string, imagePath?: string }} payload 消息内容
 * @returns {string[]} lark-cli 参数
 */
export function buildSendArgs(target, payload) {
  const args = ['im', '+messages-send', '--as', target.as, '--format', 'json']
  if (target.chatId.startsWith('oc_')) args.push('--chat-id', target.chatId)
  else args.push('--user-id', target.chatId)
  if (payload.imagePath) args.push('--image', payload.imagePath)
  else args.push('--text', String(payload.text || ''))
  return args
}

/**
 * 解析 lark-cli 的 JSON 输出，失败时抛出带服务端原因的 Error。
 * @param {string} stdout lark-cli 标准输出
 * @returns {{ chatId: string | null, messageId: string | null }} 发送结果
 */
export function parseSendOutput(stdout) {
  const start = stdout.indexOf('{')
  const parsed = start < 0 ? null : JSON.parse(stdout.slice(start))
  if (!parsed || parsed.ok !== true) {
    const reason = parsed && parsed.error ? (parsed.error.message || parsed.error.type) : '输出无法解析'
    throw new Error('飞书发送失败：' + reason)
  }
  const data = parsed.data || {}
  return { chatId: data.chat_id || null, messageId: data.message_id || null }
}

/**
 * 通过 lark-cli 发送一条飞书消息（图片或文字）。
 * @param {{ chatId: string, as: string }} target 投递目标
 * @param {{ text?: string, imagePath?: string }} payload 消息内容
 * @param {{ exec?: Function, cliPath?: string, dshRoot?: string }} [options] 测试注入
 * @returns {{ chatId: string | null, messageId: string | null }} 发送结果
 */
export function sendFeishuMessage(target, payload, options = {}) {
  if (payload.imagePath) {
    if (!existsSync(payload.imagePath)) throw new Error('飞书投递图片不存在：' + payload.imagePath)
    const size = statSync(payload.imagePath).size
    if (size > 30 * 1024 * 1024) throw new Error('图片超过飞书 30MB 限制：' + size + ' 字节')
  }
  const cliPath = options.cliPath || resolveLarkCli(options.dshRoot || process.cwd())
  const args = buildSendArgs(target, payload)
  const exec = options.exec || ((file, argv) => execFileSync(file, argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024 }))
  let stdout
  try {
    stdout = exec(cliPath, args)
  } catch (error) {
    const stderr = error && error.stderr ? String(error.stderr).trim() : ''
    const detail = stderr || (error instanceof Error ? error.message : String(error))
    throw new Error('调用 lark-cli 失败：' + detail.slice(0, 400))
  }
  return parseSendOutput(String(stdout || ''))
}
