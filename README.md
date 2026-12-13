<div align="center">
  <a href="https://hyundaiht.co.kr"><img alt="Hyundai HT Brand Mark" src="https://hyundaiht.co.kr/kr/images/content/brand_logo_pink.png" height="64"></a>
  <h1>Homebridge Hyundai HT</h1>
  <a href="https://github.com/homebridge/homebridge/wiki/Verified-Plugins"><img alt="Verified by Homebridge" src="https://img.shields.io/badge/homebridge-verified-blueviolet?color=%23491F59&style=for-the-badge&logoColor=%23FFFFFF&logo=homebridge&labelColor=000"></a>
  <a href="https://www.npmjs.com/package/homebridge-hyundai-ht"><img alt="NPM Version" src="https://img.shields.io/npm/v/homebridge-hyundai-ht?style=for-the-badge&labelColor=000"></a>
  <a href="https://github.com/injoonH/homebridge-hyundai-ht/blob/latest/LICENSE"><img alt="Apache 2.0 License" src="https://img.shields.io/npm/l/homebridge-hyundai-ht?style=for-the-badge&labelColor=000"></a>
  <a href="https://github.com/injoonH/homebridge-hyundai-ht/actions"><img alt="GitHub Actions Workflow Status" src="https://img.shields.io/github/actions/workflow/status/injoonH/homebridge-hyundai-ht/build.yaml?style=for-the-badge&labelColor=000"></a>
</div>

## Getting Started

