// -----------------------------------------------------------------------------
// Test fixtures: a small, hand-written Astuce network (GTFS ZIP) and GTFS-RT
// feeds encoded in protobuf, so the tests never touch the network.
//
//   Boulingrin ── Théâtre des Arts ── Georges Braque     (Métro, TCAR:90)
//                 Théâtre des Arts ── CHU                (T1, TCAR:91)
//
// The clock of the tests: Thursday 3 December 2026, 08:00 in Rouen (UTC+1).
// -----------------------------------------------------------------------------

import zlib from 'node:zlib';

export const NOW_MS = Date.UTC(2026, 11, 3, 7, 0, 0);
export const NOW = NOW_MS / 1000;

/** Epoch seconds of a local Rouen time on 3 December 2026 ("HH:MM"). */
export function at(clock, dayOffset = 0) {
  const [hours, minutes] = clock.split(':').map(Number);
  return Date.UTC(2026, 11, 3 + dayOffset, hours - 1, minutes) / 1000;
}

// --- ZIP writer (stored + deflate entries) ------------------------------------

export function buildZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, 'utf8');
    const compressed = zlib.deflateRawSync(data);
    const nameBuffer = Buffer.from(name, 'utf8');
    const crc = typeof zlib.crc32 === 'function' ? zlib.crc32(data) : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    locals.push(local, nameBuffer, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuffer);

    offset += local.length + nameBuffer.length + compressed.length;
  }
  const centralSize = centrals.reduce((sum, b) => sum + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

// --- The GTFS timetable -----------------------------------------------------

export const GTFS_FILES = {
  'feed_info.txt':
    '﻿feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date,feed_version\n' +
    '"CITYWAY","http://cityway.fr",FR,20261122,20270829,"25827"\n',
  'routes.txt':
    '﻿route_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_url,route_color,route_text_color\n' +
    'TCAR:90,TCAR,"Métro","Boulingrin <> Georges Braque","",1,,123E8B,ffffff\n' +
    'TCAR:91,TCAR,"T1","Théâtre des Arts <> CHU","",3,,E63027,ffffff\n',
  'stops.txt':
    '﻿stop_id,stop_code,stop_name,stop_desc,stop_lat,stop_lon,zone_id,stop_url,location_type,parent_station,wheelchair_boarding,stop_timezone\n' +
    'TCAR:ST:BOUL,BOUL,"Boulingrin","",49.4,1.1,,,1,,0,\n' +
    'TCAR:ST:TARTS,TARTS,"Théâtre des Arts","",49.4,1.1,,,1,,0,\n' +
    'TCAR:ST:BRAQ,BRAQ,"Georges Braque","",49.4,1.1,,,1,,0,\n' +
    'TCAR:BOUL1,,"Boulingrin","",49.4,1.1,,,0,TCAR:ST:BOUL,0,\n' +
    'TCAR:TART1,,"Théâtre des Arts","",49.4,1.1,,,0,TCAR:ST:TARTS,0,\n' +
    'TCAR:TART2,,"Théâtre des Arts","",49.4,1.1,,,0,TCAR:ST:TARTS,0,\n' +
    'TCAR:BRAQ1,,"Georges Braque","",49.4,1.1,,,0,TCAR:ST:BRAQ,0,\n' +
    'TCAR:CHU1,,"CHU, Charles Nicolle","",49.4,1.1,,,0,,0,\n',
  'trips.txt':
    '﻿route_id,service_id,trip_id,trip_headsign,trip_short_name,direction_id,block_id,wheelchair_accessible,bikes_allowed,shape_id\n' +
    'TCAR:90,WEEK,M1,"Georges Braque GRAND QUEVILLY","",0,,0,0,\n' +
    'TCAR:90,WEEK,M2,"Georges Braque GRAND QUEVILLY","",0,,0,0,\n' +
    'TCAR:90,WEEK,M3,"Boulingrin ROUEN","",1,,0,0,\n' +
    'TCAR:90,WEEK,M4,"Technopôle SAINT-ETIENNE-DU-ROUVRAY","",0,,0,0,\n' +
    'TCAR:90,DEC25,M5,"Georges Braque GRAND QUEVILLY","",0,,0,0,\n' +
    'TCAR:91,WEEK,T1A,"CHU Charles Nicolle ROUEN","",0,,0,0,\n',
  'stop_times.txt':
    '﻿trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type,stop_headsign,shape_dist_traveled,timepoint\n' +
    'M1,08:00:00,08:00:00,TCAR:BOUL1,1,0,1,"",,\n' +
    'M1,08:05:00,08:05:00,TCAR:TART1,2,0,0,"",,\n' +
    'M1,08:20:00,08:20:00,TCAR:BRAQ1,3,1,0,"",,\n' +
    'M2,08:10:00,08:10:00,TCAR:BOUL1,1,0,1,"",,\n' +
    'M2,08:15:00,08:15:00,TCAR:TART1,2,0,0,"",,\n' +
    'M2,08:30:00,08:30:00,TCAR:BRAQ1,3,1,0,"",,\n' +
    'M3,08:00:00,08:00:00,TCAR:BRAQ1,1,0,1,"",,\n' +
    'M3,08:15:00,08:15:00,TCAR:TART2,2,0,0,"",,\n' +
    'M3,08:20:00,08:20:00,TCAR:BOUL1,3,1,0,"",,\n' +
    'M4,24:25:00,24:25:00,TCAR:BOUL1,1,0,1,"",,\n' +
    'M4,24:30:00,24:30:00,TCAR:TART1,2,0,0,"",,\n' +
    'M4,24:45:00,24:45:00,TCAR:BRAQ1,3,1,0,"",,\n' +
    'M5,09:00:00,09:00:00,TCAR:TART1,1,0,0,"",,\n' +
    'T1A,08:07:00,08:07:00,TCAR:TART1,1,0,1,"",,\n' +
    'T1A,08:20:00,08:20:00,TCAR:CHU1,2,1,0,"",,\n',
  // WEEK runs Monday to Friday in December, except Friday 4 December.
  'calendar.txt':
    '﻿service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
    'WEEK,1,1,1,1,1,0,0,20261201,20261231\n',
  'calendar_dates.txt':
    '﻿service_id,date,exception_type\n' + 'WEEK,20261204,2\n' + 'DEC25,20261225,1\n',
};

export function buildGtfsZip(files = GTFS_FILES) {
  return buildZip(files);
}

// --- GTFS-RT protobuf encoder ---------------------------------------------------

function varint(value) {
  let v = BigInt.asUintN(64, BigInt(value));
  const bytes = [];
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v !== 0n) byte |= 0x80;
    bytes.push(byte);
  } while (v !== 0n);
  return Buffer.from(bytes);
}

