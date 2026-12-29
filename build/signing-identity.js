const { execFileSync } = require('node:child_process');

function selectIdentity(listing, expected) {
  for (const [, hash] of listing.matchAll(/^\s*\d+\)\s+([a-f0-9]{40})\s+"/gim)) {
    if (hash.toUpperCase() === expected) return expected;
  }
  throw new Error('No matching Developer ID signing identity.');
}

function signingIdentity(expected, run = execFileSync) {
  let listing;
  try {
    listing = run('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], {
      encoding: 'utf8', stdio: 'pipe',
    });
  } catch {
    throw new Error('Cannot list valid signing identities.');
  }
  return { hash: selectIdentity(listing, expected) };
}

module.exports = { selectIdentity, signingIdentity };
