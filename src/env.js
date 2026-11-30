var warnedNames = new Set();

export function readIntEnv(name, fallback) {
  var rawValue = process.env[name];
  if (!rawValue) {
    return fallback;
  }

  var parsed = parseInt(rawValue, 10);
  if (!Number.isNaN(parsed)) {
    return parsed;
  }

  if (!warnedNames.has(name)) {
    warnedNames.add(name);
    console.warn(`[env] ${name}="${rawValue}" is not a number, using ${fallback}`);
  }
  return fallback;
}
