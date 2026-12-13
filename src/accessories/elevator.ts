import type { API, Characteristic, CharacteristicValue, Logging, PlatformAccessory } from 'homebridge'
import type { HiotElevatorClient } from '../hiot-elevator-client.js'

export const ELEVATOR_NAME = '엘리베이터 호출'
const CALL_INTERVAL_MS = 60_000

export class ElevatorAccessory {
  private readonly on: Characteristic
  private cooldown?: NodeJS.Timeout
  private sending = false
  private active = false
  private disposed = false

  constructor(
    private readonly api: API,
    private readonly log: Logging,
    accessory: PlatformAccessory,
    private readonly client: Pick<HiotElevatorClient, 'callElevator'>,
  ) {
    const { Characteristic, Service } = api.hap
    accessory
      .getService(Service.AccessoryInformation)!
      .setCharacteristic(Characteristic.Manufacturer, 'Hyundai AutoEver')
      .setCharacteristic(Characteristic.Model, 'ELV')
      .setCharacteristic(Characteristic.SerialNumber, 'ELV')
    const service = accessory.getService(Service.Switch) || accessory.addService(Service.Switch, ELEVATOR_NAME)
    this.on = service.getCharacteristic(Characteristic.On)
    this.on
      .updateValue(false)
      .onGet(() => this.active)
      .onSet((value) => this.setOn(value))
  }

  dispose(): void {
    this.disposed = true
    clearTimeout(this.cooldown)
  }

  private async setOn(value: CharacteristicValue): Promise<void> {
    if (value !== true && value !== 1) {
      this.active = false
      return
    }
    const { HapStatusError, HAPStatus } = this.api.hap
    if (this.disposed || this.sending || this.cooldown) {
      throw new HapStatusError(HAPStatus.RESOURCE_BUSY)
    }

    this.sending = true
    try {
      await this.client.callElevator()
      this.active = true
      this.log.info('Hi-oT accepted the elevator call request')
    } catch (error) {
      this.log.warn(error instanceof Error ? error.message : 'Hi-oT elevator call failed')
      throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
    } finally {
      this.sending = false
      // A timeout can occur after the service received the request.
      if (!this.disposed) {
        this.cooldown = setTimeout(() => {
          this.cooldown = undefined
          this.active = false
          this.on.updateValue(false)
        }, CALL_INTERVAL_MS).unref()
      }
    }
  }
}
