export function readIntEnv(name, fallback) {
  var rawValue = process.env[name];
  if (!rawValue) {
    return fallback;
  }

  // every caller is a port, size or limit, so zero or less would silently block everything
  var value = Number(rawValue);
  if (Number.isInteger(value) && value >= 1) {
    return value;
  }

  console.warn(`[env] ${name}="${rawValue}" is not a whole number of at least 1, using ${fallback}`);
  return fallback;
}
