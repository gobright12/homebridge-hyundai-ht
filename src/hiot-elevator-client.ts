import { randomUUID } from 'node:crypto'
import { CookieJar } from 'tough-cookie'

const HIOT_ORIGIN = 'https://home.hiot.autoever.com:8443'
const LOGIN_PATH = '/hiot-web/login/exelogin'
const ELEVATOR_PATH = '/hiot-web/homenet/execallelevator'
const SESSION_COOKIE = 'JSESSIONID_HIOTWEB'

export interface HiotCredentials {
  userid: string
  password: string
}

// Protocol reference: ywkim/homebridge-hiot-autoever 2.0.0 (Apache-2.0).
export class HiotElevatorClient {
  private readonly cookies = new CookieJar()
  private readonly clientId = randomUUID().toUpperCase()

  constructor(
    private readonly credentials: HiotCredentials,
    private readonly request: typeof fetch = fetch,
  ) {}

  async callElevator(): Promise<void> {
    if (!(await this.hasSession())) {
      await this.login()
    }
    let response = await this.post(ELEVATOR_PATH, '')
    if (response.status === 401) {
      await response.body?.cancel()
      await this.cookies.removeAllCookies()
      await this.login()
      response = await this.post(ELEVATOR_PATH, '')
    }
    await response.body?.cancel()
    if (!response.ok) {
      throw new Error(`Hi-oT elevator request failed (HTTP ${response.status})`)
    }
  }

  private async login(): Promise<void> {
    const body = JSON.stringify({
      condition: {
        apptypecd: 'HIOT',
        mobiledeviceostype: 'ios',
        userid: this.credentials.userid,
        passwordvalu: this.credentials.password,
      },
    })
    const response = await this.post(LOGIN_PATH, body)
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(`Hi-oT login failed (HTTP ${response.status})`)
    }
    const data = (await response.json().catch(() => null)) as { login?: { userkeyvalu?: string }[] } | null
    if (!data?.login?.[0]?.userkeyvalu || !(await this.hasSession())) {
      await this.cookies.removeAllCookies()
      throw new Error('Hi-oT login did not establish a session')
    }
  }

  private async hasSession(): Promise<boolean> {
    const cookies = await this.cookies.getCookies(HIOT_ORIGIN + ELEVATOR_PATH)
    return cookies.some(({ key, value }) => key === SESSION_COOKIE && value.length > 0)
  }

  private async post(path: string, body: string): Promise<Response> {
    const url = HIOT_ORIGIN + path
    const headers = new Headers({
      Accept: 'application/json',
      'User-Agent': 'hiot-autoever',
      'x-hiot-clientId': this.clientId,
    })
    if (body) {
      headers.set('Content-Type', 'application/json')
    }
    const cookie = await this.cookies.getCookieString(url)
    if (cookie) {
      headers.set('Cookie', cookie)
    }

    let response: Response
    try {
      response = await this.request(url, {
        method: 'POST',
        headers,
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      })
    } catch {
      throw new Error('Hi-oT request failed or timed out')
    }
    for (const entry of response.headers.getSetCookie()) {
      await this.cookies.setCookie(entry, url, { ignoreError: true })
    }
    return response
  }
}
