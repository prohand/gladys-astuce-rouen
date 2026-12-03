// -----------------------------------------------------------------------------
// GTFS-Realtime decoder (trip updates and service alerts).
//
// The Astuce real-time feeds are protobuf `FeedMessage`s. Rather than pull a
// protobuf library into the image (the SDK is the only runtime dependency),
// this module reads the protobuf wire format directly, for the few fields of
// the GTFS-RT schema the integration needs. Unknown fields are skipped, so a
// producer adding extensions or newer fields never breaks the decoding.
//
// Reference: https://gtfs.org/documentation/realtime/proto/
// -----------------------------------------------------------------------------

const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_LENGTH_DELIMITED = 2;
const WIRE_FIXED32 = 5;

/**
 * Minimal protobuf reader over a byte array.
 */
class Reader {
  constructor(bytes, start = 0, end = bytes.length) {
    this.bytes = bytes;
    this.pos = start;
    this.end = end;
  }

  done() {
    return this.pos >= this.end;
  }

  // Varints are read as BigInt: GTFS-RT carries uint64 timestamps and
  // negative int32 delays, encoded on 10 bytes (two's complement).
  varint() {
    let result = 0n;
    let shift = 0n;
    for (;;) {
      if (this.pos >= this.end) {
        throw new Error('Truncated protobuf varint');
      }
      const byte = this.bytes[this.pos++];
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) {
        return result;
      }
      shift += 7n;
      if (shift > 63n) {
        throw new Error('Malformed protobuf varint');
      }
    }
  }

  uint() {
    return Number(BigInt.asUintN(64, this.varint()));
  }

  int32() {
    return Number(BigInt.asIntN(32, this.varint()));
  }

  int64() {
    return Number(BigInt.asIntN(64, this.varint()));
  }

  bool() {
    return this.varint() !== 0n;
  }

  // A length-delimited field: returns a sub-reader over its bytes.
  sub() {
    const length = this.uint();
    const start = this.pos;
    const end = start + length;
    if (end > this.end) {
      throw new Error('Truncated protobuf message');
    }
    this.pos = end;
    return new Reader(this.bytes, start, end);
  }

  string() {
    const sub = this.sub();
    return new TextDecoder().decode(this.bytes.subarray(sub.pos, sub.end));
  }

  skip(wireType) {
    switch (wireType) {
      case WIRE_VARINT:
        this.varint();
        return;
      case WIRE_FIXED64:
        this.pos += 8;
        return;
      case WIRE_LENGTH_DELIMITED:
        this.sub();
        return;
      case WIRE_FIXED32:
        this.pos += 4;
        return;
      default:
        throw new Error(`Unsupported protobuf wire type ${wireType}`);
    }
  }

  // Iterate over the fields of the message: calls `onField(fieldNumber,
  // wireType)`, which must consume the value or return false to skip it.
  fields(onField) {
    while (!this.done()) {
      const tag = this.uint();
      const fieldNumber = Math.floor(tag / 8);
      const wireType = tag % 8;
      if (onField(fieldNumber, wireType) === false) {
        this.skip(wireType);
      }
    }
  }
}

function readTripDescriptor(reader) {
  const trip = { tripId: null, routeId: null, directionId: null, startDate: null };
  reader.fields((field, wire) => {
    if (field === 1 && wire === WIRE_LENGTH_DELIMITED) trip.tripId = reader.string();
    else if (field === 3 && wire === WIRE_LENGTH_DELIMITED) trip.startDate = reader.string();
    else if (field === 5 && wire === WIRE_LENGTH_DELIMITED) trip.routeId = reader.string();
    else if (field === 6 && wire === WIRE_VARINT) trip.directionId = reader.uint();
    else return false;
    return true;
  });
  return trip;
}

function readStopTimeEvent(reader) {
  const event = { delay: null, time: null };
  reader.fields((field, wire) => {
    if (field === 1 && wire === WIRE_VARINT) event.delay = reader.int32();
    else if (field === 2 && wire === WIRE_VARINT) event.time = reader.int64();
    else return false;
    return true;
  });
  return event;
}

// StopTimeUpdate.ScheduleRelationship: 1 = SKIPPED (the vehicle does not stop).
const STOP_SKIPPED = 1;
// TripDescriptor.ScheduleRelationship is not read: a cancelled trip has no
// stop time update with a time, so it never yields a departure.

function readStopTimeUpdate(reader) {
  const update = {
    stopId: null,
    stopSequence: null,
    arrival: null,
    departure: null,
    skipped: false,
  };
  reader.fields((field, wire) => {
    if (field === 1 && wire === WIRE_VARINT) update.stopSequence = reader.uint();
    else if (field === 2 && wire === WIRE_LENGTH_DELIMITED)
      update.arrival = readStopTimeEvent(reader.sub());
    else if (field === 3 && wire === WIRE_LENGTH_DELIMITED)
      update.departure = readStopTimeEvent(reader.sub());
    else if (field === 4 && wire === WIRE_LENGTH_DELIMITED) update.stopId = reader.string();
    else if (field === 5 && wire === WIRE_VARINT) update.skipped = reader.uint() === STOP_SKIPPED;
    else return false;
    return true;
  });
  return update;
}

