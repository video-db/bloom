// Who may sign a Mac update, shared by the updater and its tests. Record.md 3.0 and 3.1 are
// signed with Record.md's own self-signed certificate (build/signing-identity.js, its SHA-1 also
// in build/release-identity.json). A later release moves to VideoDB's Apple Developer ID, so
// this release accepts both, a release early, or copies on it would refuse every update after.
module.exports = Object.freeze({
  bundleId: 'com.videodb.record-md',
  // SHA-1 of the "Bloom Release Signing" certificate, as `certificate root = H"…"` names it.
  releaseCertificateSha1: 'E1F5DE852D30E8A73D78851F2008CAC582F3FDF0',
  // VideoDB's Apple Developer team, as a Developer ID certificate's subject OU states it.
  developerIdTeam: '24AGXWZ3H4',
});
