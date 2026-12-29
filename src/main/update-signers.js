// Who may sign a Mac update. Record.md 3.1 uses VideoDB's Developer ID. This updater
// accepts Developer ID, and Record.md's own certificate only while the installed copy has it.
module.exports = Object.freeze({
  bundleId: 'com.videodb.record-md',
  // SHA-1 of the "Bloom Release Signing" certificate, as `certificate root = H"…"` names it.
  releaseCertificateSha1: 'E1F5DE852D30E8A73D78851F2008CAC582F3FDF0',
  // VideoDB's Apple Developer team, as a Developer ID certificate's subject OU states it.
  developerIdTeam: '24AGXWZ3H4',
});
