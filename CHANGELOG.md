# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.1.1] - 2026-12-22

### Fixed

- An error of Gladys right after the connection (restart, too many requests) no
  longer stops the integration.

## [1.1.0] - 2026-12-03

### Added

- First version of the Astuce Rouen integration, created from the Gladys JavaScript template.
- Departure board devices (one per line and direction at a station): minutes before the next and following departures, destination of the next vehicle, current traffic disruption.
- Real-time departures from the official Astuce GTFS-RT feeds (TCAR, TAE and TNI operators), with the GTFS timetable as a fallback; delays propagated to the stops a feed does not list.
- Traffic alerts from the Astuce service-alerts feed.
- Configuration: stations to follow, optional line filter, delay alert threshold, refresh interval; "Search a station" and "Update the timetable now" actions.
- Scene triggers `disruption_started`, `disruption_ended` and `departure_delayed`.
- Scene actions `get_next_departures` (with a summary sentence in French, English, German or Spanish) and `refresh_departures`.
- Dashboard widget `departures`: every board at a glance, or one board with live countdowns.
- Manifest and documentation in English, French, German and Spanish; cover image.

### Changed

- `@gladysassistant/integration-sdk` checked at its latest version (0.16.1).
- The manifest declares the `cloud` transport only and the `FR` country, and requires Gladys 5.3.0 or later.

### Removed

- The template's demo devices, Open-Meteo weather driver and their scene trigger, scene action, widget, actions and tests.

[Unreleased]: https://github.com/prohand/gladys-astuce-rouen/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/prohand/gladys-astuce-rouen/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/prohand/gladys-astuce-rouen/releases/tag/v1.1.0
