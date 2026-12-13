import type {
  API,
  Characteristic,
  DynamicPlatformPlugin,
  Logging,
  PlatformAccessory,
  PlatformConfig,
  Service,
} from 'homebridge'
import { LightAccessory } from './accessories/light.js'
import { DeviceAccessory, deviceRoutes } from './accessories/device.js'
import { ELEVATOR_NAME, ElevatorAccessory } from './accessories/elevator.js'
import { HiotElevatorClient, type HiotCredentials } from './hiot-elevator-client.js'
import { type Device, HT, type HTConfig } from './ht.js'
import { Err, None, type Option, Some } from './lib/rust.js'
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js'

interface HTAccessoryContext {
  device: Device
}
export type HTPlatformAccessory = PlatformAccessory<HTAccessoryContext>

export class HyundaiHTPlatform implements DynamicPlatformPlugin {
  public readonly Service: typeof Service
  public readonly Characteristic: typeof Characteristic

  public readonly accessories: Map<string, HTPlatformAccessory> = new Map()
  public readonly discoveredCacheUUIDs: Set<string> = new Set()
  private readonly pollTimers = new Set<NodeJS.Timeout>()
  private readonly elevatorUUID: string
  private readonly elevatorCredentials?: HiotCredentials
  private cachedElevator?: PlatformAccessory
  private elevator?: ElevatorAccessory

  private readonly config: Option<HTConfig>
  public readonly ht: Option<HT>

  constructor(
    public readonly log: Logging,
    config: PlatformConfig,
    public readonly api: API,
  ) {
    this.Service = api.hap.Service
    this.Characteristic = api.hap.Characteristic

    this.config = this.configureHTConfig(config)
    this.ht = this.config.map((cfg) => new HT(this.log, cfg))
    this.elevatorUUID = api.hap.uuid.generate(`${PLUGIN_NAME}:hiot:ELV`)
    if (config.hiotElevatorEnabled === true) {
      const { hiotUserId, hiotPassword } = config
      if (typeof hiotUserId === 'string' && hiotUserId.trim() && typeof hiotPassword === 'string' && hiotPassword) {
        this.elevatorCredentials = { userid: hiotUserId.trim(), password: hiotPassword }
      } else {
        this.log.warn('Hi-oT elevator is enabled but the Hi-oT account ID or password is missing')
      }
    }

    this.log.debug('Finished initializing platform:', config.name)

    this.api.on('didFinishLaunching', async () => {
      log.debug('Executed didFinishLaunching callback')
      this.setupElevator()
      await this.discoverDevices()
    })
    this.api.on('shutdown', () => {
      for (const timer of this.pollTimers) {
        clearInterval(timer)
      }
      this.pollTimers.clear()
      this.elevator?.dispose()
    })
  }

  pollDevice(refresh: () => void, seconds: number): void {
    this.pollTimers.add(setInterval(refresh, seconds * 1_000).unref())
  }

  configureHTConfig(config: PlatformConfig): Option<HTConfig> {
    const { id, password, deviceStateRefreshInterval } = config
    if (!id || !password || !deviceStateRefreshInterval) {
      return None()
    }
    return Some({ id, password, deviceStateRefreshInterval })
  }

  configureAccessory(accessory: PlatformAccessory): void {
    if (accessory.UUID === this.elevatorUUID) {
      this.cachedElevator = accessory
      return
    }
    this.log.info('Loading accessory from cache:', accessory.displayName)
    this.accessories.set(accessory.UUID, accessory as HTPlatformAccessory) // FIXME: Do not use `as` here
  }

  private setupElevator(): void {
    if (!this.elevatorCredentials) {
      if (this.cachedElevator) {
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [this.cachedElevator])
        this.cachedElevator = undefined
      }
      return
    }
    const accessory = this.cachedElevator ?? new this.api.platformAccessory(ELEVATOR_NAME, this.elevatorUUID)
    this.elevator = new ElevatorAccessory(
      this.api,
      this.log,
      accessory,
      new HiotElevatorClient(this.elevatorCredentials),
    )
    if (!this.cachedElevator) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory])
      this.cachedElevator = accessory
    }
  }

  async discoverDevices(): Promise<void> {
    if (this.ht.isNone()) {
      this.log.error('Cannot discover devices: The plugin is not configured properly.')
      return
    }
    const devices = await this.ht
      .unwrap()
      .getDevices()
      .catch((e: Error) => Err<Device[], Error>(e))
    if (devices.isErr()) {
      this.log.error(`${devices.unwrapErr().message} Retrying in 60 seconds.`)
      setTimeout(() => this.discoverDevices(), 60_000)
      return
    }

    for (const device of devices.unwrap()) {
      if (device.deviceType !== 'light' && !Object.hasOwn(deviceRoutes, device.deviceType)) {
        this.log.debug(`Unsupported Hyundai HT device type: ${device.deviceType}`)
        continue
      }

      const uuid = this.api.hap.uuid.generate(device.id)
      const existingAccessory = this.accessories.get(uuid)

      if (existingAccessory) {
        existingAccessory.context.device = device
        this.restoreAccessary(existingAccessory)
      } else {
        this.registerAccessary(device, uuid)
      }

      this.discoveredCacheUUIDs.add(uuid)
    }

    this.removeUnpresentAccessaries()
  }

  private createAccessary(device: Device, uuid: string): PlatformAccessory<HTAccessoryContext> {
    const accessory = new this.api.platformAccessory<HTAccessoryContext>(device.displayName, uuid)
    accessory.context.device = device
    return accessory
  }

  private registerAccessary(device: Device, uuid: string): void {
    this.log.info('Registering accessory for device:', device.displayName)
    const accessory = this.createAccessary(device, uuid)
    this.attachAccessory(accessory)
    this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory])
  }

  private restoreAccessary(accessary: HTPlatformAccessory): void {
    this.log.info('Restoring existing accessory from cache:', accessary.displayName)
    this.attachAccessory(accessary)
  }
  private attachAccessory(accessory: HTPlatformAccessory): void {
    const interval = this.config.unwrap().deviceStateRefreshInterval
    if (accessory.context.device.deviceType === 'light') {
      new LightAccessory(this, this.ht.unwrap(), accessory, interval)
    } else {
      new DeviceAccessory(this, this.ht.unwrap(), accessory, interval)
    }
  }

  private removeUnpresentAccessaries(): void {
    for (const [uuid, accessory] of this.accessories) {
      if (!this.discoveredCacheUUIDs.has(uuid)) {
        this.log.info('Removing existing accessory from cache:', accessory.displayName)
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory])
      }
    }
  }
}
