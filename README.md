# Astuce Rouen

Next metro, TEOR and bus departures of the Astuce network (Rouen) in Gladys, in real time.

_Prochains passages du métro, du TEOR et des bus Astuce à Rouen, en temps réel, dans Gladys._

- One **departure board** device per line and direction at your stations: minutes before the next and following departures, destination, current disruption.
- Real time from the official GTFS-RT feeds of the network, completed by the GTFS timetable (all operators: TCAR, TAE, TNI).
- Scene triggers (disruption started/ended, departure delayed), scene actions (next departures with a ready-to-send summary, refresh) and a dashboard widget.
- Data: [Astuce open data](https://transport.data.gouv.fr/datasets/donnees-statiques-et-temps-reel-du-reseau-astuce-metropole-rouen-normandie), Open Licence 2.0 — no account, no API key.

An external integration for [Gladys Assistant](https://gladysassistant.com), built with the official SDK [`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js) (`^0.16.1`), from the [official JavaScript template](https://github.com/GladysAssistant/integration-template-js).

> Independent project, not affiliated with Métropole Rouen Normandie nor with the network operators. Follow the progress in the [issues](https://github.com/prohand/gladys-astuce-rouen/issues).

## Install

From Gladys: **Integrations** → external integrations store → **Astuce Rouen** → **Install**.

User documentation: [English](docs/en.md) · [Français](docs/fr.md) · [Deutsch](docs/de.md) · [Español](docs/es.md).

## Develop

```bash
npm install
npm test
npm run lint
npm run format:check
```

Edit in the browser: https://github.dev/prohand/gladys-astuce-rouen · Open in a codespace: https://codespaces.new/prohand/gladys-astuce-rouen

The Docker image is published by the **Release** workflow as `ghcr.io/prohand/gladys-astuce-rouen:1.0.0`. SDK reference: [SDK README](https://github.com/GladysAssistant/integration-sdk-js#readme). Manifest and release process: [template README](https://github.com/GladysAssistant/integration-template-js#readme).

## License

[Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)
