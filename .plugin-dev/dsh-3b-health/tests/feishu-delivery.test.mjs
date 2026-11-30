/**
 * 飞书投递模块回归测试：配置解析、lark-cli 定位、参数构造与输出解析。
 * 不触碰网络与真实凭据，发送路径通过注入的 exec 观察参数。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSendArgs, parseSendOutput, readFeishuConfig, sendFeishuMessage } from '../scripts/feishu-delivery.mjs'

function tempRuntime(files) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-3b-feishu-'))
  for (const [name, content] of Object.entries(files || {})) {
    writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content), 'utf8')
  }
  return dir
}

test('a missing config file disables Feishu delivery', () => {
  const dir = tempRuntime({})
  try {
    assert.equal(readFeishuConfig(dir), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an enabled config resolves the chat id and defaults to the bot identity', () => {
  const dir = tempRuntime({ 'dsh-feishu-delivery.json': { enabled: true, chatId: 'ou_0d83a828468d0d55cdfdd2f5693fc35e' } })
  try {
    assert.deepEqual(readFeishuConfig(dir), { chatId: 'ou_0d83a828468d0d55cdfdd2f5693fc35e', as: 'bot' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a disabled config sends nothing', () => {
  const dir = tempRuntime({ 'dsh-feishu-delivery.json': { enabled: false, chatId: 'oc_a1edeeff1dbfb6ca2d2e6f746fbb0ff5' } })
  try {
    assert.equal(readFeishuConfig(dir), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a target that is neither ou_ nor oc_ is rejected', () => {
  const dir = tempRuntime({ 'dsh-feishu-delivery.json': { enabled: true, chatId: 'chen' } })
  try {
    assert.throws(() => readFeishuConfig(dir), /ou_/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('broken JSON names the file that failed', () => {
  const dir = tempRuntime({ 'dsh-feishu-delivery.json': '{ not json' })
  try {
    assert.throws(() => readFeishuConfig(dir), /dsh-feishu-delivery\.json/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an open_id target sends with --user-id and an oc_ target with --chat-id', () => {
  const user = buildSendArgs({ chatId: 'ou_abc', as: 'bot' }, { text: 'hi' })
  assert.deepEqual(user, ['im', '+messages-send', '--as', 'bot', '--format', 'json', '--user-id', 'ou_abc', '--text', 'hi'])
  const chat = buildSendArgs({ chatId: 'oc_abc', as: 'user' }, { imagePath: '/tmp/x.jpg' })
  assert.deepEqual(chat, ['im', '+messages-send', '--as', 'user', '--format', 'json', '--chat-id', 'oc_abc', '--image', '/tmp/x.jpg'])
})

test('a successful lark-cli answer yields the message id', () => {
  const result = parseSendOutput('uploading image: x.jpg\n' + JSON.stringify({ ok: true, data: { chat_id: 'oc_1', message_id: 'om_1' } }))
  assert.deepEqual(result, { chatId: 'oc_1', messageId: 'om_1' })
})

test('a failed lark-cli answer surfaces the server reason', () => {
  assert.throws(
    () => parseSendOutput(JSON.stringify({ ok: false, error: { message: 'Bot/User can NOT be out of the chat.' } })),
    /Bot\/User can NOT be out of the chat/,
  )
})

test('sending an image passes the file path and rejects a missing file', () => {
  const dir = tempRuntime({ 'report.jpg': 'x' })
  const imagePath = join(dir, 'report.jpg')
  const calls = []
  try {
    const result = sendFeishuMessage(
      { chatId: 'ou_abc', as: 'bot' },
      { imagePath },
      { cliPath: '/fake/lark-cli', exec: (file, args) => { calls.push([file, args]); return JSON.stringify({ ok: true, data: { chat_id: 'oc_1', message_id: 'om_2' } }) } },
    )
    assert.equal(result.messageId, 'om_2')
    assert.equal(calls[0][0], '/fake/lark-cli')
    assert.ok(calls[0][1].includes(imagePath))
    assert.throws(
      () => sendFeishuMessage({ chatId: 'ou_abc', as: 'bot' }, { imagePath: join(dir, 'missing.jpg') }, { cliPath: '/fake/lark-cli', exec: () => '' }),
      /图片不存在/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a failing exec becomes an actionable error', () => {
  const error = new Error('boom')
  error.stderr = 'access denied: missing scope'
  assert.throws(
    () => sendFeishuMessage({ chatId: 'ou_abc', as: 'bot' }, { text: 'hi' }, { cliPath: '/fake/lark-cli', exec: () => { throw error } }),
    /missing scope/,
  )
})
