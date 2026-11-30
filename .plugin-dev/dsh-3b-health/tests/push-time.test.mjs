/**
 * 推送设置回归测试：index.js 未导出内部函数，测试把源码复制成临时模块再断言。
 * 覆盖时间归一化、HH:MM 渲染、launchd plist 的 StartCalendarInterval，
 * 以及 /api/3b-health/push 的入参校验（非法入参在触碰 launchd 之前就被拒绝）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** The probe lives in the temp dir so a read-only plugin checkout can still run the suite. */
async function loadPushHelpers() {
  const source = readFileSync(join(pluginRoot, 'index.js'), 'utf8')
  const probe = join(mkdtempSync(join(tmpdir(), 'dsh-3b-push-')), 'helpers.mjs')
  writeFileSync(probe, source + '\nexport { normalizePushTime, pushTimeText, pushPlistText, handleFetchRequest }\n', 'utf8')
  try {
    return await import('file://' + probe)
  } finally {
    unlinkSync(probe)
  }
}

const { normalizePushTime, pushTimeText, pushPlistText, handleFetchRequest } = await loadPushHelpers()

test('normalizePushTime keeps any valid hour and minute', () => {
  assert.deepEqual(normalizePushTime(7, 30), { hour: 7, minute: 30 })
  assert.deepEqual(normalizePushTime(0, 0), { hour: 0, minute: 0 })
  assert.deepEqual(normalizePushTime(23, 59), { hour: 23, minute: 59 })
})

test('normalizePushTime falls back to 10:00 for unusable input', () => {
  assert.deepEqual(normalizePushTime(24, 0), { hour: 10, minute: 0 })
  assert.deepEqual(normalizePushTime(-1, 5), { hour: 10, minute: 5 })
  assert.deepEqual(normalizePushTime(9.5, 60), { hour: 10, minute: 0 })
  assert.deepEqual(normalizePushTime(undefined, undefined), { hour: 10, minute: 0 })
})

test('pushTimeText pads both fields to HH:MM', () => {
  assert.equal(pushTimeText({ hour: 7, minute: 5 }), '07:05')
  assert.equal(pushTimeText({ hour: 0, minute: 0 }), '00:00')
  assert.equal(pushTimeText({ hour: 23, minute: 59 }), '23:59')
})

test('the LaunchAgent runs the report script at the chosen time', () => {
  const plist = pushPlistText('/usr/bin/node', '/p/scripts/focus-report-image.mjs', '/p', '/p/runtime/push.log', { hour: 7, minute: 5 })
  assert.match(plist, /<key>Hour<\/key>\s*<integer>7<\/integer>/)
  assert.match(plist, /<key>Minute<\/key>\s*<integer>5<\/integer>/)
  assert.ok(plist.includes('<string>--send</string>'))
  assert.ok(plist.includes('Asia/Shanghai'))
})

async function postPush(body) {
  const request = new Request('http://127.0.0.1:3090/api/3b-health/push', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const response = await handleFetchRequest(request)
  return { status: response.status, body: await response.json() }
}

test('rejects an out-of-range hour before touching launchd', async () => {
  const { status, body } = await postPush({ enabled: true, hour: 24, minute: 0 })
  assert.equal(status, 400)
  assert.match(body.error, /hour/)
})

test('rejects an out-of-range minute before touching launchd', async () => {
  const { status, body } = await postPush({ enabled: true, hour: 9, minute: 60 })
  assert.equal(status, 400)
  assert.match(body.error, /minute/)
})

test('rejects a non-boolean enabled flag', async () => {
  const { status, body } = await postPush({ enabled: 'yes' })
  assert.equal(status, 400)
  assert.match(body.error, /enabled/)
})