This is a [Homebridge](https://homebridge.io) plugin that allows you to control Hyundai HT Smart Home services.

### Usage

1. Sign up for a Hyundai HT account from the [Hyundai HT Home Service website](https://www2.hthomeservice.com).
2. Install the plugin using `hb-service` command:

   ```sh
   npm ci
   npm run build
   npm pack
   hb-service add ./homebridge-hyundai-ht-0.2.2.tgz
   ```

3. Open the Homebridge UI and configure the plugin:

   - **ID**: Hyundai HT account id
   - **Password**: Hyundai HT account password
   - **Device State Refresh Interval**: Interval in seconds to refresh device state

4. Restart Homebridge.
5. Now you can control your Hyundai HT devices from HomeKit.

### Optional elevator call

Enable **Hi-oT Elevator Call** in the plugin settings and enter the ID and password
you use in the Hyundai AutoEver Hi-oT app. Save and restart Homebridge. The
**엘리베이터 호출** switch appears in the same bridge as the other Hyundai HT
accessories. If `homebridge-hiot-autoever` also exposes an elevator switch,
disable its separate elevator option to keep a single switch.

Equivalent fields in the existing `HyundaiHT` platform configuration:

```json
{
  "hiotElevatorEnabled": true,
  "hiotUserId": "your-hiot-id",
  "hiotPassword": "your-hiot-password"
}
```

Turning the switch on sends one call request to Hi-oT. The switch resets after
60 seconds. Turning it off early changes the displayed state and the cooldown
still applies. Hi-oT acknowledges the request without reporting the elevator's
arrival or whether the wallpad will play a voice announcement.

The elevator path follows the
[homebridge-hiot-autoever 2.0.0 implementation](https://github.com/ywkim/homebridge-hiot-autoever/blob/e3ba022c3e9b373ce60674d16dc318ef63bcf4d9/src/api/client.ts).
It uses a separate Hi-oT session and the empty `POST /hiot-web/homenet/execallelevator`.

## Supported Devices

| Device                        | Apple Home                                                               |
| ----------------------------- | ------------------------------------------------------------------------ |
| Light                         | On and off                                                               |
| Dimming light                 | On and off and brightness scaled to the steps reported by HT HomeService |
| Ventilator (`fan`)            | On and off and low, medium, and high speed                               |
| Heating                       | On and off, current temperature and setpoint                             |
| Air conditioner               | Cooling and off, current temperature and setpoint                        |
| Gas valve                     | Open/closed status and remote closure                                    |
| Multi-switch (`multi_switch`) | Activate or release the wallpad's all-lights-out setting                 |
| Wall socket                   | On and off                                                               |
| Curtain                       | Fully open and fully close                                               |
| Cooktop and induction hob     | Power status and remote shutoff                                          |
| Elevator call                 | Opt-in Hi-oT call switch                                                 |

The plugin publishes devices that the approved household exposes through HT HomeService.
The multi-switch controls the lighting circuits assigned to it. Releasing all-lights-out can
restore lighting depending on the installation.

The additional mappings use the commands exposed by the
[HT HomeService web app](https://www2.hthomeservice.com/) and were cross-checked with
[hthomeservice](https://github.com/lseeker/hthomeservice) and
[ha-hiot](https://github.com/ddarkr/ha-hiot). They still need verification on a physical
HDHN-3000.

## HT HomeService web requests

The following requests were identified in the public HT HomeService web client.
Routes and available controls can differ in the mobile app and between installations.

### Device control

Device discovery uses `GET /proxy/ctoc/devices`. The web client can filter by `deviceType`
and request inline statuses with `includeStatus`. The plugin uses unfiltered discovery and
queries individual device status with `GET /proxy/ctoc/{category}/{id}`.
`GET /proxy/ctoc/devices/properties` supplies the brightness and temperature ranges.
Writes use `PUT /proxy/ctoc/{category}/{id}` with a `commandList`.

| Category       | Web control                                                                 | Apple Home coverage                                               |
| -------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `lights`       | `power`                                                                     | Supported                                                         |
| `dimmings`     | `power`, `level`                                                            | Supported                                                         |
| `heaters`      | `power`, `setTemperature`                                                   | Supported                                                         |
| `aircons`      | `power`, `setTemperature`, `mode` (auto, cool, dehumidify, airwash), `wind` | Power, setpoint, and cool mode. Other modes and wind are unmapped |
| `fans`         | `power`, `wind`                                                             | Supported                                                         |
| `wall-sockets` | `power`                                                                     | Supported                                                         |
| `switches`     | `power` for all-lights-out and release                                      | Supported for `multi_switch`                                      |
| `gases`        | `power=off`                                                                 | Supported                                                         |
| `cooktops`     | `power=off`                                                                 | Supported                                                         |
| `inductions`   | `power=off`                                                                 | Supported                                                         |
| `curtains`     | `openclose`                                                                 | Supported                                                         |
| Elevator       | Available through the Hi-oT service                                         | Opt-in via the separate Hi-oT connection                          |

The web app also loops through individual devices for certain bulk actions. This plugin
exposes individual accessories and the household's `multi_switch` if advertised.

### Account and apartment services

The existing plugin uses `POST /login`, `GET /proxy/bearer/api/v1/user/danji/household`,
and `POST /getctoctoken` for an approved household. The other routes observed in the
web client's request module are outside the HomeKit device platform.

| Web app area                 | Observed requests                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session and diagnostics      | `POST /isAuthenticated`, `POST /loginWithRefreshToken`, `POST /loginWithCtoCRefreshToken`, `DELETE /logout`, `POST /logger`                                                                                                                                                                                                                       |
| Profile and verification     | `GET/POST/PUT/DELETE /proxy/bearer/api/v1/user`, `GET /userId`, `GET /duplicate`, `PUT /auth`, `PUT /password`, `PUT /password/reset`, `PUT /password/match` relative to that user path                                                                                                                                                           |
| Household registration       | `POST/DELETE /proxy/bearer/api/v1/user/danji/household`, `GET /site`, `GET /homepage`, `GET /dong`, `GET /dongho` relative to the user path, plus `POST /addHouseholdWithAdminToken`, `GET /getDongListWithAdminToken`, `GET /getHoListWithAdminToken`                                                                                            |
| OTP and event subscription   | `GET /request/otpEnabled`, `POST /request/otp`, `POST /request/otp/cert`, `GET/PUT/DELETE /sub/event/key`                                                                                                                                                                                                                                         |
| Apartment information        | `GET` services and management office details (`sites/services`, `sites/mgmt`), notices (`notices`, `notices/{id}`), and votes (`votes`, `votes/{id}`), and `PUT votes/{id}` under `/proxy/ctoc/`                                                                                                                                                  |
| Defect reports and community | `GET/POST defect-repair` and `GET/PUT/DELETE defect-repair/{id}`; `GET/POST community-board`, `PUT/DELETE community-board/{id}`, `PUT community-board/{id}/hits`, `GET community-board/{id}/comments`, `POST community-board/comment`, `DELETE community-board/{id}/comment`, `GET bbs/bbsaddfile/{id}`, `DELETE bbsaddfile` under `/proxy/ctoc/` |
| Parcels, parking, visitors   | `GET parcels` and `parcels/{id}`, `GET parking-control`, `DELETE parking-control/{id}`, `GET security-visitor`, `GET/DELETE security-visitor/{id}` under `/proxy/ctoc/`                                                                                                                                                                           |
| Energy and fees              | `GET ems/usage`, `GET ems/usage/history`, `GET ems/fee`, `GET/PUT ems/usage/goal`, `GET expense` under `/proxy/ctoc/`                                                                                                                                                                                                                             |

## License

This project is licensed under the Apache 2.0 License — see the [LICENSE](LICENSE) file for details.
