import type { Characteristic, CharacteristicValue, Service } from 'homebridge'
import type { HT } from '../ht.js'
import type { HTPlatformAccessory, HyundaiHTPlatform } from '../platform.js'

export const deviceRoutes = {
  dimming: 'dimmings',
  fan: 'fans',
  gas: 'gases',
  heating: 'heaters',
  aircon: 'aircons',
  wallsocket: 'wall-sockets',
  multi_switch: 'switches',
  curtain: 'curtains',
  cooktop: 'cooktops',
  induction: 'inductions',
} as const

type SupportedDevice = keyof typeof deviceRoutes
type State = ReadonlyMap<string, string>
type Command = { command: string; value: string }
type Binding = {
  characteristic: Characteristic
  read: (state: State) => CharacteristicValue | Promise<CharacteristicValue>
}
type ServiceType = { new (displayName?: string, subtype?: string): Service; UUID: string }
type CharacteristicType = { new (): Characteristic; UUID: string }

function power(state: State): boolean {
  const value = state.get('power')
  if (value !== 'on' && value !== 'off') {
    throw new Error('Hyundai HT did not report a power state')
  }
  return value === 'on'
}

function numberValue(state: State, command: string): number {
  const value = state.get(command)
  if (!value?.trim() || !Number.isFinite(Number(value))) {
    throw new Error(`Hyundai HT did not report a valid ${command}`)
  }
  return Number(value)
}