function readTripUpdate(reader) {
  const tripUpdate = { trip: null, stopTimeUpdates: [], delay: null };
  reader.fields((field, wire) => {
    if (field === 1 && wire === WIRE_LENGTH_DELIMITED)
      tripUpdate.trip = readTripDescriptor(reader.sub());
    else if (field === 2 && wire === WIRE_LENGTH_DELIMITED)
      tripUpdate.stopTimeUpdates.push(readStopTimeUpdate(reader.sub()));
    else if (field === 5 && wire === WIRE_VARINT) tripUpdate.delay = reader.int32();
    else return false;
    return true;
  });
  return tripUpdate;
}

// TranslatedString: the French text first (the network's language), then the
// untagged one, then whatever comes first.
function readTranslatedString(reader) {
  const translations = [];
  reader.fields((field, wire) => {
    if (field !== 1 || wire !== WIRE_LENGTH_DELIMITED) return false;
    const translation = { text: '', language: '' };
    const sub = reader.sub();
    sub.fields((f, w) => {
      if (f === 1 && w === WIRE_LENGTH_DELIMITED) translation.text = sub.string();
      else if (f === 2 && w === WIRE_LENGTH_DELIMITED) translation.language = sub.string();
      else return false;
      return true;
    });
    translations.push(translation);
    return true;
  });
  const preferred =
    translations.find((t) => t.language.toLowerCase().startsWith('fr')) ??
    translations.find((t) => t.language === '') ??
    translations[0];
  return preferred?.text.trim() ?? '';
}

function readTimeRange(reader) {
  const range = { start: null, end: null };
  reader.fields((field, wire) => {
    if (field === 1 && wire === WIRE_VARINT) range.start = reader.uint();
    else if (field === 2 && wire === WIRE_VARINT) range.end = reader.uint();
    else return false;
    return true;
  });
  return range;
}

function readEntitySelector(reader) {
  const selector = { agencyId: null, routeId: null, stopId: null, tripRouteId: null };
  reader.fields((field, wire) => {
    if (field === 1 && wire === WIRE_LENGTH_DELIMITED) selector.agencyId = reader.string();
    else if (field === 2 && wire === WIRE_LENGTH_DELIMITED) selector.routeId = reader.string();
    else if (field === 4 && wire === WIRE_LENGTH_DELIMITED)
      selector.tripRouteId = readTripDescriptor(reader.sub()).routeId;
    else if (field === 5 && wire === WIRE_LENGTH_DELIMITED) selector.stopId = reader.string();
    else return false;
    return true;
  });
  return selector;
}

function readAlert(reader) {
  const alert = { activePeriods: [], informedEntities: [], header: '', description: '' };
  reader.fields((field, wire) => {
    if (wire !== WIRE_LENGTH_DELIMITED) return false;
    if (field === 1) alert.activePeriods.push(readTimeRange(reader.sub()));
    else if (field === 5) alert.informedEntities.push(readEntitySelector(reader.sub()));
    else if (field === 10) alert.header = readTranslatedString(reader.sub());
    else if (field === 11) alert.description = readTranslatedString(reader.sub());
    else return false;
    return true;
  });
  return alert;
}

function normalizeAlert(id, raw) {
  const routeIds = new Set();
  const stopIds = new Set();
  let networkWide = raw.informedEntities.length === 0;
  for (const entity of raw.informedEntities) {
    const routeId = entity.routeId || entity.tripRouteId;
    if (routeId) routeIds.add(routeId);
    if (entity.stopId) stopIds.add(entity.stopId);
    // An entity naming only an agency (or nothing) concerns the whole network.
    if (!routeId && !entity.stopId) networkWide = true;
  }
  return {
    id,
    header: raw.header,
    description: raw.description,
    activePeriods: raw.activePeriods,
    routeIds: [...routeIds],
    stopIds: [...stopIds],
    networkWide,
  };
}

/**
 * Decode a GTFS-RT FeedMessage.
 *
 * @param {Uint8Array} bytes the raw protobuf payload
 * @returns {{ timestamp: number|null, tripUpdates: object[], alerts: object[] }}
 *   timestamps in epoch seconds, delays in seconds.
 */
export function decodeFeed(bytes) {
  const reader = new Reader(bytes);
  const feed = { timestamp: null, tripUpdates: [], alerts: [] };
  reader.fields((field, wire) => {
    if (wire !== WIRE_LENGTH_DELIMITED) return false;
    if (field === 1) {
      const header = reader.sub();
      header.fields((f, w) => {
        if (f === 3 && w === WIRE_VARINT) feed.timestamp = header.uint();
        else return false;
        return true;
      });
      return true;
    }
    if (field !== 2) return false;
    const entity = reader.sub();
    let id = '';
    let deleted = false;
    let tripUpdate = null;
    let alert = null;
    entity.fields((f, w) => {
      if (f === 1 && w === WIRE_LENGTH_DELIMITED) id = entity.string();
      else if (f === 2 && w === WIRE_VARINT) deleted = entity.bool();
      else if (f === 3 && w === WIRE_LENGTH_DELIMITED) tripUpdate = readTripUpdate(entity.sub());
      else if (f === 5 && w === WIRE_LENGTH_DELIMITED) alert = readAlert(entity.sub());
      else return false;
      return true;
    });
    if (deleted) return true;
    if (tripUpdate?.trip) feed.tripUpdates.push(tripUpdate);
    if (alert) feed.alerts.push(normalizeAlert(id, alert));
    return true;
  });
  return feed;
}
