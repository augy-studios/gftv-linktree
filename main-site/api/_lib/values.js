// Two small helpers for the furcon code, where many fields fall back to a
// default when the sheet or the database has nothing for them. They say once
// what decision 6 would otherwise spell out as an if / else for every field.

// value, unless it is empty (null, undefined, '', 0, false or NaN), then fallback.
export function or(value, fallback) {
  if (value) {
    return value;
  }
  return fallback;
}

// object[name], when object is set and that field is not empty; else fallback.
export function from(object, name, fallback = null) {
  if (object && object[name]) {
    return object[name];
  }
  return fallback;
}
