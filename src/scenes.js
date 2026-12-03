// -----------------------------------------------------------------------------
// Scene actions (manifest `scene_actions`), registered with onSceneAction.
//
//   - get_next_departures: read the next departures of a board, as outputs
//     the following actions of the scene can use ("send me a message: Métro
//     in 4 min");
//   - refresh_departures: fetch the real-time data now and update every
//     board, before reading a feature in the scene.
//
// `fields` arrive resolved and validated by the core. Throwing fails this
// action only, the scene continues. No scene event is ever fired from here
// (a scene bound to it would loop).
// -----------------------------------------------------------------------------

import { DEFAULT_LANGUAGE, LANGUAGES, departuresSummary, pick } from './i18n.js';
import { alertText } from './departures.js';

export const SCENE_ACTIONS = {
  async get_next_departures(ctx, fields) {
    const board = ctx.boardOf(fields.device);
    if (!board) {
      throw new Error(`Unknown departure board: ${fields.device}`);
    }
    const language = LANGUAGES.includes(fields.language) ? fields.language : DEFAULT_LANGUAGE;
    await ctx.service.ensureNetwork();
    await ctx.service.refreshRealtime();
    const { title, departures, alerts } = ctx.describe(board, { limit: 2 });
    const [next, following] = departures;
    return {
      minutes: next ? next.minutes : -1,
      departure_time: next?.clock ?? '',
      destination: next?.headsign ?? '',
      realtime: next?.realtime ?? false,
      following_minutes: following ? following.minutes : -1,
      disruption: alerts.map((alert) => alertText(alert)).join(' • '),
      summary: pick(departuresSummary(title, departures), language),
    };
  },

  async refresh_departures(ctx) {
    const { devices } = await ctx.refresh({ force: true });
    return { updated_devices: devices };
  },
};