const tag = (field, wire) => varint(field * 8 + wire);
const uintField = (field, value) => Buffer.concat([tag(field, 0), varint(value)]);
const bytesField = (field, bytes) => Buffer.concat([tag(field, 2), varint(bytes.length), bytes]);
const stringField = (field, value) => bytesField(field, Buffer.from(value, 'utf8'));
const message = (field, parts) => bytesField(field, Buffer.concat(parts.filter(Boolean)));

function stopTimeEvent(field, event) {
  if (!event) return null;
  return message(field, [
    event.delay !== undefined ? uintField(1, event.delay) : null,
    event.time !== undefined ? uintField(2, event.time) : null,
  ]);
}

function translated(field, text) {
  if (text === undefined) return null;
  return message(field, [message(1, [stringField(1, text), stringField(2, 'fr')])]);
}

/**
 * Encode a GTFS-RT FeedMessage.
 * @param {object} feed
 * @param {number} [feed.timestamp]
 * @param {{ id?: string, tripId: string, routeId?: string, directionId?: number,
 *   stops: { stopId: string, stopSequence?: number, time?: number, delay?: number, skipped?: boolean,
 *   arrivalOnly?: boolean }[] }[]} [feed.tripUpdates]
 * @param {{ id: string, header?: string, description?: string, routeIds?: string[],
 *   stopIds?: string[], start?: number, end?: number }[]} [feed.alerts]
 */
export function encodeFeed({ timestamp = NOW, tripUpdates = [], alerts = [] } = {}) {
  const parts = [
    message(1, [stringField(1, '2.0'), uintField(2, 0), uintField(3, timestamp)]),
    // An unknown field must be skipped by the decoder.
    stringField(99, 'extension'),
  ];
  for (const update of tripUpdates) {
    const trip = message(1, [
      stringField(1, update.tripId),
      update.routeId ? stringField(5, update.routeId) : null,
      update.directionId !== undefined ? uintField(6, update.directionId) : null,
    ]);
    const stops = update.stops.map((stop, index) =>
      message(2, [
        uintField(1, stop.stopSequence ?? index + 1),
        stop.arrivalOnly ? stopTimeEvent(2, stop) : null,
        stop.arrivalOnly ? null : stopTimeEvent(3, stop),
        stringField(4, stop.stopId),
        stop.skipped ? uintField(5, 1) : null,
      ]),
    );
    parts.push(
      message(2, [stringField(1, update.id ?? update.tripId), message(3, [trip, ...stops])]),
    );
  }
  for (const alert of alerts) {
    const periods =
      alert.start !== undefined || alert.end !== undefined
        ? [
            message(1, [
              alert.start !== undefined ? uintField(1, alert.start) : null,
              alert.end !== undefined ? uintField(2, alert.end) : null,
            ]),
          ]
        : [];
    const entities = [
      ...(alert.routeIds ?? []).map((routeId) => message(5, [stringField(2, routeId)])),
      ...(alert.stopIds ?? []).map((stopId) => message(5, [stringField(5, stopId)])),
      ...(alert.agencyOnly ? [message(5, [stringField(1, 'TCAR')])] : []),
    ];
    parts.push(
      message(2, [
        stringField(1, alert.id),
        message(5, [
          ...periods,
          ...entities,
          translated(10, alert.header),
          translated(11, alert.description),
        ]),
      ]),
    );
  }
  return Buffer.concat(parts);
}

// --- A fake HTTP client serving the feeds ---------------------------------------

/**
 * A `fetch` stand-in: answers each URL from `routes` (a Buffer, a status
 * number, or a function returning one), and records the calls.
 */
export function createFakeFetch(routes) {
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    let answer = routes[url];
    if (typeof answer === 'function') answer = answer();
    if (answer instanceof Error) throw answer;
    if (answer === undefined) answer = 404;
    if (typeof answer === 'number') {
      return { ok: false, status: answer, arrayBuffer: async () => new ArrayBuffer(0) };
    }
    const bytes = Buffer.from(answer);
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () =>
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    };
  };
  fakeFetch.calls = calls;
  return fakeFetch;
}
