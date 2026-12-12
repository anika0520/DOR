// Metro config for the npm-workspaces monorepo.
// The web app hoists a newer React to the repo root; the mobile app must always use its own
// React (pinned to the version Expo SDK 57 / React Native expect), or hooks break at runtime.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const fs = require('fs');
// Packages that must be a single copy matching the app's React (react-dom only matters for web previews).
const pinned = ['react', 'react-dom'].filter((name) => fs.existsSync(path.resolve(__dirname, 'node_modules', name)));

const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const pin = pinned.find((name) => moduleName === name || moduleName.startsWith(`${name}/`));
  if (pin) {
    return context.resolveRequest(context, path.join(path.resolve(__dirname, 'node_modules', pin), moduleName.slice(pin.length)), platform);
  }
  return upstream ? upstream(context, moduleName, platform) : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
