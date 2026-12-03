// -----------------------------------------------------------------------------
// Scene triggers (manifest `scene_triggers`), fired with publishSceneEvent.
//
// An event says "this happened", once per transition — never once per refresh:
//   - disruption_started / disruption_ended: a traffic alert concerning a
//     followed board appeared / disappeared from the Astuce alerts feed;
//   - departure_delayed: a vehicle tracked in real time runs late by at least
//     the configured threshold (once per trip and board).
//
// The countdown itself ("leave in 5 minutes") needs no trigger of its own:
// it is the `next_departure` device feature, usable in the core's "device
// value" trigger with a threshold.
//
// The alerts already running when the integration starts (or when a board is
// added) are taken as the starting point and fire nothing, so a restart
// during a long disruption does not notify again.
// -----------------------------------------------------------------------------

import { alertText } from './departures.js';

export const SCENE_TRIGGERS = {
  DISRUPTION_STARTED: 'disruption_started',
  DISRUPTION_ENDED: 'disruption_ended',
  DEPARTURE_DELAYED: 'departure_delayed',
};

export const SCENE_TRIGGER_KEYS = Object.values(SCENE_TRIGGERS);

/**
 * @returns {{
 *   update: (input: object) => { key: string, data: object }[],
 *   forget: (deviceId: string) => void,
 * }}
 */
export function createTriggerTracker() {
  const alertsByDevice = new Map();
  const delayedByDevice = new Map();

  function alertEvents({ deviceId, context, alerts, alertsAvailable }) {
    // Without a fresh alerts feed, the absence of an alert proves nothing.
    if (!alertsAvailable) return [];
    const previous = alertsByDevice.get(deviceId);
    const current = new Map(alerts.map((alert) => [alert.id, alert]));
    alertsByDevice.set(deviceId, current);
    if (!previous) return [];
    const events = [];
    const event = (key, alert) => ({
      key,
      data: { device: deviceId, ...context, message: alertText(alert, 1000) },
    });
    for (const [id, alert] of current) {
      if (!previous.has(id)) events.push(event(SCENE_TRIGGERS.DISRUPTION_STARTED, alert));
    }
    for (const [id, alert] of previous) {
      if (!current.has(id)) events.push(event(SCENE_TRIGGERS.DISRUPTION_ENDED, alert));
    }
    return events;
  }

  function delayEvents({ deviceId, context, departures, delayThresholdMinutes }) {
    const reported = delayedByDevice.get(deviceId) ?? new Set();
    const stillListed = new Set();
    const events = [];
    for (const departure of departures) {
      stillListed.add(departure.tripId);
      if (!departure.realtime || departure.delay === null) continue;
      const delayMinutes = Math.floor(departure.delay / 60);
      if (delayMinutes < delayThresholdMinutes || reported.has(departure.tripId)) continue;
      reported.add(departure.tripId);
      events.push({
        key: SCENE_TRIGGERS.DEPARTURE_DELAYED,
        data: {
          device: deviceId,
          ...context,
          destination: departure.headsign,
          delay_minutes: delayMinutes,
          minutes: departure.minutes,
          departure_time: departure.clock,
        },
      });
    }
    // Forget the trips that left: the set stays small.
    for (const tripId of reported) {
      if (!stillListed.has(tripId)) reported.delete(tripId);
    }
    delayedByDevice.set(deviceId, reported);
    return events;
  }

  return {
    /**
     * Compare a board's new data with the previous refresh.
     * @param {object} input
     * @param {string} input.deviceId device external_id
     * @param {{ line: string, station: string, direction: string }} input.context
     * @param {object[]} input.departures with `clock` ("HH:MM")
     * @param {object[]} input.alerts
     * @param {boolean} input.alertsAvailable
     * @param {number} input.delayThresholdMinutes
     */
    update(input) {
      return [...alertEvents(input), ...delayEvents(input)];
    },
    forget(deviceId) {
      alertsByDevice.delete(deviceId);
      delayedByDevice.delete(deviceId);
    },
  };
}
