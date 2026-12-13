import assert from 'node:assert/strict'
import { test } from 'node:test'
import { URL } from 'node:url'
import {
  Accessory,
  Characteristic,
  HapStatusError,
  HAPStatus,
  Service,
  uuid,
} from 'hap-nodejs'

import { ElevatorAccessory } from '../dist/accessories/elevator.js'
import { HiotElevatorClient } from '../dist/hiot-elevator-client.js'

const credentials = { userid: 'test-id', password: 'test-password' }

function loginResponse() {
  return globalThis.Response.json(
    { login: [{ userkeyvalu: 'test-token' }] },
    {
      headers: {
        'Set-Cookie': 'JSESSIONID_HIOTWEB=test-session; Secure; Path=/hiot-web',
      },
    },
  )
}

test('EV uses an authenticated empty POST and renews the session after a 401', async () => {
  const calls = []
  const responses = [
    loginResponse(),
    new globalThis.Response(null, { status: 401 }),
    loginResponse(),
    new globalThis.Response(null, { status: 200 }),
  ]
  const client = new HiotElevatorClient(credentials, async (url, options) => {
    calls.push([url, options])
    return responses.shift()
  })

  await client.callElevator()
  assert.deepEqual(
    calls.map(([url]) => new URL(url).pathname),
    [
      '/hiot-web/login/exelogin',
      '/hiot-web/homenet/execallelevator',
      '/hiot-web/login/exelogin',
      '/hiot-web/homenet/execallelevator',
    ],
  )
  assert.deepEqual(JSON.parse(calls[0][1].body), {
    condition: {
      apptypecd: 'HIOT',
      mobiledeviceostype: 'ios',
      userid: 'test-id',
      passwordvalu: 'test-password',
    },
  })
  assert.equal(calls[1][1].method, 'POST')
  assert.equal(calls[1][1].body, '')
  assert.equal(
    calls[1][1].headers.get('Cookie'),
    'JSESSIONID_HIOTWEB=test-session',
  )
  assert.equal(calls[2][1].headers.get('Cookie'), null)
})

test('EV does not automatically resend after a network error', async () => {
  let calls = 0
  const client = new HiotElevatorClient(credentials, async () => {
    if (++calls === 1) {
      return loginResponse()
    }
    throw new Error('mocked transport failure')
  })
  await assert.rejects(client.callElevator(), /request failed or timed out/)
  assert.equal(calls, 2)
})

test('EV uses one call per cooldown even when the switch is manually turned off', async () => {
  const platformAccessory = new Accessory(
    'Elevator',
    uuid.generate('test-elevator'),
  )
  let calls = 0
  const accessory = new ElevatorAccessory(
    { hap: { Characteristic, Service, HapStatusError, HAPStatus } },
    { info() {}, warn() {} },
    platformAccessory,
    {
      async callElevator() {
        calls++
      },
    },
  )
  try {
    const on = platformAccessory
      .getService(Service.Switch)
      .getCharacteristic(Characteristic.On)
    assert.equal(await on.handleGetRequest(), false)
    assert.equal(calls, 0)
    await on.handleSetRequest(true)
    assert.equal(await on.handleGetRequest(), true)
    await on.handleSetRequest(false)
    await assert.rejects(on.handleSetRequest(true))
    assert.equal(calls, 1)
  } finally {
    accessory.dispose()
  }
})