export class DeviceAccessory {
  private readonly path: string
  private readonly bindings: Binding[] = []
  private pending: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly platform: HyundaiHTPlatform,
    private readonly ht: HT,
    private readonly accessory: HTPlatformAccessory,
    interval: number,
  ) {
    const device = accessory.context.device
    const type = device.deviceType as SupportedDevice
    this.path = `proxy/ctoc/${deviceRoutes[type]}/${encodeURIComponent(device.id)}`
    const { Service, Characteristic } = platform
    accessory
      .getService(Service.AccessoryInformation)!
      .setCharacteristic(Characteristic.Manufacturer, 'Hyundai HT')
      .setCharacteristic(Characteristic.Model, type)
      .setCharacteristic(Characteristic.SerialNumber, device.id)

    switch (type) {
      case 'dimming':
        this.configureDimming()
        break
      case 'fan':
        this.configureFan()
        break
      case 'wallsocket':
        this.bindPower(this.service(Service.Outlet), Characteristic.On)
        break
      case 'multi_switch':
        this.bindPower(this.service(Service.Switch), Characteristic.On)
        break
      case 'curtain':
        this.configureCurtain()
        break
      case 'cooktop':
      case 'induction':
        this.bind(this.service(Service.Switch).getCharacteristic(Characteristic.On), power, (value) => {
          if (value !== false) {
            throw new Error('This Hyundai HT appliance can only be turned off remotely')
          }
          return [{ command: 'power', value: 'off' }]
        })
        break
      case 'gas':
        this.configureGas()
        break
      case 'heating':
      case 'aircon':
        this.configureThermostat(type === 'heating')
        break
    }

    let polling = false
    const refresh = async () => {
      if (polling) {
        return
      }
      polling = true
      try {
        await this.enqueue(async () => this.update(await this.read()))
      } catch (error) {
        platform.log.warn(`${accessory.displayName}: ${String(error)}`)
      } finally {
        polling = false
      }
    }
    void refresh()
    platform.pollDevice(() => void refresh(), interval)
  }

  private service(type: ServiceType): Service {
    return (
      this.accessory.services.find((service) => service.UUID === type.UUID) ||
      this.accessory.addService(new type(this.accessory.displayName))
    )
  }

  private bindPower(service: Service, type: CharacteristicType): void {
    const numeric = type === this.platform.Characteristic.Active
    this.bind(
      service.getCharacteristic(type),
      (state) => (numeric ? Number(power(state)) : power(state)),
      (value) => [{ command: 'power', value: value === true || value === 1 ? 'on' : 'off' }],
    )
  }

  private configureDimming(): void {
    const { Characteristic, Service } = this.platform
    const service = this.service(Service.Lightbulb)
    const range = () => this.ht.getWritableRange('dimming', 'level')
    this.bindPower(service, Characteristic.On)
    this.bind(
      service.getCharacteristic(Characteristic.Brightness),
      async (state) => {
        const { writableMin: min, writableMax: max, step } = await range()
        const highest = min + Math.floor((max - min) / step) * step
        const level = numberValue(state, 'level')
        return highest === min ? 100 : Math.max(0, Math.min(100, Math.round((100 * (level - min)) / (highest - min))))
      },
      async (value) => {
        const { writableMin: min, writableMax: max, step } = await range()
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
          throw new Error('Invalid HomeKit brightness')
        }
        const steps = Math.round((value / 100) * Math.floor((max - min) / step))
        return [{ command: 'level', value: String(Number((min + steps * step).toFixed(6))) }]
      },
    )
  }

  private configureFan(): void {
    const { Characteristic, Service } = this.platform
    const service = this.service(Service.Fanv2)
    const speeds = ['light', 'mid', 'pow'] as const
    this.bindPower(service, Characteristic.Active)
    this.bind(
      service.getCharacteristic(Characteristic.RotationSpeed),
      (state) => {
        if (!power(state)) {
          return 0
        }
        const index = speeds.findIndex((speed) => speed === state.get('wind'))
        if (index < 0) {
          throw new Error('Hyundai HT did not report a supported fan speed')
        }
        return Math.round(((index + 1) * 100) / speeds.length)
      },
      (value) => {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
          throw new Error('Invalid HomeKit fan speed')
        }
        if (value === 0) {
          return [{ command: 'power', value: 'off' }]
        }
        return [{ command: 'wind', value: speeds[Math.min(2, Math.floor((value * 3) / 101))]! }]
      },
    )
  }

  private configureGas(): void {
    const { Characteristic, Service } = this.platform
    const service = this.service(Service.LockMechanism)
    const open = (state: State) => power(state)
    this.bind(service.getCharacteristic(Characteristic.LockCurrentState), (state) =>
      open(state) ? Characteristic.LockCurrentState.UNSECURED : Characteristic.LockCurrentState.SECURED,
    )
    this.bind(
      service.getCharacteristic(Characteristic.LockTargetState),
      (state) => (open(state) ? Characteristic.LockTargetState.UNSECURED : Characteristic.LockTargetState.SECURED),
      (value) => {
        if (value !== Characteristic.LockTargetState.SECURED) {
          throw new Error('The Hyundai HT gas valve can only be closed remotely')
        }
        return [{ command: 'power', value: 'off' }]
      },
    )
  }

  private configureCurtain(): void {
    const { Characteristic, Service } = this.platform
    const service = this.service(Service.WindowCovering)
    const position = (state: State) => {
      const value = state.get('openclose')
      if (value !== 'open' && value !== 'close') {
        throw new Error('Hyundai HT did not report an open or closed curtain state')
      }
      return value === 'open' ? 100 : 0
    }
    this.bind(service.getCharacteristic(Characteristic.CurrentPosition), position)
    this.bind(
      service.getCharacteristic(Characteristic.TargetPosition).setProps({ minStep: 100 }),
      position,
      (value) => {
        if (value !== 0 && value !== 100) {
          throw new Error('The Hyundai HT curtain supports only fully open or fully closed')
        }
        return [{ command: 'openclose', value: value === 100 ? 'open' : 'close' }]
      },
    )
    service.setCharacteristic(Characteristic.PositionState, Characteristic.PositionState.STOPPED)
  }

  private configureThermostat(heating: boolean): void {
    const { Characteristic, Service } = this.platform
    const service = this.service(Service.Thermostat)
    const currentState = Characteristic.CurrentHeatingCoolingState
    const targetState = Characteristic.TargetHeatingCoolingState
    const onMode = heating ? targetState.HEAT : targetState.COOL
    this.bind(service.getCharacteristic(currentState), (state) =>
      power(state) ? (heating ? currentState.HEAT : currentState.COOL) : currentState.OFF,
    )
    this.bind(
      service.getCharacteristic(targetState).setProps({ validValues: [targetState.OFF, onMode] }),
      (state) => (power(state) ? onMode : targetState.OFF),
      (value) => {
        if (value !== targetState.OFF && value !== onMode) {
          throw new Error('Unsupported Hyundai HT thermostat mode')
        }
        const commands = [{ command: 'power', value: value === targetState.OFF ? 'off' : 'on' }]
        if (!heating && value === onMode) {
          commands.push({ command: 'mode', value: 'cool' })
        }
        return commands
      },
    )
    this.bind(service.getCharacteristic(Characteristic.CurrentTemperature), (state) =>
      numberValue(state, 'currTemperature'),
    )
    this.bind(
      service.getCharacteristic(Characteristic.TargetTemperature).setProps({ minValue: 5, maxValue: 40, minStep: 1 }),
      (state) => numberValue(state, 'setTemperature'),
      async (value) => {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 5 || value > 40) {
          throw new Error('Unsupported Hyundai HT temperature')
        }
        const {
          writableMin: min,
          writableMax: max,
          step,
        } = await this.ht.getWritableRange(heating ? 'heating' : 'aircon', 'setTemperature')
        if (value < min || value > max || (value - min) % step !== 0) {
          throw new Error('Temperature is outside the range supported by this Hyundai HT device')
        }
        return [{ command: 'setTemperature', value: String(value) }]
      },
    )
    service.setCharacteristic(Characteristic.TemperatureDisplayUnits, Characteristic.TemperatureDisplayUnits.CELSIUS)
  }

  private bind(
    characteristic: Characteristic,
    read: Binding['read'],
    write?: (value: CharacteristicValue) => Command[] | Promise<Command[]>,
  ): void {
    this.bindings.push({ characteristic, read })
    characteristic.onGet(() => this.enqueue(async () => read(await this.read())))
    if (write) {
      characteristic.onSet((value) =>
        this.enqueue(async () => {
          const response = await this.ht.client.put(this.path, {
            json: { commandList: await write(value) },
            retry: 0,
          })
          if (!response.ok) {
            throw new Error(`Hyundai HT rejected the command: HTTP ${response.status}`)
          }
          const body = await response.text()
          if (body.trim()) {
            const result = JSON.parse(body) as { data?: { state?: string } }
            if (result.data?.state === 'ERROR') {
              throw new Error('Hyundai HT reported a device error after the command')
            }
          }
        }),
      )
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.pending.then(operation)
    this.pending = next.catch(() => undefined)
    return next
  }

  private async read(): Promise<State> {
    const response = await this.ht.client.get(this.path)
    if (!response.ok) {
      throw new Error(`Hyundai HT device query failed: HTTP ${response.status}`)
    }
    const { data } = await response.json<{ data?: { state?: string; statusList?: Command[] } }>()
    if (data?.state === 'ERROR' || !Array.isArray(data?.statusList)) {
      throw new Error('Hyundai HT did not return a device status list')
    }
    return new Map(data.statusList.map(({ command, value }) => [command, value]))
  }

  private async update(state: State): Promise<void> {
    for (const { characteristic, read } of this.bindings) {
      try {
        characteristic.updateValue(await read(state))
      } catch (error) {
        this.platform.log.debug(`${this.accessory.displayName}: ${String(error)}`)
      }
    }
  }
}
